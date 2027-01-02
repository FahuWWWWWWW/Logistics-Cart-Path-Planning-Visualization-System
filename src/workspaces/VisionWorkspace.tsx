import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Pipette, Save, Sliders, SunMedium, Trash2, UploadCloud } from 'lucide-react';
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
import {
  BUILTIN_VISION_PRESETS,
  cloneLabColors,
  createVisionPreset,
  DEFAULT_SIX_COLORS_LAB,
  loadCustomVisionPresets,
  saveCustomVisionPresets,
  VisionScenePreset,
} from '../core/visionTuningTools';
import { SCARA_FSM_LABELS } from '../types';
import { telemetryStore, useScaraState } from '../core/telemetryStore';
import { useComm } from '../contexts/CommContext';
import { useAppToast } from '../contexts/AppToastContext';
import ConSelect from '../components/ui/ConSelect';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import { ModuleManualButton } from '../components/ModuleManualModal';
import { VideoSourceMode, VisionStreamStage } from './vision/VisionStreamStage';
import { LabColorTunerTab } from './vision/LabColorTunerTab';
import { RingTunerTab } from './vision/RingTunerTab';
import { IspScaraConfigTab } from './vision/IspScaraConfigTab';

type VisionSubTab = 'color' | 'ring' | 'isp';

const DEFAULT_ISP_STATE: CameraIspParams = {
  auto_exposure: true,
  exposure: -6,
  auto_wb: true,
  wb_temp: 4600,
  gain: 0,
  anti_flicker_50hz: true,
};

const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

interface VisionWorkspaceProps {
  onJumpToScara?: () => void;
}

/**
 * 独立工作台 · 02 视觉矫正流与调参台
 * - 左侧 100% 满血高度给高清 MJPEG 视觉流与吸管取色
 * - 底部常驻「SCARA 实机状态联动条」，实时读取 telemetryStore.scaraCell，支持一键带偏置跳转 SCARA 微调
 * - 实时将 /api/vision/health 识别快照同步进 telemetryStore.visionSnapshotCell 供 SCARA 板块零负担消费
 */
const VisionWorkspace: React.FC<VisionWorkspaceProps> = ({ onJumpToScara }) => {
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
  const [rightTab, setRightTab] = useState<VisionSubTab>('color');
  const [health, setHealth] = useState<VisionHealthResponse | null>(null);

  const [colors, setColors] = useState<Record<string, LabColorRange>>(() =>
    cloneLabColors(DEFAULT_SIX_COLORS_LAB)
  );
  const [selectedColor, setSelectedColor] = useState<string>('red_cube');
  const [customPresets, setCustomPresets] = useState<VisionScenePreset[]>(() =>
    loadCustomVisionPresets()
  );
  const [activePresetId, setActivePresetId] = useState<string>(BUILTIN_VISION_PRESETS[0].id);
  const [savingPresetMode, setSavingPresetMode] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState('');
  const [syncingAll, setSyncingAll] = useState(false);
  const allPresets = useMemo(
    () => [...BUILTIN_VISION_PRESETS, ...customPresets],
    [customPresets]
  );
  const activePreset = useMemo(
    () => allPresets.find((p) => p.id === activePresetId) ?? allPresets[0],
    [allPresets, activePresetId]
  );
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

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didAutoConnectRef = useRef(false);

  // 将实时健康与目标偏置写入全局跨工作台状态槽，供 SCARA 板块零耦合共享
  useEffect(() => {
    telemetryStore.setVisionSnapshot({ online: connected, health });
  }, [connected, health]);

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

  // 远端在线时每 1s 轮询轻量 /api/vision/health 并同步全局状态槽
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
    if (!connected) {
      if (toastMsg) pushToast(`${toastMsg}（离线暂存，连上树莓派后点全量同步）`, 'info');
      return;
    }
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

  const handleApplyPreset = async (presetId: string) => {
    const preset = allPresets.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePresetId(preset.id);
    const nextColors = cloneLabColors(preset.colors);
    setColors(nextColors);
    setIspParams({ ...preset.isp });
    setRingParams({ ...preset.ring });
    setHeightMode(preset.height_mode);
    setTLeadMs(preset.t_lead_ms);
    if (!nextColors[selectedColor]) {
      setSelectedColor(Object.keys(nextColors)[0] || 'red_cube');
    }
    if (connected) {
      await handleImmediatePatch(
        {
          colors: nextColors,
          isp: preset.isp,
          ring: preset.ring,
          height_mode: preset.height_mode,
          t_lead_ms: preset.t_lead_ms,
        },
        `已切换并热推光照预设：${preset.name}`
      );
    } else {
      pushToast(`已切换本地光照预设：${preset.name}（连上树莓派后可一键全量同步）`, 'info');
    }
  };

  const handleConfirmSavePreset = () => {
    const name = presetNameInput.trim() || `现场预设_${customPresets.length + 1}`;
    const created = createVisionPreset(name, {
      isp: ispParams,
      colors,
      ring: ringParams,
      height_mode: heightMode,
      t_lead_ms: tLeadMs,
    });
    const nextList = [...customPresets, created];
    setCustomPresets(nextList);
    saveCustomVisionPresets(nextList);
    setActivePresetId(created.id);
    setSavingPresetMode(false);
    setPresetNameInput('');
    pushToast(`已保存光照预设「${created.name}」至本地`, 'success');
  };

  const handleDeleteActivePreset = () => {
    if (!activePreset || activePreset.builtin) return;
    const nextList = customPresets.filter((p) => p.id !== activePreset.id);
    setCustomPresets(nextList);
    saveCustomVisionPresets(nextList);
    setActivePresetId(BUILTIN_VISION_PRESETS[0].id);
    pushToast(`已删除预设「${activePreset.name}」`, 'info');
  };

  const handleSyncAllToPi = async () => {
    if (!connected) return;
    setSyncingAll(true);
    try {
      await updateVisionParams(visionUrl, {
        colors,
        selected_color: selectedColor,
        ring: ringParams,
        isp: ispParams,
        height_mode: heightMode,
        t_lead_ms: tLeadMs,
      });
      pushToast('已将当前整套 6色LAB / 圆环 / ISP 全量同步至树莓派', 'success');
    } catch (err: any) {
      pushToast(`全量同步失败: ${err?.message ?? err}`, 'error');
    } finally {
      setSyncingAll(false);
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
    setColors((prev) => ({ ...prev, [cleanName]: baseRange }));
    setSelectedColor(cleanName);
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
        if (res.devices.length === 1 && (!best.bridgeOnline || best.bridgeUrl === serial.bridgeUrl)) {
          setDiscoveredDevices([]);
        }
        return;
      }

      if (visionReady.length > 1) {
        pushToast(`在局域网发现 ${res.devices.length} 台设备（${visionReady.length} 台视觉在线），请在上方清单点选`, 'info');
        return;
      }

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

  const scaraFsmLabel = scaraState
    ? SCARA_FSM_LABELS[scaraState.fsm]?.label ?? `FSM_${scaraState.fsm}`
    : '未连接';
  const hasVisionTarget =
    connected &&
    Boolean(health?.target?.found) &&
    health?.target?.phys_x_mm !== null &&
    health?.target?.phys_x_mm !== undefined &&
    health?.target?.phys_y_mm !== null &&
    health?.target?.phys_y_mm !== undefined;

  return (
    <div
      className="flex-1 min-w-0 min-h-0 flex flex-col lg:flex-row overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      {/* 左侧全高视觉矫正流主视口 + 底部 SCARA 实机状态联动条 */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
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
              activeLabRange={colors[selectedColor]}
              selectedColor={selectedColor}
              onOfflineSampled={(s) => {
                setSampled(s);
                setRightTab('color');
              }}
            />
          </SectionErrorBoundary>
        </div>

        {/* SCARA 跨板块实时联动状态条 */}
        <div
          className="h-9 px-3 border-t-[3px] flex items-center justify-between gap-2 shrink-0 text-[10.5px] font-mono-num tabular-nums"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0 truncate">
            <span
              className="px-1.5 py-px font-display text-[9.5px] font-black tracking-wider shrink-0"
              style={{ backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)' }}
            >
              SCARA
            </span>
            <span
              className="px-1.5 py-px border text-[9.5px] font-black shrink-0"
              style={{
                borderColor: scaraState?.faultCode ? 'var(--danger)' : 'var(--border-subtle)',
                color: scaraState?.faultCode
                  ? 'var(--danger)'
                  : serial.isConnected && scaraState
                    ? 'var(--success)'
                    : 'var(--text-muted)',
              }}
            >
              {serial.isConnected ? scaraFsmLabel : 'OFFLINE'}
            </span>
            {scaraState && serial.isConnected ? (
              <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                EE <strong>({scaraState.xMm.toFixed(1)}, {scaraState.yMm.toFixed(1)})mm</strong>
                <span className="mx-1.5 opacity-40">|</span>
                M1 {scaraState.j1Deg.toFixed(1)}° · M2 {scaraState.j2Deg.toFixed(1)}°
                <span className="mx-1.5 opacity-40">|</span>
                盘 {Math.round(scaraState.trayDeg)}°
                {scaraState.foldedSafe ? ' · 300×300 SAFE' : ''}
              </span>
            ) : (
              <span className="truncate font-sans" style={{ color: 'var(--text-muted)' }}>
                未连接 H7 机械臂遥测（连接后可同步显示 EE 坐标与关节角）
              </span>
            )}
          </div>

          {onJumpToScara && (
            <button
              type="button"
              onClick={onJumpToScara}
              className={`wb-btn !py-1 !px-2 text-[10px] shrink-0 whitespace-nowrap ${
                hasVisionTarget ? 'wb-btn-primary' : ''
              }`}
              title="带着当前实时识别偏差跳转到 SCARA 板块进行闭环微调"
            >
              <span>
                {hasVisionTarget
                  ? `带 (${health!.target.phys_x_mm!.toFixed(1)}, ${health!.target.phys_y_mm!.toFixed(1)})mm 去 SCARA 微调`
                  : '前往 SCARA 微调台'}
              </span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* 右侧视觉专属调参栏（LAB / 圆环 / ISP） */}
      <aside
        className="w-full lg:w-[304px] xl:w-[344px] shrink-0 border-t-4 lg:border-t-0 lg:border-l-4 p-2.5 xl:p-3 flex flex-col gap-2 overflow-hidden text-xs"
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
              VISION
            </span>
            <span className="font-display font-black text-xs tracking-wide truncate">
              视觉矫正 &amp; 参数整定
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <ModuleManualButton manualId="vision-preset-offline" darkHeader />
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
        </div>

        {/* 多场景光照预设档案条（1 秒热切 / 调崩秒回退） */}
        <div className="shrink-0 space-y-1">
          <div className="flex items-center gap-1">
            <ConSelect
              value={activePresetId}
              onChange={(id) => void handleApplyPreset(id)}
              size="sm"
              className="flex-1 min-w-0"
              ariaLabel="选择光照预设档案"
              options={allPresets.map((p) => ({
                value: p.id,
                badge: p.builtin ? '内置' : '自定',
                label: p.name,
              }))}
            />
            <button
              type="button"
              onClick={() => setSavingPresetMode((v) => !v)}
              className={`wb-btn !py-1 !px-2 text-[10px] shrink-0 ${savingPresetMode ? 'wb-btn-active' : ''}`}
              title="将当前整套 ISP + 6色LAB + 圆环 保存为新的光照预设"
            >
              存预设
            </button>
            {activePreset && !activePreset.builtin && (
              <button
                type="button"
                onClick={handleDeleteActivePreset}
                className="wb-btn !p-1 shrink-0"
                style={{ color: 'var(--danger)' }}
                title="删除当前自定义预设"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
          {savingPresetMode && (
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={presetNameInput}
                onChange={(e) => setPresetNameInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleConfirmSavePreset()}
                placeholder="输入场地名 (如 决赛南馆)"
                className="wb-input text-[10px] !py-0.5 flex-1 min-w-0"
              />
              <button type="button" onClick={handleConfirmSavePreset} className="wb-btn wb-btn-primary !py-0.5 !px-2 text-[10px] shrink-0">
                确定
              </button>
            </div>
          )}
        </div>

        <div className="wb-segmented grid grid-cols-3 w-full shrink-0">
          <button
            onClick={() => {
              setRightTab('color');
              if (connected) handleImmediatePatch({ preview_mode: 'color' });
            }}
            className={`wb-seg-btn !py-1 !px-1 text-[10px] ${rightTab === 'color' ? 'active' : ''}`}
          >
            <Pipette className="w-3 h-3" />
            <span>LAB</span>
          </button>
          <button
            onClick={() => {
              setRightTab('ring');
              if (connected) handleImmediatePatch({ preview_mode: 'ring' });
            }}
            className={`wb-seg-btn !py-1 !px-1 text-[10px] ${rightTab === 'ring' ? 'active' : ''}`}
          >
            <Sliders className="w-3 h-3" />
            <span>圆环</span>
          </button>
          <button
            onClick={() => setRightTab('isp')}
            className={`wb-seg-btn !py-1 !px-1 text-[10px] ${rightTab === 'isp' ? 'active' : ''}`}
          >
            <SunMedium className="w-3 h-3" />
            <span>ISP</span>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto pr-0.5">
          {rightTab === 'color' && (
            <SectionErrorBoundary name="6色LAB调参" compact>
              <LabColorTunerTab
                canEdit={connected || sourceMode === 'offline'}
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
                  if (connected) handleImmediatePatch({ selected_color: c, preview_mode: 'color' });
                }}
                onEnsureSixColors={() => {
                  const merged = { ...cloneLabColors(DEFAULT_SIX_COLORS_LAB), ...colors };
                  setColors(merged);
                  handleImmediatePatch(
                    { ensure_2027_six_colors: true },
                    '已补齐 2027 六色默认 LAB 模板（红/黄/蓝/绿/黑/浅蓝）'
                  );
                }}
                onDeleteColor={(c) => {
                  const next = { ...colors };
                  delete next[c];
                  setColors(next);
                  const fallback = Object.keys(next)[0] || 'red_cube';
                  if (selectedColor === c) setSelectedColor(fallback);
                  handleImmediatePatch({ delete_color: c }, `已删除 ${c}`);
                }}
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
        </div>

        <div className="pt-2 border-t shrink-0 space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <button
            disabled={!connected || syncingAll}
            onClick={() => void handleSyncAllToPi()}
            className="wb-btn wb-btn-cyan w-full text-[11px] py-1.5"
            title="将当前本地整套 6色LAB / 圆环 / ISP / 高低位 批量推送到树莓派内存"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span>{syncingAll ? '同步中…' : '全量同步当前参数至树莓派'}</span>
          </button>
          <button
            disabled={!connected || saving}
            onClick={handleSaveToPi}
            className="wb-btn wb-btn-primary w-full text-xs py-2"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? '写入中…' : '保存参数至树莓派 YAML'}</span>
          </button>
        </div>
      </aside>
    </div>
  );
};

export default VisionWorkspace;
