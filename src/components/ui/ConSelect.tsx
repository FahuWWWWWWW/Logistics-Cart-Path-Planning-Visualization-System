import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ConChevronDownIcon } from '../icons/ConstructivismIcons';

export interface ConSelectOption<T extends string = string> {
  value: T;
  label: string;
  /** 左侧序号或短章（如 "01" / "M"） */
  badge?: string;
  /** 右侧辅助等宽信息（如 "P1 · 8段"） */
  meta?: string;
  disabled?: boolean;
}

interface ConSelectProps<T extends string = string> {
  value: T;
  options: ConSelectOption<T>[];
  onChange: (value: T) => void;
  title?: string;
  ariaLabel?: string;
  className?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  /** 优先向下还是向上展开，空间不足时自动翻转 */
  preferredPlacement?: 'bottom' | 'top';
}

/**
 * 构成主义（Constructivism）重工业自定义下拉菜单
 * 彻底替代 Windows 原生蓝条 <select>：
 * - Portal 渲染防裁剪、空间不足自动上下翻转
 * - 3px 粗黑外框 + 硬偏移阴影 + 顶部宣传红条 + 工业金悬停 / 宣传红选中态
 * - 支持键盘 ↑/↓/Enter/Esc 与点击外部自动关闭
 */
export function ConSelect<T extends string = string>({
  value,
  options,
  onChange,
  title,
  ariaLabel,
  className = '',
  size = 'md',
  disabled = false,
  preferredPlacement = 'bottom',
}: ConSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : options[0];

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const estHeight = Math.min(276, options.length * 36 + 10);
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUp =
      preferredPlacement === 'top'
        ? spaceAbove >= Math.min(estHeight, 140) || spaceAbove > spaceBelow
        : spaceBelow < Math.min(estHeight, 160) && spaceAbove > spaceBelow;

    const width = Math.max(rect.width, 160);
    const left = Math.min(rect.left, Math.max(8, window.innerWidth - width - 8));

    setMenuStyle({
      position: 'fixed',
      left,
      width,
      ...(openUp
        ? { bottom: window.innerHeight - rect.top + 4 }
        : { top: rect.bottom + 4 }),
      zIndex: 90,
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    setHighlightIdx(selectedIndex >= 0 ? selectedIndex : 0);
  }, [open, options.length, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightIdx((prev) => {
          let next = prev + 1;
          while (next < options.length && options[next].disabled) next++;
          return next < options.length ? next : prev;
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightIdx((prev) => {
          let next = prev - 1;
          while (next >= 0 && options[next].disabled) next--;
          return next >= 0 ? next : prev;
        });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const opt = options[highlightIdx];
        if (opt && !opt.disabled) {
          onChange(opt.value);
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };
    const onWinChange = () => updatePosition();
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onWinChange);
    window.addEventListener('scroll', onWinChange, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onWinChange);
      window.removeEventListener('scroll', onWinChange, true);
    };
  }, [open, highlightIdx, options, onChange]);

  const heightCls = size === 'sm' ? 'h-[28px] text-[11px]' : 'h-[32px] text-xs';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`con-select-trigger relative inline-flex items-stretch justify-between min-w-0 font-bold text-left cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${heightCls} ${className}`}
        data-open={open ? 'true' : 'false'}
      >
        <span className="flex items-center gap-1.5 min-w-0 flex-1 px-2 overflow-hidden">
          {selected?.badge && (
            <span
              className="px-1.5 py-px font-mono-num text-[10px] font-black shrink-0 border"
              style={{
                backgroundColor: open ? 'var(--color-poster-red)' : 'var(--color-ink)',
                color: 'var(--color-aged-paper)',
                borderColor: 'var(--border-strong)',
              }}
            >
              {selected.badge}
            </span>
          )}
          <span className="truncate font-black" style={{ color: 'var(--text-primary)' }}>
            {selected?.label ?? ''}
          </span>
          {selected?.meta && (
            <span
              className="ml-auto pl-1 font-mono-num text-[10px] shrink-0"
              style={{ color: 'var(--text-muted)' }}
            >
              {selected.meta}
            </span>
          )}
        </span>
        <span
          className="w-7 shrink-0 flex items-center justify-center border-l-2 transition-colors duration-100"
          style={{
            borderColor: 'var(--border-strong)',
            backgroundColor: open ? 'var(--color-poster-red)' : 'var(--bg-elevated)',
            color: open ? 'var(--color-aged-paper)' : 'var(--text-primary)',
          }}
        >
          <ConChevronDownIcon
            className={`w-3 h-3 transition-transform duration-100 ${open ? 'rotate-180' : ''}`}
          />
        </span>
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            className="con-select-menu lucian-fade-in"
            style={menuStyle}
          >
            <div className="h-[3px] w-full shrink-0" style={{ backgroundColor: 'var(--color-poster-red)' }} />
            <div className="max-h-[260px] overflow-y-auto py-0.5">
              {options.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightIdx;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => {
                      if (opt.disabled) return;
                      onChange(opt.value);
                      setOpen(false);
                      triggerRef.current?.focus();
                    }}
                    className={`con-select-option ${isSelected ? 'is-selected' : ''} ${
                      !isSelected && isHighlighted ? 'is-highlighted' : ''
                    }`}
                  >
                    {opt.badge && (
                      <span className="con-select-option-badge font-mono-num">{opt.badge}</span>
                    )}
                    <span className="flex-1 min-w-0 truncate text-left font-black">{opt.label}</span>
                    {opt.meta && (
                      <span className="con-select-option-meta font-mono-num shrink-0">{opt.meta}</span>
                    )}
                    {isSelected && (
                      <span
                        className="w-2 h-2 shrink-0 border border-[#1a1a1a]"
                        style={{ backgroundColor: 'var(--color-gold)' }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

export default ConSelect;
