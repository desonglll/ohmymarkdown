import type {
  ProficiencyLevel,
  ProficiencySummary,
  SpacedRepetitionScheduler,
  SrsAlgorithmId,
  SrsCardLifecycle,
  SrsCardState,
  SrsRating,
  SrsRatingOutcome,
  SrsSchedulerConfig,
} from './types';

export const MS_PER_MINUTE = 60 * 1000;
export const MS_PER_HOUR = 60 * MS_PER_MINUTE;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

/**
 * Canonical FSRS-5 power-law forgetting curve constants (matching Anki's fsrs crate).
 * R(t, S) = (1 + FACTOR * t / S) ^ DECAY
 * At t = S: R(S, S) = (1 + 19/81)^(-0.5) = (100/81)^(-0.5) = 0.90 exactly.
 */
export const FSRS5_DECAY = -0.5;
export const FSRS5_FACTOR = 19 / 81;

/**
 * Canonical FSRS-5 default 19-parameter vector (open-spaced-repetition / Anki).
 */
export const FSRS5_DEFAULT_WEIGHTS: readonly number[] = [
  0.40255, // w0: initial stability for Again
  1.18385, // w1: initial stability for Hard
  3.173,   // w2: initial stability for Good
  15.69105,// w3: initial stability for Easy
  7.1949,  // w4: initial difficulty baseline
  0.5345,  // w5: initial difficulty grade slope
  1.4604,  // w6: difficulty update delta multiplier
  0.0046,  // w7: difficulty mean reversion rate
  1.54575, // w8: recall stability growth exponent
  0.1192,  // w9: recall stability decay with existing S
  1.01925, // w10: recall stability forgetting-gain factor
  1.9395,  // w11: lapse stability scale
  0.11,    // w12: lapse stability difficulty exponent
  0.29605, // w13: lapse stability prior-S exponent
  2.2698,  // w14: lapse stability forgetting-gain factor
  0.2315,  // w15: Hard penalty multiplier
  2.9898,  // w16: Easy bonus multiplier
  0.51655, // w17: same-day short-term stability exponent
  0.6621,  // w18: same-day short-term stability offset
];

export const DEFAULT_SRS_CONFIG: SrsSchedulerConfig = {
  desiredRetention: 0.9,
  maximumIntervalDays: 36500,
  againStepMinutes: 10,
  hardInitialStepMinutes: 12 * 60,
  weights: FSRS5_DEFAULT_WEIGHTS,
};

const MIN_STABILITY = 0.01;
const MIN_DIFFICULTY = 1;
const MAX_DIFFICULTY = 10;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function resolveConfig(partial?: Partial<SrsSchedulerConfig>): SrsSchedulerConfig {
  const weights =
    partial?.weights && partial.weights.length >= 19
      ? partial.weights
      : FSRS5_DEFAULT_WEIGHTS;
  return {
    desiredRetention: clamp(
      partial?.desiredRetention ?? DEFAULT_SRS_CONFIG.desiredRetention,
      0.7,
      0.97
    ),
    maximumIntervalDays: Math.max(
      1,
      Math.round(partial?.maximumIntervalDays ?? DEFAULT_SRS_CONFIG.maximumIntervalDays)
    ),
    againStepMinutes: Math.max(
      1,
      partial?.againStepMinutes ?? DEFAULT_SRS_CONFIG.againStepMinutes
    ),
    hardInitialStepMinutes: Math.max(
      5,
      partial?.hardInitialStepMinutes ?? DEFAULT_SRS_CONFIG.hardInitialStepMinutes
    ),
    weights,
  };
}

/**
 * Power-law forgetting curve R(t, S) = (1 + F * t / S)^C.
 */
export function fsrsRetrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0 || !Number.isFinite(stability)) return 0;
  const t = Math.max(0, elapsedDays);
  return clamp(Math.pow(1 + (FSRS5_FACTOR * t) / stability, FSRS5_DECAY), 0, 1);
}

/**
 * Inverse of the forgetting curve: optimal interval I(R_d, S) in days.
 */
export function fsrsIntervalDays(
  stability: number,
  desiredRetention: number,
  maximumIntervalDays: number
): number {
  const s = Math.max(MIN_STABILITY, stability);
  const rd = clamp(desiredRetention, 0.7, 0.97);
  const raw = (s / FSRS5_FACTOR) * (Math.pow(rd, 1 / FSRS5_DECAY) - 1);
  return clamp(Math.round(raw), 1, maximumIntervalDays);
}

function initialStability(w: readonly number[], rating: SrsRating): number {
  return Math.max(MIN_STABILITY, w[rating - 1]);
}

function initialDifficulty(w: readonly number[], rating: SrsRating): number {
  const d0 = w[4] - Math.exp(w[5] * (rating - 1)) + 1;
  return clamp(d0, MIN_DIFFICULTY, MAX_DIFFICULTY);
}

function linearDamping(deltaD: number, oldD: number): number {
  return (deltaD * (10 - oldD)) / 9;
}

function nextDifficulty(w: readonly number[], currentD: number, rating: SrsRating): number {
  const deltaD = -w[6] * (rating - 3);
  const damped = currentD + linearDamping(deltaD, currentD);
  const meanReverted = w[7] * initialDifficulty(w, 4) + (1 - w[7]) * damped;
  return clamp(meanReverted, MIN_DIFFICULTY, MAX_DIFFICULTY);
}

function shortTermStability(w: readonly number[], currentS: number, rating: SrsRating): number {
  return Math.max(
    MIN_STABILITY,
    currentS * Math.exp(w[17] * (rating - 3 + w[18]))
  );
}

function nextRecallStability(
  w: readonly number[],
  d: number,
  s: number,
  r: number,
  rating: SrsRating
): number {
  const hardPenalty = rating === 2 ? w[15] : 1;
  const easyBonus = rating === 4 ? w[16] : 1;
  const factor =
    Math.exp(w[8]) *
    (11 - d) *
    Math.pow(Math.max(MIN_STABILITY, s), -w[9]) *
    (Math.exp(w[10] * (1 - r)) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(MIN_STABILITY, s * (1 + factor));
}

function nextForgetStability(
  w: readonly number[],
  d: number,
  s: number,
  r: number
): number {
  const postLapse =
    w[11] *
    Math.pow(d, -w[12]) *
    (Math.pow(Math.max(0, s) + 1, w[13]) - 1) *
    Math.exp(w[14] * (1 - r));
  // Post-lapse stability never exceeds previous stability
  return clamp(postLapse, MIN_STABILITY, Math.max(MIN_STABILITY, s));
}

export class Fsrs5Scheduler implements SpacedRepetitionScheduler {
  readonly id: SrsAlgorithmId = 'fsrs-5';
  readonly name = 'FSRS-5 (Anki DSR Model)';

  createInitialState(): SrsCardState {
    return {
      algorithm: this.id,
      state: 'new',
      stability: 0,
      difficulty: 0,
      due: null,
      lastReview: null,
      reps: 0,
      lapses: 0,
    };
  }

  computeRetrievability(card: SrsCardState, now = Date.now()): number {
    if (card.state === 'new' || card.stability <= 0 || card.lastReview === null) {
      return 0;
    }
    const elapsedDays = Math.max(0, (now - card.lastReview) / MS_PER_DAY);
    return fsrsRetrievability(elapsedDays, card.stability);
  }

  previewRatings(
    card: SrsCardState,
    now = Date.now(),
    partialConfig?: Partial<SrsSchedulerConfig>
  ): Record<SrsRating, SrsRatingOutcome> {
    const cfg = resolveConfig(partialConfig);
    const w = cfg.weights ?? FSRS5_DEFAULT_WEIGHTS;

    // Raw computation for each rating
    const raw: Record<SrsRating, { nextS: number; nextD: number; nextLifecycle: SrsCardLifecycle; intervalDays: number; lapsesDelta: number }> = {
      1: this.computeSingle(card, 1, now, cfg, w),
      2: this.computeSingle(card, 2, now, cfg, w),
      3: this.computeSingle(card, 3, now, cfg, w),
      4: this.computeSingle(card, 4, now, cfg, w),
    };

    // Enforce Anki's monotonic interval invariant: Again <= Hard <= Good <= Easy
    // (When graduating or reviewing, Hard/Good/Easy should be strictly distinguishable)
    if (card.state === 'new') {
      if (raw[3].intervalDays < raw[2].intervalDays) {
        raw[3].intervalDays = Math.max(1, Math.ceil(raw[2].intervalDays));
      }
      if (raw[4].intervalDays <= raw[3].intervalDays) {
        raw[4].intervalDays = Math.min(cfg.maximumIntervalDays, raw[3].intervalDays + 1);
      }
    } else if (card.state === 'review') {
      if (raw[3].intervalDays < raw[2].intervalDays) {
        raw[3].intervalDays = raw[2].intervalDays;
      }
      if (raw[3].intervalDays === raw[2].intervalDays && raw[3].intervalDays < cfg.maximumIntervalDays) {
        raw[3].intervalDays = raw[2].intervalDays + 1;
      }
      if (raw[4].intervalDays <= raw[3].intervalDays && raw[3].intervalDays < cfg.maximumIntervalDays) {
        raw[4].intervalDays = raw[3].intervalDays + 1;
      }
    } else {
      // Learning / Relearning
      if (raw[2].intervalDays < raw[1].intervalDays) {
        raw[2].intervalDays = raw[1].intervalDays;
      }
      if (raw[3].intervalDays < raw[2].intervalDays) {
        raw[3].intervalDays = Math.max(1, Math.ceil(raw[2].intervalDays));
      }
      if (raw[4].intervalDays <= raw[3].intervalDays && raw[3].intervalDays < cfg.maximumIntervalDays) {
        raw[4].intervalDays = raw[3].intervalDays + 1;
      }
    }

    const buildOutcome = (rating: SrsRating): SrsRatingOutcome => {
      const r = raw[rating];
      const intervalMs = Math.round(r.intervalDays * MS_PER_DAY);
      const nextState: SrsCardState = {
        algorithm: this.id,
        state: r.nextLifecycle,
        stability: round4(r.nextS),
        difficulty: round4(r.nextD),
        due: now + intervalMs,
        lastReview: now,
        reps: card.reps + 1,
        lapses: card.lapses + r.lapsesDelta,
        suspended: card.suspended,
        extra: card.extra ? { ...card.extra } : undefined,
      };
      return {
        rating,
        nextState,
        intervalDays: r.intervalDays,
      };
    };

    return {
      1: buildOutcome(1),
      2: buildOutcome(2),
      3: buildOutcome(3),
      4: buildOutcome(4),
    };
  }

  review(
    card: SrsCardState,
    rating: SrsRating,
    now = Date.now(),
    partialConfig?: Partial<SrsSchedulerConfig>
  ): SrsRatingOutcome {
    return this.previewRatings(card, now, partialConfig)[rating];
  }

  private computeSingle(
    card: SrsCardState,
    rating: SrsRating,
    now: number,
    cfg: SrsSchedulerConfig,
    w: readonly number[]
  ): {
    nextS: number;
    nextD: number;
    nextLifecycle: SrsCardLifecycle;
    intervalDays: number;
    lapsesDelta: number;
  } {
    const againDays = cfg.againStepMinutes / (24 * 60);
    const hardStepDays = cfg.hardInitialStepMinutes / (24 * 60);

    // Case 1: Brand-new Concept Card
    if (card.state === 'new' || card.stability <= 0 || card.lastReview === null) {
      const s0 = initialStability(w, rating);
      const d0 = initialDifficulty(w, rating);
      if (rating === 1) {
        return {
          nextS: s0,
          nextD: d0,
          nextLifecycle: 'learning',
          intervalDays: againDays,
          lapsesDelta: 0,
        };
      }
      if (rating === 2) {
        return {
          nextS: s0,
          nextD: d0,
          nextLifecycle: 'learning',
          intervalDays: hardStepDays,
          lapsesDelta: 0,
        };
      }
      const ivl = fsrsIntervalDays(s0, cfg.desiredRetention, cfg.maximumIntervalDays);
      return {
        nextS: s0,
        nextD: d0,
        nextLifecycle: 'review',
        intervalDays: ivl,
        lapsesDelta: 0,
      };
    }

    const elapsedDays = Math.max(0, (now - card.lastReview) / MS_PER_DAY);
    const currentS = Math.max(MIN_STABILITY, card.stability);
    const currentD = clamp(card.difficulty || w[4], MIN_DIFFICULTY, MAX_DIFFICULTY);
    const r = fsrsRetrievability(elapsedDays, currentS);
    const nextD = nextDifficulty(w, currentD, rating);

    // Case 2: Learning or Relearning (intra-day / short-term memory consolidation)
    if (card.state === 'learning' || card.state === 'relearning') {
      const nextS =
        elapsedDays < 1
          ? shortTermStability(w, currentS, rating)
          : rating === 1
            ? nextForgetStability(w, currentD, currentS, r)
            : nextRecallStability(w, currentD, currentS, r, rating);

      if (rating === 1) {
        return {
          nextS,
          nextD,
          nextLifecycle: card.state,
          intervalDays: againDays,
          lapsesDelta: 0,
        };
      }
      if (rating === 2) {
        return {
          nextS,
          nextD,
          nextLifecycle: card.state,
          intervalDays: hardStepDays,
          lapsesDelta: 0,
        };
      }
      const ivl = fsrsIntervalDays(nextS, cfg.desiredRetention, cfg.maximumIntervalDays);
      return {
        nextS,
        nextD,
        nextLifecycle: 'review',
        intervalDays: ivl,
        lapsesDelta: 0,
      };
    }

    // Case 3: Graduated Review Card
    const isSameDay = elapsedDays < 1;
    if (rating === 1) {
      const nextS = isSameDay
        ? shortTermStability(w, currentS, 1)
        : nextForgetStability(w, currentD, currentS, r);
      return {
        nextS,
        nextD,
        nextLifecycle: 'relearning',
        intervalDays: againDays,
        lapsesDelta: 1,
      };
    }

    const nextS = isSameDay
      ? shortTermStability(w, currentS, rating)
      : nextRecallStability(w, currentD, currentS, r, rating);
    const ivl = fsrsIntervalDays(nextS, cfg.desiredRetention, cfg.maximumIntervalDays);

    return {
      nextS,
      nextD,
      nextLifecycle: 'review',
      intervalDays: ivl,
      lapsesDelta: 0,
    };
  }
}

const DEFAULT_FSRS5 = new Fsrs5Scheduler();

const SCHEDULER_REGISTRY: Record<SrsAlgorithmId, SpacedRepetitionScheduler> = {
  'fsrs-5': DEFAULT_FSRS5,
};

export function getSrsScheduler(id: SrsAlgorithmId = 'fsrs-5'): SpacedRepetitionScheduler {
  return SCHEDULER_REGISTRY[id] ?? DEFAULT_FSRS5;
}

/**
 * Computes human-readable proficiency metrics & live rating previews for a Concept Card.
 *
 * Proficiency score (0..100) combines:
 *  - Stability mastery curve: 1 - exp(-S / 21) (reaches ~63% at 21d, ~86% at 42d, ~95% at 63d)
 *  - Live Retrievability R(t, S)
 *  - Lifecycle state (new / learning / review / relearning)
 */
export function computeProficiencySummary(
  card: SrsCardState,
  now = Date.now(),
  config?: Partial<SrsSchedulerConfig>
): ProficiencySummary {
  const scheduler = getSrsScheduler(card.algorithm);
  const ratingPreviews = scheduler.previewRatings(card, now, config);

  if (card.state === 'new' || card.reps === 0) {
    return {
      retrievability: 0,
      proficiencyScore: 0,
      level: 'new',
      isDue: false,
      overdueDays: 0,
      daysUntilDue: 0,
      ratingPreviews,
    };
  }

  const retrievability = scheduler.computeRetrievability(card, now);
  const dueMs = card.due ?? now;
  const diffDays = (dueMs - now) / MS_PER_DAY;
  const isDue = dueMs <= now;
  const overdueDays = isDue ? Math.max(0, -diffDays) : 0;

  // Stability component: saturates smoothly toward 100 as memory stability reaches multi-month scale
  const stabilityFactor = 1 - Math.exp(-Math.max(0, card.stability) / 21);
  let score = Math.round((0.55 * retrievability + 0.45 * stabilityFactor) * 100);

  let level: ProficiencyLevel;
  if (card.state === 'learning' || card.state === 'relearning') {
    level = 'learning';
    score = clamp(score, 12, 48);
  } else if (isDue || retrievability < 0.85) {
    level = 'due';
    score = clamp(score, 18, 79);
  } else if (card.stability >= 21 && retrievability >= 0.85) {
    level = 'mastered';
    score = clamp(Math.max(score, 85), 85, 100);
  } else {
    level = 'familiar';
    score = clamp(score, 52, 84);
  }

  return {
    retrievability,
    proficiencyScore: score,
    level,
    isDue,
    overdueDays,
    daysUntilDue: diffDays,
    ratingPreviews,
  };
}

/**
 * Formats an interval (in fractional or integer days) into concise localized text
 * matching Anki's rating button labels (e.g., "10 分钟", "12 小时", "4 天", "1.5 个月").
 */
export function formatSrsInterval(
  intervalDays: number,
  locale: 'zh-CN' | 'en' | 'ja' = 'zh-CN'
): string {
  const minutes = Math.max(1, Math.round(intervalDays * 24 * 60));
  if (minutes < 60) {
    if (locale === 'zh-CN') return `${minutes} 分钟`;
    if (locale === 'ja') return `${minutes} 分`;
    return `${minutes}m`;
  }
  const hours = Math.round(intervalDays * 24);
  if (hours < 24) {
    if (locale === 'zh-CN') return `${hours} 小时`;
    if (locale === 'ja') return `${hours} 時間`;
    return `${hours}h`;
  }
  const days = Math.max(1, Math.round(intervalDays));
  if (days < 30) {
    if (locale === 'zh-CN') return `${days} 天`;
    if (locale === 'ja') return `${days} 日`;
    return `${days}d`;
  }
  if (days < 365) {
    const months = Math.round((days / 30) * 10) / 10;
    if (locale === 'zh-CN') return `${months} 个月`;
    if (locale === 'ja') return `${months} ヶ月`;
    return `${months}mo`;
  }
  const years = Math.round((days / 365) * 10) / 10;
  if (locale === 'zh-CN') return `${years} 年`;
  if (locale === 'ja') return `${years} 年`;
  return `${years}y`;
}

export interface DailyConceptCandidate {
  docId: string;
  state: SrsCardState;
  summary: ProficiencySummary;
  /** Number of [[Wiki-Link]] references across workspace notes (higher = higher priority for new cards). */
  backlinkCount: number;
  updatedAt: number;
}

/**
 * Ranks Concept Cards for Daily Push & Study Queue according to Anki / cognitive-science best practice:
 *  1. Suspended cards are excluded.
 *  2. Due / Learning / Relearning cards first, ordered by lowest retrievability R (most urgent to prevent forgetting).
 *  3. Unstudied 'new' cards next, ordered by highest backlink reference count (most foundational concepts first), then recency.
 *  4. Upcoming non-due review cards last (only shown when user explicitly chooses early practice), ordered by earliest due date.
 */
export function rankConceptStudyQueue<T extends DailyConceptCandidate>(
  candidates: readonly T[],
  options?: { includeUpcoming?: boolean }
): T[] {
  const active = candidates.filter((c) => !c.state.suspended);

  const dueOrLearning: T[] = [];
  const newCards: T[] = [];
  const upcoming: T[] = [];

  for (const item of active) {
    if (item.state.state === 'new') {
      newCards.push(item);
    } else if (
      item.summary.isDue ||
      item.state.state === 'learning' ||
      item.state.state === 'relearning'
    ) {
      dueOrLearning.push(item);
    } else {
      upcoming.push(item);
    }
  }

  // Urgent due cards: lowest retrievability first, then most overdue
  dueOrLearning.sort((a, b) => {
    const rDiff = a.summary.retrievability - b.summary.retrievability;
    if (Math.abs(rDiff) > 0.005) return rDiff;
    return b.summary.overdueDays - a.summary.overdueDays;
  });

  // New concepts: most referenced across notes first, then most recently edited
  newCards.sort((a, b) => {
    if (b.backlinkCount !== a.backlinkCount) {
      return b.backlinkCount - a.backlinkCount;
    }
    return b.updatedAt - a.updatedAt;
  });

  // Upcoming: soonest due first
  upcoming.sort((a, b) => a.summary.daysUntilDue - b.summary.daysUntilDue);

  return options?.includeUpcoming
    ? [...dueOrLearning, ...newCards, ...upcoming]
    : [...dueOrLearning, ...newCards];
}
