import {
  StateEffect,
  StateField,
  type Extension,
  type Range,
} from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import type { EmacsMinibufferMode, EmacsStatusState } from '@/types';

export type EmacsPrefix = '' | 'C-x' | 'M-g' | 'C-h' | 'ESC';

export interface IsearchMatch {
  from: number;
  to: number;
}

export interface EmacsInternalState {
  mark: number | null;
  markActive: boolean;
  prefix: EmacsPrefix;
  universalArg: number | null;
  universalArgPower: number;
  universalArgEnteringDigits: boolean;
  universalArgNegative: boolean;
  lastCommand: string;
  lastYankRange: { from: number; to: number } | null;
  recenterStep: 0 | 1 | 2;
  goalColumn: number | null;
  message: string;
  messageSeq: number;
  minibufferMode: EmacsMinibufferMode;
  minibufferQuery: string;
  minibufferInfo: string;
  /** The search string captured in M-% query-replace-find */
  replaceFrom: string;
  /** The replacement string captured in M-% query-replace-with */
  replaceTarget: string;
  /** Number of replacements performed in current M-% session */
  replaceCount: number;
  lastSearchQuery: string;
  isearchMatches: IsearchMatch[];
  isearchIndex: number;
  isearchOrigin: number;
  isearchDirection: 'forward' | 'backward';
}

export const INITIAL_EMACS_STATE: EmacsInternalState = {
  mark: null,
  markActive: false,
  prefix: '',
  universalArg: null,
  universalArgPower: 0,
  universalArgEnteringDigits: false,
  universalArgNegative: false,
  lastCommand: '',
  lastYankRange: null,
  recenterStep: 0,
  goalColumn: null,
  message: '',
  messageSeq: 0,
  minibufferMode: 'none',
  minibufferQuery: '',
  minibufferInfo: '',
  replaceFrom: '',
  replaceTarget: '',
  replaceCount: 0,
  lastSearchQuery: '',
  isearchMatches: [],
  isearchIndex: -1,
  isearchOrigin: 0,
  isearchDirection: 'forward',
};

export const setEmacsStateEffect = StateEffect.define<Partial<EmacsInternalState>>();

export const setEmacsMarkEffect = StateEffect.define<{
  pos: number | null;
  active: boolean;
  message?: string;
}>();

export const setEmacsPrefixEffect = StateEffect.define<EmacsPrefix>();

export const setUniversalArgEffect = StateEffect.define<{
  value: number | null;
  power?: number;
  enteringDigits?: boolean;
  negative?: boolean;
}>();

export const setEmacsMessageEffect = StateEffect.define<string>();

export const emacsQuitEffect = StateEffect.define<void>();

export const setIsearchStateEffect = StateEffect.define<{
  mode: EmacsMinibufferMode;
  query: string;
  matches: IsearchMatch[];
  index: number;
  origin?: number;
  direction?: 'forward' | 'backward';
  info?: string;
  replaceFrom?: string;
  replaceTarget?: string;
  replaceCount?: number;
  lastSearchQuery?: string;
}>();

export const emacsStateField = StateField.define<EmacsInternalState>({
  create() {
    return { ...INITIAL_EMACS_STATE };
  },
  update(value, tr) {
    let next = value;
    let changed = false;

    const ensureCopy = (): EmacsInternalState => {
      if (!changed) {
        next = { ...value };
        changed = true;
      }
      return next;
    };

    if (tr.docChanged) {
      const copy = ensureCopy();
      if (copy.mark !== null) {
        copy.mark = tr.changes.mapPos(copy.mark);
      }
      copy.isearchOrigin = tr.changes.mapPos(copy.isearchOrigin);
      if (copy.lastYankRange) {
        copy.lastYankRange = {
          from: tr.changes.mapPos(copy.lastYankRange.from),
          to: tr.changes.mapPos(copy.lastYankRange.to),
        };
      }
      if (copy.isearchMatches.length > 0) {
        copy.isearchMatches = copy.isearchMatches
          .map((m) => ({
            from: tr.changes.mapPos(m.from, 1),
            to: tr.changes.mapPos(m.to, -1),
          }))
          .filter((m) => m.from < m.to);
      }
    }

    let explicitCommandUpdate = false;

    for (const effect of tr.effects) {
      if (effect.is(emacsQuitEffect)) {
        const copy = ensureCopy();
        copy.prefix = '';
        copy.markActive = false;
        copy.universalArg = null;
        copy.universalArgPower = 0;
        copy.universalArgEnteringDigits = false;
        copy.universalArgNegative = false;
        copy.lastCommand = 'quit';
        copy.lastYankRange = null;
        copy.goalColumn = null;
        copy.minibufferMode = 'none';
        copy.minibufferQuery = '';
        copy.minibufferInfo = '';
        copy.replaceFrom = '';
        copy.replaceTarget = '';
        copy.replaceCount = 0;
        copy.isearchMatches = [];
        copy.isearchIndex = -1;
        copy.message = 'Quit';
        copy.messageSeq = value.messageSeq + 1;
        explicitCommandUpdate = true;
      } else if (effect.is(setEmacsMarkEffect)) {
        const copy = ensureCopy();
        copy.mark = effect.value.pos;
        copy.markActive = effect.value.active;
        if (effect.value.message !== undefined) {
          copy.message = effect.value.message;
          copy.messageSeq = copy.messageSeq + 1;
        }
        copy.lastCommand = 'set-mark';
        explicitCommandUpdate = true;
      } else if (effect.is(setEmacsPrefixEffect)) {
        const copy = ensureCopy();
        copy.prefix = effect.value;
        copy.universalArgEnteringDigits = false;
        explicitCommandUpdate = true;
      } else if (effect.is(setUniversalArgEffect)) {
        const copy = ensureCopy();
        copy.universalArg = effect.value.value;
        if (effect.value.power !== undefined) {
          copy.universalArgPower = effect.value.power;
        }
        if (effect.value.enteringDigits !== undefined) {
          copy.universalArgEnteringDigits = effect.value.enteringDigits;
        }
        if (effect.value.negative !== undefined) {
          copy.universalArgNegative = effect.value.negative;
        }
        copy.lastCommand = 'universal-argument';
        explicitCommandUpdate = true;
      } else if (effect.is(setEmacsMessageEffect)) {
        const copy = ensureCopy();
        copy.message = effect.value;
        copy.messageSeq = copy.messageSeq + 1;
      } else if (effect.is(setIsearchStateEffect)) {
        const copy = ensureCopy();
        const v = effect.value;
        copy.minibufferMode = v.mode;
        copy.minibufferQuery = v.query;
        copy.isearchMatches = v.matches;
        copy.isearchIndex = v.index;
        if (v.origin !== undefined) copy.isearchOrigin = v.origin;
        if (v.direction !== undefined) copy.isearchDirection = v.direction;
        if (v.info !== undefined) copy.minibufferInfo = v.info;
        if (v.replaceFrom !== undefined) copy.replaceFrom = v.replaceFrom;
        if (v.replaceTarget !== undefined) copy.replaceTarget = v.replaceTarget;
        if (v.replaceCount !== undefined) copy.replaceCount = v.replaceCount;
        if (v.lastSearchQuery !== undefined) copy.lastSearchQuery = v.lastSearchQuery;
        copy.prefix = '';
        copy.universalArg = null;
        copy.universalArgPower = 0;
        copy.universalArgEnteringDigits = false;
        copy.universalArgNegative = false;
        copy.lastCommand = v.mode === 'none' ? 'isearch-exit' : 'isearch';
        explicitCommandUpdate = true;
      } else if (effect.is(setEmacsStateEffect)) {
        const copy = ensureCopy();
        const patch = effect.value;
        Object.assign(copy, patch);
        if (patch.message !== undefined && patch.message !== '') {
          copy.messageSeq = copy.messageSeq + 1;
        }
        if (patch.lastCommand !== undefined) {
          explicitCommandUpdate = true;
        }
      }
    }

    // If a non-Emacs edit occurred (e.g. regular typing), break kill/yank/recenter chains
    if (tr.docChanged && !explicitCommandUpdate) {
      const copy = ensureCopy();
      copy.lastCommand = 'self-insert';
      copy.lastYankRange = null;
      copy.goalColumn = null;
    }

    return next;
  },
});

/**
 * CM6 decorations for active Emacs mark region (`.cm-emacs-mark`)
 * and incremental search / query-replace matches (`.cm-isearch-match`, `.cm-isearch-current`).
 */
export const emacsDecorationsExtension: Extension = EditorView.decorations.compute(
  [emacsStateField],
  (state): DecorationSet => {
    const emacs = state.field(emacsStateField, false);
    if (!emacs) return Decoration.none;

    const ranges: Range<Decoration>[] = [];
    const docLen = state.doc.length;

    if (emacs.markActive && emacs.mark !== null) {
      const head = state.selection.main.head;
      const from = Math.max(0, Math.min(emacs.mark, head, docLen));
      const to = Math.max(0, Math.min(Math.max(emacs.mark, head), docLen));
      if (from < to) {
        ranges.push(Decoration.mark({ class: 'cm-emacs-mark' }).range(from, to));
      }
    }

    if (emacs.minibufferMode !== 'none' && emacs.isearchMatches.length > 0) {
      for (let i = 0; i < emacs.isearchMatches.length; i++) {
        const m = emacs.isearchMatches[i];
        const from = Math.max(0, Math.min(m.from, docLen));
        const to = Math.max(0, Math.min(m.to, docLen));
        if (from < to) {
          const cls = i === emacs.isearchIndex ? 'cm-isearch-current' : 'cm-isearch-match';
          ranges.push(Decoration.mark({ class: cls }).range(from, to));
        }
      }
    }

    return Decoration.set(ranges, true);
  }
);

/**
 * Format prefix chord display string for the status bar / echo area,
 * e.g. "C-u 4", "C-x", "C-u 4 C-x", "M-g", "C-h".
 */
export function formatPrefixDisplay(state: EmacsInternalState): string {
  const parts: string[] = [];
  if (state.universalArg !== null) {
    if (state.universalArgNegative && state.universalArg === -1 && state.universalArgEnteringDigits) {
      parts.push('C-u -');
    } else {
      parts.push(`C-u ${state.universalArg}`);
    }
  }
  if (state.prefix) {
    parts.push(state.prefix);
  }
  return parts.join(' ');
}

export function toEmacsStatusState(
  state: EmacsInternalState,
  enabled = true
): EmacsStatusState {
  return {
    enabled,
    prefix: formatPrefixDisplay(state),
    message: state.message,
    messageSeq: state.messageSeq,
    markActive: state.markActive,
    minibufferMode: state.minibufferMode,
    minibufferQuery: state.minibufferQuery,
    minibufferInfo: state.minibufferInfo,
    replaceTarget: state.replaceTarget || undefined,
  };
}

/**
 * Smart-case substring search (case-insensitive when query is all lowercase,
 * case-sensitive when query contains uppercase characters — authentic Emacs behavior).
 */
export function findAllMatches(docText: string, query: string): IsearchMatch[] {
  if (!query) return [];
  const caseSensitive = query !== query.toLowerCase();
  const haystack = caseSensitive ? docText : docText.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();

  const matches: IsearchMatch[] = [];
  let pos = 0;
  const step = Math.max(1, needle.length);

  while (pos <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    matches.push({ from: idx, to: idx + query.length });
    pos = idx + step;
  }

  return matches;
}

/**
 * Finds the index of the nearest match from `origin` in the given direction,
 * wrapping around if no match exists ahead/behind.
 */
export function findBestMatchIndex(
  matches: IsearchMatch[],
  origin: number,
  direction: 'forward' | 'backward'
): number {
  if (matches.length === 0) return -1;

  if (direction === 'forward') {
    for (let i = 0; i < matches.length; i++) {
      if (matches[i].from >= origin) return i;
    }
    return 0;
  } else {
    for (let i = matches.length - 1; i >= 0; i--) {
      if (matches[i].from <= origin) return i;
    }
    return matches.length - 1;
  }
}
