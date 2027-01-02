import { describe, expect, it } from 'vitest';
import { ScaraState } from '../src/types';
import {
  applyScaraDisplayDeadband,
  hasValidScaraJointFields,
  ScaraTelemetryFilter,
} from '../src/core/scaraTelemetryFilter';
import { telemetryStore } from '../src/core/telemetryStore';

function makeScara(overrides: Partial<ScaraState> = {}): ScaraState {
  return {
    j1Deg: 90,
    j2Deg: 90,
    zMm: 90,
    xMm: 0,
    yMm: 250.2,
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
    tauL: 0.05,
    tauR: -0.04,
    errL: 0,
    errR: 0,
    tempL: 28,
    tempR: 27,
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
    updatedAtMs: 1000,
    ...overrides,
  };
}

describe('scaraTelemetryFilter: 单帧毛刺护栏、缺字段拦截与静止 ±0.05° 显示消抖', () => {
  it('hasValidScaraJointFields 准确拦截缺失、null 与非有限数值', () => {
    expect(hasValidScaraJointFields({ j1_deg: 90, j2_deg: 90 })).toBe(true);
    expect(hasValidScaraJointFields({ j1_deg: 0, j2_deg: -180.5 })).toBe(true);
    expect(hasValidScaraJointFields({ j1_deg: 90 })).toBe(false);
    expect(hasValidScaraJointFields({ j1_deg: null, j2_deg: 90 })).toBe(false);
    expect(hasValidScaraJointFields({ j1_deg: 'NaN', j2_deg: 90 })).toBe(false);
    expect(hasValidScaraJointFields(null)).toBe(false);
  });

  it('静止态单帧角度尖峰（90° -> 0° -> 90.02° 或 179.5° -> -20° -> 179.6°）被暂扣并剔除计次', () => {
    const filter = new ScaraTelemetryFilter();

    const r1 = filter.ingest(makeScara({ j1Deg: 90, j2Deg: 90, updatedAtMs: 1000 }));
    expect(r1.state?.j1Deg).toBe(90);

    // 突发单帧归零尖峰
    const r2 = filter.ingest(makeScara({ j1Deg: 0, j2Deg: 90, updatedAtMs: 1200 }));
    expect(r2.state).toBeNull();
    expect(r2.heldPending).toBe(true);
    expect(filter.getGlitchCount()).toBe(0);

    // 下一帧回到稳定角附近 → 实锤毛刺，计次 +1
    const r3 = filter.ingest(makeScara({ j1Deg: 90.02, j2Deg: 90, updatedAtMs: 1400 }));
    expect(r3.state?.j1Deg).toBeCloseTo(90.02, 2);
    expect(r3.glitchDelta).toBe(1);
    expect(filter.getGlitchCount()).toBe(1);

    // ±180° 边界附近单帧尖峰同样被拦截（先 reset 建立 179.5° 稳态）
    filter.reset();
    filter.ingest(makeScara({ j1Deg: 179.5, j2Deg: 20, updatedAtMs: 1600 }));
    const spike = filter.ingest(makeScara({ j1Deg: -20, j2Deg: 20, updatedAtMs: 1800 }));
    expect(spike.heldPending).toBe(true);
    const recover = filter.ingest(makeScara({ j1Deg: 179.6, j2Deg: 20, updatedAtMs: 2000 }));
    expect(recover.glitchDelta).toBe(1);
    expect(filter.getGlitchCount()).toBe(1);
  });

  it('连续两帧均在新位置时立刻放行不锁死', () => {
    const filter = new ScaraTelemetryFilter();
    filter.ingest(makeScara({ j1Deg: 90, j2Deg: 90, updatedAtMs: 1000 }));

    const pending = filter.ingest(makeScara({ j1Deg: 160, j2Deg: 90, updatedAtMs: 1200 }));
    expect(pending.heldPending).toBe(true);

    const confirmed = filter.ingest(makeScara({ j1Deg: 160.1, j2Deg: 90, updatedAtMs: 1400 }));
    expect(confirmed.state?.j1Deg).toBeCloseTo(160.1, 2);
    expect(confirmed.glitchDelta).toBe(0);
    expect(filter.getGlitchCount()).toBe(0);
  });

  it('安全/故障/软墙/使能边沿变化 0 延迟直通', () => {
    const filter = new ScaraTelemetryFilter();
    filter.ingest(makeScara({ j1Deg: 90, j2Deg: 90, fsm: 2, updatedAtMs: 1000 }));

    const faultJump = filter.ingest(
      makeScara({ j1Deg: 0, j2Deg: 0, fsm: 5, faultCode: 3, updatedAtMs: 1100 })
    );
    expect(faultJump.state?.fsm).toBe(5);
    expect(faultJump.heldPending).toBe(false);
    expect(filter.getGlitchCount()).toBe(0);

    const guardJump = filter.ingest(
      makeScara({ j1Deg: 150, j2Deg: 0, guardHit: true, fsm: 5, faultCode: 3, updatedAtMs: 1200 })
    );
    expect(guardJump.state?.guardHit).toBe(true);
    expect(guardJump.heldPending).toBe(false);
  });

  it('applyScaraDisplayDeadband 静止态 ±0.05° 内锁字，超阈值或运动中立即更新', () => {
    const base = makeScara({ j1Deg: 120.0, j2Deg: 60.0, xMm: 10.0, yMm: 245.0, busy: false });
    const d0 = applyScaraDisplayDeadband(null, base, 0.05);

    const dSmall = applyScaraDisplayDeadband(
      d0,
      makeScara({ j1Deg: 120.04, j2Deg: 59.97, xMm: 10.08, yMm: 245.05, busy: false }),
      0.05
    );
    expect(dSmall).toEqual(d0);

    const dBig = applyScaraDisplayDeadband(
      d0,
      makeScara({ j1Deg: 120.08, j2Deg: 59.97, xMm: 10.2, yMm: 245.05, busy: false }),
      0.05
    );
    expect(dBig.j1Deg).toBeCloseTo(120.08, 2);
    expect(dBig.j2Deg).toBeCloseTo(60.0, 2);

    const dMoving = applyScaraDisplayDeadband(
      d0,
      makeScara({ j1Deg: 120.02, j2Deg: 60.01, xMm: 10.05, yMm: 245.01, busy: true }),
      0.05
    );
    expect(dMoving.j1Deg).toBeCloseTo(120.02, 2);
  });

  it('telemetryStore 集成：单帧毛刺不触发订阅者通知，计次累加并在 disconnect 时归零', () => {
    telemetryStore.resetOnDisconnect();
    let hits = 0;
    const unsub = telemetryStore.scaraCell.subscribe(() => {
      hits += 1;
    });

    telemetryStore.setScaraState(makeScara({ j1Deg: 90, j2Deg: 90, updatedAtMs: 1000 }));
    expect(hits).toBe(1);

    // 突发毛刺帧被暂扣，不通知 UI / 示波器
    telemetryStore.setScaraState(makeScara({ j1Deg: 0, j2Deg: 90, updatedAtMs: 1200 }));
    expect(hits).toBe(1);
    expect(telemetryStore.scaraCell.get()?.j1Deg).toBe(90);

    // 恢复正常帧 → glitchCount 升为 1
    telemetryStore.setScaraState(makeScara({ j1Deg: 90.01, j2Deg: 90, updatedAtMs: 1400 }));
    expect(hits).toBe(2);
    expect(telemetryStore.scaraGlitchCountCell.get()).toBe(1);

    // 残包计次
    telemetryStore.recordScaraMalformedGlitch();
    expect(telemetryStore.scaraGlitchCountCell.get()).toBe(2);

    // 断线归零
    telemetryStore.resetOnDisconnect();
    expect(telemetryStore.scaraGlitchCountCell.get()).toBe(0);
    unsub();
  });
});
