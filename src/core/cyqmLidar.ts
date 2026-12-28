import { DynamicObstacle, ParkingId, TopoEdgeId, WorldPoint } from '../types';
import { DEFAULT_OBSTACLE_DIAMETER_M, FIELD_SIZE_M, TOPO_EDGE_MAP, TOPO_EDGES } from './constants';
import { isTopologyFullyConnected } from './topology';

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

/** 生成 25 个默认均分 (480×480mm) 的 CYQM 5×5 蛇形方格，用于主地图参考图层 */
export function buildCyqmGrid5x5Cells(): CyqmGridCellRect[] {
  const step = FIELD_SIZE_M / 5; // 0.48m
  const cells: CyqmGridCellRect[] = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      // 蛇形编号：偶数行左→右，奇数行右→左
      const grid = row % 2 === 0 ? row * 5 + col : row * 5 + (4 - col);
      cells.push({
        grid,
        row,
        col,
        xMin: col * step,
        xMax: (col + 1) * step,
        yMin: row * step,
        yMax: (row + 1) * step,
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
 * 将 CYQM LIDAR_SCAN 报文双保险映射为上位机场地阻断走廊与障碍物列表
 */
export function mapCyqmScanToField(
  payload: CyqmLidarScanPayload,
  startParking: ParkingId,
  nowMs = Date.now()
): MappedLidarScanResult {
  const isOk = Boolean(payload.ok);
  const rawObs: CyqmLidarObstacleRaw[] =
    payload.obs && payload.obs.length > 0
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
    if (CYQM_FIXED_TABLE_GRIDS.has(raw.grid)) {
      continue; // 自动过滤 4 个固定加工台永久障碍格
    }
    const world = cyqmRadarToWorld(raw.x_mm, raw.y_mm);
    let edgeId: TopoEdgeId | null = null;
    let matchSource: MappedLidarObstacle['matchSource'] = 'unmapped';

    if (raw.grid >= 0 && raw.grid <= 24 && CYQM_GRID_TO_EDGE[raw.grid]) {
      edgeId = CYQM_GRID_TO_EDGE[raw.grid]!;
      matchSource = 'grid';
    } else {
      const byCoord = matchWorldPointToTopoEdge(world);
      if (byCoord) {
        edgeId = byCoord;
        matchSource = 'coord';
      }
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

/**
 * 纯前端离线演练：生成一组贴合真实赛场连通约束的 CYQM 14 圈模拟扫障报文
 */
export function generateMockCyqmScan(
  startParking: ParkingId,
  scanSeq: number,
  count = 2
): CyqmLidarScanPayload {
  const pool = [...TOPO_EDGES].sort(() => Math.random() - 0.5);
  const picked: TopoEdgeId[] = [];
  for (const edge of pool) {
    if (picked.length >= count) break;
    const cand = new Set([...picked, edge.id]);
    if (isTopologyFullyConnected(startParking, cand)) {
      picked.push(edge.id);
    }
  }

  const obs: CyqmLidarObstacleRaw[] = picked.map((eid) => {
    const c = TOPO_EDGE_MAP[eid].center;
    // 加入 ±25mm 真实感毫米级微扰动
    const jx = (Math.random() - 0.5) * 0.05;
    const jy = (Math.random() - 0.5) * 0.05;
    const radar = worldToCyqmRadar({ x: c.x + jx, y: c.y + jy });
    return {
      x_mm: radar.x_mm,
      y_mm: radar.y_mm,
      grid: EDGE_TO_CYQM_GRID[eid],
      conf: Math.round(91 + Math.random() * 8),
      hits: Math.round(12 + Math.random() * 2),
    };
  });

  return {
    zone: startParking === 'parking1' ? 1 : 2,
    scan_seq: scanSeq,
    ok: 1,
    grids: obs.map((o) => o.grid),
    obs,
  };
}
