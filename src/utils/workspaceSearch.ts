import type { MarkdownDocument } from '@/types';
import { findNotesCommentRange } from '@/editor/notes/noteStore';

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
}

export interface DocumentSearchResult {
  doc: MarkdownDocument;
  titleMatched: boolean;
  totalMatches: number;
  score: number;
  matches: SearchMatchItem[];
}

export interface WorkspaceSearchOptions {
  caseSensitive?: boolean;
  regex?: boolean;
  folder?: string | null;
  tag?: string | null;
  maxMatchesPerDoc?: number;
  maxTotalResults?: number;
}

export interface WorkspaceSearchOutput {
  results: DocumentSearchResult[];
  totalMatchedDocs: number;
  totalMatches: number;
  regexError: string | null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSnippet(
  lineText: string,
  matchStart: number,
  matchLen: number,
  maxBefore = 36,
  maxAfter = 64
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

/**
 * Pure, high-speed cross-document full-text search across all workspace Markdown
 * documents. Excludes hidden `<!-- typomark:notes -->` metadata blocks so only
 * real user prose is searched, and ranks documents by title/heading relevance
 * + match density + recency.
 */
export function searchWorkspaceDocuments(
  documents: readonly MarkdownDocument[],
  rawQuery: string,
  options: WorkspaceSearchOptions = {}
): WorkspaceSearchOutput {
  const query = rawQuery.trim();
  if (!query) {
    return { results: [], totalMatchedDocs: 0, totalMatches: 0, regexError: null };
  }

  const {
    caseSensitive = false,
    regex = false,
    folder = null,
    tag = null,
    maxMatchesPerDoc = 8,
    maxTotalResults = 60,
  } = options;

  let matcher: RegExp;
  try {
    const flags = caseSensitive ? 'g' : 'gi';
    matcher = new RegExp(regex ? query : escapeRegExp(query), flags);
  } catch (err) {
    return {
      results: [],
      totalMatchedDocs: 0,
      totalMatches: 0,
      regexError: err instanceof Error ? err.message : 'Invalid regular expression',
    };
  }

  const results: DocumentSearchResult[] = [];
  let grandTotalMatches = 0;

  for (const doc of documents) {
    // Folder filter (supports nested subfolder prefixes)
    if (folder) {
      const docFolder = (doc.folder || '').trim();
      if (docFolder !== folder && !docFolder.startsWith(`${folder}/`)) {
        continue;
      }
    }

    // Tag filter
    if (tag) {
      const tags = doc.tags ?? [];
      if (!tags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
        continue;
      }
    }

    // Check title match
    matcher.lastIndex = 0;
    const titleMatched = matcher.test(doc.title);

    // Restrict scan to visible body before hidden notes JSON comment
    const rawContent = doc.content ?? '';
    const notesRange = findNotesCommentRange(rawContent);
    const searchableContent =
      notesRange && notesRange.from >= 0
        ? rawContent.slice(0, notesRange.from)
        : rawContent;

    const matches: SearchMatchItem[] = [];
    let docTotalMatches = 0;
    let headingMatches = 0;

    let lineStart = 0;
    let lineNumber = 1;
    const contentLen = searchableContent.length;

    while (lineStart <= contentLen) {
      const nextNl = searchableContent.indexOf('\n', lineStart);
      const lineEnd = nextNl === -1 ? contentLen : nextNl;
      const lineText = searchableContent.slice(lineStart, lineEnd);

      if (lineText.length > 0) {
        const isHeading = /^\s*#{1,6}\s+/.test(lineText);
        matcher.lastIndex = 0;
        let m: RegExpExecArray | null;
        let guard = 0;

        while ((m = matcher.exec(lineText)) !== null && guard++ < 50) {
          const matchLen = m[0].length;
          if (matchLen === 0) {
            // Prevent infinite loop on zero-width regexes like `^` or `(?=a)`
            matcher.lastIndex += 1;
            if (matcher.lastIndex > lineText.length) break;
            continue;
          }

          docTotalMatches += 1;
          if (isHeading) headingMatches += 1;

          if (matches.length < maxMatchesPerDoc) {
            const snippet = buildSnippet(lineText, m.index, matchLen);
            matches.push({
              docId: doc.id,
              line: lineNumber,
              from: lineStart + m.index,
              to: lineStart + m.index + matchLen,
              prefix: snippet.prefix,
              match: snippet.match,
              suffix: snippet.suffix,
              isHeading,
            });
          }
        }
      }

      if (nextNl === -1) break;
      lineStart = nextNl + 1;
      lineNumber += 1;
    }

    if (titleMatched || docTotalMatches > 0) {
      // BM25-inspired relevance score: strong boost for title & heading matches
      const densityBonus = Math.min(20, docTotalMatches * 2.5);
      const headingBonus = Math.min(18, headingMatches * 6);
      const titleBonus = titleMatched ? 35 : 0;
      const recencyBonus = Math.min(4, Math.max(0, (doc.updatedAt || 0) / 1e13));
      const score = titleBonus + headingBonus + densityBonus + recencyBonus;

      results.push({
        doc,
        titleMatched,
        totalMatches: docTotalMatches,
        score,
        matches,
      });
      grandTotalMatches += docTotalMatches + (titleMatched && docTotalMatches === 0 ? 1 : 0);
    }
  }

  results.sort((a, b) => b.score - a.score || (b.doc.updatedAt || 0) - (a.doc.updatedAt || 0));

  return {
    results: results.slice(0, maxTotalResults),
    totalMatchedDocs: results.length,
    totalMatches: grandTotalMatches,
    regexError: null,
  };
}
