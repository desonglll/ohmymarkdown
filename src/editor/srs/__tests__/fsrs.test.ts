import { describe, expect, it } from 'bun:test';
import {
  applyConceptReviewToMarkdown,
  computeProficiencySummary,
  FSRS5_DEFAULT_WEIGHTS,
  formatSrsInterval,
  fsrsIntervalDays,
  fsrsRetrievability,
  getSrsScheduler,
  isInternalFrontmatterKey,
  MS_PER_DAY,
  rankConceptStudyQueue,
  readConceptSrsState,
  resetConceptSrsInMarkdown,
  writeConceptSrsState,
} from '../index';

describe('Anki FSRS-5 Spaced Repetition Engine', () => {
  const scheduler = getSrsScheduler('fsrs-5');
  const T0 = Date.UTC(2026, 11, 16, 8, 0, 0);

  it('satisfies exact power-law forgetting curve R(S, S) = 0.90', () => {
    const rAtS = fsrsRetrievability(10, 10);
    expect(Math.abs(rAtS - 0.9) < 1e-9).toBe(true);

    const rAt0 = fsrsRetrievability(0, 10);
    expect(Math.abs(rAt0 - 1.0) < 1e-9).toBe(true);

    const rAt3S = fsrsRetrievability(30, 10);
    expect(rAt3S < rAtS && rAt3S > 0).toBe(true);
  });

  it('solves exact inverse optimal interval I(0.90, S) ≈ S', () => {
    expect(fsrsIntervalDays(10, 0.9, 36500)).toBe(10);
    expect(fsrsIntervalDays(30, 0.9, 36500)).toBe(30);
    // Higher desired retention produces shorter interval
    expect(fsrsIntervalDays(30, 0.95, 36500) < fsrsIntervalDays(30, 0.9, 36500)).toBe(true);
    // Lower desired retention produces longer interval
    expect(fsrsIntervalDays(30, 0.8, 36500) > fsrsIntervalDays(30, 0.9, 36500)).toBe(true);
  });

  it('produces monotonic intervals Again <= Hard <= Good <= Easy for new cards', () => {
    const card = scheduler.createInitialState();
    const previews = scheduler.previewRatings(card, T0);

    expect(previews[1].nextState.state).toBe('learning');
    expect(previews[2].nextState.state).toBe('learning');
    expect(previews[3].nextState.state).toBe('review');
    expect(previews[4].nextState.state).toBe('review');

    expect(previews[1].intervalDays < previews[2].intervalDays).toBe(true);
    expect(previews[2].intervalDays < previews[3].intervalDays).toBe(true);
    expect(previews[3].intervalDays < previews[4].intervalDays).toBe(true);

    // Matches FSRS-5 initial stability weights w[0..3]
    expect(Math.abs(previews[1].nextState.stability - FSRS5_DEFAULT_WEIGHTS[0]) < 1e-3).toBe(true);
    expect(Math.abs(previews[3].nextState.stability - FSRS5_DEFAULT_WEIGHTS[2]) < 1e-3).toBe(true);
    expect(Math.abs(previews[4].nextState.stability - FSRS5_DEFAULT_WEIGHTS[3]) < 1e-3).toBe(true);
  });

  it('grows stability across successful Good reviews and drops stability on lapse (Again)', () => {
    let card = scheduler.createInitialState();

    // First review: Good -> graduates with S ≈ 3.17d, interval = 3d
    const r1 = scheduler.review(card, 3, T0);
    card = r1.nextState;
    expect(card.state).toBe('review');
    expect(card.reps).toBe(1);
    expect(card.lapses).toBe(0);

    // Second review at scheduled due time (3 days later): Good -> stability grows significantly
    const t2 = T0 + r1.intervalDays * MS_PER_DAY;
    const r2 = scheduler.review(card, 3, t2);
    expect(r2.nextState.stability > card.stability * 2).toBe(true);
    expect(r2.intervalDays > r1.intervalDays).toBe(true);
    expect(r2.nextState.difficulty >= 1 && r2.nextState.difficulty <= 10).toBe(true);

    // Lapse (Again) on graduated review card enters relearning, increments lapses, and shrinks stability
    const t3 = t2 + r2.intervalDays * MS_PER_DAY;
    const r3 = scheduler.review(r2.nextState, 1, t3);
    expect(r3.nextState.state).toBe('relearning');
    expect(r3.nextState.lapses).toBe(1);
    expect(r3.nextState.stability < r2.nextState.stability).toBe(true);
    expect(r3.nextState.difficulty > r2.nextState.difficulty).toBe(true);
  });

  it('maintains monotonic ordering on graduated review cards too', () => {
    const first = scheduler.review(scheduler.createInitialState(), 3, T0).nextState;
    const previews = scheduler.previewRatings(first, T0 + 3 * MS_PER_DAY);

    expect(previews[1].intervalDays < previews[2].intervalDays).toBe(true);
    expect(previews[2].intervalDays < previews[3].intervalDays).toBe(true);
    expect(previews[3].intervalDays < previews[4].intervalDays).toBe(true);
  });

  it('classifies proficiency levels accurately across lifecycle (new -> learning -> familiar -> due -> mastered)', () => {
    const fresh = scheduler.createInitialState();
    const sNew = computeProficiencySummary(fresh, T0);
    expect(sNew.level).toBe('new');
    expect(sNew.proficiencyScore).toBe(0);

    const learning = scheduler.review(fresh, 1, T0).nextState;
    expect(computeProficiencySummary(learning, T0).level).toBe('learning');

    const familiar = scheduler.review(fresh, 3, T0).nextState;
    const sFamiliar = computeProficiencySummary(familiar, T0 + MS_PER_DAY);
    expect(sFamiliar.level).toBe('familiar');
    expect(sFamiliar.proficiencyScore >= 52).toBe(true);

    // Past due -> 'due'
    const sDue = computeProficiencySummary(familiar, T0 + 5 * MS_PER_DAY);
    expect(sDue.level).toBe('due');
    expect(sDue.isDue).toBe(true);
    expect(sDue.overdueDays > 1).toBe(true);

    // Long stability >= 21d and not due -> 'mastered'
    const masteredState = {
      ...familiar,
      stability: 35,
      due: T0 + 35 * MS_PER_DAY,
      lastReview: T0,
      reps: 5,
    };
    const sMastered = computeProficiencySummary(masteredState, T0 + 2 * MS_PER_DAY);
    expect(sMastered.level).toBe('mastered');
    expect(sMastered.proficiencyScore >= 85).toBe(true);
  });

  it('round-trips SRS state cleanly through Concept Card YAML frontmatter without disturbing body or metadata', () => {
    const originalMd = [
      '---',
      'title: Softmax',
      'date: 2026-12-16 09:00:00',
      'updated: 2026-12-16 09:00:00',
      'tags: [DL, Transformer]',
      'type: subpage',
      'parent: AI Agent',
      'parentId: doc-ai-agent',
      '---',
      '',
      '$$\\text{Softmax}(z_i) = \\frac{e^{z_i}}{\\sum_j e^{z_j}}$$',
      '',
    ].join('\n');

    // Legacy concept card defaults cleanly to 'new'
    const initial = readConceptSrsState(originalMd);
    expect(initial.state).toBe('new');
    expect(initial.reps).toBe(0);

    // Grade as Good (3)
    const { outcome, nextMarkdown } = applyConceptReviewToMarkdown(originalMd, 3, T0);
    expect(nextMarkdown).toContain('type: subpage');
    expect(nextMarkdown).toContain('parent: AI Agent');
    expect(nextMarkdown).toContain('parentId: doc-ai-agent');
    expect(nextMarkdown).toContain('srs_state: review');
    expect(nextMarkdown).toContain('$$\\text{Softmax}(z_i)');

    // Read back exact FSRS state
    const parsed = readConceptSrsState(nextMarkdown);
    expect(parsed.state).toBe('review');
    expect(parsed.reps).toBe(1);
    expect(parsed.lapses).toBe(0);
    expect(Math.abs(parsed.stability - outcome.nextState.stability) < 1e-3).toBe(true);
    expect(Math.abs(parsed.difficulty - outcome.nextState.difficulty) < 1e-3).toBe(true);
    expect(parsed.due).toBe(outcome.nextState.due);

    // Preserves custom extensible srs_* properties across writes
    const withCustom = writeConceptSrsState(nextMarkdown, {
      ...parsed,
      extra: { srs_deck: 'ml-interview' },
    });
    expect(readConceptSrsState(withCustom).extra?.srs_deck).toBe('ml-interview');

    // Reset returns to 'new' while keeping body & type: subpage intact
    const resetMd = resetConceptSrsInMarkdown(withCustom);
    const afterReset = readConceptSrsState(resetMd);
    expect(afterReset.state).toBe('new');
    expect(afterReset.reps).toBe(0);
    expect(resetMd).toContain('type: subpage');
    expect(resetMd).toContain('$$\\text{Softmax}(z_i)');
  });

  it('identifies internal Concept & SRS frontmatter keys properly', () => {
    expect(isInternalFrontmatterKey('type')).toBe(true);
    expect(isInternalFrontmatterKey('parent')).toBe(true);
    expect(isInternalFrontmatterKey('parentId')).toBe(true);
    expect(isInternalFrontmatterKey('srs_state')).toBe(true);
    expect(isInternalFrontmatterKey('srs_stability')).toBe(true);
    expect(isInternalFrontmatterKey('slug')).toBe(false);
    expect(isInternalFrontmatterKey('cover')).toBe(false);
  });

  it('ranks daily push queue: urgent overdue lowest-R first, then most-linked new concepts, skipping suspended', () => {
    const dueLowR = {
      ...scheduler.review(scheduler.createInitialState(), 3, T0 - 10 * MS_PER_DAY).nextState,
    };
    const dueHigherR = {
      ...scheduler.review(scheduler.createInitialState(), 3, T0 - 4 * MS_PER_DAY).nextState,
    };
    const upcoming = {
      ...scheduler.review(scheduler.createInitialState(), 4, T0).nextState,
    };
    const fresh = scheduler.createInitialState();
    const suspended = { ...dueLowR, suspended: true };

    const candidates = [
      { docId: 'upcoming', state: upcoming, summary: computeProficiencySummary(upcoming, T0), backlinkCount: 5, updatedAt: T0 },
      { docId: 'new-low-ref', state: fresh, summary: computeProficiencySummary(fresh, T0), backlinkCount: 1, updatedAt: T0 },
      { docId: 'new-high-ref', state: fresh, summary: computeProficiencySummary(fresh, T0), backlinkCount: 4, updatedAt: T0 },
      { docId: 'due-higher-r', state: dueHigherR, summary: computeProficiencySummary(dueHigherR, T0), backlinkCount: 0, updatedAt: T0 },
      { docId: 'due-lowest-r', state: dueLowR, summary: computeProficiencySummary(dueLowR, T0), backlinkCount: 0, updatedAt: T0 },
      { docId: 'suspended', state: suspended, summary: computeProficiencySummary(suspended, T0), backlinkCount: 9, updatedAt: T0 },
    ];

    const rankedDefault = rankConceptStudyQueue(candidates, { includeUpcoming: false });
    expect(rankedDefault.map((c) => c.docId)).toEqual([
      'due-lowest-r',
      'due-higher-r',
      'new-high-ref',
      'new-low-ref',
    ]);

    const rankedAll = rankConceptStudyQueue(candidates, { includeUpcoming: true });
    expect(rankedAll.map((c) => c.docId)).toEqual([
      'due-lowest-r',
      'due-higher-r',
      'new-high-ref',
      'new-low-ref',
      'upcoming',
    ]);
  });

  it('formats localized intervals cleanly', () => {
    expect(formatSrsInterval(10 / (24 * 60), 'zh-CN')).toBe('10 分钟');
    expect(formatSrsInterval(0.5, 'zh-CN')).toBe('12 小时');
    expect(formatSrsInterval(4, 'zh-CN')).toBe('4 天');
    expect(formatSrsInterval(45, 'zh-CN')).toBe('1.5 个月');
    expect(formatSrsInterval(400, 'en')).toBe('1.1y');
  });
});
