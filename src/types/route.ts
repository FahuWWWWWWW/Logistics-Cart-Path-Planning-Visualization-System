// ==================== 物理世界坐标与路线核心类型 ====================
// 统一采用物理右手世界坐标系：
// 原点 (0, 0) 在场地左下角，+X 向右，+Y 向上，+Yaw 逆时针（0°朝右、+90°朝上、180°朝左、-90°朝下）

export interface WorldPoint {
  x: number; // 米 (0 ~ 2.40)
  y: number; // 米 (0 ~ 2.40)
}

export interface GridCoord {
  x: number; // 格 (0 ~ 47, 左向右)
  y: number; // 格 (0 ~ 47, 上向下，仅在 A* 格网与 Canvas 边界使用)
}

export interface WorldWaypoint {
  x: number;       // 世界 X (m)
  y: number;       // 世界 Y (m)
  yawRad: number;  // 航向角 (rad, CCW 为正)
  hasYaw: boolean; // 是否显式指定朝向（对齐 firmware PathWaypoint_t）
}

export type ParkingId = 'parking1' | 'parking2';

export type StationId =
  | 'parking1'
  | 'parking2'
  | 'qrcode'
  | 'material'
  | 'roughProcess'
  | 'tempStorage';

export type TunableStationId = 'qrcode' | 'material' | 'roughProcess' | 'tempStorage';

export interface StationOffsetMm {
  dxMm: number;
  dyMm: number;
}

export type StationOffsetsMap = Partial<Record<TunableStationId, StationOffsetMm>>;

/** 发车实际车体相对启停框理论中心的位姿偏置（直接同步至 start_x / start_y / start_yaw） */
export interface StartPoseOffset {
  dxMm: number;             // 相对启停框理论中心 X 偏移 (-100 ~ +100 mm, 1mm 步进)
  dyMm: number;             // 相对启停框理论中心 Y 偏移 (-100 ~ +100 mm, 1mm 步进)
  dYawDeg: number;          // 相对 180° 初始朝向偏移 (-30° ~ +30°, 0.5° 步进)
  syncReturnPark?: boolean; // 末段「返航入库」终点是否同步跟随此偏置（默认 false：停回理论框正中）
}

export type TopoNodeId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I';

export type TopoEdgeId =
  | 'A-B' | 'B-C'
  | 'A-D' | 'B-E' | 'C-F'
  | 'D-E' | 'E-F'
  | 'D-G' | 'E-H' | 'F-I'
  | 'G-H' | 'H-I';

export type PlannerEngine = 'topology' | 'astar';

export type PresetAction =
  | 'PRESET_ACT_NONE'
  | 'PRESET_ACT_SCAN_QR'
  | 'PRESET_ACT_GRAB_BATCH1'
  | 'PRESET_ACT_PLACE_ROUGH_BATCH1'
  | 'PRESET_ACT_PLACE_TEMP_BATCH1'
  | 'PRESET_ACT_GRAB_BATCH2'
  | 'PRESET_ACT_PLACE_ROUGH_BATCH2'
  | 'PRESET_ACT_PLACE_TEMP_BATCH2'
  | 'PRESET_ACT_RETURN_PARK';

export interface TopoNodeDef {
  id: TopoNodeId;
  x: number;
  y: number;
  label: string;
  station?: StationId;
}

export interface TopoEdgeDef {
  id: TopoEdgeId;
  from: TopoNodeId;
  to: TopoNodeId;
  corridorWidthM: number; // 0.40m (窄内道) 或 0.55m (宽外道)
  isNarrow: boolean;
  /** 用于在画布上渲染可点击走廊热区的世界坐标矩形 */
  rect: { xMin: number; xMax: number; yMin: number; yMax: number };
  /** 该走廊中点（用于映射动态障碍物） */
  center: WorldPoint;
}

export interface WorldZone {
  id: string;
  label: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  kind: 'table' | 'nogo' | 'qr' | 'parking';
  isObstacle: boolean;
  /** 是否计入 218mm 安全旋转禁区（如场外转盘参考带：不作为物理实体碰撞障碍，但禁止在 218mm 内旋转） */
  isRotationBarrier?: boolean;
  /** A* 栅格中是否做 3 格膨胀（加工台膨胀；原料/粗加工/暂存不膨胀以允许贴边停靠） */
  dilateInAstar: boolean;
}

export interface DynamicObstacle {
  id: string;
  x: number;         // 世界 X (m)
  y: number;         // 世界 Y (m)
  diameterM: number; // 障碍物直径 (m, 默认 0.05m)
  edgeId?: TopoEdgeId;
}

export type MissionProfileMode = 'chassis_only' | 'bench_debug' | 'national_auto';

export type StationSurface = 'none' | 'turntable' | 'ground_ring' | 'stack_layer2' | 'qr_board';

export type StationAtomicOp =
  | 'none'
  | 'scan_qr'
  | 'pick_to_tray'
  | 'place_from_tray'
  | 'place_and_recover'
  | 'fold_cage'
  | 'unfold_work';

export type VisionCalibPolicy = 'off' | 'hybrid_smart' | 'chassis_only';

export type QrGatePolicy = 'wait_and_send' | 'fallback_sample' | 'skip';

export type GrabTimingMode = 'static_first' | 'dynamic_lead';

/** 路线组级全局赛程剧本参数（位于总表顶部，全组共享） */
export interface MissionGlobalConfig {
  mode: MissionProfileMode;
  visionAlignMaxDxMm: number;   // 混合智能档触发底盘微调的位移阈值 (mm, 默认 25)
  visionAlignMaxYawDeg: number; // 混合智能档触发底盘微调的角度阈值 (°, 默认 3.0)
  qrWaitTimeoutMs: number;      // 扫码确认等待超时 (ms, 默认 3000)
  visionWaitTimeoutMs: number;  // 视觉请求 ARM_OFFSET 超时 (ms, 默认 2500)
  allowEarlyQrCache: boolean;   // 车未到扫码区前扫到合法码直接缓存，到位秒过
  /** 发车前启停区 CYQM 雷达伸出扫障开关（国赛全自动默认开，桌测/纯跑图默认关） */
  preStartLidarEnabled?: boolean;
  /** 雷达舵机伸出到位稳定延时 (ms, 默认 300) */
  lidarServoExtendMs?: number;
  /** 启停区 14 圈扫障 + 算路超时兜底阈值 (ms, 默认 3500，超时自动改跑默认路线) */
  lidarScanTimeoutMs?: number;
}

/** 单段工作点正交任务剧本（兼容初赛标准 8 段与决赛任意反转工艺链） */
export interface SegmentTaskProfile {
  op: StationAtomicOp;          // 原子动作：扫码 / 抓→储物盘 / 储物盘→放 / 放→再抓回 / 仅停靠
  surface: StationSurface;      // 作业介质：转盘 / 地面圆环 / 二层码垛 / 二维码板 / 无
  visionCalib: VisionCalibPolicy; // 视觉校准：关闭 / 混合智能 / 强制底盘微调
  updateChassisOdom: boolean;   // 视觉残差是否同步修正底盘里程计与 IMU 零偏
  grabTiming: GrabTimingMode;   // 转盘抓取时机：静止优先 / 动态提前量
  qrGate: QrGatePolicy;         // 扫码区门禁策略
  colorGroup: 0 | 1 | 2 | 3 | 4; // 引用任务码第 1..4 组作为选色顺序（0=无）
  slotGroup: 0 | 1 | 2 | 3 | 4;  // 引用任务码第 1..4 组作为 1/2/3 落位顺序（0=固定 1-2-3）
  scaraActionOverride?: string; // 显式覆盖绑定的 SCARA 动作名（留空则按 PresetAction 自动匹配）
}

export interface RouteSegmentConfig {
  id: string;
  index: number;
  name: string;
  fromStation: StationId;
  toStation: StationId;
  color: string;
  waypoints: WorldPoint[]; // 稀疏拐点数组（单位：m，含首尾）
  cornerRadiusM: number;   // 二阶贝塞尔圆角半径 (m)
  maxVelMps: number;       // 最大巡航速度 (m/s)
  goalYawDeg: number;      // 到达终点时的目标朝向 (°)
  dwellMs: number;         // 到达后的作业/停留时长 (ms)
  action: PresetAction;    // 到达动作枚举
  isManualLocked: boolean; // 是否已手工微调锁定（锁定后障碍变更不自动覆盖）
  taskProfile?: SegmentTaskProfile; // 可选正交工作点剧本（缺省按 action 自动推导，100% 向后兼容）
  topoNodes?: TopoNodeId[];
  rawAstarPath?: WorldPoint[]; // A* 原始未抽稀路径（用于可选图层叠加对比）
}

export interface TrajectorySample {
  x: number;
  y: number;
  yawRad: number;
  s: number;           // 累计弧长 (m)
  t: number;           // 段内累计时间 (s)
  vRef: number;        // 规划线速度 (m/s)
  curvature: number;   // 局部 Menger 曲率 (1/m)
  vxWorld: number;     // 世界系 X 速度 (m/s)
  vyWorld: number;     // 世界系 Y 速度 (m/s)
  omegaRad: number;    // 近似角速度 (rad/s，仅在安全旋转区非零，窄道内严格为 0)
  safeRot: boolean;    // 处于 2027 场地允许安全旋转区块 (净空 >= 218mm)
  isRotating: boolean; // 该步长 |Δyaw| > 1e-4 正在执行边走边转
  wheelRpm: [number, number, number, number]; // [FL, FR, RL, RR] 理论 RPM
}

export interface TrajectoryPivotInfo {
  sampleIdx: number;      // 对应固件 ChassisPath_t.pivot_idx
  x: number;              // 定点转身中心世界 X (m)
  y: number;              // 定点转身中心世界 Y (m)
  startYawRad: number;    // 转身起始朝向 (rad)
  deltaYawRad: number;    // 有符号转角增量 (rad)
  endYawRad: number;      // 转身目标朝向 (rad)
  pauseTimeS: number;     // 消尽残余动量停顿 (0.02s)
  nominalRotTimeS: number;// 完整 S 曲线标称时长 T_rot = max(1.5*|Δyaw|/2.65, 0.35)
  blendExitU: number;     // 尾段提前出区归一化进度 u_exit (u >= 0.88 && 残余误差 <= 4°)
  effectiveTimeS: number; // 实际占用耗时 pauseTimeS + blendExitU * nominalRotTimeS
  enterTimeS: number;     // 抵达 pivot_idx 的段内时刻 (s)
  exitTimeS: number;      // 完成原地转身重新加速出区的段内时刻 (s)
}

export interface BuiltSegmentTrajectory {
  segmentId: string;
  samples: TrajectorySample[];
  totalLengthM: number;
  travelTimeS: number;   // 纯运动耗时（含中途定点原地转身 effectiveTimeS）
  totalTimeS: number;    // travelTimeS + dwellMs / 1000
  maxVelocityMps: number;
  maxCurvature: number;
  pureRotation: boolean;
  pivot: TrajectoryPivotInfo | null;
  valid: boolean;
  truncatedWaypoints: boolean;
}

export interface CollisionSampleInfo {
  sampleIndex: number;
  x: number;
  y: number;
  yawRad: number;
  clearanceMm: number; // < 0 表示侵入碰撞
  blockerName: string;
}

export interface SegmentCollisionReport {
  segmentId: string;
  isSafe: boolean;
  minClearanceMm: number;
  worstSample: CollisionSampleInfo | null;
  collisionSamples: CollisionSampleInfo[];
}

export type CanvasToolMode = 'select' | 'obstacle' | 'erase' | 'topoToggle' | 'target' | 'startPose';

export interface CanvasLayerVisibility {
  showTopology: boolean;
  showDilation: boolean;
  showSafeRotZone: boolean;
  showEnvelope: boolean;
  showRawAstar: boolean;
  showTelemetryTrail: boolean;
  colorMode: 'segment' | 'velocity';
}

export type RouteGroupTemplateId = 'full8_p1' | 'full8_p2' | 'batch1_4' | 'single1';

export type RouteGroupStructureId = 'full8' | 'batch1_4' | 'single1' | 'clone_active' | 'custom_sequence';

export type RouteActionMode = 'full' | 'scan_only' | 'chassis_only';

export type RouteOffsetPreset = 'inherit' | 'training' | 'national';

export type RouteObstaclePreset = 'none' | 'center_e' | 'dg_hi' | 'random2' | 'custom_edges';

export interface CreateRouteGroupSpec {
  name: string;
  structure: RouteGroupStructureId;
  startParking: ParkingId;
  /** 当 structure === 'custom_sequence' 时生效：按顺序经过的目标站点（起点为 startParking，1~16 段） */
  customStops: StationId[];
  maxVelMps: number;
  cornerRadiusM: number;
  actionMode: RouteActionMode;
  scanDwellMs: number;
  workDwellMs: number;
  plannerEngine: PlannerEngine;
  narrowCorridorPenalty: number;
  qrBoardYGrid: number;
  materialYGrid: number;
  offsetPreset: RouteOffsetPreset;
  obstaclePreset: RouteObstaclePreset;
  customBlockedEdges: TopoEdgeId[];
  /** 可选覆盖扫码与返航朝向（默认 180°） */
  overrideParkingYawDeg?: number;
}

export interface RouteGroupMetrics {
  groupId: string;
  totalLengthM: number;
  totalTravelTimeS: number;
  totalDwellTimeS: number;
  totalTimeS: number;
  minClearanceMm: number;
  unsafeSegmentCount: number;
  firstUnsafeSegIndex: number | null;
  lockedSegmentCount: number;
  connected: boolean;
  trajectories: BuiltSegmentTrajectory[];
  collisionReports: SegmentCollisionReport[];
  fingerprint: string;
}

export type HeaderExportMode = 'single' | 'bundle';

export interface RouteGroup {
  id: string;
  name: string;
  plannerEngine: PlannerEngine;
  narrowCorridorPenalty: number;
  startParking: ParkingId;
  qrBoardYGrid: number;
  materialYGrid?: number;
  stationOffsets?: StationOffsetsMap;
  startPoseOffset?: StartPoseOffset;
  missionConfig?: MissionGlobalConfig;
  blockedEdges: TopoEdgeId[];
  obstacles: DynamicObstacle[];
  segments: RouteSegmentConfig[];
}

export interface RouteProjectFile {
  schemaVersion: '2.0.0';
  exportedAt: string;
  field: {
    widthM: number;
    heightM: number;
    cellSizeM: number;
    carSizeM: number;
  };
  plannerEngine: PlannerEngine;
  narrowCorridorPenalty: number;
  startParking: ParkingId;
  qrBoardYGrid: number;
  materialYGrid?: number;
  stationOffsets?: StationOffsetsMap;
  startPoseOffset?: StartPoseOffset;
  missionConfig?: MissionGlobalConfig;
  blockedEdges: TopoEdgeId[];
  obstacles: DynamicObstacle[];
  segments: Omit<RouteSegmentConfig, 'rawAstarPath'>[];
}

export interface RouteGroupsProjectFile {
  schemaVersion: '3.0.0';
  exportedAt: string;
  field: {
    widthM: number;
    heightM: number;
    cellSizeM: number;
    carSizeM: number;
  };
  activeGroupId: string;
  groups: (Omit<RouteGroup, 'segments'> & {
    segments: Omit<RouteSegmentConfig, 'rawAstarPath'>[];
  })[];
}
