import { describe, expect, it } from 'vitest';
import { solveScara21FK, solveScara21IK } from '../src/core/scaraKinematics';
import {
  analyzeThreeRingErrors,
  computeEyeInHandOffset,
  DEFAULT_HANDEYE_SAMPLE_HIGH,
  DEFAULT_HANDEYE_SAMPLE_LOW,
  evalRingScore,
  makeDemoRingErrors,
  solveMultiPointHandEye,
} from '../src/core/scaraCalibration';

describe('scaraCalibration: 三环双模型归因与多点手眼标定', () => {
  it('附件5 单环 1~6 环得分判定准确 (15/10/7/5/3/1/0)', () => {
    expect(evalRingScore(1.0, 1.0).score).toBe(15); // r≈1.41 <= 1.5
    expect(evalRingScore(4.0, 0).score).toBe(10); // 2环边界 4.0mm
    expect(evalRingScore(4.2, 0).score).toBe(7); // 超出 4.0mm 跌入 3环
    expect(evalRingScore(6.0, 0).score).toBe(7);
    expect(evalRingScore(10.0, 0).score).toBe(5);
    expect(evalRingScore(15.0, 0).score).toBe(3);
    expect(evalRingScore(20.0, 0).score).toBe(1);
    expect(evalRingScore(25.0, 0).score).toBe(0);
  });

  it('makeDemoRingErrors 三套示范样本分别准确归因', () => {
    expect(analyzeThreeRingErrors(makeDemoRingErrors('yaw')).verdict.key).toBe('vision_rigid');
    expect(analyzeThreeRingErrors(makeDemoRingErrors('motor')).verdict.key).toBe('motor_zero');
    expect(analyzeThreeRingErrors(makeDemoRingErrors('scale')).verdict.key).toBe('vision_scale');
  });

  it('闭环符号铁证：精确确诊电机零点偏移并还原新 ZOFF', () => {
    const curZoffL = 90.0;
    const curZoffR = 90.0;
    const trueZoffL = 91.8;
    const trueZoffR = 88.5;
    const dL = trueZoffL - curZoffL; // +1.8°
    const dR = trueZoffR - curZoffR; // -1.5°

    const rings = [
      { x: -150, y: 245 },
      { x: 0, y: 245 },
      { x: 150, y: 245 },
    ];
    const ringErrors = rings.map((r) => {
      const ik = solveScara21IK(r.x, r.y, 0);
      const fk = solveScara21FK(ik.thetaLDeg + dL, ik.thetaRDeg + dR, 1);
      return { ex: fk.ee.x - r.x, ey: fk.ee.y - r.y };
    });

    const res = analyzeThreeRingErrors(ringErrors, {
      curZoffLDeg: curZoffL,
      curZoffRDeg: curZoffR,
    });

    expect(res.verdict.key).toBe('motor_zero');
    expect(res.motor.valid).toBe(true);
    expect(res.motor.rms).toBeLessThan(0.05);
    expect(res.suggestedZoffLDeg).toBeCloseTo(trueZoffL, 1);
    expect(res.suggestedZoffRDeg).toBeCloseTo(trueZoffR, 1);
    expect(res.compTotalScore).toBe(45);
    expect(res.allSafe).toBe(true);
  });

  it('刚体平移 + 偏航角 Δθ 误差准确归因至 vision_rigid 并恢复 45 分', () => {
    const tx = 3.0;
    const ty = -2.0;
    const yawRad = (1.5 * Math.PI) / 180;
    const c = Math.cos(yawRad);
    const s = Math.sin(yawRad);
    const rings = [
      { x: -150, y: 0 },
      { x: 0, y: 0 },
      { x: 150, y: 0 },
    ];
    const ringErrors = rings.map((p) => {
      const qx = c * p.x - s * p.y + tx;
      const qy = s * p.x + c * p.y + ty;
      return { ex: qx - p.x, ey: qy - p.y };
    });

    const res = analyzeThreeRingErrors(ringErrors);
    expect(res.verdict.key).toBe('vision_rigid');
    expect(res.rigid.rms).toBeLessThan(0.05);
    expect(res.rigid.tx).toBeCloseTo(tx, 2);
    expect(res.rigid.ty).toBeCloseTo(ty, 2);
    expect(res.rigid.thetaDeg).toBeCloseTo(1.5, 2);
    expect(res.compTotalScore).toBe(45);
  });

  it('多点手眼相似标定精确还原 mm_per_px / 旋转角 / 安装偏置', () => {
    const trueScale = 0.285;
    const trueRotDeg = 1.8;
    const trueOx = 6.5;
    const trueOy = -4.2;
    const rad = (trueRotDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);

    const uvList = [
      [160, 120],
      [480, 120],
      [480, 360],
      [160, 360],
      [320, 240],
    ];
    const points = uvList.map(([u, v], idx) => {
      const lx = u - 320;
      const ly = (v - 240) * -1; // flipY = true
      return {
        id: idx + 1,
        u,
        v,
        x: trueScale * (c * lx - s * ly) + trueOx,
        y: trueScale * (s * lx + c * ly) + trueOy,
      };
    });

    const fit = solveMultiPointHandEye(points, { imageCx: 320, imageCy: 240, flipY: true });
    expect(fit.valid).toBe(true);
    expect(fit.mm_per_px).toBeCloseTo(trueScale, 4);
    expect(fit.cam_rot_deg).toBeCloseTo(trueRotDeg, 2);
    expect(fit.cam_offset_x_mm).toBeCloseTo(trueOx, 2);
    expect(fit.cam_offset_y_mm).toBeCloseTo(trueOy, 2);
    expect(fit.rms).toBeLessThan(0.01);
    expect(fit.homography.valid).toBe(true);
    expect(fit.homography.rms).toBeLessThan(0.05);
    expect(fit.outlierIndices).toHaveLength(0);
    expect(fit.recommendedMode).toBe('similarity');
  });

  it('3×3 单应性透视变换在相机支架倾斜场景下显著优于 4DOF 相似变换', () => {
    // 真实透视投影矩阵（非零 h6/h7 模拟约 4°~6° 支架俯仰/横滚倾斜）
    const Htrue = [0.28, 0.012, -89.6, -0.008, -0.275, 66.0, 0.00028, -0.00022, 1.0];
    const uvList = [
      [120, 100],
      [520, 100],
      [540, 380],
      [100, 380],
      [320, 240],
      [320, 110],
    ];
    const points = uvList.map(([u, v], idx) => {
      const w = Htrue[6] * u + Htrue[7] * v + Htrue[8];
      return {
        id: idx + 1,
        u,
        v,
        x: (Htrue[0] * u + Htrue[1] * v + Htrue[2]) / w,
        y: (Htrue[3] * u + Htrue[4] * v + Htrue[5]) / w,
      };
    });

    const fit = solveMultiPointHandEye(points, { imageCx: 320, imageCy: 240, flipY: true });
    expect(fit.valid).toBe(true);
    expect(fit.homography.valid).toBe(true);
    expect(fit.homography.rms).toBeLessThan(0.05);
    expect(fit.rms).toBeGreaterThan(0.8);
    expect(fit.recommendedMode).toBe('homography');
  });

  it('留一法 LOO 精准检出注入的 35px 离群坏点', () => {
    const scale = 0.28;
    const uvList: Array<[number, number]> = [
      [140, 140],
      [500, 140],
      [500, 340],
      [140, 340],
      [320, 240],
    ];
    const points = uvList.map(([u, v], idx) => ({
      id: idx + 1,
      u: idx === 2 ? u + 35 : u, // 给第 3 个点 (#2 下标) 注入 35px 误检坏点
      v: idx === 2 ? v - 28 : v,
      x: (u - 320) * scale,
      y: -(v - 240) * scale,
    }));

    const fit = solveMultiPointHandEye(points, { imageCx: 320, imageCy: 240, flipY: true });
    expect(fit.valid).toBe(true);
    expect(fit.outlierIndices).toContain(2);
  });

  it('Eye-in-Hand 固定靶心求差方向正确，cam_rot_deg 不反号且不暴冲 +245mm', () => {
    const refTarget = { x: 0, y: 245 };
    const trueScale = 0.3; // mm/px
    const trueOx = 4.0;
    const trueOy = -8.0;
    // 机械臂去 5 个绝对位姿，夹爪相对靶标偏移 dx = refX - eeX, dy = refY - eeY
    const eePoses = [
      { x: -120, y: 245 }, // 靶标在夹爪右侧 (+120)，图像上应位于右侧 u > 320
      { x: 0, y: 245 },
      { x: 120, y: 245 },
      { x: 0, y: 175 },
      { x: 0, y: 320 },
    ];
    const points = eePoses.map((ee, idx) => {
      const { dx, dy } = computeEyeInHandOffset(refTarget, ee);
      // 逆向算出对应图像像素 (flipY=true => y = -(v - cy) * scale + oy)
      const u = (dx - trueOx) / trueScale + 320;
      const v = -(dy - trueOy) / trueScale + 240;
      return { id: idx + 1, u, v, x: dx, y: dy };
    });

    const fit = solveMultiPointHandEye(points, { imageCx: 320, imageCy: 240, flipY: true });
    expect(fit.valid).toBe(true);
    expect(fit.mm_per_px).toBeCloseTo(trueScale, 4);
    expect(Math.abs(fit.cam_rot_deg)).toBeLessThan(0.5);
    expect(fit.cam_offset_x_mm).toBeCloseTo(trueOx, 2);
    expect(fit.cam_offset_y_mm).toBeCloseTo(trueOy, 2);

    const highFit = solveMultiPointHandEye(DEFAULT_HANDEYE_SAMPLE_HIGH, {
      imageCx: 320,
      imageCy: 240,
      flipY: true,
    });
    const lowFit = solveMultiPointHandEye(DEFAULT_HANDEYE_SAMPLE_LOW, {
      imageCx: 320,
      imageCy: 240,
      flipY: true,
    });
    expect(highFit.valid).toBe(true);
    expect(lowFit.valid).toBe(true);
    expect(Math.abs(highFit.cam_offset_y_mm)).toBeLessThan(35);
    expect(Math.abs(lowFit.cam_offset_y_mm)).toBeLessThan(35);
  });
});
