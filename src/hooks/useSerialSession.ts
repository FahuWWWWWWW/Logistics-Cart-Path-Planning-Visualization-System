import { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import {
  AckPayload,
  BlackboxReport,
  BridgeMeta,
  BridgePortInfo,
  isElectronDesktop,
  LidarCalibData,
  LidarCtrlAction,
  LidarStatusData,
  LogEntry,
  ManualVelFrame,
  MockFaultConfig,
  ParkingId,
  ProtocolFrame,
  RcControlMode,
  RouteSegmentConfig,
  RouteStoreUpdateNotice,
  ScaraCtrlParams,
  SerialConfig,
  SerialTransportMode,
  WorkbenchRole,
} from '../types';
import { MOCK_H7_PORT_PATH } from '../../server/mockH7Device.mjs';
import { H7SerialClient } from '../core/serialProtocol';
import {
  isRcOverrideMode,
  isScaraSafeCtrlAction,
  parseAckData,
  parseBlackboxData,
  parseFsmStateData,
  parseHardwareDiagData,
  parseLidarCalibData,
  parseLidarScanData,
  parseLidarStatusData,
  parseRcStateData,
  parseScaraStateData,
  parseTelemetryData,
} from '../core/protocolSchema';
import type { CyqmLidarScanPayload } from '../core/cyqmLidar';
import { telemetryStore, useRcAuthority } from '../core/telemetryStore';
import { hasValidScaraJointFields } from '../core/scaraTelemetryFilter';
import { dist2d } from '../core/coords';
import { downloadTextFile } from '../core/exporter';
import { encodeSegmentTaskWord } from '../core/missionPlaybook';
import { ScaraActionsManifest } from '../core/scaraManifest';
import {
  MAX_RECORDING_FRAMES,
  parseTelemetryRecordingJson,
  TelemetryArrivedEvent,
  TelemetryRecordFrame,
  TelemetryRecordingFile,
} from '../core/telemetryAnalysis';
import { calcRingScore, compareWithTask, GrabRecord, ParsedTaskCode, PlaceRecord } from '../utils/taskCode';
import { RaceStats } from './useRaceStats';

export interface RaceRunnerState {
  status: 'idle' | 'waiting_ack' | 'tracking' | 'dwelling' | 'done' | 'error';
  currentIndex: number;
  totalCount: number;
  message: string;
}

interface UseSerialSessionOptions {
  startParking: ParkingId;
  workbenchRole?: WorkbenchRole;
  taskInfo: ParsedTaskCode | null;
  onTaskCodeReceived: (raw: string) => void;
  setStats: React.Dispatch<React.SetStateAction<RaceStats>>;
  onToast?: (msg: string, level?: 'info' | 'success' | 'warning' | 'error') => void;
}

const DEFAULT_MOCK_FAULTS: MockFaultConfig = {
  dropAck: false,
  latencyMs: 0,
  lowBattery: false,
  corruptNextFrame: false,
};

export function useSerialSession(options: UseSerialSessionOptions) {
  const {
    startParking,
    workbenchRole = 'pc',
    taskInfo,
    onTaskCodeReceived,
    setStats,
    onToast,
  } = options;

  const clientRole: 'pi' | 'pc' = workbenchRole === 'pi' ? 'pi' : 'pc';
  const clientLabel = clientRole === 'pi' ? 'Pi 7寸屏' : 'PC 工程台';
  const clientRoleRef = useRef<'pi' | 'pc'>(clientRole);
  clientRoleRef.current = clientRole;
  const clientLabelRef = useRef<string>(clientLabel);
  clientLabelRef.current = clientLabel;

  const startParkingRef = useRef<ParkingId>(startParking);
  startParkingRef.current = startParking;

  const clientRef = useRef<H7SerialClient>(new H7SerialClient());
  const client = clientRef.current;

  const [serialConfig, setSerialConfig] = useState<SerialConfig>({
    baudRate: 115200,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
  });
  const [transportMode, setTransportModeState] = useState<SerialTransportMode>(() =>
    workbenchRole === 'pi' || isElectronDesktop() || H7SerialClient.shouldPreferBridge()
      ? 'ws-bridge'
      : 'webserial'
  );
  const setTransportMode = useCallback((mode: SerialTransportMode) => {
    if (isElectronDesktop() && mode === 'webserial') {
      setTransportModeState('ws-bridge');
      return;
    }
    setTransportModeState(mode);
  }, []);
  const [bridgeUrl, setBridgeUrl] = useState<string>(() => H7SerialClient.getDefaultBridgeUrl());

  // Electron 桌面端启动后自动绑定主进程内嵌串口桥真实端口
  useEffect(() => {
    if (!isElectronDesktop() || !window.gcDesktop) return;
    window.gcDesktop
      .getMeta()
      .then((meta) => {
        if (meta?.port) {
          setBridgeUrl(`ws://localhost:${meta.port}/ws/serial`);
        }
      })
      .catch(() => {});
  }, []);
  const [bridgePorts, setBridgePorts] = useState<BridgePortInfo[]>([]);
  const [selectedBridgePort, setSelectedBridgePort] = useState<string>('');
  const [bridgeMeta, setBridgeMeta] = useState<BridgeMeta>({
    driver: 'unknown',
    remoteOpen: false,
    remotePort: null,
    clients: 0,
    reconnecting: false,
    targetPort: null,
    clientId: null,
    isController: true,
    controllerId: null,
    controllerRole: null,
    controllerLabel: null,
  });
  const [sharedRouteMeta, setSharedRouteMeta] = useState<RouteStoreUpdateNotice | null>(null);
  const routeStoreListenersRef = useRef<Set<(notice: RouteStoreUpdateNotice) => void>>(new Set());

  const subscribeRouteStoreUpdates = useCallback((cb: (notice: RouteStoreUpdateNotice) => void) => {
    routeStoreListenersRef.current.add(cb);
    return () => {
      routeStoreListenersRef.current.delete(cb);
    };
  }, []);
  const [bridgeLoading, setBridgeLoading] = useState(false);
  const [mcuAutoConnectOnBoot, setMcuAutoConnectOnBootState] = useState(false);
  const autoAttachedUrlRef = useRef<string | null>(null);

  const [isConnected, setIsConnected] = useState(false);
  const [mockFaults, setMockFaults] = useState<MockFaultConfig>(DEFAULT_MOCK_FAULTS);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [lastAck, setLastAck] = useState<AckPayload | null>(null);
  const [flashSyncing, setFlashSyncing] = useState(false);
  const [blackbox, setBlackbox] = useState<BlackboxReport | null>(null);
  const [blackboxLoading, setBlackboxLoading] = useState(false);
  const [raceRunner, setRaceRunner] = useState<RaceRunnerState>({
    status: 'idle',
    currentIndex: -1,
    totalCount: 0,
    message: '未运行',
  });

  // 实车遥测录包状态（内部用 ref 缓冲 10Hz 帧，避免高频拷贝拖慢树莓派渲染）
  const [autoRecord, setAutoRecord] = useState<boolean>(true);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingFrameCount, setRecordingFrameCount] = useState<number>(0);
  const [activeRecording, setActiveRecording] = useState<TelemetryRecordingFile | null>(null);

  const autoRecordRef = useRef<boolean>(true);
  autoRecordRef.current = autoRecord;
  const lastManualBlockedToastRef = useRef<number>(0);
  const lastRcOverrideToastRef = useRef<number>(0);
  const lastRcModeRef = useRef<RcControlMode>('AUTO');
  const rcAuth = useRcAuthority();
  const isRcOverride = isConnected && isRcOverrideMode(rcAuth.mode);

  const lidarListenersRef = useRef<
    Set<{
      onStatus?: (status: LidarStatusData) => void;
      onScan?: (payload: CyqmLidarScanPayload) => void;
      onCalib?: (calib: LidarCalibData) => void;
    }>
  >(new Set());

  const subscribeLidarEvents = useCallback(
    (handlers: {
      onStatus?: (status: LidarStatusData) => void;
      onScan?: (payload: CyqmLidarScanPayload) => void;
      onCalib?: (calib: LidarCalibData) => void;
    }) => {
      lidarListenersRef.current.add(handlers);
      return () => {
        lidarListenersRef.current.delete(handlers);
      };
    },
    []
  );

  const recordBufRef = useRef<{
    active: boolean;
    startEpochMs: number;
    lastMatchPhase: number;
    frames: TelemetryRecordFrame[];
    arrivedEvents: TelemetryArrivedEvent[];
  }>({
    active: false,
    startEpochMs: 0,
    lastMatchPhase: 0,
    frames: [],
    arrivedEvents: [],
  });

  const startRecording = useCallback((silent = false) => {
    recordBufRef.current = {
      active: true,
      startEpochMs: Date.now(),
      lastMatchPhase: recordBufRef.current.lastMatchPhase,
      frames: [],
      arrivedEvents: [],
    };
    setIsRecording(true);
    setRecordingFrameCount(0);
    if (!silent) onToast?.('已开始录制实车 10Hz 遥测轨迹', 'info');
  }, [onToast]);

  const stopRecording = useCallback((reason?: string) => {
    const buf = recordBufRef.current;
    if (!buf.active) return;
    buf.active = false;
    setIsRecording(false);
    if (buf.frames.length > 0) {
      const rec: TelemetryRecordingFile = {
        version: '1.0',
        recordedAt: new Date().toISOString(),
        startParking: startParkingRef.current,
        frames: [...buf.frames],
        arrivedEvents: [...buf.arrivedEvents],
      };
      setActiveRecording(rec);
      setRecordingFrameCount(rec.frames.length);
      onToast?.(
        reason
          ? `${reason}，已封包 ${rec.frames.length} 帧遥测数据`
          : `录包完成，共捕获 ${rec.frames.length} 帧实车遥测`,
        'success'
      );
    } else if (!reason) {
      onToast?.('已停止录包（期间未收到 MCU 遥测帧）', 'warning');
    }
  }, [onToast]);

  const clearRecording = useCallback(() => {
    recordBufRef.current.active = false;
    recordBufRef.current.frames = [];
    recordBufRef.current.arrivedEvents = [];
    setIsRecording(false);
    setRecordingFrameCount(0);
    setActiveRecording(null);
  }, []);

  const exportRecordingJson = useCallback(() => {
    const rec: TelemetryRecordingFile | null =
      recordBufRef.current.active && recordBufRef.current.frames.length > 0
        ? {
            version: '1.0',
            recordedAt: new Date().toISOString(),
            startParking: startParkingRef.current,
            frames: [...recordBufRef.current.frames],
            arrivedEvents: [...recordBufRef.current.arrivedEvents],
          }
        : activeRecording;
    if (!rec || rec.frames.length === 0) {
      onToast?.('暂无可导出的实车遥测录包', 'warning');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadTextFile(
      `gc2027_run_${stamp}.telemetry.json`,
      JSON.stringify(rec, null, 2),
      'application/json;charset=utf-8'
    );
    onToast?.(`已导出遥测录包 (${rec.frames.length} 帧)`, 'success');
  }, [activeRecording, onToast]);

  const importRecordingJson = useCallback(
    (rawText: string, fileName?: string) => {
      try {
        const parsed = parseTelemetryRecordingJson(rawText);
        recordBufRef.current.active = false;
        setIsRecording(false);
        setActiveRecording(parsed);
        setRecordingFrameCount(parsed.frames.length);
        onToast?.(`已加载录包 ${fileName ?? ''} (${parsed.frames.length} 帧)`, 'success');
      } catch (err: any) {
        onToast?.(`导入遥测录包失败: ${err?.message ?? err}`, 'error');
      }
    },
    [onToast]
  );

  // 串行状态机内部可变上下文（避免定时器与回调闭包过期）
  const runnerRef = useRef<{
    active: boolean;
    segments: RouteSegmentConfig[];
    idx: number;
    expectedAckSeq: number | null;
    phase: 'idle' | 'waiting_ack' | 'tracking' | 'dwelling';
    dwellTimer: ReturnType<typeof setTimeout> | null;
    settledTicks: number;
    movedAway: boolean;
  }>({
    active: false,
    segments: [],
    idx: 0,
    expectedAckSeq: null,
    phase: 'idle',
    dwellTimer: null,
    settledTicks: 0,
    movedAway: false,
  });

  const taskInfoRef = useRef(taskInfo);
  taskInfoRef.current = taskInfo;

  const clearDwellTimer = () => {
    if (runnerRef.current.dwellTimer) {
      clearTimeout(runnerRef.current.dwellTimer);
      runnerRef.current.dwellTimer = null;
    }
  };

  const stopSequentialRace = useCallback((reason = '已停止整圈联调') => {
    clearDwellTimer();
    runnerRef.current.active = false;
    runnerRef.current.phase = 'idle';
    runnerRef.current.expectedAckSeq = null;
    setRaceRunner({
      status: 'idle',
      currentIndex: -1,
      totalCount: 0,
      message: reason,
    });
  }, []);

  const dispatchRunnerSegment = useCallback(async (idx: number) => {
    const ctx = runnerRef.current;
    if (!ctx.active) return;
    if (idx >= ctx.segments.length) {
      ctx.active = false;
      ctx.phase = 'idle';
      setRaceRunner({
        status: 'done',
        currentIndex: ctx.segments.length - 1,
        totalCount: ctx.segments.length,
        message: `全部 ${ctx.segments.length} 段下发执行完成`,
      });
      onToast?.('整圈在线联调全部完成', 'success');
      return;
    }

    const seg = ctx.segments[idx];
    ctx.idx = idx;
    ctx.phase = 'waiting_ack';
    ctx.settledTicks = 0;
    ctx.movedAway = false;
    setRaceRunner({
      status: 'waiting_ack',
      currentIndex: idx,
      totalCount: ctx.segments.length,
      message: `正在下发段 ${idx + 1}: ${seg.name}…`,
    });

    try {
      const seq = await client.sendMetricPath({
        waypoints: seg.waypoints,
        goalYawDeg: seg.goalYawDeg,
        cornerRadiusM: seg.cornerRadiusM,
        maxSpeedMps: seg.maxVelMps,
        stepIndex: idx,
        stepName: seg.name,
      });
      ctx.expectedAckSeq = seq;
    } catch (err: any) {
      ctx.active = false;
      ctx.phase = 'idle';
      setRaceRunner({
        status: 'error',
        currentIndex: idx,
        totalCount: ctx.segments.length,
        message: `下发失败: ${err?.message ?? err}`,
      });
      onToast?.(`段 ${idx + 1} 下发失败: ${err?.message ?? err}`, 'error');
    }
  }, [client, onToast]);

  const enterDwellAndNext = useCallback(() => {
    const ctx = runnerRef.current;
    if (!ctx.active || ctx.phase !== 'tracking') return;
    const seg = ctx.segments[ctx.idx];
    const dwellMs = Math.max(0, seg?.dwellMs ?? 0);
    ctx.phase = 'dwelling';
    setRaceRunner({
      status: 'dwelling',
      currentIndex: ctx.idx,
      totalCount: ctx.segments.length,
      message: `段 ${ctx.idx + 1} 已到达，停留 ${(dwellMs / 1000).toFixed(1)}s 后推进下一段`,
    });
    clearDwellTimer();
    runnerRef.current.dwellTimer = setTimeout(() => {
      dispatchRunnerSegment(ctx.idx + 1);
    }, dwellMs);
  }, [dispatchRunnerSegment]);

  // 订阅串口日志、连接态与协议帧
  useEffect(() => {
    const unsubLog = client.onLog((entry) => {
      setLogs((prev) => [...prev.slice(-799), entry]);
    });

    const unsubConn = client.onConnectionChange((conn) => {
      setIsConnected(conn);
      if (conn) {
        telemetryStore.patchTelemetry((prev) => ({ ...prev, connected: true }));
      } else {
        telemetryStore.resetOnDisconnect();
        lastRcModeRef.current = 'AUTO';
        setMockFaults(DEFAULT_MOCK_FAULTS);
        stopSequentialRace('串口断开，已终止联调');
        if (recordBufRef.current.active) {
          stopRecording('串口断开');
        }
      }
    });

    const handleRcModeTransition = (nextMode: RcControlMode) => {
      const prevMode = lastRcModeRef.current;
      lastRcModeRef.current = nextMode;
      const wasOverride = isRcOverrideMode(prevMode);
      const nowOverride = isRcOverrideMode(nextMode);
      if (!wasOverride && nowOverride) {
        if (runnerRef.current.active) {
          stopSequentialRace(
            nextMode === 'RC_ESTOP' ? '遥控器已触发硬急停锁车，已中止联调' : '航模遥控器已接管底盘，已中止联调'
          );
        }
        onToast?.(
          nextMode === 'RC_ESTOP'
            ? '航模遥控器处于硬急停锁车态 (RC_ESTOP)，上位机运动指令已全部锁定'
            : '航模遥控器已接管控制权 (RC_MANUAL)，上位机运动指令已全部锁定',
          nextMode === 'RC_ESTOP' ? 'error' : 'warning'
        );
      } else if (wasOverride && !nowOverride) {
        onToast?.('航模遥控器已拨回 AUTO，上位机控制权限已恢复', 'info');
      }
    };

    const unsubFrame = client.onFrame((frame: ProtocolFrame) => {
      const d = frame.data ?? {};
      switch (frame.type) {
        case 'TELEMETRY': {
          const parsedTel = parseTelemetryData(d);
          const x = parsedTel.odomX;
          const y = parsedTel.odomY;
          const yaw = parsedTel.yawDeg;
          const vol = parsedTel.busVoltage;
          const phase = parsedTel.matchPhase;
          const picked = parsedTel.picked;
          const placed = parsedTel.placed;

          telemetryStore.setTelemetry(parsedTel);
          telemetryStore.appendTrailPoint(x, y);
          handleRcModeTransition(parsedTel.rcMode);

          // 以 MCU 真实 10Hz TELEMETRY 的 picked/placed 同步基础抓放分（若有精确 PLACED 帧则自动保留环数加分）
          if (picked > 0 || placed > 0) {
            setStats((prev) => {
              const nextGrab = Math.max(prev.grabCount, picked);
              const nextPlace = Math.max(prev.placeCount, placed);
              if (nextGrab === prev.grabCount && nextPlace === prev.placeCount) return prev;
              return {
                ...prev,
                grabCount: nextGrab,
                placeCount: nextPlace,
                total: nextGrab * 10 + nextPlace * 10 + prev.ringScore,
              };
            });
          }

          // 自动录包：match_phase 进入 2 (RUNNING) 自动开录，退出 2 自动封包
          const rbuf = recordBufRef.current;
          if (autoRecordRef.current) {
            if (phase === 2 && rbuf.lastMatchPhase !== 2 && !rbuf.active) {
              startRecording(true);
            } else if (rbuf.lastMatchPhase === 2 && phase !== 2 && rbuf.active) {
              stopRecording('比赛阶段结束');
            }
          }
          rbuf.lastMatchPhase = phase;

          if (rbuf.active && rbuf.frames.length < MAX_RECORDING_FRAMES) {
            const nowMs = Date.now();
            const segHint = runnerRef.current.active ? runnerRef.current.idx : undefined;
            rbuf.frames.push({
              tMs: Math.max(0, nowMs - rbuf.startEpochMs),
              x,
              y,
              yawDeg: yaw,
              vol,
              matchPhase: phase,
              picked,
              placed,
              ...(segHint !== undefined ? { segHint } : {}),
            });
            // 每 5 帧 (~0.5s) 刷一次计数 UI，避免树莓派 10Hz 频繁重渲染
            if (rbuf.frames.length === 1 || rbuf.frames.length % 5 === 0) {
              setRecordingFrameCount(rbuf.frames.length);
            }
          }

          // 辅助检测：如果处于整圈跟踪态且下位机未发 ARRIVED，实车收敛在终点 25mm 内连续 5 帧也自动判定到达
          const ctx = runnerRef.current;
          if (ctx.active && ctx.phase === 'tracking') {
            const seg = ctx.segments[ctx.idx];
            const goal = seg?.waypoints[seg.waypoints.length - 1];
            if (goal) {
              const distGoal = dist2d(x, y, goal.x, goal.y);
              if (distGoal > 0.06) ctx.movedAway = true;
              if (ctx.movedAway && distGoal <= 0.025) {
                ctx.settledTicks++;
                if (ctx.settledTicks >= 5) {
                  enterDwellAndNext();
                }
              } else {
                ctx.settledTicks = 0;
              }
            }
          }
          break;
        }

        case 'STATUS': {
          const x = Number(d.x ?? 0);
          const y = Number(d.y ?? 0);
          const yaw = Number(d.yaw ?? (d.theta !== undefined ? (Number(d.theta) * 180) / Math.PI : 0));
          telemetryStore.patchTelemetry((prev) => ({
            ...prev,
            connected: true,
            lastUpdateMs: Date.now(),
            odomX: x,
            odomY: y,
            yawDeg: yaw,
            hasPose: true,
          }));
          break;
        }

        case 'SCARA_STATE': {
          if (!hasValidScaraJointFields(d)) {
            telemetryStore.recordScaraMalformedGlitch();
            break;
          }
          telemetryStore.setScaraState(parseScaraStateData(d));
          break;
        }

        case 'FSM_STATE': {
          telemetryStore.setFsmState(parseFsmStateData(d));
          break;
        }

        case 'HW_DIAG': {
          telemetryStore.setHardwareDiag(parseHardwareDiagData(d));
          break;
        }

        case 'RC_STATE': {
          const rcParsed = parseRcStateData(d);
          telemetryStore.setRcState(rcParsed);
          handleRcModeTransition(rcParsed.mode);
          break;
        }

        case 'LIDAR_STATUS': {
          const st = parseLidarStatusData(d);
          for (const listener of lidarListenersRef.current) {
            listener.onStatus?.(st);
          }
          break;
        }

        case 'LIDAR_SCAN': {
          const payload = parseLidarScanData(d);
          for (const listener of lidarListenersRef.current) {
            listener.onScan?.(payload);
          }
          break;
        }

        case 'LIDAR_CALIB': {
          const calib = parseLidarCalibData(d);
          telemetryStore.setLidarCalib(calib);
          for (const listener of lidarListenersRef.current) {
            listener.onCalib?.(calib);
          }
          break;
        }

        case 'BLACKBOX': {
          const report = parseBlackboxData(d);
          setBlackbox(report);
          setBlackboxLoading(false);
          if (report.valid) {
            onToast?.(
              `已读取 MCU 黑匣子：Lap #${report.lap} (${report.done}/${report.planned}段 · 纯运动 ${(report.runMs / 1000).toFixed(2)}s)`,
              'success'
            );
          } else {
            onToast?.(`MCU 当前暂无黑匣子记录（当前激活 G${report.grp} ${report.grpName}）`, 'info');
          }
          break;
        }

        case 'ACK': {
          const ack = parseAckData(frame);
          const { msg, ok } = ack;
          // 1Hz 心跳回包不覆盖最后一条真实控制 ACK，也不触发无关 React 重渲染
          const isHeartbeatAck =
            ok && (msg === 'pong' || frame.data?.cmd === 'HEARTBEAT');
          if (!isHeartbeatAck) {
            setLastAck(ack);
          }

          if (!ok && msg === 'manual_vel_blocked') {
            const now = Date.now();
            if (now - lastManualBlockedToastRef.current >= 1500) {
              lastManualBlockedToastRef.current = now;
              onToast?.('手动遥控被 H7 拦截（自动跑图或硬件遥控器已接管）', 'warning');
            }
          } else if (!ok && (msg === 'rc_override_active' || msg === 'rc_estop_active')) {
            const now = Date.now();
            if (now - lastRcOverrideToastRef.current >= 1500) {
              lastRcOverrideToastRef.current = now;
              onToast?.(
                msg === 'rc_estop_active'
                  ? '指令被 H7 拦截：航模遥控器处于硬急停锁车态 (RC_ESTOP)'
                  : '指令被 H7 拦截：航模遥控器当前拥有最高控制权',
                msg === 'rc_estop_active' ? 'error' : 'warning'
              );
            }
          }

          const ctx = runnerRef.current;
          if (ctx.active && ctx.phase === 'waiting_ack' && ctx.expectedAckSeq === frame.seq) {
            if (ok) {
              ctx.phase = 'tracking';
              const seg = ctx.segments[ctx.idx];
              setRaceRunner({
                status: 'tracking',
                currentIndex: ctx.idx,
                totalCount: ctx.segments.length,
                message: `段 ${ctx.idx + 1} (${seg.name}) 跟踪中，等待到达…`,
              });
            } else {
              ctx.active = false;
              ctx.phase = 'idle';
              setRaceRunner({
                status: 'error',
                currentIndex: ctx.idx,
                totalCount: ctx.segments.length,
                message: `下位机拒绝段 ${ctx.idx + 1}: ${msg || 'busy/invalid'}`,
              });
              onToast?.(`下位机拒绝段 ${ctx.idx + 1}: ${msg}`, 'error');
            }
          }
          break;
        }

        case 'ARRIVED': {
          const rbuf = recordBufRef.current;
          if (rbuf.active) {
            rbuf.arrivedEvents.push({
              tMs: Math.max(0, Date.now() - rbuf.startEpochMs),
              step: Number(d.step ?? (runnerRef.current.active ? runnerRef.current.idx : rbuf.arrivedEvents.length)),
              x: Number(d.x ?? 0),
              y: Number(d.y ?? 0),
              yawDeg: Number(d.yaw ?? 0),
            });
          }
          const ctx = runnerRef.current;
          if (ctx.active && ctx.phase === 'tracking') {
            enterDwellAndNext();
          }
          break;
        }

        case 'ERROR': {
          onToast?.(`下位机报错: ${String(d.msg ?? 'unknown')}`, 'error');
          break;
        }

        case 'TASK_CODE':
        case 'QR_RESULT': {
          const raw = d.raw ?? d.code ?? d.text;
          if (raw) onTaskCodeReceived(String(raw).trim());
          break;
        }

        case 'GRABBED': {
          const success = d.success === 1 || d.success === true || d.success === undefined;
          if (!success) break;
          const batch = Number(d.batch ?? 1);
          const materialIdx = Number(d.material_idx ?? d.materialIdx ?? 0);
          const colorId = Number(d.color_id ?? d.colorId ?? 0);
          const ti = taskInfoRef.current;
          const expectedColorId = ti?.valid
            ? (batch === 1 ? ti.batch1.colorIds : ti.batch2.colorIds)[materialIdx] || 0
            : 0;
          const rec: GrabRecord = {
            batch,
            materialIdx,
            actualColorId: colorId,
            expectedColorId,
            timestamp: Date.now(),
          };
          setStats((prev) => {
            const grabCount = prev.grabCount + 1;
            return {
              ...prev,
              grabCount,
              total: grabCount * 10 + prev.placeCount * 10 + prev.ringScore,
              grabRecords: [...prev.grabRecords, rec],
            };
          });
          break;
        }

        case 'PLACED': {
          const success = d.success === 1 || d.success === true || d.success === undefined;
          if (!success) break;
          const batch = Number(d.batch ?? 1);
          const materialIdx = Number(d.material_idx ?? d.materialIdx ?? 0);
          const zone: 'rough' | 'temp' = d.zone === 'temp' || d.zone === '暂存区' ? 'temp' : 'rough';
          const ringId = Number(d.ring_id ?? d.ringId ?? 1);
          const ringLevel = Number(d.ring_level ?? d.ringLevel ?? 0);
          const colorId = Number(d.color_id ?? d.colorId ?? 0);
          const ringScore = calcRingScore(ringLevel);
          const ti = taskInfoRef.current;
          const expectedColorId = ti?.valid
            ? (batch === 1 ? ti.batch1.colorIds : ti.batch2.colorIds)[materialIdx] || 0
            : 0;
          const expectedRingId = ti?.valid
            ? (batch === 1 ? ti.batch1.positions : ti.batch2.positions)[materialIdx] || 0
            : 0;

          const rec: PlaceRecord = {
            batch,
            materialIdx,
            zone,
            ringId,
            ringLevel,
            ringScore,
            actualColorId: colorId,
            expectedColorId,
            expectedZone: zone,
            expectedRingId,
            timestamp: Date.now(),
          };
          if (ti?.valid) compareWithTask(rec, ti);
          setStats((prev) => {
            const placeCount = prev.placeCount + 1;
            const nextRing = prev.ringScore + ringScore;
            return {
              ...prev,
              placeCount,
              ringScore: nextRing,
              total: prev.grabCount * 10 + placeCount * 10 + nextRing,
              placeRecords: [...prev.placeRecords, rec],
            };
          });
          break;
        }
      }
    });

    const unsubMeta = client.onBridgeMeta((meta) => {
      setBridgeMeta((prev) => ({
        driver: meta.driver || prev.driver,
        remoteOpen: meta.remoteOpen,
        remotePort: meta.remotePort !== null ? meta.remotePort : prev.remotePort,
        clients: meta.clients > 0 ? meta.clients : prev.clients,
        reconnecting: meta.reconnecting !== undefined ? meta.reconnecting : prev.reconnecting,
        targetPort: meta.targetPort !== undefined ? meta.targetPort : prev.targetPort,
        clientId: meta.clientId !== undefined ? meta.clientId : prev.clientId,
        isController: meta.isController !== undefined ? meta.isController : prev.isController,
        controllerId: meta.controllerId !== undefined ? meta.controllerId : prev.controllerId,
        controllerRole: meta.controllerRole !== undefined ? meta.controllerRole : prev.controllerRole,
        controllerLabel: meta.controllerLabel !== undefined ? meta.controllerLabel : prev.controllerLabel,
      }));
    });

    const unsubRouteStore = client.onRouteStoreUpdated((notice) => {
      setSharedRouteMeta(notice);
      for (const cb of routeStoreListenersRef.current) {
        cb(notice);
      }
    });

    return () => {
      unsubLog();
      unsubConn();
      unsubFrame();
      unsubMeta();
      unsubRouteStore();
      clearDwellTimer();
    };
  }, [client, enterDwellAndNext, onTaskCodeReceived, onToast, setStats, startRecording, stopRecording, stopSequentialRace]);

function pickPreferredMcuPort(ports: BridgePortInfo[]): string {
  const byAlias = ports.find((p) => p.path === '/dev/gc_mcu');
  if (byAlias) return byAlias.path;
  const byStm = ports.find(
    (p) => (p.vendorId || '').toLowerCase() === '0483' || p.path.startsWith('/dev/ttyACM')
  );
  if (byStm) return byStm.path;
  const byOther = ports.find(
    (p) =>
      p.path !== '/dev/gc_qr' &&
      !p.path.startsWith('/dev/ttyAMA') &&
      !p.path.startsWith('MOCK://')
  );
  return byOther?.path ?? ports[0]?.path ?? '';
}

  const refreshBridgePorts = useCallback(
    async (
      silent = false,
      overrideUrl?: string,
      skipAutoAttach = false
    ): Promise<{
      ports: BridgePortInfo[];
      driver: string;
      open: boolean;
      port: string | null;
      clients: number;
      reconnecting: boolean;
      targetPort: string | null;
      preferredPort: string;
    } | null> => {
      const targetUrl = (overrideUrl ?? bridgeUrl).trim();
      setBridgeLoading(true);
      try {
        const res = await H7SerialClient.fetchBridgePorts(targetUrl);
        const preferredPort = res.port || res.targetPort || pickPreferredMcuPort(res.ports);
        setBridgePorts(res.ports);
        setBridgeMeta({
          driver: res.driver,
          remoteOpen: res.open,
          remotePort: res.port,
          clients: res.clients,
          reconnecting: res.reconnecting,
          targetPort: res.targetPort,
        });
        setSelectedBridgePort((prev) => {
          if (res.port) return res.port;
          if (res.targetPort) return res.targetPort;
          if (
            prev &&
            prev !== '/dev/gc_qr' &&
            res.ports.some((p) => p.path === prev)
          ) {
            return prev;
          }
          return preferredPort;
        });

        // 同步读取服务端开机自连偏好
        const origin = H7SerialClient.bridgeHttpOrigin(targetUrl);
        fetch(`${origin}/api/serial/prefs`, { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d?.ok && d.prefs?.mcu) {
              setMcuAutoConnectOnBootState(Boolean(d.prefs.mcu.autoConnectOnBoot));
            }
          })
          .catch(() => {});

        // 若服务端开机已自动打开 H7 串口（如树莓派 --mcu-port /dev/gc_mcu），按目标地址零点击自动附着围观接收 10Hz 遥测
        if (
          !skipAutoAttach &&
          (res.open || res.reconnecting) &&
          !client.isConnected() &&
          autoAttachedUrlRef.current !== targetUrl
        ) {
          autoAttachedUrlRef.current = targetUrl;
          client
            .connectBridge(targetUrl, res.port || res.targetPort || '', serialConfig, {
              attachIfOpen: true,
              role: clientRoleRef.current,
              label: clientLabelRef.current,
            })
            .catch(() => {
              if (autoAttachedUrlRef.current === targetUrl) {
                autoAttachedUrlRef.current = null;
              }
            });
        }

        if (!silent) {
          onToast?.(`远程桥接就绪 (${res.driver})，发现 ${res.ports.length} 个串口`, 'info');
        }
        return { ...res, preferredPort };
      } catch (err: any) {
        if (!silent) {
          onToast?.(`扫描远程串口失败: ${err?.message ?? err}`, 'warning');
        }
        return null;
      } finally {
        setBridgeLoading(false);
      }
    },
    [bridgeUrl, client, onToast, serialConfig]
  );

  // 切到远程桥接模式时自动探测一次服务端串口列表
  useEffect(() => {
    if (transportMode === 'ws-bridge') {
      void refreshBridgePorts(true);
    }
  }, [transportMode, refreshBridgePorts]);

  const connect = useCallback(async (override?: { bridgeUrl?: string; portPath?: string; baudRate?: number }) => {
    const opts =
      override &&
      typeof override === 'object' &&
      ('bridgeUrl' in override || 'portPath' in override || 'baudRate' in override)
        ? override
        : undefined;
    try {
      if (opts?.bridgeUrl) {
        const targetUrl = opts.bridgeUrl.trim();
        const targetPort = (opts.portPath ?? '').trim();
        const cfg = opts.baudRate ? { ...serialConfig, baudRate: opts.baudRate } : serialConfig;
        if (!targetPort) {
          throw new Error('未找到可用的远程串口设备');
        }
        autoAttachedUrlRef.current = targetUrl;
        await client.connectBridge(targetUrl, targetPort, cfg, {
          attachIfOpen: true,
          role: clientRoleRef.current,
          label: clientLabelRef.current,
        });
        if (mcuAutoConnectOnBoot && targetPort !== MOCK_H7_PORT_PATH) {
          const origin = H7SerialClient.bridgeHttpOrigin(targetUrl);
          fetch(`${origin}/api/serial/prefs`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mcu: { autoConnectOnBoot: true, path: targetPort, baudRate: cfg.baudRate } }),
          }).catch(() => {});
        }
        onToast?.(`远程串口桥已连接 (${targetPort})`, 'success');
        return;
      }

      if (transportMode === 'local-mock') {
        await client.connectLocalMock();
        setMockFaults(client.getLocalMockFaults() ?? DEFAULT_MOCK_FAULTS);
        onToast?.('已连接离线虚拟下位机（纯前端仿真，无需后端服务）', 'success');
      } else if (transportMode === 'ws-bridge') {
        const targetPort = bridgeMeta.remoteOpen && bridgeMeta.remotePort
          ? bridgeMeta.remotePort
          : selectedBridgePort;
        await client.connectBridge(bridgeUrl, targetPort, serialConfig, {
          attachIfOpen: true,
          role: clientRoleRef.current,
          label: clientLabelRef.current,
        });
        if (mcuAutoConnectOnBoot && targetPort && targetPort !== MOCK_H7_PORT_PATH) {
          const origin = H7SerialClient.bridgeHttpOrigin(bridgeUrl);
          fetch(`${origin}/api/serial/prefs`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mcu: { autoConnectOnBoot: true, path: targetPort, baudRate: serialConfig.baudRate } }),
          }).catch(() => {});
        }
        onToast?.(`远程串口桥已连接 (${targetPort || '围观模式'})`, 'success');
      } else {
        await client.connect(serialConfig);
        onToast?.('本机 USB-CDC 串口已连接', 'success');
      }
    } catch (err: any) {
      onToast?.(`串口连接失败: ${err?.message ?? err}`, 'error');
    }
  }, [client, transportMode, bridgeUrl, selectedBridgePort, bridgeMeta, serialConfig, mcuAutoConnectOnBoot, onToast]);

  const connectLocalMock = useCallback(async () => {
    try {
      setTransportModeState('local-mock');
      await client.connectLocalMock();
      setMockFaults(client.getLocalMockFaults() ?? DEFAULT_MOCK_FAULTS);
      onToast?.('已启动离线虚拟下位机（零后端依赖，可随时测试路径/急停/故障注入）', 'success');
    } catch (err: any) {
      onToast?.(`启动离线虚拟下位机失败: ${err?.message ?? err}`, 'error');
    }
  }, [client, onToast]);

  const isMockSession =
    isConnected &&
    (client.getActiveMode() === 'local-mock' ||
      (client.getActiveMode() === 'ws-bridge' &&
        (bridgeMeta.remotePort === MOCK_H7_PORT_PATH || selectedBridgePort === MOCK_H7_PORT_PATH)));

  const updateMockFaults = useCallback(
    async (patch: Partial<MockFaultConfig> & { disconnectNow?: boolean }) => {
      if (client.getActiveMode() === 'local-mock') {
        const next = client.setLocalMockFaults(patch);
        if (next) setMockFaults(next);
        return;
      }
      try {
        const origin = H7SerialClient.bridgeHttpOrigin(bridgeUrl);
        const res = await fetch(`${origin}/api/mock/fault`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const json = await res.json();
        if (json?.faults) setMockFaults(json.faults);
      } catch (err: any) {
        onToast?.(`注入虚拟故障失败: ${err?.message ?? err}`, 'warning');
      }
    },
    [client, bridgeUrl, onToast]
  );

  const resetMockDevice = useCallback(async () => {
    if (client.getActiveMode() === 'local-mock') {
      client.resetLocalMock();
      setMockFaults(DEFAULT_MOCK_FAULTS);
      return;
    }
    const origin = H7SerialClient.bridgeHttpOrigin(bridgeUrl);
    await fetch(`${origin}/api/mock/reset`, { method: 'POST' });
    setMockFaults(DEFAULT_MOCK_FAULTS);
  }, [client, bridgeUrl]);

  const disconnect = useCallback(
    async (closeRemotePort = true) => {
      stopSequentialRace(closeRemotePort ? '主动断开串口' : '退出远程围观');
      await client.disconnect(closeRemotePort);
    },
    [client, stopSequentialRace]
  );

  const sendSingleSegment = useCallback(
    async (seg: RouteSegmentConfig) => {
      try {
        await client.sendMetricPath({
          waypoints: seg.waypoints,
          goalYawDeg: seg.goalYawDeg,
          cornerRadiusM: seg.cornerRadiusM,
          maxSpeedMps: seg.maxVelMps,
          stepIndex: seg.index,
          stepName: seg.name,
        });
        onToast?.(`已下发段 ${seg.index + 1}: ${seg.name}`, 'info');
      } catch (err: any) {
        onToast?.(`下发失败: ${err?.message ?? err}`, 'error');
      }
    },
    [client, onToast]
  );

  const startSequentialRace = useCallback(
    (segments: RouteSegmentConfig[], startIndex = 0) => {
      if (!client.isConnected()) {
        onToast?.('请先连接 STM32H7 串口', 'warning');
        return;
      }
      clearDwellTimer();
      runnerRef.current = {
        active: true,
        segments,
        idx: startIndex,
        expectedAckSeq: null,
        phase: 'idle',
        dwellTimer: null,
        settledTicks: 0,
        movedAway: false,
      };
      if (autoRecordRef.current && !recordBufRef.current.active) {
        startRecording(true);
      }
      dispatchRunnerSegment(startIndex);
    },
    [client, dispatchRunnerSegment, onToast, startRecording]
  );

  const advanceNextSegment = useCallback(() => {
    const ctx = runnerRef.current;
    if (!ctx.active) return;
    clearDwellTimer();
    dispatchRunnerSegment(ctx.idx + 1);
  }, [dispatchRunnerSegment]);

  const emergencyStop = useCallback(async () => {
    stopSequentialRace('已触发紧急制动 (E-STOP)');
    if (recordBufRef.current.active) {
      stopRecording('急停中止');
    }
    if (!client.isConnected()) {
      onToast?.('串口未连接（仅停止本地联调状态机）', 'warning');
      return;
    }
    try {
      await client.sendEmergencyStop();
      onToast?.('已发送最高优先级 EMERGENCY_STOP！', 'error');
    } catch (err: any) {
      onToast?.(`急停指令发送失败: ${err?.message ?? err}`, 'error');
    }
  }, [client, onToast, stopRecording, stopSequentialRace]);

  const sendTargetPose = useCallback(
    async (x: number, y: number, yawDeg?: number) => {
      try {
        await client.sendTargetPose(x, y, yawDeg);
        onToast?.(`已发送单点目标 (${x.toFixed(2)}m, ${y.toFixed(2)}m)`, 'info');
      } catch (err: any) {
        onToast?.(`发送目标失败: ${err?.message ?? err}`, 'error');
      }
    },
    [client, onToast]
  );

  const sendRawLine = useCallback(
    async (raw: string) => {
      try {
        await client.sendRaw(raw);
      } catch (err: any) {
        onToast?.(`发送失败: ${err?.message ?? err}`, 'error');
      }
    },
    [client, onToast]
  );

  const sendManualVel = useCallback(
    async (
      vx: number,
      vy: number,
      wz: number,
      frame: ManualVelFrame = 'body',
      ttlMs = 300,
      silent = true
    ) => {
      if (!client.isConnected()) return;
      try {
        await client.sendManualVel(vx, vy, wz, frame, ttlMs, { silent });
      } catch (err: any) {
        const now = Date.now();
        if (now - lastManualBlockedToastRef.current >= 1500) {
          lastManualBlockedToastRef.current = now;
          onToast?.(`遥控指令发送失败: ${err?.message ?? err}`, 'warning');
        }
      }
    },
    [client, onToast]
  );

  const sendReqRc = useCallback(
    async (silent = false) => {
      if (!client.isConnected()) return;
      try {
        await client.sendReqRc({ silent });
      } catch (err: any) {
        if (!silent) {
          onToast?.(`查询 SBUS 状态失败: ${err?.message ?? err}`, 'warning');
        }
      }
    },
    [client, onToast]
  );

  /** 一键将当前路线组（1~16 段）原子写入 STM32 外部 W25Q64 Flash（掉电保存，免编译 5 秒换图） */
  const saveRouteToFlash = useCallback(
    async (params: {
      name: string;
      parking: 1 | 2;
      startX: number;
      startY: number;
      startYawRad: number;
      segments: RouteSegmentConfig[];
      scaraManifest?: ScaraActionsManifest | null;
      scaraAllowFallback?: boolean;
    }) => {
      if (!client.isConnected()) {
        onToast?.('请先连接 STM32 串口', 'warning');
        return false;
      }
      if (params.segments.length === 0 || params.segments.length > 16) {
        onToast?.('固化路线段数必须在 1~16 段之间', 'warning');
        return false;
      }
      const actionMap: Record<string, number> = {
        PRESET_ACT_NONE: 0,
        PRESET_ACT_SCAN_QR: 1,
        PRESET_ACT_GRAB_BATCH1: 2,
        PRESET_ACT_PLACE_ROUGH_BATCH1: 3,
        PRESET_ACT_PLACE_TEMP_BATCH1: 4,
        PRESET_ACT_GRAB_BATCH2: 5,
        PRESET_ACT_PLACE_ROUGH_BATCH2: 6,
        PRESET_ACT_PLACE_TEMP_BATCH2: 7,
        PRESET_ACT_RETURN_PARK: 8,
      };
      setFlashSyncing(true);
      try {
        await client.sendRouteBeginAck(
          {
            name: params.name,
            parking: params.parking,
            startX: params.startX,
            startY: params.startY,
            startYawRad: params.startYawRad,
            segCount: params.segments.length,
          },
          { timeoutMs: 800, retries: 1 }
        );
        for (let i = 0; i < params.segments.length; i++) {
          const seg = params.segments[i];
          await client.sendRouteSegAck(
            {
              idx: i,
              waypoints: seg.waypoints,
              cornerRadiusM: seg.cornerRadiusM,
              maxVelMps: seg.maxVelMps,
              goalYawDeg: seg.goalYawDeg,
              dwellMs: seg.dwellMs,
              actionCode: actionMap[seg.action] ?? 0,
              taskWord: encodeSegmentTaskWord(seg, params.scaraManifest, params.scaraAllowFallback ?? true),
            },
            { timeoutMs: 800, retries: 1 }
          );
        }
        await client.sendRouteCommitAck(undefined, { timeoutMs: 2000, retries: 1 });
        onToast?.(
          `已将「${params.name}」(${params.segments.length}段) 固化至 MCU W25Q64 Flash，掉电保存生效！`,
          'success'
        );
        return true;
      } catch (err: any) {
        onToast?.(`固化 Flash 失败: ${err?.message ?? err}`, 'error');
        return false;
      } finally {
        setFlashSyncing(false);
      }
    },
    [client, onToast]
  );

  /**
   * 启停区 CYQM 扫障 RAM 极速整圈下发（~150ms，不擦写 W25Q64 Flash）：
   * ROUTE_BEGIN(persist:0) -> ROUTE_SEG(0..N-1) -> ROUTE_COMMIT(persist:0, auto_run:1)
   */
  const dispatchRouteToRam = useCallback(
    async (params: {
      name: string;
      parking: 1 | 2;
      startX: number;
      startY: number;
      startYawRad: number;
      segments: RouteSegmentConfig[];
      autoRun?: boolean;
      scaraManifest?: ScaraActionsManifest | null;
      scaraAllowFallback?: boolean;
    }) => {
      if (!client.isConnected()) {
        onToast?.('未连接 STM32H7 串口，无法下发 RAM 避障路线', 'warning');
        return false;
      }
      if (params.segments.length === 0 || params.segments.length > 16) {
        onToast?.('RAM 下发路线段数必须在 1~16 段之间', 'warning');
        return false;
      }
      const actionMap: Record<string, number> = {
        PRESET_ACT_NONE: 0,
        PRESET_ACT_SCAN_QR: 1,
        PRESET_ACT_GRAB_BATCH1: 2,
        PRESET_ACT_PLACE_ROUGH_BATCH1: 3,
        PRESET_ACT_PLACE_TEMP_BATCH1: 4,
        PRESET_ACT_GRAB_BATCH2: 5,
        PRESET_ACT_PLACE_ROUGH_BATCH2: 6,
        PRESET_ACT_PLACE_TEMP_BATCH2: 7,
        PRESET_ACT_RETURN_PARK: 8,
      };
      setFlashSyncing(true);
      try {
        await client.sendRouteBeginAck(
          {
            name: params.name,
            parking: params.parking,
            startX: params.startX,
            startY: params.startY,
            startYawRad: params.startYawRad,
            segCount: params.segments.length,
            persist: 0,
            groupId: 0,
          },
          { timeoutMs: 400, retries: 1 }
        );
        for (let i = 0; i < params.segments.length; i++) {
          const seg = params.segments[i];
          await client.sendRouteSegAck(
            {
              idx: i,
              waypoints: seg.waypoints,
              cornerRadiusM: seg.cornerRadiusM,
              maxVelMps: seg.maxVelMps,
              goalYawDeg: seg.goalYawDeg,
              dwellMs: seg.dwellMs,
              actionCode: actionMap[seg.action] ?? 0,
              taskWord: encodeSegmentTaskWord(seg, params.scaraManifest, params.scaraAllowFallback ?? true),
            },
            { timeoutMs: 400, retries: 1 }
          );
        }
        await client.sendRouteCommitAck(
          {
            persist: 0,
            autoRun: params.autoRun === false ? 0 : 1,
            groupId: 0,
          },
          { timeoutMs: 500, retries: 1 }
        );
        onToast?.(
          `RAM 极速下发完成：「${params.name}」(${params.segments.length}段 · ${params.autoRun === false ? '待发车' : '已自动放行'})`,
          'success'
        );
        return true;
      } catch (err: any) {
        onToast?.(`RAM 避障路线下发失败: ${err?.message ?? err}`, 'error');
        return false;
      } finally {
        setFlashSyncing(false);
      }
    },
    [client, onToast]
  );

  const clearFlashRoute = useCallback(async () => {
    if (!client.isConnected()) {
      onToast?.('请先连接 STM32 串口', 'warning');
      return;
    }
    setFlashSyncing(true);
    try {
      await client.sendRouteClearAck({ timeoutMs: 1500, retries: 1 });
      onToast?.('已擦除 MCU W25Q64 Flash 路线，恢复内置 .h 默认路线组', 'info');
    } catch (err: any) {
      onToast?.(`清空 Flash 失败: ${err?.message ?? err}`, 'error');
    } finally {
      setFlashSyncing(false);
    }
  }, [client, onToast]);

  const requestBlackbox = useCallback(async () => {
    if (!client.isConnected()) {
      onToast?.('请先连接 STM32 串口（无线 DAPLink 921600 / USB-CDC / WS 桥）', 'warning');
      return;
    }
    setBlackboxLoading(true);
    try {
      await client.sendReqBlackbox();
      setTimeout(() => setBlackboxLoading(false), 2500);
    } catch (err: any) {
      setBlackboxLoading(false);
      onToast?.(`读取黑匣子失败: ${err?.message ?? err}`, 'error');
    }
  }, [client, onToast]);

  const clearBlackbox = useCallback(() => setBlackbox(null), []);

  const clearLogs = useCallback(() => setLogs([]), []);

  const appendSystemLog = useCallback(
    (summary: string, raw?: string, frameType = 'FW') => {
      const ts = new Date().toLocaleTimeString('zh-CN', {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setLogs((prev) => [
        ...prev.slice(-399),
        {
          id: Date.now() + Math.random(),
          timestamp: ts,
          direction: 'SYS',
          frameType,
          summary,
          raw: raw ?? summary,
        },
      ]);
    },
    []
  );
  const stopMcuReconnect = useCallback(async () => {
    try {
      const origin = H7SerialClient.bridgeHttpOrigin(bridgeUrl);
      await fetch(`${origin}/api/serial/stop-reconnect`, { method: 'POST' });
      setBridgeMeta((prev) => ({ ...prev, reconnecting: false }));
      onToast?.('已停止 H7 后台自动重连', 'info');
    } catch {
      // ignore
    }
  }, [bridgeUrl, onToast]);

  const setMcuAutoConnectOnBoot = useCallback(
    async (enabled: boolean) => {
      setMcuAutoConnectOnBootState(enabled);
      try {
        const origin = H7SerialClient.bridgeHttpOrigin(bridgeUrl);
        await fetch(`${origin}/api/serial/prefs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mcu: {
              autoConnectOnBoot: enabled,
              path: bridgeMeta.remotePort || selectedBridgePort,
              baudRate: serialConfig.baudRate,
            },
          }),
        });
        onToast?.(enabled ? '已开启：下次启动自动连接此 H7 串口' : '已关闭 H7 开机自连', 'info');
      } catch {
        // ignore
      }
    },
    [bridgeUrl, bridgeMeta.remotePort, selectedBridgePort, serialConfig.baudRate, onToast]
  );

  const sendLidarCtrl = useCallback(
    async (action: LidarCtrlAction, opts?: { zone?: 1 | 2; servoMs?: number }) => {
      if (!client.isConnected()) {
        onToast?.('请先连接 STM32H7 串口后再执行雷达维护指令', 'warning');
        return false;
      }
      try {
        await client.sendLidarCtrl({ action, zone: opts?.zone, servoMs: opts?.servoMs });
        const labelMap: Record<LidarCtrlAction, string> = {
          extend: '齿条伸出调平',
          retract: '齿条收回检录',
          calibrate: `免拔线两点校准 (P${opts?.zone === 2 ? 2 : 1})`,
          status: '查询雷达在线与校准状态',
        };
        onToast?.(`已下发 LIDAR_CTRL：${labelMap[action]}`, 'info');
        return true;
      } catch (err: any) {
        onToast?.(`下发 LIDAR_CTRL 失败: ${err?.message ?? err}`, 'error');
        return false;
      }
    },
    [client, onToast]
  );

  const sendArmOffset = useCallback(
    async (dxMm: number, dyMm: number, found = true) => {
      try {
        await client.sendArmOffset(dxMm, dyMm, found);
        onToast?.(
          found ? `已下发 ARM_OFFSET (${dxMm.toFixed(1)}, ${dyMm.toFixed(1)})mm` : '已下发 ARM_OFFSET (found=false 唤醒重试)',
          'info'
        );
      } catch (err: any) {
        onToast?.(`下发 ARM_OFFSET 失败: ${err?.message ?? err}`, 'error');
      }
    },
    [client, onToast]
  );

  const sendScaraCtrl = useCallback(
    async (params: ScaraCtrlParams, opts?: { silent?: boolean }): Promise<boolean> => {
      if (!client.isConnected()) {
        onToast?.('请先连接 STM32H7 串口后再发送机械臂指令', 'warning');
        return false;
      }
      if (!isScaraSafeCtrlAction(params.action) && isRcOverrideMode(lastRcModeRef.current)) {
        onToast?.(
          `航模遥控器接管中 (${lastRcModeRef.current})，已拦截 SCARA 运动/标定指令`,
          'warning'
        );
        return false;
      }
      try {
        await client.sendScaraCtrl(params, opts);
        return true;
      } catch (err: any) {
        onToast?.(`下发 SCARA_CTRL(${params.action}) 失败: ${err?.message ?? err}`, 'error');
        return false;
      }
    },
    [client, onToast]
  );

  const clearTrail = useCallback(() => telemetryStore.clearTrail(), []);

  const exportLogs = useCallback(() => {
    const content = logs.map((l) => `[${l.timestamp}] ${l.direction}: ${l.raw}`).join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `h7_serial_log_${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }, [logs]);

  // 在线时切换 PC / Pi 角色，自动同步客户端身份给串口桥
  useEffect(() => {
    if (isConnected && transportMode === 'ws-bridge') {
      void client.identifyClient(clientRole, clientLabel);
    }
  }, [client, isConnected, transportMode, clientRole, clientLabel]);

  // 单机 USB / 本地虚拟车永远是主控；远程串口桥严格按服务端双态锁判定
  const isController =
    transportMode !== 'ws-bridge' ? true : bridgeMeta.isController !== false;
  const isReadonlyObserver =
    isConnected && transportMode === 'ws-bridge' && !isController;

  const claimControl = useCallback(
    async (customLabel?: string): Promise<boolean> => {
      if (transportMode !== 'ws-bridge' || !isConnected) return true;
      try {
        const res = await client.claimControl(clientRoleRef.current, customLabel || clientLabelRef.current);
        setBridgeMeta((prev) => ({
          ...prev,
          isController: Boolean(res?.isController ?? true),
          controllerId: res?.controllerId ?? prev.controllerId,
          controllerRole: res?.controllerRole ?? clientRoleRef.current,
          controllerLabel: res?.controllerLabel ?? (customLabel || clientLabelRef.current),
        }));
        onToast?.(`已接管整车写主控权（${customLabel || clientLabelRef.current}）`, 'success');
        return true;
      } catch (err: any) {
        onToast?.(`接管主控失败: ${err?.message ?? err}`, 'error');
        return false;
      }
    },
    [client, transportMode, isConnected, onToast]
  );

  const releaseControl = useCallback(async (): Promise<boolean> => {
    if (transportMode !== 'ws-bridge' || !isConnected) return false;
    try {
      const res = await client.releaseControl();
      setBridgeMeta((prev) => ({
        ...prev,
        isController: Boolean(res?.isController ?? false),
        controllerId: res?.controllerId ?? null,
        controllerRole: res?.controllerRole ?? null,
        controllerLabel: res?.controllerLabel ?? null,
      }));
      onToast?.('已切换为「只读围观」态（写指令已锁定，急停与视觉调参随时可用）', 'info');
      return true;
    } catch (err: any) {
      onToast?.(`切换只读围观失败: ${err?.message ?? err}`, 'error');
      return false;
    }
  }, [client, transportMode, isConnected, onToast]);

  const publishRouteStoreToBridge = useCallback(
    async (store: unknown, updatedBy?: string) => {
      const res = await H7SerialClient.publishSharedRouteStore(
        bridgeUrl,
        store,
        updatedBy || clientLabelRef.current
      );
      setSharedRouteMeta(res);
      return res;
    },
    [bridgeUrl]
  );

  const fetchRouteStoreFromBridge = useCallback(async () => {
    const res = await H7SerialClient.fetchSharedRouteStore(bridgeUrl);
    if (res.hasStore) {
      setSharedRouteMeta((prev) =>
        prev &&
        prev.rev === res.rev &&
        prev.updatedAt === res.updatedAt &&
        prev.updatedBy === res.updatedBy
          ? prev
          : {
              rev: res.rev,
              updatedAt: res.updatedAt,
              updatedBy: res.updatedBy,
            }
      );
    }
    return res;
  }, [bridgeUrl]);

  const isSupported = useMemo(() => H7SerialClient.isWebSerialSupported(), []);

  return useMemo(
    () => ({
      client,
      isSupported,
      transportMode,
      setTransportMode,
      bridgeUrl,
      setBridgeUrl,
      bridgePorts,
      selectedBridgePort,
      setSelectedBridgePort,
      bridgeMeta,
      bridgeLoading,
      refreshBridgePorts,
      isController,
      isReadonlyObserver,
      claimControl,
      releaseControl,
      sharedRouteMeta,
      publishRouteStoreToBridge,
      fetchRouteStoreFromBridge,
      subscribeRouteStoreUpdates,
      serialConfig,
      setSerialConfig,
      isConnected,
      isMockSession,
      rcMode: rcAuth.mode,
      rcOnline: rcAuth.online,
      isRcOverride,
      mockFaults,
      updateMockFaults,
      resetMockDevice,
      connectLocalMock,
      logs,
      lastAck,
      raceRunner,
      connect,
      disconnect,
      sendSingleSegment,
      startSequentialRace,
      stopSequentialRace,
      advanceNextSegment,
      emergencyStop,
      sendTargetPose,
      sendArmOffset,
      sendScaraCtrl,
      sendLidarCtrl,
      sendManualVel,
      sendReqRc,
      sendRawLine,
      mcuAutoConnectOnBoot,
      setMcuAutoConnectOnBoot,
      stopMcuReconnect,
      flashSyncing,
      saveRouteToFlash,
      dispatchRouteToRam,
      clearFlashRoute,
      subscribeLidarEvents,
      blackbox,
      blackboxLoading,
      requestBlackbox,
      clearBlackbox,
      clearLogs,
      appendSystemLog,
      clearTrail,
      exportLogs,
      autoRecord,
      setAutoRecord,
      isRecording,
      recordingFrameCount,
      activeRecording,
      startRecording,
      stopRecording,
      clearRecording,
      exportRecordingJson,
      importRecordingJson,
    }),
    [
      client,
      isSupported,
      transportMode,
      setTransportMode,
      bridgeUrl,
      setBridgeUrl,
      bridgePorts,
      selectedBridgePort,
      setSelectedBridgePort,
      bridgeMeta,
      bridgeLoading,
      refreshBridgePorts,
      isController,
      isReadonlyObserver,
      claimControl,
      releaseControl,
      sharedRouteMeta,
      publishRouteStoreToBridge,
      fetchRouteStoreFromBridge,
      subscribeRouteStoreUpdates,
      serialConfig,
      setSerialConfig,
      isConnected,
      isMockSession,
      rcAuth.mode,
      rcAuth.online,
      isRcOverride,
      mockFaults,
      updateMockFaults,
      resetMockDevice,
      connectLocalMock,
      logs,
      lastAck,
      raceRunner,
      connect,
      disconnect,
      sendSingleSegment,
      startSequentialRace,
      stopSequentialRace,
      advanceNextSegment,
      emergencyStop,
      sendTargetPose,
      sendArmOffset,
      sendScaraCtrl,
      sendLidarCtrl,
      sendManualVel,
      sendReqRc,
      sendRawLine,
      mcuAutoConnectOnBoot,
      setMcuAutoConnectOnBoot,
      stopMcuReconnect,
      flashSyncing,
      saveRouteToFlash,
      dispatchRouteToRam,
      clearFlashRoute,
      subscribeLidarEvents,
      blackbox,
      blackboxLoading,
      requestBlackbox,
      clearBlackbox,
      clearLogs,
      appendSystemLog,
      clearTrail,
      exportLogs,
      autoRecord,
      setAutoRecord,
      isRecording,
      recordingFrameCount,
      activeRecording,
      startRecording,
      stopRecording,
      clearRecording,
      exportRecordingJson,
      importRecordingJson,
    ]
  );
}
