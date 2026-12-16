import {
  extractFrontmatter,
  formatYamlDate,
  upsertFrontmatter,
  type FrontmatterData,
} from '../frontmatter/frontmatterManager';
import { getSrsScheduler } from './fsrs';
import type {
  SrsAlgorithmId,
  SrsCardLifecycle,
  SrsCardState,
  SrsRating,
  SrsRatingOutcome,
  SrsSchedulerConfig,
} from './types';

/**
 * Reserved YAML frontmatter keys for portable plain-text SRS metadata.
 * Kept flat & human-readable so Concept Cards remain 100% compatible with
 * Obsidian, Git diff, Hugo/Hexo, and offline/OSS sync without vendor lock-in.
 */
export const SRS_FRONTMATTER_PREFIX = 'srs_';

export const SRS_CORE_KEYS = new Set([
  'srs_algo',
  'srs_state',
  'srs_stability',
  'srs_difficulty',
  'srs_due',
  'srs_last_review',
  'srs_reps',
  'srs_lapses',
  'srs_suspended',
]);

/**
 * System-managed frontmatter keys hidden from the generic "Custom Properties" table
 * (they are managed by dedicated Concept Vault & SRS UI controls).
 */
export function isInternalFrontmatterKey(key: string): boolean {
  if (key === 'type' || key === 'parent' || key === 'parentId') return true;
  return key.startsWith(SRS_FRONTMATTER_PREFIX);
}

const VALID_LIFECYCLES = new Set<SrsCardLifecycle>([
  'new',
  'learning',
  'review',
  'relearning',
]);

function parseTimestamp(raw?: string): number | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  // Support numeric epoch ms or ISO / `YYYY-MM-DD HH:mm:ss`
  if (/^\d{10,15}$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : null;
  }
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseNum(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Reads FSRS memory state from a Concept Card's Markdown YAML frontmatter.
 * Gracefully defaults to a brand-new `'new'` card for legacy/unreviewed Concept Cards.
 */
export function readConceptSrsState(markdown: string): SrsCardState {
  const { data } = extractFrontmatter(markdown);
  const custom = data.custom ?? {};

  const algoRaw = custom.srs_algo;
  const algorithm: SrsAlgorithmId = algoRaw === 'fsrs-5' ? 'fsrs-5' : 'fsrs-5';

  const stateRaw = custom.srs_state as SrsCardLifecycle | undefined;
  const state: SrsCardLifecycle =
    stateRaw && VALID_LIFECYCLES.has(stateRaw) ? stateRaw : 'new';

  const stability = Math.max(0, parseNum(custom.srs_stability, 0));
  const difficulty = Math.max(0, parseNum(custom.srs_difficulty, 0));
  const due = parseTimestamp(custom.srs_due);
  const lastReview = parseTimestamp(custom.srs_last_review);
  const reps = Math.max(0, Math.floor(parseNum(custom.srs_reps, 0)));
  const lapses = Math.max(0, Math.floor(parseNum(custom.srs_lapses, 0)));
  const suspended = custom.srs_suspended === 'true';

  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(custom)) {
    if (k.startsWith(SRS_FRONTMATTER_PREFIX) && !SRS_CORE_KEYS.has(k)) {
      extra[k] = v;
    }
  }

  return {
    algorithm,
    state,
    stability,
    difficulty,
    due,
    lastReview,
    reps,
    lapses,
    ...(suspended ? { suspended: true } : {}),
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
  };
}

/**
 * Writes updated FSRS memory state cleanly into a Concept Card's YAML frontmatter
 * while preserving all existing frontmatter properties (title, tags, type, parent, etc.)
 * and keeping the Markdown body untouched.
 */
export function writeConceptSrsState(
  markdown: string,
  nextState: SrsCardState,
  docMeta?: { title?: string; createdAt?: number; updatedAt?: number; tags?: string[] }
): string {
  const { data } = extractFrontmatter(markdown);
  const nextCustom: Record<string, string> = { ...(data.custom ?? {}) };

  // Remove stale core SRS keys before writing canonical set
  for (const key of SRS_CORE_KEYS) {
    delete nextCustom[key];
  }

  // Write canonical SRS state
  nextCustom.srs_algo = nextState.algorithm;
  nextCustom.srs_state = nextState.state;

  if (nextState.state !== 'new' || nextState.reps > 0) {
    nextCustom.srs_stability = String(Number(nextState.stability.toFixed(4)));
    nextCustom.srs_difficulty = String(Number(nextState.difficulty.toFixed(4)));
    if (nextState.due !== null) {
      nextCustom.srs_due = new Date(nextState.due).toISOString();
    }
    if (nextState.lastReview !== null) {
      nextCustom.srs_last_review = new Date(nextState.lastReview).toISOString();
    }
    nextCustom.srs_reps = String(nextState.reps);
    nextCustom.srs_lapses = String(nextState.lapses);
  }

  if (nextState.suspended) {
    nextCustom.srs_suspended = 'true';
  }

  if (nextState.extra) {
    for (const [k, v] of Object.entries(nextState.extra)) {
      if (k.startsWith(SRS_FRONTMATTER_PREFIX) && !SRS_CORE_KEYS.has(k) && v !== '') {
        nextCustom[k] = v;
      }
    }
  }

  const nextFrontmatter: FrontmatterData = {
    title: data.title ?? docMeta?.title ?? 'Untitled',
    date: data.date ?? formatYamlDate(docMeta?.createdAt ?? Date.now()),
    updated: formatYamlDate(Date.now()),
    tags: data.tags ?? docMeta?.tags ?? [],
    description: data.description,
    author: data.author,
    categories: data.categories,
    draft: data.draft,
    custom: nextCustom,
  };

  return upsertFrontmatter(markdown, nextFrontmatter);
}

/**
 * Convenience helper: grades a Concept Card with an Anki rating (1..4) and returns
 * both the FSRS outcome and the updated Markdown content ready to persist.
 */
export function applyConceptReviewToMarkdown(
  markdown: string,
  rating: SrsRating,
  now = Date.now(),
  docMeta?: { title?: string; createdAt?: number; updatedAt?: number; tags?: string[] },
  config?: Partial<SrsSchedulerConfig>
): { outcome: SrsRatingOutcome; nextMarkdown: string } {
  const currentState = readConceptSrsState(markdown);
  const scheduler = getSrsScheduler(currentState.algorithm);
  const outcome = scheduler.review(currentState, rating, now, config);
  const nextMarkdown = writeConceptSrsState(markdown, outcome.nextState, docMeta);
  return { outcome, nextMarkdown };
}

/**
 * Resets a Concept Card's SRS progress back to `'new'`.
 */
export function resetConceptSrsInMarkdown(
  markdown: string,
  docMeta?: { title?: string; createdAt?: number; updatedAt?: number; tags?: string[] }
): string {
  const initial = getSrsScheduler('fsrs-5').createInitialState();
  return writeConceptSrsState(markdown, initial, docMeta);
}

// ============================================================================
// Daily Concept Push local state (dismiss-for-today + today's review streak)
// ============================================================================

const DAILY_PUSH_STORAGE_KEY = 'ohmymarkdown-daily-concept-push-v1';

export interface DailyConceptPushState {
  date: string; // Local YYYY-MM-DD
  dismissed: boolean;
  reviewedIds: string[];
  skippedIds: string[];
}

export function getLocalDateKey(now = Date.now()): string {
  const d = new Date(now);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function loadDailyPushState(now = Date.now()): DailyConceptPushState {
  const today = getLocalDateKey(now);
  const empty: DailyConceptPushState = {
    date: today,
    dismissed: false,
    reviewedIds: [],
    skippedIds: [],
  };
  if (typeof window === 'undefined') return empty;
  try {
    const raw = window.localStorage.getItem(DAILY_PUSH_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<DailyConceptPushState>;
    if (parsed.date !== today) {
      // New calendar day — fresh daily push!
      return empty;
    }
    return {
      date: today,
      dismissed: Boolean(parsed.dismissed),
      reviewedIds: Array.isArray(parsed.reviewedIds)
        ? parsed.reviewedIds.filter((x): x is string => typeof x === 'string')
        : [],
      skippedIds: Array.isArray(parsed.skippedIds)
        ? parsed.skippedIds.filter((x): x is string => typeof x === 'string')
        : [],
    };
  } catch {
    return empty;
  }
}

export function saveDailyPushState(state: DailyConceptPushState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DAILY_PUSH_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / private mode errors
  }
}
