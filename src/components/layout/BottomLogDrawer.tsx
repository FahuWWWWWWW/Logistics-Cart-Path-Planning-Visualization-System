import React, { useState, useRef, useEffect, useMemo } from 'react';
import { LogEntry } from '../../types';

interface BottomLogDrawerProps {
  isOpen: boolean;
  logs: LogEntry[];
  onClose: () => void;
  onClear: () => void;
  onExport: () => void;
}

const LOG_HEIGHT_KEY = 'gc2027_log_drawer_height_v1';
const MIN_LOG_H = 120;
const MAX_LOG_H = 380;
const DEFAULT_LOG_H = 196;

const BottomLogDrawer: React.FC<BottomLogDrawerProps> = ({
  isOpen,
  logs,
  onClose,
  onClear,
  onExport,
}) => {
  const [dirFilter, setDirFilter] = useState<'ALL' | 'TX' | 'RX' | 'SYS'>('ALL');
  const [hideHighFreq, setHideHighFreq] = useState(true);
  const [keyword, setKeyword] = useState('');
  const [height, setHeight] = useState<number>(() => {
    const saved = Number(localStorage.getItem(LOG_HEIGHT_KEY));
    return Number.isFinite(saved) && saved >= MIN_LOG_H && saved <= MAX_LOG_H ? saved : DEFAULT_LOG_H;
  });
  const draggingRef = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const maxDynamic = Math.min(MAX_LOG_H, Math.max(MIN_LOG_H, window.innerHeight - 260));
      setHeight(Math.max(MIN_LOG_H, Math.min(maxDynamic, window.innerHeight - e.clientY)));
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
    localStorage.setItem(LOG_HEIGHT_KEY, String(height));
  }, [height]);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return logs.filter((l) => {
      if (dirFilter !== 'ALL' && l.direction !== dirFilter) return false;
      if (hideHighFreq && (l.frameType === 'TELEMETRY' || l.frameType === 'HEARTBEAT')) {
        return false;
      }
      if (kw && !l.raw.toLowerCase().includes(kw) && !(l.frameType?.toLowerCase().includes(kw))) {
        return false;
      }
      return true;
    });
  }, [logs, dirFilter, hideHighFreq, keyword]);

  useEffect(() => {
    if (isOpen) {
      endRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [filtered.length, isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="relative shrink-0 border-t flex flex-col"
      style={{ height, backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
    >
      {/* 顶部可拖拽调高边缘（支持双击恢复默认高度） */}
      <div
        onMouseDown={() => {
          draggingRef.current = true;
          document.body.style.cursor = 'row-resize';
          document.body.style.userSelect = 'none';
        }}
        onDoubleClick={() => setHeight(DEFAULT_LOG_H)}
        title="上下拖拽调整日志抽屉高度 · 双击恢复默认高度"
        className="absolute top-0 left-0 right-0 h-1.5 z-20 cursor-row-resize hover:bg-[var(--cyan-border)] transition-colors"
      />

      {/* 抽屉标题与筛选条（支持窄窗平滑换行，绝不挤飞右侧按钮） */}
      <div
        className="px-3 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-[11px]"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-display font-bold tracking-wider uppercase text-[11px]" style={{ color: 'var(--text-primary)' }}>
            SERIAL // LOG
          </span>
          <div className="inline-flex gap-1">
            {(['ALL', 'TX', 'RX', 'SYS'] as const).map((d) => (
              <button
                key={d}
                onClick={() => setDirFilter(d)}
                className={`wb-chip-btn !px-2 ${dirFilter === d ? 'active' : ''}`}
              >
                {d === 'ALL' ? '全部' : d}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1 cursor-pointer select-none whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
            <input
              type="checkbox"
              checked={hideHighFreq}
              onChange={(e) => setHideHighFreq(e.target.checked)}
            />
            <span>隐藏高频遥测</span>
          </label>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="过滤帧类型或关键字…"
            className="wb-input text-[11px] !py-0.5 w-32 sm:w-44"
          />
          <button onClick={onExport} className="wb-btn text-[10.5px] !py-0.5 !px-2.5">
            导出
          </button>
          <button onClick={onClear} className="wb-btn text-[10.5px] !py-0.5 !px-2.5">
            清空
          </button>
          <button onClick={onClose} className="wb-btn text-[10.5px] !py-0.5 !px-2.5">
            收起
          </button>
        </div>
      </div>

      {/* 日志内容区 */}
      <div className="flex-1 overflow-y-auto px-3 py-1.5 font-mono-num text-[11px] space-y-1">
        {filtered.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
            暂无匹配的通信日志
          </div>
        ) : (
          filtered.map((entry) => {
            const dirColor =
              entry.direction === 'TX'
                ? 'var(--accent-text)'
                : entry.direction === 'RX'
                  ? 'var(--success)'
                  : 'var(--warning)';
            return (
              <div
                key={entry.id}
                className="flex items-start gap-2 px-2 py-0.5 rounded hover:bg-[var(--bg-hover)]"
              >
                <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>
                  {entry.timestamp}
                </span>
                <span className="shrink-0 font-bold w-7" style={{ color: dirColor }}>
                  {entry.direction}
                </span>
                {entry.frameType && (
                  <span className="shrink-0 px-1.5 rounded text-[10px] font-semibold" style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}>
                    {entry.frameType}
                  </span>
                )}
                <span className="break-all" style={{ color: 'var(--text-secondary)' }}>
                  {entry.summary}
                </span>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
};

export default BottomLogDrawer;
