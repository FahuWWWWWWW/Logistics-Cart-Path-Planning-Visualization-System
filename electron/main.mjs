import { app, BrowserWindow, dialog, ipcMain, Menu, net, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { startWorkbenchServer } from '../server/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(APP_ROOT, 'dist');
const ICON_PATH = path.join(APP_ROOT, 'build-assets', 'icon.png');

const DEV_URL = process.env.GC_ELECTRON_DEV_URL || '';
const INITIAL_PORT = Number(process.env.GC_WORKBENCH_PORT || '8899');

let mainWindow = null;
let serverCtx = null;
let activeFirmwareProc = null;

// 单实例锁：重复双击图标时前置已有窗口
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

function getWindowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  try {
    const raw = fs.readFileSync(getWindowStateFile(), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      width: typeof parsed.width === 'number' && parsed.width >= 1120 ? parsed.width : 1480,
      height: typeof parsed.height === 'number' && parsed.height >= 700 ? parsed.height : 920,
      x: typeof parsed.x === 'number' ? parsed.x : undefined,
      y: typeof parsed.y === 'number' ? parsed.y : undefined,
      isMaximized: Boolean(parsed.isMaximized),
    };
  } catch {
    return { width: 1480, height: 920, isMaximized: false };
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const isMaximized = win.isMaximized();
    const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(
      getWindowStateFile(),
      JSON.stringify({ ...bounds, isMaximized }, null, 2),
      'utf8'
    );
  } catch {
    // ignore
  }
}

/** 探测相邻目录是否已存在 2027 固件仓库，方便开箱自动填充 */
function detectDefaultFirmwareDir() {
  const candidates = [
    path.resolve(APP_ROOT, '..', 'firmware', 'gcLogisticCar_h7'),
    path.resolve(process.cwd(), '..', 'firmware', 'gcLogisticCar_h7'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'Task', 'Chassis_Motion'))) {
      return dir;
    }
  }
  return '';
}

function inspectFirmwareDir(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) {
    return {
      valid: false,
      dirPath: dirPath || '',
      headerPath: '',
      hasCMakePresets: false,
      hasMotionDir: false,
      hasOpenOcdCfg: false,
      defaultFlashCmd: '',
      elfPath: '',
    };
  }
  const motionDir = path.join(dirPath, 'Task', 'Chassis_Motion');
  const headerPath = path.join(motionDir, 'chassis_preset_route.h');
  const hasMotionDir = fs.existsSync(motionDir);
  const hasCMakePresets = fs.existsSync(path.join(dirPath, 'CMakePresets.json'));
  const openOcdCfgRel = 'openocd/daplink_atk_h7.cfg';
  const hasOpenOcdCfg = fs.existsSync(path.join(dirPath, openOcdCfgRel));

  let elfRel = 'build/Debug/gcLogisticCar_h7.elf';
  const debugBuildDir = path.join(dirPath, 'build', 'Debug');
  if (fs.existsSync(debugBuildDir)) {
    const found = fs.readdirSync(debugBuildDir).find((f) => f.endsWith('.elf'));
    if (found) elfRel = `build/Debug/${found}`;
  }

  const defaultFlashCmd = hasOpenOcdCfg
    ? `openocd -f ${openOcdCfgRel} -c "program ${elfRel} verify reset exit"`
    : `openocd -f interface/cmsis-dap.cfg -f target/stm32h7x.cfg -c "program ${elfRel} verify reset exit"`;

  return {
    valid: hasMotionDir,
    dirPath,
    headerPath,
    hasCMakePresets,
    hasMotionDir,
    hasOpenOcdCfg,
    defaultFlashCmd,
    elfPath: elfRel,
  };
}

function sendFirmwareLog(level, line) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('firmware:log', {
      level,
      line,
      ts: Date.now(),
    });
  }
}

function registerIpcHandlers() {
  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return mainWindow.isMaximized();
  });

  ipcMain.handle('window:close', () => {
    mainWindow?.close();
  });

  ipcMain.handle('window:isMaximized', () => {
    return Boolean(mainWindow?.isMaximized());
  });

  ipcMain.handle('app:getMeta', () => ({
    isDesktop: true,
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    port: serverCtx?.port ?? INITIAL_PORT,
    localUrl: serverCtx?.localUrl ?? `http://localhost:${INITIAL_PORT}`,
    lanUrls: serverCtx?.lanUrls ?? [],
    serialDriver: serverCtx?.driver ?? 'unknown',
    defaultFirmwareDir: detectDefaultFirmwareDir(),
  }));

  ipcMain.handle('app:openExternal', async (_ev, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle('firmware:selectDir', async (_ev, defaultPath) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择 STM32H7 固件工程根目录（含 Task/Chassis_Motion）',
      defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : detectDefaultFirmwareDir() || undefined,
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true };
    }
    return { canceled: false, info: inspectFirmwareDir(res.filePaths[0]) };
  });

  ipcMain.handle('firmware:inspectDir', async (_ev, dirPath) => {
    return inspectFirmwareDir(String(dirPath || ''));
  });

  ipcMain.handle('firmware:writeHeader', async (_ev, payload) => {
    const dirPath = String(payload?.dirPath || '');
    const content = String(payload?.content || '');
    if (!dirPath || !content) {
      return { ok: false, error: '固件目录或头文件内容为空' };
    }
    const motionDir = path.join(dirPath, 'Task', 'Chassis_Motion');
    if (!fs.existsSync(motionDir)) {
      return { ok: false, error: `目录中未找到 Task/Chassis_Motion：${dirPath}` };
    }
    const targetPath = path.join(motionDir, 'chassis_preset_route.h');
    const tmpPath = `${targetPath}.tmp`;
    try {
      fs.writeFileSync(tmpPath, content, 'utf8');
      fs.renameSync(tmpPath, targetPath);
      sendFirmwareLog('SYS', `[直写成功] 已原子覆盖 ${targetPath} (${Buffer.byteLength(content, 'utf8')} B)`);
      return { ok: true, targetPath, bytes: Buffer.byteLength(content, 'utf8') };
    } catch (err) {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
      const msg = err instanceof Error ? err.message : String(err);
      sendFirmwareLog('ERR', `[直写失败] ${msg}`);
      return { ok: false, error: msg };
    }
  });

  ipcMain.handle('firmware:cancelTask', async () => {
    if (!activeFirmwareProc) return { ok: false };
    try {
      activeFirmwareProc.kill('SIGTERM');
      sendFirmwareLog('WARN', '[任务中止] 已请求终止当前编译/烧录进程');
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('firmware:runTask', async (_ev, payload) => {
    if (activeFirmwareProc) {
      return { ok: false, error: '已有固件编译或烧录任务正在执行，请等待完成或先中止' };
    }
    const dirPath = String(payload?.dirPath || '');
    const kind = String(payload?.kind || 'build_debug');
    const customCommand = String(payload?.customCommand || '').trim();
    if (!dirPath || !fs.existsSync(dirPath)) {
      return { ok: false, error: '请先绑定有效的本地固件工程根目录' };
    }

    const info = inspectFirmwareDir(dirPath);
    let commandLine = '';
    let label = '';

    if (kind === 'build_debug') {
      commandLine = 'cmake --build --preset Debug';
      label = 'CMake 编译 (Debug)';
    } else if (kind === 'build_release') {
      commandLine = 'cmake --build --preset Release';
      label = 'CMake 编译 (Release)';
    } else if (kind === 'flash_openocd') {
      commandLine = customCommand || info.defaultFlashCmd;
      label = 'OpenOCD 烧录';
    } else if (kind === 'custom' && customCommand) {
      commandLine = customCommand;
      label = '自定义命令';
    } else {
      return { ok: false, error: '未知固件任务类型或命令为空' };
    }

    const startedAt = Date.now();
    sendFirmwareLog('SYS', `[${label}] cwd=${dirPath}`);
    sendFirmwareLog('SYS', `$ ${commandLine}`);

    return await new Promise((resolve) => {
      const child = spawn(commandLine, {
        cwd: dirPath,
        shell: true,
        windowsHide: true,
        env: { ...process.env },
      });
      activeFirmwareProc = child;

      const pipeStream = (stream, level) => {
        let buf = '';
        stream.on('data', (chunk) => {
          buf += chunk.toString('utf8');
          const lines = buf.split(/\r?\n/);
          buf = lines.pop() ?? '';
          for (const line of lines) {
            if (line.trim()) sendFirmwareLog(level, line);
          }
        });
        stream.on('end', () => {
          if (buf.trim()) sendFirmwareLog(level, buf.trim());
        });
      };

      pipeStream(child.stdout, 'OUT');
      pipeStream(child.stderr, 'ERR');

      child.on('error', (err) => {
        activeFirmwareProc = null;
        const msg = err instanceof Error ? err.message : String(err);
        sendFirmwareLog('ERR', `[${label} 启动失败] ${msg}`);
        resolve({ ok: false, exitCode: -1, durationMs: Date.now() - startedAt, error: msg, command: commandLine });
      });

      child.on('close', (code) => {
        activeFirmwareProc = null;
        const durationMs = Date.now() - startedAt;
        const ok = code === 0;
        sendFirmwareLog(
          ok ? 'SYS' : 'ERR',
          `[${label} ${ok ? '完成' : '失败'}] exit=${code} · 耗时 ${(durationMs / 1000).toFixed(2)}s`
        );
        resolve({ ok, exitCode: code ?? -1, durationMs, command: commandLine });
      });
    });
  });
}

async function createMainWindow() {
  const state = loadWindowState();

  // 隐藏原生顶部菜单栏，打造纯深色航空 HUD 外观
  Menu.setApplicationMenu(null);

  const win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 1120,
    minHeight: 700,
    frame: false,
    show: false,
    backgroundColor: '#0b0e14',
    title: 'GC-2027 自主物流底盘地面站',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow = win;

  win.once('ready-to-show', () => {
    if (state.isMaximized) {
      win.maximize();
    }
    win.show();
  });

  win.on('maximize', () => win.webContents.send('window:maximized-changed', true));
  win.on('unmaximize', () => win.webContents.send('window:maximized-changed', false));
  win.on('close', () => saveWindowState(win));
  win.on('closed', () => {
    mainWindow = null;
  });

  // 外部链接交由系统浏览器打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const targetUrl = DEV_URL || serverCtx.localUrl;
  await win.loadURL(targetUrl);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  try {
    serverCtx = await startWorkbenchServer({
      distDir: DIST_DIR,
      rootDir: APP_ROOT,
      host: '0.0.0.0',
      port: INITIAL_PORT,
      bridgeOnly: Boolean(DEV_URL),
      silent: true,
      autoBuild: false,
      otaDir: path.join(app.getPath('userData'), 'ota'),
      shellVersion: app.getVersion(),
      otaFetch: (url, init) => net.fetch(url, init),
    });
  } catch (err) {
    dialog.showErrorBox(
      'GC-2027 地面站启动失败',
      `内嵌串口与静态服务启动异常：\n${err instanceof Error ? err.message : String(err)}`
    );
    app.quit();
    return;
  }

  registerIpcHandlers();
  await createMainWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', async () => {
  if (activeFirmwareProc) {
    try { activeFirmwareProc.kill('SIGTERM'); } catch { /* ignore */ }
    activeFirmwareProc = null;
  }
  if (serverCtx) {
    const ctx = serverCtx;
    serverCtx = null;
    await ctx.close().catch(() => {});
  }
});
