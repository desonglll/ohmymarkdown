import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  Brain,
  CheckCircle,
  Eye,
  LinkSimple,
  Sparkle,
  X,
} from '@phosphor-icons/react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui';
import type { MarkdownDocument } from '../types';
import { useI18n } from '../i18n';
import { extractFrontmatter } from '../editor/frontmatter/frontmatterManager';
import {
  computeBacklinks,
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
import { ProficiencyRing } from './ProficiencyRing';

export interface ConceptReviewModalProps {
  open: boolean;
  documents: MarkdownDocument[];
  /** Optional concept card ID to focus first in the study queue */
  initialFocusDocId: string | null;
  reviewedTodayCount: number;
  onGradeConcept: (docId: string, rating: SrsRating) => void;
  onResetConceptSrs: (docId: string) => void;
  onOpenConceptEditor: (docId: string) => void;
  onClose: () => void;
}

interface RatingButtonSpec {
  rating: SrsRating;
  keyHint: string;
  zh: string;
  en: string;
  ja: string;
  subZh: string;
  subEn: string;
  color: string;
  bg: string;
  border: string;
}

const RATING_SPECS: readonly RatingButtonSpec[] = [
  {
    rating: 1,
    keyHint: '1',
    zh: '重来',
    en: 'Again',
    ja: 'もう一度',
    subZh: '没想起来',
    subEn: 'Forgot',
    color: '#dc2626',
    bg: 'rgba(220, 38, 38, 0.08)',
    border: 'rgba(220, 38, 38, 0.26)',
  },
  {
    rating: 2,
    keyHint: '2',
    zh: '困难',
    en: 'Hard',
    ja: '難しい',
    subZh: '勉强回忆',
    subEn: 'Struggled',
    color: '#d97706',
    bg: 'rgba(217, 119, 6, 0.08)',
    border: 'rgba(217, 119, 6, 0.26)',
  },
  {
    rating: 3,
    keyHint: '3',
    zh: '良好',
    en: 'Good',
    ja: '正解',
    subZh: '正常想起',
    subEn: 'Recalled',
    color: '#059669',
    bg: 'rgba(5, 150, 105, 0.09)',
    border: 'rgba(5, 150, 105, 0.28)',
  },
  {
    rating: 4,
    keyHint: '4',
    zh: '简单',
    en: 'Easy',
    ja: '簡単',
    subZh: '脱口而出',
    subEn: 'Effortless',
    color: '#2563eb',
    bg: 'rgba(37, 99, 235, 0.08)',
    border: 'rgba(37, 99, 235, 0.26)',
  },
];

export const ConceptReviewModal: React.FC<ConceptReviewModalProps> = ({
  open,
  documents,
  initialFocusDocId,
  reviewedTodayCount,
  onGradeConcept,
  onResetConceptSrs,
  onOpenConceptEditor,
  onClose,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = useCallback(
    (zh: string, en: string, ja: string) => (isZh ? zh : isJa ? ja : en),
    [isZh, isJa]
  );

  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [cursorIndex, setCursorIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [sessionReviewedCount, setSessionReviewedCount] = useState(0);
  const [sessionAgainCount, setSessionAgainCount] = useState(0);
  const [renderedHtml, setRenderedHtml] = useState<string>('');
  const [renderingBack, setRenderingBack] = useState(false);

  const conceptDocs = useMemo(
    () => documents.filter((d) => isSubpageDocument(d)),
    [documents]
  );

  const buildRankedQueue = useCallback(
    (focusId: string | null, includeUpcoming: boolean): string[] => {
      const now = Date.now();
      const candidates = conceptDocs.map((doc) => {
        const state = readConceptSrsState(doc.content);
        const summary = computeProficiencySummary(state, now);
        const backlinks = computeBacklinks(documents, doc);
        return {
          docId: doc.id,
          state,
          summary,
          backlinkCount: backlinks.length,
          updatedAt: doc.updatedAt,
        };
      });

      const ranked = rankConceptStudyQueue(candidates, { includeUpcoming });
      const ids = ranked.map((c) => c.docId);

      if (focusId && conceptDocs.some((d) => d.id === focusId)) {
        return [focusId, ...ids.filter((id) => id !== focusId)];
      }
      if (ids.length === 0 && includeUpcoming) {
        return conceptDocs.map((d) => d.id);
      }
      return ids;
    },
    [conceptDocs, documents]
  );

  useEffect(() => {
    if (!open) return;
    let nextQueue = buildRankedQueue(initialFocusDocId, false);
    if (nextQueue.length === 0 && conceptDocs.length > 0) {
      nextQueue = buildRankedQueue(initialFocusDocId, true);
    }
    setQueueIds(nextQueue);
    setCursorIndex(0);
    setRevealed(false);
    setSessionReviewedCount(0);
    setSessionAgainCount(0);
  }, [open, initialFocusDocId]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentDocId = queueIds[cursorIndex] ?? null;
  const currentDoc = useMemo(
    () => (currentDocId ? documents.find((d) => d.id === currentDocId) ?? null : null),
    [documents, currentDocId]
  );

  const currentMeta = useMemo(() => {
    if (!currentDoc) return null;
    const now = Date.now();
    const state = readConceptSrsState(currentDoc.content);
    const summary = computeProficiencySummary(state, now);
    const visual = getProficiencyVisualMeta(summary.level, locale);
    const displayName = getConceptDisplayName(currentDoc.title);
    const parentMeta = getSubpageParentMeta(currentDoc);
    const backlinks = computeBacklinks(documents, currentDoc);
    const referrerDocCount = new Set(backlinks.map((b) => b.docId)).size;
    const bodyMarkdown = extractFrontmatter(currentDoc.content).body.trim();
    return {
      state,
      summary,
      visual,
      displayName,
      parentMeta,
      backlinks,
      referrerDocCount,
      bodyMarkdown,
    };
  }, [currentDoc, documents, locale]);

  // Pre-render the current card's explanation smoothly so revealing is instant
  useEffect(() => {
    if (!open || !currentMeta) {
      setRenderedHtml('');
      return;
    }
    if (!currentMeta.bodyMarkdown) {
      setRenderedHtml('');
      setRenderingBack(false);
      return;
    }
    let cancelled = false;
    setRenderingBack(true);
    void import('../editor/export')
      .then(({ renderMarkdownToHtml }) =>
        renderMarkdownToHtml(currentMeta.bodyMarkdown)
      )
      .then((html) => {
        if (!cancelled) {
          setRenderedHtml(html);
          setRenderingBack(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRenderedHtml('');
          setRenderingBack(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, currentDocId, currentMeta?.bodyMarkdown]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleGrade = useCallback(
    (rating: SrsRating) => {
      if (!currentDoc) return;
      onGradeConcept(currentDoc.id, rating);
      setSessionReviewedCount((c) => c + 1);
      if (rating === 1) {
        setSessionAgainCount((c) => c + 1);
        setQueueIds((prev) => {
          const remaining = prev.slice(cursorIndex + 1);
          if (remaining.includes(currentDoc.id)) return prev;
          return [...prev, currentDoc.id];
        });
      }
      setRevealed(false);
      setCursorIndex((i) => i + 1);
    },
    [currentDoc, cursorIndex, onGradeConcept]
  );

  // Keyboard shortcuts: Space/Enter reveal, 1-4 grade
  useEffect(() => {
    if (!open || !currentDoc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (!revealed && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        setRevealed(true);
        return;
      }
      if (revealed && (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')) {
        e.preventDefault();
        handleGrade(Number(e.key) as SrsRating);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, currentDoc, revealed, handleGrade]);

  const isSessionComplete = open && queueIds.length > 0 && cursorIndex >= queueIds.length;
  const totalInQueue = queueIds.length;
  const progressPct =
    totalInQueue > 0 ? Math.min(100, Math.round((cursorIndex / totalInQueue) * 100)) : 100;
  const accuracyPct =
    sessionReviewedCount > 0
      ? Math.round(((sessionReviewedCount - sessionAgainCount) / sessionReviewedCount) * 100)
      : 100;

  return (
    <MotionConfig reducedMotion="user">
      <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
        <DialogContent
          showCloseButton={false}
          className="max-w-[740px] w-[94vw] max-h-[88vh] p-0 overflow-hidden flex flex-col gap-0 rounded-2xl border shadow-2xl"
          style={{
            backgroundColor: 'var(--bg-color)',
            borderColor: 'var(--border-color)',
            color: 'var(--text-color)',
          }}
        >
          <DialogTitle className="sr-only">
            {pick('概念空间 FSRS 间隔重复记忆复习', 'Concept Vault FSRS Active Recall Review', '概念空間 FSRS 記憶復習')}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {pick(
              '基于 Anki FSRS-5 记忆算法进行主动回忆复习与熟练度评估。',
              'Active recall review powered by Anki FSRS-5 spaced repetition scheduling.',
              'Anki FSRS-5 アルゴリズムによる概念カードの復習。'
            )}
          </DialogDescription>

          {/* Header */}
          <div
            className="shrink-0 px-5 py-3 border-b flex items-center justify-between gap-3"
            style={{
              backgroundColor: 'var(--panel-bg-color)',
              borderColor: 'var(--border-color)',
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--accent-color) 14%, transparent)',
                  color: 'var(--accent-color)',
                }}
              >
                <Brain size={16} weight="duotone" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className="text-[13.5px] font-semibold truncate"
                    style={{ color: 'var(--heading-color)' }}
                  >
                    {pick('概念空间 · 主动回忆复习', 'Concept Vault · Active Recall', '概念空間 · アクティブリコール')}
                  </span>
                  <span
                    className="px-1.5 py-[1px] rounded text-[10px] font-mono font-medium shrink-0"
                    style={{
                      backgroundColor: 'var(--hover-bg)',
                      color: 'var(--muted-text-color)',
                    }}
                  >
                    FSRS-5
                  </span>
                </div>
                <div
                  className="text-[11px] tabular-nums"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  {isSessionComplete
                    ? pick(
                        `本轮复习完成 · 今日累计 ${reviewedTodayCount} 张`,
                        `Session complete · ${reviewedTodayCount} reviewed today`,
                        `セッション完了 · 本日 ${reviewedTodayCount} 枚`
                      )
                    : totalInQueue > 0
                      ? pick(
                          `第 ${Math.min(cursorIndex + 1, totalInQueue)} / ${totalInQueue} 张 · 今日已完成 ${reviewedTodayCount} 张`,
                          `Card ${Math.min(cursorIndex + 1, totalInQueue)} of ${totalInQueue} · ${reviewedTodayCount} today`,
                          `${Math.min(cursorIndex + 1, totalInQueue)} / ${totalInQueue} 枚目 · 本日 ${reviewedTodayCount} 枚`
                        )
                      : pick('暂无概念卡', 'No concept cards yet', '概念カードがありません')}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {currentDoc && currentMeta ? (
                <>
                  {currentMeta.state.reps > 0 ? (
                    <button
                      type="button"
                      onClick={() => onResetConceptSrs(currentDoc.id)}
                      className="h-[28px] px-2 rounded-md text-[11.5px] inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                      style={{ color: 'var(--muted-text-color)' }}
                      title={pick('重置当前概念卡的 FSRS 熟练度进度', 'Reset SRS progress', '進捗をリセット')}
                    >
                      <ArrowCounterClockwise size={13} />
                      <span className="hidden sm:inline">{pick('重置', 'Reset', 'リセット')}</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      onOpenConceptEditor(currentDoc.id);
                      onClose();
                    }}
                    className="h-[28px] px-2.5 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                    style={{ color: 'var(--accent-color)' }}
                  >
                    <ArrowSquareOut size={13} />
                    <span>{pick('编辑卡片', 'Edit Card', '編集')}</span>
                  </button>
                </>
              ) : null}

              <button
                type="button"
                onClick={onClose}
                className="w-[28px] h-[28px] rounded-md flex items-center justify-center hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{ color: 'var(--muted-text-color)' }}
                aria-label={pick('关闭', 'Close', '閉じる')}
              >
                <X size={15} weight="bold" />
              </button>
            </div>
          </div>

          {/* Clean Progress Line */}
          <div
            className="h-[3px] w-full shrink-0 overflow-hidden"
            style={{ backgroundColor: 'var(--subtle-border-color)' }}
          >
            <div
              className="h-full transition-[width] duration-200 ease-out"
              style={{
                width: `${progressPct}%`,
                backgroundColor: 'var(--accent-color)',
              }}
            />
          </div>

          {/* Body */}
          {conceptDocs.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center px-8 py-14 text-center space-y-3">
              <Brain size={40} weight="duotone" className="opacity-40" />
              <p className="text-[15px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                {pick('概念空间里还没有卡片', 'No Concept Cards Yet', '概念カードがまだありません')}
              </p>
              <p className="text-[13px] max-w-[420px] leading-relaxed" style={{ color: 'var(--muted-text-color)' }}>
                {pick(
                  '在文档中选中任意知识点点击「概念卡」，或在左侧「概念空间」新建概念详解后，即可基于 FSRS 算法开启科学记忆复习。',
                  'Select any concept in your notes and extract a Concept Card to start FSRS spaced-repetition learning.',
                  'ノート内で用語を選択して概念カードを作成すると、FSRS 復習を開始できます。'
                )}
              </p>
            </div>
          ) : isSessionComplete ? (
            <div className="flex-1 flex flex-col items-center justify-center px-8 py-12 text-center space-y-5">
              <div className="relative">
                <ProficiencyRing
                  percent={accuracyPct}
                  color="#059669"
                  size={80}
                  strokeWidth={5.5}
                  label={`${accuracyPct}%`}
                />
                <span
                  className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full flex items-center justify-center"
                  style={{ backgroundColor: '#059669', color: '#ffffff' }}
                >
                  <CheckCircle size={15} weight="fill" />
                </span>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-[19px] font-bold" style={{ color: 'var(--heading-color)' }}>
                  {pick('本轮记忆复习已完成', 'Review Session Complete', '復習セッション完了')}
                </h3>
                <p className="text-[13px]" style={{ color: 'var(--muted-text-color)' }}>
                  {pick(
                    `回忆正确率 ${accuracyPct}% · 本轮共评估 ${sessionReviewedCount} 次（${sessionReviewedCount - sessionAgainCount} 次记住，${sessionAgainCount} 次重来）`,
                    `${accuracyPct}% recall accuracy · ${sessionReviewedCount} ratings (${sessionReviewedCount - sessionAgainCount} recalled, ${sessionAgainCount} again)`,
                    `正答率 ${accuracyPct}% · 合計 ${sessionReviewedCount} 回の評価`
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const allPractice = buildRankedQueue(null, true);
                    setQueueIds(allPractice);
                    setCursorIndex(0);
                    setRevealed(false);
                    setSessionReviewedCount(0);
                    setSessionAgainCount(0);
                  }}
                  className="h-[34px] px-4 rounded-lg border text-[12.5px] font-medium hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                  style={{
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-color)',
                  }}
                >
                  {pick('提前巩固全部概念卡', 'Practice All Concepts', 'すべての概念カードを練習')}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-[34px] px-5 rounded-lg text-[12.5px] font-semibold cursor-pointer transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--accent-color)',
                    color: '#ffffff',
                  }}
                >
                  {pick('完成并返回', 'Done', '完了')}
                </button>
              </div>
            </div>
          ) : currentDoc && currentMeta ? (
            <>
              <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={`${currentDoc.id}-${cursorIndex}`}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                    className="space-y-5"
                  >
                    {/* Front Prompt Header */}
                    <div
                      className="rounded-xl border px-5 py-4 flex items-start justify-between gap-4"
                      style={{
                        backgroundColor: 'var(--side-bar-bg-color)',
                        borderColor: 'var(--subtle-border-color)',
                      }}
                    >
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                            style={{
                              backgroundColor: currentMeta.visual.bg,
                              color: currentMeta.visual.color,
                              border: `1px solid ${currentMeta.visual.border}`,
                            }}
                          >
                            <Sparkle size={11} weight="fill" />
                            <span>{currentMeta.visual.label}</span>
                          </span>

                          {currentMeta.parentMeta.parentTitle ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px]"
                              style={{
                                backgroundColor: 'var(--bg-color)',
                                color: 'var(--muted-text-color)',
                                border: '1px solid var(--subtle-border-color)',
                              }}
                            >
                              <LinkSimple size={11} />
                              <span>{currentMeta.parentMeta.parentTitle}</span>
                            </span>
                          ) : null}

                          {currentMeta.backlinks.length > 0 ? (
                            <span
                              className="text-[11px] tabular-nums"
                              style={{ color: 'var(--accent-color)' }}
                            >
                              {pick(
                                `${currentMeta.referrerDocCount} 篇文档 · ${currentMeta.backlinks.length} 处引用`,
                                `${currentMeta.backlinks.length}× in ${currentMeta.referrerDocCount} note(s)`,
                                `${currentMeta.backlinks.length} 箇所で参照`
                              )}
                            </span>
                          ) : null}
                        </div>

                        <h2
                          className="text-[24px] font-bold tracking-tight leading-snug"
                          style={{ color: 'var(--heading-color)' }}
                        >
                          {currentMeta.displayName}
                        </h2>

                        <div
                          className="text-[11px] tabular-nums"
                          style={{ color: 'var(--muted-text-color)' }}
                        >
                          {currentMeta.state.reps > 0
                            ? pick(
                                `保留率 R ${Math.round(currentMeta.summary.retrievability * 100)}% · 稳定度 S ${currentMeta.state.stability.toFixed(1)} 天 · 难度 D ${currentMeta.state.difficulty.toFixed(1)} · 复习 ${currentMeta.state.reps} / 遗忘 ${currentMeta.state.lapses}`,
                                `R ${Math.round(currentMeta.summary.retrievability * 100)}% · S ${currentMeta.state.stability.toFixed(1)}d · D ${currentMeta.state.difficulty.toFixed(1)} · ${currentMeta.state.reps} reps / ${currentMeta.state.lapses} lapses`,
                                `保持率 ${Math.round(currentMeta.summary.retrievability * 100)}% · 安定性 ${currentMeta.state.stability.toFixed(1)}日`
                              )
                            : pick('首次学习 · 建立初始记忆稳定度', 'First recall · Initializing FSRS memory', '初回学習')}
                        </div>
                      </div>

                      <ProficiencyRing
                        percent={currentMeta.summary.proficiencyScore}
                        color={currentMeta.visual.color}
                        size={48}
                        strokeWidth={4}
                        isNew={currentMeta.state.reps === 0}
                      />
                    </div>

                    {/* Recall Prompt OR Revealed Explanation */}
                    {!revealed ? (
                      <div className="py-10 flex flex-col items-center justify-center text-center space-y-4">
                        <p
                          className="text-[13px] max-w-[440px] leading-relaxed"
                          style={{ color: 'var(--muted-text-color)' }}
                        >
                          {pick(
                            '先在脑海里主动回忆它的核心定义、数学公式或应用场景，再点击下方按钮对照详解笔记。',
                            'Try to actively recall the definition, formula, or mental model before showing your explanation.',
                            'まず頭の中で定義や数式を思い出してから、解答を表示してください。'
                          )}
                        </p>
                        <button
                          type="button"
                          onClick={() => setRevealed(true)}
                          className="h-[38px] px-6 rounded-xl text-[13.5px] font-semibold inline-flex items-center gap-2 cursor-pointer transition-opacity hover:opacity-90"
                          style={{
                            backgroundColor: 'var(--accent-color)',
                            color: '#ffffff',
                          }}
                        >
                          <Eye size={16} weight="bold" />
                          <span>{pick('显示详解答案', 'Show Explanation', '解答を表示')}</span>
                          <kbd className="ml-1 px-1.5 py-0.5 rounded text-[10.5px] font-mono bg-white/20">
                            Space
                          </kbd>
                        </button>
                      </div>
                    ) : (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.16, ease: 'easeOut' }}
                        className="rounded-xl border px-5 py-4"
                        style={{
                          backgroundColor: 'var(--bg-color)',
                          borderColor: 'var(--border-color)',
                        }}
                      >
                        <div
                          className="text-[11px] font-semibold uppercase tracking-wider mb-3"
                          style={{ color: 'var(--muted-text-color)' }}
                        >
                          {pick('详解笔记对照', 'Concept Explanation', '概念解説')}
                        </div>
                        {renderingBack ? (
                          <div
                            className="py-6 text-center text-[12.5px] opacity-70"
                            style={{ color: 'var(--muted-text-color)' }}
                          >
                            {pick('正在渲染 Markdown 与公式…', 'Rendering Markdown & math…', 'レンダリング中…')}
                          </div>
                        ) : renderedHtml ? (
                          <div
                            className="typomark-review-prose prose prose-sm max-w-none leading-relaxed text-[14px] select-text"
                            style={{ color: 'var(--text-color)' }}
                            dangerouslySetInnerHTML={{ __html: renderedHtml }}
                          />
                        ) : (
                          <div
                            className="py-6 text-center text-[12.5px]"
                            style={{ color: 'var(--muted-text-color)' }}
                          >
                            {pick(
                              '这张概念卡还没有编写正文详解，点击右上角「编辑卡片」补充吧。',
                              'This concept card has no explanation body yet. Click "Edit Card" above to add notes.',
                              'まだ解説が書かれていません。右上の「編集」から追加できます。'
                            )}
                          </div>
                        )}
                      </motion.div>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>

              {/* Clean 4-Grade Rating Footer */}
              {revealed ? (
                <div
                  className="shrink-0 px-5 py-3.5 border-t space-y-2"
                  style={{
                    backgroundColor: 'var(--panel-bg-color)',
                    borderColor: 'var(--border-color)',
                  }}
                >
                  <div
                    className="text-[11px] text-center"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    {pick(
                      '按回忆流畅度评分（快捷键 1–4），FSRS-5 自动规划下一次复习时间',
                      'Rate recall fluency (keys 1–4) · FSRS-5 schedules your optimal next interval',
                      '思い出しやすさを評価（キー 1–4）'
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {RATING_SPECS.map((spec) => {
                      const preview = currentMeta.summary.ratingPreviews[spec.rating];
                      const intervalLabel = formatSrsInterval(preview.intervalDays, locale);
                      return (
                        <button
                          key={spec.rating}
                          type="button"
                          onClick={() => handleGrade(spec.rating)}
                          className="rounded-xl border px-3 py-2.5 flex flex-col items-center gap-0.5 transition-colors hover:brightness-95 active:scale-[0.98] cursor-pointer"
                          style={{
                            backgroundColor: spec.bg,
                            borderColor: spec.border,
                            color: spec.color,
                          }}
                        >
                          <div className="flex items-center gap-1.5 text-[13px] font-bold">
                            <kbd
                              className="px-1 py-0.2 rounded text-[10px] font-mono opacity-75"
                              style={{ backgroundColor: 'rgba(0,0,0,0.06)' }}
                            >
                              {spec.keyHint}
                            </kbd>
                            <span>{pick(spec.zh, spec.en, spec.ja)}</span>
                          </div>
                          <span className="text-[11.5px] font-semibold tabular-nums">
                            {intervalLabel}
                          </span>
                          <span className="text-[10px] opacity-75">
                            {isZh ? spec.subZh : spec.subEn}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </MotionConfig>
  );
};
