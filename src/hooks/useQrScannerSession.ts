import { useCallback, useEffect, useRef, useState } from 'react';
import { isElectronDesktop } from '../types';

export type QrForwardMode = 'live' | 'debug_intercept';

export interface QrScanEvent {
  raw: string;
  code: string;
  matchedTaskCode: boolean;
  valid2027?: boolean;
  groups?: number[] | null;
  digits?: number[][] | null;
  ts: number;
  source: 'serial' | 'http' | string;
  seq: number;
}

export interface QrH7DeliveryStatus {
  state: 'idle' | 'sending' | 'acked' | 'timeout' | 'intercepted' | 'waiting_h7';
  code: string | null;
  seq: number;
  attempts: number;
  maxAttempts: number;
  ackedAt: number | null;
  lastError: string | null;
  ts: number;
}

export interface QrScannerStatus {
  wsReady: boolean;
  driver: string;
  open: boolean;
  port: string | null;
  baudRate: number;
  lastScan: QrScanEvent | null;
  scanCount: number;
  forwardMode: QrForwardMode;
  h7Connected: boolean;
  h7Delivery: QrH7DeliveryStatus;
  reconnecting?: boolean;
  targetPort?: string | null;
}

interface UseQrScannerOptions {
  bridgeUrl: string;
  onTaskCodeScanned: (code: string, event: QrScanEvent) => void;
  /** 当浏览器使用本机 Web Serial 直连 H7（未走后端 WS 桥）时的兜底转发回调 */
  onWebSerialFallbackForward?: (scan: QrScanEvent) => void;
  onToast?: (msg: string, level?: 'info' | 'success' | 'warning' | 'error') => void;
}

const QR_PORT_KEY = 'gc2027_qr_port_v1';
const QR_BAUD_KEY = 'gc2027_qr_baud_v1';

const INITIAL_DELIVERY: QrH7DeliveryStatus = {
  state: 'idle',
  code: null,
  seq: 0,
  attempts: 0,
  maxAttempts: 3,
  ackedAt: null,
  lastError: null,
  ts: 0,
};

function wsToHttpOrigin(wsUrl: string): string {
  try {
    const u = new URL(wsUrl);
    return `${u.protocol === 'wss:' ? 'https:' : 'http:'}//${u.host}`;
  } catch {
    return typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8899';
  }
}

function wsToQrWsUrl(wsUrl: string): string {
  try {
    const u = new URL(wsUrl);
    u.pathname = '/ws/qr';
    return u.toString();
  } catch {
    const proto = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = typeof window !== 'undefined' ? window.location.host : 'localhost:8899';
    return `${proto}//${host}/ws/qr`;
  }
}

/**
 * 独立二维码模块纯 ASCII 第二串口会话管理 Hook
 * - 后端 server/ 负责默认直通 H7（400ms × 3 ACK 重发 + 迟连自动补发），零依赖浏览器存活
 * - 前端同步订阅 /ws/qr 获取扫码事件与 H7 投递回执状态
 */
export function useQrScannerSession(options: UseQrScannerOptions) {
  const { bridgeUrl, onTaskCodeScanned, onWebSerialFallbackForward, onToast } = options;

  const [selectedPort, setSelectedPortState] = useState<string>(() => {
    try {
      return localStorage.getItem(QR_PORT_KEY) || '';
    } catch {
      return '';
    }
  });
  const [baudRate, setBaudRateState] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(QR_BAUD_KEY));
      return Number.isFinite(saved) && saved >= 1200 ? saved : 9600;
    } catch {
      return 9600;
    }
  });
  const [busy, setBusy] = useState(false);
  const [autoConnectOnBoot, setAutoConnectOnBootState] = useState(false);
  const [status, setStatus] = useState<QrScannerStatus>({
    wsReady: false,
    driver: 'unknown',
    open: false,
    port: null,
    baudRate: 9600,
    lastScan: null,
    scanCount: 0,
    forwardMode: 'live',
    h7Connected: false,
    h7Delivery: INITIAL_DELIVERY,
    reconnecting: false,
    targetPort: null,
  });

  const onScanRef = useRef(onTaskCodeScanned);
  onScanRef.current = onTaskCodeScanned;
  const onWebSerialRef = useRef(onWebSerialFallbackForward);
  onWebSerialRef.current = onWebSerialFallbackForward;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const forwardModeRef = useRef<QrForwardMode>('live');
  forwardModeRef.current = status.forwardMode;
  const lastSeqRef = useRef<number>(0);

  const setSelectedPort = useCallback((port: string) => {
    setSelectedPortState(port);
    try {
      localStorage.setItem(QR_PORT_KEY, port);
    } catch {
      // ignore
    }
  }, []);

  const setBaudRate = useCallback((baud: number) => {
    setBaudRateState(baud);
    try {
      localStorage.setItem(QR_BAUD_KEY, String(baud));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let ws: WebSocket | null = null;
    let reconnectTimer = 0;

    const connectWs = () => {
      if (!alive) return;
      const qrWsUrl = wsToQrWsUrl(bridgeUrl);
      try {
        ws = new WebSocket(qrWsUrl);
      } catch {
        reconnectTimer = window.setTimeout(connectWs, 3000);
        return;
      }

      ws.onopen = () => {
        if (!alive) return;
        setStatus((prev) => ({ ...prev, wsReady: true }));
      };

      ws.onmessage = (ev) => {
        if (!alive) return;
        let msg: any;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }

        if (msg.kind === 'welcome' || msg.kind === 'status') {
          setStatus((prev) => ({
            ...prev,
            wsReady: true,
            driver: String(msg.driver ?? prev.driver),
            open: Boolean(msg.open),
            port: msg.port ?? null,
            baudRate: Number(msg.config?.baudRate ?? prev.baudRate),
            lastScan: msg.lastScan ?? prev.lastScan,
            scanCount: Number(msg.scanCount ?? prev.scanCount),
            forwardMode: msg.forwardMode === 'debug_intercept' ? 'debug_intercept' : 'live',
            h7Connected: Boolean(msg.h7Connected ?? prev.h7Connected),
            h7Delivery: msg.h7Delivery ?? prev.h7Delivery,
            reconnecting: Boolean(msg.reconnecting),
            targetPort: msg.targetPort ?? null,
          }));
          if (msg.port || msg.targetPort) {
            setSelectedPortState(msg.port || msg.targetPort);
          }
          if (msg.kind === 'welcome' && msg.lastScan?.matchedTaskCode && msg.lastScan.seq > lastSeqRef.current) {
            lastSeqRef.current = msg.lastScan.seq;
            onScanRef.current(msg.lastScan.code, msg.lastScan);
          }
        } else if (msg.kind === 'h7_delivery' && msg.h7Delivery) {
          setStatus((prev) => ({
            ...prev,
            forwardMode: msg.forwardMode === 'debug_intercept' ? 'debug_intercept' : prev.forwardMode,
            h7Delivery: msg.h7Delivery,
          }));
        } else if (msg.kind === 'qr_scan' && msg.scan) {
          const scan: QrScanEvent = msg.scan;
          setStatus((prev) => ({
            ...prev,
            lastScan: scan,
            scanCount: scan.seq ?? prev.scanCount + 1,
          }));
          if (scan.seq !== lastSeqRef.current) {
            lastSeqRef.current = scan.seq;
            if (scan.matchedTaskCode) {
              onScanRef.current(scan.code, scan);
              if (forwardModeRef.current === 'live' && scan.valid2027 && onWebSerialRef.current) {
                onWebSerialRef.current(scan);
              }
            } else {
              onToastRef.current?.(`扫码串口收到原始 ASCII: ${scan.raw}（非四组格式）`, 'info');
            }
          }
        } else if (msg.kind === 'error' && msg.message) {
          onToastRef.current?.(String(msg.message), 'error');
        }
      };

      ws.onclose = () => {
        if (!alive) return;
        setStatus((prev) => ({ ...prev, wsReady: false }));
        reconnectTimer = window.setTimeout(connectWs, isElectronDesktop() ? 1500 : 3000);
      };

      ws.onerror = () => {
        // onclose 自动重连
      };
    };

    connectWs();
    return () => {
      alive = false;
      window.clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  }, [bridgeUrl]);

  const openQrPort = useCallback(
    async (portOverride?: string, baudOverride?: number) => {
      const targetPort = portOverride ?? selectedPort;
      const targetBaud = baudOverride ?? baudRate;
      if (!targetPort) {
        onToastRef.current?.('请先选择二维码模块对应的独立串口号', 'warning');
        return false;
      }
      setBusy(true);
      try {
        const origin = wsToHttpOrigin(bridgeUrl);
        const res = await fetch(`${origin}/api/qr/open`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: targetPort, baudRate: targetBaud }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        setSelectedPort(targetPort);
        setBaudRate(targetBaud);
        onToastRef.current?.(`二维码串口已连接：${targetPort} @ ${targetBaud}bps`, 'success');
        return true;
      } catch (err) {
        onToastRef.current?.(err instanceof Error ? err.message : String(err), 'error');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [bridgeUrl, selectedPort, baudRate, setSelectedPort, setBaudRate]
  );

  const closeQrPort = useCallback(async () => {
    setBusy(true);
    try {
      const origin = wsToHttpOrigin(bridgeUrl);
      await fetch(`${origin}/api/qr/close`, { method: 'POST' });
      onToastRef.current?.('二维码串口已断开', 'info');
    } catch (err) {
      onToastRef.current?.(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  }, [bridgeUrl]);

  const setForwardMode = useCallback(
    async (mode: QrForwardMode, silent = false) => {
      try {
        const origin = wsToHttpOrigin(bridgeUrl);
        const res = await fetch(`${origin}/api/qr/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ forwardMode: mode }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setStatus((prev) => ({
          ...prev,
          forwardMode: mode,
          h7Delivery: data.h7Delivery ?? prev.h7Delivery,
        }));
        if (!silent) {
          onToastRef.current?.(
            mode === 'live'
              ? '扫码通道已切回【现场直通 H7】（自动重发等 ACK + 迟连补发）'
              : '扫码通道已切至【仅调试拦截】（不向 H7 发送 TASK_CODE）',
            mode === 'live' ? 'success' : 'warning'
          );
        }
      } catch (err) {
        if (!silent) {
          onToastRef.current?.(err instanceof Error ? err.message : String(err), 'error');
        }
      }
    },
    [bridgeUrl]
  );

  const resendToH7 = useCallback(async () => {
    try {
      const origin = wsToHttpOrigin(bridgeUrl);
      const res = await fetch(`${origin}/api/qr/resend`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setStatus((prev) => ({
        ...prev,
        h7Delivery: data.h7Delivery ?? prev.h7Delivery,
      }));
      onToastRef.current?.('已触发向 STM32H7 重发当前任务码', 'info');
    } catch (err) {
      onToastRef.current?.(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [bridgeUrl]);

  useEffect(() => {
    const origin = wsToHttpOrigin(bridgeUrl);
    fetch(`${origin}/api/serial/prefs`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok && d.prefs?.qr) {
          setAutoConnectOnBootState(Boolean(d.prefs.qr.autoConnectOnBoot));
        }
      })
      .catch(() => {});
  }, [bridgeUrl]);

  const stopReconnect = useCallback(async () => {
    try {
      const origin = wsToHttpOrigin(bridgeUrl);
      await fetch(`${origin}/api/qr/stop-reconnect`, { method: 'POST' });
      setStatus((prev) => ({ ...prev, reconnecting: false }));
      onToastRef.current?.('已停止扫码串口后台自动重连', 'info');
    } catch {
      // ignore
    }
  }, [bridgeUrl]);

  const setAutoConnectOnBoot = useCallback(
    async (enabled: boolean) => {
      setAutoConnectOnBootState(enabled);
      try {
        const origin = wsToHttpOrigin(bridgeUrl);
        await fetch(`${origin}/api/serial/prefs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            qr: {
              autoConnectOnBoot: enabled,
              path: status.port || selectedPort,
              baudRate,
            },
          }),
        });
        onToastRef.current?.(enabled ? '已开启：下次启动自动连接此扫码串口' : '已关闭扫码串口开机自连', 'info');
      } catch {
        // ignore
      }
    },
    [bridgeUrl, status.port, selectedPort, baudRate]
  );

  return {
    status,
    busy,
    selectedPort,
    setSelectedPort,
    baudRate,
    setBaudRate,
    autoConnectOnBoot,
    setAutoConnectOnBoot,
    stopReconnect,
    openQrPort,
    closeQrPort,
    setForwardMode,
    resendToH7,
  };
}
