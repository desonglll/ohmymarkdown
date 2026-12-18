import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { EditorView, type Panel, type ViewUpdate } from '@codemirror/view';
import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  selectMatches,
  setSearchQuery,
} from '@codemirror/search';
import { findNotesCommentRange } from '@/editor/notes/noteStore';

export const setSearchReplaceExpandedEffect = StateEffect.define<boolean>();

export const searchReplaceExpandedField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSearchReplaceExpandedEffect)) {
        return effect.value;
      }
    }
    return value;
  },
});

export const OPEN_GLOBAL_SEARCH_FROM_PANEL_EVENT = 'typomark:open-global-search';

export interface ModernSearchPanelOptions {
  /** Called when the user clicks "全局" inside the find bar to escalate to workspace search */
  onEscalateToGlobalSearch?: (query: string) => void;
}

const MAX_COUNTED_MATCHES = 1000;

interface MatchCountSummary {
  total: number;
  current: number; // 1-based, or 0 if selection is not on a match
  capped: boolean;
}

/**
 * Counts matches for `query` inside the visible Markdown body (excluding any
 * trailing `<!-- typomark:notes -->` block) and determines the 1-based index
 * of the match currently intersecting the main selection.
 */
export function computeDocumentSearchMatchCount(
  view: EditorView,
  query: SearchQuery
): MatchCountSummary {
  if (!query.search || !query.valid) {
    return { total: 0, current: 0, capped: false };
  }

  const docStr = view.state.doc.toString();
  const notesRange = findNotesCommentRange(docStr);
  const limitTo =
    notesRange && notesRange.from >= 0 ? Math.min(notesRange.from, view.state.doc.length) : view.state.doc.length;

  const { from: selFrom, to: selTo } = view.state.selection.main;
  let total = 0;
  let current = 0;
  let capped = false;

  try {
    const cursor = query.getCursor(view.state, 0, limitTo);
    while (true) {
      const next = cursor.next();
      if (next.done) break;
      const { from, to } = next.value;
      if (from === to) continue;
      total += 1;
      if (
        current === 0 &&
        ((selFrom === from && selTo === to) || (selFrom >= from && selFrom <= to))
      ) {
        current = total;
      }
      if (total >= MAX_COUNTED_MATCHES) {
        capped = true;
        break;
      }
    }
  } catch {
    return { total: 0, current: 0, capped: false };
  }

  return { total, current, capped };
}

function createModernSearchPanel(
  view: EditorView,
  options: ModernSearchPanelOptions
): Panel {
  const initialQuery = getSearchQuery(view.state);
  let replaceExpanded = view.state.field(searchReplaceExpandedField, false) ?? false;

  // Root floating container
  const dom = document.createElement('div');
  dom.className = 'cm-om-search-panel';
  dom.setAttribute('role', 'region');
  dom.setAttribute('aria-label', '文档内查找与替换');

  // -------------------------------------------------------------------------
  // Row 1: Find
  // -------------------------------------------------------------------------
  const findRow = document.createElement('div');
  findRow.className = 'cm-om-search-row';

  const toggleReplaceBtn = document.createElement('button');
  toggleReplaceBtn.type = 'button';
  toggleReplaceBtn.className = 'cm-om-search-icon-btn cm-om-search-chevron';
  toggleReplaceBtn.title = '展开 / 收起替换';
  toggleReplaceBtn.setAttribute('aria-label', '展开或收起替换');
  toggleReplaceBtn.innerHTML =
    '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4l4 4-4 4"/></svg>';

  const inputShell = document.createElement('div');
  inputShell.className = 'cm-om-search-input-shell';

  const searchIcon = document.createElement('span');
  searchIcon.className = 'cm-om-search-leading-icon';
  searchIcon.setAttribute('aria-hidden', 'true');
  searchIcon.innerHTML =
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

  const searchInput = document.createElement('input');
  searchInput.type = 'text';
  searchInput.name = 'search';
  searchInput.className = 'cm-om-search-input';
  searchInput.placeholder = '查找文档内容…';
  searchInput.value = initialQuery.search;
  searchInput.setAttribute('main-field', 'true');
  searchInput.setAttribute('autocomplete', 'off');
  searchInput.setAttribute('spellcheck', 'false');

  const countBadge = document.createElement('span');
  countBadge.className = 'cm-om-search-count';
  countBadge.style.display = 'none';

  const flagsGroup = document.createElement('div');
  flagsGroup.className = 'cm-om-search-flags';

  const caseBtn = document.createElement('button');
  caseBtn.type = 'button';
  caseBtn.className = 'cm-om-search-flag';
  caseBtn.textContent = 'Aa';
  caseBtn.title = '区分大小写';

  const wordBtn = document.createElement('button');
  wordBtn.type = 'button';
  wordBtn.className = 'cm-om-search-flag';
  wordBtn.textContent = '\\b';
  wordBtn.title = '全词匹配';

  const regexBtn = document.createElement('button');
  regexBtn.type = 'button';
  regexBtn.className = 'cm-om-search-flag';
  regexBtn.textContent = '.*';
  regexBtn.title = '正则表达式';

  flagsGroup.appendChild(caseBtn);
  flagsGroup.appendChild(wordBtn);
  flagsGroup.appendChild(regexBtn);

  inputShell.appendChild(searchIcon);
  inputShell.appendChild(searchInput);
  inputShell.appendChild(countBadge);
  inputShell.appendChild(flagsGroup);

  const actionsGroup = document.createElement('div');
  actionsGroup.className = 'cm-om-search-actions';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'cm-om-search-icon-btn';
  prevBtn.title = '上一处 (Shift+Enter)';
  prevBtn.setAttribute('aria-label', '上一处');
  prevBtn.innerHTML =
    '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10l4-4 4 4"/></svg>';

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'cm-om-search-icon-btn';
  nextBtn.title = '下一处 (Enter)';
  nextBtn.setAttribute('aria-label', '下一处');
  nextBtn.innerHTML =
    '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>';

  const selectAllBtn = document.createElement('button');
  selectAllBtn.type = 'button';
  selectAllBtn.className = 'cm-om-search-pill-btn';
  selectAllBtn.textContent = '全选';
  selectAllBtn.title = '多光标选中全部匹配项';

  const globalBtn = document.createElement('button');
  globalBtn.type = 'button';
  globalBtn.className = 'cm-om-search-pill-btn cm-om-search-pill-accent';
  globalBtn.textContent = '跨文档';
  globalBtn.title = '切换到全工作区跨文档搜索 (⌘⇧F)';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'cm-om-search-icon-btn';
  closeBtn.title = '关闭 (Esc)';
  closeBtn.setAttribute('aria-label', '关闭查找栏');
  closeBtn.innerHTML =
    '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

  actionsGroup.appendChild(prevBtn);
  actionsGroup.appendChild(nextBtn);
  actionsGroup.appendChild(selectAllBtn);
  actionsGroup.appendChild(globalBtn);
  actionsGroup.appendChild(closeBtn);

  findRow.appendChild(toggleReplaceBtn);
  findRow.appendChild(inputShell);
  findRow.appendChild(actionsGroup);
  dom.appendChild(findRow);

  // -------------------------------------------------------------------------
  // Row 2: Smooth Collapsible Replace (CSS Grid 0fr -> 1fr spring unfold)
  // -------------------------------------------------------------------------
  const replaceCollapse = document.createElement('div');
  replaceCollapse.className = 'cm-om-replace-collapse';

  const replaceCollapseInner = document.createElement('div');
  replaceCollapseInner.className = 'cm-om-replace-collapse-inner';

  const replaceRow = document.createElement('div');
  replaceRow.className = 'cm-om-search-row cm-om-replace-row';

  const spacer = document.createElement('span');
  spacer.className = 'cm-om-search-chevron-spacer';

  const replaceShell = document.createElement('div');
  replaceShell.className = 'cm-om-search-input-shell';

  const replaceIcon = document.createElement('span');
  replaceIcon.className = 'cm-om-search-leading-icon';
  replaceIcon.setAttribute('aria-hidden', 'true');
  replaceIcon.innerHTML =
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>';

  const replaceInput = document.createElement('input');
  replaceInput.type = 'text';
  replaceInput.name = 'replace';
  replaceInput.className = 'cm-om-search-input';
  replaceInput.placeholder = '替换为…';
  replaceInput.value = initialQuery.replace;
  replaceInput.setAttribute('autocomplete', 'off');
  replaceInput.setAttribute('spellcheck', 'false');

  replaceShell.appendChild(replaceIcon);
  replaceShell.appendChild(replaceInput);

  const replaceActions = document.createElement('div');
  replaceActions.className = 'cm-om-search-actions';

  const replaceOneBtn = document.createElement('button');
  replaceOneBtn.type = 'button';
  replaceOneBtn.className = 'cm-om-search-pill-btn';
  replaceOneBtn.textContent = '替换';
  replaceOneBtn.title = '替换当前匹配项 (Enter)';

  const replaceAllBtn = document.createElement('button');
  replaceAllBtn.type = 'button';
  replaceAllBtn.className = 'cm-om-search-pill-btn cm-om-search-pill-primary';
  replaceAllBtn.textContent = '全部替换';
  replaceAllBtn.title = '替换本文档内全部匹配项 (⌘↵)';

  replaceActions.appendChild(replaceOneBtn);
  replaceActions.appendChild(replaceAllBtn);

  replaceRow.appendChild(spacer);
  replaceRow.appendChild(replaceShell);
  replaceRow.appendChild(replaceActions);
  replaceCollapseInner.appendChild(replaceRow);
  replaceCollapse.appendChild(replaceCollapseInner);
  dom.appendChild(replaceCollapse);

  // -------------------------------------------------------------------------
  // State Sync Helpers
  // -------------------------------------------------------------------------
  let caseSensitive = initialQuery.caseSensitive;
  let wholeWord = initialQuery.wholeWord;
  let regexp = initialQuery.regexp;

  const syncReplaceVisibility = () => {
    replaceCollapse.classList.toggle('is-open', replaceExpanded);
    replaceCollapse.setAttribute('aria-hidden', replaceExpanded ? 'false' : 'true');
    replaceInput.tabIndex = replaceExpanded ? 0 : -1;
    replaceOneBtn.tabIndex = replaceExpanded ? 0 : -1;
    replaceAllBtn.tabIndex = replaceExpanded ? 0 : -1;
    toggleReplaceBtn.classList.toggle('is-open', replaceExpanded);
  };

  const syncFlagButtons = () => {
    caseBtn.classList.toggle('is-active', caseSensitive);
    wordBtn.classList.toggle('is-active', wholeWord);
    regexBtn.classList.toggle('is-active', regexp);
  };

  const updateCountBadge = (query: SearchQuery) => {
    if (!query.search) {
      countBadge.style.display = 'none';
      countBadge.classList.remove('is-empty', 'is-error');
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      selectAllBtn.disabled = true;
      replaceOneBtn.disabled = true;
      replaceAllBtn.disabled = true;
      return;
    }

    countBadge.style.display = 'inline-flex';
    if (!query.valid) {
      countBadge.textContent = '正则错误';
      countBadge.classList.add('is-error');
      countBadge.classList.remove('is-empty');
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      selectAllBtn.disabled = true;
      replaceOneBtn.disabled = true;
      replaceAllBtn.disabled = true;
      return;
    }

    const { total, current, capped } = computeDocumentSearchMatchCount(view, query);
    countBadge.classList.remove('is-error');
    if (total === 0) {
      countBadge.textContent = '无匹配';
      countBadge.classList.add('is-empty');
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      selectAllBtn.disabled = true;
      replaceOneBtn.disabled = true;
      replaceAllBtn.disabled = true;
    } else {
      const totalLabel = capped ? `${MAX_COUNTED_MATCHES}+` : String(total);
      countBadge.textContent = current > 0 ? `${current} / ${totalLabel}` : `${totalLabel} 处`;
      countBadge.classList.remove('is-empty');
      prevBtn.disabled = false;
      nextBtn.disabled = false;
      selectAllBtn.disabled = false;
      replaceOneBtn.disabled = false;
      replaceAllBtn.disabled = false;
    }
  };

  const commitQuery = (jumpToFirst = false) => {
    const nextQuery = new SearchQuery({
      search: searchInput.value,
      caseSensitive,
      regexp,
      wholeWord,
      replace: replaceInput.value,
    });
    const prevQuery = getSearchQuery(view.state);
    if (!nextQuery.eq(prevQuery)) {
      view.dispatch({ effects: setSearchQuery.of(nextQuery) });
    }
    if (jumpToFirst && nextQuery.valid && nextQuery.search) {
      const { from: selFrom, to: selTo } = view.state.selection.main;
      // Only jump automatically if current selection isn't already a match
      const curText = view.state.sliceDoc(selFrom, selTo);
      const alreadyMatches =
        curText.length > 0 &&
        (caseSensitive
          ? curText === nextQuery.search
          : curText.toLowerCase() === nextQuery.search.toLowerCase());
      if (!alreadyMatches) {
        findNext(view);
      }
    }
    updateCountBadge(nextQuery);
  };

  // Wire events
  let isComposing = false;
  searchInput.addEventListener('compositionstart', () => {
    isComposing = true;
  });
  searchInput.addEventListener('compositionend', () => {
    isComposing = false;
    commitQuery(true);
  });
  searchInput.addEventListener('input', () => {
    if (!isComposing) commitQuery(true);
  });
  replaceInput.addEventListener('input', () => {
    commitQuery(false);
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      commitQuery(false);
      if (e.shiftKey) findPrevious(view);
      else findNext(view);
      updateCountBadge(getSearchQuery(view.state));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSearchPanel(view);
      view.focus();
    } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      const q = searchInput.value.trim();
      closeSearchPanel(view);
      options.onEscalateToGlobalSearch?.(q);
    }
  });

  replaceInput.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      commitQuery(false);
      if (e.metaKey || e.ctrlKey) {
        replaceAll(view);
      } else {
        replaceNext(view);
      }
      updateCountBadge(getSearchQuery(view.state));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSearchPanel(view);
      view.focus();
    }
  });

  toggleReplaceBtn.addEventListener('click', (e) => {
    e.preventDefault();
    replaceExpanded = !replaceExpanded;
    view.dispatch({ effects: setSearchReplaceExpandedEffect.of(replaceExpanded) });
    syncReplaceVisibility();
    if (replaceExpanded) {
      replaceInput.focus();
      replaceInput.select();
    } else {
      searchInput.focus();
    }
  });

  caseBtn.addEventListener('click', () => {
    caseSensitive = !caseSensitive;
    syncFlagButtons();
    commitQuery(false);
    searchInput.focus();
  });

  wordBtn.addEventListener('click', () => {
    wholeWord = !wholeWord;
    syncFlagButtons();
    commitQuery(false);
    searchInput.focus();
  });

  regexBtn.addEventListener('click', () => {
    regexp = !regexp;
    syncFlagButtons();
    commitQuery(false);
    searchInput.focus();
  });

  prevBtn.addEventListener('click', () => {
    commitQuery(false);
    findPrevious(view);
    updateCountBadge(getSearchQuery(view.state));
  });

  nextBtn.addEventListener('click', () => {
    commitQuery(false);
    findNext(view);
    updateCountBadge(getSearchQuery(view.state));
  });

  selectAllBtn.addEventListener('click', () => {
    commitQuery(false);
    selectMatches(view);
    view.focus();
  });

  globalBtn.addEventListener('click', () => {
    const q = searchInput.value.trim();
    closeSearchPanel(view);
    if (options.onEscalateToGlobalSearch) {
      options.onEscalateToGlobalSearch(q);
    } else {
      view.dom.dispatchEvent(
        new CustomEvent(OPEN_GLOBAL_SEARCH_FROM_PANEL_EVENT, {
          bubbles: true,
          detail: { query: q },
        })
      );
    }
  });

  closeBtn.addEventListener('click', () => {
    closeSearchPanel(view);
    view.focus();
  });

  replaceOneBtn.addEventListener('click', () => {
    commitQuery(false);
    replaceNext(view);
    updateCountBadge(getSearchQuery(view.state));
  });

  replaceAllBtn.addEventListener('click', () => {
    commitQuery(false);
    replaceAll(view);
    updateCountBadge(getSearchQuery(view.state));
  });

  // Prevent pointer clicks on the floating panel from bubbling into the editor
  dom.addEventListener('mousedown', (e) => {
    e.stopPropagation();
  });

  syncReplaceVisibility();
  syncFlagButtons();
  updateCountBadge(initialQuery);

  return {
    dom,
    top: true,
    mount() {
      searchInput.focus();
      searchInput.select();
    },
    update(update: ViewUpdate) {
      for (const tr of update.transactions) {
        for (const effect of tr.effects) {
          if (effect.is(setSearchQuery)) {
            const q = effect.value;
            if (searchInput.value !== q.search && document.activeElement !== searchInput) {
              searchInput.value = q.search;
            }
            if (replaceInput.value !== q.replace && document.activeElement !== replaceInput) {
              replaceInput.value = q.replace;
            }
            caseSensitive = q.caseSensitive;
            wholeWord = q.wholeWord;
            regexp = q.regexp;
            syncFlagButtons();
          } else if (effect.is(setSearchReplaceExpandedEffect)) {
            replaceExpanded = effect.value;
            syncReplaceVisibility();
            if (replaceExpanded) {
              requestAnimationFrame(() => {
                replaceInput.focus();
                replaceInput.select();
              });
            }
          }
        }
      }
      if (
        update.docChanged ||
        update.selectionSet ||
        update.transactions.some((t) => t.effects.some((e) => e.is(setSearchQuery)))
      ) {
        updateCountBadge(getSearchQuery(update.state));
      }
    },
  };
}

/**
 * Helper command to open the search panel in either Find or Find+Replace mode.
 */
export function openModernSearchPanel(view: EditorView, withReplace = false): boolean {
  const opened = openSearchPanel(view);
  view.dispatch({ effects: setSearchReplaceExpandedEffect.of(withReplace) });
  return opened;
}

/**
 * Drop-in CodeMirror 6 search extension with our floating top-right
 * glassmorphic Find & Replace panel and live match counter.
 */
export function createModernSearchExtension(
  options: ModernSearchPanelOptions = {}
): Extension {
  return [
    searchReplaceExpandedField,
    search({
      top: true,
      createPanel: (view) => createModernSearchPanel(view, options),
      scrollToMatch: (range) => EditorView.scrollIntoView(range, { y: 'center' }),
    }),
  ];
}
