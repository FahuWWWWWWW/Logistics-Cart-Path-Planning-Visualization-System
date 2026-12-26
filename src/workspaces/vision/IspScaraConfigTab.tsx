import React from 'react';
import { Play } from 'lucide-react';
import { CameraIspParams, VisionHeightMode, VisionSimTaskKind } from '../../core/visionClient';

interface IspScaraConfigTabProps {
  connected: boolean;
  ispParams: CameraIspParams;
  heightMode: VisionHeightMode;
  tLeadMs: number;
  selectedColor: string;
  simTaskBusy: boolean;
  onIspChange: <K extends keyof CameraIspParams>(key: K, val: CameraIspParams[K]) => void;
  onSelectHeightMode: (mode: VisionHeightMode) => void;
  onTLeadChange: (ms: number) => void;
  onTriggerSimTask: (task: VisionSimTaskKind, label: string) => void;
}

/** ③ 相机 UVC ISP 锁参、高低位工况与免底盘视觉模拟触发子页 */
export const IspScaraConfigTab: React.FC<IspScaraConfigTabProps> = ({
  connected,
  ispParams,
  heightMode,
  tLeadMs,
  selectedColor,
  simTaskBusy,
  onIspChange,
  onSelectHeightMode,
  onTLeadChange,
  onTriggerSimTask,
}) => {
  return (
    <div className="space-y-2.5 text-[11px]">
      <div
        className="p-2.5 rounded-xl border space-y-2"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between">
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            UVC ISP 赛场锁参
          </span>
          <label className="inline-flex items-center gap-1 text-[10px] cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              disabled={!connected}
              checked={ispParams.anti_flicker_50hz}
              onChange={(e) => onIspChange('anti_flicker_50hz', e.target.checked)}
              className="accent-[var(--accent)]"
            />
            50Hz防频闪
          </label>
        </div>

        <div className="space-y-1 font-mono-num text-[10px]">
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-1.5 font-sans cursor-pointer">
              <input
                type="checkbox"
                disabled={!connected}
                checked={!ispParams.auto_exposure}
                onChange={(e) => onIspChange('auto_exposure', !e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>锁定曝光</span>
            </label>
            <span style={{ color: ispParams.auto_exposure ? 'var(--text-muted)' : 'var(--accent)' }}>
              {ispParams.auto_exposure ? 'AUTO' : `${ispParams.exposure}`}
            </span>
          </div>
          <input
            type="range"
            disabled={!connected || ispParams.auto_exposure}
            min={-13}
            max={-1}
            step={1}
            value={ispParams.exposure}
            onChange={(e) => onIspChange('exposure', Number(e.target.value))}
            className="wb-range w-full disabled:opacity-35"
          />
        </div>

        <div className="space-y-1 font-mono-num text-[10px]">
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-1.5 font-sans cursor-pointer">
              <input
                type="checkbox"
                disabled={!connected}
                checked={!ispParams.auto_wb}
                onChange={(e) => onIspChange('auto_wb', !e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>锁定色温</span>
            </label>
            <span style={{ color: ispParams.auto_wb ? 'var(--text-muted)' : 'var(--accent)' }}>
              {ispParams.auto_wb ? 'AUTO' : `${ispParams.wb_temp}K`}
            </span>
          </div>
          <input
            type="range"
            disabled={!connected || ispParams.auto_wb}
            min={2800}
            max={6500}
            step={100}
            value={ispParams.wb_temp}
            onChange={(e) => onIspChange('wb_temp', Number(e.target.value))}
            className="wb-range w-full disabled:opacity-35"
          />
        </div>

        <div className="space-y-1 font-mono-num text-[10px]">
          <div className="flex items-center justify-between">
            <span className="font-sans">增益 Gain</span>
            <span style={{ color: 'var(--accent)' }}>{ispParams.gain}</span>
          </div>
          <input
            type="range"
            disabled={!connected}
            min={0}
            max={100}
            step={1}
            value={ispParams.gain}
            onChange={(e) => onIspChange('gain', Number(e.target.value))}
            className="wb-range w-full disabled:opacity-35"
          />
        </div>
      </div>

      <div
        className="p-2.5 rounded-xl border space-y-2"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          双高度工况与视觉模拟触发
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!connected}
            onClick={() => onSelectHeightMode('high')}
            className={`text-[10px] py-1.5 ${heightMode === 'high' ? 'wb-btn-primary' : 'wb-btn'}`}
          >
            High 高位转盘
          </button>
          <button
            type="button"
            disabled={!connected}
            onClick={() => onSelectHeightMode('low')}
            className={`text-[10px] py-1.5 ${heightMode === 'low' ? 'wb-btn-primary' : 'wb-btn'}`}
          >
            Low 低位精放
          </button>
        </div>

        <div className="space-y-1 font-mono-num text-[10px]">
          <div className="flex justify-between">
            <span className="font-sans">转盘下抓提前量 t_lead</span>
            <span style={{ color: 'var(--cyan)' }}>{tLeadMs} ms</span>
          </div>
          <input
            type="range"
            disabled={!connected}
            min={50}
            max={800}
            step={10}
            value={tLeadMs}
            onChange={(e) => onTLeadChange(Number(e.target.value))}
            className="wb-range w-full"
          />
        </div>

        <div className="grid grid-cols-2 gap-1.5 pt-1">
          <button
            type="button"
            disabled={!connected || simTaskBusy}
            onClick={() => onTriggerSimTask('turntable_grab', `高位转盘抓 ${selectedColor}`)}
            className="wb-btn text-[10px] !py-1.5 justify-center"
          >
            <Play className="w-3 h-3" />
            <span>测转盘抓色</span>
          </button>
          <button
            type="button"
            disabled={!connected || simTaskBusy}
            onClick={() => onTriggerSimTask('ring_align', '低位三环 Δθ 对准')}
            className="wb-btn text-[10px] !py-1.5 justify-center"
          >
            <Play className="w-3 h-3" />
            <span>测三环对准</span>
          </button>
          <button
            type="button"
            disabled={!connected || simTaskBusy}
            onClick={() => onTriggerSimTask('stack_align', '二层码垛底块对准')}
            className="wb-btn text-[10px] !py-1.5 justify-center"
          >
            <Play className="w-3 h-3" />
            <span>测二层码垛</span>
          </button>
          <button
            type="button"
            disabled={!connected || simTaskBusy}
            onClick={() => onTriggerSimTask('idle', '恢复待机 IDLE')}
            className="wb-btn text-[10px] !py-1.5 justify-center"
          >
            <span>回待机</span>
          </button>
        </div>
      </div>
    </div>
  );
};
