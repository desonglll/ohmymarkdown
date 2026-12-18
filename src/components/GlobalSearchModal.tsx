import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  type HighlightRange,
  type SearchMatchItem,
  type SearchScope,
  type SearchSortBy,
} from '@/utils/workspaceSearch';
import { isSubpageFolder } from '@/editor/subpages/subpageModel';

const SEARCH_HISTORY_KEY = 'ohmymarkdown-search-history-v1';
const MAX_HISTORY_ITEMS = 8;

function loadSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, MAX_HISTORY_ITEMS);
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

function renderHighlightedText(text: string, ranges: readonly HighlightRange[]): React.ReactNode {
  if (!text || ranges.length === 0) return text;
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i++) {
    const { start, end } = ranges[i];
    if (start > cursor) {
      nodes.push(text.slice(cursor, start));
    }
    nodes.push(
      <mark
        key={`${start}-${end}-${i}`}
        className="rounded px-0.5 font-semibold"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--highlight-bg) 88%, transparent)',
          color: 'var(--heading-color)',
        }}
      >
        {text.slice(start, end)}
      </mark>
    );
    cursor = end;
  }
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return nodes;
}

function formatRelativeDate(ts: number | undefined, isZh: boolean): string {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return isZh ? '刚刚' : 'just now';
  if (diff < 3_600_000) return isZh ? `${Math.floor(diff / 60_000)} 分钟前` : `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return isZh ? `${Math.floor(diff / 3_600_000)} 小时前` : `${Math.floor(diff / 3_600_000)}h ago`;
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

  // Hydrate initialQuery when modal opens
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

  const searchOutput = useMemo(
    () =>
      searchWorkspaceDocuments(documents, query, {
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
      }),
    [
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
    ]
  );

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

  // Replace is supported cleanly when there is a single literal term or a regex expression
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

  const activateRow = (row: FlatRow) => {
    recordHistory(query);
    onClose();
    if (row.match && !row.match.isNoteMatch) {
      onJumpToMatch(row.docId, row.match.from, row.match.to, row.match.line);
    } else {
      onJumpToMatch(row.docId, 0, 0, 1);
    }
  };

  const insertOperatorToken = (token: string) => {
    setQuery((prev) => {
      if (token === '""') {
        const prefix = prev && !prev.endsWith(' ') ? `${prev} ` : prev;
        return `${prefix}""`;
      }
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
    } else if (e.key === 'Enter' && !(e.target instanceof HTMLInputElement && e.target !== inputRef.current) && flatRows[selectedIdx]) {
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
        showCloseButton={false}
        onKeyDown={handleKeyDown}
        className="max-w-5xl w-[95vw] p-0 gap-0 overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--panel-bg-color)',
          borderColor: 'var(--border-color)',
          color: 'var(--text-color)',
        }}
      >
        <DialogTitle className="sr-only">
          {pick('全局全文搜索', 'Search in Workspace', 'ワークスペース全文検索')}
        </DialogTitle>

        {/* 1. Search Input Header */}
        <div
          className="flex items-center gap-2 px-4 py-3 border-b"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          {onReplaceInDocuments ? (
            <button
              type="button"
              onClick={() => setReplaceOpen((v) => !v)}
              title={pick('展开/收起跨文档替换', 'Toggle Replace in Workspace', '置換を開く/閉じる')}
              className="w-6 h-6 rounded-md inline-flex items-center justify-center hover:bg-[var(--hover-bg)] cursor-pointer shrink-0 transition-colors"
              style={{ color: replaceOpen ? 'var(--accent-color)' : 'var(--muted-text-color)' }}
            >
              {replaceOpen ? <CaretDown size={13} weight="bold" /> : <CaretRight size={13} weight="bold" />}
            </button>
          ) : null}

          <MagnifyingGlass
            size={18}
            weight="bold"
            className="shrink-0 opacity-75"
            style={{ color: 'var(--accent-color)' }}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={pick(
              '多词空格 AND · "精确短语" · -排除 · tag:标签 · in:heading · has:todo…',
              'Multi-word AND · "exact phrase" · -exclude · tag:name · in:heading · has:todo…',
              '複数キーワード · "フレーズ" · -除外 · tag:タグ · in:heading…'
            )}
            className="flex-1 min-w-0 bg-transparent text-[14px] outline-none"
            style={{ color: 'var(--heading-color)' }}
          />

          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="p-1 rounded-md opacity-60 hover:opacity-100 hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
              aria-label="Clear search"
            >
              <X size={14} weight="bold" />
            </button>
          ) : null}

          {/* Case Sensitive Toggle */}
          <button
            type="button"
            onClick={() => setCaseSensitive((v) => !v)}
            title={pick('区分大小写', 'Match Case', '大文字/小文字を区別')}
            className="h-7 px-2 rounded-lg text-[11.5px] font-medium border flex items-center cursor-pointer transition-colors shrink-0"
            style={{
              backgroundColor: caseSensitive ? 'var(--active-item-bg)' : 'transparent',
              borderColor: caseSensitive ? 'var(--accent-color)' : 'var(--border-color)',
              color: caseSensitive ? 'var(--accent-color)' : 'var(--muted-text-color)',
            }}
          >
            <TextAa size={14} weight="bold" />
          </button>

          {/* Whole Word Toggle */}
          <button
            type="button"
            onClick={() => setWholeWord((v) => !v)}
            disabled={regexMode}
            title={pick('全词匹配（英文/数字词边界）', 'Match Whole Word', '単語単位で一致')}
            className="h-7 px-2 rounded-lg text-[11px] font-mono font-semibold border cursor-pointer transition-colors shrink-0 disabled:opacity-40"
            style={{
              backgroundColor: wholeWord && !regexMode ? 'var(--active-item-bg)' : 'transparent',
              borderColor: wholeWord && !regexMode ? 'var(--accent-color)' : 'var(--border-color)',
              color: wholeWord && !regexMode ? 'var(--accent-color)' : 'var(--muted-text-color)',
            }}
          >
            \b
          </button>

          {/* Regex Toggle */}
          <button
            type="button"
            onClick={() => setRegexMode((v) => !v)}
            title={pick('使用正则表达式', 'Use Regular Expression', '正規表現を使用')}
            className="h-7 px-2 rounded-lg text-[11.5px] font-mono font-semibold border cursor-pointer transition-colors shrink-0"
            style={{
              backgroundColor: regexMode ? 'var(--active-item-bg)' : 'transparent',
              borderColor: regexMode ? 'var(--accent-color)' : 'var(--border-color)',
              color: regexMode ? 'var(--accent-color)' : 'var(--muted-text-color)',
            }}
          >
            .*
          </button>
        </div>

        {/* 1b. Collapsible Workspace Replace Bar */}
        {replaceOpen && onReplaceInDocuments ? (
          <div
            className="flex flex-wrap items-center gap-2 px-4 py-2 border-b text-[12px]"
            style={{
              borderColor: 'var(--subtle-border-color)',
              backgroundColor: 'color-mix(in srgb, var(--bg-color) 60%, transparent)',
            }}
          >
            <ArrowsLeftRight size={15} className="shrink-0 opacity-65 ml-1" />
            <input
              type="text"
              value={replaceValue}
              onChange={(e) => setReplaceValue(e.target.value)}
              placeholder={pick(
                '输入替换文本（正则模式支持 $1, $2 捕获组）…',
                'Replace with… (supports $1, $2 in regex mode)',
                '置換後のテキスト…'
              )}
              className="flex-1 min-w-[180px] h-7 px-2.5 rounded-lg border bg-transparent text-[12.5px] outline-none focus:border-[var(--accent-color)]"
              style={{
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
                  className="h-7 px-2.5 rounded-lg text-[11.5px] font-semibold text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-color)' }}
                >
                  {pick('确认替换', 'Confirm', '確定')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReplaceAll(false)}
                  className="h-7 px-2 rounded-lg text-[11.5px] hover:bg-[var(--hover-bg)] cursor-pointer"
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
                  style={{ borderColor: 'var(--border-color)' }}
                >
                  {pick('替换所选文档', 'Replace Doc', '選択文書を置換')}
                </button>
                <button
                  type="button"
                  disabled={!canReplace}
                  onClick={() => setConfirmReplaceAll(true)}
                  className="h-7 px-2.5 rounded-lg text-[11.5px] font-semibold text-white cursor-pointer disabled:opacity-40"
                  style={{ backgroundColor: 'var(--accent-color)' }}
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
        ) : null}

        {/* 2. Scope, Folder, Tag & Sort Bar */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b text-[11.5px]"
          style={{
            borderColor: 'var(--subtle-border-color)',
            backgroundColor: 'color-mix(in srgb, var(--bg-color) 45%, transparent)',
          }}
        >
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {/* Scope Segmented Pills */}
            <div
              className="inline-flex items-center p-0.5 rounded-lg border"
              style={{ borderColor: 'var(--subtle-border-color)' }}
            >
              {scopeOptions.map((opt) => {
                const active = scope === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setScope(opt.id)}
                    className="px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--active-item-bg)' : 'transparent',
                      color: active ? 'var(--accent-color)' : 'var(--muted-text-color)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Folder Dropdown (supports unlimited nested folders cleanly) */}
            {folders.length > 0 ? (
              <label
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border cursor-pointer"
                style={{
                  borderColor: selectedFolder ? 'var(--accent-color)' : 'var(--subtle-border-color)',
                  backgroundColor: selectedFolder ? 'var(--active-item-bg)' : 'transparent',
                  color: selectedFolder ? 'var(--accent-color)' : 'var(--muted-text-color)',
                }}
              >
                <FolderSimple size={12} weight="duotone" className="shrink-0" />
                <select
                  value={selectedFolder ?? ''}
                  onChange={(e) => setSelectedFolder(e.target.value || null)}
                  className="bg-transparent text-[11px] outline-none cursor-pointer max-w-[130px]"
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

            {/* Tag Dropdown */}
            {allTags.length > 0 ? (
              <label
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border cursor-pointer"
                style={{
                  borderColor: selectedTag ? 'var(--accent-color)' : 'var(--subtle-border-color)',
                  backgroundColor: selectedTag ? 'var(--active-item-bg)' : 'transparent',
                  color: selectedTag ? 'var(--accent-color)' : 'var(--muted-text-color)',
                }}
              >
                <Tag size={12} weight="duotone" className="shrink-0" />
                <select
                  value={selectedTag ?? ''}
                  onChange={(e) => setSelectedTag(e.target.value || null)}
                  className="bg-transparent text-[11px] outline-none cursor-pointer max-w-[120px]"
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
            {/* Sort Switcher */}
            <div className="inline-flex items-center gap-0.5">
              {sortOptions.map((opt) => {
                const active = sortBy === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSortBy(opt.id)}
                    className="px-1.5 py-0.5 rounded text-[11px] cursor-pointer transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--hover-bg)' : 'transparent',
                      color: active ? 'var(--heading-color)' : 'var(--muted-text-color)',
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {!isEmptyState && !searchOutput.regexError ? (
              <span
                className="tabular-nums text-[11px] px-2 py-0.5 rounded-full font-medium"
                style={{
                  backgroundColor: 'var(--hover-bg)',
                  color: 'var(--heading-color)',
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

        {/* 3. Main Body: Empty Discovery Home OR Split Results + Live Context Preview */}
        {searchOutput.regexError ? (
          <div className="px-6 py-12 text-center text-xs text-rose-500 font-mono">
            {pick('正则表达式语法错误：', 'Invalid regex: ', '正規表現エラー: ')}
            {searchOutput.regexError}
          </div>
        ) : isEmptyState ? (
          <div className="max-h-[62vh] overflow-y-auto px-4 py-4 space-y-5">
            {/* Recent Searches */}
            {history.length > 0 ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide"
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
                    className="inline-flex items-center gap-1 text-[11px] opacity-65 hover:opacity-100 cursor-pointer"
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
                        backgroundColor: 'color-mix(in srgb, var(--bg-color) 70%, transparent)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setQuery(item);
                          inputRef.current?.focus();
                        }}
                        className="pl-2.5 pr-1.5 py-1 hover:bg-[var(--hover-bg)] cursor-pointer transition-colors max-w-[220px] truncate"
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
                        className="pr-2 pl-1 py-1 opacity-45 hover:opacity-100 cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide"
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
                      backgroundColor: 'color-mix(in srgb, var(--bg-color) 65%, transparent)',
                    }}
                  >
                    <code
                      className="font-mono font-semibold text-[11px]"
                      style={{ color: 'var(--accent-color)' }}
                    >
                      {isZh ? op.labelZh : op.labelEn}
                    </code>
                    <span className="opacity-65">{isZh ? op.descZh : op.descEn}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Recently Edited Documents */}
            {recentDocs.length > 0 ? (
              <div className="space-y-1.5">
                <div
                  className="px-1 text-[11px] font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  {pick('最近编辑的文档', 'Recently Updated Documents', '最近更新したドキュメント')}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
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
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-left cursor-pointer transition-colors"
                        style={{
                          borderColor: isSelected
                            ? 'var(--accent-color)'
                            : 'var(--subtle-border-color)',
                          backgroundColor: isSelected
                            ? 'var(--active-item-bg)'
                            : 'color-mix(in srgb, var(--bg-color) 55%, transparent)',
                        }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText
                            size={14}
                            weight="duotone"
                            className="shrink-0"
                            style={{ color: 'var(--accent-color)' }}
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
                                className="text-[10.5px] truncate opacity-65"
                                style={{ color: 'var(--muted-text-color)' }}
                              >
                                {doc.folder}
                              </div>
                            ) : null}
                          </div>
                        </div>
                        <span
                          className="text-[10.5px] shrink-0 opacity-60 tabular-nums"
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
            className="px-6 py-14 text-center text-xs space-y-2"
            style={{ color: 'var(--muted-text-color)' }}
          >
            <div className="text-[13.5px] font-medium" style={{ color: 'var(--heading-color)' }}>
              {pick(
                `未找到匹配「${query.trim() || selectedTag || selectedFolder || ''}」的内容`,
                `No matches found`,
                `一致する内容はありません`
              )}
            </div>
            <div className="opacity-70">
              {pick(
                '可尝试减少关键词、切换搜索范围（如「全部」或「批注」），或取消目录/标签筛选。',
                'Try fewer terms, switching scope to "All", or clearing folder/tag filters.',
                'キーワードを減らすか、検索範囲やフィルタを解除してください。'
              )}
            </div>
          </div>
        ) : (
          <div className="flex h-[58vh] min-h-[340px] overflow-hidden">
            {/* Left Pane: Grouped Results List */}
            <div
              className="w-full md:w-[54%] overflow-y-auto px-2.5 py-2.5 space-y-2 md:border-r"
              style={{ borderColor: 'var(--subtle-border-color)' }}
            >
              {searchOutput.results.map((res) => {
                const displayTitle = res.doc.title.replace(/\.md$/i, '');
                const isCurrent = res.doc.id === activeDocId;
                const isExpanded = expandedDocIds.has(res.doc.id);
                const visibleMatches = isExpanded ? res.allMatches : res.matches;
                const hiddenCount = Math.max(0, res.allMatches.length - visibleMatches.length);

                return (
                  <div
                    key={res.doc.id}
                    className="rounded-xl border overflow-hidden"
                    style={{
                      borderColor: 'var(--subtle-border-color)',
                      backgroundColor: 'color-mix(in srgb, var(--bg-color) 65%, transparent)',
                    }}
                  >
                    {/* Document Group Header */}
                    <div
                      className="flex items-center justify-between gap-2 px-3 py-1.5 border-b text-[12px]"
                      style={{
                        borderColor: 'var(--subtle-border-color)',
                        backgroundColor:
                          'color-mix(in srgb, var(--panel-bg-color) 82%, transparent)',
                      }}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <FileText
                          size={14}
                          weight="duotone"
                          className="shrink-0"
                          style={{ color: 'var(--accent-color)' }}
                        />
                        <span
                          className="font-semibold truncate"
                          style={{ color: 'var(--heading-color)' }}
                        >
                          {renderHighlightedText(displayTitle, res.titleHighlights)}
                        </span>
                        {res.doc.folder ? (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded truncate max-w-[110px]"
                            style={{
                              backgroundColor: isSubpageFolder(res.doc.folder)
                                ? 'color-mix(in srgb, var(--accent-color) 12%, transparent)'
                                : 'var(--hover-bg)',
                              color: isSubpageFolder(res.doc.folder)
                                ? 'var(--accent-color)'
                                : 'var(--muted-text-color)',
                            }}
                          >
                            {isSubpageFolder(res.doc.folder)
                              ? pick('概念卡', 'Concept', '概念')
                              : res.doc.folder}
                          </span>
                        ) : null}
                        {isCurrent ? (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0"
                            style={{
                              backgroundColor: 'var(--active-item-bg)',
                              color: 'var(--accent-color)',
                            }}
                          >
                            {pick('当前', 'Current', '現在')}
                          </span>
                        ) : null}
                      </div>
                      <span
                        className="text-[10.5px] tabular-nums shrink-0"
                        style={{ color: 'var(--muted-text-color)' }}
                      >
                        {res.totalMatches > 0
                          ? pick(`${res.totalMatches} 处`, `${res.totalMatches}`, `${res.totalMatches}件`)
                          : pick('标题匹配', 'Title', 'タイトル')}
                      </span>
                    </div>

                    {/* Snippet Rows */}
                    <div
                      className="divide-y"
                      style={{ borderColor: 'var(--subtle-border-color)' }}
                    >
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
                              className="w-full px-3 py-2 text-left text-[12px] flex items-center justify-between gap-2 cursor-pointer transition-colors"
                              style={{
                                backgroundColor: isSelected
                                  ? 'var(--active-item-bg)'
                                  : undefined,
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
                          const row: FlatRow = {
                            key: `${res.doc.id}:${m.from}:${m.to}:${m.line}`,
                            docId: res.doc.id,
                            docTitle: displayTitle,
                            folder: res.doc.folder || '',
                            docResult: res,
                            match: m,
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
                              className="w-full px-3 py-1.5 text-left text-[12px] flex flex-col gap-0.5 cursor-pointer transition-colors"
                              style={{
                                backgroundColor: isSelected
                                  ? 'var(--active-item-bg)'
                                  : undefined,
                              }}
                            >
                              {m.headingPath.length > 0 ? (
                                <div
                                  className="flex items-center gap-1 pl-11 text-[10px] truncate opacity-60"
                                  style={{ color: 'var(--muted-text-color)' }}
                                >
                                  <Hash size={9} weight="bold" className="shrink-0" />
                                  <span className="truncate">{m.headingPath.join(' › ')}</span>
                                </div>
                              ) : null}
                              <div className="flex items-baseline gap-2.5 min-w-0">
                                <span
                                  className="text-[10.5px] font-mono tabular-nums shrink-0 w-9 text-right opacity-55"
                                  style={{ color: 'var(--muted-text-color)' }}
                                >
                                  {m.isNoteMatch ? 'Note' : `L${m.line}`}
                                </span>
                                <span className="flex-1 min-w-0 truncate leading-relaxed">
                                  <span className="opacity-75">{m.prefix}</span>
                                  <mark
                                    className="rounded px-0.5 font-semibold"
                                    style={{
                                      backgroundColor:
                                        'color-mix(in srgb, var(--highlight-bg) 85%, transparent)',
                                      color: 'var(--heading-color)',
                                    }}
                                  >
                                    {m.match}
                                  </mark>
                                  <span className="opacity-75">{m.suffix}</span>
                                </span>
                              </div>
                            </button>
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
                          className="w-full px-3 py-1.5 text-center text-[11px] font-medium cursor-pointer hover:bg-[var(--hover-bg)] transition-colors"
                          style={{ color: 'var(--accent-color)' }}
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

            {/* Right Pane: Live Context Preview */}
            <div
              className="hidden md:flex md:w-[46%] flex-col min-w-0 overflow-hidden"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--bg-color) 78%, transparent)',
              }}
            >
              {activeRow ? (
                <>
                  {/* Preview Header */}
                  <div
                    className="px-4 py-3 border-b space-y-1.5 shrink-0"
                    style={{ borderColor: 'var(--subtle-border-color)' }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div
                          className="text-[13.5px] font-semibold truncate"
                          style={{ color: 'var(--heading-color)' }}
                          title={activeRow.docTitle}
                        >
                          {renderHighlightedText(
                            activeRow.docTitle,
                            activeRow.docResult.titleHighlights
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
                              className="px-1.5 py-0.2 rounded text-[10px]"
                              style={{ backgroundColor: 'var(--hover-bg)' }}
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => activateRow(activeRow)}
                        className="h-7 px-2.5 rounded-lg text-[11.5px] font-semibold text-white inline-flex items-center gap-1 shrink-0 cursor-pointer hover:opacity-90"
                        style={{ backgroundColor: 'var(--accent-color)' }}
                      >
                        <span>{pick('跳转', 'Open', '開く')}</span>
                        <ArrowRight size={12} weight="bold" />
                      </button>
                    </div>

                    {activeRow.match && activeRow.match.headingPath.length > 0 ? (
                      <div
                        className="flex items-center gap-1 text-[11px] truncate pt-0.5"
                        style={{ color: 'var(--accent-color)' }}
                      >
                        <Hash size={11} weight="bold" className="shrink-0" />
                        <span className="truncate">
                          {activeRow.match.headingPath.join(' › ')}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {/* Surrounding Context Lines */}
                  <div className="flex-1 overflow-y-auto px-3 py-3 font-mono text-[12px] leading-relaxed">
                    {activeRow.match && activeRow.match.contextLines.length > 0 ? (
                      <div className="space-y-0.5">
                        {activeRow.match.contextLines.map((cl) => (
                          <div
                            key={`${activeRow.key}-ctx-${cl.line}`}
                            className="flex items-start gap-2.5 px-2 py-0.5 rounded-md"
                            style={{
                              backgroundColor: cl.isMatchLine
                                ? 'var(--active-item-bg)'
                                : 'transparent',
                            }}
                          >
                            <span
                              className="w-8 text-right text-[10.5px] tabular-nums shrink-0 select-none pt-0.5"
                              style={{
                                color: cl.isMatchLine
                                  ? 'var(--accent-color)'
                                  : 'var(--muted-text-color)',
                                opacity: cl.isMatchLine ? 1 : 0.45,
                              }}
                            >
                              {cl.line}
                            </span>
                            <span
                              className="flex-1 min-w-0 whitespace-pre-wrap break-words font-sans text-[12.5px]"
                              style={{
                                color: cl.isMatchLine
                                  ? 'var(--heading-color)'
                                  : 'var(--text-color)',
                                opacity: cl.isMatchLine ? 1 : 0.78,
                              }}
                            >
                              {cl.text
                                ? renderHighlightedText(cl.text, cl.highlights)
                                : '\u00A0'}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div
                        className="px-2 py-2 font-sans text-[12.5px] whitespace-pre-wrap break-words opacity-80 leading-relaxed"
                        style={{ color: 'var(--text-color)' }}
                      >
                        {(activeRow.docResult.doc.content || '').slice(0, 600)}
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        )}

        {/* 4. Footer Shortcut Hints */}
        <div
          className="flex items-center justify-between px-4 py-2 border-t text-[11px]"
          style={{
            borderColor: 'var(--subtle-border-color)',
            color: 'var(--muted-text-color)',
          }}
        >
          <div className="flex items-center gap-3">
            <span>
              <kbd className="px-1.5 py-0.5 rounded border text-[10px] font-mono mr-1">↑↓</kbd>
              {pick('选择预览', 'Preview', 'プレビュー')}
            </span>
            <span>
              <kbd className="px-1.5 py-0.5 rounded border text-[10px] font-mono mr-1">↵</kbd>
              {pick('直达匹配行', 'Jump', 'ジャンプ')}
            </span>
            <span>
              <kbd className="px-1.5 py-0.5 rounded border text-[10px] font-mono mr-1">Esc</kbd>
              {pick('关闭', 'Close', '閉じる')}
            </span>
          </div>
          <span className="opacity-70 font-mono hidden sm:inline">
            {pick(
              '支持多词 AND · "短语" · -排除 · tag: · in: · has: · 跨文档替换',
              'AND · "phrase" · -exclude · tag: · in: · has: · Replace',
              'AND · "フレーズ" · -除外 · 構文フィルタ · 一括置換'
            )}
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
};
