import React, { useState, useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Map, Radio, Route } from 'lucide-react';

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
    return Number.isFinite(saved) && saved >= 330 && saved <= 560 ? saved : 400;
  });
  const [collapsed, setCollapsed] = useState(false);
  const draggingRef = useRef(false);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const next = Math.max(330, Math.min(560, window.innerWidth - e.clientX));
      setWidth(next);
    };
    const onUp = () => {
      if (draggingRef.current) {
        draggingRef.current = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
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
      icon: Route,
      dot: unsafeSegmentCount > 0 ? 'var(--danger)' : undefined,
    },
    {
      id: 'serial',
      label: '实车联调',
      icon: Radio,
      dot: isSerialConnected ? 'var(--success)' : undefined,
    },
    {
      id: 'field',
      label: '场地导出',
      icon: Map,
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
          <ChevronLeft className="w-4 h-4" />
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
      className="relative shrink-0 border-l flex flex-col overflow-hidden"
      style={{
        width,
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* 可拖拽左边缘分隔条 */}
      <div
        onMouseDown={() => {
          draggingRef.current = true;
          document.body.style.cursor = 'col-resize';
          document.body.style.userSelect = 'none';
        }}
        title="左右拖拽调整属性检查器宽度"
        className="absolute left-0 top-0 bottom-0 w-1.5 z-20 cursor-col-resize hover:bg-[var(--accent-soft)] transition-colors"
      />

      {/* 胶囊三页签 + 收起按钮 */}
      <div
        className="px-3 pt-2.5 pb-2 border-b flex items-center gap-1.5 shrink-0 select-none"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="wb-segmented flex-1 grid grid-cols-3">
          {tabs.map((t) => {
            const Icon = t.icon;
            const isActive = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => onTabChange(t.id)}
                className={`wb-seg-btn !py-1.5 ${isActive ? 'active' : ''}`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.label}</span>
                {t.dot && (
                  <span
                    className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: isActive ? 'var(--accent-fg)' : t.dot }}
                  />
                )}
              </button>
            );
          })}
        </div>

        <button
          onClick={() => setCollapsed(true)}
          className="p-1.5 rounded-full transition-colors hover:bg-[var(--bg-hover)] shrink-0"
          style={{ color: 'var(--text-muted)' }}
          title="收起属性检查器，最大化画布视野"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* 顶部全局路线组管理条 */}
      {topExtra}

      {/* 内容区 */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        {activeTab === 'segments' && segmentsContent}
        {activeTab === 'serial' && serialContent}
        {activeTab === 'field' && fieldContent}
      </div>
    </aside>
  );
};

export default RightWorkbench;
