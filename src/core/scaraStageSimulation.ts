/**
 * 2.1 并联 SCARA 4DOF 仿真舞台纯逻辑辅助模块
 * 从 Scara4DofStageDeck.tsx 无损抽出，供俯视/正视视图与动作台复用
 */

import { SCARA_21_CFG } from './scaraKinematics';
import { ScaraManifestAction, ScaraManifestWaypoint } from './scaraManifest';
import { ScaraActionStep, ScaraDemoAction } from './scaraActionLibrary';
import {
  gripperToRatio,
  Scara4DofPose,
  ScaraBlockColor,
  ScaraMotionPhase,
  ScaraWorldBlocksState,
} from './scaraMotion';

export const BLOCK_COLOR_STYLE: Record<ScaraBlockColor, { fill: string; stroke: string; tag: string }> = {
  red: { fill: '#e02424', stroke: '#ffd1d1', tag: '红' },
  green: { fill: '#22a06b', stroke: '#d3f9e6', tag: '绿' },
  blue: { fill: '#2563eb', stroke: '#dbeafe', tag: '蓝' },
};

export const PHASE_BADGE: Record<ScaraMotionPhase, { label: string; bg: string; fg: string } | null> = {
  idle: null,
  lift: { label: '▲ 抬升避障', bg: '#d4a843', fg: '#141414' },
  move: { label: '➜ 高空平移', bg: '#f2e8d5', fg: '#141414' },
  descend: { label: '▼ 垂直下压', bg: '#cc0000', fg: '#f2e8d5' },
  dwell: { label: '● 到位作业', bg: '#cc0000', fg: '#ffd166' },
};

export function stepToPose(st: ScaraActionStep): Scara4DofPose {
  return {
    x_mm: st.x_mm,
    y_mm: st.y_mm,
    z_mm: st.z_mm,
    liftServoDeg: st.liftServoDeg,
    trayServoDeg: st.trayServoDeg,
    gripperRatio: gripperToRatio(st.gripper),
  };
}

export function computeWorldBlocksForStep(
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

export function mapManifestActionToDemo(a: ScaraManifestAction): ScaraDemoAction {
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
