import React, { useEffect, useMemo, useRef } from 'react';
import { ListBullets, X } from '@phosphor-icons/react';
import type { OutlineItem } from '../types';
import { useI18n } from '../i18n';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from '@/components/ui';

export interface DocumentOutlineRailProps {
  open: boolean;
  outline: OutlineItem[];
  activeLine: number;
  /** When true, floats cleanly inside the left blank margin; when false (narrow screens), renders as an elevated popover card */
  inlineMode: boolean;
  railWidth?: number;
  onJumpToHeading: (item: OutlineItem) => void;
  onClose: () => void;
}

/**
 * Feishu-style in-document floating Outline rendered inside the left blank area
 * of the Markdown canvas (completely separated from the high-level Workspace File Sidebar).
 */
export const DocumentOutlineRail: React.FC<DocumentOutlineRailProps> = ({
  open,
  outline,
  activeLine,
  inlineMode,
  railWidth = 196,
  onJumpToHeading,
  onClose,
}) => {
  const { locale, t } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const activeBtnRef = useRef<HTMLButtonElement | null>(null);

  const activeOutlineId = useMemo(() => {
    if (outline.length === 0) return null;
    let current: OutlineItem | null = null;
    for (const item of outline) {
      if (item.line <= activeLine) {
        current = item;
      } else {
        break;
      }
    }
    return current?.id ?? outline[0]?.id ?? null;
  }, [outline, activeLine]);

  const minOutlineLevel = useMemo(() => {
    if (outline.length === 0) return 1;
    return Math.min(...outline.map((item) => item.level));
  }, [outline]);

  // Keep active heading subtly scrolled into view inside a long outline
  useEffect(() => {
    if (!open || !activeOutlineId) return;
    activeBtnRef.current?.scrollIntoView({ block: 'nearest' });
  }, [open, activeOutlineId]);

  if (!open && inlineMode) return null;

  const titleLabel = isZh ? '目录' : isJa ? '目次' : 'Outline';
  const collapseLabel = isZh ? '收起目录' : isJa ? '目次を閉じる' : 'Hide outline';

  const headingsBody =
    outline.length === 0 ? (
      <div
        className="px-2 py-4 text-[11.5px] leading-relaxed"
        style={{ color: 'var(--muted-text-color)' }}
      >
        <p className="opacity-80">{t('sidebar.noHeadings')}</p>
        <p className="text-[10.5px] mt-1 opacity-60">{t('sidebar.noHeadingsHint')}</p>
      </div>
    ) : (
      <nav
        aria-label="Document outline"
        className="flex-1 overflow-y-auto pr-1 space-y-0.5 relative"
      >
        <div
          className="border-l-[1.5px] ml-1.5 pl-1 space-y-0.5"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          {outline.map((item) => {
            const isActive = item.id === activeOutlineId;
            const depth = Math.max(0, item.level - minOutlineLevel);
            return (
              <button
                key={item.id}
                ref={isActive ? activeBtnRef : null}
                type="button"
                onClick={() => {
                  onJumpToHeading(item);
                  if (!inlineMode) onClose();
                }}
                title={item.text}
                className="group relative w-full text-left py-1.5 md:py-1 pr-2 rounded-md text-[13px] md:text-[12px] leading-[1.4] truncate transition-colors cursor-pointer hover:bg-[var(--hover-bg)] block"
                style={{
                  paddingLeft: `${8 + depth * 11}px`,
                  color: isActive ? 'var(--accent-color)' : 'var(--muted-text-color)',
                  backgroundColor: isActive ? 'var(--active-item-bg)' : undefined,
                  fontWeight: isActive ? 600 : item.level <= 2 ? 500 : 400,
                }}
              >
                {isActive ? (
                  <span
                    className="absolute -left-[6.5px] top-1.5 bottom-1.5 w-[2.5px] rounded-full"
                    style={{ backgroundColor: 'var(--accent-color)' }}
                    aria-hidden="true"
                  />
                ) : null}
                <span className="truncate block">{item.text}</span>
              </button>
            );
          })}
        </div>
      </nav>
    );

  // Desktop inline mode: airy, borderless floating rail in the left blank margin of the text area
  if (inlineMode) {
    return (
      <aside
        aria-label={titleLabel}
        onMouseDown={(e) => e.stopPropagation()}
        className="typomark-doc-outline-rail pointer-events-auto absolute top-4 left-3.5 z-16 flex flex-col select-none"
        style={{
          width: `${railWidth}px`,
          maxHeight: 'calc(100% - 32px)',
        }}
      >
        <div className="flex flex-col max-h-full">
          {/* Minimal Header */}
          <div className="flex items-center justify-between gap-2 px-2 pb-2 mb-1">
            <div
              className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--muted-text-color)' }}
            >
              <ListBullets size={13} weight="duotone" style={{ color: 'var(--accent-color)' }} />
              <span>{titleLabel}</span>
              {outline.length > 0 ? (
                <span className="opacity-60 font-normal">({outline.length})</span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              title={collapseLabel}
              aria-label={collapseLabel}
              className="p-1 rounded-md opacity-60 hover:opacity-100 hover:bg-[var(--hover-bg)] transition-all cursor-pointer"
              style={{ color: 'var(--muted-text-color)' }}
            >
              <X size={12} weight="bold" />
            </button>
          </div>
          {headingsBody}
        </div>
      </aside>
    );
  }

  // Narrow-viewport / mobile mode: smooth Vaul bottom sheet drawer with swipe-to-dismiss
  return (
    <Drawer
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && open) {
          onClose();
        }
      }}
      direction="bottom"
    >
      <DrawerContent
        direction="bottom"
        className="px-4 pb-[calc(18px+env(safe-area-inset-bottom,0px))] max-h-[72dvh] select-none"
      >
        <div className="flex items-center justify-between gap-2 pt-1 pb-2.5 mb-1 border-b shrink-0" style={{ borderColor: 'var(--subtle-border-color)' }}>
          <div className="flex items-center gap-1.5">
            <ListBullets size={15} weight="duotone" style={{ color: 'var(--accent-color)' }} />
            <DrawerTitle className="text-[14px] font-semibold">
              {titleLabel}
            </DrawerTitle>
            {outline.length > 0 ? (
              <span
                className="text-[11.5px] opacity-70 font-normal"
                style={{ color: 'var(--muted-text-color)' }}
              >
                ({outline.length})
              </span>
            ) : null}
          </div>
          <DrawerDescription className="sr-only">
            {titleLabel}
          </DrawerDescription>
          <button
            type="button"
            onClick={onClose}
            title={collapseLabel}
            aria-label={collapseLabel}
            className="w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{ color: 'var(--muted-text-color)' }}
          >
            <X size={15} weight="bold" />
          </button>
        </div>

        <div className="flex flex-col min-h-0 flex-1 overflow-hidden pt-1">
          {headingsBody}
        </div>
      </DrawerContent>
    </Drawer>
  );
};
