import React, { useEffect, useRef, useState } from 'react';
import {
  CircleNotch,
  ClockCounterClockwise,
  CloudCheck,
  CloudSlash,
  Code,
  Command,
  DotsThree,
  DownloadSimple,
  Eye,
  FilePlus,
  FloppyDisk,
  GearSix,
  GlobeHemisphereWest,
  MagicWand,
  Minus,
  Palette,
  Plus,
  Presentation,
  Question,
  ShareNetwork,
  ShieldCheck,
  SidebarSimple,
  Sparkle,
  SplitHorizontal,
  UploadSimple,
  UserCircle,
  UsersThree,
  X,
} from '@phosphor-icons/react';
import type { CloudSyncStatus } from '../store/cloudSync';
import type { AuthUser } from '../store/authApi';
import { LOCALE_OPTIONS, useI18n, type Locale } from '../i18n';
import { getActionShortcutLabel, isMacPlatform } from '../editor/keymaps';
import type {
  EditorActionId,
  EditorSettings,
  MarkdownDocument,
  TyporaTheme,
} from '../types';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui';
import { InspirationalQuote } from './InspirationalQuote';

export interface MenuBarProps {
  activeDoc: MarkdownDocument | null;
  settings: EditorSettings;
  isDirty: boolean;
  lastSavedAt: number | null;
  onAction: (action: EditorActionId) => void;
  onRenameDoc: (id: string, newTitle: string) => void;
  onSetTheme: (theme: TyporaTheme) => void;
  onOpenCommandPalette: () => void;
  onOpenShortcuts: () => void;
  syncStatus?: CloudSyncStatus;
  onOpenHistory?: () => void;
  currentUser?: AuthUser | null;
  onOpenAccount?: () => void;
  onOpenPreferences?: (tab?: 'typography' | 'fonts') => void;
  onChangeFontSize?: (fontSize: number) => void;
  presentationMode?: boolean;
  livePptOpen?: boolean;
  onSelectViewMode?: (mode: 'preview' | 'source' | 'ppt') => void;
  onShareDoc?: () => void;
}

interface MenuItemDef {
  type: 'item';
  label: string;
  action?: EditorActionId;
  theme?: TyporaTheme;
  shortcut?: string;
  checked?: boolean;
  swatch?: string;
}

interface MenuSeparatorDef {
  type: 'separator';
}

type MenuEntry = MenuItemDef | MenuSeparatorDef;

type MenuGroupKey = 'file' | 'edit' | 'paragraph' | 'format' | 'view' | 'themes';

type OpenMenuKey =
  | MenuGroupKey
  | 'quick-theme'
  | 'quick-lang'
  | 'quick-account'
  | null;

const THEME_META: Array<{ id: TyporaTheme; label: string; swatch: string; desc: string }> = [
  { id: 'github', label: 'GitHub', swatch: '#ffffff', desc: 'Crisp classic light' },
  { id: 'gemini', label: 'Gemini', swatch: '#d3e3fd', desc: 'Google Gemini clean card' },
  { id: 'chatgpt', label: 'ChatGPT', swatch: '#ececec', desc: 'OpenAI ChatGPT editorial' },
  { id: 'newsprint', label: 'Newsprint', swatch: '#f3f2ee', desc: 'Warm serif paper' },
  { id: 'night', label: 'Night', swatch: '#363b40', desc: 'Iconic dark mode' },
  { id: 'vue', label: 'Vue', swatch: '#42b983', desc: 'Clean emerald accent' },
  { id: 'gothic', label: 'Gothic', swatch: '#fcfcfc', desc: 'Minimalist sans' },
];

export const MenuBar: React.FC<MenuBarProps> = ({
  activeDoc,
  settings,
  isDirty,
  lastSavedAt,
  onAction,
  onRenameDoc,
  onSetTheme,
  onOpenCommandPalette,
  onOpenShortcuts,
  syncStatus,
  onOpenHistory,
  currentUser,
  onOpenAccount,
  onOpenPreferences,
  onChangeFontSize,
  presentationMode = false,
  livePptOpen = false,
  onSelectViewMode,
  onShareDoc,
}) => {
  const { locale, setLocale, t } = useI18n();
  const pick = (zh: string, en: string, ja: string) =>
    locale === 'zh-CN' ? zh : locale === 'ja' ? ja : en;
  const prefShortcut = isMacPlatform() ? '⌘,' : 'Ctrl+,';
  const [openMenu, setOpenMenu] = useState<OpenMenuKey>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const titleInputRef = useRef<HTMLInputElement>(null);
  const itemSelectedRef = useRef(false);

  useEffect(() => {
    if (editingTitle && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [editingTitle]);

  const startTitleRename = () => {
    if (!activeDoc) return;
    setTitleDraft(activeDoc.title);
    setEditingTitle(true);
    setOpenMenu(null);
    setMobileSheetOpen(false);
  };

  const commitTitleRename = () => {
    if (activeDoc && titleDraft.trim() && titleDraft.trim() !== activeDoc.title) {
      onRenameDoc(activeDoc.id, titleDraft.trim());
    }
    setEditingTitle(false);
  };

  const sc = (action: EditorActionId) => getActionShortcutLabel(action);

  const menus: Record<MenuGroupKey, { label: string; items: MenuEntry[] }> = {
    file: {
      label: t('menu.file'),
      items: [
        { type: 'item', label: t('menu.newDoc'), action: 'file.new', shortcut: sc('file.new') },
        { type: 'item', label: t('menu.openFile'), action: 'file.open', shortcut: sc('file.open') },
        { type: 'item', label: t('menu.openFolder'), action: 'file.openFolder' },
        { type: 'separator' },
        { type: 'item', label: t('menu.save'), action: 'file.save', shortcut: sc('file.save') },
        { type: 'separator' },
        { type: 'item', label: t('menu.exportMd'), action: 'file.exportMarkdown' },
        { type: 'item', label: t('menu.exportHtml'), action: 'file.exportHtml' },
        { type: 'separator' },
        { type: 'item', label: t('menu.exportPptx'), action: 'file.exportPptx' },
        { type: 'item', label: t('menu.exportSlidesHtml'), action: 'file.exportSlidesHtml' },
        { type: 'item', label: t('menu.exportSlidesPdf'), action: 'file.exportSlidesPdf' },
        { type: 'separator' },
        { type: 'item', label: t('menu.printPdf'), action: 'file.printPdf', shortcut: sc('file.printPdf') },
      ],
    },
    edit: {
      label: t('menu.edit'),
      items: [
        { type: 'item', label: t('menu.undo'), action: 'edit.undo', shortcut: sc('edit.undo') },
        { type: 'item', label: t('menu.redo'), action: 'edit.redo', shortcut: sc('edit.redo') },
        { type: 'separator' },
        { type: 'item', label: t('menu.find'), action: 'edit.find', shortcut: `C-s / ${sc('edit.find')}` },
        {
          type: 'item',
          label: pick('全局全文搜索', 'Search in Workspace', 'ワークスペース検索'),
          action: 'edit.searchWorkspace',
          shortcut: sc('edit.searchWorkspace'),
        },
        { type: 'item', label: t('menu.replace'), action: 'edit.replace', shortcut: `M-% / ${sc('edit.replace')}` },
        { type: 'separator' },
        { type: 'item', label: t('menu.copyMd'), action: 'edit.copyMarkdown' },
        { type: 'item', label: t('menu.copyHtml'), action: 'edit.copyHtml' },
        { type: 'separator' },
        { type: 'item', label: t('menu.selectAll'), action: 'edit.selectAll', shortcut: sc('edit.selectAll') },
      ],
    },
    paragraph: {
      label: t('menu.paragraph'),
      items: [
        { type: 'item', label: t('menu.heading1'), action: 'block.h1', shortcut: sc('block.h1') },
        { type: 'item', label: t('menu.heading2'), action: 'block.h2', shortcut: sc('block.h2') },
        { type: 'item', label: t('menu.heading3'), action: 'block.h3', shortcut: sc('block.h3') },
        { type: 'item', label: t('menu.heading4'), action: 'block.h4', shortcut: sc('block.h4') },
        { type: 'item', label: t('menu.heading5'), action: 'block.h5', shortcut: sc('block.h5') },
        { type: 'item', label: t('menu.heading6'), action: 'block.h6', shortcut: sc('block.h6') },
        { type: 'item', label: t('menu.paragraphBlock'), action: 'block.paragraph', shortcut: sc('block.paragraph') },
        { type: 'item', label: t('menu.increaseHeading'), action: 'block.headingIncrease', shortcut: sc('block.headingIncrease') },
        { type: 'item', label: t('menu.decreaseHeading'), action: 'block.headingDecrease', shortcut: sc('block.headingDecrease') },
        { type: 'separator' },
        { type: 'item', label: t('menu.insertTable'), action: 'block.table', shortcut: sc('block.table') },
        { type: 'item', label: t('menu.codeFence'), action: 'block.codeFence', shortcut: sc('block.codeFence') },
        { type: 'item', label: t('menu.mathBlock'), action: 'block.mathBlock', shortcut: sc('block.mathBlock') },
        { type: 'item', label: t('menu.mermaidDiagram'), action: 'block.mermaid' },
        { type: 'separator' },
        { type: 'item', label: t('menu.blockquote'), action: 'block.quote', shortcut: sc('block.quote') },
        { type: 'item', label: t('menu.calloutNote'), action: 'block.calloutNote' },
        { type: 'item', label: t('menu.calloutTip'), action: 'block.calloutTip' },
        { type: 'item', label: t('menu.calloutWarning'), action: 'block.calloutWarning' },
        { type: 'separator' },
        { type: 'item', label: t('menu.orderedList'), action: 'block.orderedList', shortcut: sc('block.orderedList') },
        { type: 'item', label: t('menu.bulletList'), action: 'block.bulletList', shortcut: sc('block.bulletList') },
        { type: 'item', label: t('menu.taskList'), action: 'block.taskList', shortcut: sc('block.taskList') },
        { type: 'separator' },
        { type: 'item', label: t('menu.horizontalRule'), action: 'block.horizontalRule' },
        { type: 'item', label: t('menu.toc'), action: 'block.toc' },
        { type: 'item', label: t('menu.footnote'), action: 'block.footnote' },
        { type: 'item', label: t('menu.frontmatter'), action: 'block.frontmatter' },
      ],
    },
    format: {
      label: t('menu.format'),
      items: [
        { type: 'item', label: t('menu.formatDocument'), action: 'format.document', shortcut: sc('format.document') },
        { type: 'item', label: t('menu.formatCjkSpacing'), action: 'format.cjkSpacing' },
        { type: 'separator' },
        { type: 'item', label: t('menu.bold'), action: 'format.bold', shortcut: sc('format.bold') },
        { type: 'item', label: t('menu.italic'), action: 'format.italic', shortcut: sc('format.italic') },
        { type: 'item', label: t('menu.underline'), action: 'format.underline', shortcut: sc('format.underline') },
        { type: 'item', label: t('menu.inlineCode'), action: 'format.code', shortcut: sc('format.code') },
        { type: 'item', label: t('menu.strikethrough'), action: 'format.strike', shortcut: sc('format.strike') },
        { type: 'item', label: t('menu.highlight'), action: 'format.highlight', shortcut: sc('format.highlight') },
        { type: 'item', label: t('menu.subscript'), action: 'format.sub' },
        { type: 'item', label: t('menu.superscript'), action: 'format.sup' },
        { type: 'item', label: t('menu.inlineMath'), action: 'format.inlineMath' },
        { type: 'separator' },
        { type: 'item', label: t('menu.hyperlink'), action: 'format.link', shortcut: sc('format.link') },
        { type: 'item', label: t('menu.image'), action: 'format.image', shortcut: sc('format.image') },
        { type: 'separator' },
        { type: 'item', label: t('menu.clearFormat'), action: 'format.clear', shortcut: sc('format.clear') },
      ],
    },
    view: {
      label: t('menu.view'),
      items: [
        {
          type: 'item',
          label: t('menu.toggleSidebar'),
          action: 'view.toggleSidebar',
          shortcut: sc('view.toggleSidebar'),
          checked: settings.sidebarOpen,
        },
        {
          type: 'item',
          label: t('menu.outline'),
          action: 'view.outline',
          checked: settings.outlineOpen,
        },
        {
          type: 'item',
          label: t('menu.files'),
          action: 'view.files',
          checked: settings.sidebarOpen,
        },
        { type: 'separator' },
        {
          type: 'item',
          label: t('menu.sourceMode'),
          action: 'view.toggleSourceMode',
          shortcut: sc('view.toggleSourceMode'),
          checked: settings.sourceMode && !presentationMode,
        },
        {
          type: 'item',
          label: t('menu.livePptPreview'),
          action: 'view.toggleLivePptSidebar',
          checked: livePptOpen && !presentationMode,
        },
        {
          type: 'item',
          label: t('menu.pptMode'),
          action: 'view.togglePresentationMode',
          shortcut: sc('view.togglePresentationMode'),
          checked: presentationMode,
        },
        {
          type: 'item',
          label: t('menu.focusMode'),
          action: 'view.toggleFocusMode',
          shortcut: sc('view.toggleFocusMode'),
          checked: settings.focusMode,
        },
        {
          type: 'item',
          label: t('menu.typewriterMode'),
          action: 'view.toggleTypewriterMode',
          shortcut: sc('view.toggleTypewriterMode'),
          checked: settings.typewriterMode,
        },
        {
          type: 'item',
          label: t('menu.emacsMode'),
          action: 'view.toggleEmacsMode',
          checked: settings.emacsMode,
        },
        { type: 'separator' },
        {
          type: 'item',
          label: t('menu.commandPalette'),
          action: 'view.commandPalette',
          shortcut: `M-x / ${sc('view.commandPalette')}`,
        },
        {
          type: 'item',
          label: t('menu.shortcuts'),
          action: 'view.shortcuts',
          shortcut: 'C-h b',
        },
        ...(onOpenPreferences
          ? [
              { type: 'separator' as const },
              {
                type: 'item' as const,
                label: pick('偏好设置与字体…', 'Preferences & Fonts…', '環境設定とフォント…'),
                action: 'view.preferences' as EditorActionId,
                shortcut: prefShortcut,
              },
            ]
          : []),
      ],
    },
    themes: {
      label: t('menu.themes'),
      items: THEME_META.map((th) => ({
        type: 'item' as const,
        label: th.label,
        theme: th.id,
        checked: settings.theme === th.id,
        swatch: th.swatch,
      })),
    },
  };

  const handleItemClick = (item: MenuItemDef) => {
    itemSelectedRef.current = true;
    setOpenMenu(null);
    if (item.theme) {
      onSetTheme(item.theme);
      return;
    }
    if (item.action === 'view.commandPalette') {
      onOpenCommandPalette();
      return;
    }
    if (item.action === 'view.shortcuts') {
      onOpenShortcuts();
      return;
    }
    if ((item.action as string) === 'view.preferences') {
      onOpenPreferences?.('typography');
      return;
    }
    if (item.action) {
      onAction(item.action);
    }
  };

  const handleMenuCloseAutoFocus = (event: Event) => {
    if (itemSelectedRef.current) {
      itemSelectedRef.current = false;
      event.preventDefault();
    }
  };

  const menuKeys: MenuGroupKey[] = ['file', 'edit', 'paragraph', 'format', 'view', 'themes'];
  const isNavMenuOpen =
    openMenu !== null &&
    openMenu !== 'quick-theme' &&
    openMenu !== 'quick-lang' &&
    openMenu !== 'quick-account';

  return (
    <>
      {/* =================================================================== */}
      {/* MOBILE HEADER (< 768px): Touch-native 48px bar + Safe Area Top      */}
      {/* =================================================================== */}
      <header
        className="typomark-menubar-mobile md:hidden shrink-0 select-none flex items-center justify-between gap-1.5 px-2 border-b relative z-40"
        style={{
          backgroundColor: 'var(--menu-bg-color)',
          borderColor: 'var(--border-color)',
          color: 'var(--text-color)',
          paddingTop: 'env(safe-area-inset-top, 0px)',
          minHeight: 'calc(48px + env(safe-area-inset-top, 0px))',
        }}
      >
        {/* Left: Sidebar Drawer Toggle */}
        <button
          type="button"
          onClick={() => onAction('view.toggleSidebar')}
          className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0 active:scale-95 transition-transform"
          style={{
            color: settings.sidebarOpen ? 'var(--accent-color)' : 'var(--heading-color)',
            backgroundColor: settings.sidebarOpen ? 'var(--active-item-bg)' : 'transparent',
          }}
          aria-label={t('menu.toggleSidebar')}
        >
          <SidebarSimple className="w-5 h-5" weight={settings.sidebarOpen ? 'duotone' : 'regular'} />
        </button>

        {/* Center: Tappable Document Title (single-tap rename on mobile) */}
        <div className="flex-1 min-w-0 flex items-center justify-center px-1">
          {activeDoc ? (
            editingTitle ? (
              <input
                ref={titleInputRef}
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitleRename}
                onKeyDown={(e) => {
                  if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitTitleRename();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditingTitle(false);
                  }
                }}
                className="w-full max-w-[220px] px-2.5 py-1 text-[16px] rounded-md border outline-none text-center"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--accent-color)',
                  color: 'var(--text-color)',
                }}
                aria-label={pick('重命名当前文档', 'Rename active document', '現在のドキュメント名を変更')}
              />
            ) : (
              <button
                type="button"
                onClick={startTitleRename}
                title={t('mobile.tapToRename')}
                className="max-w-full truncate text-[15px] font-semibold px-2 py-1.5 rounded-lg active:bg-[var(--hover-bg)]"
                style={{ color: 'var(--heading-color)' }}
              >
                {activeDoc.title.replace(/\.md$/i, '')}
              </button>
            )
          ) : null}
        </div>

        {/* Right: Sync/History + Prettier Format + More Bottom Sheet */}
        <div className="flex items-center gap-0.5 shrink-0">
          {syncStatus && onOpenHistory ? (
            <button
              type="button"
              onClick={onOpenHistory}
              className="h-9 px-2 rounded-lg flex items-center gap-1 active:scale-95 transition-transform"
              style={{
                color:
                  syncStatus.state === 'conflict'
                    ? '#d97706'
                    : 'var(--muted-text-color)',
              }}
              aria-label={t('menu.versionHistory')}
            >
              {isDirty || syncStatus.state === 'syncing' ? (
                <CircleNotch className="w-4 h-4 animate-spin" weight="bold" style={{ color: 'var(--accent-color)' }} />
              ) : syncStatus.state === 'offline' || syncStatus.state === 'error' ? (
                <CloudSlash className="w-4 h-4" weight="duotone" />
              ) : (
                <CloudCheck className="w-4 h-4" weight="duotone" style={{ color: 'var(--success-color, #059669)' }} />
              )}
              <ClockCounterClockwise className="w-4 h-4 opacity-75" weight="duotone" />
            </button>
          ) : null}

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onAction('format.document')}
            className="w-9 h-9 rounded-lg flex items-center justify-center active:scale-95 transition-transform"
            style={{ color: 'var(--muted-text-color)' }}
            aria-label={t('menu.formatDocument')}
          >
            <MagicWand className="w-[18px] h-[18px]" weight="duotone" />
          </button>

          <button
            type="button"
            onClick={() => setMobileSheetOpen((v) => !v)}
            className="w-10 h-10 rounded-lg flex items-center justify-center active:scale-95 transition-transform"
            style={{
              color: mobileSheetOpen ? 'var(--accent-color)' : 'var(--heading-color)',
              backgroundColor: mobileSheetOpen ? 'var(--active-item-bg)' : 'transparent',
            }}
            aria-label={t('mobile.more')}
            aria-expanded={mobileSheetOpen}
          >
            <DotsThree className="w-5 h-5" weight="bold" />
          </button>
        </div>
      </header>

      {/* Mobile Bottom Sheet Menu (Vaul Drawer with swipe-to-dismiss) */}
      <Drawer
        open={mobileSheetOpen}
        onOpenChange={setMobileSheetOpen}
        direction="bottom"
      >
        <DrawerContent
          direction="bottom"
          className="md:hidden px-4 pb-[calc(18px+env(safe-area-inset-bottom,0px))]"
        >
          {/* Sheet Header */}
          <div className="flex items-center justify-between pt-1 pb-2.5 shrink-0">
            <DrawerTitle className="text-[14px] font-semibold">
              {t('mobile.actions')}
            </DrawerTitle>
            <DrawerDescription className="sr-only">
              {t('mobile.more')}
            </DrawerDescription>
            <button
              type="button"
              onClick={() => setMobileSheetOpen(false)}
              className="w-8 h-8 rounded-full flex items-center justify-center"
              style={{
                backgroundColor: 'var(--hover-bg)',
                color: 'var(--muted-text-color)',
              }}
              aria-label={pick('关闭', 'Close', '閉じる')}
            >
              <X className="w-4 h-4" weight="bold" />
            </button>
          </div>

          <div className="overflow-y-auto space-y-4 pb-1">
            {/* Quick Actions 3-Column Touch Grid */}
            <div className="grid grid-cols-3 gap-2">
              {[
                {
                  label: t('menu.newDoc'),
                  icon: <FilePlus className="w-4 h-4" weight="duotone" />,
                  onClick: () => onAction('file.new'),
                },
                {
                  label: t('menu.save'),
                  icon: <FloppyDisk className="w-4 h-4" weight="duotone" />,
                  onClick: () => onAction('file.save'),
                },
                {
                  label: t('menu.exportHtml'),
                  icon: <DownloadSimple className="w-4 h-4" weight="duotone" />,
                  onClick: () => onAction('file.exportHtml'),
                },
                {
                  label: t('menu.formatDocument'),
                  icon: <MagicWand className="w-4 h-4" weight="duotone" />,
                  onClick: () => onAction('format.document'),
                },
                {
                  label: t('menu.formatCjkSpacing'),
                  icon: <Sparkle className="w-4 h-4" weight="duotone" />,
                  onClick: () => onAction('format.cjkSpacing'),
                },
                {
                  label: settings.sourceMode
                    ? t('status.livePreview')
                    : t('status.sourceMode'),
                  icon: <Code className="w-4 h-4" weight="regular" />,
                  active: settings.sourceMode && !presentationMode,
                  onClick: () => onAction('view.toggleSourceMode'),
                },
                {
                  label: t('menu.livePptPreview'),
                  icon: <SplitHorizontal className="w-4 h-4" weight="duotone" />,
                  active: livePptOpen && !presentationMode,
                  onClick: () => onAction('view.toggleLivePptSidebar'),
                },
                {
                  label: t('menu.pptMode'),
                  icon: <Presentation className="w-4 h-4" weight="duotone" />,
                  active: presentationMode,
                  onClick: () => onAction('view.togglePresentationMode'),
                },
                ...(onShareDoc && activeDoc
                  ? [
                      {
                        label: pick('分享公开链接', 'Share Public Link', '公開リンクを共有'),
                        icon: <ShareNetwork className="w-4 h-4" weight="duotone" />,
                        onClick: () => onShareDoc(),
                      },
                    ]
                  : []),
                {
                  label: t('menu.focusMode'),
                  icon: <Eye className="w-4 h-4" weight="duotone" />,
                  active: settings.focusMode,
                  onClick: () => onAction('view.toggleFocusMode'),
                },
                {
                  label: t('menu.commandPalette'),
                  icon: <Command className="w-4 h-4" weight="regular" />,
                  onClick: () => onOpenCommandPalette(),
                },
                {
                  label: t('menu.openFile'),
                  icon: <UploadSimple className="w-4 h-4" weight="duotone" />,
                  onClick: () => onAction('file.open'),
                },
                ...(onOpenPreferences
                  ? [
                      {
                        label:
                          locale === 'zh-CN'
                            ? '字体与排版'
                            : locale === 'ja'
                              ? 'フォント設定'
                              : 'Preferences',
                        icon: <GearSix className="w-4 h-4" weight="duotone" />,
                        onClick: () => onOpenPreferences('fonts'),
                      },
                    ]
                  : []),
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    item.onClick();
                  }}
                  className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl border text-[12px] font-medium active:scale-[0.97] transition-transform"
                  style={{
                    backgroundColor: item.active
                      ? 'var(--active-item-bg)'
                      : 'var(--side-bar-bg-color)',
                    borderColor: item.active
                      ? 'var(--accent-color)'
                      : 'var(--subtle-border-color)',
                    color: item.active ? 'var(--accent-color)' : 'var(--text-color)',
                  }}
                >
                  {item.icon}
                  <span className="truncate max-w-full">{item.label}</span>
                </button>
              ))}
            </div>

            {/* Font Size Stepper */}
            {onChangeFontSize ? (
              <div
                className="flex items-center justify-between px-3.5 py-2.5 rounded-xl border"
                style={{
                  backgroundColor: 'var(--side-bar-bg-color)',
                  borderColor: 'var(--subtle-border-color)',
                }}
              >
                <span className="text-[13px] font-medium" style={{ color: 'var(--heading-color)' }}>
                  {t('mobile.fontSize')}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onChangeFontSize(Math.max(13, settings.fontSize - 1))}
                    className="w-9 h-8 rounded-lg border flex items-center justify-center active:scale-95"
                    style={{
                      backgroundColor: 'var(--bg-color)',
                      borderColor: 'var(--border-color)',
                    }}
                    aria-label={pick('减小字号', 'Decrease font size', '文字サイズを小さくする')}
                  >
                    <Minus className="w-4 h-4" weight="bold" />
                  </button>
                  <span className="w-11 text-center text-[13px] font-mono font-semibold">
                    {settings.fontSize}px
                  </span>
                  <button
                    type="button"
                    onClick={() => onChangeFontSize(Math.min(22, settings.fontSize + 1))}
                    className="w-9 h-8 rounded-lg border flex items-center justify-center active:scale-95"
                    style={{
                      backgroundColor: 'var(--bg-color)',
                      borderColor: 'var(--border-color)',
                    }}
                    aria-label={pick('增大字号', 'Increase font size', '文字サイズを大きくする')}
                  >
                    <Plus className="w-4 h-4" weight="bold" />
                  </button>
                </div>
              </div>
            ) : null}

            {/* Themes Selector */}
            <div className="space-y-2">
              <div
                className="text-[11.5px] font-semibold uppercase tracking-wider px-0.5"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {t('menu.themes')}
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {THEME_META.map((th) => {
                  const active = settings.theme === th.id;
                  return (
                    <button
                      key={th.id}
                      type="button"
                      onClick={() => onSetTheme(th.id)}
                      className="flex flex-col items-center gap-1.5 py-2 px-1 rounded-xl border text-[11px] font-medium active:scale-95"
                      style={{
                        backgroundColor: active
                          ? 'var(--active-item-bg)'
                          : 'var(--side-bar-bg-color)',
                        borderColor: active
                          ? 'var(--accent-color)'
                          : 'var(--subtle-border-color)',
                        color: active ? 'var(--accent-color)' : 'var(--text-color)',
                      }}
                    >
                      <span
                        className="w-5 h-5 rounded-full border"
                        style={{
                          backgroundColor: th.swatch,
                          borderColor: 'var(--border-color)',
                        }}
                      />
                      <span className="truncate max-w-full">{th.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Language Selector */}
            <div className="space-y-2">
              <div
                className="text-[11.5px] font-semibold uppercase tracking-wider px-0.5"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {t('menu.language')}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {LOCALE_OPTIONS.map((opt) => {
                  const active = locale === opt.code;
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      onClick={() => setLocale(opt.code)}
                      className="py-2 px-2 rounded-xl border text-[12.5px] font-medium active:scale-95"
                      style={{
                        backgroundColor: active
                          ? 'var(--active-item-bg)'
                          : 'var(--side-bar-bg-color)',
                        borderColor: active
                          ? 'var(--accent-color)'
                          : 'var(--subtle-border-color)',
                        color: active ? 'var(--accent-color)' : 'var(--text-color)',
                      }}
                    >
                      {opt.nativeLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* User Account / Admin Management Card */}
            {currentUser && onOpenAccount ? (
              <button
                type="button"
                onClick={() => {
                  setMobileSheetOpen(false);
                  onOpenAccount();
                }}
                className="w-full flex items-center justify-between px-3.5 py-3 rounded-xl border active:scale-[0.99]"
                style={{
                  backgroundColor: 'var(--side-bar-bg-color)',
                  borderColor: 'var(--subtle-border-color)',
                }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[13px] font-bold shrink-0"
                    style={{
                      backgroundColor: 'var(--accent-color)',
                      color: 'var(--accent-fg, #ffffff)',
                    }}
                  >
                    {(currentUser.displayName || currentUser.username)
                      .slice(0, 1)
                      .toUpperCase()}
                  </span>
                  <div className="text-left min-w-0">
                    <div
                      className="text-[13.5px] font-semibold truncate"
                      style={{ color: 'var(--heading-color)' }}
                    >
                      {currentUser.displayName || currentUser.username}
                    </div>
                    <div
                      className="text-[11.5px] truncate"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      @{currentUser.username} ·{' '}
                      {currentUser.role === 'admin'
                        ? t('auth.roleAdmin')
                        : t('auth.roleUser')}
                    </div>
                  </div>
                </div>
                {currentUser.role === 'admin' ? (
                  <ShieldCheck className="w-4 h-4 shrink-0" weight="duotone" style={{ color: 'var(--accent-color)' }} />
                ) : null}
              </button>
            ) : null}
          </div>
        </DrawerContent>
      </Drawer>

      {/* =================================================================== */}
      {/* DESKTOP HEADER (>= 768px): Authentic Minimal Typora Menu Bar        */}
      {/* =================================================================== */}
      <header
        className="typomark-menubar hidden md:flex h-[38px] shrink-0 select-none items-center justify-between gap-2 px-3 text-[12.5px] border-b relative z-40"
        style={{
          backgroundColor: 'var(--menu-bg-color)',
          borderColor: 'var(--border-color)',
          color: 'var(--text-color)',
        }}
      >
        {/* Left: Brand mark + Classic Typora Top Menus */}
        <div className="flex items-center gap-0.5 shrink-0">
          <div
            className="flex items-center gap-1.5 pr-2 mr-1 border-r"
            style={{ borderColor: 'var(--subtle-border-color)' }}
            title={pick(
              'OhMyMarkdown — 沉浸式在线 Markdown 工作室',
              'OhMyMarkdown — Seamless Markdown Studio',
              'OhMyMarkdown — シームレスな Markdown スタジオ'
            )}
          >
            <Sparkle className="w-3.5 h-3.5 shrink-0" weight="duotone" style={{ color: 'var(--accent-color)' }} />
            <span
              className="font-semibold tracking-tight text-[12px] hidden lg:inline"
              style={{ color: 'var(--heading-color)' }}
            >
              OhMyMarkdown
            </span>
          </div>

          <nav
            className="flex items-center gap-0.5"
            aria-label={pick('主菜单', 'Main menu', 'メインメニュー')}
          >
            {menuKeys.map((key) => {
              const group = menus[key];
              const isOpen = openMenu === key;
              return (
                <DropdownMenu
                  key={key}
                  modal={false}
                  open={isOpen}
                  onOpenChange={(nextOpen) => {
                    setOpenMenu(nextOpen ? key : openMenu === key ? null : openMenu);
                  }}
                >
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      onPointerEnter={() => {
                        if (isNavMenuOpen && openMenu !== key) {
                          setOpenMenu(key);
                        }
                      }}
                      className="px-2 py-1 rounded text-[12.5px] leading-none transition-colors cursor-pointer hover:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-color)]/45"
                      style={{
                        backgroundColor: isOpen ? 'var(--active-item-bg)' : undefined,
                        color: isOpen ? 'var(--accent-color)' : 'var(--text-color)',
                      }}
                    >
                      {group.label}
                    </button>
                  </DropdownMenuTrigger>

                  <DropdownMenuContent
                    align="start"
                    sideOffset={4}
                    className="min-w-[232px]"
                    onCloseAutoFocus={handleMenuCloseAutoFocus}
                  >
                    {key === 'themes' ? (
                      <DropdownMenuRadioGroup
                        value={settings.theme}
                        onValueChange={(val) => {
                          itemSelectedRef.current = true;
                          onSetTheme(val as TyporaTheme);
                          setOpenMenu(null);
                        }}
                      >
                        {THEME_META.map((th) => (
                          <DropdownMenuRadioItem key={th.id} value={th.id}>
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full border shrink-0"
                                style={{
                                  backgroundColor: th.swatch,
                                  borderColor: 'var(--border-color)',
                                }}
                              />
                              <span className="truncate">{th.label}</span>
                            </span>
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    ) : (
                      group.items.map((entry, idx) => {
                        if (entry.type === 'separator') {
                          return <DropdownMenuSeparator key={`sep-${idx}`} />;
                        }
                        if (entry.checked !== undefined) {
                          return (
                            <DropdownMenuCheckboxItem
                              key={`${entry.label}-${idx}`}
                              checked={entry.checked}
                              onSelect={() => handleItemClick(entry)}
                            >
                              <span className="truncate">{entry.label}</span>
                              {entry.shortcut ? (
                                <DropdownMenuShortcut>{entry.shortcut}</DropdownMenuShortcut>
                              ) : null}
                            </DropdownMenuCheckboxItem>
                          );
                        }
                        return (
                          <DropdownMenuItem
                            key={`${entry.label}-${idx}`}
                            inset={key === 'view'}
                            onSelect={() => handleItemClick(entry)}
                          >
                            <span className="truncate">{entry.label}</span>
                            {entry.shortcut ? (
                              <DropdownMenuShortcut>{entry.shortcut}</DropdownMenuShortcut>
                            ) : null}
                          </DropdownMenuItem>
                        );
                      })
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              );
            })}
          </nav>
        </div>

        {/* Center-Left & Center: Top Blank Area Inspirational Quote + Quiet Document Title */}
        <div className="flex-1 min-w-0 flex items-center justify-between gap-2 px-1">
          {!settings.focusMode ? (
            <div
              className="flex-1 min-w-0 flex items-center pl-2.5 ml-1 border-l"
              style={{ borderColor: 'var(--subtle-border-color)' }}
            >
              <InspirationalQuote />
            </div>
          ) : (
            <div className="flex-1" />
          )}

          {activeDoc ? (
            editingTitle ? (
              <input
                ref={titleInputRef}
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitleRename}
                onKeyDown={(e) => {
                  if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitTitleRename();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditingTitle(false);
                  }
                }}
                className="px-2 py-0.5 text-[12.5px] rounded border outline-none w-48 text-center shrink-0"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--accent-color)',
                  color: 'var(--text-color)',
                }}
                aria-label={pick('重命名当前文档', 'Rename active document', '現在のドキュメント名を変更')}
              />
            ) : (
              <button
                type="button"
                onDoubleClick={startTitleRename}
                title={
                  lastSavedAt
                    ? `${activeDoc.title} · ${new Date(lastSavedAt).toLocaleTimeString()}`
                    : activeDoc.title
                }
                className="hidden xl:inline-block truncate max-w-[190px] text-[12px] font-medium px-2 py-0.5 rounded-md hover:bg-[var(--hover-bg)] transition-colors cursor-text shrink-0 opacity-80 hover:opacity-100"
                style={{ color: 'var(--heading-color)' }}
              >
                {activeDoc.title.replace(/\.md$/i, '')}
              </button>
            )
          ) : null}
        </div>

        {/* Right: Unified Sync+History Pill + Compact Toolbar + Account */}
        <div className="flex items-center gap-1 shrink-0">
          {/* Quick Action Icon Buttons */}
          <div className="flex items-center gap-0.5">
            {/* Unified Cloud OSS Sync Status Pill & Version History */}
            {syncStatus && onOpenHistory ? (
              <button
                type="button"
                onClick={onOpenHistory}
                title={
                  isDirty || syncStatus.state === 'syncing'
                    ? t('status.syncing')
                    : syncStatus.state === 'conflict'
                      ? t('status.conflict')
                      : syncStatus.state === 'offline'
                        ? t('status.offline')
                        : `${t('status.ossSynced')} — ${t('menu.versionHistory')}`
                }
                className="px-2 py-1 mr-0.5 rounded-full text-[11px] flex items-center gap-1.5 transition-colors cursor-pointer hover:bg-[var(--hover-bg)] border"
                style={{
                  borderColor:
                    syncStatus.state === 'conflict'
                      ? '#f59e0b'
                      : 'var(--subtle-border-color)',
                  color:
                    syncStatus.state === 'conflict'
                      ? '#d97706'
                      : 'var(--muted-text-color)',
                }}
              >
                {isDirty || syncStatus.state === 'syncing' ? (
                  <CircleNotch className="w-3 h-3 animate-spin" weight="bold" style={{ color: 'var(--accent-color)' }} />
                ) : syncStatus.state === 'offline' || syncStatus.state === 'error' ? (
                  <CloudSlash className="w-3 h-3" weight="duotone" />
                ) : (
                  <CloudCheck className="w-3 h-3" weight="duotone" style={{ color: 'var(--success-color, #059669)' }} />
                )}
                <span className="hidden xl:inline font-medium">
                  {isDirty || syncStatus.state === 'syncing'
                    ? t('status.syncing')
                    : syncStatus.state === 'conflict'
                      ? t('status.conflict')
                      : syncStatus.state === 'offline'
                        ? t('status.offline')
                        : syncStatus.storageBackend === 'oss'
                          ? t('status.ossSynced')
                          : t('status.synced')}
                </span>
                {syncStatus.onlinePeers > 1 ? (
                  <span
                    className="inline-flex items-center gap-0.5 text-[10px] opacity-80"
                    title={pick(
                      `已同步 ${syncStatus.onlinePeers} 个在线标签页/设备`,
                      `${syncStatus.onlinePeers} active tabs/devices synced`,
                      `${syncStatus.onlinePeers} 台のタブ・デバイスと同期中`
                    )}
                  >
                    <UsersThree className="w-2.5 h-2.5" weight="duotone" />
                    {syncStatus.onlinePeers}
                  </span>
                ) : null}
                <ClockCounterClockwise className="w-3 h-3 opacity-70" weight="duotone" />
              </button>
            ) : null}

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onAction('format.document')}
              title={`${t('menu.formatDocument')} (${sc('format.document')})`}
              className="p-1.5 rounded transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
              style={{ color: 'var(--muted-text-color)' }}
              aria-label={t('menu.formatDocument')}
            >
              <MagicWand className="w-3.5 h-3.5" weight="duotone" />
            </button>

            {/* 3-Mode View Switcher Pill: Markdown Preview | Source Code | PPT Presentation */}
            <div
              role="group"
              aria-label={pick('视图模式', 'View Mode', '表示モード')}
              className="inline-flex items-center p-0.5 rounded-md border"
              style={{
                backgroundColor: 'var(--side-bar-bg-color)',
                borderColor: 'var(--subtle-border-color)',
              }}
            >
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  onSelectViewMode
                    ? onSelectViewMode('preview')
                    : settings.sourceMode && onAction('view.toggleSourceMode')
                }
                title={pick('Markdown 预览', 'Live Preview', 'プレビュー')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor:
                    !presentationMode && !settings.sourceMode
                      ? 'var(--bg-color)'
                      : 'transparent',
                  color:
                    !presentationMode && !settings.sourceMode
                      ? 'var(--heading-color)'
                      : 'var(--muted-text-color)',
                  boxShadow:
                    !presentationMode && !settings.sourceMode
                      ? '0 1px 2px rgba(0,0,0,0.06)'
                      : undefined,
                }}
              >
                <Eye className="w-3 h-3" weight="duotone" />
                <span className="hidden lg:inline">{pick('预览', 'Preview', 'プレビュー')}</span>
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  onSelectViewMode
                    ? onSelectViewMode('source')
                    : onAction('view.toggleSourceMode')
                }
                title={`${t('menu.sourceMode')} (${sc('view.toggleSourceMode')})`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor:
                    !presentationMode && settings.sourceMode
                      ? 'var(--bg-color)'
                      : 'transparent',
                  color:
                    !presentationMode && settings.sourceMode
                      ? 'var(--accent-color)'
                      : 'var(--muted-text-color)',
                  boxShadow:
                    !presentationMode && settings.sourceMode
                      ? '0 1px 2px rgba(0,0,0,0.06)'
                      : undefined,
                }}
              >
                <Code className="w-3 h-3" weight="regular" />
                <span className="hidden lg:inline">{pick('源码', 'Source', 'ソース')}</span>
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onAction('view.toggleLivePptSidebar')}
                title={t('menu.livePptPreview')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor:
                    !presentationMode && livePptOpen ? 'var(--bg-color)' : 'transparent',
                  color:
                    !presentationMode && livePptOpen
                      ? 'var(--accent-color)'
                      : 'var(--muted-text-color)',
                  boxShadow:
                    !presentationMode && livePptOpen
                      ? '0 1px 2px rgba(0,0,0,0.06)'
                      : undefined,
                }}
              >
                <SplitHorizontal className="w-3 h-3" weight="duotone" />
                <span className="hidden xl:inline">{pick('分屏 PPT', 'Split PPT', '分割 PPT')}</span>
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  onSelectViewMode
                    ? onSelectViewMode('ppt')
                    : onAction('view.togglePresentationMode')
                }
                title={`${t('menu.pptMode')} (${sc('view.togglePresentationMode')})`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor: presentationMode ? 'var(--bg-color)' : 'transparent',
                  color: presentationMode ? 'var(--accent-color)' : 'var(--muted-text-color)',
                  boxShadow: presentationMode ? '0 1px 2px rgba(0,0,0,0.06)' : undefined,
                }}
              >
                <Presentation className="w-3 h-3" weight="duotone" />
                <span>{pick('演示', 'PPT', 'PPT')}</span>
              </button>
            </div>

            {/* Public Document Share Button */}
            {onShareDoc && activeDoc ? (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onShareDoc}
                title={pick('分享当前文档给他人阅读', 'Share this document', 'ドキュメントを共有')}
                className="inline-flex items-center gap-1 h-[24px] px-2 rounded-md border text-[11px] font-medium transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--accent-color) 9%, transparent)',
                  borderColor: 'color-mix(in srgb, var(--accent-color) 28%, var(--subtle-border-color))',
                  color: 'var(--accent-color)',
                }}
              >
                <ShareNetwork className="w-3.5 h-3.5" weight="duotone" />
                <span>{pick('分享', 'Share', '共有')}</span>
              </button>
            ) : null}

            {/* Quick Theme Switcher (Radix DropdownMenu) */}
            <DropdownMenu
              modal={false}
              open={openMenu === 'quick-theme'}
              onOpenChange={(nextOpen) =>
                setOpenMenu(nextOpen ? 'quick-theme' : openMenu === 'quick-theme' ? null : openMenu)
              }
            >
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  title={`${t('menu.themes')}: ${settings.theme}`}
                  className="p-1.5 rounded transition-colors cursor-pointer hover:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-color)]/45"
                  style={{
                    backgroundColor:
                      openMenu === 'quick-theme' ? 'var(--active-item-bg)' : undefined,
                    color:
                      openMenu === 'quick-theme'
                        ? 'var(--accent-color)'
                        : 'var(--muted-text-color)',
                  }}
                  aria-label={pick('切换主题', 'Switch Theme', 'テーマを切り替え')}
                >
                  <Palette className="w-3.5 h-3.5" weight="duotone" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-48 min-w-0"
                onCloseAutoFocus={handleMenuCloseAutoFocus}
              >
                <DropdownMenuLabel>
                  {pick('Typora 主题', 'Typora Themes', 'Typora テーマ')}
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={settings.theme}
                  onValueChange={(val) => {
                    itemSelectedRef.current = true;
                    onSetTheme(val as TyporaTheme);
                    setOpenMenu(null);
                  }}
                >
                  {THEME_META.map((th) => (
                    <DropdownMenuRadioItem key={th.id} value={th.id}>
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full border shrink-0"
                          style={{
                            backgroundColor: th.swatch,
                            borderColor: 'var(--border-color)',
                          }}
                        />
                        <span className="truncate">{th.label}</span>
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Quick Language Switcher (Radix DropdownMenu) */}
            <DropdownMenu
              modal={false}
              open={openMenu === 'quick-lang'}
              onOpenChange={(nextOpen) =>
                setOpenMenu(nextOpen ? 'quick-lang' : openMenu === 'quick-lang' ? null : openMenu)
              }
            >
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  title={t('menu.language')}
                  className="px-1.5 py-1 rounded text-[11px] flex items-center gap-1 transition-colors cursor-pointer hover:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-color)]/45"
                  style={{
                    backgroundColor:
                      openMenu === 'quick-lang' ? 'var(--active-item-bg)' : undefined,
                    color:
                      openMenu === 'quick-lang'
                        ? 'var(--accent-color)'
                        : 'var(--muted-text-color)',
                  }}
                  aria-label={t('menu.language')}
                >
                  <GlobeHemisphereWest className="w-3.5 h-3.5" weight="duotone" />
                  <span className="hidden xl:inline uppercase text-[10px] font-medium">
                    {locale === 'zh-CN' ? '中文' : locale === 'ja' ? '日本語' : 'EN'}
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-40 min-w-0"
                onCloseAutoFocus={handleMenuCloseAutoFocus}
              >
                <DropdownMenuLabel>{t('menu.language')}</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={locale}
                  onValueChange={(val) => {
                    itemSelectedRef.current = true;
                    setLocale(val as Locale);
                    setOpenMenu(null);
                  }}
                >
                  {LOCALE_OPTIONS.map((opt) => (
                    <DropdownMenuRadioItem key={opt.code} value={opt.code}>
                      <span className="truncate">{opt.nativeLabel}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            <button
              type="button"
              onClick={onOpenCommandPalette}
              title={`${t('menu.commandPalette')} (M-x / ${sc('view.commandPalette')})`}
              className="px-1.5 py-1 rounded text-[11px] font-mono flex items-center gap-1 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
              style={{ color: 'var(--muted-text-color)' }}
              aria-label={t('menu.commandPalette')}
            >
              <Command className="w-3 h-3" weight="regular" />
              <span className="hidden lg:inline">M-x</span>
            </button>

            {onOpenPreferences ? (
              <button
                type="button"
                onClick={() => onOpenPreferences('typography')}
                title={pick(
                  `偏好设置与字体配置 (${prefShortcut})`,
                  `Preferences & Fonts (${prefShortcut})`,
                  `環境設定・フォント (${prefShortcut})`
                )}
                className="p-1.5 rounded transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
                style={{ color: 'var(--muted-text-color)' }}
                aria-label={pick('偏好设置', 'Preferences', '環境設定')}
              >
                <GearSix className="w-3.5 h-3.5" weight="duotone" />
              </button>
            ) : null}

            <button
              type="button"
              onClick={onOpenShortcuts}
              title={`${t('menu.shortcuts')} (C-h b)`}
              className="p-1.5 rounded transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
              style={{ color: 'var(--muted-text-color)' }}
              aria-label={t('menu.shortcuts')}
            >
              <Question className="w-3.5 h-3.5" weight="regular" />
            </button>

            {/* User Account / Admin Management DropdownMenu */}
            {currentUser && onOpenAccount ? (
              <DropdownMenu
                modal={false}
                open={openMenu === 'quick-account'}
                onOpenChange={(nextOpen) =>
                  setOpenMenu(
                    nextOpen ? 'quick-account' : openMenu === 'quick-account' ? null : openMenu
                  )
                }
              >
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    title={`${currentUser.displayName} (@${currentUser.username}) · ${
                      currentUser.role === 'admin' ? t('auth.roleAdmin') : t('auth.roleUser')
                    }`}
                    className="ml-1 pl-1 pr-2 py-0.5 rounded-full flex items-center gap-1.5 text-[11.5px] border transition-colors cursor-pointer hover:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-color)]/45"
                    style={{
                      borderColor:
                        openMenu === 'quick-account'
                          ? 'var(--accent-color)'
                          : 'var(--subtle-border-color)',
                      backgroundColor:
                        openMenu === 'quick-account' ? 'var(--active-item-bg)' : undefined,
                      color: 'var(--text-color)',
                    }}
                    aria-label={t('menu.account')}
                  >
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0"
                      style={{
                        backgroundColor: 'var(--accent-color)',
                        color: 'var(--accent-fg, #ffffff)',
                      }}
                    >
                      {(currentUser.displayName || currentUser.username).slice(0, 1).toUpperCase()}
                    </span>
                    <span className="hidden lg:inline max-w-[96px] truncate font-medium">
                      {currentUser.displayName || currentUser.username}
                    </span>
                    {currentUser.role === 'admin' ? (
                      <ShieldCheck
                        className="w-3 h-3 shrink-0"
                        weight="duotone"
                        style={{ color: 'var(--accent-color)' }}
                      />
                    ) : null}
                  </button>
                </DropdownMenuTrigger>

                <DropdownMenuContent
                  align="end"
                  className="w-56 min-w-0"
                  onCloseAutoFocus={handleMenuCloseAutoFocus}
                >
                  <div className="px-2.5 py-2">
                    <div
                      className="text-[12.5px] font-semibold truncate"
                      style={{ color: 'var(--heading-color)' }}
                    >
                      {currentUser.displayName || currentUser.username}
                    </div>
                    <div
                      className="text-[11px] truncate flex items-center gap-1 mt-0.5"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      <span>@{currentUser.username}</span>
                      <span>·</span>
                      <span>
                        {currentUser.role === 'admin'
                          ? t('auth.roleAdmin')
                          : t('auth.roleUser')}
                      </span>
                    </div>
                  </div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      itemSelectedRef.current = true;
                      setOpenMenu(null);
                      onOpenAccount();
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <UserCircle size={14} weight="duotone" />
                      <span>{t('menu.account')}</span>
                    </span>
                  </DropdownMenuItem>
                  {onOpenPreferences ? (
                    <DropdownMenuItem
                      onSelect={() => {
                        itemSelectedRef.current = true;
                        setOpenMenu(null);
                        onOpenPreferences('typography');
                      }}
                    >
                      <span className="flex items-center gap-2">
                        <GearSix size={14} weight="duotone" />
                        <span>
                          {pick('偏好设置与字体…', 'Preferences & Fonts…', '環境設定とフォント…')}
                        </span>
                      </span>
                      <DropdownMenuShortcut>{prefShortcut}</DropdownMenuShortcut>
                    </DropdownMenuItem>
                  ) : null}
                  {onOpenHistory ? (
                    <DropdownMenuItem
                      onSelect={() => {
                        itemSelectedRef.current = true;
                        setOpenMenu(null);
                        onOpenHistory();
                      }}
                    >
                      <span className="flex items-center gap-2">
                        <ClockCounterClockwise size={14} weight="duotone" />
                        <span>{t('menu.versionHistory')}</span>
                      </span>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      itemSelectedRef.current = true;
                      setOpenMenu(null);
                      onOpenShortcuts();
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <Question size={14} weight="regular" />
                      <span>{t('menu.shortcuts')}</span>
                    </span>
                    <DropdownMenuShortcut>C-h b</DropdownMenuShortcut>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>
      </header>
    </>
  );
};
