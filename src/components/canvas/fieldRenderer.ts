import {
  BuiltSegmentTrajectory,
  CanvasLayerVisibility,
  DynamicObstacle,
  ParkingId,
  RouteSegmentConfig,
  SegmentCollisionReport,
  StationId,
  TelemetryState,
  TopoEdgeId,
  WorldPoint,
} from '../../types';
import {
  CAR_HALF_M,
  CAR_SIZE_M,
  CELL_SIZE_M,
  EffectiveStartPose,
  FIELD_SIZE_M,
  getStartYawDeg,
  GRID_COLS,
  GRID_ROWS,
  PARKING_BOXES,
  STATION_META,
  TOPO_EDGES,
  TOPO_NODES,
  WORLD_ZONES,
} from '../../core/constants';
import { degToRad, radToDeg, worldToCanvas, wrapRad } from '../../core/coords';
import { isSafeRotationPoint, velocityToColor } from '../../core/trajectory';
import { cteToHeatmapColor, RecordedCarPose, TelemetryAnalysisReport } from '../../core/telemetryAnalysis';
import { PlaybackPose } from '../../hooks/usePlayback';
import { ScaraActionsManifest } from '../../core/scaraManifest';
import { resolveSegmentScaraAction } from '../../core/missionPlaybook';
import { buildCyqmGrid5x5Cells } from '../../core/cyqmLidar';
import { LidarCanvasOverlay } from '../../hooks/useLidarScanUi';

export type StartPoseInteractionState = 'none' | 'hover-body' | 'hover-rot' | 'drag-body' | 'drag-rot';

export interface StartPoseRotHandle {
  point: WorldPoint;
  isRear: boolean;
}

/** 发车车体旋转手柄的世界坐标（优先车头正前方 235mm；若紧贴场地外墙如 P2 朝左 180°，自动切换至车尾内侧避免探出画布） */
export function getStartPoseRotHandle(pose: EffectiveStartPose): StartPoseRotHandle {
  const distM = CAR_HALF_M + 0.085;
  const margin = 0.08;
  const fx = pose.x + Math.cos(pose.yawRad) * distM;
  const fy = pose.y + Math.sin(pose.yawRad) * distM;
  if (fx >= margin && fx <= FIELD_SIZE_M - margin && fy >= margin && fy <= FIELD_SIZE_M - margin) {
    return { point: { x: fx, y: fy }, isRear: false };
  }
  return {
    point: {
      x: pose.x - Math.cos(pose.yawRad) * distM,
      y: pose.y - Math.sin(pose.yawRad) * distM,
    },
    isRear: true,
  };
}

export interface FieldRenderParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  theme: 'light' | 'dark';
  startParking: ParkingId;
  effectiveStartPose?: EffectiveStartPose;
  startPoseToolActive?: boolean;
  startPoseInteraction?: StartPoseInteractionState;
  qrBoardYGrid: number;
  stations: Record<StationId, WorldPoint>;
  obstacles: DynamicObstacle[];
  occupancyGrid: number[][];
  blockedEdgeSet: Set<TopoEdgeId>;
  hoveredEdgeId: TopoEdgeId | null;
  segments: RouteSegmentConfig[];
  selectedSegmentIndex: number;
  trajectories: BuiltSegmentTrajectory[];
  ghostTrajectories?: BuiltSegmentTrajectory[] | null;
  collisionReports: SegmentCollisionReport[];
  layers: CanvasLayerVisibility;
  playbackPose: PlaybackPose | null;
  recordedPose?: RecordedCarPose | null;
  telemetry: TelemetryState;
  telemetryTrail: WorldPoint[];
  telemetryAnalysis?: TelemetryAnalysisReport | null;
  hoveredWaypoint: { segIdx: number; wpIdx: number } | null;
  draggingWaypoint: { segIdx: number; wpIdx: number } | null;
  animPhase?: number; // 0..1 轨迹流动光粒相位
  scaraManifest?: ScaraActionsManifest | null;
  scaraAllowFallback?: boolean;
  lidarOverlay?: LidarCanvasOverlay | null;
}

interface CanvasPalette {
  bg: string;
  fieldSurface: string;
  border: string;
  minorGrid: string;
  majorGrid: string;
  axisText: string;
  tableFill: string;
  tableStroke: string;
  tableHatch: string;
  tableText: string;
  nogoFill: string;
  nogoStroke: string;
  qrFill: string;
  qrStroke: string;
  parkingActiveFill: string;
  parkingActiveStroke: string;
  parkingIdleFill: string;
  parkingIdleStroke: string;
  dilationFill: string;
  safeRotZoneFill: string;
  rotArcHalo: string;
  rotArcAccent: string;
  topoOpenFill: string;
  topoOpenHover: string;
  topoBlockedFill: string;
  topoBlockedStroke: string;
  topoNodeBg: string;
  topoNodeStroke: string;
  topoNodeText: string;
  envelopeFill: string;
  collisionFill: string;
  collisionStroke: string;
  carBody: string;
  carStroke: string;
  carHeading: string;
  wheelNeutral: string;
  realCarBody: string;
  realCarStroke: string;
  labelOutline: string;
  textPrimary: string;
}

const LIGHT_PALETTE: CanvasPalette = {
  bg: '#f2e8d5',
  fieldSurface: '#f2e8d5',
  border: '#1a1a1a',
  minorGrid: 'rgba(26, 26, 26, 0.10)',
  majorGrid: 'rgba(26, 26, 26, 0.28)',
  axisText: '#1a1a1a',
  tableFill: '#e6d8be',
  tableStroke: '#1a1a1a',
  tableHatch: 'rgba(26, 26, 26, 0.22)',
  tableText: '#1a1a1a',
  nogoFill: 'rgba(204, 0, 0, 0.16)',
  nogoStroke: '#cc0000',
  qrFill: 'rgba(212, 168, 67, 0.24)',
  qrStroke: '#1a1a1a',
  parkingActiveFill: 'rgba(204, 0, 0, 0.18)',
  parkingActiveStroke: '#cc0000',
  parkingIdleFill: '#e6d8be',
  parkingIdleStroke: '#1a1a1a',
  dilationFill: 'rgba(212, 168, 67, 0.25)',
  safeRotZoneFill: 'rgba(212, 168, 67, 0.22)',
  rotArcHalo: 'rgba(204, 0, 0, 0.30)',
  rotArcAccent: '#cc0000',
  topoOpenFill: 'rgba(26, 26, 26, 0.04)',
  topoOpenHover: 'rgba(212, 168, 67, 0.36)',
  topoBlockedFill: 'rgba(204, 0, 0, 0.28)',
  topoBlockedStroke: '#cc0000',
  topoNodeBg: '#f2e8d5',
  topoNodeStroke: '#1a1a1a',
  topoNodeText: '#1a1a1a',
  envelopeFill: 'rgba(26, 26, 26, 0.08)',
  collisionFill: 'rgba(204, 0, 0, 0.32)',
  collisionStroke: '#cc0000',
  carBody: 'rgba(204, 0, 0, 0.18)',
  carStroke: '#1a1a1a',
  carHeading: '#cc0000',
  wheelNeutral: '#1a1a1a',
  realCarBody: 'rgba(212, 168, 67, 0.35)',
  realCarStroke: '#1a1a1a',
  labelOutline: '#f2e8d5',
  textPrimary: '#1a1a1a',
};

const DARK_PALETTE: CanvasPalette = {
  bg: '#1a1a1a',
  fieldSurface: '#1a1a1a',
  border: '#f2e8d5',
  minorGrid: 'rgba(242, 232, 213, 0.08)',
  majorGrid: 'rgba(242, 232, 213, 0.24)',
  axisText: '#d4a843',
  tableFill: '#262626',
  tableStroke: '#f2e8d5',
  tableHatch: 'rgba(242, 232, 213, 0.16)',
  tableText: '#f2e8d5',
  nogoFill: 'rgba(204, 0, 0, 0.24)',
  nogoStroke: '#cc0000',
  qrFill: 'rgba(212, 168, 67, 0.18)',
  qrStroke: '#d4a843',
  parkingActiveFill: 'rgba(204, 0, 0, 0.26)',
  parkingActiveStroke: '#cc0000',
  parkingIdleFill: '#242424',
  parkingIdleStroke: 'rgba(242, 232, 213, 0.45)',
  dilationFill: 'rgba(212, 168, 67, 0.18)',
  safeRotZoneFill: 'rgba(212, 168, 67, 0.16)',
  rotArcHalo: 'rgba(204, 0, 0, 0.36)',
  rotArcAccent: '#cc0000',
  topoOpenFill: 'rgba(242, 232, 213, 0.04)',
  topoOpenHover: 'rgba(212, 168, 67, 0.26)',
  topoBlockedFill: 'rgba(204, 0, 0, 0.32)',
  topoBlockedStroke: '#cc0000',
  topoNodeBg: '#1a1a1a',
  topoNodeStroke: '#f2e8d5',
  topoNodeText: '#f2e8d5',
  envelopeFill: 'rgba(242, 232, 213, 0.09)',
  collisionFill: 'rgba(204, 0, 0, 0.34)',
  collisionStroke: '#cc0000',
  carBody: 'rgba(204, 0, 0, 0.28)',
  carStroke: '#f2e8d5',
  carHeading: '#d4a843',
  wheelNeutral: '#f2e8d5',
  realCarBody: 'rgba(212, 168, 67, 0.30)',
  realCarStroke: '#d4a843',
  labelOutline: '#1a1a1a',
  textPrimary: '#f2e8d5',
};

function drawOutlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fill: string,
  outline: string,
  font: string,
  align: CanvasTextAlign = 'center',
  baseline: CanvasTextBaseline = 'middle'
) {
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;

  // 底层统一画布安全边界夹紧：任何标签靠左右/上下边缘自动内收，彻底杜绝文字被画布边缘裁断
  const tr = ctx.getTransform();
  const scaleX = Math.abs(tr.a) > 0.01 ? Math.abs(tr.a) : 1;
  const scaleY = Math.abs(tr.d) > 0.01 ? Math.abs(tr.d) : 1;
  const canvasW = ctx.canvas.width / scaleX;
  const canvasH = ctx.canvas.height / scaleY;
  const marginX = 8;
  const marginY = 10;
  const textW = ctx.measureText(text).width;

  let drawX = x;
  if (align === 'center') {
    drawX = Math.max(marginX + textW / 2, Math.min(canvasW - marginX - textW / 2, x));
  } else if (align === 'left' || align === 'start') {
    drawX = Math.max(marginX, Math.min(canvasW - marginX - textW, x));
  } else if (align === 'right' || align === 'end') {
    drawX = Math.max(marginX + textW, Math.min(canvasW - marginX, x));
  }
  const drawY = Math.max(marginY, Math.min(canvasH - marginY, y));

  ctx.strokeStyle = outline;
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.strokeText(text, drawX, drawY);
  ctx.fillStyle = fill;
  ctx.fillText(text, drawX, drawY);
}

function drawRotatedCar(
  ctx: CanvasRenderingContext2D,
  xM: number,
  yM: number,
  yawRad: number,
  w: number,
  h: number,
  pal: CanvasPalette,
  opts: {
    isReal?: boolean;
    wheelRpm?: [number, number, number, number];
    label?: string;
  }
) {
  const { px, py } = worldToCanvas({ x: xM, y: yM }, w, h);
  const pxPerM = w / FIELD_SIZE_M;
  const carPx = CAR_SIZE_M * pxPerM;
  const halfPx = carPx * 0.5;

  ctx.save();
  ctx.translate(px, py);
  // 物理右手系 +Yaw 逆时针 -> Canvas Y 向下旋转角为 -yawRad
  ctx.rotate(-yawRad);

  // 车体阴影与主体（300×300mm 精确比例）
  ctx.fillStyle = opts.isReal ? pal.realCarBody : pal.carBody;
  ctx.strokeStyle = opts.isReal ? pal.realCarStroke : pal.carStroke;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-halfPx, -halfPx, carPx, carPx, 4);
  ctx.fill();
  ctx.stroke();

  // 4 个麦轮（车体局部：+X 向前、+Y 在车体左侧即 Canvas -Y）
  const wheelW = carPx * 0.24;
  const wheelH = carPx * 0.12;
  const wx = halfPx * 0.62;
  const wy = halfPx * 0.78;
  const wheelDefs = [
    { x: wx, y: -wy, rpm: opts.wheelRpm?.[0] ?? 0 },  // FL
    { x: wx, y: wy, rpm: opts.wheelRpm?.[1] ?? 0 },   // FR
    { x: -wx, y: -wy, rpm: opts.wheelRpm?.[2] ?? 0 }, // RL
    { x: -wx, y: wy, rpm: opts.wheelRpm?.[3] ?? 0 },  // RR
  ];

  for (const wh of wheelDefs) {
    const wheelColor = wh.rpm > 5 ? '#10b981' : wh.rpm < -5 ? '#f43f5e' : pal.wheelNeutral;
    ctx.fillStyle = wheelColor;
    ctx.beginPath();
    ctx.roundRect(wh.x - wheelW / 2, wh.y - wheelH / 2, wheelW, wheelH, 2);
    ctx.fill();

    // 麦轮实时转速矢量条（直观呈现直行/斜移/原地差速旋转）
    if (Math.abs(wh.rpm) > 8) {
      const vecLen = Math.min(carPx * 0.34, (Math.abs(wh.rpm) / 220) * carPx * 0.34);
      const dir = Math.sign(wh.rpm);
      ctx.strokeStyle = wheelColor;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(wh.x, wh.y);
      ctx.lineTo(wh.x + dir * vecLen, wh.y);
      ctx.stroke();
    }
  }

  // 实车附加前方航向光锥
  if (opts.isReal) {
    ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
    ctx.beginPath();
    ctx.moveTo(halfPx * 0.7, 0);
    ctx.lineTo(halfPx * 1.9, -halfPx * 0.55);
    ctx.lineTo(halfPx * 1.9, halfPx * 0.55);
    ctx.closePath();
    ctx.fill();
  }

  // 车头朝向箭头（指向局部 +X）
  ctx.strokeStyle = opts.isReal ? pal.realCarStroke : pal.carHeading;
  ctx.fillStyle = opts.isReal ? pal.realCarStroke : pal.carHeading;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-halfPx * 0.25, 0);
  ctx.lineTo(halfPx * 0.85, 0);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(halfPx * 0.96, 0);
  ctx.lineTo(halfPx * 0.56, -halfPx * 0.28);
  ctx.lineTo(halfPx * 0.56, halfPx * 0.28);
  ctx.closePath();
  ctx.fill();

  ctx.restore();

  if (opts.label) {
    const labelFont = "600 10px 'JetBrains Mono', monospace";
    ctx.font = labelFont;
    const textW = ctx.measureText(opts.label).width;
    const clampedX = Math.max(textW / 2 + 6, Math.min(w - textW / 2 - 6, px));
    const clampedY = Math.max(12, Math.min(h - 12, py - halfPx - 9));
    drawOutlinedText(
      ctx,
      opts.label,
      clampedX,
      clampedY,
      opts.isReal ? pal.realCarStroke : pal.carStroke,
      pal.labelOutline,
      labelFont
    );
  }
}

// 缓存 96×96 安全旋转区布尔掩码（2.5cm 分辨率），避免拖拽/回放时重复计算
const SAFE_ROT_GRID_N = 96;
let cachedSafeRotKey = '';
let cachedSafeRotMask: Uint8Array | null = null;

function getSafeRotMask(obstacles: DynamicObstacle[]): Uint8Array {
  const key = obstacles.map((o) => `${o.x.toFixed(3)},${o.y.toFixed(3)},${o.diameterM}`).join('|');
  if (cachedSafeRotMask && cachedSafeRotKey === key) {
    return cachedSafeRotMask;
  }
  const mask = new Uint8Array(SAFE_ROT_GRID_N * SAFE_ROT_GRID_N);
  const stepM = FIELD_SIZE_M / SAFE_ROT_GRID_N;
  for (let row = 0; row < SAFE_ROT_GRID_N; row++) {
    const wy = FIELD_SIZE_M - (row + 0.5) * stepM;
    for (let col = 0; col < SAFE_ROT_GRID_N; col++) {
      const wx = (col + 0.5) * stepM;
      if (isSafeRotationPoint(wx, wy, obstacles)) {
        mask[row * SAFE_ROT_GRID_N + col] = 1;
      }
    }
  }
  cachedSafeRotKey = key;
  cachedSafeRotMask = mask;
  return mask;
}

export function renderFieldCanvas(params: FieldRenderParams): void {
  const {
    ctx,
    width: w,
    height: h,
    dpr,
    theme,
    startParking,
    effectiveStartPose,
    startPoseToolActive = false,
    startPoseInteraction = 'none',
    qrBoardYGrid,
    stations,
    obstacles,
    occupancyGrid,
    blockedEdgeSet,
    hoveredEdgeId,
    segments,
    selectedSegmentIndex,
    trajectories,
    collisionReports,
    layers,
    playbackPose,
    recordedPose = null,
    telemetry,
    telemetryTrail,
    telemetryAnalysis = null,
    hoveredWaypoint,
    draggingWaypoint,
    animPhase = 0,
    scaraManifest = null,
    scaraAllowFallback = true,
    lidarOverlay = null,
  } = params;

  const pal = theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
  const pxPerM = w / FIELD_SIZE_M;
  const cellPx = w / GRID_COLS;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // 1. 场地底板
  ctx.fillStyle = pal.fieldSurface;
  ctx.fillRect(0, 0, w, h);

  // 2. 膨胀安全区叠加图层（可选）
  if (layers.showDilation) {
    ctx.fillStyle = pal.dilationFill;
    for (let gy = 0; gy < GRID_ROWS; gy++) {
      for (let gx = 0; gx < GRID_COLS; gx++) {
        if (occupancyGrid[gy]?.[gx] === 1) {
          ctx.fillRect(gx * cellPx, gy * cellPx, cellPx + 0.5, cellPx + 0.5);
        }
      }
    }
  }

  // 2b. 安全旋转区底色图层（净空 >= 218mm，允许 300×300mm 车体 360° 边走边转）
  if (layers.showSafeRotZone) {
    const mask = getSafeRotMask(obstacles);
    const subCellPx = w / SAFE_ROT_GRID_N;
    ctx.fillStyle = pal.safeRotZoneFill;
    for (let row = 0; row < SAFE_ROT_GRID_N; row++) {
      const py = row * subCellPx;
      let col = 0;
      while (col < SAFE_ROT_GRID_N) {
        if (mask[row * SAFE_ROT_GRID_N + col] === 1) {
          const startCol = col;
          while (col < SAFE_ROT_GRID_N && mask[row * SAFE_ROT_GRID_N + col] === 1) col++;
          ctx.fillRect(startCol * subCellPx, py, (col - startCol) * subCellPx + 0.5, subCellPx + 0.5);
        } else {
          col++;
        }
      }
    }
  }

  // 3. 物理网格（50mm 细格 + 0.40m / 0.50m 主标尺）
  ctx.strokeStyle = pal.minorGrid;
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  for (let i = 1; i < GRID_COLS; i++) {
    const x = i * cellPx;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let i = 1; i < GRID_ROWS; i++) {
    const y = i * cellPx;
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();

  ctx.strokeStyle = pal.majorGrid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let m = 0.4; m < FIELD_SIZE_M - 0.01; m += 0.4) {
    const p = worldToCanvas({ x: m, y: m }, w, h);
    ctx.moveTo(p.px, 0);
    ctx.lineTo(p.px, h);
    ctx.moveTo(0, p.py);
    ctx.lineTo(w, p.py);
  }
  ctx.stroke();

  // 0.40m 精密 CAD 交点微十字准星
  ctx.strokeStyle = theme === 'dark' ? 'rgba(255, 255, 255, 0.24)' : 'rgba(15, 23, 42, 0.20)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  for (let mx = 0.4; mx < FIELD_SIZE_M - 0.01; mx += 0.4) {
    for (let my = 0.4; my < FIELD_SIZE_M - 0.01; my += 0.4) {
      const cp = worldToCanvas({ x: mx, y: my }, w, h);
      ctx.moveTo(cp.px - 3, cp.py);
      ctx.lineTo(cp.px + 3, cp.py);
      ctx.moveTo(cp.px, cp.py - 3);
      ctx.lineTo(cp.px, cp.py + 3);
    }
  }
  ctx.stroke();

  // 4. 固定场地区域（加工台、功能禁入区、二维码区）
  for (const z of WORLD_ZONES) {
    const tl = worldToCanvas({ x: z.xMin, y: z.yMax }, w, h);
    const br = worldToCanvas({ x: z.xMax, y: z.yMin }, w, h);
    const zw = br.px - tl.px;
    const zh = br.py - tl.py;

    if (z.kind === 'table') {
      ctx.fillStyle = pal.tableFill;
      ctx.fillRect(tl.px, tl.py, zw, zh);

      // 斜线纹理
      ctx.save();
      ctx.beginPath();
      ctx.rect(tl.px, tl.py, zw, zh);
      ctx.clip();
      ctx.strokeStyle = pal.tableHatch;
      ctx.lineWidth = 1;
      for (let off = -zh; off < zw + zh; off += 10) {
        ctx.beginPath();
        ctx.moveTo(tl.px + off, tl.py);
        ctx.lineTo(tl.px + off - zh, tl.py + zh);
        ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = pal.tableStroke;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(tl.px, tl.py, zw, zh);

      drawOutlinedText(
        ctx,
        z.label,
        tl.px + zw / 2,
        tl.py + zh / 2,
        pal.tableText,
        pal.labelOutline,
        "700 12px 'Smiley Sans', 'Archivo Black', sans-serif"
      );
    } else if (z.kind === 'nogo') {
      ctx.fillStyle = pal.nogoFill;
      ctx.fillRect(tl.px, tl.py, zw, zh);
      ctx.strokeStyle = pal.nogoStroke;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(tl.px, tl.py, zw, zh);

      // 原料区 Ø300mm 电动转盘（2027 国赛图 1：伸入场地 80mm 至 x=2.320，圆心 (2.47, materialY) 随 1100~1300mm 随机联动）
      if (z.id === 'material') {
        const matY = stations.material.y;
        const c = worldToCanvas({ x: 2.47, y: matY }, w, h);
        const rPx = 0.15 * pxPerM;
        ctx.save();
        ctx.beginPath();
        ctx.rect(tl.px, tl.py, zw, zh);
        ctx.clip();
        ctx.beginPath();
        ctx.arc(c.px, c.py, rPx, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(236, 72, 153, 0.14)';
        ctx.fill();
        ctx.strokeStyle = pal.nogoStroke;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        // 120° 均匀分布的 3 个 Ø50 物料槽示意（Ø200 节圆）
        for (let k = 0; k < 3; k++) {
          const ang = Math.PI + (k * 2 * Math.PI) / 3;
          const sx = 2.47 + 0.10 * Math.cos(ang);
          const sy = matY + 0.10 * Math.sin(ang);
          const sp = worldToCanvas({ x: sx, y: sy }, w, h);
          ctx.beginPath();
          ctx.arc(sp.px, sp.py, 0.025 * pxPerM, 0, Math.PI * 2);
          ctx.strokeStyle = pal.nogoStroke;
          ctx.lineWidth = 1.1;
          ctx.stroke();
        }
        ctx.restore();
      } else if (z.id === 'tempStorage') {
        const tsCenterY = (z.yMin + z.yMax) * 0.5;
        for (const rx of [1.05, 1.20, 1.35]) {
          const rp = worldToCanvas({ x: rx, y: tsCenterY }, w, h);
          ctx.beginPath();
          ctx.arc(rp.px, rp.py, 0.032 * pxPerM, 0, Math.PI * 2);
          ctx.strokeStyle = pal.nogoStroke;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      } else if (z.id === 'roughProcess') {
        const rpCenterY = (z.yMin + z.yMax) * 0.5;
        for (const dy of [-0.15, 0, 0.15]) {
          const rp = worldToCanvas({ x: 0.075, y: rpCenterY + dy }, w, h);
          ctx.beginPath();
          ctx.arc(rp.px, rp.py, 0.032 * pxPerM, 0, Math.PI * 2);
          ctx.strokeStyle = pal.nogoStroke;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }

      // 粗加工区（左墙）与原料区（右墙）文字靠边内对齐，彻底避免左右贴墙被画布裁字
      const labelAlign: CanvasTextAlign =
        z.id === 'roughProcess' ? 'left' : z.id === 'material' ? 'right' : 'center';
      const labelX =
        z.id === 'roughProcess' ? 4 : z.id === 'material' ? w - 4 : tl.px + zw / 2;
      const labelY = z.id === 'roughProcess' || z.id === 'material' ? tl.py + 12 : tl.py + zh / 2;
      drawOutlinedText(
        ctx,
        z.label,
        labelX,
        labelY,
        pal.nogoStroke,
        pal.labelOutline,
        "700 11px 'Smiley Sans', 'Archivo Black', sans-serif",
        labelAlign
      );
    }
  }

  // 底墙实体二维码板物理指示条（中心 X = qrBoardYGrid * 0.05，默认 1.20m）
  {
    const qrWorldX = qrBoardYGrid * CELL_SIZE_M;
    const qrTl = worldToCanvas({ x: qrWorldX - 0.10, y: 0.06 }, w, h);
    const qrBr = worldToCanvas({ x: qrWorldX + 0.10, y: 0.00 }, w, h);
    ctx.fillStyle = pal.qrStroke;
    ctx.fillRect(qrTl.px, qrTl.py, qrBr.px - qrTl.px, qrBr.py - qrTl.py);

    drawOutlinedText(
      ctx,
      'QR板',
      (qrTl.px + qrBr.px) / 2,
      qrTl.py - 10,
      pal.qrStroke,
      pal.labelOutline,
      "700 10px 'JetBrains Mono', monospace"
    );
  }

  // 5. 启停区 1 / 2（300×300mm 精确框：右下 P1 180°、左下 P2 180°）
  const parkingBoxes: { id: ParkingId; xMin: number; xMax: number; yMin: number; yMax: number; label: string }[] = [
    { id: 'parking1', xMin: 2.10, xMax: 2.40, yMin: 0.00, yMax: 0.30, label: 'P1' },
    { id: 'parking2', xMin: 0.00, xMax: 0.30, yMin: 0.00, yMax: 0.30, label: 'P2' },
  ];
  for (const pb of parkingBoxes) {
    const isActive = pb.id === startParking;
    const tl = worldToCanvas({ x: pb.xMin, y: pb.yMax }, w, h);
    const br = worldToCanvas({ x: pb.xMax, y: pb.yMin }, w, h);
    ctx.fillStyle = isActive ? pal.parkingActiveFill : pal.parkingIdleFill;
    ctx.fillRect(tl.px, tl.py, br.px - tl.px, br.py - tl.py);
    ctx.strokeStyle = isActive ? pal.parkingActiveStroke : pal.parkingIdleStroke;
    ctx.lineWidth = isActive ? 2 : 1.2;
    ctx.setLineDash(isActive ? [] : [4, 3]);
    ctx.strokeRect(tl.px, tl.py, br.px - tl.px, br.py - tl.py);
    ctx.setLineDash([]);

    const cx = (tl.px + br.px) / 2;
    const cy = (tl.py + br.py) / 2;
    drawOutlinedText(
      ctx,
      `${pb.label}·${getStartYawDeg(pb.id)}°`,
      cx,
      cy,
      isActive ? pal.parkingActiveStroke : pal.axisText,
      pal.labelOutline,
      "700 10px 'JetBrains Mono', monospace"
    );
  }

  // 6. 9 节点 + 12 走廊拓扑图图层（可点击切换封锁）
  if (layers.showTopology) {
    for (const edge of TOPO_EDGES) {
      const isBlocked = blockedEdgeSet.has(edge.id);
      const isHovered = hoveredEdgeId === edge.id;
      const tl = worldToCanvas({ x: edge.rect.xMin, y: edge.rect.yMax }, w, h);
      const br = worldToCanvas({ x: edge.rect.xMax, y: edge.rect.yMin }, w, h);
      const ew = br.px - tl.px;
      const eh = br.py - tl.py;

      ctx.fillStyle = isBlocked
        ? pal.topoBlockedFill
        : isHovered
          ? pal.topoOpenHover
          : pal.topoOpenFill;
      ctx.fillRect(tl.px, tl.py, ew, eh);

      ctx.strokeStyle = isBlocked
        ? pal.topoBlockedStroke
        : isHovered
          ? pal.topoNodeStroke
          : 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = isBlocked || isHovered ? 1.5 : 0.8;
      ctx.setLineDash(isBlocked ? [4, 3] : [2, 3]);
      ctx.strokeRect(tl.px + 1, tl.py + 1, ew - 2, eh - 2);
      ctx.setLineDash([]);

      if (isBlocked) {
        // 封锁红叉
        ctx.strokeStyle = pal.topoBlockedStroke;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(tl.px + 6, tl.py + 6);
        ctx.lineTo(br.px - 6, br.py - 6);
        ctx.moveTo(br.px - 6, tl.py + 6);
        ctx.lineTo(tl.px + 6, br.py - 6);
        ctx.stroke();
      }

      drawOutlinedText(
        ctx,
        edge.id,
        (tl.px + br.px) / 2,
        (tl.py + br.py) / 2,
        isBlocked ? pal.topoBlockedStroke : pal.topoNodeText,
        pal.labelOutline,
        "600 10px 'JetBrains Mono', monospace"
      );
    }

    // 9 路口节点 A~I
    for (const node of TOPO_NODES) {
      const p = worldToCanvas({ x: node.x, y: node.y }, w, h);
      ctx.beginPath();
      ctx.arc(p.px, p.py, 9, 0, Math.PI * 2);
      ctx.fillStyle = pal.topoNodeBg;
      ctx.fill();
      ctx.strokeStyle = pal.topoNodeStroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = "700 10px 'JetBrains Mono', monospace";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = pal.topoNodeText;
      ctx.fillText(node.id, p.px, p.py + 0.5);
    }
  }

  // 7. 300×300mm 旋转车体扫掠包络带（针对当前选中段，可选）
  if (layers.showEnvelope) {
    const selTraj = trajectories[selectedSegmentIndex];
    if (selTraj && selTraj.valid) {
      const carPx = CAR_SIZE_M * pxPerM;
      ctx.fillStyle = pal.envelopeFill;
      const step = Math.max(1, Math.floor(selTraj.samples.length / 80));
      for (let i = 0; i < selTraj.samples.length; i += step) {
        const s = selTraj.samples[i];
        const p = worldToCanvas({ x: s.x, y: s.y }, w, h);
        ctx.save();
        ctx.translate(p.px, p.py);
        ctx.rotate(-s.yawRad);
        ctx.fillRect(-carPx / 2, -carPx / 2, carPx, carPx);
        ctx.restore();
      }
    }
  }

  // 7.9 可选：多路线组 Ghost 半透明参照轨迹叠画（位于主轨迹下方，便于直观对比走线与圆角差异）
  if (params.ghostTrajectories && params.ghostTrajectories.length > 0) {
    ctx.save();
    ctx.strokeStyle = theme === 'dark' ? 'rgba(192, 132, 252, 0.58)' : 'rgba(124, 58, 237, 0.50)';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([7, 5]);
    for (const gTraj of params.ghostTrajectories) {
      if (!gTraj || !gTraj.valid || gTraj.samples.length < 2) continue;
      ctx.beginPath();
      for (let i = 0; i < gTraj.samples.length; i++) {
        const p = worldToCanvas(gTraj.samples[i], w, h);
        if (i === 0) ctx.moveTo(p.px, p.py);
        else ctx.lineTo(p.px, p.py);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // 8. 轨迹绘制（先画非选中段，再高亮画当前选中段）
  const drawOrder = segments
    .map((_, idx) => idx)
    .filter((i) => i !== selectedSegmentIndex);
  drawOrder.push(selectedSegmentIndex);

  for (const idx of drawOrder) {
    const seg = segments[idx];
    const traj = trajectories[idx];
    if (!seg || !traj || !traj.valid || traj.samples.length < 2) continue;
    const isSelected = idx === selectedSegmentIndex;

    // 可选：A* 原始格点虚线参考
    if (layers.showRawAstar && isSelected && seg.rawAstarPath && seg.rawAstarPath.length > 1) {
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      seg.rawAstarPath.forEach((pt, pi) => {
        const p = worldToCanvas(pt, w, h);
        if (pi === 0) ctx.moveTo(p.px, p.py);
        else ctx.lineTo(p.px, p.py);
      });
      ctx.stroke();
      ctx.restore();
    }

    // 稀疏控制折线（仅选中段显示虚线控制骨架）
    if (isSelected && seg.waypoints.length >= 2) {
      ctx.save();
      ctx.strokeStyle = theme === 'dark' ? 'rgba(226, 232, 240, 0.28)' : 'rgba(15, 23, 42, 0.22)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      seg.waypoints.forEach((wp, wi) => {
        const p = worldToCanvas(wp, w, h);
        if (wi === 0) ctx.moveTo(p.px, p.py);
        else ctx.lineTo(p.px, p.py);
      });
      ctx.stroke();
      ctx.restore();
    }

    // 物理贝塞尔重采样轨迹
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 先叠加「安全区局部旋转」紫色外晕高亮（肉眼一目了然确认窄道内 0 旋转）
    const rotSpans: { start: number; end: number }[] = [];
    {
      let sIdx = -1;
      for (let i = 0; i < traj.samples.length; i++) {
        if (traj.samples[i].isRotating) {
          if (sIdx === -1) sIdx = i;
        } else if (sIdx !== -1) {
          if (i - 1 > sIdx) rotSpans.push({ start: sIdx, end: i - 1 });
          sIdx = -1;
        }
      }
      if (sIdx !== -1 && traj.samples.length - 1 > sIdx) {
        rotSpans.push({ start: sIdx, end: traj.samples.length - 1 });
      }
    }

    if (rotSpans.length > 0) {
      ctx.save();
      ctx.strokeStyle = pal.rotArcHalo;
      ctx.globalAlpha = isSelected ? 1 : 0.35;
      ctx.lineWidth = isSelected ? 11 : 6;
      for (const sp of rotSpans) {
        ctx.beginPath();
        for (let i = sp.start; i <= sp.end; i++) {
          const p = worldToCanvas(traj.samples[i], w, h);
          if (i === sp.start) ctx.moveTo(p.px, p.py);
          else ctx.lineTo(p.px, p.py);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    if (layers.colorMode === 'velocity') {
      const vMax = Math.max(seg.maxVelMps, 0.15);
      ctx.globalAlpha = isSelected ? 1 : 0.30;
      ctx.lineWidth = isSelected ? 3.8 : 2.0;
      for (let i = 1; i < traj.samples.length; i++) {
        const a = worldToCanvas(traj.samples[i - 1], w, h);
        const b = worldToCanvas(traj.samples[i], w, h);
        ctx.strokeStyle = velocityToColor(traj.samples[i].vRef, vMax);
        ctx.beginPath();
        ctx.moveTo(a.px, a.py);
        ctx.lineTo(b.px, b.py);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else {
      // Crew Dragon 轨道聚焦绘制：未选中段压暗为冷银轨道线，选中段冰青外晕 + 高对比冷白核心主轨
      ctx.globalAlpha = 1;
      if (!isSelected) {
        ctx.strokeStyle = theme === 'dark' ? 'rgba(180, 198, 220, 0.24)' : 'rgba(15, 23, 42, 0.22)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        traj.samples.forEach((pt, pi) => {
          const p = worldToCanvas(pt, w, h);
          if (pi === 0) ctx.moveTo(p.px, p.py);
          else ctx.lineTo(p.px, p.py);
        });
        ctx.stroke();
      } else {
        ctx.strokeStyle = theme === 'dark' ? 'rgba(56, 189, 248, 0.28)' : 'rgba(2, 132, 199, 0.20)';
        ctx.lineWidth = 7.5;
        ctx.beginPath();
        traj.samples.forEach((pt, pi) => {
          const p = worldToCanvas(pt, w, h);
          if (pi === 0) ctx.moveTo(p.px, p.py);
          else ctx.lineTo(p.px, p.py);
        });
        ctx.stroke();

        ctx.strokeStyle = theme === 'dark' ? '#f0f0fa' : '#0284c7';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        traj.samples.forEach((pt, pi) => {
          const p = worldToCanvas(pt, w, h);
          if (pi === 0) ctx.moveTo(p.px, p.py);
          else ctx.lineTo(p.px, p.py);
        });
        ctx.stroke();
      }
    }

    // 选中段旋转区起止锚点与转角标注（↻ / ↺ Δθ°）
    if (isSelected && rotSpans.length > 0) {
      for (const sp of rotSpans) {
        const pStart = worldToCanvas(traj.samples[sp.start], w, h);
        const pEnd = worldToCanvas(traj.samples[sp.end], w, h);
        const pMid = worldToCanvas(traj.samples[Math.floor((sp.start + sp.end) / 2)], w, h);
        const deltaDeg = Math.round(
          radToDeg(wrapRad(traj.samples[sp.end].yawRad - traj.samples[sp.start].yawRad))
        );

        for (const anchor of [pStart, pEnd]) {
          ctx.beginPath();
          ctx.arc(anchor.px, anchor.py, 4.2, 0, Math.PI * 2);
          ctx.fillStyle = theme === 'dark' ? '#0f172a' : '#ffffff';
          ctx.fill();
          ctx.strokeStyle = pal.rotArcAccent;
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        if (Math.abs(deltaDeg) >= 1) {
          const arrow = deltaDeg > 0 ? '↺' : '↻';
          drawOutlinedText(
            ctx,
            `边走边转 ${arrow}${deltaDeg > 0 ? '+' : ''}${deltaDeg}°`,
            pMid.px,
            pMid.py - 12,
            pal.rotArcAccent,
            pal.labelOutline,
            "700 10px 'JetBrains Mono', monospace"
          );
        }
      }
    }

    // 旋转允许点纯原地 C1 S 曲线转身点（Pivot Marker，如原料区退后 18cm 在 (2.00, 1.18) 或拐角顶点 180° 调头）
    if (traj.pivot) {
      const piv = traj.pivot;
      const pp = worldToCanvas({ x: piv.x, y: piv.y }, w, h);
      const pivDeg = Math.round(radToDeg(piv.deltaYawRad));
      const pivotColor = theme === 'dark' ? '#fbbf24' : '#d97706';
      const pivotFill = theme === 'dark' ? 'rgba(245, 158, 11, 0.24)' : 'rgba(245, 158, 11, 0.18)';

      ctx.save();
      ctx.globalAlpha = isSelected ? 1 : 0.4;
      // 外光环
      ctx.beginPath();
      ctx.arc(pp.px, pp.py, isSelected ? 14 : 9, 0, Math.PI * 2);
      ctx.fillStyle = pivotFill;
      ctx.fill();
      ctx.strokeStyle = pivotColor;
      ctx.lineWidth = isSelected ? 2.2 : 1.4;
      ctx.setLineDash([4, 2]);
      ctx.stroke();
      ctx.setLineDash([]);

      // 中心弯曲旋转图标
      ctx.beginPath();
      ctx.arc(pp.px, pp.py, isSelected ? 6.5 : 4.5, -Math.PI * 0.75, Math.PI * 0.65);
      ctx.strokeStyle = pivotColor;
      ctx.lineWidth = 2;
      ctx.stroke();

      if (isSelected) {
        const arrow = pivDeg >= 0 ? '↺' : '↻';
        const startSample = traj.samples[0];
        const distFromStartM = startSample
          ? Math.hypot(piv.x - startSample.x, piv.y - startSample.y)
          : 9;
        const isMaterialBackoffPivot =
          distFromStartM > 0.08 && distFromStartM <= 0.35 && piv.x >= 1.85 && Math.abs(piv.y - 1.2) < 0.25;
        const backCm = Math.round(distFromStartM * 100);
        const pivotText = isMaterialBackoffPivot
          ? `${Math.abs(pivDeg)}° 退${backCm}cm原地转 · ${piv.effectiveTimeS.toFixed(2)}s`
          : `原地转身 ${arrow}${pivDeg > 0 ? '+' : ''}${pivDeg}° · ${piv.effectiveTimeS.toFixed(2)}s`;

        // 若仿真小车正在该 Pivot 附近，将静态标注自动移到圆环下方，彻底避免与车体上方动态标叠压
        const carNearPivot =
          Boolean(playbackPose) &&
          Math.hypot((playbackPose?.x ?? -9) - piv.x, (playbackPose?.y ?? -9) - piv.y) < 0.28;
        const labelOffsetY = carNearPivot ? Math.max(28, CAR_HALF_M * pxPerM + 14) : -22;

        // 原料区退后 18cm 转身点位于 (2.00, 1.18)，紧邻右侧 F/M 节点与原料区红框：
        // 强制左移并右对齐到通道内侧，彻底避免与 F/M 圆标及原料区标签叠压
        let labelAlign: CanvasTextAlign = 'center';
        let labelX = pp.px;
        if (isMaterialBackoffPivot) {
          labelAlign = 'right';
          labelX = Math.max(120, pp.px - 6);
        } else if (pp.px > w - 110) {
          labelAlign = 'right';
          labelX = Math.min(w - 8, pp.px + 14);
        } else if (pp.px < 110) {
          labelAlign = 'left';
          labelX = Math.max(8, pp.px - 14);
        }

        drawOutlinedText(
          ctx,
          pivotText,
          labelX,
          pp.py + labelOffsetY,
          pivotColor,
          pal.labelOutline,
          "700 10px 'JetBrains Mono', monospace",
          labelAlign
        );
      }
      ctx.restore();
    }

    // 选中段沿线方向小箭头（每 ~0.45m 画一个）
    if (isSelected) {
      let nextArrowS = 0.25;
      for (let i = 1; i < traj.samples.length - 1; i++) {
        const s = traj.samples[i];
        if (s.s >= nextArrowS) {
          nextArrowS += 0.45;
          const prev = traj.samples[i - 1];
          const p = worldToCanvas(s, w, h);
          const pPrev = worldToCanvas(prev, w, h);
          const ang = Math.atan2(p.py - pPrev.py, p.px - pPrev.px);
          ctx.save();
          ctx.translate(p.px, p.py);
          ctx.rotate(ang);
          ctx.fillStyle = theme === 'dark' ? '#f8fafc' : '#0f172a';
          ctx.beginPath();
          ctx.moveTo(5, 0);
          ctx.lineTo(-3.5, -3.5);
          ctx.lineTo(-3.5, 3.5);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }

      // 动态 HUD 轨迹流动光粒脉冲（3 颗沿弧长循环流动）
      if (traj.totalLengthM > 0.1 && animPhase > 0) {
        const pulseCount = 3;
        for (let k = 0; k < pulseCount; k++) {
          const targetS = ((animPhase + k / pulseCount) % 1) * traj.totalLengthM;
          const pt = traj.samples.find((s) => s.s >= targetS);
          if (!pt) continue;
          const pp = worldToCanvas(pt, w, h);
          ctx.save();
          ctx.beginPath();
          ctx.arc(pp.px, pp.py, 5.4, 0, Math.PI * 2);
          ctx.fillStyle = theme === 'dark' ? 'rgba(56, 189, 248, 0.34)' : 'rgba(2, 132, 199, 0.24)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(pp.px, pp.py, 2.2, 0, Math.PI * 2);
          ctx.fillStyle = theme === 'dark' ? '#ffffff' : '#0284c7';
          ctx.fill();
          ctx.restore();
        }
      }
    }
  }

  // 9. 实时旋转包络碰撞标红（始终显示最险碰擦点）
  collisionReports.forEach((rep, segIdx) => {
    if (rep.isSafe || !rep.worstSample) return;
    const isSel = segIdx === selectedSegmentIndex;
    ctx.globalAlpha = isSel ? 1 : 0.45;

    // 碰擦轨迹红点
    ctx.fillStyle = pal.collisionStroke;
    for (let i = 0; i < rep.collisionSamples.length; i += 2) {
      const cs = rep.collisionSamples[i];
      const p = worldToCanvas({ x: cs.x, y: cs.y }, w, h);
      ctx.beginPath();
      ctx.arc(p.px, p.py, isSel ? 3.5 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 最险点的 300×300mm 红色车体轮廓
    const worst = rep.worstSample;
    const wp = worldToCanvas({ x: worst.x, y: worst.y }, w, h);
    const carPx = CAR_SIZE_M * pxPerM;
    ctx.save();
    ctx.translate(wp.px, wp.py);
    ctx.rotate(-worst.yawRad);
    ctx.fillStyle = pal.collisionFill;
    ctx.strokeStyle = pal.collisionStroke;
    ctx.lineWidth = isSel ? 2 : 1.2;
    ctx.setLineDash([4, 2]);
    ctx.fillRect(-carPx / 2, -carPx / 2, carPx, carPx);
    ctx.strokeRect(-carPx / 2, -carPx / 2, carPx, carPx);
    ctx.setLineDash([]);
    ctx.restore();

    if (isSel) {
      drawOutlinedText(
        ctx,
        `碰擦 ${worst.blockerName} (${worst.clearanceMm.toFixed(0)}mm)`,
        wp.px,
        wp.py - carPx / 2 - 10,
        pal.collisionStroke,
        pal.labelOutline,
        "700 11px 'Smiley Sans', 'Archivo Black', sans-serif"
      );
    }
    ctx.globalAlpha = 1;
  });

  // 10. 动态 φ50mm 障碍物
  for (const obs of obstacles) {
    const p = worldToCanvas(obs, w, h);
    const rPx = Math.max(4, (obs.diameterM * 0.5) * pxPerM);

    // 150mm 车体半宽提示虚线圈
    ctx.beginPath();
    ctx.arc(p.px, p.py, (CAR_HALF_M + obs.diameterM * 0.5) * pxPerM, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.28)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 障碍实体
    ctx.beginPath();
    ctx.arc(p.px, p.py, rPx, 0, Math.PI * 2);
    ctx.fillStyle = '#ef4444';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // 11. 功能站点标记（构成主义硬派零圆角方章：P1/P2 墨黑 · M/RP/TS 宣传红 · QR 工业金）
  const stationInkStyle = (sid: StationId) => {
    if (sid === 'qrcode') {
      return { bg: '#d4a843', fg: '#1a1a1a', border: '#1a1a1a' };
    }
    if (sid === 'material' || sid === 'roughProcess' || sid === 'tempStorage') {
      return { bg: '#cc0000', fg: '#f2e8d5', border: theme === 'dark' ? '#f2e8d5' : '#1a1a1a' };
    }
    return {
      bg: theme === 'dark' ? '#f2e8d5' : '#1a1a1a',
      fg: theme === 'dark' ? '#1a1a1a' : '#f2e8d5',
      border: theme === 'dark' ? '#cc0000' : '#1a1a1a',
    };
  };

  (Object.keys(stations) as StationId[]).forEach((sid) => {
    const pt = stations[sid];
    const meta = STATION_META[sid];
    const p = worldToCanvas(pt, w, h);
    const st = stationInkStyle(sid);
    const isInactiveParking =
      (sid === 'parking1' && startParking !== 'parking1') ||
      (sid === 'parking2' && startParking !== 'parking2');

    ctx.globalAlpha = isInactiveParking ? 0.35 : 1;
    const box = 20;
    const x0 = p.px - box / 2;
    const y0 = p.py - box / 2;
    // 硬偏移版画阴影
    ctx.fillStyle = theme === 'dark' ? '#cc0000' : '#1a1a1a';
    ctx.fillRect(x0 + 2.5, y0 + 2.5, box, box);
    ctx.fillStyle = st.bg;
    ctx.fillRect(x0, y0, box, box);
    ctx.strokeStyle = st.border;
    ctx.lineWidth = 2;
    ctx.strokeRect(x0, y0, box, box);

    ctx.font = "900 9px 'JetBrains Mono', monospace";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = st.fg;
    ctx.fillText(meta.short, p.px, p.py + 0.5);
    ctx.globalAlpha = 1;
  });

  // 11.5 工作点终点 SCARA 动作组战术标签（原料区/粗加工区/暂存区 + 当前选中段终点）
  if (scaraManifest && scaraManifest.actions.length > 0) {
    const workStations = new Set<StationId>(['material', 'roughProcess', 'tempStorage']);
    const badgeByStation = new Map<
      string,
      { pt: WorldPoint; text: string; highlight: boolean }
    >();

    segments.forEach((seg, segIdx) => {
      const isSel = segIdx === selectedSegmentIndex;
      if (!isSel && !workStations.has(seg.toStation)) return;
      const match = resolveSegmentScaraAction(seg, scaraManifest, scaraAllowFallback);
      if (!match) return;
      const endPt = seg.waypoints[seg.waypoints.length - 1] ?? stations[seg.toStation];
      if (!endPt) return;

      const key = isSel ? `sel-${seg.toStation}` : seg.toStation;
      const existing = badgeByStation.get(seg.toStation);
      if (isSel) {
        badgeByStation.delete(seg.toStation);
      } else if (existing || badgeByStation.has(`sel-${seg.toStation}`)) {
        return;
      }

      const durStr = `${(match.action.estDurationMs / 1000).toFixed(1)}s`;
      badgeByStation.set(key, {
        pt: endPt,
        text: `${match.action.name} · ${durStr}`,
        highlight: isSel,
      });
    });

    ctx.save();
    ctx.font = "700 9.5px 'JetBrains Mono', monospace";
    ctx.textBaseline = 'middle';
    const activeDwellPt =
      playbackPose?.isDwelling ? { x: playbackPose.x, y: playbackPose.y } : null;
    badgeByStation.forEach(({ pt, text, highlight }) => {
      // 车体正在该工作点停顿作业时，隐藏静态重叠标签（由底部 SpaceX 播报胶囊与车顶极简倒计时接管）
      if (activeDwellPt && Math.hypot(activeDwellPt.x - pt.x, activeDwellPt.y - pt.y) < 0.25) {
        return;
      }
      const p = worldToCanvas(pt, w, h);
      const padX = 6;
      const boxH = 16;
      const textW = ctx.measureText(text).width;
      const boxW = textW + padX * 2;

      let bx = p.px - boxW / 2;
      let by = p.py - 28;
      if (by < 8) by = p.py + 14;
      if (bx < 8) bx = 8;
      if (bx + boxW > w - 8) bx = w - 8 - boxW;

      ctx.fillStyle =
        theme === 'dark'
          ? highlight
            ? 'rgba(8, 22, 34, 0.92)'
            : 'rgba(15, 23, 42, 0.78)'
          : highlight
            ? 'rgba(255, 255, 255, 0.96)'
            : 'rgba(248, 250, 252, 0.88)';
      ctx.strokeStyle = highlight ? '#22d3ee' : 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = highlight ? 1.4 : 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = highlight
        ? theme === 'dark'
          ? '#67e8f9'
          : '#0369a1'
        : theme === 'dark'
          ? '#94a3b8'
          : '#334155';
      ctx.textAlign = 'center';
      ctx.fillText(text, bx + boxW / 2, by + boxH / 2 + 0.5);
    });
    ctx.restore();
  }

  // 12. 选中段可拖拽稀疏拐点手柄
  const selSeg = segments[selectedSegmentIndex];
  if (selSeg) {
    selSeg.waypoints.forEach((wp, wi) => {
      const p = worldToCanvas(wp, w, h);
      const isEndpoint = wi === 0 || wi === selSeg.waypoints.length - 1;
      const isHover = hoveredWaypoint?.segIdx === selectedSegmentIndex && hoveredWaypoint.wpIdx === wi;
      const isDrag = draggingWaypoint?.segIdx === selectedSegmentIndex && draggingWaypoint.wpIdx === wi;
      const half = isDrag ? 7 : isHover ? 6.5 : isEndpoint ? 5 : 5.5;
      const wpAccent = isDrag || isHover ? '#d4a843' : '#cc0000';
      const wpStroke = theme === 'dark' ? '#f2e8d5' : '#1a1a1a';

      ctx.fillStyle = isDrag
        ? '#d4a843'
        : isEndpoint
          ? '#cc0000'
          : theme === 'dark'
            ? '#1a1a1a'
            : '#f2e8d5';
      ctx.fillRect(p.px - half, p.py - half, half * 2, half * 2);
      ctx.strokeStyle = isHover || isDrag ? '#d4a843' : wpStroke;
      ctx.lineWidth = 2.4;
      ctx.strokeRect(p.px - half, p.py - half, half * 2, half * 2);

      if (!isEndpoint) {
        drawOutlinedText(
          ctx,
          `W${wi}`,
          p.px,
          p.py - 12,
          wpAccent,
          pal.labelOutline,
          "900 9.5px 'JetBrains Mono', monospace"
        );
      }
    });
  }

  // 13. 实车遥测尾迹 / 录包 CTE 误差热力轨迹与最大偏差点高亮
  if (layers.showTelemetryTrail) {
    if (telemetryAnalysis && telemetryAnalysis.points.length > 1) {
      const pts = telemetryAnalysis.points;
      ctx.save();
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'round';
      for (let i = 1; i < pts.length; i++) {
        const a = worldToCanvas(pts[i - 1], w, h);
        const b = worldToCanvas(pts[i], w, h);
        ctx.strokeStyle = cteToHeatmapColor(Math.max(pts[i - 1].cteMm, pts[i].cteMm));
        ctx.beginPath();
        ctx.moveTo(a.px, a.py);
        ctx.lineTo(b.px, b.py);
        ctx.stroke();
      }

      // 最险横向偏差点（靶心圈 + 指向理想参考点的偏差连线 + 数值标注）
      if (telemetryAnalysis.worstPoint) {
        const wp = telemetryAnalysis.worstPoint;
        const pReal = worldToCanvas({ x: wp.x, y: wp.y }, w, h);
        const pRef = worldToCanvas({ x: wp.refX, y: wp.refY }, w, h);

        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(pReal.px, pReal.py);
        ctx.lineTo(pRef.px, pRef.py);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(pReal.px, pReal.py, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(244, 63, 94, 0.25)';
        ctx.fill();
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(pReal.px, pReal.py, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();

        drawOutlinedText(
          ctx,
          `MAX CTE ${wp.cteMm.toFixed(1)}mm · S${wp.segIdx + 1}`,
          pReal.px,
          pReal.py - 14,
          '#f43f5e',
          pal.labelOutline,
          "700 10px 'JetBrains Mono', monospace"
        );
      }
      ctx.restore();
    } else if (telemetryTrail.length > 1) {
      ctx.save();
      ctx.strokeStyle = pal.realCarStroke;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      telemetryTrail.forEach((pt, idx) => {
        const p = worldToCanvas(pt, w, h);
        if (idx === 0) ctx.moveTo(p.px, p.py);
        else ctx.lineTo(p.px, p.py);
      });
      ctx.stroke();
      ctx.restore();
    }
  }

  if (telemetry.connected && telemetry.hasPose) {
    drawRotatedCar(ctx, telemetry.odomX, telemetry.odomY, degToRad(telemetry.yawDeg), w, h, pal, {
      isReal: true,
      label: `实车 (${telemetry.odomX.toFixed(2)}, ${telemetry.odomY.toFixed(2)})`,
    });
  } else if (recordedPose) {
    // 双车同轴回放：绘制实车录包绿车并与仿真蓝车连线标出瞬时偏差
    if (playbackPose) {
      const pSim = worldToCanvas({ x: playbackPose.x, y: playbackPose.y }, w, h);
      const pRec = worldToCanvas({ x: recordedPose.x, y: recordedPose.y }, w, h);
      const errMm = Math.hypot(recordedPose.x - playbackPose.x, recordedPose.y - playbackPose.y) * 1000;
      ctx.save();
      ctx.strokeStyle = errMm > 35 ? '#f43f5e' : errMm > 15 ? '#f59e0b' : '#10b981';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(pSim.px, pSim.py);
      ctx.lineTo(pRec.px, pRec.py);
      ctx.stroke();
      ctx.restore();
      if (errMm >= 5) {
        drawOutlinedText(
          ctx,
          `Δ${errMm.toFixed(0)}mm`,
          (pSim.px + pRec.px) / 2,
          (pSim.py + pRec.py) / 2 - 6,
          errMm > 35 ? '#f43f5e' : errMm > 15 ? '#f59e0b' : '#10b981',
          pal.labelOutline,
          "700 9.5px 'JetBrains Mono', monospace"
        );
      }
    }
    drawRotatedCar(ctx, recordedPose.x, recordedPose.y, degToRad(recordedPose.yawDeg), w, h, pal, {
      isReal: true,
      label: `录包实车 ${recordedPose.yawDeg.toFixed(0)}°`,
    });
  }

  // 14. 仿真小车模型（开启摆车位姿工具且车体停在起点附近时暂停绘制仿真车标签，避免压住发车轮廓）
  if (playbackPose && !startPoseToolActive) {
    const activeSeg = segments[playbackPose.segmentIndex];
    const isQrDwell =
      activeSeg?.taskProfile?.op === 'scan_qr' ||
      (!activeSeg?.taskProfile && activeSeg?.action === 'PRESET_ACT_SCAN_QR');
    const carLabel = playbackPose.isDwelling
      ? `${isQrDwell ? '扫码' : '作业'} T-${playbackPose.dwellRemainingS.toFixed(1)}s`
      : playbackPose.isPivoting
        ? `原地转身 ${playbackPose.yawDeg.toFixed(0)}°`
        : playbackPose.isMovingRotate
          ? `边走边转 ${playbackPose.vRef.toFixed(2)}m/s`
          : `${playbackPose.vRef.toFixed(2)}m/s · ${playbackPose.yawDeg.toFixed(0)}°`;
    drawRotatedCar(ctx, playbackPose.x, playbackPose.y, playbackPose.yawRad, w, h, pal, {
      isReal: false,
      wheelRpm: playbackPose.wheelRpm,
      label: carLabel,
    });
  }

  // 14.5 发车实际车体相对地图位姿辅助层（仅在开启摆车工具或存在非零偏置时渲染）
  if (effectiveStartPose && (startPoseToolActive || effectiveStartPose.isOffsetActive)) {
    const box = PARKING_BOXES[startParking];
    const pBase = worldToCanvas(box.center, w, h);
    const pActual = worldToCanvas({ x: effectiveStartPose.x, y: effectiveStartPose.y }, w, h);
    const pxPerM = w / FIELD_SIZE_M;
    const carPx = CAR_SIZE_M * pxPerM;
    const halfPx = carPx * 0.5;
    const exceed = effectiveStartPose.boxExceed.maxMm;
    const accentColor =
      exceed > 0
        ? '#ff3b30'
        : startPoseToolActive
          ? '#38bdf8'
          : '#ffffff';

    ctx.save();
    // 理论蓝框中心十字准星
    ctx.strokeStyle = pal.parkingActiveStroke;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(pBase.px - 6, pBase.py);
    ctx.lineTo(pBase.px + 6, pBase.py);
    ctx.moveTo(pBase.px, pBase.py - 6);
    ctx.lineTo(pBase.px, pBase.py + 6);
    ctx.stroke();

    // 理论中心 -> 实际发车中心的偏移向量虚线
    if (effectiveStartPose.dxMm !== 0 || effectiveStartPose.dyMm !== 0) {
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(pBase.px, pBase.py);
      ctx.lineTo(pActual.px, pActual.py);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 旋转后的实际 300×300mm 起跑车体幽灵外框 + 车头指向箭头
    ctx.save();
    ctx.translate(pActual.px, pActual.py);
    ctx.rotate(-effectiveStartPose.yawRad);

    const bodyActive = startPoseInteraction === 'hover-body' || startPoseInteraction === 'drag-body';
    ctx.fillStyle =
      exceed > 0
        ? 'rgba(255, 59, 48, 0.14)'
        : startPoseToolActive
          ? bodyActive
            ? 'rgba(255, 255, 255, 0.18)'
            : 'rgba(255, 255, 255, 0.10)'
          : 'rgba(56, 189, 248, 0.10)';
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = startPoseToolActive ? (bodyActive ? 2.4 : 1.9) : 1.4;
    ctx.setLineDash(startPoseToolActive ? [] : [5, 3]);
    ctx.beginPath();
    ctx.roundRect(-halfPx, -halfPx, carPx, carPx, 4);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);

    // 中心拖动靶点
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.arc(0, 0, startPoseToolActive ? 4 : 2.6, 0, Math.PI * 2);
    ctx.fill();

    // 车头指向箭头 (+X 车体前向)
    ctx.strokeStyle = accentColor;
    ctx.fillStyle = accentColor;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(halfPx * 0.78, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(halfPx * 0.88, 0);
    ctx.lineTo(halfPx * 0.58, -4.5);
    ctx.lineTo(halfPx * 0.58, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 开启摆车工具时绘制外部旋转手柄（贴墙时自动置于车尾内侧，确保 100% 在画布内可抓取）
    if (startPoseToolActive) {
      const rotHandle = getStartPoseRotHandle(effectiveStartPose);
      const pRot = worldToCanvas(rotHandle.point, w, h);
      const rotActive = startPoseInteraction === 'hover-rot' || startPoseInteraction === 'drag-rot';

      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(pActual.px, pActual.py);
      ctx.lineTo(pRot.px, pRot.py);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(pRot.px, pRot.py, rotActive ? 8 : 6.5, 0, Math.PI * 2);
      ctx.fillStyle = rotActive ? '#f4f4f6' : theme === 'dark' ? '#08080b' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = accentColor;
      ctx.stroke();

      // 旋转小中心点
      ctx.beginPath();
      ctx.arc(pRot.px, pRot.py, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = rotActive ? '#08080b' : accentColor;
      ctx.fill();
    }
    ctx.restore();
  }

  // 14.9 CYQM 启停区雷达扫障战术叠加层（5×5蛇形格图层 + 启停区雷达扫描扇波 + 障碍靶标铭牌）
  if (lidarOverlay) {
    ctx.save();
    // (a) 可选 CYQM 5×5 蛇形方格编号参考图层（0..24）
    if (lidarOverlay.showGrid5x5) {
      const cells = buildCyqmGrid5x5Cells();
      for (const cell of cells) {
        const tl = worldToCanvas({ x: cell.xMin, y: cell.yMax }, w, h);
        const br = worldToCanvas({ x: cell.xMax, y: cell.yMin }, w, h);
        const cw = br.px - tl.px;
        const ch = br.py - tl.py;

        if (cell.edgeId) {
          ctx.fillStyle = theme === 'dark' ? 'rgba(212, 168, 67, 0.08)' : 'rgba(212, 168, 67, 0.11)';
          ctx.fillRect(tl.px, tl.py, cw, ch);
        }
        ctx.strokeStyle = theme === 'dark' ? 'rgba(212, 168, 67, 0.48)' : 'rgba(26, 26, 26, 0.42)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(tl.px, tl.py, cw, ch);
        ctx.setLineDash([]);

        const tag = `#${cell.grid}${cell.edgeId ? ` ${cell.edgeId}` : ''}`;
        ctx.font = "800 9px 'JetBrains Mono', monospace";
        const tw = ctx.measureText(tag).width + 6;
        ctx.fillStyle = cell.edgeId ? 'rgba(26, 26, 26, 0.86)' : 'rgba(26, 26, 26, 0.55)';
        ctx.fillRect(tl.px + 2, tl.py + 2, tw, 13);
        ctx.fillStyle = cell.edgeId ? '#d4a843' : '#f2e8d5';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, tl.px + 5, tl.py + 8.5);
      }
    }

    // (b) 启停区舵机伸出 / 14 圈扫描中的构成主义宣传红扇波动画
    if (lidarOverlay.stage === 'extending' || lidarOverlay.stage === 'scanning') {
      const originWorld = effectiveStartPose
        ? { x: effectiveStartPose.x, y: effectiveStartPose.y }
        : PARKING_BOXES[startParking].center;
      const originPx = worldToCanvas(originWorld, w, h);
      const maxR = Math.hypot(w, h) * 0.96;
      const p = lidarOverlay.stage === 'extending' ? 0.18 : lidarOverlay.sweepPhase;

      const startAng = startParking === 'parking1' ? -Math.PI : -Math.PI * 0.52;
      const endAng = startParking === 'parking1' ? -Math.PI * 0.48 : 0;
      const span = endAng - startAng;

      for (let k = 0; k < 3; k++) {
        const ringP = (p * 2.4 + k * 0.33) % 1;
        const r = Math.max(12, ringP * maxR * 0.82);
        ctx.beginPath();
        ctx.arc(originPx.px, originPx.py, r, startAng, endAng);
        ctx.strokeStyle = `rgba(204, 0, 0, ${(1 - ringP) * 0.72})`;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      const pingPong = 1 - Math.abs(((p * 4) % 2) - 1);
      const beamAng = startAng + pingPong * span;
      const beamHalf = 0.14;
      ctx.beginPath();
      ctx.moveTo(originPx.px, originPx.py);
      ctx.arc(originPx.px, originPx.py, maxR * 0.88, beamAng - beamHalf, beamAng + beamHalf);
      ctx.closePath();
      ctx.fillStyle = 'rgba(204, 0, 0, 0.20)';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(originPx.px, originPx.py);
      ctx.lineTo(
        originPx.px + Math.cos(beamAng) * maxR * 0.88,
        originPx.py + Math.sin(beamAng) * maxR * 0.88
      );
      ctx.strokeStyle = '#cc0000';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      const label =
        lidarOverlay.stage === 'extending'
          ? 'CYQM 舵机伸出到位…'
          : `CYQM 14-SCAN ${String(lidarOverlay.frameCount).padStart(2, '0')}/14`;
      ctx.font = "900 10px 'JetBrains Mono', monospace";
      const lw = ctx.measureText(label).width + 14;
      const lx = Math.max(8, Math.min(w - lw - 8, originPx.px - lw / 2));
      const ly = Math.max(12, originPx.py - 34);
      ctx.fillStyle = '#1a1a1a';
      ctx.fillRect(lx, ly, lw, 18);
      ctx.strokeStyle = '#cc0000';
      ctx.lineWidth = 2;
      ctx.strokeRect(lx, ly, lw, 18);
      ctx.fillStyle = '#f2e8d5';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + lw / 2, ly + 9);
    }

    // (c) 锁果障碍靶标（在 CYQM 转置世界坐标上钉出墨黑红心十字准星 + #格号/走廊/置信度铭牌）
    if (lidarOverlay.lastScan && lidarOverlay.lastScan.items.length > 0) {
      for (const item of lidarOverlay.lastScan.items) {
        const pt = worldToCanvas(item.world, w, h);
        ctx.fillStyle = '#cc0000';
        ctx.fillRect(pt.px - 5, pt.py - 5, 10, 10);
        ctx.strokeStyle = '#1a1a1a';
        ctx.lineWidth = 2;
        ctx.strokeRect(pt.px - 8, pt.py - 8, 16, 16);

        ctx.strokeStyle = '#d4a843';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(pt.px - 13, pt.py);
        ctx.lineTo(pt.px - 6, pt.py);
        ctx.moveTo(pt.px + 6, pt.py);
        ctx.lineTo(pt.px + 13, pt.py);
        ctx.moveTo(pt.px, pt.py - 13);
        ctx.lineTo(pt.px, pt.py - 6);
        ctx.moveTo(pt.px, pt.py + 6);
        ctx.lineTo(pt.px, pt.py + 13);
        ctx.stroke();

        const gLabel = item.raw.grid === 255 ? 'FF' : String(item.raw.grid);
        const badgeText = `#${gLabel} ${item.edgeId ?? 'OBS'} · ${item.raw.conf}%`;
        ctx.font = "900 9.5px 'JetBrains Mono', monospace";
        const bw = ctx.measureText(badgeText).width + 10;
        const bx = Math.max(6, Math.min(w - bw - 6, pt.px - bw / 2));
        const by = pt.py > 34 ? pt.py - 28 : pt.py + 13;
        ctx.fillStyle = '#1a1a1a';
        ctx.fillRect(bx, by, bw, 16);
        ctx.strokeStyle = '#cc0000';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(bx, by, bw, 16);
        ctx.fillStyle = '#f2e8d5';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, bx + bw / 2, by + 8);
      }
    }
    ctx.restore();
  }

  // 15. 物理坐标标尺（左下角原点 0,0 -> +X 向右, +Y 向上）
  ctx.font = "500 9px 'JetBrains Mono', monospace";
  ctx.fillStyle = pal.axisText;
  for (let m = 0; m <= FIELD_SIZE_M + 0.001; m += 0.4) {
    const pX = worldToCanvas({ x: m, y: 0 }, w, h);
    const pY = worldToCanvas({ x: 0, y: m }, w, h);
    if (m > 0.01 && m < FIELD_SIZE_M - 0.01) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${m.toFixed(1)}m`, pX.px, h - 3);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${m.toFixed(1)}m`, 4, pY.py);
    }
  }

  // 左下角原点物理右手坐标轴提示
  const ox = 10;
  const oy = h - 10;
  ctx.strokeStyle = pal.axisText;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox + 26, oy);
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox, oy - 26);
  ctx.stroke();
  ctx.font = "700 9px 'JetBrains Mono', monospace";
  ctx.fillStyle = pal.axisText;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText('+X', ox + 28, oy + 3);
  ctx.fillText('+Y', ox - 3, oy - 28);

  // 外框与四角精密准星刻度
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

  const cornerLen = 12;
  ctx.strokeStyle = theme === 'dark' ? 'rgba(255, 255, 255, 0.78)' : '#0a0c10';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  // 左上
  ctx.moveTo(0.75, cornerLen); ctx.lineTo(0.75, 0.75); ctx.lineTo(cornerLen, 0.75);
  // 右上
  ctx.moveTo(w - cornerLen, 0.75); ctx.lineTo(w - 0.75, 0.75); ctx.lineTo(w - 0.75, cornerLen);
  // 左下
  ctx.moveTo(0.75, h - cornerLen); ctx.lineTo(0.75, h - 0.75); ctx.lineTo(cornerLen, h - 0.75);
  // 右下
  ctx.moveTo(w - cornerLen, h - 0.75); ctx.lineTo(w - 0.75, h - 0.75); ctx.lineTo(w - 0.75, h - cornerLen);
  ctx.stroke();
}
