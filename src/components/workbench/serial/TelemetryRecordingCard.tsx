import React from 'react';
import { CircleDot, Download, FileText, FolderOpen, Square, Trash2 } from 'lucide-react';
import { TelemetryAnalysisReport } from '../../../core/telemetryAnalysis';
import { useComm } from '../../../contexts/CommContext';

interface TelemetryRecordingCardProps {
  telemetryAnalysis: TelemetryAnalysisReport | null;
  onImportRecordingClick: () => void;
  onExportAnalysisReport: () => void;
  onSelectSegment: (segIdx: number) => void;
}

/**
 * 05 · 实车遥测录包与空间 CTE 误差复盘卡片
 */
export const TelemetryRecordingCard: React.FC<TelemetryRecordingCardProps> = ({
  telemetryAnalysis,
  onImportRecordingClick,
  onExportAnalysisReport,
  onSelectSegment,
}) => {
  const { serial } = useComm();
  const {
    isConnected,
    autoRecord,
    setAutoRecord,
    isRecording,
    recordingFrameCount,
    startRecording,
    stopRecording,
    clearRecording,
    exportRecordingJson,
  } = serial;

  return (
    <div className="wb-card hud-corners p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="ef-tag">05</span>
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            实车录包与误差复盘
          </span>
        </div>
        {isRecording ? (
          <span className="wb-badge wb-badge-danger font-mono-num tabular-nums min-w-[92px] justify-center whitespace-nowrap shrink-0">
            <span className="w-1.5 h-1.5 rounded-full hud-pulse-dot shrink-0" style={{ backgroundColor: 'var(--danger)' }} />
            <span>REC · {recordingFrameCount}帧</span>
          </span>
        ) : telemetryAnalysis ? (
          <span
            className="wb-badge wb-badge-cyan font-mono-num tabular-nums whitespace-nowrap shrink-0"
            title={`实测纯动 ${telemetryAnalysis.movingDurationS.toFixed(1)}s · 含停留总时 ${telemetryAnalysis.durationS.toFixed(1)}s · 仿真纯动 ${telemetryAnalysis.simTotalTravelTimeS.toFixed(1)}s`}
          >
            {telemetryAnalysis.frameCount}帧 · 纯动 {telemetryAnalysis.movingDurationS.toFixed(1)}s
          </span>
        ) : (
          <span className="text-[10px] font-mono-num whitespace-nowrap shrink-0" style={{ color: 'var(--text-muted)' }}>
            10Hz CTE 量化
          </span>
        )}
      </div>

      <label
        className="flex items-center justify-between px-2.5 py-1.5 rounded-[4px] border cursor-pointer text-[11px]"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
      >
        <span>进入运行态 (RUNNING) 自动录包</span>
        <input
          type="checkbox"
          checked={autoRecord}
          onChange={(e) => setAutoRecord(e.target.checked)}
          className="accent-[var(--accent)]"
        />
      </label>

      <div className="grid grid-cols-2 gap-1.5">
        {isRecording ? (
          <button onClick={() => stopRecording()} className="wb-btn wb-btn-danger">
            <Square className="w-3.5 h-3.5" />
            <span>停止并生成分析</span>
          </button>
        ) : (
          <button onClick={() => startRecording(false)} disabled={!isConnected} className="wb-btn wb-btn-primary">
            <CircleDot className="w-3.5 h-3.5" />
            <span>手动开始录包</span>
          </button>
        )}
        <button onClick={onImportRecordingClick} className="wb-btn">
          <FolderOpen className="w-3.5 h-3.5" />
          <span>导入录包复盘</span>
        </button>
      </div>

      {telemetryAnalysis && (
        <div className="space-y-2.5 pt-1">
          <div className="grid grid-cols-2 gap-1.5 font-mono-num">
            <div
              className="p-2 rounded-[4px] border"
              style={{
                backgroundColor:
                  telemetryAnalysis.maxCteMm > 35
                    ? 'var(--danger-soft)'
                    : telemetryAnalysis.maxCteMm >= 15
                      ? 'var(--warning-soft)'
                      : 'var(--success-soft)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                最大横向 CTE
              </div>
              <div
                className="text-sm font-bold"
                style={{
                  color:
                    telemetryAnalysis.maxCteMm > 35
                      ? 'var(--danger)'
                      : telemetryAnalysis.maxCteMm >= 15
                        ? 'var(--warning)'
                        : 'var(--success)',
                }}
              >
                {telemetryAnalysis.maxCteMm.toFixed(1)} mm
              </div>
            </div>

            <div
              className="p-2 rounded-[4px] border"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                RMS 均方根偏移
              </div>
              <div className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                {telemetryAnalysis.rmsCteMm.toFixed(1)} mm
              </div>
            </div>

            <div
              className="p-2 rounded-[4px] border"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              title={
                telemetryAnalysis.pivotSkippedYawFrames > 0
                  ? `已自动滤除 ${telemetryAnalysis.pivotSkippedYawFrames} 帧原地 Pivot 180° 甩头过渡帧，避免巡航航向差假警报`
                  : '全段巡航最大 / RMS 航向误差'
              }
            >
              <div className="text-[10px] font-sans flex items-center justify-between gap-1" style={{ color: 'var(--text-muted)' }}>
                <span>最大 / RMS 航向差</span>
                {telemetryAnalysis.pivotSkippedYawFrames > 0 && (
                  <span
                    className="font-mono-num text-[9px] px-1 rounded-[3px]"
                    style={{ backgroundColor: 'var(--cyan-soft)', color: 'var(--cyan)' }}
                  >
                    滤{telemetryAnalysis.pivotSkippedYawFrames}甩头
                  </span>
                )}
              </div>
              <div className="text-xs font-bold mt-0.5" style={{ color: 'var(--cyan)' }}>
                {telemetryAnalysis.maxAbsYawErrDeg.toFixed(1)}° / {telemetryAnalysis.rmsYawErrDeg.toFixed(1)}°
              </div>
            </div>

            <div
              className="p-2 rounded-[4px] border"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              title={`实测纯动 ${telemetryAnalysis.movingDurationS.toFixed(2)}s（剔除停留与静置） · 含停留总时 ${telemetryAnalysis.durationS.toFixed(1)}s · 仿真纯动 ${telemetryAnalysis.simTotalTravelTimeS.toFixed(2)}s`}
            >
              <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                纯动 / 仿真（总时）
              </div>
              <div className="text-xs font-bold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                <span style={{ color: 'var(--success)' }}>{telemetryAnalysis.movingDurationS.toFixed(1)}s</span>
                <span style={{ color: 'var(--text-muted)' }}> / </span>
                <span>{telemetryAnalysis.simTotalTravelTimeS.toFixed(1)}s</span>
                <span className="text-[9.5px] font-normal ml-1" style={{ color: 'var(--text-muted)' }}>
                  ({telemetryAnalysis.durationS.toFixed(0)}s)
                </span>
              </div>
            </div>
          </div>

          {telemetryAnalysis.perSegment.length > 0 && (
            <div
              className="rounded-[4px] border overflow-hidden"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            >
              <div
                className="grid grid-cols-[36px_1fr_48px_72px] px-2 py-1 text-[10px] font-mono-num border-b"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
              >
                <span>段号</span>
                <span>Max / RMS</span>
                <span className="text-right">航向差</span>
                <span className="text-right">纯动/总</span>
              </div>
              <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {telemetryAnalysis.perSegment.map((seg) => {
                  const cteColor =
                    seg.maxCteMm > 35 ? 'var(--danger)' : seg.maxCteMm >= 15 ? 'var(--warning)' : 'var(--success)';
                  return (
                    <button
                      key={seg.segIdx}
                      onClick={() => onSelectSegment(seg.segIdx)}
                      className="w-full grid grid-cols-[36px_1fr_48px_72px] px-2 py-1.5 text-[10px] font-mono-num text-left transition-colors hover:bg-[var(--bg-hover)] cursor-pointer"
                      title={`点击定位到段 ${seg.segIdx + 1}: ${seg.segName} · 实测纯动 ${seg.movingDurationS.toFixed(2)}s / 含停留 ${seg.actualDurationS.toFixed(1)}s / 仿真纯动 ${seg.simTravelTimeS.toFixed(2)}s`}
                    >
                      <span className="font-bold" style={{ color: 'var(--accent)' }}>
                        S{seg.segIdx + 1}
                      </span>
                      <span style={{ color: cteColor }}>
                        {seg.maxCteMm.toFixed(0)} / {seg.rmsCteMm.toFixed(0)}mm
                      </span>
                      <span className="text-right" style={{ color: 'var(--cyan)' }}>
                        {seg.maxAbsYawErrDeg.toFixed(1)}°
                      </span>
                      <span className="text-right" style={{ color: 'var(--text-secondary)' }}>
                        <strong style={{ color: 'var(--text-primary)' }}>{seg.movingDurationS.toFixed(1)}</strong>
                        <span style={{ color: 'var(--text-muted)' }}>/{seg.actualDurationS.toFixed(0)}s</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-1.5">
            <button onClick={exportRecordingJson} className="wb-btn text-[11px]" title="导出原始 .telemetry.json 录包">
              <Download className="w-3 h-3" />
              <span>录包</span>
            </button>
            <button onClick={onExportAnalysisReport} className="wb-btn text-[11px]" title="导出 Markdown 复盘分析报告">
              <FileText className="w-3 h-3" />
              <span>报告.md</span>
            </button>
            <button onClick={clearRecording} className="wb-btn text-[11px]" style={{ color: 'var(--danger)' }}>
              <Trash2 className="w-3 h-3" />
              <span>清空</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
