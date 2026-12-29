import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createLanBeacon,
  decodeBeaconPacket,
  encodeBeaconPacket,
  getLocalLanNetworkInfo,
  LAN_BEACON_MAGIC,
} from '../server/lanBeacon.mjs';
import { discoverLanDevices, tcpProbe } from '../server/visionDiscover.mjs';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn().catch(() => {});
  }
});

async function startTempHttp(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<number> {
  const srv = http.createServer(handler);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        srv.close(() => resolve());
      })
  );
  return port;
}

describe('lanBeacon & visionDiscover: 赛场级三合一局域网树莓派自动发现', () => {
  it('UDP 信标编解码校验 magic 与字段，并过滤虚拟网卡广播地址', () => {
    const buf = encodeBeaconPacket({
      instanceId: 'pi-001',
      hostname: 'gc-pi',
      platform: 'linux',
      version: '2.5.2',
      ips: ['192.168.31.95'],
      bridgePort: 8899,
      visionPort: 8080,
      visionOnline: true,
      visionFps: 19.8,
      fsmState: 'IDLE',
      serialOpen: true,
      serialPort: '/dev/gc_mcu',
    });

    const parsed = decodeBeaconPacket(buf, '::ffff:192.168.31.95');
    expect(parsed).not.toBeNull();
    expect(parsed!.host).toBe('192.168.31.95');
    expect(parsed!.hostname).toBe('gc-pi');
    expect(parsed!.platform).toBe('linux');
    expect(parsed!.visionOnline).toBe(true);
    expect(parsed!.fps).toBe(19.8);
    expect(parsed!.bridgePort).toBe(8899);
    expect(parsed!.serialOpen).toBe(true);

    // 非法 magic 直接丢弃
    expect(decodeBeaconPacket(Buffer.from(JSON.stringify({ magic: 'WRONG', instanceId: 'x' })), '192.168.1.2')).toBeNull();
    expect(decodeBeaconPacket(Buffer.from('not-json'), '192.168.1.2')).toBeNull();

    // 虚拟网卡过滤 + 定向广播地址计算
    const netInfo = getLocalLanNetworkInfo({
      WLAN: [{ address: '192.168.31.120', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
      'vEthernet (WSL)': [{ address: '172.24.16.1', netmask: '255.255.240.0', family: 'IPv4', internal: false }],
    } as any);
    expect(netInfo.broadcastAddresses).toContain('192.168.31.255');
    expect(netInfo.broadcastAddresses).toContain('255.255.255.255');
    expect(netInfo.broadcastAddresses).not.toContain('172.24.31.255');
    expect(LAN_BEACON_MAGIC).toBe('GC2027_BEACON_V1');
  });

  it('UDP 广播信标实测收发、过滤自身并在 TTL 到期后自动淘汰', async () => {
    const receiver = createLanBeacon({
      beaconPort: 0,
      bindAddress: '127.0.0.1',
      enableBroadcast: false,
      enableVisionProbe: false,
      ttlMs: 550,
    });
    const rxInfo = await receiver.start();
    cleanups.push(() => receiver.stop());
    expect(rxInfo.bound).toBe(true);
    expect(rxInfo.port).toBeGreaterThan(0);

    const sender = createLanBeacon({
      beaconPort: 0,
      targetPort: rxInfo.port,
      bindAddress: '127.0.0.1',
      broadcastTargets: ['127.0.0.1'],
      broadcastIntervalMs: 5000,
      enableBroadcast: true,
      enableVisionProbe: false,
      hostname: 'gc-pi-test',
      platform: 'linux',
      version: '2.5.2',
      bridgePort: 8899,
      visionPort: 8080,
    });
    await sender.start();
    cleanups.push(() => sender.stop());

    await new Promise((r) => setTimeout(r, 120));
    const peers = receiver.getActivePeers();
    expect(peers.length).toBe(1);
    expect(peers[0].hostname).toBe('gc-pi-test');
    expect(peers[0].platform).toBe('linux');

    // 等待超过 TTL（550ms）自动淘汰
    await sender.stop();
    await new Promise((r) => setTimeout(r, 620));
    expect(receiver.getActivePeers().length).toBe(0);
  });

  it('tcpProbe 与 discoverLanDevices 正确探活并合并双端口（视觉 + 串口桥）及 UDP 信标排序', async () => {
    const visionPort = await startTempHttp((req, res) => {
      if (req.url === '/api/vision/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, fps: 24.6, fsm_state: 'TRACKING' }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const bridgePort = await startTempHttp((req, res) => {
      if (req.url === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            name: 'gc2027-path-workbench',
            hostname: 'local-dev',
            platform: 'win32',
            version: '2.5.2',
            isOpen: true,
            port: 'COM5',
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    // TCP 探活连通端口立即返回正毫秒数
    const latency = await tcpProbe('127.0.0.1', visionPort, 500);
    expect(latency).not.toBeNull();
    expect(latency!).toBeGreaterThanOrEqual(1);

    // 同时传入一台远端 UDP 信标树莓派 + 本机双服务
    const res = await discoverLanDevices({
      visionPort,
      bridgePort,
      includeLocal: true,
      skipMdns: true,
      skipArp: true,
      scanSubnet: false,
      beaconPeers: [
        {
          host: '192.168.31.95',
          hostname: 'gc-pi',
          platform: 'linux',
          version: '2.5.2',
          visionOnline: true,
          visionPort: 8080,
          fps: 19.8,
          fsmState: 'IDLE',
          bridgeOnline: true,
          bridgePort: 8899,
          serialOpen: true,
          serialPort: '/dev/gc_mcu',
          lastSeenMs: Date.now(),
        },
      ],
    });

    expect(res.ok).toBe(true);
    expect(res.devices.length).toBe(2);
    // 远端 UDP 信标树莓派永远优先于本机 127.0.0.1
    expect(res.devices[0].host).toBe('192.168.31.95');
    expect(res.devices[0].source).toBe('udp-beacon');
    expect(res.devices[0].visionUrl).toBe('http://192.168.31.95:8080');
    expect(res.devices[0].bridgeUrl).toBe('ws://192.168.31.95:8899/ws/serial');

    // 本机 127.0.0.1 双端口（视觉 + 串口桥）成功合并到同一台设备记录
    expect(res.devices[1].host).toBe('127.0.0.1');
    expect(res.devices[1].visionOnline).toBe(true);
    expect(res.devices[1].fps).toBe(24.6);
    expect(res.devices[1].bridgeOnline).toBe(true);
    expect(res.devices[1].serialOpen).toBe(true);
    expect(res.candidates.length).toBe(2);
  });

  it('server/index.mjs 暴露 /api/health、/api/lan/peers 与 /api/vision/discover 真实 HTTP 路由', async () => {
    const freePort = await new Promise<number>((resolve, reject) => {
      const s = net.createServer();
      s.listen(0, '127.0.0.1', () => {
        const a = s.address();
        const p = typeof a === 'object' && a ? a.port : 0;
        s.close(() => resolve(p));
      });
      s.on('error', reject);
    });

    const serverScript = path.resolve(process.cwd(), 'server', 'index.mjs');
    const child = spawn(process.execPath, [serverScript, '--bridge-only', '--host', '127.0.0.1', '--port', String(freePort)], {
      stdio: 'ignore',
      windowsHide: true,
    });
    cleanups.push(async () => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      await new Promise((r) => setTimeout(r, 80));
    });

    const base = `http://127.0.0.1:${freePort}`;
    // 等待子进程端口就绪（最多 4s）
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${base}/api/health`);
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(ready).toBe(true);

    const healthRes = await fetch(`${base}/api/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = await healthRes.json();
    expect(healthJson.ok).toBe(true);
    expect(healthJson.name).toBe('gc2027-path-workbench');
    expect(typeof healthJson.hostname).toBe('string');
    expect(typeof healthJson.platform).toBe('string');

    const peersRes = await fetch(`${base}/api/lan/peers`);
    expect(peersRes.status).toBe(200);
    const peersJson = await peersRes.json();
    expect(peersJson.ok).toBe(true);
    expect(Array.isArray(peersJson.peers)).toBe(true);

    const discRes = await fetch(`${base}/api/vision/discover?port=8080&bridgePort=${freePort}&subnet=0`);
    expect(discRes.status).toBe(200);
    const discJson = await discRes.json();
    expect(discJson.ok).toBe(true);
    expect(Array.isArray(discJson.devices)).toBe(true);
    expect(Array.isArray(discJson.candidates)).toBe(true);
  });
});
