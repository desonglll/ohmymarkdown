import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Article,
  Check,
  CheckCircle,
  ListBullets,
  MagnifyingGlass,
  Question,
  Sparkle,
  Trash,
  X,
} from '@phosphor-icons/react';
import { normalizeConceptKey } from '../editor/subpages/subpageModel';
import type { OutlineItem } from '../types';
import type { DocumentNote } from '../editor/notes/noteStore';
import { useI18n } from '../i18n';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from '@/components/ui';

export interface UnknownBookmarkItem {
  note: DocumentNote;
  lineNumber: number;
  from: number;
  to: number;
}

export type LeftRailMode = 'outline' | 'unknowns';

export type StudySearchEngineId = 'google' | 'perplexity' | 'metaso' | 'baidu';

const STUDY_SEARCH_ENGINES: ReadonlyArray<{
  id: StudySearchEngineId;
  label: string;
  buildUrl: (q: string) => string;
}> = [
  {
    id: 'google',
    label: 'Google',
    buildUrl: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    buildUrl: (q) => `https://www.perplexity.ai/search?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'metaso',
    label: '秘塔 AI',
    buildUrl: (q) => `https://metaso.cn/?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'baidu',
    label: '百度',
    buildUrl: (q) => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}`,
  },
];

const STUDY_ENGINE_STORAGE_KEY = 'ohmymarkdown-study-search-engine';

function loadStudySearchEngine(): StudySearchEngineId {
  try {
    const raw = window.localStorage.getItem(STUDY_ENGINE_STORAGE_KEY);
    if (raw === 'google' || raw === 'perplexity' || raw === 'metaso' || raw === 'baidu') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'google';
}

export interface DocumentOutlineRailProps {
  open: boolean;
  mode?: LeftRailMode;
  outline: OutlineItem[];
  unknownItems?: UnknownBookmarkItem[];
  activeUnknownId?: string | null;
  activeLine: number;
  /** Optional scroll-spy visible top line (takes precedence while user scrolls manually) */
  scrollSpyLine?: number | null;
  /** When true, floats cleanly inside the left blank margin; when false (narrow screens), renders as a Vaul bottom sheet */
  inlineMode: boolean;
  railWidth?: number;
  onJumpToHeading: (item: OutlineItem) => void;
  onJumpToUnknown?: (item: UnknownBookmarkItem) => void;
  onOpenUnknownConcept?: (item: UnknownBookmarkItem) => void;
  existingWikiTargets?: ReadonlySet<string>;
  onToggleUnknownResolved?: (id: string, resolved: boolean) => void;
  onDeleteUnknown?: (id: string) => void;
  onClose: () => void;
}

/**
 * Feishu-style in-document floating left rail rendered inside the left blank area
 * of the Markdown canvas. Supports both Document Outline ("目录") and
 * "我不懂的东西" (To-Learn study bookmarks) in an outline-like jumpable list.
 */
export const DocumentOutlineRail: React.FC<DocumentOutlineRailProps> = ({
  open,
  mode = 'outline',
  outline,
  unknownItems = [],
  activeUnknownId = null,
  activeLine,
  scrollSpyLine = null,
  inlineMode,
  railWidth = 212,
  onJumpToHeading,
  onJumpToUnknown,
  onOpenUnknownConcept,
  existingWikiTargets,
  onToggleUnknownResolved,
  onDeleteUnknown,
  onClose,
}) => {
  const { locale, t } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;
  const activeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [searchEngine, setSearchEngine] = useState<StudySearchEngineId>(() =>
    typeof window !== 'undefined' ? loadStudySearchEngine() : 'google'
  );
  const [copiedPromptId, setCopiedPromptId] = useState<string | null>(null);

  const effectiveActiveLine = scrollSpyLine ?? activeLine;

  const activeOutlineId = useMemo(() => {
    if (outline.length === 0) return null;
    let current: OutlineItem | null = null;
    for (const item of outline) {
      if (item.line <= effectiveActiveLine) {
        current = item;
      } else {
        break;
      }
    }
    return current?.id ?? outline[0]?.id ?? null;
  }, [outline, effectiveActiveLine]);

  const minOutlineLevel = useMemo(() => {
    if (outline.length === 0) return 1;
    return Math.min(...outline.map((item) => item.level));
  }, [outline]);

  const { pendingUnknowns, resolvedUnknowns } = useMemo(() => {
    const pending: UnknownBookmarkItem[] = [];
    const resolved: UnknownBookmarkItem[] = [];
    for (const item of unknownItems) {
      if (item.note.resolved) resolved.push(item);
      else pending.push(item);
    }
    return { pendingUnknowns: pending, resolvedUnknowns: resolved };
  }, [unknownItems]);

  // Keep active heading subtly scrolled into view inside a long outline
  useEffect(() => {
    if (!open || mode !== 'outline' || !activeOutlineId) return;
    activeBtnRef.current?.scrollIntoView({ block: 'nearest' });
  }, [open, mode, activeOutlineId]);

  if (!open && inlineMode) return null;

  const isUnknownsMode = mode === 'unknowns';
  const titleLabel = isUnknownsMode
    ? pick('我不懂的东西', 'To Learn', 'わからないこと')
    : pick('目录', 'Outline', '目次');
  const collapseLabel = isUnknownsMode
    ? pick('收起「我不懂的东西」', 'Hide list', '閉じる')
    : pick('收起目录', 'Hide outline', '目次を閉じる');
  const headerCount = isUnknownsMode ? pendingUnknowns.length : outline.length;

  const handleChangeEngine = (next: StudySearchEngineId) => {
    setSearchEngine(next);
    try {
      window.localStorage.setItem(STUDY_ENGINE_STORAGE_KEY, next);
    } catch {
      // Ignore
    }
  };

  const openWebSearch = (e: React.MouseEvent, query: string) => {
    e.stopPropagation();
    const cleaned = query.trim();
    if (!cleaned) return;
    const engine =
      STUDY_SEARCH_ENGINES.find((item) => item.id === searchEngine) ??
      STUDY_SEARCH_ENGINES[0];
    window.open(engine.buildUrl(cleaned), '_blank', 'noopener,noreferrer');
  };

  const copyAiPrompt = (e: React.MouseEvent, noteId: string, quote: string) => {
    e.stopPropagation();
    const cleaned = quote.trim();
    if (!cleaned) return;
    const prompt = isZh
      ? `请用清晰易懂且专业的方式解释以下概念，给出核心原理、常见误区和实际应用场景：「${cleaned}」`
      : isJa
        ? `次の概念について、基本原理と実践的な具体例を交えて分かりやすく解説してください：「${cleaned}」`
        : `Please explain the following concept clearly and concisely, including core principles, common pitfalls, and a practical example: "${cleaned}"`;
    void navigator.clipboard?.writeText(prompt).then(() => {
      setCopiedPromptId(noteId);
      setTimeout(() => {
        setCopiedPromptId((prev) => (prev === noteId ? null : prev));
      }, 1500);
    });
  };

  const renderUnknownRow = (item: UnknownBookmarkItem) => {
    const isActive = item.note.id === activeUnknownId;
    const isResolved = Boolean(item.note.resolved);
    const hasConceptCard = Boolean(
      existingWikiTargets?.has(normalizeConceptKey(item.note.quote))
    );
    return (
      <div
        key={item.note.id}
        className="group relative rounded-md transition-colors hover:bg-[var(--hover-bg)]"
        style={{
          backgroundColor: isActive ? 'rgba(139, 92, 246, 0.14)' : undefined,
        }}
      >
        {isActive ? (
          <span
            className="absolute -left-[6.5px] top-1.5 bottom-1.5 w-[2.5px] rounded-full"
            style={{ backgroundColor: '#7c3aed' }}
            aria-hidden="true"
          />
        ) : null}

        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={() => {
            onJumpToUnknown?.(item);
            if (!inlineMode) onClose();
          }}
          title={item.note.quote}
          className="w-full text-left px-2 py-1.5 cursor-pointer block"
        >
          <div className="flex items-start justify-between gap-1.5">
            <span
              className={`text-[12.5px] md:text-[12px] leading-[1.42] line-clamp-2 break-words ${
                isResolved ? 'line-through opacity-60' : ''
              }`}
              style={{
                color: isActive
                  ? '#7c3aed'
                  : isResolved
                    ? 'var(--muted-text-color)'
                    : 'var(--heading-color)',
                fontWeight: isActive ? 600 : 450,
              }}
            >
              {item.note.quote}
            </span>
            <span
              className="text-[10px] font-mono tabular-nums opacity-55 shrink-0 pt-0.5"
              style={{ color: 'var(--muted-text-color)' }}
            >
              L{item.lineNumber}
            </span>
          </div>
        </button>

        {/* Compact learning review actions: Concept Card / Search / AI / Mark Mastered / Delete */}
        <div
          className={`flex flex-wrap items-center justify-end gap-0.5 px-1.5 pb-1 -mt-0.5 transition-opacity ${
            inlineMode
              ? 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
              : 'opacity-100'
          }`}
        >
          {onOpenUnknownConcept ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenUnknownConcept(item);
                if (!inlineMode) onClose();
              }}
              title={
                hasConceptCard
                  ? pick(
                      '打开此概念的专属详解卡',
                      'Open concept card in side drawer',
                      'この概念カードを開く'
                    )
                  : pick(
                      '为此概念创建独立 Markdown 详解卡并双向关联',
                      'Create dedicated Markdown concept card & link',
                      '概念カードを作成してリンク'
                    )
              }
              aria-label={
                hasConceptCard
                  ? pick('查看详解', 'View concept', '解説を見る')
                  : pick('写详解', 'Write concept', '解説を書く')
              }
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10.5px] font-medium hover:bg-[var(--bg-color)] cursor-pointer"
              style={{
                color: hasConceptCard
                  ? 'var(--success-color, #059669)'
                  : 'var(--accent-color)',
              }}
            >
              <Article size={11} weight="duotone" />
              <span>
                {hasConceptCard
                  ? pick('看详解', 'Card', '解説')
                  : pick('写详解', 'Explain', '解説作成')}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={(e) => openWebSearch(e, item.note.quote)}
            title={pick(
              `使用 ${STUDY_SEARCH_ENGINES.find((s) => s.id === searchEngine)?.label ?? 'Google'} 搜索`,
              `Search with ${STUDY_SEARCH_ENGINES.find((s) => s.id === searchEngine)?.label ?? 'Google'}`,
              'Web で検索'
            )}
            aria-label={pick('联网搜索', 'Search online', 'Web で検索')}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10.5px] hover:bg-[var(--bg-color)] cursor-pointer"
            style={{ color: 'var(--accent-color)' }}
          >
            <MagnifyingGlass size={11} weight="bold" />
            <span>{pick('搜索', 'Search', '検索')}</span>
          </button>

          <button
            type="button"
            onClick={(e) => copyAiPrompt(e, item.note.id, item.note.quote)}
            title={pick(
              '复制 AI 深度学习提问 Prompt',
              'Copy AI learning prompt',
              'AI 質問プロンプトをコピー'
            )}
            aria-label={pick('复制 AI 提问', 'Copy AI prompt', 'AI 質問コピー')}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10.5px] hover:bg-[var(--bg-color)] cursor-pointer"
            style={{
              color:
                copiedPromptId === item.note.id
                  ? 'var(--success-color, #059669)'
                  : '#7c3aed',
            }}
          >
            {copiedPromptId === item.note.id ? (
              <Check size={11} weight="bold" />
            ) : (
              <Sparkle size={11} weight="duotone" />
            )}
            <span>
              {copiedPromptId === item.note.id
                ? pick('已复制', 'Copied', 'コピー済')
                : pick('问 AI', 'Ask AI', 'AI')}
            </span>
          </button>

          {onToggleUnknownResolved ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleUnknownResolved(item.note.id, !isResolved);
              }}
              title={
                isResolved
                  ? pick('重新标记为未搞懂', 'Mark as still learning', '未習得に戻す')
                  : pick('标记为已搞懂', 'Mark as understood', '理解済みにする')
              }
              aria-label={
                isResolved
                  ? pick('取消已搞懂', 'Mark unresolved', '未習得に戻す')
                  : pick('已搞懂', 'Mark understood', '理解済み')
              }
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10.5px] hover:bg-[var(--bg-color)] cursor-pointer"
              style={{
                color: isResolved
                  ? 'var(--muted-text-color)'
                  : 'var(--success-color, #059669)',
              }}
            >
              <CheckCircle size={11} weight={isResolved ? 'regular' : 'duotone'} />
              <span>
                {isResolved
                  ? pick('撤销', 'Undo', '戻す')
                  : pick('已懂', 'Done', '理解')}
              </span>
            </button>
          ) : null}

          {onDeleteUnknown ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteUnknown(item.note.id);
              }}
              title={pick('移除标注', 'Remove bookmark', '削除')}
              aria-label={pick('移除标注', 'Remove bookmark', '削除')}
              className="p-1 rounded hover:bg-[var(--bg-color)] cursor-pointer"
              style={{ color: 'var(--danger-color, #dc2626)' }}
            >
              <Trash size={11} weight="regular" />
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  const unknownsBody =
    unknownItems.length === 0 ? (
      <div
        className="px-2 py-4 text-[11.5px] leading-relaxed"
        style={{ color: 'var(--muted-text-color)' }}
      >
        <p className="opacity-85">
          {pick(
            '还没有标注不懂的内容',
            'Nothing marked to learn yet',
            'まだ「わからないこと」はありません'
          )}
        </p>
        <p className="text-[10.5px] mt-1.5 opacity-65">
          {pick(
            '阅读时选中不懂的词句，点击浮窗「不懂」或右键「标记为不懂」，即可收集到这里回头逐个搜索攻克。',
            'Select any unfamiliar term while reading and click "To Learn" to bookmark it here for later review.',
            '読書中に分からない語句を選択して「不明」をクリックすると、ここに集めて後で復習できます。'
          )}
        </p>
      </div>
    ) : (
      <div className="flex flex-col flex-1 min-h-0">
        {/* Compact Search Engine Switcher */}
        <div className="flex items-center gap-1 px-1.5 pb-2 flex-wrap">
          {STUDY_SEARCH_ENGINES.map((engine) => {
            const active = engine.id === searchEngine;
            return (
              <button
                key={engine.id}
                type="button"
                onClick={() => handleChangeEngine(engine.id)}
                className="px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor: active
                    ? 'rgba(139, 92, 246, 0.14)'
                    : 'transparent',
                  color: active ? '#7c3aed' : 'var(--muted-text-color)',
                }}
              >
                {engine.label}
              </button>
            );
          })}
        </div>
        <nav
          aria-label={titleLabel}
          className="flex-1 overflow-y-auto pr-1 space-y-2 relative"
        >
        {pendingUnknowns.length > 0 ? (
          <div
            className="border-l-[1.5px] ml-1.5 pl-1 space-y-1"
            style={{ borderColor: 'rgba(139, 92, 246, 0.35)' }}
          >
            {pendingUnknowns.map(renderUnknownRow)}
          </div>
        ) : (
          <div
            className="px-2 py-2 text-[11.5px]"
            style={{ color: 'var(--success-color, #059669)' }}
          >
            {pick('本篇标注的内容已全部搞懂！', 'All items mastered!', 'すべて理解済みです！')}
          </div>
        )}

        {resolvedUnknowns.length > 0 ? (
          <div className="pt-1.5">
            <div
              className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider opacity-70"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {pick(
                `已搞懂 (${resolvedUnknowns.length})`,
                `Understood (${resolvedUnknowns.length})`,
                `理解済み (${resolvedUnknowns.length})`
              )}
            </div>
            <div
              className="border-l-[1.5px] ml-1.5 pl-1 space-y-0.5"
              style={{ borderColor: 'var(--subtle-border-color)' }}
            >
              {resolvedUnknowns.map(renderUnknownRow)}
            </div>
          </div>
        ) : null}
        </nav>
      </div>
    );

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
                onMouseDown={(e) => {
                  // Prevent stealing focus from CodeMirror before jumpToLine scrolls
                  e.preventDefault();
                  e.stopPropagation();
                }}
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

  const railBody = isUnknownsMode ? unknownsBody : headingsBody;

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
              className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider min-w-0"
              style={{ color: isUnknownsMode ? '#7c3aed' : 'var(--muted-text-color)' }}
            >
              {isUnknownsMode ? (
                <Question size={13} weight="duotone" className="shrink-0" style={{ color: '#7c3aed' }} />
              ) : (
                <ListBullets size={13} weight="duotone" className="shrink-0" style={{ color: 'var(--accent-color)' }} />
              )}
              <span className="truncate">{titleLabel}</span>
              {headerCount > 0 ? (
                <span className="opacity-70 font-normal shrink-0">({headerCount})</span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              title={collapseLabel}
              aria-label={collapseLabel}
              className="p-1 rounded-md opacity-60 hover:opacity-100 hover:bg-[var(--hover-bg)] transition-all cursor-pointer shrink-0"
              style={{ color: 'var(--muted-text-color)' }}
            >
              <X size={12} weight="bold" />
            </button>
          </div>
          {railBody}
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
        <div
          className="flex items-center justify-between gap-2 pt-1 pb-2.5 mb-1 border-b shrink-0"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          <div className="flex items-center gap-1.5">
            {isUnknownsMode ? (
              <Question size={15} weight="duotone" style={{ color: '#7c3aed' }} />
            ) : (
              <ListBullets size={15} weight="duotone" style={{ color: 'var(--accent-color)' }} />
            )}
            <DrawerTitle className="text-[14px] font-semibold">
              {titleLabel}
            </DrawerTitle>
            {headerCount > 0 ? (
              <span
                className="text-[11.5px] opacity-70 font-normal"
                style={{ color: 'var(--muted-text-color)' }}
              >
                ({headerCount})
              </span>
            ) : null}
          </div>
          <DrawerDescription className="sr-only">{titleLabel}</DrawerDescription>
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
          {railBody}
        </div>
      </DrawerContent>
    </Drawer>
  );
};
