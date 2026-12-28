import React, { useState } from 'react';
import { Layers, Plus, Trash2 } from 'lucide-react';
import { LabColorRange, SampleLabResponse } from '../../core/visionClient';
import ConSelect from '../../components/ui/ConSelect';

interface LabColorTunerTabProps {
  connected: boolean;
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

/** ① 6 色 LAB 吸管与阈值热调子页 */
export const LabColorTunerTab: React.FC<LabColorTunerTabProps> = ({
  connected,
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

  const handleAdd = () => {
    const clean = newColorName.trim().replace(/\s+/g, '_');
    if (!clean) return;
    setNewColorName('');
    onAddColor(clean);
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <ConSelect
          value={selectedColor}
          disabled={!connected || colorKeys.length === 0}
          onChange={onSelectColor}
          size="sm"
          className="flex-1 min-w-0 font-mono-num"
          ariaLabel="选择LAB颜色配置项"
          options={
            colorKeys.length > 0
              ? colorKeys.map((k) => ({ value: k, badge: 'LAB', label: k }))
              : [{ value: '', label: '未连接视觉服务' }]
          }
        />
        <button
          disabled={!connected}
          onClick={onEnsureSixColors}
          className="wb-btn text-[10px] shrink-0 !px-2"
          title="一键补齐缺失的 2027 六色配置项（红/黄/蓝/绿/黑/浅蓝）"
        >
          <Layers className="w-3 h-3" />
          <span>6色</span>
        </button>
        {colorKeys.length > 1 && (
          <button
            disabled={!connected}
            onClick={() => onDeleteColor(selectedColor)}
            className="wb-btn !p-1.5 shrink-0"
            style={{ color: 'var(--danger)' }}
            title="删除当前颜色项"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        )}
      </div>

      {sampled ? (
        <div
          className="p-2 rounded-xl border space-y-1.5 text-[11px]"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--accent-border)' }}
        >
          <div className="flex items-center justify-between font-mono-num">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-3.5 h-3.5 rounded-full border border-white/30"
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
          <button onClick={onApplySampledTolerance} className="wb-btn wb-btn-primary w-full text-[11px] !py-1">
            按容差一键生成 {selectedColor} 阈值
          </button>
        </div>
      ) : (
        <div
          className="p-2 rounded-xl border border-dashed text-[10px] text-center"
          style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
        >
          直接点击左侧画面任意物料，即可吸管采样真实 CLAHE-LAB 并按容差一键生成阈值
        </div>
      )}

      {activeRange && (
        <div className="space-y-2 font-mono-num text-[10px]">
          {(
            [
              { ch: 0 as const, name: 'L 亮度' },
              { ch: 1 as const, name: 'A 红绿' },
              { ch: 2 as const, name: 'B 黄蓝' },
            ] as const
          ).map(({ ch, name }) => (
            <div
              key={ch}
              className="p-2 rounded-xl border space-y-1"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between">
                <span className="font-sans font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {name}
                </span>
                <span style={{ color: 'var(--cyan)' }}>
                  {activeRange.lower[ch]} ~ {activeRange.upper[ch]}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-6 opacity-60">Min</span>
                <input
                  type="range"
                  min={0}
                  max={255}
                  value={activeRange.lower[ch]}
                  onChange={(e) => onLabChannelChange('lower', ch, Number(e.target.value))}
                  className="wb-range flex-1"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-6 opacity-60">Max</span>
                <input
                  type="range"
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
          disabled={!connected}
          onChange={(e) => setNewColorName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
          placeholder="新增颜色名 (如 yellow_cube)"
          className="wb-input font-mono-num text-[11px]"
        />
        <button disabled={!connected || !newColorName.trim()} onClick={handleAdd} className="wb-btn !px-2 shrink-0">
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
