import { describe, expect, it } from 'vitest';
import { SCARA_21_CFG, solveScara21FK, solveScara21IK } from '../src/core/scaraKinematics';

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

  it('solveScara21FK 与 solveScara21IK 在三环及默认 (90°,90°) 位姿下往返一致', () => {
    const center = solveScara21FK(90, 90);
    expect(center.reachable).toBe(true);
    expect(center.ee.x).toBeCloseTo(0, 1);
    expect(center.ee.y).toBeGreaterThan(240);

    for (const ring of SCARA_21_CFG.rings) {
      const ik = solveScara21IK(ring.x, ring.y, 0);
      expect(ik.reachable).toBe(true);
      const fk = solveScara21FK(ik.thetaLDeg, ik.thetaRDeg, 1);
      expect(fk.reachable).toBe(true);
      expect(fk.ee.x).toBeCloseTo(ring.x, 1);
      expect(fk.ee.y).toBeCloseTo(ring.y, 1);
    }
  });

  it('2.1 错峰展开 / 检具框收拢三关键点连续关节角可达无碰撞', () => {
    const work = solveScara21IK(0, 200, 0);
    expect(work.reachable).toBe(true);

    const fl = -90; // 与固件 +270.0° 物理等价，沿 -180° 外侧向 midL=-245° 连续插值
    const fr = -90;
    const wlCont = work.thetaLDeg > 0 ? work.thetaLDeg - 360 : work.thetaLDeg;
    const wr = work.thetaRDeg;
    const midL = 115 - 360;

    // 展开路径：fold -> (midL, fr) -> (wlCont, wr)
    const keys: Array<[number, number]> = [
      [fl, fr],
      [midL, fr],
      [wlCont, wr],
    ];
    for (const [tl, tr] of keys) {
      const fk = solveScara21FK(tl, tr, 1);
      expect(fk.reachable).toBe(true);
      expect(fk.minClearanceMm).toBeGreaterThan(0);
    }

    const foldFk = solveScara21FK(fl, fr, 1);
    expect(foldFk.ee.x).toBeCloseTo(0, 1);
    expect(foldFk.ee.y).toBeCloseTo(89.57, 1);
    expect(foldFk.elbowL!.y - SCARA_21_CFG.elbowR).toBeGreaterThanOrEqual(-175 + 8.9);

    const workFk = solveScara21FK(wlCont, wr, 1);
    expect(workFk.ee.x).toBeCloseTo(0, 1);
    expect(workFk.ee.y).toBeCloseTo(200, 1);

    // 验证两段错峰五次多项式插值全程可达且远离奇异
    for (let seg = 0; seg < 2; seg++) {
      const [aL, aR] = keys[seg];
      const [bL, bR] = keys[seg + 1];
      for (let i = 0; i <= 10; i++) {
        const u = i / 10;
        const s = u * u * u * (10 + u * (-15 + 6 * u));
        const fk = solveScara21FK(aL + (bL - aL) * s, aR + (bR - aR) * s, 1);
        expect(fk.reachable).toBe(true);
      }
    }
  });
});
