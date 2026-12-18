import type { MarkdownDocument } from '@/types';
import { findNotesCommentRange } from '@/editor/notes/noteStore';

export type SearchScope = 'all' | 'title' | 'heading' | 'body' | 'notes';
export type SearchSortBy = 'relevance' | 'updated' | 'matches';

export interface HighlightRange {
  start: number;
  end: number;
}

export interface ContextPreviewLine {
  line: number;
  text: string;
  isMatchLine: boolean;
  highlights: HighlightRange[];
}

export interface SearchMatchItem {
  docId: string;
  /** 1-based line number */
  line: number;
  /** Exact UTF-16 start offset in raw document content */
  from: number;
  /** Exact UTF-16 end offset in raw document content */
  to: number;
  /** Context text before the match on the same line */
  prefix: string;
  /** Matched substring */
  match: string;
  /** Context text after the match on the same line */
  suffix: string;
  /** True when the line is an ATX heading (`# ...`) */
  isHeading: boolean;
  /** Active heading breadcrumb above this line, e.g. ["架构设计", "核心流程"] */
  headingPath: string[];
  /** Surrounding lines for the right-hand Live Preview pane */
  contextLines: ContextPreviewLine[];
  /** True when the match comes from hidden margin notes metadata */
  isNoteMatch?: boolean;
}

export interface DocumentSearchResult {
  doc: MarkdownDocument;
  titleMatched: boolean;
  titleHighlights: HighlightRange[];
  totalMatches: number;
  score: number;
  matches: SearchMatchItem[];
  allMatches: SearchMatchItem[];
}

export interface WorkspaceSearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  scope?: SearchScope;
  sortBy?: SearchSortBy;
  folder?: string | null;
  tag?: string | null;
  pinnedDocIds?: readonly string[];
  favoriteDocIds?: readonly string[];
  maxMatchesPerDoc?: number;
  maxTotalResults?: number;
}

export interface ParsedSearchQuery {
  positiveTerms: string[];
  excludedTerms: string[];
  folders: string[];
  tags: string[];
  scopes: SearchScope[];
  hasFilters: Set<'todo' | 'math' | 'code' | 'image' | 'table' | 'pdf' | 'office'>;
  isFilters: Set<'pinned' | 'favorite'>;
}

export interface WorkspaceSearchOutput {
  results: DocumentSearchResult[];
  totalMatchedDocs: number;
  totalMatches: number;
  regexError: string | null;
  parsedQuery: ParsedSearchQuery;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isWordBoundaryChar(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

/**
 * Builds a global RegExp for a single literal or regex term, handling
 * `wholeWord` cleanly for Latin/numeric tokens without breaking CJK matching.
 */
function buildTermRegex(
  term: string,
  options: { caseSensitive: boolean; wholeWord: boolean; regex: boolean }
): RegExp {
  const flags = options.caseSensitive ? 'g' : 'gi';
  const basePattern = options.regex ? term : escapeRegExp(term);
  if (!options.wholeWord || options.regex) {
    return new RegExp(basePattern, flags);
  }
  const startBoundary = term.length > 0 && isWordBoundaryChar(term[0]) ? '(?<![A-Za-z0-9_])' : '';
  const endBoundary =
    term.length > 0 && isWordBoundaryChar(term[term.length - 1]) ? '(?![A-Za-z0-9_])' : '';
  return new RegExp(`${startBoundary}${basePattern}${endBoundary}`, flags);
}

/**
 * Parses a human-friendly workspace search query into structured operators,
 * multi-term AND tokens, quoted phrases, and `-excluded` terms.
 *
 * Examples:
 * - `GraphSAGE 聚合` -> positiveTerms: ["GraphSAGE", "聚合"]
 * - `"KV cache" -draft tag:llm in:heading`
 * - `folder:AI has:todo has:math`
 */
export function parseSearchQuery(rawQuery: string, regexMode = false): ParsedSearchQuery {
  const parsed: ParsedSearchQuery = {
    positiveTerms: [],
    excludedTerms: [],
    folders: [],
    tags: [],
    scopes: [],
    hasFilters: new Set(),
    isFilters: new Set(),
  };

  const trimmed = rawQuery.trim();
  if (!trimmed) return parsed;

  // In Regex mode, preserve the entire expression verbatim so regex syntax isn't split
  if (regexMode) {
    parsed.positiveTerms.push(trimmed);
    return parsed;
  }

  // Tokenize supporting optional leading `-` and quoted values (`"..."` or `tag:"my tag"`)
  const tokenRe = /(-?)(?:([a-zA-Z]+):)?(?:"([^"]*)"|'([^']*)'|(\S+))/g;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(trimmed)) !== null) {
    const negated = m[1] === '-';
    const operator = (m[2] || '').toLowerCase();
    const rawValue = (m[3] ?? m[4] ?? m[5] ?? '').trim();
    if (!rawValue) continue;

    if (operator && !negated) {
      if (operator === 'tag' || operator === 't') {
        parsed.tags.push(rawValue.replace(/^#/, ''));
        continue;
      }
      if (operator === 'folder' || operator === 'path' || operator === 'dir') {
        parsed.folders.push(rawValue.replace(/^\/+|\/+$/g, ''));
        continue;
      }
      if (operator === 'in' || operator === 'scope') {
        const val = rawValue.toLowerCase();
        if (val === 'title' || val === 'heading' || val === 'body' || val === 'notes' || val === 'all') {
          parsed.scopes.push(val);
          continue;
        }
      }
      if (operator === 'has') {
        const val = rawValue.toLowerCase();
        if (
          val === 'todo' ||
          val === 'math' ||
          val === 'code' ||
          val === 'image' ||
          val === 'table' ||
          val === 'pdf' ||
          val === 'office'
        ) {
          parsed.hasFilters.add(val);
          continue;
        }
      }
      if (operator === 'is') {
        const val = rawValue.toLowerCase();
        if (val === 'pinned' || val === 'pin') {
          parsed.isFilters.add('pinned');
          continue;
        }
        if (val === 'favorite' || val === 'fav' || val === 'starred') {
          parsed.isFilters.add('favorite');
          continue;
        }
      }
      // Unknown operator like `http://...` -> treat as normal term
      parsed.positiveTerms.push(m[0]);
      continue;
    }

    // `#tag` shorthand (when not just `#` heading marker)
    if (!negated && !operator && /^#[^\s#]+$/.test(rawValue)) {
      parsed.tags.push(rawValue.slice(1));
      continue;
    }

    if (negated) {
      parsed.excludedTerms.push(rawValue);
    } else {
      parsed.positiveTerms.push(rawValue);
    }
  }

  return parsed;
}

function findHighlightRanges(text: string, matchers: RegExp[]): HighlightRange[] {
  if (!text || matchers.length === 0) return [];
  const raw: HighlightRange[] = [];

  for (const re of matchers) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = re.exec(text)) !== null && guard++ < 40) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        if (re.lastIndex > text.length) break;
        continue;
      }
      raw.push({ start: m.index, end: m.index + m[0].length });
    }
  }

  if (raw.length <= 1) return raw;
  raw.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: HighlightRange[] = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = raw[i];
    if (cur.start <= prev.end) {
      if (cur.end > prev.end) prev.end = cur.end;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

function buildSnippet(
  lineText: string,
  matchStart: number,
  matchLen: number,
  maxBefore = 36,
  maxAfter = 68
): { prefix: string; match: string; suffix: string } {
  const matchEnd = matchStart + matchLen;
  const rawBefore = lineText.slice(Math.max(0, matchStart - maxBefore), matchStart);
  const rawAfter = lineText.slice(matchEnd, Math.min(lineText.length, matchEnd + maxAfter));

  const prefix = matchStart > maxBefore ? `…${rawBefore}` : rawBefore;
  const suffix = matchEnd + maxAfter < lineText.length ? `${rawAfter}…` : rawAfter;

  return {
    prefix,
    match: lineText.slice(matchStart, matchEnd),
    suffix,
  };
}

function matchesHasFilter(
  content: string,
  filter: 'todo' | 'math' | 'code' | 'image' | 'table' | 'pdf' | 'office'
): boolean {
  switch (filter) {
    case 'todo':
      return /^\s*[-*+]\s+\[\s\]\s+/m.test(content);
    case 'math':
      return /\$\$[\s\S]+?\$\$|(?<!\\)\$[^$\n]+\$/.test(content);
    case 'code':
      return /^\s*```/m.test(content);
    case 'image':
      return /!\[[^\]]*\]\([^)]+\)/.test(content);
    case 'table':
      return /^\s*\|.+\|\s*\n\s*\|[\s:|-]+\|/m.test(content);
    case 'pdf':
      return /\.pdf(?:[?#)\s]|$)/i.test(content);
    case 'office':
      return /\.(?:docx?|xlsx?|pptx?|csv)(?:[?#)\s]|$)/i.test(content);
  }
}

function extractSearchableNotesText(rawContent: string, notesFrom: number): string {
  const tail = rawContent.slice(notesFrom);
  try {
    const start = tail.indexOf('[');
    const end = tail.lastIndexOf(']');
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(tail.slice(start, end + 1)) as Array<{
        quote?: string;
        comment?: string;
      }>;
      if (Array.isArray(parsed)) {
        return parsed
          .map((n) => [n.quote || '', n.comment || ''].filter(Boolean).join(' — '))
          .filter(Boolean)
          .join('\n');
      }
    }
  } catch {
    // Ignore malformed notes block
  }
  return '';
}

function buildContextWindow(
  lines: readonly string[],
  zeroBasedIndex: number,
  matchers: RegExp[],
  radiusBefore = 3,
  radiusAfter = 4
): ContextPreviewLine[] {
  const start = Math.max(0, zeroBasedIndex - radiusBefore);
  const end = Math.min(lines.length - 1, zeroBasedIndex + radiusAfter);
  const out: ContextPreviewLine[] = [];
  for (let i = start; i <= end; i++) {
    const text = lines[i];
    out.push({
      line: i + 1,
      text,
      isMatchLine: i === zeroBasedIndex,
      highlights: findHighlightRanges(text, matchers),
    });
  }
  return out;
}

/**
 * Pure, high-speed cross-document full-text search across all workspace Markdown
 * documents. Supports multi-term AND queries, quoted phrases, `-exclusions`,
 * structured operators (`tag:`, `folder:`, `in:`, `has:`, `is:`), whole-word,
 * regex, heading breadcrumbs, context preview windows, and custom sorting.
 */
export function searchWorkspaceDocuments(
  documents: readonly MarkdownDocument[],
  rawQuery: string,
  options: WorkspaceSearchOptions = {}
): WorkspaceSearchOutput {
  const {
    caseSensitive = false,
    wholeWord = false,
    regex = false,
    scope: optionScope = 'all',
    sortBy = 'relevance',
    folder = null,
    tag = null,
    pinnedDocIds,
    favoriteDocIds,
    maxMatchesPerDoc = 8,
    maxTotalResults = 60,
  } = options;

  const parsedQuery = parseSearchQuery(rawQuery, regex);
  const hasAnyFilter =
    parsedQuery.folders.length > 0 ||
    parsedQuery.tags.length > 0 ||
    parsedQuery.hasFilters.size > 0 ||
    parsedQuery.isFilters.size > 0 ||
    Boolean(folder) ||
    Boolean(tag);

  if (parsedQuery.positiveTerms.length === 0 && parsedQuery.excludedTerms.length === 0 && !hasAnyFilter) {
    return {
      results: [],
      totalMatchedDocs: 0,
      totalMatches: 0,
      regexError: null,
      parsedQuery,
    };
  }

  let positiveMatchers: RegExp[];
  let excludedMatchers: RegExp[];
  try {
    positiveMatchers = parsedQuery.positiveTerms.map((t) =>
      buildTermRegex(t, { caseSensitive, wholeWord, regex })
    );
    excludedMatchers = parsedQuery.excludedTerms.map((t) =>
      buildTermRegex(t, { caseSensitive, wholeWord, regex: false })
    );
  } catch (err) {
    return {
      results: [],
      totalMatchedDocs: 0,
      totalMatches: 0,
      regexError: err instanceof Error ? err.message : 'Invalid regular expression',
      parsedQuery,
    };
  }

  const effectiveScope: SearchScope =
    parsedQuery.scopes.length > 0 ? parsedQuery.scopes[parsedQuery.scopes.length - 1] : optionScope;

  const pinnedSet = pinnedDocIds ? new Set(pinnedDocIds) : null;
  const favoriteSet = favoriteDocIds ? new Set(favoriteDocIds) : null;

  const results: DocumentSearchResult[] = [];
  let grandTotalMatches = 0;

  for (const doc of documents) {
    const docFolder = (doc.folder || '').trim();
    const docTags = doc.tags ?? [];

    // 1. Folder filters (UI dropdown + query operators)
    if (folder && docFolder !== folder && !docFolder.startsWith(`${folder}/`)) {
      continue;
    }
    let folderOk = true;
    for (const f of parsedQuery.folders) {
      const fLower = f.toLowerCase();
      const dfLower = docFolder.toLowerCase();
      if (dfLower !== fLower && !dfLower.startsWith(`${fLower}/`) && !dfLower.includes(fLower)) {
        folderOk = false;
        break;
      }
    }
    if (!folderOk) continue;

    // 2. Tag filters (UI tag pill + query `tag:` / `#tag` operators)
    if (tag && !docTags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
      continue;
    }
    let tagsOk = true;
    for (const qTag of parsedQuery.tags) {
      const qLower = qTag.toLowerCase();
      if (!docTags.some((t) => t.toLowerCase() === qLower || t.toLowerCase().includes(qLower))) {
        tagsOk = false;
        break;
      }
    }
    if (!tagsOk) continue;

    // 3. `is:pinned` / `is:favorite`
    if (parsedQuery.isFilters.has('pinned') && pinnedSet && !pinnedSet.has(doc.id)) {
      continue;
    }
    if (parsedQuery.isFilters.has('favorite') && favoriteSet && !favoriteSet.has(doc.id)) {
      continue;
    }

    // Separate visible body from hidden `<!-- typomark:notes -->` metadata block
    const rawContent = doc.content ?? '';
    const notesRange = findNotesCommentRange(rawContent);
    const searchableContent =
      notesRange && notesRange.from >= 0 ? rawContent.slice(0, notesRange.from) : rawContent;

    // 4. `has:*` structural content filters
    let hasOk = true;
    for (const hf of parsedQuery.hasFilters) {
      if (!matchesHasFilter(searchableContent, hf)) {
        hasOk = false;
        break;
      }
    }
    if (!hasOk) continue;

    const displayTitle = doc.title.replace(/\.md$/i, '');

    // 5. Exclusion terms (`-word`) — exclude doc if any excluded term matches title or body
    let excluded = false;
    for (const exRe of excludedMatchers) {
      exRe.lastIndex = 0;
      if (exRe.test(displayTitle)) {
        excluded = true;
        break;
      }
      exRe.lastIndex = 0;
      if (exRe.test(searchableContent)) {
        excluded = true;
        break;
      }
    }
    if (excluded) continue;

    // Filter-only query (e.g. `has:todo tag:llm` with no search terms) -> return matching docs cleanly
    if (positiveMatchers.length === 0) {
      const lines = searchableContent.split('\n');
      const previewMatches: SearchMatchItem[] = [];
      if (parsedQuery.hasFilters.has('todo')) {
        let offset = 0;
        for (let i = 0; i < lines.length; i++) {
          const lt = lines[i];
          if (/^\s*[-*+]\s+\[\s\]\s+/.test(lt)) {
            previewMatches.push({
              docId: doc.id,
              line: i + 1,
              from: offset,
              to: offset + lt.length,
              prefix: '',
              match: lt.trim().slice(0, 80),
              suffix: '',
              isHeading: false,
              headingPath: [],
              contextLines: buildContextWindow(lines, i, []),
            });
            if (previewMatches.length >= maxMatchesPerDoc) break;
          }
          offset += lt.length + 1;
        }
      }
      const recencyScore = (doc.updatedAt || 0) / 1e12;
      results.push({
        doc,
        titleMatched: false,
        titleHighlights: [],
        totalMatches: previewMatches.length,
        score: 10 + recencyScore,
        matches: previewMatches.slice(0, maxMatchesPerDoc),
        allMatches: previewMatches,
      });
      grandTotalMatches += Math.max(1, previewMatches.length);
      continue;
    }

    // 6. Scope-aware matching across title, headings, body, or margin notes
    const notesText =
      effectiveScope === 'notes' && notesRange && notesRange.from >= 0
        ? extractSearchableNotesText(rawContent, notesRange.from)
        : '';

    const searchInTitle = effectiveScope === 'all' || effectiveScope === 'title';
    const searchInBody =
      effectiveScope === 'all' || effectiveScope === 'heading' || effectiveScope === 'body';

    const titleHighlights = searchInTitle
      ? findHighlightRanges(displayTitle, positiveMatchers)
      : [];
    const titleMatched = titleHighlights.length > 0;

    // Multi-term AND check across the active scope
    const matchedTermIndices = new Set<number>();
    if (searchInTitle) {
      for (let ti = 0; ti < positiveMatchers.length; ti++) {
        positiveMatchers[ti].lastIndex = 0;
        if (positiveMatchers[ti].test(displayTitle)) {
          matchedTermIndices.add(ti);
        }
      }
    }

    const lines = searchableContent.split('\n');
    const allMatches: SearchMatchItem[] = [];
    let docTotalMatches = 0;
    let headingMatches = 0;
    let multiTermLineBonus = 0;

    if (effectiveScope === 'notes') {
      const noteLines = notesText ? notesText.split('\n') : [];
      for (let i = 0; i < noteLines.length; i++) {
        const lt = noteLines[i];
        const lineHighlights = findHighlightRanges(lt, positiveMatchers);
        if (lineHighlights.length === 0) continue;
        for (let ti = 0; ti < positiveMatchers.length; ti++) {
          positiveMatchers[ti].lastIndex = 0;
          if (positiveMatchers[ti].test(lt)) matchedTermIndices.add(ti);
        }
        const first = lineHighlights[0];
        const snippet = buildSnippet(lt, first.start, first.end - first.start);
        docTotalMatches += lineHighlights.length;
        allMatches.push({
          docId: doc.id,
          line: 1,
          from: 0,
          to: 0,
          prefix: snippet.prefix,
          match: snippet.match,
          suffix: snippet.suffix,
          isHeading: false,
          headingPath: ['批注'],
          contextLines: buildContextWindow(noteLines, i, positiveMatchers, 1, 2),
          isNoteMatch: true,
        });
      }
    } else if (searchInBody) {
      const headingStack: Array<{ level: number; text: string }> = [];
      let lineStart = 0;

      for (let i = 0; i < lines.length; i++) {
        const lineText = lines[i];
        const lineNumber = i + 1;
        const headingMatch = /^\s*(#{1,6})\s+(.+?)\s*#*$/.exec(lineText);
        const isHeading = Boolean(headingMatch);

        if (headingMatch) {
          const level = headingMatch[1].length;
          const text = headingMatch[2].trim();
          while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
            headingStack.pop();
          }
          headingStack.push({ level, text });
        }

        const shouldScanLine =
          effectiveScope === 'all' ||
          (effectiveScope === 'heading' && isHeading) ||
          (effectiveScope === 'body' && !isHeading);

        if (shouldScanLine && lineText.length > 0) {
          const ranges = findHighlightRanges(lineText, positiveMatchers);
          if (ranges.length > 0) {
            let distinctTermsOnLine = 0;
            for (let ti = 0; ti < positiveMatchers.length; ti++) {
              positiveMatchers[ti].lastIndex = 0;
              if (positiveMatchers[ti].test(lineText)) {
                matchedTermIndices.add(ti);
                distinctTermsOnLine += 1;
              }
            }
            if (distinctTermsOnLine > 1) {
              multiTermLineBonus += distinctTermsOnLine * 5;
            }

            const currentHeadingPath = isHeading
              ? headingStack.slice(0, -1).map((h) => h.text)
              : headingStack.map((h) => h.text);

            for (const r of ranges) {
              docTotalMatches += 1;
              if (isHeading) headingMatches += 1;

              // Cap per-document stored match objects generously (up to 80) so "Show more" works smoothly
              if (allMatches.length < 80) {
                const snippet = buildSnippet(lineText, r.start, r.end - r.start);
                allMatches.push({
                  docId: doc.id,
                  line: lineNumber,
                  from: lineStart + r.start,
                  to: lineStart + r.end,
                  prefix: snippet.prefix,
                  match: snippet.match,
                  suffix: snippet.suffix,
                  isHeading,
                  headingPath: currentHeadingPath,
                  contextLines: buildContextWindow(lines, i, positiveMatchers),
                });
              }
            }
          }
        }

        lineStart += lineText.length + 1;
      }
    }

    // All positive terms must match somewhere in this document (AND semantics)
    if (matchedTermIndices.size < positiveMatchers.length) {
      continue;
    }

    if (titleMatched || docTotalMatches > 0) {
      const exactTitleBonus =
        positiveMatchers.length === 1 &&
        displayTitle.toLowerCase() === parsedQuery.positiveTerms[0].toLowerCase()
          ? 50
          : 0;
      const densityBonus = Math.min(24, docTotalMatches * 2.5);
      const headingBonus = Math.min(20, headingMatches * 6);
      const titleBonus = titleMatched ? 36 : 0;
      const proximityBonus = Math.min(20, multiTermLineBonus);
      const recencyBonus = Math.min(4, Math.max(0, (doc.updatedAt || 0) / 1e13));
      const score =
        exactTitleBonus +
        titleBonus +
        headingBonus +
        proximityBonus +
        densityBonus +
        recencyBonus;

      results.push({
        doc,
        titleMatched,
        titleHighlights,
        totalMatches: docTotalMatches,
        score,
        matches: allMatches.slice(0, maxMatchesPerDoc),
        allMatches,
      });
      grandTotalMatches += docTotalMatches + (titleMatched && docTotalMatches === 0 ? 1 : 0);
    }
  }

  if (sortBy === 'updated') {
    results.sort((a, b) => (b.doc.updatedAt || 0) - (a.doc.updatedAt || 0) || b.score - a.score);
  } else if (sortBy === 'matches') {
    results.sort((a, b) => b.totalMatches - a.totalMatches || b.score - a.score);
  } else {
    results.sort((a, b) => b.score - a.score || (b.doc.updatedAt || 0) - (a.doc.updatedAt || 0));
  }

  return {
    results: results.slice(0, maxTotalResults),
    totalMatchedDocs: results.length,
    totalMatches: grandTotalMatches,
    regexError: null,
    parsedQuery,
  };
}

/**
 * Safely replaces all matches inside a Markdown document's visible body while
 * leaving any trailing `<!-- typomark:notes -->` metadata block untouched.
 */
export function replaceInDocumentContent(
  rawContent: string,
  searchTerm: string,
  replacement: string,
  options: { caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean } = {}
): { nextContent: string; replacedCount: number; regexError: string | null } {
  const term = searchTerm;
  if (!term) {
    return { nextContent: rawContent, replacedCount: 0, regexError: null };
  }

  let matcher: RegExp;
  try {
    matcher = buildTermRegex(term, {
      caseSensitive: options.caseSensitive ?? false,
      wholeWord: options.wholeWord ?? false,
      regex: options.regex ?? false,
    });
  } catch (err) {
    return {
      nextContent: rawContent,
      replacedCount: 0,
      regexError: err instanceof Error ? err.message : 'Invalid regular expression',
    };
  }

  const notesRange = findNotesCommentRange(rawContent);
  const body =
    notesRange && notesRange.from >= 0 ? rawContent.slice(0, notesRange.from) : rawContent;
  const suffix =
    notesRange && notesRange.from >= 0 ? rawContent.slice(notesRange.from) : '';

  let replacedCount = 0;
  const replacedBody = body.replace(matcher, (...args) => {
    const matchedStr = args[0] as string;
    if (matchedStr.length === 0) return matchedStr;
    replacedCount += 1;
    if (options.regex) {
      // Support standard $1, $2, $& capture expansion in regex mode
      const groups = args.slice(1, -2);
      return replacement.replace(/\$(\$|&|\d+)/g, (_, token: string) => {
        if (token === '$') return '$';
        if (token === '&') return matchedStr;
        const idx = Number.parseInt(token, 10) - 1;
        return typeof groups[idx] === 'string' ? groups[idx] : '';
      });
    }
    return replacement;
  });

  if (replacedCount === 0) {
    return { nextContent: rawContent, replacedCount: 0, regexError: null };
  }

  return {
    nextContent: replacedBody + suffix,
    replacedCount,
    regexError: null,
  };
}
