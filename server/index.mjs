#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execSync, spawn } from 'node:child_process';
import { SerialBridge } from './serialBridge.mjs';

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

async function ensureBuiltIfNeeded() {
  if (BRIDGE_ONLY) return;
  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) return;
  console.log('[GC-2027] 未检测到 dist/ 构建产物，正在自动执行 npm run build ...');
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execSync(`${npmCmd} run build`, { cwd: ROOT_DIR, stdio: 'inherit' });
}

async function main() {
  await ensureBuiltIfNeeded();

  const bridge = new SerialBridge();
  const driver = await bridge.init();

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
      res.end(JSON.stringify({ ok: true, name: 'gc2027-path-workbench', ...bridge.getStatus() }));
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

    if (BRIDGE_ONLY) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('GC-2027 Serial Bridge Running (/ws/serial, /api/serial/ports)');
      return;
    }

    // 静态资源服务 + SPA fallback
    const safeRel = path.normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.[/\\])+/, '');
    let targetFile = path.join(DIST_DIR, safeRel);
    if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
      targetFile = path.join(DIST_DIR, 'index.html');
    }

    const ext = path.extname(targetFile).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const noCache = ext === '.html' || ext === '.webmanifest' || path.basename(targetFile) === 'sw.js';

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

  const listenOn = (port) => {
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE' && port < INITIAL_PORT + 20) {
        listenOn(port + 1);
      } else {
        console.error('[GC-2027] 服务启动失败:', err);
        process.exit(1);
      }
    });

    server.listen(port, HOST, async () => {
      const localUrl = `http://localhost:${port}`;
      const lanUrls = getLanUrls(port);
      const ports = await bridge.listPorts().catch(() => []);

      console.log('');
      console.log('┌──────────────────────────────────────────────────────────┐');
      console.log('│  GC-2027 自主物流底盘工作台 · 现代服务与串口桥已就绪      │');
      console.log('└──────────────────────────────────────────────────────────┘');
      console.log(`  ▸ 模式      : ${BRIDGE_ONLY ? '纯串口桥接 (--bridge-only)' : '全栈工作台 (PWA + WS 串口桥)'}`);
      console.log(`  ▸ 本机访问  : ${localUrl}`);
      if (lanUrls.length > 0) {
        lanUrls.forEach((u, idx) => {
          console.log(`  ▸ ${idx === 0 ? '局域网远程' : '          '}: ${u}  (自动启用远程 WS 串口桥)`);
        });
      }
      console.log(`  ▸ 串口桥驱动: ${driver}  (当前检测到 ${ports.length} 个串口)`);
      console.log(`  ▸ WebSocket : ws://localhost:${port}/ws/serial`);
      console.log('  ▸ 按 Ctrl+C 安全停止服务');
      console.log('');

      if (!BRIDGE_ONLY && (LAUNCH_APP || LAUNCH_BROWSER)) {
        setTimeout(() => launchDesktopWindow(localUrl, LAUNCH_APP), 350);
      }
    });
  };

  listenOn(INITIAL_PORT);

  const shutdown = async () => {
    await bridge.closePort('服务正在关闭').catch(() => {});
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 600);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[GC-2027] 启动异常:', err);
  process.exit(1);
});
