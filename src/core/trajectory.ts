import {
  BuiltSegmentTrajectory,
  DynamicObstacle,
  RouteSegmentConfig,
  TrajectoryPivotInfo,
  TrajectorySample,
  WorldWaypoint,
} from '../types';
import { FIELD_SIZE_M, FW_CFG, WORLD_ZONES } from './constants';
import { clamp, degToRad, dist2d, radToDeg, wrapRad } from './coords';

// 旋转安全禁区严格与下位机 k_arena_obstacles[7] 1:1 一致（原料区旋转禁区仍严守 x>=2.25）
const ROTATION_BARRIER_ZONES = WORLD_ZONES
  .filter((z) => z.isObstacle || z.isRotationBarrier)
  .map((z) => (z.id === 'material' ? { ...z, xMin: 2.25 } : z));
const ARENA_TABLE_ZONES = WORLD_ZONES.slice(0, 4);

function minDistToArenaTables(x: number, y: number): number {
  let minD = 1e9;
  for (let i = 0; i < ARENA_TABLE_ZONES.length; i++) {
    const d = distPointToAabb(x, y, ARENA_TABLE_ZONES[i]);
    if (d < minD) minD = d;
  }
  return minD;
}

/** 点到轴对齐矩形 AABB 的欧氏距离 (m) — 对齐 chassis_path_planner.c:dist_point_to_aabb */
function distPointToAabb(
  x: number,
  y: number,
  b: { xMin: number; xMax: number; yMin: number; yMax: number }
): number {
  let dx = 0;
  if (x < b.xMin) dx = b.xMin - x;
  else if (x > b.xMax) dx = x - b.xMax;

  let dy = 0;
  if (y < b.yMin) dy = b.yMin - y;
  else if (y > b.yMax) dy = y - b.yMax;

  return Math.hypot(dx, dy);
}

/**
 * 1:1 复现固件 chassis_path_planner.c -> ChassisPath_IsSafeRotationPoint()
 * 判定 (xM, yM) 距场地四壁 + 4 加工台 + 3 功能区 (+ 动态圆柱障碍) 最小欧氏净空 >= 218mm
 */
export function isSafeRotationPoint(
  xM: number,
  yM: number,
  obstacles: DynamicObstacle[] = []
): boolean {
  const wallMin = Math.min(xM, FIELD_SIZE_M - xM, yM, FIELD_SIZE_M - yM);
  if (wallMin < FW_CFG.ROT_SAFE_CLEARANCE_M) {
    return false;
  }

  for (let i = 0; i < ROTATION_BARRIER_ZONES.length; i++) {
    if (distPointToAabb(xM, yM, ROTATION_BARRIER_ZONES[i]) < FW_CFG.ROT_SAFE_CLEARANCE_M) {
      return false;
    }
  }

  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    const r = (obs.diameterM || 0.05) * 0.5;
    if (dist2d(xM, yM, obs.x, obs.y) - r < FW_CFG.ROT_SAFE_CLEARANCE_M) {
      return false;
    }
  }

  return true;
}

/**
 * 麦轮逆运动学（世界系速度 -> 车体系速度 -> 四轮理论 RPM）
 * 严格对齐 chassis_motion_cfg.h：L=0.108, W=0.115, R=0.050, K_XX=0.992, K_YY=0.958
 */
export function computeMecanumWheelRpm(
  vxWorld: number,
  vyWorld: number,
  omegaRad: number,
  yawRad: number
): [number, number, number, number] {
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  // 世界系 -> 车体系旋转投影（对齐 chassis_pure_pursuit.c & chassis_actuator.c 左右横移独立标定）
  const vxRaw = vxWorld * c + vyWorld * s;
  const vyRaw = -vxWorld * s + vyWorld * c;
  const kYy = vyRaw >= 0 ? FW_CFG.K_YY_LEFT : FW_CFG.K_YY_RIGHT;
  const vxBody = vxRaw / FW_CFG.K_XX;
  const vyBody = vyRaw / kYy;
  const wz = (omegaRad * FW_CFG.L_PLUS_W_M) / FW_CFG.K_WW;

  const vFL = vxBody - vyBody - wz;
  const vFR = vxBody + vyBody + wz;
  const vRL = vxBody + vyBody - wz;
  const vRR = vxBody - vyBody + wz;

  const factor = 60 / (2 * Math.PI * FW_CFG.WHEEL_RADIUS_M);
  return [
    Math.round(vFL * factor),
    Math.round(vFR * factor),
    Math.round(vRL * factor),
    Math.round(vRR * factor),
  ];
}

/**
 * 1:1 复现 chassis_path_planner.c:38-89 的共线点与重合点抽稀
 */
function simplifyWaypoints(
  input: WorldWaypoint[],
  cap: number = FW_CFG.MAX_INPUT_WPS
): WorldWaypoint[] {
  if (input.length === 0 || cap === 0) return [];
  const out: WorldWaypoint[] = [{ ...input[0] }];

  for (let i = 1; i < input.length; i++) {
    const prev = out[out.length - 1];
    const cur = input[i];
    const d = dist2d(prev.x, prev.y, cur.x, cur.y);
    if (d < 0.005 && i < input.length - 1) {
      continue;
    }

    if (out.length >= 2) {
      const p0 = out[out.length - 2];
      const p1 = out[out.length - 1];
      const p2 = cur;

      const v1x = p1.x - p0.x;
      const v1y = p1.y - p0.y;
      const v2x = p2.x - p1.x;
      const v2y = p2.y - p1.y;
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);

      if (l1 > 1e-4 && l2 > 1e-4) {
        const crossNorm = Math.abs((v1x * v2y - v1y * v2x) / (l1 * l2));
        const dotNorm = (v1x * v2x + v1y * v2y) / (l1 * l2);
        const yawKeepsPt = p1.hasYaw;
        if (crossNorm < 0.01 && dotNorm > 0.99 && !yawKeepsPt) {
          out[out.length - 1] = { ...p2 };
          continue;
        }
      }
    }

    if (out.length < cap) {
      out.push({ ...cur });
    } else {
      out[cap - 1] = { ...cur };
    }
  }
  return out;
}

interface YawKeyframe {
  sampleIdx: number;
  yawRad: number;
}

/** 计算定点原地 C1 S 曲线转身在尾段 (u >= 0.88 && 残余误差 <= 4°) 提前出区的精确进度 u_exit */
function solvePivotBlendExitU(absDeltaYawRad: number): number {
  const absDeg = radToDeg(absDeltaYawRad);
  if (absDeg <= FW_CFG.PIVOT_EARLY_BLEND_ERR_DEG) {
    return FW_CFG.PIVOT_EARLY_BLEND_U;
  }
  // 步进 0.005 精确求取满足 u >= 0.88 且 (1 - (3u^2 - 2u^3)) * absDeg <= 4.0° 的最小 u
  for (let u = FW_CFG.PIVOT_EARLY_BLEND_U; u <= 1.0 + 1e-6; u += 0.005) {
    const cu = Math.min(1, u);
    const smoothU = cu * cu * (3 - 2 * cu);
    if ((1 - smoothU) * absDeg <= FW_CFG.PIVOT_EARLY_BLEND_ERR_DEG) {
      return cu;
    }
  }
  return 1.0;
}

export interface EffectiveKinematics {
  isBoosted: boolean;
  boost: number;
  accelMps2: number;
  decelMps2: number;
  latAccelTangMps2: number;
  latDecelTangMps2: number;
  latAccelMps2: number;
  latVelMps: number;
  yawRateRadps: number;
  narrowPreStopM: number;
}

/** 1:1 对齐固件 chassis_path_planner.c 的直行/横移分档动力学包络（直行 1.25m/s 1.45/1.15；横移锁 0.68m/s 0.95/0.78） */
export function computeEffectiveKinematics(maxVelMps: number): EffectiveKinematics {
  const v = maxVelMps > 0 ? maxVelMps : FW_CFG.DEFAULT_VMAX_MPS;
  let boost = 0;
  if (v > FW_CFG.DEFAULT_VMAX_MPS + 0.05) {
    boost = clamp((v - FW_CFG.DEFAULT_VMAX_MPS) / 0.25, 0, 1.5);
  }
  return {
    isBoosted: boost > 1e-3,
    boost,
    accelMps2: FW_CFG.MAX_ACCEL_MPS2 + boost * 0.20,
    decelMps2: FW_CFG.MAX_DECEL_MPS2 + boost * 0.15,
    latAccelTangMps2: FW_CFG.MAX_LAT_ACCEL_TANG_MPS2 + boost * 0.15,
    latDecelTangMps2: FW_CFG.MAX_LAT_DECEL_TANG_MPS2 + boost * 0.12,
    latAccelMps2: FW_CFG.MAX_LAT_ACCEL_MPS2 + boost * 0.25,
    latVelMps: FW_CFG.MAX_LAT_VEL_MPS + boost * 0.15,
    yawRateRadps: FW_CFG.MAX_YAW_RATE_RADPS + boost * 0.35,
    narrowPreStopM: 0.08,
  };
}

/**
 * 1:1 复现固件 chassis_path_planner.c -> ChassisPath_Build() 与 chassis_pure_pursuit.c 阶段 A0
 * 支持：
 * - 统一旋转允许点：180° 大掉头优先拐角顶点或原料区退后 18cm 首块安全区纯原地 S 曲线转身，避免 E 点二次刹停；
 * - 宽区 90° 边走边转：弧长域 C1 S 曲线并在进入窄道前提前 0.08m 完成航向收口；
 * - 档位自适应动力学包络：<=0.90m/s 黄金抓地档；>0.90m/s 极速自适应放宽。
 */
export function buildSegmentTrajectory(
  segment: RouteSegmentConfig,
  startYawDeg: number,
  obstacles: DynamicObstacle[] = []
): BuiltSegmentTrajectory {
  const startYawRad = wrapRad(degToRad(startYawDeg));
  const goalYawRad = wrapRad(degToRad(segment.goalYawDeg));
  const cornerRadiusM =
    segment.cornerRadiusM > 0 ? segment.cornerRadiusM : FW_CFG.DEFAULT_RADIUS_M;
  const maxVelMps =
    segment.maxVelMps > 0 ? segment.maxVelMps : FW_CFG.DEFAULT_VMAX_MPS;

  const rawWps: WorldWaypoint[] = segment.waypoints.map((pt, idx) => ({
    x: pt.x,
    y: pt.y,
    yawRad: idx === 0 ? startYawRad : idx === segment.waypoints.length - 1 ? goalYawRad : startYawRad,
    hasYaw: idx === 0 || idx === segment.waypoints.length - 1,
  }));

  if (rawWps.length < 2) {
    return {
      segmentId: segment.id,
      samples: [],
      totalLengthM: 0,
      travelTimeS: 0,
      totalTimeS: segment.dwellMs / 1000,
      maxVelocityMps: 0,
      maxCurvature: 0,
      pureRotation: false,
      pivot: null,
      valid: false,
      truncatedWaypoints: false,
    };
  }

  const truncatedWaypoints = rawWps.length > FW_CFG.MAX_INPUT_WPS;
  const clamped = rawWps.slice(0, FW_CFG.MAX_INPUT_WPS);
  const simp = simplifyWaypoints(clamped, FW_CFG.MAX_INPUT_WPS);

  if (simp.length < 2) {
    return {
      segmentId: segment.id,
      samples: [],
      totalLengthM: 0,
      travelTimeS: 0,
      totalTimeS: segment.dwellMs / 1000,
      maxVelocityMps: 0,
      maxCurvature: 0,
      pureRotation: false,
      pivot: null,
      valid: false,
      truncatedWaypoints,
    };
  }

  // 检查原地纯转向任务（总弦长 < 1.5cm）
  let totalChord = 0;
  for (let i = 1; i < simp.length; i++) {
    totalChord += dist2d(simp[i - 1].x, simp[i - 1].y, simp[i].x, simp[i].y);
  }

  if (totalChord < FW_CFG.PURE_ROT_CHORD_M) {
    const goalPt = simp[simp.length - 1];
    const safeRot = isSafeRotationPoint(goalPt.x, goalPt.y, obstacles);
    const signedDyaw = wrapRad(goalYawRad - startYawRad);
    const dyaw = Math.abs(signedDyaw);
    const estRotTime = Math.max((1.5 * dyaw) / FW_CFG.PIVOT_MAX_YAW_RATE_RADPS, FW_CFG.PIVOT_MIN_ROT_TIME_S);
    const steps = Math.max(4, Math.ceil(estRotTime / 0.02));
    const samples: TrajectorySample[] = [];

    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const smoothU = u * u * (3 - 2 * u);
      const dsmoothDu = 6 * u * (1 - u);
      const yaw = wrapRad(startYawRad + smoothU * signedDyaw);
      const omega = u < 1 ? (dsmoothDu / estRotTime) * signedDyaw : 0;
      const isRot = k < steps && dyaw > 1e-4;
      samples.push({
        x: goalPt.x,
        y: goalPt.y,
        yawRad: yaw,
        s: 0,
        t: u * estRotTime,
        vRef: 0,
        curvature: 0,
        vxWorld: 0,
        vyWorld: 0,
        omegaRad: isRot ? omega : 0,
        safeRot,
        isRotating: isRot,
        wheelRpm: isRot ? computeMecanumWheelRpm(0, 0, omega, yaw) : [0, 0, 0, 0],
      });
    }

    return {
      segmentId: segment.id,
      samples,
      totalLengthM: 0,
      travelTimeS: estRotTime,
      totalTimeS: estRotTime + segment.dwellMs / 1000,
      maxVelocityMps: 0,
      maxCurvature: 0,
      pureRotation: true,
      pivot: null,
      valid: true,
      truncatedWaypoints,
    };
  }

  // 生成分段直线 + 拐角二次贝塞尔圆角采样点，并同步标记 safeRot 与显式 hasYaw 关键帧
  interface RawPt {
    x: number;
    y: number;
    s: number;
    safeRot: boolean;
  }
  const pts: RawPt[] = [];
  const kfs: YawKeyframe[] = [];

  const appendSample = (x: number, y: number): boolean => {
    if (pts.length >= FW_CFG.MAX_SAMPLES) return false;
    let s = 0;
    if (pts.length > 0) {
      const prev = pts[pts.length - 1];
      const ds = dist2d(prev.x, prev.y, x, y);
      if (ds < 1e-4) return true;
      s = prev.s + ds;
    }
    pts.push({
      x,
      y,
      s,
      safeRot: isSafeRotationPoint(x, y, obstacles),
    });
    return true;
  };

  const sampleLine = (x0: number, y0: number, x1: number, y1: number) => {
    const len = dist2d(x0, y0, x1, y1);
    if (len < 1e-4) return;
    const steps = Math.max(1, Math.ceil(len / FW_CFG.SAMPLE_STEP_M));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      if (!appendSample(x0 + t * (x1 - x0), y0 + t * (y1 - y0))) break;
    }
  };

  const sampleQuadBezier = (
    ax: number, ay: number,
    px: number, py: number,
    bx: number, by: number
  ) => {
    const approxLen =
      0.5 * (dist2d(ax, ay, px, py) + dist2d(px, py, bx, by) + dist2d(ax, ay, bx, by));
    if (approxLen < 1e-4) return;
    const steps = Math.max(4, Math.ceil(approxLen / FW_CFG.SAMPLE_STEP_M));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const mt = 1 - t;
      const x = mt * mt * ax + 2 * mt * t * px + t * t * bx;
      const y = mt * mt * ay + 2 * mt * t * py + t * t * by;
      if (!appendSample(x, y)) break;
    }
  };

  appendSample(simp[0].x, simp[0].y);
  kfs.push({ sampleIdx: 0, yawRad: wrapRad(startYawRad) });

  let curX = simp[0].x;
  let curY = simp[0].y;

  for (let i = 1; i < simp.length - 1; i++) {
    const px = simp[i].x;
    const py = simp[i].y;
    const nx = simp[i + 1].x;
    const ny = simp[i + 1].y;

    const lIn = dist2d(curX, curY, px, py);
    const lOut = dist2d(px, py, nx, ny);
    if (lIn < 1e-4 || lOut < 1e-4) continue;

    const uxIn = (px - curX) / lIn;
    const uyIn = (py - curY) / lIn;
    const uxOut = (nx - px) / lOut;
    const uyOut = (ny - py) / lOut;
    const bendDot = uxIn * uxOut + uyIn * uyOut;

    let dTrim = cornerRadiusM;
    // 仅在中央 E 窄十字发生真实大转向 (>32°, bendDot < 0.85) 时才收紧圆角至 0.02m，防止微折角抢锚点
    if (bendDot < 0.85 && minDistToArenaTables(px, py) < 0.30 && dTrim > 0.02) {
      dTrim = 0.02;
    }
    if (dTrim > 0.40 * lIn) dTrim = 0.40 * lIn;
    if (dTrim > 0.40 * lOut) dTrim = 0.40 * lOut;

    const ax = px - dTrim * uxIn;
    const ay = py - dTrim * uyIn;
    const bx = px + dTrim * uxOut;
    const by = py + dTrim * uyOut;

    sampleLine(curX, curY, ax, ay);
    const bezStartIdx = pts.length > 0 ? pts.length - 1 : 0;
    sampleQuadBezier(ax, ay, px, py, bx, by);
    const bezEndIdx = pts.length > 0 ? pts.length - 1 : 0;

    if (simp[i].hasYaw && kfs.length < FW_CFG.MAX_INPUT_WPS - 1) {
      const midIdx = Math.floor((bezStartIdx + bezEndIdx) / 2);
      if (midIdx > kfs[kfs.length - 1].sampleIdx) {
        kfs.push({ sampleIdx: midIdx, yawRad: wrapRad(simp[i].yawRad) });
      }
    }

    curX = bx;
    curY = by;
  }

  const goal = simp[simp.length - 1];
  sampleLine(curX, curY, goal.x, goal.y);
  if (pts.length > 0) {
    const last = pts[pts.length - 1];
    if (dist2d(last.x, last.y, goal.x, goal.y) > 1e-3) {
      appendSample(goal.x, goal.y);
    }
  }

  const n = pts.length;
  if (n < 2) {
    return {
      segmentId: segment.id,
      samples: [],
      totalLengthM: 0,
      travelTimeS: 0,
      totalTimeS: segment.dwellMs / 1000,
      maxVelocityMps: 0,
      maxCurvature: 0,
      pureRotation: false,
      pivot: null,
      valid: false,
      truncatedWaypoints,
    };
  }

  kfs.push({ sampleIdx: n - 1, yawRad: wrapRad(goalYawRad) });

  const totalLen = pts[n - 1].s;
  const yawArr = new Float64Array(n);
  const kappaArr = new Float64Array(n);
  const vRefArr = new Float64Array(n);

  let pivotIdx = -1;
  let pivotStartYawRad = 0;
  let pivotDeltaYawRad = 0;

  // ==================== 0. 预先计算全段离散 Menger 曲率（供 180° 原地转身锚定拐角顶点与曲率限速共用） ====================
  for (let i = 0; i < n; i++) {
    let kappa = 0;
    if (i > 0 && i + 1 < n) {
      const x0 = pts[i - 1].x, y0 = pts[i - 1].y;
      const x1 = pts[i].x,     y1 = pts[i].y;
      const x2 = pts[i + 1].x, y2 = pts[i + 1].y;
      const d1 = dist2d(x0, y0, x1, y1);
      const d2 = dist2d(x1, y1, x2, y2);
      const d3 = dist2d(x0, y0, x2, y2);
      const denom = d1 * d2 * d3;
      if (denom > 1e-7) {
        const area2 = Math.abs((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0));
        kappa = (2 * area2) / denom;
      }
    }
    kappaArr[i] = kappa;
  }

  // ==================== 0b. 直行/横移分档动力学包络（1:1 对齐 chassis_path_planner.c） ====================
  const kin = computeEffectiveKinematics(maxVelMps);
  const effAccelFwd = kin.accelMps2;
  const effDecelFwd = kin.decelMps2;
  const effAccelLat = kin.latAccelTangMps2;
  const effDecelLat = kin.latDecelTangMps2;
  const effLat = kin.latAccelMps2;
  const effLatVel = kin.latVelMps;
  const effYawRate = kin.yawRateRadps;

  // ==================== 1. 统一旋转允许点航向规划（1:1 对齐 chassis_path_planner.c） ====================
  yawArr[0] = wrapRad(kfs[0].yawRad);
  for (let segIdx = 0; segIdx + 1 < kfs.length; segIdx++) {
    const idxA = Math.min(kfs[segIdx].sampleIdx, n - 1);
    const idxB = Math.min(kfs[segIdx + 1].sampleIdx, n - 1);
    if (idxB <= idxA) continue;

    const yawA = wrapRad(kfs[segIdx].yawRad);
    const yawB = wrapRad(kfs[segIdx + 1].yawRad);
    const dyaw = wrapRad(yawB - yawA);

    if (Math.abs(dyaw) < 0.0087) {
      for (let i = idxA; i <= idxB; i++) {
        yawArr[i] = yawA;
      }
      continue;
    }

    // 寻找子区间内「单块最长连续安全旋转区」[bestA .. bestB] 与「首块安全旋转区」[firstA .. firstB]
    let bestA = idxA;
    let bestB = idxA;
    let bestLen = 0;
    let firstA = idxA;
    let firstB = idxA;
    let firstLen = 0;
    let firstStarted = false;
    let firstClosed = false;
    let curA = idxA;
    let inRun = false;

    for (let i = idxA; i <= idxB; i++) {
      if (pts[i].safeRot) {
        if (!inRun) {
          curA = i;
          inRun = true;
          if (!firstStarted) {
            firstStarted = true;
            firstA = i;
          }
        }
        const runLen = pts[i].s - pts[curA].s;
        if (firstStarted && !firstClosed) {
          firstB = i;
          firstLen = runLen;
        }
        if (runLen > bestLen) {
          bestLen = runLen;
          bestA = curA;
          bestB = i;
        }
      } else {
        if (inRun && firstStarted && !firstClosed) {
          firstClosed = true;
        }
        inRun = false;
      }
    }

    if (bestLen > 1e-3) {
      // 统一旋转原则（与固件 chassis_path_planner.c 1:1 对齐）：
      // 1) 整个子区间任意安全旋转区内若存在显著拐角 (kappa > 0.5)，优先锚定最大曲率拐角顶点，
      //    将 90° 急拐刹停与 180°/90° 原地转身合二为一（消除 H→E→F 在底墙入口与中央 E 的双刹停）；
      // 2) 纯直道 180° 调头若首块安全区紧邻起点 (<= 0.35m，如原料区退后 14~18cm 到 x=1.99)，优先即刻转身直穿 E 区；
      // 3) 其余直道取最长安全区几何中心；宽区 90° 过弯保持连续边走边转并提前 0.08m 稳角收口
      const needPivot =
        Math.abs(dyaw) >= FW_CFG.PIVOT_FORCE_DYAW_RAD ||
        (Math.abs(dyaw) >= FW_CFG.PIVOT_MIN_DYAW_RAD && bestLen < FW_CFG.PIVOT_WINDOW_MAX_LEN_M);
      if (pivotIdx === -1 && needPivot) {
        let pivot = Math.floor((bestA + bestB) / 2);
        let maxK = 0;
        for (let i = idxA; i <= idxB; i++) {
          if (!pts[i].safeRot) continue;
          if (kappaArr[i] > maxK) {
            maxK = kappaArr[i];
            if (maxK > FW_CFG.PIVOT_CORNER_KAPPA_MIN) {
              pivot = i;
            }
          }
        }
        if (maxK <= FW_CFG.PIVOT_CORNER_KAPPA_MIN && firstStarted && firstLen >= 0.015) {
          const sFirstMid = 0.5 * (pts[firstA].s + pts[firstB].s) - pts[idxA].s;
          if (sFirstMid <= 0.35) {
            pivot = Math.floor((firstA + firstB) / 2);
          }
        }
        pivotIdx = pivot;
        pivotStartYawRad = yawA;
        pivotDeltaYawRad = dyaw;
        for (let i = idxA; i <= idxB; i++) {
          yawArr[i] = i < pivot ? yawA : yawB;
        }
      } else {
        // 宽区中小转角 -> 弧长域 C1 S 曲线 (3r^2 - 2r^3)，安全区后紧接窄道时提前 0.08m 稳角收口
        const rotLen = bestB < idxB && bestLen > 0.25 ? bestLen - 0.08 : bestLen;
        for (let i = idxA; i <= idxB; i++) {
          if (i <= bestA) {
            yawArr[i] = yawA;
          } else if (i >= bestB) {
            yawArr[i] = yawB;
          } else {
            const r = clamp((pts[i].s - pts[bestA].s) / rotLen, 0, 1);
            const smoothR = r * r * (3 - 2 * r);
            yawArr[i] = wrapRad(yawA + smoothR * dyaw);
          }
        }
      }
    } else {
      // 特例：整段均无宽阔安全区，沿途锁死起始朝向，仅终点精对齐
      for (let i = idxA; i < idxB; i++) {
        yawArr[i] = yawA;
      }
      yawArr[idxB] = yawB;
    }
  }

  // ==================== 2. 曲率 + 旋转摩擦圆耦合限速 + 纯横移速度上限（1:1 对齐 chassis_path_planner.c） ====================
  for (let i = 0; i < n; i++) {
    const kappa = kappaArr[i];

    // 定点原地转身点：速度置 0，交由前后向加减速扫描自然生成平滑双梯形速度曲线
    if (i === pivotIdx) {
      vRefArr[i] = 0;
      continue;
    }

    // 旋转角速度耦合限速（跳过定点转身处的航向阶跃边）
    let maxDpsiDs = 0;
    if (i > 0 && i !== pivotIdx && i - 1 !== pivotIdx) {
      const ds = pts[i].s - pts[i - 1].s;
      if (ds > 1e-4) {
        const rate = Math.abs(wrapRad(yawArr[i] - yawArr[i - 1])) / ds;
        if (rate > maxDpsiDs) maxDpsiDs = rate;
      }
    }
    if (i + 1 < n && i !== pivotIdx && i + 1 !== pivotIdx) {
      const ds = pts[i + 1].s - pts[i].s;
      if (ds > 1e-4) {
        const rate = Math.abs(wrapRad(yawArr[i + 1] - yawArr[i])) / ds;
        if (rate > maxDpsiDs) maxDpsiDs = rate;
      }
    }

    let vCap = maxVelMps;
    let aTerm = 0;
    let bTerm = 0;
    if (kappa > 1e-3) {
      const ka = kappa / effLat;
      aTerm = ka * ka;
    }
    if (maxDpsiDs > 1e-3) {
      const rw = maxDpsiDs / effYawRate;
      bTerm = rw * rw;
    }
    if (aTerm > 0 || bTerm > 0) {
      const v2Cap = 2 / (bTerm + Math.sqrt(bTerm * bTerm + 4 * aTerm));
      vCap = Math.sqrt(v2Cap);
    }

    // 车体系纯横移速度上限（直行/倒车不受影响）
    const ia = i > 0 ? i - 1 : i;
    const ib = i + 1 < n ? i + 1 : i;
    const tdx = pts[ib].x - pts[ia].x;
    const tdy = pts[ib].y - pts[ia].y;
    const tLen = Math.hypot(tdx, tdy);
    if (tLen > 1e-4) {
      const tx = tdx / tLen;
      const ty = tdy / tLen;
      const psi = yawArr[i];
      const cLat = Math.abs(-tx * Math.sin(psi) + ty * Math.cos(psi));
      if (cLat > 1e-3) {
        const vLatLim = effLatVel / cLat;
        if (vLatLim < vCap) vCap = vLatLim;
      }
    }

    vRefArr[i] = clamp(vCap, FW_CFG.MIN_V_MPS, maxVelMps);
  }

  const sampleLatRatio = (idx: number): number => {
    const ia = idx > 0 ? idx - 1 : idx;
    const ib = idx + 1 < n ? idx + 1 : idx;
    const tdx = pts[ib].x - pts[ia].x;
    const tdy = pts[ib].y - pts[ia].y;
    const tLen = Math.hypot(tdx, tdy);
    if (tLen <= 1e-4) return 0;
    const psi = yawArr[idx];
    return clamp(Math.abs(-(tdx / tLen) * Math.sin(psi) + (tdy / tLen) * Math.cos(psi)), 0, 1);
  };

  // ==================== 3. 前向加速扫描（直行 1.45 / 横移 0.95 分档插值） ====================
  vRefArr[0] = Math.min(vRefArr[0], FW_CFG.MIN_V_MPS * 1.5);
  for (let i = 1; i < n; i++) {
    const ds = Math.max(0, pts[i].s - pts[i - 1].s);
    const cLat = sampleLatRatio(i);
    const aStep = effAccelFwd + cLat * (effAccelLat - effAccelFwd);
    const vPrev = vRefArr[i - 1];
    const vAcc = Math.sqrt(vPrev * vPrev + 2 * aStep * ds);
    if (vRefArr[i] > vAcc) vRefArr[i] = vAcc;
  }

  // ==================== 4. 后向减速扫描（直行 1.15 / 横移 0.78 分档插值） ====================
  vRefArr[n - 1] = 0;
  for (let i = n - 2; i >= 0; i--) {
    const ds = Math.max(0, pts[i + 1].s - pts[i].s);
    const cLat = sampleLatRatio(i);
    const dStep = effDecelFwd + cLat * (effDecelLat - effDecelFwd);
    const vNext = vRefArr[i + 1];
    const vDec = Math.sqrt(vNext * vNext + 2 * dStep * ds);
    if (vRefArr[i] > vDec) vRefArr[i] = vDec;
  }

  // ==================== 5. 物理时间积分（含分支 A 定点原地转身时长） ====================
  let pivotInfo: TrajectoryPivotInfo | null = null;
  let pivotExtraTimeS = 0;
  if (pivotIdx >= 0 && pivotIdx < n) {
    const absDyaw = Math.abs(pivotDeltaYawRad);
    const nominalRotTimeS = Math.max(
      (1.5 * absDyaw) / FW_CFG.PIVOT_MAX_YAW_RATE_RADPS,
      FW_CFG.PIVOT_MIN_ROT_TIME_S
    );
    const blendExitU = solvePivotBlendExitU(absDyaw);
    const pauseTimeS = FW_CFG.PIVOT_PAUSE_S;
    const effectiveTimeS = pauseTimeS + blendExitU * nominalRotTimeS;
    pivotExtraTimeS = effectiveTimeS;
    pivotInfo = {
      sampleIdx: pivotIdx,
      x: pts[pivotIdx].x,
      y: pts[pivotIdx].y,
      startYawRad: pivotStartYawRad,
      deltaYawRad: pivotDeltaYawRad,
      endYawRad: wrapRad(pivotStartYawRad + pivotDeltaYawRad),
      pauseTimeS,
      nominalRotTimeS,
      blendExitU,
      effectiveTimeS,
      enterTimeS: 0,
      exitTimeS: 0,
    };
  }

  const tArr = new Float64Array(n);
  tArr[0] = 0;
  for (let i = 1; i < n; i++) {
    const ds = Math.max(0, pts[i].s - pts[i - 1].s);
    const vAvg = Math.max(0.5 * (vRefArr[i - 1] + vRefArr[i]), FW_CFG.MIN_V_MPS * 0.5);
    tArr[i] = tArr[i - 1] + ds / vAvg;
    if (pivotInfo && i === pivotIdx) {
      pivotInfo.enterTimeS = tArr[i];
      pivotInfo.exitTimeS = tArr[i] + pivotExtraTimeS;
      // 离开 pivot_idx 后的采样点时间叠加原地转身实际耗时
      tArr[i] = pivotInfo.exitTimeS;
    }
  }

  const samples: TrajectorySample[] = [];
  let maxVel = 0;
  let maxKappa = 0;

  for (let i = 0; i < n; i++) {
    const v = vRefArr[i];
    const kappa = kappaArr[i];
    if (v > maxVel) maxVel = v;
    if (kappa > maxKappa) maxKappa = kappa;

    const prevIdx = Math.max(0, i - 1);
    const nextIdx = Math.min(n - 1, i + 1);
    const tx = pts[nextIdx].x - pts[prevIdx].x;
    const ty = pts[nextIdx].y - pts[prevIdx].y;
    const tLen = Math.hypot(tx, ty);
    const vxWorld = tLen > 1e-6 ? v * (tx / tLen) : 0;
    const vyWorld = tLen > 1e-6 ? v * (ty / tLen) : 0;

    // 跳过定点转身处的航向阶跃边（分支 A 由 Pivot Marker + 原地转身阶段处理，不混入边走边转弧）
    const prevIsPivotStep = i === pivotIdx;
    const nextIsPivotStep = i + 1 === pivotIdx;

    const dYawPrev = i > 0 && !prevIsPivotStep ? wrapRad(yawArr[i] - yawArr[i - 1]) : 0;
    const dYawNext = i + 1 < n && !nextIsPivotStep ? wrapRad(yawArr[i + 1] - yawArr[i]) : 0;
    const hasPrevRot = Math.abs(dYawPrev) > 1e-4;
    const hasNextRot = Math.abs(dYawNext) > 1e-4;
    const isRotating = hasPrevRot || hasNextRot;

    let omegaRad = 0;
    if (isRotating && i < n - 1 && i !== pivotIdx) {
      if (hasPrevRot && hasNextRot) {
        const dt = tArr[i + 1] - tArr[i - 1];
        if (dt > 1e-4) omegaRad = wrapRad(yawArr[i + 1] - yawArr[i - 1]) / dt;
      } else if (hasNextRot) {
        const dt = tArr[i + 1] - tArr[i];
        if (dt > 1e-4) omegaRad = dYawNext / dt;
      } else if (hasPrevRot) {
        const dt = tArr[i] - tArr[i - 1];
        if (dt > 1e-4) omegaRad = dYawPrev / dt;
      }
    }

    samples.push({
      x: pts[i].x,
      y: pts[i].y,
      yawRad: yawArr[i],
      s: pts[i].s,
      t: tArr[i],
      vRef: v,
      curvature: kappa,
      vxWorld,
      vyWorld,
      omegaRad,
      safeRot: pts[i].safeRot,
      isRotating,
      wheelRpm:
        i === n - 1 || i === pivotIdx
          ? [0, 0, 0, 0]
          : computeMecanumWheelRpm(vxWorld, vyWorld, omegaRad, yawArr[i]),
    });
  }

  const travelTimeS = tArr[n - 1];
  return {
    segmentId: segment.id,
    samples,
    totalLengthM: totalLen,
    travelTimeS,
    totalTimeS: travelTimeS + segment.dwellMs / 1000,
    maxVelocityMps: maxVel,
    maxCurvature: maxKappa,
    pureRotation: false,
    pivot: pivotInfo,
    valid: true,
    truncatedWaypoints,
  };
}

/** 速度映射热力色（构成主义三色纪律：低速墨黑 #1a1a1a -> 中速工业金 #d4a843 -> 高速宣传红 #cc0000） */
export function velocityToColor(v: number, vMax: number): string {
  const ratio = clamp(vMax > 1e-3 ? v / vMax : 0, 0, 1);
  if (ratio < 0.5) {
    const t = ratio / 0.5;
    const r = Math.round(26 + (212 - 26) * t);
    const g = Math.round(26 + (168 - 26) * t);
    const b = Math.round(26 + (67 - 26) * t);
    return `rgb(${r},${g},${b})`;
  }
  const t = (ratio - 0.5) / 0.5;
  const r = Math.round(212 + (204 - 212) * t);
  const g = Math.round(168 + (0 - 168) * t);
  const b = Math.round(67 + (0 - 67) * t);
  return `rgb(${r},${g},${b})`;
}
