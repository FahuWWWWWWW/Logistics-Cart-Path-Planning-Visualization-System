import {
  ParkingId,
  PresetAction,
  RouteSegmentConfig,
  StartPoseOffset,
  StationId,
  StationOffsetsMap,
  TopoEdgeDef,
  TopoEdgeId,
  TopoNodeDef,
  TopoNodeId,
  TunableStationId,
  WorldPoint,
  WorldZone,
} from '../types';

// ==================== 2027 场地与车体常量 ====================
export const FIELD_SIZE_M = 2.40;
export const GRID_COLS = 48;
export const GRID_ROWS = 48;
export const CELL_SIZE_M = 0.05; // 50mm/格
export const CAR_SIZE_M = 0.30;  // 300×300mm 方形车体
export const CAR_HALF_M = 0.15;  // 150mm 半宽（对应 3 格膨胀）
export const DILATION_CELLS = 3; // 150mm / 50mm = 3 格
export const DEFAULT_OBSTACLE_DIAMETER_M = 0.05; // φ50mm 圆柱障碍物

// ==================== 下位机 chassis_motion_cfg.h 标定常量 ====================
export const FW_CFG = {
  L_HALF_M: 0.1080,
  W_HALF_M: 0.1150,
  WHEEL_RADIUS_M: 0.0500,
  L_PLUS_W_M: 0.1080 + 0.1150, // 0.2230m
  K_XX: 0.992,
  K_YY: 0.951,                   // CM_K_YY (默认/右横移闭环精校基准)
  K_YY_LEFT: 0.939,              // CM_K_YY_LEFT (+Y 左横移独立标定增益，Run 14 回库偏下 1cm 终极收口)
  K_YY_RIGHT: 0.951,             // CM_K_YY_RIGHT (-Y 右横移独立标定增益)
  K_WW: 1.120,                   // CM_K_WW (实车双点标定零误差旋转增益)
  MAX_INPUT_WPS: 64,
  MAX_SAMPLES: 512,
  SAMPLE_STEP_M: 0.02,
  DEFAULT_RADIUS_M: 0.16,        // CM_PATH_DEFAULT_RADIUS (160mm 黄金抓地圆角，兼顾过弯与防打滑)
  OUTER_CORNER_RADIUS_M: 0.20,   // A/C 外环 90° 大弯专用圆角 (200mm，显著缓解切内角擦边)
  DEFAULT_VMAX_MPS: 1.35,        // CM_PATH_DEFAULT_VMAX (直行 +X/-X 高抓地巡航 1.35m/s，横移锁死 0.68m/s)
  MAX_LAT_VEL_MPS: 0.68,         // CM_PATH_MAX_LAT_VEL_MPS (车体纯横移最大巡航线速度，直行不受限)
  MIN_V_MPS: 0.08,               // CM_PATH_MIN_V_MPS (配合 6mm 精停容差零抖动死拍收口)
  MAX_ACCEL_MPS2: 1.25,          // CM_PATH_MAX_ACCEL_MPS2 (直行 +X/-X 切向加速度，止住右轮起步打滑)
  MAX_DECEL_MPS2: 1.00,          // CM_PATH_MAX_DECEL_MPS2 (直行 +X/-X 切向减速度，消除 S6 前向打滑偏右)
  MAX_LAT_ACCEL_TANG_MPS2: 0.95, // CM_PATH_MAX_LAT_ACCEL_TANG_MPS2 (横移 ±Y 切向加速度)
  MAX_LAT_DECEL_TANG_MPS2: 0.78, // CM_PATH_MAX_LAT_DECEL_TANG_MPS2 (横移 ±Y 切向减速度)
  MAX_LAT_ACCEL_MPS2: 0.38,      // CM_PATH_MAX_LAT_ACCEL (压住 A/C 弯心离心外甩，拉齐一二两批落点)
  MAX_YAW_RATE_RADPS: 1.85,      // CM_PATH_MAX_YAW_RATE_RADPS (宽安全区 90° 边走边转 ~106°/s)
  PIVOT_MAX_YAW_RATE_RADPS: 4.00,// CM_PIVOT_MAX_YAW_RATE_RADPS (旋转允许点纯原地 S 曲线 180° 甩头 ~229°/s，零打滑)
  ROT_SAFE_CLEARANCE_M: 0.218,   // CM_ROT_SAFE_CLEARANCE_M (300x300 半对角线 212.1mm + 6mm 裕量)
  PIVOT_FORCE_DYAW_RAD: 2.60,    // >= 150° 大掉头一律走旋转允许点纯原地转身
  PIVOT_WINDOW_MAX_LEN_M: 0.45,  // 窄安全窗上限 (< 0.45m)
  PIVOT_MIN_DYAW_RAD: 1.22,      // 窄安全窗转向触发下限 (>= 70°，覆盖中央 E 路口 90° 拐弯原地转身)
  PIVOT_CORNER_KAPPA_MIN: 2.2,   // 显著拐角抢锚曲率阈值 (1/m，忽略 E 点 3° 微折角)
  PIVOT_TRIGGER_DIST_M: 0.045,   // 距允许点 <= 45mm 切入原地转身
  PIVOT_PAUSE_S: 0.02,           // 停顿 1 帧 (20ms) 消尽残余平移动量
  PIVOT_MIN_ROT_TIME_S: 0.35,    // 原地转身最小时长下限 (s)
  PIVOT_EARLY_BLEND_U: 0.88,     // S 曲线尾段提前衔接阈值 u >= 0.88
  PIVOT_EARLY_BLEND_ERR_DEG: 4.0,// 提前放行航向误差阈值 (deg)
  NARROW_YAW_GATE_DEG: 5.0,      // CM_PP_NARROW_YAW_GATE_DEG
  NARROW_YAW_RELEASE_DEG: 3.0,   // CM_PP_NARROW_YAW_RELEASE_DEG
  PURE_ROT_CHORD_M: 0.015,
  POS_TOL_M: 0.006,              // CM_PP_POS_TOL_M (6mm 精停容差)
  YAW_TOL_DEG: 1.5,              // CM_PP_YAW_TOL_DEG (1.5°)
  JSON_LINE_MAX_LEN: 2048,
  LOW_BATTERY_V: 21.6,
} as const;

export const SPEED_PRESETS = [
  { id: 'eco', label: 'ECO', vMax: 0.95, cornerRadiusM: 0.14 },
  { id: 'std', label: 'STD', vMax: FW_CFG.DEFAULT_VMAX_MPS, cornerRadiusM: 0.16 },
  { id: 'max', label: 'MAX', vMax: 1.50, cornerRadiusM: 0.22 },
] as const;

export const STATION_OFFSET_MIN_MM = -50;
export const STATION_OFFSET_MAX_MM = 50;
export const STATION_OFFSET_STEP_MM = 5;

export const START_POSE_OFFSET_MIN_MM = -100;
export const START_POSE_OFFSET_MAX_MM = 100;
export const START_POSE_YAW_MIN_DEG = -30;
export const START_POSE_YAW_MAX_DEG = 30;

/** 2027 赛场两处 300×300mm 启停框精确世界坐标定义 */
export const PARKING_BOXES: Record<
  ParkingId,
  { xMin: number; xMax: number; yMin: number; yMax: number; center: WorldPoint }
> = {
  parking1: { xMin: 2.10, xMax: 2.40, yMin: 0.00, yMax: 0.30, center: { x: 2.250, y: 0.150 } },
  parking2: { xMin: 0.00, xMax: 0.30, yMin: 0.00, yMax: 0.30, center: { x: 0.150, y: 0.150 } },
};

export const TUNABLE_STATIONS: { id: TunableStationId; label: string; short: string }[] = [
  { id: 'qrcode', label: '二维码区', short: 'QR' },
  { id: 'material', label: '原料区', short: 'M' },
  { id: 'roughProcess', label: '粗加工区', short: 'RP' },
  { id: 'tempStorage', label: '暂存区', short: 'TS' },
];

// ==================== 场地固定区域（物理世界系，单位：米） ====================
// 原点 (0, 0) 在左下角，+X 向右，+Y 向上（已顺时针旋转 90° 并严格对齐官方实测尺寸）
export const WORLD_ZONES: WorldZone[] = [
  // 4 个 450×450mm 中间加工台（与固件 k_arena_obstacles 1:1 对齐，同时兼顾 D-E-F y=1.160 与 B(1.200,1.965) 全段 0 碰撞）
  { id: 'table1', label: '禁区 1', xMin: 0.55, xMax: 1.00, yMin: 1.35, yMax: 1.80, kind: 'table', isObstacle: true, dilateInAstar: true },
  { id: 'table2', label: '禁区 2', xMin: 1.40, xMax: 1.85, yMin: 1.35, yMax: 1.80, kind: 'table', isObstacle: true, dilateInAstar: true },
  { id: 'table3', label: '禁区 3', xMin: 0.55, xMax: 1.00, yMin: 0.50, yMax: 0.95, kind: 'table', isObstacle: true, dilateInAstar: true },
  { id: 'table4', label: '禁区 4', xMin: 1.40, xMax: 1.85, yMin: 0.50, yMax: 0.95, kind: 'table', isObstacle: true, dilateInAstar: true },

  // 3 个功能区（2027 实测场地：原料区/粗加工区中轴对齐 y=1.160，旋转禁区在 trajectory.ts 按 x>=2.25 严格隔离）
  { id: 'material', label: '原料区', xMin: 2.315, xMax: 2.40, yMin: 0.92, yMax: 1.40, kind: 'nogo', isObstacle: true, isRotationBarrier: true, dilateInAstar: false },
  { id: 'tempStorage', label: '暂存区', xMin: 0.91, xMax: 1.49, yMin: 2.20, yMax: 2.40, kind: 'nogo', isObstacle: true, isRotationBarrier: true, dilateInAstar: false },
  { id: 'roughProcess', label: '粗加工区', xMin: 0.00, xMax: 0.15, yMin: 0.87, yMax: 1.45, kind: 'nogo', isObstacle: true, isRotationBarrier: true, dilateInAstar: false },
];

// ==================== 9 节点拓扑路网（标准 3×3 顺序，顺时针旋转 90° + 0.32/2.08 外环拉直） ====================
// 上行两外角 A/C 微外移至 0.290/2.110（距外墙仍留 290mm > 218mm 旋转净空，同时给左上/右上加工台角多留 +30mm 防切内角余量）；
// 下行 G/I 保持 0.320/2.080（y=0.250 与二维码口 H 笔直对齐）；
// F 原料区口对齐 2027 国赛贴边抓取点 x=2.130（车前缘距伸入 85mm 的 Ø300 圆盘留 +35mm 物理间隙，四轮全在灰道内）
export const TOPO_NODES: TopoNodeDef[] = [
  { id: 'A', x: 0.290, y: 2.110, label: 'A 左上路口' },
  { id: 'B', x: 1.200, y: 1.965, label: 'B 暂存区口', station: 'tempStorage' },
  { id: 'C', x: 2.110, y: 2.110, label: 'C 右上路口' },
  { id: 'D', x: 0.365, y: 1.160, label: 'D 粗加工口', station: 'roughProcess' },
  { id: 'E', x: 1.200, y: 1.160, label: 'E 中央十字' },
  { id: 'F', x: 2.140, y: 1.160, label: 'F 原料区口', station: 'material' },
  { id: 'G', x: 0.320, y: 0.250, label: 'G 启停区2口', station: 'parking2' },
  { id: 'H', x: 1.200, y: 0.250, label: 'H 二维码口', station: 'qrcode' },
  { id: 'I', x: 2.080, y: 0.250, label: 'I 启停区1口', station: 'parking1' },
];

export const TOPO_NODE_MAP: Record<TopoNodeId, TopoNodeDef> = TOPO_NODES.reduce(
  (acc, node) => {
    acc[node.id] = node;
    return acc;
  },
  {} as Record<TopoNodeId, TopoNodeDef>
);

export const STATION_TO_TOPO_NODE: Record<StationId, TopoNodeId> = {
  parking1: 'I',
  parking2: 'G',
  qrcode: 'H',
  material: 'F',
  roughProcess: 'D',
  tempStorage: 'B',
};

// 12 条无向走廊边（严格贴合 Run 19 封板 WORLD_ZONES 加工台分界：X=[0,0.55,1.00,1.40,1.85,2.40], Y=[0,0.50,0.95,1.35,1.80,2.40]）
export const TOPO_EDGES: TopoEdgeDef[] = [
  // 上行横走廊 (y: 1.80 ~ 2.40)
  { id: 'A-B', from: 'A', to: 'B', corridorWidthM: 0.60, isNarrow: false, rect: { xMin: 0.55, xMax: 1.00, yMin: 1.80, yMax: 2.40 }, center: { x: 0.775, y: 2.05 } },
  { id: 'B-C', from: 'B', to: 'C', corridorWidthM: 0.60, isNarrow: false, rect: { xMin: 1.40, xMax: 1.85, yMin: 1.80, yMax: 2.40 }, center: { x: 1.625, y: 2.05 } },
  // 上半竖走廊 (y: 1.35 ~ 1.80)
  { id: 'A-D', from: 'A', to: 'D', corridorWidthM: 0.55, isNarrow: false, rect: { xMin: 0.00, xMax: 0.55, yMin: 1.35, yMax: 1.80 }, center: { x: 0.32, y: 1.575 } },
  { id: 'B-E', from: 'B', to: 'E', corridorWidthM: 0.40, isNarrow: true,  rect: { xMin: 1.00, xMax: 1.40, yMin: 1.35, yMax: 1.80 }, center: { x: 1.20, y: 1.575 } },
  { id: 'C-F', from: 'C', to: 'F', corridorWidthM: 0.55, isNarrow: false, rect: { xMin: 1.85, xMax: 2.40, yMin: 1.35, yMax: 1.80 }, center: { x: 2.08, y: 1.575 } },
  // 中行横走廊 (y: 0.95 ~ 1.35, 400mm 窄内道)
  { id: 'D-E', from: 'D', to: 'E', corridorWidthM: 0.40, isNarrow: true,  rect: { xMin: 0.55, xMax: 1.00, yMin: 0.95, yMax: 1.35 }, center: { x: 0.775, y: 1.16 } },
  { id: 'E-F', from: 'E', to: 'F', corridorWidthM: 0.40, isNarrow: true,  rect: { xMin: 1.40, xMax: 1.85, yMin: 0.95, yMax: 1.35 }, center: { x: 1.625, y: 1.16 } },
  // 下半竖走廊 (y: 0.50 ~ 0.95)
  { id: 'D-G', from: 'D', to: 'G', corridorWidthM: 0.55, isNarrow: false, rect: { xMin: 0.00, xMax: 0.55, yMin: 0.50, yMax: 0.95 }, center: { x: 0.32, y: 0.725 } },
  { id: 'E-H', from: 'E', to: 'H', corridorWidthM: 0.40, isNarrow: true,  rect: { xMin: 1.00, xMax: 1.40, yMin: 0.50, yMax: 0.95 }, center: { x: 1.20, y: 0.725 } },
  { id: 'F-I', from: 'F', to: 'I', corridorWidthM: 0.55, isNarrow: false, rect: { xMin: 1.85, xMax: 2.40, yMin: 0.50, yMax: 0.95 }, center: { x: 2.08, y: 0.725 } },
  // 下行横走廊 (y: 0.00 ~ 0.50)
  { id: 'G-H', from: 'G', to: 'H', corridorWidthM: 0.50, isNarrow: false, rect: { xMin: 0.55, xMax: 1.00, yMin: 0.00, yMax: 0.50 }, center: { x: 0.775, y: 0.25 } },
  { id: 'H-I', from: 'H', to: 'I', corridorWidthM: 0.50, isNarrow: false, rect: { xMin: 1.40, xMax: 1.85, yMin: 0.00, yMax: 0.50 }, center: { x: 1.625, y: 0.25 } },
];

export const TOPO_EDGE_MAP: Record<TopoEdgeId, TopoEdgeDef> = TOPO_EDGES.reduce(
  (acc, edge) => {
    acc[edge.id] = edge;
    return acc;
  },
  {} as Record<TopoEdgeId, TopoEdgeDef>
);

// ==================== 工位现场微调与站点物理坐标（顺时针旋转 90° + 方案 A） ====================
function clampOffsetMm(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 0;
  const rounded = Math.round(n);
  return Math.max(STATION_OFFSET_MIN_MM, Math.min(STATION_OFFSET_MAX_MM, rounded));
}

/** 清洗并规范化工位微调偏移（限幅 [-50, +50]mm、1mm 精度，剔除全零项） */
export function sanitizeStationOffsets(raw?: StationOffsetsMap | null): StationOffsetsMap {
  if (!raw || typeof raw !== 'object') return {};
  const out: StationOffsetsMap = {};
  for (const { id } of TUNABLE_STATIONS) {
    const entry = raw[id];
    if (!entry || typeof entry !== 'object') continue;
    const dxMm = clampOffsetMm(entry.dxMm);
    const dyMm = clampOffsetMm(entry.dyMm);
    if (dxMm !== 0 || dyMm !== 0) {
      out[id] = { dxMm, dyMm };
    }
  }
  return out;
}

/** 结合底墙二维码板格位、原料区转盘随机格位与工位现场微调偏移 (mm) 计算各站点实际世界坐标 (m) */
export function getStationPositions(
  qrBoardXGrid: number,
  stationOffsets?: StationOffsetsMap,
  materialYGrid: number = 24
): Record<StationId, WorldPoint> {
  const qrX = qrBoardXGrid * CELL_SIZE_M; // 默认 24 -> 1.200m（底墙随机 X=22~26 格 = 1100~1300mm）
  const matY = materialYGrid * CELL_SIZE_M - 0.040; // 默认格 24 -> 1.160m（贴合实物地图 D-E-F 终版中轴）
  const base: Record<StationId, WorldPoint> = {
    parking1:     { x: 2.250, y: 0.150 }, // 右下角 300×300mm 启停区 1 精确中心 (180°)
    parking2:     { x: 0.150, y: 0.150 }, // 左下角 300×300mm 启停区 2 精确中心 (180°，与 P1 完全镜像对称)
    qrcode:       { x: Number(qrX.toFixed(3)), y: 0.250 }, // 底墙二维码板前（默认中轴 1.200，可按 P1/P2 扫码偏心微调）
    material:     { x: 2.140, y: Number(matY.toFixed(3)) }, // 2027 实物地图贴边抓取点（与 D-E-F 笔直共线 y=1.160）
    roughProcess: { x: 0.365, y: 1.160 }, // 左墙粗加工区前（与 D-E-F 笔直共线 y=1.160）
    tempStorage:  { x: 1.200, y: 1.965 }, // 顶墙暂存区前（居中 x=1.200，y=1.965）
  };

  if (!stationOffsets) return base;

  const clampWorld = (v: number) => Math.max(CAR_HALF_M, Math.min(FIELD_SIZE_M - CAR_HALF_M, v));
  const apply = (id: TunableStationId) => {
    const off = stationOffsets[id];
    if (!off) return;
    const dx = clampOffsetMm(off.dxMm) / 1000;
    const dy = clampOffsetMm(off.dyMm) / 1000;
    base[id] = {
      x: Number(clampWorld(base[id].x + dx).toFixed(3)),
      y: Number(clampWorld(base[id].y + dy).toFixed(3)),
    };
  };

  apply('qrcode');
  apply('material');
  apply('roughProcess');
  apply('tempStorage');
  return base;
}

/** 根据当前生效站点坐标生成同步后的 9 节点拓扑表（B/D/F/H 跟随现场微调） */
export function getEffectiveTopoNodes(stations: Record<StationId, WorldPoint>): TopoNodeDef[] {
  return TOPO_NODES.map((node) => {
    if (
      node.station === 'tempStorage' ||
      node.station === 'roughProcess' ||
      node.station === 'material' ||
      node.station === 'qrcode'
    ) {
      const sp = stations[node.station];
      return { ...node, x: sp.x, y: sp.y };
    }
    return { ...node };
  });
}

export function getStartYawDeg(_parking: ParkingId): number {
  // 启停区 1（右下）与启停区 2（左下）统一朝左 180°（保持发车摆放与底墙二维码单侧扫码朝向 100% 一致）
  return 180;
}

function clampStartPoseMm(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 0;
  return Math.max(START_POSE_OFFSET_MIN_MM, Math.min(START_POSE_OFFSET_MAX_MM, Math.round(n)));
}

function clampStartPoseYawDeg(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 0;
  const snapped = Math.round(n * 2) / 2; // 0.5° 步进
  return Math.max(START_POSE_YAW_MIN_DEG, Math.min(START_POSE_YAW_MAX_DEG, snapped));
}

function wrapYawDegDisplay(deg: number): number {
  let d = ((deg % 360) + 360) % 360;
  if (d > 180) d -= 360;
  if (Math.abs(d + 180) < 1e-6) d = 180;
  return Number(d.toFixed(1));
}

/** 清洗并规范化发车位姿偏置（全零且未启用返航同步时返回 undefined） */
export function sanitizeStartPoseOffset(raw?: StartPoseOffset | null): StartPoseOffset | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const dxMm = clampStartPoseMm(raw.dxMm);
  const dyMm = clampStartPoseMm(raw.dyMm);
  const dYawDeg = clampStartPoseYawDeg(raw.dYawDeg);
  const syncReturnPark = Boolean(raw.syncReturnPark);
  if (dxMm === 0 && dyMm === 0 && dYawDeg === 0 && !syncReturnPark) {
    return undefined;
  }
  return {
    dxMm,
    dyMm,
    dYawDeg,
    ...(syncReturnPark ? { syncReturnPark: true } : {}),
  };
}

export interface EffectiveStartPose {
  x: number;
  y: number;
  yawDeg: number;
  yawRad: number;
  dxMm: number;
  dyMm: number;
  dYawDeg: number;
  syncReturnPark: boolean;
  isOffsetActive: boolean;
  /** 旋转后的 300×300mm 车体四角相对 300×300mm 启停蓝框的各方向越界量 (mm) */
  boxExceed: {
    leftMm: number;
    rightMm: number;
    bottomMm: number;
    topMm: number;
    maxMm: number;
  };
}

/** 根据启停区与实车摆放偏置计算实际发车世界位姿及 300×300 蓝框越界量 */
export function getEffectiveStartPose(
  parking: ParkingId,
  offset?: StartPoseOffset | null
): EffectiveStartPose {
  const box = PARKING_BOXES[parking];
  const baseYawDeg = getStartYawDeg(parking);
  const clean = sanitizeStartPoseOffset(offset);
  const dxMm = clean?.dxMm ?? 0;
  const dyMm = clean?.dyMm ?? 0;
  const dYawDeg = clean?.dYawDeg ?? 0;
  const syncReturnPark = Boolean(clean?.syncReturnPark);

  const x = Number(Math.max(0.05, Math.min(FIELD_SIZE_M - 0.05, box.center.x + dxMm / 1000)).toFixed(3));
  const y = Number(Math.max(0.05, Math.min(FIELD_SIZE_M - 0.05, box.center.y + dyMm / 1000)).toFixed(3));
  const yawDeg = dYawDeg === 0 ? baseYawDeg : wrapYawDegDisplay(baseYawDeg + dYawDeg);
  const yawRad = (yawDeg * Math.PI) / 180;

  // 计算旋转 300×300mm 车体 4 个角点相对启停蓝框的精确外探量
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  const extentHalf = CAR_HALF_M * (Math.abs(c) + Math.abs(s));
  const leftMm = Math.max(0, Math.round((box.xMin - (x - extentHalf)) * 1000));
  const rightMm = Math.max(0, Math.round((x + extentHalf - box.xMax) * 1000));
  const bottomMm = Math.max(0, Math.round((box.yMin - (y - extentHalf)) * 1000));
  const topMm = Math.max(0, Math.round((y + extentHalf - box.yMax) * 1000));
  const maxMm = Math.max(leftMm, rightMm, bottomMm, topMm);

  return {
    x,
    y,
    yawDeg,
    yawRad,
    dxMm,
    dyMm,
    dYawDeg,
    syncReturnPark,
    isOffsetActive: dxMm !== 0 || dyMm !== 0 || dYawDeg !== 0,
    boxExceed: { leftMm, rightMm, bottomMm, topMm, maxMm },
  };
}

export const STATION_META: Record<StationId, { short: string; name: string; color: string }> = {
  parking1:     { short: 'P1', name: '启停区 1', color: '#3b82f6' },
  parking2:     { short: 'P2', name: '启停区 2', color: '#3b82f6' },
  qrcode:       { short: 'QR', name: '二维码区', color: '#6366f1' },
  material:     { short: 'M',  name: '原料区',   color: '#ec4899' },
  roughProcess: { short: 'RP', name: '粗加工区', color: '#8b5cf6' },
  tempStorage:  { short: 'TS', name: '暂存区',   color: '#10b981' },
};

export const PRESET_ACTION_LABELS: Record<PresetAction, string> = {
  PRESET_ACT_NONE: '无动作（仅停靠）',
  PRESET_ACT_SCAN_QR: '扫描二维码任务码',
  PRESET_ACT_GRAB_BATCH1: '原料区抓取第一批 (3物块)',
  PRESET_ACT_PLACE_ROUGH_BATCH1: '粗加工区放置并回收 (第一批)',
  PRESET_ACT_PLACE_TEMP_BATCH1: '暂存区放置一层 (第一批)',
  PRESET_ACT_GRAB_BATCH2: '原料区抓取第二批 (3物块)',
  PRESET_ACT_PLACE_ROUGH_BATCH2: '粗加工区放置并回收 (第二批)',
  PRESET_ACT_PLACE_TEMP_BATCH2: '暂存区码垛二层 (第二批)',
  PRESET_ACT_RETURN_PARK: '返航入库停稳',
};

// SpaceX / Crew Dragon 冷光谱轨道 8 段识别色（列表与编辑器辨识，画布默认轨道聚焦高亮当前段）
export const SEGMENT_COLORS = [
  '#38bdf8', // 1. 启停→二维码（冰青）
  '#60a5fa', // 2. 二维码→原料（轨道蓝）
  '#22d3ee', // 3. 原料→粗加工（浅海青）
  '#93c5fd', // 4. 粗加工→暂存（极光蓝）
  '#cbd5e1', // 5. 暂存→原料（冷银）
  '#34d399', // 6. 原料→粗加工(2)（翡翠青）
  '#818cf8', // 7. 粗加工→暂存(2)（钴蓝）
  '#7dd3fc', // 8. 暂存→启停（冰灰蓝）
] as const;

const LEGACY_SEGMENT_COLORS = new Set([
  // 初代彩虹糖色系
  '#6366f1',
  '#ec4899',
  '#f59e0b',
  '#10b981',
  '#f43f5e',
  '#eab308',
  '#8b5cf6',
  '#3b82f6',
  // 上一轮暖铜金属色系
  '#d49a52',
  '#5ca7b8',
  '#76b394',
  '#c87c65',
  '#8fa0b8',
  '#bfa673',
  '#6fa8a1',
  '#b48b9c',
]);

/** 将历史 localStorage 中缓存的旧彩虹/暖铜段色平滑迁移至 SpaceX 冷光谱轨道色系 */
export function migrateLegacySegmentColor(color: string | undefined, idx: number): string {
  if (!color || LEGACY_SEGMENT_COLORS.has(color.toLowerCase())) {
    return SEGMENT_COLORS[idx % SEGMENT_COLORS.length];
  }
  return color;
}

export function createDefaultSegmentsTemplate(startParking: ParkingId): Omit<RouteSegmentConfig, 'waypoints'>[] {
  const initYaw = getStartYawDeg(startParking);
  return [
    {
      id: 'seg-0',
      index: 0,
      name: '启停区 → 二维码区',
      fromStation: startParking,
      toStation: 'qrcode',
      color: SEGMENT_COLORS[0],
      cornerRadiusM: FW_CFG.DEFAULT_RADIUS_M,
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      goalYawDeg: initYaw, // 保持发车朝向 (P1/P2 统一 180°)
      dwellMs: 800,
      action: 'PRESET_ACT_SCAN_QR',
      isManualLocked: false,
    },
    {
      id: 'seg-1',
      index: 1,
      name: '二维码区 → 原料区',
      fromStation: 'qrcode',
      toStation: 'material',
      color: SEGMENT_COLORS[1],
      cornerRadiusM: FW_CFG.DEFAULT_RADIUS_M,
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      goalYawDeg: 0, // 面向右墙转盘原料区
      dwellMs: 2500,
      action: 'PRESET_ACT_GRAB_BATCH1',
      isManualLocked: false,
    },
    {
      id: 'seg-2',
      index: 2,
      name: '原料区 → 粗加工区',
      fromStation: 'material',
      toStation: 'roughProcess',
      color: SEGMENT_COLORS[2],
      cornerRadiusM: FW_CFG.DEFAULT_RADIUS_M,
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      goalYawDeg: 180, // 面向左墙粗加工区（原料区退后 18cm 在 (2.00, 1.18) 原地 180° 转身后全速直穿 E）
      dwellMs: 2500,
      action: 'PRESET_ACT_PLACE_ROUGH_BATCH1',
      isManualLocked: false,
    },
    {
      id: 'seg-3',
      index: 3,
      name: '粗加工区 → 暂存区',
      fromStation: 'roughProcess',
      toStation: 'tempStorage',
      color: SEGMENT_COLORS[3],
      cornerRadiusM: FW_CFG.OUTER_CORNER_RADIUS_M,
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      goalYawDeg: 90, // 面向顶墙暂存区
      dwellMs: 2500,
      action: 'PRESET_ACT_PLACE_TEMP_BATCH1',
      isManualLocked: false,
    },
    {
      id: 'seg-4',
      index: 4,
      name: '暂存区 → 原料区 (二批)',
      fromStation: 'tempStorage',
      toStation: 'material',
      color: SEGMENT_COLORS[4],
      cornerRadiusM: FW_CFG.OUTER_CORNER_RADIUS_M,
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      goalYawDeg: 0, // 面向右墙原料区
      dwellMs: 2500,
      action: 'PRESET_ACT_GRAB_BATCH2',
      isManualLocked: false,
    },
    {
      id: 'seg-5',
      index: 5,
      name: '原料区 → 粗加工区 (二批)',
      fromStation: 'material',
      toStation: 'roughProcess',
      color: SEGMENT_COLORS[5],
      cornerRadiusM: FW_CFG.DEFAULT_RADIUS_M,
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      goalYawDeg: 180, // 面向左墙粗加工区
      dwellMs: 2500,
      action: 'PRESET_ACT_PLACE_ROUGH_BATCH2',
      isManualLocked: false,
    },
    {
      id: 'seg-6',
      index: 6,
      name: '粗加工区 → 暂存区 (码垛)',
      fromStation: 'roughProcess',
      toStation: 'tempStorage',
      color: SEGMENT_COLORS[6],
      cornerRadiusM: FW_CFG.OUTER_CORNER_RADIUS_M,
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      goalYawDeg: 90, // 面向顶墙暂存区
      dwellMs: 2500,
      action: 'PRESET_ACT_PLACE_TEMP_BATCH2',
      isManualLocked: false,
    },
    {
      id: 'seg-7',
      index: 7,
      name: '暂存区 → 启停区 (返航)',
      fromStation: 'tempStorage',
      toStation: startParking,
      color: SEGMENT_COLORS[7],
      cornerRadiusM: FW_CFG.OUTER_CORNER_RADIUS_M,
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      goalYawDeg: initYaw, // 返航回初始朝向
      dwellMs: 0,
      action: 'PRESET_ACT_RETURN_PARK',
      isManualLocked: false,
    },
  ];
}
