import { DynamicObstacle, GridCoord, WorldPoint, WorldZone } from '../types';
import {
  CELL_SIZE_M,
  DILATION_CELLS,
  GRID_COLS,
  GRID_ROWS,
  WORLD_ZONES,
} from './constants';
import { clamp, gridToWorld, worldToGrid } from './coords';

const DIRS_4 = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
] as const;

class MinHeap {
  private buf: Float64Array;
  private count = 0;

  constructor(cap: number) {
    this.buf = new Float64Array(cap * 3);
  }

  get size(): number {
    return this.count;
  }

  push(x: number, y: number, f: number): void {
    let i = this.count++;
    const b = this.buf;
    b[i * 3] = x;
    b[i * 3 + 1] = y;
    b[i * 3 + 2] = f;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (b[i * 3 + 2] >= b[p * 3 + 2]) break;
      for (let k = 0; k < 3; k++) {
        const tmp = b[i * 3 + k];
        b[i * 3 + k] = b[p * 3 + k];
        b[p * 3 + k] = tmp;
      }
      i = p;
    }
  }

  pop(): GridCoord | null {
    if (this.count === 0) return null;
    const b = this.buf;
    const x = b[0];
    const y = b[1];
    const last = --this.count;
    if (last > 0) {
      b[0] = b[last * 3];
      b[1] = b[last * 3 + 1];
      b[2] = b[last * 3 + 2];
      let i = 0;
      while (true) {
        let s = i;
        const l = (i << 1) + 1;
        const r = l + 1;
        if (l < this.count && b[l * 3 + 2] < b[s * 3 + 2]) s = l;
        if (r < this.count && b[r * 3 + 2] < b[s * 3 + 2]) s = r;
        if (s === i) break;
        for (let k = 0; k < 3; k++) {
          const tmp = b[i * 3 + k];
          b[i * 3 + k] = b[s * 3 + k];
          b[s * 3 + k] = tmp;
        }
        i = s;
      }
    }
    return { x, y };
  }
}

function makeGrid<T>(rows: number, cols: number, fill: T): T[][] {
  return Array.from({ length: rows }, () => new Array<T>(cols).fill(fill));
}

/**
 * 在 A* 栅格边界把世界坐标区域与动态障碍物转为 48×48 膨胀占据栅格
 * 返回：1=不可通行，0=可通行
 */
export function buildDilatedOccupancyGrid(
  obstacles: DynamicObstacle[],
  zones: WorldZone[] = WORLD_ZONES,
  dilationRadius: number = DILATION_CELLS
): number[][] {
  const dilateSrc = makeGrid(GRID_ROWS, GRID_COLS, 0);
  const noDilateMask = makeGrid(GRID_ROWS, GRID_COLS, 0);

  // 1. 写入固定区域（世界坐标 -> 格网边界）
  for (const z of zones) {
    if (!z.isObstacle) continue;
    const gxMin = clamp(Math.floor(z.xMin / CELL_SIZE_M), 0, GRID_COLS - 1);
    const gxMax = clamp(Math.ceil(z.xMax / CELL_SIZE_M) - 1, 0, GRID_COLS - 1);
    const gyMin = clamp(Math.floor((GRID_ROWS * CELL_SIZE_M - z.yMax) / CELL_SIZE_M), 0, GRID_ROWS - 1);
    const gyMax = clamp(Math.ceil((GRID_ROWS * CELL_SIZE_M - z.yMin) / CELL_SIZE_M) - 1, 0, GRID_ROWS - 1);

    for (let gy = gyMin; gy <= gyMax; gy++) {
      for (let gx = gxMin; gx <= gxMax; gx++) {
        if (z.dilateInAstar) {
          dilateSrc[gy][gx] = 1;
        } else {
          noDilateMask[gy][gx] = 1;
        }
      }
    }
  }

  // 2. 写入动态 φ50mm 障碍物
  for (const obs of obstacles) {
    const g = worldToGrid(obs);
    dilateSrc[g.y][g.x] = 1;
  }

  // 3. 膨胀运算（Chebyshev 半径 = 3 格，对应 300×300mm 车体半宽 150mm）
  const out = makeGrid(GRID_ROWS, GRID_COLS, 0);
  for (let y = 0; y < GRID_ROWS; y++) {
    for (let x = 0; x < GRID_COLS; x++) {
      if (dilateSrc[y][x] === 1) {
        for (let dy = -dilationRadius; dy <= dilationRadius; dy++) {
          for (let dx = -dilationRadius; dx <= dilationRadius; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx >= 0 && nx < GRID_COLS && ny >= 0 && ny < GRID_ROWS) {
              out[ny][nx] = 1;
            }
          }
        }
      }
    }
  }

  // 4. 叠加不膨胀的功能禁入区自身 + 场地四壁 3 格安全边界
  for (let y = 0; y < GRID_ROWS; y++) {
    for (let x = 0; x < GRID_COLS; x++) {
      if (
        noDilateMask[y][x] === 1 ||
        x < dilationRadius ||
        x >= GRID_COLS - dilationRadius ||
        y < dilationRadius ||
        y >= GRID_ROWS - dilationRadius
      ) {
        out[y][x] = 1;
      }
    }
  }

  // 5. 确保禁入功能区（原料/粗加工/暂存）紧邻的外缘留出半车宽的阻挡，避免贴进功能区内部
  for (const z of zones) {
    if (z.kind !== 'nogo') continue;
    // 原料区 (yMin=2.30) -> 车体中心 y <= 2.15 (gy >= 5)
    // 粗加工区 (yMax=0.15) -> 车体中心 y >= 0.30 (gy <= 42)
    // 暂存区 (xMax=0.15) -> 车体中心 x >= 0.30 (gx >= 6)
    const pad = dilationRadius - 1;
    const gxMin = clamp(Math.floor(z.xMin / CELL_SIZE_M) - pad, 0, GRID_COLS - 1);
    const gxMax = clamp(Math.ceil(z.xMax / CELL_SIZE_M) - 1 + pad, 0, GRID_COLS - 1);
    const gyMin = clamp(Math.floor((GRID_ROWS * CELL_SIZE_M - z.yMax) / CELL_SIZE_M) - pad, 0, GRID_ROWS - 1);
    const gyMax = clamp(Math.ceil((GRID_ROWS * CELL_SIZE_M - z.yMin) / CELL_SIZE_M) - 1 + pad, 0, GRID_ROWS - 1);
    for (let gy = gyMin; gy <= gyMax; gy++) {
      for (let gx = gxMin; gx <= gxMax; gx++) {
        out[gy][gx] = 1;
      }
    }
  }

  return out;
}

function computeDistanceField(grid: number[][]): number[][] {
  const dist = makeGrid(GRID_ROWS, GRID_COLS, Infinity);
  const q: GridCoord[] = [];
  for (let y = 0; y < GRID_ROWS; y++) {
    for (let x = 0; x < GRID_COLS; x++) {
      if (grid[y][x] === 1) {
        dist[y][x] = 0;
        q.push({ x, y });
      }
    }
  }
  let head = 0;
  while (head < q.length) {
    const c = q[head++];
    for (const d of DIRS_4) {
      const nx = c.x + d.x;
      const ny = c.y + d.y;
      if (nx >= 0 && nx < GRID_COLS && ny >= 0 && ny < GRID_ROWS && dist[ny][nx] === Infinity) {
        dist[ny][nx] = dist[c.y][c.x] + 1;
        q.push({ x: nx, y: ny });
      }
    }
  }
  return dist;
}

function findNearestFree(grid: number[][], pt: GridCoord, radius = 6): GridCoord | null {
  if (pt.x >= 0 && pt.x < GRID_COLS && pt.y >= 0 && pt.y < GRID_ROWS && grid[pt.y][pt.x] === 0) {
    return pt;
  }
  let best: GridCoord | null = null;
  let bestD = Infinity;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const nx = pt.x + dx;
      const ny = pt.y + dy;
      if (nx >= 0 && nx < GRID_COLS && ny >= 0 && ny < GRID_ROWS && grid[ny][nx] === 0) {
        const d = Math.hypot(dx, dy);
        if (d < bestD) {
          bestD = d;
          best = { x: nx, y: ny };
        }
      }
    }
  }
  return best;
}

/** 超级覆盖直线视线检测（任意角度不擦角） */
function hasSafeLineOfSight(grid: number[][], a: GridCoord, b: GridCoord): boolean {
  const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * 2;
  if (steps === 0) return grid[a.y][a.x] === 0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const fx = a.x + (b.x - a.x) * t;
    const fy = a.y + (b.y - a.y) * t;
    const gx0 = Math.floor(fx + 1e-6);
    const gy0 = Math.floor(fy + 1e-6);
    const gx1 = Math.ceil(fx - 1e-6);
    const gy1 = Math.ceil(fy - 1e-6);
    for (const gx of [gx0, gx1]) {
      for (const gy of [gy0, gy1]) {
        if (gx < 0 || gx >= GRID_COLS || gy < 0 || gy >= GRID_ROWS || grid[gy][gx] === 1) {
          return false;
        }
      }
    }
  }
  return true;
}

/** 贪心视线（LOS）拐点抽稀：将密集 A* 格点压缩为极简无碰撞拐点 */
function simplifyByLineOfSight(grid: number[][], path: GridCoord[]): GridCoord[] {
  if (path.length <= 2) return path;
  const out: GridCoord[] = [path[0]];
  let i = 0;
  while (i < path.length - 1) {
    let farthest = i + 1;
    for (let j = path.length - 1; j > i + 1; j--) {
      if (hasSafeLineOfSight(grid, path[i], path[j])) {
        farthest = j;
        break;
      }
    }
    out.push(path[farthest]);
    i = farthest;
  }
  return out;
}

/**
 * 带通道中心偏好的 A* + 任意角度安全视线抽稀
 * 输入/输出均为物理世界坐标 (m)
 */
export function planAStarSegment(
  startWorld: WorldPoint,
  endWorld: WorldPoint,
  obstacles: DynamicObstacle[],
  gridCache?: number[][]
): { waypoints: WorldPoint[]; rawAstarPath: WorldPoint[]; reachable: boolean } {
  const grid = gridCache ?? buildDilatedOccupancyGrid(obstacles);
  const startGrid = findNearestFree(grid, worldToGrid(startWorld));
  const endGrid = findNearestFree(grid, worldToGrid(endWorld));

  if (!startGrid || !endGrid) {
    return { waypoints: [startWorld, endWorld], rawAstarPath: [], reachable: false };
  }

  const distField = computeDistanceField(grid);
  const gScore = makeGrid(GRID_ROWS, GRID_COLS, Infinity);
  const parent = makeGrid<GridCoord | null>(GRID_ROWS, GRID_COLS, null);
  const inDir = makeGrid<{ x: number; y: number } | null>(GRID_ROWS, GRID_COLS, null);
  const closed = makeGrid(GRID_ROWS, GRID_COLS, false);

  const h = (a: GridCoord, b: GridCoord) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

  gScore[startGrid.y][startGrid.x] = 0;
  inDir[startGrid.y][startGrid.x] = { x: 0, y: 0 };

  const heap = new MinHeap(GRID_ROWS * GRID_COLS);
  heap.push(startGrid.x, startGrid.y, h(startGrid, endGrid));

  let found: GridCoord | null = null;
  while (heap.size > 0) {
    const cur = heap.pop()!;
    if (closed[cur.y][cur.x]) continue;
    if (cur.x === endGrid.x && cur.y === endGrid.y) {
      found = cur;
      break;
    }
    closed[cur.y][cur.x] = true;

    for (const d of DIRS_4) {
      const nx = cur.x + d.x;
      const ny = cur.y + d.y;
      if (nx < 0 || nx >= GRID_COLS || ny < 0 || ny >= GRID_ROWS) continue;
      if (grid[ny][nx] === 1 || closed[ny][nx]) continue;

      const pd = inDir[cur.y][cur.x];
      const turnCost = pd && (pd.x !== 0 || pd.y !== 0) && (pd.x !== d.x || pd.y !== d.y) ? 2.5 : 0;
      const clearance = distField[ny][nx];
      const safetyPenalty = clearance < 3 ? (3 - clearance) * (3 - clearance) * 0.45 : 0;
      const ng = gScore[cur.y][cur.x] + 1 + turnCost + safetyPenalty;

      if (ng < gScore[ny][nx]) {
        gScore[ny][nx] = ng;
        parent[ny][nx] = cur;
        inDir[ny][nx] = { x: d.x, y: d.y };
        heap.push(nx, ny, ng + h({ x: nx, y: ny }, endGrid));
      }
    }
  }

  if (!found) {
    return { waypoints: [startWorld, endWorld], rawAstarPath: [], reachable: false };
  }

  const rawGridPath: GridCoord[] = [];
  let node: GridCoord | null = found;
  while (node) {
    rawGridPath.unshift(node);
    node = parent[node.y][node.x];
  }

  const simplifiedGrid = simplifyByLineOfSight(grid, rawGridPath);
  const worldWaypoints: WorldPoint[] = simplifiedGrid.map((g, idx) => {
    if (idx === 0) return { ...startWorld };
    if (idx === simplifiedGrid.length - 1) return { ...endWorld };
    return gridToWorld(g);
  });

  return {
    waypoints: worldWaypoints,
    rawAstarPath: rawGridPath.map(gridToWorld),
    reachable: true,
  };
}
