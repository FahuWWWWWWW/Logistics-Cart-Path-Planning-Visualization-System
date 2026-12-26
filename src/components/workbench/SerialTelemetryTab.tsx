import React, { useState } from 'react';
import {
  Activity,
  CircleDot,
  ClipboardCopy,
  Compass,
  Crosshair,
  Database,
  Download,
  FileText,
  FolderOpen,
  OctagonAlert,
  Play,
  Plug,
  QrCode,
  Radio,
  RefreshCw,
  RotateCcw,
  Ruler,
  Send,
  SkipForward,
  Square,
  Trash2,
  Unplug,
  Usb,
  Users,
  Wifi,
  Zap,
} from 'lucide-react';
import {
  AckPayload,
  BlackboxReport,
  BridgeMeta,
  BridgePortInfo,
  isElectronDesktop,
  MATCH_PHASE_LABELS,
  ParkingId,
  RouteSegmentConfig,
  SerialConfig,
  SerialTransportMode,
  TelemetryState,
} from '../../types';
import { FW_CFG } from '../../core/constants';
import { TelemetryAnalysisReport } from '../../core/telemetryAnalysis';
import { QrForwardMode, QrScannerStatus } from '../../hooks/useQrScannerSession';
import { RaceRunnerState } from '../../hooks/useSerialSession';

interface SerialTelemetryTabProps {
  isSupported: boolean;
  isConnected: boolean;
  transportMode: SerialTransportMode;
  onTransportModeChange: (mode: SerialTransportMode) => void;
  bridgeUrl: string;
  onBridgeUrlChange: (url: string) => void;
  bridgePorts: BridgePortInfo[];
  selectedBridgePort: string;
  onSelectBridgePort: (port: string) => void;
  bridgeMeta: BridgeMeta;
  bridgeLoading: boolean;
  onRefreshBridgePorts: () => void;
  serialConfig: SerialConfig;
  onConfigChange: React.Dispatch<React.SetStateAction<SerialConfig>>;
  telemetry: TelemetryState;
  lastAck: AckPayload | null;
  raceRunner: RaceRunnerState;
  segments: RouteSegmentConfig[];
  selectedSegmentIndex: number;
  startParking: ParkingId;
  activeGroupIndex: number;
  activeGroupName: string;
  onConnect: () => void;
  onDisconnect: (closeRemotePort?: boolean) => void;
  onEmergencyStop: () => void;
  onSendStart: () => void;
  onSendReqStatus: () => void;
  onSendReset: () => void;
  onSendSingleSegment: (seg: RouteSegmentConfig) => void;
  onStartSequentialRace: (startIdx?: number) => void;
  onStopSequentialRace: () => void;
  onAdvanceNextSegment: () => void;
  onSendTarget: (x: number, y: number, yawDeg?: number) => void;
  onSendArmOffset?: (dxMm: number, dyMm: number, found?: boolean) => void;
  onSendRaw: (line: string) => void;
  mcuAutoConnectOnBoot?: boolean;
  onMcuAutoConnectOnBootChange?: (v: boolean) => void;
  onStopMcuReconnect?: () => void;
  flashSyncing: boolean;
  isFlashDirty?: boolean;
  onSaveRouteToFlash: () => void;
  onClearFlashRoute: () => void;
  blackbox: BlackboxReport | null;
  blackboxLoading: boolean;
  onRequestBlackbox: () => void;
  onCopyBlackboxMarkdown: (md: string) => void;
  onOpenBlackboxCalibration: () => void;
  onClearTrail: () => void;
  // 独立二维码模块纯 ASCII 第二串口
  qrStatus?: QrScannerStatus;
  qrBusy?: boolean;
  qrSelectedPort?: string;
  onQrSelectPort?: (port: string) => void;
  qrBaudRate?: number;
  onQrBaudChange?: (baud: number) => void;
  qrAutoConnectOnBoot?: boolean;
  onQrAutoConnectOnBootChange?: (v: boolean) => void;
  onQrStopReconnect?: () => void;
  onQrForwardModeChange?: (mode: QrForwardMode) => void;
  onQrResendToH7?: () => void;
  onQrOpenPort?: () => void;
  onQrClosePort?: () => void;
  // 05 · 实车录包与误差复盘
  autoRecord: boolean;
  onAutoRecordChange: (val: boolean) => void;
  isRecording: boolean;
  recordingFrameCount: number;
  telemetryAnalysis: TelemetryAnalysisReport | null;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onClearRecording: () => void;
  onExportRecording: () => void;
  onImportRecordingClick: () => void;
  onExportAnalysisReport: () => void;
  onSelectSegment: (segIdx: number) => void;
}

const SerialTelemetryTab: React.FC<SerialTelemetryTabProps> = ({
  isSupported,
  isConnected,
  transportMode,
  onTransportModeChange,
  bridgeUrl,
  onBridgeUrlChange,
  bridgePorts,
  selectedBridgePort,
  onSelectBridgePort,
  bridgeMeta,
  bridgeLoading,
  onRefreshBridgePorts,
  serialConfig,
  onConfigChange,
  telemetry,
  lastAck,
  raceRunner,
  segments,
  selectedSegmentIndex,
  startParking,
  activeGroupIndex,
  activeGroupName,
  onConnect,
  onDisconnect,
  onEmergencyStop,
  onSendStart,
  onSendReqStatus,
  onSendReset,
  onSendSingleSegment,
  onStartSequentialRace,
  onStopSequentialRace,
  onAdvanceNextSegment,
  onSendTarget,
  onSendArmOffset,
  onSendRaw,
  mcuAutoConnectOnBoot = false,
  onMcuAutoConnectOnBootChange,
  onStopMcuReconnect,
  flashSyncing,
  isFlashDirty = false,
  onSaveRouteToFlash,
  onClearFlashRoute,
  blackbox,
  blackboxLoading,
  onRequestBlackbox,
  onCopyBlackboxMarkdown,
  onOpenBlackboxCalibration,
  onClearTrail,
  qrStatus,
  qrBusy = false,
  qrSelectedPort = '',
  onQrSelectPort,
  qrBaudRate = 9600,
  onQrBaudChange,
  qrAutoConnectOnBoot = false,
  onQrAutoConnectOnBootChange,
  onQrStopReconnect,
  onQrForwardModeChange,
  onQrResendToH7,
  onQrOpenPort,
  onQrClosePort,
  autoRecord,
  onAutoRecordChange,
  isRecording,
  recordingFrameCount,
  telemetryAnalysis,
  onStartRecording,
  onStopRecording,
  onClearRecording,
  onExportRecording,
  onImportRecordingClick,
  onExportAnalysisReport,
  onSelectSegment,
}) => {
  const [targetX, setTargetX] = useState(1.2);
  const [targetY, setTargetY] = useState(1.2);
  const [targetYaw, setTargetYaw] = useState(0);
  const [armDxMm, setArmDxMm] = useState(0);
  const [armDyMm, setArmDyMm] = useState(0);
  const [rawInput, setRawInput] = useState('');
  const isDesktop = isElectronDesktop();
  const [desktopRemoteMode, setDesktopRemoteMode] = useState(false);

  const localDesktopBridgeUrl = React.useMemo(() => {
    if (typeof window === 'undefined') return 'ws://localhost:8899/ws/serial';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws/serial`;
  }, []);

  const phaseMeta = MATCH_PHASE_LABELS[telemetry.matchPhase] ?? MATCH_PHASE_LABELS[0];
  const isLowBatt = isConnected && telemetry.busVoltage > 1 && telemetry.busVoltage < FW_CFG.LOW_BATTERY_V;
  const isRunnerActive =
    raceRunner.status === 'waiting_ack' ||
    raceRunner.status === 'tracking' ||
    raceRunner.status === 'dwelling';

  const canConnect =
    !isConnected &&
    (transportMode === 'ws-bridge'
      ? Boolean(selectedBridgePort || bridgeMeta.remoteOpen)
      : isSupported);

  return (
    <div className="space-y-3 text-xs">
      {/* 01 · 双模式连接通道 */}
      <div className="wb-card hud-corners p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="ef-tag">01</span>
            <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
              STM32H7 通信链路
            </span>
          </div>
          <span className={`wb-badge ${isConnected ? 'wb-badge-success' : ''}`}>
            <span
              className={`inline-block w-1.5 h-1.5 rounded-full ${isConnected ? 'hud-pulse-dot' : ''}`}
              style={{ backgroundColor: isConnected ? 'var(--success)' : 'var(--text-muted)' }}
            />
            {isConnected
              ? transportMode === 'ws-bridge'
                ? 'WS 桥接在线'
                : 'USB 在线'
              : '未连接'}
          </span>
        </div>

        {/* 胶囊双通道切换（Electron 桌面端全部走内嵌原生 serialport 驱动，彻底规避无 Web Serial 选口弹窗问题） */}
        {isDesktop ? (
          <div className="wb-segmented grid grid-cols-2 w-full">
            <button
              disabled={isConnected}
              onClick={() => {
                setDesktopRemoteMode(false);
                onTransportModeChange('ws-bridge');
                if (bridgeUrl !== localDesktopBridgeUrl) {
                  onBridgeUrlChange(localDesktopBridgeUrl);
                }
              }}
              className={`wb-seg-btn ${!desktopRemoteMode ? 'active' : ''}`}
              title="直接扫描并连接本机电脑上的 COM 串口（DAPLink 921600 / USB-CDC 115200，支持 2s 断线自愈与扫码直通 H7）"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>本机串口 (COM 直连)</span>
            </button>
            <button
              disabled={isConnected}
              onClick={() => {
                setDesktopRemoteMode(true);
                onTransportModeChange('ws-bridge');
              }}
              className={`wb-seg-btn ${desktopRemoteMode ? 'active' : ''}`}
              title="通过局域网 WebSocket 连接树莓派或其他主机上的物理串口"
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>Pi 远程 WS 桥</span>
            </button>
          </div>
        ) : (
          <div className="wb-segmented grid grid-cols-2 w-full">
            <button
              disabled={isConnected}
              onClick={() => onTransportModeChange('webserial')}
              className={`wb-seg-btn ${transportMode === 'webserial' ? 'active' : ''}`}
              title="本机浏览器通过 Web Serial API 直连 DAPLink 无线串口 1 (921600) 或 USB-CDC (115200)"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>本机串口 (Web Serial)</span>
            </button>
            <button
              disabled={isConnected}
              onClick={() => onTransportModeChange('ws-bridge')}
              className={`wb-seg-btn ${transportMode === 'ws-bridge' ? 'active' : ''}`}
              title="通过 WebSocket 连接本机或树莓派串口桥（支持 COM 下拉、2s 重连与扫码直通）"
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>本地/Pi 串口桥</span>
            </button>
          </div>
        )}

        {/* 快捷端口预设（无线 DAPLink 串口 1 / USB-CDC / Pi 桥接一键切换） */}
        <div className="grid grid-cols-3 gap-1">
          <button
            disabled={isConnected}
            onClick={() => {
              if (isDesktop) {
                setDesktopRemoteMode(false);
                onTransportModeChange('ws-bridge');
                if (bridgeUrl !== localDesktopBridgeUrl) onBridgeUrlChange(localDesktopBridgeUrl);
              }
              onConfigChange((p) => ({ ...p, baudRate: 921600 }));
            }}
            className={`wb-btn !py-1 !px-1.5 text-[10px] ${
              (!isDesktop || !desktopRemoteMode) && serialConfig.baudRate === 921600 ? 'wb-btn-active' : ''
            }`}
            title="无线 DAPLink 接板子 USART1：921600 波特率直连下发路线、固化 Flash 与读黑匣子"
          >
            DAPLink 921600
          </button>
          <button
            disabled={isConnected}
            onClick={() => {
              if (isDesktop) {
                setDesktopRemoteMode(false);
                onTransportModeChange('ws-bridge');
                if (bridgeUrl !== localDesktopBridgeUrl) onBridgeUrlChange(localDesktopBridgeUrl);
              }
              onConfigChange((p) => ({ ...p, baudRate: 115200 }));
            }}
            className={`wb-btn !py-1 !px-1.5 text-[10px] ${
              (!isDesktop || !desktopRemoteMode) && serialConfig.baudRate === 115200 ? 'wb-btn-active' : ''
            }`}
            title="STM32 USB-CDC 虚拟串口直连 (115200)"
          >
            USB-CDC 115200
          </button>
          <button
            disabled={isConnected}
            onClick={() => {
              if (isDesktop) setDesktopRemoteMode(true);
              onTransportModeChange('ws-bridge');
              onConfigChange((p) => ({ ...p, baudRate: 115200 }));
            }}
            className={`wb-btn !py-1 !px-1.5 text-[10px] ${
              (isDesktop ? desktopRemoteMode : transportMode === 'ws-bridge') ? 'wb-btn-active' : ''
            }`}
            title="树莓派本地或局域网 WebSocket 串口桥"
          >
            Pi WS 桥接
          </button>
        </div>

        {transportMode === 'webserial' && !isSupported && (
          <div
            className="text-[11px] p-2 rounded-lg border"
            style={{
              backgroundColor: 'var(--warning-soft)',
              borderColor: 'var(--warning)',
              color: 'var(--warning)',
            }}
          >
            当前上下文不支持 Web Serial（如局域网 HTTP 或桌面端），请使用「串口桥」直接从下方下拉列表选口连接。
          </div>
        )}

        {transportMode === 'ws-bridge' && (
          <div className="space-y-2 pt-0.5">
            {(!isDesktop || desktopRemoteMode) && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="wb-label !mb-0">桥接地址 (WebSocket)</label>
                  {bridgeMeta.clients > 0 && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono-num" style={{ color: 'var(--cyan)' }}>
                      <Users className="w-3 h-3" />
                      {bridgeMeta.clients} 端在线
                    </span>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={bridgeUrl}
                    disabled={isConnected}
                    onChange={(e) => onBridgeUrlChange(e.target.value)}
                    placeholder="ws://192.168.1.100:8899/ws/serial"
                    className="wb-input font-mono-num text-[11px]"
                  />
                  <button
                    onClick={onRefreshBridgePorts}
                    disabled={bridgeLoading}
                    className="wb-btn shrink-0 px-2"
                    title="扫描远程主机串口"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${bridgeLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="wb-label !mb-0">
                  {isDesktop && !desktopRemoteMode ? '本机串口设备 (COM)' : '远程串口设备'}
                </label>
                <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                  驱动: {bridgeMeta.driver}
                </span>
              </div>
              <div className="flex gap-1.5">
                <select
                  value={selectedBridgePort}
                  disabled={isConnected}
                  onChange={(e) => onSelectBridgePort(e.target.value)}
                  className="wb-input font-mono-num text-[11px] flex-1 min-w-0"
                >
                  {bridgeMeta.remoteOpen && bridgeMeta.remotePort && (
                    <option value={bridgeMeta.remotePort}>
                      ★ {bridgeMeta.remotePort} (运行中 · 点击直接接入围观)
                    </option>
                  )}
                  {bridgePorts.length === 0 ? (
                    <option value="">未检测到串口（点击右侧刷新）</option>
                  ) : (
                    bridgePorts.map((p) => (
                      <option key={p.path} value={p.path}>
                        {p.path} {p.manufacturer || p.friendlyName ? `· ${p.manufacturer || p.friendlyName}` : ''}
                      </option>
                    ))
                  )}
                </select>
                {isDesktop && !desktopRemoteMode && (
                  <button
                    type="button"
                    onClick={onRefreshBridgePorts}
                    disabled={bridgeLoading}
                    className="wb-btn shrink-0 px-2"
                    title="刷新本机 COM 串口列表"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${bridgeLoading ? 'animate-spin' : ''}`} />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="wb-label">波特率</label>
            <select
              value={serialConfig.baudRate}
              disabled={isConnected}
              onChange={(e) => onConfigChange((p) => ({ ...p, baudRate: Number(e.target.value) }))}
              className="wb-input font-mono-num"
            >
              {[115200, 921600, 57600, 38400, 9600].map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="wb-label">帧格式</label>
            <select
              value={serialConfig.parity}
              disabled={isConnected}
              onChange={(e) =>
                onConfigChange((p) => ({ ...p, parity: e.target.value as 'none' | 'even' | 'odd' }))
              }
              className="wb-input"
            >
              <option value="none">8N1 (默认)</option>
              <option value="even">8E1</option>
              <option value="odd">8O1</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button onClick={onConnect} disabled={!canConnect} className="wb-btn wb-btn-primary">
            <Plug className="w-3.5 h-3.5" />
            <span>{bridgeMeta.remoteOpen && transportMode === 'ws-bridge' ? '接入' : '连接'}</span>
          </button>
          <button
            onClick={() => onDisconnect(true)}
            disabled={!isConnected}
            className="wb-btn"
            title={transportMode === 'ws-bridge' ? '断开并关闭远程物理串口' : '断开串口'}
          >
            <Unplug className="w-3.5 h-3.5" />
            <span>断开</span>
          </button>
          <button onClick={onEmergencyStop} className="wb-btn wb-btn-danger">
            <OctagonAlert className="w-3.5 h-3.5" />
            <span>急停</span>
          </button>
        </div>

        {isConnected && transportMode === 'ws-bridge' && (
          <button
            onClick={() => onDisconnect(false)}
            className="wb-btn w-full text-[11px]"
            title="仅关闭本浏览器连接，树莓派/主机串口继续保持打开"
          >
            仅退出围观（保持远程主机串口运行）
          </button>
        )}

        {/* H7 物理断线 2s 自动重连态 + 开机自连开关 */}
        {transportMode === 'ws-bridge' && (
          <div className="flex items-center justify-between gap-2 pt-1 text-[10px]">
            {bridgeMeta.reconnecting ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="wb-badge wb-badge-warning text-[10px]">
                  重连中 (2s): {bridgeMeta.targetPort || selectedBridgePort}
                </span>
                {onStopMcuReconnect && (
                  <button
                    type="button"
                    onClick={onStopMcuReconnect}
                    className="underline hover:opacity-80"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    停止
                  </button>
                )}
              </div>
            ) : (
              <span style={{ color: 'var(--text-muted)' }}>
                {isConnected ? '断线后自动 2s 无感重连' : '连接后自动启用 2s 断线重连'}
              </span>
            )}
            {onMcuAutoConnectOnBootChange && (
              <label
                className="inline-flex items-center gap-1 cursor-pointer shrink-0"
                style={{ color: 'var(--text-secondary)' }}
                title="勾选后下次启动工作台自动连接当前 H7 串口（树莓派推荐由 systemd --mcu-port 指定）"
              >
                <input
                  type="checkbox"
                  checked={mcuAutoConnectOnBoot}
                  onChange={(e) => onMcuAutoConnectOnBootChange(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>下次自连</span>
              </label>
            )}
          </div>
        )}
      </div>

      {/* 01.5 · 二维码扫码模块独立第二串口（纯 ASCII 直出，默认 9600 波特率） */}
      {qrStatus && onQrSelectPort && onQrBaudChange && onQrOpenPort && onQrClosePort && (
        <div className="wb-card p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="ef-tag">QR</span>
              <QrCode className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-text)' }} />
              <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                二维码模块串口 (ASCII)
              </span>
            </div>
            <span
              className={`wb-badge text-[10px] shrink-0 ${
                qrStatus.open ? 'wb-badge-success' : qrStatus.reconnecting ? 'wb-badge-warning' : ''
              }`}
            >
              {qrStatus.open
                ? `${qrStatus.port} · ${qrStatus.baudRate}`
                : qrStatus.reconnecting
                  ? `重连中 (${qrStatus.targetPort || 'QR'})`
                  : '未连接'}
            </span>
          </div>

          <div className="grid grid-cols-12 gap-1.5 items-center">
            <select
              value={qrSelectedPort}
              disabled={qrStatus.open || qrBusy}
              onChange={(e) => onQrSelectPort(e.target.value)}
              className="col-span-7 px-2 py-1 rounded-lg border text-[11px] font-mono-num"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              title="选择独立二维码扫码模块串口（与 H7 串口互不冲突）"
            >
              <option value="">{bridgePorts.length > 0 ? '选择扫码串口…' : '点右侧刷新串口'}</option>
              {bridgePorts.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.path}{p.friendlyName ? ` · ${p.friendlyName}` : ''}
                </option>
              ))}
            </select>

            <select
              value={qrBaudRate}
              disabled={qrStatus.open || qrBusy}
              onChange={(e) => onQrBaudChange(Number(e.target.value))}
              className="col-span-3 px-1.5 py-1 rounded-lg border text-[11px] font-mono-num"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              title="二维码模块默认波特率 9600"
            >
              {[9600, 19200, 38400, 57600, 115200].map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>

            <button
              type="button"
              onClick={onRefreshBridgePorts}
              disabled={bridgeLoading}
              className="col-span-2 wb-btn !py-1 !px-1 justify-center"
              title="刷新本机/树莓派串口列表"
            >
              <RefreshCw className={`w-3 h-3 ${bridgeLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {qrStatus.open ? (
              <button
                type="button"
                disabled={qrBusy}
                onClick={onQrClosePort}
                className="wb-btn text-[11px] !py-1 !px-2.5"
              >
                <Unplug className="w-3 h-3" />
                <span>断开扫码口</span>
              </button>
            ) : qrStatus.reconnecting && onQrStopReconnect ? (
              <button
                type="button"
                onClick={onQrStopReconnect}
                className="wb-btn text-[11px] !py-1 !px-2.5"
                style={{ color: 'var(--warning)' }}
              >
                <Square className="w-3 h-3" />
                <span>停止重连</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={qrBusy || !qrSelectedPort}
                onClick={onQrOpenPort}
                className="wb-btn wb-btn-primary text-[11px] !py-1 !px-2.5"
              >
                <Plug className="w-3 h-3" />
                <span>连接扫码模块</span>
              </button>
            )}

            {/* 后端直通 H7 vs 仅调试拦截切换（Pi 模式自动强制切回直通） */}
            {onQrForwardModeChange && (
              <div className="wb-segmented" title="现场直通：服务端自动发 TASK_CODE 给 H7（400ms×3 重发等 ACK + 迟连补发）；调试拦截：仅上位机展示不发 H7">
                <button
                  type="button"
                  onClick={() => onQrForwardModeChange('live')}
                  className={`wb-seg-btn !py-0.5 !px-2 text-[10px] ${qrStatus.forwardMode === 'live' ? 'active' : ''}`}
                >
                  现场直通 H7
                </button>
                <button
                  type="button"
                  onClick={() => onQrForwardModeChange('debug_intercept')}
                  className={`wb-seg-btn !py-0.5 !px-2 text-[10px] ${qrStatus.forwardMode === 'debug_intercept' ? 'active' : ''}`}
                >
                  调试拦截
                </button>
              </div>
            )}
          </div>

          {onQrAutoConnectOnBootChange && (
            <div className="flex items-center justify-between text-[10px]">
              <span style={{ color: 'var(--text-muted)' }}>
                {qrStatus.open ? '已启用 2s 物理断线自愈' : '连接后自动启用 2s 断线重连'}
              </span>
              <label
                className="inline-flex items-center gap-1 cursor-pointer shrink-0"
                style={{ color: 'var(--text-secondary)' }}
                title="勾选后下次启动工作台自动连接当前二维码模块串口"
              >
                <input
                  type="checkbox"
                  checked={qrAutoConnectOnBoot}
                  onChange={(e) => onQrAutoConnectOnBootChange(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>下次自连</span>
              </label>
            </div>
          )}

          {qrStatus.forwardMode === 'debug_intercept' && (
            <div
              className="px-2 py-1 rounded-lg border text-[10px]"
              style={{ backgroundColor: 'var(--warning-soft)', borderColor: 'var(--warning)', color: 'var(--warning)' }}
            >
              当前处于【仅调试拦截】态：扫码结果仅展示在上位机，不会下发给 H7（切入 Pi 端侧将自动恢复直通）。
            </div>
          )}

          {qrStatus.lastScan && (
            <div
              className="pt-1.5 border-t flex items-center justify-between gap-1.5 font-mono-num text-[10px]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <strong
                  className="truncate"
                  style={{ color: qrStatus.lastScan.valid2027 ? 'var(--accent-text)' : 'var(--text-secondary)' }}
                  title={`最近扫码: ${qrStatus.lastScan.raw}`}
                >
                  {qrStatus.lastScan.code}
                </strong>
                <span
                  className={`wb-badge !py-0 !px-1.5 text-[9px] font-sans shrink-0 ${
                    qrStatus.h7Delivery.state === 'acked'
                      ? 'wb-badge-success'
                      : qrStatus.h7Delivery.state === 'timeout' || qrStatus.h7Delivery.state === 'intercepted'
                        ? 'wb-badge-warning'
                        : qrStatus.h7Delivery.state === 'sending'
                          ? 'wb-badge-cyan'
                          : ''
                  }`}
                  title={qrStatus.h7Delivery.lastError || `H7投递状态: ${qrStatus.h7Delivery.state}`}
                >
                  {qrStatus.h7Delivery.state === 'acked'
                    ? 'H7✓'
                    : qrStatus.h7Delivery.state === 'sending'
                      ? `发${qrStatus.h7Delivery.attempts}/${qrStatus.h7Delivery.maxAttempts}`
                      : qrStatus.h7Delivery.state === 'waiting_h7'
                        ? '待H7'
                        : qrStatus.h7Delivery.state === 'timeout'
                          ? '无ACK'
                          : qrStatus.h7Delivery.state === 'intercepted'
                            ? '拦截'
                            : '未校验'}
                </span>
              </div>
              {onQrResendToH7 && (
                <button
                  type="button"
                  onClick={onQrResendToH7}
                  className="p-1 rounded-md hover:bg-[var(--bg-hover)] shrink-0"
                  style={{ color: 'var(--text-secondary)' }}
                  title="立即向 STM32H7 重发当前任务码"
                >
                  <Send className="w-3 h-3" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* 02 · 10Hz TELEMETRY 遥测面板 */}
      <div className="wb-card p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="ef-tag">02</span>
            <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
              实时遥测 (10Hz)
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="wb-badge text-[10px]" style={{ color: phaseMeta.color }}>
              <Activity className="w-3 h-3" />
              {phaseMeta.label}
            </span>
            <button onClick={onClearTrail} className="wb-btn text-[10px] py-0.5 px-2" title="清除实车轨迹尾迹">
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 font-mono-num">
          <div
            className="p-2.5 rounded-xl border"
            style={{
              backgroundColor: isLowBatt ? 'var(--danger-soft)' : 'var(--bg-surface)',
              borderColor: isLowBatt ? 'var(--danger)' : 'var(--border-subtle)',
            }}
          >
            <div className="text-[10px] font-sans flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
              <Zap className="w-3 h-3" />
              总线电压 {isLowBatt ? '(欠压!)' : ''}
            </div>
            <div className="text-sm font-bold mt-0.5" style={{ color: isLowBatt ? 'var(--danger)' : 'var(--text-primary)' }}>
              {telemetry.busVoltage > 0 ? `${telemetry.busVoltage.toFixed(2)} V` : '-- V'}
            </div>
          </div>

          <div
            className="p-2.5 rounded-xl border"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="text-[10px] font-sans flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
              <Compass className="w-3 h-3" />
              融合航向 Yaw
            </div>
            <div className="text-sm font-bold mt-0.5" style={{ color: 'var(--cyan)' }}>
              {telemetry.hasPose ? `${telemetry.yawDeg >= 0 ? '+' : ''}${telemetry.yawDeg.toFixed(1)}°` : '-- °'}
            </div>
          </div>

          <div
            className="p-2.5 rounded-xl border col-span-2 flex items-center justify-between"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div>
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                里程计世界位姿 (m)
              </div>
              <div className="text-xs font-bold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                {telemetry.hasPose
                  ? `X ${telemetry.odomX.toFixed(3)} · Y ${telemetry.odomY.toFixed(3)}`
                  : '等待 TELEMETRY 上报…'}
              </div>
            </div>
            <div className="text-right text-[10px]" style={{ color: 'var(--text-muted)' }}>
              <div>夹取 <span style={{ color: 'var(--text-primary)' }}>{telemetry.picked}</span></div>
              <div>放置 <span style={{ color: 'var(--text-primary)' }}>{telemetry.placed}</span></div>
            </div>
          </div>
        </div>

        {lastAck && (
          <div
            className="px-2.5 py-1.5 rounded-xl text-[11px] font-mono-num flex items-center justify-between"
            style={{
              backgroundColor: lastAck.ok ? 'var(--success-soft)' : 'var(--danger-soft)',
              color: lastAck.ok ? 'var(--success)' : 'var(--danger)',
            }}
          >
            <span>ACK #{lastAck.seq}</span>
            <span>{lastAck.msg || (lastAck.ok ? 'ok' : 'error')}</span>
          </div>
        )}
      </div>

      {/* 03 · 路径下发与整圈状态机 */}
      <div className="wb-card p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="ef-tag">03</span>
            <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
              在线路径下发
            </span>
          </div>
          <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
            ACK+ARRIVED 续发
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={() => onStartSequentialRace(0)}
            disabled={!isConnected || isRunnerActive}
            className="wb-btn wb-btn-primary"
          >
            <Play className="w-3.5 h-3.5" />
            <span>整圈串行 1→{segments.length}</span>
          </button>
          <button
            onClick={() => onSendSingleSegment(segments[selectedSegmentIndex])}
            disabled={!isConnected || !segments[selectedSegmentIndex]}
            className="wb-btn"
          >
            <Send className="w-3.5 h-3.5" />
            <span>发选中段 #{selectedSegmentIndex + 1}</span>
          </button>
        </div>

        {isRunnerActive && (
          <div
            className="p-2.5 rounded-xl border space-y-2"
            style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)' }}
          >
            <div className="text-[11px] font-medium" style={{ color: 'var(--text-primary)' }}>
              {raceRunner.message}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button onClick={onAdvanceNextSegment} className="wb-btn text-[11px]">
                <SkipForward className="w-3.5 h-3.5" />
                <span>手动下一段</span>
              </button>
              <button onClick={onStopSequentialRace} className="wb-btn wb-btn-danger text-[11px]">
                <Square className="w-3.5 h-3.5" />
                <span>中止序列</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5 pt-1">
          <button
            onClick={onSendStart}
            disabled={!isConnected}
            className="wb-btn text-[11px]"
            title={`下发 START {parking:${startParking === 'parking1' ? 1 : 2}, route_idx:${activeGroupIndex}} · 切至「${activeGroupName}」并自动重置里程计与双 IMU`}
          >
            <Radio className="w-3 h-3" />
            <span>START P{startParking === 'parking1' ? 1 : 2}·组{activeGroupIndex}</span>
          </button>
          <button onClick={onSendReqStatus} disabled={!isConnected} className="wb-btn text-[11px]">
            <Crosshair className="w-3 h-3" />
            <span>查位姿</span>
          </button>
          <button onClick={onSendReset} disabled={!isConnected} className="wb-btn text-[11px]">
            <RotateCcw className="w-3 h-3" />
            <span>RESET</span>
          </button>
        </div>

        {/* 赛场 5 秒免编译换图：直接将当前路线组写入 STM32 W25Q64 Flash 掉电保存 */}
        <div
          className="pt-2 mt-1 border-t space-y-1.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="font-semibold inline-flex items-center gap-1.5 min-w-0" style={{ color: 'var(--text-primary)' }}>
              <span className="truncate">W25Q64 掉电固化</span>
              {isFlashDirty ? (
                <span className="wb-badge wb-badge-warning text-[9px] !py-0 !px-1.5 shrink-0">未固化</span>
              ) : (
                <span className="wb-badge wb-badge-success text-[9px] !py-0 !px-1.5 shrink-0">已同步</span>
              )}
            </span>
            <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>长按锁车</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              onClick={onSaveRouteToFlash}
              disabled={!isConnected || flashSyncing || isRunnerActive}
              className="wb-btn wb-btn-primary col-span-2 text-[11px]"
              title="将当前激活路线组（含障碍绕行、原料/二维码随机位与微调）写入 STM32 W25Q64 Flash，掉电保存、上电优先加载"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{flashSyncing ? '正在写入 W25Q64…' : '一键固化到 MCU Flash'}</span>
            </button>
            <button
              onClick={onClearFlashRoute}
              disabled={!isConnected || flashSyncing || isRunnerActive}
              className="wb-btn text-[11px]"
              style={{ color: 'var(--danger)' }}
              title="擦除板端 Flash 路线，恢复内置 .h 默认路线组"
            >
              <Trash2 className="w-3 h-3" />
              <span>清 Flash</span>
            </button>
          </div>
        </div>
      </div>

      {/* 03.5 · MCU 板端黑匣子定量复盘（免 OpenOCD，串口一键拉取 + 完赛自动刷新） */}
      <div className="wb-card p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="ef-tag">BBX</span>
            <Database className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--cyan)' }} />
            <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
              MCU 黑匣子定量表
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={onRequestBlackbox}
              disabled={!isConnected || blackboxLoading}
              className="wb-btn wb-btn-primary !py-1 !px-2 text-[10px]"
              title="通过串口 (REQ_BLACKBOX) 直接读取 STM32 最近一圈 1~16 段定量数据，无需 OpenOCD"
            >
              <RefreshCw className={`w-3 h-3 ${blackboxLoading ? 'animate-spin' : ''}`} />
              <span>{blackboxLoading ? '读取中…' : '读取黑匣子'}</span>
            </button>
            <button
              onClick={onOpenBlackboxCalibration}
              className="wb-btn !py-1 !px-2 text-[10px]"
              title="依据黑匣子残差与尺子实测偏差，一键反推工位微调偏移 (dx/dy mm)"
            >
              <Ruler className="w-3 h-3" />
              <span>反推补偿</span>
            </button>
            {blackbox?.valid && blackbox.segs.length > 0 && (
              <button
                onClick={() => {
                  const header = `### MCU 黑匣子 Lap #${blackbox.lap} · G${blackbox.grp} [${blackbox.grpName}] · ${blackbox.done}/${blackbox.planned}段 · 纯运动 ${(blackbox.runMs / 1000).toFixed(2)}s (总 ${(blackbox.wallMs / 1000).toFixed(2)}s)\n\n| 段 | 路长 | 耗时 | Gate | Align | Pivot | 到位Odom(mm) | 误差(mm) | ΔYaw | CTE | 电压 |\n| :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |\n`;
                  const body = blackbox.segs
                    .map(
                      (s) =>
                        `| ${s.segIdx} | ${(s.pathLenMm / 1000).toFixed(2)}m | ${(s.runMs / 1000).toFixed(2)}s | ${s.gateMs}ms | ${s.alignMs}ms | ${s.pivotMs}ms | (${s.odomXMm},${s.odomYMm}) | (${s.errXMm >= 0 ? '+' : ''}${s.errXMm},${s.errYMm >= 0 ? '+' : ''}${s.errYMm}) | ${s.yawErrDeg >= 0 ? '+' : ''}${s.yawErrDeg.toFixed(1)}° | ${s.maxCteMm}mm | ${(s.battMv / 1000).toFixed(2)}V |`
                    )
                    .join('\n');
                  onCopyBlackboxMarkdown(header + body);
                }}
                className="wb-btn !py-1 !px-1.5 text-[10px]"
                title="复制 Markdown 定量表格到剪贴板"
              >
                <ClipboardCopy className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {blackbox ? (
          blackbox.valid && blackbox.segs.length > 0 ? (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono-num">
                <span className={`wb-badge ${blackbox.finished ? 'wb-badge-success' : 'wb-badge-warning'}`}>
                  Lap #{blackbox.lap} · {blackbox.done}/{blackbox.planned}段
                </span>
                <span className="wb-badge wb-badge-cyan">
                  纯运动 {(blackbox.runMs / 1000).toFixed(2)}s
                </span>
                {blackbox.wallMs > 0 && (
                  <span className="wb-badge">总 {(blackbox.wallMs / 1000).toFixed(1)}s</span>
                )}
                <span className="wb-badge">
                  {blackbox.flash && blackbox.grp === 0 ? '⚡Flash组0' : `G${blackbox.grp}`}
                  {blackbox.locked ? ' · 🔒锁定' : ''}
                </span>
              </div>

              <div className="overflow-x-auto rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
                <table className="w-full text-[10px] font-mono-num border-collapse">
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)' }}>
                      <th className="py-1 px-1 text-center">段</th>
                      <th className="py-1 px-1 text-right">耗时</th>
                      <th className="py-1 px-1 text-right">Gate</th>
                      <th className="py-1 px-1 text-right">Piv</th>
                      <th className="py-1 px-1 text-right">误差mm</th>
                      <th className="py-1 px-1 text-right">ΔYaw</th>
                      <th className="py-1 px-1 text-right">CTE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {blackbox.segs.map((s) => {
                      const errBad = Math.max(Math.abs(s.errXMm), Math.abs(s.errYMm)) > 15;
                      const gateBad = s.gateMs > 0;
                      const cteBad = s.maxCteMm > 60;
                      return (
                        <tr
                          key={s.segIdx}
                          className="border-t hover:bg-[var(--bg-hover)] cursor-pointer"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          onClick={() => onSelectSegment(s.segIdx)}
                          title={`Odom=(${s.odomXMm},${s.odomYMm})mm · Align=${s.alignMs}ms · 电压=${(s.battMv / 1000).toFixed(2)}V · 点击定位此段`}
                        >
                          <td className="py-1 px-1 text-center font-semibold">#{s.segIdx + 1}</td>
                          <td className="py-1 px-1 text-right">{(s.runMs / 1000).toFixed(2)}s</td>
                          <td
                            className="py-1 px-1 text-right"
                            style={{ color: gateBad ? 'var(--warning)' : 'var(--success)' }}
                          >
                            {s.gateMs}
                          </td>
                          <td className="py-1 px-1 text-right" style={{ color: 'var(--text-muted)' }}>
                            {s.pivotMs > 0 ? `${s.pivotMs}` : '-'}
                          </td>
                          <td
                            className="py-1 px-1 text-right"
                            style={{ color: errBad ? 'var(--danger)' : 'var(--text-primary)' }}
                          >
                            {s.errXMm >= 0 ? `+${s.errXMm}` : s.errXMm},{s.errYMm >= 0 ? `+${s.errYMm}` : s.errYMm}
                          </td>
                          <td className="py-1 px-1 text-right">
                            {s.yawErrDeg >= 0 ? `+${s.yawErrDeg.toFixed(1)}` : s.yawErrDeg.toFixed(1)}°
                          </td>
                          <td
                            className="py-1 px-1 text-right"
                            style={{ color: cteBad ? 'var(--warning)' : 'var(--cyan)' }}
                          >
                            {s.maxCteMm}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="text-[11px] py-1" style={{ color: 'var(--text-muted)' }}>
              当前暂无完赛黑匣子记录（激活组 G{blackbox.grp} {blackbox.grpName}）。跑完一圈会自动推送，或随时点「读取黑匣子」。
            </div>
          )
        ) : (
          <div className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            连接无线 DAPLink (921600) 或 USB 后，点「读取黑匣子」即可秒拉板端 1~16 段量化表（耗时/Gate/Pivot/误差/CTE），完赛后也会自动刷新。
          </div>
        )}
      </div>

      {/* 04 · 单点直达与原始帧 */}
      <div className="wb-card p-3 space-y-2">
        <div className="flex items-center gap-1.5">
          <span className="ef-tag">04</span>
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            单点测试 (SET_TARGET)
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 font-mono-num">
          <div>
            <label className="wb-label">X (m)</label>
            <input
              type="number"
              step={0.05}
              value={targetX}
              onChange={(e) => setTargetX(parseFloat(e.target.value) || 0)}
              className="wb-input font-mono-num"
            />
          </div>
          <div>
            <label className="wb-label">Y (m)</label>
            <input
              type="number"
              step={0.05}
              value={targetY}
              onChange={(e) => setTargetY(parseFloat(e.target.value) || 0)}
              className="wb-input font-mono-num"
            />
          </div>
          <div>
            <label className="wb-label">Yaw (°)</label>
            <input
              type="number"
              step={15}
              value={targetYaw}
              onChange={(e) => setTargetYaw(parseFloat(e.target.value) || 0)}
              className="wb-input font-mono-num"
            />
          </div>
        </div>
        <button
          onClick={() => onSendTarget(targetX, targetY, targetYaw)}
          disabled={!isConnected}
          className="wb-btn w-full"
        >
          <Crosshair className="w-3.5 h-3.5" />
          <span>下发米制目标点</span>
        </button>

        {/* 并联 SCARA 视觉偏置快捷调试 (ARM_OFFSET · 对齐 firmware json_protocol_dispatch.c:342) */}
        {onSendArmOffset && (
          <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                并联 SCARA 视觉偏置 (ARM_OFFSET)
              </span>
              <span className="font-mono-num text-[10px]" style={{ color: 'var(--text-muted)' }}>
                mm
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 font-mono-num">
              <div>
                <label className="wb-label">dX (mm)</label>
                <input
                  type="number"
                  step={1}
                  value={armDxMm}
                  onChange={(e) => setArmDxMm(parseFloat(e.target.value) || 0)}
                  className="wb-input font-mono-num"
                />
              </div>
              <div>
                <label className="wb-label">dY (mm)</label>
                <input
                  type="number"
                  step={1}
                  value={armDyMm}
                  onChange={(e) => setArmDyMm(parseFloat(e.target.value) || 0)}
                  className="wb-input font-mono-num"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={!isConnected}
                onClick={() => onSendArmOffset(armDxMm, armDyMm, true)}
                className="wb-btn wb-btn-cyan col-span-2 text-[11px]"
                title="发送有效视觉偏置 (found=true, dx_mm, dy_mm) 解除 H7 T7 阻塞"
              >
                <Send className="w-3 h-3" />
                <span>发偏置</span>
              </button>
              <button
                type="button"
                disabled={!isConnected}
                onClick={() => onSendArmOffset(0, 0, false)}
                className="wb-btn text-[11px]"
                title="发送 found=false 立即唤醒 H7 T7 重试识图"
              >
                未找到
              </button>
            </div>
          </div>
        )}

        <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <label className="wb-label">发送原始 JSON 行</label>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              disabled={!isConnected}
              placeholder='{"ver":"1.0.0","type":"REQ_STATUS","seq":99,"ts":0,"data":{}}'
              className="wb-input font-mono-num text-[11px]"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && rawInput.trim()) {
                  onSendRaw(rawInput.trim());
                  setRawInput('');
                }
              }}
            />
            <button
              onClick={() => {
                if (rawInput.trim()) {
                  onSendRaw(rawInput.trim());
                  setRawInput('');
                }
              }}
              disabled={!isConnected || !rawInput.trim()}
              className="wb-btn shrink-0 px-2.5"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 05 · 实车遥测录包与空间 CTE 误差复盘 */}
      <div className="wb-card hud-corners p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="ef-tag">05</span>
            <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
              实车录包与误差复盘
            </span>
          </div>
          {isRecording ? (
            <span className="wb-badge wb-badge-danger font-mono-num">
              <span className="w-1.5 h-1.5 rounded-full hud-pulse-dot" style={{ backgroundColor: 'var(--danger)' }} />
              REC · {recordingFrameCount}帧
            </span>
          ) : telemetryAnalysis ? (
            <span className="wb-badge wb-badge-cyan font-mono-num">
              {telemetryAnalysis.frameCount}帧 · {telemetryAnalysis.durationS.toFixed(1)}s
            </span>
          ) : (
            <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
              10Hz CTE 量化
            </span>
          )}
        </div>

        {/* 自动录包开关 + 启停与导入导出 */}
        <label
          className="flex items-center justify-between px-2.5 py-1.5 rounded-xl border cursor-pointer text-[11px]"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          <span>进入运行态 (RUNNING) 自动录包</span>
          <input
            type="checkbox"
            checked={autoRecord}
            onChange={(e) => onAutoRecordChange(e.target.checked)}
            className="accent-[var(--accent)]"
          />
        </label>

        <div className="grid grid-cols-2 gap-1.5">
          {isRecording ? (
            <button onClick={onStopRecording} className="wb-btn wb-btn-danger">
              <Square className="w-3.5 h-3.5" />
              <span>停止并生成分析</span>
            </button>
          ) : (
            <button onClick={onStartRecording} disabled={!isConnected} className="wb-btn wb-btn-primary">
              <CircleDot className="w-3.5 h-3.5" />
              <span>手动开始录包</span>
            </button>
          )}
          <button onClick={onImportRecordingClick} className="wb-btn">
            <FolderOpen className="w-3.5 h-3.5" />
            <span>导入录包复盘</span>
          </button>
        </div>

        {telemetryAnalysis && (
          <div className="space-y-2.5 pt-1">
            {/* 4 格核心 KPI */}
            <div className="grid grid-cols-2 gap-1.5 font-mono-num">
              <div
                className="p-2 rounded-xl border"
                style={{
                  backgroundColor:
                    telemetryAnalysis.maxCteMm > 35
                      ? 'var(--danger-soft)'
                      : telemetryAnalysis.maxCteMm >= 15
                        ? 'var(--warning-soft)'
                        : 'var(--success-soft)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                  最大横向 CTE
                </div>
                <div
                  className="text-sm font-bold"
                  style={{
                    color:
                      telemetryAnalysis.maxCteMm > 35
                        ? 'var(--danger)'
                        : telemetryAnalysis.maxCteMm >= 15
                          ? 'var(--warning)'
                          : 'var(--success)',
                  }}
                >
                  {telemetryAnalysis.maxCteMm.toFixed(1)} mm
                </div>
              </div>

              <div
                className="p-2 rounded-xl border"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                  RMS 均方根偏移
                </div>
                <div className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  {telemetryAnalysis.rmsCteMm.toFixed(1)} mm
                </div>
              </div>

              <div
                className="p-2 rounded-xl border"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                  最大 / RMS 航向差
                </div>
                <div className="text-xs font-bold mt-0.5" style={{ color: 'var(--cyan)' }}>
                  {telemetryAnalysis.maxAbsYawErrDeg.toFixed(1)}° / {telemetryAnalysis.rmsYawErrDeg.toFixed(1)}°
                </div>
              </div>

              <div
                className="p-2 rounded-xl border"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                  实测 / 仿真耗时
                </div>
                <div className="text-xs font-bold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                  {telemetryAnalysis.durationS.toFixed(1)}s / {telemetryAnalysis.simTotalTravelTimeS.toFixed(1)}s
                </div>
              </div>
            </div>

            {/* 逐段误差明细表（点击跳转该段） */}
            {telemetryAnalysis.perSegment.length > 0 && (
              <div
                className="rounded-xl border overflow-hidden"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              >
                <div
                  className="grid grid-cols-[44px_1fr_54px_54px] px-2 py-1 text-[10px] font-mono-num border-b"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                >
                  <span>段号</span>
                  <span>Max / RMS</span>
                  <span className="text-right">航向差</span>
                  <span className="text-right">耗时</span>
                </div>
                <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {telemetryAnalysis.perSegment.map((seg) => {
                    const cteColor =
                      seg.maxCteMm > 35 ? 'var(--danger)' : seg.maxCteMm >= 15 ? 'var(--warning)' : 'var(--success)';
                    return (
                      <button
                        key={seg.segIdx}
                        onClick={() => onSelectSegment(seg.segIdx)}
                        className="w-full grid grid-cols-[44px_1fr_54px_54px] px-2 py-1.5 text-[10px] font-mono-num text-left transition-colors hover:bg-[var(--bg-hover)] cursor-pointer"
                        title={`点击定位到段 ${seg.segIdx + 1}: ${seg.segName}（仿真纯动 ${seg.simTravelTimeS.toFixed(1)}s）`}
                      >
                        <span className="font-bold" style={{ color: 'var(--accent)' }}>
                          S{seg.segIdx + 1}
                        </span>
                        <span style={{ color: cteColor }}>
                          {seg.maxCteMm.toFixed(0)} / {seg.rmsCteMm.toFixed(0)}mm
                        </span>
                        <span className="text-right" style={{ color: 'var(--cyan)' }}>
                          {seg.maxAbsYawErrDeg.toFixed(1)}°
                        </span>
                        <span className="text-right" style={{ color: 'var(--text-secondary)' }}>
                          {seg.actualDurationS.toFixed(1)}s
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 导出与清空按钮 */}
            <div className="grid grid-cols-3 gap-1.5">
              <button onClick={onExportRecording} className="wb-btn text-[11px]" title="导出原始 .telemetry.json 录包">
                <Download className="w-3 h-3" />
                <span>录包</span>
              </button>
              <button onClick={onExportAnalysisReport} className="wb-btn text-[11px]" title="导出 Markdown 复盘分析报告">
                <FileText className="w-3 h-3" />
                <span>报告.md</span>
              </button>
              <button onClick={onClearRecording} className="wb-btn text-[11px]" style={{ color: 'var(--danger)' }}>
                <Trash2 className="w-3 h-3" />
                <span>清空</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SerialTelemetryTab;
