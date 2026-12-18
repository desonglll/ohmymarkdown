import {
  invalidateDirectOssUrl,
  isOssMediaUrl,
  resolveDirectOssUrl,
  uploadMediaDirectToOss,
} from '@/utils/mediaUpload';
import {
  getOfficeFormatFromUrl,
  getOfficeMeta,
  getOfficeMimeType,
  type OfficeKind,
} from './officeEmbed';
import {
  deletePersistentOfficeBuffer,
  getPersistentOfficeBuffer,
  normalizeOfficeCacheKey,
  putPersistentOfficeBuffer,
} from './officeCacheDb';

export interface OfficeDownloadProgress {
  loadedBytes: number;
  totalBytes: number | null;
}

export interface SavedOfficeResult {
  url: string;
  filename: string;
  sizeBytes: number;
}

// Keep up to 8 recently opened Office binaries in memory so switching between
// inline preview, fullscreen cinema, and full-screen Studio editing is 0 ms instant.
const MAX_CACHED_FILES = 8;
const officeBufferCache = new Map<string, ArrayBuffer>();
const inFlightDownloads = new Map<string, Promise<ArrayBuffer>>();

export function putCachedOfficeBuffer(
  cleanUrl: string,
  buffer: ArrayBuffer,
  mimeType?: string
): void {
  const key = normalizeOfficeCacheKey(cleanUrl);
  if (!key) return;
  if (officeBufferCache.has(key)) {
    officeBufferCache.delete(key);
  }
  officeBufferCache.set(key, buffer);
  while (officeBufferCache.size > MAX_CACHED_FILES) {
    const oldestKey = officeBufferCache.keys().next().value;
    if (!oldestKey) break;
    officeBufferCache.delete(oldestKey);
  }

  // Persist to L2 IndexedDB disk cache so page reloads & browser restarts incur 0 OSS traffic
  const resolvedMime =
    mimeType ||
    (() => {
      if (/\.pdf(?:[?#].*)?$/i.test(key)) return 'application/pdf';
      const fmt = getOfficeFormatFromUrl(key);
      return fmt ? getOfficeMimeType(fmt) : 'application/octet-stream';
    })();
  void putPersistentOfficeBuffer(key, buffer, resolvedMime);
}

export function getCachedOfficeBuffer(cleanUrl: string): ArrayBuffer | null {
  const key = normalizeOfficeCacheKey(cleanUrl);
  if (!key) return null;
  const hit = officeBufferCache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  officeBufferCache.delete(key);
  officeBufferCache.set(key, hit);
  return hit;
}

export function invalidateCachedOfficeBuffer(cleanUrl: string): void {
  const key = normalizeOfficeCacheKey(cleanUrl);
  if (!key) return;
  officeBufferCache.delete(key);
  void deletePersistentOfficeBuffer(key);
}

async function fetchArrayBufferWithProgress(
  fetchUrl: string,
  onProgress?: (progress: OfficeDownloadProgress) => void
): Promise<ArrayBuffer> {
  const res = await fetch(fetchUrl, {
    credentials: fetchUrl.startsWith('/') ? 'same-origin' : 'omit',
  });
  if (!res.ok) {
    const err = new Error(`文件请求失败 (HTTP ${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const totalHeader = res.headers.get('content-length');
  const totalBytes = totalHeader ? Number.parseInt(totalHeader, 10) : NaN;
  const knownTotal = Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : null;

  if (!res.body || !onProgress) {
    const buf = await res.arrayBuffer();
    onProgress?.({ loadedBytes: buf.byteLength, totalBytes: knownTotal ?? buf.byteLength });
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loadedBytes += value.byteLength;
      onProgress({ loadedBytes, totalBytes: knownTotal });
    }
  }

  const merged = new Uint8Array(loadedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

/**
 * Fetches an Office binary using a 2-tier cache (L1 memory LRU -> L2 persistent IndexedDB)
 * before falling back to Aliyun OSS (presigned GET URL for private buckets).
 * Page refreshes and repeated views hit IndexedDB directly with ZERO OSS outbound traffic.
 */
export async function fetchOfficeArrayBuffer(
  cleanUrl: string,
  onProgress?: (progress: OfficeDownloadProgress) => void
): Promise<ArrayBuffer> {
  const cacheKey = normalizeOfficeCacheKey(cleanUrl);
  const cached = getCachedOfficeBuffer(cacheKey);
  if (cached) {
    onProgress?.({ loadedBytes: cached.byteLength, totalBytes: cached.byteLength });
    return cached;
  }

  const existing = inFlightDownloads.get(cacheKey);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    try {
      // L2 persistent local disk cache (IndexedDB) — survives page refreshes & browser restarts!
      const diskHit = await getPersistentOfficeBuffer(cacheKey);
      if (diskHit) {
        // Promote to L1 memory cache (without redundant disk rewrite)
        if (officeBufferCache.has(cacheKey)) officeBufferCache.delete(cacheKey);
        officeBufferCache.set(cacheKey, diskHit);
        while (officeBufferCache.size > MAX_CACHED_FILES) {
          const oldestKey = officeBufferCache.keys().next().value;
          if (!oldestKey) break;
          officeBufferCache.delete(oldestKey);
        }
        onProgress?.({ loadedBytes: diskHit.byteLength, totalBytes: diskHit.byteLength });
        return diskHit;
      }

      const isOss = isOssMediaUrl(cacheKey);
      const resolvedUrl = isOss ? await resolveDirectOssUrl(cacheKey) : cleanUrl;

      try {
        const buf = await fetchArrayBufferWithProgress(resolvedUrl, onProgress);
        putCachedOfficeBuffer(cacheKey, buf);
        return buf;
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (isOss && (status === 403 || status === 401)) {
          invalidateDirectOssUrl(cacheKey);
          const freshUrl = await resolveDirectOssUrl(cacheKey);
          if (freshUrl !== resolvedUrl) {
            const buf = await fetchArrayBufferWithProgress(freshUrl, onProgress);
            putCachedOfficeBuffer(cacheKey, buf);
            return buf;
          }
        }
        throw err;
      }
    } finally {
      inFlightDownloads.delete(cacheKey);
    }
  })();

  inFlightDownloads.set(cacheKey, promise);
  return promise;
}

/**
 * Uploads an edited or newly created Office binary directly to OSS (with fallback)
 * and immediately primes the in-memory LRU cache so the inline card refreshes in 0 ms.
 */
export async function saveOfficeBytesToOss(
  bytes: ArrayBuffer | Uint8Array,
  filename: string,
  mimeType: string,
  fallbackUpload?: (blob: File | Blob, name?: string) => Promise<string>
): Promise<SavedOfficeResult> {
  const copy = bytes instanceof Uint8Array
    ? bytes.slice()
    : new Uint8Array(bytes.slice(0));
  const buffer = copy.buffer;
  const blob = new Blob([buffer], { type: mimeType });
  const file = new File([blob], filename, { type: mimeType });

  const uploaded = await uploadMediaDirectToOss(file, filename, fallbackUpload);
  putCachedOfficeBuffer(uploaded.url, buffer, mimeType);

  return {
    url: uploaded.url,
    filename: filename,
    sizeBytes: uploaded.uploadedBytes,
  };
}

export async function triggerOfficeDownload(cleanUrl: string, filename: string): Promise<void> {
  const cacheKey = normalizeOfficeCacheKey(cleanUrl);
  const fmt = getOfficeFormatFromUrl(cacheKey);
  const mimeType = /\.pdf(?:[?#].*)?$/i.test(cacheKey)
    ? 'application/pdf'
    : fmt
      ? getOfficeMimeType(fmt)
      : 'application/octet-stream';

  // Prefer L1 memory or L2 persistent IndexedDB cache so downloading an already-viewed
  // PPTX / Word / Excel file consumes 0 bytes of OSS outbound traffic!
  const localBuf =
    getCachedOfficeBuffer(cacheKey) ?? (await getPersistentOfficeBuffer(cacheKey));
  if (localBuf) {
    triggerBlobDownload(localBuf, filename || 'office-document', mimeType);
    return;
  }

  const href = isOssMediaUrl(cacheKey) ? await resolveDirectOssUrl(cacheKey) : cleanUrl;
  const a = document.createElement('a');
  a.href = href;
  a.download = filename || 'office-document';
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function triggerBlobDownload(bytes: ArrayBuffer | Uint8Array, filename: string, mimeType: string): void {
  const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes.slice(0));
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Generates a valid, standards-compliant blank `.docx`, `.xlsx`, or `.pptx`
 * directly in the browser using our installed libraries (zero wheel reinvention).
 */
export async function createBlankOfficeDocument(
  kind: OfficeKind,
  customTitle?: string
): Promise<{
  bytes: ArrayBuffer;
  filename: string;
  mimeType: string;
}> {
  const meta = getOfficeMeta(kind);
  const baseTitle = (customTitle || '').trim();
  const filename = baseTitle
    ? baseTitle.toLowerCase().endsWith(`.${meta.defaultExt}`)
      ? baseTitle
      : `${baseTitle}.${meta.defaultExt}`
    : meta.defaultFileName;
  const mimeType = getOfficeMimeType(meta.defaultExt);

  if (kind === 'word') {
    const core = await import('@eigenpal/docx-editor-core');
    const doc = core.createDocumentWithText(baseTitle || '新建 Word 文档');
    const docxBytes: unknown = await core.createDocx(doc);
    const buf =
      docxBytes instanceof Uint8Array
        ? docxBytes.slice().buffer
        : (docxBytes as ArrayBuffer).slice(0);
    return { bytes: buf, filename, mimeType };
  }

  if (kind === 'excel') {
    const ExcelJSMod = await import('exceljs');
    const ExcelJS = (ExcelJSMod as unknown as { default?: typeof import('exceljs') }).default ?? ExcelJSMod;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'OhMyMarkdown';
    wb.created = new Date();
    const ws = wb.addWorksheet('Sheet1');
    ws.getCell('A1').value = '项目';
    ws.getCell('B1').value = '数值';
    ws.getCell('C1').value = '备注';
    ws.getRow(1).font = { bold: true };
    ws.getColumn(1).width = 18;
    ws.getColumn(2).width = 14;
    ws.getColumn(3).width = 24;
    const raw = await wb.xlsx.writeBuffer();
    const u8 = new Uint8Array(raw as ArrayBuffer);
    return { bytes: u8.slice().buffer, filename, mimeType };
  }

  // PowerPoint (.pptx)
  const pptx = await import('@office-kit/pptx');
  const pres = pptx.createPresentation();
  const layouts = pptx.getSlideLayouts(pres);
  const titleLayout =
    layouts.find((l) => /title slide/i.test(pptx.getSlideLayoutName(l) || '')) ?? layouts[0];
  const slide = pptx.addSlide(pres, { layout: titleLayout });
  try {
    pptx.setSlideTitle(slide, baseTitle || '新建演示文稿');
  } catch {
    // Fallback if layout has no title placeholder
  }
  const pptxBytes = await pptx.savePresentation(pres);
  return { bytes: pptxBytes.slice().buffer, filename, mimeType };
}
