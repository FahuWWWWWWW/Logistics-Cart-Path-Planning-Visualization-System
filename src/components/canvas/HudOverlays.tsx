import React, { useState, useEffect } from 'react';
import {
  Activity,
  Compass,
  Minimize2,
  OctagonAlert,
  Plug,
  QrCode,
  Radio,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Usb,
  Video,
  Wifi,
  Zap,
} from 'lucide-react';
import { MATCH_PHASE_LABELS, SerialTransportMode, TelemetryState } from '../../types';
import { FW_CFG } from '../../core/constants';
import { getVisionStreamUrl } from '../../core/visionClient';
import { PlaybackPose } from '../../hooks/usePlayback';
import { COLOR_CODE, COLOR_MAP, ParsedTaskCode } from '../../utils/taskCode';
import { RaceStats } from '../../hooks/useRaceStats';

interface AttitudeCompassHudProps {
  playbackPose: PlaybackPose | null;
  telemetry: TelemetryState;
  isSerialConnected: boolean;
  monitorMode?: boolean;
}

/** 右下角悬浮迷你航空姿态罗盘 + 动力学状态 HUD */
export const AttitudeCompassHud: React.FC<AttitudeCompassHudProps> = ({
  playbackPose,
  telemetry,
  isSerialConnected,
  monitorMode = false,
}) => {
  const hasRealPose = isSerialConnected && telemetry.hasPose;

  // 监控模式下严格仅显示 MCU 真实遥测；普通规划模式下离线才展示仿真位姿
  const yawDeg = hasRealPose
    ? telemetry.yawDeg
    : monitorMode
      ? null
      : (playbackPose?.yawDeg ?? -90);
  const vel = hasRealPose || monitorMode ? null : (playbackPose?.vRef ?? 0);
  const omega = hasRealPose || monitorMode ? null : (playbackPose?.omegaRad ?? 0);
  const needleRotDeg = yawDeg !== null ? 90 - yawDeg : 0;

  let modeLabel = monitorMode ? 'WAIT 等待MCU数据' : 'SIM 待命';
  let modeStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-subtle)',
    color: 'var(--text-secondary)',
  };

  if (hasRealPose) {
    modeLabel = 'LIVE MCU 遥测';
    modeStyle = { backgroundColor: 'var(--success-soft)', color: 'var(--success)' };
  } else if (monitorMode) {
    modeLabel = isSerialConnected ? 'WAIT 等待位姿帧' : 'OFFLINE MCU未连';
    modeStyle = { backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' };
  } else if (playbackPose?.isPivoting) {
    modeLabel = 'SIM 原地转身';
    modeStyle = { backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' };
  } else if (playbackPose?.isMovingRotate) {
    modeLabel = 'SIM 边走边转';
    modeStyle = { backgroundColor: 'var(--cyan-soft)', color: 'var(--cyan)' };
  } else if (playbackPose?.isDwelling) {
    modeLabel = `SIM 作业 ${playbackPose.dwellRemainingS.toFixed(1)}s`;
    modeStyle = { backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' };
  } else if (playbackPose && playbackPose.vRef > 0.01) {
    modeLabel = 'SIM 锁角直行';
    modeStyle = { backgroundColor: 'var(--success-soft)', color: 'var(--success)' };
  }

  return (
    <div
      className="hud-dock hud-corners pointer-events-auto absolute right-3 bottom-3 z-20 rounded-2xl px-3 py-2.5 flex items-center gap-3 select-none"
      title={hasRealPose ? '当前显示 STM32H7 MCU 真实 10Hz 融合姿态' : monitorMode ? '等待 STM32H7 通过 USB 上报 TELEMETRY' : '当前显示物理仿真器位姿与动力学'}
    >
      <svg width="62" height="62" viewBox="0 0 64 64" className="shrink-0">
        <circle cx="32" cy="32" r="28" fill="none" stroke="var(--border-strong)" strokeWidth="1.2" />
        <circle
          cx="32"
          cy="32"
          r="21"
          fill="none"
          stroke="var(--border-subtle)"
          strokeDasharray="2 3"
          strokeWidth="1"
        />
        <line x1="32" y1="3" x2="32" y2="7" stroke="var(--accent)" strokeWidth="1.5" />
        <line x1="32" y1="57" x2="32" y2="61" stroke="var(--text-muted)" strokeWidth="1" />
        <line x1="3" y1="32" x2="7" y2="32" stroke="var(--text-muted)" strokeWidth="1" />
        <line x1="57" y1="32" x2="61" y2="32" stroke="var(--text-muted)" strokeWidth="1" />
        <text x="32" y="15" textAnchor="middle" fontSize="8" fill="var(--text-muted)" className="font-mono-num">
          +Y
        </text>
        <text x="52" y="34.5" textAnchor="middle" fontSize="8" fill="var(--text-muted)" className="font-mono-num">
          +X
        </text>
        {yawDeg !== null ? (
          <g transform={`rotate(${needleRotDeg} 32 32)`}>
            <polygon
              points="32,11 36.5,35 32,30.5 27.5,35"
              fill={
                hasRealPose
                  ? 'var(--success)'
                  : playbackPose?.isPivoting
                    ? 'var(--warning)'
                    : 'var(--accent)'
              }
            />
            <circle cx="32" cy="32" r="2.6" fill="var(--text-primary)" />
          </g>
        ) : (
          <circle cx="32" cy="32" r="3" fill="var(--text-muted)" />
        )}
      </svg>

      <div className="font-mono-num text-[11px] space-y-1 min-w-[116px]">
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: 'var(--text-muted)' }}>YAW</span>
          <span className="font-bold" style={{ color: yawDeg !== null ? 'var(--text-primary)' : 'var(--text-muted)' }}>
            {yawDeg !== null ? `${yawDeg >= 0 ? '+' : ''}${yawDeg.toFixed(1)}°` : '--.-°'}
          </span>
        </div>
        {monitorMode || hasRealPose ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--text-muted)' }}>ODOM X</span>
              <span className="font-semibold" style={{ color: hasRealPose ? 'var(--cyan)' : 'var(--text-muted)' }}>
                {hasRealPose ? `${telemetry.odomX.toFixed(3)}m` : '--.---'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--text-muted)' }}>ODOM Y</span>
              <span className="font-semibold" style={{ color: hasRealPose ? 'var(--cyan)' : 'var(--text-muted)' }}>
                {hasRealPose ? `${telemetry.odomY.toFixed(3)}m` : '--.---'}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--text-muted)' }}>VEL</span>
              <span className="font-semibold" style={{ color: 'var(--cyan)' }}>
                {(vel ?? 0).toFixed(2)} m/s
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--text-muted)' }}>OMG</span>
              <span
                className="font-semibold"
                style={{ color: Math.abs(omega ?? 0) > 0.05 ? 'var(--warning)' : 'var(--text-secondary)' }}
              >
                {(omega ?? 0) >= 0 ? '+' : ''}
                {(omega ?? 0).toFixed(2)} r/s
              </span>
            </div>
          </>
        )}
        <div
          className="mt-1 px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold text-center truncate"
          style={modeStyle}
        >
          {modeLabel}
        </div>
      </div>
    </div>
  );
};

interface MonitorSidePanelProps {
  telemetry: TelemetryState;
  isSerialConnected: boolean;
  transportMode: SerialTransportMode;
  taskCode: string;
  taskInfo: ParsedTaskCode | null;
  stats: RaceStats;
  minClearanceMm: number;
  unsafeSegmentCount: number;
  totalTravelTimeS: number;
  showVisionPip?: boolean;
  onToggleVisionPip?: () => void;
  onOpenSerialConnect: () => void;
  onExitMonitor: () => void;
  onEmergencyStop: () => void;
}

/**
 * 赛场监控 HUD 侧边仪表板（纯 MCU USB/串口真实数据驱动，零模拟假数据）
 * 数据源：STM32H7 10Hz TELEMETRY + TASK_CODE/QR_RESULT + GRABBED/PLACED
 */
export const MonitorSidePanel: React.FC<MonitorSidePanelProps> = ({
  telemetry,
  isSerialConnected,
  transportMode,
  taskCode,
  taskInfo,
  stats,
  minClearanceMm,
  unsafeSegmentCount,
  totalTravelTimeS,
  showVisionPip = false,
  onToggleVisionPip,
  onOpenSerialConnect,
  onExitMonitor,
  onEmergencyStop,
}) => {
  const phaseMeta = MATCH_PHASE_LABELS[telemetry.matchPhase] ?? MATCH_PHASE_LABELS[0];
  const hasRealVoltage = isSerialConnected && telemetry.busVoltage > 0.5;
  const isLowBatt = hasRealVoltage && telemetry.busVoltage < FW_CFG.LOW_BATTERY_V;
  const hasRealPose = isSerialConnected && telemetry.hasPose;

  // 抓取/放置优先取 MCU 真实遥测与事件记录中的真实计数
  const realGrabCount = Math.max(stats.grabCount, isSerialConnected ? telemetry.picked : 0);
  const realPlaceCount = Math.max(stats.placeCount, isSerialConnected ? telemetry.placed : 0);

  const renderBatchRow = (title: string, tag: string, colorIds: number[], positions: number[]) => (
    <div
      className="p-2.5 rounded-xl border space-y-2"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          {title}
        </span>
        <span className="ef-tag">{tag}</span>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {colorIds.map((cid, idx) => {
          const key = String(cid);
          const colorHex = COLOR_CODE[key] ?? '#64748b';
          const colorName = COLOR_MAP[key] ?? `色${cid}`;
          const ringPos = positions[idx] ?? idx + 1;
          return (
            <div
              key={idx}
              className="p-2 rounded-xl border flex flex-col items-center gap-1"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <span
                className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold font-mono-num shadow-sm border border-white/25"
                style={{
                  backgroundColor: colorHex,
                  color: key === '2' ? '#0b0e14' : '#ffffff',
                }}
              >
                {cid}
              </span>
              <span className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {colorName}
              </span>
              <span className="text-[10px] font-mono-num" style={{ color: 'var(--cyan)' }}>
                → 环 {ringPos}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <aside
      className="w-[370px] xl:w-[400px] shrink-0 border-l flex flex-col overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* 顶部控制栏 */}
      <div
        className="px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-panel)' }}
      >
        <div className="flex items-center gap-2">
          <span className="ef-tag">MCU</span>
          <span className="text-sm font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            赛场实车监控 HUD
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {onToggleVisionPip && (
            <button
              onClick={onToggleVisionPip}
              className={`wb-btn text-xs !px-2.5 ${showVisionPip ? 'wb-btn-active' : ''}`}
              title="开启/关闭赛场监控视觉画中画"
            >
              <Video className="w-3.5 h-3.5" />
              <span>视觉</span>
            </button>
          )}
          <button onClick={onExitMonitor} className="wb-btn text-xs !px-2.5" title="退出比赛监控模式 (F)">
            <Minimize2 className="w-3.5 h-3.5" />
            <span>退出</span>
          </button>
          <button onClick={onEmergencyStop} className="wb-btn wb-btn-danger text-xs !px-3 font-mono-num">
            <OctagonAlert className="w-3.5 h-3.5" />
            <span>E-STOP</span>
          </button>
        </div>
      </div>

      {/* 主监控数据区（全部来自 MCU USB/串口实时帧） */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3">
        {/* 未连接 MCU 时的直达提示条 */}
        {!isSerialConnected && (
          <div
            className="p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs"
            style={{
              backgroundColor: 'var(--warning-soft)',
              borderColor: 'var(--warning)',
              color: 'var(--warning)',
            }}
          >
            <span className="font-medium">尚未连接 STM32H7，当前等待 USB 真实数据</span>
            <button onClick={onOpenSerialConnect} className="wb-btn wb-btn-primary text-[11px] !py-1 !px-2.5 shrink-0">
              <Plug className="w-3 h-3" />
              <span>去连接</span>
            </button>
          </div>
        )}

        {/* 01 · 当前任务码（仅消费 MCU TASK_CODE / QR_RESULT 上报） */}
        <div className="wb-card hud-corners p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="ef-tag">01</span>
              <QrCode className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                当前任务码 (MCU 上报)
              </span>
            </div>
            <span className={`wb-badge text-[10px] ${taskInfo?.valid ? 'wb-badge-success' : ''}`}>
              {taskInfo?.valid ? '已同步' : taskCode ? '待校验' : '等待扫码'}
            </span>
          </div>

          <div
            className="px-3 py-2.5 rounded-xl border text-center"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: taskInfo?.valid ? 'var(--accent-border)' : 'var(--border-subtle)',
            }}
          >
            <div
              className="font-mono-num text-xl font-bold tracking-[0.14em]"
              style={{ color: taskInfo?.valid ? 'var(--accent)' : 'var(--text-muted)' }}
            >
              {taskCode || '--- + --- + --- + ---'}
            </div>
          </div>

          {taskInfo?.valid ? (
            <div className="space-y-2">
              {renderBatchRow('第一批物料 · 抓→粗加工→暂存', 'BATCH 1', taskInfo.batch1.colorIds, taskInfo.batch1.positions)}
              {renderBatchRow('第二批物料 · 抓→粗加工→码垛', 'BATCH 2', taskInfo.batch2.colorIds, taskInfo.batch2.positions)}
            </div>
          ) : taskCode && taskInfo?.error ? (
            <div
              className="text-[11px] text-center py-2.5 px-2 rounded-xl border"
              style={{
                backgroundColor: 'var(--danger-soft)',
                borderColor: 'var(--danger)',
                color: 'var(--danger)',
              }}
            >
              {taskInfo.error}
            </div>
          ) : (
            <div
              className="text-[11px] text-center py-3 rounded-xl border border-dashed"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
            >
              等待 STM32H7 通过 USB 上报 2027 四组任务码 (<span className="font-mono-num">TASK_CODE / QR_RESULT</span>)
            </div>
          )}
        </div>

        {/* 02 · MCU 10Hz 真实遥测与计分 */}
        <div className="wb-card p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="ef-tag">02</span>
              <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                MCU 实时遥测与计分
              </span>
            </div>
            <span className={`wb-badge text-[10px] ${isSerialConnected ? 'wb-badge-success' : ''}`}>
              {isSerialConnected ? (
                transportMode === 'ws-bridge' ? <Wifi className="w-3 h-3" /> : <Usb className="w-3 h-3" />
              ) : (
                <Radio className="w-3 h-3" />
              )}
              {isSerialConnected ? phaseMeta.label : 'MCU 离线'}
            </span>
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
              <div
                className="text-xl font-bold mt-0.5"
                style={{
                  color: isLowBatt
                    ? 'var(--danger)'
                    : hasRealVoltage
                      ? 'var(--text-primary)'
                      : 'var(--text-muted)',
                }}
              >
                {hasRealVoltage ? `${telemetry.busVoltage.toFixed(2)}V` : '--.-- V'}
              </div>
            </div>

            <div
              className="p-2.5 rounded-xl border"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="text-[10px] font-sans flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                <Trophy className="w-3 h-3" />
                当前总分
              </div>
              <div className="text-xl font-bold mt-0.5" style={{ color: stats.total > 0 ? 'var(--accent)' : 'var(--text-muted)' }}>
                {isSerialConnected || stats.total > 0 ? stats.total : '--'}{' '}
                <span className="text-[10px] font-normal" style={{ color: 'var(--text-muted)' }}>
                  PTS
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-center font-mono-num text-[11px]">
            <div className="p-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>已抓取</div>
              <div className="font-bold text-sm" style={{ color: isSerialConnected ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                {isSerialConnected || realGrabCount > 0 ? realGrabCount : '--'}
              </div>
            </div>
            <div className="p-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>已放置</div>
              <div className="font-bold text-sm" style={{ color: isSerialConnected ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                {isSerialConnected || realPlaceCount > 0 ? realPlaceCount : '--'}
              </div>
            </div>
            <div className="p-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>环数加分</div>
              <div className="font-bold text-sm" style={{ color: stats.ringScore > 0 ? 'var(--cyan)' : 'var(--text-muted)' }}>
                {isSerialConnected || stats.ringScore > 0 ? `+${stats.ringScore}` : '--'}
              </div>
            </div>
          </div>
        </div>

        {/* 03 · MCU 里程计实时位姿与路线校核 */}
        <div className="wb-card p-3 space-y-2 text-[11px] font-mono-num">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-sans font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Compass className="w-3.5 h-3.5" style={{ color: 'var(--cyan)' }} />
              MCU 里程计位姿
            </span>
            <span
              className="inline-flex items-center gap-1 font-semibold"
              style={{ color: unsafeSegmentCount > 0 ? 'var(--danger)' : 'var(--success)' }}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {unsafeSegmentCount > 0 ? `碰擦 ${unsafeSegmentCount}段` : `路线净空 +${minClearanceMm.toFixed(0)}mm`}
            </span>
          </div>

          <div className="flex items-center justify-between" style={{ color: 'var(--text-secondary)' }}>
            {hasRealPose ? (
              <span>
                X {telemetry.odomX.toFixed(3)}m · Y {telemetry.odomY.toFixed(3)}m · {telemetry.yawDeg >= 0 ? '+' : ''}
                {telemetry.yawDeg.toFixed(1)}°
              </span>
            ) : (
              <span className="font-sans" style={{ color: 'var(--text-muted)' }}>
                等待 MCU TELEMETRY 位姿上报…
              </span>
            )}
            <span className="inline-flex items-center gap-1 shrink-0" style={{ color: 'var(--cyan)' }}>
              <Activity className="w-3 h-3" />
              预估 {totalTravelTimeS.toFixed(1)}s
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
};

/** 赛场监控模式左上角视觉画中画叠加窗（避开左下角坐标胶囊与右下角罗盘，支持离线容错与重连） */
export const VisionMonitorPip: React.FC<{
  visible: boolean;
  visionUrl: string;
  onClose: () => void;
}> = ({ visible, visionUrl, onClose }) => {
  const [imgError, setImgError] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (visible) {
      setImgError(false);
      setNonce((n) => n + 1);
    }
  }, [visible, visionUrl]);

  if (!visible) return null;

  return (
    <div
      className="hud-dock hud-corners fixed left-3 top-3 z-30 w-[300px] rounded-2xl overflow-hidden select-none"
      style={{ borderColor: 'var(--border-strong)' }}
    >
      <div
        className="px-2.5 py-1.5 border-b flex items-center justify-between text-[10px] font-mono-num"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
      >
        <span className="inline-flex items-center gap-1.5 font-sans font-semibold" style={{ color: 'var(--text-primary)' }}>
          <span className="ef-tag">PIP</span>
          并联 SCARA 视觉流
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => {
              setImgError(false);
              setNonce((n) => n + 1);
            }}
            className="p-1 rounded-full hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
            title="重连视觉流"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
          <button
            onClick={onClose}
            className="px-1.5 py-0.5 rounded-full hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
            title="关闭视觉画中画"
          >
            ✕
          </button>
        </div>
      </div>
      <div className="h-[190px] bg-[#06070a] flex items-center justify-center p-2 text-center">
        {imgError ? (
          <div className="space-y-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <div>视觉服务未连接 ({visionUrl})</div>
            <button
              onClick={() => {
                setImgError(false);
                setNonce((n) => n + 1);
              }}
              className="wb-btn text-[10px] !py-0.5 !px-2"
            >
              点击重试
            </button>
          </div>
        ) : (
          <img
            key={`${visionUrl}-${nonce}`}
            src={getVisionStreamUrl(visionUrl, 'annotated', 12, 70)}
            alt="视觉处理画中画"
            onError={() => setImgError(true)}
            className="w-full h-full object-contain"
          />
        )}
      </div>
    </div>
  );
};
