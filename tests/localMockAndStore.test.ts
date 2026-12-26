import { describe, expect, it } from 'vitest';
import { H7SerialClient } from '../src/core/serialProtocol';
import { telemetryStore } from '../src/core/telemetryStore';
import { createBuiltinRouteGroups, replanGroupSegments } from '../src/core/routeGroupBuilder';
import { ProtocolFrame } from '../src/types';

describe('Phase 2 架构能力回归：前端离线 local-mock / telemetryStore / routeGroupBuilder', () => {
  it('H7SerialClient.connectLocalMock 在无后端环境下完整跑通控制帧、故障注入与草案帧', async () => {
    const client = new H7SerialClient();
    const received: ProtocolFrame[] = [];
    client.onFrame((f) => received.push(f));

    await client.connectLocalMock({ telemetryIntervalMs: 0, speedScale: 2.0 });
    expect(client.isConnected()).toBe(true);
    expect(client.getActiveMode()).toBe('local-mock');
    expect(received.some((f) => f.type === 'TELEMETRY')).toBe(true);

    // 测试草案帧 SCARA_MOVE + REQ_DIAG
    await client.sendFrame('SCARA_MOVE', { x_mm: 90, y_mm: 50, z_mm: 60 });
    await client.sendFrame('REQ_DIAG', {});
    expect(received.some((f) => f.type === 'SCARA_STATE' && f.data.x_mm === 90)).toBe(true);
    expect(received.some((f) => f.type === 'HW_DIAG' && Number(f.data.batt_v) > 22)).toBe(true);

    // 测试本地故障注入与复位
    const faults = client.setLocalMockFaults({ lowBattery: true });
    expect(faults?.lowBattery).toBe(true);
    client.resetLocalMock();
    expect(client.getLocalMockFaults()?.lowBattery).toBe(false);

    await client.disconnect();
    expect(client.isConnected()).toBe(false);
  });

  it('telemetryStore 局部订阅精准通知且不污染未订阅切片', () => {
    telemetryStore.resetOnDisconnect();
    telemetryStore.clearTrail();

    let telHits = 0;
    let scaraHits = 0;
    const unsubTel = telemetryStore.telemetryCell.subscribe(() => {
      telHits += 1;
    });
    const unsubScara = telemetryStore.scaraCell.subscribe(() => {
      scaraHits += 1;
    });

    telemetryStore.setTelemetry({
      connected: true,
      lastUpdateMs: Date.now(),
      busVoltage: 24.1,
      matchPhase: 1,
      picked: 0,
      placed: 0,
      odomX: 2.25,
      odomY: 0.15,
      yawDeg: 180,
      hasPose: true,
    });
    expect(telHits).toBe(1);
    expect(scaraHits).toBe(0);

    telemetryStore.appendTrailPoint(2.25, 0.15);
    telemetryStore.appendTrailPoint(2.251, 0.151); // 小于 12mm 去抖不追加
    telemetryStore.appendTrailPoint(2.1, 0.15);
    expect(telemetryStore.trailCell.get()).toHaveLength(2);

    telemetryStore.clearTrail();
    expect(telemetryStore.trailCell.get()).toHaveLength(0);

    unsubTel();
    unsubScara();
  });

  it('routeGroupBuilder 内置 4 套权威路线组可干净构建与重规划', () => {
    const groups = createBuiltinRouteGroups();
    expect(groups).toHaveLength(4);
    expect(groups[0].segments).toHaveLength(8);
    expect(groups[1].startParking).toBe('parking2');

    const replanned = replanGroupSegments(groups[0]);
    expect(replanned.segments).toHaveLength(8);
    expect(replanned.segments.every((s) => s.waypoints.length >= 2)).toBe(true);
  });
});
