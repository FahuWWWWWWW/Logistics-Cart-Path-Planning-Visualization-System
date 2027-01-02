import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CanvasLayerVisibility,
  CanvasToolMode,
  DesktopAppMeta,
  FirmwareDirInfo,
  FirmwareTaskKind,
  HeaderExportMode,
  isElectronDesktop,
  RouteSegmentConfig,
  TopoEdgeId,
  WorkbenchRole,
} from '../types';
import { getEffectiveStartPose, SPEED_PRESETS } from '../core/constants';
import { degToRad } from '../core/coords';
import { evaluateLidarReplanSafety } from '../core/cyqmLidar';
import {
  buildProjectJson,
  buildRouteGroupsJson,
  downloadTextFile,
  generatePresetRouteHeader,
  generatePresetRouteHeaderBundle,
  parseRouteImportJson,
} from '../core/exporter';
import {
  analyzeTelemetryRecording,
  computeDualCarSyncDelta,
  generateTelemetryMarkdownReport,
  sampleRecordingAtTime,
} from '../core/telemetryAnalysis';
import { computeGroupFingerprint, evaluateRouteGroup, resolveMcuStartRouteIdx } from '../core/routeAnalytics';
import { useTelemetrySnapshot, useTelemetryTrail } from '../core/telemetryStore';
import { useAppToast } from '../contexts/AppToastContext';
import { useComm } from '../contexts/CommContext';
import { usePlannerContext } from '../contexts/PlannerContext';
import { useTheme } from '../hooks/useTheme';
import { useUiScale } from '../hooks/useUiScale';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import TopBar from '../components/layout/TopBar';
import WorkspaceRail, { PcWorkspaceId } from '../components/layout/WorkspaceRail';
import BottomLogDrawer from '../components/layout/BottomLogDrawer';
import FieldCanvas from '../components/canvas/FieldCanvas';
import {
  ActiveScaraTaskBanner,
  AttitudeCompactChip,
  MonitorSidePanel,
  MonitorTopBar,
  VisionMonitorDock,
} from '../components/canvas/HudOverlays';
import {
  describeSegmentTaskSummary,
  resolveSegmentScaraAction,
  resolveSegmentTaskProfile,
} from '../core/missionPlaybook';
import { useVisionHealthPoll } from '../components/canvas/PiCockpitView';
import PlaybackBar from '../components/canvas/PlaybackBar';
import RightWorkbench, { WorkbenchTab } from '../components/workbench/RightWorkbench';
import RouteGroupBar from '../components/workbench/RouteGroupBar';
import SegmentList from '../components/workbench/SegmentList';
import SegmentEditor from '../components/workbench/SegmentEditor';
import SerialTelemetryTab from '../components/workbench/SerialTelemetryTab';
import FieldExportTab from '../components/workbench/FieldExportTab';
import TaskScoreModal from '../components/modals/TaskScoreModal';
import ProtocolModal from '../components/modals/ProtocolModal';
import CollisionConfirmModal from '../components/modals/CollisionConfirmModal';
import CreateRouteGroupModal from '../components/modals/CreateRouteGroupModal';
import PreflightCompareModal, { GroupSyncRecord } from '../components/modals/PreflightCompareModal';
import BlackboxCalibrationModal from '../components/modals/BlackboxCalibrationModal';
import MissionPlaybookModal from '../components/modals/MissionPlaybookModal';
import CommandPalette, { CommandItem } from '../components/modals/CommandPalette';
import { useLidarScanUi } from '../hooks/useLidarScanUi';

// 扩展子工作台按需懒加载：切到哪个才挂载哪个，互不干扰
const VisionWorkspace = React.lazy(() => import('../workspaces/VisionWorkspace'));
const ScaraWorkspace = React.lazy(() => import('../workspaces/ScaraWorkspace'));
const FsmHardwareWorkspace = React.lazy(() => import('../workspaces/FsmHardwareWorkspace'));
const ManualRcWorkspace = React.lazy(() => import('../workspaces/ManualRcWorkspace'));

const PERF_LITE_KEY = 'gc2027_perf_lite_v1';
const SYNC_RECORDS_KEY = 'gc2027_sync_records_v1';
const FIRMWARE_DIR_KEY = 'gc2027_firmware_dir_v1';

function loadSyncRecords(): Record<string, GroupSyncRecord> {
  try {
    const raw = localStorage.getItem(SYNC_RECORDS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** 局部订阅 10Hz 遥测的顶栏桥接，彻底隔离 PcStudioApp 顶层重渲染 */
const LiveTopBarBridge: React.FC<
  Omit<React.ComponentProps<typeof TopBar>, 'telemetry'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  return <TopBar {...props} telemetry={telemetry} />;
};

const LiveMonitorTopBarBridge: React.FC<
  Omit<React.ComponentProps<typeof MonitorTopBar>, 'telemetry'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  return <MonitorTopBar {...props} telemetry={telemetry} />;
};

const LiveFieldCanvasBridge: React.FC<
  Omit<React.ComponentProps<typeof FieldCanvas>, 'telemetry' | 'telemetryTrail'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  const telemetryTrail = useTelemetryTrail();
  return <FieldCanvas {...props} telemetry={telemetry} telemetryTrail={telemetryTrail} />;
};

const LiveAttitudeBridge: React.FC<
  Omit<React.ComponentProps<typeof AttitudeCompactChip>, 'telemetry'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  return <AttitudeCompactChip {...props} telemetry={telemetry} />;
};

const LiveMonitorSideBridge: React.FC<
  Omit<React.ComponentProps<typeof MonitorSidePanel>, 'telemetry'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  return <MonitorSidePanel {...props} telemetry={telemetry} />;
};

const LivePreflightModalBridge: React.FC<
  Omit<React.ComponentProps<typeof PreflightCompareModal>, 'telemetry'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  return <PreflightCompareModal {...props} telemetry={telemetry} />;
};

interface PcStudioAppProps {
  onSwitchRole: (role: WorkbenchRole) => void;
}

const PcStudioApp: React.FC<PcStudioAppProps> = ({ onSwitchRole }) => {
  const { pushToast } = useAppToast();
  const { theme, cycleTheme, effectiveTheme } = useTheme();
  const uiScale = useUiScale(
    useCallback((pct: number) => pushToast(`界面缩放已调整为 ${pct}%`, 'info'), [pushToast]),
    'pc'
  );
  const { planner, playback, scaraManifest, scaraAllowFallback } = usePlannerContext();
  const { serial, qrScanner, taskCode, taskInfo, stats, resetStats, visionUrl } = useComm();

  const activeScaraTask = useMemo<ActiveScaraTaskBanner | null>(() => {
    const buildBanner = (
      segIdx: number,
      source: 'sim' | 'live',
      remainS?: number
    ): ActiveScaraTaskBanner | null => {
      const seg = planner.segments[segIdx];
      if (!seg) return null;
      const scaraMatch = resolveSegmentScaraAction(seg, scaraManifest, scaraAllowFallback);
      const profile = resolveSegmentTaskProfile(seg);
      const taskSummary = describeSegmentTaskSummary(seg, scaraManifest, scaraAllowFallback);
      const totalS = seg.dwellMs > 0 ? seg.dwellMs / 1000 : undefined;
      if (profile.op === 'scan_qr') {
        return {
          kind: 'qr',
          name: '二维码识别',
          stepCount: 0,
          source,
          remainS,
          totalS,
          taskSummary,
        };
      }
      if (scaraMatch) {
        return {
          kind: 'scara',
          name: scaraMatch.action.name,
          stepCount: scaraMatch.action.stepCount,
          source,
          remainS,
          totalS,
          taskSummary,
        };
      }
      if (profile.op !== 'none') {
        return {
          kind: 'scara',
          name: seg.name,
          stepCount: 0,
          source,
          remainS,
          totalS,
          taskSummary,
        };
      }
      return null;
    };

    if (serial.raceRunner.status === 'dwelling') {
      return buildBanner(serial.raceRunner.currentIndex, 'live');
    }
    if (playback.pose?.isDwelling) {
      return buildBanner(playback.pose.segmentIndex, 'sim', playback.pose.dwellRemainingS);
    }
    return null;
  }, [
    scaraManifest,
    scaraAllowFallback,
    serial.raceRunner.status,
    serial.raceRunner.currentIndex,
    playback.pose,
    planner.segments,
  ]);

  const telemetryAnalysis = useMemo(
    () => analyzeTelemetryRecording(serial.activeRecording, planner.segments, planner.trajectories),
    [serial.activeRecording, planner.segments, planner.trajectories]
  );

  const lidarUi = useLidarScanUi({
    startParking: planner.startParking,
    isSerialConnected: serial.isConnected,
    onApplyObstacles: (blockedEdges, obstacles) => {
      planner.applyLidarObstacles(blockedEdges, obstacles);
      playback.reset();
    },
    onClearObstacles: () => {
      planner.clearObstacles();
      playback.reset();
    },
    onDispatchPlannedRoute: (scan) => {
      const safety = evaluateLidarReplanSafety(planner.activeGroup, scan);
      if (!safety.isSafeToDispatch) {
        pushToast(
          `安全门禁拦截 RAM 下发：${safety.reason ?? '路径存在碰撞风险'}，请人工核对！`,
          'error'
        );
        return 'blocked';
      }
      if (!serial.isConnected) {
        pushToast(
          `CYQM 0碰撞重算完成（最小净空 +${safety.minClearanceMm.toFixed(0)}mm），连接 H7 后即可 RAM 极速放行`,
          'info'
        );
        return 'offline';
      }
      if (serial.isReadonlyObserver) {
        pushToast(
          `只读围观态：已在本地地图同步避障预演（由主控「${serial.bridgeMeta.controllerLabel || '车端'}」负责 RAM 放行）`,
          'info'
        );
        return 'offline';
      }
      const startPose = getEffectiveStartPose(
        safety.group.startParking,
        safety.group.startPoseOffset
      );
      const parkNum: 1 | 2 = safety.group.startParking === 'parking1' ? 1 : 2;
      void serial.dispatchRouteToRam({
        name: `CYQM P${parkNum} (${scan.blockedEdges.join('/') || '无障'})`,
        parking: parkNum,
        startX: startPose.x,
        startY: startPose.y,
        startYawRad: degToRad(startPose.yawDeg),
        segments: safety.group.segments,
        autoRun: true,
        scaraManifest,
        scaraAllowFallback,
      });
      return 'sent';
    },
    onNotify: (msg, level = 'info') => pushToast(msg, level),
  });

  // 订阅真实串口的 LIDAR_STATUS / LIDAR_SCAN / LIDAR_CALIB 帧，实时联动 PC 实车联调卡与主画布扫描扇波
  useEffect(() => {
    return serial.subscribeLidarEvents({
      onStatus: (st) => {
        if (st.reason === 'calibrating') {
          lidarUi.updateLidarProgress('calibrating', st.frame);
          return;
        }
        if (st.stage === 'extending') {
          lidarUi.updateLidarProgress('extending', st.frame);
        } else if (st.stage === 'scanning') {
          lidarUi.updateLidarProgress('scanning', st.frame);
        } else if (st.stage === 'fallback') {
          lidarUi.updateLidarProgress('fallback', st.frame);
          pushToast(
            `H7 雷达上报兜底（${st.reason || '扫描异常'}）· 已切默认路线`,
            'warning'
          );
        }
      },
      onScan: (payload) => {
        lidarUi.applyLidarScanResult(payload);
      },
      onCalib: (calib) => {
        lidarUi.updateLidarCalib(calib);
      },
    });
  }, [serial, lidarUi.updateLidarProgress, lidarUi.updateLidarCalib, lidarUi.applyLidarScanResult, pushToast]);

  const [activeWorkspace, setActiveWorkspace] = useState<PcWorkspaceId>('planner');
  const [toolMode, setToolMode] = useState<CanvasToolMode>('select');
  const [rightTab, setRightTab] = useState<WorkbenchTab>('segments');
  const [headerExportMode, setHeaderExportMode] = useState<HeaderExportMode>('single');
  const [bundleGroupIds, setBundleGroupIds] = useState<string[]>(() => planner.groups.map((g) => g.id));
  const [monitorMode, setMonitorMode] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [showTaskScore, setShowTaskScore] = useState(false);
  const [waypointFocusNonce, setWaypointFocusNonce] = useState(0);
  const [showMissionPlaybook, setShowMissionPlaybook] = useState(false);
  const [showProtocol, setShowProtocol] = useState(false);
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [showBlackboxCalibModal, setShowBlackboxCalibModal] = useState(false);
  const [dualReplayEnabled, setDualReplayEnabled] = useState(false);
  const [dualReplayOffsetS, setDualReplayOffsetS] = useState(0);
  const pendingFlashAfterCalibRef = useRef(false);
  const [preflightModalTab, setPreflightModalTab] = useState<'compare' | 'preflight' | null>(null);
  const [ghostGroupId, setGhostGroupId] = useState<string | null>(null);
  const [syncRecords, setSyncRecords] = useState<Record<string, GroupSyncRecord>>(loadSyncRecords);
  const [showMonitorVisionPip, setShowMonitorVisionPip] = useState(false);
  const visionPoll = useVisionHealthPoll(visionUrl, monitorMode, 500);

  const [perfLite, setPerfLite] = useState<boolean>(() => localStorage.getItem(PERF_LITE_KEY) === '1');
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);
  const [desktopMeta, setDesktopMeta] = useState<DesktopAppMeta | null>(null);
  const [firmwareDirInfo, setFirmwareDirInfo] = useState<FirmwareDirInfo | null>(null);
  const [firmwareTaskRunning, setFirmwareTaskRunning] = useState(false);

  const [layers, setLayers] = useState<CanvasLayerVisibility>({
    showTopology: true,
    showDilation: false,
    showSafeRotZone: false,
    showEnvelope: false,
    showRawAstar: false,
    showTelemetryTrail: true,
    colorMode: 'velocity',
  });

  const [pendingRiskAction, setPendingRiskAction] = useState<{
    label: string;
    run: () => void;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const telemetryInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!serial.activeRecording && dualReplayEnabled) {
      setDualReplayEnabled(false);
    }
  }, [serial.activeRecording, dualReplayEnabled]);

  const recordedReplayPose = useMemo(() => {
    if (!dualReplayEnabled || !serial.activeRecording) return null;
    return sampleRecordingAtTime(serial.activeRecording, playback.currentTimeS, dualReplayOffsetS);
  }, [dualReplayEnabled, serial.activeRecording, playback.currentTimeS, dualReplayOffsetS]);

  const dualSyncDelta = useMemo(() => {
    if (!dualReplayEnabled || !recordedReplayPose || !playback.pose) return null;
    return computeDualCarSyncDelta(playback.pose, recordedReplayPose);
  }, [dualReplayEnabled, recordedReplayPose, playback.pose]);

  useEffect(() => {
    if (!pendingFlashAfterCalibRef.current) return;
    pendingFlashAfterCalibRef.current = false;
    if (!serial.isConnected) return;
    const sp = planner.effectiveStartPose;
    serial
      .saveRouteToFlash({
        name: planner.activeGroup.name,
        parking: planner.startParking === 'parking1' ? 1 : 2,
        startX: sp.x,
        startY: sp.y,
        startYawRad: sp.yawRad,
        segments: planner.segments,
      })
      .then((ok) => {
        if (ok) {
          const fp = computeGroupFingerprint(planner.activeGroup);
          setSyncRecords((prev) => {
            const next = {
              ...prev,
              [planner.activeGroupId]: {
                ...prev[planner.activeGroupId],
                flashFingerprint: fp,
                flashAt: new Date().toISOString(),
              },
            };
            try {
              localStorage.setItem(SYNC_RECORDS_KEY, JSON.stringify(next));
            } catch {
              // ignore
            }
            return next;
          });
        }
      });
  }, [planner.stationOffsets, planner.effectiveStartPose, planner.segments, planner.stations, planner.startParking, planner.activeGroup, planner.activeGroupId, serial]);

  const prevGroupIdsRef = useRef<string[]>(planner.groups.map((g) => g.id));
  useEffect(() => {
    const curIds = planner.groups.map((g) => g.id);
    const prevIds = prevGroupIdsRef.current;
    const added = curIds.filter((id) => !prevIds.includes(id));
    prevGroupIdsRef.current = curIds;
    setBundleGroupIds((prev) => {
      const kept = prev.filter((id) => curIds.includes(id));
      const merged = [...kept, ...added.filter((id) => !kept.includes(id))];
      return merged.length > 0 ? merged : curIds.slice(0, 1);
    });
  }, [planner.groups]);

  const handleToggleBundleGroupId = useCallback((groupId: string) => {
    setBundleGroupIds((prev) => {
      if (prev.includes(groupId)) {
        if (prev.length <= 1) return prev;
        return prev.filter((id) => id !== groupId);
      }
      return [...prev, groupId];
    });
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('perf-lite', perfLite);
    localStorage.setItem(PERF_LITE_KEY, perfLite ? '1' : '0');
  }, [perfLite]);

  useEffect(() => {
    if (!isElectronDesktop() || !window.gcDesktop) return;
    let alive = true;
    window.gcDesktop
      .getMeta()
      .then(async (meta) => {
        if (!alive) return;
        setDesktopMeta(meta);
        const savedDir = localStorage.getItem(FIRMWARE_DIR_KEY) || meta.defaultFirmwareDir;
        if (savedDir && window.gcDesktop) {
          const info = await window.gcDesktop.inspectFirmwareDir(savedDir);
          if (alive && info.valid) {
            setFirmwareDirInfo(info);
            localStorage.setItem(FIRMWARE_DIR_KEY, info.dirPath);
          }
        }
      })
      .catch(() => {});

    const unsubLog = window.gcDesktop.onFirmwareLog((entry) => {
      serial.appendSystemLog(entry.line, entry.line, entry.level === 'ERR' ? 'FW_ERR' : 'FW');
    });
    return () => {
      alive = false;
      unsubLog();
    };
  }, [serial.appendSystemLog]);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallPwa = useCallback(async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const res = await deferredInstallPrompt.userChoice.catch(() => null);
    if (res?.outcome === 'accepted') {
      pushToast('已安装为桌面独立应用', 'success');
    }
    setDeferredInstallPrompt(null);
  }, [deferredInstallPrompt, pushToast]);

  const guardCollisionRisk = useCallback(
    (label: string, run: () => void, checkSegmentIndices?: number[]) => {
      const hasUnsafe = checkSegmentIndices
        ? checkSegmentIndices.some((i) => planner.collisionReports[i] && !planner.collisionReports[i].isSafe)
        : planner.summary.unsafeSegmentCount > 0;
      if (hasUnsafe) {
        setPendingRiskAction({ label, run });
      } else {
        run();
      }
    },
    [planner.collisionReports, planner.summary.unsafeSegmentCount]
  );

  const activeGroupFingerprint = useMemo(
    () => computeGroupFingerprint(planner.activeGroup),
    [planner.activeGroup]
  );
  const activeSyncRec = syncRecords[planner.activeGroupId];
  const isFlashSynced = Boolean(
    activeSyncRec?.flashFingerprint && activeSyncRec.flashFingerprint === activeGroupFingerprint
  );
  const hasAnyFlashRoute = useMemo(
    () => Object.values(syncRecords).some((r) => Boolean(r?.flashFingerprint)),
    [syncRecords]
  );
  const isHeaderSynced = Boolean(
    activeSyncRec?.headerFingerprint && activeSyncRec.headerFingerprint === activeGroupFingerprint
  );
  const isActiveRouteDirty = !isFlashSynced && !isHeaderSynced;
  const anyModalOpen =
    showMissionPlaybook ||
    showCreateGroupModal ||
    showBlackboxCalibModal ||
    preflightModalTab !== null ||
    showCommandPalette ||
    showTaskScore ||
    showProtocol ||
    pendingRiskAction !== null;

  const handleCloseMissionPlaybook = useCallback(() => setShowMissionPlaybook(false), []);

  const handleSendStart = useCallback(() => {
    const parkNum: 1 | 2 = planner.startParking === 'parking1' ? 1 : 2;
    const target = resolveMcuStartRouteIdx({
      parking: parkNum,
      activeGroupIndex: planner.activeGroupIndex,
      isFlashSynced,
      hasAnyFlashRoute,
    });
    const mCfg = planner.missionConfig;
    const lidarOpts = {
      lidar: (mCfg.preStartLidarEnabled ? 1 : 0) as 0 | 1,
      servoMs: mCfg.lidarServoExtendMs,
      timeoutMs: mCfg.lidarScanTimeoutMs,
    };
    if (mCfg.preStartLidarEnabled) {
      lidarUi.updateLidarProgress('extending', 0);
    }
    serial.client
      .sendStart(parkNum, target.routeIdx, lidarOpts)
      .catch((e) => pushToast(`发送 START 失败: ${e}`, 'error'));
  }, [
    planner.startParking,
    planner.activeGroupIndex,
    planner.missionConfig,
    isFlashSynced,
    hasAnyFlashRoute,
    lidarUi.updateLidarProgress,
    serial.client,
    pushToast,
  ]);

  const markGroupSynced = useCallback(
    (groupEntries: { id: string; fingerprint: string }[], target: 'header' | 'flash') => {
      const stamp = new Date().toLocaleTimeString('zh-CN', {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setSyncRecords((prev) => {
        const next = { ...prev };
        for (const { id, fingerprint } of groupEntries) {
          const cur = next[id] ?? {};
          next[id] =
            target === 'flash'
              ? { ...cur, flashFingerprint: fingerprint, flashAt: stamp }
              : { ...cur, headerFingerprint: fingerprint, headerAt: stamp };
        }
        try {
          localStorage.setItem(SYNC_RECORDS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    []
  );

  const ghostOverlay = useMemo(() => {
    if (!ghostGroupId || ghostGroupId === planner.activeGroupId) return null;
    const g = planner.groups.find((item) => item.id === ghostGroupId);
    if (!g) return null;
    const metrics = evaluateRouteGroup(g);
    return { name: g.name, trajectories: metrics.trajectories };
  }, [ghostGroupId, planner.activeGroupId, planner.groups]);

  const doDownloadHeader = useCallback(() => {
    if (headerExportMode === 'bundle') {
      const picked = planner.groups.filter((g) => bundleGroupIds.includes(g.id));
      const exportGroups = picked.length > 0 ? picked : planner.groups;
      const content = generatePresetRouteHeaderBundle({
        groups: exportGroups,
        defaultGroupId: planner.activeGroupId,
        scaraManifest,
        scaraAllowFallback,
      });
      downloadTextFile('chassis_preset_route.h', content);
      markGroupSynced(
        exportGroups.map((g) => ({ id: g.id, fingerprint: computeGroupFingerprint(g) })),
        'header'
      );
      pushToast(`已导出多路线合集 chassis_preset_route.h (${exportGroups.length} 组)`, 'success');
      return;
    }
    const content = generatePresetRouteHeader({
      routeName: planner.activeGroup.name,
      startParking: planner.startParking,
      qrBoardYGrid: planner.qrBoardYGrid,
      materialYGrid: planner.materialYGrid,
      stationOffsets: planner.stationOffsets,
      startPoseOffset: planner.startPoseOffset,
      blockedEdges: planner.blockedEdges,
      narrowCorridorPenalty: planner.narrowCorridorPenalty,
      segments: planner.segments,
      scaraManifest,
      scaraAllowFallback,
    });
    downloadTextFile('chassis_preset_route.h', content);
    markGroupSynced([{ id: planner.activeGroupId, fingerprint: activeGroupFingerprint }], 'header');
    pushToast(`已导出「${planner.activeGroup.name}」chassis_preset_route.h`, 'success');
  }, [
    headerExportMode,
    bundleGroupIds,
    planner,
    scaraManifest,
    scaraAllowFallback,
    activeGroupFingerprint,
    markGroupSynced,
    pushToast,
  ]);

  const handleExportHeader = useCallback(() => {
    guardCollisionRisk(
      headerExportMode === 'bundle' ? '导出多路线合集 chassis_preset_route.h' : '导出 chassis_preset_route.h',
      doDownloadHeader
    );
  }, [guardCollisionRisk, headerExportMode, doDownloadHeader]);

  const handleSelectFirmwareDir = useCallback(async () => {
    if (!window.gcDesktop) return;
    const res = await window.gcDesktop.selectFirmwareDir(firmwareDirInfo?.dirPath);
    if (res.canceled || !res.info) return;
    setFirmwareDirInfo(res.info);
    if (res.info.valid) {
      localStorage.setItem(FIRMWARE_DIR_KEY, res.info.dirPath);
      pushToast(`已绑定固件工程：${res.info.dirPath}`, 'success');
    } else {
      pushToast('所选目录缺少 Task/Chassis_Motion，请确认是否为 STM32H7 固件根目录', 'warning');
    }
  }, [firmwareDirInfo?.dirPath, pushToast]);

  const handleDirectWriteHeader = useCallback(
    (content: string) => {
      if (!window.gcDesktop || !firmwareDirInfo?.valid) {
        pushToast('请先绑定有效的本地固件工程目录', 'warning');
        return;
      }
      guardCollisionRisk('直写固件 Task/Chassis_Motion/chassis_preset_route.h', async () => {
        const res = await window.gcDesktop!.writeFirmwareHeader(firmwareDirInfo.dirPath, content);
        if (res.ok) {
          const syncedEntries =
            headerExportMode === 'bundle'
              ? (planner.groups.filter((g) => bundleGroupIds.includes(g.id)).length > 0
                  ? planner.groups.filter((g) => bundleGroupIds.includes(g.id))
                  : planner.groups
                ).map((g) => ({ id: g.id, fingerprint: computeGroupFingerprint(g) }))
              : [{ id: planner.activeGroupId, fingerprint: activeGroupFingerprint }];
          markGroupSynced(syncedEntries, 'header');
          setShowLogs(true);
          pushToast(`已直写覆盖固件 chassis_preset_route.h (${res.bytes ?? 0} B)`, 'success');
        } else {
          pushToast(`直写失败: ${res.error}`, 'error');
        }
      });
    },
    [firmwareDirInfo, guardCollisionRisk, headerExportMode, planner, bundleGroupIds, activeGroupFingerprint, markGroupSynced, pushToast]
  );

  const handleRunFirmwareTask = useCallback(
    async (kind: FirmwareTaskKind, customCommand?: string) => {
      if (!window.gcDesktop || !firmwareDirInfo?.valid) {
        pushToast('请先绑定本地固件工程目录', 'warning');
        return;
      }
      setFirmwareTaskRunning(true);
      setShowLogs(true);
      try {
        const res = await window.gcDesktop.runFirmwareTask({
          dirPath: firmwareDirInfo.dirPath,
          kind,
          customCommand,
        });
        if (res.ok) {
          pushToast(
            `${kind === 'flash_openocd' ? 'OpenOCD 烧录成功' : '固件编译成功'} (${((res.durationMs ?? 0) / 1000).toFixed(1)}s)`,
            'success'
          );
        } else {
          pushToast(`执行失败 (exit=${res.exitCode ?? -1})，请查看底部日志抽屉`, 'error');
        }
      } finally {
        setFirmwareTaskRunning(false);
      }
    },
    [firmwareDirInfo, pushToast]
  );

  const handleCancelFirmwareTask = useCallback(async () => {
    await window.gcDesktop?.cancelFirmwareTask();
  }, []);

  const handleExportJson = useCallback(() => {
    const jsonObj = buildProjectJson({
      plannerEngine: planner.plannerEngine,
      narrowCorridorPenalty: planner.narrowCorridorPenalty,
      startParking: planner.startParking,
      qrBoardYGrid: planner.qrBoardYGrid,
      materialYGrid: planner.materialYGrid,
      stationOffsets: planner.stationOffsets,
      startPoseOffset: planner.startPoseOffset,
      blockedEdges: planner.blockedEdges,
      obstacles: planner.obstacles,
      segments: planner.segments,
    });
    downloadTextFile('route_config.json', JSON.stringify(jsonObj, null, 2), 'application/json;charset=utf-8');
    pushToast(`已保存当前路线组「${planner.activeGroup.name}」为 route_config.json`, 'success');
  }, [planner, pushToast]);

  const handleExportAllGroupsJson = useCallback(() => {
    const jsonObj = buildRouteGroupsJson({
      activeGroupId: planner.activeGroupId,
      groups: planner.groups,
    });
    downloadTextFile('route_groups.json', JSON.stringify(jsonObj, null, 2), 'application/json;charset=utf-8');
    pushToast(`已打包导出全部 ${planner.groups.length} 个路线组 (route_groups.json)`, 'success');
  }, [planner, pushToast]);

  const handleImportJsonFile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = parseRouteImportJson(String(reader.result ?? ''));
          if (parsed.kind === 'groups') {
            planner.loadRouteGroupsFile(parsed.groups, parsed.activeGroupId);
            playback.reset();
            pushToast(`已导入多路线组文件: ${file.name} (${parsed.groups.length} 组)`, 'success');
          } else {
            planner.loadProjectFile(parsed.project);
            playback.reset();
            pushToast(`已导入单路线配置至当前组: ${file.name}`, 'success');
          }
        } catch (err: any) {
          pushToast(`导入失败: ${err?.message ?? err}`, 'error');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    },
    [planner, playback, pushToast]
  );

  const handleImportTelemetryFile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        serial.importRecordingJson(String(reader.result ?? ''), file.name);
      };
      reader.readAsText(file);
      e.target.value = '';
    },
    [serial]
  );

  const handleExportAnalysisReport = useCallback(() => {
    if (!serial.activeRecording || !telemetryAnalysis) {
      pushToast('暂无可导出的实车误差分析报告', 'warning');
      return;
    }
    const md = generateTelemetryMarkdownReport(serial.activeRecording, telemetryAnalysis);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadTextFile(`gc2027_telemetry_report_${stamp}.md`, md, 'text/markdown;charset=utf-8');
    pushToast('已导出 Markdown 实车误差复盘报告', 'success');
  }, [serial.activeRecording, telemetryAnalysis, pushToast]);

  const handleToggleTopoEdge = useCallback(
    (edgeId: TopoEdgeId) => {
      const res = planner.toggleTopoEdge(edgeId);
      if (!res.ok && res.reason) {
        pushToast(res.reason, 'warning');
      }
    },
    [planner, pushToast]
  );

  const handleSendSingleSegment = useCallback(
    (seg: RouteSegmentConfig) => {
      guardCollisionRisk(`下发段 ${seg.index + 1}`, () => serial.sendSingleSegment(seg), [seg.index]);
    },
    [guardCollisionRisk, serial]
  );

  const handleStartFullRace = useCallback(
    (startIdx = 0) => {
      guardCollisionRisk('启动整圈联调', () => serial.startSequentialRace(planner.segments, startIdx));
    },
    [guardCollisionRisk, planner.segments, serial]
  );

  const handleCopyText = useCallback(
    (text: string) => {
      navigator.clipboard
        ?.writeText(text)
        .then(() => pushToast('已复制到剪贴板', 'success'))
        .catch(() => pushToast('复制失败，请手动选择复制', 'warning'));
    },
    [pushToast]
  );

  const handleReplanAll = useCallback(() => {
    planner.replanAllSegments(true);
    pushToast(`已按当前引擎重算当前路线组全部 ${planner.segments.length} 段`, 'info');
  }, [planner, pushToast]);

  const handleUndo = useCallback(() => {
    const ok = planner.undo();
    if (ok) pushToast('已撤销上一步路线编辑', 'info');
  }, [planner, pushToast]);

  const handleSyncLatestBaseline = useCallback(() => {
    const ok = window.confirm(
      '将全部路线组同步至 2027 正式国赛基准？\n\n' +
        '• 原料 (2.130, 1.200) / 粗加工 (0.350, 1.185) / 暂存 (1.235, 2.050)\n' +
        '• 启停区 2 镜像归正 (0.150, 0.150, 180°)\n' +
        '• 保留各路线组自定义障碍、封锁边与手动锁定中间拐点（可通过 Ctrl+Z 撤销）'
    );
    if (!ok) return;
    planner.syncAllGroupsToLatestBaseline();
    playback.reset();
    pushToast('已将全部路线组同步至最新国赛基准（保留自定义绕障与锁定拐点）', 'success');
  }, [planner, playback, pushToast]);

  const handleSelectSegment = useCallback(
    (idx: number) => {
      planner.setSelectedSegmentIndex(idx);
      if (playback.scope === 'all') {
        playback.seekToSegment(idx);
      } else {
        playback.reset();
      }
    },
    [planner, playback]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        if (showCommandPalette) setShowCommandPalette(false);
        else if (monitorMode) setMonitorMode(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditing || showCommandPalette) return;

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
        return;
      }

      switch (e.key) {
        case ' ':
          e.preventDefault();
          playback.togglePlay();
          break;
        case '1':
          setToolMode('select');
          break;
        case '2':
          setToolMode('topoToggle');
          break;
        case '3':
          setToolMode('obstacle');
          break;
        case '4':
          setToolMode('erase');
          break;
        case '5':
          if (serial.isConnected) setToolMode('target');
          break;
        case '6':
          setToolMode('startPose');
          break;
        case 'r':
        case 'R':
          handleReplanAll();
          break;
        case 'f':
        case 'F':
          setActiveWorkspace('planner');
          setMonitorMode((v) => !v);
          break;
        case 'l':
        case 'L':
          setShowLogs((v) => !v);
          break;
        case '[':
          handleSelectSegment((planner.selectedSegmentIndex - 1 + planner.segments.length) % planner.segments.length);
          break;
        case ']':
          handleSelectSegment((planner.selectedSegmentIndex + 1) % planner.segments.length);
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    showCommandPalette,
    monitorMode,
    playback,
    serial.isConnected,
    handleReplanAll,
    handleUndo,
    handleSelectSegment,
    planner.selectedSegmentIndex,
    planner.segments.length,
  ]);

  const commands = useMemo<CommandItem[]>(() => {
    return [
      {
        id: 'ws-planner',
        category: 'WS',
        title: '切换工作台：WS-01 底盘路径与实车联调台',
        keywords: 'workspace ws-01 planner path 路径 工作台',
        action: () => setActiveWorkspace('planner'),
      },
      {
        id: 'ws-vision',
        category: 'WS',
        title: '切换工作台：WS-02 树莓派视觉流与调参台',
        keywords: 'workspace ws-02 vision camera lab ring isp 视觉',
        action: () => {
          setMonitorMode(false);
          setActiveWorkspace('vision');
        },
      },
      {
        id: 'ws-scara',
        category: 'WS',
        title: '切换工作台：WS-03 并联 SCARA 直控与标定台',
        keywords: 'workspace ws-03 scara arm pid 机械臂 直控 标定',
        action: () => {
          setMonitorMode(false);
          setActiveWorkspace('scara');
        },
      },
      {
        id: 'ws-diag',
        category: 'WS',
        title: '切换工作台：WS-04 整车状态机与硬件诊断台',
        keywords: 'workspace ws-04 fsm diag hardware blackbox 状态机 诊断 黑匣子',
        action: () => {
          setMonitorMode(false);
          setActiveWorkspace('fsm_diag');
        },
      },
      {
        id: 'ws-manual-rc',
        category: 'WS',
        title: '切换工作台：WS-05 HT-10A 遥控监视与应急挪车台',
        keywords: 'workspace ws-05 sbus rc manual wasd 遥控 手动',
        action: () => {
          setMonitorMode(false);
          setActiveWorkspace('manual_rc');
        },
      },
      {
        id: 'local-mock',
        category: 'MOCK',
        title: '一键启动离线虚拟下位机 (免后端全功能联调)',
        keywords: 'mock simulator virtual 虚拟下位机 仿真',
        action: serial.connectLocalMock,
      },
      {
        id: 'play',
        category: 'SIM',
        title: playback.isPlaying ? '暂停物理仿真' : '开始物理仿真',
        shortcut: 'Space',
        keywords: 'play pause sim fangzhen',
        action: playback.togglePlay,
      },
      {
        id: 'monitor',
        category: 'HUD',
        title: monitorMode ? '退出全屏比赛监控模式' : '进入全屏比赛监控模式',
        subtitle: '大号电压、任务码、计分与实车轨迹 HUD',
        shortcut: 'F',
        keywords: 'monitor fullscreen kiosk',
        action: () => {
          setActiveWorkspace('planner');
          setMonitorMode((v) => !v);
        },
      },
      {
        id: 'undo',
        category: 'EDIT',
        title: '撤销上一步路线/障碍编辑',
        subtitle: planner.canUndo ? `当前可撤销 ${planner.undoCount} 步` : '暂无可撤销记录',
        shortcut: 'Ctrl+Z',
        keywords: 'undo 撤销 恢复',
        action: handleUndo,
      },
      {
        id: 'new-group',
        category: 'ROUTE',
        title: '新建自定义路线组（向导配置）',
        keywords: 'new group create custom route 新建 路线组',
        action: () => setShowCreateGroupModal(true),
      },
      {
        id: 'preflight-check',
        category: 'SAFE',
        title: '赛前 3 秒一键体检（Pre-Flight Check）',
        keywords: 'preflight check safety 体检 赛前',
        action: () => setPreflightModalTab('preflight'),
      },
      {
        id: 'compare-groups',
        category: 'ROUTE',
        title: '多路线组横向对比 & Ghost 画布叠画',
        keywords: 'compare ghost diff 对比 叠画',
        action: () => setPreflightModalTab('compare'),
      },
      {
        id: 'export-h',
        category: 'FW',
        title: headerExportMode === 'bundle' ? '导出多路线合集 chassis_preset_route.h' : '导出当前路线 chassis_preset_route.h',
        keywords: 'export header c firmware',
        action: handleExportHeader,
      },
      {
        id: 'replan',
        category: 'PLAN',
        title: `按当前引擎重算当前组全部 ${planner.segments.length} 段路径`,
        shortcut: 'R',
        keywords: 'replan floyd astar',
        action: handleReplanAll,
      },
      ...SPEED_PRESETS.map((p) => ({
        id: `spd-${p.id}`,
        category: 'VEL',
        title: `全赛程速度档位：${p.label} ${p.vMax.toFixed(2)} m/s`,
        keywords: `speed velocity ${p.vMax} ${p.label}`,
        action: () => {
          planner.applyGlobalMaxVel(p.vMax);
          pushToast(`当前路线组全 ${planner.segments.length} 段速度档位已切换为 ${p.vMax.toFixed(2)} m/s`, 'info');
        },
      })),
      {
        id: 'vision-panel',
        category: 'VIS',
        title: activeWorkspace === 'vision' ? '返回底盘路径规划工作台' : '打开视觉矫正流与调参工作台',
        subtitle: `连接树莓派 ${visionUrl}`,
        keywords: 'vision video camera lab ring 视觉',
        action: () => {
          setMonitorMode(false);
          setActiveWorkspace((ws) => (ws === 'vision' ? 'planner' : 'vision'));
        },
      },
      {
        id: 'logs',
        category: 'COMM',
        title: showLogs ? '收起底部串口日志抽屉' : '展开底部串口日志抽屉',
        shortcut: 'L',
        keywords: 'log serial console',
        action: () => setShowLogs((v) => !v),
      },
      {
        id: 'theme',
        category: 'UI',
        title: '切换深色 / 浅色 / 跟随系统主题',
        keywords: 'theme dark light',
        action: cycleTheme,
      },
      {
        id: 'perf',
        category: 'UI',
        title: `${perfLite ? '关闭' : '开启'}省电渲染模式`,
        keywords: 'perf lite',
        action: () => setPerfLite((v) => !v),
      },
      {
        id: 'estop',
        category: 'SAFE',
        title: '紧急制动 E-STOP（最高优先级切断运动）',
        danger: true,
        keywords: 'estop emergency stop',
        action: serial.emergencyStop,
      },
    ];
  }, [
    playback,
    monitorMode,
    headerExportMode,
    handleUndo,
    handleExportHeader,
    handleReplanAll,
    planner,
    showLogs,
    cycleTheme,
    perfLite,
    serial,
    activeWorkspace,
    visionUrl,
    pushToast,
  ]);

  const selectedSegment = planner.segments[planner.selectedSegmentIndex];
  const currentGlobalVmax =
    planner.segments.length > 0 &&
    planner.segments.every((s) => Math.abs(s.maxVelMps - planner.segments[0].maxVelMps) < 0.005)
      ? planner.segments[0].maxVelMps
      : null;

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--bg-app)' }}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportJsonFile}
      />
      <input
        ref={telemetryInputRef}
        type="file"
        accept=".json,.telemetry.json,application/json"
        className="hidden"
        onChange={handleImportTelemetryFile}
      />

      {/* 顶部常驻安全/连接/急停栏（局部订阅 10Hz 遥测，不触发整页重渲染） */}
      <SectionErrorBoundary name="顶部状态与急停栏" compact>
        {monitorMode ? (
          <LiveMonitorTopBarBridge
            workbenchRole="pc"
            onWorkbenchRoleChange={onSwitchRole}
            isSerialConnected={serial.isConnected}
            transportMode={serial.transportMode}
            minClearanceMm={planner.summary.minClearanceMm}
            unsafeSegmentCount={planner.summary.unsafeSegmentCount}
            totalTravelTimeS={planner.summary.totalTravelTimeS}
            hasCteOverlay={Boolean(layers.showTelemetryTrail && telemetryAnalysis && telemetryAnalysis.points.length > 1)}
            showVisionDock={showMonitorVisionPip}
            onToggleVisionDock={() => setShowMonitorVisionPip((v) => !v)}
            onOpenSerialConnect={() => {
              setMonitorMode(false);
              setActiveWorkspace('planner');
              setRightTab('serial');
            }}
            onExitMonitor={() => setMonitorMode(false)}
            onEmergencyStop={serial.emergencyStop}
            theme={theme}
            onCycleTheme={cycleTheme}
            uiScalePercent={uiScale.scalePercent}
            onZoomIn={() => uiScale.zoomIn(0.05)}
            onZoomOut={() => uiScale.zoomOut(0.05)}
            onResetZoom={uiScale.resetZoom}
            onSendStart={handleSendStart}
            onRequestBlackbox={serial.requestBlackbox}
            blackboxLoading={serial.blackboxLoading}
            qrPortOpen={qrScanner.status.open}
            qrPortName={qrScanner.status.port}
            qrH7Delivery={qrScanner.status.h7Delivery}
          />
        ) : (
          <LiveTopBarBridge
            workbenchRole="pc"
            onWorkbenchRoleChange={onSwitchRole}
            startParking={planner.startParking}
            onStartParkingChange={(p) => {
              planner.setStartParking(p);
              playback.reset();
            }}
            totalLengthM={planner.summary.totalLengthM}
            totalTravelTimeS={planner.summary.totalTravelTimeS}
            totalTimeS={planner.summary.totalTimeS}
            minClearanceMm={planner.summary.minClearanceMm}
            unsafeSegmentCount={planner.summary.unsafeSegmentCount}
            isSerialConnected={serial.isConnected}
            transportMode={serial.transportMode}
            theme={theme}
            onCycleTheme={cycleTheme}
            showLogs={showLogs}
            showVideo={activeWorkspace === 'vision'}
            logCount={serial.logs.length}
            onToggleLogs={() => setShowLogs((v) => !v)}
            onOpenCommandPalette={() => setShowCommandPalette(true)}
            onEnterMonitorMode={() => {
              setActiveWorkspace('planner');
              setMonitorMode(true);
            }}
            onOpenTaskScore={() => setShowTaskScore(true)}
            onOpenVideo={() =>
              setActiveWorkspace((ws) => (ws === 'vision' ? 'planner' : 'vision'))
            }
            onOpenProtocol={() => setShowProtocol(true)}
            onOpenPreflight={() => setPreflightModalTab('preflight')}
            onOpenPlaybook={() => setShowMissionPlaybook(true)}
            isRouteDirty={isActiveRouteDirty}
            onExportHeader={handleExportHeader}
            onExportJson={handleExportJson}
            onImportJsonClick={() => fileInputRef.current?.click()}
            onEmergencyStop={serial.emergencyStop}
            canInstallPwa={Boolean(deferredInstallPrompt)}
            onInstallPwa={handleInstallPwa}
            desktopMeta={desktopMeta}
            uiScalePercent={uiScale.scalePercent}
            onZoomIn={() => uiScale.zoomIn(0.05)}
            onZoomOut={() => uiScale.zoomOut(0.05)}
            onResetZoom={uiScale.resetZoom}
          />
        )}
      </SectionErrorBoundary>

      {/* 主体：左侧极简模式条 + 按需挂载的子工作台（均带独立 ErrorBoundary） */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {!monitorMode && (
          <WorkspaceRail
            activeWorkspace={activeWorkspace}
            onSelectWorkspace={(ws) => {
              setActiveWorkspace(ws);
              if (ws !== 'planner' && monitorMode) setMonitorMode(false);
            }}
            isSerialConnected={serial.isConnected}
            isMockSession={serial.isMockSession}
            unsafeSegmentCount={planner.summary.unsafeSegmentCount}
            visionOnline={visionPoll.online}
            onEnterPiMode={() => onSwitchRole('pi')}
          />
        )}

        {activeWorkspace === 'vision' && !monitorMode ? (
          <div key="ws-vision" className="lucian-fade-in flex-1 min-w-0 flex overflow-hidden">
            <SectionErrorBoundary name="WS-02 树莓派视觉流与调参台">
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
                    正在加载 WS-02 树莓派视觉流与调参台…
                  </div>
                }
              >
                <VisionWorkspace onJumpToScara={() => setActiveWorkspace('scara')} />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        ) : activeWorkspace === 'scara' && !monitorMode ? (
          <div key="ws-scara" className="lucian-fade-in flex-1 min-w-0 flex overflow-hidden">
            <SectionErrorBoundary name="WS-03 并联 SCARA 直控与标定台">
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
                    正在加载 WS-03 并联 SCARA 直控与标定台…
                  </div>
                }
              >
                <ScaraWorkspace onJumpToVision={() => setActiveWorkspace('vision')} />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        ) : activeWorkspace === 'fsm_diag' && !monitorMode ? (
          <div key="ws-fsm-diag" className="lucian-fade-in flex-1 min-w-0 flex overflow-hidden">
            <SectionErrorBoundary name="WS-04 整车状态机与硬件诊断台">
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
                    正在加载 WS-04 整车状态机与硬件诊断台…
                  </div>
                }
              >
                <FsmHardwareWorkspace />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        ) : activeWorkspace === 'manual_rc' && !monitorMode ? (
          <div key="ws-manual-rc" className="lucian-fade-in flex-1 min-w-0 flex overflow-hidden">
            <SectionErrorBoundary name="WS-05 HT-10A 遥控监视与应急挪车台">
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
                    正在加载 WS-05 HT-10A 遥控监视与应急挪车台…
                  </div>
                }
              >
                <ManualRcWorkspace />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        ) : (
          <>
            {monitorMode && (
              <VisionMonitorDock
                visible={showMonitorVisionPip}
                visionUrl={visionUrl}
                visionHealth={visionPoll.health}
                visionOnline={visionPoll.online}
                onClose={() => setShowMonitorVisionPip(false)}
              />
            )}

            <main className="stage-container flex-1 min-w-0 flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--bg-app)' }}>
              <SectionErrorBoundary name="2.4m 场地画布">
                <LiveFieldCanvasBridge
                  theme={effectiveTheme}
                  monitorMode={monitorMode}
                  perfLite={perfLite}
                  onTogglePerfLite={() => setPerfLite((v) => !v)}
                  toolMode={toolMode}
                  onToolModeChange={setToolMode}
                  plannerEngine={planner.plannerEngine}
                  onPlannerEngineChange={(eng) => {
                    planner.setPlannerEngine(eng);
                    pushToast(
                      eng === 'topology' ? '已切换至 9 节点拓扑 Floyd-Warshall 引擎' : '已切换至 48×48 栅格 A* 视线抽稀引擎',
                      'info'
                    );
                  }}
                  currentGlobalVmax={currentGlobalVmax}
                  onApplySpeedPreset={(vMax) => {
                    planner.applyGlobalMaxVel(vMax);
                    pushToast(`当前路线组全 ${planner.segments.length} 段速度档位已切换为 ${vMax.toFixed(2)} m/s`, 'info');
                  }}
                  startParking={planner.startParking}
                  effectiveStartPose={planner.effectiveStartPose}
                  onUpdateStartPoseOffset={planner.setStartPoseOffset}
                  onResetStartPoseOffset={() => {
                    planner.resetStartPoseOffset();
                    pushToast('已重置发车相对位姿至启停框理论中心', 'info');
                  }}
                  qrBoardYGrid={planner.qrBoardYGrid}
                  stations={planner.stations}
                  obstacles={planner.obstacles}
                  occupancyGrid={planner.occupancyGrid}
                  blockedEdgeSet={planner.blockedEdgeSet}
                  segments={planner.segments}
                  selectedSegmentIndex={planner.selectedSegmentIndex}
                  trajectories={planner.trajectories}
                  ghostTrajectories={ghostOverlay?.trajectories ?? null}
                  ghostGroupName={ghostOverlay?.name ?? null}
                  onClearGhost={() => setGhostGroupId(null)}
                  collisionReports={planner.collisionReports}
                  layers={layers}
                  onToggleLayer={(key, val) => setLayers((prev) => ({ ...prev, [key]: val }))}
                  playbackPose={playback.pose}
                  recordedPose={recordedReplayPose}
                  telemetryAnalysis={telemetryAnalysis}
                  isSerialConnected={serial.isConnected}
                  onMoveWaypoint={planner.moveWaypoint}
                  onInsertWaypoint={planner.insertWaypoint}
                  onDeleteWaypoint={planner.deleteWaypoint}
                  onToggleTopoEdge={handleToggleTopoEdge}
                  onAddObstacle={(pt) => {
                    const res = planner.addObstacle(pt);
                    if (!res.added && res.reason) {
                      pushToast(res.reason, 'warning');
                    } else if (res.added && !res.connected) {
                      pushToast(
                        '该障碍导致必达站点断连不可达！请 Ctrl+Z 撤销、擦除障碍或切至 A* 网格模式',
                        'warning'
                      );
                    }
                  }}
                  onEraseObstacle={planner.removeObstacleNear}
                  onRandomObstacles={(n) => {
                    const ok = planner.generateRandomObstacles(n);
                    if (ok) pushToast(`已随机封锁 ${n} 条合法走廊`, 'info');
                    else pushToast('未找到可保证连通的障碍组合', 'warning');
                  }}
                  onClearObstacles={planner.clearObstacles}
                  onReplanAll={handleReplanAll}
                  onSendTarget={(pt) => serial.sendTargetPose(pt.x, pt.y)}
                  scaraManifest={scaraManifest}
                  scaraAllowFallback={scaraAllowFallback}
                  activeScaraTask={activeScaraTask}
                  lidarOverlay={lidarUi.overlay}
                  pauseAmbientAnim={anyModalOpen}
                />
              </SectionErrorBoundary>

              {!monitorMode && (
                <SectionErrorBoundary name="物理仿真回放条" compact>
                  <PlaybackBar
                    isPlaying={playback.isPlaying}
                    scope={playback.scope}
                    speed={playback.speed}
                    currentTimeS={playback.currentTimeS}
                    totalDurationS={playback.totalDurationS}
                    pose={playback.pose}
                    attitudeSlot={
                      <LiveAttitudeBridge
                        playbackPose={playback.pose}
                        isSerialConnected={serial.isConnected}
                        activeScaraTask={activeScaraTask}
                      />
                    }
                    segments={planner.segments}
                    selectedSegmentIndex={planner.selectedSegmentIndex}
                    trajectories={planner.trajectories}
                    collisionReports={planner.collisionReports}
                    onTogglePlay={playback.togglePlay}
                    onReset={playback.reset}
                    onScopeChange={(sc) => {
                      playback.setScope(sc);
                      playback.reset();
                    }}
                    onSpeedChange={playback.setSpeed}
                    onSeek={playback.seekToTime}
                    hasRecording={Boolean(serial.activeRecording && serial.activeRecording.frames.length > 1)}
                    dualReplayEnabled={dualReplayEnabled}
                    onToggleDualReplay={() => setDualReplayEnabled((v) => !v)}
                    dualReplayOffsetS={dualReplayOffsetS}
                    onChangeDualReplayOffset={(v) => setDualReplayOffsetS(Math.max(-5, Math.min(5, v)))}
                    dualSyncDelta={dualSyncDelta}
                  />
                </SectionErrorBoundary>
              )}
            </main>

            {monitorMode ? (
              <SectionErrorBoundary name="监控右侧仪表板">
                <LiveMonitorSideBridge
                  isSerialConnected={serial.isConnected}
                  transportMode={serial.transportMode}
                  taskCode={taskCode}
                  taskInfo={taskInfo}
                  stats={stats}
                  minClearanceMm={planner.summary.minClearanceMm}
                  unsafeSegmentCount={planner.summary.unsafeSegmentCount}
                  totalTravelTimeS={planner.summary.totalTravelTimeS}
                  blackbox={serial.blackbox}
                  blackboxLoading={serial.blackboxLoading}
                  onRequestBlackbox={serial.requestBlackbox}
                  onSendStart={handleSendStart}
                  onOpenSerialConnect={() => {
                    setMonitorMode(false);
                    setRightTab('serial');
                  }}
                  visionHealth={visionPoll.health}
                  visionOnline={visionPoll.online}
                />
              </SectionErrorBoundary>
            ) : (
              <SectionErrorBoundary name="右侧属性检查器">
                <RightWorkbench
                  activeTab={rightTab}
                  onTabChange={setRightTab}
                  isSerialConnected={serial.isConnected}
                  unsafeSegmentCount={planner.summary.unsafeSegmentCount}
                  topExtra={
                    <RouteGroupBar
                      groups={planner.groups}
                      activeGroup={planner.activeGroup}
                      canUndo={planner.canUndo}
                      undoCount={planner.undoCount}
                      isDirty={isActiveRouteDirty}
                      hasGhost={Boolean(ghostOverlay)}
                      onSelectGroup={(id) => {
                        planner.selectGroup(id);
                        playback.reset();
                      }}
                      onOpenCreateModal={() => setShowCreateGroupModal(true)}
                      onOpenCompareModal={() => setPreflightModalTab('compare')}
                      onDuplicateGroup={() => {
                        const copy = planner.duplicateActiveGroup();
                        playback.reset();
                        pushToast(`已复制生成「${copy.name}」`, 'success');
                      }}
                      onRenameGroup={(id, name) => {
                        planner.renameGroup(id, name);
                        pushToast(`路线组已重命名为「${name}」`, 'info');
                      }}
                      onDeleteGroup={(id) => {
                        const target = planner.groups.find((g) => g.id === id);
                        if (planner.deleteGroup(id)) {
                          playback.reset();
                          pushToast(`已删除路线组「${target?.name ?? ''}」`, 'info');
                        }
                      }}
                      onSyncLatestBaseline={handleSyncLatestBaseline}
                      onUndo={handleUndo}
                    />
                  }
                  segmentsContent={
                    <div className="space-y-3">
                      <SegmentList
                        segments={planner.segments}
                        trajectories={planner.trajectories}
                        collisionReports={planner.collisionReports}
                        selectedIndex={planner.selectedSegmentIndex}
                        onSelect={handleSelectSegment}
                        onFocusWaypoints={(idx) => {
                          handleSelectSegment(idx);
                          setWaypointFocusNonce((n) => n + 1);
                        }}
                        onUnlockReplanSegment={(idx) => {
                          const seg = planner.segments[idx];
                          const col = planner.collisionReports[idx];
                          planner.replanSegment(idx);
                          if (col && !col.isSafe && seg && seg.cornerRadiusM > 0.14) {
                            planner.updateSegmentParam(idx, { cornerRadiusM: Math.min(0.14, seg.cornerRadiusM) });
                          }
                          handleSelectSegment(idx);
                          setWaypointFocusNonce((n) => n + 1);
                          pushToast(`已解锁段 ${idx + 1} 并按规划引擎重算安全路径`, 'success');
                        }}
                        onAddSegment={(toStation) => {
                          if (planner.addSegment(toStation)) {
                            playback.reset();
                            pushToast('已在末尾追加新路段', 'info');
                          } else {
                            pushToast('单路线组最多支持 16 段', 'warning');
                          }
                        }}
                        onRemoveSegment={(idx) => {
                          if (planner.removeSegment(idx)) {
                            playback.reset();
                            pushToast(`已删除段 ${idx + 1}（可按 Ctrl+Z 撤销）`, 'info');
                          }
                        }}
                        onResetStandard8={() => {
                          planner.resetActiveGroupToStandard8();
                          playback.reset();
                          pushToast('已恢复当前路线组为干净标准 8 段赛程', 'success');
                        }}
                        onOpenPlaybook={() => setShowMissionPlaybook(true)}
                      />
                      {selectedSegment && (
                        <SegmentEditor
                          segment={selectedSegment}
                          trajectory={planner.trajectories[planner.selectedSegmentIndex]}
                          collision={planner.collisionReports[planner.selectedSegmentIndex]}
                          isSerialConnected={serial.isConnected}
                          onUpdateParam={(patch) => planner.updateSegmentParam(planner.selectedSegmentIndex, patch)}
                          onMoveWaypoint={(wi, pt) => planner.moveWaypoint(planner.selectedSegmentIndex, wi, pt)}
                          onDeleteWaypoint={(wi) => planner.deleteWaypoint(planner.selectedSegmentIndex, wi)}
                          onReplanSegment={() => {
                            planner.replanSegment(planner.selectedSegmentIndex);
                            pushToast(`已解锁段 ${planner.selectedSegmentIndex + 1} 并按引擎重算`, 'success');
                          }}
                          onAutoFixCollision={() => {
                            const idx = planner.selectedSegmentIndex;
                            const curSeg = planner.segments[idx];
                            planner.replanSegment(idx);
                            if (curSeg && curSeg.cornerRadiusM > 0.14) {
                              planner.updateSegmentParam(idx, { cornerRadiusM: 0.14 });
                            } else if (curSeg && curSeg.cornerRadiusM > 0.08) {
                              planner.updateSegmentParam(idx, { cornerRadiusM: Number((curSeg.cornerRadiusM - 0.04).toFixed(2)) });
                            }
                            setWaypointFocusNonce((n) => n + 1);
                            pushToast(`已解锁段 ${idx + 1} 并收紧圆角自动避碰，请查看最新净空`, 'success');
                          }}
                          waypointFocusNonce={waypointFocusNonce}
                          onPlaySegment={() => {
                            playback.setScope('selected');
                            playback.reset();
                            setTimeout(() => playback.togglePlay(), 0);
                          }}
                          onSendSegment={() => handleSendSingleSegment(selectedSegment)}
                        />
                      )}
                    </div>
                  }
                  serialContent={
                    <SerialTelemetryTab
                      isFlashDirty={!isFlashSynced}
                      hasAnyFlashRoute={hasAnyFlashRoute}
                      telemetryAnalysis={telemetryAnalysis}
                      lidar={lidarUi}
                      onSendSingleSegment={handleSendSingleSegment}
                      onStartSequentialRace={handleStartFullRace}
                      onSaveRouteToFlash={async () => {
                        const sp = planner.effectiveStartPose;
                        const ok = await serial.saveRouteToFlash({
                          name: planner.activeGroup.name,
                          parking: planner.startParking === 'parking1' ? 1 : 2,
                          startX: sp.x,
                          startY: sp.y,
                          startYawRad: sp.yawRad,
                          segments: planner.segments,
                          scaraManifest,
                          scaraAllowFallback,
                        });
                        if (ok) {
                          markGroupSynced(
                            [{ id: planner.activeGroupId, fingerprint: activeGroupFingerprint }],
                            'flash'
                          );
                          // 固化到 H7 Flash 成功时顺带同步至树莓派 :8899 共享路线库，确保 7 寸屏零漂移
                          if (serial.transportMode === 'ws-bridge') {
                            void serial
                              .publishRouteStoreToBridge(
                                {
                                  schemaVersion: 8,
                                  activeGroupId: planner.activeGroup.id,
                                  groups: planner.groups,
                                },
                                '电控 PC (Flash同步)'
                              )
                              .catch(() => {});
                          }
                        }
                      }}
                      onClearFlashRoute={async () => {
                        await serial.clearFlashRoute();
                        setSyncRecords((prev) => {
                          const next: Record<string, GroupSyncRecord> = {};
                          for (const [k, v] of Object.entries(prev)) {
                            next[k] = { headerFingerprint: v.headerFingerprint, headerAt: v.headerAt };
                          }
                          try {
                            localStorage.setItem(SYNC_RECORDS_KEY, JSON.stringify(next));
                          } catch {
                            // ignore
                          }
                          return next;
                        });
                      }}
                      onCopyBlackboxMarkdown={handleCopyText}
                      onOpenBlackboxCalibration={() => setShowBlackboxCalibModal(true)}
                      onImportRecordingClick={() => telemetryInputRef.current?.click()}
                      onExportAnalysisReport={handleExportAnalysisReport}
                      onSelectSegment={handleSelectSegment}
                    />
                  }
                  fieldContent={
                    <FieldExportTab
                      groups={planner.groups}
                      activeGroupId={planner.activeGroupId}
                      headerExportMode={headerExportMode}
                      onHeaderExportModeChange={setHeaderExportMode}
                      bundleGroupIds={bundleGroupIds}
                      onToggleBundleGroupId={handleToggleBundleGroupId}
                      plannerEngine={planner.plannerEngine}
                      narrowCorridorPenalty={planner.narrowCorridorPenalty}
                      onNarrowPenaltyChange={planner.setNarrowCorridorPenalty}
                      startParking={planner.startParking}
                      qrBoardYGrid={planner.qrBoardYGrid}
                      onQrBoardYChange={planner.setQrBoardYGrid}
                      materialYGrid={planner.materialYGrid}
                      onMaterialYChange={planner.setMaterialYGrid}
                      stations={planner.stations}
                      stationOffsets={planner.stationOffsets}
                      onStationOffsetChange={planner.setStationOffset}
                      startPoseOffset={planner.startPoseOffset}
                      effectiveStartPose={planner.effectiveStartPose}
                      onStartPoseOffsetChange={(patch) => planner.setStartPoseOffset(patch)}
                      onResetStartPoseOffset={() => {
                        planner.resetStartPoseOffset();
                        pushToast('已重置发车相对位姿至启停框理论中心', 'info');
                      }}
                      isStartPoseToolActive={toolMode === 'startPose'}
                      onToggleStartPoseTool={() =>
                        setToolMode((cur) => (cur === 'startPose' ? 'select' : 'startPose'))
                      }
                      onApplyTrainingFieldPreset={() => {
                        planner.applyTrainingFieldPreset();
                        pushToast('已恢复 2027 国赛默认工位基准', 'info');
                      }}
                      onApplyNationalStandardPreset={() => {
                        planner.applyNationalStandardPreset();
                        pushToast('已重置为国赛理论标准（全部工位归 1.200）', 'info');
                      }}
                      onSyncLatestBaseline={handleSyncLatestBaseline}
                      blockedEdges={planner.blockedEdges}
                      onToggleTopoEdge={handleToggleTopoEdge}
                      onToggleCenterE={() => {
                        const res = planner.toggleCenterEBlocked();
                        if (!res.ok) {
                          pushToast(res.reason || '无法封锁中央 E 路口', 'warning');
                        } else {
                          pushToast(
                            res.blocked
                              ? '已封锁中央 E 路口（自动联封 B-E/D-E/E-F/E-H，改走外环）'
                              : '已解封中央 E 路口',
                            'info'
                          );
                        }
                      }}
                      obstacles={planner.obstacles}
                      onRemoveObstacle={planner.removeObstacleById}
                      onClearObstacles={planner.clearObstacles}
                      onRandomObstacles={(n) => {
                        const ok = planner.generateRandomObstacles(n);
                        if (!ok) pushToast('未能找到合法连通障碍组合', 'warning');
                      }}
                      segments={planner.segments}
                      onDownloadHeader={handleExportHeader}
                      onCopyHeader={handleCopyText}
                      onExportJson={handleExportJson}
                      onExportAllGroupsJson={handleExportAllGroupsJson}
                      onImportJsonClick={() => fileInputRef.current?.click()}
                      onResetAll={() => {
                        planner.resetToDefault();
                        playback.reset();
                        pushToast('已恢复全部内置默认路线组', 'info');
                      }}
                      firmwareDirInfo={firmwareDirInfo}
                      firmwareTaskRunning={firmwareTaskRunning}
                      onSelectFirmwareDir={handleSelectFirmwareDir}
                      onDirectWriteHeader={handleDirectWriteHeader}
                      onRunFirmwareTask={handleRunFirmwareTask}
                      onCancelFirmwareTask={handleCancelFirmwareTask}
                    />
                  }
                />
              </SectionErrorBoundary>
            )}
          </>
        )}
      </div>

      {/* 全局抽屉与弹窗（均独立隔离） */}
      <BottomLogDrawer
        isOpen={showLogs}
        logs={serial.logs}
        onClose={() => setShowLogs(false)}
        onClear={serial.clearLogs}
        onExport={serial.exportLogs}
      />

      <CommandPalette
        isOpen={showCommandPalette}
        commands={commands}
        onClose={() => setShowCommandPalette(false)}
      />

      <TaskScoreModal
        isOpen={showTaskScore}
        onClose={() => setShowTaskScore(false)}
        isSerialConnected={serial.isConnected}
        taskCode={taskCode}
        taskInfo={taskInfo}
        stats={stats}
        onResetStats={resetStats}
      />

      <ProtocolModal
        isOpen={showProtocol}
        onClose={() => setShowProtocol(false)}
        onCopyExample={handleCopyText}
      />

      <CreateRouteGroupModal
        isOpen={showCreateGroupModal}
        activeGroup={planner.activeGroup}
        onClose={() => setShowCreateGroupModal(false)}
        onCreate={(spec) => {
          const created = planner.createCustomGroup(spec);
          playback.reset();
          pushToast(`已创建自定义路线组「${created.name}」(${created.segments.length}段)`, 'success');
        }}
      />

      <LivePreflightModalBridge
        isOpen={preflightModalTab !== null}
        initialTab={preflightModalTab ?? 'compare'}
        groups={planner.groups}
        activeGroupId={planner.activeGroupId}
        ghostGroupId={ghostGroupId}
        syncRecords={syncRecords}
        isSerialConnected={serial.isConnected}
        blackbox={serial.blackbox}
        onClose={() => setPreflightModalTab(null)}
        onSelectGroup={(id) => {
          planner.selectGroup(id);
          playback.reset();
        }}
        onSetGhostGroupId={setGhostGroupId}
        onJumpToSegment={(segIdx) => {
          setActiveWorkspace('planner');
          setRightTab('segments');
          handleSelectSegment(segIdx);
          setWaypointFocusNonce((n) => n + 1);
        }}
        onUnlockAndReplanAll={() => {
          planner.replanAllSegments(true);
          playback.reset();
          pushToast('已一键解除全部手工锁定并按最新规划引擎重算全赛程', 'success');
        }}
        onGoToSerial={() => {
          setActiveWorkspace('planner');
          setRightTab('serial');
        }}
        onExportHeader={handleExportHeader}
      />

      <MissionPlaybookModal
        isOpen={showMissionPlaybook}
        onClose={handleCloseMissionPlaybook}
      />

      <BlackboxCalibrationModal
        isOpen={showBlackboxCalibModal}
        onClose={() => setShowBlackboxCalibModal(false)}
        blackbox={serial.blackbox}
        segments={planner.segments}
        currentOffsets={planner.stationOffsets}
        isSerialConnected={serial.isConnected}
        flashSyncing={serial.flashSyncing}
        onApplyOffsets={(updates, alsoSaveToFlash) => {
          const entries = Object.entries(updates);
          if (entries.length === 0) return;
          if (alsoSaveToFlash) {
            pendingFlashAfterCalibRef.current = true;
          }
          for (const [sid, off] of entries) {
            if (off) {
              planner.setStationOffset(sid as any, off);
            }
          }
          playback.reset();
          pushToast(
            alsoSaveToFlash
              ? `已更新 ${entries.length} 个工位补偿，正在同步固化到 MCU Flash…`
              : `已写入 ${entries.length} 个工位补偿（支持 Ctrl+Z 撤销）`,
            'success'
          );
        }}
      />

      <CollisionConfirmModal
        isOpen={pendingRiskAction !== null}
        actionLabel={pendingRiskAction?.label ?? ''}
        segments={planner.segments}
        collisionReports={planner.collisionReports}
        onCancel={() => setPendingRiskAction(null)}
        onConfirm={() => {
          const act = pendingRiskAction;
          setPendingRiskAction(null);
          act?.run();
        }}
      />
    </div>
  );
};

export default PcStudioApp;
