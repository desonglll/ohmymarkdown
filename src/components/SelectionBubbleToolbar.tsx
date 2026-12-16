import React, { useEffect, useMemo, useState } from 'react';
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
  CaretDown,
  ChatText,
  Check,
  CheckSquare,
  Code,
  CodeBlock,
  CopySimple,
  DotsThree,
  Eraser,
  Highlighter,
  LinkSimple,
  ListBullets,
  ListNumbers,
  MagicWand,
  Paragraph,
  Question,
  Quotes,
  Scissors,
  Sigma,
  TextB,
  TextHOne,
  TextHThree,
  TextHTwo,
  TextItalic,
  TextStrikethrough,
  TextSubscript,
  TextSuperscript,
  TextUnderline,
} from '@phosphor-icons/react';
import type { EditorActionId } from '../types';
import { getActionShortcutLabel } from '../editor/keymaps';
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
 * Pure positioning solver retained for deterministic unit testing and fallback
 * calculations (runtime positioning uses @floating-ui/react with flip + shift).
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
    const belowTop = Math.round(selectionRect.bottom + 28);
    if (belowTop <= safeBottom && belowTop >= safeTop) {
      return { left: clampedLeft, top: belowTop, placement: 'below' };
    }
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

  const aboveTop = Math.round(selectionRect.top - bubbleHeight - 10);
  if (aboveTop >= safeTop) {
    return { left: clampedLeft, top: aboveTop, placement: 'above' };
  }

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
  onCreateSubpage?: (from: number, to: number, text: string) => void;
  onClipboard: (op: 'copy' | 'cut') => void;
  onDismiss: () => void;
}

type OpenSubmenu = 'none' | 'turnInto' | 'more';

const SPRING_BUBBLE = {
  type: 'spring' as const,
  stiffness: 560,
  damping: 34,
  mass: 0.65,
};

const SPRING_MENU = {
  type: 'spring' as const,
  stiffness: 600,
  damping: 36,
  mass: 0.58,
};

export const SelectionBubbleToolbar: React.FC<SelectionBubbleToolbarProps> = ({
  visible,
  selection,
  isTouchMobile,
  isKeyboardOpen = false,
  onAction,
  onAddNote,
  onAddUnknown,
  onCreateSubpage,
  onClipboard,
  onDismiss,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [openMenu, setOpenMenu] = useState<OpenSubmenu>('none');
  const [copiedFlash, setCopiedFlash] = useState(false);

  const showBubble = Boolean(visible && selection);

  const virtualReference = useMemo(() => {
    if (!selection) return null;
    const r = selection.rect;
    const width = Math.max(2, r.right - r.left);
    const height = Math.max(16, r.bottom - r.top);
    return {
      getBoundingClientRect: () => ({
        x: r.left,
        y: r.top,
        left: r.left,
        right: r.left + width,
        top: r.top,
        bottom: r.top + height,
        width,
        height,
      }),
    };
  }, [
    selection?.rect.left,
    selection?.rect.right,
    selection?.rect.top,
    selection?.rect.bottom,
  ]);

  const bottomPadding = isTouchMobile ? (isKeyboardOpen ? 64 : 72) : 14;
  const topPadding = isTouchMobile ? 54 : 48;

  const { refs, floatingStyles, placement, isPositioned } = useFloating({
    open: showBubble,
    strategy: 'fixed',
    placement: isTouchMobile ? 'bottom' : 'top',
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(isTouchMobile ? 24 : 10),
      flip({
        padding: { top: topPadding, bottom: bottomPadding, left: 10, right: 10 },
        fallbackPlacements: isTouchMobile ? ['top', 'bottom'] : ['bottom', 'top'],
      }),
      shift({
        padding: { top: topPadding, bottom: bottomPadding, left: 10, right: 10 },
        limiter: limitShift(),
      }),
    ],
  });

  useEffect(() => {
    if (virtualReference) {
      refs.setPositionReference(virtualReference);
    }
  }, [refs, virtualReference]);

  // Reset sub-menus whenever selection changes or hides
  useEffect(() => {
    setOpenMenu('none');
  }, [showBubble, selection?.from, selection?.to]);

  useEffect(() => {
    if (!showBubble) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openMenu !== 'none') {
          setOpenMenu('none');
        } else {
          onDismiss();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showBubble, openMenu, onDismiss]);

  if (typeof document === 'undefined') {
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

  // Compact tactile sizing: slim annotation pills up front, uniform icon buttons
  const pillBtnClass = isTouchMobile
    ? 'h-[32px] px-2 text-[11.5px]'
    : 'h-[24px] px-1.5 text-[11px]';
  const iconBtnClass = isTouchMobile
    ? 'h-[32px] min-w-[32px] px-1.5'
    : 'h-[26px] min-w-[26px] px-1';
  const pillIconSize = isTouchMobile ? 14 : 12.5;
  const iconSize = isTouchMobile ? 16 : 14.5;

  const runFormat = (action: EditorActionId) => {
    setOpenMenu('none');
    onAction(action);
  };

  const handleCopy = () => {
    setOpenMenu('none');
    onClipboard('copy');
    setCopiedFlash(true);
    setTimeout(() => setCopiedFlash(false), 950);
  };

  const handleNote = () => {
    if (!selection) return;
    setOpenMenu('none');
    onAddNote?.(selection.from, selection.to);
    onDismiss();
  };

  const handleUnknown = () => {
    if (!selection) return;
    setOpenMenu('none');
    onAddUnknown?.(selection.from, selection.to);
    onDismiss();
  };

  const handleSubpage = () => {
    if (!selection) return;
    setOpenMenu('none');
    onCreateSubpage?.(selection.from, selection.to, selection.text);
    onDismiss();
  };

  const isPlacedBelow = placement.startsWith('bottom');
  const submenuOpenUpward = isTouchMobile && isKeyboardOpen;
  const sc = (action: EditorActionId) => getActionShortcutLabel(action);

  const turnIntoItems: Array<
    | { type: 'divider'; id: string }
    | {
        type: 'item';
        action: EditorActionId;
        label: string;
        shortcut?: string;
        icon: React.ReactNode;
      }
  > = [
    {
      type: 'item',
      action: 'block.paragraph',
      label: pick('正文段落', 'Paragraph', '本文'),
      shortcut: sc('block.paragraph'),
      icon: <Paragraph size={14} weight="regular" />,
    },
    {
      type: 'item',
      action: 'block.h1',
      label: pick('一级标题', 'Heading 1', '見出し 1'),
      shortcut: sc('block.h1'),
      icon: <TextHOne size={14} weight="bold" />,
    },
    {
      type: 'item',
      action: 'block.h2',
      label: pick('二级标题', 'Heading 2', '見出し 2'),
      shortcut: sc('block.h2'),
      icon: <TextHTwo size={14} weight="bold" />,
    },
    {
      type: 'item',
      action: 'block.h3',
      label: pick('三级标题', 'Heading 3', '見出し 3'),
      shortcut: sc('block.h3'),
      icon: <TextHThree size={14} weight="bold" />,
    },
    { type: 'divider', id: 'div-turn-lists' },
    {
      type: 'item',
      action: 'block.taskList',
      label: pick('任务列表', 'Task List', 'タスクリスト'),
      shortcut: sc('block.taskList'),
      icon: <CheckSquare size={14} weight="duotone" />,
    },
    {
      type: 'item',
      action: 'block.bulletList',
      label: pick('无序列表', 'Bullet List', '箇条書き'),
      shortcut: sc('block.bulletList'),
      icon: <ListBullets size={14} weight="regular" />,
    },
    {
      type: 'item',
      action: 'block.orderedList',
      label: pick('有序列表', 'Ordered List', '番号付きリスト'),
      shortcut: sc('block.orderedList'),
      icon: <ListNumbers size={14} weight="regular" />,
    },
    { type: 'divider', id: 'div-turn-blocks' },
    {
      type: 'item',
      action: 'block.quote',
      label: pick('引用块', 'Blockquote', '引用'),
      shortcut: sc('block.quote'),
      icon: <Quotes size={14} weight="duotone" />,
    },
    {
      type: 'item',
      action: 'block.codeFence',
      label: pick('代码块', 'Code Block', 'コードブロック'),
      shortcut: sc('block.codeFence'),
      icon: <CodeBlock size={14} weight="duotone" />,
    },
  ];

  const moreItems: Array<
    | { type: 'divider'; id: string }
    | {
        type: 'item';
        label: string;
        icon: React.ReactNode;
        shortcut?: string;
        onClick: () => void;
      }
  > = [
    {
      type: 'item',
      label: pick('行内公式 ($)', 'Inline Math ($)', 'インライン数式'),
      icon: <Sigma size={14} weight="regular" />,
      onClick: () => runFormat('format.inlineMath'),
    },
    {
      type: 'item',
      label: pick('上标 (^)', 'Superscript', '上付き'),
      icon: <TextSuperscript size={14} weight="regular" />,
      onClick: () => runFormat('format.sup'),
    },
    {
      type: 'item',
      label: pick('下标 (~)', 'Subscript', '下付き'),
      icon: <TextSubscript size={14} weight="regular" />,
      onClick: () => runFormat('format.sub'),
    },
    { type: 'divider', id: 'div-more-1' },
    {
      type: 'item',
      label: pick('清除格式', 'Clear Formatting', '書式をクリア'),
      icon: <Eraser size={14} weight="regular" />,
      onClick: () => runFormat('format.clear'),
    },
    {
      type: 'item',
      label: pick('Prettier 格式化文档', 'Format Document', 'ドキュメント整形'),
      shortcut: sc('format.document'),
      icon: <MagicWand size={14} weight="duotone" />,
      onClick: () => runFormat('format.document'),
    },
    { type: 'divider', id: 'div-more-2' },
    {
      type: 'item',
      label: pick('剪切', 'Cut', '切り取り'),
      icon: <Scissors size={14} weight="regular" />,
      onClick: () => {
        setOpenMenu('none');
        onClipboard('cut');
      },
    },
  ];

  return createPortal(
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {showBubble ? (
          <div
            ref={refs.setFloating}
            role="toolbar"
            aria-label={pick('快捷选区工具栏', 'Selection Quick Toolbar', '選択ツールバー')}
            {...preserveSelectionHandlers}
            className="typomark-selection-bubble fixed z-[135] select-none"
            style={{
              ...floatingStyles,
              maxWidth: 'calc(100vw - 20px)',
              visibility: isPositioned ? 'visible' : 'hidden',
              transition: isPositioned
                ? 'transform 115ms cubic-bezier(0.22, 1, 0.36, 1)'
                : undefined,
            }}
          >
            {/* Spring-Animated Notion / Feishu / Mubu Glass Pill */}
            <motion.div
              initial={{
                opacity: 0,
                scale: 0.93,
                y: isPlacedBelow ? -6 : 6,
              }}
              animate={{
                opacity: 1,
                scale: 1,
                y: 0,
              }}
              exit={{
                opacity: 0,
                scale: 0.96,
                y: isPlacedBelow ? -3 : 3,
                transition: { duration: 0.11, ease: 'easeOut' },
              }}
              transition={SPRING_BUBBLE}
              className="relative"
            >
              <div
                className="flex items-center gap-0.5 p-1 rounded-xl border overflow-x-auto no-scrollbar"
                style={{
                  backgroundColor:
                    'color-mix(in srgb, var(--panel-bg-color) 94%, transparent)',
                  backdropFilter: 'blur(18px) saturate(175%)',
                  WebkitBackdropFilter: 'blur(18px) saturate(175%)',
                  borderColor: 'var(--border-color)',
                  boxShadow:
                    '0 10px 30px -6px rgba(0, 0, 0, 0.16), 0 4px 10px -2px rgba(0, 0, 0, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
                  color: 'var(--text-color)',
                }}
              >
                {/* 1. Compact Priority Annotations: Highlight · Note · To Learn */}
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.92 }}
                  onClick={() => runFormat('format.highlight')}
                  title={pick('高亮标注 (==)', 'Highlight (==)', 'ハイライト')}
                  aria-label={pick('高亮', 'Highlight', 'ハイライト')}
                  className={`${pillBtnClass} rounded-lg flex items-center justify-center gap-1 font-medium shrink-0 transition-colors cursor-pointer hover:brightness-95`}
                  style={{
                    backgroundColor:
                      'color-mix(in srgb, var(--highlight-bg) 56%, transparent)',
                    color: 'var(--heading-color)',
                  }}
                >
                  <Highlighter
                    size={pillIconSize}
                    weight="duotone"
                    style={{ color: 'var(--highlight-icon-color, #b45309)' }}
                  />
                  <span>{pick('高亮', 'Mark', '蛍光')}</span>
                </motion.button>

                {onAddNote ? (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.92 }}
                    onClick={handleNote}
                    title={pick('添加右侧批注', 'Add Margin Note', 'メモを追加')}
                    aria-label={pick('批注', 'Note', 'メモ')}
                    className={`${pillBtnClass} rounded-lg flex items-center justify-center gap-1 font-medium shrink-0 transition-colors cursor-pointer hover:brightness-95`}
                    style={{
                      backgroundColor: 'var(--active-item-bg)',
                      color: 'var(--accent-color)',
                    }}
                  >
                    <ChatText size={pillIconSize} weight="duotone" />
                    <span>{pick('批注', 'Note', 'メモ')}</span>
                  </motion.button>
                ) : null}

                {onAddUnknown ? (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.92 }}
                    onClick={handleUnknown}
                    title={pick(
                      '加入「我不懂的东西」稍后搜索学习',
                      'Add to "To Learn" list',
                      '「わからないこと」に追加'
                    )}
                    aria-label={pick('不懂', 'To Learn', '不明')}
                    className={`${pillBtnClass} rounded-lg flex items-center justify-center gap-1 font-medium shrink-0 transition-colors cursor-pointer hover:brightness-95`}
                    style={{
                      backgroundColor: 'rgba(139, 92, 246, 0.13)',
                      color: '#7c3aed',
                    }}
                  >
                    <Question size={pillIconSize} weight="duotone" />
                    <span>{pick('不懂', 'Learn', '不明')}</span>
                  </motion.button>
                ) : null}

                {onCreateSubpage ? (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.92 }}
                    onClick={handleSubpage}
                    title={pick(
                      '创建 / 抽离为独立概念详解卡（[[概念]] 双向关联）',
                      'Create / Extract Concept Card ([[Wiki-Link]])',
                      '概念カードを作成・抽出'
                    )}
                    aria-label={pick('概念卡', 'Concept Card', '概念カード')}
                    className={`${pillBtnClass} rounded-lg flex items-center justify-center gap-1 font-medium shrink-0 transition-colors cursor-pointer hover:brightness-95`}
                    style={{
                      backgroundColor:
                        'color-mix(in srgb, var(--accent-color) 13%, transparent)',
                      color: 'var(--accent-color)',
                    }}
                  >
                    <Article size={pillIconSize} weight="duotone" />
                    <span>{pick('概念卡', 'Concept', '概念')}</span>
                  </motion.button>
                ) : null}

                <span
                  className="h-3.5 w-px mx-0.5 shrink-0"
                  style={{ backgroundColor: 'var(--subtle-border-color)' }}
                  aria-hidden="true"
                />

                {/* 2. Notion / Feishu Block Type Picker (H1 / H2 / H3 / Paragraph / Quote / Code) */}
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.93 }}
                  onClick={() =>
                    setOpenMenu((prev) => (prev === 'turnInto' ? 'none' : 'turnInto'))
                  }
                  title={pick(
                    '切换标题 / 段落 / 列表（H1·H2·H3）',
                    'Turn into Heading (H1-H3) / List / Block',
                    '見出し・ブロック変換'
                  )}
                  aria-label={pick('切换标题或块类型', 'Turn into', 'ブロック変換')}
                  aria-expanded={openMenu === 'turnInto'}
                  className={`${pillBtnClass} rounded-lg flex items-center justify-center gap-0.5 font-semibold shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                  style={{
                    backgroundColor:
                      openMenu === 'turnInto' ? 'var(--active-item-bg)' : undefined,
                    color:
                      openMenu === 'turnInto'
                        ? 'var(--accent-color)'
                        : 'var(--heading-color)',
                  }}
                >
                  <span className="font-mono text-[11.5px] leading-none">H</span>
                  <CaretDown
                    size={10}
                    weight="bold"
                    className="opacity-70 transition-transform duration-150"
                    style={{
                      transform:
                        openMenu === 'turnInto' ? 'rotate(180deg)' : 'rotate(0deg)',
                    }}
                  />
                </motion.button>

                {/* Direct 1-Click Common Markdown Block Controls: Task · Bullet · Ordered */}
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => runFormat('block.taskList')}
                  title={pick('任务列表 (- [ ])', 'Task List', 'タスクリスト')}
                  aria-label={pick('任务列表', 'Task List', 'タスクリスト')}
                  className={`${iconBtnClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                >
                  <CheckSquare size={iconSize} weight="duotone" />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => runFormat('block.bulletList')}
                  title={pick('无序列表 (-)', 'Bullet List', '箇条書き')}
                  aria-label={pick('无序列表', 'Bullet List', '箇条書き')}
                  className={`${iconBtnClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                >
                  <ListBullets size={iconSize} weight="regular" />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => runFormat('block.orderedList')}
                  title={pick('有序列表 (1.)', 'Ordered List', '番号付きリスト')}
                  aria-label={pick('有序列表', 'Ordered List', '番号付きリスト')}
                  className={`${iconBtnClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                >
                  <ListNumbers size={iconSize} weight="regular" />
                </motion.button>

                <span
                  className="h-3.5 w-px mx-0.5 shrink-0"
                  style={{ backgroundColor: 'var(--subtle-border-color)' }}
                  aria-hidden="true"
                />

                {/* 3. Core Inline Formats */}
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => runFormat('format.bold')}
                  title={`${pick('加粗', 'Bold', '太字')} (${sc('format.bold')})`}
                  aria-label={pick('加粗', 'Bold', '太字')}
                  className={`${iconBtnClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                >
                  <TextB size={iconSize} weight="bold" />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => runFormat('format.italic')}
                  title={`${pick('斜体', 'Italic', '斜体')} (${sc('format.italic')})`}
                  aria-label={pick('斜体', 'Italic', '斜体')}
                  className={`${iconBtnClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                >
                  <TextItalic size={iconSize} weight="regular" />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => runFormat('format.underline')}
                  title={`${pick('下划线', 'Underline', '下線')} (${sc('format.underline')})`}
                  aria-label={pick('下划线', 'Underline', '下線')}
                  className={`${iconBtnClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                >
                  <TextUnderline size={iconSize} weight="regular" />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => runFormat('format.strike')}
                  title={`${pick('删除线', 'Strikethrough', '取り消し線')} (${sc('format.strike')})`}
                  aria-label={pick('删除线', 'Strikethrough', '取り消し線')}
                  className={`${iconBtnClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                >
                  <TextStrikethrough size={iconSize} weight="regular" />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => runFormat('format.code')}
                  title={`${pick('行内代码', 'Inline Code', 'インラインコード')} (${sc('format.code')})`}
                  aria-label={pick('行内代码', 'Inline Code', 'インラインコード')}
                  className={`${iconBtnClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                >
                  <Code size={iconSize} weight="regular" />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => runFormat('format.link')}
                  title={`${pick('插入链接', 'Link', 'リンク')} (${sc('format.link')})`}
                  aria-label={pick('插入链接', 'Link', 'リンク')}
                  className={`${iconBtnClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                >
                  <LinkSimple size={iconSize} weight="regular" />
                </motion.button>

                <span
                  className="h-3.5 w-px mx-0.5 shrink-0"
                  style={{ backgroundColor: 'var(--subtle-border-color)' }}
                  aria-hidden="true"
                />

                {/* 4. Copy + More Overflow */}
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={handleCopy}
                  title={pick('复制', 'Copy', 'コピー')}
                  aria-label={pick('复制', 'Copy', 'コピー')}
                  className={`${iconBtnClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                  style={{
                    color: copiedFlash
                      ? 'var(--success-color, #059669)'
                      : 'var(--text-color)',
                  }}
                >
                  {copiedFlash ? (
                    <Check size={iconSize} weight="bold" />
                  ) : (
                    <CopySimple size={iconSize} weight="regular" />
                  )}
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() =>
                    setOpenMenu((prev) => (prev === 'more' ? 'none' : 'more'))
                  }
                  title={pick('更多格式与操作', 'More formatting', 'その他')}
                  aria-label={pick('更多', 'More', 'その他')}
                  aria-expanded={openMenu === 'more'}
                  className={`${iconBtnClass} rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                  style={{
                    backgroundColor:
                      openMenu === 'more' ? 'var(--active-item-bg)' : undefined,
                    color:
                      openMenu === 'more'
                        ? 'var(--accent-color)'
                        : 'var(--muted-text-color)',
                  }}
                >
                  <DotsThree size={iconSize + 1} weight="bold" />
                </motion.button>
              </div>

              {/* Spring-Animated "Turn Into" (Headings H1-H3 / Lists / Blocks) Dropdown */}
              <AnimatePresence>
                {openMenu === 'turnInto' ? (
                  <motion.div
                    key="submenu-turnInto"
                    initial={{
                      opacity: 0,
                      scale: 0.94,
                      y: submenuOpenUpward ? 6 : -6,
                    }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{
                      opacity: 0,
                      scale: 0.96,
                      y: submenuOpenUpward ? 4 : -4,
                      transition: { duration: 0.1 },
                    }}
                    transition={SPRING_MENU}
                    className={`absolute left-1 sm:left-[132px] min-w-[196px] py-1 px-1 rounded-xl border ${
                      submenuOpenUpward
                        ? 'bottom-[calc(100%+6px)]'
                        : 'top-[calc(100%+6px)]'
                    }`}
                    style={{
                      backgroundColor:
                        'color-mix(in srgb, var(--panel-bg-color) 96%, transparent)',
                      backdropFilter: 'blur(18px) saturate(170%)',
                      WebkitBackdropFilter: 'blur(18px) saturate(170%)',
                      borderColor: 'var(--border-color)',
                      boxShadow:
                        '0 14px 34px -8px rgba(0, 0, 0, 0.18), 0 4px 12px -2px rgba(0, 0, 0, 0.08)',
                      color: 'var(--text-color)',
                    }}
                  >
                    <div
                      className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider opacity-60"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      {pick('转换为', 'Turn into', '変換')}
                    </div>
                    {turnIntoItems.map((entry) =>
                      entry.type === 'divider' ? (
                        <div
                          key={entry.id}
                          className="my-1 h-px mx-1.5"
                          style={{ backgroundColor: 'var(--subtle-border-color)' }}
                        />
                      ) : (
                        <motion.button
                          key={entry.action}
                          type="button"
                          whileTap={{ scale: 0.97 }}
                          onClick={() => runFormat(entry.action)}
                          className={`w-full px-2 ${
                            isTouchMobile ? 'py-2 text-[13px]' : 'py-1.5 text-[12px]'
                          } rounded-lg flex items-center justify-between gap-3 text-left transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="opacity-80 shrink-0">{entry.icon}</span>
                            <span className="truncate font-medium">{entry.label}</span>
                          </span>
                          {entry.shortcut ? (
                            <span
                              className="text-[10.5px] font-mono opacity-55 shrink-0"
                              style={{ color: 'var(--muted-text-color)' }}
                            >
                              {entry.shortcut}
                            </span>
                          ) : null}
                        </motion.button>
                      )
                    )}
                  </motion.div>
                ) : null}

                {/* Spring-Animated "More" Overflow Popover */}
                {openMenu === 'more' ? (
                  <motion.div
                    key="submenu-more"
                    initial={{
                      opacity: 0,
                      scale: 0.94,
                      y: submenuOpenUpward ? 6 : -6,
                    }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{
                      opacity: 0,
                      scale: 0.96,
                      y: submenuOpenUpward ? 4 : -4,
                      transition: { duration: 0.1 },
                    }}
                    transition={SPRING_MENU}
                    className={`absolute right-0 min-w-[192px] py-1 px-1 rounded-xl border ${
                      submenuOpenUpward
                        ? 'bottom-[calc(100%+6px)]'
                        : 'top-[calc(100%+6px)]'
                    }`}
                    style={{
                      backgroundColor:
                        'color-mix(in srgb, var(--panel-bg-color) 96%, transparent)',
                      backdropFilter: 'blur(18px) saturate(170%)',
                      WebkitBackdropFilter: 'blur(18px) saturate(170%)',
                      borderColor: 'var(--border-color)',
                      boxShadow:
                        '0 14px 34px -8px rgba(0, 0, 0, 0.18), 0 4px 12px -2px rgba(0, 0, 0, 0.08)',
                      color: 'var(--text-color)',
                    }}
                  >
                    {moreItems.map((entry) =>
                      entry.type === 'divider' ? (
                        <div
                          key={entry.id}
                          className="my-1 h-px mx-1.5"
                          style={{ backgroundColor: 'var(--subtle-border-color)' }}
                        />
                      ) : (
                        <motion.button
                          key={entry.label}
                          type="button"
                          whileTap={{ scale: 0.97 }}
                          onClick={entry.onClick}
                          className={`w-full px-2 ${
                            isTouchMobile ? 'py-2 text-[13px]' : 'py-1.5 text-[12px]'
                          } rounded-lg flex items-center justify-between gap-3 text-left transition-colors cursor-pointer hover:bg-[var(--hover-bg)]`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="opacity-80 shrink-0">{entry.icon}</span>
                            <span className="truncate">{entry.label}</span>
                          </span>
                          {entry.shortcut ? (
                            <span
                              className="text-[10.5px] font-mono opacity-55 shrink-0"
                              style={{ color: 'var(--muted-text-color)' }}
                            >
                              {entry.shortcut}
                            </span>
                          ) : null}
                        </motion.button>
                      )
                    )}
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>
    </MotionConfig>,
    document.body
  );
};
