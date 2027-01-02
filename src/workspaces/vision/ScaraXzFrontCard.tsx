import React, { useMemo, useState } from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { SCARA_21_CFG, solveScara21FK, solveScara21IK } from '../../core/scaraKinematics';
import {
  computeFrontTrayDocking,
  evaluateSideProfileClearance,
  liftServoDegToWorldBottomZ,
  normalizeDeg360,
  SCARA_STEP_Z,
  Scara4DofPose,
  ScaraBlockColor,
  ScaraBlockHeightOption,
  ScaraMotionPhase,
  ScaraWorldBlocksState,
} from '../../core/scaraMotion';

const COLOR_STYLE: Record<ScaraBlockColor, { fill: string; stroke: string; tag: string }> = {
  red: { fill: '#e02424', stroke: '#ffd1d1', tag: '红' },
  green: { fill: '#22a06b', stroke: '#d3f9e6', tag: '绿' },
  blue: { fill: '#2563eb', stroke: '#dbeafe', tag: '蓝' },
};

interface AnchorPreset {
  id: 'ring1' | 'ring2' | 'stack2' | 'ring3' | 'turntable' | 'tray_s1' | 'fold';
  shortLabel: string;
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
    id: 'ring1',
    shortLabel: '左1',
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
    id: 'ring2',
    shortLabel: '中2',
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
    shortLabel: '二层',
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
    id: 'ring3',
    shortLabel: '右3',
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
    shortLabel: '转盘',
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
    shortLabel: 'S1',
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
    shortLabel: '避让',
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

// 《物流车2.1.STEP》工作区正面视图（XZ 正视投影，横轴与俯视蓝图严格 1:1 对齐）
const SVG_W = 320;
const SVG_H = 205;
const X_MIN = -260;
const X_MAX = 260;
const Z_MIN = -24;
const Z_MAX = 428;
const BLOCK_DIAM_MM = 56;

const toSvgXAxis = (xMm: number) => ((xMm - X_MIN) / (X_MAX - X_MIN)) * SVG_W;
const toSvgZAxis = (zMm: number) => SVG_H - ((zMm - Z_MIN) / (Z_MAX - Z_MIN)) * SVG_H;
const xSpanPx = (dxMm: number) => (dxMm / (X_MAX - X_MIN)) * SVG_W;
const zSpanPx = (dzMm: number) => (dzMm / (Z_MAX - Z_MIN)) * SVG_H;

export interface ScaraXzFrontCardProps {
  pose: Scara4DofPose;
  phase: ScaraMotionPhase;
  branch: 0 | 1 | 2 | 3;
  sceneKind: 'turntable' | 'rings';
  label: string;
  blocks: ScaraWorldBlocksState;
  trail: Array<{ x: number; y: number; liftServoDeg: number }>;
  liveJoints?: { j1Deg: number; j2Deg: number } | null;
  onPreviewTarget?: (
    pose: Scara4DofPose,
    label: string,
    sceneKind: 'turntable' | 'rings',
    blocks: ScaraWorldBlocksState
  ) => void;
}

/**
 * 2.1 SCARA 常驻 XZ 工作区正面实高视图卡片（右上象限）
 * 底部内置 7 键快捷工位预览条，一键联动俯视+正视双图并同步预填右侧 XY 框
 */
export const ScaraXzFrontCard: React.FC<ScaraXzFrontCardProps> = ({
  pose,
  phase,
  branch,
  sceneKind,
  label,
  blocks,
  trail,
  liveJoints = null,
  onPreviewTarget,
}) => {
  const [blockHeightMm, setBlockHeightMm] = useState<ScaraBlockHeightOption>(70);
  const [activePresetId, setActivePresetId] = useState<AnchorPreset['id'] | null>(null);

  const liveIk = useMemo(() => {
    if (liveJoints) {
      const fk = solveScara21FK(liveJoints.j1Deg, liveJoints.j2Deg, 1);
      if (fk.reachable) return fk;
    }
    return solveScara21IK(pose.x_mm, pose.y_mm, branch);
  }, [liveJoints, pose.x_mm, pose.y_mm, branch]);

  const trayDock = useMemo(() => computeFrontTrayDocking(pose.trayServoDeg), [pose.trayServoDeg]);
  const trayDegNorm = normalizeDeg360(pose.trayServoDeg);
  const frontTrayBlock = trayDock.frontPresence > 0.35 ? blocks.tray[trayDock.nearestSlot] : null;

  const trayCupsXZ = useMemo(() => {
    const trayCy = 82;
    const trayCupR = 63;
    return ([1, 2, 3] as const)
      .map((slot) => {
        const baseOffsetDeg = -90 * slot;
        const worldAngleDeg = 90 - (baseOffsetDeg + pose.trayServoDeg);
        const rad = (worldAngleDeg * Math.PI) / 180;
        const x = Math.cos(rad) * trayCupR;
        const y = trayCy + Math.sin(rad) * trayCupR;
        const depthNorm = Math.max(0, Math.min(1, (y - (trayCy - trayCupR)) / (2 * trayCupR)));
        const isDocked = Math.hypot(x, y - 145) < 12;
        return { slot, x, y, depthNorm, isDocked, block: blocks.tray[slot] };
      })
      .sort((a, b) => a.y - b.y);
  }, [pose.trayServoDeg, blocks.tray]);

  const turntableHasBlockUnderEE = blocks.turntable.some(
    (b) => Math.hypot(b.x - pose.x_mm, b.y - pose.y_mm) < 42
  );
  const nearestRingUnderEE = SCARA_21_CFG.rings.find(
    (r) => Math.hypot(pose.x_mm - r.x, pose.y_mm - r.y) < 45
  );
  const ringHasL1UnderEE = Boolean(nearestRingUnderEE && blocks.ringL1[nearestRingUnderEE.id as 1 | 2 | 3]);

  const sideEval = useMemo(
    () =>
      evaluateSideProfileClearance({
        pose,
        phase,
        blockHeightMm,
        hasCarriedBlock: Boolean(blocks.carried),
        frontTrayHasCup: trayDock.frontPresence > 0.25,
        frontTrayHasBlock: Boolean(frontTrayBlock),
        turntableHasBlockUnderEE,
        ringHasL1UnderEE,
        sceneKind,
      }),
    [
      pose,
      phase,
      blockHeightMm,
      blocks.carried,
      trayDock.frontPresence,
      frontTrayBlock,
      turntableHasBlockUnderEE,
      ringHasL1UnderEE,
      sceneKind,
    ]
  );

  const isAllSafe = liveIk.safe && !sideEval.collision;
  const eeSvgX = toSvgXAxis(pose.x_mm);
  const bottomSvgZ = toSvgZAxis(sideEval.bottomZMm);
  const gripSvgZ = toSvgZAxis(sideEval.gripCenterZMm);
  const blockWpx = xSpanPx(BLOCK_DIAM_MM);
  const blockHpx = zSpanPx(blockHeightMm);
  const jawHalfSpread = blocks.carried ? blockWpx / 2 + 1.5 : 7.5 - pose.gripperRatio * 3.5;

  const renderBlockRect = (
    key: string,
    centerXMm: number,
    baseZMm: number,
    colorKey: ScaraBlockColor,
    opacity = 0.92,
    scale = 1
  ) => {
    const st = COLOR_STYLE[colorKey];
    const w = blockWpx * scale;
    const h = blockHpx * scale;
    const x = toSvgXAxis(centerXMm) - w / 2;
    const y = toSvgZAxis(baseZMm + blockHeightMm * scale);
    return (
      <g key={key} opacity={opacity}>
        <rect x={x} y={y} width={w} height={h} fill={st.fill} fillOpacity={0.86} stroke={st.stroke} strokeWidth={1.3} />
        <line x1={x + 1} y1={y + 1.2} x2={x + w - 1} y2={y + 1.2} stroke="#fff" strokeOpacity={0.55} strokeWidth={1} />
      </g>
    );
  };

  const triggerPreset = (preset: AnchorPreset, nextHeightMm: ScaraBlockHeightOption = blockHeightMm) => {
    setActivePresetId(preset.id);
    const resolvedZ = preset.id === 'stack2' ? nextHeightMm : preset.z;
    onPreviewTarget?.(
      {
        x_mm: preset.x,
        y_mm: preset.y,
        z_mm: resolvedZ,
        liftServoDeg: preset.liftServoDeg,
        trayServoDeg: preset.trayServoDeg,
        gripperRatio: preset.gripperRatio,
      },
      preset.label,
      preset.sceneKind,
      preset.buildBlocks()
    );
  };

  return (
    <div
      className="h-full min-h-0 border-[3px] p-1.5 flex flex-col gap-1 overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: isAllSafe ? 'var(--border-strong)' : 'var(--danger)',
        boxShadow: '3px 3px 0 var(--border-strong)',
      }}
    >
      {/* 顶栏 */}
      <div className="h-5 flex items-center justify-between gap-1 shrink-0 overflow-hidden">
        <span className="font-bold flex items-center gap-1 text-[10.5px] min-w-0 whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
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
                  const activePreset = ANCHOR_PRESETS.find((p) => p.id === activePresetId);
                  if (activePreset?.id === 'stack2') triggerPreset(activePreset, h);
                }}
                className="w-[22px] text-center py-px font-black cursor-pointer"
                style={
                  blockHeightMm === h
                    ? { backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)' }
                    : { backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)' }
                }
                title={`切换物块高度 ${h}mm`}
              >
                {h}
              </button>
            ))}
          </div>
          <span
            className="w-[58px] text-center py-px text-[9px] font-mono-num font-bold tabular-nums whitespace-nowrap shrink-0"
            style={{
              backgroundColor: isAllSafe ? '#1a1a1a' : 'var(--danger)',
              color: isAllSafe ? '#e6bc5a' : '#fff',
            }}
          >
            {sideEval.collision ? '⚠ 干涉' : liveIk.safe ? `μ=${liveIk.muMinDeg.toFixed(0)}°` : liveIk.status}
          </span>
        </div>
      </div>

      {/* XZ 正视图主 SVG */}
      <div className="flex-1 min-h-0 border-2 overflow-hidden bg-[#141414]" style={{ borderColor: 'var(--border-strong)' }}>
        <svg viewBox={`0 0 ${SVG_W} ${SVG_H}`} className="w-full h-full block">
          {[90, 154.5, 215, 400].map((gz) => (
            <line
              key={`zgrid-${gz}`}
              x1={16}
              y1={toSvgZAxis(gz)}
              x2={SVG_W}
              y2={toSvgZAxis(gz)}
              stroke={gz === 400 ? 'rgba(255,77,79,0.55)' : gz === 215 ? 'rgba(230,188,90,0.28)' : 'rgba(242,232,213,0.08)'}
              strokeDasharray={gz === 400 ? '4 2' : gz === 215 ? '3 3' : '2 3'}
              strokeWidth={gz === 400 ? 1.1 : 1}
            />
          ))}
          {[-150, 0, 150].map((gx) => (
            <line
              key={`xgrid-${gx}`}
              x1={toSvgXAxis(gx)}
              y1={toSvgZAxis(400)}
              x2={toSvgXAxis(gx)}
              y2={toSvgZAxis(0)}
              stroke={gx === 0 ? 'rgba(242,232,213,0.14)' : 'rgba(242,232,213,0.18)'}
              strokeDasharray="3 3"
            />
          ))}
          {[0, 90, 215, 400].map((gz) => (
            <text key={`zlbl-${gz}`} x={2} y={toSvgZAxis(gz) + 2.5} fill={gz === 400 ? '#ff7875' : 'rgba(242,232,213,0.55)'} fontSize={7} fontFamily="monospace">
              {gz}
            </text>
          ))}
          <text x={SVG_W - 4} y={toSvgZAxis(400) - 3} textAnchor="end" fill="rgba(255,110,110,0.85)" fontSize={7}>
            300×400 检具限高
          </text>
          <text x={SVG_W - 4} y={toSvgZAxis(215) - 3} textAnchor="end" fill="rgba(230,188,90,0.72)" fontSize={7}>
            巡航底面 Z=215
          </text>

          {/* 地面 + 底盘双层板 */}
          <rect x={0} y={toSvgZAxis(0)} width={SVG_W} height={SVG_H - toSvgZAxis(0)} fill="rgba(242,232,213,0.08)" />
          <line x1={0} y1={toSvgZAxis(0)} x2={SVG_W} y2={toSvgZAxis(0)} stroke="#f5ebd6" strokeOpacity={0.62} strokeWidth={1.5} />
          <rect
            x={toSvgXAxis(-150)}
            y={toSvgZAxis(SCARA_STEP_Z.DECK_HIGH_TOP)}
            width={xSpanPx(300)}
            height={zSpanPx(SCARA_STEP_Z.DECK_HIGH_TOP - SCARA_STEP_Z.DECK_LOW_TOP)}
            fill="rgba(242,232,213,0.04)"
            stroke="rgba(242,232,213,0.22)"
          />
          <line x1={toSvgXAxis(-150)} y1={toSvgZAxis(SCARA_STEP_Z.DECK_HIGH_TOP)} x2={toSvgXAxis(150)} y2={toSvgZAxis(SCARA_STEP_Z.DECK_HIGH_TOP)} stroke="rgba(242,232,213,0.42)" strokeWidth={1.4} />

          {/* 双电机立柱 */}
          <rect x={toSvgXAxis(-100) - 4.5} y={toSvgZAxis(SCARA_STEP_Z.COL_L_TOP)} width={9} height={zSpanPx(SCARA_STEP_Z.COL_L_TOP - SCARA_STEP_Z.DECK_HIGH_TOP)} fill="#222" stroke="rgba(245,235,214,0.58)" />
          <rect x={toSvgXAxis(-100) - 7} y={toSvgZAxis(344)} width={14} height={zSpanPx(344 - SCARA_STEP_Z.COL_L_TOP)} fill="#2a241d" stroke="#e6bc5a" />
          <line x1={toSvgXAxis(-100)} y1={toSvgZAxis(344)} x2={toSvgXAxis(-100)} y2={toSvgZAxis(SCARA_STEP_Z.UPPER_L)} stroke="#e6bc5a" strokeWidth={3} />
          <rect x={toSvgXAxis(100) - 4.5} y={toSvgZAxis(SCARA_STEP_Z.COL_R_TOP)} width={9} height={zSpanPx(SCARA_STEP_Z.COL_R_TOP - SCARA_STEP_Z.DECK_HIGH_TOP)} fill="#222" stroke="rgba(230,188,90,0.58)" />
          <rect x={toSvgXAxis(100) - 7} y={toSvgZAxis(320)} width={14} height={zSpanPx(320 - SCARA_STEP_Z.COL_R_TOP)} fill="#2a241d" stroke="#b88f34" />
          <line x1={toSvgXAxis(100)} y1={toSvgZAxis(320)} x2={toSvgXAxis(100)} y2={toSvgZAxis(SCARA_STEP_Z.UPPER_R)} stroke="#b88f34" strokeWidth={3} />
          <text x={toSvgXAxis(-100)} y={toSvgZAxis(312)} textAnchor="middle" fill="#f5ebd6" fontSize={6.5} fontWeight="bold" fontFamily="monospace">M1</text>
          <text x={toSvgXAxis(100)} y={toSvgZAxis(288)} textAnchor="middle" fill="#e6bc5a" fontSize={6.5} fontWeight="bold" fontFamily="monospace">M2</text>

          {/* 旋转储物盘 3 托杯 */}
          {trayCupsXZ.map((cup) => {
            const scale = 0.78 + cup.depthNorm * 0.22;
            const cupW = (blockWpx + 5) * scale;
            const cupX = toSvgXAxis(cup.x) - cupW / 2;
            const cupTopY = toSvgZAxis(SCARA_STEP_Z.TRAY_CUP_TOP);
            const cupH = zSpanPx(SCARA_STEP_Z.TRAY_CUP_TOP - SCARA_STEP_Z.DECK_HIGH_TOP);
            return (
              <g key={`xz-cup-${cup.slot}`} opacity={0.42 + cup.depthNorm * 0.58}>
                {cup.block && renderBlockRect(`xz-cup-blk-${cup.slot}`, cup.x, SCARA_STEP_Z.DECK_HIGH_TOP, cup.block, 0.96, scale)}
                <rect x={cupX} y={cupTopY} width={cupW} height={cupH} fill={cup.isDocked ? '#3d1616' : '#241f18'} fillOpacity={cup.block ? 0.62 : 0.94} stroke={cup.isDocked ? '#ff4d4f' : '#d4a843'} strokeWidth={cup.isDocked ? 1.7 : 1.1} />
                <line x1={cupX + 1} y1={cupTopY} x2={cupX + cupW - 1} y2={cupTopY} stroke="#141414" strokeWidth={1.6} />
                <text x={toSvgXAxis(cup.x)} y={toSvgZAxis(131)} textAnchor="middle" fill="#f5ebd6" fontSize={7.2} fontWeight="bold" fontFamily="monospace">S{cup.slot}</text>
              </g>
            );
          })}

          {/* 转盘 */}
          {sceneKind === 'turntable' && (
            <g>
              <rect x={toSvgXAxis(-150)} y={toSvgZAxis(SCARA_STEP_Z.TURNTABLE_TOP)} width={xSpanPx(300)} height={zSpanPx(SCARA_STEP_Z.TURNTABLE_TOP)} fill="rgba(204,0,0,0.14)" stroke="rgba(255,92,92,0.72)" strokeWidth={1.3} />
              <text x={toSvgXAxis(0)} y={toSvgZAxis(38)} textAnchor="middle" fill="rgba(255,145,145,0.92)" fontSize={7.8} fontWeight="bold">原料转盘 Ø300 · Z=90mm</text>
              {[...blocks.turntable].sort((a, b) => b.y - a.y).map((blk, i) =>
                renderBlockRect(`xz-tt-${i}`, blk.x, SCARA_STEP_Z.TURNTABLE_TOP, blk.color, blk.y < 240 ? 0.95 : 0.72, blk.y < 240 ? 1 : 0.9)
              )}
            </g>
          )}

          {/* 地面三环 */}
          {SCARA_21_CFG.rings.map((ring) => {
            const rid = ring.id as 1 | 2 | 3;
            const rx = toSvgXAxis(ring.x);
            const l1 = sceneKind === 'rings' ? blocks.ringL1[rid] : null;
            const l2 = sceneKind === 'rings' ? blocks.ringL2[rid] : null;
            return (
              <g key={`xz-ring-${rid}`}>
                <line x1={rx - 18} y1={toSvgZAxis(0)} x2={rx + 18} y2={toSvgZAxis(0)} stroke="#ffd166" strokeOpacity={sceneKind === 'rings' ? 0.95 : 0.35} strokeWidth={2.8} />
                <text x={rx} y={SVG_H - 3} textAnchor="middle" fill={sceneKind === 'rings' ? '#ffd166' : 'rgba(255,209,102,0.45)'} fontSize={7.5} fontWeight="bold" fontFamily="monospace">环{rid}</text>
                {l1 && renderBlockRect(`xz-r1-${rid}`, ring.x, 0, l1, 0.92)}
                {l2 && renderBlockRect(`xz-r2-${rid}`, ring.x, blockHeightMm, l2, 0.96)}
              </g>
            );
          })}

          {/* XZ 门型拖尾 */}
          {trail.length >= 2 && (
            <polyline
              fill="none"
              stroke="#ffd166"
              strokeOpacity={0.85}
              strokeWidth={1.8}
              points={trail.map((p) => `${toSvgXAxis(p.x).toFixed(1)},${toSvgZAxis(liftServoDegToWorldBottomZ(p.liftServoDeg, blockHeightMm)).toFixed(1)}`).join(' ')}
            />
          )}

          {/* 双层错层五连杆 */}
          {liveIk.elbowL && liveIk.elbowR && (
            <g>
              <line x1={toSvgXAxis(liveIk.baseR.x)} y1={toSvgZAxis(SCARA_STEP_Z.UPPER_R)} x2={toSvgXAxis(liveIk.elbowR.x)} y2={toSvgZAxis(SCARA_STEP_Z.UPPER_R)} stroke={isAllSafe ? '#b88f34' : '#ff3b30'} strokeWidth={2.8} />
              <line x1={toSvgXAxis(liveIk.elbowR.x)} y1={toSvgZAxis(SCARA_STEP_Z.UPPER_R)} x2={toSvgXAxis(liveIk.elbowR.x)} y2={toSvgZAxis(SCARA_STEP_Z.FORE_R)} stroke="#f5ebd6" strokeWidth={2.4} />
              <line x1={toSvgXAxis(liveIk.elbowR.x)} y1={toSvgZAxis(SCARA_STEP_Z.FORE_R)} x2={eeSvgX} y2={toSvgZAxis(SCARA_STEP_Z.FORE_R)} stroke={isAllSafe ? '#d9cdb6' : '#ff6b6b'} strokeWidth={2.1} />
              <rect x={toSvgXAxis(liveIk.elbowR.x) - 3} y={toSvgZAxis(SCARA_STEP_Z.FORE_R) - 2} width={6} height={zSpanPx(SCARA_STEP_Z.FORE_R - SCARA_STEP_Z.UPPER_R) + 4} fill="#cc0000" stroke="#f5ebd6" strokeWidth={0.9} />
              <line x1={toSvgXAxis(liveIk.baseL.x)} y1={toSvgZAxis(SCARA_STEP_Z.UPPER_L)} x2={toSvgXAxis(liveIk.elbowL.x)} y2={toSvgZAxis(SCARA_STEP_Z.UPPER_L)} stroke={isAllSafe ? '#e6bc5a' : '#ff3b30'} strokeWidth={3.2} />
              <line x1={toSvgXAxis(liveIk.elbowL.x)} y1={toSvgZAxis(SCARA_STEP_Z.UPPER_L)} x2={toSvgXAxis(liveIk.elbowL.x)} y2={toSvgZAxis(SCARA_STEP_Z.FORE_L)} stroke="#f5ebd6" strokeWidth={2.4} />
              <line x1={toSvgXAxis(liveIk.elbowL.x)} y1={toSvgZAxis(SCARA_STEP_Z.FORE_L)} x2={eeSvgX} y2={toSvgZAxis(SCARA_STEP_Z.FORE_L)} stroke={isAllSafe ? '#f5ebd6' : '#ff6b6b'} strokeWidth={2.3} />
              <rect x={toSvgXAxis(liveIk.elbowL.x) - 3} y={toSvgZAxis(SCARA_STEP_Z.FORE_L) - 2} width={6} height={zSpanPx(SCARA_STEP_Z.FORE_L - SCARA_STEP_Z.UPPER_L) + 4} fill="#e02424" stroke="#f5ebd6" strokeWidth={0.9} />
            </g>
          )}

          {/* 升降杆 + 爪中物块 + 钳口 */}
          <line x1={eeSvgX} y1={toSvgZAxis(SCARA_STEP_Z.FORE_L)} x2={eeSvgX} y2={gripSvgZ - 6} stroke="#f5ebd6" strokeWidth={2.2} />
          <rect x={eeSvgX - 4.5} y={toSvgZAxis(SCARA_STEP_Z.FORE_L) - 2.5} width={9} height={zSpanPx(SCARA_STEP_Z.FORE_L - SCARA_STEP_Z.FORE_R) + 5} fill="#141414" stroke="#e6bc5a" strokeWidth={1.3} />
          {blocks.carried && renderBlockRect('xz-carried', pose.x_mm, sideEval.bottomZMm, blocks.carried, 0.96)}
          <line x1={eeSvgX - jawHalfSpread} y1={gripSvgZ - 6} x2={eeSvgX + jawHalfSpread} y2={gripSvgZ - 6} stroke="#ffd166" strokeWidth={2} />
          <line x1={eeSvgX - jawHalfSpread} y1={gripSvgZ - 6} x2={eeSvgX - jawHalfSpread} y2={gripSvgZ + 6} stroke={blocks.carried ? '#ff4d4f' : '#ffd166'} strokeWidth={2.2} />
          <line x1={eeSvgX + jawHalfSpread} y1={gripSvgZ - 6} x2={eeSvgX + jawHalfSpread} y2={gripSvgZ + 6} stroke={blocks.carried ? '#ff4d4f' : '#ffd166'} strokeWidth={2.2} />

          {/* 净空标尺 */}
          {Math.abs(sideEval.clearanceMm) >= 3 && (
            <g>
              <line x1={eeSvgX + blockWpx / 2 + 5} y1={bottomSvgZ} x2={eeSvgX + blockWpx / 2 + 5} y2={toSvgZAxis(sideEval.obstacleTopZMm)} stroke={sideEval.collision ? '#ff4d4f' : '#4ade80'} strokeWidth={1.4} strokeDasharray="2 1" />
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
      </div>

      {/* 单行状态 + 净空摘要 */}
      <div className="h-4 flex items-center justify-between gap-1 text-[9.5px] font-mono-num tabular-nums shrink-0 overflow-hidden px-0.5">
        <span className="font-sans truncate font-semibold" style={{ color: isAllSafe ? 'var(--text-primary)' : 'var(--danger)' }}>
          {isAllSafe
            ? `${label} · ${blocks.carried ? `持${COLOR_STYLE[blocks.carried].tag}块` : '空爪'}`
            : `⚠ ${!liveIk.safe ? liveIk.reason : `穿入${sideEval.obstacleLabel}`}`}
        </span>
        <span className="shrink-0" style={{ color: isAllSafe ? 'var(--success)' : 'var(--danger)' }}>
          净空 {sideEval.clearanceMm >= 0 ? `+${Math.round(sideEval.clearanceMm)}` : Math.round(sideEval.clearanceMm)}mm · {trayDock.dockedSlot > 0 ? `S${trayDock.dockedSlot}` : `${Math.round(trayDegNorm)}°`}
        </span>
      </div>

      {/* 内嵌紧凑 7 键快捷工位预览条（免切页签，点击联动俯视+正视并预填 XY） */}
      <div className="grid grid-cols-7 gap-1 shrink-0">
        {ANCHOR_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => triggerPreset(p)}
            className="wb-btn !py-0.5 !px-0.5 text-[9px] justify-center whitespace-nowrap"
            style={
              activePresetId === p.id
                ? { backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)', borderColor: 'var(--border-strong)' }
                : undefined
            }
            title={`预览 ${p.label} (${p.x}, ${p.y}mm) 并填入 XY`}
          >
            {p.shortLabel}
          </button>
        ))}
      </div>
    </div>
  );
};

export default ScaraXzFrontCard;
