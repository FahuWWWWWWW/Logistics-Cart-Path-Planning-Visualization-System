import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Download,
  Eye,
  HardDriveDownload,
  Image as ImageIcon,
  Link2,
  Pipette,
  Radar,
  RefreshCw,
  Trash2,
  Upload,
  Video,
  Wifi,
  X,
} from 'lucide-react';
import ConSelect from '../../components/ui/ConSelect';
import {
  DiscoveredLanDevice,
  getVisionStreamUrl,
  LabColorRange,
  SampleLabResponse,
  VisionHealthResponse,
  VisionPreviewMode,
  VisionViewType,
} from '../../core/visionClient';
import { getColorDisplayName, rgbToHex, rgbToOpenCvLab } from '../../core/visionTuningTools';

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

export type VideoSourceMode = 'remote' | 'local' | 'offline';

interface OfflineImageItem {
  name: string;
  url: string;
}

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
  activeLabRange?: LabColorRange;
  selectedColor?: string;
  onOfflineSampled?: (sample: SampleLabResponse) => void;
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
  activeLabRange,
  selectedColor = 'red_cube',
  onOfflineSampled,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [isLocalOn, setIsLocalOn] = useState(false);
  const [localError, setLocalError] = useState('');
  const [cameras, setCameras] = useState<CameraDevice[]>([]);
  const [selectedCamera, setSelectedCamera] = useState('');

  // 离线静态图回放调参状态（一次性缓存缩放至 <=640px 的 ImageData，保障滑块 60fps 实时掩膜）
  const offlineFileRef = useRef<HTMLInputElement>(null);
  const offlineCanvasRef = useRef<HTMLCanvasElement>(null);
  const offlineSourceRef = useRef<{ w: number; h: number; data: Uint8ClampedArray; lab: Uint8Array } | null>(null);
  const [offlineImages, setOfflineImages] = useState<OfflineImageItem[]>([]);
  const [offlineIdx, setOfflineIdx] = useState(0);
  const [offlineReadyNonce, setOfflineReadyNonce] = useState(0);
  const [offlineStats, setOfflineStats] = useState<{ hitRatio: number; cx: number | null; cy: number | null }>({
    hitRatio: 0,
    cx: null,
    cy: null,
  });

  useEffect(() => {
    return () => {
      offlineImages.forEach((it) => URL.revokeObjectURL(it.url));
    };
    // 仅在组件卸载时释放 ObjectURL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentOfflineImg = offlineImages[offlineIdx] ?? null;

  // 载入选中图片并一次性预计算 OpenCV-LAB 缓冲，拖动滑块仅做 uint8 区间比对 (<1ms/帧)
  useEffect(() => {
    if (sourceMode !== 'offline' || !currentOfflineImg) {
      offlineSourceRef.current = null;
      return;
    }
    let alive = true;
    const img = new window.Image();
    img.onload = () => {
      if (!alive) return;
      const maxW = 640;
      const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const ctx = off.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      const idata = ctx.getImageData(0, 0, w, h);
      const lab = new Uint8Array(w * h * 3);
      for (let i = 0, j = 0; i < idata.data.length; i += 4, j += 3) {
        const [l, a, b] = rgbToOpenCvLab(idata.data[i], idata.data[i + 1], idata.data[i + 2]);
        lab[j] = l;
        lab[j + 1] = a;
        lab[j + 2] = b;
      }
      offlineSourceRef.current = { w, h, data: idata.data, lab };
      setOfflineReadyNonce((n) => n + 1);
    };
    img.src = currentOfflineImg.url;
    return () => {
      alive = false;
    };
  }, [sourceMode, currentOfflineImg]);

  // 实时渲染离线原图 / 掩膜 / 金色高亮叠加 + 红十字质心
  useEffect(() => {
    if (sourceMode !== 'offline') return;
    const canvas = offlineCanvasRef.current;
    const src = offlineSourceRef.current;
    if (!canvas || !src) return;
    canvas.width = src.w;
    canvas.height = src.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (viewType === 'raw' || !activeLabRange) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(src.data), src.w, src.h), 0, 0);
      setOfflineStats({ hitRatio: 0, cx: null, cy: null });
      return;
    }

    const out = new Uint8ClampedArray(src.data.length);
    const [l0, a0, b0] = activeLabRange.lower;
    const [l1, a1, b1] = activeLabRange.upper;
    let hitCount = 0;
    let sumX = 0;
    let sumY = 0;
    const total = src.w * src.h;

    for (let p = 0; p < total; p++) {
      const i = p * 4;
      const j = p * 3;
      const L = src.lab[j];
      const A = src.lab[j + 1];
      const B = src.lab[j + 2];
      const hit = L >= l0 && L <= l1 && A >= a0 && A <= a1 && B >= b0 && B <= b1;
      if (hit) {
        hitCount++;
        const x = p % src.w;
        const y = (p - x) / src.w;
        sumX += x;
        sumY += y;
        if (viewType === 'mask') {
          out[i] = 242;
          out[i + 1] = 232;
          out[i + 2] = 213;
          out[i + 3] = 255;
        } else {
          // 构成主义工业金高亮叠加
          out[i] = Math.round(src.data[i] * 0.45 + 212 * 0.55);
          out[i + 1] = Math.round(src.data[i + 1] * 0.45 + 168 * 0.55);
          out[i + 2] = Math.round(src.data[i + 2] * 0.45 + 67 * 0.55);
          out[i + 3] = 255;
        }
      } else if (viewType === 'mask') {
        out[i] = 20;
        out[i + 1] = 20;
        out[i + 2] = 20;
        out[i + 3] = 255;
      } else {
        out[i] = src.data[i];
        out[i + 1] = src.data[i + 1];
        out[i + 2] = src.data[i + 2];
        out[i + 3] = 255;
      }
    }

    ctx.putImageData(new ImageData(out, src.w, src.h), 0, 0);
    const cx = hitCount > 20 ? sumX / hitCount : null;
    const cy = hitCount > 20 ? sumY / hitCount : null;
    if (viewType === 'annotated' && cx !== null && cy !== null) {
      ctx.strokeStyle = '#cc0000';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - 14, cy);
      ctx.lineTo(cx + 14, cy);
      ctx.moveTo(cx, cy - 14);
      ctx.lineTo(cx, cy + 14);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.stroke();
    }
    setOfflineStats({ hitRatio: (hitCount / Math.max(1, total)) * 100, cx, cy });
  }, [sourceMode, viewType, activeLabRange, offlineReadyNonce]);

  const handleOfflineFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    const added = files.map((f) => ({ name: f.name, url: URL.createObjectURL(f) }));
    setOfflineImages((prev) => {
      const startIdx = prev.length;
      setOfflineIdx(startIdx);
      return [...prev, ...added];
    });
  };

  const handleOfflineCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = offlineCanvasRef.current;
    const src = offlineSourceRef.current;
    if (!canvas || !src || !onOfflineSampled) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const scale = Math.min(rect.width / src.w, rect.height / src.h);
    const drawW = src.w * scale;
    const drawH = src.h * scale;
    const offX = (rect.width - drawW) * 0.5;
    const offY = (rect.height - drawH) * 0.5;
    const px = Math.floor((e.clientX - rect.left - offX) / scale);
    const py = Math.floor((e.clientY - rect.top - offY) / scale);
    if (px < 0 || px >= src.w || py < 0 || py >= src.h) return;

    let sr = 0;
    let sg = 0;
    let sb = 0;
    let cnt = 0;
    const rad = 2;
    for (let dy = -rad; dy <= rad; dy++) {
      for (let dx = -rad; dx <= rad; dx++) {
        const nx = Math.max(0, Math.min(src.w - 1, px + dx));
        const ny = Math.max(0, Math.min(src.h - 1, py + dy));
        const i = (ny * src.w + nx) * 4;
        sr += src.data[i];
        sg += src.data[i + 1];
        sb += src.data[i + 2];
        cnt++;
      }
    }
    const r = Math.round(sr / cnt);
    const g = Math.round(sg / cnt);
    const b = Math.round(sb / cnt);
    const lab = rgbToOpenCvLab(r, g, b);
    onOfflineSampled({
      ok: true,
      u: px,
      v: py,
      lab,
      hex: rgbToHex(r, g, b),
      phys_x_mm: null,
      phys_y_mm: null,
    });
  };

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
            <button
              onClick={() => onSourceModeChange('offline')}
              className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${sourceMode === 'offline' ? 'active' : ''}`}
            >
              <ImageIcon className="w-3 h-3" />
              <span>离线调图</span>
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
                  src={getVisionStreamUrl(visionUrl, viewType, 20, 75)}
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
                  <button
                    type="button"
                    onClick={() => onSourceModeChange('offline')}
                    className="wb-btn text-[11px] !py-1 !px-3"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>导入现场图离线调参</span>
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
      ) : sourceMode === 'offline' ? (
        /* 离线静态图回放调参视图（离车也能实时吸管取色与拖滑块看 LAB 掩膜） */
        <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden">
          <input
            ref={offlineFileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={handleOfflineFiles}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => offlineFileRef.current?.click()}
                className="wb-btn wb-btn-primary text-[11px] !py-1 !px-2.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>导入现场图</span>
              </button>
              {offlineImages.length > 0 && (
                <>
                  <div className="con-tool-strip !shadow-none !border-2">
                    <button
                      type="button"
                      onClick={() => setOfflineIdx((i) => (i - 1 + offlineImages.length) % offlineImages.length)}
                      className="con-tool-cell !h-[24px] !min-w-[24px]"
                      title="上一张"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2 text-[10px] font-mono-num font-black flex items-center" style={{ color: 'var(--text-primary)' }}>
                      {offlineIdx + 1}/{offlineImages.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOfflineIdx((i) => (i + 1) % offlineImages.length)}
                      className="con-tool-cell !h-[24px] !min-w-[24px]"
                      title="下一张"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      offlineImages.forEach((it) => URL.revokeObjectURL(it.url));
                      setOfflineImages([]);
                      setOfflineIdx(0);
                    }}
                    className="wb-btn !py-1 !px-2 text-[10px]"
                    title="清空导入的图片"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>清空</span>
                  </button>
                </>
              )}
            </div>

            <div className="wb-segmented shrink-0">
              {(
                [
                  { id: 'raw', label: '原图' },
                  { id: 'annotated', label: '高亮叠加' },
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
          </div>

          <div
            className="relative flex-1 min-h-0 overflow-hidden border-[3px] flex items-center justify-center"
            style={{
              backgroundColor: '#141414',
              borderColor: 'var(--border-strong)',
              boxShadow: '3px 3px 0 var(--border-strong)',
            }}
          >
            {currentOfflineImg ? (
              <>
                <canvas
                  ref={offlineCanvasRef}
                  onClick={handleOfflineCanvasClick}
                  className="w-full h-full object-contain cursor-crosshair"
                  title="点击任意物料位置做 5×5 邻域 RGB→OpenCV-LAB 离线吸管采样"
                />
                <div className="pointer-events-none absolute top-2.5 left-2.5 hud-pill px-2.5 py-1 text-[10px] font-mono-num flex items-center gap-1.5">
                  <Pipette className="w-3 h-3" style={{ color: 'var(--accent)' }} />
                  <span>离线调参 · 点击画面采样 LAB · {getColorDisplayName(selectedColor)}</span>
                </div>
              </>
            ) : (
              <div
                className="p-4 border-[3px] max-w-md mx-4 space-y-2 text-center"
                style={{
                  backgroundColor: '#1a1a1a',
                  borderColor: 'var(--color-gold)',
                  boxShadow: '5px 5px 0 var(--color-poster-red)',
                }}
              >
                <div className="text-xs font-black" style={{ color: 'var(--color-aged-paper)' }}>
                  离线静态图回放调参（支持批量 PNG / JPG）
                </div>
                <p className="text-[10.5px] leading-relaxed" style={{ color: 'var(--color-gold)' }}>
                  把赛场拍的转盘 / 三环照片拖入这里，离车即可实时吸管取色、拖动 LAB 滑块看掩膜与串扰体检；上车后切回树莓派流一键全量同步。
                </p>
                <button
                  type="button"
                  onClick={() => offlineFileRef.current?.click()}
                  className="wb-btn wb-btn-primary text-[11px] !py-1.5 !px-4"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>选择现场图片</span>
                </button>
              </div>
            )}
          </div>

          <div className="h-[30px] flex items-center justify-between gap-2 px-1 text-[10.5px] font-mono-num shrink-0">
            <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
              {currentOfflineImg ? currentOfflineImg.name : '未载入静态图片'}
            </span>
            <span className="shrink-0 font-bold" style={{ color: 'var(--accent-text)' }}>
              命中 {offlineStats.hitRatio.toFixed(1)}%
              {offlineStats.cx !== null && offlineStats.cy !== null
                ? ` · 质心 (${Math.round(offlineStats.cx)}, ${Math.round(offlineStats.cy)})`
                : ''}
            </span>
          </div>
        </div>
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
