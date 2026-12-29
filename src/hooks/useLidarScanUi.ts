import { useCallback, useEffect, useState } from 'react';
import { DynamicObstacle, LidarCalibData, ParkingId, TopoEdgeId } from '../types';
import {
  CyqmLidarScanPayload,
  mapCyqmScanToField,
  MappedLidarScanResult,
} from '../core/cyqmLidar';

export type LidarDispatchMode = 'auto' | 'confirm';

export type LidarDispatchOutcome = 'sent' | 'blocked' | 'offline';

export type LidarUiStage =
  | 'idle'
  | 'extending'
  | 'scanning'
  | 'calibrating'
  | 'wait_confirm'
  | 'auto_sent'
  | 'fallback';

export interface LidarCanvasOverlay {
  stage: LidarUiStage;
  /** 0..1 扇形扫描波相位（真机扫描上报 frameCount 时自动推进） */
  sweepPhase: number;
  /** 0..14 当前已扫圈数 */
  frameCount: number;
  /** 是否在主画布上叠加 5×5 真实赛场蛇形格编号参考图层 (550/450/400/450/550mm) */
  showGrid5x5: boolean;
  /** 最新映射后的雷达障碍明细（用于在画布钉出 #格号 + 置信度靶标） */
  lastScan: MappedLidarScanResult | null;
}

interface UseLidarScanUiOptions {
  startParking: ParkingId;
  /** H7 串口是否在线：断连时自动解锁卡在 extending/scanning/calibrating 的状态，避免重连后维护按钮灰掉锁死 */
  isSerialConnected?: boolean;
  /** 将雷达映射出的阻断走廊与障碍点原子写入当前路线组并触发 8 段自动重规划 */
  onApplyObstacles: (blockedEdges: TopoEdgeId[], obstacles: DynamicObstacle[]) => void;
  /** 清空当前地图障碍并复原 8 段路线 */
  onClearObstacles: () => void;
  /** 赛场自动放行或调试人工确认后的下发回调；返回实际派发结果避免被门禁拦截或离线时误标绿灯 */
  onDispatchPlannedRoute?: (
    scan: MappedLidarScanResult,
    mode: LidarDispatchMode
  ) => LidarDispatchOutcome | void;
  onNotify?: (msg: string, level?: 'info' | 'success' | 'warning' | 'error') => void;
}

const LIDAR_MODE_STORAGE_KEY = 'gc2027_lidar_dispatch_mode_v1';

/**
 * 启停区 CYQM 雷达扫障纯前端状态机 Hook（无假模拟，专为真机协议预留单入口）
 * - 新对话接通串口帧后，仅需调用 updateLidarProgress() 与 applyLidarScanResult(payload) 即可零改造联动地图与卡片
 */
export function useLidarScanUi({
  startParking,
  isSerialConnected = true,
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
  const [showGrid5x5, setShowGrid5x5] = useState(false);
  const [lastScan, setLastScan] = useState<MappedLidarScanResult | null>(null);
  const [calibInfo, setCalibInfo] = useState<LidarCalibData | null>(null);

  // 串口断开时自动解除雷达忙碌/校准锁，杜绝断连重连后「伸出/收回/校准」4 键全灰卡死
  useEffect(() => {
    if (isSerialConnected) return;
    setStage((prev) =>
      prev === 'extending' || prev === 'scanning' || prev === 'calibrating' ? 'idle' : prev
    );
  }, [isSerialConnected]);

  const setMode = useCallback((next: LidarDispatchMode) => {
    setModeState(next);
    try {
      localStorage.setItem(LIDAR_MODE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  /** 真机 LIDAR_STATUS 进度入口：实时驱动 5 步微流程条与主地图扫描扇波 */
  const updateLidarProgress = useCallback((nextStage: LidarUiStage, nextFrameCount = 0) => {
    setStage(nextStage);
    setFrameCount(Math.max(0, Math.min(14, Math.round(nextFrameCount))));
  }, []);

  /**
   * 唯一真机扫障结果接入点：
   * 接收 H7 上报的 LIDAR_SCAN 帧，按 2027 真实 550/450/400 赛场地图坐标优先映射、重算 8 段路径并按模式分流
   */
  const applyLidarScanResult = useCallback(
    (payload: CyqmLidarScanPayload) => {
      const mapped = mapCyqmScanToField(payload, startParking);
      setLastScan(mapped);
      setFrameCount(14);

      if (!payload.ok || !mapped.topologyConnected) {
        setStage('fallback');
        onNotify?.(mapped.warning ?? '雷达扫障异常，已切换兜底默认路线', 'warning');
        return mapped;
      }

      onApplyObstacles(mapped.blockedEdges, mapped.obstacles);

      const edgeText = mapped.blockedEdges.length > 0 ? mapped.blockedEdges.join(' / ') : '无障碍';
      if (mode === 'auto') {
        const outcome = onDispatchPlannedRoute?.(mapped, 'auto') ?? 'sent';
        if (outcome === 'sent') {
          setStage('auto_sent');
          onNotify?.(
            `CYQM 扫障锁果 [${edgeText}] → 已通过 0 碰撞校验并 RAM 放行`,
            'success'
          );
        } else if (outcome === 'blocked') {
          setStage('fallback');
        } else {
          setStage('wait_confirm');
        }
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

  /** 调试确认模式下，人工核对完避障路径后点击「确认下发 RAM 路线并放行」 */
  const confirmDispatch = useCallback(() => {
    if (!lastScan) return;
    const outcome = onDispatchPlannedRoute?.(lastScan, 'confirm') ?? 'sent';
    if (outcome === 'sent') {
      setStage('auto_sent');
      onNotify?.(
        `已确认 CYQM 避障路线（阻断 ${lastScan.blockedEdges.join(' / ') || '无'}），已发起 RAM 极速放行`,
        'success'
      );
    } else if (outcome === 'blocked') {
      setStage('fallback');
    } else {
      setStage('wait_confirm');
    }
  }, [lastScan, onDispatchPlannedRoute, onNotify]);

  /** 接收 H7 回报的 LIDAR_CALIB（免拔线两点校准结果或雷达状态查询回报） */
  const updateLidarCalib = useCallback(
    (calib: LidarCalibData) => {
      setCalibInfo(calib);
      setStage((prev) => (prev === 'calibrating' ? 'idle' : prev));
      if (calib.calibZone > 0) {
        if (calib.ok) {
          onNotify?.(
            `CYQM P${calib.calibZone} 两点校准已保存（残差 ${calib.residualMm}mm · 柱距差 ${calib.pairErrMm}mm · FW ${calib.fw || '--'}）`,
            'success'
          );
        } else {
          onNotify?.(
            `CYQM P${calib.calibZone} 两点校准失败：${calib.msg || '未知错误'}`,
            'error'
          );
        }
      } else if (!calib.online) {
        onNotify?.(`CYQM 雷达离线：${calib.msg || '请检查 USART10 接线与 5V 供电'}`, 'warning');
      }
    },
    [onNotify]
  );

  /** 清空雷达扫障结果并复原干净无障地图 */
  const clearScan = useCallback(() => {
    setStage('idle');
    setFrameCount(0);
    setLastScan(null);
    onClearObstacles();
    onNotify?.('已清空雷达障碍与扫障记录，路径已恢复无障基准', 'info');
  }, [onClearObstacles, onNotify]);

  const overlay: LidarCanvasOverlay = {
    stage,
    sweepPhase: frameCount / 14,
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
    calibInfo,
    overlay,
    updateLidarProgress,
    updateLidarCalib,
    applyLidarScanResult,
    confirmDispatch,
    clearScan,
  };
}

export type LidarScanUiController = ReturnType<typeof useLidarScanUi>;
