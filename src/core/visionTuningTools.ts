/**
 * 2027 工创赛视觉调参核心工具箱（纯数学 / 预设管理，零 DOM / React 依赖）
 * - 默认 6 色零重叠 OpenCV-LAB 模板
 * - 精确 sRGB → OpenCV 8-bit CIELAB 色彩空间转换（供离线静态图实时掩膜与吸管复用）
 * - 6 色 3D LAB 通道重叠串扰体检
 * - 多场景光照预设档案（ISP + 6 色 LAB + 圆环 + 工况 + t_lead）localStorage 持久化
 */

import type {
  CameraIspParams,
  LabColorRange,
  RingDetectorParams,
  VisionHeightMode,
} from './visionClient';

export const SIX_COLOR_KEYS = [
  'red_cube',
  'yellow_cube',
  'blue_cube',
  'green_cube',
  'black_cube',
  'cyan_cube',
] as const;

export const VISION_COLOR_CN_LABELS: Record<string, string> = {
  red_cube: '红块',
  yellow_cube: '黄块',
  blue_cube: '蓝块',
  green_cube: '绿块',
  black_cube: '黑块',
  cyan_cube: '浅蓝',
};

/** 2027 六色默认 OpenCV-LAB 模板（15 对两两严格零重叠，兼容离线直调与一键补齐） */
export const DEFAULT_SIX_COLORS_LAB: Record<string, LabColorRange> = {
  red_cube: { lower: [30, 160, 125], upper: [235, 220, 210] },
  yellow_cube: { lower: [110, 108, 160], upper: [250, 152, 240] },
  blue_cube: { lower: [65, 118, 30], upper: [220, 158, 106] },
  green_cube: { lower: [55, 45, 130], upper: [220, 106, 195] },
  black_cube: { lower: [0, 112, 112], upper: [60, 144, 144] },
  cyan_cube: { lower: [95, 70, 80], upper: [235, 114, 124] },
};

export function cloneLabColors(src: Record<string, LabColorRange>): Record<string, LabColorRange> {
  const out: Record<string, LabColorRange> = {};
  for (const [k, v] of Object.entries(src)) {
    out[k] = {
      lower: [v.lower[0], v.lower[1], v.lower[2]],
      upper: [v.upper[0], v.upper[1], v.upper[2]],
    };
  }
  return out;
}

const clamp255 = (n: number) => (n < 0 ? 0 : n > 255 ? 255 : Math.round(n));

export function rgbToHex(r: number, g: number, b: number): string {
  const hex = (v: number) => clamp255(v).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/**
 * 标准 sRGB (0..255) → D65 XYZ → OpenCV uint8 CIELAB (L: 0..255, A: 0..255, B: 0..255)
 * 严格对齐 OpenCV cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB) 量化口径
 */
export function rgbToOpenCvLab(r: number, g: number, b: number): [number, number, number] {
  const srgbToLin = (u: number) => {
    const c = u / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const rl = srgbToLin(r);
  const gl = srgbToLin(g);
  const bl = srgbToLin(b);

  // sRGB → XYZ (D65)
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  const lStar = 116 * fy - 16;
  const aStar = 500 * (fx - fy);
  const bStar = 200 * (fy - fz);

  return [clamp255(lStar * 2.55), clamp255(aStar + 128), clamp255(bStar + 128)];
}

export interface LabColorConflict {
  colorA: string;
  colorB: string;
  overlapRatio: number; // 交集体积 / 较小盒子体积 ∈ (0, 1]
  severity: 'high' | 'warn';
  channelOverlaps: [number, number, number];
  suggestion: string;
}

export interface LabConflictReport {
  totalColors: number;
  missingSixColors: string[];
  conflicts: LabColorConflict[];
  ok: boolean;
}

const CHANNEL_NAMES: ReadonlyArray<string> = ['L', 'A', 'B'];

export function getColorDisplayName(key: string): string {
  return VISION_COLOR_CN_LABELS[key] ?? key;
}

/** 6 色 LAB 通道重叠串扰体检：两两计算 3D 阈值盒交集体积并给出分离通道建议 */
export function analyzeLabColorConflicts(colors: Record<string, LabColorRange>): LabConflictReport {
  const keys = Object.keys(colors);
  const missingSixColors = SIX_COLOR_KEYS.filter((k) => !(k in colors));
  const conflicts: LabColorConflict[] = [];

  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const kA = keys[i];
      const kB = keys[j];
      const a = colors[kA];
      const b = colors[kB];

      const ox = Math.max(0, Math.min(a.upper[0], b.upper[0]) - Math.max(a.lower[0], b.lower[0]) + 1);
      const oy = Math.max(0, Math.min(a.upper[1], b.upper[1]) - Math.max(a.lower[1], b.lower[1]) + 1);
      const oz = Math.max(0, Math.min(a.upper[2], b.upper[2]) - Math.max(a.lower[2], b.lower[2]) + 1);
      const interVol = ox * oy * oz;
      if (interVol <= 0) continue;

      const volA =
        Math.max(1, a.upper[0] - a.lower[0] + 1) *
        Math.max(1, a.upper[1] - a.lower[1] + 1) *
        Math.max(1, a.upper[2] - a.lower[2] + 1);
      const volB =
        Math.max(1, b.upper[0] - b.lower[0] + 1) *
        Math.max(1, b.upper[1] - b.lower[1] + 1) *
        Math.max(1, b.upper[2] - b.lower[2] + 1);
      const overlapRatio = interVol / Math.max(1, Math.min(volA, volB));
      if (overlapRatio < 0.005) continue;

      // 优先推荐在重叠宽度相对最窄的通道上收窄，最快断开串扰
      const spans: [number, number, number] = [ox, oy, oz];
      let bestCh = 1;
      let minSpan = spans[1];
      for (const ch of [0, 2, 1]) {
        if (spans[ch] < minSpan) {
          minSpan = spans[ch];
          bestCh = ch;
        }
      }

      conflicts.push({
        colorA: kA,
        colorB: kB,
        overlapRatio,
        severity: overlapRatio >= 0.15 ? 'high' : 'warn',
        channelOverlaps: spans,
        suggestion: `建议优先收窄 ${CHANNEL_NAMES[bestCh]} 通道 (重叠 ${minSpan})`,
      });
    }
  }

  conflicts.sort((x, y) => y.overlapRatio - x.overlapRatio);
  return {
    totalColors: keys.length,
    missingSixColors,
    conflicts,
    ok: conflicts.length === 0 && missingSixColors.length === 0,
  };
}

export interface VisionScenePreset {
  id: string;
  name: string;
  builtin?: boolean;
  updatedAt: string;
  isp: CameraIspParams;
  colors: Record<string, LabColorRange>;
  ring: RingDetectorParams;
  height_mode: VisionHeightMode;
  t_lead_ms: number;
}

const shiftL = (
  src: Record<string, LabColorRange>,
  deltaL: number
): Record<string, LabColorRange> => {
  const out = cloneLabColors(src);
  for (const r of Object.values(out)) {
    r.lower[0] = clamp255(r.lower[0] + deltaL);
    r.upper[0] = clamp255(r.upper[0] + deltaL);
  }
  return out;
};

/** 3 套内置赛场光照预设（1 秒热切、调崩可秒回退） */
export const BUILTIN_VISION_PRESETS: VisionScenePreset[] = [
  {
    id: '__preset_lab_std',
    name: '实验室标准光',
    builtin: true,
    updatedAt: '2027-01-01',
    isp: {
      auto_exposure: false,
      exposure: -6,
      auto_wb: false,
      wb_temp: 4600,
      gain: 10,
      anti_flicker_50hz: true,
    },
    colors: cloneLabColors(DEFAULT_SIX_COLORS_LAB),
    ring: { block_size: 25, c_val: -3, min_area: 1611, min_circularity: 0.87 },
    height_mode: 'high',
    t_lead_ms: 280,
  },
  {
    id: '__preset_venue_bright',
    name: '赛场强顶灯 (防过曝)',
    builtin: true,
    updatedAt: '2027-01-01',
    isp: {
      auto_exposure: false,
      exposure: -8,
      auto_wb: false,
      wb_temp: 5200,
      gain: 0,
      anti_flicker_50hz: true,
    },
    colors: shiftL(DEFAULT_SIX_COLORS_LAB, 12),
    ring: { block_size: 29, c_val: -2, min_area: 1500, min_circularity: 0.84 },
    height_mode: 'high',
    t_lead_ms: 280,
  },
  {
    id: '__preset_dim_shadow',
    name: '偏暗阴影兜底',
    builtin: true,
    updatedAt: '2027-01-01',
    isp: {
      auto_exposure: false,
      exposure: -4,
      auto_wb: false,
      wb_temp: 4200,
      gain: 28,
      anti_flicker_50hz: true,
    },
    colors: shiftL(DEFAULT_SIX_COLORS_LAB, -16),
    ring: { block_size: 23, c_val: -4, min_area: 1400, min_circularity: 0.8 },
    height_mode: 'high',
    t_lead_ms: 280,
  },
];

const VISION_PRESETS_STORAGE_KEY = 'gc2027_vision_presets_v1';

export function createVisionPreset(
  name: string,
  snap: Omit<VisionScenePreset, 'id' | 'name' | 'updatedAt' | 'builtin'>
): VisionScenePreset {
  return {
    id: `vpreset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || '自定义光照预设',
    builtin: false,
    updatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    isp: { ...snap.isp },
    colors: cloneLabColors(snap.colors),
    ring: { ...snap.ring },
    height_mode: snap.height_mode,
    t_lead_ms: snap.t_lead_ms,
  };
}

export function loadCustomVisionPresets(): VisionScenePreset[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(VISION_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p): p is VisionScenePreset => Boolean(p && typeof p.id === 'string' && typeof p.name === 'string' && p.colors))
      .map((p) => ({
        ...p,
        builtin: false,
        colors: cloneLabColors(p.colors),
      }));
  } catch {
    return [];
  }
}

export function saveCustomVisionPresets(list: VisionScenePreset[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(VISION_PRESETS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // 忽略配额或隐私模式异常
  }
}
