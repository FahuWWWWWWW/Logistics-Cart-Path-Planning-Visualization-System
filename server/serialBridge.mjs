import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';
import { MOCK_H7_PORT_PATH, MockH7Device } from './mockH7Device.mjs';

const execFileAsync = promisify(execFile);
const JSON_LINE_MAX_LEN = 2048;

/**
 * 判定一帧上位机 TX 指令是否允许非主控（只读围观）端直接发送：
 * - 急停 EMERGENCY_STOP 或 priority=true 永远放行（安全第一）
 * - 纯查询/心跳（PING / REQ_DIAG / REQ_BLACKBOX / LIDAR_CTRL(status)）放行，不改变车体运动状态
 */
function isAlwaysAllowedTxLine(line, priority = false) {
  if (priority) return true;
  try {
    const parsed = JSON.parse(String(line || '').trim());
    const type = String(parsed?.type || '').toUpperCase();
    if (
      type === 'EMERGENCY_STOP' ||
      type === 'PING' ||
      type === 'REQ_DIAG' ||
      type === 'REQ_BLACKBOX' ||
      type === 'REQ_RC'
    ) {
      return true;
    }
    if (type === 'LIDAR_CTRL' && parsed?.data?.action === 'status') {
      return true;
    }
    if (type === 'SCARA_CTRL') {
      const act = String(parsed?.data?.action || '').toLowerCase();
      if (act === 'status' || act === 'disable' || act === 'clear_err' || act === 'stop') {
        return true;
      }
    }
  } catch {
    // 非法 JSON 仍交由主控检查拦截
  }
  return false;
}

let serialportPkg = null;
let serialportChecked = false;

async function loadSerialPortPkg() {
  if (serialportChecked) return serialportPkg;
  serialportChecked = true;
  try {
    const mod = await import('serialport');
    if (mod?.SerialPort) {
      serialportPkg = mod;
    }
  } catch {
    serialportPkg = null;
  }
  return serialportPkg;
}

/**
 * 跨平台轻量串口桥接器（WebSocket /ws/serial + REST 状态）
 * - 优先使用 serialport（Windows/Linux/macOS 预编译开箱即用）
 * - Linux/树莓派缺失 serialport 时自动无感降级到原生 stty + /dev/tty* 流
 * - 支持多端 WebSocket 同时围观 10Hz TELEMETRY，任一端可高优先级发送 EMERGENCY_STOP
 */
export class SerialBridge {
  constructor() {
    this.clients = new Set();
    this.clientMeta = new Map();
    this.controllerWs = null;
    this.clientSeq = 0;
    this.driver = 'uninitialized';
    this.isOpen = false;
    this.currentPortPath = null;
    this.currentConfig = { baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none' };

    // 底层连接句柄（三选一：serialport 实例 / linux native fd / 内置 MOCK 虚拟下位机）
    this.spInstance = null;
    this.nativeFd = null;
    this.nativeReadStream = null;
    this.mockDevice = null;
    this.mockOptions = {};

    this.rxBuffer = '';
    this.writeQueue = [];
    this.isWriting = false;
    this.rxListeners = new Set();
    this.openListeners = new Set();

    // 单线共享串口给外部脚本（如 Python 视觉）的增量 RX 环形缓冲与最新遥测快照
    this.rxSeq = 0;
    this.rxHistory = [];
    this.maxRxHistory = 64;
    this.lastTelemetry = null;
    this.httpTxSeq = 90000;

    // 物理断线 2 秒无感自动重连状态机
    this.autoReconnectEnabled = false;
    this.reconnecting = false;
    this.reconnectTimer = null;
    this.reconnectIntervalMs = 2000;
    this.desiredPortPath = null;
    this.desiredConfig = { baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none' };
  }

  onRxLine(cb) {
    this.rxListeners.add(cb);
    return () => this.rxListeners.delete(cb);
  }

  onPortOpened(cb) {
    this.openListeners.add(cb);
    return () => this.openListeners.delete(cb);
  }

  clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  stopReconnect(reason = '已停止自动重连') {
    this.autoReconnectEnabled = false;
    const wasReconnecting = this.reconnecting;
    this.reconnecting = false;
    this.clearReconnectTimer();
    if (wasReconnecting) {
      this.broadcast({ kind: 'status', ...this.getStatus(), reason });
    }
  }

  scheduleReconnect(reason = '串口物理断开，2秒后自动重连') {
    if (!this.autoReconnectEnabled || !this.desiredPortPath) return;
    this.clearReconnectTimer();
    this.reconnecting = true;
    this.broadcast({ kind: 'status', ...this.getStatus(), reason });
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (!this.autoReconnectEnabled || !this.desiredPortPath || this.isOpen) return;
      try {
        await this.openPort(this.desiredPortPath, this.desiredConfig, { fromReconnect: true });
      } catch {
        if (this.autoReconnectEnabled && !this.isOpen) {
          this.scheduleReconnect(`等待 ${this.desiredPortPath} 插入（每 2s 重试）…`);
        }
      }
    }, this.reconnectIntervalMs);
  }

  /** 启动时静默尝试自动连接（串口未插入时自动进入后台 2s 等待态，不抛未捕获异常） */
  async startAutoConnect(portPath, config = {}) {
    if (!portPath) return false;
    this.desiredPortPath = portPath;
    this.desiredConfig = {
      baudRate: Number(config.baudRate) || 115200,
      dataBits: config.dataBits === 7 ? 7 : 8,
      stopBits: config.stopBits === 2 ? 2 : 1,
      parity: ['none', 'even', 'odd'].includes(config.parity) ? config.parity : 'none',
    };
    this.autoReconnectEnabled = true;
    try {
      await this.openPort(this.desiredPortPath, this.desiredConfig, { fromReconnect: true });
      return true;
    } catch {
      this.scheduleReconnect(`开机自连等待 ${portPath} 插入…`);
      return false;
    }
  }

  async init() {
    const mod = await loadSerialPortPkg();
    if (mod) {
      this.driver = 'serialport';
    } else if (process.platform === 'linux') {
      this.driver = 'linux-native';
    } else {
      this.driver = 'unavailable';
    }
    return this.driver;
  }

  getControlSummary() {
    const ctrl = this.controllerWs ? this.clientMeta.get(this.controllerWs) : null;
    return {
      controllerId: ctrl?.id ?? null,
      controllerRole: ctrl?.role ?? null,
      controllerLabel: ctrl?.label ?? null,
      clients: this.clients.size,
    };
  }

  getControlPayloadFor(ws) {
    const meta = this.clientMeta.get(ws);
    return {
      ...this.getControlSummary(),
      clientId: meta?.id ?? null,
      isController: Boolean(ws && this.controllerWs === ws),
    };
  }

  broadcastControlState(reason = '') {
    for (const clientWs of this.clients) {
      if (clientWs.readyState === 1) {
        clientWs.send(
          JSON.stringify({
            kind: 'control',
            ...this.getControlPayloadFor(clientWs),
            ...(reason ? { reason } : {}),
          })
        );
      }
    }
  }

  reassignControllerOnLeave() {
    // 当前主控离场后：优先回落给在线的树莓派 7 寸屏，其次顺延给最早在线的客户端
    let fallbackPi = null;
    let firstClient = null;
    for (const clientWs of this.clients) {
      if (!firstClient) firstClient = clientWs;
      const meta = this.clientMeta.get(clientWs);
      if (meta?.role === 'pi') {
        fallbackPi = clientWs;
        break;
      }
    }
    this.controllerWs = fallbackPi ?? firstClient ?? null;
  }

  getStatus() {
    return {
      driver: this.driver,
      open: this.isOpen,
      port: this.currentPortPath,
      config: this.currentConfig,
      clients: this.clients.size,
      platform: process.platform,
      reconnecting: this.reconnecting,
      targetPort: this.desiredPortPath,
      ...this.getControlSummary(),
    };
  }

  getMockState() {
    if (!this.mockDevice) {
      return { active: false, port: MOCK_H7_PORT_PATH };
    }
    return { active: true, port: MOCK_H7_PORT_PATH, ...this.mockDevice.getState() };
  }

  setMockFaults(patch = {}) {
    if (!this.mockDevice) {
      throw new Error(`虚拟下位机未连接，请先打开串口 ${MOCK_H7_PORT_PATH}`);
    }
    return { active: true, port: MOCK_H7_PORT_PATH, ...this.mockDevice.setFaults(patch) };
  }

  resetMock() {
    if (!this.mockDevice) {
      throw new Error(`虚拟下位机未连接，请先打开串口 ${MOCK_H7_PORT_PATH}`);
    }
    this.mockDevice.reset();
    this.mockDevice.emitTelemetry();
    return { active: true, port: MOCK_H7_PORT_PATH, ...this.mockDevice.getState() };
  }

  async listPorts() {
    await this.init();
    const mockPortEntry = {
      path: MOCK_H7_PORT_PATH,
      manufacturer: '内置虚拟下位机 (免硬件全链路联调)',
      friendlyName: 'MOCK://STM32H7 虚拟底盘/SCARA仿真器',
      vendorId: 'MOCK',
      productId: 'H700',
      serialNumber: 'GC2027-MOCK',
    };
    const appendExtras = (list) => {
      const extras = [];
      if (process.platform === 'linux') {
        const aliases = [
          { path: '/dev/gc_mcu', label: 'GC-2027 固定别名 (STM32H7)' },
          { path: '/dev/gc_qr', label: 'GC-2027 固定别名 (二维码模块)' },
        ];
        const existing = new Set(list.map((p) => p.path));
        for (const a of aliases) {
          if (!existing.has(a.path) && fs.existsSync(a.path)) {
            extras.push({
              path: a.path,
              manufacturer: a.label,
              friendlyName: a.path,
              vendorId: '',
              productId: '',
              serialNumber: '',
            });
          }
        }
      }
      return [...extras, ...list, mockPortEntry];
    };

    if (this.driver === 'serialport' && serialportPkg) {
      const list = await serialportPkg.SerialPort.list();
      return appendExtras(
        list.map((p) => ({
          path: p.path,
          manufacturer: p.manufacturer || '',
          friendlyName: p.friendlyName || p.pnpId || '',
          vendorId: p.vendorId || '',
          productId: p.productId || '',
          serialNumber: p.serialNumber || '',
        }))
      );
    }

    if (process.platform === 'linux') {
      const candidates = [];
      try {
        const entries = fs.readdirSync('/dev');
        for (const name of entries) {
          if (/^(ttyACM|ttyUSB|ttyAMA|ttyS)\d+$/.test(name)) {
            candidates.push({
              path: `/dev/${name}`,
              manufacturer: name.startsWith('ttyACM') ? 'USB CDC Device' : 'Linux Serial',
              friendlyName: `/dev/${name}`,
              vendorId: '',
              productId: '',
              serialNumber: '',
            });
          }
        }
      } catch {
        // ignore
      }
      // 优先把 ttyACM / ttyUSB 排在前面
      candidates.sort((a, b) => {
        const score = (p) => (p.path.includes('ttyACM') ? 0 : p.path.includes('ttyUSB') ? 1 : 2);
        return score(a) - score(b) || a.path.localeCompare(b.path);
      });
      return appendExtras(candidates);
    }

    return appendExtras([]);
  }

  async openPort(portPath, config = {}, opts = {}) {
    await this.init();
    if (!portPath) {
      throw new Error('缺少串口路径参数 path');
    }

    const cfg = {
      baudRate: Number(config.baudRate) || 115200,
      dataBits: config.dataBits === 7 ? 7 : 8,
      stopBits: config.stopBits === 2 ? 2 : 1,
      parity: ['none', 'even', 'odd'].includes(config.parity) ? config.parity : 'none',
    };

    this.clearReconnectTimer();
    if (this.isOpen) {
      await this.closePort('切换串口自动断开', { stopReconnect: false });
    }

    this.rxBuffer = '';
    this.writeQueue = [];
    this.desiredPortPath = portPath;
    this.desiredConfig = cfg;

    if (portPath === MOCK_H7_PORT_PATH) {
      const dev = new MockH7Device({
        ...this.mockOptions,
        ...(opts.mockOptions || {}),
        onEmitLine: (line) => this.handleIncomingChunk(line),
        onDisconnect: (reason) => {
          if (this.mockDevice === dev) {
            this.mockDevice = null;
            this.isOpen = false;
            this.currentPortPath = null;
            if (this.autoReconnectEnabled) {
              this.scheduleReconnect(reason || 'MOCK 模拟断线，正在自动重连…');
            } else {
              this.broadcast({ kind: 'status', ...this.getStatus(), reason: reason || 'MOCK 已断开' });
            }
          }
        },
      });
      this.mockDevice = dev;
      this.isOpen = true;
      this.reconnecting = false;
      this.autoReconnectEnabled = true;
      this.currentPortPath = portPath;
      this.currentConfig = cfg;
      dev.start();
      dev.emitTelemetry();
    } else if (this.driver === 'serialport' && serialportPkg) {
      await new Promise((resolve, reject) => {
        const sp = new serialportPkg.SerialPort({
          path: portPath,
          baudRate: cfg.baudRate,
          dataBits: cfg.dataBits,
          stopBits: cfg.stopBits,
          parity: cfg.parity,
          autoOpen: false,
        });

        sp.open((err) => {
          if (err) {
            reject(new Error(`打开串口 ${portPath} 失败: ${err.message}`));
            return;
          }
          this.spInstance = sp;
          this.isOpen = true;
          this.reconnecting = false;
          this.autoReconnectEnabled = true;
          this.currentPortPath = portPath;
          this.currentConfig = cfg;

          sp.on('data', (chunk) => this.handleIncomingChunk(chunk));
          sp.on('error', (spErr) => {
            if (!this.reconnecting) {
              this.broadcast({ kind: 'error', message: `串口底层异常: ${spErr.message}` });
            }
          });
          sp.on('close', () => {
            if (this.spInstance === sp) {
              this.spInstance = null;
              this.isOpen = false;
              this.currentPortPath = null;
              if (this.autoReconnectEnabled) {
                this.scheduleReconnect('串口物理断开，正在每 2s 自动重连…');
              } else {
                this.broadcast({ kind: 'status', ...this.getStatus(), reason: '串口物理断开' });
              }
            }
          });
          resolve();
        });
      });
    } else if (this.driver === 'linux-native') {
      const parityFlags =
        cfg.parity === 'even'
          ? ['parenb', '-parodd']
          : cfg.parity === 'odd'
            ? ['parenb', 'parodd']
            : ['-parenb'];
      const stopFlag = cfg.stopBits === 2 ? 'cstopb' : '-cstopb';
      const csFlag = cfg.dataBits === 7 ? 'cs7' : 'cs8';

      await execFileAsync('stty', [
        '-F',
        portPath,
        String(cfg.baudRate),
        'raw',
        '-echo',
        '-echoe',
        '-echok',
        '-icanon',
        csFlag,
        stopFlag,
        ...parityFlags,
        'min',
        '1',
        'time',
        '0',
      ]);

      const fd = fs.openSync(portPath, fs.constants.O_RDWR | fs.constants.O_NOCTTY);
      this.nativeFd = fd;
      this.isOpen = true;
      this.reconnecting = false;
      this.autoReconnectEnabled = true;
      this.currentPortPath = portPath;
      this.currentConfig = cfg;

      const rs = fs.createReadStream(null, { fd, autoClose: false, highWaterMark: 4096 });
      this.nativeReadStream = rs;
      rs.on('data', (chunk) => this.handleIncomingChunk(chunk));
      rs.on('error', () => {
        if (this.nativeReadStream === rs && this.isOpen) {
          this.closePort('Linux 串口读取异常', { stopReconnect: false })
            .then(() => this.scheduleReconnect('串口读取异常，正在每 2s 自动重连…'))
            .catch(() => {});
        }
      });
      rs.on('close', () => {
        if (this.nativeReadStream === rs && this.isOpen) {
          this.closePort('串口流已关闭', { stopReconnect: false })
            .then(() => this.scheduleReconnect('串口流断开，正在每 2s 自动重连…'))
            .catch(() => {});
        }
      });
    } else {
      throw new Error('当前环境缺少串口桥驱动（请运行 npm install 安装可选 serialport 依赖）');
    }

    this.broadcast({
      kind: 'status',
      ...this.getStatus(),
      reason: opts.fromReconnect ? `已自动重连 ${portPath}` : `已打开 ${portPath}`,
    });
    for (const cb of this.openListeners) {
      try {
        cb(portPath, cfg);
      } catch {
        // ignore
      }
    }
    return this.getStatus();
  }

  async closePort(reason = '已断开串口', opts = {}) {
    const shouldStopReconnect = opts.stopReconnect !== false;
    if (shouldStopReconnect) {
      this.autoReconnectEnabled = false;
      this.reconnecting = false;
      this.clearReconnectTimer();
    }
    this.writeQueue = [];
    this.isWriting = false;

    if (this.mockDevice) {
      try {
        this.mockDevice.stop();
      } catch {
        // ignore
      }
      this.mockDevice = null;
    }

    if (this.spInstance) {
      const sp = this.spInstance;
      this.spInstance = null;
      await new Promise((resolve) => {
        if (sp.isOpen) {
          sp.close(() => resolve());
        } else {
          resolve();
        }
      });
    }

    if (this.nativeReadStream) {
      try {
        this.nativeReadStream.destroy();
      } catch {
        // ignore
      }
      this.nativeReadStream = null;
    }

    if (this.nativeFd !== null) {
      try {
        fs.closeSync(this.nativeFd);
      } catch {
        // ignore
      }
      this.nativeFd = null;
    }

    this.isOpen = false;
    this.currentPortPath = null;
    this.broadcast({ kind: 'status', ...this.getStatus(), reason });
  }

  handleIncomingChunk(chunk) {
    this.rxBuffer += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    let idx = this.rxBuffer.indexOf('\n');
    while (idx !== -1) {
      const line = this.rxBuffer.slice(0, idx).replace(/\r$/, '').trim();
      this.rxBuffer = this.rxBuffer.slice(idx + 1);
      if (line.length > 0) {
        const now = Date.now();
        let parsedFrame = null;
        if (line.startsWith('{')) {
          try {
            parsedFrame = JSON.parse(line);
            if (parsedFrame && parsedFrame.type === 'TELEMETRY') {
              this.lastTelemetry = { ts: now, data: parsedFrame.data ?? parsedFrame };
            }
          } catch {
            parsedFrame = null;
          }
        }
        this.rxSeq += 1;
        this.rxHistory.push({ id: this.rxSeq, ts: now, line, frame: parsedFrame });
        if (this.rxHistory.length > this.maxRxHistory) {
          this.rxHistory.splice(0, this.rxHistory.length - this.maxRxHistory);
        }

        this.broadcast({ kind: 'rx', line, ts: now });
        for (const cb of this.rxListeners) {
          try {
            cb(line);
          } catch {
            // ignore
          }
        }
      }
      idx = this.rxBuffer.indexOf('\n');
    }
    if (this.rxBuffer.length > 16384) {
      this.rxBuffer = '';
    }
  }

  getRxSince(sinceId = 0) {
    const cursor = Number.isFinite(Number(sinceId)) ? Number(sinceId) : 0;
    const frames = cursor > 0 ? this.rxHistory.filter((item) => item.id > cursor) : this.rxHistory.slice(-20);
    return {
      latestId: this.rxSeq,
      open: this.isOpen,
      port: this.currentPortPath,
      telemetry: this.lastTelemetry,
      frames,
    };
  }

  async sendJsonFrame(type, data = {}, priority = false) {
    this.httpTxSeq += 1;
    const frame = {
      ver: '1.0',
      type: String(type),
      seq: this.httpTxSeq,
      ts: Date.now(),
      data: data && typeof data === 'object' ? data : {},
    };
    const line = JSON.stringify(frame);
    await this.enqueueTx(line, Boolean(priority));
    return frame;
  }

  enqueueTx(line, priority = false, senderWs = null) {
    if (!this.isOpen) {
      return Promise.reject(new Error('远程桥接串口未打开'));
    }
    const payload = line.endsWith('\n') ? line : `${line}\n`;
    const buf = Buffer.from(payload, 'utf8');
    if (buf.byteLength >= JSON_LINE_MAX_LEN) {
      return Promise.reject(new Error(`单帧长度 ${buf.byteLength}B 超出固件上限 ${JSON_LINE_MAX_LEN}B`));
    }

    return new Promise((resolve, reject) => {
      const job = { buf, line: payload.trim(), senderWs, resolve, reject };
      if (priority) {
        this.writeQueue.unshift(job);
      } else {
        this.writeQueue.push(job);
      }
      this.flushTx();
    });
  }

  async flushTx() {
    if (this.isWriting) return;
    this.isWriting = true;
    while (this.writeQueue.length > 0) {
      const job = this.writeQueue.shift();
      try {
        if (this.mockDevice) {
          this.mockDevice.handleTxLine(job.line);
        } else if (this.spInstance && this.spInstance.isOpen) {
          await new Promise((res, rej) => {
            this.spInstance.write(job.buf, (err) => {
              if (err) rej(err);
              else this.spInstance.drain((dErr) => (dErr ? rej(dErr) : res()));
            });
          });
        } else if (this.nativeFd !== null) {
          await new Promise((res, rej) => {
            fs.write(this.nativeFd, job.buf, 0, job.buf.length, null, (err) => {
              if (err) rej(err);
              else res();
            });
          });
        } else {
          throw new Error('串口已关闭');
        }
        job.resolve();
        // 同步广播给其他围观端（让队友能看到发送了什么控制帧）
        this.broadcast({ kind: 'tx_echo', line: job.line, ts: Date.now() }, job.senderWs);
      } catch (err) {
        job.reject(err);
      }
    }
    this.isWriting = false;
  }

  broadcast(obj, excludeWs = null) {
    const raw = JSON.stringify(obj);
    for (const ws of this.clients) {
      if (ws === excludeWs) continue;
      if (ws.readyState === 1) {
        ws.send(raw);
      }
    }
  }

  attachToServer(httpServer, path = '/ws/serial', options = {}) {
    const wss = new WebSocketServer({ noServer: true });
    const pingIntervalMs =
      Number.isFinite(Number(options?.pingIntervalMs)) && Number(options.pingIntervalMs) > 0
        ? Number(options.pingIntervalMs)
        : 10000;
    const aliveMap = new WeakMap();

    // 定期心跳巡检：清理合盖/断 Wi-Fi 导致的半开僵尸连接，自动将唯一写主控回落给在线的 Pi 7寸屏
    const pingTimer = setInterval(() => {
      for (const clientWs of this.clients) {
        if (aliveMap.get(clientWs) === false) {
          try {
            clientWs.terminate();
          } catch {
            // ignore
          }
          continue;
        }
        aliveMap.set(clientWs, false);
        try {
          clientWs.ping();
        } catch {
          // ignore
        }
      }
    }, pingIntervalMs);
    pingTimer.unref?.();

    wss.on('close', () => {
      clearInterval(pingTimer);
    });

    httpServer.on('upgrade', (req, socket, head) => {
      const reqPath = (req.url || '').split('?')[0];
      if (reqPath !== path) return;
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    });

    wss.on('connection', async (ws) => {
      this.clients.add(ws);
      aliveMap.set(ws, true);
      ws.on('pong', () => {
        aliveMap.set(ws, true);
      });
      this.clientSeq += 1;
      const defaultMeta = {
        id: `c${this.clientSeq}`,
        role: 'pc',
        label: `客户端 #${this.clientSeq}`,
      };
      this.clientMeta.set(ws, defaultMeta);
      // 首个连入的客户端自动成为写主控；后续连入默认进入只读围观，绝不暗中抢占控制权
      if (!this.controllerWs) {
        this.controllerWs = ws;
      }

      const ports = await this.listPorts().catch(() => []);
      ws.send(
        JSON.stringify({
          kind: 'welcome',
          ...this.getStatus(),
          ...this.getControlPayloadFor(ws),
          ports,
        })
      );
      this.broadcastControlState();

      ws.on('message', async (raw) => {
        aliveMap.set(ws, true);
        let msg;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          ws.send(JSON.stringify({ kind: 'error', message: '无效 JSON 控制消息' }));
          return;
        }

        const reqId = msg.reqId;
        const reply = (payload) => {
          if (ws.readyState === 1) {
            ws.send(JSON.stringify({ ...payload, ...(reqId !== undefined ? { reqId } : {}) }));
          }
        };

        try {
          switch (msg.kind) {
            case 'hello': {
              const cur = this.clientMeta.get(ws) ?? defaultMeta;
              const role = msg.role === 'pi' ? 'pi' : 'pc';
              const label =
                typeof msg.label === 'string' && msg.label.trim()
                  ? msg.label.trim().slice(0, 32)
                  : role === 'pi'
                    ? 'Pi 7寸屏'
                    : cur.label;
              this.clientMeta.set(ws, { ...cur, role, label });
              if (msg.preferReadonly && this.controllerWs === ws && this.clients.size > 1) {
                this.controllerWs = null;
                this.reassignControllerOnLeave();
              } else if (!this.controllerWs && !msg.preferReadonly) {
                this.controllerWs = ws;
              }
              reply({ kind: 'hello_ok', ...this.getControlPayloadFor(ws) });
              this.broadcastControlState();
              break;
            }
            case 'claim_control': {
              const cur = this.clientMeta.get(ws) ?? defaultMeta;
              const role = msg.role === 'pi' ? 'pi' : cur.role;
              const label =
                typeof msg.label === 'string' && msg.label.trim()
                  ? msg.label.trim().slice(0, 32)
                  : cur.label;
              this.clientMeta.set(ws, { ...cur, role, label });
              const prevCtrl = this.controllerWs;
              this.controllerWs = ws;
              reply({ kind: 'control_ok', ...this.getControlPayloadFor(ws) });
              this.broadcastControlState(
                prevCtrl && prevCtrl !== ws ? `主控权已切换至 ${label}` : `${label} 已接管主控权`
              );
              break;
            }
            case 'release_control': {
              if (this.controllerWs === ws) {
                const cur = this.clientMeta.get(ws);
                this.controllerWs = null;
                reply({ kind: 'control_ok', ...this.getControlPayloadFor(ws) });
                this.broadcastControlState(`${cur?.label ?? '原主控'} 已切为只读围观`);
              } else {
                reply({ kind: 'control_ok', ...this.getControlPayloadFor(ws) });
              }
              break;
            }
            case 'ping':
              reply({ kind: 'pong', ts: Date.now() });
              break;
            case 'list': {
              const list = await this.listPorts();
              reply({ kind: 'ports', ports: list, driver: this.driver });
              break;
            }
            case 'open': {
              if (!this.controllerWs) {
                this.controllerWs = ws;
              } else if (this.isOpen && this.controllerWs !== ws) {
                const ctrlLabel = this.clientMeta.get(this.controllerWs)?.label ?? '主控端';
                reply({
                  kind: 'error',
                  code: 'READONLY_CLIENT',
                  message: `串口已由 [${ctrlLabel}] 打开，当前为只读围观态；如需切换串口请先点「接管主控」`,
                });
                break;
              }
              const st = await this.openPort(msg.path, msg.config);
              reply({ kind: 'open_ok', ...st, ...this.getControlPayloadFor(ws) });
              this.broadcastControlState();
              break;
            }
            case 'close': {
              if (this.controllerWs && this.controllerWs !== ws) {
                const ctrlLabel = this.clientMeta.get(this.controllerWs)?.label ?? '主控端';
                reply({
                  kind: 'error',
                  code: 'READONLY_CLIENT',
                  message: `当前为只读围观态，仅主控 [${ctrlLabel}] 可断开整车串口`,
                });
                break;
              }
              await this.closePort('客户端请求断开');
              reply({ kind: 'close_ok', ...this.getStatus(), ...this.getControlPayloadFor(ws) });
              break;
            }
            case 'tx': {
              const lineStr = String(msg.line ?? '');
              const isPriority = Boolean(msg.priority);
              if (this.controllerWs !== ws && !isAlwaysAllowedTxLine(lineStr, isPriority)) {
                const ctrlLabel = this.controllerWs
                  ? this.clientMeta.get(this.controllerWs)?.label ?? '主控端'
                  : '无主控';
                reply({
                  kind: 'error',
                  code: 'READONLY_CLIENT',
                  message: `当前为只读围观态，已拦截写指令（当前主控：${ctrlLabel}；急停随时可用，或点击「接管主控」）`,
                });
                break;
              }
              await this.enqueueTx(lineStr, isPriority, ws);
              reply({ kind: 'tx_ok' });
              break;
            }
            default:
              reply({ kind: 'error', message: `未知桥接指令: ${msg.kind}` });
          }
        } catch (err) {
          reply({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
        }
      });

      ws.on('close', () => {
        const wasController = this.controllerWs === ws;
        const leftLabel = this.clientMeta.get(ws)?.label ?? '客户端';
        this.clients.delete(ws);
        this.clientMeta.delete(ws);
        if (wasController) {
          this.reassignControllerOnLeave();
        }
        const nextLabel = this.controllerWs
          ? this.clientMeta.get(this.controllerWs)?.label
          : null;
        this.broadcastControlState(
          wasController
            ? nextLabel
              ? `${leftLabel} 已离线，主控权已自动交接给 ${nextLabel}`
              : `${leftLabel} 已离线`
            : ''
        );
      });
    });

    return wss;
  }
}
