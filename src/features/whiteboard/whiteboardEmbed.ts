/**
 * Shared pure utilities for interactive inline Excalidraw whiteboard embeds
 * inside Markdown documents (`![Title](whiteboard:<id>)` or `![Title](whiteboard:<id>?h=320)`).
 *
 * Notice that Markdown files ONLY hold a lightweight `whiteboard:<id>` reference;
 * the actual `.excalidraw` scene JSON and SVG thumbnail live strictly in the
 * isolated OSS whiteboard space (`/api/v1/whiteboards/<id>`).
 */

export const WHITEBOARD_URI_PREFIX = 'whiteboard:';
export const WHITEBOARD_DEFAULT_HEIGHT = 320;
export const WHITEBOARD_MIN_HEIGHT = 200;
export const WHITEBOARD_MAX_HEIGHT = 760;

export const WHITEBOARD_UPDATED_EVENT = 'ohmymarkdown:whiteboard-updated';

export interface ParsedWhiteboardUri {
  boardId: string;
  height: number;
  hasCustomHeight: boolean;
}

export interface WhiteboardUpdatedDetail {
  boardId: string;
  version: number;
  title?: string;
}

const VALID_BOARD_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

export function clampWhiteboardHeight(raw: number): number {
  if (!Number.isFinite(raw)) return WHITEBOARD_DEFAULT_HEIGHT;
  return Math.round(Math.max(WHITEBOARD_MIN_HEIGHT, Math.min(WHITEBOARD_MAX_HEIGHT, raw)));
}

/**
 * Parse a Markdown image URL such as `whiteboard:wb_abc123` or `whiteboard:wb_abc123?h=360`.
 * Returns `null` for ordinary images or malformed IDs.
 */
export function parseWhiteboardUri(rawSrc: string): ParsedWhiteboardUri | null {
  const trimmed = rawSrc.trim();
  if (!trimmed.toLowerCase().startsWith(WHITEBOARD_URI_PREFIX)) {
    return null;
  }

  const rest = trimmed.slice(WHITEBOARD_URI_PREFIX.length);
  const qIdx = rest.indexOf('?');
  const boardId = (qIdx >= 0 ? rest.slice(0, qIdx) : rest).trim();
  if (!VALID_BOARD_ID_RE.test(boardId)) {
    return null;
  }

  let height = WHITEBOARD_DEFAULT_HEIGHT;
  let hasCustomHeight = false;

  if (qIdx >= 0) {
    const query = rest.slice(qIdx + 1);
    const params = new URLSearchParams(query);
    const hRaw = params.get('h');
    if (hRaw !== null) {
      const parsed = Number.parseInt(hRaw, 10);
      if (Number.isFinite(parsed)) {
        height = clampWhiteboardHeight(parsed);
        hasCustomHeight = true;
      }
    }
  }

  return { boardId, height, hasCustomHeight };
}

export function formatWhiteboardUri(boardId: string, height?: number): string {
  if (typeof height === 'number' && Number.isFinite(height)) {
    const clamped = clampWhiteboardHeight(height);
    if (clamped !== WHITEBOARD_DEFAULT_HEIGHT) {
      return `${WHITEBOARD_URI_PREFIX}${boardId}?h=${clamped}`;
    }
  }
  return `${WHITEBOARD_URI_PREFIX}${boardId}`;
}

export function sanitizeWhiteboardAlt(title: string): string {
  return title.replace(/[\[\]\r\n]/g, '').trim() || 'Whiteboard';
}

export function buildWhiteboardMarkdown(
  title: string,
  boardId: string,
  height?: number
): string {
  return `![${sanitizeWhiteboardAlt(title)}](${formatWhiteboardUri(boardId, height)})`;
}

// ---------------------------------------------------------------------------
// Live Thumbnail Cache-Bust Registry (shared across widgets & WhiteboardStudio)
// ---------------------------------------------------------------------------

const thumbnailVersionMap = new Map<string, number>();

export function getWhiteboardThumbnailVersion(boardId: string): number {
  return thumbnailVersionMap.get(boardId) ?? 0;
}

export function bumpWhiteboardThumbnailVersion(
  boardId: string,
  explicitVersion?: number,
  title?: string
): number {
  const prev = thumbnailVersionMap.get(boardId) ?? 0;
  const next =
    typeof explicitVersion === 'number' && explicitVersion > prev
      ? explicitVersion
      : Math.max(prev + 1, Date.now());
  thumbnailVersionMap.set(boardId, next);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<WhiteboardUpdatedDetail>(WHITEBOARD_UPDATED_EVENT, {
        detail: { boardId, version: next, title },
      })
    );
  }
  return next;
}

export function getWhiteboardThumbnailUrl(boardId: string, version?: number): string {
  const v = version ?? thumbnailVersionMap.get(boardId) ?? 0;
  const base = `/api/v1/whiteboards/${encodeURIComponent(boardId)}/thumbnail`;
  return v > 0 ? `${base}?v=${encodeURIComponent(String(v))}` : base;
}

// ---------------------------------------------------------------------------
// Exact Cursor-Position Block Insertion Helper
// ---------------------------------------------------------------------------

/**
 * Splices a standalone Markdown block (e.g. `![Title](whiteboard:id)` or `![Title](https://...)`)
 * cleanly at the exact `[from, to]` cursor selection without jumping to end-of-document.
 *
 * Guarantees the block sits on its own standalone line so Live Preview renders it
 * as a full-width interactive card, and places the resulting caret on the empty
 * line right below the block so the user immediately sees the rendered card.
 */
export function spliceBlockAtCursor(
  docContent: string,
  rawFrom: number,
  rawTo: number,
  blockMarkdown: string
): { nextContent: string; cursorPos: number } {
  const len = docContent.length;
  const from = Math.max(0, Math.min(rawFrom, len));
  const to = Math.max(from, Math.min(rawTo, len));

  const before = docContent.slice(0, from);
  const after = docContent.slice(to);
  const block = blockMarkdown.trim();

  // Leading separator: keep standalone line cleanly separated from preceding text
  let prefix = '';
  if (before.length > 0) {
    if (before.endsWith('\n\n')) {
      prefix = '';
    } else if (before.endsWith('\n')) {
      // Check if preceding line is empty (only whitespace) or has content
      prefix = '';
    } else {
      prefix = '\n\n';
    }
  }

  // Trailing separator: always leave an empty line right after the block where caret lands
  let suffix = '\n';
  if (after.length === 0) {
    suffix = '\n';
  } else if (after.startsWith('\n\n')) {
    suffix = '';
  } else if (after.startsWith('\n')) {
    suffix = '\n';
  } else {
    suffix = '\n\n';
  }

  const inserted = `${prefix}${block}${suffix}`;
  const nextContent = `${before}${inserted}${after}`;

  // Place caret right on the line immediately following the inserted block
  const blockEndOffset = before.length + prefix.length + block.length;
  const cursorPos = Math.min(nextContent.length, blockEndOffset + 1);

  return { nextContent, cursorPos };
}
