import {
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import { scanDocumentStructure } from './documentAnalysis';
import { parseMarkdownTables } from './tableParser';

/**
 * Determine the 1-based [startLine, endLine] range of the active block/paragraph
 * containing the primary cursor head.
 */
function findActiveBlockLines(state: EditorState): {
  startLine: number;
  endLine: number;
} {
  const doc = state.doc;
  const totalLines = doc.lines;
  const cursorLineNum = doc.lineAt(state.selection.main.head).number;
  const docText = doc.toString();

  // Check multi-line structural blocks first (frontmatter, code fence, math, HTML, table)
  const structure = scanDocumentStructure(docText);

  if (
    structure.frontmatter &&
    cursorLineNum >= structure.frontmatter.startLine &&
    cursorLineNum <= structure.frontmatter.endLine
  ) {
    return {
      startLine: structure.frontmatter.startLine,
      endLine: structure.frontmatter.endLine,
    };
  }

  for (const cb of structure.codeBlocks) {
    if (cursorLineNum >= cb.startLine && cursorLineNum <= cb.endLine) {
      return { startLine: cb.startLine, endLine: cb.endLine };
    }
  }

  for (const mb of structure.mathBlocks) {
    if (cursorLineNum >= mb.startLine && cursorLineNum <= mb.endLine) {
      return { startLine: mb.startLine, endLine: mb.endLine };
    }
  }

  for (const hb of structure.htmlBlocks) {
    if (cursorLineNum >= hb.startLine && cursorLineNum <= hb.endLine) {
      return { startLine: hb.startLine, endLine: hb.endLine };
    }
  }

  const tables = parseMarkdownTables(docText, structure);
  for (const table of tables) {
    if (cursorLineNum >= table.startLine && cursorLineNum <= table.endLine) {
      return { startLine: table.startLine, endLine: table.endLine };
    }
  }

  // If on an empty line, highlight only the current line
  if (doc.line(cursorLineNum).text.trim().length === 0) {
    return { startLine: cursorLineNum, endLine: cursorLineNum };
  }

  // Otherwise expand upward & downward across contiguous non-empty lines
  let startLine = cursorLineNum;
  while (startLine > 1 && doc.line(startLine - 1).text.trim().length > 0) {
    startLine -= 1;
  }

  let endLine = cursorLineNum;
  while (
    endLine < totalLines &&
    doc.line(endLine + 1).text.trim().length > 0
  ) {
    endLine += 1;
  }

  return { startLine, endLine };
}

function buildFocusDecorations(state: EditorState): DecorationSet {
  const { startLine, endLine } = findActiveBlockLines(state);
  const decos: Range<Decoration>[] = [];
  const doc = state.doc;

  for (let ln = startLine; ln <= endLine; ln++) {
    const line = doc.line(ln);
    decos.push(Decoration.line({ class: 'cm-focus-active' }).range(line.from));
  }

  return Decoration.set(decos);
}

const focusModeField = StateField.define<DecorationSet>({
  create(state) {
    return buildFocusDecorations(state);
  },
  update(decorations, tr) {
    if (tr.docChanged || tr.selection) {
      return buildFocusDecorations(tr.state);
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Typora Focus Mode: keeps the active paragraph / block crisp at full opacity
 * while CSS dims all surrounding lines smoothly.
 */
export function createFocusModeExtension(): Extension {
  return [
    focusModeField,
    EditorView.editorAttributes.of({ class: 'cm-focus-mode' }),
  ];
}

/**
 * Typora Typewriter Mode: keeps the active cursor line dead-center vertically
 * (50% of the scroll viewport height) during typing, clicking, and navigation,
 * using exact visual caret coordinates (`coordsAtPos`) so wrapped lines,
 * headings, and top/bottom padding are accounted for pixel-accurately.
 */
export function createTypewriterExtension(): Extension {
  const plugin = ViewPlugin.fromClass(
    class TypewriterPlugin {
      private rafId: number | null = null;
      private secondRafId: number | null = null;

      constructor(view: EditorView) {
        // Double-RAF on enable so CSS `padding-top: 46vh; padding-bottom: 50vh` layout has settled
        this.scheduleCenter(view, false, true);
      }

      update(update: ViewUpdate): void {
        if (update.selectionSet || update.docChanged || update.geometryChanged) {
          this.scheduleCenter(update.view, !update.geometryChanged, false);
        }
      }

      private centerNow(view: EditorView, smooth: boolean): void {
        const scrollDOM = view.scrollDOM;
        if (!scrollDOM || scrollDOM.clientHeight === 0) return;

        const head = view.state.selection.main.head;
        let targetTop: number | null = null;

        // Prefer exact caret visual coordinates (handles wrapped lines & CSS padding accurately)
        try {
          const coords = view.coordsAtPos(head);
          if (coords) {
            const scrollerRect = scrollDOM.getBoundingClientRect();
            const caretCenterInViewport =
              (coords.top + coords.bottom) / 2 - scrollerRect.top;
            const desiredCenter = scrollDOM.clientHeight * 0.5;
            const delta = caretCenterInViewport - desiredCenter;
            if (Math.abs(delta) < 3) return;
            targetTop = Math.max(0, scrollDOM.scrollTop + delta);
          }
        } catch {
          targetTop = null;
        }

        // Fallback if coordsAtPos is unavailable (e.g. offscreen or headless)
        if (targetTop === null) {
          try {
            const block = view.lineBlockAt(head);
            const fallback = Math.max(
              0,
              block.top + block.height / 2 - scrollDOM.clientHeight * 0.5
            );
            if (Math.abs(scrollDOM.scrollTop - fallback) < 3) return;
            targetTop = fallback;
          } catch {
            return;
          }
        }

        if (smooth && typeof scrollDOM.scrollTo === 'function') {
          scrollDOM.scrollTo({
            top: targetTop,
            behavior: 'smooth',
          });
        } else {
          scrollDOM.scrollTop = targetTop;
        }
      }

      private scheduleCenter(view: EditorView, smooth: boolean, waitTwoFrames: boolean): void {
        if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        if (this.secondRafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(this.secondRafId);
          this.secondRafId = null;
        }
        if (typeof requestAnimationFrame !== 'function') return;

        this.rafId = requestAnimationFrame(() => {
          this.rafId = null;
          if (waitTwoFrames) {
            this.secondRafId = requestAnimationFrame(() => {
              this.secondRafId = null;
              this.centerNow(view, smooth);
            });
          } else {
            this.centerNow(view, smooth);
          }
        });
      }

      destroy(): void {
        if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        if (this.secondRafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(this.secondRafId);
          this.secondRafId = null;
        }
      }
    }
  );

  return [
    plugin,
    EditorView.editorAttributes.of({ class: 'cm-typewriter-mode' }),
    EditorView.baseTheme({
      '&.cm-typewriter-mode .cm-content': {
        paddingTop: '46vh',
        paddingBottom: '50vh',
      },
    }),
  ];
}
