/**
 * Spaced Repetition System (SRS) Core Domain Types & Extensible Scheduler Contracts.
 *
 * Designed after Anki's FSRS (Free Spaced Repetition Scheduler — DSR Three-Component
 * Memory Model: Difficulty, Stability, Retrievability) with a pluggable scheduler
 * interface so future algorithms (FSRS-6, personalized weights, SM-2) or extra
 * concept proficiency dimensions can be added without modifying UI or storage layers.
 */

export type SrsAlgorithmId = 'fsrs-5';

/**
 * Standard Anki 4-grade recall ratings.
 * 1 = Again (forgot / lapse)
 * 2 = Hard  (recalled with significant effort)
 * 3 = Good  (recalled with expected effort)
 * 4 = Easy  (recalled effortlessly)
 */
export type SrsRating = 1 | 2 | 3 | 4;

/**
 * Anki-compatible card lifecycle state.
 */
export type SrsCardLifecycle = 'new' | 'learning' | 'review' | 'relearning';

/**
 * Human-facing proficiency tier computed from live DSR metrics.
 */
export type ProficiencyLevel =
  | 'new'
  | 'learning'
  | 'due'
  | 'familiar'
  | 'mastered';

/**
 * Portable per-concept memory state persisted cleanly inside YAML frontmatter.
 */
export interface SrsCardState {
  algorithm: SrsAlgorithmId;
  state: SrsCardLifecycle;
  /** Memory stability S in days (time for retrievability to fall from 100% to 90%). */
  stability: number;
  /** Intrinsic card difficulty D in [1.0, 10.0]. */
  difficulty: number;
  /** Next scheduled review timestamp in epoch ms (null for brand-new unstudied cards). */
  due: number | null;
  /** Last review timestamp in epoch ms (null if never reviewed). */
  lastReview: number | null;
  /** Total review repetitions count. */
  reps: number;
  /** Total lapses (Again on a graduated review card). */
  lapses: number;
  /** Optional flag to temporarily exclude a concept from daily pushes. */
  suspended?: boolean;
  /** Extensible custom SRS metadata preserved verbatim across reviews. */
  extra?: Record<string, string>;
}

/**
 * Configurable scheduler parameters (extensible for user-tuned FSRS weights).
 */
export interface SrsSchedulerConfig {
  /** Target recall probability at scheduled review time, default 0.90 (Anki default). */
  desiredRetention: number;
  /** Maximum interval cap in days, default 36500 (100 years). */
  maximumIntervalDays: number;
  /** Learning / relearning step for "Again" in minutes, default 10. */
  againStepMinutes: number;
  /** Learning step for first-time "Hard" in minutes, default 720 (12h). */
  hardInitialStepMinutes: number;
  /** Optional custom FSRS-5 19-parameter weight vector. */
  weights?: readonly number[];
}

export interface SrsRatingOutcome {
  rating: SrsRating;
  nextState: SrsCardState;
  /** Scheduled interval until next review in days (fractional for intra-day steps). */
  intervalDays: number;
}

export interface ProficiencySummary {
  /** Instantaneous recall probability R in [0, 1] (0 for unstudied new cards). */
  retrievability: number;
  /** Composite 0..100 proficiency score combining stability, retrievability, and state. */
  proficiencyScore: number;
  /** Semantic mastery tier for visual pills & filtering. */
  level: ProficiencyLevel;
  /** Whether this card is currently due for review (due <= now). */
  isDue: boolean;
  /** Positive days overdue (0 if not overdue or new). */
  overdueDays: number;
  /** Days until next review (negative if overdue, 0 if new/due now). */
  daysUntilDue: number;
  /** Live FSRS preview of next state & interval for all 4 Anki ratings. */
  ratingPreviews: Record<SrsRating, SrsRatingOutcome>;
}

/**
 * Pluggable spaced-repetition scheduler contract.
 */
export interface SpacedRepetitionScheduler {
  readonly id: SrsAlgorithmId;
  readonly name: string;
  createInitialState(): SrsCardState;
  computeRetrievability(card: SrsCardState, now?: number): number;
  review(
    card: SrsCardState,
    rating: SrsRating,
    now?: number,
    config?: Partial<SrsSchedulerConfig>
  ): SrsRatingOutcome;
  previewRatings(
    card: SrsCardState,
    now?: number,
    config?: Partial<SrsSchedulerConfig>
  ): Record<SrsRating, SrsRatingOutcome>;
}
