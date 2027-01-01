/**
 * 物流车 2.1 并联五连杆 SCARA 机械臂纯运动学与安全校验核心
 * 严格同源于 firmware/Task/Arm_Scara/scara_5bar.h 与 Tools/scara_sim/scara_visualizer.html
 * 坐标系：原点 O 为左右主动轴连线中点，+X 指向右方 (mm)，+Y 指向前方作业侧 (mm)
 */

export const SCARA_21_CFG = {
  l0: 200.0,         // 双主动轴中心距 (mm)
  l1: 145.0,         // 主动大臂轴心距 (mm)
  l2: 255.0,         // 从动小臂轴心距 (mm)
  motorR: 32.5,      // 电机包络半径 (mm)
  tubeR: 10.0,       // 碳管包络半径 (mm)
  elbowR: 21.0,      // 肘座包络半径 (mm)
  eeR: 14.0,         // 末端包络半径 (mm)
  collMargin: 4.0,   // 安全裕量 (mm)
  minTransDeg: 15.0, // 最小允许传动角 (°)
  guardClearMm: 5.0, // 200Hz 防撞软墙最小净空阈值 (mm)
  // 2.1 赛场典型参考几何 (mm)
  foldPoint: { x: 0, y: 89.6 },
  rings: [
    { id: 1, label: '左环 1', x: -150, y: 245 },
    { id: 2, label: '中环 2', x: 0, y: 245 },
    { id: 3, label: '右环 3', x: 150, y: 245 },
  ],
  turntable: { cx: 0, cy: 278, r: 100 },
  cage: { xMin: -150, xMax: 150, yMin: -175, yMax: 125 },
} as const;

export interface Point2D {
  x: number;
  y: number;
}

export type ScaraIkStatus = 'OK' | 'UNREACHABLE' | 'SINGULAR' | 'COLLISION';

export interface ScaraIkResult {
  status: ScaraIkStatus;
  reachable: boolean;
  safe: boolean;
  baseL: Point2D;
  baseR: Point2D;
  elbowL: Point2D | null;
  elbowR: Point2D | null;
  ee: Point2D;
  thetaLDeg: number;
  thetaRDeg: number;
  muEndDeg: number;
  muMinDeg: number;
  minClearanceMm: number;
  reason: string;
}

const RAD_TO_DEG = 180 / Math.PI;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapPi(a: number): number {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x <= -Math.PI) x += 2 * Math.PI;
  return x;
}

function acuteDeg(d: number): number {
  let a = Math.abs(wrapPi(d));
  if (a > Math.PI * 0.5) a = Math.PI - a;
  return a * RAD_TO_DEG;
}

function ptSegDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const abx = bx - ax;
  const aby = by - ay;
  const len2 = abx * abx + aby * aby;
  if (len2 <= 1e-9) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / len2, 0, 1);
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
}

/**
 * 2.1 并联五连杆 SCARA 逆运动学与安全校验（默认 OO 分支 branch=0：左肘外展、右肘外展）
 */
export function solveScara21IK(xMm: number, yMm: number, branch: 0 | 1 | 2 | 3 = 0): ScaraIkResult {
  const { l0, l1, l2, motorR, tubeR, elbowR: elbowRadius, collMargin, minTransDeg } = SCARA_21_CFG;
  const h = l0 * 0.5;
  const baseL: Point2D = { x: -h, y: 0 };
  const baseR: Point2D = { x: h, y: 0 };
  const ee: Point2D = { x: xMm, y: yMm };

  if (!Number.isFinite(xMm) || !Number.isFinite(yMm)) {
    return {
      status: 'UNREACHABLE',
      reachable: false,
      safe: false,
      baseL,
      baseR,
      elbowL: null,
      elbowR: null,
      ee: { x: 0, y: 0 },
      thetaLDeg: 0,
      thetaRDeg: 0,
      muEndDeg: 0,
      muMinDeg: 0,
      minClearanceMm: -999,
      reason: '目标坐标非有限数字',
    };
  }

  const dxl = xMm + h;
  const dyl = yMm;
  const rl = Math.hypot(dxl, dyl);

  const dxr = xMm - h;
  const dyr = yMm;
  const rr = Math.hypot(dxr, dyr);

  const rMin = Math.abs(l2 - l1);
  const rMax = l1 + l2;
  if (rl < rMin + 1e-5 || rl > rMax - 1e-5 || rr < rMin + 1e-5 || rr > rMax - 1e-5) {
    return {
      status: 'UNREACHABLE',
      reachable: false,
      safe: false,
      baseL,
      baseR,
      elbowL: null,
      elbowR: null,
      ee,
      thetaLDeg: 0,
      thetaRDeg: 0,
      muEndDeg: 0,
      muMinDeg: 0,
      minClearanceMm: -99,
      reason: `超出 2.1 工作半径 (${rMin.toFixed(0)}~${rMax.toFixed(0)}mm)`,
    };
  }

  const al = Math.acos(clamp((l1 * l1 + rl * rl - l2 * l2) / (2 * l1 * rl), -1, 1));
  const ar = Math.acos(clamp((l1 * l1 + rr * rr - l2 * l2) / (2 * l1 * rr), -1, 1));
  const sL = branch === 0 || branch === 1 ? 1 : -1;
  const sR = branch === 1 || branch === 3 ? 1 : -1;

  const thetaL = wrapPi(Math.atan2(dyl, dxl) + sL * al);
  const thetaR = wrapPi(Math.atan2(dyr, dxr) + sR * ar);

  const elbowL: Point2D = { x: -h + l1 * Math.cos(thetaL), y: l1 * Math.sin(thetaL) };
  const elbowR: Point2D = { x: h + l1 * Math.cos(thetaR), y: l1 * Math.sin(thetaR) };

  const psiL = Math.atan2(yMm - elbowL.y, xMm - elbowL.x);
  const psiR = Math.atan2(yMm - elbowR.y, xMm - elbowR.x);

  const muEndDeg = acuteDeg(psiR - psiL);
  const muElbL = acuteDeg(psiL - thetaL);
  const muElbR = acuteDeg(psiR - thetaR);
  const muMinDeg = Math.min(muEndDeg, muElbL, muElbR);

  const dRarmLmot = ptSegDist(baseL.x, baseL.y, baseR.x, baseR.y, elbowR.x, elbowR.y);
  const dRelbLmot = Math.hypot(elbowR.x - baseL.x, elbowR.y - baseL.y);
  const dElbElb = Math.hypot(elbowR.x - elbowL.x, elbowR.y - elbowL.y);
  const dLelbRarm = ptSegDist(elbowL.x, elbowL.y, baseR.x, baseR.y, elbowR.x, elbowR.y);
  const dRelbLarm = ptSegDist(elbowR.x, elbowR.y, baseL.x, baseL.y, elbowL.x, elbowL.y);

  const minClearanceMm = Math.min(
    dRarmLmot - (motorR + tubeR + collMargin),
    dRelbLmot - (motorR + elbowRadius + collMargin),
    dElbElb - (2 * elbowRadius + collMargin),
    dLelbRarm - (elbowRadius + tubeR + collMargin),
    dRelbLarm - (elbowRadius + tubeR + collMargin)
  );

  let status: ScaraIkStatus = 'OK';
  let reason = '可达且安全';
  if (minClearanceMm < 0) {
    status = 'COLLISION';
    reason = `连杆干涉风险 (净空 ${minClearanceMm.toFixed(1)}mm)`;
  } else if (muMinDeg < minTransDeg) {
    status = 'SINGULAR';
    reason = `接近奇异位形 (最小传动角 ${muMinDeg.toFixed(1)}° < ${minTransDeg}°)`;
  }

  return {
    status,
    reachable: true,
    safe: status === 'OK',
    baseL,
    baseR,
    elbowL,
    elbowR,
    ee,
    thetaLDeg: thetaL * RAD_TO_DEG,
    thetaRDeg: thetaR * RAD_TO_DEG,
    muEndDeg,
    muMinDeg,
    minClearanceMm,
    reason,
  };
}

/**
 * 2.1 并联五连杆 SCARA 正运动学（由实测左右主动轴角度求双肘、末端坐标、传动角与最小连杆净空）
 * asmSign = +1 表示末端位于 B_L -> B_R 左侧（+Y 作业侧，默认装配构型）
 */
export function solveScara21FK(
  thetaLDeg: number,
  thetaRDeg: number,
  asmSign: 1 | -1 = 1
): ScaraIkResult {
  const { l0, l1, l2, motorR, tubeR, elbowR: elbowRadius, collMargin, minTransDeg } = SCARA_21_CFG;
  const h = l0 * 0.5;
  const baseL: Point2D = { x: -h, y: 0 };
  const baseR: Point2D = { x: h, y: 0 };

  if (!Number.isFinite(thetaLDeg) || !Number.isFinite(thetaRDeg)) {
    return {
      status: 'UNREACHABLE',
      reachable: false,
      safe: false,
      baseL,
      baseR,
      elbowL: null,
      elbowR: null,
      ee: { x: 0, y: 0 },
      thetaLDeg: 0,
      thetaRDeg: 0,
      muEndDeg: 0,
      muMinDeg: 0,
      minClearanceMm: -999,
      reason: '关节角度非有限数字',
    };
  }

  const thetaL = wrapPi((thetaLDeg * Math.PI) / 180);
  const thetaR = wrapPi((thetaRDeg * Math.PI) / 180);
  const elbowL: Point2D = { x: -h + l1 * Math.cos(thetaL), y: l1 * Math.sin(thetaL) };
  const elbowR: Point2D = { x: h + l1 * Math.cos(thetaR), y: l1 * Math.sin(thetaR) };

  const dx = elbowR.x - elbowL.x;
  const dy = elbowR.y - elbowL.y;
  const d = Math.hypot(dx, dy);

  if (d < 1e-4 || d > 2 * l2 - 1e-4) {
    return {
      status: 'UNREACHABLE',
      reachable: false,
      safe: false,
      baseL,
      baseR,
      elbowL,
      elbowR,
      ee: { x: (elbowL.x + elbowR.x) * 0.5, y: (elbowL.y + elbowR.y) * 0.5 },
      thetaLDeg: thetaL * RAD_TO_DEG,
      thetaRDeg: thetaR * RAD_TO_DEG,
      muEndDeg: 0,
      muMinDeg: 0,
      minClearanceMm: -99,
      reason: '双肘间距超出闭链可解范围',
    };
  }

  const a = d * 0.5;
  const height = Math.sqrt(Math.max(0, l2 * l2 - a * a));
  const mx = (elbowL.x + elbowR.x) * 0.5;
  const my = (elbowL.y + elbowR.y) * 0.5;
  const ux = dx / d;
  const uy = dy / d;
  // (-uy, ux) 为 EL -> ER 逆时针法向 (+Y 作业侧)
  const ee: Point2D = {
    x: mx + asmSign * height * -uy,
    y: my + asmSign * height * ux,
  };

  const psiL = Math.atan2(ee.y - elbowL.y, ee.x - elbowL.x);
  const psiR = Math.atan2(ee.y - elbowR.y, ee.x - elbowR.x);
  const muEndDeg = acuteDeg(psiR - psiL);
  const muElbL = acuteDeg(psiL - thetaL);
  const muElbR = acuteDeg(psiR - thetaR);
  const muMinDeg = Math.min(muEndDeg, muElbL, muElbR);

  const dRarmLmot = ptSegDist(baseL.x, baseL.y, baseR.x, baseR.y, elbowR.x, elbowR.y);
  const dRelbLmot = Math.hypot(elbowR.x - baseL.x, elbowR.y - baseL.y);
  const dElbElb = Math.hypot(elbowR.x - elbowL.x, elbowR.y - elbowL.y);
  const dLelbRarm = ptSegDist(elbowL.x, elbowL.y, baseR.x, baseR.y, elbowR.x, elbowR.y);
  const dRelbLarm = ptSegDist(elbowR.x, elbowR.y, baseL.x, baseL.y, elbowL.x, elbowL.y);

  const minClearanceMm = Math.min(
    dRarmLmot - (motorR + tubeR + collMargin),
    dRelbLmot - (motorR + elbowRadius + collMargin),
    dElbElb - (2 * elbowRadius + collMargin),
    dLelbRarm - (elbowRadius + tubeR + collMargin),
    dRelbLarm - (elbowRadius + tubeR + collMargin)
  );

  let status: ScaraIkStatus = 'OK';
  let reason = '可达且安全';
  if (minClearanceMm < 0) {
    status = 'COLLISION';
    reason = `连杆干涉风险 (净空 ${minClearanceMm.toFixed(1)}mm)`;
  } else if (muMinDeg < minTransDeg) {
    status = 'SINGULAR';
    reason = `接近奇异位形 (最小传动角 ${muMinDeg.toFixed(1)}° < ${minTransDeg}°)`;
  }

  return {
    status,
    reachable: true,
    safe: status === 'OK',
    baseL,
    baseR,
    elbowL,
    elbowR,
    ee,
    thetaLDeg: thetaL * RAD_TO_DEG,
    thetaRDeg: thetaR * RAD_TO_DEG,
    muEndDeg,
    muMinDeg,
    minClearanceMm,
    reason,
  };
}
