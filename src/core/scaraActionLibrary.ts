/**
 * 2.1 并联 SCARA 分类基础动作库（16 组）与全段运动学安全预检
 * 严格对齐 Tools/scara_sim/scara_visualizer.html (DEFAULT_ACTIONS_21)、
 * firmware/gcLogisticCar_h7/Task/Arm_Scara/scara_actions_gen.h (0..3) 与 270°/-90° 跨分支折展。
 */

import { solveScara21FK, solveScara21IK } from './scaraKinematics';

export type ScaraActionGroup = 'mission' | 'turntable' | 'rings' | 'basic';

export const SCARA_ACTION_GROUP_LABELS: Record<'all' | ScaraActionGroup, string> = {
  all: '全',
  mission: '赛程',
  turntable: '转盘',
  rings: '三环',
  basic: '基础',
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
  source: 'manifest' | 'builtin';
  scene: 'turntable' | 'rings';
  noBlocks?: boolean;
  initialRingL1?: boolean;
  branch: 0 | 1 | 2 | 3;
  estDurationMs: number;
  nativeExec?: ScaraNativeExec;
  steps: ScaraActionStep[];
}

function buildStaggeredFoldActions(): ScaraDemoAction[] {
  const workIk = solveScara21IK(0, 200, 0); // SCARA_BRANCH_OO: wl≈+134.86°(连续-225.14°), wr≈+45.14°
  const fl = -90; // 与固件 +270.0° 物理等价（双大臂垂直平行）
  const fr = -90;
  const foldFk = solveScara21FK(fl, fr, 1);
  const foldY = Number(foldFk.ee.y.toFixed(1)); // 89.6
  const wlCont = workIk.thetaLDeg > 0 ? workIk.thetaLDeg - 360 : workIk.thetaLDeg;
  const wr = workIk.thetaRDeg;
  const midL = 115 - 360; // -245°: 左臂沿 -180° 外侧绕至 +115° 避奇异，右臂保持 fr
  const midFk = solveScara21FK(midL, fr, 1);
  const midX = Number(midFk.ee.x.toFixed(1));
  const midY = Number(midFk.ee.y.toFixed(1));

  return [
    {
      id: '__builtin_unfold_stagger',
      name: 'unfold_stagger_step (2.1 错峰展开)',
      group: 'basic',
      source: 'builtin',
      scene: 'rings',
      noBlocks: true,
      branch: 0,
      estDurationMs: 2400,
      nativeExec: { kind: 'unfold' },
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
      name: 'fold_cage_step (2.1 检具收拢)',
      group: 'basic',
      source: 'builtin',
      scene: 'rings',
      noBlocks: true,
      branch: 3,
      estDurationMs: 2400,
      nativeExec: { kind: 'fold' },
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
];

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
