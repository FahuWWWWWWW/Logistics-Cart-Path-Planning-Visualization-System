import {
  BuiltSegmentTrajectory,
  CollisionSampleInfo,
  DynamicObstacle,
  SegmentCollisionReport,
  WorldPoint,
  WorldZone,
} from '../types';
import { CAR_HALF_M, FIELD_SIZE_M, WORLD_ZONES } from './constants';

const COLLISION_TOLERANCE_MM = -1.0; // 允许贴边停靠 0mm（容忍 1mm 浮点误差），小于 -1mm 判定为真实侵入碰擦

/** 计算旋转 300×300mm 方形车体（OBB）的 4 个世界坐标角点 */
export function getCarCorners(cx: number, cy: number, yawRad: number, half = CAR_HALF_M): WorldPoint[] {
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  const local: [number, number][] = [
    [half, half],
    [-half, half],
    [-half, -half],
    [half, -half],
  ];
  return local.map(([lx, ly]) => ({
    x: cx + lx * c - ly * s,
    y: cy + lx * s + ly * c,
  }));
}

/** 投影多边形到单位轴 (ax, ay) */
function projectPoly(pts: WorldPoint[], ax: number, ay: number): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of pts) {
    const v = p.x * ax + p.y * ay;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

/**
 * 计算旋转矩形 OBB 与轴对齐矩形 AABB 之间的有符号分离距离 (m)
 * > 0：分离净空；<= 0：侵入深度（负值）
 */
function signedDistanceObbToAabb(
  obbCorners: WorldPoint[],
  yawRad: number,
  aabb: { xMin: number; xMax: number; yMin: number; yMax: number }
): number {
  const rectCorners: WorldPoint[] = [
    { x: aabb.xMin, y: aabb.yMin },
    { x: aabb.xMax, y: aabb.yMin },
    { x: aabb.xMax, y: aabb.yMax },
    { x: aabb.xMin, y: aabb.yMax },
  ];

  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  // SAT 4 条单位分离轴：世界 X/Y + 车体局部 X/Y
  const axes: [number, number][] = [
    [1, 0],
    [0, 1],
    [c, s],
    [-s, c],
  ];

  let maxSep = -Infinity;
  for (const [ax, ay] of axes) {
    const [minA, maxA] = projectPoly(obbCorners, ax, ay);
    const [minB, maxB] = projectPoly(rectCorners, ax, ay);
    const sep = Math.max(minA - maxB, minB - maxA);
    if (sep > maxSep) maxSep = sep;
  }

  // 若分离（maxSep > 0），再计算精确角点-边欧氏距离近似（用 SAT 最大轴分离作为保守精确下界，若同时在两轴分离则计算欧氏距离）
  if (maxSep <= 0) {
    return maxSep; // 侵入深度（负值）
  }

  // 对分离态计算更精准的欧氏下界（点到 AABB 或点到 OBB 最小距离）
  let minDist = Infinity;
  for (const p of obbCorners) {
    const dx = Math.max(aabb.xMin - p.x, 0, p.x - aabb.xMax);
    const dy = Math.max(aabb.yMin - p.y, 0, p.y - aabb.yMax);
    const d = Math.hypot(dx, dy);
    if (d < minDist) minDist = d;
  }
  return Math.max(maxSep, minDist < Infinity ? Math.min(minDist, maxSep * 1.414) : maxSep);
}

/**
 * 计算旋转矩形 OBB 到圆形障碍物（中心 ox, oy，半径 r）的精确有符号距离 (m)
 */
function signedDistanceObbToCircle(
  cx: number,
  cy: number,
  yawRad: number,
  ox: number,
  oy: number,
  radiusM: number,
  half = CAR_HALF_M
): number {
  const dx = ox - cx;
  const dy = oy - cy;
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  // 变换圆心到车体局部系
  const lx = dx * c + dy * s;
  const ly = -dx * s + dy * c;

  const qx = Math.abs(lx) - half;
  const qy = Math.abs(ly) - half;

  const outsideDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const insideDist = Math.min(Math.max(qx, qy), 0);
  const sdfToRect = outsideDist + insideDist;
  return sdfToRect - radiusM;
}

/** 计算单帧车体位姿 (x, y, yawRad) 的最小安全净空（单位 mm）及最险阻挡物 */
export function evaluatePoseClearance(
  x: number,
  y: number,
  yawRad: number,
  obstacles: DynamicObstacle[],
  zones: WorldZone[] = WORLD_ZONES
): { clearanceMm: number; blockerName: string } {
  const corners = getCarCorners(x, y, yawRad);

  let minClearM = Infinity;
  let blockerName = '场地边界';

  // 1. 场地四壁净空检查 [0, 2.40] × [0, 2.40]
  for (const pt of corners) {
    const dLeft = pt.x;
    const dRight = FIELD_SIZE_M - pt.x;
    const dBottom = pt.y;
    const dTop = FIELD_SIZE_M - pt.y;
    const dWall = Math.min(dLeft, dRight, dBottom, dTop);
    if (dWall < minClearM) {
      minClearM = dWall;
      blockerName = '场地外墙';
    }
  }

  // 2. 4 个加工台 + 3 个禁入功能区（原料区/粗加工区/暂存区）
  for (const z of zones) {
    if (!z.isObstacle) continue;
    const d = signedDistanceObbToAabb(corners, yawRad, z);
    if (d < minClearM) {
      minClearM = d;
      blockerName = z.label;
    }
  }

  // 3. 动态圆柱障碍物（φ50mm）
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    const r = (obs.diameterM || 0.05) * 0.5;
    const d = signedDistanceObbToCircle(x, y, yawRad, obs.x, obs.y, r);
    if (d < minClearM) {
      minClearM = d;
      blockerName = obs.edgeId ? `走廊障碍 (${obs.edgeId})` : `动态障碍 #${i + 1}`;
    }
  }

  return {
    clearanceMm: Math.round(minClearM * 1000 * 10) / 10,
    blockerName,
  };
}

/** 对整段规划轨迹执行 300×300mm 旋转包络逐点碰撞扫描 */
export function checkSegmentCollision(
  traj: BuiltSegmentTrajectory,
  obstacles: DynamicObstacle[],
  zones: WorldZone[] = WORLD_ZONES
): SegmentCollisionReport {
  if (!traj.valid || traj.samples.length === 0) {
    return {
      segmentId: traj.segmentId,
      isSafe: false,
      minClearanceMm: -999,
      worstSample: null,
      collisionSamples: [],
    };
  }

  let minClearanceMm = Infinity;
  let worstSample: CollisionSampleInfo | null = null;
  const collisionSamples: CollisionSampleInfo[] = [];

  for (let i = 0; i < traj.samples.length; i++) {
    const s = traj.samples[i];
    const res = evaluatePoseClearance(s.x, s.y, s.yawRad, obstacles, zones);
    const info: CollisionSampleInfo = {
      sampleIndex: i,
      x: s.x,
      y: s.y,
      yawRad: s.yawRad,
      clearanceMm: res.clearanceMm,
      blockerName: res.blockerName,
    };

    if (res.clearanceMm < minClearanceMm) {
      minClearanceMm = res.clearanceMm;
      worstSample = info;
    }
    if (res.clearanceMm < COLLISION_TOLERANCE_MM) {
      collisionSamples.push(info);
    }
  }

  // 若包含定点原地转身（如原料区退后 18cm 在 (2.00, 1.18) 或拐角/直道允许点 180° 调头），对原地转身全角域每 5° 扫掠校验
  if (traj.pivot) {
    const piv = traj.pivot;
    const steps = Math.max(12, Math.ceil((Math.abs(piv.deltaYawRad) * 180) / Math.PI / 5));
    for (let k = 0; k <= steps; k++) {
      const ratio = k / steps;
      const yawRad = piv.startYawRad + ratio * piv.deltaYawRad;
      const res = evaluatePoseClearance(piv.x, piv.y, yawRad, obstacles, zones);
      const info: CollisionSampleInfo = {
        sampleIndex: piv.sampleIdx,
        x: piv.x,
        y: piv.y,
        yawRad,
        clearanceMm: res.clearanceMm,
        blockerName: res.blockerName,
      };
      if (res.clearanceMm < minClearanceMm) {
        minClearanceMm = res.clearanceMm;
        worstSample = info;
      }
      if (res.clearanceMm < COLLISION_TOLERANCE_MM) {
        collisionSamples.push(info);
      }
    }
  }

  return {
    segmentId: traj.segmentId,
    isSafe: collisionSamples.length === 0,
    minClearanceMm: Number.isFinite(minClearanceMm) ? minClearanceMm : 0,
    worstSample,
    collisionSamples,
  };
}
