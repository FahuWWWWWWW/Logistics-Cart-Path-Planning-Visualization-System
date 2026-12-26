import { PresetAction, RouteSegmentConfig } from '../types';

export const SCARA_MANIFEST_SCHEMA_VERSION = 'scara-actions-v1' as const;
export const SCARA_MANIFEST_STORAGE_KEY = 'gc2027_scara_actions_manifest_v1';
export const SCARA_DWELL_SAFETY_MARGIN_MS = 200;

export type ScaraGripperOp = 'NONE' | 'GRAB' | 'RELEASE' | string;

export interface ScaraManifestWaypoint {
  step: number;
  x_mm: number;
  y_mm: number;
  z_mm: number;
  dwell_s: number;
  gripper: ScaraGripperOp;
}

export interface ScaraManifestAction {
  index: number;
  name: string;
  presetSlot: number;
  presetAction: PresetAction;
  branch: string;
  vmaxMmps: number;
  amaxMmps2: number;
  stepCount: number;
  estDurationMs: number;
  recommendedDwellMs: number;
  waypoints: ScaraManifestWaypoint[];
}

export interface ScaraActionsManifest {
  schemaVersion: typeof SCARA_MANIFEST_SCHEMA_VERSION;
  generatedAt: string;
  robotModel: string;
  actions: ScaraManifestAction[];
}

export interface ScaraActionMatch {
  action: ScaraManifestAction;
  matchKind: 'exact' | 'fallback';
  matchedFrom?: PresetAction;
}

export interface DwellBackfillItem {
  segIdx: number;
  segId: string;
  segName: string;
  oldDwellMs: number;
  newDwellMs: number;
  actionName: string;
  matchKind: 'exact' | 'fallback';
}

export interface DwellBackfillPlan {
  updates: DwellBackfillItem[];
  matchedSegCount: number;
  oldTotalDwellMs: number;
  newTotalDwellMs: number;
  deltaDwellMs: number;
}

const VALID_PRESET_ACTIONS = new Set<PresetAction>([
  'PRESET_ACT_NONE',
  'PRESET_ACT_SCAN_QR',
  'PRESET_ACT_GRAB_BATCH1',
  'PRESET_ACT_PLACE_ROUGH_BATCH1',
  'PRESET_ACT_PLACE_TEMP_BATCH1',
  'PRESET_ACT_GRAB_BATCH2',
  'PRESET_ACT_PLACE_ROUGH_BATCH2',
  'PRESET_ACT_PLACE_TEMP_BATCH2',
  'PRESET_ACT_RETURN_PARK',
]);

/** 同类型回退优先级（当某批次/工位未单独导出动作组时可选复用同型动作） */
const SAME_TYPE_FALLBACKS: Partial<Record<PresetAction, PresetAction[]>> = {
  PRESET_ACT_GRAB_BATCH2: ['PRESET_ACT_GRAB_BATCH1'],
  PRESET_ACT_GRAB_BATCH1: ['PRESET_ACT_GRAB_BATCH2'],
  PRESET_ACT_PLACE_ROUGH_BATCH2: ['PRESET_ACT_PLACE_ROUGH_BATCH1'],
  PRESET_ACT_PLACE_ROUGH_BATCH1: ['PRESET_ACT_PLACE_ROUGH_BATCH2'],
  PRESET_ACT_PLACE_TEMP_BATCH2: ['PRESET_ACT_PLACE_TEMP_BATCH1', 'PRESET_ACT_PLACE_ROUGH_BATCH2', 'PRESET_ACT_PLACE_ROUGH_BATCH1'],
  PRESET_ACT_PLACE_TEMP_BATCH1: ['PRESET_ACT_PLACE_ROUGH_BATCH1', 'PRESET_ACT_PLACE_TEMP_BATCH2'],
};

function asFiniteNumber(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function asNonNegInt(v: unknown, fallback = 0): number {
  const n = asFiniteNumber(v, fallback);
  return Math.max(0, Math.round(n));
}

export function isValidPresetAction(v: unknown): v is PresetAction {
  return typeof v === 'string' && VALID_PRESET_ACTIONS.has(v as PresetAction);
}

/**
 * 解析并校验 SCARA 上位机导出的 `scara_actions_manifest.json`（schemaVersion === 'scara-actions-v1'）
 */
export function parseScaraManifest(
  input: unknown
): { ok: true; manifest: ScaraActionsManifest } | { ok: false; error: string } {
  let obj: unknown = input;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return { ok: false, error: '导入内容为空' };
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: 'JSON 语法解析失败，请确认文件为合法 JSON' };
    }
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: '根节点必须是 JSON 对象' };
  }

  const root = obj as Record<string, unknown>;
  if (root.schemaVersion !== SCARA_MANIFEST_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `不支持的 schemaVersion（期望 "${SCARA_MANIFEST_SCHEMA_VERSION}"，实际 "${String(root.schemaVersion ?? '')}"）`,
    };
  }

  if (!Array.isArray(root.actions)) {
    return { ok: false, error: '缺少有效的 actions 数组' };
  }

  const actions: ScaraManifestAction[] = [];
  for (let i = 0; i < root.actions.length; i++) {
    const item = root.actions[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `actions[${i}] 不是有效对象` };
    }
    const a = item as Record<string, unknown>;
    const name = typeof a.name === 'string' ? a.name.trim() : '';
    if (!name) {
      return { ok: false, error: `actions[${i}] 缺少有效的 name` };
    }
    if (!isValidPresetAction(a.presetAction)) {
      return {
        ok: false,
        error: `actions[${i}] ("${name}") 的 presetAction 非法: "${String(a.presetAction ?? '')}"`,
      };
    }

    const rawWps = Array.isArray(a.waypoints) ? a.waypoints : [];
    const waypoints: ScaraManifestWaypoint[] = rawWps
      .filter((wp): wp is Record<string, unknown> => Boolean(wp && typeof wp === 'object' && !Array.isArray(wp)))
      .map((wp, wi) => ({
        step: asNonNegInt(wp.step, wi + 1) || wi + 1,
        x_mm: asFiniteNumber(wp.x_mm, 0),
        y_mm: asFiniteNumber(wp.y_mm, 0),
        z_mm: asFiniteNumber(wp.z_mm, 0),
        dwell_s: Math.max(0, asFiniteNumber(wp.dwell_s, 0)),
        gripper: typeof wp.gripper === 'string' && wp.gripper.trim() ? wp.gripper.trim().toUpperCase() : 'NONE',
      }));

    const estDurationMs = asNonNegInt(a.estDurationMs, 0);
    const recommendedDwellMs = Math.max(
      estDurationMs,
      asNonNegInt(a.recommendedDwellMs, estDurationMs + SCARA_DWELL_SAFETY_MARGIN_MS)
    );

    actions.push({
      index: asNonNegInt(a.index, i),
      name,
      presetSlot: asNonNegInt(a.presetSlot, 0),
      presetAction: a.presetAction,
      branch: typeof a.branch === 'string' && a.branch.trim() ? a.branch.trim() : 'SCARA_BRANCH_OO',
      vmaxMmps: asFiniteNumber(a.vmaxMmps, 0),
      amaxMmps2: asFiniteNumber(a.amaxMmps2, 0),
      stepCount: asNonNegInt(a.stepCount, waypoints.length) || waypoints.length,
      estDurationMs,
      recommendedDwellMs,
      waypoints,
    });
  }

  return {
    ok: true,
    manifest: {
      schemaVersion: SCARA_MANIFEST_SCHEMA_VERSION,
      generatedAt: typeof root.generatedAt === 'string' ? root.generatedAt : '',
      robotModel: typeof root.robotModel === 'string' && root.robotModel.trim() ? root.robotModel.trim() : 'LogisticCar-2.1-SCARA',
      actions,
    },
  };
}

/**
 * 按 PresetAction 查找绑定的 SCARA 动作组
 * - 优先精确匹配 `action.presetAction === presetAction`
 * - 开启 `allowSameTypeFallback` 时，可对未单独导出的同类型工位/批次动作自动回退并在结果标注 `matchKind: 'fallback'`
 */
export function findScaraActionForPreset(
  manifest: ScaraActionsManifest | null | undefined,
  presetAction: PresetAction,
  allowSameTypeFallback = true
): ScaraActionMatch | null {
  if (!manifest || manifest.actions.length === 0) return null;
  if (presetAction === 'PRESET_ACT_NONE' || presetAction === 'PRESET_ACT_RETURN_PARK' || presetAction === 'PRESET_ACT_SCAN_QR') {
    const exact = manifest.actions.find((a) => a.presetAction === presetAction);
    return exact ? { action: exact, matchKind: 'exact' } : null;
  }

  const exact = manifest.actions.find((a) => a.presetAction === presetAction);
  if (exact) {
    return { action: exact, matchKind: 'exact' };
  }

  if (!allowSameTypeFallback) return null;
  const fallbacks = SAME_TYPE_FALLBACKS[presetAction];
  if (!fallbacks) return null;

  for (const fbAction of fallbacks) {
    const found = manifest.actions.find((a) => a.presetAction === fbAction);
    if (found) {
      return { action: found, matchKind: 'fallback', matchedFrom: fbAction };
    }
  }
  return null;
}

/** 判断某段当前 dwellMs 是否低于 SCARA 动作预计耗时 + 200ms 安全裕量 */
export function isSegmentDwellTooShort(
  dwellMs: number,
  action: Pick<ScaraManifestAction, 'estDurationMs'>
): boolean {
  return dwellMs < action.estDurationMs + SCARA_DWELL_SAFETY_MARGIN_MS;
}

/** 计算「一键回填各段 dwell_ms」变更计划（纯函数，便于单测与 Toast 汇总） */
export function computeDwellBackfillPlan(
  segments: RouteSegmentConfig[],
  manifest: ScaraActionsManifest | null | undefined,
  allowSameTypeFallback = true
): DwellBackfillPlan {
  const updates: DwellBackfillItem[] = [];
  let matchedSegCount = 0;
  let oldTotalDwellMs = 0;
  let newTotalDwellMs = 0;

  segments.forEach((seg, segIdx) => {
    oldTotalDwellMs += seg.dwellMs;
    const match = findScaraActionForPreset(manifest, seg.action, allowSameTypeFallback);
    if (!match) {
      newTotalDwellMs += seg.dwellMs;
      return;
    }
    matchedSegCount += 1;
    const targetDwell = match.action.recommendedDwellMs;
    newTotalDwellMs += targetDwell;
    if (seg.dwellMs !== targetDwell) {
      updates.push({
        segIdx,
        segId: seg.id,
        segName: seg.name,
        oldDwellMs: seg.dwellMs,
        newDwellMs: targetDwell,
        actionName: match.action.name,
        matchKind: match.matchKind,
      });
    }
  });

  return {
    updates,
    matchedSegCount,
    oldTotalDwellMs,
    newTotalDwellMs,
    deltaDwellMs: newTotalDwellMs - oldTotalDwellMs,
  };
}

/** 格式化夹爪短标签 */
export function formatGripperShort(gripper: ScaraGripperOp): string {
  const g = String(gripper || '').toUpperCase();
  if (g === 'GRAB' || g === 'CLOSE' || g === 'PICK') return '抓';
  if (g === 'RELEASE' || g === 'OPEN' || g === 'PLACE') return '放';
  return '';
}

/** 生成紧凑的航点步骤预览摘要（如 `#1 (0,145) -> #2 (-150,245) 放`） */
export function formatScaraWaypointsSummary(waypoints: ScaraManifestWaypoint[], maxSteps = 6): string {
  if (!waypoints.length) return '无航点明细';
  const shown = waypoints.slice(0, maxSteps).map((wp) => {
    const op = formatGripperShort(wp.gripper);
    const coord = `(${Math.round(wp.x_mm)},${Math.round(wp.y_mm)})`;
    return `#${wp.step} ${coord}${op ? ` ${op}` : ''}`;
  });
  return waypoints.length > maxSteps ? `${shown.join(' → ')} …` : shown.join(' → ');
}

/** 持久化读取 */
export function loadScaraManifestFromStorage(): ScaraActionsManifest | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(SCARA_MANIFEST_STORAGE_KEY);
    if (!raw) return null;
    const res = parseScaraManifest(raw);
    return res.ok ? res.manifest : null;
  } catch {
    return null;
  }
}

/** 持久化保存 */
export function saveScaraManifestToStorage(manifest: ScaraActionsManifest): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(SCARA_MANIFEST_STORAGE_KEY, JSON.stringify(manifest));
  } catch {
    // ignore storage quota errors
  }
}

/** 清空缓存 */
export function clearScaraManifestStorage(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(SCARA_MANIFEST_STORAGE_KEY);
  } catch {
    // ignore
  }
}
