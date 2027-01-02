import {
  AckPayload,
  BlackboxReport,
  BlackboxSegEntry,
  FsmState,
  HardwareDiagState,
  LidarCalibData,
  LidarCalibZonePose,
  LidarStatusData,
  ManualVelFrame,
  PROTOCOL_VERSION,
  ProtocolFrame,
  RcControlMode,
  RcStateData,
  ScaraState,
  TelemetryState,
} from '../types/protocol';
import type { CyqmLidarObstacleRaw, CyqmLidarScanPayload } from './cyqmLidar';

export const MAX_PROTOCOL_LINE_BYTES = 2048;

export const MANUAL_VEL_LIMITS = {
  MAX_VX: 1.0,
  MAX_VY: 0.68,
  MAX_WZ: 2.4,
} as const;

export const SCARA_PID_LIMITS = {
  MAX_KP: 80.0,
  MAX_KD: 4.5,
  MAX_KI: 5.0,
} as const;

const SCARA_CTRL_ACTIONS = new Set([
  'status',
  'disable',
  'clear_err',
  'stop',
  'enable',
  'jog',
  'goto',
  'xy',
  'fold',
  'unfold',
  'save_zero',
  'set_zoff',
  'set_pid',
  'run_action',
  'tray',
  'lift',
  'grip',
]);

/** 判断 SCARA_CTRL 动作是否属于安全/查询类（含 RC 接管态与只读围观态始终放行） */
export function isScaraSafeCtrlAction(action: string): boolean {
  return action === 'status' || action === 'disable' || action === 'clear_err' || action === 'stop';
}

export interface ParsedProtocolLine {
  ok: boolean;
  frame: ProtocolFrame | null;
  warnings: string[];
  raw: string;
}

export function finiteNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function safeBool(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value !== 0 : fallback;
  if (typeof value === 'string') {
    const low = value.trim().toLowerCase();
    if (low === 'true' || low === '1') return true;
    if (low === 'false' || low === '0') return false;
  }
  return fallback;
}

export function safeString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return fallback;
  return String(value);
}

/**
 * 安全解析来自下位机/串口桥的单行 JSON 协议帧。
 * 永不抛异常：任何脏数据、缺字段或非对象 data 都会降级并记录 warnings。
 */
export function parseIncomingProtocolLine(line: string, nowMs = Date.now()): ParsedProtocolLine {
  const raw = String(line ?? '').trim();
  if (!raw) {
    return { ok: false, frame: null, warnings: ['空行'], raw };
  }
  if (!raw.startsWith('{')) {
    return { ok: false, frame: null, warnings: ['非 JSON 对象帧'], raw };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, frame: null, warnings: ['JSON 语法解析失败'], raw };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, frame: null, warnings: ['JSON 根节点必须为对象'], raw };
  }

  const obj = parsed as Record<string, unknown>;
  const warnings: string[] = [];

  const typeStr = typeof obj.type === 'string' && obj.type.trim() ? obj.type.trim() : 'RAW';
  if (typeStr === 'RAW') {
    warnings.push('缺少有效 type 字段，降级为 RAW');
  }

  let dataObj: Record<string, any>;
  if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
    dataObj = obj.data as Record<string, any>;
  } else {
    if (obj.data !== undefined) {
      warnings.push('data 字段非对象，已降级为空对象');
      dataObj = {};
    } else {
      dataObj = obj;
    }
  }

  const frame: ProtocolFrame = {
    ver: safeString(obj.ver, PROTOCOL_VERSION),
    type: typeStr,
    seq: Math.trunc(finiteNumber(obj.seq, 0)),
    ts: Math.trunc(finiteNumber(obj.ts, nowMs)),
    data: dataObj,
  };

  return { ok: true, frame, warnings, raw };
}

/** 归一化遥控器控制归属模式（兼容旧版 "RC" -> "RC_MANUAL"） */
export function normalizeRcMode(raw: unknown): RcControlMode {
  const s = safeString(raw, 'AUTO').trim().toUpperCase();
  if (s === 'RC_ESTOP' || s === 'ESTOP') return 'RC_ESTOP';
  if (s === 'RC_MANUAL' || s === 'RC') return 'RC_MANUAL';
  if (s === 'HOST_MANUAL' || s === 'MANUAL') return 'HOST_MANUAL';
  return 'AUTO';
}

/** 航模遥控器当前是否处于最高优先级接管态（RC_MANUAL / RC_ESTOP） */
export function isRcOverrideMode(mode: RcControlMode | undefined): boolean {
  return mode === 'RC_MANUAL' || mode === 'RC_ESTOP';
}

/** 安全提取 10Hz TELEMETRY 帧字段，防止 NaN/缺失污染画布与 HUD */
export function parseTelemetryData(
  data: Record<string, unknown> | null | undefined,
  nowMs = Date.now()
): TelemetryState {
  const d = data && typeof data === 'object' ? data : {};
  return {
    connected: true,
    lastUpdateMs: nowMs,
    busVoltage: finiteNumber(d.vol, 0),
    matchPhase: Math.trunc(finiteNumber(d.match_phase, 0)),
    picked: Math.max(0, Math.trunc(finiteNumber(d.picked, 0))),
    placed: Math.max(0, Math.trunc(finiteNumber(d.placed, 0))),
    odomX: finiteNumber(d.odom_x ?? d.x, 0),
    odomY: finiteNumber(d.odom_y ?? d.y, 0),
    yawDeg: finiteNumber(d.yaw, 0),
    hasPose: true,
    rcOnline: safeBool(d.rc_online, false),
    rcMode: normalizeRcMode(d.rc_mode),
  };
}

/** 安全提取 ACK 帧字段，兼容 status:0/1 与旧版 result:'ok' */
export function parseAckData(frame: ProtocolFrame): AckPayload {
  const d = frame.data && typeof frame.data === 'object' ? frame.data : {};
  const status =
    d.status !== undefined
      ? Math.trunc(finiteNumber(d.status, 1))
      : safeString(d.result).toLowerCase() === 'ok'
        ? 0
        : 1;
  const msg = safeString(d.msg, '');
  return {
    seq: frame.seq,
    status,
    msg,
    ok: status === 0,
  };
}

/** 安全提取 BLACKBOX 帧（兼容 fin 与 finished，角度自动按 0.1° 换算） */
export function parseBlackboxData(
  data: Record<string, unknown> | null | undefined,
  nowMs = Date.now()
): BlackboxReport {
  const d = data && typeof data === 'object' ? data : {};
  const rawSegs = Array.isArray(d.segs) ? d.segs : [];
  const segs: BlackboxSegEntry[] = rawSegs
    .filter((row): row is unknown[] => Array.isArray(row) && row.length >= 14)
    .map((row) => ({
      segIdx: Math.trunc(finiteNumber(row[0], 0)),
      pathLenMm: Math.trunc(finiteNumber(row[1], 0)),
      runMs: Math.trunc(finiteNumber(row[2], 0)),
      gateMs: Math.trunc(finiteNumber(row[3], 0)),
      alignMs: Math.trunc(finiteNumber(row[4], 0)),
      pivotMs: Math.trunc(finiteNumber(row[5], 0)),
      odomXMm: Math.trunc(finiteNumber(row[6], 0)),
      odomYMm: Math.trunc(finiteNumber(row[7], 0)),
      odomYawDeg: finiteNumber(row[8], 0) / 10,
      errXMm: Math.trunc(finiteNumber(row[9], 0)),
      errYMm: Math.trunc(finiteNumber(row[10], 0)),
      yawErrDeg: finiteNumber(row[11], 0) / 10,
      maxCteMm: Math.trunc(finiteNumber(row[12], 0)),
      battMv: Math.trunc(finiteNumber(row[13], 0)),
      hwtOk: safeBool(row[14], true),
    }));

  return {
    valid: safeBool(d.valid, false),
    lap: Math.trunc(finiteNumber(d.lap, 0)),
    grp: Math.trunc(finiteNumber(d.grp, 0)),
    grpName: safeString(d.grp_name, ''),
    flash: safeBool(d.flash, false),
    locked: safeBool(d.locked, false),
    done: Math.trunc(finiteNumber(d.done, segs.length)),
    planned: Math.trunc(finiteNumber(d.planned, segs.length)),
    finished: safeBool(d.fin ?? d.finished, false),
    runMs: Math.trunc(finiteNumber(d.run_ms, 0)),
    wallMs: Math.trunc(finiteNumber(d.wall_ms, 0)),
    segs,
    receivedAtMs: nowMs,
  };
}

/** 实时状态帧解析：SCARA_STATE（完整支持双达妙诊断字段，向后兼容旧版精简帧） */
export function parseScaraStateData(
  data: Record<string, unknown> | null | undefined,
  nowMs = Date.now()
): ScaraState {
  const d = data && typeof data === 'object' ? data : {};
  return {
    j1Deg: finiteNumber(d.j1_deg, 0),
    j2Deg: finiteNumber(d.j2_deg, 0),
    zMm: finiteNumber(d.z_mm, 0),
    xMm: finiteNumber(d.x_mm, 0),
    yMm: finiteNumber(d.y_mm, 0),
    gripperOpen: safeBool(d.gripper_open, true),
    homed: safeBool(d.homed, false),
    busy: safeBool(d.busy, false),
    faultCode: Math.trunc(finiteNumber(d.fault_code, 0)),
    fsm: Math.trunc(finiteNumber(d.fsm, 0)),
    lastRes: Math.trunc(finiteNumber(d.last_res, 0)),
    onlineL: safeBool(d.online_l, false),
    onlineR: safeBool(d.online_r, false),
    enL: safeBool(d.en_l, false),
    enR: safeBool(d.en_r, false),
    stateL: Math.trunc(finiteNumber(d.state_l, 0)),
    stateR: Math.trunc(finiteNumber(d.state_r, 0)),
    tauL: finiteNumber(d.tau_l, 0),
    tauR: finiteNumber(d.tau_r, 0),
    errL: finiteNumber(d.err_l, 0),
    errR: finiteNumber(d.err_r, 0),
    tempL: Math.trunc(finiteNumber(d.temp_l, 0)),
    tempR: Math.trunc(finiteNumber(d.temp_r, 0)),
    kp: finiteNumber(d.kp, 15.0),
    kd: finiteNumber(d.kd, 1.0),
    ki: finiteNumber(d.ki, 0.8),
    zoffL: finiteNumber(d.zoff_l, 0),
    zoffR: finiteNumber(d.zoff_r, 0),
    trayDeg: finiteNumber(d.tray_deg, 0),
    foldedSafe: safeBool(d.folded_safe, false),
    guardHit: safeBool(d.guard_hit, false),
    actionId: Math.trunc(finiteNumber(d.action_id, 0)),
    actionEtaS: Math.max(0, finiteNumber(d.action_eta_s, 0)),
    updatedAtMs: nowMs,
  };
}

/** 草案帧解析：FSM_STATE */
export function parseFsmStateData(
  data: Record<string, unknown> | null | undefined,
  nowMs = Date.now()
): FsmState {
  const d = data && typeof data === 'object' ? data : {};
  return {
    state: safeString(d.state, 'IDLE'),
    stepIdx: Math.trunc(finiteNumber(d.step_idx, 0)),
    subStep: safeString(d.sub_step, ''),
    blockedBy: safeString(d.blocked_by, ''),
    elapsedMs: Math.max(0, Math.trunc(finiteNumber(d.elapsed_ms, 0))),
    errorMsg: safeString(d.error_msg, ''),
    updatedAtMs: nowMs,
  };
}

/** 草案帧解析：HW_DIAG */
export function parseHardwareDiagData(
  data: Record<string, unknown> | null | undefined,
  nowMs = Date.now()
): HardwareDiagState {
  const d = data && typeof data === 'object' ? data : {};
  const rpmRaw = Array.isArray(d.wheel_rpm) ? d.wheel_rpm : [];
  const currRaw = Array.isArray(d.wheel_curr_ma) ? d.wheel_curr_ma : [];
  const wheelRpm: [number, number, number, number] = [
    finiteNumber(rpmRaw[0], 0),
    finiteNumber(rpmRaw[1], 0),
    finiteNumber(rpmRaw[2], 0),
    finiteNumber(rpmRaw[3], 0),
  ];
  const wheelCurrMa: [number, number, number, number] = [
    finiteNumber(currRaw[0], 0),
    finiteNumber(currRaw[1], 0),
    finiteNumber(currRaw[2], 0),
    finiteNumber(currRaw[3], 0),
  ];
  return {
    battV: finiteNumber(d.batt_v ?? d.vol, 0),
    imuTempC: finiteNumber(d.imu_temp_c, 0),
    hwtOnline: safeBool(d.hwt_ok, true),
    wheelRpm,
    wheelCurrMa,
    armTempC: finiteNumber(d.arm_temp_c, 0),
    faultFlags: Math.trunc(finiteNumber(d.fault_flags, 0)),
    updatedAtMs: nowMs,
  };
}

/** 安全提取 CYQM 启停区雷达进度帧 LIDAR_STATUS */
export function parseLidarStatusData(
  data: Record<string, unknown> | null | undefined
): LidarStatusData {
  const d = data && typeof data === 'object' ? data : {};
  const rawStage = safeString(d.stage, 'scanning').trim().toLowerCase();
  const stage: LidarStatusData['stage'] =
    rawStage === 'extending' ||
    rawStage === 'scanning' ||
    rawStage === 'locked' ||
    rawStage === 'fallback'
      ? rawStage
      : 'scanning';
  const total = Math.max(1, Math.min(30, Math.trunc(finiteNumber(d.total, 14))));
  const frame = Math.max(0, Math.min(total, Math.trunc(finiteNumber(d.frame, stage === 'locked' ? total : 0))));
  const reason = safeString(d.reason, '').trim();
  return {
    stage,
    frame,
    total,
    ...(reason ? { reason } : {}),
  };
}

/**
 * 安全提取 CYQM 14 圈锁果帧 LIDAR_SCAN：
 * - 永不抛异常；兼容 ok 为 0/1 或 boolean；
 * - obs 为空且 ok=1 表示「全场畅通无障碍」，合法通过绝不误判异常；
 * - 过滤非有限/越界毫米坐标，钳位 grid 与 conf
 */
export function parseLidarScanData(
  data: Record<string, unknown> | null | undefined
): CyqmLidarScanPayload {
  const d = data && typeof data === 'object' ? data : {};
  const zone: 1 | 2 = Math.trunc(finiteNumber(d.zone, 1)) === 2 ? 2 : 1;
  const scan_seq = Math.max(0, Math.trunc(finiteNumber(d.scan_seq, 0)));
  const ok: 0 | 1 = safeBool(d.ok, false) ? 1 : 0;

  const rawGrids = Array.isArray(d.grids) ? d.grids : [];
  const grids = Array.from(
    new Set(
      rawGrids
        .map((g) => Math.trunc(finiteNumber(g, -1)))
        .filter((g) => g >= 0 && g <= 24)
    )
  );

  const rawObs = Array.isArray(d.obs) ? d.obs : [];
  const obs: CyqmLidarObstacleRaw[] = [];
  for (const item of rawObs) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const xMm = Number(o.x_mm);
    const yMm = Number(o.y_mm);
    if (!Number.isFinite(xMm) || !Number.isFinite(yMm)) continue;
    if (xMm < -50 || xMm > 2450 || yMm < -50 || yMm > 2450) continue;

    const rawGrid = Math.trunc(finiteNumber(o.grid, 255));
    const grid = rawGrid >= 0 && rawGrid <= 24 ? rawGrid : 255;
    const conf = Math.max(0, Math.min(100, Math.round(finiteNumber(o.conf, 90))));
    const hitsRaw = o.hits !== undefined ? Math.max(0, Math.trunc(finiteNumber(o.hits, 14))) : undefined;
    obs.push({
      x_mm: Math.round(Math.max(0, Math.min(2400, xMm))),
      y_mm: Math.round(Math.max(0, Math.min(2400, yMm))),
      grid,
      conf,
      ...(hitsRaw !== undefined ? { hits: hitsRaw } : {}),
    });
  }

  return {
    zone,
    scan_seq,
    ok,
    grids,
    obs,
  };
}

function parseLidarCalibZonePose(raw: unknown): LidarCalibZonePose {
  const z = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    valid: safeBool(z.valid, false),
    xMm: Math.trunc(finiteNumber(z.x_mm, 0)),
    yMm: Math.trunc(finiteNumber(z.y_mm, 0)),
    headingDdeg: Math.trunc(finiteNumber(z.heading_ddeg, 0)),
  };
}

/** 安全提取 H7 雷达维护与免拔线两点校准结果帧 LIDAR_CALIB */
export function parseLidarCalibData(
  data: Record<string, unknown> | null | undefined,
  nowMs = Date.now()
): LidarCalibData {
  const d = data && typeof data === 'object' ? data : {};
  const rawCur = Math.trunc(finiteNumber(d.cur_zone, 0));
  const rawCalib = Math.trunc(finiteNumber(d.calib_zone, 0));
  const curZone: 0 | 1 | 2 = rawCur === 1 ? 1 : rawCur === 2 ? 2 : 0;
  const calibZone: 0 | 1 | 2 = rawCalib === 1 ? 1 : rawCalib === 2 ? 2 : 0;

  return {
    ok: safeBool(d.ok, false),
    online: safeBool(d.online, false),
    fw: safeString(d.fw, '').trim(),
    curZone,
    calibZone,
    xMm: Math.trunc(finiteNumber(d.x_mm, 0)),
    yMm: Math.trunc(finiteNumber(d.y_mm, 0)),
    headingDdeg: Math.trunc(finiteNumber(d.heading_ddeg, 0)),
    residualMm: Math.max(0, Math.trunc(finiteNumber(d.residual_mm, 0))),
    pairErrMm: Math.max(0, Math.trunc(finiteNumber(d.pair_err_mm, 0))),
    z1: parseLidarCalibZonePose(d.z1),
    z2: parseLidarCalibZonePose(d.z2),
    servoExt: safeBool(d.servo_ext, false),
    msg: safeString(d.msg, '').trim(),
    receivedAtMs: nowMs,
  };
}

/** 安全提取 HT-10A SBUS 10 通道监视快照 RC_STATE */
export function parseRcStateData(
  data: Record<string, unknown> | null | undefined,
  nowMs = Date.now()
): RcStateData {
  const d = data && typeof data === 'object' ? data : {};
  const rawFrame = safeString(d.frame, 'body').trim().toLowerCase();
  const frame: ManualVelFrame = rawFrame === 'field' ? 'field' : 'body';
  const rawCh = Array.isArray(d.ch) ? d.ch : [];
  const ch: number[] = [];
  for (let i = 0; i < 10; i++) {
    const val = Math.round(finiteNumber(rawCh[i], 992));
    ch.push(Math.max(0, Math.min(2047, val)));
  }

  return {
    online: safeBool(d.online, false),
    failsafe: safeBool(d.failsafe, false),
    rxInv: safeBool(d.rx_inv, false),
    frames: Math.max(0, Math.trunc(finiteNumber(d.frames, 0))),
    mode: normalizeRcMode(d.mode),
    frame,
    speedPct: Math.max(0, Math.min(100, Math.round(finiteNumber(d.speed_pct, 0)))),
    ch,
    updatedAtMs: nowMs,
  };
}

/**
 * 出站 TX 帧打包前校验：提前拦截非有限数字与超长帧，防止非法数据发往 STM32H7。
 */
export function validateOutgoingFrame(
  type: string,
  data: Record<string, unknown>
): { ok: boolean; error?: string; serialized?: string } {
  if (!type || typeof type !== 'string') {
    return { ok: false, error: '帧类型 type 不能为空' };
  }

  if (type === 'SET_TARGET') {
    if (!Number.isFinite(Number(data.x)) || !Number.isFinite(Number(data.y))) {
      return { ok: false, error: 'SET_TARGET 缺少合法数值坐标 x / y' };
    }
  } else if (type === 'SET_PATH' || type === 'ROUTE_SEG') {
    const wps = data.waypoints;
    if (!Array.isArray(wps) || wps.length === 0) {
      return { ok: false, error: `${type} 必须包含至少 1 个航点` };
    }
    if (wps.length > 63) {
      return { ok: false, error: `${type} 航点数 (${wps.length}) 超出固件上限 63` };
    }
    for (let i = 0; i < wps.length; i++) {
      const p = wps[i] as Record<string, unknown>;
      if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.y))) {
        return { ok: false, error: `${type} 第 ${i} 个航点坐标非法` };
      }
    }
  } else if (type === 'ARM_OFFSET') {
    if (data.found !== false) {
      if (!Number.isFinite(Number(data.dx_mm)) || !Number.isFinite(Number(data.dy_mm))) {
        return { ok: false, error: 'ARM_OFFSET 有效偏置必须提供数值 dx_mm / dy_mm' };
      }
    }
  } else if (type === 'MANUAL_VEL') {
    const vx = Number(data.vx);
    const vy = Number(data.vy);
    const wz = Number(data.wz);
    if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(wz)) {
      return { ok: false, error: 'MANUAL_VEL 必须提供数值 vx / vy / wz' };
    }
    if (
      Math.abs(vx) > MANUAL_VEL_LIMITS.MAX_VX + 1e-6 ||
      Math.abs(vy) > MANUAL_VEL_LIMITS.MAX_VY + 1e-6 ||
      Math.abs(wz) > MANUAL_VEL_LIMITS.MAX_WZ + 1e-6
    ) {
      return {
        ok: false,
        error: `MANUAL_VEL 超出安全上限 (|vx|≤${MANUAL_VEL_LIMITS.MAX_VX}, |vy|≤${MANUAL_VEL_LIMITS.MAX_VY}, |wz|≤${MANUAL_VEL_LIMITS.MAX_WZ})`,
      };
    }
    if (data.frame !== undefined && data.frame !== 'body' && data.frame !== 'field') {
      return { ok: false, error: 'MANUAL_VEL frame 仅支持 body 或 field' };
    }
  } else if (type === 'SCARA_CTRL') {
    const action = safeString(data.action, '').trim();
    if (!SCARA_CTRL_ACTIONS.has(action)) {
      return { ok: false, error: `SCARA_CTRL 非法 action: ${action || '(空)'}` };
    }
    if (action === 'jog' && !Number.isFinite(Number(data.deg))) {
      return { ok: false, error: 'SCARA_CTRL(jog) 缺少合法数值 deg' };
    }
    if ((action === 'goto' || action === 'set_zoff') && (!Number.isFinite(Number(data.l_deg)) || !Number.isFinite(Number(data.r_deg)))) {
      return { ok: false, error: `SCARA_CTRL(${action}) 缺少合法数值 l_deg / r_deg` };
    }
    if (action === 'xy' && (!Number.isFinite(Number(data.x_mm)) || !Number.isFinite(Number(data.y_mm)))) {
      return { ok: false, error: 'SCARA_CTRL(xy) 缺少合法数值 x_mm / y_mm' };
    }
    if (action === 'save_zero' && Number(data.confirm) !== 1) {
      return { ok: false, error: 'SCARA_CTRL(save_zero) 必须显式携带 confirm=1 二次确认' };
    }
    if (action === 'set_pid') {
      const kp = Number(data.kp);
      const kd = Number(data.kd);
      const ki = Number(data.ki);
      if (!Number.isFinite(kp) || !Number.isFinite(kd) || !Number.isFinite(ki)) {
        return { ok: false, error: 'SCARA_CTRL(set_pid) 必须提供数值 kp / kd / ki' };
      }
      if (
        kp < 0 || kp > SCARA_PID_LIMITS.MAX_KP ||
        kd < 0 || kd > SCARA_PID_LIMITS.MAX_KD ||
        ki < 0 || ki > SCARA_PID_LIMITS.MAX_KI
      ) {
        return {
          ok: false,
          error: `SCARA_CTRL(set_pid) 超出安全上限 (Kp≤${SCARA_PID_LIMITS.MAX_KP}, Kd≤${SCARA_PID_LIMITS.MAX_KD}, Ki≤${SCARA_PID_LIMITS.MAX_KI})`,
        };
      }
    }
    if (action === 'run_action') {
      const aid = Number(data.action_id);
      if (!Number.isInteger(aid) || aid < 0 || aid > 3) {
        return { ok: false, error: 'SCARA_CTRL(run_action) action_id 仅支持整数 0..3' };
      }
    }
    if (action === 'tray') {
      const hasSlot = data.slot !== undefined;
      const hasDeg = data.deg !== undefined;
      if (!hasSlot && !hasDeg) {
        return { ok: false, error: 'SCARA_CTRL(tray) 必须提供 slot (0..3) 或 deg' };
      }
      if (hasSlot) {
        const slot = Number(data.slot);
        if (!Number.isInteger(slot) || slot < 0 || slot > 3) {
          return { ok: false, error: 'SCARA_CTRL(tray) slot 仅支持整数 0..3' };
        }
      }
      if (hasDeg && !Number.isFinite(Number(data.deg))) {
        return { ok: false, error: 'SCARA_CTRL(tray) deg 必须为合法数值' };
      }
    }
    if (action === 'lift') {
      const hasDeg = data.deg !== undefined;
      const hasZ = data.z_mm !== undefined;
      if (!hasDeg && !hasZ) {
        return { ok: false, error: 'SCARA_CTRL(lift) 必须提供 deg (0..180) 或 z_mm (0..95)' };
      }
      if (hasDeg) {
        const deg = Number(data.deg);
        if (!Number.isFinite(deg) || deg < 0 || deg > 180) {
          return { ok: false, error: 'SCARA_CTRL(lift) deg 必须在 0..180 范围内' };
        }
      }
      if (hasZ) {
        const z = Number(data.z_mm);
        if (!Number.isFinite(z) || z < 0 || z > 95) {
          return { ok: false, error: 'SCARA_CTRL(lift) z_mm 必须在 0..95 范围内' };
        }
      }
    }
    if (action === 'grip') {
      const rawOpen = data.open;
      const openValid =
        typeof rawOpen === 'boolean' || rawOpen === 0 || rawOpen === 1;
      if (!openValid) {
        return { ok: false, error: 'SCARA_CTRL(grip) 必须提供合法 open (boolean 或 0/1)' };
      }
      if (data.deg !== undefined) {
        const deg = Number(data.deg);
        if (!Number.isFinite(deg) || deg < 0 || deg > 180) {
          return { ok: false, error: 'SCARA_CTRL(grip) deg 必须在 0..180 范围内' };
        }
      }
    }
  }

  let serialized: string;
  try {
    serialized = JSON.stringify({
      ver: PROTOCOL_VERSION,
      type,
      seq: 0,
      ts: 0,
      data,
    });
  } catch {
    return { ok: false, error: `${type} 数据无法序列化为 JSON` };
  }

  const byteLen = new TextEncoder().encode(serialized).byteLength + 16; // 预留真实 seq/ts 字节余量
  if (byteLen >= MAX_PROTOCOL_LINE_BYTES) {
    return { ok: false, error: `${type} 帧长度 (${byteLen}B) 超出固件缓冲上限 ${MAX_PROTOCOL_LINE_BYTES}B` };
  }

  return { ok: true, serialized };
}
