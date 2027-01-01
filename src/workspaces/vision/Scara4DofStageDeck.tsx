import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  ConPauseIcon,
  ConPlayIcon,
  ConResetIcon,
} from '../../components/icons/ConstructivismIcons';
import ConSelect from '../../components/ui/ConSelect';
import { SCARA_21_CFG, solveScara21FK, solveScara21IK } from '../../core/scaraKinematics';
import { ScaraManifestAction, ScaraManifestWaypoint } from '../../core/scaraManifest';
import {
  computeFrontTrayDocking,
  computeTransitionDurationMs,
  gripperToRatio,
  normalizeDeg360,
  sampleScara4DofTransition,
  Scara4DofPose,
  ScaraBlockColor,
  ScaraMotionPhase,
  ScaraWorldBlocksState,
} from '../../core/scaraMotion';
import { usePlannerContext } from '../../contexts/PlannerContext';
import { useComm } from '../../contexts/CommContext';
import { useScaraState } from '../../core/telemetryStore';
import { ScaraXzFrontCard } from './ScaraXzFrontCard';
import { ScaraPidScopeCard } from './ScaraPidScopeCard';

export const BLOCK_COLOR_STYLE: Record<ScaraBlockColor, { fill: string; stroke: string; tag: string }> = {
  red: { fill: '#e02424', stroke: '#ffd1d1', tag: '红' },
  green: { fill: '#22a06b', stroke: '#d3f9e6', tag: '绿' },
  blue: { fill: '#2563eb', stroke: '#dbeafe', tag: '蓝' },
};

export interface ScaraExternalTarget {
  pose: Scara4DofPose;
  label: string;
  sceneKind: 'turntable' | 'rings';
  blocks: ScaraWorldBlocksState;
  nonce: number;
}

export interface ScaraLiveFrame {
  pose: Scara4DofPose;
  phase: ScaraMotionPhase;
  branch: 0 | 1 | 2 | 3;
  source: 'deck' | 'acceptance';
  sceneKind: 'turntable' | 'rings';
  label: string;
  blocks: ScaraWorldBlocksState;
  trail: Array<{ x: number; y: number; liftServoDeg: number }>;
}

interface Scara4DofStageDeckProps {
  externalTarget?: ScaraExternalTarget | null;
  onLiveFrame?: (frame: ScaraLiveFrame) => void;
  /** 点图选 XY 回调：仅预填右侧 XY 框并做 IK 校验，不自动下发 */
  onPickXy?: (xMm: number, yMm: number) => void;
}

const PHASE_BADGE: Record<ScaraMotionPhase, { label: string; bg: string; fg: string } | null> = {
  idle: null,
  lift: { label: '▲ 抬升避障', bg: '#d4a843', fg: '#141414' },
  move: { label: '➜ 高空平移', bg: '#f2e8d5', fg: '#141414' },
  descend: { label: '▼ 垂直下压', bg: '#cc0000', fg: '#f2e8d5' },
  dwell: { label: '● 到位作业', bg: '#cc0000', fg: '#ffd166' },
};

function stepToPose(st: DemoStep): Scara4DofPose {
  return {
    x_mm: st.x_mm,
    y_mm: st.y_mm,
    z_mm: st.z_mm,
    liftServoDeg: st.liftServoDeg,
    trayServoDeg: st.trayServoDeg,
    gripperRatio: gripperToRatio(st.gripper),
  };
}

interface DemoStep {
  step: number;
  x_mm: number;
  y_mm: number;
  z_mm: number;
  dwell_s: number;
  gripper: 'GRAB' | 'RELEASE' | 'NONE';
  traySlot: 0 | 1 | 2 | 3;
  trayServoDeg: number;
  liftServoDeg: number;
  label: string;
  /** 可选连续关节角目标（用于跨分支 II↔OO 错峰展开/检具框收拢，五次多项式插值避免穿电机奇异） */
  jointTarget?: { tlDeg: number; trDeg: number };
}

interface DemoAction {
  id: string;
  name: string;
  source: 'manifest' | 'builtin';
  scene: 'turntable' | 'rings';
  noBlocks?: boolean;
  initialRingL1?: boolean;
  branch: 0 | 1 | 2 | 3;
  estDurationMs: number;
  steps: DemoStep[];
}

function buildStaggeredFoldActions(): DemoAction[] {
  const workIk = solveScara21IK(0, 200, 0); // SCARA_BRANCH_OO: wl≈+134.86°(连续-225.14°), wr≈+45.14°
  const fl = -90; // 与固件 +270.0° 物理等价（双大臂垂直平行），沿 -180° 外侧向 midL=-245° 连续插值
  const fr = -90;
  const foldFk = solveScara21FK(fl, fr, 1);
  const foldY = Number(foldFk.ee.y.toFixed(1));
  const wlCont = workIk.thetaLDeg > 0 ? workIk.thetaLDeg - 360 : workIk.thetaLDeg;
  const wr = workIk.thetaRDeg;
  const midL = 115 - 360; // -245°: 左臂沿 -180° 外侧绕至 +115° 避奇异，右臂保持 fr
  const midFk = solveScara21FK(midL, fr, 1);
  const midX = Number(midFk.ee.x.toFixed(1));
  const midY = Number(midFk.ee.y.toFixed(1));

  return [
    {
      id: '__builtin_unfold_stagger',
      name: 'unfold_stagger_step (2.1 错峰安全展开)',
      source: 'builtin',
      scene: 'rings',
      noBlocks: true,
      branch: 0,
      estDurationMs: 2400,
      steps: [
        {
          step: 1,
          x_mm: 0,
          y_mm: foldY,
          z_mm: 90,
          dwell_s: 0.25,
          gripper: 'NONE',
          traySlot: 0,
          trayServoDeg: 0,
          liftServoDeg: 15,
          label: '检具收拢起点(270/-90)',
          jointTarget: { tlDeg: fl, trDeg: fr },
        },
        {
          step: 2,
          x_mm: midX,
          y_mm: midY,
          z_mm: 90,
          dwell_s: 0.2,
          gripper: 'NONE',
          traySlot: 0,
          trayServoDeg: 0,
          liftServoDeg: 15,
          label: '左臂外绕避奇异(+115°)',
          jointTarget: { tlDeg: midL, trDeg: fr },
        },
        {
          step: 3,
          x_mm: 0,
          y_mm: 200,
          z_mm: 90,
          dwell_s: 0.35,
          gripper: 'NONE',
          traySlot: 0,
          trayServoDeg: 0,
          liftServoDeg: 15,
          label: '作业展开到位(OO)',
          jointTarget: { tlDeg: wlCont, trDeg: wr },
        },
      ],
    },
    {
      id: '__builtin_fold_cage',
      name: 'fold_cage_step (2.1 300×300 检具框收拢)',
      source: 'builtin',
      scene: 'rings',
      noBlocks: true,
      branch: 3,
      estDurationMs: 2400,
      steps: [
        {
          step: 1,
          x_mm: 0,
          y_mm: 200,
          z_mm: 90,
          dwell_s: 0.25,
          gripper: 'NONE',
          traySlot: 0,
          trayServoDeg: 0,
          liftServoDeg: 15,
          label: '作业展开起点(OO)',
          jointTarget: { tlDeg: wlCont, trDeg: wr },
        },
        {
          step: 2,
          x_mm: midX,
          y_mm: midY,
          z_mm: 90,
          dwell_s: 0.2,
          gripper: 'NONE',
          traySlot: 0,
          trayServoDeg: 0,
          liftServoDeg: 15,
          label: '右臂内收+左外让',
          jointTarget: { tlDeg: midL, trDeg: fr },
        },
        {
          step: 3,
          x_mm: 0,
          y_mm: foldY,
          z_mm: 90,
          dwell_s: 0.35,
          gripper: 'NONE',
          traySlot: 0,
          trayServoDeg: 0,
          liftServoDeg: 15,
          label: '检具框收拢到位(270/-90)',
          jointTarget: { tlDeg: fl, trDeg: fr },
        },
      ],
    },
  ];
}

const STAGGERED_FOLD_ACTIONS = buildStaggeredFoldActions();

/** 内置 3 套严格对齐《物流车2.1.STEP》0°避让 + 90°/180°/270°三槽规范的参考动作组（转盘抓取 / 地面放三环 / 二层码垛） */
const BUILTIN_STEP_ACTIONS: DemoAction[] = [
  {
    id: '__builtin_pick_turntable',
    name: 'pick_turntable_step (内置参考)',
    source: 'builtin',
    scene: 'turntable',
    branch: 0,
    estDurationMs: 4650,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '0°避让待命' },
      { step: 2, x_mm: 0, y_mm: 178, z_mm: 30, dwell_s: 0.20, gripper: 'GRAB', traySlot: 0, trayServoDeg: 0, liftServoDeg: 65, label: '无阻挡抓1' },
      { step: 3, x_mm: 0, y_mm: 178, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 15, label: '抬升旋90°' },
      { step: 4, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '存槽S1' },
      { step: 5, x_mm: 86.6, y_mm: 328, z_mm: 30, dwell_s: 0.20, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 65, label: '转盘抓2' },
      { step: 6, x_mm: 86.6, y_mm: 328, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 15, label: '抬升旋180°' },
      { step: 7, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '存槽S2' },
      { step: 8, x_mm: -86.6, y_mm: 328, z_mm: 30, dwell_s: 0.20, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 65, label: '转盘抓3' },
      { step: 9, x_mm: -86.6, y_mm: 328, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 15, label: '抬升旋270°' },
      { step: 10, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '存槽S3' },
      { step: 11, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_place_rings',
    name: 'place_rings_step (内置参考)',
    source: 'builtin',
    scene: 'rings',
    branch: 0,
    estDurationMs: 3650,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '取槽S1(90°)' },
      { step: 2, x_mm: -150, y_mm: 245, z_mm: 0, dwell_s: 0.20, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 120, label: '放左环1' },
      { step: 3, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '取槽S2(180°)' },
      { step: 4, x_mm: 0, y_mm: 245, z_mm: 0, dwell_s: 0.20, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 120, label: '放中环2' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '取槽S3(270°)' },
      { step: 6, x_mm: 150, y_mm: 245, z_mm: 0, dwell_s: 0.20, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 120, label: '放右环3' },
      { step: 7, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '回载台0°避让' },
    ],
  },
  {
    id: '__builtin_stack_l2',
    name: 'stack_l2_step (内置二层码垛)',
    source: 'builtin',
    scene: 'rings',
    initialRingL1: true,
    branch: 0,
    estDurationMs: 3850,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '取槽S1(90°)' },
      { step: 2, x_mm: -150, y_mm: 245, z_mm: 70, dwell_s: 0.22, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 85, label: '码垛左环L2' },
      { step: 3, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '取槽S2(180°)' },
      { step: 4, x_mm: 0, y_mm: 245, z_mm: 70, dwell_s: 0.22, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 85, label: '码垛中环L2' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '取槽S3(270°)' },
      { step: 6, x_mm: 150, y_mm: 245, z_mm: 70, dwell_s: 0.22, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 85, label: '码垛右环L2' },
      { step: 7, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '回载台0°避让' },
    ],
  },
  ...STAGGERED_FOLD_ACTIONS,
];

function computeWorldBlocksForStep(
  action: DemoAction | undefined,
  stepIdx: number,
  includeCurrentAction: boolean
): ScaraWorldBlocksState {
  const state: ScaraWorldBlocksState = {
    carried: null,
    tray: { 1: null, 2: null, 3: null },
    ringL1: { 1: null, 2: null, 3: null },
    ringL2: { 1: null, 2: null, 3: null },
    turntable: [],
  };
  if (!action || action.noBlocks) return state;

  if (action.scene === 'turntable') {
    state.turntable = [
      { x: 0, y: 178, color: 'red' },
      { x: 86.6, y: 328, color: 'green' },
      { x: -86.6, y: 328, color: 'blue' },
    ];
  } else {
    state.tray = { 1: 'red', 2: 'green', 3: 'blue' };
    if (action.initialRingL1) {
      state.ringL1 = { 1: 'red', 2: 'green', 3: 'blue' };
    }
  }

  const endIdx = includeCurrentAction ? stepIdx : stepIdx - 1;
  const fallbackOrder: ScaraBlockColor[] = ['red', 'green', 'blue'];
  let grabCursor = 0;

  for (let i = 0; i <= Math.min(endIdx, action.steps.length - 1); i++) {
    const st = action.steps[i];
    const atTray = Math.hypot(st.x_mm, st.y_mm - 145) < 28;
    const nearestRing = SCARA_21_CFG.rings.find((r) => Math.hypot(st.x_mm - r.x, st.y_mm - r.y) < 42);

    if (st.gripper === 'GRAB') {
      if (atTray && st.traySlot >= 1 && st.traySlot <= 3) {
        const slot = st.traySlot as 1 | 2 | 3;
        state.carried = state.tray[slot] ?? fallbackOrder[(slot - 1) % 3];
        state.tray[slot] = null;
      } else if (action.scene === 'turntable') {
        const idx = state.turntable.findIndex((b) => Math.hypot(b.x - st.x_mm, b.y - st.y_mm) < 45);
        if (idx >= 0) {
          state.carried = state.turntable[idx].color;
          state.turntable.splice(idx, 1);
        } else {
          state.carried = fallbackOrder[grabCursor % 3];
        }
        grabCursor += 1;
      } else if (nearestRing) {
        const rid = nearestRing.id as 1 | 2 | 3;
        if (state.ringL2[rid]) {
          state.carried = state.ringL2[rid];
          state.ringL2[rid] = null;
        } else {
          state.carried = state.ringL1[rid] ?? fallbackOrder[(rid - 1) % 3];
          state.ringL1[rid] = null;
        }
      }
    } else if (st.gripper === 'RELEASE') {
      const col = state.carried ?? fallbackOrder[grabCursor % 3];
      state.carried = null;
      if (atTray && st.traySlot >= 1 && st.traySlot <= 3) {
        state.tray[st.traySlot as 1 | 2 | 3] = col;
      } else if (nearestRing) {
        const rid = nearestRing.id as 1 | 2 | 3;
        if (st.liftServoDeg <= 95 || state.ringL1[rid]) {
          state.ringL2[rid] = col;
        } else {
          state.ringL1[rid] = col;
        }
      }
    }
  }

  return state;
}

function inferLiftDegFromZ(zMm: number): number {
  if (zMm >= 80) return 15;
  if (zMm >= 60) return 85;
  if (zMm >= 36) return 55;
  if (zMm >= 25) return 65;
  if (zMm >= 12) return 85;
  return 120;
}

function mapManifestActionToDemo(a: ScaraManifestAction): DemoAction {
  const branchMap: Record<string, 0 | 1 | 2 | 3> = {
    SCARA_BRANCH_OO: 0,
    SCARA_BRANCH_OI: 1,
    SCARA_BRANCH_IO: 2,
    SCARA_BRANCH_II: 3,
  };
  let curSlot: 0 | 1 | 2 | 3 = 0;
  const isTurntable = /turntable|grab|pick/i.test(a.name) || /GRAB/.test(a.presetAction);
  const isStack = /stack|l2|batch2/i.test(a.name) || a.presetAction === 'PRESET_ACT_PLACE_TEMP_BATCH2';
  return {
    id: `mf-${a.index}-${a.name}`,
    name: a.name,
    source: 'manifest',
    scene: isTurntable ? 'turntable' : 'rings',
    initialRingL1: isStack,
    branch: branchMap[a.branch] ?? 0,
    estDurationMs: a.estDurationMs,
    steps: a.waypoints.map((w: ScaraManifestWaypoint, idx: number) => {
      const atTray = Math.hypot(w.x_mm, w.y_mm - 145) < 25;
      if (atTray && w.gripper !== 'NONE') {
        curSlot = ((curSlot % 3) + 1) as 1 | 2 | 3;
      } else if (idx === a.waypoints.length - 1 && w.z_mm >= 75) {
        curSlot = 0;
      }
      const trayServoDeg = curSlot === 0 ? 0 : curSlot * 90;
      const g = w.gripper === 'GRAB' || w.gripper === 'RELEASE' ? w.gripper : 'NONE';
      return {
        step: w.step,
        x_mm: w.x_mm,
        y_mm: w.y_mm,
        z_mm: w.z_mm,
        dwell_s: w.dwell_s,
        gripper: g,
        traySlot: curSlot,
        trayServoDeg,
        liftServoDeg: inferLiftDegFromZ(w.z_mm),
        label: g === 'GRAB' ? `抓取 #${w.step}` : g === 'RELEASE' ? `放置 #${w.step}` : `过点 #${w.step}`,
      };
    }),
  };
}

// 俯视 2D SVG 视口（mm）：覆盖双主动轴、300检具框、储物盘(0,82)与前方转盘(0,278)/三环(±150,245)
// 横轴 X ∈ [-260, +260] mm 与右侧 XZ 主视图严格 1:1 对齐，伸向环1/环3时左右肘关节完整留画不裁切
const SVG_W = 300;
const SVG_H = 228;
const X_MIN = -260;
const X_MAX = 260;
const Y_MIN = -115;
const Y_MAX = 410;

const sx = (xMm: number) => ((xMm - X_MIN) / (X_MAX - X_MIN)) * SVG_W;
const sy = (yMm: number) => SVG_H - ((yMm - Y_MIN) / (Y_MAX - Y_MIN)) * SVG_H;

const LIFT_MARKS = [
  { deg: 15, z: 90, tag: '巡航' },
  { deg: 55, z: 40, tag: '载台' },
  { deg: 65, z: 30, tag: '转盘' },
  { deg: 85, z: 70, tag: '二层' },
  { deg: 120, z: 0, tag: '地面' },
] as const;

/**
 * WS-02 左下 40% 常驻「2.1 SCARA 4DOF 精密双视图 & 动作组步进演练台」
 * - 复用 Tools/scara_sim 同源几何参数（L0=200/L1=145/L2=255 + 0°避让 / 90°/180°/270° 三托杯储物盘 + Z 升降标尺）
 * - 自动接入全局已导入 scara_actions_manifest.json，未导入时内置 STEP 参考动作组开箱演示
 */
export const Scara4DofStageDeck: React.FC<Scara4DofStageDeckProps> = ({
  externalTarget = null,
  onLiveFrame,
  onPickXy,
}) => {
  const { scaraManifest } = usePlannerContext();

  const actions = useMemo<DemoAction[]>(() => {
    if (scaraManifest && scaraManifest.actions.length > 0) {
      const mapped = scaraManifest.actions.map(mapManifestActionToDemo);
      const hasFold = mapped.some((a) => /fold|unfold|cage/i.test(a.name));
      return hasFold ? mapped : [...mapped, ...STAGGERED_FOLD_ACTIONS];
    }
    return BUILTIN_STEP_ACTIONS;
  }, [scaraManifest]);

  const [selectedActionId, setSelectedActionId] = useState<string>(actions[0]?.id ?? '');
  const [stepIdx, setStepIdx] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speedScale, setSpeedScale] = useState<0.5 | 1 | 2>(1);
  const [overrideTarget, setOverrideTarget] = useState<ScaraExternalTarget | null>(null);
  const [pickMode, setPickMode] = useState<boolean>(false);
  const [pickedMarker, setPickedMarker] = useState<{ x: number; y: number; safe: boolean } | null>(null);

  // 实机 SCARA_STATE 实时跟随开关（连线并收到首个在线状态时自动切入，点选演练/步进/仿真工位时自动退回仿真态）
  const { serial } = useComm();
  const liveScara = useScaraState();
  const hasLiveScara = Boolean(serial.isConnected && liveScara);
  const [liveFollow, setLiveFollow] = useState<boolean>(false);
  const autoEnteredLiveRef = useRef<boolean>(false);

  useEffect(() => {
    if (!hasLiveScara) {
      autoEnteredLiveRef.current = false;
      setLiveFollow(false);
      return;
    }
    if (!autoEnteredLiveRef.current && !playing && !overrideTarget) {
      autoEnteredLiveRef.current = true;
      setLiveFollow(true);
    }
  }, [hasLiveScara, playing, overrideTarget]);

  const activeAction = actions.find((a) => a.id === selectedActionId) ?? actions[0];
  const safeStepIdx = Math.min(stepIdx, Math.max(0, (activeAction?.steps.length ?? 1) - 1));
  const curStep = activeAction?.steps[safeStepIdx] ?? BUILTIN_STEP_ACTIONS[0].steps[0];

  const [animPose, setAnimPose] = useState<Scara4DofPose>(() => stepToPose(curStep));
  const [animJoints, setAnimJoints] = useState<{ tlDeg: number; trDeg: number } | null>(
    () => curStep.jointTarget ?? null
  );
  const [motionPhase, setMotionPhase] = useState<ScaraMotionPhase>('idle');
  const [trail, setTrail] = useState<Array<{ x: number; y: number; liftServoDeg: number }>>([]);
  const [liveBlocks, setLiveBlocks] = useState<ScaraWorldBlocksState>(() =>
    computeWorldBlocksForStep(activeAction, safeStepIdx, true)
  );

  const poseRef = useRef<Scara4DofPose>(animPose);
  poseRef.current = animPose;
  const jointsRef = useRef<{ tlDeg: number; trDeg: number } | null>(animJoints);
  jointsRef.current = animJoints;
  const playingRef = useRef<boolean>(playing);
  playingRef.current = playing;
  const onLiveFrameRef = useRef(onLiveFrame);
  onLiveFrameRef.current = onLiveFrame;
  const stepBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isFirstMountRef = useRef<boolean>(true);
  const lastExtNonceRef = useRef<number>(0);

  // 右侧验收页点选工位或视觉偏置时，平滑接管左下 XY 俯视图（自动暂停演练并联动右侧 YZ 侧视）
  useEffect(() => {
    if (!externalTarget || externalTarget.nonce === lastExtNonceRef.current) return;
    lastExtNonceRef.current = externalTarget.nonce;
    setPlaying(false);
    setLiveFollow(false);
    setOverrideTarget(externalTarget);
  }, [externalTarget]);

  const targetPoseGoal = useMemo<Scara4DofPose>(
    () => (overrideTarget ? overrideTarget.pose : stepToPose(curStep)),
    [overrideTarget, curStep]
  );
  const activeGoalLabel = overrideTarget ? overrideTarget.label : curStep.label;
  const activeGoalSource: 'deck' | 'acceptance' = overrideTarget ? 'acceptance' : 'deck';
  const activeSceneKind: 'turntable' | 'rings' = overrideTarget
    ? overrideTarget.sceneKind
    : (activeAction?.scene ?? 'turntable');
  const activeBranch: 0 | 1 | 2 | 3 = overrideTarget ? 0 : (activeAction?.branch ?? 0);

  useEffect(() => {
    if (!actions.some((a) => a.id === selectedActionId) && actions[0]) {
      setSelectedActionId(actions[0].id);
      setStepIdx(0);
      setPlaying(false);
      setOverrideTarget(null);
    }
  }, [actions, selectedActionId]);

  // 当前步骤变化时，在步骤列表中平滑滚屏高亮可见
  useEffect(() => {
    if (overrideTarget) return;
    const el = stepBtnRefs.current[safeStepIdx];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [safeStepIdx, selectedActionId, overrideTarget]);

  // 60fps requestAnimationFrame 真实 4DOF 门型运动插值 + 演练自动衔接 + 同步推送给右侧 YZ 侧视剖面
  useEffect(() => {
    const blocksMoving = overrideTarget
      ? overrideTarget.blocks
      : computeWorldBlocksForStep(activeAction, safeStepIdx, false);
    const blocksArrived = overrideTarget
      ? overrideTarget.blocks
      : computeWorldBlocksForStep(activeAction, safeStepIdx, true);

    const emitLive = (
      pose: Scara4DofPose,
      phase: ScaraMotionPhase,
      tr: Array<{ x: number; y: number; liftServoDeg: number }>,
      blocks: ScaraWorldBlocksState
    ) => {
      onLiveFrameRef.current?.({
        pose,
        phase,
        branch: activeBranch,
        source: activeGoalSource,
        sceneKind: activeSceneKind,
        label: activeGoalLabel,
        blocks,
        trail: tr,
      });
    };

    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      poseRef.current = targetPoseGoal;
      setAnimPose(targetPoseGoal);
      const initJoints = overrideTarget ? null : (curStep.jointTarget ?? null);
      jointsRef.current = initJoints;
      setAnimJoints(initJoints);
      setLiveBlocks(blocksArrived);
      setMotionPhase('idle');
      emitLive(targetPoseGoal, 'idle', [], blocksArrived);
      return;
    }

    const fromPose: Scara4DofPose = { ...poseRef.current };
    const goalJoints = overrideTarget ? null : (curStep.jointTarget ?? null);
    let fromJoints: { tlDeg: number; trDeg: number } | null = null;
    if (goalJoints) {
      if (jointsRef.current) {
        fromJoints = { ...jointsRef.current };
      } else {
        const curIk = solveScara21IK(fromPose.x_mm, fromPose.y_mm, activeBranch);
        if (curIk.reachable) {
          fromJoints = {
            tlDeg: curIk.thetaLDeg > 0 && goalJoints.tlDeg < -150 ? curIk.thetaLDeg - 360 : curIk.thetaLDeg,
            trDeg: curIk.thetaRDeg,
          };
        }
      }
    }
    const useJointInterp = Boolean(fromJoints && goalJoints);
    const maxJointDelta = useJointInterp
      ? Math.max(Math.abs(goalJoints!.tlDeg - fromJoints!.tlDeg), Math.abs(goalJoints!.trDeg - fromJoints!.trDeg))
      : 0;
    const durationMs = useJointInterp
      ? Math.max(420, Math.round((Math.max(0.65, maxJointDelta / 120) * 1000) / speedScale))
      : computeTransitionDurationMs(fromPose, targetPoseGoal, speedScale);
    const dwellMs = Math.max(180, Math.round(((curStep.dwell_s || 0.16) * 1000) / speedScale));
    const t0 = performance.now();

    let rafId = 0;
    let dwellTimer: number | null = null;
    let cancelled = false;
    const trailBuf: Array<{ x: number; y: number; liftServoDeg: number }> = [
      { x: fromPose.x_mm, y: fromPose.y_mm, liftServoDeg: fromPose.liftServoDeg },
    ];
    setLiveBlocks(blocksMoving);

    const tick = (now: number) => {
      if (cancelled) return;
      const u = Math.min(1, (now - t0) / Math.max(1, durationMs));
      let nextPose: Scara4DofPose;
      let nextPhase: ScaraMotionPhase;
      if (useJointInterp && fromJoints && goalJoints) {
        // 五次多项式连续关节角插值：s = 10u³ - 15u⁴ + 6u⁵（零起步/零急停速度冲击）
        const s = u * u * u * (10 + u * (-15 + 6 * u));
        const tlDeg = fromJoints.tlDeg + (goalJoints.tlDeg - fromJoints.tlDeg) * s;
        const trDeg = fromJoints.trDeg + (goalJoints.trDeg - fromJoints.trDeg) * s;
        const fk = solveScara21FK(tlDeg, trDeg, 1);
        jointsRef.current = { tlDeg, trDeg };
        setAnimJoints({ tlDeg, trDeg });
        nextPose = {
          x_mm: fk.reachable ? fk.ee.x : fromPose.x_mm + (targetPoseGoal.x_mm - fromPose.x_mm) * s,
          y_mm: fk.reachable ? fk.ee.y : fromPose.y_mm + (targetPoseGoal.y_mm - fromPose.y_mm) * s,
          z_mm: targetPoseGoal.z_mm,
          liftServoDeg: targetPoseGoal.liftServoDeg,
          trayServoDeg: targetPoseGoal.trayServoDeg,
          gripperRatio: targetPoseGoal.gripperRatio,
        };
        nextPhase = u < 1 ? 'move' : 'idle';
      } else {
        if (jointsRef.current) {
          jointsRef.current = null;
          setAnimJoints(null);
        }
        const sample = sampleScara4DofTransition(fromPose, targetPoseGoal, u);
        nextPose = sample.pose;
        nextPhase = sample.phase;
      }
      poseRef.current = nextPose;
      setAnimPose(nextPose);
      setMotionPhase(nextPhase);

      // 物块归属仅在真正到达终点 (u >= 1) 时切换一次，彻底避免下压途中 u=0.9 提前瞬移与重复 setState
      const frameBlocks = u >= 1 ? blocksArrived : blocksMoving;

      const lastPt = trailBuf[trailBuf.length - 1];
      if (
        !lastPt ||
        Math.hypot(
          nextPose.x_mm - lastPt.x,
          nextPose.y_mm - lastPt.y,
          (nextPose.liftServoDeg - lastPt.liftServoDeg) * 1.5
        ) >= 3.5
      ) {
        trailBuf.push({
          x: nextPose.x_mm,
          y: nextPose.y_mm,
          liftServoDeg: nextPose.liftServoDeg,
        });
        if (trailBuf.length > 36) trailBuf.shift();
        setTrail([...trailBuf]);
      }

      emitLive(nextPose, nextPhase, trailBuf, frameBlocks);

      if (u < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        const finalPose: Scara4DofPose = {
          ...targetPoseGoal,
          trayServoDeg: normalizeDeg360(targetPoseGoal.trayServoDeg),
        };
        if (goalJoints) {
          jointsRef.current = { ...goalJoints };
          setAnimJoints({ ...goalJoints });
        } else if (jointsRef.current) {
          jointsRef.current = null;
          setAnimJoints(null);
        }
        poseRef.current = finalPose;
        setAnimPose(finalPose);
        setLiveBlocks(blocksArrived);

        const isWorkingGrip = !overrideTarget && (curStep.gripper === 'GRAB' || curStep.gripper === 'RELEASE');
        if (!overrideTarget && playingRef.current && activeAction && activeAction.steps.length > 1) {
          setMotionPhase('dwell');
          emitLive(finalPose, 'dwell', trailBuf, blocksArrived);
          dwellTimer = window.setTimeout(() => {
            if (cancelled) return;
            if (playingRef.current) {
              setStepIdx((prev) => (prev + 1) % activeAction.steps.length);
            } else {
              setMotionPhase('idle');
              setTrail([]);
              emitLive(finalPose, 'idle', [], blocksArrived);
            }
          }, dwellMs);
        } else if (isWorkingGrip) {
          setMotionPhase('dwell');
          emitLive(finalPose, 'dwell', trailBuf, blocksArrived);
          dwellTimer = window.setTimeout(() => {
            if (cancelled) return;
            setMotionPhase('idle');
            setTrail([]);
            emitLive(finalPose, 'idle', [], blocksArrived);
          }, 260);
        } else {
          setMotionPhase('idle');
          setTrail([]);
          emitLive(finalPose, 'idle', [], blocksArrived);
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (dwellTimer !== null) window.clearTimeout(dwellTimer);
    };
  }, [
    targetPoseGoal,
    overrideTarget,
    curStep,
    safeStepIdx,
    activeAction,
    speedScale,
    activeBranch,
    activeSceneKind,
    activeGoalLabel,
    activeGoalSource,
  ]);

  // 点击「演练」从静止态立即启动流转到下一步
  useEffect(() => {
    if (overrideTarget || !playing || !activeAction || activeAction.steps.length <= 1) return;
    if (motionPhase === 'idle') {
      const id = window.setTimeout(() => {
        if (playingRef.current) {
          setStepIdx((prev) => (prev + 1) % activeAction.steps.length);
        }
      }, 120);
      return () => window.clearTimeout(id);
    }
  }, [playing, motionPhase, activeAction, overrideTarget]);

  const isLiveMode = liveFollow && hasLiveScara && liveScara !== null;

  const displayPose = useMemo<Scara4DofPose>(() => {
    if (!isLiveMode || !liveScara) return animPose;
    const fk = solveScara21FK(liveScara.j1Deg, liveScara.j2Deg, 1);
    const ex = fk.reachable ? fk.ee.x : liveScara.xMm;
    const ey = fk.reachable ? fk.ee.y : liveScara.yMm;
    return {
      x_mm: ex,
      y_mm: ey,
      z_mm: liveScara.zMm,
      liftServoDeg: animPose.liftServoDeg,
      trayServoDeg: liveScara.trayDeg,
      gripperRatio: liveScara.gripperOpen ? 0.2 : 0.9,
    };
  }, [isLiveMode, liveScara, animPose]);

  // 实机跟随模式下将实测位姿实时同步给右侧 XZ 正视图
  useEffect(() => {
    if (!isLiveMode || !liveScara) return;
    onLiveFrameRef.current?.({
      pose: displayPose,
      phase: liveScara.busy ? 'move' : 'idle',
      branch: 0,
      source: 'deck',
      sceneKind: 'rings',
      label: `LIVE M1=${liveScara.j1Deg.toFixed(1)}° M2=${liveScara.j2Deg.toFixed(1)}°`,
      blocks: liveBlocks,
      trail: [],
    });
  }, [isLiveMode, liveScara, displayPose, liveBlocks]);

  const ik = useMemo(() => {
    if (isLiveMode && liveScara) {
      const fk = solveScara21FK(liveScara.j1Deg, liveScara.j2Deg, 1);
      if (fk.reachable) return fk;
    }
    if (!isLiveMode && animJoints) {
      const fk = solveScara21FK(animJoints.tlDeg, animJoints.trDeg, 1);
      if (fk.reachable) return fk;
    }
    return solveScara21IK(displayPose.x_mm, displayPose.y_mm, activeBranch);
  }, [isLiveMode, liveScara, animJoints, displayPose.x_mm, displayPose.y_mm, activeBranch]);

  // 真实 STEP 储物盘中心位于载台正下方 (0, 82)，三托杯半径 63mm：
  // 旋转角使用连续插值的 displayPose.trayServoDeg，托杯与轮辐平滑旋转到位
  const trayCx = 0;
  const trayCy = 82;
  const trayCupR = 63;
  const trayDisplayDeg = normalizeDeg360(displayPose.trayServoDeg);
  const frontDock = useMemo(() => computeFrontTrayDocking(displayPose.trayServoDeg), [displayPose.trayServoDeg]);
  const trayCups = [1, 2, 3].map((slot) => {
    const baseOffsetDeg = -90 * slot;
    const worldAngleDeg = 90 - (baseOffsetDeg + displayPose.trayServoDeg);
    const rad = (worldAngleDeg * Math.PI) / 180;
    const x = trayCx + Math.cos(rad) * trayCupR;
    const y = trayCy + Math.sin(rad) * trayCupR;
    const isDocked = Math.hypot(x - 0, y - 145) < 9;
    return { slot, x, y, isDocked };
  });

  const liftRatio = Math.max(0, Math.min(1, (displayPose.liftServoDeg - 15) / (120 - 15)));
  const isMoving = isLiveMode ? Boolean(liveScara?.busy) : motionPhase === 'lift' || motionPhase === 'move' || motionPhase === 'descend';
  const phaseBadge = isLiveMode && liveScara
    ? liveScara.guardHit
      ? { label: '⚠ GUARD_WALL', bg: '#cc0000', fg: '#ffd166' }
      : liveScara.foldedSafe
        ? { label: '✓ 300×300 SAFE', bg: '#166534', fg: '#f2e8d5' }
        : { label: '● LIVE 实机', bg: '#22a06b', fg: '#141414' }
    : PHASE_BADGE[motionPhase];

  return (
    <section
      className="h-full min-h-0 flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: 'var(--bg-surface)' }}
    >
      {/* 顶部构成主义墨黑红边 32px 控制条 */}
      <div
        className="h-9 px-3 border-b-[3px] flex items-center justify-between gap-2 shrink-0"
        style={{
          backgroundColor: 'var(--color-ink)',
          borderColor: 'var(--color-poster-red)',
          color: 'var(--color-aged-paper)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="px-1.5 py-0.5 font-display text-[10px] font-black tracking-wider shrink-0 con-angle-neg3"
            style={{ backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)' }}
          >
            4DOF TWIN
          </span>
          <span className="text-xs font-black truncate tracking-wide">
            2.1 并联 SCARA 俯视 + 储物盘(0°/90°/180°/270°) + Z 升降演练
          </span>
          <span
            className="hidden xl:inline-block font-mono-num text-[10px] px-1.5 py-px border shrink-0"
            style={{
              borderColor: 'var(--color-gold)',
              color: 'var(--color-gold)',
            }}
          >
            {activeAction?.source === 'manifest' ? 'MANIFEST' : 'STEP 参考'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onPickXy && (
            <button
              type="button"
              onClick={() => setPickMode((v) => !v)}
              className={`wb-btn !py-1 !px-2 text-[10px] font-black ${pickMode ? 'wb-btn-primary' : ''}`}
              title="开启后点击左侧俯视蓝图即可反算并填入右侧 XY 输入框（仅预填，不自动动车）"
            >
              {pickMode ? '◎ 选点中' : '点图选XY'}
            </button>
          )}
          <button
            type="button"
            disabled={!hasLiveScara}
            onClick={() => {
              setPlaying(false);
              setOverrideTarget(null);
              setLiveFollow((v) => !v);
            }}
            className={`wb-btn !py-1 !px-2 text-[10px] font-mono-num font-black ${isLiveMode ? 'wb-btn-primary' : ''}`}
            title={hasLiveScara ? '切换孪生视图跟随 H7 实测 SCARA_STATE 或本地动作组演练' : '连接 H7 并收到 SCARA_STATE 后可用'}
          >
            {isLiveMode ? '● LIVE' : 'SIM'}
          </button>
          <ConSelect
            value={activeAction?.id ?? ''}
            onChange={(v) => {
              setOverrideTarget(null);
              setLiveFollow(false);
              setSelectedActionId(v);
              setStepIdx(0);
              setPlaying(false);
            }}
            size="sm"
            preferredPlacement="top"
            className="w-[172px] font-mono-num"
            ariaLabel="选择SCARA演示动作组"
            options={actions.map((a, i) => ({
              value: a.id,
              badge: `A${i + 1}`,
              label: a.name,
              meta: `${a.steps.length}步`,
            }))}
          />
          <button
            type="button"
            onClick={() => setSpeedScale((s) => (s === 1 ? 0.5 : s === 0.5 ? 2 : 1))}
            className="wb-btn !py-1 !px-1.5 text-[10px] font-mono-num"
            title="切换 4DOF 演练倍速 (0.5× 慢放检查避让 / 1× 标准 / 2× 速览)"
          >
            {speedScale}×
          </button>
          <button
            type="button"
            onClick={() => {
              setOverrideTarget(null);
              setLiveFollow(false);
              setPlaying((p) => !p);
            }}
            className={`wb-btn !py-1 !px-2 text-[10.5px] ${playing ? 'wb-btn-primary' : 'wb-btn-cyan'}`}
            title="播放/暂停 4DOF 动作组步进演练"
          >
            {playing ? <ConPauseIcon className="w-3 h-3" /> : <ConPlayIcon className="w-3 h-3" />}
            <span>{playing ? '暂停' : '演练'}</span>
          </button>
          <div className="con-tool-strip !shadow-none !border-2">
            <button
              type="button"
              onClick={() => {
                setOverrideTarget(null);
                setLiveFollow(false);
                setPlaying(false);
                setStepIdx((i) => (i - 1 + (activeAction?.steps.length ?? 1)) % (activeAction?.steps.length ?? 1));
              }}
              className="con-tool-cell !h-[24px] !min-w-[24px]"
              title="上一步"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setOverrideTarget(null);
                setLiveFollow(false);
                setPlaying(false);
                setStepIdx((i) => (i + 1) % (activeAction?.steps.length ?? 1));
              }}
              className="con-tool-cell !h-[24px] !min-w-[24px]"
              title="下一步"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setOverrideTarget(null);
                setLiveFollow(false);
                setPlaying(false);
                setStepIdx(0);
              }}
              className="con-tool-cell !h-[24px] !min-w-[24px]"
              title="复位到第 1 步"
            >
              <ConResetIcon className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* 主体上下黄金双层（58% 俯视+Z尺+正视 | 42% 宽屏PID示波器+紧凑步进表） */}
      <div className="flex-1 min-h-0 p-2 flex flex-col gap-2 overflow-hidden">
        {/* 上层 58%：左上(俯视五连杆 + 紧贴 w-[68px] 紧凑 Z 尺) | 右上(常驻 XZ 正视实高视图) */}
        <div className="flex-[58] min-h-0 grid grid-cols-12 gap-2 overflow-hidden">
          <div className="col-span-7 min-h-0 flex gap-2 overflow-hidden">
            {/* 2.1 SCARA 2D 精密俯视蓝图（铺满横比，消除上下大黑边） */}
            <div
              className="flex-1 min-w-0 min-h-0 border-[3px] relative overflow-hidden flex items-center justify-center"
              style={{
                backgroundColor: '#141414',
                borderColor: ik.safe ? 'var(--border-strong)' : 'var(--color-poster-red)',
                boxShadow: '3px 3px 0 var(--border-strong)',
              }}
            >
          <svg
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            className={`w-full h-full block ${pickMode ? 'cursor-crosshair' : ''}`}
            onClick={(e) => {
              if (!pickMode || !onPickXy) return;
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 0) return;
              const scale = Math.min(rect.width / SVG_W, rect.height / SVG_H);
              const offX = (rect.width - SVG_W * scale) * 0.5;
              const offY = (rect.height - SVG_H * scale) * 0.5;
              const vx = (e.clientX - rect.left - offX) / scale;
              const vy = (e.clientY - rect.top - offY) / scale;
              const xMm = Number((X_MIN + (vx / SVG_W) * (X_MAX - X_MIN)).toFixed(1));
              const yMm = Number((Y_MAX - (vy / SVG_H) * (Y_MAX - Y_MIN)).toFixed(1));
              const check = solveScara21IK(xMm, yMm, 0);
              setPickedMarker({ x: xMm, y: yMm, safe: check.safe });
              onPickXy(xMm, yMm);
            }}
          >
            {/* 细网格标尺 */}
            {[-200, -100, 0, 100, 200].map((gx) => (
              <line key={`gx-${gx}`} x1={sx(gx)} y1={0} x2={sx(gx)} y2={SVG_H} stroke="rgba(242,232,213,0.08)" strokeWidth={1} />
            ))}
            {[0, 100, 200, 300, 400].map((gy) => (
              <line key={`gy-${gy}`} x1={0} y1={sy(gy)} x2={SVG_W} y2={sy(gy)} stroke="rgba(242,232,213,0.08)" strokeWidth={1} />
            ))}

            {/* 300 检具边界框 */}
            <rect
              x={sx(SCARA_21_CFG.cage.xMin)}
              y={sy(SCARA_21_CFG.cage.yMax)}
              width={sx(SCARA_21_CFG.cage.xMax) - sx(SCARA_21_CFG.cage.xMin)}
              height={sy(SCARA_21_CFG.cage.yMin) - sy(SCARA_21_CFG.cage.yMax)}
              fill="rgba(242,232,213,0.03)"
              stroke="rgba(242,232,213,0.28)"
              strokeDasharray="4 3"
              strokeWidth={1.1}
            />

            {/* Ø200 原料转盘 */}
            <circle
              cx={sx(SCARA_21_CFG.turntable.cx)}
              cy={sy(SCARA_21_CFG.turntable.cy)}
              r={(SCARA_21_CFG.turntable.r / (X_MAX - X_MIN)) * SVG_W}
              fill="rgba(204,0,0,0.09)"
              stroke="rgba(204,0,0,0.65)"
              strokeDasharray="3 3"
              strokeWidth={1.2}
            />

            {/* 三环参考位 (1 / 2 / 3) + 已放置的一层/二层动态物块 */}
            {SCARA_21_CFG.rings.map((ring) => {
              const rid = ring.id as 1 | 2 | 3;
              const l1Col = liveBlocks.ringL1[rid];
              const l2Col = liveBlocks.ringL2[rid];
              const topCol = l2Col ?? l1Col;
              return (
                <g key={ring.id}>
                  <circle cx={sx(ring.x)} cy={sy(ring.y)} r={11} fill="none" stroke="#d4a843" strokeWidth={1.5} />
                  {topCol ? (
                    <>
                      <circle
                        cx={sx(ring.x)}
                        cy={sy(ring.y)}
                        r={7.5}
                        fill={BLOCK_COLOR_STYLE[topCol].fill}
                        stroke={l2Col ? '#ffd166' : BLOCK_COLOR_STYLE[topCol].stroke}
                        strokeWidth={l2Col ? 2 : 1.2}
                      />
                      {l2Col && (
                        <text x={sx(ring.x)} y={sy(ring.y) + 2.8} textAnchor="middle" fill="#fff" fontSize={6.5} fontWeight={900} fontFamily="monospace">
                          L2
                        </text>
                      )}
                    </>
                  ) : (
                    <text x={sx(ring.x)} y={sy(ring.y) + 3.5} textAnchor="middle" fill="#d4a843" fontSize={9} fontWeight={900} fontFamily="monospace">
                      {ring.id}
                    </text>
                  )}
                </g>
              );
            })}

            {/* 转盘上待抓取动态物块 */}
            {liveBlocks.turntable.map((blk, i) => (
              <circle
                key={`tt-blk-${i}`}
                cx={sx(blk.x)}
                cy={sy(blk.y)}
                r={7}
                fill={BLOCK_COLOR_STYLE[blk.color].fill}
                stroke={BLOCK_COLOR_STYLE[blk.color].stroke}
                strokeWidth={1.3}
              />
            ))}

            {/* 真实 0°避让 / 90°/180°/270° 三托杯旋转储物盘（含杯内随盘旋转的物块） */}
            <g>
              <circle
                cx={sx(trayCx)}
                cy={sy(trayCy)}
                r={(trayCupR / (X_MAX - X_MIN)) * SVG_W}
                fill="rgba(212,168,67,0.06)"
                stroke="rgba(212,168,67,0.5)"
                strokeDasharray="2 2"
                strokeWidth={1}
              />
              {/* 正前载台对接点 (0, 145) */}
              <rect
                x={sx(0) - 5}
                y={sy(145) - 5}
                width={10}
                height={10}
                fill="none"
                stroke={frontDock.dockedSlot === 0 ? '#f2e8d5' : '#cc0000'}
                strokeWidth={1.4}
              />
              {trayCups.map((cup) => {
                const cupBlk = liveBlocks.tray[cup.slot as 1 | 2 | 3];
                return (
                  <g key={cup.slot}>
                    <line
                      x1={sx(trayCx)}
                      y1={sy(trayCy)}
                      x2={sx(cup.x)}
                      y2={sy(cup.y)}
                      stroke={cup.isDocked ? '#cc0000' : 'rgba(212,168,67,0.45)'}
                      strokeWidth={cup.isDocked ? 2 : 1.2}
                    />
                    {cup.isDocked && (
                      <circle
                        cx={sx(cup.x)}
                        cy={sy(cup.y)}
                        r={13}
                        fill="none"
                        stroke="#cc0000"
                        strokeWidth={1.8}
                        strokeDasharray="3 2"
                      />
                    )}
                    <circle
                      cx={sx(cup.x)}
                      cy={sy(cup.y)}
                      r={9}
                      fill={cupBlk ? BLOCK_COLOR_STYLE[cupBlk].fill : cup.isDocked ? '#cc0000' : '#242424'}
                      stroke={cup.isDocked ? '#f2e8d5' : '#d4a843'}
                      strokeWidth={1.6}
                    />
                    <text
                      x={sx(cup.x)}
                      y={sy(cup.y) + 3}
                      textAnchor="middle"
                      fill="#f2e8d5"
                      fontSize={7.5}
                      fontWeight={900}
                      fontFamily="monospace"
                    >
                      S{cup.slot}
                    </text>
                  </g>
                );
              })}
            </g>

            {/* 动作组航点折线预演 */}
            {pickedMarker && (
              <g className="pointer-events-none">
                <circle
                  cx={sx(pickedMarker.x)}
                  cy={sy(pickedMarker.y)}
                  r={7}
                  fill={pickedMarker.safe ? 'rgba(34,160,107,0.22)' : 'rgba(204,0,0,0.22)'}
                  stroke={pickedMarker.safe ? '#4ade80' : '#ff4d4f'}
                  strokeWidth={1.6}
                />
                <line x1={sx(pickedMarker.x) - 5} y1={sy(pickedMarker.y)} x2={sx(pickedMarker.x) + 5} y2={sy(pickedMarker.y)} stroke={pickedMarker.safe ? '#4ade80' : '#ff4d4f'} strokeWidth={1.2} />
                <line x1={sx(pickedMarker.x)} y1={sy(pickedMarker.y) - 5} x2={sx(pickedMarker.x)} y2={sy(pickedMarker.y) + 5} stroke={pickedMarker.safe ? '#4ade80' : '#ff4d4f'} strokeWidth={1.2} />
              </g>
            )}
            {activeAction && activeAction.steps.length >= 2 && (
              <polyline
                fill="none"
                stroke="rgba(242,232,213,0.22)"
                strokeDasharray="3 3"
                strokeWidth={1.1}
                points={activeAction.steps.map((s) => `${sx(s.x_mm).toFixed(1)},${sy(s.y_mm).toFixed(1)}`).join(' ')}
              />
            )}

            {/* 实时运动轨迹拖尾 + 目标落点预瞄虚影 */}
            {trail.length >= 2 && (
              <polyline
                fill="none"
                stroke="#ffd166"
                strokeOpacity={0.78}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={trail.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ')}
              />
            )}
            {isMoving && (
              <g opacity={0.85}>
                <circle
                  cx={sx(targetPoseGoal.x_mm)}
                  cy={sy(targetPoseGoal.y_mm)}
                  r={7}
                  fill="none"
                  stroke="#ffd166"
                  strokeDasharray="2 2"
                  strokeWidth={1.3}
                />
                <line x1={sx(targetPoseGoal.x_mm) - 4} y1={sy(targetPoseGoal.y_mm)} x2={sx(targetPoseGoal.x_mm) + 4} y2={sy(targetPoseGoal.y_mm)} stroke="#ffd166" strokeWidth={1.2} />
                <line x1={sx(targetPoseGoal.x_mm)} y1={sy(targetPoseGoal.y_mm) - 4} x2={sx(targetPoseGoal.x_mm)} y2={sy(targetPoseGoal.y_mm) + 4} stroke="#ffd166" strokeWidth={1.2} />
              </g>
            )}

            {/* 2.1 并联五连杆实时姿态 */}
            {ik.elbowL && ik.elbowR && (
              <g>
                <line x1={sx(ik.baseL.x)} y1={sy(ik.baseL.y)} x2={sx(ik.elbowL.x)} y2={sy(ik.elbowL.y)} stroke={ik.safe ? '#d4a843' : '#ff3b30'} strokeWidth={3.2} strokeLinecap="square" />
                <line x1={sx(ik.baseR.x)} y1={sy(ik.baseR.y)} x2={sx(ik.elbowR.x)} y2={sy(ik.elbowR.y)} stroke={ik.safe ? '#d4a843' : '#ff3b30'} strokeWidth={3.2} strokeLinecap="square" />
                <line x1={sx(ik.elbowL.x)} y1={sy(ik.elbowL.y)} x2={sx(ik.ee.x)} y2={sy(ik.ee.y)} stroke={ik.safe ? '#f2e8d5' : '#ff6b6b'} strokeWidth={2.4} strokeLinecap="square" />
                <line x1={sx(ik.elbowR.x)} y1={sy(ik.elbowR.y)} x2={sx(ik.ee.x)} y2={sy(ik.ee.y)} stroke={ik.safe ? '#f2e8d5' : '#ff6b6b'} strokeWidth={2.4} strokeLinecap="square" />
                <rect x={sx(ik.elbowL.x) - 3.5} y={sy(ik.elbowL.y) - 3.5} width={7} height={7} fill="#cc0000" stroke="#f2e8d5" strokeWidth={1.2} />
                <rect x={sx(ik.elbowR.x) - 3.5} y={sy(ik.elbowR.y) - 3.5} width={7} height={7} fill="#cc0000" stroke="#f2e8d5" strokeWidth={1.2} />
              </g>
            )}

            {/* 左右主动电机基座 */}
            <rect x={sx(ik.baseL.x) - 5.5} y={sy(ik.baseL.y) - 5.5} width={11} height={11} fill="#1a1a1a" stroke="#f2e8d5" strokeWidth={1.8} />
            <rect x={sx(ik.baseR.x) - 5.5} y={sy(ik.baseR.y) - 5.5} width={11} height={11} fill="#1a1a1a" stroke="#f2e8d5" strokeWidth={1.8} />

            {/* 末端执行器 + 动态开合机械钳口（随 gripperRatio 张开/夹紧 + dwell 脉冲环） */}
            {(() => {
              const ex = sx(displayPose.x_mm);
              const ey = sy(displayPose.y_mm);
              const jawOffset = 9.5 - displayPose.gripperRatio * 4.2;
              const eeFill =
                displayPose.gripperRatio > 0.72 ? '#cc0000' : displayPose.gripperRatio < 0.25 ? '#d4a843' : '#f2e8d5';
              return (
                <g>
                  {motionPhase === 'dwell' && (
                    <circle
                      cx={ex}
                      cy={ey}
                      r={13}
                      fill="none"
                      stroke={curStep.gripper === 'GRAB' ? '#ff4d4f' : '#ffd166'}
                      strokeWidth={1.8}
                      strokeDasharray="3 2"
                    />
                  )}
                  {liveBlocks.carried && (
                    <circle
                      cx={ex}
                      cy={ey}
                      r={7.5}
                      fill={BLOCK_COLOR_STYLE[liveBlocks.carried].fill}
                      stroke={BLOCK_COLOR_STYLE[liveBlocks.carried].stroke}
                      strokeWidth={1.5}
                    />
                  )}
                  <rect x={ex - jawOffset - 2.2} y={ey - 4} width={2.4} height={8} fill="#ffd166" />
                  <rect x={ex + jawOffset - 0.2} y={ey - 4} width={2.4} height={8} fill="#ffd166" />
                  <rect
                    x={ex - 4.5}
                    y={ey - 4.5}
                    width={9}
                    height={9}
                    fill={liveBlocks.carried ? 'none' : eeFill}
                    stroke={liveBlocks.carried ? '#ffd166' : '#1a1a1a'}
                    strokeWidth={1.6}
                  />
                </g>
              );
            })()}
          </svg>

          {/* 左上角储物盘实时角标 */}
          <div
            className="pointer-events-none absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[9.5px] font-mono-num font-black"
            style={{ backgroundColor: 'rgba(26,26,26,0.9)', color: '#d4a843', border: '1.5px solid #d4a843' }}
          >
            {frontDock.dockedSlot > 0
              ? `TRAY S${frontDock.dockedSlot} · ${Math.round(trayDisplayDeg)}°`
              : Math.abs(trayDisplayDeg) < 3 || Math.abs(trayDisplayDeg - 360) < 3
                ? 'TRAY 0° 避让位'
                : `TRAY 旋位 ${Math.round(trayDisplayDeg)}°`}
          </div>
          {/* 右上角实时运动阶段徽章 */}
          {phaseBadge && (
            <div
              className="pointer-events-none absolute top-1.5 right-1.5 px-1.5 py-0.5 text-[9.5px] font-mono-num font-black"
              style={{ backgroundColor: phaseBadge.bg, color: phaseBadge.fg, border: '1.5px solid #141414' }}
            >
              {phaseBadge.label}
            </div>
          )}
          {/* 实机 M1/M2 角读数标章（左下） */}
          {isLiveMode && liveScara && (
            <div
              className="pointer-events-none absolute bottom-1.5 left-1.5 px-1.5 py-0.5 text-[9px] font-mono-num font-black tabular-nums"
              style={{
                backgroundColor: 'rgba(26,26,26,0.9)',
                color: '#4ade80',
                border: '1.5px solid #4ade80',
              }}
            >
              M1 {liveScara.j1Deg.toFixed(1)}° · M2 {liveScara.j2Deg.toFixed(1)}°
            </div>
          )}
          <div
            className="pointer-events-none absolute bottom-1.5 right-1.5 px-1.5 py-0.5 text-[9.5px] font-mono-num font-black"
            style={{
              backgroundColor: ik.safe ? 'rgba(26,26,26,0.9)' : '#cc0000',
              color: '#f2e8d5',
              border: '1.5px solid #f2e8d5',
            }}
          >
            {ik.safe ? `μ=${ik.muMinDeg.toFixed(0)}° · +${ik.minClearanceMm.toFixed(0)}mm` : ik.status}
          </div>
        </div>

        {/* 紧贴俯视图的极紧凑 Z 轴升降标尺 (w-[68px]，消除大空白竖柱) */}
            <div
              className="w-[68px] shrink-0 min-h-0 border-[3px] p-1 flex flex-col justify-between font-mono-num"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                boxShadow: '3px 3px 0 var(--border-strong)',
              }}
            >
              <div className="flex items-center justify-between text-[8.5px] font-black border-b pb-0.5" style={{ borderColor: 'var(--border-strong)' }}>
                <span>Z轴</span>
                <span style={{ color: 'var(--accent-text)' }}>{Math.round(animPose.liftServoDeg)}°</span>
              </div>

              <div className="relative flex-1 my-1 flex items-stretch gap-1">
                <div className="relative w-2 border shrink-0" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
                  <div
                    className="absolute left-0 right-0 h-2 -translate-y-1/2"
                    style={{
                      top: `${Math.max(8, Math.min(92, liftRatio * 100))}%`,
                      backgroundColor: 'var(--color-poster-red)',
                      borderTop: '1px solid var(--color-ink)',
                      borderBottom: '1px solid var(--color-ink)',
                    }}
                  />
                </div>
                <div className="flex-1 flex flex-col justify-between text-[8px] leading-none py-0.5 min-w-0">
                  {(() => {
                    const closestDeg = LIFT_MARKS.reduce((best, item) =>
                      Math.abs(item.deg - animPose.liftServoDeg) < Math.abs(best.deg - animPose.liftServoDeg)
                        ? item
                        : best
                    ).deg;
                    return LIFT_MARKS.map((m) => {
                      const active = m.deg === closestDeg;
                      return (
                        <div
                          key={m.deg}
                          className="px-0.5 py-px truncate text-center"
                          style={
                            active
                              ? { backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)' }
                              : { color: 'var(--text-muted)' }
                          }
                          title={`${m.tag} ${m.deg}°`}
                        >
                          <span className="font-sans font-black">{m.tag}</span>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>

              <div
                className={`py-0.5 text-center text-[8.5px] font-black border transition-colors ${motionPhase === 'dwell' ? 'animate-pulse' : ''}`}
                style={
                  animPose.gripperRatio > 0.72
                    ? { backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)', borderColor: 'var(--border-strong)' }
                    : animPose.gripperRatio < 0.25
                      ? { backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)', borderColor: 'var(--border-strong)' }
                      : { backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)', borderColor: 'var(--border-strong)' }
                }
              >
                {animPose.gripperRatio > 0.72 ? '抓紧' : animPose.gripperRatio < 0.25 ? '释放' : '巡航'}
              </div>
            </div>
          </div>

          {/* 右上：常驻 2.1 XZ 工作区正面实高视图 + 7 键快捷工位预览条 */}
          <div className="col-span-5 min-h-0 overflow-hidden">
            <ScaraXzFrontCard
              pose={displayPose}
              phase={isLiveMode ? (liveScara?.busy ? 'move' : 'idle') : motionPhase}
              branch={activeBranch}
              sceneKind={activeSceneKind}
              label={
                isLiveMode && liveScara
                  ? `LIVE M1=${liveScara.j1Deg.toFixed(1)}° M2=${liveScara.j2Deg.toFixed(1)}°`
                  : activeGoalLabel
              }
              blocks={liveBlocks}
              trail={isLiveMode ? [] : trail}
              onPreviewTarget={(pose, label, sceneKind, blocks) => {
                setPlaying(false);
                setLiveFollow(false);
                setOverrideTarget({
                  pose,
                  label,
                  sceneKind,
                  blocks,
                  nonce: Date.now() + Math.random(),
                });
                onPickXy?.(Number(pose.x_mm.toFixed(1)), Number(pose.y_mm.toFixed(1)));
              }}
            />
          </div>
        </div>

        {/* 下层 42%：左下(宽屏双轴 PID 实时示波器) | 右下(读数舱 + 紧凑步进清单) */}
        <div className="flex-[42] min-h-0 grid grid-cols-12 gap-2 overflow-hidden">
          <div className="col-span-7 min-h-0 overflow-hidden">
            <ScaraPidScopeCard />
          </div>

          <div className="col-span-5 min-h-0 flex flex-col gap-1.5 overflow-hidden">
            {/* 顶部 3 格等宽 4DOF 实时读数 */}
            <div className="con-meter-deck w-full shrink-0 font-mono-num">
              <div className="con-meter-cell flex-1 min-w-0 !py-1">
                <span className="text-[8px] uppercase" style={{ color: 'var(--text-muted)' }}>EE XYZ (MM)</span>
                <strong className="text-[10.5px] font-black truncate" style={{ color: 'var(--text-primary)' }}>
                  {Math.round(displayPose.x_mm)}, {Math.round(displayPose.y_mm)}, {Math.round(displayPose.z_mm)}
                </strong>
              </div>
              <div className="con-meter-cell w-[78px] shrink-0 !py-1">
                <span className="text-[8px] uppercase" style={{ color: 'var(--text-muted)' }}>θL / θR</span>
                <strong className="text-[10.5px] font-black whitespace-nowrap" style={{ color: 'var(--accent-text)' }}>
                  {ik.reachable ? `${ik.thetaLDeg.toFixed(0)}°/${ik.thetaRDeg.toFixed(0)}°` : '--'}
                </strong>
              </div>
              <div className="con-meter-cell w-[68px] shrink-0 text-right !py-1">
                <span className="text-[8px] uppercase" style={{ color: 'var(--text-muted)' }}>
                  {overrideTarget ? 'PREVIEW' : 'STEP'}
                </span>
                <strong className="text-[10.5px] font-black whitespace-nowrap" style={{ color: overrideTarget ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                  {overrideTarget ? '工位' : `${safeStepIdx + 1}/${activeAction?.steps.length ?? 0}`}
                </strong>
              </div>
            </div>

            {/* 动作组步进序列清单 */}
            <div
              className="flex-1 min-h-0 border-[3px] overflow-y-auto p-1 space-y-1"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                boxShadow: '3px 3px 0 var(--border-strong)',
              }}
            >
              {activeAction?.steps.map((st, idx) => {
                const isAct = !overrideTarget && idx === safeStepIdx;
                return (
                  <button
                    key={`${st.step}-${idx}`}
                    ref={(el) => {
                      stepBtnRefs.current[idx] = el;
                    }}
                    type="button"
                    onClick={() => {
                      setOverrideTarget(null);
                      setLiveFollow(false);
                      setPlaying(false);
                      setStepIdx(idx);
                    }}
                    className="w-full px-1.5 py-0.5 border-2 flex items-center justify-between gap-1.5 text-[10px] font-mono-num cursor-pointer transition-colors"
                    style={
                      isAct
                        ? {
                            backgroundColor: 'var(--color-poster-red)',
                            color: 'var(--color-aged-paper)',
                            borderColor: 'var(--border-strong)',
                          }
                        : {
                            backgroundColor: 'var(--bg-surface)',
                            color: 'var(--text-primary)',
                            borderColor: 'var(--border-strong)',
                          }
                    }
                  >
                    <span className="flex items-center gap-1 min-w-0 truncate">
                      <span
                        className="px-1 text-[9px] font-black shrink-0"
                        style={
                          isAct
                            ? { backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)' }
                            : { backgroundColor: 'var(--color-ink)', color: 'var(--color-aged-paper)' }
                        }
                      >
                        #{String(st.step).padStart(2, '0')}
                      </span>
                      <span className="font-sans font-black truncate">{st.label}</span>
                    </span>
                    <span className="shrink-0 text-[9px] opacity-90">
                      ({Math.round(st.x_mm)},{Math.round(st.y_mm)})·{st.traySlot === 0 ? '0°' : `S${st.traySlot}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default Scara4DofStageDeck;
