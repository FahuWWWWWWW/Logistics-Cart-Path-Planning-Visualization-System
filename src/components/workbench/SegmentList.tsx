import React from 'react';
import { Lock, RotateCw, ShieldAlert } from 'lucide-react';
import {
  BuiltSegmentTrajectory,
  RouteSegmentConfig,
  SegmentCollisionReport,
} from '../../types';

interface SegmentListProps {
  segments: RouteSegmentConfig[];
  trajectories: BuiltSegmentTrajectory[];
  collisionReports: SegmentCollisionReport[];
  selectedIndex: number;
  onSelect: (index: number) => void;
}

const SegmentList: React.FC<SegmentListProps> = ({
  segments,
  trajectories,
  collisionReports,
  selectedIndex,
  onSelect,
}) => {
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
          <button
            key={seg.id}
            onClick={() => onSelect(idx)}
            className="w-full text-left px-2.5 py-2 rounded-xl border transition-all flex items-center gap-2.5 cursor-pointer"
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
                    title={`中心定点原地 S 曲线转身 (${traj?.pivot?.effectiveTimeS.toFixed(2)}s)`}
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

            <div className="shrink-0 text-right font-mono-num">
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
            </div>
          </button>
        );
      })}
    </div>
  );
};

export default SegmentList;
