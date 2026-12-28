import { BuiltSegmentTrajectory, ParkingId, RouteSegmentConfig } from '../types';
import { radToDeg, wrapDeg } from './coords';

/** 单帧 10Hz MCU 实车遥测记录 */
export interface TelemetryRecordFrame {
  tMs: number;       // 相对录包起点的毫秒时间戳
  x: number;         // MCU 里程计世界 X (m)
  y: number;         // MCU 里程计世界 Y (m)
  yawDeg: number;    // MCU 融合航向角 (°)
  vol: number;       // 总线电压 (V)
  matchPhase: number;// 0=INIT, 1=READY, 2=RUNNING, 3=ERROR
  picked: number;
  placed: number;
  segHint?: number;  // 可选：联调状态机或 ARRIVED 推定的段序号 (0..7)
}

/** MCU 上报的 ARRIVED 到达事件 */
export interface TelemetryArrivedEvent {
  tMs: number;
  step: number;
  x: number;
  y: number;
  yawDeg: number;
}

/** 可导出/导入的标准化 .telemetry.json 录包文件 */
export interface TelemetryRecordingFile {
  version: '1.0';
  recordedAt: string;
  startParking: ParkingId;
  name?: string;
  frames: TelemetryRecordFrame[];
  arrivedEvents: TelemetryArrivedEvent[];
}

/** 单帧误差投影结果（供画布热力着色与偏差线绘制） */
export interface EvaluatedTelemetryPoint {
  tMs: number;
  x: number;
  y: number;
  yawDeg: number;
  refX: number;
  refY: number;
  refYawDeg: number;
  segIdx: number;
  cteMm: number;             // 到规划轨迹的最近空间偏移 (mm)
  yawErrDeg: number;         // 有符号航向误差 (°)
  isPivotTransition?: boolean; // 原地 180° 甩头过渡帧（同坐标旋转，不计入巡航航向误报）
}

/** 逐段实测 vs 仿真误差统计 */
export interface SegmentTelemetrySummary {
  segIdx: number;
  segName: string;
  frameCount: number;
  actualDurationS: number;
  movingDurationS: number;   // 剔除站点停留与完赛静置后的实测纯动耗时 (s)
  simTravelTimeS: number;
  maxCteMm: number;
  rmsCteMm: number;
  maxAbsYawErrDeg: number;
  rmsYawErrDeg: number;
}

/** 全圈误差复盘报告 */
export interface TelemetryAnalysisReport {
  frameCount: number;
  durationS: number;
  movingDurationS: number;   // 全圈实测纯动耗时 (s，含原地转身，剔除站点停留与静置)
  simTotalTravelTimeS: number;
  maxCteMm: number;
  rmsCteMm: number;
  maxAbsYawErrDeg: number;
  rmsYawErrDeg: number;
  pivotSkippedYawFrames: number;
  minVoltageV: number;
  worstPoint: EvaluatedTelemetryPoint | null;
  points: EvaluatedTelemetryPoint[];
  perSegment: SegmentTelemetrySummary[];
}

export const MAX_RECORDING_FRAMES = 3600; // 10Hz 约 6 分钟，树莓派内存占用 < 1MB

/** 按横向偏差 CTE 返回三档热力色（绿 <15mm / 琥珀 15~35mm / 绯红 >35mm） */
export function cteToHeatmapColor(cteMm: number): string {
  if (cteMm < 15) return '#10b981';
  if (cteMm <= 35) return '#f59e0b';
  return '#f43f5e';
}

interface FlatRefSample {
  segIdx: number;
  x: number;
  y: number;
  yawDeg: number;
}

/**
 * 批量离线评估实车录包的空间最近点 CTE 与航向偏差（树莓派 4B 上 600 帧 < 3ms）
 */
export function analyzeTelemetryRecording(
  recording: TelemetryRecordingFile | null,
  segments: RouteSegmentConfig[],
  trajectories: BuiltSegmentTrajectory[]
): TelemetryAnalysisReport | null {
  if (!recording || recording.frames.length === 0) return null;

  // 1. 构建按段分组与全量扁平化参考采样点（仅取有效规划段）
  const perSegRefs: FlatRefSample[][] = segments.map(() => []);
  const allRefs: FlatRefSample[] = [];
  let simTotalTravelTimeS = 0;

  for (let i = 0; i < segments.length; i++) {
    const tr = trajectories[i];
    if (!tr || !tr.valid || tr.samples.length === 0) continue;
    simTotalTravelTimeS += tr.travelTimeS;
    for (const s of tr.samples) {
      const ref: FlatRefSample = {
        segIdx: i,
        x: s.x,
        y: s.y,
        yawDeg: radToDeg(s.yawRad),
      };
      perSegRefs[i].push(ref);
      allRefs.push(ref);
    }
  }

  if (allRefs.length === 0) return null;

  // 2. 基于 ARRIVED 事件构造时间窗分段映射（若有 ARRIVED 事件）
  const sortedArrived = [...(recording.arrivedEvents ?? [])].sort((a, b) => a.tMs - b.tMs);

  const resolveSegWindow = (frame: TelemetryRecordFrame): number | null => {
    if (
      typeof frame.segHint === 'number' &&
      frame.segHint >= 0 &&
      frame.segHint < segments.length &&
      perSegRefs[frame.segHint].length > 0
    ) {
      return frame.segHint;
    }
    if (sortedArrived.length > 0) {
      let inferred = 0;
      for (const ev of sortedArrived) {
        if (frame.tMs <= ev.tMs) {
          inferred = ev.step;
          break;
        }
        inferred = ev.step + 1;
      }
      if (inferred >= 0 && inferred < segments.length && perSegRefs[inferred].length > 0) {
        return inferred;
      }
    }
    return null;
  };

  // 3. 逐帧计算空间最近点 CTE 与航向偏差（过滤原地 Pivot 甩头伪影 + 分离纯动耗时）
  const points: EvaluatedTelemetryPoint[] = [];
  let sumCte2 = 0;
  let maxCteMm = 0;
  let sumYaw2 = 0;
  let yawCount = 0;
  let maxAbsYawErrDeg = 0;
  let pivotSkippedYawFrames = 0;
  let totalMovingDurationS = 0;
  let minVoltageV = Infinity;
  let worstPoint: EvaluatedTelemetryPoint | null = null;

  // 逐段累加桶
  const buckets = segments.map((seg, idx) => ({
    segIdx: idx,
    segName: seg.name,
    simTravelTimeS: trajectories[idx]?.travelTimeS ?? 0,
    count: 0,
    tMin: Infinity,
    tMax: -Infinity,
    movingDurationS: 0,
    sumCte2: 0,
    maxCteMm: 0,
    sumYaw2: 0,
    yawCount: 0,
    maxAbsYawErrDeg: 0,
  }));

  let prevFr: TelemetryRecordFrame | null = null;

  for (const fr of recording.frames) {
    if (fr.vol > 0.5 && fr.vol < minVoltageV) {
      minVoltageV = fr.vol;
    }

    const hintSeg = resolveSegWindow(fr);
    const pool = hintSeg !== null ? perSegRefs[hintSeg] : allRefs;

    let bestRef = pool[0];
    let bestD2 = Infinity;
    for (let k = 0; k < pool.length; k++) {
      const r = pool[k];
      const dx = fr.x - r.x;
      const dy = fr.y - r.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestRef = r;
      }
    }

    const cteMm = Math.sqrt(bestD2) * 1000;
    const yawErrDeg = wrapDeg(fr.yawDeg - bestRef.yawDeg);
    const absYawErr = Math.abs(yawErrDeg);

    // 若该段存在原地 180° Pivot 旋转允许点，且车体位于 Pivot 中心 100mm 半径内，
    // 空间最近点仅保存旋转前/后单一静态参考角，旋转过渡期间不计入巡航航向误差（避免 ~179° 假警报）
    const pivot = trajectories[bestRef.segIdx]?.pivot ?? null;
    const isPivotTransition =
      pivot !== null && Math.hypot(fr.x - pivot.x, fr.y - pivot.y) <= 0.10;

    // 帧间位移/角速度判定纯运动时间窗（线速 >= 30mm/s 或角速 >= 5°/s 计入纯动，自动剔除停留与完赛静置）
    let frameMovingDtS = 0;
    if (prevFr !== null) {
      const dtS = (fr.tMs - prevFr.tMs) / 1000;
      if (dtS > 0 && dtS <= 0.5) {
        const speedMps = Math.hypot(fr.x - prevFr.x, fr.y - prevFr.y) / dtS;
        const yawRateDps = Math.abs(wrapDeg(fr.yawDeg - prevFr.yawDeg)) / dtS;
        if (speedMps >= 0.03 || yawRateDps >= 5.0) {
          frameMovingDtS = dtS;
          totalMovingDurationS += dtS;
        }
      }
    }
    prevFr = fr;

    const pt: EvaluatedTelemetryPoint = {
      tMs: fr.tMs,
      x: fr.x,
      y: fr.y,
      yawDeg: fr.yawDeg,
      refX: bestRef.x,
      refY: bestRef.y,
      refYawDeg: bestRef.yawDeg,
      segIdx: bestRef.segIdx,
      cteMm,
      yawErrDeg,
      ...(isPivotTransition ? { isPivotTransition: true } : {}),
    };
    points.push(pt);

    sumCte2 += cteMm * cteMm;
    if (cteMm >= maxCteMm) {
      maxCteMm = cteMm;
      worstPoint = pt;
    }
    if (isPivotTransition) {
      pivotSkippedYawFrames++;
    } else {
      sumYaw2 += yawErrDeg * yawErrDeg;
      yawCount++;
      if (absYawErr > maxAbsYawErrDeg) {
        maxAbsYawErrDeg = absYawErr;
      }
    }

    const b = buckets[bestRef.segIdx];
    if (b) {
      b.count++;
      if (fr.tMs < b.tMin) b.tMin = fr.tMs;
      if (fr.tMs > b.tMax) b.tMax = fr.tMs;
      b.movingDurationS += frameMovingDtS;
      b.sumCte2 += cteMm * cteMm;
      if (cteMm > b.maxCteMm) b.maxCteMm = cteMm;
      if (!isPivotTransition) {
        b.sumYaw2 += yawErrDeg * yawErrDeg;
        b.yawCount++;
        if (absYawErr > b.maxAbsYawErrDeg) b.maxAbsYawErrDeg = absYawErr;
      }
    }
  }

  const n = points.length;
  const firstT = recording.frames[0].tMs;
  const lastT = recording.frames[recording.frames.length - 1].tMs;
  const durationS = Math.max(0, (lastT - firstT) / 1000);

  const perSegment: SegmentTelemetrySummary[] = buckets
    .filter((b) => b.count > 0)
    .map((b) => ({
      segIdx: b.segIdx,
      segName: b.segName,
      frameCount: b.count,
      actualDurationS: b.tMax > b.tMin ? (b.tMax - b.tMin) / 1000 : 0,
      movingDurationS: b.movingDurationS,
      simTravelTimeS: b.simTravelTimeS,
      maxCteMm: b.maxCteMm,
      rmsCteMm: Math.sqrt(b.sumCte2 / b.count),
      maxAbsYawErrDeg: b.maxAbsYawErrDeg,
      rmsYawErrDeg: b.yawCount > 0 ? Math.sqrt(b.sumYaw2 / b.yawCount) : 0,
    }));

  return {
    frameCount: n,
    durationS,
    movingDurationS: totalMovingDurationS,
    simTotalTravelTimeS,
    maxCteMm,
    rmsCteMm: Math.sqrt(sumCte2 / n),
    maxAbsYawErrDeg,
    rmsYawErrDeg: yawCount > 0 ? Math.sqrt(sumYaw2 / yawCount) : 0,
    pivotSkippedYawFrames,
    minVoltageV: Number.isFinite(minVoltageV) ? minVoltageV : 0,
    worstPoint,
    points,
    perSegment,
  };
}

/** 校验并解析导入的 .telemetry.json 录包文件 */
export function parseTelemetryRecordingJson(rawText: string): TelemetryRecordingFile {
  const obj = JSON.parse(rawText);
  if (!obj || !Array.isArray(obj.frames) || obj.frames.length === 0) {
    throw new Error('无效的遥测录包文件：缺少 frames 数组或帧为空');
  }
  const frames: TelemetryRecordFrame[] = obj.frames
    .slice(0, MAX_RECORDING_FRAMES)
    .map((f: any, idx: number) => ({
      tMs: Number.isFinite(Number(f.tMs)) ? Number(f.tMs) : idx * 100,
      x: Number(f.x ?? f.odom_x ?? 0),
      y: Number(f.y ?? f.odom_y ?? 0),
      yawDeg: Number(f.yawDeg ?? f.yaw ?? 0),
      vol: Number(f.vol ?? 0),
      matchPhase: Number(f.matchPhase ?? f.match_phase ?? 0),
      picked: Number(f.picked ?? 0),
      placed: Number(f.placed ?? 0),
      ...(typeof f.segHint === 'number' ? { segHint: f.segHint } : {}),
    }));

  const arrivedEvents: TelemetryArrivedEvent[] = Array.isArray(obj.arrivedEvents)
    ? obj.arrivedEvents.map((e: any) => ({
        tMs: Number(e.tMs ?? 0),
        step: Number(e.step ?? 0),
        x: Number(e.x ?? 0),
        y: Number(e.y ?? 0),
        yawDeg: Number(e.yawDeg ?? 0),
      }))
    : [];

  return {
    version: '1.0',
    recordedAt: String(obj.recordedAt ?? new Date().toISOString()),
    startParking: obj.startParking === 'parking2' ? 'parking2' : 'parking1',
    name: typeof obj.name === 'string' ? obj.name : undefined,
    frames,
    arrivedEvents,
  };
}

/** 双车同轴回放：任意时刻 t 插值得到的录包实车位姿 */
export interface RecordedCarPose {
  x: number;
  y: number;
  yawDeg: number;
  tMs: number;
  ended: boolean;
}

/** 仿真蓝车与录包绿车同轴同步误差 */
export interface DualCarSyncDelta {
  posErrMm: number;
  yawErrDeg: number;
}

/**
 * 按回放时间轴（含可调对齐偏移 timeOffsetS）对 10Hz 实车录包做二分 + 线性/最短角插值
 */
export function sampleRecordingAtTime(
  recording: TelemetryRecordingFile | null,
  timeS: number,
  timeOffsetS = 0
): RecordedCarPose | null {
  if (!recording || !Array.isArray(recording.frames) || recording.frames.length === 0) {
    return null;
  }
  const frames = recording.frames;
  const t0 = frames[0].tMs;
  const targetMs = t0 + (timeS + timeOffsetS) * 1000;

  if (targetMs <= frames[0].tMs) {
    const f = frames[0];
    return { x: f.x, y: f.y, yawDeg: f.yawDeg, tMs: f.tMs, ended: false };
  }
  const last = frames[frames.length - 1];
  if (targetMs >= last.tMs) {
    return { x: last.x, y: last.y, yawDeg: last.yawDeg, tMs: last.tMs, ended: true };
  }

  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].tMs <= targetMs) lo = mid;
    else hi = mid;
  }

  const a = frames[lo];
  const b = frames[hi];
  const dt = Math.max(1e-3, b.tMs - a.tMs);
  const alpha = Math.max(0, Math.min(1, (targetMs - a.tMs) / dt));
  const dyaw = wrapDeg(b.yawDeg - a.yawDeg);

  return {
    x: a.x + (b.x - a.x) * alpha,
    y: a.y + (b.y - a.y) * alpha,
    yawDeg: wrapDeg(a.yawDeg + dyaw * alpha),
    tMs: targetMs,
    ended: false,
  };
}

/** 计算同期仿真蓝车与录包实车绿车的位置差 (mm) 与航向差 (°) */
export function computeDualCarSyncDelta(
  sim: { x: number; y: number; yawDeg: number } | null,
  rec: RecordedCarPose | null
): DualCarSyncDelta | null {
  if (!sim || !rec) return null;
  return {
    posErrMm: Math.hypot(rec.x - sim.x, rec.y - sim.y) * 1000,
    yawErrDeg: wrapDeg(rec.yawDeg - sim.yawDeg),
  };
}

/** 生成可存档/答辩使用的 Markdown 实车误差复盘报告 */
export function generateTelemetryMarkdownReport(
  recording: TelemetryRecordingFile,
  report: TelemetryAnalysisReport
): string {
  const lines: string[] = [
    '# GC-2027 实车遥测轨迹复盘分析报告',
    '',
    `- **录制时间**：${recording.recordedAt}`,
    `- **发车区**：${recording.startParking === 'parking1' ? '启停区 1 (右下 180°)' : '启停区 2 (左下 180°)'}`,
    `- **有效采样帧数**：${report.frameCount} 帧（实测纯动 **${report.movingDurationS.toFixed(2)}s** / 含停留总时长 ${report.durationS.toFixed(2)}s / 仿真纯动预估 ${report.simTotalTravelTimeS.toFixed(2)}s）`,
    `- **全圈最大横向偏差 (Max CTE)**：**${report.maxCteMm.toFixed(1)} mm**`,
    `- **全圈均方根偏差 (RMS CTE)**：**${report.rmsCteMm.toFixed(1)} mm**`,
    `- **巡航航向跟踪误差**：最大 ${report.maxAbsYawErrDeg.toFixed(1)}° / RMS ${report.rmsYawErrDeg.toFixed(1)}°${report.pivotSkippedYawFrames > 0 ? `（已自动过滤 ${report.pivotSkippedYawFrames} 帧原地 Pivot 旋转过渡）` : ''}`,
    `- **全程最低总线电压**：${report.minVoltageV > 0 ? `${report.minVoltageV.toFixed(2)} V` : '--'}`,
  ];

  if (report.worstPoint) {
    const wp = report.worstPoint;
    lines.push(
      `- **最险偏差点**：段 ${wp.segIdx + 1} @ 实测 (${wp.x.toFixed(3)}, ${wp.y.toFixed(3)})m vs 理想 (${wp.refX.toFixed(3)}, ${wp.refY.toFixed(3)})m，CTE = **${wp.cteMm.toFixed(1)}mm**，航向差 ${wp.yawErrDeg >= 0 ? '+' : ''}${wp.yawErrDeg.toFixed(1)}°`
    );
  }

  lines.push(
    '',
    '## 逐段误差与耗时对比',
    '',
    '| 段号 | 赛程名称 | 采样帧 | 实测纯动(s) | 含停留总时(s) | 仿真纯动(s) | Max CTE(mm) | RMS CTE(mm) | 巡航最大航向差(°) |',
    '| :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |'
  );

  for (const s of report.perSegment) {
    lines.push(
      `| S${s.segIdx + 1} | ${s.segName} | ${s.frameCount} | ${s.movingDurationS.toFixed(2)} | ${s.actualDurationS.toFixed(2)} | ${s.simTravelTimeS.toFixed(2)} | ${s.maxCteMm.toFixed(1)} | ${s.rmsCteMm.toFixed(1)} | ${s.maxAbsYawErrDeg.toFixed(1)} |`
    );
  }

  lines.push('');
  return lines.join('\n');
}
