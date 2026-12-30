import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Crosshair,
  Download,
  Eye,
  HardDriveDownload,
  Link2,
  Pipette,
  Radar,
  RefreshCw,
  Video,
  Wifi,
  X,
} from 'lucide-react';
import ConSelect from '../../components/ui/ConSelect';
import {
  DiscoveredLanDevice,
  getVisionStreamUrl,
  VisionHealthResponse,
  VisionPreviewMode,
  VisionViewType,
} from '../../core/visionClient';

const SOURCE_LABELS: Record<string, string> = {
  'udp-beacon': 'UDP信标',
  arp: 'ARP',
  mdns: 'mDNS',
  'tcp-subnet': 'TCP全网',
  hint: '历史',
  local: '本机',
  'client-fallback': '降级探测',
};

interface CameraDevice {
  deviceId: string;
  label: string;
}

export type VideoSourceMode = 'remote' | 'local';

interface VisionStreamStageProps {
  sourceMode: VideoSourceMode;
  onSourceModeChange: (mode: VideoSourceMode) => void;
  visionUrl: string;
  onVisionUrlChange: (url: string) => void;
  connected: boolean;
  connecting: boolean;
  discovering?: boolean;
  remoteError: string;
  streamNonce: number;
  viewType: VisionViewType;
  onViewTypeChange: (view: VisionViewType) => void;
  previewMode: VisionPreviewMode;
  onPreviewModeChange: (mode: VisionPreviewMode) => void;
  showCrosshair: boolean;
  onToggleCrosshair: () => void;
  health: VisionHealthResponse | null;
  capturing: boolean;
  onConnectRemote: () => void;
  onDiscoverRemote?: () => void;
  discoveredDevices?: DiscoveredLanDevice[];
  currentBridgeUrl?: string;
  onSelectDeviceVision?: (device: DiscoveredLanDevice) => void;
  onApplyDeviceBridge?: (device: DiscoveredLanDevice) => void;
  onDismissDiscovered?: () => void;
  onImageClick: (e: React.MouseEvent<HTMLImageElement>) => void;
  onCaptureToPi: () => void;
  onDownloadSnapshot: () => void;
}

/**
 * SCARA & 视觉独立工作台左侧 100% 视觉主舞台
 * 支持树莓派远程 MJPEG 流（原图/标注/掩膜 + 点击画面吸管采样 CLAHE-LAB + 抓拍）与本机摄像头双源
 */
export const VisionStreamStage: React.FC<VisionStreamStageProps> = ({
  sourceMode,
  onSourceModeChange,
  visionUrl,
  onVisionUrlChange,
  connected,
  connecting,
  discovering = false,
  remoteError,
  streamNonce,
  viewType,
  onViewTypeChange,
  previewMode,
  onPreviewModeChange,
  showCrosshair,
  onToggleCrosshair,
  health,
  capturing,
  onConnectRemote,
  onDiscoverRemote,
  discoveredDevices = [],
  currentBridgeUrl = '',
  onSelectDeviceVision,
  onApplyDeviceBridge,
  onDismissDiscovered,
  onImageClick,
  onCaptureToPi,
  onDownloadSnapshot,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [isLocalOn, setIsLocalOn] = useState(false);
  const [localError, setLocalError] = useState('');
  const [cameras, setCameras] = useState<CameraDevice[]>([]);
  const [selectedCamera, setSelectedCamera] = useState('');

  const stopLocalCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setIsLocalOn(false);
  }, []);

  useEffect(() => {
    if (sourceMode !== 'local') {
      stopLocalCamera();
      return;
    }
    if (cameras.length === 0 && navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          const list = devices
            .filter((d) => d.kind === 'videoinput')
            .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `摄像头 ${i + 1}` }));
          setCameras(list);
          if (list.length > 0 && !selectedCamera) setSelectedCamera(list[0].deviceId);
        })
        .catch(() => {});
    }
  }, [sourceMode, cameras.length, selectedCamera, stopLocalCamera]);

  useEffect(() => () => stopLocalCamera(), [stopLocalCamera]);

  const startLocalCamera = async (overrideDeviceId?: string) => {
    const targetId = overrideDeviceId ?? selectedCamera;
    try {
      setLocalError('');
      // 切流前先释放旧流，避免设备句柄冲突
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      const stream = await navigator.mediaDevices.getUserMedia({
        video: targetId
          ? { deviceId: { exact: targetId }, width: { ideal: 640 }, height: { ideal: 480 } }
          : { width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setIsLocalOn(true);
      }
    } catch (err: any) {
      setLocalError(`无法打开本机摄像头: ${err?.message ?? err}`);
      setIsLocalOn(false);
    }
  };

  const captureLocalScreenshot = () => {
    if (!videoRef.current || !canvasRef.current) return;
    const c = canvasRef.current;
    c.width = videoRef.current.videoWidth;
    c.height = videoRef.current.videoHeight;
    c.getContext('2d')?.drawImage(videoRef.current, 0, 0);
    const a = document.createElement('a');
    a.download = `local_cam_${Date.now()}.png`;
    a.href = c.toDataURL('image/png');
    a.click();
  };

  const target = health?.target;

  return (
    <div className="h-full min-w-0 min-h-0 flex flex-col px-3 py-2 gap-2 overflow-hidden select-none">
      {/* 顶部连接与源切换条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="ef-tag">WS-02</span>
          <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
            视觉调参 &amp; SCARA 执行验收
          </span>
          {sourceMode === 'remote' && connected && (
            <span className="wb-badge wb-badge-success font-mono-num tabular-nums text-[10px] w-[78px] justify-center whitespace-nowrap shrink-0">
              <span className="w-1.5 h-1.5 rounded-full hud-pulse-dot shrink-0" style={{ backgroundColor: 'var(--success)' }} />
              <span>{health ? `${health.fps.toFixed(1)} FPS` : 'LIVE'}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="wb-segmented">
            <button
              onClick={() => onSourceModeChange('remote')}
              className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${sourceMode === 'remote' ? 'active' : ''}`}
            >
              <Wifi className="w-3 h-3" />
              <span>树莓派流</span>
            </button>
            <button
              onClick={() => onSourceModeChange('local')}
              className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${sourceMode === 'local' ? 'active' : ''}`}
            >
              <Camera className="w-3 h-3" />
              <span>本机摄像头</span>
            </button>
          </div>
        </div>
      </div>

      {sourceMode === 'remote' ? (
        <>
          {/* 树莓派地址 + 视图/算子切换行 */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="flex items-center gap-1.5 flex-1 min-w-[220px]">
              <input
                type="text"
                value={visionUrl}
                onChange={(e) => onVisionUrlChange(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && onConnectRemote()}
                placeholder="http://192.168.1.50:8080"
                className="wb-input font-mono-num text-[11px]"
              />
              <button
                onClick={onConnectRemote}
                disabled={connecting || discovering}
                className="wb-btn wb-btn-primary text-[11px] shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${connecting ? 'animate-spin' : ''}`} />
                <span>{connected ? '重连' : '连接'}</span>
              </button>
              {onDiscoverRemote && (
                <button
                  type="button"
                  onClick={onDiscoverRemote}
                  disabled={discovering || connecting}
                  className="wb-btn wb-btn-cyan text-[11px] shrink-0"
                  title="UDP 48899 信标零延迟感知 + ARP/mDNS + TCP 64并发全网段双端口(:8080视觉/:8899串口桥)自动发现"
                >
                  <Radar className={`w-3.5 h-3.5 ${discovering ? 'animate-spin' : ''}`} />
                  <span>{discovering ? '搜寻中…' : '搜寻树莓派'}</span>
                </button>
              )}
            </div>

            <div className="wb-segmented shrink-0">
              {(
                [
                  { id: 'raw', label: '原图' },
                  { id: 'annotated', label: '标注图' },
                  { id: 'mask', label: '掩膜图' },
                ] as const
              ).map((v) => (
                <button
                  key={v.id}
                  onClick={() => onViewTypeChange(v.id)}
                  className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${viewType === v.id ? 'active' : ''}`}
                >
                  <Eye className="w-3 h-3" />
                  <span>{v.label}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <div className="wb-segmented">
                {(
                  [
                    { id: 'idle', label: '待机' },
                    { id: 'color', label: '色块' },
                    { id: 'ring', label: '圆环' },
                    { id: 'qr', label: 'QR' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    disabled={!connected}
                    onClick={() => onPreviewModeChange(m.id)}
                    className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${previewMode === m.id ? 'active' : ''}`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <button
                disabled={!connected}
                onClick={onToggleCrosshair}
                className={`wb-btn !p-1.5 ${showCrosshair ? 'wb-btn-active' : ''}`}
                title="显示/隐藏 IBVS 伺服中心准星 (320,240)"
              >
                <Crosshair className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 局域网发现设备紧凑点选条（支持多台树莓派切换 + 一键同步 :8899 远程串口桥） */}
          {discoveredDevices.length > 0 && (
            <div
              className="shrink-0 border-[2.5px] px-2.5 py-1.5 flex flex-col gap-1.5 max-h-[112px] overflow-y-auto"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                boxShadow: '2px 2px 0 var(--border-strong)',
              }}
            >
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="px-1.5 py-0.5 font-display font-black tracking-wider"
                    style={{ backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)' }}
                  >
                    LAN {discoveredDevices.length}
                  </span>
                  <span className="font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                    局域网发现设备（支持一键连视觉 / 同步远程串口桥）
                  </span>
                </div>
                {onDismissDiscovered && (
                  <button
                    type="button"
                    onClick={onDismissDiscovered}
                    className="p-0.5 hover:opacity-75"
                    style={{ color: 'var(--text-muted)' }}
                    title="收起发现清单"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-1">
                {discoveredDevices.map((dev) => {
                  const isCurrentVision = Boolean(dev.visionUrl && visionUrl.replace(/\/+$/, '') === dev.visionUrl);
                  const isCurrentBridge = Boolean(dev.bridgeUrl && currentBridgeUrl === dev.bridgeUrl);
                  const srcLabel = SOURCE_LABELS[dev.source] || dev.source;
                  return (
                    <div
                      key={`${dev.host}:${dev.visionPort}:${dev.bridgePort}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 border text-[10px] font-mono-num"
                      style={{
                        borderColor: isCurrentVision ? 'var(--color-poster-red)' : 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-app)',
                      }}
                    >
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
                          {dev.host}
                        </span>
                        {dev.hostname && (
                          <span className="truncate max-w-[110px]" style={{ color: 'var(--text-secondary)' }}>
                            {dev.hostname}
                          </span>
                        )}
                        <span className="wb-badge !text-[9px] !py-0 !px-1.5">
                          {srcLabel}
                          {dev.source !== 'udp-beacon' ? ` ${dev.latencyMs}ms` : ''}
                        </span>
                        {dev.visionOnline ? (
                          <span className="wb-badge wb-badge-success !text-[9px] !py-0 !px-1.5">
                            :{dev.visionPort} {dev.fps.toFixed(1)}FPS
                          </span>
                        ) : (
                          <span className="wb-badge wb-badge-warning !text-[9px] !py-0 !px-1.5">
                            视觉未开
                          </span>
                        )}
                        {dev.bridgeOnline && (
                          <span className="wb-badge wb-badge-cyan !text-[9px] !py-0 !px-1.5">
                            桥:{dev.bridgePort}{dev.serialOpen ? '·H7在线' : ''}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {dev.visionOnline && onSelectDeviceVision && (
                          <button
                            type="button"
                            onClick={() => onSelectDeviceVision(dev)}
                            disabled={connecting}
                            className={`wb-btn !py-0.5 !px-2 !text-[10px] ${isCurrentVision && connected ? 'wb-btn-active' : 'wb-btn-primary'}`}
                          >
                            {isCurrentVision && connected ? (
                              <>
                                <Check className="w-3 h-3" />
                                <span>已连视觉</span>
                              </>
                            ) : (
                              <span>连视觉</span>
                            )}
                          </button>
                        )}
                        {dev.bridgeOnline && dev.bridgeUrl && onApplyDeviceBridge && (
                          <button
                            type="button"
                            onClick={() => onApplyDeviceBridge(dev)}
                            className={`wb-btn !py-0.5 !px-2 !text-[10px] ${isCurrentBridge ? 'wb-btn-active' : 'wb-btn-cyan'}`}
                            title={`将实车联调远程串口桥切换为 ${dev.bridgeUrl}`}
                          >
                            <Link2 className="w-3 h-3" />
                            <span>{isCurrentBridge ? '串口桥已同步' : '同步串口桥'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 构成主义高亮视觉视口（离线时采用工业战术待机网格 + 高对比旧纸白提示 + 快捷入口，彻底消灭死黑洞） */}
          <div
            className="relative flex-1 min-h-0 overflow-hidden border-[3px] flex items-center justify-center"
            style={{
              backgroundColor: '#141414',
              borderColor: 'var(--border-strong)',
              boxShadow: '3px 3px 0 var(--border-strong)',
              backgroundImage: connected
                ? undefined
                : 'repeating-linear-gradient(-45deg, rgba(242,232,213,0.04) 0px, rgba(242,232,213,0.04) 8px, transparent 8px, transparent 16px)',
            }}
          >
            {connected ? (
              <>
                <img
                  key={`${visionUrl}-${viewType}-${streamNonce}`}
                  src={getVisionStreamUrl(visionUrl, viewType, 15, 75)}
                  alt="树莓派视觉处理画面"
                  onClick={onImageClick}
                  className="w-full h-full object-contain cursor-crosshair"
                  title="点击画面任意物料位置采样真实 CLAHE-LAB 值"
                />
                <div className="pointer-events-none absolute top-2.5 left-2.5 hud-pill px-2.5 py-1 text-[10px] font-mono-num flex items-center gap-1.5">
                  <Pipette className="w-3 h-3" style={{ color: 'var(--accent)' }} />
                  <span style={{ color: 'var(--text-primary)' }}>点击画面吸管采样 LAB</span>
                </div>
              </>
            ) : (
              <div
                className="p-4 border-[3px] max-w-lg mx-4 space-y-2.5"
                style={{
                  backgroundColor: '#1a1a1a',
                  borderColor: 'var(--color-gold)',
                  boxShadow: '5px 5px 0 var(--color-poster-red)',
                }}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="px-2 py-0.5 font-display text-[10px] font-black tracking-wider con-angle-neg3"
                    style={{ backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }}
                  >
                    VISION STANDBY
                  </span>
                  <Video className="w-4 h-4 shrink-0" style={{ color: 'var(--color-gold)' }} />
                  <span className="text-xs font-black truncate" style={{ color: 'var(--color-aged-paper)' }}>
                    {remoteError ? '树莓派视觉服务暂未在线' : '等待连接树莓派视觉流 (:8080)'}
                  </span>
                </div>
                <p className="text-[11px] font-mono-num leading-relaxed" style={{ color: 'var(--color-gold)' }}>
                  {remoteError || `目标服务 ${visionUrl} · 下方 4DOF SCARA 演练台与右侧验收面板无需视觉流即可离线调试。`}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {onDiscoverRemote && (
                    <button
                      type="button"
                      onClick={onDiscoverRemote}
                      disabled={discovering || connecting}
                      className="wb-btn wb-btn-primary text-[11px] !py-1 !px-3"
                    >
                      <Radar className={`w-3.5 h-3.5 ${discovering ? 'animate-spin' : ''}`} />
                      <span>{discovering ? '正在局域网搜寻树莓派…' : '一键搜寻同网树莓派'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onConnectRemote}
                    disabled={connecting || discovering}
                    className="wb-btn text-[11px] !py-1 !px-3"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${connecting ? 'animate-spin' : ''}`} />
                    <span>重试当前地址</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSourceModeChange('local')}
                    className="wb-btn wb-btn-cyan text-[11px] !py-1 !px-3"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>改用本机摄像头</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 底部目标像素/物理坐标遥测条 + 抓拍快捷栏（锁死单行 h-[32px] + 定宽槽位，彻底消除识别波动引发的视频视口抽搐） */}
          <div className="h-[32px] flex items-center justify-between gap-2 flex-nowrap overflow-hidden text-[11px] font-mono-num tabular-nums shrink-0">
            <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden flex-nowrap">
              {/* 槽 1：目标标签 / 状态机 */}
              <span
                className={`wb-badge w-[96px] justify-center whitespace-nowrap shrink-0 truncate !text-[10px] !py-0.5 !px-1.5 ${target?.found ? 'wb-badge-success' : ''}`}
                title={
                  target?.found
                    ? target.label || target.mode
                    : connected
                      ? `状态机: ${health?.fsm_state ?? 'IDLE'} · 无锁定目标`
                      : '视觉流离线'
                }
              >
                <span className="truncate">
                  {target?.found
                    ? target.label || target.mode
                    : connected
                      ? health?.fsm_state ?? 'IDLE'
                      : 'OFFLINE'}
                </span>
              </span>

              {/* 槽 2：物理坐标 (mm) */}
              <span
                className="w-[162px] shrink-0 whitespace-nowrap truncate text-[10.5px]"
                style={{
                  color:
                    target?.found && target.phys_x_mm !== null && target.phys_x_mm !== undefined
                      ? 'var(--cyan)'
                      : 'var(--text-muted)',
                }}
                title={
                  target?.found && target.phys_x_mm !== null && target.phys_x_mm !== undefined
                    ? `物理 (${target.phys_x_mm >= 0 ? '+' : ''}${target.phys_x_mm}, ${target.phys_y_mm! >= 0 ? '+' : ''}${target.phys_y_mm})mm`
                    : '暂无物理坐标输出'
                }
              >
                {target?.found && target.phys_x_mm !== null && target.phys_x_mm !== undefined
                  ? `物理 ${target.phys_x_mm >= 0 ? '+' : ''}${target.phys_x_mm}, ${target.phys_y_mm! >= 0 ? '+' : ''}${target.phys_y_mm} mm`
                  : '物理 --.-, --.- mm'}
              </span>

              {/* 槽 3：像素坐标与偏差（仅超宽屏 2xl 展示） */}
              <span
                className="hidden 2xl:inline-block w-[166px] shrink-0 whitespace-nowrap truncate text-[10.5px]"
                style={{
                  color: target?.found && target.u !== undefined ? 'var(--warning)' : 'var(--text-muted)',
                }}
                title={
                  target?.found && target.u !== undefined
                    ? `像素 (${target.u},${target.v}) · 偏差 Δ(${target.dx_px !== undefined && target.dx_px >= 0 ? '+' : ''}${target.dx_px ?? '--'},${target.dy_px !== undefined && target.dy_px >= 0 ? '+' : ''}${target.dy_px ?? '--'})`
                    : '暂无像素坐标输出'
                }
              >
                {target?.found && target.u !== undefined
                  ? `(${target.u},${target.v}) Δ(${target.dx_px !== undefined && target.dx_px >= 0 ? '+' : ''}${target.dx_px ?? '--'},${target.dy_px !== undefined && target.dy_px >= 0 ? '+' : ''}${target.dy_px ?? '--'})`
                  : '(---,---) Δ(--,--)'}
              </span>

              {/* 槽 4：转盘 ω/ETA 或圆环 Δθ */}
              {connected && health?.turntable ? (
                <span
                  className={`wb-badge w-[186px] justify-center whitespace-nowrap shrink-0 truncate !text-[10px] !py-0.5 !px-1.5 ${health.turntable.trigger_ready ? 'wb-badge-success' : 'wb-badge-cyan'}`}
                  title={`ω ${health.turntable.omega_deg_s >= 0 ? '+' : ''}${health.turntable.omega_deg_s.toFixed(1)}°/s · ${health.turntable.mode.toUpperCase()}${health.turntable.eta_s !== null ? ` · ETA ${health.turntable.eta_s.toFixed(2)}s` : ''}`}
                >
                  <span className="truncate">
                    ω {health.turntable.omega_deg_s >= 0 ? '+' : ''}
                    {health.turntable.omega_deg_s.toFixed(1)}°/s · {health.turntable.mode.toUpperCase()}
                    {health.turntable.eta_s !== null ? ` · ${health.turntable.eta_s.toFixed(1)}s` : ''}
                  </span>
                </span>
              ) : connected && health?.align ? (
                <span
                  className="wb-badge wb-badge-warning w-[186px] justify-center whitespace-nowrap shrink-0 truncate !text-[10px] !py-0.5 !px-1.5"
                  title={`Δθ ${health.align.delta_theta_deg >= 0 ? '+' : ''}${health.align.delta_theta_deg.toFixed(2)}°`}
                >
                  <span className="truncate">
                    Δθ {health.align.delta_theta_deg >= 0 ? '+' : ''}
                    {health.align.delta_theta_deg.toFixed(2)}°
                  </span>
                </span>
              ) : (
                <span
                  className="wb-badge w-[186px] justify-center whitespace-nowrap shrink-0 truncate !text-[10px] !py-0.5 !px-1.5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  ω --.-°/s · STANDBY
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
              <button
                disabled={!connected || capturing}
                onClick={onCaptureToPi}
                className="wb-btn text-[10px] !py-1 !px-2 whitespace-nowrap"
                title="保存原图+标注图+掩膜图至树莓派 logs/captures/"
              >
                <HardDriveDownload className="w-3 h-3 shrink-0" />
                <span>存数据集</span>
              </button>
              <button
                disabled={!connected}
                onClick={onDownloadSnapshot}
                className="wb-btn text-[10px] !py-1 !px-2 whitespace-nowrap"
                title="下载当前画面 PNG 至本机"
              >
                <Download className="w-3 h-3 shrink-0" />
                <span>下载帧</span>
              </button>
            </div>
          </div>
        </>
      ) : (
        /* 本机摄像头兼容视图 */
        <div className="flex-1 min-h-0 flex flex-col gap-2.5">
          {cameras.length > 1 && (
            <ConSelect
              value={selectedCamera}
              onChange={(nextId) => {
                setSelectedCamera(nextId);
                if (isLocalOn) {
                  void startLocalCamera(nextId);
                }
              }}
              size="sm"
              className="w-full shrink-0"
              ariaLabel="选择本机摄像头"
              options={cameras.map((cam, idx) => ({
                value: cam.deviceId,
                badge: `C${idx + 1}`,
                label: cam.label,
              }))}
            />
          )}
          <div className="relative flex-1 min-h-0 bg-[#1a1a1a] overflow-hidden flex items-center justify-center border-[3px]" style={{ borderColor: 'var(--border-strong)' }}>
            {localError ? (
              <div className="text-xs px-4 text-center" style={{ color: 'var(--danger)' }}>
                {localError}
              </div>
            ) : !isLocalOn ? (
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                点击下方按钮打开本机 USB / 笔记本摄像头
              </div>
            ) : null}
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-contain"
              style={{ display: isLocalOn ? 'block' : 'none' }}
            />
            <canvas ref={canvasRef} className="hidden" />
          </div>
          <div className="flex gap-2 shrink-0">
            {!isLocalOn ? (
              <button onClick={() => void startLocalCamera()} className="wb-btn wb-btn-primary flex-1 text-xs">
                打开本机摄像头
              </button>
            ) : (
              <>
                <button onClick={stopLocalCamera} className="wb-btn wb-btn-danger flex-1 text-xs">
                  停止
                </button>
                <button onClick={captureLocalScreenshot} className="wb-btn flex-1 text-xs">
                  截图保存
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
