// ==================== STM32H7 真实串口 JSON 协议类型 ====================
// 严格对齐 firmware/gcLogisticCar_h7/Task/T5_Comm/json_protocol.h & T0_VMS.c

export const PROTOCOL_VERSION = '1.0.0';

export type TxFrameType =
  | 'HEARTBEAT'
  | 'START'
  | 'SET_TARGET'
  | 'SET_PATH'
  | 'SET_OBSTACLES'
  | 'EMERGENCY_STOP'
  | 'REQ_STATUS'
  | 'RESET';

export type RxFrameType =
  | 'TELEMETRY'
  | 'STATUS'
  | 'ACK'
  | 'ARRIVED'
  | 'ERROR'
  | 'GRABBED'
  | 'PLACED'
  | 'HEARTBEAT_ACK'
  | 'QR_RESULT'
  | 'TASK_CODE'
  | 'FIND_BLOCK';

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

export type SerialTransportMode = 'webserial' | 'ws-bridge';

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
    ],
    example: '{"ver":"1.0.0","type":"TELEMETRY","seq":0,"ts":12345,"data":{"vol":24.12,"match_phase":1,"picked":0,"placed":0,"odom_x":2.250,"odom_y":0.150,"yaw":180.000}}',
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
    example: '{"ver":"1.0.0","type":"STATUS","seq":5,"ts":12500,"data":{"x":2.180,"y":1.175,"theta":0.0000,"yaw":0.0}}',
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
    type: 'TASK_CODE / QR_RESULT',
    direction: 'RX',
    name: '2027 二维码任务码上报',
    firmwareSource: 'T0_VMS_Actions.c:472',
    description: 'MCU 扫码完成后通过 USB 上报 2027 标准四组三位数任务码（ABC+DEF+GHI+JKL：6色+环位），自动刷新赛场监控 HUD。',
    fields: [
      { field: 'code', type: 'string', required: true, desc: '2027 任务码字符串（亦兼容 raw / text 字段）' },
    ],
    example: '{"ver":"1.0.0","type":"QR_RESULT","seq":1,"ts":20500,"data":{"code":"143+123+265+312"}}',
  },
];
