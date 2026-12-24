import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  BuiltSegmentTrajectory,
  DynamicObstacle,
  ParkingId,
  PlannerEngine,
  PresetAction,
  RouteGroup,
  RouteGroupTemplateId,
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
  FW_CFG,
  getEffectiveTopoNodes,
  getStartYawDeg,
  getStationPositions,
  sanitizeStationOffsets,
  SEGMENT_COLORS,
  STATION_META,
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

const STORAGE_KEY = 'gc2027_route_groups_v1';
const STORAGE_SCHEMA_VERSION = 2; // v2: P2=(0.180,0.150,180°) + 3工位实车精校 (M 1.175 / RP 1.185 / TS 1.235)
const MAX_UNDO_STEPS = 25;

function cloneGroup(g: RouteGroup): RouteGroup {
  return {
    ...g,
    stationOffsets: g.stationOffsets ? sanitizeStationOffsets(g.stationOffsets) : undefined,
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
  stationOffsets?: StationOffsetsMap
): RouteSegmentConfig[] {
  const stations = getStationPositions(qrBoardYGrid, stationOffsets);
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
  let defaultName = 'P1 黄金甜点 (8段)';
  if (template === 'full8_p2') {
    defaultName = 'P2 黄金甜点 (8段)';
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
    ...(Object.keys(stationOffsets).length > 0 ? { stationOffsets } : {}),
    blockedEdges,
    obstacles,
    segments,
  };
}

/** 开箱内置 4 套即用路线组（与固件多路线合集 100% 对齐：P1 黄金 / P2 黄金 / P1 极速 / P1 DG-HI 绕障） */
export function createBuiltinRouteGroups(): RouteGroup[] {
  return [
    buildGroupFromTemplate('full8_p1', {
      id: 'grp-p1-sweet',
      name: 'P1 黄金甜点 (8段)',
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      cornerRadiusM: FW_CFG.DEFAULT_RADIUS_M,
    }),
    buildGroupFromTemplate('full8_p2', {
      id: 'grp-p2-sweet',
      name: 'P2 黄金甜点 (8段)',
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      cornerRadiusM: FW_CFG.DEFAULT_RADIUS_M,
    }),
    buildGroupFromTemplate('full8_p1', {
      id: 'grp-p1-race',
      name: 'P1 极速竞速 (8段)',
      maxVelMps: 1.05,
      cornerRadiusM: 0.22,
    }),
    buildGroupFromTemplate('full8_p1', {
      id: 'grp-p1-dg-hi',
      name: 'P1 黄金甜点 (8段) - 两段随机障碍（DG-HI）',
      maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
      cornerRadiusM: FW_CFG.DEFAULT_RADIUS_M,
      blockedEdges: ['D-G', 'H-I'],
    }),
  ];
}

interface PersistedGroupsStore {
  schemaVersion?: number;
  activeGroupId: string;
  groups: RouteGroup[];
}

/**
 * 向后兼容迁移单个路线组至最新实车基准（不破坏用户自定义绕障、障碍物与手动锁定中间拐点）：
 * - 对 P2 路线将旧版 0° 扫码/返航朝向统一迁移为 180°；
 * - 未手动锁定段按最新 P2 (0.180, 0.150) 与 3 工位精校基准重算，手动锁定段仅同步首尾站点基准。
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
        stationOffsets: sanitizeStationOffsets(g.stationOffsets),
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
  }
): RouteGroup {
  const nextStations = getStationPositions(g.qrBoardYGrid, g.stationOffsets);
  const nextEdgeSet = new Set(g.blockedEdges);
  const grid = g.plannerEngine === 'astar' ? buildDilatedOccupancyGrid(g.obstacles) : undefined;
  const initYaw = getStartYawDeg(g.startParking);

  const nextSegments = g.segments.map((seg, idx) => {
    if (opts?.onlySegmentIndex !== undefined && opts.onlySegmentIndex !== idx) {
      return seg;
    }
    const isStartSeg = idx === 0 && (seg.fromStation === 'parking1' || seg.fromStation === 'parking2');
    const isReturnSeg =
      idx === g.segments.length - 1 && (seg.toStation === 'parking1' || seg.toStation === 'parking2');

    const updatedMeta: RouteSegmentConfig = {
      ...seg,
      index: idx,
      fromStation: opts?.parkingChanged && isStartSeg ? g.startParking : seg.fromStation,
      toStation: opts?.parkingChanged && isReturnSeg ? g.startParking : seg.toStation,
      goalYawDeg:
        opts?.parkingChanged && (isStartSeg || isReturnSeg)
          ? initYaw
          : seg.goalYawDeg,
    };

    if (updatedMeta.isManualLocked && !opts?.forceUnlock && opts?.onlySegmentIndex === undefined) {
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
        g.plannerEngine,
        nextStations,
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
  const stationOffsets = useMemo(
    () => sanitizeStationOffsets(activeGroup.stationOffsets),
    [activeGroup.stationOffsets]
  );
  const blockedEdges = activeGroup.blockedEdges;
  const obstacles = activeGroup.obstacles;
  const segments = activeGroup.segments;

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

  // 串行构建当前路线组所有段的真实物理轨迹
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
        stationOffsets: {
          material: { dxMm: 0, dyMm: 25 },
          roughProcess: { dxMm: 0, dyMm: 15 },
          tempStorage: { dxMm: -35, dyMm: 0 },
        },
      })
    );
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
      mutateActiveGroup((cur) =>
        replanGroupSegments({ ...cur, obstacles: nextObs, blockedEdges: nextEdges })
      );
    },
    [obstacles, mutateActiveGroup]
  );

  const removeObstacleNear = useCallback(
    (pt: WorldPoint, radiusM = 0.09) => {
      const nextObs = obstacles.filter((o) => dist2d(o.x, o.y, pt.x, pt.y) > radiusM);
      if (nextObs.length === obstacles.length) return;
      const nextEdges = Array.from(detectBlockedEdgesFromObstacles(nextObs));
      mutateActiveGroup((cur) =>
        replanGroupSegments({ ...cur, obstacles: nextObs, blockedEdges: nextEdges })
      );
    },
    [obstacles, mutateActiveGroup]
  );

  const removeObstacleById = useCallback(
    (id: string) => {
      const nextObs = obstacles.filter((o) => o.id !== id);
      const nextEdges = Array.from(detectBlockedEdgesFromObstacles(nextObs));
      mutateActiveGroup((cur) =>
        replanGroupSegments({ ...cur, obstacles: nextObs, blockedEdges: nextEdges })
      );
    },
    [obstacles, mutateActiveGroup]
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
        const curStations = getStationPositions(cur.qrBoardYGrid, cur.stationOffsets);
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
        cur.stationOffsets
      );
      return {
        ...cur,
        blockedEdges: [],
        obstacles: [],
        segments,
      };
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
        stationOffsets: sanitizeStationOffsets(project.stationOffsets),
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
    loadRouteGroupsFile,
    resetToDefault,
  };
}
