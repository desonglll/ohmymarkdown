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
import {
  getWhiteboardThumbnailUrl,
  parseWhiteboardUri,
} from '@/features/whiteboard/whiteboardEmbed';
import { formatImageWidthCss, parseImageSpec } from '@/utils/imageSize';
import { resolveDirectOssUrlsInHtml } from '@/utils/mediaUpload';

export type PdfPageSize = 'A4' | 'Letter';
export type PdfMarginPreset = 'normal' | 'compact' | 'wide';

export interface PrintPdfOptions {
  /** Paper size for `@page` (default: `'A4'`) */
  pageSize?: PdfPageSize;
  /** Margin preset: `normal` (18mm/16mm), `compact` (12mm), `wide` (24mm/22mm) */
  margin?: PdfMarginPreset;
  /** Prepend filename/title as `<h1>` when the document does not start with one (default: `true`) */
  includeTitle?: boolean;
  /** Apply 2em Chinese first-line indent on body prose paragraphs */
  paragraphIndent?: boolean;
  /** Base screen/print font size in px (mapped cleanly to print pt scale) */
  fontSize?: number;
  /** Active body font stack (inherited from editor preferences when available) */
  fontBody?: string;
  /** Active heading font stack */
  fontHeading?: string;
  /** Active monospace font stack */
  fontMono?: string;
  /** Render subtle running header (document title) and page counter via `@page` margin boxes (default: `true`) */
  showHeaderFooter?: boolean;
  /** Start each subsequent H1 section on a new page (default: `false`) */
  pageBreakBeforeH1?: boolean;
}

export interface RenderMarkdownOptions {
  standalone?: boolean;
  title?: string;
  theme?: TyporaTheme;
  /** When true, prepends the filename/title as an <h1> if the body doesn't already start with one */
  includeDefaultTitle?: boolean;
  /** Optional print/PDF typography & pagination overrides for standalone HTML */
  printOptions?: PrintPdfOptions;
  /** When true, omits external CDN `<script>`/`<link>` tags (used by local print iframe which injects bundled KaTeX & pre-rendered Mermaid SVGs) */
  forLocalPrint?: boolean;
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
        //    and annotate normal fenced code blocks with `data-lang` + `md-code-short`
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
          const classList = Array.isArray(classNames)
            ? classNames.map(String)
            : typeof classNames === 'string'
              ? classNames.split(/\s+/)
              : [];
          const langClass = classList.find((c) => c.startsWith('language-'));
          const lang = langClass ? langClass.slice('language-'.length).toLowerCase() : '';
          const rawCode = extractTextFromHast(codeEl);

          if (lang === 'mermaid') {
            node.children[i] = {
              type: 'element',
              tagName: 'pre',
              properties: { className: ['mermaid'] },
              children: [{ type: 'text', value: rawCode }],
            };
            continue;
          }

          const lineCount = rawCode.replace(/\n$/, '').split('\n').length;
          const existingPreClasses = Array.isArray(child.properties?.className)
            ? child.properties.className.map(String)
            : [];
          const nextPreClasses = [...existingPreClasses, 'md-code-block'];
          if (lineCount <= 18) nextPreClasses.push('md-code-short');
          child.properties = {
            ...(child.properties ?? {}),
            className: nextPreClasses,
            ...(lang && lang !== 'text' && lang !== 'plaintext' ? { 'data-lang': lang } : {}),
          };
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

        // 4. Resolve `whiteboard:<id>` embedded whiteboards & custom `#w=<px|% >` image widths
        if (
          child.type === 'element' &&
          child.tagName === 'img' &&
          typeof child.properties?.src === 'string'
        ) {
          const parsedWb = parseWhiteboardUri(child.properties.src);
          if (parsedWb) {
            child.properties = {
              ...child.properties,
              src: getWhiteboardThumbnailUrl(parsedWb.boardId),
              className: ['md-whiteboard-export-img'],
              style: `max-height:${parsedWb.height}px;width:auto;max-width:100%;display:block;margin:14px auto;padding:12px;border-radius:10px;border:1px solid #e5e3dc;background:#ffffff;`,
            };
          } else {
            const rawAlt = typeof child.properties.alt === 'string' ? child.properties.alt : '';
            const parsedImg = parseImageSpec(rawAlt, child.properties.src);
            const widthCss = formatImageWidthCss(parsedImg.width);
            if (widthCss) {
              const existingStyle =
                typeof child.properties.style === 'string' ? child.properties.style.trim() : '';
              const nextStyle = `${existingStyle ? `${existingStyle};` : ''}width:${widthCss};max-width:100%;height:auto;`;
              child.properties = {
                ...child.properties,
                src: parsedImg.cleanSrc,
                alt: parsedImg.displayAlt,
                style: nextStyle,
              };
            }
          }
        }

        // 5. Promote standalone `<p><img alt="..." title="..."></p>` with title/caption into semantic `<figure><figcaption>`
        if (
          child.type === 'element' &&
          child.tagName === 'p' &&
          child.children &&
          child.children.length === 1 &&
          child.children[0].type === 'element' &&
          child.children[0].tagName === 'img' &&
          typeof child.children[0].properties?.src === 'string' &&
          !parseWhiteboardUri(child.children[0].properties.src)
        ) {
          const imgNode = child.children[0];
          const rawAlt = typeof imgNode.properties?.alt === 'string' ? imgNode.properties.alt : '';
          const rawTitle =
            typeof imgNode.properties?.title === 'string' ? imgNode.properties.title.trim() : '';
          const parsedImg = parseImageSpec(rawAlt, imgNode.properties!.src as string);
          const displayAlt = parsedImg.displayAlt.trim();
          const hasCustomCaption = Boolean(rawTitle) || (Boolean(displayAlt) && displayAlt !== 'image');

          if (hasCustomCaption) {
            // Ensure image width style & clean src are applied before wrapping
            const widthCss = formatImageWidthCss(parsedImg.width);
            if (widthCss) {
              const existingStyle =
                typeof imgNode.properties?.style === 'string' ? imgNode.properties.style.trim() : '';
              const nextStyle = existingStyle.includes('width:')
                ? existingStyle
                : `${existingStyle ? `${existingStyle};` : ''}width:${widthCss};max-width:100%;height:auto;`;
              imgNode.properties = {
                ...imgNode.properties,
                src: parsedImg.cleanSrc,
                alt: displayAlt,
                style: nextStyle,
              };
            }

            const captionChildren: HastNode[] = [];
            if (displayAlt && rawTitle && displayAlt !== rawTitle) {
              captionChildren.push(
                {
                  type: 'element',
                  tagName: 'span',
                  properties: {
                    style: 'display:block;font-weight:560;color:inherit;margin-bottom:2px;',
                  },
                  children: [{ type: 'text', value: displayAlt }],
                },
                {
                  type: 'element',
                  tagName: 'span',
                  properties: { style: 'display:block;opacity:0.78;' },
                  children: [{ type: 'text', value: rawTitle }],
                }
              );
            } else {
              captionChildren.push({
                type: 'text',
                value: rawTitle || displayAlt,
              });
            }

            node.children[i] = {
              type: 'element',
              tagName: 'figure',
              properties: {
                className: ['md-figure'],
                style: 'margin:16px 0;text-align:center;',
              },
              children: [
                imgNode,
                {
                  type: 'element',
                  tagName: 'figcaption',
                  properties: {
                    style: 'margin-top:6px;font-size:0.86em;opacity:0.78;line-height:1.45;',
                  },
                  children: captionChildren,
                },
              ],
            };
            continue;
          }
        }

        visit(child);
      }
    };

    visit(tree);
  };
}

const HAST_KINSOKU_BEFORE_RE = /[（《【『「“‘(\[]{1,4}$/;
const HAST_KINSOKU_AFTER_RE = /^[，。、；：！？）》】』」”’…—·,.;:!?\)\]]{1,4}/;

function hasHastClass(node: HastNode | undefined, cls: string): boolean {
  if (!node || node.type !== 'element') return false;
  const cn = node.properties?.className;
  if (Array.isArray(cn)) return cn.includes(cls);
  if (typeof cn === 'string') return cn.split(/\s+/).includes(cls);
  return false;
}

/**
 * Post-KaTeX HAST pass: wraps inline `<span class="katex">` together with immediately
 * adjacent opening/closing CJK punctuation inside `<span class="md-kinsoku-glue">`
 * (`white-space: nowrap`) so PDF exports, standalone HTML, and shared reader pages
 * never orphan commas/periods after inline math formulas.
 */
function rehypeKinsokuMathGlue() {
  return (tree: HastNode) => {
    const visit = (node: HastNode): void => {
      if (!node.children || node.children.length === 0) return;

      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (
          child.type === 'element' &&
          child.tagName === 'span' &&
          hasHastClass(child, 'katex') &&
          !hasHastClass(node, 'katex-display') &&
          !hasHastClass(node, 'md-kinsoku-glue')
        ) {
          const prev = i > 0 ? node.children[i - 1] : undefined;
          const next = i + 1 < node.children.length ? node.children[i + 1] : undefined;

          const beforeMatch =
            prev?.type === 'text' && prev.value
              ? HAST_KINSOKU_BEFORE_RE.exec(prev.value)
              : null;
          const afterMatch =
            next?.type === 'text' && next.value
              ? HAST_KINSOKU_AFTER_RE.exec(next.value)
              : null;

          if (beforeMatch || afterMatch) {
            const glueChildren: HastNode[] = [];
            if (beforeMatch && prev && prev.value) {
              const punct = beforeMatch[0];
              prev.value = prev.value.slice(0, prev.value.length - punct.length);
              glueChildren.push({ type: 'text', value: punct });
            }
            glueChildren.push(child);
            if (afterMatch && next && next.value) {
              const punct = afterMatch[0];
              next.value = next.value.slice(punct.length);
              glueChildren.push({ type: 'text', value: punct });
            }
            node.children[i] = {
              type: 'element',
              tagName: 'span',
              properties: { className: ['md-kinsoku-glue'] },
              children: glueChildren,
            };
            continue;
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
        'data-lang',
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

const CJK_SANS_FALLBACK =
  '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Source Han Sans SC", "Microsoft YaHei", sans-serif';
const CJK_SERIF_FALLBACK =
  '"Songti SC", "Noto Serif SC", "Source Han Serif SC", "STSong", serif';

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
    fontBody: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", ${CJK_SANS_FALLBACK}`,
    fontHeading: `-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", ${CJK_SANS_FALLBACK}`,
    fontMono:
      'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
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
    fontBody: `"PT Serif", Georgia, "Iowan Old Style", "Times New Roman", ${CJK_SERIF_FALLBACK}`,
    fontHeading: `"PT Serif", Georgia, "Iowan Old Style", "Times New Roman", ${CJK_SERIF_FALLBACK}`,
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
    fontBody: `-apple-system, BlinkMacSystemFont, "Segoe UI", ${CJK_SANS_FALLBACK}`,
    fontHeading: `-apple-system, BlinkMacSystemFont, "Segoe UI", ${CJK_SANS_FALLBACK}`,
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
    fontBody: `"Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", ${CJK_SANS_FALLBACK}`,
    fontHeading: `"Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", ${CJK_SANS_FALLBACK}`,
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
    fontBody: `"Inter", "Didact Gothic", "Avenir Next", "Segoe UI", ${CJK_SANS_FALLBACK}`,
    fontHeading: `"Inter", "Didact Gothic", "Avenir Next", "Segoe UI", ${CJK_SANS_FALLBACK}`,
    fontMono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  gemini: {
    bg: '#ffffff',
    fg: '#1f1f1f',
    muted: '#5f6368',
    border: '#e3e3e3',
    accent: '#1a73e8',
    codeBg: '#f8f9fa',
    quoteBg: '#f8fafd',
    tableHeaderBg: '#f0f4f9',
    tableAltBg: '#f8fafd',
    fontBody: `"Google Sans", "Inter", -apple-system, BlinkMacSystemFont, ${CJK_SANS_FALLBACK}`,
    fontHeading: `"Google Sans", "Inter", -apple-system, BlinkMacSystemFont, ${CJK_SANS_FALLBACK}`,
    fontMono: '"Google Sans Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  chatgpt: {
    bg: '#ffffff',
    fg: '#0d0d0d',
    muted: '#5d5d5d',
    border: '#e5e5e5',
    accent: '#10a37f',
    codeBg: '#f9f9f9',
    quoteBg: 'transparent',
    tableHeaderBg: '#f9f9f9',
    tableAltBg: 'transparent',
    fontBody: `"Söhne", "Inter", ui-sans-serif, -apple-system, BlinkMacSystemFont, ${CJK_SANS_FALLBACK}`,
    fontHeading: `"Söhne", "Inter", ui-sans-serif, -apple-system, BlinkMacSystemFont, ${CJK_SANS_FALLBACK}`,
    fontMono: '"Söhne Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
};

function escapeCssString(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, ' ');
}

function resolveMarginCss(preset: PdfMarginPreset | undefined): string {
  if (preset === 'compact') return '12mm 12mm 14mm';
  if (preset === 'wide') return '24mm 22mm 24mm';
  return '18mm 16mm 20mm';
}

function buildStandaloneCss(
  theme: TyporaTheme,
  title: string,
  printOptions?: PrintPdfOptions
): string {
  const p = EXPORT_THEMES[theme] ?? EXPORT_THEMES.github;
  const isDark = theme === 'night';
  const isBorderlessHeadingTheme = theme === 'gemini' || theme === 'chatgpt';
  const codeRadius = theme === 'gemini' ? '14px' : theme === 'chatgpt' ? '12px' : '8px';
  const bodyFont = printOptions?.fontBody?.trim() || p.fontBody;
  const headingFont = printOptions?.fontHeading?.trim() || p.fontHeading;
  const monoFont = printOptions?.fontMono?.trim() || p.fontMono;
  const basePx = Math.max(13, Math.min(20, Math.round(printOptions?.fontSize ?? 15.5)));
  const printPt = Number(((basePx / 16) * 10.5).toFixed(2));
  const pageSize = printOptions?.pageSize === 'Letter' ? 'Letter' : 'A4';
  const pageMargin = resolveMarginCss(printOptions?.margin);
  const showHeaderFooter = printOptions?.showHeaderFooter !== false;
  const safeRunningTitle = escapeCssString((title || '').slice(0, 72));
  const indentRule = printOptions?.paragraphIndent
    ? `.typomark-doc > p { text-indent: 2em; text-indent: 2ic; }`
    : '';
  const h1PageBreakRule = printOptions?.pageBreakBeforeH1
    ? `.typomark-doc > h1:not(:first-child) { break-before: page; page-break-before: always; }`
    : '';

  const pageMarginBoxes = showHeaderFooter
    ? `
  @top-right {
    content: "${safeRunningTitle}";
    font-family: ${bodyFont};
    font-size: 8.5pt;
    color: #6b7280;
    vertical-align: bottom;
    padding-bottom: 4mm;
  }
  @bottom-center {
    content: counter(page) " / " counter(pages);
    font-family: ${bodyFont};
    font-size: 8.5pt;
    color: #6b7280;
    vertical-align: top;
    padding-top: 4mm;
  }`
    : '';

  return `
:root { color-scheme: ${isDark ? 'dark' : 'light'}; }
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: ${p.bg};
  color: ${p.fg};
  font-family: ${bodyFont};
  font-size: ${basePx}px;
  line-height: 1.72;
  letter-spacing: 0.004em;
  font-feature-settings: "kern" 1, "liga" 1;
  -webkit-font-smoothing: antialiased;
}
.typomark-doc {
  max-width: 820px;
  margin: 0 auto;
  padding: 48px 36px 80px;
  overflow-wrap: break-word;
  word-wrap: break-word;
  line-break: strict;
}
.typomark-doc > :first-child { margin-top: 0; }
h1, h2, h3, h4, h5, h6 {
  font-family: ${headingFont};
  font-weight: 700;
  line-height: 1.32;
  margin: 1.45em 0 0.6em;
  letter-spacing: -0.01em;
}
h1 { font-size: ${isBorderlessHeadingTheme ? '1.76em' : '1.95em'}; padding-bottom: ${isBorderlessHeadingTheme ? '0.1em' : '0.28em'}; border-bottom: ${isBorderlessHeadingTheme ? 'none' : `1.5px solid ${p.border}`}; }
h2 { font-size: ${isBorderlessHeadingTheme ? '1.36em' : '1.48em'}; padding-bottom: ${isBorderlessHeadingTheme ? '0.06em' : '0.22em'}; border-bottom: ${isBorderlessHeadingTheme ? 'none' : `1px solid ${p.border}`}; }
h3 { font-size: 1.22em; }
h4 { font-size: 1.06em; }
h5 { font-size: 0.96em; }
h6 { font-size: 0.9em; color: ${p.muted}; }
p { margin: 0.78em 0; }
${indentRule}
a { color: ${p.accent}; text-decoration: none; overflow-wrap: anywhere; }
a:hover { text-decoration: underline; }
.md-kinsoku-glue { white-space: nowrap; }
.md-wikilink {
  color: ${p.accent};
  background: rgba(37, 99, 235, 0.08);
  border-bottom: 1px solid rgba(37, 99, 235, 0.35);
  border-radius: 3px;
  padding: 0.04em 0.28em;
  font-weight: 500;
}
ul, ol { margin: 0.7em 0; padding-left: 1.75em; }
li { margin: 0.28em 0; }
li > p { margin: 0.3em 0; }
hr { border: 0; border-top: 1.5px solid ${p.border}; margin: 1.8em 0; }
blockquote {
  margin: 1em 0;
  padding: 0.55em 1.05em;
  border-left: 3.5px solid ${p.accent};
  background: ${p.quoteBg};
  color: ${p.muted};
  border-radius: 0 6px 6px 0;
}
blockquote > :first-child { margin-top: 0; }
blockquote > :last-child { margin-bottom: 0; }
code {
  font-family: ${monoFont};
  font-size: 0.87em;
  background: ${p.codeBg};
  padding: 0.14em 0.36em;
  border-radius: 4px;
  overflow-wrap: anywhere;
}
pre {
  position: relative;
  background: ${p.codeBg};
  border: 1px solid ${p.border};
  border-radius: ${codeRadius};
  padding: 13px 16px;
  margin: 1.05em 0;
  overflow-x: auto;
  line-height: 1.56;
  tab-size: 2;
}
pre.md-code-block[data-lang] {
  padding-top: 26px;
}
pre.md-code-block[data-lang]::before {
  content: attr(data-lang);
  position: absolute;
  top: 6px;
  right: 12px;
  font-family: ${monoFont};
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: ${p.muted};
  opacity: 0.8;
}
pre code { background: transparent; padding: 0; font-size: 0.86em; overflow-wrap: normal; }
pre.mermaid, .md-mermaid-box {
  text-align: center;
  background: transparent;
  border: none;
  padding: 8px 0;
  margin: 1.1em 0;
}
.md-mermaid-box svg {
  max-width: 100%;
  height: auto;
  display: inline-block;
}
table {
  width: 100%;
  border-collapse: collapse;
  margin: 1.2em 0;
  font-size: 0.93em;
}
th, td {
  border: 1px solid ${p.border};
  padding: 7px 11px;
  text-align: left;
  vertical-align: top;
  overflow-wrap: break-word;
}
thead th { background: ${p.tableHeaderBg}; font-weight: 600; }
tbody tr:nth-child(even) { background: ${p.tableAltBg}; }
img { max-width: 100%; height: auto; border-radius: 6px; }
figure { margin: 1.2em 0; text-align: center; }
figcaption { font-size: 0.86em; color: ${p.muted}; margin-top: 6px; }
mark {
  background: ${isDark ? 'rgba(250, 204, 21, 0.28)' : '#fef08a'};
  color: inherit;
  padding: 0.08em 0.22em;
  border-radius: 3px;
}
kbd {
  display: inline-block;
  padding: 1px 6px;
  font-family: ${monoFont};
  font-size: 0.82em;
  border: 1px solid ${p.border};
  border-bottom-width: 2px;
  border-radius: 4px;
  background: ${p.codeBg};
}
details {
  margin: 1em 0;
  padding: 10px 14px;
  border: 1px solid ${p.border};
  border-radius: 8px;
  background: ${p.codeBg};
}
details > summary {
  font-weight: 600;
  cursor: pointer;
}
ul.contains-task-list { list-style: none; padding-left: 0.35em; }
li.task-list-item input[type="checkbox"] {
  margin-right: 0.5em;
  vertical-align: -1px;
}
.md-toc {
  background: ${p.codeBg};
  border: 1px solid ${p.border};
  border-radius: 8px;
  padding: 14px 18px;
  margin: 1.25em 0;
}
.md-toc-title {
  font-size: 0.8em;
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
  padding: 11px 15px;
  border-left: 4px solid ${p.accent};
  border-radius: 0 8px 8px 0;
  background: ${p.quoteBg};
}
.md-callout-title {
  font-weight: 700;
  margin-bottom: 5px;
  font-size: 0.94em;
}
.md-callout-note { border-left-color: #2563eb; background: ${isDark ? 'rgba(37,99,235,0.12)' : '#eff6ff'}; }
.md-callout-note .md-callout-title { color: ${isDark ? '#60a5fa' : '#1d4ed8'}; }
.md-callout-tip { border-left-color: #059669; background: ${isDark ? 'rgba(5,150,105,0.12)' : '#ecfdf5'}; }
.md-callout-tip .md-callout-title { color: ${isDark ? '#34d399' : '#047857'}; }
.md-callout-important { border-left-color: #7c3aed; background: ${isDark ? 'rgba(124,58,237,0.12)' : '#f5f3ff'}; }
.md-callout-important .md-callout-title { color: ${isDark ? '#a78bfa' : '#6d28d9'}; }
.md-callout-warning { border-left-color: #d97706; background: ${isDark ? 'rgba(217,119,6,0.12)' : '#fffbeb'}; }
.md-callout-warning .md-callout-title { color: ${isDark ? '#fbbf24' : '#b45309'}; }
.md-callout-caution { border-left-color: #dc2626; background: ${isDark ? 'rgba(220,38,38,0.12)' : '#fef2f2'}; }
.md-callout-caution .md-callout-title { color: ${isDark ? '#f87171' : '#b91c1c'}; }
.md-callout-body > :first-child { margin-top: 0; }
.md-callout-body > :last-child { margin-bottom: 0; }
.katex { font-size: 1.04em; position: relative; }
u .katex::after { content: ''; position: absolute; left: 0; right: 0; bottom: -1px; height: 1.4px; background-color: currentColor; pointer-events: none; }
del .katex::before, s .katex::before { content: ''; position: absolute; left: 0; right: 0; top: 52%; height: 1.3px; background-color: currentColor; pointer-events: none; }
.katex-display { overflow-x: auto; overflow-y: hidden; padding: 4px 0; margin: 1em 0; }
.footnotes { margin-top: 2.2em; padding-top: 0.9em; border-top: 1px solid ${p.border}; font-size: 0.88em; color: ${p.muted}; }

/* Lezer syntax highlighting tokens (GitHub Light / Dark adaptive) */
.tok-keyword, .tok-operatorKeyword, .tok-modifier { color: ${isDark ? '#ff7b72' : '#cf222e'}; }
.tok-string, .tok-string2 { color: ${isDark ? '#a5d6ff' : '#0a3069'}; }
.tok-comment { color: ${isDark ? '#8b949e' : '#6e7781'}; font-style: italic; }
.tok-number, .tok-bool, .tok-atom, .tok-literal { color: ${isDark ? '#79c0ff' : '#0550ae'}; }
.tok-function, .tok-propertyName, .tok-labelName { color: ${isDark ? '#d2a8ff' : '#8250df'}; }
.tok-typeName, .tok-className, .tok-namespace, .tok-tagName { color: ${isDark ? '#7ee787' : '#116329'}; }
.tok-operator, .tok-punctuation { color: ${isDark ? '#c9d1d9' : '#24292f'}; }
.tok-variableName { color: ${isDark ? '#ffa657' : '#953800'}; }

@page {
  size: ${pageSize};
  margin: ${pageMargin};${pageMarginBoxes}
}

@media print {
  :root { color-scheme: light !important; }
  html, body {
    background: #ffffff !important;
    color: #111827 !important;
    font-size: ${printPt}pt !important;
    line-height: 1.68 !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .typomark-doc {
    max-width: 100% !important;
    margin: 0 !important;
    padding: 0 !important;
  }
  h1, h2, h3, h4, h5, h6 {
    color: #0f172a !important;
    break-after: avoid;
    page-break-after: avoid;
  }
  h1 { border-bottom-color: #cbd5e1 !important; }
  h2 { border-bottom-color: #e2e8f0 !important; }
  ${h1PageBreakRule}
  p, li {
    orphans: 3;
    widows: 3;
  }
  a {
    color: #1d4ed8 !important;
    text-decoration: none;
  }
  hr { border-top-color: #cbd5e1 !important; }
  blockquote {
    background: #f8fafc !important;
    border-left-color: #64748b !important;
    color: #334155 !important;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  code {
    background: #f1f5f9 !important;
    color: #0f172a !important;
  }
  pre {
    background: #f8fafc !important;
    border: 1px solid #cbd5e1 !important;
    color: #0f172a !important;
    white-space: pre-wrap !important;
    overflow-wrap: anywhere !important;
    word-break: break-word !important;
    overflow: visible !important;
    break-inside: auto;
    page-break-inside: auto;
  }
  pre.md-code-short {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  pre code {
    background: transparent !important;
    color: inherit !important;
    white-space: pre-wrap !important;
  }
  pre.md-code-block[data-lang]::before {
    color: #64748b !important;
  }
  /* Crisp high-contrast syntax colors on white paper even if Night theme was active */
  .tok-keyword, .tok-operatorKeyword, .tok-modifier { color: #cf222e !important; }
  .tok-string, .tok-string2 { color: #0a3069 !important; }
  .tok-comment { color: #57606a !important; }
  .tok-number, .tok-bool, .tok-atom, .tok-literal { color: #0550ae !important; }
  .tok-function, .tok-propertyName, .tok-labelName { color: #8250df !important; }
  .tok-typeName, .tok-className, .tok-namespace, .tok-tagName { color: #116329 !important; }
  .tok-operator, .tok-punctuation { color: #24292f !important; }
  .tok-variableName { color: #953800 !important; }
  /* Smart multi-page tables: repeat header row on every new page, never slice a row */
  table {
    break-inside: auto;
    page-break-inside: auto;
  }
  thead {
    display: table-header-group;
  }
  tfoot {
    display: table-footer-group;
  }
  tr, th, td {
    break-inside: avoid;
    page-break-inside: avoid;
    border-color: #cbd5e1 !important;
  }
  thead th {
    background: #f1f5f9 !important;
    color: #0f172a !important;
  }
  tbody tr:nth-child(even) {
    background: #f8fafc !important;
  }
  .md-toc {
    background: #f8fafc !important;
    border-color: #cbd5e1 !important;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .md-callout {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .md-callout-note { background: #eff6ff !important; border-left-color: #2563eb !important; }
  .md-callout-note .md-callout-title { color: #1d4ed8 !important; }
  .md-callout-tip { background: #ecfdf5 !important; border-left-color: #059669 !important; }
  .md-callout-tip .md-callout-title { color: #047857 !important; }
  .md-callout-important { background: #f5f3ff !important; border-left-color: #7c3aed !important; }
  .md-callout-important .md-callout-title { color: #6d28d9 !important; }
  .md-callout-warning { background: #fffbeb !important; border-left-color: #d97706 !important; }
  .md-callout-warning .md-callout-title { color: #b45309 !important; }
  .md-callout-caution { background: #fef2f2 !important; border-left-color: #dc2626 !important; }
  .md-callout-caution .md-callout-title { color: #b91c1c !important; }
  mark { background: #fef08a !important; color: #111827 !important; }
  kbd { background: #f1f5f9 !important; border-color: #cbd5e1 !important; color: #0f172a !important; }
  details { background: #f8fafc !important; border-color: #cbd5e1 !important; }
  .md-wikilink { color: #1d4ed8 !important; background: #eff6ff !important; border-bottom-color: #93c5fd !important; }
  .katex-display, .md-mermaid-box, figure {
    break-inside: avoid;
    page-break-inside: avoid;
    overflow: visible !important;
  }
  img, svg {
    max-width: 100% !important;
    max-height: 230mm !important;
    object-fit: contain;
    break-inside: avoid;
    page-break-inside: avoid;
  }
}
`.trim();
}

function wrapStandaloneHtmlDocument(
  bodyHtml: string,
  title: string,
  theme: TyporaTheme,
  printOptions?: PrintPdfOptions,
  forLocalPrint = false
): string {
  const safeTitle = escapeHtmlAttr(title || 'Untitled Document');
  const css = buildStandaloneCss(theme, title, printOptions);
  const hasMermaid = !forLocalPrint && bodyHtml.includes('class="mermaid"');
  const mermaidTheme = theme === 'night' ? 'dark' : 'default';

  const katexLink = forLocalPrint
    ? ''
    : '\n  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" crossorigin="anonymous" />';

  const mermaidScript = hasMermaid
    ? `\n<script type="module">
import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
mermaid.initialize({ startOnLoad: true, theme: '${mermaidTheme}', securityLevel: 'strict' });
</script>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>${katexLink}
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
    printOptions,
    forLocalPrint = false,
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
    .use(rehypeKinsokuMathGlue)
    .use(rehypeStringify)
    .process(preprocessed);

  let sanitizedFragment = sanitizeExportHtml(String(file));

  if (typeof window !== 'undefined' && sanitizedFragment.includes('.aliyuncs.com/uploads/')) {
    sanitizedFragment = await resolveDirectOssUrlsInHtml(sanitizedFragment);
  }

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
      theme,
      printOptions,
      forLocalPrint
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
 * Copies already-loaded KaTeX & webfont stylesheets from the active app document
 * into the print iframe so KaTeX math and CJK webfonts print crisply offline / in China
 * without waiting on external CDNs.
 */
function injectLocalPrintStylesheets(iframeDoc: Document): void {
  if (typeof document === 'undefined') return;
  const head = iframeDoc.head;
  if (!head) return;

  // 1. Clone external stylesheet <link> tags (bundled app CSS containing KaTeX + user CDN fonts)
  const parentLinks = Array.from(
    document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')
  );
  let hasKatexRule = false;
  for (const link of parentLinks) {
    const href = link.href;
    if (!href) continue;
    // Clone KaTeX, bundled app CSS (which ships KaTeX fonts/rules), and CDN font links
    if (
      /katex|font|googleapis|loli\.net|bytecdntp|assets\/index-/i.test(href) ||
      href.startsWith(window.location.origin)
    ) {
      const clone = iframeDoc.createElement('link');
      clone.rel = 'stylesheet';
      clone.href = href;
      head.insertBefore(clone, head.firstChild);
      if (/katex|assets\/index-/i.test(href)) hasKatexRule = true;
    }
  }

  // 2. In dev mode (Vite injects CSS via <style data-vite-dev-id>), copy KaTeX & font <style> tags
  const parentStyles = Array.from(document.querySelectorAll<HTMLStyleElement>('style'));
  for (const st of parentStyles) {
    const text = st.textContent ?? '';
    if (text.includes('.katex') || text.includes('@font-face')) {
      const clone = iframeDoc.createElement('style');
      clone.textContent = text;
      head.insertBefore(clone, head.firstChild);
      if (text.includes('.katex')) hasKatexRule = true;
    }
  }

  // 3. Fallback to KaTeX CDN only if local styles had no KaTeX rules
  if (!hasKatexRule) {
    const fallback = iframeDoc.createElement('link');
    fallback.rel = 'stylesheet';
    fallback.href = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css';
    fallback.crossOrigin = 'anonymous';
    head.insertBefore(fallback, head.firstChild);
  }
}

/**
 * Pre-highlights all fenced code blocks inside the print document using local Lezer grammars
 * so printed PDFs feature crisp syntax coloring matching the editor.
 */
async function highlightPrintCodeBlocks(iframeDoc: Document): Promise<void> {
  const codeEls = Array.from(
    iframeDoc.querySelectorAll<HTMLElement>('pre.md-code-block > code[class*="language-"]')
  );
  if (codeEls.length === 0) return;

  try {
    const [{ languages }, { LanguageDescription }, { highlightTree, classHighlighter }] =
      await Promise.all([
        import('@codemirror/language-data'),
        import('@codemirror/language'),
        import('@lezer/highlight'),
      ]);

    await Promise.all(
      codeEls.map(async (codeEl) => {
        const raw = codeEl.textContent ?? '';
        if (!raw) return;
        const langClass = Array.from(codeEl.classList).find((c) => c.startsWith('language-'));
        const langName = langClass ? langClass.slice('language-'.length).toLowerCase() : '';
        if (!langName || langName === 'text' || langName === 'plaintext') return;

        const desc = LanguageDescription.matchLanguageName(languages, langName, true);
        if (!desc) return;
        const support = await desc.load();
        const tree = support.language.parser.parse(raw);

        const frag = iframeDoc.createDocumentFragment();
        let pos = 0;
        highlightTree(tree, classHighlighter, (from, to, classes) => {
          if (from > pos) {
            frag.appendChild(iframeDoc.createTextNode(raw.slice(pos, from)));
          }
          const span = iframeDoc.createElement('span');
          span.className = classes;
          span.textContent = raw.slice(from, to);
          frag.appendChild(span);
          pos = to;
        });
        if (pos < raw.length) {
          frag.appendChild(iframeDoc.createTextNode(raw.slice(pos)));
        }
        codeEl.textContent = '';
        codeEl.appendChild(frag);
      })
    );
  } catch {
    // Keep clean monospaced fallback if grammar fails to load
  }
}

/**
 * Pre-renders all `<pre class="mermaid">` blocks into crisp inline SVG vectors using the
 * local bundled Mermaid library (light print palette) so PDFs never show raw diagram code.
 */
async function renderPrintMermaidBlocks(iframeDoc: Document): Promise<void> {
  const mermaidBlocks = Array.from(iframeDoc.querySelectorAll<HTMLElement>('pre.mermaid'));
  if (mermaidBlocks.length === 0) return;

  try {
    const mermaidMod = await import('mermaid');
    const mermaid = mermaidMod.default;
    mermaid.initialize({
      startOnLoad: false,
      theme: 'default',
      securityLevel: 'strict',
    });

    for (let i = 0; i < mermaidBlocks.length; i++) {
      const pre = mermaidBlocks[i];
      const code = (pre.textContent ?? '').trim();
      if (!code) continue;
      try {
        const id = `md-print-mermaid-${Date.now()}-${i}`;
        const { svg } = await mermaid.render(id, code);
        const wrapper = iframeDoc.createElement('div');
        wrapper.className = 'md-mermaid-box';
        wrapper.innerHTML = svg;
        pre.replaceWith(wrapper);
      } catch {
        // Leave fallback pre if diagram syntax is invalid
      }
    }
  } catch {
    // Gracefully skip if mermaid fails to load
  }
}

async function waitForPrintResources(iframeDoc: Document): Promise<void> {
  const waiters: Promise<unknown>[] = [];

  // Wait for stylesheets to load
  const links = Array.from(iframeDoc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
  for (const link of links) {
    if (!link.sheet) {
      waiters.push(
        new Promise<void>((resolve) => {
          link.addEventListener('load', () => resolve(), { once: true });
          link.addEventListener('error', () => resolve(), { once: true });
        })
      );
    }
  }

  // Wait for all images to decode so PDFs never print blank image frames
  const imgs = Array.from(iframeDoc.querySelectorAll<HTMLImageElement>('img'));
  for (const img of imgs) {
    if (!img.complete) {
      waiters.push(
        new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        })
      );
    }
  }

  // Wait for webfonts (KaTeX + CJK fonts)
  if (iframeDoc.fonts?.ready) {
    waiters.push(iframeDoc.fonts.ready.catch(() => {}));
  }

  if (waiters.length === 0) return;
  await Promise.race([
    Promise.all(waiters),
    new Promise<void>((resolve) => setTimeout(resolve, 4000)),
  ]);
}

function readInheritedEditorFonts(): Pick<PrintPdfOptions, 'fontBody' | 'fontHeading' | 'fontMono'> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return {};
  try {
    const cs = window.getComputedStyle(document.documentElement);
    const fontBody = cs.getPropertyValue('--font-body').trim();
    const fontHeading = cs.getPropertyValue('--font-heading').trim();
    const fontMono = cs.getPropertyValue('--font-mono').trim();
    return {
      ...(fontBody ? { fontBody } : {}),
      ...(fontHeading ? { fontHeading } : {}),
      ...(fontMono ? { fontMono } : {}),
    };
  } catch {
    return {};
  }
}

/**
 * Open a clean offscreen printable-width iframe with rendered HTML, local KaTeX & webfonts,
 * Lezer code syntax highlighting, pre-rendered Mermaid SVGs, and publication-grade `@page`
 * pagination rules, then trigger the browser print / Save-as-PDF dialog.
 */
export async function printDocument(
  title: string,
  content: string,
  theme: TyporaTheme = 'github',
  options: PrintPdfOptions = {}
): Promise<void> {
  if (typeof document === 'undefined') return;

  const inheritedFonts = readInheritedEditorFonts();
  const mergedOptions: PrintPdfOptions = {
    ...inheritedFonts,
    ...options,
  };

  const html = await renderMarkdownToHtml(content, {
    standalone: true,
    title,
    theme,
    includeDefaultTitle: mergedOptions.includeTitle !== false,
    printOptions: mergedOptions,
    forLocalPrint: true,
  });

  const iframe = document.createElement('iframe');
  // Render at real printable width offscreen so SVGs, tables, and images measure accurately
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = mergedOptions.pageSize === 'Letter' ? '216mm' : '210mm';
  iframe.style.height = '297mm';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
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

  // Inject local KaTeX & font stylesheets ahead of our print stylesheet
  injectLocalPrintStylesheets(iframeDoc);

  // Open <details> blocks for print so collapsed content isn't hidden on paper
  iframeDoc.querySelectorAll('details').forEach((d) => d.setAttribute('open', ''));

  // Run local Lezer code highlighting, local Mermaid SVG rendering, and wait for fonts & images
  await Promise.all([
    highlightPrintCodeBlocks(iframeDoc),
    renderPrintMermaidBlocks(iframeDoc),
    waitForPrintResources(iframeDoc),
  ]);

  // Brief layout settle tick before invoking print preview
  await new Promise<void>((resolve) => setTimeout(resolve, 60));

  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    setTimeout(() => {
      if (iframe.parentNode) iframe.remove();
    }, 500);
  };

  iframe.contentWindow.addEventListener('afterprint', cleanup, { once: true });

  // Temporarily set parent document title so Chrome's "Save as PDF" uses the document filename
  const prevParentTitle = document.title;
  const cleanTitle = (title || 'Untitled Document')
    .trim()
    .replace(/\.(md|markdown)$/i, '')
    .trim();
  if (cleanTitle) document.title = cleanTitle;

  try {
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
  } finally {
    document.title = prevParentTitle;
    // Generous fallback cleanup if browser doesn't fire afterprint
    setTimeout(cleanup, 60_000);
  }
}
