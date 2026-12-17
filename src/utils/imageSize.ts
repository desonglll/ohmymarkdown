export interface ImageWidthSpec {
  value: number;
  unit: 'px' | '%';
}

export interface ParsedImageSpec {
  displayAlt: string;
  cleanSrc: string;
  width: ImageWidthSpec | null;
  source: 'hash' | 'alt' | null;
}

const HASH_WIDTH_RE = /#w=(\d{1,4})(?:(%|%25|pct))?$/i;
const ALT_WIDTH_RE = /^(.*?)\|(\d{2,4})(?:x\d{1,4})?$/;

export const MIN_IMAGE_WIDTH_PX = 60;
export const MAX_IMAGE_WIDTH_PX = 2400;
export const MIN_IMAGE_WIDTH_PCT = 10;
export const MAX_IMAGE_WIDTH_PCT = 100;

export function clampImageWidth(spec: ImageWidthSpec): ImageWidthSpec {
  if (spec.unit === '%') {
    return {
      value: Math.max(MIN_IMAGE_WIDTH_PCT, Math.min(MAX_IMAGE_WIDTH_PCT, Math.round(spec.value))),
      unit: '%',
    };
  }
  return {
    value: Math.max(MIN_IMAGE_WIDTH_PX, Math.min(MAX_IMAGE_WIDTH_PX, Math.round(spec.value))),
    unit: 'px',
  };
}

export function formatImageWidthCss(spec: ImageWidthSpec | null): string | null {
  if (!spec) return null;
  const clamped = clampImageWidth(spec);
  return `${clamped.value}${clamped.unit}`;
}

export function formatImageWidthHash(spec: ImageWidthSpec | null): string {
  if (!spec) return '';
  const clamped = clampImageWidth(spec);
  return `#w=${clamped.value}${clamped.unit === '%' ? '%' : ''}`;
}

/**
 * Strips `#w=480` or `#w=60%` sizing hash suffix from an image URL so OSS signing,
 * browser fetching, and cache keys always operate on the canonical URL.
 */
export function stripImageWidthHash(rawSrc: string): string {
  if (!rawSrc) return rawSrc;
  return rawSrc.replace(HASH_WIDTH_RE, '');
}

/**
 * Parses optional image width from either:
 * 1. Canonical hash suffix: `![alt](https://.../img.png#w=480)` or `#w=60%`
 * 2. Obsidian-compatible alt suffix: `![alt|480](https://.../img.png)`
 */
export function parseImageSpec(rawAlt: string, rawSrc: string): ParsedImageSpec {
  const hashMatch = HASH_WIDTH_RE.exec(rawSrc);
  if (hashMatch) {
    const rawVal = Number.parseInt(hashMatch[1], 10);
    const unit: 'px' | '%' = hashMatch[2] ? '%' : 'px';
    const cleanSrc = rawSrc.slice(0, hashMatch.index);
    const altMatch = ALT_WIDTH_RE.exec(rawAlt);
    return {
      displayAlt: altMatch ? altMatch[1].trim() : rawAlt,
      cleanSrc,
      width: Number.isFinite(rawVal) && rawVal > 0 ? clampImageWidth({ value: rawVal, unit }) : null,
      source: 'hash',
    };
  }

  const altMatch = ALT_WIDTH_RE.exec(rawAlt);
  if (altMatch) {
    const rawVal = Number.parseInt(altMatch[2], 10);
    return {
      displayAlt: altMatch[1].trim(),
      cleanSrc: rawSrc,
      width:
        Number.isFinite(rawVal) && rawVal > 0
          ? clampImageWidth({ value: rawVal, unit: 'px' })
          : null,
      source: 'alt',
    };
  }

  return {
    displayAlt: rawAlt,
    cleanSrc: rawSrc,
    width: null,
    source: null,
  };
}

/**
 * Rewrites a Markdown image token (`![alt](url)` or `![alt](url "title")`)
 * to apply or clear its `#w=<px|% >` width hash while preserving alt, title,
 * angle brackets, and surrounding whitespace.
 */
export function rewriteMarkdownImageWidth(
  markdownToken: string,
  width: ImageWidthSpec | null
): string | null {
  const match = /^!\[([^\]]*)\]\((\s*)(<?)([^>\s)]+)(>?)(\s+(?:"[^"]*"|'[^']*'))?(\s*)\)$/.exec(
    markdownToken
  );
  if (!match) return null;

  const [, rawAlt, leadWs, openAngle, rawSrc, closeAngle, titlePart = '', trailWs] = match;
  const parsed = parseImageSpec(rawAlt, rawSrc);
  const nextAlt = parsed.source === 'alt' ? parsed.displayAlt : rawAlt;
  const nextSrc = `${parsed.cleanSrc}${formatImageWidthHash(width)}`;

  return `![${nextAlt}](${leadWs}${openAngle}${nextSrc}${closeAngle}${titlePart}${trailWs})`;
}

export interface ImageMetaUpdate {
  alt: string;
  title: string;
}

/**
 * Sanitizes alt text so it never breaks CommonMark `![alt](...)` bracket matching
 * or introduces raw newlines.
 */
function sanitizeMarkdownImageAlt(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/\[/g, '［')
    .replace(/\]/g, '］')
    .trim();
}

/**
 * Sanitizes caption/title text for Markdown `"title"` attribute so double quotes
 * or newlines never break `![alt](url "title")` parsing.
 */
function sanitizeMarkdownImageTitle(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/"/g, '”')
    .trim();
}

/**
 * Rewrites the `alt` (图片标题) and optional `"title"` (图注 / caption) of a
 * Markdown image token while preserving its URL, `#w=...` width hash, and brackets.
 */
export function rewriteMarkdownImageMeta(
  markdownToken: string,
  update: ImageMetaUpdate
): string | null {
  const match = /^!\[([^\]]*)\]\((\s*)(<?)([^>\s)]+)(>?)(\s+(?:"[^"]*"|'[^']*'))?(\s*)\)$/.exec(
    markdownToken
  );
  if (!match) return null;

  const [, rawAlt, leadWs, openAngle, rawSrc, closeAngle, , trailWs] = match;
  const parsed = parseImageSpec(rawAlt, rawSrc);

  // Preserve width cleanly in `#w=...` hash even if it originally came from Obsidian `alt|480`
  const nextSrc = `${parsed.cleanSrc}${formatImageWidthHash(parsed.width)}`;
  const nextAlt = sanitizeMarkdownImageAlt(update.alt);
  const nextTitle = sanitizeMarkdownImageTitle(update.title);
  const titleSegment = nextTitle ? ` "${nextTitle}"` : '';

  return `![${nextAlt}](${leadWs}${openAngle}${nextSrc}${closeAngle}${titleSegment}${trailWs})`;
}

export interface MoveLineResult {
  nextText: string;
  movedLineNumber: number; // 1-based line number of the moved line in `nextText`
}

/**
 * Pure helper that moves a standalone block line (e.g. an image `![alt](url)`)
 * from 1-based `origLineNum` to before/after 1-based `targetLineNum`, respecting
 * optional `minLineNum` (e.g. below frontmatter) and `maxLineNum` (e.g. above hidden notes).
 * Returns `null` when the move is a no-op.
 */
export function computeMovedLineDocument(
  docText: string,
  origLineNum: number,
  targetLineNum: number,
  insertAfter: boolean,
  bounds?: { minLineNum?: number; maxLineNum?: number }
): MoveLineResult | null {
  const lines = docText.split('\n');
  if (origLineNum < 1 || origLineNum > lines.length) return null;

  const minLine = Math.max(1, bounds?.minLineNum ?? 1);
  const maxLine = Math.min(lines.length, bounds?.maxLineNum ?? lines.length);
  const clampedTarget = Math.max(minLine, Math.min(maxLine, targetLineNum));

  let destIdx = insertAfter ? clampedTarget : clampedTarget - 1;
  const origIdx = origLineNum - 1;

  // Enforce bounds in 0-based splice coordinates
  destIdx = Math.max(minLine - 1, Math.min(maxLine, destIdx));

  // No-op when dropping right before or right after the item's own line
  if (destIdx === origIdx || destIdx === origIdx + 1) {
    return null;
  }

  const [moved] = lines.splice(origIdx, 1);
  if (moved === undefined) return null;
  if (destIdx > origIdx) destIdx -= 1;
  const clampedDest = Math.max(0, Math.min(destIdx, lines.length));
  lines.splice(clampedDest, 0, moved);

  const nextText = lines.join('\n');
  if (nextText === docText) return null;

  return {
    nextText,
    movedLineNumber: clampedDest + 1,
  };
}
