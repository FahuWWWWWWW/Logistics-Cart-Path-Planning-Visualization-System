/**
 * 2.1 并联 SCARA 视觉 → 机械臂闭环验靶与重复定位精度统计核心
 * - 零 DOM / React 依赖，直接复用 scaraCalibration.ts 的 evalRingScore
 * - 区分「总体均方根误差 rmsMm」与「去系统偏置重复定位精度 repeatabilityRmsMm」
 */

import { evalRingScore } from './scaraCalibration';

export const SCARA_ACCEPTANCE_STORAGE_KEY = 'gc2027_scara_acceptance_v1';
export const MAX_ACCEPTANCE_SAMPLES = 50;

export interface ScaraAcceptanceSample {
  id: string;
  ts: number;
  label: string;
  source: 'vision' | 'manual';
  targetXMm: number;
  targetYMm: number;
  errXMm: number;
  errYMm: number;
  radialMm: number;
  ringLevel: number; // 1..6, 0=脱环
  ringScore: number; // 15 / 10 / 7 / 5 / 3 / 1 / 0
}

export interface ScaraAcceptanceSummary {
  count: number;
  meanXMm: number;
  meanYMm: number;
  meanRadialMm: number;
  /** 总体均方根误差 sqrt(mean(ex² + ey²)) */
  rmsMm: number;
  /** 去系统均值偏置后的重复定位精度 sqrt(mean((ex - meanX)² + (ey - meanY)²)) */
  repeatabilityRmsMm: number;
  maxRadialMm: number;
  ring1Hits: number;
  ring1HitRatePct: number;
  ring2PlusHits: number;
  avgScore: number;
  totalScore: number;
}

const r2 = (n: number): number => Number((Number.isFinite(n) ? n : 0).toFixed(2));

/**
 * 创建一条标准化的验靶采样记录，并自动计算径向偏差与环级得分
 */
export function createAcceptanceSample(input: {
  label?: string;
  source?: 'vision' | 'manual';
  targetXMm: number;
  targetYMm: number;
  errXMm: number;
  errYMm: number;
  indexHint?: number;
  ts?: number;
}): ScaraAcceptanceSample {
  const errXMm = r2(input.errXMm);
  const errYMm = r2(input.errYMm);
  const targetXMm = r2(input.targetXMm);
  const targetYMm = r2(input.targetYMm);
  const ts = input.ts ?? Date.now();
  const ring = evalRingScore(errXMm, errYMm);
  const source = input.source ?? 'vision';
  const seq = input.indexHint !== undefined ? `#${input.indexHint}` : '';
  const defaultLabel = source === 'vision' ? `视觉验靶${seq}` : `手录验靶${seq}`;

  return {
    id: `${ts}-${Math.random().toString(36).slice(2, 7)}`,
    ts,
    label: (input.label ?? '').trim() || defaultLabel,
    source,
    targetXMm,
    targetYMm,
    errXMm,
    errYMm,
    radialMm: r2(ring.rMm),
    ringLevel: ring.level,
    ringScore: ring.score,
  };
}

/**
 * 汇总多组验靶记录的均值偏置、总体 RMS、重复定位精度与 1 环命中率
 */
export function summarizeAcceptanceSamples(
  samples: readonly ScaraAcceptanceSample[]
): ScaraAcceptanceSummary {
  const count = samples.length;
  if (count === 0) {
    return {
      count: 0,
      meanXMm: 0,
      meanYMm: 0,
      meanRadialMm: 0,
      rmsMm: 0,
      repeatabilityRmsMm: 0,
      maxRadialMm: 0,
      ring1Hits: 0,
      ring1HitRatePct: 0,
      ring2PlusHits: 0,
      avgScore: 0,
      totalScore: 0,
    };
  }

  let sumX = 0;
  let sumY = 0;
  let sumR = 0;
  let sumSq = 0;
  let maxRadialMm = 0;
  let ring1Hits = 0;
  let ring2PlusHits = 0;
  let totalScore = 0;

  for (const s of samples) {
    sumX += s.errXMm;
    sumY += s.errYMm;
    const r = Math.hypot(s.errXMm, s.errYMm);
    sumR += r;
    sumSq += s.errXMm * s.errXMm + s.errYMm * s.errYMm;
    if (r > maxRadialMm) maxRadialMm = r;
    if (s.ringLevel === 1) ring1Hits += 1;
    if (s.ringLevel === 1 || s.ringLevel === 2) ring2PlusHits += 1;
    totalScore += s.ringScore;
  }

  const meanX = sumX / count;
  const meanY = sumY / count;
  let sumCenteredSq = 0;
  for (const s of samples) {
    const dx = s.errXMm - meanX;
    const dy = s.errYMm - meanY;
    sumCenteredSq += dx * dx + dy * dy;
  }

  return {
    count,
    meanXMm: r2(meanX),
    meanYMm: r2(meanY),
    meanRadialMm: r2(sumR / count),
    rmsMm: r2(Math.sqrt(sumSq / count)),
    repeatabilityRmsMm: r2(Math.sqrt(sumCenteredSq / count)),
    maxRadialMm: r2(maxRadialMm),
    ring1Hits,
    ring1HitRatePct: r2((ring1Hits / count) * 100),
    ring2PlusHits,
    avgScore: r2(totalScore / count),
    totalScore,
  };
}

/**
 * 生成可一键复制的中文闭环验靶统计报告
 */
export function formatAcceptanceReportText(
  samples: readonly ScaraAcceptanceSample[],
  summary: ScaraAcceptanceSummary
): string {
  if (samples.length === 0 || summary.count === 0) {
    return '【SCARA 闭环验靶报告】暂无有效验靶记录。';
  }
  const sysShift = Math.hypot(summary.meanXMm, summary.meanYMm);
  const verdict =
    summary.repeatabilityRmsMm <= 1.2 && sysShift >= 2.0
      ? '机构重复精度达标，但存在明显系统偏置，建议校准手眼外参或零偏'
      : summary.ring1HitRatePct >= 80
        ? '1环命中率稳定，具备上场验收条件'
        : summary.repeatabilityRmsMm > 2.0
          ? '重复离散偏大，建议排查齿隙、皮带张力或视觉曝光抖动'
          : '精度接近赛场线，建议再补标定并复测 5~10 次';

  const lines = [
    `【SCARA 闭环验靶报告】样本数: ${summary.count} 次`,
    `- 1环命中率(≤1.5mm): ${summary.ring1HitRatePct.toFixed(1)}% (${summary.ring1Hits}/${summary.count}) · 2环及以上: ${summary.ring2PlusHits}/${summary.count}`,
    `- 均值偏差: (${summary.meanXMm >= 0 ? '+' : ''}${summary.meanXMm.toFixed(2)}, ${summary.meanYMm >= 0 ? '+' : ''}${summary.meanYMm.toFixed(2)}) mm`,
    `- 总体 RMS: ±${summary.rmsMm.toFixed(2)} mm · 重复定位精度 RMS: ±${summary.repeatabilityRmsMm.toFixed(2)} mm · 最大偏差: ${summary.maxRadialMm.toFixed(2)} mm`,
    `- 平均分: ${summary.avgScore.toFixed(2)} / 15 分 · 总分: ${summary.totalScore}`,
    `- 结论建议: ${verdict}`,
    `明细（最近 ${Math.min(samples.length, 10)} 条）:`,
  ];

  const recent = samples.slice(-10);
  for (const s of recent) {
    const ringTag = s.ringLevel > 0 ? `${s.ringLevel}环(${s.ringScore}分)` : '脱环(0分)';
    lines.push(
      `  · ${s.label} [${s.source === 'vision' ? '视觉' : '手录'}] (${s.errXMm >= 0 ? '+' : ''}${s.errXMm.toFixed(2)}, ${s.errYMm >= 0 ? '+' : ''}${s.errYMm.toFixed(2)})mm r=${s.radialMm.toFixed(2)}mm → ${ringTag}`
    );
  }
  return lines.join('\n');
}

export function loadAcceptanceSamples(): ScaraAcceptanceSample[] {
  try {
    const raw = window.localStorage.getItem(SCARA_ACCEPTANCE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (item): item is ScaraAcceptanceSample =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        Number.isFinite(item.errXMm) &&
        Number.isFinite(item.errYMm)
    );
    return valid.length > MAX_ACCEPTANCE_SAMPLES
      ? valid.slice(valid.length - MAX_ACCEPTANCE_SAMPLES)
      : valid;
  } catch {
    return [];
  }
}

export function saveAcceptanceSamples(samples: readonly ScaraAcceptanceSample[]): void {
  try {
    const trimmed =
      samples.length > MAX_ACCEPTANCE_SAMPLES
        ? samples.slice(samples.length - MAX_ACCEPTANCE_SAMPLES)
        : samples;
    window.localStorage.setItem(SCARA_ACCEPTANCE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // 忽略无痕/配额异常
  }
}
