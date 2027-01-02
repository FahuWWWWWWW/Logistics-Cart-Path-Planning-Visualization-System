import { describe, expect, it } from 'vitest';
import {
  isRcOverrideMode,
  normalizeRcMode,
  parseAckData,
  parseBlackboxData,
  parseFsmStateData,
  parseHardwareDiagData,
  parseIncomingProtocolLine,
  parseLidarCalibData,
  parseLidarScanData,
  parseLidarStatusData,
  parseRcStateData,
  parseScaraStateData,
  parseTelemetryData,
  validateOutgoingFrame,
} from '../src/core/protocolSchema';
import { resolveMcuStartRouteIdx } from '../src/core/routeAnalytics';

describe('protocolSchema 协议解析与防崩溃校验', () => {
  it('能正确解析标准 JSON 帧并兼容省略 data 的扁平格式', () => {
    const res = parseIncomingProtocolLine(
      '{"ver":"1.0.0","type":"TELEMETRY","seq":7,"ts":12345,"data":{"vol":24.1,"odom_x":1.2,"odom_y":0.3,"yaw":180}}'
    );
    expect(res.ok).toBe(true);
    expect(res.warnings).toHaveLength(0);
    expect(res.frame?.type).toBe('TELEMETRY');
    expect(res.frame?.seq).toBe(7);

    const flat = parseIncomingProtocolLine('{"type":"STATUS","x":1.0,"y":2.0}');
    expect(flat.ok).toBe(true);
    expect(flat.frame?.data.x).toBe(1.0);
  });

  it('面对残缺/脏 JSON/非对象根节点绝不抛异常并安全降级', () => {
    expect(parseIncomingProtocolLine('').ok).toBe(false);
    expect(parseIncomingProtocolLine('PLAIN ASCII LOG').ok).toBe(false);
    expect(parseIncomingProtocolLine('{"ver":"1.0",broken').ok).toBe(false);
    expect(parseIncomingProtocolLine('[1,2,3]').ok).toBe(false);

    const badData = parseIncomingProtocolLine('{"type":"TELEMETRY","data":"oops"}');
    expect(badData.ok).toBe(true);
    expect(badData.warnings.length).toBeGreaterThan(0);
    expect(badData.frame?.data).toEqual({});
  });

  it('TELEMETRY 对 NaN/null/缺失字段全部安全归一化为有限数字', () => {
    const tel = parseTelemetryData({
      vol: 'NaN',
      match_phase: null,
      picked: -5,
      placed: 2,
      odom_x: Infinity,
      odom_y: 1.25,
      yaw: undefined,
    });
    expect(tel.busVoltage).toBe(0);
    expect(tel.matchPhase).toBe(0);
    expect(tel.picked).toBe(0);
    expect(tel.placed).toBe(2);
    expect(tel.odomX).toBe(0);
    expect(tel.odomY).toBe(1.25);
    expect(tel.yawDeg).toBe(0);
  });

  it('BLACKBOX 兼容固件 fin 与 finished，并按 0.1° 换算航向角与误差', () => {
    const bb = parseBlackboxData({
      valid: 1,
      lap: 3,
      grp: 0,
      grp_name: 'P1 STD',
      flash: 1,
      locked: 0,
      done: 1,
      planned: 8,
      fin: 1,
      run_ms: 3400,
      wall_ms: 4200,
      segs: [
        [1, 1070, 2380, 0, 180, 0, 1202, 251, 1805, 2, -3, 12, 11, 24150, 1],
        [99, 100], // 残缺行应被过滤掉
      ],
    });
    expect(bb.valid).toBe(true);
    expect(bb.flash).toBe(true);
    expect(bb.finished).toBe(true);
    expect(bb.segs).toHaveLength(1);
    expect(bb.segs[0].odomYawDeg).toBeCloseTo(180.5, 4);
    expect(bb.segs[0].yawErrDeg).toBeCloseTo(1.2, 4);
    expect(bb.segs[0].hwtOk).toBe(true);

    const bbLegacy = parseBlackboxData({ valid: true, finished: true, segs: [] });
    expect(bbLegacy.finished).toBe(true);
  });

  it('ACK 与 Phase 3/4 草案帧（SCARA_STATE / FSM_STATE / HW_DIAG）解析正确', () => {
    const ackOk = parseAckData({ ver: '1.0.0', type: 'ACK', seq: 9, ts: 1, data: { status: 0, msg: 'ok' } });
    expect(ackOk.ok).toBe(true);
    expect(ackOk.seq).toBe(9);

    const scara = parseScaraStateData({ x_mm: 120, y_mm: 45, z_mm: 80, j1_deg: 30, j2_deg: -45, gripper_open: 0, homed: 1 });
    expect(scara.xMm).toBe(120);
    expect(scara.gripperOpen).toBe(false);
    expect(scara.homed).toBe(true);

    const fsm = parseFsmStateData({ state: 'VISION_ALIGN', step_idx: 2, blocked_by: 'WAIT_ARM_OFFSET', elapsed_ms: 900 });
    expect(fsm.state).toBe('VISION_ALIGN');
    expect(fsm.blockedBy).toBe('WAIT_ARM_OFFSET');

    const diag = parseHardwareDiagData({ batt_v: 24.2, wheel_rpm: [100, -100, 100, -100], wheel_curr_ma: [500, 510, 495, 505], hwt_ok: 1 });
    expect(diag.battV).toBeCloseTo(24.2, 2);
    expect(diag.wheelRpm).toEqual([100, -100, 100, -100]);
  });

  it('validateOutgoingFrame 拦截非法坐标、越界航点数与超 2048B 帧', () => {
    expect(validateOutgoingFrame('SET_TARGET', { x: NaN, y: 1.0 }).ok).toBe(false);
    expect(validateOutgoingFrame('SET_PATH', { waypoints: [] }).ok).toBe(false);
    expect(
      validateOutgoingFrame('SET_PATH', {
        waypoints: Array.from({ length: 64 }, () => ({ x: 1, y: 1 })),
      }).ok
    ).toBe(false);
    expect(validateOutgoingFrame('ARM_OFFSET', { found: false }).ok).toBe(true);
    expect(validateOutgoingFrame('ARM_OFFSET', { found: true, dx_mm: 'bad', dy_mm: 1 }).ok).toBe(false);
    expect(validateOutgoingFrame('HEARTBEAT', {}).ok).toBe(true);
  });

  it('resolveMcuStartRouteIdx 严格对齐固件 W25Q64 Flash G0 槽位与内置组 +1 顺移规则', () => {
    // 当前组（如第 4 组 index=3 绕障路线）已固化到 Flash -> 必须发 route_idx=0，绝不误切到内置 G3 常规路线
    const flashHit = resolveMcuStartRouteIdx({
      parking: 1,
      activeGroupIndex: 3,
      isFlashSynced: true,
      hasAnyFlashRoute: true,
    });
    expect(flashHit).toEqual({ routeIdx: 0, buttonLabel: 'START Flash·G0', isFlashSlot: true });

    // Flash 存着别的组，但要启动当前未固化的内置组 index=2 -> 固件内置槽顺移为 G3 (2 + 1)
    const shiftedBuiltin = resolveMcuStartRouteIdx({
      parking: 1,
      activeGroupIndex: 2,
      isFlashSynced: false,
      hasAnyFlashRoute: true,
    });
    expect(shiftedBuiltin).toEqual({ routeIdx: 3, buttonLabel: 'START P1·G3', isFlashSlot: false });

    // 已清 Flash（无 Flash 占位）-> 直接命中内置下标
    const pureBuiltin = resolveMcuStartRouteIdx({
      parking: 2,
      activeGroupIndex: 1,
      isFlashSynced: false,
      hasAnyFlashRoute: false,
    });
    expect(pureBuiltin).toEqual({ routeIdx: 1, buttonLabel: 'START P2·G1', isFlashSlot: false });
  });

  it('parseLidarStatusData 与 parseLidarScanData 覆盖正常2障、空障碍全场畅通、溢出与脏字段防御', () => {
    const st = parseLidarStatusData({ stage: 'scanning', frame: 9, total: 14 });
    expect(st).toEqual({ stage: 'scanning', frame: 9, total: 14 });
    const fb = parseLidarStatusData({ stage: 'fallback', frame: 0, total: 14, reason: 'timeout' });
    expect(fb.stage).toBe('fallback');
    expect(fb.reason).toBe('timeout');

    // 1) 正常 2 障帧
    const twoObs = parseLidarScanData({
      zone: 1,
      scan_seq: 7,
      ok: 1,
      grids: [3, 21, 99],
      obs: [
        { x_mm: 240, y_mm: 1620, grid: 3, conf: 95, hits: 14 },
        { x_mm: 2080, y_mm: 780, grid: 21, conf: 120, hits: 13 },
      ],
    });
    expect(twoObs.zone).toBe(1);
    expect(twoObs.ok).toBe(1);
    expect(twoObs.grids).toEqual([3, 21]);
    expect(twoObs.obs.length).toBe(2);
    expect(twoObs.obs[1].conf).toBe(100);

    // 2) 空障碍且 ok=1 表示全场畅通，不得误判异常
    const clearField = parseLidarScanData({ zone: 2, scan_seq: 8, ok: true, grids: [], obs: [] });
    expect(clearField.zone).toBe(2);
    expect(clearField.ok).toBe(1);
    expect(clearField.obs).toEqual([]);

    // 3) ok=0 溢出帧与非法/越界脏坐标防御
    const dirty = parseLidarScanData({
      zone: 'bad',
      scan_seq: -3,
      ok: 0,
      obs: [
        null,
        { x_mm: 'NaN', y_mm: 500 },
        { x_mm: 9999, y_mm: 100 },
        { x_mm: 500, y_mm: 600, grid: 999, conf: -5 },
      ],
    } as any);
    expect(dirty.ok).toBe(0);
    expect(dirty.scan_seq).toBe(0);
    expect(dirty.obs.length).toBe(1);
    expect(dirty.obs[0].grid).toBe(255);
    expect(dirty.obs[0].conf).toBe(0);
  });

  it('parseLidarCalibData 正确解析 LIDAR_CALIB 固件版本、Z1/Z2 位姿、残差与失败原因', () => {
    const okCalib = parseLidarCalibData({
      ok: 1,
      online: 1,
      fw: '1.37',
      cur_zone: 1,
      calib_zone: 1,
      x_mm: 380,
      y_mm: 2250,
      heading_ddeg: 1800,
      residual_mm: 4,
      pair_err_mm: 6,
      z1: { valid: 1, x_mm: 380, y_mm: 2250, heading_ddeg: 1800 },
      z2: { valid: 0, x_mm: 0, y_mm: 0, heading_ddeg: 0 },
      servo_ext: 0,
      msg: 'calibration_saved_ok',
    });
    expect(okCalib.ok).toBe(true);
    expect(okCalib.online).toBe(true);
    expect(okCalib.fw).toBe('1.37');
    expect(okCalib.curZone).toBe(1);
    expect(okCalib.calibZone).toBe(1);
    expect(okCalib.residualMm).toBe(4);
    expect(okCalib.pairErrMm).toBe(6);
    expect(okCalib.z1).toEqual({ valid: true, xMm: 380, yMm: 2250, headingDdeg: 1800 });
    expect(okCalib.z2.valid).toBe(false);
    expect(okCalib.servoExt).toBe(false);
    expect(okCalib.msg).toBe('calibration_saved_ok');

    // 脏字段降级不抛异常
    const badCalib = parseLidarCalibData({ ok: 0, online: 0, cur_zone: 9, msg: 'lidar_offline' } as any);
    expect(badCalib.ok).toBe(false);
    expect(badCalib.online).toBe(false);
    expect(badCalib.curZone).toBe(0);
    expect(badCalib.msg).toBe('lidar_offline');
  });

  it('parseRcStateData 安全归一化 SBUS 10 通道与限幅，validateOutgoingFrame 拦截越界 MANUAL_VEL', () => {
    const rc = parseRcStateData({
      online: 1,
      failsafe: 0,
      rx_inv: 1,
      frames: 120,
      mode: 'rc',
      frame: 'field',
      speed_pct: 140,
      ch: [172, 992, 1811, -5, 3000, 'NaN'],
    });
    expect(rc.online).toBe(true);
    expect(rc.failsafe).toBe(false);
    expect(rc.rxInv).toBe(true);
    expect(rc.frames).toBe(120);
    expect(rc.mode).toBe('RC_MANUAL');
    expect(rc.frame).toBe('field');
    expect(rc.speedPct).toBe(100);
    expect(rc.ch).toHaveLength(10);
    expect(rc.ch[0]).toBe(172);
    expect(rc.ch[3]).toBe(0);
    expect(rc.ch[4]).toBe(2047);
    expect(rc.ch[5]).toBe(992); // 非有限值回退中位
    expect(rc.ch[9]).toBe(992); // 不足 10 通道自动补齐

    expect(
      validateOutgoingFrame('MANUAL_VEL', { vx: 0.35, vy: -0.68, wz: 2.4, frame: 'body', ttl_ms: 300 }).ok
    ).toBe(true);
    expect(
      validateOutgoingFrame('MANUAL_VEL', { vx: 1.01, vy: 0, wz: 0, frame: 'body' }).ok
    ).toBe(false);
    expect(
      validateOutgoingFrame('MANUAL_VEL', { vx: 0, vy: 0.7, wz: 0, frame: 'field' }).ok
    ).toBe(false);
    expect(
      validateOutgoingFrame('MANUAL_VEL', { vx: 0, vy: 0, wz: -2.5, frame: 'body' }).ok
    ).toBe(false);
    expect(
      validateOutgoingFrame('MANUAL_VEL', { vx: 0.2, vy: 0, wz: 0, frame: 'invalid' }).ok
    ).toBe(false);
    expect(
      validateOutgoingFrame('MANUAL_VEL', { vx: NaN, vy: 0, wz: 0 }).ok
    ).toBe(false);
  });

  it('TELEMETRY 解析 rc_online / rc_mode 且向后兼容旧版缺省固件；normalizeRcMode 与 isRcOverrideMode 判定准确', () => {
    const legacy = parseTelemetryData({ vol: 24.1, odom_x: 1, odom_y: 2, yaw: 90 });
    expect(legacy.rcOnline).toBe(false);
    expect(legacy.rcMode).toBe('AUTO');

    const rcManual = parseTelemetryData({ vol: 24.1, rc_online: 1, rc_mode: 'RC_MANUAL' });
    expect(rcManual.rcOnline).toBe(true);
    expect(rcManual.rcMode).toBe('RC_MANUAL');
    expect(isRcOverrideMode(rcManual.rcMode)).toBe(true);

    const rcEstop = parseTelemetryData({ vol: 24.1, rc_online: 1, rc_mode: 'RC_ESTOP' });
    expect(rcEstop.rcMode).toBe('RC_ESTOP');
    expect(isRcOverrideMode(rcEstop.rcMode)).toBe(true);

    expect(normalizeRcMode('RC')).toBe('RC_MANUAL');
    expect(normalizeRcMode('HOST_MANUAL')).toBe('HOST_MANUAL');
    expect(isRcOverrideMode('HOST_MANUAL')).toBe(false);
    expect(normalizeRcMode('UNKNOWN_STR')).toBe('AUTO');
  });

  it('parseScaraStateData 完整解析双达妙诊断字段并向后兼容旧帧；validateOutgoingFrame 严格拦截非法 SCARA_CTRL', () => {
    const legacy = parseScaraStateData({ j1_deg: 10, j2_deg: 20, x_mm: 0, y_mm: 245 });
    expect(legacy.j1Deg).toBe(10);
    expect(legacy.onlineL).toBe(false);
    expect(legacy.fsm).toBe(0);

    const full = parseScaraStateData({
      j1_deg: 90,
      j2_deg: 90,
      z_mm: 90,
      x_mm: 0,
      y_mm: 250.2,
      gripper_open: true,
      homed: true,
      busy: false,
      fault_code: 0,
      fsm: 2,
      last_res: 6,
      online_l: 1,
      online_r: 1,
      en_l: 1,
      en_r: 0,
      state_l: 1,
      state_r: 0,
      tau_l: 0.05,
      tau_r: -0.04,
      err_l: 0.12,
      err_r: -0.08,
      temp_l: 28,
      temp_r: 27,
      kp: 15.0,
      kd: 1.0,
      ki: 0.8,
      zoff_l: 90,
      zoff_r: 90,
      tray_deg: 180,
      folded_safe: 1,
      guard_hit: 1,
      action_id: 2,
      action_eta_s: 1.25,
    });
    expect(full.fsm).toBe(2);
    expect(full.lastRes).toBe(6);
    expect(full.onlineL).toBe(true);
    expect(full.enL).toBe(true);
    expect(full.enR).toBe(false);
    expect(full.tauL).toBeCloseTo(0.05);
    expect(full.tempL).toBe(28);
    expect(full.kp).toBeCloseTo(15.0);
    expect(full.trayDeg).toBe(180);
    expect(full.foldedSafe).toBe(true);
    expect(full.guardHit).toBe(true);
    expect(full.actionId).toBe(2);
    expect(full.actionEtaS).toBeCloseTo(1.25);

    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'status' }).ok).toBe(true);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'save_zero', axis: 'B', confirm: 0 }).ok).toBe(false);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'save_zero', axis: 'B', confirm: 1 }).ok).toBe(true);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'set_pid', kp: 95, kd: 1, ki: 0.8 }).ok).toBe(false);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'set_pid', kp: 15, kd: 1, ki: 0.8 }).ok).toBe(true);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'run_action', action_id: 4 }).ok).toBe(false);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'tray', slot: 3, move_ms: 220 }).ok).toBe(true);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'tray', slot: 9 }).ok).toBe(false);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'lift', deg: 55, z_mm: 40, move_ms: 220 }).ok).toBe(true);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'lift', z_mm: 30 }).ok).toBe(true);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'lift' }).ok).toBe(false);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'lift', deg: 200 }).ok).toBe(false);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'lift', z_mm: 120 }).ok).toBe(false);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'grip', open: true, deg: 35, move_ms: 160 }).ok).toBe(true);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'grip', open: 0 }).ok).toBe(true);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'grip' }).ok).toBe(false);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'grip', open: true, deg: -5 }).ok).toBe(false);
    expect(validateOutgoingFrame('SCARA_CTRL', { action: 'bogus' }).ok).toBe(false);
  });
});
