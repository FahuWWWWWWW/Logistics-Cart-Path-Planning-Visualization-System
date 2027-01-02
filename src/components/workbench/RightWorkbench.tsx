import React, { useState, useEffect, useRef } from 'react';
import {
  ConChevronLeftIcon,
  ConChevronRightIcon,
  ConMapIcon,
  ConRadioIcon,
  ConRouteIcon,
} from '../icons/ConstructivismIcons';
import { ModuleManualButton } from '../ModuleManualModal';

export type WorkbenchTab = 'segments' | 'serial' | 'field';

interface RightWorkbenchProps {
  activeTab: WorkbenchTab;
  onTabChange: (tab: WorkbenchTab) => void;
  isSerialConnected: boolean;
  unsafeSegmentCount: number;
  topExtra?: React.ReactNode;
  segmentsContent: React.ReactNode;
  serialContent: React.ReactNode;
  fieldContent: React.ReactNode;
}

const WIDTH_KEY = 'gc2027_inspector_width_v1';
const MIN_INSPECTOR_W = 280;
const DEFAULT_INSPECTOR_W = 400;
const COMPACT_INSPECTOR_W = 312;
const MIN_STAGE_RESERVE_W = 520; // 为左侧 Rail + 中间 2.4m 舞台留足保底可视空间

function computeMaxInspectorWidth(): number {
  if (typeof window === 'undefined') return 560;
  if (window.innerWidth <= 1120) {
    return 320;
  }
  return Math.max(MIN_INSPECTOR_W, Math.min(560, window.innerWidth - MIN_STAGE_RESERVE_W));
}

function clampInspectorWidth(w: number): number {
  return Math.max(MIN_INSPECTOR_W, Math.min(computeMaxInspectorWidth(), w));
}

const RightWorkbench: React.FC<RightWorkbenchProps> = ({
  activeTab,
  onTabChange,
  isSerialConnected,
  unsafeSegmentCount,
  topExtra,
  segmentsContent,
  serialContent,
  fieldContent,
}) => {
  const [width, setWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem(WIDTH_KEY));
    const fallback =
      typeof window !== 'undefined' && window.innerWidth <= 1120
        ? COMPACT_INSPECTOR_W
        : DEFAULT_INSPECTOR_W;
    const base = Number.isFinite(saved) && saved >= MIN_INSPECTOR_W ? saved : fallback;
    return clampInspectorWidth(base);
  });
  const [collapsed, setCollapsed] = useState(false);
  const draggingRef = useRef(false);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      setWidth(clampInspectorWidth(window.innerWidth - e.clientX));
    };
    const onUp = () => {
      if (draggingRef.current) {
        draggingRef.current = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      }
    };
    const onResize = () => {
      setWidth((prev) => clampInspectorWidth(prev));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem(WIDTH_KEY, String(width));
  }, [width]);

  const tabs: {
    id: WorkbenchTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    dot?: string;
  }[] = [
    {
      id: 'segments',
      label: '分段路线',
      icon: ConRouteIcon,
      dot: unsafeSegmentCount > 0 ? 'var(--danger)' : undefined,
    },
    {
      id: 'serial',
      label: '实车联调',
      icon: ConRadioIcon,
      dot: isSerialConnected ? 'var(--success)' : undefined,
    },
    {
      id: 'field',
      label: '场地导出',
      icon: ConMapIcon,
    },
  ];

  if (collapsed) {
    return (
      <div
        className="w-10 shrink-0 border-l flex flex-col items-center py-3 gap-2 select-none"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <button
          onClick={() => setCollapsed(false)}
          className="w-7 h-7 rounded-full flex items-center justify-center transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--accent)' }}
          title="展开右侧属性检查器"
        >
          <ConChevronLeftIcon className="w-4 h-4" />
        </button>
        <div className="w-5 h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => {
                onTabChange(t.id);
                setCollapsed(false);
              }}
              className="relative w-7 h-7 rounded-full flex items-center justify-center transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                color: active ? 'var(--accent)' : 'var(--text-muted)',
                backgroundColor: active ? 'var(--accent-soft)' : undefined,
              }}
              title={t.label}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.dot && (
                <span
                  className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: t.dot }}
                />
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <aside
      className="relative shrink-0 border-l-4 flex flex-col overflow-hidden"
      style={{
        width,
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
      }}
    >
      {/* 可拖拽左边缘分隔条（统一 Pointer Events 兼容触控拖拽 · 双击恢复默认宽） */}
      <div
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          draggingRef.current = true;
          document.body.style.cursor = 'col-resize';
          document.body.style.userSelect = 'none';
        }}
        onDoubleClick={() => setWidth(clampInspectorWidth(DEFAULT_INSPECTOR_W))}
        title="左右拖拽调整属性检查器宽度 · 双击恢复默认宽度"
        style={{ touchAction: 'none' }}
        className="absolute left-0 top-0 bottom-0 w-3 z-20 cursor-col-resize hover:bg-[var(--color-poster-red)] transition-colors"
      />

      {/* 构成主义硬派三页签栏（4px 粗黑底分隔 + 红黑反转选中块） */}
      <div
        className="px-2 h-12 border-b-4 flex items-center justify-between gap-1.5 shrink-0 select-none"
        style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <div className="flex-1 flex items-center gap-1.5 h-7">
          {tabs.map((t) => {
            const Icon = t.icon;
            const isActive = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => onTabChange(t.id)}
                className={`relative flex-1 h-full inline-flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wide border-2 transition-all duration-100 ease-linear cursor-pointer ${
                  isActive ? 'con-angle-neg3 con-on-red' : 'hover:bg-[var(--color-gold)] hover:text-[#1a1a1a]'
                }`}
                style={{
                  backgroundColor: isActive ? 'var(--color-poster-red)' : 'var(--bg-surface)',
                  color: isActive ? 'var(--color-aged-paper)' : 'var(--text-primary)',
                  borderColor: 'var(--border-strong)',
                  boxShadow: isActive ? '3px 3px 0 var(--border-strong)' : 'none',
                }}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.label}</span>
                {t.dot && (
                  <span
                    className="inline-block w-2 h-2 shrink-0"
                    style={{
                      backgroundColor: isActive ? 'var(--color-gold)' : t.dot,
                      border: '1px solid var(--border-strong)',
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>

        <ModuleManualButton manualId="planner-workbench" compact className="shrink-0" />

        <button
          onClick={() => setCollapsed(true)}
          className="wb-icon-btn shrink-0"
          title="收起属性检查器，最大化画布视野"
        >
          <ConChevronRightIcon className="w-4 h-4" />
        </button>
      </div>

      {/* 顶部全局路线组管理条 */}
      {topExtra}

      {/* 内容区 */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        <div key={activeTab} className="lucian-fade-in">
          {activeTab === 'segments' && segmentsContent}
          {activeTab === 'serial' && serialContent}
          {activeTab === 'field' && fieldContent}
        </div>
      </div>
    </aside>
  );
};

export default RightWorkbench;
