import {
  DynamicObstacle,
  ParkingId,
  PlannerEngine,
  RouteProjectFile,
  RouteSegmentConfig,
  StationOffsetsMap,
  TopoEdgeId,
} from '../types';
import {
  CAR_SIZE_M,
  CELL_SIZE_M,
  FIELD_SIZE_M,
  getEffectiveTopoNodes,
  getStartYawDeg,
  getStationPositions,
  sanitizeStationOffsets,
  TOPO_EDGES,
  TUNABLE_STATIONS,
} from './constants';
import { degToRad } from './coords';
import { computeFloydWarshall, TOPO_INF } from './topology';

function fmtF(n: number, digits = 3): string {
  return `${n.toFixed(digits)}f`;
}

/**
 * 导出标准 route_config.json 工程配置
 */
export function buildProjectJson(params: {
  plannerEngine: PlannerEngine;
  narrowCorridorPenalty: number;
  startParking: ParkingId;
  qrBoardYGrid: number;
  stationOffsets?: StationOffsetsMap;
  blockedEdges: TopoEdgeId[];
  obstacles: DynamicObstacle[];
  segments: RouteSegmentConfig[];
}): RouteProjectFile {
  const cleanOffsets = sanitizeStationOffsets(params.stationOffsets);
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
    ...(Object.keys(cleanOffsets).length > 0 ? { stationOffsets: cleanOffsets } : {}),
    blockedEdges: [...params.blockedEdges],
    obstacles: params.obstacles.map((o) => ({ ...o })),
    segments: params.segments.map(({ rawAstarPath: _drop, ...rest }) => ({
      ...rest,
      waypoints: rest.waypoints.map((w) => ({
        x: Number(w.x.toFixed(4)),
        y: Number(w.y.toFixed(4)),
      })),
    })),
  };
}

/** 校验并解析导入的 route_config.json */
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
  const stationOffsets = sanitizeStationOffsets(obj.stationOffsets);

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
      typeof obj.narrowCorridorPenalty === 'number' ? obj.narrowCorridorPenalty : 1.15,
    startParking,
    qrBoardYGrid,
    ...(Object.keys(stationOffsets).length > 0 ? { stationOffsets } : {}),
    blockedEdges: Array.isArray(obj.blockedEdges) ? obj.blockedEdges : [],
    obstacles: Array.isArray(obj.obstacles) ? obj.obstacles : [],
    segments: obj.segments,
  };
}

/**
 * 生成可直接覆盖固件 Task/Chassis_Motion/chassis_preset_route.h 的标准 C99 头文件
 * 同时包含：
 * 1) 静态 8 段 PresetRoute_t g_preset_route（严格复用 PathWaypoint_t）
 * 2) 9 节点拓扑路网 + Floyd-Warshall 9×9 查表常量（供 STM32H7 板端脱机动态避障使用）
 */
export function generatePresetRouteHeader(params: {
  startParking: ParkingId;
  qrBoardYGrid: number;
  stationOffsets?: StationOffsetsMap;
  blockedEdges: TopoEdgeId[];
  narrowCorridorPenalty: number;
  segments: RouteSegmentConfig[];
}): string {
  const { startParking, qrBoardYGrid, stationOffsets, blockedEdges, narrowCorridorPenalty, segments } = params;
  const cleanOffsets = sanitizeStationOffsets(stationOffsets);
  const stations = getStationPositions(qrBoardYGrid, cleanOffsets);
  const effectiveNodes = getEffectiveTopoNodes(stations);
  const startPos = stations[startParking];
  const startYawDeg = getStartYawDeg(startParking);
  const startYawRad = degToRad(startYawDeg);
  const parkingNum = startParking === 'parking1' ? 1 : 2;
  const nowStr = new Date().toISOString();

  const fw = computeFloydWarshall(new Set(blockedEdges), narrowCorridorPenalty, effectiveNodes);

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
  lines.push(` *          - 启停区 ${parkingNum} 初始位姿: (${startPos.x.toFixed(3)}m, ${startPos.y.toFixed(3)}m, ${startYawDeg}deg)`);
  lines.push(` *          - 底墙二维码板位置: X_grid=${qrBoardYGrid} -> world_x=${stations.qrcode.x.toFixed(3)}m`);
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
  lines.push('typedef struct {');
  lines.push('    const char           *name;');
  lines.push('    const PathWaypoint_t *waypoints;       /**< 目标稀疏航点序列（不含起点，T7_SetPath 自动拼当前里程计） */');
  lines.push('    uint16_t              waypoint_count;');
  lines.push('    float                 corner_radius_m; /**< 拐角二阶贝塞尔圆角半径 (m) */');
  lines.push('    float                 max_vel_mps;     /**< 段内最大巡航线速度 (m/s) */');
  lines.push('    float                 goal_yaw_rad;    /**< 终点精对齐目标朝向 (rad) */');
  lines.push('    uint32_t              dwell_ms;        /**< 到达后建议停留/作业时间 (ms) */');
  lines.push('    PresetAction_t        action;          /**< 到达后触发的赛程业务动作 */');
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
  lines.push('/* ==================== 2. 各段稀疏航点常量数组 ==================== */');
  lines.push('');

  segments.forEach((seg, idx) => {
    // T7_SetPath 会自动将当前里程计作为 full_wps[0]，因此这里导出 seg.waypoints.slice(1)（确保至少包含终点）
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

  lines.push('/* ==================== 3. 完整 8 段赛程定义 ==================== */');
  lines.push('');
  lines.push(`static const PresetSegment_t s_preset_segments[${segments.length}] = {`);
  segments.forEach((seg, idx) => {
    const outCount = seg.waypoints.length >= 2 ? seg.waypoints.length - 1 : seg.waypoints.length;
    const goalYawRad = degToRad(seg.goalYawDeg);
    lines.push('    {');
    lines.push(`        .name            = "${seg.name}",`);
    lines.push(`        .waypoints       = s_preset_seg${idx}_wps,`);
    lines.push(`        .waypoint_count  = ${outCount}U,`);
    lines.push(`        .corner_radius_m = ${fmtF(seg.cornerRadiusM)},`);
    lines.push(`        .max_vel_mps     = ${fmtF(seg.maxVelMps)},`);
    lines.push(`        .goal_yaw_rad    = ${fmtF(goalYawRad, 4)},`);
    lines.push(`        .dwell_ms        = ${Math.round(seg.dwellMs)}U,`);
    lines.push(`        .action          = ${seg.action},`);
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
