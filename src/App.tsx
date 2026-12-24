import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { CanvasLayerVisibility, CanvasToolMode, HeaderExportMode, RouteSegmentConfig, TopoEdgeId } from './types';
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
  generateTelemetryMarkdownReport,
} from './core/telemetryAnalysis';
import { getDefaultVisionBaseUrl } from './core/visionClient';
import { parseTaskCode } from './utils/taskCode';
import { useTheme } from './hooks/useTheme';
import { useRoutePlanner } from './hooks/useRoutePlanner';
import { usePlayback } from './hooks/usePlayback';
import { useTaskCodeState } from './hooks/useTaskCodeState';
import { useRaceStats } from './hooks/useRaceStats';
import { useSerialSession } from './hooks/useSerialSession';
import TopBar from './components/layout/TopBar';
import BottomLogDrawer from './components/layout/BottomLogDrawer';
import FieldCanvas from './components/canvas/FieldCanvas';
import { MonitorSidePanel, MonitorTopBar, VisionMonitorDock } from './components/canvas/HudOverlays';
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
import CommandPalette, { CommandItem } from './components/modals/CommandPalette';
import VideoPanel from './components/VideoPanel';
import './index.css';

interface ToastItem {
  id: number;
  message: string;
  level: 'info' | 'success' | 'warning' | 'error';
}

const PERF_LITE_KEY = 'gc2027_perf_lite_v1';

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
  const [monitorMode, setMonitorMode] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [showTaskScore, setShowTaskScore] = useState(false);
  const [showProtocol, setShowProtocol] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [showMonitorVisionPip, setShowMonitorVisionPip] = useState(false);
  const [visionUrl, setVisionUrl] = useState<string>(() => getDefaultVisionBaseUrl());
  const [perfLite, setPerfLite] = useState<boolean>(() => localStorage.getItem(PERF_LITE_KEY) === '1');
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);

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

  const doDownloadHeader = useCallback(() => {
    if (headerExportMode === 'bundle') {
      const picked = planner.groups.filter((g) => bundleGroupIds.includes(g.id));
      const exportGroups = picked.length > 0 ? picked : planner.groups;
      const content = generatePresetRouteHeaderBundle({
        groups: exportGroups,
        defaultGroupId: planner.activeGroupId,
      });
      downloadTextFile('chassis_preset_route.h', content);
      pushToast(`已导出多路线合集 chassis_preset_route.h (${exportGroups.length} 组)`, 'success');
      return;
    }
    const content = generatePresetRouteHeader({
      routeName: planner.activeGroup.name,
      startParking: planner.startParking,
      qrBoardYGrid: planner.qrBoardYGrid,
      stationOffsets: planner.stationOffsets,
      blockedEdges: planner.blockedEdges,
      narrowCorridorPenalty: planner.narrowCorridorPenalty,
      segments: planner.segments,
    });
    downloadTextFile('chassis_preset_route.h', content);
    pushToast(`已导出「${planner.activeGroup.name}」chassis_preset_route.h`, 'success');
  }, [headerExportMode, bundleGroupIds, planner, pushToast]);

  const handleExportHeader = useCallback(() => {
    guardCollisionRisk(
      headerExportMode === 'bundle' ? '导出多路线合集 chassis_preset_route.h' : '导出 chassis_preset_route.h',
      doDownloadHeader
    );
  }, [guardCollisionRisk, headerExportMode, doDownloadHeader]);

  const handleExportJson = useCallback(() => {
    const jsonObj = buildProjectJson({
      plannerEngine: planner.plannerEngine,
      narrowCorridorPenalty: planner.narrowCorridorPenalty,
      startParking: planner.startParking,
      qrBoardYGrid: planner.qrBoardYGrid,
      stationOffsets: planner.stationOffsets,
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
      '将全部路线组同步至最新实车精校基准？\n\n' +
        '• 原料 (2.180, 1.175) / 粗加工 (0.350, 1.185) / 暂存 (1.235, 2.050)\n' +
        '• 启停区 2 对齐 (0.180, 0.150, 180°)\n' +
        '• 保留各路线组自定义障碍、封锁边与手动锁定中间拐点（可通过 Ctrl+Z 撤销）'
    );
    if (!ok) return;
    planner.syncAllGroupsToLatestBaseline();
    playback.reset();
    pushToast('已将全部路线组同步至最新实车基准（保留自定义绕障与锁定拐点）', 'success');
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
    <div className="h-screen w-screen flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--bg-app)' }}>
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
          onExitMonitor={() => setMonitorMode(false)}
          onEmergencyStop={serial.emergencyStop}
        />
      ) : (
        <TopBar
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
          onExportHeader={handleExportHeader}
          onExportJson={handleExportJson}
          onImportJsonClick={() => fileInputRef.current?.click()}
          onEmergencyStop={serial.emergencyStop}
          canInstallPwa={Boolean(deferredInstallPrompt)}
          onInstallPwa={handleInstallPwa}
        />
      )}

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {monitorMode && (
          <VisionMonitorDock
            visible={showMonitorVisionPip}
            visionUrl={visionUrl}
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
            qrBoardYGrid={planner.qrBoardYGrid}
            stations={planner.stations}
            obstacles={planner.obstacles}
            occupancyGrid={planner.occupancyGrid}
            blockedEdgeSet={planner.blockedEdgeSet}
            segments={planner.segments}
            selectedSegmentIndex={planner.selectedSegmentIndex}
            trajectories={planner.trajectories}
            collisionReports={planner.collisionReports}
            layers={layers}
            onToggleLayer={(key, val) => setLayers((prev) => ({ ...prev, [key]: val }))}
            playbackPose={playback.pose}
            telemetry={serial.telemetry}
            telemetryTrail={serial.telemetryTrail}
            telemetryAnalysis={telemetryAnalysis}
            isSerialConnected={serial.isConnected}
            onMoveWaypoint={planner.moveWaypoint}
            onInsertWaypoint={planner.insertWaypoint}
            onDeleteWaypoint={planner.deleteWaypoint}
            onToggleTopoEdge={handleToggleTopoEdge}
            onAddObstacle={planner.addObstacle}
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
                onSelectGroup={(id) => {
                  planner.selectGroup(id);
                  playback.reset();
                }}
                onCreateGroup={(tpl) => {
                  const created = planner.createGroup(tpl);
                  playback.reset();
                  pushToast(`已新建路线组「${created.name}」`, 'success');
                }}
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
                onSendRaw={serial.sendRawLine}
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
                stations={planner.stations}
                stationOffsets={planner.stationOffsets}
                onStationOffsetChange={planner.setStationOffset}
                onApplyTrainingFieldPreset={() => {
                  planner.applyTrainingFieldPreset();
                  pushToast('已恢复当前训练场默认（原料 Y=1.175 / 粗加工 Y=1.185 / 暂存 X=1.235）', 'info');
                }}
                onApplyNationalStandardPreset={() => {
                  planner.applyNationalStandardPreset();
                  pushToast('已重置为国赛理论标准（全部工位归 1.200）', 'info');
                }}
                onSyncLatestBaseline={handleSyncLatestBaseline}
                blockedEdges={planner.blockedEdges}
                onToggleTopoEdge={handleToggleTopoEdge}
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
              />
            }
          />
        )}
      </div>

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
