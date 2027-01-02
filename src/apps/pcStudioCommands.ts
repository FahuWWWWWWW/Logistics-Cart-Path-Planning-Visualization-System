import { HeaderExportMode } from '../types';
import { SPEED_PRESETS } from '../core/constants';
import { CommandItem } from '../components/modals/CommandPalette';
import { PcWorkspaceId } from '../components/layout/WorkspaceRail';

export interface BuildPcStudioCommandsParams {
  isPlaying: boolean;
  togglePlay: () => void;
  monitorMode: boolean;
  setMonitorMode: (v: boolean | ((prev: boolean) => boolean)) => void;
  activeWorkspace: PcWorkspaceId;
  setActiveWorkspace: (ws: PcWorkspaceId | ((prev: PcWorkspaceId) => PcWorkspaceId)) => void;
  canUndo: boolean;
  undoCount: number;
  handleUndo: () => void;
  setShowCreateGroupModal: (v: boolean) => void;
  setPreflightModalTab: (tab: 'preflight' | 'compare' | null) => void;
  headerExportMode: HeaderExportMode;
  handleExportHeader: () => void;
  segmentCount: number;
  handleReplanAll: () => void;
  applyGlobalMaxVel: (vMax: number) => void;
  visionUrl: string;
  showLogs: boolean;
  setShowLogs: (v: boolean | ((prev: boolean) => boolean)) => void;
  cycleTheme: () => void;
  perfLite: boolean;
  setPerfLite: (v: boolean | ((prev: boolean) => boolean)) => void;
  connectLocalMock: () => void;
  emergencyStop: () => void;
  pushToast: (msg: string, level?: 'info' | 'success' | 'warning' | 'error') => void;
}

/**
 * PC 端命令面板（Ctrl+K）纯命令表构建器
 * 从 PcStudioApp.tsx 无损拆分，保持全部动作与快捷键 1:1 一致
 */
export function buildPcStudioCommands(p: BuildPcStudioCommandsParams): CommandItem[] {
  return [
    {
      id: 'ws-planner',
      category: 'WS',
      title: '切换工作台：WS-01 底盘路径与实车联调台',
      keywords: 'workspace ws-01 planner path 路径 工作台',
      action: () => p.setActiveWorkspace('planner'),
    },
    {
      id: 'ws-vision',
      category: 'WS',
      title: '切换工作台：WS-02 树莓派视觉流与调参台',
      keywords: 'workspace ws-02 vision camera lab ring isp 视觉',
      action: () => {
        p.setMonitorMode(false);
        p.setActiveWorkspace('vision');
      },
    },
    {
      id: 'ws-scara',
      category: 'WS',
      title: '切换工作台：WS-03 并联 SCARA 直控与标定台',
      keywords: 'workspace ws-03 scara arm pid 机械臂 直控 标定',
      action: () => {
        p.setMonitorMode(false);
        p.setActiveWorkspace('scara');
      },
    },
    {
      id: 'ws-diag',
      category: 'WS',
      title: '切换工作台：WS-04 整车状态机与硬件诊断台',
      keywords: 'workspace ws-04 fsm diag hardware blackbox 状态机 诊断 黑匣子',
      action: () => {
        p.setMonitorMode(false);
        p.setActiveWorkspace('fsm_diag');
      },
    },
    {
      id: 'ws-manual-rc',
      category: 'WS',
      title: '切换工作台：WS-05 HT-10A 遥控监视与应急挪车台',
      keywords: 'workspace ws-05 sbus rc manual wasd 遥控 手动',
      action: () => {
        p.setMonitorMode(false);
        p.setActiveWorkspace('manual_rc');
      },
    },
    {
      id: 'local-mock',
      category: 'MOCK',
      title: '一键启动离线虚拟下位机 (免后端全功能联调)',
      keywords: 'mock simulator virtual 虚拟下位机 仿真',
      action: p.connectLocalMock,
    },
    {
      id: 'play',
      category: 'SIM',
      title: p.isPlaying ? '暂停物理仿真' : '开始物理仿真',
      shortcut: 'Space',
      keywords: 'play pause sim fangzhen',
      action: p.togglePlay,
    },
    {
      id: 'monitor',
      category: 'HUD',
      title: p.monitorMode ? '退出全屏比赛监控模式' : '进入全屏比赛监控模式',
      subtitle: '大号电压、任务码、计分与实车轨迹 HUD',
      shortcut: 'F',
      keywords: 'monitor fullscreen kiosk',
      action: () => {
        p.setActiveWorkspace('planner');
        p.setMonitorMode((v) => !v);
      },
    },
    {
      id: 'undo',
      category: 'EDIT',
      title: '撤销上一步路线/障碍编辑',
      subtitle: p.canUndo ? `当前可撤销 ${p.undoCount} 步` : '暂无可撤销记录',
      shortcut: 'Ctrl+Z',
      keywords: 'undo 撤销 恢复',
      action: p.handleUndo,
    },
    {
      id: 'new-group',
      category: 'ROUTE',
      title: '新建自定义路线组（向导配置）',
      keywords: 'new group create custom route 新建 路线组',
      action: () => p.setShowCreateGroupModal(true),
    },
    {
      id: 'preflight-check',
      category: 'SAFE',
      title: '赛前 3 秒一键体检（Pre-Flight Check）',
      keywords: 'preflight check safety 体检 赛前',
      action: () => p.setPreflightModalTab('preflight'),
    },
    {
      id: 'compare-groups',
      category: 'ROUTE',
      title: '多路线组横向对比 & Ghost 画布叠画',
      keywords: 'compare ghost diff 对比 叠画',
      action: () => p.setPreflightModalTab('compare'),
    },
    {
      id: 'export-h',
      category: 'FW',
      title:
        p.headerExportMode === 'bundle'
          ? '导出多路线合集 chassis_preset_route.h'
          : '导出当前路线 chassis_preset_route.h',
      keywords: 'export header c firmware',
      action: p.handleExportHeader,
    },
    {
      id: 'replan',
      category: 'PLAN',
      title: `按当前引擎重算当前组全部 ${p.segmentCount} 段路径`,
      shortcut: 'R',
      keywords: 'replan floyd astar',
      action: p.handleReplanAll,
    },
    ...SPEED_PRESETS.map((sp) => ({
      id: `spd-${sp.id}`,
      category: 'VEL',
      title: `全赛程速度档位：${sp.label} ${sp.vMax.toFixed(2)} m/s`,
      keywords: `speed velocity ${sp.vMax} ${sp.label}`,
      action: () => {
        p.applyGlobalMaxVel(sp.vMax);
        p.pushToast(`当前路线组全 ${p.segmentCount} 段速度档位已切换为 ${sp.vMax.toFixed(2)} m/s`, 'info');
      },
    })),
    {
      id: 'vision-panel',
      category: 'VIS',
      title: p.activeWorkspace === 'vision' ? '返回底盘路径规划工作台' : '打开视觉矫正流与调参工作台',
      subtitle: `连接树莓派 ${p.visionUrl}`,
      keywords: 'vision video camera lab ring 视觉',
      action: () => {
        p.setMonitorMode(false);
        p.setActiveWorkspace((ws) => (ws === 'vision' ? 'planner' : 'vision'));
      },
    },
    {
      id: 'logs',
      category: 'COMM',
      title: p.showLogs ? '收起底部串口日志抽屉' : '展开底部串口日志抽屉',
      shortcut: 'L',
      keywords: 'log serial console',
      action: () => p.setShowLogs((v) => !v),
    },
    {
      id: 'theme',
      category: 'UI',
      title: '切换深色 / 浅色 / 跟随系统主题',
      keywords: 'theme dark light',
      action: p.cycleTheme,
    },
    {
      id: 'perf',
      category: 'UI',
      title: `${p.perfLite ? '关闭' : '开启'}省电渲染模式`,
      keywords: 'perf lite',
      action: () => p.setPerfLite((v) => !v),
    },
    {
      id: 'estop',
      category: 'SAFE',
      title: '紧急制动 E-STOP（最高优先级切断运动）',
      danger: true,
      keywords: 'estop emergency stop',
      action: p.emergencyStop,
    },
  ];
}
