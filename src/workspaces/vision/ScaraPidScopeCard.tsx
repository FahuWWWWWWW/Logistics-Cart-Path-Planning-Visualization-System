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

/**
 * 宽屏双轴 PID 实时示波器卡片（左下象限常驻）
 * 订阅 H7 5Hz SCARA_STATE，展示最近 15s M1(L) / M2(R) 跟踪误差或输出力矩曲线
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

  const W = 560;
  const H = 132;
  const rawMax = waveMode === 'err' ? stats.maxErr : stats.maxTau;
  const yLimit = Math.max(waveMode === 'err' ? 1.0 : 0.25, rawMax * 1.15);

  const buildPoints = (sel: (s: WaveSample) => number) =>
    samples
      .map((s, idx) => {
        const x = samples.length > 1 ? 36 + (idx / (MAX_WAVE_SAMPLES - 1)) * (W - 44) : W - 8;
        const val = Math.max(-yLimit, Math.min(yLimit, sel(s)));
        const y = H * 0.5 - (val / yLimit) * (H * 0.42);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const curL = scara ? (waveMode === 'err' ? scara.errL : scara.tauL) : null;
  const curR = scara ? (waveMode === 'err' ? scara.errR : scara.tauR) : null;
  const unit = waveMode === 'err' ? '°' : 'Nm';

  return (
    <div
      className="h-full min-h-0 border-[3px] p-1.5 flex flex-col gap-1.5 overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-strong)',
        boxShadow: '3px 3px 0 var(--border-strong)',
      }}
    >
      {/* 顶栏 */}
      <div className="flex items-center justify-between gap-2 shrink-0 text-[10px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Activity className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--cyan)' }} />
          <span className="font-black truncate" style={{ color: 'var(--text-primary)' }}>
            双轴实时示波器 (15s · 5Hz)
          </span>
          <span className="hidden xl:inline-flex items-center gap-2 font-mono-num tabular-nums text-[9.5px] ml-1">
            <span style={{ color: '#166534' }}>
              ● M1 {curL !== null ? `${curL >= 0 ? '+' : ''}${curL.toFixed(2)}${unit}` : '--'}
            </span>
            <span style={{ color: '#92400e' }}>
              ● M2 {curR !== null ? `${curR >= 0 ? '+' : ''}${curR.toFixed(2)}${unit}` : '--'}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 font-mono-num tabular-nums">
          <span className="text-[9.5px] hidden sm:inline" style={{ color: 'var(--text-secondary)' }}>
            Max|err| <strong>{stats.maxErr.toFixed(2)}°</strong> · Max|τ| <strong>{stats.maxTau.toFixed(2)}Nm</strong>
          </span>
          <div className="wb-segmented !shadow-none !border">
            <button
              type="button"
              onClick={() => setWaveMode('err')}
              className={`wb-seg-btn !py-0 !px-2 text-[9px] ${waveMode === 'err' ? 'active' : ''}`}
            >
              误差°
            </button>
            <button
              type="button"
              onClick={() => setWaveMode('tau')}
              className={`wb-seg-btn !py-0 !px-2 text-[9px] ${waveMode === 'tau' ? 'active' : ''}`}
            >
              力矩Nm
            </button>
          </div>
          <button
            type="button"
            onClick={() => setSamples([])}
            className="wb-btn !p-1"
            title="清空示波器波形"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* 宽屏 SVG 波形画布 */}
      <div
        className="flex-1 min-h-0 border-2 overflow-hidden relative bg-[#141414]"
        style={{ borderColor: 'var(--border-strong)' }}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-full block">
          {/* 水平刻度线：+100%, +50%, 0, -50%, -100% */}
          {[1, 0.5, 0, -0.5, -1].map((frac) => {
            const y = H * 0.5 - frac * (H * 0.42);
            const isZero = frac === 0;
            return (
              <g key={frac}>
                <line
                  x1={36}
                  y1={y}
                  x2={W - 8}
                  y2={y}
                  stroke={isZero ? 'rgba(242,232,213,0.3)' : 'rgba(242,232,213,0.09)'}
                  strokeDasharray={isZero ? '4 3' : '2 3'}
                  strokeWidth={isZero ? 1.2 : 1}
                />
                <text x={32} y={y + 3} textAnchor="end" fill="rgba(242,232,213,0.62)" fontSize={8.5} fontFamily="monospace">
                  {(frac * yLimit).toFixed(2)}
                </text>
              </g>
            );
          })}

          {/* 垂直时间参考格 */}
          {[0.25, 0.5, 0.75, 1].map((f) => {
            const x = 36 + f * (W - 44);
            return (
              <line key={f} x1={x} y1={8} x2={x} y2={H - 8} stroke="rgba(242,232,213,0.06)" />
            );
          })}

          {/* 双通道波形 */}
          {samples.length >= 2 && (
            <>
              <polyline
                fill="none"
                stroke="#4ade80"
                strokeWidth={2}
                strokeLinejoin="round"
                points={buildPoints((s) => (waveMode === 'err' ? s.errL : s.tauL))}
              />
              <polyline
                fill="none"
                stroke="#ffd166"
                strokeWidth={2}
                strokeLinejoin="round"
                points={buildPoints((s) => (waveMode === 'err' ? s.errR : s.tauR))}
              />
            </>
          )}
        </svg>

        {samples.length < 2 && (
          <div
            className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] font-mono-num"
            style={{ color: 'rgba(212,168,67,0.78)' }}
          >
            {scara ? '正在采样首帧波形…' : '等待 H7 5Hz SCARA_STATE 上报（离线可点右侧启动虚拟车）'}
          </div>
        )}

        {/* 右下角图例 */}
        <div
          className="pointer-events-none absolute bottom-1 right-2 flex items-center gap-3 text-[9px] font-mono-num font-bold"
          style={{ backgroundColor: 'rgba(20,20,20,0.8)', padding: '1px 5px' }}
        >
          <span style={{ color: '#4ade80' }}>━ M1 左轴</span>
          <span style={{ color: '#ffd166' }}>━ M2 右轴</span>
        </div>
      </div>
    </div>
  );
};

export default ScaraPidScopeCard;
