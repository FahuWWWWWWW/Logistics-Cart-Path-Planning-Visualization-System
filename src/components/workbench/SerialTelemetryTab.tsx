import React, { useState } from 'react';
import {
  Activity,
  CircleDot,
  Compass,
  Crosshair,
  Download,
  FileText,
  FolderOpen,
  OctagonAlert,
  Play,
  Plug,
  Radio,
  RefreshCw,
  RotateCcw,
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
  BridgeMeta,
  BridgePortInfo,
  MATCH_PHASE_LABELS,
  ParkingId,
  RouteSegmentConfig,
  SerialConfig,
  SerialTransportMode,
  TelemetryState,
} from '../../types';
import { FW_CFG } from '../../core/constants';
import { TelemetryAnalysisReport } from '../../core/telemetryAnalysis';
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
  onSendRaw: (line: string) => void;
  onClearTrail: () => void;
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
  onSendRaw,
  onClearTrail,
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
  const [rawInput, setRawInput] = useState('');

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

        {/* 胶囊双通道切换 */}
        <div className="wb-segmented grid grid-cols-2 w-full">
          <button
            disabled={isConnected}
            onClick={() => onTransportModeChange('webserial')}
            className={`wb-seg-btn ${transportMode === 'webserial' ? 'active' : ''}`}
            title="本机浏览器通过 Web Serial API 直连 USB-CDC"
          >
            <Usb className="w-3.5 h-3.5" />
            <span>本机 USB</span>
          </button>
          <button
            disabled={isConnected}
            onClick={() => onTransportModeChange('ws-bridge')}
            className={`wb-seg-btn ${transportMode === 'ws-bridge' ? 'active' : ''}`}
            title="通过 WebSocket 连接树莓派或局域网主机上的物理串口"
          >
            <Wifi className="w-3.5 h-3.5" />
            <span>远程 WS 桥</span>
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
            当前上下文不支持 Web Serial（如局域网 HTTP 打开），已推荐切换至「远程 WS 桥」直连主机/树莓派串口。
          </div>
        )}

        {transportMode === 'ws-bridge' && (
          <div className="space-y-2 pt-0.5">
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

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="wb-label !mb-0">远程串口设备</label>
                <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                  驱动: {bridgeMeta.driver}
                </span>
              </div>
              <select
                value={selectedBridgePort}
                disabled={isConnected}
                onChange={(e) => onSelectBridgePort(e.target.value)}
                className="wb-input font-mono-num text-[11px]"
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
      </div>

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
