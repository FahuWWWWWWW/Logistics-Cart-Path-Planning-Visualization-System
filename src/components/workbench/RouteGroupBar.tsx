import React, { useState, useRef, useEffect } from 'react';
import { Check, Copy, Layers, Pencil, Plus, RefreshCw, Trash2, Undo2, X } from 'lucide-react';
import { RouteGroup, RouteGroupTemplateId } from '../../types';

interface RouteGroupBarProps {
  groups: RouteGroup[];
  activeGroup: RouteGroup;
  canUndo: boolean;
  undoCount: number;
  onSelectGroup: (groupId: string) => void;
  onCreateGroup: (template: RouteGroupTemplateId) => void;
  onDuplicateGroup: () => void;
  onRenameGroup: (groupId: string, name: string) => void;
  onDeleteGroup: (groupId: string) => void;
  onSyncLatestBaseline: () => void;
  onUndo: () => void;
}

const TEMPLATE_OPTIONS: { id: RouteGroupTemplateId; title: string; desc: string }[] = [
  { id: 'full8_p1', title: '标准 8 段 · 启停区 1', desc: '右下 180° · 0.88 m/s · R=0.16m' },
  { id: 'full8_p2', title: '标准 8 段 · 启停区 2', desc: '左下 180° (X=0.180) · 0.88 m/s · R=0.16m' },
  { id: 'batch1_4', title: '第一批单测 (4 段)', desc: '启停→QR→原料→粗加工→暂存' },
  { id: 'single1', title: '自由单段测试 (1 段)', desc: '最小起点模板，可自由追加任意段' },
];

const RouteGroupBar: React.FC<RouteGroupBarProps> = ({
  groups,
  activeGroup,
  canUndo,
  undoCount,
  onSelectGroup,
  onCreateGroup,
  onDuplicateGroup,
  onRenameGroup,
  onDeleteGroup,
  onSyncLatestBaseline,
  onUndo,
}) => {
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(activeGroup.name);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraftName(activeGroup.name);
    setRenaming(false);
  }, [activeGroup.id, activeGroup.name]);

  useEffect(() => {
    if (!showNewMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowNewMenu(false);
      }
    };
    window.addEventListener('mousedown', onDocClick);
    return () => window.removeEventListener('mousedown', onDocClick);
  }, [showNewMenu]);

  const commitRename = () => {
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== activeGroup.name) {
      onRenameGroup(activeGroup.id, trimmed);
    }
    setRenaming(false);
  };

  return (
    <div
      className="px-3 py-2 border-b space-y-1.5 shrink-0 select-none"
      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
    >
      {/* 第一行：路线组选择器 + 撤销按钮 */}
      <div className="flex items-center gap-1.5">
        <Layers className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-text)' }} />
        {renaming ? (
          <div className="flex-1 flex items-center gap-1 min-w-0">
            <input
              type="text"
              value={draftName}
              autoFocus
              maxLength={32}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') {
                  setDraftName(activeGroup.name);
                  setRenaming(false);
                }
              }}
              className="flex-1 min-w-0 px-2 py-0.5 rounded-md text-xs border outline-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--accent-border)',
                color: 'var(--text-primary)',
              }}
            />
            <button
              type="button"
              onClick={commitRename}
              className="p-1 rounded hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--success)' }}
              title="保存名称 (Enter)"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setDraftName(activeGroup.name);
                setRenaming(false);
              }}
              className="p-1 rounded hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
              title="取消 (Esc)"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <select
            value={activeGroup.id}
            onChange={(e) => onSelectGroup(e.target.value)}
            className="flex-1 min-w-0 px-2 py-1 rounded-lg border text-xs font-semibold cursor-pointer truncate"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            title="切换路线组方案（每组独立保存启停区、段序列、工位微调与障碍）"
          >
            {groups.map((g, idx) => (
              <option key={g.id} value={g.id}>
                [{idx + 1}] {g.name} ({g.segments.length}段)
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          className="wb-btn text-[11px] !py-1 !px-2 shrink-0"
          title={canUndo ? `撤销上一步编辑 (Ctrl+Z，可撤销 ${undoCount} 步)` : '暂无可撤销操作 (Ctrl+Z)'}
        >
          <Undo2 className="w-3 h-3" />
          <span className="font-mono-num">{canUndo ? undoCount : '撤销'}</span>
        </button>
      </div>

      {/* 第二行：新建模板 / 复制 / 改名 / 删除 */}
      <div className="flex items-center justify-between gap-1 text-[10px]">
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setShowNewMenu((v) => !v)}
            className="wb-btn text-[10px] !py-0.5 !px-2"
            title="基于模板新建路线组"
          >
            <Plus className="w-3 h-3" />
            <span>新建组</span>
          </button>

          {showNewMenu && (
            <div
              className="hud-dock absolute left-0 top-full mt-1.5 z-40 w-60 rounded-xl p-1.5 space-y-1"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
            >
              <div className="px-2 py-0.5 text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                选择新路线组模板
              </div>
              {TEMPLATE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onCreateGroup(opt.id);
                    setShowNewMenu(false);
                  }}
                  className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {opt.title}
                  </div>
                  <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    {opt.desc}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onSyncLatestBaseline}
            className="wb-btn text-[10px] !py-0.5 !px-1.5"
            title="一键同步所有路线组至最新实车基准（P2 0.180/180° + 3工位精校，保留自定义障碍与绕障）"
          >
            <RefreshCw className="w-2.5 h-2.5" />
            <span>同步基准</span>
          </button>
          <button
            type="button"
            onClick={onDuplicateGroup}
            className="wb-btn text-[10px] !py-0.5 !px-2"
            title="复制当前路线组为新方案"
          >
            <Copy className="w-2.5 h-2.5" />
            <span>复制</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDraftName(activeGroup.name);
              setRenaming(true);
            }}
            className="wb-btn text-[10px] !py-0.5 !px-2"
            title="重命名当前路线组"
          >
            <Pencil className="w-2.5 h-2.5" />
            <span>改名</span>
          </button>
          <button
            type="button"
            disabled={groups.length <= 1}
            onClick={() => onDeleteGroup(activeGroup.id)}
            className="wb-btn text-[10px] !py-0.5 !px-1.5"
            style={{ color: groups.length > 1 ? 'var(--danger)' : undefined }}
            title={groups.length > 1 ? '删除当前路线组' : '至少保留 1 个路线组'}
          >
            <Trash2 className="w-2.5 h-2.5" />
          </button>
        </div>
      </div>
    </div>
  );
};

export default RouteGroupBar;
