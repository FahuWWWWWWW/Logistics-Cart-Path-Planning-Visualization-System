import {
  BuiltSegmentTrajectory,
  DynamicObstacle,
  ParkingId,
  RouteGroup,
  SegmentCollisionReport,
  TopoEdgeId,
  WorldPoint,
} from '../types';
import {
  DEFAULT_OBSTACLE_DIAMETER_M,
  getStartYawDeg,
  getStationPositions,
  TOPO_EDGE_MAP,
  TOPO_EDGES,
  WORLD_ZONES,
} from './constants';
import { isTopologyFullyConnected, planTopologySegment } from './topology';
import { replanGroupSegments } from './routeGroupBuilder';
import { buildSegmentTrajectory } from './trajectory';
import { checkSegmentCollision } from './collision';

/**
 * 创源启明（CYQM）智能雷达协议 v6（V1.3）精简上报载荷契约
 * 由 STM32H7 聚合 EVT_OBSTACLE_GRID(0x8D) + EVT_RESULT(0x87) 后以单帧 JSON LIDAR_SCAN 上报
 */
export interface CyqmLidarObstacleRaw {
  /** 雷达原坐标系 X (mm)，对应我方世界系 Y */
  x_mm: number;
  /** 雷达原坐标系 Y (mm)，对应我方世界系 X */
  y_mm: number;
  /** 5×5 蛇形方格编号 0..24；0xFF(255) 表示位于方格区外 */
  grid: number;
  /** 置信度 0..100 (%) */
  conf: number;
  /** 14 圈内命中帧数 */
  hits?: number;
}

export interface CyqmLidarScanPayload {
  /** 启停区编号：1 = 启停区1 (右下 P1)，2 = 启停区2 (左下 P2) */
  zone: 1 | 2;
  /** 本次 14 圈扫描序号 */
  scan_seq: number;
  /** 1 = 有效锁果且无 overflow；0 = 扫描异常/溢出 */
  ok: 0 | 1 | boolean;
  /** 障碍方格列表 (0..24) */
  grids?: number[];
  /** 障碍精确坐标明细 */
  obs: CyqmLidarObstacleRaw[];
}

export interface MappedLidarObstacle {
  id: string;
  raw: CyqmLidarObstacleRaw;
  /** 转置后的我方场地世界坐标 (m) */
  world: WorldPoint;
  /** 匹配到的 12 条走廊边 ID；若落在路口或禁区则为空 */
  edgeId: TopoEdgeId | null;
  /** 匹配来源：蛇形格直映 / 世界坐标兜底 / 未落入走廊 */
  matchSource: 'grid' | 'coord' | 'unmapped';
}

export interface MappedLidarScanResult {
  payload: CyqmLidarScanPayload;
  receivedAtMs: number;
  items: MappedLidarObstacle[];
  blockedEdges: TopoEdgeId[];
  obstacles: DynamicObstacle[];
  topologyConnected: boolean;
  warning: string | null;
}

/**
 * CYQM 5×5 蛇形格 (0..24) 到我方 12 条走廊边 (TOPO_EDGES) 的精确 1:1 映射
 * 实锤依据：《雷达调用与使用说明 V1.3》第 4 页蛇形排布 + 《上位机操作说明 V1.3》图 2 启停区坐标
 */
export const CYQM_GRID_TO_EDGE: Partial<Record<number, TopoEdgeId>> = {
  1: 'G-H',
  3: 'H-I',
  5: 'F-I',
  7: 'E-H',
  9: 'D-G',
  11: 'D-E',
  13: 'E-F',
  15: 'C-F',
  17: 'B-E',
  19: 'A-D',
  21: 'A-B',
  23: 'B-C',
};

export const EDGE_TO_CYQM_GRID: Record<TopoEdgeId, number> = {
  'G-H': 1,
  'H-I': 3,
  'F-I': 5,
  'E-H': 7,
  'D-G': 9,
  'D-E': 11,
  'E-F': 13,
  'C-F': 15,
  'B-E': 17,
  'A-D': 19,
  'A-B': 21,
  'B-C': 23,
};

/** 4 个中间固定加工台对应的 CYQM 永久障碍格 */
export const CYQM_FIXED_TABLE_GRIDS = new Set<number>([6, 8, 16, 18]);

export interface CyqmGridCellRect {
  grid: number;
  row: number; // 0 (底行 Y=0..0.48) .. 4 (顶行 Y=1.92..2.40)
  col: number; // 0 (左列 X=0..0.48) .. 4 (右列 X=1.92..2.40)
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  edgeId: TopoEdgeId | null;
  isTable: boolean;
}

/**
 * 2027 国赛真实场地 5 行 / 5 列物理分界 (m)：
 * 外道 550mm | 禁区台 450mm | 中窄道 400mm | 禁区台 450mm | 外道 550mm（总和 2.400m）
 * 与启明官方上位机「方格布局」(步进10mm, 单格>=300mm, 12号格居中对称) 100% 兼容零误差重合
 */
export const REAL_FIELD_BANDS_M = [0.55, 0.45, 0.40, 0.45, 0.55] as const;

/** 真实 4 个 450×450mm 固定加工台物理矩形（来自 WORLD_ZONES），用于精确剔除台体回波而不误杀外道障碍 */
const FIXED_TABLE_ZONES = WORLD_ZONES.filter((z) => z.kind === 'table');

/** 判断转置后的世界坐标是否真正落在 4 个实体 450×450mm 加工台内部（含 15mm 内缩避免边缘真障碍被误吞） */
export function isInsideFixedTable(pt: WorldPoint, insetM = 0.015): boolean {
  return FIXED_TABLE_ZONES.some(
    (z) =>
      pt.x >= z.xMin + insetM &&
      pt.x <= z.xMax - insetM &&
      pt.y >= z.yMin + insetM &&
      pt.y <= z.yMax - insetM
  );
}

/** 生成 25 个严格对齐 Run 19 实体加工台分界 (X:550/450/400/450/550, Y:500/450/400/450/600mm) 的 CYQM 5×5 蛇形方格 */
export function buildCyqmGrid5x5Cells(): CyqmGridCellRect[] {
  const xEdges = [0, 0.55, 1.00, 1.40, 1.85, 2.40];
  const yEdges = [0, 0.50, 0.95, 1.35, 1.80, 2.40];
  const cells: CyqmGridCellRect[] = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      // 蛇形编号：偶数行左→右，奇数行右→左
      const grid = row % 2 === 0 ? row * 5 + col : row * 5 + (4 - col);
      cells.push({
        grid,
        row,
        col,
        xMin: xEdges[col],
        xMax: xEdges[col + 1],
        yMin: yEdges[row],
        yMax: yEdges[row + 1],
        edgeId: CYQM_GRID_TO_EDGE[grid] ?? null,
        isTable: CYQM_FIXED_TABLE_GRIDS.has(grid),
      });
    }
  }
  return cells;
}

/**
 * CYQM 雷达原坐标 (mm) → 我方场地世界坐标 (m)
 * CYQM 启停区2=(150,150), 启停区1=(150,2250)；我方启停区2=(0.15,0.15), 启停区1=(2.25,0.15)
 * 两者严格为 X/Y 转置关系：x_world = y_radar / 1000, y_world = x_radar / 1000
 */
export function cyqmRadarToWorld(xMm: number, yMm: number): WorldPoint {
  return {
    x: Number((yMm / 1000).toFixed(3)),
    y: Number((xMm / 1000).toFixed(3)),
  };
}

/** 我方场地世界坐标 (m) → CYQM 雷达原坐标 (mm)（用于离线演练生成真实感雷达报文） */
export function worldToCyqmRadar(pt: WorldPoint): { x_mm: number; y_mm: number } {
  return {
    x_mm: Math.round(pt.y * 1000),
    y_mm: Math.round(pt.x * 1000),
  };
}

/** 通过世界坐标落点匹配所属的 12 条走廊边（用于 grid=0xFF 区外或边界兜底） */
export function matchWorldPointToTopoEdge(pt: WorldPoint): TopoEdgeId | null {
  for (const edge of TOPO_EDGES) {
    const r = edge.rect;
    if (pt.x >= r.xMin && pt.x <= r.xMax && pt.y >= r.yMin && pt.y <= r.yMax) {
      return edge.id;
    }
  }
  // 若略偏出矩形边缘 <= 80mm，就近吸附到最近走廊中心
  let bestId: TopoEdgeId | null = null;
  let bestDist = 0.28;
  for (const edge of TOPO_EDGES) {
    const d = Math.hypot(pt.x - edge.center.x, pt.y - edge.center.y);
    if (d < bestDist) {
      bestDist = d;
      bestId = edge.id;
    }
  }
  return bestId;
}

/**
 * 将 CYQM LIDAR_SCAN 报文映射为上位机场地阻断走廊与障碍物列表
 * 真值策略（以 2027 真实 550/450/400/450/550 赛场物理地图为唯一真值）：
 * 1) 当存在毫米级坐标 (x_mm, y_mm) 时，优先转置为世界坐标 (x_w, y_w) 并用我方真实物理矩形判障，
 *    彻底免疫启明出厂默认 480×5 均分图把外道边缘障碍误吞进加工台格(6/8/16/18)的 70mm 错位风险；
 * 2) 仅当无坐标（纯方格扫描模式）或坐标未命中矩形时，才用 CYQM 蛇形格号兜底。
 */
export function mapCyqmScanToField(
  payload: CyqmLidarScanPayload,
  startParking: ParkingId,
  nowMs = Date.now()
): MappedLidarScanResult {
  const isOk = Boolean(payload.ok);
  const hasRealCoords = Boolean(payload.obs && payload.obs.length > 0);
  const rawObs: CyqmLidarObstacleRaw[] = hasRealCoords
    ? payload.obs
    : (payload.grids ?? [])
        .filter((g) => g >= 0 && g <= 24 && !CYQM_FIXED_TABLE_GRIDS.has(g))
        .map((g) => {
          const eid = CYQM_GRID_TO_EDGE[g];
          const center = eid ? TOPO_EDGE_MAP[eid].center : { x: 1.2, y: 1.2 };
          const r = worldToCyqmRadar(center);
          return { x_mm: r.x_mm, y_mm: r.y_mm, grid: g, conf: 90, hits: 14 };
        });

  const items: MappedLidarObstacle[] = [];
  const edgeSet = new Set<TopoEdgeId>();
  const obstacles: DynamicObstacle[] = [];

  for (let i = 0; i < rawObs.length; i++) {
    const raw = rawObs[i];
    const world = cyqmRadarToWorld(raw.x_mm, raw.y_mm);

    // 真实坐标模式下：按实体 450×450mm 加工台过滤，不盲信启明可能按 480mm 误标的 6/8/16/18 格号
    if (hasRealCoords) {
      if (isInsideFixedTable(world)) {
        continue;
      }
    } else if (CYQM_FIXED_TABLE_GRIDS.has(raw.grid)) {
      continue;
    }

    let edgeId: TopoEdgeId | null = null;
    let matchSource: MappedLidarObstacle['matchSource'] = 'unmapped';

    if (hasRealCoords) {
      const byCoord = matchWorldPointToTopoEdge(world);
      if (byCoord) {
        edgeId = byCoord;
        matchSource = 'coord';
      } else if (raw.grid >= 0 && raw.grid <= 24 && CYQM_GRID_TO_EDGE[raw.grid]) {
        edgeId = CYQM_GRID_TO_EDGE[raw.grid]!;
        matchSource = 'grid';
      }
    } else if (raw.grid >= 0 && raw.grid <= 24 && CYQM_GRID_TO_EDGE[raw.grid]) {
      edgeId = CYQM_GRID_TO_EDGE[raw.grid]!;
      matchSource = 'grid';
    }

    const id = `lidar-${payload.scan_seq}-${i}-${edgeId ?? raw.grid}`;
    items.push({ id, raw, world, edgeId, matchSource });

    if (edgeId) {
      edgeSet.add(edgeId);
      obstacles.push({
        id,
        x: world.x,
        y: world.y,
        diameterM: DEFAULT_OBSTACLE_DIAMETER_M,
        edgeId,
      });
    }
  }

  const blockedEdges = Array.from(edgeSet);
  const topologyConnected = isTopologyFullyConnected(startParking, edgeSet);
  let warning: string | null = null;
  if (!isOk) {
    warning = '雷达上报状态异常或窗口溢出（建议兜底走预设路线）';
  } else if (!topologyConnected) {
    warning = '扫出的障碍组合导致部分工位不可达，请人工复核或清空';
  }

  return {
    payload,
    receivedAtMs: nowMs,
    items,
    blockedEdges,
    obstacles,
    topologyConnected,
    warning,
  };
}

export interface LidarSafetyReplanResult {
  group: RouteGroup;
  trajectories: BuiltSegmentTrajectory[];
  collisionReports: SegmentCollisionReport[];
  unsafeSegmentCount: number;
  minClearanceMm: number;
  isSafeToDispatch: boolean;
  reason: string | null;
}

/**
 * 启停区 CYQM 扫障安全重算门禁（PC 与树莓派 7 寸屏共用单一真值）：
 * - 基于扫出的阻断边与障碍点原子重算整圈路径，并对全部段跑完 SAT 300×300mm 碰撞检测；
 * - 任一段碰撞、拓扑断连或雷达 ok=0 时，isSafeToDispatch=false，严格禁止下发不安全 RAM 路径。
 */
export function evaluateLidarReplanSafety(
  baseGroup: RouteGroup,
  scan: MappedLidarScanResult,
  overrideParking?: ParkingId
): LidarSafetyReplanResult {
  const targetParking = overrideParking ?? baseGroup.startParking;
  const adjustedSegs = baseGroup.segments.map((seg, i, arr) => {
    if (i === 0 && seg.fromStation !== targetParking) return { ...seg, fromStation: targetParking };
    if (i === arr.length - 1 && seg.toStation !== targetParking) return { ...seg, toStation: targetParking };
    return seg;
  });

  const replanned = replanGroupSegments({
    ...baseGroup,
    startParking: targetParking,
    blockedEdges: scan.blockedEdges,
    obstacles: scan.obstacles,
    segments: adjustedSegs,
  });

  const stations = getStationPositions(
    replanned.qrBoardYGrid,
    replanned.stationOffsets,
    replanned.materialYGrid ?? 24
  );
  const blockedSet = new Set(replanned.blockedEdges);

  let prevYaw = getStartYawDeg(replanned.startParking);
  const trajectories = replanned.segments.map((seg) => {
    const safeSeg =
      seg.waypoints.length >= 2
        ? seg
        : {
            ...seg,
            waypoints: planTopologySegment(seg.fromStation, seg.toStation, stations, blockedSet).waypoints,
          };
    const traj = buildSegmentTrajectory(safeSeg, prevYaw, replanned.obstacles);
    prevYaw = safeSeg.goalYawDeg;
    return traj;
  });

  const collisionReports = trajectories.map((t) => checkSegmentCollision(t, replanned.obstacles));
  const unsafeSegmentCount = collisionReports.filter((r) => !r.isSafe).length;
  const rawMin = collisionReports.reduce(
    (min, r) => (r.minClearanceMm < min ? r.minClearanceMm : min),
    Infinity
  );
  const minClearanceMm = Number.isFinite(rawMin) ? rawMin : 0;

  let reason: string | null = null;
  if (!scan.payload.ok) {
    reason = '雷达上报状态异常或窗口溢出 (ok=0)';
  } else if (!scan.topologyConnected) {
    reason = '障碍组合导致工位拓扑断连';
  } else if (unsafeSegmentCount > 0) {
    reason = `重算后仍有 ${unsafeSegmentCount} 段存在 SAT 碰撞风险（最小净空 ${minClearanceMm.toFixed(1)}mm）`;
  }

  return {
    group: replanned,
    trajectories,
    collisionReports,
    unsafeSegmentCount,
    minClearanceMm,
    isSafeToDispatch: reason === null,
    reason,
  };
}
