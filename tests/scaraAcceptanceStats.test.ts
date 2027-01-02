import { describe, expect, it } from 'vitest';
import {
  createAcceptanceSample,
  formatAcceptanceReportText,
  summarizeAcceptanceSamples,
} from '../src/core/scaraAcceptanceStats';

describe('SCARA 闭环验靶与重复定位精度统计核心', () => {
  it('createAcceptanceSample 按 2027 环级标准准确判定 1 环、2 环与脱环', () => {
    const r1 = createAcceptanceSample({
      targetXMm: 0,
      targetYMm: 245,
      errXMm: 0.9,
      errYMm: 1.2,
      indexHint: 1,
    });
    expect(r1.radialMm).toBeCloseTo(1.5, 2);
    expect(r1.ringLevel).toBe(1);
    expect(r1.ringScore).toBe(15);

    const r2 = createAcceptanceSample({
      targetXMm: 10,
      targetYMm: 245,
      errXMm: 2.4,
      errYMm: -3.2,
      source: 'manual',
    });
    expect(r2.radialMm).toBeCloseTo(4.0, 2);
    expect(r2.ringLevel).toBe(2);
    expect(r2.ringScore).toBe(10);

    const out = createAcceptanceSample({
      targetXMm: 0,
      targetYMm: 245,
      errXMm: 20,
      errYMm: 15,
    });
    expect(out.ringLevel).toBe(0);
    expect(out.ringScore).toBe(0);
  });

  it('空样本数组返回全零且无 NaN', () => {
    const empty = summarizeAcceptanceSamples([]);
    expect(empty.count).toBe(0);
    expect(empty.rmsMm).toBe(0);
    expect(empty.repeatabilityRmsMm).toBe(0);
    expect(empty.ring1HitRatePct).toBe(0);
    expect(empty.avgScore).toBe(0);
    expect(Number.isNaN(empty.meanXMm)).toBe(false);
  });

  it('固定系统偏移 (3.0, 0) 无抖动时：总体 RMS=3.0，重复定位精度 RMS=0', () => {
    const samples = Array.from({ length: 5 }, (_, i) =>
      createAcceptanceSample({
        targetXMm: 0,
        targetYMm: 245,
        errXMm: 3.0,
        errYMm: 0.0,
        indexHint: i + 1,
      })
    );
    const summary = summarizeAcceptanceSamples(samples);
    expect(summary.count).toBe(5);
    expect(summary.meanXMm).toBeCloseTo(3.0, 2);
    expect(summary.meanYMm).toBeCloseTo(0.0, 2);
    expect(summary.rmsMm).toBeCloseTo(3.0, 2);
    expect(summary.repeatabilityRmsMm).toBeCloseTo(0.0, 2);
    expect(summary.ring1HitRatePct).toBe(0);
    expect(summary.ring2PlusHits).toBe(5);

    const report = formatAcceptanceReportText(samples, summary);
    expect(report).toContain('存在明显系统偏置');
    expect(report).toContain('重复定位精度 RMS');
  });

  it('混合命中样本正确统计 1 环命中率、均分、最大误差与中文报告', () => {
    const samples = [
      createAcceptanceSample({ targetXMm: 0, targetYMm: 245, errXMm: 0.5, errYMm: 0.5 }), // 1环 15
      createAcceptanceSample({ targetXMm: 0, targetYMm: 245, errXMm: -0.6, errYMm: 0.8 }), // 1环 15
      createAcceptanceSample({ targetXMm: 0, targetYMm: 245, errXMm: 0.0, errYMm: 1.0 }), // 1环 15
      createAcceptanceSample({ targetXMm: 0, targetYMm: 245, errXMm: 3.0, errYMm: 0.0 }), // 2环 10
    ];
    const summary = summarizeAcceptanceSamples(samples);
    expect(summary.ring1Hits).toBe(3);
    expect(summary.ring1HitRatePct).toBeCloseTo(75.0, 2);
    expect(summary.ring2PlusHits).toBe(4);
    expect(summary.maxRadialMm).toBeCloseTo(3.0, 2);
    expect(summary.totalScore).toBe(55);
    expect(summary.avgScore).toBeCloseTo(13.75, 2);

    const report = formatAcceptanceReportText(samples, summary);
    expect(report).toContain('SCARA 闭环验靶报告');
    expect(report).toContain('75.0%');
    expect(report).toContain('1环(15分)');
    expect(report).toContain('2环(10分)');
  });
});
