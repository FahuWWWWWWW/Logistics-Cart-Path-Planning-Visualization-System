/**
 * 2.1 并联 SCARA 4DOF 平滑运动插值与门型安全轨迹采样引擎（纯数学，零 UI 依赖）
 * - 负责 60fps 渲染帧的 X/Y/Z、升降舵机角、储物盘旋转角与夹爪开合比平滑衔接
 * - 支持真实 SCARA 门型安全轨迹（先垂直抬升避障 → 高空平移并同步旋盘 → 垂直下压到位）
 */

export type ScaraMotionPhase = 'idle' | 'lift' | 'move' | 'descend' | 'dwell';

export interface Scara4DofPose {
  x_mm: number;
  y_mm: number;
  z_mm: number;
  liftServoDeg: number;
  trayServoDeg: number;
  /** 0 = 全张开/释放，0.5 = 巡航半开，1 = 夹紧抓取 */
  gripperRatio: number;
}

export interface ScaraTransitionSample {
  pose: Scara4DofPose;
  phase: ScaraMotionPhase;
  isGateTrajectory: boolean;
}

export interface FrontTrayDockingInfo {
  /** 当前正位于正前方对接位 (0, 145) 的托杯编号（0 表示 0° 避让无阻挡） */
  dockedSlot: 0 | 1 | 2 | 3;
  /** 最近托杯靠近正前对接区的程度 [0, 1]，用于 YZ 侧视图平滑呈现托杯旋入/旋出 */
  frontPresence: number;
  /** 距离正前最近的托杯投影到 Y 轴的坐标 (mm) */
  nearestCupY: number;
  /** 距离正前最近的托杯编号 */
  nearestSlot: 1 | 2 | 3;
}

/**
 * 2.1 STEP 储物盘正前对接几何计算（盘心 Y=82mm，托杯半径 R=63mm，正前对接位 Y=145mm）：
 * - trayServoDeg=0° 时，S1/S2/S3 分别位于左/后/右，正前无托杯（dockedSlot=0）
 * - trayServoDeg=90°/180°/270° 时，S1/S2/S3 依次旋至正前 Y=145mm
 */
export function computeFrontTrayDocking(trayServoDeg: number): FrontTrayDockingInfo {
  const trayCx = 0;
  const trayCy = 82;
  const trayCupR = 63;

  let bestSlot: 1 | 2 | 3 = 1;
  let bestDist = Infinity;
  let bestY = trayCy;

  for (const slot of [1, 2, 3] as const) {
    const baseOffsetDeg = -90 * slot;
    const worldAngleDeg = 90 - (baseOffsetDeg + trayServoDeg);
    const rad = (worldAngleDeg * Math.PI) / 180;
    const x = trayCx + Math.cos(rad) * trayCupR;
    const y = trayCy + Math.sin(rad) * trayCupR;
    const d = Math.hypot(x - 0, y - 145);
    if (d < bestDist) {
      bestDist = d;
      bestSlot = slot;
      bestY = y;
    }
  }

  // 当托杯距正前 (0,145) <= 12mm 判为精确对接；<= 55mm 内给出连续平滑显隐过渡
  const dockedSlot: 0 | 1 | 2 | 3 = bestDist <= 12 ? bestSlot : 0;
  const frontPresence = clamp01(1 - (bestDist - 8) / 48);

  return {
    dockedSlot,
    frontPresence,
    nearestCupY: bestY,
    nearestSlot: bestSlot,
  };
}

export const SAFE_CRUISE_Z_MM = 90;
export const SAFE_CRUISE_LIFT_DEG = 15;

export function clamp01(t: number): number {
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.min(1, t));
}

export function cubicEaseInOut(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * 储物盘角度规范化到 [0, 360)
 */
export function normalizeDeg360(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

/**
 * 最短圆弧角度增量 (-180, +180]：
 * 例：270° -> 0° 返回 +90°（顺转90°归避让位，而非倒转270°）；0° -> 270° 返回 -90°
 */
export function shortestAngleDeltaDeg(fromDeg: number, toDeg: number): number {
  const diff = normalizeDeg360(toDeg - fromDeg);
  return diff > 180 ? diff - 360 : diff;
}

export function gripperToRatio(gripper: 'GRAB' | 'RELEASE' | 'NONE'): number {
  if (gripper === 'GRAB') return 1;
  if (gripper === 'RELEASE') return 0;
  return 0.45;
}

/**
 * 判断两步之间是否应启用「门型安全轨迹」（水平移动明显且起点或终点处于低工作位）
 */
export function shouldUseGateTrajectory(from: Scara4DofPose, to: Scara4DofPose): boolean {
  const xyDist = Math.hypot(to.x_mm - from.x_mm, to.y_mm - from.y_mm);
  if (xyDist < 22) return false;
  const fromLow = from.z_mm < SAFE_CRUISE_Z_MM - 12 || from.liftServoDeg > SAFE_CRUISE_LIFT_DEG + 12;
  const toLow = to.z_mm < SAFE_CRUISE_Z_MM - 12 || to.liftServoDeg > SAFE_CRUISE_LIFT_DEG + 12;
  return fromLow || toLow;
}

/**
 * 按物理位移、Z 行程与储物盘转角综合估算平滑衔接时长（ms）
 */
export function computeTransitionDurationMs(
  from: Scara4DofPose,
  to: Scara4DofPose,
  speedScale = 1
): number {
  const xyDist = Math.hypot(to.x_mm - from.x_mm, to.y_mm - from.y_mm);
  const zDist = Math.abs(to.z_mm - from.z_mm);
  const trayDelta = Math.abs(shortestAngleDeltaDeg(from.trayServoDeg, to.trayServoDeg));
  const gateBonus = shouldUseGateTrajectory(from, to) ? 140 : 0;

  const baseMs = Math.max(
    240,
    Math.min(680, 170 + xyDist * 1.15 + zDist * 1.6 + trayDelta * 1.1 + gateBonus)
  );
  const safeScale = Math.max(0.25, Math.min(4, speedScale || 1));
  return Math.round(baseMs / safeScale);
}

/**
 * 在归一化进度 u ∈ [0, 1] 采样 4DOF 实时姿态（供 60fps rAF 循环逐帧重算 IK 与渲染）
 */
export function sampleScara4DofTransition(
  from: Scara4DofPose,
  to: Scara4DofPose,
  uRaw: number
): ScaraTransitionSample {
  const u = clamp01(uRaw);
  const trayDelta = shortestAngleDeltaDeg(from.trayServoDeg, to.trayServoDeg);
  const gate = shouldUseGateTrajectory(from, to);

  if (!gate) {
    const e = cubicEaseInOut(u);
    const xyDist = Math.hypot(to.x_mm - from.x_mm, to.y_mm - from.y_mm);
    let phase: ScaraMotionPhase = 'move';
    if (xyDist < 2) {
      phase = to.z_mm > from.z_mm + 2 ? 'lift' : to.z_mm < from.z_mm - 2 ? 'descend' : 'move';
    }
    return {
      pose: {
        x_mm: lerp(from.x_mm, to.x_mm, e),
        y_mm: lerp(from.y_mm, to.y_mm, e),
        z_mm: lerp(from.z_mm, to.z_mm, e),
        liftServoDeg: lerp(from.liftServoDeg, to.liftServoDeg, e),
        trayServoDeg: from.trayServoDeg + trayDelta * e,
        gripperRatio: lerp(from.gripperRatio, to.gripperRatio, cubicEaseInOut(clamp01((u - 0.65) / 0.35))),
      },
      phase: u >= 1 ? 'idle' : phase,
      isGateTrajectory: false,
    };
  }

  // 三段门型轨迹：
  // [0.00, 0.24] 阶段 1：先垂直抬升至巡航安全高度（若已在高位则耗时短）
  // [0.24, 0.76] 阶段 2：高空平滑 XY 平移 + 储物盘同步连续旋转
  // [0.76, 1.00] 阶段 3：垂直下压到位 + 末段夹爪开合
  const needLift = from.z_mm < SAFE_CRUISE_Z_MM - 5 || from.liftServoDeg > SAFE_CRUISE_LIFT_DEG + 5;
  const needDescend = to.z_mm < SAFE_CRUISE_Z_MM - 5 || to.liftServoDeg > SAFE_CRUISE_LIFT_DEG + 5;

  const tLiftEnd = needLift ? 0.24 : 0.0;
  const tMoveEnd = needDescend ? 0.76 : 1.0;

  let x = from.x_mm;
  let y = from.y_mm;
  let z = SAFE_CRUISE_Z_MM;
  let liftDeg = SAFE_CRUISE_LIFT_DEG;
  let phase: ScaraMotionPhase = 'move';

  if (u < tLiftEnd && tLiftEnd > 0) {
    const k = cubicEaseInOut(u / tLiftEnd);
    x = from.x_mm;
    y = from.y_mm;
    z = lerp(from.z_mm, SAFE_CRUISE_Z_MM, k);
    liftDeg = lerp(from.liftServoDeg, SAFE_CRUISE_LIFT_DEG, k);
    phase = 'lift';
  } else if (u < tMoveEnd && tMoveEnd > tLiftEnd) {
    const k = cubicEaseInOut((u - tLiftEnd) / (tMoveEnd - tLiftEnd));
    x = lerp(from.x_mm, to.x_mm, k);
    y = lerp(from.y_mm, to.y_mm, k);
    z = SAFE_CRUISE_Z_MM;
    liftDeg = SAFE_CRUISE_LIFT_DEG;
    phase = 'move';
  } else {
    const span = Math.max(1e-4, 1 - tMoveEnd);
    const k = needDescend ? cubicEaseInOut((u - tMoveEnd) / span) : 1;
    x = to.x_mm;
    y = to.y_mm;
    z = lerp(SAFE_CRUISE_Z_MM, to.z_mm, k);
    liftDeg = lerp(SAFE_CRUISE_LIFT_DEG, to.liftServoDeg, k);
    phase = u >= 1 ? 'idle' : 'descend';
  }

  // 储物盘从抬升中段开始旋转，在下压前平滑落位（避免低位干涉）
  const trayStart = needLift ? 0.12 : 0.0;
  const traySpan = Math.max(0.1, tMoveEnd - trayStart);
  const trayK = cubicEaseInOut(clamp01((u - trayStart) / traySpan));
  const trayDeg = from.trayServoDeg + trayDelta * trayK;

  // 夹爪保持原状态，下压最后 15% 执行抓取/释放开合动作
  const gripK = cubicEaseInOut(clamp01((u - 0.85) / 0.15));
  const gripperRatio = lerp(from.gripperRatio, to.gripperRatio, gripK);

  return {
    pose: {
      x_mm: x,
      y_mm: y,
      z_mm: z,
      liftServoDeg: liftDeg,
      trayServoDeg: trayDeg,
      gripperRatio,
    },
    phase,
    isGateTrajectory: true,
  };
}
