import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CanvasLayerVisibility,
  DynamicObstacle,
  ParkingId,
  TopoEdgeId,
  WorkbenchRole,
} from '../types';
import { FW_CFG, getEffectiveStartPose, getStartYawDeg, getStationPositions } from '../core/constants';
import { buildDilatedOccupancyGrid } from '../core/astar';
import { buildSegmentTrajectory } from '../core/trajectory';
import { checkSegmentCollision } from '../core/collision';
import { planTopologySegment } from '../core/topology';
import {
  createBuiltinRouteGroups,
  loadSavedGroupsStore,
  replanGroupSegments,
} from '../core/routeGroupBuilder';
import { DEFAULT_MISSION_GLOBAL_CONFIG, sanitizeMissionGlobalConfig } from '../core/missionPlaybook';
import { CyqmLidarScanPayload, mapCyqmScanToField, MappedLidarScanResult } from '../core/cyqmLidar';
import { useFsmState, useTelemetrySnapshot, useTelemetryTrail } from '../core/telemetryStore';
import { useComm } from '../contexts/CommContext';
import { useAppToast } from '../contexts/AppToastContext';
import { useTheme } from '../hooks/useTheme';
import { useUiScale } from '../hooks/useUiScale';
import { LidarCanvasOverlay } from '../hooks/useLidarScanUi';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import FieldCanvas from '../components/canvas/FieldCanvas';
import { MonitorTopBar } from '../components/canvas/HudOverlays';
import {
  PiTaskCodeBanner,
  PiTelemetryMiniPanel,
  PiVisionLivePane,
  useVisionHealthPoll,
} from '../components/canvas/PiCockpitView';
import { PiLaunchDock, PiLaunchPhase } from '../components/canvas/PiLaunchDock';

const PI_LAYERS: CanvasLayerVisibility = {
  showTopology: true,
  showDilation: false,
  showSafeRotZone: false,
  showEnvelope: false,
  showRawAstar: false,
  showTelemetryTrail: true,
  colorMode: 'velocity',
};

interface PiCockpitAppProps {
  onSwitchRole: (role: WorkbenchRole) => void;
}

/**
 * 树莓派 7 寸独立赛场驾驶舱（?mode=pi）
 * - 车上 7 寸触摸屏作为比赛现场唯一发车触发源：底部常驻防误触 0.5s 蓄力【发车发射台】+【复位/新圈】
 * - 发车后自动折叠为 1 行极简赛中进度条，确保左侧 60% 裁判巨字任务码零遮挡
 * - 内置本地 CYQM 550/450/400 真值映射与 8 段重规划闭环，预留真机 LIDAR_SCAN 接入位及 3.5s 超时自动兜底默认路线
 */
const PiCockpitApp: React.FC<PiCockpitAppProps> = ({ onSwitchRole }) => {
  const { pushToast } = useAppToast();
  const { theme, cycleTheme, effectiveTheme } = useTheme();
  const uiScale = useUiScale((pct) => pushToast(`界面缩放已调整为 ${pct}%`, 'info'));
  const { serial, qrScanner, taskCode, taskInfo, visionUrl } = useComm();
  const telemetry = useTelemetrySnapshot();
  const telemetryTrail = useTelemetryTrail();
  const fsmState = useFsmState();
  const [perfLite, setPerfLite] = useState(true);

  const visionPoll = useVisionHealthPoll(visionUrl, true, 500);

  // 安全防呆：进入 Pi 端侧赛场模式自动确保二维码走「现场直通 H7」
  useEffect(() => {
    if (qrScanner.status.forwardMode === 'debug_intercept') {
      qrScanner.setForwardMode('live', true);
    }
  }, [qrScanner.status.forwardMode, qrScanner.setForwardMode]);

  // 初始加载已保存/固化的基线路线组（支持在 7 寸屏现场切换 P1/P2 与接收动态雷达障碍重算）
  const initialStore = useMemo(() => {
    const saved = loadSavedGroupsStore();
    const groups = saved?.groups?.length ? saved.groups : createBuiltinRouteGroups();
    const activeIdx = Math.max(
      0,
      groups.findIndex((g) => g.id === saved?.activeGroupId)
    );
    const activeGroup = groups[activeIdx] ?? groups[0];
    const missionCfg = sanitizeMissionGlobalConfig(activeGroup.missionConfig ?? DEFAULT_MISSION_GLOBAL_CONFIG);
    return { activeGroup, activeIdx, missionCfg };
  }, []);

  const [selectedParking, setSelectedParking] = useState<ParkingId>(initialStore.activeGroup.startParking);
  const [lidarEnabled, setLidarEnabled] = useState<boolean>(
    initialStore.missionCfg.preStartLidarEnabled ?? true
  );
  const [liveBlockedEdges, setLiveBlockedEdges] = useState<TopoEdgeId[]>(
    initialStore.activeGroup.blockedEdges
  );
  const [liveObstacles, setLiveObstacles] = useState<DynamicObstacle[]>(
    initialStore.activeGroup.obstacles
  );
  const [lastLidarScan, setLastLidarScan] = useState<MappedLidarScanResult | null>(null);
  const [launchPhase, setLaunchPhase] = useState<PiLaunchPhase>('ready');
  const [lidarFrameCount, setLidarFrameCount] = useState(0);

  const timeoutTimerRef = useRef<number | null>(null);
  const clearLaunchTimers = useCallback(() => {
    if (timeoutTimerRef.current !== null) {
      window.clearTimeout(timeoutTimerRef.current);
      timeoutTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearLaunchTimers, [clearLaunchTimers]);

  // 动态路线快照：跟随 7 寸屏选中的 P1/P2 与实车雷达障碍即时重算 8 段路径与 SAT 碰撞报告
  const routeSnapshot = useMemo(() => {
    const base = initialStore.activeGroup;
    const parkingChanged = selectedParking !== base.startParking;
    let workingGroup = {
      ...base,
      startParking: selectedParking,
      blockedEdges: liveBlockedEdges,
      obstacles: liveObstacles,
    };

    if (parkingChanged || liveBlockedEdges !== base.blockedEdges) {
      // 同步调整首段起点与末段终点对应的启停区，再按当前阻断走廊重算全部 8 段
      const adjustedSegs = workingGroup.segments.map((seg, i, arr) => {
        if (i === 0) return { ...seg, fromStation: selectedParking };
        if (i === arr.length - 1) return { ...seg, toStation: selectedParking };
        return seg;
      });
      workingGroup = replanGroupSegments({ ...workingGroup, segments: adjustedSegs });
    }

    const stations = getStationPositions(
      workingGroup.qrBoardYGrid,
      workingGroup.stationOffsets,
      workingGroup.materialYGrid ?? 24
    );
    const effectiveStartPose = getEffectiveStartPose(
      workingGroup.startParking,
      workingGroup.startPoseOffset
    );
    const occupancyGrid = buildDilatedOccupancyGrid(workingGroup.obstacles);
    const blockedEdgeSet = new Set(workingGroup.blockedEdges);

    let prevYaw = getStartYawDeg(workingGroup.startParking);
    const trajectories = workingGroup.segments.map((seg) => {
      const safeSeg =
        seg.waypoints.length >= 2
          ? seg
          : {
              ...seg,
              waypoints: planTopologySegment(
                seg.fromStation,
                seg.toStation,
                stations,
                blockedEdgeSet
              ).waypoints,
            };
      const t = buildSegmentTrajectory(safeSeg, prevYaw, workingGroup.obstacles);
      prevYaw = safeSeg.goalYawDeg;
      return t;
    });
    const collisionReports = trajectories.map((t) =>
      checkSegmentCollision(t, workingGroup.obstacles)
    );
    const minClearanceMm = collisionReports.reduce(
      (min, r) => (r.minClearanceMm < min ? r.minClearanceMm : min),
      Infinity
    );
    const unsafeSegmentCount = collisionReports.filter((r) => !r.isSafe).length;
    const totalTravelTimeS = trajectories.reduce((sum, t) => sum + t.travelTimeS, 0);

    return {
      activeGroup: workingGroup,
      activeIdx: initialStore.activeIdx,
      stations,
      effectiveStartPose,
      occupancyGrid,
      blockedEdgeSet,
      trajectories,
      collisionReports,
      minClearanceMm: Number.isFinite(minClearanceMm) ? minClearanceMm : 0,
      unsafeSegmentCount,
      totalTravelTimeS,
    };
  }, [initialStore, selectedParking, liveBlockedEdges, liveObstacles]);

  const resolveStartRouteIdx = useCallback(() => {
    let routeIdx = routeSnapshot.activeIdx;
    try {
      const raw = localStorage.getItem('gc2027_sync_records_v1');
      if (raw) {
        const recs = JSON.parse(raw);
        if (recs && typeof recs === 'object') {
          const hasFlash = Object.values(recs).some((r: any) => Boolean(r?.flashFingerprint));
          if (hasFlash) routeIdx = 0;
        }
      }
    } catch {
      // ignore
    }
    return routeIdx;
  }, [routeSnapshot.activeIdx]);

  const sendDirectStart = useCallback(
    async (isFallback = false) => {
      const parkingNum = selectedParking === 'parking1' ? 1 : 2;
      const routeIdx = resolveStartRouteIdx();
      setLaunchPhase(isFallback ? 'fallback_running' : 'running');
      if (serial.isConnected) {
        try {
          await serial.client.sendStart(parkingNum, routeIdx);
        } catch (e) {
          pushToast(`发送 START 失败: ${e}`, 'error');
        }
      } else {
        pushToast(
          isFallback
            ? `雷达超时兜底：已进入默认路线状态（H7 未连接，仅更新屏态）`
            : `已触发 P${parkingNum} 发车指令（当前 H7 未连接）`,
          'warning'
        );
      }
    },
    [selectedParking, resolveStartRouteIdx, serial.isConnected, serial.client, pushToast]
  );

  /**
   * 预留给后续新对话接入真实 H7 LIDAR_SCAN 帧的车载树莓派本地处理入口：
   * 收到即按 550/450/400 真值重算 8 段路径，成功自动切 running 并折叠，异常立即自动兜底默认路线
   */
  const handleIncomingPiLidarScan = useCallback(
    (payload: CyqmLidarScanPayload) => {
      clearLaunchTimers();
      const mapped = mapCyqmScanToField(payload, selectedParking);
      setLastLidarScan(mapped);
      setLidarFrameCount(14);
      if (!payload.ok || !mapped.topologyConnected) {
        pushToast('雷达扫障异常 · 已自动兜底改跑 Flash 默认路线', 'warning');
        void sendDirectStart(true);
        return;
      }
      setLaunchPhase('replanning');
      setLiveBlockedEdges(mapped.blockedEdges);
      setLiveObstacles(mapped.obstacles);
      void sendDirectStart(false);
    },
    [clearLaunchTimers, selectedParking, pushToast, sendDirectStart]
  );
  // 挂载到 window 调试钩子，便于新对话协议接入与现场排查无警告
  useEffect(() => {
    (window as any).__gc2027PiApplyLidarScan = handleIncomingPiLidarScan;
    return () => {
      delete (window as any).__gc2027PiApplyLidarScan;
    };
  }, [handleIncomingPiLidarScan]);

  /** 7 寸屏按住 0.5s 确认发车入口 */
  const handleLaunchConfirmed = useCallback(() => {
    clearLaunchTimers();
    if (!lidarEnabled) {
      if (serial.isConnected) {
        pushToast(`P${selectedParking === 'parking1' ? 1 : 2} 直发默认路线起跑！`, 'success');
      }
      void sendDirectStart(false);
      return;
    }

    // 开启启停区 CYQM 雷达扫障：进入伸舵机/等14圈扫障态，并启动超时自动兜底保护（绝不原地趴窝）
    const timeoutMs = initialStore.missionCfg.lidarScanTimeoutMs ?? 3500;
    setLaunchPhase('lidar_extending');
    setLidarFrameCount(0);
    pushToast(
      `已触发发车：等待启停区 CYQM 雷达扫障（${(timeoutMs / 1000).toFixed(1)}s 超时自动兜底默认路线）`,
      'info'
    );

    if (serial.isConnected) {
      const parkingNum = selectedParking === 'parking1' ? 1 : 2;
      void serial.client.sendStart(parkingNum, resolveStartRouteIdx()).catch((e) => {
        pushToast(`发送 START 失败: ${e}`, 'error');
      });
    }

    timeoutTimerRef.current = window.setTimeout(() => {
      setLaunchPhase('fallback_running');
      pushToast('启停区雷达超时未锁果 · 已自动兜底改跑 Flash 默认路线', 'warning');
    }, timeoutMs);
  }, [
    clearLaunchTimers,
    lidarEnabled,
    selectedParking,
    initialStore.missionCfg.lidarScanTimeoutMs,
    serial.isConnected,
    serial.client,
    resolveStartRouteIdx,
    pushToast,
    sendDirectStart,
  ]);

  /** 一键复位 / 重开新圈（跑完一圈或急停后原地复跑，无需切回 PC 模式） */
  const handleResetNewRun = useCallback(() => {
    clearLaunchTimers();
    setLaunchPhase('ready');
    setLidarFrameCount(0);
    setLastLidarScan(null);
    setLiveBlockedEdges(initialStore.activeGroup.blockedEdges);
    setLiveObstacles(initialStore.activeGroup.obstacles);
    serial.clearTrail();
    if (serial.isConnected) {
      void serial.client.sendFrame('RESET', {}, { silent: true }).catch(() => {});
    }
    pushToast('已复位本轮赛程与轨迹，可重新选区并按住 0.5s 发起新圈', 'success');
  }, [clearLaunchTimers, initialStore.activeGroup, serial, pushToast]);

  const piLidarOverlay: LidarCanvasOverlay | null = useMemo(() => {
    if (launchPhase === 'ready' && !lastLidarScan) return null;
    const stageMap: Record<PiLaunchPhase, LidarCanvasOverlay['stage']> = {
      ready: 'idle',
      lidar_extending: 'extending',
      lidar_scanning: 'scanning',
      replanning: 'auto_sent',
      running: 'auto_sent',
      fallback_running: 'fallback',
    };
    return {
      stage: stageMap[launchPhase],
      sweepPhase: lidarFrameCount / 14,
      frameCount: lidarFrameCount,
      showGrid5x5: false,
      lastScan: lastLidarScan,
    };
  }, [launchPhase, lidarFrameCount, lastLidarScan]);

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      <SectionErrorBoundary name="赛场顶部监控栏" compact>
        <MonitorTopBar
          workbenchRole="pi"
          onWorkbenchRoleChange={onSwitchRole}
          telemetry={telemetry}
          isSerialConnected={serial.isConnected}
          transportMode={serial.transportMode}
          minClearanceMm={routeSnapshot.minClearanceMm}
          unsafeSegmentCount={routeSnapshot.unsafeSegmentCount}
          totalTravelTimeS={routeSnapshot.totalTravelTimeS}
          hasCteOverlay={false}
          showVisionDock={false}
          onToggleVisionDock={() => {}}
          onOpenSerialConnect={() => onSwitchRole('pc')}
          onExitMonitor={() => onSwitchRole('pc')}
          onEmergencyStop={() => {
            clearLaunchTimers();
            serial.emergencyStop();
            setLaunchPhase('ready');
          }}
          theme={theme}
          onCycleTheme={cycleTheme}
          uiScalePercent={uiScale.scalePercent}
          onZoomIn={() => uiScale.zoomIn(0.05)}
          onZoomOut={() => uiScale.zoomOut(0.05)}
          onResetZoom={uiScale.resetZoom}
          onSendStart={handleLaunchConfirmed}
          onRequestBlackbox={serial.requestBlackbox}
          blackboxLoading={serial.blackboxLoading}
          qrPortOpen={qrScanner.status.open}
          qrPortName={qrScanner.status.port}
          qrH7Delivery={qrScanner.status.h7Delivery}
        />
      </SectionErrorBoundary>

      {/* 主体左右分栏：左 60% 巨字任务码纵向主区 + 右 40%（上 60% 实时视觉流 / 下 40% 实时定位地图） */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="w-[60%] min-w-0 h-full flex flex-col overflow-hidden">
          <SectionErrorBoundary name="裁判巨字任务码主区">
            <PiTaskCodeBanner
              taskCode={taskCode}
              taskInfo={taskInfo}
              liveQrText={visionPoll.online ? visionPoll.health?.target?.qr_text : undefined}
            />
          </SectionErrorBoundary>
        </div>

        <div
          className="w-[40%] min-w-[280px] h-full border-l-4 flex flex-col overflow-hidden"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          {/* 右上 52%：实时视觉流（留足 48% 高度给右下正方形地图与地图右侧大号发车/看板区） */}
          <div className="h-[52%] min-h-0 flex flex-col overflow-hidden">
            <SectionErrorBoundary name="SCARA 实时视觉画面">
              <PiVisionLivePane
                visionUrl={visionUrl}
                health={visionPoll.health}
                online={visionPoll.online}
              />
            </SectionErrorBoundary>
          </div>

          {/* 右下 48%：左严格 1:1 正方形地图 + 右「赛前大按钮发车区 ↔ 赛中实时数据看板」自动切换 */}
          <div
            className="flex-1 min-h-0 border-t-4 flex overflow-hidden"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <div className="aspect-square h-full max-w-[52%] shrink-0 flex flex-col overflow-hidden">
              <SectionErrorBoundary name="实时定位地图">
                <FieldCanvas
                  theme={effectiveTheme}
                  monitorMode={true}
                  compactMonitor={true}
                  perfLite={perfLite}
                  onTogglePerfLite={() => setPerfLite((v) => !v)}
                  toolMode="select"
                  onToolModeChange={() => {}}
                  plannerEngine={routeSnapshot.activeGroup.plannerEngine}
                  onPlannerEngineChange={() => {}}
                  currentGlobalVmax={routeSnapshot.activeGroup.segments[0]?.maxVelMps ?? FW_CFG.DEFAULT_VMAX_MPS}
                  onApplySpeedPreset={() => {}}
                  startParking={routeSnapshot.activeGroup.startParking}
                  effectiveStartPose={routeSnapshot.effectiveStartPose}
                  qrBoardYGrid={routeSnapshot.activeGroup.qrBoardYGrid}
                  stations={routeSnapshot.stations}
                  obstacles={routeSnapshot.activeGroup.obstacles}
                  occupancyGrid={routeSnapshot.occupancyGrid}
                  blockedEdgeSet={routeSnapshot.blockedEdgeSet}
                  segments={routeSnapshot.activeGroup.segments}
                  selectedSegmentIndex={0}
                  trajectories={routeSnapshot.trajectories}
                  ghostTrajectories={null}
                  ghostGroupName={null}
                  collisionReports={routeSnapshot.collisionReports}
                  layers={PI_LAYERS}
                  onToggleLayer={() => {}}
                  playbackPose={null}
                  telemetry={telemetry}
                  telemetryTrail={telemetryTrail}
                  telemetryAnalysis={null}
                  isSerialConnected={serial.isConnected}
                  lidarOverlay={piLidarOverlay}
                  onMoveWaypoint={() => {}}
                  onInsertWaypoint={() => {}}
                  onDeleteWaypoint={() => {}}
                  onToggleTopoEdge={() => {}}
                  onAddObstacle={() => {}}
                  onEraseObstacle={() => {}}
                  onRandomObstacles={() => {}}
                  onClearObstacles={() => {}}
                  onReplanAll={() => {}}
                />
              </SectionErrorBoundary>
            </div>

            {launchPhase === 'running' || launchPhase === 'fallback_running' ? (
              <SectionErrorBoundary name="赛场实时数据面板" compact>
                <PiTelemetryMiniPanel
                  telemetry={telemetry}
                  fsm={fsmState}
                  isSerialConnected={serial.isConnected}
                  qrPortOpen={qrScanner.status.open}
                  qrDelivery={qrScanner.status.h7Delivery}
                  activeGroupName={routeSnapshot.activeGroup.name}
                  minClearanceMm={routeSnapshot.minClearanceMm}
                  unsafeSegmentCount={routeSnapshot.unsafeSegmentCount}
                  totalTravelTimeS={routeSnapshot.totalTravelTimeS}
                  onResetNewRun={handleResetNewRun}
                  launchBadge={
                    launchPhase === 'fallback_running'
                      ? `P${selectedParking === 'parking1' ? 1 : 2} · 兜底默认`
                      : liveBlockedEdges.length > 0
                        ? `P${selectedParking === 'parking1' ? 1 : 2} · ${liveBlockedEdges.join('/')}`
                        : `P${selectedParking === 'parking1' ? 1 : 2} · 畅通`
                  }
                />
              </SectionErrorBoundary>
            ) : (
              <SectionErrorBoundary name="7寸屏地图右侧发车控制区" compact>
                <PiLaunchDock
                  parking={selectedParking}
                  onSelectParking={(p) => {
                    setSelectedParking(p);
                    pushToast(`发车区已切换为 ${p === 'parking1' ? 'P1 右下启停区' : 'P2 左下启停区'}`, 'info');
                  }}
                  lidarEnabled={lidarEnabled}
                  onToggleLidar={() => setLidarEnabled((v) => !v)}
                  lidarTimeoutMs={initialStore.missionCfg.lidarScanTimeoutMs ?? 3500}
                  isSerialConnected={serial.isConnected}
                  isVisionOnline={visionPoll.online}
                  phase={launchPhase}
                  frameCount={lidarFrameCount}
                  onLaunchConfirmed={handleLaunchConfirmed}
                  onResetNewRun={handleResetNewRun}
                  onShortTapHint={() => pushToast('防搬车误触：请按住红色发车按钮 0.5 秒触发', 'info')}
                />
              </SectionErrorBoundary>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PiCockpitApp;
