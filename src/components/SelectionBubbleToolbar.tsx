import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChatText,
  Check,
  Code,
  CopySimple,
  DotsThree,
  Eraser,
  Highlighter,
  LinkSimple,
  MagicWand,
  Question,
  Quotes,
  Scissors,
  Sigma,
  TextB,
  TextHTwo,
  TextItalic,
  TextStrikethrough,
  TextUnderline,
} from '@phosphor-icons/react';
import type { EditorActionId } from '../types';
import { useI18n } from '../i18n';

export interface SelectionRectBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface SelectionBubblePositionParams {
  selectionRect: SelectionRectBox;
  bubbleWidth: number;
  bubbleHeight: number;
  viewport: { left: number; top: number; width: number; height: number };
  isTouchMobile: boolean;
  bottomReserved?: number;
  topReserved?: number;
}

export interface SelectionBubblePosition {
  left: number;
  top: number;
  placement: 'above' | 'below' | 'docked-bottom';
}

/**
 * Pure positioning solver for the Feishu-style floating selection bubble.
 * - Desktop: floats 10px above the selection, flipping below near the top edge.
 * - Mobile/Touch: floats 28px below the selection (avoiding iOS/Android native
 *   Copy/Look-Up callout bar above & blue drag handle teardrop), or docks cleanly
 *   above the mobile accessory bar / virtual keyboard when near the bottom.
 */
export function computeSelectionBubblePosition(
  params: SelectionBubblePositionParams
): SelectionBubblePosition {
  const {
    selectionRect,
    bubbleWidth,
    bubbleHeight,
    viewport,
    isTouchMobile,
    topReserved = 52,
    bottomReserved = isTouchMobile ? 60 : 12,
  } = params;

  const padX = isTouchMobile ? 10 : 12;
  const maxLeft = Math.max(
    viewport.left + padX,
    viewport.left + viewport.width - bubbleWidth - padX
  );
  const centerX = (selectionRect.left + selectionRect.right) / 2;
  const clampedLeft = Math.round(
    Math.min(Math.max(viewport.left + padX, centerX - bubbleWidth / 2), maxLeft)
  );

  const safeTop = viewport.top + topReserved;
  const safeBottom = viewport.top + viewport.height - bottomReserved - bubbleHeight - 8;

  if (isTouchMobile) {
    // Prefer below selection with 28px clearance for iOS/Android drag teardrop
    const belowTop = Math.round(selectionRect.bottom + 28);
    if (belowTop <= safeBottom && belowTop >= safeTop) {
      return { left: clampedLeft, top: belowTop, placement: 'below' };
    }
    // Otherwise dock cleanly as a centered pill right above MobileToolbar / virtual keyboard
    const centeredDockLeft = Math.round(
      Math.max(
        viewport.left + padX,
        viewport.left + (viewport.width - bubbleWidth) / 2
      )
    );
    return {
      left: centeredDockLeft,
      top: Math.round(Math.max(safeTop, safeBottom)),
      placement: 'docked-bottom',
    };
  }

  // Desktop: prefer 10px above selection
  const aboveTop = Math.round(selectionRect.top - bubbleHeight - 10);
  if (aboveTop >= safeTop) {
    return { left: clampedLeft, top: aboveTop, placement: 'above' };
  }

  // Flip below if near top bar
  const belowTop = Math.round(
    Math.min(selectionRect.bottom + 10, Math.max(safeTop, safeBottom))
  );
  return { left: clampedLeft, top: belowTop, placement: 'below' };
}

export interface SelectionBubbleToolbarProps {
  visible: boolean;
  selection: {
    from: number;
    to: number;
    text: string;
    rect: SelectionRectBox;
  } | null;
  isTouchMobile: boolean;
  isKeyboardOpen?: boolean;
  onAction: (action: EditorActionId) => void;
  onAddNote?: (from: number, to: number) => void;
  onAddUnknown?: (from: number, to: number) => void;
  onClipboard: (op: 'copy' | 'cut') => void;
  onDismiss: () => void;
}

export const SelectionBubbleToolbar: React.FC<SelectionBubbleToolbarProps> = ({
  visible,
  selection,
  isTouchMobile,
  isKeyboardOpen = false,
  onAction,
  onAddNote,
  onAddUnknown,
  onClipboard,
  onDismiss,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const bubbleRef = useRef<HTMLDivElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [copiedFlash, setCopiedFlash] = useState(false);
  const [pos, setPos] = useState<SelectionBubblePosition>({
    left: 16,
    top: 80,
    placement: 'above',
  });

  // Reset sub-menu whenever selection changes or hides
  useEffect(() => {
    setMoreOpen(false);
  }, [visible, selection?.from, selection?.to]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreOpen(false);
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, onDismiss]);

  useLayoutEffect(() => {
    if (!visible || !selection || typeof window === 'undefined') return;
    const el = bubbleRef.current;
    const vv = window.visualViewport;
    const viewport = {
      left: vv?.offsetLeft ?? 0,
      top: vv?.offsetTop ?? 0,
      width: vv?.width ?? window.innerWidth,
      height: vv?.height ?? window.innerHeight,
    };
    const bubbleWidth = Math.min(
      el?.offsetWidth || (isTouchMobile ? Math.min(352, viewport.width - 20) : 370),
      viewport.width - 20
    );
    const bubbleHeight = el?.offsetHeight || (isTouchMobile ? 44 : 38);

    // Reserve clearance for MobileToolbar (50px) + safe area when on mobile
    const bottomReserved = isTouchMobile ? (isKeyboardOpen ? 58 : 66) : 14;
    const topReserved = isTouchMobile ? 54 : 52;

    setPos(
      computeSelectionBubblePosition({
        selectionRect: selection.rect,
        bubbleWidth,
        bubbleHeight,
        viewport,
        isTouchMobile,
        topReserved,
        bottomReserved,
      })
    );
  }, [visible, selection, isTouchMobile, isKeyboardOpen]);

  if (!visible || !selection || typeof document === 'undefined') {
    return null;
  }

  // Prevent pointer/mouse down from stealing focus or clearing the active selection
  const preserveSelectionHandlers = {
    onMouseDown: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    },
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation();
    },
    onTouchStart: (e: React.TouchEvent) => {
      e.stopPropagation();
    },
  };

  const btnSizeClass = isTouchMobile
    ? 'h-[36px] min-w-[36px] px-2 text-[12.5px]'
    : 'h-[28px] min-w-[28px] px-1.5 text-[12px]';

  const iconSize = isTouchMobile ? 17 : 15;

  const runFormat = (action: EditorActionId) => {
    setMoreOpen(false);
    onAction(action);
  };

  const handleCopy = () => {
    setMoreOpen(false);
    onClipboard('copy');
    setCopiedFlash(true);
    setTimeout(() => setCopiedFlash(false), 900);
  };

  const handleNote = () => {
    setMoreOpen(false);
    onAddNote?.(selection.from, selection.to);
    onDismiss();
  };

  const handleUnknown = () => {
    setMoreOpen(false);
    onAddUnknown?.(selection.from, selection.to);
    onDismiss();
  };

  const moreOpenUpward = pos.placement === 'docked-bottom';

  return createPortal(
    <div
      ref={bubbleRef}
      role="toolbar"
      aria-label={pick('快捷选区工具栏', 'Selection Quick Toolbar', '選択ツールバー')}
      {...preserveSelectionHandlers}
      className="typomark-selection-bubble fixed z-[135] select-none"
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        maxWidth: 'calc(100vw - 20px)',
      }}
    >
      {/* Main Feishu-style Compact Floating Pill */}
      <div
        className="flex items-center gap-0.5 p-1 rounded-xl border overflow-x-auto no-scrollbar"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--panel-bg-color) 96%, transparent)',
          backdropFilter: 'blur(16px) saturate(160%)',
          WebkitBackdropFilter: 'blur(16px) saturate(160%)',
          borderColor: 'var(--border-color)',
          boxShadow: 'var(--shadow-lg)',
          color: 'var(--text-color)',
        }}
      >
        {/* 1. Highlight (warm Feishu amber cue) */}
        <button
          type="button"
          onClick={() => runFormat('format.highlight')}
          title={pick('高亮 (==)', 'Highlight', 'ハイライト')}
          aria-label={pick('高亮', 'Highlight', 'ハイライト')}
          className={`${btnSizeClass} rounded-lg flex items-center justify-center gap-1 font-medium shrink-0 transition-colors cursor-pointer hover:opacity-90 active:scale-95`}
          style={{
            backgroundColor: 'color-mix(in srgb, var(--highlight-bg) 52%, transparent)',
            color: 'var(--heading-color)',
          }}
        >
          <Highlighter
            size={iconSize}
            weight="duotone"
            style={{ color: 'var(--highlight-icon-color, #b45309)' }}
          />
          <span>{pick('高亮', 'Highlight', '蛍光')}</span>
        </button>

        {/* 2. Add Feishu Note / Annotation */}
        {onAddNote ? (
          <button
            type="button"
            onClick={handleNote}
            title={pick('添加批注', 'Add Note', 'メモを追加')}
            aria-label={pick('添加批注', 'Add Note', 'メモを追加')}
            className={`${btnSizeClass} rounded-lg flex items-center justify-center gap-1 font-medium shrink-0 transition-colors cursor-pointer hover:opacity-90 active:scale-95`}
            style={{
              backgroundColor: 'var(--active-item-bg)',
              color: 'var(--accent-color)',
            }}
          >
            <ChatText size={iconSize} weight="duotone" />
            <span>{pick('批注', 'Note', 'メモ')}</span>
          </button>
        ) : null}

        {/* 3. Mark as "我不懂的东西" (To-Learn study bookmark) */}
        {onAddUnknown ? (
          <button
            type="button"
            onClick={handleUnknown}
            title={pick(
              '标记到「我不懂的东西」，稍后回头搜索学习',
              'Mark to "To Learn" list for later review',
              '「わからないこと」に追加'
            )}
            aria-label={pick('不懂', 'To Learn', '不明')}
            className={`${btnSizeClass} rounded-lg flex items-center justify-center gap-1 font-medium shrink-0 transition-colors cursor-pointer hover:opacity-90 active:scale-95`}
            style={{
              backgroundColor: 'rgba(139, 92, 246, 0.14)',
              color: '#7c3aed',
            }}
          >
            <Question size={iconSize} weight="duotone" />
            <span>{pick('不懂', 'To Learn', '不明')}</span>
          </button>
        ) : null}

        <span
          className="h-4 w-px mx-0.5 shrink-0"
          style={{ backgroundColor: 'var(--subtle-border-color)' }}
          aria-hidden="true"
        />

        {/* 3. Core Inline Formatting */}
        <button
          type="button"
          onClick={() => runFormat('format.bold')}
          title={pick('加粗', 'Bold', '太字')}
          aria-label={pick('加粗', 'Bold', '太字')}
          className={`${btnSizeClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)] active:scale-95`}
        >
          <TextB size={iconSize} weight="bold" />
        </button>

        <button
          type="button"
          onClick={() => runFormat('format.italic')}
          title={pick('斜体', 'Italic', '斜体')}
          aria-label={pick('斜体', 'Italic', '斜体')}
          className={`${btnSizeClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)] active:scale-95`}
        >
          <TextItalic size={iconSize} weight="regular" />
        </button>

        <button
          type="button"
          onClick={() => runFormat('format.strike')}
          title={pick('删除线', 'Strikethrough', '取り消し線')}
          aria-label={pick('删除线', 'Strikethrough', '取り消し線')}
          className={`${btnSizeClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)] active:scale-95`}
        >
          <TextStrikethrough size={iconSize} weight="regular" />
        </button>

        <button
          type="button"
          onClick={() => runFormat('format.code')}
          title={pick('行内代码', 'Inline Code', 'インラインコード')}
          aria-label={pick('行内代码', 'Inline Code', 'インラインコード')}
          className={`${btnSizeClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)] active:scale-95`}
        >
          <Code size={iconSize} weight="regular" />
        </button>

        <button
          type="button"
          onClick={() => runFormat('format.link')}
          title={pick('插入链接', 'Link', 'リンク')}
          aria-label={pick('插入链接', 'Link', 'リンク')}
          className={`${btnSizeClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)] active:scale-95`}
        >
          <LinkSimple size={iconSize} weight="regular" />
        </button>

        <span
          className="h-4 w-px mx-0.5 shrink-0"
          style={{ backgroundColor: 'var(--subtle-border-color)' }}
          aria-hidden="true"
        />

        {/* 4. Quick Copy */}
        <button
          type="button"
          onClick={handleCopy}
          title={pick('复制', 'Copy', 'コピー')}
          aria-label={pick('复制', 'Copy', 'コピー')}
          className={`${btnSizeClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)] active:scale-95`}
          style={{ color: copiedFlash ? 'var(--success-color, #059669)' : undefined }}
        >
          {copiedFlash ? (
            <Check size={iconSize} weight="bold" />
          ) : (
            <CopySimple size={iconSize} weight="regular" />
          )}
        </button>

        {/* 5. Compact Overflow Menu */}
        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          title={pick('更多操作', 'More actions', 'その他')}
          aria-label={pick('更多操作', 'More actions', 'その他')}
          aria-expanded={moreOpen}
          className={`${btnSizeClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)] active:scale-95`}
          style={{
            backgroundColor: moreOpen ? 'var(--active-item-bg)' : undefined,
            color: moreOpen ? 'var(--accent-color)' : undefined,
          }}
        >
          <DotsThree size={iconSize + 2} weight="bold" />
        </button>
      </div>

      {/* Compact Secondary Overflow Popover */}
      {moreOpen ? (
        <div
          className={`absolute right-0 ${
            moreOpenUpward ? 'bottom-[calc(100%+6px)]' : 'top-[calc(100%+6px)]'
          } w-44 py-1.5 rounded-xl border z-40`}
          style={{
            backgroundColor: 'var(--panel-bg-color)',
            borderColor: 'var(--border-color)',
            boxShadow: 'var(--shadow-lg)',
            color: 'var(--text-color)',
          }}
        >
          {[
            {
              label: pick('下划线', 'Underline', '下線'),
              icon: <TextUnderline size={14} weight="regular" />,
              onClick: () => runFormat('format.underline'),
            },
            {
              label: pick('行内公式', 'Inline Math', 'インライン数式'),
              icon: <Sigma size={14} weight="regular" />,
              onClick: () => runFormat('format.inlineMath'),
            },
            {
              label: pick('转为引用', 'Blockquote', '引用にする'),
              icon: <Quotes size={14} weight="regular" />,
              onClick: () => runFormat('block.quote'),
            },
            {
              label: pick('转为二级标题', 'Heading 2', '見出し 2'),
              icon: <TextHTwo size={14} weight="regular" />,
              onClick: () => runFormat('block.h2'),
            },
            {
              label: pick('格式化所选', 'Format Selection', '選択範囲を整形'),
              icon: <MagicWand size={14} weight="duotone" />,
              onClick: () => runFormat('format.document'),
            },
            {
              label: pick('清除格式', 'Clear Formatting', '書式をクリア'),
              icon: <Eraser size={14} weight="regular" />,
              onClick: () => runFormat('format.clear'),
            },
            {
              label: pick('剪切', 'Cut', '切り取り'),
              icon: <Scissors size={14} weight="regular" />,
              onClick: () => {
                setMoreOpen(false);
                onClipboard('cut');
                onDismiss();
              },
            },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="w-full px-3 py-2 md:py-1.5 text-left text-[13px] md:text-[12.5px] flex items-center gap-2 cursor-pointer hover:bg-[var(--hover-bg)]"
            >
              <span style={{ color: 'var(--muted-text-color)' }}>{item.icon}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>,
    document.body
  );
};
