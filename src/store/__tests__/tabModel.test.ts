import { describe, expect, it } from 'bun:test';
import {
  canNavigateBack,
  canNavigateForward,
  closeAllTabsInList,
  closeOtherTabsInList,
  closeTabInList,
  closeTabsToRightInList,
  createEmptyNavHistory,
  openTabInList,
  pruneNavHistory,
  pushNavHistory,
  reconcileTabsWithDocuments,
  reorderTabInList,
  stepNavHistoryBack,
  stepNavHistoryForward,
  togglePinTabInList,
} from '../tabModel';

describe('Workbench Document Tabs & Navigation History Model', () => {
  it('opens tabs right after active tab and keeps pinned tabs grouped on the left', () => {
    const s1 = openTabInList(['doc-a', 'doc-c'], [], 'doc-b', 'doc-a');
    expect(s1.openTabIds).toEqual(['doc-a', 'doc-b', 'doc-c']);

    const s2 = togglePinTabInList(s1.openTabIds, s1.pinnedTabIds, 'doc-c');
    expect(s2.pinned).toBe(true);
    expect(s2.openTabIds).toEqual(['doc-c', 'doc-a', 'doc-b']);
    expect(s2.pinnedTabIds).toEqual(['doc-c']);

    const s3 = reorderTabInList(s2.openTabIds, s2.pinnedTabIds, 'doc-b', 'doc-a');
    expect(s3.openTabIds).toEqual(['doc-c', 'doc-b', 'doc-a']);
  });

  it('closes active tab cleanly to nearest neighbor and preserves pinned tabs on bulk close', () => {
    const closed = closeTabInList(
      ['doc-pin', 'doc-a', 'doc-b', 'doc-c'],
      ['doc-pin'],
      'doc-b',
      'doc-b'
    );
    expect(closed.openTabIds).toEqual(['doc-pin', 'doc-a', 'doc-c']);
    expect(closed.nextActiveDocId).toBe('doc-c');

    const others = closeOtherTabsInList(
      ['doc-pin', 'doc-a', 'doc-b', 'doc-c'],
      ['doc-pin'],
      'doc-b'
    );
    expect(others.openTabIds).toEqual(['doc-pin', 'doc-b']);
    expect(others.nextActiveDocId).toBe('doc-b');

    const right = closeTabsToRightInList(
      ['doc-pin', 'doc-a', 'doc-b', 'doc-c'],
      ['doc-pin'],
      'doc-a',
      'doc-c'
    );
    expect(right.openTabIds).toEqual(['doc-pin', 'doc-a']);
    expect(right.nextActiveDocId).toBe('doc-a');

    // Closing the last open tab returns cleanly to Home (empty openTabIds & activeDocId '')
    const closedLast = closeTabInList(['doc-only'], [], 'doc-only', 'doc-only');
    expect(closedLast.openTabIds).toEqual([]);
    expect(closedLast.nextActiveDocId).toBe('');

    // Closing all tabs returns cleanly to Home
    const closedAll = closeAllTabsInList(['doc-pin', 'doc-a', 'doc-b'], ['doc-pin'], false);
    expect(closedAll.openTabIds).toEqual([]);
    expect(closedAll.pinnedTabIds).toEqual([]);
    expect(closedAll.nextActiveDocId).toBe('');
  });

  it('reconciles tabs against deleted documents while keeping activeDocId open', () => {
    const valid = new Set(['doc-a', 'doc-c']);
    const rec = reconcileTabsWithDocuments(
      ['doc-deleted', 'doc-a'],
      ['doc-deleted'],
      valid,
      'doc-c'
    );
    expect(rec.openTabIds).toEqual(['doc-a', 'doc-c']);
    expect(rec.pinnedTabIds).toEqual([]);
  });

  it('maintains Back/Forward navigation stack and prunes deleted entries cleanly', () => {
    let h = createEmptyNavHistory('doc-ai');
    expect(canNavigateBack(h)).toBe(false);
    expect(canNavigateForward(h)).toBe(false);

    h = pushNavHistory(h, 'doc-softmax');
    h = pushNavHistory(h, 'doc-softmax'); // dedup consecutive
    expect(h.entries).toEqual(['doc-ai', 'doc-softmax']);
    expect(canNavigateBack(h)).toBe(true);

    const back = stepNavHistoryBack(h);
    expect(back.targetDocId).toBe('doc-ai');
    expect(canNavigateForward(back.history)).toBe(true);

    const fwd = stepNavHistoryForward(back.history);
    expect(fwd.targetDocId).toBe('doc-softmax');

    const pruned = pruneNavHistory(
      { entries: ['doc-ai', 'doc-deleted', 'doc-ai', 'doc-softmax'], index: 3 },
      new Set(['doc-ai', 'doc-softmax']),
      'doc-softmax'
    );
    expect(pruned.entries).toEqual(['doc-ai', 'doc-softmax']);
    expect(pruned.index).toBe(1);
  });
});
