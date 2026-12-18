import React from 'react';
import katex from 'katex';
import type { HighlightRange } from './workspaceSearch';

const katexHtmlCache = new Map<string, string>();
const MAX_KATEX_CACHE = 300;

function renderInlineKatexHtml(tex: string): string {
  const trimmed = tex.trim();
  if (!trimmed) return '';
  const cached = katexHtmlCache.get(trimmed);
  if (cached !== undefined) return cached;
  let html = '';
  try {
    html = katex.renderToString(trimmed, {
      throwOnError: false,
      displayMode: false,
      strict: 'ignore',
    });
  } catch {
    html = trimmed;
  }
  if (katexHtmlCache.size >= MAX_KATEX_CACHE) {
    const firstKey = katexHtmlCache.keys().next().value;
    if (firstKey !== undefined) katexHtmlCache.delete(firstKey);
  }
  katexHtmlCache.set(trimmed, html);
  return html;
}

/**
 * Strips raw Markdown syntax markers from search snippet prefix/suffix so
 * left-pane preview rows read as clean prose rather than raw `**...**` noise.
 */
export function cleanSnippetEdge(text: string, edge: 'prefix' | 'suffix'): string {
  let out = text;
  if (edge === 'prefix') {
    out = out.replace(/^(…)?\s*(?:#{1,6}\s+|>\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/, '$1');
  }
  // Remove paired/stray emphasis & code markers without removing real content
  out = out
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/~~/g, '')
    .replace(/==/g, '')
    .replace(/`/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  return out;
}

/**
 * Highlights character ranges inside a plain string slice.
 */
export function renderPlainHighlighted(
  text: string,
  ranges: readonly HighlightRange[],
  keyPrefix = 'hl'
): React.ReactNode {
  if (!text || ranges.length === 0) return text;
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i++) {
    const start = Math.max(0, Math.min(ranges[i].start, text.length));
    const end = Math.max(start, Math.min(ranges[i].end, text.length));
    if (start > cursor) {
      nodes.push(text.slice(cursor, start));
    }
    if (end > start) {
      nodes.push(
        <mark
          key={`${keyPrefix}-${start}-${end}-${i}`}
          className="rounded-[4px] px-0.5 font-semibold"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--highlight-bg, #fde68a) 88%, transparent)',
            color: 'var(--heading-color)',
          }}
        >
          {text.slice(start, end)}
        </mark>
      );
    }
    cursor = end;
  }
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return nodes;
}

function sliceHighlights(
  ranges: readonly HighlightRange[],
  segStart: number,
  segEnd: number
): HighlightRange[] {
  const out: HighlightRange[] = [];
  for (const r of ranges) {
    const s = Math.max(r.start, segStart);
    const e = Math.min(r.end, segEnd);
    if (e > s) {
      out.push({ start: s - segStart, end: e - segStart });
    }
  }
  return out;
}

/**
 * Renders an inline Markdown string with live KaTeX math (`$...$`), bold (`**...**`),
 * inline code (`` `...` ``), highlight (`==...==`), and links (`[label](url)`),
 * while preserving exact search `<mark>` highlights across every token.
 */
function renderInlineRichWithHighlights(
  text: string,
  ranges: readonly HighlightRange[],
  baseOffset: number
): React.ReactNode {
  if (!text) return '\u00A0';

  const localRanges = sliceHighlights(ranges, baseOffset, baseOffset + text.length);

  // Tokenize inline math, inline code, bold, highlight, and markdown links
  const tokenRe =
    /(?<!\\)\$([^$\n]+?)(?<!\\)\$|`([^`\n]+)`|\*\*([^*\n]+?)\*\*|==([^=\n]+?)==|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = tokenRe.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (start > cursor) {
      const plain = text.slice(cursor, start);
      const plainHl = sliceHighlights(localRanges, cursor, start);
      nodes.push(
        <React.Fragment key={`p-${idx++}`}>
          {renderPlainHighlighted(plain, plainHl, `p${idx}`)}
        </React.Fragment>
      );
    }

    const tokenHl = sliceHighlights(localRanges, start, end);

    if (m[1] !== undefined) {
      // Inline LaTeX math ($...$)
      const html = renderInlineKatexHtml(m[1]);
      const mathEl = (
        <span
          className="inline-block align-baseline mx-0.5 text-[0.95em]"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
      if (tokenHl.length > 0) {
        nodes.push(
          <mark
            key={`m-${idx++}`}
            className="rounded-[4px] px-0.5"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--highlight-bg, #fde68a) 88%, transparent)',
              color: 'var(--heading-color)',
            }}
          >
            {mathEl}
          </mark>
        );
      } else {
        nodes.push(<React.Fragment key={`m-${idx++}`}>{mathEl}</React.Fragment>);
      }
    } else if (m[2] !== undefined) {
      // Inline code (`...`)
      const innerStart = start + 1;
      const innerEnd = end - 1;
      const innerHl = sliceHighlights(localRanges, innerStart, innerEnd);
      nodes.push(
        <code
          key={`c-${idx++}`}
          className="px-1 py-0.2 rounded text-[0.88em] font-mono"
          style={{
            backgroundColor: 'var(--hover-bg)',
            color: 'var(--heading-color)',
          }}
        >
          {renderPlainHighlighted(m[2], innerHl, `c${idx}`)}
        </code>
      );
    } else if (m[3] !== undefined) {
      // Bold (**...**)
      const innerStart = start + 2;
      const innerEnd = end - 2;
      const innerHl = sliceHighlights(localRanges, innerStart, innerEnd);
      nodes.push(
        <strong
          key={`b-${idx++}`}
          className="font-semibold"
          style={{ color: 'var(--heading-color)' }}
        >
          {renderPlainHighlighted(m[3], innerHl, `b${idx}`)}
        </strong>
      );
    } else if (m[4] !== undefined) {
      // User highlight (==...==)
      const innerStart = start + 2;
      const innerEnd = end - 2;
      const innerHl = sliceHighlights(localRanges, innerStart, innerEnd);
      nodes.push(
        <span
          key={`u-${idx++}`}
          className="rounded px-0.5"
          style={{ backgroundColor: 'color-mix(in srgb, var(--highlight-bg, #fde68a) 45%, transparent)' }}
        >
          {renderPlainHighlighted(m[4], innerHl, `u${idx}`)}
        </span>
      );
    } else if (m[5] !== undefined) {
      // Link ([label](url))
      const innerStart = start + 1;
      const innerEnd = innerStart + m[5].length;
      const innerHl = sliceHighlights(localRanges, innerStart, innerEnd);
      nodes.push(
        <span
          key={`l-${idx++}`}
          className="underline decoration-dotted underline-offset-2"
          style={{ color: 'var(--accent-color)' }}
        >
          {renderPlainHighlighted(m[5], innerHl, `l${idx}`)}
        </span>
      );
    }

    cursor = end;
  }

  if (cursor < text.length) {
    const tail = text.slice(cursor);
    const tailHl = sliceHighlights(localRanges, cursor, text.length);
    nodes.push(
      <React.Fragment key={`t-${idx++}`}>
        {renderPlainHighlighted(tail, tailHl, `t${idx}`)}
      </React.Fragment>
    );
  }

  return nodes;
}

/**
 * Renders a single line inside the right-hand Live Context Preview pane with
 * clean Markdown structure (headings, bullets, task checkboxes, quotes) + KaTeX math.
 */
export const FormattedPreviewLine: React.FC<{
  text: string;
  highlights: readonly HighlightRange[];
  isMatchLine: boolean;
}> = ({ text, highlights, isMatchLine }) => {
  if (!text.trim()) {
    return <span className="inline-block h-3" aria-hidden="true" />;
  }

  // Heading (`# ...`)
  const headingMatch = /^(\s*#{1,6}\s+)(.*)$/.exec(text);
  if (headingMatch) {
    const level = headingMatch[1].trim().length;
    const contentOffset = headingMatch[1].length;
    const sizeClass =
      level === 1
        ? 'text-[14.5px] font-bold'
        : level === 2
          ? 'text-[13.5px] font-semibold'
          : 'text-[13px] font-semibold';
    return (
      <span
        className={`${sizeClass} leading-snug`}
        style={{ color: 'var(--heading-color)' }}
      >
        {renderInlineRichWithHighlights(headingMatch[2], highlights, contentOffset)}
      </span>
    );
  }

  // Task list item (`- [ ] ...` / `- [x] ...`)
  const taskMatch = /^(\s*)([-*+]\s+\[([ xX])\]\s+)(.*)$/.exec(text);
  if (taskMatch) {
    const indentPx = Math.min(32, Math.floor(taskMatch[1].length / 2) * 14);
    const checked = taskMatch[3].toLowerCase() === 'x';
    const contentOffset = taskMatch[1].length + taskMatch[2].length;
    return (
      <span
        className="flex items-start gap-2 leading-relaxed"
        style={{ paddingLeft: indentPx }}
      >
        <span
          className="mt-1 w-3.5 h-3.5 rounded-[4px] border inline-flex items-center justify-center shrink-0 text-[9px]"
          style={{
            borderColor: checked ? 'var(--accent-color)' : 'var(--border-color)',
            backgroundColor: checked ? 'var(--accent-color)' : 'transparent',
            color: '#ffffff',
          }}
          aria-hidden="true"
        >
          {checked ? '✓' : ''}
        </span>
        <span className={checked ? 'line-through opacity-60' : undefined}>
          {renderInlineRichWithHighlights(taskMatch[4], highlights, contentOffset)}
        </span>
      </span>
    );
  }

  // Unordered bullet list (`- ...`, `* ...`)
  const bulletMatch = /^(\s*)([-*+]\s+)(.*)$/.exec(text);
  if (bulletMatch) {
    const indentPx = Math.min(36, Math.floor(bulletMatch[1].length / 2) * 14);
    const contentOffset = bulletMatch[1].length + bulletMatch[2].length;
    return (
      <span
        className="flex items-start gap-2 leading-relaxed"
        style={{ paddingLeft: indentPx }}
      >
        <span
          className="mt-[7px] w-1.5 h-1.5 rounded-full shrink-0"
          style={{
            backgroundColor: isMatchLine ? 'var(--accent-color)' : 'var(--muted-text-color)',
            opacity: isMatchLine ? 0.9 : 0.45,
          }}
          aria-hidden="true"
        />
        <span className="flex-1 min-w-0">
          {renderInlineRichWithHighlights(bulletMatch[3], highlights, contentOffset)}
        </span>
      </span>
    );
  }

  // Blockquote (`> ...`)
  const quoteMatch = /^(\s*>\s?)(.*)$/.exec(text);
  if (quoteMatch) {
    const contentOffset = quoteMatch[1].length;
    return (
      <span
        className="block pl-2.5 border-l-2 italic opacity-90 leading-relaxed"
        style={{ borderColor: 'var(--border-color)' }}
      >
        {renderInlineRichWithHighlights(quoteMatch[2], highlights, contentOffset)}
      </span>
    );
  }

  // Standard paragraph line
  return (
    <span className="leading-relaxed">
      {renderInlineRichWithHighlights(text, highlights, 0)}
    </span>
  );
};

/**
 * Renders a compact left-pane match snippet with raw Markdown noise stripped
 * and inline `$...$` formulas cleanly rendered via KaTeX.
 */
export const FormattedSnippetRow: React.FC<{
  prefix: string;
  match: string;
  suffix: string;
}> = ({ prefix, match, suffix }) => {
  const cleanPre = cleanSnippetEdge(prefix, 'prefix');
  const cleanSuf = cleanSnippetEdge(suffix, 'suffix');

  const renderEdge = (edgeText: string) => {
    if (!edgeText.includes('$')) return edgeText;
    return renderInlineRichWithHighlights(edgeText, [], 0);
  };

  return (
    <span className="flex-1 min-w-0 truncate leading-relaxed">
      <span className="opacity-70">{renderEdge(cleanPre)}</span>
      <mark
        className="rounded-[4px] px-1 py-0.2 font-semibold"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--highlight-bg, #fde68a) 90%, transparent)',
          color: 'var(--heading-color)',
        }}
      >
        {match}
      </mark>
      <span className="opacity-70">{renderEdge(cleanSuf)}</span>
    </span>
  );
};
