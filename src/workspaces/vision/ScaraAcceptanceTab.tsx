import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Crosshair,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { SCARA_21_CFG, solveScara21IK } from '../../core/scaraKinematics';
import {
  computeFrontTrayDocking,
  evaluateSideProfileClearance,
  liftServoDegToWorldBottomZ,
  normalizeDeg360,
  SCARA_STEP_Z,
  Scara4DofPose,
  ScaraBlockHeightOption,
  ScaraWorldBlocksState,
} from '../../core/scaraMotion';
import { VisionHealthResponse } from '../../core/visionClient';
import { useComm } from '../../contexts/CommContext';
import { useAppToast } from '../../contexts/AppToastContext';
import { useScaraState, useTelemetrySnapshot } from '../../core/telemetryStore';
import { BLOCK_COLOR_STYLE, ScaraLiveFrame } from './Scara4DofStageDeck';

interface AcceptanceRecord {
  id: number;
  time: string;
  summary: string;
  ok: boolean;
}

interface ScaraAcceptanceTabProps {
  visionHealth: VisionHealthResponse | null;
  visionOnline: boolean;
  /** 来自左下 4DOF TWIN 的 60fps 实时姿态与动态物块状态（驱动右侧正交 XZ 主视图同步运动） */
  liveFrame?: ScaraLiveFrame | null;
  /** 点击右侧基准工位或视觉偏置时，反向驱动左下 XY 俯视 + 右侧 XZ 正视双图同步摆臂 */
  onPreviewTarget?: (
    pose: Scara4DofPose,
    label: string,
    sceneKind: 'turntable' | 'rings',
    blocks: ScaraWorldBlocksState
  ) => void;
}

interface AnchorPreset {
  id: 'ring2' | 'stack2' | 'ring1' | 'ring3' | 'turntable' | 'tray_s1' | 'fold';
  label: string;
  x: number;
  y: number;
  z: number;
  liftServoDeg: number;
  trayServoDeg: number;
  gripperRatio: number;
  sceneKind: 'turntable' | 'rings';
  buildBlocks: () => ScaraWorldBlocksState;
}

const ANCHOR_PRESETS: AnchorPreset[] = [
  {
    id: 'ring2',
    label: '中环 2',
    x: 0,
    y: 245,
    z: 0,
    liftServoDeg: 120,
    trayServoDeg: 0,
    gripperRatio: 1,
    sceneKind: 'rings',
    buildBlocks: () => ({
      carried: 'green',
      tray: { 1: 'red', 2: null, 3: 'blue' },
      ringL1: { 1: null, 2: null, 3: null },
      ringL2: { 1: null, 2: null, 3: null },
      turntable: [],
    }),
  },
  {
    id: 'stack2',
    label: '二层中环',
    x: 0,
    y: 245,
    z: 70,
    liftServoDeg: 85,
    trayServoDeg: 0,
    gripperRatio: 1,
    sceneKind: 'rings',
    buildBlocks: () => ({
      carried: 'green',
      tray: { 1: 'red', 2: null, 3: 'blue' },
      ringL1: { 1: 'red', 2: 'green', 3: 'blue' },
      ringL2: { 1: null, 2: null, 3: null },
      turntable: [],
    }),
  },
  {
    id: 'ring1',
    label: '左环 1',
    x: -150,
    y: 245,
    z: 0,
    liftServoDeg: 120,
    trayServoDeg: 0,
    gripperRatio: 1,
    sceneKind: 'rings',
    buildBlocks: () => ({
      carried: 'red',
      tray: { 1: null, 2: 'green', 3: 'blue' },
      ringL1: { 1: null, 2: null, 3: null },
      ringL2: { 1: null, 2: null, 3: null },
      turntable: [],
    }),
  },
  {
    id: 'ring3',
    label: '右环 3',
    x: 150,
    y: 245,
    z: 0,
    liftServoDeg: 120,
    trayServoDeg: 0,
    gripperRatio: 1,
    sceneKind: 'rings',
    buildBlocks: () => ({
      carried: 'blue',
      tray: { 1: 'red', 2: 'green', 3: null },
      ringL1: { 1: null, 2: null, 3: null },
      ringL2: { 1: null, 2: null, 3: null },
      turntable: [],
    }),
  },
  {
    id: 'turntable',
    label: '转盘心',
    x: 0,
    y: 278,
    z: 30,
    liftServoDeg: 65,
    trayServoDeg: 0,
    gripperRatio: 1,
    sceneKind: 'turntable',
    buildBlocks: () => ({
      carried: 'red',
      tray: { 1: null, 2: null, 3: null },
      ringL1: { 1: null, 2: null, 3: null },
      ringL2: { 1: null, 2: null, 3: null },
      turntable: [
        { x: 86.6, y: 328, color: 'green' },
        { x: -86.6, y: 328, color: 'blue' },
      ],
    }),
  },
  {
    id: 'tray_s1',
    label: '载台 S1',
    x: 0,
    y: 145,
    z: 40,
    liftServoDeg: 55,
    trayServoDeg: 90,
    gripperRatio: 1,
    sceneKind: 'turntable',
    buildBlocks: () => ({
      carried: 'red',
      tray: { 1: null, 2: 'green', 3: 'blue' },
      ringL1: { 1: null, 2: null, 3: null },
      ringL2: { 1: null, 2: null, 3: null },
      turntable: [],
    }),
  },
  {
    id: 'fold',
    label: '巡航避让',
    x: 0,
    y: 145,
    z: 90,
    liftServoDeg: 15,
    trayServoDeg: 0,
    gripperRatio: 0.45,
    sceneKind: 'turntable',
    buildBlocks: () => ({
      carried: null,
      tray: { 1: 'red', 2: 'green', 3: 'blue' },
      ringL1: { 1: null, 2: null, 3: null },
      ringL2: { 1: null, 2: null, 3: null },
      turntable: [],
    }),
  },
];

// 《物流车2.1.STEP》工作区正面视图（XZ 正视投影，严格与左 XY 俯视图左右对齐）：
// 横轴 X ∈ [-260, +260] mm（完整容纳左/右肘摆动轨迹，不裁切环1/环3处肘关节）
// 纵轴 Z ∈ [-24, 428] mm（地面 Z=0 → 400mm 检具顶线）
const SVG_W = 296;
const SVG_H = 204;
const X_MIN = -260;
const X_MAX = 260;
const Z_MIN = -24;
const Z_MAX = 428;
const BLOCK_DIAM_MM = 56;

function toSvgXAxis(xMm: number): number {
  return ((xMm - X_MIN) / (X_MAX - X_MIN)) * SVG_W;
}

function toSvgZAxis(zMm: number): number {
  return SVG_H - ((zMm - Z_MIN) / (Z_MAX - Z_MIN)) * SVG_H;
}

function xSpanPx(dxMm: number): number {
  return (dxMm / (X_MAX - X_MIN)) * SVG_W;
}

function zSpanPx(dzMm: number): number {
  return (dzMm / (Z_MAX - Z_MIN)) * SVG_H;
}

const DEFAULT_FALLBACK_POSE: Scara4DofPose = {
  x_mm: 0,
  y_mm: 145,
  z_mm: 90,
  liftServoDeg: 15,
  trayServoDeg: 0,
  gripperRatio: 0.45,
};

const EMPTY_BLOCKS: ScaraWorldBlocksState = {
  carried: null,
  tray: { 1: null, 2: null, 3: null },
  ringL1: { 1: null, 2: null, 3: null },
  ringL2: { 1: null, 2: null, 3: null },
  turntable: [],
};

/**
 * ④ 《物流车2.1.STEP》工作区正面视图（XZ 主视图）& 视觉→执行验收子页
 * - 与左下 4DOF TWIN（XY 俯视图）构成经典机械工程「俯视图 + 主视图」60fps 双向正交投影：
 *   环1(-150) / 环2(0) / 环3(+150) 一字排开绝不叠压，左右立柱 M1/M2 对称呈现，
 *   三托杯按真实旋转角做景深排序穿梭，全卡片固定行高与等宽数字彻底杜绝 0px 抖动
 */
export const ScaraAcceptanceTab: React.FC<ScaraAcceptanceTabProps> = ({
  visionHealth,
  visionOnline,
  liveFrame = null,
  onPreviewTarget,
}) => {
  const { serial } = useComm();
  const { pushToast } = useAppToast();
  const telemetry = useTelemetrySnapshot();
  const scara = useScaraState();

  const [anchorId, setAnchorId] = useState<AnchorPreset['id']>('ring2');
  const [blockHeightMm, setBlockHeightMm] = useState<ScaraBlockHeightOption>(70);
  const [dxMm, setDxMm] = useState(0);
  const [dyMm, setDyMm] = useState(0);
  const [records, setRecords] = useState<AcceptanceRecord[]>([]);

  const anchor = ANCHOR_PRESETS.find((a) => a.id === anchorId) ?? ANCHOR_PRESETS[0];
  const targetX = anchor.x + dxMm;
  const targetY = anchor.y + dyMm;

  const pushPreviewToDualViews = (
    nextAnchor: AnchorPreset,
    nextDx: number,
    nextDy: number,
    nextBlockHeightMm: ScaraBlockHeightOption = blockHeightMm
  ) => {
    const resolvedZ = nextAnchor.id === 'stack2' ? nextBlockHeightMm : nextAnchor.z;
    onPreviewTarget?.(
      {
        x_mm: nextAnchor.x + nextDx,
        y_mm: nextAnchor.y + nextDy,
        z_mm: resolvedZ,
        liftServoDeg: nextAnchor.liftServoDeg,
        trayServoDeg: nextAnchor.trayServoDeg,
        gripperRatio: nextAnchor.gripperRatio,
      },
      `${nextAnchor.label}${nextDx || nextDy ? ` Δ(${nextDx},${nextDy})` : ''}`,
      nextAnchor.sceneKind,
      nextAnchor.buildBlocks()
    );
  };

  const targetIk = useMemo(() => solveScara21IK(targetX, targetY, 0), [targetX, targetY]);

  const livePose = liveFrame?.pose ?? DEFAULT_FALLBACK_POSE;
  const livePhase = liveFrame?.phase ?? 'idle';
  const liveBranch = liveFrame?.branch ?? 0;
  const liveSceneKind = liveFrame?.sceneKind ?? 'turntable';
  const liveBlocks = liveFrame?.blocks ?? EMPTY_BLOCKS;
  const liveIk = useMemo(
    () => solveScara21IK(livePose.x_mm, livePose.y_mm, liveBranch),
    [livePose.x_mm, livePose.y_mm, liveBranch]
  );

  // 3 个储物盘托杯的真实 XY 投影（在 XZ 正视图里按 cupY 从后往前景深排序渲染）
  const trayDock = useMemo(
    () => computeFrontTrayDocking(livePose.trayServoDeg),
    [livePose.trayServoDeg]
  );
  const trayDegNorm = normalizeDeg360(livePose.trayServoDeg);
  const frontTrayBlock = trayDock.frontPresence > 0.35 ? liveBlocks.tray[trayDock.nearestSlot] : null;

  const trayCupsXZ = useMemo(() => {
    const trayCy = 82;
    const trayCupR = 63;
    return ([1, 2, 3] as const)
      .map((slot) => {
        const baseOffsetDeg = -90 * slot;
        const worldAngleDeg = 90 - (baseOffsetDeg + livePose.trayServoDeg);
        const rad = (worldAngleDeg * Math.PI) / 180;
        const x = Math.cos(rad) * trayCupR;
        const y = trayCy + Math.sin(rad) * trayCupR;
        const depthNorm = Math.max(0, Math.min(1, (y - (trayCy - trayCupR)) / (2 * trayCupR)));
        const isDocked = Math.hypot(x, y - 145) < 12;
        return {
          slot,
          x,
          y,
          depthNorm,
          isDocked,
          block: liveBlocks.tray[slot],
        };
      })
      .sort((a, b) => a.y - b.y);
  }, [livePose.trayServoDeg, liveBlocks.tray]);

  const turntableHasBlockUnderEE = liveBlocks.turntable.some(
    (b) => Math.hypot(b.x - livePose.x_mm, b.y - livePose.y_mm) < 42
  );
  const nearestRingUnderEE = SCARA_21_CFG.rings.find(
    (r) => Math.hypot(livePose.x_mm - r.x, livePose.y_mm - r.y) < 45
  );
  const ringHasL1UnderEE = Boolean(
    nearestRingUnderEE && liveBlocks.ringL1[nearestRingUnderEE.id as 1 | 2 | 3]
  );

  const sideEval = useMemo(
    () =>
      evaluateSideProfileClearance({
        pose: livePose,
        phase: livePhase,
        blockHeightMm,
        hasCarriedBlock: Boolean(liveBlocks.carried),
        frontTrayHasCup: trayDock.frontPresence > 0.25,
        frontTrayHasBlock: Boolean(frontTrayBlock),
        turntableHasBlockUnderEE,
        ringHasL1UnderEE,
        sceneKind: liveSceneKind,
      }),
    [
      livePose,
      livePhase,
      blockHeightMm,
      liveBlocks.carried,
      trayDock.frontPresence,
      frontTrayBlock,
      turntableHasBlockUnderEE,
      ringHasL1UnderEE,
      liveSceneKind,
    ]
  );

  const isAllSafe = liveIk.safe && !sideEval.collision;
  const statusColor = isAllSafe ? 'var(--success)' : 'var(--danger)';

  const visionTarget = visionOnline ? visionHealth?.target : undefined;
  const hasVisionPhys =
    Boolean(visionTarget?.found) &&
    visionTarget?.phys_x_mm !== null &&
    visionTarget?.phys_x_mm !== undefined &&
    visionTarget?.phys_y_mm !== null &&
    visionTarget?.phys_y_mm !== undefined;

  const appendRecord = (summary: string, ok: boolean) => {
    const time = new Date().toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setRecords((prev) => [{ id: Date.now() + Math.random(), time, summary, ok }, ...prev].slice(0, 8));
  };

  const handleSyncFromVision = () => {
    if (!hasVisionPhys || !visionTarget) return;
    const nx = Number(visionTarget.phys_x_mm!.toFixed(1));
    const ny = Number(visionTarget.phys_y_mm!.toFixed(1));
    setDxMm(nx);
    setDyMm(ny);
    pushPreviewToDualViews(anchor, nx, ny);
    pushToast(
      `已同步视觉物理偏置 (${nx.toFixed(1)}, ${ny.toFixed(1)} mm) 并联动双视图预览`,
      'info'
    );
  };

  const handleSendArmOffset = async (found: boolean) => {
    if (found && !targetIk.safe) {
      pushToast(`拦截下发：目标 (${targetX.toFixed(1)}, ${targetY.toFixed(1)}mm) ${targetIk.reason}`, 'warning');
      appendRecord(`拦截危险偏置 (${dxMm},${dyMm}) · ${targetIk.reason}`, false);
      return;
    }
    try {
      await serial.sendArmOffset(found ? dxMm : 0, found ? dyMm : 0, found);
      appendRecord(
        found
          ? `ARM_OFFSET (${dxMm >= 0 ? '+' : ''}${dxMm}, ${dyMm >= 0 ? '+' : ''}${dyMm}mm) @ ${anchor.label}`
          : 'ARM_OFFSET found=false (唤醒重试)',
        true
      );
    } catch (err: any) {
      appendRecord(`发送失败: ${err?.message ?? err}`, false);
    }
  };

  const handleActionCheck = async (cmd: 'HOME' | 'PICK_TEST' | 'PLACE_TEST', label: string) => {
    try {
      await serial.client.sendFrame('SCARA_ACTION', { cmd });
      appendRecord(`执行验收：${label}`, true);
      pushToast(`已下发验收动作：${label}`, 'info');
    } catch (err: any) {
      appendRecord(`${label} 失败: ${err?.message ?? err}`, false);
      pushToast(`动作下发失败: ${err?.message ?? err}`, 'error');
    }
  };

  const eeSvgX = toSvgXAxis(livePose.x_mm);
  const bottomSvgZ = toSvgZAxis(sideEval.bottomZMm);
  const gripSvgZ = toSvgZAxis(sideEval.gripCenterZMm);
  const blockWpx = xSpanPx(BLOCK_DIAM_MM);
  const blockHpx = zSpanPx(blockHeightMm);
  const jawHalfSpread = liveBlocks.carried
    ? blockWpx / 2 + 1.5
    : 7.5 - livePose.gripperRatio * 3.5;

  const liveTrail = liveFrame?.trail ?? [];

  const renderBlockRect = (
    key: string,
    centerXMm: number,
    baseZMm: number,
    colorKey: 'red' | 'green' | 'blue',
    opacity = 0.92,
    scale = 1
  ) => {
    const st = BLOCK_COLOR_STYLE[colorKey];
    const w = blockWpx * scale;
    const h = blockHpx * scale;
    const x = toSvgXAxis(centerXMm) - w / 2;
    const y = toSvgZAxis(baseZMm + blockHeightMm * scale);
    return (
      <g key={key} opacity={opacity}>
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          fill={st.fill}
          fillOpacity={0.86}
          stroke={st.stroke}
          strokeWidth={1.3}
        />
        <line
          x1={x + 1}
          y1={y + 1.2}
          x2={x + w - 1}
          y2={y + 1.2}
          stroke="#ffffff"
          strokeOpacity={0.55}
          strokeWidth={1}
        />
      </g>
    );
  };

  return (
    <div className="space-y-2.5 text-[11px]">
      {/* 2.1 SCARA 工作区正面视图（XZ 主视图 · 全行固定高度 0px 抖动） */}
      <div
        className="p-2.5 border-2 space-y-1.5"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: isAllSafe ? 'var(--border-strong)' : 'var(--danger)',
          boxShadow: '2px 2px 0 var(--border-strong)',
        }}
      >
        {/* 顶行锁定高度 h-5，右胶囊固定宽度 w-[62px] 杜绝数字变宽引发抖动 */}
        <div className="h-5 flex items-center justify-between gap-1 flex-nowrap overflow-hidden">
          <span className="font-bold flex items-center gap-1 text-[11px] min-w-0 whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
            {isAllSafe ? (
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--success)' }} />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--danger)' }} />
            )}
            <span className="truncate">2.1 XZ 工作区正视</span>
          </span>

          <div className="flex items-center gap-1 shrink-0">
            <div className="inline-flex border font-mono-num text-[9px] tabular-nums" style={{ borderColor: 'var(--border-strong)' }}>
              {([60, 70, 80] as const).map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => {
                    setBlockHeightMm(h);
                    if (liveFrame?.source === 'acceptance' && anchor.id === 'stack2') {
                      pushPreviewToDualViews(anchor, dxMm, dyMm, h);
                    }
                  }}
                  className="w-[22px] text-center py-px font-black cursor-pointer"
                  style={
                    blockHeightMm === h
                      ? { backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)' }
                      : { backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)' }
                  }
                  title={`切换物块仿真高度为 ${h} mm（2027 赛题上限 80mm）`}
                >
                  {h}
                </button>
              ))}
            </div>
            <span
              className="w-[62px] text-center py-0.5 text-[9.5px] font-mono-num font-bold tracking-tight tabular-nums whitespace-nowrap shrink-0"
              style={{
                backgroundColor: isAllSafe ? '#1a1a1a' : 'var(--danger)',
                color: isAllSafe ? '#e6bc5a' : '#fff',
              }}
            >
              {sideEval.collision
                ? '⚠ 干涉'
                : liveIk.safe
                  ? `μ=${liveIk.muMinDeg.toFixed(0)}°`
                  : `⚠ ${liveIk.status}`}
            </span>
          </div>
        </div>

        {/* 2D SVG 《物流车2.1.STEP》工作区正面视图 (X ∈ [-225,+225], Z ∈ [0,400]) */}
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-[196px] border-2 block"
          style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}
        >
          {/* 背景 Z 标高线 + 300×400 车体检具框轮廓 (X = ±150, Z = 0..400) */}
          {[90, 154.5, 215, 400].map((gz) => (
            <line
              key={`zgrid-${gz}`}
              x1={16}
              y1={toSvgZAxis(gz)}
              x2={SVG_W}
              y2={toSvgZAxis(gz)}
              stroke={
                gz === 400
                  ? 'rgba(255, 77, 79, 0.55)'
                  : gz === 215
                    ? 'rgba(230, 188, 90, 0.28)'
                    : 'rgba(242, 232, 213, 0.08)'
              }
              strokeDasharray={gz === 400 ? '4 2' : gz === 215 ? '3 3' : '2 3'}
              strokeWidth={gz === 400 ? 1.1 : 1}
            />
          ))}
          {/* 300×400 车体宽度参考虚线 (X = -150 / +150) */}
          {[-150, 0, 150].map((gx) => (
            <line
              key={`xgrid-${gx}`}
              x1={toSvgXAxis(gx)}
              y1={toSvgZAxis(400)}
              x2={toSvgXAxis(gx)}
              y2={toSvgZAxis(0)}
              stroke={gx === 0 ? 'rgba(242, 232, 213, 0.14)' : 'rgba(242, 232, 213, 0.18)'}
              strokeDasharray="3 3"
              strokeWidth={1}
            />
          ))}

          {/* 左侧 Z 轴真实离地刻度 */}
          {[0, 90, 215, 400].map((gz) => (
            <text
              key={`zlbl-${gz}`}
              x={2}
              y={toSvgZAxis(gz) + 2.5}
              fill={gz === 400 ? '#ff7875' : 'rgba(242, 232, 213, 0.55)'}
              fontSize={7}
              fontFamily="monospace"
            >
              {gz}
            </text>
          ))}
          <text
            x={SVG_W - 4}
            y={toSvgZAxis(400) - 3}
            textAnchor="end"
            fill="rgba(255, 110, 110, 0.85)"
            fontSize={7}
            fontFamily="sans-serif"
          >
            300×400 检具限高
          </text>
          <text
            x={SVG_W - 4}
            y={toSvgZAxis(215) - 3}
            textAnchor="end"
            fill="rgba(230, 188, 90, 0.72)"
            fontSize={7}
            fontFamily="sans-serif"
          >
            巡航底面 Z=215
          </text>

          {/* 地面基准面 Z=0 */}
          <rect x={0} y={toSvgZAxis(0)} width={SVG_W} height={SVG_H - toSvgZAxis(0)} fill="rgba(242, 232, 213, 0.08)" />
          <line x1={0} y1={toSvgZAxis(0)} x2={SVG_W} y2={toSvgZAxis(0)} stroke="#f5ebd6" strokeOpacity={0.62} strokeWidth={1.5} />

          {/* 车体双层底盘背景轮廓 (X ∈ [-150, +150], Z = 45..115) */}
          <rect
            x={toSvgXAxis(-150)}
            y={toSvgZAxis(SCARA_STEP_Z.DECK_HIGH_TOP)}
            width={xSpanPx(300)}
            height={zSpanPx(SCARA_STEP_Z.DECK_HIGH_TOP - SCARA_STEP_Z.DECK_LOW_TOP)}
            fill="rgba(242, 232, 213, 0.04)"
            stroke="rgba(242, 232, 213, 0.22)"
            strokeWidth={1}
          />
          <line
            x1={toSvgXAxis(-150)}
            y1={toSvgZAxis(SCARA_STEP_Z.DECK_HIGH_TOP)}
            x2={toSvgXAxis(150)}
            y2={toSvgZAxis(SCARA_STEP_Z.DECK_HIGH_TOP)}
            stroke="rgba(242, 232, 213, 0.42)"
            strokeWidth={1.4}
          />

          {/* 左右双电机立柱 + 达妙电机机身 + 输出轴（消除立柱与主动杆之间的视觉断层） */}
          <g>
            {/* 左柱 M1(L @ -100): 立柱 115..294 → 电机机身 294..344 → 输出轴 344..360 */}
            <rect
              x={toSvgXAxis(-100) - 4.5}
              y={toSvgZAxis(SCARA_STEP_Z.COL_L_TOP)}
              width={9}
              height={zSpanPx(SCARA_STEP_Z.COL_L_TOP - SCARA_STEP_Z.DECK_HIGH_TOP)}
              fill="#222222"
              stroke="rgba(245, 235, 214, 0.58)"
              strokeWidth={1.1}
            />
            <rect
              x={toSvgXAxis(-100) - 7}
              y={toSvgZAxis(344)}
              width={14}
              height={zSpanPx(344 - SCARA_STEP_Z.COL_L_TOP)}
              fill="#2a241d"
              stroke="#e6bc5a"
              strokeWidth={1.1}
            />
            <line
              x1={toSvgXAxis(-100)}
              y1={toSvgZAxis(344)}
              x2={toSvgXAxis(-100)}
              y2={toSvgZAxis(SCARA_STEP_Z.UPPER_L)}
              stroke="#e6bc5a"
              strokeWidth={3}
            />

            {/* 右柱 M2(R @ +100): 立柱 115..270 → 电机机身 270..320 → 输出轴 320..336 */}
            <rect
              x={toSvgXAxis(100) - 4.5}
              y={toSvgZAxis(SCARA_STEP_Z.COL_R_TOP)}
              width={9}
              height={zSpanPx(SCARA_STEP_Z.COL_R_TOP - SCARA_STEP_Z.DECK_HIGH_TOP)}
              fill="#222222"
              stroke="rgba(230, 188, 90, 0.58)"
              strokeWidth={1.1}
            />
            <rect
              x={toSvgXAxis(100) - 7}
              y={toSvgZAxis(320)}
              width={14}
              height={zSpanPx(320 - SCARA_STEP_Z.COL_R_TOP)}
              fill="#2a241d"
              stroke="#b88f34"
              strokeWidth={1.1}
            />
            <line
              x1={toSvgXAxis(100)}
              y1={toSvgZAxis(320)}
              x2={toSvgXAxis(100)}
              y2={toSvgZAxis(SCARA_STEP_Z.UPPER_R)}
              stroke="#b88f34"
              strokeWidth={3}
            />

            <text x={toSvgXAxis(-100)} y={toSvgZAxis(312)} textAnchor="middle" fill="#f5ebd6" fontSize={6.5} fontWeight="bold" fontFamily="monospace">
              M1
            </text>
            <text x={toSvgXAxis(100)} y={toSvgZAxis(288)} textAnchor="middle" fill="#e6bc5a" fontSize={6.5} fontWeight="bold" fontFamily="monospace">
              M2
            </text>
          </g>

          {/* 车载旋转储物盘 3 个托杯（按 Y 景深由后向前排序：不透底，避免后排物块穿透前景空托杯造成视觉混淆） */}
          <g>
            {trayCupsXZ.map((cup) => {
              const scale = 0.78 + cup.depthNorm * 0.22;
              const cupW = (blockWpx + 5) * scale;
              const cupX = toSvgXAxis(cup.x) - cupW / 2;
              const cupTopY = toSvgZAxis(SCARA_STEP_Z.TRAY_CUP_TOP);
              const cupH = zSpanPx(SCARA_STEP_Z.TRAY_CUP_TOP - SCARA_STEP_Z.DECK_HIGH_TOP);
              const op = 0.42 + cup.depthNorm * 0.58;
              return (
                <g key={`xz-cup-${cup.slot}`} opacity={op}>
                  {cup.block &&
                    renderBlockRect(`xz-cup-blk-${cup.slot}`, cup.x, SCARA_STEP_Z.DECK_HIGH_TOP, cup.block, 0.96, scale)}
                  <rect
                    x={cupX}
                    y={cupTopY}
                    width={cupW}
                    height={cupH}
                    fill={cup.isDocked ? '#3d1616' : '#241f18'}
                    fillOpacity={cup.block ? 0.62 : 0.94}
                    stroke={cup.isDocked ? '#ff4d4f' : '#d4a843'}
                    strokeWidth={cup.isDocked ? 1.7 : 1.1}
                  />
                  <line x1={cupX + 1} y1={cupTopY} x2={cupX + cupW - 1} y2={cupTopY} stroke="#141414" strokeWidth={1.6} />
                  <text
                    x={toSvgXAxis(cup.x)}
                    y={toSvgZAxis(131)}
                    textAnchor="middle"
                    fill="#f5ebd6"
                    fontSize={7.2}
                    fontWeight="bold"
                    fontFamily="monospace"
                  >
                    S{cup.slot}
                  </text>
                </g>
              );
            })}
          </g>

          {/* 前景工作区 1：原料转盘 Ø300 台面 (X ∈ [-150,+150], Z=0..90mm) + 转盘上剩余待抓物块 */}
          {liveSceneKind === 'turntable' && (
            <g>
              <rect
                x={toSvgXAxis(-150)}
                y={toSvgZAxis(SCARA_STEP_Z.TURNTABLE_TOP)}
                width={xSpanPx(300)}
                height={zSpanPx(SCARA_STEP_Z.TURNTABLE_TOP)}
                fill="rgba(204, 0, 0, 0.14)"
                stroke="rgba(255, 92, 92, 0.72)"
                strokeWidth={1.3}
              />
              <text
                x={toSvgXAxis(0)}
                y={toSvgZAxis(38)}
                textAnchor="middle"
                fill="rgba(255, 145, 145, 0.92)"
                fontSize={7.8}
                fontWeight="bold"
                fontFamily="sans-serif"
              >
                原料转盘 Ø300 · Z=90mm
              </text>
              {[...liveBlocks.turntable]
                .sort((a, b) => b.y - a.y)
                .map((blk, i) => {
                  const isFront = blk.y < 240;
                  return renderBlockRect(
                    `xz-tt-${i}`,
                    blk.x,
                    SCARA_STEP_Z.TURNTABLE_TOP,
                    blk.color,
                    isFront ? 0.95 : 0.72,
                    isFront ? 1 : 0.9
                  );
                })}
            </g>
          )}

          {/* 前景工作区 2：地面三环（环1 -150 / 环2 0 / 环3 +150 一字排开 + 独立一层/二层物块） */}
          {SCARA_21_CFG.rings.map((ring) => {
            const rid = ring.id as 1 | 2 | 3;
            const rx = toSvgXAxis(ring.x);
            const l1 = liveSceneKind === 'rings' ? liveBlocks.ringL1[rid] : null;
            const l2 = liveSceneKind === 'rings' ? liveBlocks.ringL2[rid] : null;
            return (
              <g key={`xz-ring-${rid}`}>
                <line
                  x1={rx - 18}
                  y1={toSvgZAxis(0)}
                  x2={rx + 18}
                  y2={toSvgZAxis(0)}
                  stroke="#ffd166"
                  strokeOpacity={liveSceneKind === 'rings' ? 0.95 : 0.35}
                  strokeWidth={2.8}
                />
                <text
                  x={rx}
                  y={SVG_H - 3}
                  textAnchor="middle"
                  fill={liveSceneKind === 'rings' ? '#ffd166' : 'rgba(255, 209, 102, 0.45)'}
                  fontSize={7.5}
                  fontWeight="bold"
                  fontFamily="monospace"
                >
                  环{rid}
                </text>
                {l1 && renderBlockRect(`xz-r1-${rid}`, ring.x, 0, l1, 0.92)}
                {l2 && renderBlockRect(`xz-r2-${rid}`, ring.x, blockHeightMm, l2, 0.96)}
              </g>
            );
          })}

          {/* 真实 X-Z 门型运动轨迹拖尾（按物块底面真实离地高度绘制） */}
          {liveTrail.length >= 2 && (
            <polyline
              fill="none"
              stroke="#ffd166"
              strokeOpacity={0.85}
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={liveTrail
                .map((p) => {
                  const zBot = liftServoDegToWorldBottomZ(p.liftServoDeg, blockHeightMm);
                  return `${toSvgXAxis(p.x).toFixed(1)},${toSvgZAxis(zBot).toFixed(1)}`;
                })
                .join(' ')}
            />
          )}

          {/* 左右双层错层五连杆真实正面投影（带垂直肘销柱，彻底消除主动杆与从动杆悬空断层） */}
          {liveIk.elbowL && liveIk.elbowR && (
            <g>
              {/* 右臂低层 (M2 336 → 肘销 336..366 → 末端 366) */}
              <line
                x1={toSvgXAxis(liveIk.baseR.x)}
                y1={toSvgZAxis(SCARA_STEP_Z.UPPER_R)}
                x2={toSvgXAxis(liveIk.elbowR.x)}
                y2={toSvgZAxis(SCARA_STEP_Z.UPPER_R)}
                stroke={isAllSafe ? '#b88f34' : '#ff3b30'}
                strokeWidth={2.8}
                strokeLinecap="round"
              />
              <line
                x1={toSvgXAxis(liveIk.elbowR.x)}
                y1={toSvgZAxis(SCARA_STEP_Z.UPPER_R)}
                x2={toSvgXAxis(liveIk.elbowR.x)}
                y2={toSvgZAxis(SCARA_STEP_Z.FORE_R)}
                stroke="#f5ebd6"
                strokeWidth={2.4}
              />
              <line
                x1={toSvgXAxis(liveIk.elbowR.x)}
                y1={toSvgZAxis(SCARA_STEP_Z.FORE_R)}
                x2={eeSvgX}
                y2={toSvgZAxis(SCARA_STEP_Z.FORE_R)}
                stroke={isAllSafe ? '#d9cdb6' : '#ff6b6b'}
                strokeWidth={2.1}
                strokeLinecap="round"
              />
              <rect
                x={toSvgXAxis(liveIk.elbowR.x) - 3}
                y={toSvgZAxis(SCARA_STEP_Z.FORE_R) - 2}
                width={6}
                height={zSpanPx(SCARA_STEP_Z.FORE_R - SCARA_STEP_Z.UPPER_R) + 4}
                fill="#cc0000"
                stroke="#f5ebd6"
                strokeWidth={0.9}
              />

              {/* 左臂高层 (M1 360 → 肘销 360..390 → 末端 390) */}
              <line
                x1={toSvgXAxis(liveIk.baseL.x)}
                y1={toSvgZAxis(SCARA_STEP_Z.UPPER_L)}
                x2={toSvgXAxis(liveIk.elbowL.x)}
                y2={toSvgZAxis(SCARA_STEP_Z.UPPER_L)}
                stroke={isAllSafe ? '#e6bc5a' : '#ff3b30'}
                strokeWidth={3.2}
                strokeLinecap="round"
              />
              <line
                x1={toSvgXAxis(liveIk.elbowL.x)}
                y1={toSvgZAxis(SCARA_STEP_Z.UPPER_L)}
                x2={toSvgXAxis(liveIk.elbowL.x)}
                y2={toSvgZAxis(SCARA_STEP_Z.FORE_L)}
                stroke="#f5ebd6"
                strokeWidth={2.4}
              />
              <line
                x1={toSvgXAxis(liveIk.elbowL.x)}
                y1={toSvgZAxis(SCARA_STEP_Z.FORE_L)}
                x2={eeSvgX}
                y2={toSvgZAxis(SCARA_STEP_Z.FORE_L)}
                stroke={isAllSafe ? '#f5ebd6' : '#ff6b6b'}
                strokeWidth={2.3}
                strokeLinecap="round"
              />
              <rect
                x={toSvgXAxis(liveIk.elbowL.x) - 3}
                y={toSvgZAxis(SCARA_STEP_Z.FORE_L) - 2}
                width={6}
                height={zSpanPx(SCARA_STEP_Z.FORE_L - SCARA_STEP_Z.UPPER_L) + 4}
                fill="#e02424"
                stroke="#f5ebd6"
                strokeWidth={0.9}
              />
            </g>
          )}

          {/* 末端联轴块（同时套住左高 390mm 与右低 366mm 两根从动杆）+ Z 轴垂直升降杆 */}
          <line
            x1={eeSvgX}
            y1={toSvgZAxis(SCARA_STEP_Z.FORE_L)}
            x2={eeSvgX}
            y2={gripSvgZ - 6}
            stroke="#f5ebd6"
            strokeWidth={2.2}
          />
          <rect
            x={eeSvgX - 4.5}
            y={toSvgZAxis(SCARA_STEP_Z.FORE_L) - 2.5}
            width={9}
            height={zSpanPx(SCARA_STEP_Z.FORE_L - SCARA_STEP_Z.FORE_R) + 5}
            fill="#141414"
            stroke="#e6bc5a"
            strokeWidth={1.3}
          />

          {/* 爪中正在搬运的真实高度物块 */}
          {liveBlocks.carried &&
            renderBlockRect('xz-carried', livePose.x_mm, sideEval.bottomZMm, liveBlocks.carried, 0.96)}

          {/* 机械钳口：始终夹持在物块中上部腰位 */}
          <line
            x1={eeSvgX - jawHalfSpread}
            y1={gripSvgZ - 6}
            x2={eeSvgX + jawHalfSpread}
            y2={gripSvgZ - 6}
            stroke="#ffd166"
            strokeWidth={2}
          />
          <line
            x1={eeSvgX - jawHalfSpread}
            y1={gripSvgZ - 6}
            x2={eeSvgX - jawHalfSpread}
            y2={gripSvgZ + 6}
            stroke={liveBlocks.carried ? '#ff4d4f' : '#ffd166'}
            strokeWidth={2.2}
          />
          <line
            x1={eeSvgX + jawHalfSpread}
            y1={gripSvgZ - 6}
            x2={eeSvgX + jawHalfSpread}
            y2={gripSvgZ + 6}
            stroke={liveBlocks.carried ? '#ff4d4f' : '#ffd166'}
            strokeWidth={2.2}
          />

          {/* 实时「物块底面 ↔ 下方障碍顶面」毫米净空标尺 */}
          {Math.abs(sideEval.clearanceMm) >= 3 && (
            <g>
              <line
                x1={eeSvgX + blockWpx / 2 + 5}
                y1={bottomSvgZ}
                x2={eeSvgX + blockWpx / 2 + 5}
                y2={toSvgZAxis(sideEval.obstacleTopZMm)}
                stroke={sideEval.collision ? '#ff4d4f' : '#4ade80'}
                strokeWidth={1.4}
                strokeDasharray="2 1"
              />
              <text
                x={eeSvgX + blockWpx / 2 + 40 > SVG_W ? eeSvgX - blockWpx / 2 - 5 : eeSvgX + blockWpx / 2 + 8}
                y={(bottomSvgZ + toSvgZAxis(sideEval.obstacleTopZMm)) / 2 + 2.5}
                textAnchor={eeSvgX + blockWpx / 2 + 40 > SVG_W ? 'end' : 'start'}
                fill={sideEval.collision ? '#ff4d4f' : '#4ade80'}
                fontSize={7.2}
                fontWeight="bold"
                fontFamily="monospace"
              >
                {sideEval.clearanceMm >= 0 ? `+${Math.round(sideEval.clearanceMm)}` : Math.round(sideEval.clearanceMm)}mm
              </text>
            </g>
          )}
        </svg>

        {/* 单行固定高度 h-4 状态条（异常告警原地复用此行，彻底杜绝新增行导致高度跳动） */}
        <div
          className="h-4 leading-4 flex items-center justify-between gap-2 px-1 text-[9.5px] flex-nowrap overflow-hidden"
          style={{ color: isAllSafe ? 'var(--text-secondary)' : 'var(--danger)' }}
          title={
            isAllSafe
              ? undefined
              : !liveIk.safe
                ? liveIk.reason
                : `物块底面 Z=${Math.round(sideEval.bottomZMm)}mm 穿入下方「${sideEval.obstacleLabel}」(${Math.round(sideEval.obstacleTopZMm)}mm)`
          }
        >
          <span
            className="truncate font-semibold min-w-0"
            style={{ color: isAllSafe ? 'var(--text-primary)' : 'var(--danger)' }}
          >
            {isAllSafe
              ? `${liveFrame?.label ?? '待命'} · ${liveBlocks.carried ? `持${BLOCK_COLOR_STYLE[liveBlocks.carried].tag}块(${blockHeightMm}mm)` : '空爪'}`
              : `⚠ ${!liveIk.safe ? liveIk.reason : `底面 Z=${Math.round(sideEval.bottomZMm)} 穿入${sideEval.obstacleLabel}(${Math.round(sideEval.obstacleTopZMm)})`}`}
          </span>
          <span
            className="font-mono-num tabular-nums whitespace-nowrap shrink-0"
            style={{ color: trayDock.dockedSlot > 0 ? 'var(--accent-text)' : 'var(--text-muted)' }}
          >
            {trayDock.dockedSlot > 0 ? `S${trayDock.dockedSlot} 对接` : `0°避让 · ${String(Math.round(trayDegNorm)).padStart(3, ' ')}°`}
          </span>
        </div>

        {/* 3 格固定高度等宽 KPI 舱（tabular-nums 防数字跳宽） */}
        <div className="grid grid-cols-3 gap-1.5 font-mono-num tabular-nums text-[10px]">
          <div className="h-[38px] px-1.5 py-1 border flex flex-col justify-center text-center overflow-hidden" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans leading-tight truncate" style={{ color: 'var(--text-muted)' }}>物底 / 爪心 Z</div>
            <div className="font-bold leading-tight whitespace-nowrap">
              {Math.round(sideEval.bottomZMm)} / {Math.round(sideEval.gripCenterZMm)}
            </div>
          </div>
          <div className="h-[38px] px-1.5 py-1 border flex flex-col justify-center text-center overflow-hidden" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans leading-tight truncate" style={{ color: 'var(--text-muted)' }}>关节 L / R</div>
            <div className="font-bold leading-tight whitespace-nowrap">
              {liveIk.reachable ? `${liveIk.thetaLDeg.toFixed(0)}° / ${liveIk.thetaRDeg.toFixed(0)}°` : '--'}
            </div>
          </div>
          <div className="h-[38px] px-1.5 py-1 border flex flex-col justify-center text-center overflow-hidden" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans leading-tight truncate" style={{ color: 'var(--text-muted)' }}>
              距{sideEval.obstacleLabel}
            </div>
            <div className="font-bold leading-tight whitespace-nowrap" style={{ color: statusColor }}>
              {sideEval.clearanceMm >= 0 ? `+${Math.round(sideEval.clearanceMm)}` : Math.round(sideEval.clearanceMm)} mm
            </div>
          </div>
        </div>
      </div>

      {/* 基准工位 + 视觉偏置转发（点选工位或修改 dX/dY 双向联动左 XY 俯视 + 右 XZ 正视） */}
      <div
        className="p-2.5 border-2 space-y-2"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
      >
        <div className="h-6 flex items-center justify-between gap-1 flex-nowrap">
          <span className="font-semibold truncate min-w-0" style={{ color: 'var(--text-primary)' }}>
            基准位 + 视觉偏置 (ARM_OFFSET)
          </span>
          <button
            type="button"
            disabled={!hasVisionPhys}
            onClick={handleSyncFromVision}
            className="wb-btn !py-0.5 !px-1.5 text-[10px] w-[98px] justify-center whitespace-nowrap shrink-0"
            style={{ color: hasVisionPhys ? 'var(--cyan)' : 'var(--text-muted)' }}
            title={hasVisionPhys ? '将当前视觉实测物理偏差一键填入 dX / dY 并联动双视图' : '当前无锁定的视觉物理偏差目标'}
          >
            <Crosshair className="w-3 h-3 shrink-0" />
            <span>{hasVisionPhys ? '填入视觉实测' : '无视觉目标'}</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1">
          {ANCHOR_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setAnchorId(p.id);
                pushPreviewToDualViews(p, dxMm, dyMm);
              }}
              className={`wb-btn !py-0.5 !px-2 text-[10px] ${anchorId === p.id ? 'wb-btn-active' : ''}`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5 font-mono-num">
          <div>
            <label className="wb-label">视觉偏置 dX (mm)</label>
            <input
              type="number"
              step={1}
              value={dxMm}
              onChange={(e) => {
                const v = Number(e.target.value) || 0;
                setDxMm(v);
                pushPreviewToDualViews(anchor, v, dyMm);
              }}
              className="wb-input font-mono-num"
            />
          </div>
          <div>
            <label className="wb-label">视觉偏置 dY (mm)</label>
            <input
              type="number"
              step={1}
              value={dyMm}
              onChange={(e) => {
                const v = Number(e.target.value) || 0;
                setDyMm(v);
                pushPreviewToDualViews(anchor, dxMm, v);
              }}
              className="wb-input font-mono-num"
            />
          </div>
        </div>

        {!serial.isConnected ? (
          <button type="button" onClick={serial.connectLocalMock} className="wb-btn wb-btn-cyan w-full text-[11px]">
            <Cpu className="w-3.5 h-3.5" />
            <span>未连 H7 · 点此启动离线虚拟车验收</span>
          </button>
        ) : (
          <div className="space-y-1.5">
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => handleSendArmOffset(true)}
                className="wb-btn wb-btn-primary col-span-2 text-[11px]"
              >
                <Send className="w-3 h-3" />
                <span>下发偏置验收</span>
              </button>
              <button
                type="button"
                onClick={() => handleSendArmOffset(false)}
                className="wb-btn text-[11px]"
                title="通知 H7 目标未检出，立即重试识图"
              >
                未找到
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1">
              <button type="button" onClick={() => handleActionCheck('HOME', '回零 HOME')} className="wb-btn !py-1 text-[10px]">
                回零
              </button>
              <button type="button" onClick={() => handleActionCheck('PICK_TEST', '夹取测试')} className="wb-btn !py-1 text-[10px]">
                夹取验收
              </button>
              <button type="button" onClick={() => handleActionCheck('PLACE_TEST', '放置测试')} className="wb-btn !py-1 text-[10px]">
                放置验收
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 执行状态回显 + 验收流水 */}
      <div
        className="p-2.5 border-2 space-y-1.5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-semibold flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
            <Crosshair className="w-3 h-3" style={{ color: 'var(--cyan)' }} />
            <span>执行验收流水</span>
          </span>
          <div className="flex items-center gap-2 font-mono-num">
            <span style={{ color: 'var(--text-muted)' }}>
              抓 {telemetry.picked} · 放 {telemetry.placed}
              {scara ? ` · ${scara.gripperOpen ? '爪开' : '爪闭'}` : ''}
            </span>
            {records.length > 0 && (
              <button type="button" onClick={() => setRecords([])} title="清空验收流水">
                <Trash2 className="w-3 h-3" style={{ color: 'var(--text-muted)' }} />
              </button>
            )}
          </div>
        </div>

        {records.length === 0 ? (
          <div className="text-[10px] py-1" style={{ color: 'var(--text-muted)' }}>
            暂无验收记录；底层电机 MIT 调参/2EC 写零点请使用独立实验室工装 `Tools/scara_sim/scara_visualizer.html`。
          </div>
        ) : (
          <div className="space-y-1 max-h-28 overflow-y-auto font-mono-num text-[10px]">
            {records.map((r) => (
              <div
                key={r.id}
                className="flex items-center gap-1.5 px-1.5 py-0.5 border"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <CheckCircle2
                  className="w-3 h-3 shrink-0"
                  style={{ color: r.ok ? 'var(--success)' : 'var(--danger)' }}
                />
                <span style={{ color: 'var(--text-muted)' }}>{r.time}</span>
                <span className="truncate" style={{ color: r.ok ? 'var(--text-primary)' : 'var(--danger)' }}>
                  {r.summary}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
