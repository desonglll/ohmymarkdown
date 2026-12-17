import type { MarkdownDocument } from '@/types';
import {
  scanDocumentStructure,
  stripInlineMarkdown,
} from '@/editor/livePreview/documentAnalysis';
import {
  extractFrontmatter,
  formatYamlDate,
  serializeFrontmatter,
} from '@/editor/frontmatter/frontmatterManager';
import { stripNotesComment } from '@/editor/notes/noteStore';

/**
 * Standard hidden subpage namespace folder (Zettelkasten / Atomic Concept Cards).
 * Stored as real portable `.md` files in OSS, Git history, IndexedDB, and ZIP exports,
 * while hidden from the main left file explorer tree so parent folder hierarchies stay clean.
 */
export const SUBPAGES_FOLDER = '_subpages';

export interface WikiLinkMatch {
  raw: string;
  target: string;
  alias: string | null;
  displayText: string;
  from: number;
  to: number;
  line: number;
}

export interface BacklinkItem {
  docId: string;
  docTitle: string;
  docFolder: string;
  isSubpage: boolean;
  line: number;
  from: number;
  to: number;
  excerpt: string;
}

export interface InferredSubpagePlan {
  /** 'term' when user selected a short concept name; 'extract' when selecting a multi-line explanation */
  mode: 'term' | 'extract';
  suggestedTitle: string;
  initialBody: string;
  /** If the line directly above the extracted explanation mentions the concept term, offer auto-linking it */
  aboveTermMatch: {
    from: number;
    to: number;
    text: string;
    lineNumber: number;
  } | null;
}

const WIKI_LINK_RE = /(?<!\\)\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g;
const FORBIDDEN_TITLE_CHARS_RE = /[\\/:*?"<>|#^\[\]]+/g;

export function isSubpageFolder(folder: string | undefined | null): boolean {
  if (!folder) return false;
  const norm = folder.replace(/\\/g, '/').trim().replace(/^\/+|\/+$/g, '');
  return norm === SUBPAGES_FOLDER || norm.startsWith(`${SUBPAGES_FOLDER}/`);
}

/**
 * Fast predicate determining whether a document is a concept subpage.
 * Checks both folder namespace (`_subpages`) and YAML frontmatter `type: subpage`.
 */
export function isSubpageDocument(
  doc: Pick<MarkdownDocument, 'folder' | 'content'>
): boolean {
  if (isSubpageFolder(doc.folder)) return true;
  if (!doc.content || !doc.content.startsWith('---')) return false;
  // Fast frontmatter head scan before full parse
  const head = doc.content.slice(0, 600);
  if (!/\btype\s*:\s*["']?subpage["']?/i.test(head)) return false;
  const fm = extractFrontmatter(doc.content);
  return fm.hasFrontmatter && (fm.data.custom?.type ?? '').toLowerCase() === 'subpage';
}

export function getConceptDisplayName(title: string): string {
  return title.replace(/\.md$/i, '').trim();
}

export function normalizeConceptTitle(raw: string): string {
  let cleaned = raw.trim();
  // Unwrap [[Target|Alias]] or [[Target]] if user selected an existing wiki-link
  const wikiMatch = /^\[\[([^\]|]+)(?:\|[^\]]+)?\]\]$/.exec(cleaned);
  if (wikiMatch) {
    cleaned = wikiMatch[1].trim();
  }
  cleaned = stripInlineMarkdown(cleaned)
    .replace(/\.md$/i, '')
    .replace(FORBIDDEN_TITLE_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length > 80) {
    cleaned = cleaned.slice(0, 80).trim();
  }
  return cleaned;
}

export function normalizeConceptKey(raw: string): string {
  return normalizeConceptTitle(raw).toLowerCase();
}

export function buildExistingWikiTargetsSet(
  documents: ReadonlyArray<Pick<MarkdownDocument, 'title'>>
): Set<string> {
  const targets = new Set<string>();
  for (const doc of documents) {
    const key = normalizeConceptKey(doc.title);
    if (key) targets.add(key);
  }
  return targets;
}

/**
 * Resolves a `[[Target]]` wiki-link target to an existing document.
 * Prioritizes subpages first, then falls back to any regular workspace document
 * (so `[[OtherMainNote]]` cross-document links also work seamlessly).
 */
export function resolveSubpageByTarget(
  documents: ReadonlyArray<MarkdownDocument>,
  target: string
): MarkdownDocument | null {
  const key = normalizeConceptKey(target);
  if (!key) return null;

  let regularMatch: MarkdownDocument | null = null;
  for (const doc of documents) {
    if (normalizeConceptKey(doc.title) !== key) continue;
    if (isSubpageDocument(doc)) {
      return doc;
    }
    if (!regularMatch) {
      regularMatch = doc;
    }
  }
  return regularMatch;
}

/**
 * Extracts all standard `[[Target]]` and `[[Target|Alias]]` wiki-links from Markdown
 * while skipping YAML frontmatter, fenced code blocks, math blocks, and inline code spans.
 */
export function extractWikiLinks(markdown: string): WikiLinkMatch[] {
  if (!markdown || !markdown.includes('[[')) return [];

  const structure = scanDocumentStructure(markdown);
  const matches: WikiLinkMatch[] = [];

  for (const line of structure.lines) {
    if (structure.protectedLines.has(line.number)) continue;
    if (!line.text.includes('[[')) continue;

    // Mask inline code spans (`...`) with spaces of identical length so offsets stay exact
    const masked = line.text.replace(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (m) =>
      ' '.repeat(m.length)
    );

    WIKI_LINK_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = WIKI_LINK_RE.exec(masked)) !== null) {
      const targetRaw = line.text.slice(
        m.index + 2,
        m.index + 2 + m[1].length
      );
      const aliasRaw = m[2]
        ? line.text.slice(
            m.index + 2 + m[1].length + 1,
            m.index + 2 + m[1].length + 1 + m[2].length
          )
        : null;
      const target = targetRaw.trim();
      if (!target) continue;
      const alias = aliasRaw ? aliasRaw.trim() : null;
      matches.push({
        raw: line.text.slice(m.index, m.index + m[0].length),
        target,
        alias: alias || null,
        displayText: alias || target,
        from: line.from + m.index,
        to: line.from + m.index + m[0].length,
        line: line.number,
      });
    }
  }

  return matches;
}

/**
 * Computes all workspace backlinks pointing to `targetDoc` via `[[Target]]`.
 */
export function computeBacklinks(
  documents: ReadonlyArray<MarkdownDocument>,
  targetDoc: Pick<MarkdownDocument, 'id' | 'title'>
): BacklinkItem[] {
  const targetKey = normalizeConceptKey(targetDoc.title);
  if (!targetKey) return [];

  const backlinks: BacklinkItem[] = [];
  for (const doc of documents) {
    if (!doc || doc.id === targetDoc.id) continue;
    if (typeof doc.content !== 'string' || !doc.content.includes('[[')) continue;

    const links = extractWikiLinks(doc.content);
    if (links.length === 0) continue;

    const lines = doc.content.split('\n');
    const subpage = isSubpageDocument(doc);

    for (const link of links) {
      if (normalizeConceptKey(link.target) !== targetKey) continue;
      const rawLine = lines[link.line - 1] ?? '';
      const cleanExcerpt = stripWikiLinksForPlainText(stripInlineMarkdown(rawLine))
        .trim()
        .slice(0, 120);
      backlinks.push({
        docId: doc.id,
        docTitle: getConceptDisplayName(doc.title),
        docFolder: doc.folder,
        isSubpage: subpage,
        line: link.line,
        from: link.from,
        to: link.to,
        excerpt: cleanExcerpt || link.displayText,
      });
    }
  }

  return backlinks;
}

/**
 * Reads parent metadata (`parent`, `parentId`) from a subpage's YAML frontmatter.
 */
export function getSubpageParentMeta(
  doc: Pick<MarkdownDocument, 'content'>
): { parentTitle: string | null; parentId: string | null } {
  const fm = extractFrontmatter(doc.content);
  if (!fm.hasFrontmatter) return { parentTitle: null, parentId: null };
  const parentTitle = fm.data.custom?.parent?.trim() || null;
  const parentId = fm.data.custom?.parentId?.trim() || null;
  return { parentTitle, parentId };
}

/**
 * Builds standard portable YAML frontmatter + Markdown body for a new concept subpage.
 */
export function buildSubpageMarkdown(options: {
  title: string;
  body?: string;
  parentTitle?: string;
  parentId?: string;
  createdAt?: number;
  tags?: string[];
}): string {
  const now = options.createdAt ?? Date.now();
  const formattedNow = formatYamlDate(now);
  const cleanTitle = normalizeConceptTitle(options.title) || 'Untitled Concept';
  const custom: Record<string, string> = {
    type: 'subpage',
  };
  if (options.parentTitle?.trim()) {
    custom.parent = getConceptDisplayName(options.parentTitle);
  }
  if (options.parentId?.trim()) {
    custom.parentId = options.parentId.trim();
  }

  const fmBlock = serializeFrontmatter({
    title: cleanTitle,
    date: formattedNow,
    updated: formattedNow,
    tags: options.tags ?? [],
    custom,
  });

  const cleanBody = (options.body ?? '').replace(/^\r?\n+/, '').trimEnd();
  if (!cleanBody) {
    return `${fmBlock}\n\n`;
  }
  return `${fmBlock}\n\n${cleanBody}\n`;
}

/**
 * Finds the exact character range of `term` on a preceding non-empty line,
 * skipping occurrences already wrapped in `[[...]]`.
 */
function findTermInPrecedingLines(
  markdown: string,
  selectionFrom: number,
  candidates: string[]
): { from: number; to: number; text: string; lineNumber: number } | null {
  const before = markdown.slice(0, Math.max(0, selectionFrom));
  const lines = before.split('\n');
  // Compute start offsets for the last 3 non-empty lines before selectionFrom
  let offset = before.length;
  const inspected: Array<{ text: string; lineFrom: number; lineNumber: number }> = [];

  for (let i = lines.length - 1; i >= 0 && inspected.length < 3; i--) {
    const lineText = lines[i];
    const lineFrom = offset - lineText.length;
    offset = lineFrom - 1; // account for '\n'
    // Skip partial line where selection starts if empty before selection
    if (lineText.trim().length > 0) {
      inspected.push({ text: lineText, lineFrom, lineNumber: i + 1 });
    }
  }

  for (const rawCandidate of candidates) {
    const term = normalizeConceptTitle(rawCandidate);
    if (!term || term.length < 2) continue;
    const lowerTerm = term.toLowerCase();

    for (const line of inspected) {
      const idx = line.text.toLowerCase().lastIndexOf(lowerTerm);
      if (idx === -1) continue;
      // Check it isn't already inside [[...]]
      const prefix = line.text.slice(Math.max(0, idx - 2), idx);
      const suffix = line.text.slice(idx + term.length, idx + term.length + 2);
      if (prefix === '[[' && suffix === ']]') continue;

      const absFrom = line.lineFrom + idx;
      const absTo = absFrom + term.length;
      if (absTo <= selectionFrom) {
        return {
          from: absFrom,
          to: absTo,
          text: line.text.slice(idx, idx + term.length),
          lineNumber: line.lineNumber,
        };
      }
    }
  }

  return null;
}

/**
 * Smartly infers whether the user selected:
 * - A short concept term (`Softmax`) → create subpage & convert to `[[Softmax]]`
 * - A multi-line explanation block (prose + KaTeX formula) → extract into subpage body
 *   and auto-detect the concept title from preceding lines / "To Learn" terms / heading!
 */
export function inferSubpageFromSelection(params: {
  selectedText: string;
  fullMarkdown: string;
  selectionFrom: number;
  selectionTo: number;
  unknownTerms?: string[];
}): InferredSubpagePlan {
  const { selectedText, fullMarkdown, selectionFrom, unknownTerms = [] } = params;
  const trimmed = selectedText.trim();
  const hasNewline = /\r?\n/.test(trimmed);
  const hasDisplayMath = trimmed.includes('$$');
  const isLongBlock = hasNewline || hasDisplayMath || trimmed.length > 60;

  if (!isLongBlock) {
    const cleanTitle = normalizeConceptTitle(trimmed);
    return {
      mode: 'term',
      suggestedTitle: cleanTitle,
      initialBody: '',
      aboveTermMatch: null,
    };
  }

  // Long explanation block: try to infer the concept name automatically
  const candidateTitles: string[] = [];

  // 1. Check unknown ("我不懂的东西") terms that appear right above the selection
  const aboveUnknown = findTermInPrecedingLines(
    fullMarkdown,
    selectionFrom,
    unknownTerms
  );
  if (aboveUnknown) {
    candidateTitles.push(aboveUnknown.text);
  }

  // 2. Check the immediately preceding non-empty line for `Label：Term` / `Label: Term`
  const beforeLines = fullMarkdown
    .slice(0, Math.max(0, selectionFrom))
    .split('\n')
    .filter((l) => l.trim().length > 0);
  const prevLine = beforeLines[beforeLines.length - 1] ?? '';
  const colonTailMatch = /[:：]\s*([^\s:：，。,.;；()（）[\]]{2,40})\s*$/.exec(
    stripInlineMarkdown(prevLine).trim()
  );
  if (colonTailMatch) {
    const tail = normalizeConceptTitle(colonTailMatch[1]);
    if (tail) candidateTitles.push(tail);
  }

  // 3. Check leading heading or bold phrase inside the selected explanation
  const headingMatch = /^\s*#{1,6}\s+(.+)$/m.exec(trimmed);
  if (headingMatch) {
    const h = normalizeConceptTitle(headingMatch[1]);
    if (h) candidateTitles.push(h);
  }
  const boldMatch = /\*\*([^\n*]{2,40})\*\*/.exec(trimmed);
  if (boldMatch) {
    const b = normalizeConceptTitle(boldMatch[1]);
    if (b) candidateTitles.push(b);
  }

  // 4. Check Latin technical identifier mentioned inside the first line of explanation (e.g. "Softmax")
  const firstLine = trimmed.split(/\r?\n/)[0] ?? '';
  const techTermMatch = /\b([A-Z][a-zA-Z0-9_-]{2,28})\b/.exec(firstLine);
  if (techTermMatch) {
    candidateTitles.push(techTermMatch[1]);
  }

  const suggestedTitle =
    candidateTitles.find((t) => normalizeConceptTitle(t).length > 0) ??
    normalizeConceptTitle(firstLine.slice(0, 28)) ??
    '';

  const aboveTermMatch =
    aboveUnknown ??
    (suggestedTitle
      ? findTermInPrecedingLines(fullMarkdown, selectionFrom, [suggestedTitle])
      : null);

  return {
    mode: 'extract',
    suggestedTitle: normalizeConceptTitle(suggestedTitle),
    initialBody: trimmed,
    aboveTermMatch,
  };
}

/**
 * Applies a subpage extraction or wiki-link conversion to parent Markdown cleanly.
 * - When `linkAboveTermRange` is supplied (extracting an explanation block directly under
 *   a concept term like `多分类：Softmax`), removes the extracted block AND converts the
 *   preceding term into `[[Softmax]]` in a single atomic transformation!
 * - Otherwise replaces `[selectionFrom, selectionTo]` with `[[targetTitle]]`.
 */
export function applySubpageExtractionToMarkdown(params: {
  markdown: string;
  selectionFrom: number;
  selectionTo: number;
  targetTitle: string;
  linkAboveTermRange?: { from: number; to: number } | null;
}): { nextMarkdown: string; linkFrom: number; linkTo: number } {
  const { markdown, selectionFrom, selectionTo, targetTitle, linkAboveTermRange } = params;
  const cleanTitle = normalizeConceptTitle(targetTitle);
  const wikiToken = `[[${cleanTitle}]]`;

  if (
    linkAboveTermRange &&
    linkAboveTermRange.from >= 0 &&
    linkAboveTermRange.to > linkAboveTermRange.from &&
    linkAboveTermRange.to <= selectionFrom
  ) {
    // Expand removal slightly to avoid leaving orphan triple blank lines
    let removeFrom = selectionFrom;
    let removeTo = selectionTo;
    if (removeFrom > 0 && markdown[removeFrom - 1] === '\n') {
      removeFrom -= 1;
    }
    while (removeTo < markdown.length && markdown[removeTo] === '\n' && markdown[removeTo + 1] === '\n') {
      removeTo += 1;
    }

    const withoutBlock =
      markdown.slice(0, removeFrom) + markdown.slice(removeTo);
    const nextMarkdown =
      withoutBlock.slice(0, linkAboveTermRange.from) +
      wikiToken +
      withoutBlock.slice(linkAboveTermRange.to);

    return {
      nextMarkdown,
      linkFrom: linkAboveTermRange.from,
      linkTo: linkAboveTermRange.from + wikiToken.length,
    };
  }

  const nextMarkdown =
    markdown.slice(0, selectionFrom) + wikiToken + markdown.slice(selectionTo);
  return {
    nextMarkdown,
    linkFrom: selectionFrom,
    linkTo: selectionFrom + wikiToken.length,
  };
}

/**
 * Wraps a specific `[from, to]` term occurrence into `[[targetTitle]]` unless already wrapped.
 */
export function linkOccurrenceInMarkdown(
  markdown: string,
  from: number,
  to: number,
  targetTitle: string
): string {
  if (from < 0 || to <= from || to > markdown.length) return markdown;
  const cleanTitle = normalizeConceptTitle(targetTitle);
  if (!cleanTitle) return markdown;

  const before = markdown.slice(Math.max(0, from - 2), from);
  const after = markdown.slice(to, Math.min(markdown.length, to + 2));
  if (before === '[[' && after === ']]') {
    return markdown;
  }

  const existingText = markdown.slice(from, to).trim();
  const wikiToken =
    normalizeConceptKey(existingText) === normalizeConceptKey(cleanTitle)
      ? `[[${cleanTitle}]]`
      : `[[${cleanTitle}|${existingText}]]`;

  return markdown.slice(0, from) + wikiToken + markdown.slice(to);
}

/**
 * Strips `[[Target|Alias]]` → `Alias` and `[[Target]]` → `Target` for plain-text & PPTX output.
 */
export function stripWikiLinksForPlainText(text: string): string {
  if (!text || !text.includes('[[')) return text;
  return text.replace(WIKI_LINK_RE, (_m, target: string, alias?: string) =>
    (alias ?? target).trim()
  );
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Converts `[[Target|Alias]]` / `[[Target]]` into clean styled inline HTML pills
 * for HTML / Live PPT export.
 */
export function transformWikiLinksToHtml(line: string): string {
  if (!line || !line.includes('[[')) return line;
  return line.replace(WIKI_LINK_RE, (_m, target: string, alias?: string) => {
    const cleanTarget = target.trim();
    const display = (alias ?? target).trim();
    return `<span class="md-wikilink" data-wiki-target="${escapeHtmlAttr(cleanTarget)}">${escapeHtmlAttr(display)}</span>`;
  });
}

/**
 * Extracts a clean Markdown snippet (without YAML frontmatter or note HTML comments)
 * for hover preview cards.
 */
export function extractSubpagePreviewMarkdown(
  markdown: string,
  maxLines = 18
): string {
  const withoutNotes = stripNotesComment(markdown);
  const fm = extractFrontmatter(withoutNotes);
  const body = (fm.hasFrontmatter ? fm.body : withoutNotes).trim();
  if (!body) return '';
  const lines = body.split('\n');
  if (lines.length <= maxLines) return body;
  return `${lines.slice(0, maxLines).join('\n')}\n\n…`;
}
