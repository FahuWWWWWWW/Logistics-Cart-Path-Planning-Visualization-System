import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  FolderOpen,
  Hammer,
  Move,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import ScaraArmIcon from '../icons/ScaraArmIcon';
import {
  DynamicObstacle,
  FirmwareDirInfo,
  FirmwareTaskKind,
  HeaderExportMode,
  isElectronDesktop,
  ParkingId,
  PlannerEngine,
  RouteGroup,
  RouteSegmentConfig,
  StartPoseOffset,
  StationId,
  StationOffsetMm,
  StationOffsetsMap,
  TopoEdgeId,
  TunableStationId,
  WorldPoint,
} from '../../types';
import {
  CELL_SIZE_M,
  EffectiveStartPose,
  PARKING_BOXES,
  START_POSE_OFFSET_MAX_MM,
  START_POSE_OFFSET_MIN_MM,
  START_POSE_YAW_MAX_DEG,
  START_POSE_YAW_MIN_DEG,
  STATION_OFFSET_MAX_MM,
  STATION_OFFSET_MIN_MM,
  STATION_OFFSET_STEP_MM,
  TOPO_EDGES,
  TUNABLE_STATIONS,
} from '../../core/constants';
import { downloadTextFile, generatePresetRouteHeader, generatePresetRouteHeaderBundle } from '../../core/exporter';
import { computeDwellBackfillPlan } from '../../core/scaraManifest';
import { buildScaraMissionBrief } from '../../core/scaraMissionBrief';
import { usePlannerContext } from '../../contexts/PlannerContext';
import { useAppToast } from '../../contexts/AppToastContext';

interface FieldExportTabProps {
  groups: RouteGroup[];
  activeGroupId: string;
  headerExportMode: HeaderExportMode;
  onHeaderExportModeChange: (mode: HeaderExportMode) => void;
  bundleGroupIds: string[];
  onToggleBundleGroupId: (groupId: string) => void;
  plannerEngine: PlannerEngine;
  narrowCorridorPenalty: number;
  onNarrowPenaltyChange: (val: number) => void;
  startParking: ParkingId;
  qrBoardYGrid: number;
  onQrBoardYChange: (y: number) => void;
  materialYGrid: number;
  onMaterialYChange: (y: number) => void;
  stations: Record<StationId, WorldPoint>;
  stationOffsets: StationOffsetsMap;
  onStationOffsetChange: (station: TunableStationId, patch: Partial<StationOffsetMm>) => void;
  startPoseOffset?: StartPoseOffset;
  effectiveStartPose: EffectiveStartPose;
  onStartPoseOffsetChange: (patch: Partial<StartPoseOffset>) => void;
  onResetStartPoseOffset: () => void;
  isStartPoseToolActive: boolean;
  onToggleStartPoseTool: () => void;
  onApplyTrainingFieldPreset: () => void;
  onApplyNationalStandardPreset: () => void;
  onSyncLatestBaseline: () => void;
  blockedEdges: TopoEdgeId[];
  onToggleTopoEdge: (edgeId: TopoEdgeId) => void;
  onToggleCenterE: () => void;
  obstacles: DynamicObstacle[];
  onRemoveObstacle: (id: string) => void;
  onClearObstacles: () => void;
  onRandomObstacles: (count: number) => void;
  segments: RouteSegmentConfig[];
  onDownloadHeader: () => void;
  onCopyHeader: (code: string) => void;
  onExportJson: () => void;
  onExportAllGroupsJson: () => void;
  onImportJsonClick: () => void;
  onResetAll: () => void;
  // Electron 桌面端原生固件直写与一键编译烧录
  firmwareDirInfo?: FirmwareDirInfo | null;
  firmwareTaskRunning?: boolean;
  onSelectFirmwareDir?: () => void;
  onDirectWriteHeader?: (content: string) => void;
  onRunFirmwareTask?: (kind: FirmwareTaskKind, customCommand?: string) => void;
  onCancelFirmwareTask?: () => void;
}

const FieldExportTab: React.FC<FieldExportTabProps> = ({
  groups,
  activeGroupId,
  headerExportMode,
  onHeaderExportModeChange,
  bundleGroupIds,
  onToggleBundleGroupId,
  plannerEngine,
  narrowCorridorPenalty,
  onNarrowPenaltyChange,
  startParking,
  qrBoardYGrid,
  onQrBoardYChange,
  materialYGrid,
  onMaterialYChange,
  stations,
  stationOffsets,
  onStationOffsetChange,
  startPoseOffset,
  effectiveStartPose,
  onStartPoseOffsetChange,
  onResetStartPoseOffset,
  isStartPoseToolActive,
  onToggleStartPoseTool,
  onApplyTrainingFieldPreset,
  onApplyNationalStandardPreset,
  onSyncLatestBaseline,
  blockedEdges,
  onToggleTopoEdge,
  onToggleCenterE,
  obstacles,
  onRemoveObstacle,
  onClearObstacles,
  onRandomObstacles,
  segments,
  onDownloadHeader,
  onCopyHeader,
  onExportJson,
  onExportAllGroupsJson,
  onImportJsonClick,
  onResetAll,
  firmwareDirInfo,
  firmwareTaskRunning = false,
  onSelectFirmwareDir,
  onDirectWriteHeader,
  onRunFirmwareTask,
  onCancelFirmwareTask,
}) => {
  const [showStartPosePanel, setShowStartPosePanel] = useState(true);
  const [showOffsetPanel, setShowOffsetPanel] = useState(false);
  const [customFlashCmd, setCustomFlashCmd] = useState('');
  const scaraFileInputRef = useRef<HTMLInputElement>(null);
  const isDesktop = isElectronDesktop();
  const {
    planner,
    scaraManifest,
    scaraAllowFallback,
    setScaraAllowFallback,
    importScaraManifestText,
    clearScaraManifest,
    applyScaraDwellBackfill,
  } = usePlannerContext();
  const { pushToast } = useAppToast();

  const scaraBackfillPreview = useMemo(
    () => computeDwellBackfillPlan(segments, scaraManifest, scaraAllowFallback),
    [segments, scaraManifest, scaraAllowFallback]
  );

  const handleScaraFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = importScaraManifestText(String(reader.result ?? ''));
      if (res.ok) {
        pushToast(
          `已导入 SCARA 动作组清单（${res.manifest.actions.length} 组 · ${res.manifest.robotModel}）`,
          'success'
        );
      } else {
        pushToast(`SCARA 动作组导入失败：${res.error}`, 'error');
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleBackfillDwells = () => {
    const plan = applyScaraDwellBackfill();
    if (!plan) return;
    if (plan.matchedSegCount === 0) {
      pushToast('当前路线组没有匹配到 SCARA 动作组的路段', 'warning');
      return;
    }
    if (plan.updates.length === 0) {
      pushToast(`已匹配的 ${plan.matchedSegCount} 个路段 dwell_ms 均已符合建议值`, 'info');
      return;
    }
    const segTags = plan.updates.map((u) => `S${u.segIdx + 1}`).join('/');
    const deltaS = plan.deltaDwellMs / 1000;
    const deltaLabel = `${deltaS >= 0 ? '+' : ''}${deltaS.toFixed(2)}s`;
    pushToast(
      `已回填 ${plan.updates.length} 段 (${segTags}) dwell_ms，总赛程预计耗时 ${deltaLabel}（可 Ctrl+Z 撤销）`,
      'success'
    );
  };

  useEffect(() => {
    if (firmwareDirInfo?.defaultFlashCmd && !customFlashCmd) {
      setCustomFlashCmd(firmwareDirInfo.defaultFlashCmd);
    }
  }, [firmwareDirInfo?.defaultFlashCmd]);

  const activeOffsetCount = useMemo(
    () =>
      TUNABLE_STATIONS.filter(({ id }) => {
        const off = stationOffsets[id];
        return off && (off.dxMm !== 0 || off.dyMm !== 0);
      }).length,
    [stationOffsets]
  );

  const activeGroupName = useMemo(
    () => groups.find((g) => g.id === activeGroupId)?.name,
    [groups, activeGroupId]
  );

  const headerPreview = useMemo(() => {
    if (headerExportMode === 'bundle') {
      const picked = groups.filter((g) => bundleGroupIds.includes(g.id));
      const exportGroups = picked.length > 0 ? picked : groups;
      return generatePresetRouteHeaderBundle({
        groups: exportGroups,
        defaultGroupId: activeGroupId,
        scaraManifest,
        scaraAllowFallback,
      });
    }
    return generatePresetRouteHeader({
      routeName: activeGroupName,
      startParking,
      qrBoardYGrid,
      materialYGrid,
      stationOffsets,
      startPoseOffset,
      blockedEdges,
      narrowCorridorPenalty,
      segments,
      scaraManifest,
      scaraAllowFallback,
    });
  }, [
    headerExportMode,
    groups,
    bundleGroupIds,
    activeGroupId,
    activeGroupName,
    startParking,
    qrBoardYGrid,
    materialYGrid,
    stationOffsets,
    startPoseOffset,
    blockedEdges,
    narrowCorridorPenalty,
    segments,
    scaraManifest,
    scaraAllowFallback,
  ]);

  const qrWorldX = qrBoardYGrid * CELL_SIZE_M;
  const matWorldY = materialYGrid * CELL_SIZE_M;

  return (
    <div className="space-y-3 text-xs">
      {/* 1. 现场随机参数（二维码板位置 + 拓扑窄道惩罚） */}
      <div className="wb-card p-3 space-y-3">
        <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          场地与规划参数
        </div>

        <div>
          <label className="wb-label flex justify-between">
            <span>底墙二维码板位置 (现场随机 X=22~26 格)</span>
            <span className="font-mono-num" style={{ color: 'var(--text-primary)' }}>
              格{qrBoardYGrid} / {qrWorldX.toFixed(2)}m
            </span>
          </label>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={22}
              max={26}
              step={1}
              value={qrBoardYGrid}
              onChange={(e) => onQrBoardYChange(Number(e.target.value))}
              className="wb-range flex-1"
            />
            <button
              onClick={() => onQrBoardYChange(22 + Math.floor(Math.random() * 5))}
              className="wb-btn text-[11px] py-1"
            >
              随机
            </button>
          </div>
        </div>

        <div>
          <label className="wb-label flex justify-between">
            <span>右墙原料区 Ø300 转盘位置 (现场随机 Y=22~26 格)</span>
            <span className="font-mono-num" style={{ color: 'var(--text-primary)' }}>
              格{materialYGrid} / {matWorldY.toFixed(2)}m
            </span>
          </label>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={22}
              max={26}
              step={1}
              value={materialYGrid}
              onChange={(e) => onMaterialYChange(Number(e.target.value))}
              className="wb-range flex-1"
            />
            <button
              onClick={() => onMaterialYChange(22 + Math.floor(Math.random() * 5))}
              className="wb-btn text-[11px] py-1"
            >
              随机
            </button>
          </div>
        </div>

        {plannerEngine === 'topology' && (
          <div>
            <label className="wb-label flex justify-between">
              <span>400mm 窄走廊安全权重系数 (Floyd-Warshall)</span>
              <span className="font-mono-num" style={{ color: 'var(--text-primary)' }}>
                {narrowCorridorPenalty.toFixed(2)}×
              </span>
            </label>
            <input
              type="range"
              min={1.0}
              max={1.6}
              step={0.05}
              value={narrowCorridorPenalty}
              onChange={(e) => onNarrowPenaltyChange(parseFloat(e.target.value))}
              className="wb-range w-full"
            />
            <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              数值越大越优先绕行外侧 550mm 宽走廊，降低窄道擦碰风险
            </div>
          </div>
        )}
      </div>

      {/* 1.25 发车实际车体相对地图位姿校准（双启停区 P1/P2 对称支持，直写 start_x/y/yaw 到 Flash 与 .h） */}
      <div className="wb-card overflow-hidden">
        <button
          type="button"
          onClick={() => setShowStartPosePanel((v) => !v)}
          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-hover)] transition-colors"
        >
          <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
            {showStartPosePanel ? (
              <ChevronDown className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
            )}
            <Move className="w-3.5 h-3.5" style={{ color: 'var(--accent-text)' }} />
            <span>发车车体相对位姿 ({startParking === 'parking1' ? 'P1' : 'P2'})</span>
          </span>
          <span
            className={`wb-badge text-[10px] font-mono-num ${
              effectiveStartPose.boxExceed.maxMm > 0
                ? 'wb-badge-danger'
                : effectiveStartPose.isOffsetActive || effectiveStartPose.syncReturnPark
                  ? 'wb-badge-cyan'
                  : ''
            }`}
          >
            {effectiveStartPose.isOffsetActive
              ? `${effectiveStartPose.dxMm >= 0 ? '+' : ''}${effectiveStartPose.dxMm},${effectiveStartPose.dyMm >= 0 ? '+' : ''}${effectiveStartPose.dyMm}mm · ${effectiveStartPose.dYawDeg >= 0 ? '+' : ''}${effectiveStartPose.dYawDeg}°`
              : '理论中心'}
          </span>
        </button>

        {showStartPosePanel && (
          <div className="px-3 pb-3 pt-1.5 space-y-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono-num">
              <span style={{ color: 'var(--text-muted)' }}>
                理论 ({PARKING_BOXES[startParking].center.x.toFixed(2)},{PARKING_BOXES[startParking].center.y.toFixed(2)}) →{' '}
                <strong style={{ color: 'var(--text-primary)' }}>
                  ({effectiveStartPose.x.toFixed(3)},{effectiveStartPose.y.toFixed(3)})m · {effectiveStartPose.yawDeg.toFixed(1)}°
                </strong>
              </span>
              <span
                className="font-semibold shrink-0"
                style={{ color: effectiveStartPose.boxExceed.maxMm > 0 ? 'var(--danger)' : 'var(--success)' }}
              >
                {effectiveStartPose.boxExceed.maxMm > 0
                  ? `越框 +${effectiveStartPose.boxExceed.maxMm}mm`
                  : '框内贴合 ✓'}
              </span>
            </div>

            <div className="space-y-1.5 font-mono-num">
              {(
                [
                  {
                    key: 'dxMm' as const,
                    label: 'ΔX (mm)',
                    val: effectiveStartPose.dxMm,
                    min: START_POSE_OFFSET_MIN_MM,
                    max: START_POSE_OFFSET_MAX_MM,
                    fine: 1,
                    coarse: 5,
                    fmt: (v: number) => `${v > 0 ? '+' : ''}${v}`,
                  },
                  {
                    key: 'dyMm' as const,
                    label: 'ΔY (mm)',
                    val: effectiveStartPose.dyMm,
                    min: START_POSE_OFFSET_MIN_MM,
                    max: START_POSE_OFFSET_MAX_MM,
                    fine: 1,
                    coarse: 5,
                    fmt: (v: number) => `${v > 0 ? '+' : ''}${v}`,
                  },
                  {
                    key: 'dYawDeg' as const,
                    label: 'ΔYaw (°)',
                    val: effectiveStartPose.dYawDeg,
                    min: START_POSE_YAW_MIN_DEG,
                    max: START_POSE_YAW_MAX_DEG,
                    fine: 0.5,
                    coarse: 1,
                    fmt: (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`,
                  },
                ] as const
              ).map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <span className="text-[10px] w-14 shrink-0" style={{ color: 'var(--text-secondary)' }}>
                    {row.label}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={row.val <= row.min}
                      onClick={() => onStartPoseOffsetChange({ [row.key]: row.val - row.coarse })}
                      className="px-1.5 h-5 rounded text-[10px] hover:bg-[var(--bg-hover)] disabled:opacity-35"
                      style={{ color: 'var(--text-muted)' }}
                      title={`${row.label} -${row.coarse}`}
                    >
                      -{row.coarse}
                    </button>
                    <button
                      type="button"
                      disabled={row.val <= row.min}
                      onClick={() => onStartPoseOffsetChange({ [row.key]: row.val - row.fine })}
                      className="w-5 h-5 rounded flex items-center justify-center text-xs hover:bg-[var(--bg-hover)] disabled:opacity-35"
                      style={{ color: 'var(--text-primary)' }}
                      title={`${row.label} -${row.fine}`}
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={row.min}
                      max={row.max}
                      step={row.fine}
                      value={row.val}
                      onChange={(e) => {
                        const n = parseFloat(e.target.value);
                        if (Number.isFinite(n)) {
                          onStartPoseOffsetChange({ [row.key]: n });
                        }
                      }}
                      className="w-14 h-5 px-1 rounded text-center text-[11px] font-semibold bg-transparent border focus:outline-none"
                      style={{
                        borderColor: row.val !== 0 ? 'var(--accent)' : 'var(--border-subtle)',
                        color: row.val !== 0 ? 'var(--accent-text)' : 'var(--text-primary)',
                      }}
                    />
                    <button
                      type="button"
                      disabled={row.val >= row.max}
                      onClick={() => onStartPoseOffsetChange({ [row.key]: row.val + row.fine })}
                      className="w-5 h-5 rounded flex items-center justify-center text-xs hover:bg-[var(--bg-hover)] disabled:opacity-35"
                      style={{ color: 'var(--text-primary)' }}
                      title={`${row.label} +${row.fine}`}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      disabled={row.val >= row.max}
                      onClick={() => onStartPoseOffsetChange({ [row.key]: row.val + row.coarse })}
                      className="px-1.5 h-5 rounded text-[10px] hover:bg-[var(--bg-hover)] disabled:opacity-35"
                      style={{ color: 'var(--text-muted)' }}
                      title={`${row.label} +${row.coarse}`}
                    >
                      +{row.coarse}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <label
              className="flex items-center gap-2 px-2 py-1.5 rounded-lg border cursor-pointer select-none"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <input
                type="checkbox"
                checked={effectiveStartPose.syncReturnPark}
                onChange={(e) => onStartPoseOffsetChange({ syncReturnPark: e.target.checked })}
                className="accent-[var(--accent)]"
              />
              <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                末段「返航入库」终点同步跟随此偏置
              </span>
            </label>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={onToggleStartPoseTool}
                className={`text-[11px] py-1.5 flex items-center justify-center gap-1 ${
                  isStartPoseToolActive ? 'wb-btn-primary' : 'wb-btn'
                }`}
                title="在画布上直接拖拽起跑车体与车头旋转手柄 (快捷键 6)"
              >
                <Move className="w-3.5 h-3.5" />
                <span>{isStartPoseToolActive ? '退出画布拖摆' : '画布拖摆车体'}</span>
              </button>
              <button
                type="button"
                disabled={!effectiveStartPose.isOffsetActive && !effectiveStartPose.syncReturnPark}
                onClick={onResetStartPoseOffset}
                className="wb-btn text-[11px] py-1.5 flex items-center justify-center gap-1 disabled:opacity-40"
              >
                <RotateCcw className="w-3 h-3" />
                <span>恢复归零</span>
              </button>
            </div>

            <div className="text-[10px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              直接写入 <span className="font-mono-num">start_x / start_y / start_yaw</span>（同步 Flash 与 .h），下位机发车即对齐实车位姿；未勾选同步时返航默认停回蓝框理论中心。
            </div>
          </div>
        )}
      </div>

      {/* 1.5 工位停靠点现场微调（±50mm，步进 5mm，适配训练场/省赛/国赛不同场地布） */}
      <div className="wb-card overflow-hidden">
        <button
          type="button"
          onClick={() => setShowOffsetPanel((v) => !v)}
          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-hover)] transition-colors"
        >
          <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
            {showOffsetPanel ? (
              <ChevronDown className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
            )}
            <SlidersHorizontal className="w-3.5 h-3.5" style={{ color: 'var(--accent-text)' }} />
            <span>工位微调 (mm)</span>
          </span>
          <span className={`wb-badge text-[10px] font-mono-num ${activeOffsetCount > 0 ? 'wb-badge-cyan' : ''}`}>
            {activeOffsetCount > 0 ? `${activeOffsetCount} 项已调` : '±50mm'}
          </span>
        </button>

        {showOffsetPanel && (
          <div className="px-3 pb-3 pt-1 space-y-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              相对 2027 国赛基准（原料 X=2.130 / 粗加工 Y=1.185 / 暂存 X=1.235 / P2 X=0.150, 180°）叠加偏移，实时同步画布、SAT、.h 与 Flash 下发
            </div>

            <div className="space-y-1.5">
              {TUNABLE_STATIONS.map(({ id, label, short }) => {
                const off = stationOffsets[id] ?? { dxMm: 0, dyMm: 0 };
                const pos = stations[id];
                const renderStepper = (axis: 'dxMm' | 'dyMm', axisLabel: string, val: number) => (
                  <div
                    className="flex items-center justify-between gap-1 px-1.5 py-1 rounded-lg border font-mono-num"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {axisLabel}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={val <= STATION_OFFSET_MIN_MM}
                        onClick={() => onStationOffsetChange(id, { [axis]: val - STATION_OFFSET_STEP_MM })}
                        className="w-5 h-5 rounded flex items-center justify-center text-xs hover:bg-[var(--bg-hover)] disabled:opacity-35"
                        style={{ color: 'var(--text-primary)' }}
                        title={`${axisLabel} -${STATION_OFFSET_STEP_MM}mm`}
                      >
                        −
                      </button>
                      <span
                        className="w-9 text-center text-[11px] font-semibold"
                        style={{ color: val !== 0 ? 'var(--accent-text)' : 'var(--text-secondary)' }}
                      >
                        {val > 0 ? `+${val}` : val}
                      </span>
                      <button
                        type="button"
                        disabled={val >= STATION_OFFSET_MAX_MM}
                        onClick={() => onStationOffsetChange(id, { [axis]: val + STATION_OFFSET_STEP_MM })}
                        className="w-5 h-5 rounded flex items-center justify-center text-xs hover:bg-[var(--bg-hover)] disabled:opacity-35"
                        style={{ color: 'var(--text-primary)' }}
                        title={`${axisLabel} +${STATION_OFFSET_STEP_MM}mm`}
                      >
                        +
                      </button>
                    </div>
                  </div>
                );

                return (
                  <div
                    key={id}
                    className="p-2 rounded-lg border space-y-1.5"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                        <span className="ef-tag">{short}</span>
                        <span>{label}</span>
                      </span>
                      <span className="font-mono-num text-[10px]" style={{ color: 'var(--cyan)' }}>
                        ({pos.x.toFixed(3)}, {pos.y.toFixed(3)})m
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {renderStepper('dxMm', 'dX', off.dxMm)}
                      {renderStepper('dyMm', 'dY', off.dyMm)}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-1.5 pt-1">
              <button
                type="button"
                onClick={onApplyTrainingFieldPreset}
                className="wb-btn text-[10px] py-1 w-full"
              >
                恢复当前训练场实车基准（M 1.175 / RP 1.185 / TS 1.235）
              </button>
              <button
                type="button"
                onClick={onApplyNationalStandardPreset}
                className="wb-btn text-[10px] py-1 w-full"
              >
                重置国赛理论标准（全部归 1.200）
              </button>
              <button
                type="button"
                onClick={onSyncLatestBaseline}
                className="wb-btn text-[10px] py-1 w-full"
                style={{ color: 'var(--cyan)' }}
                title="保留所有组的绕障与自定义障碍，仅同步最新工位基准与 P2 180° 朝向"
              >
                一键同步全部路线组到最新实车基准（保留绕障）
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2. 12 走廊一键封锁矩阵与动态障碍清单 */}
      <div className="wb-card p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            12 走廊封锁状态 ({blockedEdges.length}/12)
          </span>
          <div className="flex gap-1">
            {[1, 2, 3].map((n) => (
              <button
                key={n}
                onClick={() => onRandomObstacles(n)}
                className="wb-btn text-[10px] py-0.5 px-1.5"
              >
                随机{n}
              </button>
            ))}
            <button
              onClick={onClearObstacles}
              disabled={obstacles.length === 0 && blockedEdges.length === 0}
              className="wb-btn text-[10px] py-0.5 px-1.5"
              style={{ color: 'var(--danger)' }}
            >
              清空
            </button>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-1 font-mono-num">
          {TOPO_EDGES.map((e) => {
            const blocked = blockedEdges.includes(e.id);
            return (
              <button
                key={e.id}
                onClick={() => onToggleTopoEdge(e.id)}
                className={`wb-btn text-[10px] py-1 px-1 ${blocked ? 'wb-btn-danger' : ''}`}
                title={`${e.id} (${e.isNarrow ? '400mm窄道' : '550mm宽道'})`}
              >
                {e.id}
                {e.isNarrow ? '*' : ''}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          {(() => {
            const centerEBlocked = (['B-E', 'D-E', 'E-F', 'E-H'] as TopoEdgeId[]).every((eid) =>
              blockedEdges.includes(eid)
            );
            return (
              <button
                onClick={onToggleCenterE}
                className={`wb-btn text-[10px] py-1 px-2 shrink-0 ${centerEBlocked ? 'wb-btn-danger' : ''}`}
                title="封锁中央十字 E 路口（自动联封 B-E / D-E / E-F / E-H 四条内道，改走外环）"
              >
                {centerEBlocked ? '解封中央 E 路口' : '封锁中央 E 路口'}
              </button>
            );
          })()}
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
            画布直接点 E/A/C 路口也可自动胶囊联封
          </span>
        </div>

        {obstacles.length > 0 && (
          <div className="pt-1.5 border-t space-y-1 max-h-28 overflow-y-auto" style={{ borderColor: 'var(--border-subtle)' }}>
            {obstacles.map((obs, idx) => (
              <div
                key={obs.id}
                className="flex items-center justify-between px-2 py-1 rounded font-mono-num text-[11px]"
                style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}
              >
                <span style={{ color: 'var(--text-secondary)' }}>
                  #{idx + 1} ({obs.x.toFixed(2)}, {obs.y.toFixed(2)})m {obs.edgeId ? `[${obs.edgeId}]` : ''}
                </span>
                <button
                  onClick={() => onRemoveObstacle(obs.id)}
                  className="text-xs px-1"
                  style={{ color: 'var(--danger)' }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2.5 并联 SCARA 动作组联动（导入 scara_actions_manifest.json + 一键回填 dwell_ms） */}
      <div className="wb-card hud-corners p-3 space-y-2.5">
        <input
          ref={scaraFileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleScaraFileChange}
        />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="ef-tag">SCARA</span>
            <ScaraArmIcon className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--cyan)' }} />
            <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
              SCARA 动作组联动
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                const brief = buildScaraMissionBrief({
                  routeName: activeGroupName || 'Route',
                  segments,
                  missionConfig: planner.missionConfig,
                });
                downloadTextFile('scara_mission_brief.json', JSON.stringify(brief, null, 2));
                pushToast(
                  `已导出 scara_mission_brief.json（${brief.actionTemplates.length} 组参考动作需求，可导入 scara_visualizer.html 一键合成）`,
                  'success'
                );
              }}
              className="wb-btn text-[10px] !py-0.5 !px-2"
              title="打包导出当前路线的 SCARA 动作需求包 (scara_mission_brief.json) 给 SCARA 仿真端生成参考动作组"
            >
              <Download className="w-3 h-3" />
              <span>导出需求</span>
            </button>
            <button
              type="button"
              onClick={() => scaraFileInputRef.current?.click()}
              className="wb-btn wb-btn-cyan text-[10px] !py-0.5 !px-2"
              title="导入 SCARA 上位机导出的 scara_actions_manifest.json (scara-actions-v1)"
            >
              <Upload className="w-3 h-3" />
              <span>导入动作组 (.json)</span>
            </button>
            {scaraManifest && (
              <button
                type="button"
                onClick={() => {
                  clearScaraManifest();
                  pushToast('已清空已绑定的 SCARA 动作组清单', 'info');
                }}
                className="wb-btn text-[10px] !py-0.5 !px-1.5"
                style={{ color: 'var(--danger)' }}
                title="清空已缓存的 SCARA 动作组"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {!scaraManifest ? (
          <div
            className="px-2.5 py-2 rounded-lg border text-[10px] leading-relaxed"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-muted)',
            }}
          >
            尚未加载 <code className="font-mono-num">scara_actions_manifest.json</code>。导入后将自动按{' '}
            <code className="font-mono-num">PresetAction</code> 绑定至赛程段，支持一键回填建议{' '}
            <code className="font-mono-num">dwell_ms</code>、画布战术标注与仿真/实车作业任务提示。
          </div>
        ) : (
          <div className="space-y-2">
            <div
              className="px-2.5 py-1.5 rounded-lg border flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono-num"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <span style={{ color: 'var(--text-primary)' }}>
                已加载 <strong style={{ color: 'var(--cyan)' }}>{scaraManifest.actions.length}</strong> 组 ·{' '}
                {scaraManifest.robotModel}
              </span>
              <span style={{ color: 'var(--text-muted)' }}>
                命中 {scaraBackfillPreview.matchedSegCount}/{segments.length} 段
              </span>
            </div>

            <div className="flex flex-wrap gap-1">
              {scaraManifest.actions.map((act) => (
                <span
                  key={`${act.index}-${act.name}`}
                  className="px-2 py-0.5 rounded-md border text-[10px] font-mono-num"
                  style={{
                    backgroundColor: 'var(--cyan-soft)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--cyan)',
                  }}
                  title={`${act.presetAction} · ${act.branch} · 预计 ${(act.estDurationMs / 1000).toFixed(2)}s / 建议 dwell ${act.recommendedDwellMs}ms`}
                >
                  {act.name} ({act.stepCount}点 · {(act.estDurationMs / 1000).toFixed(2)}s)
                </span>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2 text-[10px]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none" style={{ color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={scaraAllowFallback}
                  onChange={(e) => setScaraAllowFallback(e.target.checked)}
                />
                <span>同类型工位/批次自动复用</span>
              </label>
              <button
                type="button"
                onClick={handleBackfillDwells}
                className="wb-btn wb-btn-primary text-[10px] !py-1 !px-2.5"
                title="将所有匹配动作组的路段 dwell_ms 批量更新为 recommendedDwellMs（支持 Ctrl+Z 撤销）"
              >
                <Zap className="w-3 h-3" />
                <span>
                  一键回填各段 dwell_ms
                  {scaraBackfillPreview.updates.length > 0 ? ` (${scaraBackfillPreview.updates.length}段)` : ''}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 3. 固件头文件实时预览与双模式/双格式导入导出 */}
      <div className="wb-card p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            chassis_preset_route.h 导出
          </span>
          <div className="flex gap-1">
            <button onClick={() => onCopyHeader(headerPreview)} className="wb-btn text-[10px] py-0.5 px-2">
              复制代码
            </button>
            <button onClick={onDownloadHeader} className="wb-btn wb-btn-primary text-[10px] py-0.5 px-2">
              下载 .h
            </button>
          </div>
        </div>

        {/* 单路线 vs 多路线合集模式切换 */}
        <div className="wb-segmented w-full grid grid-cols-2">
          <button
            type="button"
            onClick={() => onHeaderExportModeChange('single')}
            className={`wb-seg-btn !py-1 ${headerExportMode === 'single' ? 'active' : ''}`}
            title="仅导出当前选中路线组（100% 兼容现有固件零改动）"
          >
            当前路线 .h
          </button>
          <button
            type="button"
            onClick={() => onHeaderExportModeChange('bundle')}
            className={`wb-seg-btn !py-1 ${headerExportMode === 'bundle' ? 'active' : ''}`}
            title="导出多路线合集 g_preset_route_groups[N]（同时保持 g_preset_route 兼容）"
          >
            多路线合集 ({Math.max(1, bundleGroupIds.length)}组)
          </button>
        </div>

        {headerExportMode === 'bundle' && (
          <div
            className="p-2 rounded-lg border space-y-1.5"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              勾选要打包进固件的路线组（当前活跃组自动作为默认启动组 DEFAULT）
            </div>
            <div className="space-y-1 max-h-28 overflow-y-auto">
              {groups.map((g, gi) => {
                const checked = bundleGroupIds.includes(g.id);
                const isDef = g.id === activeGroupId;
                return (
                  <label
                    key={g.id}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer text-[11px]"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={checked && bundleGroupIds.length <= 1}
                        onChange={() => onToggleBundleGroupId(g.id)}
                      />
                      <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                        [{gi}] {g.name}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 shrink-0 font-mono-num text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      <span>P{g.startParking === 'parking1' ? 1 : 2} · {g.segments.length}段</span>
                      {isDef && <span className="ef-tag">DEF</span>}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div
          className="px-2.5 py-1.5 rounded-lg border text-[10px] leading-relaxed"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }}
        >
          <div>
            <strong style={{ color: 'var(--text-primary)' }}>板端切组提示：</strong>
            待机双击 <code className="font-mono-num">USR_KEY</code> 循环切组，蜂鸣器鸣响{' '}
            <code className="font-mono-num">group_idx + 1</code> 声；串口{' '}
            <code className="font-mono-num">START</code> 支持携带 <code className="font-mono-num">route_idx</code> 自动切组对齐，黑匣子支持 1~16 段。
          </div>
        </div>

        <pre
          className="p-2.5 rounded-md font-mono-num text-[10px] leading-relaxed overflow-auto max-h-52 border"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          {headerPreview}
        </pre>

        <div className="grid grid-cols-2 gap-1.5 pt-1">
          <button onClick={onExportJson} className="wb-btn text-[11px]" title="仅保存当前路线组为 route_config.json">
            导出当前组 JSON
          </button>
          <button onClick={onExportAllGroupsJson} className="wb-btn text-[11px]" title="打包保存全部路线组为 route_groups.json">
            导出全部组 JSON
          </button>
          <button onClick={onImportJsonClick} className="wb-btn text-[11px]" title="支持导入单路线或多路线组 JSON">
            导入 JSON
          </button>
          <button onClick={onResetAll} className="wb-btn wb-btn-danger text-[11px]" title="恢复全部内置默认路线组">
            恢复全部默认
          </button>
        </div>
      </div>

      {/* 4. Electron 桌面端原生固件联动：直写 .h + CMake 一键编译 + OpenOCD 一键烧录 */}
      {isDesktop && (
        <div className="wb-card hud-corners p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="ef-tag">IDE</span>
              <Cpu className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-text)' }} />
              <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                桌面端固件直写 &amp; 编译烧录
              </span>
            </div>
            <button
              type="button"
              onClick={onSelectFirmwareDir}
              className="wb-btn text-[10px] !py-0.5 !px-2 shrink-0"
              title="绑定 STM32H7 固件工程根目录（含 Task/Chassis_Motion）"
            >
              <FolderOpen className="w-3 h-3" />
              <span>{firmwareDirInfo?.valid ? '更换目录' : '绑定固件目录'}</span>
            </button>
          </div>

          <div
            className="px-2.5 py-1.5 rounded-lg border text-[10px] font-mono-num space-y-1"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="truncate" style={{ color: firmwareDirInfo?.valid ? 'var(--text-primary)' : 'var(--warning)' }} title={firmwareDirInfo?.dirPath || '未绑定'}>
              {firmwareDirInfo?.valid
                ? firmwareDirInfo.dirPath
                : '未绑定固件目录（请选择含 Task/Chassis_Motion 的工程目录）'}
            </div>
            {firmwareDirInfo?.valid && (
              <div className="flex items-center gap-2 flex-wrap text-[9px]" style={{ color: 'var(--text-muted)' }}>
                <span style={{ color: 'var(--success)' }}>✓ Chassis_Motion</span>
                <span style={{ color: firmwareDirInfo.hasCMakePresets ? 'var(--success)' : 'var(--warning)' }}>
                  {firmwareDirInfo.hasCMakePresets ? '✓ CMakePresets' : '○ 无 CMakePresets'}
                </span>
                <span style={{ color: firmwareDirInfo.hasOpenOcdCfg ? 'var(--success)' : 'var(--text-muted)' }}>
                  {firmwareDirInfo.hasOpenOcdCfg ? '✓ daplink_atk_h7.cfg' : '○ 默认 cmsis-dap'}
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!firmwareDirInfo?.valid || firmwareTaskRunning}
              onClick={() => onDirectWriteHeader?.(headerPreview)}
              className="wb-btn wb-btn-primary col-span-2 text-[11px]"
              title="直接原子覆写固件工程 Task/Chassis_Motion/chassis_preset_route.h（无需下载复制）"
            >
              <Save className="w-3.5 h-3.5" />
              <span>直写固件 chassis_preset_route.h</span>
            </button>

            <button
              type="button"
              disabled={!firmwareDirInfo?.valid || !firmwareDirInfo.hasCMakePresets || firmwareTaskRunning}
              onClick={() => onRunFirmwareTask?.('build_debug')}
              className="wb-btn text-[11px]"
              title="在固件目录执行 cmake --build --preset Debug（日志实时滚入底部抽屉）"
            >
              <Hammer className="w-3.5 h-3.5" />
              <span>编译 Debug</span>
            </button>

            <button
              type="button"
              disabled={!firmwareDirInfo?.valid || firmwareTaskRunning}
              onClick={() => onRunFirmwareTask?.('flash_openocd', customFlashCmd)}
              className="wb-btn wb-btn-cyan text-[11px]"
              title="使用 OpenOCD 烧录固件并复位运行（下方可自定义命令）"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>OpenOCD 烧录</span>
            </button>
          </div>

          {firmwareTaskRunning && (
            <button
              type="button"
              onClick={onCancelFirmwareTask}
              className="wb-btn wb-btn-danger w-full text-[11px]"
            >
              <Square className="w-3 h-3" />
              <span>中止当前编译 / 烧录任务</span>
            </button>
          )}

          <div>
            <label className="text-[10px] block mb-0.5" style={{ color: 'var(--text-muted)' }}>
              OpenOCD 烧录命令（可自定义）
            </label>
            <input
              type="text"
              value={customFlashCmd}
              onChange={(e) => setCustomFlashCmd(e.target.value)}
              placeholder='openocd -f openocd/daplink_atk_h7.cfg -c "program build/Debug/gcLogisticCar_h7.elf verify reset exit"'
              className="wb-input font-mono-num text-[10px]"
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default FieldExportTab;
