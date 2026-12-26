import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';

const execFileAsync = promisify(execFile);
const IDLE_FLUSH_MS = 80;
const RX_MAX_BUF = 512;
const TASK_CODE_REGEX = /(\d{3})\s*\+\s*(\d{3})\s*\+\s*(\d{3})\s*\+\s*(\d{3})/;
const H7_ACK_RETRY_MS = 400;
const H7_MAX_ATTEMPTS = 3;

let serialportPkg = null;
let serialportChecked = false;

async function loadSerialPortPkg() {
  if (serialportChecked) return serialportPkg;
  serialportChecked = true;
  try {
    const mod = await import('serialport');
    if (mod?.SerialPort) serialportPkg = mod;
  } catch {
    serialportPkg = null;
  }
  return serialportPkg;
}

/**
 * 从原始纯 ASCII 字符串提取并校验 2027 四组任务码（如官方示例 156+123+516+231）
 * 规则：第 1、3 组（物块颜色）每位 ∈ 1..6 且互不重复；第 2、4 组（放置圆环位号）须为 1、2、3 全排列
 */
export function extractQrTaskCode(rawText) {
  const cleaned = String(rawText ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim();
  if (!cleaned) return null;

  const m = cleaned.match(TASK_CODE_REGEX);
  if (!m) {
    return {
      raw: cleaned,
      code: cleaned,
      matchedTaskCode: false,
      valid2027: false,
      groups: null,
      digits: null,
    };
  }

  const parts = [m[1], m[2], m[3], m[4]];
  const code = parts.join('+');
  const groups = parts.map((p) => parseInt(p, 10));
  const digits = parts.map((p) => p.split('').map((c) => parseInt(c, 10)));

  let valid2027 = true;
  for (let idx = 0; idx < digits.length; idx++) {
    const arr = digits[idx];
    const maxVal = idx === 1 || idx === 3 ? 3 : 6;
    if (arr.some((d) => d < 1 || d > maxVal) || new Set(arr).size !== 3) {
      valid2027 = false;
      break;
    }
  }

  return {
    raw: cleaned,
    code,
    matchedTaskCode: true,
    valid2027,
    groups,
    digits,
  };
}

/**
 * 独立二维码模块纯 ASCII 第二串口桥 + STM32H7 可靠直通投递引擎
 * - 默认波特率 9600，同时兼容 \r\n 换行与 80ms 无换行静默自动截断
 * - 默认现场直通模式 (forwardMode='live')：扫到合法任务码在服务端直接发给已连 H7（400ms × 3 次重发等 ACK）
 * - 支持迟连自动补发：先扫码后连 H7 时，H7 串口一打开自动补发最近合法任务码
 * - 支持 PC 临时切换调试拦截态 (forwardMode='debug_intercept')，绝不干扰桌测底盘
 */
export class QrSerialBridge {
  constructor() {
    this.clients = new Set();
    this.driver = 'uninitialized';
    this.isOpen = false;
    this.currentPortPath = null;
    this.currentConfig = { baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none' };

    this.spInstance = null;
    this.nativeFd = null;
    this.nativeReadStream = null;

    this.rxBuffer = '';
    this.flushTimer = null;
    this.lastScan = null;
    this.scanCount = 0;

    // 物理断线 2 秒无感自动重连状态机
    this.autoReconnectEnabled = false;
    this.reconnecting = false;
    this.reconnectTimer = null;
    this.reconnectIntervalMs = 2000;
    this.desiredPortPath = null;
    this.desiredConfig = { baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none' };

    // STM32H7 直通投递状态机
    this.h7Bridge = null;
    this.forwardMode = 'live'; // 'live' | 'debug_intercept'
    this.txSeqCounter = 7000;
    this.retryTimer = null;
    this.lateSyncTimer = null;
    this.h7Delivery = {
      state: 'idle', // 'idle' | 'sending' | 'acked' | 'timeout' | 'intercepted' | 'waiting_h7'
      code: null,
      seq: 0,
      attempts: 0,
      maxAttempts: H7_MAX_ATTEMPTS,
      ackedAt: null,
      lastError: null,
      ts: 0,
    };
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

  /** 绑定主串口桥（STM32H7），实现服务端零依赖浏览器的可靠直通与迟连补发 */
  bindH7Bridge(h7Bridge) {
    this.h7Bridge = h7Bridge;
    if (!h7Bridge) return;

    h7Bridge.onRxLine((line) => this.handleH7RxLine(line));
    h7Bridge.onPortOpened(() => {
      // H7 串口刚连上：若处于现场直通模式且最近有未确认的合法任务码，延迟 250ms 自动补发
      if (this.forwardMode !== 'live') return;
      if (!this.lastScan?.valid2027) return;
      if (this.h7Delivery.state === 'acked' && this.h7Delivery.code === this.lastScan.code) return;

      if (this.lateSyncTimer) clearTimeout(this.lateSyncTimer);
      this.lateSyncTimer = setTimeout(() => {
        this.lateSyncTimer = null;
        if (this.h7Bridge?.isOpen && this.forwardMode === 'live' && this.lastScan?.valid2027) {
          this.dispatchTaskCodeToH7(this.lastScan);
        }
      }, 250);
    });
  }

  getStatus() {
    return {
      driver: this.driver,
      open: this.isOpen,
      port: this.currentPortPath,
      config: this.currentConfig,
      clients: this.clients.size,
      lastScan: this.lastScan,
      scanCount: this.scanCount,
      forwardMode: this.forwardMode,
      h7Connected: Boolean(this.h7Bridge?.isOpen),
      h7Delivery: this.h7Delivery,
      reconnecting: this.reconnecting,
      targetPort: this.desiredPortPath,
    };
  }

  clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  stopReconnect(reason = '已停止扫码口自动重连') {
    this.autoReconnectEnabled = false;
    const wasReconnecting = this.reconnecting;
    this.reconnecting = false;
    this.clearReconnectTimer();
    if (wasReconnecting) {
      this.broadcast({ kind: 'status', ...this.getStatus(), reason });
    }
  }

  scheduleReconnect(reason = '二维码串口物理断开，2秒后自动重连') {
    if (!this.autoReconnectEnabled || !this.desiredPortPath) return;
    this.clearReconnectTimer();
    this.reconnecting = true;
    this.broadcast({ kind: 'status', ...this.getStatus(), reason });
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (!this.autoReconnectEnabled || !this.desiredPortPath || this.isOpen) return;
      if (this.h7Bridge?.isOpen && this.h7Bridge.currentPortPath === this.desiredPortPath) {
        this.scheduleReconnect('目标串口正被 H7 占用，继续等待…');
        return;
      }
      try {
        await this.openPort(this.desiredPortPath, this.desiredConfig, { fromReconnect: true });
      } catch {
        if (this.autoReconnectEnabled && !this.isOpen) {
          this.scheduleReconnect(`等待扫码口 ${this.desiredPortPath} 插入（每 2s 重试）…`);
        }
      }
    }, this.reconnectIntervalMs);
  }

  async startAutoConnect(portPath, config = {}) {
    if (!portPath) return false;
    this.desiredPortPath = portPath;
    this.desiredConfig = {
      baudRate: Number(config.baudRate) || 9600,
      dataBits: config.dataBits === 7 ? 7 : 8,
      stopBits: config.stopBits === 2 ? 2 : 1,
      parity: ['none', 'even', 'odd'].includes(config.parity) ? config.parity : 'none',
    };
    this.autoReconnectEnabled = true;
    try {
      await this.openPort(this.desiredPortPath, this.desiredConfig, { fromReconnect: true });
      return true;
    } catch {
      this.scheduleReconnect(`开机自连等待扫码口 ${portPath} 插入…`);
      return false;
    }
  }

  setForwardMode(mode) {
    const next = mode === 'debug_intercept' ? 'debug_intercept' : 'live';
    this.forwardMode = next;
    if (next === 'debug_intercept') {
      this.clearRetryTimer();
      if (this.h7Delivery.state === 'sending' || this.h7Delivery.state === 'waiting_h7') {
        this.updateDelivery({ state: 'intercepted', lastError: '已切至调试拦截态' });
      }
    } else if (
      this.lastScan?.valid2027 &&
      this.h7Delivery.code === this.lastScan.code &&
      this.h7Delivery.state === 'intercepted' &&
      this.h7Bridge?.isOpen
    ) {
      // 从调试拦截切回现场直通，且 H7 已在线时立即补发当前码
      this.dispatchTaskCodeToH7(this.lastScan);
    }
    this.broadcast({ kind: 'status', ...this.getStatus() });
    return this.getStatus();
  }

  resendToH7() {
    if (!this.lastScan?.matchedTaskCode) {
      throw new Error('当前暂无可发送的扫码结果');
    }
    if (!this.h7Bridge?.isOpen) {
      this.updateDelivery({
        state: 'waiting_h7',
        code: this.lastScan.code,
        attempts: 0,
        lastError: 'H7 串口未连接，已登记待连接后自动补发',
      });
      return this.getStatus();
    }
    this.dispatchTaskCodeToH7(this.lastScan);
    return this.getStatus();
  }

  clearRetryTimer() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  updateDelivery(patch) {
    this.h7Delivery = {
      ...this.h7Delivery,
      ...patch,
      ts: Date.now(),
    };
    this.broadcast({ kind: 'h7_delivery', h7Delivery: this.h7Delivery, forwardMode: this.forwardMode });
  }

  handleH7RxLine(line) {
    if (this.h7Delivery.state !== 'sending') return;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      return;
    }
    if (!obj || obj.type !== 'ACK') return;
    const d = obj.data || {};
    const refSeq = Number(d.ref_seq ?? d.seq ?? obj.seq ?? -1);
    const cmd = String(d.cmd ?? d.ref_type ?? d.type ?? '').toUpperCase();
    if (refSeq === this.h7Delivery.seq || cmd === 'TASK_CODE') {
      this.clearRetryTimer();
      this.updateDelivery({
        state: 'acked',
        ackedAt: Date.now(),
        lastError: null,
      });
    }
  }

  dispatchTaskCodeToH7(scanObj) {
    this.clearRetryTimer();

    if (this.forwardMode === 'debug_intercept') {
      this.updateDelivery({
        state: 'intercepted',
        code: scanObj.code,
        seq: 0,
        attempts: 0,
        ackedAt: null,
        lastError: null,
      });
      return;
    }

    if (!this.h7Bridge?.isOpen) {
      this.updateDelivery({
        state: 'waiting_h7',
        code: scanObj.code,
        seq: 0,
        attempts: 0,
        ackedAt: null,
        lastError: null,
      });
      return;
    }

    const seq = ++this.txSeqCounter;
    const frame = {
      ver: '1.0',
      type: 'TASK_CODE',
      seq,
      ts: Date.now(),
      data: {
        code: scanObj.code,
        groups: scanObj.groups || [],
        digits: scanObj.digits || [],
      },
    };
    const jsonLine = JSON.stringify(frame);

    const attemptSend = (attemptNo) => {
      if (!this.h7Bridge?.isOpen) {
        this.clearRetryTimer();
        this.updateDelivery({
          state: 'waiting_h7',
          code: scanObj.code,
          seq,
          attempts: attemptNo - 1,
          lastError: '发送期间 H7 断开，待重连自动补发',
        });
        return;
      }

      this.updateDelivery({
        state: 'sending',
        code: scanObj.code,
        seq,
        attempts: attemptNo,
        maxAttempts: H7_MAX_ATTEMPTS,
        ackedAt: null,
        lastError: null,
      });

      this.h7Bridge
        .enqueueTx(jsonLine, true, null)
        .catch((err) => {
          this.updateDelivery({
            lastError: err instanceof Error ? err.message : String(err),
          });
        });

      this.clearRetryTimer();
      this.retryTimer = setTimeout(() => {
        if (this.h7Delivery.state !== 'sending' || this.h7Delivery.seq !== seq) return;
        if (attemptNo < H7_MAX_ATTEMPTS) {
          attemptSend(attemptNo + 1);
        } else {
          this.updateDelivery({
            state: 'timeout',
            lastError: '已连续发送 3 次但未收到 H7 ACK（请确认固件已接入 TASK_CODE 分支）',
          });
        }
      }, H7_ACK_RETRY_MS);
    };

    attemptSend(1);
  }

  async openPort(portPath, config = {}, opts = {}) {
    await this.init();
    if (!portPath) throw new Error('缺少二维码串口路径参数 path');

    const cfg = {
      baudRate: Number(config.baudRate) || 9600,
      dataBits: config.dataBits === 7 ? 7 : 8,
      stopBits: config.stopBits === 2 ? 2 : 1,
      parity: ['none', 'even', 'odd'].includes(config.parity) ? config.parity : 'none',
    };

    this.clearReconnectTimer();
    if (this.isOpen) {
      await this.closePort('切换二维码串口自动断开', { stopReconnect: false });
    }

    this.rxBuffer = '';
    this.clearFlushTimer();
    this.desiredPortPath = portPath;
    this.desiredConfig = cfg;

    if (this.driver === 'serialport' && serialportPkg) {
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
            reject(new Error(`打开二维码串口 ${portPath} 失败: ${err.message}`));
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
              this.broadcast({ kind: 'error', message: `二维码串口异常: ${spErr.message}` });
            }
          });
          sp.on('close', () => {
            if (this.spInstance === sp) {
              this.spInstance = null;
              this.isOpen = false;
              this.currentPortPath = null;
              this.clearFlushTimer();
              if (this.autoReconnectEnabled) {
                this.scheduleReconnect('二维码串口物理断开，正在每 2s 自动重连…');
              } else {
                this.broadcast({ kind: 'status', ...this.getStatus(), reason: '二维码串口已物理断开' });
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

      const fd = fs.openSync(portPath, fs.constants.O_RDONLY | fs.constants.O_NOCTTY);
      this.nativeFd = fd;
      this.isOpen = true;
      this.reconnecting = false;
      this.autoReconnectEnabled = true;
      this.currentPortPath = portPath;
      this.currentConfig = cfg;

      const rs = fs.createReadStream(null, { fd, autoClose: false, highWaterMark: 1024 });
      this.nativeReadStream = rs;
      rs.on('data', (chunk) => this.handleIncomingChunk(chunk));
      rs.on('error', () => {
        if (this.nativeReadStream === rs && this.isOpen) {
          this.closePort('Linux 二维码串口异常', { stopReconnect: false })
            .then(() => this.scheduleReconnect('二维码串口读取异常，正在每 2s 自动重连…'))
            .catch(() => {});
        }
      });
      rs.on('close', () => {
        if (this.nativeReadStream === rs && this.isOpen) {
          this.closePort('二维码串口流关闭', { stopReconnect: false })
            .then(() => this.scheduleReconnect('二维码串口流断开，正在每 2s 自动重连…'))
            .catch(() => {});
        }
      });
    } else {
      throw new Error('当前环境缺少串口驱动（请运行 npm install 安装 serialport）');
    }

    this.broadcast({
      kind: 'status',
      ...this.getStatus(),
      reason: opts.fromReconnect
        ? `已自动重连二维码模块 ${portPath} (${cfg.baudRate})`
        : `已连接二维码模块 ${portPath} (${cfg.baudRate})`,
    });
    return this.getStatus();
  }

  async closePort(reason = '已断开二维码串口', opts = {}) {
    const shouldStopReconnect = opts.stopReconnect !== false;
    if (shouldStopReconnect) {
      this.autoReconnectEnabled = false;
      this.reconnecting = false;
      this.clearReconnectTimer();
    }
    this.clearFlushTimer();
    this.clearRetryTimer();
    if (this.lateSyncTimer) {
      clearTimeout(this.lateSyncTimer);
      this.lateSyncTimer = null;
    }
    this.rxBuffer = '';

    if (this.spInstance) {
      const sp = this.spInstance;
      this.spInstance = null;
      await new Promise((resolve) => {
        if (sp.isOpen) sp.close(() => resolve());
        else resolve();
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

    const wasOpen = this.isOpen;
    this.isOpen = false;
    this.currentPortPath = null;
    if (wasOpen) {
      this.broadcast({ kind: 'status', ...this.getStatus(), reason });
    }
  }

  clearFlushTimer() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }

  handleIncomingChunk(chunk) {
    const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    if (!text) return;

    this.rxBuffer += text;
    if (this.rxBuffer.length > RX_MAX_BUF) {
      this.rxBuffer = this.rxBuffer.slice(-RX_MAX_BUF);
    }

    if (/[\r\n]/.test(this.rxBuffer)) {
      this.clearFlushTimer();
      const parts = this.rxBuffer.split(/[\r\n]+/);
      this.rxBuffer = parts.pop() ?? '';
      for (const part of parts) {
        if (part.trim()) {
          this.emitScan(part, 'serial');
        }
      }
    }

    if (this.rxBuffer.trim().length > 0) {
      this.clearFlushTimer();
      this.flushTimer = setTimeout(() => {
        const pending = this.rxBuffer;
        this.rxBuffer = '';
        this.flushTimer = null;
        if (pending.trim()) {
          this.emitScan(pending, 'serial');
        }
      }, IDLE_FLUSH_MS);
    }
  }

  emitScan(rawText, source = 'serial') {
    const parsed = extractQrTaskCode(rawText);
    if (!parsed) return null;

    const now = Date.now();
    if (this.lastScan && this.lastScan.raw === parsed.raw && now - this.lastScan.ts < 250) {
      return this.lastScan;
    }

    this.scanCount += 1;
    const scanObj = {
      ...parsed,
      ts: now,
      source,
      seq: this.scanCount,
    };
    this.lastScan = scanObj;
    this.broadcast({ kind: 'qr_scan', scan: scanObj });

    // 只要符合四组 1~6 合法任务码，立即走后端直通投递状态机（必达 H7）
    if (scanObj.valid2027) {
      this.dispatchTaskCodeToH7(scanObj);
    }

    return scanObj;
  }

  pushExternalCode(rawText, source = 'http') {
    return this.emitScan(rawText, source);
  }

  broadcast(obj) {
    const raw = JSON.stringify(obj);
    for (const ws of this.clients) {
      if (ws.readyState === 1) {
        ws.send(raw);
      }
    }
  }

  attachToServer(httpServer, wsPath = '/ws/qr') {
    const wss = new WebSocketServer({ noServer: true });

    httpServer.on('upgrade', (req, socket, head) => {
      const reqPath = (req.url || '').split('?')[0];
      if (reqPath !== wsPath) return;
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    });

    wss.on('connection', (ws) => {
      this.clients.add(ws);
      ws.send(JSON.stringify({ kind: 'welcome', ...this.getStatus() }));

      ws.on('message', async (raw) => {
        let msg;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        const reqId = msg.reqId;
        const reply = (payload) => {
          if (ws.readyState === 1) {
            ws.send(JSON.stringify({ ...payload, ...(reqId !== undefined ? { reqId } : {}) }));
          }
        };
        try {
          if (msg.kind === 'ping') {
            reply({ kind: 'pong', ts: Date.now() });
          } else if (msg.kind === 'status') {
            reply({ kind: 'status', ...this.getStatus() });
          }
        } catch (err) {
          reply({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
        }
      });

      ws.on('close', () => {
        this.clients.delete(ws);
      });
    });

    return wss;
  }
}
