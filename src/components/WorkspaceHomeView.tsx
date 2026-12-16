import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  ArrowsClockwise,
  ArrowUpRight,
  Article,
  Brain,
  CaretDown,
  CaretUp,
  Clock,
  Eye,
  FilePlus,
  FileText,
  LinkSimple,
  MagnifyingGlass,
  Plus,
  PushPin,
  Sparkle,
  Star,
} from '@phosphor-icons/react';
import type { MarkdownDocument } from '../types';
import { useI18n } from '../i18n';
import { extractFrontmatter } from '../editor/frontmatter/frontmatterManager';
import {
  computeBacklinks,
  extractSubpagePreviewMarkdown,
  getConceptDisplayName,
  getSubpageParentMeta,
  isSubpageDocument,
} from '../editor/subpages/subpageModel';
import {
  computeProficiencySummary,
  formatSrsInterval,
  getProficiencyVisualMeta,
  rankConceptStudyQueue,
  readConceptSrsState,
  type SrsRating,
} from '../editor/srs';
import { InspirationalQuote } from './InspirationalQuote';
import { ProficiencyRing } from './ProficiencyRing';

export interface WorkspaceHomeViewProps {
  documents: MarkdownDocument[];
  pinnedDocIds: string[];
  favoriteDocIds: string[];
  reviewedTodayCount: number;
  skippedPushIds: string[];
  userDisplayName?: string;
  onOpenDocumentInTab: (docId: string) => void;
  onOpenConceptInDrawer: (docId: string) => void;
  onStartConceptReview: (focusDocId?: string) => void;
  onGradeConcept: (docId: string, rating: SrsRating) => void;
  onSkipDailyConcept: (docId: string) => void;
  onCreateNewDoc: () => void;
  onCreateNewConcept: (title: string) => void;
  onOpenGlobalSearch: () => void;
}

const INLINE_RATINGS: readonly {
  rating: SrsRating;
  zh: string;
  en: string;
  ja: string;
  color: string;
  bg: string;
  border: string;
}[] = [
  {
    rating: 1,
    zh: '重来',
    en: 'Again',
    ja: 'もう一度',
    color: '#dc2626',
    bg: 'rgba(220, 38, 38, 0.08)',
    border: 'rgba(220, 38, 38, 0.25)',
  },
  {
    rating: 2,
    zh: '困难',
    en: 'Hard',
    ja: '難しい',
    color: '#d97706',
    bg: 'rgba(217, 119, 6, 0.08)',
    border: 'rgba(217, 119, 6, 0.25)',
  },
  {
    rating: 3,
    zh: '良好',
    en: 'Good',
    ja: '正解',
    color: '#059669',
    bg: 'rgba(5, 150, 105, 0.09)',
    border: 'rgba(5, 150, 105, 0.28)',
  },
  {
    rating: 4,
    zh: '简单',
    en: 'Easy',
    ja: '簡単',
    color: '#2563eb',
    bg: 'rgba(37, 99, 235, 0.08)',
    border: 'rgba(37, 99, 235, 0.25)',
  },
];

export const WorkspaceHomeView: React.FC<WorkspaceHomeViewProps> = ({
  documents,
  pinnedDocIds,
  favoriteDocIds,
  reviewedTodayCount,
  skippedPushIds,
  userDisplayName,
  onOpenDocumentInTab,
  onOpenConceptInDrawer,
  onStartConceptReview,
  onGradeConcept,
  onSkipDailyConcept,
  onCreateNewDoc,
  onCreateNewConcept,
  onOpenGlobalSearch,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [newConceptOpen, setNewConceptOpen] = useState(false);
  const [newConceptTitle, setNewConceptTitle] = useState('');
  const [heroExpanded, setHeroExpanded] = useState(false);
  const [heroHtml, setHeroHtml] = useState('');
  const [heroRendering, setHeroRendering] = useState(false);
  const gridClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    const base =
      hour < 12
        ? pick('早安', 'Good morning', 'おはようございます')
        : hour < 18
          ? pick('下午好', 'Good afternoon', 'こんにちは')
          : pick('晚上好', 'Good evening', 'こんばんは');
    return userDisplayName ? `${base}，${userDisplayName}` : base;
  }, [locale, userDisplayName]); // eslint-disable-line react-hooks/exhaustive-deps

  const conceptDashboard = useMemo(() => {
    const now = Date.now();
    const conceptDocs = documents.filter((d) => isSubpageDocument(d));
    const items = conceptDocs.map((doc) => {
      const state = readConceptSrsState(doc.content);
      const summary = computeProficiencySummary(state, now);
      const backlinks = computeBacklinks(documents, doc);
      const parentMeta = getSubpageParentMeta(doc);
      const snippet = extractSubpagePreviewMarkdown(doc.content, 3)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140);
      const bodyMarkdown = extractFrontmatter(doc.content).body.trim();
      return {
        doc,
        docId: doc.id,
        displayName: getConceptDisplayName(doc.title),
        snippet,
        bodyMarkdown,
        parentTitle: parentMeta.parentTitle,
        backlinkCount: backlinks.length,
        referrerDocCount: new Set(backlinks.map((b) => b.docId)).size,
        updatedAt: doc.updatedAt,
        state,
        summary,
      };
    });

    const dueQueue = rankConceptStudyQueue(items, { includeUpcoming: false });
    const fullRanked = rankConceptStudyQueue(items, { includeUpcoming: true });

    const skippedSet = new Set(skippedPushIds);
    const activePool = dueQueue.length > 0 ? dueQueue : fullRanked;
    const heroCard =
      activePool.find((c) => !skippedSet.has(c.docId)) ?? activePool[0] ?? null;

    let dueCount = 0;
    let newCount = 0;
    let familiarCount = 0;
    let masteredCount = 0;
    for (const item of items) {
      if (item.summary.level === 'due' || item.summary.level === 'learning') {
        dueCount++;
      } else if (item.summary.level === 'new') {
        newCount++;
      } else if (item.summary.level === 'familiar') {
        familiarCount++;
      } else if (item.summary.level === 'mastered') {
        masteredCount++;
      }
    }

    const otherCards = fullRanked
      .filter((c) => !heroCard || c.docId !== heroCard.docId)
      .slice(0, 6);

    return {
      totalCount: items.length,
      dueQueueCount: dueQueue.length,
      heroCard,
      otherCards,
      stats: { dueCount, newCount, familiarCount, masteredCount },
    };
  }, [documents, skippedPushIds]);

  const hero = conceptDashboard.heroCard;
  const heroVisual = hero
    ? getProficiencyVisualMeta(hero.summary.level, locale)
    : null;

  // Reset expanded answer when switching to another concept card
  useEffect(() => {
    setHeroExpanded(false);
    setHeroHtml('');
  }, [hero?.docId]);

  // Dynamically load Markdown + KaTeX renderer only when user expands explanation
  useEffect(() => {
    if (!heroExpanded || !hero) return;
    if (!hero.bodyMarkdown) {
      setHeroHtml('');
      setHeroRendering(false);
      return;
    }
    let cancelled = false;
    setHeroRendering(true);
    void import('../editor/export')
      .then(({ renderMarkdownToHtml }) => renderMarkdownToHtml(hero.bodyMarkdown))
      .then((html) => {
        if (!cancelled) {
          setHeroHtml(html);
          setHeroRendering(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHeroHtml('');
          setHeroRendering(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [heroExpanded, hero?.docId, hero?.bodyMarkdown]); // eslint-disable-line react-hooks/exhaustive-deps

  const pinnedAndFavoriteDocs = useMemo(() => {
    const pinnedSet = new Set(pinnedDocIds);
    const favSet = new Set(favoriteDocIds);
    return documents
      .filter((d) => !isSubpageDocument(d) && (pinnedSet.has(d.id) || favSet.has(d.id)))
      .sort((a, b) => {
        const aPin = pinnedSet.has(a.id) ? 1 : 0;
        const bPin = pinnedSet.has(b.id) ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
        return b.updatedAt - a.updatedAt;
      })
      .slice(0, 6);
  }, [documents, pinnedDocIds, favoriteDocIds]);

  const recentRegularDocs = useMemo(
    () =>
      documents
        .filter((d) => !isSubpageDocument(d))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 6),
    [documents]
  );

  const formatShortDate = (ts: number) => {
    const d = new Date(ts);
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${m}-${day} ${hh}:${mm}`;
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10"
        style={{
          backgroundColor: 'var(--bg-color)',
          color: 'var(--text-color)',
        }}
      >
        <div className="max-w-[880px] mx-auto space-y-7 pb-12">
          {/* Greeting + Quick Actions Header */}
          <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <h1
                className="text-[24px] sm:text-[28px] font-bold tracking-tight"
                style={{ color: 'var(--heading-color)' }}
              >
                {greeting}
              </h1>
              <div className="opacity-85">
                <InspirationalQuote />
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={onOpenGlobalSearch}
                className="h-[32px] px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-color)',
                  backgroundColor: 'var(--side-bar-bg-color)',
                }}
              >
                <MagnifyingGlass size={13} />
                <span>{pick('搜索', 'Search', '検索')}</span>
              </button>

              <button
                type="button"
                onClick={() => setNewConceptOpen((v) => !v)}
                className="h-[32px] px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{
                  borderColor: 'color-mix(in srgb, var(--accent-color) 35%, var(--border-color))',
                  color: 'var(--accent-color)',
                  backgroundColor: 'color-mix(in srgb, var(--accent-color) 7%, transparent)',
                }}
              >
                <Article size={13} weight="duotone" />
                <span>{pick('新建概念卡', 'New Concept', '新規概念')}</span>
              </button>

              <button
                type="button"
                onClick={onCreateNewDoc}
                className="h-[32px] px-3.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--accent-color)',
                  color: '#ffffff',
                }}
              >
                <FilePlus size={13} weight="bold" />
                <span>{pick('新建文档', 'New Note', '新規ノート')}</span>
              </button>
            </div>
          </header>

          {/* Inline New Concept Card Creator */}
          {newConceptOpen ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = newConceptTitle.trim();
                if (!clean) return;
                onCreateNewConcept(clean);
                setNewConceptTitle('');
                setNewConceptOpen(false);
              }}
              className="rounded-xl border p-3 flex items-center gap-2"
              style={{
                backgroundColor: 'var(--side-bar-bg-color)',
                borderColor: 'color-mix(in srgb, var(--accent-color) 40%, var(--border-color))',
              }}
            >
              <Article size={16} weight="duotone" style={{ color: 'var(--accent-color)' }} />
              <input
                type="text"
                autoFocus
                value={newConceptTitle}
                onChange={(e) => setNewConceptTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setNewConceptOpen(false);
                    setNewConceptTitle('');
                  }
                }}
                placeholder={pick(
                  '输入概念名称（如 Softmax、FlashAttention、CAP 定理），回车创建…',
                  'Enter concept name (e.g. Softmax, FlashAttention) and press Enter…',
                  '概念名を入力して Enter で作成…'
                )}
                className="flex-1 min-w-0 bg-transparent text-[13px] outline-none"
                style={{ color: 'var(--text-color)' }}
              />
              <button
                type="submit"
                className="h-[28px] px-3 rounded-md text-[12px] font-medium cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--accent-color)',
                  color: '#ffffff',
                }}
              >
                {pick('创建并打开', 'Create', '作成')}
              </button>
            </form>
          ) : null}

          {/* Daily Concept Card Section */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkle size={15} weight="fill" style={{ color: 'var(--accent-color)' }} />
                <h2
                  className="text-[14px] font-semibold tracking-tight"
                  style={{ color: 'var(--heading-color)' }}
                >
                  {pick('今日概念空间推荐', 'Daily Concept Spotlight', '今日の概念カード')}
                </h2>
                <span
                  className="px-1.5 py-[1px] rounded text-[10px] font-mono"
                  style={{
                    backgroundColor: 'var(--hover-bg)',
                    color: 'var(--muted-text-color)',
                  }}
                >
                  Anki FSRS-5
                </span>
              </div>

              {reviewedTodayCount > 0 ? (
                <span
                  className="text-[11.5px] px-2.5 py-0.5 rounded-full tabular-nums font-medium"
                  style={{
                    backgroundColor: 'rgba(5, 150, 105, 0.11)',
                    color: '#059669',
                  }}
                >
                  {pick(
                    `今日已完成 ${reviewedTodayCount} 张`,
                    `${reviewedTodayCount} reviewed today`,
                    `本日 ${reviewedTodayCount} 枚`
                  )}
                </span>
              ) : null}
            </div>

            {hero && heroVisual ? (
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={hero.docId}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16, ease: 'easeOut' }}
                  className="rounded-2xl border overflow-hidden"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor:
                      'color-mix(in srgb, var(--accent-color) 28%, var(--border-color))',
                    boxShadow: '0 2px 12px -6px rgba(15, 23, 42, 0.08)',
                  }}
                >
                  {/* Card Top Summary */}
                  <div className="p-5 sm:p-6 space-y-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                            style={{
                              backgroundColor: heroVisual.bg,
                              color: heroVisual.color,
                              border: `1px solid ${heroVisual.border}`,
                            }}
                          >
                            <Brain size={12} weight="duotone" />
                            <span>{heroVisual.label}</span>
                          </span>

                          {hero.parentTitle ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px]"
                              style={{
                                backgroundColor: 'var(--side-bar-bg-color)',
                                color: 'var(--muted-text-color)',
                                border: '1px solid var(--subtle-border-color)',
                              }}
                            >
                              <LinkSimple size={11} />
                              <span>
                                {pick(
                                  `源自：${hero.parentTitle}`,
                                  `From: ${hero.parentTitle}`,
                                  `元文書：${hero.parentTitle}`
                                )}
                              </span>
                            </span>
                          ) : null}

                          {hero.backlinkCount > 0 ? (
                            <span
                              className="text-[11px] tabular-nums"
                              style={{ color: 'var(--muted-text-color)' }}
                            >
                              {pick(
                                `被 ${hero.referrerDocCount} 篇文档引用 ${hero.backlinkCount} 次`,
                                `Linked ${hero.backlinkCount}× in ${hero.referrerDocCount} note(s)`,
                                `${hero.backlinkCount} 回参照`
                              )}
                            </span>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          onClick={() => setHeroExpanded((v) => !v)}
                          className="text-left text-[24px] sm:text-[26px] font-bold tracking-tight hover:underline cursor-pointer block"
                          style={{ color: 'var(--heading-color)' }}
                        >
                          {hero.displayName}
                        </button>

                        {!heroExpanded ? (
                          <p
                            className="text-[13px] leading-relaxed"
                            style={{ color: 'var(--muted-text-color)' }}
                          >
                            {hero.bodyMarkdown
                              ? pick(
                                  '先尝试在脑海里回忆定义、公式或适用场景，再展开详解核对并评分。',
                                  'Recall the core definition or formula first, then reveal your explanation to grade recall.',
                                  'まず頭の中で定義や数式を思い出してから、解説を表示して評価してください。'
                                )
                              : pick(
                                  '这张概念卡尚未编写正文详解，点击「在标签页编辑」补充。',
                                  'No explanation body yet. Open in a tab to write your notes.',
                                  '解説がまだありません。タブで開いて追加できます。'
                                )}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-col items-end gap-2 shrink-0">
                        <ProficiencyRing
                          percent={hero.summary.proficiencyScore}
                          color={heroVisual.color}
                          size={54}
                          strokeWidth={4}
                          isNew={hero.state.reps === 0}
                        />
                        {conceptDashboard.totalCount > 1 ? (
                          <button
                            type="button"
                            onClick={() => onSkipDailyConcept(hero.docId)}
                            className="h-[24px] px-2 rounded-md text-[11px] inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                            style={{ color: 'var(--muted-text-color)' }}
                            title={pick('换一张推荐概念卡', 'Next concept card', '別のカードへ')}
                          >
                            <ArrowsClockwise size={11.5} weight="bold" />
                            <span>{pick('换一张', 'Next', '次へ')}</span>
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {/* Telemetry Row */}
                    <div
                      className="flex items-center justify-between gap-2 text-[11px] tabular-nums pt-2.5 border-t flex-wrap"
                      style={{
                        borderColor: 'var(--subtle-border-color)',
                        color: 'var(--muted-text-color)',
                      }}
                    >
                      {hero.state.reps > 0 ? (
                        <span>
                          {pick(
                            `保留率 R ${Math.round(hero.summary.retrievability * 100)}% · 稳定度 S ${hero.state.stability.toFixed(1)} 天 · 难度 D ${hero.state.difficulty.toFixed(1)} · 复习 ${hero.state.reps} 次`,
                            `R ${Math.round(hero.summary.retrievability * 100)}% · S ${hero.state.stability.toFixed(1)}d · D ${hero.state.difficulty.toFixed(1)} · ${hero.state.reps} reps`,
                            `保持率 ${Math.round(hero.summary.retrievability * 100)}% · 安定性 ${hero.state.stability.toFixed(1)}日`
                          )}
                        </span>
                      ) : (
                        <span>
                          {pick('新概念 · 完成首次评估后生成 FSRS 遗忘曲线', 'New concept · Rate once to initialize schedule', '新規概念')}
                        </span>
                      )}

                      {hero.state.reps > 0 ? (
                        <span>
                          {hero.summary.isDue
                            ? pick('已到期 · 建议今日复习', 'Due now', '復習期限')
                            : pick(
                                `${formatSrsInterval(Math.max(0.01, hero.summary.daysUntilDue), locale)}后复习`,
                                `Due in ${formatSrsInterval(Math.max(0.01, hero.summary.daysUntilDue), locale)}`,
                                `${formatSrsInterval(Math.max(0.01, hero.summary.daysUntilDue), locale)}後`
                              )}
                        </span>
                      ) : null}
                    </div>

                    {/* Action Bar */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setHeroExpanded((v) => !v)}
                        className="h-[34px] px-4 rounded-lg text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90"
                        style={{
                          backgroundColor: 'var(--accent-color)',
                          color: '#ffffff',
                        }}
                      >
                        {heroExpanded ? (
                          <CaretUp size={14} weight="bold" />
                        ) : (
                          <Eye size={14} weight="bold" />
                        )}
                        <span>
                          {heroExpanded
                            ? pick('收起详解', 'Hide Explanation', '解説を閉じる')
                            : pick('展开详解并评分', 'Show Explanation', '解説を表示')}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onStartConceptReview(hero.docId)}
                        className="h-[34px] px-3.5 rounded-lg border text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                        style={{
                          borderColor:
                            'color-mix(in srgb, var(--accent-color) 35%, var(--border-color))',
                          color: 'var(--accent-color)',
                          backgroundColor:
                            'color-mix(in srgb, var(--accent-color) 6%, transparent)',
                        }}
                      >
                        <Brain size={14} weight="duotone" />
                        <span>
                          {conceptDashboard.dueQueueCount > 1
                            ? pick(
                                `专注复习队列 (${conceptDashboard.dueQueueCount})`,
                                `Review Queue (${conceptDashboard.dueQueueCount})`,
                                `集中復習 (${conceptDashboard.dueQueueCount})`
                              )
                            : pick('专注复习模式', 'Focus Review', '集中復習')}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenDocumentInTab(hero.docId)}
                        className="h-[34px] px-3 rounded-lg border text-[12.5px] font-medium inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                        style={{
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-color)',
                          backgroundColor: 'var(--side-bar-bg-color)',
                        }}
                      >
                        <ArrowUpRight size={13.5} weight="bold" />
                        <span>{pick('在标签页编辑', 'Open Tab', 'タブで編集')}</span>
                      </button>
                    </div>
                  </div>

                  {/* Clean Inline Revealed Explanation + 4-Button FSRS Rating */}
                  <AnimatePresence initial={false}>
                    {heroExpanded ? (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.16, ease: 'easeOut' }}
                        className="border-t"
                        style={{ borderColor: 'var(--subtle-border-color)' }}
                      >
                        <div
                          className="px-5 sm:px-6 py-4 max-h-[320px] overflow-y-auto select-text"
                          style={{ backgroundColor: 'var(--bg-color)' }}
                        >
                          {heroRendering ? (
                            <div
                              className="py-5 text-center text-[12px] opacity-70"
                              style={{ color: 'var(--muted-text-color)' }}
                            >
                              {pick('正在渲染 Markdown 与公式…', 'Rendering…', 'レンダリング中…')}
                            </div>
                          ) : heroHtml ? (
                            <div
                              className="typomark-review-prose prose prose-sm max-w-none text-[13.5px] leading-relaxed"
                              style={{ color: 'var(--text-color)' }}
                              dangerouslySetInnerHTML={{ __html: heroHtml }}
                            />
                          ) : (
                            <p
                              className="py-4 text-center text-[12.5px]"
                              style={{ color: 'var(--muted-text-color)' }}
                            >
                              {pick('暂无正文详解，点击上方「在标签页编辑」补充。', 'No explanation notes yet.', '解説がありません。')}
                            </p>
                          )}
                        </div>

                        <div
                          className="px-5 py-3 border-t space-y-2"
                          style={{
                            backgroundColor: 'var(--side-bar-bg-color)',
                            borderColor: 'var(--subtle-border-color)',
                          }}
                        >
                          <div
                            className="text-[11px] flex items-center justify-between"
                            style={{ color: 'var(--muted-text-color)' }}
                          >
                            <span>
                              {pick('根据回忆流畅度评分，更新 FSRS-5 下次复习时间：', 'Rate your recall to update FSRS-5 schedule:', '思い出しやすさを評価：')}
                            </span>
                            <button
                              type="button"
                              onClick={() => setHeroExpanded(false)}
                              className="inline-flex items-center gap-0.5 hover:underline cursor-pointer"
                            >
                              <span>{pick('收起', 'Collapse', '閉じる')}</span>
                              <CaretDown size={11} className="rotate-180" />
                            </button>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {INLINE_RATINGS.map((spec) => {
                              const ivl = formatSrsInterval(
                                hero.summary.ratingPreviews[spec.rating].intervalDays,
                                locale
                              );
                              return (
                                <button
                                  key={spec.rating}
                                  type="button"
                                  onClick={() => {
                                    setHeroExpanded(false);
                                    onGradeConcept(hero.docId, spec.rating);
                                  }}
                                  className="rounded-lg border px-3 py-2 flex flex-col items-center gap-0.5 transition-colors hover:brightness-95 active:scale-[0.98] cursor-pointer"
                                  style={{
                                    backgroundColor: spec.bg,
                                    borderColor: spec.border,
                                    color: spec.color,
                                  }}
                                >
                                  <span className="text-[12.5px] font-bold">
                                    {pick(spec.zh, spec.en, spec.ja)}
                                  </span>
                                  <span className="text-[10.5px] font-semibold tabular-nums opacity-85">
                                    {ivl}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </motion.div>
              </AnimatePresence>
            ) : (
              <div
                className="rounded-2xl border border-dashed p-7 text-center space-y-3"
                style={{
                  borderColor: 'var(--border-color)',
                  backgroundColor: 'var(--side-bar-bg-color)',
                }}
              >
                <Brain size={32} weight="duotone" className="mx-auto opacity-45" />
                <div className="space-y-1">
                  <p className="text-[14px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                    {pick('概念空间还没有卡片', 'Your Concept Vault is Empty', '概念空間はまだ空です')}
                  </p>
                  <p
                    className="text-[12.5px] max-w-[440px] mx-auto leading-relaxed"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    {pick(
                      '在任意文档中选中不懂的概念点击「概念卡」，或点击上方「新建概念卡」沉淀你的第一个知识点，首页将每天用 Anki FSRS-5 算法为你推送最值得复习的卡片。',
                      'Extract concepts from any note or create your first Concept Card to unlock daily FSRS-5 spaced-repetition review.',
                      'ノートから概念カードを抽出するか新規作成すると、毎日 FSRS-5 で復習カードが推薦されます。'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNewConceptOpen(true)}
                  className="h-[34px] px-4 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent-color)',
                    color: '#ffffff',
                  }}
                >
                  <Plus size={14} weight="bold" />
                  <span>{pick('创建第一张概念卡', 'Create First Concept Card', '最初の概念カードを作成')}</span>
                </button>
              </div>
            )}

            {/* 4-Metric FSRS Mastery Summary */}
            {conceptDashboard.totalCount > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  {
                    label: pick('待复习 / 学习中', 'Due / Learning', '復習待ち'),
                    value: conceptDashboard.stats.dueCount,
                    color: '#dc2626',
                  },
                  {
                    label: pick('新概念卡', 'New Concepts', '新規'),
                    value: conceptDashboard.stats.newCount,
                    color: '#64748b',
                  },
                  {
                    label: pick('熟悉巩固中', 'Familiar', '定着中'),
                    value: conceptDashboard.stats.familiarCount,
                    color: '#2563eb',
                  },
                  {
                    label: pick('已长期掌握', 'Mastered', '習得済み'),
                    value: conceptDashboard.stats.masteredCount,
                    color: '#059669',
                  },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2"
                    style={{
                      backgroundColor: 'var(--bg-color)',
                      borderColor: 'var(--subtle-border-color)',
                    }}
                  >
                    <span
                      className="text-[11.5px] truncate"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      {stat.label}
                    </span>
                    <span
                      className="text-[17px] font-bold tabular-nums shrink-0"
                      style={{ color: stat.value > 0 ? stat.color : 'var(--muted-text-color)' }}
                    >
                      {stat.value}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            {/* Clean Concept Queue Grid */}
            {conceptDashboard.otherCards.length > 0 ? (
              <div className="space-y-2.5 pt-1">
                <h3
                  className="text-[12px] font-semibold"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  {pick('概念空间记忆队列（单击侧栏预览 · 双击打开标签页）', 'Concept Vault Queue (Click to peek · Double-click for Tab)', 'その他の概念カード')}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {conceptDashboard.otherCards.map((item) => {
                    const visual = getProficiencyVisualMeta(item.summary.level, locale);
                    return (
                      <div
                        key={item.docId}
                        onClick={() => {
                          if (gridClickTimerRef.current) {
                            clearTimeout(gridClickTimerRef.current);
                          }
                          gridClickTimerRef.current = setTimeout(() => {
                            gridClickTimerRef.current = null;
                            onOpenConceptInDrawer(item.docId);
                          }, 190);
                        }}
                        onDoubleClick={(e) => {
                          e.preventDefault();
                          if (gridClickTimerRef.current) {
                            clearTimeout(gridClickTimerRef.current);
                            gridClickTimerRef.current = null;
                          }
                          onOpenDocumentInTab(item.docId);
                        }}
                        className="group concept-card-surface rounded-xl border p-3.5 cursor-pointer flex flex-col justify-between gap-3"
                        style={{
                          borderColor: 'var(--subtle-border-color)',
                        }}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="space-y-1 min-w-0 flex-1">
                            <span
                              className="text-[13.5px] font-semibold truncate block"
                              style={{ color: 'var(--heading-color)' }}
                            >
                              {item.displayName}
                            </span>
                            {item.snippet ? (
                              <p
                                className="text-[11.5px] leading-relaxed line-clamp-2"
                                style={{ color: 'var(--muted-text-color)' }}
                              >
                                {item.snippet}
                              </p>
                            ) : null}
                          </div>

                          <ProficiencyRing
                            percent={item.summary.proficiencyScore}
                            color={visual.color}
                            size={30}
                            strokeWidth={3}
                            isNew={item.state.reps === 0}
                          />
                        </div>

                        <div className="flex items-center justify-between gap-1.5 text-[10.5px]">
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full font-medium"
                            style={{
                              backgroundColor: visual.bg,
                              color: visual.color,
                            }}
                          >
                            <span>{visual.label}</span>
                            {item.state.reps > 0 ? (
                              <span className="tabular-nums">{item.summary.proficiencyScore}%</span>
                            ) : null}
                          </span>

                          <div className="flex items-center gap-1.5">
                            <span
                              className="tabular-nums opacity-75"
                              style={{ color: 'var(--muted-text-color)' }}
                            >
                              {item.state.reps > 0
                                ? pick(`稳定 ${item.state.stability.toFixed(0)}天`, `S ${item.state.stability.toFixed(0)}d`, `安定 ${item.state.stability.toFixed(0)}日`)
                                : item.backlinkCount > 0
                                  ? pick(`${item.backlinkCount} 处引用`, `${item.backlinkCount} refs`, `${item.backlinkCount} 参照`)
                                  : pick('未复习', 'New', '新規')}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onStartConceptReview(item.docId);
                              }}
                              className="p-1 rounded-md opacity-70 group-hover:opacity-100 hover:bg-[var(--hover-bg)] transition-opacity cursor-pointer"
                              style={{ color: 'var(--accent-color)' }}
                              title={pick('立即回忆复习', 'Review now', '復習する')}
                            >
                              <Brain size={13} weight="duotone" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </section>

          {/* Bottom Quick Access: Pinned/Favorites & Recent Notes */}
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            <div
              className="rounded-xl border p-4 space-y-2.5"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--subtle-border-color)',
              }}
            >
              <div
                className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                style={{ color: 'var(--heading-color)' }}
              >
                <Star size={14} weight="duotone" style={{ color: '#f59e0b' }} />
                <span>{pick('置顶与收藏', 'Pinned & Favorites', 'ピン留め・お気に入り')}</span>
              </div>
              {pinnedAndFavoriteDocs.length === 0 ? (
                <p className="text-[12px] py-3 opacity-70" style={{ color: 'var(--muted-text-color)' }}>
                  {pick('暂无置顶或收藏文档，可在左侧目录树一键置顶/星标。', 'Pin or star documents in the sidebar for quick access here.', 'ピン留め・お気に入り文書はまだありません。')}
                </p>
              ) : (
                <div className="space-y-1">
                  {pinnedAndFavoriteDocs.map((doc) => {
                    const isPinned = pinnedDocIds.includes(doc.id);
                    const isFav = favoriteDocIds.includes(doc.id);
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => onOpenDocumentInTab(doc.id)}
                        className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <FileText size={13} className="shrink-0 opacity-70" />
                          <span className="text-[12.5px] font-medium truncate" style={{ color: 'var(--text-color)' }}>
                            {getConceptDisplayName(doc.title)}
                          </span>
                        </span>
                        <span className="flex items-center gap-1 shrink-0 text-[11px]" style={{ color: 'var(--muted-text-color)' }}>
                          {isPinned ? <PushPin size={11} weight="fill" style={{ color: 'var(--accent-color)' }} /> : null}
                          {isFav ? <Star size={11} weight="fill" style={{ color: '#f59e0b' }} /> : null}
                          <span className="hidden sm:inline opacity-70">{doc.folder || 'Root'}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div
              className="rounded-xl border p-4 space-y-2.5"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--subtle-border-color)',
              }}
            >
              <div
                className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                style={{ color: 'var(--heading-color)' }}
              >
                <Clock size={14} weight="duotone" style={{ color: 'var(--accent-color)' }} />
                <span>{pick('最近编辑', 'Recently Edited', '最近のノート')}</span>
              </div>
              {recentRegularDocs.length === 0 ? (
                <p className="text-[12px] py-3 opacity-70" style={{ color: 'var(--muted-text-color)' }}>
                  {pick('还没有文档，点击右上角「新建文档」开始写作。', 'No documents yet. Click "New Note" to start writing.', 'ドキュメントがありません。')}
                </p>
              ) : (
                <div className="space-y-1">
                  {recentRegularDocs.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => onOpenDocumentInTab(doc.id)}
                      className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <FileText size={13} className="shrink-0 opacity-70" />
                        <span className="text-[12.5px] font-medium truncate" style={{ color: 'var(--text-color)' }}>
                          {getConceptDisplayName(doc.title)}
                        </span>
                      </span>
                      <span className="text-[11px] tabular-nums shrink-0 opacity-70" style={{ color: 'var(--muted-text-color)' }}>
                        {formatShortDate(doc.updatedAt)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </MotionConfig>
  );
};
