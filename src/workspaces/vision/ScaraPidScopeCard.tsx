import React, { useEffect, useMemo, useState } from 'react';
import { Activity, Trash2 } from 'lucide-react';
import { useScaraState } from '../../core/telemetryStore';

interface WaveSample {
  errL: number;
  errR: number;
  tauL: number;
  tauR: number;
}

const MAX_WAVE_SAMPLES = 75; // 5Hz * 15s
const TICKS = [1, 0.5, 0, -0.5, -1] as const;

/**
 * 双轴 PID 实时示波器卡片（右下 5/12 象限常驻，紧邻右侧 MIT Kp/Kd/Ki 调参框）
 * - 顶栏纯控制单行，实时读数与峰值独立放于底条，150% 缩放零叠字
 * - Y 轴刻度由 HTML 绝对定位渲染（font-mono-num），SVG 仅画网格与非缩放描边波形，彻底消除文字拉伸
 */
export const ScaraPidScopeCard: React.FC = () => {
  const scara = useScaraState();
  const [waveMode, setWaveMode] = useState<'err' | 'tau'>('err');
  const [samples, setSamples] = useState<WaveSample[]>([]);

  useEffect(() => {
    if (!scara) return;
    setSamples((prev) => {
      const next = [
        ...prev,
        { errL: scara.errL, errR: scara.errR, tauL: scara.tauL, tauR: scara.tauR },
      ];
      return next.length > MAX_WAVE_SAMPLES ? next.slice(next.length - MAX_WAVE_SAMPLES) : next;
    });
  }, [scara]);

  const stats = useMemo(() => {
    let maxErr = 0;
    let maxTau = 0;
    for (const s of samples) {
      maxErr = Math.max(maxErr, Math.abs(s.errL), Math.abs(s.errR));
      maxTau = Math.max(maxTau, Math.abs(s.tauL), Math.abs(s.tauR));
    }
    return { maxErr, maxTau };
  }, [samples]);

  const W = 400;
  const H = 100;
  const rawMax = waveMode === 'err' ? stats.maxErr : stats.maxTau;
  const yLimit = Math.max(waveMode === 'err' ? 1.0 : 0.25, rawMax * 1.15);

  const buildPoints = (sel: (s: WaveSample) => number) =>
    samples
      .map((s, idx) => {
        const x = samples.length > 1 ? (idx / (MAX_WAVE_SAMPLES - 1)) * W : W;
        const val = Math.max(-yLimit, Math.min(yLimit, sel(s)));
        const y = 50 - (val / yLimit) * 42;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const curL = scara ? (waveMode === 'err' ? scara.errL : scara.tauL) : null;
  const curR = scara ? (waveMode === 'err' ? scara.errR : scara.tauR) : null;
  const unit = waveMode === 'err' ? '°' : 'Nm';

  return (
    <div
      className="h-full min-h-0 border-[3px] p-1.5 flex flex-col gap-1 overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-strong)',
        boxShadow: '3px 3px 0 var(--border-strong)',
      }}
    >
      {/* 顶栏：纯标题 + 切换 + 清空（零叠字） */}
      <div className="flex items-center justify-between gap-2 shrink-0 text-[10px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Activity className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-text)' }} />
          <span className="font-black truncate whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
            双轴示波器 (15s)
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="wb-segmented !shadow-none !border">
            <button
              type="button"
              onClick={() => setWaveMode('err')}
              className={`wb-seg-btn !py-0 !px-2 text-[9px] whitespace-nowrap ${waveMode === 'err' ? 'active' : ''}`}
            >
              误差°
            </button>
            <button
              type="button"
              onClick={() => setWaveMode('tau')}
              className={`wb-seg-btn !py-0 !px-2 text-[9px] whitespace-nowrap ${waveMode === 'tau' ? 'active' : ''}`}
            >
              力矩Nm
            </button>
          </div>
          <button
            type="button"
            onClick={() => setSamples([])}
            className="wb-btn !p-1 shrink-0"
            title="清空示波器波形"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* 波形画布：左侧 HTML 锐利刻度 + 右侧非缩放描边 SVG 曲线 */}
      <div
        className="flex-1 min-h-0 border-2 overflow-hidden relative bg-[#141414]"
        style={{ borderColor: 'var(--border-strong)' }}
      >
        {/* 左侧 HTML Y 轴刻度（绝对定位，零 SVG 拉伸） */}
        <div className="pointer-events-none absolute top-0 bottom-0 left-0 w-[34px] z-10 border-r" style={{ borderColor: 'rgba(242,232,213,0.12)' }}>
          {TICKS.map((frac) => {
            const topPct = 50 - frac * 42;
            return (
              <span
                key={frac}
                className="absolute right-1 -translate-y-1/2 font-mono-num tabular-nums text-[8.5px] leading-none"
                style={{ top: `${topPct}%`, color: frac === 0 ? '#f2e8d5' : 'rgba(242,232,213,0.62)' }}
              >
                {(frac * yLimit).toFixed(2)}
              </span>
            );
          })}
        </div>

        {/* 右侧纯几何 SVG 网格与双通道曲线 */}
        <div className="absolute top-0 bottom-0 left-[34px] right-1">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-full block">
            {TICKS.map((frac) => {
              const y = 50 - frac * 42;
              const isZero = frac === 0;
              return (
                <line
                  key={frac}
                  x1={0}
                  y1={y}
                  x2={W}
                  y2={y}
                  stroke={isZero ? 'rgba(242,232,213,0.32)' : 'rgba(242,232,213,0.09)'}
                  strokeDasharray={isZero ? '4 3' : '2 3'}
                  strokeWidth={isZero ? 1.2 : 1}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {[0.25, 0.5, 0.75, 1].map((f) => (
              <line
                key={f}
                x1={f * W}
                y1={8}
                x2={f * W}
                y2={H - 8}
                stroke="rgba(242,232,213,0.06)"
                vectorEffect="non-scaling-stroke"
              />
            ))}

            {samples.length >= 2 && (
              <>
                <polyline
                  fill="none"
                  stroke="#22a06b"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                  points={buildPoints((s) => (waveMode === 'err' ? s.errL : s.tauL))}
                />
                <polyline
                  fill="none"
                  stroke="#d4a843"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                  points={buildPoints((s) => (waveMode === 'err' ? s.errR : s.tauR))}
                />
              </>
            )}
          </svg>

          {samples.length < 2 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-2">
              <span
                className="px-2 py-0.5 border text-[9.5px] font-sans font-bold text-center whitespace-nowrap"
                style={{
                  backgroundColor: '#141414',
                  borderColor: 'rgba(212,168,67,0.55)',
                  color: '#d4a843',
                }}
              >
                {scara ? '正在采样首帧波形…' : '等待 H7 5Hz 上报 · 可点右侧启动虚拟车'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 底部数据栏：实时读数 + 峰值统计（固定单行，零碰撞） */}
      <div
        className="h-[20px] px-1 flex items-center justify-between gap-2 shrink-0 font-mono-num tabular-nums text-[9.5px] overflow-hidden"
        style={{ color: 'var(--text-secondary)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0 whitespace-nowrap">
          <span className="font-bold" style={{ color: '#166534' }}>
            ━ M1 {curL !== null ? `${curL >= 0 ? '+' : ''}${curL.toFixed(2)}${unit}` : '--'}
          </span>
          <span className="font-bold" style={{ color: '#92400e' }}>
            ━ M2 {curR !== null ? `${curR >= 0 ? '+' : ''}${curR.toFixed(2)}${unit}` : '--'}
          </span>
        </div>
        <span className="shrink-0 whitespace-nowrap text-[9px]" style={{ color: 'var(--text-primary)' }}>
          峰值 <strong>{stats.maxErr.toFixed(2)}°</strong> / <strong>{stats.maxTau.toFixed(2)}Nm</strong>
        </span>
      </div>
    </div>
  );
};

export default ScaraPidScopeCard;
