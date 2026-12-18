import { formatFileSize } from '@/utils/mediaUpload';

export interface ParsedPdfBlock {
  lineNumber: number; // 1-based
  from: number;
  to: number;
  rawLabel: string;
  displayName: string;
  sizeLabel: string | null;
  rawUrl: string;
  cleanUrl: string;
  initialPage: number; // 1-based page from optional `#page=N` hash
}

const STANDALONE_LINK_RE =
  /^[ \t]*!?\[([^\]]+)\]\(\s*<?([^>\s)]+)>?(?:\s+["'][^"']*["'])?\s*\)[ \t]*$/;

const PDF_URL_EXT_RE = /\.pdf(?:[?#].*)?$/i;
const PDF_QUICK_HINT_RE = /\.pdf\b/i;
const TRAILING_SIZE_RE = /\s*\(([^()]*\b(?:B|KB|MB|GB))\)\s*$/i;
const PAGE_HASH_RE = /(?:^|[#&])page=(\d+)/i;

export function stripPdfUrlHash(rawUrl: string): string {
  const hashIdx = rawUrl.indexOf('#');
  return hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
}

export function isPdfUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  return PDF_URL_EXT_RE.test(rawUrl.trim());
}

export function isPdfFileName(fileName: string): boolean {
  return PDF_URL_EXT_RE.test(fileName.trim());
}

export function parsePdfInitialPage(rawUrl: string): number {
  const hashIdx = rawUrl.indexOf('#');
  if (hashIdx < 0) return 1;
  const match = PAGE_HASH_RE.exec(rawUrl.slice(hashIdx + 1));
  if (!match) return 1;
  const page = Number.parseInt(match[1], 10);
  return Number.isFinite(page) && page >= 1 ? page : 1;
}

/**
 * Extracts clean filename & optional file-size pill from a Markdown attachment label
 * such as `📎 论文笔记.pdf (2.4 MB)` or `架构白皮书.pdf`.
 */
export function parsePdfLabel(
  rawLabel: string,
  fallbackUrl: string
): {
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
      text = seg.replace(/^[0-9a-f]{12,64}-/i, '') || '未命名文档.pdf';
    } catch {
      text = '未命名文档.pdf';
    }
  }

  return { displayName: text, sizeLabel };
}

/**
 * Scans non-protected Markdown lines for standalone `.pdf` attachment links
 * (e.g. `[📎 架构方案.pdf (3.2 MB)](https://...pdf)` or `[论文.pdf](https://...pdf#page=3)`)
 * so Live Preview upgrades them automatically into interactive inline PDF readers.
 */
export function findStandalonePdfBlocks(
  docText: string,
  protectedLines?: ReadonlySet<number>
): ParsedPdfBlock[] {
  const blocks: ParsedPdfBlock[] = [];
  const lines = docText.split('\n');
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    const lineNumber = i + 1;
    const from = offset;
    const to = offset + lineText.length;
    offset = to + 1;

    if (protectedLines?.has(lineNumber)) continue;
    if (!lineText.includes('](') || !PDF_QUICK_HINT_RE.test(lineText)) continue;

    const match = STANDALONE_LINK_RE.exec(lineText);
    if (!match) continue;

    const rawLabel = match[1];
    const rawUrl = match[2];
    if (!isPdfUrl(rawUrl)) continue;

    const cleanUrl = stripPdfUrlHash(rawUrl);
    const { displayName, sizeLabel } = parsePdfLabel(rawLabel, cleanUrl);
    const initialPage = parsePdfInitialPage(rawUrl);

    blocks.push({
      lineNumber,
      from,
      to,
      rawLabel,
      displayName,
      sizeLabel,
      rawUrl,
      cleanUrl,
      initialPage,
    });
  }

  return blocks;
}

export function buildPdfAttachmentLine(
  displayName: string,
  sizeBytes: number,
  url: string
): string {
  const safeName = displayName.replace(/[\[\]\r\n]/g, '').trim() || 'document.pdf';
  return `[📎 ${safeName} (${formatFileSize(sizeBytes)})](${url})`;
}
