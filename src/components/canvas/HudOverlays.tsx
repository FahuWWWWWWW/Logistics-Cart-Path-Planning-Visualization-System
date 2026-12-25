import React, { useState, useEffect } from 'react';
import {
  Activity,
  Compass,
  Cpu,
  Database,
  Laptop,
  Minimize2,
  OctagonAlert,
  Play,
  Plug,
  QrCode,
  Radio,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Usb,
  Video,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { BlackboxReport, MATCH_PHASE_LABELS, SerialTransportMode, TelemetryState, WorkbenchRole } from '../../types';
import { FW_CFG } from '../../core/constants';
import { getVisionStreamUrl, VisionViewType } from '../../core/visionClient';
import { PlaybackPose } from '../../hooks/usePlayback';
import { COLOR_CODE, COLOR_MAP, ParsedTaskCode } from '../../utils/taskCode';
import { RaceStats } from '../../hooks/useRaceStats';

interface AttitudeCompassHudProps {
  playbackPose: PlaybackPose | null;
  telemetry: TelemetryState;
  isSerialConnected: boolean;
  monitorMode?: boolean;
}

/** 迷你 SVG 航空姿态罗盘刻度盘（供规划态浮窗与监控态仪表板复用） */
const CompassDialSvg: React.FC<{
  yawDeg: number | null;
  needleColor: string;
  size?: number;
}> = ({ yawDeg, needleColor, size = 62 }) => {
  const needleRotDeg = yawDeg !== null ? 90 - yawDeg : 0;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className="shrink-0">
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
          <polygon points="32,11 36.5,35 32,30.5 27.5,35" fill={needleColor} />
          <circle cx="32" cy="32" r="2.6" fill="var(--text-primary)" />
        </g>
      ) : (
        <circle cx="32" cy="32" r="3" fill="var(--text-muted)" />
      )}
    </svg>
  );
};

/** 右下角悬浮迷你航空姿态罗盘 + 动力学状态 HUD（仅用于普通规划舞台；监控模式已融合进右侧仪表板防遮挡） */
export const AttitudeCompassHud: React.FC<AttitudeCompassHudProps> = ({
  playbackPose,
  telemetry,
  isSerialConnected,
  monitorMode = false,
}) => {
  const hasRealPose = isSerialConnected && telemetry.hasPose;

  const yawDeg = hasRealPose
    ? telemetry.yawDeg
    : monitorMode
      ? null
      : (playbackPose?.yawDeg ?? 180);
  const vel = hasRealPose || monitorMode ? null : (playbackPose?.vRef ?? 0);
  const omega = hasRealPose || monitorMode ? null : (playbackPose?.omegaRad ?? 0);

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
    modeStyle = { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' };
  } else if (playbackPose && playbackPose.vRef > 0.01) {
    modeLabel = 'SIM 锁角直行';
    modeStyle = { backgroundColor: 'var(--success-soft)', color: 'var(--success)' };
  }

  const needleColor = hasRealPose
    ? 'var(--success)'
    : playbackPose?.isPivoting
      ? 'var(--warning)'
      : 'var(--accent)';

  return (
    <div
      className="hud-dock hud-corners pointer-events-auto absolute right-3 bottom-3 z-20 rounded-2xl px-3 py-2.5 flex items-center gap-3 select-none"
      title={hasRealPose ? '当前显示 STM32H7 MCU 真实 10Hz 融合姿态' : monitorMode ? '等待 STM32H7 通过 USB 上报 TELEMETRY' : '当前显示物理仿真器位姿与动力学'}
    >
      <CompassDialSvg yawDeg={yawDeg} needleColor={needleColor} size={62} />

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

interface MonitorTopBarProps {
  workbenchRole: WorkbenchRole;
  onWorkbenchRoleChange: (role: WorkbenchRole) => void;
  telemetry: TelemetryState;
  isSerialConnected: boolean;
  transportMode: SerialTransportMode;
  minClearanceMm: number;
  unsafeSegmentCount: number;
  totalTravelTimeS: number;
  hasCteOverlay: boolean;
  showVisionDock: boolean;
  onToggleVisionDock: () => void;
  onOpenSerialConnect: () => void;
  onExitMonitor: () => void;
  onEmergencyStop: () => void;
}

/** 赛场监控模式全宽精简顶栏（解放右侧面板宽度，永不折行，承载图例与紧急控制） */
export const MonitorTopBar: React.FC<MonitorTopBarProps> = ({
  workbenchRole,
  onWorkbenchRoleChange,
  telemetry,
  isSerialConnected,
  transportMode,
  minClearanceMm,
  unsafeSegmentCount,
  totalTravelTimeS,
  hasCteOverlay,
  showVisionDock,
  onToggleVisionDock,
  onOpenSerialConnect,
  onExitMonitor,
  onEmergencyStop,
}) => {
  const phaseMeta = MATCH_PHASE_LABELS[telemetry.matchPhase] ?? MATCH_PHASE_LABELS[0];

  return (
    <header
      className="h-12 shrink-0 px-3.5 border-b flex items-center justify-between gap-3 select-none z-30"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* 左侧：品牌标识 + 双端模式切换 + MCU 实时连接状态 */}
      <div className="flex items-center gap-2.5 min-w-0 shrink-0">
        <span className="ef-tag">{workbenchRole === 'pi' ? 'RPI' : 'MCU'}</span>
        <span
          className="text-sm font-bold tracking-tight whitespace-nowrap"
          style={{ color: 'var(--text-primary)' }}
        >
          {workbenchRole === 'pi' ? 'Raspberry Pi 端侧竞赛 HUD' : '赛场实车监控 HUD'}
        </span>

        <div className="wb-segmented shrink-0">
          <button
            onClick={() => onWorkbenchRoleChange('pc')}
            className={`wb-seg-btn !py-0.5 !px-2 text-[11px] ${workbenchRole === 'pc' ? 'active' : ''}`}
            title="切回 PC 调试端（完整路线编辑/串口固化/黑匣子详表）"
          >
            <Laptop className="w-3 h-3" />
            <span>PC 调试</span>
          </button>
          <button
            onClick={() => onWorkbenchRoleChange('pi')}
            className={`wb-seg-btn !py-0.5 !px-2 text-[11px] ${workbenchRole === 'pi' ? 'active' : ''}`}
            title="保持 Raspberry Pi 端侧精简竞赛 HUD"
          >
            <Cpu className="w-3 h-3" />
            <span>Pi 端侧</span>
          </button>
        </div>

        <span
          className={`wb-badge text-[11px] whitespace-nowrap ${
            isSerialConnected ? 'wb-badge-success' : 'wb-badge-warning'
          }`}
        >
          {isSerialConnected ? (
            transportMode === 'ws-bridge' ? (
              <Wifi className="w-3 h-3 shrink-0" />
            ) : (
              <Usb className="w-3 h-3 shrink-0" />
            )
          ) : (
            <Radio className="w-3 h-3 shrink-0" />
          )}
          <span>{isSerialConnected ? phaseMeta.label : 'MCU 未连接'}</span>
        </span>

        {!isSerialConnected && (
          <button
            onClick={onOpenSerialConnect}
            className="wb-btn wb-btn-primary text-[11px] !py-1 !px-2.5"
            title="前往实车联调页连接 STM32H7 USB 或远程 WS 串口桥"
          >
            <Plug className="w-3 h-3" />
            <span>连接 MCU</span>
          </button>
        )}
      </div>

      {/* 中间：轨迹图例 + 路线净空校验（替代画布内右上角浮标，彻底不遮挡 P1 启停区） */}
      <div
        className="hidden lg:flex items-center gap-3 px-3 py-1 rounded-full border text-[11px] font-mono-num whitespace-nowrap overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
      >
        <span className="inline-flex items-center gap-1.5">
          <span>0.08</span>
          <span
            className="inline-block w-10 h-1.5 rounded-full"
            style={{ background: 'linear-gradient(90deg, #f59e0b 0%, #22d3ee 50%, #10b981 100%)' }}
          />
          <span>Vmax</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--cyan)' }} />
          <span className="font-sans">边走边转</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--warning)' }} />
          <span className="font-sans">原地转身</span>
        </span>
        {hasCteOverlay && (
          <span className="inline-flex items-center gap-1.5 pl-2 border-l" style={{ borderColor: 'var(--border-strong)' }}>
            <span>CTE</span>
            <span className="inline-flex items-center gap-0.5"><span className="w-2 h-2 rounded-full bg-[#10b981]" />&lt;15</span>
            <span className="inline-flex items-center gap-0.5"><span className="w-2 h-2 rounded-full bg-[#f59e0b]" />35</span>
            <span className="inline-flex items-center gap-0.5"><span className="w-2 h-2 rounded-full bg-[#f43f5e]" />&gt;35mm</span>
          </span>
        )}
        <span
          className="inline-flex items-center gap-1 pl-2 border-l font-semibold"
          style={{
            borderColor: 'var(--border-strong)',
            color: unsafeSegmentCount > 0 ? 'var(--danger)' : 'var(--success)',
          }}
        >
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span>{unsafeSegmentCount > 0 ? `碰擦 ${unsafeSegmentCount}段` : `净空 +${minClearanceMm.toFixed(0)}mm`}</span>
        </span>
        <span className="inline-flex items-center gap-1" style={{ color: 'var(--cyan)' }}>
          <Activity className="w-3 h-3 shrink-0" />
          <span>{totalTravelTimeS.toFixed(1)}s</span>
        </span>
      </div>

      {/* 右侧：视觉停靠栏开关 + 退出监控 + 常驻 E-STOP */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={onToggleVisionDock}
          className={`wb-btn text-xs !px-3 ${showVisionDock ? 'wb-btn-active' : ''}`}
          title="展开/收起左侧并联 SCARA 视觉流独立栏（不遮挡场地画布）"
        >
          <Video className="w-3.5 h-3.5" />
          <span>{showVisionDock ? '收起视觉' : '视觉流'}</span>
        </button>
        <button
          onClick={onExitMonitor}
          className="wb-btn text-xs !px-3"
          title="退出赛场监控模式 (F / Esc)"
        >
          <Minimize2 className="w-3.5 h-3.5" />
          <span>退出 (F)</span>
        </button>
        <button
          onClick={onEmergencyStop}
          className="wb-btn wb-btn-danger text-xs !px-3.5 font-mono-num"
          title="紧急制动 E-STOP（最高优先级）"
        >
          <OctagonAlert className="w-3.5 h-3.5" />
          <span>E-STOP</span>
        </button>
      </div>
    </header>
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
  blackbox?: BlackboxReport | null;
  blackboxLoading?: boolean;
  onRequestBlackbox?: () => void;
  onSendStart?: () => void;
}

/**
 * 赛场监控 HUD 右侧仪表板（纯 MCU USB/串口真实数据驱动，零模拟假数据）
 * 数据源：STM32H7 10Hz TELEMETRY + TASK_CODE/QR_RESULT + GRABBED/PLACED
 * 融合了航空姿态罗盘与里程计，消除画布右下角遮挡与信息重复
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
  blackbox,
  blackboxLoading,
  onRequestBlackbox,
  onSendStart,
}) => {
  const phaseMeta = MATCH_PHASE_LABELS[telemetry.matchPhase] ?? MATCH_PHASE_LABELS[0];
  const hasRealVoltage = isSerialConnected && telemetry.busVoltage > 0.5;
  const isLowBatt = hasRealVoltage && telemetry.busVoltage < FW_CFG.LOW_BATTERY_V;
  const hasRealPose = isSerialConnected && telemetry.hasPose;

  // 抓取/放置优先取 MCU 真实遥测与事件记录中的真实计数
  const realGrabCount = Math.max(stats.grabCount, isSerialConnected ? telemetry.picked : 0);
  const realPlaceCount = Math.max(stats.placeCount, isSerialConnected ? telemetry.placed : 0);

  const poseStatusLabel = hasRealPose
    ? 'LIVE 10Hz 遥测'
    : isSerialConnected
      ? 'WAIT 等待位姿帧'
      : 'OFFLINE 未连接';
  const poseStatusStyle: React.CSSProperties = hasRealPose
    ? { backgroundColor: 'var(--success-soft)', color: 'var(--success)' }
    : { backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' };

  const renderBatchRow = (title: string, tag: string, colorIds: number[], positions: number[]) => (
    <div
      className="p-2 rounded-xl border space-y-1.5"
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
              className="py-1.5 px-1.5 rounded-xl border flex flex-col items-center gap-0.5"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <span
                className="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold font-mono-num shadow-sm border border-white/25"
                style={{
                  backgroundColor: colorHex,
                  color: key === '2' ? '#0b0e14' : '#ffffff',
                }}
              >
                {cid}
              </span>
              <span className="text-[11px] font-semibold leading-tight" style={{ color: 'var(--text-primary)' }}>
                {colorName}
              </span>
              <span className="text-[10px] font-mono-num leading-tight" style={{ color: 'var(--cyan)' }}>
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
      className="w-[360px] xl:w-[400px] shrink-0 border-l flex flex-col overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* 主监控数据区（全部来自 MCU USB/串口实时帧，紧凑排布确保 720p 一屏完整展示） */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
        {/* 01 · 当前任务码（仅消费 MCU TASK_CODE / QR_RESULT 上报） */}
        <div className="wb-card hud-corners p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="ef-tag">01</span>
              <QrCode className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-text)' }} />
              <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                当前任务码 (MCU 上报)
              </span>
            </div>
            <span className={`wb-badge text-[10px] shrink-0 ${taskInfo?.valid ? 'wb-badge-success' : ''}`}>
              {taskInfo?.valid ? '已同步' : taskCode ? '待校验' : '等待扫码'}
            </span>
          </div>

          <div
            className="px-2.5 py-2 rounded-xl border text-center"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: taskInfo?.valid ? 'var(--accent-border)' : 'var(--border-subtle)',
            }}
          >
            <div
              className="font-mono-num text-lg xl:text-xl font-bold tracking-[0.08em] whitespace-nowrap"
              style={{ color: taskInfo?.valid ? 'var(--accent-text)' : 'var(--text-muted)' }}
            >
              {taskCode || '--- + --- + --- + ---'}
            </div>
          </div>

          {taskInfo?.valid ? (
            <div className="space-y-2">
              {renderBatchRow('第一批 · 原料→粗加工→暂存', 'BATCH 1', taskInfo.batch1.colorIds, taskInfo.batch1.positions)}
              {renderBatchRow('第二批 · 原料→粗加工→码垛', 'BATCH 2', taskInfo.batch2.colorIds, taskInfo.batch2.positions)}
            </div>
          ) : taskCode && taskInfo?.error ? (
            <div
              className="text-[11px] text-center py-2 px-2 rounded-xl border"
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
              className="text-[11px] text-center py-2.5 px-2 rounded-xl border border-dashed leading-relaxed"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
            >
              等待 STM32H7 上报 2027 四组任务码 (<span className="font-mono-num">TASK_CODE / QR_RESULT</span>)
            </div>
          )}
        </div>

        {/* 02 · MCU 10Hz 真实遥测与计分 */}
        <div className="wb-card p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="ef-tag">02</span>
              <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                MCU 实时遥测与计分
              </span>
            </div>
            <span className={`wb-badge text-[10px] shrink-0 ${isSerialConnected ? 'wb-badge-success' : ''}`}>
              {isSerialConnected ? (
                transportMode === 'ws-bridge' ? <Wifi className="w-3 h-3" /> : <Usb className="w-3 h-3" />
              ) : (
                <Radio className="w-3 h-3" />
              )}
              <span>{isSerialConnected ? phaseMeta.label : 'MCU 离线'}</span>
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
                <Zap className="w-3 h-3 shrink-0" />
                <span>总线电压 {isLowBatt ? '(欠压!)' : ''}</span>
              </div>
              <div
                className="text-xl font-bold mt-0.5 whitespace-nowrap"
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
                <Trophy className="w-3 h-3 shrink-0" />
                <span>当前总分</span>
              </div>
              <div
                className="text-xl font-bold mt-0.5 whitespace-nowrap"
                style={{ color: stats.total > 0 ? 'var(--accent-text)' : 'var(--text-muted)' }}
              >
                {isSerialConnected || stats.total > 0 ? stats.total : '--'}{' '}
                <span className="text-[10px] font-normal" style={{ color: 'var(--text-muted)' }}>
                  PTS
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-center font-mono-num text-[11px]">
            <div className="py-1.5 px-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>已抓取</div>
              <div className="font-bold text-sm" style={{ color: isSerialConnected ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                {isSerialConnected || realGrabCount > 0 ? realGrabCount : '--'}
              </div>
            </div>
            <div className="py-1.5 px-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>已放置</div>
              <div className="font-bold text-sm" style={{ color: isSerialConnected ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                {isSerialConnected || realPlaceCount > 0 ? realPlaceCount : '--'}
              </div>
            </div>
            <div className="py-1.5 px-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>环数加分</div>
              <div className="font-bold text-sm" style={{ color: stats.ringScore > 0 ? 'var(--cyan)' : 'var(--text-muted)' }}>
                {isSerialConnected || stats.ringScore > 0 ? `+${stats.ringScore}` : '--'}
              </div>
            </div>
          </div>
        </div>

        {/* 03 · 融合姿态罗盘与里程计位姿（将原画布右下角浮窗内聚于此，彻底释放场地空间） */}
        <div className="wb-card p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="ef-tag">03</span>
              <Compass className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--cyan)' }} />
              <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                融合姿态与里程计
              </span>
            </div>
            <span
              className="px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0"
              style={poseStatusStyle}
            >
              {poseStatusLabel}
            </span>
          </div>

          <div
            className="p-2.5 rounded-xl border flex items-center gap-3.5"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <CompassDialSvg
              yawDeg={hasRealPose ? telemetry.yawDeg : null}
              needleColor="var(--success)"
              size={64}
            />

            <div className="flex-1 min-w-0 font-mono-num text-[11px] space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--text-muted)' }}>YAW</span>
                <span className="font-bold text-xs" style={{ color: hasRealPose ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                  {hasRealPose ? `${telemetry.yawDeg >= 0 ? '+' : ''}${telemetry.yawDeg.toFixed(1)}°` : '--.-°'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--text-muted)' }}>ODOM X</span>
                <span className="font-semibold" style={{ color: hasRealPose ? 'var(--cyan)' : 'var(--text-muted)' }}>
                  {hasRealPose ? `${telemetry.odomX.toFixed(3)} m` : '--.--- m'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--text-muted)' }}>ODOM Y</span>
                <span className="font-semibold" style={{ color: hasRealPose ? 'var(--cyan)' : 'var(--text-muted)' }}>
                  {hasRealPose ? `${telemetry.odomY.toFixed(3)} m` : '--.--- m'}
                </span>
              </div>
            </div>
          </div>

          {/* 路线校验摘要（窄屏时也能直接看到净空与预估耗时） */}
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono-num pt-0.5">
            <span
              className="inline-flex items-center gap-1 font-semibold whitespace-nowrap"
              style={{ color: unsafeSegmentCount > 0 ? 'var(--danger)' : 'var(--success)' }}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>{unsafeSegmentCount > 0 ? `碰擦 ${unsafeSegmentCount} 段` : `路线净空 +${minClearanceMm.toFixed(0)}mm`}</span>
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap" style={{ color: 'var(--cyan)' }}>
              <Activity className="w-3 h-3 shrink-0" />
              <span>纯运动 {totalTravelTimeS.toFixed(1)}s</span>
            </span>
          </div>

          {/* 端侧快捷动作：一键发车 + 读取黑匣子 */}
          <div className="grid grid-cols-2 gap-1.5 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            {onSendStart && (
              <button
                onClick={onSendStart}
                disabled={!isSerialConnected}
                className="wb-btn wb-btn-primary text-[11px] !py-1.5"
                title="下发 START 指令并自动对齐启停区"
              >
                <Play className="w-3 h-3" />
                <span>一键发车</span>
              </button>
            )}
            {onRequestBlackbox && (
              <button
                onClick={onRequestBlackbox}
                disabled={!isSerialConnected || blackboxLoading}
                className="wb-btn text-[11px] !py-1.5"
                title="拉取最近一圈 MCU 黑匣子定量数据"
              >
                <Database className="w-3 h-3" />
                <span>{blackboxLoading ? '拉取中…' : '读黑匣子'}</span>
              </button>
            )}
          </div>

          {blackbox?.valid && blackbox.segs.length > 0 && (
            <div
              className="px-2 py-1.5 rounded-lg border text-[10px] font-mono-num flex items-center justify-between"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <span style={{ color: 'var(--success)' }}>
                Lap #{blackbox.lap} · {blackbox.done}/{blackbox.planned}段
              </span>
              <span style={{ color: 'var(--cyan)' }}>
                {(blackbox.runMs / 1000).toFixed(2)}s · Gate {blackbox.segs.reduce((a, s) => a + s.gateMs, 0)}ms
              </span>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};

/**
 * 赛场监控模式左侧独立视觉流停靠栏（Flex 并排，绝不遮挡 2.40×2.40m 场地画布）
 * 仅在用户点击顶栏「视觉流」开启时渲染，支持原图/标注/掩膜三视图切换与一键重连
 */
export const VisionMonitorDock: React.FC<{
  visible: boolean;
  visionUrl: string;
  onClose: () => void;
}> = ({ visible, visionUrl, onClose }) => {
  const [viewType, setViewType] = useState<VisionViewType>('annotated');
  const [imgError, setImgError] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (visible) {
      setImgError(false);
      setNonce((n) => n + 1);
    }
  }, [visible, visionUrl, viewType]);

  if (!visible) return null;

  return (
    <aside
      className="w-[300px] xl:w-[340px] shrink-0 border-r flex flex-col overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* 栏头 */}
      <div
        className="px-3 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="ef-tag">VIS</span>
          <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
            并联 SCARA 视觉流
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => {
              setImgError(false);
              setNonce((n) => n + 1);
            }}
            className="p-1.5 rounded-full hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
            title="重连视觉流"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
            title="收起视觉停靠栏"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 内容区 */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 flex flex-col">
        {/* 视图切换胶囊 */}
        <div className="wb-segmented w-full justify-between">
          {(
            [
              { id: 'annotated', label: '标注图' },
              { id: 'raw', label: '原图' },
              { id: 'mask', label: '掩膜' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => setViewType(item.id)}
              className={`wb-seg-btn flex-1 ${viewType === item.id ? 'active' : ''}`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* 实时画面容器（固定 4:3，不拉伸变形） */}
        <div
          className="w-full aspect-[4/3] rounded-xl overflow-hidden border bg-[#06070a] flex items-center justify-center p-2 text-center shrink-0"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          {imgError ? (
            <div className="space-y-2 text-xs px-2" style={{ color: 'var(--text-muted)' }}>
              <div className="font-semibold" style={{ color: 'var(--text-secondary)' }}>
                视觉服务未连接
              </div>
              <div className="font-mono-num text-[10px] break-all opacity-80">{visionUrl}</div>
              <button
                onClick={() => {
                  setImgError(false);
                  setNonce((n) => n + 1);
                }}
                className="wb-btn text-[11px] !py-1 !px-3"
              >
                <RefreshCw className="w-3 h-3" />
                <span>点击重试</span>
              </button>
            </div>
          ) : (
            <img
              key={`${visionUrl}-${viewType}-${nonce}`}
              src={getVisionStreamUrl(visionUrl, viewType, 12, 72)}
              alt="并联 SCARA 视觉处理画面"
              onError={() => setImgError(true)}
              className="w-full h-full object-contain"
            />
          )}
        </div>

        {/* 底部简要信息卡 */}
        <div
          className="wb-card p-2.5 space-y-1.5 text-[11px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span style={{ color: 'var(--text-muted)' }}>视频源</span>
            <span className="font-mono-num text-[10px] truncate" title={visionUrl}>
              {visionUrl}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span style={{ color: 'var(--text-muted)' }}>拉流策略</span>
            <span className="font-mono-num text-[10px]" style={{ color: 'var(--cyan)' }}>
              12fps · 按需编码
            </span>
          </div>
          <div className="text-[10px] leading-relaxed pt-1 border-t" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
            如需调整 LAB 6 色阈值或圆环参数，按 <span className="font-mono-num">F</span> 退出监控后点击顶栏「视觉」打开完整调参浮窗。
          </div>
        </div>
      </div>
    </aside>
  );
};
