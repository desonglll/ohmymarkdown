import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { EXIT_FAST, SPRING_POPOVER, SPRING_SNAPPY } from '../utils/motionPresets';
import {
  AlignCenterVertical,
  ArrowCounterClockwise,
  Article,
  CaretRight,
  ChatText,
  Check,
  CheckSquare,
  ClipboardText,
  ClockCounterClockwise,
  Code,
  CodeBlock,
  CodeSimple,
  Command,
  Copy,
  CopySimple,
  Crosshair,
  DownloadSimple,
  Eraser,
  Eye,
  FileCode,
  FileMd,
  FilePlus,
  FileText,
  FlowerLotus,
  FolderOpen,
  FolderSimple,
  FolderSimplePlus,
  Function as FunctionIcon,
  Highlighter,
  Keyboard,
  Link as LinkIcon,
  ListBullets,
  ListNumbers,
  MagicWand,
  Paragraph,
  PencilSimple,
  Presentation,
  PushPin,
  Question,
  Quotes,
  Scissors,
  ShareNetwork,
  SplitHorizontal,
  Star,
  Table,
  TextB,
  TextHOne,
  TextHThree,
  TextHTwo,
  TextItalic,
  TextStrikethrough,
  TextUnderline,
  Trash,
} from '@phosphor-icons/react';
import type { EditorActionId } from '../types';
import {
  formatShortcut,
  getActionShortcutLabel,
  type OrderedListRunInfo,
} from '../editor/keymaps';
import { useI18n, type Locale } from '../i18n';

export type ContextMenuTarget =
  | {
      kind: 'editor';
      hasSelection: boolean;
      selectedText: string;
      selectionFrom: number;
      selectionTo: number;
      orderedListInfo?: OrderedListRunInfo | null;
    }
  | {
      kind: 'file';
      docId: string;
      docTitle: string;
      docFolder: string;
    }
  | {
      kind: 'files-batch';
      docIds: string[];
    }
  | {
      kind: 'folder';
      folderName: string;
    }
  | {
      kind: 'global';
    };

export interface ContextMenuState {
  x: number;
  y: number;
  target: ContextMenuTarget;
}

export interface ContextMenuProps {
  menu: ContextMenuState | null;
  folders: string[];
  sourceMode: boolean;
  presentationMode?: boolean;
  livePptOpen?: boolean;
  focusMode: boolean;
  typewriterMode: boolean;
  zenMode?: boolean;
  onClose: () => void;
  onAction: (action: EditorActionId) => void;
  onAddNote: (from: number, to: number) => void;
  onAddUnknown?: (from: number, to: number) => void;
  onCreateSubpage?: (from: number, to: number, text: string) => void;
  onClipboardAction: (op: 'copy' | 'cut' | 'paste') => void;
  onCreateDocInFolder: (folder: string) => void;
  onRenameDoc: (docId: string) => void;
  onDuplicateDoc: (docId: string) => void;
  pinnedDocIds?: string[];
  favoriteDocIds?: string[];
  onTogglePinDoc?: (docId: string) => void;
  onToggleFavoriteDoc?: (docId: string) => void;
  onDeleteDoc: (docId: string) => void;
  onDeleteDocs?: (docIds: string[]) => void;
  onMoveDocToFolder: (docId: string, folder: string) => void;
  onMoveDocsToFolder?: (docIds: string[], folder: string) => void;
  onClearSelection?: () => void;
  onExportDocMarkdown: (docId: string) => void;
  onShareDoc?: (docId: string) => void;
  onCreateSubfolder?: (parentFolder: string) => void;
  onRenameFolder: (folder: string) => void;
  onDeleteFolder: (folder: string) => void;
  onOpenHistory: () => void;
  onSetOrderedListStart?: (lineNumber: number, newStart: number) => void;
}

type SubmenuId = 'format' | 'insert' | 'view' | 'moveToFolder';

interface MenuEntryAction {
  kind: 'action';
  id: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  checked?: boolean;
  emphasis?: 'highlight' | 'accent';
  onSelect: () => void;
}

interface MenuEntrySubmenu {
  kind: 'submenu';
  id: SubmenuId;
  label: string;
  icon: React.ReactNode;
  items: MenuEntry[];
}

interface MenuEntryDivider {
  kind: 'divider';
  id: string;
}

type MenuEntry = MenuEntryAction | MenuEntrySubmenu | MenuEntryDivider;

interface ActiveSubmenuState {
  id: SubmenuId;
  anchorRect: DOMRect;
  items: MenuEntry[];
}

const VIEWPORT_PADDING = 10;

function pickLocale(
  locale: Locale,
  labels: { en: string; zh: string; ja?: string }
): string {
  if (locale === 'zh-CN') return labels.zh;
  if (locale === 'ja') return labels.ja ?? labels.en;
  return labels.en;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  menu,
  folders,
  sourceMode,
  presentationMode = false,
  livePptOpen = false,
  focusMode,
  typewriterMode,
  zenMode = false,
  onClose,
  onAction,
  onAddNote,
  onAddUnknown,
  onCreateSubpage,
  onClipboardAction,
  onCreateDocInFolder,
  onRenameDoc,
  onDuplicateDoc,
  pinnedDocIds = [],
  favoriteDocIds = [],
  onTogglePinDoc,
  onToggleFavoriteDoc,
  onDeleteDoc,
  onDeleteDocs,
  onMoveDocToFolder,
  onMoveDocsToFolder,
  onClearSelection,
  onExportDocMarkdown,
  onShareDoc,
  onCreateSubfolder,
  onRenameFolder,
  onDeleteFolder,
  onOpenHistory,
  onSetOrderedListStart,
}) => {
  const { locale, t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);
  const subMenuRef = useRef<HTMLDivElement>(null);
  const closeSubTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [position, setPosition] = useState<{ x: number; y: number }>(() => ({
    x: menu?.x ?? 0,
    y: menu?.y ?? 0,
  }));

  const [activeSubmenu, setActiveSubmenu] = useState<ActiveSubmenuState | null>(null);
  const [subPosition, setSubPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hoveredMainId, setHoveredMainId] = useState<string | null>(null);
  const [hoveredSubId, setHoveredSubId] = useState<string | null>(null);

  const clearSubmenuTimer = useCallback(() => {
    if (closeSubTimerRef.current !== null) {
      clearTimeout(closeSubTimerRef.current);
      closeSubTimerRef.current = null;
    }
  }, []);

  const scheduleCloseSubmenu = useCallback(() => {
    clearSubmenuTimer();
    closeSubTimerRef.current = setTimeout(() => {
      setActiveSubmenu(null);
    }, 150);
  }, [clearSubmenuTimer]);

  const openSubmenu = useCallback(
    (entry: MenuEntrySubmenu, triggerEl: HTMLElement) => {
      clearSubmenuTimer();
      const rect = triggerEl.getBoundingClientRect();
      setActiveSubmenu((prev) => {
        if (prev?.id === entry.id) {
          return { ...prev, anchorRect: rect, items: entry.items };
        }
        return { id: entry.id, anchorRect: rect, items: entry.items };
      });
    },
    [clearSubmenuTimer]
  );

  // Cleanup timer on unmount
  useEffect(() => {
    return () => clearSubmenuTimer();
  }, [clearSubmenuTimer]);

  // Synchronously reset submenu & clamp main menu within viewport BEFORE first paint
  useLayoutEffect(() => {
    clearSubmenuTimer();
    setActiveSubmenu(null);
    setHoveredMainId(null);
    setHoveredSubId(null);

    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let nextX = menu.x;
    let nextY = menu.y;

    if (nextX + rect.width > vw - VIEWPORT_PADDING) {
      const flippedX = menu.x - rect.width;
      nextX =
        flippedX >= VIEWPORT_PADDING
          ? flippedX
          : Math.max(VIEWPORT_PADDING, vw - rect.width - VIEWPORT_PADDING);
    } else if (nextX < VIEWPORT_PADDING) {
      nextX = VIEWPORT_PADDING;
    }

    if (nextY + rect.height > vh - VIEWPORT_PADDING) {
      const flippedY = menu.y - rect.height;
      nextY =
        flippedY >= VIEWPORT_PADDING
          ? flippedY
          : Math.max(VIEWPORT_PADDING, vh - rect.height - VIEWPORT_PADDING);
    } else if (nextY < VIEWPORT_PADDING) {
      nextY = VIEWPORT_PADDING;
    }

    setPosition({ x: Math.round(nextX), y: Math.round(nextY) });
  }, [menu, clearSubmenuTimer]);

  // Clamp flyout submenu within viewport before paint (flips left/up automatically near edges)
  useLayoutEffect(() => {
    if (!activeSubmenu || !subMenuRef.current) return;
    const subRect = subMenuRef.current.getBoundingClientRect();
    const anchor = activeSubmenu.anchorRect;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Prefer opening to the right; flip left if near right edge
    let nextX = anchor.right + 4;
    if (nextX + subRect.width > vw - VIEWPORT_PADDING) {
      const flippedLeft = anchor.left - subRect.width - 4;
      nextX =
        flippedLeft >= VIEWPORT_PADDING
          ? flippedLeft
          : Math.max(VIEWPORT_PADDING, vw - subRect.width - VIEWPORT_PADDING);
    }

    // Align top with trigger row; shift upward if near bottom edge
    let nextY = anchor.top - 5;
    if (nextY + subRect.height > vh - VIEWPORT_PADDING) {
      const alignedBottom = anchor.bottom + 5 - subRect.height;
      nextY =
        alignedBottom >= VIEWPORT_PADDING
          ? alignedBottom
          : Math.max(VIEWPORT_PADDING, vh - subRect.height - VIEWPORT_PADDING);
    }
    if (nextY < VIEWPORT_PADDING) {
      nextY = VIEWPORT_PADDING;
    }

    setSubPosition({ x: Math.round(nextX), y: Math.round(nextY) });
  }, [activeSubmenu]);

  // Global dismissal listeners (Escape, outside click, resize, scroll, blur)
  useEffect(() => {
    if (!menu) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (event.button === 2) return;
      const targetNode = event.target as Node | null;
      if (
        (menuRef.current && targetNode && menuRef.current.contains(targetNode)) ||
        (subMenuRef.current && targetNode && subMenuRef.current.contains(targetNode))
      ) {
        return;
      }
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };

    const handleScroll = (event: Event) => {
      const targetNode = event.target as Node | null;
      if (
        (menuRef.current && targetNode && menuRef.current.contains(targetNode)) ||
        (subMenuRef.current && targetNode && subMenuRef.current.contains(targetNode))
      ) {
        return;
      }
      onClose();
    };

    const handleResizeOrBlur = () => {
      onClose();
    };

    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleResizeOrBlur);
    window.addEventListener('blur', handleResizeOrBlur);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      window.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleResizeOrBlur);
      window.removeEventListener('blur', handleResizeOrBlur);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [menu, onClose]);

  const runAndClose = useCallback(
    (fn: () => void) => {
      onClose();
      fn();
    },
    [onClose]
  );

  const normalizedFolders = useMemo(() => {
    const set = new Set<string>();
    for (const f of folders) {
      const clean = f.trim();
      if (clean) set.add(clean);
    }
    if (menu?.target.kind === 'file' && menu.target.docFolder.trim()) {
      set.add(menu.target.docFolder.trim());
    }
    if (set.size === 0) {
      set.add('Notes');
    }
    return Array.from(set).sort((a, b) => {
      if (a === 'Guides') return -1;
      if (b === 'Guides') return 1;
      return a.localeCompare(b);
    });
  }, [folders, menu]);

  const entries = useMemo<MenuEntry[]>(() => {
    if (!menu) return [];
    const { target } = menu;

    if (target.kind === 'editor') {
      const hasSel = target.hasSelection;

      const formatSubItems: MenuEntry[] = [
        {
          kind: 'action',
          id: 'format.bold',
          label: t('menu.bold'),
          icon: <TextB size={15} weight="bold" />,
          shortcut: getActionShortcutLabel('format.bold'),
          onSelect: () => runAndClose(() => onAction('format.bold')),
        },
        {
          kind: 'action',
          id: 'format.italic',
          label: t('menu.italic'),
          icon: <TextItalic size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('format.italic'),
          onSelect: () => runAndClose(() => onAction('format.italic')),
        },
        {
          kind: 'action',
          id: 'format.underline',
          label: t('menu.underline'),
          icon: <TextUnderline size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('format.underline'),
          onSelect: () => runAndClose(() => onAction('format.underline')),
        },
        {
          kind: 'action',
          id: 'format.code',
          label: t('menu.inlineCode'),
          icon: <Code size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('format.code'),
          onSelect: () => runAndClose(() => onAction('format.code')),
        },
        {
          kind: 'action',
          id: 'format.strike',
          label: t('menu.strikethrough'),
          icon: <TextStrikethrough size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('format.strike'),
          onSelect: () => runAndClose(() => onAction('format.strike')),
        },
        {
          kind: 'action',
          id: 'format.link',
          label: t('menu.hyperlink'),
          icon: <LinkIcon size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('format.link'),
          onSelect: () => runAndClose(() => onAction('format.link')),
        },
        { kind: 'divider', id: 'div-format-clear' },
        {
          kind: 'action',
          id: 'format.clear',
          label: t('menu.clearFormat'),
          icon: <Eraser size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('format.clear'),
          onSelect: () => runAndClose(() => onAction('format.clear')),
        },
      ];

      const insertSubItems: MenuEntry[] = [
        {
          kind: 'action',
          id: 'block.h1',
          label: t('menu.heading1'),
          icon: <TextHOne size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('block.h1'),
          onSelect: () => runAndClose(() => onAction('block.h1')),
        },
        {
          kind: 'action',
          id: 'block.h2',
          label: t('menu.heading2'),
          icon: <TextHTwo size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('block.h2'),
          onSelect: () => runAndClose(() => onAction('block.h2')),
        },
        {
          kind: 'action',
          id: 'block.h3',
          label: t('menu.heading3'),
          icon: <TextHThree size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('block.h3'),
          onSelect: () => runAndClose(() => onAction('block.h3')),
        },
        {
          kind: 'action',
          id: 'block.paragraph',
          label: t('menu.paragraphBlock'),
          icon: <Paragraph size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('block.paragraph'),
          onSelect: () => runAndClose(() => onAction('block.paragraph')),
        },
        { kind: 'divider', id: 'div-insert-blocks' },
        {
          kind: 'action',
          id: 'block.quote',
          label: t('menu.blockquote'),
          icon: <Quotes size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('block.quote'),
          onSelect: () => runAndClose(() => onAction('block.quote')),
        },
        {
          kind: 'action',
          id: 'block.codeFence',
          label: t('menu.codeFence'),
          icon: <CodeBlock size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('block.codeFence'),
          onSelect: () => runAndClose(() => onAction('block.codeFence')),
        },
        {
          kind: 'action',
          id: 'block.mathBlock',
          label: t('menu.mathBlock'),
          icon: <FunctionIcon size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('block.mathBlock'),
          onSelect: () => runAndClose(() => onAction('block.mathBlock')),
        },
        {
          kind: 'action',
          id: 'block.table',
          label: t('menu.insertTable'),
          icon: <Table size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('block.table'),
          onSelect: () => runAndClose(() => onAction('block.table')),
        },
        { kind: 'divider', id: 'div-insert-lists' },
        {
          kind: 'action',
          id: 'block.taskList',
          label: t('menu.taskList'),
          icon: <CheckSquare size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('block.taskList'),
          onSelect: () => runAndClose(() => onAction('block.taskList')),
        },
        {
          kind: 'action',
          id: 'block.bulletList',
          label: t('menu.bulletList'),
          icon: <ListBullets size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('block.bulletList'),
          onSelect: () => runAndClose(() => onAction('block.bulletList')),
        },
        {
          kind: 'action',
          id: 'block.orderedList',
          label: t('menu.orderedList'),
          icon: <ListNumbers size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('block.orderedList'),
          onSelect: () => runAndClose(() => onAction('block.orderedList')),
        },
      ];

      const viewSubItems: MenuEntry[] = [
        {
          kind: 'action',
          id: 'view.toggleSourceMode',
          label: t('menu.sourceMode'),
          icon: <CodeSimple size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('view.toggleSourceMode'),
          checked: sourceMode && !presentationMode,
          onSelect: () => runAndClose(() => onAction('view.toggleSourceMode')),
        },
        {
          kind: 'action',
          id: 'view.toggleLivePptSidebar',
          label: t('menu.livePptPreview'),
          icon: <SplitHorizontal size={15} weight="duotone" />,
          checked: livePptOpen && !presentationMode,
          onSelect: () => runAndClose(() => onAction('view.toggleLivePptSidebar')),
        },
        {
          kind: 'action',
          id: 'view.togglePresentationMode',
          label: t('menu.pptMode'),
          icon: <Presentation size={15} weight="duotone" />,
          shortcut: getActionShortcutLabel('view.togglePresentationMode'),
          checked: presentationMode,
          onSelect: () => runAndClose(() => onAction('view.togglePresentationMode')),
        },
        {
          kind: 'action',
          id: 'view.toggleFocusMode',
          label: t('menu.focusMode'),
          icon: <Crosshair size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('view.toggleFocusMode'),
          checked: focusMode,
          onSelect: () => runAndClose(() => onAction('view.toggleFocusMode')),
        },
        {
          kind: 'action',
          id: 'view.toggleTypewriterMode',
          label: t('menu.typewriterMode'),
          icon: <AlignCenterVertical size={15} weight="regular" />,
          shortcut: getActionShortcutLabel('view.toggleTypewriterMode'),
          checked: typewriterMode,
          onSelect: () => runAndClose(() => onAction('view.toggleTypewriterMode')),
        },
        {
          kind: 'action',
          id: 'view.toggleZenMode',
          label: t('menu.zenMode'),
          icon: <FlowerLotus size={15} weight={zenMode ? 'duotone' : 'regular'} />,
          shortcut: getActionShortcutLabel('view.toggleZenMode'),
          checked: zenMode,
          onSelect: () => runAndClose(() => onAction('view.toggleZenMode')),
        },
        { kind: 'divider', id: 'div-view-history' },
        {
          kind: 'action',
          id: 'view.history',
          label: t('history.versionHistory'),
          icon: <ClockCounterClockwise size={15} weight="regular" />,
          onSelect: () => runAndClose(onOpenHistory),
        },
      ];

      const olInfo = target.orderedListInfo ?? null;
      const orderedListEntries: MenuEntry[] =
        olInfo && onSetOrderedListStart
          ? [
              { kind: 'divider', id: 'div-editor-ol' },
              {
                kind: 'action',
                id: 'ol.restartAtOne',
                label: pickLocale(locale, {
                  en: 'Restart numbering at 1',
                  zh: '从 1 重新开始编号',
                  ja: '1 から番号を振り直す',
                }),
                icon: <ArrowCounterClockwise size={15} weight="duotone" />,
                checked: olInfo.currentStart === 1,
                onSelect: () =>
                  runAndClose(() => onSetOrderedListStart(olInfo.lineNumber, 1)),
              },
              ...(olInfo.previousNextNumber !== null
                ? [
                    {
                      kind: 'action' as const,
                      id: 'ol.continuePrevious',
                      label: pickLocale(locale, {
                        en: `Continue previous list (from ${olInfo.previousNextNumber})`,
                        zh: `继续上一列表编号（从 ${olInfo.previousNextNumber} 开始）`,
                        ja: `前のリストから続行（${olInfo.previousNextNumber} から）`,
                      }),
                      icon: <ListNumbers size={15} weight="duotone" />,
                      checked: olInfo.currentStart === olInfo.previousNextNumber,
                      onSelect: () =>
                        runAndClose(() =>
                          onSetOrderedListStart(
                            olInfo.lineNumber,
                            olInfo.previousNextNumber!
                          )
                        ),
                    },
                  ]
                : []),
            ]
          : [];

      return [
        {
          kind: 'action',
          id: 'quick.highlight',
          label: pickLocale(locale, {
            en: 'Highlight',
            zh: '高亮标记',
            ja: 'ハイライト',
          }),
          icon: <Highlighter size={16} weight="duotone" />,
          shortcut: getActionShortcutLabel('format.highlight'),
          emphasis: 'highlight',
          onSelect: () => runAndClose(() => onAction('format.highlight')),
        },
        {
          kind: 'action',
          id: 'quick.underline',
          label: t('menu.underline'),
          icon: <TextUnderline size={16} weight="regular" />,
          shortcut: getActionShortcutLabel('format.underline'),
          onSelect: () => runAndClose(() => onAction('format.underline')),
        },
        {
          kind: 'action',
          id: 'quick.addNote',
          label: pickLocale(locale, {
            en: 'Add Note',
            zh: '添加 Note 批注',
            ja: 'ノート注釈を追加',
          }),
          hint: !hasSel
            ? pickLocale(locale, {
                en: 'Select text',
                zh: '需选中文本',
                ja: 'テキスト選択',
              })
            : undefined,
          icon: <ChatText size={16} weight="duotone" />,
          disabled: !hasSel,
          emphasis: hasSel ? 'accent' : undefined,
          onSelect: () =>
            runAndClose(() => onAddNote(target.selectionFrom, target.selectionTo)),
        },
        ...(onAddUnknown
          ? [
              {
                kind: 'action' as const,
                id: 'quick.addUnknown',
                label: pickLocale(locale, {
                  en: 'Mark as "To Learn"',
                  zh: '标记为「我不懂的东西」',
                  ja: '「わからないこと」に追加',
                }),
                hint: !hasSel
                  ? pickLocale(locale, {
                      en: 'Select text',
                      zh: '需选中文本',
                      ja: 'テキスト選択',
                    })
                  : undefined,
                icon: <Question size={16} weight="duotone" style={{ color: '#7c3aed' }} />,
                disabled: !hasSel,
                onSelect: () =>
                  runAndClose(() =>
                    onAddUnknown(target.selectionFrom, target.selectionTo)
                  ),
              },
            ]
          : []),
        ...(onCreateSubpage
          ? [
              {
                kind: 'action' as const,
                id: 'quick.createSubpage',
                label: pickLocale(locale, {
                  en: 'Create / Extract Concept Card',
                  zh: '创建 / 抽离为概念详解卡',
                  ja: '概念カードを作成・抽出',
                }),
                hint: !hasSel
                  ? pickLocale(locale, {
                      en: 'Select text',
                      zh: '需选中文本',
                      ja: 'テキスト選択',
                    })
                  : undefined,
                icon: (
                  <Article
                    size={16}
                    weight="duotone"
                    style={{ color: 'var(--accent-color)' }}
                  />
                ),
                disabled: !hasSel,
                onSelect: () =>
                  runAndClose(() =>
                    onCreateSubpage(
                      target.selectionFrom,
                      target.selectionTo,
                      target.selectedText
                    )
                  ),
              },
            ]
          : []),
        ...orderedListEntries,
        { kind: 'divider', id: 'div-editor-1' },
        {
          kind: 'action',
          id: 'clip.cut',
          label: pickLocale(locale, { en: 'Cut', zh: '剪切', ja: '切り取り' }),
          icon: <Scissors size={15} weight="regular" />,
          shortcut: formatShortcut('Mod-x'),
          disabled: !hasSel,
          onSelect: () => runAndClose(() => onClipboardAction('cut')),
        },
        {
          kind: 'action',
          id: 'clip.copy',
          label: pickLocale(locale, { en: 'Copy', zh: '复制', ja: 'コピー' }),
          icon: <Copy size={15} weight="regular" />,
          shortcut: formatShortcut('Mod-c'),
          disabled: !hasSel,
          onSelect: () => runAndClose(() => onClipboardAction('copy')),
        },
        {
          kind: 'action',
          id: 'clip.paste',
          label: pickLocale(locale, { en: 'Paste', zh: '粘贴', ja: '貼り付け' }),
          icon: <ClipboardText size={15} weight="regular" />,
          shortcut: formatShortcut('Mod-v'),
          onSelect: () => runAndClose(() => onClipboardAction('paste')),
        },
        {
          kind: 'action',
          id: 'edit.copyMarkdown',
          label: t('menu.copyMd'),
          icon: <FileMd size={15} weight="regular" />,
          onSelect: () => runAndClose(() => onAction('edit.copyMarkdown')),
        },
        {
          kind: 'action',
          id: 'edit.copyHtml',
          label: t('menu.copyHtml'),
          icon: <FileCode size={15} weight="regular" />,
          onSelect: () => runAndClose(() => onAction('edit.copyHtml')),
        },
        { kind: 'divider', id: 'div-editor-2' },
        {
          kind: 'submenu',
          id: 'format',
          label: t('menu.format'),
          icon: <TextB size={15} weight="regular" />,
          items: formatSubItems,
        },
        {
          kind: 'submenu',
          id: 'insert',
          label: pickLocale(locale, {
            en: 'Paragraph & Insert',
            zh: '段落与插入',
            ja: '段落・挿入',
          }),
          icon: <Paragraph size={15} weight="regular" />,
          items: insertSubItems,
        },
        { kind: 'divider', id: 'div-editor-3' },
        {
          kind: 'action',
          id: 'format.document',
          label: pickLocale(locale, {
            en: 'Format Document',
            zh: '格式化文档 (Prettier)',
            ja: 'ドキュメントを整形',
          }),
          icon: <MagicWand size={15} weight="duotone" />,
          shortcut: getActionShortcutLabel('format.document'),
          onSelect: () => runAndClose(() => onAction('format.document')),
        },
        {
          kind: 'submenu',
          id: 'view',
          label: pickLocale(locale, {
            en: 'View Modes',
            zh: '视图模式',
            ja: '表示モード',
          }),
          icon: <Eye size={15} weight="regular" />,
          items: viewSubItems,
        },
      ];
    }

    if (target.kind === 'file') {
      const isRootCurrent = !target.docFolder || !target.docFolder.trim();
      const moveItems: MenuEntry[] = [
        {
          kind: 'action',
          id: 'move-__root__',
          label: pickLocale(locale, {
            en: 'Root (/)',
            zh: '根目录 (/)',
            ja: 'ルート (/)',
          }),
          icon: isRootCurrent ? (
            <FolderOpen size={15} weight="duotone" />
          ) : (
            <FolderSimple size={15} weight="duotone" />
          ),
          checked: isRootCurrent,
          disabled: isRootCurrent,
          onSelect: () => runAndClose(() => onMoveDocToFolder(target.docId, '')),
        },
        ...normalizedFolders.map((folder) => {
          const isCurrent = folder === target.docFolder;
          return {
            kind: 'action' as const,
            id: `move-${folder}`,
            label: folder,
            icon: isCurrent ? (
              <FolderOpen size={15} weight="duotone" />
            ) : (
              <FolderSimple size={15} weight="duotone" />
            ),
            checked: isCurrent,
            disabled: isCurrent,
            onSelect: () =>
              runAndClose(() => onMoveDocToFolder(target.docId, folder)),
          };
        }),
      ];

      const isPinned = pinnedDocIds.includes(target.docId);
      const isFav = favoriteDocIds.includes(target.docId);

      return [
        ...(onTogglePinDoc
          ? [
              {
                kind: 'action' as const,
                id: 'file.togglePin',
                label: isPinned
                  ? pickLocale(locale, {
                      en: 'Unpin from Top',
                      zh: '取消置顶',
                      ja: 'ピン留めを解除',
                    })
                  : pickLocale(locale, {
                      en: 'Pin to Top',
                      zh: '置顶文档',
                      ja: '上にピン留め',
                    }),
                icon: (
                  <PushPin
                    size={15}
                    weight={isPinned ? 'fill' : 'regular'}
                    style={{ color: isPinned ? 'var(--accent-color)' : undefined }}
                  />
                ),
                onSelect: () => runAndClose(() => onTogglePinDoc(target.docId)),
              },
            ]
          : []),
        ...(onToggleFavoriteDoc
          ? [
              {
                kind: 'action' as const,
                id: 'file.toggleFavorite',
                label: isFav
                  ? pickLocale(locale, {
                      en: 'Remove from Favorites',
                      zh: '移出收藏夹',
                      ja: 'お気に入りから削除',
                    })
                  : pickLocale(locale, {
                      en: 'Add to Favorites',
                      zh: '加入收藏夹',
                      ja: 'お気に入りに追加',
                    }),
                icon: (
                  <Star
                    size={15}
                    weight={isFav ? 'fill' : 'regular'}
                    style={{ color: isFav ? '#f59e0b' : undefined }}
                  />
                ),
                onSelect: () => runAndClose(() => onToggleFavoriteDoc(target.docId)),
              },
            ]
          : []),
        ...(onTogglePinDoc || onToggleFavoriteDoc
          ? [{ kind: 'divider' as const, id: 'div-file-pin-fav' }]
          : []),
        {
          kind: 'action',
          id: 'file.rename',
          label: t('sidebar.rename'),
          icon: <PencilSimple size={15} weight="regular" />,
          onSelect: () => runAndClose(() => onRenameDoc(target.docId)),
        },
        {
          kind: 'action',
          id: 'file.duplicate',
          label: t('sidebar.duplicate'),
          icon: <CopySimple size={15} weight="regular" />,
          onSelect: () => runAndClose(() => onDuplicateDoc(target.docId)),
        },
        {
          kind: 'submenu',
          id: 'moveToFolder',
          label: pickLocale(locale, {
            en: 'Move to Folder',
            zh: '移动到文件夹',
            ja: 'フォルダに移動',
          }),
          icon: <FolderSimple size={15} weight="duotone" />,
          items: moveItems,
        },
        ...(onShareDoc
          ? [
              {
                kind: 'action' as const,
                id: 'file.share',
                label: pickLocale(locale, {
                  en: 'Share Public Link…',
                  zh: '分享文档链接…',
                  ja: '公開リンクを共有…',
                }),
                icon: <ShareNetwork size={15} weight="duotone" style={{ color: 'var(--accent-color)' }} />,
                onSelect: () => runAndClose(() => onShareDoc(target.docId)),
              },
            ]
          : []),
        {
          kind: 'action',
          id: 'file.exportMd',
          label: pickLocale(locale, {
            en: 'Export as .md',
            zh: '导出为 .md',
            ja: '.md としてエクスポート',
          }),
          icon: <DownloadSimple size={15} weight="regular" />,
          onSelect: () => runAndClose(() => onExportDocMarkdown(target.docId)),
        },
        { kind: 'divider', id: 'div-file-danger' },
        {
          kind: 'action',
          id: 'file.delete',
          label: t('sidebar.delete'),
          icon: <Trash size={15} weight="regular" />,
          danger: true,
          onSelect: () => runAndClose(() => onDeleteDoc(target.docId)),
        },
      ];
    }

    if (target.kind === 'files-batch') {
      const count = target.docIds.length;
      const moveItems: MenuEntry[] = [
        {
          kind: 'action',
          id: 'batch-move-__root__',
          label: pickLocale(locale, {
            en: 'Root (/)',
            zh: '根目录 (/)',
            ja: 'ルート (/)',
          }),
          icon: <FolderSimple size={15} weight="duotone" />,
          onSelect: () =>
            runAndClose(() => {
              if (onMoveDocsToFolder) {
                onMoveDocsToFolder(target.docIds, '');
              } else {
                for (const id of target.docIds) onMoveDocToFolder(id, '');
              }
            }),
        },
        ...normalizedFolders.map((folder) => ({
          kind: 'action' as const,
          id: `batch-move-${folder}`,
          label: folder,
          icon: <FolderSimple size={15} weight="duotone" />,
          onSelect: () =>
            runAndClose(() => {
              if (onMoveDocsToFolder) {
                onMoveDocsToFolder(target.docIds, folder);
              } else {
                for (const id of target.docIds) onMoveDocToFolder(id, folder);
              }
            }),
        })),
      ];

      return [
        {
          kind: 'submenu',
          id: 'moveToFolder',
          label: pickLocale(locale, {
            en: `Move ${count} files to Folder`,
            zh: `移动 ${count} 个文件到文件夹`,
            ja: `${count} 件をフォルダへ移動`,
          }),
          icon: <FolderSimple size={15} weight="duotone" />,
          items: moveItems,
        },
        { kind: 'divider', id: 'div-batch-1' },
        {
          kind: 'action',
          id: 'batch.delete',
          label: pickLocale(locale, {
            en: `Delete ${count} files`,
            zh: `批量删除 ${count} 个文件`,
            ja: `${count} 件を一括削除`,
          }),
          icon: <Trash size={15} weight="regular" />,
          danger: true,
          onSelect: () =>
            runAndClose(() => {
              if (onDeleteDocs) {
                onDeleteDocs(target.docIds);
              } else {
                for (const id of target.docIds) onDeleteDoc(id);
              }
            }),
        },
        ...(onClearSelection
          ? [
              { kind: 'divider', id: 'div-batch-2' } as MenuEntry,
              {
                kind: 'action',
                id: 'batch.clear',
                label: pickLocale(locale, {
                  en: 'Clear Selection',
                  zh: '取消多选',
                  ja: '選択を解除',
                }),
                icon: <Eraser size={15} weight="regular" />,
                onSelect: () => runAndClose(onClearSelection),
              } as MenuEntry,
            ]
          : []),
      ];
    }

    if (target.kind === 'folder') {
      const isDefaultFolder = target.folderName === 'Notes';
      return [
        {
          kind: 'action',
          id: 'folder.newNote',
          label: pickLocale(locale, {
            en: 'New Note in Folder',
            zh: '在此文件夹新建文档',
            ja: 'このフォルダに新規作成',
          }),
          icon: <FilePlus size={15} weight="duotone" />,
          onSelect: () =>
            runAndClose(() => onCreateDocInFolder(target.folderName)),
        },
        ...(onCreateSubfolder
          ? [
              {
                kind: 'action' as const,
                id: 'folder.newSubfolder',
                label: pickLocale(locale, {
                  en: 'New Subfolder',
                  zh: '新建子文件夹',
                  ja: '新規サブフォルダ',
                }),
                icon: <FolderSimplePlus size={15} weight="duotone" />,
                onSelect: () =>
                  runAndClose(() => onCreateSubfolder(target.folderName)),
              },
            ]
          : []),
        {
          kind: 'action',
          id: 'folder.rename',
          label: pickLocale(locale, {
            en: 'Rename Folder',
            zh: '重命名文件夹',
            ja: 'フォルダ名を変更',
          }),
          icon: <PencilSimple size={15} weight="regular" />,
          onSelect: () => runAndClose(() => onRenameFolder(target.folderName)),
        },
        { kind: 'divider', id: 'div-folder-danger' },
        {
          kind: 'action',
          id: 'folder.delete',
          label: pickLocale(locale, {
            en: 'Delete Folder',
            zh: '删除文件夹',
            ja: 'フォルダを削除',
          }),
          hint: isDefaultFolder
            ? pickLocale(locale, { en: 'Default', zh: '默认', ja: '既定' })
            : undefined,
          icon: <Trash size={15} weight="regular" />,
          danger: true,
          disabled: isDefaultFolder,
          onSelect: () => runAndClose(() => onDeleteFolder(target.folderName)),
        },
      ];
    }

    // global target
    return [
      {
        kind: 'action',
        id: 'global.newDoc',
        label: t('menu.newDoc'),
        icon: <FilePlus size={15} weight="duotone" />,
        shortcut: getActionShortcutLabel('file.new'),
        onSelect: () => runAndClose(() => onAction('file.new')),
      },
      {
        kind: 'action',
        id: 'global.formatDoc',
        label: pickLocale(locale, {
          en: 'Format Document',
          zh: '格式化文档',
          ja: 'ドキュメントを整形',
        }),
        icon: <MagicWand size={15} weight="duotone" />,
        shortcut: getActionShortcutLabel('format.document'),
        onSelect: () => runAndClose(() => onAction('format.document')),
      },
      { kind: 'divider', id: 'div-global-1' },
      {
        kind: 'action',
        id: 'global.palette',
        label: t('menu.commandPalette'),
        icon: <Command size={15} weight="regular" />,
        shortcut: getActionShortcutLabel('view.commandPalette'),
        onSelect: () => runAndClose(() => onAction('view.commandPalette')),
      },
      {
        kind: 'action',
        id: 'global.shortcuts',
        label: t('menu.shortcuts'),
        icon: <Keyboard size={15} weight="regular" />,
        onSelect: () => runAndClose(() => onAction('view.shortcuts')),
      },
      {
        kind: 'action',
        id: 'global.history',
        label: t('history.versionHistory'),
        icon: <ClockCounterClockwise size={15} weight="regular" />,
        onSelect: () => runAndClose(onOpenHistory),
      },
    ];
  }, [
    menu,
    locale,
    t,
    sourceMode,
    presentationMode,
    livePptOpen,
    focusMode,
    typewriterMode,
    normalizedFolders,
    runAndClose,
    onAction,
    onAddNote,
    onAddUnknown,
    onClipboardAction,
    onCreateDocInFolder,
    onRenameDoc,
    onDuplicateDoc,
    onDeleteDoc,
    onDeleteDocs,
    onMoveDocToFolder,
    onMoveDocsToFolder,
    onClearSelection,
    onExportDocMarkdown,
    onShareDoc,
    onCreateSubfolder,
    onRenameFolder,
    onDeleteFolder,
    onOpenHistory,
    onSetOrderedListStart,
  ]);

  if (typeof document === 'undefined') return null;

  const renderEntry = (entry: MenuEntry, isInsideSubmenu: boolean) => {
    if (entry.kind === 'divider') {
      return (
        <div
          key={entry.id}
          role="separator"
          className="my-1 mx-1.5 h-px"
          style={{ backgroundColor: 'var(--subtle-border-color)' }}
        />
      );
    }

    if (entry.kind === 'submenu') {
      const isOpen = activeSubmenu?.id === entry.id;
      const isGlidingActive = isOpen || (!isInsideSubmenu && hoveredMainId === entry.id);
      return (
        <button
          key={entry.id}
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={isOpen}
          onMouseEnter={(e) => {
            if (!isInsideSubmenu) setHoveredMainId(entry.id);
            openSubmenu(entry, e.currentTarget);
          }}
          onMouseLeave={scheduleCloseSubmenu}
          onClick={(e) => {
            e.stopPropagation();
            openSubmenu(entry, e.currentTarget);
          }}
          className="relative w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-[6px] text-[12.5px] leading-[1.35] text-left transition-colors cursor-pointer select-none"
          style={{
            backgroundColor: 'transparent',
            color: isOpen ? 'var(--heading-color)' : 'var(--text-color)',
          }}
        >
          {isGlidingActive ? (
            <motion.span
              layoutId={isInsideSubmenu ? 'ctx-sub-hover-pill' : 'ctx-hover-pill'}
              transition={SPRING_SNAPPY}
              aria-hidden="true"
              className="absolute inset-0 rounded-[6px] pointer-events-none"
              style={{ backgroundColor: 'var(--active-item-bg)' }}
            />
          ) : null}
          <span className="relative z-10 flex items-center gap-2 min-w-0">
            <span
              className="shrink-0 flex items-center justify-center w-4 h-4"
              style={{
                color: isOpen ? 'var(--accent-color)' : 'var(--muted-text-color)',
              }}
            >
              {entry.icon}
            </span>
            <span className="truncate font-normal">{entry.label}</span>
          </span>
          <CaretRight
            size={12}
            weight="bold"
            className="relative z-10 shrink-0 opacity-65"
            style={{ color: isOpen ? 'var(--accent-color)' : 'var(--muted-text-color)' }}
          />
        </button>
      );
    }

    const isHighlight = entry.emphasis === 'highlight' && !entry.disabled;
    const isAccent = entry.emphasis === 'accent' && !entry.disabled;
    const isHovered =
      !entry.disabled &&
      (isInsideSubmenu ? hoveredSubId === entry.id : hoveredMainId === entry.id);

    return (
      <button
        key={entry.id}
        type="button"
        role="menuitem"
        disabled={entry.disabled}
        onMouseEnter={() => {
          if (!entry.disabled) {
            if (isInsideSubmenu) setHoveredSubId(entry.id);
            else setHoveredMainId(entry.id);
          }
          if (!isInsideSubmenu) {
            scheduleCloseSubmenu();
          }
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (entry.disabled) return;
          entry.onSelect();
        }}
        className={`relative w-full flex items-center justify-between gap-4 px-2.5 py-1.5 rounded-[6px] text-[12.5px] leading-[1.35] text-left transition-colors select-none ${
          entry.disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
        }`}
        style={{
          color: entry.danger
            ? 'var(--callout-caution-border, #cf222e)'
            : isAccent
              ? 'var(--accent-color)'
              : 'var(--text-color)',
          backgroundColor: isHighlight
            ? 'color-mix(in srgb, var(--highlight-bg) 42%, transparent)'
            : isAccent
              ? 'color-mix(in srgb, var(--active-item-bg) 70%, transparent)'
              : undefined,
          fontWeight: isHighlight || isAccent ? 550 : 400,
        }}
      >
        {isHovered ? (
          <motion.span
            layoutId={isInsideSubmenu ? 'ctx-sub-hover-pill' : 'ctx-hover-pill'}
            transition={SPRING_SNAPPY}
            aria-hidden="true"
            className="absolute inset-0 rounded-[6px] pointer-events-none"
            style={{
              backgroundColor: entry.danger
                ? 'var(--callout-caution-bg, rgba(207,34,46,0.1))'
                : 'var(--active-item-bg)',
            }}
          />
        ) : null}
        <span className="relative z-10 flex items-center gap-2 min-w-0">
          <span
            className="shrink-0 flex items-center justify-center w-4 h-4"
            style={{
              color: entry.danger
                ? 'var(--callout-caution-border, #cf222e)'
                : isHighlight
                  ? 'var(--callout-warning-border, #b45309)'
                  : isAccent || entry.checked
                    ? 'var(--accent-color)'
                    : 'var(--muted-text-color)',
            }}
          >
            {entry.icon}
          </span>
          <span className="truncate">{entry.label}</span>
        </span>

        <span className="relative z-10 flex items-center gap-1.5 shrink-0 ml-auto">
          {entry.hint ? (
            <span
              className="text-[10.5px] px-1.5 py-0.2 rounded"
              style={{
                color: 'var(--muted-text-color)',
                backgroundColor: 'var(--hover-bg)',
              }}
            >
              {entry.hint}
            </span>
          ) : null}
          {entry.shortcut ? (
            <span
              className="text-[11px] tracking-tight opacity-75"
              style={{
                fontFamily: 'var(--font-mono)',
                color: 'var(--muted-text-color)',
              }}
            >
              {entry.shortcut}
            </span>
          ) : null}
          {entry.checked ? (
            <Check
              size={13}
              weight="bold"
              style={{ color: 'var(--accent-color)' }}
            />
          ) : null}
        </span>
      </button>
    );
  };

  const contextHeader = (() => {
    if (!menu) return null;
    const { target } = menu;
    if (target.kind === 'file') {
      return (
        <div
          className="flex items-center gap-1.5 px-2.5 pt-1 pb-1.5 mb-1 border-b text-[11px]"
          style={{
            borderColor: 'var(--subtle-border-color)',
            color: 'var(--muted-text-color)',
          }}
        >
          <FileText
            size={13}
            weight="duotone"
            className="shrink-0"
            style={{ color: 'var(--accent-color)' }}
          />
          <span
            className="truncate font-medium"
            style={{ color: 'var(--heading-color)' }}
            title={target.docTitle}
          >
            {target.docTitle}
          </span>
        </div>
      );
    }
    if (target.kind === 'files-batch') {
      return (
        <div
          className="flex items-center gap-1.5 px-2.5 pt-1 pb-1.5 mb-1 border-b text-[11px]"
          style={{
            borderColor: 'var(--subtle-border-color)',
            color: 'var(--muted-text-color)',
          }}
        >
          <FileText
            size={13}
            weight="duotone"
            className="shrink-0"
            style={{ color: 'var(--accent-color)' }}
          />
          <span
            className="truncate font-semibold"
            style={{ color: 'var(--heading-color)' }}
          >
            {pickLocale(locale, {
              en: `${target.docIds.length} files selected`,
              zh: `已选中 ${target.docIds.length} 个文件`,
              ja: `${target.docIds.length} 件選択中`,
            })}
          </span>
        </div>
      );
    }
    if (target.kind === 'folder') {
      return (
        <div
          className="flex items-center gap-1.5 px-2.5 pt-1 pb-1.5 mb-1 border-b text-[11px]"
          style={{
            borderColor: 'var(--subtle-border-color)',
            color: 'var(--muted-text-color)',
          }}
        >
          <FolderOpen
            size={13}
            weight="duotone"
            className="shrink-0"
            style={{ color: 'var(--accent-color)' }}
          />
          <span
            className="truncate font-semibold uppercase tracking-wider"
            style={{ color: 'var(--heading-color)' }}
            title={target.folderName}
          >
            {target.folderName}
          </span>
        </div>
      );
    }
    return null;
  })();

  const panelBaseStyle: React.CSSProperties = {
    backgroundColor: 'color-mix(in srgb, var(--panel-bg-color) 94%, transparent)',
    backdropFilter: 'blur(16px) saturate(160%)',
    WebkitBackdropFilter: 'blur(16px) saturate(160%)',
    borderColor: 'var(--border-color)',
    color: 'var(--text-color)',
    boxShadow: 'var(--shadow-lg)',
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", "Inter", sans-serif',
  };

  return createPortal(
    <>
      <AnimatePresence>
        {menu ? (
          <motion.div
            key={`ctx-main-${menu.x}-${menu.y}-${menu.target.kind}`}
            ref={menuRef}
            role="menu"
            aria-label="Context menu"
            initial={{ opacity: 0, scale: 0.94, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_POPOVER }}
            exit={{ opacity: 0, scale: 0.96, y: -2, transition: EXIT_FAST }}
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            className="fixed z-[140] min-w-[232px] max-w-[300px] p-1.5 rounded-[12px] border select-none"
            style={{
              ...panelBaseStyle,
              transformOrigin: 'top left',
              left: `${position.x}px`,
              top: `${position.y}px`,
              maxHeight: `calc(100vh - ${VIEWPORT_PADDING * 2}px)`,
              overflowY: 'auto',
            }}
          >
            {contextHeader}
            <div
              className="space-y-0.5"
              onMouseLeave={() => {
                if (!activeSubmenu) setHoveredMainId(null);
              }}
            >
              {entries.map((entry) => renderEntry(entry, false))}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {menu && activeSubmenu ? (
          <motion.div
            key={`ctx-sub-${activeSubmenu.id}`}
            ref={subMenuRef}
            role="menu"
            aria-label="Submenu"
            initial={{ opacity: 0, scale: 0.95, x: -5 }}
            animate={{ opacity: 1, scale: 1, x: 0, transition: SPRING_POPOVER }}
            exit={{ opacity: 0, scale: 0.96, x: -3, transition: EXIT_FAST }}
            onMouseEnter={clearSubmenuTimer}
            onMouseLeave={() => {
              setHoveredSubId(null);
              scheduleCloseSubmenu();
            }}
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            className="fixed z-[145] min-w-[208px] max-w-[270px] p-1.5 rounded-[12px] border select-none"
            style={{
              ...panelBaseStyle,
              transformOrigin: 'top left',
              left: `${subPosition.x}px`,
              top: `${subPosition.y}px`,
              maxHeight: `calc(100vh - ${VIEWPORT_PADDING * 2}px)`,
              overflowY: 'auto',
            }}
          >
            <div className="space-y-0.5">
              {activeSubmenu.items.map((item) => renderEntry(item, true))}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>,
    document.body
  );
};
