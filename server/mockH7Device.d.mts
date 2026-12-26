export const MOCK_H7_PORT_PATH: string;

export interface MockFaultPatch {
  dropAck?: boolean;
  latencyMs?: number;
  lowBattery?: boolean;
  corruptNextFrame?: boolean;
  overTemp?: boolean;
  stallWheel?: boolean;
  disconnectNow?: boolean;
}

export interface MockDeviceStateSnapshot {
  running: boolean;
  pose: { x: number; y: number; yawDeg: number };
  matchPhase: number;
  busVoltage: number;
  picked: number;
  placed: number;
  activeRouteIdx: number;
  lastTaskCode: { code: string; groups: number[]; digits: number[][]; ts: number } | null;
  lastArmOffset: { found: boolean; dx_mm: number; dy_mm: number; ts: number } | null;
  hasFlashRoute: boolean;
  flashRouteName: string | null;
  flashSegCount: number;
  blackboxValid: boolean;
  blackboxSegCount: number;
  scara: Record<string, unknown>;
  fsm: Record<string, unknown>;
  faults: {
    dropAck: boolean;
    latencyMs: number;
    lowBattery: boolean;
    corruptNextFrame: boolean;
    overTemp?: boolean;
    stallWheel?: boolean;
  };
}

export class MockH7Device {
  constructor(options?: {
    onEmitLine?: (line: string) => void;
    onDisconnect?: (reason: string) => void;
    telemetryIntervalMs?: number;
    speedScale?: number;
  });
  reset(): void;
  start(): void;
  stop(): void;
  tick(dtSec?: number): void;
  emitTelemetry(): void;
  handleTxLine(rawLine: string): void;
  getState(): MockDeviceStateSnapshot;
  setFaults(patch?: MockFaultPatch): MockDeviceStateSnapshot;
}
