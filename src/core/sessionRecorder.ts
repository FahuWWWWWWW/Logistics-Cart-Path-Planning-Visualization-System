/**
 * 整圈赛程时间轴黑匣子录制与分析引擎（Sprint 3）
 * - 后台常驻订阅 telemetryStore（零侵入 useSerialSession，切页不丢帧）
 * - 200ms 节流快照 + 状态变化区间压缩，60s 整圈导出 JSON 仅 ~60~150KB
 * - 自动打点：软墙拦截 (guard_wall) / 欠压 (low_batt) / NACK (nack) / 遥控接管 (rc_override) / FSM 阻塞 ≥1.5s (blocked_timeout)
 */

import { useSyncExternalStore } from 'react';
import { AckPayload, SCARA_FSM_LABELS } from '../types';
import { FW_CFG } from './constants';
import { telemetryStore } from './telemetryStore';

export type BlackboxLaneId = 'chassis' | 'vision' | 'scara';
export type BlackboxTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
export type BlackboxMarkerKind =
  | 'guard_wall'
  | 'low_batt'
  | 'nack'
  | 'rc_override'
  | 'blocked_timeout'
  | 'arrived';

export interface BlackboxSegment {
  id: string;
  lane: BlackboxLaneId;
  label: string;
  tone: BlackboxTone;
  startMs: number;
  endMs: number;
  detail?: string;
}

export interface BlackboxMarker {
  id: string;
  tMs: number;
  kind: BlackboxMarkerKind;
  severity: 'info' | 'warn' | 'fail';
  label: string;
  detail: string;
}

export interface BlackboxSample {
  tMs: number;
  x: number;
  y: number;
  yawDeg: number;
  battV: number;
  matchPhase: number;
  fsmState: string;
  scaraFsm: number;
  visionFound: boolean;
  visionDistMm: number | null;
}

export interface MatchBlackboxFile {
  version: '1.0';
  recordedAt: string;
  durationMs: number;
  source: 'live' | 'demo' | 'imported';
  label: string;
  segments: BlackboxSegment[];
  markers: BlackboxMarker[];
  samples: BlackboxSample[];
}

export interface MatchBlackboxAnalysis {
  durationMs: number;
  chassisActiveMs: number;
  visionLockMs: number;
  scaraActiveMs: number;
  failMarkerCount: number;
  warnMarkerCount: number;
  minBattV: number | null;
  topBottleneck: BlackboxSegment | null;
  verdict: string;
}

export interface MatchBlackboxUiState {
  recording: boolean;
  autoTrigger: boolean;
  startedAtMs: number;
  elapsedMs: number;
  sampleCount: number;
  markerCount: number;
  activeFile: MatchBlackboxFile | null;
}

export const MAX_BLACKBOX_SAMPLES = 1200; // 200ms × 1200 = 4 分钟上限
export const BLOCKED_TIMEOUT_MS = 1500;
const SAMPLE_INTERVAL_MS = 200;

const r2 = (n: number) => Number((Number.isFinite(n) ? n : 0).toFixed(2));
const r3 = (n: number) => Number((Number.isFinite(n) ? n : 0).toFixed(3));

export function classifyChassisLane(
  matchPhase: number,
  fsmState?: string,
  blockedBy?: string
): { label: string; tone: BlackboxTone; active: boolean } {
  if (matchPhase === 3 || fsmState === 'FAULT') {
    return { label: '故障/保护', tone: 'danger', active: false };
  }
  if (blockedBy === 'ARM_UNFOLDING') {
    return { label: '兜底展臂', tone: 'info', active: true };
  }
  if (blockedBy) {
    return { label: `阻塞:${blockedBy}`, tone: 'warning', active: false };
  }
  if (fsmState === 'NAVIGATING' || fsmState === 'RUN') {
    return { label: '底盘导航', tone: 'info', active: true };
  }
  if (fsmState === 'VISION_ALIGN') {
    return { label: '视觉对准', tone: 'warning', active: false };
  }
  if (fsmState === 'ARM_PICK' || fsmState === 'ARM_PLACE') {
    return { label: '机械臂作业', tone: 'success', active: false };
  }
  if (matchPhase === 2) {
    return { label: '赛程运行', tone: 'info', active: true };
  }
  if (matchPhase === 1) {
    return { label: '就绪待命', tone: 'neutral', active: false };
  }
  return { label: '空闲', tone: 'neutral', active: false };
}

export function classifyVisionLane(
  online: boolean,
  found: boolean,
  distMm: number | null
): { label: string; tone: BlackboxTone; locked: boolean } {
  if (!online) return { label: '视觉离线', tone: 'neutral', locked: false };
  if (!found) return { label: '搜索目标', tone: 'warning', locked: false };
  if (distMm !== null && distMm <= 1.5) {
    return { label: '1环精锁', tone: 'success', locked: true };
  }
  return { label: '目标锁定', tone: 'info', locked: true };
}

export function classifyScaraLane(
  fsm: number | null,
  guardHit: boolean,
  faultCode: number
): { label: string; tone: BlackboxTone; active: boolean } {
  if (fsm === null) return { label: '离线', tone: 'neutral', active: false };
  if (guardHit) return { label: '软墙拦截', tone: 'danger', active: true };
  if (faultCode !== 0 || fsm === 5) return { label: `故障F${faultCode}`, tone: 'danger', active: false };
  if (fsm === 3 || fsm === 4) return { label: '运动作业', tone: 'success', active: true };
  if (fsm === 2) return { label: '使能保持', tone: 'info', active: false };
  return { label: SCARA_FSM_LABELS[fsm]?.label ?? '失能', tone: 'neutral', active: false };
}

/**
 * 分析整圈黑匣子：汇总三泳道有效耗时、最低电压、异常打点与最耗时瓶颈段
 */
export function analyzeMatchBlackbox(file: MatchBlackboxFile | null): MatchBlackboxAnalysis {
  if (!file || file.durationMs <= 0) {
    return {
      durationMs: 0,
      chassisActiveMs: 0,
      visionLockMs: 0,
      scaraActiveMs: 0,
      failMarkerCount: 0,
      warnMarkerCount: 0,
      minBattV: null,
      topBottleneck: null,
      verdict: '暂无黑匣子记录，发车自动录制或点击「载入示范」体验。',
    };
  }

  let chassisActiveMs = 0;
  let visionLockMs = 0;
  let scaraActiveMs = 0;
  let topBottleneck: BlackboxSegment | null = null;

  for (const seg of file.segments) {
    const dur = Math.max(0, seg.endMs - seg.startMs);
    if (seg.lane === 'chassis' && (seg.tone === 'info' || seg.label.includes('导航') || seg.label.includes('运行'))) {
      chassisActiveMs += dur;
    } else if (seg.lane === 'vision' && (seg.tone === 'success' || seg.tone === 'info')) {
      visionLockMs += dur;
    } else if (seg.lane === 'scara' && (seg.tone === 'success' || seg.label.includes('运动') || seg.label.includes('抓') || seg.label.includes('放'))) {
      scaraActiveMs += dur;
    }

    const isActionable = seg.tone !== 'neutral';
    if (isActionable && (!topBottleneck || dur > topBottleneck.endMs - topBottleneck.startMs)) {
      topBottleneck = seg;
    }
  }

  let failMarkerCount = 0;
  let warnMarkerCount = 0;
  for (const m of file.markers) {
    if (m.severity === 'fail') failMarkerCount += 1;
    else if (m.severity === 'warn') warnMarkerCount += 1;
  }

  let minBattV: number | null = null;
  for (const s of file.samples) {
    if (s.battV > 1 && (minBattV === null || s.battV < minBattV)) {
      minBattV = s.battV;
    }
  }

  const verdict =
    failMarkerCount > 0
      ? `检测到 ${failMarkerCount} 处严重异常打点，优先点击红点定位软墙/欠压/接管现场`
      : warnMarkerCount > 0
        ? `全程无致命阻断，存在 ${warnMarkerCount} 处预警（建议核查阻塞超 1.5s 或 NACK 点）`
        : `整圈 ${(file.durationMs / 1000).toFixed(1)}s 运行顺畅，无软墙/欠压/超时告警`;

  return {
    durationMs: file.durationMs,
    chassisActiveMs,
    visionLockMs,
    scaraActiveMs,
    failMarkerCount,
    warnMarkerCount,
    minBattV: minBattV !== null ? r2(minBattV) : null,
    topBottleneck,
    verdict,
  };
}

/**
 * 校验并解析导入的黑匣子 JSON 文件
 */
export function parseMatchBlackboxJson(raw: string): MatchBlackboxFile {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('JSON 根结构无效');
  }
  if (!Array.isArray(parsed.segments) || !Array.isArray(parsed.samples)) {
    throw new Error('缺少 segments 或 samples 数组，非标准黑匣子文件');
  }
  const durationMs = Math.max(0, Number(parsed.durationMs) || 0);
  return {
    version: '1.0',
    recordedAt: typeof parsed.recordedAt === 'string' ? parsed.recordedAt : new Date().toISOString(),
    durationMs,
    source: 'imported',
    label: typeof parsed.label === 'string' ? parsed.label : '导入黑匣子',
    segments: parsed.segments,
    markers: Array.isArray(parsed.markers) ? parsed.markers : [],
    samples: parsed.samples,
  };
}

/**
 * 生成 1 份贴近 2027 实车 54 秒整圈流程的高仿真示范黑匣子（离车即可体验全功能）
 */
export function createDemoMatchBlackbox(): MatchBlackboxFile {
  const durationMs = 54000;
  const segments: BlackboxSegment[] = [
    // 底盘 FSM 泳道
    { id: 'c1', lane: 'chassis', label: '启停雷达扫障', tone: 'warning', startMs: 0, endMs: 3600, detail: 'P1 伸齿条扫描 14 圈并下发避障路线' },
    { id: 'c2', lane: 'chassis', label: 'S1 启停→QR扫码', tone: 'info', startMs: 3600, endMs: 7400, detail: '直行 1.35m/s 到位 QR(1.20,0.25)' },
    { id: 'c3', lane: 'chassis', label: 'S2 QR→原料区', tone: 'info', startMs: 7400, endMs: 12200, detail: '绕禁区抵达原料区 F(2.14,1.16)' },
    { id: 'c4', lane: 'chassis', label: '原料区转盘作业', tone: 'success', startMs: 12200, endMs: 21500, detail: '转盘视觉预测 + SCARA 三连抓入盘' },
    { id: 'c5', lane: 'chassis', label: 'S3 原料→粗加工', tone: 'info', startMs: 21500, endMs: 25600, detail: '中轴笔直穿透 D-E-F，耗时 4.1s' },
    { id: 'c6', lane: 'chassis', label: '阻塞:WAIT_ARM_OFFSET', tone: 'warning', startMs: 25600, endMs: 27700, detail: '粗加工区首帧视觉反光等待 2.1s 后恢复' },
    { id: 'c7', lane: 'chassis', label: '粗加工三环放置', tone: 'success', startMs: 27700, endMs: 35800, detail: 'L1 三环依次精准放块并复抓' },
    { id: 'c8', lane: 'chassis', label: 'S4 粗加工→暂存区', tone: 'info', startMs: 35800, endMs: 41600, detail: '走外廊抵达暂存区 B(1.20,1.965)' },
    { id: 'c9', lane: 'chassis', label: '暂存区码垛', tone: 'success', startMs: 41600, endMs: 48200, detail: '二层码垛放置 3 块并收拢' },
    { id: 'c10', lane: 'chassis', label: 'S5 暂存→回库P1', tone: 'info', startMs: 48200, endMs: 54000, detail: '边走边转回到启停区 P1 居中停稳' },

    // 视觉锁定泳道
    { id: 'v1', lane: 'vision', label: '待机监控', tone: 'neutral', startMs: 0, endMs: 12200 },
    { id: 'v2', lane: 'vision', label: '转盘目标锁定', tone: 'info', startMs: 12200, endMs: 14100, detail: '估计 ω=-18.4°/s，提前量触发窗口锁定' },
    { id: 'v3', lane: 'vision', label: '1环精锁', tone: 'success', startMs: 14100, endMs: 21000, detail: '三色块连续命中 r ≤ 1.2mm' },
    { id: 'v4', lane: 'vision', label: '搜索圆环', tone: 'warning', startMs: 25600, endMs: 27500, detail: '顶灯反光抖动，切换窄阈值后重新锁定' },
    { id: 'v5', lane: 'vision', label: '1环精锁', tone: 'success', startMs: 27500, endMs: 35200, detail: '粗加工三环精锁 Δr=0.9mm' },
    { id: 'v6', lane: 'vision', label: '1环精锁', tone: 'success', startMs: 41800, endMs: 47800, detail: '暂存区二层对中 Δr=1.1mm' },

    // SCARA 动作泳道
    { id: 's1', lane: 'scara', label: '300×300收拢', tone: 'neutral', startMs: 0, endMs: 11800 },
    { id: 's2', lane: 'scara', label: '半错峰展臂', tone: 'info', startMs: 11800, endMs: 13200, detail: '1.4s 展臂至 (0,145) 0°避让' },
    { id: 's3', lane: 'scara', label: '转盘三连抓', tone: 'success', startMs: 13200, endMs: 21200, detail: '依次存入 S1/S2/S3 储物槽' },
    { id: 's4', lane: 'scara', label: '粗加工放+复抓', tone: 'success', startMs: 27800, endMs: 35600, detail: '环1/2/3 放置与回盘' },
    { id: 's5', lane: 'scara', label: '软墙微碰回退', tone: 'danger', startMs: 42400, endMs: 43100, detail: '二层极限外延触发 200Hz 软墙保护后自动平滑修正' },
    { id: 's6', lane: 'scara', label: '二层码垛L2', tone: 'success', startMs: 43100, endMs: 47600, detail: '完成 3 块二层码垛' },
    { id: 's7', lane: 'scara', label: '半错峰收拢', tone: 'info', startMs: 47600, endMs: 49000, detail: '1.31s 收拢入检具框随车回库' },
  ];

  const markers: BlackboxMarker[] = [
    {
      id: 'm1',
      tMs: 7400,
      kind: 'arrived',
      severity: 'info',
      label: '到达 QR',
      detail: '扫码识别 156+123+516+231 并获 H7 ACK',
    },
    {
      id: 'm2',
      tMs: 27100,
      kind: 'blocked_timeout',
      severity: 'warn',
      label: '阻塞超 1.5s',
      detail: 'FSM 阻塞于 WAIT_ARM_OFFSET 累计 2.1s（现场顶灯反光）',
    },
    {
      id: 'm3',
      tMs: 42400,
      kind: 'guard_wall',
      severity: 'fail',
      label: 'SCARA 软墙',
      detail: '200Hz 防撞软墙拦截一次越界指令，建议检查暂存区停车 Y 偏置',
    },
    {
      id: 'm4',
      tMs: 53800,
      kind: 'arrived',
      severity: 'info',
      label: '回库完成',
      detail: 'P1 居中停稳，整圈耗时 54.0s',
    },
  ];

  const samples: BlackboxSample[] = [];
  for (let t = 0; t <= durationMs; t += 400) {
    const prog = t / durationMs;
    const x = r3(2.14 - Math.sin(prog * Math.PI) * 1.75);
    const y = r3(0.25 + Math.sin(prog * Math.PI * 0.95) * 1.7);
    const battV = r2(24.35 - prog * 0.72 - (t > 42000 && t < 44000 ? 0.25 : 0));
    const inVision = (t >= 12200 && t <= 21000) || (t >= 27500 && t <= 35200) || (t >= 41800 && t <= 47800);
    samples.push({
      tMs: t,
      x,
      y,
      yawDeg: r2(t < 25000 ? 180 : t < 48000 ? 90 : 180),
      battV,
      matchPhase: 2,
      fsmState: t < 12200 || (t > 21500 && t < 25600) || t > 48200 ? 'NAVIGATING' : t >= 25600 && t < 27700 ? 'VISION_ALIGN' : 'ARM_PICK',
      scaraFsm: t >= 11800 && t <= 49000 ? 3 : 2,
      visionFound: inVision,
      visionDistMm: inVision ? r2(0.75 + Math.abs(Math.sin(t / 1300)) * 0.65) : null,
    });
  }

  return {
    version: '1.0',
    recordedAt: new Date().toISOString(),
    durationMs,
    source: 'demo',
    label: '2027 实车示范整圈 (54.0s)',
    segments,
    markers,
    samples,
  };
}

/**
 * 后台常驻赛程黑匣子录制器（可单测实例化，模块级导出默认单例）
 */
export class MatchSessionRecorder {
  private listeners = new Set<() => void>();
  private state: MatchBlackboxUiState = {
    recording: false,
    autoTrigger: true,
    startedAtMs: 0,
    elapsedMs: 0,
    sampleCount: 0,
    markerCount: 0,
    activeFile: null,
  };

  private segments: BlackboxSegment[] = [];
  private markers: BlackboxMarker[] = [];
  private samples: BlackboxSample[] = [];
  private openSegs: Record<BlackboxLaneId, BlackboxSegment | null> = {
    chassis: null,
    vision: null,
    scara: null,
  };

  private lastSampleAtMs = -999999;
  private lastMatchPhase = 0;
  private prevGuardHit = false;
  private prevLowBatt = false;
  private prevRcOverride = false;
  private blockedKey = '';
  private blockedSinceMs = 0;
  private blockedFired = false;
  private segSeq = 0;
  private markerSeq = 0;
  private detachFns: Array<() => void> = [];

  getSnapshot = (): MatchBlackboxUiState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    this.state = {
      ...this.state,
      sampleCount: this.samples.length,
      markerCount: this.markers.length,
    };
    for (const l of this.listeners) l();
  }

  setAutoTrigger(enabled: boolean): void {
    if (this.state.autoTrigger === enabled) return;
    this.state = { ...this.state, autoTrigger: enabled };
    this.emit();
  }

  startRecording(nowMs = Date.now(), label?: string, skipInitialIngest = false): void {
    this.segments = [];
    this.markers = [];
    this.samples = [];
    this.openSegs = { chassis: null, vision: null, scara: null };
    this.lastSampleAtMs = -999999;
    this.prevGuardHit = false;
    this.prevLowBatt = false;
    this.prevRcOverride = false;
    this.blockedKey = '';
    this.blockedSinceMs = 0;
    this.blockedFired = false;
    this.segSeq = 0;
    this.markerSeq = 0;

    this.state = {
      ...this.state,
      recording: true,
      startedAtMs: nowMs,
      elapsedMs: 0,
      sampleCount: 0,
      markerCount: 0,
      activeFile: {
        version: '1.0',
        recordedAt: new Date(nowMs).toISOString(),
        durationMs: 0,
        source: 'live',
        label: label || `实车录包 ${new Date(nowMs).toLocaleTimeString('zh-CN', { hour12: false })}`,
        segments: [],
        markers: [],
        samples: [],
      },
    };
    if (!skipInitialIngest) {
      this.ingestCurrentSnapshot(nowMs);
    }
    this.emit();
  }

  stopRecording(nowMs = Date.now()): MatchBlackboxFile | null {
    if (!this.state.recording) return this.state.activeFile;
    const tMs = Math.max(0, nowMs - this.state.startedAtMs);
    for (const lane of ['chassis', 'vision', 'scara'] as const) {
      const open = this.openSegs[lane];
      if (open) {
        open.endMs = Math.max(open.startMs, tMs);
        this.openSegs[lane] = null;
      }
    }

    const file: MatchBlackboxFile = {
      version: '1.0',
      recordedAt: this.state.activeFile?.recordedAt ?? new Date(nowMs).toISOString(),
      durationMs: tMs,
      source: 'live',
      label: this.state.activeFile?.label ?? '实车赛程黑匣子',
      segments: [...this.segments],
      markers: [...this.markers],
      samples: [...this.samples],
    };

    this.state = {
      ...this.state,
      recording: false,
      elapsedMs: tMs,
      activeFile: file,
    };
    this.emit();
    return file;
  }

  loadDemo(): MatchBlackboxFile {
    if (this.state.recording) this.stopRecording();
    const demo = createDemoMatchBlackbox();
    this.segments = [...demo.segments];
    this.markers = [...demo.markers];
    this.samples = [...demo.samples];
    this.state = {
      ...this.state,
      recording: false,
      elapsedMs: demo.durationMs,
      activeFile: demo,
    };
    this.emit();
    return demo;
  }

  importFile(file: MatchBlackboxFile): void {
    if (this.state.recording) this.stopRecording();
    this.segments = [...file.segments];
    this.markers = [...file.markers];
    this.samples = [...file.samples];
    this.state = {
      ...this.state,
      recording: false,
      elapsedMs: file.durationMs,
      activeFile: file,
    };
    this.emit();
  }

  clear(): void {
    this.segments = [];
    this.markers = [];
    this.samples = [];
    this.openSegs = { chassis: null, vision: null, scara: null };
    this.state = {
      ...this.state,
      recording: false,
      elapsedMs: 0,
      sampleCount: 0,
      markerCount: 0,
      activeFile: null,
    };
    this.emit();
  }

  private pushLaneState(
    lane: BlackboxLaneId,
    tMs: number,
    label: string,
    tone: BlackboxTone,
    detail?: string
  ): void {
    const cur = this.openSegs[lane];
    if (cur && cur.label === label && cur.tone === tone) {
      cur.endMs = Math.max(cur.startMs, tMs);
      return;
    }
    if (cur) {
      cur.endMs = Math.max(cur.startMs, tMs);
    }
    const seg: BlackboxSegment = {
      id: `${lane[0]}-${++this.segSeq}`,
      lane,
      label,
      tone,
      startMs: tMs,
      endMs: tMs,
      ...(detail ? { detail } : {}),
    };
    this.segments.push(seg);
    this.openSegs[lane] = seg;
  }

  private pushMarker(
    tMs: number,
    kind: BlackboxMarkerKind,
    severity: 'info' | 'warn' | 'fail',
    label: string,
    detail: string
  ): void {
    this.markers.push({
      id: `mk-${++this.markerSeq}`,
      tMs,
      kind,
      severity,
      label,
      detail,
    });
  }

  recordAck(ack: AckPayload | null, nowMs = Date.now()): void {
    if (!ack || ack.ok || !this.state.recording) return;
    const tMs = Math.max(0, nowMs - this.state.startedAtMs);
    this.pushMarker(
      tMs,
      'nack',
      'warn',
      `NACK #${ack.seq}`,
      `下位机拒绝指令 seq=${ack.seq}: ${ack.msg || 'error'}`
    );
    this.emit();
  }

  /**
   * 喂入一帧整车切片快照（供 telemetryStore 订阅与纯单测复用）
   */
  ingestSnapshot(
    input: {
      nowMs: number;
      matchPhase: number;
      x: number;
      y: number;
      yawDeg: number;
      battV: number;
      rcMode: string;
      fsmState?: string;
      blockedBy?: string;
      scaraFsm: number | null;
      scaraGuardHit: boolean;
      scaraFaultCode: number;
      visionOnline: boolean;
      visionFound: boolean;
      visionDistMm: number | null;
    }
  ): void {
    // 自动触发：进入 RUNNING(2) 开录，退出 RUNNING(2) 自动封包
    if (this.state.autoTrigger) {
      if (input.matchPhase === 2 && this.lastMatchPhase !== 2 && !this.state.recording) {
        this.lastMatchPhase = input.matchPhase;
        this.startRecording(input.nowMs, undefined, true);
      } else if (this.lastMatchPhase === 2 && input.matchPhase !== 2 && this.state.recording) {
        this.lastMatchPhase = input.matchPhase;
        this.stopRecording(input.nowMs);
        return;
      }
    }
    this.lastMatchPhase = input.matchPhase;

    if (!this.state.recording) return;
    const tMs = Math.max(0, input.nowMs - this.state.startedAtMs);

    // 1. 三泳道状态区间归并
    const cLane = classifyChassisLane(input.matchPhase, input.fsmState, input.blockedBy);
    this.pushLaneState('chassis', tMs, cLane.label, cLane.tone, input.blockedBy ? `阻塞源: ${input.blockedBy}` : undefined);

    const vLane = classifyVisionLane(input.visionOnline, input.visionFound, input.visionDistMm);
    this.pushLaneState(
      'vision',
      tMs,
      vLane.label,
      vLane.tone,
      input.visionDistMm !== null ? `径向残差 ${input.visionDistMm.toFixed(1)}mm` : undefined
    );

    const sLane = classifyScaraLane(input.scaraFsm, input.scaraGuardHit, input.scaraFaultCode);
    this.pushLaneState('scara', tMs, sLane.label, sLane.tone);

    // 2. 异常自动打点（边沿触发防刷屏）
    if (input.scaraGuardHit && !this.prevGuardHit) {
      this.pushMarker(tMs, 'guard_wall', 'fail', 'SCARA 软墙', '200Hz 防撞软墙拦截越界轨迹');
    }
    this.prevGuardHit = input.scaraGuardHit;

    const isLowBatt = input.battV > 1 && input.battV < FW_CFG.LOW_BATTERY_V;
    if (isLowBatt && !this.prevLowBatt) {
      this.pushMarker(
        tMs,
        'low_batt',
        'fail',
        `欠压 ${input.battV.toFixed(1)}V`,
        `6S 总线电压跌破赛场红线 ${FW_CFG.LOW_BATTERY_V}V`
      );
    }
    this.prevLowBatt = isLowBatt;

    const isRcOverride = input.rcMode === 'RC_MANUAL' || input.rcMode === 'RC_ESTOP';
    if (isRcOverride && !this.prevRcOverride) {
      this.pushMarker(
        tMs,
        'rc_override',
        'fail',
        `遥控接管 ${input.rcMode}`,
        'HT-10A 接管最高控制权，自动流程已中断'
      );
    }
    this.prevRcOverride = isRcOverride;

    const bKey = input.blockedBy || '';
    if (bKey) {
      if (bKey !== this.blockedKey) {
        this.blockedKey = bKey;
        this.blockedSinceMs = tMs;
        this.blockedFired = false;
      } else if (!this.blockedFired && tMs - this.blockedSinceMs >= BLOCKED_TIMEOUT_MS) {
        this.blockedFired = true;
        this.pushMarker(
          tMs,
          'blocked_timeout',
          'warn',
          '阻塞超 1.5s',
          `FSM 持续阻塞于 ${bKey} 已超过 ${(BLOCKED_TIMEOUT_MS / 1000).toFixed(1)}s`
        );
      }
    } else {
      this.blockedKey = '';
      this.blockedFired = false;
    }

    // 3. 200ms 节流采样快照，严控内存与导出体积
    if (tMs - this.lastSampleAtMs >= SAMPLE_INTERVAL_MS && this.samples.length < MAX_BLACKBOX_SAMPLES) {
      this.lastSampleAtMs = tMs;
      this.samples.push({
        tMs,
        x: r3(input.x),
        y: r3(input.y),
        yawDeg: r2(input.yawDeg),
        battV: r2(input.battV),
        matchPhase: input.matchPhase,
        fsmState: input.fsmState ?? '',
        scaraFsm: input.scaraFsm ?? -1,
        visionFound: input.visionFound,
        visionDistMm: input.visionDistMm !== null ? r2(input.visionDistMm) : null,
      });
      this.state = {
        ...this.state,
        elapsedMs: tMs,
        activeFile: this.state.activeFile
          ? {
              ...this.state.activeFile,
              durationMs: tMs,
              segments: [...this.segments],
              markers: [...this.markers],
              samples: [...this.samples],
            }
          : null,
      };
      this.emit();
    }
  }

  private ingestCurrentSnapshot(nowMs = Date.now()): void {
    const tel = telemetryStore.telemetryCell.get();
    const diag = telemetryStore.hwDiagCell.get();
    const fsm = telemetryStore.fsmCell.get();
    const scara = telemetryStore.scaraCell.get();
    const vis = telemetryStore.visionSnapshotCell.get();
    const tgt = vis.online ? vis.health?.target : undefined;
    const visionFound = Boolean(tgt?.found);
    const visionDistMm =
      visionFound && tgt?.phys_x_mm != null && tgt?.phys_y_mm != null
        ? Math.hypot(tgt.phys_x_mm, tgt.phys_y_mm)
        : null;

    this.ingestSnapshot({
      nowMs,
      matchPhase: tel.matchPhase,
      x: tel.odomX,
      y: tel.odomY,
      yawDeg: tel.yawDeg,
      battV: diag?.battV && diag.battV > 0 ? diag.battV : tel.busVoltage,
      rcMode: tel.rcMode,
      fsmState: fsm?.state,
      blockedBy: fsm?.blockedBy,
      scaraFsm: scara ? scara.fsm : null,
      scaraGuardHit: Boolean(scara?.guardHit),
      scaraFaultCode: scara?.faultCode ?? 0,
      visionOnline: vis.online,
      visionFound,
      visionDistMm,
    });
  }

  /**
   * 绑定到全局 telemetryStore（在 CommProvider 中挂载一次即可全站后台录制）
   */
  attachToTelemetryStore(): () => void {
    if (this.detachFns.length > 0) return () => this.detach();
    const onTick = () => this.ingestCurrentSnapshot(Date.now());
    this.detachFns = [
      telemetryStore.telemetryCell.subscribe(onTick),
      telemetryStore.fsmCell.subscribe(onTick),
      telemetryStore.scaraCell.subscribe(onTick),
      telemetryStore.visionSnapshotCell.subscribe(onTick),
      telemetryStore.hwDiagCell.subscribe(onTick),
    ];
    return () => this.detach();
  }

  detach(): void {
    for (const fn of this.detachFns) fn();
    this.detachFns = [];
  }
}

export const matchSessionRecorder = new MatchSessionRecorder();

export function useMatchBlackbox(): MatchBlackboxUiState {
  return useSyncExternalStore(
    matchSessionRecorder.subscribe,
    matchSessionRecorder.getSnapshot,
    matchSessionRecorder.getSnapshot
  );
}

/**
 * 在黑匣子采样序列中查找距离目标时刻 tMs 最近的位姿快照（供 2.4×2.4m 迷你场地缩略定位）
 */
export function findBlackboxSampleAt(
  samples: readonly BlackboxSample[],
  tMs: number
): BlackboxSample | null {
  if (samples.length === 0) return null;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].tMs < tMs) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0) {
    const prev = samples[lo - 1];
    const curr = samples[lo];
    if (Math.abs(prev.tMs - tMs) <= Math.abs(curr.tMs - tMs)) {
      return prev;
    }
  }
  return samples[lo];
}
