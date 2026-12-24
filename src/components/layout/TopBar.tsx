import React from 'react';
import {
  Activity,
  Download,
  FileCode2,
  FolderOpen,
  Maximize2,
  Monitor,
  Moon,
  OctagonAlert,
  QrCode,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Terminal,
  Video,
  Wifi,
  Usb,
  BookOpen,
  AppWindow,
} from 'lucide-react';
import { ParkingId, SerialTransportMode, TelemetryState } from '../../types';
import { FW_CFG } from '../../core/constants';
import { Theme } from '../../hooks/useTheme';

interface TopBarProps {
  startParking: ParkingId;
  onStartParkingChange: (p: ParkingId) => void;
  totalLengthM: number;
  totalTravelTimeS: number;
  totalTimeS: number;
  minClearanceMm: number;
  unsafeSegmentCount: number;
  telemetry: TelemetryState;
  isSerialConnected: boolean;
  transportMode: SerialTransportMode;
  theme: Theme;
  onCycleTheme: () => void;
  showLogs: boolean;
  showVideo: boolean;
  logCount: number;
  onToggleLogs: () => void;
  onOpenCommandPalette: () => void;
  onEnterMonitorMode: () => void;
  onOpenTaskScore: () => void;
  onOpenVideo: () => void;
  onOpenProtocol: () => void;
  onExportHeader: () => void;
  onExportJson: () => void;
  onImportJsonClick: () => void;
  onEmergencyStop: () => void;
  canInstallPwa?: boolean;
  onInstallPwa?: () => void;
}

const TopBar: React.FC<TopBarProps> = ({
  startParking,
  onStartParkingChange,
  totalLengthM,
  totalTravelTimeS,
  totalTimeS,
  minClearanceMm,
  unsafeSegmentCount,
  telemetry,
  isSerialConnected,
  transportMode,
  theme,
  onCycleTheme,
  showLogs,
  showVideo,
  logCount,
  onToggleLogs,
  onOpenCommandPalette,
  onEnterMonitorMode,
  onOpenTaskScore,
  onOpenVideo,
  onOpenProtocol,
  onExportHeader,
  onExportJson,
  onImportJsonClick,
  onEmergencyStop,
  canInstallPwa,
  onInstallPwa,
}) => {
  const isLowBatt = isSerialConnected && telemetry.busVoltage > 1 && telemetry.busVoltage < FW_CFG.LOW_BATTERY_V;
  const clearanceClass =
    unsafeSegmentCount > 0
      ? 'wb-badge-danger'
      : minClearanceMm < 20
        ? 'wb-badge-warning'
        : 'wb-badge-success';

  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;

  return (
    <header
      className="h-12 shrink-0 px-3 border-b flex items-center justify-between gap-2.5 select-none z-30"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
        backdropFilter: 'var(--dock-blur)',
      }}
    >
      {/* 左侧：品牌标识 + 启停区胶囊切换 + 关键物理遥测胶囊 */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div
            className="w-7 h-7 rounded-xl flex items-center justify-center font-mono-num font-bold text-xs shadow-sm"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            H7
          </div>
          <div className="leading-tight hidden sm:block">
            <div className="text-[12px] font-bold tracking-tight flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
              <span>GC-2027 物流底盘</span>
              <span className="ef-tag">HUD</span>
            </div>
            <div className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
              2.40m · 右手系 · S曲线+PP
            </div>
          </div>
        </div>

        {/* Apple 胶囊启停区段切 */}
        <div className="wb-segmented shrink-0">
          <button
            onClick={() => onStartParkingChange('parking1')}
            className={`wb-seg-btn !py-0.5 !px-2.5 ${startParking === 'parking1' ? 'active' : ''}`}
            title="右下角 300×300mm 启停框居中 (2.25, 0.15)m，初始朝向 180°"
          >
            P1 180°
          </button>
          <button
            onClick={() => onStartParkingChange('parking2')}
            className={`wb-seg-btn !py-0.5 !px-2.5 ${startParking === 'parking2' ? 'active' : ''}`}
            title="左下角 300×300mm 启停框基准 (0.18, 0.15)m，初始朝向 180°（与 P1 单侧扫码一致）"
          >
            P2 180°
          </button>
        </div>

        {/* 核心规划指标 */}
        <div className="hidden xl:flex items-center gap-1.5 font-mono-num">
          <span className="wb-badge">{totalLengthM.toFixed(2)}m</span>
          <span
            className="wb-badge wb-badge-cyan"
            title={`8段纯运动耗时 ${totalTravelTimeS.toFixed(2)}s（含停留总计 ${totalTimeS.toFixed(1)}s）`}
          >
            <Activity className="w-3 h-3" />
            {totalTravelTimeS.toFixed(1)}s
          </span>
          <span className={`wb-badge ${clearanceClass}`}>
            {unsafeSegmentCount > 0 ? (
              <ShieldAlert className="w-3 h-3" />
            ) : (
              <ShieldCheck className="w-3 h-3" />
            )}
            {unsafeSegmentCount > 0
              ? `碰擦 ${unsafeSegmentCount}段`
              : `+${minClearanceMm.toFixed(0)}mm`}
          </span>
        </div>
      </div>

      {/* 中部：现代命令面板触发胶囊 (Ctrl+K) */}
      <button
        onClick={onOpenCommandPalette}
        className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-full border text-[11px] transition-colors cursor-pointer max-w-[230px]"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-muted)',
        }}
        title="打开快速命令面板 (Ctrl+K)"
      >
        <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
        <span className="truncate">命令 / 切段 / 档位…</span>
        <kbd
          className="font-mono-num text-[10px] px-1.5 py-0.5 rounded-full border ml-1 shrink-0"
          style={{
            borderColor: 'var(--border-strong)',
            color: 'var(--text-secondary)',
            backgroundColor: 'var(--bg-surface)',
          }}
        >
          Ctrl K
        </kbd>
      </button>

      {/* 右侧：连接状态 + 文件导出 + 紧凑图标工具组 + 常驻 E-STOP */}
      <div className="flex items-center gap-1.5 shrink-0">
        {isSerialConnected && (
          <span
            className={`wb-badge font-mono-num ${isLowBatt ? 'wb-badge-danger' : 'wb-badge-success'}`}
            title={transportMode === 'ws-bridge' ? '通过远程 WS 串口桥连接 STM32H7' : '本机 USB-CDC 连接 STM32H7'}
          >
            <span
              className="w-1.5 h-1.5 rounded-full hud-pulse-dot"
              style={{ backgroundColor: isLowBatt ? 'var(--danger)' : 'var(--success)' }}
            />
            {transportMode === 'ws-bridge' ? <Wifi className="w-3 h-3" /> : <Usb className="w-3 h-3" />}
            {telemetry.busVoltage > 0 ? `${telemetry.busVoltage.toFixed(2)}V` : '在线'}
          </span>
        )}

        {canInstallPwa && onInstallPwa && (
          <button
            onClick={onInstallPwa}
            className="wb-btn wb-btn-cyan text-[11px] !px-2.5"
            title="将此工作台安装为独立桌面 PWA 应用"
          >
            <AppWindow className="w-3.5 h-3.5" />
            <span className="hidden md:inline">安装应用</span>
          </button>
        )}

        {/* JSON / .h 导出组 */}
        <div
          className="inline-flex items-center gap-1 p-0.5 rounded-full border"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
        >
          <button
            onClick={onImportJsonClick}
            className="p-1.5 rounded-full hover:opacity-80 transition-colors"
            style={{ color: 'var(--text-secondary)' }}
            title="导入 route_config.json"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onExportJson}
            className="p-1.5 rounded-full hover:opacity-80 transition-colors"
            style={{ color: 'var(--text-secondary)' }}
            title="保存 route_config.json"
          >
            <Save className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onExportHeader}
            className="wb-btn wb-btn-primary text-[11px] !py-1 !px-2.5"
            title="一键导出固件 chassis_preset_route.h"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">导出 .h</span>
            <Download className="w-3 h-3 sm:hidden" />
          </button>
        </div>

        {/* 次要功能图标胶囊组 */}
        <div
          className="hidden md:inline-flex items-center gap-0.5 p-0.5 rounded-full border"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
        >
          <button
            onClick={onOpenTaskScore}
            className="p-1.5 rounded-full transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            title="任务码解析与计分"
          >
            <QrCode className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenVideo}
            className="p-1.5 rounded-full transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              color: showVideo ? 'var(--accent-text)' : 'var(--text-secondary)',
              backgroundColor: showVideo ? 'var(--accent-soft)' : undefined,
            }}
            title="视觉处理画面与远程 LAB/圆环调参"
          >
            <Video className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenProtocol}
            className="p-1.5 rounded-full transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            title="STM32H7 JSON 协议速查"
          >
            <BookOpen className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onToggleLogs}
            className="relative p-1.5 rounded-full transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              color: showLogs ? 'var(--accent)' : 'var(--text-secondary)',
              backgroundColor: showLogs ? 'var(--accent-soft)' : undefined,
            }}
            title="展开/折叠底部串口日志 (L)"
          >
            <Terminal className="w-3.5 h-3.5" />
            {logCount > 0 && (
              <span
                className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full"
                style={{ backgroundColor: 'var(--cyan)' }}
              />
            )}
          </button>
          <button
            onClick={onEnterMonitorMode}
            className="p-1.5 rounded-full transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            title="进入全屏比赛监控 HUD 模式 (F)"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onCycleTheme}
            className="p-1.5 rounded-full transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            title={`切换主题（当前: ${theme === 'dark' ? '深色' : theme === 'light' ? '浅色' : '跟随系统'}）`}
          >
            <ThemeIcon className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 全局常驻航空级急停 */}
        <button
          onClick={onEmergencyStop}
          className="wb-btn wb-btn-danger text-[11px] !px-3 font-mono-num tracking-wide"
          title="最高优先级发送 EMERGENCY_STOP 并终止联调"
        >
          <OctagonAlert className="w-3.5 h-3.5" />
          <span>E-STOP</span>
        </button>
      </div>
    </header>
  );
};

export default TopBar;
