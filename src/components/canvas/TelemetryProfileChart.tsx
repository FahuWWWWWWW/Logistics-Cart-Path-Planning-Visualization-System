import React, { useMemo, useRef } from 'react';
import { BuiltSegmentTrajectory, RouteSegmentConfig, SegmentCollisionReport } from '../../types';
import { FW_CFG } from '../../core/constants';
import { computeEffectiveKinematics } from '../../core/trajectory';
import { PlaybackScope } from '../../hooks/usePlayback';

interface TelemetryProfileChartProps {
  scope: PlaybackScope;
  selectedSegmentIndex: number;
  segments: RouteSegmentConfig[];
  trajectories: BuiltSegmentTrajectory[];
  collisionReports: SegmentCollisionReport[];
  currentTimeS: number;
  totalDurationS: number;
  onSeek: (t: number) => void;
}

interface ProfilePoint {
  t: number;
  v: number;
  omegaAbs: number;
  isPivot: boolean;
  isUnsafe: boolean;
}

const VIEW_W = 800;
const VIEW_H = 74;
const PAD_TOP = 16;
const PAD_BOT = 6;
const PLOT_H = VIEW_H - PAD_TOP - PAD_BOT;

/**
 * 交互式物理动力学剖析微图表（高分屏纯 SVG，零外部图表库）
 * 同步叠加：线速度 V(t)、角速度 |ω(t)|（含分支 A 中心原地 S 曲线峰值）与低净空警示带
 * 支持点击或按住拖动任意位置直接 Seek
 */
const TelemetryProfileChart: React.FC<TelemetryProfileChartProps> = ({
  scope,
  selectedSegmentIndex,
  segments,
  trajectories,
  collisionReports,
  currentTimeS,
  totalDurationS,
  onSeek,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const draggingRef = useRef(false);

  const { velLineD, velAreaD, omgLineD, pivotBands, unsafeBands, segDividers, maxV, maxOmg, effKin, chartDurationS } = useMemo(() => {
    const indices =
      scope === 'selected'
        ? [Math.min(selectedSegmentIndex, segments.length - 1)]
        : segments.map((_, i) => i);

    const pts: ProfilePoint[] = [];
    const pivots: Array<{ t0: number; t1: number }> = [];
    const unsafes: Array<{ t0: number; t1: number }> = [];
    const dividers: Array<{ t: number; label: string }> = [];

    let cursor = 0;
    let peakV: number = FW_CFG.DEFAULT_VMAX_MPS;
    let peakOmg: number = FW_CFG.PIVOT_MAX_YAW_RATE_RADPS;
    let maxConfiguredVmax = 0;

    for (const idx of indices) {
      const tr = trajectories[idx];
      const seg = segments[idx];
      const col = collisionReports[idx];
      if (!tr || !tr.valid || !seg) continue;
      if (seg.maxVelMps > maxConfiguredVmax) maxConfiguredVmax = seg.maxVelMps;

      if (cursor > 0.01) {
        dividers.push({ t: cursor, label: `S${idx + 1}` });
      }
      const isSegUnsafe = Boolean(col && !col.isSafe);
      if (isSegUnsafe) {
        unsafes.push({ t0: cursor, t1: cursor + tr.travelTimeS });
      }

      const piv = tr.pivot;
      const stride = Math.max(1, Math.floor(tr.samples.length / (scope === 'selected' ? 140 : 42)));

      for (let i = 0; i < tr.samples.length; i++) {
        const s = tr.samples[i];
        const isLast = i === tr.samples.length - 1;
        const isBeforePivot = piv && i === piv.sampleIdx - 1;
        const isPivotSample = piv && i === piv.sampleIdx;

        // 命中分支 A 原地转身采样点时，插入解析 S 曲线钟形脉冲
        if (isPivotSample && piv) {
          pivots.push({ t0: cursor + piv.enterTimeS, t1: cursor + piv.exitTimeS });
          pts.push({ t: cursor + piv.enterTimeS, v: 0, omegaAbs: 0, isPivot: true, isUnsafe: isSegUnsafe });
          const steps = 12;
          for (let k = 0; k <= steps; k++) {
            const u = (k / steps) * piv.blendExitU;
            const localInPiv = piv.pauseTimeS + u * piv.nominalRotTimeS;
            const dsmoothDu = 6 * u * (1 - u);
            const omg = Math.abs((dsmoothDu / piv.nominalRotTimeS) * piv.deltaYawRad);
            peakOmg = Math.max(peakOmg, omg);
            pts.push({
              t: cursor + piv.enterTimeS + localInPiv,
              v: 0,
              omegaAbs: omg,
              isPivot: true,
              isUnsafe: isSegUnsafe,
            });
          }
          pts.push({ t: cursor + piv.exitTimeS, v: 0, omegaAbs: 0, isPivot: false, isUnsafe: isSegUnsafe });
          continue;
        }

        if (i % stride !== 0 && !isLast && !isBeforePivot) continue;
        const absOmg = Math.abs(s.omegaRad);
        peakV = Math.max(peakV, s.vRef);
        peakOmg = Math.max(peakOmg, absOmg);
        pts.push({
          t: cursor + s.t,
          v: s.vRef,
          omegaAbs: absOmg,
          isPivot: false,
          isUnsafe: isSegUnsafe,
        });
      }

      const dwellS = (seg.dwellMs ?? 0) / 1000;
      if (dwellS > 0.01) {
        pts.push({ t: cursor + tr.travelTimeS, v: 0, omegaAbs: 0, isPivot: false, isUnsafe: false });
        pts.push({ t: cursor + tr.travelTimeS + dwellS, v: 0, omegaAbs: 0, isPivot: false, isUnsafe: false });
      }
      cursor += tr.travelTimeS + dwellS;
    }

    const dur = Math.max(cursor, 0.01);
    const toX = (t: number) => (t / dur) * VIEW_W;
    const toYV = (v: number) => PAD_TOP + PLOT_H * (1 - Math.min(1, v / Math.max(peakV, 0.1)));
    const toYOmg = (o: number) => PAD_TOP + PLOT_H * (1 - Math.min(1, o / Math.max(peakOmg, 0.5)));

    let vLine = '';
    let oLine = '';
    for (let i = 0; i < pts.length; i++) {
      const x = toX(pts[i].t).toFixed(1);
      const yv = toYV(pts[i].v).toFixed(1);
      const yo = toYOmg(pts[i].omegaAbs).toFixed(1);
      vLine += `${i === 0 ? 'M' : 'L'} ${x} ${yv} `;
      oLine += `${i === 0 ? 'M' : 'L'} ${x} ${yo} `;
    }

    const baseLineY = (PAD_TOP + PLOT_H).toFixed(1);
    const vArea = pts.length > 1 ? `${vLine} L ${VIEW_W} ${baseLineY} L 0 ${baseLineY} Z` : '';

    return {
      velLineD: vLine,
      velAreaD: vArea,
      omgLineD: oLine,
      pivotBands: pivots.map((b) => ({ x: toX(b.t0), w: Math.max(4, toX(b.t1) - toX(b.t0)) })),
      unsafeBands: unsafes.map((b) => ({ x: toX(b.t0), w: Math.max(4, toX(b.t1) - toX(b.t0)) })),
      segDividers: dividers.map((d) => ({ x: toX(d.t), label: d.label })),
      maxV: peakV,
      maxOmg: peakOmg,
      effKin: computeEffectiveKinematics(maxConfiguredVmax || FW_CFG.DEFAULT_VMAX_MPS),
      chartDurationS: dur,
    };
  }, [scope, selectedSegmentIndex, segments, trajectories, collisionReports]);

  const effectiveDurS = Math.max(chartDurationS, totalDurationS, 0.01);

  const seekFromClientX = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg || effectiveDurS <= 0) return;
    const rect = svg.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1)));
    onSeek(ratio * Math.min(totalDurationS, effectiveDurS));
  };

  const cursorX = effectiveDurS > 0 ? (Math.min(currentTimeS, effectiveDurS) / effectiveDurS) * VIEW_W : 0;

  return (
    <div
      className="relative w-full h-[66px] border-[3px] overflow-hidden select-none cursor-ew-resize"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: 'var(--shadow-hard-sm)',
      }}
      onPointerDown={(e) => {
        draggingRef.current = true;
        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
        seekFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (draggingRef.current) seekFromClientX(e.clientX);
      }}
      onPointerUp={(e) => {
        draggingRef.current = false;
        if ((e.currentTarget as HTMLDivElement).hasPointerCapture?.(e.pointerId)) {
          (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
        }
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      onLostPointerCapture={() => {
        draggingRef.current = false;
      }}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        preserveAspectRatio="none"
        className="w-full h-full block"
      >
        {/* 水平参考刻度 */}
        <line
          x1="0"
          y1={PAD_TOP + PLOT_H * 0.5}
          x2={VIEW_W}
          y2={PAD_TOP + PLOT_H * 0.5}
          stroke="var(--border-subtle)"
          strokeDasharray="3 4"
          strokeWidth="1"
        />

        {/* 碰撞告警段底带 */}
        {unsafeBands.map((b, i) => (
          <rect key={`u-${i}`} x={b.x} y={0} width={b.w} height={VIEW_H} fill="var(--danger-soft)" />
        ))}

        {/* 分支 A 中心原地 S 曲线转身区间高亮 */}
        {pivotBands.map((b, i) => (
          <rect key={`p-${i}`} x={b.x} y={0} width={b.w} height={VIEW_H} fill="var(--warning-soft)" />
        ))}

        {/* 整圈分段竖向分割线 */}
        {segDividers.map((d, i) => (
          <line
            key={`d-${i}`}
            x1={d.x}
            y1={PAD_TOP}
            x2={d.x}
            y2={VIEW_H}
            stroke="var(--border-subtle)"
            strokeWidth="1"
          />
        ))}

        {/* 线速度 V(t) 实色版画填充 + 宣传红粗折线 */}
        {velAreaD && <path d={velAreaD} fill="var(--color-poster-red)" fillOpacity="0.18" />}
        {velLineD && <path d={velLineD} fill="none" stroke="var(--color-poster-red)" strokeWidth="2.4" />}

        {/* 角速度 |ω(t)| 墨黑粗折线 */}
        {omgLineD && <path d={omgLineD} fill="none" stroke="var(--text-primary)" strokeWidth="2" />}

        {/* 同步播放游标（零圆角方块标） */}
        <line x1={cursorX} y1={0} x2={cursorX} y2={VIEW_H} stroke="var(--text-primary)" strokeWidth="2.2" />
        <rect x={cursorX - 4} y={PAD_TOP - 4} width="8" height="8" fill="var(--color-poster-red)" stroke="var(--text-primary)" strokeWidth="1.5" />
      </svg>

      {/* 顶部合并单行图例 + 实时动力学包络（flex 防重叠） */}
      <div className="pointer-events-none absolute top-1 left-2.5 right-2.5 flex items-center justify-between gap-2 text-[10px] font-mono-num uppercase">
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="inline-flex items-center gap-1" style={{ color: 'var(--color-poster-red)' }}>
            <span className="w-2.5 h-1 inline-block" style={{ backgroundColor: 'var(--color-poster-red)' }} />
            V≤{maxV.toFixed(2)}
          </span>
          <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
            <span className="w-2.5 h-1 inline-block" style={{ backgroundColor: 'var(--text-primary)' }} />
            |ω|≤{maxOmg.toFixed(2)}
          </span>
          {pivotBands.length > 0 && (
            <span className="px-1" style={{ backgroundColor: 'var(--color-gold)', color: '#1a1a1a' }}>■ 原地S</span>
          )}
        </div>
        <div
          className="flex items-center gap-1.5 min-w-0"
          style={{ color: effKin.isBoosted ? 'var(--color-poster-red)' : 'var(--text-muted)' }}
        >
          <span
            className="hidden sm:inline px-1.5 truncate"
            style={{
              backgroundColor: effKin.isBoosted ? 'var(--color-gold)' : 'transparent',
              color: effKin.isBoosted ? '#1a1a1a' : undefined,
            }}
          >
            {effKin.isBoosted ? '⚡MAX' : 'STD'} {effKin.accelMps2.toFixed(2)}/{effKin.decelMps2.toFixed(2)}/{effKin.latAccelMps2.toFixed(2)}/ω{effKin.yawRateRadps.toFixed(2)} · 8cm稳角
          </span>
          <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>拖动定位</span>
        </div>
      </div>
    </div>
  );
};

export default TelemetryProfileChart;
