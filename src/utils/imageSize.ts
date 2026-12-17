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
