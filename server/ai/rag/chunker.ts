import crypto from 'node:crypto';

export interface MarkdownChunk {
  chunkIndex: number;
  headingPath: string;
  content: string;
  /** Contextualized text prepended with doc title + heading path (Anthropic Contextual Retrieval) */
  contextualText: string;
  contentHash: string;
  wikiLinks: string[];
  estimatedTokens: number;
}

const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const NOTES_COMMENT_RE = /<!--\s*typomark:notes[\s\S]*?-->/g;
const WIKILINK_RE = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
const HEADING_RE = /^([ \t]{0,3})(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;

export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x3400 && code <= 0x9fff) cjk++;
  }
  const nonCjk = text.length - cjk;
  return Math.ceil(cjk * 1.15 + nonCjk / 3.8);
}

/**
 * Tokenize mixed CJK + Latin text for SQLite FTS5 BM25 indexing & querying.
 * Emits overlapping CJK bigrams + lowercased Latin/numeric identifiers.
 * Zero external NLP/ML dependencies, < 0.2ms per chunk.
 */
export function tokenizeForFts(text: string): string {
  if (!text) return '';
  const tokens: string[] = [];
  const lower = text.toLowerCase();

  // Extract Latin/numeric identifiers (e.g. softmax, react19, gpt-4o, c++)
  const latinMatches = lower.match(/[a-z0-9_+#.-]{2,32}/g);
  if (latinMatches) {
    for (const w of latinMatches) {
      const cleaned = w.replace(/^[.-]+|[.-]+$/g, '');
      if (cleaned.length >= 2) tokens.push(cleaned);
    }
  }

  // Extract CJK contiguous runs and emit overlapping bigrams (plus single chars for 1-char runs)
  const cjkRuns = lower.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      if (run.length === 1) {
        tokens.push(run);
      } else {
        for (let i = 0; i < run.length - 1; i++) {
          tokens.push(run.slice(i, i + 2));
        }
      }
    }
  }

  return tokens.join(' ');
}

export function extractWikiLinkTargets(text: string): string[] {
  const found = new Set<string>();
  WIKILINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WIKILINK_RE.exec(text)) !== null) {
    const target = match[1].trim();
    if (target) found.add(target.toLowerCase());
  }
  return Array.from(found);
}

/**
 * Structure-aware Markdown chunker:
 * - Strips frontmatter & private margin notes
 * - Splits along H1..H4 heading boundaries while keeping fenced code blocks,
 *   display math ($$...$$), and GFM tables intact
 * - Prepends breadcrumb context (`[文档 | 章节]`) for high retrieval precision
 * - Caps each chunk around ~380-450 tokens with small paragraph overlap
 */
export function chunkMarkdownDocument(
  docTitle: string,
  folder: string,
  rawContent: string,
  maxTokensPerChunk = 420
): MarkdownChunk[] {
  const cleaned = rawContent
    .replace(FRONTMATTER_RE, '')
    .replace(NOTES_COMMENT_RE, '')
    .trim();
  if (!cleaned) return [];

  const cleanTitle = docTitle.replace(/\.md$/i, '').trim() || 'Untitled';
  const lines = cleaned.split(/\r?\n/);

  interface LogicalBlock {
    headingPath: string;
    text: string;
  }

  const headingStack: Array<{ level: number; text: string }> = [];
  const blocks: LogicalBlock[] = [];
  let buf: string[] = [];
  let inFence: { char: string; len: number } | null = null;
  let inMath = false;

  const currentPath = () =>
    headingStack.length > 0 ? headingStack.map((h) => h.text).join(' > ') : '正文';

  const flushBuf = () => {
    const joined = buf.join('\n').trim();
    if (joined) {
      blocks.push({ headingPath: currentPath(), text: joined });
    }
    buf = [];
  };

  for (const line of lines) {
    // Track fenced code blocks verbatim
    if (inFence) {
      buf.push(line);
      const closeRe = new RegExp(`^[ \\t]{0,3}${inFence.char}{${inFence.len},}[ \\t]*$`);
      if (closeRe.test(line)) {
        inFence = null;
      }
      continue;
    }

    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch && !inMath) {
      inFence = { char: fenceMatch[1][0], len: fenceMatch[1].length };
      buf.push(line);
      continue;
    }

    // Track display math blocks verbatim
    if (/^[ \t]{0,3}\$\$[ \t]*$/.test(line)) {
      inMath = !inMath;
      buf.push(line);
      continue;
    }
    if (inMath) {
      buf.push(line);
      continue;
    }

    // Heading boundary starts a new semantic section
    const hMatch = HEADING_RE.exec(line);
    if (hMatch) {
      flushBuf();
      const level = hMatch[2].length;
      const text = hMatch[3].trim();
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, text });
      buf.push(line);
      continue;
    }

    // Blank line ends a paragraph/table block
    if (line.trim() === '') {
      flushBuf();
      continue;
    }

    buf.push(line);
  }
  flushBuf();

  // Pack logical blocks into token-bounded chunks preserving heading boundaries
  const chunks: MarkdownChunk[] = [];
  let curHeading = blocks[0]?.headingPath ?? '正文';
  let curParts: string[] = [];
  let curTokens = 0;

  const emitChunk = () => {
    const content = curParts.join('\n\n').trim();
    if (!content) return;
    const headerPrefix = folder
      ? `[文档: ${cleanTitle} (${folder}) | 章节: ${curHeading}]`
      : `[文档: ${cleanTitle} | 章节: ${curHeading}]`;
    const contextualText = `${headerPrefix}\n${content}`;
    const contentHash = crypto
      .createHash('sha256')
      .update(contextualText, 'utf8')
      .digest('hex')
      .slice(0, 24);
    chunks.push({
      chunkIndex: chunks.length,
      headingPath: curHeading,
      content,
      contextualText,
      contentHash,
      wikiLinks: extractWikiLinkTargets(content),
      estimatedTokens: estimateTokens(contextualText),
    });
  };

  for (const block of blocks) {
    const blockTokens = estimateTokens(block.text);

    // Heading changed -> flush cleanly so chunks never mix unrelated sections
    if (block.headingPath !== curHeading && curParts.length > 0) {
      emitChunk();
      curParts = [];
      curTokens = 0;
      curHeading = block.headingPath;
    }

    // If adding this block exceeds target chunk size, emit current and keep light tail overlap
    if (curParts.length > 0 && curTokens + blockTokens > maxTokensPerChunk) {
      const lastPart = curParts[curParts.length - 1];
      emitChunk();
      const overlap =
        lastPart && estimateTokens(lastPart) <= 90 ? [lastPart] : [];
      curParts = [...overlap, block.text];
      curTokens = overlap.reduce((sum, p) => sum + estimateTokens(p), 0) + blockTokens;
    } else if (blockTokens > maxTokensPerChunk * 1.6) {
      // Oversized single block (e.g. very long prose paragraph) -> hard-slice cleanly
      if (curParts.length > 0) {
        emitChunk();
        curParts = [];
        curTokens = 0;
      }
      const maxChars = Math.max(600, maxTokensPerChunk * 3);
      for (let start = 0; start < block.text.length; start += maxChars - 120) {
        const slice = block.text.slice(start, start + maxChars).trim();
        if (!slice) continue;
        curParts = [slice];
        curTokens = estimateTokens(slice);
        emitChunk();
        curParts = [];
        curTokens = 0;
      }
    } else {
      curParts.push(block.text);
      curTokens += blockTokens;
    }
  }
  emitChunk();

  return chunks;
}
