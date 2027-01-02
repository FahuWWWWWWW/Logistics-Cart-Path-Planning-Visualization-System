import { describe, expect, it } from 'vitest';
import {
  appendDiagSample,
  decodeFaultFlags,
  evaluateHardwarePreflight,
  evaluatePiLaunchGate,
} from '../src/core/hardwareDiagnostics';
import { INITIAL_TELEMETRY } from '../src/core/telemetryStore';

describe('Phase 4 硬件诊断规则引擎与环形历史缓冲', () => {
  it('appendDiagSample 严格限制滑动窗口上限并保留最新帧', () => {
    let list = [] as ReturnType<typeof appendDiagSample>;
    for (let i = 0; i < 12; i++) {
      list = appendDiagSample(
        list,
        {
          ts: i * 100,
          battV: 24.0 + i * 0.01,
          imuTempC: 35,
          armTempC: 32,
          wheelRpm: [0, 0, 0, 0],
          wheelCurrMa: [100, 100, 100, 100],
        },
        5
      );
    }
    expect(list).toHaveLength(5);
    expect(list[0].ts).toBe(700);
    expect(list[4].ts).toBe(1100);
  });

  it('decodeFaultFlags 能准确解码复合硬件故障位图', () => {
    expect(decodeFaultFlags(0)).toEqual([]);
    const list = decodeFaultFlags((1 << 0) | (1 << 2));
    expect(list).toContain('总线欠压 (<21.6V)');
    expect(list).toContain('麦轮电机过流/堵转');
  });

  it('evaluateHardwarePreflight 在正常/欠压/堵转/保护态下给出准确分级结论', () => {
    const healthy = evaluateHardwarePreflight({
      isSerialConnected: true,
      telemetry: { ...INITIAL_TELEMETRY, connected: true, busVoltage: 24.1, matchPhase: 1 },
      diag: {
        battV: 24.15,
        imuTempC: 36,
        hwtOnline: true,
        wheelRpm: [0, 0, 0, 0],
        wheelCurrMa: [120, 118, 122, 115],
        armTempC: 34,
        faultFlags: 0,
        updatedAtMs: Date.now(),
      },
      fsm: { state: 'READY', stepIdx: 0, subStep: '待命', blockedBy: '', elapsedMs: 0, errorMsg: '', updatedAtMs: Date.now() },
      qrPortOpen: true,
      qrDeliveryState: 'acked',
    });
    expect(healthy.overall).toBe('pass');
    expect(healthy.failCount).toBe(0);

    const faulty = evaluateHardwarePreflight({
      isSerialConnected: true,
      telemetry: { ...INITIAL_TELEMETRY, connected: true, busVoltage: 20.8, matchPhase: 3 },
      diag: {
        battV: 20.8,
        imuTempC: 78,
        hwtOnline: false,
        wheelRpm: [0, 120, 120, 120],
        wheelCurrMa: [3200, 500, 510, 495],
        armTempC: 65,
        faultFlags: 0b00111,
        updatedAtMs: Date.now(),
      },
      fsm: { state: 'FAULT', stepIdx: 2, subStep: '急停', blockedBy: 'EMERGENCY_STOP', elapsedMs: 100, errorMsg: '欠压急停', updatedAtMs: Date.now() },
      qrPortOpen: false,
      qrDeliveryState: 'timeout',
    });
    expect(faulty.overall).toBe('fail');
    expect(faulty.failCount).toBeGreaterThanOrEqual(5);
    expect(faulty.decodedFaults.length).toBe(3);
  });

  it('扩展 11 项全车体检在健康上场态全部 PASS', () => {
    const now = Date.now();
    const res = evaluateHardwarePreflight({
      isSerialConnected: true,
      telemetry: { ...INITIAL_TELEMETRY, connected: true, busVoltage: 24.4, matchPhase: 1, rcOnline: true, rcMode: 'AUTO' },
      diag: {
        battV: 24.4,
        imuTempC: 35,
        hwtOnline: true,
        wheelRpm: [0, 0, 0, 0],
        wheelCurrMa: [120, 125, 118, 121],
        armTempC: 31,
        faultFlags: 0,
        updatedAtMs: now,
      },
      fsm: { state: 'READY', stepIdx: 0, subStep: '待命', blockedBy: '', elapsedMs: 0, errorMsg: '', updatedAtMs: now },
      qrPortOpen: true,
      qrDeliveryState: 'acked',
      scara: {
        j1Deg: 185,
        j2Deg: -5,
        zMm: 90,
        xMm: 0,
        yMm: 145,
        gripperOpen: true,
        homed: true,
        busy: false,
        faultCode: 0,
        fsm: 2,
        lastRes: 0,
        onlineL: true,
        onlineR: true,
        enL: true,
        enR: true,
        stateL: 1,
        stateR: 1,
        tauL: 0.02,
        tauR: -0.02,
        errL: 0.05,
        errR: -0.04,
        tempL: 28,
        tempR: 28,
        kp: 15,
        kd: 1,
        ki: 0.8,
        zoffL: 90,
        zoffR: 90,
        trayDeg: 0,
        foldedSafe: true,
        guardHit: false,
        actionId: 0,
        actionEtaS: 0,
        updatedAtMs: now,
      },
      lidarCalib: {
        ok: true,
        online: true,
        fw: '1.37',
        curZone: 1,
        calibZone: 1,
        xMm: 380,
        yMm: 2250,
        headingDdeg: 1800,
        residualMm: 4,
        pairErrMm: 5,
        z1: { valid: true, xMm: 380, yMm: 2250, headingDdeg: 1800 },
        z2: { valid: true, xMm: 380, yMm: 150, headingDdeg: 1800 },
        servoExt: false,
        msg: 'ok',
        receivedAtMs: now,
      },
      visionOnline: true,
      visionFps: 24,
      visionMapperValid: true,
      visionAutoExposure: false,
      rcMode: 'AUTO',
      rcOnline: true,
      includeExtendedChecks: true,
    });
    expect(res.items).toHaveLength(11);
    expect(res.overall).toBe('pass');
    expect(res.passCount).toBe(11);
    expect(res.failCount).toBe(0);
  });

  it('扩展 11 项全车体检精确标出阻断与一键快捷修复动作', () => {
    const now = Date.now();
    const res = evaluateHardwarePreflight({
      isSerialConnected: true,
      telemetry: { ...INITIAL_TELEMETRY, connected: true, busVoltage: 23.8, matchPhase: 1 },
      diag: {
        battV: 23.8,
        imuTempC: 36,
        hwtOnline: true,
        wheelRpm: [0, 0, 0, 0],
        wheelCurrMa: [120, 120, 120, 120],
        armTempC: 32,
        faultFlags: 0,
        updatedAtMs: now,
      },
      fsm: { state: 'READY', stepIdx: 0, subStep: '待命', blockedBy: '', elapsedMs: 0, errorMsg: '', updatedAtMs: now },
      qrPortOpen: true,
      qrDeliveryState: 'acked',
      scara: {
        j1Deg: 153,
        j2Deg: 27,
        zMm: 90,
        xMm: 0,
        yMm: 178,
        gripperOpen: true,
        homed: true,
        busy: false,
        faultCode: 0,
        fsm: 2,
        lastRes: 0,
        onlineL: true,
        onlineR: true,
        enL: true,
        enR: true,
        stateL: 1,
        stateR: 1,
        tauL: 0,
        tauR: 0,
        errL: 0,
        errR: 0,
        tempL: 28,
        tempR: 28,
        kp: 15,
        kd: 1,
        ki: 0.8,
        zoffL: 90,
        zoffR: 90,
        trayDeg: 0,
        foldedSafe: false,
        guardHit: false,
        actionId: 0,
        actionEtaS: 0,
        updatedAtMs: now,
      },
      lidarCalib: {
        ok: true,
        online: true,
        fw: '1.37',
        curZone: 1,
        calibZone: 1,
        xMm: 380,
        yMm: 2250,
        headingDdeg: 1800,
        residualMm: 4,
        pairErrMm: 5,
        z1: { valid: true, xMm: 380, yMm: 2250, headingDdeg: 1800 },
        z2: { valid: false, xMm: 0, yMm: 0, headingDdeg: 0 },
        servoExt: true,
        msg: 'extended',
        receivedAtMs: now,
      },
      visionOnline: false,
      rcMode: 'RC_MANUAL',
      rcOnline: true,
      includeExtendedChecks: true,
    });
    const byId = new Map(res.items.map((it) => [it.id, it]));
    expect(res.overall).toBe('fail');
    expect(byId.get('scara-cage')?.fixAction).toBe('fold_scara');
    expect(byId.get('lidar-calib')?.severity).toBe('fail');
    expect(byId.get('lidar-calib')?.fixAction).toBe('retract_lidar');
    expect(byId.get('rc-authority')?.severity).toBe('fail');
    expect(byId.get('vision-isp')?.fixAction).toBe('probe_vision');
  });

  it('evaluatePiLaunchGate 正常态 500ms 发车且底栏紧凑显示电压与 300✓', () => {
    const now = Date.now();
    const ok = evaluatePiLaunchGate({
      isSerialConnected: true,
      busVoltage: 24.3,
      diag: {
        battV: 24.3,
        imuTempC: 35,
        hwtOnline: true,
        wheelRpm: [0, 0, 0, 0],
        wheelCurrMa: [100, 100, 100, 100],
        armTempC: 30,
        faultFlags: 0,
        updatedAtMs: now,
      },
      scara: {
        j1Deg: 185,
        j2Deg: -5,
        zMm: 90,
        xMm: 0,
        yMm: 145,
        gripperOpen: true,
        homed: true,
        busy: false,
        faultCode: 0,
        fsm: 2,
        lastRes: 0,
        onlineL: true,
        onlineR: true,
        enL: true,
        enR: true,
        stateL: 1,
        stateR: 1,
        tauL: 0,
        tauR: 0,
        errL: 0,
        errR: 0,
        tempL: 28,
        tempR: 28,
        kp: 15,
        kd: 1,
        ki: 0.8,
        zoffL: 90,
        zoffR: 90,
        trayDeg: 0,
        foldedSafe: true,
        guardHit: false,
        actionId: 0,
        actionEtaS: 0,
        updatedAtMs: now,
      },
      calibInfo: null,
    });
    expect(ok.hasAlert).toBe(false);
    expect(ok.requiredHoldMs).toBe(500);
    expect(ok.statusLeftText).toBe('24.3V · 300✓');
  });

  it('evaluatePiLaunchGate 欠压/未收臂/齿条未收时升为 1200ms 强发并开放一键修复', () => {
    const now = Date.now();
    const warn = evaluatePiLaunchGate({
      isSerialConnected: true,
      busVoltage: 20.9,
      diag: {
        battV: 20.9,
        imuTempC: 38,
        hwtOnline: false,
        wheelRpm: [0, 0, 0, 0],
        wheelCurrMa: [120, 120, 120, 120],
        armTempC: 32,
        faultFlags: 0,
        updatedAtMs: now,
      },
      scara: {
        j1Deg: 153,
        j2Deg: 27,
        zMm: 90,
        xMm: 0,
        yMm: 178,
        gripperOpen: true,
        homed: true,
        busy: false,
        faultCode: 0,
        fsm: 2,
        lastRes: 0,
        onlineL: true,
        onlineR: true,
        enL: true,
        enR: true,
        stateL: 1,
        stateR: 1,
        tauL: 0,
        tauR: 0,
        errL: 0,
        errR: 0,
        tempL: 28,
        tempR: 28,
        kp: 15,
        kd: 1,
        ki: 0.8,
        zoffL: 90,
        zoffR: 90,
        trayDeg: 0,
        foldedSafe: false,
        guardHit: false,
        actionId: 0,
        actionEtaS: 0,
        updatedAtMs: now,
      },
      calibInfo: {
        ok: true,
        online: true,
        fw: '1.37',
        curZone: 1,
        calibZone: 1,
        xMm: 380,
        yMm: 2250,
        headingDdeg: 1800,
        residualMm: 4,
        pairErrMm: 5,
        z1: { valid: true, xMm: 380, yMm: 2250, headingDdeg: 1800 },
        z2: { valid: true, xMm: 380, yMm: 150, headingDdeg: 1800 },
        servoExt: true,
        msg: 'ext',
        receivedAtMs: now,
      },
    });
    expect(warn.hasAlert).toBe(true);
    expect(warn.requiredHoldMs).toBe(1200);
    expect(warn.canFoldScara).toBe(true);
    expect(warn.canRetractLidar).toBe(true);
    expect(warn.alerts).toContain('欠压20.9V');
    expect(warn.alerts).toContain('陀螺掉线');
    expect(warn.alerts).toContain('臂未入300框');
    expect(warn.alerts).toContain('齿条未收');
  });
});
