import React, { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  autoUpdate,
  flip,
  limitShift,
  offset,
  shift,
  useFloating,
} from '@floating-ui/react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  Article,
  CalendarBlank,
  CheckSquare,
  CodeBlock,
  FileDoc,
  FilePdf,
  FileXls,
  FlowArrow,
  ImageSquare,
  Info,
  Lightbulb,
  ListBullets,
  ListDashes,
  ListNumbers,
  Minus,
  Presentation,
  Quotes,
  Shapes,
  Sigma,
  Table,
  TextHOne,
  TextHThree,
  TextHTwo,
  Warning,
} from '@phosphor-icons/react';
import type { SlashCommandItem } from '@/editor/slashCommand/slashCommands';
import { useI18n } from '@/i18n';

export interface SlashCommandMenuProps {
  open: boolean;
  anchorRect: { left: number; right: number; top: number; bottom: number } | null;
  query: string;
  items: readonly SlashCommandItem[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  onExecute: (item: SlashCommandItem) => void;
  onDismiss: () => void;
}

function renderSlashIcon(iconKey: SlashCommandItem['iconKey']): React.ReactNode {
  switch (iconKey) {
    case 'h1':
      return <TextHOne size={16} weight="bold" />;
    case 'h2':
      return <TextHTwo size={16} weight="bold" />;
    case 'h3':
      return <TextHThree size={16} weight="bold" />;
    case 'task':
      return <CheckSquare size={16} weight="duotone" />;
    case 'bullet':
      return <ListBullets size={16} weight="regular" />;
    case 'ordered':
      return <ListNumbers size={16} weight="regular" />;
    case 'table':
      return <Table size={16} weight="duotone" />;
    case 'code':
      return <CodeBlock size={16} weight="duotone" />;
    case 'mermaid':
      return <FlowArrow size={16} weight="duotone" />;
    case 'math':
      return <Sigma size={16} weight="regular" />;
    case 'note':
      return <Info size={16} weight="duotone" className="text-sky-500" />;
    case 'tip':
      return <Lightbulb size={16} weight="duotone" className="text-emerald-500" />;
    case 'warning':
      return <Warning size={16} weight="duotone" className="text-amber-500" />;
    case 'quote':
      return <Quotes size={16} weight="duotone" />;
    case 'slide':
      return <Presentation size={16} weight="duotone" className="text-violet-500" />;
    case 'toc':
      return <ListDashes size={16} weight="duotone" />;
    case 'hr':
      return <Minus size={16} weight="bold" />;
    case 'date':
      return <CalendarBlank size={16} weight="duotone" />;
    case 'image':
      return <ImageSquare size={16} weight="duotone" />;
    case 'pptx':
      return <Presentation size={16} weight="duotone" style={{ color: '#d9532f' }} />;
    case 'word':
      return <FileDoc size={16} weight="duotone" style={{ color: '#2b579a' }} />;
    case 'excel':
      return <FileXls size={16} weight="duotone" style={{ color: '#217346' }} />;
    case 'pdf':
      return <FilePdf size={16} weight="duotone" style={{ color: '#dc2626' }} />;
    case 'whiteboard':
      return <Shapes size={16} weight="duotone" />;
    case 'concept':
      return <Article size={16} weight="duotone" style={{ color: 'var(--accent-color)' }} />;
  }
}

export const SlashCommandMenu: React.FC<SlashCommandMenuProps> = ({
  open,
  anchorRect,
  query,
  items,
  selectedIndex,
  onSelectIndex,
  onExecute,
  onDismiss,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const listRef = useRef<HTMLDivElement>(null);
  const activeItemRef = useRef<HTMLButtonElement>(null);
  const visible = Boolean(open && anchorRect);

  const virtualRef = useMemo(() => {
    if (!anchorRect) return null;
    const width = Math.max(2, anchorRect.right - anchorRect.left);
    const height = Math.max(18, anchorRect.bottom - anchorRect.top);
    return {
      getBoundingClientRect: () => ({
        x: anchorRect.left,
        y: anchorRect.top,
        left: anchorRect.left,
        right: anchorRect.left + width,
        top: anchorRect.top,
        bottom: anchorRect.top + height,
        width,
        height,
      }),
    };
  }, [anchorRect?.left, anchorRect?.right, anchorRect?.top, anchorRect?.bottom]);

  const { refs, floatingStyles, isPositioned } = useFloating({
    open: visible,
    strategy: 'fixed',
    placement: 'bottom-start',
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(6),
      flip({
        padding: { top: 48, bottom: 16, left: 12, right: 12 },
        fallbackPlacements: ['top-start', 'bottom-end', 'top-end'],
      }),
      shift({
        padding: 12,
        limiter: limitShift(),
      }),
    ],
  });

  useEffect(() => {
    if (virtualRef) {
      refs.setPositionReference(virtualRef);
    }
  }, [refs, virtualRef]);

  useEffect(() => {
    if (visible) {
      activeItemRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [visible, selectedIndex]);

  useEffect(() => {
    if (!visible) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.typomark-slash-menu')) return;
      onDismiss();
    };
    window.addEventListener('mousedown', handleOutside, true);
    return () => window.removeEventListener('mousedown', handleOutside, true);
  }, [visible, onDismiss]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {visible ? (
          <div
            ref={refs.setFloating}
            role="listbox"
            aria-label={pick('斜杠命令菜单', 'Slash Command Menu', 'スラッシュコマンド')}
            className="typomark-slash-menu fixed z-[140] select-none"
            style={{
              ...floatingStyles,
              visibility: isPositioned ? 'visible' : 'hidden',
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: -2, transition: { duration: 0.1 } }}
              transition={{ type: 'spring', stiffness: 560, damping: 36, mass: 0.6 }}
              className="w-[276px] max-w-[calc(100vw-24px)] rounded-xl border overflow-hidden"
              style={{
                backgroundColor:
                  'color-mix(in srgb, var(--panel-bg-color) 96%, transparent)',
                backdropFilter: 'blur(18px) saturate(175%)',
                WebkitBackdropFilter: 'blur(18px) saturate(175%)',
                borderColor: 'var(--border-color)',
                boxShadow:
                  '0 14px 36px -8px rgba(0, 0, 0, 0.2), 0 4px 12px -2px rgba(0, 0, 0, 0.08)',
                color: 'var(--text-color)',
              }}
            >
              <div
                className="flex items-center justify-between px-3 py-1.5 border-b text-[10.5px]"
                style={{
                  borderColor: 'var(--subtle-border-color)',
                  color: 'var(--muted-text-color)',
                }}
              >
                <span className="font-semibold tracking-wide">
                  {query
                    ? pick(`插入 /${query}`, `Insert /${query}`, `挿入 /${query}`)
                    : pick('快速插入块 · 输入筛选', 'Quick Insert · Type to filter', 'ブロック挿入')}
                </span>
                <span className="font-mono opacity-65">↑↓ ↵</span>
              </div>

              <div
                ref={listRef}
                className="max-h-[300px] overflow-y-auto p-1 space-y-0.5"
              >
                {items.length === 0 ? (
                  <div
                    className="px-3 py-4 text-center text-[11.5px]"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    {pick('无匹配命令', 'No matching commands', '該当なし')}
                  </div>
                ) : (
                  items.map((item, idx) => {
                    const isSelected = idx === selectedIndex;
                    const label = isZh ? item.labelZh : isJa ? item.labelJa : item.labelEn;
                    const desc = isZh ? item.descZh : item.descEn;
                    return (
                      <button
                        key={item.id}
                        ref={isSelected ? activeItemRef : null}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => onSelectIndex(idx)}
                        onClick={() => onExecute(item)}
                        className="w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2.5 text-left transition-colors cursor-pointer"
                        style={{
                          backgroundColor: isSelected
                            ? 'var(--active-item-bg)'
                            : undefined,
                          color: isSelected
                            ? 'var(--heading-color)'
                            : 'var(--text-color)',
                        }}
                      >
                        <span
                          className="w-7 h-7 rounded-lg border flex items-center justify-center shrink-0"
                          style={{
                            borderColor: 'var(--subtle-border-color)',
                            backgroundColor: 'var(--bg-color)',
                            color: isSelected
                              ? 'var(--accent-color)'
                              : 'var(--muted-text-color)',
                          }}
                        >
                          {renderSlashIcon(item.iconKey)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-[12.5px] font-medium leading-tight truncate">
                            {label}
                          </div>
                          <div
                            className="text-[10.5px] leading-snug truncate mt-0.5 opacity-70"
                            style={{ color: 'var(--muted-text-color)' }}
                          >
                            {desc}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>
    </MotionConfig>,
    document.body
  );
};
