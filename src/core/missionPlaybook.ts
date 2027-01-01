import {
  GrabTimingMode,
  MissionGlobalConfig,
  MissionProfileMode,
  PresetAction,
  QrGatePolicy,
  RouteSegmentConfig,
  SegmentTaskProfile,
  StationAtomicOp,
  StationSurface,
  VisionCalibPolicy,
} from '../types';
import {
  findScaraActionForPreset,
  ScaraActionMatch,
  ScaraActionsManifest,
} from './scaraManifest';

export const DEFAULT_MISSION_GLOBAL_CONFIG: MissionGlobalConfig = {
  mode: 'national_auto',
  visionAlignMaxDxMm: 25,
  visionAlignMaxYawDeg: 3.0,
  qrWaitTimeoutMs: 3000,
  visionWaitTimeoutMs: 2500,
  allowEarlyQrCache: true,
  preStartLidarEnabled: true,
  lidarServoExtendMs: 300,
  lidarScanTimeoutMs: 3500,
};

export const ATOMIC_OP_LABELS: Record<StationAtomicOp, string> = {
  none: '仅停靠',
  scan_qr: '扫码确认并下发',
  pick_to_tray: '抓→入储物盘',
  place_from_tray: '储物盘→放置',
  place_and_recover: '放置→再抓回',
  fold_cage: '300×300 检具框收拢',
  unfold_work: '2.1 错峰安全展开',
};

export const SURFACE_LABELS: Record<StationSurface, string> = {
  none: '无介质',
  turntable: '原料转盘',
  ground_ring: '地面一层圆环',
  stack_layer2: '二层物块码垛',
  qr_board: '二维码区',
};

export const VISION_CALIB_LABELS: Record<VisionCalibPolicy, string> = {
  off: '关闭校准',
  hybrid_smart: '混合智能(SCARA补+超限微调)',
  chassis_only: '强制底盘闭环对正',
};

export const QR_GATE_LABELS: Record<QrGatePolicy, string> = {
  wait_and_send: '到位必有合法码+ACK',
  fallback_sample: '桌测默认码兜底',
  skip: '跳过扫码',
};

export const GRAB_TIMING_LABELS: Record<GrabTimingMode, string> = {
  static_first: '转盘静止优先',
  dynamic_lead: '转盘动态提前量',
};

export const MISSION_MODE_META: Record<
  MissionProfileMode,
  { label: string; short: string; desc: string }
> = {
  chassis_only: {
    label: '纯底盘跑图',
    short: '纯跑图',
    desc: '屏蔽扫码阻塞、视觉校准与 SCARA 等待，仅短停顿快速验证底盘轨迹与闭环精度',
  },
  bench_debug: {
    label: '视觉+SCARA 桌测联调',
    short: '桌测联调',
    desc: '启用混合智能校准与里程计修正，扫码允许默认测试码兜底不卡死，自动回填 SCARA 建议 dwell',
  },
  national_auto: {
    label: '国赛全自动',
    short: '国赛全自动',
    desc: '严格按 2027 附件 5 门禁（到位必有合法码+ACK、混合智能校准+重定位、粗加工回收、暂存二层码垛）',
  },
};

/** 按旧版 PresetAction 自动推导默认正交工作点剧本（100% 兼容旧存档与初赛 8 段零手填） */
export function deriveDefaultTaskProfile(action: PresetAction): SegmentTaskProfile {
  switch (action) {
    case 'PRESET_ACT_SCAN_QR':
      return {
        op: 'scan_qr',
        surface: 'qr_board',
        visionCalib: 'off',
        updateChassisOdom: false,
        grabTiming: 'static_first',
        qrGate: 'wait_and_send',
        colorGroup: 0,
        slotGroup: 0,
      };
    case 'PRESET_ACT_GRAB_BATCH1':
      return {
        op: 'pick_to_tray',
        surface: 'turntable',
        visionCalib: 'hybrid_smart',
        updateChassisOdom: true,
        grabTiming: 'static_first',
        qrGate: 'skip',
        colorGroup: 1,
        slotGroup: 0,
      };
    case 'PRESET_ACT_PLACE_ROUGH_BATCH1':
      return {
        op: 'place_and_recover',
        surface: 'ground_ring',
        visionCalib: 'hybrid_smart',
        updateChassisOdom: true,
        grabTiming: 'static_first',
        qrGate: 'skip',
        colorGroup: 1,
        slotGroup: 2,
      };
    case 'PRESET_ACT_PLACE_TEMP_BATCH1':
      return {
        op: 'place_from_tray',
        surface: 'ground_ring',
        visionCalib: 'hybrid_smart',
        updateChassisOdom: true,
        grabTiming: 'static_first',
        qrGate: 'skip',
        colorGroup: 1,
        slotGroup: 2,
      };
    case 'PRESET_ACT_GRAB_BATCH2':
      return {
        op: 'pick_to_tray',
        surface: 'turntable',
        visionCalib: 'hybrid_smart',
        updateChassisOdom: true,
        grabTiming: 'static_first',
        qrGate: 'skip',
        colorGroup: 3,
        slotGroup: 0,
      };
    case 'PRESET_ACT_PLACE_ROUGH_BATCH2':
      return {
        op: 'place_and_recover',
        surface: 'ground_ring',
        visionCalib: 'hybrid_smart',
        updateChassisOdom: true,
        grabTiming: 'static_first',
        qrGate: 'skip',
        colorGroup: 3,
        slotGroup: 4,
      };
    case 'PRESET_ACT_PLACE_TEMP_BATCH2':
      return {
        op: 'place_from_tray',
        surface: 'stack_layer2',
        visionCalib: 'hybrid_smart',
        updateChassisOdom: true,
        grabTiming: 'static_first',
        qrGate: 'skip',
        colorGroup: 3,
        slotGroup: 4,
      };
    case 'PRESET_ACT_RETURN_PARK':
    case 'PRESET_ACT_NONE':
    default:
      return {
        op: 'none',
        surface: 'none',
        visionCalib: 'off',
        updateChassisOdom: false,
        grabTiming: 'static_first',
        qrGate: 'skip',
        colorGroup: 0,
        slotGroup: 0,
      };
  }
}

export function resolveSegmentTaskProfile(
  seg: Pick<RouteSegmentConfig, 'action' | 'taskProfile'>
): SegmentTaskProfile {
  const base = deriveDefaultTaskProfile(seg.action);
  if (!seg.taskProfile) return base;
  return {
    ...base,
    ...seg.taskProfile,
  };
}

export function sanitizeMissionGlobalConfig(
  raw?: Partial<MissionGlobalConfig> | null
): MissionGlobalConfig {
  const mode: MissionProfileMode =
    raw?.mode === 'chassis_only' || raw?.mode === 'bench_debug' || raw?.mode === 'national_auto'
      ? raw.mode
      : DEFAULT_MISSION_GLOBAL_CONFIG.mode;
  const num = (v: unknown, fb: number, min: number, max: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fb;
    return Math.max(min, Math.min(max, n));
  };
  return {
    mode,
    visionAlignMaxDxMm: Math.round(num(raw?.visionAlignMaxDxMm, DEFAULT_MISSION_GLOBAL_CONFIG.visionAlignMaxDxMm, 2, 100)),
    visionAlignMaxYawDeg: Number(num(raw?.visionAlignMaxYawDeg, DEFAULT_MISSION_GLOBAL_CONFIG.visionAlignMaxYawDeg, 0.5, 15).toFixed(1)),
    qrWaitTimeoutMs: Math.round(num(raw?.qrWaitTimeoutMs, DEFAULT_MISSION_GLOBAL_CONFIG.qrWaitTimeoutMs, 500, 15000)),
    visionWaitTimeoutMs: Math.round(num(raw?.visionWaitTimeoutMs, DEFAULT_MISSION_GLOBAL_CONFIG.visionWaitTimeoutMs, 500, 15000)),
    allowEarlyQrCache: typeof raw?.allowEarlyQrCache === 'boolean' ? raw.allowEarlyQrCache : DEFAULT_MISSION_GLOBAL_CONFIG.allowEarlyQrCache,
    preStartLidarEnabled:
      typeof raw?.preStartLidarEnabled === 'boolean'
        ? raw.preStartLidarEnabled
        : mode === 'national_auto',
    lidarServoExtendMs: Math.round(
      num(raw?.lidarServoExtendMs, DEFAULT_MISSION_GLOBAL_CONFIG.lidarServoExtendMs ?? 300, 100, 1000)
    ),
    lidarScanTimeoutMs: Math.round(
      num(raw?.lidarScanTimeoutMs, DEFAULT_MISSION_GLOBAL_CONFIG.lidarScanTimeoutMs ?? 3500, 1500, 8000)
    ),
  };
}

/**
 * 解析本段最终绑定的 SCARA 动作组：
 * 1. 若 taskProfile.scaraActionOverride 指定了动作名且在 manifest 中存在，优先采用（支持决赛任意改绑）
 * 2. 否则按 PresetAction 自动匹配（支持同类型复用开关）
 */
export function resolveSegmentScaraAction(
  seg: Pick<RouteSegmentConfig, 'action' | 'taskProfile'>,
  manifest: ScaraActionsManifest | null | undefined,
  allowSameTypeFallback = true
): ScaraActionMatch | null {
  if (!manifest || manifest.actions.length === 0) return null;
  const overrideName = seg.taskProfile?.scaraActionOverride?.trim();
  if (overrideName) {
    const hit = manifest.actions.find((a) => a.name === overrideName);
    if (hit) {
      return { action: hit, matchKind: 'exact' };
    }
  }
  return findScaraActionForPreset(manifest, seg.action, allowSameTypeFallback);
}

/* ==================== 32-bit task_word 紧凑位图编解码 ====================
 * 严格对齐 STM32H7 固件 chassis_preset_route.h / chassis_route_store.h：
 *   bit[0]     : valid (1 = 启用 task_word 正交语义)
 *   bit[3:1]   : op (0=NONE, 1=SCAN_QR, 2=PICK_TO_TRAY, 3=PLACE_FROM_TRAY, 4=PLACE_AND_RECOVER, 5=FOLD_CAGE, 6=UNFOLD_WORK)
 *   bit[5:4]   : surface (0=NONE/QR, 1=TURNTABLE, 2=GROUND_RING, 3=STACK_LAYER2)
 *   bit[7:6]   : vision_calib (0=OFF, 1=HYBRID_SMART, 2=CHASSIS_ONLY)
 *   bit[8]     : update_odom (1=视觉残差同步修正里程计/IMU零偏)
 *   bit[9]     : grab_dynamic (0=静止优先, 1=动态提前量)
 *   bit[10]    : qr_strict_gate (1=严格等合法码+ACK, 0=允许默认码/跳过)
 *   bit[13:11] : color_group (0=无, 1..4=任务码第1..4组)
 *   bit[16:14] : slot_group  (0=固定123, 1..4=任务码第1..4组)
 *   bit[20:17] : scara_slot  (0=自动匹配, 1..15=显式动作槽位)
 *   bit[31:21] : reserved (0)
 */

const OP_TO_CODE: Record<StationAtomicOp, number> = {
  none: 0,
  scan_qr: 1,
  pick_to_tray: 2,
  place_from_tray: 3,
  place_and_recover: 4,
  fold_cage: 5,
  unfold_work: 6,
};
const CODE_TO_OP: StationAtomicOp[] = [
  'none',
  'scan_qr',
  'pick_to_tray',
  'place_from_tray',
  'place_and_recover',
  'fold_cage',
  'unfold_work',
];

const SURFACE_TO_CODE: Record<StationSurface, number> = {
  none: 0,
  qr_board: 0,
  turntable: 1,
  ground_ring: 2,
  stack_layer2: 3,
};
const CODE_TO_SURFACE: StationSurface[] = ['none', 'turntable', 'ground_ring', 'stack_layer2'];

const VISION_TO_CODE: Record<VisionCalibPolicy, number> = {
  off: 0,
  hybrid_smart: 1,
  chassis_only: 2,
};
const CODE_TO_VISION: VisionCalibPolicy[] = ['off', 'hybrid_smart', 'chassis_only'];

export function encodeTaskWord(profile: SegmentTaskProfile, scaraSlot = 0): number {
  const opCode = OP_TO_CODE[profile.op] ?? 0;
  const surfCode = SURFACE_TO_CODE[profile.surface] ?? 0;
  const visCode = VISION_TO_CODE[profile.visionCalib] ?? 0;
  const odomBit = profile.updateChassisOdom ? 1 : 0;
  const dynBit = profile.grabTiming === 'dynamic_lead' ? 1 : 0;
  const qrStrictBit = profile.qrGate === 'wait_and_send' ? 1 : 0;
  const cGrp = Math.max(0, Math.min(4, Math.trunc(profile.colorGroup || 0)));
  const sGrp = Math.max(0, Math.min(4, Math.trunc(profile.slotGroup || 0)));
  const slot = Math.max(0, Math.min(15, Math.trunc(scaraSlot || 0)));

  const word =
    1 |
    ((opCode & 0x7) << 1) |
    ((surfCode & 0x3) << 4) |
    ((visCode & 0x3) << 6) |
    ((odomBit & 0x1) << 8) |
    ((dynBit & 0x1) << 9) |
    ((qrStrictBit & 0x1) << 10) |
    ((cGrp & 0x7) << 11) |
    ((sGrp & 0x7) << 14) |
    ((slot & 0xf) << 17);
  return word >>> 0;
}

export function decodeTaskWord(word: number): {
  valid: boolean;
  profile: SegmentTaskProfile;
  scaraSlot: number;
} {
  const u = word >>> 0;
  const valid = (u & 0x1) !== 0;
  const opCode = (u >>> 1) & 0x7;
  const surfCode = (u >>> 4) & 0x3;
  const visCode = (u >>> 6) & 0x3;
  const updateChassisOdom = ((u >>> 8) & 0x1) !== 0;
  const grabTiming: GrabTimingMode = ((u >>> 9) & 0x1) !== 0 ? 'dynamic_lead' : 'static_first';
  const qrStrict = ((u >>> 10) & 0x1) !== 0;
  const colorGroup = Math.min(4, (u >>> 11) & 0x7) as 0 | 1 | 2 | 3 | 4;
  const slotGroup = Math.min(4, (u >>> 14) & 0x7) as 0 | 1 | 2 | 3 | 4;
  const scaraSlot = (u >>> 17) & 0xf;

  const op: StationAtomicOp = CODE_TO_OP[opCode] ?? 'none';
  const surface: StationSurface =
    op === 'scan_qr'
      ? 'qr_board'
      : op === 'fold_cage' || op === 'unfold_work'
        ? 'none'
        : (CODE_TO_SURFACE[surfCode] ?? 'none');
  const visionCalib: VisionCalibPolicy = CODE_TO_VISION[visCode] ?? 'off';
  const qrGate: QrGatePolicy =
    op === 'scan_qr' ? (qrStrict ? 'wait_and_send' : 'fallback_sample') : 'skip';

  return {
    valid,
    profile: {
      op,
      surface,
      visionCalib,
      updateChassisOdom,
      grabTiming,
      qrGate,
      colorGroup,
      slotGroup,
    },
    scaraSlot,
  };
}

export function encodeSegmentTaskWord(
  seg: Pick<RouteSegmentConfig, 'action' | 'taskProfile'>,
  manifest?: ScaraActionsManifest | null,
  allowSameTypeFallback = true
): number {
  const profile = resolveSegmentTaskProfile(seg);
  const scaraMatch = resolveSegmentScaraAction(seg, manifest, allowSameTypeFallback);
  // 若显式覆盖了动作组名，写入 action.index + 1（与固件 k_scara_actions[scara_slot - 1] 严格 1:1 对齐）
  const explicitSlot =
    seg.taskProfile?.scaraActionOverride && scaraMatch
      ? scaraMatch.action.index + 1
      : 0;
  return encodeTaskWord(profile, explicitSlot);
}

export function formatTaskWordHex(word: number): string {
  return `0x${(word >>> 0).toString(16).toUpperCase().padStart(8, '0')}U`;
}

/** 3 档一键套用预设，输出更新后的段落补丁列表（单次可撤销） */
export function buildMissionPresetPatches(
  segments: RouteSegmentConfig[],
  mode: MissionProfileMode,
  manifest?: ScaraActionsManifest | null,
  allowSameTypeFallback = true
): Array<{ segIdx: number; dwellMs: number; taskProfile: SegmentTaskProfile }> {
  return segments.map((seg, segIdx) => {
    const base = resolveSegmentTaskProfile(seg);

    if (mode === 'chassis_only') {
      return {
        segIdx,
        dwellMs: seg.action === 'PRESET_ACT_RETURN_PARK' ? 0 : 300,
        taskProfile: {
          ...base,
          visionCalib: 'off',
          updateChassisOdom: false,
          qrGate: 'skip',
        },
      };
    }

    const scaraMatch = resolveSegmentScaraAction(seg, manifest, allowSameTypeFallback);

    if (mode === 'bench_debug') {
      const isWork =
        base.op !== 'none' &&
        base.op !== 'scan_qr' &&
        base.op !== 'fold_cage' &&
        base.op !== 'unfold_work';
      return {
        segIdx,
        dwellMs: scaraMatch ? scaraMatch.action.recommendedDwellMs : seg.dwellMs,
        taskProfile: {
          ...base,
          visionCalib: isWork ? 'hybrid_smart' : 'off',
          updateChassisOdom: isWork,
          qrGate: base.op === 'scan_qr' ? 'fallback_sample' : 'skip',
        },
      };
    }

    // national_auto: 严格国赛全自动门禁
    const nat = deriveDefaultTaskProfile(seg.action);
    const keepOp = seg.taskProfile ? seg.taskProfile.op : nat.op;
    const keepSurface = seg.taskProfile ? seg.taskProfile.surface : nat.surface;
    const keepColor = seg.taskProfile ? seg.taskProfile.colorGroup : nat.colorGroup;
    const keepSlot = seg.taskProfile ? seg.taskProfile.slotGroup : nat.slotGroup;
    const isWork =
      keepOp !== 'none' &&
      keepOp !== 'scan_qr' &&
      keepOp !== 'fold_cage' &&
      keepOp !== 'unfold_work';

    return {
      segIdx,
      dwellMs: scaraMatch ? scaraMatch.action.recommendedDwellMs : seg.dwellMs,
      taskProfile: {
        ...nat,
        op: keepOp,
        surface: keepSurface,
        colorGroup: keepColor,
        slotGroup: keepSlot,
        visionCalib: isWork ? 'hybrid_smart' : 'off',
        updateChassisOdom: isWork,
        qrGate: keepOp === 'scan_qr' ? 'wait_and_send' : 'skip',
        scaraActionOverride: seg.taskProfile?.scaraActionOverride,
      },
    };
  });
}

/**
 * 决赛反转工艺链示范一键套用：
 * 自动识别路线中的 扫码 -> 粗加工 -> 暂存 -> 原料转盘 段，切换为：
 * 「扫码 → 粗加工抓地面物块入储物盘 → 暂存区地面放并抓回 → 原料区放至转盘对应位」
 */
export function buildFinalsReversedPatches(
  segments: RouteSegmentConfig[]
): Array<{ segIdx: number; taskProfile: SegmentTaskProfile }> {
  const patches: Array<{ segIdx: number; taskProfile: SegmentTaskProfile }> = [];
  let roughSeen = 0;
  let tempSeen = 0;
  let matSeen = 0;

  segments.forEach((seg, segIdx) => {
    const base = resolveSegmentTaskProfile(seg);
    if (seg.toStation === 'qrcode') {
      patches.push({
        segIdx,
        taskProfile: {
          ...base,
          op: 'scan_qr',
          surface: 'qr_board',
          visionCalib: 'off',
          updateChassisOdom: false,
          qrGate: 'wait_and_send',
          colorGroup: 0,
          slotGroup: 0,
        },
      });
    } else if (seg.toStation === 'roughProcess') {
      roughSeen += 1;
      patches.push({
        segIdx,
        taskProfile: {
          ...base,
          op: 'pick_to_tray',
          surface: 'ground_ring',
          visionCalib: 'hybrid_smart',
          updateChassisOdom: true,
          grabTiming: 'static_first',
          qrGate: 'skip',
          colorGroup: roughSeen === 1 ? 1 : 3,
          slotGroup: 0,
        },
      });
    } else if (seg.toStation === 'tempStorage') {
      tempSeen += 1;
      patches.push({
        segIdx,
        taskProfile: {
          ...base,
          op: 'place_and_recover',
          surface: tempSeen === 1 ? 'ground_ring' : 'stack_layer2',
          visionCalib: 'hybrid_smart',
          updateChassisOdom: true,
          grabTiming: 'static_first',
          qrGate: 'skip',
          colorGroup: tempSeen === 1 ? 1 : 3,
          slotGroup: tempSeen === 1 ? 2 : 4,
        },
      });
    } else if (seg.toStation === 'material') {
      matSeen += 1;
      patches.push({
        segIdx,
        taskProfile: {
          ...base,
          op: 'place_from_tray',
          surface: 'turntable',
          visionCalib: 'hybrid_smart',
          updateChassisOdom: true,
          grabTiming: 'static_first',
          qrGate: 'skip',
          colorGroup: matSeen === 1 ? 1 : 3,
          slotGroup: matSeen === 1 ? 2 : 4,
        },
      });
    }
  });
  return patches;
}

/** 生成单段完整可读作业语义摘要（用于 HUD 停顿播报、路段卡片与 C 注释） */
export function describeSegmentTaskSummary(
  seg: Pick<RouteSegmentConfig, 'action' | 'taskProfile'>,
  manifest?: ScaraActionsManifest | null,
  allowSameTypeFallback = true
): string {
  const p = resolveSegmentTaskProfile(seg);
  if (p.op === 'none') return '仅停靠 / 入库';
  if (p.op === 'fold_cage') return '300×300 检具框收拢 (fold)';
  if (p.op === 'unfold_work') return '2.1 错峰安全展开 (unfold)';
  if (p.op === 'scan_qr') {
    return `扫码 (${QR_GATE_LABELS[p.qrGate]})`;
  }

  const parts: string[] = [];
  parts.push(`${SURFACE_LABELS[p.surface]}·${ATOMIC_OP_LABELS[p.op]}`);

  const codeParts: string[] = [];
  if (p.colorGroup > 0) codeParts.push(`组${p.colorGroup}色`);
  if (p.op !== 'pick_to_tray') {
    codeParts.push(p.slotGroup > 0 ? `组${p.slotGroup}位` : '固定123位');
  }
  if (codeParts.length > 0) parts.push(codeParts.join('/'));

  if (p.visionCalib !== 'off') {
    const vTag = p.visionCalib === 'hybrid_smart' ? '混合校准' : '底盘对正';
    parts.push(p.updateChassisOdom ? `${vTag}+重定位` : vTag);
  }

  const scara = resolveSegmentScaraAction(seg, manifest, allowSameTypeFallback);
  if (scara) {
    parts.push(`SCARA:${scara.action.name}`);
  }

  return parts.join(' · ');
}
