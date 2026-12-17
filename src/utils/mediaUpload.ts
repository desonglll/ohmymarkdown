import { stripImageWidthHash } from './imageSize';

export const TARGET_IMAGE_MAX_BYTES = 200 * 1024; // 200 KB target
const DEFAULT_MAX_DIMENSION = 1920;
const MIN_DIMENSION = 560;

export interface CompressedMediaResult {
  blob: Blob;
  filename: string;
  contentType: string;
  originalBytes: number;
  compressedBytes: number;
  wasCompressed: boolean;
}

export interface DirectUploadResult {
  url: string;
  filename: string;
  contentType: string;
  isImage: boolean;
  originalBytes: number;
  uploadedBytes: number;
  wasCompressed: boolean;
  directOss: boolean;
}

interface PresignPutResponse {
  directUpload: boolean;
  fallbackEndpoint?: string;
  method?: 'PUT';
  bucket?: string;
  key?: string;
  uploadUrl?: string;
  publicUrl?: string;
  readUrl?: string;
  publicRead?: boolean;
  headers?: Record<string, string>;
  expiresAt?: number;
  error?: string;
}

interface CachedSignedUrl {
  signedUrl: string;
  expiresAt: number;
}

const signedReadCache = new Map<string, CachedSignedUrl>();
const inFlightReadRequests = new Map<string, Promise<string>>();

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Checks whether a URL points to an Aliyun OSS media bucket object uploaded by TypoMark
 * (canonical URL without an active query signature).
 */
export function isOssMediaUrl(rawUrl: string): boolean {
  const canonical = stripImageWidthHash(rawUrl);
  if (!canonical || !canonical.startsWith('https://')) return false;
  try {
    const parsed = new URL(canonical);
    return (
      /\.oss-[a-z0-9-]+\.aliyuncs\.com$/i.test(parsed.hostname) &&
      parsed.pathname.startsWith('/uploads/')
    );
  } catch {
    return false;
  }
}

export function cacheDirectReadUrl(canonicalUrl: string, signedUrl: string, expiresAt?: number): void {
  const cleanKey = stripImageWidthHash(canonicalUrl);
  if (!cleanKey || !signedUrl) return;
  signedReadCache.set(cleanKey, {
    signedUrl,
    expiresAt: expiresAt ?? Date.now() + 55 * 60 * 1000,
  });
}

/**
 * Synchronously returns a still-valid cached presigned GET URL for an OSS media URL,
 * or `null` if not cached or close to expiry.
 */
export function getCachedDirectOssUrl(rawUrl: string): string | null {
  const cleanUrl = stripImageWidthHash(rawUrl);
  if (!isOssMediaUrl(cleanUrl)) return null;
  if (cleanUrl.includes('Signature=')) return cleanUrl;
  const cached = signedReadCache.get(cleanUrl);
  if (cached && cached.expiresAt - 120_000 > Date.now()) {
    return cached.signedUrl;
  }
  return null;
}

/**
 * Invalidates any cached presigned GET URL for `rawUrl` (e.g. after an image 403/load error
 * caused by an expired signature after laptop sleep).
 */
export function invalidateDirectOssUrl(rawUrl: string): void {
  signedReadCache.delete(stripImageWidthHash(rawUrl));
}

/**
 * Resolves a canonical OSS media URL (`https://<media-bucket>.oss-*.aliyuncs.com/uploads/...`)
 * to a direct browser-fetchable OSS URL (presigned GET when bucket is private, or direct URL
 * when public-read). Zero image/file bytes pass through the backend!
 */
export async function resolveDirectOssUrl(rawUrl: string): Promise<string> {
  const cleanUrl = stripImageWidthHash(rawUrl);
  if (!isOssMediaUrl(cleanUrl)) return rawUrl;

  // Already signed
  if (cleanUrl.includes('Signature=')) return cleanUrl;

  const cachedUrl = getCachedDirectOssUrl(cleanUrl);
  if (cachedUrl) return cachedUrl;

  const existing = inFlightReadRequests.get(cleanUrl);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const res = await fetch('/api/v1/media/presign-read', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleanUrl }),
      });
      if (!res.ok) return cleanUrl;
      const data = (await res.json()) as {
        signedUrl?: string | null;
        expiresAt?: number | null;
      };
      if (data.signedUrl) {
        signedReadCache.set(cleanUrl, {
          signedUrl: data.signedUrl,
          expiresAt: data.expiresAt ?? Date.now() + 55 * 60 * 1000,
        });
        return data.signedUrl;
      }
      return cleanUrl;
    } catch {
      return cleanUrl;
    } finally {
      inFlightReadRequests.delete(cleanUrl);
    }
  })();

  inFlightReadRequests.set(cleanUrl, promise);
  return promise;
}

/**
 * Batch-resolves multiple canonical OSS media URLs in a single `/api/v1/media/presign-read`
 * round-trip (up to 50 per request), reusing any still-valid entries from `signedReadCache`.
 */
export async function resolveDirectOssUrlsBatch(rawUrls: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const toFetch: string[] = [];

  for (const raw of rawUrls) {
    if (!isOssMediaUrl(raw) || raw.includes('Signature=')) {
      result.set(raw, raw);
      continue;
    }
    const cached = getCachedDirectOssUrl(raw);
    if (cached) {
      result.set(raw, cached);
      continue;
    }
    if (!toFetch.includes(raw)) {
      toFetch.push(raw);
    }
  }

  if (toFetch.length === 0 || typeof fetch !== 'function') {
    return result;
  }

  for (let i = 0; i < toFetch.length; i += 50) {
    const chunk = toFetch.slice(i, i + 50);
    try {
      const res = await fetch('/api/v1/media/presign-read', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: chunk }),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        urls?: Record<string, { signedUrl?: string; expiresAt?: number }>;
      };
      if (data.urls) {
        for (const [orig, entry] of Object.entries(data.urls)) {
          if (entry?.signedUrl) {
            signedReadCache.set(orig, {
              signedUrl: entry.signedUrl,
              expiresAt: entry.expiresAt ?? Date.now() + 55 * 60 * 1000,
            });
            result.set(orig, entry.signedUrl);
          }
        }
      }
    } catch {
      // Leave unresolved URLs as-is gracefully
    }
  }

  return result;
}

const HTML_OSS_ATTR_RE =
  /\b(src|href|poster)=(["'])(https:\/\/[a-z0-9.-]+\.oss-[a-z0-9-]+\.aliyuncs\.com\/uploads\/[^"'<>]+)\2/gi;

/**
 * Rewrites unsigned private OSS media URLs inside rendered HTML (`src`/`href`/`poster`)
 * into short-lived presigned GET URLs so HTML export, Print/PDF, and PPT slides display images.
 */
export async function resolveDirectOssUrlsInHtml(html: string): Promise<string> {
  if (!html || !html.includes('.aliyuncs.com/uploads/')) return html;

  const found = new Set<string>();
  HTML_OSS_ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HTML_OSS_ATTR_RE.exec(html)) !== null) {
    const rawAttrUrl = match[3].replace(/&amp;/g, '&');
    if (isOssMediaUrl(rawAttrUrl) && !rawAttrUrl.includes('Signature=')) {
      found.add(rawAttrUrl);
    }
  }

  if (found.size === 0) return html;
  const resolvedMap = await resolveDirectOssUrlsBatch(Array.from(found));
  if (resolvedMap.size === 0) return html;

  return html.replace(HTML_OSS_ATTR_RE, (full, attr: string, quote: string, rawUrl: string) => {
    const decoded = rawUrl.replace(/&amp;/g, '&');
    const signed = resolvedMap.get(decoded);
    if (!signed || signed === decoded) return full;
    const escaped = signed.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return `${attr}=${quote}${escaped}${quote}`;
  });
}

function replaceExtension(filename: string, newExt: string): string {
  const clean = filename.trim() || 'image';
  const stripped = clean.replace(/\.[^./\\]+$/, '');
  return `${stripped || 'image'}.${newExt}`;
}

async function decodeImageElement(
  blob: Blob
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      return {
        width: bmp.width,
        height: bmp.height,
        draw: (ctx, w, h) => ctx.drawImage(bmp, 0, 0, w, h),
        cleanup: () => bmp.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to decode image for compression'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((result) => resolve(result), mimeType, quality);
  });
}

/**
 * Compresses raster images in the browser to stay within ~200 KB (default)
 * using WebP (with JPEG fallback) + adaptive quality and gentle downscaling.
 * Leaves SVG, GIF animations, and already-small (<= 200 KB) images lossless.
 */
export async function compressImageToTarget(
  file: File | Blob,
  rawFilename?: string,
  options: { maxBytes?: number; maxDimension?: number } = {}
): Promise<CompressedMediaResult> {
  const maxBytes = options.maxBytes ?? TARGET_IMAGE_MAX_BYTES;
  const maxDim = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const originalBytes = file.size;
  const mime = (file.type || 'image/png').split(';')[0].trim().toLowerCase();
  const filename = rawFilename || (file instanceof File ? file.name : 'image.png');

  // Preserve vector SVG and animated GIF untouched
  if (mime === 'image/svg+xml' || mime === 'image/gif') {
    return {
      blob: file,
      filename,
      contentType: mime,
      originalBytes,
      compressedBytes: originalBytes,
      wasCompressed: false,
    };
  }

  // Already <= 200 KB and web-native format: skip lossy re-encoding
  if (
    originalBytes <= maxBytes &&
    (mime === 'image/webp' || mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/avif')
  ) {
    return {
      blob: file,
      filename,
      contentType: mime,
      originalBytes,
      compressedBytes: originalBytes,
      wasCompressed: false,
    };
  }

  // Non-browser environment (e.g. unit test without DOM canvas)
  if (typeof document === 'undefined') {
    return {
      blob: file,
      filename,
      contentType: mime,
      originalBytes,
      compressedBytes: originalBytes,
      wasCompressed: false,
    };
  }

  let decoded: Awaited<ReturnType<typeof decodeImageElement>>;
  try {
    decoded = await decodeImageElement(file);
  } catch {
    return {
      blob: file,
      filename,
      contentType: mime,
      originalBytes,
      compressedBytes: originalBytes,
      wasCompressed: false,
    };
  }

  try {
    let width = decoded.width;
    let height = decoded.height;
    if (width <= 0 || height <= 0) {
      return {
        blob: file,
        filename,
        contentType: mime,
        originalBytes,
        compressedBytes: originalBytes,
        wasCompressed: false,
      };
    }

    // Clamp initial dimension to maxDim
    if (Math.max(width, height) > maxDim) {
      const ratio = maxDim / Math.max(width, height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        blob: file,
        filename,
        contentType: mime,
        originalBytes,
        compressedBytes: originalBytes,
        wasCompressed: false,
      };
    }

    // Detect WebP encoding support cleanly
    canvas.width = 2;
    canvas.height = 2;
    const probeWebp = await canvasToBlob(canvas, 'image/webp', 0.8);
    const targetMime =
      probeWebp && probeWebp.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const targetExt = targetMime === 'image/webp' ? 'webp' : 'jpg';

    let bestBlob: Blob = file;
    const qualitySteps = [0.84, 0.72, 0.6, 0.48, 0.36, 0.26];

    for (let scalePass = 0; scalePass < 4; scalePass++) {
      canvas.width = width;
      canvas.height = height;
      ctx.clearRect(0, 0, width, height);
      if (targetMime === 'image/jpeg') {
        // Fill white background for JPEG so transparent PNGs don't turn black
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      decoded.draw(ctx, width, height);

      for (const q of qualitySteps) {
        const candidate = await canvasToBlob(canvas, targetMime, q);
        if (!candidate) continue;
        if (candidate.size < bestBlob.size || bestBlob === file) {
          bestBlob = candidate;
        }
        if (candidate.size <= maxBytes) {
          return {
            blob: candidate,
            filename: replaceExtension(filename, targetExt),
            contentType: targetMime,
            originalBytes,
            compressedBytes: candidate.size,
            wasCompressed: true,
          };
        }
      }

      // Still > 200KB: gently scale down dimensions for the next pass
      if (Math.max(width, height) <= MIN_DIMENSION) break;
      width = Math.max(Math.round(width * 0.78), Math.min(width, MIN_DIMENSION));
      height = Math.max(Math.round(height * 0.78), Math.min(height, MIN_DIMENSION));
    }

    // Return smallest achieved blob (or original if re-encoding somehow wasn't smaller)
    if (bestBlob !== file && bestBlob.size < originalBytes) {
      return {
        blob: bestBlob,
        filename: replaceExtension(filename, targetExt),
        contentType: targetMime,
        originalBytes,
        compressedBytes: bestBlob.size,
        wasCompressed: true,
      };
    }

    return {
      blob: file,
      filename,
      contentType: mime,
      originalBytes,
      compressedBytes: originalBytes,
      wasCompressed: false,
    };
  } finally {
    decoded.cleanup();
  }
}

async function computeSha256Hex(blob: Blob): Promise<string | undefined> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
    const buf = await blob.arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return undefined;
  }
}

/**
 * Full direct-to-OSS media upload pipeline:
 * 1. If image: compresses automatically in the browser toward <= 200 KB.
 * 2. Requests a short-lived presigned PUT URL from `/api/v1/media/presign`.
 * 3. Uploads directly from the browser to the dedicated Aliyun OSS media bucket (zero backend proxy).
 * 4. Returns the canonical OSS URL for embedding in Markdown.
 */
export async function uploadMediaDirectToOss(
  file: File | Blob,
  rawFilename?: string,
  fallbackUpload?: (blob: File | Blob, name?: string) => Promise<string>
): Promise<DirectUploadResult> {
  const initialName = rawFilename || (file instanceof File ? file.name : 'attachment');
  const initialMime = (file.type || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  const isImage = initialMime.startsWith('image/');

  let uploadBlob: Blob = file;
  let finalName = initialName;
  let finalMime = initialMime;
  let originalBytes = file.size;
  let wasCompressed = false;

  if (isImage) {
    const compressed = await compressImageToTarget(file, initialName, {
      maxBytes: TARGET_IMAGE_MAX_BYTES,
    });
    uploadBlob = compressed.blob;
    finalName = compressed.filename;
    finalMime = compressed.contentType;
    originalBytes = compressed.originalBytes;
    wasCompressed = compressed.wasCompressed;
  }

  const sha256 = await computeSha256Hex(uploadBlob);

  // Ask backend ONLY for a tiny JSON presigned PUT URL (zero binary traffic through backend!)
  const presignRes = await fetch('/api/v1/media/presign', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: finalName,
      contentType: finalMime,
      size: uploadBlob.size,
      sha256,
    }),
  });

  if (!presignRes.ok) {
    const errBody = (await presignRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Failed to obtain OSS upload URL (HTTP ${presignRes.status})`);
  }

  const presign = (await presignRes.json()) as PresignPutResponse;

  if (presign.directUpload && presign.uploadUrl && presign.publicUrl) {
    const putRes = await fetch(presign.uploadUrl, {
      method: presign.method || 'PUT',
      headers: presign.headers ?? { 'Content-Type': finalMime },
      body: uploadBlob,
    });
    if (!putRes.ok) {
      throw new Error(`Direct OSS upload failed (HTTP ${putRes.status})`);
    }

    // Cache the immediate readUrl so freshly uploaded images render with 0 extra round-trips
    if (presign.readUrl) {
      cacheDirectReadUrl(presign.publicUrl, presign.readUrl, Date.now() + 55 * 60 * 1000);
    }

    return {
      url: presign.publicUrl,
      filename: finalName,
      contentType: finalMime,
      isImage,
      originalBytes,
      uploadedBytes: uploadBlob.size,
      wasCompressed,
      directOss: true,
    };
  }

  // Graceful fallback for local/offline dev environments without cloud OSS credentials
  if (fallbackUpload) {
    const url = await fallbackUpload(uploadBlob, finalName);
    return {
      url,
      filename: finalName,
      contentType: finalMime,
      isImage,
      originalBytes,
      uploadedBytes: uploadBlob.size,
      wasCompressed,
      directOss: false,
    };
  }

  throw new Error('Media OSS bucket is not configured');
}
