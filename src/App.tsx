import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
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
} from './types';
import { SPEED_PRESETS } from './core/constants';
import {
  buildProjectJson,
  buildRouteGroupsJson,
  downloadTextFile,
  generatePresetRouteHeader,
  generatePresetRouteHeaderBundle,
  parseRouteImportJson,
} from './core/exporter';
import {
  analyzeTelemetryRecording,
  computeDualCarSyncDelta,
  generateTelemetryMarkdownReport,
  sampleRecordingAtTime,
} from './core/telemetryAnalysis';
import { computeGroupFingerprint, evaluateRouteGroup } from './core/routeAnalytics';
import { getDefaultVisionBaseUrl } from './core/visionClient';
import { parseTaskCode } from './utils/taskCode';
import { useTheme } from './hooks/useTheme';
import { useUiScale } from './hooks/useUiScale';
import { useRoutePlanner } from './hooks/useRoutePlanner';
import { usePlayback } from './hooks/usePlayback';
import { useTaskCodeState } from './hooks/useTaskCodeState';
import { useRaceStats } from './hooks/useRaceStats';
import { useSerialSession } from './hooks/useSerialSession';
import { useQrScannerSession } from './hooks/useQrScannerSession';
import TopBar from './components/layout/TopBar';
import BottomLogDrawer from './components/layout/BottomLogDrawer';
import FieldCanvas from './components/canvas/FieldCanvas';
import { AttitudeCompactChip, MonitorSidePanel, MonitorTopBar, VisionMonitorDock } from './components/canvas/HudOverlays';
import { PiMapFooterStrip, PiTaskCodeBanner, PiVisionLivePane, useVisionHealthPoll } from './components/canvas/PiCockpitView';
import PlaybackBar from './components/canvas/PlaybackBar';
import RightWorkbench, { WorkbenchTab } from './components/workbench/RightWorkbench';
import RouteGroupBar from './components/workbench/RouteGroupBar';
import SegmentList from './components/workbench/SegmentList';
import SegmentEditor from './components/workbench/SegmentEditor';
import SerialTelemetryTab from './components/workbench/SerialTelemetryTab';
import FieldExportTab from './components/workbench/FieldExportTab';
import TaskScoreModal from './components/modals/TaskScoreModal';
import ProtocolModal from './components/modals/ProtocolModal';
import CollisionConfirmModal from './components/modals/CollisionConfirmModal';
import CreateRouteGroupModal from './components/modals/CreateRouteGroupModal';
import PreflightCompareModal, { GroupSyncRecord } from './components/modals/PreflightCompareModal';
import BlackboxCalibrationModal from './components/modals/BlackboxCalibrationModal';
import CommandPalette, { CommandItem } from './components/modals/CommandPalette';
import VideoPanel from './components/VideoPanel';
import './index.css';

interface ToastItem {
  id: number;
  message: string;
  level: 'info' | 'success' | 'warning' | 'error';
}

const PERF_LITE_KEY = 'gc2027_perf_lite_v1';
const WORKBENCH_ROLE_KEY = 'gc2027_workbench_role_v1';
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

function getInitialWorkbenchRole(): WorkbenchRole {
  try {
    const q = new URLSearchParams(window.location.search).get('mode');
    if (q === 'pi' || q === 'pc') return q;
    const saved = localStorage.getItem(WORKBENCH_ROLE_KEY);
    if (saved === 'pi' || saved === 'pc') return saved;
  } catch {
    // ignore
  }
  return 'pc';
}

const App: React.FC = () => {
  const { theme, cycleTheme, effectiveTheme } = useTheme();
  const { taskCode, taskInfo, handleTaskCodeChange } = useTaskCodeState();
  const { stats, setStats } = useRaceStats();

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(0);
  const pushToast = useCallback((message: string, level: ToastItem['level'] = 'info') => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev.slice(-3), { id, message, level }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const uiScale = useUiScale(
    useCallback((pct: number) => pushToast(`界面缩放已调整为 ${pct}%`, 'info'), [pushToast])
  );

  const planner = useRoutePlanner();
  const playback = usePlayback(planner.segments, planner.trajectories, planner.selectedSegmentIndex);

  const serial = useSerialSession({
    startParking: planner.startParking,
    taskInfo,
    onTaskCodeReceived: (raw) => {
      handleTaskCodeChange(raw);
      const parsed = parseTaskCode(raw);
      if (parsed.valid) {
        pushToast(`收到 2027 任务码: ${raw}`, 'success');
      } else {
        pushToast(`收到任务码但格式不符合 2027 规范: ${raw}`, 'warning');
      }
    },
    setStats,
    onToast: pushToast,
  });

  // 离线批量计算实车录包的空间最近点 CTE 与航向误差（仅在录包或路线变化时算一次，树莓派零卡顿）
  const telemetryAnalysis = useMemo(
    () => analyzeTelemetryRecording(serial.activeRecording, planner.segments, planner.trajectories),
    [serial.activeRecording, planner.segments, planner.trajectories]
  );

  const [toolMode, setToolMode] = useState<CanvasToolMode>('select');
  const [rightTab, setRightTab] = useState<WorkbenchTab>('segments');
  const [headerExportMode, setHeaderExportMode] = useState<HeaderExportMode>('single');
  const [bundleGroupIds, setBundleGroupIds] = useState<string[]>(() => planner.groups.map((g) => g.id));
  const [workbenchRole, setWorkbenchRole] = useState<WorkbenchRole>(getInitialWorkbenchRole);
  const [monitorMode, setMonitorMode] = useState<boolean>(() => getInitialWorkbenchRole() === 'pi');
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [showTaskScore, setShowTaskScore] = useState(false);
  const [showProtocol, setShowProtocol] = useState(false);
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [showBlackboxCalibModal, setShowBlackboxCalibModal] = useState(false);
  const [dualReplayEnabled, setDualReplayEnabled] = useState(false);
  const [dualReplayOffsetS, setDualReplayOffsetS] = useState(0);
  const pendingFlashAfterCalibRef = useRef(false);
  const [preflightModalTab, setPreflightModalTab] = useState<'compare' | 'preflight' | null>(null);
  const [ghostGroupId, setGhostGroupId] = useState<string | null>(null);
  const [syncRecords, setSyncRecords] = useState<Record<string, GroupSyncRecord>>(loadSyncRecords);
  const [showVideo, setShowVideo] = useState(false);
  const [showMonitorVisionPip, setShowMonitorVisionPip] = useState(false);
  const [visionUrl, setVisionUrl] = useState<string>(() => getDefaultVisionBaseUrl());
  const visionPoll = useVisionHealthPoll(visionUrl, monitorMode, 500);

  // 独立二维码模块纯 ASCII 第二串口（后端默认现场直通必达 H7 + 400ms×3 ACK 重发 + 迟连补发）
  const qrScanner = useQrScannerSession({
    bridgeUrl: serial.bridgeUrl,
    onTaskCodeScanned: (code) => {
      handleTaskCodeChange(code);
      pushToast(`二维码串口识别任务码: ${code}`, 'success');
    },
    onWebSerialFallbackForward: (scan) => {
      // 仅当浏览器走本机 Web Serial 直连 H7（未走后端 WS 串口桥）时，由前端兜底补发
      if (serial.isConnected && serial.transportMode === 'webserial') {
        serial.sendRawLine(
          JSON.stringify({
            ver: '1.0',
            type: 'TASK_CODE',
            seq: 0,
            ts: Date.now(),
            data: { code: scan.code, groups: scan.groups ?? [], digits: scan.digits ?? [] },
          })
        );
      }
    },
    onToast: pushToast,
  });

  // 安全防呆：切入 Pi 端侧赛场模式时自动强制恢复「现场直通 H7」，彻底杜绝比赛忘关调试拦截
  useEffect(() => {
    if (workbenchRole === 'pi' && qrScanner.status.forwardMode === 'debug_intercept') {
      qrScanner.setForwardMode('live', true);
    }
  }, [workbenchRole, qrScanner.status.forwardMode, qrScanner.setForwardMode]);

  // 若暂无录包自动关闭双车同轴回放
  useEffect(() => {
    if (!serial.activeRecording && dualReplayEnabled) {
      setDualReplayEnabled(false);
    }
  }, [serial.activeRecording, dualReplayEnabled]);

  // 仿真/实车双车同轴插值位姿与瞬时同步误差
  const recordedReplayPose = useMemo(() => {
    if (!dualReplayEnabled || !serial.activeRecording) return null;
    return sampleRecordingAtTime(serial.activeRecording, playback.currentTimeS, dualReplayOffsetS);
  }, [dualReplayEnabled, serial.activeRecording, playback.currentTimeS, dualReplayOffsetS]);

  const dualSyncDelta = useMemo(() => {
    if (!dualReplayEnabled || !recordedReplayPose || !playback.pose) return null;
    return computeDualCarSyncDelta(playback.pose, recordedReplayPose);
  }, [dualReplayEnabled, recordedReplayPose, playback.pose]);

  // 黑匣子工位补偿勾选「写入并固化 Flash」后，待路线段按新偏移重算完毕再下发 Flash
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

  // 路线组列表变更时自动保持多路线合集勾选项同步（新建组默认勾上、已删组自动剔除）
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

  // 进入监控模式时自动收起编辑态视觉大浮窗，避免同时向树莓派拉两路 MJPEG 流
  useEffect(() => {
    if (monitorMode && showVideo) {
      setShowVideo(false);
    }
  }, [monitorMode, showVideo]);

  // 同步省电模式 CSS 类（树莓派低配可去模糊保持满帧）
  useEffect(() => {
    document.documentElement.classList.toggle('perf-lite', perfLite);
    localStorage.setItem(PERF_LITE_KEY, perfLite ? '1' : '0');
  }, [perfLite]);

  // Electron 桌面端初始化：读取内嵌服务元数据、自动探测固件目录并订阅实时构建/烧录日志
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

  // 捕获浏览器 PWA 安装事件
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
  const isHeaderSynced = Boolean(
    activeSyncRec?.headerFingerprint && activeSyncRec.headerFingerprint === activeGroupFingerprint
  );
  const isActiveRouteDirty = !isFlashSynced && !isHeaderSynced;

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

  // 画布半透明 Ghost 参照组计算（若当前切换到 Ghost 组本身或已删除则自动隐藏）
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
    });
    downloadTextFile('chassis_preset_route.h', content);
    markGroupSynced(
      [{ id: planner.activeGroupId, fingerprint: activeGroupFingerprint }],
      'header'
    );
    pushToast(`已导出「${planner.activeGroup.name}」chassis_preset_route.h`, 'success');
  }, [headerExportMode, bundleGroupIds, planner, activeGroupFingerprint, markGroupSynced, pushToast]);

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
    [
      firmwareDirInfo,
      guardCollisionRisk,
      headerExportMode,
      planner,
      bundleGroupIds,
      activeGroupFingerprint,
      markGroupSynced,
      pushToast,
    ]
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
      guardCollisionRisk(
        `下发段 ${seg.index + 1}`,
        () => serial.sendSingleSegment(seg),
        [seg.index]
      );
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
    if (ok) {
      pushToast('已撤销上一步路线编辑', 'info');
    }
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

  const handleWorkbenchRoleChange = useCallback(
    (nextRole: WorkbenchRole) => {
      setWorkbenchRole(nextRole);
      try {
        localStorage.setItem(WORKBENCH_ROLE_KEY, nextRole);
      } catch {
        // ignore
      }
      if (nextRole === 'pi') {
        setMonitorMode(true);
        setPerfLite(true);
        if (!serial.isConnected) {
          serial.setTransportMode('ws-bridge');
          serial.setSerialConfig((p) => ({ ...p, baudRate: 115200 }));
        }
        pushToast('已切换为「Raspberry Pi 端侧」精简竞赛 HUD（低功耗渲染 · 默认 WS 串口桥）', 'info');
      } else {
        setMonitorMode(false);
        setPerfLite(false);
        if (!serial.isConnected && serial.isSupported) {
          serial.setTransportMode('webserial');
          serial.setSerialConfig((p) => ({ ...p, baudRate: 921600 }));
        }
        pushToast('已切换为「PC 调试端」（支持 DAPLink 无线串口 921600 直连固化 Flash 与黑匣子复盘）', 'info');
      }
    },
    [serial, pushToast]
  );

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

  // 全局专业快捷键（输入框聚焦时自动屏蔽，Ctrl+K 始终可用）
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

  // Ctrl+K 命令面板全量动作清单
  const commands = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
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
        action: () => setMonitorMode((v) => !v),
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
        subtitle: '支持自编站点序列、ECO/STD/MAX 档位、动作开关与实时 SAT 试算',
        keywords: 'new group create custom route 新建 路线组 向导',
        action: () => setShowCreateGroupModal(true),
      },
      {
        id: 'preflight-check',
        category: 'SAFE',
        title: '赛前 3 秒一键体检（Pre-Flight Check）',
        subtitle: 'SAT 碰撞、连通性、同步脏状态、电池电压与 HWT101 巡检',
        keywords: 'preflight check safety 体检 检查 赛前',
        action: () => setPreflightModalTab('preflight'),
      },
      {
        id: 'compare-groups',
        category: 'ROUTE',
        title: '多路线组横向对比 & Ghost 画布叠画',
        subtitle: '一屏对比全部路线组耗时/净空，并叠加半透明参照轨迹',
        keywords: 'compare ghost diff matrix 对比 叠画',
        action: () => setPreflightModalTab('compare'),
      },
      {
        id: 'export-h',
        category: 'FW',
        title: headerExportMode === 'bundle' ? '导出多路线合集 chassis_preset_route.h' : '导出当前路线 chassis_preset_route.h',
        subtitle: '字节级兼容 STM32H7 Chassis_Motion',
        keywords: 'export header c firmware',
        action: handleExportHeader,
      },
      {
        id: 'export-all-json',
        category: 'FILE',
        title: `打包导出全部 ${planner.groups.length} 个路线组 (route_groups.json)`,
        keywords: 'save json export groups 路线组',
        action: handleExportAllGroupsJson,
      },
      {
        id: 'export-json',
        category: 'FILE',
        title: '保存当前路线组 route_config.json',
        keywords: 'save json export',
        action: handleExportJson,
      },
      {
        id: 'replan',
        category: 'PLAN',
        title: `按当前引擎重算当前组全部 ${planner.segments.length} 段路径`,
        shortcut: 'R',
        keywords: 'replan floyd astar',
        action: handleReplanAll,
      },
      {
        id: 'engine',
        category: 'PLAN',
        title: planner.plannerEngine === 'topology' ? '切换至 48×48 栅格 A* 引擎' : '切换至 9 节点拓扑 Floyd 引擎',
        keywords: 'engine floyd astar topology',
        action: () =>
          planner.setPlannerEngine(planner.plannerEngine === 'topology' ? 'astar' : 'topology'),
      },
      {
        id: 'p1',
        category: 'START',
        title: '切换发车点：启停区 1（右下 180°）',
        keywords: 'parking1 p1',
        action: () => {
          planner.setStartParking('parking1');
          playback.reset();
        },
      },
      {
        id: 'p2',
        category: 'START',
        title: '切换发车点：启停区 2（左下 180°）',
        keywords: 'parking2 p2',
        action: () => {
          planner.setStartParking('parking2');
          playback.reset();
        },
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
        id: 'layer-safe',
        category: 'LAYER',
        title: `${layers.showSafeRotZone ? '隐藏' : '显示'} ≥218mm 安全旋转区底色层`,
        keywords: 'safe rotation zone layer',
        action: () => setLayers((prev) => ({ ...prev, showSafeRotZone: !prev.showSafeRotZone })),
      },
      {
        id: 'vision-panel',
        category: 'VIS',
        title: showVideo ? '关闭视觉处理画面与远程调参浮窗' : '打开视觉处理画面与远程 LAB/圆环调参浮窗',
        subtitle: `连接树莓派 ${visionUrl} · 原图/标注/掩膜 + 吸管取色`,
        keywords: 'vision video camera lab ring mjpeg 视觉 摄像头',
        action: () => {
          setMonitorMode(false);
          setShowVideo((v) => !v);
        },
      },
      {
        id: 'telemetry-record',
        category: 'REC',
        title: serial.isRecording ? '停止实车遥测录包并生成 CTE 误差分析' : '开始手动录制实车 10Hz 遥测轨迹',
        keywords: 'record telemetry cte replay 录包 复盘',
        action: () => {
          if (serial.isRecording) serial.stopRecording();
          else serial.startRecording(false);
        },
      },
      {
        id: 'telemetry-import',
        category: 'REC',
        title: '导入实车 .telemetry.json 录包离线误差复盘',
        keywords: 'import telemetry json replay 录包 导入 复盘',
        action: () => {
          setMonitorMode(false);
          setRightTab('serial');
          telemetryInputRef.current?.click();
        },
      },
      {
        id: 'tab-serial',
        category: 'COMM',
        title: '打开实车联调（本机 USB / 远程 WS 串口桥）',
        keywords: 'serial usb ws bridge telemetry',
        action: () => {
          setMonitorMode(false);
          setRightTab('serial');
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
        id: 'zoom-in',
        category: 'UI',
        title: `放大界面与字体（当前 ${uiScale.scalePercent}%）`,
        shortcut: 'Ctrl +',
        keywords: 'zoom scale font 放大 字体 缩放',
        action: () => uiScale.zoomIn(0.1),
      },
      {
        id: 'zoom-out',
        category: 'UI',
        title: `缩小界面与字体（当前 ${uiScale.scalePercent}%）`,
        shortcut: 'Ctrl -',
        keywords: 'zoom scale font 缩小 字体 缩放',
        action: () => uiScale.zoomOut(0.1),
      },
      {
        id: 'zoom-reset',
        category: 'UI',
        title: '重置界面缩放为 100%',
        shortcut: 'Ctrl 0',
        keywords: 'zoom reset 100 重置 缩放',
        action: uiScale.resetZoom,
      },
      {
        id: 'theme',
        category: 'UI',
        title: '切换深色 / 浅色 / 跟随系统主题',
        keywords: 'theme dark light endfield',
        action: cycleTheme,
      },
      {
        id: 'perf',
        category: 'UI',
        title: `${perfLite ? '关闭' : '开启'}树莓派省电渲染模式`,
        subtitle: '关闭毛玻璃模糊与流动粒子动画以保证满帧',
        keywords: 'raspberry pi perf lite',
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
      ...planner.segments.map((seg, idx) => ({
        id: `seg-${idx}`,
        category: `S${idx + 1}`,
        title: `定位至段 ${idx + 1}: ${seg.name}`,
        subtitle: `Vmax ${seg.maxVelMps.toFixed(2)} m/s · 目标朝向 ${seg.goalYawDeg}°`,
        keywords: `segment ${idx + 1} ${seg.name}`,
        action: () => {
          setRightTab('segments');
          handleSelectSegment(idx);
        },
      })),
    ];
    return list;
  }, [
    playback,
    monitorMode,
    headerExportMode,
    handleUndo,
    handleExportHeader,
    handleExportAllGroupsJson,
    handleExportJson,
    handleReplanAll,
    planner,
    layers.showSafeRotZone,
    showLogs,
    cycleTheme,
    perfLite,
    serial,
    showVideo,
    visionUrl,
    handleSelectSegment,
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

      {monitorMode ? (
        <MonitorTopBar
          workbenchRole={workbenchRole}
          onWorkbenchRoleChange={handleWorkbenchRoleChange}
          telemetry={serial.telemetry}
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
            setRightTab('serial');
          }}
          onExitMonitor={() => {
            setMonitorMode(false);
            if (workbenchRole === 'pi') setWorkbenchRole('pc');
          }}
          onEmergencyStop={serial.emergencyStop}
          theme={theme}
          onCycleTheme={cycleTheme}
          uiScalePercent={uiScale.scalePercent}
          onZoomIn={() => uiScale.zoomIn(0.05)}
          onZoomOut={() => uiScale.zoomOut(0.05)}
          onResetZoom={uiScale.resetZoom}
          onSendStart={() =>
            serial.client
              .sendStart(planner.startParking === 'parking1' ? 1 : 2, planner.activeGroupIndex)
              .catch((e) => pushToast(`发送 START 失败: ${e}`, 'error'))
          }
          onRequestBlackbox={serial.requestBlackbox}
          blackboxLoading={serial.blackboxLoading}
          qrPortOpen={qrScanner.status.open}
          qrPortName={qrScanner.status.port}
          qrH7Delivery={qrScanner.status.h7Delivery}
        />
      ) : (
        <TopBar
          workbenchRole={workbenchRole}
          onWorkbenchRoleChange={handleWorkbenchRoleChange}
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
          telemetry={serial.telemetry}
          isSerialConnected={serial.isConnected}
          transportMode={serial.transportMode}
          theme={theme}
          onCycleTheme={cycleTheme}
          showLogs={showLogs}
          showVideo={showVideo}
          logCount={serial.logs.length}
          onToggleLogs={() => setShowLogs((v) => !v)}
          onOpenCommandPalette={() => setShowCommandPalette(true)}
          onEnterMonitorMode={() => setMonitorMode(true)}
          onOpenTaskScore={() => setShowTaskScore(true)}
          onOpenVideo={() => setShowVideo((v) => !v)}
          onOpenProtocol={() => setShowProtocol(true)}
          onOpenPreflight={() => setPreflightModalTab('preflight')}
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

      {monitorMode && workbenchRole === 'pi' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--bg-app)' }}>
          {/* 上层：全宽裁判巨字任务码带（7 寸屏实测每字长宽 ≥ 16×16mm，赛中零触控全程可见） */}
          <PiTaskCodeBanner
            taskCode={taskCode}
            taskInfo={taskInfo}
            liveQrText={visionPoll.online ? visionPoll.health?.target?.qr_text : undefined}
          />

          {/* 下层：左右双栏同屏（左：2.4m 实时场地地图；右：并联 SCARA 实时视觉流 + 实时处理结果，去掉冗余遥测第三栏） */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            <div className="w-[42%] max-w-[540px] min-w-[260px] shrink-0 flex flex-col overflow-hidden">
              <FieldCanvas
                theme={effectiveTheme}
                monitorMode={true}
                compactMonitor={true}
                perfLite={perfLite}
                onTogglePerfLite={() => setPerfLite((v) => !v)}
                toolMode={toolMode}
                onToolModeChange={setToolMode}
                plannerEngine={planner.plannerEngine}
                onPlannerEngineChange={() => {}}
                currentGlobalVmax={currentGlobalVmax}
                onApplySpeedPreset={() => {}}
                startParking={planner.startParking}
                effectiveStartPose={planner.effectiveStartPose}
                qrBoardYGrid={planner.qrBoardYGrid}
                stations={planner.stations}
                obstacles={planner.obstacles}
                occupancyGrid={planner.occupancyGrid}
                blockedEdgeSet={planner.blockedEdgeSet}
                segments={planner.segments}
                selectedSegmentIndex={planner.selectedSegmentIndex}
                trajectories={planner.trajectories}
                ghostTrajectories={null}
                ghostGroupName={null}
                collisionReports={planner.collisionReports}
                layers={layers}
                onToggleLayer={(key, val) => setLayers((prev) => ({ ...prev, [key]: val }))}
                playbackPose={null}
                telemetry={serial.telemetry}
                telemetryTrail={serial.telemetryTrail}
                telemetryAnalysis={telemetryAnalysis}
                isSerialConnected={serial.isConnected}
                onMoveWaypoint={planner.moveWaypoint}
                onInsertWaypoint={planner.insertWaypoint}
                onDeleteWaypoint={planner.deleteWaypoint}
                onToggleTopoEdge={handleToggleTopoEdge}
                onAddObstacle={() => {}}
                onEraseObstacle={() => {}}
                onRandomObstacles={() => {}}
                onClearObstacles={() => {}}
                onReplanAll={handleReplanAll}
              />
              <PiMapFooterStrip
                telemetry={serial.telemetry}
                isSerialConnected={serial.isConnected}
                minClearanceMm={planner.summary.minClearanceMm}
                unsafeSegmentCount={planner.summary.unsafeSegmentCount}
                totalTravelTimeS={planner.summary.totalTravelTimeS}
              />
            </div>

            <PiVisionLivePane
              visionUrl={visionUrl}
              health={visionPoll.health}
              online={visionPoll.online}
            />
          </div>
        </div>
      ) : (
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {monitorMode && (
          <VisionMonitorDock
            visible={showMonitorVisionPip}
            visionUrl={visionUrl}
            visionHealth={visionPoll.health}
            visionOnline={visionPoll.online}
            onClose={() => setShowMonitorVisionPip(false)}
          />
        )}

        <main className="flex-1 min-w-0 flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--bg-app)' }}>
          <FieldCanvas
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
            telemetry={serial.telemetry}
            telemetryTrail={serial.telemetryTrail}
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
          />

          {!monitorMode && (
            <PlaybackBar
              isPlaying={playback.isPlaying}
              scope={playback.scope}
              speed={playback.speed}
              currentTimeS={playback.currentTimeS}
              totalDurationS={playback.totalDurationS}
              pose={playback.pose}
              attitudeSlot={
                <AttitudeCompactChip
                  playbackPose={playback.pose}
                  telemetry={serial.telemetry}
                  isSerialConnected={serial.isConnected}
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
          )}
        </main>

        {monitorMode ? (
          <MonitorSidePanel
            telemetry={serial.telemetry}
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
            onSendStart={() =>
              serial.client
                .sendStart(planner.startParking === 'parking1' ? 1 : 2, planner.activeGroupIndex)
                .catch((e) => pushToast(`发送 START 失败: ${e}`, 'error'))
            }
            onOpenSerialConnect={() => {
              setMonitorMode(false);
              setRightTab('serial');
            }}
            visionHealth={visionPoll.health}
            visionOnline={visionPoll.online}
          />
        ) : (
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
                    onReplanSegment={() => planner.replanSegment(planner.selectedSegmentIndex)}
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
                isSupported={serial.isSupported}
                isConnected={serial.isConnected}
                transportMode={serial.transportMode}
                onTransportModeChange={serial.setTransportMode}
                bridgeUrl={serial.bridgeUrl}
                onBridgeUrlChange={serial.setBridgeUrl}
                bridgePorts={serial.bridgePorts}
                selectedBridgePort={serial.selectedBridgePort}
                onSelectBridgePort={serial.setSelectedBridgePort}
                bridgeMeta={serial.bridgeMeta}
                bridgeLoading={serial.bridgeLoading}
                onRefreshBridgePorts={() => serial.refreshBridgePorts(false)}
                serialConfig={serial.serialConfig}
                onConfigChange={serial.setSerialConfig}
                telemetry={serial.telemetry}
                lastAck={serial.lastAck}
                raceRunner={serial.raceRunner}
                segments={planner.segments}
                selectedSegmentIndex={planner.selectedSegmentIndex}
                startParking={planner.startParking}
                activeGroupIndex={planner.activeGroupIndex}
                activeGroupName={planner.activeGroup.name}
                onConnect={serial.connect}
                onDisconnect={serial.disconnect}
                onEmergencyStop={serial.emergencyStop}
                onSendStart={() =>
                  serial.client
                    .sendStart(planner.startParking === 'parking1' ? 1 : 2, planner.activeGroupIndex)
                    .catch((e) => pushToast(`发送 START 失败: ${e}`, 'error'))
                }
                onSendReqStatus={() =>
                  serial.client.sendReqStatus().catch((e) => pushToast(`查位姿失败: ${e}`, 'error'))
                }
                onSendReset={() =>
                  serial.client.sendReset().catch((e) => pushToast(`复位失败: ${e}`, 'error'))
                }
                onSendSingleSegment={handleSendSingleSegment}
                onStartSequentialRace={handleStartFullRace}
                onStopSequentialRace={() => serial.stopSequentialRace()}
                onAdvanceNextSegment={serial.advanceNextSegment}
                onSendTarget={serial.sendTargetPose}
                onSendArmOffset={serial.sendArmOffset}
                onSendRaw={serial.sendRawLine}
                mcuAutoConnectOnBoot={serial.mcuAutoConnectOnBoot}
                onMcuAutoConnectOnBootChange={serial.setMcuAutoConnectOnBoot}
                onStopMcuReconnect={serial.stopMcuReconnect}
                flashSyncing={serial.flashSyncing}
                isFlashDirty={!isFlashSynced}
                onSaveRouteToFlash={async () => {
                  const sp = planner.effectiveStartPose;
                  const ok = await serial.saveRouteToFlash({
                    name: planner.activeGroup.name,
                    parking: planner.startParking === 'parking1' ? 1 : 2,
                    startX: sp.x,
                    startY: sp.y,
                    startYawRad: sp.yawRad,
                    segments: planner.segments,
                  });
                  if (ok) {
                    markGroupSynced(
                      [{ id: planner.activeGroupId, fingerprint: activeGroupFingerprint }],
                      'flash'
                    );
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
                blackbox={serial.blackbox}
                blackboxLoading={serial.blackboxLoading}
                onRequestBlackbox={serial.requestBlackbox}
                onCopyBlackboxMarkdown={handleCopyText}
                onOpenBlackboxCalibration={() => setShowBlackboxCalibModal(true)}
                qrStatus={qrScanner.status}
                qrBusy={qrScanner.busy}
                qrSelectedPort={qrScanner.selectedPort}
                onQrSelectPort={qrScanner.setSelectedPort}
                qrBaudRate={qrScanner.baudRate}
                onQrBaudChange={qrScanner.setBaudRate}
                qrAutoConnectOnBoot={qrScanner.autoConnectOnBoot}
                onQrAutoConnectOnBootChange={qrScanner.setAutoConnectOnBoot}
                onQrStopReconnect={qrScanner.stopReconnect}
                onQrForwardModeChange={(mode) => qrScanner.setForwardMode(mode)}
                onQrResendToH7={qrScanner.resendToH7}
                onQrOpenPort={() => qrScanner.openQrPort()}
                onQrClosePort={() => qrScanner.closeQrPort()}
                onClearTrail={serial.clearTrail}
                autoRecord={serial.autoRecord}
                onAutoRecordChange={serial.setAutoRecord}
                isRecording={serial.isRecording}
                recordingFrameCount={serial.recordingFrameCount}
                telemetryAnalysis={telemetryAnalysis}
                onStartRecording={() => serial.startRecording(false)}
                onStopRecording={() => serial.stopRecording()}
                onClearRecording={serial.clearRecording}
                onExportRecording={serial.exportRecordingJson}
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
                  pushToast('已恢复 2027 国赛默认工位基准（原料 X=2.050 Y=1.200 / 粗加工 Y=1.185 / 暂存 X=1.235）', 'info');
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
        )}
      </div>
      )}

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
        onResetStats={() =>
          setStats({
            grabCount: 0,
            placeCount: 0,
            ringScore: 0,
            total: 0,
            timeStart: 0,
            timeEnd: 0,
            grabRecords: [],
            placeRecords: [],
          })
        }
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

      <PreflightCompareModal
        isOpen={preflightModalTab !== null}
        initialTab={preflightModalTab ?? 'compare'}
        groups={planner.groups}
        activeGroupId={planner.activeGroupId}
        ghostGroupId={ghostGroupId}
        syncRecords={syncRecords}
        isSerialConnected={serial.isConnected}
        telemetry={serial.telemetry}
        blackbox={serial.blackbox}
        onClose={() => setPreflightModalTab(null)}
        onSelectGroup={(id) => {
          planner.selectGroup(id);
          playback.reset();
        }}
        onSetGhostGroupId={setGhostGroupId}
        onJumpToSegment={(segIdx) => {
          setRightTab('segments');
          handleSelectSegment(segIdx);
        }}
        onGoToSerial={() => setRightTab('serial')}
        onExportHeader={handleExportHeader}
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

      <VideoPanel
        isVisible={!monitorMode && showVideo}
        visionUrl={visionUrl}
        onVisionUrlChange={setVisionUrl}
        onClose={() => setShowVideo(false)}
        onToast={pushToast}
      />

      {/* 磨砂胶囊 Toast 通知 */}
      {toasts.length > 0 && (
        <div className="fixed top-14 right-4 z-50 space-y-1.5 pointer-events-none">
          {toasts.map((t) => {
            const color =
              t.level === 'error'
                ? 'var(--danger)'
                : t.level === 'warning'
                  ? 'var(--warning)'
                  : t.level === 'success'
                    ? 'var(--success)'
                    : 'var(--accent)';
            return (
              <div
                key={t.id}
                className="hud-pill px-3.5 py-2 text-xs font-medium flex items-center gap-2"
                style={{
                  borderColor: color,
                  color: 'var(--text-primary)',
                }}
              >
                <span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                <span>{t.message}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default App;
