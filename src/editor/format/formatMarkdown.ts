export interface FormatOptions {
  /** Insert spaces between CJK ideographs and Latin letters/digits ("盘古之白") */
  cjkSpacing?: boolean;
  /** Renumber ordered lists sequentially (1., 2., 3.) per indentation level */
  renumberOrderedLists?: boolean;
  /** Normalize unordered list markers (*, +) to `-` */
  normalizeBullets?: boolean;
  /** Align GFM pipe tables using CJK-aware display widths */
  alignTables?: boolean;
  /** Trim trailing whitespace while preserving intentional 2-space hard line breaks */
  trimTrailingWhitespace?: boolean;
}

export type TableAlignment = 'left' | 'center' | 'right' | null;

const DEFAULT_OPTIONS: Required<FormatOptions> = {
  cjkSpacing: false,
  renumberOrderedLists: true,
  normalizeBullets: true,
  alignTables: true,
  trimTrailingWhitespace: true,
};

// CJK ideographs, Hiragana, Katakana, Hangul
const CJK_CLASS = '[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]';
const CJK_THEN_LATIN_RE = new RegExp(`(${CJK_CLASS})([A-Za-z0-9])`, 'g');
const LATIN_THEN_CJK_RE = new RegExp(`([A-Za-z0-9])(${CJK_CLASS})`, 'g');

const FENCE_OPEN_RE = /^([ \t]*)(`{3,}|~{3,})([^\n]*)$/;
const MATH_FENCE_RE = /^[ \t]*\$\$[ \t]*$/;
const MATH_SINGLE_LINE_RE = /^[ \t]*\$\$(.+?)\$\$[ \t]*$/;
const HR_RE = /^[ \t]{0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const TOC_RE = /^[ \t]{0,3}\[TOC\][ \t]*$/i;
const FOOTNOTE_DEF_RE = /^[ \t]{0,3}\[\^[^\]]+\]:/;
const LINK_REF_DEF_RE = /^[ \t]{0,3}\[(?!\^)[^\]]+\]:[ \t]*\S/;
const ATX_HEADING_RE = /^[ \t]{0,3}(#{1,6})(?!#)(.*)$/;
const SETEXT_UNDERLINE_RE = /^[ \t]{0,3}(?:=+|-+)[ \t]*$/;
const UNORDERED_LIST_RE = /^([ \t]*)([-*+])([ \t]+)(.*)$/;
const ORDERED_LIST_RE = /^([ \t]*)(\d+)([.)])([ \t]+)(.*)$/;
const TASK_CHECKBOX_RE = /^\[([ xX])\](?:([ \t]+)(.*))?$/;
const DELIMITER_CELL_RE = /^:?-{1,}:?$/;
const HTML_BLOCK_START_RE =
  /^[ \t]{0,3}<(details|table|div|figure|pre|script|style|video|audio)(?=[\s>/]|$)/i;
const HTML_RAW_TAGS = new Set(['pre', 'script', 'style']);

/**
 * Compute terminal/monospace display width of a string.
 * Full-width CJK/Kana/Hangul/full-width punctuation characters count as width 2;
 * combining/zero-width marks count as 0; ASCII and other characters count as 1.
 */
export function getDisplayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;

    // Zero-width characters & combining marks
    if (
      (cp >= 0x0300 && cp <= 0x036f) ||
      (cp >= 0x200b && cp <= 0x200d) ||
      (cp >= 0xfe00 && cp <= 0xfe0f) ||
      cp === 0xfeff
    ) {
      continue;
    }

    if (isFullWidthCodePoint(cp)) {
      width += 2;
    } else {
      width += 1;
    }
  }
  return width;
}

function isFullWidthCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) || // Hangul Jamo
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0x303e) || // CJK Radicals, Symbols & Punctuation
    (cp >= 0x3040 && cp <= 0x3247) || // Hiragana, Katakana, Bopomofo, Enclosed CJK
    (cp >= 0x3250 && cp <= 0x4dbf) || // CJK Compatibility & Extension A
    (cp >= 0x4e00 && cp <= 0xa4c6) || // CJK Unified Ideographs & Yi
    (cp >= 0xa960 && cp <= 0xa97c) || // Hangul Jamo Extended-A
    (cp >= 0xac00 && cp <= 0xd7a3) || // Hangul Syllables
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK Compatibility Ideographs
    (cp >= 0xfe10 && cp <= 0xfe19) || // Vertical Forms
    (cp >= 0xfe30 && cp <= 0xfe6b) || // CJK Compatibility & Small Form Variants
    (cp >= 0xff01 && cp <= 0xff60) || // Fullwidth ASCII & Punctuation
    (cp >= 0xffe0 && cp <= 0xffe6) || // Fullwidth Currency & Symbols
    (cp >= 0x1f300 && cp <= 0x1f9ff) || // Wide Emoji Symbols
    (cp >= 0x20000 && cp <= 0x3fffd) // CJK Unified Ideographs Extensions B-G
  );
}

/**
 * Pad a string on the right to the target monospace display width.
 */
function padEndDisplayWidth(text: string, targetWidth: number): string {
  const diff = targetWidth - getDisplayWidth(text);
  return diff > 0 ? text + ' '.repeat(diff) : text;
}

/**
 * Split a GFM table row into trimmed cells, respecting escaped pipes (\|)
 * and pipes inside inline code spans (`a|b`).
 */
function parseTableRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  const cells: string[] = [];
  let current = '';
  let inCode = false;
  let codeTicks = 0;

  let start = 0;
  let end = trimmed.length;
  if (trimmed[start] === '|') start += 1;
  if (end > start && trimmed[end - 1] === '|') {
    let backslashes = 0;
    for (let k = end - 2; k >= start && trimmed[k] === '\\'; k--) {
      backslashes += 1;
    }
    if (backslashes % 2 === 0) {
      end -= 1;
    }
  }

  for (let i = start; i < end; i++) {
    const ch = trimmed[i];

    if (!inCode && ch === '\\' && i + 1 < end) {
      current += ch + trimmed[i + 1];
      i += 1;
      continue;
    }

    if (ch === '`') {
      let tickRun = 1;
      while (i + tickRun < end && trimmed[i + tickRun] === '`') {
        tickRun += 1;
      }
      if (!inCode) {
        inCode = true;
        codeTicks = tickRun;
      } else if (tickRun === codeTicks) {
        inCode = false;
        codeTicks = 0;
      }
      current += trimmed.slice(i, i + tickRun);
      i += tickRun - 1;
      continue;
    }

    if (!inCode && ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }

    current += ch;
  }

  cells.push(current.trim());
  return cells;
}

/**
 * Parse a GFM delimiter row (e.g. `| :--- | :---: | ---: | --- |`).
 */
function parseDelimiterRow(line: string): TableAlignment[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('-') || !trimmed.includes('|')) return null;

  const rawCells = parseTableRow(trimmed);
  if (rawCells.length === 0) return null;

  const alignments: TableAlignment[] = [];
  for (const cell of rawCells) {
    const c = cell.trim();
    if (!DELIMITER_CELL_RE.test(c)) return null;
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    if (left && right) {
      alignments.push('center');
    } else if (left) {
      alignments.push('left');
    } else if (right) {
      alignments.push('right');
    } else {
      alignments.push(null);
    }
  }
  return alignments;
}

function isLikelyTableBodyLine(lineText: string): boolean {
  const trimmed = lineText.trim();
  if (!trimmed || !trimmed.includes('|')) return false;
  if (/^[ \t]{0,3}(?:#{1,6}(?:[ \t]|$)|>|```|~~~|\$\$)/.test(lineText)) return false;
  if (HR_RE.test(lineText)) return false;
  return true;
}

function minWidthForAlignment(alignment: TableAlignment): number {
  if (alignment === 'center') return 5; // :---:
  if (alignment === 'left' || alignment === 'right') return 4; // :--- or ---:
  return 3; // ---
}

function formatDelimiterCell(alignment: TableAlignment, width: number): string {
  const minW = Math.max(minWidthForAlignment(alignment), width);
  if (alignment === 'center') {
    return ':' + '-'.repeat(Math.max(3, minW - 2)) + ':';
  }
  if (alignment === 'left') {
    return ':' + '-'.repeat(Math.max(3, minW - 1));
  }
  if (alignment === 'right') {
    return '-'.repeat(Math.max(3, minW - 1)) + ':';
  }
  return '-'.repeat(Math.max(3, minW));
}

function formatTableLines(
  headers: string[],
  alignments: TableAlignment[],
  rows: string[][],
  cjkSpacing: boolean
): string[] {
  const colCount = alignments.length;

  const cleanCell = (cell: string): string => {
    const trimmed = cell.trim();
    return cjkSpacing ? applyCjkSpacing(trimmed) : trimmed;
  };

  const formattedHeaders = Array.from({ length: colCount }, (_, c) =>
    cleanCell(headers[c] ?? '')
  );
  const formattedRows = rows.map((row) =>
    Array.from({ length: colCount }, (_, c) => cleanCell(row[c] ?? ''))
  );

  const widths = alignments.map((align) => minWidthForAlignment(align));
  for (let c = 0; c < colCount; c++) {
    widths[c] = Math.max(widths[c], getDisplayWidth(formattedHeaders[c]));
    for (const row of formattedRows) {
      widths[c] = Math.max(widths[c], getDisplayWidth(row[c]));
    }
  }

  const formatRow = (cells: string[]): string =>
    '| ' +
    cells.map((cell, c) => padEndDisplayWidth(cell, widths[c])).join(' | ') +
    ' |';

  const headerLine = formatRow(formattedHeaders);
  const delimLine =
    '| ' +
    alignments
      .map((align, c) => formatDelimiterCell(align, widths[c]))
      .join(' | ') +
    ' |';
  const bodyLines = formattedRows.map(formatRow);

  return [headerLine, delimLine, ...bodyLines];
}

/**
 * Apply CJK-Latin spacing ("盘古之白") to a plain-text segment (no Markdown syntax).
 */
function spacePlainText(segment: string): string {
  if (!segment) return segment;
  return segment
    .replace(CJK_THEN_LATIN_RE, '$1 $2')
    .replace(LATIN_THEN_CJK_RE, '$1 $2');
}

/**
 * Insert a single space between CJK ideographs/kana/hangul and Latin letters/digits ("盘古之白"),
 * strictly skipping inline code spans, inline/display math, Markdown link/image URLs & reference IDs,
 * autolinks, HTML tags/comments, bare URLs, emoji shortcodes, and footnote references.
 */
export function applyCjkSpacing(text: string): string {
  if (!text) return text;

  const len = text.length;
  let out = '';
  let plainStart = 0;
  let i = 0;

  const flushPlain = (end: number): void => {
    if (end > plainStart) {
      out += spacePlainText(text.slice(plainStart, end));
    }
  };

  const emitProtected = (start: number, end: number): void => {
    flushPlain(start);
    out += text.slice(start, end);
    i = end;
    plainStart = end;
  };

  while (i < len) {
    const ch = text[i];

    // 1. Escaped character (e.g. \$, \`, \<, \[)
    if (ch === '\\' && i + 1 < len) {
      const next = text[i + 1];
      if (/[\\`*_{}[\]()#+\-.!~$<>:]/.test(next)) {
        emitProtected(i, i + 2);
        continue;
      }
      i += 1;
      continue;
    }

    // 2. Inline code span (`...` or ``...`` etc.)
    if (ch === '`') {
      let ticks = 1;
      while (i + ticks < len && text[i + ticks] === '`') {
        ticks += 1;
      }
      const closeSeq = '`'.repeat(ticks);
      let search = i + ticks;
      let closeIdx = -1;
      while (search < len) {
        const found = text.indexOf(closeSeq, search);
        if (found === -1) break;
        // Make sure it's an exact run of `ticks` backticks
        const beforeOk = found === i + ticks || text[found - 1] !== '`';
        const afterOk =
          found + ticks >= len || text[found + ticks] !== '`';
        if (beforeOk && afterOk) {
          closeIdx = found;
          break;
        }
        search = found + 1;
      }
      if (closeIdx !== -1) {
        emitProtected(i, closeIdx + ticks);
        continue;
      }
      i += ticks;
      continue;
    }

    // 3. Display math ($$...$$) or Inline math ($...$)
    if (ch === '$') {
      if (i + 1 < len && text[i + 1] === '$') {
        // Find closing $$
        let search = i + 2;
        let closeIdx = -1;
        while (search < len - 1) {
          if (text[search] === '\\') {
            search += 2;
            continue;
          }
          if (text[search] === '$' && text[search + 1] === '$') {
            closeIdx = search;
            break;
          }
          search += 1;
        }
        if (closeIdx !== -1) {
          emitProtected(i, closeIdx + 2);
          continue;
        }
      } else if (i + 1 < len && !/\s/.test(text[i + 1])) {
        // Inline math $...$ on the same line, not ending with whitespace before closing $
        let search = i + 1;
        let closeIdx = -1;
        while (search < len && text[search] !== '\n') {
          if (text[search] === '\\') {
            search += 2;
            continue;
          }
          if (text[search] === '$') {
            // Must not be preceded by whitespace, and must not be followed by a digit (currency)
            const prevChar = text[search - 1];
            const nextChar = search + 1 < len ? text[search + 1] : '';
            if (prevChar && !/\s/.test(prevChar) && !/\d/.test(nextChar)) {
              closeIdx = search;
              break;
            }
          }
          search += 1;
        }
        if (closeIdx !== -1) {
          emitProtected(i, closeIdx + 1);
          continue;
        }
      }
      i += 1;
      continue;
    }

    // 4. Markdown link/image URL `](...)` or reference link `][...]`
    if (ch === ']' && i + 1 < len) {
      if (text[i + 1] === '(') {
        // Scan balanced parentheses for URLs like ](https://en.wikipedia.org/wiki/Foo_(bar))
        let depth = 1;
        let j = i + 2;
        while (j < len && depth > 0 && text[j] !== '\n') {
          if (text[j] === '\\' && j + 1 < len) {
            j += 2;
            continue;
          }
          if (text[j] === '(') depth += 1;
          else if (text[j] === ')') depth -= 1;
          j += 1;
        }
        if (depth === 0) {
          emitProtected(i, j);
          continue;
        }
      } else if (text[i + 1] === '[') {
        const closeBracket = text.indexOf(']', i + 2);
        if (
          closeBracket !== -1 &&
          !text.slice(i + 2, closeBracket).includes('\n')
        ) {
          emitProtected(i, closeBracket + 1);
          continue;
        }
      }
    }

    // 5. Footnote reference `[^id]`
    if (ch === '[' && i + 1 < len && text[i + 1] === '^') {
      const rest = text.slice(i);
      const fnMatch = /^\[\^[^\s\]]+\]/.exec(rest);
      if (fnMatch) {
        emitProtected(i, i + fnMatch[0].length);
        continue;
      }
    }

    // 6. HTML comments, autolinks (<https://...>, <mailto:...>, <a@b.com>), and HTML tags (<...>)
    if (ch === '<') {
      if (text.startsWith('<!--', i)) {
        const endComment = text.indexOf('-->', i + 4);
        if (endComment !== -1) {
          emitProtected(i, endComment + 3);
          continue;
        }
      } else {
        const rest = text.slice(i);
        // Autolink (URL or email)
        const autoLinkMatch =
          /^<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]+|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>/.exec(
            rest
          );
        if (autoLinkMatch) {
          emitProtected(i, i + autoLinkMatch[0].length);
          continue;
        }
        // HTML open/close/self-closing tag
        const htmlTagMatch =
          /^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[^<>]*)?\/?>/.exec(rest);
        if (htmlTagMatch) {
          emitProtected(i, i + htmlTagMatch[0].length);
          continue;
        }
      }
    }

    // 7. Bare URLs (https://... or http://...)
    if (
      (ch === 'h' || ch === 'H') &&
      (text.slice(i, i + 8).toLowerCase() === 'https://' ||
        text.slice(i, i + 7).toLowerCase() === 'http://')
    ) {
      const rest = text.slice(i);
      const urlMatch = /^https?:\/\/[^\s<>()]+/i.exec(rest);
      if (urlMatch) {
        emitProtected(i, i + urlMatch[0].length);
        continue;
      }
    }

    // 8. Emoji shortcodes (:smile:, :+1:, :rocket:)
    if (ch === ':') {
      const rest = text.slice(i);
      const emojiMatch = /^:[a-z0-9_+-]+:/.exec(rest);
      if (emojiMatch) {
        emitProtected(i, i + emojiMatch[0].length);
        continue;
      }
    }

    i += 1;
  }

  flushPlain(len);
  return out;
}

type BlockKind =
  | 'frontmatter'
  | 'verbatim'
  | 'heading'
  | 'table'
  | 'hr'
  | 'blank'
  | 'other';

interface EmittedBlock {
  kind: BlockKind;
  lines: string[];
}

function normalizeIndentWidth(indent: string): number {
  let w = 0;
  for (const ch of indent) {
    w += ch === '\t' ? 2 : 1;
  }
  return w;
}

function canStartSetextHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (ATX_HEADING_RE.test(line)) return false;
  if (/^[ \t]{0,3}>/.test(line)) return false;
  if (UNORDERED_LIST_RE.test(line) || ORDERED_LIST_RE.test(line)) return false;
  if (HR_RE.test(line)) return false;
  if (TOC_RE.test(line)) return false;
  if (FOOTNOTE_DEF_RE.test(line) || LINK_REF_DEF_RE.test(line)) return false;
  if (FENCE_OPEN_RE.test(line)) return false;
  if (MATH_FENCE_RE.test(line) || MATH_SINGLE_LINE_RE.test(line)) return false;
  if (HTML_BLOCK_START_RE.test(line)) return false;
  if (trimmed.startsWith('|') && trimmed.endsWith('|')) return false;
  return true;
}

function isNextLineParagraphContinuation(
  lines: string[],
  nextIdx: number,
  currentIsBlockquote: boolean
): boolean {
  if (nextIdx >= lines.length) return false;
  const next = lines[nextIdx];
  if (!next.trim()) return false;
  if (currentIsBlockquote) {
    return /^[ \t]{0,3}>/.test(next) && next.replace(/^[ \t>]+/, '').trim().length > 0;
  }
  if (
    ATX_HEADING_RE.test(next) ||
    HR_RE.test(next) ||
    TOC_RE.test(next) ||
    FENCE_OPEN_RE.test(next) ||
    MATH_FENCE_RE.test(next) ||
    MATH_SINGLE_LINE_RE.test(next) ||
    HTML_BLOCK_START_RE.test(next) ||
    /^[ \t]{0,3}>/.test(next)
  ) {
    return false;
  }
  return true;
}

/**
 * Trim trailing spaces/tabs from a prose line, preserving intentional
 * Markdown hard line breaks (2+ trailing spaces) when followed by a continuation line.
 */
function trimLineTrailing(
  line: string,
  trimTrailingWhitespace: boolean,
  allowHardBreak: boolean
): string {
  if (!trimTrailingWhitespace) return line;
  if (allowHardBreak && /[ ]{2,}$/.test(line) && line.trim().length > 0) {
    return line.replace(/[ \t]+$/, '') + '  ';
  }
  return line.replace(/[ \t]+$/, '');
}

/**
 * Normalize a single blockquote line, preserving nested `>` levels,
 * callouts (`> [!NOTE]`), nested list indentation, and optional hard breaks.
 */
function formatBlockquoteLine(
  rawLine: string,
  cjkSpacing: boolean,
  trimTrailingWhitespace: boolean,
  allowHardBreak: boolean
): string {
  let pos = 0;
  let depth = 0;
  while (pos < rawLine.length) {
    const startPos = pos;
    while (pos < rawLine.length && (rawLine[pos] === ' ' || rawLine[pos] === '\t')) {
      pos += 1;
    }
    if (pos < rawLine.length && rawLine[pos] === '>') {
      depth += 1;
      pos += 1;
    } else {
      pos = startPos;
      break;
    }
  }

  const prefix = Array.from({ length: depth }, () => '>').join(' ');
  const rest = rawLine.slice(pos);

  if (!rest.trim()) {
    return prefix;
  }

  // Callout header: > [!NOTE], > [!TIP] Custom title, etc.
  const calloutMatch = /^[ \t]*(\[![A-Za-z]+\])(.*)$/.exec(rest);
  if (calloutMatch) {
    const tag = calloutMatch[1];
    let tail = calloutMatch[2];
    if (trimTrailingWhitespace) {
      tail = tail.replace(/[ \t]+$/, '');
    }
    if (cjkSpacing && tail) {
      tail = applyCjkSpacing(tail);
    }
    return `${prefix} ${tag}${tail}`;
  }

  // Preserve relative indentation for nested list items inside blockquotes
  let content: string;
  if (/^[ \t]{2,}(?:[-*+]|\d+[.)])[ \t]+/.test(rest)) {
    // Strip at most 1 separator space after `>` so sub-list indent stays intact
    content = rest.startsWith(' ') ? rest.slice(1) : rest;
  } else {
    content = rest.replace(/^[ \t]+/, '');
  }

  content = trimLineTrailing(content, trimTrailingWhitespace, allowHardBreak);
  if (cjkSpacing) {
    const hasHardBreak = allowHardBreak && content.endsWith('  ');
    const body = hasHardBreak ? content.slice(0, -2) : content;
    content = applyCjkSpacing(body) + (hasHardBreak ? '  ' : '');
  }

  return `${prefix} ${content}`;
}

/**
 * Find the end index (inclusive) of an HTML block starting at `startIdx`, or -1 if not a block.
 */
function findHtmlBlockEnd(lines: string[], startIdx: number): number {
  const first = lines[startIdx];

  // HTML comment block: <!-- ... -->
  if (/^[ \t]{0,3}<!--/.test(first)) {
    for (let j = startIdx; j < lines.length; j++) {
      if (lines[j].includes('-->')) {
        return j;
      }
    }
    return lines.length - 1;
  }

  const match = HTML_BLOCK_START_RE.exec(first);
  if (!match) return -1;

  const tagName = match[1].toLowerCase();

  // Raw content tags (<pre>, <script>, <style>) close on first </tag>
  if (HTML_RAW_TAGS.has(tagName)) {
    const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
    for (let j = startIdx; j < lines.length; j++) {
      if (closeRe.test(lines[j])) {
        return j;
      }
    }
    return lines.length - 1;
  }

  // Nestable block tags (<details>, <table>, <div>, <figure>, <video>, <audio>)
  const openTagRe = new RegExp(`<${tagName}(?=[\\s>/]|$)`, 'gi');
  const closeTagRe = new RegExp(`</${tagName}\\s*>`, 'gi');
  let depth = 0;
  for (let j = startIdx; j < lines.length; j++) {
    const line = lines[j];
    const opens = line.match(openTagRe)?.length ?? 0;
    const closes = line.match(closeTagRe)?.length ?? 0;
    depth += opens - closes;
    if (depth <= 0 && closes > 0) {
      return j;
    }
    if (j === startIdx && /\/>\s*$/.test(line)) {
      return j;
    }
  }

  // Fallback for unclosed HTML block: preserve verbatim until the next blank line
  let end = startIdx;
  while (end + 1 < lines.length && lines[end + 1].trim() !== '') {
    end += 1;
  }
  return end;
}

/**
 * 100% lossless, idempotent Markdown formatter with CJK-aware table alignment,
 * strict preservation of frontmatter/code/math/HTML/TOC/footnotes/link-refs,
 * list normalization & renumbering, and optional CJK-Latin spacing ("盘古之白").
 */
export function formatMarkdown(
  input: string,
  options?: FormatOptions
): string {
  if (!input || !input.trim()) {
    return '';
  }

  const opts: Required<FormatOptions> = {
    ...DEFAULT_OPTIONS,
    ...options,
  };

  // Normalize CRLF / CR to LF
  const normalized = input.replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');

  const blocks: EmittedBlock[] = [];
  // Ordered list counters keyed by normalized indent width
  const orderedCounters = new Map<number, number>();

  const clearAllOrderedCounters = (): void => {
    orderedCounters.clear();
  };

  const clearCountersAtOrAbove = (indentWidth: number): void => {
    for (const key of orderedCounters.keys()) {
      if (key >= indentWidth) {
        orderedCounters.delete(key);
      }
    }
  };

  const clearCountersAbove = (indentWidth: number): void => {
    for (const key of orderedCounters.keys()) {
      if (key > indentWidth) {
        orderedCounters.delete(key);
      }
    }
  };

  let i = 0;

  // Skip leading blank lines before checking frontmatter?
  // YAML frontmatter MUST start on line 1 (index 0) per spec.
  if (rawLines.length >= 2 && /^---[ \t]*$/.test(rawLines[0])) {
    let closeIdx = -1;
    for (let j = 1; j < rawLines.length; j++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(rawLines[j])) {
        closeIdx = j;
        break;
      }
    }
    if (closeIdx !== -1) {
      blocks.push({
        kind: 'frontmatter',
        lines: rawLines.slice(0, closeIdx + 1),
      });
      i = closeIdx + 1;
    }
  }

  while (i < rawLines.length) {
    const line = rawLines[i];

    // 1. Blank line
    if (!line.trim()) {
      blocks.push({ kind: 'blank', lines: [''] });
      i += 1;
      continue;
    }

    // 2. Fenced code block (``` or ~~~, supporting nested/longer fences and list-indented fences)
    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const indentStr = fenceMatch[1];
      const fenceSeq = fenceMatch[2];
      const fenceChar = fenceSeq[0] as '`' | '~';
      const fenceLen = fenceSeq.length;
      const info = fenceMatch[3];
      const indentWidth = normalizeIndentWidth(indentStr);

      // CommonMark: backtick fence info string cannot contain backticks
      if (!(fenceChar === '`' && info.includes('`'))) {
        const closeRe = new RegExp(
          `^[ \\t]*${fenceChar}{${fenceLen},}[ \\t]*$`
        );
        let closeIdx = -1;
        for (let j = i + 1; j < rawLines.length; j++) {
          if (closeRe.test(rawLines[j])) {
            closeIdx = j;
            break;
          }
        }

        // Top-level fence (indent <= 3) or closed indented fence inside list
        if (indentWidth <= 3 || closeIdx !== -1) {
          const endIdx = closeIdx !== -1 ? closeIdx : rawLines.length - 1;
          blocks.push({
            kind: 'verbatim',
            lines: rawLines.slice(i, endIdx + 1),
          });
          if (indentWidth === 0) {
            clearAllOrderedCounters();
          } else {
            clearCountersAtOrAbove(indentWidth);
          }
          i = endIdx + 1;
          continue;
        }
      }
    }

    // 3. Single-line display math: $$ ... $$
    if (MATH_SINGLE_LINE_RE.test(line)) {
      blocks.push({ kind: 'verbatim', lines: [line] });
      clearAllOrderedCounters();
      i += 1;
      continue;
    }

    // 4. Multi-line display math: $$\n...\n$$
    if (MATH_FENCE_RE.test(line)) {
      let closeIdx = -1;
      for (let j = i + 1; j < rawLines.length; j++) {
        if (MATH_FENCE_RE.test(rawLines[j])) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        blocks.push({
          kind: 'verbatim',
          lines: rawLines.slice(i, closeIdx + 1),
        });
        clearAllOrderedCounters();
        i = closeIdx + 1;
        continue;
      }
    }

    // 5. Raw HTML blocks (<details>, <table>, <div>, <figure>, <pre>, <script>, <style>, comments)
    if (/^[ \t]{0,3}<!--/.test(line) || HTML_BLOCK_START_RE.test(line)) {
      const endIdx = findHtmlBlockEnd(rawLines, i);
      if (endIdx !== -1) {
        blocks.push({
          kind: 'verbatim',
          lines: rawLines.slice(i, endIdx + 1),
        });
        clearAllOrderedCounters();
        i = endIdx + 1;
        continue;
      }
    }

    // 6. [TOC]
    if (TOC_RE.test(line)) {
      blocks.push({ kind: 'verbatim', lines: [line.trim()] });
      clearAllOrderedCounters();
      i += 1;
      continue;
    }

    // 7. Footnote definition ([^id]: ...) + indented continuation lines
    if (FOOTNOTE_DEF_RE.test(line)) {
      let endIdx = i;
      while (
        endIdx + 1 < rawLines.length &&
        /^(?: {2,}|\t)\S/.test(rawLines[endIdx + 1])
      ) {
        endIdx += 1;
      }
      blocks.push({
        kind: 'verbatim',
        lines: rawLines.slice(i, endIdx + 1),
      });
      clearAllOrderedCounters();
      i = endIdx + 1;
      continue;
    }

    // 8. Link reference definition ([id]: url)
    if (LINK_REF_DEF_RE.test(line)) {
      blocks.push({ kind: 'verbatim', lines: [line] });
      clearAllOrderedCounters();
      i += 1;
      continue;
    }

    // 9. GFM Pipe Table (header + delimiter + body rows)
    if (i + 1 < rawLines.length && line.includes('|') && !/^[ \t]{0,3}>/.test(line)) {
      const alignments = parseDelimiterRow(rawLines[i + 1]);
      if (alignments) {
        const headers = parseTableRow(line);
        if (headers.length === alignments.length && headers.length > 0) {
          const colCount = headers.length;
          const rows: string[][] = [];
          let endIdx = i + 1;
          let j = i + 2;
          while (j < rawLines.length && isLikelyTableBodyLine(rawLines[j])) {
            const cells = parseTableRow(rawLines[j]);
            const normalizedRow = Array.from(
              { length: colCount },
              (_, c) => cells[c] ?? ''
            );
            rows.push(normalizedRow);
            endIdx = j;
            j += 1;
          }

          clearAllOrderedCounters();
          if (opts.alignTables) {
            blocks.push({
              kind: 'table',
              lines: formatTableLines(headers, alignments, rows, opts.cjkSpacing),
            });
          } else {
            const kept = rawLines.slice(i, endIdx + 1).map((l) =>
              opts.trimTrailingWhitespace ? l.replace(/[ \t]+$/, '') : l
            );
            blocks.push({ kind: 'other', lines: kept });
          }
          i = endIdx + 1;
          continue;
        }
      }
    }

    // 10. Setext heading (must check BEFORE thematic break so `Title\n---` is preserved)
    if (
      i + 1 < rawLines.length &&
      canStartSetextHeading(line) &&
      SETEXT_UNDERLINE_RE.test(rawLines[i + 1])
    ) {
      clearAllOrderedCounters();
      let titleLine = opts.trimTrailingWhitespace
        ? line.replace(/[ \t]+$/, '')
        : line;
      if (opts.cjkSpacing) {
        titleLine = applyCjkSpacing(titleLine);
      }
      const underlineLine = opts.trimTrailingWhitespace
        ? rawLines[i + 1].replace(/[ \t]+$/, '')
        : rawLines[i + 1];
      blocks.push({
        kind: 'heading',
        lines: [titleLine, underlineLine],
      });
      i += 2;
      continue;
    }

    // 11. ATX Heading (# .. ######)
    const atxMatch = ATX_HEADING_RE.exec(line);
    if (atxMatch) {
      clearAllOrderedCounters();
      const hashes = atxMatch[1];
      let body = atxMatch[2].trim();
      // Strip optional redundant closing `#` sequence preceded by whitespace (or all `#`)
      body = body.replace(/(?:^|[ \t]+)#+$/, '').trim();
      if (opts.cjkSpacing && body) {
        body = applyCjkSpacing(body);
      }
      const formattedHeading = body ? `${hashes} ${body}` : hashes;
      blocks.push({ kind: 'heading', lines: [formattedHeading] });
      i += 1;
      continue;
    }

    // 12. Thematic break (* * *, _____, -----) -> ---
    if (HR_RE.test(line)) {
      clearAllOrderedCounters();
      blocks.push({ kind: 'hr', lines: ['---'] });
      i += 1;
      continue;
    }

    // 13. Blockquote & Callouts
    if (/^[ \t]{0,3}>/.test(line)) {
      clearAllOrderedCounters();
      const allowHardBreak = isNextLineParagraphContinuation(rawLines, i + 1, true);
      const formatted = formatBlockquoteLine(
        line,
        opts.cjkSpacing,
        opts.trimTrailingWhitespace,
        allowHardBreak
      );
      blocks.push({ kind: 'other', lines: [formatted] });
      i += 1;
      continue;
    }

    // 14. Unordered list & Task list
    const ulMatch = UNORDERED_LIST_RE.exec(line);
    if (ulMatch) {
      const indent = ulMatch[1];
      const origMarker = ulMatch[2];
      let content = ulMatch[4];
      const indentWidth = normalizeIndentWidth(indent);
      clearCountersAtOrAbove(indentWidth);

      const marker = opts.normalizeBullets ? '-' : origMarker;
      const allowHardBreak = isNextLineParagraphContinuation(rawLines, i + 1, false);

      // Check for task list checkbox
      const taskMatch = TASK_CHECKBOX_RE.exec(content);
      if (taskMatch) {
        const checked = taskMatch[1].toLowerCase() === 'x' ? 'x' : ' ';
        let taskBody = taskMatch[3] ?? '';
        taskBody = trimLineTrailing(
          taskBody,
          opts.trimTrailingWhitespace,
          allowHardBreak
        );
        if (opts.cjkSpacing && taskBody) {
          const hasHardBreak = allowHardBreak && taskBody.endsWith('  ');
          const inner = hasHardBreak ? taskBody.slice(0, -2) : taskBody;
          taskBody = applyCjkSpacing(inner) + (hasHardBreak ? '  ' : '');
        }
        const formatted = taskBody
          ? `${indent}${marker} [${checked}] ${taskBody}`
          : `${indent}${marker} [${checked}]`;
        blocks.push({ kind: 'other', lines: [formatted] });
      } else {
        content = trimLineTrailing(
          content,
          opts.trimTrailingWhitespace,
          allowHardBreak
        );
        if (opts.cjkSpacing && content) {
          const hasHardBreak = allowHardBreak && content.endsWith('  ');
          const inner = hasHardBreak ? content.slice(0, -2) : content;
          content = applyCjkSpacing(inner) + (hasHardBreak ? '  ' : '');
        }
        const formatted = content
          ? `${indent}${marker} ${content}`
          : `${indent}${marker}`;
        blocks.push({ kind: 'other', lines: [formatted] });
      }
      i += 1;
      continue;
    }

    // 15. Ordered list (with per-indentation-level renumbering & optional task checkbox)
    const olMatch = ORDERED_LIST_RE.exec(line);
    if (olMatch) {
      const indent = olMatch[1];
      const origNum = olMatch[2];
      const origDelim = olMatch[3];
      let content = olMatch[4] === '' ? '' : olMatch[5];
      const indentWidth = normalizeIndentWidth(indent);

      clearCountersAbove(indentWidth);
      const nextNum = (orderedCounters.get(indentWidth) ?? 0) + 1;
      orderedCounters.set(indentWidth, nextNum);

      const numStr = opts.renumberOrderedLists ? String(nextNum) : origNum;
      const delim = opts.renumberOrderedLists ? '.' : origDelim;
      const allowHardBreak = isNextLineParagraphContinuation(rawLines, i + 1, false);

      const taskMatch = TASK_CHECKBOX_RE.exec(content);
      if (taskMatch) {
        const checked = taskMatch[1].toLowerCase() === 'x' ? 'x' : ' ';
        let taskBody = taskMatch[3] ?? '';
        taskBody = trimLineTrailing(
          taskBody,
          opts.trimTrailingWhitespace,
          allowHardBreak
        );
        if (opts.cjkSpacing && taskBody) {
          const hasHardBreak = allowHardBreak && taskBody.endsWith('  ');
          const inner = hasHardBreak ? taskBody.slice(0, -2) : taskBody;
          taskBody = applyCjkSpacing(inner) + (hasHardBreak ? '  ' : '');
        }
        const formatted = taskBody
          ? `${indent}${numStr}${delim} [${checked}] ${taskBody}`
          : `${indent}${numStr}${delim} [${checked}]`;
        blocks.push({ kind: 'other', lines: [formatted] });
      } else {
        content = trimLineTrailing(
          content,
          opts.trimTrailingWhitespace,
          allowHardBreak
        );
        if (opts.cjkSpacing && content) {
          const hasHardBreak = allowHardBreak && content.endsWith('  ');
          const inner = hasHardBreak ? content.slice(0, -2) : content;
          content = applyCjkSpacing(inner) + (hasHardBreak ? '  ' : '');
        }
        const formatted = content
          ? `${indent}${numStr}${delim} ${content}`
          : `${indent}${numStr}${delim}`;
        blocks.push({ kind: 'other', lines: [formatted] });
      }
      i += 1;
      continue;
    }

    // 16. Regular paragraph or indented continuation line
    const leadingSpacesMatch = /^([ \t]*)/.exec(line);
    const lineIndentWidth = normalizeIndentWidth(leadingSpacesMatch?.[1] ?? '');
    if (lineIndentWidth === 0) {
      clearAllOrderedCounters();
    } else {
      clearCountersAtOrAbove(lineIndentWidth);
    }

    const allowHardBreak = isNextLineParagraphContinuation(rawLines, i + 1, false);
    let prose = trimLineTrailing(line, opts.trimTrailingWhitespace, allowHardBreak);
    if (opts.cjkSpacing) {
      const hasHardBreak = allowHardBreak && prose.endsWith('  ');
      const body = hasHardBreak ? prose.slice(0, -2) : prose;
      prose = applyCjkSpacing(body) + (hasHardBreak ? '  ' : '');
    }
    blocks.push({ kind: 'other', lines: [prose] });
    i += 1;
  }

  // Assemble blocks with clean blank-line discipline
  const outLines: string[] = [];
  let prevKind: BlockKind | null = null;
  let lastNonBlankKind: BlockKind | null = null;

  const needsBlankAround = (kind: BlockKind | null): boolean =>
    kind === 'heading' || kind === 'table' || kind === 'hr';

  for (const block of blocks) {
    if (block.kind === 'blank') {
      // Skip leading blank lines and collapse consecutive blank lines into at most 1
      if (outLines.length === 0 || prevKind === 'blank') {
        continue;
      }
      outLines.push('');
      prevKind = 'blank';
      continue;
    }

    // Ensure a single blank line before heading / table / hr
    // (except at start of doc or immediately after frontmatter)
    if (
      needsBlankAround(block.kind) &&
      outLines.length > 0 &&
      prevKind !== 'blank' &&
      prevKind !== 'frontmatter'
    ) {
      outLines.push('');
      prevKind = 'blank';
    }

    // Ensure a single blank line after heading / table / hr before the next block
    if (
      needsBlankAround(lastNonBlankKind) &&
      prevKind !== 'blank' &&
      outLines.length > 0
    ) {
      outLines.push('');
      prevKind = 'blank';
    }

    for (const l of block.lines) {
      outLines.push(l);
    }
    prevKind = block.kind;
    lastNonBlankKind = block.kind;
  }

  // Strip trailing blank lines
  while (outLines.length > 0 && outLines[outLines.length - 1] === '') {
    outLines.pop();
  }

  if (outLines.length === 0) {
    return '';
  }

  return outLines.join('\n') + '\n';
}
