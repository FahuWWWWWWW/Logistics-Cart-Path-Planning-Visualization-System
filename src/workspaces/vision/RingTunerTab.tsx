import React from 'react';
import { RingDetectorParams } from '../../core/visionClient';

interface RingTunerTabProps {
  ringParams: RingDetectorParams;
  onRingChange: (key: keyof RingDetectorParams, val: number) => void;
}

/** ② 圆环检测 4 参数热调子页 */
export const RingTunerTab: React.FC<RingTunerTabProps> = ({ ringParams, onRingChange }) => {
  return (
    <div className="space-y-2.5 font-mono-num text-[11px]">
      <div
        className="p-2.5 rounded-xl border space-y-1.5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex justify-between">
          <span className="font-sans">自适应窗口 Block Size</span>
          <span style={{ color: 'var(--accent)' }}>{ringParams.block_size}</span>
        </div>
        <input
          type="range"
          min={3}
          max={81}
          step={2}
          value={ringParams.block_size}
          onChange={(e) => onRingChange('block_size', Number(e.target.value))}
          className="wb-range w-full"
        />
      </div>

      <div
        className="p-2.5 rounded-xl border space-y-1.5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex justify-between">
          <span className="font-sans">阈值偏移 C Value</span>
          <span style={{ color: 'var(--accent)' }}>{ringParams.c_val}</span>
        </div>
        <input
          type="range"
          min={-30}
          max={30}
          step={1}
          value={ringParams.c_val}
          onChange={(e) => onRingChange('c_val', Number(e.target.value))}
          className="wb-range w-full"
        />
      </div>

      <div
        className="p-2.5 rounded-xl border space-y-1.5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex justify-between">
          <span className="font-sans">最小面积 Min Area</span>
          <span style={{ color: 'var(--accent)' }}>{ringParams.min_area}</span>
        </div>
        <input
          type="range"
          min={200}
          max={10000}
          step={50}
          value={ringParams.min_area}
          onChange={(e) => onRingChange('min_area', Number(e.target.value))}
          className="wb-range w-full"
        />
      </div>

      <div
        className="p-2.5 rounded-xl border space-y-1.5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex justify-between">
          <span className="font-sans">最小圆度 Circularity</span>
          <span style={{ color: 'var(--accent)' }}>{ringParams.min_circularity.toFixed(2)}</span>
        </div>
        <input
          type="range"
          min={0.4}
          max={1.0}
          step={0.01}
          value={ringParams.min_circularity}
          onChange={(e) => onRingChange('min_circularity', Number(e.target.value))}
          className="wb-range w-full"
        />
      </div>
    </div>
  );
};
