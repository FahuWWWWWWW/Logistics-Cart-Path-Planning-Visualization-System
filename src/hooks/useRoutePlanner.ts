import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  BuiltSegmentTrajectory,
  CreateRouteGroupSpec,
  DynamicObstacle,
  ParkingId,
  PlannerEngine,
  PresetAction,
  RouteActionMode,
  RouteGroup,
  RouteGroupTemplateId,
  RouteProjectFile,
  RouteSegmentConfig,
  SegmentCollisionReport,
  StartPoseOffset,
  StationId,
  StationOffsetMm,
  StationOffsetsMap,
  TopoEdgeId,
  TunableStationId,
  WorldPoint,
} from '../types';
import {
  CAR_HALF_M,
  createDefaultSegmentsTemplate,
  DEFAULT_OBSTACLE_DIAMETER_M,
  FW_CFG,
  getEffectiveStartPose,
  getEffectiveTopoNodes,
  getStartYawDeg,
  getStationPositions,
  sanitizeStartPoseOffset,
  sanitizeStationOffsets,
  SEGMENT_COLORS,
  STATION_META,
  TOPO_EDGE_MAP,
  TOPO_EDGES,
} from '../core/constants';
import { dist2d, roundM } from '../core/coords';
import {
  CENTRAL_E_EDGES,
  computeFloydWarshall,
  detectBlockedEdgesFromObstacles,
  isTopologyFullyConnected,
  planTopologySegment,
} from '../core/topology';
import { buildDilatedOccupancyGrid, planAStarSegment } from '../core/astar';
import { buildSegmentTrajectory } from '../core/trajectory';
import { checkSegmentCollision } from '../core/collision';

const STORAGE_KEY = 'gc2027_route_groups_v1';
const STORAGE_SCHEMA_VERSION = 5; // v5: 过境工位中轴拉直 (I→F→E 走 x=2.080) + 拐角优先合并原地转身 + 4 组权威对齐
const MAX_UNDO_STEPS = 25;

function cloneGroup(g: RouteGroup): RouteGroup {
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

function defaultYawForStation(station: StationId, startParking: ParkingId): number {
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

function defaultActionForStation(station: StationId): PresetAction {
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

function computeSegmentWaypoints(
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

function buildSegmentsFromTemplates(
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

function buildGroupFromTemplate(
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
    1.15,
    stationOffsets
  );

  return {
    id: opts?.id ?? `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: opts?.name ?? defaultName,
    plannerEngine: 'topology',
    narrowCorridorPenalty: 1.15,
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
      cornerRadiusM: FW_CFG.DEFAULT_RADIUS_M,
    }),
    buildGroupFromTemplate('full8_p2', {
      id: 'grp-p2-sweet',
      name: 'P2 STD (8段)',
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      cornerRadiusM: FW_CFG.DEFAULT_RADIUS_M,
    }),
    buildGroupFromTemplate('full8_p1', {
      id: 'grp-p1-race',
      name: 'P1 MAX (8段)',
      maxVelMps: 1.05,
      cornerRadiusM: 0.22,
    }),
    buildGroupFromTemplate('full8_p1', {
      id: 'grp-p1-dg-hi',
      name: 'P1 STD · 绕障(DG-HI)',
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      cornerRadiusM: FW_CFG.DEFAULT_RADIUS_M,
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

  // 1. 解析工位偏移来源
  let stationOffsets: StationOffsetsMap = {};
  if (spec.offsetPreset === 'inherit' && currentActiveGroup?.stationOffsets) {
    stationOffsets = sanitizeStationOffsets(currentActiveGroup.stationOffsets);
  } else if (spec.offsetPreset === 'national') {
    stationOffsets = sanitizeStationOffsets({
      roughProcess: { dxMm: 0, dyMm: 15 },
      tempStorage: { dxMm: -35, dyMm: 0 },
    });
  }

  // 2. 解析初始障碍与封锁边
  let blockedEdges: TopoEdgeId[] = [];
  let obstacles: DynamicObstacle[] = [];
  if (spec.obstaclePreset === 'center_e') {
    blockedEdges = [...CENTRAL_E_EDGES];
    obstacles = [
      {
        id: `obs-custom-center-E`,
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

  // 3. 解析段模板序列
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

interface PersistedGroupsStore {
  schemaVersion?: number;
  activeGroupId: string;
  groups: RouteGroup[];
}

/**
 * 向后兼容迁移单个路线组至最新实车基准（不破坏用户自定义绕障、障碍物与手动锁定中间拐点）：
 * - 对 P2 路线将旧版 0° 扫码/返航朝向统一迁移为 180°；
 * - 未手动锁定段按最新 P2 (0.150, 0.150) 与 F=(2.130, 1.200) 基准重算，手动锁定段仅同步首尾站点基准。
 */
function migrateGroupToLatestBaseline(g: RouteGroup): RouteGroup {
  const initYaw = getStartYawDeg(g.startParking);
  const patched: RouteGroup = {
    ...g,
    segments: g.segments.map((seg, idx) => {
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
        return { ...seg, goalYawDeg: initYaw };
      }
      return seg;
    }),
  };
  return replanGroupSegments(patched);
}

function loadSavedGroupsStore(): PersistedGroupsStore | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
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
        narrowCorridorPenalty: typeof g.narrowCorridorPenalty === 'number' ? g.narrowCorridorPenalty : 1.15,
        startParking: g.startParking === 'parking2' ? 'parking2' : 'parking1',
        qrBoardYGrid: typeof g.qrBoardYGrid === 'number' ? Math.max(22, Math.min(26, Math.round(g.qrBoardYGrid))) : 24,
        materialYGrid: typeof g.materialYGrid === 'number' ? Math.max(22, Math.min(26, Math.round(g.materialYGrid))) : 24,
        stationOffsets: sanitizeStationOffsets(g.stationOffsets),
        ...(sanitizeStartPoseOffset(g.startPoseOffset)
          ? { startPoseOffset: sanitizeStartPoseOffset(g.startPoseOffset) }
          : {}),
        blockedEdges: Array.isArray(g.blockedEdges) ? g.blockedEdges : [],
        obstacles: Array.isArray(g.obstacles) ? g.obstacles : [],
        segments: g.segments.map((s: RouteSegmentConfig, idx: number) => ({ ...s, index: idx })),
      }));
    if (validGroups.length === 0) return null;
    if (storedVersion < STORAGE_SCHEMA_VERSION) {
      validGroups = validGroups.map((g) => migrateGroupToLatestBaseline(g));
    }
    const activeGroupId = validGroups.some((g) => g.id === parsed.activeGroupId)
      ? parsed.activeGroupId
      : validGroups[0].id;
    return { schemaVersion: STORAGE_SCHEMA_VERSION, activeGroupId, groups: validGroups };
  } catch {
    return null;
  }
}

function replanGroupSegments(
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

export function useRoutePlanner() {
  const initialStore = useMemo<PersistedGroupsStore>(() => {
    const saved = loadSavedGroupsStore();
    if (saved) return saved;
    const builtins = createBuiltinRouteGroups();
    return { activeGroupId: builtins[0].id, groups: builtins };
  }, []);

  const [groups, setGroups] = useState<RouteGroup[]>(initialStore.groups);
  const [activeGroupId, setActiveGroupId] = useState<string>(initialStore.activeGroupId);
  const [selectedSegmentIndex, setSelectedSegmentIndex] = useState<number>(0);

  // 每个路线组独立的 25 步撤销快照栈（防止误删线/误封走廊）
  const [undoStacks, setUndoStacks] = useState<Record<string, RouteGroup[]>>({});
  const lastDragUndoRef = useRef<{ key: string; ts: number }>({ key: '', ts: 0 });

  const activeGroupIndex = useMemo<number>(() => {
    const idx = groups.findIndex((g) => g.id === activeGroupId);
    return idx >= 0 ? idx : 0;
  }, [groups, activeGroupId]);

  const activeGroup = groups[activeGroupIndex] ?? groups[0];

  const activeUndoStack = undoStacks[activeGroup.id] ?? [];
  const canUndo = activeUndoStack.length > 0;

  // 保持 selectedSegmentIndex 始终在合法范围内
  useEffect(() => {
    if (selectedSegmentIndex >= activeGroup.segments.length) {
      setSelectedSegmentIndex(Math.max(0, activeGroup.segments.length - 1));
    }
  }, [activeGroup.segments.length, selectedSegmentIndex]);

  // 自动持久化多路线组到 localStorage（写入 schemaVersion 避免重复迁移）
  useEffect(() => {
    try {
      const payload: PersistedGroupsStore = {
        schemaVersion: STORAGE_SCHEMA_VERSION,
        activeGroupId: activeGroup.id,
        groups: groups.map((g) => ({
          ...g,
          segments: g.segments.map(({ rawAstarPath: _drop, ...rest }) => rest),
        })),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [groups, activeGroup.id]);

  /** 更新当前活跃路线组，并在需要时自动压入撤销栈 */
  const mutateActiveGroup = useCallback(
    (
      updater: (cur: RouteGroup) => RouteGroup,
      opts?: { recordUndo?: boolean; coalesceDragKey?: string }
    ) => {
      const targetId = activeGroup.id;
      const shouldRecord = opts?.recordUndo !== false;

      setGroups((prevGroups) => {
        const cur = prevGroups.find((g) => g.id === targetId) ?? prevGroups[0];
        const next = updater(cur);
        if (next === cur) return prevGroups;

        if (shouldRecord) {
          const now = Date.now();
          const dragKey = opts?.coalesceDragKey ?? '';
          const isCoalesced =
            dragKey !== '' &&
            lastDragUndoRef.current.key === dragKey &&
            now - lastDragUndoRef.current.ts < 650;
          if (dragKey) {
            lastDragUndoRef.current = { key: dragKey, ts: now };
          } else {
            lastDragUndoRef.current = { key: '', ts: 0 };
          }
          if (!isCoalesced) {
            const snap = cloneGroup(cur);
            setUndoStacks((prevStacks) => {
              const stack = prevStacks[cur.id] ?? [];
              return {
                ...prevStacks,
                [cur.id]: [...stack.slice(-(MAX_UNDO_STEPS - 1)), snap],
              };
            });
          }
        }

        return prevGroups.map((g) => (g.id === cur.id ? next : g));
      });
    },
    [activeGroup.id]
  );

  /** 撤销上一步路线/障碍编辑操作 (Ctrl+Z) */
  const undo = useCallback((): boolean => {
    const stack = undoStacks[activeGroup.id] ?? [];
    if (stack.length === 0) return false;
    const prevSnap = stack[stack.length - 1];
    setUndoStacks((prevStacks) => ({
      ...prevStacks,
      [activeGroup.id]: (prevStacks[activeGroup.id] ?? []).slice(0, -1),
    }));
    setGroups((prevGroups) =>
      prevGroups.map((g) => (g.id === activeGroup.id ? prevSnap : g))
    );
    lastDragUndoRef.current = { key: '', ts: 0 };
    return true;
  }, [activeGroup.id, undoStacks]);

  // 派生出当前活跃组的全部计算结果
  const plannerEngine = activeGroup.plannerEngine;
  const narrowCorridorPenalty = activeGroup.narrowCorridorPenalty;
  const startParking = activeGroup.startParking;
  const qrBoardYGrid = activeGroup.qrBoardYGrid;
  const materialYGrid = activeGroup.materialYGrid ?? 24;
  const stationOffsets = useMemo(
    () => sanitizeStationOffsets(activeGroup.stationOffsets),
    [activeGroup.stationOffsets]
  );
  const startPoseOffset = useMemo(
    () => sanitizeStartPoseOffset(activeGroup.startPoseOffset),
    [activeGroup.startPoseOffset]
  );
  const effectiveStartPose = useMemo(
    () => getEffectiveStartPose(startParking, startPoseOffset),
    [startParking, startPoseOffset]
  );
  const blockedEdges = activeGroup.blockedEdges;
  const obstacles = activeGroup.obstacles;
  const segments = activeGroup.segments;

  const stations = useMemo(
    () => getStationPositions(qrBoardYGrid, stationOffsets, materialYGrid),
    [qrBoardYGrid, stationOffsets, materialYGrid]
  );
  const effectiveTopoNodes = useMemo(() => getEffectiveTopoNodes(stations), [stations]);
  const blockedEdgeSet = useMemo(() => new Set(blockedEdges), [blockedEdges]);
  const occupancyGrid = useMemo(() => buildDilatedOccupancyGrid(obstacles), [obstacles]);

  const floydResult = useMemo(
    () => computeFloydWarshall(blockedEdgeSet, narrowCorridorPenalty, effectiveTopoNodes),
    [blockedEdgeSet, narrowCorridorPenalty, effectiveTopoNodes]
  );

  // 串行构建当前路线组所有段的真实物理轨迹（首段起点航向严格对齐发车偏置）
  const trajectories = useMemo<BuiltSegmentTrajectory[]>(() => {
    let curYawDeg = effectiveStartPose.yawDeg;
    return segments.map((seg) => {
      const traj = buildSegmentTrajectory(seg, curYawDeg, obstacles);
      curYawDeg = seg.goalYawDeg;
      return traj;
    });
  }, [segments, effectiveStartPose.yawDeg, obstacles]);

  // 300×300mm 旋转车体包络逐段碰撞扫描
  const collisionReports = useMemo<SegmentCollisionReport[]>(() => {
    return trajectories.map((traj) => checkSegmentCollision(traj, obstacles));
  }, [trajectories, obstacles]);

  const summary = useMemo(() => {
    let totalLengthM = 0;
    let totalTravelTimeS = 0;
    let totalDwellTimeS = 0;
    let minClearanceMm = Infinity;
    let unsafeSegmentCount = 0;
    let allValid = true;

    trajectories.forEach((tr, i) => {
      totalLengthM += tr.totalLengthM;
      totalTravelTimeS += tr.travelTimeS;
      totalDwellTimeS += (segments[i]?.dwellMs ?? 0) / 1000;
      if (!tr.valid) allValid = false;
    });

    collisionReports.forEach((rep) => {
      if (rep.minClearanceMm < minClearanceMm) minClearanceMm = rep.minClearanceMm;
      if (!rep.isSafe) unsafeSegmentCount++;
    });

    return {
      totalLengthM,
      totalTravelTimeS,
      totalDwellTimeS,
      totalTimeS: totalTravelTimeS + totalDwellTimeS,
      minClearanceMm: Number.isFinite(minClearanceMm) ? minClearanceMm : 0,
      unsafeSegmentCount,
      allValid,
    };
  }, [trajectories, collisionReports, segments]);

  // ==================== 路线组管理动作 ====================

  const selectGroup = useCallback((groupId: string) => {
    setActiveGroupId(groupId);
    setSelectedSegmentIndex(0);
  }, []);

  const createGroup = useCallback((template: RouteGroupTemplateId, customName?: string): RouteGroup => {
    const created = buildGroupFromTemplate(template, {
      name: customName?.trim() || undefined,
    });
    setGroups((prev) => [...prev, created]);
    setActiveGroupId(created.id);
    setSelectedSegmentIndex(0);
    return created;
  }, []);

  const createCustomGroup = useCallback(
    (spec: CreateRouteGroupSpec): RouteGroup => {
      const created = buildCustomRouteGroup(spec, activeGroup);
      setGroups((prev) => [...prev, created]);
      setActiveGroupId(created.id);
      setSelectedSegmentIndex(0);
      return created;
    },
    [activeGroup]
  );

  const duplicateActiveGroup = useCallback((): RouteGroup => {
    const copy: RouteGroup = {
      ...cloneGroup(activeGroup),
      id: `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${activeGroup.name} 副本`,
    };
    setGroups((prev) => [...prev, copy]);
    setActiveGroupId(copy.id);
    setSelectedSegmentIndex(0);
    return copy;
  }, [activeGroup]);

  const renameGroup = useCallback((groupId: string, nextName: string) => {
    const trimmed = nextName.trim();
    if (!trimmed) return;
    setGroups((prev) => prev.map((g) => (g.id === groupId ? { ...g, name: trimmed } : g)));
  }, []);

  const deleteGroup = useCallback(
    (groupId: string): boolean => {
      if (groups.length <= 1) return false;
      const nextList = groups.filter((g) => g.id !== groupId);
      setGroups(nextList);
      setUndoStacks((prev) => {
        const next = { ...prev };
        delete next[groupId];
        return next;
      });
      if (activeGroupId === groupId) {
        setActiveGroupId(nextList[0].id);
        setSelectedSegmentIndex(0);
      }
      return true;
    },
    [groups, activeGroupId]
  );

  // ==================== 当前路线组参数与路段编辑 ====================

  const setPlannerEngine = useCallback(
    (engine: PlannerEngine) => {
      mutateActiveGroup((cur) => replanGroupSegments({ ...cur, plannerEngine: engine }));
    },
    [mutateActiveGroup]
  );

  const setNarrowCorridorPenalty = useCallback(
    (penalty: number) => {
      mutateActiveGroup((cur) => {
        const updated = { ...cur, narrowCorridorPenalty: penalty };
        return cur.plannerEngine === 'topology' ? replanGroupSegments(updated) : updated;
      });
    },
    [mutateActiveGroup]
  );

  const setStartParking = useCallback(
    (parking: ParkingId) => {
      mutateActiveGroup((cur) =>
        replanGroupSegments(
          { ...cur, startParking: parking },
          { forceUnlock: true, parkingChanged: true }
        )
      );
    },
    [mutateActiveGroup]
  );

  const setQrBoardYGrid = useCallback(
    (y: number) => {
      const clamped = Math.max(22, Math.min(26, Math.round(y)));
      mutateActiveGroup((cur) => replanGroupSegments({ ...cur, qrBoardYGrid: clamped }));
    },
    [mutateActiveGroup]
  );

  const setMaterialYGrid = useCallback(
    (y: number) => {
      const clamped = Math.max(22, Math.min(26, Math.round(y)));
      mutateActiveGroup((cur) => replanGroupSegments({ ...cur, materialYGrid: clamped }));
    },
    [mutateActiveGroup]
  );

  const setStationOffset = useCallback(
    (station: TunableStationId, patch: Partial<StationOffsetMm>) => {
      mutateActiveGroup((cur) => {
        const curOff = cur.stationOffsets?.[station] ?? { dxMm: 0, dyMm: 0 };
        const nextOffsets = sanitizeStationOffsets({
          ...(cur.stationOffsets ?? {}),
          [station]: {
            dxMm: patch.dxMm !== undefined ? patch.dxMm : curOff.dxMm,
            dyMm: patch.dyMm !== undefined ? patch.dyMm : curOff.dyMm,
          },
        });
        return replanGroupSegments({ ...cur, stationOffsets: nextOffsets });
      });
    },
    [mutateActiveGroup]
  );

  const applyTrainingFieldPreset = useCallback(() => {
    mutateActiveGroup((cur) => replanGroupSegments({ ...cur, stationOffsets: {} }));
  }, [mutateActiveGroup]);

  const applyNationalStandardPreset = useCallback(() => {
    mutateActiveGroup((cur) =>
      replanGroupSegments({
        ...cur,
        qrBoardYGrid: 24,
        materialYGrid: 24,
        stationOffsets: {
          roughProcess: { dxMm: 0, dyMm: 15 },
          tempStorage: { dxMm: -35, dyMm: 0 },
        },
      })
    );
  }, [mutateActiveGroup]);

  /** 更新当前路线组的发车相对位姿偏置（支持拖拽合并撤销栈） */
  const setStartPoseOffset = useCallback(
    (patch: Partial<StartPoseOffset>, opts?: { coalesceDragKey?: string }) => {
      mutateActiveGroup(
        (cur) => {
          const prev = sanitizeStartPoseOffset(cur.startPoseOffset) ?? {
            dxMm: 0,
            dyMm: 0,
            dYawDeg: 0,
            syncReturnPark: false,
          };
          const merged: StartPoseOffset = {
            dxMm: patch.dxMm !== undefined ? patch.dxMm : prev.dxMm,
            dyMm: patch.dyMm !== undefined ? patch.dyMm : prev.dyMm,
            dYawDeg: patch.dYawDeg !== undefined ? patch.dYawDeg : prev.dYawDeg,
            syncReturnPark:
              patch.syncReturnPark !== undefined ? patch.syncReturnPark : Boolean(prev.syncReturnPark),
          };
          const clean = sanitizeStartPoseOffset(merged);
          const nextGroup: RouteGroup = { ...cur };
          if (clean) {
            nextGroup.startPoseOffset = clean;
          } else {
            delete nextGroup.startPoseOffset;
          }
          return replanGroupSegments(nextGroup, { startPoseChanged: true });
        },
        opts?.coalesceDragKey ? { coalesceDragKey: opts.coalesceDragKey } : undefined
      );
    },
    [mutateActiveGroup]
  );

  const resetStartPoseOffset = useCallback(() => {
    mutateActiveGroup((cur) => {
      if (!cur.startPoseOffset) return cur;
      const nextGroup: RouteGroup = { ...cur };
      delete nextGroup.startPoseOffset;
      return replanGroupSegments(nextGroup, { startPoseChanged: true });
    });
  }, [mutateActiveGroup]);

  const toggleTopoEdge = useCallback(
    (edgeId: TopoEdgeId): { ok: boolean; reason?: string } => {
      const isBlocked = blockedEdges.includes(edgeId);
      let nextEdges: TopoEdgeId[];
      let nextObs: DynamicObstacle[];

      if (isBlocked) {
        nextEdges = blockedEdges.filter((e) => e !== edgeId);
        nextObs = obstacles.filter((o) => o.edgeId !== edgeId);
      } else {
        nextEdges = [...blockedEdges, edgeId];
        if (!isTopologyFullyConnected(startParking, new Set(nextEdges))) {
          return { ok: false, reason: `封锁走廊 ${edgeId} 后赛场将失去连通性，已阻止该操作` };
        }
        const edgeDef = TOPO_EDGE_MAP[edgeId];
        nextObs = [
          ...obstacles.filter((o) => o.edgeId !== edgeId),
          {
            id: `obs-edge-${edgeId}-${Date.now()}`,
            x: edgeDef.center.x,
            y: edgeDef.center.y,
            diameterM: DEFAULT_OBSTACLE_DIAMETER_M,
            edgeId,
          },
        ];
      }

      mutateActiveGroup((cur) =>
        replanGroupSegments({ ...cur, blockedEdges: nextEdges, obstacles: nextObs })
      );
      return { ok: true };
    },
    [blockedEdges, obstacles, startParking, mutateActiveGroup]
  );

  const addObstacle = useCallback(
    (pt: WorldPoint): { added: boolean; blockedCount: number; connected: boolean; reason?: string } => {
      const snapped: WorldPoint = { x: roundM(pt.x, 2), y: roundM(pt.y, 2) };
      if (obstacles.some((o) => dist2d(o.x, o.y, snapped.x, snapped.y) < 0.05)) {
        return { added: false, blockedCount: blockedEdges.length, connected: true };
      }
      // 防呆：禁止把动态障碍放到启停区或 4 大必达工位的 300×300mm 车体停靠包络内，避免起止点必然碰擦死锁
      const rObs = DEFAULT_OBSTACLE_DIAMETER_M / 2;
      const keepoutHalf = CAR_HALF_M + rObs;
      const protectedStations: StationId[] = [startParking, 'qrcode', 'material', 'roughProcess', 'tempStorage'];
      for (const sid of protectedStations) {
        const sp = stations[sid];
        if (Math.abs(snapped.x - sp.x) < keepoutHalf && Math.abs(snapped.y - sp.y) < keepoutHalf) {
          return {
            added: false,
            blockedCount: blockedEdges.length,
            connected: true,
            reason: `禁止在「${STATION_META[sid].name}」车体停靠范围内放置动态障碍（会导致起止点碰擦）`,
          };
        }
      }
      const hitEdge = TOPO_EDGES.find(
        (e) =>
          snapped.x >= e.rect.xMin &&
          snapped.x <= e.rect.xMax &&
          snapped.y >= e.rect.yMin &&
          snapped.y <= e.rect.yMax
      );
      const nextObs: DynamicObstacle[] = [
        ...obstacles,
        {
          id: `obs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          x: snapped.x,
          y: snapped.y,
          diameterM: DEFAULT_OBSTACLE_DIAMETER_M,
          edgeId: hitEdge?.id,
        },
      ];
      const effNodes = getEffectiveTopoNodes(stations);
      const nextEdgeSet = detectBlockedEdgesFromObstacles(nextObs, effNodes);
      const nextEdges = Array.from(nextEdgeSet);
      const connected = isTopologyFullyConnected(startParking, nextEdgeSet);
      mutateActiveGroup((cur) =>
        replanGroupSegments({ ...cur, obstacles: nextObs, blockedEdges: nextEdges })
      );
      return { added: true, blockedCount: nextEdges.length, connected };
    },
    [obstacles, blockedEdges.length, stations, startParking, mutateActiveGroup]
  );

  const toggleCenterEBlocked = useCallback((): { ok: boolean; blocked: boolean; reason?: string } => {
    const effNodes = getEffectiveTopoNodes(stations);
    const nodeE = effNodes.find((n) => n.id === 'E') ?? { x: 1.2, y: 1.2 };
    const isCurrentlyBlocked = CENTRAL_E_EDGES.every((eid) => blockedEdges.includes(eid));

    if (isCurrentlyBlocked) {
      // 移除落在中央 E 附近的障碍物并同步重算封锁边
      const nextObs = obstacles.filter((o) => dist2d(o.x, o.y, nodeE.x, nodeE.y) > 0.22);
      const detected = detectBlockedEdgesFromObstacles(nextObs, effNodes);
      const nextEdges = blockedEdges.filter(
        (eid) => !CENTRAL_E_EDGES.includes(eid) || detected.has(eid)
      );
      for (const eid of detected) {
        if (!nextEdges.includes(eid)) nextEdges.push(eid);
      }
      mutateActiveGroup((cur) =>
        replanGroupSegments({ ...cur, obstacles: nextObs, blockedEdges: nextEdges })
      );
      return { ok: true, blocked: false };
    }

    const candSet = new Set<TopoEdgeId>([...blockedEdges, ...CENTRAL_E_EDGES]);
    if (!isTopologyFullyConnected(startParking, candSet)) {
      return {
        ok: false,
        blocked: false,
        reason: '当前外环已有封锁，再封中央 E 路口会导致必达站点不可达！',
      };
    }

    const hasCenterObs = obstacles.some((o) => dist2d(o.x, o.y, nodeE.x, nodeE.y) < 0.08);
    const nextObs: DynamicObstacle[] = hasCenterObs
      ? obstacles
      : [
          ...obstacles,
          {
            id: `obs-center-E-${Date.now()}`,
            x: nodeE.x,
            y: nodeE.y,
            diameterM: DEFAULT_OBSTACLE_DIAMETER_M,
          },
        ];
    const nextEdges = Array.from(candSet);
    mutateActiveGroup((cur) =>
      replanGroupSegments({ ...cur, obstacles: nextObs, blockedEdges: nextEdges })
    );
    return { ok: true, blocked: true };
  }, [stations, blockedEdges, obstacles, startParking, mutateActiveGroup]);

  const removeObstacleNear = useCallback(
    (pt: WorldPoint, radiusM = 0.09) => {
      const nextObs = obstacles.filter((o) => dist2d(o.x, o.y, pt.x, pt.y) > radiusM);
      if (nextObs.length === obstacles.length) return;
      const nextEdges = Array.from(detectBlockedEdgesFromObstacles(nextObs, getEffectiveTopoNodes(stations)));
      mutateActiveGroup((cur) =>
        replanGroupSegments({ ...cur, obstacles: nextObs, blockedEdges: nextEdges })
      );
    },
    [obstacles, stations, mutateActiveGroup]
  );

  const removeObstacleById = useCallback(
    (id: string) => {
      const nextObs = obstacles.filter((o) => o.id !== id);
      const nextEdges = Array.from(detectBlockedEdgesFromObstacles(nextObs, getEffectiveTopoNodes(stations)));
      mutateActiveGroup((cur) =>
        replanGroupSegments({ ...cur, obstacles: nextObs, blockedEdges: nextEdges })
      );
    },
    [obstacles, stations, mutateActiveGroup]
  );

  const clearObstacles = useCallback(() => {
    mutateActiveGroup((cur) =>
      replanGroupSegments({ ...cur, obstacles: [], blockedEdges: [] })
    );
  }, [mutateActiveGroup]);

  const generateRandomObstacles = useCallback(
    (count: number): boolean => {
      const pool = [...TOPO_EDGES].sort(() => Math.random() - 0.5);
      const picked: TopoEdgeId[] = [];
      for (const edge of pool) {
        if (picked.length >= count) break;
        const cand = new Set([...picked, edge.id]);
        if (isTopologyFullyConnected(startParking, cand)) {
          picked.push(edge.id);
        }
      }
      if (picked.length === 0) return false;

      const nextObs: DynamicObstacle[] = picked.map((eid, i) => ({
        id: `obs-rand-${eid}-${Date.now()}-${i}`,
        x: TOPO_EDGE_MAP[eid].center.x,
        y: TOPO_EDGE_MAP[eid].center.y,
        diameterM: DEFAULT_OBSTACLE_DIAMETER_M,
        edgeId: eid,
      }));
      mutateActiveGroup((cur) =>
        replanGroupSegments({ ...cur, blockedEdges: picked, obstacles: nextObs })
      );
      return true;
    },
    [startParking, mutateActiveGroup]
  );

  const updateSegmentParam = useCallback(
    (
      segIdx: number,
      patch: Partial<
        Pick<
          RouteSegmentConfig,
          'cornerRadiusM' | 'maxVelMps' | 'goalYawDeg' | 'dwellMs' | 'action' | 'isManualLocked'
        >
      >
    ) => {
      mutateActiveGroup(
        (cur) => ({
          ...cur,
          segments: cur.segments.map((seg, i) => (i === segIdx ? { ...seg, ...patch } : seg)),
        }),
        { coalesceDragKey: `param-${segIdx}-${Object.keys(patch).join(',')}` }
      );
    },
    [mutateActiveGroup]
  );

  const moveWaypoint = useCallback(
    (segIdx: number, wpIdx: number, pt: WorldPoint) => {
      const cleanPt: WorldPoint = { x: roundM(pt.x, 3), y: roundM(pt.y, 3) };
      mutateActiveGroup(
        (cur) => ({
          ...cur,
          segments: cur.segments.map((seg, i) => {
            if (i !== segIdx) return seg;
            const nextWps = seg.waypoints.map((w, wi) => (wi === wpIdx ? cleanPt : w));
            return { ...seg, waypoints: nextWps, isManualLocked: true };
          }),
        }),
        { coalesceDragKey: `drag-wp-${segIdx}-${wpIdx}` }
      );
    },
    [mutateActiveGroup]
  );

  const insertWaypoint = useCallback(
    (segIdx: number, afterIdx: number, pt: WorldPoint) => {
      const cleanPt: WorldPoint = { x: roundM(pt.x, 3), y: roundM(pt.y, 3) };
      mutateActiveGroup((cur) => ({
        ...cur,
        segments: cur.segments.map((seg, i) => {
          if (i !== segIdx) return seg;
          const nextWps = [
            ...seg.waypoints.slice(0, afterIdx + 1),
            cleanPt,
            ...seg.waypoints.slice(afterIdx + 1),
          ];
          return { ...seg, waypoints: nextWps, isManualLocked: true };
        }),
      }));
    },
    [mutateActiveGroup]
  );

  const deleteWaypoint = useCallback(
    (segIdx: number, wpIdx: number) => {
      mutateActiveGroup((cur) => ({
        ...cur,
        segments: cur.segments.map((seg, i) => {
          if (i !== segIdx) return seg;
          if (wpIdx <= 0 || wpIdx >= seg.waypoints.length - 1) return seg;
          const nextWps = seg.waypoints.filter((_, wi) => wi !== wpIdx);
          return { ...seg, waypoints: nextWps, isManualLocked: true };
        }),
      }));
    },
    [mutateActiveGroup]
  );

  /** 组内自由新增一段（起点自动衔接上一段终点，上限 16 段） */
  const addSegment = useCallback(
    (toStation: StationId): boolean => {
      if (activeGroup.segments.length >= 16) return false;
      const nextIdx = activeGroup.segments.length;
      mutateActiveGroup((cur) => {
        const lastSeg = cur.segments[cur.segments.length - 1];
        const fromStation: StationId = lastSeg ? lastSeg.toStation : cur.startParking;
        const curStations = getStationPositions(cur.qrBoardYGrid, cur.stationOffsets, cur.materialYGrid ?? 24);
        const grid = cur.plannerEngine === 'astar' ? buildDilatedOccupancyGrid(cur.obstacles) : undefined;
        const newSeg = computeSegmentWaypoints(
          {
            id: `seg-${Date.now()}-${cur.segments.length}`,
            index: cur.segments.length,
            name: `${STATION_META[fromStation].name} → ${STATION_META[toStation].name}`,
            fromStation,
            toStation,
            color: SEGMENT_COLORS[cur.segments.length % SEGMENT_COLORS.length],
            cornerRadiusM: lastSeg?.cornerRadiusM ?? FW_CFG.DEFAULT_RADIUS_M,
            maxVelMps: lastSeg?.maxVelMps ?? FW_CFG.DEFAULT_VMAX_MPS,
            goalYawDeg: defaultYawForStation(toStation, cur.startParking),
            dwellMs: toStation === 'parking1' || toStation === 'parking2' ? 0 : 2500,
            action: defaultActionForStation(toStation),
            isManualLocked: false,
          },
          cur.plannerEngine,
          curStations,
          new Set(cur.blockedEdges),
          cur.obstacles,
          cur.narrowCorridorPenalty,
          grid
        );
        return { ...cur, segments: [...cur.segments, newSeg] };
      });
      setSelectedSegmentIndex(nextIdx);
      return true;
    },
    [activeGroup.segments.length, mutateActiveGroup]
  );

  /** 组内删除指定段（至少保留 1 段） */
  const removeSegment = useCallback(
    (segIdx: number): boolean => {
      if (activeGroup.segments.length <= 1) return false;
      mutateActiveGroup((cur) => {
        if (cur.segments.length <= 1) return cur;
        const filtered = cur.segments
          .filter((_, i) => i !== segIdx)
          .map((s, idx) => ({ ...s, index: idx }));
        return { ...cur, segments: filtered };
      });
      setSelectedSegmentIndex((prev) => Math.max(0, Math.min(prev, activeGroup.segments.length - 2)));
      return true;
    },
    [activeGroup.segments.length, mutateActiveGroup]
  );

  /** 将当前路线组恢复为干净的标准 8 段赛程（清除误删/误封，保留当前组启停区、速度/圆角与微调） */
  const resetActiveGroupToStandard8 = useCallback(() => {
    mutateActiveGroup((cur) => {
      const refVel = cur.segments[0]?.maxVelMps ?? FW_CFG.DEFAULT_VMAX_MPS;
      const refRad = cur.segments[0]?.cornerRadiusM ?? FW_CFG.DEFAULT_RADIUS_M;
      const tpls = createDefaultSegmentsTemplate(cur.startParking).map((t) => ({
        ...t,
        maxVelMps: refVel,
        cornerRadiusM: refRad,
      }));
      const segments = buildSegmentsFromTemplates(
        tpls,
        cur.qrBoardYGrid,
        cur.plannerEngine,
        [],
        [],
        cur.narrowCorridorPenalty,
        cur.stationOffsets,
        cur.materialYGrid ?? 24
      );
      return replanGroupSegments(
        {
          ...cur,
          blockedEdges: [],
          obstacles: [],
          segments,
        },
        { startPoseChanged: true }
      );
    });
    setSelectedSegmentIndex(0);
  }, [mutateActiveGroup]);

  const replanSegment = useCallback(
    (segIdx: number) => {
      mutateActiveGroup((cur) =>
        replanGroupSegments(cur, { onlySegmentIndex: segIdx, forceUnlock: true })
      );
    },
    [mutateActiveGroup]
  );

  const replanAllSegments = useCallback(
    (forceUnlock = false) => {
      mutateActiveGroup((cur) => replanGroupSegments(cur, { forceUnlock }));
    },
    [mutateActiveGroup]
  );

  const applyGlobalMaxVel = useCallback(
    (maxVelMps: number) => {
      mutateActiveGroup((cur) => ({
        ...cur,
        segments: cur.segments.map((seg) => ({ ...seg, maxVelMps })),
      }));
    },
    [mutateActiveGroup]
  );

  /** 导入单路线旧版 route_config.json（覆盖当前活跃组） */
  const loadProjectFile = useCallback(
    (project: RouteProjectFile) => {
      mutateActiveGroup((cur) => ({
        ...cur,
        plannerEngine: project.plannerEngine,
        narrowCorridorPenalty: project.narrowCorridorPenalty,
        startParking: project.startParking,
        qrBoardYGrid: project.qrBoardYGrid,
        materialYGrid: project.materialYGrid ?? 24,
        stationOffsets: sanitizeStationOffsets(project.stationOffsets),
        ...(sanitizeStartPoseOffset(project.startPoseOffset)
          ? { startPoseOffset: sanitizeStartPoseOffset(project.startPoseOffset) }
          : { startPoseOffset: undefined }),
        blockedEdges: project.blockedEdges,
        obstacles: project.obstacles,
        segments: (project.segments as RouteSegmentConfig[]).map((s, idx) => ({ ...s, index: idx })),
      }));
      setSelectedSegmentIndex(0);
    },
    [mutateActiveGroup]
  );

  /** 导入多路线组整库 route_groups.json */
  const loadRouteGroupsFile = useCallback((importedGroups: RouteGroup[], nextActiveId: string) => {
    if (importedGroups.length === 0) return;
    setGroups(importedGroups);
    setActiveGroupId(
      importedGroups.some((g) => g.id === nextActiveId) ? nextActiveId : importedGroups[0].id
    );
    setUndoStacks({});
    setSelectedSegmentIndex(0);
  }, []);

  /** 一键同步全部路线组到最新实车基准（保留用户自定义绕障、障碍物与手工锁定中间拐点） */
  const syncAllGroupsToLatestBaseline = useCallback(() => {
    setGroups((prevGroups) => prevGroups.map((g) => migrateGroupToLatestBaseline(g)));
    setUndoStacks({});
  }, []);

  /** 恢复全部内置默认路线组（清除一切自定义与误操作） */
  const resetToDefault = useCallback(() => {
    const builtins = createBuiltinRouteGroups();
    setGroups(builtins);
    setActiveGroupId(builtins[0].id);
    setUndoStacks({});
    setSelectedSegmentIndex(0);
  }, []);

  return {
    // 多路线组管理
    groups,
    activeGroup,
    activeGroupId: activeGroup.id,
    activeGroupIndex,
    selectGroup,
    createGroup,
    createCustomGroup,
    duplicateActiveGroup,
    renameGroup,
    deleteGroup,
    syncAllGroupsToLatestBaseline,
    // 撤销栈
    canUndo,
    undoCount: activeUndoStack.length,
    undo,
    // 组内自由增删段
    addSegment,
    removeSegment,
    resetActiveGroupToStandard8,
    // 当前组字段（保持既有调用方 100% 兼容）
    plannerEngine,
    setPlannerEngine,
    narrowCorridorPenalty,
    setNarrowCorridorPenalty,
    startParking,
    setStartParking,
    qrBoardYGrid,
    setQrBoardYGrid,
    materialYGrid,
    setMaterialYGrid,
    stationOffsets,
    setStationOffset,
    startPoseOffset,
    effectiveStartPose,
    setStartPoseOffset,
    resetStartPoseOffset,
    applyTrainingFieldPreset,
    applyNationalStandardPreset,
    stations,
    blockedEdges,
    blockedEdgeSet,
    obstacles,
    occupancyGrid,
    floydResult,
    segments,
    selectedSegmentIndex,
    setSelectedSegmentIndex,
    trajectories,
    collisionReports,
    summary,
    toggleTopoEdge,
    toggleCenterEBlocked,
    addObstacle,
    removeObstacleNear,
    removeObstacleById,
    clearObstacles,
    generateRandomObstacles,
    updateSegmentParam,
    moveWaypoint,
    insertWaypoint,
    deleteWaypoint,
    replanSegment,
    replanAllSegments,
    applyGlobalMaxVel,
    loadProjectFile,
    loadRouteGroupsFile,
    resetToDefault,
  };
}
