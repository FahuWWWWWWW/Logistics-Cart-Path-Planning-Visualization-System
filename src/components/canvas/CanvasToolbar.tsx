import React, { useState, useRef, useEffect } from 'react';
import { Zap } from 'lucide-react';
import {
  ConBanEdgeIcon,
  ConChipIcon,
  ConEraserIcon,
  ConGridAstarIcon,
  ConLayersIcon,
  ConObstacleIcon,
  ConPointerIcon,
  ConRandomObsIcon,
  ConReplanIcon,
  ConShieldOkIcon,
  ConSpeedGaugeIcon,
  ConStartPoseIcon,
  ConTargetIcon,
  ConTrashIcon,
} from '../icons/ConstructivismIcons';
import { CanvasLayerVisibility, CanvasToolMode, PlannerEngine } from '../../types';
import { SPEED_PRESETS } from '../../core/constants';

export interface CanvasHudControlsProps {
  toolMode: CanvasToolMode;
  onToolModeChange: (mode: CanvasToolMode) => void;
  plannerEngine: PlannerEngine;
  onPlannerEngineChange: (engine: PlannerEngine) => void;
  currentGlobalVmax: number | null;
  onApplySpeedPreset: (vMax: number) => void;
  layers: CanvasLayerVisibility;
  onToggleLayer: <K extends keyof CanvasLayerVisibility>(key: K, value: CanvasLayerVisibility[K]) => void;
  obstacleCount: number;
  isSerialConnected: boolean;
  onRandomObstacles: (count: number) => void;
  onClearObstacles: () => void;
  onReplanAll: () => void;
  perfLite: boolean;
  onTogglePerfLite: () => void;
}

/** 左侧悬浮竖排图标工具坞（Apple 胶囊磨砂 + Endfield 选中态） */
export const LeftToolDock: React.FC<
  Pick<
    CanvasHudControlsProps,
    | 'toolMode'
    | 'onToolModeChange'
    | 'plannerEngine'
    | 'onPlannerEngineChange'
    | 'isSerialConnected'
    | 'onReplanAll'
  >
> = ({
  toolMode,
  onToolModeChange,
  plannerEngine,
  onPlannerEngineChange,
  isSerialConnected,
  onReplanAll,
}) => {
  const tools: {
    id: CanvasToolMode;
    icon: React.ComponentType<{ className?: string }>;
    label: string;
    keyHint: string;
    disabled?: boolean;
  }[] = [
    { id: 'select', icon: ConPointerIcon, label: '拖拽拐点 / 双击插点 / 右键删点', keyHint: '1' },
    { id: 'topoToggle', icon: ConBanEdgeIcon, label: '点击走廊一键切换封锁', keyHint: '2' },
    { id: 'obstacle', icon: ConObstacleIcon, label: '放置 φ50mm 圆柱障碍', keyHint: '3' },
    { id: 'erase', icon: ConEraserIcon, label: '擦除动态障碍', keyHint: '4' },
    {
      id: 'target',
      icon: ConTargetIcon,
      label: isSerialConnected ? '单点直达 SET_TARGET' : '单点直达（需先连接串口）',
      keyHint: '5',
      disabled: !isSerialConnected,
    },
    { id: 'startPose', icon: ConStartPoseIcon, label: '拖摆发车实际车体相对地图位姿 (dX/dY/dYaw)', keyHint: '6' },
  ];

  return (
    <div className="hud-dock pointer-events-auto absolute left-3 top-1/2 -translate-y-1/2 z-20 rounded-[4px] p-1 flex flex-col items-center gap-0.5 select-none">
      {tools.map((t) => {
        const Icon = t.icon;
        const active = toolMode === t.id;
        return (
          <button
            key={t.id}
            disabled={t.disabled}
            onClick={() => onToolModeChange(t.id)}
            title={`${t.label} (${t.keyHint})`}
            className={`relative w-8 h-8 flex items-center justify-center transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
              active ? 'con-on-red' : 'hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
            style={{
              backgroundColor: active ? 'var(--accent)' : 'transparent',
              color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
            }}
          >
            <Icon className="w-4 h-4" />
            <span
              className="absolute bottom-0.5 right-1 text-[8px] font-mono-num font-bold opacity-65"
            >
              {t.keyHint}
            </span>
          </button>
        );
      })}

      <div className="w-5 h-px my-1" style={{ backgroundColor: 'var(--border-subtle)' }} />

      {/* 规划引擎一键切换 */}
      <button
        onClick={() => onPlannerEngineChange(plannerEngine === 'topology' ? 'astar' : 'topology')}
        title={
          plannerEngine === 'topology'
            ? '当前：9节点拓扑 Floyd-Warshall（点击切至 48×48 栅格 A*）'
            : '当前：48×48 栅格 A* LOS（点击切至 9节点拓扑 Floyd）'
        }
        className="w-8 h-8 rounded-[4px] flex flex-col items-center justify-center transition-colors cursor-pointer hover:bg-[var(--bg-hover)]"
        style={{ color: 'var(--cyan)' }}
      >
        {plannerEngine === 'topology' ? <ConChipIcon className="w-3.5 h-3.5" /> : <ConGridAstarIcon className="w-3.5 h-3.5" />}
        <span className="text-[8px] font-mono-num font-bold leading-none mt-0.5">
          {plannerEngine === 'topology' ? 'FW' : 'A*'}
        </span>
      </button>

      {/* 全部重算 */}
      <button
        onClick={onReplanAll}
        title="按当前引擎重算当前路线组所有路段 (R)"
        className="w-8 h-8 rounded-[4px] flex items-center justify-center transition-colors cursor-pointer hover:bg-[var(--bg-hover)]"
        style={{ color: 'var(--text-secondary)' }}
      >
        <ConReplanIcon className="w-4 h-4" />
      </button>
    </div>
  );
};

/** 舞台顶部 2 合 1 自适应工具带（速度档位 + 紧凑图例 + 安全旋转区 + 图层浮窗 + 障碍 + Ghost，文档流零遮挡） */
export const TopHudPill: React.FC<
  Pick<
    CanvasHudControlsProps,
    | 'currentGlobalVmax'
    | 'onApplySpeedPreset'
    | 'layers'
    | 'onToggleLayer'
    | 'obstacleCount'
    | 'onRandomObstacles'
    | 'onClearObstacles'
    | 'perfLite'
    | 'onTogglePerfLite'
  > & {
    hasCteOverlay?: boolean;
    ghostGroupName?: string | null;
    onClearGhost?: () => void;
  }
> = ({
  currentGlobalVmax,
  onApplySpeedPreset,
  layers,
  onToggleLayer,
  obstacleCount,
  onRandomObstacles,
  onClearObstacles,
  perfLite,
  onTogglePerfLite,
  hasCteOverlay = false,
  ghostGroupName = null,
  onClearGhost,
}) => {
  const [layersOpen, setLayersOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!layersOpen) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setLayersOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [layersOpen]);

  return (
    <div
      ref={popRef}
      className="h-10 shrink-0 px-3 border-b-4 flex items-center justify-between gap-2 select-none z-20"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-strong)',
      }}
    >
      {/* 左侧：速度档位三连（构成主义硬块零圆角） */}
      <div className="inline-flex items-center gap-1.5 font-mono-num min-w-0">
        <ConSpeedGaugeIcon className="w-4 h-4 shrink-0" />
        <div className="inline-flex items-center gap-1">
          {SPEED_PRESETS.map((preset) => {
            const isAct = currentGlobalVmax !== null && Math.abs(currentGlobalVmax - preset.vMax) < 0.005;
            return (
              <button
                key={preset.id}
                onClick={() => onApplySpeedPreset(preset.vMax)}
                className={`px-2 py-0.5 text-[10.5px] font-black uppercase border-2 transition-all duration-100 ease-linear cursor-pointer whitespace-nowrap ${
                  isAct ? 'con-angle-neg3' : 'hover:bg-[var(--color-gold)] hover:text-[#1a1a1a]'
                }`}
                style={{
                  backgroundColor: isAct ? 'var(--color-poster-red)' : 'var(--bg-surface)',
                  color: isAct ? 'var(--color-aged-paper)' : 'var(--text-primary)',
                  borderColor: 'var(--border-strong)',
                  boxShadow: isAct ? '3px 3px 0 var(--border-strong)' : 'none',
                }}
                title={`切换当前路线组所有路段巡航速度为 ${preset.vMax.toFixed(2)} m/s`}
              >
                <span className="stage-hide-sm">{preset.label} </span>
                <span>{preset.vMax.toFixed(2)}</span>
              </button>
            );
          })}
        </div>

        {/* 紧凑图例微标（禁止渐变：三色硬分段块） */}
        <div
          className="stage-hide-md inline-flex items-center gap-2 ml-1.5 pl-2 border-l-2 text-[10px] font-black uppercase whitespace-nowrap"
          style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
        >
          {layers.colorMode === 'velocity' && (
            <span className="inline-flex items-center gap-1">
              <span>0.08</span>
              <span className="inline-flex items-center border border-[#1a1a1a] h-2 w-9">
                <span className="flex-1 h-full bg-[#1a1a1a]" />
                <span className="flex-1 h-full bg-[#d4a843]" />
                <span className="flex-1 h-full bg-[#cc0000]" />
              </span>
              <span>VMAX</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2 h-2 border border-[#1a1a1a]" style={{ backgroundColor: 'var(--color-poster-red)' }} />
            <span>边走边转</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2 h-2 border border-[#1a1a1a]" style={{ backgroundColor: 'var(--color-gold)' }} />
            <span>原地转</span>
          </span>
          {hasCteOverlay && (
            <span className="inline-flex items-center gap-1 pl-1.5 border-l-2" style={{ borderColor: 'var(--border-strong)' }}>
              <span>CTE</span>
              <span className="w-2 h-2 inline-block bg-[#1a1a1a]" />
              <span className="w-2 h-2 inline-block bg-[#d4a843]" />
              <span className="w-2 h-2 inline-block bg-[#cc0000]" />
            </span>
          )}
        </div>
      </div>

      {/* 右侧：Ghost 参照 + 安全旋转区 + 图层浮窗 + 障碍快捷 */}
      <div className="inline-flex items-center gap-1 shrink-0">
        {ghostGroupName && (
          <div
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] max-w-[140px]"
            style={{
              borderColor: 'rgba(192, 132, 252, 0.5)',
              backgroundColor: 'rgba(192, 132, 252, 0.08)',
              color: 'var(--text-primary)',
            }}
            title={`画布虚线叠加对比：${ghostGroupName}`}
          >
            <span className="w-2.5 h-0 border-t border-dashed shrink-0" style={{ borderColor: '#c084fc' }} />
            <span className="truncate font-mono-num">{ghostGroupName}</span>
            {onClearGhost && (
              <button
                type="button"
                onClick={onClearGhost}
                className="text-[9px] hover:opacity-80 shrink-0"
                style={{ color: 'var(--text-muted)' }}
                title="关闭 Ghost 轨迹叠画"
              >
                ✕
              </button>
            )}
          </div>
        )}

        {/* 安全旋转区一键直达 */}
        <button
          onClick={() => onToggleLayer('showSafeRotZone', !layers.showSafeRotZone)}
          className="px-2 py-1 rounded-full text-[10.5px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap hover:bg-[var(--bg-hover)]"
          style={{
            backgroundColor: layers.showSafeRotZone ? 'var(--success-soft)' : 'transparent',
            color: layers.showSafeRotZone ? 'var(--success)' : 'var(--text-secondary)',
          }}
          title="显示净空 ≥ 218mm 的安全旋转区块"
        >
          <ConShieldOkIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="stage-hide-sm">安全旋转区</span>
        </button>

        {/* 图层浮窗开关 */}
        <div className="relative">
          <button
            onClick={() => setLayersOpen((v) => !v)}
            className="px-2 py-1 text-[10.5px] font-black inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor: layersOpen ? 'var(--accent-soft)' : 'transparent',
              color: layersOpen ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
            title="画布可视化图层开关"
          >
            <ConLayersIcon className="w-3.5 h-3.5 shrink-0" />
            <span className="stage-hide-xs">图层</span>
          </button>

          {layersOpen && (
            <div
              className="hud-dock hud-corners lucian-fade-in absolute right-0 top-8 w-56 rounded-[4px] p-2.5 space-y-2 text-xs z-30"
              style={{ borderColor: 'var(--border-strong)' }}
            >
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                画布可视化图层
              </span>
              <span className="ef-tag">LAYERS</span>
            </div>

            <div className="space-y-1">
              {[
                {
                  key: 'colorMode' as const,
                  label: '曲率速度热力着色',
                  active: layers.colorMode === 'velocity',
                  toggle: () =>
                    onToggleLayer('colorMode', layers.colorMode === 'velocity' ? 'segment' : 'velocity'),
                },
                {
                  key: 'showTopology' as const,
                  label: '9节点拓扑走廊网',
                  active: layers.showTopology,
                  toggle: () => onToggleLayer('showTopology', !layers.showTopology),
                },
                {
                  key: 'showSafeRotZone' as const,
                  label: '≥218mm 安全旋转区',
                  active: layers.showSafeRotZone,
                  toggle: () => onToggleLayer('showSafeRotZone', !layers.showSafeRotZone),
                },
                {
                  key: 'showEnvelope' as const,
                  label: '300mm 车体扫掠包络带',
                  active: layers.showEnvelope,
                  toggle: () => onToggleLayer('showEnvelope', !layers.showEnvelope),
                },
                {
                  key: 'showDilation' as const,
                  label: '栅格膨胀安全区',
                  active: layers.showDilation,
                  toggle: () => onToggleLayer('showDilation', !layers.showDilation),
                },
                {
                  key: 'showTelemetryTrail' as const,
                  label: '实车遥测轨迹尾迹',
                  active: layers.showTelemetryTrail,
                  toggle: () => onToggleLayer('showTelemetryTrail', !layers.showTelemetryTrail),
                },
              ].map((item) => (
                <button
                  key={item.key}
                  onClick={item.toggle}
                  className="w-full px-2.5 py-1.5 rounded-xl flex items-center justify-between text-[11px] transition-colors cursor-pointer hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <span>{item.label}</span>
                  <span
                    className="w-2.5 h-2.5 rounded-full border"
                    style={{
                      backgroundColor: item.active ? 'var(--accent)' : 'transparent',
                      borderColor: item.active ? 'var(--accent)' : 'var(--border-strong)',
                    }}
                  />
                </button>
              ))}
            </div>

            <div className="pt-2 border-t flex items-center justify-between" style={{ borderColor: 'var(--border-subtle)' }}>
              <button
                onClick={onTogglePerfLite}
                className="w-full px-2.5 py-1.5 rounded-xl flex items-center justify-between text-[11px] transition-colors cursor-pointer hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
                title="在低配树莓派上关闭毛玻璃模糊与流动粒子动画以保证满帧"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5" />
                  树莓派省电渲染
                </span>
                <span className="font-mono-num text-[10px]" style={{ color: perfLite ? 'var(--success)' : 'var(--text-muted)' }}>
                  {perfLite ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>

        <div className="wb-divider-v mx-0.5" />

        {/* 随机障碍与清障 */}
        <button
          onClick={() => onRandomObstacles(2)}
          className="px-2 py-1 rounded-full text-[10.5px] inline-flex items-center gap-1 transition-colors cursor-pointer hover:bg-[var(--bg-hover)] whitespace-nowrap"
          style={{ color: 'var(--text-secondary)' }}
          title="随机在合法走廊生成 2 个障碍"
        >
          <ConRandomObsIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="stage-hide-sm">随机2障</span>
        </button>

        {obstacleCount > 0 && (
          <button
            onClick={onClearObstacles}
            className="px-2 py-1 text-[10.5px] inline-flex items-center gap-1 font-mono-num transition-colors cursor-pointer con-on-red"
            style={{ backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }}
            title="清除全部动态障碍"
          >
            <ConTrashIcon className="w-3.5 h-3.5" />
            <span>{obstacleCount}</span>
          </button>
        )}
      </div>
    </div>
  );
};

export default TopHudPill;
