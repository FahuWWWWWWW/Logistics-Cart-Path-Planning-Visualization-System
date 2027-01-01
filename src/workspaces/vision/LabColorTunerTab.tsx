import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Layers, Plus, Trash2 } from 'lucide-react';
import { LabColorRange, SampleLabResponse } from '../../core/visionClient';
import {
  analyzeLabColorConflicts,
  getColorDisplayName,
} from '../../core/visionTuningTools';
import ConSelect from '../../components/ui/ConSelect';

interface LabColorTunerTabProps {
  canEdit: boolean;
  colors: Record<string, LabColorRange>;
  selectedColor: string;
  sampled: SampleLabResponse | null;
  tolL: number;
  tolA: number;
  tolB: number;
  onTolChange: (ch: 'L' | 'A' | 'B', val: number) => void;
  onSelectColor: (colorKey: string) => void;
  onEnsureSixColors: () => void;
  onDeleteColor: (colorKey: string) => void;
  onApplySampledTolerance: () => void;
  onLabChannelChange: (bound: 'lower' | 'upper', ch: 0 | 1 | 2, val: number) => void;
  onAddColor: (name: string) => void;
}

/** ① 6 色 LAB 吸管、阈值热调与 3D 通道重叠串扰体检子页 */
export const LabColorTunerTab: React.FC<LabColorTunerTabProps> = ({
  canEdit,
  colors,
  selectedColor,
  sampled,
  tolL,
  tolA,
  tolB,
  onTolChange,
  onSelectColor,
  onEnsureSixColors,
  onDeleteColor,
  onApplySampledTolerance,
  onLabChannelChange,
  onAddColor,
}) => {
  const [newColorName, setNewColorName] = useState('');
  const colorKeys = Object.keys(colors);
  const activeRange = colors[selectedColor];
  const conflictReport = useMemo(() => analyzeLabColorConflicts(colors), [colors]);

  const handleAdd = () => {
    const clean = newColorName.trim().replace(/\s+/g, '_');
    if (!clean) return;
    setNewColorName('');
    onAddColor(clean);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <ConSelect
          value={selectedColor}
          disabled={!canEdit || colorKeys.length === 0}
          onChange={onSelectColor}
          size="sm"
          className="flex-1 min-w-0 font-mono-num"
          ariaLabel="选择LAB颜色配置项"
          options={
            colorKeys.length > 0
              ? colorKeys.map((k) => ({
                  value: k,
                  badge: getColorDisplayName(k),
                  label: k,
                }))
              : [{ value: '', label: '暂无颜色配置' }]
          }
        />
        <button
          disabled={!canEdit}
          onClick={onEnsureSixColors}
          className="wb-btn text-[10px] shrink-0 !px-2"
          title="一键补齐缺失的 2027 六色零串扰默认模板（红/黄/蓝/绿/黑/浅蓝）"
        >
          <Layers className="w-3 h-3" />
          <span>补6色</span>
        </button>
        {colorKeys.length > 1 && (
          <button
            disabled={!canEdit}
            onClick={() => onDeleteColor(selectedColor)}
            className="wb-btn !p-1.5 shrink-0"
            style={{ color: 'var(--danger)' }}
            title="删除当前颜色项"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* 6 色 LAB 通道重叠串扰体检条 */}
      {conflictReport.ok ? (
        <div
          className="px-2 py-1 border-2 flex items-center gap-1.5 text-[10px] font-bold"
          style={{
            backgroundColor: 'rgba(34,160,107,0.12)',
            borderColor: '#22a06b',
            color: '#166534',
          }}
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>6 色 LAB 通道齐全且零串扰</span>
        </div>
      ) : (
        <div
          className="p-1.5 border-2 space-y-1 text-[9.5px]"
          style={{
            backgroundColor: conflictReport.conflicts.length > 0 ? 'rgba(204,0,0,0.08)' : 'rgba(212,168,67,0.18)',
            borderColor: conflictReport.conflicts.length > 0 ? 'var(--danger)' : 'var(--color-gold)',
          }}
        >
          <div className="flex items-center justify-between gap-1 font-bold" style={{ color: conflictReport.conflicts.length > 0 ? 'var(--danger)' : 'var(--color-ink)' }}>
            <span className="flex items-center gap-1">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>
                {conflictReport.conflicts.length > 0
                  ? `检出 ${conflictReport.conflicts.length} 对颜色串扰`
                  : `缺少 ${conflictReport.missingSixColors.length} 个标准色`}
              </span>
            </span>
            {conflictReport.missingSixColors.length > 0 && (
              <button
                type="button"
                disabled={!canEdit}
                onClick={onEnsureSixColors}
                className="underline font-black cursor-pointer"
              >
                补齐
              </button>
            )}
          </div>
          {conflictReport.conflicts.slice(0, 3).map((cf) => (
            <button
              key={`${cf.colorA}-${cf.colorB}`}
              type="button"
              onClick={() => onSelectColor(cf.colorB)}
              className="w-full text-left px-1.5 py-0.5 border flex flex-col gap-0.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: cf.severity === 'high' ? 'var(--danger)' : 'var(--border-subtle)',
              }}
              title="点击跳转至冲突色微调"
            >
              <span className="font-mono-num font-bold flex justify-between">
                <span className="font-sans">
                  {getColorDisplayName(cf.colorA)} ↔ {getColorDisplayName(cf.colorB)}
                </span>
                <span style={{ color: cf.severity === 'high' ? 'var(--danger)' : 'var(--warning)' }}>
                  重叠 {(cf.overlapRatio * 100).toFixed(0)}%
                </span>
              </span>
              <span style={{ color: 'var(--text-secondary)' }}>{cf.suggestion}</span>
            </button>
          ))}
        </div>
      )}

      {sampled ? (
        <div
          className="p-2 border-2 space-y-1.5 text-[10.5px]"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--accent-border)' }}
        >
          <div className="flex items-center justify-between font-mono-num">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-3.5 h-3.5 border border-black"
                style={{ backgroundColor: sampled.hex }}
              />
              <span>LAB({sampled.lab.join(', ')})</span>
            </span>
            <span style={{ color: 'var(--text-muted)' }}>
              ({sampled.u},{sampled.v})
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1 font-mono-num text-[10px]">
            <label className="flex items-center gap-1">
              ±L
              <input
                type="number"
                value={tolL}
                onChange={(e) => onTolChange('L', Number(e.target.value) || 0)}
                className="wb-input !py-0.5 !px-1 text-[10px]"
              />
            </label>
            <label className="flex items-center gap-1">
              ±A
              <input
                type="number"
                value={tolA}
                onChange={(e) => onTolChange('A', Number(e.target.value) || 0)}
                className="wb-input !py-0.5 !px-1 text-[10px]"
              />
            </label>
            <label className="flex items-center gap-1">
              ±B
              <input
                type="number"
                value={tolB}
                onChange={(e) => onTolChange('B', Number(e.target.value) || 0)}
                className="wb-input !py-0.5 !px-1 text-[10px]"
              />
            </label>
          </div>
          <button disabled={!canEdit} onClick={onApplySampledTolerance} className="wb-btn wb-btn-primary w-full text-[10.5px] !py-1">
            按容差生成 {getColorDisplayName(selectedColor)} 阈值
          </button>
        </div>
      ) : (
        <div
          className="p-2 border-2 border-dashed text-[10px] text-center"
          style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
        >
          点击左侧画面（树莓派流或离线调图）即可吸管采样 LAB 并一键生成阈值
        </div>
      )}

      {activeRange && (
        <div className="space-y-1.5 font-mono-num text-[10px]">
          {(
            [
              { ch: 0 as const, name: 'L 亮度' },
              { ch: 1 as const, name: 'A 红绿' },
              { ch: 2 as const, name: 'B 黄蓝' },
            ] as const
          ).map(({ ch, name }) => (
            <div
              key={ch}
              className="p-1.5 border-2 space-y-1"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
            >
              <div className="flex items-center justify-between">
                <span className="font-sans font-bold" style={{ color: 'var(--text-primary)' }}>
                  {name}
                </span>
                <span style={{ color: 'var(--accent-text)' }}>
                  {activeRange.lower[ch]} ~ {activeRange.upper[ch]}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-6 opacity-60">低</span>
                <input
                  type="range"
                  disabled={!canEdit}
                  min={0}
                  max={255}
                  value={activeRange.lower[ch]}
                  onChange={(e) => onLabChannelChange('lower', ch, Number(e.target.value))}
                  className="wb-range flex-1"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-6 opacity-60">高</span>
                <input
                  type="range"
                  disabled={!canEdit}
                  min={0}
                  max={255}
                  value={activeRange.upper[ch]}
                  onChange={(e) => onLabChannelChange('upper', ch, Number(e.target.value))}
                  className="wb-range flex-1"
                />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex gap-1.5">
        <input
          type="text"
          value={newColorName}
          disabled={!canEdit}
          onChange={(e) => setNewColorName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
          placeholder="新增颜色名 (如 orange_cube)"
          className="wb-input font-mono-num text-[10.5px]"
        />
        <button disabled={!canEdit || !newColorName.trim()} onClick={handleAdd} className="wb-btn !px-2 shrink-0">
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
