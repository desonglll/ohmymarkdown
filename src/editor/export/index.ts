import DOMPurify from 'dompurify';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import rehypeStringify from 'rehype-stringify';
import remarkBreaks from 'remark-breaks';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import type { OutlineItem, TyporaTheme } from '@/types';
import {
  extractOutline,
  scanDocumentStructure,
  slugifyHeading,
} from '@/editor/livePreview/documentAnalysis';
import { replaceEmojiShortcodes } from '@/editor/livePreview/emojiMap';
import {
  countPrecedingBackslashes,
  findInlineMathSpans,
} from '@/editor/livePreview/tableParser';
import { stripNotesComment } from '@/editor/notes/noteStore';
import { transformWikiLinksToHtml } from '@/editor/subpages/subpageModel';

export interface RenderMarkdownOptions {
  standalone?: boolean;
  title?: string;
  theme?: TyporaTheme;
  /** When true, prepends the filename/title as an <h1> if the body doesn't already start with one */
  includeDefaultTitle?: boolean;
}

// ---------------------------------------------------------------------------
// Minimal HAST node types (avoid extra @types/hast dependency)
// ---------------------------------------------------------------------------

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

// ---------------------------------------------------------------------------
// Preprocessing (Typora extensions outside code blocks, frontmatter, and math)
// ---------------------------------------------------------------------------

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildTocHtml(outline: OutlineItem[]): string {
  if (outline.length === 0) {
    return '<nav class="md-toc" aria-label="Table of Contents"><p class="md-toc-empty">Table of Contents</p></nav>';
  }
  const minLevel = Math.min(...outline.map((item) => item.level));
  const itemsHtml = outline
    .map((item) => {
      const indent = (item.level - minLevel) * 16;
      return `<li class="md-toc-item md-toc-level-${item.level}" style="margin-left:${indent}px"><a href="#${escapeHtmlAttr(item.id)}">${escapeHtmlAttr(item.text)}</a></li>`;
    })
    .join('\n');

  return `<nav class="md-toc" aria-label="Table of Contents">\n<div class="md-toc-title">Table of Contents</div>\n<ul class="md-toc-list">\n${itemsHtml}\n</ul>\n</nav>`;
}

/**
 * Transform Typora inline extensions (==highlight==, ~sub~, ^sup^, :emoji:)
 * on a single non-code line while strictly skipping inline code spans & inline math,
 * and escaping remaining currency `$` signs so `remarkMath` does not misparse
 * strings like `$5 and $10` or `Costs $5 ($USD)` as KaTeX.
 */
function transformInlineTyporaExtensions(line: string): string {
  const stashed: string[] = [];
  const stash = (raw: string): string => {
    const idx = stashed.length;
    stashed.push(raw);
    return `\uE100${idx}\uE101`;
  };

  // Protect inline code spans (`...`)
  let out = line.replace(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (m) => stash(m));

  // Protect inline display math ($$...$$)
  out = out.replace(/\$\$(.+?)\$\$/g, (m) => stash(m));

  // Protect valid inline math ($...$) while rejecting currency expressions
  const mathSpans = findInlineMathSpans(out);
  if (mathSpans.length > 0) {
    let rebuilt = '';
    let cursor = 0;
    for (const span of mathSpans) {
      rebuilt += out.slice(cursor, span.from);
      rebuilt += stash(out.slice(span.from, span.to));
      cursor = span.to;
    }
    rebuilt += out.slice(cursor);
    out = rebuilt;
  }

  // Protect markdown links/images URL parts so : or ~ or $ inside URLs are untouched
  out = out.replace(
    /(!?\[[^\]]*\])(\([^)]+\))/g,
    (_m, label: string, urlPart: string) => `${label}${stash(urlPart)}`
  );

  // Protect autolinks (<https://...>)
  out = out.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi, (m) => stash(m));

  // Protect raw inline HTML tags so attributes remain untouched
  out = out.replace(/<\/?[a-zA-Z][^>]*>/g, (m) => stash(m));

  // Escape any remaining unescaped currency/prose `$` so remarkMath leaves it literal
  if (out.includes('$')) {
    let escaped = '';
    for (let i = 0; i < out.length; i++) {
      if (out[i] === '$' && countPrecedingBackslashes(out, i) % 2 === 0) {
        escaped += '\\$';
      } else {
        escaped += out[i];
      }
    }
    out = escaped;
  }

  // ==highlight== -> <mark>...</mark>
  out = out.replace(
    /(?<!=)(?<!\\)==(?!=)(?!\s)([^\n]+?)(?<!\s)==(?!=)/g,
    '<mark>$1</mark>'
  );

  // ~sub~ (not ~~strike~~) -> <sub>...</sub>
  out = out.replace(
    /(?<!~)(?<!\\)~(?!~)(?!\s)([^~\s][^~\n]*?)(?<!\s)~(?!~)/g,
    '<sub>$1</sub>'
  );

  // ^sup^ (not [^footnote]) -> <sup>...</sup>
  out = out.replace(
    /(?<!\[)(?<!\\)\^(?!\s)([^^\s][^^\n]*?)(?<!\s)\^/g,
    '<sup>$1</sup>'
  );

  // [[Concept]] & [[Concept|Alias]] wiki-links -> styled inline pill
  out = transformWikiLinksToHtml(out);

  // :emoji: shortcodes -> Unicode
  out = replaceEmojiShortcodes(out);

  // Restore protected spans
  return out.replace(/\uE100(\d+)\uE101/g, (_m, idxStr: string) => {
    return stashed[Number(idxStr)] ?? '';
  });
}

function preprocessMarkdownForExport(markdown: string): string {
  if (!markdown) return '';

  const structure = scanDocumentStructure(markdown);
  const tocLines = new Set(structure.tocBlocks.map((t) => t.line));
  const mathStartLines = new Map<number, (typeof structure.mathBlocks)[number]>();
  const mathEndLines = new Set<number>();
  for (const mb of structure.mathBlocks) {
    mathStartLines.set(mb.startLine, mb);
    mathEndLines.add(mb.endLine);
  }

  // Pass 1: apply inline Typora extensions on non-protected lines first,
  // and normalize display math blocks (`$$...$$`) with surrounding blank lines
  // so `remark-math` always renders them as centered display math blocks
  // (matching Live Preview even when users omit blank lines around `$$`).
  const transformedLines: string[] = [];
  for (const line of structure.lines) {
    const mathStart = mathStartLines.get(line.number);
    if (mathStart) {
      if (
        transformedLines.length > 0 &&
        transformedLines[transformedLines.length - 1].trim() !== ''
      ) {
        transformedLines.push('');
      }
      if (mathStart.singleLine) {
        transformedLines.push('$$', mathStart.tex, '$$', '');
      } else {
        transformedLines.push(line.text);
      }
      continue;
    }

    if (structure.protectedLines.has(line.number) || tocLines.has(line.number)) {
      transformedLines.push(line.text);
      if (mathEndLines.has(line.number)) {
        transformedLines.push('');
      }
      continue;
    }

    transformedLines.push(transformInlineTyporaExtensions(line.text));
  }

  if (tocLines.size === 0) {
    return transformedLines.join('\n');
  }

  // Pass 2: build [TOC] from the transformed text so heading text & slug IDs
  // match the rendered HTML headings (e.g. after emoji shortcode expansion).
  const joined = transformedLines.join('\n');
  const tocHtml = buildTocHtml(extractOutline(joined));
  return transformedLines
    .map((text) => (/^[ \t]{0,3}\[TOC\][ \t]*$/i.test(text) ? tocHtml : text))
    .join('\n');
}

// ---------------------------------------------------------------------------
// Custom Rehype Plugins (Heading IDs, GitHub Callouts, Mermaid Pre-blocks)
// ---------------------------------------------------------------------------

function extractTextFromHast(node: HastNode): string {
  if (node.type === 'text') return node.value ?? '';
  if (!node.children) return '';
  return node.children.map(extractTextFromHast).join('');
}

const CALLOUT_LABELS: Record<string, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
};

function rehypeTyporaEnhancements() {
  return (tree: HastNode) => {
    const slugCounts = new Map<string, number>();

    const visit = (node: HastNode): void => {
      if (!node.children) return;

      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];

        // 1. Add matching anchor IDs to h1..h6 headings (for [TOC] links)
        if (
          child.type === 'element' &&
          child.tagName &&
          /^h[1-6]$/.test(child.tagName)
        ) {
          const text = extractTextFromHast(child).trim();
          const base = slugifyHeading(text);
          const count = slugCounts.get(base) ?? 0;
          slugCounts.set(base, count + 1);
          const id = count === 0 ? base : `${base}-${count}`;
          child.properties = { ...(child.properties ?? {}), id };
        }

        // 2. Transform Mermaid fenced code blocks into <pre class="mermaid">
        if (
          child.type === 'element' &&
          child.tagName === 'pre' &&
          child.children &&
          child.children.length === 1 &&
          child.children[0].type === 'element' &&
          child.children[0].tagName === 'code'
        ) {
          const codeEl = child.children[0];
          const classNames = codeEl.properties?.className;
          const isMermaid =
            (Array.isArray(classNames) &&
              classNames.includes('language-mermaid')) ||
            classNames === 'language-mermaid';
          if (isMermaid) {
            const rawCode = extractTextFromHast(codeEl);
            node.children[i] = {
              type: 'element',
              tagName: 'pre',
              properties: { className: ['mermaid'] },
              children: [{ type: 'text', value: rawCode }],
            };
            continue;
          }
        }

        // 3. Transform GitHub/Typora Callouts (> [!NOTE] ...) into styled div.md-callout
        if (
          child.type === 'element' &&
          child.tagName === 'blockquote' &&
          child.children
        ) {
          const firstParagraphIdx = child.children.findIndex(
            (c) => c.type === 'element' && c.tagName === 'p'
          );
          if (firstParagraphIdx !== -1) {
            const firstP = child.children[firstParagraphIdx];
            const firstChild = firstP.children?.[0];
            if (firstChild && firstChild.type === 'text' && firstChild.value) {
              const calloutRe =
                /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+([^\n]*))?(?:\r?\n)?/i;
              const match = calloutRe.exec(firstChild.value);
              if (match) {
                const type = match[1].toLowerCase();
                const customTitle = (match[2] ?? '').trim();
                const titleText = customTitle || CALLOUT_LABELS[type] || type;

                // Strip the [!TYPE] header text from the first paragraph
                const remainder = firstChild.value.slice(match[0].length);
                const newPChildren = [...(firstP.children ?? [])];
                if (remainder.length > 0) {
                  newPChildren[0] = { type: 'text', value: remainder };
                } else {
                  newPChildren.shift();
                  // Also remove a leading <br> if present
                  if (
                    newPChildren[0]?.type === 'element' &&
                    newPChildren[0].tagName === 'br'
                  ) {
                    newPChildren.shift();
                  }
                }

                const bodyChildren: HastNode[] = [];
                if (newPChildren.length > 0) {
                  bodyChildren.push({
                    ...firstP,
                    children: newPChildren,
                  });
                }
                for (let k = firstParagraphIdx + 1; k < child.children.length; k++) {
                  bodyChildren.push(child.children[k]);
                }

                const calloutDiv: HastNode = {
                  type: 'element',
                  tagName: 'div',
                  properties: {
                    className: ['md-callout', `md-callout-${type}`],
                  },
                  children: [
                    {
                      type: 'element',
                      tagName: 'div',
                      properties: { className: ['md-callout-title'] },
                      children: [{ type: 'text', value: titleText }],
                    },
                    {
                      type: 'element',
                      tagName: 'div',
                      properties: { className: ['md-callout-body'] },
                      children: bodyChildren,
                    },
                  ],
                };

                node.children[i] = calloutDiv;
                visit(calloutDiv);
                continue;
              }
            }
          }
        }

        visit(child);
      }
    };

    visit(tree);
  };
}

// ---------------------------------------------------------------------------
// HTML Sanitization (DOMPurify in browser + defensive fallback in headless env)
// ---------------------------------------------------------------------------

function sanitizeExportHtml(html: string): string {
  if (DOMPurify && DOMPurify.isSupported) {
    return DOMPurify.sanitize(html, {
      ADD_TAGS: [
        'mark',
        'kbd',
        'u',
        'sub',
        'sup',
        'del',
        'details',
        'summary',
        'figure',
        'figcaption',
        'video',
        'audio',
        'source',
        'nav',
        'section',
        'input',
        // KaTeX MathML & SVG elements
        'math',
        'semantics',
        'mrow',
        'mi',
        'mo',
        'mn',
        'msup',
        'msub',
        'msubsup',
        'mfrac',
        'msqrt',
        'mroot',
        'mover',
        'munder',
        'munderover',
        'mtable',
        'mtr',
        'mtd',
        'mtext',
        'mspace',
        'mpadded',
        'mstyle',
        'annotation',
        'svg',
        'path',
        'line',
        'rect',
        'g',
      ],
      ADD_ATTR: [
        'class',
        'id',
        'style',
        'open',
        'controls',
        'type',
        'checked',
        'disabled',
        'align',
        'colspan',
        'rowspan',
        'aria-hidden',
        'aria-label',
        'data-footnote-ref',
        'data-footnote-backref',
        'xmlns',
        'encoding',
        'viewBox',
        'width',
        'height',
        'd',
        'fill',
        'stroke',
        'preserveAspectRatio',
      ],
      FORBID_TAGS: [
        'style',
        'script',
        'iframe',
        'object',
        'embed',
        'form',
        'base',
        'meta',
      ],
    });
  }

  // Defensive fallback sanitizer when running in headless test environments (no window/DOM)
  const decodeHtmlEntitiesForSchemeCheck = (raw: string): string =>
    raw
      .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
        const cp = Number.parseInt(hex, 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
      })
      .replace(/&#(\d+);?/g, (_m, dec: string) => {
        const cp = Number.parseInt(dec, 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
      })
      .replace(/&colon;/gi, ':')
      .replace(/&tab;/gi, '\t')
      .replace(/&newline;/gi, '\n')
      .replace(/[\u0000-\u0020]+/g, '');

  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '')
    .replace(/<style\b[^>]*\/?>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>/gi, '')
    .replace(/<iframe\b[^>]*\/?>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object\s*>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/<form\b[^>]*>[\s\S]*?<\/form\s*>/gi, '')
    .replace(/<\/?(?:form|base|meta)\b[^>]*\/?>/gi, '')
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/\s+on[a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /(href|src|xlink:href|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
      (match, attr: string, dq?: string, sq?: string, bare?: string) => {
        const val = dq ?? sq ?? bare ?? '';
        const normalized = decodeHtmlEntitiesForSchemeCheck(val);
        if (/^(?:javascript:|vbscript:|data:text\/html)/i.test(normalized)) {
          return `${attr}="#"`;
        }
        return match;
      }
    );
}

// ---------------------------------------------------------------------------
// Standalone Theme CSS (5 Typora themes + print support)
// ---------------------------------------------------------------------------

interface ThemePalette {
  bg: string;
  fg: string;
  muted: string;
  border: string;
  accent: string;
  codeBg: string;
  quoteBg: string;
  tableHeaderBg: string;
  tableAltBg: string;
  fontBody: string;
  fontHeading: string;
  fontMono: string;
}

const EXPORT_THEMES: Record<TyporaTheme, ThemePalette> = {
  github: {
    bg: '#ffffff',
    fg: '#24292f',
    muted: '#57606a',
    border: '#d0d7de',
    accent: '#0969da',
    codeBg: '#f6f8fa',
    quoteBg: '#f6f8fa',
    tableHeaderBg: '#f6f8fa',
    tableAltBg: '#fbfcfd',
    fontBody:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif',
    fontHeading:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif',
    fontMono:
      'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
  },
  newsprint: {
    bg: '#f3f2ee',
    fg: '#1f0909',
    muted: '#5c5550',
    border: '#d5d0c5',
    accent: '#065588',
    codeBg: '#e9e6dc',
    quoteBg: '#ebe8df',
    tableHeaderBg: '#e7e3d8',
    tableAltBg: '#eeece4',
    fontBody: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
    fontHeading: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
    fontMono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  night: {
    bg: '#1c2128',
    fg: '#cdd9e5',
    muted: '#8b949e',
    border: '#373e47',
    accent: '#539bf5',
    codeBg: '#22272e',
    quoteBg: '#22272e',
    tableHeaderBg: '#262c36',
    tableAltBg: '#20262e',
    fontBody:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif',
    fontHeading:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif',
    fontMono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  vue: {
    bg: '#ffffff',
    fg: '#34495e',
    muted: '#64748b',
    border: '#e2e8f0',
    accent: '#42b983',
    codeBg: '#f8fafc',
    quoteBg: '#f3faf7',
    tableHeaderBg: '#f1f5f9',
    tableAltBg: '#f8fafc',
    fontBody:
      '"Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    fontHeading:
      '"Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    fontMono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  gothic: {
    bg: '#fcfcfc',
    fg: '#222222',
    muted: '#666666',
    border: '#dddddd',
    accent: '#4f46e5',
    codeBg: '#f4f4f5',
    quoteBg: '#f4f4f5',
    tableHeaderBg: '#f4f4f5',
    tableAltBg: '#fafafa',
    fontBody: '"Didact Gothic", "Avenir Next", "Segoe UI", sans-serif',
    fontHeading: '"Didact Gothic", "Avenir Next", "Segoe UI", sans-serif',
    fontMono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
};

function buildStandaloneCss(theme: TyporaTheme): string {
  const p = EXPORT_THEMES[theme] ?? EXPORT_THEMES.github;
  const isDark = theme === 'night';

  return `
:root { color-scheme: ${isDark ? 'dark' : 'light'}; }
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: ${p.bg};
  color: ${p.fg};
  font-family: ${p.fontBody};
  font-size: 16px;
  line-height: 1.7;
  -webkit-font-smoothing: antialiased;
}
.typomark-doc {
  max-width: 860px;
  margin: 0 auto;
  padding: 48px 36px 80px;
}
h1, h2, h3, h4, h5, h6 {
  font-family: ${p.fontHeading};
  font-weight: 700;
  line-height: 1.3;
  margin: 1.5em 0 0.65em;
}
h1 { font-size: 2.1em; padding-bottom: 0.3em; border-bottom: 1px solid ${p.border}; }
h2 { font-size: 1.55em; padding-bottom: 0.25em; border-bottom: 1px solid ${p.border}; }
h3 { font-size: 1.25em; }
h4 { font-size: 1.05em; }
p { margin: 0.85em 0; }
a { color: ${p.accent}; text-decoration: none; }
a:hover { text-decoration: underline; }
.md-wikilink {
  color: ${p.accent};
  background: rgba(37, 99, 235, 0.09);
  border-bottom: 1px solid rgba(37, 99, 235, 0.35);
  border-radius: 3px;
  padding: 0.04em 0.28em;
  font-weight: 500;
}
hr { border: 0; border-top: 2px solid ${p.border}; margin: 2em 0; }
blockquote {
  margin: 1em 0;
  padding: 0.5em 1em;
  border-left: 4px solid ${p.accent};
  background: ${p.quoteBg};
  color: ${p.muted};
  border-radius: 0 6px 6px 0;
}
blockquote > :first-child { margin-top: 0; }
blockquote > :last-child { margin-bottom: 0; }
code {
  font-family: ${p.fontMono};
  font-size: 0.88em;
  background: ${p.codeBg};
  padding: 0.15em 0.38em;
  border-radius: 4px;
}
pre {
  background: ${p.codeBg};
  border: 1px solid ${p.border};
  border-radius: 8px;
  padding: 14px 16px;
  overflow-x: auto;
  line-height: 1.55;
}
pre code { background: transparent; padding: 0; font-size: 0.88em; }
pre.mermaid { text-align: center; background: transparent; border: none; }
table {
  width: 100%;
  border-collapse: collapse;
  margin: 1.25em 0;
  font-size: 0.95em;
}
th, td {
  border: 1px solid ${p.border};
  padding: 8px 12px;
  text-align: left;
}
thead th { background: ${p.tableHeaderBg}; font-weight: 600; }
tbody tr:nth-child(even) { background: ${p.tableAltBg}; }
img { max-width: 100%; height: auto; border-radius: 6px; }
mark {
  background: ${isDark ? 'rgba(250, 204, 21, 0.28)' : '#fef08a'};
  color: inherit;
  padding: 0.08em 0.22em;
  border-radius: 3px;
}
kbd {
  display: inline-block;
  padding: 2px 6px;
  font-family: ${p.fontMono};
  font-size: 0.82em;
  border: 1px solid ${p.border};
  border-bottom-width: 2px;
  border-radius: 4px;
  background: ${p.codeBg};
}
ul.contains-task-list { list-style: none; padding-left: 0.4em; }
li.task-list-item input[type="checkbox"] { margin-right: 0.5em; }
.md-toc {
  background: ${p.codeBg};
  border: 1px solid ${p.border};
  border-radius: 8px;
  padding: 14px 18px;
  margin: 1.25em 0;
}
.md-toc-title {
  font-size: 0.82em;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: ${p.muted};
  margin-bottom: 8px;
}
.md-toc-list { list-style: none; margin: 0; padding: 0; }
.md-toc-item { margin: 3px 0; }
.md-callout {
  margin: 1.15em 0;
  padding: 12px 16px;
  border-left: 4px solid ${p.accent};
  border-radius: 0 8px 8px 0;
  background: ${p.quoteBg};
}
.md-callout-title {
  font-weight: 700;
  margin-bottom: 6px;
  font-size: 0.95em;
}
.md-callout-note { border-left-color: #3b82f6; }
.md-callout-note .md-callout-title { color: #3b82f6; }
.md-callout-tip { border-left-color: #10b981; }
.md-callout-tip .md-callout-title { color: #10b981; }
.md-callout-important { border-left-color: #8b5cf6; }
.md-callout-important .md-callout-title { color: #8b5cf6; }
.md-callout-warning { border-left-color: #f59e0b; }
.md-callout-warning .md-callout-title { color: #f59e0b; }
.md-callout-caution { border-left-color: #ef4444; }
.md-callout-caution .md-callout-title { color: #ef4444; }
.md-callout-body > :first-child { margin-top: 0; }
.md-callout-body > :last-child { margin-bottom: 0; }
.katex-display { overflow-x: auto; overflow-y: hidden; padding: 4px 0; }
.footnotes { margin-top: 2.5em; padding-top: 1em; border-top: 1px solid ${p.border}; font-size: 0.9em; color: ${p.muted}; }
@media print {
  body { background: #ffffff !important; color: #111111 !important; }
  .typomark-doc { max-width: 100%; padding: 0; }
  pre, blockquote, table, .md-callout { break-inside: avoid; }
}
`.trim();
}

function wrapStandaloneHtmlDocument(
  bodyHtml: string,
  title: string,
  theme: TyporaTheme
): string {
  const safeTitle = escapeHtmlAttr(title || 'Untitled Document');
  const css = buildStandaloneCss(theme);
  const hasMermaid = bodyHtml.includes('class="mermaid"');
  const mermaidTheme = theme === 'night' ? 'dark' : 'default';

  const mermaidScript = hasMermaid
    ? `\n<script type="module">
import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
mermaid.initialize({ startOnLoad: true, theme: '${mermaidTheme}', securityLevel: 'strict' });
</script>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" crossorigin="anonymous" />
  <style>
${css}
  </style>
</head>
<body>
  <article class="typomark-doc">
${bodyHtml}
  </article>${mermaidScript}
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Render Markdown to 100% spec-compliant, sanitized HTML supporting GFM tables,
 * task lists, footnotes, frontmatter, KaTeX math, GitHub callouts, Typora highlight
 * (==), subscript (~), superscript (^), [TOC], emoji shortcodes, and Mermaid blocks.
 */
export async function renderMarkdownToHtml(
  markdown: string,
  options: RenderMarkdownOptions = {}
): Promise<string> {
  const {
    standalone = false,
    title = 'Untitled Document',
    theme = 'github',
    includeDefaultTitle = false,
  } = options;

  const cleanMarkdown = stripNotesComment(markdown ?? '');
  const preprocessed = preprocessMarkdownForExport(cleanMarkdown);

  const file = await unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ['yaml', 'toml'])
    .use(remarkGfm)
    .use(remarkBreaks)
    .use(remarkMath)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeTyporaEnhancements)
    .use(rehypeKatex, { throwOnError: false, strict: false })
    .use(rehypeStringify)
    .process(preprocessed);

  let sanitizedFragment = sanitizeExportHtml(String(file));

  if (includeDefaultTitle) {
    const cleanTitle = (title || '').trim().replace(/\.(md|markdown)$/i, '').trim();
    const startsWithH1 = /^\s*<h1[\s>]/i.test(sanitizedFragment);
    if (cleanTitle && !startsWithH1) {
      sanitizedFragment = `<h1>${escapeHtmlAttr(cleanTitle)}</h1>\n${sanitizedFragment}`;
    }
  }

  if (standalone) {
    const cleanDocTitle = (title || 'Untitled Document')
      .trim()
      .replace(/\.(md|markdown)$/i, '')
      .trim();
    return wrapStandaloneHtmlDocument(
      sanitizedFragment,
      cleanDocTitle || 'Untitled Document',
      theme
    );
  }
  return sanitizedFragment;
}

function sanitizeFileName(title: string, ext: string): string {
  const base = (title || 'untitled')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const cleanBase = base || 'untitled';
  return cleanBase.toLowerCase().endsWith(`.${ext}`)
    ? cleanBase
    : `${cleanBase}.${ext}`;
}

function triggerFileDownload(
  content: string,
  fileName: string,
  mimeType: string
): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Download the raw Markdown document as a `.md` file.
 */
export function exportMarkdownFile(title: string, content: string): void {
  const fileName = sanitizeFileName(title, 'md');
  const cleanContent = stripNotesComment(content ?? '');
  triggerFileDownload(cleanContent, fileName, 'text/markdown;charset=utf-8');
}

/**
 * Render and download the document as a self-contained standalone `.html` file
 * with embedded Typora theme CSS, KaTeX stylesheet, and Mermaid support.
 */
export async function exportHtmlFile(
  title: string,
  content: string,
  theme: TyporaTheme = 'github'
): Promise<void> {
  const html = await renderMarkdownToHtml(content, {
    standalone: true,
    title,
    theme,
    includeDefaultTitle: true,
  });
  const fileName = sanitizeFileName(title, 'html');
  triggerFileDownload(html, fileName, 'text/html;charset=utf-8');
}

/**
 * Open a clean hidden print iframe with rendered HTML + Typora theme CSS and trigger print().
 */
export async function printDocument(
  title: string,
  content: string,
  theme: TyporaTheme = 'github'
): Promise<void> {
  if (typeof document === 'undefined') return;

  const html = await renderMarkdownToHtml(content, {
    standalone: true,
    title,
    theme,
    includeDefaultTitle: true,
  });

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!iframeDoc || !iframe.contentWindow) {
    iframe.remove();
    return;
  }

  iframeDoc.open();
  iframeDoc.write(html);
  iframeDoc.close();

  const cleanup = (): void => {
    setTimeout(() => {
      if (iframe.parentNode) iframe.remove();
    }, 500);
  };

  iframe.contentWindow.addEventListener('afterprint', cleanup, { once: true });

  // Wait briefly for external stylesheets (KaTeX) to finish loading before printing
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };
    iframe.addEventListener('load', () => setTimeout(done, 150), { once: true });
    setTimeout(done, 800);
  });

  try {
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
  } finally {
    setTimeout(cleanup, 3000);
  }
}
