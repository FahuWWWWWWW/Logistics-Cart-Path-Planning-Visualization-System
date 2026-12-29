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

/**
 * 《物流车2.1.STEP》实模提取的真实离地绝对 Z 标高常量（单位 mm，Z=0 为赛场地面）
 * 与 Tools/scara_sim/scara_visualizer.html STEP_DATA.layers 严格 1:1 对齐
 */
export const SCARA_STEP_Z = {
  GROUND: 0,
  DECK_LOW_TOP: 45,
  TURNTABLE_TOP: 90,      // 2027 赛题表2：原料区转盘总高 80~100mm（标称 90mm）
  DECK_HIGH_TOP: 115,     // 车体上层板 / 托杯底面标高
  TRAY_CUP_TOP: 154.5,    // 储物盘托杯口标高（杯深 39.5mm）
  CRUISE_BOTTOM: 215,     // 高空巡航物块底面安全标高（高过 80mm 托杯物块顶 195mm）
  COL_R_TOP: 270,
  COL_L_TOP: 294,
  UPPER_R: 336,           // 右臂低层主动杆
  UPPER_L: 360,           // 左臂高层主动杆（ΔZ = 24mm 错层防撞）
  FORE_R: 366,            // 右臂低层从动杆
  FORE_L: 390,            // 左臂高层从动杆
  CAGE_TOP: 400,          // 2027 赛题检具限高 400mm
} as const;

export type ScaraBlockHeightOption = 60 | 70 | 80;
export type ScaraBlockColor = 'red' | 'green' | 'blue';

export interface ScaraWorldBlocksState {
  /** 当前夹爪中正在夹持的物块颜色（null 表示空爪） */
  carried: ScaraBlockColor | null;
  /** 车载旋转储物盘 3 个托杯内已存放的物块 */
  tray: Record<1 | 2 | 3, ScaraBlockColor | null>;
  /** 地面圆环 1/2/3 一层物块 */
  ringL1: Record<1 | 2 | 3, ScaraBlockColor | null>;
  /** 地面圆环 1/2/3 二层码垛物块 */
  ringL2: Record<1 | 2 | 3, ScaraBlockColor | null>;
  /** 原料转盘上剩余待抓物块（坐标 mm） */
  turntable: Array<{ x: number; y: number; color: ScaraBlockColor }>;
}

export interface SideClearanceEvaluation {
  /** 物块底面（空爪时为夹爪指尖底沿）真实离地高度 (mm) */
  bottomZMm: number;
  /** 夹爪钳口中心夹持高度（夹在物块中上部腰位）(mm) */
  gripCenterZMm: number;
  /** 正下方物理支承/障碍物的顶面高度 (mm) */
  obstacleTopZMm: number;
  /** 正下方障碍说明 */
  obstacleLabel: string;
  /** 真实底面净空 = bottomZMm - obstacleTopZMm (mm) */
  clearanceMm: number;
  /** 是否发生物理干涉（穿入实体或平移扫倒下方物块） */
  collision: boolean;
}

/**
 * 将 Z 轴升降舵机角 (15°~120°) 精确映射到《物流车2.1.STEP》真实离地物块底面高度 (mm)：
 * - 15°  巡航高空  → 215 mm（即使叼着 80mm 物块也能无碰越过托杯内物块 195mm 与转盘物块 170mm）
 * - 55°  储物盘    → 115 mm（托杯底面，杯口 154.5mm，物块上半截自然探出供夹爪腰部抓取）
 * - 65°  原料转盘  → 90 mm（官方转盘标称高度 80~100mm）
 * - 85°  二层码垛  → blockHeightMm（精准坐落在一层物块顶面 60/70/80mm）
 * - 120° 地面圆环  → 0 mm（物块底面贴地）
 */
export function liftServoDegToWorldBottomZ(
  liftServoDeg: number,
  blockHeightMm: number = 70
): number {
  const bh = Math.max(40, Math.min(85, Number(blockHeightMm) || 70));
  const anchors: Array<[number, number]> = [
    [15, SCARA_STEP_Z.CRUISE_BOTTOM],
    [55, SCARA_STEP_Z.DECK_HIGH_TOP],
    [65, SCARA_STEP_Z.TURNTABLE_TOP],
    [85, bh],
    [120, SCARA_STEP_Z.GROUND],
  ];
  const deg = Math.max(15, Math.min(120, Number.isFinite(liftServoDeg) ? liftServoDeg : 15));
  for (let i = 0; i < anchors.length - 1; i++) {
    const [d0, z0] = anchors[i];
    const [d1, z1] = anchors[i + 1];
    if (deg >= d0 && deg <= d1) {
      const t = (deg - d0) / Math.max(1e-6, d1 - d0);
      return z0 + (z1 - z0) * t;
    }
  }
  return SCARA_STEP_Z.GROUND;
}

/**
 * 计算当前 YZ 侧视剖面的真实底面高度、夹爪腰部高度与正下方实体/物块净空
 */
export function evaluateSideProfileClearance(params: {
  pose: Scara4DofPose;
  phase: ScaraMotionPhase;
  blockHeightMm: number;
  hasCarriedBlock: boolean;
  frontTrayHasCup: boolean;
  frontTrayHasBlock: boolean;
  turntableHasBlockUnderEE: boolean;
  ringHasL1UnderEE: boolean;
  sceneKind: 'turntable' | 'rings';
}): SideClearanceEvaluation {
  const {
    pose,
    phase,
    blockHeightMm,
    hasCarriedBlock,
    frontTrayHasCup,
    frontTrayHasBlock,
    turntableHasBlockUnderEE,
    ringHasL1UnderEE,
    sceneKind,
  } = params;

  const bottomZMm = liftServoDegToWorldBottomZ(pose.liftServoDeg, blockHeightMm);
  // 夹爪始终夹持在物块中上部（距物块底面 ~68%，且放进托杯时 115 + 0.68*70 = 162.6mm 刚好位于 154.5mm 杯口上方无干涉）
  const gripCenterZMm = bottomZMm + blockHeightMm * 0.68;

  // 判定当前末端 Y 正下方的最高物理基准/物块顶面
  let obstacleTopZMm: number = SCARA_STEP_Z.GROUND;
  let obstacleLabel = '地面 Z=0';

  const overTrayCup = Math.abs(pose.x_mm) < 42 && Math.abs(pose.y_mm - 145) < 34;
  const overChassisDeck = pose.y_mm <= 155;
  const overTurntable = sceneKind === 'turntable' && pose.y_mm >= 165 && pose.y_mm <= 390;
  const overRingLine = sceneKind === 'rings' && Math.abs(pose.y_mm - 245) < 42;

  if (overTrayCup && frontTrayHasCup) {
    if (frontTrayHasBlock && hasCarriedBlock) {
      // 爪中已有物块但下方托杯已满，最高障碍是杯内物块顶
      obstacleTopZMm = SCARA_STEP_Z.DECK_HIGH_TOP + blockHeightMm;
      obstacleLabel = '杯内物块顶';
    } else if (phase === 'move') {
      // 水平掠过托杯时，需越过杯口 154.5mm（或杯内物块顶）
      obstacleTopZMm = frontTrayHasBlock
        ? SCARA_STEP_Z.DECK_HIGH_TOP + blockHeightMm
        : SCARA_STEP_Z.TRAY_CUP_TOP;
      obstacleLabel = frontTrayHasBlock ? '杯内物块顶' : '托杯口';
    } else {
      // 垂直对位存取托杯：真实支承面为杯底 115mm
      obstacleTopZMm = SCARA_STEP_Z.DECK_HIGH_TOP;
      obstacleLabel = '托杯底面';
    }
  } else if (overChassisDeck) {
    obstacleTopZMm = SCARA_STEP_Z.DECK_HIGH_TOP;
    obstacleLabel = '车体上板';
  } else if (overTurntable) {
    if (turntableHasBlockUnderEE && (hasCarriedBlock || phase === 'move')) {
      obstacleTopZMm = SCARA_STEP_Z.TURNTABLE_TOP + blockHeightMm;
      obstacleLabel = '转盘物块顶';
    } else {
      obstacleTopZMm = SCARA_STEP_Z.TURNTABLE_TOP;
      obstacleLabel = '转盘台面';
    }
  } else if (overRingLine && ringHasL1UnderEE && (hasCarriedBlock || phase === 'move')) {
    // 只有爪中持块（准备二层码垛/飞越）或水平平移掠过时，一层物块顶才构成下方支承/障碍；
    // 空爪原地释放或垂直抓取一层物块时，爪指环抱物块腰部，基准面为地面 Z=0，不应误报 -70mm 干涉
    obstacleTopZMm = blockHeightMm;
    obstacleLabel = '一层物块顶';
  }

  const clearanceMm = bottomZMm - obstacleTopZMm;
  // 留 4mm 数值容差：水平平移(move)或已落位时若底面穿入下方障碍则判碰撞
  const collision = clearanceMm < -4;

  return {
    bottomZMm,
    gripCenterZMm,
    obstacleTopZMm,
    obstacleLabel,
    clearanceMm,
    collision,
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
