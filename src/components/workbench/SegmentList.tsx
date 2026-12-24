import React, { useState } from 'react';
import { Lock, Plus, RotateCcw, RotateCw, ShieldAlert, Trash2 } from 'lucide-react';
import {
  BuiltSegmentTrajectory,
  RouteSegmentConfig,
  SegmentCollisionReport,
  StationId,
} from '../../types';
import { STATION_META } from '../../core/constants';

interface SegmentListProps {
  segments: RouteSegmentConfig[];
  trajectories: BuiltSegmentTrajectory[];
  collisionReports: SegmentCollisionReport[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  onAddSegment?: (toStation: StationId) => void;
  onRemoveSegment?: (index: number) => void;
  onResetStandard8?: () => void;
}

const ADD_STATION_OPTIONS: StationId[] = [
  'qrcode',
  'material',
  'roughProcess',
  'tempStorage',
  'parking1',
  'parking2',
];

const SegmentList: React.FC<SegmentListProps> = ({
  segments,
  trajectories,
  collisionReports,
  selectedIndex,
  onSelect,
  onAddSegment,
  onRemoveSegment,
  onResetStandard8,
}) => {
  const [nextToStation, setNextToStation] = useState<StationId>('material');
  const lastTo = segments[segments.length - 1]?.toStation;

  return (
    <div className="space-y-1.5">
      {segments.map((seg, idx) => {
        const traj = trajectories[idx];
        const col = collisionReports[idx];
        const isSelected = idx === selectedIndex;
        const isUnsafe = col && !col.isSafe;
        const hasPivot = Boolean(traj?.pivot);
        const hasMovingRot = Boolean(traj?.samples.some((s) => s.isRotating));

        return (
          <div
            key={seg.id}
            role="button"
            tabIndex={0}
            onClick={() => onSelect(idx)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect(idx);
              }
            }}
            className="group w-full text-left px-2.5 py-2 rounded-xl border transition-all flex items-center gap-2.5 cursor-pointer"
            style={{
              backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--bg-elevated)',
              borderColor: isSelected
                ? 'var(--accent-border)'
                : isUnsafe
                  ? 'var(--danger)'
                  : 'var(--border-subtle)',
            }}
          >
            {/* Endfield 战术序号 */}
            <div
              className="w-6 h-6 rounded-lg font-mono-num text-[10px] font-bold flex items-center justify-center shrink-0"
              style={{
                backgroundColor: isSelected ? 'var(--accent)' : 'var(--bg-surface)',
                color: isSelected ? 'var(--accent-fg)' : seg.color,
                border: isSelected ? 'none' : `1px solid ${seg.color}55`,
              }}
            >
              {String(idx + 1).padStart(2, '0')}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                  {seg.name}
                </span>
                {hasPivot && (
                  <span
                    className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded-full font-semibold shrink-0"
                    style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
                    title={`旋转允许点原地 S 曲线转身 (${traj?.pivot?.effectiveTimeS.toFixed(2)}s)`}
                  >
                    <RotateCw className="w-2.5 h-2.5" />
                    原地转
                  </span>
                )}
                {!hasPivot && hasMovingRot && (
                  <span
                    className="text-[9px] px-1.5 py-0.5 rounded-full font-semibold shrink-0"
                    style={{ backgroundColor: 'var(--cyan-soft)', color: 'var(--cyan)' }}
                    title="宽安全区连续边走边转不停车"
                  >
                    边走边转
                  </span>
                )}
                {seg.isManualLocked && (
                  <Lock className="w-3 h-3 shrink-0" style={{ color: 'var(--warning)' }} />
                )}
              </div>
              <div className="flex items-center gap-2 mt-0.5 text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                <span>{traj ? `${traj.totalLengthM.toFixed(2)}m` : '--'}</span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  {traj ? `${traj.travelTimeS.toFixed(2)}s` : '--'}
                </span>
                <span>{seg.maxVelMps.toFixed(2)}m/s</span>
                <span>{seg.goalYawDeg}°</span>
                {seg.topoNodes && seg.topoNodes.length > 0 && (
                  <span className="truncate opacity-80">{seg.topoNodes.join('→')}</span>
                )}
              </div>
            </div>

            <div className="shrink-0 flex items-center gap-1 font-mono-num">
              {isUnsafe ? (
                <span className="wb-badge wb-badge-danger text-[10px]">
                  <ShieldAlert className="w-3 h-3" />
                  {col.minClearanceMm.toFixed(0)}mm
                </span>
              ) : (
                <span
                  className="text-[10px] font-semibold"
                  style={{
                    color: (col?.minClearanceMm ?? 99) < 20 ? 'var(--warning)' : 'var(--success)',
                  }}
                >
                  {col ? `+${col.minClearanceMm.toFixed(0)}mm` : 'OK'}
                </span>
              )}
              {onRemoveSegment && segments.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveSegment(idx);
                  }}
                  className="p-1 rounded-md opacity-45 group-hover:opacity-100 hover:bg-[var(--danger-soft)] transition-opacity"
                  style={{ color: 'var(--danger)' }}
                  title="删除本段（可 Ctrl+Z 撤销）"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        );
      })}

      {/* 组内自由追加段 / 恢复标准 8 段 */}
      {(onAddSegment || onResetStandard8) && (
        <div
          className="pt-1 flex items-center gap-1.5 text-[11px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          {onAddSegment && (
            <>
              <span className="text-[10px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                {lastTo ? `${STATION_META[lastTo].short}→` : '目标'}
              </span>
              <select
                value={nextToStation}
                onChange={(e) => setNextToStation(e.target.value as StationId)}
                className="flex-1 min-w-0 px-2 py-1 rounded-lg border text-[11px]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                {ADD_STATION_OPTIONS.map((sid) => (
                  <option key={sid} value={sid}>
                    {STATION_META[sid].name} ({STATION_META[sid].short})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={segments.length >= 16}
                onClick={() => onAddSegment(nextToStation)}
                className="wb-btn text-[11px] !py-1 !px-2.5"
                title="在末尾追加一段（起点自动衔接上一段终点，上限 16 段）"
              >
                <Plus className="w-3 h-3" />
                <span>加一段</span>
              </button>
            </>
          )}
          {onResetStandard8 && (
            <button
              type="button"
              onClick={onResetStandard8}
              className={`wb-btn text-[11px] !py-1 !px-2 ${segments.length !== 8 ? 'wb-btn-active' : ''}`}
              title="将当前路线组恢复为干净的标准 8 段赛程（清除误删与走廊封锁）"
            >
              <RotateCcw className="w-3 h-3" />
              <span>8段</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default SegmentList;
