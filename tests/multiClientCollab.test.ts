import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { SerialBridge } from '../server/serialBridge.mjs';
import { loadSharedRouteStore, saveSharedRouteStore } from '../server/routeStore.mjs';
import { MOCK_H7_PORT_PATH } from '../server/mockH7Device.mjs';

function waitForMsg(
  ws: WebSocket,
  predicate: (msg: any) => boolean,
  timeoutMs = 2000
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error('等待 WebSocket 消息超时'));
    }, timeoutMs);
    const onMessage = (raw: WebSocket.RawData) => {
      try {
        const msg = JSON.parse(String(raw));
        if (predicate(msg)) {
          clearTimeout(timer);
          ws.off('message', onMessage);
          resolve(msg);
        }
      } catch {
        // ignore
      }
    };
    ws.on('message', onMessage);
  });
}

function sendReq(ws: WebSocket, reqId: number, payload: Record<string, unknown>): Promise<any> {
  const p = waitForMsg(ws, (m) => m.reqId === reqId);
  ws.send(JSON.stringify({ reqId, ...payload }));
  return p;
}

describe('multiClientCollab: 视觉 + 电控 + 树莓派多端协同主控锁与路线共享库', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('双端连接共享串口桥：仅 1 端持写主控、只读端拦截 START 但永通 E-STOP、支持平滑接管与断线回落 Pi', async () => {
    const bridge = new SerialBridge();
    await bridge.init();

    const server = http.createServer();
    const wss = bridge.attachToServer(server, '/ws/serial');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    const wsUrl = `ws://127.0.0.1:${addr.port}/ws/serial`;

    const sockets: WebSocket[] = [];
    cleanups.push(async () => {
      for (const s of sockets) {
        try { s.close(); } catch { /* ignore */ }
      }
      await bridge.closePort('test end');
      await new Promise<void>((res) => wss.close(() => res()));
      await new Promise<void>((res) => server.close(() => res()));
    });

    // 1. 树莓派 7 寸屏先接入 → 自动成为唯一写主控并打开虚拟车
    const wsPi = new WebSocket(wsUrl);
    sockets.push(wsPi);
    const piWelcome = await waitForMsg(wsPi, (m) => m.kind === 'welcome');
    expect(piWelcome.isController).toBe(true);
    await sendReq(wsPi, 1, { kind: 'hello', role: 'pi', label: 'Pi 7寸屏' });
    const openRes = await sendReq(wsPi, 2, { kind: 'open', path: MOCK_H7_PORT_PATH });
    expect(openRes.kind).toBe('open_ok');

    // 2. 视觉 PC 后接入 → 自动进入只读围观态，不抢走 Pi 主控
    const wsVision = new WebSocket(wsUrl);
    sockets.push(wsVision);
    const visWelcome = await waitForMsg(wsVision, (m) => m.kind === 'welcome');
    expect(visWelcome.isController).toBe(false);
    expect(visWelcome.controllerLabel).toBe('Pi 7寸屏');
    await sendReq(wsVision, 10, { kind: 'hello', role: 'pc', label: '视觉 PC' });

    // 3. 视觉只读端尝试发 START → 被服务端硬拦截 (READONLY_CLIENT)
    const startLine = JSON.stringify({
      ver: '1.0.0',
      type: 'START',
      seq: 1,
      ts: Date.now(),
      data: { parking: 1 },
    });
    const blockedRes = await sendReq(wsVision, 11, { kind: 'tx', line: startLine });
    expect(blockedRes.kind).toBe('error');
    expect(blockedRes.code).toBe('READONLY_CLIENT');

    // 3b. 只读端发 REQ_RC 放行，发 MANUAL_VEL 硬拦截
    const reqRcLine = JSON.stringify({
      ver: '1.0.0',
      type: 'REQ_RC',
      seq: 15,
      ts: Date.now(),
      data: {},
    });
    const reqRcRes = await sendReq(wsVision, 15, { kind: 'tx', line: reqRcLine });
    expect(reqRcRes.kind).toBe('tx_ok');

    const manualVelLine = JSON.stringify({
      ver: '1.0.0',
      type: 'MANUAL_VEL',
      seq: 16,
      ts: Date.now(),
      data: { vx: 0.35, vy: 0, wz: 0, frame: 'body', ttl_ms: 300 },
    });
    const manualBlocked = await sendReq(wsVision, 16, { kind: 'tx', line: manualVelLine });
    expect(manualBlocked.kind).toBe('error');
    expect(manualBlocked.code).toBe('READONLY_CLIENT');

    // 4. 视觉只读端拍急停 EMERGENCY_STOP → 必须 100% 放行！
    const estopLine = JSON.stringify({
      ver: '1.0.0',
      type: 'EMERGENCY_STOP',
      seq: 2,
      ts: Date.now(),
      data: {},
    });
    const estopRes = await sendReq(wsVision, 12, { kind: 'tx', line: estopLine, priority: true });
    expect(estopRes.kind).toBe('tx_ok');

    // 5. 电控 PC 接管主控 → 原主控 Pi 平滑降为只读，电控可正常发 START
    const piDemotedP = waitForMsg(wsPi, (m) => m.kind === 'control' && m.isController === false);
    const claimRes = await sendReq(wsVision, 13, {
      kind: 'claim_control',
      role: 'pc',
      label: '电控 PC',
    });
    expect(claimRes.kind).toBe('control_ok');
    expect(claimRes.isController).toBe(true);
    const piDemoted = await piDemotedP;
    expect(piDemoted.controllerLabel).toBe('电控 PC');

    const okStart = await sendReq(wsVision, 14, { kind: 'tx', line: startLine });
    expect(okStart.kind).toBe('tx_ok');

    // 6. 电控 PC 断线 → 主控权自动回落给在线的 Pi 7寸屏
    const piReclaimedP = waitForMsg(wsPi, (m) => m.kind === 'control' && m.isController === true);
    wsVision.close();
    const piReclaimed = await piReclaimedP;
    expect(piReclaimed.controllerRole).toBe('pi');
    expect(piReclaimed.controllerLabel).toBe('Pi 7寸屏');
  });

  it('WebSocket 心跳巡检：半开假死僵尸主控无 pong 响应时自动踢出并回落主控权给 Pi 7寸屏', async () => {
    const bridge = new SerialBridge();
    await bridge.init();

    const server = http.createServer();
    const wss = bridge.attachToServer(server, '/ws/serial', { pingIntervalMs: 50 });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    const wsUrl = `ws://127.0.0.1:${addr.port}/ws/serial`;

    const sockets: WebSocket[] = [];
    cleanups.push(async () => {
      for (const s of sockets) {
        try { s.close(); } catch { /* ignore */ }
      }
      await bridge.closePort('test end');
      await new Promise<void>((res) => wss.close(() => res()));
      await new Promise<void>((res) => server.close(() => res()));
    });

    const wsPi = new WebSocket(wsUrl);
    sockets.push(wsPi);
    await waitForMsg(wsPi, (m) => m.kind === 'welcome');
    await sendReq(wsPi, 1, { kind: 'hello', role: 'pi', label: 'Pi 7寸屏' });

    const wsPc = new WebSocket(wsUrl);
    sockets.push(wsPc);
    await waitForMsg(wsPc, (m) => m.kind === 'welcome');
    const claimRes = await sendReq(wsPc, 2, {
      kind: 'claim_control',
      role: 'pc',
      label: '合盖笔记本',
    });
    expect(claimRes.isController).toBe(true);

    // 模拟笔记本合盖 / Wi-Fi 断网的半开假死：停止回复 pong 且不再发消息
    const piReclaimedP = waitForMsg(
      wsPi,
      (m) => m.kind === 'control' && m.isController === true,
      1500
    );
    (wsPc as any).pong = () => {};

    const reclaimed = await piReclaimedP;
    expect(reclaimed.controllerRole).toBe('pi');
    expect(reclaimed.controllerLabel).toBe('Pi 7寸屏');
  });

  it('routeStore 服务端共享真源：原子落盘、版本号自增、非法数据拦截', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc2027-route-store-'));
    const storeFile = path.join(tmpDir, 'route-store.json');
    cleanups.push(async () => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    expect(loadSharedRouteStore(storeFile).hasStore).toBe(false);
    expect(() => saveSharedRouteStore({ store: { groups: [] } }, storeFile)).toThrow();

    const s1 = saveSharedRouteStore(
      {
        updatedBy: '电控 PC',
        store: { schemaVersion: 8, activeGroupId: 'g1', groups: [{ id: 'g1', name: 'P1 STD', segments: [{ index: 0 }] }] },
      },
      storeFile
    );
    expect(s1.rev).toBe(1);
    expect(s1.updatedBy).toBe('电控 PC');

    const s2 = saveSharedRouteStore(
      {
        updatedBy: '电控 PC (Flash同步)',
        store: { schemaVersion: 8, activeGroupId: 'g2', groups: [{ id: 'g2', name: 'P2 STD', segments: [{ index: 0 }] }] },
      },
      storeFile
    );
    expect(s2.rev).toBe(2);

    const loaded = loadSharedRouteStore(storeFile);
    expect(loaded.hasStore).toBe(true);
    expect(loaded.rev).toBe(2);
    expect((loaded.store as any).activeGroupId).toBe('g2');
  });
});
