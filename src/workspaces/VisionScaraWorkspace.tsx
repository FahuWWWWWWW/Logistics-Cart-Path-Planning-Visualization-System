import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pipette, Save, ShieldCheck, Sliders, SunMedium, Wrench } from 'lucide-react';
import {
  CameraIspParams,
  captureVisionToPi,
  DiscoveredLanDevice,
  discoverLanDevices,
  fetchLanBeaconPeers,
  fetchVisionHealth,
  fetchVisionParams,
  getVisionSnapshotUrl,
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
import { useComm } from '../contexts/CommContext';
import { useAppToast } from '../contexts/AppToastContext';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import { VideoSourceMode, VisionStreamStage } from './vision/VisionStreamStage';
import {
  Scara4DofStageDeck,
  ScaraExternalTarget,
  ScaraLiveFrame,
} from './vision/Scara4DofStageDeck';
import { Scara4DofPose, ScaraWorldBlocksState } from '../core/scaraMotion';
import { LabColorTunerTab } from './vision/LabColorTunerTab';
import { RingTunerTab } from './vision/RingTunerTab';
import { IspScaraConfigTab } from './vision/IspScaraConfigTab';
import { ScaraAcceptanceTab } from './vision/ScaraAcceptanceTab';
import { ScaraLiveControlPanel } from './vision/ScaraLiveControlPanel';
import { useScaraState } from '../core/telemetryStore';

type RightSubTab = 'color' | 'ring' | 'isp' | 'live' | 'acceptance';

const DEFAULT_ISP_STATE: CameraIspParams = {
  auto_exposure: true,
  exposure: -6,
  auto_wb: true,
  wb_temp: 4600,
  gain: 0,
  anti_flicker_50hz: true,
};

const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

/**
 * 独立懒加载子工作台 · 02 视觉调参 & 2.1 并联 SCARA 执行验收台（Phase 3）
 * - 左侧 100% 留给高清视觉画面与点击吸管取色
 * - 右侧 4 个紧凑子页：① 6色LAB / ② 圆环4参 / ③ ISP与高低位 / ④ 2.1 SCARA 落点可达性与执行验收
 */
const VisionScaraWorkspace: React.FC = () => {
  const { serial, visionUrl, setVisionUrl } = useComm();
  const { pushToast } = useAppToast();
  const scaraState = useScaraState();

  const [sourceMode, setSourceMode] = useState<VideoSourceMode>('remote');
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discoveredDevices, setDiscoveredDevices] = useState<DiscoveredLanDevice[]>([]);
  const [remoteError, setRemoteError] = useState('');
  const [streamNonce, setStreamNonce] = useState(0);

  const [viewType, setViewType] = useState<VisionViewType>('annotated');
  const [previewMode, setPreviewMode] = useState<VisionPreviewMode>('color');
  const [showCrosshair, setShowCrosshair] = useState(true);
  const [rightTab, setRightTab] = useState<RightSubTab>('acceptance');
  const [health, setHealth] = useState<VisionHealthResponse | null>(null);

  const [colors, setColors] = useState<Record<string, LabColorRange>>({});
  const [selectedColor, setSelectedColor] = useState<string>('red_cube');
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

  const [sampled, setSampled] = useState<SampleLabResponse | null>(null);
  const [tolL, setTolL] = useState(50);
  const [tolA, setTolA] = useState(20);
  const [tolB, setTolB] = useState(20);
  const [saving, setSaving] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [liveScaraFrame, setLiveScaraFrame] = useState<ScaraLiveFrame | null>(null);
  const [acceptancePreviewTarget, setAcceptancePreviewTarget] = useState<ScaraExternalTarget | null>(null);
  // 矮屏自适应（如树莓派 7 寸 1024×600）：默认全高显示视觉流，绝不压成 60px 黑细缝；常规屏保持上下分屏
  const [leftPaneMode, setLeftPaneMode] = useState<'split' | 'vision' | 'scara'>(() =>
    typeof window !== 'undefined' && window.innerHeight <= 700 ? 'vision' : 'split'
  );

  const handlePreviewScaraTarget = useCallback(
    (
      pose: Scara4DofPose,
      label: string,
      sceneKind: 'turntable' | 'rings',
      blocks: ScaraWorldBlocksState
    ) => {
      setAcceptancePreviewTarget({
        pose,
        label,
        sceneKind,
        blocks,
        nonce: Date.now() + Math.random(),
      });
    },
    []
  );

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didAutoConnectRef = useRef(false);

  const connectRemote = useCallback(
    async (targetUrl?: string) => {
      const base = saveVisionBaseUrl(targetUrl ?? visionUrl);
      setVisionUrl(base);
      setConnecting(true);
      setRemoteError('');
      try {
        const [h, p] = await Promise.all([fetchVisionHealth(base), fetchVisionParams(base)]);
        setHealth(h);
        setColors(p.colors || {});
        setSelectedColor(p.selected_color || Object.keys(p.colors || {})[0] || 'red_cube');
        if (p.ring && typeof p.ring.block_size === 'number') setRingParams(p.ring);
        if (p.isp) setIspParams({ ...DEFAULT_ISP_STATE, ...p.isp });
        if (p.height_mode === 'high' || p.height_mode === 'low') setHeightMode(p.height_mode);
        if (typeof p.t_lead_ms === 'number') setTLeadMs(p.t_lead_ms);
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
    [visionUrl, setVisionUrl]
  );

  // 首次进入工作台自动尝试静默探测一次远端视觉服务，同时 0ms 感知局域网 UDP 广播信标
  useEffect(() => {
    if (sourceMode === 'remote' && !didAutoConnectRef.current) {
      didAutoConnectRef.current = true;
      connectRemote();
      fetchLanBeaconPeers()
        .then((peers) => {
          if (peers.length > 0) setDiscoveredDevices(peers);
        })
        .catch(() => {});
    }
  }, [sourceMode, connectRemote]);

  // 远端在线时每 1s 轮询轻量 /api/vision/health
  useEffect(() => {
    if (sourceMode !== 'remote' || !connected) return;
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
  }, [sourceMode, connected, visionUrl]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  const pushParamsDebounced = useCallback(
    (patch: Parameters<typeof updateVisionParams>[1]) => {
      if (!connected) return;
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        updateVisionParams(visionUrl, patch).catch((err) => {
          pushToast(`参数同步失败: ${err?.message ?? err}`, 'warning');
        });
      }, 80);
    },
    [connected, visionUrl, pushToast]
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
      if (toastMsg) pushToast(toastMsg, 'success');
    } catch (err: any) {
      pushToast(`视觉参数更新失败: ${err?.message ?? err}`, 'error');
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
      const res = await triggerVisionSimTask(visionUrl, { task, target_color: selectedColor });
      setHeightMode(res.height_mode);
      pushToast(`已触发视觉联测：${label}`, 'info');
    } catch (err: any) {
      pushToast(`模拟任务下发失败: ${err?.message ?? err}`, 'warning');
    } finally {
      setSimTaskBusy(false);
    }
  };

  const handleImageClick = async (e: React.MouseEvent<HTMLImageElement>) => {
    if (!connected) return;
    const img = e.currentTarget;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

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
      setRightTab('color');
    } catch (err: any) {
      pushToast(`吸管取色失败: ${err?.message ?? err}`, 'warning');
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

  const handleAddColor = (cleanName: string) => {
    const baseRange: LabColorRange = sampled
      ? {
          lower: [clampByte(sampled.lab[0] - tolL), clampByte(sampled.lab[1] - tolA), clampByte(sampled.lab[2] - tolB)],
          upper: [clampByte(sampled.lab[0] + tolL), clampByte(sampled.lab[1] + tolA), clampByte(sampled.lab[2] + tolB)],
        }
      : { lower: [0, 110, 110], upper: [255, 160, 160] };
    handleImmediatePatch({ colors: { [cleanName]: baseRange }, selected_color: cleanName }, `已新增颜色配置: ${cleanName}`);
  };

  const handleSaveToPi = async () => {
    if (!connected) return;
    setSaving(true);
    try {
      const res = await saveVisionConfigs(visionUrl);
      pushToast(`已保存至树莓派: ${res.saved.join(', ')}`, 'success');
    } catch (err: any) {
      pushToast(`保存失败: ${err?.message ?? err}`, 'error');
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
      pushToast(`已抓拍 ${res.files.length} 张至树莓派 logs/captures/${res.prefix}`, 'success');
    } catch (err: any) {
      pushToast(`抓拍失败: ${err?.message ?? err}`, 'error');
    } finally {
      setCapturing(false);
    }
  };

  const handleApplyDeviceBridge = useCallback(
    (device: DiscoveredLanDevice) => {
      if (!device.bridgeUrl) return;
      serial.setTransportMode('ws-bridge');
      serial.setBridgeUrl(device.bridgeUrl);
      pushToast(`已同步实车远程串口桥至 ${device.bridgeUrl}（切回路径联调页即可直接连板）`, 'success');
    },
    [serial, pushToast]
  );

  const handleSelectDeviceVision = useCallback(
    async (device: DiscoveredLanDevice) => {
      if (!device.visionUrl) return;
      await connectRemote(device.visionUrl);
    },
    [connectRemote]
  );

  const handleDiscoverRemote = useCallback(async () => {
    setDiscovering(true);
    setRemoteError('');
    try {
      const res = await discoverLanDevices(visionUrl);
      setDiscoveredDevices(res.devices);
      if (res.devices.length === 0) {
        const hint =
          res.mode === 'client-fallback'
            ? '未命中历史/本机视觉服务（当前桌面壳未含全网扫描后端，请升级新版桌面版或手动输入树莓派 IP）'
            : `已扫完 UDP 信标 / ARP / 物理网段 (${res.elapsedMs}ms)，暂未发现开机在线的树莓派 (:8080 / :8899)`;
        setRemoteError(hint);
        pushToast(hint, 'warning');
        return;
      }

      const visionReady = res.devices.filter((d) => d.visionOnline && d.visionUrl);
      if (visionReady.length === 1) {
        const best = visionReady[0];
        const viaLabel = best.source === 'udp-beacon' ? 'UDP信标秒命中' : `${best.source} · ${best.latencyMs}ms`;
        pushToast(
          `已发现 ${best.hostname || best.host} 视觉服务 (${best.fps.toFixed(1)} FPS · ${viaLabel})，正在连接…`,
          'success'
        );
        await connectRemote(best.visionUrl!);
        // 若没有额外的串口桥联动需求且只有 1 台设备，自动收起清单保持画面清爽
        if (res.devices.length === 1 && (!best.bridgeOnline || best.bridgeUrl === serial.bridgeUrl)) {
          setDiscoveredDevices([]);
        }
        return;
      }

      if (visionReady.length > 1) {
        pushToast(`在局域网发现 ${res.devices.length} 台设备（${visionReady.length} 台视觉在线），请在上方清单点选`, 'info');
        return;
      }

      // 发现了树莓派 :8899 串口桥但 :8080 视觉未开
      const first = res.devices[0];
      const msg = `发现树莓派 ${first.hostname || first.host} 的串口桥 (:${first.bridgePort})，但 :8080 视觉服务未启动；可先一键同步远程串口桥`;
      setRemoteError(msg);
      pushToast(msg, 'info');
    } catch (err: any) {
      pushToast(`搜寻局域网设备失败: ${err?.message ?? err}`, 'error');
    } finally {
      setDiscovering(false);
    }
  }, [visionUrl, serial.bridgeUrl, connectRemote, pushToast]);

  const handleDownloadSnapshot = () => {
    if (!connected) return;
    const a = document.createElement('a');
    a.href = getVisionSnapshotUrl(visionUrl, viewType);
    a.download = `vision_${viewType}_${Date.now()}.png`;
    a.click();
  };

  return (
    <div
      className="flex-1 min-w-0 min-h-0 flex flex-col lg:flex-row overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      {/* 左侧主舞台：常规屏上下分屏；矮屏 (<=700px) 默认全高视觉并支持一键切换 4DOF 演练/分屏 */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        <div
          className="h-7 px-2.5 border-b-2 flex items-center justify-between gap-2 shrink-0 select-none"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <span className="text-[10px] font-black font-mono-num uppercase tracking-wider truncate" style={{ color: 'var(--text-muted)' }}>
            STAGE VIEW · {leftPaneMode === 'vision' ? '视觉全高' : leftPaneMode === 'scara' ? '4DOF 演练全高' : '双视分屏'}
          </span>
          <div className="wb-segmented !border-2 !shadow-none shrink-0">
            {(
              [
                { id: 'vision', label: '视觉流' },
                { id: 'scara', label: '4DOF演练' },
                { id: 'split', label: '上下分屏' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setLeftPaneMode(item.id)}
                className={`wb-seg-btn !py-0 !px-2 !text-[10px] ${leftPaneMode === item.id ? 'active' : ''}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {leftPaneMode !== 'scara' && (
          <div className={leftPaneMode === 'vision' ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'basis-[54%] min-h-[260px] flex flex-col overflow-hidden'}>
            <SectionErrorBoundary name="视觉主视口">
              <VisionStreamStage
                sourceMode={sourceMode}
                onSourceModeChange={setSourceMode}
                visionUrl={visionUrl}
                onVisionUrlChange={setVisionUrl}
                connected={connected}
                connecting={connecting}
                discovering={discovering}
                remoteError={remoteError}
                streamNonce={streamNonce}
                viewType={viewType}
                onViewTypeChange={setViewType}
                previewMode={previewMode}
                onPreviewModeChange={(m) => handleImmediatePatch({ preview_mode: m })}
                showCrosshair={showCrosshair}
                onToggleCrosshair={() => handleImmediatePatch({ show_crosshair: !showCrosshair })}
                health={health}
                capturing={capturing}
                onConnectRemote={() => connectRemote()}
                onDiscoverRemote={handleDiscoverRemote}
                discoveredDevices={discoveredDevices}
                currentBridgeUrl={serial.bridgeUrl}
                onSelectDeviceVision={handleSelectDeviceVision}
                onApplyDeviceBridge={handleApplyDeviceBridge}
                onDismissDiscovered={() => setDiscoveredDevices([])}
                onImageClick={handleImageClick}
                onCaptureToPi={handleCaptureToPi}
                onDownloadSnapshot={handleDownloadSnapshot}
              />
            </SectionErrorBoundary>
          </div>
        )}

        {leftPaneMode !== 'vision' && (
          <div
            className={
              leftPaneMode === 'scara'
                ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
                : 'basis-[46%] min-h-[235px] border-t-4 flex flex-col overflow-hidden'
            }
            style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}
          >
            <SectionErrorBoundary name="2.1 SCARA 4DOF 双视图与动作组演练台" compact>
              <Scara4DofStageDeck
                externalTarget={acceptancePreviewTarget}
                onLiveFrame={setLiveScaraFrame}
              />
            </SectionErrorBoundary>
          </div>
        )}
      </div>

      {/* 右侧调参栏（1024px 小屏自动收窄为 304px，宽屏保留 348px） */}
      <aside
        className="w-full lg:w-[304px] xl:w-[348px] shrink-0 border-t-4 lg:border-t-0 lg:border-l-4 p-2.5 xl:p-3 flex flex-col gap-2 overflow-hidden text-xs"
        style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}
      >
        <div
          className="flex items-center justify-between gap-2 shrink-0 px-2.5 py-1.5 border-[3px]"
          style={{
            backgroundColor: 'var(--color-ink)',
            borderColor: 'var(--border-strong)',
            borderBottomColor: 'var(--color-poster-red)',
            color: 'var(--color-aged-paper)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="px-1.5 py-0.5 font-display text-[10px] font-black tracking-wider con-angle-neg3 shrink-0"
              style={{ backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }}
            >
              TUNER
            </span>
            <span className="font-display font-black text-xs tracking-wide truncate">
              调参 &amp; 执行验收
            </span>
          </div>
          <span
            className="px-1.5 py-0.5 text-[10px] font-display font-black tracking-wider shrink-0"
            style={{
              backgroundColor: connected ? 'var(--color-gold)' : 'transparent',
              color: connected ? 'var(--color-ink)' : 'var(--color-gold)',
              border: connected ? 'none' : '1.5px solid var(--color-gold)',
            }}
          >
            {connected ? 'ONLINE' : 'STANDBY'}
          </span>
        </div>

        <div className="wb-segmented grid grid-cols-5 w-full shrink-0">
          <button
            onClick={() => {
              setRightTab('color');
              if (connected) handleImmediatePatch({ preview_mode: 'color' });
            }}
            className={`wb-seg-btn !py-1 !px-0.5 text-[9.5px] ${rightTab === 'color' ? 'active' : ''}`}
          >
            <Pipette className="w-3 h-3" />
            <span>LAB</span>
          </button>
          <button
            onClick={() => {
              setRightTab('ring');
              if (connected) handleImmediatePatch({ preview_mode: 'ring' });
            }}
            className={`wb-seg-btn !py-1 !px-0.5 text-[9.5px] ${rightTab === 'ring' ? 'active' : ''}`}
          >
            <Sliders className="w-3 h-3" />
            <span>圆环</span>
          </button>
          <button
            onClick={() => setRightTab('isp')}
            className={`wb-seg-btn !py-1 !px-0.5 text-[9.5px] ${rightTab === 'isp' ? 'active' : ''}`}
          >
            <SunMedium className="w-3 h-3" />
            <span>ISP</span>
          </button>
          <button
            onClick={() => setRightTab('live')}
            className={`wb-seg-btn !py-1 !px-0.5 text-[9.5px] relative ${rightTab === 'live' ? 'active' : ''}`}
            title="双达妙 DM-J4310-2EC & 270° 储物盘实机统一 JSON 直控"
          >
            <Wrench className="w-3 h-3" />
            <span>直控</span>
            {serial.isConnected && scaraState && (
              <span
                className="w-1.5 h-1.5 rounded-full inline-block shrink-0"
                style={{ backgroundColor: scaraState.faultCode ? 'var(--danger)' : 'var(--success)' }}
              />
            )}
          </button>
          <button
            onClick={() => setRightTab('acceptance')}
            className={`wb-seg-btn !py-1 !px-0.5 text-[9.5px] ${rightTab === 'acceptance' ? 'active' : ''}`}
          >
            <ShieldCheck className="w-3 h-3" />
            <span>验收</span>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto pr-0.5">
          {rightTab === 'color' && (
            <SectionErrorBoundary name="6色LAB调参" compact>
              <LabColorTunerTab
                connected={connected}
                colors={colors}
                selectedColor={selectedColor}
                sampled={sampled}
                tolL={tolL}
                tolA={tolA}
                tolB={tolB}
                onTolChange={(ch, v) => {
                  if (ch === 'L') setTolL(v);
                  else if (ch === 'A') setTolA(v);
                  else setTolB(v);
                }}
                onSelectColor={(c) => {
                  setSelectedColor(c);
                  handleImmediatePatch({ selected_color: c, preview_mode: 'color' });
                }}
                onEnsureSixColors={() =>
                  handleImmediatePatch(
                    { ensure_2027_six_colors: true },
                    '已补齐 2027 六色默认 LAB 模板（红/黄/蓝/绿/黑/浅蓝）'
                  )
                }
                onDeleteColor={(c) => handleImmediatePatch({ delete_color: c }, `已删除 ${c}`)}
                onApplySampledTolerance={applySampledTolerance}
                onLabChannelChange={handleLabChannelChange}
                onAddColor={handleAddColor}
              />
            </SectionErrorBoundary>
          )}

          {rightTab === 'ring' && (
            <SectionErrorBoundary name="圆环4参数" compact>
              <RingTunerTab ringParams={ringParams} onRingChange={handleRingChange} />
            </SectionErrorBoundary>
          )}

          {rightTab === 'isp' && (
            <SectionErrorBoundary name="ISP与高低位" compact>
              <IspScaraConfigTab
                connected={connected}
                ispParams={ispParams}
                heightMode={heightMode}
                tLeadMs={tLeadMs}
                selectedColor={selectedColor}
                simTaskBusy={simTaskBusy}
                onIspChange={handleIspChange}
                onSelectHeightMode={(m) => {
                  setHeightMode(m);
                  handleImmediatePatch(
                    { height_mode: m, preview_mode: m === 'high' ? 'color' : 'ring' },
                    m === 'high' ? '已切换至 High 高位转盘模式' : '已切换至 Low 低位圆环模式'
                  );
                }}
                onTLeadChange={(v) => {
                  setTLeadMs(v);
                  pushParamsDebounced({ t_lead_ms: v });
                }}
                onTriggerSimTask={handleTriggerSimTask}
              />
            </SectionErrorBoundary>
          )}

          {rightTab === 'live' && (
            <SectionErrorBoundary name="2.1 并联 SCARA 双达妙实机直控" compact>
              <ScaraLiveControlPanel />
            </SectionErrorBoundary>
          )}

          {rightTab === 'acceptance' && (
            <SectionErrorBoundary name="2.1 SCARA YZ 侧视剖面与执行验收" compact>
              <ScaraAcceptanceTab
                visionHealth={health}
                visionOnline={connected}
                liveFrame={liveScaraFrame}
                onPreviewTarget={handlePreviewScaraTarget}
              />
            </SectionErrorBoundary>
          )}
        </div>

        {/* 视觉参数持久化按钮（仅在视觉调参 3 页显示，直控/验收页释放完整高度） */}
        {rightTab !== 'acceptance' && rightTab !== 'live' && (
          <div className="pt-2 border-t shrink-0" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              disabled={!connected || saving}
              onClick={handleSaveToPi}
              className="wb-btn wb-btn-primary w-full text-xs py-2"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? '写入中…' : '保存参数至树莓派 YAML'}</span>
            </button>
          </div>
        )}
      </aside>
    </div>
  );
};

export default VisionScaraWorkspace;
