import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowsClockwise,
  Article,
  Brain,
  LinkSimple,
  Sparkle,
  X,
} from '@phosphor-icons/react';
import { useI18n } from '../i18n';
import {
  formatSrsInterval,
  getProficiencyVisualMeta,
  type ProficiencySummary,
  type SrsCardState,
} from '../editor/srs';

export interface DailyPushCardItem {
  docId: string;
  displayName: string;
  snippet: string;
  backlinkCount: number;
  parentTitle: string | null;
  srsState: SrsCardState;
  srsSummary: ProficiencySummary;
}

export interface DailyConceptPushBannerProps {
  card: DailyPushCardItem;
  totalQueueCount: number;
  reviewedTodayCount: number;
  canSwitchAnother: boolean;
  onStartReview: (docId: string) => void;
  onOpenCard: (docId: string) => void;
  onSkipToNext: (docId: string) => void;
  onDismissToday: () => void;
}

export const DailyConceptPushBanner: React.FC<DailyConceptPushBannerProps> = ({
  card,
  totalQueueCount,
  reviewedTodayCount,
  canSwitchAnother,
  onStartReview,
  onOpenCard,
  onSkipToNext,
  onDismissToday,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const visual = getProficiencyVisualMeta(card.srsSummary.level, locale);

  const urgencyHint =
    card.srsState.state === 'new'
      ? card.backlinkCount > 0
        ? pick(
            `新概念 · 文档中被引用 ${card.backlinkCount} 次`,
            `New · referenced ${card.backlinkCount}× in notes`,
            `新規 · ノート内で ${card.backlinkCount} 回参照`
          )
        : pick('新概念 · 尚未建立长期记忆', 'New concept · ready for first recall', '新規概念 · 初回復習待ち')
      : card.srsSummary.isDue
        ? pick(
            `当前记忆保留率 ${Math.round(card.srsSummary.retrievability * 100)}% · 建议今日复习`,
            `Retrievability ${Math.round(card.srsSummary.retrievability * 100)}% · due for review`,
            `記憶保持率 ${Math.round(card.srsSummary.retrievability * 100)}% · 復習推奨`
          )
        : pick(
            `稳定度 ${card.srsState.stability.toFixed(1)} 天 · ${formatSrsInterval(Math.max(0.01, card.srsSummary.daysUntilDue), locale)}后到期`,
            `Stability ${card.srsState.stability.toFixed(1)}d`,
            `安定性 ${card.srsState.stability.toFixed(1)}日`
          );

  return (
    <motion.div
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="shrink-0 w-full border-b px-2.5 md:px-4 py-1.5 select-none"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--accent-color) 5%, var(--bg-color))',
        borderColor: 'color-mix(in srgb, var(--accent-color) 18%, var(--subtle-border-color))',
      }}
      role="region"
      aria-label={pick('每日概念记忆推送', 'Daily Concept Memory Push', '毎日の概念復習')}
    >
      <div className="max-w-[920px] mx-auto flex items-center justify-between gap-2 flex-wrap">
        {/* Left: Badge + Animated Concept Title + Proficiency Context */}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={card.docId}
            initial={{ opacity: 0, x: 10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -10 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="flex items-center gap-2 min-w-0 flex-1"
          >
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10.5px] font-semibold shrink-0"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--accent-color) 13%, transparent)',
                color: 'var(--accent-color)',
              }}
            >
              <Sparkle size={11} weight="fill" />
              <span>{pick('今日记忆推送', 'Daily Recall', '今日の復習')}</span>
            </span>

            <button
              type="button"
              onClick={() => onStartReview(card.docId)}
              className="text-[12.5px] font-semibold truncate hover:underline cursor-pointer text-left"
              style={{ color: 'var(--heading-color)' }}
              title={card.displayName}
            >
              {card.displayName}
            </button>

            <span
              className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full text-[10px] font-semibold shrink-0"
              style={{
                backgroundColor: visual.bg,
                color: visual.color,
                border: `1px solid ${visual.border}`,
              }}
            >
              <span>{visual.label}</span>
              {card.srsState.reps > 0 ? (
                <span className="tabular-nums">{card.srsSummary.proficiencyScore}%</span>
              ) : null}
            </span>

            <span
              className="hidden sm:inline-flex items-center gap-1 text-[11px] truncate opacity-80"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {card.parentTitle ? (
                <>
                  <LinkSimple size={11} className="shrink-0" />
                  <span className="truncate max-w-[120px]">{card.parentTitle}</span>
                  <span>·</span>
                </>
              ) : null}
              <span className="truncate">{urgencyHint}</span>
            </span>
          </motion.div>
        </AnimatePresence>

        {/* Right: Actions */}
        <div className="flex items-center gap-1 shrink-0">
          {reviewedTodayCount > 0 ? (
            <span
              className="hidden md:inline-block text-[10.5px] px-1.5 py-0.5 rounded tabular-nums"
              style={{
                color: 'var(--muted-text-color)',
                backgroundColor: 'var(--hover-bg)',
              }}
            >
              {pick(
                `今日已复习 ${reviewedTodayCount}`,
                `Reviewed ${reviewedTodayCount} today`,
                `本日 ${reviewedTodayCount} 件完了`
              )}
            </span>
          ) : null}

          <button
            type="button"
            onClick={() => onStartReview(card.docId)}
            className="h-[24px] px-2.5 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--accent-color)',
              color: '#ffffff',
            }}
          >
            <Brain size={12} weight="fill" />
            <span>
              {pick(
                totalQueueCount > 1 ? `开始回忆 (${totalQueueCount})` : '开始回忆',
                totalQueueCount > 1 ? `Recall (${totalQueueCount})` : 'Recall',
                totalQueueCount > 1 ? `復習 (${totalQueueCount})` : '復習'
              )}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenCard(card.docId)}
            className="h-[24px] px-1.5 rounded-md text-[11px] inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
            style={{ color: 'var(--muted-text-color)' }}
            title={pick('直接打开概念卡查看/编辑', 'Open concept card', '概念カードを開く')}
          >
            <Article size={12} weight="duotone" />
            <span className="hidden lg:inline">{pick('详情', 'Open', '開く')}</span>
          </button>

          {canSwitchAnother ? (
            <button
              type="button"
              onClick={() => onSkipToNext(card.docId)}
              className="h-[24px] w-[24px] rounded-md flex items-center justify-center hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
              style={{ color: 'var(--muted-text-color)' }}
              title={pick('换一张今日概念卡', 'Show another concept card', '別のカードへ')}
              aria-label={pick('换一张', 'Next card', '次のカード')}
            >
              <ArrowsClockwise size={12} weight="bold" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={onDismissToday}
            className="h-[24px] w-[24px] rounded-md flex items-center justify-center hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
            style={{ color: 'var(--muted-text-color)' }}
            title={pick('今日不再提示（明天自动推送）', 'Dismiss for today', '今日は非表示')}
            aria-label={pick('今日关闭', 'Dismiss today', '今日は閉じる')}
          >
            <X size={12} weight="bold" />
          </button>
        </div>
      </div>
    </motion.div>
  );
};
