import React, { useMemo, useRef, useState } from 'react';
import {
  HandEyeFitResult,
  HandEyePoint,
  RING_LEVELS,
  RingErrorInput,
  ThreeRingAnalysisResult,
} from '../../core/scaraCalibration';

interface ScaraCalibStageProps {
  subMode: 'rings' | 'handeye';
  ringErrors: RingErrorInput[];
  onChangeRingError: (idx: 0 | 1 | 2, ex: number, ey: number) => void;
  ringAnalysis: ThreeRingAnalysisResult;
  heightMode: 'high' | 'low';
  handEyePoints: HandEyePoint[];
  handEyeFit: HandEyeFitResult;
}

const STAGE_W = 660;
const STAGE_H = 380;
const RING_PLOT_R_MM = 24;
const RING_CX = [125, 330, 535] as const;
const RING_CY = 200;
const RING_PX_PER_MM = 3.55;

/**
 * 左侧高清标定大画布（与右侧「标定归因」页签联动切换）
 * - 三环归因模式：3 组 1:1 靶心放大特写，支持鼠标/触控直接拖拽红点实时反算双模型与 45 分得分
 * - 多点手眼模式：展示采样点机械臂坐标分布与放大 8× 重投影误差箭头
 */
export const ScaraCalibStage: React.FC<ScaraCalibStageProps> = ({
  subMode,
  ringErrors,
  onChangeRingError,
  ringAnalysis,
  heightMode,
  handEyePoints,
  handEyeFit,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [draggingIdx, setDraggingIdx] = useState<0 | 1 | 2 | null>(null);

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
    const rawEx = (pt.x - RING_CX[idx]) / RING_PX_PER_MM;
    const rawEy = (RING_CY - pt.y) / RING_PX_PER_MM;
    const clamp = (v: number) => Math.max(-RING_PLOT_R_MM, Math.min(RING_PLOT_R_MM, v));
    onChangeRingError(idx, Number(clamp(rawEx).toFixed(2)), Number(clamp(rawEy).toFixed(2)));
  };

  const handEyeBounds = useMemo(() => {
    if (handEyePoints.length === 0) {
      return { cx: 0, cy: 200, spanX: 300, spanY: 200 };
    }
    const xs = handEyePoints.map((p) => p.x);
    const ys = handEyePoints.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    return {
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      spanX: Math.max(80, (maxX - minX) * 1.45),
      spanY: Math.max(60, (maxY - minY) * 1.55),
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
            {subMode === 'rings' ? 'CALIB RINGS' : 'HAND-EYE'}
          </span>
          <span className="text-xs font-black truncate tracking-wide">
            {subMode === 'rings'
              ? '三环落点靶心特写（拖拽红点实时拟合刚体 / 电机零点双模型）'
              : `${heightMode === 'high' ? '高位 (转盘)' : '低位 (圆环/码垛)'} 多点手眼标定与重投影误差`}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 font-mono-num text-[10px] font-black">
          {subMode === 'rings' ? (
            <>
              <span
                className="px-1.5 py-0.5 border"
                style={{ borderColor: severityColor, color: severityColor }}
              >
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
              {handEyeFit.valid ? `RMS ${handEyeFit.rms.toFixed(3)} mm` : '待采满 ≥3 点'}
            </span>
          )}
        </div>
      </div>

      {/* 主画布 */}
      <div className="flex-1 min-h-0 p-2.5 flex flex-col overflow-hidden">
        <div
          className="flex-1 min-h-0 border-[3px] relative overflow-hidden flex items-center justify-center"
          style={{
            backgroundColor: '#141414',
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
            {/* 细网格底纹 */}
            {Array.from({ length: 12 }).map((_, i) => (
              <line
                key={`vg-${i}`}
                x1={(i + 1) * (STAGE_W / 13)}
                y1={0}
                x2={(i + 1) * (STAGE_W / 13)}
                y2={STAGE_H}
                stroke="rgba(242,232,213,0.05)"
                strokeWidth={1}
              />
            ))}
            {Array.from({ length: 7 }).map((_, i) => (
              <line
                key={`hg-${i}`}
                x1={0}
                y1={(i + 1) * (STAGE_H / 8)}
                x2={STAGE_W}
                y2={(i + 1) * (STAGE_H / 8)}
                stroke="rgba(242,232,213,0.05)"
                strokeWidth={1}
              />
            ))}

            {subMode === 'rings' ? (
              <>
                {([0, 1, 2] as const).map((idx) => {
                  const cx = RING_CX[idx];
                  const cy = RING_CY;
                  const err = ringErrors[idx] ?? { ex: 0, ey: 0 };
                  const rawScore = ringAnalysis.rawScores[idx];
                  const compErr = ringAnalysis.compErrors[idx] ?? { ex: 0, ey: 0 };
                  const compScore = ringAnalysis.compScores[idx];
                  const rx = cx + err.ex * RING_PX_PER_MM;
                  const ry = cy - err.ey * RING_PX_PER_MM;
                  const gx = cx + compErr.ex * RING_PX_PER_MM;
                  const gy = cy - compErr.ey * RING_PX_PER_MM;

                  return (
                    <g key={idx}>
                      {/* 标题栏 */}
                      <text
                        x={cx}
                        y={62}
                        textAnchor="middle"
                        fill="#f2e8d5"
                        fontSize={14}
                        fontWeight={900}
                        fontFamily="sans-serif"
                      >
                        {ringAnalysis.nominal[idx].label}
                      </text>
                      <text
                        x={cx}
                        y={80}
                        textAnchor="middle"
                        fill="rgba(242,232,213,0.55)"
                        fontSize={10}
                        fontFamily="monospace"
                      >
                        名义 ({ringAnalysis.nominal[idx].x}, {ringAnalysis.nominal[idx].y}) mm
                      </text>

                      {/* 6 环同心靶圈 */}
                      {[...RING_LEVELS].reverse().map((lv) => (
                        <circle
                          key={lv.level}
                          cx={cx}
                          cy={cy}
                          r={lv.maxErrMm * RING_PX_PER_MM}
                          fill={lv.level === 1 ? 'rgba(34,160,107,0.16)' : 'rgba(242,232,213,0.02)'}
                          stroke={lv.level === 1 ? '#22a06b' : 'rgba(242,232,213,0.18)'}
                          strokeWidth={lv.level === 1 ? 1.8 : 0.9}
                          strokeDasharray={lv.level === 1 ? undefined : '2 2'}
                        />
                      ))}

                      {/* 十字轴 */}
                      <line x1={cx - 88} y1={cy} x2={cx + 88} y2={cy} stroke="rgba(242,232,213,0.18)" strokeWidth={1} />
                      <line x1={cx} y1={cy - 88} x2={cx} y2={cy + 88} stroke="rgba(242,232,213,0.18)" strokeWidth={1} />

                      {/* 补偿前 -> 补偿后虚线矢量 */}
                      <line
                        x1={rx}
                        y1={ry}
                        x2={gx}
                        y2={gy}
                        stroke="rgba(255,209,102,0.75)"
                        strokeDasharray="3 2"
                        strokeWidth={1.3}
                      />

                      {/* 补偿后绿点 */}
                      <circle cx={gx} cy={gy} r={5.5} fill="#4ade80" stroke="#141414" strokeWidth={1.5} />

                      {/* 实测可拖拽红点 */}
                      <g
                        className="cursor-grab active:cursor-grabbing"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
                          setDraggingIdx(idx);
                          applyDrag(idx, e.clientX, e.clientY);
                        }}
                      >
                        <circle cx={rx} cy={ry} r={14} fill="rgba(204,0,0,0.01)" />
                        <circle cx={rx} cy={ry} r={7.5} fill="#ff3b30" stroke="#ffd166" strokeWidth={2} />
                      </g>

                      {/* 底部单环读数 */}
                      <text
                        x={cx}
                        y={318}
                        textAnchor="middle"
                        fill="#ff6b6b"
                        fontSize={10.5}
                        fontWeight={700}
                        fontFamily="monospace"
                      >
                        实测 ({err.ex >= 0 ? '+' : ''}{err.ex.toFixed(1)}, {err.ey >= 0 ? '+' : ''}{err.ey.toFixed(1)}) · {rawScore.label} {rawScore.score}分
                      </text>
                      <text
                        x={cx}
                        y={337}
                        textAnchor="middle"
                        fill="#4ade80"
                        fontSize={10.5}
                        fontWeight={700}
                        fontFamily="monospace"
                      >
                        补偿后 r={compScore.rMm.toFixed(2)}mm · {compScore.label} {compScore.score}分
                      </text>
                    </g>
                  );
                })}

                {/* 底部图例 */}
                <g transform="translate(185, 360)">
                  <circle cx={0} cy={-3} r={4.5} fill="#ff3b30" stroke="#ffd166" strokeWidth={1.2} />
                  <text x={10} y={0} fill="#f2e8d5" fontSize={10} fontFamily="sans-serif">实测落点（拖拽调整）</text>
                  <circle cx={145} cy={-3} r={4} fill="#4ade80" />
                  <text x={155} y={0} fill="#f2e8d5" fontSize={10} fontFamily="sans-serif">当前模型补偿后预测</text>
                  <text x={270} y={0} fill="#22a06b" fontSize={10} fontFamily="monospace">绿圈 = 1环(±1.5mm)</text>
                </g>
              </>
            ) : (
              <>
                {(() => {
                  const padX = 76;
                  const padY = 58;
                  const plotW = STAGE_W - padX * 2;
                  const plotH = STAGE_H - padY * 2;
                  const scale = Math.min(plotW / handEyeBounds.spanX, plotH / handEyeBounds.spanY);
                  const tx = (x: number) => STAGE_W * 0.5 + (x - handEyeBounds.cx) * scale;
                  const ty = (y: number) => STAGE_H * 0.5 - (y - handEyeBounds.cy) * scale;

                  if (handEyePoints.length === 0) {
                    return (
                      <text x={STAGE_W * 0.5} y={STAGE_H * 0.5} textAnchor="middle" fill="#d4a843" fontSize={14} fontWeight={900}>
                        请在右侧点击「+ 采当前实机点」或手动录入 ≥3 组不共线标定点
                      </text>
                    );
                  }

                  return (
                    <>
                      {/* 坐标十字参考线 */}
                      <line x1={padX} y1={STAGE_H * 0.5} x2={STAGE_W - padX} y2={STAGE_H * 0.5} stroke="rgba(242,232,213,0.16)" />
                      <line x1={STAGE_W * 0.5} y1={padY} x2={STAGE_W * 0.5} y2={STAGE_H - padY} stroke="rgba(242,232,213,0.16)" />

                      {handEyePoints.map((pt, idx) => {
                        const sx = tx(pt.x);
                        const sy = ty(pt.y);
                        const res = handEyeFit.valid ? handEyeFit.residuals[idx] : null;
                        // 重投影误差放大 8× 可视化矢量
                        const ex = res ? tx(pt.x - res.rx * 8) : sx;
                        const ey = res ? ty(pt.y - res.ry * 8) : sy;
                        return (
                          <g key={pt.id}>
                            {res && (
                              <line x1={sx} y1={sy} x2={ex} y2={ey} stroke="#ffd166" strokeWidth={2} />
                            )}
                            <circle cx={sx} cy={sy} r={7} fill="#38bdf8" stroke="#141414" strokeWidth={1.6} />
                            <text x={sx} y={sy + 3} textAnchor="middle" fill="#141414" fontSize={8.5} fontWeight={900} fontFamily="monospace">
                              {idx + 1}
                            </text>
                            <text x={sx + 10} y={sy - 6} fill="#f2e8d5" fontSize={9.5} fontFamily="monospace">
                              ({pt.x.toFixed(1)}, {pt.y.toFixed(1)})
                            </text>
                            {res && (
                              <text x={sx + 10} y={sy + 7} fill={res.err <= 0.5 ? '#4ade80' : '#ffd166'} fontSize={9} fontFamily="monospace">
                                err={res.err.toFixed(2)}mm
                              </text>
                            )}
                          </g>
                        );
                      })}
                      <text x={STAGE_W * 0.5} y={STAGE_H - 18} textAnchor="middle" fill="rgba(242,232,213,0.68)" fontSize={10} fontFamily="monospace">
                        黄线 = 8× 放大重投影残差矢量 · 标定系为 SCARA 基座 XY (mm)
                      </text>
                    </>
                  );
                })()}
              </>
            )}
          </svg>
        </div>
      </div>
    </section>
  );
};

export default ScaraCalibStage;
