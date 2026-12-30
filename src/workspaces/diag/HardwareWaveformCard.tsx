import React, { useMemo, useState } from 'react';
import { Activity, Pause, Play, Trash2 } from 'lucide-react';
import { telemetryStore, useDiagHistory } from '../../core/telemetryStore';
import { DiagSamplePoint } from '../../core/hardwareDiagnostics';

type ChartMode = 'current' | 'rpm' | 'power_temp';

interface ChannelDef {
  key: string;
  short: string;
  label: string;
  color: string;
  unit: string;
  extract: (s: DiagSamplePoint) => number;
}

// 墨黑示波屏高对比 4 通道配色：宣传红 / 旧纸白 / 工业金 / 亮橙
const WHEEL_CURR_CHANNELS: ChannelDef[] = [
  { key: 'fl', short: 'FL', label: 'FL 左前', color: '#ef4444', unit: 'mA', extract: (s) => s.wheelCurrMa[0] },
  { key: 'fr', short: 'FR', label: 'FR 右前', color: '#f2e8d5', unit: 'mA', extract: (s) => s.wheelCurrMa[1] },
  { key: 'rl', short: 'RL', label: 'RL 左后', color: '#d4a843', unit: 'mA', extract: (s) => s.wheelCurrMa[2] },
  { key: 'rr', short: 'RR', label: 'RR 右后', color: '#fb923c', unit: 'mA', extract: (s) => s.wheelCurrMa[3] },
];

const WHEEL_RPM_CHANNELS: ChannelDef[] = [
  { key: 'fl', short: 'FL', label: 'FL 左前', color: '#ef4444', unit: 'RPM', extract: (s) => s.wheelRpm[0] },
  { key: 'fr', short: 'FR', label: 'FR 右前', color: '#f2e8d5', unit: 'RPM', extract: (s) => s.wheelRpm[1] },
  { key: 'rl', short: 'RL', label: 'RL 左后', color: '#d4a843', unit: 'RPM', extract: (s) => s.wheelRpm[2] },
  { key: 'rr', short: 'RR', label: 'RR 右后', color: '#fb923c', unit: 'RPM', extract: (s) => s.wheelRpm[3] },
];

const POWER_TEMP_CHANNELS: ChannelDef[] = [
  { key: 'batt', short: 'BUS', label: '总线电压', color: '#ef4444', unit: 'V', extract: (s) => s.battV },
  { key: 'imu', short: 'IMU', label: 'IMU 温度', color: '#f2e8d5', unit: '°C', extract: (s) => s.imuTempC },
  { key: 'arm', short: 'ARM', label: '机械臂温度', color: '#d4a843', unit: '°C', extract: (s) => s.armTempC },
];

const SVG_W = 640;
const SVG_H = 210;
const PAD_L = 46;
const PAD_R = 14;
const PAD_T = 16;
const PAD_B = 20;

/**
 * 0 外部依赖纯 SVG 墨黑高对比多通道硬件示波器
 * 支持四轮电流 (ZDT 0x27 mA)、四轮转速 (RPM)、电压/温度三套实时多通道波形与警戒线标注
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
        yMax: Math.max(3000, Math.ceil(peak / 500) * 500),
        warnLine: 2800,
        warnLabel: 'STALL 2800mA',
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
      warnLabel: 'OVERHEAT 75°C',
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

  const currSummary = useMemo(() => {
    if (mode !== 'current' || !latest) return null;
    const absVals = latest.wheelCurrMa.map((v) => Math.abs(v));
    const sumMa = absVals.reduce((a, b) => a + b, 0);
    const maxMa = Math.max(...absVals);
    const minMa = Math.min(...absVals);
    return { sumA: sumMa / 1000, maxMa, diffMa: maxMa - minMa };
  }, [mode, latest]);

  return (
    <div
      className="h-full border-[3px] flex flex-col text-xs overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: '4px 4px 0 var(--border-strong)',
      }}
    >
      {/* 墨黑红边示波器报头（锁死单行 h-[38px] + 定宽点数/摘要槽，彻底避免折行顶跳 SVG 示波屏） */}
      <div
        className="h-[38px] px-3 py-1 flex items-center justify-between gap-2 flex-nowrap overflow-hidden border-b-[3px] shrink-0"
        style={{
          backgroundColor: 'var(--color-ink)',
          borderBottomColor: 'var(--color-poster-red)',
          color: 'var(--color-aged-paper)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden flex-nowrap">
          <span
            className="px-1.5 py-0.5 font-display text-[10px] font-black tracking-wider con-angle-neg3 shrink-0"
            style={{ backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }}
          >
            SCOPE
          </span>
          <Activity className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--color-gold)' }} />
          <span className="font-display font-black text-xs tracking-wide truncate min-w-0">
            多通道实时硬件示波器
          </span>
          <span className="font-mono-num tabular-nums text-[10px] font-black inline-block w-[58px] text-left whitespace-nowrap shrink-0 opacity-85">
            {samples.length} PTS
          </span>
          {currSummary && (
            <span
              className="hidden xl:inline-flex w-[144px] justify-center whitespace-nowrap shrink-0 font-mono-num tabular-nums text-[10px] px-1.5 py-0.5 border border-[#d4a843]/50"
              style={{ color: 'var(--color-gold)' }}
            >
              Σ {currSummary.sumA.toFixed(2)}A · Δ {currSummary.diffMa.toFixed(0)}mA
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-nowrap shrink-0">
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
            className={`wb-btn !py-0.5 !px-2 text-[10px] ${isFrozen ? 'wb-btn-active' : ''}`}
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
            className="wb-btn !py-0.5 !px-1.5 text-[10px]"
            title="清空示波器历史缓冲"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* 墨黑底高对比纯 SVG 示波屏（自动弹性撑满剩余高度） */}
      <div className="p-2.5 flex-1 min-h-0 flex flex-col gap-2">
        <div
          className="relative flex-1 min-h-[168px] border-[3px] overflow-hidden"
          style={{
            backgroundColor: '#141414',
            borderColor: 'var(--border-strong)',
          }}
        >
          <svg
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            preserveAspectRatio="none"
            className="w-full h-full block"
          >
            {/* 垂直时间刻度暗线 */}
            {[0.25, 0.5, 0.75].map((rx) => {
              const x = PAD_L + plotW * rx;
              return (
                <line
                  key={`vx-${rx}`}
                  x1={x}
                  y1={PAD_T}
                  x2={x}
                  y2={SVG_H - PAD_B}
                  stroke="rgba(242,232,213,0.09)"
                  strokeWidth={1}
                  strokeDasharray="3 4"
                />
              );
            })}

            {/* 4 条工整水平参考网格线 */}
            {[0, 1 / 3, 2 / 3, 1].map((r) => {
              const val = yMin + (yMax - yMin) * r;
              const y = toY(val);
              return (
                <g key={r}>
                  <line
                    x1={PAD_L}
                    y1={y}
                    x2={SVG_W - PAD_R}
                    y2={y}
                    stroke="rgba(242,232,213,0.16)"
                    strokeWidth={1}
                  />
                  <text
                    x={PAD_L - 6}
                    y={y + 3}
                    textAnchor="end"
                    fill="#f2e8d5"
                    fillOpacity={0.78}
                    fontSize={9.5}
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
                  stroke={mode === 'rpm' ? 'rgba(242,232,213,0.55)' : '#ef4444'}
                  strokeDasharray="6 3"
                  strokeWidth={1.8}
                />
                <text
                  x={SVG_W - PAD_R - 4}
                  y={toY(warnLine) - 4}
                  textAnchor="end"
                  fill={mode === 'rpm' ? '#f2e8d5' : '#ef4444'}
                  fontSize={9.5}
                  fontWeight={900}
                  fontFamily="monospace"
                >
                  {warnLabel}
                </text>
              </g>
            )}

            {/* 各通道高对比实时折线 */}
            {samples.length >= 2 &&
              channels.map((ch) => {
                const pts = samples
                  .map(
                    (s, i) =>
                      `${toX(i, samples.length).toFixed(1)},${toY(ch.extract(s)).toFixed(1)}`
                  )
                  .join(' ');
                return (
                  <polyline
                    key={ch.key}
                    fill="none"
                    stroke={ch.color}
                    strokeWidth={2.2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={pts}
                  />
                );
              })}
          </svg>

          {samples.length < 2 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-4">
              <div
                className="px-3.5 py-2 border-2 text-center"
                style={{
                  backgroundColor: '#1a1a1a',
                  borderColor: 'var(--color-gold)',
                  boxShadow: '3px 3px 0 var(--color-poster-red)',
                }}
              >
                <div className="font-display text-[10px] font-black tracking-wider" style={{ color: 'var(--color-poster-red)' }}>
                  OSCILLOSCOPE STANDBY
                </div>
                <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--color-aged-paper)' }}>
                  点击右上「启动离线虚拟车联调」或连接 H7 开启 2Hz 实时波形采样
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 底部等宽通道实时读数铭牌舱 */}
        <div
          className={`grid gap-2 shrink-0 font-mono-num ${
            channels.length === 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'
          }`}
        >
          {channels.map((ch) => {
            const val = latest ? ch.extract(latest) : null;
            const absVal = val !== null ? Math.abs(val) : 0;
            const isCurrFail = mode === 'current' && absVal >= 2800;
            const isCurrWarn = mode === 'current' && !isCurrFail && absVal >= 1800;
            return (
              <div
                key={ch.key}
                className="px-2.5 py-1.5 border-[2.5px] flex items-center justify-between gap-1.5"
                style={{
                  backgroundColor: isCurrFail
                    ? 'var(--color-poster-red)'
                    : isCurrWarn
                      ? 'var(--color-gold)'
                      : 'var(--color-ink)',
                  borderColor: 'var(--border-strong)',
                  color: isCurrWarn ? 'var(--color-ink)' : 'var(--color-aged-paper)',
                }}
              >
                <span className="inline-flex items-center gap-1.5 text-[10px] font-sans font-bold min-w-0 truncate">
                  <span
                    className="w-2.5 h-2.5 shrink-0 border border-black/40"
                    style={{ backgroundColor: ch.color }}
                  />
                  <span className="truncate">{ch.label}</span>
                </span>
                <strong className="w-[74px] text-right whitespace-nowrap text-xs font-black tabular-nums shrink-0">
                  {val !== null
                    ? `${mode === 'power_temp' ? val.toFixed(1) : val.toFixed(0)} ${ch.unit}`
                    : `-- ${ch.unit}`}
                </strong>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
