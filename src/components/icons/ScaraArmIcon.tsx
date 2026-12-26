import React from 'react';

interface ScaraArmIconProps {
  className?: string;
  style?: React.CSSProperties;
}

/**
 * 极简五杆并联 SCARA 机械臂俯视几何图标（替代默认卡通 Bot 图标）
 * 线宽 1.6、方头折角，与全局锐利工业图标风格统一
 */
export const ScaraArmIcon: React.FC<ScaraArmIconProps> = ({ className = 'w-4 h-4', style }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    style={style}
    aria-hidden="true"
  >
    {/* 底座与双驱动电机横梁 */}
    <path d="M5 19h14" />
    <rect x="6.5" y="16.5" width="3" height="3" />
    <rect x="14.5" y="16.5" width="3" height="3" />
    {/* 左右对称并联五杆连杆 */}
    <path d="M8 16.5 4.5 11.5 12 6" />
    <path d="M16 16.5 19.5 11.5 12 6" />
    {/* 末端执行器精密靶环 */}
    <circle cx="12" cy="5.5" r="2.1" />
  </svg>
);

export default ScaraArmIcon;
