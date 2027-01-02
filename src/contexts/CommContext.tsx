import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ParkingId, WorkbenchRole } from '../types';
import { getDefaultVisionBaseUrl } from '../core/visionClient';
import { matchSessionRecorder } from '../core/sessionRecorder';
import { parseTaskCode } from '../utils/taskCode';
import { useTaskCodeState } from '../hooks/useTaskCodeState';
import { useRaceStats } from '../hooks/useRaceStats';
import { useSerialSession } from '../hooks/useSerialSession';
import { useQrScannerSession } from '../hooks/useQrScannerSession';
import { useAppToast } from './AppToastContext';

export interface CommContextValue {
  serial: ReturnType<typeof useSerialSession>;
  qrScanner: ReturnType<typeof useQrScannerSession>;
  taskCode: string;
  taskInfo: ReturnType<typeof useTaskCodeState>['taskInfo'];
  handleTaskCodeChange: (code: string) => void;
  clearTaskCode: () => void;
  stats: ReturnType<typeof useRaceStats>['stats'];
  setStats: ReturnType<typeof useRaceStats>['setStats'];
  resetStats: () => void;
  visionUrl: string;
  setVisionUrl: (url: string) => void;
  /** 一键重置本轮联调现场（清尾迹/录包/计分/任务码 + 复位下位机或 MOCK，不碰已编辑路线与 Flash） */
  resetLiveSession: (opts?: { sendEstopFirst?: boolean }) => Promise<void>;
}

const CommContext = createContext<CommContextValue | null>(null);

export const CommProvider: React.FC<{
  startParking?: ParkingId;
  workbenchRole?: WorkbenchRole;
  children: React.ReactNode;
}> = ({ startParking = 'parking1', workbenchRole = 'pc', children }) => {
  const { pushToast } = useAppToast();
  const { taskCode, taskInfo, handleTaskCodeChange } = useTaskCodeState();
  const { stats, setStats } = useRaceStats();
  const [visionUrl, setVisionUrl] = useState<string>(() => getDefaultVisionBaseUrl());

  const resetStats = useCallback(() => {
    setStats({
      grabCount: 0,
      placeCount: 0,
      ringScore: 0,
      total: 0,
      timeStart: 0,
      timeEnd: 0,
      grabRecords: [],
      placeRecords: [],
    });
  }, [setStats]);

  const clearTaskCode = useCallback(() => {
    handleTaskCodeChange('');
  }, [handleTaskCodeChange]);

  const serial = useSerialSession({
    startParking,
    workbenchRole,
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

  const qrScanner = useQrScannerSession({
    bridgeUrl: serial.bridgeUrl,
    onTaskCodeScanned: (code) => {
      handleTaskCodeChange(code);
      pushToast(`二维码串口识别任务码: ${code}`, 'success');
    },
    onWebSerialFallbackForward: (scan) => {
      if (serial.isConnected && (serial.transportMode === 'webserial' || serial.transportMode === 'local-mock')) {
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

  const resetLiveSession = useCallback(
    async (opts?: { sendEstopFirst?: boolean }) => {
      serial.stopSequentialRace('已重置本轮联调现场');
      serial.clearTrail();
      serial.clearRecording();
      resetStats();
      clearTaskCode();

      if (serial.isConnected) {
        try {
          if (opts?.sendEstopFirst) {
            await serial.client.sendEmergencyStop();
          }
          if (serial.isMockSession) {
            await serial.resetMockDevice();
          } else {
            await serial.client.sendReset();
          }
        } catch (err: any) {
          pushToast(`现场已清理，但下位机 RESET 失败: ${err?.message ?? err}`, 'warning');
          return;
        }
      }

      pushToast('已重置本轮联调现场（尾迹/录包/计分/任务码已清空，已编辑路线未改动）', 'success');
    },
    [serial, resetStats, clearTaskCode, pushToast]
  );

  // 全局后台挂载整圈赛程黑匣子录制器（切页不丢帧，零侵入 10Hz 遥测渲染）
  useEffect(() => matchSessionRecorder.attachToTelemetryStore(), []);

  useEffect(() => {
    if (serial.lastAck && !serial.lastAck.ok) {
      matchSessionRecorder.recordAck(serial.lastAck);
    }
  }, [serial.lastAck]);

  const value = useMemo<CommContextValue>(
    () => ({
      serial,
      qrScanner,
      taskCode,
      taskInfo,
      handleTaskCodeChange,
      clearTaskCode,
      stats,
      setStats,
      resetStats,
      visionUrl,
      setVisionUrl,
      resetLiveSession,
    }),
    [
      serial,
      qrScanner,
      taskCode,
      taskInfo,
      handleTaskCodeChange,
      clearTaskCode,
      stats,
      setStats,
      resetStats,
      visionUrl,
      resetLiveSession,
    ]
  );

  return <CommContext.Provider value={value}>{children}</CommContext.Provider>;
};

export function useComm(): CommContextValue {
  const ctx = useContext(CommContext);
  if (!ctx) {
    throw new Error('useComm 必须在 CommProvider 内部调用');
  }
  return ctx;
}
