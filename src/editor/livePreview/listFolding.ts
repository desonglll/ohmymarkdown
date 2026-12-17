import {
  EditorSelection,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Range,
  type Text,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view';
import { documentStructureField } from './blockWidgets';

const HR_LINE_RE = /^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const LIST_LINE_RE =
  /^([ \t]*)(?:[-*+][ \t]+\[[ xX]\](?:[ \t]+|$)|[-*+][ \t]+|[•·◦▪][ \t]*(?=[^\s•·◦▪])|\d+[.)][ \t]+)/;

export function getListLineDepth(lineText: string): number | null {
  if (!lineText || HR_LINE_RE.test(lineText)) return null;
  const m = LIST_LINE_RE.exec(lineText);
  if (!m) return null;
  const visualIndent = m[1].replace(/\t/g, '  ').length;
  return Math.min(6, Math.floor(visualIndent / 2));
}

function isIndentedContinuation(lineText: string, parentDepth: number): boolean {
  if (lineText.trim() === '') return false;
  if (getListLineDepth(lineText) !== null) return false;
  const leading = /^[ \t]+/.exec(lineText);
  if (!leading) return false;
  const visualIndent = leading[0].replace(/\t/g, '  ').length;
  return visualIndent >= (parentDepth + 1) * 2;
}

/**
 * Finds the last 1-based line number (inclusive) belonging to the nested subtree
 * of list item `lineNumber`. Returns `lineNumber` if the item has no children.
 */
export function findDocSubtreeEndLine(
  doc: Text,
  lineNumber: number,
  protectedLines?: Set<number>
): { endLine: number; childCount: number } {
  if (lineNumber < 1 || lineNumber > doc.lines) {
    return { endLine: lineNumber, childCount: 0 };
  }
  if (protectedLines?.has(lineNumber)) {
    return { endLine: lineNumber, childCount: 0 };
  }
  const parentDepth = getListLineDepth(doc.line(lineNumber).text);
  if (parentDepth === null) {
    return { endLine: lineNumber, childCount: 0 };
  }

  let endLine = lineNumber;
  let lastNonBlankEnd = lineNumber;
  let childCount = 0;

  for (let n = lineNumber + 1; n <= doc.lines; n++) {
    if (protectedLines?.has(n)) break;
    const text = doc.line(n).text;
    if (text.trim() === '') {
      // Allow a single blank line only if another deeper descendant follows
      if (n < doc.lines) {
        const nextText = doc.line(n + 1).text;
        const nextDepth = getListLineDepth(nextText);
        if (nextDepth !== null && nextDepth > parentDepth) {
          endLine = n;
          continue;
        }
      }
      break;
    }

    const d = getListLineDepth(text);
    if (d !== null) {
      if (d > parentDepth) {
        endLine = n;
        lastNonBlankEnd = n;
        childCount += 1;
        continue;
      }
      break;
    }

    if (isIndentedContinuation(text, parentDepth)) {
      endLine = n;
      lastNonBlankEnd = n;
      continue;
    }

    break;
  }

  return { endLine: lastNonBlankEnd, childCount };
}

export const toggleListFoldEffect = StateEffect.define<number>();
export const unfoldAllListsEffect = StateEffect.define<void>();

/**
 * Tracks document start-offsets (`line.from`) of currently folded parent list items.
 * Stored purely in editor state (zero mutation to Markdown content).
 */
export const foldedListStartsField = StateField.define<number[]>({
  create() {
    return [];
  },
  update(starts, tr) {
    let next = starts;
    if (tr.docChanged && next.length > 0) {
      const mapped = new Set<number>();
      for (const pos of next) {
        const newPos = tr.changes.mapPos(pos, 1);
        if (newPos >= 0 && newPos <= tr.state.doc.length) {
          const line = tr.state.doc.lineAt(newPos);
          if (line.from === newPos) {
            mapped.add(newPos);
          }
        }
      }
      next = Array.from(mapped).sort((a, b) => a - b);
    }

    for (const effect of tr.effects) {
      if (effect.is(unfoldAllListsEffect)) {
        next = [];
      } else if (effect.is(toggleListFoldEffect)) {
        const target = effect.value;
        if (next.includes(target)) {
          next = next.filter((p) => p !== target);
        } else {
          next = [...next, target].sort((a, b) => a - b);
        }
      }
    }

    // Automatically prune any folded offset that no longer has children
    if (next.length > 0 && (tr.docChanged || tr.effects.length > 0)) {
      const cached = tr.state.field(documentStructureField, false);
      const protectedLines = cached?.structure?.protectedLines;
      next = next.filter((pos) => {
        if (pos < 0 || pos > tr.state.doc.length) return false;
        const ln = tr.state.doc.lineAt(pos).number;
        const { childCount } = findDocSubtreeEndLine(tr.state.doc, ln, protectedLines);
        return childCount > 0;
      });
    }

    // Automatically unfold if user cursor explicitly lands strictly inside a folded subtree
    if (next.length > 0 && tr.selection) {
      const cached = tr.state.field(documentStructureField, false);
      const protectedLines = cached?.structure?.protectedLines;
      const head = tr.state.selection.main.head;
      next = next.filter((pos) => {
        const parentLine = tr.state.doc.lineAt(pos);
        const { endLine } = findDocSubtreeEndLine(
          tr.state.doc,
          parentLine.number,
          protectedLines
        );
        if (endLine <= parentLine.number) return false;
        const subtreeFrom = parentLine.to + 1;
        const subtreeTo = tr.state.doc.line(endLine).to;
        return !(head >= subtreeFrom && head <= subtreeTo);
      });
    }

    return next;
  },
});

export function isListLineFolded(state: EditorState, lineFrom: number): boolean {
  const folded = state.field(foldedListStartsField, false);
  return folded ? folded.includes(lineFrom) : false;
}

/**
 * Toggles Mubu-style fold/unfold at the active cursor line (or its nearest parent list item
 * if the active line itself has no children). Bound to `Cmd+.` / `Ctrl+.`.
 */
export function toggleListFoldAtCursor(
  view: Pick<EditorView, 'state' | 'dispatch'>
): boolean {
  const { state } = view;
  const doc = state.doc;
  const head = state.selection.main.head;
  const currentLine = doc.lineAt(head);
  const cached = state.field(documentStructureField, false);
  const protectedLines = cached?.structure?.protectedLines;

  // 1. If current line is a parent list item with children, toggle it directly
  const curSub = findDocSubtreeEndLine(doc, currentLine.number, protectedLines);
  if (curSub.childCount > 0) {
    view.dispatch({
      effects: toggleListFoldEffect.of(currentLine.from),
      selection: EditorSelection.cursor(Math.min(head, currentLine.to)),
    });
    return true;
  }

  // 2. Otherwise walk up to the nearest enclosing parent list item
  const curDepth = getListLineDepth(currentLine.text);
  if (curDepth !== null && curDepth > 0) {
    for (let ln = currentLine.number - 1; ln >= 1; ln--) {
      if (protectedLines?.has(ln)) break;
      const d = getListLineDepth(doc.line(ln).text);
      if (d !== null && d < curDepth) {
        const parentLine = doc.line(ln);
        view.dispatch({
          effects: toggleListFoldEffect.of(parentLine.from),
          selection: EditorSelection.cursor(parentLine.to),
        });
        return true;
      }
    }
  }

  return false;
}

class ListFoldToggleWidget extends WidgetType {
  constructor(
    private readonly lineFrom: number,
    private readonly folded: boolean
  ) {
    super();
  }

  eq(other: ListFoldToggleWidget): boolean {
    return other.lineFrom === this.lineFrom && other.folded === this.folded;
  }

  toDOM(view: EditorView): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = this.folded
      ? 'cm-md-fold-toggle is-folded'
      : 'cm-md-fold-toggle';
    btn.setAttribute('aria-label', this.folded ? '展开子项' : '折叠子项');
    btn.setAttribute('aria-expanded', this.folded ? 'false' : 'true');
    btn.title = this.folded ? '展开子项 (Cmd+.)' : '折叠子项 (Cmd+.)';
    btn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.25 6.25L8 10L11.75 6.25"/></svg>';

    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({
        effects: toggleListFoldEffect.of(this.lineFrom),
      });
      view.focus();
    });

    return btn;
  }

  coordsAt(): null {
    return null;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class FoldedSummaryPillWidget extends WidgetType {
  constructor(
    private readonly lineFrom: number,
    private readonly childCount: number
  ) {
    super();
  }

  eq(other: FoldedSummaryPillWidget): boolean {
    return (
      other.lineFrom === this.lineFrom && other.childCount === this.childCount
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'cm-md-fold-pill';
    pill.textContent = `··· ${this.childCount}`;
    pill.title = '点击展开折叠的子项';
    pill.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({
        effects: toggleListFoldEffect.of(this.lineFrom),
      });
      view.focus();
    });
    return pill;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class HiddenFoldedBlockWidget extends WidgetType {
  eq(): boolean {
    return true;
  }
  toDOM(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'cm-md-folded-block-hidden';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

function buildListFoldDecorations(state: EditorState): DecorationSet {
  const doc = state.doc;
  if (doc.length === 0) return Decoration.none;

  const foldedSet = new Set(state.field(foldedListStartsField, false) ?? []);
  const cached = state.field(documentStructureField, false);
  const protectedLines = cached?.structure?.protectedLines;

  const decos: Range<Decoration>[] = [];
  const hiddenUntilLine = { value: 0 };

  for (let ln = 1; ln <= doc.lines; ln++) {
    if (ln <= hiddenUntilLine.value) continue;
    if (protectedLines?.has(ln)) continue;

    const line = doc.line(ln);
    const { endLine, childCount } = findDocSubtreeEndLine(
      doc,
      ln,
      protectedLines
    );
    if (childCount === 0) continue;

    const isFolded = foldedSet.has(line.from);

    // Subtle hover-only disclosure chevron (0px layout footprint, positioned via
    // `position: absolute` relative to `.cm-line`). Anchored at `line.to` (side: 10)
    // instead of `line.from` so CM6 caret measurement at the start of a list item
    // can NEVER draw the vertical caret on top of the fold chevron.
    decos.push(
      Decoration.widget({
        widget: new ListFoldToggleWidget(line.from, isFolded),
        side: 10,
      }).range(line.to)
    );

    if (isFolded && endLine > ln) {
      decos.push(
        Decoration.line({ class: 'cm-md-list-folded' }).range(line.from)
      );
      decos.push(
        Decoration.widget({
          widget: new FoldedSummaryPillWidget(line.from, childCount),
          side: 1,
        }).range(line.to)
      );
      const hideFrom = Math.min(line.to + 1, doc.length);
      const hideTo = doc.line(endLine).to;
      if (hideFrom <= hideTo) {
        decos.push(
          Decoration.replace({
            widget: new HiddenFoldedBlockWidget(),
            block: true,
          }).range(hideFrom, hideTo)
        );
      }
      hiddenUntilLine.value = endLine;
    }
  }

  return decos.length > 0 ? Decoration.set(decos, true) : Decoration.none;
}

export const listFoldDecorationsField = StateField.define<DecorationSet>({
  create(state) {
    return buildListFoldDecorations(state);
  },
  update(decos, tr) {
    if (
      tr.docChanged ||
      tr.reconfigured ||
      tr.effects.some(
        (e) => e.is(toggleListFoldEffect) || e.is(unfoldAllListsEffect)
      ) ||
      tr.startState.field(foldedListStartsField, false) !==
        tr.state.field(foldedListStartsField, false)
    ) {
      return buildListFoldDecorations(tr.state);
    }
    return decos;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export function createListFoldingExtension(): Extension {
  return [foldedListStartsField, listFoldDecorationsField];
}
