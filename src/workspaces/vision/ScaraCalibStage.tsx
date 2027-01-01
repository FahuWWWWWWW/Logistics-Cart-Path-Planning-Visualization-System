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
  handEyeModelMode: 'similarity' | 'homography';
}

const STAGE_W = 680;
const STAGE_H = 460;
const SPLIT_Y = 244;
const RING_PLOT_R_MM = 23.5;

// 构成主义统一工程色板（零霓虹杂色）
const CON = {
  bg: '#141414',
  paper: '#f2e8d5',
  paperDim: 'rgba(242,232,213,0.68)',
  paperMuted: 'rgba(242,232,213,0.42)',
  grid: 'rgba(242,232,213,0.06)',
  axis: 'rgba(242,232,213,0.18)',
  frame: 'rgba(242,232,213,0.3)',
  gold: '#d4a843',
  red: '#cc0000',
  redBright: '#e02424',
  ok: '#22a06b',
  ochre: '#b87333',
} as const;

const MODEL_LABEL: Record<string, string> = {
  rigid: '刚体手眼',
  sim: '相似缩放',
  motor: '电机零偏',
};

/**
 * 左侧高清双视图标定大画布（全面统一构成主义版画风：Smiley Sans + JetBrains Mono + 红黑金旧纸）
 * - 三环归因：上半区 2.1 五连杆俯视 + 580×150mm 加工区 + 4× 放大误差矢量；下半区 1~6 环拖拽靶心特写
 * - 多点手眼：左 640×480 图像像素平面；右物理平面重投影对照（支持 4DOF 相似 / 3×3 透视切换与坏点高亮）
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
  handEyeModelMode,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [draggingIdx, setDraggingIdx] = useState<0 | 1 | 2 | null>(null);

  const colW = STAGE_W / 3;
  const botTop = SPLIT_Y + 10;
  const botH = STAGE_H - botTop - 10;
  const targetR = Math.min(colW * 0.39, botH * 0.36);
  const pxPerMm = targetR / RING_PLOT_R_MM;
  const ringCx = (idx: number) => colW * (idx + 0.5);
  const ringCy = botTop + botH * 0.54;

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
    const minX = Math.min(-40, ...xs) - 24;
    const maxX = Math.max(40, ...xs) + 24;
    const minY = Math.min(-40, ...ys) - 24;
    const maxY = Math.max(40, ...ys) + 24;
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
      ? CON.ok
      : ringAnalysis.verdict.severity === 'info'
        ? CON.gold
        : ringAnalysis.verdict.severity === 'warn'
          ? CON.gold
          : CON.redBright;

  const activeIk = ringAnalysis.compIKs[selectedRingIdx];
  const baseL = { x: -SCARA_21_CFG.l0 * 0.5, y: 0 };
  const baseR = { x: SCARA_21_CFG.l0 * 0.5, y: 0 };

  const useHomography = handEyeModelMode === 'homography' && handEyeFit.homography.valid;
  const activeResiduals = useHomography ? handEyeFit.homography.residuals : handEyeFit.residuals;
  const activeRms = useHomography ? handEyeFit.homography.rms : handEyeFit.rms;
  const outlierSet = useMemo(() => new Set(handEyeFit.outlierIndices), [handEyeFit.outlierIndices]);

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
            {subMode === 'rings' ? '三环归因' : '多点手眼'}
          </span>
          <span className="text-xs font-black truncate tracking-wide">
            {subMode === 'rings'
              ? `原始 ${ringAnalysis.rawTotalScore}/45 → 补偿 ${ringAnalysis.compTotalScore}/45 · ${MODEL_LABEL[ringAnalysis.activeModelKey] ?? ringAnalysis.activeModelKey}`
              : `${heightMode === 'high' ? '高位转盘' : '低位三环'} 双平面外参 · ${useHomography ? '3×3 透视变换' : '4DOF 相似变换'}`}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 font-mono-num text-[10px] font-black">
          {subMode === 'rings' ? (
            <>
              <span className="px-1.5 py-0.5 border font-sans" style={{ borderColor: severityColor, color: severityColor }}>
                {ringAnalysis.verdict.badge}
              </span>
              <span
                className="px-1.5 py-0.5 border"
                style={{
                  borderColor: ringAnalysis.allSafe ? CON.ok : CON.redBright,
                  color: ringAnalysis.allSafe ? CON.ok : CON.redBright,
                }}
              >
                最小传动角 {ringAnalysis.minMuDeg.toFixed(1)}°
              </span>
            </>
          ) : (
            <>
              {handEyeFit.outlierIndices.length > 0 && (
                <span className="px-1.5 py-0.5 border font-sans" style={{ borderColor: CON.redBright, color: CON.redBright }}>
                  检出坏点 {handEyeFit.outlierIndices.length}
                </span>
              )}
              <span
                className="px-1.5 py-0.5 border"
                style={{
                  borderColor: handEyeFit.valid ? CON.ok : CON.gold,
                  color: handEyeFit.valid ? CON.ok : CON.gold,
                }}
              >
                {handEyeFit.valid
                  ? `比例 ${handEyeFit.mm_per_px.toFixed(4)} · 旋转 ${handEyeFit.cam_rot_deg.toFixed(2)}° · RMS ${activeRms.toFixed(2)}mm`
                  : '至少需采集 3 组标定点'}
              </span>
            </>
          )}
        </div>
      </div>

      {/* 主画布 */}
      <div className="flex-1 min-h-0 p-2 flex flex-col overflow-hidden">
        <div
          className="flex-1 min-h-0 border-[3px] relative overflow-hidden flex items-center justify-center"
          style={{
            backgroundColor: CON.bg,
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
                  <line key={`uv-${i}`} x1={(i + 1) * (STAGE_W / 17)} y1={0} x2={(i + 1) * (STAGE_W / 17)} y2={SPLIT_Y} stroke={CON.grid} />
                ))}
                {Array.from({ length: 6 }).map((_, i) => (
                  <line key={`uh-${i}`} x1={0} y1={(i + 1) * (SPLIT_Y / 7)} x2={STAGE_W} y2={(i + 1) * (SPLIT_Y / 7)} stroke={CON.grid} />
                ))}

                {/* 坐标十字 */}
                <line x1={toAX(-295)} y1={toAY(0)} x2={toAX(295)} y2={toAY(0)} stroke={CON.axis} />
                <line x1={toAX(0)} y1={toAY(-35)} x2={toAX(0)} y2={toAY(340)} stroke={CON.axis} />

                {/* 粗加工 / 暂存区 580×150mm 虚线框 */}
                <rect
                  x={toAX(-290)}
                  y={toAY(ringYMm + 75)}
                  width={580 * armScale}
                  height={150 * armScale}
                  fill="rgba(242,232,213,0.02)"
                  stroke={CON.frame}
                  strokeDasharray="4 4"
                />
                <text
                  x={toAX(286)}
                  y={toAY(ringYMm + 75) + 13}
                  textAnchor="end"
                  fill={CON.paperDim}
                  fontSize={9.5}
                  style={{ fontFamily: 'var(--font-sans)' }}
                >
                  580×150 作业区 · 误差箭头 4× 放大 · 点击环切姿态
                </text>

                {/* 基座连杆与双电机 */}
                <line x1={toAX(baseL.x)} y1={toAY(baseL.y)} x2={toAX(baseR.x)} y2={toAY(baseR.y)} stroke={CON.paperMuted} strokeWidth={2.5} />
                {(
                  [
                    [baseL, '左轴 (-100,0)'],
                    [baseR, '右轴 (+100,0)'],
                  ] as const
                ).map(([b, tag]) => (
                  <g key={tag}>
                    <circle cx={toAX(b.x)} cy={toAY(b.y)} r={Math.max(7, 22 * armScale)} fill={CON.bg} stroke={CON.gold} strokeWidth={1.6} />
                    <text
                      x={toAX(b.x)}
                      y={toAY(b.y) + Math.max(7, 22 * armScale) + 12}
                      textAnchor="middle"
                      fill={CON.paperDim}
                      fontSize={9.5}
                      style={{ fontFamily: 'var(--font-sans)' }}
                    >
                      {tag}
                    </text>
                  </g>
                ))}

                {/* 选中环五连杆姿态 */}
                {activeIk && activeIk.reachable && activeIk.elbowL && activeIk.elbowR && (
                  <g>
                    <line x1={toAX(activeIk.baseL.x)} y1={toAY(activeIk.baseL.y)} x2={toAX(activeIk.elbowL.x)} y2={toAY(activeIk.elbowL.y)} stroke={CON.paper} strokeWidth={3} />
                    <line x1={toAX(activeIk.baseR.x)} y1={toAY(activeIk.baseR.y)} x2={toAX(activeIk.elbowR.x)} y2={toAY(activeIk.elbowR.y)} stroke={CON.paper} strokeWidth={3} />
                    <line x1={toAX(activeIk.elbowL.x)} y1={toAY(activeIk.elbowL.y)} x2={toAX(activeIk.ee.x)} y2={toAY(activeIk.ee.y)} stroke={activeIk.safe ? CON.gold : CON.redBright} strokeWidth={2.4} />
                    <line x1={toAX(activeIk.elbowR.x)} y1={toAY(activeIk.elbowR.y)} x2={toAX(activeIk.ee.x)} y2={toAY(activeIk.ee.y)} stroke={activeIk.safe ? CON.gold : CON.redBright} strokeWidth={2.4} />
                    <rect x={toAX(activeIk.elbowL.x) - 4} y={toAY(activeIk.elbowL.y) - 4} width={8} height={8} fill={CON.bg} stroke={CON.paper} strokeWidth={1.6} />
                    <rect x={toAX(activeIk.elbowR.x) - 4} y={toAY(activeIk.elbowR.y) - 4} width={8} height={8} fill={CON.bg} stroke={CON.paper} strokeWidth={1.6} />
                  </g>
                )}

                {/* 三环俯视示意与 4× 放大误差矢量 */}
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
                      <circle cx={sx} cy={sy} r={Math.max(12, 26.5 * armScale)} fill="rgba(242,232,213,0.02)" stroke={isSel ? CON.gold : CON.frame} strokeWidth={isSel ? 2 : 1.1} />
                      <circle cx={sx} cy={sy} r={3} fill={CON.paperDim} />
                      <line x1={sx} y1={sy} x2={exEnd} y2={eyEnd} stroke={CON.redBright} strokeWidth={2.2} />
                      <circle cx={exEnd} cy={eyEnd} r={4} fill={CON.redBright} stroke={CON.paper} strokeWidth={1} />
                      <text
                        x={sx}
                        y={sy - Math.max(15, 31 * armScale)}
                        textAnchor="middle"
                        fill={isSel ? CON.gold : CON.paperDim}
                        fontSize={10.5}
                        fontWeight={800}
                        style={{ fontFamily: 'var(--font-sans)' }}
                      >
                        环 {i + 1}
                      </text>
                    </g>
                  );
                })}

                {/* 分隔线 */}
                <line x1={0} y1={SPLIT_Y} x2={STAGE_W} y2={SPLIT_Y} stroke={CON.gold} strokeWidth={1.6} />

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
                        fill="rgba(242,232,213,0.015)"
                        stroke={isSel ? CON.gold : CON.frame}
                        strokeWidth={isSel ? 2 : 1}
                      />
                      <text
                        x={colW * idx + 15}
                        y={botTop + 16}
                        fill={CON.paper}
                        fontSize={10.5}
                        fontWeight={800}
                        style={{ fontFamily: 'var(--font-sans)' }}
                      >
                        环{idx + 1} ({p.x >= 0 ? '+' : ''}{p.x},{p.y})
                      </text>
                      <text
                        x={colW * (idx + 1) - 15}
                        y={botTop + 16}
                        textAnchor="end"
                        fill={cSc.score > rSc.score ? CON.ok : CON.gold}
                        fontSize={10}
                        fontWeight={800}
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {rSc.score}→{cSc.score}分
                      </text>

                      {[...RING_LEVELS].reverse().map((lv) => (
                        <circle
                          key={lv.level}
                          cx={cx}
                          cy={cy}
                          r={lv.maxErrMm * pxPerMm}
                          fill={lv.level === 1 ? 'rgba(34,160,107,0.16)' : 'none'}
                          stroke={
                            lv.level === 1
                              ? CON.ok
                              : lv.level === 2
                                ? 'rgba(212,168,67,0.62)'
                                : 'rgba(242,232,213,0.22)'
                          }
                          strokeWidth={lv.level === 1 ? 1.8 : 0.9}
                        />
                      ))}
                      <line x1={cx - targetR} y1={cy} x2={cx + targetR} y2={cy} stroke={CON.axis} />
                      <line x1={cx} y1={cy - targetR} x2={cx} y2={cy + targetR} stroke={CON.axis} />

                      <line x1={rx} y1={ry} x2={gx} y2={gy} stroke={CON.ok} strokeDasharray="3 2" strokeWidth={1.3} />
                      <circle cx={gx} cy={gy} r={4.5} fill={CON.ok} stroke={CON.bg} strokeWidth={1.2} />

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
                        <circle cx={rx} cy={ry} r={13} fill="rgba(204,0,0,0.01)" />
                        <circle cx={rx} cy={ry} r={6.2} fill={CON.redBright} stroke={CON.paper} strokeWidth={1.6} />
                      </g>

                      <text
                        x={cx}
                        y={botTop + botH - 7}
                        textAnchor="middle"
                        fill={CON.paperDim}
                        fontSize={9.5}
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        实测 ({e.ex >= 0 ? '+' : ''}{e.ex.toFixed(1)},{e.ey >= 0 ? '+' : ''}{e.ey.toFixed(1)}) · 残差 {cSc.rMm.toFixed(2)}mm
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
                    <rect x={pad} y={topY} width={halfW} height={panelH} fill="none" stroke={CON.frame} strokeWidth={1.4} />
                    <text
                      x={pad + 10}
                      y={topY + 19}
                      fill={CON.gold}
                      fontSize={10.5}
                      fontWeight={800}
                      style={{ fontFamily: 'var(--font-sans)' }}
                    >
                      图像像素平面 (640×480) · {heightMode === 'high' ? '高位转盘' : '低位三环'}
                    </text>
                    <rect x={imgX} y={imgY} width={imgW} height={imgH} fill="#0b0b0b" stroke={CON.paperMuted} />
                    <line x1={imgX} y1={cyPx} x2={imgX + imgW} y2={cyPx} stroke="rgba(212,168,67,0.45)" strokeDasharray="4 4" />
                    <line x1={cxPx} y1={imgY} x2={cxPx} y2={imgY + imgH} stroke="rgba(212,168,67,0.45)" strokeDasharray="4 4" />
                    {handEyePoints.map((pt, i) => {
                      const px = imgX + pt.u * imgScale;
                      const py = imgY + pt.v * imgScale;
                      const isBad = outlierSet.has(i);
                      return (
                        <g key={`px-${pt.id}`}>
                          {isBad && <circle cx={px} cy={py} r={9.5} fill="none" stroke={CON.redBright} strokeWidth={1.6} strokeDasharray="2 2" />}
                          <circle cx={px} cy={py} r={5} fill={isBad ? CON.redBright : CON.gold} stroke={CON.bg} strokeWidth={1.2} />
                          <text
                            x={px + 8}
                            y={py + 3}
                            fill={isBad ? CON.redBright : CON.paper}
                            fontSize={9.5}
                            fontWeight={700}
                            style={{ fontFamily: 'var(--font-mono)' }}
                          >
                            #{i + 1}{isBad ? ' 坏' : ''}
                          </text>
                        </g>
                      );
                    })}
                    {handEyePoints.length === 0 && (
                      <text
                        x={imgX + imgW * 0.5}
                        y={imgY + imgH * 0.5}
                        textAnchor="middle"
                        fill={CON.paperMuted}
                        fontSize={11}
                        style={{ fontFamily: 'var(--font-sans)' }}
                      >
                        待采点或点击右侧「示范5点」
                      </text>
                    )}

                    {/* 右框：物理平面重投影对照 */}
                    <rect x={rx0} y={topY} width={halfW} height={panelH} fill="none" stroke={CON.frame} strokeWidth={1.4} />
                    <text
                      x={rx0 + 10}
                      y={topY + 19}
                      fill={CON.gold}
                      fontSize={10.5}
                      fontWeight={800}
                      style={{ fontFamily: 'var(--font-sans)' }}
                    >
                      物理平面 (mm) · {useHomography ? '3×3 透视重投影' : '4DOF 相似重投影'}
                    </text>
                    <line x1={rx0 + 12} y1={ty(0)} x2={rx0 + halfW - 12} y2={ty(0)} stroke={CON.axis} />
                    <line x1={tx(0)} y1={topY + 30} x2={tx(0)} y2={topY + panelH - 12} stroke={CON.axis} />

                    {handEyeFit.valid
                      ? activeResiduals.map((r, i) => {
                          const ax = tx(handEyeFit.dstLocal[i].x);
                          const ay = ty(handEyeFit.dstLocal[i].y);
                          const px = tx(r.predX);
                          const py = ty(r.predY);
                          const isBad = outlierSet.has(i);
                          return (
                            <g key={`re-${i}`}>
                              <line x1={ax} y1={ay} x2={px} y2={py} stroke={CON.redBright} strokeWidth={1.8} />
                              {isBad && <circle cx={ax} cy={ay} r={9.5} fill="none" stroke={CON.redBright} strokeWidth={1.5} strokeDasharray="2 2" />}
                              <circle cx={ax} cy={ay} r={5} fill={isBad ? CON.redBright : CON.paper} />
                              <circle cx={px} cy={py} r={3.6} fill={CON.ok} stroke={CON.bg} strokeWidth={0.8} />
                              <text
                                x={ax + 9}
                                y={ay - 5}
                                fill={isBad ? CON.redBright : CON.paperDim}
                                fontSize={9.5}
                                style={{ fontFamily: 'var(--font-mono)' }}
                              >
                                #{i + 1} ({r.err.toFixed(2)}mm{isBad ? '·坏' : ''})
                              </text>
                            </g>
                          );
                        })
                      : handEyePoints.map((pt, i) => (
                          <g key={`raw-${pt.id}`}>
                            <circle cx={tx(pt.x)} cy={ty(pt.y)} r={5} fill={CON.paper} />
                            <text
                              x={tx(pt.x) + 8}
                              y={ty(pt.y) - 4}
                              fill={CON.paperDim}
                              fontSize={9.5}
                              style={{ fontFamily: 'var(--font-mono)' }}
                            >
                              #{i + 1}
                            </text>
                          </g>
                        ))}
                    <text
                      x={rx0 + halfW * 0.5}
                      y={topY + panelH - 10}
                      textAnchor="middle"
                      fill={CON.paperDim}
                      fontSize={9.5}
                      style={{ fontFamily: 'var(--font-sans)' }}
                    >
                      旧纸点=实测 · 翠点=重投影 · 红线=误差 · 红虚圈=坏点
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
