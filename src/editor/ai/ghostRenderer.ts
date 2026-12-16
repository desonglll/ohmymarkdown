import katex from 'katex';
import { findInlineMathSpans } from '@/editor/livePreview/tableParser';

const KATEX_CACHE_LIMIT = 120;
const katexHtmlCache = new Map<string, string>();

function renderKatexCached(tex: string, displayMode: boolean): string {
  const key = `${displayMode ? 'D' : 'I'}:${tex}`;
  const cached = katexHtmlCache.get(key);
  if (cached !== undefined) return cached;

  let html: string;
  try {
    html = katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      output: 'html',
    });
  } catch {
    html = '';
  }

  if (katexHtmlCache.size >= KATEX_CACHE_LIMIT) {
    const firstKey = katexHtmlCache.keys().next().value;
    if (firstKey !== undefined) katexHtmlCache.delete(firstKey);
  }
  katexHtmlCache.set(key, html);
  return html;
}

/**
 * Append inline Markdown (bold, italic, inline code, highlight, strike, wikilinks, links)
 * using safe DOM node construction (zero innerHTML for user/LLM text).
 */
function appendInlineMarkdown(parent: HTMLElement | DocumentFragment, text: string): void {
  if (!text) return;

  // Ordered inline token patterns (code first, then links/wikilinks, then emphasis/marks)
  const INLINE_RE =
    /(`+)([^`\n]+?)\1|\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]|\[([^\]\n]+)\]\(([^)\n]+)\)|\*\*([^*\n]+?)\*\*|__([^_\n]+?)__|==([^=\n]+?)==|~~([^~\n]+?)~~|\*([^*\n]+?)\*/g;

  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_RE.exec(text)) !== null) {
    if (match.index > cursor) {
      parent.appendChild(document.createTextNode(text.slice(cursor, match.index)));
    }

    if (match[2] !== undefined) {
      // `inline code`
      const code = document.createElement('code');
      code.className = 'cm-ai-ghost-code';
      code.textContent = match[2];
      parent.appendChild(code);
    } else if (match[3] !== undefined) {
      // [[Concept]] or [[Concept|Alias]]
      const pill = document.createElement('span');
      pill.className = 'cm-ai-ghost-wikilink';
      pill.textContent = (match[4] ?? match[3]).trim();
      parent.appendChild(pill);
    } else if (match[5] !== undefined) {
      // [label](url)
      const link = document.createElement('span');
      link.className = 'cm-ai-ghost-link';
      link.textContent = match[5];
      parent.appendChild(link);
    } else if (match[7] !== undefined || match[8] !== undefined) {
      // **bold** / __bold__
      const strong = document.createElement('strong');
      strong.className = 'cm-ai-ghost-strong';
      appendInlineMarkdownWithMath(strong, match[7] ?? match[8]);
      parent.appendChild(strong);
    } else if (match[9] !== undefined) {
      // ==highlight==
      const mark = document.createElement('mark');
      mark.className = 'cm-ai-ghost-mark';
      appendInlineMarkdownWithMath(mark, match[9]);
      parent.appendChild(mark);
    } else if (match[10] !== undefined) {
      // ~~strike~~
      const del = document.createElement('del');
      appendInlineMarkdownWithMath(del, match[10]);
      parent.appendChild(del);
    } else if (match[11] !== undefined) {
      // *italic*
      const em = document.createElement('em');
      appendInlineMarkdownWithMath(em, match[11]);
      parent.appendChild(em);
    }

    cursor = match.index + match[0].length;
  }

  if (cursor < text.length) {
    parent.appendChild(document.createTextNode(text.slice(cursor)));
  }
}

/**
 * Split a line into inline math (`$...$` / inline `$$...$$`) vs prose segments,
 * rendering KaTeX synchronously with `trust: false` and styling remaining Markdown cleanly.
 */
function appendInlineMarkdownWithMath(
  parent: HTMLElement | DocumentFragment,
  lineText: string
): void {
  if (!lineText) return;

  // First protect inline code spans so `$` inside `` `$x$` `` is never parsed as KaTeX
  const segments: Array<{ kind: 'code' | 'text'; value: string }> = [];
  const codeRe = /(`+)([^`\n]+?)\1/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = codeRe.exec(lineText)) !== null) {
    if (m.index > lastIdx) {
      segments.push({ kind: 'text', value: lineText.slice(lastIdx, m.index) });
    }
    segments.push({ kind: 'code', value: m[2] });
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < lineText.length) {
    segments.push({ kind: 'text', value: lineText.slice(lastIdx) });
  }

  for (const seg of segments) {
    if (seg.kind === 'code') {
      const code = document.createElement('code');
      code.className = 'cm-ai-ghost-code';
      code.textContent = seg.value;
      parent.appendChild(code);
      continue;
    }

    const chunk = seg.value;
    // Handle single-line inline display math $$...$$ as well as $...$
    const mathTokens: Array<{ from: number; to: number; tex: string; display: boolean }> = [];

    const displayRe = /\$\$([^\n]+?)\$\$/g;
    let dm: RegExpExecArray | null;
    while ((dm = displayRe.exec(chunk)) !== null) {
      mathTokens.push({
        from: dm.index,
        to: dm.index + dm[0].length,
        tex: dm[1].trim(),
        display: true,
      });
    }

    const inlineSpans = findInlineMathSpans(chunk);
    for (const sp of inlineSpans) {
      const overlapsDisplay = mathTokens.some(
        (d) => sp.from < d.to && sp.to > d.from
      );
      if (!overlapsDisplay) {
        mathTokens.push({
          from: sp.from,
          to: sp.to,
          tex: sp.tex,
          display: false,
        });
      }
    }

    if (mathTokens.length === 0) {
      appendInlineMarkdown(parent, chunk);
      continue;
    }

    mathTokens.sort((a, b) => a.from - b.from);
    let pos = 0;
    for (const tok of mathTokens) {
      if (tok.from < pos) continue;
      if (tok.from > pos) {
        appendInlineMarkdown(parent, chunk.slice(pos, tok.from));
      }
      const html = renderKatexCached(tok.tex, tok.display);
      if (html) {
        const mathSpan = document.createElement('span');
        mathSpan.className = tok.display
          ? 'cm-ai-ghost-math-block'
          : 'cm-ai-ghost-math-inline';
        mathSpan.innerHTML = html;
        parent.appendChild(mathSpan);
      } else {
        parent.appendChild(document.createTextNode(chunk.slice(tok.from, tok.to)));
      }
      pos = tok.to;
    }
    if (pos < chunk.length) {
      appendInlineMarkdown(parent, chunk.slice(pos));
    }
  }
}

/**
 * Synchronously renders AI ghost text Markdown + LaTeX into a clean, WYSIWYG DOM fragment
 * matching Typora Live Preview (while keeping raw text insertion intact on Tab accept).
 */
export function renderGhostMarkdownToDom(
  rawText: string,
  atLineStart = false
): DocumentFragment {
  const frag = document.createDocumentFragment();
  if (!rawText) return frag;

  const lines = rawText.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const isFirstLine = i === 0;
    const isBlockLineStart = !isFirstLine || atLineStart;

    if (!isFirstLine) {
      frag.appendChild(document.createTextNode('\n'));
    }

    // 1. Multi-line display math block ($$\n...\n$$)
    if (/^[ \t]{0,3}\$\$[ \t]*$/.test(line)) {
      const mathLines: string[] = [];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        if (/^[ \t]{0,3}\$\$[ \t]*$/.test(lines[j])) {
          closed = true;
          break;
        }
        mathLines.push(lines[j]);
        j += 1;
      }
      if (closed && mathLines.length > 0) {
        const tex = mathLines.join('\n').trim();
        const html = renderKatexCached(tex, true);
        const block = document.createElement('span');
        block.className = 'cm-ai-ghost-math-block';
        if (html) {
          block.innerHTML = html;
        } else {
          block.textContent = tex;
        }
        frag.appendChild(block);
        i = j + 1;
        continue;
      }
    }

    // 2. Multi-line fenced code block (```lang\n...\n```)
    const fenceOpen = /^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
    if (fenceOpen) {
      const fenceChar = fenceOpen[1][0];
      const fenceLen = fenceOpen[1].length;
      const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      const codeLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && !closeRe.test(lines[j])) {
        codeLines.push(lines[j]);
        j += 1;
      }
      const codeBox = document.createElement('span');
      codeBox.className = 'cm-ai-ghost-codeblock';
      codeBox.textContent = codeLines.join('\n');
      frag.appendChild(codeBox);
      i = j < lines.length ? j + 1 : j;
      continue;
    }

    // 3. Heading lines (when starting a fresh line)
    const headingMatch = isBlockLineStart
      ? /^[ \t]{0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line)
      : null;
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1].length);
      const hSpan = document.createElement('span');
      hSpan.className = `cm-ai-ghost-heading cm-ai-ghost-h${level}`;
      appendInlineMarkdownWithMath(hSpan, headingMatch[2]);
      frag.appendChild(hSpan);
      i += 1;
      continue;
    }

    // 4. Blockquote line
    const quoteMatch = isBlockLineStart ? /^[ \t]{0,3}>[ \t]?(.*)$/.exec(line) : null;
    if (quoteMatch) {
      const qSpan = document.createElement('span');
      qSpan.className = 'cm-ai-ghost-quote';
      appendInlineMarkdownWithMath(qSpan, quoteMatch[1]);
      frag.appendChild(qSpan);
      i += 1;
      continue;
    }

    // 5. Unordered list line (`- `, `* `, `+ `) -> crisp visual bullet
    const ulMatch = isBlockLineStart ? /^([ \t]*)([-*+])[ \t]+(.*)$/.exec(line) : null;
    if (ulMatch) {
      const row = document.createElement('span');
      row.className = 'cm-ai-ghost-list-line';
      const indentSpaces = ulMatch[1].replace(/\t/g, '  ').length;
      const depth = Math.floor(indentSpaces / 2);
      const bullet = document.createElement('span');
      bullet.className = 'cm-ai-ghost-bullet';
      bullet.textContent = depth === 0 ? '• ' : depth === 1 ? '◦ ' : '▪ ';
      if (indentSpaces > 0) {
        row.style.paddingLeft = `${depth * 1.25}em`;
      }
      row.appendChild(bullet);
      appendInlineMarkdownWithMath(row, ulMatch[3]);
      frag.appendChild(row);
      i += 1;
      continue;
    }

    // 6. Ordered list line (`1. `)
    const olMatch = isBlockLineStart ? /^([ \t]*)(\d+[.)])[ \t]+(.*)$/.exec(line) : null;
    if (olMatch) {
      const row = document.createElement('span');
      row.className = 'cm-ai-ghost-list-line';
      const indentSpaces = olMatch[1].replace(/\t/g, '  ').length;
      if (indentSpaces > 0) {
        row.style.paddingLeft = `${Math.floor(indentSpaces / 2) * 1.25}em`;
      }
      const num = document.createElement('span');
      num.className = 'cm-ai-ghost-ol-num';
      num.textContent = `${olMatch[2]} `;
      row.appendChild(num);
      appendInlineMarkdownWithMath(row, olMatch[3]);
      frag.appendChild(row);
      i += 1;
      continue;
    }

    // 7. Regular prose line with inline Markdown + KaTeX math
    appendInlineMarkdownWithMath(frag, line);
    i += 1;
  }

  return frag;
}
