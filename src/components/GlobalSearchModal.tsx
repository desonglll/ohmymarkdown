import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { EASE_CROSSFADE, SPRING_PANEL, SPRING_SNAPPY } from '@/utils/motionPresets';
import {
  ArrowRight,
  ArrowsLeftRight,
  CaretDown,
  CaretRight,
  ClockCounterClockwise,
  FileText,
  FolderSimple,
  Hash,
  MagnifyingGlass,
  Sparkle,
  Tag,
  TextAa,
  Trash,
  X,
} from '@phosphor-icons/react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui';
import type { MarkdownDocument } from '@/types';
import { useI18n } from '@/i18n';
import {
  replaceInDocumentContent,
  searchWorkspaceDocuments,
  type DocumentSearchResult,
  type SearchMatchItem,
  type SearchScope,
  type SearchSortBy,
} from '@/utils/workspaceSearch';
import {
  FormattedPreviewLine,
  FormattedSnippetRow,
  renderPlainHighlighted,
} from '@/utils/searchPreviewFormat';
import { isSubpageFolder } from '@/editor/subpages/subpageModel';

const SEARCH_HISTORY_KEY = 'ohmymarkdown-search-history-v1';
const MAX_HISTORY_ITEMS = 8;

function loadSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

function saveSearchHistory(items: string[]): void {
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // Ignore storage quota / private mode
  }
}

function formatRelativeDate(ts: number | undefined, isZh: boolean): string {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return isZh ? '刚刚' : 'just now';
  if (diff < 3_600_000) {
    return isZh ? `${Math.floor(diff / 60_000)} 分钟前` : `${Math.floor(diff / 60_000)}m ago`;
  }
  if (diff < 86_400_000) {
    return isZh ? `${Math.floor(diff / 3_600_000)} 小时前` : `${Math.floor(diff / 3_600_000)}h ago`;
  }
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export interface GlobalSearchModalProps {
  open: boolean;
  documents: readonly MarkdownDocument[];
  folders: readonly string[];
  allTags?: readonly string[];
  pinnedDocIds?: readonly string[];
  favoriteDocIds?: readonly string[];
  activeDocId: string;
  initialQuery?: string;
  onClose: () => void;
  onJumpToMatch: (docId: string, from: number, to: number, line: number) => void;
  onReplaceInDocuments?: (
    updates: Array<{ docId: string; nextContent: string; replacedCount: number }>
  ) => void;
}

interface FlatRow {
  key: string;
  docId: string;
  docTitle: string;
  folder: string;
  docResult: DocumentSearchResult;
  match: SearchMatchItem | null;
}

const QUICK_OPERATORS: Array<{
  token: string;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
}> = [
  { token: 'in:title ', labelZh: 'in:title', labelEn: 'in:title', descZh: '仅搜标题', descEn: 'Title only' },
  { token: 'in:heading ', labelZh: 'in:heading', labelEn: 'in:heading', descZh: '仅搜大纲', descEn: 'Headings' },
  { token: 'has:todo ', labelZh: 'has:todo', labelEn: 'has:todo', descZh: '含待办', descEn: 'Has todos' },
  { token: 'has:math ', labelZh: 'has:math', labelEn: 'has:math', descZh: '含公式', descEn: 'Has math' },
  { token: 'has:code ', labelZh: 'has:code', labelEn: 'has:code', descZh: '含代码', descEn: 'Has code' },
  { token: 'has:pdf ', labelZh: 'has:pdf', labelEn: 'has:pdf', descZh: '含 PDF', descEn: 'Has PDF' },
  { token: '""', labelZh: '"短语"', labelEn: '"phrase"', descZh: '精确匹配', descEn: 'Exact phrase' },
  { token: '-', labelZh: '-排除词', labelEn: '-exclude', descZh: '排除关键词', descEn: 'Exclude term' },
];

const KbdCap: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd
    className="inline-flex items-center justify-center min-w-[20px] h-[19px] px-1.5 rounded-[5px] border text-[10px] font-mono mr-1.5"
    style={{
      borderColor: 'var(--border-color)',
      backgroundColor: 'var(--bg-color)',
      color: 'var(--heading-color)',
      boxShadow: '0 1px 0 var(--subtle-border-color)',
    }}
  >
    {children}
  </kbd>
);

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  documents,
  folders,
  allTags = [],
  pinnedDocIds,
  favoriteDocIds,
  activeDocId,
  initialQuery,
  onClose,
  onJumpToMatch,
  onReplaceInDocuments,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [query, setQuery] = useState('');
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replaceValue, setReplaceValue] = useState('');
  const [confirmReplaceAll, setConfirmReplaceAll] = useState(false);

  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regexMode, setRegexMode] = useState(false);
  const [scope, setScope] = useState<SearchScope>('all');
  const [sortBy, setSortBy] = useState<SearchSortBy>('relevance');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [expandedDocIds, setExpandedDocIds] = useState<Set<string>>(() => new Set());
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [history, setHistory] = useState<string[]>(() => loadSearchHistory());

  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  useEffect(() => {
    if (!open) {
      setConfirmReplaceAll(false);
      return;
    }
    if (initialQuery !== undefined && initialQuery.trim().length > 0) {
      setQuery(initialQuery);
    }
    const t = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
    return () => clearTimeout(t);
  }, [open, initialQuery]);

  const recordHistory = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setHistory((prev) => {
      const next = [trimmed, ...prev.filter((item) => item !== trimmed)].slice(0, MAX_HISTORY_ITEMS);
      saveSearchHistory(next);
      return next;
    });
  };

  const lastSearchOutputRef = useRef<ReturnType<typeof searchWorkspaceDocuments> | null>(null);

  const searchOutput = useMemo(() => {
    if (!open && lastSearchOutputRef.current) {
      return lastSearchOutputRef.current;
    }
    const next = searchWorkspaceDocuments(documents, query, {
      caseSensitive,
      wholeWord,
      regex: regexMode,
      scope,
      sortBy,
      folder: selectedFolder,
      tag: selectedTag,
      pinnedDocIds,
      favoriteDocIds,
      maxMatchesPerDoc: 6,
      maxTotalResults: 80,
    });
    lastSearchOutputRef.current = next;
    return next;
  }, [
    open,
    documents,
    query,
    caseSensitive,
    wholeWord,
    regexMode,
    scope,
    sortBy,
    selectedFolder,
    selectedTag,
    pinnedDocIds,
    favoriteDocIds,
  ]);

  const isEmptyState =
    !query.trim() && !selectedFolder && !selectedTag && scope === 'all';

  const recentDocs = useMemo(
    () =>
      [...documents]
        .filter((d) => !isSubpageFolder(d.folder || ''))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 6),
    [documents]
  );

  const flatRows = useMemo<FlatRow[]>(() => {
    const rows: FlatRow[] = [];
    for (const res of searchOutput.results) {
      const visibleMatches = expandedDocIds.has(res.doc.id) ? res.allMatches : res.matches;
      if (visibleMatches.length === 0) {
        rows.push({
          key: `${res.doc.id}:title`,
          docId: res.doc.id,
          docTitle: res.doc.title.replace(/\.md$/i, ''),
          folder: res.doc.folder || '',
          docResult: res,
          match: null,
        });
      } else {
        for (const m of visibleMatches) {
          rows.push({
            key: `${res.doc.id}:${m.from}:${m.to}:${m.line}`,
            docId: res.doc.id,
            docTitle: res.doc.title.replace(/\.md$/i, ''),
            folder: res.doc.folder || '',
            docResult: res,
            match: m,
          });
        }
      }
    }
    return rows;
  }, [searchOutput.results, expandedDocIds]);

  useEffect(() => {
    setSelectedIdx(0);
    setConfirmReplaceAll(false);
  }, [query, caseSensitive, wholeWord, regexMode, scope, sortBy, selectedFolder, selectedTag]);

  useEffect(() => {
    const el = itemRefs.current.get(selectedIdx);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIdx]);

  const activeRow = flatRows[selectedIdx] ?? flatRows[0] ?? null;

  const replaceSearchTerm = useMemo(() => {
    if (regexMode) return query.trim();
    if (searchOutput.parsedQuery.positiveTerms.length === 1) {
      return searchOutput.parsedQuery.positiveTerms[0];
    }
    return '';
  }, [regexMode, query, searchOutput.parsedQuery.positiveTerms]);

  const canReplace =
    Boolean(onReplaceInDocuments) &&
    Boolean(replaceSearchTerm) &&
    !searchOutput.regexError &&
    searchOutput.results.length > 0;

  const activateRow = (row: FlatRow, overrideLine?: number) => {
    recordHistory(query);
    onClose();
    if (overrideLine !== undefined) {
      onJumpToMatch(row.docId, 0, 0, overrideLine);
      return;
    }
    if (row.match && !row.match.isNoteMatch) {
      onJumpToMatch(row.docId, row.match.from, row.match.to, row.match.line);
    } else {
      onJumpToMatch(row.docId, 0, 0, 1);
    }
  };

  const insertOperatorToken = (token: string) => {
    setQuery((prev) => {
      const prefix = prev && !prev.endsWith(' ') ? `${prev} ` : prev;
      return `${prefix}${token}`;
    });
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      if (token === '""') {
        const pos = Math.max(0, input.value.length - 1);
        input.setSelectionRange(pos, pos);
      }
    });
  };

  const handleReplaceInDocs = (targetDocs: MarkdownDocument[]) => {
    if (!onReplaceInDocuments || !replaceSearchTerm) return;
    const updates: Array<{ docId: string; nextContent: string; replacedCount: number }> = [];
    for (const doc of targetDocs) {
      const res = replaceInDocumentContent(doc.content, replaceSearchTerm, replaceValue, {
        caseSensitive,
        wholeWord,
        regex: regexMode,
      });
      if (res.replacedCount > 0 && !res.regexError) {
        updates.push({
          docId: doc.id,
          nextContent: res.nextContent,
          replacedCount: res.replacedCount,
        });
      }
    }
    setConfirmReplaceAll(false);
    if (updates.length > 0) {
      recordHistory(query);
      onReplaceInDocuments(updates);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isEmptyState) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIdx((i) => (recentDocs.length > 0 ? (i + 1) % recentDocs.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIdx((i) =>
          recentDocs.length > 0 ? (i - 1 + recentDocs.length) % recentDocs.length : 0
        );
      } else if (e.key === 'Enter' && recentDocs[selectedIdx]) {
        e.preventDefault();
        onClose();
        onJumpToMatch(recentDocs[selectedIdx].id, 0, 0, 1);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => (flatRows.length > 0 ? (i + 1) % flatRows.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) =>
        flatRows.length > 0 ? (i - 1 + flatRows.length) % flatRows.length : 0
      );
    } else if (
      e.key === 'Enter' &&
      !(e.target instanceof HTMLInputElement && e.target !== inputRef.current) &&
      flatRows[selectedIdx]
    ) {
      e.preventDefault();
      activateRow(flatRows[selectedIdx]);
    }
  };

  const scopeOptions: Array<{ id: SearchScope; label: string }> = [
    { id: 'all', label: pick('全部', 'All', 'すべて') },
    { id: 'title', label: pick('标题', 'Title', 'タイトル') },
    { id: 'heading', label: pick('大纲', 'Headings', '見出し') },
    { id: 'body', label: pick('正文', 'Body', '本文') },
    { id: 'notes', label: pick('批注', 'Notes', '注釈') },
  ];

  const sortOptions: Array<{ id: SearchSortBy; label: string }> = [
    { id: 'relevance', label: pick('相关度', 'Relevance', '関連度') },
    { id: 'updated', label: pick('最近修改', 'Recent', '更新日') },
    { id: 'matches', label: pick('匹配最多', 'Most Hits', '件数順') },
  ];

  let runningRowIndex = -1;

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent
        position="top"
        showCloseButton={false}
        onKeyDown={handleKeyDown}
        className="max-w-5xl w-[94vw] p-0 gap-0 overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: 'var(--bg-color)',
          borderColor: 'var(--border-color)',
          color: 'var(--text-color)',
          boxShadow:
            '0 24px 64px -16px rgba(0, 0, 0, 0.24), 0 8px 24px -8px rgba(0, 0, 0, 0.1)',
        }}
      >
        <DialogTitle className="sr-only">
          {pick('全局全文搜索', 'Search in Workspace', 'ワークスペース全文検索')}
        </DialogTitle>

        {/* 1. Search Input Header */}
        <div
          className="flex items-center gap-2.5 px-5 py-3.5 border-b"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          {onReplaceInDocuments ? (
            <button
              type="button"
              onClick={() => setReplaceOpen((v) => !v)}
              title={pick('展开/收起跨文档替换', 'Toggle Replace in Workspace', '置換を開く/閉じる')}
              className="w-6 h-6 rounded-md inline-flex items-center justify-center hover:bg-[var(--hover-bg)] cursor-pointer shrink-0 transition-colors"
              style={{
                color: replaceOpen ? 'var(--heading-color)' : 'var(--muted-text-color)',
              }}
            >
              {replaceOpen ? <CaretDown size={13} weight="bold" /> : <CaretRight size={13} weight="bold" />}
            </button>
          ) : null}

          <MagnifyingGlass
            size={18}
            weight="bold"
            className="shrink-0 opacity-60"
            style={{ color: 'var(--heading-color)' }}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={pick(
              '搜索文档、公式、大纲…  支持多词 AND · "短语" · -排除 · tag: · has:todo',
              'Search docs, math, headings…  Multi-word AND · "phrase" · -exclude · tag: · has:todo',
              'ドキュメントを検索…  複数語 AND · "フレーズ" · -除外 · tag: · has:todo'
            )}
            className="flex-1 min-w-0 bg-transparent text-[15px] outline-none placeholder:opacity-50"
            style={{ color: 'var(--heading-color)' }}
          />

          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="w-6 h-6 rounded-full inline-flex items-center justify-center opacity-55 hover:opacity-100 hover:bg-[var(--hover-bg)] cursor-pointer shrink-0 transition-all"
              aria-label="Clear search"
            >
              <X size={13} weight="bold" />
            </button>
          ) : null}

          {/* Unified Compact Match Option Pill Group */}
          <div
            className="inline-flex items-center p-0.5 rounded-lg shrink-0 gap-0.5"
            style={{ backgroundColor: 'var(--ui-surface-subtle, var(--hover-bg))' }}
          >
            <button
              type="button"
              onClick={() => setCaseSensitive((v) => !v)}
              title={pick('区分大小写', 'Match Case', '大文字/小文字を区別')}
              className="h-6.5 px-2 rounded-md text-[11.5px] font-medium flex items-center cursor-pointer transition-all"
              style={{
                backgroundColor: caseSensitive ? 'var(--bg-color)' : 'transparent',
                color: caseSensitive ? 'var(--heading-color)' : 'var(--muted-text-color)',
                boxShadow: caseSensitive ? '0 1px 2px rgba(0,0,0,0.08)' : undefined,
              }}
            >
              <TextAa size={14} weight="bold" />
            </button>

            <button
              type="button"
              onClick={() => setWholeWord((v) => !v)}
              disabled={regexMode}
              title={pick('全词匹配（英文/数字词边界）', 'Match Whole Word', '単語単位で一致')}
              className="h-6.5 px-2 rounded-md text-[11px] font-mono font-semibold cursor-pointer transition-all disabled:opacity-35"
              style={{
                backgroundColor: wholeWord && !regexMode ? 'var(--bg-color)' : 'transparent',
                color: wholeWord && !regexMode ? 'var(--heading-color)' : 'var(--muted-text-color)',
                boxShadow: wholeWord && !regexMode ? '0 1px 2px rgba(0,0,0,0.08)' : undefined,
              }}
            >
              \b
            </button>

            <button
              type="button"
              onClick={() => setRegexMode((v) => !v)}
              title={pick('使用正则表达式', 'Use Regular Expression', '正規表現を使用')}
              className="h-6.5 px-2 rounded-md text-[11.5px] font-mono font-semibold cursor-pointer transition-all"
              style={{
                backgroundColor: regexMode ? 'var(--bg-color)' : 'transparent',
                color: regexMode ? 'var(--heading-color)' : 'var(--muted-text-color)',
                boxShadow: regexMode ? '0 1px 2px rgba(0,0,0,0.08)' : undefined,
              }}
            >
              .*
            </button>
          </div>
        </div>

        {/* 1b. Collapsible Workspace Replace Bar with smooth height/opacity spring */}
        <AnimatePresence initial={false}>
          {replaceOpen && onReplaceInDocuments ? (
            <motion.div
              key="workspace-replace-bar"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={SPRING_PANEL}
              className="overflow-hidden border-b"
              style={{
                borderColor: 'var(--subtle-border-color)',
                backgroundColor: 'var(--ui-surface-subtle, var(--panel-bg-color))',
              }}
            >
              <div className="flex flex-wrap items-center gap-2.5 px-5 py-2.5 text-[12px]">
                <ArrowsLeftRight size={15} className="shrink-0 opacity-55 ml-1" />
                <input
                  type="text"
                  value={replaceValue}
                  onChange={(e) => setReplaceValue(e.target.value)}
                  placeholder={pick(
                    '输入替换文本（正则模式支持 $1, $2 捕获组）…',
                    'Replace with… (supports $1, $2 in regex mode)',
                    '置換後のテキスト…'
                  )}
                  className="flex-1 min-w-[180px] h-7.5 px-3 rounded-lg border text-[12.5px] outline-none transition-colors"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--heading-color)',
                  }}
                />

                {!replaceSearchTerm && query.trim() ? (
                  <span className="text-[11px] opacity-65">
                    {pick('跨文档替换需单个关键词或开启正则', 'Use a single term or regex to replace', '単一語または正規表現で置換')}
                  </span>
                ) : confirmReplaceAll ? (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11.5px] font-medium text-amber-600 dark:text-amber-400">
                      {pick(
                        `确认替换 ${searchOutput.results.length} 篇文档？`,
                        `Replace across ${searchOutput.results.length} docs?`,
                        `${searchOutput.results.length} 件を一括置換？`
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleReplaceInDocs(searchOutput.results.map((r) => r.doc))}
                      className="h-7 px-3 rounded-lg text-[11.5px] font-semibold cursor-pointer"
                      style={{
                        backgroundColor: 'var(--ui-cta-bg, var(--heading-color))',
                        color: 'var(--ui-cta-fg, var(--bg-color))',
                      }}
                    >
                      {pick('确认替换', 'Confirm', '確定')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReplaceAll(false)}
                      className="h-7 px-2.5 rounded-lg text-[11.5px] hover:bg-[var(--hover-bg)] cursor-pointer"
                    >
                      {pick('取消', 'Cancel', 'キャンセル')}
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={!canReplace || !activeRow}
                      onClick={() => {
                        if (activeRow) handleReplaceInDocs([activeRow.docResult.doc]);
                      }}
                      className="h-7 px-2.5 rounded-lg text-[11.5px] font-medium border cursor-pointer disabled:opacity-40 hover:bg-[var(--hover-bg)]"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--border-color)',
                      }}
                    >
                      {pick('替换所选文档', 'Replace Doc', '選択文書を置換')}
                    </button>
                    <button
                      type="button"
                      disabled={!canReplace}
                      onClick={() => setConfirmReplaceAll(true)}
                      className="h-7 px-3 rounded-lg text-[11.5px] font-semibold cursor-pointer disabled:opacity-40 transition-opacity hover:opacity-90"
                      style={{
                        backgroundColor: 'var(--ui-cta-bg, var(--heading-color))',
                        color: 'var(--ui-cta-fg, var(--bg-color))',
                      }}
                    >
                      {pick(
                        `全部替换 (${searchOutput.results.length} 篇)`,
                        `Replace All (${searchOutput.results.length})`,
                        `すべて置換 (${searchOutput.results.length})`
                      )}
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {/* 2. Scope, Folder, Tag & Sort Bar */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-5 py-2 border-b text-[11.5px]"
          style={{
            borderColor: 'var(--subtle-border-color)',
            backgroundColor: 'var(--ui-surface-subtle, var(--panel-bg-color))',
          }}
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {/* macOS-style Segmented Scope Control with sliding spring pill */}
            <div
              className="inline-flex items-center p-0.5 rounded-lg gap-0.5"
              style={{ backgroundColor: 'color-mix(in srgb, var(--border-color) 42%, transparent)' }}
            >
              {scopeOptions.map((opt) => {
                const active = scope === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setScope(opt.id)}
                    className="relative px-2.5 py-0.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors"
                    style={{
                      color: active ? 'var(--heading-color)' : 'var(--muted-text-color)',
                    }}
                  >
                    {active ? (
                      <motion.span
                        layoutId="search-scope-pill"
                        transition={SPRING_SNAPPY}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-md pointer-events-none"
                        style={{
                          backgroundColor: 'var(--bg-color)',
                          boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
                        }}
                      />
                    ) : null}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Folder Selector */}
            {folders.length > 0 ? (
              <label
                className="inline-flex items-center gap-1.5 h-6.5 px-2.5 rounded-lg border cursor-pointer transition-colors"
                style={{
                  borderColor: selectedFolder ? 'var(--heading-color)' : 'var(--subtle-border-color)',
                  backgroundColor: 'var(--bg-color)',
                  color: selectedFolder ? 'var(--heading-color)' : 'var(--muted-text-color)',
                }}
              >
                <FolderSimple size={12} weight="duotone" className="shrink-0 opacity-75" />
                <select
                  value={selectedFolder ?? ''}
                  onChange={(e) => setSelectedFolder(e.target.value || null)}
                  className="bg-transparent text-[11px] font-medium outline-none cursor-pointer max-w-[130px]"
                  style={{ color: 'inherit' }}
                  aria-label={pick('按目录筛选', 'Filter by folder', 'フォルダで絞り込み')}
                >
                  <option value="">{pick('全部目录', 'All Folders', '全フォルダ')}</option>
                  {folders.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            {/* Tag Selector */}
            {allTags.length > 0 ? (
              <label
                className="inline-flex items-center gap-1.5 h-6.5 px-2.5 rounded-lg border cursor-pointer transition-colors"
                style={{
                  borderColor: selectedTag ? 'var(--heading-color)' : 'var(--subtle-border-color)',
                  backgroundColor: 'var(--bg-color)',
                  color: selectedTag ? 'var(--heading-color)' : 'var(--muted-text-color)',
                }}
              >
                <Tag size={12} weight="duotone" className="shrink-0 opacity-75" />
                <select
                  value={selectedTag ?? ''}
                  onChange={(e) => setSelectedTag(e.target.value || null)}
                  className="bg-transparent text-[11px] font-medium outline-none cursor-pointer max-w-[120px]"
                  style={{ color: 'inherit' }}
                  aria-label={pick('按标签筛选', 'Filter by tag', 'タグで絞り込み')}
                >
                  <option value="">{pick('全部标签', 'All Tags', '全タグ')}</option>
                  {allTags.map((t) => (
                    <option key={t} value={t}>
                      #{t}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Sort Switcher with sliding spring pill */}
            <div className="inline-flex items-center gap-0.5">
              {sortOptions.map((opt) => {
                const active = sortBy === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSortBy(opt.id)}
                    className="relative px-2 py-0.5 rounded-md text-[11px] cursor-pointer transition-colors"
                    style={{
                      color: active ? 'var(--heading-color)' : 'var(--muted-text-color)',
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    {active ? (
                      <motion.span
                        layoutId="search-sort-pill"
                        transition={SPRING_SNAPPY}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-md pointer-events-none"
                        style={{
                          backgroundColor: 'var(--bg-color)',
                          boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
                        }}
                      />
                    ) : null}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {!isEmptyState && !searchOutput.regexError ? (
              <span
                className="tabular-nums text-[11px] px-2.5 py-0.5 rounded-full font-medium"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  color: 'var(--muted-text-color)',
                  border: '1px solid var(--subtle-border-color)',
                }}
              >
                {pick(
                  `${searchOutput.totalMatchedDocs} 篇 · ${searchOutput.totalMatches} 处`,
                  `${searchOutput.totalMatchedDocs} docs · ${searchOutput.totalMatches} hits`,
                  `${searchOutput.totalMatchedDocs} 件 · ${searchOutput.totalMatches} 箇所`
                )}
              </span>
            ) : null}
          </div>
        </div>

        {/* 3. Main Body */}
        {searchOutput.regexError ? (
          <div className="px-6 py-14 text-center text-xs text-rose-500 font-mono">
            {pick('正则表达式语法错误：', 'Invalid regex: ', '正規表現エラー: ')}
            {searchOutput.regexError}
          </div>
        ) : isEmptyState ? (
          <div className="max-h-[60vh] overflow-y-auto px-5 py-5 space-y-5">
            {history.length > 0 ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between px-0.5">
                  <span
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    <ClockCounterClockwise size={13} />
                    {pick('最近搜索', 'Recent Searches', '最近の検索')}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setHistory([]);
                      saveSearchHistory([]);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] opacity-60 hover:opacity-100 cursor-pointer"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    <Trash size={11} />
                    {pick('清空', 'Clear', 'クリア')}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {history.map((item) => (
                    <div
                      key={item}
                      className="inline-flex items-center rounded-full border text-[12px] overflow-hidden"
                      style={{
                        borderColor: 'var(--subtle-border-color)',
                        backgroundColor: 'var(--ui-surface-subtle, var(--panel-bg-color))',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setQuery(item);
                          inputRef.current?.focus();
                        }}
                        className="pl-3 pr-1.5 py-1 hover:bg-[var(--hover-bg)] cursor-pointer transition-colors max-w-[220px] truncate"
                      >
                        {item}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHistory((prev) => {
                            const next = prev.filter((x) => x !== item);
                            saveSearchHistory(next);
                            return next;
                          });
                        }}
                        className="pr-2.5 pl-1 py-1 opacity-45 hover:opacity-100 cursor-pointer"
                        aria-label="Remove history item"
                      >
                        <X size={10} weight="bold" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Quick Syntax Operator Chips */}
            <div className="space-y-2">
              <div
                className="inline-flex items-center gap-1.5 px-0.5 text-[11px] font-semibold tracking-wide"
                style={{ color: 'var(--muted-text-color)' }}
              >
                <Sparkle size={13} weight="duotone" />
                {pick('高级搜索语法（点击快速插入）', 'Search Operators (Click to Insert)', '高度な検索構文')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_OPERATORS.map((op) => (
                  <button
                    key={op.token}
                    type="button"
                    onClick={() => insertOperatorToken(op.token)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11.5px] cursor-pointer transition-colors hover:bg-[var(--hover-bg)]"
                    style={{
                      borderColor: 'var(--subtle-border-color)',
                      backgroundColor: 'var(--ui-surface-subtle, var(--panel-bg-color))',
                    }}
                  >
                    <code
                      className="font-mono font-semibold text-[11px]"
                      style={{ color: 'var(--heading-color)' }}
                    >
                      {isZh ? op.labelZh : op.labelEn}
                    </code>
                    <span className="opacity-60">{isZh ? op.descZh : op.descEn}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Recently Edited Documents */}
            {recentDocs.length > 0 ? (
              <div className="space-y-2">
                <div
                  className="px-0.5 text-[11px] font-semibold tracking-wide"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  {pick('最近编辑的文档', 'Recently Updated Documents', '最近更新したドキュメント')}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {recentDocs.map((doc, idx) => {
                    const isSelected = idx === selectedIdx;
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onMouseEnter={() => setSelectedIdx(idx)}
                        onClick={() => {
                          onClose();
                          onJumpToMatch(doc.id, 0, 0, 1);
                        }}
                        className="flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl border text-left cursor-pointer transition-all"
                        style={{
                          borderColor: isSelected
                            ? 'var(--border-color)'
                            : 'var(--subtle-border-color)',
                          backgroundColor: isSelected
                            ? 'var(--ui-surface-subtle, var(--hover-bg))'
                            : 'var(--bg-color)',
                        }}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText
                            size={15}
                            weight="duotone"
                            className="shrink-0 opacity-75"
                            style={{ color: 'var(--heading-color)' }}
                          />
                          <div className="min-w-0">
                            <div
                              className="text-[12.5px] font-medium truncate"
                              style={{ color: 'var(--heading-color)' }}
                            >
                              {doc.title.replace(/\.md$/i, '')}
                            </div>
                            {doc.folder ? (
                              <div
                                className="text-[10.5px] truncate opacity-60"
                                style={{ color: 'var(--muted-text-color)' }}
                              >
                                {doc.folder}
                              </div>
                            ) : null}
                          </div>
                        </div>
                        <span
                          className="text-[10.5px] shrink-0 opacity-55 tabular-nums"
                          style={{ color: 'var(--muted-text-color)' }}
                        >
                          {formatRelativeDate(doc.updatedAt, isZh)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : searchOutput.results.length === 0 ? (
          <div
            className="px-6 py-16 text-center text-xs space-y-2"
            style={{ color: 'var(--muted-text-color)' }}
          >
            <div className="text-[14px] font-medium" style={{ color: 'var(--heading-color)' }}>
              {pick(
                `未找到匹配「${query.trim() || selectedTag || selectedFolder || ''}」的内容`,
                'No matches found',
                '一致する内容はありません'
              )}
            </div>
            <div className="opacity-65">
              {pick(
                '可尝试减少关键词、切换搜索范围（如「全部」或「批注」），或取消目录/标签筛选。',
                'Try fewer terms, switching scope to "All", or clearing folder/tag filters.',
                'キーワードを減らすか、検索範囲やフィルタを解除してください。'
              )}
            </div>
          </div>
        ) : (
          <div className="flex h-[58vh] min-h-[360px] overflow-hidden">
            {/* Left Pane: Soft Grouped Document Cards (NO harsh black divide-y!) */}
            <div
              className="w-full md:w-[48%] overflow-y-auto px-3.5 py-3 space-y-3 md:border-r"
              style={{
                borderColor: 'var(--subtle-border-color)',
                backgroundColor: 'var(--ui-surface-subtle, var(--panel-bg-color))',
              }}
            >
              {searchOutput.results.map((res) => {
                const displayTitle = res.doc.title.replace(/\.md$/i, '');
                const isCurrent = res.doc.id === activeDocId;
                const isExpanded = expandedDocIds.has(res.doc.id);
                const visibleMatches = isExpanded ? res.allMatches : res.matches;
                const hiddenCount = Math.max(0, res.allMatches.length - visibleMatches.length);
                let prevHeadingKey = '';

                return (
                  <div
                    key={res.doc.id}
                    className="rounded-xl border overflow-hidden"
                    style={{
                      borderColor: 'var(--subtle-border-color)',
                      backgroundColor: 'var(--bg-color)',
                      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)',
                    }}
                  >
                    {/* Document Group Header */}
                    <div
                      className="flex items-center justify-between gap-2 px-3 py-2 border-b text-[12px]"
                      style={{
                        borderColor: 'var(--subtle-border-color)',
                      }}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <FileText
                          size={14}
                          weight="duotone"
                          className="shrink-0 opacity-75"
                          style={{ color: 'var(--heading-color)' }}
                        />
                        <span
                          className="font-semibold truncate"
                          style={{ color: 'var(--heading-color)' }}
                        >
                          {renderPlainHighlighted(displayTitle, res.titleHighlights, `t-${res.doc.id}`)}
                        </span>
                        {res.doc.folder ? (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded-md truncate max-w-[110px]"
                            style={{
                              backgroundColor: 'var(--ui-surface-subtle, var(--hover-bg))',
                              color: 'var(--muted-text-color)',
                            }}
                          >
                            {isSubpageFolder(res.doc.folder)
                              ? pick('概念卡', 'Concept', '概念')
                              : res.doc.folder}
                          </span>
                        ) : null}
                        {isCurrent ? (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded-md font-medium shrink-0"
                            style={{
                              backgroundColor: 'color-mix(in srgb, var(--accent-color) 12%, transparent)',
                              color: 'var(--accent-color)',
                            }}
                          >
                            {pick('当前', 'Current', '現在')}
                          </span>
                        ) : null}
                      </div>
                      <span
                        className="text-[10.5px] tabular-nums shrink-0 opacity-65"
                        style={{ color: 'var(--muted-text-color)' }}
                      >
                        {res.totalMatches > 0
                          ? pick(`${res.totalMatches} 处`, `${res.totalMatches}`, `${res.totalMatches}件`)
                          : pick('标题匹配', 'Title', 'タイトル')}
                      </span>
                    </div>

                    {/* Clean Soft Snippet Rows */}
                    <div className="p-1.5 space-y-0.5">
                      {visibleMatches.length === 0 ? (
                        (() => {
                          runningRowIndex += 1;
                          const rowIdx = runningRowIndex;
                          const isSelected = rowIdx === selectedIdx;
                          const row: FlatRow = {
                            key: `${res.doc.id}:title`,
                            docId: res.doc.id,
                            docTitle: displayTitle,
                            folder: res.doc.folder || '',
                            docResult: res,
                            match: null,
                          };
                          return (
                            <button
                              key={row.key}
                              ref={(el) => {
                                if (el) itemRefs.current.set(rowIdx, el);
                                else itemRefs.current.delete(rowIdx);
                              }}
                              type="button"
                              onMouseEnter={() => setSelectedIdx(rowIdx)}
                              onClick={() => activateRow(row)}
                              className="w-full px-2.5 py-2 rounded-lg text-left text-[12px] flex items-center justify-between gap-2 cursor-pointer transition-colors"
                              style={{
                                backgroundColor: isSelected
                                  ? 'var(--ui-surface-active, var(--active-item-bg))'
                                  : 'transparent',
                              }}
                            >
                              <span style={{ color: 'var(--muted-text-color)' }}>
                                {pick('点击打开文档', 'Open document', 'ドキュメントを開く')}
                              </span>
                            </button>
                          );
                        })()
                      ) : (
                        visibleMatches.map((m) => {
                          runningRowIndex += 1;
                          const rowIdx = runningRowIndex;
                          const isSelected = rowIdx === selectedIdx;
                          const headingKey = m.headingPath.join(' › ');
                          const showHeadingDivider =
                            headingKey.length > 0 && headingKey !== prevHeadingKey;
                          prevHeadingKey = headingKey;

                          const row: FlatRow = {
                            key: `${res.doc.id}:${m.from}:${m.to}:${m.line}`,
                            docId: res.doc.id,
                            docTitle: displayTitle,
                            folder: res.doc.folder || '',
                            docResult: res,
                            match: m,
                          };

                          return (
                            <React.Fragment key={row.key}>
                              {showHeadingDivider ? (
                                <div
                                  className="flex items-center gap-1 px-2.5 pt-1.5 pb-0.5 text-[10.5px] font-medium truncate"
                                  style={{ color: 'var(--muted-text-color)', opacity: 0.7 }}
                                >
                                  <Hash size={10} weight="bold" className="shrink-0 opacity-70" />
                                  <span className="truncate">{headingKey}</span>
                                </div>
                              ) : null}
                              <button
                                ref={(el) => {
                                  if (el) itemRefs.current.set(rowIdx, el);
                                  else itemRefs.current.delete(rowIdx);
                                }}
                                type="button"
                                onMouseEnter={() => setSelectedIdx(rowIdx)}
                                onClick={() => activateRow(row)}
                                className="relative w-full pl-3 pr-2.5 py-1.5 rounded-lg text-left text-[12.5px] flex items-baseline gap-2.5 cursor-pointer transition-colors"
                                style={{
                                  backgroundColor: isSelected
                                    ? 'var(--ui-surface-active, var(--hover-bg))'
                                    : 'transparent',
                                }}
                              >
                                {isSelected ? (
                                  <motion.span
                                    layoutId="search-active-row-bar"
                                    transition={SPRING_SNAPPY}
                                    className="absolute left-0.5 top-1.5 bottom-1.5 w-[2.5px] rounded-full"
                                    style={{ backgroundColor: 'var(--accent-color)' }}
                                    aria-hidden="true"
                                  />
                                ) : null}
                                <span
                                  className="text-[10.5px] font-mono tabular-nums shrink-0 w-8 text-right"
                                  style={{
                                    color: isSelected
                                      ? 'var(--heading-color)'
                                      : 'var(--muted-text-color)',
                                    opacity: isSelected ? 0.75 : 0.45,
                                  }}
                                >
                                  {m.isNoteMatch ? 'Note' : `L${m.line}`}
                                </span>
                                <FormattedSnippetRow
                                  prefix={m.prefix}
                                  match={m.match}
                                  suffix={m.suffix}
                                />
                              </button>
                            </React.Fragment>
                          );
                        })
                      )}

                      {hiddenCount > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDocIds((prev) => {
                              const next = new Set(prev);
                              next.add(res.doc.id);
                              return next;
                            })
                          }
                          className="w-full py-1.5 mt-0.5 rounded-lg text-center text-[11px] font-medium cursor-pointer hover:bg-[var(--hover-bg)] transition-colors"
                          style={{ color: 'var(--muted-text-color)' }}
                        >
                          {pick(
                            `展开剩余 ${hiddenCount} 处匹配`,
                            `Show ${hiddenCount} more matches`,
                            `残り ${hiddenCount} 件を表示`
                          )}
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Right Pane: Rich Formatted Markdown + KaTeX Live Context Preview */}
            <div
              className="hidden md:flex md:w-[52%] flex-col min-w-0 overflow-hidden"
              style={{ backgroundColor: 'var(--bg-color)' }}
            >
              {activeRow ? (
                <>
                  {/* Preview Header */}
                  <div
                    className="px-5 py-3.5 border-b space-y-1.5 shrink-0"
                    style={{ borderColor: 'var(--subtle-border-color)' }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div
                          className="text-[14.5px] font-semibold truncate"
                          style={{ color: 'var(--heading-color)' }}
                          title={activeRow.docTitle}
                        >
                          {renderPlainHighlighted(
                            activeRow.docTitle,
                            activeRow.docResult.titleHighlights,
                            'prev-title'
                          )}
                        </div>
                        <div
                          className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px]"
                          style={{ color: 'var(--muted-text-color)' }}
                        >
                          {activeRow.folder ? (
                            <span className="inline-flex items-center gap-1">
                              <FolderSimple size={11} weight="duotone" />
                              {activeRow.folder}
                            </span>
                          ) : null}
                          {activeRow.docResult.doc.updatedAt ? (
                            <span>
                              · {formatRelativeDate(activeRow.docResult.doc.updatedAt, isZh)}
                            </span>
                          ) : null}
                          {(activeRow.docResult.doc.tags ?? []).slice(0, 4).map((tag) => (
                            <span
                              key={tag}
                              className="px-1.5 py-0.2 rounded-md text-[10px]"
                              style={{ backgroundColor: 'var(--ui-surface-subtle, var(--hover-bg))' }}
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => activateRow(activeRow)}
                        className="h-7.5 px-3 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-opacity hover:opacity-88"
                        style={{
                          backgroundColor: 'var(--ui-cta-bg, var(--heading-color))',
                          color: 'var(--ui-cta-fg, var(--bg-color))',
                        }}
                      >
                        <span>{pick('跳转此处', 'Open', '開く')}</span>
                        <ArrowRight size={12} weight="bold" />
                      </button>
                    </div>

                    {activeRow.match && activeRow.match.headingPath.length > 0 ? (
                      <div
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium max-w-full"
                        style={{
                          backgroundColor: 'var(--ui-surface-subtle, var(--hover-bg))',
                          color: 'var(--muted-text-color)',
                        }}
                      >
                        <Hash size={10} weight="bold" className="shrink-0 opacity-70" />
                        <span className="truncate">
                          {activeRow.match.headingPath.join(' › ')}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {/* Surrounding Context Lines — Rendered Markdown + KaTeX with gentle crossfade */}
                  <div className="flex-1 overflow-y-auto px-4 py-3.5">
                    <motion.div
                      key={activeRow.key}
                      initial={{ opacity: 0, y: 3 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={EASE_CROSSFADE}
                    >
                      {activeRow.match && activeRow.match.contextLines.length > 0 ? (
                        <div className="space-y-1">
                          {activeRow.match.contextLines.map((cl) => (
                            <div
                              key={`${activeRow.key}-ctx-${cl.line}`}
                              onClick={() => activateRow(activeRow, cl.line)}
                              title={pick(`点击跳转到第 ${cl.line} 行`, `Jump to line ${cl.line}`, `${cl.line}行目へ移動`)}
                              className="relative flex items-start gap-3 px-3 py-1.5 rounded-lg cursor-pointer transition-colors hover:bg-[var(--hover-bg)]"
                              style={{
                                backgroundColor: cl.isMatchLine
                                  ? 'var(--ui-surface-active, var(--active-item-bg))'
                                  : undefined,
                              }}
                            >
                              {cl.isMatchLine ? (
                                <span
                                  className="absolute left-0.5 top-1.5 bottom-1.5 w-[2.5px] rounded-full"
                                  style={{ backgroundColor: 'var(--accent-color)' }}
                                  aria-hidden="true"
                                />
                              ) : null}
                              <span
                                className="w-7 text-right text-[10.5px] font-mono tabular-nums shrink-0 select-none pt-1"
                                style={{
                                  color: cl.isMatchLine
                                    ? 'var(--heading-color)'
                                    : 'var(--muted-text-color)',
                                  opacity: cl.isMatchLine ? 0.72 : 0.35,
                                }}
                              >
                                {cl.line}
                              </span>
                              <div
                                className="flex-1 min-w-0 text-[13px] break-words"
                                style={{
                                  color: cl.isMatchLine
                                    ? 'var(--heading-color)'
                                    : 'var(--text-color)',
                                  opacity: cl.isMatchLine ? 1 : 0.82,
                                }}
                              >
                                <FormattedPreviewLine
                                  text={cl.text}
                                  highlights={cl.highlights}
                                  isMatchLine={cl.isMatchLine}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div
                          className="px-3 py-2 text-[13px] whitespace-pre-wrap break-words opacity-80 leading-relaxed"
                          style={{ color: 'var(--text-color)' }}
                        >
                          {(activeRow.docResult.doc.content || '').slice(0, 600)}
                        </div>
                      )}
                    </motion.div>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        )}

        {/* 4. Footer Shortcut Hints */}
        <div
          className="flex items-center justify-between px-5 py-2.5 border-t text-[11px]"
          style={{
            borderColor: 'var(--subtle-border-color)',
            backgroundColor: 'var(--ui-surface-subtle, var(--panel-bg-color))',
            color: 'var(--muted-text-color)',
          }}
        >
          <div className="flex items-center gap-3.5">
            <span className="inline-flex items-center">
              <KbdCap>↑↓</KbdCap>
              {pick('选择预览', 'Preview', 'プレビュー')}
            </span>
            <span className="inline-flex items-center">
              <KbdCap>↵</KbdCap>
              {pick('直达匹配行', 'Jump', 'ジャンプ')}
            </span>
            <span className="inline-flex items-center">
              <KbdCap>Esc</KbdCap>
              {pick('关闭', 'Close', '閉じる')}
            </span>
          </div>
          <span className="opacity-60 font-mono text-[10.5px] hidden sm:inline">
            {pick(
              '多词 AND · "短语" · -排除 · tag: · in: · has: · 跨文档替换',
              'AND · "phrase" · -exclude · tag: · in: · has: · Replace',
              'AND · "フレーズ" · -除外 · 構文フィルタ · 一括置換'
            )}
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
};
