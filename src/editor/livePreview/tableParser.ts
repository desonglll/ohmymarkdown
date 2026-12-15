import DOMPurify from 'dompurify';
import katex from 'katex';
import { scanDocumentStructure, type DocumentStructure } from './documentAnalysis';
import { replaceEmojiShortcodes } from './emojiMap';

export type TableAlignment = 'left' | 'center' | 'right' | null;

export interface ParsedTable {
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  headers: string[];
  alignments: TableAlignment[];
  rows: string[][];
}

const DELIMITER_CELL_RE = /^:?-{1,}:?$/;

/**
 * Split a single GFM table row into cell strings, respecting escaped pipes (\|)
 * and pipes inside inline code spans (`a|b`).
 */
export function parseTableRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  const cells: string[] = [];
  let current = '';
  let inCode = false;
  let codeTicks = 0;

  // Strip optional leading and trailing unescaped pipes
  let start = 0;
  let end = trimmed.length;
  if (trimmed[start] === '|') start += 1;
  if (end > start && trimmed[end - 1] === '|') {
    // Make sure trailing pipe is not escaped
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

    // Handle backslash escape outside code spans
    if (!inCode && ch === '\\' && i + 1 < end) {
      const next = trimmed[i + 1];
      if (next === '|') {
        current += '\\|';
        i += 1;
        continue;
      }
      current += ch + next;
      i += 1;
      continue;
    }

    // Track inline code spans so pipes inside `...` don't split cells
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
 * Returns null if the line is not a valid GFM table delimiter row.
 */
export function parseDelimiterRow(line: string): TableAlignment[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return null;
  if (!trimmed.includes('|') && !DELIMITER_CELL_RE.test(trimmed)) return null;
  // Require at least one pipe so a single `---` thematic break is never parsed as a 1-col table
  if (!trimmed.includes('|')) return null;

  const rawCells = parseTableRow(trimmed);
  if (rawCells.length === 0) return null;

  const alignments: TableAlignment[] = [];
  for (const cell of rawCells) {
    const c = cell.trim();
    if (!DELIMITER_CELL_RE.test(c)) {
      return null;
    }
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
  if (!trimmed) return false;
  if (!trimmed.includes('|')) return false;
  if (/^[ \t]{0,3}(?:#{1,6}[ \t]|>|```|~~~|\$\$)/.test(lineText)) return false;
  return true;
}

/**
 * Parse all GFM tables in a Markdown document (skipping frontmatter, code, math, HTML blocks).
 */
export function parseMarkdownTables(
  docText: string,
  precomputedStructure?: DocumentStructure
): ParsedTable[] {
  if (!docText) return [];

  const structure = precomputedStructure ?? scanDocumentStructure(docText);
  const { lines, protectedLines } = structure;
  const tables: ParsedTable[] = [];

  let i = 0;
  while (i < lines.length - 1) {
    const headerLine = lines[i];
    const delimLine = lines[i + 1];

    if (
      protectedLines.has(headerLine.number) ||
      protectedLines.has(delimLine.number)
    ) {
      i += 1;
      continue;
    }

    if (!headerLine.text.includes('|')) {
      i += 1;
      continue;
    }

    const alignments = parseDelimiterRow(delimLine.text);
    if (!alignments) {
      i += 1;
      continue;
    }

    const headers = parseTableRow(headerLine.text);
    if (headers.length !== alignments.length || headers.length === 0) {
      i += 1;
      continue;
    }

    const colCount = headers.length;
    const rows: string[][] = [];
    let endIdx = i + 1;

    let j = i + 2;
    while (j < lines.length) {
      const bodyLine = lines[j];
      if (protectedLines.has(bodyLine.number)) break;
      if (!isLikelyTableBodyLine(bodyLine.text)) break;

      const parsedCells = parseTableRow(bodyLine.text);
      const normalized = new Array<string>(colCount);
      for (let c = 0; c < colCount; c++) {
        normalized[c] = parsedCells[c] ?? '';
      }
      rows.push(normalized);
      endIdx = j;
      j += 1;
    }

    tables.push({
      from: headerLine.from,
      to: lines[endIdx].to,
      startLine: headerLine.number,
      endLine: lines[endIdx].number,
      headers,
      alignments,
      rows,
    });

    i = endIdx + 1;
  }

  return tables;
}

/**
 * Escape unescaped pipes outside inline code spans when serializing table cells.
 */
function sanitizeCellForSerialization(cell: string): string {
  const singleLine = cell.replace(/\r?\n/g, '<br>');
  let out = '';
  let inCode = false;
  for (let i = 0; i < singleLine.length; i++) {
    const ch = singleLine[i];
    if (ch === '`') {
      inCode = !inCode;
      out += ch;
      continue;
    }
    if (!inCode && ch === '\\' && singleLine[i + 1] === '|') {
      out += '\\|';
      i += 1;
      continue;
    }
    if (!inCode && ch === '|') {
      out += '\\|';
      continue;
    }
    out += ch;
  }
  return out.trim();
}

function formatDelimiterCell(alignment: TableAlignment, width: number): string {
  const minW = Math.max(3, width);
  if (alignment === 'center') {
    return ':' + '-'.repeat(Math.max(1, minW - 2)) + ':';
  }
  if (alignment === 'left') {
    return ':' + '-'.repeat(Math.max(2, minW - 1));
  }
  if (alignment === 'right') {
    return '-'.repeat(Math.max(2, minW - 1)) + ':';
  }
  return '-'.repeat(minW);
}

/**
 * Serialize a structured table cleanly back to nicely aligned GFM Markdown.
 */
export function serializeMarkdownTable(
  table: Pick<ParsedTable, 'headers' | 'alignments' | 'rows'>
): string {
  const colCount = Math.max(1, table.headers.length);
  const headers = Array.from({ length: colCount }, (_, c) =>
    sanitizeCellForSerialization(table.headers[c] ?? '')
  );
  const alignments: TableAlignment[] = Array.from(
    { length: colCount },
    (_, c) => table.alignments[c] ?? null
  );
  const rows = table.rows.map((r) =>
    Array.from({ length: colCount }, (_, c) =>
      sanitizeCellForSerialization(r[c] ?? '')
    )
  );

  // Compute column widths for clean readability
  const widths = new Array<number>(colCount).fill(3);
  for (let c = 0; c < colCount; c++) {
    widths[c] = Math.max(widths[c], headers[c].length);
    for (const r of rows) {
      widths[c] = Math.max(widths[c], r[c].length);
    }
  }

  const formatRow = (cells: string[]): string =>
    '| ' +
    cells.map((cell, c) => cell.padEnd(widths[c], ' ')).join(' | ') +
    ' |';

  const headerLine = formatRow(headers);
  const delimLine =
    '| ' +
    alignments
      .map((align, c) => formatDelimiterCell(align, widths[c]))
      .join(' | ') +
    ' |';
  const bodyLines = rows.map(formatRow);

  return [headerLine, delimLine, ...bodyLines].join('\n');
}

/**
 * Immutable helpers for interactive table mutations.
 */
export function updateTableCell(
  table: ParsedTable,
  rowIndex: number, // -1 for header row, 0..N-1 for body rows
  colIndex: number,
  value: string
): ParsedTable {
  if (rowIndex === -1) {
    const headers = [...table.headers];
    headers[colIndex] = value;
    return { ...table, headers };
  }
  const rows = table.rows.map((r, idx) =>
    idx === rowIndex ? r.map((c, ci) => (ci === colIndex ? value : c)) : r
  );
  return { ...table, rows };
}

export function setTableColumnAlignment(
  table: ParsedTable,
  colIndex: number,
  alignment: TableAlignment
): ParsedTable {
  const alignments = table.alignments.map((a, idx) =>
    idx === colIndex ? alignment : a
  );
  return { ...table, alignments };
}

export function addTableRow(
  table: ParsedTable,
  afterRowIndex?: number
): ParsedTable {
  const emptyRow = new Array<string>(table.headers.length).fill('');
  const rows = [...table.rows];
  if (afterRowIndex === undefined || afterRowIndex < 0 || afterRowIndex >= rows.length) {
    rows.push(emptyRow);
  } else {
    rows.splice(afterRowIndex + 1, 0, emptyRow);
  }
  return { ...table, rows };
}

export function removeTableRow(
  table: ParsedTable,
  rowIndex?: number
): ParsedTable {
  if (table.rows.length <= 1) return table;
  const idx =
    rowIndex !== undefined && rowIndex >= 0 && rowIndex < table.rows.length
      ? rowIndex
      : table.rows.length - 1;
  const rows = table.rows.filter((_, i) => i !== idx);
  return { ...table, rows };
}

export function addTableColumn(
  table: ParsedTable,
  afterColIndex?: number
): ParsedTable {
  const insertAt =
    afterColIndex !== undefined &&
    afterColIndex >= 0 &&
    afterColIndex < table.headers.length
      ? afterColIndex + 1
      : table.headers.length;

  const headers = [...table.headers];
  headers.splice(insertAt, 0, `Column ${headers.length + 1}`);

  const alignments = [...table.alignments];
  alignments.splice(insertAt, 0, null);

  const rows = table.rows.map((r) => {
    const copy = [...r];
    copy.splice(insertAt, 0, '');
    return copy;
  });

  return { ...table, headers, alignments, rows };
}

export function removeTableColumn(
  table: ParsedTable,
  colIndex?: number
): ParsedTable {
  if (table.headers.length <= 1) return table;
  const idx =
    colIndex !== undefined && colIndex >= 0 && colIndex < table.headers.length
      ? colIndex
      : table.headers.length - 1;

  return {
    ...table,
    headers: table.headers.filter((_, i) => i !== idx),
    alignments: table.alignments.filter((_, i) => i !== idx),
    rows: table.rows.map((r) => r.filter((_, i) => i !== idx)),
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Count contiguous backslashes immediately preceding `index` in `text`.
 * Odd count means the character at `index` is escaped; even count means it is unescaped.
 */
export function countPrecedingBackslashes(text: string, index: number): number {
  let count = 0;
  let i = index - 1;
  while (i >= 0 && text.charCodeAt(i) === 92 /* '\\' */) {
    count += 1;
    i -= 1;
  }
  return count;
}

/**
 * Heuristic to prevent currency strings like `"Costs $5 ($USD)"`, `"$5 and $10"`,
 * `"$5 to $foo"`, or `"$5$10"` from being misparsed as inline LaTeX math while
 * preserving real math expressions like `"$a^2 + b^2$"`, `"$2x + 1$"`, `"$1 + 2 = 3$"`.
 */
export function isLikelyCurrencyMath(inner: string, afterChar: string): boolean {
  if (!inner) return true;

  // Closing `$` immediately followed by a digit (e.g. `$5$10`, `$5+$10`, `$5 and $10`)
  if (afterChar && /^[0-9]/.test(afterChar)) {
    return true;
  }

  // Pandoc/Typora inline math must not start or end with whitespace (catches `$5 and $10`, `$5 to $foo`)
  if (/^\s|\s$/.test(inner)) {
    return true;
  }

  // Starts with a currency-like numeric value
  if (/^\d[\d,]*(?:\.\d+)?(?:[kKmMbB])?(?=$|[\s(\[{,;:\-–—/])/.test(inner)) {
    // Ends with opening punctuation or separator (e.g. `$5 (` in `Costs $5 ($USD)`)
    if (/[(\[{,;:\-–—/]$/.test(inner)) {
      return true;
    }

    // Unbalanced parentheses without LaTeX commands (e.g. `$5 (about`)
    let parenBalance = 0;
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === '(') parenBalance += 1;
      else if (inner[i] === ')') parenBalance -= 1;
    }
    if (parenBalance !== 0 && !inner.includes('\\')) {
      return true;
    }

    // Contains whitespace + multi-letter prose word with no LaTeX operators/commands
    if (
      /\s/.test(inner) &&
      !inner.includes('\\') &&
      !/[=<>^_+\-*/]/.test(inner) &&
      /\s[A-Za-z]{2,}\b/.test(inner)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Scan a single line (or inline slice) for valid inline math `$...$` spans.
 * Respects even/odd backslash escaping (`\\$x$` IS math, `\$x$` is literal),
 * ignores `$$`, and skips currency expressions via `isLikelyCurrencyMath`.
 */
export function findInlineMathSpans(
  text: string
): Array<{ from: number; to: number; tex: string }> {
  const spans: Array<{ from: number; to: number; tex: string }> = [];
  const len = text.length;
  let i = 0;

  while (i < len) {
    if (text[i] !== '$') {
      i += 1;
      continue;
    }

    // Odd preceding backslashes -> escaped literal `\$`
    if (countPrecedingBackslashes(text, i) % 2 === 1) {
      i += 1;
      continue;
    }

    // Skip `$$` (display math delimiter, not inline `$...$`)
    if (i + 1 < len && text[i + 1] === '$') {
      while (i < len && text[i] === '$') i += 1;
      continue;
    }

    // Find next unescaped single `$` on the same line
    let closeIdx = -1;
    for (let j = i + 1; j < len; j++) {
      const ch = text[j];
      if (ch === '\n') break;
      if (ch === '$') {
        if (countPrecedingBackslashes(text, j) % 2 === 1) {
          continue;
        }
        // `$$` cannot close an inline `$` span
        if (j + 1 < len && text[j + 1] === '$') {
          break;
        }
        closeIdx = j;
        break;
      }
    }

    if (closeIdx === -1) {
      i += 1;
      continue;
    }

    const inner = text.slice(i + 1, closeIdx);
    const afterChar = closeIdx + 1 < len ? text[closeIdx + 1] : '';
    if (isLikelyCurrencyMath(inner, afterChar)) {
      // Advance past opening `$` only so later `$x^2$` on the same line can still match
      i += 1;
      continue;
    }

    spans.push({ from: i, to: closeIdx + 1, tex: inner });
    i = closeIdx + 1;
  }

  return spans;
}

/**
 * Render inline Markdown inside a table cell to safe sanitized HTML:
 * bold, italic, code, strikethrough, highlight, sub/sup, inline KaTeX math,
 * links, emoji shortcodes, and escaped pipes (\| -> |).
 */
export function renderTableCellInlineHtml(rawCell: string): string {
  if (!rawCell) return '';

  // Unescape escaped pipe for display
  let text = rawCell.replace(/\\\|/g, '|');

  // Protect inline code spans & inline math spans with placeholders
  const placeholders: string[] = [];
  const stash = (html: string): string => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `\uE000${idx}\uE001`;
  };

  // 1. Inline code spans
  text = text.replace(/(`+)([^`]+?)\1/g, (_m, _ticks, code: string) => {
    return stash(`<code>${escapeHtml(code)}</code>`);
  });

  // 2. Inline math $...$ (not $$, respecting backslash parity & currency protection)
  const mathSpans = findInlineMathSpans(text);
  if (mathSpans.length > 0) {
    let rebuilt = '';
    let cursor = 0;
    for (const span of mathSpans) {
      rebuilt += text.slice(cursor, span.from);
      try {
        const rendered = katex.renderToString(span.tex, {
          displayMode: false,
          throwOnError: false,
          trust: false,
        });
        rebuilt += stash(rendered);
      } catch {
        rebuilt += stash(`<code>${escapeHtml(span.tex)}</code>`);
      }
      cursor = span.to;
    }
    rebuilt += text.slice(cursor);
    text = rebuilt;
  }

  // 3. Preserve simple safe inline tags like <br>, <kbd>, <u>, <sub>, <sup>, <mark>
  text = text.replace(/<br\s*\/?>/gi, () => stash('<br>'));
  text = text.replace(/<kbd>(.*?)<\/kbd>/gi, (_m, inner: string) =>
    stash(`<kbd>${escapeHtml(inner)}</kbd>`)
  );
  text = text.replace(/<u>(.*?)<\/u>/gi, (_m, inner: string) =>
    stash(`<u>${escapeHtml(inner)}</u>`)
  );

  // Escape remaining raw HTML characters
  text = escapeHtml(text);

  // 4. Links [label](url) — block protocol-relative URLs (//evil.com)
  text = text.replace(
    /\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g,
    (_m, label: string, url: string, title?: string) => {
      const safeUrl = /^(?:https?:|mailto:|#|\/(?!\/))/i.test(url) ? url : '#';
      const titleAttr = title ? ` title="${title}"` : '';
      return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer"${titleAttr}>${label}</a>`;
    }
  );

  // 5. Formatting (Unicode-aware intraword underscore protection for CJK & Latin)
  text = text
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(
      /(?<![\p{L}\p{N}_\\])___(?!_)(?!\s)(.+?)(?<!\s)(?<!_)___(?![\p{L}\p{N}_])/gu,
      '<strong><em>$1</em></strong>'
    )
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(
      /(?<![\p{L}\p{N}_\\])__(?!_)(?!\s)(.+?)(?<!\s)(?<!_)__(?![\p{L}\p{N}_])/gu,
      '<strong>$1</strong>'
    )
    .replace(/~~(.+?)~~/g, '<del>$1</del>')
    .replace(/==(.+?)==/g, '<mark>$1</mark>')
    .replace(/(?<!~)~([^~\s][^~]*?)~(?!~)/g, '<sub>$1</sub>')
    .replace(/\^([^^\s][^^]*?)\^/g, '<sup>$1</sup>')
    .replace(/(?<!\*)\*([^*\s][^*]*?)\*(?!\*)/g, '<em>$1</em>')
    .replace(
      /(?<![\p{L}\p{N}_\\])_(?!_)(?!\s)([^_\n]+?)(?<!\s)(?<!_)_(?![\p{L}\p{N}_])/gu,
      '<em>$1</em>'
    );

  // 6. Emoji shortcodes
  text = replaceEmojiShortcodes(text);

  // Restore placeholders
  text = text.replace(/\uE000(\d+)\uE001/g, (_m, idxStr: string) => {
    return placeholders[Number(idxStr)] ?? '';
  });

  if (DOMPurify && DOMPurify.isSupported) {
    return DOMPurify.sanitize(text, {
      ADD_TAGS: ['mark', 'kbd', 'u', 'sub', 'sup', 'del'],
      ADD_ATTR: ['target', 'rel', 'aria-hidden', 'style'],
      FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed'],
    });
  }

  return text;
}
