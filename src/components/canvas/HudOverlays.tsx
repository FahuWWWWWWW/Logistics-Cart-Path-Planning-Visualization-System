import React from 'react';
import {
  Activity,
  Compass,
  Minimize2,
  OctagonAlert,
  QrCode,
  Radio,
  ShieldCheck,
  Sparkles,
  Trophy,
  Zap,
} from 'lucide-react';
import { MATCH_PHASE_LABELS, TelemetryState } from '../../types';
import { FW_CFG } from '../../core/constants';
import { PlaybackPose } from '../../hooks/usePlayback';
import { COLOR_CODE, COLOR_MAP, ParsedTaskCode } from '../../utils/taskCode';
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
      <svg width="62" height="62" viewBox="0 0 64 64" className="shrink-0">
        <circle cx="32" cy="32" r="28" fill="none" stroke="var(--border-strong)" strokeWidth="1.2" />
        <circle
          cx="32"
          cy="32"
          r="21"
          fill="none"
          stroke="var(--border-subtle)"
          strokeDasharray="2 3"
          strokeWidth="1"
        />
        <line x1="32" y1="3" x2="32" y2="7" stroke="var(--accent)" strokeWidth="1.5" />
        <line x1="32" y1="57" x2="32" y2="61" stroke="var(--text-muted)" strokeWidth="1" />
        <line x1="3" y1="32" x2="7" y2="32" stroke="var(--text-muted)" strokeWidth="1" />
        <line x1="57" y1="32" x2="61" y2="32" stroke="var(--text-muted)" strokeWidth="1" />
        <text x="32" y="15" textAnchor="middle" fontSize="8" fill="var(--text-muted)" className="font-mono-num">
          +Y
        </text>
        <text x="52" y="34.5" textAnchor="middle" fontSize="8" fill="var(--text-muted)" className="font-mono-num">
          +X
        </text>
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

interface MonitorSidePanelProps {
  telemetry: TelemetryState;
  isSerialConnected: boolean;
  playbackPose: PlaybackPose | null;
  taskCode: string;
  taskInfo: ParsedTaskCode | null;
  onTaskCodeChange: (code: string) => void;
  stats: RaceStats;
  minClearanceMm: number;
  unsafeSegmentCount: number;
  totalTravelTimeS: number;
  onExitMonitor: () => void;
  onEmergencyStop: () => void;
}

const SAMPLE_TASK_CODES = ['143+123+265+312', '321+231+416+132'];

/** 比赛监控模式右侧专属 HUD 仪表板（突出当前任务码、两批次色序与环位、电压与实时计分） */
export const MonitorSidePanel: React.FC<MonitorSidePanelProps> = ({
  telemetry,
  isSerialConnected,
  playbackPose,
  taskCode,
  taskInfo,
  onTaskCodeChange,
  stats,
  minClearanceMm,
  unsafeSegmentCount,
  totalTravelTimeS,
  onExitMonitor,
  onEmergencyStop,
}) => {
  const phaseMeta = MATCH_PHASE_LABELS[telemetry.matchPhase] ?? MATCH_PHASE_LABELS[0];
  const isLowBatt = isSerialConnected && telemetry.busVoltage > 1 && telemetry.busVoltage < FW_CFG.LOW_BATTERY_V;

  const renderBatchRow = (title: string, tag: string, colorIds: number[], positions: number[]) => (
    <div
      className="p-2.5 rounded-xl border space-y-2"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          {title}
        </span>
        <span className="ef-tag">{tag}</span>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {colorIds.map((cid, idx) => {
          const key = String(cid);
          const colorHex = COLOR_CODE[key] ?? '#64748b';
          const colorName = COLOR_MAP[key] ?? `色${cid}`;
          const ringPos = positions[idx] ?? idx + 1;
          return (
            <div
              key={idx}
              className="p-2 rounded-xl border flex flex-col items-center gap-1"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <span
                className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold font-mono-num shadow-sm border border-white/25"
                style={{
                  backgroundColor: colorHex,
                  color: key === '2' ? '#0b0e14' : '#ffffff',
                }}
              >
                {cid}
              </span>
              <span className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {colorName}
              </span>
              <span className="text-[10px] font-mono-num" style={{ color: 'var(--cyan)' }}>
                → 环 {ringPos}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <aside
      className="w-[370px] xl:w-[400px] shrink-0 border-l flex flex-col overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* 顶部控制栏：模式徽标 + 退出监控 + 急停 */}
      <div
        className="px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-panel)' }}
      >
        <div className="flex items-center gap-2">
          <span className="ef-tag">LIVE</span>
          <span className="text-sm font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            赛场监控 HUD
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={onExitMonitor} className="wb-btn text-xs !px-2.5" title="退出比赛监控模式 (F)">
            <Minimize2 className="w-3.5 h-3.5" />
            <span>退出</span>
          </button>
          <button onClick={onEmergencyStop} className="wb-btn wb-btn-danger text-xs !px-3 font-mono-num">
            <OctagonAlert className="w-3.5 h-3.5" />
            <span>E-STOP</span>
          </button>
        </div>
      </div>

      {/* 主监控指标滚动区 */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3">
        {/* 01 · 当前任务码超大核心展示卡 */}
        <div className="wb-card hud-corners p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="ef-tag">01</span>
              <QrCode className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                当前任务码
              </span>
            </div>
            <span className={`wb-badge text-[10px] ${taskInfo?.valid ? 'wb-badge-success' : 'wb-badge-warning'}`}>
              {taskInfo?.valid ? '已解析就绪' : taskCode ? '格式待校验' : '等待扫码'}
            </span>
          </div>

          {/* 超大高对比任务码数字框 */}
          <div
            className="px-3 py-2.5 rounded-xl border text-center"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: taskInfo?.valid ? 'var(--accent-border)' : 'var(--border-subtle)',
            }}
          >
            <div
              className="font-mono-num text-xl font-bold tracking-[0.14em]"
              style={{ color: taskInfo?.valid ? 'var(--accent)' : 'var(--text-muted)' }}
            >
              {taskCode || '--- + --- + --- + ---'}
            </div>
          </div>

          {/* 快捷扫码输入与示例一键填充 */}
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={taskCode}
              onChange={(e) => onTaskCodeChange(e.target.value.trim())}
              placeholder="输入或扫码: 143+123+265+312"
              className="wb-input font-mono-num text-[11px]"
            />
            <button
              onClick={() =>
                onTaskCodeChange(
                  taskCode === SAMPLE_TASK_CODES[0] ? SAMPLE_TASK_CODES[1] : SAMPLE_TASK_CODES[0]
                )
              }
              className="wb-btn text-[11px] shrink-0 !px-2.5"
              title="切换模拟任务码"
            >
              <Sparkles className="w-3 h-3" />
              <span>模拟</span>
            </button>
          </div>

          {/* 两批次色序与环位直观拆解 */}
          {taskInfo?.valid ? (
            <div className="space-y-2">
              {renderBatchRow('第一批物料 · 抓→粗加工→暂存', 'BATCH 1', taskInfo.batch1.colorIds, taskInfo.batch1.positions)}
              {renderBatchRow('第二批物料 · 抓→粗加工→码垛', 'BATCH 2', taskInfo.batch2.colorIds, taskInfo.batch2.positions)}
            </div>
          ) : (
            <div
              className="text-[11px] text-center py-2.5 rounded-xl border border-dashed"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
            >
              下位机扫码上报 <span className="font-mono-num">TASK_CODE</span> 后自动刷新，或点击上方「模拟」预览
            </div>
          )}
        </div>

        {/* 02 · 实车遥测电压与比赛计分 */}
        <div className="wb-card p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="ef-tag">02</span>
              <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                系统遥测与实时计分
              </span>
            </div>
            <span className={`wb-badge text-[10px] ${isSerialConnected ? 'wb-badge-success' : ''}`}>
              <Radio className="w-3 h-3" />
              {isSerialConnected ? phaseMeta.label : '离线仿真'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 font-mono-num">
            <div
              className="p-2.5 rounded-xl border"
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
                className="text-xl font-bold mt-0.5"
                style={{ color: isLowBatt ? 'var(--danger)' : 'var(--text-primary)' }}
              >
                {telemetry.busVoltage > 0 ? `${telemetry.busVoltage.toFixed(2)}V` : '24.10V'}
                {telemetry.busVoltage <= 0 && (
                  <span className="text-[9px] font-sans font-normal ml-1" style={{ color: 'var(--text-muted)' }}>
                    (模拟)
                  </span>
                )}
              </div>
            </div>

            <div
              className="p-2.5 rounded-xl border"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="text-[10px] font-sans flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                <Trophy className="w-3 h-3" />
                当前总分
              </div>
              <div className="text-xl font-bold mt-0.5" style={{ color: 'var(--accent)' }}>
                {stats.total} <span className="text-[10px] font-normal" style={{ color: 'var(--text-muted)' }}>PTS</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-center font-mono-num text-[11px]">
            <div className="p-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>已抓取</div>
              <div className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>{stats.grabCount}</div>
            </div>
            <div className="p-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>已放置</div>
              <div className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>{stats.placeCount}</div>
            </div>
            <div className="p-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>环数加分</div>
              <div className="font-bold text-sm" style={{ color: 'var(--cyan)' }}>+{stats.ringScore}</div>
            </div>
          </div>
        </div>

        {/* 03 · 实时位姿与安全校核 */}
        <div className="wb-card p-3 space-y-2 text-[11px] font-mono-num">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-sans font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Compass className="w-3.5 h-3.5" style={{ color: 'var(--cyan)' }} />
              实时位姿与净空
            </span>
            <span
              className="inline-flex items-center gap-1 font-semibold"
              style={{ color: unsafeSegmentCount > 0 ? 'var(--danger)' : 'var(--success)' }}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {unsafeSegmentCount > 0 ? `碰擦 ${unsafeSegmentCount}段` : `0 碰撞 (+${minClearanceMm.toFixed(0)}mm)`}
            </span>
          </div>
          <div className="flex items-center justify-between" style={{ color: 'var(--text-secondary)' }}>
            <span>
              X {(isSerialConnected && telemetry.hasPose ? telemetry.odomX : (playbackPose?.x ?? 2.2)).toFixed(3)}m · Y{' '}
              {(isSerialConnected && telemetry.hasPose ? telemetry.odomY : (playbackPose?.y ?? 2.25)).toFixed(3)}m
            </span>
            <span className="inline-flex items-center gap-1" style={{ color: 'var(--cyan)' }}>
              <Activity className="w-3 h-3" />
              整圈 {totalTravelTimeS.toFixed(1)}s
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
};
