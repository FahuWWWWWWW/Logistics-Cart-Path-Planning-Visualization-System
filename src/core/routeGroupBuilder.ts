import {
  CreateRouteGroupSpec,
  DynamicObstacle,
  ParkingId,
  PlannerEngine,
  PresetAction,
  RouteActionMode,
  RouteGroup,
  RouteGroupTemplateId,
  RouteSegmentConfig,
  StationId,
  StationOffsetsMap,
  TopoEdgeId,
  WorldPoint,
} from '../types';
import {
  createDefaultSegmentsTemplate,
  DEFAULT_OBSTACLE_DIAMETER_M,
  FW_CFG,
  getEffectiveStartPose,
  getStartYawDeg,
  getStationPositions,
  sanitizeStartPoseOffset,
  sanitizeStationOffsets,
  SEGMENT_COLORS,
  migrateLegacySegmentColor,
  STATION_META,
  TOPO_EDGE_MAP,
  TOPO_EDGES,
} from './constants';
import {
  CENTRAL_E_EDGES,
  isTopologyFullyConnected,
  planTopologySegment,
} from './topology';
import { buildDilatedOccupancyGrid, planAStarSegment } from './astar';

export const ROUTE_GROUPS_STORAGE_KEY = 'gc2027_route_groups_v1';
export const ROUTE_GROUPS_SCHEMA_VERSION = 8;

export interface PersistedGroupsStore {
  schemaVersion?: number;
  activeGroupId: string;
  groups: RouteGroup[];
}

export function cloneGroup(g: RouteGroup): RouteGroup {
  return {
    ...g,
    stationOffsets: g.stationOffsets ? sanitizeStationOffsets(g.stationOffsets) : undefined,
    startPoseOffset: sanitizeStartPoseOffset(g.startPoseOffset),
    blockedEdges: [...g.blockedEdges],
    obstacles: g.obstacles.map((o) => ({ ...o })),
    segments: g.segments.map((s) => ({
      ...s,
      waypoints: s.waypoints.map((w) => ({ ...w })),
      topoNodes: s.topoNodes ? [...s.topoNodes] : undefined,
      rawAstarPath: s.rawAstarPath ? s.rawAstarPath.map((w) => ({ ...w })) : undefined,
    })),
  };
}

export function defaultYawForStation(station: StationId, startParking: ParkingId): number {
  switch (station) {
    case 'material':
      return 0;
    case 'roughProcess':
      return 180;
    case 'tempStorage':
      return 90;
    case 'qrcode':
      return getStartYawDeg(startParking);
    case 'parking1':
    case 'parking2':
      return getStartYawDeg(station);
  }
}

export function defaultActionForStation(station: StationId): PresetAction {
  switch (station) {
    case 'qrcode':
      return 'PRESET_ACT_SCAN_QR';
    case 'material':
      return 'PRESET_ACT_GRAB_BATCH1';
    case 'roughProcess':
      return 'PRESET_ACT_PLACE_ROUGH_BATCH1';
    case 'tempStorage':
      return 'PRESET_ACT_PLACE_TEMP_BATCH1';
    case 'parking1':
    case 'parking2':
      return 'PRESET_ACT_RETURN_PARK';
  }
}

export function computeSegmentWaypoints(
  template: Omit<RouteSegmentConfig, 'waypoints'>,
  engine: PlannerEngine,
  stations: Record<StationId, WorldPoint>,
  blockedEdgeSet: Set<TopoEdgeId>,
  obstacles: DynamicObstacle[],
  narrowPenalty: number,
  gridCache?: number[][]
): RouteSegmentConfig {
  if (engine === 'topology') {
    const res = planTopologySegment(
      template.fromStation,
      template.toStation,
      stations,
      blockedEdgeSet,
      narrowPenalty
    );
    return {
      ...template,
      waypoints: res.waypoints,
      topoNodes: res.topoNodes,
      rawAstarPath: undefined,
    };
  }
  const res = planAStarSegment(
    stations[template.fromStation],
    stations[template.toStation],
    obstacles,
    gridCache
  );
  return {
    ...template,
    waypoints: res.waypoints,
    topoNodes: undefined,
    rawAstarPath: res.rawAstarPath,
  };
}

export function buildSegmentsFromTemplates(
  templates: Omit<RouteSegmentConfig, 'waypoints'>[],
  qrBoardYGrid: number,
  engine: PlannerEngine,
  blockedEdges: TopoEdgeId[],
  obstacles: DynamicObstacle[],
  narrowPenalty: number,
  stationOffsets?: StationOffsetsMap,
  materialYGrid: number = 24
): RouteSegmentConfig[] {
  const stations = getStationPositions(qrBoardYGrid, stationOffsets, materialYGrid);
  const blockedSet = new Set(blockedEdges);
  const grid = engine === 'astar' ? buildDilatedOccupancyGrid(obstacles) : undefined;
  return templates.map((tpl, idx) =>
    computeSegmentWaypoints(
      { ...tpl, index: idx, id: `seg-${idx}` },
      engine,
      stations,
      blockedSet,
      obstacles,
      narrowPenalty,
      grid
    )
  );
}

export function buildGroupFromTemplate(
  template: RouteGroupTemplateId,
  opts?: {
    id?: string;
    name?: string;
    maxVelMps?: number;
    cornerRadiusM?: number;
    stationOffsets?: StationOffsetsMap;
    blockedEdges?: TopoEdgeId[];
  }
): RouteGroup {
  const startParking: ParkingId = template === 'full8_p2' ? 'parking2' : 'parking1';
  const baseTpls = createDefaultSegmentsTemplate(startParking).map((t) => ({
    ...t,
    maxVelMps: opts?.maxVelMps ?? t.maxVelMps,
    cornerRadiusM: opts?.cornerRadiusM ?? t.cornerRadiusM,
  }));

  let pickedTpls = baseTpls;
  let defaultName = 'P1 STD (8段)';
  if (template === 'full8_p2') {
    defaultName = 'P2 STD (8段)';
  } else if (template === 'batch1_4') {
    pickedTpls = baseTpls.slice(0, 4);
    defaultName = '第一批单测 (4段)';
  } else if (template === 'single1') {
    pickedTpls = baseTpls.slice(0, 1);
    defaultName = '自由单段测试';
  }

  const blockedEdges = opts?.blockedEdges ? [...opts.blockedEdges] : [];
  const obstacles: DynamicObstacle[] = blockedEdges.map((eid, i) => ({
    id: `obs-builtin-${eid}-${i}`,
    x: TOPO_EDGE_MAP[eid].center.x,
    y: TOPO_EDGE_MAP[eid].center.y,
    diameterM: DEFAULT_OBSTACLE_DIAMETER_M,
    edgeId: eid,
  }));
  const stationOffsets = sanitizeStationOffsets(opts?.stationOffsets);
  const segments = buildSegmentsFromTemplates(
    pickedTpls,
    24,
    'topology',
    blockedEdges,
    obstacles,
    1.22,
    stationOffsets
  );

  return {
    id: opts?.id ?? `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: opts?.name ?? defaultName,
    plannerEngine: 'topology',
    narrowCorridorPenalty: 1.22,
    startParking,
    qrBoardYGrid: 24,
    materialYGrid: 24,
    ...(Object.keys(stationOffsets).length > 0 ? { stationOffsets } : {}),
    blockedEdges,
    obstacles,
    segments,
  };
}

/** 开箱内置 4 套即用路线组（与固件多路线合集 100% 对齐：P1 STD / P2 STD / P1 MAX / P1 DG-HI 绕障） */
export function createBuiltinRouteGroups(): RouteGroup[] {
  return [
    buildGroupFromTemplate('full8_p1', {
      id: 'grp-p1-sweet',
      name: 'P1 STD (8段)',
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
    }),
    buildGroupFromTemplate('full8_p2', {
      id: 'grp-p2-sweet',
      name: 'P2 STD (8段)',
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
    }),
    buildGroupFromTemplate('full8_p1', {
      id: 'grp-p1-race',
      name: 'P1 MAX (8段)',
      maxVelMps: 1.50,
      cornerRadiusM: 0.22,
    }),
    buildGroupFromTemplate('full8_p1', {
      id: 'grp-p1-dg-hi',
      name: 'P1 STD · 绕障(DG-HI)',
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      blockedEdges: ['D-G', 'H-I'],
    }),
  ];
}

function applyActionAndDwell(
  tpl: Omit<RouteSegmentConfig, 'waypoints'>,
  actionMode: RouteActionMode,
  scanDwellMs: number,
  workDwellMs: number,
  overrideParkingYawDeg?: number
): Omit<RouteSegmentConfig, 'waypoints'> {
  let action: PresetAction = tpl.action;
  if (actionMode === 'chassis_only') {
    action = 'PRESET_ACT_NONE';
  } else if (actionMode === 'scan_only') {
    action =
      tpl.action === 'PRESET_ACT_SCAN_QR' || tpl.action === 'PRESET_ACT_RETURN_PARK'
        ? tpl.action
        : 'PRESET_ACT_NONE';
  }

  let dwellMs = tpl.dwellMs;
  if (tpl.toStation === 'qrcode') {
    dwellMs = Math.max(0, Math.round(scanDwellMs));
  } else if (tpl.toStation === 'parking1' || tpl.toStation === 'parking2') {
    dwellMs = 0;
  } else {
    dwellMs = Math.max(0, Math.round(workDwellMs));
  }

  let goalYawDeg = tpl.goalYawDeg;
  if (
    overrideParkingYawDeg !== undefined &&
    (tpl.toStation === 'qrcode' || tpl.toStation === 'parking1' || tpl.toStation === 'parking2')
  ) {
    goalYawDeg = overrideParkingYawDeg;
  }

  return { ...tpl, action, dwellMs, goalYawDeg };
}

/**
 * 纯函数：根据自定义建组规格构建完整的 RouteGroup（供新建弹窗实时试算与正式创建共用）
 */
export function buildCustomRouteGroup(
  spec: CreateRouteGroupSpec,
  currentActiveGroup?: RouteGroup
): RouteGroup {
  const startParking = spec.startParking;
  const qrBoardYGrid = Math.max(22, Math.min(26, Math.round(spec.qrBoardYGrid)));
  const materialYGrid = Math.max(22, Math.min(26, Math.round(spec.materialYGrid)));

  let stationOffsets: StationOffsetsMap = {};
  if (spec.offsetPreset === 'inherit' && currentActiveGroup?.stationOffsets) {
    stationOffsets = sanitizeStationOffsets(currentActiveGroup.stationOffsets);
  } else if (spec.offsetPreset === 'national') {
    stationOffsets = sanitizeStationOffsets({
      roughProcess: { dxMm: 0, dyMm: 15 },
      tempStorage: { dxMm: -35, dyMm: 0 },
    });
  }

  let blockedEdges: TopoEdgeId[] = [];
  let obstacles: DynamicObstacle[] = [];
  if (spec.obstaclePreset === 'center_e') {
    blockedEdges = [...CENTRAL_E_EDGES];
    obstacles = [
      {
        id: 'obs-custom-center-E',
        x: 1.2,
        y: 1.2,
        diameterM: DEFAULT_OBSTACLE_DIAMETER_M,
      },
    ];
  } else if (spec.obstaclePreset === 'dg_hi') {
    blockedEdges = ['D-G', 'H-I'];
    obstacles = blockedEdges.map((eid, i) => ({
      id: `obs-custom-${eid}-${i}`,
      x: TOPO_EDGE_MAP[eid].center.x,
      y: TOPO_EDGE_MAP[eid].center.y,
      diameterM: DEFAULT_OBSTACLE_DIAMETER_M,
      edgeId: eid,
    }));
  } else if (spec.obstaclePreset === 'random2') {
    const pool = [...TOPO_EDGES].sort(() => Math.random() - 0.5);
    const picked: TopoEdgeId[] = [];
    for (const edge of pool) {
      if (picked.length >= 2) break;
      const cand = new Set([...picked, edge.id]);
      if (isTopologyFullyConnected(startParking, cand)) {
        picked.push(edge.id);
      }
    }
    blockedEdges = picked;
    obstacles = picked.map((eid, i) => ({
      id: `obs-custom-rand-${eid}-${i}`,
      x: TOPO_EDGE_MAP[eid].center.x,
      y: TOPO_EDGE_MAP[eid].center.y,
      diameterM: DEFAULT_OBSTACLE_DIAMETER_M,
      edgeId: eid,
    }));
  } else if (spec.obstaclePreset === 'custom_edges') {
    blockedEdges = [...spec.customBlockedEdges];
    obstacles = blockedEdges.map((eid, i) => ({
      id: `obs-custom-edge-${eid}-${i}`,
      x: TOPO_EDGE_MAP[eid].center.x,
      y: TOPO_EDGE_MAP[eid].center.y,
      diameterM: DEFAULT_OBSTACLE_DIAMETER_M,
      edgeId: eid,
    }));
  }

  let templates: Omit<RouteSegmentConfig, 'waypoints'>[];
  if (spec.structure === 'clone_active' && currentActiveGroup) {
    templates = currentActiveGroup.segments.map((s, idx) => {
      const fromStation: StationId =
        idx === 0 && (s.fromStation === 'parking1' || s.fromStation === 'parking2')
          ? startParking
          : s.fromStation;
      const toStation: StationId =
        idx === currentActiveGroup.segments.length - 1 &&
        (s.toStation === 'parking1' || s.toStation === 'parking2')
          ? startParking
          : s.toStation;
      const { waypoints: _w, rawAstarPath: _r, topoNodes: _tn, ...rest } = s;
      return applyActionAndDwell(
        {
          ...rest,
          index: idx,
          id: `seg-${idx}`,
          fromStation,
          toStation,
          maxVelMps: spec.maxVelMps,
          cornerRadiusM: spec.cornerRadiusM,
          isManualLocked: false,
        },
        spec.actionMode,
        spec.scanDwellMs,
        spec.workDwellMs,
        spec.overrideParkingYawDeg
      );
    });
  } else if (spec.structure === 'custom_sequence') {
    const stops: StationId[] =
      spec.customStops.length > 0 ? spec.customStops.slice(0, 16) : ['qrcode'];
    let curFrom: StationId = startParking;
    let matVisits = 0;
    let rpVisits = 0;
    let tsVisits = 0;
    templates = stops.map((rawTo, idx) => {
      const toStation: StationId =
        rawTo === 'parking1' || rawTo === 'parking2' ? startParking : rawTo;
      let action: PresetAction = defaultActionForStation(toStation);
      if (toStation === 'material') {
        matVisits++;
        action = matVisits >= 2 ? 'PRESET_ACT_GRAB_BATCH2' : 'PRESET_ACT_GRAB_BATCH1';
      } else if (toStation === 'roughProcess') {
        rpVisits++;
        action = rpVisits >= 2 ? 'PRESET_ACT_PLACE_ROUGH_BATCH2' : 'PRESET_ACT_PLACE_ROUGH_BATCH1';
      } else if (toStation === 'tempStorage') {
        tsVisits++;
        action = tsVisits >= 2 ? 'PRESET_ACT_PLACE_TEMP_BATCH2' : 'PRESET_ACT_PLACE_TEMP_BATCH1';
      }
      const baseTpl: Omit<RouteSegmentConfig, 'waypoints'> = {
        id: `seg-${idx}`,
        index: idx,
        name: `${STATION_META[curFrom].name} → ${STATION_META[toStation].name}`,
        fromStation: curFrom,
        toStation,
        color: SEGMENT_COLORS[idx % SEGMENT_COLORS.length],
        cornerRadiusM: spec.cornerRadiusM,
        maxVelMps: spec.maxVelMps,
        goalYawDeg: defaultYawForStation(toStation, startParking),
        dwellMs: toStation === 'qrcode' ? 800 : toStation === startParking ? 0 : 2500,
        action,
        isManualLocked: false,
      };
      curFrom = toStation;
      return applyActionAndDwell(
        baseTpl,
        spec.actionMode,
        spec.scanDwellMs,
        spec.workDwellMs,
        spec.overrideParkingYawDeg
      );
    });
  } else {
    const fullTpls = createDefaultSegmentsTemplate(startParking);
    const sliced =
      spec.structure === 'batch1_4'
        ? fullTpls.slice(0, 4)
        : spec.structure === 'single1'
          ? fullTpls.slice(0, 1)
          : fullTpls;
    templates = sliced.map((t, idx) =>
      applyActionAndDwell(
        {
          ...t,
          index: idx,
          id: `seg-${idx}`,
          maxVelMps: spec.maxVelMps,
          cornerRadiusM: spec.cornerRadiusM,
        },
        spec.actionMode,
        spec.scanDwellMs,
        spec.workDwellMs,
        spec.overrideParkingYawDeg
      )
    );
  }

  const segments = buildSegmentsFromTemplates(
    templates,
    qrBoardYGrid,
    spec.plannerEngine,
    blockedEdges,
    obstacles,
    spec.narrowCorridorPenalty,
    stationOffsets,
    materialYGrid
  );

  return {
    id: `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: spec.name.trim() || `${startParking === 'parking2' ? 'P2' : 'P1'} 自定义路线`,
    plannerEngine: spec.plannerEngine,
    narrowCorridorPenalty: spec.narrowCorridorPenalty,
    startParking,
    qrBoardYGrid,
    materialYGrid,
    ...(Object.keys(stationOffsets).length > 0 ? { stationOffsets } : {}),
    blockedEdges,
    obstacles,
    segments,
  };
}

export function replanGroupSegments(
  g: RouteGroup,
  opts?: {
    forceUnlock?: boolean;
    onlySegmentIndex?: number;
    parkingChanged?: boolean;
    startPoseChanged?: boolean;
  }
): RouteGroup {
  const nextStations = getStationPositions(g.qrBoardYGrid, g.stationOffsets, g.materialYGrid ?? 24);
  const nextEdgeSet = new Set(g.blockedEdges);
  const grid = g.plannerEngine === 'astar' ? buildDilatedOccupancyGrid(g.obstacles) : undefined;
  const initYaw = getStartYawDeg(g.startParking);
  const effectiveStart = getEffectiveStartPose(g.startParking, g.startPoseOffset);

  const nextSegments = g.segments.map((seg, idx) => {
    if (opts?.onlySegmentIndex !== undefined && opts.onlySegmentIndex !== idx) {
      return seg;
    }
    const isStartSeg = idx === 0 && (seg.fromStation === 'parking1' || seg.fromStation === 'parking2');
    const isReturnSeg =
      (idx === g.segments.length - 1 || seg.action === 'PRESET_ACT_RETURN_PARK') &&
      (seg.toStation === 'parking1' || seg.toStation === 'parking2');

    const returnYaw = effectiveStart.syncReturnPark ? effectiveStart.yawDeg : initYaw;
    const nextGoalYawDeg =
      opts?.parkingChanged && isStartSeg
        ? initYaw
        : (opts?.parkingChanged || opts?.startPoseChanged) && isReturnSeg
          ? returnYaw
          : seg.goalYawDeg;

    const updatedMeta: RouteSegmentConfig = {
      ...seg,
      index: idx,
      fromStation: opts?.parkingChanged && isStartSeg ? g.startParking : seg.fromStation,
      toStation: opts?.parkingChanged && isReturnSeg ? g.startParking : seg.toStation,
      goalYawDeg: nextGoalYawDeg,
    };

    const segStations: Record<StationId, WorldPoint> = { ...nextStations };
    if (isStartSeg) {
      segStations[updatedMeta.fromStation] = { x: effectiveStart.x, y: effectiveStart.y };
    }
    if (isReturnSeg && effectiveStart.syncReturnPark) {
      segStations[updatedMeta.toStation] = { x: effectiveStart.x, y: effectiveStart.y };
    }

    if (updatedMeta.isManualLocked && !opts?.forceUnlock && opts?.onlySegmentIndex === undefined) {
      const wps = [...updatedMeta.waypoints];
      if (wps.length >= 2) {
        wps[0] = { ...segStations[updatedMeta.fromStation] };
        wps[wps.length - 1] = { ...segStations[updatedMeta.toStation] };
      }
      return { ...updatedMeta, waypoints: wps };
    }

    return {
      ...computeSegmentWaypoints(
        { ...updatedMeta, isManualLocked: false },
        g.plannerEngine,
        segStations,
        nextEdgeSet,
        g.obstacles,
        g.narrowCorridorPenalty,
        grid
      ),
      isManualLocked: false,
    };
  });

  return { ...g, segments: nextSegments };
}

function isOuterCornerSegment(seg: RouteSegmentConfig): boolean {
  if (seg.topoNodes && (seg.topoNodes.includes('A') || seg.topoNodes.includes('C'))) {
    return true;
  }
  return (
    (seg.fromStation === 'roughProcess' && seg.toStation === 'tempStorage') ||
    (seg.fromStation === 'tempStorage' &&
      (seg.toStation === 'material' || seg.toStation === 'parking1' || seg.toStation === 'parking2'))
  );
}

/**
 * 检测路线组是否仍包含旧版缓存（Run 19 封板前）：
 * - 任意段航点仍命中旧 A(0.320, 2.080) / 旧 C(2.080, 2.080)
 * - 或未手动锁定的 A/C 外环段圆角仍停留在旧默认 0.16m（应为 0.20m）
 * - 或窄道惩罚系数仍停留在旧默认 <= 1.16（Run 19 封板基准为 1.22）
 * - 或在无工位偏移情况下，D/E/F/B 仍停留旧坐标 (y≈1.200 或 B.y≈2.050/2.075) 或旧 STD 速度 (0.88m/s)
 */
export function hasLegacyOuterCornerCache(g: RouteGroup): boolean {
  if (g.narrowCorridorPenalty <= 1.165) {
    return true;
  }
  const hasCustomOffset = Boolean(g.stationOffsets && Object.keys(g.stationOffsets).length > 0);
  for (const seg of g.segments) {
    for (const wp of seg.waypoints) {
      const nearOldA = Math.hypot(wp.x - 0.32, wp.y - 2.08) < 0.012;
      const nearOldC = Math.hypot(wp.x - 2.08, wp.y - 2.08) < 0.012;
      if (nearOldA || nearOldC) return true;
      if (!hasCustomOffset) {
        const nearOldD = Math.hypot(wp.x - 0.35, wp.y - 1.185) < 0.008 || Math.hypot(wp.x - 0.35, wp.y - 1.20) < 0.008;
        const nearOldB = Math.hypot(wp.x - 1.235, wp.y - 2.05) < 0.012 || Math.hypot(wp.x - 1.20, wp.y - 2.075) < 0.012;
        if (nearOldD || nearOldB) return true;
      }
    }
    if (!seg.isManualLocked && isOuterCornerSegment(seg) && seg.cornerRadiusM <= 0.165) {
      return true;
    }
    if (Math.abs(seg.maxVelMps - 0.88) < 0.005) {
      return true;
    }
  }
  return false;
}

export function migrateGroupToLatestBaseline(g: RouteGroup): RouteGroup {
  const initYaw = getStartYawDeg(g.startParking);
  const nextNarrowPenalty = g.narrowCorridorPenalty <= 1.165 ? 1.22 : g.narrowCorridorPenalty;
  const isBuiltinRace = g.id === 'grp-p1-race';
  const patched: RouteGroup = {
    ...g,
    narrowCorridorPenalty: nextNarrowPenalty,
    segments: g.segments.map((seg, idx) => {
      let next = seg;
      const isP2OldScan =
        g.startParking === 'parking2' &&
        idx === 0 &&
        seg.toStation === 'qrcode' &&
        Math.abs(seg.goalYawDeg) < 1;
      const isP2OldReturn =
        g.startParking === 'parking2' &&
        (seg.toStation === 'parking2' || seg.action === 'PRESET_ACT_RETURN_PARK') &&
        Math.abs(seg.goalYawDeg) < 1;
      if (!seg.isManualLocked && (isP2OldScan || isP2OldReturn)) {
        next = { ...next, goalYawDeg: initYaw };
      }
      // 同步新版 A/C 外环 90° 大弯专用圆角 0.20m（仅对未锁定且仍用旧默认 0.16m 的外环段平滑升级）
      if (!seg.isManualLocked && isOuterCornerSegment(seg) && seg.cornerRadiusM <= 0.165) {
        next = { ...next, cornerRadiusM: FW_CFG.OUTER_CORNER_RADIUS_M };
      }
      // 同步 Run 19 封板直行 1.35m/s 黄金基准（老 STD 0.88m/s 自动升至 1.35m/s；内置旧 MAX 1.05m/s 升至 1.50m/s）
      if (Math.abs(next.maxVelMps - 0.88) < 0.005) {
        next = { ...next, maxVelMps: FW_CFG.DEFAULT_VMAX_MPS };
      } else if (isBuiltinRace && Math.abs(next.maxVelMps - 1.05) < 0.005) {
        next = { ...next, maxVelMps: 1.50 };
      }
      return next;
    }),
  };
  return replanGroupSegments(patched);
}

export function sanitizePersistedGroupsStore(parsed: any): PersistedGroupsStore | null {
  try {
    if (!parsed || !Array.isArray(parsed.groups) || parsed.groups.length === 0) {
      return null;
    }
    const storedVersion = typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 1;
    let validGroups: RouteGroup[] = parsed.groups
      .filter((g: any) => g && typeof g.id === 'string' && Array.isArray(g.segments) && g.segments.length > 0)
      .map((g: any) => ({
        id: g.id,
        name: typeof g.name === 'string' && g.name.trim() ? g.name : '未命名路线组',
        plannerEngine: g.plannerEngine === 'astar' ? 'astar' : 'topology',
        narrowCorridorPenalty: typeof g.narrowCorridorPenalty === 'number' ? g.narrowCorridorPenalty : 1.22,
        startParking: g.startParking === 'parking2' ? 'parking2' : 'parking1',
        qrBoardYGrid: typeof g.qrBoardYGrid === 'number' ? Math.max(22, Math.min(26, Math.round(g.qrBoardYGrid))) : 24,
        materialYGrid: typeof g.materialYGrid === 'number' ? Math.max(22, Math.min(26, Math.round(g.materialYGrid))) : 24,
        stationOffsets: sanitizeStationOffsets(g.stationOffsets),
        ...(sanitizeStartPoseOffset(g.startPoseOffset)
          ? { startPoseOffset: sanitizeStartPoseOffset(g.startPoseOffset) }
          : {}),
        ...(g.missionConfig && typeof g.missionConfig === 'object'
          ? { missionConfig: g.missionConfig }
          : {}),
        blockedEdges: Array.isArray(g.blockedEdges) ? g.blockedEdges : [],
        obstacles: Array.isArray(g.obstacles) ? g.obstacles : [],
        segments: g.segments.map((s: RouteSegmentConfig, idx: number) => ({
          ...s,
          index: idx,
          color: migrateLegacySegmentColor(s.color, idx),
        })),
      }));
    if (validGroups.length === 0) return null;
    if (storedVersion < ROUTE_GROUPS_SCHEMA_VERSION) {
      validGroups = validGroups.map((g) => migrateGroupToLatestBaseline(g));
    }
    const activeGroupId = validGroups.some((g) => g.id === parsed.activeGroupId)
      ? parsed.activeGroupId
      : validGroups[0].id;
    return { schemaVersion: ROUTE_GROUPS_SCHEMA_VERSION, activeGroupId, groups: validGroups };
  } catch {
    return null;
  }
}

export function loadSavedGroupsStore(): PersistedGroupsStore | null {
  try {
    const raw = localStorage.getItem(ROUTE_GROUPS_STORAGE_KEY);
    if (!raw) return null;
    return sanitizePersistedGroupsStore(JSON.parse(raw));
  } catch {
    return null;
  }
}
