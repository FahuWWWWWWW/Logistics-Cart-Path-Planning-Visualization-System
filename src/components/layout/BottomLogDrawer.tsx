import React, { useState, useRef, useEffect, useMemo } from 'react';
import { LogEntry } from '../../types';

interface BottomLogDrawerProps {
  isOpen: boolean;
  logs: LogEntry[];
  onClose: () => void;
  onClear: () => void;
  onExport: () => void;
}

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
  const endRef = useRef<HTMLDivElement>(null);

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
      className="h-52 shrink-0 border-t flex flex-col"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
    >
      {/* 抽屉标题与筛选条 */}
      <div
        className="px-3 py-1.5 border-b flex items-center justify-between gap-2 text-[11px]"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <div className="flex items-center gap-2">
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            串口与协议监控日志
          </span>
          <div className="inline-flex gap-1">
            {(['ALL', 'TX', 'RX', 'SYS'] as const).map((d) => (
              <button
                key={d}
                onClick={() => setDirFilter(d)}
                className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                  dirFilter === d ? 'wb-btn-active' : 'wb-btn'
                }`}
              >
                {d === 'ALL' ? '全部' : d}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1 cursor-pointer select-none" style={{ color: 'var(--text-muted)' }}>
            <input
              type="checkbox"
              checked={hideHighFreq}
              onChange={(e) => setHideHighFreq(e.target.checked)}
            />
            隐藏高频 TELEMETRY / 心跳
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="过滤帧类型或关键字…"
            className="wb-input text-[11px] py-0.5 w-44"
          />
          <button onClick={onExport} className="wb-btn text-[11px] py-0.5">
            导出
          </button>
          <button onClick={onClear} className="wb-btn text-[11px] py-0.5">
            清空
          </button>
          <button onClick={onClose} className="wb-btn text-[11px] py-0.5 px-2">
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
