import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Activity,
  ClipboardList,
  Cpu,
  Download,
  FileCode2,
  FolderOpen,
  GitCompareArrows,
  Laptop,
  Maximize2,
  Minus,
  Monitor,
  Moon,
  MoreHorizontal,
  OctagonAlert,
  QrCode,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
  Sun,
  Terminal,
  Video,
  Wifi,
  Usb,
  BookOpen,
  AppWindow,
  X,
} from 'lucide-react';
import { DesktopAppMeta, isElectronDesktop, ParkingId, SerialTransportMode, TelemetryState, WorkbenchRole } from '../../types';
import { FW_CFG } from '../../core/constants';
import { Theme } from '../../hooks/useTheme';

interface TopBarProps {
  workbenchRole: WorkbenchRole;
  onWorkbenchRoleChange: (role: WorkbenchRole) => void;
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
  onOpenPreflight: () => void;
  onOpenPlaybook?: () => void;
  isRouteDirty?: boolean;
  onExportHeader: () => void;
  onExportJson: () => void;
  onImportJsonClick: () => void;
  onEmergencyStop: () => void;
  canInstallPwa?: boolean;
  onInstallPwa?: () => void;
  desktopMeta?: DesktopAppMeta | null;
  uiScalePercent?: number;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetZoom?: () => void;
}

const TopBar: React.FC<TopBarProps> = ({
  workbenchRole,
  onWorkbenchRoleChange,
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
  onOpenPreflight,
  onOpenPlaybook,
  isRouteDirty = false,
  onExportHeader,
  onExportJson,
  onImportJsonClick,
  onEmergencyStop,
  canInstallPwa,
  onInstallPwa,
  desktopMeta,
  uiScalePercent = 100,
  onZoomIn,
  onZoomOut,
  onResetZoom,
}) => {
  const isDesktop = isElectronDesktop();
  const [isMaximized, setIsMaximized] = useState(false);
  const [collapseLevel, setCollapseLevel] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [measureTick, setMeasureTick] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);

  const headerRef = useRef<HTMLElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const lastHeaderWidthRef = useRef<number>(0);

  useEffect(() => {
    if (!isDesktop || !window.gcDesktop) return;
    window.gcDesktop.isMaximized().then(setIsMaximized).catch(() => {});
    return window.gcDesktop.onMaximizedChange(setIsMaximized);
  }, [isDesktop]);

  // 监听顶栏实际像素宽度变化（支持窗口缩放与 75%~150% 全局缩放）
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const onResize = () => {
      const w = header.clientWidth;
      if (Math.abs(w - lastHeaderWidthRef.current) > 2) {
        const grew = w > lastHeaderWidthRef.current;
        lastHeaderWidthRef.current = w;
        if (grew) {
          setCollapseLevel(0);
        }
        setMeasureTick((t) => t + 1);
      }
    };
    lastHeaderWidthRef.current = header.clientWidth;
    const ro = new ResizeObserver(onResize);
    ro.observe(header);
    window.addEventListener('resize', onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // 动态内容增减（如串口在线徽章、PWA 按钮、桌面 LAN 地址）时重新测算最优级别
  useEffect(() => {
    setCollapseLevel(0);
    setMeasureTick((t) => t + 1);
  }, [isSerialConnected, canInstallPwa, unsafeSegmentCount, desktopMeta?.lanUrls?.length]);

  // 绘制前同步检测实际 DOM 溢出并逐级收敛（0 -> 4），彻底杜绝互压与截断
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
    if (collapseLevel < 2 && moreOpen) {
      setMoreOpen(false);
    }
  }, [collapseLevel, moreOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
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

  const isLowBatt = isSerialConnected && telemetry.busVoltage > 1 && telemetry.busVoltage < FW_CFG.LOW_BATTERY_V;
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;

  const showCenterSearch = collapseLevel === 0;
  const showSubtitle = collapseLevel === 0;
  const showRoleText = collapseLevel < 3;
  const showRoleFullText = collapseLevel === 0;
  const showParkingAngle = collapseLevel === 0;
  const showBrandText = collapseLevel < 3;
  const foldSecondaryTools = collapseLevel >= 2;
  const showMetricPill = collapseLevel < 4;
  const showExportLabel = collapseLevel < 4;
  const hasSecondaryActive = showVideo || showLogs || logCount > 0;

  return (
    <header
      ref={headerRef}
      className={`h-12 shrink-0 px-3 border-b flex items-center justify-between gap-2 select-none z-30 ${isDesktop ? 'app-drag' : ''}`}
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
        backdropFilter: 'var(--dock-blur)',
      }}
    >
      {/* 左侧：品牌标识 + 双端模式 + 启停区切换 + 关键物理遥测胶囊 */}
      <div ref={leftRef} className="flex items-center gap-2 min-w-0 overflow-hidden">
        <div
          className="flex items-center gap-2 shrink-0"
          title={
            desktopMeta && desktopMeta.lanUrls.length > 0
              ? `SZTU 工创工作室 · 桌面地面站 v${desktopMeta.version} · 局域网同屏地址: ${desktopMeta.lanUrls.join(' / ')}`
              : 'SZTU 工创工作室 · GC-2027 自主物流底盘工作台'
          }
        >
          <div
            className="h-8 px-2 rounded-xl border flex items-center justify-center shadow-sm bg-[rgba(39,85,197,0.09)] border-[rgba(39,85,197,0.28)] dark:bg-[rgba(255,208,31,0.12)] dark:border-[rgba(255,208,31,0.40)]"
          >
            <img
              src="/studio-logo-gold.png"
              alt="工创 SZTU"
              draggable={false}
              className="hidden dark:block h-[21px] w-auto select-none"
            />
            <img
              src="/studio-logo-blue.png"
              alt="工创 SZTU"
              draggable={false}
              className="block dark:hidden h-[21px] w-auto select-none"
            />
          </div>
          {showBrandText && (
            <div className="leading-tight whitespace-nowrap">
              <div className="text-[12px] font-bold tracking-tight flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                <span>GC-2027 物流底盘</span>
                <span className="ef-tag">{isDesktop ? 'DESKTOP' : 'HUD'}</span>
              </div>
              {showSubtitle && (
                <div className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                  {desktopMeta && desktopMeta.lanUrls.length > 0
                    ? `LAN ${desktopMeta.lanUrls[0].replace(/^https?:\/\//, '')}`
                    : '2.40m · 右手系 · S曲线+PP'}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 双端模式胶囊切换：PC 调试端 vs Raspberry Pi 端侧 */}
        <div className="wb-segmented shrink-0" title="切换上位机运行形态（支持 ?mode=pi / ?mode=pc 持久化）">
          <button
            onClick={() => onWorkbenchRoleChange('pc')}
            className={`wb-seg-btn !py-0.5 !px-2 ${workbenchRole === 'pc' ? 'active' : ''}`}
            title="PC 调试端：全功能路线编辑 + DAPLink 无线串口 921600 固化 Flash + 黑匣子定量表"
          >
            <Laptop className="w-3 h-3" />
            {showRoleText && <span>{showRoleFullText ? 'PC 调试' : 'PC'}</span>}
          </button>
          <button
            onClick={() => onWorkbenchRoleChange('pi')}
            className={`wb-seg-btn !py-0.5 !px-2 ${workbenchRole === 'pi' ? 'active' : ''}`}
            title="Raspberry Pi 端侧：精简高对比大屏竞赛 HUD，默认 WS 桥接与低功耗渲染"
          >
            <Cpu className="w-3 h-3" />
            {showRoleText && <span>{showRoleFullText ? 'Pi 端侧' : 'Pi'}</span>}
          </button>
        </div>

        {/* Apple 胶囊启停区段切 */}
        <div className="wb-segmented shrink-0">
          <button
            onClick={() => onStartParkingChange('parking1')}
            className={`wb-seg-btn !py-0.5 !px-2 ${startParking === 'parking1' ? 'active' : ''}`}
            title="右下角 300×300mm 启停框居中 (2.25, 0.15)m，初始朝向 180°"
          >
            {showParkingAngle ? 'P1 180°' : 'P1'}
          </button>
          <button
            onClick={() => onStartParkingChange('parking2')}
            className={`wb-seg-btn !py-0.5 !px-2 ${startParking === 'parking2' ? 'active' : ''}`}
            title="左下角 300×300mm 启停框居中 (0.15, 0.15)m，初始朝向 180°（与 P1 完全镜像对称）"
          >
            {showParkingAngle ? 'P2 180°' : 'P2'}
          </button>
        </div>

        {/* 核心规划指标一体化遥测药丸 */}
        {showMetricPill && (
          <div
            className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border font-mono-num text-[11px] shrink-0 whitespace-nowrap"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            title={`全赛程里程 ${totalLengthM.toFixed(2)}m · 纯运动 ${totalTravelTimeS.toFixed(2)}s（含停留 ${totalTimeS.toFixed(1)}s）· 最小安全净空 ${minClearanceMm.toFixed(1)}mm`}
          >
            <span>{totalLengthM.toFixed(2)}m</span>
            <span style={{ color: 'var(--border-strong)' }}>·</span>
            <span className="inline-flex items-center gap-1" style={{ color: 'var(--cyan)' }}>
              <Activity className="w-3 h-3" />
              {totalTravelTimeS.toFixed(1)}s
            </span>
            <span style={{ color: 'var(--border-strong)' }}>·</span>
            <span
              className="inline-flex items-center gap-1 font-semibold"
              style={{
                color:
                  unsafeSegmentCount > 0
                    ? 'var(--danger)'
                    : minClearanceMm < 20
                      ? 'var(--warning)'
                      : 'var(--success)',
              }}
            >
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
        )}
      </div>

      {/* 中部：现代命令面板触发胶囊（空间充足时展开，空间收紧自动收为右上放大镜图标） */}
      {showCenterSearch && (
        <button
          onClick={onOpenCommandPalette}
          className="flex items-center gap-2 px-3 py-1.5 rounded-full border text-[11px] transition-colors cursor-pointer max-w-[210px] shrink-0 whitespace-nowrap"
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
      )}

      {/* 右侧：连接状态 + 文件导出 + 自适应工具组 + 常驻 E-STOP */}
      <div ref={rightRef} className="flex items-center gap-1.5 shrink-0">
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

        {!isDesktop && canInstallPwa && onInstallPwa && (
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
            className="wb-btn wb-btn-primary text-[11px] !py-1 !px-2.5 relative whitespace-nowrap"
            title={
              isRouteDirty
                ? '当前路线自上次固化 Flash / 导出 .h 后已改动（未同步）· 点击一键导出 chassis_preset_route.h'
                : '一键导出固件 chassis_preset_route.h'
            }
          >
            <FileCode2 className="w-3.5 h-3.5" />
            {showExportLabel ? <span>导出 .h</span> : <Download className="w-3 h-3" />}
            {isRouteDirty && (
              <span
                className="w-1.5 h-1.5 rounded-full inline-block"
                style={{ backgroundColor: '#f59e0b' }}
                title="未同步"
              />
            )}
          </button>
        </div>

        {/* 自适应功能图标胶囊组（空间不足时自动将次要图标收纳进 ⋯ 下拉菜单，绝不裁切挤压） */}
        <div
          className="inline-flex items-center gap-0.5 p-0.5 rounded-full border"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
        >
          {!showCenterSearch && (
            <button
              onClick={onOpenCommandPalette}
              className="p-1.5 rounded-full transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--accent-text)' }}
              title="打开快速命令面板 (Ctrl+K)"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={onOpenPreflight}
            className="p-1.5 rounded-full transition-colors hover:bg-[var(--bg-hover)] relative"
            style={{ color: isRouteDirty ? 'var(--warning)' : 'var(--text-secondary)' }}
            title="多路线组横向对比 · Ghost 叠画 · 赛前 3 秒一键体检"
          >
            <GitCompareArrows className="w-3.5 h-3.5" />
            {isRouteDirty && (
              <span
                className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: 'var(--warning)' }}
              />
            )}
          </button>
          {onOpenPlaybook && (
            <button
              onClick={onOpenPlaybook}
              className="p-1.5 rounded-full transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--cyan)' }}
              title="赛程工作点剧本总表（初赛预设 / 决赛任意变题 / task_word / SCARA 联动）"
            >
              <ClipboardList className="w-3.5 h-3.5" />
            </button>
          )}

          {!foldSecondaryTools ? (
            <>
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
            </>
          ) : (
            <div ref={moreMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                className="relative p-1.5 rounded-full transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  color: moreOpen || hasSecondaryActive ? 'var(--accent-text)' : 'var(--text-secondary)',
                  backgroundColor: moreOpen ? 'var(--accent-soft)' : undefined,
                }}
                title="更多工具（任务码 / 视觉画面 / 协议速查 / 串口日志 / 全屏监控）"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
                {hasSecondaryActive && (
                  <span
                    className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: 'var(--cyan)' }}
                  />
                )}
              </button>

              {moreOpen && (
                <div
                  className="app-no-drag hud-dock absolute right-0 top-10 w-48 rounded-2xl p-1.5 space-y-0.5 text-xs z-50 border"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenTaskScore();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-hover)] transition-colors"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <QrCode className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
                    <span>任务码与计分</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenVideo();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl flex items-center justify-between hover:bg-[var(--bg-hover)] transition-colors"
                    style={{ color: showVideo ? 'var(--accent-text)' : 'var(--text-primary)' }}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Video className="w-3.5 h-3.5" />
                      <span>视觉画面与调参</span>
                    </span>
                    {showVideo && <span className="text-[10px] font-mono-num">ON</span>}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenProtocol();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-hover)] transition-colors"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <BookOpen className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
                    <span>JSON 协议速查</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onToggleLogs();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl flex items-center justify-between hover:bg-[var(--bg-hover)] transition-colors"
                    style={{ color: showLogs ? 'var(--accent-text)' : 'var(--text-primary)' }}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Terminal className="w-3.5 h-3.5" />
                      <span>底部串口日志</span>
                    </span>
                    {logCount > 0 && (
                      <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--cyan)' }}>
                        {logCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onEnterMonitorMode();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-hover)] transition-colors"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <Maximize2 className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
                    <span>全屏监控模式 (F)</span>
                  </button>
                </div>
              )}
            </div>
          )}
          {onZoomIn && onZoomOut && onResetZoom && (
            <div
              className="inline-flex items-center px-1 mx-0.5 border-x gap-0.5 font-mono-num text-[10px]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              title="全局界面缩放（支持 Ctrl+滚轮 或 Ctrl+= / Ctrl+- / Ctrl+0）"
            >
              <button
                type="button"
                onClick={onZoomOut}
                className="w-5 h-5 rounded-full flex items-center justify-center hover:bg-[var(--bg-hover)]"
                title="缩小界面 (Ctrl -)"
              >
                -
              </button>
              <button
                type="button"
                onClick={onResetZoom}
                className="px-1 rounded hover:bg-[var(--bg-hover)] min-w-[34px] text-center"
                style={{ color: uiScalePercent !== 100 ? 'var(--accent-text)' : 'var(--text-secondary)' }}
                title="点击重置为 100% (Ctrl 0)"
              >
                {uiScalePercent}%
              </button>
              <button
                type="button"
                onClick={onZoomIn}
                className="w-5 h-5 rounded-full flex items-center justify-center hover:bg-[var(--bg-hover)]"
                title="放大界面 (Ctrl +)"
              >
                +
              </button>
            </div>
          )}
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

        {/* Electron 原生无边框窗口控制三键 */}
        {isDesktop && window.gcDesktop && (
          <div
            className="app-no-drag inline-flex items-center ml-0.5 pl-1.5 border-l gap-0.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => window.gcDesktop?.minimize()}
              className="w-7 h-7 rounded-lg flex items-center justify-center transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
              title="最小化"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => window.gcDesktop?.toggleMaximize().then(setIsMaximized)}
              className="w-7 h-7 rounded-lg flex items-center justify-center transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
              title={isMaximized ? '还原窗口' : '最大化'}
            >
              <Square className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => window.gcDesktop?.close()}
              className="w-7 h-7 rounded-lg flex items-center justify-center transition-colors hover:bg-[#e11d48] hover:text-white"
              style={{ color: 'var(--text-secondary)' }}
              title="关闭桌面客户端"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};

export default TopBar;
