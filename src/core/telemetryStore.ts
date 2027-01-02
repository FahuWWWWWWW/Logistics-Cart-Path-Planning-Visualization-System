import { useSyncExternalStore } from 'react';
import {
  FsmState,
  HardwareDiagState,
  LidarCalibData,
  RcControlMode,
  RcStateData,
  ScaraState,
  TelemetryState,
  WorldPoint,
} from '../types';
import { dist2d } from './coords';
import { appendDiagSample, DiagSamplePoint } from './hardwareDiagnostics';
import { ScaraTelemetryFilter } from './scaraTelemetryFilter';
import type { VisionHealthResponse } from './visionClient';

export interface VisionBridgeSnapshot {
  online: boolean;
  health: VisionHealthResponse | null;
  updatedAtMs: number;
}

const INITIAL_VISION_SNAPSHOT: VisionBridgeSnapshot = {
  online: false,
  health: null,
  updatedAtMs: 0,
};

export interface RcAuthoritySnapshot {
  online: boolean;
  mode: RcControlMode;
}

const INITIAL_RC_AUTHORITY: RcAuthoritySnapshot = {
  online: false,
  mode: 'AUTO',
};

export const INITIAL_TELEMETRY: TelemetryState = {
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
  rcOnline: false,
  rcMode: 'AUTO',
};

type Listener = () => void;

class SubscribableCell<T> {
  private value: T;
  private listeners = new Set<Listener>();

  constructor(initial: T) {
    this.value = initial;
  }

  get = (): T => this.value;

  set(next: T): void {
    if (Object.is(this.value, next)) return;
    this.value = next;
    for (const l of this.listeners) {
      l();
    }
  }

  update(fn: (prev: T) => T): void {
    this.set(fn(this.value));
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

/**
 * 高频实时状态外部订阅源（基于 React 18 useSyncExternalStore，0 外部依赖）
 * - 10Hz TELEMETRY 到达时只刷新真正订阅了对应切片的组件，彻底消除顶层 App 全树重渲染
 * - 同时承接 Phase 3/4 草案帧（SCARA_STATE / FSM_STATE / HW_DIAG）
 */
class TelemetryStore {
  readonly telemetryCell = new SubscribableCell<TelemetryState>(INITIAL_TELEMETRY);
  readonly trailCell = new SubscribableCell<WorldPoint[]>([]);
  readonly scaraCell = new SubscribableCell<ScaraState | null>(null);
  readonly scaraGlitchCountCell = new SubscribableCell<number>(0);
  private scaraFilter = new ScaraTelemetryFilter();
  readonly fsmCell = new SubscribableCell<FsmState | null>(null);
  readonly hwDiagCell = new SubscribableCell<HardwareDiagState | null>(null);
  readonly diagHistoryCell = new SubscribableCell<DiagSamplePoint[]>([]);
  readonly rcStateCell = new SubscribableCell<RcStateData | null>(null);
  readonly lidarCalibCell = new SubscribableCell<LidarCalibData | null>(null);
  /** 仅在遥控器在线/接管模式真正变化时通知订阅者，彻底隔离 10Hz 遥测重渲染 */
  readonly rcAuthorityCell = new SubscribableCell<RcAuthoritySnapshot>(INITIAL_RC_AUTHORITY);
  /** 视觉 ↔ SCARA 跨工作台共享实时识别快照（目标偏差 mm / 转盘 ω·ETA / 低位 Δθ） */
  readonly visionSnapshotCell = new SubscribableCell<VisionBridgeSnapshot>(INITIAL_VISION_SNAPSHOT);

  setVisionSnapshot(next: { online: boolean; health: VisionHealthResponse | null }): void {
    const prev = this.visionSnapshotCell.get();
    if (prev.online === next.online && prev.health === next.health) return;
    this.visionSnapshotCell.set({
      online: next.online,
      health: next.health,
      updatedAtMs: Date.now(),
    });
  }

  private syncRcAuthority(online: boolean, mode: RcControlMode): void {
    const prev = this.rcAuthorityCell.get();
    if (prev.online === online && prev.mode === mode) return;
    this.rcAuthorityCell.set({ online, mode });
  }

  setTelemetry(next: TelemetryState): void {
    this.telemetryCell.set(next);
    this.syncRcAuthority(next.rcOnline, next.rcMode);
  }

  patchTelemetry(fn: (prev: TelemetryState) => TelemetryState): void {
    this.telemetryCell.update(fn);
  }

  appendTrailPoint(x: number, y: number): void {
    this.trailCell.update((prev) => {
      const last = prev[prev.length - 1];
      if (last && dist2d(last.x, last.y, x, y) < 0.012) return prev;
      return [...prev.slice(-499), { x, y }];
    });
  }

  clearTrail(): void {
    this.trailCell.set([]);
  }

  recordScaraMalformedGlitch(): void {
    const count = this.scaraFilter.recordMalformedGlitch();
    this.scaraGlitchCountCell.set(count);
  }

  setScaraState(next: ScaraState | null): void {
    if (next === null) {
      this.scaraFilter.reset();
      this.scaraGlitchCountCell.set(0);
      this.scaraCell.set(null);
      return;
    }
    const res = this.scaraFilter.ingest(next);
    if (res.glitchDelta > 0) {
      this.scaraGlitchCountCell.set(this.scaraFilter.getGlitchCount());
    }
    if (res.state !== null) {
      this.scaraCell.set(res.state);
    }
  }

  setFsmState(next: FsmState | null): void {
    this.fsmCell.set(next);
  }

  setHardwareDiag(next: HardwareDiagState | null): void {
    this.hwDiagCell.set(next);
    if (next) {
      this.diagHistoryCell.update((prev) =>
        appendDiagSample(prev, {
          ts: next.updatedAtMs,
          battV: next.battV,
          imuTempC: next.imuTempC,
          armTempC: next.armTempC,
          wheelRpm: [...next.wheelRpm] as [number, number, number, number],
          wheelCurrMa: [...next.wheelCurrMa] as [number, number, number, number],
        })
      );
    }
  }

  clearDiagHistory(): void {
    this.diagHistoryCell.set([]);
  }

  setRcState(next: RcStateData | null): void {
    this.rcStateCell.set(next);
    if (next) {
      this.syncRcAuthority(next.online, next.mode);
    }
  }

  setLidarCalib(next: LidarCalibData | null): void {
    this.lidarCalibCell.set(next);
  }

  resetOnDisconnect(): void {
    this.telemetryCell.set(INITIAL_TELEMETRY);
    this.scaraFilter.reset();
    this.scaraGlitchCountCell.set(0);
    this.scaraCell.set(null);
    this.fsmCell.set(null);
    this.hwDiagCell.set(null);
    this.diagHistoryCell.set([]);
    this.rcStateCell.set(null);
    this.lidarCalibCell.set(null);
    this.rcAuthorityCell.set(INITIAL_RC_AUTHORITY);
  }
}

export const telemetryStore = new TelemetryStore();

export function useTelemetrySnapshot(): TelemetryState {
  return useSyncExternalStore(
    telemetryStore.telemetryCell.subscribe,
    telemetryStore.telemetryCell.get,
    telemetryStore.telemetryCell.get
  );
}

export function useTelemetryTrail(): WorldPoint[] {
  return useSyncExternalStore(
    telemetryStore.trailCell.subscribe,
    telemetryStore.trailCell.get,
    telemetryStore.trailCell.get
  );
}

export function useScaraState(): ScaraState | null {
  return useSyncExternalStore(
    telemetryStore.scaraCell.subscribe,
    telemetryStore.scaraCell.get,
    telemetryStore.scaraCell.get
  );
}

export function useScaraGlitchCount(): number {
  return useSyncExternalStore(
    telemetryStore.scaraGlitchCountCell.subscribe,
    telemetryStore.scaraGlitchCountCell.get,
    telemetryStore.scaraGlitchCountCell.get
  );
}

export function useFsmState(): FsmState | null {
  return useSyncExternalStore(
    telemetryStore.fsmCell.subscribe,
    telemetryStore.fsmCell.get,
    telemetryStore.fsmCell.get
  );
}

export function useHardwareDiag(): HardwareDiagState | null {
  return useSyncExternalStore(
    telemetryStore.hwDiagCell.subscribe,
    telemetryStore.hwDiagCell.get,
    telemetryStore.hwDiagCell.get
  );
}

export function useDiagHistory(): DiagSamplePoint[] {
  return useSyncExternalStore(
    telemetryStore.diagHistoryCell.subscribe,
    telemetryStore.diagHistoryCell.get,
    telemetryStore.diagHistoryCell.get
  );
}

export function useRcState(): RcStateData | null {
  return useSyncExternalStore(
    telemetryStore.rcStateCell.subscribe,
    telemetryStore.rcStateCell.get,
    telemetryStore.rcStateCell.get
  );
}

export function useRcAuthority(): RcAuthoritySnapshot {
  return useSyncExternalStore(
    telemetryStore.rcAuthorityCell.subscribe,
    telemetryStore.rcAuthorityCell.get,
    telemetryStore.rcAuthorityCell.get
  );
}

export function useVisionSnapshot(): VisionBridgeSnapshot {
  return useSyncExternalStore(
    telemetryStore.visionSnapshotCell.subscribe,
    telemetryStore.visionSnapshotCell.get,
    telemetryStore.visionSnapshotCell.get
  );
}

export function useLidarCalib(): LidarCalibData | null {
  return useSyncExternalStore(
    telemetryStore.lidarCalibCell.subscribe,
    telemetryStore.lidarCalibCell.get,
    telemetryStore.lidarCalibCell.get
  );
}
