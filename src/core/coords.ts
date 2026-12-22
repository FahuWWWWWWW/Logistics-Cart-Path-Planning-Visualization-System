import { GridCoord, WorldPoint } from '../types';
import { CELL_SIZE_M, FIELD_SIZE_M, GRID_COLS, GRID_ROWS } from './constants';

// ==================== 唯一坐标投影与数学边界 ====================

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** 归一化到 (-π, π] */
export function wrapRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

/** 归一化到 (-180, 180] */
export function wrapDeg(deg: number): number {
  let d = deg;
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  return d;
}

export function dist2d(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return Math.hypot(dx, dy);
}

/**
 * 格点坐标 -> 物理世界右手坐标 (m)
 * 严格遵循约定：world_x_m = gx * 0.05, world_y_m = (48 - gy) * 0.05
 */
export function gridToWorld(g: GridCoord): WorldPoint {
  return {
    x: Number((g.x * CELL_SIZE_M).toFixed(4)),
    y: Number(((GRID_ROWS - g.y) * CELL_SIZE_M).toFixed(4)),
  };
}

/** 物理世界坐标 (m) -> 最近整数格点坐标 (0..47) */
export function worldToGrid(w: WorldPoint): GridCoord {
  return {
    x: clamp(Math.round(w.x / CELL_SIZE_M), 0, GRID_COLS - 1),
    y: clamp(Math.round(GRID_ROWS - w.y / CELL_SIZE_M), 0, GRID_ROWS - 1),
  };
}

/** 物理世界坐标 (m) -> 连续浮点格坐标 */
export function worldToGridFloat(w: WorldPoint): { gx: number; gy: number } {
  return {
    gx: w.x / CELL_SIZE_M,
    gy: GRID_ROWS - w.y / CELL_SIZE_M,
  };
}

/**
 * 物理世界坐标 (m) -> Canvas 逻辑像素坐标 (px)
 * 仅在 Canvas 渲染边界执行唯一一次 Y 轴翻转
 */
export function worldToCanvas(
  w: WorldPoint,
  canvasWidth: number,
  canvasHeight: number
): { px: number; py: number } {
  return {
    px: (w.x / FIELD_SIZE_M) * canvasWidth,
    py: ((FIELD_SIZE_M - w.y) / FIELD_SIZE_M) * canvasHeight,
  };
}

/** Canvas 逻辑像素坐标 (px) -> 物理世界坐标 (m) */
export function canvasToWorld(
  px: number,
  py: number,
  canvasWidth: number,
  canvasHeight: number
): WorldPoint {
  return {
    x: clamp((px / canvasWidth) * FIELD_SIZE_M, 0, FIELD_SIZE_M),
    y: clamp(FIELD_SIZE_M - (py / canvasHeight) * FIELD_SIZE_M, 0, FIELD_SIZE_M),
  };
}

/** 保留固定小数位，避免浮点噪声 */
export function roundM(v: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}
