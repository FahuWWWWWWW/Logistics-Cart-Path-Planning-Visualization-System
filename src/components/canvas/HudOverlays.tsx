import React from 'react';
import {
  Activity,
  Minimize2,
  OctagonAlert,
  Radio,
  ShieldCheck,
  Trophy,
  Zap,
} from 'lucide-react';
import { MATCH_PHASE_LABELS, TelemetryState } from '../../types';
import { FW_CFG } from '../../core/constants';
import { PlaybackPose } from '../../hooks/usePlayback';
import { ParsedTaskCode } from '../../utils/taskCode';
import { RaceStats } from '../../hooks/useRaceStats';

interface AttitudeCompassHudProps {
  playbackPose: PlaybackPose | null;
  telemetry: TelemetryState;
  isSerialConnected: boolean;
}

/** 右下角悬浮迷你航空姿态罗盘 + 动力学状态 HUD */
export const AttitudeCompassHud: React.FC<AttitudeCompassHudProps> = ({
  playbackPose,
  telemetry,
  isSerialConnected,
}) => {
  const useLive = isSerialConnected && telemetry.hasPose;
  const yawDeg = useLive ? telemetry.yawDeg : (playbackPose?.yawDeg ?? -90);
  const vel = playbackPose?.vRef ?? 0;
  const omega = playbackPose?.omegaRad ?? 0;

  // 物理右手系：+90° 为正北(上)、0° 为正东(右)、-90° 为正南(下)
  // SVG 箭头默认指向 12 点(北)，故顺时针旋转角 = 90 - yawDeg
  const needleRotDeg = 90 - yawDeg;

  let modeLabel = 'STANDBY 待命';
  let modeStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-subtle)',
    color: 'var(--text-secondary)',
  };

  if (useLive) {
    modeLabel = 'LIVE 实车遥测';
    modeStyle = { backgroundColor: 'var(--success-soft)', color: 'var(--success)' };
  } else if (playbackPose?.isPivoting) {
    modeLabel = 'PIVOT-S 原地转身';
    modeStyle = { backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' };
  } else if (playbackPose?.isMovingRotate) {
    modeLabel = 'CURVE 边走边转';
    modeStyle = { backgroundColor: 'var(--cyan-soft)', color: 'var(--cyan)' };
  } else if (playbackPose?.isDwelling) {
    modeLabel = `DWELL 作业 ${playbackPose.dwellRemainingS.toFixed(1)}s`;
    modeStyle = { backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' };
  } else if (playbackPose && playbackPose.vRef > 0.01) {
    modeLabel = 'LOCKED 锁角直行';
    modeStyle = { backgroundColor: 'var(--success-soft)', color: 'var(--success)' };
  }

  return (
    <div
      className="hud-dock hud-corners pointer-events-auto absolute right-3 bottom-3 z-20 rounded-2xl px-3 py-2.5 flex items-center gap-3 select-none"
      title={useLive ? '当前显示 STM32H7 实车 10Hz 融合姿态' : '当前显示物理仿真器实时位姿与动力学'}
    >
      {/* SVG 航空姿态刻度盘 */}
      <svg width="62" height="62" viewBox="0 0 64 64" className="shrink-0">
        <circle
          cx="32"
          cy="32"
          r="28"
          fill="none"
          stroke="var(--border-strong)"
          strokeWidth="1.2"
        />
        <circle
          cx="32"
          cy="32"
          r="21"
          fill="none"
          stroke="var(--border-subtle)"
          strokeDasharray="2 3"
          strokeWidth="1"
        />
        {/* 4 向主刻度 */}
        <line x1="32" y1="3" x2="32" y2="7" stroke="var(--accent)" strokeWidth="1.5" />
        <line x1="32" y1="57" x2="32" y2="61" stroke="var(--text-muted)" strokeWidth="1" />
        <line x1="3" y1="32" x2="7" y2="32" stroke="var(--text-muted)" strokeWidth="1" />
        <line x1="57" y1="32" x2="61" y2="32" stroke="var(--text-muted)" strokeWidth="1" />
        <text
          x="32"
          y="15"
          textAnchor="middle"
          fontSize="8"
          fill="var(--text-muted)"
          className="font-mono-num"
        >
          +Y
        </text>
        <text
          x="52"
          y="34.5"
          textAnchor="middle"
          fontSize="8"
          fill="var(--text-muted)"
          className="font-mono-num"
        >
          +X
        </text>
        {/* 实时航向指针 */}
        <g transform={`rotate(${needleRotDeg} 32 32)`}>
          <polygon
            points="32,11 36.5,35 32,30.5 27.5,35"
            fill={
              useLive
                ? 'var(--success)'
                : playbackPose?.isPivoting
                  ? 'var(--warning)'
                  : 'var(--accent)'
            }
          />
          <circle cx="32" cy="32" r="2.6" fill="var(--text-primary)" />
        </g>
      </svg>

      {/* 右侧精密数字读数 */}
      <div className="font-mono-num text-[11px] space-y-1 min-w-[116px]">
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: 'var(--text-muted)' }}>YAW</span>
          <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
            {yawDeg >= 0 ? '+' : ''}
            {yawDeg.toFixed(1)}°
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: 'var(--text-muted)' }}>VEL</span>
          <span className="font-semibold" style={{ color: 'var(--cyan)' }}>
            {vel.toFixed(2)} m/s
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: 'var(--text-muted)' }}>OMG</span>
          <span
            className="font-semibold"
            style={{ color: Math.abs(omega) > 0.05 ? 'var(--warning)' : 'var(--text-secondary)' }}
          >
            {omega >= 0 ? '+' : ''}
            {omega.toFixed(2)} r/s
          </span>
        </div>
        <div
          className="mt-1 px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold text-center truncate"
          style={modeStyle}
        >
          {modeLabel}
        </div>
      </div>
    </div>
  );
};

interface MonitorModeHudProps {
  telemetry: TelemetryState;
  isSerialConnected: boolean;
  taskCode: string;
  taskInfo: ParsedTaskCode | null;
  stats: RaceStats;
  minClearanceMm: number;
  unsafeSegmentCount: number;
  totalTravelTimeS: number;
  onExitMonitor: () => void;
  onEmergencyStop: () => void;
}

const COLOR_DOT: Record<number, { label: string; bg: string }> = {
  1: { label: '红', bg: '#ef4444' },
  2: { label: '绿', bg: '#22c55e' },
  3: { label: '蓝', bg: '#3b82f6' },
};

/** 全屏比赛监控大屏 HUD（适合赛场大屏或树莓派 7"/10" 触摸屏） */
export const MonitorModeHud: React.FC<MonitorModeHudProps> = ({
  telemetry,
  isSerialConnected,
  taskCode,
  taskInfo,
  stats,
  minClearanceMm,
  unsafeSegmentCount,
  totalTravelTimeS,
  onExitMonitor,
  onEmergencyStop,
}) => {
  const phaseMeta = MATCH_PHASE_LABELS[telemetry.matchPhase] ?? MATCH_PHASE_LABELS[0];
  const isLowBatt = isSerialConnected && telemetry.busVoltage > 1 && telemetry.busVoltage < FW_CFG.LOW_BATTERY_V;

  return (
    <>
      {/* 左上角：赛场核心大屏遥测卡 */}
      <div className="hud-dock hud-corners absolute top-3 left-3 z-20 rounded-2xl p-3.5 space-y-2.5 min-w-[238px]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="ef-tag">LIVE</span>
            <span className="text-xs font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              赛场监控 HUD
            </span>
          </div>
          <span
            className={`wb-badge text-[10px] ${isSerialConnected ? 'wb-badge-success' : ''}`}
          >
            <Radio className="w-3 h-3" />
            {isSerialConnected ? phaseMeta.label : '离线仿真'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 font-mono-num">
          <div
            className="p-2 rounded-xl border"
            style={{
              backgroundColor: isLowBatt ? 'var(--danger-soft)' : 'var(--bg-surface)',
              borderColor: isLowBatt ? 'var(--danger)' : 'var(--border-subtle)',
            }}
          >
            <div className="text-[10px] font-sans flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
              <Zap className="w-3 h-3" />
              总线电压
            </div>
            <div
              className="text-lg font-bold leading-tight mt-0.5"
              style={{ color: isLowBatt ? 'var(--danger)' : 'var(--text-primary)' }}
            >
              {telemetry.busVoltage > 0 ? `${telemetry.busVoltage.toFixed(2)}V` : '--.-V'}
            </div>
          </div>

          <div
            className="p-2 rounded-xl border"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="text-[10px] font-sans flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
              <Trophy className="w-3 h-3" />
              实时总分
            </div>
            <div className="text-lg font-bold leading-tight mt-0.5" style={{ color: 'var(--accent)' }}>
              {stats.total}
            </div>
          </div>
        </div>

        {/* 任务码可视化 */}
        <div
          className="p-2 rounded-xl border space-y-1.5"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between text-[10px]">
            <span style={{ color: 'var(--text-muted)' }}>任务码</span>
            <span className="font-mono-num font-bold" style={{ color: 'var(--text-primary)' }}>
              {taskCode || '未扫码'}
            </span>
          </div>
          {taskInfo?.valid && (
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <div className="flex items-center gap-1">
                <span style={{ color: 'var(--text-muted)' }}>B1</span>
                {taskInfo.batch1.colorIds.map((cid, i) => (
                  <span
                    key={i}
                    className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[9px] font-bold text-white"
                    style={{ backgroundColor: COLOR_DOT[cid]?.bg ?? '#64748b' }}
                  >
                    {COLOR_DOT[cid]?.label ?? cid}
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <span style={{ color: 'var(--text-muted)' }}>B2</span>
                {taskInfo.batch2.colorIds.map((cid, i) => (
                  <span
                    key={i}
                    className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[9px] font-bold text-white"
                    style={{ backgroundColor: COLOR_DOT[cid]?.bg ?? '#64748b' }}
                  >
                    {COLOR_DOT[cid]?.label ?? cid}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between text-[11px] font-mono-num pt-0.5">
          <span className="inline-flex items-center gap-1" style={{ color: 'var(--cyan)' }}>
            <Activity className="w-3.5 h-3.5" />
            纯动 {totalTravelTimeS.toFixed(1)}s
          </span>
          <span
            className="inline-flex items-center gap-1 font-semibold"
            style={{ color: unsafeSegmentCount > 0 ? 'var(--danger)' : 'var(--success)' }}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {unsafeSegmentCount > 0 ? `碰擦 ${unsafeSegmentCount}段` : `净空 +${minClearanceMm.toFixed(0)}mm`}
          </span>
        </div>
      </div>

      {/* 右上角：退出全屏 + 大号急停 */}
      <div className="hud-pill absolute top-3 right-3 z-20 p-1.5 flex items-center gap-1.5">
        <button onClick={onExitMonitor} className="wb-btn text-xs" title="退出全屏监控模式 (F)">
          <Minimize2 className="w-3.5 h-3.5" />
          <span>退出监控</span>
        </button>
        <button onClick={onEmergencyStop} className="wb-btn wb-btn-danger text-xs px-3.5">
          <OctagonAlert className="w-4 h-4" />
          <span>E-STOP</span>
        </button>
      </div>
    </>
  );
};
