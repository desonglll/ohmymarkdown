import type { DocumentStats, OutlineItem } from '@/types';
import { replaceEmojiShortcodes } from './emojiMap';

export interface LineInfo {
  /** 1-based line number */
  number: number;
  /** 0-based start character offset */
  from: number;
  /** 0-based end character offset (excluding line break) */
  to: number;
  /** Raw line text without trailing \r or \n */
  text: string;
}

export interface FrontmatterBlock {
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  rawYaml: string;
  entries: Array<{ key: string; value: string }>;
}

export interface FencedCodeBlock {
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  fenceChar: '`' | '~';
  fenceLen: number;
  /** Leading visual indentation columns of the opening fence (0 for top-level, >0 when nested inside a list) */
  indentSpaces: number;
  language: string;
  info: string;
  code: string;
  codeFrom: number;
  codeTo: number;
  closed: boolean;
}

export interface MathBlock {
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  tex: string;
  closed: boolean;
  singleLine: boolean;
}

export interface HtmlBlock {
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  tagName: string;
  html: string;
}

export interface ThematicBreakBlock {
  from: number;
  to: number;
  line: number;
}

export interface TocBlock {
  from: number;
  to: number;
  line: number;
}

export interface SetextHeadingBlock {
  from: number;
  to: number;
  headingLine: number;
  underlineLine: number;
  level: 1 | 2;
  text: string;
}

export interface DocumentStructure {
  lines: LineInfo[];
  frontmatter: FrontmatterBlock | null;
  codeBlocks: FencedCodeBlock[];
  mathBlocks: MathBlock[];
  htmlBlocks: HtmlBlock[];
  thematicBreaks: ThematicBreakBlock[];
  tocBlocks: TocBlock[];
  setextHeadings: SetextHeadingBlock[];
  /** 1-based line numbers belonging to frontmatter, code blocks, or math blocks */
  protectedLines: Set<number>;
}

const FENCE_OPEN_RE = /^([ \t]{0,12})(`{3,}|~{3,})([^\n]*)$/;
const MATH_OPEN_RE = /^[ \t]{0,12}\$\$[ \t]*$/;
const MATH_SINGLE_LINE_RE = /^[ \t]{0,12}\$\$(.+?)\$\$[ \t]*$/;
const HR_RE = /^[ \t]{0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const TOC_RE = /^[ \t]{0,3}\[TOC\][ \t]*$/i;
const SETEXT_RE = /^[ \t]{0,3}(=+|-+)[ \t]*$/;
const ATX_RE = /^[ \t]{0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const HTML_BLOCK_START_RE =
  /^[ \t]{0,3}<(details|div|table|figure|video|audio)(?=[\s>/]|$)/i;

/**
 * Split document text into LineInfo records with exact character offsets,
 * supporting both \n and \r\n line endings.
 */
export function splitLinesWithOffsets(docText: string): LineInfo[] {
  const lines: LineInfo[] = [];
  if (docText.length === 0) {
    return [{ number: 1, from: 0, to: 0, text: '' }];
  }

  let offset = 0;
  let lineNum = 1;
  const len = docText.length;

  while (offset <= len) {
    const nlIdx = docText.indexOf('\n', offset);
    if (nlIdx === -1) {
      const raw = docText.slice(offset);
      const hasCr = raw.endsWith('\r');
      const text = hasCr ? raw.slice(0, -1) : raw;
      lines.push({
        number: lineNum,
        from: offset,
        to: offset + text.length,
        text,
      });
      break;
    }

    const raw = docText.slice(offset, nlIdx);
    const hasCr = raw.endsWith('\r');
    const text = hasCr ? raw.slice(0, -1) : raw;
    lines.push({
      number: lineNum,
      from: offset,
      to: offset + text.length,
      text,
    });
    offset = nlIdx + 1;
    lineNum += 1;

    if (offset === len) {
      lines.push({
        number: lineNum,
        from: offset,
        to: offset,
        text: '',
      });
      break;
    }
  }

  return lines;
}

/**
 * Parse simple YAML key-value pairs for displaying Typora frontmatter cards.
 */
export function parseFrontmatterYaml(
  yaml: string
): Array<{ key: string; value: string }> {
  const entries: Array<{ key: string; value: string }> = [];
  const rawLines = yaml.split(/\r?\n/);

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const kvMatch = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (kvMatch) {
      const key = kvMatch[1].trim();
      let value = kvMatch[2].trim();

      // Collect indented YAML array items on following lines if value is empty
      if (!value) {
        const listItems: string[] = [];
        while (i + 1 < rawLines.length) {
          const next = rawLines[i + 1];
          const itemMatch = /^\s+-\s+(.*)$/.exec(next);
          if (itemMatch) {
            listItems.push(itemMatch[1].trim().replace(/^['"]|['"]$/g, ''));
            i += 1;
          } else {
            break;
          }
        }
        if (listItems.length > 0) {
          value = listItems.join(', ');
        }
      } else {
        // Strip surrounding quotes or inline brackets cleanly
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
      }

      entries.push({ key, value });
    }
  }

  return entries;
}

/**
 * Strip inline Markdown formatting from heading text for clean Outline & TOC display.
 */
export function stripInlineMarkdown(text: string): string {
  const cleaned = text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*\*|___)(.+?)\1/g, '$2')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(~~|==)(.+?)\1/g, '$2')
    .replace(/(\*|_)(.+?)\1/g, '$2')
    .replace(/<[^>]+>/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!~^])/g, '$1')
    .trim();
  return replaceEmojiShortcodes(cleaned);
}

/**
 * Create a clean URL/anchor slug from heading text.
 */
export function slugifyHeading(text: string): string {
  const base = text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return base || 'section';
}

function canStartSetextHeading(lineText: string): boolean {
  const trimmed = lineText.trim();
  if (!trimmed) return false;
  if (ATX_RE.test(lineText)) return false;
  if (/^[ \t]{0,3}>/.test(lineText)) return false;
  if (/^[ \t]{0,3}(?:[-*+]|\d+[.)])[ \t]+/.test(lineText)) return false;
  if (HR_RE.test(lineText)) return false;
  if (TOC_RE.test(lineText)) return false;
  if (FENCE_OPEN_RE.test(lineText)) return false;
  if (MATH_OPEN_RE.test(lineText) || MATH_SINGLE_LINE_RE.test(lineText)) return false;
  if (HTML_BLOCK_START_RE.test(lineText)) return false;
  if (trimmed.startsWith('|') && trimmed.endsWith('|')) return false;
  return true;
}

/**
 * Scan document into structural blocks (frontmatter, fenced code, display math,
 * HTML blocks, thematic breaks, [TOC], Setext headings) in a single clean pass.
 */
export function scanDocumentStructure(docText: string): DocumentStructure {
  const lines = splitLinesWithOffsets(docText);
  const protectedLines = new Set<number>();
  const codeBlocks: FencedCodeBlock[] = [];
  const mathBlocks: MathBlock[] = [];
  const htmlBlocks: HtmlBlock[] = [];
  const thematicBreaks: ThematicBreakBlock[] = [];
  const tocBlocks: TocBlock[] = [];
  const setextHeadings: SetextHeadingBlock[] = [];
  let frontmatter: FrontmatterBlock | null = null;

  let i = 0;

  // 1. YAML Frontmatter strictly starting on line 1
  if (lines.length >= 2 && /^---[ \t]*$/.test(lines[0].text)) {
    let closeIdx = -1;
    for (let j = 1; j < lines.length; j++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[j].text)) {
        closeIdx = j;
        break;
      }
    }
    if (closeIdx !== -1) {
      const rawYaml = lines
        .slice(1, closeIdx)
        .map((l) => l.text)
        .join('\n');
      frontmatter = {
        from: lines[0].from,
        to: lines[closeIdx].to,
        startLine: 1,
        endLine: lines[closeIdx].number,
        rawYaml,
        entries: parseFrontmatterYaml(rawYaml),
      };
      for (let ln = 1; ln <= lines[closeIdx].number; ln++) {
        protectedLines.add(ln);
      }
      i = closeIdx + 1;
    }
  }

  while (i < lines.length) {
    const line = lines[i];

    // 2. Fenced code blocks (``` or ~~~, including blocks nested inside indented list items)
    const fenceMatch = FENCE_OPEN_RE.exec(line.text);
    if (fenceMatch) {
      const rawIndent = fenceMatch[1];
      const indentSpaces = rawIndent.replace(/\t/g, '  ').length;
      const fenceSeq = fenceMatch[2];
      const fenceChar = fenceSeq[0] as '`' | '~';
      const fenceLen = fenceSeq.length;
      const info = fenceMatch[3].trim();

      // CommonMark: backtick info string cannot contain backticks
      if (!(fenceChar === '`' && info.includes('`'))) {
        const language = info.split(/\s+/)[0]?.toLowerCase() ?? '';
        const closeRe = new RegExp(`^[ \\t]{0,12}${fenceChar}{${fenceLen},}[ \\t]*$`);
        let closeIdx = -1;
        for (let j = i + 1; j < lines.length; j++) {
          if (closeRe.test(lines[j].text)) {
            closeIdx = j;
            break;
          }
        }
        const endIdx = closeIdx !== -1 ? closeIdx : lines.length - 1;
        const innerLines =
          closeIdx !== -1 ? lines.slice(i + 1, closeIdx) : lines.slice(i + 1);
        const stripIndent = (t: string): string => {
          if (indentSpaces <= 0) return t;
          let cols = 0;
          let cut = 0;
          while (cut < t.length && cols < indentSpaces) {
            if (t[cut] === ' ') {
              cols += 1;
              cut += 1;
            } else if (t[cut] === '\t') {
              cols += 2;
              cut += 1;
            } else {
              break;
            }
          }
          return t.slice(cut);
        };
        const code = innerLines.map((l) => stripIndent(l.text)).join('\n');
        const codeFrom =
          innerLines.length > 0 ? innerLines[0].from : line.to;
        const codeTo =
          innerLines.length > 0
            ? innerLines[innerLines.length - 1].to
            : line.to;

        codeBlocks.push({
          from: line.from,
          to: lines[endIdx].to,
          startLine: line.number,
          endLine: lines[endIdx].number,
          fenceChar,
          fenceLen,
          indentSpaces,
          language,
          info,
          code,
          codeFrom,
          codeTo,
          closed: closeIdx !== -1,
        });
        for (let ln = line.number; ln <= lines[endIdx].number; ln++) {
          protectedLines.add(ln);
        }
        i = endIdx + 1;
        continue;
      }
    }

    // 3. Single-line display math: $$ ... $$
    const singleMath = MATH_SINGLE_LINE_RE.exec(line.text);
    if (singleMath) {
      mathBlocks.push({
        from: line.from,
        to: line.to,
        startLine: line.number,
        endLine: line.number,
        tex: singleMath[1].trim(),
        closed: true,
        singleLine: true,
      });
      protectedLines.add(line.number);
      i += 1;
      continue;
    }

    // 4. Multi-line display math: $$\n...\n$$
    if (MATH_OPEN_RE.test(line.text)) {
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (MATH_OPEN_RE.test(lines[j].text)) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        const tex = lines
          .slice(i + 1, closeIdx)
          .map((l) => l.text)
          .join('\n')
          .trim();
        mathBlocks.push({
          from: line.from,
          to: lines[closeIdx].to,
          startLine: line.number,
          endLine: lines[closeIdx].number,
          tex,
          closed: true,
          singleLine: false,
        });
        for (let ln = line.number; ln <= lines[closeIdx].number; ln++) {
          protectedLines.add(ln);
        }
        i = closeIdx + 1;
        continue;
      }
    }

    // 5. Standalone HTML blocks (<details>, <div>, <table>, <figure>, <video>, <audio>)
    const htmlMatch = HTML_BLOCK_START_RE.exec(line.text);
    if (htmlMatch) {
      const tagName = htmlMatch[1].toLowerCase();
      const openTagRe = new RegExp(`<${tagName}(?=[\\s>/]|$)`, 'gi');
      const closeTagRe = new RegExp(`</${tagName}\\s*>`, 'gi');

      let depth = 0;
      let endIdx = -1;
      for (let j = i; j < lines.length; j++) {
        const t = lines[j].text;
        const opens = t.match(openTagRe)?.length ?? 0;
        const closes = t.match(closeTagRe)?.length ?? 0;
        depth += opens - closes;
        if (depth <= 0 && closes > 0) {
          endIdx = j;
          break;
        }
        // Self-closing single line e.g. <video ... />
        if (j === i && /\/>\s*$/.test(t)) {
          endIdx = j;
          break;
        }
      }

      if (endIdx !== -1) {
        const html = lines
          .slice(i, endIdx + 1)
          .map((l) => l.text)
          .join('\n');
        htmlBlocks.push({
          from: line.from,
          to: lines[endIdx].to,
          startLine: line.number,
          endLine: lines[endIdx].number,
          tagName,
          html,
        });
        for (let ln = line.number; ln <= lines[endIdx].number; ln++) {
          protectedLines.add(ln);
        }
        i = endIdx + 1;
        continue;
      }
    }

    // 6. Setext heading (must check BEFORE thematic break so `Heading\n---` isn't treated as HR)
    if (
      i + 1 < lines.length &&
      canStartSetextHeading(line.text) &&
      SETEXT_RE.test(lines[i + 1].text)
    ) {
      const underlineTrimmed = lines[i + 1].text.trim();
      const level: 1 | 2 = underlineTrimmed.startsWith('=') ? 1 : 2;
      setextHeadings.push({
        from: line.from,
        to: lines[i + 1].to,
        headingLine: line.number,
        underlineLine: lines[i + 1].number,
        level,
        text: stripInlineMarkdown(line.text),
      });
      i += 2;
      continue;
    }

    // 7. Thematic break (---, ***, ___)
    if (HR_RE.test(line.text)) {
      thematicBreaks.push({
        from: line.from,
        to: line.to,
        line: line.number,
      });
      i += 1;
      continue;
    }

    // 8. Standalone [TOC]
    if (TOC_RE.test(line.text)) {
      tocBlocks.push({
        from: line.from,
        to: line.to,
        line: line.number,
      });
      i += 1;
      continue;
    }

    i += 1;
  }

  return {
    lines,
    frontmatter,
    codeBlocks,
    mathBlocks,
    htmlBlocks,
    thematicBreaks,
    tocBlocks,
    setextHeadings,
    protectedLines,
  };
}

/**
 * Extract ATX & Setext headings into OutlineItem[], accurately ignoring
 * headings inside fenced code blocks, math blocks, HTML blocks, and YAML frontmatter.
 */
export function extractOutline(docText: string): OutlineItem[] {
  if (!docText) return [];

  const structure = scanDocumentStructure(docText);
  const setextByLine = new Map<number, SetextHeadingBlock>();
  for (const sh of structure.setextHeadings) {
    setextByLine.set(sh.headingLine, sh);
  }

  const items: OutlineItem[] = [];
  const slugCounts = new Map<string, number>();

  const makeUniqueId = (rawText: string): string => {
    const base = slugifyHeading(rawText);
    const count = slugCounts.get(base) ?? 0;
    slugCounts.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  };

  for (const line of structure.lines) {
    if (structure.protectedLines.has(line.number)) continue;

    // Setext heading
    const setext = setextByLine.get(line.number);
    if (setext) {
      const text = setext.text || line.text.trim();
      items.push({
        id: makeUniqueId(text),
        level: setext.level,
        text,
        line: line.number,
        from: line.from,
      });
      continue;
    }

    // ATX heading (# .. ######)
    const atxMatch = ATX_RE.exec(line.text);
    if (atxMatch) {
      const level = atxMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      let rawHeading = (atxMatch[2] ?? '').trim();
      // CommonMark: strip optional closing sequence of # preceded by space/tab
      rawHeading = rawHeading.replace(/(?:^|[ \t]+)#+[ \t]*$/, '').trim();
      const text = stripInlineMarkdown(rawHeading);
      if (text.length > 0) {
        items.push({
          id: makeUniqueId(text),
          level,
          text,
          line: line.number,
          from: line.from,
        });
      }
    }
  }

  return items;
}

const CJK_CHAR_RE =
  /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/g;
const LATIN_WORD_RE =
  /[A-Za-z0-9\u00C0-\u024F\u0400-\u04FF]+(?:['’-][A-Za-z0-9\u00C0-\u024F\u0400-\u04FF]+)*/g;

/**
 * Compute accurate document statistics: English/Latin words, CJK characters,
 * total characters, non-whitespace characters, lines, paragraphs, and reading time.
 */
export function computeDocumentStats(docText: string): DocumentStats {
  if (!docText) {
    return {
      words: 0,
      cjkChars: 0,
      characters: 0,
      charactersNoSpaces: 0,
      lines: 0,
      paragraphs: 0,
      readingTimeMinutes: 0,
    };
  }

  const characters = docText.length;
  const charactersNoSpaces = docText.replace(/\s/g, '').length;
  const rawLines = docText.split(/\r?\n/);
  const lines = rawLines.length;

  // Strip YAML frontmatter for word & paragraph reading metrics
  let body = docText;
  const structure = scanDocumentStructure(docText);
  if (structure.frontmatter) {
    body = docText.slice(structure.frontmatter.to).replace(/^\r?\n/, '');
  }

  // Count CJK characters
  const cjkMatches = body.match(CJK_CHAR_RE);
  const cjkChars = cjkMatches ? cjkMatches.length : 0;

  // Strip markdown syntax punctuation noise slightly for clean word count while preserving words
  const bodyWithoutCjk = body
    .replace(CJK_CHAR_RE, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, ' $1 ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, ' $1 ');
  const wordMatches = bodyWithoutCjk.match(LATIN_WORD_RE);
  const words = wordMatches ? wordMatches.length : 0;

  // Count paragraphs (contiguous non-blank blocks in body)
  let paragraphs = 0;
  let inParagraph = false;
  for (const line of body.split(/\r?\n/)) {
    if (line.trim().length > 0) {
      if (!inParagraph) {
        paragraphs += 1;
        inParagraph = true;
      }
    } else {
      inParagraph = false;
    }
  }

  // Reading time: ~220 wpm for Latin + ~400 cpm for CJK
  const rawMinutes = words / 220 + cjkChars / 400;
  const readingTimeMinutes =
    words === 0 && cjkChars === 0 ? 0 : Math.max(1, Math.ceil(rawMinutes));

  return {
    words,
    cjkChars,
    characters,
    charactersNoSpaces,
    lines,
    paragraphs,
    readingTimeMinutes,
  };
}
