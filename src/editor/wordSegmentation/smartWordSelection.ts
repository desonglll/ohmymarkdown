/**
 * CodeMirror 6 Smart Double-Click, Triple-Click & Keyboard Word Selection.
 *
 * Registers an official `EditorView.mouseSelectionStyle` extension powered by
 * our 4-Stage Hybrid CJK + English + Markdown Word Segmenter:
 *   - Double-click & double-click-drag word selection with pixel-side `assoc`
 *     disambiguation (`view.posAndSideAtCoords`)
 *   - Live Preview reveal-shift compensation (when click #1 reveals hidden
 *     `**`, `<u>`, `==`, `~~`, or `` ` `` and shifts click #2 onto the opening
 *     syntax delimiter, automatically snaps onto the intended inner word!)
 *   - Clean triple-click & triple-click-drag line selection (`[line.from, line.to]`,
 *     never bleeding trailing `\n` onto the next line)
 *   - Smart keyboard word navigation & deletion (`Alt+Left/Right`, `Alt+Backspace`,
 *     `Ctrl+Left/Right` on Windows/Linux) sharing the exact same word boundaries
 */

import {
  EditorSelection,
  Prec,
  type Extension,
  type SelectionRange,
} from '@codemirror/state';
import {
  EditorView,
  keymap,
  type Command,
} from '@codemirror/view';
import { buildDocumentOovContext } from './documentTermDiscovery';
import {
  findNextWordEndInDoc,
  findPrevWordStartInDoc,
  findTokenAtColumn,
  segmentLine,
  type WordToken,
} from './hybridSegmenter';

interface SingleClickMemory {
  x: number;
  y: number;
  pos: number;
  lineNumber: number;
  time: number;
}

const lastSingleClickByView = new WeakMap<EditorView, SingleClickMemory>();

const OPENING_INLINE_SYNTAX = new Set([
  '**',
  '__',
  '~~',
  '==',
  '`',
  '``',
  '<u>',
  '<kbd>',
  '<mark>',
  '<sub>',
  '<sup>',
  '<del>',
  '<ins>',
  '$',
  '$$',
  '*',
  '_',
  '[',
]);

const IGNORED_WIDGET_SELECTOR =
  '.cm-md-doc-title, .typomark-doc-outline-rail, .typomark-doc-outline-popover, button, input, textarea, select, a';

/**
 * Pure helper to resolve the exact double-click range in a document line,
 * including Live Preview reveal-shift compensation when click #1 revealed an
 * opening Markdown delimiter right before the clicked word.
 */
export function resolveDoubleClickRange(
  docText: string,
  lineFrom: number,
  lineText: string,
  pos: number,
  assoc: -1 | 0 | 1,
  click1ShiftHint?: { pos: number; sameLine: boolean } | null
): { from: number; to: number; token: WordToken | null } {
  if (!lineText) {
    return { from: lineFrom, to: lineFrom, token: null };
  }

  const col = Math.max(0, Math.min(pos - lineFrom, lineText.length));
  const oovCtx = buildDocumentOovContext(docText);
  const tokens = segmentLine(lineText, oovCtx);
  let tok = findTokenAtColumn(lineText, col, assoc, oovCtx);

  // Live Preview Reveal-Shift Compensation:
  // If click #1 was on a hidden-syntax span (e.g. `**加粗**` or `<u>下划线</u>`),
  // revealing the opening marker pushes the word slightly to the right so click #2
  // at the same screen (x, y) can land on `**` / `<u>`. Snap cleanly onto the
  // immediately following word token if click #1 had landed at or right of it!
  if (
    tok &&
    (tok.kind === 'syntax' || OPENING_INLINE_SYNTAX.has(tok.text)) &&
    OPENING_INLINE_SYNTAX.has(tok.text) &&
    click1ShiftHint?.sameLine
  ) {
    const idx = tokens.indexOf(tok);
    const nextTok = idx >= 0 && idx + 1 < tokens.length ? tokens[idx + 1] : null;
    if (
      nextTok &&
      nextTok.kind === 'word' &&
      click1ShiftHint.pos >= lineFrom + tok.to
    ) {
      tok = nextTok;
    }
  }

  if (!tok) {
    return { from: pos, to: pos, token: null };
  }

  return {
    from: lineFrom + tok.from,
    to: lineFrom + tok.to,
    token: tok,
  };
}

function getWordSelectionRange(
  view: EditorView,
  pos: number,
  assoc: -1 | 0 | 1,
  click1ShiftHint?: { pos: number; sameLine: boolean } | null
): SelectionRange {
  const doc = view.state.doc;
  const clamped = Math.max(0, Math.min(pos, doc.length));
  const line = doc.lineAt(clamped);
  const resolved = resolveDoubleClickRange(
    doc.toString(),
    line.from,
    line.text,
    clamped,
    assoc,
    click1ShiftHint
  );
  return EditorSelection.range(resolved.from, resolved.to);
}

function getCleanLineSelectionRange(view: EditorView, pos: number): SelectionRange {
  const doc = view.state.doc;
  const clamped = Math.max(0, Math.min(pos, doc.length));
  const line = doc.lineAt(clamped);
  return EditorSelection.range(line.from, line.to);
}

/**
 * CodeMirror 6 `mouseSelectionStyle` extension for precision CJK + English +
 * Markdown double-click / double-click-drag & clean triple-click line selection.
 */
const smartMouseSelectionStyle = Prec.high(
  EditorView.mouseSelectionStyle.of((view, event) => {
    if (event.button !== 0) return null;

    const target = event.target as HTMLElement | null;
    if (target?.closest(IGNORED_WIDGET_SELECTOR)) {
      return null;
    }

    // Record single-click metadata for Live Preview reveal-shift compensation
    if (event.detail === 1) {
      const hit = view.posAndSideAtCoords({ x: event.clientX, y: event.clientY }, false);
      if (hit) {
        const lineNumber = view.state.doc.lineAt(hit.pos).number;
        lastSingleClickByView.set(view, {
          x: event.clientX,
          y: event.clientY,
          pos: hit.pos,
          lineNumber,
          time: Date.now(),
        });
      }
      return null; // Let CodeMirror handle normal single-click & drag natively
    }

    if (event.detail !== 2 && event.detail !== 3) {
      return null;
    }

    const startHit = view.posAndSideAtCoords(
      { x: event.clientX, y: event.clientY },
      false
    );
    if (!startHit) return null;

    const clickType = event.detail; // 2 = word, 3 = line
    let startPos = startHit.pos;
    const startAssoc: -1 | 0 | 1 = startHit.assoc < 0 ? -1 : startHit.assoc > 0 ? 1 : 0;
    let startSel = view.state.selection;

    let shiftHint: { pos: number; sameLine: boolean } | null = null;
    if (clickType === 2) {
      const prev = lastSingleClickByView.get(view);
      if (
        prev &&
        Date.now() - prev.time <= 550 &&
        Math.hypot(event.clientX - prev.x, event.clientY - prev.y) <= 6
      ) {
        const curLineNum = view.state.doc.lineAt(startPos).number;
        shiftHint = {
          pos: prev.pos,
          sameLine: prev.lineNumber === curLineNum,
        };
      }
    }

    let startRange =
      clickType === 2
        ? getWordSelectionRange(view, startPos, startAssoc, shiftHint)
        : getCleanLineSelectionRange(view, startPos);

    return {
      update(update) {
        if (update.docChanged) {
          startPos = update.changes.mapPos(startPos);
          startSel = startSel.map(update.changes);
          startRange = EditorSelection.range(
            update.changes.mapPos(startRange.anchor),
            update.changes.mapPos(startRange.head)
          );
        }
      },
      get(curEvent, extend, multiple) {
        const curHit = view.posAndSideAtCoords(
          { x: curEvent.clientX, y: curEvent.clientY },
          false
        );
        if (!curHit) {
          return EditorSelection.create([startRange]);
        }

        const curAssoc: -1 | 0 | 1 = curHit.assoc < 0 ? -1 : curHit.assoc > 0 ? 1 : 0;
        const isInitialPoint =
          curEvent === event ||
          (curHit.pos === startPos &&
            Math.hypot(curEvent.clientX - event.clientX, curEvent.clientY - event.clientY) <= 3);

        let range = isInitialPoint
          ? startRange
          : clickType === 2
            ? getWordSelectionRange(view, curHit.pos, curAssoc, null)
            : getCleanLineSelectionRange(view, curHit.pos);

        if (!isInitialPoint && !extend) {
          const from = Math.min(startRange.from, range.from);
          const to = Math.max(startRange.to, range.to);
          range =
            from < range.from
              ? EditorSelection.range(from, to)
              : EditorSelection.range(to, from);
        }

        if (extend) {
          return startSel.replaceRange(startSel.main.extend(range.from, range.to));
        }
        if (multiple) {
          return startSel.addRange(range);
        }
        return EditorSelection.create([range]);
      },
    };
  })
);

// ---------------------------------------------------------------------------
// Smart Keyboard Word Navigation & Deletion Commands
// ---------------------------------------------------------------------------

function moveBySmartWord(direction: -1 | 1, extend: boolean): Command {
  return (view) => {
    const docText = view.state.doc.toString();
    const oovCtx = buildDocumentOovContext(docText);
    const nextSel = view.state.changeByRange((range) => {
      if (!extend && !range.empty) {
        const collapsePos = direction < 0 ? range.from : range.to;
        return { range: EditorSelection.cursor(collapsePos) };
      }
      const nextHead =
        direction > 0
          ? findNextWordEndInDoc(docText, range.head, 1, oovCtx)
          : findPrevWordStartInDoc(docText, range.head, 1, oovCtx);
      return {
        range: extend
          ? EditorSelection.range(range.anchor, nextHead)
          : EditorSelection.cursor(nextHead),
      };
    });
    view.dispatch(nextSel, { scrollIntoView: true, userEvent: 'select.word' });
    return true;
  };
}

function deleteBySmartWord(direction: -1 | 1): Command {
  return (view) => {
    const docText = view.state.doc.toString();
    const oovCtx = buildDocumentOovContext(docText);
    const tr = view.state.changeByRange((range) => {
      if (!range.empty) {
        return {
          changes: { from: range.from, to: range.to, insert: '' },
          range: EditorSelection.cursor(range.from),
        };
      }
      const target =
        direction > 0
          ? findNextWordEndInDoc(docText, range.head, 1, oovCtx)
          : findPrevWordStartInDoc(docText, range.head, 1, oovCtx);
      const from = Math.min(range.head, target);
      const to = Math.max(range.head, target);
      if (from === to) return { range };
      return {
        changes: { from, to, insert: '' },
        range: EditorSelection.cursor(from),
      };
    });
    view.dispatch(tr, { scrollIntoView: true, userEvent: 'delete.backward' });
    return true;
  };
}

const smartWordKeymap = Prec.high(
  keymap.of([
    {
      key: 'Alt-ArrowLeft',
      mac: 'Alt-ArrowLeft',
      win: 'Ctrl-ArrowLeft',
      linux: 'Ctrl-ArrowLeft',
      run: moveBySmartWord(-1, false),
    },
    {
      key: 'Alt-ArrowRight',
      mac: 'Alt-ArrowRight',
      win: 'Ctrl-ArrowRight',
      linux: 'Ctrl-ArrowRight',
      run: moveBySmartWord(1, false),
    },
    {
      key: 'Alt-Shift-ArrowLeft',
      mac: 'Alt-Shift-ArrowLeft',
      win: 'Ctrl-Shift-ArrowLeft',
      linux: 'Ctrl-Shift-ArrowLeft',
      run: moveBySmartWord(-1, true),
    },
    {
      key: 'Alt-Shift-ArrowRight',
      mac: 'Alt-Shift-ArrowRight',
      win: 'Ctrl-Shift-ArrowRight',
      linux: 'Ctrl-Shift-ArrowRight',
      run: moveBySmartWord(1, true),
    },
    {
      key: 'Alt-Backspace',
      mac: 'Alt-Backspace',
      win: 'Ctrl-Backspace',
      linux: 'Ctrl-Backspace',
      run: deleteBySmartWord(-1),
    },
    {
      key: 'Alt-Delete',
      mac: 'Alt-Delete',
      win: 'Ctrl-Delete',
      linux: 'Ctrl-Delete',
      run: deleteBySmartWord(1),
    },
  ])
);

/**
 * Unified CodeMirror 6 extension installing precision CJK + English + Markdown
 * double-click/triple-click mouse selection AND matching keyboard word stepping.
 */
export function createSmartWordSelectionExtension(): Extension {
  return [smartMouseSelectionStyle, smartWordKeymap];
}
