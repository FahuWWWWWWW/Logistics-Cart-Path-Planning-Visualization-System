import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';

const execFileAsync = promisify(execFile);
const IDLE_FLUSH_MS = 80;
const RX_MAX_BUF = 512;
const TASK_CODE_REGEX = /(\d{3})\s*\+\s*(\d{3})\s*\+\s*(\d{3})\s*\+\s*(\d{3})/;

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

/** 从原始纯 ASCII 字符串提取 2027 四组任务码（如 123+321+156+651） */
export function extractQrTaskCode(rawText) {
  const cleaned = String(rawText ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim();
  if (!cleaned) return null;
  const m = cleaned.match(TASK_CODE_REGEX);
  if (m) {
    return {
      raw: cleaned,
      code: `${m[1]}+${m[2]}+${m[3]}+${m[4]}`,
      matchedTaskCode: true,
    };
  }
  return {
    raw: cleaned,
    code: cleaned,
    matchedTaskCode: false,
  };
}

/**
 * 独立二维码模块纯 ASCII 第二串口桥（默认 9600 波特率）
 * - 与 STM32H7 JSON 串口完全解耦，零干扰底盘 10Hz 遥测与控制
 * - 同时兼容 \r\n / \r / \n 结束符与 80ms 无换行静默自动截断
 * - 多端 WebSocket (/ws/qr) 广播：PC 调试端与树莓派 7 寸端侧同步刷新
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

  getStatus() {
    return {
      driver: this.driver,
      open: this.isOpen,
      port: this.currentPortPath,
      config: this.currentConfig,
      clients: this.clients.size,
      lastScan: this.lastScan,
      scanCount: this.scanCount,
    };
  }

  async openPort(portPath, config = {}) {
    await this.init();
    if (!portPath) throw new Error('缺少二维码串口路径参数 path');

    const cfg = {
      baudRate: Number(config.baudRate) || 9600,
      dataBits: config.dataBits === 7 ? 7 : 8,
      stopBits: config.stopBits === 2 ? 2 : 1,
      parity: ['none', 'even', 'odd'].includes(config.parity) ? config.parity : 'none',
    };

    if (this.isOpen) {
      await this.closePort('切换二维码串口自动断开');
    }

    this.rxBuffer = '';
    this.clearFlushTimer();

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
          this.currentPortPath = portPath;
          this.currentConfig = cfg;

          sp.on('data', (chunk) => this.handleIncomingChunk(chunk));
          sp.on('error', (spErr) => {
            this.broadcast({ kind: 'error', message: `二维码串口异常: ${spErr.message}` });
          });
          sp.on('close', () => {
            if (this.spInstance === sp) {
              this.spInstance = null;
              this.isOpen = false;
              this.currentPortPath = null;
              this.clearFlushTimer();
              this.broadcast({ kind: 'status', ...this.getStatus(), reason: '二维码串口已物理断开' });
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
      this.currentPortPath = portPath;
      this.currentConfig = cfg;

      const rs = fs.createReadStream(null, { fd, autoClose: false, highWaterMark: 1024 });
      this.nativeReadStream = rs;
      rs.on('data', (chunk) => this.handleIncomingChunk(chunk));
      rs.on('error', (err) => {
        this.broadcast({ kind: 'error', message: `Linux 二维码串口读取异常: ${err.message}` });
        this.closePort('读取异常断开').catch(() => {});
      });
      rs.on('close', () => {
        if (this.nativeReadStream === rs && this.isOpen) {
          this.closePort('二维码串口流关闭').catch(() => {});
        }
      });
    } else {
      throw new Error('当前环境缺少串口驱动（请运行 npm install 安装 serialport）');
    }

    this.broadcast({ kind: 'status', ...this.getStatus(), reason: `已连接二维码模块 ${portPath} (${cfg.baudRate})` });
    return this.getStatus();
  }

  async closePort(reason = '已断开二维码串口') {
    this.clearFlushTimer();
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

    // 1. 优先按 \r 或 \n 立即切分发射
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

    // 2. 兼容无结束符扫码模块：残留字符 80ms 静默后自动冲刷成一条完整码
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
    // 250ms 内完全相同的重发防抖，避免扫码器一次扫出双行重复触发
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
