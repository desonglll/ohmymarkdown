import type { Plugin } from 'prettier';
import { applyCjkSpacing } from './formatMarkdown';

export interface PrettierMarkdownOptions {
  /** Insert spaces between CJK characters and Latin letters/digits ("盘古之白") */
  cjkSpacing?: boolean;
  /** Reset standalone ordered lists separated by paragraphs/headings back to 1. */
  resetOrderedLists?: boolean;
  /** Number of spaces per indentation level (default: 2) */
  tabWidth?: number;
  /** How to wrap prose lines (default: 'preserve' for CJK/Typora compatibility) */
  proseWrap?: 'always' | 'never' | 'preserve';
}

interface PrettierBundle {
  format: (source: string, options: Record<string, unknown>) => Promise<string>;
  formatWithCursor: (
    source: string,
    options: Record<string, unknown> & { cursorOffset: number }
  ) => Promise<{ formatted: string; cursorOffset: number }>;
  plugins: Plugin[];
}

export interface TextChangeHunk {
  from: number;
  to: number;
  insert: string;
}

export interface PrettierFormatCursorResult {
  formatted: string;
  cursorOffset: number;
}

let prettierBundlePromise: Promise<PrettierBundle> | null = null;

/**
 * Lazy-load Prettier standalone + Markdown & embedded code block plugins once.
 * Keeps initial editor startup fast while giving full Prettier formatting for
 * Markdown, YAML frontmatter, and embedded JS/TS/JSON/HTML/CSS code blocks.
 */
async function loadPrettierBundle(): Promise<PrettierBundle> {
  if (!prettierBundlePromise) {
    prettierBundlePromise = Promise.all([
      import('prettier/standalone'),
      import('prettier/plugins/markdown'),
      import('prettier/plugins/yaml'),
      import('prettier/plugins/babel'),
      import('prettier/plugins/estree'),
      import('prettier/plugins/typescript'),
      import('prettier/plugins/html'),
      import('prettier/plugins/postcss'),
    ]).then(
      ([
        standalone,
        markdownPlugin,
        yamlPlugin,
        babelPlugin,
        estreePlugin,
        typescriptPlugin,
        htmlPlugin,
        postcssPlugin,
      ]) => ({
        format: standalone.format,
        formatWithCursor: standalone.formatWithCursor,
        plugins: [
          markdownPlugin.default ?? (markdownPlugin as unknown as Plugin),
          yamlPlugin.default ?? (yamlPlugin as unknown as Plugin),
          babelPlugin.default ?? (babelPlugin as unknown as Plugin),
          estreePlugin.default ?? (estreePlugin as unknown as Plugin),
          typescriptPlugin.default ?? (typescriptPlugin as unknown as Plugin),
          htmlPlugin.default ?? (htmlPlugin as unknown as Plugin),
          postcssPlugin.default ?? (postcssPlugin as unknown as Plugin),
        ],
      })
    );
  }
  return prettierBundlePromise;
}

const FENCE_OPEN_RE = /^([ \t]*(?:>[ \t]*)*)(`{3,}|~{3,})(.*)$/;
const MATH_FENCE_RE = /^[ \t]*\$\$[ \t]*$/;
const HTML_COMMENT_START_RE = /^[ \t]{0,3}<!--/;
const HTML_BLOCK_START_RE =
  /^[ \t]{0,3}<(pre|script|style|details|table|div|figure|video|audio)(?=[\s>/]|$)/i;
const STD_LIST_LINE_RE =
  /^([ \t]*)(?:[-*+][ \t]+\[[ xX]\](?:[ \t]+|$)|[-*+][ \t]+|\d+[.)][ \t]+)/;
const UNICODE_BULLET_LINE_RE = /^([ \t\u3000]*)([•·◦▪])([ \t\u3000]*)(?=[^\s•·◦▪])(.*)$/;

function stripBlockquotePrefixes(line: string, depth: number): string | null {
  let rest = line;
  for (let d = 0; d < depth; d++) {
    const m = /^[ \t]*>[ \t]?(.*)$/.exec(rest);
    if (!m) return null;
    rest = m[1];
  }
  return rest;
}

function countHtmlTagDelta(line: string, tag: string): number {
  const openRe = new RegExp(`<${tag}(?=[\\s>/])[^>]*>`, 'gi');
  const closeRe = new RegExp(`</${tag}\\s*>`, 'gi');
  let opens = 0;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(line)) !== null) {
    if (!/\/\s*>$/.test(m[0])) {
      opens += 1;
    }
  }
  let closes = 0;
  while (closeRe.exec(line) !== null) {
    closes += 1;
  }
  return opens - closes;
}

const INVISIBLE_OR_WS_RE = /[\s\u200B\u200C\u200D\uFEFF\u3000\u00A0]/;

function normalizeLineEndingsWithCursor(
  input: string,
  cursorOffset: number
): { text: string; cursorOffset: number } {
  const clamped = Math.max(0, Math.min(cursorOffset, input.length));
  if (!input.includes('\r')) {
    return { text: input, cursorOffset: clamped };
  }
  let out = '';
  let nextCursor = clamped;
  for (let i = 0; i < input.length; i++) {
    if (input[i] === '\r') {
      if (input[i + 1] === '\n') {
        if (i < clamped) nextCursor -= 1;
        i += 1;
      }
      out += '\n';
    } else {
      out += input[i];
    }
  }
  return { text: out, cursorOffset: Math.max(0, Math.min(nextCursor, out.length)) };
}

function offsetToLineCol(
  lines: readonly string[],
  offset: number
): { lineIdx: number; col: number } {
  let remaining = Math.max(0, offset);
  for (let i = 0; i < lines.length; i++) {
    const len = lines[i].length;
    if (remaining <= len) {
      return { lineIdx: i, col: remaining };
    }
    remaining -= len + 1;
  }
  const lastIdx = Math.max(0, lines.length - 1);
  return { lineIdx: lastIdx, col: lines[lastIdx]?.length ?? 0 };
}

function lineColToOffset(
  lines: readonly string[],
  lineIdx: number,
  col: number
): number {
  if (lines.length === 0) return 0;
  const clampedLine = Math.max(0, Math.min(lineIdx, lines.length - 1));
  let offset = 0;
  for (let i = 0; i < clampedLine; i++) {
    offset += lines[i].length + 1;
  }
  return offset + Math.max(0, Math.min(col, lines[clampedLine].length));
}

function mapColumnInLine(oldLine: string, newLine: string, oldCol: number): number {
  const clampedCol = Math.max(0, Math.min(oldCol, oldLine.length));
  if (oldLine === newLine) return clampedCol;

  let nonWsCount = 0;
  let trailingWs = 0;
  for (let i = 0; i < clampedCol; i++) {
    if (INVISIBLE_OR_WS_RE.test(oldLine[i])) {
      trailingWs += 1;
    } else {
      nonWsCount += 1;
      trailingWs = 0;
    }
  }

  // Cursor was inside leading whitespace before any visible character
  if (nonWsCount === 0) {
    let newLead = 0;
    while (newLead < newLine.length && INVISIBLE_OR_WS_RE.test(newLine[newLead])) {
      newLead += 1;
    }
    return Math.min(clampedCol, newLead);
  }

  let seen = 0;
  let pos = 0;
  while (pos < newLine.length && seen < nonWsCount) {
    if (!INVISIBLE_OR_WS_RE.test(newLine[pos])) {
      seen += 1;
    }
    pos += 1;
  }

  let wsAdvanced = 0;
  while (
    pos < newLine.length &&
    wsAdvanced < trailingWs &&
    INVISIBLE_OR_WS_RE.test(newLine[pos])
  ) {
    pos += 1;
    wsAdvanced += 1;
  }

  return pos;
}

/**
 * Normalizes messy whitespace & pasted artifacts BEFORE Prettier runs while strictly
 * skipping YAML frontmatter, fenced code blocks (including blockquoted fences),
 * block math ($$...$$), HTML blocks, HTML comments, and link reference definitions,
 * and accurately tracking `cursorOffset` through every line transformation.
 */
function preprocessMarkdownForPrettierWithCursor(
  input: string,
  cjkSpacing: boolean,
  cursorOffset: number,
  resetOrderedLists = false
): { text: string; cursorOffset: number } {
  const norm = normalizeLineEndingsWithCursor(input, cursorOffset);
  const lines = norm.text.split('\n');
  const { lineIdx: cursorLineIdx, col: cursorCol } = offsetToLineCol(
    lines,
    norm.cursorOffset
  );
  const out: string[] = [];

  let mappedCursorLine: number | null = null;
  let mappedCursorCol = 0;
  let pendingDroppedCursor = false;

  const pushLine = (idx: number, rawLine: string, emittedLine: string) => {
    out.push(emittedLine);
    if (idx === cursorLineIdx) {
      mappedCursorLine = out.length - 1;
      mappedCursorCol = mapColumnInLine(rawLine, emittedLine, cursorCol);
      pendingDroppedCursor = false;
    } else if (pendingDroppedCursor) {
      mappedCursorLine = out.length - 1;
      mappedCursorCol = 0;
      pendingDroppedCursor = false;
    }
  };

  const dropLine = (idx: number) => {
    if (idx === cursorLineIdx) {
      if (out.length > 0 && out[out.length - 1] === '') {
        mappedCursorLine = out.length - 1;
        mappedCursorCol = 0;
      } else {
        pendingDroppedCursor = true;
      }
    }
  };

  let i = 0;

  // Skip YAML frontmatter verbatim
  if (lines.length >= 2 && /^---[ \t]*$/.test(lines[0])) {
    let closeIdx = -1;
    for (let j = 1; j < lines.length; j++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[j])) {
        closeIdx = j;
        break;
      }
    }
    if (closeIdx !== -1) {
      for (let j = 0; j <= closeIdx; j++) {
        pushLine(j, lines[j], lines[j].replace(/[ \t]+$/, ''));
      }
      i = closeIdx + 1;
    }
  }

  let inFence: { char: string; len: number; bqDepth: number } | null = null;
  let inMathBlock = false;
  let inHtmlComment = false;
  let htmlBlock: { tag: string; depth: number } | null = null;
  let inListContext = false;
  let activeOlMinChildIndent = 0;
  let orphanIndentOffset = 0;
  let hasActiveTopOrderedList = false;
  let consecutiveBlanks = 0;

  const resetListBlockState = () => {
    inListContext = false;
    activeOlMinChildIndent = 0;
    orphanIndentOffset = 0;
    hasActiveTopOrderedList = false;
  };

  for (; i < lines.length; i++) {
    const rawLine = lines[i];

    // Inside fenced code block (including blockquoted code fences)
    if (inFence) {
      if (inFence.bqDepth > 0) {
        const stripped = stripBlockquotePrefixes(rawLine, inFence.bqDepth);
        if (stripped === null) {
          inFence = null;
        } else {
          pushLine(i, rawLine, rawLine);
          const closeRe = new RegExp(`^[ \\t]*${inFence.char}{${inFence.len},}[ \\t]*$`);
          if (closeRe.test(stripped)) {
            inFence = null;
          }
          continue;
        }
      } else {
        pushLine(i, rawLine, rawLine);
        const closeRe = new RegExp(`^[ \\t]*${inFence.char}{${inFence.len},}[ \\t]*$`);
        if (closeRe.test(rawLine)) {
          inFence = null;
        }
        continue;
      }
    }

    // Inside $$ math block
    if (inMathBlock) {
      pushLine(i, rawLine, rawLine);
      if (MATH_FENCE_RE.test(rawLine)) {
        inMathBlock = false;
      }
      continue;
    }

    // Inside HTML comment
    if (inHtmlComment) {
      pushLine(i, rawLine, rawLine);
      if (rawLine.includes('-->')) {
        inHtmlComment = false;
      }
      continue;
    }

    // Inside raw/block HTML (nesting-depth aware for e.g. nested <div>...</div>)
    if (htmlBlock) {
      pushLine(i, rawLine, rawLine);
      htmlBlock.depth += countHtmlTagDelta(rawLine, htmlBlock.tag);
      if (htmlBlock.depth <= 0) {
        htmlBlock = null;
      }
      continue;
    }

    // Detect fenced code block start (CommonMark §4.5: backtick fence info string cannot contain backticks)
    const fenceMatch = FENCE_OPEN_RE.exec(rawLine);
    if (fenceMatch) {
      const prefix = fenceMatch[1];
      const fenceMarker = fenceMatch[2];
      const infoString = fenceMatch[3];
      const fenceChar = fenceMarker[0];
      if (!(fenceChar === '`' && infoString.includes('`'))) {
        const bqDepth = (prefix.match(/>/g) ?? []).length;
        inFence = { char: fenceChar, len: fenceMarker.length, bqDepth };
        resetListBlockState();
        consecutiveBlanks = 0;
        pushLine(i, rawLine, rawLine.replace(/[ \t]+$/, ''));
        continue;
      }
    }

    // Detect block math start
    if (MATH_FENCE_RE.test(rawLine)) {
      inMathBlock = true;
      resetListBlockState();
      consecutiveBlanks = 0;
      pushLine(i, rawLine, rawLine.trim());
      continue;
    }

    // Detect HTML comment start
    if (HTML_COMMENT_START_RE.test(rawLine)) {
      resetListBlockState();
      consecutiveBlanks = 0;
      pushLine(i, rawLine, rawLine.replace(/[ \t]+$/, ''));
      if (!rawLine.includes('-->')) {
        inHtmlComment = true;
      }
      continue;
    }

    // Detect HTML block start with nesting depth tracking
    const htmlMatch = HTML_BLOCK_START_RE.exec(rawLine);
    if (htmlMatch) {
      const tag = htmlMatch[1].toLowerCase();
      const delta = countHtmlTagDelta(rawLine, tag);
      if (delta > 0) {
        htmlBlock = { tag, depth: delta };
      }
      resetListBlockState();
      consecutiveBlanks = 0;
      pushLine(i, rawLine, rawLine.replace(/[ \t]+$/, ''));
      continue;
    }

    // Preserve link reference definitions verbatim (only trim trailing spaces)
    if (/^[ \t]{0,3}\[(?!\^)[^\]]+\]:[ \t]*\S/.test(rawLine)) {
      resetListBlockState();
      consecutiveBlanks = 0;
      pushLine(i, rawLine, rawLine.replace(/[ \t]+$/, ''));
      continue;
    }

    // Clean invisible zero-width chars / BOM, convert NBSP -> ASCII space, strip trailing whitespace
    let line = rawLine
      .replace(/[\u200B\u200C\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/[ \t\u3000]+$/, '');

    // Collapse empty/whitespace-only lines to at most one blank line
    if (line.trim() === '') {
      consecutiveBlanks += 1;
      if (consecutiveBlanks <= 1 && out.length > 0) {
        pushLine(i, rawLine, '');
      } else {
        dropLine(i);
      }
      continue;
    }
    const hadBlankBefore = consecutiveBlanks > 0;
    consecutiveBlanks = 0;

    // Normalize pasted Unicode bullets (`  · text` / `• text`) -> standard Markdown `- text`
    const uniBullet = UNICODE_BULLET_LINE_RE.exec(line);
    if (uniBullet) {
      const rawIndentWidth = uniBullet[1]
        .replace(/\t/g, '  ')
        .replace(/\u3000/g, '  ').length;

      // Orphan indented list (no parent list above) -> pull base indent flush left while keeping relative child nesting
      if (!inListContext) {
        orphanIndentOffset = rawIndentWidth > 0 ? rawIndentWidth : 0;
      } else if (rawIndentWidth < orphanIndentOffset) {
        orphanIndentOffset = rawIndentWidth;
      }
      const effectiveIndent = Math.max(0, rawIndentWidth - orphanIndentOffset);
      const depth = Math.min(6, Math.floor(effectiveIndent / 2));

      // CommonMark §5.2: a child list under `1. ` (3 chars) requires >= 3 spaces so Prettier nests it properly
      const indentWidth =
        depth >= 1 && activeOlMinChildIndent > 0
          ? Math.max(depth * 2, activeOlMinChildIndent + (depth - 1) * 2)
          : depth * 2;
      const body = uniBullet[4].replace(/^[ \t\u3000]+/, '');
      line = `${' '.repeat(indentWidth)}- ${body}`;
      if (indentWidth === 0) {
        activeOlMinChildIndent = 0;
        hasActiveTopOrderedList = false;
      }
      inListContext = true;
    } else if (STD_LIST_LINE_RE.test(line)) {
      // Standard Markdown list item: normalize tabs -> 2 spaces, dedent orphan indented lists,
      // satisfy CommonMark §5.2 child indent under `1. `, and optionally reset split ordered lists to 1.
      const normalizedLine = line.replace(/^([ \t]+)/, (m) => m.replace(/\t/g, '  '));
      const rawIndentWidth = /^( +)/.exec(normalizedLine)?.[1].length ?? 0;

      if (!inListContext) {
        orphanIndentOffset = rawIndentWidth > 0 ? rawIndentWidth : 0;
      } else if (rawIndentWidth < orphanIndentOffset) {
        orphanIndentOffset = rawIndentWidth;
      }
      const effectiveIndent = Math.max(0, rawIndentWidth - orphanIndentOffset);
      line = `${' '.repeat(effectiveIndent)}${normalizedLine.slice(rawIndentWidth)}`;

      const olHeader = /^( *)(\d+)([.)])([ \t]+)(.*)$/.exec(line);
      if (olHeader && olHeader[1].length === 0) {
        if (resetOrderedLists && !hasActiveTopOrderedList && olHeader[2] !== '1') {
          line = `1${olHeader[3]} ${olHeader[5]}`;
          activeOlMinChildIndent = 3; // `1. ` or `1) `
        } else {
          activeOlMinChildIndent = olHeader[2].length + olHeader[3].length + olHeader[4].length;
        }
        hasActiveTopOrderedList = true;
      } else {
        const leadingSpaces = /^( +)/.exec(line)?.[1].length ?? 0;
        if (leadingSpaces === 0) {
          activeOlMinChildIndent = 0;
          hasActiveTopOrderedList = false;
        } else if (activeOlMinChildIndent > 0 && leadingSpaces < activeOlMinChildIndent) {
          line = `${' '.repeat(activeOlMinChildIndent)}${line.trimStart()}`;
        }
      }
      inListContext = true;
    } else if (/^[ \t\u3000]+/.test(line)) {
      // Leading whitespace on a non-list line:
      // Keep indented continuation lines ONLY when directly below a list item (no separating blank line);
      // otherwise strip stray leading spaces / Chinese fullwidth spaces (\u3000) cleanly!
      if (inListContext && !hadBlankBefore && /^[ \t]{2,}\S/.test(line)) {
        const normCont = line.replace(/^([ \t]+)/, (m) => m.replace(/\t/g, '  '));
        if (orphanIndentOffset > 0) {
          const lead = /^( +)/.exec(normCont)?.[1].length ?? 0;
          const nextLead = Math.max(2, lead - orphanIndentOffset);
          line = `${' '.repeat(nextLead)}${normCont.slice(lead)}`;
        } else {
          line = normCont;
        }
      } else {
        line = line.replace(/^[ \t\u3000]+/, '');
        resetListBlockState();
      }
    } else {
      resetListBlockState();
    }

    if (cjkSpacing) {
      line = applyCjkSpacing(line);
    }

    pushLine(i, rawLine, line);
  }

  // Trim any trailing empty lines before Prettier
  while (out.length > 0 && out[out.length - 1] === '') {
    out.pop();
  }

  if (out.length === 0) {
    return { text: '', cursorOffset: 0 };
  }

  if (mappedCursorLine === null || mappedCursorLine >= out.length) {
    mappedCursorLine = out.length - 1;
    mappedCursorCol = out[mappedCursorLine].length;
  }

  return {
    text: out.join('\n'),
    cursorOffset: lineColToOffset(out, mappedCursorLine, mappedCursorCol),
  };
}

/**
 * Post-Prettier cleanup: strips any stray trailing whitespace outside protected
 * code/math/HTML blocks, collapses accidental 3+ consecutive blank lines, and
 * tracks `cursorOffset` cleanly into the final string.
 */
function postprocessPrettierMarkdownWithCursor(
  formatted: string,
  cursorOffset: number
): { text: string; cursorOffset: number } {
  const norm = normalizeLineEndingsWithCursor(formatted, cursorOffset);
  const lines = norm.text.split('\n');
  const { lineIdx: cursorLineIdx, col: cursorCol } = offsetToLineCol(
    lines,
    norm.cursorOffset
  );
  const cursorWasOnTrailingEofLine =
    lines.length >= 2 &&
    cursorLineIdx === lines.length - 1 &&
    lines[cursorLineIdx] === '';

  const out: string[] = [];
  let mappedCursorLine: number | null = null;
  let mappedCursorCol = 0;
  let pendingDroppedCursor = false;

  const pushLine = (idx: number, rawLine: string, emittedLine: string) => {
    out.push(emittedLine);
    if (idx === cursorLineIdx) {
      mappedCursorLine = out.length - 1;
      mappedCursorCol = mapColumnInLine(rawLine, emittedLine, cursorCol);
      pendingDroppedCursor = false;
    } else if (pendingDroppedCursor) {
      mappedCursorLine = out.length - 1;
      mappedCursorCol = 0;
      pendingDroppedCursor = false;
    }
  };

  const dropLine = (idx: number) => {
    if (idx === cursorLineIdx) {
      if (out.length > 0 && out[out.length - 1] === '') {
        mappedCursorLine = out.length - 1;
        mappedCursorCol = 0;
      } else {
        pendingDroppedCursor = true;
      }
    }
  };

  let inFence: { char: string; len: number; bqDepth: number } | null = null;
  let inMathBlock = false;
  let consecutiveBlanks = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inFence) {
      if (inFence.bqDepth > 0) {
        const stripped = stripBlockquotePrefixes(line, inFence.bqDepth);
        if (stripped === null) {
          inFence = null;
        } else {
          pushLine(i, line, line);
          const closeRe = new RegExp(`^[ \\t]*${inFence.char}{${inFence.len},}[ \\t]*$`);
          if (closeRe.test(stripped)) inFence = null;
          continue;
        }
      } else {
        pushLine(i, line, line);
        const closeRe = new RegExp(`^[ \\t]*${inFence.char}{${inFence.len},}[ \\t]*$`);
        if (closeRe.test(line)) inFence = null;
        continue;
      }
    }

    if (inMathBlock) {
      pushLine(i, line, line);
      if (MATH_FENCE_RE.test(line)) inMathBlock = false;
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch && !(fenceMatch[2][0] === '`' && fenceMatch[3].includes('`'))) {
      inFence = {
        char: fenceMatch[2][0],
        len: fenceMatch[2].length,
        bqDepth: (fenceMatch[1].match(/>/g) ?? []).length,
      };
      consecutiveBlanks = 0;
      pushLine(i, line, line.replace(/[ \t]+$/, ''));
      continue;
    }

    if (MATH_FENCE_RE.test(line)) {
      inMathBlock = true;
      consecutiveBlanks = 0;
      pushLine(i, line, line.trim());
      continue;
    }

    const cleaned = line.replace(/[ \t]+$/, '');
    if (cleaned === '') {
      consecutiveBlanks += 1;
      if (consecutiveBlanks <= 1 && out.length > 0) {
        pushLine(i, line, '');
      } else {
        dropLine(i);
      }
      continue;
    }
    consecutiveBlanks = 0;
    pushLine(i, line, cleaned);
  }

  while (out.length > 0 && out[out.length - 1] === '') {
    out.pop();
  }

  if (out.length === 0) {
    return { text: '', cursorOffset: 0 };
  }

  const finalText = `${out.join('\n')}\n`;

  if (cursorWasOnTrailingEofLine) {
    return { text: finalText, cursorOffset: finalText.length };
  }

  if (mappedCursorLine === null || mappedCursorLine >= out.length) {
    mappedCursorLine = out.length - 1;
    mappedCursorCol = out[mappedCursorLine].length;
  }

  return {
    text: finalText,
    cursorOffset: lineColToOffset(out, mappedCursorLine, mappedCursorCol),
  };
}

function splitLinesPreserveNewlines(text: string): string[] {
  if (text.length === 0) return [];
  const result: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      result.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) {
    result.push(text.slice(start));
  }
  return result;
}

/**
 * Computes minimal VSCode-style text change hunks transforming `oldText` into `newText`.
 * Unchanged lines (and common prefixes/suffixes within changed lines) are left untouched
 * so CodeMirror preserves DOM nodes, rendered widgets, and scroll height measurements.
 */
export function computeMinimalTextChanges(
  oldText: string,
  newText: string
): TextChangeHunk[] {
  if (oldText === newText) return [];

  const oldLines = splitLinesPreserveNewlines(oldText);
  const newLines = splitLinesPreserveNewlines(newText);

  const oldOffsets = new Int32Array(oldLines.length + 1);
  for (let i = 0; i < oldLines.length; i++) {
    oldOffsets[i + 1] = oldOffsets[i] + oldLines[i].length;
  }

  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const oldMidStart = prefix;
  const oldMidEnd = oldLines.length - suffix;
  const newMidStart = prefix;
  const newMidEnd = newLines.length - suffix;
  const m = oldMidEnd - oldMidStart;
  const n = newMidEnd - newMidStart;

  const hunks: TextChangeHunk[] = [];
  const pushShrunk = (rawFrom: number, rawTo: number, insert: string) => {
    let from = rawFrom;
    let to = rawTo;
    let insStart = 0;
    let insEnd = insert.length;

    while (from < to && insStart < insEnd && oldText[from] === insert[insStart]) {
      from += 1;
      insStart += 1;
    }
    while (from < to && insStart < insEnd && oldText[to - 1] === insert[insEnd - 1]) {
      to -= 1;
      insEnd -= 1;
    }

    if (from !== to || insStart !== insEnd) {
      hunks.push({ from, to, insert: insert.slice(insStart, insEnd) });
    }
  };

  // Pure insertion/deletion or huge diff fallback: single shrunk hunk
  if (m === 0 || n === 0 || m * n > 250_000) {
    pushShrunk(
      oldOffsets[oldMidStart],
      oldOffsets[oldMidEnd],
      newLines.slice(newMidStart, newMidEnd).join('')
    );
    return hunks;
  }

  // Bottom-up LCS table over middle lines to isolate minimal per-region hunks
  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);
  for (let i = m - 1; i >= 0; i--) {
    const oldL = oldLines[oldMidStart + i];
    const rowOff = i * cols;
    const nextRowOff = (i + 1) * cols;
    for (let j = n - 1; j >= 0; j--) {
      if (oldL === newLines[newMidStart + j]) {
        dp[rowOff + j] = dp[nextRowOff + j + 1] + 1;
      } else {
        const down = dp[nextRowOff + j];
        const right = dp[rowOff + j + 1];
        dp[rowOff + j] = down >= right ? down : right;
      }
    }
  }

  let i = 0;
  let j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && oldLines[oldMidStart + i] === newLines[newMidStart + j]) {
      i += 1;
      j += 1;
      continue;
    }

    const i0 = i;
    const j0 = j;
    while (i < m || j < n) {
      if (i < m && j < n && oldLines[oldMidStart + i] === newLines[newMidStart + j]) {
        break;
      }
      if (i < m && (j >= n || dp[(i + 1) * cols + j] >= dp[i * cols + j + 1])) {
        i += 1;
      } else {
        j += 1;
      }
    }

    pushShrunk(
      oldOffsets[oldMidStart + i0],
      oldOffsets[oldMidStart + i],
      newLines.slice(newMidStart + j0, newMidStart + j).join('')
    );
  }

  return hunks;
}

/**
 * Format Markdown using official Prettier (`prettier/standalone` + `formatWithCursor`),
 * preserving exact cursor position across pre-cleanup, Prettier AST formatting,
 * and post-cleanup (VSCode-grade cursor preservation).
 */
export async function formatMarkdownWithPrettierAndCursor(
  input: string,
  cursorOffset: number,
  options?: PrettierMarkdownOptions
): Promise<PrettierFormatCursorResult> {
  if (!input || !input.trim()) {
    return { formatted: '', cursorOffset: 0 };
  }

  const prepared = preprocessMarkdownForPrettierWithCursor(
    input,
    Boolean(options?.cjkSpacing),
    cursorOffset,
    Boolean(options?.resetOrderedLists)
  );
  if (!prepared.text.trim()) {
    return { formatted: '', cursorOffset: 0 };
  }

  const { formatWithCursor, plugins } = await loadPrettierBundle();

  const prettierResult = await formatWithCursor(prepared.text, {
    parser: 'markdown',
    plugins,
    cursorOffset: prepared.cursorOffset,
    proseWrap: options?.proseWrap ?? 'preserve',
    tabWidth: options?.tabWidth ?? 2,
    useTabs: false,
    singleQuote: false,
    trailingComma: 'es5',
    embeddedLanguageFormatting: 'auto',
  });

  // Fallback gracefully if Prettier returns an invalid cursorOffset (-1)
  let trackedCursor = prettierResult.cursorOffset;
  if (!Number.isFinite(trackedCursor) || trackedCursor < 0) {
    const ratio =
      prepared.text.length > 0 ? prepared.cursorOffset / prepared.text.length : 0;
    trackedCursor = Math.round(ratio * prettierResult.formatted.length);
  }

  const post = postprocessPrettierMarkdownWithCursor(
    prettierResult.formatted,
    trackedCursor
  );
  return {
    formatted: post.text,
    cursorOffset: post.cursorOffset,
  };
}

/**
 * Format Markdown using official Prettier (`prettier/standalone` + `markdown` &
 * embedded language plugins), combined with safe pre/post whitespace cleanup:
 * - Removes stray leading/trailing spaces, fullwidth spaces, invisible chars & excessive blank lines
 * - Normalizes pasted Unicode bullets (`·` / `•`) into standard Markdown `- `
 * - Optionally applies safe CJK-Latin spacing ("盘古之白")
 * - Strictly preserves YAML frontmatter, fenced code blocks, math blocks & HTML blocks
 */
export async function formatMarkdownWithPrettier(
  input: string,
  options?: PrettierMarkdownOptions
): Promise<string> {
  const result = await formatMarkdownWithPrettierAndCursor(input, 0, options);
  return result.formatted;
}
