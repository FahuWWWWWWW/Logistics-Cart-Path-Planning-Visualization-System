import {
  AckPayload,
  BridgeMeta,
  BridgePortInfo,
  LogEntry,
  ManualVelFrame,
  MockFaultConfig,
  PROTOCOL_VERSION,
  ProtocolFrame,
  RouteStoreUpdateNotice,
  ScaraCtrlParams,
  SerialConfig,
  SerialTransportMode,
  TxFrameType,
  WorldPoint,
} from '../types';
import { MockH7Device, MOCK_H7_PORT_PATH } from '../../server/mockH7Device.mjs';
import {
  MANUAL_VEL_LIMITS,
  parseAckData,
  parseIncomingProtocolLine,
  validateOutgoingFrame,
} from './protocolSchema';
import { FW_CFG } from './constants';
import { degToRad } from './coords';

/** 高频后台轮询帧集合：仅更新状态面板/外部 store，不刷入 logs 避免挤掉关键指令与触发全树重渲染 */
const SILENT_RX_LOG_TYPES = new Set([
  'TELEMETRY',
  'SCARA_STATE',
  'HEARTBEAT_ACK',
  'HW_DIAG',
  'RC_STATE',
]);

/**
 * STM32H7 USB-CDC 串口协议管理器（三传输模式：Web Serial 本机直连 + WebSocket 远程串口桥 + 离线本地共享 MOCK）
 * 严格对齐 firmware/gcLogisticCar_h7/Task/T5_Comm/json_protocol_dispatch.c
 */
export class H7SerialClient {
  // Web Serial 状态
  private port: any = null;
  private reader: any = null;
  private writer: any = null;
  private isReading = false;

  // WebSocket 串口桥状态
  private ws: WebSocket | null = null;
  private wsBridgeConnected = false;

  // 前端离线共享虚拟下位机（与后端 MOCK://STM32H7 共用同一零依赖内核）
  private localMock: MockH7Device | null = null;

  private activeMode: SerialTransportMode | null = null;
  private reqCounter = 0;
  private pendingReqs = new Map<
    number,
    { resolve: (msg: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private ackWaiters = new Map<
    number,
    { resolve: (ack: AckPayload) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private silentAckSeqs = new Set<number>();

  private seqCounter = 0;
  private logIdCounter = 0;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  private writeQueue: Array<{
    data: Uint8Array;
    resolve: () => void;
    reject: (err: unknown) => void;
  }> = [];
  private isWriting = false;

  private onFrameCb: ((frame: ProtocolFrame) => void) | null = null;
  private onLogCb: ((entry: LogEntry) => void) | null = null;
  private onConnCb: ((connected: boolean) => void) | null = null;
  private onBridgeMetaCb: ((meta: BridgeMeta) => void) | null = null;
  private onRouteStoreUpdatedCb: ((notice: RouteStoreUpdateNotice) => void) | null = null;

  static isWebSerialSupported(): boolean {
    // Electron 桌面端无浏览器原生 Web Serial 选口弹窗，统一由内嵌原生 serialport 桥接驱动
    if (typeof window !== 'undefined' && Boolean((window as any).gcDesktop?.isDesktop)) {
      return false;
    }
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  static isSupported(): boolean {
    return H7SerialClient.isWebSerialSupported();
  }

  static getDefaultBridgeUrl(): string {
    if (typeof window === 'undefined') return 'ws://localhost:8899/ws/serial';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws/serial`;
  }

  static bridgeHttpOrigin(wsUrl: string): string {
    try {
      const u = new URL(wsUrl);
      const httpProto = u.protocol === 'wss:' ? 'https:' : 'http:';
      return `${httpProto}//${u.host}`;
    } catch {
      return typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8899';
    }
  }

  static shouldPreferBridge(): boolean {
    if (typeof window === 'undefined') return false;
    // 局域网非 localhost、无 Web Serial、内置工作台服务端口(:8899) 或 Pi 端侧模式一律优先 WS 串口桥，
    // 避免树莓派本机 Chromium 用 WebSerial 抢占 Node 串口桥已打开的 /dev/gc_mcu。
    const host = window.location.hostname;
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    const isBuiltInPort = window.location.port === '8899';
    const isPiMode = new URLSearchParams(window.location.search).get('mode') === 'pi';
    return !H7SerialClient.isWebSerialSupported() || !isLocal || isBuiltInPort || isPiMode;
  }

  getActiveMode(): SerialTransportMode | null {
    return this.activeMode;
  }

  isConnected(): boolean {
    if (this.activeMode === 'webserial') {
      return this.port !== null && this.isReading;
    }
    if (this.activeMode === 'ws-bridge') {
      return this.ws !== null && this.ws.readyState === WebSocket.OPEN && this.wsBridgeConnected;
    }
    if (this.activeMode === 'local-mock') {
      return this.localMock !== null;
    }
    return false;
  }

  /** 模式 3：纯前端离线本地虚拟下位机（无需启动 Node 后端服务，共用同一份 MockH7Device 内核） */
  async connectLocalMock(options?: { telemetryIntervalMs?: number; speedScale?: number }): Promise<void> {
    if (this.activeMode !== null) {
      await this.disconnect(false);
    }
    const dev = new MockH7Device({
      telemetryIntervalMs: options?.telemetryIntervalMs ?? 100,
      speedScale: options?.speedScale ?? 1.0,
      onEmitLine: (chunk: string) => {
        const lines = chunk.split('\n');
        for (const l of lines) {
          const t = l.trim();
          if (t) this.handleIncomingLine(t);
        }
      },
      onDisconnect: (reason: string) => {
        if (this.localMock === dev) {
          this.clearPendingAckWaiters(reason || '离线虚拟车已断开');
          this.localMock = null;
          this.activeMode = null;
          this.stopHeartbeat();
          this.onConnCb?.(false);
          this.emitLog('SYS', `[离线虚拟车] ${reason || '已模拟断开'}`, 'MOCK_DISCONNECTED');
        }
      },
    });
    this.localMock = dev;
    this.activeMode = 'local-mock';
    this.seqCounter = 0;
    dev.start();
    this.startHeartbeat();
    this.onConnCb?.(true);
    this.emitLog('SYS', `[离线虚拟车] 已连接 ${MOCK_H7_PORT_PATH}（纯前端内嵌仿真，不依赖后端服务）`, 'LOCAL_MOCK_CONNECTED');
    dev.emitTelemetry();
  }

  setLocalMockFaults(patch: Partial<MockFaultConfig> & { disconnectNow?: boolean }): MockFaultConfig | null {
    if (!this.localMock) return null;
    const st = this.localMock.setFaults(patch);
    return st.faults;
  }

  resetLocalMock(): boolean {
    if (!this.localMock) return false;
    this.localMock.reset();
    this.localMock.emitTelemetry();
    return true;
  }

  getLocalMockFaults(): MockFaultConfig | null {
    return this.localMock ? { ...this.localMock.getState().faults } : null;
  }

  /** 通过 REST 接口查询远程串口桥的可用串口列表 */
  static async fetchBridgePorts(wsUrl: string): Promise<{
    ports: BridgePortInfo[];
    driver: string;
    open: boolean;
    port: string | null;
    clients: number;
    reconnecting: boolean;
    targetPort: string | null;
  }> {
    const origin = H7SerialClient.bridgeHttpOrigin(wsUrl);
    const [portsRes, statusRes] = await Promise.all([
      fetch(`${origin}/api/serial/ports`, { cache: 'no-store' }),
      fetch(`${origin}/api/serial/status`, { cache: 'no-store' }).catch(() => null),
    ]);
    if (!portsRes.ok) {
      throw new Error(`串口桥接口 HTTP ${portsRes.status}`);
    }
    const portsJson = await portsRes.json();
    const statusJson = statusRes && statusRes.ok ? await statusRes.json() : null;
    return {
      ports: Array.isArray(portsJson.ports) ? portsJson.ports : [],
      driver: String(portsJson.driver ?? statusJson?.driver ?? 'unknown'),
      open: Boolean(statusJson?.open),
      port: statusJson?.port ?? null,
      clients: Number(statusJson?.clients ?? 0),
      reconnecting: Boolean(statusJson?.reconnecting),
      targetPort: statusJson?.targetPort ?? null,
    };
  }

  /** 从树莓派 / 串口桥服务端拉取最新共享路线组真源 */
  static async fetchSharedRouteStore(wsUrl: string): Promise<{
    hasStore: boolean;
    rev: number;
    updatedAt: string | null;
    updatedBy: string | null;
    store: unknown | null;
  }> {
    const origin = H7SerialClient.bridgeHttpOrigin(wsUrl);
    const res = await fetch(`${origin}/api/route-store`, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`拉取车上路线库失败: HTTP ${res.status}`);
    }
    const json = await res.json();
    return {
      hasStore: Boolean(json?.hasStore),
      rev: Number(json?.rev) || 0,
      updatedAt: typeof json?.updatedAt === 'string' ? json.updatedAt : null,
      updatedBy: typeof json?.updatedBy === 'string' ? json.updatedBy : null,
      store: json?.store ?? null,
    };
  }

  /** 将当前路线组显式发布到树莓派 / 串口桥共享真源，自动广播通知 7 寸屏与围观端 */
  static async publishSharedRouteStore(
    wsUrl: string,
    store: unknown,
    updatedBy = 'PC 工程台'
  ): Promise<{ rev: number; updatedAt: string | null; updatedBy: string | null }> {
    const origin = H7SerialClient.bridgeHttpOrigin(wsUrl);
    const res = await fetch(`${origin}/api/route-store`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ store, updatedBy }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.ok) {
      throw new Error(String(json?.error || `发布车上路线库失败: HTTP ${res.status}`));
    }
    return {
      rev: Number(json.rev) || 1,
      updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : null,
      updatedBy: typeof json.updatedBy === 'string' ? json.updatedBy : updatedBy,
    };
  }

  /** 模式 1：本机 Web Serial 直连 */
  async connect(config: SerialConfig): Promise<void> {
    if (!H7SerialClient.isWebSerialSupported()) {
      throw new Error('当前环境不支持 Web Serial API，请切换至「远程桥接 (WS Bridge)」或使用本地 Chrome / Edge');
    }
    if (this.activeMode !== null) {
      await this.disconnect();
      await new Promise((r) => setTimeout(r, 150));
    }

    try {
      this.port = await (navigator as any).serial.requestPort();
      await this.port.open({
        baudRate: config.baudRate,
        dataBits: config.dataBits,
        stopBits: config.stopBits,
        parity: config.parity,
      });

      this.writer = this.port.writable?.getWriter() ?? null;
      this.reader = this.port.readable?.getReader() ?? null;
      this.activeMode = 'webserial';
      this.seqCounter = 0;
      this.startReading();
      this.startHeartbeat();
      this.onConnCb?.(true);
      this.emitLog(
        'SYS',
        `[本机 USB] 已连接 (${config.baudRate} ${config.dataBits}${config.parity[0].toUpperCase()}${config.stopBits})`,
        'CONNECTED'
      );
    } catch (err) {
      await this.disconnect();
      throw err;
    }
  }

  /** 模式 2：WebSocket 远程串口桥连接（支持新建打开或围观已打开的远程串口） */
  async connectBridge(
    wsUrl: string,
    portPath: string,
    config: SerialConfig,
    options?: {
      attachIfOpen?: boolean;
      role?: 'pi' | 'pc';
      label?: string;
      preferReadonly?: boolean;
    }
  ): Promise<void> {
    if (this.activeMode !== null) {
      await this.disconnect(false);
      await new Promise((r) => setTimeout(r, 100));
    }

    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const sock = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try { sock.close(); } catch { /* ignore */ }
        reject(new Error(`连接串口桥超时: ${wsUrl}`));
      }, 5000);

      sock.onopen = () => {
        clearTimeout(timer);
        resolve(sock);
      };
      sock.onerror = () => {
        clearTimeout(timer);
        reject(new Error(`无法连接到串口桥 ${wsUrl}，请确认服务端已运行`));
      };
    });

    this.ws = ws;
    this.activeMode = 'ws-bridge';
    this.seqCounter = 0;

    // 绑定收包处理
    let welcomeMeta: any = null;
    const welcomePromise = new Promise<any>((resolve) => {
      const fallback = setTimeout(() => resolve(null), 1200);
      const origOnMsg = (ev: MessageEvent) => {
        this.handleBridgeMessage(ev.data, (w) => {
          clearTimeout(fallback);
          welcomeMeta = w;
          resolve(w);
        });
      };
      ws.onmessage = origOnMsg;
    });

    ws.onclose = () => {
      if (this.ws === ws) {
        this.clearPendingBridgeReqs('WebSocket 串口桥连接已断开');
        this.clearPendingAckWaiters('WebSocket 串口桥连接已断开');
        this.ws = null;
        this.wsBridgeConnected = false;
        this.activeMode = null;
        this.stopHeartbeat();
        this.onConnCb?.(false);
        this.emitLog('SYS', '[远程桥接] WebSocket 连接已断开', 'WS_CLOSED');
      }
    };

    await welcomePromise;

    try {
      if (options?.role || options?.label) {
        await this.sendBridgeControl('hello', {
          role: options.role ?? 'pc',
          label: options.label ?? (options.role === 'pi' ? 'Pi 7寸屏' : 'PC 工程台'),
          preferReadonly: Boolean(options.preferReadonly),
        }).catch(() => {});
      }

      const alreadyOpenSame =
        options?.attachIfOpen &&
        welcomeMeta?.open &&
        (!portPath || portPath === '__attach__' || welcomeMeta.port === portPath);

      if (!alreadyOpenSame) {
        if (!portPath || portPath === '__attach__') {
          throw new Error('请先选择远程主机上的串口设备');
        }
        await this.sendBridgeControl('open', { path: portPath, config });
      }

      this.wsBridgeConnected = true;
      this.startHeartbeat();
      this.onConnCb?.(true);
      this.emitLog(
        'SYS',
        alreadyOpenSame
          ? `[远程桥接] 已接入围观 ${welcomeMeta.port} (${welcomeMeta.driver})`
          : `[远程桥接] 已打开 ${portPath} @ ${config.baudRate}`,
        'WS_CONNECTED'
      );
    } catch (err) {
      await this.disconnect(false);
      throw err;
    }
  }

  /** 向远程串口桥申报本端身份（Pi 7寸屏 / PC 工程台） */
  async identifyClient(role: 'pi' | 'pc', label: string): Promise<void> {
    if (this.activeMode !== 'ws-bridge' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    await this.sendBridgeControl('hello', { role, label }).catch(() => {});
  }

  /** 接管整车写主控权（原主控平滑降级为只读围观） */
  async claimControl(role: 'pi' | 'pc', label: string): Promise<any> {
    return this.sendBridgeControl('claim_control', { role, label });
  }

  /** 主动交出写主控权，切换为只读围观态 */
  async releaseControl(): Promise<any> {
    return this.sendBridgeControl('release_control', {});
  }

  onRouteStoreUpdated(cb: (notice: RouteStoreUpdateNotice) => void): () => void {
    this.onRouteStoreUpdatedCb = cb;
    return () => {
      if (this.onRouteStoreUpdatedCb === cb) this.onRouteStoreUpdatedCb = null;
    };
  }

  private sendBridgeControl(kind: string, payload: Record<string, unknown> = {}): Promise<any> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('WebSocket 串口桥未连接'));
    }
    const reqId = ++this.reqCounter;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingReqs.delete(reqId);
        reject(new Error(`串口桥响应超时 (${kind})`));
      }, 6000);
      this.pendingReqs.set(reqId, { resolve, reject, timer });
      this.ws!.send(JSON.stringify({ kind, reqId, ...payload }));
    });
  }

  private clearPendingBridgeReqs(reason: string): void {
    for (const [, p] of this.pendingReqs) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this.pendingReqs.clear();
  }

  private clearPendingAckWaiters(reason: string): void {
    for (const [, waiter] of this.ackWaiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
    }
    this.ackWaiters.clear();
    this.silentAckSeqs.clear();
  }

  private markSilentAckSeq(seq: number): void {
    if (this.silentAckSeqs.size > 64) {
      const oldest = this.silentAckSeqs.values().next().value;
      if (oldest !== undefined) this.silentAckSeqs.delete(oldest);
    }
    this.silentAckSeqs.add(seq);
  }

  private handleBridgeMessage(raw: any, onWelcome?: (msg: any) => void): void {
    let msg: any;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (msg.reqId !== undefined && this.pendingReqs.has(msg.reqId)) {
      const pending = this.pendingReqs.get(msg.reqId)!;
      this.pendingReqs.delete(msg.reqId);
      clearTimeout(pending.timer);
      if (msg.kind === 'error') {
        pending.reject(new Error(String(msg.message || '桥接操作失败')));
      } else {
        pending.resolve(msg);
      }
    }

    switch (msg.kind) {
      case 'welcome':
        this.onBridgeMetaCb?.({
          driver: String(msg.driver ?? 'unknown'),
          remoteOpen: Boolean(msg.open),
          remotePort: msg.port ?? null,
          clients: Number(msg.clients ?? 1),
          reconnecting: Boolean(msg.reconnecting),
          targetPort: msg.targetPort ?? null,
          clientId: msg.clientId ?? null,
          isController: typeof msg.isController === 'boolean' ? msg.isController : true,
          controllerId: msg.controllerId ?? null,
          controllerRole: msg.controllerRole ?? null,
          controllerLabel: msg.controllerLabel ?? null,
        });
        onWelcome?.(msg);
        break;

      case 'control':
        this.onBridgeMetaCb?.({
          driver: '',
          remoteOpen: this.wsBridgeConnected,
          remotePort: null,
          clients: Number(msg.clients ?? 1),
          clientId: msg.clientId ?? null,
          isController: typeof msg.isController === 'boolean' ? msg.isController : undefined,
          controllerId: msg.controllerId ?? null,
          controllerRole: msg.controllerRole ?? null,
          controllerLabel: msg.controllerLabel ?? null,
        });
        if (typeof msg.reason === 'string' && msg.reason.trim()) {
          this.emitLog('SYS', `[多端协同] ${msg.reason}`, 'CONTROL_CHANGE');
        }
        break;

      case 'route_store_updated':
        this.onRouteStoreUpdatedCb?.({
          rev: Number(msg.rev) || 0,
          updatedAt: typeof msg.updatedAt === 'string' ? msg.updatedAt : null,
          updatedBy: typeof msg.updatedBy === 'string' ? msg.updatedBy : null,
        });
        break;

      case 'status':
        this.onBridgeMetaCb?.({
          driver: String(msg.driver ?? 'unknown'),
          remoteOpen: Boolean(msg.open),
          remotePort: msg.port ?? null,
          clients: Number(msg.clients ?? 1),
          reconnecting: Boolean(msg.reconnecting),
          targetPort: msg.targetPort ?? null,
          controllerId: msg.controllerId ?? null,
          controllerRole: msg.controllerRole ?? null,
          controllerLabel: msg.controllerLabel ?? null,
        });
        if (!msg.open && this.wsBridgeConnected) {
          this.clearPendingAckWaiters(msg.reason || '远程串口已关闭');
          this.wsBridgeConnected = false;
          this.stopHeartbeat();
          this.onConnCb?.(false);
          this.emitLog('SYS', `[远程桥接] ${msg.reason || '远程串口已关闭'}`, 'REMOTE_CLOSED');
        } else if (msg.open && !this.wsBridgeConnected && this.activeMode === 'ws-bridge') {
          this.wsBridgeConnected = true;
          this.startHeartbeat();
          this.onConnCb?.(true);
          this.emitLog('SYS', `[远程桥接] ${msg.reason || '远程串口已自动重连'}`, 'RECONNECTED');
        }
        break;

      case 'clients':
        this.onBridgeMetaCb?.({
          driver: '',
          remoteOpen: this.wsBridgeConnected,
          remotePort: null,
          clients: Number(msg.count ?? 1),
        });
        break;

      case 'rx':
        if (typeof msg.line === 'string' && msg.line.trim()) {
          this.handleIncomingLine(msg.line.trim());
        }
        break;

      case 'tx_echo':
        if (typeof msg.line === 'string' && msg.line.trim()) {
          const rawLine = msg.line.trim();
          // 过滤他端高频心跳/手动遥控/后台查态回显，避免拖累 7 寸屏 setLogs 重渲染
          const parsedEcho = parseIncomingProtocolLine(rawLine);
          const echoFrame = parsedEcho.ok ? parsedEcho.frame : null;
          const echoType = echoFrame ? echoFrame.type : '';
          const isSilentScaraStatus =
            echoType === 'SCARA_CTRL' && echoFrame?.data?.action === 'status';
          if (
            echoType !== 'HEARTBEAT' &&
            echoType !== 'MANUAL_VEL' &&
            echoType !== 'REQ_DIAG' &&
            echoType !== 'REQ_RC' &&
            !isSilentScaraStatus
          ) {
            this.emitLog('TX', `[他端] ${rawLine}`, rawLine, 'ECHO');
          }
        }
        break;

      case 'error':
        if (msg.reqId === undefined) {
          this.emitLog('SYS', `[远程桥接错误] ${msg.message}`, String(msg.message));
        }
        break;
    }
  }

  async disconnect(closeRemotePort = true): Promise<void> {
    const prevMode = this.activeMode;
    this.isReading = false;
    this.stopHeartbeat();
    this.clearPendingAckWaiters('连接已断开');
    this.writeQueue = [];

    if (prevMode === 'local-mock') {
      if (this.localMock) {
        try { this.localMock.stop(); } catch { /* ignore */ }
        this.localMock = null;
      }
      this.activeMode = null;
      this.onConnCb?.(false);
      this.emitLog('SYS', '[离线虚拟车] 已断开本地虚拟下位机', 'DISCONNECTED');
      return;
    }

    if (prevMode === 'ws-bridge') {
      if (closeRemotePort && this.ws && this.ws.readyState === WebSocket.OPEN && this.wsBridgeConnected) {
        try {
          await this.sendBridgeControl('close');
        } catch {
          // ignore
        }
      }
      this.clearPendingBridgeReqs('已主动断开');
      if (this.ws) {
        const sock = this.ws;
        this.ws = null;
        try { sock.close(); } catch { /* ignore */ }
      }
      this.wsBridgeConnected = false;
      this.activeMode = null;
      this.onConnCb?.(false);
      this.emitLog('SYS', closeRemotePort ? '[远程桥接] 已断开并关闭远程串口' : '[远程桥接] 已退出围观（远程串口保持运行）', 'DISCONNECTED');
      return;
    }

    if (this.reader) {
      try { await this.reader.cancel(); } catch { /* ignore */ }
      try { this.reader.releaseLock(); } catch { /* ignore */ }
      this.reader = null;
    }
    if (this.writer) {
      try { await this.writer.close(); } catch { /* ignore */ }
      try { this.writer.releaseLock(); } catch { /* ignore */ }
      this.writer = null;
    }
    if (this.port) {
      try {
        await new Promise((r) => setTimeout(r, 80));
        await this.port.close();
      } catch { /* ignore */ }
      this.port = null;
    }

    this.activeMode = null;
    this.onConnCb?.(false);
    this.emitLog('SYS', '串口已断开', 'DISCONNECTED');
  }

  async sendRaw(line: string, priority = false): Promise<void> {
    const payload = line.endsWith('\n') ? line : `${line}\n`;
    const encoded = new TextEncoder().encode(payload);
    if (encoded.byteLength >= FW_CFG.JSON_LINE_MAX_LEN) {
      throw new Error(`单帧长度 ${encoded.byteLength}B 超出固件上限 ${FW_CFG.JSON_LINE_MAX_LEN}B`);
    }

    if (this.activeMode === 'local-mock') {
      if (!this.localMock) {
        throw new Error('离线虚拟下位机未连接');
      }
      this.localMock.handleTxLine(payload.trim());
      return;
    }

    if (this.activeMode === 'ws-bridge') {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.wsBridgeConnected) {
        throw new Error('远程串口桥未连接');
      }
      await this.sendBridgeControl('tx', { line: payload.trim(), priority });
      return;
    }

    if (!this.writer) {
      throw new Error('串口未连接');
    }

    return new Promise((resolve, reject) => {
      const item = { data: encoded, resolve, reject };
      if (priority) {
        this.writeQueue.unshift(item);
      } else {
        this.writeQueue.push(item);
      }
      this.flushWriteQueue();
    });
  }

  private async flushWriteQueue(): Promise<void> {
    if (this.isWriting || this.writeQueue.length === 0) return;
    this.isWriting = true;
    while (this.writeQueue.length > 0) {
      const item = this.writeQueue.shift()!;
      try {
        if (!this.writer) throw new Error('串口已断开');
        await this.writer.write(item.data);
        item.resolve();
      } catch (e) {
        item.reject(e);
      }
    }
    this.isWriting = false;
  }

  async sendFrame(
    type: TxFrameType,
    data: Record<string, unknown>,
    options?: { priority?: boolean; silent?: boolean }
  ): Promise<number> {
    const check = validateOutgoingFrame(type, data);
    if (!check.ok) {
      throw new Error(check.error ?? `非法协议帧: ${type}`);
    }
    const seq = ++this.seqCounter;
    const frame: ProtocolFrame = {
      ver: PROTOCOL_VERSION,
      type,
      seq,
      ts: Date.now(),
      data,
    };
    const raw = JSON.stringify(frame);
    if (options?.silent) {
      this.markSilentAckSeq(seq);
    }
    await this.sendRaw(raw, options?.priority);
    if (!options?.silent) {
      this.emitLog('TX', raw, raw, type);
    }
    return seq;
  }

  /**
   * 发送控制帧并严格等待 H7 回传匹配 seq 的 ACK(ok:true)：
   * - 必须先注册 ackWaiters 再调用 sendRaw（兼容 local-mock 同步回传 ACK 时序）；
   * - 超时自动重发 retries 次；若收到明确 NACK (ok:false) 则立即抛错不盲目重试。
   */
  async sendFrameAndWaitAck(
    type: TxFrameType,
    data: Record<string, unknown>,
    options?: {
      timeoutMs?: number;
      retries?: number;
      priority?: boolean;
      silent?: boolean;
    }
  ): Promise<AckPayload> {
    const check = validateOutgoingFrame(type, data);
    if (!check.ok) {
      throw new Error(check.error ?? `非法协议帧: ${type}`);
    }
    const timeoutMs = Math.max(80, Math.round(options?.timeoutMs ?? 600));
    const maxRetries = Math.max(0, Math.round(options?.retries ?? 1));

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const seq = ++this.seqCounter;
      const frame: ProtocolFrame = {
        ver: PROTOCOL_VERSION,
        type,
        seq,
        ts: Date.now(),
        data,
      };
      const raw = JSON.stringify(frame);

      let isTimeout = false;
      const ackPromise = new Promise<AckPayload>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.ackWaiters.delete(seq);
          this.silentAckSeqs.delete(seq);
          isTimeout = true;
          reject(new Error(`等待 H7 ${type} 确认超时 (${timeoutMs}ms)`));
        }, timeoutMs);
        this.ackWaiters.set(seq, { resolve, reject, timer });
      });

      if (options?.silent) {
        this.markSilentAckSeq(seq);
      }

      try {
        await this.sendRaw(raw, options?.priority);
      } catch (err) {
        const waiter = this.ackWaiters.get(seq);
        if (waiter) {
          clearTimeout(waiter.timer);
          this.ackWaiters.delete(seq);
        }
        this.silentAckSeqs.delete(seq);
        // 避免挂起的 ackPromise 产生 unhandledRejection
        ackPromise.catch(() => {});
        throw err;
      }

      if (!options?.silent) {
        this.emitLog(
          'TX',
          attempt > 0 ? `[重发#${attempt}] ${raw}` : raw,
          raw,
          type
        );
      }

      try {
        const ack = await ackPromise;
        if (!ack.ok) {
          throw new Error(`H7 拒绝 ${type}: ${ack.msg || `status=${ack.status}`}`);
        }
        return ack;
      } catch (err) {
        if (isTimeout && attempt < maxRetries) {
          continue;
        }
        throw err;
      }
    }

    throw new Error(`等待 H7 ${type} 确认超时 (${timeoutMs}ms)`);
  }

  async sendMetricPath(params: {
    waypoints: WorldPoint[];
    goalYawDeg: number;
    cornerRadiusM: number;
    maxSpeedMps: number;
    stepIndex: number;
    stepName: string;
    includeStart?: boolean;
  }): Promise<number> {
    const pts =
      params.includeStart || params.waypoints.length <= 1
        ? params.waypoints
        : params.waypoints.slice(1);
    if (pts.length === 0) {
      throw new Error('路径航点为空');
    }
    if (pts.length > FW_CFG.MAX_INPUT_WPS - 1) {
      throw new Error(`航点数 (${pts.length}) 超出固件上限 ${FW_CFG.MAX_INPUT_WPS - 1}`);
    }

    const goalTheta = Number(degToRad(params.goalYawDeg).toFixed(4));
    const waypoints = pts.map((p, idx) => {
      const base: { x: number; y: number; theta?: number } = {
        x: Number(p.x.toFixed(3)),
        y: Number(p.y.toFixed(3)),
      };
      if (idx === pts.length - 1) {
        base.theta = goalTheta;
      }
      return base;
    });

    return this.sendFrame('SET_PATH', {
      waypoints,
      corner_radius: Number(params.cornerRadiusM.toFixed(3)),
      max_speed: Number(params.maxSpeedMps.toFixed(3)),
      step_index: params.stepIndex,
      step_name: params.stepName,
    });
  }

  async sendTargetPose(x: number, y: number, yawDeg?: number): Promise<number> {
    const data: Record<string, number> = {
      x: Number(x.toFixed(3)),
      y: Number(y.toFixed(3)),
    };
    if (yawDeg !== undefined) {
      data.theta = Number(degToRad(yawDeg).toFixed(4));
    }
    return this.sendFrame('SET_TARGET', data);
  }

  /** 发送并联 SCARA 视觉偏置 ARM_OFFSET（与固件 json_protocol_dispatch.c:342 1:1 对齐） */
  async sendArmOffset(dxMm: number, dyMm: number, found = true): Promise<number> {
    if (!found) {
      return this.sendFrame('ARM_OFFSET', { found: false });
    }
    return this.sendFrame('ARM_OFFSET', {
      found: true,
      dx_mm: Number(dxMm.toFixed(2)),
      dy_mm: Number(dyMm.toFixed(2)),
    });
  }

  /** 发送 2.1 并联 SCARA 双达妙 & 270° 储物盘统一 JSON 控制帧 (SCARA_CTRL) */
  async sendScaraCtrl(
    params: ScaraCtrlParams,
    options?: { silent?: boolean }
  ): Promise<number> {
    const data: Record<string, string | number | boolean> = { action: params.action };
    switch (params.action) {
      case 'disable':
      case 'enable':
      case 'clear_err':
        data.axis = params.axis ?? 'B';
        break;
      case 'jog':
        data.axis = params.axis ?? 'B';
        data.deg = Number((params.deg ?? 0).toFixed(2));
        if (typeof params.durS === 'number' && Number.isFinite(params.durS)) {
          data.dur_s = Number(Math.max(0.05, params.durS).toFixed(2));
        }
        break;
      case 'goto':
        data.axis = params.axis ?? 'B';
        data.l_deg = Number((params.lDeg ?? 90).toFixed(2));
        data.r_deg = Number((params.rDeg ?? 90).toFixed(2));
        if (typeof params.durS === 'number' && Number.isFinite(params.durS)) {
          data.dur_s = Number(Math.max(0.05, params.durS).toFixed(2));
        }
        break;
      case 'xy':
        data.x_mm = Number((params.xMm ?? 0).toFixed(2));
        data.y_mm = Number((params.yMm ?? 245).toFixed(2));
        if (typeof params.durS === 'number' && Number.isFinite(params.durS)) {
          data.dur_s = Number(Math.max(0, params.durS).toFixed(2));
        }
        break;
      case 'save_zero':
        data.axis = params.axis ?? 'B';
        data.confirm = params.confirm === 1 ? 1 : 0;
        break;
      case 'set_zoff':
        data.l_deg = Number((params.lDeg ?? 90).toFixed(2));
        data.r_deg = Number((params.rDeg ?? 90).toFixed(2));
        break;
      case 'set_pid':
        data.kp = Number((params.kp ?? 15).toFixed(2));
        data.kd = Number((params.kd ?? 1).toFixed(2));
        data.ki = Number((params.ki ?? 0.8).toFixed(2));
        break;
      case 'run_action':
        data.action_id = Math.trunc(params.actionId ?? 0);
        break;
      case 'tray':
        if (params.slot !== undefined) {
          data.slot = params.slot;
        } else if (typeof params.deg === 'number' && Number.isFinite(params.deg)) {
          data.deg = Number(params.deg.toFixed(1));
        }
        if (typeof params.moveMs === 'number' && Number.isFinite(params.moveMs)) {
          data.move_ms = Math.max(50, Math.round(params.moveMs));
        }
        break;
      case 'lift':
        if (typeof params.deg === 'number' && Number.isFinite(params.deg)) {
          data.deg = Number(params.deg.toFixed(1));
        }
        if (typeof params.zMm === 'number' && Number.isFinite(params.zMm)) {
          data.z_mm = Number(params.zMm.toFixed(1));
        }
        if (typeof params.moveMs === 'number' && Number.isFinite(params.moveMs)) {
          data.move_ms = Math.max(0, Math.round(params.moveMs));
        }
        break;
      case 'grip':
        data.open = Boolean(params.open);
        if (typeof params.deg === 'number' && Number.isFinite(params.deg)) {
          data.deg = Number(params.deg.toFixed(1));
        }
        if (typeof params.moveMs === 'number' && Number.isFinite(params.moveMs)) {
          data.move_ms = Math.max(0, Math.round(params.moveMs));
        }
        break;
      case 'status':
      case 'stop':
      case 'fold':
      case 'unfold':
        break;
    }
    const isPriority = params.action === 'disable' || params.action === 'stop';
    return this.sendFrame('SCARA_CTRL', data, {
      priority: isPriority,
      silent: options?.silent ?? params.action === 'status',
    });
  }

  async sendEmergencyStop(): Promise<number> {
    return this.sendFrame('EMERGENCY_STOP', {}, { priority: true });
  }

  async sendStart(
    parking: 1 | 2,
    routeIdx?: number,
    lidarOpts?: { lidar?: 0 | 1; servoMs?: number; timeoutMs?: number }
  ): Promise<number> {
    const payload: Record<string, number | string> = { parking, task_mode: 'auto' };
    if (typeof routeIdx === 'number' && Number.isInteger(routeIdx) && routeIdx >= 0) {
      payload.route_idx = routeIdx;
    }
    if (lidarOpts) {
      if (lidarOpts.lidar === 0 || lidarOpts.lidar === 1) {
        payload.lidar = lidarOpts.lidar;
      }
      if (typeof lidarOpts.servoMs === 'number' && Number.isFinite(lidarOpts.servoMs)) {
        payload.servo_ms = Math.max(0, Math.round(lidarOpts.servoMs));
      }
      if (typeof lidarOpts.timeoutMs === 'number' && Number.isFinite(lidarOpts.timeoutMs)) {
        payload.timeout_ms = Math.max(500, Math.round(lidarOpts.timeoutMs));
      }
    }
    return this.sendFrame('START', payload);
  }

  /** 发送手动速度遥控 MANUAL_VEL（默认静默不刷底部串口日志，避免 10~15Hz 高频发包拖卡界面） */
  async sendManualVel(
    vx: number,
    vy: number,
    wz: number,
    frame: ManualVelFrame = 'body',
    ttlMs = 300,
    options?: { silent?: boolean }
  ): Promise<number> {
    const clamp = (v: number, lim: number) =>
      Math.max(-lim, Math.min(lim, Number.isFinite(v) ? v : 0));
    const safeVx = Number(clamp(vx, MANUAL_VEL_LIMITS.MAX_VX).toFixed(3));
    const safeVy = Number(clamp(vy, MANUAL_VEL_LIMITS.MAX_VY).toFixed(3));
    const safeWz = Number(clamp(wz, MANUAL_VEL_LIMITS.MAX_WZ).toFixed(3));
    const safeTtl = Math.max(100, Math.min(1500, Math.round(Number.isFinite(ttlMs) ? ttlMs : 300)));
    return this.sendFrame(
      'MANUAL_VEL',
      {
        vx: safeVx,
        vy: safeVy,
        wz: safeWz,
        frame: frame === 'field' ? 'field' : 'body',
        ttl_ms: safeTtl,
      },
      { silent: options?.silent ?? true }
    );
  }

  /** 请求查询 HT-10A SBUS 10 通道状态快照（H7 回报 RC_STATE） */
  async sendReqRc(options?: { silent?: boolean }): Promise<number> {
    return this.sendFrame('REQ_RC', {}, { silent: options?.silent ?? false });
  }

  async sendReqStatus(): Promise<number> {
    return this.sendFrame('REQ_STATUS', {});
  }

  async sendReqBlackbox(): Promise<number> {
    return this.sendFrame('REQ_BLACKBOX', {});
  }

  async sendReset(options?: { parking?: 1 | 2; keepTask?: boolean }): Promise<number> {
    const data: Record<string, number> = {};
    if (options?.parking === 1 || options?.parking === 2) {
      data.parking = options.parking;
    }
    if (options?.keepTask) {
      data.keep_task = 1;
    }
    return this.sendFrame('RESET', data);
  }

  /** 发送赛前 CYQM 雷达齿条点动、免拔线两点校准或状态查询 (LIDAR_CTRL) */
  async sendLidarCtrl(params: {
    action: 'extend' | 'retract' | 'calibrate' | 'status';
    zone?: 1 | 2;
    servoMs?: number;
  }): Promise<number> {
    const data: Record<string, string | number> = { action: params.action };
    if (params.action === 'calibrate') {
      data.zone = params.zone === 2 ? 2 : 1;
    }
    if (
      params.action !== 'status' &&
      typeof params.servoMs === 'number' &&
      Number.isFinite(params.servoMs)
    ) {
      data.servo_ms = Math.max(0, Math.round(params.servoMs));
    }
    return this.sendFrame('LIDAR_CTRL', data);
  }

  /** 赛场 5 秒免编译换图：3 步原子事务写入 W25Q64 Flash（persist:0 时仅写入 H7 RAM 槽极速下发） */
  async sendRouteBegin(params: {
    name: string;
    parking: 1 | 2;
    startX: number;
    startY: number;
    startYawRad: number;
    segCount: number;
    persist?: 0 | 1;
    groupId?: number;
  }): Promise<number> {
    const data: Record<string, number | string> = {
      name: params.name.slice(0, 30),
      parking: params.parking,
      start_x: Number(params.startX.toFixed(4)),
      start_y: Number(params.startY.toFixed(4)),
      start_yaw: Number(params.startYawRad.toFixed(4)),
      seg_count: params.segCount,
    };
    if (params.persist === 0 || params.persist === 1) {
      data.persist = params.persist;
    }
    if (typeof params.groupId === 'number' && Number.isInteger(params.groupId)) {
      data.group_id = params.groupId;
    }
    return this.sendFrame('ROUTE_BEGIN', data);
  }

  async sendRouteSeg(params: {
    idx: number;
    waypoints: WorldPoint[];
    cornerRadiusM: number;
    maxVelMps: number;
    goalYawDeg: number;
    dwellMs: number;
    actionCode: number;
    taskWord?: number;
  }): Promise<number> {
    const targetPts = params.waypoints.length > 1 ? params.waypoints.slice(1) : params.waypoints;
    const goalYawRad = Number(degToRad(params.goalYawDeg).toFixed(4));
    const wps = targetPts.map((pt, i) => {
      const obj: Record<string, number> = {
        x: Number(pt.x.toFixed(4)),
        y: Number(pt.y.toFixed(4)),
      };
      if (i === targetPts.length - 1) {
        obj.theta = goalYawRad;
      }
      return obj;
    });
    return this.sendFrame('ROUTE_SEG', {
      idx: params.idx,
      radius: Number(params.cornerRadiusM.toFixed(3)),
      max_vel: Number(params.maxVelMps.toFixed(3)),
      goal_yaw: goalYawRad,
      dwell_ms: Math.max(0, Math.round(params.dwellMs)),
      action: params.actionCode,
      task_word: (params.taskWord ?? 0) >>> 0,
      waypoints: wps,
    });
  }

  async sendRouteCommit(opts?: { persist?: 0 | 1; autoRun?: 0 | 1; groupId?: number }): Promise<number> {
    const data: Record<string, number> = {};
    if (opts?.persist === 0 || opts?.persist === 1) data.persist = opts.persist;
    if (opts?.autoRun === 0 || opts?.autoRun === 1) data.auto_run = opts.autoRun;
    if (typeof opts?.groupId === 'number' && Number.isInteger(opts.groupId)) data.group_id = opts.groupId;
    return this.sendFrame('ROUTE_COMMIT', data);
  }

  async sendRouteClear(): Promise<number> {
    return this.sendFrame('ROUTE_CLEAR', {});
  }

  private buildRouteBeginData(params: {
    name: string;
    parking: 1 | 2;
    startX: number;
    startY: number;
    startYawRad: number;
    segCount: number;
    persist?: 0 | 1;
    groupId?: number;
  }): Record<string, number | string> {
    const data: Record<string, number | string> = {
      name: params.name.slice(0, 30),
      parking: params.parking,
      start_x: Number(params.startX.toFixed(4)),
      start_y: Number(params.startY.toFixed(4)),
      start_yaw: Number(params.startYawRad.toFixed(4)),
      seg_count: params.segCount,
    };
    if (params.persist === 0 || params.persist === 1) {
      data.persist = params.persist;
    }
    if (typeof params.groupId === 'number' && Number.isInteger(params.groupId)) {
      data.group_id = params.groupId;
    }
    return data;
  }

  private buildRouteSegData(params: {
    idx: number;
    waypoints: WorldPoint[];
    cornerRadiusM: number;
    maxVelMps: number;
    goalYawDeg: number;
    dwellMs: number;
    actionCode: number;
    taskWord?: number;
  }): Record<string, unknown> {
    const targetPts = params.waypoints.length > 1 ? params.waypoints.slice(1) : params.waypoints;
    const goalYawRad = Number(degToRad(params.goalYawDeg).toFixed(4));
    const wps = targetPts.map((pt, i) => {
      const obj: Record<string, number> = {
        x: Number(pt.x.toFixed(4)),
        y: Number(pt.y.toFixed(4)),
      };
      if (i === targetPts.length - 1) {
        obj.theta = goalYawRad;
      }
      return obj;
    });
    return {
      idx: params.idx,
      radius: Number(params.cornerRadiusM.toFixed(3)),
      max_vel: Number(params.maxVelMps.toFixed(3)),
      goal_yaw: goalYawRad,
      dwell_ms: Math.max(0, Math.round(params.dwellMs)),
      action: params.actionCode,
      task_word: (params.taskWord ?? 0) >>> 0,
      waypoints: wps,
    };
  }

  private buildRouteCommitData(opts?: {
    persist?: 0 | 1;
    autoRun?: 0 | 1;
    groupId?: number;
  }): Record<string, number> {
    const data: Record<string, number> = {};
    if (opts?.persist === 0 || opts?.persist === 1) data.persist = opts.persist;
    if (opts?.autoRun === 0 || opts?.autoRun === 1) data.auto_run = opts.autoRun;
    if (typeof opts?.groupId === 'number' && Number.isInteger(opts.groupId)) data.group_id = opts.groupId;
    return data;
  }

  async sendRouteBeginAck(
    params: {
      name: string;
      parking: 1 | 2;
      startX: number;
      startY: number;
      startYawRad: number;
      segCount: number;
      persist?: 0 | 1;
      groupId?: number;
    },
    ackOpts?: { timeoutMs?: number; retries?: number }
  ): Promise<AckPayload> {
    return this.sendFrameAndWaitAck('ROUTE_BEGIN', this.buildRouteBeginData(params), ackOpts);
  }

  async sendRouteSegAck(
    params: {
      idx: number;
      waypoints: WorldPoint[];
      cornerRadiusM: number;
      maxVelMps: number;
      goalYawDeg: number;
      dwellMs: number;
      actionCode: number;
      taskWord?: number;
    },
    ackOpts?: { timeoutMs?: number; retries?: number }
  ): Promise<AckPayload> {
    return this.sendFrameAndWaitAck('ROUTE_SEG', this.buildRouteSegData(params), ackOpts);
  }

  async sendRouteCommitAck(
    opts?: { persist?: 0 | 1; autoRun?: 0 | 1; groupId?: number },
    ackOpts?: { timeoutMs?: number; retries?: number }
  ): Promise<AckPayload> {
    return this.sendFrameAndWaitAck('ROUTE_COMMIT', this.buildRouteCommitData(opts), ackOpts);
  }

  async sendRouteClearAck(ackOpts?: { timeoutMs?: number; retries?: number }): Promise<AckPayload> {
    return this.sendFrameAndWaitAck('ROUTE_CLEAR', {}, ackOpts);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.isConnected()) {
        this.sendFrame('HEARTBEAT', {}, { silent: true }).catch(() => {});
      }
    }, 1000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private async startReading(): Promise<void> {
    if (!this.reader) return;
    this.isReading = true;
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (this.isReading && this.reader) {
        const { value, done } = await this.reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          this.handleIncomingLine(trimmed);
        }
      }
    } catch (err: any) {
      if (this.isReading && err?.name !== 'InterruptedError') {
        this.emitLog('SYS', `串口读取异常: ${err?.message ?? err}`, String(err));
        this.isReading = false;
        this.activeMode = null;
        this.onConnCb?.(false);
      }
    } finally {
      this.isReading = false;
    }
  }

  private handleIncomingLine(line: string): void {
    const parsed = parseIncomingProtocolLine(line);
    if (parsed.ok && parsed.frame) {
      let isSilentAck = false;
      if (parsed.frame.type === 'ACK') {
        const ack = parseAckData(parsed.frame);
        if (this.silentAckSeqs.delete(ack.seq)) {
          isSilentAck = true;
        } else if (
          parsed.frame.data?.msg === 'pong' ||
          parsed.frame.data?.cmd === 'HEARTBEAT'
        ) {
          isSilentAck = true;
        }
        const waiter = this.ackWaiters.get(ack.seq);
        if (waiter) {
          clearTimeout(waiter.timer);
          this.ackWaiters.delete(ack.seq);
          waiter.resolve(ack);
        }
      }
      // 高频后台轮询帧仅驱动外部 store / 状态面板，不刷入 logs 避免挤掉关键指令与引发全树重渲染
      if (!SILENT_RX_LOG_TYPES.has(parsed.frame.type) && !isSilentAck) {
        this.emitLog('RX', line, line, parsed.frame.type);
      }
      this.onFrameCb?.(parsed.frame);
    } else {
      this.emitLog('RX', line, line, 'RAW');
    }
  }

  private emitLog(direction: 'RX' | 'TX' | 'SYS', summary: string, raw: string, frameType?: string): void {
    if (!this.onLogCb) return;
    const ts = new Date().toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    this.onLogCb({
      id: ++this.logIdCounter,
      timestamp: ts,
      direction,
      frameType,
      summary: summary.length > 180 ? `${summary.slice(0, 180)}…` : summary,
      raw,
    });
  }

  onFrame(cb: (frame: ProtocolFrame) => void): () => void {
    this.onFrameCb = cb;
    return () => { this.onFrameCb = null; };
  }

  onLog(cb: (entry: LogEntry) => void): () => void {
    this.onLogCb = cb;
    return () => { this.onLogCb = null; };
  }

  onConnectionChange(cb: (connected: boolean) => void): () => void {
    this.onConnCb = cb;
    return () => { this.onConnCb = null; };
  }

  onBridgeMeta(cb: (meta: BridgeMeta) => void): () => void {
    this.onBridgeMetaCb = cb;
    return () => { this.onBridgeMetaCb = null; };
  }
}
