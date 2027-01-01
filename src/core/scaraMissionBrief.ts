import {
  GrabTimingMode,
  MissionGlobalConfig,
  PresetAction,
  RouteSegmentConfig,
  SegmentTaskProfile,
  StationAtomicOp,
  StationId,
  StationSurface,
} from '../types';
import { STATION_META } from './constants';
import {
  ATOMIC_OP_LABELS,
  DEFAULT_MISSION_GLOBAL_CONFIG,
  describeSegmentTaskSummary,
  encodeTaskWord,
  formatTaskWordHex,
  GRAB_TIMING_LABELS,
  resolveSegmentTaskProfile,
  SURFACE_LABELS,
  VISION_CALIB_LABELS,
} from './missionPlaybook';

export const SCARA_MISSION_BRIEF_SCHEMA = 'scara-mission-brief-v1' as const;

export interface ScaraActuatorDefaults {
  /** 单点旋转储物盘取放 XY 基准坐标 (mm) */
  trayXY_mm: [number, number];
  /** 正前避让/让空位角度 (deg, traySlot=0)：3 个托杯缩在左/后/右，正前载台无阻挡 */
  trayServoClearDeg: number;
  /** 旋转储物盘舵机 1 号槽基准角 (deg，严格对齐 STEP 原始零偏置 = 90°) */
  trayServoBaseDeg: number;
  /** 旋转储物盘舵机槽位步进角 (deg，槽1=90°, 槽2=180°, 槽3=270°) */
  trayServoStepDeg: number;
  /** Z 轴升降舵机各作业面默认参考角度 (deg) */
  liftServoDeg: {
    travel: number;
    tray: number;
    turntable: number;
    ground: number;
    stackL2: number;
  };
  /** 对应各作业面逻辑高度 (mm) */
  zMm: {
    travel: number;
    tray: number;
    turntable: number;
    ground: number;
    stackL2: number;
  };
}

export const DEFAULT_SCARA_ACTUATOR_DEFAULTS: ScaraActuatorDefaults = {
  trayXY_mm: [0, 145],
  trayServoClearDeg: 0,
  trayServoBaseDeg: 90,
  trayServoStepDeg: 90,
  liftServoDeg: {
    travel: 15,
    tray: 55,
    turntable: 65,
    ground: 120,
    stackL2: 85,
  },
  zMm: {
    travel: 90,
    tray: 40,
    turntable: 30,
    ground: 0,
    stackL2: 70,
  },
};

export interface ScaraBriefStep {
  step: number;
  label: string;
  x_mm: number;
  y_mm: number;
  z_mm: number;
  dwell_s: number;
  gripper: 'NONE' | 'GRAB' | 'RELEASE';
  /** 0=非储物盘操作, 1/2/3=车上旋转储物盘槽位 */
  traySlot: 0 | 1 | 2 | 3;
  /** 旋转储物盘舵机目标角 (deg)，仅切槽/储物盘取放步骤有效 */
  trayServoDeg: number | null;
  /** 升降舵机目标角 (deg) */
  liftServoDeg: number;
}

export interface ScaraBriefActionTemplate {
  /** 0-based 动作库下标（与固件 k_scara_actions[index] 严格 1:1 对齐） */
  index: number;
  /** 1-based task_word 显式槽位号（index + 1） */
  scaraSlot: number;
  /** 合法 C11 动作名 */
  name: string;
  /** 正交去重签名 key */
  signature: string;
  /** 兼容 SCARA 仿真器旧 presetSlot (0..8) */
  presetSlot: number;
  presetAction: PresetAction;
  scene: 'turntable' | 'rings';
  branch: 'SCARA_BRANCH_OO';
  vmaxMmps: number;
  amaxMmps2: number;
  op: StationAtomicOp;
  surface: StationSurface;
  grabTiming: GrabTimingMode;
  /** 使用该动作组的赛程段号（1-based） */
  usedBySegments: number[];
  /** 中文动作流程综述 */
  flowSummary: string;
  /** 4 自由度完整参考动作步骤（XY + 升降舵机 + 旋转储物盘舵机 + 夹爪） */
  referenceSteps: ScaraBriefStep[];
}

export interface ScaraBriefSegmentBinding {
  segIndex: number; // 1-based
  segName: string;
  toStation: StationId;
  toStationName: string;
  goalYawDeg: number;
  currentDwellMs: number;
  action: PresetAction;
  taskWord: number;
  taskWordHex: string;
  profile: SegmentTaskProfile;
  /** 绑定到的 actionTemplates 下标（null 表示无需 SCARA 动作，如扫码/入库） */
  assignedActionIndex: number | null;
  assignedActionName: string | null;
  /** 1-based scara_slot（0 表示无） */
  assignedScaraSlot: number;
  flowText: string;
}

export interface ScaraMissionBrief {
  schemaVersion: typeof SCARA_MISSION_BRIEF_SCHEMA;
  generatedAt: string;
  robotModel: 'LogisticCar-2.1-SCARA';
  routeName: string;
  missionConfig: MissionGlobalConfig;
  actuatorDefaults: ScaraActuatorDefaults;
  actionTemplates: ScaraBriefActionTemplate[];
  segmentBindings: ScaraBriefSegmentBinding[];
}

const PRESET_ACTION_TO_SLOT: Record<PresetAction, number> = {
  PRESET_ACT_NONE: 0,
  PRESET_ACT_SCAN_QR: 1,
  PRESET_ACT_GRAB_BATCH1: 2,
  PRESET_ACT_PLACE_ROUGH_BATCH1: 3,
  PRESET_ACT_PLACE_TEMP_BATCH1: 4,
  PRESET_ACT_GRAB_BATCH2: 5,
  PRESET_ACT_PLACE_ROUGH_BATCH2: 6,
  PRESET_ACT_PLACE_TEMP_BATCH2: 7,
  PRESET_ACT_RETURN_PARK: 8,
};

function trayAngleForSlot(slot: 1 | 2 | 3, cfg: ScaraActuatorDefaults): number {
  return cfg.trayServoBaseDeg + (slot - 1) * cfg.trayServoStepDeg;
}

function makeActionMeta(profile: SegmentTaskProfile): {
  name: string;
  scene: 'turntable' | 'rings';
  vmaxMmps: number;
  amaxMmps2: number;
  defaultPreset: PresetAction;
  flowSummary: string;
} {
  const { op, surface, grabTiming } = profile;
  if (op === 'pick_to_tray' && surface === 'turntable') {
    const dynTag = grabTiming === 'dynamic_lead' ? '_dyn' : '';
    return {
      name: `pick_turntable${dynTag}`,
      scene: 'turntable',
      vmaxMmps: 550,
      amaxMmps2: 2400,
      defaultPreset: 'PRESET_ACT_GRAB_BATCH1',
      flowSummary:
        grabTiming === 'dynamic_lead'
          ? '0° 正前避让抓取转盘 3 块(动态提前量) → 每次抬升同步旋储物盘至槽 1/2/3 (90°/180°/270°) 回载台 (0,145) 放料 → 末步高空归 0° 避让位'
          : '0° 正前避让抓取转盘 3 块(静止优先) → 每次抬升同步旋储物盘至槽 1/2/3 (90°/180°/270°) 回载台 (0,145) 放料 → 末步高空归 0° 避让位',
    };
  }
  if (op === 'pick_to_tray' && (surface === 'ground_ring' || surface === 'stack_layer2')) {
    const isL2 = surface === 'stack_layer2';
    return {
      name: isL2 ? 'pick_stack_l2' : 'pick_ground',
      scene: 'rings',
      vmaxMmps: 600,
      amaxMmps2: 2600,
      defaultPreset: 'PRESET_ACT_GRAB_BATCH1',
      flowSummary: `0° 正前避让从${isL2 ? '二层码垛(z=70mm)' : '地面一层三环(z=0mm)'}抓取 3 块 → 每次抬升同步旋储物盘 90°/180°/270° 回载台 (0,145) 入槽 → 末步归 0° 避让位`,
    };
  }
  if (op === 'place_from_tray' && surface === 'turntable') {
    return {
      name: 'place_turntable',
      scene: 'turntable',
      vmaxMmps: 550,
      amaxMmps2: 2400,
      defaultPreset: 'PRESET_ACT_PLACE_TEMP_BATCH1',
      flowSummary:
        '旋转储物盘按槽 1/2/3 (90°/180°/270°) 送至单点载台取料 → 依次放置到原料转盘对应 3 位 (RELEASE) → 末步高空归 0° 避让位',
    };
  }
  if (op === 'place_and_recover') {
    const isL2 = surface === 'stack_layer2';
    return {
      name: isL2 ? 'place_recover_l2' : 'place_recover_l1',
      scene: 'rings',
      vmaxMmps: 600,
      amaxMmps2: 2600,
      defaultPreset: 'PRESET_ACT_PLACE_ROUGH_BATCH1',
      flowSummary: `储物盘(槽 1/2/3 · 90°/180°/270°) 取料 → 放置至${isL2 ? '二层' : '地面一层'}三环(-150/0/+150,245) → 再按序从三环抓回储物盘 → 末步归 0° 避让位`,
    };
  }
  // place_from_tray on ground_ring / stack_layer2
  const isL2 = surface === 'stack_layer2';
  return {
    name: isL2 ? 'place_stack_l2' : 'place_ground_l1',
    scene: 'rings',
    vmaxMmps: 600,
    amaxMmps2: 2600,
    defaultPreset: isL2 ? 'PRESET_ACT_PLACE_TEMP_BATCH2' : 'PRESET_ACT_PLACE_TEMP_BATCH1',
    flowSummary: `储物盘(槽 1/2/3 · 90°/180°/270°) 依次取料 → 精放至${isL2 ? '二层码垛(z=70mm)' : '地面一层圆环(z=0mm)'}左/中/右三环(-150/0/+150,245) → 末步归 0° 避让位`,
  };
}

/**
 * 为正交工作点动作生成 4 自由度完整参考步骤（严格对齐《物流车2.1.STEP》原始零偏置）：
 * - 单点载台 (0, 145) + 储物盘舵机 0° 正前避让位 + 槽 1/2/3 对应 90°/180°/270°
 * - Z 轴升降舵机分档角度（巡航抬升 / 载台面 / 转盘面 / 地面一层 / 二层码垛）
 * - 明确 GRAB / RELEASE / NONE 夹爪语义
 */
function buildReferenceSteps(
  profile: SegmentTaskProfile,
  cfg: ScaraActuatorDefaults
): ScaraBriefStep[] {
  const [tx, ty] = cfg.trayXY_mm;
  const steps: ScaraBriefStep[] = [];
  const pushStep = (s: Omit<ScaraBriefStep, 'step'>) => {
    steps.push({ step: steps.length + 1, ...s });
  };

  const RING_PTS: Array<{ label: string; x: number; y: number }> = [
    { label: '左环1', x: -150, y: 245 },
    { label: '中环2', x: 0, y: 245 },
    { label: '右环3', x: 150, y: 245 },
  ];
  const TT_PTS: Array<{ label: string; x: number; y: number }> = [
    { label: '转盘位1', x: 0, y: 178 },
    { label: '转盘位2', x: 86.6, y: 328 },
    { label: '转盘位3', x: -86.6, y: 328 },
  ];

  const isTurntable = profile.surface === 'turntable';
  const isL2 = profile.surface === 'stack_layer2';
  const workPts = isTurntable ? TT_PTS : RING_PTS;
  const workZ = isTurntable ? cfg.zMm.turntable : isL2 ? cfg.zMm.stackL2 : cfg.zMm.ground;
  const workLift = isTurntable
    ? cfg.liftServoDeg.turntable
    : isL2
      ? cfg.liftServoDeg.stackL2
      : cfg.liftServoDeg.ground;

  // 起点安全预备位（载台上方抬升 + 储物盘 0° 正前避让让空）
  pushStep({
    label: `安全预备(载台上·${cfg.trayServoClearDeg}°避让)`,
    x_mm: tx,
    y_mm: ty,
    z_mm: cfg.zMm.travel,
    dwell_s: 0.12,
    gripper: 'NONE',
    traySlot: 0,
    trayServoDeg: cfg.trayServoClearDeg,
    liftServoDeg: cfg.liftServoDeg.travel,
  });

  if (profile.op === 'pick_to_tray') {
    // 待命与抓取时保持 0° 避让让空 → 每次抓取后「抬升同步旋盘(90°/180°/270°)」→ 回载台无阻挡放料
    for (let i = 0; i < 3; i++) {
      const slot = (i + 1) as 1 | 2 | 3;
      const slotDeg = trayAngleForSlot(slot, cfg);
      const wp = workPts[i];
      pushStep({
        label: `抓取 ${wp.label}(${cfg.trayServoClearDeg}°避让)`,
        x_mm: wp.x,
        y_mm: wp.y,
        z_mm: workZ,
        dwell_s: 0.22,
        gripper: 'GRAB',
        traySlot: 0,
        trayServoDeg: cfg.trayServoClearDeg,
        liftServoDeg: workLift,
      });
      pushStep({
        label: `抬升同步旋盘至槽${slot}(${slotDeg}°)`,
        x_mm: wp.x,
        y_mm: wp.y,
        z_mm: cfg.zMm.travel,
        dwell_s: 0.08,
        gripper: 'NONE',
        traySlot: slot,
        trayServoDeg: slotDeg,
        liftServoDeg: cfg.liftServoDeg.travel,
      });
      pushStep({
        label: `存入储物盘槽${slot}(${slotDeg}°)`,
        x_mm: tx,
        y_mm: ty,
        z_mm: cfg.zMm.tray,
        dwell_s: 0.18,
        gripper: 'RELEASE',
        traySlot: slot,
        trayServoDeg: slotDeg,
        liftServoDeg: cfg.liftServoDeg.tray,
      });
    }
  } else if (profile.op === 'place_from_tray' || profile.op === 'place_and_recover') {
    // 第一阶段：从储物盘槽 1/2/3 (90°/180°/270°) 取料 -> 放到目标介质 3 位
    for (let i = 0; i < 3; i++) {
      const slot = (i + 1) as 1 | 2 | 3;
      const slotDeg = trayAngleForSlot(slot, cfg);
      const wp = workPts[i];
      pushStep({
        label: `取储物盘槽${slot}(${slotDeg}°)`,
        x_mm: tx,
        y_mm: ty,
        z_mm: cfg.zMm.tray,
        dwell_s: 0.18,
        gripper: 'GRAB',
        traySlot: slot,
        trayServoDeg: slotDeg,
        liftServoDeg: cfg.liftServoDeg.tray,
      });
      pushStep({
        label: `放置 ${wp.label}${isL2 ? '(二层)' : ''}`,
        x_mm: wp.x,
        y_mm: wp.y,
        z_mm: workZ,
        dwell_s: 0.22,
        gripper: 'RELEASE',
        traySlot: slot,
        trayServoDeg: slotDeg,
        liftServoDeg: workLift,
      });
    }

    // 第二阶段（仅 place_and_recover）：按序从三环抓回储物盘槽 1/2/3 (90°/180°/270°)
    if (profile.op === 'place_and_recover') {
      for (let i = 0; i < 3; i++) {
        const slot = (i + 1) as 1 | 2 | 3;
        const slotDeg = trayAngleForSlot(slot, cfg);
        const wp = workPts[i];
        pushStep({
          label: `回收抓取 ${wp.label}`,
          x_mm: wp.x,
          y_mm: wp.y,
          z_mm: workZ,
          dwell_s: 0.2,
          gripper: 'GRAB',
          traySlot: slot,
          trayServoDeg: slotDeg,
          liftServoDeg: workLift,
        });
        pushStep({
          label: `回收存槽${slot}(${slotDeg}°)`,
          x_mm: tx,
          y_mm: ty,
          z_mm: cfg.zMm.tray,
          dwell_s: 0.16,
          gripper: 'RELEASE',
          traySlot: slot,
          trayServoDeg: slotDeg,
          liftServoDeg: cfg.liftServoDeg.tray,
        });
      }
    }
  }

  // 收尾回载台高空抬升，同步归 0° 正前避让位
  pushStep({
    label: `回载台抬升归位(${cfg.trayServoClearDeg}°避让)`,
    x_mm: tx,
    y_mm: ty,
    z_mm: cfg.zMm.travel,
    dwell_s: 0.12,
    gripper: 'NONE',
    traySlot: 0,
    trayServoDeg: cfg.trayServoClearDeg,
    liftServoDeg: cfg.liftServoDeg.travel,
  });

  return steps;
}

/**
 * 将当前底盘路线与正交剧本打包为标准 `scara_mission_brief.json`
 * - 按 (op, surface, grabTiming) 智能去重生成核心动作模板并编号 0..N-1
 * - 同步输出完整 1..M 赛程段 -> 动作索引映射表与 32-bit task_word
 */
export function buildScaraMissionBrief(params: {
  routeName: string;
  segments: RouteSegmentConfig[];
  missionConfig?: MissionGlobalConfig;
  actuatorDefaults?: Partial<ScaraActuatorDefaults>;
}): ScaraMissionBrief {
  const missionConfig = params.missionConfig ?? DEFAULT_MISSION_GLOBAL_CONFIG;
  const actuatorDefaults: ScaraActuatorDefaults = {
    ...DEFAULT_SCARA_ACTUATOR_DEFAULTS,
    ...params.actuatorDefaults,
    liftServoDeg: {
      ...DEFAULT_SCARA_ACTUATOR_DEFAULTS.liftServoDeg,
      ...params.actuatorDefaults?.liftServoDeg,
    },
    zMm: {
      ...DEFAULT_SCARA_ACTUATOR_DEFAULTS.zMm,
      ...params.actuatorDefaults?.zMm,
    },
  };

  const templates: ScaraBriefActionTemplate[] = [];
  const sigToIndex = new Map<string, number>();
  const bindings: ScaraBriefSegmentBinding[] = [];

  params.segments.forEach((seg, idx) => {
    const profile = resolveSegmentTaskProfile(seg);
    const needsScara =
      profile.op === 'pick_to_tray' ||
      profile.op === 'place_from_tray' ||
      profile.op === 'place_and_recover';

    let assignedIdx: number | null = null;
    let assignedName: string | null = null;
    let assignedSlot = 0;

    if (needsScara) {
      const timingKey = profile.surface === 'turntable' ? profile.grabTiming : 'na';
      const customKey = profile.scaraActionOverride?.trim() || '';
      const sig = customKey
        ? `override:${customKey}:${profile.op}:${profile.surface}`
        : `${profile.op}:${profile.surface}:${timingKey}`;

      if (sigToIndex.has(sig)) {
        assignedIdx = sigToIndex.get(sig)!;
        const tpl = templates[assignedIdx];
        tpl.usedBySegments.push(idx + 1);
        assignedName = tpl.name;
        assignedSlot = tpl.scaraSlot;
      } else {
        const meta = makeActionMeta(profile);
        const newIdx = templates.length;
        const finalName = customKey || meta.name;
        const presetAct: PresetAction =
          seg.action !== 'PRESET_ACT_NONE' ? seg.action : meta.defaultPreset;
        const tpl: ScaraBriefActionTemplate = {
          index: newIdx,
          scaraSlot: newIdx + 1,
          name: finalName,
          signature: sig,
          presetSlot: PRESET_ACTION_TO_SLOT[presetAct] ?? 0,
          presetAction: presetAct,
          scene: meta.scene,
          branch: 'SCARA_BRANCH_OO',
          vmaxMmps: meta.vmaxMmps,
          amaxMmps2: meta.amaxMmps2,
          op: profile.op,
          surface: profile.surface,
          grabTiming: profile.grabTiming,
          usedBySegments: [idx + 1],
          flowSummary: meta.flowSummary,
          referenceSteps: buildReferenceSteps(profile, actuatorDefaults),
        };
        templates.push(tpl);
        sigToIndex.set(sig, newIdx);
        assignedIdx = newIdx;
        assignedName = tpl.name;
        assignedSlot = tpl.scaraSlot;
      }
    }

    const taskWord = encodeTaskWord(profile, assignedSlot);
    bindings.push({
      segIndex: idx + 1,
      segName: seg.name,
      toStation: seg.toStation,
      toStationName: STATION_META[seg.toStation]?.name ?? seg.toStation,
      goalYawDeg: seg.goalYawDeg,
      currentDwellMs: seg.dwellMs,
      action: seg.action,
      taskWord,
      taskWordHex: formatTaskWordHex(taskWord),
      profile,
      assignedActionIndex: assignedIdx,
      assignedActionName: assignedName,
      assignedScaraSlot: assignedSlot,
      flowText: describeSegmentTaskSummary(seg),
    });
  });

  return {
    schemaVersion: SCARA_MISSION_BRIEF_SCHEMA,
    generatedAt: new Date().toISOString(),
    robotModel: 'LogisticCar-2.1-SCARA',
    routeName: params.routeName,
    missionConfig,
    actuatorDefaults,
    actionTemplates: templates,
    segmentBindings: bindings,
  };
}

/** 生成面向 SCARA 仿真端/队友的清晰 Markdown 动作流程规格书 */
export function formatScaraMissionBriefMarkdown(brief: ScaraMissionBrief): string {
  const a = brief.actuatorDefaults;
  const lines: string[] = [];
  lines.push(`# SCARA 2.1 工作点动作需求规格书 · ${brief.routeName}`);
  lines.push('');
  lines.push(`- 协议版本：\`${brief.schemaVersion}\` · 载体：\`${brief.robotModel}\``);
  lines.push(
    `- 单点旋转储物盘（对齐 STEP 原始零偏置）：载台取放坐标 \`(${a.trayXY_mm[0]}, ${a.trayXY_mm[1]}) mm\`，正前避让位(槽0) = \`${a.trayServoClearDeg}°\`，旋转舵机槽位 1/2/3 = \`${a.trayServoBaseDeg}° / ${a.trayServoBaseDeg + a.trayServoStepDeg}° / ${a.trayServoBaseDeg + 2 * a.trayServoStepDeg}°\`（步进 \`+${a.trayServoStepDeg}°\`）`
  );
  lines.push(
    `- 升降舵机默认分档角：巡航抬升 \`${a.liftServoDeg.travel}°(z=${a.zMm.travel}mm)\` · 储物盘 \`${a.liftServoDeg.tray}°(z=${a.zMm.tray}mm)\` · 转盘 \`${a.liftServoDeg.turntable}°(z=${a.zMm.turntable}mm)\` · 地面一层 \`${a.liftServoDeg.ground}°(z=${a.zMm.ground}mm)\` · 二层码垛 \`${a.liftServoDeg.stackL2}°(z=${a.zMm.stackL2}mm)\``
  );
  lines.push('');
  lines.push('## 一、去重后的 SCARA 动作组索引表（对齐 `k_scara_actions[index]`）');
  lines.push('');
  lines.push('| index | scaraSlot | 动作名 | 适用段 | 介质 × 动作 | 参考步数 | 流程说明 |');
  lines.push('| :---: | :---: | :--- | :--- | :--- | :---: | :--- |');
  brief.actionTemplates.forEach((t) => {
    lines.push(
      `| \`${t.index}\` | \`${t.scaraSlot}\` | \`${t.name}\` | S${t.usedBySegments.join('/S')} | ${SURFACE_LABELS[t.surface]} · ${ATOMIC_OP_LABELS[t.op]}${t.surface === 'turntable' ? `(${GRAB_TIMING_LABELS[t.grabTiming]})` : ''} | ${t.referenceSteps.length} | ${t.flowSummary} |`
    );
  });
  lines.push('');
  lines.push('## 二、全赛程工作点映射表');
  lines.push('');
  lines.push('| 段 | 目标站 | 动作索引 | 选色/落位码组 | 视觉校准 | task_word | 当前 dwell |');
  lines.push('| :---: | :--- | :--- | :--- | :--- | :--- | :---: |');
  brief.segmentBindings.forEach((b) => {
    const codeBind =
      b.profile.op === 'scan_qr'
        ? '采集4组'
        : b.profile.op === 'none' || b.profile.op === 'fold_cage' || b.profile.op === 'unfold_work'
          ? '—'
          : `色组${b.profile.colorGroup || '无'} / 位${b.profile.slotGroup ? `组${b.profile.slotGroup}` : '固定123'}`;
    const actCell =
      b.assignedActionIndex !== null
        ? `\`[${b.assignedActionIndex}] ${b.assignedActionName}\``
        : '无 SCARA 动作';
    lines.push(
      `| S${b.segIndex} | ${b.toStationName} (${b.goalYawDeg}°) | ${actCell} | ${codeBind} | ${VISION_CALIB_LABELS[b.profile.visionCalib]}${b.profile.updateChassisOdom ? '+重定位' : ''} | \`${b.taskWordHex}\` | ${b.currentDwellMs}ms |`
    );
  });
  lines.push('');
  lines.push('## 三、各动作组 4 自由度参考步骤');
  brief.actionTemplates.forEach((t) => {
    lines.push('');
    lines.push(`### [${t.index}] \`${t.name}\`（${t.referenceSteps.length} 步 · ${t.branch} · Vmax=${t.vmaxMmps}mm/s）`);
    t.referenceSteps.forEach((s) => {
      const trayStr =
        s.traySlot > 0
          ? ` · 储物盘槽${s.traySlot}(${s.trayServoDeg}°)`
          : s.trayServoDeg !== null
            ? ` · 储物盘避让位(${s.trayServoDeg}°)`
            : '';
      lines.push(
        `${s.step}. **${s.label}**：\`XY=(${s.x_mm}, ${s.y_mm})mm\`, \`z=${s.z_mm}mm\`, 升降舵机=\`${s.liftServoDeg}°\`, 夹爪=\`${s.gripper}\`${trayStr}, dwell=\`${s.dwell_s}s\``
      );
    });
  });

  return lines.join('\n');
}
