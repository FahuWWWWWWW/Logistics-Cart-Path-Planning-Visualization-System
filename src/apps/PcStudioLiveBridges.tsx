import React from 'react';
import { useTelemetrySnapshot, useTelemetryTrail } from '../core/telemetryStore';
import TopBar from '../components/layout/TopBar';
import FieldCanvas from '../components/canvas/FieldCanvas';
import {
  AttitudeCompactChip,
  MonitorSidePanel,
  MonitorTopBar,
} from '../components/canvas/HudOverlays';
import PreflightCompareModal from '../components/modals/PreflightCompareModal';

/**
 * 局部订阅 10Hz 遥测的桥接组件集合
 * 从 PcStudioApp.tsx 无损抽出，彻底隔离高频 TELEMETRY 渲染抖动
 */
export const LiveTopBarBridge: React.FC<
  Omit<React.ComponentProps<typeof TopBar>, 'telemetry'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  return <TopBar {...props} telemetry={telemetry} />;
};

export const LiveMonitorTopBarBridge: React.FC<
  Omit<React.ComponentProps<typeof MonitorTopBar>, 'telemetry'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  return <MonitorTopBar {...props} telemetry={telemetry} />;
};

export const LiveFieldCanvasBridge: React.FC<
  Omit<React.ComponentProps<typeof FieldCanvas>, 'telemetry' | 'telemetryTrail'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  const telemetryTrail = useTelemetryTrail();
  return <FieldCanvas {...props} telemetry={telemetry} telemetryTrail={telemetryTrail} />;
};

export const LiveAttitudeBridge: React.FC<
  Omit<React.ComponentProps<typeof AttitudeCompactChip>, 'telemetry'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  return <AttitudeCompactChip {...props} telemetry={telemetry} />;
};

export const LiveMonitorSideBridge: React.FC<
  Omit<React.ComponentProps<typeof MonitorSidePanel>, 'telemetry'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  return <MonitorSidePanel {...props} telemetry={telemetry} />;
};

export const LivePreflightModalBridge: React.FC<
  Omit<React.ComponentProps<typeof PreflightCompareModal>, 'telemetry'>
> = (props) => {
  const telemetry = useTelemetrySnapshot();
  return <PreflightCompareModal {...props} telemetry={telemetry} />;
};
