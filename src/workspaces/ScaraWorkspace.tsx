import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Crosshair,
  Eye,
  EyeOff,
  RefreshCw,
  ShieldCheck,
  Target,
  Wrench,
} from 'lucide-react';
import {
  fetchVisionHealth,
  getVisionStreamUrl,
  VisionViewType,
} from '../core/visionClient';
import {
  analyzeThreeRingErrors,
  CalibModelKey,
  HandEyePoint,
  RingErrorInput,
  solveMultiPointHandEye,
} from '../core/scaraCalibration';
import { telemetryStore, useScaraState, useVisionSnapshot } from '../core/telemetryStore';
import { useComm } from '../contexts/CommContext';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import {
  Scara4DofStageDeck,
  ScaraExternalTarget,
  ScaraLiveFrame,
} from './vision/Scara4DofStageDeck';
import { Scara4DofPose, ScaraWorldBlocksState } from '../core/scaraMotion';
import { ScaraLiveControlPanel } from './vision/ScaraLiveControlPanel';
import { ScaraAcceptanceTab } from './vision/ScaraAcceptanceTab';
import { ScaraCalibStage } from './vision/ScaraCalibStage';
import { ScaraCalibPanel, CalibHandEyeCfg, CalibRingGeometryCfg } from './vision/ScaraCalibPanel';

type ScaraRightTab = 'live' | 'calib' | 'acceptance';

interface ScaraWorkspaceProps {
  onJumpToVision?: () => void;
}

/**
 * 独立工作台 · 03 2.1 并联 SCARA 机械臂控制与视觉闭环台
 * - 左侧全高 4DOF 孪生双视图（实机 LIVE 跟随 + 动作组演练），支持一键折叠/展开右上角高清视觉画中画
 * - 顶部常驻「视觉闭环偏置桥接条」，自动以轻量 2Hz 轮询 /api/vision/health（不拉视频流，零负担）
 * - 右侧仅保留 2 个清爽页签：直控（默认，含视觉偏置一键叠加 XY / 直发 ARM_OFFSET）| 正视验收
 */
const ScaraWorkspace: React.FC<ScaraWorkspaceProps> = ({ onJumpToVision }) => {
  const { serial, visionUrl } = useComm();
  const scaraState = useScaraState();
  const visionSnap = useVisionSnapshot();

  const [rightTab, setRightTab] = useState<ScaraRightTab>('live');
  const [liveScaraFrame, setLiveScaraFrame] = useState<ScaraLiveFrame | null>(null);
  const [acceptancePreviewTarget, setAcceptancePreviewTarget] = useState<ScaraExternalTarget | null>(null);
  const [pickedXy, setPickedXy] = useState<{ x: number; y: number; nonce: number } | null>(null);
  const [showVisionPip, setShowVisionPip] = useState(false);
  const [pipView, setPipView] = useState<VisionViewType>('annotated');
  const [pipNonce, setPipNonce] = useState(0);
  const [pipError, setPipError] = useState(false);

  // 标定归因工作台状态提升至工作台层级，切换页签不丢已采数据
  const [calibSubMode, setCalibSubMode] = useState<'rings' | 'handeye'>('rings');
  const [selectedRingIdx, setSelectedRingIdx] = useState<0 | 1 | 2>(1);
  const [calibCfg, setCalibCfg] = useState<CalibRingGeometryCfg>({
    ringYMm: 245,
    pitchMm: 150,
    curMmPx: 0.28,
  });
  const [ringErrors, setRingErrors] = useState<RingErrorInput[]>([
    { ex: 0, ey: 0 },
    { ex: 0, ey: 0 },
    { ex: 0, ey: 0 },
  ]);
  const [applyModelPref, setApplyModelPref] = useState<'auto' | CalibModelKey>('auto');
  const [calibHeightMode, setCalibHeightMode] = useState<'high' | 'low'>('low');
  const [handEyeCfgMap, setHandEyeCfgMap] = useState<{ high: CalibHandEyeCfg; low: CalibHandEyeCfg }>({
    high: { imageCx: 320, imageCy: 240, endYawDeg: 0, flipY: true },
    low: { imageCx: 320, imageCy: 240, endYawDeg: 0, flipY: true },
  });
  const [handEyeHighPoints, setHandEyeHighPoints] = useState<HandEyePoint[]>([]);
  const [handEyeLowPoints, setHandEyeLowPoints] = useState<HandEyePoint[]>([]);

  const ringAnalysis = useMemo(
    () =>
      analyzeThreeRingErrors(ringErrors, {
        ringYMm: calibCfg.ringYMm,
        pitchMm: calibCfg.pitchMm,
        curMmPx: calibCfg.curMmPx,
        curZoffLDeg: scaraState?.zoffL ?? 90,
        curZoffRDeg: scaraState?.zoffR ?? 90,
        applyModelPref,
      }),
    [ringErrors, calibCfg, scaraState?.zoffL, scaraState?.zoffR, applyModelPref]
  );

  const highFit = useMemo(
    () => solveMultiPointHandEye(handEyeHighPoints, handEyeCfgMap.high),
    [handEyeHighPoints, handEyeCfgMap.high]
  );
  const lowFit = useMemo(
    () => solveMultiPointHandEye(handEyeLowPoints, handEyeCfgMap.low),
    [handEyeLowPoints, handEyeCfgMap.low]
  );

  const handleChangeRingError = useCallback((idx: 0 | 1 | 2, ex: number, ey: number) => {
    setRingErrors((prev) => prev.map((it, i) => (i === idx ? { ex, ey } : it)));
  }, []);

  const handlePickXy = useCallback((x: number, y: number) => {
    setPickedXy({ x, y, nonce: Date.now() + Math.random() });
  }, []);

  // 切入 SCARA 板块后自动保持 2Hz 轻量 /api/vision/health 轮询（不拉视频流，零编码开销）
  useEffect(() => {
    if (!visionUrl) return;
    let alive = true;
    const poll = () => {
      fetchVisionHealth(visionUrl)
        .then((h) => {
          if (alive) telemetryStore.setVisionSnapshot({ online: true, health: h });
        })
        .catch(() => {
          if (alive) telemetryStore.setVisionSnapshot({ online: false, health: null });
        });
    };
    poll();
    const id = window.setInterval(poll, 500);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [visionUrl]);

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

  const health = visionSnap.health;
  const target = visionSnap.online ? health?.target : undefined;
  const hasPhysOffset =
    Boolean(target?.found) &&
    target?.phys_x_mm !== null &&
    target?.phys_x_mm !== undefined &&
    target?.phys_y_mm !== null &&
    target?.phys_y_mm !== undefined;

  return (
    <div
      className="flex-1 min-w-0 min-h-0 flex flex-col lg:flex-row overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      {/* 左侧全高 SCARA 双视图舞台 + 顶部视觉偏置桥接条 + 可折叠视觉画中画 */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden relative">
        {/* 顶部视觉闭环偏置桥接条 */}
        <div
          className="h-9 px-3 border-b-[3px] flex items-center justify-between gap-2 shrink-0 text-[10.5px] font-mono-num tabular-nums select-none"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0 truncate">
            <span
              className="px-1.5 py-px font-display text-[9.5px] font-black tracking-wider shrink-0"
              style={{
                backgroundColor: visionSnap.online ? 'var(--color-ink)' : 'var(--bg-elevated)',
                color: visionSnap.online ? 'var(--color-gold)' : 'var(--text-muted)',
                border: visionSnap.online ? 'none' : '1px solid var(--border-subtle)',
              }}
            >
              VISION LINK
            </span>
            <span
              className="inline-flex items-center gap-1 px-1.5 py-px border text-[9.5px] font-black shrink-0"
              style={{
                borderColor: hasPhysOffset ? 'var(--success)' : 'var(--border-subtle)',
                color: hasPhysOffset ? 'var(--success)' : visionSnap.online ? 'var(--cyan)' : 'var(--text-muted)',
              }}
            >
              <Crosshair className="w-2.5 h-2.5" />
              <span>
                {!visionSnap.online
                  ? '视觉离线'
                  : hasPhysOffset
                    ? `${target!.label || 'LOCKED'} (${target!.phys_x_mm! >= 0 ? '+' : ''}${target!.phys_x_mm!.toFixed(1)}, ${target!.phys_y_mm! >= 0 ? '+' : ''}${target!.phys_y_mm!.toFixed(1)})mm`
                    : 'SEARCHING'}
              </span>
            </span>

            {visionSnap.online && health?.turntable && (
              <span className="hidden xl:inline text-[10px] shrink-0" style={{ color: 'var(--text-secondary)' }}>
                ω {health.turntable.omega_deg_s >= 0 ? '+' : ''}{health.turntable.omega_deg_s.toFixed(1)}°/s
                {health.turntable.eta_s !== null ? ` · ETA ${health.turntable.eta_s.toFixed(2)}s` : ''}
              </span>
            )}
            {visionSnap.online && health?.align && (
              <span className="hidden xl:inline text-[10px] shrink-0" style={{ color: 'var(--warning)' }}>
                Δθ {health.align.delta_theta_deg >= 0 ? '+' : ''}{health.align.delta_theta_deg.toFixed(2)}°
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setPipError(false);
                setPipNonce((n) => n + 1);
                setShowVisionPip((v) => !v);
              }}
              className={`wb-btn !py-0.5 !px-2 text-[10px] ${showVisionPip ? 'wb-btn-active' : ''}`}
              title="折叠/展开实时视觉画中画，对照画面微调机械臂"
            >
              {showVisionPip ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
              <span>{showVisionPip ? '收起视觉窗' : '视觉画中画'}</span>
            </button>
            {onJumpToVision && (
              <button
                type="button"
                onClick={onJumpToVision}
                className="wb-btn !py-0.5 !px-2 text-[10px]"
                title="前往左侧『视觉』板块调整 LAB / 圆环 / 相机 ISP 参数"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>视觉调参</span>
              </button>
            )}
          </div>
        </div>

        {/* 左侧大舞台：标定归因页切为高清靶心/手眼散点画布，其余页保持 2.1 双视图 */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {rightTab === 'calib' ? (
            <SectionErrorBoundary name="2.1 SCARA 标定与双模型归因舞台" compact>
              <ScaraCalibStage
                subMode={calibSubMode}
                selectedRingIdx={selectedRingIdx}
                onSelectRingIdx={setSelectedRingIdx}
                ringYMm={calibCfg.ringYMm}
                pitchMm={calibCfg.pitchMm}
                ringErrors={ringErrors}
                onChangeRingError={handleChangeRingError}
                ringAnalysis={ringAnalysis}
                heightMode={calibHeightMode}
                imageCx={handEyeCfgMap[calibHeightMode].imageCx}
                imageCy={handEyeCfgMap[calibHeightMode].imageCy}
                handEyePoints={calibHeightMode === 'high' ? handEyeHighPoints : handEyeLowPoints}
                handEyeFit={calibHeightMode === 'high' ? highFit : lowFit}
              />
            </SectionErrorBoundary>
          ) : (
            <SectionErrorBoundary name="2.1 SCARA 4DOF 双视图与实机孪生台" compact>
              <Scara4DofStageDeck
                externalTarget={acceptancePreviewTarget}
                onLiveFrame={setLiveScaraFrame}
                onPickXy={handlePickXy}
              />
            </SectionErrorBoundary>
          )}
        </div>

        {/* 可折叠实时视觉画中画浮窗（默认隐藏，零视频流负担） */}
        {showVisionPip && (
          <div
            className="absolute top-12 right-3 w-[272px] sm:w-[300px] border-[3px] z-20 flex flex-col overflow-hidden"
            style={{
              backgroundColor: 'var(--color-ink)',
              borderColor: 'var(--color-gold)',
              boxShadow: '4px 4px 0 var(--border-strong)',
            }}
          >
            <div className="h-6 px-2 flex items-center justify-between gap-1 text-[9.5px] font-mono-num" style={{ color: 'var(--color-aged-paper)' }}>
              <span className="font-black truncate" style={{ color: 'var(--color-gold)' }}>
                {visionSnap.online && health ? `VIS · ${health.fps.toFixed(1)} FPS` : 'VIS · OFFLINE'}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {(['annotated', 'raw', 'mask'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => {
                      setPipError(false);
                      setPipView(v);
                    }}
                    className="px-1 border cursor-pointer"
                    style={{
                      borderColor: pipView === v ? 'var(--color-gold)' : 'rgba(242,232,213,0.25)',
                      color: pipView === v ? 'var(--color-ink)' : 'var(--color-aged-paper)',
                      backgroundColor: pipView === v ? 'var(--color-gold)' : 'transparent',
                    }}
                  >
                    {v === 'annotated' ? '标注' : v === 'raw' ? '原图' : '掩膜'}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setPipError(false);
                    setPipNonce((n) => n + 1);
                  }}
                  className="p-0.5 hover:text-[#ffd166] cursor-pointer"
                  title="重连画中画"
                >
                  <RefreshCw className="w-2.5 h-2.5" />
                </button>
              </div>
            </div>
            <div className="h-[195px] bg-[#141414] flex items-center justify-center">
              {!visionSnap.online || pipError ? (
                <div className="text-[10px] font-mono-num text-center px-3" style={{ color: 'var(--color-gold)' }}>
                  {visionSnap.online ? '视频流中断，点右上角重试' : '视觉服务未在线 (:8080)'}
                </div>
              ) : (
                <img
                  key={`${visionUrl}-${pipView}-${pipNonce}`}
                  src={getVisionStreamUrl(visionUrl, pipView, 20, 75)}
                  alt="SCARA 实时视觉画中画"
                  onError={() => setPipError(true)}
                  className="w-full h-full object-contain"
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* 右侧精简 2 页签：直控（默认，含视觉闭环微调条）| 正视验收 */}
      <aside
        className="w-full lg:w-[316px] xl:w-[356px] shrink-0 border-t-4 lg:border-t-0 lg:border-l-4 p-2.5 xl:p-3 flex flex-col gap-2 overflow-hidden text-xs"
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
              SCARA
            </span>
            <span className="font-display font-black text-xs tracking-wide truncate">
              2.1 双达妙直控 &amp; 验收
            </span>
          </div>
          <span
            className="px-1.5 py-0.5 text-[10px] font-display font-black tracking-wider shrink-0"
            style={{
              backgroundColor: serial.isConnected && scaraState ? 'var(--color-gold)' : 'transparent',
              color: serial.isConnected && scaraState ? 'var(--color-ink)' : 'var(--color-gold)',
              border: serial.isConnected && scaraState ? 'none' : '1.5px solid var(--color-gold)',
            }}
          >
            {serial.isConnected && scaraState ? 'ONLINE' : 'STANDBY'}
          </span>
        </div>

        <div className="wb-segmented grid grid-cols-3 w-full shrink-0">
          <button
            onClick={() => setRightTab('live')}
            className={`wb-seg-btn !py-1.5 !px-1.5 text-[10px] ${rightTab === 'live' ? 'active' : ''}`}
          >
            <Wrench className="w-3 h-3" />
            <span>实机直控</span>
            {serial.isConnected && scaraState && (
              <span
                className="w-1.5 h-1.5 rounded-full inline-block shrink-0"
                style={{ backgroundColor: scaraState.faultCode ? 'var(--danger)' : 'var(--success)' }}
              />
            )}
          </button>
          <button
            onClick={() => setRightTab('calib')}
            className={`wb-seg-btn !py-1.5 !px-1.5 text-[10px] ${rightTab === 'calib' ? 'active' : ''}`}
          >
            <Target className="w-3 h-3" />
            <span>标定归因</span>
          </button>
          <button
            onClick={() => setRightTab('acceptance')}
            className={`wb-seg-btn !py-1.5 !px-1.5 text-[10px] ${rightTab === 'acceptance' ? 'active' : ''}`}
          >
            <ShieldCheck className="w-3 h-3" />
            <span>正视验收</span>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto pr-0.5">
          {rightTab === 'live' ? (
            <SectionErrorBoundary name="2.1 并联 SCARA 双达妙实机直控" compact>
              <ScaraLiveControlPanel pickedXy={pickedXy} />
            </SectionErrorBoundary>
          ) : rightTab === 'calib' ? (
            <SectionErrorBoundary name="2.1 SCARA 标定归因控制栏" compact>
              <ScaraCalibPanel
                subMode={calibSubMode}
                onChangeSubMode={setCalibSubMode}
                selectedRingIdx={selectedRingIdx}
                onSelectRingIdx={setSelectedRingIdx}
                calibCfg={calibCfg}
                onChangeCalibCfg={(patch) => setCalibCfg((prev) => ({ ...prev, ...patch }))}
                ringErrors={ringErrors}
                onSetRingErrors={setRingErrors}
                onChangeRingError={handleChangeRingError}
                applyModelPref={applyModelPref}
                onChangeApplyModelPref={setApplyModelPref}
                ringAnalysis={ringAnalysis}
                heightMode={calibHeightMode}
                onChangeHeightMode={setCalibHeightMode}
                handEyeCfg={handEyeCfgMap[calibHeightMode]}
                onChangeHandEyeCfg={(m, patch) =>
                  setHandEyeCfgMap((prev) => ({ ...prev, [m]: { ...prev[m], ...patch } }))
                }
                handEyeHighPoints={handEyeHighPoints}
                handEyeLowPoints={handEyeLowPoints}
                onUpdateHandEyePoints={(m, next) =>
                  m === 'high' ? setHandEyeHighPoints(next) : setHandEyeLowPoints(next)
                }
                highFit={highFit}
                lowFit={lowFit}
                onImportArchive={(d) => {
                  if (d.ringErrors && d.ringErrors.length >= 3) setRingErrors(d.ringErrors.slice(0, 3));
                  if (d.highPoints) setHandEyeHighPoints(d.highPoints);
                  if (d.lowPoints) setHandEyeLowPoints(d.lowPoints);
                  if (d.calibCfg) setCalibCfg((prev) => ({ ...prev, ...d.calibCfg }));
                }}
              />
            </SectionErrorBoundary>
          ) : (
            <SectionErrorBoundary name="2.1 SCARA XZ 工作区正视与偏置验收" compact>
              <ScaraAcceptanceTab
                visionHealth={health}
                visionOnline={visionSnap.online}
                liveFrame={liveScaraFrame}
                onPreviewTarget={handlePreviewScaraTarget}
              />
            </SectionErrorBoundary>
          )}
        </div>
      </aside>
    </div>
  );
};

export default ScaraWorkspace;
