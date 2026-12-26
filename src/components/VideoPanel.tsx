import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Camera,
  Crosshair,
  Download,
  Eye,
  HardDriveDownload,
  Maximize2,
  Minimize2,
  Pipette,
  Play,
  Plus,
  RefreshCw,
  Save,
  Sliders,
  Sparkles,
  SunMedium,
  Trash2,
  Video,
  Wifi,
  X,
} from 'lucide-react';
import {
  CameraIspParams,
  captureVisionToPi,
  fetchVisionHealth,
  fetchVisionParams,
  getVisionSnapshotUrl,
  getVisionStreamUrl,
  LabColorRange,
  RingDetectorParams,
  SampleLabResponse,
  sampleVisionLab,
  saveVisionBaseUrl,
  saveVisionConfigs,
  triggerVisionSimTask,
  updateVisionParams,
  VisionHealthResponse,
  VisionHeightMode,
  VisionPreviewMode,
  VisionSimTaskKind,
  VisionViewType,
} from '../core/visionClient';

interface VideoPanelProps {
  isVisible: boolean;
  visionUrl: string;
  onVisionUrlChange: (url: string) => void;
  onClose: () => void;
  onToast?: (msg: string, level?: 'info' | 'success' | 'warning' | 'error') => void;
}

interface CameraDevice {
  deviceId: string;
  label: string;
}

type VideoSourceMode = 'remote' | 'local';
type TunerTab = 'color' | 'ring' | 'scara';

const DEFAULT_ISP_STATE: CameraIspParams = {
  auto_exposure: true,
  exposure: -6,
  auto_wb: true,
  wb_temp: 4600,
  gain: 0,
  anti_flicker_50hz: true,
};

const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

const VideoPanel: React.FC<VideoPanelProps> = ({
  isVisible,
  visionUrl,
  onVisionUrlChange,
  onClose,
  onToast,
}) => {
  // 浮窗位置与紧凑/展开尺寸
  const [pos, setPos] = useState({ x: 36, y: 64 });
  const [compact, setCompact] = useState(false);
  const dragRef = useRef<{ active: boolean; ox: number; oy: number }>({ active: false, ox: 0, oy: 0 });

  // 双源：树莓派远程视觉流 vs 本机摄像头
  const [sourceMode, setSourceMode] = useState<VideoSourceMode>('remote');
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [remoteError, setRemoteError] = useState('');
  const [streamNonce, setStreamNonce] = useState(0);

  // 视图与算子状态
  const [viewType, setViewType] = useState<VisionViewType>('annotated');
  const [previewMode, setPreviewMode] = useState<VisionPreviewMode>('color');
  const [showCrosshair, setShowCrosshair] = useState(true);
  const [tunerTab, setTunerTab] = useState<TunerTab>('color');
  const [health, setHealth] = useState<VisionHealthResponse | null>(null);

  // LAB 6 色 & 圆环 4 参数
  const [colors, setColors] = useState<Record<string, LabColorRange>>({});
  const [selectedColor, setSelectedColor] = useState<string>('red_cube');
  const [newColorName, setNewColorName] = useState<string>('');
  const [ringParams, setRingParams] = useState<RingDetectorParams>({
    block_size: 25,
    c_val: -3,
    min_area: 1611,
    min_circularity: 0.87,
  });
  const [ispParams, setIspParams] = useState<CameraIspParams>(DEFAULT_ISP_STATE);
  const [heightMode, setHeightMode] = useState<VisionHeightMode>('high');
  const [tLeadMs, setTLeadMs] = useState<number>(280);
  const [simTaskBusy, setSimTaskBusy] = useState<boolean>(false);

  // 吸管取色与容差自动建区间
  const [sampled, setSampled] = useState<SampleLabResponse | null>(null);
  const [tolL, setTolL] = useState(50);
  const [tolA, setTolA] = useState(20);
  const [tolB, setTolB] = useState(20);
  const [saving, setSaving] = useState(false);
  const [capturing, setCapturing] = useState(false);

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 本地摄像头兼容状态
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [isLocalOn, setIsLocalOn] = useState(false);
  const [localError, setLocalError] = useState('');
  const [cameras, setCameras] = useState<CameraDevice[]>([]);
  const [selectedCamera, setSelectedCamera] = useState('');

  // 拖拽处理
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current.active) return;
      const nx = Math.max(8, Math.min(window.innerWidth - 260, e.clientX - dragRef.current.ox));
      const ny = Math.max(48, Math.min(window.innerHeight - 160, e.clientY - dragRef.current.oy));
      setPos({ x: nx, y: ny });
    };
    const onUp = () => {
      dragRef.current.active = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const stopLocalCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setIsLocalOn(false);
  }, []);

  const connectRemote = useCallback(
    async (targetUrl?: string) => {
      const base = saveVisionBaseUrl(targetUrl ?? visionUrl);
      onVisionUrlChange(base);
      setConnecting(true);
      setRemoteError('');
      try {
        const [h, p] = await Promise.all([fetchVisionHealth(base), fetchVisionParams(base)]);
        setHealth(h);
        setColors(p.colors || {});
        setSelectedColor(p.selected_color || Object.keys(p.colors || {})[0] || 'red_cube');
        if (p.ring && typeof p.ring.block_size === 'number') {
          setRingParams(p.ring);
        }
        if (p.isp) {
          setIspParams({ ...DEFAULT_ISP_STATE, ...p.isp });
        }
        if (p.height_mode === 'high' || p.height_mode === 'low') {
          setHeightMode(p.height_mode);
        }
        if (typeof p.t_lead_ms === 'number') {
          setTLeadMs(p.t_lead_ms);
        }
        setPreviewMode(p.preview_mode || 'color');
        setShowCrosshair(Boolean(p.show_crosshair));
        setConnected(true);
        setStreamNonce((n) => n + 1);
      } catch (err: any) {
        setConnected(false);
        setRemoteError(`连接树莓派视觉服务失败 (${base}): ${err?.message ?? err}`);
      } finally {
        setConnecting(false);
      }
    },
    [visionUrl, onVisionUrlChange]
  );

  // 打开浮窗时自动探测一次远端视觉服务
  useEffect(() => {
    if (!isVisible) {
      stopLocalCamera();
      return;
    }
    if (sourceMode === 'remote' && !connected && !connecting) {
      connectRemote();
    }
  }, [isVisible, sourceMode, connected, connecting, connectRemote, stopLocalCamera]);

  // 远端在线时每 1s 轮询轻量 /api/vision/health（刷新 FPS、目标像素与物理坐标）
  useEffect(() => {
    if (!isVisible || sourceMode !== 'remote' || !connected) return;
    let alive = true;
    const id = setInterval(() => {
      fetchVisionHealth(visionUrl)
        .then((h) => {
          if (alive) setHealth(h);
        })
        .catch(() => {
          if (alive) setConnected(false);
        });
    }, 1000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [isVisible, sourceMode, connected, visionUrl]);

  // 枚举本机摄像头
  useEffect(() => {
    if (!isVisible || sourceMode !== 'local') return;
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
  }, [isVisible, sourceMode, cameras.length, selectedCamera]);

  useEffect(() => () => stopLocalCamera(), [stopLocalCamera]);

  // 防抖热推参数至树莓派（避免拖动滑块请求风暴）
  const pushParamsDebounced = useCallback(
    (patch: Parameters<typeof updateVisionParams>[1]) => {
      if (!connected) return;
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        updateVisionParams(visionUrl, patch).catch((err) => {
          onToast?.(`参数同步失败: ${err?.message ?? err}`, 'warning');
        });
      }, 80);
    },
    [connected, visionUrl, onToast]
  );

  const handleImmediatePatch = async (patch: Parameters<typeof updateVisionParams>[1], toastMsg?: string) => {
    if (!connected) return;
    try {
      const res = await updateVisionParams(visionUrl, patch);
      setColors(res.colors || {});
      setSelectedColor(res.selected_color || selectedColor);
      if (res.ring && typeof res.ring.block_size === 'number') setRingParams(res.ring);
      setPreviewMode(res.preview_mode);
      setShowCrosshair(res.show_crosshair);
      if (toastMsg) onToast?.(toastMsg, 'success');
    } catch (err: any) {
      onToast?.(`视觉参数更新失败: ${err?.message ?? err}`, 'error');
    }
  };

  const handleLabChannelChange = (bound: 'lower' | 'upper', ch: 0 | 1 | 2, val: number) => {
    const cur = colors[selectedColor];
    if (!cur) return;
    const nextRange: LabColorRange = {
      lower: [...cur.lower] as [number, number, number],
      upper: [...cur.upper] as [number, number, number],
    };
    nextRange[bound][ch] = clampByte(val);
    if (nextRange.lower[ch] > nextRange.upper[ch]) {
      if (bound === 'lower') nextRange.upper[ch] = nextRange.lower[ch];
      else nextRange.lower[ch] = nextRange.upper[ch];
    }
    setColors((prev) => ({ ...prev, [selectedColor]: nextRange }));
    pushParamsDebounced({ colors: { [selectedColor]: nextRange } });
  };

  const handleRingChange = (key: keyof RingDetectorParams, val: number) => {
    const next = { ...ringParams, [key]: val };
    if (key === 'block_size') {
      const bs = Math.max(3, Math.min(101, Math.round(val)));
      next.block_size = bs % 2 === 1 ? bs : bs + 1;
    }
    setRingParams(next);
    pushParamsDebounced({ ring: next });
  };

  const handleIspChange = <K extends keyof CameraIspParams>(key: K, val: CameraIspParams[K]) => {
    const next = { ...ispParams, [key]: val };
    setIspParams(next);
    pushParamsDebounced({ isp: { [key]: val } });
  };

  const handleTriggerSimTask = async (task: VisionSimTaskKind, label: string) => {
    if (!connected) return;
    setSimTaskBusy(true);
    try {
      const res = await triggerVisionSimTask(visionUrl, {
        task,
        target_color: selectedColor,
      });
      setHeightMode(res.height_mode);
      onToast?.(`已触发视觉联测：${label}`, 'info');
    } catch (err: any) {
      onToast?.(`模拟任务下发失败: ${err?.message ?? err}`, 'warning');
    } finally {
      setSimTaskBusy(false);
    }
  };

  // 点击视频画面吸管采样真实 CLAHE-LAB
  const handleImageClick = async (e: React.MouseEvent<HTMLImageElement>) => {
    if (!connected) return;
    const img = e.currentTarget;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    // 计算 object-contain 内部真实画面区域，避免黑边误采样
    const natW = img.naturalWidth || 640;
    const natH = img.naturalHeight || 480;
    const scale = Math.min(rect.width / natW, rect.height / natH);
    const drawW = natW * scale;
    const drawH = natH * scale;
    const offX = (rect.width - drawW) / 2;
    const offY = (rect.height - drawH) / 2;

    const relX = (e.clientX - rect.left - offX) / drawW;
    const relY = (e.clientY - rect.top - offY) / drawH;
    if (relX < 0 || relX > 1 || relY < 0 || relY > 1) return;

    try {
      const res = await sampleVisionLab(visionUrl, relX, relY, 5);
      setSampled(res);
    } catch (err: any) {
      onToast?.(`吸管取色失败: ${err?.message ?? err}`, 'warning');
    }
  };

  const applySampledTolerance = () => {
    if (!sampled || !selectedColor) return;
    const [L, A, B] = sampled.lab;
    const nextRange: LabColorRange = {
      lower: [clampByte(L - tolL), clampByte(A - tolA), clampByte(B - tolB)],
      upper: [clampByte(L + tolL), clampByte(A + tolA), clampByte(B + tolB)],
    };
    setColors((prev) => ({ ...prev, [selectedColor]: nextRange }));
    handleImmediatePatch(
      { colors: { [selectedColor]: nextRange }, selected_color: selectedColor, preview_mode: 'color' },
      `已按采样 LAB(${L},${A},${B}) 自动更新 ${selectedColor} 阈值`
    );
  };

  const handleSaveToPi = async () => {
    if (!connected) return;
    setSaving(true);
    try {
      const res = await saveVisionConfigs(visionUrl);
      onToast?.(`已保存至树莓派: ${res.saved.join(', ')}`, 'success');
    } catch (err: any) {
      onToast?.(`保存失败: ${err?.message ?? err}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCaptureToPi = async () => {
    if (!connected) return;
    setCapturing(true);
    try {
      const tag = previewMode === 'color' ? selectedColor : previewMode;
      const res = await captureVisionToPi(visionUrl, tag);
      onToast?.(`已抓拍 ${res.files.length} 张至树莓派 logs/captures/${res.prefix}`, 'success');
    } catch (err: any) {
      onToast?.(`抓拍失败: ${err?.message ?? err}`, 'error');
    } finally {
      setCapturing(false);
    }
  };

  const handleDownloadSnapshot = () => {
    if (!connected) return;
    const a = document.createElement('a');
    a.href = getVisionSnapshotUrl(visionUrl, viewType);
    a.download = `vision_${viewType}_${Date.now()}.png`;
    a.click();
  };

  const handleAddColor = () => {
    const clean = newColorName.trim().replace(/\s+/g, '_');
    if (!clean) return;
    const baseRange: LabColorRange = sampled
      ? {
          lower: [clampByte(sampled.lab[0] - tolL), clampByte(sampled.lab[1] - tolA), clampByte(sampled.lab[2] - tolB)],
          upper: [clampByte(sampled.lab[0] + tolL), clampByte(sampled.lab[1] + tolA), clampByte(sampled.lab[2] + tolB)],
        }
      : { lower: [0, 110, 110], upper: [255, 160, 160] };
    setNewColorName('');
    handleImmediatePatch(
      { colors: { [clean]: baseRange }, selected_color: clean },
      `已新增颜色配置: ${clean}`
    );
  };

  const startLocalCamera = async () => {
    try {
      setLocalError('');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: selectedCamera
          ? { deviceId: { exact: selectedCamera }, width: { ideal: 640 }, height: { ideal: 480 } }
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

  if (!isVisible) return null;

  const activeRange = colors[selectedColor];
  const colorKeys = Object.keys(colors);
  const target = health?.target;

  return (
    <div
      className="fixed z-40 hud-dock hud-corners rounded-2xl overflow-hidden flex flex-col select-none"
      style={{
        left: pos.x,
        top: pos.y,
        width: compact ? 420 : sourceMode === 'remote' ? 820 : 440,
        maxWidth: 'calc(100vw - 24px)',
        maxHeight: 'calc(100vh - 76px)',
        borderColor: 'var(--border-strong)',
      }}
    >
      {/* 可拖拽 HUD 标题栏 */}
      <div
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest('button, input, select')) return;
          dragRef.current = { active: true, ox: e.clientX - pos.x, oy: e.clientY - pos.y };
        }}
        className="px-3.5 py-2 border-b flex items-center justify-between gap-2 cursor-move shrink-0"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="ef-tag">VISION</span>
          <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
            视觉处理画面与远程调参
          </span>
          {sourceMode === 'remote' && connected && (
            <span className="wb-badge wb-badge-success font-mono-num text-[10px]">
              <span className="w-1.5 h-1.5 rounded-full hud-pulse-dot" style={{ backgroundColor: 'var(--success)' }} />
              {health ? `${health.fps.toFixed(1)} FPS` : 'LIVE'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="wb-segmented">
            <button
              onClick={() => {
                stopLocalCamera();
                setSourceMode('remote');
              }}
              className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${sourceMode === 'remote' ? 'active' : ''}`}
            >
              <Wifi className="w-3 h-3" />
              <span>树莓派流</span>
            </button>
            <button
              onClick={() => setSourceMode('local')}
              className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${sourceMode === 'local' ? 'active' : ''}`}
            >
              <Camera className="w-3 h-3" />
              <span>本机</span>
            </button>
          </div>

          {sourceMode === 'remote' && (
            <button
              onClick={() => setCompact((v) => !v)}
              className="p-1.5 rounded-full hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
              title={compact ? '展开调参面板' : '收起为紧凑监视小窗'}
            >
              {compact ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
            </button>
          )}

          <button
            onClick={() => {
              stopLocalCamera();
              onClose();
            }}
            className="p-1.5 rounded-full hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            title="关闭视觉窗口（自动释放树莓派拉流占用）"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* ==================== 模式 1：树莓派远程视觉流 + 实时调参 ==================== */}
      {sourceMode === 'remote' ? (
        <div className={`flex-1 min-h-0 flex ${compact ? 'flex-col' : 'flex-col lg:flex-row'} overflow-hidden`}>
          {/* 左侧：地址栏 + 视图切换 + 实时画面 + 坐标遥测 */}
          <div className="flex-1 min-w-0 flex flex-col p-3 gap-2 overflow-hidden">
            {/* 地址连接行 */}
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={visionUrl}
                onChange={(e) => onVisionUrlChange(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && connectRemote()}
                placeholder="http://192.168.1.50:8080"
                className="wb-input font-mono-num text-[11px]"
              />
              <button
                onClick={() => connectRemote()}
                disabled={connecting}
                className="wb-btn wb-btn-primary text-[11px] shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${connecting ? 'animate-spin' : ''}`} />
                <span>{connected ? '重连' : '连接'}</span>
              </button>
            </div>

            {/* 三视图 & 预览算子切换条 */}
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="wb-segmented">
                {(
                  [
                    { id: 'raw', label: '原图' },
                    { id: 'annotated', label: '标注图' },
                    { id: 'mask', label: '掩膜图' },
                  ] as const
                ).map((v) => (
                  <button
                    key={v.id}
                    onClick={() => setViewType(v.id)}
                    className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${viewType === v.id ? 'active' : ''}`}
                  >
                    <Eye className="w-3 h-3" />
                    <span>{v.label}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1">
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
                      onClick={() => handleImmediatePatch({ preview_mode: m.id })}
                      className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${previewMode === m.id ? 'active' : ''}`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <button
                  disabled={!connected}
                  onClick={() => handleImmediatePatch({ show_crosshair: !showCrosshair })}
                  className={`wb-btn !p-1.5 ${showCrosshair ? 'wb-btn-active' : ''}`}
                  title="显示/隐藏 IBVS 伺服中心准星 (320,240)"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* MJPEG 视频主视口（点击吸管采样 LAB） */}
            <div
              className="relative flex-1 min-h-[220px] rounded-xl overflow-hidden border flex items-center justify-center bg-[#06070a]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {connected ? (
                <>
                  <img
                    key={`${visionUrl}-${viewType}-${streamNonce}`}
                    src={getVisionStreamUrl(visionUrl, viewType, 15, 75)}
                    alt="树莓派视觉处理画面"
                    onClick={handleImageClick}
                    className="w-full h-full object-contain cursor-crosshair"
                    title="点击画面任意物料位置采样真实 CLAHE-LAB 值"
                  />
                  <div className="pointer-events-none absolute top-2 left-2 hud-pill px-2 py-0.5 text-[10px] font-mono-num flex items-center gap-1.5">
                    <Pipette className="w-3 h-3" style={{ color: 'var(--accent)' }} />
                    <span style={{ color: 'var(--text-secondary)' }}>点击画面吸管取 LAB</span>
                  </div>
                </>
              ) : (
                <div className="p-4 text-center space-y-2 max-w-sm">
                  <Video className="w-8 h-8 mx-auto opacity-40" style={{ color: 'var(--accent)' }} />
                  <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                    {remoteError || '等待连接树莓派 Vision 调试服务 (:8080)'}
                  </div>
                  <div className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                    树莓派运行自研视觉脚本或 demo_opencv_streamer.py (--port 8080)
                  </div>
                </div>
              )}
            </div>

            {/* 目标像素/物理坐标遥测条 + 转盘/低位 Δθ 状态 + 抓拍快捷栏 */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {target?.found ? (
                  <>
                    <span className="wb-badge wb-badge-success">{target.label || target.mode}</span>
                    {target.u !== undefined && (
                      <span style={{ color: 'var(--text-primary)' }}>
                        ({target.u},{target.v})px
                      </span>
                    )}
                    {target.dx_px !== undefined && (
                      <span style={{ color: 'var(--warning)' }}>
                        Δ({target.dx_px >= 0 ? '+' : ''}{target.dx_px},{target.dy_px! >= 0 ? '+' : ''}{target.dy_px})
                      </span>
                    )}
                    {target.phys_x_mm !== null && target.phys_x_mm !== undefined && (
                      <span style={{ color: 'var(--cyan)' }}>
                        {target.phys_x_mm},{target.phys_y_mm}mm
                      </span>
                    )}
                  </>
                ) : (
                  <span style={{ color: 'var(--text-muted)' }}>
                    {connected ? `状态机: ${health?.fsm_state ?? 'IDLE'} · 无锁定目标` : '离线'}
                  </span>
                )}
                {connected && health?.turntable && (
                  <span
                    className={`wb-badge ${health.turntable.trigger_ready ? 'wb-badge-success' : 'wb-badge-cyan'}`}
                    title="Ø300 转盘实时角速度与拦截模式"
                  >
                    ω {health.turntable.omega_deg_s >= 0 ? '+' : ''}{health.turntable.omega_deg_s.toFixed(1)}°/s ·{' '}
                    {health.turntable.mode.toUpperCase()}
                    {health.turntable.eta_s !== null ? ` · ETA ${health.turntable.eta_s.toFixed(2)}s` : ''}
                  </span>
                )}
                {connected && health?.align && (
                  <span
                    className="wb-badge wb-badge-warn"
                    title="低位放置区偏航角误差 Δθ（用于三环连放杠杆补偿）"
                  >
                    Δθ {health.align.delta_theta_deg >= 0 ? '+' : ''}{health.align.delta_theta_deg.toFixed(2)}°
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  disabled={!connected || capturing}
                  onClick={handleCaptureToPi}
                  className="wb-btn text-[10px] !py-1 !px-2"
                  title="保存原图+标注图+掩膜图至树莓派 Vision/logs/captures/"
                >
                  <HardDriveDownload className="w-3 h-3" />
                  <span>存数据集</span>
                </button>
                <button
                  disabled={!connected}
                  onClick={handleDownloadSnapshot}
                  className="wb-btn text-[10px] !py-1 !px-2"
                  title="下载当前画面 PNG 至本机"
                >
                  <Download className="w-3 h-3" />
                  <span>下载帧</span>
                </button>
              </div>
            </div>
          </div>

          {/* 右侧：在线 LAB 6 色 & 圆环参数热调节面板（非紧凑模式显示） */}
          {!compact && (
            <div
              className="w-full lg:w-[300px] shrink-0 border-t lg:border-t-0 lg:border-l p-3 flex flex-col gap-2.5 overflow-y-auto text-xs"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            >
              {/* 调参页签（3 栏：LAB 颜色 / 圆环参数 / 相机与 SCARA 联测） */}
              <div className="wb-segmented grid grid-cols-3 w-full">
                <button
                  onClick={() => {
                    setTunerTab('color');
                    if (connected) handleImmediatePatch({ preview_mode: 'color' });
                  }}
                  className={`wb-seg-btn !py-1 !px-1 text-[10px] ${tunerTab === 'color' ? 'active' : ''}`}
                >
                  <Pipette className="w-3 h-3" />
                  <span>LAB</span>
                </button>
                <button
                  onClick={() => {
                    setTunerTab('ring');
                    if (connected) handleImmediatePatch({ preview_mode: 'ring' });
                  }}
                  className={`wb-seg-btn !py-1 !px-1 text-[10px] ${tunerTab === 'ring' ? 'active' : ''}`}
                >
                  <Sliders className="w-3 h-3" />
                  <span>圆环</span>
                </button>
                <button
                  onClick={() => setTunerTab('scara')}
                  className={`wb-seg-btn !py-1 !px-1 text-[10px] ${tunerTab === 'scara' ? 'active' : ''}`}
                >
                  <SunMedium className="w-3 h-3" />
                  <span>相机/联测</span>
                </button>
              </div>

              {tunerTab === 'color' ? (
                <div className="space-y-2.5">
                  {/* 颜色选择 + 一键补齐 2027 六色 */}
                  <div className="flex items-center gap-1.5">
                    <select
                      value={selectedColor}
                      disabled={!connected || colorKeys.length === 0}
                      onChange={(e) => {
                        setSelectedColor(e.target.value);
                        handleImmediatePatch({ selected_color: e.target.value, preview_mode: 'color' });
                      }}
                      className="wb-input font-mono-num text-[11px]"
                    >
                      {colorKeys.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                    <button
                      disabled={!connected}
                      onClick={() =>
                        handleImmediatePatch(
                          { ensure_2027_six_colors: true },
                          '已补齐 2027 六色默认 LAB 模板（红/黄/蓝/绿/黑/浅蓝）'
                        )
                      }
                      className="wb-btn text-[10px] shrink-0 !px-2"
                      title="一键补齐缺失的 2027 六色配置项"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>6色</span>
                    </button>
                    {colorKeys.length > 1 && (
                      <button
                        disabled={!connected}
                        onClick={() =>
                          handleImmediatePatch({ delete_color: selectedColor }, `已删除 ${selectedColor}`)
                        }
                        className="wb-btn !p-1.5 shrink-0"
                        style={{ color: 'var(--danger)' }}
                        title="删除当前颜色项"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  {/* 吸管采样读数 + 容差一键生成阈值 */}
                  {sampled && (
                    <div
                      className="p-2 rounded-xl border space-y-1.5 text-[11px]"
                      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--accent-border)' }}
                    >
                      <div className="flex items-center justify-between font-mono-num">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-white/30"
                            style={{ backgroundColor: sampled.hex }}
                          />
                          <span>LAB({sampled.lab.join(', ')})</span>
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>
                          ({sampled.u},{sampled.v})
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1 font-mono-num text-[10px]">
                        <label className="flex items-center gap-1">
                          ±L
                          <input
                            type="number"
                            value={tolL}
                            onChange={(e) => setTolL(Number(e.target.value) || 0)}
                            className="wb-input !py-0.5 !px-1 text-[10px]"
                          />
                        </label>
                        <label className="flex items-center gap-1">
                          ±A
                          <input
                            type="number"
                            value={tolA}
                            onChange={(e) => setTolA(Number(e.target.value) || 0)}
                            className="wb-input !py-0.5 !px-1 text-[10px]"
                          />
                        </label>
                        <label className="flex items-center gap-1">
                          ±B
                          <input
                            type="number"
                            value={tolB}
                            onChange={(e) => setTolB(Number(e.target.value) || 0)}
                            className="wb-input !py-0.5 !px-1 text-[10px]"
                          />
                        </label>
                      </div>
                      <button onClick={applySampledTolerance} className="wb-btn wb-btn-primary w-full text-[11px] !py-1">
                        按容差一键生成 {selectedColor} 阈值
                      </button>
                    </div>
                  )}

                  {/* L / A / B 6 滑块实时热调 */}
                  {activeRange && (
                    <div className="space-y-2 font-mono-num text-[10px]">
                      {(
                        [
                          { ch: 0 as const, name: 'L 亮度' },
                          { ch: 1 as const, name: 'A 红绿' },
                          { ch: 2 as const, name: 'B 黄蓝' },
                        ] as const
                      ).map(({ ch, name }) => (
                        <div
                          key={ch}
                          className="p-2 rounded-xl border space-y-1"
                          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-sans font-semibold" style={{ color: 'var(--text-primary)' }}>
                              {name}
                            </span>
                            <span style={{ color: 'var(--cyan)' }}>
                              {activeRange.lower[ch]} ~ {activeRange.upper[ch]}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="w-6 opacity-60">Min</span>
                            <input
                              type="range"
                              min={0}
                              max={255}
                              value={activeRange.lower[ch]}
                              onChange={(e) => handleLabChannelChange('lower', ch, Number(e.target.value))}
                              className="wb-range flex-1"
                            />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="w-6 opacity-60">Max</span>
                            <input
                              type="range"
                              min={0}
                              max={255}
                              value={activeRange.upper[ch]}
                              onChange={(e) => handleLabChannelChange('upper', ch, Number(e.target.value))}
                              className="wb-range flex-1"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 自定义新增颜色 */}
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={newColorName}
                      disabled={!connected}
                      onChange={(e) => setNewColorName(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleAddColor()}
                      placeholder="新增颜色名 (如 yellow_cube)"
                      className="wb-input font-mono-num text-[11px]"
                    />
                    <button
                      disabled={!connected || !newColorName.trim()}
                      onClick={handleAddColor}
                      className="wb-btn !px-2 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : tunerTab === 'ring' ? (
                /* 圆环检测 4 参数滑块 */
                <div className="space-y-2.5 font-mono-num text-[11px]">
                  <div className="p-2.5 rounded-xl border space-y-1.5" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
                    <div className="flex justify-between">
                      <span className="font-sans">自适应窗口 Block Size</span>
                      <span style={{ color: 'var(--accent)' }}>{ringParams.block_size}</span>
                    </div>
                    <input
                      type="range"
                      min={3}
                      max={81}
                      step={2}
                      value={ringParams.block_size}
                      onChange={(e) => handleRingChange('block_size', Number(e.target.value))}
                      className="wb-range w-full"
                    />
                  </div>

                  <div className="p-2.5 rounded-xl border space-y-1.5" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
                    <div className="flex justify-between">
                      <span className="font-sans">阈值偏移 C Value</span>
                      <span style={{ color: 'var(--accent)' }}>{ringParams.c_val}</span>
                    </div>
                    <input
                      type="range"
                      min={-30}
                      max={30}
                      step={1}
                      value={ringParams.c_val}
                      onChange={(e) => handleRingChange('c_val', Number(e.target.value))}
                      className="wb-range w-full"
                    />
                  </div>

                  <div className="p-2.5 rounded-xl border space-y-1.5" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
                    <div className="flex justify-between">
                      <span className="font-sans">最小面积 Min Area</span>
                      <span style={{ color: 'var(--accent)' }}>{ringParams.min_area}</span>
                    </div>
                    <input
                      type="range"
                      min={200}
                      max={10000}
                      step={50}
                      value={ringParams.min_area}
                      onChange={(e) => handleRingChange('min_area', Number(e.target.value))}
                      className="wb-range w-full"
                    />
                  </div>

                  <div className="p-2.5 rounded-xl border space-y-1.5" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
                    <div className="flex justify-between">
                      <span className="font-sans">最小圆度 Circularity</span>
                      <span style={{ color: 'var(--accent)' }}>{ringParams.min_circularity.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.4}
                      max={1.0}
                      step={0.01}
                      value={ringParams.min_circularity}
                      onChange={(e) => handleRingChange('min_circularity', Number(e.target.value))}
                      className="wb-range w-full"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 text-[11px]">
                  {/* UVC ISP 硬件锁定（适配 0C45:6366 640×480 YUY2 赛场防飘色） */}
                  <div
                    className="p-2.5 rounded-xl border space-y-2"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        UVC ISP 赛场锁参
                      </span>
                      <label className="inline-flex items-center gap-1 text-[10px] cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                        <input
                          type="checkbox"
                          disabled={!connected}
                          checked={ispParams.anti_flicker_50hz}
                          onChange={(e) => handleIspChange('anti_flicker_50hz', e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        50Hz防频闪
                      </label>
                    </div>

                    <div className="space-y-1 font-mono-num text-[10px]">
                      <div className="flex items-center justify-between">
                        <label className="inline-flex items-center gap-1.5 font-sans cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!connected}
                            checked={!ispParams.auto_exposure}
                            onChange={(e) => handleIspChange('auto_exposure', !e.target.checked)}
                            className="accent-[var(--accent)]"
                          />
                          <span>锁定曝光</span>
                        </label>
                        <span style={{ color: ispParams.auto_exposure ? 'var(--text-muted)' : 'var(--accent)' }}>
                          {ispParams.auto_exposure ? 'AUTO' : `${ispParams.exposure}`}
                        </span>
                      </div>
                      <input
                        type="range"
                        disabled={!connected || ispParams.auto_exposure}
                        min={-13}
                        max={-1}
                        step={1}
                        value={ispParams.exposure}
                        onChange={(e) => handleIspChange('exposure', Number(e.target.value))}
                        className="wb-range w-full disabled:opacity-35"
                      />
                    </div>

                    <div className="space-y-1 font-mono-num text-[10px]">
                      <div className="flex items-center justify-between">
                        <label className="inline-flex items-center gap-1.5 font-sans cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!connected}
                            checked={!ispParams.auto_wb}
                            onChange={(e) => handleIspChange('auto_wb', !e.target.checked)}
                            className="accent-[var(--accent)]"
                          />
                          <span>锁定色温</span>
                        </label>
                        <span style={{ color: ispParams.auto_wb ? 'var(--text-muted)' : 'var(--accent)' }}>
                          {ispParams.auto_wb ? 'AUTO' : `${ispParams.wb_temp}K`}
                        </span>
                      </div>
                      <input
                        type="range"
                        disabled={!connected || ispParams.auto_wb}
                        min={2800}
                        max={6500}
                        step={100}
                        value={ispParams.wb_temp}
                        onChange={(e) => handleIspChange('wb_temp', Number(e.target.value))}
                        className="wb-range w-full disabled:opacity-35"
                      />
                    </div>

                    <div className="space-y-1 font-mono-num text-[10px]">
                      <div className="flex items-center justify-between">
                        <span className="font-sans">增益 Gain</span>
                        <span style={{ color: 'var(--accent)' }}>{ispParams.gain}</span>
                      </div>
                      <input
                        type="range"
                        disabled={!connected}
                        min={0}
                        max={100}
                        step={1}
                        value={ispParams.gain}
                        onChange={(e) => handleIspChange('gain', Number(e.target.value))}
                        className="wb-range w-full disabled:opacity-35"
                      />
                    </div>
                  </div>

                  {/* SCARA 双高度工况 + 提前量 + 免底盘模拟任务触发 */}
                  <div
                    className="p-2.5 rounded-xl border space-y-2"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                      SCARA 工况与桌面联测
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={!connected}
                        onClick={() => {
                          setHeightMode('high');
                          handleImmediatePatch({ height_mode: 'high', preview_mode: 'color' }, '已切换至 High 高位转盘模式');
                        }}
                        className={`text-[10px] py-1.5 ${heightMode === 'high' ? 'wb-btn-primary' : 'wb-btn'}`}
                      >
                        High 高位转盘
                      </button>
                      <button
                        type="button"
                        disabled={!connected}
                        onClick={() => {
                          setHeightMode('low');
                          handleImmediatePatch({ height_mode: 'low', preview_mode: 'ring' }, '已切换至 Low 低位圆环模式');
                        }}
                        className={`text-[10px] py-1.5 ${heightMode === 'low' ? 'wb-btn-primary' : 'wb-btn'}`}
                      >
                        Low 低位精放
                      </button>
                    </div>

                    <div className="space-y-1 font-mono-num text-[10px]">
                      <div className="flex justify-between">
                        <span className="font-sans">转盘下抓提前量 t_lead</span>
                        <span style={{ color: 'var(--cyan)' }}>{tLeadMs} ms</span>
                      </div>
                      <input
                        type="range"
                        disabled={!connected}
                        min={50}
                        max={800}
                        step={10}
                        value={tLeadMs}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setTLeadMs(v);
                          pushParamsDebounced({ t_lead_ms: v });
                        }}
                        className="wb-range w-full"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 pt-1">
                      <button
                        type="button"
                        disabled={!connected || simTaskBusy}
                        onClick={() => handleTriggerSimTask('turntable_grab', `高位转盘抓 ${selectedColor}`)}
                        className="wb-btn text-[10px] !py-1.5 justify-center"
                      >
                        <Play className="w-3 h-3" />
                        <span>测转盘抓色</span>
                      </button>
                      <button
                        type="button"
                        disabled={!connected || simTaskBusy}
                        onClick={() => handleTriggerSimTask('ring_align', '低位三环 Δθ 对准')}
                        className="wb-btn text-[10px] !py-1.5 justify-center"
                      >
                        <Play className="w-3 h-3" />
                        <span>测三环对准</span>
                      </button>
                      <button
                        type="button"
                        disabled={!connected || simTaskBusy}
                        onClick={() => handleTriggerSimTask('stack_align', '二层码垛底块对准')}
                        className="wb-btn text-[10px] !py-1.5 justify-center"
                      >
                        <Play className="w-3 h-3" />
                        <span>测二层码垛</span>
                      </button>
                      <button
                        type="button"
                        disabled={!connected || simTaskBusy}
                        onClick={() => handleTriggerSimTask('idle', '恢复待机 IDLE')}
                        className="wb-btn text-[10px] !py-1.5 justify-center"
                      >
                        <span>回待机</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* 持久化保存按钮 */}
              <div className="mt-auto pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                <button
                  disabled={!connected || saving}
                  onClick={handleSaveToPi}
                  className="wb-btn wb-btn-primary w-full text-xs py-2"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? '写入中…' : '保存参数至树莓派 YAML'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* ==================== 模式 2：本机摄像头兼容模式 ==================== */
        <div className="p-3 space-y-2.5">
          {cameras.length > 1 && (
            <select
              value={selectedCamera}
              disabled={isLocalOn}
              onChange={(e) => setSelectedCamera(e.target.value)}
              className="wb-input text-xs"
            >
              {cameras.map((cam) => (
                <option key={cam.deviceId} value={cam.deviceId}>
                  {cam.label}
                </option>
              ))}
            </select>
          )}
          <div className="relative h-60 rounded-xl bg-black overflow-hidden flex items-center justify-center">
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
          <div className="flex gap-2">
            {!isLocalOn ? (
              <button onClick={startLocalCamera} className="wb-btn wb-btn-primary flex-1 text-xs">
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

export default VideoPanel;
