import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import {
  Activity,
  Compass,
  Database,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Play,
  Plug,
  QrCode,
  Radio,
  RefreshCw,
  ShieldCheck,
  Target,
  Usb,
  Video,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import {
  ConChipIcon,
  ConEstopIcon,
  ConPcIcon,
  ConThemeAutoIcon,
  ConThemeMoonIcon,
  ConThemeSunIcon,
  ConWinCloseIcon,
  ConWinMaxIcon,
  ConWinMinIcon,
  ConWinRestoreIcon,
} from '../icons/ConstructivismIcons';
import { BlackboxReport, isElectronDesktop, MATCH_PHASE_LABELS, SerialTransportMode, TelemetryState, WorkbenchRole } from '../../types';
import { FW_CFG } from '../../core/constants';
import { isRcOverrideMode } from '../../core/protocolSchema';
import { getVisionStreamUrl, VisionHealthResponse, VisionViewType } from '../../core/visionClient';
import { PlaybackPose } from '../../hooks/usePlayback';
import { Theme } from '../../hooks/useTheme';
import { COLOR_CODE, COLOR_MAP, ParsedTaskCode } from '../../utils/taskCode';
import { RaceStats } from '../../hooks/useRaceStats';
import { QrH7DeliveryStatus } from '../../hooks/useQrScannerSession';
import { VisionRealtimeStatsBlock } from './PiCockpitView';

export interface ActiveScaraTaskBanner {
  /** 停站任务类型：qr=二维码扫码识别，scara=并联机械臂抓放作业 */
  kind: 'qr' | 'scara';
  name: string;
  stepCount: number;
  source: 'sim' | 'live';
  remainS?: number;
  totalS?: number;
  taskSummary?: string;
}

interface AttitudeCompassHudProps {
  playbackPose: PlaybackPose | null;
  telemetry: TelemetryState;
  isSerialConnected: boolean;
  monitorMode?: boolean;
  activeScaraTask?: ActiveScaraTaskBanner | null;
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
      className="hud-dock hud-corners pointer-events-auto absolute right-3 bottom-3 z-20 rounded-[4px] px-3 py-2.5 flex items-center gap-3 select-none"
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

/** 高可读双行等宽姿态仪表舱（嵌入底部仪表面板，所有读数格与状态方章严格锁死定宽，彻底根治仿真时横向抖动） */
export const AttitudeCompactChip: React.FC<AttitudeCompassHudProps> = ({
  playbackPose,
  telemetry,
  isSerialConnected,
  activeScaraTask = null,
}) => {
  const hasRealPose = isSerialConnected && telemetry.hasPose;
  const yawDeg = hasRealPose ? telemetry.yawDeg : (playbackPose?.yawDeg ?? 180);
  const vel = hasRealPose ? null : (playbackPose?.vRef ?? 0);

  let modeLabel = 'SIM 待命';
  let modeStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-elevated)',
    color: 'var(--text-primary)',
  };
  if (activeScaraTask) {
    if (activeScaraTask.kind === 'qr') {
      modeLabel =
        activeScaraTask.remainS !== undefined
          ? `扫码 ${activeScaraTask.remainS.toFixed(1)}s`
          : '扫码识别';
      modeStyle = { backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)' };
    } else {
      modeLabel =
        activeScaraTask.remainS !== undefined
          ? `SCARA ${activeScaraTask.remainS.toFixed(1)}s`
          : 'SCARA 作业';
      modeStyle = { backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' };
    }
  } else if (hasRealPose) {
    modeLabel = 'LIVE MCU';
    modeStyle = { backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)' };
  } else if (playbackPose?.isPivoting) {
    modeLabel = 'SIM 原地转';
    modeStyle = { backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)' };
  } else if (playbackPose?.isMovingRotate) {
    modeLabel = 'SIM 边走转';
    modeStyle = { backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' };
  } else if (playbackPose?.isDwelling) {
    modeLabel = `SIM 停 ${playbackPose.dwellRemainingS.toFixed(1)}s`;
    modeStyle = { backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)' };
  } else if (playbackPose && playbackPose.vRef > 0.01) {
    modeLabel = 'SIM 锁角直行';
    modeStyle = { backgroundColor: 'var(--color-ink)', color: 'var(--color-aged-paper)' };
  }

  const needleColor = hasRealPose
    ? 'var(--success)'
    : playbackPose?.isPivoting
      ? 'var(--color-gold)'
      : 'var(--color-poster-red)';

  return (
    <div
      className="con-meter-deck font-mono-num select-none shrink-0"
      title={hasRealPose ? '当前显示 STM32H7 MCU 真实 10Hz 融合姿态' : '当前显示物理仿真器位姿与动力学'}
    >
      {/* 航空罗盘格（固定宽） */}
      <div
        className="w-[38px] shrink-0 flex items-center justify-center border-r-2"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
      >
        <CompassDialSvg yawDeg={yawDeg} needleColor={needleColor} size={30} />
      </div>

      {/* YAW 固定宽读数格 */}
      <div className="con-meter-cell w-[68px] shrink-0 text-right">
        <span className="text-[8.5px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
          YAW
        </span>
        <strong className="text-[11.5px] font-black whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
          {yawDeg >= 0 ? '+' : ''}
          {yawDeg.toFixed(1)}°
        </strong>
      </div>

      {/* VEL 或 ODOM XY 固定宽读数格 */}
      {hasRealPose ? (
        <div className="con-meter-cell w-[96px] shrink-0 text-right">
          <span className="text-[8.5px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            ODOM XY
          </span>
          <strong className="text-[11px] font-black whitespace-nowrap" style={{ color: 'var(--accent-text)' }}>
            {telemetry.odomX.toFixed(2)},{telemetry.odomY.toFixed(2)}
          </strong>
        </div>
      ) : (
        <div className="con-meter-cell w-[64px] shrink-0 text-right">
          <span className="text-[8.5px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            VEL M/S
          </span>
          <strong className="text-[11.5px] font-black whitespace-nowrap" style={{ color: 'var(--accent-text)' }}>
            {(vel ?? 0).toFixed(2)}
          </strong>
        </div>
      )}

      {/* 状态印章格（严格锁死 w-[96px] 居中，彻底不随文字长度伸缩） */}
      <div
        className="w-[96px] shrink-0 px-1.5 flex items-center justify-center font-sans text-[10.5px] font-black tracking-wide whitespace-nowrap"
        style={modeStyle}
      >
        {modeLabel}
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
  theme?: Theme;
  onCycleTheme?: () => void;
  uiScalePercent?: number;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetZoom?: () => void;
  onSendStart?: () => void;
  onRequestBlackbox?: () => void;
  blackboxLoading?: boolean;
  qrPortOpen?: boolean;
  qrPortName?: string | null;
  qrH7Delivery?: QrH7DeliveryStatus;
}

/** 赛场监控 / Pi 端侧自适应全宽精简顶栏（实测溢出 0→4 级渐进收纳，7寸屏与 140% 高缩放零互压） */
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
  theme = 'dark',
  onCycleTheme,
  uiScalePercent = 100,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onSendStart,
  onRequestBlackbox,
  blackboxLoading = false,
  qrPortOpen = false,
  qrPortName = null,
  qrH7Delivery,
}) => {
  const phaseMeta = MATCH_PHASE_LABELS[telemetry.matchPhase] ?? MATCH_PHASE_LABELS[0];
  const isDesktop = isElectronDesktop();
  const isPiMode = workbenchRole === 'pi';
  const hasRealVoltage = isSerialConnected && telemetry.busVoltage > 0.5;
  const isLowBatt = hasRealVoltage && telemetry.busVoltage < FW_CFG.LOW_BATTERY_V;
  const ThemeIcon = theme === 'dark' ? ConThemeMoonIcon : theme === 'light' ? ConThemeSunIcon : ConThemeAutoIcon;

  const [isMaximized, setIsMaximized] = useState(false);
  const [isDomFullscreen, setIsDomFullscreen] = useState(false);
  const [isWindowFullscreen, setIsWindowFullscreen] = useState(false);
  const [collapseLevel, setCollapseLevel] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [measureTick, setMeasureTick] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    const syncFs = () => {
      setIsDomFullscreen(Boolean(document.fullscreenElement));
      const winFs =
        typeof window !== 'undefined' &&
        window.innerHeight >= window.screen.height - 4 &&
        window.innerWidth >= window.screen.width - 4;
      setIsWindowFullscreen(winFs);
    };
    syncFs();
    document.addEventListener('fullscreenchange', syncFs);
    window.addEventListener('resize', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      window.removeEventListener('resize', syncFs);
    };
  }, []);

  const toggleBrowserFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    } else if (isWindowFullscreen) {
      // Chromium --start-fullscreen 属窗口管理器级全屏，JS 无法直接退出，引导按 F11 或Alt+F11
      void document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    }
  };

  useEffect(() => {
    if (!isDesktop || !window.gcDesktop) return;
    window.gcDesktop.isMaximized().then(setIsMaximized).catch(() => {});
    return window.gcDesktop.onMaximizedChange(setIsMaximized);
  }, [isDesktop]);

  const headerRef = useRef<HTMLElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const lastWidthRef = useRef<number>(0);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const onResize = () => {
      const w = header.clientWidth;
      if (Math.abs(w - lastWidthRef.current) > 2) {
        const grew = w > lastWidthRef.current;
        lastWidthRef.current = w;
        if (grew) setCollapseLevel(0);
        setMeasureTick((t) => t + 1);
      }
    };
    lastWidthRef.current = header.clientWidth;
    const ro = new ResizeObserver(onResize);
    ro.observe(header);
    window.addEventListener('resize', onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    setCollapseLevel(0);
    setMeasureTick((t) => t + 1);
  }, [workbenchRole, isSerialConnected, hasCteOverlay, unsafeSegmentCount]);

  useLayoutEffect(() => {
    if (moreOpen) return;
    const header = headerRef.current;
    if (!header) return;
    const left = leftRef.current;
    const right = rightRef.current;
    const headerOverflow = header.scrollWidth > header.clientWidth + 1;
    const leftClipped = left ? left.scrollWidth > left.clientWidth + 1 : false;
    const rightClipped = right ? right.scrollWidth > right.clientWidth + 1 : false;
    if ((headerOverflow || leftClipped || rightClipped) && collapseLevel < 4) {
      setCollapseLevel((prev) => (prev < 4 ? ((prev + 1) as 0 | 1 | 2 | 3 | 4) : prev));
    }
  }, [collapseLevel, measureTick, moreOpen, uiScalePercent]);

  useEffect(() => {
    if (collapseLevel < 2 && moreOpen) setMoreOpen(false);
  }, [collapseLevel, moreOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  const showCenterLegend = !isPiMode && collapseLevel === 0;
  const showFullTitle = collapseLevel < 2;
  const showRoleText = collapseLevel < 3;
  const foldActions = collapseLevel >= 2;
  const showZoomInline = collapseLevel < 3;
  const showConnectInline = !isSerialConnected && collapseLevel < 3;

  return (
    <header
      ref={headerRef}
      className={`${isPiMode ? 'h-11' : 'h-12'} shrink-0 px-2.5 sm:px-3 border-b-4 flex items-center justify-between gap-2 select-none z-30 ${isDesktop ? 'app-drag' : ''}`}
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-strong)',
      }}
    >
      {/* 左侧：品牌标识 + 双端模式切换 + MCU 实时连接/电压状态 */}
      <div ref={leftRef} className="flex items-center gap-1.5 sm:gap-2 min-w-0 overflow-hidden">
        <div
          className={`${isPiMode ? 'h-7 w-7' : 'h-8 w-8'} border-2 flex items-center justify-center overflow-hidden shrink-0`}
          style={{
            backgroundColor: 'var(--color-aged-paper)',
            borderColor: 'var(--border-strong)',
            boxShadow: '2px 2px 0 var(--color-poster-red)',
          }}
          title="SZTU 工创工作室"
        >
          <img
            src="/app-icon.png"
            alt="工创 SZTU"
            draggable={false}
            className="h-full w-full object-cover select-none"
          />
        </div>
        <span className="ef-tag shrink-0">{isPiMode ? 'RPI' : 'MCU'}</span>
        {showFullTitle && (
          <span
            className="text-xs sm:text-sm font-bold tracking-tight whitespace-nowrap shrink-0"
            style={{ color: 'var(--text-primary)' }}
          >
            {isPiMode ? 'Pi 端侧赛场驾驶舱' : '赛场实车监控 HUD'}
          </span>
        )}

        <div className="wb-segmented shrink-0">
          <button
            onClick={() => onWorkbenchRoleChange('pc')}
            className={`wb-seg-btn !py-0.5 !px-2 text-[11px] ${workbenchRole === 'pc' ? 'active' : ''}`}
            title="切回 PC 调试端（完整路线编辑/串口固化/黑匣子详表）"
          >
            <ConPcIcon className="w-3.5 h-3.5" />
            {showRoleText && <span>{collapseLevel === 0 ? 'PC 调试' : 'PC'}</span>}
          </button>
          <button
            onClick={() => onWorkbenchRoleChange('pi')}
            className={`wb-seg-btn !py-0.5 !px-2 text-[11px] ${workbenchRole === 'pi' ? 'active' : ''}`}
            title="保持 Raspberry Pi 端侧零触控赛场驾驶舱"
          >
            <ConChipIcon className="w-3.5 h-3.5" />
            {showRoleText && <span>{collapseLevel === 0 ? 'Pi 端侧' : 'Pi'}</span>}
          </button>
        </div>

        {/* MCU 状态 / 电压紧凑药丸 */}
        <span
          className={`wb-badge text-[10px] sm:text-[11px] whitespace-nowrap shrink-0 ${
            isLowBatt ? 'wb-badge-danger' : isSerialConnected ? 'wb-badge-success' : 'wb-badge-warning'
          }`}
          title={isSerialConnected ? `阶段: ${phaseMeta.label} · 电压: ${hasRealVoltage ? `${telemetry.busVoltage.toFixed(2)}V` : '--'}` : 'STM32H7 未连接'}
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
          <span>{isSerialConnected ? phaseMeta.label : 'MCU 未连'}</span>
          {isPiMode && hasRealVoltage && (
            <span className="font-mono-num font-bold pl-1 border-l border-current/30">
              {telemetry.busVoltage.toFixed(1)}V
            </span>
          )}
        </span>

        {isSerialConnected && isRcOverrideMode(telemetry.rcMode) && (
          <span
            className={`wb-badge text-[10px] sm:text-[11px] whitespace-nowrap shrink-0 ${
              telemetry.rcMode === 'RC_ESTOP' ? 'wb-badge-danger' : 'wb-badge-warning'
            }`}
            title={
              telemetry.rcMode === 'RC_ESTOP'
                ? 'HT-10A 遥控器 SWA 处于硬急停锁车态，上位机发车/运动指令已锁定'
                : 'HT-10A 遥控器已接管底盘控制权，上位机发车/运动指令已锁定'
            }
          >
            {telemetry.rcMode === 'RC_ESTOP' ? '遥控急停' : '遥控接管'}
          </span>
        )}

        {showConnectInline && (
          <button
            onClick={onOpenSerialConnect}
            className="wb-btn wb-btn-primary text-[10px] sm:text-[11px] !py-0.5 !px-2 shrink-0 whitespace-nowrap"
            title="前往实车联调页连接 STM32H7 USB 或远程 WS 串口桥"
          >
            <Plug className="w-3 h-3" />
            <span>连接</span>
          </button>
        )}

        {isPiMode && (qrPortOpen || (qrH7Delivery && qrH7Delivery.state !== 'idle')) && (
          <span
            className={`wb-badge text-[10px] whitespace-nowrap shrink-0 ${
              qrH7Delivery?.state === 'acked'
                ? 'wb-badge-success'
                : qrH7Delivery?.state === 'timeout' || qrH7Delivery?.state === 'intercepted'
                  ? 'wb-badge-warning'
                  : qrPortOpen
                    ? 'wb-badge-success'
                    : ''
            }`}
            title={`二维码扫码串口 (${qrPortName || 'QR'}) · H7投递状态: ${qrH7Delivery?.state ?? 'idle'}${qrH7Delivery?.lastError ? ` · ${qrH7Delivery.lastError}` : ''}`}
          >
            <QrCode className="w-3 h-3 shrink-0" />
            <span>
              {qrH7Delivery?.state === 'acked'
                ? 'QR·H7✓'
                : qrH7Delivery?.state === 'sending'
                  ? `QR·发${qrH7Delivery.attempts}/${qrH7Delivery.maxAttempts}`
                  : qrH7Delivery?.state === 'waiting_h7'
                    ? 'QR·待H7'
                    : qrH7Delivery?.state === 'timeout'
                      ? 'QR·无ACK'
                      : qrH7Delivery?.state === 'intercepted'
                        ? 'QR·拦截'
                        : 'QR'}
            </span>
          </span>
        )}
      </div>

      {/* 中间：PC 监控模式专用图例 + 路线净空校验（构成主义三色硬分段块，零彩虹渐变） */}
      {showCenterLegend && (
        <div
          className="flex items-center gap-2.5 px-2.5 py-1 border-2 text-[11px] font-mono-num whitespace-nowrap shrink-0"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-primary)',
          }}
        >
          <span className="inline-flex items-center gap-1.5">
            <span>0.08</span>
            <span className="inline-flex items-center border border-[#1a1a1a] h-2 w-9">
              <span className="flex-1 h-full bg-[#1a1a1a]" />
              <span className="flex-1 h-full bg-[#d4a843]" />
              <span className="flex-1 h-full bg-[#cc0000]" />
            </span>
            <span>VMAX</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2 h-2 border border-[#1a1a1a]" style={{ backgroundColor: 'var(--color-poster-red)' }} />
            <span className="font-sans">边走边转</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2 h-2 border border-[#1a1a1a]" style={{ backgroundColor: 'var(--color-gold)' }} />
            <span className="font-sans">原地转身</span>
          </span>
          {hasCteOverlay && (
            <span className="inline-flex items-center gap-1 pl-2 border-l-2" style={{ borderColor: 'var(--border-strong)' }}>
              <span>CTE</span>
              <span className="inline-flex items-center gap-0.5"><span className="w-2 h-2 bg-[#1a1a1a]" />&lt;15</span>
              <span className="inline-flex items-center gap-0.5"><span className="w-2 h-2 bg-[#d4a843]" />35</span>
              <span className="inline-flex items-center gap-0.5"><span className="w-2 h-2 bg-[#cc0000]" />&gt;35</span>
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
            <span>{unsafeSegmentCount > 0 ? `碰擦 ${unsafeSegmentCount}段` : `+${minClearanceMm.toFixed(0)}mm`}</span>
          </span>
          <span className="inline-flex items-center gap-1" style={{ color: 'var(--cyan)' }}>
            <Activity className="w-3 h-3 shrink-0" />
            <span>{totalTravelTimeS.toFixed(1)}s</span>
          </span>
        </div>
      )}

      {/* 右侧：自适应操作组 + 缩放 + 急停 + 桌面窗口三键 */}
      <div ref={rightRef} className="flex items-center gap-1.5 shrink-0">
        {!foldActions ? (
          <>
            {isPiMode ? (
              onRequestBlackbox && (
                <button
                  onClick={onRequestBlackbox}
                  disabled={!isSerialConnected || blackboxLoading}
                  className="wb-btn text-[11px] !py-1 !px-2 whitespace-nowrap"
                  title="拉取最近一圈 MCU 黑匣子数据"
                >
                  <Database className="w-3 h-3" />
                  <span>{blackboxLoading ? '拉取中' : '黑匣子'}</span>
                </button>
              )
            ) : (
              <>
                <button
                  onClick={onToggleVisionDock}
                  className={`wb-btn text-[11px] !py-1 !px-2.5 whitespace-nowrap ${showVisionDock ? 'wb-btn-active' : ''}`}
                  title="展开/收起左侧并联 SCARA 视觉流独立栏"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>{showVisionDock ? '收起视觉' : '视觉流'}</span>
                </button>
                <button
                  onClick={onExitMonitor}
                  className="wb-btn text-[11px] !py-1 !px-2.5 whitespace-nowrap"
                  title="退出赛场监控模式 (F / Esc)"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>退出</span>
                </button>
              </>
            )}
          </>
        ) : (
          <div ref={moreMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              className="p-1.5 rounded-full border transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: moreOpen ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                color: moreOpen ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
              title="更多端侧控制（发车 / 黑匣子 / 视觉流 / 缩放 / 退出监控）"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>

            {moreOpen && (
              <div
                className="app-no-drag hud-dock absolute right-0 top-9 w-48 rounded-[4px] p-1 space-y-0.5 text-xs z-50 border"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                {!isSerialConnected && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenSerialConnect();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--accent-text)' }}
                  >
                    <Plug className="w-3.5 h-3.5" />
                    <span>连接 MCU 串口</span>
                  </button>
                )}
                {isPiMode && onSendStart && (
                  <button
                    type="button"
                    disabled={!isSerialConnected}
                    onClick={() => {
                      setMoreOpen(false);
                      onSendStart();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-hover)] disabled:opacity-40"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>一键发车 (START)</span>
                  </button>
                )}
                {isPiMode && onRequestBlackbox && (
                  <button
                    type="button"
                    disabled={!isSerialConnected || blackboxLoading}
                    onClick={() => {
                      setMoreOpen(false);
                      onRequestBlackbox();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-hover)] disabled:opacity-40"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span>读取 MCU 黑匣子</span>
                  </button>
                )}
                {!isPiMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onToggleVisionDock();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-hover)]"
                    style={{ color: showVisionDock ? 'var(--accent-text)' : 'var(--text-primary)' }}
                  >
                    <Video className="w-3.5 h-3.5" />
                    <span>{showVisionDock ? '收起视觉流' : '展开视觉流'}</span>
                  </button>
                )}
                {!showZoomInline && onZoomIn && onZoomOut && onResetZoom && (
                  <div
                    className="px-2.5 py-1.5 rounded-xl flex items-center justify-between font-mono-num text-[11px]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <span className="font-sans">界面缩放</span>
                    <div className="inline-flex items-center gap-1">
                      <button type="button" onClick={onZoomOut} className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)]">-</button>
                      <button type="button" onClick={onResetZoom} className="px-1">{uiScalePercent}%</button>
                      <button type="button" onClick={onZoomIn} className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)]">+</button>
                    </div>
                  </div>
                )}
                {onCycleTheme && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onCycleTheme();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <ThemeIcon className="w-3.5 h-3.5" />
                    <span>切换深/浅色主题</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onExitMonitor();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>退出监控模式 (F)</span>
                </button>
              </div>
            )}
          </div>
        )}

        {showZoomInline && onZoomIn && onZoomOut && onResetZoom && (
          <div
            className="inline-flex items-center px-1 py-0.5 border-2 gap-0.5 font-mono-num text-[10px]"
            style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
            title="全局界面缩放（Ctrl+滚轮 / Ctrl+= / Ctrl+- / Ctrl+0）"
          >
            <button
              type="button"
              onClick={onZoomOut}
              className="w-5 h-5 flex items-center justify-center hover:bg-[var(--bg-hover)] hover:text-[#1a1a1a]"
              title="缩小界面"
            >
              -
            </button>
            <button
              type="button"
              onClick={onResetZoom}
              className="px-1 hover:bg-[var(--bg-hover)] hover:text-[#1a1a1a] min-w-[32px] text-center font-black"
              style={{ color: uiScalePercent !== 100 ? 'var(--accent-text)' : 'var(--text-primary)' }}
              title="重置为 100%"
            >
              {uiScalePercent}%
            </button>
            <button
              type="button"
              onClick={onZoomIn}
              className="w-5 h-5 flex items-center justify-center hover:bg-[var(--bg-hover)] hover:text-[#1a1a1a]"
              title="放大界面"
            >
              +
            </button>
            {onCycleTheme && (
              <button
                type="button"
                onClick={onCycleTheme}
                className="w-5 h-5 flex items-center justify-center border-l-2 hover:bg-[var(--bg-hover)] hover:text-[#1a1a1a] ml-0.5 pl-0.5"
                style={{ borderColor: 'var(--border-strong)' }}
                title="切换深/浅色主题"
              >
                <ThemeIcon className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {isPiMode && !isDesktop && (
          <button
            type="button"
            onClick={toggleBrowserFullscreen}
            className="wb-btn !py-1 !px-2 text-[10.5px] whitespace-nowrap shrink-0"
            title={
              isDomFullscreen
                ? '退出全屏 (F11 / Esc)'
                : isWindowFullscreen
                  ? '当前已是窗口管理器全屏（外接键盘按 F11 退出）'
                  : '进入真全屏吃满 1024×600 屏'
            }
          >
            {isDomFullscreen || isWindowFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span>
              {isDomFullscreen ? '退全屏' : isWindowFullscreen ? 'F11 退全屏' : '全屏'}
            </span>
          </button>
        )}

        <button
          onClick={onEmergencyStop}
          className={`wb-btn wb-btn-danger con-angle-pos3 ${isPiMode ? 'text-[11px] !py-1 !px-2.5' : 'text-xs !px-3'} font-mono-num whitespace-nowrap`}
          title="紧急制动 E-STOP（最高优先级）"
        >
          <ConEstopIcon className="w-4 h-4" />
          <span>E-STOP</span>
        </button>

        {isDesktop && window.gcDesktop && (
          <div
            className="app-no-drag inline-flex items-center ml-0.5 pl-1.5 border-l-2 gap-0.5"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <button
              type="button"
              onClick={() => window.gcDesktop?.minimize()}
              className="w-7 h-7 flex items-center justify-center transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--color-ink)]"
              style={{ color: 'var(--text-primary)' }}
              title="最小化"
            >
              <ConWinMinIcon className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => window.gcDesktop?.toggleMaximize().then(setIsMaximized)}
              className="w-7 h-7 flex items-center justify-center transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--color-ink)]"
              style={{ color: 'var(--text-primary)' }}
              title={isMaximized ? '向下还原窗口' : '最大化窗口'}
            >
              {isMaximized ? <ConWinRestoreIcon className="w-3.5 h-3.5" /> : <ConWinMaxIcon className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => window.gcDesktop?.close()}
              className="w-7 h-7 flex items-center justify-center transition-colors hover:bg-[var(--color-poster-red)] hover:text-[var(--color-aged-paper)]"
              style={{ color: 'var(--text-primary)' }}
              title="关闭桌面客户端"
            >
              <ConWinCloseIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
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
  onOpenSerialConnect?: () => void;
  visionHealth?: VisionHealthResponse | null;
  visionOnline?: boolean;
}

/**
 * 赛场监控 HUD 右侧仪表板（纯 MCU USB/串口真实数据驱动，零模拟假数据）
 * 数据源：STM32H7 10Hz TELEMETRY + TASK_CODE/QR_RESULT + GRABBED/PLACED + /api/vision/health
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
  onOpenSerialConnect,
  visionHealth = null,
  visionOnline = false,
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

  const renderBatchRow = (title: string, tag: string, groupA: number[], groupB: number[]) => (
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
      <div className="grid grid-cols-2 gap-1.5">
        <div
          className="py-1.5 px-2 rounded-xl border flex items-center justify-between gap-1"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[10px] font-semibold shrink-0" style={{ color: 'var(--text-muted)' }}>
            物块
          </span>
          <div className="flex items-center gap-1">
            {groupA.map((cid, idx) => {
              const key = String(cid);
              const colorHex = COLOR_CODE[key] ?? '#64748b';
              const colorName = COLOR_MAP[key] ?? `色${cid}`;
              return (
                <span
                  key={idx}
                  className="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold font-mono-num shadow-sm border border-white/25"
                  style={{
                    backgroundColor: colorHex,
                    color: key === '2' ? '#0b0e14' : '#ffffff',
                  }}
                  title={`物块颜色：${colorName}`}
                >
                  {cid}
                </span>
              );
            })}
          </div>
        </div>

        <div
          className="py-1.5 px-2 rounded-xl border flex items-center justify-between gap-1"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[10px] font-semibold shrink-0" style={{ color: 'var(--text-muted)' }}>
            位号
          </span>
          <div className="flex items-center gap-1">
            {groupB.map((posId, idx) => (
              <span
                key={idx}
                className="w-6 h-6 rounded-md flex items-center justify-center text-[11px] font-bold font-mono-num border"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
                title={`目标位号 #${posId}（非颜色定义）`}
              >
                {posId}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <aside
      className="w-[320px] xl:w-[376px] h-full min-h-0 shrink-0 border-l flex flex-col overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* 主监控数据区（全部来自 MCU USB/串口实时帧，内部独立滚动，底部动作栏常驻吸底） */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
        {/* 01 · 当前任务码（仅消费 MCU TASK_CODE / QR_RESULT 上报） */}
        <div className="wb-card hud-corners p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="ef-tag">01</span>
              <QrCode className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-text)' }} />
              <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                当前任务码 (二维码串口)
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
              等待二维码模块串口 (ASCII 9600) 或外部推送 2027 四组任务码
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
                <Target className="w-3 h-3 shrink-0" />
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
        </div>

        {/* 04 · 视觉程序实时结果（低频轮询 /api/vision/health，不开视频流也能看状态） */}
        <div className="wb-card p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="ef-tag">04</span>
              <Video className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--cyan)' }} />
              <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                并联 SCARA 视觉实时结果
              </span>
            </div>
          </div>
          <VisionRealtimeStatsBlock health={visionHealth} online={visionOnline} compact />
        </div>
      </div>

      {/* 底部常驻吸底动作区：高缩放/矮屏下发车、读黑匣子与串口连接永不滚出视野 */}
      <div
        className="shrink-0 p-2.5 border-t space-y-1.5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="grid grid-cols-2 gap-1.5">
          {!isSerialConnected && onOpenSerialConnect ? (
            <button
              onClick={onOpenSerialConnect}
              className="col-span-2 wb-btn wb-btn-primary text-[11px] !py-1.5"
              title="前往实车联调页连接 STM32H7"
            >
              <Plug className="w-3 h-3" />
              <span>连接 STM32H7 串口</span>
            </button>
          ) : (
            <>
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
            </>
          )}
        </div>

        {blackbox?.valid && blackbox.segs.length > 0 && (
          <div
            className="px-2 py-1 rounded-lg border text-[10px] font-mono-num flex items-center justify-between"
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
    </aside>
  );
};

/**
 * PC 赛场监控模式左侧独立视觉流停靠栏（宽屏并排，窄屏/高缩放自动转为滑出抽屉，绝不挤爆场地画布）
 */
export const VisionMonitorDock: React.FC<{
  visible: boolean;
  visionUrl: string;
  visionHealth?: VisionHealthResponse | null;
  visionOnline?: boolean;
  onClose: () => void;
}> = ({ visible, visionUrl, visionHealth = null, visionOnline = false, onClose }) => {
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
      className="w-[290px] xl:w-[330px] shrink-0 border-r flex flex-col overflow-hidden select-none max-xl:fixed max-xl:top-12 max-xl:bottom-0 max-xl:left-0 max-xl:z-40 max-xl:shadow-2xl"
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
              src={getVisionStreamUrl(visionUrl, viewType, 20, 75)}
              alt="并联 SCARA 视觉处理画面"
              onError={() => setImgError(true)}
              className="w-full h-full object-contain"
            />
          )}
        </div>

        {/* 实时视觉处理结果摘要 */}
        <VisionRealtimeStatsBlock health={visionHealth} online={visionOnline} compact />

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
