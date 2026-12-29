import os from 'node:os';
import { execFile } from 'node:child_process';

function isPrivateLanIpv4(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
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

function getLocalLanPrefixes() {
  const prefixes = new Map();
  const nets = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    // 跳过明显虚拟网卡干扰网段（WSL / Hyper-V / Docker / VPN 仍保留为低优或过滤）
    const lower = name.toLowerCase();
    const isVirtual = /vethernet|wsl|docker|vbox|vmware|loopback|tailscale|zerotier/.test(lower);
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (!isPrivateLanIpv4(addr.address)) continue;
      const prefix = addr.address.split('.').slice(0, 3).join('.');
      if (!prefixes.has(prefix) || !isVirtual) {
        prefixes.set(prefix, { prefix, selfIp: addr.address, priority: isVirtual ? 2 : 1 });
      }
    }
  }
  return Array.from(prefixes.values()).sort((a, b) => a.priority - b.priority);
}

function readArpLanHosts() {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'arp' : 'arp';
    const args = ['-a'];
    execFile(cmd, args, { timeout: 1200, windowsHide: true }, (err, stdout) => {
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

async function probeVisionHost(host, port, timeoutMs, source) {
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
      host,
      port,
      fps: Number(data.fps.toFixed(1)),
      fsmState: typeof data.fsm_state === 'string' ? data.fsm_state : '',
      source,
      latencyMs: Date.now() - t0,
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

/**
 * 零外部依赖局域网树莓派视觉服务快速发现器：
 * 1) 阶段一（< 500ms）：并发探测历史提示 IP + 本机 ARP 表活跃主机 + mDNS (raspberrypi.local) + 127.0.0.1
 * 2) 阶段二（仅阶段一未发现远端树莓派时触发，< 1.5s）：对本机物理局域网 /24 网段并发快扫 :8080/api/vision/health
 */
export async function discoverLanVisionServices(opts = {}) {
  const t0 = Date.now();
  const port = Math.max(1, Math.min(65535, Number(opts.port) || 8080));
  const hints = Array.isArray(opts.hints) ? opts.hints : [];

  const stage1 = [];
  const seenHosts = new Set();
  const pushHost = (host, source) => {
    const clean = String(host || '').trim().replace(/^https?:\/\//i, '').split('/')[0].split(':')[0];
    if (!clean || seenHosts.has(clean)) return;
    seenHosts.add(clean);
    stage1.push({ host: clean, source });
  };

  for (const h of hints) pushHost(h, 'hint');
  pushHost('raspberrypi.local', 'mdns');
  pushHost('gc-pi.local', 'mdns');

  const arpHosts = await readArpLanHosts();
  for (const ip of arpHosts) pushHost(ip, 'arp');
  pushHost('127.0.0.1', 'local');

  let found = await runPool(stage1, 24, (item) =>
    probeVisionHost(item.host, port, 650, item.source)
  );

  // 若阶段一未找到任何局域网远端设备（排除 127.0.0.1），则对物理网卡的 /24 子网做快速并发补充扫描
  const hasRemote = found.some((f) => f.host !== '127.0.0.1');
  if (!hasRemote) {
    const prefixes = getLocalLanPrefixes().filter((p) => p.priority === 1).slice(0, 2);
    const subnetTargets = [];
    for (const p of prefixes) {
      for (let d = 1; d <= 254; d++) {
        const ip = `${p.prefix}.${d}`;
        if (ip === p.selfIp || seenHosts.has(ip)) continue;
        seenHosts.add(ip);
        subnetTargets.push({ host: ip, source: 'subnet' });
      }
    }
    if (subnetTargets.length > 0) {
      const extra = await runPool(subnetTargets, 48, (item) =>
        probeVisionHost(item.host, port, 480, item.source)
      );
      found = found.concat(extra);
    }
  }

  // 排序：局域网远端树莓派优先，本机 127.0.0.1 其次，再按延迟升序
  found.sort((a, b) => {
    const aLocal = a.host === '127.0.0.1' ? 1 : 0;
    const bLocal = b.host === '127.0.0.1' ? 1 : 0;
    if (aLocal !== bLocal) return aLocal - bLocal;
    return a.latencyMs - b.latencyMs;
  });

  return {
    ok: true,
    port,
    elapsedMs: Date.now() - t0,
    candidates: found,
  };
}
