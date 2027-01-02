import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CanvasLayerVisibility,
  DynamicObstacle,
  LidarCalibData,
  LidarCtrlAction,
  ParkingId,
  TopoEdgeId,
  WorkbenchRole,
} from '../types';
import { FW_CFG, getEffectiveStartPose, getStartYawDeg, getStationPositions } from '../core/constants';
import { degToRad } from '../core/coords';
import { buildDilatedOccupancyGrid } from '../core/astar';
import { buildSegmentTrajectory } from '../core/trajectory';
import { checkSegmentCollision } from '../core/collision';
import { planTopologySegment } from '../core/topology';
import {
  createBuiltinRouteGroups,
  loadSavedGroupsStore,
  PersistedGroupsStore,
  replanGroupSegments,
  ROUTE_GROUPS_STORAGE_KEY,
  sanitizePersistedGroupsStore,
} from '../core/routeGroupBuilder';
import { DEFAULT_MISSION_GLOBAL_CONFIG, sanitizeMissionGlobalConfig } from '../core/missionPlaybook';
import { loadScaraManifestFromStorage } from '../core/scaraManifest';
import {
  CyqmLidarScanPayload,
  evaluateLidarReplanSafety,
  mapCyqmScanToField,
  MappedLidarScanResult,
} from '../core/cyqmLidar';
import {
  useFsmState,
  useHardwareDiag,
  useScaraState,
  useTelemetrySnapshot,
  useTelemetryTrail,
} from '../core/telemetryStore';
import { TelemetryState } from '../types';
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
 * 独立隔离的视觉轮询容器：
 * 仅在组件内部按 1s 周期轮询 /api/vision/health，仅在 online 布尔值或 qr_text 真实变化时通知父级，
 * 彻底杜绝轮询导致的 PiCockpitApp / FieldCanvas / 任务码面板每秒多次无效重渲染。
 */
const PiVisionPaneIsolated: React.FC<{
  visionUrl: string;
  autoPauseForRace: boolean;
  onControlVisionService: (action: 'start' | 'restart') => Promise<void>;
  serviceBusy: boolean;
  onOnlineChange: (online: boolean) => void;
  onQrTextChange: (qrText: string | undefined) => void;
}> = ({
  visionUrl,
  autoPauseForRace,
  onControlVisionService,
  serviceBusy,
  onOnlineChange,
  onQrTextChange,
}) => {
  const visionPoll = useVisionHealthPoll(visionUrl, true, 1000);
  const qrText = visionPoll.online ? visionPoll.health?.target?.qr_text : undefined;

  useEffect(() => {
    onOnlineChange(visionPoll.online);
  }, [visionPoll.online, onOnlineChange]);

  useEffect(() => {
    onQrTextChange(qrText);
  }, [qrText, onQrTextChange]);

  return (
    <PiVisionLivePane
      visionUrl={visionUrl}
      health={visionPoll.health}
      online={visionPoll.online}
      autoPauseForRace={autoPauseForRace}
      onControlVisionService={onControlVisionService}
      serviceBusy={serviceBusy}
    />
  );
};

/**
 * 树莓派 7 寸屏遥测节流订阅 Hook：
 * - 离散关键状态（连接/定位有效/比赛阶段/遥控权/抓放计数）变化时立即放行；
 * - 纯连续读数（电压/位姿/航向）按 minIntervalMs 节流，若设置了位移/航向阈值则真动时立刻放行；
 * - 彻底避免待命静止态下 10Hz TELEMETRY 持续触发 Canvas 与顶栏无效重绘发热。
 */
function useThrottledPiTelemetry(
  minIntervalMs: number,
  poseMoveThresholdM?: number,
  yawThresholdDeg?: number
): TelemetryState {
  const live = useTelemetrySnapshot();
  const lastRef = useRef<{ snapshot: TelemetryState; ts: number } | null>(null);

  if (lastRef.current === null) {
    lastRef.current = { snapshot: live, ts: Date.now() };
    return live;
  }

  const prev = lastRef.current.snapshot;
  const now = Date.now();

  const discreteChanged =
    prev.connected !== live.connected ||
    prev.hasPose !== live.hasPose ||
    prev.matchPhase !== live.matchPhase ||
    prev.rcMode !== live.rcMode ||
    prev.rcOnline !== live.rcOnline ||
    prev.picked !== live.picked ||
    prev.placed !== live.placed;

  const movedEnough =
    poseMoveThresholdM !== undefined &&
    Math.hypot(live.odomX - prev.odomX, live.odomY - prev.odomY) >= poseMoveThresholdM;

  const rotatedEnough =
    yawThresholdDeg !== undefined &&
    Math.abs(live.yawDeg - prev.yawDeg) >= yawThresholdDeg;

  const intervalElapsed = minIntervalMs <= 0 || now - lastRef.current.ts >= minIntervalMs;

  if (discreteChanged || movedEnough || rotatedEnough || intervalElapsed) {
    lastRef.current = { snapshot: live, ts: now };
  }

  return lastRef.current.snapshot;
}

const LivePiTopBarBridge: React.FC<
  Omit<React.ComponentProps<typeof MonitorTopBar>, 'telemetry'>
> = (props) => {
  // 待命/赛中顶栏仅需 2Hz 刷新电压等读数，离散状态（连接/阶段/遥控权）0 延迟
  const telemetry = useThrottledPiTelemetry(500);
  return <MonitorTopBar {...props} telemetry={telemetry} />;
};

const LivePiCanvasBridge: React.FC<
  Omit<React.ComponentProps<typeof FieldCanvas>, 'telemetry' | 'telemetryTrail'> & {
    idleThrottle: boolean;
  }
> = ({ idleThrottle, ...props }) => {
  // 待命静止时 2Hz 刷新，车体位移≥5mm 或航向变化≥1° 立刻跟上；赛中 10Hz 全速实时渲染
  const telemetry = useThrottledPiTelemetry(
    idleThrottle ? 500 : 0,
    idleThrottle ? 0.005 : undefined,
    idleThrottle ? 1.0 : undefined
  );
  const telemetryTrail = useTelemetryTrail();
  return <FieldCanvas {...props} telemetry={telemetry} telemetryTrail={telemetryTrail} />;
};

const LivePiMiniPanelBridge: React.FC<
  Omit<React.ComponentProps<typeof PiTelemetryMiniPanel>, 'telemetry' | 'fsm'>
> = (props) => {
  // 赛中数据看板 4Hz 刷新，兼顾可读性与树莓派 CPU 降温
  const telemetry = useThrottledPiTelemetry(250);
  const fsm = useFsmState();
  return <PiTelemetryMiniPanel {...props} telemetry={telemetry} fsm={fsm} />;
};

/** 独立节流桥接 7 寸屏发车门禁：避免 PiCockpitApp 根组件订阅 10Hz 遥测导致全树重绘发热 */
const LivePiLaunchDockBridge: React.FC<
  Omit<React.ComponentProps<typeof PiLaunchDock>, 'busVoltage' | 'diag' | 'scara'>
> = (props) => {
  const telemetry = useThrottledPiTelemetry(500);
  const diag = useHardwareDiag();
  const scara = useScaraState();
  return (
    <PiLaunchDock
      {...props}
      busVoltage={telemetry.busVoltage}
      diag={diag}
      scara={scara}
    />
  );
};

/**
 * 树莓派 7 寸独立赛场驾驶舱（?mode=pi）
 * - 车上 7 寸触摸屏作为比赛现场唯一发车触发源：底部常驻防误触 0.5s 蓄力【发车发射台】+【复位/新圈】
 * - 发车后自动折叠为 1 行极简赛中进度条，确保左侧 60% 裁判巨字任务码零遮挡
 * - 内置本地 CYQM 550/450/400 真值映射与 8 段重规划闭环，预留真机 LIDAR_SCAN 接入位及 3.5s 超时自动兜底默认路线
 */
const PiCockpitApp: React.FC<PiCockpitAppProps> = ({ onSwitchRole }) => {
  const { pushToast } = useAppToast();
  const { theme, cycleTheme, effectiveTheme } = useTheme();
  const uiScale = useUiScale((pct) => pushToast(`界面缩放已调整为 ${pct}%`, 'info'), 'pi');
  const { serial, qrScanner, taskCode, taskInfo, visionUrl, clearTaskCode, resetStats } = useComm();
  const {
    client: serialClient,
    fetchRouteStoreFromBridge,
    subscribeRouteStoreUpdates,
    subscribeLidarEvents,
    sendLidarCtrl,
    dispatchRouteToRam,
    clearTrail,
  } = serial;
  const serialStateRef = useRef({
    isConnected: serial.isConnected,
    isReadonlyObserver: serial.isReadonlyObserver,
    controllerLabel: serial.bridgeMeta.controllerLabel,
    isRcOverride: serial.isRcOverride,
    rcMode: serial.rcMode,
  });
  serialStateRef.current = {
    isConnected: serial.isConnected,
    isReadonlyObserver: serial.isReadonlyObserver,
    controllerLabel: serial.bridgeMeta.controllerLabel,
    isRcOverride: serial.isRcOverride,
    rcMode: serial.rcMode,
  };
  const lastSyncedRevRef = useRef<number | null>(null);
  const [perfLite, setPerfLite] = useState(true);

  const [visionOnline, setVisionOnline] = useState(false);
  const [liveQrText, setLiveQrText] = useState<string | undefined>(undefined);

  // 安全防呆：进入 Pi 端侧赛场模式自动确保二维码走「现场直通 H7」
  useEffect(() => {
    if (qrScanner.status.forwardMode === 'debug_intercept') {
      qrScanner.setForwardMode('live', true);
    }
  }, [qrScanner.status.forwardMode, qrScanner.setForwardMode]);

  // 加载路线组真源：默认读本机 localStorage，连上树莓派 :8899 后自动拉取服务端共享真源并监听热更新
  const [syncedStore, setSyncedStore] = useState<PersistedGroupsStore | null>(() => loadSavedGroupsStore());
  const initialStore = useMemo(() => {
    const groups = syncedStore?.groups?.length ? syncedStore.groups : createBuiltinRouteGroups();
    const activeIdx = Math.max(
      0,
      groups.findIndex((g) => g.id === syncedStore?.activeGroupId)
    );
    const activeGroup = groups[activeIdx] ?? groups[0];
    const missionCfg = sanitizeMissionGlobalConfig(activeGroup.missionConfig ?? DEFAULT_MISSION_GLOBAL_CONFIG);
    return { groups, activeGroup, activeIdx, missionCfg };
  }, [syncedStore]);

  const pullSharedRoutesToPi = useCallback(
    async (silentIfEmpty = true) => {
      try {
        const res = await fetchRouteStoreFromBridge();
        if (!res.hasStore || !res.store) return;
        // 幂等保护：静默初始拉取遇到同一版本时跳过重复写入 localStorage 与重建 8 段轨迹
        if (silentIfEmpty && res.rev > 0 && lastSyncedRevRef.current === res.rev) {
          return;
        }
        const clean = sanitizePersistedGroupsStore(res.store);
        if (!clean) return;
        lastSyncedRevRef.current = res.rev;
        setSyncedStore(clean);
        try {
          localStorage.setItem(ROUTE_GROUPS_STORAGE_KEY, JSON.stringify(clean));
        } catch {
          // ignore storage errors
        }
        const active = clean.groups.find((g) => g.id === clean.activeGroupId) ?? clean.groups[0];
        if (active) {
          setSelectedParking(active.startParking);
          setLiveBlockedEdges(active.blockedEdges);
          setLiveObstacles(active.obstacles);
          if (active.missionConfig?.preStartLidarEnabled !== undefined) {
            setLidarEnabled(Boolean(active.missionConfig.preStartLidarEnabled));
          }
        }
        if (!silentIfEmpty) {
          pushToast(
            `已同步最新车上路线 v${res.rev}（${active?.name ?? `${clean.groups.length}组`} · ${res.updatedBy || '电控发布'}）`,
            'success'
          );
        }
      } catch {
        // 离线或无共享库时静默使用本地基线
      }
    },
    [fetchRouteStoreFromBridge, pushToast]
  );

  // 7 寸屏启动及每次收到电控发布广播时自动拉取最新路线真源（绝不依赖整个 serial 对象）
  useEffect(() => {
    void pullSharedRoutesToPi(true);
    return subscribeRouteStoreUpdates(() => {
      void pullSharedRoutesToPi(false);
    });
  }, [subscribeRouteStoreUpdates, pullSharedRoutesToPi]);

  // 串口桥 / 网络闪断重连恢复后自动对账最新共享路线版本 rev
  useEffect(() => {
    if (serial.isConnected) {
      void pullSharedRoutesToPi(true);
    }
  }, [serial.isConnected, pullSharedRoutesToPi]);

  /** 7 寸屏赛前维护/收臂动作前若处于只读围观态，先自动抢回主控权，防台下僵尸锁拦截 */
  const ensurePiWriteControl = useCallback(async () => {
    if (serialStateRef.current.isConnected && serialStateRef.current.isReadonlyObserver) {
      await serial.claimControl('Pi 7寸屏');
    }
  }, [serial.claimControl]);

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
  const [lidarCalibInfo, setLidarCalibInfo] = useState<LidarCalibData | null>(null);
  const [lidarCalibFrame, setLidarCalibFrame] = useState<number | null>(null);
  const [visionSvcBusy, setVisionSvcBusy] = useState(false);

  const handleControlVisionService = useCallback(
    async (action: 'start' | 'restart') => {
      setVisionSvcBusy(true);
      try {
        const res = await fetch('/api/vision/service', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.ok) {
          pushToast(
            data.active ? 'gc-vision 视觉服务已启动就绪' : `gc-vision 状态: ${data.state}`,
            data.active ? 'success' : 'warning'
          );
        } else {
          pushToast(data?.error || '启动视觉服务失败', 'error');
        }
      } catch (err: any) {
        pushToast(`请求视觉服务失败: ${err?.message ?? err}`, 'error');
      } finally {
        setVisionSvcBusy(false);
      }
    },
    [pushToast]
  );

  // 串口断开时自动清除校准中进度锁，避免重连后 7 寸屏维护按钮锁死
  useEffect(() => {
    if (!serial.isConnected) {
      setLidarCalibFrame(null);
    }
  }, [serial.isConnected]);

  // 串口就绪且处于待命态时，静默串行预查一次诊断/SCARA/雷达状态，供 7 寸屏发车软门禁使用
  useEffect(() => {
    if (!serial.isConnected || launchPhase !== 'ready') return;
    let cancelled = false;
    const t1 = window.setTimeout(() => {
      if (!cancelled) void serialClient.sendFrame('REQ_DIAG', {}, { silent: true }).catch(() => {});
    }, 80);
    const t2 = window.setTimeout(() => {
      if (!cancelled) void serial.sendScaraCtrl({ action: 'status' }, { silent: true }).catch(() => {});
    }, 160);
    const t3 = window.setTimeout(() => {
      if (!cancelled) void serialClient.sendLidarCtrl({ action: 'status' }).catch(() => {});
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [serial.isConnected, launchPhase, serialClient, serial.sendScaraCtrl]);

  const timeoutTimerRef = useRef<number | null>(null);
  const clearLaunchTimers = useCallback(() => {
    if (timeoutTimerRef.current !== null) {
      window.clearTimeout(timeoutTimerRef.current);
      timeoutTimerRef.current = null;
    }
  }, []);

  /**
   * 7 寸屏最终兜底 UI 看门狗（防串口彻底断开）：
   * H7 固件自身已有两段看门狗（单次扫描进度静默 3.5s / 总上限 8s，及上报后等 ROUTE_COMMIT 3.5s）并主动回发 fallback，
   * 故前端保底阈值放宽至 Math.max(timeoutMs + 6500, 10000)，且每次收到 LIDAR_STATUS 进度帧时自动续命，杜绝 12~14 圈或重扫时误报超时。
   */
  const armFallbackWatchdog = useCallback(
    (timeoutMs: number) => {
      clearLaunchTimers();
      const guardMs = Math.max(timeoutMs + 6500, 10000);
      timeoutTimerRef.current = window.setTimeout(() => {
        timeoutTimerRef.current = null;
        setLaunchPhase('fallback_running');
        pushToast('启停区雷达链路长期无响应 · 已自动兜底改跑默认路线', 'warning');
      }, guardMs);
    },
    [clearLaunchTimers, pushToast]
  );

  useEffect(() => clearLaunchTimers, [clearLaunchTimers]);

  // 航模遥控器最高权限接管时：立即清零扫障倒计时、校准进度与非就绪相位，避免 7 寸屏残留卡死
  useEffect(() => {
    if (!serial.isRcOverride) return;
    clearLaunchTimers();
    setLidarCalibFrame(null);
    if (launchPhase !== 'ready') {
      setLaunchPhase('ready');
      setLidarFrameCount(0);
    }
  }, [serial.isRcOverride, launchPhase, clearLaunchTimers]);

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
    let hasAnyFlash = false;
    let flashGroupId: string | null = null;
    try {
      const raw = localStorage.getItem('gc2027_sync_records_v1');
      if (raw) {
        const recs = JSON.parse(raw);
        if (recs && typeof recs === 'object') {
          for (const [gid, r] of Object.entries<any>(recs)) {
            if (r?.flashFingerprint) {
              hasAnyFlash = true;
              flashGroupId = gid;
              break;
            }
          }
        }
      }
    } catch {
      // ignore
    }

    // 1) 若当前选中的启停区恰好对应已固化到 Flash G0 的路线组，直接走 Flash 槽 0
    if (hasAnyFlash && flashGroupId) {
      const flashedGroup = initialStore.groups.find((g) => g.id === flashGroupId);
      if (flashedGroup && flashedGroup.startParking === selectedParking) {
        return 0;
      }
    }

    // 2) 否则优先匹配所选启停区（如随机切到 P2）对应的路线组索引，防 P2 误跑 P1 组撞墙
    let matchedIdx = routeSnapshot.activeIdx;
    if (initialStore.activeGroup.startParking !== selectedParking) {
      const parkingIdx = initialStore.groups.findIndex((g) => g.startParking === selectedParking);
      if (parkingIdx >= 0) {
        matchedIdx = parkingIdx;
      }
    }

    // 若 Flash G0 存着另一区路线，固件内置组索引按 +1 顺移（对齐 resolveMcuStartRouteIdx）
    return hasAnyFlash ? matchedIdx + 1 : matchedIdx;
  }, [initialStore.groups, initialStore.activeGroup.startParking, routeSnapshot.activeIdx, selectedParking]);

  const sendDirectStart = useCallback(
    async (isFallback = false) => {
      const parkingNum = selectedParking === 'parking1' ? 1 : 2;
      const routeIdx = resolveStartRouteIdx();
      setLaunchPhase(isFallback ? 'fallback_running' : 'running');
      if (serial.isConnected) {
        try {
          await serial.client.sendStart(parkingNum, routeIdx, { lidar: 0 });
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
   * 车载树莓派 7 寸屏真机 H7 LIDAR_SCAN 闭环处理入口：
   * 1) 550/450/400 真值映射 + 8 段重算 + SAT 300×300mm 0 碰撞门禁
   * 2) 全部 0 碰撞 → RAM 极速整圈下发 ROUTE_BEGIN(persist:0)/ROUTE_SEG/ROUTE_COMMIT(auto_run:1) 并折叠回赛中看板
   * 3) 异常/断连/碰撞 → 严禁下发不安全路径，立即自动兜底改跑 Flash 默认路线
   */
  const handleIncomingPiLidarScan = useCallback(
    async (payload: CyqmLidarScanPayload) => {
      clearLaunchTimers();
      const mapped = mapCyqmScanToField(payload, selectedParking);
      setLastLidarScan(mapped);
      setLidarFrameCount(14);
      setLaunchPhase('replanning');

      const safety = evaluateLidarReplanSafety(initialStore.activeGroup, mapped, selectedParking);
      if (!safety.isSafeToDispatch) {
        pushToast(
          `安全门禁拦截（${safety.reason ?? '扫障异常'}）· 已自动兜底改跑 Flash 默认路线`,
          'warning'
        );
        await sendDirectStart(true);
        return;
      }

      setLiveBlockedEdges(mapped.blockedEdges);
      setLiveObstacles(mapped.obstacles);

      // 若当前 7 寸屏处于只读围观态（电控 PC 正在桌面接管调雷达），只更新屏上障碍地图预览，绝不重复下发 RAM 撞车
      if (serialStateRef.current.isReadonlyObserver) {
        setLaunchPhase('running');
        pushToast(
          `只读围观：已同步雷达避障预演（由主控「${serialStateRef.current.controllerLabel || 'PC端'}」负责 RAM 放行）`,
          'info'
        );
        return;
      }

      const startPose = getEffectiveStartPose(
        safety.group.startParking,
        safety.group.startPoseOffset
      );
      const parkingNum: 1 | 2 = selectedParking === 'parking1' ? 1 : 2;
      if (serialStateRef.current.isConnected) {
        const ok = await dispatchRouteToRam({
          name: `CYQM P${parkingNum} (${mapped.blockedEdges.join('/') || '无障'})`,
          parking: parkingNum,
          startX: startPose.x,
          startY: startPose.y,
          startYawRad: degToRad(startPose.yawDeg),
          segments: safety.group.segments,
          autoRun: true,
          scaraManifest: loadScaraManifestFromStorage(),
          scaraAllowFallback: true,
        });
        setLaunchPhase(ok ? 'running' : 'fallback_running');
      } else {
        setLaunchPhase('running');
        pushToast(
          `CYQM 0碰撞重算完成（最小净空 +${safety.minClearanceMm.toFixed(0)}mm），H7 未连接仅更新屏态`,
          'info'
        );
      }
    },
    [
      clearLaunchTimers,
      selectedParking,
      initialStore.activeGroup,
      dispatchRouteToRam,
      pushToast,
      sendDirectStart,
    ]
  );

  // 订阅真实串口的 LIDAR_STATUS / LIDAR_SCAN / LIDAR_CALIB 帧，自动驱动 7 寸屏进度大卡、赛前校准与 RAM 极速下发
  useEffect(() => {
    const timeoutMs = initialStore.missionCfg.lidarScanTimeoutMs ?? 3500;
    return subscribeLidarEvents({
      onStatus: (st) => {
        // 赛前校准期间 H7 会推 reason="calibrating"，仅更新校准进度，绝不干扰 7 寸屏发车相位
        if (st.reason === 'calibrating') {
          setLidarCalibFrame(st.frame);
          return;
        }
        if (st.stage === 'extending') {
          setLaunchPhase('lidar_extending');
          setLidarFrameCount(st.frame);
          armFallbackWatchdog(timeoutMs);
        } else if (st.stage === 'scanning') {
          setLaunchPhase('lidar_scanning');
          setLidarFrameCount(st.frame);
          armFallbackWatchdog(timeoutMs);
        } else if (st.stage === 'locked') {
          setLidarFrameCount(st.total);
        } else if (st.stage === 'fallback') {
          clearLaunchTimers();
          setLaunchPhase('fallback_running');
          pushToast(
            `H7 雷达上报兜底（${st.reason || '扫描异常'}）· 已改跑默认路线`,
            'warning'
          );
        }
      },
      onScan: (payload) => {
        void handleIncomingPiLidarScan(payload);
      },
      onCalib: (calib) => {
        setLidarCalibInfo(calib);
        setLidarCalibFrame(null);
        if (calib.calibZone > 0) {
          if (calib.ok) {
            pushToast(
              `P${calib.calibZone} 免拔线校准已保存（残差 ${calib.residualMm}mm · FW v${calib.fw || '--'}）`,
              'success'
            );
          } else {
            pushToast(`P${calib.calibZone} 校准失败：${calib.msg || '未知错误'}`, 'error');
          }
        } else if (!calib.online) {
          pushToast(`CYQM 雷达离线：${calib.msg || '请检查接线与供电'}`, 'warning');
        }
      },
    });
  }, [
    subscribeLidarEvents,
    initialStore.missionCfg.lidarScanTimeoutMs,
    armFallbackWatchdog,
    clearLaunchTimers,
    pushToast,
    handleIncomingPiLidarScan,
  ]);

  /** 7 寸屏赛前维护指令：伸出调平 / 收回检录 / 免拔线校准 P1/P2 / 查状态 */
  const handlePiLidarCtrl = useCallback(
    async (action: LidarCtrlAction, zone?: 1 | 2) => {
      if (!serialStateRef.current.isConnected) {
        pushToast('H7 串口未连接，无法执行雷达维护指令', 'warning');
        return;
      }
      if (serialStateRef.current.isRcOverride && (action === 'extend' || action === 'calibrate')) {
        pushToast(`航模遥控器接管中 (${serialStateRef.current.rcMode})，禁止执行伸出/校准`, 'warning');
        return;
      }
      if (action !== 'status') {
        await ensurePiWriteControl();
      }
      const servoMs = initialStore.missionCfg.lidarServoExtendMs ?? 300;
      if (action === 'calibrate') {
        setLidarCalibFrame(0);
      }
      void sendLidarCtrl(action, { zone, servoMs });
    },
    [sendLidarCtrl, ensurePiWriteControl, initialStore.missionCfg.lidarServoExtendMs, pushToast]
  );

  // 挂载到 window 调试钩子，便于现场排查
  useEffect(() => {
    (window as any).__gc2027PiApplyLidarScan = handleIncomingPiLidarScan;
    return () => {
      delete (window as any).__gc2027PiApplyLidarScan;
    };
  }, [handleIncomingPiLidarScan]);

  /** 7 寸屏按住 0.5s 确认发车入口（若此时控制权临时在 PC 端，先自动抢回赛场发车唯一主控再发车） */
  const handleLaunchConfirmed = useCallback(async () => {
    clearLaunchTimers();
    if (serial.isRcOverride) {
      pushToast(
        serial.rcMode === 'RC_ESTOP'
          ? '航模遥控器硬急停锁车中 (RC_ESTOP)，请先拨回 AUTO 再发车'
          : '航模遥控器已接管 (RC_MANUAL)，请先拨回 AUTO 再发车',
        serial.rcMode === 'RC_ESTOP' ? 'error' : 'warning'
      );
      return;
    }
    if (serial.isConnected && serial.isReadonlyObserver) {
      await serial.claimControl('Pi 7寸屏');
    }
    if (!lidarEnabled) {
      if (serial.isConnected) {
        pushToast(`P${selectedParking === 'parking1' ? 1 : 2} 直发默认路线起跑！`, 'success');
      }
      void sendDirectStart(false);
      return;
    }

    // 开启启停区 CYQM 雷达扫障：透传剧本 00 号行参数进入伸舵机/等14圈扫障态，并启动超时自动兜底保护
    const servoMs = initialStore.missionCfg.lidarServoExtendMs ?? 300;
    const timeoutMs = initialStore.missionCfg.lidarScanTimeoutMs ?? 3500;
    setLaunchPhase('lidar_extending');
    setLidarFrameCount(0);
    pushToast(
      `已触发发车：等待启停区 CYQM 雷达扫障（${(timeoutMs / 1000).toFixed(1)}s 超时自动兜底默认路线）`,
      'info'
    );

    if (serial.isConnected) {
      const parkingNum = selectedParking === 'parking1' ? 1 : 2;
      void serial.client
        .sendStart(parkingNum, resolveStartRouteIdx(), {
          lidar: 1,
          servoMs,
          timeoutMs,
        })
        .catch((e) => {
          pushToast(`发送 START 失败: ${e}`, 'error');
        });
    }

    armFallbackWatchdog(timeoutMs);
  }, [
    clearLaunchTimers,
    armFallbackWatchdog,
    lidarEnabled,
    selectedParking,
    initialStore.missionCfg.lidarServoExtendMs,
    initialStore.missionCfg.lidarScanTimeoutMs,
    serial.isConnected,
    serial.isRcOverride,
    serial.rcMode,
    serial.isReadonlyObserver,
    serial.claimControl,
    serial.client,
    resolveStartRouteIdx,
    pushToast,
    sendDirectStart,
  ]);

  /** 一键复位 / 重开新圈（跑完一圈或急停后原地复跑，无需切回 PC 模式；默认全清任务码防误命中上一把缓存） */
  const handleResetNewRun = useCallback(() => {
    clearLaunchTimers();
    setLaunchPhase('ready');
    setLidarFrameCount(0);
    setLastLidarScan(null);
    setLiveBlockedEdges(initialStore.activeGroup.blockedEdges);
    setLiveObstacles(initialStore.activeGroup.obstacles);
    clearTrail();
    clearTaskCode();
    resetStats();
    if (serialStateRef.current.isConnected) {
      const parkingNum: 1 | 2 = selectedParking === 'parking1' ? 1 : 2;
      void (async () => {
        await ensurePiWriteControl();
        await serialClient.sendReset({ parking: parkingNum }).catch(() => {});
      })();
    }
    pushToast('已复位本轮赛程、任务码与轨迹，可重新选区并按住 0.5s 发起新圈', 'success');
  }, [
    clearLaunchTimers,
    initialStore.activeGroup,
    clearTrail,
    clearTaskCode,
    resetStats,
    selectedParking,
    ensurePiWriteControl,
    serialClient,
    pushToast,
  ]);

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
        <LivePiTopBarBridge
          workbenchRole="pi"
          onWorkbenchRoleChange={onSwitchRole}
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
              liveQrText={liveQrText}
            />
          </SectionErrorBoundary>
        </div>

        <div
          className="w-[40%] min-w-[280px] h-full border-l-4 flex flex-col overflow-hidden"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          {/* 右上 56%：实时视觉流（待命 8fps 低功耗预览，发车自动挂起省电，保持左侧 60% 任务码不变并明显放大画面） */}
          <div className="h-[56%] min-h-0 flex flex-col overflow-hidden">
            <SectionErrorBoundary name="SCARA 实时视觉画面">
              <PiVisionPaneIsolated
                visionUrl={visionUrl}
                autoPauseForRace={launchPhase !== 'ready'}
                onControlVisionService={handleControlVisionService}
                serviceBusy={visionSvcBusy}
                onOnlineChange={setVisionOnline}
                onQrTextChange={setLiveQrText}
              />
            </SectionErrorBoundary>
          </div>

          {/* 右下 44%：左严格 1:1 正方形地图 + 右「赛前大按钮发车区 ↔ 赛中实时数据看板」自动切换 */}
          <div
            className="flex-1 min-h-0 border-t-4 flex overflow-hidden"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <div className="aspect-square h-full max-w-[52%] shrink-0 flex flex-col overflow-hidden">
              <SectionErrorBoundary name="实时定位地图">
                <LivePiCanvasBridge
                  idleThrottle={launchPhase === 'ready'}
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
                <LivePiMiniPanelBridge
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
                <LivePiLaunchDockBridge
                  parking={selectedParking}
                  onSelectParking={(p) => {
                    setSelectedParking(p);
                    pushToast(`发车区已切换为 ${p === 'parking1' ? 'P1 右下启停区' : 'P2 左下启停区'}`, 'info');
                  }}
                  lidarEnabled={lidarEnabled}
                  onToggleLidar={() => setLidarEnabled((v) => !v)}
                  lidarTimeoutMs={initialStore.missionCfg.lidarScanTimeoutMs ?? 3500}
                  isSerialConnected={serial.isConnected}
                  isVisionOnline={visionOnline}
                  phase={launchPhase}
                  frameCount={lidarFrameCount}
                  calibInfo={lidarCalibInfo}
                  calibFrame={lidarCalibFrame}
                  rcOverrideMode={serial.isRcOverride ? serial.rcMode : null}
                  onFoldScara={() => {
                    void (async () => {
                      await ensurePiWriteControl();
                      await serial.sendScaraCtrl({ action: 'fold' });
                      window.setTimeout(() => {
                        void serial.sendScaraCtrl({ action: 'status' }, { silent: true });
                      }, 1500);
                    })();
                  }}
                  onLidarCtrl={handlePiLidarCtrl}
                  onLaunchConfirmed={handleLaunchConfirmed}
                  onResetNewRun={handleResetNewRun}
                  onShortTapHint={(holdSecText = '0.5') =>
                    pushToast(`防搬车误触：请按住发车按钮 ${holdSecText} 秒触发`, 'info')
                  }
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
