import { describe, expect, it } from 'vitest';
import {
  buildScaraMissionBrief,
  formatScaraMissionBriefMarkdown,
  SCARA_MISSION_BRIEF_SCHEMA,
} from '../src/core/scaraMissionBrief';
import { buildFinalsReversedPatches } from '../src/core/missionPlaybook';
import { createDefaultSegmentsTemplate } from '../src/core/constants';
import { RouteSegmentConfig } from '../src/types';

function makeStandard8Segments(): RouteSegmentConfig[] {
  const templates = createDefaultSegmentsTemplate('parking1');
  return templates.map((t, idx) => ({
    id: `seg-${idx}`,
    index: idx,
    name: t.name,
    fromStation: t.fromStation,
    toStation: t.toStation,
    color: '#38bdf8',
    waypoints: [
      { x: 0.2, y: 0.2 },
      { x: 1.2, y: 1.2 },
    ],
    cornerRadiusM: 0.16,
    maxVelMps: 0.88,
    goalYawDeg: t.goalYawDeg,
    dwellMs: t.dwellMs,
    action: t.action,
    isManualLocked: false,
  }));
}

describe('scaraMissionBrief: 正交去重打包、4自由度舵机步骤与决赛反转合成', () => {
  it('标准初赛 8 段自动去重收敛为 4 套核心 SCARA 动作组，且储物盘严格对齐 0°避让 + 90°/180°/270° 三槽', () => {
    const segs = makeStandard8Segments();
    const brief = buildScaraMissionBrief({ routeName: 'P1 STD', segments: segs });

    expect(brief.schemaVersion).toBe(SCARA_MISSION_BRIEF_SCHEMA);
    expect(brief.segmentBindings).toHaveLength(8);
    expect(brief.actuatorDefaults.trayServoClearDeg).toBe(0);
    expect(brief.actuatorDefaults.trayServoBaseDeg).toBe(90);
    expect(brief.actuatorDefaults.trayServoStepDeg).toBe(90);

    // 批1/批2 转盘抓共用 1 组、粗加工放回共用 1 组、暂存一层 1 组、暂存二层码垛 1 组 -> 共 4 组 (index 0..3)
    expect(brief.actionTemplates.map((t) => [t.index, t.scaraSlot, t.name])).toEqual([
      [0, 1, 'pick_turntable'],
      [1, 2, 'place_recover_l1'],
      [2, 3, 'place_ground_l1'],
      [3, 4, 'place_stack_l2'],
    ]);
    expect(brief.actionTemplates[0].usedBySegments).toEqual([2, 5]);
    expect(brief.actionTemplates[1].usedBySegments).toEqual([3, 6]);

    // 校验 pick_turntable：待命与抓取第 1 颗为 0° 避让 -> 每次抓取后抬升同步旋 90°/180°/270° -> 回载台放料 -> 末尾高空归 0° 避让
    const pickSteps = brief.actionTemplates[0].referenceSteps;
    expect(pickSteps[0].traySlot).toBe(0);
    expect(pickSteps[0].trayServoDeg).toBe(0);
    expect(pickSteps[1].gripper).toBe('GRAB');
    expect(pickSteps[1].traySlot).toBe(0);
    expect(pickSteps[1].trayServoDeg).toBe(0);

    const syncRotateSteps = pickSteps.filter((s) => s.label.includes('抬升同步旋盘'));
    expect(syncRotateSteps.map((s) => [s.z_mm, s.liftServoDeg, s.traySlot, s.trayServoDeg])).toEqual([
      [90, 15, 1, 90],
      [90, 15, 2, 180],
      [90, 15, 3, 270],
    ]);

    const trayDropSteps = pickSteps.filter((s) => s.gripper === 'RELEASE');
    expect(trayDropSteps.map((s) => [s.traySlot, s.trayServoDeg, s.x_mm, s.y_mm])).toEqual([
      [1, 90, 0, 145],
      [2, 180, 0, 145],
      [3, 270, 0, 145],
    ]);

    const pickLast = pickSteps[pickSteps.length - 1];
    expect([pickLast.z_mm, pickLast.liftServoDeg, pickLast.traySlot, pickLast.trayServoDeg]).toEqual([
      90, 15, 0, 0,
    ]);

    // place_recover_l1 / place_stack_l2：槽 1/2/3 为 90°/180°/270°，末尾回载台 z=90 归 0° 避让位
    const recoverSteps = brief.actionTemplates[1].referenceSteps;
    expect(recoverSteps[recoverSteps.length - 1].traySlot).toBe(0);
    expect(recoverSteps[recoverSteps.length - 1].trayServoDeg).toBe(0);
    expect(recoverSteps[recoverSteps.length - 1].z_mm).toBe(90);

    const stackSteps = brief.actionTemplates[3].referenceSteps;
    const stackReleaseSteps = stackSteps.filter((s) => s.gripper === 'RELEASE');
    expect(stackReleaseSteps.map((s) => [s.z_mm, s.liftServoDeg, s.traySlot, s.trayServoDeg])).toEqual([
      [70, 85, 1, 90],
      [70, 85, 2, 180],
      [70, 85, 3, 270],
    ]);
    expect(stackSteps[stackSteps.length - 1].traySlot).toBe(0);
    expect(stackSteps[stackSteps.length - 1].trayServoDeg).toBe(0);
  });

  it('决赛反转工艺链自动合成 pick_ground 与 place_turntable 新动作组并生成完整 Markdown 规格书', () => {
    const segs = makeStandard8Segments().slice(0, 4);
    // 改成决赛顺序：扫码 -> 粗加工 -> 暂存 -> 原料转盘
    segs[1].toStation = 'roughProcess';
    segs[2].toStation = 'tempStorage';
    segs[3].toStation = 'material';
    const patches = buildFinalsReversedPatches(segs);
    patches.forEach((p) => {
      segs[p.segIdx].taskProfile = p.taskProfile;
    });

    const brief = buildScaraMissionBrief({ routeName: 'Finals Reversed', segments: segs });
    expect(brief.actionTemplates.map((t) => t.name)).toEqual([
      'pick_ground',
      'place_recover_l1',
      'place_turntable',
    ]);
    // 确认每段 assignedScaraSlot === assignedActionIndex + 1，与固件 k_scara_actions[slot - 1] 对齐
    expect(brief.segmentBindings[1].assignedActionIndex).toBe(0);
    expect(brief.segmentBindings[1].assignedScaraSlot).toBe(1);
    expect(brief.segmentBindings[3].assignedActionName).toBe('place_turntable');

    const md = formatScaraMissionBriefMarkdown(brief);
    expect(md).toContain('pick_ground');
    expect(md).toContain('place_turntable');
    expect(md).toContain('步进 `+90°`');
    expect(md).toContain('升降舵机');
  });
});
