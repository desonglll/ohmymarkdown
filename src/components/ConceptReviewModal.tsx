import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  MotionConfig,
  useMotionValue,
  useTransform,
  type PanInfo,
} from 'motion/react';
import {
  ArrowCounterClockwise,
  ArrowsHorizontal,
  ArrowSquareOut,
  Brain,
  CheckCircle,
  Eye,
  FlipHorizontal,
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
  exitX: number;
  exitY: number;
  exitRotate: number;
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
    bg: 'rgba(220, 38, 38, 0.09)',
    border: 'rgba(220, 38, 38, 0.28)',
    exitX: -280,
    exitY: 16,
    exitRotate: -11,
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
    bg: 'rgba(217, 119, 6, 0.09)',
    border: 'rgba(217, 119, 6, 0.28)',
    exitX: -170,
    exitY: 24,
    exitRotate: -6,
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
    bg: 'rgba(5, 150, 105, 0.1)',
    border: 'rgba(5, 150, 105, 0.3)',
    exitX: 260,
    exitY: -10,
    exitRotate: 9,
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
    bg: 'rgba(37, 99, 235, 0.09)',
    border: 'rgba(37, 99, 235, 0.28)',
    exitX: 320,
    exitY: -32,
    exitRotate: 13,
  },
];

const SPEC_BY_RATING: Record<SrsRating, RatingButtonSpec> = {
  1: RATING_SPECS[0],
  2: RATING_SPECS[1],
  3: RATING_SPECS[2],
  4: RATING_SPECS[3],
};

interface FlashcardStageProps {
  cardKey: string;
  revealed: boolean;
  exitSpec: RatingButtonSpec;
  displayName: string;
  visual: ReturnType<typeof getProficiencyVisualMeta>;
  state: ReturnType<typeof readConceptSrsState>;
  summary: ReturnType<typeof computeProficiencySummary>;
  parentTitle: string | null;
  backlinkCount: number;
  referrerDocCount: number;
  renderedHtml: string;
  renderingBack: boolean;
  locale: 'zh-CN' | 'en' | 'ja';
  pick: (zh: string, en: string, ja: string) => string;
  onFlip: (next: boolean) => void;
  onSwipeGrade: (rating: SrsRating) => void;
}

const FlashcardStage: React.FC<FlashcardStageProps> = ({
  revealed,
  exitSpec,
  displayName,
  visual,
  state,
  summary,
  parentTitle,
  backlinkCount,
  referrerDocCount,
  renderedHtml,
  renderingBack,
  locale,
  pick,
  onFlip,
  onSwipeGrade,
}) => {
  const dragX = useMotionValue(0);
  const dragRotate = useTransform(dragX, [-220, 0, 220], [-9, 0, 9]);
  const leftStampOpacity = useTransform(dragX, [-130, -35, 0], [1, 0.45, 0]);
  const rightStampOpacity = useTransform(dragX, [0, 35, 130], [0, 0.45, 1]);
  const swipeScale = useTransform(dragX, [-220, 0, 220], [0.985, 1, 0.985]);

  const handleDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (!revealed) return;
    if (info.offset.x <= -110 || info.velocity.x <= -520) {
      onSwipeGrade(1);
    } else if (info.offset.x >= 110 || info.velocity.x >= 520) {
      onSwipeGrade(3);
    }
  };

  return (
    <motion.div
      drag={revealed ? 'x' : false}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.42}
      onDragEnd={handleDragEnd}
      style={{
        x: dragX,
        rotate: dragRotate,
        scale: swipeScale,
      }}
      initial={{ opacity: 0, y: 22, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{
        opacity: 0,
        x: exitSpec.exitX,
        y: exitSpec.exitY,
        rotate: exitSpec.exitRotate,
        scale: 0.94,
        transition: { duration: 0.24, ease: [0.32, 0.72, 0, 1] },
      }}
      transition={{ type: 'spring', stiffness: 360, damping: 30, mass: 0.85 }}
      className="relative z-10 w-full concept-flip-scene"
    >
      {/* Live Swipe Direction Feedback Stamps (only visible while dragging revealed card) */}
      {revealed ? (
        <>
          <motion.div
            style={{ opacity: leftStampOpacity }}
            className="pointer-events-none absolute top-4 left-4 z-30 px-3 py-1 rounded-lg border-2 font-bold text-[13px] tracking-wide -rotate-6"
          >
            <span
              className="px-2 py-0.5 rounded-md border"
              style={{
                backgroundColor: 'rgba(220, 38, 38, 0.14)',
                borderColor: '#dc2626',
                color: '#dc2626',
              }}
            >
              ← {pick('重来 · Again', 'Again', 'もう一度')}
            </span>
          </motion.div>
          <motion.div
            style={{ opacity: rightStampOpacity }}
            className="pointer-events-none absolute top-4 right-4 z-30 px-3 py-1 rounded-lg font-bold text-[13px] tracking-wide rotate-6"
          >
            <span
              className="px-2 py-0.5 rounded-md border"
              style={{
                backgroundColor: 'rgba(5, 150, 105, 0.15)',
                borderColor: '#059669',
                color: '#059669',
              }}
            >
              {pick('良好 · Good', 'Good', '正解')} →
            </span>
          </motion.div>
        </>
      ) : null}

      {/* 3D Flip Container */}
      <div className={`concept-flip-inner ${revealed ? 'is-flipped' : ''}`}>
        {/* ======================== FRONT FACE (RECALL) ======================== */}
        <div
          onClick={() => {
            if (!revealed) onFlip(true);
          }}
          className={`concept-flip-face concept-deck-hero rounded-2xl border p-6 sm:p-8 flex flex-col justify-between min-h-[340px] sm:min-h-[380px] transition-colors ${
            revealed ? 'pointer-events-none' : 'cursor-pointer'
          }`}
          style={{
            backgroundColor: 'var(--bg-color)',
            borderColor: 'color-mix(in srgb, var(--accent-color) 26%, var(--border-color))',
            position: revealed ? 'absolute' : 'relative',
            inset: revealed ? 0 : undefined,
          }}
        >
          {/* Top Mastery & Telemetry Bar */}
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                  style={{
                    backgroundColor: visual.bg,
                    color: visual.color,
                    border: `1px solid ${visual.border}`,
                  }}
                >
                  <Sparkle size={11} weight="fill" />
                  <span>{visual.label}</span>
                </span>

                {parentTitle ? (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px]"
                    style={{
                      backgroundColor: 'var(--side-bar-bg-color)',
                      color: 'var(--muted-text-color)',
                      border: '1px solid var(--subtle-border-color)',
                    }}
                  >
                    <LinkSimple size={11} />
                    <span className="truncate max-w-[160px]">{parentTitle}</span>
                  </span>
                ) : null}

                {backlinkCount > 0 ? (
                  <span
                    className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] tabular-nums"
                    style={{
                      backgroundColor: 'color-mix(in srgb, var(--accent-color) 9%, transparent)',
                      color: 'var(--accent-color)',
                    }}
                  >
                    {pick(
                      `${referrerDocCount} 篇文档 · ${backlinkCount} 处引用`,
                      `${backlinkCount}× in ${referrerDocCount} note(s)`,
                      `${backlinkCount} 箇所で参照`
                    )}
                  </span>
                ) : null}
              </div>

              {state.reps > 0 ? (
                <div
                  className="flex items-center gap-2 text-[11px] tabular-nums"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  <span>R {Math.round(summary.retrievability * 100)}%</span>
                  <span>·</span>
                  <span>S {state.stability.toFixed(1)}d</span>
                  <span>·</span>
                  <span>D {state.difficulty.toFixed(1)}</span>
                  <span>·</span>
                  <span>
                    {pick(
                      `复习 ${state.reps} / 遗忘 ${state.lapses}`,
                      `${state.reps} reps / ${state.lapses} lapses`,
                      `${state.reps}回 / 忘却${state.lapses}`
                    )}
                  </span>
                </div>
              ) : (
                <div className="text-[11px]" style={{ color: 'var(--muted-text-color)' }}>
                  {pick('首次学习 · FSRS-5 将在本次评估后建立记忆曲线', 'First recall · Initializing FSRS-5 memory curve', '初回学習')}
                </div>
              )}
            </div>

            <ProficiencyRing
              percent={summary.proficiencyScore}
              color={visual.color}
              size={48}
              strokeWidth={4}
              isNew={state.reps === 0}
            />
          </div>

          {/* Center Prompt Focal Point */}
          <div className="my-auto py-8 text-center space-y-3">
            <h2
              className="text-[28px] sm:text-[34px] font-bold tracking-tight leading-snug break-words"
              style={{ color: 'var(--heading-color)' }}
            >
              {displayName}
            </h2>
            <p
              className="text-[13px] max-w-[430px] mx-auto leading-relaxed"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {pick(
                '先在脑海里主动复述它的核心定义、公式与应用场景，准备好后点击卡片翻转对照。',
                'Actively recall the definition, key formula, or mental model — click the card when ready to flip.',
                '頭の中で定義や数式を思い出してから、カードをクリックして解答を確認してください。'
              )}
            </p>
          </div>

          {/* Bottom Tactile Flip Cue */}
          <div className="flex items-center justify-center pt-2">
            <motion.button
              type="button"
              whileHover={{ scale: 1.025, y: -1 }}
              whileTap={{ scale: 0.97 }}
              onClick={(e) => {
                e.stopPropagation();
                onFlip(true);
              }}
              className="h-[40px] px-6 rounded-xl text-[13.5px] font-semibold inline-flex items-center gap-2 cursor-pointer shadow-sm"
              style={{
                backgroundColor: 'var(--accent-color)',
                color: '#ffffff',
              }}
            >
              <Eye size={16} weight="bold" />
              <span>{pick('翻转查看详解', 'Flip to Reveal', 'カードをめくる')}</span>
              <kbd className="ml-1 px-1.5 py-0.5 rounded text-[10.5px] font-mono bg-white/20">
                Space
              </kbd>
            </motion.button>
          </div>
        </div>

        {/* ======================== BACK FACE (EXPLANATION) ======================== */}
        <div
          className={`concept-flip-face concept-flip-back concept-deck-hero rounded-2xl border flex flex-col min-h-[340px] sm:min-h-[380px] max-h-[52vh] overflow-hidden ${
            revealed ? '' : 'pointer-events-none'
          }`}
          style={{
            backgroundColor: 'var(--bg-color)',
            borderColor: 'var(--border-color)',
            position: revealed ? 'relative' : 'absolute',
            inset: revealed ? undefined : 0,
          }}
        >
          {/* Back Header */}
          <div
            className="shrink-0 px-5 py-3 border-b flex items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--side-bar-bg-color)',
              borderColor: 'var(--subtle-border-color)',
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <ProficiencyRing
                percent={summary.proficiencyScore}
                color={visual.color}
                size={28}
                strokeWidth={3}
                isNew={state.reps === 0}
              />
              <span
                className="text-[15px] font-bold truncate"
                style={{ color: 'var(--heading-color)' }}
              >
                {displayName}
              </span>
              <span
                className="px-1.5 py-[1px] rounded-full text-[10px] font-semibold shrink-0"
                style={{ backgroundColor: visual.bg, color: visual.color }}
              >
                {visual.label}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span
                className="hidden sm:inline-flex items-center gap-1 text-[10.5px] opacity-65"
                style={{ color: 'var(--muted-text-color)' }}
                title={pick('支持左右拖拽卡片快速评分', 'Drag card left/right to grade', '左右ドラッグで評価')}
              >
                <ArrowsHorizontal size={11} />
                <span>{pick('可左右滑动评分', 'Swipe to grade', 'スワイプ評価')}</span>
              </span>
              <button
                type="button"
                onClick={() => onFlip(false)}
                className="h-[24px] px-2 rounded-md text-[11px] inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{ color: 'var(--muted-text-color)' }}
                title={pick('翻回正面 (F)', 'Flip back to front (F)', '表面へ戻す (F)')}
              >
                <FlipHorizontal size={12} weight="bold" />
                <span>{pick('正面', 'Front', '表面')}</span>
              </button>
            </div>
          </div>

          {/* Scrollable Rendered Explanation Body */}
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 select-text">
            {renderingBack ? (
              <div
                className="py-10 text-center text-[12.5px] opacity-70"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {pick('正在渲染 Markdown 与公式…', 'Rendering Markdown & math…', 'レンダリング中…')}
              </div>
            ) : renderedHtml ? (
              <div
                className="typomark-review-prose prose prose-sm max-w-none leading-relaxed text-[14px]"
                style={{ color: 'var(--text-color)' }}
                dangerouslySetInnerHTML={{ __html: renderedHtml }}
              />
            ) : (
              <div
                className="py-10 text-center text-[12.5px]"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {pick(
                  '这张概念卡还没有编写正文详解，点击右上角「编辑卡片」补充吧。',
                  'This concept card has no explanation body yet. Click "Edit Card" above to add notes.',
                  'まだ解説が書かれていません。右上の「編集」から追加できます。'
                )}
              </div>
            )}
          </div>

          {/* Subtle Footer Meta */}
          {state.reps > 0 ? (
            <div
              className="shrink-0 px-5 py-1.5 border-t flex items-center justify-between text-[10.5px] tabular-nums"
              style={{
                borderColor: 'var(--subtle-border-color)',
                color: 'var(--muted-text-color)',
                backgroundColor: 'var(--side-bar-bg-color)',
              }}
            >
              <span>
                {pick(
                  `当前记忆保留率 ${Math.round(summary.retrievability * 100)}% · 稳定度 ${state.stability.toFixed(1)} 天`,
                  `R ${Math.round(summary.retrievability * 100)}% · Stability ${state.stability.toFixed(1)}d`,
                  `保持率 ${Math.round(summary.retrievability * 100)}% · 安定性 ${state.stability.toFixed(1)}日`
                )}
              </span>
              <span>
                {summary.isDue
                  ? pick('已到期', 'Due now', '復習期限')
                  : pick(
                      `${formatSrsInterval(Math.max(0.01, summary.daysUntilDue), locale)}后到期`,
                      `Due in ${formatSrsInterval(Math.max(0.01, summary.daysUntilDue), locale)}`,
                      `${formatSrsInterval(Math.max(0.01, summary.daysUntilDue), locale)}後`
                    )}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </motion.div>
  );
};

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
  const [lastExitSpec, setLastExitSpec] = useState<RatingButtonSpec>(SPEC_BY_RATING[3]);
  const [ratingToast, setRatingToast] = useState<{ label: string; color: string; seq: number } | null>(null);
  const gradingLockRef = useRef(false);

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
    setRatingToast(null);
    gradingLockRef.current = false;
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

  // Pre-render the card back smoothly as soon as the card becomes active so flipping is instant!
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
      if (!currentDoc || !currentMeta || gradingLockRef.current) return;
      gradingLockRef.current = true;
      const spec = SPEC_BY_RATING[rating];
      const nextIvl = formatSrsInterval(
        currentMeta.summary.ratingPreviews[rating].intervalDays,
        locale
      );

      setLastExitSpec(spec);
      setRatingToast({
        label: `${pick(spec.zh, spec.en, spec.ja)} · ${nextIvl}`,
        color: spec.color,
        seq: Date.now(),
      });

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
      setTimeout(() => {
        gradingLockRef.current = false;
      }, 220);
    },
    [currentDoc, currentMeta, cursorIndex, locale, onGradeConcept, pick]
  );

  // Keyboard shortcuts: Space/Enter reveal, F flip front/back, 1-4 grade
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
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setRevealed((v) => !v);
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
  const remainingCardsCount = Math.max(0, totalInQueue - cursorIndex - 1);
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
          className="max-w-[780px] w-[95vw] max-h-[90vh] p-0 overflow-hidden flex flex-col gap-0 rounded-2xl border shadow-2xl"
          style={{
            backgroundColor: 'var(--side-bar-bg-color)',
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

          {/* Top Modal Header */}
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
                    {pick('概念空间 · 主动回忆卡片堆', 'Concept Vault · Flashcard Deck', '概念空間 · フラッシュカード')}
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
                  className="text-[11px] tabular-nums flex items-center gap-2"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  <span>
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
                  </span>
                  <AnimatePresence mode="wait">
                    {ratingToast ? (
                      <motion.span
                        key={ratingToast.seq}
                        initial={{ opacity: 0, y: 4, scale: 0.92 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.2 }}
                        className="px-1.5 py-[1px] rounded-full text-[10px] font-semibold"
                        style={{
                          backgroundColor: `color-mix(in srgb, ${ratingToast.color} 14%, transparent)`,
                          color: ratingToast.color,
                        }}
                      >
                        ✓ {ratingToast.label}
                      </motion.span>
                    ) : null}
                  </AnimatePresence>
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

          {/* Smooth Spring Progress Track */}
          <div
            className="h-[3px] w-full shrink-0 overflow-hidden"
            style={{ backgroundColor: 'var(--subtle-border-color)' }}
          >
            <motion.div
              className="h-full"
              style={{ backgroundColor: 'var(--accent-color)' }}
              initial={false}
              animate={{ width: `${progressPct}%` }}
              transition={{ type: 'spring', stiffness: 260, damping: 28 }}
            />
          </div>

          {/* Main Deck Stage */}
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
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 26 }}
              className="flex-1 flex flex-col items-center justify-center px-8 py-12 text-center space-y-5"
            >
              <div className="relative">
                <ProficiencyRing
                  percent={accuracyPct}
                  color="#059669"
                  size={84}
                  strokeWidth={6}
                  label={`${accuracyPct}%`}
                />
                <motion.span
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 18, delay: 0.15 }}
                  className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full flex items-center justify-center shadow-sm"
                  style={{ backgroundColor: '#059669', color: '#ffffff' }}
                >
                  <CheckCircle size={16} weight="fill" />
                </motion.span>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-[20px] font-bold" style={{ color: 'var(--heading-color)' }}>
                  {pick('本轮概念记忆复习完成！', 'Review Session Complete!', '復習セッション完了！')}
                </h3>
                <p className="text-[13px]" style={{ color: 'var(--muted-text-color)' }}>
                  {pick(
                    `本次回忆正确率 ${accuracyPct}% · 共评估 ${sessionReviewedCount} 次（${sessionReviewedCount - sessionAgainCount} 次记住，${sessionAgainCount} 次重来）`,
                    `${accuracyPct}% recall accuracy · ${sessionReviewedCount} ratings (${sessionReviewedCount - sessionAgainCount} recalled, ${sessionAgainCount} again)`,
                    `正答率 ${accuracyPct}% · 合計 ${sessionReviewedCount} 回の評価`
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <motion.button
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => {
                    const allPractice = buildRankedQueue(null, true);
                    setQueueIds(allPractice);
                    setCursorIndex(0);
                    setRevealed(false);
                    setSessionReviewedCount(0);
                    setSessionAgainCount(0);
                  }}
                  className="h-[36px] px-4 rounded-xl border text-[12.5px] font-medium hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                  style={{
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-color)',
                    backgroundColor: 'var(--bg-color)',
                  }}
                >
                  {pick('提前巩固全部概念卡', 'Practice All Concepts', 'すべての概念カードを練習')}
                </motion.button>
                <motion.button
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.97 }}
                  onClick={onClose}
                  className="h-[36px] px-5 rounded-xl text-[12.5px] font-semibold cursor-pointer shadow-sm"
                  style={{
                    backgroundColor: 'var(--accent-color)',
                    color: '#ffffff',
                  }}
                >
                  {pick('完成并返回', 'Done', '完了')}
                </motion.button>
              </div>
            </motion.div>
          ) : currentDoc && currentMeta ? (
            <>
              {/* Physical Stacked Deck Viewport */}
              <div className="flex-1 min-h-0 overflow-hidden px-5 sm:px-8 pt-6 pb-8 flex items-center justify-center">
                <div className="relative w-full max-w-[660px]">
                  {/* Ghost Deck Layer 2 (deepest) */}
                  {remainingCardsCount >= 2 ? (
                    <motion.div
                      aria-hidden="true"
                      animate={{ y: 18, scale: 0.92, opacity: 0.45 }}
                      transition={{ type: 'spring', stiffness: 280, damping: 28 }}
                      className="concept-deck-ghost absolute inset-0 rounded-2xl border"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--border-color)',
                        zIndex: 1,
                      }}
                    />
                  ) : null}

                  {/* Ghost Deck Layer 1 (next up) */}
                  {remainingCardsCount >= 1 ? (
                    <motion.div
                      aria-hidden="true"
                      animate={{ y: 9, scale: 0.96, opacity: 0.72 }}
                      transition={{ type: 'spring', stiffness: 280, damping: 28 }}
                      className="concept-deck-ghost absolute inset-0 rounded-2xl border"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--border-color)',
                        zIndex: 2,
                      }}
                    />
                  ) : null}

                  {/* Active 3D Flip + Swipeable Flashcard */}
                  <AnimatePresence mode="popLayout" initial={false}>
                    <FlashcardStage
                      key={`${currentDoc.id}-${cursorIndex}`}
                      cardKey={`${currentDoc.id}-${cursorIndex}`}
                      revealed={revealed}
                      exitSpec={lastExitSpec}
                      displayName={currentMeta.displayName}
                      visual={currentMeta.visual}
                      state={currentMeta.state}
                      summary={currentMeta.summary}
                      parentTitle={currentMeta.parentMeta.parentTitle}
                      backlinkCount={currentMeta.backlinks.length}
                      referrerDocCount={currentMeta.referrerDocCount}
                      renderedHtml={renderedHtml}
                      renderingBack={renderingBack}
                      locale={locale}
                      pick={pick}
                      onFlip={setRevealed}
                      onSwipeGrade={handleGrade}
                    />
                  </AnimatePresence>
                </div>
              </div>

              {/* Animated Staggered 4-Grade Rating Dock */}
              <AnimatePresence initial={false}>
                {revealed ? (
                  <motion.div
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 12 }}
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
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
                        '按回忆流畅度评分（键盘 1–4，或左右滑动卡片）· FSRS-5 自动规划下一次最佳复习时间',
                        'Rate recall fluency (keys 1–4 or swipe card) · FSRS-5 schedules your optimal next review',
                        '思い出しやすさを評価（キー 1–4 またはスワイプ）'
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {RATING_SPECS.map((spec, idx) => {
                        const preview = currentMeta.summary.ratingPreviews[spec.rating];
                        const intervalLabel = formatSrsInterval(preview.intervalDays, locale);
                        return (
                          <motion.button
                            key={spec.rating}
                            type="button"
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{
                              type: 'spring',
                              stiffness: 420,
                              damping: 28,
                              delay: idx * 0.032,
                            }}
                            whileHover={{ y: -2, scale: 1.015 }}
                            whileTap={{ scale: 0.96 }}
                            onClick={() => handleGrade(spec.rating)}
                            className="rounded-xl border px-3 py-2.5 flex flex-col items-center gap-0.5 cursor-pointer"
                            style={{
                              backgroundColor: spec.bg,
                              borderColor: spec.border,
                              color: spec.color,
                            }}
                          >
                            <div className="flex items-center gap-1.5 text-[13px] font-bold">
                              <kbd
                                className="px-1 py-0.2 rounded text-[10px] font-mono opacity-80"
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
                          </motion.button>
                        );
                      })}
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </MotionConfig>
  );
};
