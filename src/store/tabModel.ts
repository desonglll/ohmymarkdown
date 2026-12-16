/**
 * Pure Workbench Tab & Back/Forward Navigation History Engine
 *
 * Follows VS Code / Obsidian workbench invariants:
 * - Pinned tabs always stay grouped on the left and resist bulk-close actions.
 * - Closing the active tab picks the nearest neighbor cleanly without jarring jumps.
 * - Navigation history deduplicates consecutive visits and truncates forward stack on new navigation.
 * - Automatically prunes deleted document IDs while preserving valid ordering.
 */

export const MAX_NAV_HISTORY = 50;

export interface TabStateSnapshot {
  openTabIds: string[];
  pinnedTabIds: string[];
  activeDocId: string;
}

export interface NavHistoryState {
  entries: string[];
  /** Index into `entries` pointing at the current location (-1 when empty) */
  index: number;
}

export function createEmptyNavHistory(initialDocId?: string): NavHistoryState {
  if (initialDocId) {
    return { entries: [initialDocId], index: 0 };
  }
  return { entries: [], index: -1 };
}

/**
 * Ensures pinned tabs always precede unpinned tabs while preserving relative order in each group.
 */
export function normalizeTabOrder(
  openTabIds: readonly string[],
  pinnedTabIds: readonly string[]
): { openTabIds: string[]; pinnedTabIds: string[] } {
  const seen = new Set<string>();
  const uniqueOpen: string[] = [];
  for (const id of openTabIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    uniqueOpen.push(id);
  }

  const pinnedSet = new Set<string>();
  const validPinned: string[] = [];
  for (const id of pinnedTabIds) {
    if (!id || !seen.has(id) || pinnedSet.has(id)) continue;
    pinnedSet.add(id);
    validPinned.push(id);
  }

  const pinnedGroup = uniqueOpen.filter((id) => pinnedSet.has(id));
  const unpinnedGroup = uniqueOpen.filter((id) => !pinnedSet.has(id));
  return {
    openTabIds: [...pinnedGroup, ...unpinnedGroup],
    pinnedTabIds: validPinned,
  };
}

/**
 * Opens `docId` in the tab bar (no-op if already open; otherwise inserts cleanly).
 */
export function openTabInList(
  openTabIds: readonly string[],
  pinnedTabIds: readonly string[],
  docId: string,
  afterDocId?: string | null
): { openTabIds: string[]; pinnedTabIds: string[] } {
  if (!docId) return normalizeTabOrder(openTabIds, pinnedTabIds);
  if (openTabIds.includes(docId)) {
    return normalizeTabOrder(openTabIds, pinnedTabIds);
  }
  const next = [...openTabIds];
  if (afterDocId) {
    const idx = next.indexOf(afterDocId);
    if (idx !== -1) {
      next.splice(idx + 1, 0, docId);
      return normalizeTabOrder(next, pinnedTabIds);
    }
  }
  next.push(docId);
  return normalizeTabOrder(next, pinnedTabIds);
}

/**
 * Closes a single tab and computes the next active document ID.
 * When closing the last open tab, returns an empty tab list and `nextActiveDocId: ''`
 * (returning to the Workspace Home Dashboard), unless an explicit `fallbackDocId` is supplied.
 */
export function closeTabInList(
  openTabIds: readonly string[],
  pinnedTabIds: readonly string[],
  targetId: string,
  currentActiveId: string,
  fallbackDocId?: string | null
): { openTabIds: string[]; pinnedTabIds: string[]; nextActiveDocId: string } {
  const idx = openTabIds.indexOf(targetId);
  if (idx === -1) {
    return {
      ...normalizeTabOrder(openTabIds, pinnedTabIds),
      nextActiveDocId: currentActiveId,
    };
  }

  const remaining = openTabIds.filter((id) => id !== targetId);
  const nextPinned = pinnedTabIds.filter((id) => id !== targetId);

  if (remaining.length === 0) {
    if (fallbackDocId && fallbackDocId !== targetId) {
      return {
        openTabIds: [fallbackDocId],
        pinnedTabIds: [],
        nextActiveDocId: fallbackDocId,
      };
    }
    return {
      openTabIds: [],
      pinnedTabIds: [],
      nextActiveDocId: '',
    };
  }

  let nextActiveDocId = currentActiveId;
  if (currentActiveId === targetId) {
    // VSCode behavior: focus the tab to the right, or the new last tab if closing rightmost
    const neighborIdx = Math.min(idx, remaining.length - 1);
    nextActiveDocId = remaining[neighborIdx];
  }

  return {
    ...normalizeTabOrder(remaining, nextPinned),
    nextActiveDocId,
  };
}

/**
 * Closes all open tabs (returning cleanly to the Workspace Home Dashboard).
 * When `preservePinned` is true, keeps pinned tabs open and focuses the first pinned tab.
 */
export function closeAllTabsInList(
  openTabIds: readonly string[],
  pinnedTabIds: readonly string[],
  preservePinned = false
): { openTabIds: string[]; pinnedTabIds: string[]; nextActiveDocId: string } {
  if (!preservePinned) {
    return {
      openTabIds: [],
      pinnedTabIds: [],
      nextActiveDocId: '',
    };
  }
  const pinnedSet = new Set(pinnedTabIds);
  const remaining = openTabIds.filter((id) => pinnedSet.has(id));
  const normalized = normalizeTabOrder(remaining, pinnedTabIds);
  return {
    ...normalized,
    nextActiveDocId: normalized.openTabIds[0] ?? '',
  };
}

/**
 * Closes all unpinned tabs except `keepId`.
 */
export function closeOtherTabsInList(
  openTabIds: readonly string[],
  pinnedTabIds: readonly string[],
  keepId: string
): { openTabIds: string[]; pinnedTabIds: string[]; nextActiveDocId: string } {
  const pinnedSet = new Set(pinnedTabIds);
  const remaining = openTabIds.filter((id) => id === keepId || pinnedSet.has(id));
  const finalOpen = remaining.includes(keepId) ? remaining : [...remaining, keepId];
  return {
    ...normalizeTabOrder(finalOpen, pinnedTabIds),
    nextActiveDocId: keepId,
  };
}

/**
 * Closes all unpinned tabs to the right of `pivotId`.
 */
export function closeTabsToRightInList(
  openTabIds: readonly string[],
  pinnedTabIds: readonly string[],
  pivotId: string,
  currentActiveId: string
): { openTabIds: string[]; pinnedTabIds: string[]; nextActiveDocId: string } {
  const pivotIdx = openTabIds.indexOf(pivotId);
  if (pivotIdx === -1) {
    return {
      ...normalizeTabOrder(openTabIds, pinnedTabIds),
      nextActiveDocId: currentActiveId,
    };
  }
  const pinnedSet = new Set(pinnedTabIds);
  const remaining = openTabIds.filter(
    (id, idx) => idx <= pivotIdx || pinnedSet.has(id)
  );
  const nextActiveDocId = remaining.includes(currentActiveId)
    ? currentActiveId
    : pivotId;
  return {
    ...normalizeTabOrder(remaining, pinnedTabIds),
    nextActiveDocId,
  };
}

/**
 * Toggles pinned state of a tab and keeps pinned tabs grouped on the left.
 */
export function togglePinTabInList(
  openTabIds: readonly string[],
  pinnedTabIds: readonly string[],
  docId: string
): { openTabIds: string[]; pinnedTabIds: string[]; pinned: boolean } {
  if (!openTabIds.includes(docId)) {
    return { ...normalizeTabOrder(openTabIds, pinnedTabIds), pinned: false };
  }
  const isPinned = pinnedTabIds.includes(docId);
  const nextPinned = isPinned
    ? pinnedTabIds.filter((id) => id !== docId)
    : [...pinnedTabIds, docId];
  return {
    ...normalizeTabOrder(openTabIds, nextPinned),
    pinned: !isPinned,
  };
}

/**
 * Reorders `fromId` to `toId`'s position while keeping pinned/unpinned groups cleanly separated.
 */
export function reorderTabInList(
  openTabIds: readonly string[],
  pinnedTabIds: readonly string[],
  fromId: string,
  toId: string
): { openTabIds: string[]; pinnedTabIds: string[] } {
  if (fromId === toId) return normalizeTabOrder(openTabIds, pinnedTabIds);
  const fromIdx = openTabIds.indexOf(fromId);
  const toIdx = openTabIds.indexOf(toId);
  if (fromIdx === -1 || toIdx === -1) return normalizeTabOrder(openTabIds, pinnedTabIds);

  const next = [...openTabIds];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return normalizeTabOrder(next, pinnedTabIds);
}

/**
 * Prunes any tab IDs referencing deleted documents and ensures `activeDocId` is present.
 */
export function reconcileTabsWithDocuments(
  openTabIds: readonly string[],
  pinnedTabIds: readonly string[],
  validDocIds: ReadonlySet<string>,
  activeDocId: string
): { openTabIds: string[]; pinnedTabIds: string[] } {
  const kept = openTabIds.filter((id) => validDocIds.has(id));
  const keptPinned = pinnedTabIds.filter((id) => validDocIds.has(id));
  if (activeDocId && validDocIds.has(activeDocId) && !kept.includes(activeDocId)) {
    kept.push(activeDocId);
  }
  return normalizeTabOrder(kept, keptPinned);
}

/**
 * Pushes a new navigation visit onto the Back/Forward stack.
 */
export function pushNavHistory(
  history: NavHistoryState,
  docId: string
): NavHistoryState {
  if (!docId) return history;
  if (history.index >= 0 && history.entries[history.index] === docId) {
    return history;
  }
  const prefix = history.index >= 0 ? history.entries.slice(0, history.index + 1) : [];
  const nextEntries = [...prefix, docId];
  const trimmed =
    nextEntries.length > MAX_NAV_HISTORY
      ? nextEntries.slice(nextEntries.length - MAX_NAV_HISTORY)
      : nextEntries;
  return {
    entries: trimmed,
    index: trimmed.length - 1,
  };
}

export function canNavigateBack(history: NavHistoryState): boolean {
  return history.index > 0;
}

export function canNavigateForward(history: NavHistoryState): boolean {
  return history.index >= 0 && history.index < history.entries.length - 1;
}

export function stepNavHistoryBack(
  history: NavHistoryState
): { history: NavHistoryState; targetDocId: string | null } {
  if (!canNavigateBack(history)) {
    return { history, targetDocId: null };
  }
  const nextIndex = history.index - 1;
  return {
    history: { ...history, index: nextIndex },
    targetDocId: history.entries[nextIndex] ?? null,
  };
}

export function stepNavHistoryForward(
  history: NavHistoryState
): { history: NavHistoryState; targetDocId: string | null } {
  if (!canNavigateForward(history)) {
    return { history, targetDocId: null };
  }
  const nextIndex = history.index + 1;
  return {
    history: { ...history, index: nextIndex },
    targetDocId: history.entries[nextIndex] ?? null,
  };
}

/**
 * Prunes deleted doc IDs from navigation history and collapses adjacent duplicates.
 */
export function pruneNavHistory(
  history: NavHistoryState,
  validDocIds: ReadonlySet<string>,
  activeDocId: string
): NavHistoryState {
  const filtered: string[] = [];
  let newIndex = -1;
  for (let i = 0; i < history.entries.length; i++) {
    const id = history.entries[i];
    if (!validDocIds.has(id)) continue;
    if (filtered.length > 0 && filtered[filtered.length - 1] === id) {
      if (i <= history.index) newIndex = filtered.length - 1;
      continue;
    }
    filtered.push(id);
    if (i <= history.index) newIndex = filtered.length - 1;
  }

  if (filtered.length === 0) {
    return activeDocId && validDocIds.has(activeDocId)
      ? { entries: [activeDocId], index: 0 }
      : { entries: [], index: -1 };
  }

  const clampedIndex = Math.max(0, Math.min(newIndex === -1 ? filtered.length - 1 : newIndex, filtered.length - 1));
  return { entries: filtered, index: clampedIndex };
}
