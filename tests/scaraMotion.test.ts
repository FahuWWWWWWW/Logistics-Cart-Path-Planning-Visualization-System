import { describe, expect, it } from 'vitest';
import {
  computeFrontTrayDocking,
  computeTransitionDurationMs,
  cubicEaseInOut,
  evaluateSideProfileClearance,
  liftServoDegToWorldBottomZ,
  SAFE_CRUISE_LIFT_DEG,
  SAFE_CRUISE_Z_MM,
  sampleScara4DofTransition,
  SCARA_STEP_Z,
  Scara4DofPose,
  shortestAngleDeltaDeg,
  shouldUseGateTrajectory,
} from '../src/core/scaraMotion';

describe('scaraMotion: 2.1 并联 SCARA 4DOF 连续插值与门型安全轨迹', () => {
  it('shortestAngleDeltaDeg 按最短圆弧旋转储物盘（270° 归 0° 走 +90° 而非倒转 -270°）', () => {
    expect(shortestAngleDeltaDeg(270, 0)).toBe(90);
    expect(shortestAngleDeltaDeg(0, 270)).toBe(-90);
    expect(shortestAngleDeltaDeg(90, 180)).toBe(90);
    expect(shortestAngleDeltaDeg(180, 90)).toBe(-90);
    expect(shortestAngleDeltaDeg(0, 180)).toBe(180);
  });

  it('低位跨点移动自动启用三段门型安全轨迹：先抬升避障 → 高空平移并旋盘 → 垂直下压', () => {
    const from: Scara4DofPose = {
      x_mm: 0,
      y_mm: 178,
      z_mm: 30,
      liftServoDeg: 65,
      trayServoDeg: 0,
      gripperRatio: 1,
    };
    const to: Scara4DofPose = {
      x_mm: 0,
      y_mm: 145,
      z_mm: 40,
      liftServoDeg: 55,
      trayServoDeg: 90,
      gripperRatio: 0,
    };

    expect(shouldUseGateTrajectory(from, to)).toBe(true);

    // 阶段 1（抬升中）：X/Y 仍在起点不动，Z 已在向上抬升
    const sLift = sampleScara4DofTransition(from, to, 0.12);
    expect(sLift.isGateTrajectory).toBe(true);
    expect(sLift.phase).toBe('lift');
    expect(sLift.pose.x_mm).toBeCloseTo(from.x_mm, 4);
    expect(sLift.pose.y_mm).toBeCloseTo(from.y_mm, 4);
    expect(sLift.pose.z_mm).toBeGreaterThan(from.z_mm);

    // 阶段 2（高空平移中）：Z 锁定安全巡航高度，XY 平滑过半，储物盘同步旋转
    const sMove = sampleScara4DofTransition(from, to, 0.5);
    expect(sMove.phase).toBe('move');
    expect(sMove.pose.z_mm).toBe(SAFE_CRUISE_Z_MM);
    expect(sMove.pose.liftServoDeg).toBe(SAFE_CRUISE_LIFT_DEG);
    expect(sMove.pose.y_mm).toBeCloseTo((from.y_mm + to.y_mm) / 2, 1);
    expect(sMove.pose.trayServoDeg).toBeGreaterThan(20);
    expect(sMove.pose.trayServoDeg).toBeLessThan(90);

    // 阶段 3（垂直下压中）：XY 已到终点，Z 垂直下降，储物盘已完成旋转
    const sDesc = sampleScara4DofTransition(from, to, 0.88);
    expect(sDesc.phase).toBe('descend');
    expect(sDesc.pose.x_mm).toBeCloseTo(to.x_mm, 4);
    expect(sDesc.pose.y_mm).toBeCloseTo(to.y_mm, 4);
    expect(sDesc.pose.trayServoDeg).toBeCloseTo(90, 2);
    expect(sDesc.pose.z_mm).toBeLessThan(SAFE_CRUISE_Z_MM);

    // 终点精确落位
    const sEnd = sampleScara4DofTransition(from, to, 1);
    expect(sEnd.pose.x_mm).toBeCloseTo(to.x_mm, 4);
    expect(sEnd.pose.y_mm).toBeCloseTo(to.y_mm, 4);
    expect(sEnd.pose.z_mm).toBeCloseTo(to.z_mm, 4);
    expect(sEnd.pose.gripperRatio).toBeCloseTo(to.gripperRatio, 4);
  });

  it('原地抬升或高空巡航直移走单段平滑过渡，且倍速正确缩放过渡时长', () => {
    const a: Scara4DofPose = {
      x_mm: 0,
      y_mm: 178,
      z_mm: 30,
      liftServoDeg: 65,
      trayServoDeg: 0,
      gripperRatio: 1,
    };
    const b: Scara4DofPose = {
      x_mm: 0,
      y_mm: 178,
      z_mm: 90,
      liftServoDeg: 15,
      trayServoDeg: 90,
      gripperRatio: 1,
    };

    expect(shouldUseGateTrajectory(a, b)).toBe(false);
    const mid = sampleScara4DofTransition(a, b, 0.5);
    expect(mid.isGateTrajectory).toBe(false);
    expect(mid.phase).toBe('lift');
    expect(mid.pose.z_mm).toBeCloseTo(60, 1);
    expect(mid.pose.trayServoDeg).toBeCloseTo(45, 1);

    const d1 = computeTransitionDurationMs(a, b, 1);
    const d2 = computeTransitionDurationMs(a, b, 2);
    const dHalf = computeTransitionDurationMs(a, b, 0.5);
    expect(d2).toBeLessThan(d1);
    expect(dHalf).toBeGreaterThan(d1);
    expect(cubicEaseInOut(0)).toBe(0);
    expect(cubicEaseInOut(0.5)).toBe(0.5);
    expect(cubicEaseInOut(1)).toBe(1);
  });

  it('computeFrontTrayDocking 精确区分 0° 避让无阻挡与 90°/180°/270° 三托杯正前对接', () => {
    const clear = computeFrontTrayDocking(0);
    expect(clear.dockedSlot).toBe(0);
    expect(clear.frontPresence).toBe(0);

    expect(computeFrontTrayDocking(90).dockedSlot).toBe(1);
    expect(computeFrontTrayDocking(90).frontPresence).toBe(1);

    expect(computeFrontTrayDocking(180).dockedSlot).toBe(2);
    expect(computeFrontTrayDocking(270).dockedSlot).toBe(3);

    // 旋转中途 (60°) 托杯正在靠近正前但尚未完全对接
    const mid = computeFrontTrayDocking(60);
    expect(mid.dockedSlot).toBe(0);
    expect(mid.frontPresence).toBeGreaterThan(0);
    expect(mid.frontPresence).toBeLessThan(1);
  });

  it('STEP 2.1 真实离地标高映射与物块底面净空评估（60/70/80mm 物块、转盘 90mm、托杯 115~154.5mm）', () => {
    // 5 个物理锚点精确对齐 STEP 与 2027 赛题
    expect(liftServoDegToWorldBottomZ(120, 70)).toBe(SCARA_STEP_Z.GROUND);
    expect(liftServoDegToWorldBottomZ(85, 70)).toBe(70);
    expect(liftServoDegToWorldBottomZ(85, 80)).toBe(80);
    expect(liftServoDegToWorldBottomZ(65, 70)).toBe(SCARA_STEP_Z.TURNTABLE_TOP);
    expect(liftServoDegToWorldBottomZ(55, 70)).toBe(SCARA_STEP_Z.DECK_HIGH_TOP);
    expect(liftServoDegToWorldBottomZ(15, 80)).toBe(SCARA_STEP_Z.CRUISE_BOTTOM);

    // 高空巡航 (15°) 叼着 80mm 物块飞越满杯托杯 (115+80=195mm)：应有 +20mm 正净空、无干涉
    const cruiseOverFullCup = evaluateSideProfileClearance({
      pose: { x_mm: 0, y_mm: 145, z_mm: 90, liftServoDeg: 15, trayServoDeg: 90, gripperRatio: 1 },
      phase: 'move',
      blockHeightMm: 80,
      hasCarriedBlock: true,
      frontTrayHasCup: true,
      frontTrayHasBlock: true,
      turntableHasBlockUnderEE: false,
      ringHasL1UnderEE: false,
      sceneKind: 'turntable',
    });
    expect(cruiseOverFullCup.bottomZMm).toBe(215);
    expect(cruiseOverFullCup.obstacleTopZMm).toBe(195);
    expect(cruiseOverFullCup.clearanceMm).toBe(20);
    expect(cruiseOverFullCup.collision).toBe(false);
    expect(cruiseOverFullCup.gripCenterZMm).toBeGreaterThan(cruiseOverFullCup.bottomZMm);

    // 放进空托杯 (55°)：底面落 115mm，夹爪夹在物块腰部 (> 154.5mm 杯口) 无干涉
    const placeInCup = evaluateSideProfileClearance({
      pose: { x_mm: 0, y_mm: 145, z_mm: 40, liftServoDeg: 55, trayServoDeg: 90, gripperRatio: 1 },
      phase: 'descend',
      blockHeightMm: 70,
      hasCarriedBlock: true,
      frontTrayHasCup: true,
      frontTrayHasBlock: false,
      turntableHasBlockUnderEE: false,
      ringHasL1UnderEE: false,
      sceneKind: 'turntable',
    });
    expect(placeInCup.bottomZMm).toBe(115);
    expect(placeInCup.gripCenterZMm).toBeGreaterThan(SCARA_STEP_Z.TRAY_CUP_TOP);
    expect(placeInCup.collision).toBe(false);

    // 低位平移扫过已有 70mm 一层物块的圆环（liftServoDeg=120° → 底面 0mm < 一层顶 70mm）：必须触发碰撞告警
    const smashL1 = evaluateSideProfileClearance({
      pose: { x_mm: 0, y_mm: 245, z_mm: 0, liftServoDeg: 120, trayServoDeg: 0, gripperRatio: 1 },
      phase: 'move',
      blockHeightMm: 70,
      hasCarriedBlock: true,
      frontTrayHasCup: false,
      frontTrayHasBlock: false,
      turntableHasBlockUnderEE: false,
      ringHasL1UnderEE: true,
      sceneKind: 'rings',
    });
    expect(smashL1.collision).toBe(true);
    expect(smashL1.clearanceMm).toBe(-70);

    // 空爪在左环1 刚松爪释放一层物块（dwell/idle，底面 0mm，ringHasL1UnderEE=true）：不得误报 -70mm 干涉
    const justReleasedL1 = evaluateSideProfileClearance({
      pose: { x_mm: -150, y_mm: 245, z_mm: 0, liftServoDeg: 120, trayServoDeg: 90, gripperRatio: 0 },
      phase: 'dwell',
      blockHeightMm: 70,
      hasCarriedBlock: false,
      frontTrayHasCup: true,
      frontTrayHasBlock: false,
      turntableHasBlockUnderEE: false,
      ringHasL1UnderEE: true,
      sceneKind: 'rings',
    });
    expect(justReleasedL1.collision).toBe(false);
    expect(justReleasedL1.obstacleTopZMm).toBe(SCARA_STEP_Z.GROUND);
    expect(justReleasedL1.clearanceMm).toBe(0);

    // 空爪在原地开始低位水平横移且经过已有一层物块的圆环（phase=move）：仍应报扫倒风险
    const emptyMoveSmashL1 = evaluateSideProfileClearance({
      pose: { x_mm: -150, y_mm: 245, z_mm: 0, liftServoDeg: 120, trayServoDeg: 90, gripperRatio: 0 },
      phase: 'move',
      blockHeightMm: 70,
      hasCarriedBlock: false,
      frontTrayHasCup: false,
      frontTrayHasBlock: false,
      turntableHasBlockUnderEE: false,
      ringHasL1UnderEE: true,
      sceneKind: 'rings',
    });
    expect(emptyMoveSmashL1.collision).toBe(true);
    expect(emptyMoveSmashL1.clearanceMm).toBe(-70);
  });
});
