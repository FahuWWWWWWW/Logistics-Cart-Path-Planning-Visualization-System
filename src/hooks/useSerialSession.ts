import { useRef, useState, useEffect, useCallback } from 'react';
import {
  AckPayload,
  BridgeMeta,
  BridgePortInfo,
  LogEntry,
  ProtocolFrame,
  RouteSegmentConfig,
  SerialConfig,
  SerialTransportMode,
  TelemetryState,
  WorldPoint,
} from '../types';
import { H7SerialClient } from '../core/serialProtocol';
import { dist2d } from '../core/coords';
import { calcRingScore, compareWithTask, GrabRecord, ParsedTaskCode, PlaceRecord } from '../utils/taskCode';
import { RaceStats } from './useRaceStats';

export interface RaceRunnerState {
  status: 'idle' | 'waiting_ack' | 'tracking' | 'dwelling' | 'done' | 'error';
  currentIndex: number;
  totalCount: number;
  message: string;
}

interface UseSerialSessionOptions {
  taskInfo: ParsedTaskCode | null;
  onTaskCodeReceived: (raw: string) => void;
  setStats: React.Dispatch<React.SetStateAction<RaceStats>>;
  onToast?: (msg: string, level?: 'info' | 'success' | 'warning' | 'error') => void;
}

const INITIAL_TELEMETRY: TelemetryState = {
  connected: false,
  lastUpdateMs: 0,
  busVoltage: 0,
  matchPhase: 0,
  picked: 0,
  placed: 0,
  odomX: 0,
  odomY: 0,
  yawDeg: 0,
  hasPose: false,
};

export function useSerialSession(options: UseSerialSessionOptions) {
  const { taskInfo, onTaskCodeReceived, setStats, onToast } = options;

  const clientRef = useRef<H7SerialClient>(new H7SerialClient());
  const client = clientRef.current;

  const [serialConfig, setSerialConfig] = useState<SerialConfig>({
    baudRate: 115200,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
  });
  const [transportMode, setTransportMode] = useState<SerialTransportMode>(() =>
    H7SerialClient.shouldPreferBridge() ? 'ws-bridge' : 'webserial'
  );
  const [bridgeUrl, setBridgeUrl] = useState<string>(() => H7SerialClient.getDefaultBridgeUrl());
  const [bridgePorts, setBridgePorts] = useState<BridgePortInfo[]>([]);
  const [selectedBridgePort, setSelectedBridgePort] = useState<string>('');
  const [bridgeMeta, setBridgeMeta] = useState<BridgeMeta>({
    driver: 'unknown',
    remoteOpen: false,
    remotePort: null,
    clients: 0,
  });
  const [bridgeLoading, setBridgeLoading] = useState(false);

  const [isConnected, setIsConnected] = useState(false);
  const [telemetry, setTelemetry] = useState<TelemetryState>(INITIAL_TELEMETRY);
  const [telemetryTrail, setTelemetryTrail] = useState<WorldPoint[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [lastAck, setLastAck] = useState<AckPayload | null>(null);
  const [raceRunner, setRaceRunner] = useState<RaceRunnerState>({
    status: 'idle',
    currentIndex: -1,
    totalCount: 0,
    message: '未运行',
  });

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
        message: '全部 8 段下发执行完成',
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
      setTelemetry((prev) => ({ ...prev, connected: conn }));
      if (!conn) {
        stopSequentialRace('串口断开，已终止联调');
      }
    });

    const unsubFrame = client.onFrame((frame: ProtocolFrame) => {
      const d = frame.data ?? {};
      switch (frame.type) {
        case 'TELEMETRY': {
          const x = Number(d.odom_x ?? d.x ?? 0);
          const y = Number(d.odom_y ?? d.y ?? 0);
          const yaw = Number(d.yaw ?? 0);
          const vol = Number(d.vol ?? 0);
          const phase = Number(d.match_phase ?? 0);
          const picked = Number(d.picked ?? 0);
          const placed = Number(d.placed ?? 0);

          setTelemetry({
            connected: true,
            lastUpdateMs: Date.now(),
            busVoltage: vol,
            matchPhase: phase,
            picked,
            placed,
            odomX: x,
            odomY: y,
            yawDeg: yaw,
            hasPose: true,
          });

          setTelemetryTrail((prev) => {
            const last = prev[prev.length - 1];
            if (last && dist2d(last.x, last.y, x, y) < 0.012) return prev;
            return [...prev.slice(-499), { x, y }];
          });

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
          setTelemetry((prev) => ({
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

        case 'ACK': {
          const status = d.status !== undefined ? Number(d.status) : d.result === 'ok' ? 0 : 1;
          const msg = String(d.msg ?? '');
          const ok = status === 0;
          setLastAck({ seq: frame.seq, status, msg, ok });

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
      }));
    });

    return () => {
      unsubLog();
      unsubConn();
      unsubFrame();
      unsubMeta();
      clearDwellTimer();
    };
  }, [client, enterDwellAndNext, onTaskCodeReceived, onToast, setStats, stopSequentialRace]);

  const refreshBridgePorts = useCallback(
    async (silent = false) => {
      setBridgeLoading(true);
      try {
        const res = await H7SerialClient.fetchBridgePorts(bridgeUrl);
        setBridgePorts(res.ports);
        setBridgeMeta({
          driver: res.driver,
          remoteOpen: res.open,
          remotePort: res.port,
          clients: res.clients,
        });
        setSelectedBridgePort((prev) => {
          if (res.port) return res.port;
          if (prev && res.ports.some((p) => p.path === prev)) return prev;
          return res.ports[0]?.path ?? '';
        });
        if (!silent) {
          onToast?.(`远程桥接就绪 (${res.driver})，发现 ${res.ports.length} 个串口`, 'info');
        }
      } catch (err: any) {
        if (!silent) {
          onToast?.(`扫描远程串口失败: ${err?.message ?? err}`, 'warning');
        }
      } finally {
        setBridgeLoading(false);
      }
    },
    [bridgeUrl, onToast]
  );

  // 切到远程桥接模式时自动探测一次服务端串口列表
  useEffect(() => {
    if (transportMode === 'ws-bridge') {
      refreshBridgePorts(true);
    }
  }, [transportMode, refreshBridgePorts]);

  const connect = useCallback(async () => {
    try {
      if (transportMode === 'ws-bridge') {
        const targetPort = bridgeMeta.remoteOpen && bridgeMeta.remotePort
          ? bridgeMeta.remotePort
          : selectedBridgePort;
        await client.connectBridge(bridgeUrl, targetPort, serialConfig, { attachIfOpen: true });
        onToast?.(`远程串口桥已连接 (${targetPort || '围观模式'})`, 'success');
      } else {
        await client.connect(serialConfig);
        onToast?.('本机 USB-CDC 串口已连接', 'success');
      }
    } catch (err: any) {
      onToast?.(`串口连接失败: ${err?.message ?? err}`, 'error');
    }
  }, [client, transportMode, bridgeUrl, selectedBridgePort, bridgeMeta, serialConfig, onToast]);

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
      dispatchRunnerSegment(startIndex);
    },
    [client, dispatchRunnerSegment, onToast]
  );

  const advanceNextSegment = useCallback(() => {
    const ctx = runnerRef.current;
    if (!ctx.active) return;
    clearDwellTimer();
    dispatchRunnerSegment(ctx.idx + 1);
  }, [dispatchRunnerSegment]);

  const emergencyStop = useCallback(async () => {
    stopSequentialRace('已触发紧急制动 (E-STOP)');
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
  }, [client, onToast, stopSequentialRace]);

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

  const clearLogs = useCallback(() => setLogs([]), []);
  const clearTrail = useCallback(() => setTelemetryTrail([]), []);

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

  return {
    client,
    isSupported: H7SerialClient.isWebSerialSupported(),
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
    serialConfig,
    setSerialConfig,
    isConnected,
    telemetry,
    telemetryTrail,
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
    sendRawLine,
    clearLogs,
    clearTrail,
    exportLogs,
  };
}
