import React, { useRef, useEffect, useState, useCallback } from 'react';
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
import { RecordedCarPose, TelemetryAnalysisReport } from '../../core/telemetryAnalysis';
import { ScaraActionsManifest } from '../../core/scaraManifest';
import {
  getStartPoseRotHandle,
  renderFieldCanvas,
  StartPoseInteractionState,
} from './fieldRenderer';
import { LeftToolDock, TopHudPill } from './CanvasToolbar';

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

  // ResizeObserver 自适应正方形高分屏尺寸（监控模式独立纯净舞台，普通模式为顶栏浮岛与外置图例留出安全边距）
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const padH = monitorMode ? (compactMonitor ? 14 : 28) : 134;
      const padW = monitorMode ? (compactMonitor ? 14 : 28) : 164;
      const maxCap = monitorMode ? 760 : 960;
      const side = Math.max(200, Math.min(maxCap, Math.floor(Math.min(rect.width - padW, rect.height - padH))));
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

  // 轻量轨迹流动光粒相位（低占用 ~25fps，省电模式自动关闭）
  useEffect(() => {
    if (perfLite) {
      setAnimPhase(0);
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
  }, [perfLite]);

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

  const handleMouseUp = () => {
    if (draggingStartPose) setDraggingStartPose(null);
    if (draggingWaypoint) setDraggingWaypoint(null);
  };

  const handleMouseLeave = () => {
    setCursorWorld(null);
    setHoveredEdgeId(null);
    setHoveredWaypoint(null);
    setDraggingWaypoint(null);
    setStartPoseHover('none');
    setDraggingStartPose(null);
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

  return (
    <div
      ref={wrapperRef}
      className="relative flex-1 min-h-0 w-full flex items-center justify-center select-none overflow-hidden"
      style={{ background: 'var(--bg-stage)' }}
    >
      {/* 非监控模式下展示悬浮工具坞与顶部速度/图层胶囊 */}
      {!monitorMode && (
        <>
          <LeftToolDock
            toolMode={toolMode}
            onToolModeChange={onToolModeChange}
            plannerEngine={plannerEngine}
            onPlannerEngineChange={onPlannerEngineChange}
            isSerialConnected={isSerialConnected}
            onReplanAll={onReplanAll}
          />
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
          />
        </>
      )}

      {/* 2.40×2.40m 主画布舞台（图例置于画布外部正上方，绝不遮挡右上角 P1 启停区） */}
      <div
        className="flex flex-col items-center"
        style={{ marginTop: monitorMode ? 0 : 40 }}
      >
        {!monitorMode && (
          <div
            className="hud-pill pointer-events-none mb-1.5 px-2.5 py-0.5 text-[10px] font-mono-num flex items-center gap-2.5"
            style={{ color: 'var(--text-secondary)' }}
          >
            {layers.colorMode === 'velocity' && (
              <span className="inline-flex items-center gap-1">
                <span>0.08</span>
                <span
                  className="inline-block w-12 h-1.5 rounded-full"
                  style={{ background: 'linear-gradient(90deg, #f59e0b 0%, #22d3ee 50%, #10b981 100%)' }}
                />
                <span>Vmax</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--cyan)' }} />
              <span>边走边转</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--warning)' }} />
              <span>原地转身</span>
            </span>
            {layers.showTelemetryTrail && telemetryAnalysis && telemetryAnalysis.points.length > 1 && (
              <span className="inline-flex items-center gap-1.5 pl-1 border-l" style={{ borderColor: 'var(--border-strong)' }}>
                <span>CTE</span>
                <span className="inline-flex items-center gap-0.5"><span className="w-2 h-2 rounded-full inline-block bg-[#10b981]" />&lt;15</span>
                <span className="inline-flex items-center gap-0.5"><span className="w-2 h-2 rounded-full inline-block bg-[#f59e0b]" />35</span>
                <span className="inline-flex items-center gap-0.5"><span className="w-2 h-2 rounded-full inline-block bg-[#f43f5e]" />&gt;35mm</span>
              </span>
            )}
          </div>
        )}

        <div
          className="relative rounded-xl overflow-hidden"
          style={{
            width: size,
            height: size,
            boxShadow: 'var(--shadow-lg)',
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

        {/* 地图正下方状态行：常驻操作提示 / 鼠标悬停时切换为世界坐标（完全在地图方块之外，绝不压住启停区） */}
        {!monitorMode && (
          <div
            className="hud-pill pointer-events-none mt-1.5 px-3 py-1 text-[11px] font-mono-num flex items-center gap-2.5 whitespace-nowrap overflow-hidden"
            style={{ color: 'var(--text-secondary)', maxWidth: size }}
          >
            {toolMode === 'startPose' && effectiveStartPose ? (
              <>
                <span style={{ color: 'var(--accent-text)' }}>
                  发车 Δ({effectiveStartPose.dxMm >= 0 ? '+' : ''}{effectiveStartPose.dxMm},
                  {effectiveStartPose.dyMm >= 0 ? '+' : ''}{effectiveStartPose.dyMm})mm ·{' '}
                  {effectiveStartPose.dYawDeg >= 0 ? '+' : ''}{effectiveStartPose.dYawDeg.toFixed(1)}°
                </span>
                <span
                  className="font-semibold"
                  style={{
                    color: effectiveStartPose.boxExceed.maxMm > 0 ? 'var(--danger)' : 'var(--success)',
                  }}
                >
                  {effectiveStartPose.boxExceed.maxMm > 0
                    ? `越框 +${effectiveStartPose.boxExceed.maxMm}mm`
                    : '蓝框内贴合 ✓'}
                </span>
                <span className="truncate" style={{ color: 'var(--text-muted)' }}>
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

      {/* 舞台右上角 Ghost 叠画参照胶囊（避开顶部工具栏，窄屏不重叠） */}
      {!monitorMode && ghostGroupName && (
        <div
          className="hud-pill absolute top-14 right-3 z-20 px-2.5 py-1 text-[11px] flex items-center gap-2"
          style={{
            borderColor: 'rgba(192, 132, 252, 0.5)',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="w-4 h-0.5 border-t-2 border-dashed inline-block"
            style={{ borderColor: '#c084fc' }}
          />
          <span className="truncate max-w-[180px]" title={`画布虚线叠加对比：${ghostGroupName}`}>
            Ghost: <strong>{ghostGroupName}</strong>
          </span>
          {onClearGhost && (
            <button
              type="button"
              onClick={onClearGhost}
              className="text-[10px] px-1 rounded hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
              title="关闭 Ghost 轨迹叠画"
            >
              ✕
            </button>
          )}
        </div>
      )}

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
  );
};

export default FieldCanvas;
