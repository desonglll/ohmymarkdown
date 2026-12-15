import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpenText,
  Keyboard,
  MagnifyingGlass,
  TerminalWindow,
} from '@phosphor-icons/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { formatShortcut, isMacPlatform } from '../editor/keymaps';
import { useI18n } from '../i18n';

export interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

type ModalTab = 'emacs' | 'typora' | 'markdown';

interface ShortcutItem {
  keys: string;
  label: string;
  detail?: string;
}

interface ShortcutSection {
  title: string;
  items: ShortcutItem[];
}

const EMACS_SECTIONS: ShortcutSection[] = [
  {
    title: 'Navigation',
    items: [
      { keys: 'C-f / C-b', label: 'Forward / Backward Character' },
      {
        keys: 'C-n / C-p',
        label: 'Next / Previous Line',
        detail: 'Windows browser fallback: C-M-n',
      },
      { keys: 'C-a / C-e', label: 'Beginning / End of Line' },
      { keys: 'M-f / M-b', label: 'Forward / Backward Word' },
      { keys: 'M-< / M->', label: 'Beginning / End of Buffer' },
      { keys: 'C-v / M-v', label: 'Page Down / Page Up' },
      { keys: 'C-l', label: 'Recenter Viewport (Center → Top → Bottom)' },
      { keys: 'M-g g', label: 'Goto Line (opens minibuffer)' },
    ],
  },
  {
    title: 'Mark & Region',
    items: [
      {
        keys: 'C-Space / M-Space',
        label: 'Set Mark (starts active region)',
        detail: 'M-Space avoids OS IME conflict',
      },
      { keys: 'C-x C-x', label: 'Exchange Point and Mark' },
      { keys: 'C-x h', label: 'Mark Whole Buffer (Select All)' },
      { keys: 'C-g', label: 'Keyboard Quit (deactivates mark / prefix)' },
    ],
  },
  {
    title: 'Kill Ring & Editing',
    items: [
      { keys: 'C-k', label: 'Kill Line (consecutive kills append)' },
      {
        keys: 'C-w / C-M-w',
        label: 'Kill Region (cut to kill ring)',
        detail: 'C-M-w avoids Windows tab-close',
      },
      { keys: 'M-w', label: 'Copy Region to Kill Ring' },
      { keys: 'C-y', label: 'Yank (paste latest kill ring item)' },
      { keys: 'M-y', label: 'Yank Pop (cycle older kill ring entries)' },
      { keys: 'C-d / M-d', label: 'Delete Char / Kill Word Forward' },
      { keys: 'M-Backspace', label: 'Kill Word Backward' },
      { keys: 'C-o', label: 'Open Line (insert newline after point)' },
      {
        keys: 'C-t / M-t',
        label: 'Transpose Characters / Words',
        detail: 'Windows browser fallback: C-M-t',
      },
      {
        keys: 'M-u / M-l / M-c',
        label: 'Uppercase / Lowercase / Capitalize Word',
      },
      { keys: 'C-/  or  C-x u', label: 'Undo' },
    ],
  },
  {
    title: 'Search & Replace',
    items: [
      { keys: 'C-s', label: 'Incremental Search Forward (I-search)' },
      { keys: 'C-r', label: 'Incremental Search Backward' },
      { keys: 'M-%', label: 'Query Replace (y / n / ! / q)' },
    ],
  },
  {
    title: 'Prefix C-x & Universal Arg C-u',
    items: [
      { keys: 'C-u', label: 'Universal Argument (×4, or C-u <N> <cmd>)' },
      { keys: 'C-x C-s', label: 'Save Document' },
      { keys: 'C-x C-f', label: 'Open Local Markdown File' },
      { keys: 'C-x u', label: 'Undo' },
      { keys: 'C-h b', label: 'Show Keybindings Cheat Sheet' },
    ],
  },
  {
    title: 'Minibuffer & Command Palette',
    items: [
      {
        keys: 'M-x / Esc x',
        label: 'Execute Extended Command (Command Palette)',
        detail: 'Esc acts as Meta prefix for all M-* keys',
      },
      { keys: 'Enter', label: 'Accept Minibuffer Input / Run Command' },
      { keys: 'Esc  or  C-g', label: 'Abort Minibuffer / Cancel Chord' },
    ],
  },
];

function buildTyporaSections(isMac: boolean): ShortcutSection[] {
  const f = (spec: string) => formatShortcut(spec, isMac) ?? spec;
  return [
    {
      title: `Paragraph & Blocks (${isMac ? 'macOS · Browser-Safe' : 'Windows / Linux · Browser-Safe'})`,
      items: [
        {
          keys: `${f('Mod-Alt-1')} … ${f('Mod-Alt-6')}`,
          label: 'Heading 1 through Heading 6',
          detail:
            'Avoids browser tab switching (⌘1–6 / Ctrl+1–6 also work in PWA)',
        },
        { keys: f('Mod-Alt-0'), label: 'Normal Paragraph' },
        {
          keys: `${f('Mod-Alt-=')} / ${f('Mod-Alt--')}`,
          label: 'Increase / Decrease Heading Level',
          detail: 'Avoids browser zoom',
        },
        {
          keys: f('Mod-Alt-t'),
          label: 'Insert Table (interactive grid picker)',
          detail: 'Avoids browser New Tab',
        },
        {
          keys: `${f('Mod-Alt-c')} / ${f('Mod-Shift-k')}`,
          label: 'Insert Code Fence',
        },
        {
          keys: `${f('Mod-Alt-m')} / ${f('Mod-Shift-m')}`,
          label: 'Insert Display Math Block ($$)',
        },
        {
          keys: `${f('Mod-Shift-.')} / ${f('Mod-Alt-q')}`,
          label: 'Toggle Blockquote',
          detail: 'Safe from macOS/Chrome Quit',
        },
        {
          keys: `${f('Mod-Shift-7')} / ${f('Mod-Alt-o')}`,
          label: 'Toggle Ordered List (1. 2. 3.)',
        },
        {
          keys: `${f('Mod-Shift-8')} / ${f('Mod-Alt-u')}`,
          label: 'Toggle Bullet List (- )',
        },
        {
          keys: `${f('Mod-Shift-9')} / ${f('Mod-Alt-x')}`,
          label: 'Toggle Task List (- [ ] )',
        },
      ],
    },
    {
      title: 'Inline Format & Prettier',
      items: [
        { keys: f('Alt-Shift-f'), label: 'Format Document with Prettier' },
        { keys: f('Mod-b'), label: 'Bold (**text**)' },
        { keys: f('Mod-i'), label: 'Italic (*text*)' },
        { keys: f('Mod-u'), label: 'Underline (<u>text</u>)' },
        { keys: `${f('Mod-e')} / Ctrl+\``, label: 'Inline Code (`code`)' },
        {
          keys: `${f('Alt-Shift-5')} / ${f('Mod-Shift-s')}`,
          label: 'Strikethrough (~~text~~)',
        },
        { keys: f('Mod-Shift-h'), label: 'Highlight (==text==)' },
        { keys: f('Mod-k'), label: 'Insert Hyperlink' },
        {
          keys: f('Alt-Shift-i'),
          label: 'Insert Image',
          detail: 'Avoids browser DevTools shortcut',
        },
        { keys: f('Mod-\\'), label: 'Clear Inline Formatting' },
      ],
    },
    {
      title: 'View & Modes',
      items: [
        {
          keys: `${f('Mod-/')} / ${f('Mod-Alt-/')}`,
          label: 'Toggle Source Code Mode',
          detail: isMac
            ? undefined
            : 'Ctrl+Alt+/ works even with Emacs mode ON',
        },
        {
          keys: `F8 / ${f('Alt-Shift-8')}`,
          label: 'Toggle Focus Mode (dims inactive blocks)',
        },
        {
          keys: `F9 / ${f('Alt-Shift-9')}`,
          label: 'Toggle Typewriter Mode (centers cursor vertically)',
        },
        {
          keys: `${f('Mod-Shift-l')} / ${f('Mod-Alt-l')}`,
          label: 'Toggle Left Sidebar (Files & Outline)',
        },
        { keys: `${f('Mod-Shift-p')} / F1`, label: 'Open Command Palette' },
      ],
    },
    {
      title: 'File & Edit',
      items: [
        {
          keys: f('Mod-Alt-n'),
          label: 'New Document',
          detail: 'Avoids browser New Window',
        },
        { keys: f('Mod-o'), label: 'Open Local .md File' },
        { keys: f('Mod-s'), label: 'Save Document & Snapshot' },
        { keys: f('Mod-p'), label: 'Print / Export PDF' },
        { keys: f('Mod-f'), label: 'Find in Document' },
        {
          keys: isMac ? '⌘Z / ⇧⌘Z' : 'Ctrl+Z / Ctrl+Y',
          label: 'Undo / Redo',
        },
      ],
    },
  ];
}

const MARKDOWN_SECTIONS: ShortcutSection[] = [
  {
    title: 'Headings & Structure',
    items: [
      {
        keys: '# … ######',
        label: 'Headings H1–H6',
        detail: 'Populates live Outline',
      },
      {
        keys: '---',
        label: 'Horizontal Rule / YAML Frontmatter',
        detail: 'Top-of-file metadata block',
      },
      { keys: '[TOC]', label: 'Dynamic Table of Contents' },
    ],
  },
  {
    title: 'Inline Styles & Extensions',
    items: [
      { keys: '**bold** / *italic*', label: 'Bold, Italic, ***Bold Italic***' },
      { keys: '~~strike~~ / ==mark==', label: 'Strikethrough & Highlight' },
      { keys: 'H~2~O / E=mc^2^', label: 'Subscript & Superscript' },
      { keys: '`code` / <kbd>K</kbd>', label: 'Inline Code & Keyboard Cap' },
      { keys: ':rocket: :sparkles:', label: 'Emoji Shortcodes' },
      {
        keys: '[^1] / [^1]: note',
        label: 'Footnotes Reference & Definition',
      },
    ],
  },
  {
    title: 'Callouts, Lists & Tables',
    items: [
      {
        keys: '> [!NOTE]',
        label: 'GFM Callouts (NOTE, TIP, IMPORTANT, WARNING, CAUTION)',
      },
      { keys: '- [x] / - [ ]', label: 'Interactive Task Checkboxes' },
      {
        keys: '| A | B |',
        label: 'GFM Table (click any cell to edit live)',
        detail: ':---  :---:  ---:',
      },
      { keys: 'Term\\n: Def', label: 'Definition List' },
      { keys: '<details><summary>', label: 'Collapsible HTML Block' },
    ],
  },
  {
    title: 'Math, Mermaid & Code',
    items: [
      { keys: '$E = mc^2$', label: 'Inline KaTeX Mathematics' },
      { keys: '$$ ... $$', label: 'Display Math Equation Block' },
      {
        keys: '```mermaid',
        label: 'Live Mermaid Diagram (flowchart, sequence, etc.)',
      },
      {
        keys: '```ts / py / rs',
        label: 'Syntax-Highlighted Fenced Code Block',
      },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({
  open,
  onClose,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [activeTab, setActiveTab] = useState<ModalTab>('emacs');
  const [search, setSearch] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setSearch('');
  }, [open]);

  const filterSections = (
    sections: ShortcutSection[],
    q: string
  ): ShortcutSection[] => {
    const trimmed = q.trim().toLowerCase();
    if (!trimmed) return sections;
    return sections
      .map((sec) => ({
        ...sec,
        items: sec.items.filter(
          (item) =>
            item.keys.toLowerCase().includes(trimmed) ||
            item.label.toLowerCase().includes(trimmed) ||
            (item.detail && item.detail.toLowerCase().includes(trimmed)) ||
            sec.title.toLowerCase().includes(trimmed)
        ),
      }))
      .filter((sec) => sec.items.length > 0);
  };

  const isMac = useMemo(() => isMacPlatform(), []);
  const typoraSections = useMemo(() => buildTyporaSections(isMac), [isMac]);

  const filteredByTab = useMemo(
    () => ({
      emacs: filterSections(EMACS_SECTIONS, search),
      typora: filterSections(typoraSections, search),
      markdown: filterSections(MARKDOWN_SECTIONS, search),
    }),
    [search, typoraSections]
  );

  const countItems = (secs: ShortcutSection[]) =>
    secs.reduce((sum, s) => sum + s.items.length, 0);

  const tabs: Array<{
    id: ModalTab;
    label: string;
    icon: React.ReactNode;
    count: number;
  }> = [
    {
      id: 'emacs',
      label: pick('Emacs 键位', 'Emacs Keybindings', 'Emacs キーバインド'),
      icon: (
        <TerminalWindow
          className="w-3.5 h-3.5"
          weight={activeTab === 'emacs' ? 'duotone' : 'regular'}
        />
      ),
      count: countItems(filteredByTab.emacs),
    },
    {
      id: 'typora',
      label: pick('Typora 快捷键', 'Typora Shortcuts', 'Typora ショートカット'),
      icon: (
        <Keyboard
          className="w-3.5 h-3.5"
          weight={activeTab === 'typora' ? 'duotone' : 'regular'}
        />
      ),
      count: countItems(filteredByTab.typora),
    },
    {
      id: 'markdown',
      label: pick(
        'Markdown 语法',
        'Markdown 100% Syntax',
        'Markdown 構文'
      ),
      icon: (
        <BookOpenText
          className="w-3.5 h-3.5"
          weight={activeTab === 'markdown' ? 'duotone' : 'regular'}
        />
      ),
      count: countItems(filteredByTab.markdown),
    },
  ];

  const renderSections = (sections: ShortcutSection[]) => {
    if (sections.length === 0) {
      return (
        <div
          className="py-12 text-center text-[13px]"
          style={{ color: 'var(--muted-text-color)' }}
        >
          {pick(
            '当前分类下没有匹配的快捷键，请切换分类或清空搜索条件。',
            'No matching shortcuts in this tab. Try another tab or clear the search filter.',
            'このタブには一致するショートカットがありません。別のタブを試すか検索をクリアしてください。'
          )}
        </div>
      );
    }

    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {sections.map((section) => (
          <section
            key={section.title}
            className="rounded-lg border p-3.5"
            style={{
              backgroundColor: 'var(--bg-color)',
              borderColor: 'var(--subtle-border-color)',
            }}
          >
            <h3
              className="text-[11.5px] font-semibold uppercase tracking-wider mb-2.5 pb-1.5 border-b"
              style={{
                color: 'var(--accent-color)',
                borderColor: 'var(--subtle-border-color)',
              }}
            >
              {section.title}
            </h3>
            <ul className="space-y-2">
              {section.items.map((item) => (
                <li
                  key={`${section.title}-${item.keys}`}
                  className="flex items-start justify-between gap-3 text-[12.5px]"
                >
                  <div className="min-w-0">
                    <div style={{ color: 'var(--text-color)' }}>
                      {item.label}
                    </div>
                    {item.detail ? (
                      <div
                        className="text-[11px] font-mono mt-0.5"
                        style={{ color: 'var(--muted-text-color)' }}
                      >
                        {item.detail}
                      </div>
                    ) : null}
                  </div>
                  <kbd
                    className="px-1.5 py-0.5 rounded font-mono text-[11px] border shrink-0 whitespace-nowrap"
                    style={{
                      backgroundColor: 'var(--kbd-bg)',
                      borderColor: 'var(--kbd-border)',
                      color: 'var(--heading-color)',
                    }}
                  >
                    {item.keys}
                  </kbd>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        className="max-w-[780px] max-h-[84dvh]"
        showCloseButton
        closeLabel={pick(
          '关闭快捷键速查表',
          'Close shortcuts modal',
          'ショートカット一覧を閉じる'
        )}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
        onKeyDown={(event) => {
          if (event.ctrlKey && event.key.toLowerCase() === 'g') {
            event.preventDefault();
            onClose();
          }
        }}
      >
        {/* Header */}
        <DialogHeader className="flex-col items-start gap-0.5 px-5 py-3.5 pr-12 shrink-0">
          <DialogTitle className="text-[15px]">
            {pick(
              '快捷键与 Emacs 速查表',
              'Keyboard & Emacs Cheat Sheet',
              'キーボード & Emacs ショートカット一覧'
            )}
          </DialogTitle>
          <DialogDescription className="text-[11.5px]">
            {isZh ? (
              <>
                Windows/Linux 下请将 <code className="font-mono">⌘</code> 替换为{' '}
                <code className="font-mono">Ctrl</code>；Emacs 的{' '}
                <code className="font-mono">M-</code> 对应{' '}
                <code className="font-mono">Alt / Option</code>。
              </>
            ) : isJa ? (
              <>
                Windows/Linux では <code className="font-mono">⌘</code> を{' '}
                <code className="font-mono">Ctrl</code> に読み替えてください。Emacs の{' '}
                <code className="font-mono">M-</code> は{' '}
                <code className="font-mono">Alt / Option</code> です。
              </>
            ) : (
              <>
                On Windows/Linux, substitute{' '}
                <code className="font-mono">Ctrl</code> for{' '}
                <code className="font-mono">⌘</code>. Emacs{' '}
                <code className="font-mono">M-</code> is{' '}
                <code className="font-mono">Alt / Option</code>.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {/* Tabs + Search */}
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as ModalTab)}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div
            className="px-5 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
            style={{
              borderColor: 'var(--subtle-border-color)',
              backgroundColor: 'var(--status-bg-color)',
            }}
          >
            <TabsList
              aria-label={pick(
                '快捷键分类',
                'Shortcut categories',
                'ショートカット分類'
              )}
              className="flex-wrap"
            >
              {tabs.map((tab) => (
                <TabsTrigger key={tab.id} value={tab.id}>
                  {tab.icon}
                  <span>{tab.label}</span>
                  {search.trim() ? (
                    <span className="text-[10.5px] opacity-75 font-mono tabular-nums">
                      ({tab.count})
                    </span>
                  ) : null}
                </TabsTrigger>
              ))}
            </TabsList>

            <div className="relative w-full sm:w-56">
              <MagnifyingGlass
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5"
                weight="regular"
                style={{ color: 'var(--muted-text-color)' }}
              />
              <Input
                ref={inputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={pick(
                  '搜索快捷键…',
                  'Search shortcuts…',
                  'ショートカットを検索…'
                )}
                className="h-8 pl-8 text-[12px]"
                aria-label={pick(
                  '搜索快捷键',
                  'Search shortcuts',
                  'ショートカットを検索'
                )}
              />
            </div>
          </div>

          {/* Body Grid */}
          <div className="flex-1 overflow-y-auto p-5">
            <TabsContent value="emacs" className="mt-0">
              {renderSections(filteredByTab.emacs)}
            </TabsContent>
            <TabsContent value="typora" className="mt-0">
              {renderSections(filteredByTab.typora)}
            </TabsContent>
            <TabsContent value="markdown" className="mt-0">
              {renderSections(filteredByTab.markdown)}
            </TabsContent>
          </div>
        </Tabs>

        <DialogFooter className="justify-between px-5 shrink-0">
          <span
            className="text-[11px]"
            style={{ color: 'var(--muted-text-color)' }}
          >
            {pick(
              '按 Esc 或 Ctrl+G 关闭',
              'Press Esc or Ctrl+G to close',
              'Esc または Ctrl+G で閉じる'
            )}
          </span>
          <Button type="button" variant="default" size="sm" onClick={onClose}>
            {pick('关闭', 'Close', '閉じる')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
