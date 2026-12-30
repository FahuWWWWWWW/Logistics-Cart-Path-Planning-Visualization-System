import React, { useState } from 'react';
import {
  ConChevronDownIcon,
  ConChevronUpIcon,
  ConCompareIcon,
  ConDiagIcon,
  ConPauseIcon,
  ConPlayIcon,
  ConResetIcon,
} from '../icons/ConstructivismIcons';
import { BuiltSegmentTrajectory, RouteSegmentConfig, SegmentCollisionReport } from '../../types';
import { DualCarSyncDelta } from '../../core/telemetryAnalysis';
import { PlaybackPose, PlaybackScope, PlaybackSpeed } from '../../hooks/usePlayback';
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
}) => {
  const [showChart, setShowChart] = useState(true);

  return (
    <div
      className="relative px-3.5 py-2.5 border-t-4 flex flex-col gap-2.5 shrink-0 select-none z-20"
      style={{
        borderColor: 'var(--border-strong)',
        backgroundColor: 'var(--bg-panel)',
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

      {/* 上行：主播放控制行（主按钮锁死固定宽度，切“暂停”绝不扯动时间轴，按钮间留足 4px 硬影呼吸缝） */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          onClick={onTogglePlay}
          className="wb-btn wb-btn-primary con-angle-neg3 w-[104px] !px-2.5 !py-1.5 text-[11.5px] shrink-0"
          title="播放 / 暂停物理仿真 (Space)"
        >
          {isPlaying ? <ConPauseIcon className="w-3.5 h-3.5 shrink-0" /> : <ConPlayIcon className="w-3.5 h-3.5 shrink-0" />}
          <span>{isPlaying ? '暂停仿真' : '物理仿真'}</span>
        </button>

        <button
          onClick={onReset}
          className="wb-btn !p-1.5 shrink-0"
          title="复位时间轴至起点"
        >
          <ConResetIcon className="w-3.5 h-3.5" />
        </button>

        {/* 时间轴拖动条（等宽 tabular-nums 锁定当前/总时长，防止 9.9s → 10.0s 抖动） */}
        <div className="flex items-center gap-2 flex-1 min-w-[150px] overflow-hidden tabular-nums">
          <span className="font-mono-num text-[11px] shrink-0 w-[44px] text-right font-black" style={{ color: 'var(--text-primary)' }}>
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
          <span className="font-mono-num text-[11px] shrink-0 w-[44px]" style={{ color: 'var(--text-muted)' }}>
            {totalDurationS.toFixed(1)}s
          </span>
        </div>

        {/* 范围胶囊 */}
        <div className="wb-segmented shrink-0">
          <button
            onClick={() => onScopeChange('all')}
            className={`wb-seg-btn !py-1 !px-2 !text-[10px] ${scope === 'all' ? 'active' : ''}`}
          >
            整圈
          </button>
          <button
            onClick={() => onScopeChange('selected')}
            className={`wb-seg-btn !py-1 !px-2 !text-[10px] ${scope === 'selected' ? 'active' : ''}`}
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
              className={`wb-seg-btn !py-1 !px-2 !text-[10px] ${speed === sp ? 'active' : ''}`}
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
              <ConCompareIcon className="w-3.5 h-3.5" />
              <span>双车同轴</span>
            </button>
            {dualReplayEnabled && onChangeDualReplayOffset && (
              <div
                className="inline-flex items-center px-1 py-0.5 border-2 font-mono-num tabular-nums text-[10px] gap-0.5 font-bold"
                style={{
                  borderColor: 'var(--border-strong)',
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                  boxShadow: '2px 2px 0 var(--border-strong)',
                }}
                title="时间轴起跑对齐偏移（用于补偿按发车键与录包起点的时间差）"
              >
                <button
                  type="button"
                  onClick={() => onChangeDualReplayOffset(Number((dualReplayOffsetS - 0.1).toFixed(1)))}
                  className="px-1 hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  -
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDualReplayOffset(0)}
                  className="px-0.5 cursor-pointer"
                  title="点击归零对齐偏移"
                >
                  {dualReplayOffsetS >= 0 ? '+' : ''}
                  {dualReplayOffsetS.toFixed(1)}s
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDualReplayOffset(Number((dualReplayOffsetS + 0.1).toFixed(1)))}
                  className="px-1 hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  +
                </button>
              </div>
            )}
            {dualReplayEnabled && dualSyncDelta && (
              <span
                className="w-[108px] text-center inline-block shrink-0 px-2 py-0.5 border-2 font-mono-num tabular-nums text-[10px] font-black whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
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
                  boxShadow: '2px 2px 0 var(--border-strong)',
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
          <ConDiagIcon className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">波形</span>
          {showChart ? <ConChevronDownIcon className="w-3 h-3" /> : <ConChevronUpIcon className="w-3 h-3" />}
        </button>
      </div>

      {/* 下行：高可读双行等宽仪表面板（3 组独立硬框仪表舱，所有数值槽严格定宽，预留 4px 底影防裁切） */}
      <div className="h-[46px] flex items-stretch gap-2.5 flex-nowrap overflow-x-hidden pb-[4px] pr-[3px] font-mono-num tabular-nums">
        {pose ? (
          <>
            {/* 舱 1：当前赛程段 & 实时世界坐标（占满左侧弹性空间，不挤压中右两舱） */}
            <div className="con-meter-deck flex-1 min-w-0">
              <div
                className="px-2.5 flex flex-col items-center justify-center shrink-0 border-r-2"
                style={{
                  backgroundColor: 'var(--color-poster-red)',
                  color: 'var(--color-aged-paper)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <span className="text-[8px] tracking-widest leading-none" style={{ color: 'var(--color-gold)' }}>SEG</span>
                <span className="text-[13px] font-black leading-tight">{String(pose.segmentIndex + 1).padStart(2, '0')}</span>
              </div>
              <div className="con-meter-cell flex-1 min-w-0">
                <span className="text-[8.5px] uppercase tracking-wider truncate" style={{ color: 'var(--text-muted)' }}>
                  ACTIVE ROUTE
                </span>
                <span className="font-sans font-black text-[12px] truncate" style={{ color: 'var(--text-primary)' }} title={pose.segmentName}>
                  {pose.segmentName}
                </span>
              </div>
              <div className="con-meter-cell stage-hide-md w-[104px] shrink-0 text-right">
                <span className="text-[8.5px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                  WORLD XY (M)
                </span>
                <span className="text-[11.5px] font-black whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                  {pose.x.toFixed(2)}, {pose.y.toFixed(2)}
                </span>
              </div>
            </div>

            {/* 舱 2：姿态罗盘 + YAW + VEL + 状态方章（内部全锁死固定宽） */}
            {attitudeSlot}

            {/* 舱 3：四轮麦轮差速 RPM 等宽铭牌（4 格严格等宽 w-[52px]，绝不忽大忽小） */}
            <div className="con-meter-deck stage-hide-md shrink-0">
              {(['FL', 'FR', 'RL', 'RR'] as const).map((label, i) => {
                const rpm = pose.wheelRpm[i];
                const color =
                  rpm > 5
                    ? 'var(--text-primary)'
                    : rpm < -5
                      ? 'var(--color-poster-red)'
                      : 'var(--text-muted)';
                return (
                  <div
                    key={label}
                    className="con-meter-cell w-[52px] shrink-0 items-center text-center !px-1"
                    style={{
                      backgroundColor: Math.abs(rpm) > 5 ? 'var(--bg-surface)' : 'var(--bg-elevated)',
                    }}
                  >
                    <span className="text-[8.5px] font-black tracking-wider" style={{ color: 'var(--text-muted)' }}>
                      {label}
                    </span>
                    <span className="text-[11.5px] font-black whitespace-nowrap" style={{ color }}>
                      {rpm > 0 ? `+${rpm}` : rpm}
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <div className="flex items-stretch justify-between w-full gap-2.5 min-w-0">
            <div className="con-meter-deck flex-1 min-w-0 items-center px-3">
              <span className="wb-section-title truncate">STANDBY · READY FOR SIMULATION</span>
            </div>
            {attitudeSlot}
          </div>
        )}
      </div>
    </div>
  );
};

export default PlaybackBar;
