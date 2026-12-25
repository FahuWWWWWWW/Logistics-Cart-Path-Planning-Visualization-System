import React, { useState, useEffect } from 'react';
import { Check, Copy, GitCompareArrows, Layers, Pencil, Plus, RefreshCw, Trash2, Undo2, X } from 'lucide-react';
import { RouteGroup } from '../../types';

interface RouteGroupBarProps {
  groups: RouteGroup[];
  activeGroup: RouteGroup;
  canUndo: boolean;
  undoCount: number;
  isDirty?: boolean;
  hasGhost?: boolean;
  onSelectGroup: (groupId: string) => void;
  onOpenCreateModal: () => void;
  onOpenCompareModal: () => void;
  onDuplicateGroup: () => void;
  onRenameGroup: (groupId: string, name: string) => void;
  onDeleteGroup: (groupId: string) => void;
  onSyncLatestBaseline: () => void;
  onUndo: () => void;
}

const RouteGroupBar: React.FC<RouteGroupBarProps> = ({
  groups,
  activeGroup,
  canUndo,
  undoCount,
  isDirty = false,
  hasGhost = false,
  onSelectGroup,
  onOpenCreateModal,
  onOpenCompareModal,
  onDuplicateGroup,
  onRenameGroup,
  onDeleteGroup,
  onSyncLatestBaseline,
  onUndo,
}) => {
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(activeGroup.name);

  useEffect(() => {
    setDraftName(activeGroup.name);
    setRenaming(false);
  }, [activeGroup.id, activeGroup.name]);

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

      {/* 第二行：新建自定义组 / 对比体检 / 同步基准 / 复制 / 改名 / 删除 */}
      <div className="flex items-center justify-between gap-1 text-[10px]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenCreateModal}
            className="wb-btn wb-btn-active text-[10px] !py-0.5 !px-2"
            title="打开自定义新建路线组配置向导"
          >
            <Plus className="w-3 h-3" />
            <span>新建组</span>
          </button>
          <button
            type="button"
            onClick={onOpenCompareModal}
            className={`wb-btn text-[10px] !py-0.5 !px-1.5 relative ${hasGhost ? 'wb-btn-active' : ''}`}
            title="多路线组横向对比、画布 Ghost 叠画与赛前 3 秒一键体检"
          >
            <GitCompareArrows className="w-2.5 h-2.5" />
            <span>对比/体检</span>
            {isDirty && (
              <span
                className="w-1.5 h-1.5 rounded-full inline-block"
                style={{ backgroundColor: 'var(--warning)' }}
                title="当前路线修改后尚未固化到 Flash 或导出 .h"
              />
            )}
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onSyncLatestBaseline}
            className="wb-btn text-[10px] !py-0.5 !px-1.5"
            title="一键同步所有路线组至最新国赛基准（P2 0.150/180° + F 2.130 + 3工位精校，保留自定义障碍与绕障）"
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
