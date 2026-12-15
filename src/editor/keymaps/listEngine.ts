import { EditorSelection, type ChangeSpec, type Text } from '@codemirror/state';
import { isListLineFolded } from '@/editor/livePreview/listFolding';
import type { CommandTarget } from './markdownCommands';

export type ListKind = 'task' | 'ul' | 'ol';

export interface ParsedListLine {
  indent: string;
  visualIndent: number;
  depth: number;
  kind: ListKind;
  bulletChar?: string;
  checked?: boolean;
  number?: number;
  delim?: '.' | ')';
  prefixLength: number;
  content: string;
  isUnicodeBullet?: boolean;
}

const INDENT_UNIT = '  ';
const MAX_LIST_DEPTH = 6;

const HR_LINE_RE = /^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const TASK_RE = /^([ \t]*)([-*+])[ \t]+\[([ xX])\]([ \t]+|$)(.*)$/;
const UL_RE = /^([ \t]*)([-*+])([ \t]+)(.*)$/;
const UNICODE_BULLET_RE = /^([ \t]*)([•·◦▪])([ \t]*)(?=[^\s•·◦▪])(.*)$/;
const OL_RE = /^([ \t]*)(\d+)([.)])([ \t]+)(.*)$/;
const BLOCKQUOTE_RE = /^([ \t]*(?:>[ \t]?)+)(.*)$/;

export function computeVisualIndent(indent: string): number {
  return indent.replace(/\t/g, INDENT_UNIT).length;
}

export function isInsideCodeFence(doc: Text, lineNumber: number): boolean {
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  for (let n = 1; n < lineNumber; n++) {
    const trimmed = doc.line(n).text.trimStart();
    const m = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (!m) continue;
    const ch = m[1][0];
    const len = m[1].length;
    const rest = m[2];
    if (!inFence) {
      // CommonMark §4.5: backtick info strings cannot contain backticks
      if (ch === '`' && rest.includes('`')) continue;
      inFence = true;
      fenceChar = ch;
      fenceLen = len;
    } else if (ch === fenceChar && len >= fenceLen && rest.trim() === '') {
      inFence = false;
      fenceChar = '';
      fenceLen = 0;
    }
  }
  return inFence;
}

export function parseListLine(lineText: string): ParsedListLine | null {
  if (!lineText || HR_LINE_RE.test(lineText)) return null;

  const taskMatch = TASK_RE.exec(lineText);
  if (taskMatch) {
    const [, indent, bulletChar, checkChar, trailingSpace, content] = taskMatch;
    const visualIndent = computeVisualIndent(indent);
    const prefixLength = lineText.length - content.length;
    // Require at least one space after `[ ]` unless line ends right after `[ ]`
    if (trailingSpace.length === 0 && content.length > 0) return null;
    return {
      indent,
      visualIndent,
      depth: Math.min(MAX_LIST_DEPTH, Math.floor(visualIndent / 2)),
      kind: 'task',
      bulletChar,
      checked: checkChar.toLowerCase() === 'x',
      prefixLength,
      content,
    };
  }

  const ulMatch = UL_RE.exec(lineText);
  if (ulMatch) {
    const [, indent, bulletChar, space, content] = ulMatch;
    const visualIndent = computeVisualIndent(indent);
    return {
      indent,
      visualIndent,
      depth: Math.min(MAX_LIST_DEPTH, Math.floor(visualIndent / 2)),
      kind: 'ul',
      bulletChar,
      prefixLength: indent.length + bulletChar.length + space.length,
      content,
    };
  }

  const uniMatch = UNICODE_BULLET_RE.exec(lineText);
  if (uniMatch) {
    const [, indent, bulletChar, space, content] = uniMatch;
    const visualIndent = computeVisualIndent(indent);
    return {
      indent,
      visualIndent,
      depth: Math.min(MAX_LIST_DEPTH, Math.floor(visualIndent / 2)),
      kind: 'ul',
      bulletChar: '-',
      prefixLength: indent.length + bulletChar.length + space.length,
      content,
      isUnicodeBullet: true,
    };
  }

  const olMatch = OL_RE.exec(lineText);
  if (olMatch) {
    const [, indent, numStr, delim, space, content] = olMatch;
    const visualIndent = computeVisualIndent(indent);
    return {
      indent,
      visualIndent,
      depth: Math.min(MAX_LIST_DEPTH, Math.floor(visualIndent / 2)),
      kind: 'ol',
      number: Number.parseInt(numStr, 10),
      delim: delim as '.' | ')',
      prefixLength: indent.length + numStr.length + delim.length + space.length,
      content,
    };
  }

  return null;
}

function isContinuationLine(text: string): boolean {
  if (text.trim() === '') return false;
  if (parseListLine(text) !== null) return false;
  const leading = /^[ \t]+/.exec(text);
  if (!leading) return false;
  return computeVisualIndent(leading[0]) >= 2;
}

/**
 * Finds the maximal contiguous list block (1-based line numbers, inclusive)
 * containing `anchorLine`, bridging indented continuation lines and single
 * blank lines between list items (CommonMark loose lists).
 */
export function findListBlockRange(
  doc: Text,
  anchorLine: number
): { startLine: number; endLine: number } {
  let start = anchorLine;
  let end = anchorLine;

  // Expand upward
  while (start > 1) {
    const prevText = doc.line(start - 1).text;
    if (parseListLine(prevText) !== null || isContinuationLine(prevText)) {
      start -= 1;
      continue;
    }
    if (prevText.trim() === '' && start > 2) {
      const prevPrevText = doc.line(start - 2).text;
      if (parseListLine(prevPrevText) !== null) {
        start -= 2;
        continue;
      }
    }
    break;
  }

  // Expand downward
  while (end < doc.lines) {
    const nextText = doc.line(end + 1).text;
    if (parseListLine(nextText) !== null || isContinuationLine(nextText)) {
      end += 1;
      continue;
    }
    if (nextText.trim() === '' && end + 1 < doc.lines) {
      const nextNextText = doc.line(end + 2).text;
      if (parseListLine(nextNextText) !== null) {
        end += 2;
        continue;
      }
    }
    break;
  }

  return { startLine: start, endLine: end };
}

function buildMarkerPrefix(
  depth: number,
  kind: ListKind,
  opts?: { bulletChar?: string; delim?: '.' | ')'; number?: number; checked?: boolean }
): string {
  const indent = INDENT_UNIT.repeat(Math.max(0, depth));
  if (kind === 'task') {
    const bullet = opts?.bulletChar || '-';
    const mark = opts?.checked ? 'x' : ' ';
    return `${indent}${bullet} [${mark}] `;
  }
  if (kind === 'ul') {
    const bullet = opts?.bulletChar || '-';
    return `${indent}${bullet} `;
  }
  const num = opts?.number ?? 1;
  const delim = opts?.delim ?? '.';
  return `${indent}${num}${delim} `;
}

interface CounterStackFrame {
  depth: number;
  kind: ListKind;
  delim: '.' | ')';
  nextNum: number;
}

/**
 * Hierarchically renumbers all ordered list runs inside a list block.
 * - Top-level (`depth === 0`) ordered runs preserve an intentional custom start number
 *   (e.g. `5. Five`) when `preserveCustomTopStart` is provided; otherwise start at `1`.
 * - Nested sub-lists (`depth > 0`) ALWAYS start fresh at `1.` whenever a new parent opens.
 * - Switching list kind (`1.` -> `-` -> `1.`) or delimiter (`1.` -> `1)`) at the same depth
 *   cleanly resets numbering to `1`.
 */
export function renumberListLines(
  lines: readonly string[],
  options: { preserveCustomTopStart?: number | null } = {}
): string[] {
  const result = lines.slice();
  const stack: CounterStackFrame[] = [];
  let usedCustomTopStart = false;

  for (let i = 0; i < result.length; i++) {
    const text = result[i];
    if (text.trim() === '') continue;

    const parsed = parseListLine(text);
    if (!parsed) {
      // A non-indented plain line breaks the active list stack completely
      if (!isContinuationLine(text)) {
        stack.length = 0;
      }
      continue;
    }

    // Pop any deeper nested levels
    while (stack.length > 0 && stack[stack.length - 1].depth > parsed.depth) {
      stack.pop();
    }

    const top = stack[stack.length - 1];
    const delim: '.' | ')' = parsed.delim ?? '.';

    if (top && top.depth === parsed.depth) {
      if (top.kind === parsed.kind && (parsed.kind !== 'ol' || top.delim === delim)) {
        if (parsed.kind === 'ol') {
          const desired = top.nextNum;
          top.nextNum += 1;
          if (parsed.number !== desired) {
            result[i] = `${parsed.indent}${desired}${delim} ${parsed.content}`;
          }
        }
      } else {
        // List type or delimiter changed at the same depth -> start a new run at 1
        const startNum = 1;
        stack[stack.length - 1] = {
          depth: parsed.depth,
          kind: parsed.kind,
          delim,
          nextNum: parsed.kind === 'ol' ? startNum + 1 : 1,
        };
        if (parsed.kind === 'ol' && parsed.number !== startNum) {
          result[i] = `${parsed.indent}${startNum}${delim} ${parsed.content}`;
        }
      }
    } else {
      // Entering a new depth (either top-level or deeper child sub-list)
      let startNum = 1;
      if (
        parsed.kind === 'ol' &&
        parsed.depth === 0 &&
        !usedCustomTopStart &&
        options.preserveCustomTopStart != null &&
        options.preserveCustomTopStart > 1
      ) {
        startNum = options.preserveCustomTopStart;
        usedCustomTopStart = true;
      }
      stack.push({
        depth: parsed.depth,
        kind: parsed.kind,
        delim,
        nextNum: parsed.kind === 'ol' ? startNum + 1 : 1,
      });
      if (parsed.kind === 'ol' && parsed.number !== startNum) {
        result[i] = `${parsed.indent}${startNum}${delim} ${parsed.content}`;
      }
    }
  }

  return result;
}

function getOriginalCustomTopStart(lines: readonly string[]): number | null {
  for (const line of lines) {
    const parsed = parseListLine(line);
    if (!parsed) continue;
    if (parsed.depth === 0 && parsed.kind === 'ol' && parsed.number && parsed.number > 1) {
      return parsed.number;
    }
    break;
  }
  return null;
}

/**
 * Finds the nearest ancestor list item above `lineIndex` at `targetDepth` (or shallower).
 */
function findAncestorAtDepth(
  lines: readonly string[],
  beforeIndex: number,
  targetDepth: number
): ParsedListLine | null {
  for (let i = beforeIndex - 1; i >= 0; i--) {
    const parsed = parseListLine(lines[i]);
    if (!parsed) continue;
    if (parsed.depth === targetDepth) return parsed;
    if (parsed.depth < targetDepth) return parsed;
  }
  return null;
}

function findPrevListItem(
  lines: readonly string[],
  beforeIndex: number
): ParsedListLine | null {
  for (let i = beforeIndex - 1; i >= 0; i--) {
    const parsed = parseListLine(lines[i]);
    if (parsed) return parsed;
  }
  return null;
}

/**
 * Finds the last index (inclusive) belonging to the nested subtree rooted at `itemIdx`
 * inside `lines`. Includes all deeper list descendants and indented continuation lines.
 */
export function findSubtreeEndIndex(
  lines: readonly string[],
  itemIdx: number
): number {
  const root = parseListLine(lines[itemIdx] ?? '');
  if (!root) return itemIdx;

  let lastIncluded = itemIdx;
  for (let j = itemIdx + 1; j < lines.length; j++) {
    const text = lines[j];
    if (text.trim() === '') {
      // Bridge a single blank line only if another deeper descendant follows
      if (j + 1 < lines.length) {
        const nextParsed = parseListLine(lines[j + 1]);
        if (nextParsed && nextParsed.depth > root.depth) {
          continue;
        }
      }
      break;
    }
    const p = parseListLine(text);
    if (p) {
      if (p.depth > root.depth) {
        lastIncluded = j;
        continue;
      }
      break;
    }
    const leading = /^[ \t]+/.exec(text);
    if (leading && computeVisualIndent(leading[0]) >= (root.depth + 1) * 2) {
      lastIncluded = j;
      continue;
    }
    break;
  }
  return lastIncluded;
}

/**
 * Dispatches a replacement for `[startLine, endLine]` with `nextLines`, placing
 * the selection at `(targetLineIdx, targetCol)` (or anchor/head pair) cleanly.
 */
function dispatchBlockReplacement(
  view: CommandTarget,
  startLine: number,
  endLine: number,
  nextLines: readonly string[],
  targetAnchor: { lineIdx: number; col: number },
  targetHead: { lineIdx: number; col: number } = targetAnchor
): void {
  const { doc } = view.state;
  const blockFrom = doc.line(startLine).from;
  const blockTo = doc.line(endLine).to;
  const newBlockText = nextLines.join('\n');

  const lineStartOffset = (idx: number): number => {
    const clamped = Math.max(0, Math.min(idx, nextLines.length - 1));
    let offset = blockFrom;
    for (let i = 0; i < clamped; i++) {
      offset += nextLines[i].length + 1;
    }
    return offset;
  };

  const clampPos = (pt: { lineIdx: number; col: number }): number => {
    const clampedIdx = Math.max(0, Math.min(pt.lineIdx, nextLines.length - 1));
    const lineLen = nextLines[clampedIdx]?.length ?? 0;
    const clampedCol = Math.max(0, Math.min(pt.col, lineLen));
    return lineStartOffset(clampedIdx) + clampedCol;
  };

  const anchorPos = clampPos(targetAnchor);
  const headPos = clampPos(targetHead);

  view.dispatch({
    changes: { from: blockFrom, to: blockTo, insert: newBlockText },
    selection:
      anchorPos === headPos
        ? EditorSelection.cursor(headPos)
        : EditorSelection.single(anchorPos, headPos),
    scrollIntoView: true,
  });
}

/**
 * Typora / Notion / Obsidian-grade Smart Enter inside Markdown lists and blockquotes:
 * - Continues bullets (`- `), ordered lists (`1. ` -> `2. ` with automatic sibling renumbering!),
 *   task lists (`- [ ] `), pasted Unicode bullets (`· ` -> `- `), and blockquotes (`> `)
 * - On an EMPTY NESTED list item (`depth > 0`): outdents one level and adapts to the parent
 *   list kind (`1.` / `-` / `- [ ]`) with automatic renumbering!
 * - On an EMPTY TOP-LEVEL list item (`depth === 0`): exits the list cleanly and renumbers remaining items
 * - On a non-empty single-line selection inside a list item: deletes selection & splits cleanly
 * - Never breaks a marker like `1|. Item` across two lines
 */
export function handleSmartEnter(view: CommandTarget): boolean {
  const { state } = view;
  const { doc, selection } = state;
  const sel = selection.main;

  const startLineObj = doc.lineAt(sel.from);
  const endLineObj = doc.lineAt(sel.to);
  // Only handle single-line selections or collapsed cursors
  if (startLineObj.number !== endLineObj.number) return false;
  if (isInsideCodeFence(doc, startLineObj.number)) return false;

  const line = startLineObj;
  const parsed = parseListLine(line.text);

  if (parsed) {
    const { startLine, endLine } = findListBlockRange(doc, line.number);
    const blockLines: string[] = [];
    for (let n = startLine; n <= endLine; n++) {
      blockLines.push(doc.line(n).text);
    }
    const localIdx = line.number - startLine;
    const customTopStart = getOriginalCustomTopStart(blockLines);

    const relFrom = sel.from - line.from;
    const relTo = sel.to - line.from;
    const isCollapsed = sel.from === sel.to;

    // Case A: Empty list item -> outdent 1 level if nested, or exit list if top-level
    if (isCollapsed && parsed.content.trim() === '' && relFrom >= parsed.prefixLength) {
      if (parsed.depth > 0) {
        const targetDepth = parsed.depth - 1;
        const ancestor = findAncestorAtDepth(blockLines, localIdx, targetDepth);
        const nextKind: ListKind = ancestor?.kind ?? parsed.kind;
        const nextPrefix = buildMarkerPrefix(targetDepth, nextKind, {
          bulletChar: ancestor?.bulletChar ?? parsed.bulletChar ?? '-',
          delim: ancestor?.delim ?? parsed.delim ?? '.',
          number: 1,
          checked: false,
        });

        const nextLines = blockLines.slice();
        nextLines[localIdx] = nextPrefix;
        const renumbered = renumberListLines(nextLines, {
          preserveCustomTopStart: customTopStart,
        });
        const finalLine = renumbered[localIdx];
        dispatchBlockReplacement(view, startLine, endLine, renumbered, {
          lineIdx: localIdx,
          col: finalLine.length,
        });
        return true;
      }

      // Top-level empty item -> exit list cleanly
      const nextLines = blockLines.slice();
      nextLines[localIdx] = '';
      const renumbered = renumberListLines(nextLines, {
        preserveCustomTopStart: customTopStart,
      });
      dispatchBlockReplacement(view, startLine, endLine, renumbered, {
        lineIdx: localIdx,
        col: 0,
      });
      return true;
    }

    // Case B: Cursor at very start of item content (on non-empty item) or inside marker prefix ->
    // Mubu standard: insert an empty sibling ABOVE while keeping this item + its children intact below!
    if (
      isCollapsed &&
      (relFrom < parsed.prefixLength ||
        (relFrom === parsed.prefixLength && parsed.content.trim().length > 0))
    ) {
      const abovePrefix = buildMarkerPrefix(parsed.depth, parsed.kind, {
        bulletChar: parsed.bulletChar,
        delim: parsed.delim,
        number: parsed.number ?? 1,
        checked: false,
      });
      const currentRestored =
        buildMarkerPrefix(parsed.depth, parsed.kind, {
          bulletChar: parsed.bulletChar,
          delim: parsed.delim,
          number: (parsed.number ?? 1) + 1,
          checked: parsed.checked,
        }) + parsed.content;

      const nextLines = blockLines.slice();
      nextLines.splice(localIdx, 1, abovePrefix, currentRestored);
      const renumbered = renumberListLines(nextLines, {
        preserveCustomTopStart: customTopStart,
      });
      const targetLineIdx = relFrom < parsed.prefixLength ? localIdx + 1 : localIdx;
      const targetParsed = parseListLine(renumbered[targetLineIdx]);
      dispatchBlockReplacement(view, startLine, endLine, renumbered, {
        lineIdx: targetLineIdx,
        col: targetParsed ? targetParsed.prefixLength : 0,
      });
      return true;
    }

    // Case C (Mubu Signature Rule): Cursor at the END of a parent item that HAS CHILDREN:
    // - If folded: insert a new sibling AFTER the entire folded subtree
    // - If expanded: insert a new FIRST CHILD directly beneath the parent (never splits parent from its children!)
    const subtreeEnd = findSubtreeEndIndex(blockLines, localIdx);
    if (isCollapsed && relFrom === line.text.length && subtreeEnd > localIdx) {
      const folded = isListLineFolded(state, line.from);
      if (folded) {
        const siblingPrefix = buildMarkerPrefix(parsed.depth, parsed.kind, {
          bulletChar: parsed.bulletChar ?? '-',
          delim: parsed.delim ?? '.',
          number: (parsed.number ?? 1) + 1,
          checked: false,
        });
        const insertAt = subtreeEnd + 1;
        const nextLines = blockLines.slice();
        nextLines.splice(insertAt, 0, siblingPrefix);
        const renumbered = renumberListLines(nextLines, {
          preserveCustomTopStart: customTopStart,
        });
        const newParsed = parseListLine(renumbered[insertAt]);
        dispatchBlockReplacement(view, startLine, endLine, renumbered, {
          lineIdx: insertAt,
          col: newParsed ? newParsed.prefixLength : siblingPrefix.length,
        });
        return true;
      }

      const firstChild = parseListLine(blockLines[localIdx + 1] ?? '');
      const childDepth = firstChild
        ? firstChild.depth
        : Math.min(MAX_LIST_DEPTH, parsed.depth + 1);
      const childKind: ListKind = firstChild?.kind ?? parsed.kind;
      const childPrefix = buildMarkerPrefix(childDepth, childKind, {
        bulletChar: firstChild?.bulletChar ?? parsed.bulletChar ?? '-',
        delim: firstChild?.delim ?? parsed.delim ?? '.',
        number: 1,
        checked: false,
      });

      const nextLines = blockLines.slice();
      nextLines.splice(localIdx + 1, 0, childPrefix);
      const renumbered = renumberListLines(nextLines, {
        preserveCustomTopStart: customTopStart,
      });
      const newChildParsed = parseListLine(renumbered[localIdx + 1]);
      dispatchBlockReplacement(view, startLine, endLine, renumbered, {
        lineIdx: localIdx + 1,
        col: newChildParsed ? newChildParsed.prefixLength : childPrefix.length,
      });
      return true;
    }

    // Case D: Normal split inside list item content (works for collapsed cursor AND selection)
    const contentRelFrom = Math.max(0, relFrom - parsed.prefixLength);
    const contentRelTo = Math.max(contentRelFrom, relTo - parsed.prefixLength);
    const beforeContent = parsed.content.slice(0, contentRelFrom);
    const afterContent = parsed.content.slice(contentRelTo);

    const currentLinePrefix = line.text.slice(0, parsed.prefixLength);
    const nextItemPrefix = buildMarkerPrefix(parsed.depth, parsed.kind, {
      bulletChar: parsed.bulletChar ?? '-',
      delim: parsed.delim ?? '.',
      number: (parsed.number ?? 1) + 1,
      checked: false,
    });

    const nextLines = blockLines.slice();
    nextLines.splice(
      localIdx,
      1,
      `${currentLinePrefix}${beforeContent}`,
      `${nextItemPrefix}${afterContent}`
    );

    const renumbered = renumberListLines(nextLines, {
      preserveCustomTopStart: customTopStart,
    });
    const newItemParsed = parseListLine(renumbered[localIdx + 1]);
    dispatchBlockReplacement(view, startLine, endLine, renumbered, {
      lineIdx: localIdx + 1,
      col: newItemParsed ? newItemParsed.prefixLength : nextItemPrefix.length,
    });
    return true;
  }

  // Blockquotes (`>`, `>>`, `> [!NOTE]`)
  if (sel.from !== sel.to) return false;
  const textBeforeCursor = line.text.slice(0, sel.head - line.from);
  const textAfterCursor = line.text.slice(sel.head - line.from);
  const quoteMatch = BLOCKQUOTE_RE.exec(textBeforeCursor);
  if (quoteMatch) {
    const [, quotePrefix, content] = quoteMatch;
    if (content.trim() === '' && textAfterCursor.trim() === '') {
      // Nested empty blockquote (`> > `) -> outdent one quote level (`> `)
      const strippedOne = quotePrefix.replace(/>[ \t]*$/, '');
      if (strippedOne.includes('>')) {
        const cleanOutdented = strippedOne.endsWith(' ')
          ? strippedOne
          : `${strippedOne} `;
        view.dispatch({
          changes: { from: line.from, to: line.to, insert: cleanOutdented },
          selection: EditorSelection.cursor(line.from + cleanOutdented.length),
        });
      } else {
        view.dispatch({
          changes: { from: line.from, to: line.to, insert: '' },
          selection: EditorSelection.cursor(line.from),
        });
      }
      return true;
    }
    const cleanPrefix = quotePrefix.endsWith(' ') ? quotePrefix : `${quotePrefix} `;
    const insert = `\n${cleanPrefix}`;
    view.dispatch({
      changes: { from: sel.head, to: sel.head, insert },
      selection: EditorSelection.cursor(sel.head + insert.length),
    });
    return true;
  }

  return false;
}

/**
 * Shift+Enter inside a list item or blockquote inserts a soft continuation line
 * cleanly aligned inside the same item without starting a new bullet/number.
 */
export function handleSmartSoftBreak(view: CommandTarget): boolean {
  const { doc, selection } = view.state;
  const sel = selection.main;
  const line = doc.lineAt(sel.from);
  if (line.number !== doc.lineAt(sel.to).number) return false;
  if (isInsideCodeFence(doc, line.number)) return false;

  const parsed = parseListLine(line.text);
  if (parsed && sel.from - line.from >= parsed.prefixLength) {
    const contIndent = ' '.repeat(Math.max(2, parsed.visualIndent + 2));
    const insert = `\n${contIndent}`;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.cursor(sel.from + insert.length),
      scrollIntoView: true,
    });
    return true;
  }

  const quoteMatch = BLOCKQUOTE_RE.exec(line.text.slice(0, sel.from - line.from));
  if (quoteMatch) {
    const prefix = quoteMatch[1].endsWith(' ') ? quoteMatch[1] : `${quoteMatch[1]} `;
    const insert = `\n${prefix}`;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.cursor(sel.from + insert.length),
      scrollIntoView: true,
    });
    return true;
  }

  return false;
}

/**
 * Typora-grade Tab / Shift+Tab for Markdown lists:
 * - Enforces logical nesting depth (never jumps 2+ levels deeper than the item above)
 * - Automatically resets newly-nested ordered items to `1.` (or joins existing sub-list numbering)
 * - Automatically renumbers BOTH the old level and the new level across the entire list block
 * - Preserves exact logical cursor/selection position even when marker digit width changes (`9.` <-> `10.`)
 */
export function handleListIndent(view: CommandTarget, outdent: boolean): boolean {
  const { doc, selection } = view.state;
  const sel = selection.main;
  const startLineNum = doc.lineAt(sel.from).number;
  const endPos =
    sel.to > sel.from && doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to;
  const endLineNum = doc.lineAt(endPos).number;

  // Check if any selected line is a list item (outside code fences)
  const selectedListLines: number[] = [];
  for (let n = startLineNum; n <= endLineNum; n++) {
    if (!isInsideCodeFence(doc, n) && parseListLine(doc.line(n).text) !== null) {
      selectedListLines.push(n);
    }
  }
  if (selectedListLines.length === 0) return false;

  // Expand to full surrounding list block covering all selected list lines
  const topBlock = findListBlockRange(doc, selectedListLines[0]);
  const bottomBlock = findListBlockRange(
    doc,
    selectedListLines[selectedListLines.length - 1]
  );
  const blockStart = Math.min(topBlock.startLine, startLineNum);
  const blockEnd = Math.max(bottomBlock.endLine, endLineNum);

  const blockLines: string[] = [];
  for (let n = blockStart; n <= blockEnd; n++) {
    blockLines.push(doc.line(n).text);
  }
  const customTopStart = getOriginalCustomTopStart(blockLines);

  // Record anchor & head as relative (lineIdx, offsetFromContentStart or rawCol)
  const anchorLineObj = doc.lineAt(sel.anchor);
  const headLineObj = doc.lineAt(sel.head);
  const anchorLocalIdx = anchorLineObj.number - blockStart;
  const headLocalIdx = headLineObj.number - blockStart;
  const anchorOldParsed = parseListLine(blockLines[anchorLocalIdx] ?? '');
  const headOldParsed = parseListLine(blockLines[headLocalIdx] ?? '');
  const anchorRawCol = sel.anchor - anchorLineObj.from;
  const headRawCol = sel.head - headLineObj.from;
  const anchorContentOffset = anchorOldParsed
    ? anchorRawCol - anchorOldParsed.prefixLength
    : null;
  const headContentOffset = headOldParsed
    ? headRawCol - headOldParsed.prefixLength
    : null;

  const nextLines = blockLines.slice();
  let mutated = false;
  const isSingleItemOperation =
    selectedListLines.length === 1 && startLineNum === endLineNum;

  if (isSingleItemOperation) {
    const idx = selectedListLines[0] - blockStart;
    const parsed = parseListLine(nextLines[idx]);
    if (parsed) {
      const subtreeEnd = findSubtreeEndIndex(nextLines, idx);

      if (!outdent) {
        const prev = findPrevListItem(nextLines, idx);
        const maxAllowedDepth = prev
          ? Math.min(MAX_LIST_DEPTH, prev.depth + 1)
          : 1;
        if (parsed.depth < maxAllowedDepth) {
          const nextDepth = parsed.depth + 1;
          if (parsed.kind === 'ol') {
            nextLines[idx] =
              buildMarkerPrefix(nextDepth, 'ol', {
                delim: parsed.delim ?? '.',
                number: 1,
              }) + parsed.content;
          } else {
            nextLines[idx] = `${INDENT_UNIT}${nextLines[idx]}`;
          }
          // Mubu subtree-aware indent: shift all nested descendants right with their parent!
          for (let j = idx + 1; j <= subtreeEnd; j++) {
            if (nextLines[j].trim() !== '') {
              nextLines[j] = `${INDENT_UNIT}${nextLines[j]}`;
            }
          }
          mutated = true;
        }
      } else if (parsed.visualIndent > 0) {
        const targetDepth = Math.max(0, parsed.depth - 1);
        const ancestor = findAncestorAtDepth(nextLines, idx, targetDepth);
        if (ancestor && ancestor.depth === targetDepth) {
          // Promote root into parent level and adopt parent level's list kind
          nextLines[idx] =
            buildMarkerPrefix(targetDepth, ancestor.kind, {
              bulletChar: ancestor.bulletChar ?? '-',
              delim: ancestor.delim ?? '.',
              number: 1,
              checked: parsed.checked ?? false,
            }) + parsed.content;
        } else {
          const removeMatch = /^ {1,2}|\t/.exec(nextLines[idx]);
          if (removeMatch) {
            nextLines[idx] = nextLines[idx].slice(removeMatch[0].length);
          }
        }
        // Mubu subtree-aware outdent: bring all nested descendants left with their parent!
        for (let j = idx + 1; j <= subtreeEnd; j++) {
          if (nextLines[j].trim() !== '') {
            const removeChild = /^ {1,2}|\t/.exec(nextLines[j]);
            if (removeChild) {
              nextLines[j] = nextLines[j].slice(removeChild[0].length);
            }
          }
        }
        mutated = true;
      }
    }
  } else {
    for (const ln of selectedListLines) {
      const idx = ln - blockStart;
      const parsed = parseListLine(nextLines[idx]);
      if (!parsed) continue;

      if (!outdent) {
        const prev = findPrevListItem(nextLines, idx);
        const maxAllowedDepth = prev
          ? Math.min(MAX_LIST_DEPTH, prev.depth + 1)
          : 1;
        if (parsed.depth >= maxAllowedDepth) {
          continue;
        }
        const nextDepth = parsed.depth + 1;
        if (parsed.kind === 'ol') {
          nextLines[idx] =
            buildMarkerPrefix(nextDepth, 'ol', {
              delim: parsed.delim ?? '.',
              number: 1,
            }) + parsed.content;
        } else {
          nextLines[idx] = `${INDENT_UNIT}${nextLines[idx]}`;
        }
        mutated = true;
      } else {
        if (parsed.visualIndent === 0) continue;
        const targetDepth = Math.max(0, parsed.depth - 1);
        const ancestor = findAncestorAtDepth(nextLines, idx, targetDepth);
        if (ancestor && ancestor.depth === targetDepth) {
          nextLines[idx] =
            buildMarkerPrefix(targetDepth, ancestor.kind, {
              bulletChar: ancestor.bulletChar ?? '-',
              delim: ancestor.delim ?? '.',
              number: 1,
              checked: parsed.checked ?? false,
            }) + parsed.content;
        } else {
          const removeMatch = /^ {1,2}|\t/.exec(nextLines[idx]);
          if (!removeMatch) continue;
          nextLines[idx] = nextLines[idx].slice(removeMatch[0].length);
        }
        mutated = true;
      }
    }
  }

  if (!mutated) return true;

  const renumbered = renumberListLines(nextLines, {
    preserveCustomTopStart: customTopStart,
  });

  const computeNextCol = (
    idx: number,
    rawCol: number,
    contentOffset: number | null
  ): number => {
    const updatedLine = renumbered[idx] ?? '';
    const updatedParsed = parseListLine(updatedLine);
    if (updatedParsed && contentOffset !== null && contentOffset >= 0) {
      return Math.min(updatedLine.length, updatedParsed.prefixLength + contentOffset);
    }
    if (updatedParsed && contentOffset !== null && contentOffset < 0) {
      return Math.max(0, Math.min(updatedLine.length, updatedParsed.prefixLength));
    }
    return Math.max(0, Math.min(updatedLine.length, rawCol));
  };

  const nextAnchorCol = computeNextCol(
    anchorLocalIdx,
    anchorRawCol,
    anchorContentOffset
  );
  const nextHeadCol = computeNextCol(headLocalIdx, headRawCol, headContentOffset);

  dispatchBlockReplacement(
    view,
    blockStart,
    blockEnd,
    renumbered,
    { lineIdx: anchorLocalIdx, col: nextAnchorCol },
    { lineIdx: headLocalIdx, col: nextHeadCol }
  );
  return true;
}

/**
 * Typora / Notion / Feishu-grade Smart Backspace at the start of a list item or blockquote:
 * - Nested list item (`  1. |text` or `  - |text`) -> outdents one level cleanly & renumbers
 * - Top-level list item (`1. |text` / `- |text` / `- [ ] |text`) -> removes the entire marker
 *   in one keystroke (leaving plain text) & renumbers remaining ordered siblings
 * - Blockquote (`> |text`) -> removes one `> ` level cleanly
 */
export function handleSmartBackspace(view: CommandTarget): boolean {
  const { doc, selection } = view.state;
  const sel = selection.main;
  if (sel.from !== sel.to) return false;

  const line = doc.lineAt(sel.head);
  if (isInsideCodeFence(doc, line.number)) return false;

  const relPos = sel.head - line.from;
  const parsed = parseListLine(line.text);

  if (parsed && relPos === parsed.prefixLength) {
    // Mubu rule: Backspace on an EMPTY nested leaf item deletes the empty child cleanly
    // and places cursor at the end of the previous line (no stray empty lines!)
    if (parsed.depth > 0 && parsed.content.trim() === '') {
      const { startLine, endLine } = findListBlockRange(doc, line.number);
      const blockLines: string[] = [];
      for (let n = startLine; n <= endLine; n++) {
        blockLines.push(doc.line(n).text);
      }
      const localIdx = line.number - startLine;
      const subtreeEnd = findSubtreeEndIndex(blockLines, localIdx);
      if (subtreeEnd === localIdx && localIdx > 0) {
        const customTopStart = getOriginalCustomTopStart(blockLines);
        const nextLines = blockLines.slice();
        nextLines.splice(localIdx, 1);
        const renumbered = renumberListLines(nextLines, {
          preserveCustomTopStart: customTopStart,
        });
        const prevIdx = localIdx - 1;
        dispatchBlockReplacement(view, startLine, endLine, renumbered, {
          lineIdx: prevIdx,
          col: renumbered[prevIdx]?.length ?? 0,
        });
        return true;
      }
    }

    // Nested item -> subtree-aware outdent one level cleanly
    if (parsed.depth > 0) {
      return handleListIndent(view, true);
    }

    // Top-level item -> strip the entire marker in one Backspace and renumber remaining siblings
    const { startLine, endLine } = findListBlockRange(doc, line.number);
    const blockLines: string[] = [];
    for (let n = startLine; n <= endLine; n++) {
      blockLines.push(doc.line(n).text);
    }
    const localIdx = line.number - startLine;
    const customTopStart = getOriginalCustomTopStart(blockLines);

    const nextLines = blockLines.slice();
    nextLines[localIdx] = parsed.content;

    const renumbered = renumberListLines(nextLines, {
      preserveCustomTopStart: customTopStart,
    });

    dispatchBlockReplacement(view, startLine, endLine, renumbered, {
      lineIdx: localIdx,
      col: 0,
    });
    return true;
  }

  // Blockquote smart Backspace right after `> `
  const quoteMatch = BLOCKQUOTE_RE.exec(line.text);
  if (quoteMatch && relPos === quoteMatch[1].length) {
    const strippedOne = quoteMatch[1].replace(/>[ \t]*$/, '');
    const nextPrefix = strippedOne.includes('>')
      ? strippedOne.endsWith(' ')
        ? strippedOne
        : `${strippedOne} `
      : '';
    const nextLine = `${nextPrefix}${quoteMatch[2]}`;
    const change: ChangeSpec = { from: line.from, to: line.to, insert: nextLine };
    view.dispatch({
      changes: change,
      selection: EditorSelection.cursor(line.from + nextPrefix.length),
    });
    return true;
  }

  // ATX Heading smart Backspace right after `# ` .. `###### ` (Typora / Notion standard)
  const headingMatch = /^([ \t]{0,3}#{1,6}[ \t]+)(.*)$/.exec(line.text);
  if (headingMatch && relPos === headingMatch[1].length) {
    view.dispatch({
      changes: { from: line.from, to: line.from + headingMatch[1].length, insert: '' },
      selection: EditorSelection.cursor(line.from),
    });
    return true;
  }

  return false;
}

/**
 * Mubu-style Subtree Move Up / Move Down (`Alt+ArrowUp` / `Alt+ArrowDown`):
 * Moves the active list item TOGETHER with all of its nested descendants past
 * its previous or next sibling at the exact same depth, automatically renumbering
 * ordered lists and preserving the exact logical caret column.
 */
export function handleMoveSubtree(
  view: CommandTarget,
  direction: 'up' | 'down'
): boolean {
  const { doc, selection } = view.state;
  const sel = selection.main;
  const line = doc.lineAt(sel.head);
  if (isInsideCodeFence(doc, line.number)) return false;

  const parsed = parseListLine(line.text);
  if (!parsed) return false;

  const { startLine, endLine } = findListBlockRange(doc, line.number);
  const blockLines: string[] = [];
  for (let n = startLine; n <= endLine; n++) {
    blockLines.push(doc.line(n).text);
  }
  const localIdx = line.number - startLine;
  const subtreeEnd = findSubtreeEndIndex(blockLines, localIdx);
  const customTopStart = getOriginalCustomTopStart(blockLines);

  const relCol = sel.head - line.from;
  const contentOffset = Math.max(0, relCol - parsed.prefixLength);

  if (direction === 'up') {
    // Find the immediate previous sibling at the exact same depth (never cross parent boundary!)
    let prevSibIdx = -1;
    for (let i = localIdx - 1; i >= 0; i--) {
      const p = parseListLine(blockLines[i]);
      if (!p) continue;
      if (p.depth < parsed.depth) break;
      if (p.depth === parsed.depth) {
        prevSibIdx = i;
        break;
      }
    }
    if (prevSibIdx === -1) return true; // already first sibling under parent

    const prevSubtree = blockLines.slice(prevSibIdx, localIdx);
    const curSubtree = blockLines.slice(localIdx, subtreeEnd + 1);

    const nextLines = [
      ...blockLines.slice(0, prevSibIdx),
      ...curSubtree,
      ...prevSubtree,
      ...blockLines.slice(subtreeEnd + 1),
    ];
    const renumbered = renumberListLines(nextLines, {
      preserveCustomTopStart: customTopStart,
    });
    const movedLine = renumbered[prevSibIdx] ?? '';
    const movedParsed = parseListLine(movedLine);
    const nextCol = movedParsed
      ? Math.min(movedLine.length, movedParsed.prefixLength + contentOffset)
      : Math.min(movedLine.length, relCol);

    dispatchBlockReplacement(view, startLine, endLine, renumbered, {
      lineIdx: prevSibIdx,
      col: nextCol,
    });
    return true;
  }

  // direction === 'down'
  let nextSibIdx = subtreeEnd + 1;
  while (nextSibIdx < blockLines.length && blockLines[nextSibIdx].trim() === '') {
    nextSibIdx += 1;
  }
  if (nextSibIdx >= blockLines.length) return true;

  const nextSibParsed = parseListLine(blockLines[nextSibIdx]);
  if (!nextSibParsed || nextSibParsed.depth !== parsed.depth) {
    return true; // already last sibling under parent
  }

  const nextSibEnd = findSubtreeEndIndex(blockLines, nextSibIdx);
  const curSubtree = blockLines.slice(localIdx, subtreeEnd + 1);
  const gapBetween = blockLines.slice(subtreeEnd + 1, nextSibIdx);
  const nextSubtree = blockLines.slice(nextSibIdx, nextSibEnd + 1);

  const nextLines = [
    ...blockLines.slice(0, localIdx),
    ...nextSubtree,
    ...gapBetween,
    ...curSubtree,
    ...blockLines.slice(nextSibEnd + 1),
  ];
  const renumbered = renumberListLines(nextLines, {
    preserveCustomTopStart: customTopStart,
  });
  const newCurIdx = localIdx + nextSubtree.length + gapBetween.length;
  const movedLine = renumbered[newCurIdx] ?? '';
  const movedParsed = parseListLine(movedLine);
  const nextCol = movedParsed
    ? Math.min(movedLine.length, movedParsed.prefixLength + contentOffset)
    : Math.min(movedLine.length, relCol);

  dispatchBlockReplacement(view, startLine, endLine, renumbered, {
    lineIdx: newCurIdx,
    col: nextCol,
  });
  return true;
}

export interface OrderedListRunInfo {
  /** Queried 1-based line number */
  lineNumber: number;
  /** First item's 1-based line number in this contiguous ordered list run */
  runStartLine: number;
  /** Last item's 1-based line number in this contiguous ordered list run */
  runEndLine: number;
  /** Indentation depth (0 = top-level) */
  depth: number;
  /** Current starting number of this ordered list run */
  currentStart: number;
  /** Number of items at this depth in this run */
  itemCount: number;
  /** List delimiter ('.' or ')') */
  delim: '.' | ')';
  /** Next sequential number continuing from the nearest previous ordered list at the same depth, or null */
  previousNextNumber: number | null;
}

/**
 * Inspects an ordered list item at `lineNumber` (1-based), returning its contiguous
 * run bounds, current start number, and the continuation number from the nearest
 * previous ordered list at the same depth (if any).
 */
export function getOrderedListRunInfo(
  doc: Text,
  lineNumber: number
): OrderedListRunInfo | null {
  if (lineNumber < 1 || lineNumber > doc.lines) return null;
  if (isInsideCodeFence(doc, lineNumber)) return null;

  const anchorText = doc.line(lineNumber).text;
  const anchor = parseListLine(anchorText);
  if (!anchor || anchor.kind !== 'ol') return null;

  const targetDepth = anchor.depth;
  const targetDelim: '.' | ')' = anchor.delim ?? '.';

  let runStartLine = lineNumber;
  let currentStart = anchor.number ?? 1;
  let itemCount = 1;

  // Walk upward to find the start of this contiguous ordered-list run
  let blanks = 0;
  for (let ln = lineNumber - 1; ln >= 1; ln--) {
    const text = doc.line(ln).text;
    if (text.trim() === '') {
      blanks += 1;
      if (blanks > 1) break;
      continue;
    }
    const p = parseListLine(text);
    if (!p) {
      if (isContinuationLine(text)) {
        blanks = 0;
        continue;
      }
      break;
    }
    blanks = 0;
    if (p.depth > targetDepth) continue;
    if (p.depth < targetDepth) break;
    if (p.kind !== 'ol' || (p.delim ?? '.') !== targetDelim) break;

    runStartLine = ln;
    currentStart = p.number ?? 1;
    itemCount += 1;
  }

  // Walk downward to find the end of this contiguous ordered-list run
  let runEndLine = lineNumber;
  blanks = 0;
  for (let ln = lineNumber + 1; ln <= doc.lines; ln++) {
    const text = doc.line(ln).text;
    if (text.trim() === '') {
      blanks += 1;
      if (blanks > 1) break;
      continue;
    }
    const p = parseListLine(text);
    if (!p) {
      if (isContinuationLine(text)) {
        blanks = 0;
        continue;
      }
      break;
    }
    blanks = 0;
    if (p.depth > targetDepth) continue;
    if (p.depth < targetDepth) break;
    if (p.kind !== 'ol' || (p.delim ?? '.') !== targetDelim) break;

    runEndLine = ln;
    itemCount += 1;
  }

  // Search upward before `runStartLine` for the nearest previous ordered list at the same depth
  let previousNextNumber: number | null = null;
  for (let ln = runStartLine - 1; ln >= 1; ln--) {
    const text = doc.line(ln).text;
    if (text.trim() === '') continue;
    const p = parseListLine(text);
    if (!p) continue;
    if (isInsideCodeFence(doc, ln)) continue;

    // Nested sub-lists cannot continue across a parent item boundary
    if (p.depth < targetDepth) break;
    if (p.depth === targetDepth && p.kind === 'ol') {
      previousNextNumber = (p.number ?? 1) + 1;
      break;
    }
  }

  return {
    lineNumber,
    runStartLine,
    runEndLine,
    depth: targetDepth,
    currentStart,
    itemCount,
    delim: targetDelim,
    previousNextNumber,
  };
}

/**
 * Sets the starting number of the ordered list run containing `lineNumber`
 * (e.g., 1 to restart numbering, or `previousNextNumber` to continue the previous list),
 * sequentially renumbering every item in that run via minimal per-line changes.
 */
export function setOrderedListStartNumber(
  view: CommandTarget,
  lineNumber: number,
  newStart: number
): boolean {
  const doc = view.state.doc;
  const info = getOrderedListRunInfo(doc, lineNumber);
  if (!info) return false;

  const safeStart = Math.max(0, Math.min(999_999, Math.floor(newStart)));
  const changes: ChangeSpec[] = [];
  let expectedNum = safeStart;

  for (let ln = info.runStartLine; ln <= info.runEndLine; ln++) {
    const line = doc.line(ln);
    const p = parseListLine(line.text);
    if (!p || p.depth !== info.depth || p.kind !== 'ol' || (p.delim ?? '.') !== info.delim) {
      continue;
    }
    const oldNumStr = String(p.number ?? 1);
    const newNumStr = String(expectedNum);
    expectedNum += 1;

    if (oldNumStr !== newNumStr) {
      const numFrom = line.from + p.indent.length;
      const numTo = numFrom + oldNumStr.length;
      changes.push({ from: numFrom, to: numTo, insert: newNumStr });
    }
  }

  if (changes.length === 0) return true;

  view.dispatch({
    changes,
    userEvent: 'input.list.renumber',
  });
  return true;
}
