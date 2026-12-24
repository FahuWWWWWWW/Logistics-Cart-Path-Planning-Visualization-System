import { useState, useMemo, useCallback, useEffect } from 'react';
import {
  BuiltSegmentTrajectory,
  DynamicObstacle,
  ParkingId,
  PlannerEngine,
  RouteProjectFile,
  RouteSegmentConfig,
  SegmentCollisionReport,
  StationId,
  StationOffsetMm,
  StationOffsetsMap,
  TopoEdgeId,
  TunableStationId,
  WorldPoint,
} from '../types';
import {
  createDefaultSegmentsTemplate,
  DEFAULT_OBSTACLE_DIAMETER_M,
  getEffectiveTopoNodes,
  getStartYawDeg,
  getStationPositions,
  sanitizeStationOffsets,
  TOPO_EDGE_MAP,
  TOPO_EDGES,
} from '../core/constants';
import { dist2d, roundM } from '../core/coords';
import {
  computeFloydWarshall,
  detectBlockedEdgesFromObstacles,
  isTopologyFullyConnected,
  planTopologySegment,
} from '../core/topology';
import { buildDilatedOccupancyGrid, planAStarSegment } from '../core/astar';
import { buildSegmentTrajectory } from '../core/trajectory';
import { checkSegmentCollision } from '../core/collision';

const STORAGE_KEY = 'gc2027_route_workbench_v7_sweet88';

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

function buildInitialSegments(
  startParking: ParkingId,
  qrBoardYGrid: number,
  engine: PlannerEngine,
  blockedEdges: TopoEdgeId[],
  obstacles: DynamicObstacle[],
  narrowPenalty: number,
  stationOffsets?: StationOffsetsMap
): RouteSegmentConfig[] {
  const stations = getStationPositions(qrBoardYGrid, stationOffsets);
  const blockedSet = new Set(blockedEdges);
  const grid = engine === 'astar' ? buildDilatedOccupancyGrid(obstacles) : undefined;
  return createDefaultSegmentsTemplate(startParking).map((tpl) =>
    computeSegmentWaypoints(tpl, engine, stations, blockedSet, obstacles, narrowPenalty, grid)
  );
}

interface PersistedDraft {
  plannerEngine: PlannerEngine;
  narrowCorridorPenalty: number;
  startParking: ParkingId;
  qrBoardYGrid: number;
  stationOffsets?: StationOffsetsMap;
  blockedEdges: TopoEdgeId[];
  obstacles: DynamicObstacle[];
  segments: RouteSegmentConfig[];
}

function loadSavedDraft(): PersistedDraft | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.segments) || parsed.segments.length !== 8) {
      return null;
    }
    return parsed as PersistedDraft;
  } catch {
    return null;
  }
}

export function useRoutePlanner() {
  const saved = useMemo(() => loadSavedDraft(), []);

  const [plannerEngine, setPlannerEngineState] = useState<PlannerEngine>(
    saved?.plannerEngine ?? 'topology'
  );
  const [narrowCorridorPenalty, setNarrowCorridorPenaltyState] = useState<number>(
    saved?.narrowCorridorPenalty ?? 1.15
  );
  const [startParking, setStartParkingState] = useState<ParkingId>(
    saved?.startParking ?? 'parking1'
  );
  const [qrBoardYGrid, setQrBoardYGridState] = useState<number>(
    saved?.qrBoardYGrid ?? 24
  );
  const [stationOffsets, setStationOffsetsState] = useState<StationOffsetsMap>(() =>
    sanitizeStationOffsets(saved?.stationOffsets)
  );
  const [blockedEdges, setBlockedEdges] = useState<TopoEdgeId[]>(
    saved?.blockedEdges ?? []
  );
  const [obstacles, setObstacles] = useState<DynamicObstacle[]>(
    saved?.obstacles ?? []
  );
  const [segments, setSegments] = useState<RouteSegmentConfig[]>(() =>
    saved?.segments ??
    buildInitialSegments('parking1', 24, 'topology', [], [], 1.15, {})
  );
  const [selectedSegmentIndex, setSelectedSegmentIndex] = useState<number>(0);

  // 自动持久化草稿到 localStorage
  useEffect(() => {
    try {
      const draft: PersistedDraft = {
        plannerEngine,
        narrowCorridorPenalty,
        startParking,
        qrBoardYGrid,
        stationOffsets,
        blockedEdges,
        obstacles,
        segments: segments.map(({ rawAstarPath: _drop, ...rest }) => rest),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // ignore storage quota errors
    }
  }, [plannerEngine, narrowCorridorPenalty, startParking, qrBoardYGrid, stationOffsets, blockedEdges, obstacles, segments]);

  const stations = useMemo(
    () => getStationPositions(qrBoardYGrid, stationOffsets),
    [qrBoardYGrid, stationOffsets]
  );
  const effectiveTopoNodes = useMemo(() => getEffectiveTopoNodes(stations), [stations]);
  const blockedEdgeSet = useMemo(() => new Set(blockedEdges), [blockedEdges]);
  const occupancyGrid = useMemo(() => buildDilatedOccupancyGrid(obstacles), [obstacles]);

  const floydResult = useMemo(
    () => computeFloydWarshall(blockedEdgeSet, narrowCorridorPenalty, effectiveTopoNodes),
    [blockedEdgeSet, narrowCorridorPenalty, effectiveTopoNodes]
  );

  // 串行构建 8 段真实物理轨迹（每段起点朝向衔接前一段目标朝向，并传入动态障碍以扣除安全旋转区）
  const trajectories = useMemo<BuiltSegmentTrajectory[]>(() => {
    let curYawDeg = getStartYawDeg(startParking);
    return segments.map((seg) => {
      const traj = buildSegmentTrajectory(seg, curYawDeg, obstacles);
      curYawDeg = seg.goalYawDeg;
      return traj;
    });
  }, [segments, startParking, obstacles]);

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

  // 内部统一重规划函数（默认尊重 isManualLocked 锁定段）
  const runReplan = useCallback(
    (opts: {
      engine?: PlannerEngine;
      parking?: ParkingId;
      qrY?: number;
      offsets?: StationOffsetsMap;
      edges?: TopoEdgeId[];
      obs?: DynamicObstacle[];
      penalty?: number;
      forceUnlock?: boolean;
      onlySegmentIndex?: number;
    }) => {
      const nextEngine = opts.engine ?? plannerEngine;
      const nextParking = opts.parking ?? startParking;
      const nextQrY = opts.qrY ?? qrBoardYGrid;
      const nextOffsets = opts.offsets ?? stationOffsets;
      const nextEdges = opts.edges ?? blockedEdges;
      const nextObs = opts.obs ?? obstacles;
      const nextPenalty = opts.penalty ?? narrowCorridorPenalty;
      const nextStations = getStationPositions(nextQrY, nextOffsets);
      const nextEdgeSet = new Set(nextEdges);
      const grid = nextEngine === 'astar' ? buildDilatedOccupancyGrid(nextObs) : undefined;
      const initYaw = getStartYawDeg(nextParking);

      setSegments((prev) =>
        prev.map((seg, idx) => {
          if (opts.onlySegmentIndex !== undefined && opts.onlySegmentIndex !== idx) {
            return seg;
          }
          // 切换启停区时同步首尾段站点与默认发车/返航朝向
          const updatedMeta: RouteSegmentConfig = {
            ...seg,
            fromStation: idx === 0 ? nextParking : seg.fromStation,
            toStation: idx === prev.length - 1 ? nextParking : seg.toStation,
            goalYawDeg:
              opts.parking && (idx === 0 || idx === prev.length - 1)
                ? initYaw
                : seg.goalYawDeg,
          };

          if (updatedMeta.isManualLocked && !opts.forceUnlock && opts.onlySegmentIndex === undefined) {
            // 若二维码 Y 改变，更新关联首尾端点即可，不破坏手工中间拐点
            const wps = [...updatedMeta.waypoints];
            if (wps.length >= 2) {
              wps[0] = { ...nextStations[updatedMeta.fromStation] };
              wps[wps.length - 1] = { ...nextStations[updatedMeta.toStation] };
            }
            return { ...updatedMeta, waypoints: wps };
          }

          return {
            ...computeSegmentWaypoints(
              { ...updatedMeta, isManualLocked: false },
              nextEngine,
              nextStations,
              nextEdgeSet,
              nextObs,
              nextPenalty,
              grid
            ),
            isManualLocked: false,
          };
        })
      );
    },
    [plannerEngine, startParking, qrBoardYGrid, stationOffsets, blockedEdges, obstacles, narrowCorridorPenalty]
  );

  const setPlannerEngine = useCallback(
    (engine: PlannerEngine) => {
      setPlannerEngineState(engine);
      runReplan({ engine });
    },
    [runReplan]
  );

  const setNarrowCorridorPenalty = useCallback(
    (penalty: number) => {
      setNarrowCorridorPenaltyState(penalty);
      if (plannerEngine === 'topology') {
        runReplan({ penalty });
      }
    },
    [plannerEngine, runReplan]
  );

  const setStartParking = useCallback(
    (parking: ParkingId) => {
      setStartParkingState(parking);
      runReplan({ parking, forceUnlock: true });
    },
    [runReplan]
  );

  const setQrBoardYGrid = useCallback(
    (y: number) => {
      const clamped = Math.max(22, Math.min(26, Math.round(y)));
      setQrBoardYGridState(clamped);
      runReplan({ qrY: clamped });
    },
    [runReplan]
  );

  /** 现场微调单个工位停靠点（±50mm，步进 5mm），实时联动重算轨迹、碰撞与导出 */
  const setStationOffset = useCallback(
    (station: TunableStationId, patch: Partial<StationOffsetMm>) => {
      const cur = stationOffsets[station] ?? { dxMm: 0, dyMm: 0 };
      const nextOffsets = sanitizeStationOffsets({
        ...stationOffsets,
        [station]: {
          dxMm: patch.dxMm !== undefined ? patch.dxMm : cur.dxMm,
          dyMm: patch.dyMm !== undefined ? patch.dyMm : cur.dyMm,
        },
      });
      setStationOffsetsState(nextOffsets);
      runReplan({ offsets: nextOffsets });
    },
    [stationOffsets, runReplan]
  );

  /** 恢复当前训练场默认（全部偏移清零，粗加工 Y=1.225） */
  const applyTrainingFieldPreset = useCallback(() => {
    const nextOffsets: StationOffsetsMap = {};
    setStationOffsetsState(nextOffsets);
    runReplan({ offsets: nextOffsets });
  }, [runReplan]);

  /** 重置国赛理论标准（粗加工 dY=-25mm 归 1.200，二维码板 X 归 1.200，其余偏移清零） */
  const applyNationalStandardPreset = useCallback(() => {
    const nextOffsets: StationOffsetsMap = { roughProcess: { dxMm: 0, dyMm: -25 } };
    setQrBoardYGridState(24);
    setStationOffsetsState(nextOffsets);
    runReplan({ qrY: 24, offsets: nextOffsets });
  }, [runReplan]);

  /** 点击拓扑走廊边：同步切换封锁状态 + 在走廊中点放置/移除 φ50mm 物理障碍物 */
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

      setBlockedEdges(nextEdges);
      setObstacles(nextObs);
      runReplan({ edges: nextEdges, obs: nextObs });
      return { ok: true };
    },
    [blockedEdges, obstacles, startParking, runReplan]
  );

  /** 在画布自由放置动态 φ50mm 障碍物，并自动同步命中的拓扑走廊 */
  const addObstacle = useCallback(
    (pt: WorldPoint) => {
      const snapped: WorldPoint = { x: roundM(pt.x, 2), y: roundM(pt.y, 2) };
      if (obstacles.some((o) => dist2d(o.x, o.y, snapped.x, snapped.y) < 0.05)) {
        return;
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
      const nextEdges = Array.from(detectBlockedEdgesFromObstacles(nextObs));
      setObstacles(nextObs);
      setBlockedEdges(nextEdges);
      runReplan({ obs: nextObs, edges: nextEdges });
    },
    [obstacles, runReplan]
  );

  const removeObstacleNear = useCallback(
    (pt: WorldPoint, radiusM = 0.09) => {
      const nextObs = obstacles.filter((o) => dist2d(o.x, o.y, pt.x, pt.y) > radiusM);
      if (nextObs.length === obstacles.length) return;
      const nextEdges = Array.from(detectBlockedEdgesFromObstacles(nextObs));
      setObstacles(nextObs);
      setBlockedEdges(nextEdges);
      runReplan({ obs: nextObs, edges: nextEdges });
    },
    [obstacles, runReplan]
  );

  const removeObstacleById = useCallback(
    (id: string) => {
      const nextObs = obstacles.filter((o) => o.id !== id);
      const nextEdges = Array.from(detectBlockedEdgesFromObstacles(nextObs));
      setObstacles(nextObs);
      setBlockedEdges(nextEdges);
      runReplan({ obs: nextObs, edges: nextEdges });
    },
    [obstacles, runReplan]
  );

  const clearObstacles = useCallback(() => {
    setObstacles([]);
    setBlockedEdges([]);
    runReplan({ obs: [], edges: [] });
  }, [runReplan]);

  /** 随机封锁 N 条合法走廊（保证全赛程连通），并同步物理障碍物 */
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
      setBlockedEdges(picked);
      setObstacles(nextObs);
      runReplan({ edges: picked, obs: nextObs });
      return true;
    },
    [startParking, runReplan]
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
      setSegments((prev) =>
        prev.map((seg, i) => (i === segIdx ? { ...seg, ...patch } : seg))
      );
    },
    []
  );

  const moveWaypoint = useCallback((segIdx: number, wpIdx: number, pt: WorldPoint) => {
    const cleanPt: WorldPoint = { x: roundM(pt.x, 3), y: roundM(pt.y, 3) };
    setSegments((prev) =>
      prev.map((seg, i) => {
        if (i !== segIdx) return seg;
        const nextWps = seg.waypoints.map((w, wi) => (wi === wpIdx ? cleanPt : w));
        return { ...seg, waypoints: nextWps, isManualLocked: true };
      })
    );
  }, []);

  const insertWaypoint = useCallback((segIdx: number, afterIdx: number, pt: WorldPoint) => {
    const cleanPt: WorldPoint = { x: roundM(pt.x, 3), y: roundM(pt.y, 3) };
    setSegments((prev) =>
      prev.map((seg, i) => {
        if (i !== segIdx) return seg;
        const nextWps = [
          ...seg.waypoints.slice(0, afterIdx + 1),
          cleanPt,
          ...seg.waypoints.slice(afterIdx + 1),
        ];
        return { ...seg, waypoints: nextWps, isManualLocked: true };
      })
    );
  }, []);

  const deleteWaypoint = useCallback((segIdx: number, wpIdx: number) => {
    setSegments((prev) =>
      prev.map((seg, i) => {
        if (i !== segIdx) return seg;
        if (wpIdx <= 0 || wpIdx >= seg.waypoints.length - 1) return seg;
        const nextWps = seg.waypoints.filter((_, wi) => wi !== wpIdx);
        return { ...seg, waypoints: nextWps, isManualLocked: true };
      })
    );
  }, []);

  const replanSegment = useCallback(
    (segIdx: number) => {
      runReplan({ onlySegmentIndex: segIdx, forceUnlock: true });
    },
    [runReplan]
  );

  const replanAllSegments = useCallback(
    (forceUnlock = false) => {
      runReplan({ forceUnlock });
    },
    [runReplan]
  );

  /** 一键切换全部 8 段的巡航速度档位（如稳健 0.55 / 爽快 0.72 / 高速 0.85 m/s） */
  const applyGlobalMaxVel = useCallback((maxVelMps: number) => {
    setSegments((prev) => prev.map((seg) => ({ ...seg, maxVelMps })));
  }, []);

  const loadProjectFile = useCallback((project: RouteProjectFile) => {
    setPlannerEngineState(project.plannerEngine);
    setNarrowCorridorPenaltyState(project.narrowCorridorPenalty);
    setStartParkingState(project.startParking);
    setQrBoardYGridState(project.qrBoardYGrid);
    setStationOffsetsState(sanitizeStationOffsets(project.stationOffsets));
    setBlockedEdges(project.blockedEdges);
    setObstacles(project.obstacles);
    setSegments(project.segments as RouteSegmentConfig[]);
    setSelectedSegmentIndex(0);
  }, []);

  const resetToDefault = useCallback(() => {
    setPlannerEngineState('topology');
    setNarrowCorridorPenaltyState(1.15);
    setStartParkingState('parking1');
    setQrBoardYGridState(24);
    setStationOffsetsState({});
    setBlockedEdges([]);
    setObstacles([]);
    setSegments(buildInitialSegments('parking1', 24, 'topology', [], [], 1.15, {}));
    setSelectedSegmentIndex(0);
  }, []);

  return {
    plannerEngine,
    setPlannerEngine,
    narrowCorridorPenalty,
    setNarrowCorridorPenalty,
    startParking,
    setStartParking,
    qrBoardYGrid,
    setQrBoardYGrid,
    stationOffsets,
    setStationOffset,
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
    resetToDefault,
  };
}
