import { describe, expect, it } from 'vitest';
import { SCARA_21_CFG, solveScara21IK } from '../src/core/scaraKinematics';

describe('2.1 并联五连杆 SCARA 运动学与可达性校验', () => {
  it('三环核心点 (±150, 245) / (0, 245) 全部可达且安全', () => {
    for (const ring of SCARA_21_CFG.rings) {
      const ik = solveScara21IK(ring.x, ring.y);
      expect(ik.reachable).toBe(true);
      expect(ik.safe).toBe(true);
      expect(ik.status).toBe('OK');
      expect(ik.minClearanceMm).toBeGreaterThan(0);
      expect(ik.muMinDeg).toBeGreaterThanOrEqual(SCARA_21_CFG.minTransDeg);
    }
  });

  it('不挪车 Ø200 转盘全圆周 36/36 点全可达', () => {
    const { cx, cy, r } = SCARA_21_CFG.turntable;
    let okCount = 0;
    for (let i = 0; i < 36; i++) {
      const ang = (i * 10 * Math.PI) / 180;
      const x = cx + r * Math.cos(ang);
      const y = cy + r * Math.sin(ang);
      const ik = solveScara21IK(x, y);
      if (ik.reachable && ik.safe) okCount += 1;
    }
    expect(okCount).toBe(36);
  });

  it('远超工作半径点与非法坐标被明确拒判', () => {
    const far = solveScara21IK(0, 500);
    expect(far.reachable).toBe(false);
    expect(far.status).toBe('UNREACHABLE');

    const nanPt = solveScara21IK(NaN, 245);
    expect(nanPt.reachable).toBe(false);
  });
});
