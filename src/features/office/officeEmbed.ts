import { formatFileSize } from '@/utils/mediaUpload';

export type OfficeKind = 'word' | 'excel' | 'pptx';
export type OfficeFileFormat = 'docx' | 'doc' | 'xlsx' | 'xls' | 'csv' | 'pptx' | 'ppt';

export interface ParsedOfficeBlock {
  lineNumber: number; // 1-based
  from: number;
  to: number;
  kind: OfficeKind;
  format: OfficeFileFormat;
  isLegacy: boolean;
  isEditable: boolean;
  rawLabel: string;
  displayName: string;
  sizeLabel: string | null;
  rawUrl: string;
  cleanUrl: string;
}

const STANDALONE_LINK_RE =
  /^[ \t]*!?\[([^\]]+)\]\(\s*<?([^>\s)]+)>?(?:\s+["'][^"']*["'])?\s*\)[ \t]*$/;

const OFFICE_URL_EXT_RE = /\.(docx|doc|xlsx|xls|csv|pptx|ppt)(?:[?#].*)?$/i;
const OFFICE_QUICK_HINT_RE = /\.(docx?|xlsx?|csv|pptx?)\b/i;
const TRAILING_SIZE_RE = /\s*\(([^()]*\b(?:B|KB|MB|GB))\)\s*$/i;

export function stripOfficeUrlHash(rawUrl: string): string {
  const hashIdx = rawUrl.indexOf('#');
  return hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
}

export function getOfficeFormatFromUrl(rawUrl: string): OfficeFileFormat | null {
  if (!rawUrl) return null;
  const match = OFFICE_URL_EXT_RE.exec(rawUrl.trim());
  if (!match) return null;
  return match[1].toLowerCase() as OfficeFileFormat;
}

export function getOfficeKind(format: OfficeFileFormat): OfficeKind {
  switch (format) {
    case 'docx':
    case 'doc':
      return 'word';
    case 'xlsx':
    case 'xls':
    case 'csv':
      return 'excel';
    case 'pptx':
    case 'ppt':
      return 'pptx';
  }
}

export function isLegacyOfficeFormat(format: OfficeFileFormat): boolean {
  return format === 'doc' || format === 'xls' || format === 'ppt';
}

export function isEditableOfficeFormat(format: OfficeFileFormat): boolean {
  return format === 'docx' || format === 'xlsx' || format === 'csv' || format === 'pptx';
}

export function getOfficeMimeType(format: OfficeFileFormat): string {
  switch (format) {
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'doc':
      return 'application/msword';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'xls':
      return 'application/vnd.ms-excel';
    case 'csv':
      return 'text/csv';
    case 'pptx':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case 'ppt':
      return 'application/vnd.ms-powerpoint';
  }
}

export function getOfficeMeta(kind: OfficeKind): {
  letter: string;
  label: string;
  shortLabel: string;
  color: string;
  defaultExt: 'docx' | 'xlsx' | 'pptx';
  defaultFileName: string;
} {
  switch (kind) {
    case 'word':
      return {
        letter: 'W',
        label: 'Word 文档',
        shortLabel: 'Word',
        color: '#2b579a',
        defaultExt: 'docx',
        defaultFileName: '未命名文档.docx',
      };
    case 'excel':
      return {
        letter: 'X',
        label: 'Excel 表格',
        shortLabel: 'Excel',
        color: '#217346',
        defaultExt: 'xlsx',
        defaultFileName: '未命名表格.xlsx',
      };
    case 'pptx':
      return {
        letter: 'P',
        label: 'PPT 演示文稿',
        shortLabel: 'PPT',
        color: '#d9532f',
        defaultExt: 'pptx',
        defaultFileName: '未命名演示文稿.pptx',
      };
  }
}

export function isOfficeFileName(fileName: string): boolean {
  return OFFICE_URL_EXT_RE.test(fileName.trim());
}

/**
 * Extracts clean filename & optional file-size pill from a Markdown attachment label
 * such as `📎 财务预算.xlsx (48 KB)` or `项目方案.docx`.
 */
export function parseOfficeLabel(
  rawLabel: string,
  fallbackUrl: string,
  kind: OfficeKind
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
    const fallback = getOfficeMeta(kind).defaultFileName;
    try {
      const parsed = new URL(fallbackUrl, 'https://local.invalid');
      const seg = decodeURIComponent(parsed.pathname.split('/').pop() || '');
      text = seg.replace(/^[0-9a-f]{12,16}-/i, '') || fallback;
    } catch {
      text = fallback;
    }
  }

  return { displayName: text, sizeLabel };
}

/**
 * Scans non-protected document lines for standalone Office links
 * (`.docx`, `.doc`, `.xlsx`, `.xls`, `.csv`, `.pptx`, `.ppt`)
 * so Live Preview upgrades them automatically into rich interactive cards.
 */
export function findStandaloneOfficeBlocks(
  docText: string,
  protectedLines?: ReadonlySet<number>
): ParsedOfficeBlock[] {
  const blocks: ParsedOfficeBlock[] = [];
  const lines = docText.split('\n');
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    const lineNumber = i + 1;
    const from = offset;
    const to = offset + lineText.length;
    offset = to + 1;

    if (protectedLines?.has(lineNumber)) continue;
    if (!lineText.includes('](') || !OFFICE_QUICK_HINT_RE.test(lineText)) continue;

    const match = STANDALONE_LINK_RE.exec(lineText);
    if (!match) continue;

    const rawLabel = match[1];
    const rawUrl = match[2];
    const format = getOfficeFormatFromUrl(rawUrl);
    if (!format) continue;

    const kind = getOfficeKind(format);
    const cleanUrl = stripOfficeUrlHash(rawUrl);
    const { displayName, sizeLabel } = parseOfficeLabel(rawLabel, cleanUrl, kind);

    blocks.push({
      lineNumber,
      from,
      to,
      kind,
      format,
      isLegacy: isLegacyOfficeFormat(format),
      isEditable: isEditableOfficeFormat(format),
      rawLabel,
      displayName,
      sizeLabel,
      rawUrl,
      cleanUrl,
    });
  }

  return blocks;
}

/**
 * Formats a canonical Markdown attachment line for an Office file.
 */
export function buildOfficeAttachmentLine(
  displayName: string,
  sizeBytes: number,
  url: string
): string {
  const safeName = displayName.replace(/[\[\]\r\n]/g, '').trim() || 'office-file';
  return `[📎 ${safeName} (${formatFileSize(sizeBytes)})](${url})`;
}

/**
 * Computes the character range `{ from, to }` of the Markdown line containing
 * `oldCleanUrl` (checking `preferredLineNumber` first) so saving an edited Office
 * file atomically replaces the link and preserves CodeMirror Undo history.
 */
export function locateOfficeAttachmentLine(
  docText: string,
  oldCleanUrl: string,
  preferredLineNumber?: number
): { from: number; to: number; lineNumber: number } | null {
  const lines = docText.split('\n');
  const lineStarts: number[] = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    lineStarts.push(offset);
    offset += lines[i].length + 1;
  }

  if (
    preferredLineNumber &&
    preferredLineNumber >= 1 &&
    preferredLineNumber <= lines.length
  ) {
    const idx = preferredLineNumber - 1;
    if (lines[idx].includes(oldCleanUrl)) {
      return {
        from: lineStarts[idx],
        to: lineStarts[idx] + lines[idx].length,
        lineNumber: preferredLineNumber,
      };
    }
  }

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(oldCleanUrl) && STANDALONE_LINK_RE.test(lines[i])) {
      return {
        from: lineStarts[i],
        to: lineStarts[i] + lines[i].length,
        lineNumber: i + 1,
      };
    }
  }

  return null;
}
