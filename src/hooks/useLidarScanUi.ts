import { useCallback, useEffect, useRef, useState } from 'react';
import { DynamicObstacle, ParkingId, TopoEdgeId } from '../types';
import {
  CyqmLidarScanPayload,
  generateMockCyqmScan,
  mapCyqmScanToField,
  MappedLidarScanResult,
} from '../core/cyqmLidar';

export type LidarDispatchMode = 'auto' | 'confirm';

export type LidarUiStage =
  | 'idle'
  | 'extending'
  | 'scanning'
  | 'wait_confirm'
  | 'auto_sent'
  | 'fallback';

export interface LidarCanvasOverlay {
  stage: LidarUiStage;
  /** 0..1 扇形扫描波相位（scanning 态由 rAF 驱动） */
  sweepPhase: number;
  /** 0..14 当前已扫圈数 */
  frameCount: number;
  /** 是否在主画布上叠加 5×5 CYQM 蛇形格编号参考图层 */
  showGrid5x5: boolean;
  /** 最新映射后的雷达障碍明细（用于在画布钉出 #格号 + 置信度靶标） */
  lastScan: MappedLidarScanResult | null;
}

interface UseLidarScanUiOptions {
  startParking: ParkingId;
  /** 将雷达映射出的阻断走廊与障碍点原子写入当前路线组并触发 8 段自动重规划 */
  onApplyObstacles: (blockedEdges: TopoEdgeId[], obstacles: DynamicObstacle[]) => void;
  /** 清空当前地图障碍并复原 8 段路线 */
  onClearObstacles: () => void;
  /** 赛场自动放行或调试人工确认后的下发回调（当前阶段可绑定模拟提示或后续新对话接 RAM 整圈下发） */
  onDispatchPlannedRoute?: (scan: MappedLidarScanResult, mode: LidarDispatchMode) => void;
  onNotify?: (msg: string, level?: 'info' | 'success' | 'warning' | 'error') => void;
}

const LIDAR_MODE_STORAGE_KEY = 'gc2027_lidar_dispatch_mode_v1';

/**
 * 启停区 CYQM 雷达扫障纯前端 UI 状态机 Hook
 * - 本轮零底层串口耦合；预留唯一入口 applyLidarScanResult(payload)，后续新对话接真实 LIDAR_SCAN 帧一行即通
 */
export function useLidarScanUi({
  startParking,
  onApplyObstacles,
  onClearObstacles,
  onDispatchPlannedRoute,
  onNotify,
}: UseLidarScanUiOptions) {
  const [mode, setModeState] = useState<LidarDispatchMode>(() => {
    try {
      return localStorage.getItem(LIDAR_MODE_STORAGE_KEY) === 'auto' ? 'auto' : 'confirm';
    } catch {
      return 'confirm';
    }
  });
  const [stage, setStage] = useState<LidarUiStage>('idle');
  const [frameCount, setFrameCount] = useState(0);
  const [sweepPhase, setSweepPhase] = useState(0);
  const [showGrid5x5, setShowGrid5x5] = useState(false);
  const [lastScan, setLastScan] = useState<MappedLidarScanResult | null>(null);

  const scanSeqRef = useRef(1);
  const simTimersRef = useRef<number[]>([]);
  const rafRef = useRef<number>(0);

  const clearSimTimers = useCallback(() => {
    for (const id of simTimersRef.current) {
      window.clearTimeout(id);
    }
    simTimersRef.current = [];
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  }, []);

  useEffect(() => clearSimTimers, [clearSimTimers]);

  const setMode = useCallback((next: LidarDispatchMode) => {
    setModeState(next);
    try {
      localStorage.setItem(LIDAR_MODE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  /**
   * 唯一外部数据接入点：
   * 无论来自离线模拟按钮，还是新对话接入的真实 H7 串口帧 LIDAR_SCAN，统一经此函数完成转置映射、填障重算与模式分流
   */
  const applyLidarScanResult = useCallback(
    (payload: CyqmLidarScanPayload) => {
      const mapped = mapCyqmScanToField(payload, startParking);
      setLastScan(mapped);
      setFrameCount(14);

      if (!payload.ok || !mapped.topologyConnected) {
        setStage('fallback');
        onNotify?.(mapped.warning ?? '雷达扫障异常，建议兜底走默认路线', 'warning');
        return mapped;
      }

      onApplyObstacles(mapped.blockedEdges, mapped.obstacles);

      const edgeText = mapped.blockedEdges.length > 0 ? mapped.blockedEdges.join(' / ') : '无障碍';
      if (mode === 'auto') {
        setStage('auto_sent');
        onDispatchPlannedRoute?.(mapped, 'auto');
        onNotify?.(
          `CYQM 扫障锁果 [${edgeText}] → 已自动重算 8 段路径并准备 RAM 放行`,
          'success'
        );
      } else {
        setStage('wait_confirm');
        onNotify?.(
          `CYQM 扫障锁果 [${edgeText}]，8 段避障路径已预演上屏，请核对后点确认放行`,
          'info'
        );
      }
      return mapped;
    },
    [startParking, mode, onApplyObstacles, onDispatchPlannedRoute, onNotify]
  );

  /** 纯前端离线演练：完整模拟「舵机伸出 → 14 圈雷达扇波扫描 → 锁果填障重规划」 */
  const triggerSimulatedScan = useCallback(() => {
    clearSimTimers();
    setStage('extending');
    setFrameCount(0);
    setSweepPhase(0);

    const tExtend = window.setTimeout(() => {
      setStage('scanning');
      const scanStart = performance.now();
      const durationMs = 1150;

      const tick = (now: number) => {
        const p = Math.min(1, (now - scanStart) / durationMs);
        setSweepPhase(p);
        setFrameCount(Math.min(14, Math.max(1, Math.round(p * 14))));
        if (p < 1) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          rafRef.current = 0;
          const seq = scanSeqRef.current++;
          const mockPayload = generateMockCyqmScan(startParking, seq, 2);
          applyLidarScanResult(mockPayload);
        }
      };
      rafRef.current = requestAnimationFrame(tick);
    }, 260);

    simTimersRef.current.push(tExtend);
  }, [clearSimTimers, startParking, applyLidarScanResult]);

  /** 调试确认模式下，人工核对完避障路径后点击「确认下发 RAM 路线并放行」 */
  const confirmDispatch = useCallback(() => {
    if (!lastScan) return;
    setStage('auto_sent');
    onDispatchPlannedRoute?.(lastScan, 'confirm');
    onNotify?.(
      `已确认 CYQM 避障路线（阻断 ${lastScan.blockedEdges.join(' / ') || '无'}），等待接入 RAM 整圈快发`,
      'success'
    );
  }, [lastScan, onDispatchPlannedRoute, onNotify]);

  /** 清空雷达扫障结果并复原干净无障地图 */
  const clearScan = useCallback(() => {
    clearSimTimers();
    setStage('idle');
    setFrameCount(0);
    setSweepPhase(0);
    setLastScan(null);
    onClearObstacles();
    onNotify?.('已清空雷达障碍与扫障记录，路径已恢复无障基准', 'info');
  }, [clearSimTimers, onClearObstacles, onNotify]);

  const overlay: LidarCanvasOverlay = {
    stage,
    sweepPhase,
    frameCount,
    showGrid5x5,
    lastScan,
  };

  return {
    mode,
    setMode,
    stage,
    frameCount,
    showGrid5x5,
    setShowGrid5x5,
    lastScan,
    overlay,
    applyLidarScanResult,
    triggerSimulatedScan,
    confirmDispatch,
    clearScan,
  };
}

export type LidarScanUiController = ReturnType<typeof useLidarScanUi>;
