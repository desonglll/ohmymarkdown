import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  autoUpdate,
  flip,
  offset,
  shift,
  useFloating,
  type VirtualElement,
} from '@floating-ui/react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BookmarkSimple,
  Browser,
  GlobeSimple,
  LinkSimple,
} from '@phosphor-icons/react';
import { useI18n } from '../i18n';
import { EXIT_FAST, SPRING_POPOVER, SPRING_SNAPPY } from '../utils/motionPresets';
import {
  deriveQuickLinkTitle,
  type LinkDisplayMode,
} from '../features/linkCard/linkCardModel';
import {
  fetchClientLinkPreview,
  getCachedLinkPreview,
  type ClientLinkPreview,
} from '../features/linkCard/linkPreviewClient';

export interface PasteUrlAnchorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PasteUrlPopoverProps {
  open: boolean;
  url: string;
  anchorRect: PasteUrlAnchorRect | null;
  selectedIndex: number;
  onSelectIndex: (index: number) => void;
  onChooseMode: (mode: LinkDisplayMode, resolvedTitle?: string) => void;
  onDismiss: () => void;
}

export const PASTE_URL_MODES: readonly LinkDisplayMode[] = ['url', 'bookmark', 'embed'] as const;

export const PasteUrlPopover: React.FC<PasteUrlPopoverProps> = ({
  open,
  url,
  anchorRect,
  selectedIndex,
  onSelectIndex,
  onChooseMode,
  onDismiss,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [preview, setPreview] = useState<ClientLinkPreview | null>(() =>
    url ? getCachedLinkPreview(url) : null
  );
  const [faviconBroken, setFaviconBroken] = useState(false);

  // Pre-fetch OpenGraph metadata silently while the user decides
  useEffect(() => {
    if (!open || !url) return;
    setFaviconBroken(false);
    const cached = getCachedLinkPreview(url);
    if (cached) {
      setPreview(cached);
      return;
    }
    setPreview(null);
    let cancelled = false;
    void fetchClientLinkPreview(url).then((meta) => {
      if (!cancelled) setPreview(meta);
    });
    return () => {
      cancelled = true;
    };
  }, [open, url]);

  const { refs, floatingStyles, isPositioned } = useFloating({
    open: open && Boolean(anchorRect),
    placement: 'bottom-start',
    strategy: 'fixed',
    middleware: [
      offset(8),
      flip({ padding: 12, fallbackPlacements: ['top-start', 'bottom-end'] }),
      shift({ padding: 12 }),
    ],
    whileElementsMounted: autoUpdate,
  });

  useEffect(() => {
    if (!open || !anchorRect) {
      refs.setPositionReference(null);
      return;
    }
    const virtualEl: VirtualElement = {
      getBoundingClientRect() {
        return {
          x: anchorRect.left,
          y: anchorRect.top,
          left: anchorRect.left,
          top: anchorRect.top,
          right: anchorRect.right,
          bottom: anchorRect.bottom,
          width: Math.max(1, anchorRect.right - anchorRect.left),
          height: Math.max(18, anchorRect.bottom - anchorRect.top),
        };
      },
    };
    refs.setPositionReference(virtualEl);
  }, [open, anchorRect, refs]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.typomark-paste-url-popover')) return;
      onDismiss();
    };
    window.addEventListener('mousedown', handleOutside, true);
    return () => window.removeEventListener('mousedown', handleOutside, true);
  }, [open, onDismiss]);

  if (typeof document === 'undefined') return null;

  const visible = open && Boolean(anchorRect) && Boolean(url);
  const resolvedTitle = preview?.title || deriveQuickLinkTitle(url);
  let hostname = url;
  try {
    hostname = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    // Keep raw
  }

  const options: Array<{
    mode: LinkDisplayMode;
    label: string;
    desc: string;
    icon: React.ReactNode;
    badge?: string;
  }> = [
    {
      mode: 'url',
      label: pick('保留为纯链接', 'Dismiss (Plain URL)', 'URL のまま保持'),
      desc: pick('直接显示可点击网址', 'Keep plain clickable link', '通常のリンクとして表示'),
      icon: <LinkSimple size={15} weight="duotone" />,
    },
    {
      mode: 'bookmark',
      label: pick('创建书签卡片', 'Create Bookmark Card', 'ブックマークカードを作成'),
      desc: pick('展示标题、摘要与站点封面', 'Rich card with title, summary & cover', 'タイトル・概要・カバー付きカード'),
      icon: <BookmarkSimple size={15} weight="duotone" />,
    },
    {
      mode: 'embed',
      label: pick('嵌入并加载页面', 'Create Embed Preview', 'ページを埋め込む'),
      desc:
        preview && !preview.embeddable
          ? pick('目标站点限制内嵌，将提供快捷打开', 'Target restricts iframe; opens with fallback', '埋め込み制限サイト（代替表示）')
          : pick('在文档内直接加载交互式网页', 'Load interactive webpage inline', 'ドキュメント内にページを直接表示'),
      icon: <Browser size={15} weight="duotone" />,
      badge: preview && !preview.embeddable ? pick('受限', 'Limited', '制限') : undefined,
    },
  ];

  return createPortal(
    <AnimatePresence>
      {visible ? (
        <div
          ref={refs.setFloating}
          role="menu"
          aria-label={pick('粘贴链接显示方式', 'Paste link as', 'リンクの表示形式')}
          className="typomark-paste-url-popover fixed z-[142] select-none"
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
            initial={{ opacity: 0, scale: 0.95, y: -5 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_POPOVER }}
            exit={{ opacity: 0, scale: 0.96, y: -3, transition: EXIT_FAST }}
            className="w-[292px] max-w-[calc(100vw-24px)] rounded-[13px] border overflow-hidden"
            style={{
              transformOrigin: 'top left',
              backgroundColor: 'color-mix(in srgb, var(--panel-bg-color) 96%, transparent)',
              backdropFilter: 'blur(18px) saturate(170%)',
              WebkitBackdropFilter: 'blur(18px) saturate(170%)',
              borderColor: 'var(--border-color)',
              boxShadow:
                '0 16px 40px -10px rgba(0, 0, 0, 0.22), 0 4px 14px -2px rgba(0, 0, 0, 0.08)',
              color: 'var(--text-color)',
            }}
          >
            {/* Compact detected site header */}
            <div
              className="flex items-center gap-2 px-3 py-2 border-b text-[11px]"
              style={{
                borderColor: 'var(--subtle-border-color)',
                backgroundColor: 'var(--ui-surface-subtle, var(--hover-bg))',
                color: 'var(--muted-text-color)',
              }}
            >
              {preview?.favicon && !faviconBroken ? (
                <img
                  src={preview.favicon}
                  alt=""
                  width={14}
                  height={14}
                  className="w-3.5 h-3.5 rounded-[3px] shrink-0 object-contain"
                  onError={() => setFaviconBroken(true)}
                />
              ) : (
                <GlobeSimple size={14} weight="duotone" className="shrink-0 opacity-70" />
              )}
              <span
                className="truncate font-medium flex-1 min-w-0"
                style={{ color: 'var(--heading-color)' }}
                title={resolvedTitle}
              >
                {resolvedTitle}
              </span>
              <span className="text-[10px] opacity-60 shrink-0 truncate max-w-[92px]">
                {hostname}
              </span>
            </div>

            {/* 3 Notion-style choices with gliding spring highlight */}
            <div className="p-1.5 space-y-0.5">
              {options.map((opt, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    role="menuitem"
                    onMouseEnter={() => onSelectIndex(idx)}
                    onClick={() => onChooseMode(opt.mode, resolvedTitle)}
                    className="relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[9px] text-left cursor-pointer transition-colors"
                    style={{
                      color: isSelected ? 'var(--heading-color)' : 'var(--text-color)',
                    }}
                  >
                    {isSelected ? (
                      <motion.span
                        layoutId="paste-url-hover-pill"
                        transition={SPRING_SNAPPY}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-[9px] pointer-events-none"
                        style={{ backgroundColor: 'var(--active-item-bg)' }}
                      />
                    ) : null}

                    <span
                      className="relative z-10 w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--subtle-border-color)',
                        color: isSelected ? 'var(--accent-color)' : 'var(--muted-text-color)',
                      }}
                    >
                      {opt.icon}
                    </span>

                    <div className="relative z-10 min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[12.5px] font-medium leading-tight truncate">
                          {opt.label}
                        </span>
                        {opt.badge ? (
                          <span
                            className="text-[9.5px] px-1.5 py-0.2 rounded font-medium shrink-0"
                            style={{
                              backgroundColor: 'var(--ui-warning-soft, rgba(180,83,9,0.12))',
                              color: 'var(--ui-warning, #b45309)',
                            }}
                          >
                            {opt.badge}
                          </span>
                        ) : null}
                      </div>
                      <div
                        className="text-[10.5px] leading-snug truncate mt-0.5 opacity-65"
                        style={{ color: 'var(--muted-text-color)' }}
                      >
                        {opt.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Subtle footer hint */}
            <div
              className="flex items-center justify-between px-3 py-1.5 border-t text-[10px]"
              style={{
                borderColor: 'var(--subtle-border-color)',
                color: 'var(--muted-text-color)',
                opacity: 0.72,
              }}
            >
              <span>{pick('↑↓ 选择 · ↵ 确认 · Esc 保留链接', '↑↓ Choose · ↵ Apply · Esc Dismiss', '↑↓ 選択 · ↵ 確定 · Esc 閉じる')}</span>
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body
  );
};
