import { describe, expect, it } from 'vitest';
import {
  buildFinalsReversedPatches,
  buildMissionPresetPatches,
  decodeTaskWord,
  deriveDefaultTaskProfile,
  describeSegmentTaskSummary,
  encodeTaskWord,
  formatTaskWordHex,
} from '../src/core/missionPlaybook';
import { parseScaraManifest } from '../src/core/scaraManifest';
import { RouteSegmentConfig, SegmentTaskProfile } from '../src/types';

function makeSeg(
  idx: number,
  toStation: RouteSegmentConfig['toStation'],
  action: RouteSegmentConfig['action'],
  dwellMs = 2500
): RouteSegmentConfig {
  return {
    id: `seg-${idx}`,
    index: idx,
    name: `段${idx + 1}`,
    fromStation: 'parking1',
    toStation,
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

describe('missionPlaybook: 正交积木、32-bit task_word 编解码与决赛反转流程', () => {
  it('32-bit task_word 双向编解码完全无损，支持决赛任意介质与码组组合', () => {
    const finalsPlaceTurntable: SegmentTaskProfile = {
      op: 'place_from_tray',
      surface: 'turntable',
      visionCalib: 'hybrid_smart',
      updateChassisOdom: true,
      grabTiming: 'dynamic_lead',
      qrGate: 'skip',
      colorGroup: 3,
      slotGroup: 4,
    };

    const word = encodeTaskWord(finalsPlaceTurntable, 7);
    expect(word).toBeGreaterThan(0);
    expect(formatTaskWordHex(word)).toMatch(/^0x[0-9A-F]{8}U$/);

    const decoded = decodeTaskWord(word);
    expect(decoded.valid).toBe(true);
    expect(decoded.scaraSlot).toBe(7);
    expect(decoded.profile).toEqual(finalsPlaceTurntable);
  });

  it('旧版 PresetAction 能零配置自动推导标准初赛剧本', () => {
    const rough1 = deriveDefaultTaskProfile('PRESET_ACT_PLACE_ROUGH_BATCH1');
    expect(rough1.op).toBe('place_and_recover');
    expect(rough1.surface).toBe('ground_ring');
    expect(rough1.colorGroup).toBe(1);
    expect(rough1.slotGroup).toBe(2);
    expect(rough1.visionCalib).toBe('hybrid_smart');
    expect(rough1.updateChassisOdom).toBe(true);

    const temp2 = deriveDefaultTaskProfile('PRESET_ACT_PLACE_TEMP_BATCH2');
    expect(temp2.op).toBe('place_from_tray');
    expect(temp2.surface).toBe('stack_layer2');
    expect(temp2.colorGroup).toBe(3);
    expect(temp2.slotGroup).toBe(4);
  });

  it('支持 3 档一键套用（纯跑图 / 桌测联调 / 国赛全自动）并联动 SCARA 建议 dwell', () => {
    const parsed = parseScaraManifest({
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
          waypoints: [],
        },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const segs = [
      makeSeg(0, 'qrcode', 'PRESET_ACT_SCAN_QR', 800),
      makeSeg(1, 'roughProcess', 'PRESET_ACT_PLACE_ROUGH_BATCH1', 2500),
      makeSeg(2, 'parking1', 'PRESET_ACT_RETURN_PARK', 0),
    ];

    const chassisPatches = buildMissionPresetPatches(segs, 'chassis_only', parsed.manifest, true);
    expect(chassisPatches[0].taskProfile.qrGate).toBe('skip');
    expect(chassisPatches[1].taskProfile.visionCalib).toBe('off');
    expect(chassisPatches[1].dwellMs).toBe(300);

    const benchPatches = buildMissionPresetPatches(segs, 'bench_debug', parsed.manifest, true);
    expect(benchPatches[0].taskProfile.qrGate).toBe('fallback_sample');
    expect(benchPatches[1].taskProfile.visionCalib).toBe('hybrid_smart');
    expect(benchPatches[1].dwellMs).toBe(3650);
  });

  it('一键切换决赛反转工艺链：粗加工抓地面 -> 暂存放并抓回 -> 原料放转盘', () => {
    const segs = [
      makeSeg(0, 'qrcode', 'PRESET_ACT_SCAN_QR'),
      makeSeg(1, 'roughProcess', 'PRESET_ACT_NONE'),
      makeSeg(2, 'tempStorage', 'PRESET_ACT_NONE'),
      makeSeg(3, 'material', 'PRESET_ACT_NONE'),
    ];
    const patches = buildFinalsReversedPatches(segs);
    expect(patches).toHaveLength(4);
    expect(patches[1].taskProfile.op).toBe('pick_to_tray');
    expect(patches[1].taskProfile.surface).toBe('ground_ring');
    expect(patches[2].taskProfile.op).toBe('place_and_recover');
    expect(patches[2].taskProfile.surface).toBe('ground_ring');
    expect(patches[3].taskProfile.op).toBe('place_from_tray');
    expect(patches[3].taskProfile.surface).toBe('turntable');

    const summary = describeSegmentTaskSummary({ action: 'PRESET_ACT_NONE', taskProfile: patches[3].taskProfile });
    expect(summary).toContain('原料转盘');
    expect(summary).toContain('储物盘→放置');
    expect(summary).toContain('组1色/组2位');
  });

  it('fold_cage (op=5) 与 unfold_work (op=6) 支持 32-bit task_word 往返编解码与摘要', () => {
    const foldProfile: SegmentTaskProfile = {
      op: 'fold_cage',
      surface: 'none',
      visionCalib: 'off',
      updateChassisOdom: false,
      grabTiming: 'static_first',
      qrGate: 'skip',
      colorGroup: 0,
      slotGroup: 0,
    };
    const foldWord = encodeTaskWord(foldProfile, 0);
    expect((foldWord >>> 1) & 0x7).toBe(5);
    const foldDec = decodeTaskWord(foldWord);
    expect(foldDec.valid).toBe(true);
    expect(foldDec.profile.op).toBe('fold_cage');
    expect(foldDec.profile.surface).toBe('none');
    expect(describeSegmentTaskSummary({ action: 'PRESET_ACT_NONE', taskProfile: foldProfile })).toContain('检具框收拢');

    const unfoldProfile: SegmentTaskProfile = { ...foldProfile, op: 'unfold_work' };
    const unfoldWord = encodeTaskWord(unfoldProfile, 0);
    expect((unfoldWord >>> 1) & 0x7).toBe(6);
    const unfoldDec = decodeTaskWord(unfoldWord);
    expect(unfoldDec.valid).toBe(true);
    expect(unfoldDec.profile.op).toBe('unfold_work');
    expect(unfoldDec.profile.surface).toBe('none');
    expect(describeSegmentTaskSummary({ action: 'PRESET_ACT_NONE', taskProfile: unfoldProfile })).toContain('错峰安全展开');

    const segs = [
      makeSeg(0, 'parking1', 'PRESET_ACT_NONE', 1000),
      makeSeg(1, 'parking1', 'PRESET_ACT_RETURN_PARK', 0),
    ];
    segs[0].taskProfile = unfoldProfile;
    segs[1].taskProfile = foldProfile;
    const natPatches = buildMissionPresetPatches(segs, 'national_auto');
    expect(natPatches[0].taskProfile.visionCalib).toBe('off');
    expect(natPatches[0].taskProfile.updateChassisOdom).toBe(false);
    expect(natPatches[1].taskProfile.visionCalib).toBe('off');
    expect(natPatches[1].taskProfile.updateChassisOdom).toBe(false);
  });
});
