import React, { useEffect, useMemo, useState } from 'react';
import { CanvasLayerVisibility, WorkbenchRole } from '../types';
import { getEffectiveStartPose, getStartYawDeg, getStationPositions } from '../core/constants';
import { buildDilatedOccupancyGrid } from '../core/astar';
import { buildSegmentTrajectory } from '../core/trajectory';
import { checkSegmentCollision } from '../core/collision';
import { createBuiltinRouteGroups, loadSavedGroupsStore } from '../core/routeGroupBuilder';
import { useFsmState, useTelemetrySnapshot, useTelemetryTrail } from '../core/telemetryStore';
import { useComm } from '../contexts/CommContext';
import { useAppToast } from '../contexts/AppToastContext';
import { useTheme } from '../hooks/useTheme';
import { useUiScale } from '../hooks/useUiScale';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import FieldCanvas from '../components/canvas/FieldCanvas';
import { MonitorTopBar } from '../components/canvas/HudOverlays';
import {
  PiTaskCodeBanner,
  PiTelemetryMiniPanel,
  PiVisionLivePane,
  useVisionHealthPoll,
} from '../components/canvas/PiCockpitView';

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
 * 树莓派 7 寸零触控独立赛场壳（?mode=pi）
 * - 与 PC 调试模块物理隔离：不加载路径编辑器、弹窗、VideoPanel 或回放引擎
 * - 每个视觉区域套独立 SectionErrorBoundary，确保巨字任务码与顶栏急停永不白屏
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

  // 只读加载本地已固化/保存的当前路线组，用于 7 寸屏背景轨迹与站点渲染
  const routeSnapshot = useMemo(() => {
    const saved = loadSavedGroupsStore();
    const groups = saved?.groups?.length ? saved.groups : createBuiltinRouteGroups();
    const activeIdx = Math.max(
      0,
      groups.findIndex((g) => g.id === saved?.activeGroupId)
    );
    const activeGroup = groups[activeIdx] ?? groups[0];
    const stations = getStationPositions(
      activeGroup.qrBoardYGrid,
      activeGroup.stationOffsets,
      activeGroup.materialYGrid ?? 24
    );
    const effectiveStartPose = getEffectiveStartPose(
      activeGroup.startParking,
      activeGroup.startPoseOffset
    );
    const occupancyGrid = buildDilatedOccupancyGrid(activeGroup.obstacles);
    const blockedEdgeSet = new Set(activeGroup.blockedEdges);

    let prevYaw = getStartYawDeg(activeGroup.startParking);
    const trajectories = activeGroup.segments.map((seg) => {
      const t = buildSegmentTrajectory(seg, prevYaw, activeGroup.obstacles);
      prevYaw = seg.goalYawDeg;
      return t;
    });
    const collisionReports = trajectories.map((t) =>
      checkSegmentCollision(t, activeGroup.obstacles)
    );
    const minClearanceMm = collisionReports.reduce(
      (min, r) => (r.minClearanceMm < min ? r.minClearanceMm : min),
      Infinity
    );
    const unsafeSegmentCount = collisionReports.filter((r) => !r.isSafe).length;
    const totalTravelTimeS = trajectories.reduce((sum, t) => sum + t.travelTimeS, 0);

    return {
      activeGroup,
      activeIdx,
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
  }, []);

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
          onEmergencyStop={serial.emergencyStop}
          theme={theme}
          onCycleTheme={cycleTheme}
          uiScalePercent={uiScale.scalePercent}
          onZoomIn={() => uiScale.zoomIn(0.05)}
          onZoomOut={() => uiScale.zoomOut(0.05)}
          onResetZoom={uiScale.resetZoom}
          onSendStart={() => {
            // Pi 端侧发车：若已固化过 W25Q64 Flash 路线则发 route_idx=0（启动 Flash G0），否则发当前内置组下标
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
            serial.client
              .sendStart(
                routeSnapshot.activeGroup.startParking === 'parking1' ? 1 : 2,
                routeIdx
              )
              .catch((e) => pushToast(`发送 START 失败: ${e}`, 'error'));
          }}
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
          className="w-[40%] min-w-[280px] h-full border-l flex flex-col overflow-hidden"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {/* 右上 60%：实时视觉流 + 顶部 24px 切换条 + 底部 26px 极窄结果信息条 */}
          <div className="h-[60%] min-h-0 flex flex-col overflow-hidden">
            <SectionErrorBoundary name="SCARA 实时视觉画面">
              <PiVisionLivePane
                visionUrl={visionUrl}
                health={visionPoll.health}
                online={visionPoll.online}
              />
            </SectionErrorBoundary>
          </div>

          {/* 右下 40%：左严格 1:1 全高正方形地图 + 右赛场核心数据仪表卡 */}
          <div
            className="flex-1 min-h-0 border-t flex overflow-hidden"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="aspect-square h-full max-w-[58%] shrink-0 flex flex-col overflow-hidden">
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
                  currentGlobalVmax={routeSnapshot.activeGroup.segments[0]?.maxVelMps ?? 0.88}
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
              />
            </SectionErrorBoundary>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PiCockpitApp;
