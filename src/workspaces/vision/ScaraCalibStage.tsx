import React, { useMemo, useRef, useState } from 'react';
import {
  HandEyeFitResult,
  HandEyePoint,
  RING_LEVELS,
  RingErrorInput,
  ThreeRingAnalysisResult,
} from '../../core/scaraCalibration';
import { SCARA_21_CFG } from '../../core/scaraKinematics';

interface ScaraCalibStageProps {
  subMode: 'rings' | 'handeye';
  selectedRingIdx: 0 | 1 | 2;
  onSelectRingIdx: (idx: 0 | 1 | 2) => void;
  ringYMm: number;
  pitchMm: number;
  ringErrors: RingErrorInput[];
  onChangeRingError: (idx: 0 | 1 | 2, ex: number, ey: number) => void;
  ringAnalysis: ThreeRingAnalysisResult;
  heightMode: 'high' | 'low';
  imageCx: number;
  imageCy: number;
  handEyePoints: HandEyePoint[];
  handEyeFit: HandEyeFitResult;
}

const STAGE_W = 680;
const STAGE_H = 460;
const SPLIT_Y = 244;
const RING_PLOT_R_MM = 23.5;

/**
 * 左侧高清双视图标定大画布（1:1 对齐 Tools/scara_calibrator 核心可视化）
 * - 01 三环归因：上半区 2.1 五连杆俯视 + 580×150mm 加工区 + 4× 放大误差指纹箭头（点环实时摆臂）；
 *                下半区 三环 1~6 环精密靶心特写（拖拽红点实时拟合）
 * - 02 多点手眼：左 640×480 图像像素平面（光心十字 + 蓝色采样点）；
 *                右 SCARA 物理平面 (mm) 实测/重投影误差对照
 */
export const ScaraCalibStage: React.FC<ScaraCalibStageProps> = ({
  subMode,
  selectedRingIdx,
  onSelectRingIdx,
  ringYMm,
  ringErrors,
  onChangeRingError,
  ringAnalysis,
  heightMode,
  imageCx,
  imageCy,
  handEyePoints,
  handEyeFit,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [draggingIdx, setDraggingIdx] = useState<0 | 1 | 2 | null>(null);

  const colW = STAGE_W / 3;
  const botTop = SPLIT_Y + 10;
  const botH = STAGE_H - botTop - 10;
  const targetR = Math.min(colW * 0.39, botH * 0.36);
  const pxPerMm = targetR / RING_PLOT_R_MM;
  const ringCx = (idx: number) => colW * (idx + 0.5);
  const ringCy = botTop + botH * 0.53;

  const clientToSvg = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const scale = Math.min(rect.width / STAGE_W, rect.height / STAGE_H);
    const offX = (rect.width - STAGE_W * scale) * 0.5;
    const offY = (rect.height - STAGE_H * scale) * 0.5;
    return {
      x: (clientX - rect.left - offX) / scale,
      y: (clientY - rect.top - offY) / scale,
    };
  };

  const applyDrag = (idx: 0 | 1 | 2, clientX: number, clientY: number) => {
    const pt = clientToSvg(clientX, clientY);
    if (!pt) return;
    const rawEx = (pt.x - ringCx(idx)) / pxPerMm;
    const rawEy = (ringCy - pt.y) / pxPerMm;
    const clamp = (v: number) => Math.max(-23, Math.min(23, v));
    onChangeRingError(idx, Number(clamp(rawEx).toFixed(2)), Number(clamp(rawEy).toFixed(2)));
  };

  // 上半区：五连杆俯视工程图坐标映射（覆盖 X ∈ [-310, 310], Y ∈ [-45, 340]）
  const armScale = Math.min((STAGE_W - 60) / 600, (SPLIT_Y - 40) / 380);
  const armOx = STAGE_W * 0.5;
  const armOy = SPLIT_Y - 18 - 40 * armScale;
  const toAX = (x: number) => armOx + x * armScale;
  const toAY = (y: number) => armOy - y * armScale;

  // 多点手眼右侧物理平面边界
  const heBounds = useMemo(() => {
    const xs = handEyePoints.map((p) => p.x);
    const ys = handEyePoints.map((p) => p.y);
    const minX = Math.min(-40, ...xs) - 22;
    const maxX = Math.max(40, ...xs) + 22;
    const minY = Math.min(-40, ...ys) - 22;
    const maxY = Math.max(40, ...ys) + 22;
    return {
      minX,
      maxX,
      minY,
      maxY,
      spanX: Math.max(60, maxX - minX),
      spanY: Math.max(60, maxY - minY),
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
    };
  }, [handEyePoints]);

  const severityColor =
    ringAnalysis.verdict.severity === 'ok'
      ? '#4ade80'
      : ringAnalysis.verdict.severity === 'info'
        ? '#38bdf8'
        : ringAnalysis.verdict.severity === 'warn'
          ? '#ffd166'
          : '#ff4d4f';

  const activeIk = ringAnalysis.compIKs[selectedRingIdx];
  const baseL = { x: -SCARA_21_CFG.l0 * 0.5, y: 0 };
  const baseR = { x: SCARA_21_CFG.l0 * 0.5, y: 0 };

  return (
    <section
      className="h-full min-h-0 flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: 'var(--bg-surface)' }}
    >
      {/* 顶部构成主义墨黑红边控制条 */}
      <div
        className="h-9 px-3 border-b-[3px] flex items-center justify-between gap-2 shrink-0"
        style={{
          backgroundColor: 'var(--color-ink)',
          borderColor: 'var(--color-poster-red)',
          color: 'var(--color-aged-paper)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="px-1.5 py-0.5 font-display text-[10px] font-black tracking-wider shrink-0 con-angle-neg3"
            style={{ backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)' }}
          >
            {subMode === 'rings' ? '3-RING SOLVER' : 'HAND-EYE'}
          </span>
          <span className="text-xs font-black truncate tracking-wide">
            {subMode === 'rings'
              ? `RAW ${ringAnalysis.rawTotalScore}/45 → COMP ${ringAnalysis.compTotalScore}/45 · ${ringAnalysis.activeModelKey.toUpperCase()}`
              : `${heightMode === 'high' ? 'HIGH 转盘' : 'LOW 三环'} 双平面外参标定`}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 font-mono-num text-[10px] font-black">
          {subMode === 'rings' ? (
            <>
              <span className="px-1.5 py-0.5 border" style={{ borderColor: severityColor, color: severityColor }}>
                {ringAnalysis.verdict.badge}
              </span>
              <span
                className="px-1.5 py-0.5 border"
                style={{
                  borderColor: ringAnalysis.allSafe ? '#4ade80' : '#ff4d4f',
                  color: ringAnalysis.allSafe ? '#4ade80' : '#ff4d4f',
                }}
              >
                μmin {ringAnalysis.minMuDeg.toFixed(1)}°
              </span>
            </>
          ) : (
            <span
              className="px-1.5 py-0.5 border"
              style={{
                borderColor: handEyeFit.valid ? '#4ade80' : '#ffd166',
                color: handEyeFit.valid ? '#4ade80' : '#ffd166',
              }}
            >
              {handEyeFit.valid
                ? `mm/px ${handEyeFit.mm_per_px.toFixed(4)} · rot ${handEyeFit.cam_rot_deg.toFixed(2)}° · RMS ${handEyeFit.rms.toFixed(2)}mm`
                : 'NEED ≥3 POINTS'}
            </span>
          )}
        </div>
      </div>

      {/* 主画布 */}
      <div className="flex-1 min-h-0 p-2 flex flex-col overflow-hidden">
        <div
          className="flex-1 min-h-0 border-[3px] relative overflow-hidden flex items-center justify-center"
          style={{
            backgroundColor: '#111216',
            borderColor: 'var(--border-strong)',
            boxShadow: '3px 3px 0 var(--border-strong)',
          }}
        >
          <svg
            ref={svgRef}
            viewBox={`0 0 ${STAGE_W} ${STAGE_H}`}
            className="w-full h-full block touch-none"
            onPointerMove={(e) => {
              if (draggingIdx === null || subMode !== 'rings') return;
              applyDrag(draggingIdx, e.clientX, e.clientY);
            }}
            onPointerUp={() => setDraggingIdx(null)}
            onPointerLeave={() => setDraggingIdx(null)}
          >
            {subMode === 'rings' ? (
              <>
                {/* ===== 上半区：SCARA 2.1 并联五连杆俯视工程图 ===== */}
                {Array.from({ length: 16 }).map((_, i) => (
                  <line key={`uv-${i}`} x1={(i + 1) * (STAGE_W / 17)} y1={0} x2={(i + 1) * (STAGE_W / 17)} y2={SPLIT_Y} stroke="rgba(242,232,213,0.04)" />
                ))}
                {Array.from({ length: 6 }).map((_, i) => (
                  <line key={`uh-${i}`} x1={0} y1={(i + 1) * (SPLIT_Y / 7)} x2={STAGE_W} y2={(i + 1) * (SPLIT_Y / 7)} stroke="rgba(242,232,213,0.04)" />
                ))}

                {/* 坐标十字 */}
                <line x1={toAX(-295)} y1={toAY(0)} x2={toAX(295)} y2={toAY(0)} stroke="rgba(255,255,255,0.14)" />
                <line x1={toAX(0)} y1={toAY(-35)} x2={toAX(0)} y2={toAY(340)} stroke="rgba(255,255,255,0.14)" />

                {/* 粗加工 / 暂存区 580×150mm 虚线框 */}
                <rect
                  x={toAX(-290)}
                  y={toAY(ringYMm + 75)}
                  width={580 * armScale}
                  height={150 * armScale}
                  fill="rgba(242,232,213,0.02)"
                  stroke="rgba(242,232,213,0.24)"
                  strokeDasharray="4 4"
                />
                <text x={toAX(286)} y={toAY(ringYMm + 75) + 12} textAnchor="end" fill="rgba(242,232,213,0.45)" fontSize={8.5} fontFamily="monospace">
                  580×150 作业区 · 误差箭头 4× 放大
                </text>

                {/* 基座连杆与双电机 */}
                <line x1={toAX(baseL.x)} y1={toAY(baseL.y)} x2={toAX(baseR.x)} y2={toAY(baseR.y)} stroke="#4b5563" strokeWidth={2.5} />
                {(
                  [
                    [baseL, 'M_L (-100,0)'],
                    [baseR, 'M_R (+100,0)'],
                  ] as const
                ).map(([b, tag]) => (
                  <g key={tag}>
                    <circle cx={toAX(b.x)} cy={toAY(b.y)} r={Math.max(7, 22 * armScale)} fill="#141418" stroke="#9ca3af" strokeWidth={1.5} />
                    <text x={toAX(b.x)} y={toAY(b.y) + Math.max(7, 22 * armScale) + 11} textAnchor="middle" fill="#9ca3af" fontSize={8.5} fontFamily="monospace">
                      {tag}
                    </text>
                  </g>
                ))}

                {/* 选中环五连杆姿态 */}
                {activeIk && activeIk.reachable && activeIk.elbowL && activeIk.elbowR && (
                  <g>
                    <line x1={toAX(activeIk.baseL.x)} y1={toAY(activeIk.baseL.y)} x2={toAX(activeIk.elbowL.x)} y2={toAY(activeIk.elbowL.y)} stroke="#f2e8d5" strokeWidth={3} />
                    <line x1={toAX(activeIk.baseR.x)} y1={toAY(activeIk.baseR.y)} x2={toAX(activeIk.elbowR.x)} y2={toAY(activeIk.elbowR.y)} stroke="#f2e8d5" strokeWidth={3} />
                    <line x1={toAX(activeIk.elbowL.x)} y1={toAY(activeIk.elbowL.y)} x2={toAX(activeIk.ee.x)} y2={toAY(activeIk.ee.y)} stroke={activeIk.safe ? '#34d399' : '#ff3b30'} strokeWidth={2.3} />
                    <line x1={toAX(activeIk.elbowR.x)} y1={toAY(activeIk.elbowR.y)} x2={toAX(activeIk.ee.x)} y2={toAY(activeIk.ee.y)} stroke={activeIk.safe ? '#34d399' : '#ff3b30'} strokeWidth={2.3} />
                    <circle cx={toAX(activeIk.elbowL.x)} cy={toAY(activeIk.elbowL.y)} r={4.5} fill="#000" stroke="#f2e8d5" strokeWidth={1.5} />
                    <circle cx={toAX(activeIk.elbowR.x)} cy={toAY(activeIk.elbowR.y)} r={4.5} fill="#000" stroke="#f2e8d5" strokeWidth={1.5} />
                  </g>
                )}

                {/* 三环俯视示意与 4× 放大误差指纹矢量（点击切换选中环摆臂） */}
                {ringAnalysis.nominal.map((p, i) => {
                  const idx = i as 0 | 1 | 2;
                  const sx = toAX(p.x);
                  const sy = toAY(p.y);
                  const isSel = idx === selectedRingIdx;
                  const e = ringErrors[idx] ?? { ex: 0, ey: 0 };
                  const exEnd = toAX(p.x + e.ex * 4);
                  const eyEnd = toAY(p.y + e.ey * 4);
                  return (
                    <g key={p.id} className="cursor-pointer" onClick={() => onSelectRingIdx(idx)}>
                      <circle cx={sx} cy={sy} r={Math.max(12, 26.5 * armScale)} fill="rgba(255,255,255,0.01)" stroke={isSel ? '#ffd166' : 'rgba(255,255,255,0.32)'} strokeWidth={isSel ? 1.8 : 1} />
                      <circle cx={sx} cy={sy} r={3} fill="#9ca3af" />
                      <line x1={sx} y1={sy} x2={exEnd} y2={eyEnd} stroke="#ff3b30" strokeWidth={2} />
                      <circle cx={exEnd} cy={eyEnd} r={4} fill="#ff3b30" />
                      <text x={sx} y={sy - Math.max(15, 31 * armScale)} textAnchor="middle" fill={isSel ? '#ffd166' : '#9ca3af'} fontSize={10} fontWeight={800} fontFamily="monospace">
                        R{i + 1}
                      </text>
                    </g>
                  );
                })}

                {/* 分隔线 */}
                <line x1={0} y1={SPLIT_Y} x2={STAGE_W} y2={SPLIT_Y} stroke="#3a3a3f" strokeWidth={1.5} />

                {/* ===== 下半区：三环 1-6 环精密靶心特写（拖拽红点） ===== */}
                {([0, 1, 2] as const).map((idx) => {
                  const cx = ringCx(idx);
                  const cy = ringCy;
                  const p = ringAnalysis.nominal[idx];
                  const isSel = idx === selectedRingIdx;
                  const e = ringErrors[idx] ?? { ex: 0, ey: 0 };
                  const rSc = ringAnalysis.rawScores[idx];
                  const ce = ringAnalysis.compErrors[idx] ?? { ex: 0, ey: 0 };
                  const cSc = ringAnalysis.compScores[idx];
                  const rx = cx + Math.max(-23, Math.min(23, e.ex)) * pxPerMm;
                  const ry = cy - Math.max(-23, Math.min(23, e.ey)) * pxPerMm;
                  const gx = cx + Math.max(-23, Math.min(23, ce.ex)) * pxPerMm;
                  const gy = cy - Math.max(-23, Math.min(23, ce.ey)) * pxPerMm;

                  return (
                    <g key={`tg-${idx}`} onClick={() => onSelectRingIdx(idx)}>
                      <rect
                        x={colW * idx + 8}
                        y={botTop}
                        width={colW - 16}
                        height={botH}
                        fill="rgba(255,255,255,0.01)"
                        stroke={isSel ? '#ffd166' : 'rgba(100,100,110,0.45)'}
                        strokeWidth={isSel ? 1.5 : 1}
                      />
                      <text x={colW * idx + 15} y={botTop + 15} fill="#f2e8d5" fontSize={10} fontWeight={800} fontFamily="monospace">
                        RING 0{idx + 1} ({p.x >= 0 ? '+' : ''}{p.x},{p.y})
                      </text>
                      <text x={colW * (idx + 1) - 15} y={botTop + 15} textAnchor="end" fill={cSc.score > rSc.score ? '#34d399' : '#9ca3af'} fontSize={10} fontWeight={800} fontFamily="monospace">
                        {rSc.score}→{cSc.score} PTS
                      </text>

                      {[...RING_LEVELS].reverse().map((lv) => (
                        <circle
                          key={lv.level}
                          cx={cx}
                          cy={cy}
                          r={lv.maxErrMm * pxPerMm}
                          fill={lv.level === 1 ? 'rgba(52,211,153,0.12)' : 'none'}
                          stroke={
                            lv.level === 1
                              ? 'rgba(52,211,153,0.88)'
                              : lv.level === 2
                                ? 'rgba(245,158,11,0.55)'
                                : 'rgba(139,139,148,0.28)'
                          }
                          strokeWidth={lv.level === 1 ? 1.8 : 0.9}
                        />
                      ))}
                      <line x1={cx - targetR} y1={cy} x2={cx + targetR} y2={cy} stroke="rgba(255,255,255,0.18)" />
                      <line x1={cx} y1={cy - targetR} x2={cx} y2={cy + targetR} stroke="rgba(255,255,255,0.18)" />

                      <line x1={rx} y1={ry} x2={gx} y2={gy} stroke="rgba(52,211,153,0.75)" strokeDasharray="3 2" strokeWidth={1.2} />
                      <circle cx={gx} cy={gy} r={4.5} fill="#34d399" stroke="#000" strokeWidth={1.2} />

                      <g
                        className="cursor-grab active:cursor-grabbing"
                        onPointerDown={(ev) => {
                          ev.stopPropagation();
                          onSelectRingIdx(idx);
                          (ev.currentTarget as Element).setPointerCapture?.(ev.pointerId);
                          setDraggingIdx(idx);
                          applyDrag(idx, ev.clientX, ev.clientY);
                        }}
                      >
                        <circle cx={rx} cy={ry} r={13} fill="rgba(255,59,48,0.01)" />
                        <circle cx={rx} cy={ry} r={6.2} fill="#ff3b30" stroke="#fff" strokeWidth={1.5} />
                      </g>

                      <text x={cx} y={botTop + botH - 7} textAnchor="middle" fill="#cbd5e1" fontSize={9.2} fontFamily="monospace">
                        RAW ({e.ex >= 0 ? '+' : ''}{e.ex.toFixed(1)},{e.ey >= 0 ? '+' : ''}{e.ey.toFixed(1)}) → RES {cSc.rMm.toFixed(2)}mm
                      </text>
                    </g>
                  );
                })}
              </>
            ) : (
              /* ===== 模式 02：左右双平面手眼标定（左像素 640×480 / 右物理平面 mm） ===== */
              (() => {
                const pad = 16;
                const topY = 14;
                const panelH = STAGE_H - topY - 16;
                const halfW = (STAGE_W - pad * 3) / 2;

                // 左框：640×480 图像像素平面
                const imgScale = Math.min((halfW - 30) / 640, (panelH - 52) / 480);
                const imgW = 640 * imgScale;
                const imgH = 480 * imgScale;
                const imgX = pad + (halfW - imgW) * 0.5;
                const imgY = topY + 34 + (panelH - 46 - imgH) * 0.5;
                const cxPx = imgX + imageCx * imgScale;
                const cyPx = imgY + imageCy * imgScale;

                // 右框：机械臂物理平面 (mm)
                const rx0 = pad * 2 + halfW;
                const armS = Math.min((halfW - 50) / heBounds.spanX, (panelH - 64) / heBounds.spanY);
                const armCx = rx0 + halfW * 0.5 - heBounds.cx * armS;
                const armCy = topY + 34 + (panelH - 46) * 0.5 + heBounds.cy * armS;
                const tx = (x: number) => armCx + x * armS;
                const ty = (y: number) => armCy - y * armS;

                return (
                  <>
                    {/* 左框：图像平面 */}
                    <rect x={pad} y={topY} width={halfW} height={panelH} fill="none" stroke="#3a3a3f" />
                    <text x={pad + 10} y={topY + 18} fill="#f2e8d5" fontSize={10.5} fontWeight={800} fontFamily="monospace">
                      IMAGE PIXEL FRAME (640×480) // {heightMode.toUpperCase()}
                    </text>
                    <rect x={imgX} y={imgY} width={imgW} height={imgH} fill="#07080b" stroke="rgba(255,255,255,0.28)" />
                    <line x1={imgX} y1={cyPx} x2={imgX + imgW} y2={cyPx} stroke="rgba(56,189,248,0.45)" strokeDasharray="4 4" />
                    <line x1={cxPx} y1={imgY} x2={cxPx} y2={imgY + imgH} stroke="rgba(56,189,248,0.45)" strokeDasharray="4 4" />
                    {handEyePoints.map((pt, i) => {
                      const px = imgX + pt.u * imgScale;
                      const py = imgY + pt.v * imgScale;
                      return (
                        <g key={`px-${pt.id}`}>
                          <circle cx={px} cy={py} r={5} fill="#38bdf8" />
                          <text x={px + 7} y={py + 3} fill="#fff" fontSize={9.5} fontFamily="monospace">
                            #{i + 1}
                          </text>
                        </g>
                      );
                    })}
                    {handEyePoints.length === 0 && (
                      <text x={imgX + imgW * 0.5} y={imgY + imgH * 0.5} textAnchor="middle" fill="#6b7280" fontSize={11}>
                        待采点或点右侧「示范5点」
                      </text>
                    )}

                    {/* 右框：物理平面重投影对照 */}
                    <rect x={rx0} y={topY} width={halfW} height={panelH} fill="none" stroke="#3a3a3f" />
                    <text x={rx0 + 10} y={topY + 18} fill="#f2e8d5" fontSize={10.5} fontWeight={800} fontFamily="monospace">
                      SCARA PHYSICAL PLANE (MM) · REPROJECTION
                    </text>
                    <line x1={rx0 + 12} y1={ty(0)} x2={rx0 + halfW - 12} y2={ty(0)} stroke="rgba(255,255,255,0.14)" />
                    <line x1={tx(0)} y1={topY + 30} x2={tx(0)} y2={topY + panelH - 12} stroke="rgba(255,255,255,0.14)" />

                    {handEyeFit.valid
                      ? handEyeFit.residuals.map((r, i) => {
                          const ax = tx(handEyeFit.dstLocal[i].x);
                          const ay = ty(handEyeFit.dstLocal[i].y);
                          const px = tx(r.predX);
                          const py = ty(r.predY);
                          return (
                            <g key={`re-${i}`}>
                              <line x1={ax} y1={ay} x2={px} y2={py} stroke="#ff3b30" strokeWidth={1.6} />
                              <circle cx={ax} cy={ay} r={5} fill="#fff" />
                              <circle cx={px} cy={py} r={3.6} fill="#34d399" />
                              <text x={ax + 8} y={ay - 5} fill="#cbd5e1" fontSize={9.2} fontFamily="monospace">
                                #{i + 1} ({r.err.toFixed(2)}mm)
                              </text>
                            </g>
                          );
                        })
                      : handEyePoints.map((pt, i) => (
                          <g key={`raw-${pt.id}`}>
                            <circle cx={tx(pt.x)} cy={ty(pt.y)} r={5} fill="#fff" />
                            <text x={tx(pt.x) + 8} y={ty(pt.y) - 4} fill="#9ca3af" fontSize={9.2} fontFamily="monospace">
                              #{i + 1}
                            </text>
                          </g>
                        ))}
                    <text x={rx0 + halfW * 0.5} y={topY + panelH - 10} textAnchor="middle" fill="#9ca3af" fontSize={9} fontFamily="monospace">
                      白点=实测 · 绿点=重投影 · 红线=误差
                    </text>
                  </>
                );
              })()
            )}
          </svg>
        </div>
      </div>
    </section>
  );
};

export default ScaraCalibStage;
