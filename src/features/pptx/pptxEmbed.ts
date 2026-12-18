export interface ParsedPptxBlock {
  lineNumber: number; // 1-based
  from: number;
  to: number;
  rawLabel: string;
  displayName: string;
  sizeLabel: string | null;
  rawUrl: string;
  cleanUrl: string;
  isLegacyPpt: boolean;
}

const STANDALONE_LINK_RE =
  /^[ \t]*!?\[([^\]]+)\]\(\s*<?([^>\s)]+)>?(?:\s+["'][^"']*["'])?\s*\)[ \t]*$/;

const PPTX_URL_EXT_RE = /\.(pptx|ppt)(?:[?#].*)?$/i;
const TRAILING_SIZE_RE = /\s*\(([^()]*\b(?:B|KB|MB|GB))\)\s*$/i;

/**
 * Strips any `#...` hash fragment from a PPTX/PPT URL so OSS presigning
 * and caching always use the canonical URL.
 */
export function stripPptxUrlHash(rawUrl: string): string {
  const hashIdx = rawUrl.indexOf('#');
  return hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
}

/**
 * Checks whether a URL points to a `.pptx` or legacy `.ppt` presentation file.
 */
export function getPptUrlKind(rawUrl: string): 'pptx' | 'ppt' | null {
  if (!rawUrl) return null;
  const match = PPTX_URL_EXT_RE.exec(rawUrl.trim());
  if (!match) return null;
  return match[1].toLowerCase() === 'pptx' ? 'pptx' : 'ppt';
}

/**
 * Extracts clean filename & optional file-size pill from a Markdown attachment label
 * such as `📎 项目介绍.pptx (9.15 MB)` or `架构评审.pptx`.
 */
export function parsePptxLabel(rawLabel: string, fallbackUrl: string): {
  displayName: string;
  sizeLabel: string | null;
} {
  let text = rawLabel.replace(/^📎\s*/u, '').trim();
  let sizeLabel: string | null = null;

  const sizeMatch = TRAILING_SIZE_RE.exec(text);
  if (sizeMatch) {
    sizeLabel = sizeMatch[1].trim();
    text = text.slice(0, sizeMatch.index).trim();
  }

  if (!text) {
    try {
      const parsed = new URL(fallbackUrl, 'https://local.invalid');
      const seg = decodeURIComponent(parsed.pathname.split('/').pop() || '');
      text = seg.replace(/^[0-9a-f]{12,16}-/i, '') || '演示文稿.pptx';
    } catch {
      text = '演示文稿.pptx';
    }
  }

  return { displayName: text, sizeLabel };
}

/**
 * Scans non-protected document lines for standalone `.pptx` / `.ppt` links
 * (e.g. `[📎 项目介绍.pptx (9.15 MB)](https://...pptx)`) so Live Preview can
 * upgrade them automatically into rich interactive inline slide decks.
 */
export function findStandalonePptxBlocks(
  docText: string,
  protectedLines?: ReadonlySet<number>
): ParsedPptxBlock[] {
  const blocks: ParsedPptxBlock[] = [];
  const lines = docText.split('\n');
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    const lineNumber = i + 1;
    const from = offset;
    const to = offset + lineText.length;
    offset = to + 1;

    if (protectedLines?.has(lineNumber)) continue;
    if (!lineText.includes('](') || !/\.pptx?\b/i.test(lineText)) continue;

    const match = STANDALONE_LINK_RE.exec(lineText);
    if (!match) continue;

    const rawLabel = match[1];
    const rawUrl = match[2];
    const kind = getPptUrlKind(rawUrl);
    if (!kind) continue;

    const cleanUrl = stripPptxUrlHash(rawUrl);
    const { displayName, sizeLabel } = parsePptxLabel(rawLabel, cleanUrl);

    blocks.push({
      lineNumber,
      from,
      to,
      rawLabel,
      displayName,
      sizeLabel,
      rawUrl,
      cleanUrl,
      isLegacyPpt: kind === 'ppt',
    });
  }

  return blocks;
}
