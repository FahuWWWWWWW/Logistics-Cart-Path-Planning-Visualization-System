import React from 'react';
import { RouteSegmentConfig } from '../../types';
import { TelemetryAnalysisReport } from '../../core/telemetryAnalysis';
import { LidarScanUiController } from '../../hooks/useLidarScanUi';
import SectionErrorBoundary from '../SectionErrorBoundary';
import { SerialConnectionCard } from './serial/SerialConnectionCard';
import { QrSerialCard } from './serial/QrSerialCard';
import { TelemetryOverviewCard } from './serial/TelemetryOverviewCard';
import { ManualControlCard } from './serial/ManualControlCard';
import { LidarScanCard } from './serial/LidarScanCard';
import { RouteDispatchCard } from './serial/RouteDispatchCard';
import { TelemetryRecordingCard } from './serial/TelemetryRecordingCard';

export interface SerialTelemetryTabProps {
  isFlashDirty?: boolean;
  hasAnyFlashRoute?: boolean;
  telemetryAnalysis: TelemetryAnalysisReport | null;
  lidar: LidarScanUiController;
  onSendSingleSegment: (seg: RouteSegmentConfig) => void;
  onStartSequentialRace: (startIdx?: number) => void;
  onSaveRouteToFlash: () => void;
  onClearFlashRoute: () => void;
  onCopyBlackboxMarkdown: (md: string) => void;
  onOpenBlackboxCalibration: () => void;
  onImportRecordingClick: () => void;
  onExportAnalysisReport: () => void;
  onSelectSegment: (segIdx: number) => void;
}

/**
 * 实车联调工作台容器：
 * 彻底告别 1442 行与 70+ props，拆分为 5 张独立消费 Context 与 telemetryStore 的隔离子卡片
 */
const SerialTelemetryTab: React.FC<SerialTelemetryTabProps> = ({
  isFlashDirty = false,
  hasAnyFlashRoute = false,
  telemetryAnalysis,
  lidar,
  onSendSingleSegment,
  onStartSequentialRace,
  onSaveRouteToFlash,
  onClearFlashRoute,
  onCopyBlackboxMarkdown,
  onOpenBlackboxCalibration,
  onImportRecordingClick,
  onExportAnalysisReport,
  onSelectSegment,
}) => {
  return (
    <div className="space-y-3 text-xs">
      <SectionErrorBoundary name="H7 通信链路" compact>
        <SerialConnectionCard />
      </SectionErrorBoundary>

      <SectionErrorBoundary name="二维码第二串口" compact>
        <QrSerialCard />
      </SectionErrorBoundary>

      <SectionErrorBoundary name="实时遥测" compact>
        <TelemetryOverviewCard />
      </SectionErrorBoundary>

      <SectionErrorBoundary name="键盘遥控与 SBUS 监视" compact>
        <ManualControlCard />
      </SectionErrorBoundary>

      <SectionErrorBoundary name="启停区 CYQM 雷达扫障" compact>
        <LidarScanCard lidar={lidar} />
      </SectionErrorBoundary>

      <SectionErrorBoundary name="路径下发与黑匣子" compact>
        <RouteDispatchCard
          isFlashDirty={isFlashDirty}
          hasAnyFlashRoute={hasAnyFlashRoute}
          onSendSingleSegment={onSendSingleSegment}
          onStartSequentialRace={onStartSequentialRace}
          onSaveRouteToFlash={onSaveRouteToFlash}
          onClearFlashRoute={onClearFlashRoute}
          onCopyBlackboxMarkdown={onCopyBlackboxMarkdown}
          onOpenBlackboxCalibration={onOpenBlackboxCalibration}
          onSelectSegment={onSelectSegment}
        />
      </SectionErrorBoundary>

      <SectionErrorBoundary name="实车录包复盘" compact>
        <TelemetryRecordingCard
          telemetryAnalysis={telemetryAnalysis}
          onImportRecordingClick={onImportRecordingClick}
          onExportAnalysisReport={onExportAnalysisReport}
          onSelectSegment={onSelectSegment}
        />
      </SectionErrorBoundary>
    </div>
  );
};

export default SerialTelemetryTab;
