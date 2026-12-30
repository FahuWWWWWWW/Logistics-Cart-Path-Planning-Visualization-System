import React, { useRef, useEffect, useState, useCallback } from 'react';
import { QrCode } from 'lucide-react';
import {
  BuiltSegmentTrajectory,
  CanvasLayerVisibility,
  CanvasToolMode,
  DynamicObstacle,
  ParkingId,
  PlannerEngine,
  RouteSegmentConfig,
  SegmentCollisionReport,
  StartPoseOffset,
  StationId,
  TelemetryState,
  TopoEdgeId,
  WorldPoint,
} from '../../types';
import {
  CAR_HALF_M,
  EffectiveStartPose,
  FIELD_SIZE_M,
  getStartYawDeg,
  PARKING_BOXES,
  START_POSE_OFFSET_MAX_MM,
  START_POSE_OFFSET_MIN_MM,
  START_POSE_YAW_MAX_DEG,
  START_POSE_YAW_MIN_DEG,
  TOPO_EDGES,
} from '../../core/constants';
import { canvasToWorld, clamp, dist2d, radToDeg, worldToCanvas, worldToGrid } from '../../core/coords';
import { PlaybackPose } from '../../hooks/usePlayback';
import { LidarCanvasOverlay } from '../../hooks/useLidarScanUi';
import { RecordedCarPose, TelemetryAnalysisReport } from '../../core/telemetryAnalysis';
import { ScaraActionsManifest } from '../../core/scaraManifest';
import {
  getStartPoseRotHandle,
  renderFieldCanvas,
  StartPoseInteractionState,
} from './fieldRenderer';
import { LeftToolDock, TopHudPill } from './CanvasToolbar';
import { ActiveScaraTaskBanner } from './HudOverlays';
import ScaraArmIcon from '../icons/ScaraArmIcon';

interface FieldCanvasProps {
  theme: 'light' | 'dark';
  monitorMode: boolean;
  compactMonitor?: boolean;
  perfLite: boolean;
  onTogglePerfLite: () => void;
  toolMode: CanvasToolMode;
  onToolModeChange: (mode: CanvasToolMode) => void;
  plannerEngine: PlannerEngine;
  onPlannerEngineChange: (engine: PlannerEngine) => void;
  currentGlobalVmax: number | null;
  onApplySpeedPreset: (vMax: number) => void;
  startParking: ParkingId;
  effectiveStartPose?: EffectiveStartPose;
  onUpdateStartPoseOffset?: (patch: Partial<StartPoseOffset>, opts?: { coalesceDragKey?: string }) => void;
  onResetStartPoseOffset?: () => void;
  qrBoardYGrid: number;
  stations: Record<StationId, WorldPoint>;
  obstacles: DynamicObstacle[];
  occupancyGrid: number[][];
  blockedEdgeSet: Set<TopoEdgeId>;
  segments: RouteSegmentConfig[];
  selectedSegmentIndex: number;
  trajectories: BuiltSegmentTrajectory[];
  ghostTrajectories?: BuiltSegmentTrajectory[] | null;
  ghostGroupName?: string | null;
  onClearGhost?: () => void;
  collisionReports: SegmentCollisionReport[];
  layers: CanvasLayerVisibility;
  onToggleLayer: <K extends keyof CanvasLayerVisibility>(key: K, value: CanvasLayerVisibility[K]) => void;
  playbackPose: PlaybackPose | null;
  recordedPose?: RecordedCarPose | null;
  telemetry: TelemetryState;
  telemetryTrail: WorldPoint[];
  telemetryAnalysis?: TelemetryAnalysisReport | null;
  isSerialConnected: boolean;
  onMoveWaypoint: (segIdx: number, wpIdx: number, pt: WorldPoint) => void;
  onInsertWaypoint: (segIdx: number, afterIdx: number, pt: WorldPoint) => void;
  onDeleteWaypoint: (segIdx: number, wpIdx: number) => void;
  onToggleTopoEdge: (edgeId: TopoEdgeId) => void;
  onAddObstacle: (pt: WorldPoint) => void;
  onEraseObstacle: (pt: WorldPoint) => void;
  onRandomObstacles: (n: number) => void;
  onClearObstacles: () => void;
  onReplanAll: () => void;
  onSendTarget?: (pt: WorldPoint) => void;
  scaraManifest?: ScaraActionsManifest | null;
  scaraAllowFallback?: boolean;
  activeScaraTask?: ActiveScaraTaskBanner | null;
  lidarOverlay?: LidarCanvasOverlay | null;
  /** 顶部大弹窗打开时暂停背后 25fps 光粒重绘，彻底释放 GPU 给前景表单交互 */
  pauseAmbientAnim?: boolean;
}

function pointToSegmentDistPx(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const FieldCanvas: React.FC<FieldCanvasProps> = (props) => {
  const {
    theme,
    monitorMode,
    compactMonitor = false,
    perfLite,
    onTogglePerfLite,
    toolMode,
    onToolModeChange,
    plannerEngine,
    onPlannerEngineChange,
    currentGlobalVmax,
    onApplySpeedPreset,
    startParking,
    effectiveStartPose,
    onUpdateStartPoseOffset,
    onResetStartPoseOffset,
    qrBoardYGrid,
    stations,
    obstacles,
    occupancyGrid,
    blockedEdgeSet,
    segments,
    selectedSegmentIndex,
    trajectories,
    ghostTrajectories,
    ghostGroupName,
    onClearGhost,
    collisionReports,
    layers,
    onToggleLayer,
    playbackPose,
    recordedPose = null,
    telemetry,
    telemetryTrail,
    telemetryAnalysis,
    isSerialConnected,
    onMoveWaypoint,
    onInsertWaypoint,
    onDeleteWaypoint,
    onToggleTopoEdge,
    onAddObstacle,
    onEraseObstacle,
    onRandomObstacles,
    onClearObstacles,
    onReplanAll,
    onSendTarget,
    scaraManifest = null,
    scaraAllowFallback = true,
    activeScaraTask = null,
    lidarOverlay = null,
    pauseAmbientAnim = false,
  } = props;

  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [size, setSize] = useState(560);
  const [dpr, setDpr] = useState(1);
  const [animPhase, setAnimPhase] = useState(0);
  const [cursorWorld, setCursorWorld] = useState<WorldPoint | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<TopoEdgeId | null>(null);
  const [hoveredWaypoint, setHoveredWaypoint] = useState<{ segIdx: number; wpIdx: number } | null>(null);
  const [draggingWaypoint, setDraggingWaypoint] = useState<{ segIdx: number; wpIdx: number } | null>(null);
  const [startPoseHover, setStartPoseHover] = useState<'none' | 'body' | 'rot'>('none');
  const [draggingStartPose, setDraggingStartPose] = useState<
    | { mode: 'body'; grabOffsetX: number; grabOffsetY: number }
    | { mode: 'rot'; isRear: boolean }
    | null
  >(null);

  const startPoseInteraction: StartPoseInteractionState = draggingStartPose
    ? draggingStartPose.mode === 'rot'
      ? 'drag-rot'
      : 'drag-body'
    : startPoseHover === 'rot'
      ? 'hover-rot'
      : startPoseHover === 'body'
        ? 'hover-body'
        : 'none';

  // ResizeObserver 自适应正方形高分屏尺寸（顶栏与底槽均已纳入文档流，为画布释放最大纯净可视面积）
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const padH = monitorMode ? (compactMonitor ? 8 : 28) : 56;
      const padW = monitorMode ? (compactMonitor ? 8 : 28) : 116;
      const maxCap = monitorMode ? 760 : 960;
      const side = Math.max(180, Math.min(maxCap, Math.floor(Math.min(rect.width - padW, rect.height - padH))));
      setSize(side);
      setDpr(Math.min(window.devicePixelRatio || 1, perfLite ? 1.5 : 2));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [monitorMode, compactMonitor, perfLite]);

  // 轻量轨迹流动光粒相位（低占用 ~25fps，省电模式或大弹窗打开时自动暂停释放 GPU）
  useEffect(() => {
    if (perfLite || pauseAmbientAnim) {
      if (perfLite) setAnimPhase(0);
      return;
    }
    let rafId = 0;
    let lastTick = 0;
    const loop = (now: number) => {
      if (now - lastTick >= 40) {
        lastTick = now;
        setAnimPhase((now % 3200) / 3200);
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [perfLite, pauseAmbientAnim]);

  // 主绘制
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderFieldCanvas({
      ctx,
      width: size,
      height: size,
      dpr,
      theme,
      startParking,
      effectiveStartPose,
      startPoseToolActive: !monitorMode && toolMode === 'startPose',
      startPoseInteraction,
      qrBoardYGrid,
      stations,
      obstacles,
      occupancyGrid,
      blockedEdgeSet,
      hoveredEdgeId,
      segments,
      selectedSegmentIndex,
      trajectories,
      ghostTrajectories,
      collisionReports,
      layers,
      playbackPose: monitorMode ? null : playbackPose,
      recordedPose: monitorMode ? null : recordedPose,
      telemetry,
      telemetryTrail,
      telemetryAnalysis,
      hoveredWaypoint,
      draggingWaypoint,
      animPhase,
      scaraManifest,
      scaraAllowFallback,
      lidarOverlay,
    });
  }, [
    size,
    dpr,
    theme,
    startParking,
    effectiveStartPose,
    monitorMode,
    toolMode,
    startPoseInteraction,
    qrBoardYGrid,
    stations,
    obstacles,
    occupancyGrid,
    blockedEdgeSet,
    hoveredEdgeId,
    segments,
    selectedSegmentIndex,
    trajectories,
    ghostTrajectories,
    collisionReports,
    layers,
    playbackPose,
    recordedPose,
    telemetry,
    telemetryTrail,
    telemetryAnalysis,
    hoveredWaypoint,
    draggingWaypoint,
    animPhase,
    scaraManifest,
    scaraAllowFallback,
    lidarOverlay,
  ]);

  const getPointerCoords = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const world = canvasToWorld(px, py, size, size);
      return { px, py, world };
    },
    [size]
  );

  const hitTestWaypoint = useCallback(
    (px: number, py: number): { segIdx: number; wpIdx: number } | null => {
      const seg = segments[selectedSegmentIndex];
      if (!seg) return null;
      for (let i = 0; i < seg.waypoints.length; i++) {
        const p = worldToCanvas(seg.waypoints[i], size, size);
        if (Math.hypot(px - p.px, py - p.py) <= 12) {
          return { segIdx: selectedSegmentIndex, wpIdx: i };
        }
      }
      return null;
    },
    [segments, selectedSegmentIndex, size]
  );

  const hitTestTopoEdge = useCallback((wPt: WorldPoint): TopoEdgeId | null => {
    for (const edge of TOPO_EDGES) {
      const r = edge.rect;
      if (wPt.x >= r.xMin && wPt.x <= r.xMax && wPt.y >= r.yMin && wPt.y <= r.yMax) {
        return edge.id;
      }
    }
    return null;
  }, []);

  const hitTestStartPose = useCallback(
    (px: number, py: number, wPt: WorldPoint): 'none' | 'body' | 'rot' => {
      if (!effectiveStartPose) return 'none';
      const rotHandle = getStartPoseRotHandle(effectiveStartPose);
      const rotPx = worldToCanvas(rotHandle.point, size, size);
      if (Math.hypot(px - rotPx.px, py - rotPx.py) <= 15) {
        return 'rot';
      }
      // 将鼠标世界坐标转到起跑车体局部坐标系判定是否命中 300×300mm 车体
      const dx = wPt.x - effectiveStartPose.x;
      const dy = wPt.y - effectiveStartPose.y;
      const c = Math.cos(-effectiveStartPose.yawRad);
      const s = Math.sin(-effectiveStartPose.yawRad);
      const lx = dx * c - dy * s;
      const ly = dx * s + dy * c;
      if (Math.abs(lx) <= CAR_HALF_M + 0.025 && Math.abs(ly) <= CAR_HALF_M + 0.025) {
        return 'body';
      }
      return 'none';
    },
    [effectiveStartPose, size]
  );

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { px, py, world } = getPointerCoords(e);
    setCursorWorld(world);

    if (monitorMode) return;

    if (draggingStartPose && effectiveStartPose && onUpdateStartPoseOffset) {
      if (draggingStartPose.mode === 'body') {
        const base = PARKING_BOXES[startParking].center;
        const targetX = world.x - draggingStartPose.grabOffsetX;
        const targetY = world.y - draggingStartPose.grabOffsetY;
        let dxMm = (targetX - base.x) * 1000;
        let dyMm = (targetY - base.y) * 1000;
        if (e.shiftKey) {
          dxMm = Math.round(dxMm / 5) * 5;
          dyMm = Math.round(dyMm / 5) * 5;
        } else {
          dxMm = Math.round(dxMm);
          dyMm = Math.round(dyMm);
        }
        dxMm = clamp(dxMm, START_POSE_OFFSET_MIN_MM, START_POSE_OFFSET_MAX_MM);
        dyMm = clamp(dyMm, START_POSE_OFFSET_MIN_MM, START_POSE_OFFSET_MAX_MM);
        onUpdateStartPoseOffset({ dxMm, dyMm }, { coalesceDragKey: 'startPose-body' });
      } else {
        const rawAngDeg = radToDeg(Math.atan2(world.y - effectiveStartPose.y, world.x - effectiveStartPose.x));
        const angDeg = draggingStartPose.isRear ? rawAngDeg + 180 : rawAngDeg;
        let delta = ((angDeg - getStartYawDeg(startParking) + 180) % 360 + 360) % 360 - 180;
        delta = e.shiftKey ? Math.round(delta) : Math.round(delta * 2) / 2;
        delta = clamp(delta, START_POSE_YAW_MIN_DEG, START_POSE_YAW_MAX_DEG);
        onUpdateStartPoseOffset({ dYawDeg: delta }, { coalesceDragKey: 'startPose-rot' });
      }
      return;
    }

    if (draggingWaypoint) {
      let tx = clamp(world.x, CAR_HALF_M, FIELD_SIZE_M - CAR_HALF_M);
      let ty = clamp(world.y, CAR_HALF_M, FIELD_SIZE_M - CAR_HALF_M);
      if (e.shiftKey) {
        tx = Math.round(tx / 0.05) * 0.05;
        ty = Math.round(ty / 0.05) * 0.05;
      }
      onMoveWaypoint(draggingWaypoint.segIdx, draggingWaypoint.wpIdx, { x: tx, y: ty });
      return;
    }

    if (toolMode === 'startPose') {
      setStartPoseHover(hitTestStartPose(px, py, world));
      setHoveredWaypoint(null);
      setHoveredEdgeId(null);
      return;
    } else if (startPoseHover !== 'none') {
      setStartPoseHover('none');
    }

    if (toolMode === 'select') {
      setHoveredWaypoint(hitTestWaypoint(px, py));
    } else {
      setHoveredWaypoint(null);
    }

    if (toolMode === 'topoToggle' || (toolMode === 'select' && layers.showTopology)) {
      setHoveredEdgeId(hitTestTopoEdge(world));
    } else {
      setHoveredEdgeId(null);
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (monitorMode || e.button !== 0) return;
    const { px, py, world } = getPointerCoords(e);

    if (toolMode === 'startPose' && effectiveStartPose) {
      const hit = hitTestStartPose(px, py, world);
      if (hit === 'rot') {
        setDraggingStartPose({ mode: 'rot', isRear: getStartPoseRotHandle(effectiveStartPose).isRear });
      } else if (hit === 'body') {
        setDraggingStartPose({
          mode: 'body',
          grabOffsetX: world.x - effectiveStartPose.x,
          grabOffsetY: world.y - effectiveStartPose.y,
        });
      }
      return;
    }
    if (toolMode === 'select') {
      const hit = hitTestWaypoint(px, py);
      if (hit) setDraggingWaypoint(hit);
      return;
    }
    if (toolMode === 'topoToggle') {
      const edge = hitTestTopoEdge(world);
      if (edge) onToggleTopoEdge(edge);
      return;
    }
    if (toolMode === 'obstacle') {
      onAddObstacle(world);
      return;
    }
    if (toolMode === 'erase') {
      onEraseObstacle(world);
      return;
    }
    if (toolMode === 'target' && onSendTarget) {
      onSendTarget(world);
    }
  };

  // 拖拽航点或起跑车体期间绑定全局 mouseup/blur：划出画布边缘不脱手，松手或切窗口才收口
  useEffect(() => {
    if (!draggingWaypoint && !draggingStartPose) return;
    const endDrag = () => {
      setDraggingWaypoint(null);
      setDraggingStartPose(null);
    };
    window.addEventListener('mouseup', endDrag);
    window.addEventListener('blur', endDrag);
    return () => {
      window.removeEventListener('mouseup', endDrag);
      window.removeEventListener('blur', endDrag);
    };
  }, [draggingWaypoint, draggingStartPose]);

  const handleMouseUp = () => {
    if (draggingStartPose) setDraggingStartPose(null);
    if (draggingWaypoint) setDraggingWaypoint(null);
  };

  const handleMouseLeave = () => {
    setCursorWorld(null);
    setHoveredEdgeId(null);
    setHoveredWaypoint(null);
    setStartPoseHover('none');
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (monitorMode || toolMode !== 'select') return;
    const { px, py, world } = getPointerCoords(e);
    const seg = segments[selectedSegmentIndex];
    if (!seg || seg.waypoints.length < 2) return;
    if (hitTestWaypoint(px, py)) return;

    let bestAfterIdx = -1;
    let bestDist = 14;
    for (let i = 0; i < seg.waypoints.length - 1; i++) {
      const a = worldToCanvas(seg.waypoints[i], size, size);
      const b = worldToCanvas(seg.waypoints[i + 1], size, size);
      const d = pointToSegmentDistPx(px, py, a.px, a.py, b.px, b.py);
      if (d < bestDist) {
        bestDist = d;
        bestAfterIdx = i;
      }
    }

    if (bestAfterIdx >= 0) {
      const clampedPt = {
        x: clamp(world.x, CAR_HALF_M, FIELD_SIZE_M - CAR_HALF_M),
        y: clamp(world.y, CAR_HALF_M, FIELD_SIZE_M - CAR_HALF_M),
      };
      if (
        dist2d(clampedPt.x, clampedPt.y, seg.waypoints[bestAfterIdx].x, seg.waypoints[bestAfterIdx].y) > 0.04
      ) {
        onInsertWaypoint(selectedSegmentIndex, bestAfterIdx, clampedPt);
      }
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (monitorMode) return;
    const { px, py, world } = getPointerCoords(e);
    if (toolMode === 'startPose' && onResetStartPoseOffset) {
      if (hitTestStartPose(px, py, world) !== 'none') {
        onResetStartPoseOffset();
        return;
      }
    }
    if (toolMode === 'select') {
      const hit = hitTestWaypoint(px, py);
      if (hit) {
        onDeleteWaypoint(hit.segIdx, hit.wpIdx);
        return;
      }
    }
    onEraseObstacle(world);
  };

  const cursorClass = monitorMode
    ? 'cursor-default'
    : draggingStartPose || draggingWaypoint
      ? 'cursor-grabbing'
      : startPoseHover !== 'none' || hoveredWaypoint
        ? 'cursor-grab'
        : toolMode === 'topoToggle' && hoveredEdgeId
          ? 'cursor-pointer'
          : toolMode === 'obstacle' || toolMode === 'erase' || toolMode === 'target'
            ? 'cursor-crosshair'
            : 'cursor-default';

  const cursorGrid = cursorWorld ? worldToGrid(cursorWorld) : null;
  const scaraProgressPct =
    activeScaraTask &&
    activeScaraTask.totalS !== undefined &&
    activeScaraTask.totalS > 0.01 &&
    activeScaraTask.remainS !== undefined
      ? Math.max(0, Math.min(100, (1 - activeScaraTask.remainS / activeScaraTask.totalS) * 100))
      : 100;
  const hasCteOverlay = Boolean(
    layers.showTelemetryTrail && telemetryAnalysis && telemetryAnalysis.points.length > 1
  );

  return (
    <div className="flex-1 min-h-0 w-full flex flex-col select-none overflow-hidden">
      {/* 区域 1：舞台专属 2 合 1 自适应工具带（完全脱离画布覆盖，右侧栏如何拖动都绝不碰撞） */}
      {!monitorMode && (
        <TopHudPill
          currentGlobalVmax={currentGlobalVmax}
          onApplySpeedPreset={onApplySpeedPreset}
          layers={layers}
          onToggleLayer={onToggleLayer}
          obstacleCount={obstacles.length}
          onRandomObstacles={onRandomObstacles}
          onClearObstacles={onClearObstacles}
          perfLite={perfLite}
          onTogglePerfLite={onTogglePerfLite}
          hasCteOverlay={hasCteOverlay}
          ghostGroupName={ghostGroupName}
          onClearGhost={onClearGhost}
        />
      )}

      {/* 区域 2：2.40×2.40m 主画布与构成主义斜切色块 / Number Stamp 背景张力（紧凑 Pi 小地图隐藏背景装饰，释放最大居中面积） */}
      <div
        ref={wrapperRef}
        className={`lucian-stage-bg relative flex-1 min-h-0 w-full flex flex-col items-center justify-center overflow-hidden ${compactMonitor ? 'p-1' : 'px-3 py-2'}`}
      >
        {!compactMonitor && (
          <>
            {/* 构成主义斜切色块（Diagonal Plane）：红/黑切入纸面溢出边缘，绝不拦截画布交互 */}
            <div
              aria-hidden="true"
              className="con-diagonal-plane con-diagonal-plane-red -left-24 -top-16 w-[320px] h-[110px]"
            />
            <div
              aria-hidden="true"
              className="con-diagonal-plane con-diagonal-plane-ink -right-24 -bottom-16 w-[300px] h-[96px]"
            />
            {/* 大号编号印章（Number Stamp）：严格每屏最多两处，900字重半透明压纸 */}
            <div
              aria-hidden="true"
              className="con-number-stamp right-4 top-2 text-[128px] con-angle-pos3"
              style={{ color: 'var(--color-poster-red)' }}
            >
              27
            </div>
            <div
              aria-hidden="true"
              className="con-number-stamp left-14 bottom-2 text-[112px] con-angle-neg6"
              style={{ color: 'var(--text-primary)' }}
            >
              01
            </div>
          </>
        )}

        {!monitorMode && (
          <LeftToolDock
            toolMode={toolMode}
            onToolModeChange={onToolModeChange}
            plannerEngine={plannerEngine}
            onPlannerEngineChange={onPlannerEngineChange}
            isSerialConnected={isSerialConnected}
            onReplanAll={onReplanAll}
          />
        )}

        <div className="relative z-10 flex flex-col items-center max-w-full">
          <div
            className="relative overflow-hidden border-4"
            style={{
              width: size,
              height: size,
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-hard-lg)',
            }}
          >
            <canvas
              ref={canvasRef}
              width={Math.round(size * dpr)}
              height={Math.round(size * dpr)}
              style={{ width: size, height: size, display: 'block' }}
              className={cursorClass}
              onMouseMove={handleMouseMove}
              onMouseDown={handleMouseDown}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseLeave}
              onDoubleClick={handleDoubleClick}
              onContextMenu={handleContextMenu}
            />
          </div>

          {/* 地图正下方唯一固定高度 h-7 通道：平时显操作提示/世界坐标，作业/扫码停顿时原地变身构成主义任务播报胶囊 */}
          {!monitorMode && (
            <div className="mt-2 h-7 flex items-center justify-center w-full max-w-[calc(100%-24px)]">
              {activeScaraTask ? (
                <div
                  className="lucian-fade-in hud-pill pointer-events-none relative h-7 max-w-full px-3.5 flex items-center gap-2.5 text-[11px] overflow-hidden"
                  style={{
                    backgroundColor: 'var(--color-ink)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--color-aged-paper)',
                    boxShadow:
                      activeScaraTask.kind === 'qr'
                        ? '4px 4px 0 var(--color-gold)'
                        : '4px 4px 0 var(--color-poster-red)',
                  }}
                >
                  <div className="flex flex-1 items-center gap-1.5 font-black min-w-0 overflow-hidden">
                    <span
                      className="w-2.5 h-2.5 hud-pulse-dot shrink-0"
                      style={{
                        backgroundColor:
                          activeScaraTask.kind === 'qr' ? 'var(--color-gold)' : 'var(--color-poster-red)',
                      }}
                    />
                    {activeScaraTask.kind === 'qr' ? (
                      <QrCode className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--color-gold)' }} />
                    ) : (
                      <ScaraArmIcon className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--color-gold)' }} />
                    )}
                    <span
                      className="stage-hide-xs font-display tracking-[0.06em] uppercase text-[10px] shrink-0 whitespace-nowrap px-1.5"
                      style={
                        activeScaraTask.kind === 'qr'
                          ? { backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)' }
                          : { backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }
                      }
                    >
                      {activeScaraTask.kind === 'qr'
                        ? activeScaraTask.source === 'live'
                          ? 'LIVE QR'
                          : 'QR SCAN'
                        : activeScaraTask.source === 'live'
                          ? 'LIVE EXEC'
                          : 'SCARA EXEC'}
                    </span>
                    <span className="min-w-0 truncate">
                      {activeScaraTask.stepCount > 0 ? (
                        <>
                          <strong className="font-mono-num" style={{ color: 'var(--color-aged-paper)' }}>
                            {activeScaraTask.name}
                          </strong>
                          <span className="ml-1 font-mono-num text-[10px]" style={{ color: 'var(--color-gold)' }}>
                            ({activeScaraTask.stepCount}点)
                          </span>
                        </>
                      ) : (
                        <strong style={{ color: 'var(--color-aged-paper)' }}>{activeScaraTask.name}</strong>
                      )}
                      {activeScaraTask.taskSummary && (
                        <span className="stage-hide-sm ml-1.5 text-[10.5px]" style={{ color: 'var(--color-aged-paper)' }}>
                          · {activeScaraTask.taskSummary}
                        </span>
                      )}
                    </span>
                  </div>

                  {activeScaraTask.remainS !== undefined && (
                    <span
                      className="font-mono-num text-[11px] font-black shrink-0 whitespace-nowrap pl-2 border-l-2"
                      style={{ borderColor: 'var(--color-gold)', color: 'var(--color-gold)' }}
                    >
                      T-{activeScaraTask.remainS.toFixed(1)}s
                    </span>
                  )}

                  {/* 底部 3px 宣传红硬边实时进度条 */}
                  <div
                    className="absolute left-0 right-0 bottom-0 h-[3px] overflow-hidden"
                    style={{ backgroundColor: 'var(--color-gold)' }}
                  >
                    <div
                      className="h-full transition-[width] duration-75 ease-linear"
                      style={{
                        width: `${scaraProgressPct}%`,
                        backgroundColor: 'var(--color-poster-red)',
                      }}
                    />
                  </div>
                </div>
              ) : (
                <div
                  className="hud-pill pointer-events-none h-7 px-3 text-[11px] font-mono-num flex items-center gap-2.5 whitespace-nowrap overflow-hidden max-w-full"
                  style={{ color: 'var(--text-secondary)', maxWidth: Math.max(size, 320) }}
                >
                  {toolMode === 'startPose' && effectiveStartPose ? (
                    <>
                      <span style={{ color: 'var(--accent-text)' }}>
                        发车 Δ({effectiveStartPose.dxMm >= 0 ? '+' : ''}{effectiveStartPose.dxMm},
                        {effectiveStartPose.dyMm >= 0 ? '+' : ''}{effectiveStartPose.dyMm})mm ·{' '}
                        {effectiveStartPose.dYawDeg >= 0 ? '+' : ''}{effectiveStartPose.dYawDeg.toFixed(1)}°
                      </span>
                      <span
                        className="font-semibold shrink-0"
                        style={{
                          color: effectiveStartPose.boxExceed.maxMm > 0 ? 'var(--danger)' : 'var(--success)',
                        }}
                      >
                        {effectiveStartPose.boxExceed.maxMm > 0
                          ? `越框 +${effectiveStartPose.boxExceed.maxMm}mm`
                          : '蓝框内贴合 ✓'}
                      </span>
                      <span className="truncate stage-hide-sm" style={{ color: 'var(--text-muted)' }}>
                        拖车平移 · 拖柄调角 · 右键归零
                      </span>
                    </>
                  ) : cursorWorld && cursorGrid ? (
                    <>
                      <span>
                        X <strong style={{ color: 'var(--text-primary)' }}>{cursorWorld.x.toFixed(3)}m</strong>
                      </span>
                      <span>
                        Y <strong style={{ color: 'var(--text-primary)' }}>{cursorWorld.y.toFixed(3)}m</strong>
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>
                        ({cursorGrid.x},{cursorGrid.y})
                      </span>
                      {hoveredEdgeId && (
                        <span className="font-bold" style={{ color: 'var(--accent-text)' }}>
                          {hoveredEdgeId}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="truncate" style={{ color: 'var(--text-muted)' }}>
                      {toolMode === 'select'
                        ? '拖拐点 (Shift吸附 50mm) · 双击插点 · 右键删点'
                        : toolMode === 'startPose'
                          ? '拖起跑车体平移 (Shift 5mm) · 拖车头圆柄调偏角 (Shift 1°) · 右键归零'
                          : toolMode === 'topoToggle'
                            ? '点击 A~I 走廊切换通畅 / 封锁'
                            : toolMode === 'obstacle'
                              ? '点击场地放 φ50mm 障碍 · 右键擦除'
                              : toolMode === 'erase'
                                ? '点击擦除动态障碍'
                                : '点击发送米制 SET_TARGET'}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 监控模式专用：仅鼠标悬停地图时按需浮现的世界坐标胶囊（普通模式已并入地图下方状态行） */}
        {monitorMode && cursorWorld && cursorGrid && (
          <div
            className="hud-pill pointer-events-none absolute bottom-3 left-3 z-20 px-3 py-1 text-[11px] font-mono-num flex items-center gap-2.5"
            style={{ color: 'var(--text-secondary)' }}
          >
            <span>
              X <strong style={{ color: 'var(--text-primary)' }}>{cursorWorld.x.toFixed(3)}m</strong>
            </span>
            <span>
              Y <strong style={{ color: 'var(--text-primary)' }}>{cursorWorld.y.toFixed(3)}m</strong>
            </span>
            <span style={{ color: 'var(--text-muted)' }}>
              ({cursorGrid.x},{cursorGrid.y})
            </span>
            {hoveredEdgeId && (
              <span className="font-bold" style={{ color: 'var(--accent-text)' }}>
                {hoveredEdgeId}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default FieldCanvas;
