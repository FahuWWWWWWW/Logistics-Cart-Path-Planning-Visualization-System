import os from 'node:os';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { isPrivateLanIpv4 } from './lanBeacon.mjs';

const VIRTUAL_IFACE_RE = /vethernet|wsl|docker|vbox|vmware|loopback|tailscale|zerotier|hamachi|bluetooth/i;

function getLocalLanPrefixes() {
  const prefixes = new Map();
  const selfIps = new Set();
  const nets = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    const isVirtual = VIRTUAL_IFACE_RE.test(name);
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (!isPrivateLanIpv4(addr.address)) continue;
      selfIps.add(addr.address);
      const prefix = addr.address.split('.').slice(0, 3).join('.');
      if (!prefixes.has(prefix) || !isVirtual) {
        prefixes.set(prefix, { prefix, selfIp: addr.address, priority: isVirtual ? 2 : 1 });
      }
    }
  }
  return {
    prefixes: Array.from(prefixes.values()).sort((a, b) => a.priority - b.priority),
    selfIps,
  };
}

function readArpLanHosts() {
  return new Promise((resolve) => {
    execFile('arp', ['-a'], { timeout: 1200, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve([]);
      const matches = stdout.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) || [];
      const unique = [];
      const seen = new Set();
      for (const ip of matches) {
        if (!isPrivateLanIpv4(ip) || seen.has(ip)) continue;
        seen.add(ip);
        unique.push(ip);
      }
      resolve(unique);
    });
  });
}

/**
 * 轻量原生 TCP 端口探活：
 * - 连通立即 destroy 并返回毫秒延迟
 * - 遇到 ECONNREFUSED 毫秒级秒返 null（比直接 HTTP fetch 扫子网快一个数量级）
 */
export function tcpProbe(host, port, timeoutMs = 420) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let settled = false;
    const socket = new net.Socket();
    const finish = (val) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve(val);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(Math.max(1, Date.now() - t0)));
    socket.once('timeout', () => finish(null));
    socket.once('error', () => finish(null));
    try {
      socket.connect(port, host);
    } catch {
      finish(null);
    }
  });
}

export async function probeVisionHttp(host, port, timeoutMs = 650) {
  const url = `http://${host}:${port}`;
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/api/vision/health`, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || data.ok === false || typeof data.fps !== 'number') return null;
    return {
      url,
      port,
      fps: Number(data.fps.toFixed(1)),
      fsmState: typeof data.fsm_state === 'string' ? data.fsm_state : '',
      latencyMs: Math.max(1, Date.now() - t0),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function probeBridgeHttp(host, port, timeoutMs = 650) {
  const httpUrl = `http://${host}:${port}`;
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${httpUrl}/api/health`, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || data.ok !== true || data.name !== 'gc2027-path-workbench') return null;
    return {
      httpUrl,
      wsUrl: `ws://${host}:${port}/ws/serial`,
      port,
      hostname: typeof data.hostname === 'string' ? data.hostname : '',
      platform: typeof data.platform === 'string' ? data.platform : '',
      version: typeof data.version === 'string' ? data.version : '',
      serialOpen: Boolean(data.isOpen),
      serialPort: typeof data.port === 'string' ? data.port : null,
      latencyMs: Math.max(1, Date.now() - t0),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function runPool(items, concurrency, worker) {
  const results = [];
  let idx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const cur = items[idx++];
      const r = await worker(cur);
      if (r) results.push(r);
    }
  });
  await Promise.all(runners);
  return results;
}

function normalizeHost(raw) {
  return String(raw || '')
    .trim()
    .replace(/^(?:https?|wss?):\/\//i, '')
    .split('/')[0]
    .split(':')[0]
    .trim();
}

function mergeDeviceRecord(map, patch) {
  const prev = map.get(patch.host);
  if (!prev) {
    map.set(patch.host, {
      host: patch.host,
      hostname: patch.hostname || '',
      platform: patch.platform || '',
      version: patch.version || '',
      source: patch.source || 'unknown',
      latencyMs: typeof patch.latencyMs === 'number' ? patch.latencyMs : 1,
      visionUrl: patch.visionOnline && patch.visionUrl ? patch.visionUrl : null,
      visionOnline: Boolean(patch.visionOnline),
      visionPort: patch.visionPort || 8080,
      fps: typeof patch.fps === 'number' ? patch.fps : 0,
      fsmState: patch.fsmState || '',
      bridgeUrl: patch.bridgeOnline && patch.bridgeUrl ? patch.bridgeUrl : null,
      bridgeHttpUrl: patch.bridgeOnline && patch.bridgeHttpUrl ? patch.bridgeHttpUrl : null,
      bridgeOnline: Boolean(patch.bridgeOnline),
      bridgePort: patch.bridgePort || 8899,
      serialOpen: Boolean(patch.serialOpen),
      serialPort: patch.serialPort || null,
      lastSeenMs: patch.lastSeenMs || Date.now(),
    });
    return;
  }

  // 合并双端口信息：保留更丰富的元数据与更优延迟
  const nextSource = prev.source === 'udp-beacon' ? prev.source : (patch.source || prev.source);
  map.set(patch.host, {
    ...prev,
    hostname: patch.hostname || prev.hostname,
    platform: patch.platform || prev.platform,
    version: patch.version || prev.version,
    source: nextSource,
    latencyMs:
      typeof patch.latencyMs === 'number'
        ? Math.min(prev.latencyMs, patch.latencyMs)
        : prev.latencyMs,
    visionOnline: prev.visionOnline || Boolean(patch.visionOnline),
    visionUrl: patch.visionOnline && patch.visionUrl ? patch.visionUrl : prev.visionUrl,
    visionPort: patch.visionPort || prev.visionPort,
    fps: patch.visionOnline && typeof patch.fps === 'number' ? patch.fps : prev.fps,
    fsmState: patch.fsmState || prev.fsmState,
    bridgeOnline: prev.bridgeOnline || Boolean(patch.bridgeOnline),
    bridgeUrl: patch.bridgeOnline && patch.bridgeUrl ? patch.bridgeUrl : prev.bridgeUrl,
    bridgeHttpUrl: patch.bridgeOnline && patch.bridgeHttpUrl ? patch.bridgeHttpUrl : prev.bridgeHttpUrl,
    bridgePort: patch.bridgePort || prev.bridgePort,
    serialOpen: patch.bridgeOnline ? Boolean(patch.serialOpen) : prev.serialOpen,
    serialPort: patch.serialPort ?? prev.serialPort,
    lastSeenMs: Math.max(prev.lastSeenMs, patch.lastSeenMs || 0),
  });
}

async function probeHostBothServices(host, visionPort, bridgePort, timeoutMs, source, useTcpPrecheck = false) {
  let canVision = true;
  let canBridge = true;

  if (useTcpPrecheck) {
    const [vTcp, bTcp] = await Promise.all([
      tcpProbe(host, visionPort, timeoutMs),
      tcpProbe(host, bridgePort, timeoutMs),
    ]);
    canVision = vTcp !== null;
    canBridge = bTcp !== null;
    if (!canVision && !canBridge) return null;
  }

  const httpTimeout = useTcpPrecheck ? 700 : timeoutMs;
  const [vis, br] = await Promise.all([
    canVision ? probeVisionHttp(host, visionPort, httpTimeout) : Promise.resolve(null),
    canBridge ? probeBridgeHttp(host, bridgePort, httpTimeout) : Promise.resolve(null),
  ]);

  if (!vis && !br) return null;

  return {
    host,
    hostname: br?.hostname || '',
    platform: br?.platform || '',
    version: br?.version || '',
    source,
    latencyMs: Math.min(vis?.latencyMs ?? 9999, br?.latencyMs ?? 9999),
    visionOnline: Boolean(vis),
    visionUrl: vis ? vis.url : null,
    visionPort,
    fps: vis?.fps ?? 0,
    fsmState: vis?.fsmState ?? '',
    bridgeOnline: Boolean(br),
    bridgeUrl: br ? br.wsUrl : null,
    bridgeHttpUrl: br ? br.httpUrl : null,
    bridgePort,
    serialOpen: Boolean(br?.serialOpen),
    serialPort: br?.serialPort ?? null,
    lastSeenMs: Date.now(),
  };
}

/**
 * 赛场级三合一局域网设备自动发现（零外部依赖）：
 * 0) 阶段 0（0ms）：直接读取 UDP 48899 广播信标内存缓存（树莓派开机 2s 内主动现身）
 * 1) 阶段 1（< 650ms）：并发探活历史提示 IP + raspberrypi.local / gc-pi.local + 本机 ARP 表活跃主机 + 127.0.0.1（双端口 :8080 & :8899）
 * 2) 阶段 2（兜底，< 1.2s）：若尚未发现远端设备，用原生 TCP 64 并发扫遍本机物理 /24 网段的 :8080 与 :8899，仅对连通 IP 拉 HTTP 健康检查
 */
export async function discoverLanDevices(opts = {}) {
  const t0 = Date.now();
  const visionPort = Math.max(1, Math.min(65535, Number(opts.visionPort ?? opts.port) || 8080));
  const bridgePort = Math.max(1, Math.min(65535, Number(opts.bridgePort) || 8899));
  const hints = Array.isArray(opts.hints) ? opts.hints : [];
  const beaconPeers = Array.isArray(opts.beaconPeers) ? opts.beaconPeers : [];
  const includeLocal = opts.includeLocal !== false;
  const scanSubnet = opts.scanSubnet !== false;

  const { prefixes, selfIps } = getLocalLanPrefixes();
  const isSelfHost = (h) => h === '127.0.0.1' || h === 'localhost' || selfIps.has(h);

  const deviceMap = new Map();
  const seenHosts = new Set();

  // 阶段 0：合入 UDP 被动广播信标缓存（0ms）
  for (const peer of beaconPeers) {
    const h = normalizeHost(peer?.host);
    if (!h) continue;
    seenHosts.add(h);
    const vp = Number(peer.visionPort) || visionPort;
    const bp = Number(peer.bridgePort) || bridgePort;
    mergeDeviceRecord(deviceMap, {
      host: h,
      hostname: peer.hostname || '',
      platform: peer.platform || '',
      version: peer.version || '',
      source: 'udp-beacon',
      latencyMs: 1,
      visionOnline: Boolean(peer.visionOnline),
      visionUrl: peer.visionOnline ? `http://${h}:${vp}` : null,
      visionPort: vp,
      fps: typeof peer.fps === 'number' ? peer.fps : 0,
      fsmState: peer.fsmState || '',
      bridgeOnline: peer.bridgeOnline !== false,
      bridgeUrl: peer.bridgeOnline !== false ? `ws://${h}:${bp}/ws/serial` : null,
      bridgeHttpUrl: peer.bridgeOnline !== false ? `http://${h}:${bp}` : null,
      bridgePort: bp,
      serialOpen: Boolean(peer.serialOpen),
      serialPort: peer.serialPort ?? null,
      lastSeenMs: peer.lastSeenMs || Date.now(),
    });
  }

  // 阶段 1：热点主机并发探测（历史提示 + mDNS + ARP + 可选本机 127.0.0.1）
  const stage1 = [];
  const pushHost = (raw, source) => {
    const clean = normalizeHost(raw);
    if (!clean || seenHosts.has(clean)) return;
    seenHosts.add(clean);
    stage1.push({ host: clean, source });
  };

  for (const h of hints) pushHost(h, 'hint');
  if (opts.skipMdns !== true) {
    pushHost('raspberrypi.local', 'mdns');
    pushHost('gc-pi.local', 'mdns');
  }
  if (opts.skipArp !== true) {
    const arpHosts = await readArpLanHosts();
    for (const ip of arpHosts) {
      if (!selfIps.has(ip)) pushHost(ip, 'arp');
    }
  }
  if (includeLocal) {
    pushHost('127.0.0.1', 'local');
  }

  const stage1Hits = await runPool(stage1, 24, (item) =>
    probeHostBothServices(item.host, visionPort, bridgePort, 650, item.source, false)
  );
  for (const dev of stage1Hits) mergeDeviceRecord(deviceMap, dev);

  // 阶段 2：若无任何远端设备（排除本机 127.0.0.1 与本机网卡 IP），TCP 64 并发全网段补扫
  const hasRemote = Array.from(deviceMap.values()).some((d) => !isSelfHost(d.host));
  if (!hasRemote && scanSubnet) {
    const targetPrefixes = prefixes.filter((p) => p.priority === 1).slice(0, 2);
    const subnetTargets = [];
    for (const p of targetPrefixes) {
      for (let d = 1; d <= 254; d++) {
        const ip = `${p.prefix}.${d}`;
        if (selfIps.has(ip) || seenHosts.has(ip)) continue;
        seenHosts.add(ip);
        subnetTargets.push({ host: ip, source: 'tcp-subnet' });
      }
    }
    if (subnetTargets.length > 0) {
      const extraHits = await runPool(subnetTargets, 64, (item) =>
        probeHostBothServices(item.host, visionPort, bridgePort, 420, item.source, true)
      );
      for (const dev of extraHits) mergeDeviceRecord(deviceMap, dev);
    }
  }

  // 过滤：如果本机 127.0.0.1 只有自身串口桥（未开视觉），不把它当成“搜到的树莓派”造成误导
  const devices = Array.from(deviceMap.values()).filter((d) => {
    if (isSelfHost(d.host) && !d.visionOnline) return false;
    return d.visionOnline || d.bridgeOnline;
  });

  // 排序：远端设备 > 本机回环；视觉在线 > 仅串口桥在线；Linux 树莓派优先；UDP信标优先；最后按延迟升序
  devices.sort((a, b) => {
    const aLocal = isSelfHost(a.host) ? 1 : 0;
    const bLocal = isSelfHost(b.host) ? 1 : 0;
    if (aLocal !== bLocal) return aLocal - bLocal;

    const aVis = a.visionOnline ? 0 : 1;
    const bVis = b.visionOnline ? 0 : 1;
    if (aVis !== bVis) return aVis - bVis;

    const aLinux = a.platform === 'linux' ? 0 : 1;
    const bLinux = b.platform === 'linux' ? 0 : 1;
    if (aLinux !== bLinux) return aLinux - bLinux;

    const aBeacon = a.source === 'udp-beacon' ? 0 : 1;
    const bBeacon = b.source === 'udp-beacon' ? 0 : 1;
    if (aBeacon !== bBeacon) return aBeacon - bBeacon;

    return a.latencyMs - b.latencyMs;
  });

  // 保持向后兼容的 candidates（视觉在线设备）
  const candidates = devices
    .filter((d) => d.visionOnline && d.visionUrl)
    .map((d) => ({
      url: d.visionUrl,
      host: d.host,
      port: d.visionPort,
      fps: d.fps,
      fsmState: d.fsmState,
      source: d.source,
      latencyMs: d.latencyMs,
      hostname: d.hostname,
      platform: d.platform,
      bridgeUrl: d.bridgeUrl,
      bridgeOnline: d.bridgeOnline,
    }));

  return {
    ok: true,
    port: visionPort,
    visionPort,
    bridgePort,
    elapsedMs: Date.now() - t0,
    beaconCount: beaconPeers.length,
    devices,
    candidates,
  };
}

export const discoverLanVisionServices = discoverLanDevices;
