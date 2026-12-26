import { describe, expect, it } from 'vitest';
import {
  appendDiagSample,
  decodeFaultFlags,
  evaluateHardwarePreflight,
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
});
