import { extractFrontmatter } from '@/editor/frontmatter/frontmatterManager';
import { formatDocumentDisplayTitle } from '@/editor/livePreview/blockWidgets';
import { stripNotesComment } from '@/editor/notes/noteStore';

export type SlideSplitMode = 'auto' | 'hr' | 'headings';
export type SlideLayout = 'cover' | 'section' | 'two-column' | 'content';
export type SlideTransition = 'fade' | 'slide' | 'none';

export interface SlideConfig {
  transition: SlideTransition;
  showSlideNumber: boolean;
}

export interface ParsedSlide {
  /** 0-based slide index */
  index: number;
  /** Raw Markdown for this slide (speaker notes & config comments stripped) */
  markdown: string;
  /** Optional two-column split `[leftMd, rightMd]` when `<!-- col -->` or `|||` is present */
  columns?: [string, string];
  /** Auto-detected layout */
  layout: SlideLayout;
  /** Best display title for overview grid & outline */
  title: string;
  /** Plain-text summary snippet for overview thumbnails */
  snippet: string;
  /** Speaker notes extracted from `<!-- note: ... -->` / `<!-- notes: ... -->` */
  speakerNotes: string;
  /** 1-based source start line in the full Markdown document */
  startLine: number;
  /** 1-based source end line (inclusive) in the full Markdown document */
  endLine: number;
  /** True when synthesized from document title + frontmatter metadata */
  isSyntheticCover?: boolean;
}

export interface ParsedSlideDeck {
  title: string;
  author?: string;
  date?: string;
  tags: string[];
  /** Effective split strategy used */
  effectiveSplit: 'hr' | 'headings';
  /** Whether the source markdown contains explicit `---` slide breaks */
  hasManualBreaks: boolean;
  config: SlideConfig;
  slides: ParsedSlide[];
}

export interface ParseSlideDeckOptions {
  /** Fallback document title (filename) */
  documentTitle?: string;
  /** Split mode: 'auto' uses `---` if present else splits by H1/H2 headings */
  splitMode?: SlideSplitMode;
}

const HR_BREAK_RE = /^[ \t]*-{3,}[ \t]*$/;
const COL_BREAK_RE = /^[ \t]*(?:<!--\s*col(?:umn)?\s*-->|\|\|\|)[ \t]*$/i;
const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const MATH_FENCE_RE = /^[ \t]*\$\$[ \t]*$/;
const SPEAKER_NOTE_RE = /<!--\s*notes?:?\s*([\s\S]*?)-->/gi;
const CONFIG_COMMENT_RE = /<!--\s*((?:(?:transition|backgroundTransition|slideNumber)\s*:\s*\S+\s*)+)-->/i;

function parseSlideConfigComment(body: string): {
  config: SlideConfig;
  cleanedBody: string;
  removedLeadingLines: number;
} {
  const config: SlideConfig = {
    transition: 'fade',
    showSlideNumber: true,
  };
  const match = CONFIG_COMMENT_RE.exec(body);
  if (!match) {
    return { config, cleanedBody: body, removedLeadingLines: 0 };
  }
  const raw = match[1];
  const transitionMatch = /transition\s*:\s*(fade|slide|none)/i.exec(raw);
  if (transitionMatch) {
    config.transition = transitionMatch[1].toLowerCase() as SlideTransition;
  }
  const slideNumMatch = /slideNumber\s*:\s*(\S+)/i.exec(raw);
  if (slideNumMatch && slideNumMatch[1].toLowerCase() === 'false') {
    config.showSlideNumber = false;
  }
  // Replace config comment with same number of newlines so source line numbers stay 100% aligned!
  const preservedLines = '\n'.repeat((match[0].match(/\n/g) ?? []).length);
  const cleanedBody = body.replace(match[0], preservedLines);
  return { config, cleanedBody, removedLeadingLines: 0 };
}

interface RawSlideChunk {
  markdown: string;
  startLine: number;
  endLine: number;
}

function finalizeChunk(
  buf: Array<{ text: string; lineNum: number }>
): RawSlideChunk | null {
  let first = 0;
  let last = buf.length - 1;
  while (first <= last && buf[first].text.trim() === '') first += 1;
  while (last >= first && buf[last].text.trim() === '') last -= 1;
  if (first > last) return null;
  const slice = buf.slice(first, last + 1);
  return {
    markdown: slice.map((item) => item.text).join('\n').trim(),
    startLine: slice[0].lineNum,
    endLine: slice[slice.length - 1].lineNum,
  };
}

function splitMarkdownByHr(body: string, baseLine: number): RawSlideChunk[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const chunks: RawSlideChunk[] = [];
  let current: Array<{ text: string; lineNum: number }> = [];

  let inFence: { char: string; len: number } | null = null;
  let inMath = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = baseLine + i;

    if (inFence) {
      current.push({ text: line, lineNum });
      const closeRe = new RegExp(`^[ \\t]*${inFence.char}{${inFence.len},}[ \\t]*$`);
      if (closeRe.test(line)) inFence = null;
      continue;
    }
    if (inMath) {
      current.push({ text: line, lineNum });
      if (MATH_FENCE_RE.test(line)) inMath = false;
      continue;
    }

    const fence = FENCE_OPEN_RE.exec(line);
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      inFence = { char: fence[1][0], len: fence[1].length };
      current.push({ text: line, lineNum });
      continue;
    }
    if (MATH_FENCE_RE.test(line)) {
      inMath = true;
      current.push({ text: line, lineNum });
      continue;
    }

    if (HR_BREAK_RE.test(line)) {
      const done = finalizeChunk(current);
      if (done) chunks.push(done);
      current = [];
      continue;
    }

    current.push({ text: line, lineNum });
  }

  const tail = finalizeChunk(current);
  if (tail) chunks.push(tail);
  return chunks;
}

function splitMarkdownByHeadings(body: string, baseLine: number): RawSlideChunk[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const chunks: RawSlideChunk[] = [];
  let current: Array<{ text: string; lineNum: number }> = [];

  let inFence: { char: string; len: number } | null = null;
  let inMath = false;

  // Determine the best heading split level: split on H1 & H2 (or H3 if no H1/H2 exist)
  let hasH1OrH2 = false;
  for (const line of lines) {
    if (inFence) {
      const closeRe = new RegExp(`^[ \\t]*${inFence.char}{${inFence.len},}[ \\t]*$`);
      if (closeRe.test(line)) inFence = null;
      continue;
    }
    const fence = FENCE_OPEN_RE.exec(line);
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      inFence = { char: fence[1][0], len: fence[1].length };
      continue;
    }
    if (/^#{1,2}[ \t]+\S/.test(line)) {
      hasH1OrH2 = true;
      break;
    }
  }
  inFence = null;

  const headingSplitRe = hasH1OrH2 ? /^#{1,2}[ \t]+\S/ : /^#{1,3}[ \t]+\S/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = baseLine + i;

    if (inFence) {
      current.push({ text: line, lineNum });
      const closeRe = new RegExp(`^[ \\t]*${inFence.char}{${inFence.len},}[ \\t]*$`);
      if (closeRe.test(line)) inFence = null;
      continue;
    }
    if (inMath) {
      current.push({ text: line, lineNum });
      if (MATH_FENCE_RE.test(line)) inMath = false;
      continue;
    }

    const fence = FENCE_OPEN_RE.exec(line);
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      inFence = { char: fence[1][0], len: fence[1].length };
      current.push({ text: line, lineNum });
      continue;
    }
    if (MATH_FENCE_RE.test(line)) {
      inMath = true;
      current.push({ text: line, lineNum });
      continue;
    }

    // Explicit `---` still breaks even in headings mode
    if (HR_BREAK_RE.test(line)) {
      const done = finalizeChunk(current);
      if (done) chunks.push(done);
      current = [];
      continue;
    }

    if (headingSplitRe.test(line) && current.some((c) => c.text.trim().length > 0)) {
      const done = finalizeChunk(current);
      if (done) chunks.push(done);
      current = [{ text: line, lineNum }];
      continue;
    }

    current.push({ text: line, lineNum });
  }

  const tail = finalizeChunk(current);
  if (tail) chunks.push(tail);
  return chunks;
}

function splitColumnsIfPresent(slideMd: string): [string, string] | undefined {
  const lines = slideMd.split('\n');
  let inFence: { char: string; len: number } | null = null;
  let splitIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inFence) {
      const closeRe = new RegExp(`^[ \\t]*${inFence.char}{${inFence.len},}[ \\t]*$`);
      if (closeRe.test(line)) inFence = null;
      continue;
    }
    const fence = FENCE_OPEN_RE.exec(line);
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      inFence = { char: fence[1][0], len: fence[1].length };
      continue;
    }
    if (COL_BREAK_RE.test(line)) {
      splitIdx = i;
      break;
    }
  }

  if (splitIdx === -1) return undefined;
  const left = lines.slice(0, splitIdx).join('\n').trim();
  const right = lines.slice(splitIdx + 1).join('\n').trim();
  if (!left || !right) return undefined;
  return [left, right];
}

function stripInlineFormattingForPreview(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__|~~|==|\*|_)/g, '')
    .replace(/<\/?[^>]+>/g, '')
    .trim();
}

function extractSlideMeta(
  slideMd: string,
  index: number,
  fallbackTitle: string
): { layout: SlideLayout; title: string; snippet: string } {
  const nonEmptyLines = slideMd
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let title = '';
  let headingCount = 0;
  let hasH1 = false;
  let nonHeadingLines = 0;
  let snippet = '';

  for (const line of nonEmptyLines) {
    const hMatch = /^(#{1,6})[ \t]+(.+?)[ \t]*#*$/.exec(line);
    if (hMatch) {
      headingCount += 1;
      if (hMatch[1].length === 1) hasH1 = true;
      if (!title) title = stripInlineFormattingForPreview(hMatch[2]);
    } else {
      nonHeadingLines += 1;
      if (!snippet && !/^```|^~~~|^\$\$|^\|[-:| ]+\|$/.test(line)) {
        snippet = stripInlineFormattingForPreview(
          line.replace(/^(?:[-*+]|\d+[.)]|>)[ \t]+/, '')
        );
      }
    }
  }

  if (!title) {
    title = snippet.slice(0, 48) || (index === 0 ? fallbackTitle : `Slide ${index + 1}`);
  }

  // Classify layout (MiaoYan / Apple Keynote aesthetic)
  let layout: SlideLayout = 'content';
  if (index === 0 && hasH1 && nonHeadingLines <= 2) {
    layout = 'cover';
  } else if (headingCount >= 1 && nonHeadingLines === 0) {
    layout = 'section';
  } else if (headingCount === 1 && hasH1 && nonHeadingLines === 1 && snippet.length <= 90) {
    layout = 'section';
  }

  return {
    layout,
    title,
    snippet: snippet.slice(0, 90),
  };
}

function buildSyntheticCoverMarkdown(
  title: string,
  author?: string,
  date?: string,
  tags?: string[]
): string {
  const lines = [`# ${title}`];
  const metaParts: string[] = [];
  if (author) metaParts.push(author);
  if (date) metaParts.push(date);
  if (metaParts.length > 0) {
    lines.push('', metaParts.join(' · '));
  }
  if (tags && tags.length > 0) {
    lines.push('', tags.map((t) => `\`#${t}\``).join(' '));
  }
  return lines.join('\n');
}

/**
 * Parses any Markdown document into a structured presentation SlideDeck.
 * - MiaoYan / Reveal.js compatible (`---` breaks, `<!-- transition: ... -->`, `<!-- note: ... -->`)
 * - Smart auto-split by headings when no `---` breaks exist yet
 * - Automatic cover slide synthesis from document title & YAML frontmatter when appropriate
 */
export function parseMarkdownToSlideDeck(
  rawMarkdown: string,
  options?: ParseSlideDeckOptions
): ParsedSlideDeck {
  const withoutNotes = stripNotesComment(rawMarkdown || '');
  const fm = extractFrontmatter(withoutNotes);
  const rawDisplayTitle = formatDocumentDisplayTitle(
    fm.data.title || options?.documentTitle || 'Presentation'
  );
  const author = fm.data.author?.trim() || undefined;
  const date = (fm.data.updated || fm.data.date || '').trim() || undefined;
  const tags = Array.isArray(fm.data.tags) ? fm.data.tags : [];

  // Compute exact 1-based line offset where `fm.body` begins in the full document
  let bodyStartLine = 1;
  if (fm.hasFrontmatter) {
    const bodyIndex = fm.body
      ? withoutNotes.indexOf(fm.body, fm.rawBlock.length)
      : -1;
    if (bodyIndex > 0) {
      bodyStartLine = (withoutNotes.slice(0, bodyIndex).match(/\n/g) ?? []).length + 1;
    } else {
      bodyStartLine = (fm.rawBlock.match(/\n/g) ?? []).length + 2;
    }
  }

  const { config, cleanedBody } = parseSlideConfigComment(fm.body);

  const hrChunks = splitMarkdownByHr(cleanedBody, bodyStartLine);
  const hasManualBreaks = hrChunks.length > 1;
  const requestedMode: SlideSplitMode = options?.splitMode ?? 'auto';

  let effectiveSplit: 'hr' | 'headings';
  let rawChunks: RawSlideChunk[];

  if (requestedMode === 'hr') {
    effectiveSplit = 'hr';
    rawChunks = hrChunks;
  } else if (requestedMode === 'headings') {
    effectiveSplit = 'headings';
    rawChunks = splitMarkdownByHeadings(cleanedBody, bodyStartLine);
  } else {
    if (hasManualBreaks) {
      effectiveSplit = 'hr';
      rawChunks = hrChunks;
    } else {
      const headingChunks = splitMarkdownByHeadings(cleanedBody, bodyStartLine);
      if (headingChunks.length > 1) {
        effectiveSplit = 'headings';
        rawChunks = headingChunks;
      } else {
        effectiveSplit = 'hr';
        rawChunks = hrChunks;
      }
    }
  }

  // Synthesize a clean Keynote cover slide if the body doesn't already start with an H1
  const slides: ParsedSlide[] = [];
  const firstStartsWithH1 =
    rawChunks.length > 0 && /^#[ \t]+\S/.test(rawChunks[0].markdown.trimStart());
  if (!firstStartsWithH1 && rawDisplayTitle) {
    const coverMd = buildSyntheticCoverMarkdown(rawDisplayTitle, author, date, tags);
    slides.push({
      index: 0,
      markdown: coverMd,
      layout: 'cover',
      title: rawDisplayTitle,
      snippet: [author, date].filter(Boolean).join(' · '),
      speakerNotes: '',
      startLine: 1,
      endLine: Math.max(1, bodyStartLine - 1),
      isSyntheticCover: true,
    });
  }

  for (const chunk of rawChunks) {
    const speakerNotesList: string[] = [];
    const cleaned = chunk.markdown
      .replace(SPEAKER_NOTE_RE, (_m, noteText: string) => {
        const trimmed = noteText.trim();
        if (trimmed) speakerNotesList.push(trimmed);
        return '';
      })
      .trim();

    if (!cleaned && speakerNotesList.length === 0) continue;

    const slideIdx = slides.length;
    const columns = splitColumnsIfPresent(cleaned);
    const meta = extractSlideMeta(cleaned, slideIdx, rawDisplayTitle);

    slides.push({
      index: slideIdx,
      markdown: cleaned,
      columns,
      layout: columns ? 'two-column' : meta.layout,
      title: meta.title,
      snippet: meta.snippet,
      speakerNotes: speakerNotesList.join('\n\n'),
      startLine: chunk.startLine,
      endLine: chunk.endLine,
    });
  }

  if (slides.length === 0) {
    slides.push({
      index: 0,
      markdown: `# ${rawDisplayTitle}`,
      layout: 'cover',
      title: rawDisplayTitle,
      snippet: '',
      speakerNotes: '',
      startLine: bodyStartLine,
      endLine: bodyStartLine,
      isSyntheticCover: true,
    });
  }

  return {
    title: rawDisplayTitle,
    author,
    date,
    tags,
    effectiveSplit,
    hasManualBreaks,
    config,
    slides,
  };
}

/**
 * Maps the editor's current 1-based cursor `lineNumber` to the active slide index
 * for real-time split-screen PPT synchronization.
 */
export function findSlideIndexForLine(
  slides: readonly ParsedSlide[],
  lineNumber: number
): number {
  if (slides.length === 0) return 0;

  // Prefer an exact line-range match on a non-synthetic slide first
  for (let i = 0; i < slides.length; i++) {
    const s = slides[i];
    if (!s.isSyntheticCover && lineNumber >= s.startLine && lineNumber <= s.endLine) {
      return i;
    }
  }

  // Otherwise choose the nearest slide whose startLine <= lineNumber (e.g. cursor on blank line or `---` between slides)
  let best = 0;
  for (let i = 0; i < slides.length; i++) {
    if (slides[i].startLine <= lineNumber) {
      best = i;
    } else {
      break;
    }
  }
  return best;
}
