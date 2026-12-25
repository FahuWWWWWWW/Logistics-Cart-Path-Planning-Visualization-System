import React from 'react';
import {
  BuiltSegmentTrajectory,
  PresetAction,
  RouteSegmentConfig,
  SegmentCollisionReport,
  WorldPoint,
} from '../../types';
import { PRESET_ACTION_LABELS, SPEED_PRESETS } from '../../core/constants';
import { radToDeg } from '../../core/coords';
import { computeEffectiveKinematics } from '../../core/trajectory';

interface SegmentEditorProps {
  segment: RouteSegmentConfig;
  trajectory: BuiltSegmentTrajectory | undefined;
  collision: SegmentCollisionReport | undefined;
  isSerialConnected: boolean;
  onUpdateParam: (
    patch: Partial<
      Pick<
        RouteSegmentConfig,
        'cornerRadiusM' | 'maxVelMps' | 'goalYawDeg' | 'dwellMs' | 'action' | 'isManualLocked'
      >
    >
  ) => void;
  onMoveWaypoint: (wpIdx: number, pt: WorldPoint) => void;
  onDeleteWaypoint: (wpIdx: number) => void;
  onReplanSegment: () => void;
  onPlaySegment: () => void;
  onSendSegment: () => void;
}

const QUICK_YAWS = [
  { deg: 0, label: '0° →' },
  { deg: 90, label: '+90° ↑' },
  { deg: 180, label: '180° ←' },
  { deg: -90, label: '-90° ↓' },
];

const SegmentEditor: React.FC<SegmentEditorProps> = ({
  segment,
  trajectory,
  collision,
  isSerialConnected,
  onUpdateParam,
  onMoveWaypoint,
  onDeleteWaypoint,
  onReplanSegment,
  onPlaySegment,
  onSendSegment,
}) => {
  const effKin = computeEffectiveKinematics(segment.maxVelMps);
  return (
    <div className="wb-card p-3 space-y-3">
      {/* 标题与快捷操作 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: segment.color }} />
          <h4 className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
            段 {segment.index + 1}: {segment.name}
          </h4>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button onClick={onPlaySegment} className="wb-btn text-[11px] py-1">
            单段仿真
          </button>
          <button
            onClick={onSendSegment}
            disabled={!isSerialConnected}
            className="wb-btn wb-btn-primary text-[11px] py-1"
            title="向下位机下发本段米制 SET_PATH"
          >
            单段下发
          </button>
        </div>
      </div>

      {/* 碰撞风险警报条 */}
      {collision && !collision.isSafe && collision.worstSample && (
        <div
          className="px-2.5 py-2 rounded-md text-[11px] leading-snug"
          style={{
            backgroundColor: 'var(--danger-soft)',
            border: '1px solid var(--danger)',
            color: 'var(--danger)',
          }}
        >
          <strong>包络碰擦告警：</strong>
          与「{collision.worstSample.blockerName}」最险侵入{' '}
          <span className="font-mono-num font-bold">{collision.minClearanceMm.toFixed(1)}mm</span>
          （共 {collision.collisionSamples.length} 个采样点）。请在画布拖拽拐点或调小圆角半径。
        </div>
      )}

      {/* 核心运动参数网格 */}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="wb-label flex justify-between">
            <span>贝塞尔圆角半径 R</span>
            <span className="font-mono-num" style={{ color: 'var(--text-primary)' }}>
              {segment.cornerRadiusM.toFixed(2)}m
            </span>
          </label>
          <input
            type="range"
            min={0.02}
            max={0.35}
            step={0.01}
            value={segment.cornerRadiusM}
            onChange={(e) => onUpdateParam({ cornerRadiusM: parseFloat(e.target.value) })}
            className="wb-range w-full"
          />
        </div>

        <div>
          <label className="wb-label flex justify-between">
            <span>最大巡航速度 Vmax</span>
            <span className="font-mono-num" style={{ color: 'var(--text-primary)' }}>
              {segment.maxVelMps.toFixed(2)}m/s
            </span>
          </label>
          <input
            type="range"
            min={0.15}
            max={1.30}
            step={0.01}
            value={segment.maxVelMps}
            onChange={(e) => onUpdateParam({ maxVelMps: parseFloat(e.target.value) })}
            className="wb-range w-full"
          />
          <div className="grid grid-cols-3 gap-1 mt-1">
            {SPEED_PRESETS.map((p) => (
              <button
                key={p.id}
                onClick={() => onUpdateParam({ maxVelMps: p.vMax })}
                className={`wb-btn text-[10px] py-0.5 px-1 font-mono-num ${
                  Math.abs(segment.maxVelMps - p.vMax) < 0.005 ? 'wb-btn-active' : ''
                }`}
              >
                {p.label}{p.vMax.toFixed(2)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 本段运动耗时与定点原地转身摘要 */}
      {trajectory && trajectory.valid && (
        <div
          className="px-2.5 py-1.5 rounded-md text-[11px] font-mono-num flex flex-wrap items-center justify-between gap-1.5 border"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          <span>
            纯运动 <strong style={{ color: 'var(--accent-text)' }}>{trajectory.travelTimeS.toFixed(2)}s</strong>
          </span>
          <span>
            总计 <strong>{trajectory.totalTimeS.toFixed(2)}s</strong>
          </span>
          <span>
            净空{' '}
            <strong style={{ color: collision?.isSafe ? 'var(--success)' : 'var(--danger)' }}>
              {collision ? `${collision.minClearanceMm.toFixed(1)}mm` : '--'}
            </strong>
          </span>
          <div
            className="w-full text-[10px] pt-1 border-t flex flex-wrap items-center justify-between gap-1"
            style={{ borderColor: 'var(--border-subtle)', color: effKin.isBoosted ? 'var(--accent-text)' : 'var(--text-muted)' }}
          >
            <span>
              {effKin.isBoosted ? '⚡MAX 自适应包络' : 'STD 稳态包络'}: a+{effKin.accelMps2.toFixed(2)} / a-{effKin.decelMps2.toFixed(2)} / a⊥{effKin.latAccelMps2.toFixed(2)} / ω{effKin.yawRateRadps.toFixed(2)}
            </span>
            <span style={{ color: 'var(--cyan)' }}>宽区提前8cm稳角</span>
          </div>
          {trajectory.pivot && (
            <div className="w-full text-[10px] pt-1 border-t" style={{ borderColor: 'var(--border-subtle)', color: 'var(--warning)' }}>
              旋转允许点原地 S 曲线转身: ({trajectory.pivot.x.toFixed(2)}, {trajectory.pivot.y.toFixed(2)})m ·{' '}
              {Math.round(radToDeg(trajectory.pivot.deltaYawRad))}° · T={trajectory.pivot.effectiveTimeS.toFixed(2)}s
            </div>
          )}
        </div>
      )}

      {/* 目标朝向与快捷方向 */}
      <div>
        <label className="wb-label flex justify-between">
          <span>终点目标朝向 goal_yaw_deg</span>
          <span className="font-mono-num" style={{ color: 'var(--text-primary)' }}>
            {segment.goalYawDeg}°
          </span>
        </label>
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            min={-180}
            max={180}
            step={5}
            value={segment.goalYawDeg}
            onChange={(e) => onUpdateParam({ goalYawDeg: Number(e.target.value) || 0 })}
            className="wb-input font-mono-num w-20"
          />
          <div className="flex-1 grid grid-cols-4 gap-1">
            {QUICK_YAWS.map((q) => (
              <button
                key={q.deg}
                onClick={() => onUpdateParam({ goalYawDeg: q.deg })}
                className={`wb-btn text-[10px] py-1 px-1 font-mono-num ${
                  segment.goalYawDeg === q.deg ? 'wb-btn-active' : ''
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 停留时长与动作枚举 */}
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="wb-label">停留 dwell (ms)</label>
          <input
            type="number"
            min={0}
            max={20000}
            step={100}
            value={segment.dwellMs}
            onChange={(e) => onUpdateParam({ dwellMs: Math.max(0, Number(e.target.value) || 0) })}
            className="wb-input font-mono-num"
          />
        </div>
        <div className="col-span-2">
          <label className="wb-label">到达动作枚举 (action)</label>
          <select
            value={segment.action}
            onChange={(e) => onUpdateParam({ action: e.target.value as PresetAction })}
            className="wb-input"
          >
            {(Object.keys(PRESET_ACTION_LABELS) as PresetAction[]).map((act) => (
              <option key={act} value={act}>
                {PRESET_ACTION_LABELS[act]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 稀疏拐点坐标表 */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="wb-label mb-0">
            稀疏航点 ({segment.waypoints.length} 点 · 重采样 {trajectory?.samples.length ?? 0} 点)
          </span>
          <button
            onClick={onReplanSegment}
            className="wb-btn text-[10px] py-0.5 px-2"
            title="解锁并按当前规划引擎重新生成本段拐点"
          >
            按引擎重算本段
          </button>
        </div>

        <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
          {segment.waypoints.map((wp, wi) => {
            const isStart = wi === 0;
            const isEnd = wi === segment.waypoints.length - 1;
            const tag = isStart ? '起点' : isEnd ? '终点' : `W${wi}`;
            return (
              <div
                key={wi}
                className="flex items-center gap-1.5 text-[11px] font-mono-num px-2 py-1 rounded"
                style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}
              >
                <span className="w-8 font-semibold shrink-0" style={{ color: 'var(--text-muted)' }}>
                  {tag}
                </span>
                <span style={{ color: 'var(--text-muted)' }}>X</span>
                <input
                  type="number"
                  step={0.01}
                  min={0.15}
                  max={2.25}
                  value={Number(wp.x.toFixed(3))}
                  onChange={(e) => onMoveWaypoint(wi, { x: parseFloat(e.target.value) || 0, y: wp.y })}
                  className="wb-input py-0.5 px-1.5 text-[11px] font-mono-num"
                />
                <span style={{ color: 'var(--text-muted)' }}>Y</span>
                <input
                  type="number"
                  step={0.01}
                  min={0.15}
                  max={2.25}
                  value={Number(wp.y.toFixed(3))}
                  onChange={(e) => onMoveWaypoint(wi, { x: wp.x, y: parseFloat(e.target.value) || 0 })}
                  className="wb-input py-0.5 px-1.5 text-[11px] font-mono-num"
                />
                {!isStart && !isEnd ? (
                  <button
                    onClick={() => onDeleteWaypoint(wi)}
                    className="px-1.5 py-0.5 rounded text-[10px] hover:opacity-80"
                    style={{ color: 'var(--danger)' }}
                    title="删除该中间拐点"
                  >
                    ×
                  </button>
                ) : (
                  <span className="w-4 shrink-0" />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default SegmentEditor;
