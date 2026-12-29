import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Lock, Zap } from 'lucide-react';
import ScaraArmIcon from '../icons/ScaraArmIcon';
import ConSelect from '../ui/ConSelect';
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
import {
  formatGripperShort,
  isSegmentDwellTooShort,
} from '../../core/scaraManifest';
import {
  describeSegmentTaskSummary,
  encodeSegmentTaskWord,
  formatTaskWordHex,
  resolveSegmentScaraAction,
} from '../../core/missionPlaybook';
import { usePlannerContext } from '../../contexts/PlannerContext';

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
  onAutoFixCollision?: () => void;
  waypointFocusNonce?: number;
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
  onAutoFixCollision,
  waypointFocusNonce = 0,
  onPlaySegment,
  onSendSegment,
}) => {
  const effKin = computeEffectiveKinematics(segment.maxVelMps);
  const { scaraManifest, scaraAllowFallback } = usePlannerContext();
  const [showScaraSteps, setShowScaraSteps] = useState(true);
  const [spotlightOn, setSpotlightOn] = useState(false);
  const waypointsSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!waypointFocusNonce) return;
    const el = waypointsSectionRef.current;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    setSpotlightOn(true);
    const t = window.setTimeout(() => setSpotlightOn(false), 1150);
    return () => window.clearTimeout(t);
  }, [waypointFocusNonce]);
  const scaraMatch = resolveSegmentScaraAction(segment, scaraManifest, scaraAllowFallback);
  const scaraDwellShort = scaraMatch ? isSegmentDwellTooShort(segment.dwellMs, scaraMatch.action) : false;
  const taskSummary = describeSegmentTaskSummary(segment, scaraManifest, scaraAllowFallback);
  const taskWordHex = formatTaskWordHex(
    encodeSegmentTaskWord(segment, scaraManifest, scaraAllowFallback)
  );
  return (
    <div className="pt-3 mt-1 border-t space-y-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
      {/* 标题与快捷操作（去盒套盒：直接平铺于检查器中，用清晰标题层级确立主次） */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="wb-section-title">SEGMENT INSPECTOR · #{String(segment.index + 1).padStart(2, '0')}</div>
          <div className="flex items-center gap-1.5 mt-0.5">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: segment.color }} />
            <h4 className="text-[13px] font-semibold tracking-tight truncate" style={{ color: 'var(--text-primary)' }}>
              {segment.name}
            </h4>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button onClick={onPlaySegment} className="wb-btn text-[11px] !py-1">
            单段仿真
          </button>
          <button
            onClick={onSendSegment}
            disabled={!isSerialConnected}
            className="wb-btn wb-btn-primary text-[11px] !py-1"
            title="向下位机下发本段米制 SET_PATH"
          >
            单段下发
          </button>
        </div>
      </div>

      {/* 碰撞风险警报条 + 一键重算避碰直达 */}
      {collision && !collision.isSafe && collision.worstSample && (
        <div
          className="px-2.5 py-2 border-2 text-[11px] leading-snug space-y-2"
          style={{
            backgroundColor: 'var(--danger-soft)',
            borderColor: 'var(--danger)',
            color: 'var(--danger)',
          }}
        >
          <div>
            <strong>包络碰擦告警：</strong>
            与「{collision.worstSample.blockerName}」最险侵入{' '}
            <span className="font-mono-num font-bold">{collision.minClearanceMm.toFixed(1)}mm</span>
            （共 {collision.collisionSamples.length} 个采样点）。可在下方航点表微调、画布拖拐点或点击一键避碰。
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onAutoFixCollision ?? onReplanSegment}
              className="wb-btn wb-btn-primary text-[10.5px] !py-1 !px-2.5"
            >
              一键解锁并重算避碰
            </button>
            <button
              type="button"
              onClick={() => waypointsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })}
              className="wb-btn text-[10.5px] !py-1 !px-2"
            >
              直达本段航点表
            </button>
          </div>
        </div>
      )}

      {/* 手工锁定状态提示条（无需碰擦也能一键解锁回归引擎自动规划） */}
      {segment.isManualLocked && (
        <div
          className="px-2.5 py-2 border-2 text-[11px] flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--color-gold)',
            borderColor: 'var(--border-strong)',
            color: 'var(--color-ink)',
          }}
        >
          <span className="inline-flex items-center gap-1.5 font-black min-w-0">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">本段已手工锁定拐点（障碍/全局重算不会改写）</span>
          </span>
          <button
            type="button"
            onClick={onReplanSegment}
            className="wb-btn text-[10px] !py-0.5 !px-2 shrink-0"
          >
            解锁重算
          </button>
        </div>
      )}

      {/* 核心运动参数（独立整行防窄侧栏挤爆，滑块更长更好微调） */}
      <div className="space-y-3">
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
            max={1.50}
            step={0.01}
            value={segment.maxVelMps}
            onChange={(e) => onUpdateParam({ maxVelMps: parseFloat(e.target.value) })}
            className="wb-range w-full"
          />
          <div className="grid grid-cols-3 gap-1.5 mt-1.5">
            {SPEED_PRESETS.map((p) => (
              <button
                key={p.id}
                onClick={() => onUpdateParam({ maxVelMps: p.vMax })}
                className={`wb-chip-btn ${
                  Math.abs(segment.maxVelMps - p.vMax) < 0.005 ? 'active' : ''
                }`}
              >
                {p.label} {p.vMax.toFixed(2)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 本段运动耗时与定点原地转身摘要（大号等宽关键数字抬头，确立视觉锚点） */}
      {trajectory && trajectory.valid && (
        <div
          className="py-2.5 border-y space-y-2 font-mono-num"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="grid grid-cols-3 gap-2">
            <div>
              <div className="wb-section-title">TRAVEL</div>
              <div className="text-[16px] font-bold leading-tight mt-0.5" style={{ color: 'var(--text-primary)' }}>
                {trajectory.travelTimeS.toFixed(2)}<span className="text-[10px] font-normal ml-0.5" style={{ color: 'var(--text-muted)' }}>s</span>
              </div>
            </div>
            <div>
              <div className="wb-section-title">TOTAL</div>
              <div className="text-[16px] font-bold leading-tight mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {trajectory.totalTimeS.toFixed(2)}<span className="text-[10px] font-normal ml-0.5" style={{ color: 'var(--text-muted)' }}>s</span>
              </div>
            </div>
            <div>
              <div className="wb-section-title">CLEARANCE</div>
              <div
                className="text-[16px] font-bold leading-tight mt-0.5"
                style={{ color: collision?.isSafe ? 'var(--success)' : 'var(--danger)' }}
              >
                {collision ? `${collision.minClearanceMm.toFixed(1)}` : '--'}
                <span className="text-[10px] font-normal ml-0.5" style={{ color: 'var(--text-muted)' }}>mm</span>
              </div>
            </div>
          </div>
          <div
            className="text-[10px] flex flex-wrap items-center justify-between gap-1"
            style={{ color: effKin.isBoosted ? 'var(--text-secondary)' : 'var(--text-muted)' }}
          >
            <span>
              {effKin.isBoosted ? '⚡MAX' : 'STD'} a+{effKin.accelMps2.toFixed(2)} / a-{effKin.decelMps2.toFixed(2)} / a⊥{effKin.latAccelMps2.toFixed(2)} / ω{effKin.yawRateRadps.toFixed(2)}
            </span>
            <span style={{ color: 'var(--cyan)' }}>宽区提前8cm稳角</span>
          </div>
          {trajectory.pivot && (
            <div className="text-[10px]" style={{ color: 'var(--warning)' }}>
              原地转身: ({trajectory.pivot.x.toFixed(2)}, {trajectory.pivot.y.toFixed(2)})m ·{' '}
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
        <div className="flex items-center gap-1.5 min-w-0">
          <input
            type="number"
            min={-180}
            max={180}
            step={5}
            value={segment.goalYawDeg}
            onChange={(e) => onUpdateParam({ goalYawDeg: Number(e.target.value) || 0 })}
            className="wb-input font-mono-num w-[68px] shrink-0"
          />
          <div className="flex-1 min-w-0 grid grid-cols-4 gap-1">
            {QUICK_YAWS.map((q) => (
              <button
                key={q.deg}
                onClick={() => onUpdateParam({ goalYawDeg: q.deg })}
                className={`wb-chip-btn ${segment.goalYawDeg === q.deg ? 'active' : ''}`}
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
            style={scaraDwellShort ? { borderColor: 'var(--warning)' } : undefined}
          />
        </div>
        <div className="col-span-2">
          <label className="wb-label">到达动作枚举 (action)</label>
          <ConSelect
            value={segment.action}
            onChange={(v) => onUpdateParam({ action: v as PresetAction })}
            size="sm"
            className="w-full"
            ariaLabel="到达动作枚举"
            options={(Object.keys(PRESET_ACTION_LABELS) as PresetAction[]).map((act) => ({
              value: act,
              label: PRESET_ACTION_LABELS[act],
            }))}
          />
        </div>
      </div>

      {/* 本段工作点剧本摘要 + task_word 预览 */}
      <div
        className="px-2 py-1 rounded-md border flex flex-wrap items-center justify-between gap-1 text-[10px]"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
      >
        <span className="truncate" title={taskSummary}>
          工作剧本: <strong style={{ color: 'var(--text-primary)' }}>{taskSummary}</strong>
        </span>
        <span className="font-mono-num text-[9.5px] shrink-0" style={{ color: 'var(--text-muted)' }}>
          {taskWordHex}
        </span>
      </div>

      {/* 本段绑定的 SCARA 动作组详情与航点步骤预览 */}
      {scaraMatch && (
        <div
          className="px-2.5 py-2 rounded-[4px] border space-y-1.5 text-[10.5px]"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: scaraDwellShort ? 'var(--warning)' : 'var(--border-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={() => setShowScaraSteps((v) => !v)}
              className="inline-flex items-center gap-1 font-mono-num font-semibold"
              style={{ color: 'var(--cyan)' }}
            >
              {showScaraSteps ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              <ScaraArmIcon className="w-3.5 h-3.5" />
              <span>
                SCARA: {scaraMatch.action.name} · {scaraMatch.action.stepCount}点 ·{' '}
                {(scaraMatch.action.estDurationMs / 1000).toFixed(2)}s
              </span>
              {scaraMatch.matchKind === 'fallback' && (
                <span
                  className="px-1 py-px rounded text-[9px] font-sans"
                  style={{ backgroundColor: 'var(--cyan-soft)', color: 'var(--cyan)' }}
                  title={`当前段未单独导出动作，同类型复用自 ${scaraMatch.matchedFrom}`}
                >
                  同型复用
                </span>
              )}
            </button>

            {segment.dwellMs !== scaraMatch.action.recommendedDwellMs && (
              <button
                type="button"
                onClick={() => onUpdateParam({ dwellMs: scaraMatch.action.recommendedDwellMs })}
                className="wb-btn wb-btn-cyan text-[9.5px] !py-0.5 !px-1.5 font-mono-num"
              >
                <Zap className="w-2.5 h-2.5" />
                <span>填建议 {scaraMatch.action.recommendedDwellMs}ms</span>
              </button>
            )}
          </div>

          {scaraDwellShort && (
            <div
              className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium"
              style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>
                dwell 偏短（当前 {segment.dwellMs}ms），动作预计 {scaraMatch.action.estDurationMs}ms，建议 ≥{' '}
                {scaraMatch.action.recommendedDwellMs}ms
              </span>
            </div>
          )}

          {showScaraSteps && (
            <div className="space-y-1 pt-0.5 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between text-[9.5px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                <span>
                  {scaraMatch.action.branch} · Vmax {scaraMatch.action.vmaxMmps}mm/s · Amax{' '}
                  {scaraMatch.action.amaxMmps2}
                </span>
                <span>槽位 #{scaraMatch.action.presetSlot}</span>
              </div>
              <div className="flex flex-wrap gap-1 font-mono-num text-[9.5px]">
                {scaraMatch.action.waypoints.map((wp, wi) => {
                  const op = formatGripperShort(wp.gripper);
                  return (
                    <span
                      key={`${wp.step}-${wi}`}
                      className="px-1.5 py-0.5 rounded border"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      #{wp.step} ({Math.round(wp.x_mm)},{Math.round(wp.y_mm)})
                      {op && (
                        <strong
                          className="ml-0.5"
                          style={{ color: op === '抓' ? 'var(--accent-text)' : 'var(--success)' }}
                        >
                          {op}
                        </strong>
                      )}
                      {wp.dwell_s > 0 && <span style={{ color: 'var(--text-muted)' }}> {wp.dwell_s.toFixed(2)}s</span>}
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 稀疏拐点坐标表（支持从体检弹窗/段卡自动滚屏脉冲高亮定位） */}
      <div
        ref={waypointsSectionRef}
        className={`space-y-1.5 p-2 border-2 transition-shadow ${spotlightOn ? 'con-waypoint-spotlight' : ''}`}
        style={{
          borderColor: spotlightOn ? 'var(--color-poster-red)' : 'var(--border-strong)',
          backgroundColor: 'var(--bg-elevated)',
        }}
      >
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
                className="flex items-center gap-1.5 text-[11px] font-mono-num px-2 py-1 rounded-[4px]"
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
