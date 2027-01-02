import React from 'react';
import {
  ConCameraIcon,
  ConDiagIcon,
  ConPiScreenIcon,
  ConRcIcon,
  ConRouteIcon,
} from '../icons/ConstructivismIcons';
import ScaraArmIcon from '../icons/ScaraArmIcon';

export type PcWorkspaceId = 'planner' | 'vision' | 'scara' | 'fsm_diag' | 'manual_rc';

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
      label: '底盘路径与实车联调台',
      short: '路径',
      icon: ConRouteIcon,
      dotColor:
        unsafeSegmentCount > 0
          ? 'var(--danger)'
          : isSerialConnected
            ? isMockSession
              ? 'var(--cyan)'
              : 'var(--success)'
            : undefined,
      title: 'WS-01 · 底盘路径与实车联调台（路径规划、物理仿真、实车联调与固件导出）',
    },
    {
      id: 'vision',
      label: '树莓派视觉流与调参台',
      short: '视觉',
      icon: ConCameraIcon,
      dotColor: visionOnline ? 'var(--success)' : undefined,
      title: 'WS-02 · 树莓派视觉流与调参台（高清流、光照预设、6 色 LAB 体检、离线调图与 ISP）',
    },
    {
      id: 'scara',
      label: '并联 SCARA 直控与标定台',
      short: 'SCARA',
      icon: ScaraArmIcon,
      dotColor: isSerialConnected ? 'var(--success)' : undefined,
      title: 'WS-03 · 并联 SCARA 直控与标定台（双达妙直控、22 组动作台、视觉闭环验靶与 5 点透视标定）',
    },
    {
      id: 'fsm_diag',
      label: '整车状态机与硬件诊断台',
      short: '诊断',
      icon: ConDiagIcon,
      dotColor: isSerialConnected ? 'var(--cyan)' : undefined,
      title: 'WS-04 · 整车状态机与硬件诊断台（FSM 联锁、4 通道示波、11 项主动体检与黑匣子时间轴）',
    },
    {
      id: 'manual_rc',
      label: 'HT-10A 遥控监视与应急挪车台',
      short: '遥控',
      icon: ConRcIcon,
      dotColor: isSerialConnected ? 'var(--cyan)' : undefined,
      title: 'WS-05 · HT-10A 遥控监视与应急挪车台（SBUS 10 通道监视、键盘 WASD 与小陀螺挪车）',
    },
  ];

  return (
    <nav
      aria-label="工作台模式切换"
      className="w-14 shrink-0 border-r-4 flex flex-col items-center py-3 gap-2.5 select-none z-20"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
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
            className={`relative w-11 py-2 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-all duration-100 ease-linear ${
              active ? 'con-angle-neg3 con-on-red' : 'hover:bg-[var(--color-gold)] hover:text-[#1a1a1a]'
            }`}
            style={{
              backgroundColor: active ? 'var(--color-poster-red)' : 'var(--bg-elevated)',
              color: active ? 'var(--color-aged-paper)' : 'var(--text-primary)',
              border: '3px solid var(--border-strong)',
              boxShadow: active ? '4px 4px 0 var(--border-strong)' : '2px 2px 0 var(--border-strong)',
            }}
          >
            <Icon className="w-4 h-4 shrink-0" />
            <span className="text-[9.5px] font-display font-black leading-none">{item.short}</span>
            {item.dotColor && (
              <span
                className="absolute top-1 right-1 w-2 h-2"
                style={{
                  backgroundColor: active ? 'var(--color-gold)' : item.dotColor,
                  border: '1px solid var(--border-strong)',
                }}
              />
            )}
          </button>
        );
      })}

      <div className="mt-auto pt-2.5 border-t-4 w-9 flex flex-col items-center" style={{ borderColor: 'var(--border-strong)' }}>
        <button
          type="button"
          onClick={onEnterPiMode}
          title="切换至树莓派 7 寸零触控赛场独立轻壳（不加载 PC 调试模块）"
          className="w-11 py-2 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors hover:bg-[var(--color-ink)] hover:text-[var(--color-aged-paper)]"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
            border: '3px solid var(--border-strong)',
            boxShadow: '2px 2px 0 var(--border-strong)',
          }}
        >
          <ConPiScreenIcon className="w-4 h-4 shrink-0" />
          <span className="text-[9.5px] font-display font-black leading-none">PI屏</span>
        </button>
      </div>
    </nav>
  );
};

export default WorkspaceRail;
