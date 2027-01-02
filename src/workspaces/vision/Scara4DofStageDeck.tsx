import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Lock, Play, Plus, Square, Trash2, Unlock } from 'lucide-react';
import {
  ConPauseIcon,
  ConPlayIcon,
  ConResetIcon,
} from '../../components/icons/ConstructivismIcons';
import ConSelect from '../../components/ui/ConSelect';
import { SCARA_21_CFG, solveScara21FK, solveScara21IK } from '../../core/scaraKinematics';
import { ScaraManifestAction, ScaraManifestWaypoint } from '../../core/scaraManifest';
import {
  BUILTIN_SCARA_ACTIONS,
  createCustomScaraAction,
  loadCustomScaraActions,
  normalizeCustomSteps,
  saveCustomScaraActions,
  SCARA_ACTION_GROUP_LABELS,
  ScaraActionGroup,
  ScaraActionStep,
  ScaraDemoAction,
  validateActionStepsSafety,
} from '../../core/scaraActionLibrary';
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
import { useAppToast } from '../../contexts/AppToastContext';
import { telemetryStore, useScaraState, useVisionSnapshot } from '../../core/telemetryStore';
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

function stepToPose(st: ScaraActionStep): Scara4DofPose {
  return {
    x_mm: st.x_mm,
    y_mm: st.y_mm,
    z_mm: st.z_mm,
    liftServoDeg: st.liftServoDeg,
    trayServoDeg: st.trayServoDeg,
    gripperRatio: gripperToRatio(st.gripper),
  };
}

function computeWorldBlocksForStep(
  action: ScaraDemoAction | undefined,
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

function mapManifestActionToDemo(a: ScaraManifestAction): ScaraDemoAction {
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
    group: 'onboard',
    source: 'manifest',
    scene: isTurntable ? 'turntable' : 'rings',
    initialRingL1: isStack,
    branch: branchMap[a.branch] ?? 0,
    estDurationMs: a.estDurationMs,
    nativeExec: a.index >= 0 && a.index <= 3 ? { kind: 'run_action', actionId: a.index as 0 | 1 | 2 | 3 } : undefined,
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
  const { pushToast } = useAppToast();

  const [customActions, setCustomActions] = useState<ScaraDemoAction[]>(() => loadCustomScaraActions());
  const updateCustomActions = useCallback(
    (updater: (prev: ScaraDemoAction[]) => ScaraDemoAction[]) => {
      setCustomActions((prev) => {
        const next = updater(prev);
        saveCustomScaraActions(next);
        return next;
      });
    },
    []
  );

  const actions = useMemo<ScaraDemoAction[]>(() => {
    const base =
      scaraManifest && scaraManifest.actions.length > 0
        ? [
            ...scaraManifest.actions.map(mapManifestActionToDemo),
            ...BUILTIN_SCARA_ACTIONS.filter((a) => a.group !== 'onboard'),
          ]
        : BUILTIN_SCARA_ACTIONS;
    return [...base, ...customActions];
  }, [scaraManifest, customActions]);

  const [groupFilter, setGroupFilter] = useState<'all' | ScaraActionGroup>('all');
  const filteredActions = useMemo(
    () => (groupFilter === 'all' ? actions : actions.filter((a) => a.group === groupFilter)),
    [actions, groupFilter]
  );

  const [selectedActionId, setSelectedActionId] = useState<string>(actions[0]?.id ?? '');
  const [stepIdx, setStepIdx] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speedScale, setSpeedScale] = useState<0.5 | 1 | 2>(1);
  const [overrideTarget, setOverrideTarget] = useState<ScaraExternalTarget | null>(null);
  const [pickMode, setPickMode] = useState<boolean>(false);
  const [pickedMarker, setPickedMarker] = useState<{ x: number; y: number; safe: boolean } | null>(null);
  const [singleStepUnlocked, setSingleStepUnlocked] = useState<boolean>(false);
  const [realRunState, setRealRunState] = useState<{ running: boolean; stepIdx: number }>({
    running: false,
    stepIdx: -1,
  });
  const realRunAbortRef = useRef<boolean>(false);

  // 实机 SCARA_STATE 实时跟随开关（连线并收到首个在线状态时自动切入，点选演练/步进/仿真工位时自动退回仿真态）
  const { serial } = useComm();
  const liveScara = useScaraState();
  const visionSnap = useVisionSnapshot();
  const hasLiveScara = Boolean(serial.isConnected && liveScara);
  const canRealExec = serial.isConnected && !serial.isRcOverride;
  const [liveFollow, setLiveFollow] = useState<boolean>(false);
  const autoEnteredLiveRef = useRef<boolean>(false);

  // 卸载时自动中止序列运行
  useEffect(() => {
    return () => {
      realRunAbortRef.current = true;
    };
  }, []);

  // 断线或遥控接管时自动上锁单步直发防误触
  useEffect(() => {
    if (!canRealExec) setSingleStepUnlocked(false);
  }, [canRealExec]);

  // 切换分类快筛时自动切到当前分类首项
  useEffect(() => {
    if (filteredActions.length > 0 && !filteredActions.some((a) => a.id === selectedActionId)) {
      setSelectedActionId(filteredActions[0].id);
      setStepIdx(0);
      setPlaying(false);
      setOverrideTarget(null);
    }
  }, [filteredActions, selectedActionId]);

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

  const activeAction =
    filteredActions.find((a) => a.id === selectedActionId) ??
    actions.find((a) => a.id === selectedActionId) ??
    actions[0];
  const safeStepIdx = Math.min(stepIdx, Math.max(0, (activeAction?.steps.length ?? 1) - 1));
  const curStep = activeAction?.steps[safeStepIdx] ?? BUILTIN_SCARA_ACTIONS[0].steps[0];

  const stopRealRun = useCallback(
    async (sendStopFrame = true) => {
      realRunAbortRef.current = true;
      setRealRunState({ running: false, stepIdx: -1 });
      if (sendStopFrame && serial.isConnected) {
        await serial.sendScaraCtrl({ action: 'stop' });
      }
    },
    [serial.isConnected, serial.sendScaraCtrl]
  );

  const handleRunActionReal = useCallback(async () => {
    if (!activeAction) return;
    if (realRunState.running) {
      await stopRealRun(true);
      pushToast('已中止实机序列并发送停轨指令', 'warning');
      return;
    }
    if (!canRealExec) {
      pushToast(serial.isRcOverride ? '航模遥控接管中，已禁止实机运行' : '请先连接 H7（或启动虚拟车）', 'warning');
      return;
    }
    const safety = validateActionStepsSafety(activeAction);
    if (!safety.ok) {
      const b0 = safety.badSteps[0];
      pushToast(`全段预检拦截：第 ${b0.step} 步(${b0.label}) ${b0.reason}`, 'error');
      return;
    }

    setPlaying(false);
    setOverrideTarget(null);
    setLiveFollow(true);

    if (activeAction.nativeExec) {
      const ne = activeAction.nativeExec;
      const ok =
        ne.kind === 'run_action'
          ? await serial.sendScaraCtrl({ action: 'run_action', actionId: ne.actionId })
          : await serial.sendScaraCtrl({ action: ne.kind });
      if (ok) {
        pushToast(`已触发板载原生指令：${activeAction.name}`, 'success');
      }
      return;
    }

    // 10 组单点基础动作：上位机步进直推实机（XY 平面 + 270° 储物盘联控）
    realRunAbortRef.current = false;
    setRealRunState({ running: true, stepIdx: 0 });
    pushToast(`开始实机序列：${activeAction.name}（${activeAction.steps.length} 步，仅 XY+储物盘）`, 'info');

    let prevTrayDeg: number | null = null;
    let prevX: number | null = null;
    let prevY: number | null = null;

    for (let i = 0; i < activeAction.steps.length; i++) {
      if (realRunAbortRef.current) break;
      const snapBefore = telemetryStore.scaraCell.get();
      if (snapBefore && (snapBefore.faultCode !== 0 || snapBefore.guardHit)) {
        pushToast(`检测到异常 (fault=${snapBefore.faultCode}, guard=${snapBefore.guardHit})，已中止序列`, 'error');
        await stopRealRun(true);
        return;
      }
      if (!serial.isConnected || serial.isRcOverride) {
        pushToast('连接断开或进入遥控接管，序列已自动中止', 'warning');
        await stopRealRun(false);
        return;
      }

      const st = activeAction.steps[i];
      setRealRunState({ running: true, stepIdx: i });
      setStepIdx(i);

      if (prevTrayDeg === null || Math.abs(st.trayServoDeg - prevTrayDeg) > 1) {
        const okTray = await serial.sendScaraCtrl({ action: 'tray', slot: st.traySlot, moveMs: 220 });
        if (!okTray || realRunAbortRef.current) break;
        prevTrayDeg = st.trayServoDeg;
      }

      if (prevX === null || prevY === null || Math.hypot(st.x_mm - prevX, st.y_mm - prevY) > 0.5) {
        const okXy = await serial.sendScaraCtrl({ action: 'xy', xMm: st.x_mm, yMm: st.y_mm, durS: 0 });
        if (!okXy || realRunAbortRef.current) break;
        prevX = st.x_mm;
        prevY = st.y_mm;
      }

      // 等待 H7 busy 回到 false（最长 4.5s）
      await new Promise((r) => window.setTimeout(r, 180));
      const waitT0 = Date.now();
      while (!realRunAbortRef.current && Date.now() - waitT0 < 4500) {
        const curSnap = telemetryStore.scaraCell.get();
        if (curSnap && (curSnap.faultCode !== 0 || curSnap.guardHit)) {
          pushToast(`运动中触发异常/软墙，已中止并停轨`, 'error');
          await stopRealRun(true);
          return;
        }
        if (!curSnap?.busy) break;
        await new Promise((r) => window.setTimeout(r, 80));
      }

      const dwellMs = Math.max(150, Math.round((st.dwell_s || 0.15) * 1000));
      await new Promise((r) => window.setTimeout(r, dwellMs));
    }

    if (!realRunAbortRef.current) {
      pushToast(`实机序列完成：${activeAction.name}`, 'success');
    }
    setRealRunState({ running: false, stepIdx: -1 });
  }, [activeAction, canRealExec, realRunState.running, serial, stopRealRun, pushToast]);

  const handleSendSingleStep = useCallback(
    async (st: ScaraActionStep, idx: number) => {
      if (!activeAction || !canRealExec || !singleStepUnlocked) return;
      if (st.jointTarget) {
        const cmd = activeAction.nativeExec?.kind === 'fold' && idx === activeAction.steps.length - 1
          ? 'fold'
          : activeAction.nativeExec?.kind === 'unfold' && idx === activeAction.steps.length - 1
            ? 'unfold'
            : null;
        if (cmd) {
          await serial.sendScaraCtrl({ action: cmd });
          pushToast(`单步直发原生指令：${cmd}`, 'info');
          return;
        }
      }
      const ikCheck = solveScara21IK(st.x_mm, st.y_mm, activeAction.branch);
      if (!ikCheck.safe) {
        pushToast(`单步拦截 #${st.step} (${st.label})：${ikCheck.reason}`, 'error');
        return;
      }
      setLiveFollow(true);
      await serial.sendScaraCtrl({ action: 'tray', slot: st.traySlot, moveMs: 220 });
      const ok = await serial.sendScaraCtrl({ action: 'xy', xMm: st.x_mm, yMm: st.y_mm, durS: 0 });
      if (ok) {
        setStepIdx(idx);
        pushToast(`已单步直发 #${st.step} ${st.label} → (${st.x_mm}, ${st.y_mm})mm · 盘S${st.traySlot}`, 'success');
      }
    },
    [activeAction, canRealExec, singleStepUnlocked, serial, pushToast]
  );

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

  // 视觉目标偏移矢量：仅当视觉在线且锁定有效物理偏差 (phys_x_mm, phys_y_mm) 时叠加在 2D 俯视蓝图
  const visionVector = useMemo(() => {
    const tgt = visionSnap.online ? visionSnap.health?.target : undefined;
    if (
      !tgt?.found ||
      tgt.phys_x_mm === null ||
      tgt.phys_x_mm === undefined ||
      tgt.phys_y_mm === null ||
      tgt.phys_y_mm === undefined
    ) {
      return null;
    }
    const dx = Number(tgt.phys_x_mm);
    const dy = Number(tgt.phys_y_mm);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
    const baseX = displayPose.x_mm;
    const baseY = displayPose.y_mm;
    const tx = baseX + dx;
    const ty = baseY + dy;
    const distMm = Math.hypot(dx, dy);
    const check = solveScara21IK(tx, ty, 0);
    return {
      baseX,
      baseY,
      tx,
      ty,
      dx,
      dy,
      distMm,
      safe: check.safe,
      reason: check.reason,
      inRing1: distMm <= 1.5,
    };
  }, [visionSnap, displayPose.x_mm, displayPose.y_mm]);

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

  const handleCreateCustomAction = useCallback(() => {
    const created = createCustomScaraAction(`决赛自定_${customActions.length + 1}`);
    updateCustomActions((prev) => [...prev, created]);
    setGroupFilter('finals');
    setSelectedActionId(created.id);
    setStepIdx(0);
    setPlaying(false);
    setOverrideTarget(null);
    pushToast(`已创建临场动作组：${created.name}（自动存本地）`, 'success');
  }, [customActions.length, updateCustomActions, pushToast]);

  const handleRenameCustomAction = useCallback(
    (id: string, name: string) => {
      updateCustomActions((prev) => prev.map((a) => (a.id === id ? { ...a, name } : a)));
    },
    [updateCustomActions]
  );

  const handleDeleteCustomAction = useCallback(
    (id: string) => {
      updateCustomActions((prev) => prev.filter((a) => a.id !== id));
      setStepIdx(0);
      setPlaying(false);
      pushToast('已删除自定义动作组', 'info');
    },
    [updateCustomActions, pushToast]
  );

  const handleUpdateCustomStep = useCallback(
    (actionId: string, idx: number, patch: Partial<ScaraActionStep>) => {
      updateCustomActions((prev) =>
        prev.map((a) => {
          if (a.id !== actionId) return a;
          const nextSteps = normalizeCustomSteps(
            a.steps.map((s, i) => (i === idx ? { ...s, ...patch } : s))
          );
          return {
            ...a,
            steps: nextSteps,
            estDurationMs: nextSteps.reduce((sum, s) => sum + 450 + Math.round(s.dwell_s * 1000), 0),
          };
        })
      );
    },
    [updateCustomActions]
  );

  const handleAddCustomStep = useCallback(
    (actionId: string, xMm: number, yMm: number) => {
      updateCustomActions((prev) =>
        prev.map((a) => {
          if (a.id !== actionId) return a;
          const nextIdx = a.steps.length + 1;
          const nextSteps = normalizeCustomSteps([
            ...a.steps,
            {
              step: nextIdx,
              x_mm: xMm,
              y_mm: yMm,
              z_mm: 90,
              dwell_s: 0.25,
              gripper: 'NONE',
              traySlot: 0,
              trayServoDeg: 0,
              liftServoDeg: 15,
              label: `自定点${nextIdx}`,
            },
          ]);
          return {
            ...a,
            steps: nextSteps,
            estDurationMs: nextSteps.reduce((sum, s) => sum + 450 + Math.round(s.dwell_s * 1000), 0),
          };
        })
      );
    },
    [updateCustomActions]
  );

  const handleDeleteCustomStep = useCallback(
    (actionId: string, idx: number) => {
      updateCustomActions((prev) =>
        prev.map((a) => {
          if (a.id !== actionId || a.steps.length <= 1) return a;
          const nextSteps = normalizeCustomSteps(a.steps.filter((_, i) => i !== idx));
          return {
            ...a,
            steps: nextSteps,
            estDurationMs: nextSteps.reduce((sum, s) => sum + 450 + Math.round(s.dwell_s * 1000), 0),
          };
        })
      );
      setStepIdx((prev) => Math.max(0, prev - (prev >= idx ? 1 : 0)));
    },
    [updateCustomActions]
  );

  return (
    <section
      className="h-full min-h-0 flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: 'var(--bg-surface)' }}
    >
      {/* 顶部构成主义墨黑红边控制条（仅保留纯视图层开关与实时摘要） */}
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
            2.1 并联 SCARA 俯视 + 储物盘 + Z 升降
          </span>
          <span
            className="hidden xl:inline-block font-mono-num text-[10px] px-1.5 py-px border shrink-0 whitespace-nowrap"
            style={{
              borderColor: 'var(--color-gold)',
              color: 'var(--color-gold)',
            }}
          >
            EE ({Math.round(displayPose.x_mm)},{Math.round(displayPose.y_mm)},{Math.round(displayPose.z_mm)}) ·{' '}
            {ik.reachable ? `${ik.thetaLDeg.toFixed(0)}°/${ik.thetaRDeg.toFixed(0)}°` : '--'}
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
        </div>
      </div>

      {/* 主体上下黄金双层（上层 54% 观测层 | 下层 46% 作业层：左下动作台 + 右下示波器贴近右侧 PID） */}
      <div className="flex-1 min-h-0 p-2 flex flex-col gap-2 overflow-hidden">
        {/* 上层 54%：左上(俯视五连杆 + 紧贴 w-[68px] 紧凑 Z 尺) | 右上(常驻 XZ 正视实高视图) */}
        <div className="flex-[54] min-h-0 grid grid-cols-12 gap-2 overflow-hidden">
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

            {/* 视觉目标偏移矢量叠加层（EE → EE + (dx, dy)，纯几何绘制无拉伸文字） */}
            {visionVector && (() => {
              const x1 = sx(visionVector.baseX);
              const y1 = sy(visionVector.baseY);
              const x2 = sx(visionVector.tx);
              const y2 = sy(visionVector.ty);
              const pdx = x2 - x1;
              const pdy = y2 - y1;
              const plen = Math.hypot(pdx, pdy);
              const vColor = visionVector.safe ? '#4ade80' : '#ff4d4f';
              let arrowPts = '';
              if (plen >= 4) {
                const ux = pdx / plen;
                const uy = pdy / plen;
                const headLen = Math.min(7, plen * 0.45);
                const headHalfW = 3.2;
                const bx = x2 - ux * headLen;
                const by = y2 - uy * headLen;
                const px = -uy * headHalfW;
                const py = ux * headHalfW;
                arrowPts = `${x2.toFixed(1)},${y2.toFixed(1)} ${(bx + px).toFixed(1)},${(by + py).toFixed(1)} ${(bx - px).toFixed(1)},${(by - py).toFixed(1)}`;
              }
              return (
                <g className="pointer-events-none">
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={vColor}
                    strokeWidth={1.8}
                    strokeDasharray="4 2"
                  />
                  {arrowPts && <polygon points={arrowPts} fill={vColor} />}
                  <circle
                    cx={x2}
                    cy={y2}
                    r={7.5}
                    fill="none"
                    stroke={vColor}
                    strokeWidth={1.4}
                    strokeDasharray="2 2"
                  />
                  <line x1={x2 - 4.5} y1={y2} x2={x2 + 4.5} y2={y2} stroke={vColor} strokeWidth={1.2} />
                  <line x1={x2} y1={y2 - 4.5} x2={x2} y2={y2 + 4.5} stroke={vColor} strokeWidth={1.2} />
                  <circle cx={x2} cy={y2} r={2} fill={vColor} />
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
          {/* 视觉目标偏移实时 HTML 角标（锐利不拉伸） */}
          {visionVector && (
            <div
              className="pointer-events-none absolute top-7 left-1.5 px-1.5 py-0.5 text-[9px] font-mono-num font-black tabular-nums"
              style={{
                backgroundColor: visionVector.safe ? 'rgba(20,20,20,0.92)' : '#cc0000',
                color: visionVector.safe ? (visionVector.inRing1 ? '#4ade80' : '#ffd166') : '#f2e8d5',
                border: `1.5px solid ${visionVector.safe ? (visionVector.inRing1 ? '#22a06b' : '#d4a843') : '#f2e8d5'}`,
              }}
            >
              视觉 Δ({visionVector.dx >= 0 ? '+' : ''}{visionVector.dx.toFixed(1)},
              {visionVector.dy >= 0 ? '+' : ''}{visionVector.dy.toFixed(1)})mm · r={visionVector.distMm.toFixed(1)}mm ·{' '}
              {visionVector.safe ? 'IK安全' : '超限'}
            </div>
          )}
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

        {/* 下层 46%：左下 7/12 统一「动作编排与执行台」 | 右下 5/12 双轴 PID 实时示波器（贴近右侧调参） */}
        <div className="flex-[46] min-h-0 grid grid-cols-12 gap-2 overflow-hidden">
          <div
            className="col-span-7 min-h-0 flex flex-col border-[3px] overflow-hidden"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              boxShadow: '3px 3px 0 var(--border-strong)',
            }}
          >
            {/* 动作台内聚顶栏 第 1 行：分类快筛 6 键 + 新建自定义 */}
            <div
              className="px-1.5 py-1 border-b-2 flex items-center gap-1.5 shrink-0"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
            >
              <span
                className="px-1.5 py-0.5 text-[9px] font-black tracking-wide shrink-0"
                style={{ backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)' }}
              >
                动作台
              </span>
              <div className="wb-segmented !shadow-none !border flex-1 min-w-0">
                {(['all', 'onboard', 'safety', 'single', 'calib', 'finals'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGroupFilter(g)}
                    className={`wb-seg-btn !py-0.5 !px-1 text-[9px] flex-1 whitespace-nowrap ${groupFilter === g ? 'active' : ''}`}
                  >
                    {SCARA_ACTION_GROUP_LABELS[g]}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleCreateCustomAction}
                className="wb-btn wb-btn-cyan !py-0.5 !px-1.5 text-[9px] shrink-0"
                title="决赛临场新建自定义动作组（可增删改 XY / 储物盘槽 / 停顿，自动存 localStorage）"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>自定</span>
              </button>
            </div>

            {/* 动作台内聚顶栏 第 2 行：全中文下拉 + 实机运行 + 演练/倍速/步进 + 单步锁 + 步数 */}
            <div
              className="px-1.5 py-1 border-b-2 flex items-center gap-1 shrink-0"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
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
                className="flex-1 min-w-[155px] font-sans"
                ariaLabel="选择SCARA动作组"
                options={filteredActions.map((a, i) => ({
                  value: a.id,
                  badge: a.group === 'onboard' ? `A${i}` : String(i + 1),
                  label: a.name,
                  meta: `${a.steps.length}步`,
                }))}
              />
              <button
                type="button"
                disabled={!realRunState.running && !canRealExec}
                onClick={() => void handleRunActionReal()}
                className={`wb-btn !py-0.5 !px-2 text-[9.5px] font-black shrink-0 ${
                  realRunState.running ? 'wb-btn-primary' : canRealExec ? 'wb-btn-primary' : ''
                }`}
                title={
                  realRunState.running
                    ? '立即中止当前实机序列并发送停轨指令'
                    : activeAction?.nativeExec
                      ? `下发板载原生指令 (${activeAction.nativeExec.kind})`
                      : '全段预检后按步顺序向 H7 下发 XY + 270°储物盘联控'
                }
              >
                {realRunState.running ? <Square className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
                <span>{realRunState.running ? '中止' : '实机运行'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOverrideTarget(null);
                  setLiveFollow(false);
                  setPlaying((p) => !p);
                }}
                className={`wb-btn !py-0.5 !px-1.5 text-[9.5px] shrink-0 ${playing ? 'wb-btn-primary' : 'wb-btn-cyan'}`}
                title="播放/暂停 4DOF 动作组步进演练"
              >
                {playing ? <ConPauseIcon className="w-2.5 h-2.5" /> : <ConPlayIcon className="w-2.5 h-2.5" />}
                <span>{playing ? '暂停' : '演练'}</span>
              </button>
              <button
                type="button"
                onClick={() => setSpeedScale((s) => (s === 1 ? 0.5 : s === 0.5 ? 2 : 1))}
                className="wb-btn !py-0.5 !px-1 text-[9px] font-mono-num shrink-0"
                title="切换 4DOF 演练倍速 (0.5× / 1× / 2×)"
              >
                {speedScale}×
              </button>
              <div className="con-tool-strip !shadow-none !border-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setOverrideTarget(null);
                    setLiveFollow(false);
                    setPlaying(false);
                    setStepIdx((i) => (i - 1 + (activeAction?.steps.length ?? 1)) % (activeAction?.steps.length ?? 1));
                  }}
                  className="con-tool-cell !h-[22px] !min-w-[20px]"
                  title="上一步"
                >
                  <ChevronLeft className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOverrideTarget(null);
                    setLiveFollow(false);
                    setPlaying(false);
                    setStepIdx((i) => (i + 1) % (activeAction?.steps.length ?? 1));
                  }}
                  className="con-tool-cell !h-[22px] !min-w-[20px]"
                  title="下一步"
                >
                  <ChevronRight className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOverrideTarget(null);
                    setLiveFollow(false);
                    setPlaying(false);
                    setStepIdx(0);
                  }}
                  className="con-tool-cell !h-[22px] !min-w-[20px]"
                  title="复位到第 1 步"
                >
                  <ConResetIcon className="w-2.5 h-2.5" />
                </button>
              </div>
              <button
                type="button"
                disabled={!canRealExec}
                onClick={() => setSingleStepUnlocked((v) => !v)}
                className={`wb-btn !py-0.5 !px-1.5 text-[9px] shrink-0 ${singleStepUnlocked ? 'wb-btn-primary' : ''}`}
                title={
                  canRealExec
                    ? '安全锁：开启后每步右侧显示「直发」按钮，可逐点控制实机 XY+储物盘'
                    : '连接 H7 且非遥控接管态下可解锁单步直发'
                }
              >
                {singleStepUnlocked ? <Unlock className="w-2.5 h-2.5" /> : <Lock className="w-2.5 h-2.5" />}
                <span>{singleStepUnlocked ? '开' : '锁'}</span>
              </button>
              <span
                className="font-mono-num text-[9.5px] font-black px-1 py-0.5 border shrink-0 whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: overrideTarget ? 'var(--accent-text)' : 'var(--text-primary)',
                }}
              >
                {overrideTarget ? '预览' : `${safeStepIdx + 1}/${activeAction?.steps.length ?? 0}`}
              </span>
            </div>

            {/* 动作组步进序列清单（custom 动作支持内联编辑与 IK 安全校验） */}
            <div className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-1">
              {activeAction?.source === 'custom' && (
                <div
                  className="p-1 border-2 flex items-center gap-1 shrink-0"
                  style={{ backgroundColor: 'var(--color-ink)', borderColor: 'var(--color-gold)' }}
                >
                  <input
                    type="text"
                    value={activeAction.name}
                    onChange={(e) => handleRenameCustomAction(activeAction.id, e.target.value)}
                    className="flex-1 min-w-0 px-1.5 py-0.5 text-[9.5px] font-black border"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      color: 'var(--text-primary)',
                      borderColor: 'var(--border-strong)',
                    }}
                    aria-label="自定义动作组名称"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddCustomStep(activeAction.id, displayPose.x_mm, displayPose.y_mm)}
                    className="wb-btn wb-btn-cyan !py-0.5 !px-1.5 text-[8.5px] shrink-0"
                    title="抓取当前仿真或实机末端 XY 快速新增一步"
                  >
                    +添步(当前XY)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteCustomAction(activeAction.id)}
                    className="wb-btn wb-btn-primary !py-0.5 !px-1 text-[8.5px] shrink-0"
                    title="删除该自定义动作组"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </div>
              )}

              {activeAction?.steps.map((st, idx) => {
                const isAct = !overrideTarget && idx === safeStepIdx;
                const isRealStep = realRunState.running && realRunState.stepIdx === idx;
                const isCustom = activeAction.source === 'custom';
                const stepIk = isCustom ? solveScara21IK(st.x_mm, st.y_mm, activeAction.branch) : null;
                const stepUnsafe = Boolean(stepIk && !stepIk.safe);

                if (isCustom) {
                  return (
                    <div
                      key={`${st.step}-${idx}`}
                      className="p-1 border-2 flex flex-col gap-1 text-[9px] font-mono-num"
                      style={{
                        backgroundColor: isAct ? 'rgba(204,0,0,0.08)' : 'var(--bg-surface)',
                        borderColor: stepUnsafe ? 'var(--color-poster-red)' : isAct ? 'var(--color-poster-red)' : 'var(--border-strong)',
                      }}
                    >
                      <div className="flex items-center gap-1">
                        <button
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
                          className="px-1 py-0.5 text-[8.5px] font-black shrink-0 cursor-pointer"
                          style={{
                            backgroundColor: stepUnsafe ? 'var(--color-poster-red)' : isAct ? 'var(--color-gold)' : 'var(--color-ink)',
                            color: stepUnsafe ? 'var(--color-aged-paper)' : isAct ? 'var(--color-ink)' : 'var(--color-aged-paper)',
                          }}
                          title="点击预览该步姿态"
                        >
                          #{String(st.step).padStart(2, '0')}
                        </button>
                        <input
                          type="text"
                          value={st.label}
                          onChange={(e) => handleUpdateCustomStep(activeAction.id, idx, { label: e.target.value })}
                          className="flex-1 min-w-0 px-1 py-0.5 text-[9px] font-sans font-bold border"
                          style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
                          aria-label={`第${st.step}步名称`}
                        />
                        {singleStepUnlocked && (
                          <button
                            type="button"
                            disabled={!canRealExec || realRunState.running || stepUnsafe}
                            onClick={() => void handleSendSingleStep(st, idx)}
                            className="wb-btn wb-btn-cyan !py-0.5 !px-1 text-[8.5px] shrink-0"
                            title={stepUnsafe ? `不可达：${stepIk?.reason}` : `单步直发 #${st.step}`}
                          >
                            直发
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={activeAction.steps.length <= 1}
                          onClick={() => handleDeleteCustomStep(activeAction.id, idx)}
                          className="wb-btn !py-0.5 !px-1 text-[8.5px] shrink-0"
                          title="删除该步（至少保留 1 步）"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                      <div className="flex items-center gap-1">
                        <label className="flex items-center gap-0.5">
                          <span style={{ color: 'var(--text-muted)' }}>X</span>
                          <input
                            type="number"
                            step={5}
                            value={st.x_mm}
                            onChange={(e) => handleUpdateCustomStep(activeAction.id, idx, { x_mm: Number(e.target.value) })}
                            className="w-[46px] px-1 py-0.5 border text-[9px]"
                            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
                          />
                        </label>
                        <label className="flex items-center gap-0.5">
                          <span style={{ color: 'var(--text-muted)' }}>Y</span>
                          <input
                            type="number"
                            step={5}
                            value={st.y_mm}
                            onChange={(e) => handleUpdateCustomStep(activeAction.id, idx, { y_mm: Number(e.target.value) })}
                            className="w-[46px] px-1 py-0.5 border text-[9px]"
                            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
                          />
                        </label>
                        <select
                          value={st.traySlot}
                          onChange={(e) => handleUpdateCustomStep(activeAction.id, idx, { traySlot: Number(e.target.value) as 0 | 1 | 2 | 3 })}
                          className="px-1 py-0.5 border text-[9px]"
                          style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
                          aria-label={`第${st.step}步储物盘槽位`}
                        >
                          <option value={0}>0°避</option>
                          <option value={1}>S1(90)</option>
                          <option value={2}>S2(180)</option>
                          <option value={3}>S3(270)</option>
                        </select>
                        <label className="flex items-center gap-0.5 ml-auto">
                          <span style={{ color: 'var(--text-muted)' }}>停</span>
                          <input
                            type="number"
                            step={0.1}
                            min={0.05}
                            value={st.dwell_s}
                            onChange={(e) => handleUpdateCustomStep(activeAction.id, idx, { dwell_s: Number(e.target.value) })}
                            className="w-[38px] px-1 py-0.5 border text-[9px]"
                            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
                          />
                        </label>
                      </div>
                      {stepUnsafe && (
                        <div className="text-[8.5px] font-sans font-bold" style={{ color: 'var(--color-poster-red)' }}>
                          ⚠ {stepIk?.reason}
                        </div>
                      )}
                    </div>
                  );
                }

                return (
                  <div
                    key={`${st.step}-${idx}`}
                    className="flex items-stretch gap-1"
                  >
                    <button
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
                      className="flex-1 min-w-0 px-1.5 py-0.5 border-2 flex items-center justify-between gap-1.5 text-[10px] font-mono-num cursor-pointer transition-colors"
                      style={
                        isAct || isRealStep
                          ? {
                              backgroundColor: isRealStep ? '#166534' : 'var(--color-poster-red)',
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
                            isAct || isRealStep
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
                    {singleStepUnlocked && (
                      <button
                        type="button"
                        disabled={!canRealExec || realRunState.running}
                        onClick={() => void handleSendSingleStep(st, idx)}
                        className="wb-btn wb-btn-cyan !py-0.5 !px-1.5 text-[9px] shrink-0"
                        title={`安全校验后单步直发 #${st.step} (${st.x_mm}, ${st.y_mm})mm · 盘S${st.traySlot}`}
                      >
                        直发
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="col-span-5 min-h-0 overflow-hidden">
            <ScaraPidScopeCard />
          </div>
        </div>
      </div>
    </section>
  );
};

export default Scara4DofStageDeck;
