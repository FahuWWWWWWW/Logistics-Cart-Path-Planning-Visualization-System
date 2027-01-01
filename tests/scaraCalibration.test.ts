import { describe, expect, it } from 'vitest';
import { solveScara21FK, solveScara21IK } from '../src/core/scaraKinematics';
import {
  analyzeThreeRingErrors,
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
  });
});
