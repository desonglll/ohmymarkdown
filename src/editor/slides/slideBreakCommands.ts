import { EditorSelection } from '@codemirror/state';
import { scanDocumentStructure, type DocumentStructure } from '@/editor/livePreview/documentAnalysis';
import { findNotesCommentRange } from '@/editor/notes/noteStore';
import type { CommandTarget } from '@/editor/keymaps/markdownCommands';

const DASH_HR_RE = /^[ \t]*-{3,}[ \t]*$/;

export interface SlideBreakLineStatus {
  allowed: boolean;
  isExistingBreak: boolean;
}

/**
 * Determines whether a PPT slide break (`---`) can be inserted after `lineNumber`
 * (or removed if `lineNumber` is already a `---` slide break).
 * Strictly forbids splitting inside YAML frontmatter, code fences, math blocks,
 * HTML blocks, or trailing internal notes comments.
 */
export function getSlideBreakLineStatus(
  docText: string,
  lineNumber: number,
  precomputed?: DocumentStructure
): SlideBreakLineStatus {
  const structure = precomputed ?? scanDocumentStructure(docText);
  if (lineNumber < 1 || lineNumber > structure.lines.length) {
    return { allowed: false, isExistingBreak: false };
  }

  // Block hidden trailing notes comment region
  const notesRange = findNotesCommentRange(docText);
  const lineInfo = structure.lines[lineNumber - 1];
  if (notesRange && lineInfo.from >= notesRange.from) {
    return { allowed: false, isExistingBreak: false };
  }

  // Block YAML frontmatter
  if (
    structure.frontmatter &&
    lineNumber >= structure.frontmatter.startLine &&
    lineNumber <= structure.frontmatter.endLine
  ) {
    return { allowed: false, isExistingBreak: false };
  }

  // Block inside fenced code blocks, math blocks, or HTML blocks
  for (const cb of structure.codeBlocks) {
    if (lineNumber >= cb.startLine && lineNumber < cb.endLine) {
      return { allowed: false, isExistingBreak: false };
    }
  }
  for (const mb of structure.mathBlocks) {
    if (lineNumber >= mb.startLine && lineNumber < mb.endLine) {
      return { allowed: false, isExistingBreak: false };
    }
  }
  for (const hb of structure.htmlBlocks) {
    if (lineNumber >= hb.startLine && lineNumber < hb.endLine) {
      return { allowed: false, isExistingBreak: false };
    }
  }

  // If this line itself is an existing `---` break, allow toggling (removing) it
  if (DASH_HR_RE.test(lineInfo.text)) {
    return { allowed: true, isExistingBreak: true };
  }

  // Do not show a redundant insert button right above an existing `---` break
  for (let ln = lineNumber + 1; ln <= structure.lines.length; ln++) {
    const nextText = structure.lines[ln - 1].text;
    if (nextText.trim() === '') continue;
    if (DASH_HR_RE.test(nextText)) {
      return { allowed: false, isExistingBreak: false };
    }
    break;
  }

  return { allowed: true, isExistingBreak: false };
}

/**
 * Inserts a clean standard Markdown PPT slide break (`---`) immediately after
 * `lineNumber`, collapsing adjacent redundant blank lines so formatting stays crisp.
 */
export function insertSlideBreakAfterLine(
  view: CommandTarget,
  lineNumber: number
): boolean {
  const doc = view.state.doc;
  if (lineNumber < 1 || lineNumber > doc.lines) return false;

  const docText = doc.toString();
  const status = getSlideBreakLineStatus(docText, lineNumber);
  if (!status.allowed || status.isExistingBreak) return false;

  const line = doc.line(lineNumber);

  // Determine the exact span of blank lines immediately following `lineNumber`
  let afterBlankEndLine = lineNumber;
  while (
    afterBlankEndLine < doc.lines &&
    doc.line(afterBlankEndLine + 1).text.trim() === ''
  ) {
    afterBlankEndLine += 1;
  }

  const hasContentAfter = afterBlankEndLine < doc.lines;
  const replaceFrom = line.to;
  const replaceTo =
    afterBlankEndLine > lineNumber ? doc.line(afterBlankEndLine).to : line.to;

  if (line.text.trim() === '') {
    // Clicked on an already-blank line: consume any contiguous blank lines above too
    let beforeBlankStartLine = lineNumber;
    while (
      beforeBlankStartLine > 1 &&
      doc.line(beforeBlankStartLine - 1).text.trim() === ''
    ) {
      beforeBlankStartLine -= 1;
    }
    const from =
      beforeBlankStartLine > 1
        ? doc.line(beforeBlankStartLine - 1).to
        : doc.line(1).from;
    const prefix = beforeBlankStartLine > 1 ? '\n\n' : '';
    const suffix = hasContentAfter ? '\n' : '\n';
    const insert = `${prefix}---${suffix}`;
    const cursorPos = from + prefix.length + 3;
    view.dispatch({
      changes: { from, to: replaceTo, insert },
      selection: EditorSelection.cursor(cursorPos),
      userEvent: 'input.slideBreak',
    });
    return true;
  }

  const insert = hasContentAfter ? '\n\n---\n' : '\n\n---\n\n';
  const nextCursor = hasContentAfter
    ? replaceFrom + '\n\n---'.length
    : replaceFrom + insert.length;

  view.dispatch({
    changes: { from: replaceFrom, to: replaceTo, insert },
    selection: EditorSelection.cursor(nextCursor),
    userEvent: 'input.slideBreak',
  });
  return true;
}

/**
 * Removes an existing `---` PPT slide break at `lineNumber` and cleanly merges
 * surrounding blank lines into a single paragraph break.
 */
export function removeSlideBreakAtLine(
  view: CommandTarget,
  lineNumber: number
): boolean {
  const doc = view.state.doc;
  if (lineNumber < 1 || lineNumber > doc.lines) return false;
  const line = doc.line(lineNumber);
  if (!DASH_HR_RE.test(line.text)) return false;

  let startLine = lineNumber;
  while (startLine > 1 && doc.line(startLine - 1).text.trim() === '') {
    startLine -= 1;
  }
  let endLine = lineNumber;
  while (endLine < doc.lines && doc.line(endLine + 1).text.trim() === '') {
    endLine += 1;
  }

  const hasBefore = startLine > 1;
  const hasAfter = endLine < doc.lines;
  const from = hasBefore ? doc.line(startLine - 1).to : doc.line(1).from;
  const to = hasAfter ? doc.line(endLine + 1).from : doc.line(doc.lines).to;
  const replacement = hasBefore && hasAfter ? '\n\n' : '';

  view.dispatch({
    changes: { from, to, insert: replacement },
    selection: EditorSelection.cursor(from + replacement.length),
    userEvent: 'delete.slideBreak',
  });
  return true;
}
