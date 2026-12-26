import { describe, expect, it } from 'vitest';
import {
  computeDwellBackfillPlan,
  findScaraActionForPreset,
  formatScaraWaypointsSummary,
  isSegmentDwellTooShort,
  parseScaraManifest,
  SCARA_MANIFEST_SCHEMA_VERSION,
} from '../src/core/scaraManifest';
import { RouteSegmentConfig } from '../src/types';

const SAMPLE_MANIFEST = {
  schemaVersion: 'scara-actions-v1',
  generatedAt: '2026-12-27T02:30:00.000Z',
  robotModel: 'LogisticCar-2.1-SCARA',
  actions: [
    {
      index: 0,
      name: 'rings_abc',
      presetSlot: 3,
      presetAction: 'PRESET_ACT_PLACE_ROUGH_BATCH1',
      branch: 'SCARA_BRANCH_OO',
      vmaxMmps: 600,
      amaxMmps2: 2600,
      stepCount: 5,
      estDurationMs: 3370,
      recommendedDwellMs: 3650,
      waypoints: [
        { step: 1, x_mm: 0.0, y_mm: 145.0, z_mm: 0.0, dwell_s: 0.15, gripper: 'NONE' },
        { step: 2, x_mm: -150.0, y_mm: 245.0, z_mm: 0.0, dwell_s: 0.2, gripper: 'RELEASE' },
      ],
    },
    {
      index: 1,
      name: 'turntable_grab_3',
      presetSlot: 2,
      presetAction: 'PRESET_ACT_GRAB_BATCH1',
      branch: 'SCARA_BRANCH_OO',
      vmaxMmps: 650,
      amaxMmps2: 2800,
      stepCount: 6,
      estDurationMs: 4100,
      recommendedDwellMs: 4400,
      waypoints: [
        { step: 1, x_mm: 0.0, y_mm: 278.0, z_mm: 0.0, dwell_s: 0.12, gripper: 'GRAB' },
      ],
    },
  ],
};

function makeSeg(idx: number, action: RouteSegmentConfig['action'], dwellMs: number): RouteSegmentConfig {
  return {
    id: `seg-${idx}`,
    index: idx,
    name: `段${idx + 1}`,
    fromStation: 'parking1',
    toStation: 'roughProcess',
    color: '#38bdf8',
    waypoints: [
      { x: 0.2, y: 0.2 },
      { x: 1.2, y: 1.2 },
    ],
    cornerRadiusM: 0.16,
    maxVelMps: 0.88,
    goalYawDeg: 180,
    dwellMs,
    action,
    isManualLocked: false,
  };
}

describe('scaraManifest: 解析校验、PresetAction 匹配与 dwell_ms 回填', () => {
  it('能正确解析合法的 scara-actions-v1 JSON 并保留航点与建议 dwell', () => {
    const res = parseScaraManifest(JSON.stringify(SAMPLE_MANIFEST));
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.manifest.schemaVersion).toBe(SCARA_MANIFEST_SCHEMA_VERSION);
    expect(res.manifest.robotModel).toBe('LogisticCar-2.1-SCARA');
    expect(res.manifest.actions).toHaveLength(2);
    expect(res.manifest.actions[0].name).toBe('rings_abc');
    expect(res.manifest.actions[0].recommendedDwellMs).toBe(3650);
    expect(formatScaraWaypointsSummary(res.manifest.actions[0].waypoints)).toBe(
      '#1 (0,145) → #2 (-150,245) 放'
    );
  });

  it('拒绝错误 schemaVersion、非法 JSON 或非法 presetAction', () => {
    expect(parseScaraManifest('not-json').ok).toBe(false);
    expect(parseScaraManifest({ ...SAMPLE_MANIFEST, schemaVersion: 'scara-actions-v99' }).ok).toBe(false);
    expect(
      parseScaraManifest({
        ...SAMPLE_MANIFEST,
        actions: [{ ...SAMPLE_MANIFEST.actions[0], presetAction: 'PRESET_ACT_UNKNOWN' }],
      }).ok
    ).toBe(false);
  });

  it('支持精确 PresetAction 匹配及可选的同类型动作复用回退', () => {
    const parsed = parseScaraManifest(SAMPLE_MANIFEST);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const exact = findScaraActionForPreset(parsed.manifest, 'PRESET_ACT_PLACE_ROUGH_BATCH1', false);
    expect(exact?.matchKind).toBe('exact');
    expect(exact?.action.name).toBe('rings_abc');

    // 关闭同类型复用时，未单独绑定的 BATCH2 不应误匹配
    const strictBatch2 = findScaraActionForPreset(parsed.manifest, 'PRESET_ACT_PLACE_ROUGH_BATCH2', false);
    expect(strictBatch2).toBeNull();

    // 开启同类型复用时，BATCH2 自动复用 BATCH1 并清晰标注 fallback
    const fallbackBatch2 = findScaraActionForPreset(parsed.manifest, 'PRESET_ACT_PLACE_ROUGH_BATCH2', true);
    expect(fallbackBatch2?.matchKind).toBe('fallback');
    expect(fallbackBatch2?.action.name).toBe('rings_abc');
    expect(fallbackBatch2?.matchedFrom).toBe('PRESET_ACT_PLACE_ROUGH_BATCH1');

    // 扫码/返航/无动作不会误复用抓取或放置动作
    expect(findScaraActionForPreset(parsed.manifest, 'PRESET_ACT_RETURN_PARK', true)).toBeNull();
    expect(findScaraActionForPreset(parsed.manifest, 'PRESET_ACT_NONE', true)).toBeNull();
  });

  it('准确识别 dwell 偏短 (< estDurationMs + 200) 并计算一键回填计划与总耗时差值', () => {
    const parsed = parseScaraManifest(SAMPLE_MANIFEST);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const ringAction = parsed.manifest.actions[0];
    expect(isSegmentDwellTooShort(3569, ringAction)).toBe(true);
    expect(isSegmentDwellTooShort(3570, ringAction)).toBe(false);

    const segments = [
      makeSeg(0, 'PRESET_ACT_SCAN_QR', 800),
      makeSeg(1, 'PRESET_ACT_GRAB_BATCH1', 2500),
      makeSeg(2, 'PRESET_ACT_PLACE_ROUGH_BATCH1', 3650), // 已达建议值，不重复计入变更
      makeSeg(3, 'PRESET_ACT_PLACE_ROUGH_BATCH2', 2500), // 同型复用回填 -> 3650
      makeSeg(4, 'PRESET_ACT_RETURN_PARK', 0),
    ];

    const plan = computeDwellBackfillPlan(segments, parsed.manifest, true);
    expect(plan.matchedSegCount).toBe(3);
    expect(plan.updates).toHaveLength(2);
    expect(plan.updates.map((u) => [u.segIdx, u.newDwellMs, u.matchKind])).toEqual([
      [1, 4400, 'exact'],
      [3, 3650, 'fallback'],
    ]);
    expect(plan.deltaDwellMs).toBe((4400 - 2500) + (3650 - 2500));

    // 严格模式仅回填精确匹配段
    const strictPlan = computeDwellBackfillPlan(segments, parsed.manifest, false);
    expect(strictPlan.matchedSegCount).toBe(2);
    expect(strictPlan.updates).toHaveLength(1);
    expect(strictPlan.updates[0].segIdx).toBe(1);
  });
});
