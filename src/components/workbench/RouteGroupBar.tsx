import React, { useState, useEffect, useMemo } from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import {
  ConCompareIcon,
  ConCopyIcon,
  ConEditIcon,
  ConLayersIcon,
  ConPlusIcon,
  ConReplanIcon,
  ConResetIcon,
  ConTrashIcon,
} from '../icons/ConstructivismIcons';
import { RouteGroup } from '../../types';
import { hasLegacyOuterCornerCache } from '../../core/routeGroupBuilder';
import ConSelect from '../ui/ConSelect';

/** 去掉方案名末尾重复的 "(8段)" / "（8段）"，改由右侧独立段数微章呈现 */
function formatRouteGroupTitle(name: string): string {
  return name.replace(/\s*[（(]\d+段[）)]\s*$/, '').trim() || name;
}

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
  const hasLegacyOuterCorners = useMemo(() => hasLegacyOuterCornerCache(activeGroup), [activeGroup]);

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
      className="px-3 py-2.5 border-b-[3px] space-y-2.5 shrink-0 select-none"
      style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}
    >
      {/* 第一行：路线组选择器 + 撤销按钮 */}
      <div className="flex items-center gap-2">
        <ConLayersIcon className="w-4 h-4 shrink-0" />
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
          <ConSelect
            value={activeGroup.id}
            onChange={onSelectGroup}
            className="flex-1 min-w-0"
            title="切换路线组方案（每组独立保存启停区、段序列、工位微调与障碍）"
            ariaLabel="选择路线组方案"
            options={groups.map((g, idx) => ({
              value: g.id,
              badge: String(idx + 1).padStart(2, '0'),
              label: formatRouteGroupTitle(g.name),
              meta: `${g.segments.length}段`,
            }))}
          />
        )}

        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          className="wb-btn text-[11px] !py-1 !px-2 shrink-0"
          title={canUndo ? `撤销上一步编辑 (Ctrl+Z，可撤销 ${undoCount} 步)` : '暂无可撤销操作 (Ctrl+Z)'}
        >
          <ConResetIcon className="w-3 h-3" />
          <span className="font-mono-num">{canUndo ? undoCount : '撤销'}</span>
        </button>
      </div>

      {/* 第二行：新建自定义组 / 对比体检 + 4 格组合工具条（消除 4 个散框阴影互踩成一坨黑） */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenCreateModal}
            className="wb-btn wb-btn-active text-[10px] !py-1 !px-2"
            title="打开自定义新建路线组配置向导"
          >
            <ConPlusIcon className="w-3 h-3" />
            <span>新建组</span>
          </button>
          <button
            type="button"
            onClick={onOpenCompareModal}
            className={`wb-btn text-[10px] !py-1 !px-2 relative ${hasGhost ? 'wb-btn-active' : ''}`}
            title="多路线组横向对比、画布 Ghost 叠画与赛前 3 秒一键体检"
          >
            <ConCompareIcon className="w-3 h-3" />
            <span>对比/体检</span>
            {isDirty && (
              <span
                className="w-1.5 h-1.5 inline-block border border-[#1a1a1a]"
                style={{ backgroundColor: 'var(--color-gold)' }}
                title="当前路线修改后尚未固化到 Flash 或导出 .h"
              />
            )}
          </button>
        </div>

        <div className="con-tool-strip">
          <button
            type="button"
            onClick={onSyncLatestBaseline}
            className="con-tool-cell !h-[24px] !min-w-[26px]"
            title="一键同步所有路线组至最新国赛基准（A/C 0.290/2.110 外角 + R=0.20m + P2 0.150/180° + F 2.130，保留自定义障碍与绕障）"
          >
            <ConReplanIcon className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onDuplicateGroup}
            className="con-tool-cell !h-[24px] !min-w-[26px]"
            title="复制当前路线组为新方案"
          >
            <ConCopyIcon className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setDraftName(activeGroup.name);
              setRenaming(true);
            }}
            className="con-tool-cell !h-[24px] !min-w-[26px]"
            title="重命名当前路线组"
          >
            <ConEditIcon className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={groups.length <= 1}
            onClick={() => onDeleteGroup(activeGroup.id)}
            className="con-tool-cell !h-[24px] !min-w-[26px]"
            title={groups.length > 1 ? '删除当前路线组' : '至少保留 1 个路线组'}
          >
            <ConTrashIcon className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 旧版 A/C (0.320/2.080, R=0.16m) 缓存告警条：防止固化 Flash 时将旧外角坐标写回单片机 */}
      {hasLegacyOuterCorners && (
        <div
          className="px-2 py-1 rounded-[4px] border flex items-center justify-between gap-2 text-[10px]"
          style={{
            backgroundColor: 'var(--warning-soft)',
            borderColor: 'var(--warning)',
            color: 'var(--warning)',
          }}
        >
          <span className="inline-flex items-center gap-1 min-w-0 truncate" title="检测到当前路线组仍残留旧版 A/C (0.320/2.080) 节点或 R=0.16m 外角，建议先一键升级再固化 Flash">
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span className="truncate">检测到旧 A/C 外角缓存，建议升级至 0.29/2.11 · R=0.20m</span>
          </span>
          <button
            type="button"
            onClick={onSyncLatestBaseline}
            className="wb-chip-btn shrink-0 !border-[var(--warning)]"
            style={{ color: 'var(--warning)' }}
          >
            一键升级
          </button>
        </div>
      )}
    </div>
  );
};

export default RouteGroupBar;
