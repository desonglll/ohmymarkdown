import { Facet, type EditorState } from '@codemirror/state';
import type { TyporaTheme } from '@/types';

export interface LivePreviewOptions {
  /** Active Typora theme (used e.g. for Mermaid light/dark rendering) */
  theme?: TyporaTheme;
  /** Optional resolver for custom image URLs such as idb://... */
  getImageUrl?: (src: string) => string | Promise<string | null> | null;
  /** Optional handler when user Ctrl/Cmd+Clicks a link */
  onOpenLink?: (url: string) => void;
  /** Optional handler when user single-clicks a [[Concept]] wiki-link pill (right preview drawer) */
  onOpenWikiLink?: (target: string) => void;
  /** Optional handler when user double-clicks (or Cmd/Ctrl+Clicks) a [[Concept]] pill (open as Document Tab) */
  onOpenWikiLinkInTab?: (target: string) => void;
  /** Set of lowercased existing concept/document titles (without .md) for styling created vs pending wiki-links */
  existingWikiTargets?: ReadonlySet<string>;
  /** Optional callback when clicking a TOC item or footnote */
  onJumpToLine?: (line: number) => void;
  /** Whether to show line numbers in code blocks */
  showLineNumbersInCode?: boolean;
  /** Chinese-style 2-character first-line paragraph indent (pure CSS 2ic/2em, zero spaces) */
  paragraphFirstLineIndent?: boolean;
  /** Filename / document title rendered as editable H1 at top of document */
  documentTitle?: string;
  /** Optional callback when user edits the top H1 document title inline */
  onRenameDocumentTitle?: (nextTitle: string) => void;
}

export interface ResolvedLivePreviewOptions {
  theme: TyporaTheme;
  getImageUrl?: (src: string) => string | Promise<string | null> | null;
  onOpenLink?: (url: string) => void;
  onOpenWikiLink?: (target: string) => void;
  onOpenWikiLinkInTab?: (target: string) => void;
  existingWikiTargets?: ReadonlySet<string>;
  onJumpToLine?: (line: number) => void;
  showLineNumbersInCode: boolean;
  paragraphFirstLineIndent: boolean;
  documentTitle: string;
  onRenameDocumentTitle?: (nextTitle: string) => void;
}

export const livePreviewOptionsFacet = Facet.define<
  LivePreviewOptions,
  ResolvedLivePreviewOptions
>({
  combine(values) {
    let theme: TyporaTheme = 'github';
    let getImageUrl: LivePreviewOptions['getImageUrl'];
    let onOpenLink: LivePreviewOptions['onOpenLink'];
    let onOpenWikiLink: LivePreviewOptions['onOpenWikiLink'];
    let onOpenWikiLinkInTab: LivePreviewOptions['onOpenWikiLinkInTab'];
    let existingWikiTargets: LivePreviewOptions['existingWikiTargets'];
    let onJumpToLine: LivePreviewOptions['onJumpToLine'];
    let showLineNumbersInCode = false;
    let paragraphFirstLineIndent = false;
    let documentTitle = '';
    let onRenameDocumentTitle: LivePreviewOptions['onRenameDocumentTitle'];

    for (const v of values) {
      if (v.theme !== undefined) theme = v.theme;
      if (v.getImageUrl !== undefined) getImageUrl = v.getImageUrl;
      if (v.onOpenLink !== undefined) onOpenLink = v.onOpenLink;
      if (v.onOpenWikiLink !== undefined) onOpenWikiLink = v.onOpenWikiLink;
      if (v.onOpenWikiLinkInTab !== undefined) onOpenWikiLinkInTab = v.onOpenWikiLinkInTab;
      if (v.existingWikiTargets !== undefined) existingWikiTargets = v.existingWikiTargets;
      if (v.onJumpToLine !== undefined) onJumpToLine = v.onJumpToLine;
      if (v.showLineNumbersInCode !== undefined) {
        showLineNumbersInCode = v.showLineNumbersInCode;
      }
      if (v.paragraphFirstLineIndent !== undefined) {
        paragraphFirstLineIndent = v.paragraphFirstLineIndent;
      }
      if (v.documentTitle !== undefined) {
        documentTitle = v.documentTitle;
      }
      if (v.onRenameDocumentTitle !== undefined) {
        onRenameDocumentTitle = v.onRenameDocumentTitle;
      }
    }

    return {
      theme,
      getImageUrl,
      onOpenLink,
      onOpenWikiLink,
      onOpenWikiLinkInTab,
      existingWikiTargets,
      onJumpToLine,
      showLineNumbersInCode,
      paragraphFirstLineIndent,
      documentTitle,
      onRenameDocumentTitle,
    };
  },
});

/**
 * Returns true if any cursor or selection range intersects [from, to] (inclusive).
 */
export function selectionIntersectsRange(
  state: EditorState,
  from: number,
  to: number
): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if any cursor or selection range touches any line in [startLine, endLine] (1-based).
 */
export function selectionIntersectsLines(
  state: EditorState,
  startLine: number,
  endLine: number
): boolean {
  const doc = state.doc;
  for (const range of state.selection.ranges) {
    const selStart = doc.lineAt(range.from).number;
    const selEnd = doc.lineAt(range.to).number;
    if (selStart <= endLine && selEnd >= startLine) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true ONLY when a collapsed editing caret (`range.empty`) sits inside [from, to].
 * Non-empty text selections (dragging to highlight, double/triple-click, Cmd+A) intentionally
 * return false so selecting text never explodes Markdown/Math/List syntax or shifts font sizes.
 */
export function caretIntersectsRange(
  state: EditorState,
  from: number,
  to: number
): boolean {
  for (const range of state.selection.ranges) {
    if (range.empty && range.from >= from && range.from <= to) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when a collapsed caret sits in [from, to], OR when a non-empty
 * selection is contained within [from, to]. Ideal for atomic constructs like
 * images `![alt](url)` where users click-and-drag to copy/edit the URL while
 * multi-line / document-wide selections still keep the image rendered.
 */
export function caretOrInnerSelectionIntersectsRange(
  state: EditorState,
  from: number,
  to: number
): boolean {
  for (const range of state.selection.ranges) {
    if (range.empty) {
      if (range.from >= from && range.from <= to) return true;
    } else if (range.from >= from && range.to <= to) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when a collapsed caret sits in [from, to], OR when a non-empty
 * selection is strictly interior to [from, to] (possible only while the raw
 * syntax is already revealed). Keeps dragging inside already-open `$math$` /
 * `[^fn]` / `:emoji:` smooth without exploding rendered widgets when selected whole.
 */
export function caretOrInteriorSelectionIntersectsRange(
  state: EditorState,
  from: number,
  to: number
): boolean {
  for (const range of state.selection.ranges) {
    if (range.empty) {
      if (range.from >= from && range.from <= to) return true;
    } else if (
      range.from >= from &&
      range.to <= to &&
      (range.from > from || range.to < to)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when a collapsed caret sits in [from, to], OR when a contained
 * selection touches the hidden syntax/URL portion outside [visibleFrom, visibleTo].
 * Lets users drag-select link URLs in `[label](url)` and targets in `[[target|alias]]`
 * without exploding the hidden syntax when selecting only the visible label text.
 */
export function caretOrHiddenPartSelectionIntersectsRange(
  state: EditorState,
  from: number,
  to: number,
  visibleFrom: number,
  visibleTo: number
): boolean {
  for (const range of state.selection.ranges) {
    if (range.empty) {
      if (range.from >= from && range.from <= to) return true;
    } else if (
      range.from >= from &&
      range.to <= to &&
      (range.from < visibleFrom || range.to > visibleTo)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if a collapsed caret touches [startLine, endLine], OR if a non-empty
 * selection is strictly contained within [blockFrom, blockTo] (editing inside an already-open block).
 * Dragging across a document or pressing Cmd+A returns false so block widgets stay cleanly rendered.
 */
export function caretOrInnerSelectionIntersectsBlock(
  state: EditorState,
  startLine: number,
  endLine: number,
  blockFrom: number,
  blockTo: number
): boolean {
  const doc = state.doc;
  for (const range of state.selection.ranges) {
    if (range.empty) {
      const ln = doc.lineAt(range.from).number;
      if (ln >= startLine && ln <= endLine) return true;
    } else if (range.from >= blockFrom && range.to <= blockTo) {
      return true;
    }
  }
  return false;
}

/**
 * Returns the set of 1-based line numbers containing a collapsed editing caret (`range.empty`).
 */
export function getCaretLineNumbers(state: EditorState): Set<number> {
  const lines = new Set<number>();
  const doc = state.doc;
  for (const range of state.selection.ranges) {
    if (range.empty) {
      lines.add(doc.lineAt(range.from).number);
    }
  }
  return lines;
}

/**
 * Returns the set of 1-based line numbers currently touched by any selection range.
 */
export function getActiveLineNumbers(state: EditorState): Set<number> {
  const active = new Set<number>();
  const doc = state.doc;
  for (const range of state.selection.ranges) {
    const startLine = doc.lineAt(range.from).number;
    const endLine = doc.lineAt(range.to).number;
    for (let ln = startLine; ln <= endLine; ln++) {
      active.add(ln);
    }
  }
  return active;
}
