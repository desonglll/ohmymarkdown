import { indentLess, indentMore, redo, undo } from '@codemirror/commands';
import { openModernSearchPanel } from '../search/modernSearchPanel';
import { EditorSelection, type ChangeSpec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { EditorActionId } from '@/types';
import {
  computeMinimalTextChanges,
  formatMarkdownWithPrettier,
  formatMarkdownWithPrettierAndCursor,
} from '@/editor/format';
import {
  blockWidgetsField,
  documentStructureField,
  getEditableBodyBounds,
} from '@/editor/livePreview/blockWidgets';
import { getHiddenLinePrefixLength } from '@/editor/livePreview/inlinePreview';
import { findNotesCommentRange } from '@/editor/notes/noteStore';
import { findWordBoundsInDoc } from '@/editor/wordSegmentation';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { findListBlockRange, renumberListLines } from './listEngine';
import { convertLinesToListSmart } from './smartListConvert';

/** Structural subset of CM6 EditorView so formatting commands also work in headless tests */
export type CommandTarget = Pick<EditorView, 'state' | 'dispatch'> &
  Partial<
    Pick<
      EditorView,
      'focus' | 'scrollDOM' | 'dom' | 'contentDOM' | 'hasFocus' | 'lineBlockAt' | 'requestMeasure'
    >
  >;

function countRepeatedBefore(text: string, pos: number, ch: string): number {
  let count = 0;
  let i = pos - 1;
  while (i >= 0 && text[i] === ch) {
    count++;
    i--;
  }
  return count;
}

function countRepeatedAfter(text: string, pos: number, ch: string): number {
  let count = 0;
  let i = pos;
  while (i < text.length && text[i] === ch) {
    count++;
    i++;
  }
  return count;
}

function isAlreadyWrappedOutside(
  docText: string,
  from: number,
  to: number,
  open: string,
  close: string
): boolean {
  if (from < open.length || to + close.length > docText.length) return false;
  if (docText.slice(from - open.length, from) !== open) return false;
  if (docText.slice(to, to + close.length) !== close) return false;

  // Distinguish single `*` (italic) from `**` (bold), and `~` (sub) from `~~` (strike)
  if (open.length === 1 && open === close && (open === '*' || open === '~')) {
    const before = countRepeatedBefore(docText, from, open);
    const after = countRepeatedAfter(docText, to, close);
    return before % 2 === 1 && after % 2 === 1;
  }

  return true;
}

function isAlreadyWrappedInside(
  selected: string,
  open: string,
  close: string
): boolean {
  if (selected.length < open.length + close.length) return false;
  if (!selected.startsWith(open) || !selected.endsWith(close)) return false;

  if (open.length === 1 && open === close && (open === '*' || open === '~')) {
    const leading = countRepeatedAfter(selected, 0, open);
    const trailing = countRepeatedBefore(selected, selected.length, close);
    return leading % 2 === 1 && trailing % 2 === 1;
  }

  return true;
}

function findWordBoundsAt(docText: string, pos: number): { from: number; to: number } | null {
  return findWordBoundsInDoc(docText, pos);
}

const INLINE_BLOCK_PREFIX_RE =
  /^(\s*(?:(?:>\s*)+|#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+))/;

/**
 * Smartly toggles an inline Markdown marker around the selection, current word,
 * or inserts an empty marker pair with the cursor centered inside.
 * Safely trims trailing/leading newlines (e.g. from triple-click line selection)
 * and preserves Markdown block prefixes (`- `, `1. `, `> `, `## `) so inline markers
 * never bleed onto the next line.
 */
export function toggleInlineMarker(
  view: CommandTarget,
  open: string,
  close: string = open
): boolean {
  const { state } = view;
  const docText = state.doc.toString();
  const sel = state.selection.main;

  // Case 1: Non-empty selection
  if (sel.from !== sel.to) {
    let from = sel.from;
    let to = sel.to;

    // Trim trailing/leading newlines (common with triple-click line selection)
    while (to > from && (docText[to - 1] === '\n' || docText[to - 1] === '\r')) {
      to--;
    }
    while (from < to && (docText[from] === '\n' || docText[from] === '\r')) {
      from++;
    }

    if (from < to) {
      let selected = docText.slice(from, to);

      // Multi-line selection: toggle each non-empty line independently so markers never cross line breaks
      if (selected.includes('\n')) {
        const startLine = state.doc.lineAt(from).number;
        const endLine = state.doc.lineAt(to).number;
        const changes: ChangeSpec[] = [];
        for (let ln = startLine; ln <= endLine; ln++) {
          const line = state.doc.line(ln);
          let segFrom = Math.max(from, line.from);
          const segTo = Math.min(to, line.to);
          if (segFrom >= segTo) continue;

          if (segFrom === line.from) {
            const prefixMatch = INLINE_BLOCK_PREFIX_RE.exec(line.text);
            if (prefixMatch) {
              segFrom = Math.min(segTo, line.from + prefixMatch[1].length);
            }
          }
          const segText = docText.slice(segFrom, segTo);
          if (!segText.trim()) continue;

          if (isAlreadyWrappedInside(segText, open, close)) {
            changes.push({
              from: segFrom,
              to: segTo,
              insert: segText.slice(open.length, segText.length - close.length),
            });
          } else {
            changes.push({
              from: segFrom,
              to: segTo,
              insert: open + segText + close,
            });
          }
        }
        if (changes.length > 0) {
          view.dispatch({ changes });
          return true;
        }
      }

      // Single-line selection starting at line beginning: skip Markdown block prefix (`- `, `1. `, `> `, `# `)
      const lineAtFrom = state.doc.lineAt(from);
      if (from === lineAtFrom.from) {
        const prefixMatch = INLINE_BLOCK_PREFIX_RE.exec(lineAtFrom.text);
        if (prefixMatch && from + prefixMatch[1].length < to) {
          from += prefixMatch[1].length;
          selected = docText.slice(from, to);
        }
      }

      if (isAlreadyWrappedOutside(docText, from, to, open, close)) {
        view.dispatch({
          changes: [
            { from: from - open.length, to: from, insert: '' },
            { from: to, to: to + close.length, insert: '' },
          ],
          selection: EditorSelection.range(from - open.length, to - open.length),
        });
        return true;
      }

      if (isAlreadyWrappedInside(selected, open, close)) {
        const inner = selected.slice(open.length, selected.length - close.length);
        view.dispatch({
          changes: { from, to, insert: inner },
          selection: EditorSelection.range(from, from + inner.length),
        });
        return true;
      }

      const wrapped = open + selected + close;
      view.dispatch({
        changes: { from, to, insert: wrapped },
        selection: EditorSelection.range(
          from + open.length,
          from + open.length + selected.length
        ),
      });
      return true;
    }
  }

  // Case 2: Empty selection (caret)
  const pos = sel.head;

  // If caret sits right inside an empty marker pair e.g. `**|**`, unwrap it
  if (isAlreadyWrappedOutside(docText, pos, pos, open, close)) {
    view.dispatch({
      changes: { from: pos - open.length, to: pos + close.length, insert: '' },
      selection: EditorSelection.cursor(pos - open.length),
    });
    return true;
  }

  // If caret is inside/adjacent to a word, toggle markers around the word
  const word = findWordBoundsAt(docText, pos);
  if (word) {
    if (isAlreadyWrappedOutside(docText, word.from, word.to, open, close)) {
      view.dispatch({
        changes: [
          { from: word.from - open.length, to: word.from, insert: '' },
          { from: word.to, to: word.to + close.length, insert: '' },
        ],
        selection: EditorSelection.cursor(Math.max(0, pos - open.length)),
      });
      return true;
    }

    const wordText = docText.slice(word.from, word.to);
    view.dispatch({
      changes: { from: word.from, to: word.to, insert: open + wordText + close },
      selection: EditorSelection.cursor(pos + open.length),
    });
    return true;
  }

  // Otherwise insert empty marker pair with cursor in the middle
  view.dispatch({
    changes: { from: pos, to: pos, insert: open + close },
    selection: EditorSelection.cursor(pos + open.length),
  });
  return true;
}

function insertLinkOrImage(view: CommandTarget, isImage: boolean): boolean {
  const { state } = view;
  const docText = state.doc.toString();
  const sel = state.selection.main;
  const prefix = isImage ? '!' : '';

  if (sel.from !== sel.to) {
    const selected = docText.slice(sel.from, sel.to);
    if (!isImage && /^https?:\/\//i.test(selected.trim())) {
      const label = 'link text';
      const insert = `[${label}](${selected.trim()})`;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert },
        selection: EditorSelection.range(sel.from + 1, sel.from + 1 + label.length),
      });
      return true;
    }
    const insert = `${prefix}[${selected}](url)`;
    const urlStart = sel.from + prefix.length + 1 + selected.length + 2;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.range(urlStart, urlStart + 3),
    });
    return true;
  }

  const pos = sel.head;
  const word = !isImage ? findWordBoundsAt(docText, pos) : null;
  if (word) {
    const wordText = docText.slice(word.from, word.to);
    const insert = `[${wordText}](url)`;
    const urlStart = word.from + 1 + wordText.length + 2;
    view.dispatch({
      changes: { from: word.from, to: word.to, insert },
      selection: EditorSelection.range(urlStart, urlStart + 3),
    });
    return true;
  }

  const label = isImage ? 'alt' : 'text';
  const insert = `${prefix}[${label}](url)`;
  const urlStart = pos + prefix.length + 1 + label.length + 2;
  view.dispatch({
    changes: { from: pos, to: pos, insert },
    selection: EditorSelection.range(urlStart, urlStart + 3),
  });
  return true;
}

export function stripInlineMarkdown(text: string): string {
  let out = text;
  // Images & links
  out = out.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  out = out.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  // Underline HTML tag
  out = out.replace(/<\/?u>/gi, '');
  // Inline code
  out = out.replace(/`([^`]+)`/g, '$1');
  // Bold + italic, bold, italic
  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '$1');
  out = out.replace(/___([^_]+)___/g, '$1');
  out = out.replace(/\*\*([^*]+)\*\*/g, '$1');
  out = out.replace(/__([^_]+)__/g, '$1');
  out = out.replace(/\*([^*]+)\*/g, '$1');
  out = out.replace(/(^|[^\p{L}\p{N}])_([^_]+)_(?=$|[^\p{L}\p{N}])/gu, '$1$2');
  // Strike, highlight, inline math, sub, sup
  out = out.replace(/~~([^~]+)~~/g, '$1');
  out = out.replace(/==([^=]+)==/g, '$1');
  out = out.replace(/\$([^$\n]+)\$/g, '$1');
  out = out.replace(/~([^~\s][^~]*)~/g, '$1');
  out = out.replace(/\^([^^\s][^^]*)\^/g, '$1');
  return out;
}

function clearInlineFormatting(view: CommandTarget): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const from = sel.from !== sel.to ? sel.from : state.doc.lineAt(sel.head).from;
  const to = sel.from !== sel.to ? sel.to : state.doc.lineAt(sel.head).to;
  const original = state.doc.sliceString(from, to);
  const cleaned = stripInlineMarkdown(original);

  if (cleaned === original) return true;
  view.dispatch({
    changes: { from, to, insert: cleaned },
    selection:
      sel.from !== sel.to
        ? EditorSelection.range(from, from + cleaned.length)
        : EditorSelection.cursor(from + cleaned.length),
  });
  return true;
}

function getSelectedLineNumbers(view: CommandTarget): number[] {
  const { doc, selection } = view.state;
  const sel = selection.main;
  const startLine = doc.lineAt(sel.from).number;
  // If selection ends right at the start of a new line (and isn't empty), don't include that trailing line
  const endPos =
    sel.to > sel.from && doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to;
  const endLine = doc.lineAt(endPos).number;

  const lines: number[] = [];
  for (let n = startLine; n <= endLine; n++) {
    lines.push(n);
  }
  return lines;
}

function measureBlockMarkerPrefixLength(lineText: string): number {
  const headingMatch = /^(\s*#{1,6}[ \t]+)/.exec(lineText);
  if (headingMatch) return headingMatch[1].length;
  const taskMatch = /^(\s*[-*+][ \t]+\[[ xX]\][ \t]+)/.exec(lineText);
  if (taskMatch) return taskMatch[1].length;
  const listMatch = /^(\s*(?:[-*+]|\d+[.)])[ \t]+)/.exec(lineText);
  if (listMatch) return listMatch[1].length;
  const quoteMatch = /^(\s*(?:>[ \t]?)+)/.exec(lineText);
  if (quoteMatch) return quoteMatch[1].length;
  return (/^(\s*)/.exec(lineText)?.[1].length) ?? 0;
}

/**
 * Maps a single-line collapsed cursor across a block-prefix transform (`## `, `> `, `- `, `1. `, `- [ ] `)
 * so the caret ALWAYS stays inside the editable content AFTER the marker — never stranded BEFORE `## `
 * on empty lines (which previously caused `Cmd+2` then typing `Fla` -> `Fla## `).
 */
function computeTransformedLineSelection(
  view: CommandTarget,
  lineFrom: number,
  oldText: string,
  newText: string
): EditorSelection | undefined {
  const sel = view.state.selection.main;
  if (!sel.empty) return undefined;
  const oldCol = Math.max(0, sel.head - lineFrom);
  const oldPrefixLen = measureBlockMarkerPrefixLength(oldText);
  const newPrefixLen = measureBlockMarkerPrefixLength(newText);
  const contentOffset = Math.max(0, oldCol - oldPrefixLen);
  const nextPos = Math.min(lineFrom + newText.length, lineFrom + newPrefixLen + contentOffset);
  return EditorSelection.single(nextPos);
}

function setHeadingLevel(view: CommandTarget, level: 0 | 1 | 2 | 3 | 4 | 5 | 6): boolean {
  const { doc } = view.state;
  const lineNums = getSelectedLineNumbers(view);
  const changes: ChangeSpec[] = [];
  let singleLineTransform: { from: number; oldText: string; newText: string } | null = null;

  for (const n of lineNums) {
    const line = doc.line(n);
    const match = /^(\s*)(#{1,6})\s+(.*)$/.exec(line.text);
    let newText: string;

    if (level === 0) {
      newText = match ? `${match[1]}${match[3]}` : line.text;
    } else if (match) {
      const currentLevel = match[2].length;
      if (currentLevel === level) {
        // Toggle off back to paragraph
        newText = `${match[1]}${match[3]}`;
      } else {
        newText = `${match[1]}${'#'.repeat(level)} ${match[3]}`;
      }
    } else {
      const trimmed = line.text.replace(/^(\s*)/, '');
      const indent = line.text.slice(0, line.text.length - trimmed.length);
      newText = `${indent}${'#'.repeat(level)} ${trimmed}`;
    }

    if (newText !== line.text) {
      changes.push({ from: line.from, to: line.to, insert: newText });
      if (lineNums.length === 1) {
        singleLineTransform = { from: line.from, oldText: line.text, newText };
      }
    }
  }

  if (changes.length > 0) {
    const selection = singleLineTransform
      ? computeTransformedLineSelection(
          view,
          singleLineTransform.from,
          singleLineTransform.oldText,
          singleLineTransform.newText
        )
      : undefined;
    view.dispatch(selection ? { changes, selection } : { changes });
  }
  return true;
}

function adjustHeadingLevel(view: CommandTarget, direction: 'increase' | 'decrease'): boolean {
  const { doc } = view.state;
  const lineNums = getSelectedLineNumbers(view);
  const changes: ChangeSpec[] = [];
  let singleLineTransform: { from: number; oldText: string; newText: string } | null = null;

  for (const n of lineNums) {
    const line = doc.line(n);
    const match = /^(\s*)(#{1,6})\s+(.*)$/.exec(line.text);
    let newText = line.text;

    if (direction === 'increase') {
      // Promote heading: Paragraph -> H1, H6 -> H5 -> ... -> H1
      if (!match) {
        newText = `# ${line.text}`;
      } else if (match[2].length > 1) {
        newText = `${match[1]}${'#'.repeat(match[2].length - 1)} ${match[3]}`;
      }
    } else {
      // Demote heading: H1 -> H2 -> ... -> H6 -> Paragraph
      if (match) {
        const cur = match[2].length;
        if (cur < 6) {
          newText = `${match[1]}${'#'.repeat(cur + 1)} ${match[3]}`;
        } else {
          newText = `${match[1]}${match[3]}`;
        }
      }
    }

    if (newText !== line.text) {
      changes.push({ from: line.from, to: line.to, insert: newText });
      if (lineNums.length === 1) {
        singleLineTransform = { from: line.from, oldText: line.text, newText };
      }
    }
  }

  if (changes.length > 0) {
    const selection = singleLineTransform
      ? computeTransformedLineSelection(
          view,
          singleLineTransform.from,
          singleLineTransform.oldText,
          singleLineTransform.newText
        )
      : undefined;
    view.dispatch(selection ? { changes, selection } : { changes });
  }
  return true;
}

function toggleBlockquote(view: CommandTarget): boolean {
  const { doc } = view.state;
  const lineNums = getSelectedLineNumbers(view);
  const lines = lineNums.map((n) => doc.line(n));
  const allQuoted = lines.every((l) => /^\s*>\s?/.test(l.text));

  const nextTexts = lines.map((line) =>
    allQuoted ? line.text.replace(/^(\s*)>\s?/, '$1') : `> ${line.text}`
  );
  const changes: ChangeSpec[] = lines.map((line, idx) => ({
    from: line.from,
    to: line.to,
    insert: nextTexts[idx],
  }));

  const selection =
    lines.length === 1
      ? computeTransformedLineSelection(view, lines[0].from, lines[0].text, nextTexts[0])
      : undefined;

  view.dispatch(selection ? { changes, selection } : { changes });
  return true;
}

function insertCallout(
  view: CommandTarget,
  type: 'NOTE' | 'TIP' | 'WARNING'
): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const selected = state.doc.sliceString(sel.from, sel.to);
  const placeholder =
    type === 'NOTE'
      ? 'Useful information that users should know.'
      : type === 'TIP'
        ? 'Helpful advice for doing things better.'
        : 'Urgent info that needs immediate user attention.';

  const body = selected || placeholder;
  const quotedBody = body
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');
  const line = state.doc.lineAt(sel.from);
  const leadingNewline = sel.from > line.from ? '\n' : '';
  const header = `${leadingNewline}> [!${type}]\n`;
  const insert = `${header}${quotedBody}`;
  const bodyStart = sel.from + header.length + 2;

  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: selected
      ? EditorSelection.cursor(sel.from + insert.length)
      : EditorSelection.range(bodyStart, bodyStart + placeholder.length),
  });
  return true;
}

function toggleList(
  view: CommandTarget,
  kind: 'bullet' | 'ordered' | 'task'
): boolean {
  const { doc } = view.state;
  const lineNums = getSelectedLineNumbers(view);
  const lines = lineNums.map((n) => doc.line(n));
  const rawTexts = lines.map((l) => l.text);

  const { lines: converted } = convertLinesToListSmart(rawTexts, kind);

  const changes: ChangeSpec[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (converted[i] !== lines[i].text) {
      changes.push({
        from: lines[i].from,
        to: lines[i].to,
        insert: converted[i],
      });
    }
  }

  if (changes.length > 0) {
    const selection =
      lines.length === 1
        ? computeTransformedLineSelection(view, lines[0].from, lines[0].text, converted[0])
        : undefined;
    view.dispatch(selection ? { changes, selection } : { changes });
  }

  // Auto-renumber surrounding ordered list block so toggling into/out of ordered list stays sequential
  const updatedDoc = view.state.doc;
  const firstLine = Math.min(lineNums[0], updatedDoc.lines);
  const lastLine = Math.min(lineNums[lineNums.length - 1], updatedDoc.lines);
  const topBlock = findListBlockRange(updatedDoc, firstLine);
  const bottomBlock = findListBlockRange(updatedDoc, lastLine);
  const blockStart = Math.min(topBlock.startLine, firstLine);
  const blockEnd = Math.max(bottomBlock.endLine, lastLine);
  const blockLines: string[] = [];
  for (let n = blockStart; n <= blockEnd; n++) {
    blockLines.push(updatedDoc.line(n).text);
  }
  const renumbered = renumberListLines(blockLines);
  const blockText = blockLines.join('\n');
  const nextBlockText = renumbered.join('\n');
  if (nextBlockText !== blockText) {
    const selBeforeRenumber = view.state.selection.main;
    let mappedSelection: EditorSelection | undefined;
    if (selBeforeRenumber.empty) {
      const curLine = updatedDoc.lineAt(selBeforeRenumber.head);
      const relIdx = curLine.number - blockStart;
      if (relIdx >= 0 && relIdx < renumbered.length) {
        const oldPrefixLen = measureBlockMarkerPrefixLength(curLine.text);
        const newPrefixLen = measureBlockMarkerPrefixLength(renumbered[relIdx]);
        const contentOffset = Math.max(0, selBeforeRenumber.head - curLine.from - oldPrefixLen);
        let newLineStart = updatedDoc.line(blockStart).from;
        for (let k = 0; k < relIdx; k++) {
          newLineStart += renumbered[k].length + 1;
        }
        mappedSelection = EditorSelection.single(
          Math.min(
            newLineStart + renumbered[relIdx].length,
            newLineStart + newPrefixLen + contentOffset
          )
        );
      }
    }
    view.dispatch({
      changes: {
        from: updatedDoc.line(blockStart).from,
        to: updatedDoc.line(blockEnd).to,
        insert: nextBlockText,
      },
      ...(mappedSelection ? { selection: mappedSelection } : {}),
    });
  }

  return true;
}

function insertCodeFence(view: CommandTarget, language?: string): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const lang = typeof language === 'string' ? language : 'ts';

  if (sel.from !== sel.to) {
    const selected = state.doc.sliceString(sel.from, sel.to);
    const insert = `\`\`\`${lang}\n${selected}\n\`\`\``;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.cursor(sel.from + 3 + lang.length + 1 + selected.length),
    });
    return true;
  }

  const line = state.doc.lineAt(sel.head);
  const prefix = sel.head > line.from ? '\n' : '';
  const open = `${prefix}\`\`\`${lang}\n`;
  const insert = `${open}\n\`\`\``;
  view.dispatch({
    changes: { from: sel.head, to: sel.head, insert },
    selection: EditorSelection.cursor(sel.head + open.length),
  });
  return true;
}

function insertMathBlock(view: CommandTarget): boolean {
  const { state } = view;
  const sel = state.selection.main;

  if (sel.from !== sel.to) {
    const selected = state.doc.sliceString(sel.from, sel.to);
    const insert = `$$\n${selected}\n$$`;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.cursor(sel.from + 3 + selected.length),
    });
    return true;
  }

  const line = state.doc.lineAt(sel.head);
  const prefix = sel.head > line.from ? '\n' : '';
  const open = `${prefix}$$\n`;
  const insert = `${open}\n$$`;
  view.dispatch({
    changes: { from: sel.head, to: sel.head, insert },
    selection: EditorSelection.cursor(sel.head + open.length),
  });
  return true;
}

function insertMermaidDiagram(view: CommandTarget): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.from);
  const prefix = sel.from > line.from ? '\n' : '';
  const snippet = [
    '```mermaid',
    'flowchart TD',
    '  A[Start] --> B{Decision}',
    '  B -->|Yes| C[Action]',
    '  B -->|No| D[End]',
    '```',
  ].join('\n');
  const insert = `${prefix}${snippet}\n`;

  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: EditorSelection.cursor(sel.from + insert.length),
  });
  return true;
}

function insertBlockToken(view: CommandTarget, token: string): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.from);
  const before = line.text.trim().length > 0 || sel.from > line.from ? '\n\n' : '';
  const insert = `${before}${token}\n`;

  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: EditorSelection.cursor(sel.from + insert.length),
  });
  return true;
}

function insertFootnote(view: CommandTarget): boolean {
  const { state } = view;
  const docText = state.doc.toString();
  const sel = state.selection.main;
  const notesRange = findNotesCommentRange(docText);

  const bodyLimit = notesRange ? notesRange.from : docText.length;
  const bodyText = docText.slice(0, bodyLimit);

  let maxNum = 0;
  const re = /\[\^(\d+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(bodyText)) !== null) {
    const num = Number.parseInt(m[1], 10);
    if (num > maxNum) maxNum = num;
  }
  const nextNum = maxNum + 1;
  const ref = `[^${nextNum}]`;

  let defInsertPos = state.doc.length;
  let def: string;

  if (notesRange) {
    // Insert footnote definition BEFORE the trailing `<!-- typomark:notes ... -->` block
    let bodyEnd = notesRange.from;
    while (
      bodyEnd > 0 &&
      (docText[bodyEnd - 1] === '\n' || docText[bodyEnd - 1] === '\r')
    ) {
      bodyEnd -= 1;
    }
    defInsertPos = bodyEnd;
    const defPrefix = bodyEnd === 0 ? '' : '\n\n';
    def = `${defPrefix}[^${nextNum}]: Footnote text`;
  } else {
    const defPrefix = docText.endsWith('\n\n')
      ? ''
      : docText.endsWith('\n')
        ? '\n'
        : '\n\n';
    def = `${defPrefix}[^${nextNum}]: Footnote text`;
  }

  const changes: ChangeSpec[] =
    sel.to === defInsertPos
      ? [{ from: sel.from, to: sel.to, insert: ref + def }]
      : sel.to < defInsertPos
        ? [
            { from: sel.from, to: sel.to, insert: ref },
            { from: defInsertPos, to: defInsertPos, insert: def },
          ]
        : [
            { from: defInsertPos, to: defInsertPos, insert: def },
            { from: sel.from, to: sel.to, insert: ref },
          ];

  const cursorPos =
    sel.from <= defInsertPos
      ? sel.from + ref.length
      : sel.from + def.length + ref.length;

  view.dispatch({
    changes,
    selection: EditorSelection.cursor(cursorPos),
  });
  return true;
}

function insertFrontmatter(view: CommandTarget): boolean {
  const { state } = view;
  const docText = state.doc.toString();
  if (docText.startsWith('---\n') || docText.startsWith('---\r\n')) {
    view.dispatch({ selection: EditorSelection.cursor(4) });
    return true;
  }

  const today = new Date().toISOString().slice(0, 10);
  const frontmatter = `---\ntitle: Untitled\ndate: ${today}\ntags: []\n---\n\n`;
  view.dispatch({
    changes: { from: 0, to: 0, insert: frontmatter },
    selection: EditorSelection.range(11, 19), // selects "Untitled"
  });
  return true;
}

/**
 * Inserts a cleanly aligned GFM Markdown table with `rows` content rows (1 header + `rows - 1` body rows,
 * minimum 1 body row) and `cols` columns.
 */
export function insertMarkdownTable(
  view: CommandTarget,
  rows: number,
  cols: number
): void {
  const safeCols = Math.max(1, Math.min(20, Math.floor(cols)));
  const safeBodyRows = Math.max(1, Math.min(50, Math.floor(rows) - 1));

  const headers = Array.from({ length: safeCols }, (_, i) => `Header ${i + 1}`);
  const colWidths = headers.map((h) => Math.max(8, h.length));

  const formatRow = (cells: string[]): string =>
    `| ${cells.map((c, i) => c.padEnd(colWidths[i], ' ')).join(' | ')} |`;

  const headerLine = formatRow(headers);
  const sepLine = `| ${colWidths.map((w) => '-'.repeat(w)).join(' | ')} |`;
  const bodyLines = Array.from({ length: safeBodyRows }, (_, r) =>
    formatRow(
      Array.from({ length: safeCols }, (_, c) => `Cell ${r + 1},${c + 1}`)
    )
  );

  const tableText = [headerLine, sepLine, ...bodyLines].join('\n');
  const { state } = view;
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.from);
  const leading = sel.from > line.from ? '\n\n' : '';
  const insert = `${leading}${tableText}\n`;
  const firstHeaderStart = sel.from + leading.length + 2;

  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: EditorSelection.range(
      firstHeaderStart,
      firstHeaderStart + headers[0].length
    ),
  });
}

/**
 * Executes any Markdown editing, formatting, or block-level `EditorActionId` on a CM6 view.
 * Returns `true` if handled inside the editor, `false` if the action belongs to app chrome (e.g. file/theme/view).
 */
export function executeEditorAction(
  view: CommandTarget,
  action: EditorActionId,
  payload?: unknown
): boolean {
  switch (action) {
    // --- Inline formatting ---
    case 'format.bold':
      return toggleInlineMarker(view, '**');
    case 'format.italic':
      return toggleInlineMarker(view, '*');
    case 'format.underline':
      return toggleInlineMarker(view, '<u>', '</u>');
    case 'format.code':
      return toggleInlineMarker(view, '`');
    case 'format.strike':
      return toggleInlineMarker(view, '~~');
    case 'format.highlight':
      return toggleInlineMarker(view, '==');
    case 'format.sub':
      return toggleInlineMarker(view, '~');
    case 'format.sup':
      return toggleInlineMarker(view, '^');
    case 'format.inlineMath':
      return toggleInlineMarker(view, '$');
    case 'format.link':
      return insertLinkOrImage(view, false);
    case 'format.image':
      return insertLinkOrImage(view, true);
    case 'format.clear':
      return clearInlineFormatting(view);
    case 'format.document':
    case 'format.cjkSpacing': {
      const cjkSpacing = action === 'format.cjkSpacing';
      const resetOrderedLists = Boolean(
        useWorkspaceStore.getState().settings.formatResetOrderedLists
      );
      const { doc, selection } = view.state;
      const sel = selection.main;
      const snapshotDoc = doc.toString();

      // Snapshot visual viewport anchor BEFORE async Prettier runs (VSCode-grade scroll stability)
      const scrollDOM = view.scrollDOM ?? null;
      const oldScrollTop = scrollDOM ? scrollDOM.scrollTop : 0;
      const viewportHeight = scrollDOM ? scrollDOM.clientHeight : 0;
      let oldBlockTop: number | null = null;
      if (scrollDOM && typeof view.lineBlockAt === 'function') {
        try {
          oldBlockTop = view.lineBlockAt(sel.head).top;
        } catch {
          oldBlockTop = null;
        }
      }
      const oldOffsetInViewport =
        oldBlockTop !== null ? oldBlockTop - oldScrollTop : null;
      const cursorWasInView =
        oldOffsetInViewport !== null &&
        viewportHeight > 0 &&
        oldOffsetInViewport >= -24 &&
        oldOffsetInViewport <= viewportHeight + 24;

      const restoreViewportAnchor = (targetPos: number) => {
        if (!scrollDOM || typeof view.lineBlockAt !== 'function') return;
        const apply = () => {
          if (view.dom && !view.dom.isConnected) return;
          if (cursorWasInView && oldOffsetInViewport !== null) {
            try {
              const clampedPos = Math.max(0, Math.min(targetPos, view.state.doc.length));
              const newBlockTop = view.lineBlockAt!(clampedPos).top;
              scrollDOM.scrollTop = Math.max(0, newBlockTop - oldOffsetInViewport);
            } catch {
              scrollDOM.scrollTop = oldScrollTop;
            }
          } else {
            scrollDOM.scrollTop = oldScrollTop;
          }
        };
        apply();
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            if (typeof view.requestMeasure === 'function') {
              view.requestMeasure({
                read: () => null,
                write: apply,
              });
            } else {
              apply();
            }
          });
        }
      };

      if (sel.from !== sel.to) {
        const selectedText = doc.sliceString(sel.from, sel.to);
        const selFrom = sel.from;
        const selTo = sel.to;
        void formatMarkdownWithPrettier(selectedText, {
          cjkSpacing,
          resetOrderedLists,
        })
          .then((result) => {
            const formatted = result.replace(/\n$/, '');
            if (formatted === selectedText) return;
            if (view.state.doc.toString() !== snapshotDoc) return;
            const localChanges = computeMinimalTextChanges(selectedText, formatted).map(
              (c) => ({
                from: selFrom + c.from,
                to: selFrom + c.to,
                insert: c.insert,
              })
            );
            if (localChanges.length === 0) return;
            const nextEnd = selFrom + formatted.length;
            view.dispatch({
              changes: localChanges,
              selection: EditorSelection.range(selFrom, nextEnd),
              userEvent: 'format',
            });
            restoreViewportAnchor(nextEnd);
          })
          .catch((err) => {
            console.error('[TypoMark] Prettier format selection failed:', err);
          });
        return true;
      }

      const oldHead = sel.head;
      const isLivePreviewActive = Boolean(view.state.field(blockWidgetsField, false));
      const oldBounds = isLivePreviewActive
        ? getEditableBodyBounds(
            snapshotDoc,
            view.state.field(documentStructureField, false)?.structure
          )
        : null;
      const oldWasInEditableBody =
        oldBounds !== null && oldHead >= oldBounds.from && oldHead <= oldBounds.to;

      void formatMarkdownWithPrettierAndCursor(snapshotDoc, oldHead, {
        cjkSpacing,
        resetOrderedLists,
      })
        .then(({ formatted, cursorOffset }) => {
          if (formatted === snapshotDoc) return;
          if (view.state.doc.toString() !== snapshotDoc) return;

          const changes = computeMinimalTextChanges(snapshotDoc, formatted);
          if (changes.length === 0) return;

          let nextPos = Math.max(0, Math.min(cursorOffset, formatted.length));

          // Keep cursor inside visible editable body & out of hidden Live Preview prefixes
          if (isLivePreviewActive && oldWasInEditableBody) {
            const newBounds = getEditableBodyBounds(formatted);
            nextPos = Math.max(newBounds.from, Math.min(nextPos, newBounds.to));
          }

          view.dispatch({
            changes,
            selection: EditorSelection.cursor(nextPos),
            userEvent: 'format',
          });

          if (isLivePreviewActive) {
            const nextDoc = view.state.doc;
            const clamped = Math.max(0, Math.min(nextPos, nextDoc.length));
            const line = nextDoc.lineAt(clamped);
            const cached = view.state.field(documentStructureField, false);
            if (!cached?.structure?.protectedLines.has(line.number)) {
              const prefixLen = getHiddenLinePrefixLength(line.text);
              if (prefixLen > 0 && clamped < line.from + prefixLen) {
                nextPos = line.from + prefixLen;
                view.dispatch({
                  selection: EditorSelection.cursor(nextPos),
                });
              }
            }
          }

          restoreViewportAnchor(nextPos);
          if (view.contentDOM) {
            view.contentDOM.focus({ preventScroll: true });
          }
        })
        .catch((err) => {
          console.error('[TypoMark] Prettier format document failed:', err);
        });
      return true;
    }

    // --- Block transforms ---
    case 'block.h1':
      return setHeadingLevel(view, 1);
    case 'block.h2':
      return setHeadingLevel(view, 2);
    case 'block.h3':
      return setHeadingLevel(view, 3);
    case 'block.h4':
      return setHeadingLevel(view, 4);
    case 'block.h5':
      return setHeadingLevel(view, 5);
    case 'block.h6':
      return setHeadingLevel(view, 6);
    case 'block.paragraph':
      return setHeadingLevel(view, 0);
    case 'block.headingIncrease':
      return adjustHeadingLevel(view, 'increase');
    case 'block.headingDecrease':
      return adjustHeadingLevel(view, 'decrease');
    case 'block.codeFence':
      return insertCodeFence(
        view,
        typeof payload === 'string' ? payload : undefined
      );
    case 'block.mathBlock':
      return insertMathBlock(view);
    case 'block.mermaid':
      return insertMermaidDiagram(view);
    case 'block.quote':
      return toggleBlockquote(view);
    case 'block.calloutNote':
      return insertCallout(view, 'NOTE');
    case 'block.calloutTip':
      return insertCallout(view, 'TIP');
    case 'block.calloutWarning':
      return insertCallout(view, 'WARNING');
    case 'block.orderedList':
      return toggleList(view, 'ordered');
    case 'block.bulletList':
      return toggleList(view, 'bullet');
    case 'block.taskList':
      return toggleList(view, 'task');
    case 'block.horizontalRule':
      return insertBlockToken(view, '---');
    case 'block.toc':
      return insertBlockToken(view, '[TOC]');
    case 'block.footnote':
      return insertFootnote(view);
    case 'block.frontmatter':
      return insertFrontmatter(view);
    case 'block.table': {
      const dims =
        payload &&
        typeof payload === 'object' &&
        'rows' in payload &&
        'cols' in payload
          ? (payload as { rows: number; cols: number })
          : { rows: 3, cols: 3 };
      insertMarkdownTable(view, dims.rows, dims.cols);
      return true;
    }

    // --- Edit actions ---
    case 'edit.undo':
      return undo(view as EditorView);
    case 'edit.redo':
      return redo(view as EditorView);
    case 'edit.selectAll': {
      const isLivePreview =
        view.state.field(blockWidgetsField, false) !== undefined;
      if (isLivePreview) {
        const cached = view.state.field(documentStructureField, false);
        const docText = cached ? cached.docText : view.state.doc.toString();
        const bounds = getEditableBodyBounds(
          docText,
          cached ? cached.structure : undefined
        );
        view.dispatch({
          selection: EditorSelection.single(bounds.from, bounds.to),
        });
      } else {
        view.dispatch({
          selection: EditorSelection.single(0, view.state.doc.length),
        });
      }
      return true;
    }
    case 'edit.indent':
      return indentMore(view as EditorView);
    case 'edit.outdent':
      return indentLess(view as EditorView);
    case 'edit.find':
    case 'edit.replace': {
      try {
        if ('dom' in view && view.dom) {
          return openModernSearchPanel(view as EditorView, action === 'edit.replace');
        }
      } catch {
        // Ignore if search extension is not mounted
      }
      return false;
    }

    default:
      return false;
  }
}
