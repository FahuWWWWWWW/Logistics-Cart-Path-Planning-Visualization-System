import React, { useMemo, useState } from 'react';
import { Activity, Pause, Play, Trash2 } from 'lucide-react';
import { telemetryStore, useDiagHistory } from '../../core/telemetryStore';
import { DiagSamplePoint } from '../../core/hardwareDiagnostics';

type ChartMode = 'current' | 'rpm' | 'power_temp';

interface ChannelDef {
  key: string;
  label: string;
  color: string;
  unit: string;
  extract: (s: DiagSamplePoint) => number;
}

const WHEEL_CURR_CHANNELS: ChannelDef[] = [
  { key: 'fl', label: 'FL 左前', color: '#cc0000', unit: 'mA', extract: (s) => s.wheelCurrMa[0] },
  { key: 'fr', label: 'FR 右前', color: '#1a1a1a', unit: 'mA', extract: (s) => s.wheelCurrMa[1] },
  { key: 'rl', label: 'RL 左后', color: '#d4a843', unit: 'mA', extract: (s) => s.wheelCurrMa[2] },
  { key: 'rr', label: 'RR 右后', color: '#8b4513', unit: 'mA', extract: (s) => s.wheelCurrMa[3] },
];

const WHEEL_RPM_CHANNELS: ChannelDef[] = [
  { key: 'fl', label: 'FL 左前', color: '#cc0000', unit: 'RPM', extract: (s) => s.wheelRpm[0] },
  { key: 'fr', label: 'FR 右前', color: '#1a1a1a', unit: 'RPM', extract: (s) => s.wheelRpm[1] },
  { key: 'rl', label: 'RL 左后', color: '#d4a843', unit: 'RPM', extract: (s) => s.wheelRpm[2] },
  { key: 'rr', label: 'RR 右后', color: '#8b4513', unit: 'RPM', extract: (s) => s.wheelRpm[3] },
];

const POWER_TEMP_CHANNELS: ChannelDef[] = [
  { key: 'batt', label: '总线电压', color: '#cc0000', unit: 'V', extract: (s) => s.battV },
  { key: 'imu', label: 'IMU 温度', color: '#1a1a1a', unit: '°C', extract: (s) => s.imuTempC },
  { key: 'arm', label: '机械臂温度', color: '#d4a843', unit: '°C', extract: (s) => s.armTempC },
];

const SVG_W = 560;
const SVG_H = 190;
const PAD_L = 42;
const PAD_R = 12;
const PAD_T = 14;
const PAD_B = 22;

/**
 * 0 外部依赖纯 SVG 多通道硬件诊断示波器
 * 支持四轮电流 (mA)、四轮转速 (RPM)、电压/温度三套实时多通道波形与警戒线标注
 */
export const HardwareWaveformCard: React.FC = () => {
  const liveHistory = useDiagHistory();
  const [mode, setMode] = useState<ChartMode>('current');
  const [frozenSamples, setFrozenSamples] = useState<DiagSamplePoint[] | null>(null);

  const samples = frozenSamples ?? liveHistory;
  const isFrozen = frozenSamples !== null;

  const { channels, yMin, yMax, warnLine, warnLabel } = useMemo(() => {
    if (mode === 'current') {
      const peak = samples.reduce(
        (m, s) => Math.max(m, ...s.wheelCurrMa.map((v) => Math.abs(v))),
        1000
      );
      return {
        channels: WHEEL_CURR_CHANNELS,
        yMin: 0,
        yMax: Math.max(1200, Math.ceil(peak / 500) * 500),
        warnLine: 2800,
        warnLabel: '堵转红线 2800mA',
      };
    }
    if (mode === 'rpm') {
      const peak = samples.reduce(
        (m, s) => Math.max(m, ...s.wheelRpm.map((v) => Math.abs(v))),
        150
      );
      const bound = Math.max(160, Math.ceil(peak / 50) * 50);
      return {
        channels: WHEEL_RPM_CHANNELS,
        yMin: -bound,
        yMax: bound,
        warnLine: 0,
        warnLabel: '0 RPM',
      };
    }
    return {
      channels: POWER_TEMP_CHANNELS,
      yMin: 15,
      yMax: 85,
      warnLine: 75,
      warnLabel: '过温红线 75°C',
    };
  }, [mode, samples]);

  const plotW = SVG_W - PAD_L - PAD_R;
  const plotH = SVG_H - PAD_T - PAD_B;

  const toX = (idx: number, total: number) => {
    if (total <= 1) return PAD_L;
    return PAD_L + (idx / (total - 1)) * plotW;
  };

  const toY = (val: number) => {
    const clamped = Math.max(yMin, Math.min(yMax, val));
    return PAD_T + plotH - ((clamped - yMin) / (yMax - yMin || 1)) * plotH;
  };

  const latest = samples[samples.length - 1] ?? null;

  return (
    <div className="wb-card p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="ef-tag">SCOPE</span>
          <Activity className="w-3.5 h-3.5" style={{ color: 'var(--cyan)' }} />
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            多通道硬件实时波形 ({samples.length} 点)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="wb-segmented">
            <button
              onClick={() => setMode('current')}
              className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${mode === 'current' ? 'active' : ''}`}
            >
              四轮电流 mA
            </button>
            <button
              onClick={() => setMode('rpm')}
              className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${mode === 'rpm' ? 'active' : ''}`}
            >
              四轮转速 RPM
            </button>
            <button
              onClick={() => setMode('power_temp')}
              className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${mode === 'power_temp' ? 'active' : ''}`}
            >
              电压 &amp; 温度
            </button>
          </div>

          <button
            type="button"
            onClick={() => setFrozenSamples(isFrozen ? null : [...liveHistory])}
            className={`wb-btn !py-1 !px-2 text-[10px] ${isFrozen ? 'wb-btn-active' : ''}`}
            title={isFrozen ? '恢复实时滚动波形' : '冻结当前波形快照以便分析'}
          >
            {isFrozen ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            <span>{isFrozen ? '继续' : '冻结'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setFrozenSamples(null);
              telemetryStore.clearDiagHistory();
            }}
            className="wb-btn !py-1 !px-2 text-[10px]"
            title="清空示波器历史缓冲"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* 四轮实时相电流 (ZDT 0x27 S_CPHA) 关键汇总条：总电流 / 单轮峰值 / 四轮均衡差 */}
      {mode === 'current' && latest && (() => {
        const absVals = latest.wheelCurrMa.map((v) => Math.abs(v));
        const sumMa = absVals.reduce((a, b) => a + b, 0);
        const maxMa = Math.max(...absVals);
        const minMa = Math.min(...absVals);
        const diffMa = maxMa - minMa;
        const peakColor =
          maxMa >= 2800 ? 'var(--danger)' : maxMa >= 1800 ? 'var(--warning)' : 'var(--success)';
        const diffColor = diffMa >= 800 ? 'var(--warning)' : 'var(--text-secondary)';
        return (
          <div
            className="px-2.5 py-1.5 rounded-[4px] border flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono-num"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <span style={{ color: 'var(--text-muted)' }}>
              ZDT 0x27 相电流 · Σ{' '}
              <strong style={{ color: 'var(--text-primary)' }}>{(sumMa / 1000).toFixed(2)} A</strong>
            </span>
            <div className="inline-flex items-center gap-3">
              <span style={{ color: 'var(--text-muted)' }}>
                PEAK <strong style={{ color: peakColor }}>{maxMa.toFixed(0)} mA</strong>
              </span>
              <span style={{ color: 'var(--text-muted)' }}>
                Δ均衡 <strong style={{ color: diffColor }}>{diffMa.toFixed(0)} mA</strong>
              </span>
            </div>
          </div>
        );
      })()}

      {/* 纯 SVG 多通道波形画布（构成主义旧纸版画示波器） */}
      <div
        className="border-[3px] overflow-hidden"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
      >
        <svg viewBox={`0 0 ${SVG_W} ${SVG_H}`} className="w-full h-[200px] block">
          {/* 4 条水平参考网格线 */}
          {[0, 0.33, 0.66, 1].map((r) => {
            const val = yMin + (yMax - yMin) * r;
            const y = toY(val);
            return (
              <g key={r}>
                <line
                  x1={PAD_L}
                  y1={y}
                  x2={SVG_W - PAD_R}
                  y2={y}
                  stroke="var(--border-strong)"
                  strokeOpacity={0.22}
                  strokeWidth={1.2}
                />
                <text
                  x={PAD_L - 6}
                  y={y + 3}
                  textAnchor="end"
                  fill="var(--text-primary)"
                  fontSize={9}
                  fontWeight={800}
                  fontFamily="monospace"
                >
                  {val.toFixed(0)}
                </text>
              </g>
            );
          })}

          {/* 警戒线 / 零线 */}
          {warnLine >= yMin && warnLine <= yMax && (
            <g>
              <line
                x1={PAD_L}
                y1={toY(warnLine)}
                x2={SVG_W - PAD_R}
                y2={toY(warnLine)}
                stroke={mode === 'rpm' ? 'var(--text-primary)' : '#cc0000'}
                strokeDasharray="6 3"
                strokeWidth={2}
              />
              <text
                x={SVG_W - PAD_R - 4}
                y={toY(warnLine) - 4}
                textAnchor="end"
                fill={mode === 'rpm' ? 'var(--text-primary)' : '#cc0000'}
                fontSize={9.5}
                fontWeight={900}
                fontFamily="monospace"
              >
                {warnLabel}
              </text>
            </g>
          )}

          {/* 各通道实时折线 */}
          {samples.length >= 2 ? (
            channels.map((ch) => {
              const pts = samples
                .map((s, i) => `${toX(i, samples.length).toFixed(1)},${toY(ch.extract(s)).toFixed(1)}`)
                .join(' ');
              return (
                <polyline
                  key={ch.key}
                  fill="none"
                  stroke={ch.color}
                  strokeWidth={1.8}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={pts}
                />
              );
            })
          ) : (
            <text
              x={SVG_W / 2}
              y={SVG_H / 2}
              textAnchor="middle"
              fill="rgba(148,163,184,0.6)"
              fontSize={11}
              fontFamily="sans-serif"
            >
              开启上方「2Hz 自动采样」或点「拉取诊断」开始记录实时波形…
            </text>
          )}
        </svg>
      </div>

      {/* 底部通道图例与实时读数（电流模式自动按 1800mA 预警 / 2800mA 堵转红警高亮） */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono-num">
        {channels.map((ch) => {
          const val = latest ? ch.extract(latest) : null;
          const absVal = val !== null ? Math.abs(val) : 0;
          const isCurrFail = mode === 'current' && absVal >= 2800;
          const isCurrWarn = mode === 'current' && !isCurrFail && absVal >= 1800;
          return (
            <div
              key={ch.key}
              className="px-2.5 py-1.5 rounded-[4px] border flex items-center justify-between gap-1"
              style={{
                backgroundColor: isCurrFail
                  ? 'var(--danger-soft)'
                  : isCurrWarn
                    ? 'var(--warning-soft)'
                    : 'var(--bg-surface)',
                borderColor: isCurrFail
                  ? 'var(--danger)'
                  : isCurrWarn
                    ? 'var(--warning)'
                    : 'var(--border-subtle)',
              }}
            >
              <span className="inline-flex items-center gap-1.5 text-[10px] font-sans" style={{ color: 'var(--text-secondary)' }}>
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: ch.color }} />
                {ch.label}
              </span>
              <strong
                className="text-[11px]"
                style={{
                  color: isCurrFail
                    ? 'var(--danger)'
                    : isCurrWarn
                      ? 'var(--warning)'
                      : 'var(--text-primary)',
                }}
              >
                {val !== null ? `${mode === 'power_temp' ? val.toFixed(1) : val.toFixed(0)} ${ch.unit}` : '--'}
              </strong>
            </div>
          );
        })}
      </div>
    </div>
  );
};
