import { StationId, TopoEdgeId, TopoNodeDef, TopoNodeId, WorldPoint } from '../types';
import {
  CAR_HALF_M,
  getEffectiveTopoNodes,
  STATION_TO_TOPO_NODE,
  TOPO_EDGES,
  TOPO_NODE_MAP,
  TOPO_NODES,
} from './constants';
import { dist2d } from './coords';

export const TOPO_INF = 1e6;
export const CENTRAL_E_EDGES: TopoEdgeId[] = ['B-E', 'D-E', 'E-F', 'E-H'];
const TURN_PENALTY_M = 0.08; // 等长路径下每多 1 次 90° 拐弯增加 8cm 等效代价，天然偏向少拐弯
const CAPSULE_EXTRA_MARGIN_M = 0.01; // 几何胶囊安全裕量 10mm（总阈值 = 车半宽150mm + 障碍半径 + 10mm）

/** 点到有限线段的最短欧氏距离 (m) */
function distPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

export interface FloydWarshallResult {
  nodeOrder: TopoNodeId[];
  dist: number[][];         // 9x9 全源最短距离矩阵 (m)
  next: (number | null)[][]; // 9x9 下一跳索引矩阵
}

const NODE_INDEX: Record<TopoNodeId, number> = TOPO_NODES.reduce(
  (acc, n, i) => {
    acc[n.id] = i;
    return acc;
  },
  {} as Record<TopoNodeId, number>
);

function buildNodeMap(nodes?: TopoNodeDef[]): Record<TopoNodeId, TopoNodeDef> {
  if (!nodes) return TOPO_NODE_MAP;
  return nodes.reduce(
    (acc, n) => {
      acc[n.id] = n;
      return acc;
    },
    {} as Record<TopoNodeId, TopoNodeDef>
  );
}

/**
 * 标准 9 节点 Floyd-Warshall 全源最短路（729 次循环，<0.01ms）
 * 可直接导出为 STM32H7 板端 9×9 查表矩阵
 */
export function computeFloydWarshall(
  blockedEdges: Set<TopoEdgeId>,
  narrowCorridorPenalty: number = 1.22,
  topoNodes?: TopoNodeDef[]
): FloydWarshallResult {
  const nodes = topoNodes ?? TOPO_NODES;
  const nodeMap = buildNodeMap(topoNodes);
  const N = nodes.length;
  const dist: number[][] = Array.from({ length: N }, (_, i) =>
    Array.from({ length: N }, (_, j) => (i === j ? 0 : TOPO_INF))
  );
  const next: (number | null)[][] = Array.from({ length: N }, (_, i) =>
    Array.from({ length: N }, (_, j) => (i === j ? i : null))
  );

  for (const edge of TOPO_EDGES) {
    if (blockedEdges.has(edge.id)) continue;
    const u = NODE_INDEX[edge.from];
    const v = NODE_INDEX[edge.to];
    const nu = nodeMap[edge.from];
    const nv = nodeMap[edge.to];
    const baseLen = dist2d(nu.x, nu.y, nv.x, nv.y);
    const weight = edge.isNarrow ? baseLen * narrowCorridorPenalty : baseLen;

    dist[u][v] = weight;
    dist[v][u] = weight;
    next[u][v] = v;
    next[v][u] = u;
  }

  for (let k = 0; k < N; k++) {
    for (let i = 0; i < N; i++) {
      if (dist[i][k] >= TOPO_INF) continue;
      for (let j = 0; j < N; j++) {
        if (dist[k][j] >= TOPO_INF) continue;
        const cand = dist[i][k] + dist[k][j];
        if (cand + 1e-6 < dist[i][j]) {
          dist[i][j] = cand;
          next[i][j] = next[i][k];
        }
      }
    }
  }

  return {
    nodeOrder: nodes.map((n) => n.id),
    dist,
    next,
  };
}

/**
 * 在 9 节点拓扑图上执行带「转弯惩罚」的最优路径搜索（36 状态，依然微秒级）
 * 解决标准 Floyd-Warshall 在曼哈顿等长路径间随意选多弯路的问题
 */
export function findBestTopoNodePath(
  fromNode: TopoNodeId,
  toNode: TopoNodeId,
  blockedEdges: Set<TopoEdgeId>,
  narrowCorridorPenalty: number = 1.22,
  topoNodes?: TopoNodeDef[]
): TopoNodeId[] | null {
  if (fromNode === toNode) return [fromNode];
  const nodeMap = buildNodeMap(topoNodes);

  // 构建邻接表
  type AdjItem = { to: TopoNodeId; weight: number; dir: 'H' | 'V' };
  const adj: Record<TopoNodeId, AdjItem[]> = {
    A: [], B: [], C: [], D: [], E: [], F: [], G: [], H: [], I: [],
  };

  for (const edge of TOPO_EDGES) {
    if (blockedEdges.has(edge.id)) continue;
    const nu = nodeMap[edge.from];
    const nv = nodeMap[edge.to];
    const baseLen = dist2d(nu.x, nu.y, nv.x, nv.y);
    const weight = edge.isNarrow ? baseLen * narrowCorridorPenalty : baseLen;
    const dir: 'H' | 'V' = Math.abs(nu.x - nv.x) > Math.abs(nu.y - nv.y) ? 'H' : 'V';
    adj[edge.from].push({ to: edge.to, weight, dir });
    adj[edge.to].push({ to: edge.from, weight, dir });
  }

  // 状态 key: `${node}|${lastDir}` (lastDir: 'N' | 'H' | 'V')
  type DirTag = 'N' | 'H' | 'V';
  const startKey = `${fromNode}|N`;
  const costMap = new Map<string, number>([[startKey, 0]]);
  const prevMap = new Map<string, string>();
  const visited = new Set<string>();
  const queue: { key: string; node: TopoNodeId; dir: DirTag; cost: number }[] = [
    { key: startKey, node: fromNode, dir: 'N', cost: 0 },
  ];

  let bestGoalKey: string | null = null;
  let bestGoalCost = TOPO_INF;

  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift()!;
    if (visited.has(cur.key)) continue;
    visited.add(cur.key);

    if (cur.node === toNode) {
      if (cur.cost < bestGoalCost) {
        bestGoalCost = cur.cost;
        bestGoalKey = cur.key;
      }
      continue;
    }

    for (const edge of adj[cur.node]) {
      const turnPenalty = cur.dir !== 'N' && cur.dir !== edge.dir ? TURN_PENALTY_M : 0;
      const nextCost = cur.cost + edge.weight + turnPenalty;
      const nextKey = `${edge.to}|${edge.dir}`;
      if (nextCost + 1e-6 < (costMap.get(nextKey) ?? TOPO_INF)) {
        costMap.set(nextKey, nextCost);
        prevMap.set(nextKey, cur.key);
        queue.push({ key: nextKey, node: edge.to, dir: edge.dir, cost: nextCost });
      }
    }
  }

  if (!bestGoalKey) return null;

  const nodes: TopoNodeId[] = [];
  let k: string | undefined = bestGoalKey;
  while (k) {
    nodes.unshift(k.split('|')[0] as TopoNodeId);
    k = prevMap.get(k);
  }
  return nodes;
}

/** 合并共线中间点，保持最短且干净的稀疏拐点序列（严格以 12mm 垂距为门限，避免误删安全中轴过境点） */
function pruneCollinearWorldPoints(pts: WorldPoint[]): WorldPoint[] {
  if (pts.length <= 2) return pts;
  const out: WorldPoint[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const d1 = dist2d(a.x, a.y, b.x, b.y);
    const d2 = dist2d(b.x, b.y, c.x, c.y);
    if (d1 < 0.015) continue;
    if (d2 < 0.015) continue;
    const chord = dist2d(a.x, a.y, c.x, c.y);
    const crossArea2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    const perpDist = chord > 1e-6 ? crossArea2 / chord : Infinity;
    const cross = Math.abs(((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) / (d1 * d2));
    const dot = ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) / (d1 * d2);
    if (perpDist < 0.012 && cross < 0.08 && dot > 0.99) {
      continue;
    }
    out.push(b);
  }
  const last = pts[pts.length - 1];
  if (dist2d(out[out.length - 1].x, out[out.length - 1].y, last.x, last.y) > 0.005) {
    out.push(last);
  } else {
    out[out.length - 1] = last;
  }
  return out;
}

/** 中间过境工位节点（非本段起止停靠点）拐入/拐出外环与中央窄道时的绝对安全中轴交点
 *  注：左外环粗加工区 xMax=0.150 与禁区1/3 xMin=0.550 的严格正中轴为 x=0.350（两侧各留 +50mm 裕量） */
const TRANSIT_AXIS_NODE: Partial<Record<TopoNodeId, WorldPoint>> = {
  F: { x: 2.080, y: 1.180 },
  D: { x: 0.365, y: 1.180 },
  B: { x: 1.240, y: 1.965 },
  H: { x: 1.200, y: 0.250 },
};

/**
 * 规划两个站点间的拓扑稀疏航点（自动从起止站点平稳接入通道中轴）
 */
export function planTopologySegment(
  fromStation: StationId,
  toStation: StationId,
  stations: Record<StationId, WorldPoint>,
  blockedEdges: Set<TopoEdgeId>,
  narrowCorridorPenalty: number = 1.22
): { waypoints: WorldPoint[]; topoNodes: TopoNodeId[]; reachable: boolean } {
  const startPt = { ...stations[fromStation] };
  const endPt = { ...stations[toStation] };
  const fromNode = STATION_TO_TOPO_NODE[fromStation];
  const toNode = STATION_TO_TOPO_NODE[toStation];
  const effectiveNodes = getEffectiveTopoNodes(stations);
  const effectiveNodeMap = buildNodeMap(effectiveNodes);

  const nodePath = findBestTopoNodePath(
    fromNode,
    toNode,
    blockedEdges,
    narrowCorridorPenalty,
    effectiveNodes
  );
  if (!nodePath) {
    return { waypoints: [startPt, endPt], topoNodes: [], reachable: false };
  }

  const rawPts: WorldPoint[] = [startPt];
  for (let i = 0; i < nodePath.length; i++) {
    const nid = nodePath[i];
    // 仅右外环 C-F-I（原料区圆盘仅伸入 85mm，净空充足）直穿省略 F 保持笔直；
    // 左外环 A-D-G（粗加工区伸入 150mm）与顶外环 A-B-C（暂存区伸入 150mm）必须保留安全中轴过境点 D/B，防止 A/C 外移后弦线擦碰功能区
    if (i > 0 && i < nodePath.length - 1) {
      const prev = nodePath[i - 1];
      const next = nodePath[i + 1];
      const isOuterBypass =
        nid === 'F' && ((prev === 'C' && next === 'I') || (prev === 'I' && next === 'C'));
      if (isOuterBypass) continue;
    }
    const n = effectiveNodeMap[nid];
    // 首尾节点仅当与站点停靠点几乎重合 (< 8cm，如 B/D/F/H) 时由站点直接接管；
    // 保留启停区出入库引导路口 (I/G)，防止斜切擦碰功能区边角
    if (i === 0 && dist2d(startPt.x, startPt.y, n.x, n.y) < 0.08) continue;
    if (i === nodePath.length - 1 && dist2d(endPt.x, endPt.y, n.x, n.y) < 0.08) continue;
    // 中间过境工位节点（例如 I→F→E 路过 F 拐进中央 E-F）走外环正交中轴，不贴近伸入右墙的 Ø300 原料圆盘
    const transitPt = i > 0 && i < nodePath.length - 1 ? TRANSIT_AXIS_NODE[nid] : undefined;
    rawPts.push(transitPt ? { ...transitPt } : { x: n.x, y: n.y });
  }
  rawPts.push(endPt);

  return {
    waypoints: pruneCollinearWorldPoints(rawPts),
    topoNodes: nodePath,
    reachable: true,
  };
}

/** 判断某组被封锁边是否仍保证 5 个核心赛程站点全连通 */
export function isTopologyFullyConnected(
  startParking: 'parking1' | 'parking2',
  blockedEdges: Set<TopoEdgeId>
): boolean {
  const fw = computeFloydWarshall(blockedEdges);
  const startIdx = NODE_INDEX[STATION_TO_TOPO_NODE[startParking]];
  const requiredNodes: TopoNodeId[] = ['F', 'B', 'H', 'D'];
  for (const nid of requiredNodes) {
    if (fw.dist[startIdx][NODE_INDEX[nid]] >= TOPO_INF) {
      return false;
    }
  }
  return true;
}

/**
 * 根据障碍物世界坐标自动推断命中的走廊边（车体几何胶囊判定 + 走廊矩形命中，零盲区）：
 * - 障碍放在中央 E 路口中心 -> 自动命中 B-E / D-E / E-F / E-H 四条关联内道
 * - 障碍放在四角路口 A / C 中心 -> 自动命中两条关联外道
 * - 障碍压在路口边角或走廊交界处 -> 凡距边中轴 < 150mm + 障碍半径 + 10mm 均自动封锁
 */
export function detectBlockedEdgesFromObstacles(
  obstacles: { x: number; y: number; diameterM?: number }[],
  topoNodes?: TopoNodeDef[]
): Set<TopoEdgeId> {
  const blocked = new Set<TopoEdgeId>();
  const nodeMap = buildNodeMap(topoNodes);
  for (const obs of obstacles) {
    const rObs = (obs.diameterM ?? 0.05) * 0.5;
    const capsuleThresh = CAR_HALF_M + rObs + CAPSULE_EXTRA_MARGIN_M;
    for (const edge of TOPO_EDGES) {
      const r = edge.rect;
      const inRect =
        obs.x >= r.xMin && obs.x <= r.xMax && obs.y >= r.yMin && obs.y <= r.yMax;
      if (inRect) {
        blocked.add(edge.id);
        continue;
      }
      const nu = nodeMap[edge.from];
      const nv = nodeMap[edge.to];
      if (distPointToSegment(obs.x, obs.y, nu.x, nu.y, nv.x, nv.y) < capsuleThresh) {
        blocked.add(edge.id);
      }
    }
  }
  return blocked;
}
