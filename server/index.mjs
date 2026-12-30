#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile, execSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { SerialBridge } from './serialBridge.mjs';

const execFileAsync = promisify(execFile);
const VISION_SERVICE_UNIT = 'gc-vision.service';
const ALLOWED_VISION_ACTIONS = new Set(['start', 'restart', 'stop']);

async function queryVisionServiceState() {
  if (process.platform !== 'linux') {
    return { ok: false, supported: false, service: VISION_SERVICE_UNIT, active: false, state: 'unsupported', error: '仅树莓派/Linux 端支持视觉服务托管' };
  }
  try {
    const { stdout } = await execFileAsync('systemctl', ['--user', 'is-active', VISION_SERVICE_UNIT], { timeout: 5000 });
    const state = String(stdout || '').trim() || 'unknown';
    return { ok: true, supported: true, service: VISION_SERVICE_UNIT, active: state === 'active', state };
  } catch (err) {
    const state = String(err?.stdout || '').trim() || 'inactive';
    return { ok: true, supported: true, service: VISION_SERVICE_UNIT, active: false, state };
  }
}
import { QrSerialBridge } from './qrBridge.mjs';
import { loadPortPrefs, savePortPrefs } from './portPrefs.mjs';
import { getRouteStorePath, loadSharedRouteStore, saveSharedRouteStore } from './routeStore.mjs';
import { OtaUpdater } from './otaUpdater.mjs';
import { createLanBeacon, LAN_BEACON_PORT } from './lanBeacon.mjs';
import { discoverLanDevices } from './visionDiscover.mjs';

function readJsonBody(req, maxBytes = 16384) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) reject(new Error('请求体过大'));
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('无效 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

// 解析命令行参数
const args = process.argv.slice(2);
const hasFlag = (flag) => args.includes(flag);
const getArg = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const BRIDGE_ONLY = hasFlag('--bridge-only');
const LAUNCH_APP = hasFlag('--app');
const LAUNCH_BROWSER = hasFlag('--open');
const HOST = getArg('--host', '0.0.0.0');
const INITIAL_PORT = Number(getArg('--port', process.env.PORT || '8899'));
const CLI_MCU_PORT = getArg('--mcu-port', process.env.GC_MCU_PORT || '');
const CLI_MCU_BAUD = Number(getArg('--mcu-baud', process.env.GC_MCU_BAUD || '921600'));
const CLI_QR_PORT = getArg('--qr-port', process.env.GC_QR_PORT || '');
const CLI_QR_BAUD = Number(getArg('--qr-baud', process.env.GC_QR_BAUD || '9600'));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function getLanUrls(port) {
  const nets = os.networkInterfaces();
  const urls = [];
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return urls;
}

function launchDesktopWindow(url, appMode) {
  const platform = process.platform;
  const trySpawn = (cmd, cmdArgs) => {
    try {
      const child = spawn(cmd, cmdArgs, { detached: true, stdio: 'ignore' });
      child.unref();
      return true;
    } catch {
      return false;
    }
  };

  if (platform === 'win32') {
    if (appMode) {
      const candidates = [
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
        path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
        path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env['LOCALAPPDATA'] || '', 'Google\\Chrome\\Application\\chrome.exe'),
      ];
      for (const exe of candidates) {
        if (exe && fs.existsSync(exe)) {
          if (trySpawn(exe, [`--app=${url}`, '--window-size=1440,900'])) return;
        }
      }
    }
    trySpawn('cmd', ['/c', 'start', '', url]);
    return;
  }

  if (platform === 'darwin') {
    if (appMode) {
      if (trySpawn('open', ['-na', 'Google Chrome', '--args', `--app=${url}`])) return;
      if (trySpawn('open', ['-na', 'Microsoft Edge', '--args', `--app=${url}`])) return;
    }
    trySpawn('open', [url]);
    return;
  }

  // Linux / Raspberry Pi
  const linuxBrowsers = ['chromium-browser', 'chromium', 'google-chrome', 'microsoft-edge'];
  for (const bin of linuxBrowsers) {
    try {
      execSync(`command -v ${bin}`, { stdio: 'ignore' });
      const flags = appMode ? [`--app=${url}`, '--window-size=1280,800'] : ['--new-window', url];
      if (trySpawn(bin, flags)) return;
    } catch {
      // continue
    }
  }
  trySpawn('xdg-open', [url]);
}

async function ensureBuiltIfNeeded(distDir, rootDir, bridgeOnly) {
  if (bridgeOnly) return;
  const indexHtml = path.join(distDir, 'index.html');
  if (fs.existsSync(indexHtml)) return;
  console.log('[GC-2027] 未检测到 dist/ 构建产物，正在自动执行 npm run build ...');
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execSync(`${npmCmd} run build`, { cwd: rootDir, stdio: 'inherit' });
}

/**
 * 启动 GC-2027 全栈静态托管 + WebSocket 串口桥服务
 * 既可供 CLI 直接运行，也可由 Electron 主进程零黑框内嵌调用
 */
export async function startWorkbenchServer(options = {}) {
  const distDir = options.distDir || DIST_DIR;
  const rootDir = options.rootDir || ROOT_DIR;
  const host = options.host || HOST;
  const initialPort = Number(options.port ?? INITIAL_PORT);
  const bridgeOnly = Boolean(options.bridgeOnly);
  const silent = Boolean(options.silent);
  const autoBuild = options.autoBuild !== false;

  if (autoBuild) {
    await ensureBuiltIfNeeded(distDir, rootDir, bridgeOnly);
  }

  let pkgMeta = {};
  try {
    pkgMeta = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  } catch {
    pkgMeta = {};
  }
  const otaUpdater = new OtaUpdater({
    builtinDistDir: distDir,
    otaDir: options.otaDir,
    shellVersion: options.shellVersion || pkgMeta.version || '0.0.0',
    repo: options.otaRepo || pkgMeta.gcOta?.repo,
    fetchImpl: options.otaFetch,
  });

  const bridge = new SerialBridge();
  const qrBridge = new QrSerialBridge();
  const routeStorePath = options.routeStorePath || getRouteStorePath();
  const [driver] = await Promise.all([bridge.init(), qrBridge.init()]);
  qrBridge.bindH7Bridge(bridge);
  let lanBeacon = null;

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const pathname = decodeURIComponent(reqUrl.pathname);

    // CORS 方便本地/局域网调试
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // REST API
    if (pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(
        JSON.stringify({
          ok: true,
          name: 'gc2027-path-workbench',
          hostname: os.hostname(),
          platform: process.platform,
          version: pkgMeta.version || '0.0.0',
          ...bridge.getStatus(),
        })
      );
      return;
    }

    if (pathname === '/api/serial/ports') {
      try {
        const ports = await bridge.listPorts();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, driver: bridge.driver, ports }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (pathname === '/api/serial/status') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...bridge.getStatus() }));
      return;
    }

    // 供树莓派视觉 Python 等同机脚本零冲突共享同一根 H7 串口线（无需直接 open /dev/ttyACM0）
    if (pathname === '/api/serial/send' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (typeof body.line === 'string' && body.line.trim()) {
          await bridge.enqueueTx(body.line.trim(), Boolean(body.priority));
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, sent: 'raw' }));
          return;
        }
        if (typeof body.type === 'string' && body.type.trim()) {
          const frame = await bridge.sendJsonFrame(body.type.trim(), body.data ?? {}, Boolean(body.priority));
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, frame }));
          return;
        }
        throw new Error('请提供 type (与可选 data) 或原始 JSON line');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const status = msg.includes('串口未打开') ? 503 : 400;
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: msg }));
      }
      return;
    }

    if (pathname === '/api/serial/rx' && req.method === 'GET') {
      const since = Number(reqUrl.searchParams.get('since') || '0');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...bridge.getRxSince(since) }));
      return;
    }

    if (pathname === '/api/serial/stop-reconnect' && req.method === 'POST') {
      bridge.stopReconnect('客户端手动停止 H7 自动重连');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, ...bridge.getStatus() }));
      return;
    }

    if (pathname === '/api/serial/prefs') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, prefs: loadPortPrefs() }));
        return;
      }
      if (req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const prefs = savePortPrefs(body);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, prefs }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
        }
        return;
      }
    }

    // 车上树莓派路线组单一真源共享库（电控 PC 显式发布，7 寸屏 / 视觉 PC 自动拉取）
    if (pathname === '/api/route-store') {
      if (req.method === 'GET') {
        const snapshot = loadSharedRouteStore(routeStorePath);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, ...snapshot }));
        return;
      }
      if (req.method === 'POST') {
        try {
          const body = await readJsonBody(req, 2 * 1024 * 1024);
          const saved = saveSharedRouteStore(body, routeStorePath);
          bridge.broadcast({
            kind: 'route_store_updated',
            rev: saved.rev,
            updatedAt: saved.updatedAt,
            updatedBy: saved.updatedBy,
          });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, ...saved }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
        }
        return;
      }
    }

    // 独立二维码模块纯 ASCII 第二串口 API
    if (pathname === '/api/qr/status') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...qrBridge.getStatus() }));
      return;
    }

    if (pathname === '/api/qr/open' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const portPath = String(body.path || '').trim();
        if (!portPath) throw new Error('请指定二维码串口号');
        if (bridge.isOpen && bridge.currentPortPath === portPath) {
          throw new Error(`串口 ${portPath} 已被 STM32H7 底盘占用，请选择二维码模块独立串口`);
        }
        const st = await qrBridge.openPort(portPath, {
          baudRate: Number(body.baudRate) || 9600,
          dataBits: body.dataBits,
          stopBits: body.stopBits,
          parity: body.parity,
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, ...st }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (pathname === '/api/qr/close' && req.method === 'POST') {
      await qrBridge.closePort('客户端请求断开');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, ...qrBridge.getStatus() }));
      return;
    }

    if (pathname === '/api/qr/stop-reconnect' && req.method === 'POST') {
      qrBridge.stopReconnect('客户端手动停止扫码口自动重连');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, ...qrBridge.getStatus() }));
      return;
    }

    if (pathname === '/api/qr/push' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const rawCode = String(body.code ?? body.raw ?? '').trim();
        if (!rawCode) throw new Error('缺少 code 字段');
        const scan = qrBridge.pushExternalCode(rawCode, 'http');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, scan, h7Delivery: qrBridge.h7Delivery }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (pathname === '/api/qr/config' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const mode = body.forwardMode === 'debug_intercept' ? 'debug_intercept' : 'live';
        const st = qrBridge.setForwardMode(mode);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, ...st }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (pathname === '/api/qr/resend' && req.method === 'POST') {
      try {
        const st = qrBridge.resendToH7();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, ...st }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    // 内置虚拟下位机 MOCK://STM32H7 状态与故障注入接口
    if (pathname === '/api/mock/state' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...bridge.getMockState() }));
      return;
    }

    if (pathname === '/api/mock/fault' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const st = bridge.setMockFaults(body);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, ...st }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (pathname === '/api/mock/reset' && req.method === 'POST') {
      try {
        const st = bridge.resetMock();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, ...st }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    // OTA 前端双轨热更新 API（PC 便携 .exe 与树莓派共用）
    if (pathname === '/api/ota/status' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...otaUpdater.getStatus() }));
      return;
    }

    if (pathname === '/api/ota/confirm' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...otaUpdater.confirmHealthy() }));
      return;
    }

    if (pathname === '/api/ota/check' && req.method === 'POST') {
      try {
        const result = await otaUpdater.checkForUpdate();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, ...result }));
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (pathname === '/api/ota/apply' && req.method === 'POST') {
      try {
        const result = await otaUpdater.applyUpdate();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, ...result }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (pathname === '/api/ota/rollback' && req.method === 'POST') {
      try {
        const result = otaUpdater.rollbackToBuiltin();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, ...result }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (pathname === '/api/lan/peers' && req.method === 'GET') {
      const peers = lanBeacon ? lanBeacon.getActivePeers() : [];
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(
        JSON.stringify({
          ok: true,
          beaconBound: Boolean(lanBeacon?.isBound()),
          beaconPort: LAN_BEACON_PORT,
          peers,
        })
      );
      return;
    }

    if (pathname === '/api/vision/service') {
      if (req.method === 'GET') {
        const st = await queryVisionServiceState();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(st));
        return;
      }
      if (req.method === 'POST') {
        if (process.platform !== 'linux') {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, supported: false, error: '仅树莓派/Linux 端支持视觉服务托管' }));
          return;
        }
        try {
          const body = await readJsonBody(req);
          const action = String(body?.action || 'restart').trim();
          if (!ALLOWED_VISION_ACTIONS.has(action)) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ ok: false, error: `不支持的操作: ${action}` }));
            return;
          }
          if (action === 'start' || action === 'restart') {
            await execFileAsync('systemctl', ['--user', 'reset-failed', VISION_SERVICE_UNIT], { timeout: 5000 }).catch(() => {});
          }
          await execFileAsync('systemctl', ['--user', action, VISION_SERVICE_UNIT], { timeout: 12000 });
          const st = await queryVisionServiceState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ...st, action }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, supported: true, error: err instanceof Error ? err.message : String(err) }));
        }
        return;
      }
    }

    if (pathname === '/api/vision/discover' && req.method === 'GET') {
      try {
        const visionPortParam = Number(reqUrl.searchParams.get('port') || 8080);
        const bridgePortParam = Number(reqUrl.searchParams.get('bridgePort') || 8899);
        const hintParam = reqUrl.searchParams.get('hint') || '';
        const hints = hintParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const scanSubnet = reqUrl.searchParams.get('subnet') !== '0';
        const result = await discoverLanDevices({
          visionPort: visionPortParam,
          bridgePort: bridgePortParam,
          hints,
          beaconPeers: lanBeacon ? lanBeacon.getActivePeers() : [],
          scanSubnet,
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(
          JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
            devices: [],
            candidates: [],
          })
        );
      }
      return;
    }

    // 兜底：任何未匹配的 /api/* 一律返回 JSON 404，杜绝落入 SPA HTML 引发解析异常
    if (pathname.startsWith('/api/')) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error: `未知接口: ${req.method} ${pathname}` }));
      return;
    }

    if (bridgeOnly) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('GC-2027 Serial Bridge Running (/ws/serial, /api/serial/ports)');
      return;
    }

    // 静态资源服务 + SPA fallback（动态读取当前激活的 OTA 目录；字体/静态附件缺失时无缝回退至出厂内置 distDir）
    const activeDistDir = otaUpdater.getActiveDistDir();
    const safeRel = path.normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.[/\\])+/, '');
    const reqExt = path.extname(pathname).toLowerCase();
    const isStaticAssetReq =
      pathname.startsWith('/assets/') ||
      ['.js', '.mjs', '.css', '.woff2', '.png', '.jpg', '.jpeg', '.svg', '.ico', '.json', '.map', '.webmanifest'].includes(reqExt);
    let targetFile = path.join(activeDistDir, safeRel);
    if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
      const builtinFallback = path.join(distDir, safeRel);
      if (pathname !== '/' && activeDistDir !== distDir && fs.existsSync(builtinFallback) && !fs.statSync(builtinFallback).isDirectory()) {
        targetFile = builtinFallback;
      } else if (isStaticAssetReq) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end('404 Asset Not Found');
        return;
      } else {
        targetFile = path.join(activeDistDir, 'index.html');
      }
    }

    const ext = path.extname(targetFile).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const baseName = path.basename(targetFile);
    const noCache = ext === '.html' || ext === '.webmanifest' || baseName === 'sw.js' || baseName === 'ota-meta.json';

    fs.readFile(targetFile, (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Not Found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': noCache ? 'no-cache' : 'public, max-age=31536000, immutable',
      });
      res.end(content);
    });
  });

  bridge.attachToServer(server, '/ws/serial');
  qrBridge.attachToServer(server, '/ws/qr');

  const boundPort = await new Promise((resolve, reject) => {
    const tryListen = (port) => {
      const onErr = (err) => {
        if (err.code === 'EADDRINUSE' && port < initialPort + 20) {
          tryListen(port + 1);
        } else {
          reject(err);
        }
      };
      server.once('error', onErr);
      server.listen(port, host, () => {
        server.off('error', onErr);
        resolve(port);
      });
    };
    tryListen(initialPort);
  });

  const localUrl = `http://localhost:${boundPort}`;
  const lanUrls = getLanUrls(boundPort);

  // 启动零依赖 UDP 局域网广播信标（树莓派/服务端每 2s 广播自身 IP、:8899 串口桥与 :8080 视觉状态；PC 端零扫描秒级收包）
  if (!options.disableLanBeacon) {
    lanBeacon = createLanBeacon({
      beaconPort: Number(options.lanBeaconPort ?? LAN_BEACON_PORT),
      bridgePort: boundPort,
      visionPort: Number(options.visionPort ?? 8080),
      version: pkgMeta.version || '0.0.0',
      getSerialStatus: () => bridge.getStatus(),
    });
    await lanBeacon.start().catch(() => {});
  }

  // 开机自动连接策略：CLI / 环境变量 (--mcu-port / --qr-port) 优先；否则仅在用户勾选了「下次启动自连」时静默启用
  const savedPrefs = options.skipAutoConnect ? null : loadPortPrefs();
  const bootMcuPort = options.mcuPort ?? (CLI_MCU_PORT || (savedPrefs?.mcu?.autoConnectOnBoot ? savedPrefs.mcu.path : ''));
  const bootMcuBaud = Number(options.mcuBaud ?? (CLI_MCU_PORT ? CLI_MCU_BAUD : savedPrefs?.mcu?.baudRate || 921600));
  const bootQrPort = options.qrPort ?? (CLI_QR_PORT || (savedPrefs?.qr?.autoConnectOnBoot ? savedPrefs.qr.path : ''));
  const bootQrBaud = Number(options.qrBaud ?? (CLI_QR_PORT ? CLI_QR_BAUD : savedPrefs?.qr?.baudRate || 9600));

  if (!options.skipAutoConnect) {
    if (bootMcuPort) {
      bridge.startAutoConnect(bootMcuPort, { baudRate: bootMcuBaud }).catch(() => {});
    }
    if (bootQrPort && bootQrPort !== bootMcuPort) {
      qrBridge.startAutoConnect(bootQrPort, { baudRate: bootQrBaud }).catch(() => {});
    }
  }

  if (!silent) {
    const ports = await bridge.listPorts().catch(() => []);
    console.log('');
    console.log('┌──────────────────────────────────────────────────────────┐');
    console.log('│  GC-2027 自主物流底盘工作台 · 现代服务与串口桥已就绪      │');
    console.log('└──────────────────────────────────────────────────────────┘');
    console.log(`  ▸ 模式      : ${bridgeOnly ? '纯串口桥接 (--bridge-only)' : '全栈工作台 (PWA + WS 串口桥)'}`);
    console.log(`  ▸ 本机访问  : ${localUrl}`);
    if (lanUrls.length > 0) {
      lanUrls.forEach((u, idx) => {
        console.log(`  ▸ ${idx === 0 ? '局域网远程' : '          '}: ${u}  (自动启用远程 WS 串口桥)`);
      });
    }
    console.log(`  ▸ 串口桥驱动: ${driver}  (当前检测到 ${ports.length} 个串口)`);
    console.log(`  ▸ WebSocket : ws://localhost:${boundPort}/ws/serial  |  /ws/qr`);
    if (bootMcuPort) console.log(`  ▸ H7 开机自连: ${bootMcuPort} @ ${bootMcuBaud}bps (断线 2s 自动重连)`);
    if (bootQrPort) console.log(`  ▸ QR 开机自连: ${bootQrPort} @ ${bootQrBaud}bps (断线 2s 自动重连)`);
    console.log('  ▸ 按 Ctrl+C 安全停止服务');
    console.log('');
  }

  const close = async () => {
    await Promise.all([
      lanBeacon ? lanBeacon.stop().catch(() => {}) : Promise.resolve(),
      bridge.closePort('服务正在关闭').catch(() => {}),
      qrBridge.closePort('服务正在关闭').catch(() => {}),
    ]);
    await new Promise((resolve) => {
      server.close(() => resolve());
      setTimeout(resolve, 600);
    });
  };

  return { port: boundPort, localUrl, lanUrls, driver, server, bridge, qrBridge, otaUpdater, lanBeacon, close };
}

async function main() {
  const ctx = await startWorkbenchServer({
    distDir: DIST_DIR,
    rootDir: ROOT_DIR,
    host: HOST,
    port: INITIAL_PORT,
    bridgeOnly: BRIDGE_ONLY,
    silent: false,
  });

  if (!BRIDGE_ONLY && (LAUNCH_APP || LAUNCH_BROWSER)) {
    setTimeout(() => launchDesktopWindow(ctx.localUrl, LAUNCH_APP), 350);
  }

  const shutdown = async () => {
    await ctx.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isDirectCliRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectCliRun) {
  main().catch((err) => {
    console.error('[GC-2027] 启动异常:', err);
    process.exit(1);
  });
}
