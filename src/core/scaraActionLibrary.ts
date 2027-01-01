/**
 * 2.1 并联 SCARA 分类基础动作库（22 组：含 6 组决赛变题动作）+ 临场自定义持久化 + 全段安全预检
 * 严格对齐 Tools/scara_sim/scara_visualizer.html (DEFAULT_ACTIONS_21)、
 * firmware/gcLogisticCar_h7/Task/Arm_Scara/scara_actions_gen.h (0..3) 与 270°/-90° 半错峰折展。
 */

import { solveScara21FK, solveScara21IK } from './scaraKinematics';

export type ScaraActionGroup = 'mission' | 'turntable' | 'rings' | 'basic' | 'finals';

export const SCARA_ACTION_GROUP_LABELS: Record<'all' | ScaraActionGroup, string> = {
  all: '全',
  mission: '赛程',
  turntable: '转盘',
  rings: '三环',
  basic: '基础',
  finals: '决赛',
};

export interface ScaraActionStep {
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
  /** 可选连续关节角目标（用于跨分支 II↔OO 错峰展开/检具框收拢，避免穿电机奇异） */
  jointTarget?: { tlDeg: number; trDeg: number };
}

export type ScaraNativeExec =
  | { kind: 'run_action'; actionId: 0 | 1 | 2 | 3 }
  | { kind: 'fold' }
  | { kind: 'unfold' };

export interface ScaraDemoAction {
  id: string;
  name: string;
  group: ScaraActionGroup;
  source: 'manifest' | 'builtin' | 'custom';
  scene: 'turntable' | 'rings';
  noBlocks?: boolean;
  initialRingL1?: boolean;
  branch: 0 | 1 | 2 | 3;
  estDurationMs: number;
  nativeExec?: ScaraNativeExec;
  steps: ScaraActionStep[];
}

function buildStaggeredFoldActions(): ScaraDemoAction[] {
  const workIk = solveScara21IK(0, 200, 0); // SCARA_BRANCH_OO: wl≈+148.1°(连续-211.9°), wr≈+31.9°
  const fl = -90; // 与固件 +270.0° 物理等价（双大臂垂直平行）
  const fr = -90;
  const foldFk = solveScara21FK(fl, fr, 1);
  const foldY = Number(foldFk.ee.y.toFixed(1)); // 89.6
  const wlCont = workIk.thetaLDeg > 0 ? workIk.thetaLDeg - 360 : workIk.thetaLDeg;
  const wr = workIk.thetaRDeg;

  // 半错峰重叠中继（对应固件 overlap_delay=0.45, w=5.0, a=15.0, 总耗时 ~1.31s, mu_end>=41.4°）
  // 展开：左臂先行至 -211.9°(+148.1°)/右臂延迟45%起步，中继取左 -235°、右 -45°
  const midUnfoldL = -235;
  const midUnfoldR = -45;
  const midUnfoldFk = solveScara21FK(midUnfoldL, midUnfoldR, 1);
  // 收拢：右臂先行至 -90°/左臂延迟45%起步，中继取左 -185°(+175°)、右 -82°
  const midFoldL = -185;
  const midFoldR = -82;
  const midFoldFk = solveScara21FK(midFoldL, midFoldR, 1);

  return [
    {
      id: '__builtin_unfold_stagger',
      name: 'unfold_stagger_step (2.1 半错峰展开)',
      group: 'basic',
      source: 'builtin',
      scene: 'rings',
      noBlocks: true,
      branch: 0,
      estDurationMs: 1310,
      nativeExec: { kind: 'unfold' },
      steps: [
        {
          step: 1,
          x_mm: 0,
          y_mm: foldY,
          z_mm: 90,
          dwell_s: 0.15,
          gripper: 'NONE',
          traySlot: 0,
          trayServoDeg: 0,
          liftServoDeg: 15,
          label: '0°避让+高抬联锁(270/-90)',
          jointTarget: { tlDeg: fl, trDeg: fr },
        },
        {
          step: 2,
          x_mm: Number(midUnfoldFk.ee.x.toFixed(1)),
          y_mm: Number(midUnfoldFk.ee.y.toFixed(1)),
          z_mm: 90,
          dwell_s: 0.1,
          gripper: 'NONE',
          traySlot: 0,
          trayServoDeg: 0,
          liftServoDeg: 15,
          label: '左臂先行·右延45%重叠',
          jointTarget: { tlDeg: midUnfoldL, trDeg: midUnfoldR },
        },
        {
          step: 3,
          x_mm: 0,
          y_mm: 200,
          z_mm: 90,
          dwell_s: 0.2,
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
      name: 'fold_cage_step (2.1 半错峰收拢)',
      group: 'basic',
      source: 'builtin',
      scene: 'rings',
      noBlocks: true,
      branch: 3,
      estDurationMs: 1310,
      nativeExec: { kind: 'fold' },
      steps: [
        {
          step: 1,
          x_mm: 0,
          y_mm: 200,
          z_mm: 90,
          dwell_s: 0.15,
          gripper: 'NONE',
          traySlot: 0,
          trayServoDeg: 0,
          liftServoDeg: 15,
          label: '0°避让+高抬联锁(OO)',
          jointTarget: { tlDeg: wlCont, trDeg: wr },
        },
        {
          step: 2,
          x_mm: Number(midFoldFk.ee.x.toFixed(1)),
          y_mm: Number(midFoldFk.ee.y.toFixed(1)),
          z_mm: 90,
          dwell_s: 0.1,
          gripper: 'NONE',
          traySlot: 0,
          trayServoDeg: 0,
          liftServoDeg: 15,
          label: '右臂先行·左延45%重叠',
          jointTarget: { tlDeg: midFoldL, trDeg: midFoldR },
        },
        {
          step: 3,
          x_mm: 0,
          y_mm: foldY,
          z_mm: 90,
          dwell_s: 0.2,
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

export const STAGGERED_FOLD_ACTIONS: ScaraDemoAction[] = buildStaggeredFoldActions();

/** 全部 16 组分类内置动作库（4 赛程 + 3 转盘 + 6 三环 + 3 基础） */
export const BUILTIN_SCARA_ACTIONS: ScaraDemoAction[] = [
  // ================= [1] 赛程主动作 (4 组，索引严格对齐 H7 k_scara_actions[0..3]) =================
  {
    id: '__builtin_pick_turntable',
    name: 'pick_turntable (板载0)',
    group: 'mission',
    source: 'builtin',
    scene: 'turntable',
    branch: 0,
    estDurationMs: 4650,
    nativeExec: { kind: 'run_action', actionId: 0 },
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '0°避让待命' },
      { step: 2, x_mm: 0, y_mm: 178, z_mm: 30, dwell_s: 0.2, gripper: 'GRAB', traySlot: 0, trayServoDeg: 0, liftServoDeg: 65, label: '无阻挡抓1' },
      { step: 3, x_mm: 0, y_mm: 178, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 15, label: '抬升旋90°' },
      { step: 4, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '存槽S1' },
      { step: 5, x_mm: 86.6, y_mm: 328, z_mm: 30, dwell_s: 0.2, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 65, label: '转盘抓2' },
      { step: 6, x_mm: 86.6, y_mm: 328, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 15, label: '抬升旋180°' },
      { step: 7, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '存槽S2' },
      { step: 8, x_mm: -86.6, y_mm: 328, z_mm: 30, dwell_s: 0.2, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 65, label: '转盘抓3' },
      { step: 9, x_mm: -86.6, y_mm: 328, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 15, label: '抬升旋270°' },
      { step: 10, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '存槽S3' },
      { step: 11, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_place_recover_l1',
    name: 'place_recover_l1 (板载1)',
    group: 'mission',
    source: 'builtin',
    scene: 'rings',
    branch: 0,
    estDurationMs: 6200,
    nativeExec: { kind: 'run_action', actionId: 1 },
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '取槽S1(90°)' },
      { step: 2, x_mm: -150, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 120, label: '放左环' },
      { step: 3, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '取槽S2(180°)' },
      { step: 4, x_mm: 0, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 120, label: '放中环' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '取槽S3(270°)' },
      { step: 6, x_mm: 150, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 120, label: '放右环' },
      { step: 7, x_mm: -150, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 120, label: '回抓左' },
      { step: 8, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '回存S1' },
      { step: 9, x_mm: 0, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 120, label: '回抓中' },
      { step: 10, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '回存S2' },
      { step: 11, x_mm: 150, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'GRAB', traySlot: 3, trayServoDeg: 270, liftServoDeg: 120, label: '回抓右' },
      { step: 12, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '回存S3' },
      { step: 13, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_place_rings',
    name: 'place_ground_l1 (板载2)',
    group: 'mission',
    source: 'builtin',
    scene: 'rings',
    branch: 0,
    estDurationMs: 3650,
    nativeExec: { kind: 'run_action', actionId: 2 },
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '取槽S1(90°)' },
      { step: 2, x_mm: -150, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 120, label: '放左环1' },
      { step: 3, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '取槽S2(180°)' },
      { step: 4, x_mm: 0, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 120, label: '放中环2' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '取槽S3(270°)' },
      { step: 6, x_mm: 150, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 120, label: '放右环3' },
      { step: 7, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '回载台0°避让' },
    ],
  },
  {
    id: '__builtin_stack_l2',
    name: 'place_stack_l2 (板载3)',
    group: 'mission',
    source: 'builtin',
    scene: 'rings',
    initialRingL1: true,
    branch: 0,
    estDurationMs: 3850,
    nativeExec: { kind: 'run_action', actionId: 3 },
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
  // ================= [2] 转盘区单点基础动作 (3 组，走上位机序列直推) =================
  {
    id: '__builtin_tt_pick_p1',
    name: 'tt_pick_p1 (转盘1位)',
    group: 'turntable',
    source: 'builtin',
    scene: 'turntable',
    branch: 0,
    estDurationMs: 2200,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '0°避让' },
      { step: 2, x_mm: 0, y_mm: 178, z_mm: 30, dwell_s: 0.2, gripper: 'GRAB', traySlot: 0, trayServoDeg: 0, liftServoDeg: 65, label: '抓转盘1位' },
      { step: 3, x_mm: 0, y_mm: 178, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 15, label: '抬升旋90°' },
      { step: 4, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '存入S1' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_tt_pick_p2',
    name: 'tt_pick_p2 (转盘2位)',
    group: 'turntable',
    source: 'builtin',
    scene: 'turntable',
    branch: 0,
    estDurationMs: 2400,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '0°避让' },
      { step: 2, x_mm: 86.6, y_mm: 328, z_mm: 30, dwell_s: 0.2, gripper: 'GRAB', traySlot: 0, trayServoDeg: 0, liftServoDeg: 65, label: '抓转盘2位' },
      { step: 3, x_mm: 86.6, y_mm: 328, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 15, label: '抬升旋180°' },
      { step: 4, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '存入S2' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_tt_pick_p3',
    name: 'tt_pick_p3 (转盘3位)',
    group: 'turntable',
    source: 'builtin',
    scene: 'turntable',
    branch: 0,
    estDurationMs: 2400,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '0°避让' },
      { step: 2, x_mm: -86.6, y_mm: 328, z_mm: 30, dwell_s: 0.2, gripper: 'GRAB', traySlot: 0, trayServoDeg: 0, liftServoDeg: 65, label: '抓转盘3位' },
      { step: 3, x_mm: -86.6, y_mm: 328, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 15, label: '抬升旋270°' },
      { step: 4, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '存入S3' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  // ================= [3] 三环区单点基础动作 (6 组，走上位机序列直推) =================
  {
    id: '__builtin_ring_place_l',
    name: 'ring_place_l (放左环)',
    group: 'rings',
    source: 'builtin',
    scene: 'rings',
    branch: 0,
    estDurationMs: 1700,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '取槽S1(90°)' },
      { step: 2, x_mm: -150, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 120, label: '放左环' },
      { step: 3, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_ring_place_m',
    name: 'ring_place_m (放中环)',
    group: 'rings',
    source: 'builtin',
    scene: 'rings',
    branch: 0,
    estDurationMs: 1600,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '取槽S2(180°)' },
      { step: 2, x_mm: 0, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 120, label: '放中环' },
      { step: 3, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_ring_place_r',
    name: 'ring_place_r (放右环)',
    group: 'rings',
    source: 'builtin',
    scene: 'rings',
    branch: 0,
    estDurationMs: 1700,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '取槽S3(270°)' },
      { step: 2, x_mm: 150, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 120, label: '放右环' },
      { step: 3, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_ring_pick_l',
    name: 'ring_pick_l (抓左环)',
    group: 'rings',
    source: 'builtin',
    scene: 'rings',
    branch: 0,
    estDurationMs: 2200,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '0°避让' },
      { step: 2, x_mm: -150, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'GRAB', traySlot: 0, trayServoDeg: 0, liftServoDeg: 120, label: '抓左环' },
      { step: 3, x_mm: -150, y_mm: 245, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 15, label: '抬升旋90°' },
      { step: 4, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '存槽S1' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_ring_pick_m',
    name: 'ring_pick_m (抓中环)',
    group: 'rings',
    source: 'builtin',
    scene: 'rings',
    branch: 0,
    estDurationMs: 2100,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '0°避让' },
      { step: 2, x_mm: 0, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'GRAB', traySlot: 0, trayServoDeg: 0, liftServoDeg: 120, label: '抓中环' },
      { step: 3, x_mm: 0, y_mm: 245, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 15, label: '抬升旋180°' },
      { step: 4, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '存槽S2' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_ring_pick_r',
    name: 'ring_pick_r (抓右环)',
    group: 'rings',
    source: 'builtin',
    scene: 'rings',
    branch: 0,
    estDurationMs: 2200,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '0°避让' },
      { step: 2, x_mm: 150, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'GRAB', traySlot: 0, trayServoDeg: 0, liftServoDeg: 120, label: '抓右环' },
      { step: 3, x_mm: 150, y_mm: 245, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 15, label: '抬升旋270°' },
      { step: 4, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '存槽S3' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  // ================= [4] 基础与安全动作 (3 组：单点闭环 + 真跨分支展开/收拢) =================
  {
    id: '__builtin_single_pick_place',
    name: 'basic_single_pick_place (单点闭环)',
    group: 'basic',
    source: 'builtin',
    scene: 'rings',
    branch: 0,
    estDurationMs: 3100,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '0°避让待命' },
      { step: 2, x_mm: 0, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'GRAB', traySlot: 0, trayServoDeg: 0, liftServoDeg: 120, label: '中环抓取' },
      { step: 3, x_mm: 0, y_mm: 245, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 15, label: '抬升旋90°' },
      { step: 4, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '存入S1' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '取出S1' },
      { step: 6, x_mm: 0, y_mm: 245, z_mm: 0, dwell_s: 0.2, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 120, label: '放回中环' },
      { step: 7, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  ...STAGGERED_FOLD_ACTIONS,
  // ================= [5] 决赛变题应对动作组 (6 组：快标巡检 / 巡航退避 / 高台缓压) =================
  {
    id: '__builtin_calib_3ring_tour',
    name: 'calib_3ring_tour (三环标定巡检)',
    group: 'finals',
    source: 'builtin',
    scene: 'rings',
    noBlocks: true,
    branch: 0,
    estDurationMs: 5600,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.2, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '0°避让起点' },
      { step: 2, x_mm: -150, y_mm: 245, z_mm: 90, dwell_s: 1.5, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '悬停左环1(采偏差)' },
      { step: 3, x_mm: 0, y_mm: 245, z_mm: 90, dwell_s: 1.5, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '悬停中环2(采偏差)' },
      { step: 4, x_mm: 150, y_mm: 245, z_mm: 90, dwell_s: 1.5, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '悬停右环3(采偏差)' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.2, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_calib_handeye_5pt',
    name: 'calib_handeye_5pt (5点手眼自动走位)',
    group: 'finals',
    source: 'builtin',
    scene: 'rings',
    noBlocks: true,
    branch: 0,
    estDurationMs: 7400,
    steps: [
      { step: 1, x_mm: 0, y_mm: 175, z_mm: 90, dwell_s: 1.2, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '标定点1 近中(0,175)' },
      { step: 2, x_mm: -120, y_mm: 245, z_mm: 90, dwell_s: 1.2, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '标定点2 左中(-120,245)' },
      { step: 3, x_mm: 0, y_mm: 245, z_mm: 90, dwell_s: 1.2, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '标定点3 正中(0,245)' },
      { step: 4, x_mm: 120, y_mm: 245, z_mm: 90, dwell_s: 1.2, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '标定点4 右中(120,245)' },
      { step: 5, x_mm: 0, y_mm: 320, z_mm: 90, dwell_s: 1.2, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '标定点5 远中(0,320)' },
      { step: 6, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.2, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_transit_tuck',
    name: 'transit_tuck (OO紧凑巡航态)',
    group: 'finals',
    source: 'builtin',
    scene: 'rings',
    noBlocks: true,
    branch: 0,
    estDurationMs: 400,
    steps: [
      { step: 1, x_mm: 0, y_mm: 200, z_mm: 90, dwell_s: 0.1, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '高抬+盘归0°' },
      { step: 2, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.15, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '收OO巡航位(0,145)' },
    ],
  },
  {
    id: '__builtin_abort_retract_safe',
    name: 'abort_retract_safe (异常安全退避)',
    group: 'finals',
    source: 'builtin',
    scene: 'rings',
    noBlocks: true,
    branch: 0,
    estDurationMs: 950,
    steps: [
      { step: 1, x_mm: 0, y_mm: 245, z_mm: 90, dwell_s: 0.2, gripper: 'RELEASE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '高抬松爪(防带料出区)' },
      { step: 2, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.15, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '退回0°安全待命' },
    ],
  },
  {
    id: '__builtin_place_high_stage',
    name: 'place_high_stage (决赛高台精放)',
    group: 'finals',
    source: 'builtin',
    scene: 'rings',
    branch: 0,
    estDurationMs: 3900,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '取槽S1(90°)' },
      { step: 2, x_mm: -150, y_mm: 245, z_mm: 55, dwell_s: 0.25, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 45, label: '放高台左1' },
      { step: 3, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '取槽S2(180°)' },
      { step: 4, x_mm: 0, y_mm: 245, z_mm: 55, dwell_s: 0.25, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 45, label: '放高台中2' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '取槽S3(270°)' },
      { step: 6, x_mm: 150, y_mm: 245, z_mm: 55, dwell_s: 0.25, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 45, label: '放高台右3' },
      { step: 7, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.15, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_soft_stack_align',
    name: 'soft_stack_align (异形缓压码垛)',
    group: 'finals',
    source: 'builtin',
    scene: 'rings',
    initialRingL1: true,
    branch: 0,
    estDurationMs: 5200,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '取槽S1(90°)' },
      { step: 2, x_mm: -150, y_mm: 245, z_mm: 90, dwell_s: 0.25, gripper: 'NONE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 15, label: '高空对正左环' },
      { step: 3, x_mm: -150, y_mm: 245, z_mm: 72, dwell_s: 0.35, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 85, label: '慢降缓压左L2' },
      { step: 4, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '取槽S2(180°)' },
      { step: 5, x_mm: 0, y_mm: 245, z_mm: 90, dwell_s: 0.25, gripper: 'NONE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 15, label: '高空对正中环' },
      { step: 6, x_mm: 0, y_mm: 245, z_mm: 72, dwell_s: 0.35, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 85, label: '慢降缓压中L2' },
      { step: 7, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '取槽S3(270°)' },
      { step: 8, x_mm: 150, y_mm: 245, z_mm: 90, dwell_s: 0.25, gripper: 'NONE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 15, label: '高空对正右环' },
      { step: 9, x_mm: 150, y_mm: 245, z_mm: 72, dwell_s: 0.35, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 85, label: '慢降缓压右L2' },
      { step: 10, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.15, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
];

const CUSTOM_SCARA_ACTIONS_STORAGE_KEY = 'gc2027_scara_custom_actions_v1';

/** 归一化自定义步骤编号与储物盘角度 */
export function normalizeCustomSteps(steps: ScaraActionStep[]): ScaraActionStep[] {
  return steps.map((st, idx) => {
    const slot = ([0, 1, 2, 3].includes(st.traySlot) ? st.traySlot : 0) as 0 | 1 | 2 | 3;
    return {
      ...st,
      step: idx + 1,
      x_mm: Number.isFinite(st.x_mm) ? Number(st.x_mm.toFixed(1)) : 0,
      y_mm: Number.isFinite(st.y_mm) ? Number(st.y_mm.toFixed(1)) : 145,
      z_mm: Number.isFinite(st.z_mm) ? Number(st.z_mm.toFixed(1)) : 90,
      dwell_s: Number.isFinite(st.dwell_s) ? Math.max(0.05, Number(st.dwell_s.toFixed(2))) : 0.2,
      traySlot: slot,
      trayServoDeg: slot * 90,
    };
  });
}

/** 创建决赛临场自定义动作组（默认带 2 个安全起始步） */
export function createCustomScaraAction(name: string, seedSteps?: ScaraActionStep[]): ScaraDemoAction {
  const safeName = name.trim() || '临场自定义动作';
  const rawSteps: ScaraActionStep[] =
    seedSteps && seedSteps.length > 0
      ? seedSteps
      : [
          {
            step: 1,
            x_mm: 0,
            y_mm: 145,
            z_mm: 90,
            dwell_s: 0.2,
            gripper: 'NONE',
            traySlot: 0,
            trayServoDeg: 0,
            liftServoDeg: 15,
            label: '0°避让起点',
          },
          {
            step: 2,
            x_mm: 0,
            y_mm: 245,
            z_mm: 90,
            dwell_s: 0.3,
            gripper: 'NONE',
            traySlot: 0,
            trayServoDeg: 0,
            liftServoDeg: 15,
            label: '自定义点2',
          },
        ];
  const steps = normalizeCustomSteps(rawSteps);
  return {
    id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: safeName,
    group: 'finals',
    source: 'custom',
    scene: 'rings',
    noBlocks: true,
    branch: 0,
    estDurationMs: steps.reduce((sum, s) => sum + 450 + Math.round(s.dwell_s * 1000), 0),
    steps,
  };
}

/** 从 localStorage 安全读取决赛自定义动作组（兼容 SSR/Node 测试环境） */
export function loadCustomScaraActions(): ScaraDemoAction[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_SCARA_ACTIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((a): a is ScaraDemoAction => Boolean(a && typeof a.id === 'string' && Array.isArray(a.steps) && a.steps.length > 0))
      .map((a) => ({
        ...a,
        group: 'finals' as const,
        source: 'custom' as const,
        steps: normalizeCustomSteps(a.steps),
      }));
  } catch {
    return [];
  }
}

/** 持久化决赛自定义动作组至 localStorage */
export function saveCustomScaraActions(list: ScaraDemoAction[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(CUSTOM_SCARA_ACTIONS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // 忽略配额或隐私模式异常
  }
}

/** 全段运动学安全预检：jointTarget 步走 FK 校验可达与净空，普通步走 IK 安全校验 */
export function validateActionStepsSafety(action: ScaraDemoAction): {
  ok: boolean;
  badSteps: Array<{ step: number; label: string; reason: string }>;
} {
  const badSteps: Array<{ step: number; label: string; reason: string }> = [];
  for (const st of action.steps) {
    if (st.jointTarget) {
      const fk = solveScara21FK(st.jointTarget.tlDeg, st.jointTarget.trDeg, 1);
      if (!fk.reachable || fk.minClearanceMm < 0) {
        badSteps.push({ step: st.step, label: st.label, reason: fk.reason });
      }
    } else {
      const ik = solveScara21IK(st.x_mm, st.y_mm, action.branch);
      if (!ik.safe) {
        badSteps.push({ step: st.step, label: st.label, reason: ik.reason });
      }
    }
  }
  return { ok: badSteps.length === 0, badSteps };
}
