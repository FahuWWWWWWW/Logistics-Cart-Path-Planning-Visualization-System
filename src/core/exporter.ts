import {
  DynamicObstacle,
  ParkingId,
  PlannerEngine,
  RouteGroup,
  RouteGroupsProjectFile,
  RouteProjectFile,
  RouteSegmentConfig,
  StartPoseOffset,
  StationOffsetsMap,
  TopoEdgeId,
} from '../types';
import {
  CAR_SIZE_M,
  CELL_SIZE_M,
  FIELD_SIZE_M,
  FW_CFG,
  getEffectiveStartPose,
  getEffectiveTopoNodes,
  getStationPositions,
  sanitizeStartPoseOffset,
  sanitizeStationOffsets,
  TOPO_EDGES,
  TUNABLE_STATIONS,
} from './constants';
import { degToRad } from './coords';
import { computeFloydWarshall, TOPO_INF } from './topology';
import {
  describeSegmentTaskSummary,
  encodeSegmentTaskWord,
  formatTaskWordHex,
} from './missionPlaybook';
import { ScaraActionsManifest } from './scaraManifest';

function fmtF(n: number, digits = 3): string {
  return `${n.toFixed(digits)}f`;
}

function escapeCString(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function cleanSegmentsForJson(segments: RouteSegmentConfig[]): Omit<RouteSegmentConfig, 'rawAstarPath'>[] {
  return segments.map(({ rawAstarPath: _drop, ...rest }, idx) => ({
    ...rest,
    index: idx,
    waypoints: rest.waypoints.map((w) => ({
      x: Number(w.x.toFixed(4)),
      y: Number(w.y.toFixed(4)),
    })),
  }));
}

/**
 * 导出单个路线组的标准 route_config.json（v2.0.0 兼容格式）
 */
export function buildProjectJson(params: {
  plannerEngine: PlannerEngine;
  narrowCorridorPenalty: number;
  startParking: ParkingId;
  qrBoardYGrid: number;
  materialYGrid?: number;
  stationOffsets?: StationOffsetsMap;
  startPoseOffset?: StartPoseOffset;
  blockedEdges: TopoEdgeId[];
  obstacles: DynamicObstacle[];
  segments: RouteSegmentConfig[];
}): RouteProjectFile {
  const cleanOffsets = sanitizeStationOffsets(params.stationOffsets);
  const cleanStartPoseOffset = sanitizeStartPoseOffset(params.startPoseOffset);
  const materialYGrid =
    typeof params.materialYGrid === 'number'
      ? Math.max(22, Math.min(26, Math.round(params.materialYGrid)))
      : 24;
  return {
    schemaVersion: '2.0.0',
    exportedAt: new Date().toISOString(),
    field: {
      widthM: FIELD_SIZE_M,
      heightM: FIELD_SIZE_M,
      cellSizeM: CELL_SIZE_M,
      carSizeM: CAR_SIZE_M,
    },
    plannerEngine: params.plannerEngine,
    narrowCorridorPenalty: params.narrowCorridorPenalty,
    startParking: params.startParking,
    qrBoardYGrid: params.qrBoardYGrid,
    materialYGrid,
    ...(Object.keys(cleanOffsets).length > 0 ? { stationOffsets: cleanOffsets } : {}),
    ...(cleanStartPoseOffset ? { startPoseOffset: cleanStartPoseOffset } : {}),
    blockedEdges: [...params.blockedEdges],
    obstacles: params.obstacles.map((o) => ({ ...o })),
    segments: cleanSegmentsForJson(params.segments),
  };
}

/**
 * 导出全部路线组的整库 route_groups.json（v3.0.0 多路线组格式）
 */
export function buildRouteGroupsJson(params: {
  activeGroupId: string;
  groups: RouteGroup[];
}): RouteGroupsProjectFile {
  return {
    schemaVersion: '3.0.0',
    exportedAt: new Date().toISOString(),
    field: {
      widthM: FIELD_SIZE_M,
      heightM: FIELD_SIZE_M,
      cellSizeM: CELL_SIZE_M,
      carSizeM: CAR_SIZE_M,
    },
    activeGroupId: params.activeGroupId,
    groups: params.groups.map((g) => {
      const cleanOffsets = sanitizeStationOffsets(g.stationOffsets);
      const cleanStartPoseOffset = sanitizeStartPoseOffset(g.startPoseOffset);
      return {
        id: g.id,
        name: g.name,
        plannerEngine: g.plannerEngine,
        narrowCorridorPenalty: g.narrowCorridorPenalty,
        startParking: g.startParking,
        qrBoardYGrid: g.qrBoardYGrid,
        materialYGrid: g.materialYGrid ?? 24,
        ...(Object.keys(cleanOffsets).length > 0 ? { stationOffsets: cleanOffsets } : {}),
        ...(cleanStartPoseOffset ? { startPoseOffset: cleanStartPoseOffset } : {}),
        blockedEdges: [...g.blockedEdges],
        obstacles: g.obstacles.map((o) => ({ ...o })),
        segments: cleanSegmentsForJson(g.segments),
      };
    }),
  };
}

function normalizeImportedGroup(raw: any, fallbackIndex: number): RouteGroup {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`第 ${fallbackIndex + 1} 个路线组数据无效`);
  }
  if (!Array.isArray(raw.segments) || raw.segments.length === 0) {
    throw new Error(`第 ${fallbackIndex + 1} 个路线组缺少有效的 segments 分段数组`);
  }
  const startParking: ParkingId = raw.startParking === 'parking2' ? 'parking2' : 'parking1';
  const plannerEngine: PlannerEngine = raw.plannerEngine === 'astar' ? 'astar' : 'topology';
  const qrBoardYGrid =
    typeof raw.qrBoardYGrid === 'number'
      ? Math.max(22, Math.min(26, Math.round(raw.qrBoardYGrid)))
      : 24;
  const materialYGrid =
    typeof raw.materialYGrid === 'number'
      ? Math.max(22, Math.min(26, Math.round(raw.materialYGrid)))
      : 24;
  const stationOffsets = sanitizeStationOffsets(raw.stationOffsets);
  const startPoseOffset = sanitizeStartPoseOffset(raw.startPoseOffset);
  const id =
    typeof raw.id === 'string' && raw.id.trim().length > 0
      ? raw.id.trim()
      : `grp-import-${Date.now()}-${fallbackIndex}`;
  const name =
    typeof raw.name === 'string' && raw.name.trim().length > 0
      ? raw.name.trim()
      : `导入路线组 ${fallbackIndex + 1}`;

  return {
    id,
    name,
    plannerEngine,
    narrowCorridorPenalty:
      typeof raw.narrowCorridorPenalty === 'number' ? raw.narrowCorridorPenalty : 1.22,
    startParking,
    qrBoardYGrid,
    materialYGrid,
    ...(Object.keys(stationOffsets).length > 0 ? { stationOffsets } : {}),
    ...(startPoseOffset ? { startPoseOffset } : {}),
    blockedEdges: Array.isArray(raw.blockedEdges) ? raw.blockedEdges : [],
    obstacles: Array.isArray(raw.obstacles) ? raw.obstacles : [],
    segments: (raw.segments as RouteSegmentConfig[]).map((s, idx) => ({
      ...s,
      index: idx,
    })),
  };
}

/** 校验并解析导入的 route_config.json（兼容旧版单路线） */
export function parseProjectJson(rawText: string): RouteProjectFile {
  const obj = JSON.parse(rawText);
  if (!obj || typeof obj !== 'object') {
    throw new Error('JSON 根节点无效');
  }
  if (!Array.isArray(obj.segments) || obj.segments.length === 0) {
    throw new Error('缺少有效的 segments 分段数组');
  }
  const startParking: ParkingId = obj.startParking === 'parking2' ? 'parking2' : 'parking1';
  const plannerEngine: PlannerEngine = obj.plannerEngine === 'astar' ? 'astar' : 'topology';
  const qrBoardYGrid =
    typeof obj.qrBoardYGrid === 'number'
      ? Math.max(22, Math.min(26, Math.round(obj.qrBoardYGrid)))
      : 24;
  const materialYGrid =
    typeof obj.materialYGrid === 'number'
      ? Math.max(22, Math.min(26, Math.round(obj.materialYGrid)))
      : 24;
  const stationOffsets = sanitizeStationOffsets(obj.stationOffsets);
  const startPoseOffset = sanitizeStartPoseOffset(obj.startPoseOffset);

  return {
    schemaVersion: '2.0.0',
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    field: {
      widthM: FIELD_SIZE_M,
      heightM: FIELD_SIZE_M,
      cellSizeM: CELL_SIZE_M,
      carSizeM: CAR_SIZE_M,
    },
    plannerEngine,
    narrowCorridorPenalty:
      typeof obj.narrowCorridorPenalty === 'number' ? obj.narrowCorridorPenalty : 1.22,
    startParking,
    qrBoardYGrid,
    materialYGrid,
    ...(Object.keys(stationOffsets).length > 0 ? { stationOffsets } : {}),
    ...(startPoseOffset ? { startPoseOffset } : {}),
    blockedEdges: Array.isArray(obj.blockedEdges) ? obj.blockedEdges : [],
    obstacles: Array.isArray(obj.obstacles) ? obj.obstacles : [],
    segments: obj.segments,
  };
}

export type ParsedImportedRouteFile =
  | { kind: 'single'; project: RouteProjectFile }
  | { kind: 'groups'; activeGroupId: string; groups: RouteGroup[] };

/** 智能解析导入 JSON：同时兼容 v3.0.0 多路线组文件与 v2.0.0 旧版单路线文件 */
export function parseRouteImportJson(rawText: string): ParsedImportedRouteFile {
  const obj = JSON.parse(rawText);
  if (!obj || typeof obj !== 'object') {
    throw new Error('JSON 根节点无效');
  }
  if (Array.isArray(obj.groups) && obj.groups.length > 0) {
    const groups = obj.groups.map((g: any, idx: number) => normalizeImportedGroup(g, idx));
    const activeGroupId =
      typeof obj.activeGroupId === 'string' && groups.some((g: RouteGroup) => g.id === obj.activeGroupId)
        ? obj.activeGroupId
        : groups[0].id;
    return { kind: 'groups', activeGroupId, groups };
  }
  return { kind: 'single', project: parseProjectJson(rawText) };
}

function appendCommonCDefinitions(lines: string[]) {
  lines.push('#ifndef CHASSIS_PRESET_ROUTE_H');
  lines.push('#define CHASSIS_PRESET_ROUTE_H');
  lines.push('');
  lines.push('#include <stdint.h>');
  lines.push('#include <stdbool.h>');
  lines.push('#include "chassis_path_planner.h"');
  lines.push('');
  lines.push('/* ==================== 1. 分段业务动作与路线契约结构体 ==================== */');
  lines.push('');
  lines.push('typedef enum {');
  lines.push('    PRESET_ACT_NONE = 0,');
  lines.push('    PRESET_ACT_SCAN_QR,');
  lines.push('    PRESET_ACT_GRAB_BATCH1,');
  lines.push('    PRESET_ACT_PLACE_ROUGH_BATCH1,');
  lines.push('    PRESET_ACT_PLACE_TEMP_BATCH1,');
  lines.push('    PRESET_ACT_GRAB_BATCH2,');
  lines.push('    PRESET_ACT_PLACE_ROUGH_BATCH2,');
  lines.push('    PRESET_ACT_PLACE_TEMP_BATCH2,');
  lines.push('    PRESET_ACT_RETURN_PARK');
  lines.push('} PresetAction_t;');
  lines.push('');
  lines.push('/* 32-bit 正交工作点任务编码 task_word 解包宏（初赛自动推导 / 决赛 30s 任意魔改） */');
  lines.push('#define SEG_TASK_IS_VALID(w)     (((w) & 0x1UL) != 0UL)');
  lines.push('#define SEG_TASK_OP(w)           (((w) >> 1U)  & 0x7UL) /* 0=NONE 1=SCAN_QR 2=PICK 3=PLACE 4=PLACE_RECOVER */');
  lines.push('#define SEG_TASK_SURFACE(w)      (((w) >> 4U)  & 0x3UL) /* 0=NONE/QR 1=TURNTABLE 2=GROUND_RING 3=STACK_L2 */');
  lines.push('#define SEG_TASK_VISION(w)       (((w) >> 6U)  & 0x3UL) /* 0=OFF 1=HYBRID_SMART 2=CHASSIS_ONLY */');
  lines.push('#define SEG_TASK_UPDATE_ODOM(w)  ((((w) >> 8U) & 0x1UL) != 0UL)');
  lines.push('#define SEG_TASK_GRAB_DYN(w)     ((((w) >> 9U) & 0x1UL) != 0UL)');
  lines.push('#define SEG_TASK_QR_STRICT(w)    ((((w) >> 10U) & 0x1UL) != 0UL)');
  lines.push('#define SEG_TASK_COLOR_GRP(w)    (((w) >> 11U) & 0x7UL) /* 0=无 1..4=任务码组1..4 */');
  lines.push('#define SEG_TASK_SLOT_GRP(w)     (((w) >> 14U) & 0x7UL) /* 0=固定123 1..4=任务码组1..4 */');
  lines.push('#define SEG_TASK_SCARA_SLOT(w)   (((w) >> 17U) & 0xFUL) /* 0=自动 1..15=显式动作槽位 */');
  lines.push('');
  lines.push('typedef struct {');
  lines.push('    const char           *name;');
  lines.push('    const PathWaypoint_t *waypoints;       /**< 目标稀疏航点序列（不含起点，T7_SetPath 自动拼当前里程计） */');
  lines.push('    uint16_t              waypoint_count;');
  lines.push('    float                 corner_radius_m; /**< 拐角二阶贝塞尔圆角半径 (m) */');
  lines.push('    float                 max_vel_mps;     /**< 段内最大巡航线速度 (m/s) */');
  lines.push('    float                 goal_yaw_rad;    /**< 终点精对齐目标朝向 (rad) */');
  lines.push('    uint32_t              dwell_ms;        /**< 到达后建议停留/作业时间 (ms) */');
  lines.push('    PresetAction_t        action;          /**< 到达后触发的赛程业务动作（向后兼容旧枚举） */');
  lines.push('    uint32_t              task_word;       /**< 32-bit 正交工作点任务编码（支持决赛任意变题，0=按 action 默认） */');
  lines.push('} PresetSegment_t;');
  lines.push('');
  lines.push('typedef struct {');
  lines.push('    uint8_t                start_parking;  /**< 1=启停区1(右下), 2=启停区2(左下) */');
  lines.push('    float                  start_x_m;      /**< 初始发车世界 X (m) */');
  lines.push('    float                  start_y_m;      /**< 初始发车世界 Y (m) */');
  lines.push('    float                  start_yaw_rad;  /**< 初始发车航向 (rad) */');
  lines.push('    const PresetSegment_t *segments;');
  lines.push('    uint16_t               segment_count;');
  lines.push('} PresetRoute_t;');
  lines.push('');
}

function appendTopologySection(
  lines: string[],
  effectiveNodes: ReturnType<typeof getEffectiveTopoNodes>,
  blockedEdges: TopoEdgeId[],
  narrowCorridorPenalty: number
) {
  const fw = computeFloydWarshall(new Set(blockedEdges), narrowCorridorPenalty, effectiveNodes);

  lines.push('/* ==================== 4. 9 节点拓扑路网与 Floyd-Warshall 查表（可选板端动态重规划） ==================== */');
  lines.push('');
  lines.push('#define PRESET_TOPO_NODE_COUNT 9U');
  lines.push('#define PRESET_TOPO_EDGE_COUNT 12U');
  lines.push('');
  lines.push('typedef struct {');
  lines.push('    char  id;');
  lines.push('    float x_m;');
  lines.push('    float y_m;');
  lines.push('} TopoNodeCoord_t;');
  lines.push('');
  lines.push('/* 索引顺序: 0=A, 1=B, 2=C, 3=D, 4=E, 5=F, 6=G, 7=H, 8=I */');
  lines.push('static const TopoNodeCoord_t g_topo_nodes[PRESET_TOPO_NODE_COUNT] = {');
  effectiveNodes.forEach((n) => {
    lines.push(`    { .id = '${n.id}', .x_m = ${fmtF(n.x)}, .y_m = ${fmtF(n.y)} }, /* ${n.label} */`);
  });
  lines.push('};');
  lines.push('');
  lines.push(`/* 12 条走廊边掩码 (bit i = 1 表示被障碍封锁): ${TOPO_EDGES.map((e, i) => `b${i}=${e.id}`).join(', ')} */`);
  let edgeMask = 0;
  TOPO_EDGES.forEach((e, i) => {
    if (blockedEdges.includes(e.id)) edgeMask |= 1 << i;
  });
  lines.push(`#define PRESET_BLOCKED_EDGE_MASK 0x${edgeMask.toString(16).toUpperCase().padStart(3, '0')}U`);
  lines.push('');
  lines.push('/* 当前障碍配置下的 Floyd-Warshall 下一跳查表 (-1 表示不可达) */');
  lines.push('static const int8_t g_topo_floyd_next[PRESET_TOPO_NODE_COUNT][PRESET_TOPO_NODE_COUNT] = {');
  fw.next.forEach((row, r) => {
    const vals = row.map((v) => (v === null ? ' -1' : String(v).padStart(3, ' '))).join(', ');
    lines.push(`    { ${vals} }, /* from ${effectiveNodes[r].id} */`);
  });
  lines.push('};');
  lines.push('');
  lines.push('/* 对应最短加权距离表 (mm, 999999 表示不可达) */');
  lines.push('static const uint32_t g_topo_floyd_dist_mm[PRESET_TOPO_NODE_COUNT][PRESET_TOPO_NODE_COUNT] = {');
  fw.dist.forEach((row, r) => {
    const vals = row
      .map((v) => (v >= TOPO_INF ? '999999' : String(Math.round(v * 1000)).padStart(6, ' ')))
      .join(', ');
    lines.push(`    { ${vals} }, /* from ${effectiveNodes[r].id} */`);
  });
  lines.push('};');
  lines.push('');
  lines.push('#endif /* CHASSIS_PRESET_ROUTE_H */');
  lines.push('');
}

/**
 * 模式 ①：生成单个路线组的标准 C99 头文件（100% 字节级兼容现有固件，零改动直接覆盖编译）
 */
export function generatePresetRouteHeader(params: {
  routeName?: string;
  startParking: ParkingId;
  qrBoardYGrid: number;
  materialYGrid?: number;
  stationOffsets?: StationOffsetsMap;
  startPoseOffset?: StartPoseOffset;
  blockedEdges: TopoEdgeId[];
  narrowCorridorPenalty: number;
  segments: RouteSegmentConfig[];
  scaraManifest?: ScaraActionsManifest | null;
  scaraAllowFallback?: boolean;
}): string {
  const {
    routeName,
    startParking,
    qrBoardYGrid,
    materialYGrid = 24,
    stationOffsets,
    startPoseOffset,
    blockedEdges,
    narrowCorridorPenalty,
    segments,
    scaraManifest = null,
    scaraAllowFallback = true,
  } = params;
  const cleanOffsets = sanitizeStationOffsets(stationOffsets);
  const stations = getStationPositions(qrBoardYGrid, cleanOffsets, materialYGrid);
  const effectiveNodes = getEffectiveTopoNodes(stations);
  const startPose = getEffectiveStartPose(startParking, startPoseOffset);
  const startPos = { x: startPose.x, y: startPose.y };
  const startYawDeg = startPose.yawDeg;
  const startYawRad = startPose.yawRad;
  const parkingNum = startParking === 'parking1' ? 1 : 2;
  const nowStr = new Date().toISOString();

  const offsetSummary = TUNABLE_STATIONS
    .map(({ id, short }) => {
      const off = cleanOffsets[id];
      if (!off) return null;
      return `${short}(${off.dxMm >= 0 ? '+' : ''}${off.dxMm},${off.dyMm >= 0 ? '+' : ''}${off.dyMm}mm)`;
    })
    .filter(Boolean)
    .join(', ');

  const lines: string[] = [];
  lines.push('/**');
  lines.push(' * @file    chassis_preset_route.h');
  lines.push(' * @brief   2027 工创赛智能+物流小车分段预设路线与 9 节点拓扑图契约（由上位机工作台自动生成）');
  lines.push(` * @date    ${nowStr}`);
  lines.push(' * @details 坐标系约定（严格右手物理世界系）：');
  lines.push(' *          - 原点 (0, 0) 位于场地左下角，+X 向右，+Y 向上，单位：米 (m)');
  lines.push(' *          - +Yaw 逆时针为正（0°=+X, +90°=+Y, 180°=-X, -90°=-Y），单位：弧度 (rad)');
  if (routeName) {
    lines.push(` *          - 路线组名称: ${routeName} (${segments.length} 段)`);
  }
  lines.push(` *          - 启停区 ${parkingNum} 初始位姿: (${startPos.x.toFixed(3)}m, ${startPos.y.toFixed(3)}m, ${startYawDeg}deg)${startPose.isOffsetActive ? ` [偏置 ΔX=${startPose.dxMm >= 0 ? '+' : ''}${startPose.dxMm}mm, ΔY=${startPose.dyMm >= 0 ? '+' : ''}${startPose.dyMm}mm, ΔYaw=${startPose.dYawDeg >= 0 ? '+' : ''}${startPose.dYawDeg}°${startPose.syncReturnPark ? ', 返航同步' : ''}]` : ''}`);
  lines.push(` *          - 底墙二维码板位置: X_grid=${qrBoardYGrid} -> world_x=${stations.qrcode.x.toFixed(3)}m`);
  lines.push(` *          - 右墙原料圆盘位置: Y_grid=${materialYGrid} -> world_y=${stations.material.y.toFixed(3)}m`);
  if (offsetSummary) {
    lines.push(` *          - 工位现场微调: ${offsetSummary}`);
  }
  lines.push(` *          - 封锁走廊边: ${blockedEdges.length > 0 ? blockedEdges.join(', ') : '无'}`);
  lines.push(' *');
  lines.push(' * @usage   在 T0_VMS 中直接调用下位机 T7_SetPath() 逐段执行：');
  lines.push(' *          ```c');
  lines.push(' *          for (uint16_t i = 0; i < g_preset_route.segment_count; i++) {');
  lines.push(' *              const PresetSegment_t *seg = &g_preset_route.segments[i];');
  lines.push(' *              T7_SetPath(seg->waypoints, seg->waypoint_count,');
  lines.push(' *                         seg->corner_radius_m, seg->max_vel_mps, (uint8_t)i);');
  lines.push(' *              while (!T7_IsTargetReached()) { osDelay(20); }');
  lines.push(' *              // 按 seg->action 执行抓取/放置/扫码，或 osDelay(seg->dwell_ms)');
  lines.push(' *          }');
  lines.push(' *          ```');
  lines.push(' */');
  lines.push('');

  appendCommonCDefinitions(lines);

  lines.push('/* ==================== 2. 各段稀疏航点常量数组 ==================== */');
  lines.push('');

  segments.forEach((seg, idx) => {
    const outWps = seg.waypoints.length >= 2 ? seg.waypoints.slice(1) : seg.waypoints;
    const goalYawRad = degToRad(seg.goalYawDeg);
    lines.push(`/* 段 ${idx}: ${seg.name} (goal_yaw=${seg.goalYawDeg}deg, R=${seg.cornerRadiusM.toFixed(2)}m, Vmax=${seg.maxVelMps.toFixed(2)}m/s) */`);
    lines.push(`static const PathWaypoint_t s_preset_seg${idx}_wps[${outWps.length}] = {`);
    outWps.forEach((wp, wi) => {
      const isLast = wi === outWps.length - 1;
      lines.push(
        `    { .x_m = ${fmtF(wp.x)}, .y_m = ${fmtF(wp.y)}, .yaw_rad = ${fmtF(isLast ? goalYawRad : 0, 4)}, .has_yaw = ${isLast ? 'true ' : 'false'} },`
      );
    });
    lines.push('};');
    lines.push('');
  });

  lines.push(`/* ==================== 3. 完整 ${segments.length} 段赛程定义 ==================== */`);
  lines.push('');
  lines.push(`static const PresetSegment_t s_preset_segments[${segments.length}] = {`);
  segments.forEach((seg, idx) => {
    const outCount = seg.waypoints.length >= 2 ? seg.waypoints.length - 1 : seg.waypoints.length;
    const goalYawRad = degToRad(seg.goalYawDeg);
    const taskWord = encodeSegmentTaskWord(seg, scaraManifest, scaraAllowFallback);
    const taskDesc = describeSegmentTaskSummary(seg, scaraManifest, scaraAllowFallback);
    lines.push('    {');
    lines.push(`        .name            = "${escapeCString(seg.name)}",`);
    lines.push(`        .waypoints       = s_preset_seg${idx}_wps,`);
    lines.push(`        .waypoint_count  = ${outCount}U,`);
    lines.push(`        .corner_radius_m = ${fmtF(seg.cornerRadiusM)},`);
    lines.push(`        .max_vel_mps     = ${fmtF(seg.maxVelMps)},`);
    lines.push(`        .goal_yaw_rad    = ${fmtF(goalYawRad, 4)},`);
    lines.push(`        .dwell_ms        = ${Math.round(seg.dwellMs)}U,`);
    lines.push(`        .action          = ${seg.action},`);
    lines.push(`        .task_word       = ${formatTaskWordHex(taskWord)}, /* ${taskDesc} */`);
    lines.push('    },');
  });
  lines.push('};');
  lines.push('');
  lines.push('static const PresetRoute_t g_preset_route = {');
  lines.push(`    .start_parking = ${parkingNum}U,`);
  lines.push(`    .start_x_m     = ${fmtF(startPos.x)},`);
  lines.push(`    .start_y_m     = ${fmtF(startPos.y)},`);
  lines.push(`    .start_yaw_rad = ${fmtF(startYawRad, 4)},`);
  lines.push('    .segments      = s_preset_segments,');
  lines.push(`    .segment_count = ${segments.length}U,`);
  lines.push('};');
  lines.push('');

  appendTopologySection(lines, effectiveNodes, blockedEdges, narrowCorridorPenalty);
  return lines.join('\n');
}

/**
 * 模式 ②：生成「多路线合集」chassis_preset_route.h
 * - 严格保持 PresetRoute_t / PresetSegment_t / g_preset_route 兼容（现有固件零改动也能编译通过）
 * - 同步导出 PRESET_ROUTE_GROUP_COUNT、PRESET_DEFAULT_ROUTE_IDX、g_preset_route_groups[N] 与 g_preset_route_names[N]
 *   供 MCU 按组号动态切换多套路线方案
 */
export function generatePresetRouteHeaderBundle(params: {
  groups: RouteGroup[];
  defaultGroupId: string;
  scaraManifest?: ScaraActionsManifest | null;
  scaraAllowFallback?: boolean;
}): string {
  const { scaraManifest = null, scaraAllowFallback = true } = params;
  const validGroups = params.groups.filter((g) => g.segments.length > 0);
  if (validGroups.length === 0) {
    throw new Error('至少需要包含 1 个有效路线组才能导出');
  }
  const defaultIdx = Math.max(
    0,
    validGroups.findIndex((g) => g.id === params.defaultGroupId)
  );
  const defGroup = validGroups[defaultIdx];
  const defCleanOffsets = sanitizeStationOffsets(defGroup.stationOffsets);
  const defStations = getStationPositions(defGroup.qrBoardYGrid, defCleanOffsets, defGroup.materialYGrid ?? 24);
  const defEffectiveNodes = getEffectiveTopoNodes(defStations);
  const nowStr = new Date().toISOString();

  const lines: string[] = [];
  lines.push('/**');
  lines.push(' * @file    chassis_preset_route.h');
  lines.push(` * @brief   2027 工创赛多路线组预设合集与 9 节点拓扑图契约（共 ${validGroups.length} 组，由上位机自动生成）`);
  lines.push(` * @date    ${nowStr}`);
  lines.push(' * @details 坐标系约定（严格右手物理世界系）：');
  lines.push(' *          - 原点 (0, 0) 位于场地左下角，+X 向右，+Y 向上，单位：米 (m)');
  lines.push(' *          - +Yaw 逆时针为正（0°=+X, +90°=+Y, 180°=-X, -90°=-Y），单位：弧度 (rad)');
  lines.push(` *          - 默认启动路线组: [${defaultIdx}] ${defGroup.name}`);
  validGroups.forEach((g, gi) => {
    const pNum = g.startParking === 'parking1' ? 1 : 2;
    const vmax = g.segments[0]?.maxVelMps ?? FW_CFG.DEFAULT_VMAX_MPS;
    lines.push(` *          - 组 ${gi}: ${g.name} (P${pNum}, ${g.segments.length}段, Vmax=${vmax.toFixed(2)}m/s)${gi === defaultIdx ? ' [DEFAULT]' : ''}`);
  });
  lines.push(' *');
  lines.push(' * @usage   兼容旧版固件（直接访问 g_preset_route 指向默认组），亦支持板端按索引切换：');
  lines.push(' *          const PresetRoute_t *route = &g_preset_route_groups[route_idx];');
  lines.push(' */');
  lines.push('');

  appendCommonCDefinitions(lines);

  lines.push('#if defined(__GNUC__) || defined(__clang__)');
  lines.push('#define PRESET_MAYBE_UNUSED __attribute__((unused))');
  lines.push('#else');
  lines.push('#define PRESET_MAYBE_UNUSED');
  lines.push('#endif');
  lines.push('');
  lines.push(`#define PRESET_ROUTE_GROUP_COUNT  ${validGroups.length}U`);
  lines.push(`#define PRESET_DEFAULT_ROUTE_IDX  ${defaultIdx}U`);
  lines.push('');
  lines.push('/* ==================== 2. 各路线组稀疏航点与分段定义 ==================== */');
  lines.push('');

  validGroups.forEach((g, gi) => {
    lines.push(`/* ---------- 路线组 ${gi}: ${g.name} (${g.segments.length} 段) ---------- */`);
    g.segments.forEach((seg, si) => {
      const outWps = seg.waypoints.length >= 2 ? seg.waypoints.slice(1) : seg.waypoints;
      const goalYawRad = degToRad(seg.goalYawDeg);
      lines.push(`static const PathWaypoint_t s_grp${gi}_seg${si}_wps[${outWps.length}] = {`);
      outWps.forEach((wp, wi) => {
        const isLast = wi === outWps.length - 1;
        lines.push(
          `    { .x_m = ${fmtF(wp.x)}, .y_m = ${fmtF(wp.y)}, .yaw_rad = ${fmtF(isLast ? goalYawRad : 0, 4)}, .has_yaw = ${isLast ? 'true ' : 'false'} },`
        );
      });
      lines.push('};');
    });
    lines.push('');
    lines.push(`static const PresetSegment_t s_grp${gi}_segments[${g.segments.length}] = {`);
    g.segments.forEach((seg, si) => {
      const outCount = seg.waypoints.length >= 2 ? seg.waypoints.length - 1 : seg.waypoints.length;
      const goalYawRad = degToRad(seg.goalYawDeg);
      const taskWord = encodeSegmentTaskWord(seg, scaraManifest, scaraAllowFallback);
      const taskDesc = describeSegmentTaskSummary(seg, scaraManifest, scaraAllowFallback);
      lines.push('    {');
      lines.push(`        .name            = "${escapeCString(seg.name)}",`);
      lines.push(`        .waypoints       = s_grp${gi}_seg${si}_wps,`);
      lines.push(`        .waypoint_count  = ${outCount}U,`);
      lines.push(`        .corner_radius_m = ${fmtF(seg.cornerRadiusM)},`);
      lines.push(`        .max_vel_mps     = ${fmtF(seg.maxVelMps)},`);
      lines.push(`        .goal_yaw_rad    = ${fmtF(goalYawRad, 4)},`);
      lines.push(`        .dwell_ms        = ${Math.round(seg.dwellMs)}U,`);
      lines.push(`        .action          = ${seg.action},`);
      lines.push(`        .task_word       = ${formatTaskWordHex(taskWord)}, /* ${taskDesc} */`);
      lines.push('    },');
    });
    lines.push('};');
    lines.push('');
  });

  lines.push('/* ==================== 3. 多路线组合集索引表与默认兼容别名 ==================== */');
  lines.push('');
  lines.push('static const char *const g_preset_route_names[PRESET_ROUTE_GROUP_COUNT] PRESET_MAYBE_UNUSED = {');
  validGroups.forEach((g, gi) => {
    lines.push(`    "${escapeCString(g.name)}", /* [${gi}] */`);
  });
  lines.push('};');
  lines.push('');
  lines.push('static const PresetRoute_t g_preset_route_groups[PRESET_ROUTE_GROUP_COUNT] = {');
  validGroups.forEach((g, gi) => {
    const startPose = getEffectiveStartPose(g.startParking, g.startPoseOffset);
    const parkingNum = g.startParking === 'parking1' ? 1 : 2;
    lines.push(`    /* [${gi}] ${g.name}${startPose.isOffsetActive ? ` (Δ${startPose.dxMm},${startPose.dyMm}mm,${startPose.dYawDeg}°)` : ''} */`);
    lines.push('    {');
    lines.push(`        .start_parking = ${parkingNum}U,`);
    lines.push(`        .start_x_m     = ${fmtF(startPose.x)},`);
    lines.push(`        .start_y_m     = ${fmtF(startPose.y)},`);
    lines.push(`        .start_yaw_rad = ${fmtF(startPose.yawRad, 4)},`);
    lines.push(`        .segments      = s_grp${gi}_segments,`);
    lines.push(`        .segment_count = ${g.segments.length}U,`);
    lines.push('    },');
  });
  lines.push('};');
  lines.push('');
  lines.push('/* 兼容现有固件直接引用 g_preset_route（指向默认启动路线组） */');
  lines.push('#ifndef CHASSIS_PRESET_NO_DEFAULT_ALIAS');
  lines.push('#define g_preset_route (g_preset_route_groups[PRESET_DEFAULT_ROUTE_IDX])');
  lines.push('#endif');
  lines.push('');

  appendTopologySection(lines, defEffectiveNodes, defGroup.blockedEdges, defGroup.narrowCorridorPenalty);
  return lines.join('\n');
}

/** 触发浏览器文件下载 */
export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
