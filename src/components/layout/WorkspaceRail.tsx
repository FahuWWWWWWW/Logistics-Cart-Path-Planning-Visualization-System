import React from 'react';
import { Activity, Camera, MonitorSmartphone, Route } from 'lucide-react';

export type PcWorkspaceId = 'planner' | 'vision_scara' | 'fsm_diag';

interface WorkspaceRailProps {
  activeWorkspace: PcWorkspaceId;
  onSelectWorkspace: (id: PcWorkspaceId) => void;
  isSerialConnected: boolean;
  isMockSession: boolean;
  unsafeSegmentCount: number;
  visionOnline: boolean;
  onEnterPiMode: () => void;
}

/**
 * PC 端极简左侧模式条（Foxglove / VS Code Activity Bar 风格）
 * 每个工作台独立懒加载 + 独立 ErrorBoundary，彻底告别单屏塞爆与改一处崩全局
 */
const WorkspaceRail: React.FC<WorkspaceRailProps> = ({
  activeWorkspace,
  onSelectWorkspace,
  isSerialConnected,
  isMockSession,
  unsafeSegmentCount,
  visionOnline,
  onEnterPiMode,
}) => {
  const items: Array<{
    id: PcWorkspaceId;
    label: string;
    short: string;
    icon: React.ComponentType<{ className?: string }>;
    dotColor?: string;
    title: string;
  }> = [
    {
      id: 'planner',
      label: '底盘路径与实车联调',
      short: '路径',
      icon: Route,
      dotColor:
        unsafeSegmentCount > 0
          ? 'var(--danger)'
          : isSerialConnected
            ? isMockSession
              ? 'var(--cyan)'
              : 'var(--success)'
            : undefined,
      title: '01 · 底盘路径规划、物理仿真、实车联调与固件导出',
    },
    {
      id: 'vision_scara',
      label: '视觉与 SCARA 联调台',
      short: 'SCARA',
      icon: Camera,
      dotColor: visionOnline ? 'var(--success)' : undefined,
      title: '02 · 并联 SCARA 机械臂示教、视觉偏置 (ARM_OFFSET) 与串流调参（Phase 3 插槽）',
    },
    {
      id: 'fsm_diag',
      label: '整车状态与硬件诊断',
      short: '诊断',
      icon: Activity,
      dotColor: isSerialConnected ? 'var(--cyan)' : undefined,
      title: '03 · 整车赛场状态机联锁监控 (FSM_STATE) 与硬件传感器诊断 (HW_DIAG)（Phase 4 插槽）',
    },
  ];

  return (
    <nav
      aria-label="工作台模式切换"
      className="w-12 shrink-0 border-r flex flex-col items-center py-2.5 gap-2 select-none z-20"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {items.map((item) => {
        const Icon = item.icon;
        const active = activeWorkspace === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectWorkspace(item.id)}
            title={item.title}
            className={`relative w-10 py-1.5 rounded-[4px] flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
              active ? '' : 'hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
            style={{
              backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
              color: active ? 'var(--text-primary)' : 'var(--text-muted)',
              border: active ? '1px solid var(--border-strong)' : '1px solid transparent',
            }}
          >
            {active && (
              <span
                className="absolute -left-1 top-1.5 bottom-1.5 w-[2px]"
                style={{ backgroundColor: 'var(--accent)' }}
              />
            )}
            <Icon className="w-4 h-4 shrink-0" />
            <span className="text-[9px] font-semibold leading-none">{item.short}</span>
            {item.dotColor && (
              <span
                className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: item.dotColor }}
              />
            )}
          </button>
        );
      })}

      <div className="mt-auto pt-2 border-t w-7 flex flex-col items-center" style={{ borderColor: 'var(--border-subtle)' }}>
        <button
          type="button"
          onClick={onEnterPiMode}
          title="切换至树莓派 7 寸零触控赛场独立轻壳（不加载 PC 调试模块）"
          className="w-10 py-1.5 rounded-[4px] flex flex-col items-center justify-center gap-0.5 transition-colors hover:bg-[var(--bg-hover)] cursor-pointer"
          style={{ color: 'var(--text-muted)' }}
        >
          <MonitorSmartphone className="w-4 h-4 shrink-0" />
          <span className="text-[9px] font-semibold leading-none">Pi屏</span>
        </button>
      </div>
    </nav>
  );
};

export default WorkspaceRail;
