import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Radar, RotateCcw } from 'lucide-react';
import { ParkingId } from '../../types';

export type PiLaunchPhase =
  | 'ready'
  | 'lidar_extending'
  | 'lidar_scanning'
  | 'replanning'
  | 'running'
  | 'fallback_running';

interface PiLaunchPanelProps {
  parking: ParkingId;
  onSelectParking: (p: ParkingId) => void;
  lidarEnabled: boolean;
  onToggleLidar: () => void;
  lidarTimeoutMs: number;
  isSerialConnected: boolean;
  isVisionOnline: boolean;
  phase: PiLaunchPhase;
  frameCount: number;
  onLaunchConfirmed: () => void;
  onResetNewRun: () => void;
  onShortTapHint: () => void;
}

const HOLD_DURATION_MS = 500;

const SCAN_STEPS = [
  { id: 'ext', label: '01 伸出舵机' },
  { id: 'scan', label: '02 14圈扫障' },
  { id: 'plan', label: '03 重算RAM下发' },
  { id: 'run', label: '04 归位起跑' },
] as const;

function getScanStepIdx(phase: PiLaunchPhase): number {
  if (phase === 'lidar_extending') return 0;
  if (phase === 'lidar_scanning') return 1;
  if (phase === 'replanning') return 2;
  return 3;
}

/**
 * 树莓派 7 寸触控屏「地图右侧巨型发车控制区」
 * - 赛前待命态：大号双格 P1/P2 选区 + CYQM 雷达扫障开关 + 超级大号【按住 0.5s 发车 START】按钮（防搬车误触）
 * - 扫障过渡态：自动切为高对比「CYQM 14圈扫障进度大卡」+ 随时取消/复位按钮
 * - 发车起跑后由父组件原地切换回 PiTelemetryMiniPanel 实时数据看板（底部常驻【复位/新圈】按钮可随时切回）
 */
export const PiLaunchDock: React.FC<PiLaunchPanelProps> = ({
  parking,
  onSelectParking,
  lidarEnabled,
  onToggleLidar,
  lidarTimeoutMs,
  isSerialConnected,
  isVisionOnline,
  phase,
  frameCount,
  onLaunchConfirmed,
  onResetNewRun,
  onShortTapHint,
}) => {
  const [holdProgress, setHoldProgress] = useState(0);
  const holdStartRef = useRef<number | null>(null);
  const holdRafRef = useRef<number>(0);
  const firedRef = useRef(false);

  const isScanning =
    phase === 'lidar_extending' || phase === 'lidar_scanning' || phase === 'replanning';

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
    if (isScanning) return;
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

  // 扫障过渡态（1~2 秒）：墨黑红边高对比 CYQM 14圈扫障进度大卡
  if (isScanning) {
    const activeIdx = getScanStepIdx(phase);
    return (
      <aside
        className="flex-1 min-w-0 h-full border-l-[3px] p-2.5 flex flex-col justify-between gap-2 overflow-hidden select-none"
        style={{
          backgroundColor: 'var(--color-ink)',
          borderColor: 'var(--border-strong)',
          color: 'var(--color-aged-paper)',
        }}
        data-testid="pi-launch-scanning-panel"
      >
        <div className="flex items-center justify-between gap-1.5 border-b-2 pb-1.5" style={{ borderColor: 'var(--color-poster-red)' }}>
          <span
            className="px-1.5 py-0.5 font-display text-[10px] font-black tracking-wider con-angle-neg3"
            style={{ backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }}
          >
            CYQM
          </span>
          <span className="font-mono-num text-xs font-black" style={{ color: 'var(--color-gold)' }}>
            {parking === 'parking1' ? 'P1' : 'P2'} · 扫障中
          </span>
        </div>

        {/* 巨字圈数进度 */}
        <div className="text-center py-1 font-mono-num">
          <div className="text-[10px] font-sans font-bold opacity-80">
            {phase === 'lidar_extending'
              ? '舵机伸出到位中…'
              : phase === 'lidar_scanning'
                ? '14 圈锁果扫描中'
                : '本地重算 & RAM 快发'}
          </div>
          <div className="text-3xl font-black tracking-tight leading-none mt-1" style={{ color: 'var(--color-gold)' }}>
            {String(frameCount).padStart(2, '0')}
            <span className="text-base opacity-60"> / 14</span>
          </div>
        </div>

        {/* 4 步紧凑进度条 */}
        <div className="space-y-1 font-mono-num">
          {SCAN_STEPS.map((st, idx) => {
            const cur = idx === activeIdx;
            const done = idx < activeIdx;
            return (
              <div
                key={st.id}
                className="px-2 py-0.5 border text-[10px] font-black flex items-center justify-between"
                style={{
                  backgroundColor: cur
                    ? 'var(--color-poster-red)'
                    : done
                      ? 'rgba(212,168,67,0.18)'
                      : 'transparent',
                  borderColor: cur ? 'var(--color-aged-paper)' : 'rgba(242,232,213,0.22)',
                  color: cur ? 'var(--color-aged-paper)' : done ? 'var(--color-gold)' : 'rgba(242,232,213,0.45)',
                }}
              >
                <span>{st.label}</span>
                <span>{done ? '✓' : cur ? '▶' : '·'}</span>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onResetNewRun}
          className="w-full py-2 border-2 text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
          style={{
            backgroundColor: 'var(--color-gold)',
            borderColor: 'var(--color-aged-paper)',
            color: 'var(--color-ink)',
          }}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>取消 / 复位</span>
        </button>
      </aside>
    );
  }

  // 赛前待命态：7 寸电容屏大拇指盲拍级超大触控面板
  return (
    <aside
      className="flex-1 min-w-0 h-full border-l-[3px] p-2 flex flex-col gap-2 overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
      }}
      data-testid="pi-launch-ready-panel"
    >
      {/* 1. 大号 P1 / P2 启停区切换（两颗巨型方钮，每颗 >= 44px 高） */}
      <div className="grid grid-cols-2 gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onSelectParking('parking1')}
          className="py-2.5 px-1 border-[3px] flex flex-col items-center justify-center leading-tight cursor-pointer active:translate-y-[1px]"
          style={{
            backgroundColor: parking === 'parking1' ? 'var(--color-poster-red)' : 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            color: parking === 'parking1' ? 'var(--color-aged-paper)' : 'var(--text-primary)',
            boxShadow: parking === 'parking1' ? '2px 2px 0 var(--border-strong)' : 'none',
          }}
        >
          <span className="font-display text-base font-black tracking-wider">P1</span>
          <span className="text-[10px] font-bold opacity-90">右下启停</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectParking('parking2')}
          className="py-2.5 px-1 border-[3px] flex flex-col items-center justify-center leading-tight cursor-pointer active:translate-y-[1px]"
          style={{
            backgroundColor: parking === 'parking2' ? 'var(--color-poster-red)' : 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            color: parking === 'parking2' ? 'var(--color-aged-paper)' : 'var(--text-primary)',
            boxShadow: parking === 'parking2' ? '2px 2px 0 var(--border-strong)' : 'none',
          }}
        >
          <span className="font-display text-base font-black tracking-wider">P2</span>
          <span className="text-[10px] font-bold opacity-90">左下启停</span>
        </button>
      </div>

      {/* 2. 启停区 CYQM 雷达扫障大开关（全宽 38px+） */}
      <button
        type="button"
        onClick={onToggleLidar}
        className="w-full py-2 px-2 border-[3px] flex items-center justify-between gap-1.5 cursor-pointer shrink-0 active:translate-y-[1px]"
        style={{
          backgroundColor: lidarEnabled ? 'var(--color-gold)' : 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          color: lidarEnabled ? 'var(--color-ink)' : 'var(--text-muted)',
          boxShadow: '2px 2px 0 var(--border-strong)',
        }}
        title={`启停区 CYQM 雷达扫障开关（超时 ${(lidarTimeoutMs / 1000).toFixed(1)}s 自动兜底默认路线）`}
      >
        <span className="inline-flex items-center gap-1.5 text-xs font-black truncate">
          <Radar className="w-4 h-4 shrink-0" />
          <span>启停扫雷达</span>
        </span>
        <span
          className="px-1.5 py-0.5 text-[10px] font-display font-black shrink-0"
          style={{
            backgroundColor: lidarEnabled ? 'var(--color-ink)' : 'var(--bg-surface)',
            color: lidarEnabled ? 'var(--color-gold)' : 'var(--text-muted)',
          }}
        >
          {lidarEnabled ? 'ON · 14圈' : 'OFF · 直发'}
        </span>
      </button>

      {/* 3. 超级巨型防误触发车按钮（占满剩余黄金高度，7 寸屏大拇指盲拍！） */}
      <button
        type="button"
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={handleHoldStart}
        onPointerUp={() => cancelHold(true)}
        onPointerLeave={() => cancelHold(false)}
        onPointerCancel={() => cancelHold(false)}
        className="relative flex-1 min-h-[76px] w-full overflow-hidden border-[3px] flex flex-col items-center justify-center gap-1 cursor-pointer select-none"
        style={{
          backgroundColor: 'var(--color-poster-red)',
          borderColor: 'var(--border-strong)',
          color: 'var(--color-aged-paper)',
          boxShadow: '4px 4px 0 var(--border-strong)',
          touchAction: 'none',
        }}
        title="防搬车误触：按住 0.5 秒蓄满进度条即刻触发发车"
      >
        {holdProgress > 0 && (
          <span
            className="pointer-events-none absolute inset-y-0 left-0"
            style={{
              width: `${Math.round(holdProgress * 100)}%`,
              backgroundColor: 'rgba(212, 168, 67, 0.62)',
            }}
          />
        )}
        <div className="relative z-10 flex items-center gap-2">
          <Play className="w-5 h-5 fill-current shrink-0" />
          <span className="font-display text-lg font-black tracking-wider">
            {holdProgress > 0 ? `${Math.round(holdProgress * 100)}%` : 'START 发车'}
          </span>
        </div>
        <span
          className="relative z-10 px-2 py-0.5 text-[10px] font-black tracking-wide"
          style={{
            backgroundColor: 'rgba(26, 26, 26, 0.82)',
            color: 'var(--color-gold)',
          }}
        >
          {holdProgress > 0 ? '保持按住即将起跑…' : '按住 0.5s 启动 · 防误触'}
        </span>
      </button>

      {/* 4. 底部极简链路状态条 */}
      <div className="grid grid-cols-2 gap-1.5 shrink-0 font-mono-num text-[10px] font-black">
        <div
          className="px-1.5 py-1 border-2 text-center truncate"
          style={{
            backgroundColor: isSerialConnected ? 'var(--color-ink)' : 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            color: isSerialConnected ? 'var(--color-gold)' : 'var(--color-poster-red)',
          }}
        >
          ● {isSerialConnected ? 'H7 在线' : 'H7 离线'}
        </div>
        <div
          className="px-1.5 py-1 border-2 text-center truncate"
          style={{
            backgroundColor: isVisionOnline ? 'var(--color-ink)' : 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            color: isVisionOnline ? 'var(--color-aged-paper)' : 'var(--text-muted)',
          }}
        >
          ● {isVisionOnline ? '视觉在线' : '视觉待命'}
        </div>
      </div>
    </aside>
  );
};
