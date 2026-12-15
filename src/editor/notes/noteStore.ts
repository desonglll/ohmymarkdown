export type NoteColor = 'amber' | 'blue' | 'emerald' | 'rose' | 'purple';
export type NoteKind = 'note' | 'unknown';

export const NOTE_COLORS: readonly NoteColor[] = [
  'amber',
  'blue',
  'emerald',
  'rose',
  'purple',
] as const;

export interface DocumentNote {
  id: string;
  kind?: NoteKind; // 'note' (default margin comment) | 'unknown' ("我不懂的东西" study bookmark)
  quote: string; // exact selected text snippet
  prefix: string; // up to 24 chars immediately before quote (for disambiguation)
  suffix: string; // up to 24 chars immediately after quote
  comment: string; // user's note / annotation / understanding
  color: NoteColor;
  createdAt: number;
  updatedAt: number;
  resolved?: boolean;
}

const CONTEXT_WINDOW = 24;
const VALID_COLORS = new Set<string>(NOTE_COLORS);
const NOTES_COMMENT_PREFIX_RE = /^<!--\s*typomark:notes\s+([\s\S]*?)-->$/;

function isValidNoteColor(value: unknown): value is NoteColor {
  return typeof value === 'string' && VALID_COLORS.has(value);
}

function generateNoteId(now: number): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `note_${now.toString(36)}_${rand}`;
}

/**
 * Finds the exact character range `{ from, to }` of the trailing
 * `<!-- typomark:notes ... -->` comment block (excluding trailing whitespace/newlines).
 * Returns `null` if no trailing TypoMark notes comment is present.
 */
export function findNotesCommentRange(
  markdown: string
): { from: number; to: number } | null {
  if (!markdown) return null;

  // Trim right whitespace manually to get exact `to` offset
  let endIdx = markdown.length;
  while (endIdx > 0) {
    const ch = markdown.charCodeAt(endIdx - 1);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      endIdx--;
    } else {
      break;
    }
  }

  if (endIdx < 7 || markdown.slice(endIdx - 3, endIdx) !== '-->') {
    return null;
  }

  const startIdx = markdown.lastIndexOf('<!--', endIdx - 3);
  if (startIdx === -1) return null;

  const candidate = markdown.slice(startIdx, endIdx);
  // Ensure there is no earlier closing comment inside the candidate slice
  if (candidate.indexOf('-->') !== candidate.length - 3) {
    return null;
  }

  if (!NOTES_COMMENT_PREFIX_RE.test(candidate)) {
    return null;
  }

  return { from: startIdx, to: endIdx };
}

/**
 * Returns the Markdown document without the trailing `<!-- typomark:notes ... -->` block
 * and without the blank separator lines that preceded it.
 */
export function stripNotesComment(markdown: string): string {
  const range = findNotesCommentRange(markdown);
  if (!range) return markdown;
  const before = markdown.slice(0, range.from);
  return before.replace(/(?:\r?\n)+$/, '');
}

/**
 * Parses all `DocumentNote` entries stored in the document's trailing
 * `<!-- typomark:notes [...] -->` HTML comment block.
 */
export function parseDocumentNotes(markdown: string): DocumentNote[] {
  const range = findNotesCommentRange(markdown);
  if (!range) return [];

  const commentText = markdown.slice(range.from, range.to);
  const match = NOTES_COMMENT_PREFIX_RE.exec(commentText);
  if (!match) return [];

  const rawJson = match[1].trim();
  if (!rawJson) return [];

  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];

    const notes: DocumentNote[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.id !== 'string' || !rec.id) continue;
      if (typeof rec.quote !== 'string') continue;

      const createdAt =
        typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt)
          ? rec.createdAt
          : Date.now();
      const updatedAt =
        typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt)
          ? rec.updatedAt
          : createdAt;

      notes.push({
        id: rec.id,
        kind: rec.kind === 'unknown' ? 'unknown' : 'note',
        quote: rec.quote,
        prefix: typeof rec.prefix === 'string' ? rec.prefix : '',
        suffix: typeof rec.suffix === 'string' ? rec.suffix : '',
        comment: typeof rec.comment === 'string' ? rec.comment : '',
        color: isValidNoteColor(rec.color) ? rec.color : 'amber',
        createdAt,
        updatedAt,
        resolved: Boolean(rec.resolved),
      });
    }
    return notes;
  } catch {
    return [];
  }
}

/**
 * Replaces the existing trailing notes comment block or appends a new one with
 * `\n\n<!-- typomark:notes ... -->`. Strips the comment completely when `notes.length === 0`.
 * Safely escapes any `--` sequences inside JSON strings as `\u002d\u002d`.
 */
export function writeDocumentNotes(
  markdown: string,
  notes: DocumentNote[]
): string {
  const base = stripNotesComment(markdown);
  if (notes.length === 0) {
    return base;
  }

  // Escape any `--` (including `---` / `-->` / `<!--`) so the HTML comment stays 100% valid
  const safeJson = JSON.stringify(notes).replace(/--/g, '\\u002d\\u002d');
  const commentBlock = `<!-- typomark:notes ${safeJson} -->`;

  if (base.length === 0) {
    return commentBlock;
  }

  const trimmedBase = base.replace(/(?:\r?\n)+$/, '');
  return `${trimmedBase}\n\n${commentBlock}`;
}

/**
 * Creates a new `DocumentNote` anchored to `[from, to]` in `markdown`,
 * appends it to the trailing notes comment block, and returns both the created note
 * and the updated Markdown document.
 */
export function createDocumentNote(
  markdown: string,
  from: number,
  to: number,
  comment = '',
  color: NoteColor = 'amber',
  kind: NoteKind = 'note'
): { note: DocumentNote; nextMarkdown: string } {
  const commentRange = findNotesCommentRange(markdown);
  const bodyEnd = commentRange ? commentRange.from : markdown.length;

  const rawStart = Math.min(from, to);
  const rawEnd = Math.max(from, to);
  const start = Math.max(0, Math.min(rawStart, bodyEnd));
  const end = Math.max(start, Math.min(rawEnd, bodyEnd));

  const quote = markdown.slice(start, end);
  const prefix = markdown.slice(Math.max(0, start - CONTEXT_WINDOW), start);
  const suffix = markdown.slice(end, Math.min(bodyEnd, end + CONTEXT_WINDOW));

  const now = Date.now();
  const note: DocumentNote = {
    id: generateNoteId(now),
    kind,
    quote,
    prefix,
    suffix,
    comment,
    color: isValidNoteColor(color) ? color : kind === 'unknown' ? 'purple' : 'amber',
    createdAt: now,
    updatedAt: now,
    resolved: false,
  };

  const existing = parseDocumentNotes(markdown);
  const nextMarkdown = writeDocumentNotes(markdown, [...existing, note]);

  return { note, nextMarkdown };
}

/**
 * Patches an existing note by `id` (`comment`, `color`, `resolved`) and updates `updatedAt`.
 */
export function updateDocumentNote(
  markdown: string,
  id: string,
  patch: Partial<Pick<DocumentNote, 'comment' | 'color' | 'resolved'>>
): string {
  const notes = parseDocumentNotes(markdown);
  let found = false;

  const nextNotes = notes.map((note) => {
    if (note.id !== id) return note;
    found = true;
    return {
      ...note,
      ...(patch.comment !== undefined ? { comment: patch.comment } : {}),
      ...(patch.color !== undefined && isValidNoteColor(patch.color)
        ? { color: patch.color }
        : {}),
      ...(patch.resolved !== undefined ? { resolved: patch.resolved } : {}),
      updatedAt: Date.now(),
    };
  });

  if (!found) return markdown;
  return writeDocumentNotes(markdown, nextNotes);
}

/**
 * Deletes a note by `id`. Strips the trailing comment block if no notes remain.
 */
export function deleteDocumentNote(markdown: string, id: string): string {
  const notes = parseDocumentNotes(markdown);
  const nextNotes = notes.filter((note) => note.id !== id);
  if (nextNotes.length === notes.length) return markdown;
  return writeDocumentNotes(markdown, nextNotes);
}

/**
 * Scores how well a candidate anchor position matches a note's stored `prefix` and `suffix`.
 */
function scoreAnchorCandidate(
  body: string,
  from: number,
  to: number,
  prefix: string,
  suffix: string
): number {
  let score = 0;

  if (prefix.length > 0) {
    const actualPrefix = body.slice(Math.max(0, from - prefix.length), from);
    if (actualPrefix === prefix) {
      score += prefix.length * 4 + 20;
    } else {
      // Count contiguous matching characters immediately preceding the quote
      let pIdx = prefix.length - 1;
      let aIdx = actualPrefix.length - 1;
      let contiguous = 0;
      while (pIdx >= 0 && aIdx >= 0 && prefix[pIdx] === actualPrefix[aIdx]) {
        contiguous++;
        pIdx--;
        aIdx--;
      }
      score += contiguous * 3;

      // Secondary partial-window credit if surrounding text was slightly edited
      const tail = prefix.slice(-Math.min(8, prefix.length));
      if (tail.length >= 3 && actualPrefix.includes(tail)) {
        score += tail.length;
      }
    }
  }

  if (suffix.length > 0) {
    const actualSuffix = body.slice(to, Math.min(body.length, to + suffix.length));
    if (actualSuffix === suffix) {
      score += suffix.length * 4 + 20;
    } else {
      // Count contiguous matching characters immediately following the quote
      let contiguous = 0;
      const maxLen = Math.min(suffix.length, actualSuffix.length);
      while (contiguous < maxLen && suffix[contiguous] === actualSuffix[contiguous]) {
        contiguous++;
      }
      score += contiguous * 3;

      // Secondary partial-window credit if surrounding text was slightly edited
      const head = suffix.slice(0, Math.min(8, suffix.length));
      if (head.length >= 3 && actualSuffix.includes(head)) {
        score += head.length;
      }
    }
  }

  return score;
}

/**
 * Finds the exact `{ from, to }` character range of `note.quote` outside the trailing
 * notes comment block. When `note.quote` appears multiple times in the document,
 * candidates are scored by matching `note.prefix` and `note.suffix` so repeated words
 * anchor to the exact right occurrence.
 */
export function findNoteAnchorInDoc(
  markdown: string,
  note: DocumentNote
): { from: number; to: number } | null {
  if (!note.quote) return null;

  const commentRange = findNotesCommentRange(markdown);
  const body = commentRange ? markdown.slice(0, commentRange.from) : markdown;

  const candidates: number[] = [];
  let searchFrom = 0;
  while (searchFrom <= body.length - note.quote.length) {
    const idx = body.indexOf(note.quote, searchFrom);
    if (idx === -1) break;
    candidates.push(idx);
    searchFrom = idx + 1;
  }

  if (candidates.length === 0) return null;
  if (candidates.length === 1) {
    const from = candidates[0];
    return { from, to: from + note.quote.length };
  }

  let bestFrom = candidates[0];
  let bestScore = -1;

  for (const from of candidates) {
    const to = from + note.quote.length;
    const score = scoreAnchorCandidate(body, from, to, note.prefix, note.suffix);
    if (score > bestScore) {
      bestScore = score;
      bestFrom = from;
    }
  }

  return { from: bestFrom, to: bestFrom + note.quote.length };
}
