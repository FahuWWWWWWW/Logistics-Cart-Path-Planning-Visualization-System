import {
  BuiltSegmentTrajectory,
  CreateRouteGroupSpec,
  RouteGroup,
  RouteGroupMetrics,
  SegmentCollisionReport,
} from '../types';
import { getEffectiveStartPose, sanitizeStartPoseOffset } from './constants';
import { buildSegmentTrajectory } from './trajectory';
import { checkSegmentCollision } from './collision';
import { isTopologyFullyConnected } from './topology';

/**
 * 轻量 FNV-1a 32-bit 内容指纹：用于检测路线组自上次写入 Flash / 导出 .h 后是否被修改（脏状态检测）
 * 仅对影响运动/下发结果的核心字段序列化（忽略纯 UI/临时字段）
 */
export function computeGroupFingerprint(g: RouteGroup): string {
  const canonical = {
    p: g.startParking,
    e: g.plannerEngine,
    np: Number(g.narrowCorridorPenalty.toFixed(3)),
    qr: g.qrBoardYGrid,
    my: g.materialYGrid ?? 24,
    off: g.stationOffsets ?? {},
    sp: sanitizeStartPoseOffset(g.startPoseOffset) ?? null,
    be: [...g.blockedEdges].sort(),
    obs: g.obstacles.map((o) => [
      Number(o.x.toFixed(3)),
      Number(o.y.toFixed(3)),
      Number(o.diameterM.toFixed(3)),
      o.edgeId ?? '',
    ]),
    segs: g.segments.map((s) => ({
      f: s.fromStation,
      t: s.toStation,
      r: Number(s.cornerRadiusM.toFixed(3)),
      v: Number(s.maxVelMps.toFixed(3)),
      y: Math.round(s.goalYawDeg * 10) / 10,
      d: Math.round(s.dwellMs),
      a: s.action,
      w: s.waypoints.map((w) => [Number(w.x.toFixed(4)), Number(w.y.toFixed(4))]),
    })),
  };

  const str = JSON.stringify(canonical);
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * 一次性评估任意路线组的物理轨迹、SAT 碰撞、耗时、连通性与内容指纹
 * 用于「新建路线组实时试算」「多组横向对比矩阵」「画布 Ghost 叠画」
 */
export function evaluateRouteGroup(g: RouteGroup): RouteGroupMetrics {
  const trajectories: BuiltSegmentTrajectory[] = [];
  const collisionReports: SegmentCollisionReport[] = [];

  let curYaw = getEffectiveStartPose(g.startParking, g.startPoseOffset).yawDeg;
  let totalLengthM = 0;
  let totalTravelTimeS = 0;
  let totalDwellTimeS = 0;
  let minClearanceMm = Infinity;
  let unsafeSegmentCount = 0;
  let firstUnsafeSegIndex: number | null = null;
  let lockedSegmentCount = 0;

  for (let i = 0; i < g.segments.length; i++) {
    const seg = g.segments[i];
    if (seg.isManualLocked) lockedSegmentCount++;
    const tr = buildSegmentTrajectory(seg, curYaw, g.obstacles);
    const col = checkSegmentCollision(tr, g.obstacles);
    trajectories.push(tr);
    collisionReports.push(col);

    curYaw = seg.goalYawDeg;
    totalLengthM += tr.totalLengthM;
    totalTravelTimeS += tr.travelTimeS;
    totalDwellTimeS += seg.dwellMs / 1000;
    if (col.minClearanceMm < minClearanceMm) minClearanceMm = col.minClearanceMm;
    if (!col.isSafe) {
      unsafeSegmentCount++;
      if (firstUnsafeSegIndex === null) firstUnsafeSegIndex = i;
    }
  }

  const connected =
    g.plannerEngine === 'astar'
      ? trajectories.every((t) => t.valid)
      : isTopologyFullyConnected(g.startParking, new Set(g.blockedEdges));

  return {
    groupId: g.id,
    totalLengthM,
    totalTravelTimeS,
    totalDwellTimeS,
    totalTimeS: totalTravelTimeS + totalDwellTimeS,
    minClearanceMm: Number.isFinite(minClearanceMm) ? minClearanceMm : 0,
    unsafeSegmentCount,
    firstUnsafeSegIndex,
    lockedSegmentCount,
    connected,
    trajectories,
    collisionReports,
    fingerprint: computeGroupFingerprint(g),
  };
}

/** 根据自定义建组配置智能生成简洁工程风格默认名称 */
export function suggestRouteGroupName(spec: CreateRouteGroupSpec): string {
  const pTag = spec.startParking === 'parking2' ? 'P2' : 'P1';
  const vTag =
    Math.abs(spec.maxVelMps - 0.65) < 0.015
      ? 'ECO'
      : Math.abs(spec.maxVelMps - 0.88) < 0.015
        ? 'STD'
        : Math.abs(spec.maxVelMps - 1.05) < 0.015
          ? 'MAX'
          : `${spec.maxVelMps.toFixed(2)}m/s`;

  const structTag =
    spec.structure === 'full8'
      ? '8段'
      : spec.structure === 'batch1_4'
        ? '第一批4段'
        : spec.structure === 'single1'
          ? '单段测试'
          : spec.structure === 'clone_active'
            ? '克隆变体'
            : `${Math.max(1, spec.customStops.length)}段自编`;

  const suffixes: string[] = [];
  if (spec.obstaclePreset === 'center_e') suffixes.push('封E');
  else if (spec.obstaclePreset === 'dg_hi') suffixes.push('DG-HI');
  else if (spec.obstaclePreset === 'random2') suffixes.push('随机2障');
  else if (spec.obstaclePreset === 'custom_edges' && spec.customBlockedEdges.length > 0) {
    suffixes.push(`封${spec.customBlockedEdges.length}边`);
  }

  if (spec.actionMode === 'chassis_only') suffixes.push('纯底盘');
  else if (spec.actionMode === 'scan_only') suffixes.push('仅扫码');

  const suffixStr = suffixes.length > 0 ? ` · ${suffixes.join('/')}` : '';
  return `${pTag} ${vTag} (${structTag})${suffixStr}`;
}

export interface McuStartRouteTarget {
  /** 下发给 STM32H7 START 帧的 route_idx（与 chassis_route_runner.c 槽位号严格 1:1 对齐） */
  routeIdx: number;
  /** 按钮上清晰展示的目标槽位文案（例如 START Flash·G0 / START P1·组3） */
  buttonLabel: string;
  /** 是否指向 W25Q64 Flash 固化槽 G0 */
  isFlashSlot: boolean;
}

/**
 * 解析发给 STM32H7 的 START.route_idx：
 * - 固件 chassis_route_runner.c 中，只要 W25Q64 Flash 存在有效路线（s_flash_view_ready=true），
 *   Flash 路线固定占 G0 (route_idx=0)，所有内置 .h 路线组下标整体顺移 +1（G1=内置[0]..）。
 * - 因此：当前组已固化到 Flash 时必须发 route_idx=0；若 Flash 存的是别的组但要跑当前未固化内置组，发 activeGroupIndex + 1；
 *   若 Flash 为空（已清 Flash），直接发 activeGroupIndex。
 */
export function resolveMcuStartRouteIdx(params: {
  parking: 1 | 2;
  activeGroupIndex: number;
  isFlashSynced: boolean;
  hasAnyFlashRoute?: boolean;
}): McuStartRouteTarget {
  const { parking, activeGroupIndex, isFlashSynced, hasAnyFlashRoute = false } = params;
  if (isFlashSynced) {
    return {
      routeIdx: 0,
      buttonLabel: 'START Flash·G0',
      isFlashSlot: true,
    };
  }
  const routeIdx = hasAnyFlashRoute ? activeGroupIndex + 1 : activeGroupIndex;
  return {
    routeIdx,
    buttonLabel: `START P${parking}·G${routeIdx}`,
    isFlashSlot: false,
  };
}
