import { describe, expect, it } from 'vitest';
import {
  computeFrontTrayDocking,
  computeTransitionDurationMs,
  cubicEaseInOut,
  SAFE_CRUISE_LIFT_DEG,
  SAFE_CRUISE_Z_MM,
  sampleScara4DofTransition,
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
});
