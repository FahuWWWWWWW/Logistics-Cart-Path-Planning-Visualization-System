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
  /** 来自左下 4DOF TWIN 的 60fps 实时姿态与动态物块状态（驱动右侧正交 YZ 侧视剖面图同步运动） */
  liveFrame?: ScaraLiveFrame | null;
  /** 点击右侧基准工位或视觉偏置时，反向驱动左下 XY 俯视 + 右侧 YZ 侧视双图同步摆臂 */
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

// 《物流车2.1.STEP》真实离地绝对坐标 YZ 侧视剖面视口：
// 横轴 Y ∈ [-30, 405] mm（M1/2 立柱 → 原料转盘外沿），纵轴 Z ∈ [-22, 430] mm（地面 Z=0 → 400mm 检具顶线）
const SVG_W = 296;
const SVG_H = 204;
const Y_MIN = -30;
const Y_MAX = 405;
const Z_MIN = -22;
const Z_MAX = 430;
const BLOCK_DIAM_MM = 60;

function toSvgYAxis(yMm: number): number {
  return ((yMm - Y_MIN) / (Y_MAX - Y_MIN)) * SVG_W;
}

function toSvgZAxis(zMm: number): number {
  return SVG_H - ((zMm - Z_MIN) / (Z_MAX - Z_MIN)) * SVG_H;
}

function zSpanPx(dzMm: number): number {
  return (dzMm / (Z_MAX - Z_MIN)) * SVG_H;
}

function ySpanPx(dyMm: number): number {
  return (dyMm / (Y_MAX - Y_MIN)) * SVG_W;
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
 * ④ 《物流车2.1.STEP》真实绝对高度 YZ 侧视剖面 & 视觉→执行验收子页
 * - 纵轴严格以地面 Z=0 起算至 400mm 检具顶线，真实绘制双层底盘(45/115)、托杯(115~154.5)、
 *   原料转盘(Z=90)、双层错层五连杆(336/366 & 360/390) 与 60/70/80mm 可调动态物块实体
 * - 夹爪始终夹持在物块中上部腰位（绝不杵地或杵转盘），并实时标注物块底面 ↔ 下方障碍顶面净空(mm)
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
    nextDy: number
  ) => {
    onPreviewTarget?.(
      {
        x_mm: nextAnchor.x + nextDx,
        y_mm: nextAnchor.y + nextDy,
        z_mm: nextAnchor.z,
        liftServoDeg: nextAnchor.liftServoDeg,
        trayServoDeg: nextAnchor.trayServoDeg,
        gripperRatio: nextAnchor.gripperRatio,
      },
      `${nextAnchor.label}${nextDx || nextDy ? ` Δ(${nextDx},${nextDy})` : ''}`,
      nextAnchor.sceneKind,
      nextAnchor.buildBlocks()
    );
  };

  // 目标落点 IK（用于下发安全拦截）
  const targetIk = useMemo(() => solveScara21IK(targetX, targetY, 0), [targetX, targetY]);

  // 实时 60fps 姿态与物块（来自左下 4DOF 引擎，左右双图严格同源）
  const livePose = liveFrame?.pose ?? DEFAULT_FALLBACK_POSE;
  const livePhase = liveFrame?.phase ?? 'idle';
  const liveBranch = liveFrame?.branch ?? 0;
  const liveSceneKind = liveFrame?.sceneKind ?? 'turntable';
  const liveBlocks = liveFrame?.blocks ?? EMPTY_BLOCKS;
  const liveIk = useMemo(
    () => solveScara21IK(livePose.x_mm, livePose.y_mm, liveBranch),
    [livePose.x_mm, livePose.y_mm, liveBranch]
  );

  // 储物盘正前对接几何
  const trayDock = useMemo(
    () => computeFrontTrayDocking(livePose.trayServoDeg),
    [livePose.trayServoDeg]
  );
  const trayDegNorm = normalizeDeg360(livePose.trayServoDeg);
  const frontTrayBlock = trayDock.frontPresence > 0.35 ? liveBlocks.tray[trayDock.nearestSlot] : null;

  // 正下方是否有转盘物块或圆环一层物块
  const turntableHasBlockUnderEE = liveBlocks.turntable.some(
    (b) => Math.hypot(b.x - livePose.x_mm, b.y - livePose.y_mm) < 42
  );
  const nearestRingUnderEE = SCARA_21_CFG.rings.find(
    (r) => Math.hypot(livePose.x_mm - r.x, livePose.y_mm - r.y) < 45
  );
  const ringHasL1UnderEE = Boolean(
    nearestRingUnderEE && liveBlocks.ringL1[nearestRingUnderEE.id as 1 | 2 | 3]
  );

  // 真实 STEP 绝对高度 + 物块底面净空评估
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

  // 左右双层错层五连杆在 YZ 侧视图中的真实投影高度（ΔZ = 24mm）
  const elbowLY = liveIk.elbowL ? liveIk.elbowL.y : livePose.y_mm * 0.48;
  const elbowRY = liveIk.elbowR ? liveIk.elbowR.y : livePose.y_mm * 0.42;
  const eeSvgY = toSvgYAxis(livePose.y_mm);
  const bottomSvgZ = toSvgZAxis(sideEval.bottomZMm);
  const gripSvgZ = toSvgZAxis(sideEval.gripCenterZMm);
  const blockWpx = ySpanPx(BLOCK_DIAM_MM);
  const blockHpx = zSpanPx(blockHeightMm);
  const jawHalfSpread = liveBlocks.carried
    ? blockWpx / 2 + 1.5
    : 7.5 - livePose.gripperRatio * 3.5;

  const liveTrail = liveFrame?.trail ?? [];

  // 渲染一颗带实体高度与高光轮廓的 3D 打印物块
  const renderBlockRect = (
    key: string,
    centerYMm: number,
    baseZMm: number,
    colorKey: 'red' | 'green' | 'blue',
    opacity = 0.92,
    dashed = false
  ) => {
    const st = BLOCK_COLOR_STYLE[colorKey];
    const x = toSvgYAxis(centerYMm) - blockWpx / 2;
    const y = toSvgZAxis(baseZMm + blockHeightMm);
    return (
      <g key={key} opacity={opacity}>
        <rect
          x={x}
          y={y}
          width={blockWpx}
          height={blockHpx}
          fill={st.fill}
          fillOpacity={dashed ? 0.28 : 0.85}
          stroke={st.stroke}
          strokeWidth={1.3}
          strokeDasharray={dashed ? '2 2' : undefined}
        />
        {/* 顶面高光棱边 */}
        <line
          x1={x + 1}
          y1={y + 1.2}
          x2={x + blockWpx - 1}
          y2={y + 1.2}
          stroke="#ffffff"
          strokeOpacity={0.55}
          strokeWidth={1}
        />
      </g>
    );
  };

  // 汇总地面圆环上的代表物块（在 Y=245mm 剖面显示一层与二层叠放）
  const anyRingL1Color = liveBlocks.ringL1[2] ?? liveBlocks.ringL1[1] ?? liveBlocks.ringL1[3];
  const anyRingL2Color = liveBlocks.ringL2[2] ?? liveBlocks.ringL2[1] ?? liveBlocks.ringL2[3];

  return (
    <div className="space-y-2.5 text-[11px]">
      {/* 2.1 SCARA 《物流车2.1.STEP》真实离地绝对高度 YZ 侧视剖面图 */}
      <div
        className="p-2.5 border-2 space-y-1.5"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: isAllSafe ? 'var(--border-strong)' : 'var(--danger)',
          boxShadow: '2px 2px 0 var(--border-strong)',
        }}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="font-bold flex items-center gap-1 text-[11px] min-w-0" style={{ color: 'var(--text-primary)' }}>
            {isAllSafe ? (
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--success)' }} />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--danger)' }} />
            )}
            <span className="truncate">2.1 YZ 实高剖面</span>
          </span>

          {/* 物块高度 60 / 70 / 80mm 快捷切换（兼容决赛变块高） */}
          <div className="flex items-center gap-1 shrink-0">
            <div className="inline-flex border font-mono-num text-[9px]" style={{ borderColor: 'var(--border-strong)' }}>
              {([60, 70, 80] as const).map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setBlockHeightMm(h)}
                  className="px-1 py-px font-black cursor-pointer"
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
              className="px-1.5 py-0.5 text-[9.5px] font-mono-num font-bold tracking-tight"
              style={{
                backgroundColor: isAllSafe ? '#1a1a1a' : 'var(--danger)',
                color: isAllSafe ? '#e6bc5a' : '#fff',
              }}
            >
              {sideEval.collision
                ? '⚠ 扫障干涉'
                : liveIk.safe
                  ? `μ=${liveIk.muMinDeg.toFixed(0)}°`
                  : `⚠ ${liveIk.status}`}
            </span>
          </div>
        </div>

        {/* 2D SVG 《物流车2.1.STEP》绝对离地高度 YZ 侧视剖面 */}
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-[196px] border-2 block"
          style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}
        >
          {/* 背景 Z 标高网格 (0 / 90 / 154.5 / 215 / 400mm) */}
          {[90, 154.5, 215, 300, 400].map((gz) => (
            <line
              key={`zgrid-${gz}`}
              x1={toSvgYAxis(-10)}
              y1={toSvgZAxis(gz)}
              x2={SVG_W}
              y2={toSvgZAxis(gz)}
              stroke={
                gz === 400
                  ? 'rgba(255, 77, 79, 0.55)'
                  : gz === 215
                    ? 'rgba(230, 188, 90, 0.30)'
                    : 'rgba(242, 232, 213, 0.09)'
              }
              strokeDasharray={gz === 400 ? '4 2' : gz === 215 ? '3 3' : '2 3'}
              strokeWidth={gz === 400 ? 1.1 : 1}
            />
          ))}

          {/* 车体前缘 Y=150 检具边界线 */}
          <line
            x1={toSvgYAxis(150)}
            y1={toSvgZAxis(400)}
            x2={toSvgYAxis(150)}
            y2={toSvgZAxis(0)}
            stroke="rgba(242, 232, 213, 0.32)"
            strokeDasharray="3 3"
            strokeWidth={1.1}
          />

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
            400mm 检具限高
          </text>
          <text
            x={SVG_W - 4}
            y={toSvgZAxis(215) - 3}
            textAnchor="end"
            fill="rgba(230, 188, 90, 0.72)"
            fontSize={7}
            fontFamily="sans-serif"
          >
            巡航物底 Z=215
          </text>

          {/* 地面基准面 Z=0 */}
          <rect x={0} y={toSvgZAxis(0)} width={SVG_W} height={SVG_H - toSvgZAxis(0)} fill="rgba(242, 232, 213, 0.08)" />
          <line x1={0} y1={toSvgZAxis(0)} x2={SVG_W} y2={toSvgZAxis(0)} stroke="#f5ebd6" strokeOpacity={0.6} strokeWidth={1.5} />

          {/* 车体双层底盘结构 (Y=-18..150, 下板 Z=45, 上板 Z=115) */}
          <rect
            x={toSvgYAxis(-18)}
            y={toSvgZAxis(SCARA_STEP_Z.DECK_HIGH_TOP)}
            width={toSvgYAxis(150) - toSvgYAxis(-18)}
            height={zSpanPx(SCARA_STEP_Z.DECK_HIGH_TOP - SCARA_STEP_Z.DECK_LOW_TOP)}
            fill="rgba(242, 232, 213, 0.06)"
            stroke="rgba(242, 232, 213, 0.28)"
            strokeWidth={1}
          />
          <line
            x1={toSvgYAxis(-18)}
            y1={toSvgZAxis(SCARA_STEP_Z.DECK_LOW_TOP)}
            x2={toSvgYAxis(150)}
            y2={toSvgZAxis(SCARA_STEP_Z.DECK_LOW_TOP)}
            stroke="rgba(242, 232, 213, 0.35)"
            strokeWidth={1.5}
          />
          <line
            x1={toSvgYAxis(-18)}
            y1={toSvgZAxis(SCARA_STEP_Z.DECK_HIGH_TOP)}
            x2={toSvgYAxis(150)}
            y2={toSvgZAxis(SCARA_STEP_Z.DECK_HIGH_TOP)}
            stroke="rgba(242, 232, 213, 0.50)"
            strokeWidth={1.8}
          />
          <text
            x={toSvgYAxis(62)}
            y={toSvgZAxis(78)}
            textAnchor="middle"
            fill="rgba(242, 232, 213, 0.45)"
            fontSize={7.2}
            fontFamily="sans-serif"
          >
            底盘上板 Z115
          </text>

          {/* 原料转盘台面 (Y=178..378, 真实总高 Z=90mm) */}
          <g opacity={liveSceneKind === 'turntable' ? 1 : 0.25}>
            <rect
              x={toSvgYAxis(SCARA_21_CFG.turntable.cy - SCARA_21_CFG.turntable.r)}
              y={toSvgZAxis(SCARA_STEP_Z.TURNTABLE_TOP)}
              width={
                toSvgYAxis(SCARA_21_CFG.turntable.cy + SCARA_21_CFG.turntable.r) -
                toSvgYAxis(SCARA_21_CFG.turntable.cy - SCARA_21_CFG.turntable.r)
              }
              height={zSpanPx(SCARA_STEP_Z.TURNTABLE_TOP)}
              fill="rgba(204, 0, 0, 0.14)"
              stroke="rgba(255, 92, 92, 0.72)"
              strokeDasharray={liveSceneKind === 'turntable' ? undefined : '3 2'}
              strokeWidth={1.2}
            />
            <text
              x={toSvgYAxis(SCARA_21_CFG.turntable.cy)}
              y={toSvgZAxis(42)}
              textAnchor="middle"
              fill="rgba(255, 138, 138, 0.92)"
              fontSize={7.5}
              fontWeight="bold"
              fontFamily="sans-serif"
            >
              原料转盘 Z=90mm
            </text>
          </g>

          {/* 转盘上立着的未抓物块（真实站立在 Z=90 上，顶面 90+blockH） */}
          {liveSceneKind === 'turntable' &&
            liveBlocks.turntable.map((blk, i) =>
              renderBlockRect(`side-tt-${i}`, blk.y, SCARA_STEP_Z.TURNTABLE_TOP, blk.color, 0.88)
            )}

          {/* 地面圆环标尺 (Y=245, Z=0) + 已落位的一层与二层物块 */}
          <line
            x1={toSvgYAxis(225)}
            y1={toSvgZAxis(0)}
            x2={toSvgYAxis(265)}
            y2={toSvgZAxis(0)}
            stroke="#ffd166"
            strokeWidth={2.8}
          />
          <text
            x={toSvgYAxis(245)}
            y={SVG_H - 3}
            textAnchor="middle"
            fill="#ffd166"
            fontSize={7.2}
            fontWeight="bold"
            fontFamily="monospace"
          >
            环Y245
          </text>
          {liveSceneKind === 'rings' && anyRingL1Color && renderBlockRect('side-ring-l1', 245, 0, anyRingL1Color, 0.88)}
          {liveSceneKind === 'rings' && anyRingL2Color && renderBlockRect('side-ring-l2', 245, blockHeightMm, anyRingL2Color, 0.94)}

          {/* 车载旋转储物盘托杯剖面 (Y=145, 杯底 Z=115 → 杯口 Z=154.5) + 杯内探出物块 */}
          {(() => {
            const cupW = blockWpx + 6;
            const cupX = toSvgYAxis(145) - cupW / 2;
            const cupTopY = toSvgZAxis(SCARA_STEP_Z.TRAY_CUP_TOP);
            const cupH = zSpanPx(SCARA_STEP_Z.TRAY_CUP_TOP - SCARA_STEP_Z.DECK_HIGH_TOP);
            if (trayDock.frontPresence > 0.15) {
              return (
                <g opacity={0.25 + trayDock.frontPresence * 0.75}>
                  {/* 先画杯内物块（坐落在 Z=115 上，上半截真实探出 154.5mm 杯口） */}
                  {frontTrayBlock &&
                    renderBlockRect('side-tray-blk', 145, SCARA_STEP_Z.DECK_HIGH_TOP, frontTrayBlock, 0.9)}
                  {/* 再画托杯半透明外壁与 U 型槽口 */}
                  <rect
                    x={cupX}
                    y={cupTopY}
                    width={cupW}
                    height={cupH}
                    fill="rgba(230, 188, 90, 0.22)"
                    stroke={sideEval.collision ? '#ff3b30' : '#e6bc5a'}
                    strokeWidth={trayDock.dockedSlot > 0 ? 1.8 : 1.2}
                  />
                  <line x1={cupX} y1={cupTopY} x2={cupX + cupW} y2={cupTopY} stroke="#141414" strokeWidth={2.2} />
                  <text
                    x={toSvgYAxis(145)}
                    y={toSvgZAxis(132)}
                    textAnchor="middle"
                    fill="#f5ebd6"
                    fontSize={7.5}
                    fontWeight="bold"
                    fontFamily="monospace"
                  >
                    S{trayDock.nearestSlot}
                  </text>
                  <text
                    x={toSvgYAxis(145)}
                    y={SVG_H - 3}
                    textAnchor="middle"
                    fill="#e6bc5a"
                    fontSize={7}
                    fontFamily="monospace"
                  >
                    载台145
                  </text>
                </g>
              );
            }
            return (
              <g>
                <rect
                  x={cupX}
                  y={cupTopY}
                  width={cupW}
                  height={cupH}
                  fill="none"
                  stroke="rgba(242, 232, 213, 0.25)"
                  strokeDasharray="2 2"
                  strokeWidth={1}
                />
                <text
                  x={toSvgYAxis(145)}
                  y={toSvgZAxis(133)}
                  textAnchor="middle"
                  fill="rgba(242, 232, 213, 0.48)"
                  fontSize={6.8}
                  fontFamily="sans-serif"
                >
                  0°避让
                </text>
                <text
                  x={toSvgYAxis(145)}
                  y={SVG_H - 3}
                  textAnchor="middle"
                  fill="rgba(242, 232, 213, 0.45)"
                  fontSize={7}
                  fontFamily="monospace"
                >
                  Y145
                </text>
              </g>
            );
          })()}

          {/* SCARA 双层立柱与电机座 (Y=0: 右立柱 270 / 左立柱 294) */}
          <rect
            x={toSvgYAxis(0) - 5}
            y={toSvgZAxis(SCARA_STEP_Z.COL_L_TOP)}
            width={10}
            height={zSpanPx(SCARA_STEP_Z.COL_L_TOP - SCARA_STEP_Z.DECK_HIGH_TOP)}
            fill="#242424"
            stroke="#f5ebd6"
            strokeWidth={1.3}
          />
          <text
            x={toSvgYAxis(0)}
            y={SVG_H - 3}
            textAnchor="middle"
            fill="#f5ebd6"
            fontSize={7}
            fontWeight="bold"
            fontFamily="monospace"
          >
            M1/2
          </text>

          {/* 真实 Y-Z 门型运动轨迹拖尾（按物块底面真实离地高度绘制） */}
          {liveTrail.length >= 2 && (
            <polyline
              fill="none"
              stroke="#ffd166"
              strokeOpacity={0.82}
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={liveTrail
                .map((p) => {
                  const zBot = liftServoDegToWorldBottomZ(p.liftServoDeg, blockHeightMm);
                  return `${toSvgYAxis(p.y).toFixed(1)},${toSvgZAxis(zBot).toFixed(1)}`;
                })
                .join(' ')}
            />
          )}

          {/* 双层错层五连杆真实投影（左高层 360/390mm + 右低层 336/366mm，ΔZ=24mm） */}
          <g>
            {/* 右臂低层 */}
            <line
              x1={toSvgYAxis(0)}
              y1={toSvgZAxis(SCARA_STEP_Z.UPPER_R)}
              x2={toSvgYAxis(elbowRY)}
              y2={toSvgZAxis(SCARA_STEP_Z.UPPER_R)}
              stroke={isAllSafe ? '#b88f34' : '#ff3b30'}
              strokeWidth={2.6}
            />
            <line
              x1={toSvgYAxis(elbowRY)}
              y1={toSvgZAxis(SCARA_STEP_Z.FORE_R)}
              x2={eeSvgY}
              y2={toSvgZAxis(SCARA_STEP_Z.FORE_R)}
              stroke={isAllSafe ? '#d9cdb6' : '#ff6b6b'}
              strokeWidth={2}
            />
            {/* 左臂高层 */}
            <line
              x1={toSvgYAxis(0)}
              y1={toSvgZAxis(SCARA_STEP_Z.UPPER_L)}
              x2={toSvgYAxis(elbowLY)}
              y2={toSvgZAxis(SCARA_STEP_Z.UPPER_L)}
              stroke={isAllSafe ? '#e6bc5a' : '#ff3b30'}
              strokeWidth={3}
            />
            <line
              x1={toSvgYAxis(elbowLY)}
              y1={toSvgZAxis(SCARA_STEP_Z.FORE_L)}
              x2={eeSvgY}
              y2={toSvgZAxis(SCARA_STEP_Z.FORE_L)}
              stroke={isAllSafe ? '#f5ebd6' : '#ff6b6b'}
              strokeWidth={2.2}
            />
            <rect x={toSvgYAxis(elbowLY) - 3} y={toSvgZAxis(SCARA_STEP_Z.FORE_L) - 3} width={6} height={6} fill="#e02424" stroke="#f5ebd6" strokeWidth={1} />
          </g>

          {/* 末端 Z 轴升降杆（从 390mm 滑座垂降至夹爪腰部，再向下夹持物块） */}
          <line
            x1={eeSvgY}
            y1={toSvgZAxis(SCARA_STEP_Z.FORE_L)}
            x2={eeSvgY}
            y2={gripSvgZ - 6}
            stroke="#f5ebd6"
            strokeWidth={2.2}
          />
          <rect
            x={eeSvgY - 4.5}
            y={toSvgZAxis(SCARA_STEP_Z.FORE_L) - 4}
            width={9}
            height={11}
            fill="#141414"
            stroke="#e6bc5a"
            strokeWidth={1.3}
          />

          {/* 爪中正在搬运的真实高度物块（随门型轨迹飞行！） */}
          {liveBlocks.carried &&
            renderBlockRect('side-carried', livePose.y_mm, sideEval.bottomZMm, liveBlocks.carried, 0.96)}

          {/* 机械钳口：始终夹持在物块中上部腰位（绝不杵地或杵转盘！） */}
          <line
            x1={eeSvgY - jawHalfSpread}
            y1={gripSvgZ - 6}
            x2={eeSvgY + jawHalfSpread}
            y2={gripSvgZ - 6}
            stroke="#ffd166"
            strokeWidth={2}
          />
          <line
            x1={eeSvgY - jawHalfSpread}
            y1={gripSvgZ - 6}
            x2={eeSvgY - jawHalfSpread}
            y2={gripSvgZ + 6}
            stroke={liveBlocks.carried ? '#ff4d4f' : '#ffd166'}
            strokeWidth={2.2}
          />
          <line
            x1={eeSvgY + jawHalfSpread}
            y1={gripSvgZ - 6}
            x2={eeSvgY + jawHalfSpread}
            y2={gripSvgZ + 6}
            stroke={liveBlocks.carried ? '#ff4d4f' : '#ffd166'}
            strokeWidth={2.2}
          />

          {/* 实时「物块底面 ↔ 下方障碍顶面」双向毫米净空标尺 */}
          {Math.abs(sideEval.clearanceMm) >= 3 && (
            <g>
              <line
                x1={eeSvgY + blockWpx / 2 + 5}
                y1={bottomSvgZ}
                x2={eeSvgY + blockWpx / 2 + 5}
                y2={toSvgZAxis(sideEval.obstacleTopZMm)}
                stroke={sideEval.collision ? '#ff4d4f' : '#4ade80'}
                strokeWidth={1.4}
                strokeDasharray="2 1"
              />
              <text
                x={Math.min(SVG_W - 4, eeSvgY + blockWpx / 2 + 8)}
                y={(bottomSvgZ + toSvgZAxis(sideEval.obstacleTopZMm)) / 2 + 2.5}
                textAnchor={eeSvgY + blockWpx / 2 + 34 > SVG_W ? 'end' : 'start'}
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

        {/* 紧凑单行状态同步与物块信息 */}
        <div
          className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 px-1 text-[9.5px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span className="truncate font-semibold" style={{ color: 'var(--text-primary)' }}>
            {liveFrame?.label ?? '待命'} · {liveBlocks.carried ? `持${BLOCK_COLOR_STYLE[liveBlocks.carried].tag}块(${blockHeightMm}mm)` : '空爪'}
          </span>
          <span
            className="font-mono-num shrink-0"
            style={{ color: trayDock.dockedSlot > 0 ? 'var(--accent-text)' : 'var(--text-muted)' }}
          >
            {trayDock.dockedSlot > 0 ? `S${trayDock.dockedSlot} 对接` : `0°避让 · ${Math.round(trayDegNorm)}°`}
          </span>
        </div>

        {/* 量化诊断行（明确区分真实离地底面高度与下方障碍净空） */}
        <div className="grid grid-cols-3 gap-1.5 font-mono-num text-[10px]">
          <div className="px-1.5 py-1 border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans" style={{ color: 'var(--text-muted)' }}>物底 / 爪心 Z</div>
            <div className="font-bold whitespace-nowrap">
              {Math.round(sideEval.bottomZMm)} / {Math.round(sideEval.gripCenterZMm)}
            </div>
          </div>
          <div className="px-1.5 py-1 border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans" style={{ color: 'var(--text-muted)' }}>关节 L / R</div>
            <div className="font-bold">
              {liveIk.reachable ? `${liveIk.thetaLDeg.toFixed(0)}°/${liveIk.thetaRDeg.toFixed(0)}°` : '--'}
            </div>
          </div>
          <div className="px-1.5 py-1 border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans truncate" style={{ color: 'var(--text-muted)' }}>
              距{sideEval.obstacleLabel}
            </div>
            <div className="font-bold" style={{ color: statusColor }}>
              {sideEval.clearanceMm >= 0 ? `+${Math.round(sideEval.clearanceMm)}` : Math.round(sideEval.clearanceMm)} mm
            </div>
          </div>
        </div>
        {!liveIk.safe && (
          <div className="text-[10px] font-semibold" style={{ color: 'var(--danger)' }}>
            ⚠ {liveIk.reason}
          </div>
        )}
        {sideEval.collision && (
          <div className="text-[10px] font-semibold" style={{ color: 'var(--danger)' }}>
            ⚠ 物块底面 Z={Math.round(sideEval.bottomZMm)}mm 穿入下方「{sideEval.obstacleLabel}」({Math.round(sideEval.obstacleTopZMm)}mm)，请抬高巡航高度或先归 0° 避让
          </div>
        )}
      </div>

      {/* 基准工位 + 视觉偏置转发（点选工位或修改 dX/dY 双向联动左 XY 俯视 + 右 YZ 侧视） */}
      <div
        className="p-2.5 border-2 space-y-2"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            基准位 + 视觉偏置 (ARM_OFFSET)
          </span>
          {hasVisionPhys && (
            <button
              type="button"
              onClick={handleSyncFromVision}
              className="wb-btn !py-0.5 !px-1.5 text-[10px]"
              style={{ color: 'var(--cyan)' }}
            >
              <Crosshair className="w-3 h-3" />
              <span>填入视觉实测</span>
            </button>
          )}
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
