import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react';
import {
  DynamicObstacle,
  ParkingId,
  PlannerEngine,
  RouteSegmentConfig,
  StationId,
  StationOffsetMm,
  StationOffsetsMap,
  TopoEdgeId,
  TunableStationId,
  WorldPoint,
} from '../../types';
import {
  CELL_SIZE_M,
  STATION_OFFSET_MAX_MM,
  STATION_OFFSET_MIN_MM,
  STATION_OFFSET_STEP_MM,
  TOPO_EDGES,
  TUNABLE_STATIONS,
} from '../../core/constants';
import { generatePresetRouteHeader } from '../../core/exporter';

interface FieldExportTabProps {
  plannerEngine: PlannerEngine;
  narrowCorridorPenalty: number;
  onNarrowPenaltyChange: (val: number) => void;
  startParking: ParkingId;
  qrBoardYGrid: number;
  onQrBoardYChange: (y: number) => void;
  stations: Record<StationId, WorldPoint>;
  stationOffsets: StationOffsetsMap;
  onStationOffsetChange: (station: TunableStationId, patch: Partial<StationOffsetMm>) => void;
  onApplyTrainingFieldPreset: () => void;
  onApplyNationalStandardPreset: () => void;
  blockedEdges: TopoEdgeId[];
  onToggleTopoEdge: (edgeId: TopoEdgeId) => void;
  obstacles: DynamicObstacle[];
  onRemoveObstacle: (id: string) => void;
  onClearObstacles: () => void;
  onRandomObstacles: (count: number) => void;
  segments: RouteSegmentConfig[];
  onDownloadHeader: () => void;
  onCopyHeader: (code: string) => void;
  onExportJson: () => void;
  onImportJsonClick: () => void;
  onResetAll: () => void;
}

const FieldExportTab: React.FC<FieldExportTabProps> = ({
  plannerEngine,
  narrowCorridorPenalty,
  onNarrowPenaltyChange,
  startParking,
  qrBoardYGrid,
  onQrBoardYChange,
  stations,
  stationOffsets,
  onStationOffsetChange,
  onApplyTrainingFieldPreset,
  onApplyNationalStandardPreset,
  blockedEdges,
  onToggleTopoEdge,
  obstacles,
  onRemoveObstacle,
  onClearObstacles,
  onRandomObstacles,
  segments,
  onDownloadHeader,
  onCopyHeader,
  onExportJson,
  onImportJsonClick,
  onResetAll,
}) => {
  const [showOffsetPanel, setShowOffsetPanel] = useState(false);

  const activeOffsetCount = useMemo(
    () =>
      TUNABLE_STATIONS.filter(({ id }) => {
        const off = stationOffsets[id];
        return off && (off.dxMm !== 0 || off.dyMm !== 0);
      }).length,
    [stationOffsets]
  );

  const headerPreview = useMemo(
    () =>
      generatePresetRouteHeader({
        startParking,
        qrBoardYGrid,
        stationOffsets,
        blockedEdges,
        narrowCorridorPenalty,
        segments,
      }),
    [startParking, qrBoardYGrid, stationOffsets, blockedEdges, narrowCorridorPenalty, segments]
  );

  const qrWorldX = qrBoardYGrid * CELL_SIZE_M;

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
              相对当前训练场基准（粗加工 Y=1.225 / 原料 X=2.180）叠加偏移，实时同步画布、SAT、.h 与 SET_PATH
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
                恢复当前训练场默认（粗加工 Y=1.225）
              </button>
              <button
                type="button"
                onClick={onApplyNationalStandardPreset}
                className="wb-btn text-[10px] py-1 w-full"
              >
                重置国赛理论标准（全部归 1.200）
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

      {/* 3. 固件头文件实时预览与双格式导入导出 */}
      <div className="wb-card p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            chassis_preset_route.h 预览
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

        <div className="grid grid-cols-3 gap-1.5 pt-1">
          <button onClick={onExportJson} className="wb-btn text-[11px]">
            导出 JSON
          </button>
          <button onClick={onImportJsonClick} className="wb-btn text-[11px]">
            导入 JSON
          </button>
          <button onClick={onResetAll} className="wb-btn wb-btn-danger text-[11px]">
            恢复默认
          </button>
        </div>
      </div>
    </div>
  );
};

export default FieldExportTab;
