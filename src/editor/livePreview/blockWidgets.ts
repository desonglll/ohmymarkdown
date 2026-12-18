import {
  EditorSelection,
  EditorState,
  RangeSet,
  RangeValue,
  StateEffect,
  StateField,
  type ChangeSpec,
  type Extension,
  type Range,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view';
import DOMPurify from 'dompurify';
import katex from 'katex';
import type { OutlineItem, TyporaTheme } from '@/types';
import {
  getCachedDirectOssUrl,
  isOssMediaUrl,
  resolveDirectOssUrl,
} from '../../utils/mediaUpload';
import { findNotesCommentRange } from '../notes/noteStore';
import {
  extractOutline,
  scanDocumentStructure,
  type DocumentStructure,
  type FrontmatterBlock,
} from './documentAnalysis';
import {
  caretIntersectsRange,
  caretOrInnerSelectionIntersectsBlock,
  livePreviewOptionsFacet,
  selectionIntersectsLines,
} from './livePreviewConfig';
import {
  addTableColumn,
  addTableRow,
  parseMarkdownTables,
  removeTableColumn,
  removeTableRow,
  renderTableCellInlineHtml,
  serializeMarkdownTable,
  setTableColumnAlignment,
  updateTableCell,
  type ParsedTable,
  type TableAlignment,
} from './tableParser';
import {
  createRawCodeBlockEditLineField,
  editRawCodeBlockLineEffect,
  VsCodeBlockWidget,
} from '@/features/codeblock/VsCodeBlockWidget';
import {
  editRawWhiteboardLineEffect,
  findStandaloneWhiteboardBlocks,
  InlineWhiteboardBlockWidget,
  rawWhiteboardEditLineField,
} from '@/features/whiteboard/InlineWhiteboardWidget';
import { findStandalonePptxBlocks } from '@/features/pptx/pptxEmbed';
import {
  InlinePptxBlockWidget,
  rawPptxEditLineField,
  setRawPptxEditLineEffect,
} from '@/features/pptx/InlinePptxWidget';
import { findStandaloneOfficeBlocks } from '@/features/office/officeEmbed';
import {
  InlineOfficeBlockWidget,
  rawOfficeEditLineField,
  setRawOfficeEditLineEffect,
} from '@/features/office/InlineOfficeWidget';
import { findStandalonePdfBlocks } from '@/features/pdf/pdfEmbed';
import {
  InlinePdfBlockWidget,
  rawPdfEditLineField,
  setRawPdfEditLineEffect,
} from '@/features/pdf/InlinePdfWidget';
import { findStandaloneLinkCardBlocks } from '@/features/linkCard/linkCardModel';
import {
  InlineLinkCardWidget,
  rawLinkCardEditLineField,
  setRawLinkCardEditLineEffect,
} from '@/features/linkCard/InlineLinkCardWidget';

// ---------------------------------------------------------------------------
// Cached Document Structure & Editable Body Bounds (Metadata Protection)
// ---------------------------------------------------------------------------

export interface CachedDocumentStructure {
  docText: string;
  structure: DocumentStructure | null;
  tables: ParsedTable[];
}

function computeCachedDocumentStructure(docText: string): CachedDocumentStructure {
  if (!docText) {
    return { docText: '', structure: null, tables: [] };
  }
  const structure = scanDocumentStructure(docText);
  const tables = parseMarkdownTables(docText, structure);
  return { docText, structure, tables };
}

/**
 * Caches `doc.toString()`, `scanDocumentStructure`, and `parseMarkdownTables`
 * so cursor movement and viewport updates never re-scan the entire document.
 */
export const documentStructureField = StateField.define<CachedDocumentStructure>({
  create(state) {
    return computeCachedDocumentStructure(state.doc.toString());
  },
  update(value, tr) {
    if (tr.docChanged) {
      return computeCachedDocumentStructure(tr.state.doc.toString());
    }
    return value;
  },
});

/**
 * Computes the visible, editable body bounds `{ from, to }` in Live Preview mode,
 * excluding hidden YAML frontmatter at document start and any trailing
 * `<!-- typomark:notes ... -->` metadata block at document end.
 */
export function getEditableBodyBounds(
  docText: string,
  precomputedStructure?: DocumentStructure | null
): { from: number; to: number } {
  if (!docText) return { from: 0, to: 0 };

  const structure =
    precomputedStructure !== undefined
      ? precomputedStructure
      : scanDocumentStructure(docText);

  let from = 0;
  if (structure?.frontmatter) {
    from = structure.frontmatter.to;
    if (docText[from] === '\r' && docText[from + 1] === '\n') {
      from += 2;
    } else if (docText[from] === '\n') {
      from += 1;
    }
    from = Math.min(from, docText.length);
  }

  let to = docText.length;
  const commentRange = findNotesCommentRange(docText);
  if (commentRange) {
    to = commentRange.from;
    if (to >= from + 4 && docText.slice(to - 4, to) === '\r\n\r\n') {
      to -= 4;
    } else if (to >= from + 2 && docText.slice(to - 2, to) === '\n\n') {
      to -= 2;
    } else if (to >= from + 2 && docText.slice(to - 2, to) === '\r\n') {
      to -= 2;
    } else if (to >= from + 1 && docText[to - 1] === '\n') {
      to -= 1;
    }
  }

  if (to < from) {
    to = from;
  }

  return { from, to };
}

class AtomicMetadataRange extends RangeValue {}
const ATOMIC_METADATA_VALUE = new AtomicMetadataRange();

/**
 * Marks hidden YAML frontmatter `[0, bodyBounds.from]` as an atomic cursor range
 * in Live Preview so arrow keys and cursor movement skip cleanly past it.
 */
export const frontmatterAtomicRanges: Extension = EditorView.atomicRanges.of(
  (view) => {
    const cached = view.state.field(documentStructureField, false);
    const docText = cached ? cached.docText : view.state.doc.toString();
    const bounds = getEditableBodyBounds(
      docText,
      cached ? cached.structure : undefined
    );
    if (bounds.from > 0) {
      return RangeSet.of([ATOMIC_METADATA_VALUE.range(0, bounds.from)]);
    }
    return RangeSet.empty;
  }
);

/**
 * Gentle transaction filter for Live Preview that protects hidden YAML frontmatter
 * and trailing `<!-- typomark:notes ... -->` blocks from accidental user deletion
 * or cursor entry while allowing all programmatic updates (FrontmatterPanel, noteStore,
 * Prettier format, remote sync, document switch) through untouched.
 */
export const livePreviewMetadataGuard: Extension =
  EditorState.transactionFilter.of((tr) => {
    const isDelete = tr.isUserEvent('delete');
    const isInput = tr.isUserEvent('input');
    const isSelectOrMove =
      tr.isUserEvent('select') || tr.isUserEvent('move');

    if (!isDelete && !isInput && !isSelectOrMove) {
      return tr;
    }

    const cached = tr.startState.field(documentStructureField, false);
    const docText = cached ? cached.docText : tr.startState.doc.toString();
    const bounds = getEditableBodyBounds(
      docText,
      cached ? cached.structure : undefined
    );
    const docLen = tr.startState.doc.length;

    const hasHiddenFrontmatter = bounds.from > 0;
    const hasHiddenNotes = bounds.to < docLen;
    if (!hasHiddenFrontmatter && !hasHiddenNotes) {
      return tr;
    }

    // 1. Protect hidden metadata from user-initiated deletions / edits
    if (tr.docChanged && (isDelete || isInput)) {
      let touchedHidden = false;
      const clampedChanges: ChangeSpec[] = [];

      tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        const overlapsFm =
          hasHiddenFrontmatter &&
          (fromA < bounds.from || toA < bounds.from);
        const overlapsNotes =
          hasHiddenNotes &&
          (fromA > bounds.to || toA > bounds.to);

        if (overlapsFm || overlapsNotes) {
          touchedHidden = true;
          const clampedFrom = Math.max(bounds.from, Math.min(fromA, bounds.to));
          const clampedTo = Math.max(bounds.from, Math.min(toA, bounds.to));
          const insertText = inserted.toString();
          if (clampedFrom < clampedTo || insertText.length > 0) {
            clampedChanges.push({
              from: clampedFrom,
              to: clampedTo,
              insert: insertText,
            });
          }
        } else {
          clampedChanges.push({
            from: fromA,
            to: toA,
            insert: inserted.toString(),
          });
        }
      });

      if (!touchedHidden) {
        return tr;
      }

      if (clampedChanges.length === 0) {
        // Pure deletion into hidden frontmatter or hidden notes -> cancel cleanly
        return [];
      }

      const nextChangeSet = tr.startState.changes(clampedChanges);
      const nextRanges = tr.startState.selection.ranges.map((r) => {
        const clampedAnchor = Math.max(bounds.from, Math.min(r.anchor, bounds.to));
        const clampedHead = Math.max(bounds.from, Math.min(r.head, bounds.to));
        const mappedAnchor = nextChangeSet.mapPos(clampedAnchor, 1);
        const mappedHead = nextChangeSet.mapPos(clampedHead, 1);
        return EditorSelection.range(mappedAnchor, mappedHead);
      });

      return {
        changes: clampedChanges,
        selection: EditorSelection.create(
          nextRanges,
          tr.startState.selection.mainIndex
        ),
        effects: tr.effects,
        scrollIntoView: tr.scrollIntoView,
      };
    }

    // 2. Keep user cursor/selection movement cleanly inside visible editable body
    if (!tr.docChanged && isSelectOrMove && tr.selection && bounds.from <= bounds.to) {
      let needsClamp = false;
      const clampedRanges = tr.selection.ranges.map((r) => {
        const nextAnchor = Math.max(bounds.from, Math.min(r.anchor, bounds.to));
        const nextHead = Math.max(bounds.from, Math.min(r.head, bounds.to));
        if (nextAnchor !== r.anchor || nextHead !== r.head) {
          needsClamp = true;
        }
        return EditorSelection.range(nextAnchor, nextHead);
      });

      if (needsClamp) {
        return {
          selection: EditorSelection.create(
            clampedRanges,
            tr.selection.mainIndex
          ),
          effects: tr.effects,
          scrollIntoView: tr.scrollIntoView,
        };
      }
    }

    return tr;
  });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const editRawTableLineEffect = StateEffect.define<number | null>();

export const rawTableEditLineField = StateField.define<number | null>({
  create() {
    return null;
  },
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(editRawTableLineEffect)) return e.value;
    }
    if (value !== null && (tr.selection || tr.docChanged)) {
      const cached = tr.state.field(documentStructureField, false);
      const tables = cached
        ? cached.tables
        : parseMarkdownTables(tr.state.doc.toString());
      const matching = tables.find(
        (t) => value >= t.startLine && value <= t.endLine
      );
      if (!matching || !selectionIntersectsLines(tr.state, matching.startLine, matching.endLine)) {
        return null;
      }
      return matching.startLine;
    }
    return value;
  },
});

export const rawCodeBlockEditLineField = createRawCodeBlockEditLineField(
  (state) => state.field(documentStructureField, false)?.structure ?? null,
  selectionIntersectsLines
);

function placeCursorAndFocus(view: EditorView, pos: number): void {
  const safePos = Math.max(0, Math.min(pos, view.state.doc.length));
  view.dispatch({
    selection: { anchor: safePos },
    scrollIntoView: true,
  });
  view.focus();
}

/**
 * Wraps a bordered `block: true` widget in a zero-margin outer shell that provides
 * vertical breathing room via CSS padding instead of margin.
 *
 * CodeMirror 6's `DocView.measureVisibleLineHeights` measures direct children of
 * `.cm-content` via `getBoundingClientRect().height`, which excludes CSS margins.
 * Keeping margin=0 on every direct child of `.cm-content` guarantees 0px click-to-caret drift.
 */
function wrapBlockShell(inner: HTMLElement, extraClass = ''): HTMLElement {
  const shell = document.createElement('div');
  shell.className = extraClass
    ? `cm-md-block-shell ${extraClass}`
    : 'cm-md-block-shell';
  shell.appendChild(inner);
  return shell;
}

// ---------------------------------------------------------------------------
// 0. Default Read-Only Document H1 Title (auto-derived from Markdown filename)
// ---------------------------------------------------------------------------

export function formatDocumentDisplayTitle(rawTitle: string): string {
  const cleaned = rawTitle.trim().replace(/\.(md|markdown)$/i, '').trim();
  return cleaned;
}

class DocumentTitleWidget extends WidgetType {
  constructor(
    private readonly titleText: string,
    private readonly bodyStartPos: number,
    private readonly onRename?: (nextTitle: string) => void
  ) {
    super();
  }

  eq(other: DocumentTitleWidget): boolean {
    return (
      other.titleText === this.titleText &&
      other.bodyStartPos === this.bodyStartPos &&
      Boolean(other.onRename) === Boolean(this.onRename)
    );
  }

  private resizeTextarea(el: HTMLTextAreaElement): void {
    el.style.height = 'auto';
    if (el.scrollHeight > 0) {
      el.style.height = `${el.scrollHeight}px`;
    }
  }

  updateDOM(dom: HTMLElement): boolean {
    const input = dom.querySelector('textarea.cm-md-doc-title-input') as HTMLTextAreaElement | null;
    if (!input) return false;
    input.dataset.committedTitle = this.titleText;
    input.dataset.bodyStartPos = String(this.bodyStartPos);
    // Update displayed title when changed externally (e.g. from Sidebar or MenuBar),
    // without interrupting the user if they are currently typing inside the title.
    if (document.activeElement !== input && input.value !== this.titleText) {
      input.value = this.titleText;
      this.resizeTextarea(input);
    }
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    const header = document.createElement('header');
    header.className = 'cm-md-doc-title';
    header.setAttribute('contenteditable', 'false');
    header.setAttribute('data-doc-title', 'true');

    if (!this.onRename) {
      const h1 = document.createElement('h1');
      h1.className = 'cm-md-doc-title-heading';
      h1.textContent = this.titleText;
      header.appendChild(h1);
      return header;
    }

    const input = document.createElement('textarea');
    input.className = 'cm-md-doc-title-heading cm-md-doc-title-input';
    input.rows = 1;
    input.value = this.titleText;
    input.placeholder = '无标题文档';
    input.spellcheck = false;
    input.setAttribute('aria-label', '文档一级标题（编辑后自动同步文件名）');
    input.title = '点击直接编辑标题（编辑后自动同步文件名）';

    input.dataset.committedTitle = this.titleText;
    input.dataset.bodyStartPos = String(this.bodyStartPos);
    let isComposing = false;

    const syncHeight = () => this.resizeTextarea(input);
    const focusBodyStart = () => {
      const startPos = Number(input.dataset.bodyStartPos ?? this.bodyStartPos) || 0;
      const targetPos = Math.max(0, Math.min(startPos, view.state.doc.length));
      placeCursorAndFocus(view, targetPos);
    };

    const commitTitle = () => {
      const currentCommitted = input.dataset.committedTitle ?? this.titleText;
      const cleaned = input.value.replace(/[\r\n]+/g, ' ').trim();
      if (!cleaned) {
        input.value = currentCommitted;
        syncHeight();
        return;
      }
      if (cleaned !== input.value) {
        input.value = cleaned;
        syncHeight();
      }
      if (cleaned !== currentCommitted) {
        input.dataset.committedTitle = cleaned;
        this.onRename?.(cleaned);
      }
    };

    input.addEventListener('compositionstart', (e) => {
      isComposing = true;
      e.stopPropagation();
    });
    input.addEventListener('compositionend', (e) => {
      isComposing = false;
      e.stopPropagation();
      syncHeight();
    });
    input.addEventListener('input', (e) => {
      e.stopPropagation();
      // Strip accidental newlines from paste while preserving IME composition
      if (!isComposing && /[\r\n]/.test(input.value)) {
        const pos = input.selectionStart ?? input.value.length;
        input.value = input.value.replace(/[\r\n]+/g, ' ');
        input.setSelectionRange(Math.min(pos, input.value.length), Math.min(pos, input.value.length));
      }
      syncHeight();
    });
    input.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (isComposing || e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        commitTitle();
        input.blur();
        focusBodyStart();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        input.value = input.dataset.committedTitle ?? this.titleText;
        syncHeight();
        input.blur();
        focusBodyStart();
      } else if (
        e.key === 'ArrowDown' &&
        (input.selectionStart ?? 0) === input.value.length &&
        (input.selectionEnd ?? 0) === input.value.length
      ) {
        e.preventDefault();
        commitTitle();
        input.blur();
        focusBodyStart();
      }
    });
    input.addEventListener('blur', () => {
      commitTitle();
    });

    header.appendChild(input);
    requestAnimationFrame(syncHeight);
    return header;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

// ---------------------------------------------------------------------------
// 1. YAML Frontmatter Widget (Collapsed cleanly in Live Preview; edited via FrontmatterPanel)
// ---------------------------------------------------------------------------

class HiddenFrontmatterWidget extends WidgetType {
  constructor(private readonly fm: FrontmatterBlock) {
    super();
  }

  eq(other: HiddenFrontmatterWidget): boolean {
    return (
      other.fm.from === this.fm.from &&
      other.fm.to === this.fm.to &&
      other.fm.rawYaml === this.fm.rawYaml
    );
  }

  toDOM(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'cm-md-frontmatter-hidden';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

// ---------------------------------------------------------------------------
// 2. Interactive Typora Table Widget
// ---------------------------------------------------------------------------

interface PendingTableCellFocus {
  tableFrom: number;
  row: number; // -1 for header, 0..N-1 for body
  col: number;
}

let pendingTableCellFocus: PendingTableCellFocus | null = null;

class InteractiveTableWidget extends WidgetType {
  private readonly signature: string;

  constructor(private readonly table: ParsedTable) {
    super();
    this.signature = JSON.stringify([
      table.from,
      table.to,
      table.headers,
      table.alignments,
      table.rows,
    ]);
  }

  eq(other: InteractiveTableWidget): boolean {
    return other.signature === this.signature;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'cm-md-table-widget';
    wrapper.addEventListener('mousedown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, button')) return;
      // Keep clicks on table padding/borders from dropping a CM6 caret inside the table lines
      e.stopPropagation();
    });

    let activeCol = 0;
    let activeRow = 0;

    // --- Hover Toolbar ---
    const toolbar = document.createElement('div');
    toolbar.className = 'cm-md-table-toolbar';

    const alignGroup = document.createElement('div');
    alignGroup.className = 'cm-md-table-toolbar-group';

    const makeBtn = (
      label: string,
      title: string,
      onClick: () => void,
      extraClass = ''
    ): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cm-md-table-btn${extraClass ? ` ${extraClass}` : ''}`;
      btn.textContent = label;
      btn.title = title;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      });
      return btn;
    };

    const commitTableChange = (
      updated: ParsedTable,
      nextFocus?: { row: number; col: number }
    ): void => {
      const markdown = serializeMarkdownTable(updated);
      if (nextFocus) {
        pendingTableCellFocus = {
          tableFrom: this.table.from,
          row: nextFocus.row,
          col: nextFocus.col,
        };
      }
      view.dispatch({
        changes: {
          from: this.table.from,
          to: this.table.to,
          insert: markdown,
        },
      });
    };

    const alignLeftBtn = makeBtn('◧', 'Align Left', () => {
      commitTableChange(setTableColumnAlignment(this.table, activeCol, 'left'));
    });
    const alignCenterBtn = makeBtn('◫', 'Align Center', () => {
      commitTableChange(setTableColumnAlignment(this.table, activeCol, 'center'));
    });
    const alignRightBtn = makeBtn('◨', 'Align Right', () => {
      commitTableChange(setTableColumnAlignment(this.table, activeCol, 'right'));
    });

    const syncAlignHighlight = (): void => {
      const cur: TableAlignment = this.table.alignments[activeCol] ?? null;
      alignLeftBtn.classList.toggle('is-active', cur === 'left');
      alignCenterBtn.classList.toggle('is-active', cur === 'center');
      alignRightBtn.classList.toggle('is-active', cur === 'right');
    };
    syncAlignHighlight();

    alignGroup.append(alignLeftBtn, alignCenterBtn, alignRightBtn);

    const structureGroup = document.createElement('div');
    structureGroup.className = 'cm-md-table-toolbar-group';

    const addRowBtn = makeBtn('+Row', 'Add Row Below', () => {
      const targetRow = activeRow >= 0 ? activeRow : this.table.rows.length - 1;
      const updated = addTableRow(this.table, targetRow);
      commitTableChange(updated, {
        row: Math.min(targetRow + 1, updated.rows.length - 1),
        col: activeCol,
      });
    });

    const delRowBtn = makeBtn('-Row', 'Delete Row', () => {
      if (this.table.rows.length <= 1) return;
      const targetRow = activeRow >= 0 ? activeRow : this.table.rows.length - 1;
      commitTableChange(removeTableRow(this.table, targetRow));
    });
    if (this.table.rows.length <= 1) delRowBtn.disabled = true;

    const addColBtn = makeBtn('+Col', 'Add Column Right', () => {
      const updated = addTableColumn(this.table, activeCol);
      commitTableChange(updated, {
        row: -1,
        col: Math.min(activeCol + 1, updated.headers.length - 1),
      });
    });

    const delColBtn = makeBtn('-Col', 'Delete Column', () => {
      if (this.table.headers.length <= 1) return;
      commitTableChange(removeTableColumn(this.table, activeCol));
    });
    if (this.table.headers.length <= 1) delColBtn.disabled = true;

    const sourceBtn = makeBtn(
      '</>',
      'Edit Raw Markdown Source',
      () => {
        pendingTableCellFocus = null;
        const safePos = Math.max(0, Math.min(this.table.from, view.state.doc.length));
        view.dispatch({
          selection: { anchor: safePos },
          effects: [
            editRawTableLineEffect.of(this.table.startLine),
            EditorView.scrollIntoView(safePos),
          ],
        });
        view.focus();
      },
      'cm-md-table-source-btn'
    );

    structureGroup.append(addRowBtn, delRowBtn, addColBtn, delColBtn, sourceBtn);
    toolbar.append(alignGroup, structureGroup);
    wrapper.appendChild(toolbar);

    // --- Scroll Container & HTML Table ---
    const scrollWrap = document.createElement('div');
    scrollWrap.className = 'cm-md-table-scroll';

    const tableEl = document.createElement('table');
    tableEl.className = 'cm-md-table';

    const cellElements = new Map<string, HTMLTableCellElement>();
    const cellKey = (r: number, c: number): string => `${r}:${c}`;

    const startEditingCell = (
      cellEl: HTMLTableCellElement,
      rowIdx: number,
      colIdx: number
    ): void => {
      if (cellEl.dataset.editing === 'true') return;
      cellEl.dataset.editing = 'true';
      activeRow = rowIdx;
      activeCol = colIdx;
      syncAlignHighlight();

      const rawValue =
        rowIdx === -1
          ? this.table.headers[colIdx] ?? ''
          : this.table.rows[rowIdx]?.[colIdx] ?? '';

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'cm-md-table-cell-input';
      input.value = rawValue;

      const align = this.table.alignments[colIdx];
      if (align) input.style.textAlign = align;

      cellEl.innerHTML = '';
      cellEl.appendChild(input);

      let finished = false;

      const restoreDisplay = (val: string): void => {
        cellEl.dataset.editing = 'false';
        cellEl.innerHTML = renderTableCellInlineHtml(val) || '&nbsp;';
      };

      const commit = (nextMove?: 'next' | 'prev' | 'down' | 'none'): void => {
        if (finished) return;
        finished = true;
        const newVal = input.value;
        const colCount = this.table.headers.length;
        const rowCount = this.table.rows.length;

        let target: { row: number; col: number } | undefined;
        let updated = this.table;
        const changed = newVal !== rawValue;

        if (changed) {
          updated = updateTableCell(updated, rowIdx, colIdx, newVal);
        }

        if (nextMove === 'next') {
          if (colIdx + 1 < colCount) {
            target = { row: rowIdx, col: colIdx + 1 };
          } else if (rowIdx + 1 < rowCount) {
            target = { row: rowIdx + 1, col: 0 };
          } else {
            // Tab on very last cell adds a new row (authentic Typora behavior!)
            updated = addTableRow(updated, rowCount - 1);
            target = { row: rowCount, col: 0 };
            commitTableChange(updated, target);
            return;
          }
        } else if (nextMove === 'prev') {
          if (colIdx - 1 >= 0) {
            target = { row: rowIdx, col: colIdx - 1 };
          } else if (rowIdx > -1) {
            target = { row: rowIdx - 1, col: colCount - 1 };
          }
        } else if (nextMove === 'down') {
          if (rowIdx + 1 < rowCount) {
            target = { row: rowIdx + 1, col: colIdx };
          }
        }

        if (changed) {
          commitTableChange(updated, target);
        } else {
          restoreDisplay(rawValue);
          if (target) {
            const nextEl = cellElements.get(cellKey(target.row, target.col));
            if (nextEl) {
              startEditingCell(nextEl, target.row, target.col);
            }
          }
        }
      };

      input.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        e.stopPropagation();
        if (e.key === 'Tab') {
          e.preventDefault();
          commit(e.shiftKey ? 'prev' : 'next');
        } else if (e.key === 'Enter') {
          e.preventDefault();
          commit('down');
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finished = true;
          pendingTableCellFocus = null;
          restoreDisplay(rawValue);
        }
      });

      input.addEventListener('blur', () => {
        if (!finished) {
          commit('none');
        }
      });

      input.addEventListener('mousedown', (e) => {
        e.stopPropagation();
      });

      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
    };

    const populateCell = (
      cellEl: HTMLTableCellElement,
      rawValue: string,
      rowIdx: number,
      colIdx: number
    ): void => {
      const align = this.table.alignments[colIdx];
      if (align) {
        cellEl.style.textAlign = align;
      }
      cellEl.innerHTML = renderTableCellInlineHtml(rawValue) || '&nbsp;';
      cellElements.set(cellKey(rowIdx, colIdx), cellEl);

      cellEl.addEventListener('mousedown', (e) => {
        // Allow Ctrl/Cmd+Click on links inside table cells to open normally
        const target = e.target as HTMLElement | null;
        if (target?.closest('a') && (e.metaKey || e.ctrlKey)) {
          e.stopPropagation();
          return;
        }
        e.stopPropagation();
        activeRow = rowIdx;
        activeCol = colIdx;
        syncAlignHighlight();
      });

      cellEl.addEventListener('click', (e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('a') && (e.metaKey || e.ctrlKey)) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        startEditingCell(cellEl, rowIdx, colIdx);
      });
    };

    // Header row
    const thead = document.createElement('thead');
    const headTr = document.createElement('tr');
    this.table.headers.forEach((headerText, colIdx) => {
      const th = document.createElement('th');
      populateCell(th, headerText, -1, colIdx);
      headTr.appendChild(th);
    });
    thead.appendChild(headTr);
    tableEl.appendChild(thead);

    // Body rows
    const tbody = document.createElement('tbody');
    this.table.rows.forEach((rowCells, rowIdx) => {
      const tr = document.createElement('tr');
      rowCells.forEach((cellText, colIdx) => {
        const td = document.createElement('td');
        populateCell(td, cellText, rowIdx, colIdx);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tableEl.appendChild(tbody);

    scrollWrap.appendChild(tableEl);
    wrapper.appendChild(scrollWrap);

    // Restore queued cell focus after Tab/Enter/+Row/+Col mutation
    if (
      pendingTableCellFocus &&
      pendingTableCellFocus.tableFrom === this.table.from
    ) {
      const target = pendingTableCellFocus;
      pendingTableCellFocus = null;
      const targetEl = cellElements.get(cellKey(target.row, target.col));
      if (targetEl) {
        requestAnimationFrame(() => {
          startEditingCell(targetEl, target.row, target.col);
        });
      }
    }

    return wrapper;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

// ---------------------------------------------------------------------------
// 3. Display Math Block Widget (KaTeX + Live Preview)
// ---------------------------------------------------------------------------

class MathBlockWidget extends WidgetType {
  constructor(
    private readonly tex: string,
    private readonly blockFrom: number,
    private readonly isLivePreview: boolean
  ) {
    super();
  }

  eq(other: MathBlockWidget): boolean {
    return (
      other.tex === this.tex &&
      other.blockFrom === this.blockFrom &&
      other.isLivePreview === this.isLivePreview
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const container = document.createElement('div');
    container.className = this.isLivePreview
      ? 'cm-md-math-block cm-md-math-live-preview'
      : 'cm-md-math-block';

    if (this.isLivePreview) {
      const label = document.createElement('div');
      label.className = 'cm-md-live-preview-label';
      label.textContent = 'Math Preview';
      container.appendChild(label);
    }

    const body = document.createElement('div');
    body.className = 'cm-md-math-block-content';

    if (!this.tex.trim()) {
      body.textContent = 'Empty math block';
      body.classList.add('cm-md-math-empty');
    } else {
      try {
        body.innerHTML = katex.renderToString(this.tex, {
          displayMode: true,
          throwOnError: false,
          trust: false,
        });
      } catch (err) {
        body.classList.add('cm-md-math-error');
        body.textContent =
          err instanceof Error ? err.message : 'Invalid LaTeX expression';
      }
    }

    container.appendChild(body);

    if (!this.isLivePreview) {
      container.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        // Move cursor into the block to reveal raw LaTeX
        const target = Math.min(this.blockFrom + 3, view.state.doc.length);
        placeCursorAndFocus(view, target);
      });
    }

    return wrapBlockShell(
      container,
      this.isLivePreview ? 'cm-md-block-shell-compact' : ''
    );
  }

  ignoreEvent(): boolean {
    return true;
  }
}

// ---------------------------------------------------------------------------
// 4. Mermaid Diagram Widget (Lazy Init + Theme-Aware SVG Cache)
// ---------------------------------------------------------------------------

const mermaidSvgCache = new Map<string, string>();
let mermaidModulePromise: Promise<typeof import('mermaid').default> | null =
  null;
let lastMermaidTheme: string | null = null;
let mermaidRenderSeq = 0;

function getMermaidThemeName(theme: TyporaTheme): 'dark' | 'default' {
  return theme === 'night' ? 'dark' : 'default';
}

async function renderMermaidSvg(
  code: string,
  theme: TyporaTheme
): Promise<{ svg?: string; error?: string }> {
  const mermaidTheme = getMermaidThemeName(theme);
  const cacheKey = `${mermaidTheme}::${code}`;
  const cached = mermaidSvgCache.get(cacheKey);
  if (cached) {
    return { svg: cached };
  }

  try {
    if (!mermaidModulePromise) {
      mermaidModulePromise = import('mermaid').then((m) => m.default);
    }
    const mermaid = await mermaidModulePromise;

    if (lastMermaidTheme !== mermaidTheme) {
      mermaid.initialize({
        startOnLoad: false,
        theme: mermaidTheme,
        securityLevel: 'strict',
        fontFamily: 'inherit',
        suppressErrorRendering: true,
      });
      lastMermaidTheme = mermaidTheme;
    }

    mermaidRenderSeq += 1;
    const renderId = `typomark-mermaid-${mermaidRenderSeq}`;
    const result = await mermaid.render(renderId, code);

    // Clean up any temporary element Mermaid may have attached to body
    if (typeof document !== 'undefined') {
      const stray = document.getElementById(`d${renderId}`);
      stray?.remove();
    }

    // Keep cache bounded
    if (mermaidSvgCache.size > 120) {
      const firstKey = mermaidSvgCache.keys().next().value;
      if (firstKey !== undefined) mermaidSvgCache.delete(firstKey);
    }
    mermaidSvgCache.set(cacheKey, result.svg);
    return { svg: result.svg };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Invalid Mermaid diagram syntax';
    return { error: message };
  }
}

class MermaidDiagramWidget extends WidgetType {
  constructor(
    private readonly code: string,
    private readonly blockFrom: number,
    private readonly theme: TyporaTheme,
    private readonly isLivePreview: boolean
  ) {
    super();
  }

  eq(other: MermaidDiagramWidget): boolean {
    return (
      other.code === this.code &&
      other.theme === this.theme &&
      other.blockFrom === this.blockFrom &&
      other.isLivePreview === this.isLivePreview
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const container = document.createElement('div');
    container.className = this.isLivePreview
      ? 'cm-md-mermaid-widget cm-md-mermaid-live-preview'
      : 'cm-md-mermaid-widget';

    if (!this.isLivePreview) {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'cm-md-widget-edit-btn';
      editBtn.textContent = 'Edit';
      editBtn.title = 'Edit Mermaid diagram';
      editBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        placeCursorAndFocus(view, this.blockFrom);
      });
      container.appendChild(editBtn);

      container.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const doc = view.state.doc;
        const startLine = doc.lineAt(this.blockFrom).number;
        const targetLine = Math.min(startLine + 1, doc.lines);
        placeCursorAndFocus(view, doc.line(targetLine).from);
      });
    } else {
      const label = document.createElement('div');
      label.className = 'cm-md-live-preview-label';
      label.textContent = 'Mermaid Preview';
      container.appendChild(label);
    }

    const stage = document.createElement('div');
    stage.className = 'cm-md-mermaid-stage';
    container.appendChild(stage);

    const trimmed = this.code.trim();
    const shellExtra = this.isLivePreview ? 'cm-md-block-shell-compact' : '';
    if (!trimmed) {
      stage.className = 'cm-md-mermaid-empty';
      stage.textContent = 'Empty Mermaid diagram';
      return wrapBlockShell(container, shellExtra);
    }

    const mermaidTheme = getMermaidThemeName(this.theme);
    const cacheKey = `${mermaidTheme}::${trimmed}`;
    const cached = mermaidSvgCache.get(cacheKey);
    if (cached) {
      stage.innerHTML = cached;
      return wrapBlockShell(container, shellExtra);
    }

    stage.textContent = 'Rendering diagram…';
    stage.classList.add('cm-md-mermaid-loading');

    void renderMermaidSvg(trimmed, this.theme).then(({ svg, error }) => {
      if (!stage.isConnected && !container.isConnected) {
        // Still update DOM in case CM6 attaches it synchronously right after
      }
      stage.classList.remove('cm-md-mermaid-loading');
      if (svg) {
        stage.innerHTML = svg;
      } else {
        stage.innerHTML = '';
        const errBox = document.createElement('div');
        errBox.className = 'cm-md-mermaid-error';
        const title = document.createElement('strong');
        title.textContent = 'Mermaid Syntax Error';
        const msg = document.createElement('pre');
        msg.textContent = error ?? 'Unable to render diagram.';
        errBox.append(title, msg);
        stage.appendChild(errBox);
      }
      // Inform CodeMirror immediately that this block widget changed height
      view.requestMeasure();
    });

    return wrapBlockShell(container, shellExtra);
  }

  ignoreEvent(): boolean {
    return true;
  }
}

// ---------------------------------------------------------------------------
// 5. Thematic Break (<hr />) Widget
// ---------------------------------------------------------------------------

class ThematicBreakWidget extends WidgetType {
  constructor(
    private readonly lineFrom: number,
    private readonly nextSlideNumber: number | null = null
  ) {
    super();
  }

  eq(other: ThematicBreakWidget): boolean {
    return (
      other.lineFrom === this.lineFrom &&
      other.nextSlideNumber === this.nextSlideNumber
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-md-hr-wrap';
    if (this.nextSlideNumber !== null) {
      wrap.classList.add('cm-md-hr-slide-break');
    }

    const hr = document.createElement('hr');
    hr.className = 'cm-md-hr';
    wrap.appendChild(hr);

    if (this.nextSlideNumber !== null) {
      const slideLineLeft = document.createElement('span');
      slideLineLeft.className = 'cm-md-slide-break-line';
      slideLineLeft.setAttribute('aria-hidden', 'true');

      const badge = document.createElement('span');
      badge.className = 'cm-md-slide-break-badge';
      badge.textContent = `SLIDE ${this.nextSlideNumber}`;
      badge.setAttribute('aria-hidden', 'true');

      const slideLineRight = document.createElement('span');
      slideLineRight.className = 'cm-md-slide-break-line';
      slideLineRight.setAttribute('aria-hidden', 'true');

      wrap.appendChild(slideLineLeft);
      wrap.appendChild(badge);
      wrap.appendChild(slideLineRight);
    }

    wrap.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      placeCursorAndFocus(view, this.lineFrom);
    });

    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

// ---------------------------------------------------------------------------
// 6. [TOC] Dynamic Table of Contents Widget
// ---------------------------------------------------------------------------

class TocWidget extends WidgetType {
  private readonly signature: string;

  constructor(
    private readonly items: OutlineItem[],
    private readonly lineFrom: number,
    private readonly onJumpToLine?: (line: number) => void
  ) {
    super();
    this.signature =
      `${lineFrom}:` +
      items.map((it) => `${it.level}:${it.line}:${it.text}`).join('|');
  }

  eq(other: TocWidget): boolean {
    return other.signature === this.signature;
  }

  toDOM(view: EditorView): HTMLElement {
    const nav = document.createElement('nav');
    nav.className = 'cm-md-toc-widget';
    nav.setAttribute('aria-label', 'Table of Contents');

    const header = document.createElement('div');
    header.className = 'cm-md-toc-header';

    const title = document.createElement('span');
    title.className = 'cm-md-toc-title';
    title.textContent = 'Table of Contents';
    header.appendChild(title);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm-md-widget-edit-btn';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      placeCursorAndFocus(view, this.lineFrom);
    });
    header.appendChild(editBtn);

    nav.appendChild(header);

    if (this.items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cm-md-toc-empty';
      empty.textContent = 'Add headings (#, ##, ###) to populate the Table of Contents.';
      nav.appendChild(empty);
      return wrapBlockShell(nav);
    }

    const minLevel = Math.min(...this.items.map((i) => i.level));
    const list = document.createElement('ul');
    list.className = 'cm-md-toc-list';

    for (const item of this.items) {
      const li = document.createElement('li');
      li.className = `cm-md-toc-item cm-md-toc-level-${item.level}`;
      li.style.paddingLeft = `${(item.level - minLevel) * 16}px`;

      const link = document.createElement('a');
      link.className = 'cm-md-toc-link';
      link.href = `#${item.id}`;
      link.textContent = item.text;
      link.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.onJumpToLine) {
          this.onJumpToLine(item.line);
        } else {
          const doc = view.state.doc;
          const clampedLine = Math.max(1, Math.min(item.line, doc.lines));
          const pos = doc.line(clampedLine).from;
          view.dispatch({
            selection: { anchor: pos },
            effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 48 }),
          });
          view.focus();
        }
      });

      li.appendChild(link);
      list.appendChild(li);
    }

    nav.appendChild(list);
    return wrapBlockShell(nav);
  }

  ignoreEvent(): boolean {
    return true;
  }
}

// ---------------------------------------------------------------------------
// 7. HTML Block Preview Widget (DOMPurify Sanitized)
// ---------------------------------------------------------------------------

/**
 * Renders Markdown syntax inside `<details><summary>...</summary>BODY</details>`
 * (CommonMark/GFM standard: ordered lists, unordered lists, paragraphs, bold,
 * italic, code, highlight, strike, links, emoji) cleanly into HTML before DOMPurify.
 */
function renderMarkdownBodyToHtml(rawBody: string): string {
  const trimmed = rawBody.trim();
  if (!trimmed) return '';
  // If body already consists of structured HTML block tags, leave it untouched
  if (/^<(?:p|ul|ol|div|table|pre|blockquote|h[1-6]|figure|section)\b/i.test(trimmed)) {
    return trimmed;
  }

  const lines = trimmed.split(/\r?\n/);
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Ordered list block
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        const text = lines[i].replace(/^\s*\d+[.)]\s+/, '');
        items.push(`<li>${renderTableCellInlineHtml(text)}</li>`);
        i += 1;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Unordered list block
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const text = lines[i].replace(/^\s*[-*+]\s+/, '');
        items.push(`<li>${renderTableCellInlineHtml(text)}</li>`);
        i += 1;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Paragraph lines until next blank line or list
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^\s*(?:\d+[.)]|[-*+])\s+/.test(lines[i])
    ) {
      paraLines.push(renderTableCellInlineHtml(lines[i].trim()));
      i += 1;
    }
    if (paraLines.length > 0) {
      out.push(`<p>${paraLines.join('<br>')}</p>`);
    }
  }

  return out.join('');
}

export function preprocessDetailsHtml(rawHtml: string): string {
  return rawHtml.replace(
    /(<details\b[^>]*>[\s\S]*?<summary\b[^>]*>[\s\S]*?<\/summary>)([\s\S]*?)(<\/details>)/gi,
    (_full, openAndSummary: string, body: string, closeTag: string) => {
      const renderedBody = renderMarkdownBodyToHtml(body);
      return `${openAndSummary}<div class="cm-md-details-body">${renderedBody}</div>${closeTag}`;
    }
  );
}

class HtmlBlockWidget extends WidgetType {
  constructor(
    private readonly html: string,
    private readonly blockFrom: number
  ) {
    super();
  }

  eq(other: HtmlBlockWidget): boolean {
    return other.html === this.html && other.blockFrom === this.blockFrom;
  }

  toDOM(view: EditorView): HTMLElement {
    const container = document.createElement('div');
    container.className = 'cm-md-html-widget';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm-md-widget-edit-btn';
    editBtn.textContent = '</>';
    editBtn.title = 'Edit raw HTML';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      placeCursorAndFocus(view, this.blockFrom);
    });
    container.appendChild(editBtn);

    const content = document.createElement('div');
    content.className = 'cm-md-html-content';
    const preparedHtml = preprocessDetailsHtml(this.html);
    if (DOMPurify && DOMPurify.isSupported) {
      content.innerHTML = DOMPurify.sanitize(preparedHtml, {
        ADD_TAGS: [
          'details',
          'summary',
          'figure',
          'figcaption',
          'video',
          'audio',
          'source',
          'mark',
          'kbd',
          'u',
        ],
        ADD_ATTR: [
          'open',
          'controls',
          'src',
          'type',
          'width',
          'height',
          'align',
          'colspan',
          'rowspan',
          'poster',
          'loop',
          'muted',
          'playsinline',
        ],
        FORBID_TAGS: [
          'style',
          'script',
          'iframe',
          'object',
          'embed',
          'form',
          'base',
          'meta',
        ],
        FORBID_ATTR: [
          'onerror',
          'onload',
          'onclick',
          'onmouseover',
          'onfocus',
          'onanimationstart',
        ],
      });
    } else {
      content.textContent = this.html;
    }
    container.appendChild(content);

    // Hydrate private OSS media URLs inside raw HTML blocks (e.g. `<img src="..." width="400">`)
    content.querySelectorAll('img[src], video[src], audio[src], source[src]').forEach((mediaEl) => {
      const rawSrc = mediaEl.getAttribute('src');
      if (!rawSrc || !isOssMediaUrl(rawSrc) || rawSrc.includes('Signature=')) return;
      const cached = getCachedDirectOssUrl(rawSrc);
      if (cached) {
        mediaEl.setAttribute('src', cached);
      } else {
        mediaEl.removeAttribute('src');
        void resolveDirectOssUrl(rawSrc).then((signed) => {
          mediaEl.setAttribute('src', signed);
          if (mediaEl.tagName === 'SOURCE' && mediaEl.parentElement instanceof HTMLMediaElement) {
            mediaEl.parentElement.load();
          }
          view.requestMeasure();
        });
      }
      if (mediaEl.tagName === 'IMG') {
        mediaEl.addEventListener('load', () => view.requestMeasure(), { once: true });
      }
    });

    // Re-measure CodeMirror's HeightMap whenever a <details> block expands or collapses
    content.querySelectorAll('details').forEach((detailsEl) => {
      detailsEl.addEventListener('toggle', () => {
        view.requestMeasure();
      });
    });

    // Double-click non-interactive area to edit raw HTML; single click on <summary>/<video>/<audio>/<a> works natively
    content.addEventListener('dblclick', (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('summary, a, video, audio, button, input')) return;
      e.preventDefault();
      e.stopPropagation();
      placeCursorAndFocus(view, this.blockFrom);
    });

    return wrapBlockShell(container);
  }

  ignoreEvent(): boolean {
    return true;
  }
}

// ---------------------------------------------------------------------------
// StateField builder (CRITICAL: block & multi-line replace MUST live in StateField)
// ---------------------------------------------------------------------------

function buildBlockDecorations(state: EditorState): DecorationSet {
  const cached = state.field(documentStructureField, false);
  const docText = cached ? cached.docText : state.doc.toString();
  const options = state.facet(livePreviewOptionsFacet);
  const decos: Range<Decoration>[] = [];
  const structure = cached
    ? cached.structure
    : docText
      ? scanDocumentStructure(docText)
      : null;

  // Compute first editable body offset (skipping hidden YAML frontmatter if present)
  const bodyStartPos = (() => {
    if (!structure?.frontmatter) return 0;
    const afterFm = structure.frontmatter.to;
    if (afterFm < docText.length && docText.charCodeAt(afterFm) === 10) {
      return afterFm + 1;
    }
    return afterFm;
  })();

  // 0. Inline-editable H1 Title synchronized bidirectionally with Markdown filename & frontmatter
  const displayTitle = formatDocumentDisplayTitle(options.documentTitle ?? '');
  if (displayTitle || options.onRenameDocumentTitle) {
    decos.push(
      Decoration.widget({
        widget: new DocumentTitleWidget(
          displayTitle,
          bodyStartPos,
          options.onRenameDocumentTitle
        ),
        block: true,
        side: -1,
      }).range(0)
    );
  }

  if (!docText || !structure) {
    return decos.length > 0 ? Decoration.set(decos, true) : Decoration.none;
  }

  const tables = cached ? cached.tables : parseMarkdownTables(docText, structure);
  const docLen = state.doc.length;

  const occupiedRanges: Array<{ from: number; to: number }> = [];
  const overlapsOccupied = (from: number, to: number): boolean =>
    occupiedRanges.some((r) => from <= r.to && to >= r.from);

  const pushReplace = (from: number, to: number, widget: WidgetType): void => {
    const safeFrom = Math.max(0, Math.min(from, docLen));
    const safeTo = Math.max(safeFrom, Math.min(to, docLen));
    if (overlapsOccupied(safeFrom, safeTo)) return;
    occupiedRanges.push({ from: safeFrom, to: safeTo });
    decos.push(
      Decoration.replace({
        widget,
        block: true,
      }).range(safeFrom, safeTo)
    );
  };

  // 1. YAML Frontmatter — visually edited in FrontmatterPanel above the editor,
  // so collapse ONLY the `--- ... ---` block itself in Live Preview, preserving the
  // leading blank line right below the default H1 title so content never hugs the title.
  if (structure.frontmatter) {
    const fm = structure.frontmatter;
    pushReplace(fm.from, fm.to, new HiddenFrontmatterWidget(fm));
  }

  // 2. GFM Tables — stay rendered as an interactive Typora table unless the user
  // explicitly clicked `</>` to inspect/edit raw Markdown pipes!
  const rawTableLine = state.field(rawTableEditLineField, false) ?? null;
  for (const table of tables) {
    const editingRawSource =
      rawTableLine !== null &&
      rawTableLine >= table.startLine &&
      rawTableLine <= table.endLine &&
      selectionIntersectsLines(state, table.startLine, table.endLine);
    if (!editingRawSource) {
      pushReplace(table.from, table.to, new InteractiveTableWidget(table));
    }
  }

  // 3. Display Math Blocks ($$ ... $$)
  for (const math of structure.mathBlocks) {
    const active = caretOrInnerSelectionIntersectsBlock(
      state,
      math.startLine,
      math.endLine,
      math.from,
      math.to
    );
    if (!active) {
      pushReplace(math.from, math.to, new MathBlockWidget(math.tex, math.from, false));
    } else {
      // Typora live preview box right below the closing $$
      const safeTo = Math.max(0, Math.min(math.to, docLen));
      decos.push(
        Decoration.widget({
          widget: new MathBlockWidget(math.tex, math.from, true),
          block: true,
          side: 1,
        }).range(safeTo)
      );
    }
  }

  // 4. Mermaid Diagrams (```mermaid ... ```) & VS Code IDE Fenced Code Blocks
  const rawCodeLine = state.field(rawCodeBlockEditLineField, false) ?? null;
  const lookupStructure = (st: EditorState) =>
    st.field(documentStructureField, false)?.structure ?? null;

  for (const codeBlock of structure.codeBlocks) {
    if (codeBlock.language === 'mermaid') {
      const active = caretOrInnerSelectionIntersectsBlock(
        state,
        codeBlock.startLine,
        codeBlock.endLine,
        codeBlock.from,
        codeBlock.to
      );
      if (!active && codeBlock.closed) {
        pushReplace(
          codeBlock.from,
          codeBlock.to,
          new MermaidDiagramWidget(codeBlock.code, codeBlock.from, options.theme, false)
        );
      } else {
        const safeTo = Math.max(0, Math.min(codeBlock.to, docLen));
        decos.push(
          Decoration.widget({
            widget: new MermaidDiagramWidget(
              codeBlock.code,
              codeBlock.from,
              options.theme,
              true
            ),
            block: true,
            side: 1,
          }).range(safeTo)
        );
      }
      continue;
    }

    // Closed non-mermaid fenced code blocks render as atomic VS Code IDE cards
    // (Shiki VS Code TextMate preview + click-to-edit real Monaco VS Code Editor)
    if (!codeBlock.closed) continue;
    const editingRawCode =
      rawCodeLine !== null &&
      rawCodeLine >= codeBlock.startLine &&
      rawCodeLine <= codeBlock.endLine &&
      selectionIntersectsLines(state, codeBlock.startLine, codeBlock.endLine);

    if (!editingRawCode) {
      pushReplace(
        codeBlock.from,
        codeBlock.to,
        new VsCodeBlockWidget(
          codeBlock,
          options.theme,
          options.showLineNumbersInCode,
          lookupStructure
        )
      );
    }
  }

  // 5. Thematic Breaks (---, ***, ___)
  // Compute exact 1-based next slide number for `---` breaks (rendered as clean
  // dashed `SLIDE N` page breaks when Split PPT Preview is open, and crisp GitHub
  // 3px divider bars in normal Markdown mode so they never collide with H2 hairlines).
  const firstBodyLine = structure.lines.find(
    (l) => !structure.protectedLines.has(l.number) && l.text.trim().length > 0
  );
  const hasSyntheticCover =
    Boolean(options.documentTitle) &&
    !(firstBodyLine && /^#[ \t]+\S/.test(firstBodyLine.text.trimStart()));
  let dashBreakCounter = 0;

  for (const hr of structure.thematicBreaks) {
    const lineText = state.doc.sliceString(hr.from, hr.to).trim();
    const isDashBreak = /^-{3,}$/.test(lineText);
    if (isDashBreak) dashBreakCounter += 1;
    if (!caretIntersectsRange(state, hr.from, hr.to)) {
      const nextSlideNumber = isDashBreak
        ? dashBreakCounter + (hasSyntheticCover ? 2 : 1)
        : null;
      pushReplace(hr.from, hr.to, new ThematicBreakWidget(hr.from, nextSlideNumber));
    }
  }

  // 6. [TOC] Dynamic Table of Contents
  if (structure.tocBlocks.length > 0) {
    const outline = extractOutline(docText);
    for (const toc of structure.tocBlocks) {
      if (!caretIntersectsRange(state, toc.from, toc.to)) {
        pushReplace(
          toc.from,
          toc.to,
          new TocWidget(outline, toc.from, options.onJumpToLine)
        );
      }
    }
  }

  // 7. Standalone HTML Blocks (<details>, <div>, <table>, <figure>, <video>, <audio>)
  for (const htmlBlock of structure.htmlBlocks) {
    if (
      !caretOrInnerSelectionIntersectsBlock(
        state,
        htmlBlock.startLine,
        htmlBlock.endLine,
        htmlBlock.from,
        htmlBlock.to
      )
    ) {
      pushReplace(
        htmlBlock.from,
        htmlBlock.to,
        new HtmlBlockWidget(htmlBlock.html, htmlBlock.from)
      );
    }
  }

  // 8. Standalone Embedded Excalidraw Whiteboards (`![Title](whiteboard:<id>)`)
  // Rendered as atomic block widgets supporting full in-place interactive Excalidraw
  // drawing/dragging, smooth pointer-capture block reordering, vertical resizing,
  // and one-click expand to full-screen WhiteboardStudio.
  const rawWbLine = state.field(rawWhiteboardEditLineField, false) ?? null;
  const wbBlocks = findStandaloneWhiteboardBlocks(docText, structure.protectedLines);
  for (const wb of wbBlocks) {
    const editingRawWb =
      rawWbLine !== null &&
      rawWbLine === wb.lineNumber &&
      selectionIntersectsLines(state, wb.lineNumber, wb.lineNumber);
    if (!editingRawWb) {
      pushReplace(
        wb.from,
        wb.to,
        new InlineWhiteboardBlockWidget(
          wb.alt,
          wb.boardId,
          wb.height,
          wb.from,
          options.theme
        )
      );
    }
  }

  // 9. Standalone Embedded PowerPoint (.pptx / .ppt) Attachment Viewers & Editors
  // Automatically upgrades standalone `.pptx` links (including existing
  // `[📎 项目介绍.pptx (9.15 MB)](https://...pptx)` attachments) into interactive
  // inline slide decks with paging, scroll mode, inline edit, drag-to-reorder, and fullscreen presentation.
  const rawPptxLine = state.field(rawPptxEditLineField, false) ?? null;
  const pptxBlocks = findStandalonePptxBlocks(docText, structure.protectedLines);
  for (const ppt of pptxBlocks) {
    const editingRawPptx =
      rawPptxLine !== null &&
      rawPptxLine === ppt.lineNumber &&
      selectionIntersectsLines(state, ppt.lineNumber, ppt.lineNumber);
    if (!editingRawPptx) {
      pushReplace(
        ppt.from,
        ppt.to,
        new InlinePptxBlockWidget(
          ppt.displayName,
          ppt.sizeLabel,
          ppt.cleanUrl,
          ppt.isLegacyPpt,
          ppt.from
        )
      );
    }
  }

  // 10. Standalone Embedded Word (.docx/.doc) & Excel (.xlsx/.xls/.csv) Viewers & Editors
  const rawOfficeLine = state.field(rawOfficeEditLineField, false) ?? null;
  const officeBlocks = findStandaloneOfficeBlocks(docText, structure.protectedLines);
  for (const office of officeBlocks) {
    if (office.kind === 'pptx') continue; // Handled by dedicated slide carousel widget above
    const editingRawOffice =
      rawOfficeLine !== null &&
      rawOfficeLine === office.lineNumber &&
      selectionIntersectsLines(state, office.lineNumber, office.lineNumber);
    if (!editingRawOffice) {
      pushReplace(
        office.from,
        office.to,
        new InlineOfficeBlockWidget(
          office.kind,
          office.format,
          office.displayName,
          office.sizeLabel,
          office.cleanUrl,
          office.isLegacy,
          office.from
        )
      );
    }
  }

  // 11. Standalone Embedded PDF (.pdf) Interactive Document Readers
  const rawPdfLine = state.field(rawPdfEditLineField, false) ?? null;
  const pdfBlocks = findStandalonePdfBlocks(docText, structure.protectedLines);
  for (const pdf of pdfBlocks) {
    const editingRawPdf =
      rawPdfLine !== null &&
      rawPdfLine === pdf.lineNumber &&
      selectionIntersectsLines(state, pdf.lineNumber, pdf.lineNumber);
    if (!editingRawPdf) {
      pushReplace(
        pdf.from,
        pdf.to,
        new InlinePdfBlockWidget(
          pdf.displayName,
          pdf.sizeLabel,
          pdf.cleanUrl,
          pdf.initialPage,
          pdf.from
        )
      );
    }
  }

  // 12. Standalone Notion-style Link Bookmark Cards & Interactive Embedded Webpages
  const rawLinkCardLine = state.field(rawLinkCardEditLineField, false) ?? null;
  const linkCardBlocks = findStandaloneLinkCardBlocks(docText, structure.protectedLines);
  for (const card of linkCardBlocks) {
    const editingRawCard =
      rawLinkCardLine !== null &&
      rawLinkCardLine === card.lineNumber &&
      selectionIntersectsLines(state, card.lineNumber, card.lineNumber);
    if (!editingRawCard) {
      pushReplace(
        card.from,
        card.to,
        new InlineLinkCardWidget(
          card.mode,
          card.title,
          card.url,
          card.embedHeight,
          card.from
        )
      );
    }
  }

  return Decoration.set(decos, true);
}

export const blockWidgetsField = StateField.define<DecorationSet>({
  create(state) {
    return buildBlockDecorations(state);
  },
  update(decorations, tr) {
    if (
      tr.docChanged ||
      tr.selection ||
      tr.reconfigured ||
      tr.effects.some(
        (e) =>
          e.is(editRawTableLineEffect) ||
          e.is(editRawCodeBlockLineEffect) ||
          e.is(editRawWhiteboardLineEffect) ||
          e.is(setRawPptxEditLineEffect) ||
          e.is(setRawOfficeEditLineEffect) ||
          e.is(setRawPdfEditLineEffect) ||
          e.is(setRawLinkCardEditLineEffect)
      )
    ) {
      return buildBlockDecorations(tr.state);
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});
