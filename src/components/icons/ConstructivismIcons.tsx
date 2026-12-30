import React from 'react';

export interface ConIconProps extends React.SVGProps<SVGSVGElement> {
  className?: string;
}

/**
 * 构成主义（Constructivism）双色工业版画 SVG 图标套件
 * 设计规范：
 * - 100% 锐角多边形与硬切块（零圆角、零细软圆线，模拟 1920s 苏联木刻海报与机械铭牌）
 * - 主剪影使用 currentColor（旧纸底=墨黑 #1a1a1a，红/黑底=旧纸 #f2e8d5）
 * - 点缀几何块使用 var(--con-accent-ink, #cc0000)（红底容器自动切工业金 #d4a843，绝不红撞红）
 */
const ACC = 'var(--con-accent-ink, #cc0000)';
const GOLD = 'var(--color-gold, #d4a843)';

const baseProps = (props: ConIconProps): React.SVGProps<SVGSVGElement> => ({
  viewBox: '0 0 24 24',
  fill: 'none',
  xmlns: 'http://www.w3.org/2000/svg',
  'aria-hidden': true,
  ...props,
});

/* ==================== 1. 左侧工作台导航 ==================== */

/** 路径规划：硬折轨道块 + 宣传红终点方章 */
export const ConRouteIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="2" y="15" width="6" height="6" fill="currentColor" />
    <path d="M5 15V9H16V5H19V12H8V15H5Z" fill="currentColor" />
    <rect x="15" y="2" width="7" height="7" fill={ACC} />
    <rect x="17" y="4" width="3" height="3" fill="currentColor" />
  </svg>
);

/** SCARA / 视觉：工业光学取景切块 + 红快门角 */
export const ConCameraIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="2,6 8,6 10,3 17,3 17,6 22,6 22,20 2,20" fill="currentColor" />
    <polygon points="8,10 16,10 16,17 8,17" fill={ACC} />
    <rect x="10.5" y="12" width="3" height="3" fill="currentColor" />
    <rect x="18" y="8" width="2" height="2" fill={GOLD} />
  </svg>
);

/** 硬件诊断：工业硬折脉冲 + 红峰三角 */
export const ConDiagIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="1,13 6,13 9,5 13,18 16,11 23,11 23,14 18,14 13,22 9,10 7,16 1,16" fill="currentColor" />
    <polygon points="8,3 12,3 10,8" fill={ACC} />
    <rect x="18" y="4" width="4" height="4" fill={ACC} />
  </svg>
);

/** Pi 7寸屏：硬朗监视器外框 + 宣传红扫描块 */
export const ConPiScreenIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <path d="M2 3H22V17H2V3ZM5 6V14H19V6H5Z" fill="currentColor" />
    <rect x="7" y="8" width="6" height="4" fill={ACC} />
    <rect x="14" y="8" width="3" height="2" fill={GOLD} />
    <rect x="7" y="19" width="10" height="3" fill="currentColor" />
  </svg>
);

/** 手动遥控 / SBUS：硬折工业遥控器剪影 + 顶部天线 + 双摇杆红/金切块 */
export const ConRcIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="10.5" y="2" width="3" height="5" fill={ACC} />
    <rect x="8" y="4" width="8" height="2" fill="currentColor" />
    <polygon points="2,7 22,7 22,19 18,21 15,17 9,17 6,21 2,19" fill="currentColor" />
    <rect x="5" y="10" width="5" height="5" fill={ACC} />
    <rect x="6.5" y="11.5" width="2" height="2" fill="currentColor" />
    <rect x="14" y="10" width="5" height="5" fill={GOLD} />
    <rect x="15.5" y="11.5" width="2" height="2" fill="currentColor" />
  </svg>
);

/* ==================== 2. 顶栏全局核心操作 ==================== */

/** PC 控制台 */
export const ConPcIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <path d="M3 4H21V16H3V4ZM6 7V13H18V7H6Z" fill="currentColor" />
    <rect x="1" y="18" width="22" height="3" fill="currentColor" />
    <rect x="8" y="9" width="5" height="2" fill={ACC} />
  </svg>
);

/** 树莓派芯片 */
export const ConChipIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="6" y="6" width="12" height="12" fill="currentColor" />
    <rect x="9" y="9" width="6" height="6" fill={ACC} />
    <path d="M8 2H10V5H8V2ZM14 2H16V5H14V2ZM8 19H10V22H8V19ZM14 19H16V22H14V19ZM2 8H5V10H2V8ZM2 14H5V16H2V14ZM19 8H22V10H19V8ZM19 14H22V16H19V14Z" fill="currentColor" />
  </svg>
);

/** 安全护盾（通过） */
export const ConShieldOkIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="12,2 21,5 21,13 12,22 3,13 3,5" fill="currentColor" />
    <polygon points="10.5,14.5 7,11 9,9 10.5,10.5 15.5,6 17.5,8" fill={GOLD} />
  </svg>
);

/** 安全警报（碰撞） */
export const ConShieldWarnIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="12,2 22,20 2,20" fill={ACC} />
    <rect x="10.5" y="8" width="3" height="6" fill="currentColor" />
    <rect x="10.5" y="15.5" width="3" height="2.8" fill="currentColor" />
  </svg>
);

/** 搜索指令 */
export const ConSearchIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <path d="M3 3H15V15H3V3ZM6 6V12H12V6H6Z" fill="currentColor" />
    <polygon points="15,13 22,20 20,22 13,15" fill={ACC} />
  </svg>
);

/** 打开 JSON 文件 */
export const ConFolderIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="2,4 10,4 12,7 22,7 22,20 2,20" fill="currentColor" />
    <rect x="5" y="10" width="14" height="3" fill={ACC} />
  </svg>
);

/** 保存 JSON */
export const ConSaveIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="3,3 17,3 21,7 21,21 3,21" fill="currentColor" />
    <rect x="7" y="3" width="8" height="6" fill={GOLD} />
    <rect x="6" y="13" width="12" height="5" fill={ACC} />
  </svg>
);

/** 导出 .H 头文件 */
export const ConExportCodeIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="3,2 15,2 21,8 21,22 3,22" fill="currentColor" />
    <polygon points="14,2 21,9 14,9" fill={ACC} />
    <path d="M7 12L10 15L7 18V16L8.2 15L7 14V12ZM12 16H17V18H12V16Z" fill={ACC} />
  </svg>
);

/** 对比 / 体检 */
export const ConCompareIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="2" y="4" width="9" height="16" fill="currentColor" />
    <rect x="13" y="4" width="9" height="16" fill={ACC} />
    <polygon points="8,11 16,11 13,8 15,8 19,12 15,16 13,16 16,13 8,13" fill={GOLD} />
  </svg>
);

/** 赛程剧本总表 */
export const ConPlaybookIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="4" y="4" width="16" height="18" fill="currentColor" />
    <rect x="8" y="2" width="8" height="4" fill={ACC} />
    <rect x="7" y="9" width="10" height="2.5" fill={GOLD} />
    <rect x="7" y="13.5" width="10" height="2.5" fill={ACC} />
    <rect x="7" y="18" width="6" height="2" fill={GOLD} />
  </svg>
);

/** 更多工具（三方块横列） */
export const ConMoreIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="2" y="9" width="5" height="6" fill="currentColor" />
    <rect x="9.5" y="9" width="5" height="6" fill={ACC} />
    <rect x="17" y="9" width="5" height="6" fill="currentColor" />
  </svg>
);

/** 紧急停止 E-STOP：八角重印章 + 惊叹号 */
export const ConEstopIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="7,2 17,2 22,7 22,17 17,22 7,22 2,17 2,7" fill="currentColor" />
    <rect x="10.5" y="6" width="3" height="7" fill={ACC} />
    <rect x="10.5" y="15" width="3" height="3" fill={GOLD} />
  </svg>
);

/** 安装 PWA / 应用窗口 */
export const ConInstallIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <path d="M2 3H22V21H2V3ZM5 8V18H19V8H5Z" fill="currentColor" />
    <polygon points="10.5,10 13.5,10 13.5,13 16,13 12,17 8,13 10.5,13" fill={ACC} />
  </svg>
);

/** 主题：白日印刷（太阳几何放射块） */
export const ConThemeSunIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="7" y="7" width="10" height="10" fill={ACC} />
    <path d="M11 1H13V5H11V1ZM11 19H13V23H11V19ZM1 11H5V13H1V11ZM19 11H23V13H19V11ZM3.5 3.5L6.5 6.5L5 8L2 5L3.5 3.5ZM17.5 17.5L20.5 20.5L19 22L16 19L17.5 17.5ZM20.5 3.5L22 5L19 8L17.5 6.5L20.5 3.5ZM6.5 17.5L8 19L5 22L3.5 20.5L6.5 17.5Z" fill="currentColor" />
  </svg>
);

/** 主题：墨黑反印（硬切弦月块） */
export const ConThemeMoonIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="14,2 4,8 4,18 14,22 21,18 13,15 13,9 21,6" fill="currentColor" />
    <rect x="15" y="9" width="5" height="5" fill={ACC} />
  </svg>
);

/** 主题：跟随系统 */
export const ConThemeAutoIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="3,3 21,3 3,21" fill="currentColor" />
    <polygon points="21,3 21,21 3,21" fill={ACC} />
  </svg>
);

/* ==================== 3. 画布左侧编辑工具坞 ==================== */

/** 1 · 拖拽选择指针（刀锋锐三角 + 红尾块） */
export const ConPointerIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="4,2 20,12 13,14 10,21" fill="currentColor" />
    <polygon points="13,14 19,20 16,22 10,16" fill={ACC} />
  </svg>
);

/** 2 · 封锁拓扑走廊（硬方框斜斩） */
export const ConBanEdgeIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <path d="M3 3H21V21H3V3ZM6 6V18H18V6H6Z" fill="currentColor" />
    <polygon points="5,7 7,5 19,17 17,19" fill={ACC} />
  </svg>
);

/** 3 · 放置障碍物（构成主义硬立方体块） */
export const ConObstacleIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="12,2 21,7 12,12 3,7" fill={ACC} />
    <polygon points="3,8.5 11.2,13 11.2,22 3,17.5" fill="currentColor" />
    <polygon points="21,8.5 12.8,13 12.8,22 21,17.5" fill={GOLD} />
  </svg>
);

/** 4 · 擦除障碍（斜切硬块橡皮） */
export const ConEraserIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="13,3 21,11 12,20 4,12" fill="currentColor" />
    <polygon points="4,12 12,20 8,20 2,14" fill={ACC} />
    <rect x="11" y="18" width="11" height="3" fill="currentColor" />
  </svg>
);

/** 5 · 单点直达准星 */
export const ConTargetIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <path d="M10.5 1H13.5V7H10.5V1ZM10.5 17H13.5V23H10.5V17ZM1 10.5H7V13.5H1V10.5ZM17 10.5H23V13.5H17V10.5Z" fill="currentColor" />
    <rect x="8.5" y="8.5" width="7" height="7" fill={ACC} />
  </svg>
);

/** 6 · 拖摆发车车体位姿（四向机械箭头） */
export const ConStartPoseIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="12,1 16,6 13.5,6 13.5,10.5 18,10.5 18,8 23,12 18,16 18,13.5 13.5,13.5 13.5,18 16,18 12,23 8,18 10.5,18 10.5,13.5 6,13.5 6,16 1,12 6,8 6,10.5 10.5,10.5 10.5,6 8,6" fill="currentColor" />
    <rect x="9.5" y="9.5" width="5" height="5" fill={ACC} />
  </svg>
);

/** 栅格 A* 引擎 */
export const ConGridAstarIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="3" y="3" width="8" height="8" fill="currentColor" />
    <rect x="13" y="3" width="8" height="8" fill={ACC} />
    <rect x="3" y="13" width="8" height="8" fill={GOLD} />
    <rect x="13" y="13" width="8" height="8" fill="currentColor" />
  </svg>
);

/** 全部重算 / 刷新 */
export const ConReplanIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="3,4 17,4 17,1 22,6 17,11 17,8 7,8 7,12 3,12" fill="currentColor" />
    <polygon points="21,20 7,20 7,23 2,18 7,13 7,16 17,16 17,12 21,12" fill={ACC} />
  </svg>
);

/* ==================== 4. 舞台顶条、播放条与右侧检查器 ==================== */

/** 速度档位仪表 */
export const ConSpeedGaugeIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="2,18 5,7 12,3 19,7 22,18 18,18 16,10 12,7.5 8,10 6,18" fill="currentColor" />
    <polygon points="11,18 17,8 19,10 14,18" fill={ACC} />
    <rect x="9.5" y="16" width="5" height="4" fill="currentColor" />
  </svg>
);

/** 图层堆叠 */
export const ConLayersIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="12,2 22,7 12,12 2,7" fill={ACC} />
    <polygon points="2,11 12,16 22,11 22,14 12,19 2,14" fill="currentColor" />
    <polygon points="2,16 12,21 22,16 22,19 12,24 2,19" fill="currentColor" />
  </svg>
);

/** 随机障碍交错 */
export const ConRandomObsIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="2,5 9,5 15,15 20,15 20,13 23,17 20,21 20,19 13,19 7,9 2,9" fill="currentColor" />
    <polygon points="2,15 7,15 13,5 20,5 20,3 23,7 20,11 20,9 15,9 9,19 2,19" fill={ACC} />
  </svg>
);

/** 删除 / 垃圾桶 */
export const ConTrashIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="3" y="4" width="18" height="3" fill={ACC} />
    <rect x="8" y="1" width="8" height="3" fill="currentColor" />
    <polygon points="5,8 19,8 18,22 6,22" fill="currentColor" />
    <rect x="9" y="11" width="2" height="8" fill={GOLD} />
    <rect x="13" y="11" width="2" height="8" fill={GOLD} />
  </svg>
);

/** 播放物理仿真（锐三角 + 金角边） */
export const ConPlayIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="4,2 21,12 4,22" fill="currentColor" />
    <polygon points="4,2 11,6 4,10" fill={ACC} />
  </svg>
);

/** 暂停 */
export const ConPauseIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="4" y="3" width="6" height="18" fill="currentColor" />
    <rect x="14" y="3" width="6" height="18" fill={ACC} />
  </svg>
);

/** 复位时间轴 / 撤销 */
export const ConResetIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="9,2 2,8 9,14 9,10 17,10 17,17 8,17 8,21 21,21 21,6 9,6" fill="currentColor" />
    <rect x="3" y="17" width="4" height="4" fill={ACC} />
  </svg>
);

/** 实车联调无线电塔 */
export const ConRadioIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="12,11 17,22 7,22" fill="currentColor" />
    <rect x="10" y="6" width="4" height="5" fill={ACC} />
    <path d="M5 4H8V14H5V4ZM16 4H19V14H16V4ZM1 7H3.5V11H1V7ZM20.5 7H23V11H20.5V7Z" fill="currentColor" />
  </svg>
);

/** 场地导出地图 */
export const ConMapIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="2,4 9,2 9,20 2,22" fill="currentColor" />
    <polygon points="9,2 15,5 15,22 9,20" fill={ACC} />
    <polygon points="15,5 22,2 22,20 15,22" fill="currentColor" />
  </svg>
);

/** 旋转 / 原地转身硬角标 */
export const ConPivotIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="13,2 22,8 13,14 13,10 7,10 7,17 17,17 17,21 3,21 3,6 13,6" fill="currentColor" />
    <rect x="17" y="13" width="4" height="4" fill={ACC} />
  </svg>
);

/** 导入上传 */
export const ConUploadIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="12,2 20,10 15,10 15,16 9,16 9,10 4,10" fill={ACC} />
    <rect x="3" y="18" width="18" height="4" fill="currentColor" />
  </svg>
);

/** 右侧折叠/展开硬三角 */
export const ConChevronRightIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="7,3 19,12 7,21 7,16 12.5,12 7,8" fill="currentColor" />
    <rect x="4" y="9" width="3" height="6" fill={ACC} />
  </svg>
);

export const ConChevronLeftIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="17,3 5,12 17,21 17,16 11.5,12 17,8" fill="currentColor" />
    <rect x="17" y="9" width="3" height="6" fill={ACC} />
  </svg>
);

export const ConChevronDownIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="3,7 12,19 21,7 16,7 12,12.5 8,7" fill="currentColor" />
  </svg>
);

export const ConChevronUpIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="3,17 12,5 21,17 16,17 12,11.5 8,17" fill="currentColor" />
  </svg>
);

/** 新建加号硬十字 */
export const ConPlusIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="10" y="3" width="4" height="18" fill="currentColor" />
    <rect x="3" y="10" width="18" height="4" fill="currentColor" />
    <rect x="10" y="10" width="4" height="4" fill={ACC} />
  </svg>
);

/** 复制重叠块 */
export const ConCopyIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="3" y="3" width="12" height="12" fill="currentColor" />
    <rect x="9" y="9" width="12" height="12" fill={ACC} />
    <rect x="12" y="12" width="6" height="6" fill="currentColor" />
  </svg>
);

/** 重命名编辑刀笔 */
export const ConEditIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="15,2 22,9 10,21 3,21 3,14" fill="currentColor" />
    <polygon points="15,2 22,9 18,13 11,6" fill={ACC} />
  </svg>
);

/** OTA 云更新硬切箭头 */
export const ConOtaIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="2,14 6,8 18,8 22,14 22,19 2,19" fill="currentColor" />
    <polygon points="12,3 18,10 14,10 14,15 10,15 10,10 6,10" fill={ACC} />
  </svg>
);

/* ==================== 5. Electron 无边框窗口控制三态图标 ==================== */

/** 最小化（硬横条） */
export const ConWinMinIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <rect x="4" y="16" width="16" height="3.2" fill="currentColor" />
  </svg>
);

/** 最大化（单硬方窗 + 顶粗栏） */
export const ConWinMaxIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <path d="M3 4H21V20H3V4ZM6 9V17H18V9H6Z" fill="currentColor" />
    <rect x="6" y="5.5" width="12" height="2" fill={ACC} />
  </svg>
);

/** 还原窗口（经典双层重叠窗口） */
export const ConWinRestoreIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    {/* 后层右上方窗 */}
    <path d="M8 3H21V16H18V6H8V3Z" fill={ACC} />
    {/* 前层左下方主窗 */}
    <path d="M3 8H16V21H3V8ZM6 12V18H13V12H6Z" fill="currentColor" />
  </svg>
);

/** 关闭窗口（硬斜叉） */
export const ConWinCloseIcon: React.FC<ConIconProps> = (props) => (
  <svg {...baseProps(props)}>
    <polygon points="4,6.2 6.2,4 12,9.8 17.8,4 20,6.2 14.2,12 20,17.8 17.8,20 12,14.2 6.2,20 4,17.8 9.8,12" fill="currentColor" />
  </svg>
);
