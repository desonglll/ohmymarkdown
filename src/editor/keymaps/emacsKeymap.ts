import { undo } from '@codemirror/commands';
import {
  EditorSelection,
  Prec,
  type Extension,
  type TransactionSpec,
} from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';
import type { EditorActionId, EmacsStatusState } from '@/types';
import {
  blockWidgetsField,
  documentStructureField,
  getEditableBodyBounds,
} from '@/editor/livePreview/blockWidgets';
import {
  findNextWordEndInDoc,
  findPrevWordStartInDoc,
} from '@/editor/wordSegmentation';
import {
  emacsDecorationsExtension,
  emacsQuitEffect,
  emacsStateField,
  findAllMatches,
  findBestMatchIndex,
  setEmacsMarkEffect,
  setEmacsMessageEffect,
  setEmacsPrefixEffect,
  setEmacsStateEffect,
  setIsearchStateEffect,
  setUniversalArgEffect,
  toEmacsStatusState,
  type EmacsInternalState,
  type IsearchMatch,
} from './emacsState';
import { globalKillRing, type KillRing } from './killRing';
import {
  isBrowserSafeTyporaChordOnWindows,
  isImeComposing,
} from './platformKeys';

export interface EmacsCallbacks {
  onStatusChange: (status: EmacsStatusState) => void;
  onOpenCommandPalette: () => void;
  onOpenShortcuts: () => void;
  onAction: (action: EditorActionId) => void;
  onSwitchBuffer: () => void;
}

/** Structural subset of CM6 EditorView so commands also run in headless unit tests */
export type EmacsViewLike = Pick<EditorView, 'state' | 'dispatch'> &
  Partial<Pick<EditorView, 'focus' | 'moveVertically' | 'dom' | 'defaultLineHeight'>>;

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR_RE.test(ch);
}

export function findWordForward(text: string, pos: number, count = 1): number {
  return findNextWordEndInDoc(text, pos, count);
}

export function findWordBackward(text: string, pos: number, count = 1): number {
  return findPrevWordStartInDoc(text, pos, count);
}

function findSentenceForward(text: string, pos: number, count = 1): number {
  let p = Math.max(0, Math.min(pos, text.length));
  const sentenceEndRe = /(?:[.!?。！？]+(?:\s+|$)|\n\s*\n)/g;
  for (let i = 0; i < count; i++) {
    sentenceEndRe.lastIndex = p;
    const match = sentenceEndRe.exec(text);
    if (!match) {
      p = text.length;
      break;
    }
    const end = match.index + match[0].length;
    p = end === p ? Math.min(text.length, p + 1) : end;
  }
  return p;
}

function findSentenceBackward(text: string, pos: number, count = 1): number {
  let p = Math.max(0, Math.min(pos, text.length));
  const sentenceEndRe = /(?:[.!?。！？]+(?:\s+|$)|\n\s*\n)/g;
  for (let i = 0; i < count; i++) {
    const slice = text.slice(0, p).trimEnd();
    if (slice.length === 0) {
      p = 0;
      break;
    }
    let lastEnd = 0;
    sentenceEndRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = sentenceEndRe.exec(slice)) !== null) {
      const candidate = m.index + m[0].length;
      if (candidate < slice.length) {
        lastEnd = candidate;
      }
    }
    p = lastEnd;
  }
  return p;
}

function getEmacsState(view: EmacsViewLike): EmacsInternalState {
  return view.state.field(emacsStateField);
}

/**
 * Normalizes a DOM KeyboardEvent into canonical Emacs chord notation.
 * Inspects `event.code` when Alt or Ctrl is held so macOS Option/Alt dead keys
 * (e.g. Option+f -> "ƒ", Option+Shift+, -> "¯") map cleanly to M-f, M-<, M->, M-%, etc.
 */
export function normalizeEmacsKey(event: KeyboardEvent): string | null {
  const { key, code, ctrlKey, altKey, metaKey, shiftKey } = event;

  // Never hijack Meta/Command chords (Cmd+C, Cmd+V, Cmd+B, Cmd+S, etc.)
  if (metaKey) return null;

  // Ignore bare modifier presses
  if (
    key === 'Control' ||
    key === 'Alt' ||
    key === 'Meta' ||
    key === 'Shift' ||
    key === 'AltGraph'
  ) {
    return null;
  }

  let base: string | null = null;

  if (code) {
    const letterMatch = /^Key([A-Z])$/.exec(code);
    const digitMatch = /^Digit([0-9])$/.exec(code);

    if (letterMatch) {
      base = letterMatch[1].toLowerCase();
    } else if (digitMatch) {
      const d = digitMatch[1];
      if (shiftKey && (altKey || ctrlKey)) {
        const shiftedDigits: Record<string, string> = {
          '1': '!',
          '2': '@',
          '3': '#',
          '4': '$',
          '5': '%',
          '6': '^',
          '7': '&',
          '8': '*',
          '9': '(',
          '0': ')',
        };
        base = shiftedDigits[d] ?? d;
      } else {
        base = d;
      }
    } else if (code === 'Space') {
      base = 'Space';
    } else if (code === 'Backspace') {
      base = 'Backspace';
    } else if (code === 'Escape') {
      base = 'Escape';
    } else if (code === 'Enter') {
      base = 'Enter';
    } else if (code === 'Comma') {
      base = shiftKey ? '<' : ',';
    } else if (code === 'Period') {
      base = shiftKey ? '>' : '.';
    } else if (code === 'Slash') {
      base = shiftKey ? '?' : '/';
    } else if (code === 'Minus') {
      base = shiftKey ? '_' : '-';
    } else if (code === 'Backslash') {
      base = shiftKey ? '|' : '\\';
    }
  }

  // Fallback for synthetic events without `code` or non-QWERTY punctuation
  if (!base) {
    if (key === ' ') base = 'Space';
    else if (key === 'Backspace' || key === 'Escape' || key === 'Enter') base = key;
    else if (key.length === 1) base = ctrlKey || altKey ? key.toLowerCase() : key;
    else return null;
  }

  if (ctrlKey && altKey) {
    return `C-M-${base}`;
  }
  if (ctrlKey) {
    if (base === '2' && shiftKey) return 'C-@';
    if (key === '@' || base === '@') return 'C-@';
    if (key === '_' || base === '_') return 'C-_';
    return `C-${base}`;
  }
  if (altKey) {
    return `M-${base}`;
  }

  // Plain key (only consumed during prefixes, universal-arg digits, or query-replace-confirm)
  if (base === 'Space') return 'Space';
  if (base === 'Backspace' || base === 'Escape' || base === 'Enter') return base;
  return key.length === 1 ? key : base;
}

function buildMoveSelection(
  emacs: EmacsInternalState,
  newPos: number,
  docLength: number
): EditorSelection {
  const clamped = Math.max(0, Math.min(newPos, docLength));
  if (emacs.markActive && emacs.mark !== null) {
    return EditorSelection.single(
      Math.max(0, Math.min(emacs.mark, docLength)),
      clamped
    );
  }
  return EditorSelection.single(clamped);
}

function clearArgPatch(lastCommand: string, extra?: Partial<EmacsInternalState>): Partial<EmacsInternalState> {
  return {
    prefix: '',
    universalArg: null,
    universalArgPower: 0,
    universalArgEnteringDigits: false,
    universalArgNegative: false,
    lastCommand,
    ...(lastCommand !== 'next-line' && lastCommand !== 'prev-line' ? { goalColumn: null } : {}),
    ...(lastCommand !== 'yank' && lastCommand !== 'yank-pop' ? { lastYankRange: null } : {}),
    ...extra,
  };
}

function getActiveRegion(
  view: EmacsViewLike,
  emacs: EmacsInternalState
): { from: number; to: number } | null {
  const sel = view.state.selection.main;
  if (sel.from !== sel.to) {
    return { from: sel.from, to: sel.to };
  }
  if (emacs.markActive && emacs.mark !== null) {
    const from = Math.min(emacs.mark, sel.head);
    const to = Math.max(emacs.mark, sel.head);
    if (from < to) return { from, to };
  }
  return null;
}

function moveVertical(
  view: EmacsViewLike,
  emacs: EmacsInternalState,
  direction: 1 | -1,
  count: number
): void {
  const doc = view.state.doc;
  const head = view.state.selection.main.head;
  const curLine = doc.lineAt(head);
  const goalCol =
    (emacs.lastCommand === 'next-line' || emacs.lastCommand === 'prev-line') &&
    emacs.goalColumn !== null
      ? emacs.goalColumn
      : head - curLine.from;

  let nextHead = head;
  let movedVisually = false;

  // Prefer CM6 visual line movement in real browser views when moving single lines
  if (typeof view.moveVertically === 'function' && view.dom) {
    try {
      let cur = EditorSelection.cursor(head, 0, undefined, goalCol);
      for (let i = 0; i < count; i++) {
        const next = view.moveVertically(cur, direction === 1);
        if (next.head === cur.head) break;
        cur = EditorSelection.cursor(next.head, 0, undefined, goalCol);
      }
      if (cur.head !== head) {
        nextHead = cur.head;
        movedVisually = true;
      }
    } catch {
      movedVisually = false;
    }
  }

  if (!movedVisually) {
    const targetLineNum = Math.max(1, Math.min(doc.lines, curLine.number + direction * count));
    const targetLine = doc.line(targetLineNum);
    nextHead = Math.min(targetLine.to, targetLine.from + goalCol);
  }

  const cmd = direction === 1 ? 'next-line' : 'prev-line';
  view.dispatch({
    selection: buildMoveSelection(emacs, nextHead, doc.length),
    userEvent: 'move',
    effects: [
      EditorView.scrollIntoView(nextHead),
      setEmacsStateEffect.of(clearArgPatch(cmd, { goalColumn: goalCol })),
    ],
  });
}

function scrollPage(
  view: EmacsViewLike,
  emacs: EmacsInternalState,
  direction: 1 | -1,
  count: number
): void {
  const doc = view.state.doc;
  const head = view.state.selection.main.head;
  const curLine = doc.lineAt(head);
  const col = head - curLine.from;

  let pageLines = 20;
  if (view.dom && view.defaultLineHeight && view.dom.clientHeight > 0) {
    pageLines = Math.max(3, Math.floor(view.dom.clientHeight / view.defaultLineHeight) - 2);
  }

  const targetLineNum = Math.max(
    1,
    Math.min(doc.lines, curLine.number + direction * pageLines * count)
  );
  const targetLine = doc.line(targetLineNum);
  const nextHead = Math.min(targetLine.to, targetLine.from + col);

  view.dispatch({
    selection: buildMoveSelection(emacs, nextHead, doc.length),
    effects: [
      EditorView.scrollIntoView(nextHead, { y: 'center' }),
      setEmacsStateEffect.of(clearArgPatch(direction === 1 ? 'scroll-down' : 'scroll-up')),
    ],
  });
}

function transformWords(
  view: EmacsViewLike,
  emacs: EmacsInternalState,
  count: number,
  mode: 'upcase' | 'downcase' | 'capitalize'
): void {
  const docText = view.state.doc.toString();
  const head = view.state.selection.main.head;
  const end = findWordForward(docText, head, count);
  if (end <= head) {
    view.dispatch({
      effects: setEmacsStateEffect.of(clearArgPatch(`${mode}-word`)),
    });
    return;
  }

  const slice = docText.slice(head, end);
  let transformed: string;
  if (mode === 'upcase') {
    transformed = slice.toUpperCase();
  } else if (mode === 'downcase') {
    transformed = slice.toLowerCase();
  } else {
    transformed = slice.replace(/[\p{L}\p{N}_]+/gu, (w) =>
      w.length > 0 ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w
    );
  }

  view.dispatch({
    changes: { from: head, to: end, insert: transformed },
    selection: EditorSelection.cursor(head + transformed.length),
    effects: [
      EditorView.scrollIntoView(head + transformed.length),
      setEmacsStateEffect.of(clearArgPatch(`${mode}-word`, { markActive: false })),
    ],
  });
}

function transposeChars(view: EmacsViewLike): void {
  const doc = view.state.doc;
  const head = view.state.selection.main.head;
  const line = doc.lineAt(head);
  if (line.length < 2 || head === line.from) {
    view.dispatch({
      effects: setEmacsStateEffect.of(clearArgPatch('transpose-chars')),
    });
    return;
  }

  // Authentic Emacs: at EOL, transpose the last two chars of the line
  const pos = head === line.to ? head - 1 : head;
  if (pos <= line.from || pos >= doc.length) return;

  const chBefore = doc.sliceString(pos - 1, pos);
  const chAt = doc.sliceString(pos, pos + 1);
  const newHead = Math.min(doc.length, pos + 1);

  view.dispatch({
    changes: { from: pos - 1, to: pos + 1, insert: chAt + chBefore },
    selection: EditorSelection.cursor(newHead),
    effects: setEmacsStateEffect.of(clearArgPatch('transpose-chars', { markActive: false })),
  });
}

function transposeWords(view: EmacsViewLike): void {
  const text = view.state.doc.toString();
  const head = view.state.selection.main.head;

  // Find word 1 ending at or before head, and word 2 starting after word 1
  const w1Start = findWordBackward(text, head, 1);
  const w1End = findWordForward(text, w1Start, 1);
  const w2End = findWordForward(text, w1End, 1);
  if (w2End <= w1End) {
    view.dispatch({
      effects: setEmacsStateEffect.of(clearArgPatch('transpose-words')),
    });
    return;
  }

  let w2Start = w1End;
  while (w2Start < w2End && !isWordChar(text[w2Start])) w2Start++;
  if (w1End <= w1Start || w2End <= w2Start) return;

  const word1 = text.slice(w1Start, w1End);
  const between = text.slice(w1End, w2Start);
  const word2 = text.slice(w2Start, w2End);
  const replacement = word2 + between + word1;

  view.dispatch({
    changes: { from: w1Start, to: w2End, insert: replacement },
    selection: EditorSelection.cursor(w1Start + replacement.length),
    effects: setEmacsStateEffect.of(clearArgPatch('transpose-words', { markActive: false })),
  });
}

/**
 * Minibuffer controller used by the Emacs minibuffer UI component and keymap
 * for isearch-forward, isearch-backward, goto-line, and M-% query-replace.
 */
export const emacsMinibufferController = {
  updateQuery(view: EmacsViewLike, text: string): void {
    const emacs = getEmacsState(view);
    const mode = emacs.minibufferMode;
    if (mode === 'none') return;

    if (mode === 'isearch-forward' || mode === 'isearch-backward') {
      const docText = view.state.doc.toString();
      const direction = mode === 'isearch-forward' ? 'forward' : 'backward';

      if (!text) {
        view.dispatch({
          selection: EditorSelection.cursor(
            Math.min(emacs.isearchOrigin, view.state.doc.length)
          ),
          effects: setIsearchStateEffect.of({
            mode,
            query: '',
            matches: [],
            index: -1,
            direction,
            info: '',
          }),
        });
        return;
      }

      const matches = findAllMatches(docText, text);
      const index = findBestMatchIndex(matches, emacs.isearchOrigin, direction);

      if (index >= 0) {
        const m = matches[index];
        view.dispatch({
          selection: EditorSelection.single(m.from, m.to),
          effects: [
            EditorView.scrollIntoView(m.from, { y: 'center' }),
            setIsearchStateEffect.of({
              mode,
              query: text,
              matches,
              index,
              direction,
              info: `${index + 1} / ${matches.length}`,
            }),
          ],
        });
      } else {
        view.dispatch({
          effects: setIsearchStateEffect.of({
            mode,
            query: text,
            matches: [],
            index: -1,
            direction,
            info: 'Failing I-search',
          }),
        });
      }
      return;
    }

    if (mode === 'query-replace-find') {
      const docText = view.state.doc.toString();
      const matches = text ? findAllMatches(docText, text) : [];
      const index = findBestMatchIndex(matches, emacs.isearchOrigin, 'forward');
      view.dispatch({
        effects: setIsearchStateEffect.of({
          mode,
          query: text,
          matches,
          index,
          info: matches.length > 0 ? `${matches.length} matches` : text ? 'No matches' : '',
        }),
      });
      return;
    }

    if (mode === 'query-replace-with' || mode === 'goto-line') {
      view.dispatch({
        effects: setEmacsStateEffect.of({
          minibufferQuery: text,
        }),
      });
    }
  },

  submit(view: EmacsViewLike, text: string): void {
    const emacs = getEmacsState(view);
    const mode = emacs.minibufferMode;
    if (mode === 'none') return;

    if (mode === 'isearch-forward' || mode === 'isearch-backward') {
      const finalQuery = text || emacs.lastSearchQuery;
      const head = view.state.selection.main.head;
      view.dispatch({
        selection: EditorSelection.cursor(head),
        effects: [
          setIsearchStateEffect.of({
            mode: 'none',
            query: '',
            matches: [],
            index: -1,
            info: '',
            lastSearchQuery: finalQuery,
          }),
          setEmacsStateEffect.of({
            mark: emacs.isearchOrigin,
            markActive: false,
            message: finalQuery ? `Mark saved where search started` : '',
          }),
        ],
      });
      view.focus?.();
      return;
    }

    if (mode === 'goto-line') {
      const parsed = Number.parseInt(text.trim(), 10);
      if (Number.isNaN(parsed)) {
        view.dispatch({
          effects: setIsearchStateEffect.of({
            mode: 'none',
            query: '',
            matches: [],
            index: -1,
            info: '',
          }),
        });
        view.focus?.();
        return;
      }

      const lineNum = Math.max(1, Math.min(view.state.doc.lines, parsed));
      const line = view.state.doc.line(lineNum);
      view.dispatch({
        selection: EditorSelection.cursor(line.from),
        effects: [
          EditorView.scrollIntoView(line.from, { y: 'center' }),
          setIsearchStateEffect.of({
            mode: 'none',
            query: '',
            matches: [],
            index: -1,
            info: '',
          }),
          setEmacsMessageEffect.of(`Line ${lineNum}`),
        ],
      });
      view.focus?.();
      return;
    }

    if (mode === 'query-replace-find') {
      if (!text) {
        emacsMinibufferController.cancel(view);
        return;
      }
      const docText = view.state.doc.toString();
      const matches = findAllMatches(docText, text);
      const index = findBestMatchIndex(matches, emacs.isearchOrigin, 'forward');
      view.dispatch({
        effects: setIsearchStateEffect.of({
          mode: 'query-replace-with',
          query: '',
          matches,
          index,
          replaceFrom: text,
          replaceTarget: '',
          replaceCount: 0,
          lastSearchQuery: text,
          info: `Replace "${text}" with:`,
        }),
      });
      return;
    }

    if (mode === 'query-replace-with') {
      const searchFrom = emacs.replaceFrom;
      const docText = view.state.doc.toString();
      const allMatches = findAllMatches(docText, searchFrom);
      const remaining = allMatches.filter((m) => m.from >= emacs.isearchOrigin);
      const matches = remaining.length > 0 ? remaining : allMatches;

      if (matches.length === 0) {
        view.dispatch({
          effects: [
            setIsearchStateEffect.of({
              mode: 'none',
              query: '',
              matches: [],
              index: -1,
              info: '',
              replaceFrom: '',
              replaceTarget: '',
              replaceCount: 0,
            }),
            setEmacsMessageEffect.of('Replaced 0 occurrences'),
          ],
        });
        view.focus?.();
        return;
      }

      const first = matches[0];
      view.dispatch({
        selection: EditorSelection.single(first.from, first.to),
        effects: [
          EditorView.scrollIntoView(first.from, { y: 'center' }),
          setIsearchStateEffect.of({
            mode: 'query-replace-confirm',
            query: searchFrom,
            matches,
            index: 0,
            replaceFrom: searchFrom,
            replaceTarget: text,
            replaceCount: 0,
            info: `y/n/!/q [1 / ${matches.length}]`,
          }),
        ],
      });
      view.focus?.();
    }
  },

  cancel(view: EmacsViewLike): void {
    const emacs = getEmacsState(view);
    const restorePos =
      emacs.minibufferMode === 'isearch-forward' ||
      emacs.minibufferMode === 'isearch-backward'
        ? Math.min(emacs.isearchOrigin, view.state.doc.length)
        : view.state.selection.main.head;

    view.dispatch({
      selection: EditorSelection.cursor(restorePos),
      effects: [EditorView.scrollIntoView(restorePos), emacsQuitEffect.of()],
    });
    view.focus?.();
  },

  isearchNext(view: EmacsViewLike): void {
    const emacs = getEmacsState(view);
    const query = emacs.minibufferQuery || emacs.lastSearchQuery;
    if (!query) return;

    const docText = view.state.doc.toString();
    const matches =
      emacs.minibufferQuery === query && emacs.isearchMatches.length > 0
        ? emacs.isearchMatches
        : findAllMatches(docText, query);

    if (matches.length === 0) {
      view.dispatch({
        effects: setIsearchStateEffect.of({
          mode: 'isearch-forward',
          query,
          matches: [],
          index: -1,
          direction: 'forward',
          info: 'Failing I-search',
        }),
      });
      return;
    }

    const nextIndex =
      emacs.isearchIndex >= 0
        ? (emacs.isearchIndex + 1) % matches.length
        : findBestMatchIndex(matches, view.state.selection.main.head, 'forward');

    const m = matches[nextIndex];
    const wrapped = emacs.isearchIndex >= 0 && nextIndex <= emacs.isearchIndex && matches.length > 1;
    view.dispatch({
      selection: EditorSelection.single(m.from, m.to),
      effects: [
        EditorView.scrollIntoView(m.from, { y: 'center' }),
        setIsearchStateEffect.of({
          mode: 'isearch-forward',
          query,
          matches,
          index: nextIndex,
          direction: 'forward',
          info: wrapped
            ? `Wrapped ${nextIndex + 1} / ${matches.length}`
            : `${nextIndex + 1} / ${matches.length}`,
        }),
      ],
    });
  },

  isearchPrev(view: EmacsViewLike): void {
    const emacs = getEmacsState(view);
    const query = emacs.minibufferQuery || emacs.lastSearchQuery;
    if (!query) return;

    const docText = view.state.doc.toString();
    const matches =
      emacs.minibufferQuery === query && emacs.isearchMatches.length > 0
        ? emacs.isearchMatches
        : findAllMatches(docText, query);

    if (matches.length === 0) {
      view.dispatch({
        effects: setIsearchStateEffect.of({
          mode: 'isearch-backward',
          query,
          matches: [],
          index: -1,
          direction: 'backward',
          info: 'Failing I-search',
        }),
      });
      return;
    }

    const prevIndex =
      emacs.isearchIndex >= 0
        ? (emacs.isearchIndex - 1 + matches.length) % matches.length
        : findBestMatchIndex(matches, view.state.selection.main.head, 'backward');

    const m = matches[prevIndex];
    const wrapped = emacs.isearchIndex >= 0 && prevIndex >= emacs.isearchIndex && matches.length > 1;
    view.dispatch({
      selection: EditorSelection.single(m.from, m.to),
      effects: [
        EditorView.scrollIntoView(m.from, { y: 'center' }),
        setIsearchStateEffect.of({
          mode: 'isearch-backward',
          query,
          matches,
          index: prevIndex,
          direction: 'backward',
          info: wrapped
            ? `Wrapped ${prevIndex + 1} / ${matches.length}`
            : `${prevIndex + 1} / ${matches.length}`,
        }),
      ],
    });
  },

  confirmReplace(view: EmacsViewLike, action: 'yes' | 'no' | 'all' | 'quit'): void {
    const emacs = getEmacsState(view);
    if (emacs.minibufferMode !== 'query-replace-confirm') return;

    const { isearchMatches, isearchIndex, replaceTarget, replaceCount, replaceFrom } = emacs;

    const finish = (count: number, cursorPos?: number) => {
      const pos = cursorPos ?? view.state.selection.main.head;
      view.dispatch({
        selection: EditorSelection.cursor(Math.min(pos, view.state.doc.length)),
        effects: [
          setIsearchStateEffect.of({
            mode: 'none',
            query: '',
            matches: [],
            index: -1,
            info: '',
            replaceFrom: '',
            replaceTarget: '',
            replaceCount: 0,
          }),
          setEmacsMessageEffect.of(
            `Replaced ${count} occurrence${count === 1 ? '' : 's'}`
          ),
        ],
      });
      view.focus?.();
    };

    if (action === 'quit' || isearchIndex < 0 || isearchIndex >= isearchMatches.length) {
      finish(replaceCount);
      return;
    }

    if (action === 'all') {
      const remaining = isearchMatches.slice(isearchIndex);
      const changes = remaining.map((m) => ({
        from: m.from,
        to: m.to,
        insert: replaceTarget,
      }));
      const totalReplaced = replaceCount + remaining.length;
      const last = remaining[remaining.length - 1];
      const delta = remaining.reduce(
        (acc, m) => acc + (replaceTarget.length - (m.to - m.from)),
        0
      );
      const finalPos = last.to + delta;

      view.dispatch({
        changes,
        selection: EditorSelection.cursor(Math.max(0, finalPos)),
        effects: [
          setIsearchStateEffect.of({
            mode: 'none',
            query: '',
            matches: [],
            index: -1,
            info: '',
            replaceFrom: '',
            replaceTarget: '',
            replaceCount: 0,
          }),
          setEmacsMessageEffect.of(
            `Replaced ${totalReplaced} occurrence${totalReplaced === 1 ? '' : 's'}`
          ),
        ],
      });
      view.focus?.();
      return;
    }

    if (action === 'no') {
      const nextIndex = isearchIndex + 1;
      if (nextIndex >= isearchMatches.length) {
        finish(replaceCount);
        return;
      }
      const nextMatch = isearchMatches[nextIndex];
      view.dispatch({
        selection: EditorSelection.single(nextMatch.from, nextMatch.to),
        effects: [
          EditorView.scrollIntoView(nextMatch.from, { y: 'center' }),
          setIsearchStateEffect.of({
            mode: 'query-replace-confirm',
            query: replaceFrom,
            matches: isearchMatches,
            index: nextIndex,
            replaceFrom,
            replaceTarget,
            replaceCount,
            info: `y/n/!/q [${nextIndex + 1} / ${isearchMatches.length}]`,
          }),
        ],
      });
      return;
    }

    // action === 'yes'
    const current = isearchMatches[isearchIndex];
    const delta = replaceTarget.length - (current.to - current.from);
    const newCount = replaceCount + 1;
    const shiftedMatches: IsearchMatch[] = isearchMatches
      .slice(isearchIndex + 1)
      .map((m) => ({
        from: m.from + delta,
        to: m.to + delta,
      }));

    if (shiftedMatches.length === 0) {
      const endPos = current.from + replaceTarget.length;
      view.dispatch({
        changes: { from: current.from, to: current.to, insert: replaceTarget },
        selection: EditorSelection.cursor(endPos),
        effects: [
          setIsearchStateEffect.of({
            mode: 'none',
            query: '',
            matches: [],
            index: -1,
            info: '',
            replaceFrom: '',
            replaceTarget: '',
            replaceCount: 0,
          }),
          setEmacsMessageEffect.of(
            `Replaced ${newCount} occurrence${newCount === 1 ? '' : 's'}`
          ),
        ],
      });
      view.focus?.();
      return;
    }

    const nextMatch = shiftedMatches[0];
    view.dispatch({
      changes: { from: current.from, to: current.to, insert: replaceTarget },
      selection: EditorSelection.single(nextMatch.from, nextMatch.to),
      effects: [
        EditorView.scrollIntoView(nextMatch.from, { y: 'center' }),
        setIsearchStateEffect.of({
          mode: 'query-replace-confirm',
          query: replaceFrom,
          matches: shiftedMatches,
          index: 0,
          replaceFrom,
          replaceTarget,
          replaceCount: newCount,
          info: `y/n/!/q [1 / ${shiftedMatches.length} remaining]`,
        }),
      ],
    });
  },
};

/**
 * Core Emacs keydown dispatcher. Returns `true` if the key event was handled
 * (preventDefault/stopPropagation should be applied).
 */
export function handleEmacsKeyEvent(
  view: EmacsViewLike,
  event: KeyboardEvent,
  callbacks: EmacsCallbacks,
  killRing: KillRing = globalKillRing
): boolean {
  if (isImeComposing(event)) return false;
  if (isBrowserSafeTyporaChordOnWindows(event)) return false;

  const rawChord = normalizeEmacsKey(event);
  if (!rawChord) return false;

  const emacs = getEmacsState(view);
  const doc = view.state.doc;
  const sel = view.state.selection.main;
  const head = sel.head;

  // Support classic Emacs `ESC <key>` Meta prefix (vital on Windows browsers where Alt focuses menu bar)
  let chord = rawChord;
  let fromEscPrefix = false;
  if (emacs.prefix === 'ESC') {
    if (rawChord === 'Escape' || rawChord === 'C-g') {
      view.dispatch({
        selection: EditorSelection.cursor(head),
        effects: emacsQuitEffect.of(),
      });
      return true;
    }
    if (!rawChord.startsWith('C-') && !rawChord.startsWith('M-')) {
      chord = `M-${rawChord}`;
      fromEscPrefix = true;
    }
  }

  // 1. Always handle C-g (keyboard-quit) immediately regardless of prefix/mode
  if (chord === 'C-g') {
    if (
      emacs.minibufferMode === 'isearch-forward' ||
      emacs.minibufferMode === 'isearch-backward'
    ) {
      emacsMinibufferController.cancel(view);
      return true;
    }
    view.dispatch({
      selection: EditorSelection.cursor(head),
      effects: emacsQuitEffect.of(),
    });
    return true;
  }

  // 2. Interactive M-% query-replace confirmation keys while editor has focus
  if (emacs.minibufferMode === 'query-replace-confirm') {
    if (chord === 'y' || chord === 'Space') {
      emacsMinibufferController.confirmReplace(view, 'yes');
      return true;
    }
    if (chord === 'n' || chord === 'Backspace') {
      emacsMinibufferController.confirmReplace(view, 'no');
      return true;
    }
    if (chord === '!') {
      emacsMinibufferController.confirmReplace(view, 'all');
      return true;
    }
    if (chord === 'q' || chord === 'Escape' || chord === 'Enter') {
      emacsMinibufferController.confirmReplace(view, 'quit');
      return true;
    }
    return false;
  }

  // 3. Universal argument (C-u) handling & digit accumulation
  if (chord === 'C-u' && emacs.prefix === '') {
    if (emacs.universalArg === null) {
      view.dispatch({
        effects: setUniversalArgEffect.of({
          value: 4,
          power: 1,
          enteringDigits: true,
          negative: false,
        }),
      });
    } else if (emacs.universalArgPower > 0) {
      const nextPower = emacs.universalArgPower + 1;
      const nextVal = Math.min(4096, Math.pow(4, nextPower));
      view.dispatch({
        effects: setUniversalArgEffect.of({
          value: nextVal,
          power: nextPower,
          enteringDigits: true,
          negative: false,
        }),
      });
    } else {
      view.dispatch({
        effects: setUniversalArgEffect.of({
          value: 4,
          power: 1,
          enteringDigits: true,
          negative: false,
        }),
      });
    }
    return true;
  }

  if (emacs.universalArg !== null && emacs.universalArgEnteringDigits && emacs.prefix === '') {
    if (/^[0-9]$/.test(chord)) {
      const digit = Number(chord);
      let nextVal: number;
      if (emacs.universalArgPower > 0) {
        nextVal = emacs.universalArgNegative ? -digit : digit;
      } else if (emacs.universalArgNegative && emacs.universalArg === -1) {
        nextVal = -digit;
      } else {
        const abs = Math.abs(emacs.universalArg) * 10 + digit;
        nextVal = Math.min(9999, abs) * (emacs.universalArgNegative ? -1 : 1);
      }
      view.dispatch({
        effects: setUniversalArgEffect.of({
          value: nextVal,
          power: 0,
          enteringDigits: true,
          negative: emacs.universalArgNegative,
        }),
      });
      return true;
    }
    if (chord === '-' && emacs.universalArgPower > 0) {
      view.dispatch({
        effects: setUniversalArgEffect.of({
          value: -1,
          power: 0,
          enteringDigits: true,
          negative: true,
        }),
      });
      return true;
    }
  }

  // Repeat count from universal argument (default 1)
  const rawArg = emacs.universalArg;
  const repeat = rawArg === null ? 1 : Math.max(1, Math.abs(rawArg));
  const negative = rawArg !== null && rawArg < 0;

  // 4. Active prefix chords (C-x, M-g, C-h)
  if (emacs.prefix === 'C-x') {
    switch (chord) {
      case 'C-s': {
        view.dispatch({
          effects: setEmacsStateEffect.of(clearArgPatch('save-buffer', { message: 'Saved buffer' })),
        });
        callbacks.onAction('file.save');
        return true;
      }
      case 'C-f': {
        view.dispatch({
          effects: setEmacsStateEffect.of(clearArgPatch('find-file', { message: 'Open file' })),
        });
        callbacks.onAction('file.open');
        return true;
      }
      case 'b': {
        view.dispatch({
          effects: setEmacsStateEffect.of(clearArgPatch('switch-buffer')),
        });
        callbacks.onSwitchBuffer();
        return true;
      }
      case 'k': {
        view.dispatch({
          effects: setEmacsStateEffect.of(clearArgPatch('kill-buffer', { message: 'New buffer' })),
        });
        callbacks.onAction('file.new');
        return true;
      }
      case 'u': {
        view.dispatch({
          effects: setEmacsStateEffect.of(clearArgPatch('undo', { message: 'Undo!' })),
        });
        undo(view as EditorView);
        return true;
      }
      case 'h': {
        const isLivePreview =
          view.state.field(blockWidgetsField, false) !== undefined;
        let selFrom = 0;
        let selTo = doc.length;
        if (isLivePreview) {
          const cached = view.state.field(documentStructureField, false);
          const docText = cached ? cached.docText : doc.toString();
          const bounds = getEditableBodyBounds(
            docText,
            cached ? cached.structure : undefined
          );
          selFrom = bounds.from;
          selTo = bounds.to;
        }
        view.dispatch({
          selection: EditorSelection.single(selFrom, selTo),
          effects: setEmacsStateEffect.of(
            clearArgPatch('mark-whole-buffer', {
              mark: selFrom,
              markActive: true,
              message: 'Marked whole buffer',
            })
          ),
        });
        return true;
      }
      case 'C-x': {
        if (emacs.mark === null) {
          view.dispatch({
            effects: setEmacsStateEffect.of(
              clearArgPatch('exchange-point-and-mark', {
                message: 'No mark set in this buffer',
              })
            ),
          });
          return true;
        }
        const newHead = Math.max(0, Math.min(emacs.mark, doc.length));
        const newMark = head;
        view.dispatch({
          selection: EditorSelection.single(newMark, newHead),
          effects: [
            EditorView.scrollIntoView(newHead),
            setEmacsStateEffect.of(
              clearArgPatch('exchange-point-and-mark', {
                mark: newMark,
                markActive: true,
              })
            ),
          ],
        });
        return true;
      }
      case 'C-c': {
        view.dispatch({
          effects: setEmacsStateEffect.of(
            clearArgPatch('save-buffers-kill-terminal', {
              message: 'C-x C-c: close browser tab to exit TypoMark',
            })
          ),
        });
        return true;
      }
      default: {
        view.dispatch({
          effects: setEmacsStateEffect.of(
            clearArgPatch('undefined', { message: `C-x ${chord} is undefined` })
          ),
        });
        return true;
      }
    }
  }

  if (emacs.prefix === 'M-g') {
    if (chord === 'g' || chord === 'M-g') {
      view.dispatch({
        effects: setIsearchStateEffect.of({
          mode: 'goto-line',
          query: '',
          matches: [],
          index: -1,
          origin: head,
          info: `1–${doc.lines}`,
        }),
      });
      return true;
    }
    view.dispatch({
      effects: setEmacsStateEffect.of(
        clearArgPatch('undefined', { message: `M-g ${chord} is undefined` })
      ),
    });
    return true;
  }

  if (emacs.prefix === 'C-h') {
    if (chord === 'b' || chord === 'h') {
      view.dispatch({
        effects: setEmacsStateEffect.of(
          clearArgPatch('describe-bindings', { message: 'Describe bindings' })
        ),
      });
      callbacks.onOpenShortcuts();
      return true;
    }
    if (chord === 'C-h') {
      const delFrom = Math.max(0, head - repeat);
      const spec: TransactionSpec = {
        changes: delFrom < head ? { from: delFrom, to: head, insert: '' } : undefined,
        selection: EditorSelection.cursor(delFrom),
        effects: setEmacsStateEffect.of(
          clearArgPatch('delete-backward-char', { markActive: false })
        ),
      };
      view.dispatch(spec);
      return true;
    }
    view.dispatch({
      effects: setEmacsStateEffect.of(
        clearArgPatch('undefined', { message: `C-h ${chord} is undefined` })
      ),
    });
    return true;
  }

  // 5. Prefix entry chords
  if (chord === 'C-x') {
    view.dispatch({ effects: setEmacsPrefixEffect.of('C-x') });
    return true;
  }
  if (chord === 'M-g') {
    view.dispatch({ effects: setEmacsPrefixEffect.of('M-g') });
    return true;
  }
  if (chord === 'C-h') {
    view.dispatch({ effects: setEmacsPrefixEffect.of('C-h') });
    return true;
  }
  if (chord === 'Escape' && emacs.prefix === '' && emacs.minibufferMode === 'none') {
    view.dispatch({ effects: setEmacsPrefixEffect.of('ESC') });
    return true;
  }

  // 6. Universal arg repeating self-insert printable character (e.g. C-u 80 =)
  if (
    rawArg !== null &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    event.key.length === 1
  ) {
    const repeated = event.key.repeat(Math.min(500, repeat));
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: repeated },
      selection: EditorSelection.cursor(sel.from + repeated.length),
      effects: setEmacsStateEffect.of(
        clearArgPatch('self-insert', { markActive: false })
      ),
    });
    return true;
  }

  // 7. Single-stroke Emacs commands
  switch (chord) {
    // --- Cursor Navigation ---
    case 'C-f': {
      const delta = negative ? -repeat : repeat;
      const nextHead = Math.max(0, Math.min(doc.length, head + delta));
      view.dispatch({
        selection: buildMoveSelection(emacs, nextHead, doc.length),
        userEvent: 'move',
        effects: [
          EditorView.scrollIntoView(nextHead),
          setEmacsStateEffect.of(clearArgPatch('forward-char')),
        ],
      });
      return true;
    }

    case 'C-b': {
      const delta = negative ? repeat : -repeat;
      const nextHead = Math.max(0, Math.min(doc.length, head + delta));
      view.dispatch({
        selection: buildMoveSelection(emacs, nextHead, doc.length),
        userEvent: 'move.backward',
        effects: [
          EditorView.scrollIntoView(nextHead),
          setEmacsStateEffect.of(clearArgPatch('backward-char')),
        ],
      });
      return true;
    }

    case 'C-n':
    case 'C-M-n': {
      moveVertical(view, emacs, negative ? -1 : 1, repeat);
      return true;
    }

    case 'C-p': {
      moveVertical(view, emacs, negative ? 1 : -1, repeat);
      return true;
    }

    case 'C-a': {
      const line = doc.lineAt(head);
      view.dispatch({
        selection: buildMoveSelection(emacs, line.from, doc.length),
        userEvent: 'move.linestart',
        effects: [
          EditorView.scrollIntoView(line.from),
          setEmacsStateEffect.of(clearArgPatch('move-beginning-of-line')),
        ],
      });
      return true;
    }

    case 'C-e': {
      const line = doc.lineAt(head);
      view.dispatch({
        selection: buildMoveSelection(emacs, line.to, doc.length),
        userEvent: 'move',
        effects: [
          EditorView.scrollIntoView(line.to),
          setEmacsStateEffect.of(clearArgPatch('move-end-of-line')),
        ],
      });
      return true;
    }

    case 'M-f': {
      const text = doc.toString();
      const nextHead = negative
        ? findWordBackward(text, head, repeat)
        : findWordForward(text, head, repeat);
      view.dispatch({
        selection: buildMoveSelection(emacs, nextHead, doc.length),
        userEvent: 'move',
        effects: [
          EditorView.scrollIntoView(nextHead),
          setEmacsStateEffect.of(clearArgPatch('forward-word')),
        ],
      });
      return true;
    }

    case 'M-b': {
      const text = doc.toString();
      const nextHead = negative
        ? findWordForward(text, head, repeat)
        : findWordBackward(text, head, repeat);
      view.dispatch({
        selection: buildMoveSelection(emacs, nextHead, doc.length),
        userEvent: 'move',
        effects: [
          EditorView.scrollIntoView(nextHead),
          setEmacsStateEffect.of(clearArgPatch('backward-word')),
        ],
      });
      return true;
    }

    case 'M-a': {
      const text = doc.toString();
      const nextHead = findSentenceBackward(text, head, repeat);
      view.dispatch({
        selection: buildMoveSelection(emacs, nextHead, doc.length),
        effects: [
          EditorView.scrollIntoView(nextHead),
          setEmacsStateEffect.of(clearArgPatch('backward-sentence')),
        ],
      });
      return true;
    }

    case 'M-e': {
      const text = doc.toString();
      const nextHead = findSentenceForward(text, head, repeat);
      view.dispatch({
        selection: buildMoveSelection(emacs, nextHead, doc.length),
        effects: [
          EditorView.scrollIntoView(nextHead),
          setEmacsStateEffect.of(clearArgPatch('forward-sentence')),
        ],
      });
      return true;
    }

    case 'M-<': {
      const keepActive = emacs.markActive;
      view.dispatch({
        selection: buildMoveSelection(emacs, 0, doc.length),
        effects: [
          EditorView.scrollIntoView(0, { y: 'start' }),
          setEmacsStateEffect.of(
            clearArgPatch('beginning-of-buffer', {
              mark: keepActive ? emacs.mark : head,
              message: keepActive ? '' : 'Mark set',
            })
          ),
        ],
      });
      return true;
    }

    case 'M->': {
      const keepActive = emacs.markActive;
      view.dispatch({
        selection: buildMoveSelection(emacs, doc.length, doc.length),
        effects: [
          EditorView.scrollIntoView(doc.length, { y: 'end' }),
          setEmacsStateEffect.of(
            clearArgPatch('end-of-buffer', {
              mark: keepActive ? emacs.mark : head,
              message: keepActive ? '' : 'Mark set',
            })
          ),
        ],
      });
      return true;
    }

    case 'C-v': {
      scrollPage(view, emacs, negative ? -1 : 1, repeat);
      return true;
    }

    case 'M-v': {
      scrollPage(view, emacs, negative ? 1 : -1, repeat);
      return true;
    }

    case 'C-l': {
      const nextStep: 0 | 1 | 2 =
        emacs.lastCommand === 'recenter'
          ? (((emacs.recenterStep + 1) % 3) as 0 | 1 | 2)
          : 0;
      const yMode = nextStep === 0 ? 'center' : nextStep === 1 ? 'start' : 'end';
      const label = nextStep === 0 ? 'center' : nextStep === 1 ? 'top' : 'bottom';
      view.dispatch({
        effects: [
          EditorView.scrollIntoView(head, { y: yMode }),
          setEmacsStateEffect.of(
            clearArgPatch('recenter', {
              recenterStep: nextStep,
              message: `Recenter: ${label}`,
            })
          ),
        ],
      });
      return true;
    }

    // --- Mark & Region ---
    case 'C-Space':
    case 'C-@':
    case 'M-Space': {
      if (emacs.markActive && emacs.mark === head) {
        view.dispatch({
          selection: EditorSelection.cursor(head),
          effects: setEmacsMarkEffect.of({
            pos: emacs.mark,
            active: false,
            message: 'Mark deactivated',
          }),
        });
      } else {
        view.dispatch({
          selection: EditorSelection.cursor(head),
          effects: setEmacsMarkEffect.of({
            pos: head,
            active: true,
            message: 'Mark set',
          }),
        });
      }
      return true;
    }

    // --- Killing, Yanking & Editing ---
    case 'C-d': {
      // Standard delete-selection-mode / macOS Cocoa Emacs behavior:
      // When text is selected, C-d deletes the entire selected region(s) instead of 1 char.
      if (view.state.selection.ranges.some((r) => !r.empty)) {
        const tr = view.state.changeByRange((range) => {
          if (range.empty) return { range };
          return {
            changes: { from: range.from, to: range.to, insert: '' },
            range: EditorSelection.cursor(range.from),
          };
        });
        view.dispatch(tr, {
          scrollIntoView: true,
          effects: setEmacsStateEffect.of(
            clearArgPatch('delete-char', { markActive: false })
          ),
        });
        return true;
      }

      // Advance `repeat` Unicode code points forward so emoji surrogate pairs never split in half
      let to = head;
      const docText = doc.toString();
      for (let i = 0; i < repeat && to < docText.length; i++) {
        const cp = docText.codePointAt(to);
        to += cp !== undefined && cp > 0xffff ? 2 : 1;
      }

      if (to > head) {
        view.dispatch({
          changes: { from: head, to, insert: '' },
          selection: EditorSelection.cursor(head),
          effects: setEmacsStateEffect.of(
            clearArgPatch('delete-char', { markActive: false })
          ),
        });
      } else {
        view.dispatch({
          effects: setEmacsStateEffect.of(
            clearArgPatch('delete-char', { message: 'End of buffer' })
          ),
        });
      }
      return true;
    }

    case 'C-k': {
      const line = doc.lineAt(head);
      let killEnd: number;

      if (rawArg !== null) {
        const targetLineNum = Math.min(doc.lines, line.number + repeat - 1);
        const targetLine = doc.line(targetLineNum);
        killEnd = Math.min(doc.length, targetLine.to + (targetLine.to < doc.length ? 1 : 0));
      } else if (head < line.to) {
        killEnd = line.to;
      } else if (head < doc.length) {
        killEnd = head + 1;
      } else {
        view.dispatch({
          effects: setEmacsStateEffect.of(
            clearArgPatch('kill', { message: 'End of buffer' })
          ),
        });
        return true;
      }

      const killed = doc.sliceString(head, killEnd);
      const consecutive = emacs.lastCommand === 'kill';
      killRing.push(killed, consecutive, false);

      view.dispatch({
        changes: { from: head, to: killEnd, insert: '' },
        selection: EditorSelection.cursor(head),
        effects: setEmacsStateEffect.of(
          clearArgPatch('kill', { markActive: false })
        ),
      });
      return true;
    }

    case 'C-w':
    case 'C-M-w': {
      const region = getActiveRegion(view, emacs);
      if (!region) {
        view.dispatch({
          effects: setEmacsStateEffect.of(
            clearArgPatch('kill-region', { message: 'The mark is not set now' })
          ),
        });
        return true;
      }
      const killed = doc.sliceString(region.from, region.to);
      killRing.push(killed, false, false);
      view.dispatch({
        changes: { from: region.from, to: region.to, insert: '' },
        selection: EditorSelection.cursor(region.from),
        effects: setEmacsStateEffect.of(
          clearArgPatch('kill-region', {
            markActive: false,
            message: `Killed ${killed.length} chars`,
          })
        ),
      });
      return true;
    }

    case 'M-w': {
      const region = getActiveRegion(view, emacs);
      if (!region) {
        view.dispatch({
          effects: setEmacsStateEffect.of(
            clearArgPatch('kill-ring-save', { message: 'The mark is not set now' })
          ),
        });
        return true;
      }
      const copied = doc.sliceString(region.from, region.to);
      killRing.push(copied, false, false);
      view.dispatch({
        selection: EditorSelection.cursor(head),
        effects: setEmacsStateEffect.of(
          clearArgPatch('kill-ring-save', {
            markActive: false,
            message: `Copied ${copied.length} chars to kill ring`,
          })
        ),
      });
      return true;
    }

    case 'C-y': {
      const text = killRing.yank();
      if (text === null) {
        view.dispatch({
          effects: setEmacsStateEffect.of(
            clearArgPatch('yank', { message: 'Kill ring is empty' })
          ),
        });
        return true;
      }
      const insertFrom = sel.from;
      const insertTo = sel.to;
      const endPos = insertFrom + text.length;
      view.dispatch({
        changes: { from: insertFrom, to: insertTo, insert: text },
        selection: EditorSelection.cursor(endPos),
        effects: [
          EditorView.scrollIntoView(endPos),
          setEmacsStateEffect.of(
            clearArgPatch('yank', {
              mark: insertFrom,
              markActive: false,
              lastYankRange: { from: insertFrom, to: endPos },
            })
          ),
        ],
      });
      return true;
    }

    case 'M-y': {
      if (
        (emacs.lastCommand !== 'yank' && emacs.lastCommand !== 'yank-pop') ||
        !emacs.lastYankRange
      ) {
        view.dispatch({
          effects: setEmacsStateEffect.of(
            clearArgPatch('yank-pop-error', {
              message: 'Previous command was not a yank',
            })
          ),
        });
        return true;
      }
      const popped = killRing.yankPop();
      if (popped === null) return true;

      const { from, to } = emacs.lastYankRange;
      const safeFrom = Math.max(0, Math.min(from, doc.length));
      const safeTo = Math.max(safeFrom, Math.min(to, doc.length));
      const newEnd = safeFrom + popped.length;

      view.dispatch({
        changes: { from: safeFrom, to: safeTo, insert: popped },
        selection: EditorSelection.cursor(newEnd),
        effects: [
          EditorView.scrollIntoView(newEnd),
          setEmacsStateEffect.of(
            clearArgPatch('yank-pop', {
              mark: safeFrom,
              markActive: false,
              lastYankRange: { from: safeFrom, to: newEnd },
            })
          ),
        ],
      });
      return true;
    }

    case 'M-d': {
      if (sel.from !== sel.to) {
        const killed = doc.sliceString(sel.from, sel.to);
        killRing.push(killed, emacs.lastCommand === 'kill', false);
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: '' },
          selection: EditorSelection.cursor(sel.from),
          effects: setEmacsStateEffect.of(
            clearArgPatch('kill', { markActive: false })
          ),
        });
        return true;
      }
      const text = doc.toString();
      const end = findWordForward(text, head, repeat);
      if (end > head) {
        const killed = text.slice(head, end);
        killRing.push(killed, emacs.lastCommand === 'kill', false);
        view.dispatch({
          changes: { from: head, to: end, insert: '' },
          selection: EditorSelection.cursor(head),
          effects: setEmacsStateEffect.of(
            clearArgPatch('kill', { markActive: false })
          ),
        });
      }
      return true;
    }

    case 'M-Backspace': {
      if (sel.from !== sel.to) {
        const killed = doc.sliceString(sel.from, sel.to);
        killRing.push(killed, false, emacs.lastCommand === 'kill');
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: '' },
          selection: EditorSelection.cursor(sel.from),
          effects: setEmacsStateEffect.of(
            clearArgPatch('kill', { markActive: false })
          ),
        });
        return true;
      }
      const text = doc.toString();
      const start = findWordBackward(text, head, repeat);
      if (start < head) {
        const killed = text.slice(start, head);
        killRing.push(killed, false, emacs.lastCommand === 'kill');
        view.dispatch({
          changes: { from: start, to: head, insert: '' },
          selection: EditorSelection.cursor(start),
          effects: setEmacsStateEffect.of(
            clearArgPatch('kill', { markActive: false })
          ),
        });
      }
      return true;
    }

    case 'C-t':
    case 'C-M-t': {
      transposeChars(view);
      return true;
    }

    case 'M-t': {
      transposeWords(view);
      return true;
    }

    case 'C-o': {
      const newlines = '\n'.repeat(repeat);
      view.dispatch({
        changes: { from: head, to: head, insert: newlines },
        selection: EditorSelection.cursor(head),
        effects: setEmacsStateEffect.of(
          clearArgPatch('open-line', { markActive: false })
        ),
      });
      return true;
    }

    case 'C-j': {
      const line = doc.lineAt(head);
      const indentMatch = /^([ \t]*)/.exec(line.text);
      const indent = indentMatch ? indentMatch[1] : '';
      const insert = '\n' + indent;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert },
        selection: EditorSelection.cursor(sel.from + insert.length),
        effects: [
          EditorView.scrollIntoView(sel.from + insert.length),
          setEmacsStateEffect.of(
            clearArgPatch('newline-and-indent', { markActive: false })
          ),
        ],
      });
      return true;
    }

    case 'M-u': {
      transformWords(view, emacs, repeat, 'upcase');
      return true;
    }

    case 'M-l': {
      transformWords(view, emacs, repeat, 'downcase');
      return true;
    }

    case 'M-c': {
      transformWords(view, emacs, repeat, 'capitalize');
      return true;
    }

    case 'M-\\': {
      const line = doc.lineAt(head);
      const rel = head - line.from;
      let left = rel;
      while (left > 0 && (line.text[left - 1] === ' ' || line.text[left - 1] === '\t')) {
        left--;
      }
      let right = rel;
      while (right < line.text.length && (line.text[right] === ' ' || line.text[right] === '\t')) {
        right++;
      }
      const from = line.from + left;
      const to = line.from + right;
      view.dispatch({
        changes: to > from ? { from, to, insert: '' } : undefined,
        selection: EditorSelection.cursor(from),
        effects: setEmacsStateEffect.of(
          clearArgPatch('delete-horizontal-space', { markActive: false })
        ),
      });
      return true;
    }

    // --- Search & Replace ---
    case 'C-s': {
      if (
        emacs.minibufferMode === 'isearch-forward' ||
        emacs.minibufferMode === 'isearch-backward'
      ) {
        emacsMinibufferController.isearchNext(view);
      } else {
        view.dispatch({
          effects: setIsearchStateEffect.of({
            mode: 'isearch-forward',
            query: '',
            matches: [],
            index: -1,
            origin: head,
            direction: 'forward',
            info: emacs.lastSearchQuery ? `C-s recalls "${emacs.lastSearchQuery}"` : '',
          }),
        });
      }
      return true;
    }

    case 'C-r': {
      if (
        emacs.minibufferMode === 'isearch-forward' ||
        emacs.minibufferMode === 'isearch-backward'
      ) {
        emacsMinibufferController.isearchPrev(view);
      } else {
        view.dispatch({
          effects: setIsearchStateEffect.of({
            mode: 'isearch-backward',
            query: '',
            matches: [],
            index: -1,
            origin: head,
            direction: 'backward',
            info: emacs.lastSearchQuery ? `C-r recalls "${emacs.lastSearchQuery}"` : '',
          }),
        });
      }
      return true;
    }

    case 'M-%': {
      view.dispatch({
        effects: setIsearchStateEffect.of({
          mode: 'query-replace-find',
          query: '',
          matches: [],
          index: -1,
          origin: head,
          direction: 'forward',
          replaceFrom: '',
          replaceTarget: '',
          replaceCount: 0,
          info: 'Enter text to replace',
        }),
      });
      return true;
    }

    // --- Undo & Meta-x ---
    case 'C-/':
    case 'C-_': {
      view.dispatch({
        effects: setEmacsStateEffect.of(clearArgPatch('undo', { message: 'Undo!' })),
      });
      undo(view as EditorView);
      return true;
    }

    case 'M-x': {
      view.dispatch({
        effects: setEmacsStateEffect.of(clearArgPatch('execute-extended-command')),
      });
      callbacks.onOpenCommandPalette();
      return true;
    }

    default:
      if (fromEscPrefix) {
        view.dispatch({
          effects: setEmacsStateEffect.of(
            clearArgPatch('undefined', { message: `ESC ${rawChord} is undefined` })
          ),
        });
        return true;
      }
      return false;
  }
}

/**
 * Creates the full CodeMirror 6 Emacs mode extension with:
 * - High-precedence keyboard event handler (macOS Alt/Meta safe)
 * - StateField for mark, prefix chords, universal arg, kill/yank/recenter chains, isearch
 * - Mark & isearch highlight decorations
 * - Live status synchronization via `callbacks.onStatusChange`
 */
export function createEmacsExtension(callbacks: EmacsCallbacks): Extension {
  const statusSyncPlugin = ViewPlugin.fromClass(
    class {
      private lastState: EmacsInternalState;

      constructor(view: EditorView) {
        this.lastState = view.state.field(emacsStateField);
        callbacks.onStatusChange(toEmacsStatusState(this.lastState, true));
      }

      update(update: { state: EditorView['state'] }) {
        const next = update.state.field(emacsStateField);
        if (next !== this.lastState) {
          this.lastState = next;
          callbacks.onStatusChange(toEmacsStatusState(next, true));
        }
      }
    }
  );

  const keyHandler = Prec.highest(
    EditorView.domEventHandlers({
      keydown(event, view) {
        if (handleEmacsKeyEvent(view, event, callbacks, globalKillRing)) {
          event.preventDefault();
          event.stopPropagation();
          return true;
        }
        return false;
      },
    })
  );

  return [emacsStateField, emacsDecorationsExtension, statusSyncPlugin, keyHandler];
}
