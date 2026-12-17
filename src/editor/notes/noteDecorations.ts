import {
  Facet,
  RangeSet,
  RangeValue,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import {
  findNoteAnchorInDoc,
  findNotesCommentRange,
  parseDocumentNotes,
  type DocumentNote,
  type NoteKind,
} from './noteStore';

/**
 * Dispatch this effect to highlight a specific note anchor in the editor
 * without rebuilding editor extensions.
 */
export const setActiveNoteIdEffect = StateEffect.define<string | null>();

export interface NoteDecorationsOptions {
  activeNoteId?: string | null;
  onClickNote?: (noteId: string, kind: NoteKind) => void;
  /** When true (Source Mode), raw trailing notes comment is kept visible if desired; default false hides it unless cursor is inside */
  sourceMode?: boolean;
}

interface ResolvedNoteDecorationsConfig {
  initialActiveNoteId: string | null;
  sourceMode: boolean;
}

const noteDecorationsConfigFacet = Facet.define<
  Partial<ResolvedNoteDecorationsConfig>,
  ResolvedNoteDecorationsConfig
>({
  combine(values) {
    let initialActiveNoteId: string | null = null;
    let sourceMode = false;
    for (const v of values) {
      if (v.initialActiveNoteId !== undefined) {
        initialActiveNoteId = v.initialActiveNoteId;
      }
      if (v.sourceMode !== undefined) {
        sourceMode = v.sourceMode;
      }
    }
    return { initialActiveNoteId, sourceMode };
  },
});

const activeNoteIdField = StateField.define<string | null>({
  create(state) {
    return state.facet(noteDecorationsConfigFacet).initialActiveNoteId;
  },
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setActiveNoteIdEffect)) {
        return effect.value;
      }
    }
    return value;
  },
});

interface CachedNotesState {
  commentRange: { from: number; to: number } | null;
  hiddenRange: { from: number; to: number } | null;
  notes: DocumentNote[];
  anchors: Array<{ note: DocumentNote; from: number; to: number }>;
}

function computeCachedNotes(markdown: string): CachedNotesState {
  const commentRange = findNotesCommentRange(markdown);
  let hiddenRange: { from: number; to: number } | null = null;
  if (commentRange) {
    let hideFrom = commentRange.from;
    if (hideFrom >= 4 && markdown.slice(hideFrom - 4, hideFrom) === '\r\n\r\n') {
      hideFrom -= 4;
    } else if (hideFrom >= 2 && markdown.slice(hideFrom - 2, hideFrom) === '\n\n') {
      hideFrom -= 2;
    } else if (hideFrom >= 2 && markdown.slice(hideFrom - 2, hideFrom) === '\r\n') {
      hideFrom -= 2;
    } else if (hideFrom >= 1 && markdown.charCodeAt(hideFrom - 1) === 10) {
      hideFrom -= 1;
    }
    hiddenRange = { from: hideFrom, to: commentRange.to };
  }

  const notes = parseDocumentNotes(markdown);
  const anchors: Array<{ note: DocumentNote; from: number; to: number }> = [];
  for (const note of notes) {
    const anchor = findNoteAnchorInDoc(markdown, note);
    if (anchor && anchor.from < anchor.to) {
      anchors.push({ note, from: anchor.from, to: anchor.to });
    }
  }

  return { commentRange, hiddenRange, notes, anchors };
}

/**
 * Caches parsed notes, anchor ranges, and trailing comment bounds so cursor
 * movement never re-parses the notes JSON or re-scans the document.
 */
const cachedNotesField = StateField.define<CachedNotesState>({
  create(state) {
    return computeCachedNotes(state.doc.toString());
  },
  update(value, tr) {
    if (tr.docChanged) {
      return computeCachedNotes(tr.state.doc.toString());
    }
    return value;
  },
});

class AtomicNotesRange extends RangeValue {}
const ATOMIC_NOTES_VALUE = new AtomicNotesRange();

const hiddenNotesAtomicRanges: Extension = EditorView.atomicRanges.of((view) => {
  const { sourceMode } = view.state.facet(noteDecorationsConfigFacet);
  if (sourceMode) return RangeSet.empty;

  const cached = view.state.field(cachedNotesField, false);
  const hidden = cached?.hiddenRange;
  if (hidden && hidden.from < hidden.to) {
    return RangeSet.of([ATOMIC_NOTES_VALUE.range(hidden.from, hidden.to)]);
  }
  return RangeSet.empty;
});

function selectionStrictlyInsideHiddenNotes(
  state: EditorState,
  from: number,
  to: number
): boolean {
  for (const range of state.selection.ranges) {
    // Allow a collapsed caret to rest right at `from` (end of visible body) while keeping notes hidden
    if (range.from === from && range.to === from) {
      continue;
    }
    if (range.to > from && range.from <= to) {
      return true;
    }
  }
  return false;
}

function buildNoteDecorations(
  state: EditorState,
  activeNoteId: string | null
): DecorationSet {
  const { sourceMode } = state.facet(noteDecorationsConfigFacet);
  const cached = state.field(cachedNotesField);
  const ranges: Range<Decoration>[] = [];

  // 1. Hide trailing `<!-- typomark:notes ... -->` JSON comment block in Live Preview
  if (!sourceMode && cached.hiddenRange && cached.commentRange) {
    const { from: hideFrom, to: hideTo } = cached.hiddenRange;
    if (
      hideFrom < hideTo &&
      !selectionStrictlyInsideHiddenNotes(state, hideFrom, hideTo)
    ) {
      ranges.push(Decoration.replace({}).range(hideFrom, hideTo));
    }
  }

  // 2. Highlight every anchored DocumentNote (margin notes + "unknown / to-learn" bookmarks)
  for (const { note, from, to } of cached.anchors) {
    const isActive = activeNoteId !== null && activeNoteId === note.id;
    const isUnknown = note.kind === 'unknown';
    const classes = isUnknown
      ? [
          'cm-md-unknown-anchor',
          isActive ? 'cm-md-unknown-active' : '',
          note.resolved ? 'cm-md-unknown-resolved' : '',
        ]
          .filter(Boolean)
          .join(' ')
      : [
          'cm-md-note-anchor',
          `cm-md-note-${note.color}`,
          isActive ? 'cm-md-note-active' : '',
          note.resolved ? 'cm-md-note-resolved' : '',
        ]
          .filter(Boolean)
          .join(' ');

    ranges.push(
      Decoration.mark({
        class: classes,
        inclusive: true,
        attributes: {
          'data-note-id': note.id,
          'data-note-kind': isUnknown ? 'unknown' : 'note',
          title: isUnknown
            ? note.resolved
              ? `已搞懂：${note.quote}`
              : `我不懂的东西：${note.quote}`
            : note.comment || 'Note',
        },
      }).range(from, to)
    );
  }

  return Decoration.set(ranges, true);
}

const noteDecorationsField = StateField.define<DecorationSet>({
  create(state) {
    return buildNoteDecorations(state, state.field(activeNoteIdField));
  },
  update(decorations, tr) {
    const activeChanged = tr.effects.some((e) => e.is(setActiveNoteIdEffect));
    if (tr.docChanged || tr.selection || activeChanged || tr.reconfigured) {
      return buildNoteDecorations(tr.state, tr.state.field(activeNoteIdField));
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const noteDecorationsBaseTheme = EditorView.baseTheme({
  '.cm-md-note-anchor': {
    borderRadius: '2px',
    padding: '0.04em 0',
    cursor: 'text',
    transition: 'background-color 140ms ease, box-shadow 140ms ease',
  },
  '.cm-md-note-amber': {
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderBottom: '2px solid rgba(217, 119, 6, 0.65)',
  },
  '.cm-md-note-blue': {
    backgroundColor: 'rgba(59, 130, 246, 0.16)',
    borderBottom: '2px solid rgba(37, 99, 235, 0.65)',
  },
  '.cm-md-note-emerald': {
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderBottom: '2px solid rgba(5, 150, 105, 0.65)',
  },
  '.cm-md-note-rose': {
    backgroundColor: 'rgba(244, 63, 94, 0.16)',
    borderBottom: '2px solid rgba(225, 29, 72, 0.65)',
  },
  '.cm-md-note-purple': {
    backgroundColor: 'rgba(168, 85, 247, 0.16)',
    borderBottom: '2px solid rgba(147, 51, 234, 0.65)',
  },
  '.cm-md-note-resolved': {
    backgroundColor: 'transparent',
    borderBottomStyle: 'dotted',
    opacity: '0.88',
  },
  '.cm-md-note-active': {
    boxShadow: '0 0 0 1.5px var(--accent-color, #0969da)',
  },
  '.cm-md-note-amber.cm-md-note-active': {
    backgroundColor: 'rgba(245, 158, 11, 0.32)',
  },
  '.cm-md-note-blue.cm-md-note-active': {
    backgroundColor: 'rgba(59, 130, 246, 0.30)',
  },
  '.cm-md-note-emerald.cm-md-note-active': {
    backgroundColor: 'rgba(16, 185, 129, 0.30)',
  },
  '.cm-md-note-rose.cm-md-note-active': {
    backgroundColor: 'rgba(244, 63, 94, 0.30)',
  },
  '.cm-md-note-purple.cm-md-note-active': {
    backgroundColor: 'rgba(168, 85, 247, 0.30)',
  },
});

/**
 * CodeMirror 6 extension that hides the trailing `<!-- typomark:notes ... -->` JSON store
 * and renders interactive colored highlight marks on every anchored note in the document.
 */
export function createNoteDecorationsExtension(
  options: NoteDecorationsOptions = {}
): Extension {
  const clickHandler = EditorView.domEventHandlers({
    click(event, view) {
      if (!options.onClickNote) return false;
      // Preserve mouse drag-selections across note anchors without hijacking focus
      if (!view.state.selection.main.empty) return false;
      const target = event.target as HTMLElement | null;
      const anchorEl = target?.closest?.('[data-note-id]') as HTMLElement | null;
      const noteId = anchorEl?.getAttribute('data-note-id');
      const kind: NoteKind =
        anchorEl?.getAttribute('data-note-kind') === 'unknown' ? 'unknown' : 'note';
      if (noteId) {
        options.onClickNote(noteId, kind);
      }
      return false;
    },
  });

  return [
    noteDecorationsConfigFacet.of({
      initialActiveNoteId: options.activeNoteId ?? null,
      sourceMode: options.sourceMode ?? false,
    }),
    cachedNotesField,
    activeNoteIdField,
    noteDecorationsField,
    hiddenNotesAtomicRanges,
    clickHandler,
    noteDecorationsBaseTheme,
  ];
}
