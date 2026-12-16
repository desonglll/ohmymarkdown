import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  FolderSimple,
  MagnifyingGlass,
  TextAa,
  X,
} from '@phosphor-icons/react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/components/ui';
import type { MarkdownDocument } from '@/types';
import { useI18n } from '@/i18n';
import {
  searchWorkspaceDocuments,
  type SearchMatchItem,
} from '@/utils/workspaceSearch';
import { isSubpageFolder } from '@/editor/subpages/subpageModel';

export interface GlobalSearchModalProps {
  open: boolean;
  documents: readonly MarkdownDocument[];
  folders: readonly string[];
  activeDocId: string;
  onClose: () => void;
  onJumpToMatch: (docId: string, from: number, to: number, line: number) => void;
}

interface FlatRow {
  key: string;
  docId: string;
  docTitle: string;
  folder: string;
  match: SearchMatchItem | null;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  documents,
  folders,
  activeDocId,
  onClose,
  onJumpToMatch,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regexMode, setRegexMode] = useState(false);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
    return () => clearTimeout(t);
  }, [open]);

  const searchOutput = useMemo(
    () =>
      searchWorkspaceDocuments(documents, query, {
        caseSensitive,
        regex: regexMode,
        folder: selectedFolder,
        maxMatchesPerDoc: 6,
        maxTotalResults: 50,
      }),
    [documents, query, caseSensitive, regexMode, selectedFolder]
  );

  const flatRows = useMemo<FlatRow[]>(() => {
    const rows: FlatRow[] = [];
    for (const res of searchOutput.results) {
      if (res.matches.length === 0) {
        rows.push({
          key: `${res.doc.id}:title`,
          docId: res.doc.id,
          docTitle: res.doc.title.replace(/\.md$/i, ''),
          folder: res.doc.folder || '',
          match: null,
        });
      } else {
        for (const m of res.matches) {
          rows.push({
            key: `${res.doc.id}:${m.from}:${m.to}`,
            docId: res.doc.id,
            docTitle: res.doc.title.replace(/\.md$/i, ''),
            folder: res.doc.folder || '',
            match: m,
          });
        }
      }
    }
    return rows;
  }, [searchOutput.results]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query, caseSensitive, regexMode, selectedFolder]);

  useEffect(() => {
    const el = itemRefs.current.get(selectedIdx);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIdx]);

  const activateRow = (row: FlatRow) => {
    onClose();
    if (row.match) {
      onJumpToMatch(row.docId, row.match.from, row.match.to, row.match.line);
    } else {
      onJumpToMatch(row.docId, 0, 0, 1);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => (flatRows.length > 0 ? (i + 1) % flatRows.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) =>
        flatRows.length > 0 ? (i - 1 + flatRows.length) % flatRows.length : 0
      );
    } else if (e.key === 'Enter' && flatRows[selectedIdx]) {
      e.preventDefault();
      activateRow(flatRows[selectedIdx]);
    }
  };

  let runningRowIndex = -1;

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        onKeyDown={handleKeyDown}
        className="max-w-2xl w-[94vw] p-0 gap-0 overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--panel-bg-color)',
          borderColor: 'var(--border-color)',
          color: 'var(--text-color)',
        }}
      >
        <DialogTitle className="sr-only">
          {pick('全局全文搜索', 'Search in Workspace', 'ワークスペース全文検索')}
        </DialogTitle>

        {/* Search Input Header */}
        <div
          className="flex items-center gap-2.5 px-4 py-3 border-b"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          <MagnifyingGlass
            size={18}
            weight="bold"
            className="shrink-0 opacity-65"
            style={{ color: 'var(--accent-color)' }}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={pick(
              '搜索所有文档的标题与正文内容…',
              'Search text across all Markdown documents…',
              'すべてのドキュメントの本文を検索…'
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
              className="p-1 rounded-md opacity-60 hover:opacity-100 hover:bg-[var(--hover-bg)] cursor-pointer"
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
            className="h-7 px-2 rounded-lg text-[11.5px] font-medium border flex items-center gap-1 cursor-pointer transition-colors"
            style={{
              backgroundColor: caseSensitive ? 'var(--active-item-bg)' : 'transparent',
              borderColor: caseSensitive ? 'var(--accent-color)' : 'var(--border-color)',
              color: caseSensitive ? 'var(--accent-color)' : 'var(--muted-text-color)',
            }}
          >
            <TextAa size={14} weight="bold" />
          </button>

          {/* Regex Toggle */}
          <button
            type="button"
            onClick={() => setRegexMode((v) => !v)}
            title={pick('使用正则表达式', 'Use Regular Expression', '正規表現を使用')}
            className="h-7 px-2 rounded-lg text-[11.5px] font-mono font-semibold border cursor-pointer transition-colors"
            style={{
              backgroundColor: regexMode ? 'var(--active-item-bg)' : 'transparent',
              borderColor: regexMode ? 'var(--accent-color)' : 'var(--border-color)',
              color: regexMode ? 'var(--accent-color)' : 'var(--muted-text-color)',
            }}
          >
            .*
          </button>
        </div>

        {/* Folder Filter Bar + Live Match Stats */}
        <div
          className="flex items-center justify-between gap-2 px-4 py-2 border-b text-[11.5px] overflow-x-auto no-scrollbar"
          style={{
            borderColor: 'var(--subtle-border-color)',
            backgroundColor: 'color-mix(in srgb, var(--bg-color) 45%, transparent)',
          }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setSelectedFolder(null)}
              className="px-2 py-0.5 rounded-md font-medium shrink-0 cursor-pointer transition-colors"
              style={{
                backgroundColor:
                  selectedFolder === null ? 'var(--active-item-bg)' : 'transparent',
                color:
                  selectedFolder === null
                    ? 'var(--accent-color)'
                    : 'var(--muted-text-color)',
              }}
            >
              {pick('全部目录', 'All Folders', 'すべて')}
            </button>
            {folders.slice(0, 8).map((folder) => {
              const active = selectedFolder === folder;
              return (
                <button
                  key={folder}
                  type="button"
                  onClick={() => setSelectedFolder(active ? null : folder)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md shrink-0 cursor-pointer transition-colors hover:bg-[var(--hover-bg)]"
                  style={{
                    backgroundColor: active ? 'var(--active-item-bg)' : undefined,
                    color: active ? 'var(--accent-color)' : 'var(--muted-text-color)',
                  }}
                >
                  <FolderSimple size={12} weight="duotone" />
                  <span className="max-w-[120px] truncate">{folder}</span>
                </button>
              );
            })}
          </div>

          {query.trim() && !searchOutput.regexError ? (
            <span
              className="shrink-0 tabular-nums opacity-75"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {pick(
                `${searchOutput.totalMatchedDocs} 篇文档 · ${searchOutput.totalMatches} 处匹配`,
                `${searchOutput.totalMatchedDocs} docs · ${searchOutput.totalMatches} matches`,
                `${searchOutput.totalMatchedDocs} 件 · ${searchOutput.totalMatches} 箇所`
              )}
            </span>
          ) : null}
        </div>

        {/* Results List */}
        <div className="max-h-[58vh] overflow-y-auto px-2 py-2 space-y-2">
          {searchOutput.regexError ? (
            <div className="px-3 py-6 text-center text-xs text-rose-500 font-mono">
              {pick('正则表达式语法错误：', 'Invalid regex: ', '正規表現エラー: ')}
              {searchOutput.regexError}
            </div>
          ) : !query.trim() ? (
            <div
              className="px-4 py-10 text-center text-xs space-y-1.5"
              style={{ color: 'var(--muted-text-color)' }}
            >
              <p className="font-medium text-[13px]" style={{ color: 'var(--text-color)' }}>
                {pick(
                  '跨文档实时全文检索',
                  'Instant Full-Text Workspace Search',
                  'ワークスペース横断全文検索'
                )}
              </p>
              <p className="opacity-75">
                {pick(
                  '支持中英文关键词、正则表达式与目录筛选；按 ↑↓ 选择，Enter 直达匹配行。',
                  'Supports plain text, regex, case sensitivity, and folder filtering. Use ↑↓ and Enter to jump.',
                  'キーワード・正規表現・フォルダ絞り込みに対応。↑↓ と Enter で該当行へ移動します。'
                )}
              </p>
            </div>
          ) : searchOutput.results.length === 0 ? (
            <div
              className="px-4 py-10 text-center text-xs"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {pick(
                `未找到包含「${query.trim()}」的内容`,
                `No matches found for "${query.trim()}"`,
                `「${query.trim()}」に一致する内容はありません`
              )}
            </div>
          ) : (
            searchOutput.results.map((res) => {
              const displayTitle = res.doc.title.replace(/\.md$/i, '');
              const isCurrent = res.doc.id === activeDocId;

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
                      backgroundColor: 'color-mix(in srgb, var(--panel-bg-color) 80%, transparent)',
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
                        {displayTitle}
                      </span>
                      {res.doc.folder ? (
                        <span
                          className="text-[10.5px] px-1.5 py-0.5 rounded truncate max-w-[140px]"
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
                          className="text-[10px] px-1.5 py-0.5 rounded font-medium"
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
                  <div className="divide-y" style={{ borderColor: 'var(--subtle-border-color)' }}>
                    {res.matches.length === 0 ? (
                      (() => {
                        runningRowIndex += 1;
                        const rowIdx = runningRowIndex;
                        const isSelected = rowIdx === selectedIdx;
                        const row: FlatRow = {
                          key: `${res.doc.id}:title`,
                          docId: res.doc.id,
                          docTitle: displayTitle,
                          folder: res.doc.folder || '',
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
                              backgroundColor: isSelected ? 'var(--active-item-bg)' : undefined,
                            }}
                          >
                            <span style={{ color: 'var(--muted-text-color)' }}>
                              {pick('点击打开文档', 'Open document', 'ドキュメントを開く')}
                            </span>
                          </button>
                        );
                      })()
                    ) : (
                      res.matches.map((m) => {
                        runningRowIndex += 1;
                        const rowIdx = runningRowIndex;
                        const isSelected = rowIdx === selectedIdx;
                        const row: FlatRow = {
                          key: `${res.doc.id}:${m.from}:${m.to}`,
                          docId: res.doc.id,
                          docTitle: displayTitle,
                          folder: res.doc.folder || '',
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
                            className="w-full px-3 py-1.5 text-left text-[12px] flex items-baseline gap-2.5 cursor-pointer transition-colors"
                            style={{
                              backgroundColor: isSelected ? 'var(--active-item-bg)' : undefined,
                            }}
                          >
                            <span
                              className="text-[10.5px] font-mono tabular-nums shrink-0 w-9 text-right opacity-55"
                              style={{ color: 'var(--muted-text-color)' }}
                            >
                              L{m.line}
                            </span>
                            <span className="flex-1 min-w-0 truncate leading-relaxed">
                              <span className="opacity-75">{m.prefix}</span>
                              <mark
                                className="rounded px-0.5 font-semibold"
                                style={{
                                  backgroundColor:
                                    'color-mix(in srgb, var(--highlight-bg) 82%, transparent)',
                                  color: 'var(--heading-color)',
                                }}
                              >
                                {m.match}
                              </mark>
                              <span className="opacity-75">{m.suffix}</span>
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Shortcut Hints */}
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
              {pick('选择', 'Navigate', '移動')}
            </span>
            <span>
              <kbd className="px-1.5 py-0.5 rounded border text-[10px] font-mono mr-1">↵</kbd>
              {pick('跳转', 'Jump', 'ジャンプ')}
            </span>
            <span>
              <kbd className="px-1.5 py-0.5 rounded border text-[10px] font-mono mr-1">Esc</kbd>
              {pick('关闭', 'Close', '閉じる')}
            </span>
          </div>
          <span className="opacity-70 font-mono">
            {pick('跨文档检索', 'Workspace Search', '全文検索')}
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
};
