import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Crosshair, Database, HardDriveDownload, Ruler, X } from 'lucide-react';
import {
  BlackboxReport,
  RouteSegmentConfig,
  StationOffsetMm,
  StationOffsetsMap,
  TunableStationId,
} from '../../types';
import {
  buildStationCalibrationPreview,
  RulerMeasurementsMap,
} from '../../core/blackboxCalibration';

interface BlackboxCalibrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  blackbox: BlackboxReport | null;
  segments: RouteSegmentConfig[];
  currentOffsets: StationOffsetsMap;
  isSerialConnected: boolean;
  flashSyncing: boolean;
  onApplyOffsets: (
    updates: Partial<Record<TunableStationId, StationOffsetMm>>,
    alsoSaveToFlash: boolean
  ) => void;
}

const GAIN_OPTIONS = [
  { value: 0.5, label: '保守 50%' },
  { value: 0.75, label: '推荐 75%' },
  { value: 1.0, label: '全额 100%' },
];

const fmtSigned = (v: number) => `${v >= 0 ? '+' : ''}${v}`;

const BlackboxCalibrationModal: React.FC<BlackboxCalibrationModalProps> = ({
  isOpen,
  onClose,
  blackbox,
  segments,
  currentOffsets,
  isSerialConnected,
  flashSyncing,
  onApplyOffsets,
}) => {
  const hasBlackbox = Boolean(blackbox?.valid && blackbox.segs.length > 0);
  const [useBlackboxResidual, setUseBlackboxResidual] = useState<boolean>(true);
  const [gain, setGain] = useState<number>(0.75);
  const [rulerMap, setRulerMap] = useState<RulerMeasurementsMap>({});
  const [selectedStations, setSelectedStations] = useState<Record<TunableStationId, boolean>>({
    qrcode: true,
    material: true,
    roughProcess: true,
    tempStorage: true,
  });

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const previews = useMemo(
    () =>
      buildStationCalibrationPreview({
        blackbox,
        segments,
        currentOffsets,
        useBlackboxResidual: hasBlackbox && useBlackboxResidual,
        blackboxGain: gain,
        rulerMeasurements: rulerMap,
      }),
    [blackbox, segments, currentOffsets, hasBlackbox, useBlackboxResidual, gain, rulerMap]
  );

  if (!isOpen) return null;

  const activeUpdates: Partial<Record<TunableStationId, StationOffsetMm>> = {};
  let changedCount = 0;
  for (const row of previews) {
    if (selectedStations[row.stationId] && row.changed) {
      activeUpdates[row.stationId] = row.proposed;
      changedCount += 1;
    }
  }

  const updateRuler = (sid: TunableStationId, axis: 'dxMm' | 'dyMm', raw: string) => {
    const val = raw === '' || raw === '-' ? 0 : Number(raw);
    if (!Number.isFinite(val)) return;
    setRulerMap((prev) => ({
      ...prev,
      [sid]: {
        dxMm: prev[sid]?.dxMm ?? 0,
        dyMm: prev[sid]?.dyMm ?? 0,
        [axis]: Math.max(-50, Math.min(50, Math.round(val))),
      },
    }));
  };

  return (
    <div
      className="lucian-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 select-none"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="lucian-modal-panel hud-corners w-full max-w-2xl max-h-[88vh] rounded-[6px] border flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        {/* 弹窗头部 */}
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="ef-tag">CAL</span>
            <Crosshair className="w-4 h-4 shrink-0" style={{ color: 'var(--accent-text)' }} />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                黑匣子双源闭环工位补偿
              </div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                依据固件 <span className="font-mono-num">err = actual - goal</span> 反向修正工位停靠中心（±50mm 限幅，1mm 精度）
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 内容滚动区 */}
        <div className="p-4 overflow-y-auto space-y-3 text-xs">
          {/* 控制栏：黑匣子来源开关 + 阻尼增益 */}
          <div
            className="p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hasBlackbox && useBlackboxResidual}
                disabled={!hasBlackbox}
                onChange={(e) => setUseBlackboxResidual(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <Database className="w-3.5 h-3.5" style={{ color: hasBlackbox ? 'var(--cyan)' : 'var(--text-muted)' }} />
              <span style={{ color: hasBlackbox ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                {hasBlackbox
                  ? `叠加黑匣子 Lap #${blackbox!.lap} 同工位平均残差`
                  : '暂无黑匣子记录（仍可仅填尺子实测物理偏差）'}
              </span>
            </label>

            {hasBlackbox && useBlackboxResidual && (
              <div className="wb-segmented">
                {GAIN_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setGain(opt.value)}
                    className={`wb-seg-btn !py-0.5 !px-2 text-[10px] ${gain === opt.value ? 'active' : ''}`}
                    title="阻尼系数避免单圈偶发抖动导致过调"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 说明提示 */}
          <div
            className="px-3 py-2 rounded-xl border text-[11px] flex items-start gap-2 leading-relaxed"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <Ruler className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: 'var(--accent-text)' }} />
            <span>
              <strong>尺子实测偏差填法：</strong>车体停稳后，若实际停得比目标环<strong>偏右 (+X) 填正、偏左填负</strong>；
              <strong>偏上 (+Y) 填正、偏下填负</strong>（单位 mm）。系统会自动做减法补偿并叠加到现有工位微调。
            </span>
          </div>

          {/* 四工位逐行双源补偿表格 */}
          <div className="space-y-2">
            {previews.map((row) => {
              const checked = selectedStations[row.stationId];
              const ruler = rulerMap[row.stationId] ?? { dxMm: 0, dyMm: 0 };
              return (
                <div
                  key={row.stationId}
                  className="p-2.5 rounded-xl border space-y-2"
                  style={{
                    backgroundColor: checked && row.changed ? 'var(--bg-elevated)' : 'var(--bg-surface)',
                    borderColor: checked && row.changed ? 'var(--accent-border)' : 'var(--border-subtle)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 cursor-pointer font-semibold" style={{ color: 'var(--text-primary)' }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedStations((prev) => ({ ...prev, [row.stationId]: e.target.checked }))
                        }
                        className="accent-[var(--accent)]"
                      />
                      <span>{row.label}</span>
                      {row.summary.sampleCount > 0 && (
                        <span className="ef-tag font-mono-num">
                          段 {row.summary.segIndices.join('/')}
                        </span>
                      )}
                    </label>

                    <div className="flex items-center gap-2 font-mono-num text-[11px]">
                      <span style={{ color: 'var(--text-muted)' }}>
                        黑匣子均值:{' '}
                        {row.summary.sampleCount > 0 ? (
                          <strong style={{ color: 'var(--cyan)' }}>
                            ({fmtSigned(Math.round(row.summary.avgErrXMm))}, {fmtSigned(Math.round(row.summary.avgErrYMm))})mm
                          </strong>
                        ) : (
                          '--'
                        )}
                      </span>
                      {row.summary.sampleCount > 0 && (
                        <span style={{ color: 'var(--text-muted)' }}>
                          CTE≤{row.summary.maxCteMm}mm
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                    {/* 尺子实测输入 */}
                    <div className="flex items-center gap-1.5 font-mono-num text-[11px]">
                      <span className="font-sans text-[10px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                        尺子实测偏:
                      </span>
                      <label className="inline-flex items-center gap-1">
                        <span style={{ color: 'var(--text-muted)' }}>X</span>
                        <input
                          type="number"
                          min={-50}
                          max={50}
                          step={1}
                          value={ruler.dxMm || ''}
                          placeholder="0"
                          onChange={(e) => updateRuler(row.stationId, 'dxMm', e.target.value)}
                          className="w-14 px-1.5 py-0.5 rounded-lg border text-center"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)',
                          }}
                        />
                      </label>
                      <label className="inline-flex items-center gap-1">
                        <span style={{ color: 'var(--text-muted)' }}>Y</span>
                        <input
                          type="number"
                          min={-50}
                          max={50}
                          step={1}
                          value={ruler.dyMm || ''}
                          placeholder="0"
                          onChange={(e) => updateRuler(row.stationId, 'dyMm', e.target.value)}
                          className="w-14 px-1.5 py-0.5 rounded-lg border text-center"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)',
                          }}
                        />
                      </label>
                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>mm</span>
                    </div>

                    {/* 新旧偏移对比预览 */}
                    <div className="flex items-center justify-end gap-1.5 font-mono-num text-[11px]">
                      <span style={{ color: 'var(--text-muted)' }}>
                        ({fmtSigned(row.current.dxMm)}, {fmtSigned(row.current.dyMm)})
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>→</span>
                      <span
                        className="font-bold px-2 py-0.5 rounded-lg border"
                        style={{
                          backgroundColor: row.changed ? 'var(--accent-soft)' : 'var(--bg-surface)',
                          borderColor: row.changed ? 'var(--accent-border)' : 'var(--border-subtle)',
                          color: row.changed ? 'var(--accent-text)' : 'var(--text-secondary)',
                        }}
                      >
                        ({fmtSigned(row.proposed.dxMm)}, {fmtSigned(row.proposed.dyMm)})mm
                      </span>
                      {row.clamped && (
                        <span title="已触发 ±50mm 安全限幅" style={{ color: 'var(--warning)' }}>
                          <AlertTriangle className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 底部操作栏 */}
        <div
          className="px-4 py-3 border-t flex flex-wrap items-center justify-between gap-2 shrink-0"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            已勾选将生效更新 <strong style={{ color: 'var(--text-primary)' }}>{changedCount}</strong> 个工位（应用后支持 Ctrl+Z 撤销）
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="wb-btn text-xs !px-3">
              取消
            </button>
            <button
              type="button"
              disabled={changedCount === 0}
              onClick={() => {
                onApplyOffsets(activeUpdates, false);
                onClose();
              }}
              className="wb-btn wb-btn-primary text-xs !px-3"
            >
              <Check className="w-3.5 h-3.5" />
              <span>写入工位微调</span>
            </button>
            {isSerialConnected && (
              <button
                type="button"
                disabled={changedCount === 0 || flashSyncing}
                onClick={() => {
                  onApplyOffsets(activeUpdates, true);
                  onClose();
                }}
                className="wb-btn wb-btn-cyan text-xs !px-3"
                title="写入当前路线组工位微调，并立即下发 ROUTE_BEGIN/SEG/COMMIT 固化到 STM32 W25Q64 Flash"
              >
                <HardDriveDownload className="w-3.5 h-3.5" />
                <span>{flashSyncing ? '固化中…' : '写入并固化 Flash'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default BlackboxCalibrationModal;
