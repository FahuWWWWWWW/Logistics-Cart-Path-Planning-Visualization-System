import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Play,
  Radar,
  RotateCcw,
} from 'lucide-react';
import { ParkingId } from '../../types';

export type PiLaunchPhase =
  | 'ready'
  | 'lidar_extending'
  | 'lidar_scanning'
  | 'replanning'
  | 'running'
  | 'fallback_running';

interface PiLaunchDockProps {
  parking: ParkingId;
  onSelectParking: (p: ParkingId) => void;
  lidarEnabled: boolean;
  onToggleLidar: () => void;
  lidarTimeoutMs: number;
  isSerialConnected: boolean;
  isVisionOnline: boolean;
  phase: PiLaunchPhase;
  frameCount: number;
  blockedSummary: string;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onLaunchConfirmed: () => void;
  onResetNewRun: () => void;
  onShortTapHint: () => void;
}

const HOLD_DURATION_MS = 500;

const LAUNCH_STEPS = [
  { id: 'ext', label: '01 伸舵机' },
  { id: 'scan', label: '02 14圈扫障' },
  { id: 'plan', label: '03 重算8段' },
  { id: 'ram', label: '04 RAM快发' },
  { id: 'run', label: '05 起跑完赛' },
] as const;

function getPhaseStepIndex(phase: PiLaunchPhase): number {
  switch (phase) {
    case 'lidar_extending':
      return 0;
    case 'lidar_scanning':
      return 1;
    case 'replanning':
      return 2;
    case 'running':
    case 'fallback_running':
      return 4;
    default:
      return -1;
  }
}

/**
 * 树莓派 7 寸触控屏「赛场唯一发车触发源」底部发射台
 * - 赛前展开态：大号触控 P1/P2 选区 + 启停区 CYQM 雷达开关 + H7/视觉状态灯 + 复位新圈 + 按住 0.5s 蓄力防误触【发车 START】
 * - 发车后自动折叠成 1 行极简赛中进度条，零遮挡 60% 裁判巨字任务码；常驻【复位 / 新圈】一键准备下一轮发车
 */
export const PiLaunchDock: React.FC<PiLaunchDockProps> = ({
  parking,
  onSelectParking,
  lidarEnabled,
  onToggleLidar,
  lidarTimeoutMs,
  isSerialConnected,
  isVisionOnline,
  phase,
  frameCount,
  blockedSummary,
  collapsed,
  onToggleCollapsed,
  onLaunchConfirmed,
  onResetNewRun,
  onShortTapHint,
}) => {
  const [holdProgress, setHoldProgress] = useState(0);
  const holdStartRef = useRef<number | null>(null);
  const holdRafRef = useRef<number>(0);
  const firedRef = useRef(false);

  const isBusy =
    phase === 'lidar_extending' || phase === 'lidar_scanning' || phase === 'replanning';
  const isRunning = phase === 'running' || phase === 'fallback_running';

  const cancelHold = useCallback(
    (showHint: boolean) => {
      if (holdRafRef.current) {
        cancelAnimationFrame(holdRafRef.current);
        holdRafRef.current = 0;
      }
      const wasHolding = holdStartRef.current !== null && !firedRef.current;
      holdStartRef.current = null;
      setHoldProgress(0);
      if (showHint && wasHolding) {
        onShortTapHint();
      }
    },
    [onShortTapHint]
  );

  useEffect(
    () => () => {
      if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current);
    },
    []
  );

  const handleHoldStart = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (isBusy || isRunning) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    firedRef.current = false;
    holdStartRef.current = performance.now();

    const tick = (now: number) => {
      if (holdStartRef.current === null) return;
      const p = Math.min(1, (now - holdStartRef.current) / HOLD_DURATION_MS);
      setHoldProgress(p);
      if (p >= 1) {
        firedRef.current = true;
        holdStartRef.current = null;
        holdRafRef.current = 0;
        setHoldProgress(0);
        onLaunchConfirmed();
      } else {
        holdRafRef.current = requestAnimationFrame(tick);
      }
    };
    holdRafRef.current = requestAnimationFrame(tick);
  };

  const stepIdx = getPhaseStepIndex(phase);

  // 折叠态：极简 1 行 38px 赛中状态横条，绝不挡住裁判巨字任务码
  if (collapsed) {
    const isFallback = phase === 'fallback_running';
    return (
      <div
        className="shrink-0 h-[38px] px-3 border-t-4 flex items-center justify-between gap-2 select-none"
        style={{
          backgroundColor: isFallback ? 'var(--color-poster-red)' : 'var(--color-ink)',
          borderColor: isFallback ? 'var(--color-ink)' : 'var(--color-poster-red)',
          color: 'var(--color-aged-paper)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0 font-mono-num text-[11px]">
          <span
            className="px-2 py-0.5 font-display text-[10px] font-black tracking-wider shrink-0"
            style={{
              backgroundColor: isFallback ? 'var(--color-ink)' : 'var(--color-gold)',
              color: isFallback ? 'var(--color-gold)' : 'var(--color-ink)',
            }}
          >
            {isFallback ? '兜底默认起跑' : isRunning ? '赛中执行' : '待命'}
          </span>
          <span className="font-black shrink-0">
            {parking === 'parking1' ? 'P1 右下' : 'P2 左下'}
          </span>
          <span className="truncate opacity-90">
            {isFallback
              ? '雷达超时/异常 · 已自动切换 Flash 默认路线起跑'
              : lidarEnabled
                ? `CYQM 雷达已启用 · 阻断: ${blockedSummary}`
                : '直发默认路线模式（跳过启停区雷达）'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onResetNewRun}
            className="px-2.5 py-1 border-2 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer active:translate-y-[1px]"
            style={{
              backgroundColor: 'var(--color-gold)',
              borderColor: 'var(--color-aged-paper)',
              color: 'var(--color-ink)',
            }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>复位 / 新圈</span>
          </button>
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="px-2 py-1 border-2 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
            style={{
              backgroundColor: 'transparent',
              borderColor: 'var(--color-aged-paper)',
              color: 'var(--color-aged-paper)',
            }}
            title="展开发车发射台"
          >
            <ChevronUp className="w-3.5 h-3.5" />
            <span>发射台</span>
          </button>
        </div>
      </div>
    );
  }

  // 展开态：7 寸触控屏大号赛前发车发射台（防误触 0.5s 蓄力 START + 复位新圈 + 5 步发车实时播报）
  return (
    <div
      className="shrink-0 border-t-4 px-3 py-2 flex flex-col gap-1.5 select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
      }}
    >
      {/* 发车扫障进行中 / 兜底态实时 5 步微播报条 */}
      {(isBusy || phase === 'fallback_running') && (
        <div className="flex items-center justify-between gap-2">
          <div className="grid grid-cols-5 gap-1 flex-1 font-mono-num">
            {LAUNCH_STEPS.map((st, idx) => {
              const active = idx === stepIdx;
              const done = stepIdx > idx;
              return (
                <div
                  key={st.id}
                  className="px-1.5 py-0.5 border-2 text-center text-[10px] font-black truncate"
                  style={{
                    backgroundColor: active
                      ? 'var(--color-poster-red)'
                      : done
                        ? 'var(--color-ink)'
                        : 'var(--bg-elevated)',
                    borderColor: 'var(--border-strong)',
                    color: active
                      ? 'var(--color-aged-paper)'
                      : done
                        ? 'var(--color-gold)'
                        : 'var(--text-muted)',
                  }}
                >
                  {active && phase === 'lidar_scanning'
                    ? `02 扫障 ${String(frameCount).padStart(2, '0')}/14`
                    : st.label}
                </div>
              );
            })}
          </div>
          {phase === 'fallback_running' && (
            <span
              className="px-2 py-0.5 text-[10px] font-black inline-flex items-center gap-1 shrink-0"
              style={{ backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }}
            >
              <AlertTriangle className="w-3 h-3" />
              <span>超时兜底默认路线</span>
            </span>
          )}
        </div>
      )}

      {/* 主触控行：选区 P1/P2 + 雷达开关 + 链路灯 + 复位新圈 + 0.5s 蓄力大红发车按钮 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* 1. P1 / P2 启停区大触控切换 */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="wb-segmented">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onSelectParking('parking1')}
              className={`wb-seg-btn !py-1.5 !px-3 !text-xs font-black ${
                parking === 'parking1' ? 'active' : ''
              }`}
            >
              P1 右下启停
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onSelectParking('parking2')}
              className={`wb-seg-btn !py-1.5 !px-3 !text-xs font-black ${
                parking === 'parking2' ? 'active' : ''
              }`}
            >
              P2 左下启停
            </button>
          </div>

          {/* 2. 启停区 CYQM 雷达扫障开关 */}
          <button
            type="button"
            disabled={isBusy}
            onClick={onToggleLidar}
            className="px-2.5 py-1.5 border-[3px] text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: lidarEnabled ? 'var(--color-gold)' : 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              color: lidarEnabled ? 'var(--color-ink)' : 'var(--text-muted)',
              boxShadow: '2px 2px 0 var(--border-strong)',
            }}
            title={`启停区 CYQM 雷达扫障开关（超时 ${(lidarTimeoutMs / 1000).toFixed(1)}s 自动兜底默认路线）`}
          >
            <Radar className="w-3.5 h-3.5 shrink-0" />
            <span>{lidarEnabled ? '发车扫雷达：开' : '发车扫雷达：关'}</span>
          </button>
        </div>

        {/* 3. H7 + 视觉双在线灯 + 复位新圈 + 0.5s 蓄力大红发车按钮 */}
        <div className="flex items-center gap-2 shrink-0 ml-auto">
          <div className="hidden md:flex items-center gap-1.5 font-mono-num text-[10.5px] font-black">
            <span
              className="px-2 py-1 border-2"
              style={{
                backgroundColor: isSerialConnected ? 'var(--color-ink)' : 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                color: isSerialConnected ? 'var(--color-gold)' : 'var(--color-poster-red)',
              }}
            >
              {isSerialConnected ? 'H7 在线' : 'H7 离线'}
            </span>
            <span
              className="px-2 py-1 border-2"
              style={{
                backgroundColor: isVisionOnline ? 'var(--color-ink)' : 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                color: isVisionOnline ? 'var(--color-aged-paper)' : 'var(--text-muted)',
              }}
            >
              {isVisionOnline ? '视觉在线' : '视觉待命'}
            </span>
          </div>

          {/* 一键复位 / 重开新圈 */}
          <button
            type="button"
            onClick={onResetNewRun}
            className="wb-btn !py-1.5 !px-3 text-xs font-black"
            title="复位 H7 状态、清空本轮轨迹与障碍，原地准备重跑新圈"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>复位 / 新圈</span>
          </button>

          {/* 防误触：按住 0.5s 蓄力大红发车按钮 */}
          <button
            type="button"
            disabled={isBusy || isRunning}
            onPointerDown={handleHoldStart}
            onPointerUp={() => cancelHold(true)}
            onPointerLeave={() => cancelHold(false)}
            onPointerCancel={() => cancelHold(false)}
            className="relative overflow-hidden px-4 py-1.5 border-[3px] text-xs font-black inline-flex items-center gap-1.5 cursor-pointer select-none min-w-[178px] justify-center"
            style={{
              backgroundColor: isRunning
                ? 'var(--color-ink)'
                : isBusy
                  ? 'var(--color-gold)'
                  : 'var(--color-poster-red)',
              borderColor: 'var(--border-strong)',
              color: isBusy ? 'var(--color-ink)' : 'var(--color-aged-paper)',
              boxShadow: '3px 3px 0 var(--border-strong)',
            }}
            title="防搬车误触：按住 0.5 秒蓄满进度条即刻触发发车"
          >
            {/* 0.5s 工业金蓄力填充层 */}
            {holdProgress > 0 && (
              <span
                className="pointer-events-none absolute inset-y-0 left-0"
                style={{
                  width: `${Math.round(holdProgress * 100)}%`,
                  backgroundColor: 'rgba(212, 168, 67, 0.55)',
                }}
              />
            )}
            <Play className="w-3.5 h-3.5 relative z-10 fill-current" />
            <span className="relative z-10 tracking-wide">
              {isBusy
                ? phase === 'lidar_extending'
                  ? '伸出雷达舵机…'
                  : phase === 'lidar_scanning'
                    ? `14圈扫障 ${frameCount}/14…`
                    : '重算 RAM 下发…'
                : isRunning
                  ? '已发车执行中'
                  : holdProgress > 0
                    ? `蓄力发车 ${Math.round(holdProgress * 100)}%`
                    : '按住 0.5s 发车 START'}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleCollapsed}
            className="wb-btn !p-1.5"
            title="折叠为极简赛中横条"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
