import { describe, expect, it } from 'vitest';
import {
  analyzeLabColorConflicts,
  BUILTIN_VISION_PRESETS,
  cloneLabColors,
  createVisionPreset,
  DEFAULT_SIX_COLORS_LAB,
  rgbToHex,
  rgbToOpenCvLab,
} from '../src/core/visionTuningTools';

describe('visionTuningTools: LAB转换、6色串扰体检与光照预设档案', () => {
  it('rgbToOpenCvLab 对黑/白/红/蓝基准色转换准确', () => {
    const black = rgbToOpenCvLab(0, 0, 0);
    expect(black[0]).toBe(0);
    expect(black[1]).toBe(128);
    expect(black[2]).toBe(128);

    const white = rgbToOpenCvLab(255, 255, 255);
    expect(white[0]).toBe(255);
    expect(white[1]).toBe(128);
    expect(white[2]).toBe(128);

    const red = rgbToOpenCvLab(255, 0, 0);
    expect(red[1]).toBeGreaterThan(190); // 强 +a 偏红

    const blue = rgbToOpenCvLab(0, 0, 255);
    expect(blue[2]).toBeLessThan(60); // 强 -b 偏蓝
    expect(rgbToHex(255, 16, 0)).toBe('#ff1000');
  });

  it('DEFAULT_SIX_COLORS_LAB 六色齐全且 15 对通道零串扰', () => {
    const report = analyzeLabColorConflicts(DEFAULT_SIX_COLORS_LAB);
    expect(report.totalColors).toBe(6);
    expect(report.missingSixColors).toHaveLength(0);
    expect(report.conflicts).toHaveLength(0);
    expect(report.ok).toBe(true);
  });

  it('人为制造红↔黄通道重叠后精准检出冲突并给出分离建议', () => {
    const polluted = cloneLabColors(DEFAULT_SIX_COLORS_LAB);
    polluted.yellow_cube = { lower: [80, 145, 140], upper: [240, 185, 220] };
    const report = analyzeLabColorConflicts(polluted);
    expect(report.ok).toBe(false);
    expect(report.conflicts.some((c) => c.colorA === 'red_cube' && c.colorB === 'yellow_cube')).toBe(true);
    const pair = report.conflicts.find((c) => c.colorA === 'red_cube' && c.colorB === 'yellow_cube')!;
    expect(pair.overlapRatio).toBeGreaterThan(0.15);
    expect(pair.severity).toBe('high');
    expect(pair.suggestion).toContain('通道');
  });

  it('内置 3 套光照预设齐全且 createVisionPreset 可独立深拷贝快照', () => {
    expect(BUILTIN_VISION_PRESETS).toHaveLength(3);
    const base = BUILTIN_VISION_PRESETS[0];
    const custom = createVisionPreset('决赛南馆', {
      isp: base.isp,
      colors: base.colors,
      ring: base.ring,
      height_mode: 'low',
      t_lead_ms: 260,
    });
    custom.colors.red_cube.lower[0] = 99;
    expect(base.colors.red_cube.lower[0]).not.toBe(99);
    expect(custom.name).toBe('决赛南馆');
    expect(custom.builtin).toBe(false);
  });
});
