/**
 * Portable CommonMark Link Card model (Notion-style Bookmark & Embed blocks).
 *
 * Stored as 100% standard CommonMark links on a standalone line so files stay
 * readable and clickable in GitHub, Typora, Obsidian, and VS Code:
 *   - Plain URL:     https://example.com/page
 *   - Bookmark Card: [Page Title](https://example.com/page "bookmark")
 *   - Embedded Page: [Page Title](https://example.com/page "embed")
 *                    [Page Title](https://example.com/page "embed:520")
 */

export type LinkDisplayMode = 'url' | 'bookmark' | 'embed';

export interface LinkCardBlock {
  from: number;
  to: number;
  lineNumber: number;
  mode: 'bookmark' | 'embed';
  title: string;
  url: string;
  embedHeight: number;
}

export const DEFAULT_EMBED_HEIGHT = 460;
export const MIN_EMBED_HEIGHT = 240;
export const MAX_EMBED_HEIGHT = 960;

const STANDALONE_LINK_CARD_RE =
  /^\s*\[([^\]]*)\]\((<?)(https?:\/\/[^\s<>)]+)(>?)\s+"(bookmark|embed)(?::(\d{2,4}))?"\)\s*$/i;

const STANDALONE_PLAIN_URL_RE =
  /^\s*(?:<)?(https?:\/\/[^\s<>"{}|\\^`[\]]+)(?:>)?\s*$/i;

const DIRECT_MEDIA_OR_DOC_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico|mp4|webm|mov|m4v|mp3|wav|ogg|m4a|flac|pdf|docx?|pptx?|xlsx?|excalidraw)(?:[?#].*)?$/i;

export function clampEmbedHeight(raw?: number | string | null): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_EMBED_HEIGHT;
  return Math.max(MIN_EMBED_HEIGHT, Math.min(MAX_EMBED_HEIGHT, Math.round(num)));
}

/**
 * Returns true if the URL should trigger the Notion-style paste popover
 * (valid HTTP(S) web page URL, excluding direct media/PDF/Office attachments).
 */
export function isEligibleForPasteUrlMenu(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (DIRECT_MEDIA_OR_DOC_EXT_RE.test(parsed.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function extractStandalonePlainUrl(lineText: string): string | null {
  const m = STANDALONE_PLAIN_URL_RE.exec(lineText);
  if (!m?.[1]) return null;
  const candidate = m[1].trim();
  return isEligibleForPasteUrlMenu(candidate) ? candidate : null;
}

export function parseStandaloneLinkCardLine(lineText: string): {
  mode: 'bookmark' | 'embed';
  title: string;
  url: string;
  embedHeight: number;
} | null {
  const m = STANDALONE_LINK_CARD_RE.exec(lineText);
  if (!m) return null;
  const rawTitle = (m[1] ?? '').replace(/\\\]/g, ']').trim();
  const url = (m[3] ?? '').trim();
  const mode = (m[5] ?? 'bookmark').toLowerCase() as 'bookmark' | 'embed';
  const embedHeight = clampEmbedHeight(m[6]);
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return {
      mode,
      title: rawTitle || deriveQuickLinkTitle(url),
      url,
      embedHeight,
    };
  } catch {
    return null;
  }
}

/**
 * Scan document text for standalone Bookmark & Embed link card lines outside protected blocks.
 */
export function findStandaloneLinkCardBlocks(
  docText: string,
  protectedLines: Set<number>
): LinkCardBlock[] {
  if (!docText || (!docText.includes('"bookmark"') && !docText.includes('"embed'))) {
    return [];
  }
  const results: LinkCardBlock[] = [];
  const rawLines = docText.split('\n');
  let offset = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i];
    const lineLen = rawLine.length;
    const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const lineNumber = i + 1;

    if (!protectedLines.has(lineNumber)) {
      const parsed = parseStandaloneLinkCardLine(cleanLine);
      if (parsed) {
        results.push({
          from: offset,
          to: offset + cleanLine.length,
          lineNumber,
          ...parsed,
        });
      }
    }

    offset += lineLen + 1;
  }

  return results;
}

export function deriveQuickLinkTitle(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (host === 'feishu.cn' || host.endsWith('.feishu.cn')) return '飞书文档';
    if (host.endsWith('.larksuite.com') || host.endsWith('.larkoffice.com')) return 'Lark Docs';
    if (host === 'notion.so' || host.endsWith('.notion.so') || host.endsWith('.notion.site')) return 'Notion';
    if (host === 'github.com') {
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length >= 2) return `${parts[0]}/${parts[1]} · GitHub`;
      return 'GitHub';
    }
    if (host === 'figma.com' || host.endsWith('.figma.com')) return 'Figma';
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') return 'YouTube';
    if (host === 'bilibili.com' || host.endsWith('.bilibili.com')) return '哔哩哔哩';
    if (host === 'docs.google.com') return 'Google Docs';
    if (host === 'yuque.com' || host.endsWith('.yuque.com')) return '语雀';
    return host.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

export function serializeLinkLine(
  mode: LinkDisplayMode,
  url: string,
  title?: string,
  embedHeight?: number
): string {
  const cleanUrl = url.trim();
  if (mode === 'url') {
    return cleanUrl;
  }
  const safeLabel = (title?.trim() || deriveQuickLinkTitle(cleanUrl))
    .replace(/[\r\n]+/g, ' ')
    .replace(/\]/g, '\\]')
    .slice(0, 140);
  const safeUrl = cleanUrl.includes(')') ? `<${cleanUrl}>` : cleanUrl;
  if (mode === 'embed') {
    const h = clampEmbedHeight(embedHeight);
    const hint = h !== DEFAULT_EMBED_HEIGHT ? `embed:${h}` : 'embed';
    return `[${safeLabel}](${safeUrl} "${hint}")`;
  }
  return `[${safeLabel}](${safeUrl} "bookmark")`;
}
