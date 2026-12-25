import { useCallback, useEffect, useRef, useState } from 'react';
import { isElectronDesktop } from '../types';

export interface QrScanEvent {
  raw: string;
  code: string;
  matchedTaskCode: boolean;
  ts: number;
  source: 'serial' | 'http' | string;
  seq: number;
}

export interface QrScannerStatus {
  wsReady: boolean;
  driver: string;
  open: boolean;
  port: string | null;
  baudRate: number;
  lastScan: QrScanEvent | null;
  scanCount: number;
}

interface UseQrScannerOptions {
  bridgeUrl: string;
  onTaskCodeScanned: (code: string, event: QrScanEvent) => void;
  onForwardToH7?: (code: string) => void;
  onToast?: (msg: string, level?: 'info' | 'success' | 'warning' | 'error') => void;
}

const QR_PORT_KEY = 'gc2027_qr_port_v1';
const QR_BAUD_KEY = 'gc2027_qr_baud_v1';
const QR_FORWARD_H7_KEY = 'gc2027_qr_forward_h7_v1';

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
 * - 通过 /ws/qr 实时订阅扫码结果（支持 PC 端与 Pi 7寸端侧同屏联动）
 * - 默认波特率 9600，支持选口开关与「可选透传给 H7」开关
 */
export function useQrScannerSession(options: UseQrScannerOptions) {
  const { bridgeUrl, onTaskCodeScanned, onForwardToH7, onToast } = options;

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
  const [forwardToH7, setForwardToH7State] = useState<boolean>(() => {
    try {
      return localStorage.getItem(QR_FORWARD_H7_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<QrScannerStatus>({
    wsReady: false,
    driver: 'unknown',
    open: false,
    port: null,
    baudRate: 9600,
    lastScan: null,
    scanCount: 0,
  });

  const onScanRef = useRef(onTaskCodeScanned);
  onScanRef.current = onTaskCodeScanned;
  const onForwardRef = useRef(onForwardToH7);
  onForwardRef.current = onForwardToH7;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const forwardToH7Ref = useRef(forwardToH7);
  forwardToH7Ref.current = forwardToH7;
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

  const setForwardToH7 = useCallback((v: boolean) => {
    setForwardToH7State(v);
    try {
      localStorage.setItem(QR_FORWARD_H7_KEY, v ? '1' : '0');
    } catch {
      // ignore
    }
  }, []);

  // 自动连接 /ws/qr 并断线重连（无论 PC 还是 Pi 端侧，一开即监听）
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
          }));
          if (msg.port) {
            setSelectedPortState(msg.port);
          }
          // 刚连上时若服务端已有有效扫码且序号更新，同步显示到当前页面
          if (msg.kind === 'welcome' && msg.lastScan?.matchedTaskCode && msg.lastScan.seq > lastSeqRef.current) {
            lastSeqRef.current = msg.lastScan.seq;
            onScanRef.current(msg.lastScan.code, msg.lastScan);
          }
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
              if (forwardToH7Ref.current && onForwardRef.current) {
                onForwardRef.current(scan.code);
              }
            } else {
              onToastRef.current?.(`扫码串口收到原始 ASCII: ${scan.raw}（非 2027 四组格式）`, 'info');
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
        // onclose 会接管重连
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

  const pushTestScan = useCallback(
    async (code: string) => {
      const origin = wsToHttpOrigin(bridgeUrl);
      const res = await fetch(`${origin}/api/qr/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      return res.ok;
    },
    [bridgeUrl]
  );

  return {
    status,
    busy,
    selectedPort,
    setSelectedPort,
    baudRate,
    setBaudRate,
    forwardToH7,
    setForwardToH7,
    openQrPort,
    closeQrPort,
    pushTestScan,
  };
}
