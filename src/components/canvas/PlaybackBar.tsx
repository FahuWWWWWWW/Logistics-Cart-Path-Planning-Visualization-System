import React, { useState } from 'react';
import { Activity, Bot, ChevronDown, ChevronUp, GitCompareArrows, Pause, Play, RotateCcw } from 'lucide-react';
import { BuiltSegmentTrajectory, RouteSegmentConfig, SegmentCollisionReport } from '../../types';
import { DualCarSyncDelta } from '../../core/telemetryAnalysis';
import { PlaybackPose, PlaybackScope, PlaybackSpeed } from '../../hooks/usePlayback';
import { ActiveScaraTaskBanner } from './HudOverlays';
import TelemetryProfileChart from './TelemetryProfileChart';

interface PlaybackBarProps {
  isPlaying: boolean;
  currentTimeS: number;
  totalDurationS: number;
  scope: PlaybackScope;
  speed: PlaybackSpeed;
  pose: PlaybackPose | null;
  segments: RouteSegmentConfig[];
  selectedSegmentIndex: number;
  trajectories: BuiltSegmentTrajectory[];
  collisionReports: SegmentCollisionReport[];
  onTogglePlay: () => void;
  onReset: () => void;
  onSeek: (t: number) => void;
  onScopeChange: (s: PlaybackScope) => void;
  onSpeedChange: (v: PlaybackSpeed) => void;
  attitudeSlot?: React.ReactNode;
  hasRecording?: boolean;
  dualReplayEnabled?: boolean;
  onToggleDualReplay?: () => void;
  dualReplayOffsetS?: number;
  onChangeDualReplayOffset?: (offsetS: number) => void;
  dualSyncDelta?: DualCarSyncDelta | null;
  activeScaraTask?: ActiveScaraTaskBanner | null;
}

export const PlaybackBar: React.FC<PlaybackBarProps> = ({
  isPlaying,
  currentTimeS,
  totalDurationS,
  scope,
  speed,
  pose,
  segments,
  selectedSegmentIndex,
  trajectories,
  collisionReports,
  onTogglePlay,
  onReset,
  onSeek,
  onScopeChange,
  onSpeedChange,
  attitudeSlot,
  hasRecording = false,
  dualReplayEnabled = false,
  onToggleDualReplay,
  dualReplayOffsetS = 0,
  onChangeDualReplayOffset,
  dualSyncDelta = null,
  activeScaraTask = null,
}) => {
  const [showChart, setShowChart] = useState(true);

  return (
    <div
      className="px-3 py-2 border-t space-y-2 shrink-0 select-none z-20"
      style={{
        borderColor: 'var(--border-subtle)',
        backgroundColor: 'var(--bg-panel)',
        backdropFilter: 'var(--dock-blur)',
      }}
    >
      {/* 可折叠交互式物理波形剖析条 */}
      {showChart && (
        <TelemetryProfileChart
          scope={scope}
          selectedSegmentIndex={selectedSegmentIndex}
          segments={segments}
          trajectories={trajectories}
          collisionReports={collisionReports}
          currentTimeS={currentTimeS}
          totalDurationS={totalDurationS}
          onSeek={onSeek}
        />
      )}

      {/* 主播放控制行 */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={onTogglePlay}
          className="wb-btn wb-btn-primary !px-3 !py-1.5 text-[11px] shrink-0"
          title="播放 / 暂停物理仿真 (Space)"
        >
          {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          <span>{isPlaying ? '暂停' : '物理仿真'}</span>
        </button>

        <button
          onClick={onReset}
          className="wb-btn !p-1.5 shrink-0"
          title="复位时间轴至起点"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        {/* 时间轴拖动条 */}
        <div className="flex items-center gap-2 flex-1 min-w-[160px] overflow-hidden">
          <span className="font-mono-num text-[11px] shrink-0 w-10 text-right font-semibold" style={{ color: 'var(--text-primary)' }}>
            {currentTimeS.toFixed(1)}s
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(totalDurationS, 0.01)}
            step={0.02}
            value={Math.min(currentTimeS, totalDurationS)}
            onChange={(e) => onSeek(parseFloat(e.target.value))}
            className="wb-range flex-1 min-w-0 w-full"
          />
          <span className="font-mono-num text-[11px] shrink-0 w-10" style={{ color: 'var(--text-muted)' }}>
            {totalDurationS.toFixed(1)}s
          </span>
        </div>

        {/* 范围胶囊 */}
        <div className="wb-segmented shrink-0">
          <button
            onClick={() => onScopeChange('all')}
            className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${scope === 'all' ? 'active' : ''}`}
          >
            整圈
          </button>
          <button
            onClick={() => onScopeChange('selected')}
            className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${scope === 'selected' ? 'active' : ''}`}
          >
            本段
          </button>
        </div>

        {/* 倍速胶囊 */}
        <div className="wb-segmented shrink-0 font-mono-num">
          {([0.5, 1, 2] as PlaybackSpeed[]).map((sp) => (
            <button
              key={sp}
              onClick={() => onSpeedChange(sp)}
              className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${speed === sp ? 'active' : ''}`}
            >
              {sp}×
            </button>
          ))}
        </div>

        {/* 双车同轴回放开关（加载或录制 .telemetry.json 后自动出现） */}
        {hasRecording && onToggleDualReplay && (
          <div className="inline-flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onToggleDualReplay}
              className={`wb-btn !px-2 !py-1 text-[10px] shrink-0 ${dualReplayEnabled ? 'wb-btn-cyan' : ''}`}
              title="开启仿真蓝车 vs 实车录包绿车同时间轴同步播放对比"
            >
              <GitCompareArrows className="w-3 h-3" />
              <span>双车同轴</span>
            </button>
            {dualReplayEnabled && onChangeDualReplayOffset && (
              <div
                className="inline-flex items-center px-1 py-0.5 rounded-full border font-mono-num text-[10px] gap-0.5"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                title="时间轴起跑对齐偏移（用于补偿按发车键与录包起点的时间差）"
              >
                <button
                  type="button"
                  onClick={() => onChangeDualReplayOffset(Number((dualReplayOffsetS - 0.1).toFixed(1)))}
                  className="px-1 rounded hover:bg-[var(--bg-hover)]"
                >
                  -
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDualReplayOffset(0)}
                  className="px-0.5"
                  title="点击归零对齐偏移"
                >
                  {dualReplayOffsetS >= 0 ? '+' : ''}
                  {dualReplayOffsetS.toFixed(1)}s
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDualReplayOffset(Number((dualReplayOffsetS + 0.1).toFixed(1)))}
                  className="px-1 rounded hover:bg-[var(--bg-hover)]"
                >
                  +
                </button>
              </div>
            )}
            {dualReplayEnabled && dualSyncDelta && (
              <span
                className="px-2 py-0.5 rounded-full border font-mono-num text-[10px] font-semibold whitespace-nowrap"
                style={{
                  borderColor:
                    dualSyncDelta.posErrMm > 35
                      ? 'var(--danger)'
                      : dualSyncDelta.posErrMm > 15
                        ? 'var(--warning)'
                        : 'var(--success)',
                  color:
                    dualSyncDelta.posErrMm > 35
                      ? 'var(--danger)'
                      : dualSyncDelta.posErrMm > 15
                        ? 'var(--warning)'
                        : 'var(--success)',
                }}
                title="同期仿真蓝车 vs 录包实车绿车的瞬时位置差与航向差"
              >
                Δ{dualSyncDelta.posErrMm.toFixed(0)}mm · {dualSyncDelta.yawErrDeg >= 0 ? '+' : ''}
                {dualSyncDelta.yawErrDeg.toFixed(1)}°
              </span>
            )}
          </div>
        )}

        {/* 折叠/展开波形按钮 */}
        <button
          onClick={() => setShowChart((v) => !v)}
          className={`wb-btn !px-2 !py-1 text-[10px] shrink-0 ${showChart ? 'wb-btn-active' : ''}`}
          title="展开/折叠速度与角速度物理波形剖析条"
        >
          <Activity className="w-3 h-3" />
          <span className="hidden sm:inline">波形</span>
          {showChart ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
        </button>
      </div>

      {/* 仿真/实车到达终点进入停顿窗口时的 SCARA 作业任务 HUD 提示条 */}
      {activeScaraTask && (
        <div
          className="px-2.5 py-1 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-[11px]"
          style={{
            backgroundColor: 'var(--cyan-soft)',
            borderColor: 'var(--cyan)',
            color: 'var(--cyan)',
          }}
        >
          <div className="inline-flex items-center gap-1.5 font-semibold">
            <span className="w-2 h-2 rounded-full animate-pulse" style={{ backgroundColor: 'var(--cyan)' }} />
            <Bot className="w-3.5 h-3.5 shrink-0" />
            <span>
              正在执行对应工作任务：
              {activeScaraTask.stepCount > 0 ? (
                <>
                  <strong className="font-mono-num">{activeScaraTask.name}</strong>（
                  <span className="font-mono-num">{activeScaraTask.stepCount}</span> 点）
                </>
              ) : (
                <strong>{activeScaraTask.name}</strong>
              )}
              {activeScaraTask.taskSummary && (
                <span className="ml-1.5 font-normal opacity-90">· {activeScaraTask.taskSummary}</span>
              )}
            </span>
          </div>
          <span className="font-mono-num text-[10px]">
            {activeScaraTask.source === 'live' ? 'LIVE 实车停顿窗口' : 'SIM 仿真停顿窗口'}
            {activeScaraTask.remainS !== undefined ? ` · 剩余 ${activeScaraTask.remainS.toFixed(1)}s` : ''}
          </span>
        </div>
      )}

      {/* 精简四轮麦轮动力学状态行 */}
      {pose && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num pt-1 border-t"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="ef-tag">SEG {String(pose.segmentIndex + 1).padStart(2, '0')}</span>
            <span className="font-sans font-semibold text-xs" style={{ color: 'var(--text-primary)' }}>
              {pose.segmentName}
            </span>
            <span style={{ color: 'var(--text-muted)' }}>
              ({pose.x.toFixed(2)}, {pose.y.toFixed(2)})m
            </span>
          </div>

          {attitudeSlot}

          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <span style={{ color: 'var(--text-muted)' }}>MECANUM RPM</span>
            {(['FL', 'FR', 'RL', 'RR'] as const).map((label, i) => {
              const rpm = pose.wheelRpm[i];
              const color = rpm > 5 ? 'var(--success)' : rpm < -5 ? 'var(--danger)' : 'var(--text-muted)';
              return (
                <span
                  key={label}
                  className="px-1.5 py-0.5 rounded-md border"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <span style={{ color: 'var(--text-muted)' }}>{label} </span>
                  <span style={{ color }}>{rpm > 0 ? `+${rpm}` : rpm}</span>
                </span>
              );
            })}
          </div>
        </div>
      )}

      {!pose && attitudeSlot && (
        <div className="pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          {attitudeSlot}
        </div>
      )}
    </div>
  );
};

export default PlaybackBar;
