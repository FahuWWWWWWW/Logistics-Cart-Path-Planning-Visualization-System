// ==================== STM32H7 真实串口 JSON 协议类型 ====================
// 严格对齐 firmware/gcLogisticCar_h7/Task/T5_Comm/json_protocol.h & T0_VMS.c

export const PROTOCOL_VERSION = '1.0.0';

export type TxFrameType =
  | 'HEARTBEAT'
  | 'START'
  | 'SET_TARGET'
  | 'SET_PATH'
  | 'SET_OBSTACLES'
  | 'ROUTE_BEGIN'
  | 'ROUTE_SEG'
  | 'ROUTE_COMMIT'
  | 'ROUTE_CLEAR'
  | 'EMERGENCY_STOP'
  | 'REQ_STATUS'
  | 'REQ_BLACKBOX'
  | 'ARM_OFFSET'
  | 'TASK_CODE'
  | 'RESET'
  // 2027 启停区 CYQM 激光雷达维护与免拔线校准
  | 'LIDAR_CTRL'
  // 2027 手动遥控挪车与 SBUS 10 通道监视
  | 'MANUAL_VEL'
  | 'REQ_RC'
  // Phase 3/4 扩展帧（2.1 并联 SCARA 统一 JSON 控制已接入实机固件）
  | 'SCARA_CTRL'
  | 'SCARA_MOVE'
  | 'SCARA_ACTION'
  | 'FSM_CMD'
  | 'REQ_DIAG';

export type RxFrameType =
  | 'TELEMETRY'
  | 'STATUS'
  | 'BLACKBOX'
  | 'ACK'
  | 'ARRIVED'
  | 'ERROR'
  | 'GRABBED'
  | 'PLACED'
  | 'HEARTBEAT_ACK'
  | 'QR_RESULT'
  | 'TASK_CODE'
  | 'FIND_BLOCK'
  // 2027 启停区 CYQM 激光雷达扫障与维护校准协议帧
  | 'LIDAR_STATUS'
  | 'LIDAR_SCAN'
  | 'LIDAR_CALIB'
  // 2027 HT-10A SBUS 10 通道监视
  | 'RC_STATE'
  // Phase 3/4 扩展草案帧
  | 'SCARA_STATE'
  | 'FSM_STATE'
  | 'HW_DIAG';

/** 启停区 CYQM 激光雷达实时进度状态（H7 -> 上位机 LIDAR_STATUS） */
export interface LidarStatusData {
  stage: 'extending' | 'scanning' | 'locked' | 'fallback';
  frame: number;
  total: number;
  reason?: string;
}

/** START 指令可选启停区雷达参数（向后兼容旧版固件） */
export interface StartLidarOptions {
  lidar?: 0 | 1;
  servoMs?: number;
  timeoutMs?: number;
}

/** 赛前维护指令 LIDAR_CTRL 动作枚举 */
export type LidarCtrlAction = 'extend' | 'retract' | 'calibrate' | 'status';

/** 雷达单区持久化校准位姿快照 */
export interface LidarCalibZonePose {
  valid: boolean;
  xMm: number;
  yMm: number;
  headingDdeg: number;
}

/** H7 回报的雷达状态与两点校准结果帧 LIDAR_CALIB */
export interface LidarCalibData {
  ok: boolean;
  online: boolean;
  fw: string;
  curZone: 0 | 1 | 2;
  calibZone: 0 | 1 | 2;
  xMm: number;
  yMm: number;
  headingDdeg: number;
  residualMm: number;
  pairErrMm: number;
  z1: LidarCalibZonePose;
  z2: LidarCalibZonePose;
  servoExt: boolean;
  msg: string;
  receivedAtMs: number;
}

/** 工作台运行形态：PC 调试端（全功能编辑/无线串口固化/黑匣子复盘） vs Raspberry Pi 端侧（精简竞赛 HUD） */
export type WorkbenchRole = 'pc' | 'pi';

export interface BlackboxSegEntry {
  segIdx: number;
  pathLenMm: number;
  runMs: number;
  gateMs: number;
  alignMs: number;
  pivotMs: number;
  odomXMm: number;
  odomYMm: number;
  odomYawDeg: number;
  errXMm: number;
  errYMm: number;
  yawErrDeg: number;
  maxCteMm: number;
  battMv: number;
  hwtOk: boolean;
}

export interface BlackboxReport {
  valid: boolean;
  lap: number;
  grp: number;
  grpName: string;
  flash: boolean;
  locked: boolean;
  done: number;
  planned: number;
  finished: boolean;
  runMs: number;
  wallMs: number;
  segs: BlackboxSegEntry[];
  receivedAtMs: number;
}

export type FrameType = TxFrameType | RxFrameType | string;

export interface ProtocolFrame {
  ver: string;
  type: FrameType;
  seq: number;
  ts: number;
  data: Record<string, any>;
}

export interface SerialConfig {
  baudRate: number;
  dataBits: 7 | 8;
  stopBits: 1 | 2;
  parity: 'none' | 'even' | 'odd';
}

export type SerialTransportMode = 'webserial' | 'ws-bridge' | 'local-mock';

export interface MockFaultConfig {
  dropAck: boolean;
  latencyMs: number;
  lowBattery: boolean;
  corruptNextFrame: boolean;
  overTemp?: boolean;
  stallWheel?: boolean;
}

export interface BridgePortInfo {
  path: string;
  manufacturer: string;
  friendlyName: string;
  vendorId?: string;
  productId?: string;
  serialNumber?: string;
}

export interface BridgeMeta {
  driver: string;
  remoteOpen: boolean;
  remotePort: string | null;
  clients: number;
  reconnecting?: boolean;
  targetPort?: string | null;
  /** 多端协同主控锁状态（1 写主控 + N 只读围观） */
  clientId?: string | null;
  isController?: boolean;
  controllerId?: string | null;
  controllerRole?: 'pi' | 'pc' | null;
  controllerLabel?: string | null;
}

export interface RouteStoreUpdateNotice {
  rev: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface LogEntry {
  id: number;
  timestamp: string;
  direction: 'RX' | 'TX' | 'SYS';
  frameType?: string;
  summary: string;
  raw: string;
}

/** 对应 T0_VMS.c 10Hz 推流的 TELEMETRY 帧 */
export interface TelemetryState {
  connected: boolean;
  lastUpdateMs: number;
  busVoltage: number;       // 总线电压 (V)
  matchPhase: number;       // 0=INIT, 1=READY, 2=RUNNING, 3=ERROR
  picked: number;
  placed: number;
  odomX: number;            // 世界 X (m)
  odomY: number;            // 世界 Y (m)
  yawDeg: number;           // 双 IMU 融合航向角 (°)
  hasPose: boolean;
  rcOnline: boolean;        // HT-10A SBUS 接收机在线状态
  rcMode: RcControlMode;    // 控制归属模式 (RC_ESTOP > RC_MANUAL > AUTO/HOST_MANUAL)
}

/** 2.1 并联 SCARA 控制轴选择（L=左轴 / R=右轴 / B=双轴） */
export type ScaraCtrlAxis = 'L' | 'R' | 'B';

/** 2.1 并联 SCARA 统一 JSON 下行控制动作枚举（SCARA_CTRL.data.action） */
export type ScaraCtrlAction =
  | 'status'
  | 'disable'
  | 'clear_err'
  | 'stop'
  | 'enable'
  | 'jog'
  | 'goto'
  | 'xy'
  | 'fold'
  | 'unfold'
  | 'save_zero'
  | 'set_zoff'
  | 'set_pid'
  | 'run_action'
  | 'tray'
  | 'lift'
  | 'grip';

/** 2.1 并联 SCARA 下行控制参数（对齐 H7 json_protocol_dispatch.c SCARA_CTRL 契约） */
export interface ScaraCtrlParams {
  action: ScaraCtrlAction;
  axis?: ScaraCtrlAxis;
  deg?: number;
  durS?: number;
  lDeg?: number;
  rDeg?: number;
  xMm?: number;
  yMm?: number;
  zMm?: number;
  open?: boolean;
  confirm?: 0 | 1;
  kp?: number;
  kd?: number;
  ki?: number;
  actionId?: number;
  slot?: 0 | 1 | 2 | 3;
  moveMs?: number;
}

export const SCARA_FSM_LABELS: Record<number, { label: string; tone: 'neutral' | 'success' | 'cyan' | 'warning' | 'danger' }> = {
  0: { label: 'INIT', tone: 'neutral' },
  1: { label: 'DISABLED', tone: 'warning' },
  2: { label: 'HOLD', tone: 'success' },
  3: { label: 'MOVING', tone: 'cyan' },
  4: { label: 'BENCH', tone: 'cyan' },
  5: { label: 'FAULT', tone: 'danger' },
};

export const SCARA_RES_LABELS: Record<number, string> = {
  0: 'OK',
  1: '电机离线',
  2: '未使能',
  3: '故障锁止',
  4: '写零需失能+确认',
  5: '逆解/碰撞预检拒绝',
  6: '200Hz 防撞软墙拦截',
};

export const SCARA_FAULT_LABELS: Record<number, string> = {
  0: 'OK',
  1: '左电机离线',
  2: '右电机离线',
  3: '左电机故障',
  4: '右电机故障',
  5: '电机过温',
  6: '母线欠压',
};

export const SCARA_ONBOARD_ACTIONS: ReadonlyArray<{ id: 0 | 1 | 2 | 3; label: string; code: string }> = [
  { id: 0, label: '转盘抓', code: 'pick_turntable' },
  { id: 1, label: '复抓L1', code: 'place_recover_l1' },
  { id: 2, label: '地面L1', code: 'place_ground_l1' },
  { id: 3, label: '码垛L2', code: 'place_stack_l2' },
];

/** 并联 SCARA 机械臂实时状态（5Hz 自动推送或 SCARA_CTRL(status) 触发回推） */
export interface ScaraState {
  j1Deg: number;
  j2Deg: number;
  zMm: number;
  xMm: number;
  yMm: number;
  gripperOpen: boolean;
  homed: boolean;
  busy: boolean;
  faultCode: number;
  // 2.1 双达妙 + 270° 储物盘扩展诊断字段（向后兼容旧帧）
  fsm: number;
  lastRes: number;
  onlineL: boolean;
  onlineR: boolean;
  enL: boolean;
  enR: boolean;
  stateL: number;
  stateR: number;
  tauL: number;
  tauR: number;
  errL: number;
  errR: number;
  tempL: number;
  tempR: number;
  kp: number;
  kd: number;
  ki: number;
  zoffL: number;
  zoffR: number;
  trayDeg: number;
  foldedSafe: boolean;
  guardHit: boolean;
  actionId: number;
  actionEtaS: number;
  updatedAtMs: number;
}

/** 草案：整车赛场状态机联锁状态（Phase 4 对接） */
export interface FsmState {
  state: string;
  stepIdx: number;
  subStep: string;
  blockedBy: string;
  elapsedMs: number;
  errorMsg: string;
  updatedAtMs: number;
}

/** 草案：硬件传感器实时诊断快照（Phase 4 对接） */
export interface HardwareDiagState {
  battV: number;
  imuTempC: number;
  hwtOnline: boolean;
  wheelRpm: [number, number, number, number];
  wheelCurrMa: [number, number, number, number];
  armTempC: number;
  faultFlags: number;
  updatedAtMs: number;
}

/** 底盘手动速度遥控坐标系：车体有头系 / 场地无头系 */
export type ManualVelFrame = 'body' | 'field';

/** 控制归属权模式（优先级：RC_ESTOP > RC_MANUAL > AUTO / HOST_MANUAL） */
export type RcControlMode = 'AUTO' | 'RC_MANUAL' | 'RC_ESTOP' | 'HOST_MANUAL';

/** HT-10A SBUS 10 通道实时监视快照（REQ_RC → RC_STATE） */
export interface RcStateData {
  online: boolean;
  failsafe: boolean;
  rxInv: boolean;
  frames: number;
  mode: RcControlMode;
  frame: ManualVelFrame;
  speedPct: number;
  ch: number[];
  updatedAtMs: number;
}

export interface AckPayload {
  seq: number;
  status: number; // 0=OK, 1=ERROR
  msg: string;
  ok: boolean;
}

export interface ProtocolDocItem {
  type: string;
  direction: 'TX' | 'RX';
  name: string;
  firmwareSource: string;
  description: string;
  fields: { field: string; type: string; required: boolean; desc: string }[];
  example: string;
}

export const MATCH_PHASE_LABELS: Record<number, { label: string; color: string }> = {
  0: { label: '初始化', color: '#94a3b8' },
  1: { label: '就绪待命', color: '#22c55e' },
  2: { label: '运行中', color: '#3b82f6' },
  3: { label: '异常/保护', color: '#ef4444' },
};

export const STM32_PROTOCOL_DOCS: ProtocolDocItem[] = [
  {
    type: 'SET_PATH',
    direction: 'TX',
    name: '下发米制多航点路径',
    firmwareSource: 'json_protocol_dispatch.c:115',
    description: '发送稀疏物理世界坐标航点 (m / rad)，下位机自动执行共线抽稀 → 二阶贝塞尔圆角 → 50Hz 全向 Pure Pursuit 跟踪。',
    fields: [
      { field: 'waypoints', type: '{x,y,theta?}[]', required: true, desc: '米制世界坐标航点（≤63点，原点左下角）' },
      { field: 'corner_radius', type: 'number', required: false, desc: '拐角贝塞尔圆角半径 (m)，默认 0.16' },
      { field: 'max_speed', type: 'number', required: false, desc: '最大巡航线速度 (m/s)，默认 0.88' },
      { field: 'step_index', type: 'number', required: false, desc: '赛程段号 (0~7，用于日志追踪)' },
      { field: 'step_name', type: 'string', required: false, desc: '赛程段名' },
    ],
    example: '{"ver":"1.0.0","type":"SET_PATH","seq":1,"ts":1700000000,"data":{"waypoints":[{"x":2.080,"y":0.250},{"x":1.200,"y":0.250,"theta":3.1416}],"corner_radius":0.16,"max_speed":0.88,"step_index":0,"step_name":"启停区 → 二维码区"}}',
  },
  {
    type: 'SET_TARGET',
    direction: 'TX',
    name: '下发米制单目标位姿',
    firmwareSource: 'json_protocol_dispatch.c:67',
    description: '调用 T7_SetTargetPose() 让小车直线前往指定世界坐标并精对齐朝向。',
    fields: [
      { field: 'x', type: 'number', required: true, desc: '目标世界 X (m)' },
      { field: 'y', type: 'number', required: true, desc: '目标世界 Y (m)' },
      { field: 'theta', type: 'number', required: false, desc: '目标朝向 (rad)，省略时保持当前航向' },
    ],
    example: '{"ver":"1.0.0","type":"SET_TARGET","seq":2,"ts":1700000000,"data":{"x":1.235,"y":2.050,"theta":1.5708}}',
  },
  {
    type: 'EMERGENCY_STOP',
    direction: 'TX',
    name: '底盘紧急制动',
    firmwareSource: 'json_protocol_dispatch.c:206',
    description: '最高优先级立即调用 Chassis_EStop() 切断四轮运动输出。',
    fields: [],
    example: '{"ver":"1.0.0","type":"EMERGENCY_STOP","seq":3,"ts":1700000000,"data":{}}',
  },
  {
    type: 'START',
    direction: 'TX',
    name: '触发比赛启动 / 板端切组发车',
    firmwareSource: 'json_protocol_dispatch.c:42',
    description: '调用 VMS_TriggerStart() 将下位机状态从 READY 切入 RUNNING；若携带可选 route_idx，发车前自动切换对应多路线组并重置该组启停区里程计与双 IMU 零偏。',
    fields: [
      { field: 'parking', type: '1|2', required: false, desc: '出发启停区编号（1=右下 180°，2=左下 180°）' },
      { field: 'route_idx', type: 'number', required: false, desc: '多路线合集组索引 (0..N-1)，发车前自动切组对齐位姿' },
    ],
    example: '{"ver":"1.0.0","type":"START","seq":4,"ts":1700000000,"data":{"parking":1,"route_idx":0}}',
  },
  {
    type: 'REQ_STATUS',
    direction: 'TX',
    name: '查询里程计位姿',
    firmwareSource: 'json_protocol_dispatch.c:219',
    description: '请求下位机立即回复一帧 STATUS 报文。',
    fields: [],
    example: '{"ver":"1.0.0","type":"REQ_STATUS","seq":5,"ts":1700000000,"data":{}}',
  },
  {
    type: 'HEARTBEAT',
    direction: 'TX',
    name: '链路心跳包',
    firmwareSource: 'json_protocol_dispatch.c:31',
    description: '1Hz 周期保活并点亮下位机通信 LED，回复 ACK("pong")。',
    fields: [],
    example: '{"ver":"1.0.0","type":"HEARTBEAT","seq":6,"ts":1700000000,"data":{}}',
  },
  {
    type: 'RESET',
    direction: 'TX',
    name: '复位通信/状态',
    firmwareSource: 'json_protocol_dispatch.c:229',
    description: '复位下位机异常标记并回复 ACK。',
    fields: [],
    example: '{"ver":"1.0.0","type":"RESET","seq":7,"ts":1700000000,"data":{}}',
  },
  {
    type: 'ROUTE_BEGIN',
    direction: 'TX',
    name: '开始固化路线至 W25Q64 Flash',
    firmwareSource: 'json_protocol_dispatch.c (W25Q64 0x010000)',
    description: '5 秒免编译换图第 1 步：声明本次固化路线名称、发车启停区与总段数 (1~16)，下位机进入原子事务接收态。',
    fields: [
      { field: 'name', type: 'string', required: true, desc: '路线名称（≤30 字符）' },
      { field: 'parking', type: '1|2', required: true, desc: '出发启停区（1=右下，2=左下）' },
      { field: 'start_x', type: 'number', required: true, desc: '初始发车世界 X (m)' },
      { field: 'start_y', type: 'number', required: true, desc: '初始发车世界 Y (m)' },
      { field: 'start_yaw', type: 'number', required: true, desc: '初始发车航向 (rad)' },
      { field: 'seg_count', type: 'number', required: true, desc: '总段数 (1..16)' },
    ],
    example: '{"ver":"1.0.0","type":"ROUTE_BEGIN","seq":8,"ts":1700000000,"data":{"name":"P1 STD (8段)","parking":1,"start_x":2.25,"start_y":0.15,"start_yaw":3.1416,"seg_count":8}}',
  },
  {
    type: 'ROUTE_SEG',
    direction: 'TX',
    name: '写入单段路线到 Flash 事务缓冲',
    firmwareSource: 'json_protocol_dispatch.c (W25Q64)',
    description: '5 秒免编译换图第 2 步：按序下发第 idx 段 (0..seg_count-1) 稀疏航点、圆角、限速、目标朝向与动作码。',
    fields: [
      { field: 'idx', type: 'number', required: true, desc: '段索引 (0..seg_count-1)' },
      { field: 'radius', type: 'number', required: true, desc: '拐角贝塞尔圆角半径 (m)' },
      { field: 'max_vel', type: 'number', required: true, desc: '最大巡航线速度 (m/s)' },
      { field: 'goal_yaw', type: 'number', required: true, desc: '目标终点朝向 (rad)' },
      { field: 'dwell_ms', type: 'number', required: true, desc: '到达停留/作业时长 (ms)' },
      { field: 'action', type: 'number', required: true, desc: 'PresetAction_t 枚举值 (0..8)' },
      { field: 'waypoints', type: '{x,y,theta?}[]', required: true, desc: '目标稀疏航点数组（不含起点，末点含 theta）' },
    ],
    example: '{"ver":"1.0.0","type":"ROUTE_SEG","seq":9,"ts":1700000000,"data":{"idx":0,"radius":0.16,"max_vel":0.88,"goal_yaw":3.1416,"dwell_ms":800,"action":1,"waypoints":[{"x":2.08,"y":0.25},{"x":1.2,"y":0.25,"theta":3.1416}]}}',
  },
  {
    type: 'ROUTE_COMMIT',
    direction: 'TX',
    name: '提交并写入 W25Q64 Flash 扇区',
    firmwareSource: 'json_protocol_dispatch.c (RTF1 + CRC32)',
    description: '5 秒免编译换图第 3 步：校验段数完整性并带 Magic "RTF1" + CRC32 持久化至 0x010000，上电自动作为组 0 加载（原内置 .h 顺延为组 1..N）。',
    fields: [],
    example: '{"ver":"1.0.0","type":"ROUTE_COMMIT","seq":10,"ts":1700000000,"data":{}}',
  },
  {
    type: 'ROUTE_CLEAR',
    direction: 'TX',
    name: '清空 W25Q64 Flash 自定义路线',
    firmwareSource: 'json_protocol_dispatch.c (W25Q64)',
    description: '擦除 0x010000 扇区自定义路线，恢复固件编译内置多路线组索引 0..N-1。',
    fields: [],
    example: '{"ver":"1.0.0","type":"ROUTE_CLEAR","seq":11,"ts":1700000000,"data":{}}',
  },
  {
    type: 'REQ_BLACKBOX',
    direction: 'TX',
    name: '拉取 MCU 最近一圈黑匣子报告',
    firmwareSource: 'json_protocol_dispatch.c',
    description: '主动请求下位机回传最近一圈 1~16 段实车定量黑匣子（下位机完赛时亦会主动推送 BLACKBOX 帧）。',
    fields: [],
    example: '{"ver":"1.0.0","type":"REQ_BLACKBOX","seq":12,"ts":1700000000,"data":{}}',
  },
  {
    type: 'BLACKBOX',
    direction: 'RX',
    name: 'MCU 赛程黑匣子定量报告',
    firmwareSource: 'chassis_route_runner.c',
    description: '返回最近一圈（1~16 段）的路线组来源、Flash 标识、防误触锁状态、总耗时及逐段里程/门控/对齐/原地转/末端误差/最大 CTE/电压/HWT101 状态。',
    fields: [
      { field: 'lap / grp / grp_name', type: 'number / string', required: true, desc: '圈次、生效路线组索引与名称' },
      { field: 'flash / locked', type: '0|1 / boolean', required: true, desc: '是否来自 W25Q64 Flash、赛前长按 USR_KEY 防误触锁定态' },
      { field: 'done / planned / fin', type: 'number / 0|1', required: true, desc: '已完成段数 / 计划段数 / 是否完赛（固件字段为 fin，上位机同时兼容 finished）' },
      { field: 'run_ms / wall_ms', type: 'number', required: true, desc: '纯运动总耗时 (ms) 与含作业总墙钟耗时 (ms)' },
      { field: 'segs', type: 'array[15][]', required: true, desc: '每段紧凑数组 [seg,len_mm,run,gate,align,pivot,ox,oy,oyaw_0.1deg,ex,ey,dyaw_0.1deg,cte,batt_mv,hwt]' },
    ],
    example: '{"ver":"1.0.0","type":"BLACKBOX","seq":0,"ts":52000,"data":{"valid":1,"lap":1,"grp":0,"grp_name":"P1 STD (8段)","flash":0,"locked":0,"done":8,"planned":8,"fin":1,"run_ms":34210,"wall_ms":49010,"segs":[[0,1070,2380,0,180,0,1202,251,1801,2,1,1,11,24150,1]]}}',
  },
  {
    type: 'TELEMETRY',
    direction: 'RX',
    name: '10Hz 系统遥测推流',
    firmwareSource: 'T0_VMS.c:110-144',
    description: '下位机每 100ms 主动上报总线电压、比赛阶段、夹放计数及双 IMU + 编码器融合世界位姿。',
    fields: [
      { field: 'vol', type: 'number', required: true, desc: '电池总线电压 (V)，<21.6V 触发欠压告警' },
      { field: 'match_phase', type: '0..3', required: true, desc: '0=INIT, 1=READY, 2=RUNNING, 3=ERROR' },
      { field: 'picked', type: 'number', required: true, desc: '已夹取物料计数' },
      { field: 'placed', type: 'number', required: true, desc: '已放置物料计数' },
      { field: 'odom_x', type: 'number', required: true, desc: '世界 X 坐标 (m)' },
      { field: 'odom_y', type: 'number', required: true, desc: '世界 Y 坐标 (m)' },
      { field: 'yaw', type: 'number', required: true, desc: '融合航向角 (°，CCW 为正)' },
      { field: 'rc_online', type: '0|1', required: false, desc: 'HT-10A SBUS 接收机是否在线（兼容旧版缺省为 0）' },
      { field: 'rc_mode', type: 'string', required: false, desc: 'AUTO | HOST_MANUAL | RC_MANUAL | RC_ESTOP' },
    ],
    example: '{"ver":"1.0.0","type":"TELEMETRY","seq":0,"ts":12345,"data":{"vol":24.12,"match_phase":1,"picked":0,"placed":0,"odom_x":2.250,"odom_y":0.150,"yaw":180.000,"rc_online":0,"rc_mode":"AUTO"}}',
  },
  {
    type: 'STATUS',
    direction: 'RX',
    name: '单次位姿应答',
    firmwareSource: 'json_protocol.c:179',
    description: '响应 REQ_STATUS 返回当前世界系米制位姿。',
    fields: [
      { field: 'x', type: 'number', required: true, desc: '世界 X (m)' },
      { field: 'y', type: 'number', required: true, desc: '世界 Y (m)' },
      { field: 'theta', type: 'number', required: true, desc: '航向角 (rad)' },
      { field: 'yaw', type: 'number', required: true, desc: '航向角 (°)' },
    ],
    example: '{"ver":"1.0.0","type":"STATUS","seq":5,"ts":12500,"data":{"x":2.130,"y":1.200,"theta":0.0000,"yaw":0.0}}',
  },
  {
    type: 'ACK',
    direction: 'RX',
    name: '指令执行确认',
    firmwareSource: 'json_protocol.c:172',
    description: '下位机对每条 TX 指令的同步回执，status=0 表示成功，1 表示拒绝或失败。',
    fields: [
      { field: 'status', type: '0|1', required: true, desc: '0=JSON_STATUS_OK, 1=JSON_STATUS_ERROR' },
      { field: 'msg', type: 'string', required: true, desc: '说明文本（如 path accepted / path busy or invalid）' },
    ],
    example: '{"ver":"1.0.0","type":"ACK","seq":1,"ts":12600,"data":{"status":0,"msg":"path accepted"}}',
  },
  {
    type: 'ARRIVED',
    direction: 'RX',
    name: '路径段到达事件',
    firmwareSource: 'chassis_motion_task.c:243',
    description: '下位机完成当前轨迹并精停稳态后上报，上位机整圈联调状态机与实车误差复盘录包据此切段。',
    fields: [
      { field: 'step', type: 'number', required: false, desc: '已完成段序号' },
      { field: 'x', type: 'number', required: false, desc: '到达 X (m)' },
      { field: 'y', type: 'number', required: false, desc: '到达 Y (m)' },
      { field: 'yaw', type: 'number', required: false, desc: '到达航向 (°)' },
    ],
    example: '{"ver":"1.0.0","type":"ARRIVED","seq":1,"ts":18200,"data":{"step":2,"x":0.350,"y":1.185,"yaw":180.0}}',
  },
  {
    type: 'TASK_CODE',
    direction: 'TX',
    name: '2027 四组任务码直通下发',
    firmwareSource: 'json_protocol_dispatch.c:handle_task_code',
    description: '独立二维码模块串口（9600 纯 ASCII）扫到合法四组任务码（组1/3物块颜色 1..6、组2/4放置位号 1..3 全排列）后，后端串口桥自动向 H7 必达下发（400ms×3 ACK 重发 + 迟连自动补发）；H7 校验通过后须回传含 ref_seq 与 cmd:"TASK_CODE" 的 ACK。',
    fields: [
      { field: 'code', type: 'string', required: true, desc: '标准化任务码字符串（组1/3 ∈ 1..6 互不重复，组2/4 为 1..3 全排列）' },
      { field: 'groups', type: 'number[4]', required: false, desc: '四组整数 [156, 123, 516, 231]' },
      { field: 'digits', type: 'number[4][3]', required: false, desc: '4×3 二维数字数组（H7 优先直读，零字符串解析）' },
    ],
    example: '{"ver":"1.0","type":"TASK_CODE","seq":7001,"ts":1700000000,"data":{"code":"156+123+516+231","groups":[156,123,516,231],"digits":[[1,5,6],[1,2,3],[5,1,6],[2,3,1]]}}',
  },
  {
    type: 'ARM_OFFSET',
    direction: 'TX',
    name: '并联 SCARA 视觉偏置下发',
    firmwareSource: 'json_protocol_dispatch.c:342',
    description: '向 H7 下发视觉识别到的物料/圆环相对末端中心物理偏移 (mm)，解除 T7 阻塞等待；若目标未检测到，发送 {"found":false} 立即唤醒 T7 重试。',
    fields: [
      { field: 'found', type: 'boolean', required: false, desc: 'true=有效偏置；false=未识别到目标（立即唤醒重试）' },
      { field: 'dx_mm', type: 'number', required: false, desc: '并联 SCARA X 方向偏置 (mm)' },
      { field: 'dy_mm', type: 'number', required: false, desc: '并联 SCARA Y 方向偏置 (mm)' },
    ],
    example: '{"ver":"1.0.0","type":"ARM_OFFSET","seq":13,"ts":1700000000,"data":{"found":true,"dx_mm":4.5,"dy_mm":-2.0}}',
  },
  {
    type: 'QR_RESULT',
    direction: 'RX',
    name: 'MCU 二维码结果回传（兼容保留）',
    firmwareSource: 'T0_VMS_Actions.c:522',
    description: '若固件侧主动上报扫码或回显任务码，上位机同样兼容解析并刷新界面。',
    fields: [
      { field: 'code', type: 'string', required: true, desc: '2027 任务码字符串（亦兼容 raw / text 字段）' },
    ],
    example: '{"ver":"1.0.0","type":"QR_RESULT","seq":1,"ts":20500,"data":{"code":"156+123+516+231"}}',
  },
  {
    type: 'SCARA_MOVE',
    direction: 'TX',
    name: '[草案] 并联 SCARA 末端/关节示教运动',
    firmwareSource: 'Phase 3 草案（MOCK://STM32H7 已支持）',
    description: '控制 SCARA 移动到指定末端坐标 (x_mm, y_mm, z_mm) 或关节角 (j1_deg, j2_deg)，用于视觉手眼标定与点位示教。',
    fields: [
      { field: 'x_mm / y_mm / z_mm', type: 'number', required: false, desc: '末端笛卡尔坐标 (mm)' },
      { field: 'j1_deg / j2_deg', type: 'number', required: false, desc: '关节角模式 (°)' },
      { field: 'speed', type: 'number', required: false, desc: '运动速度百分比 (10..100)' },
    ],
    example: '{"ver":"1.0.0","type":"SCARA_MOVE","seq":20,"ts":1700000000,"data":{"x_mm":120.0,"y_mm":45.0,"z_mm":80.0,"speed":60}}',
  },
  {
    type: 'SCARA_ACTION',
    direction: 'TX',
    name: '[草案] 并联 SCARA 动作与夹爪命令',
    firmwareSource: 'Phase 3 草案（MOCK://STM32H7 已支持）',
    description: '执行回零、开合夹爪或标准抓取/放置测试动作。',
    fields: [
      { field: 'cmd', type: 'string', required: true, desc: 'HOME | GRIP_OPEN | GRIP_CLOSE | PICK_TEST | PLACE_TEST' },
      { field: 'slot', type: 'number', required: false, desc: '目标槽位/料位编号 (0..5)' },
    ],
    example: '{"ver":"1.0.0","type":"SCARA_ACTION","seq":21,"ts":1700000000,"data":{"cmd":"HOME"}}',
  },
  {
    type: 'SCARA_STATE',
    direction: 'RX',
    name: '[草案] 并联 SCARA 实时状态回传',
    firmwareSource: 'Phase 3 草案（MOCK://STM32H7 已支持）',
    description: '上报机械臂当前关节角、末端坐标、夹爪开合、回零与故障状态。',
    fields: [
      { field: 'x_mm / y_mm / z_mm', type: 'number', required: true, desc: '末端坐标 (mm)' },
      { field: 'j1_deg / j2_deg', type: 'number', required: true, desc: '当前关节角 (°)' },
      { field: 'gripper_open / homed / busy', type: 'boolean', required: true, desc: '夹爪开合 / 已回零 / 运动中' },
    ],
    example: '{"ver":"1.0.0","type":"SCARA_STATE","seq":0,"ts":1700000000,"data":{"x_mm":120,"y_mm":45,"z_mm":80,"j1_deg":32.5,"j2_deg":-48.2,"gripper_open":true,"homed":true,"busy":false,"fault_code":0}}',
  },
  {
    type: 'FSM_STATE',
    direction: 'RX',
    name: '[草案] 整车赛场状态机联锁状态',
    firmwareSource: 'Phase 4 草案（MOCK://STM32H7 已支持）',
    description: '上报底盘 ↔ 视觉 ↔ 机械臂联锁当前状态、阻塞原因与耗时，供赛场故障定位。',
    fields: [
      { field: 'state', type: 'string', required: true, desc: '主状态（IDLE / NAVIGATING / VISION_ALIGN / ARM_PICK / ARM_PLACE / FAULT）' },
      { field: 'step_idx / sub_step', type: 'number / string', required: true, desc: '当前赛程段号与子步骤描述' },
      { field: 'blocked_by', type: 'string', required: false, desc: '当前等待/阻塞条件（如 WAIT_ARM_OFFSET / WAIT_ARRIVED）' },
    ],
    example: '{"ver":"1.0.0","type":"FSM_STATE","seq":0,"ts":1700000000,"data":{"state":"VISION_ALIGN","step_idx":2,"sub_step":"等待转盘触发","blocked_by":"WAIT_ARM_OFFSET","elapsed_ms":1420}}',
  },
  {
    type: 'HW_DIAG',
    direction: 'RX',
    name: '[草案] 硬件传感器实时诊断快照',
    firmwareSource: 'Phase 4 草案（MOCK://STM32H7 已支持）',
    description: '响应 REQ_DIAG 或按需推送电池、IMU 温度、HWT101 在线态、四轮转速与电流及故障位图。',
    fields: [
      { field: 'batt_v / imu_temp_c / hwt_ok', type: 'number / number / boolean', required: true, desc: '电压 (V) / IMU 温度 (°C) / HWT101 在线' },
      { field: 'wheel_rpm / wheel_curr_ma', type: 'number[4]', required: true, desc: '四轮麦轮实时转速 (RPM) 与电流 (mA)' },
      { field: 'fault_flags', type: 'number', required: false, desc: '硬件故障位图 (0=正常)' },
    ],
    example: '{"ver":"1.0.0","type":"HW_DIAG","seq":0,"ts":1700000000,"data":{"batt_v":24.18,"imu_temp_c":36.4,"hwt_ok":true,"wheel_rpm":[0,0,0,0],"wheel_curr_ma":[120,115,118,122],"arm_temp_c":33.0,"fault_flags":0}}',
  },
  {
    type: 'MANUAL_VEL',
    direction: 'TX',
    name: '底盘手动速度遥控 (WASD)',
    firmwareSource: 'json_protocol_dispatch.c',
    description: '按 10~15Hz 持续发送底盘手动目标速度（带 300ms 看门狗超时刹停），松键补发全零停车。正常静默不回 ACK；若处于自动跑图或硬件遥控器接管态则回 manual_vel_blocked。',
    fields: [
      { field: 'vx / vy', type: 'number', required: true, desc: '线速度 (m/s)，|vx|≤1.00，|vy|≤0.68' },
      { field: 'wz', type: 'number', required: true, desc: '角速度 (rad/s)，|wz|≤2.40，逆时针为正' },
      { field: 'frame', type: '"body" | "field"', required: false, desc: '车体有头系 / 场地无头系（默认 body）' },
      { field: 'ttl_ms', type: 'number', required: false, desc: '断线自动刹停看门狗 (ms)，默认 300' },
    ],
    example: '{"ver":"1.0.0","type":"MANUAL_VEL","seq":1,"ts":1798600000000,"data":{"vx":0.35,"vy":0.00,"wz":0.00,"frame":"body","ttl_ms":300}}',
  },
  {
    type: 'REQ_RC',
    direction: 'TX',
    name: '查询 SBUS 遥控器 10 通道状态',
    firmwareSource: 'json_protocol_dispatch.c',
    description: '请求 STM32H7 立即回报一帧 RC_STATE（只读围观端也可安全查询）。',
    fields: [],
    example: '{"ver":"1.0.0","type":"REQ_RC","seq":1,"ts":1798600000000,"data":{}}',
  },
  {
    type: 'RC_STATE',
    direction: 'RX',
    name: 'HT-10A SBUS 10 通道快照',
    firmwareSource: 'json_protocol_dispatch.c',
    description: '回报 SBUS-A 接收机在线状态、失控保护、反相标志、累计帧数、驾驶模式与 CH1~CH10 原始值 (172~1811)。',
    fields: [
      { field: 'online / failsafe / rx_inv', type: '0 | 1', required: true, desc: '在线 / 失控保护 / 信号反相' },
      { field: 'mode / frame / speed_pct', type: 'string / string / number', required: true, desc: 'AUTO | HOST_MANUAL | RC_MANUAL | RC_ESTOP 模式、坐标系与速度挡位%' },
      { field: 'ch', type: 'number[10]', required: true, desc: 'CH1~CH10 原始 SBUS 通道值' },
    ],
    example: '{"ver":"1.0.0","type":"RC_STATE","seq":1,"ts":12345,"data":{"online":1,"failsafe":0,"rx_inv":0,"frames":120,"mode":"AUTO","frame":"body","speed_pct":45,"ch":[992,992,172,992,172,992,172,172,880,172]}}',
  },
];
