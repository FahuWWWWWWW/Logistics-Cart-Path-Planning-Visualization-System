import dgram from 'node:dgram';
import os from 'node:os';
import crypto from 'node:crypto';

export const LAN_BEACON_PORT = 48899;
export const LAN_BEACON_MAGIC = 'GC2027_BEACON_V1';
export const LAN_BEACON_TTL_MS = 10_000;

const VIRTUAL_IFACE_RE = /vethernet|wsl|docker|vbox|vmware|loopback|tailscale|zerotier|hamachi|bluetooth/i;

export function isPrivateLanIpv4(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || ''));
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
  if (d === 0 || d === 255) return false;
  if (a === 192 && b === 168) return true;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function ipToInt(ip) {
  const parts = ip.split('.').map(Number);
  return (((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + (parts[3] >>> 0)) >>> 0;
}

function intToIp(num) {
  return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.');
}

/**
 * 枚举本机物理局域网 IPv4 及对应的定向广播地址（外加 255.255.255.255）
 */
export function getLocalLanNetworkInfo(nets = os.networkInterfaces()) {
  const localIps = [];
  const broadcastSet = new Set();
  const seenIp = new Set();

  for (const [name, addrs] of Object.entries(nets || {})) {
    if (!addrs) continue;
    const isVirtual = VIRTUAL_IFACE_RE.test(name);
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (!isPrivateLanIpv4(addr.address)) continue;
      if (!seenIp.has(addr.address)) {
        seenIp.add(addr.address);
        localIps.push({ ip: addr.address, iface: name, isVirtual });
      }
      if (!isVirtual && addr.netmask) {
        const bcast = intToIp((ipToInt(addr.address) | (~ipToInt(addr.netmask) >>> 0)) >>> 0);
        broadcastSet.add(bcast);
      }
    }
  }

  broadcastSet.add('255.255.255.255');
  return {
    localIps: localIps.sort((a, b) => Number(a.isVirtual) - Number(b.isVirtual)),
    broadcastAddresses: Array.from(broadcastSet),
  };
}

export function encodeBeaconPacket(payload) {
  return Buffer.from(
    JSON.stringify({
      magic: LAN_BEACON_MAGIC,
      ...payload,
    }),
    'utf8'
  );
}

export function decodeBeaconPacket(buf, remoteAddress = '') {
  try {
    const raw = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || '');
    if (!raw || raw.length > 2048) return null;
    const data = JSON.parse(raw);
    if (!data || data.magic !== LAN_BEACON_MAGIC) return null;
    if (typeof data.instanceId !== 'string' || !data.instanceId) return null;

    const ips = Array.isArray(data.ips) ? data.ips.filter((x) => typeof x === 'string' && isPrivateLanIpv4(x)) : [];
    const rAddr = String(remoteAddress || '').replace(/^::ffff:/, '');
    const host = isPrivateLanIpv4(rAddr) ? rAddr : (ips[0] || rAddr);
    if (!host) return null;

    const bridgePort = Math.max(1, Math.min(65535, Number(data.bridgePort) || 8899));
    const visionPort = Math.max(1, Math.min(65535, Number(data.visionPort) || 8080));

    return {
      instanceId: data.instanceId,
      host,
      ips,
      hostname: typeof data.hostname === 'string' ? data.hostname.slice(0, 64) : '',
      platform: typeof data.platform === 'string' ? data.platform.slice(0, 24) : '',
      version: typeof data.version === 'string' ? data.version.slice(0, 32) : '',
      bridgePort,
      bridgeOnline: data.bridgeOnline !== false,
      visionPort,
      visionOnline: Boolean(data.visionOnline),
      fps: typeof data.visionFps === 'number' && Number.isFinite(data.visionFps) ? Number(data.visionFps.toFixed(1)) : 0,
      fsmState: typeof data.fsmState === 'string' ? data.fsmState.slice(0, 48) : '',
      serialOpen: Boolean(data.serialOpen),
      serialPort: typeof data.serialPort === 'string' ? data.serialPort : null,
      ts: Number(data.ts) || Date.now(),
    };
  } catch {
    return null;
  }
}

async function probeLocalVision(visionPort, timeoutMs = 450) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${visionPort}/api/vision/health`, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return { online: false, fps: 0, fsmState: '' };
    const data = await res.json();
    if (!data || data.ok === false || typeof data.fps !== 'number') {
      return { online: false, fps: 0, fsmState: '' };
    }
    return {
      online: true,
      fps: Number(data.fps.toFixed(1)),
      fsmState: typeof data.fsm_state === 'string' ? data.fsm_state : '',
    };
  } catch {
    return { online: false, fps: 0, fsmState: '' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 零依赖 UDP 局域网广播信标与被动监听器：
 * - 树莓派/服务端每 2s 广播自身 IP、:8899 串口桥与 :8080 视觉健康状态
 * - PC 端被动接收并写入内存表（10s TTL 自动过期），无需扫网即可 0ms 秒出在线树莓派
 * - 端口冲突或受限环境自动优雅降级，不影响主服务
 */
export function createLanBeacon(options = {}) {
  const beaconPort = Number(options.beaconPort ?? LAN_BEACON_PORT);
  const bridgePort = Number(options.bridgePort ?? 8899);
  const visionPort = Number(options.visionPort ?? 8080);
  const version = String(options.version || '0.0.0');
  const broadcastIntervalMs = Math.max(200, Number(options.broadcastIntervalMs ?? 2000));
  const ttlMs = Math.max(500, Number(options.ttlMs ?? LAN_BEACON_TTL_MS));
  const enableBroadcast = options.enableBroadcast !== false;
  const enableVisionProbe = options.enableVisionProbe !== false;
  const includeSelf = Boolean(options.includeSelf);
  const bindAddress = options.bindAddress || '0.0.0.0';
  const customTargets = Array.isArray(options.broadcastTargets) ? options.broadcastTargets : null;
  const getSerialStatus = typeof options.getSerialStatus === 'function' ? options.getSerialStatus : () => ({});

  const instanceId = options.instanceId || crypto.randomBytes(6).toString('hex');
  const peers = new Map();
  let socket = null;
  let bound = false;
  let stopped = false;
  let broadcastTimer = null;
  let visionTimer = null;
  let localVision = { online: false, fps: 0, fsmState: '' };

  const pruneExpired = (now = Date.now()) => {
    for (const [key, peer] of peers.entries()) {
      if (now - peer.lastSeenMs > ttlMs) {
        peers.delete(key);
      }
    }
  };

  const refreshLocalVision = async () => {
    if (!enableVisionProbe || stopped) return;
    localVision = await probeLocalVision(visionPort);
  };

  const buildPayload = () => {
    const netInfo = getLocalLanNetworkInfo();
    const ser = getSerialStatus() || {};
    return {
      instanceId,
      hostname: options.hostname || os.hostname(),
      platform: options.platform || process.platform,
      version,
      ips: netInfo.localIps.filter((x) => !x.isVirtual).map((x) => x.ip),
      bridgePort,
      bridgeOnline: true,
      visionPort,
      visionOnline: localVision.online,
      visionFps: localVision.fps,
      fsmState: localVision.fsmState,
      serialOpen: Boolean(ser.isOpen),
      serialPort: ser.port || null,
      ts: Date.now(),
    };
  };

  const broadcastNow = () => {
    if (!socket || !bound || stopped || !enableBroadcast) return;
    const packet = encodeBeaconPacket(buildPayload());
    const targets = customTargets ?? getLocalLanNetworkInfo().broadcastAddresses;
    const targetPort = Number(options.targetPort ?? beaconPort);
    for (const addr of targets) {
      try {
        socket.send(packet, targetPort, addr, () => {});
      } catch {
        // 忽略个别受限网卡广播失败
      }
    }
  };

  const start = async () => {
    if (stopped) return { bound: false, port: beaconPort };
    socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    socket.on('message', (msg, rinfo) => {
      const parsed = decodeBeaconPacket(msg, rinfo?.address);
      if (!parsed) return;
      if (!includeSelf && parsed.instanceId === instanceId) return;
      peers.set(parsed.host, {
        ...parsed,
        lastSeenMs: Date.now(),
      });
    });

    socket.on('error', () => {
      // 防止未捕获 UDP 异常崩溃主进程
    });

    bound = await new Promise((resolve) => {
      const onError = () => resolve(false);
      socket.once('error', onError);
      try {
        socket.bind(beaconPort, bindAddress, () => {
          socket.off('error', onError);
          try {
            socket.setBroadcast(true);
          } catch {
            // 部分沙箱禁广播时仍可被动接收
          }
          resolve(true);
        });
      } catch {
        socket.off('error', onError);
        resolve(false);
      }
    });

    if (!bound) {
      try {
        socket.close();
      } catch {
        // ignore
      }
      socket = null;
      return { bound: false, port: beaconPort };
    }

    const actualPort = socket.address().port;

    if (enableVisionProbe) {
      await refreshLocalVision();
      visionTimer = setInterval(() => {
        refreshLocalVision().catch(() => {});
      }, 4000);
      visionTimer.unref?.();
    }

    if (enableBroadcast) {
      broadcastNow();
      broadcastTimer = setInterval(broadcastNow, broadcastIntervalMs);
      broadcastTimer.unref?.();
    }

    return { bound: true, port: actualPort };
  };

  const getActivePeers = () => {
    pruneExpired();
    return Array.from(peers.values()).sort((a, b) => b.lastSeenMs - a.lastSeenMs);
  };

  const stop = async () => {
    stopped = true;
    if (broadcastTimer) {
      clearInterval(broadcastTimer);
      broadcastTimer = null;
    }
    if (visionTimer) {
      clearInterval(visionTimer);
      visionTimer = null;
    }
    if (socket) {
      const s = socket;
      socket = null;
      bound = false;
      await new Promise((resolve) => {
        try {
          s.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
  };

  return {
    instanceId,
    start,
    stop,
    broadcastNow,
    getActivePeers,
    isBound: () => bound,
  };
}
