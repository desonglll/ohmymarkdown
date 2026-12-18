import {
  invalidateDirectOssUrl,
  isOssMediaUrl,
  resolveDirectOssUrl,
} from '@/utils/mediaUpload';

export interface PptxDownloadProgress {
  loadedBytes: number;
  totalBytes: number | null;
}

export type PptxViewMode = 'slide' | 'list';

export interface PptxPreviewHandle {
  slideCount: number;
  nativeWidth: number;
  nativeHeight: number;
  renderSlide: (index: number) => void;
  destroy: () => void;
}

// Keep up to 5 recently viewed PPTX decks in memory so scrolling away/back or
// launching fullscreen presentation mode is instant (0 ms re-download).
const MAX_CACHED_DECKS = 5;
const pptxBufferCache = new Map<string, ArrayBuffer>();
const inFlightDownloads = new Map<string, Promise<ArrayBuffer>>();

function putCachedBuffer(key: string, buffer: ArrayBuffer): void {
  if (pptxBufferCache.has(key)) {
    pptxBufferCache.delete(key);
  }
  pptxBufferCache.set(key, buffer);
  while (pptxBufferCache.size > MAX_CACHED_DECKS) {
    const oldestKey = pptxBufferCache.keys().next().value;
    if (!oldestKey) break;
    pptxBufferCache.delete(oldestKey);
  }
}

export function getCachedPptxBuffer(cleanUrl: string): ArrayBuffer | null {
  const hit = pptxBufferCache.get(cleanUrl);
  if (!hit) return null;
  // Refresh LRU order
  pptxBufferCache.delete(cleanUrl);
  pptxBufferCache.set(cleanUrl, hit);
  return hit;
}

async function fetchArrayBufferWithProgress(
  fetchUrl: string,
  onProgress?: (progress: PptxDownloadProgress) => void
): Promise<ArrayBuffer> {
  const res = await fetch(fetchUrl, {
    credentials: fetchUrl.startsWith('/') ? 'same-origin' : 'omit',
  });
  if (!res.ok) {
    const err = new Error(`PPTX 请求失败 (HTTP ${res.status})`) as Error & { status?: number };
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
 * Fetches a `.pptx` file directly from Aliyun OSS (using presigned GET URL for private buckets)
 * with LRU caching, expired-signature retry, and streaming byte progress.
 */
export async function fetchPptxArrayBuffer(
  cleanUrl: string,
  onProgress?: (progress: PptxDownloadProgress) => void
): Promise<ArrayBuffer> {
  const cached = getCachedPptxBuffer(cleanUrl);
  if (cached) {
    onProgress?.({ loadedBytes: cached.byteLength, totalBytes: cached.byteLength });
    return cached;
  }

  const existing = inFlightDownloads.get(cleanUrl);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    const isOss = isOssMediaUrl(cleanUrl);
    const resolvedUrl = isOss ? await resolveDirectOssUrl(cleanUrl) : cleanUrl;

    try {
      const buf = await fetchArrayBufferWithProgress(resolvedUrl, onProgress);
      putCachedBuffer(cleanUrl, buf);
      return buf;
    } catch (err) {
      // Auto-retry once with a freshly signed OSS URL if cached signature expired (403)
      const status = (err as { status?: number })?.status;
      if (isOss && (status === 403 || status === 401)) {
        invalidateDirectOssUrl(cleanUrl);
        const freshUrl = await resolveDirectOssUrl(cleanUrl);
        if (freshUrl !== resolvedUrl) {
          const buf = await fetchArrayBufferWithProgress(freshUrl, onProgress);
          putCachedBuffer(cleanUrl, buf);
          return buf;
        }
      }
      throw err;
    } finally {
      inFlightDownloads.delete(cleanUrl);
    }
  })();

  inFlightDownloads.set(cleanUrl, promise);
  return promise;
}

/**
 * Lazily loads `pptx-preview` (isolated in its own Vite chunk) and mounts a clean
 * slide renderer inside `container` without pptx-preview's raw built-in chrome.
 */
export async function mountPptxPreviewer(
  container: HTMLElement,
  buffer: ArrayBuffer,
  options: {
    mode: PptxViewMode;
    baseWidth?: number;
    baseHeight?: number;
  }
): Promise<PptxPreviewHandle> {
  const mod = await import('pptx-preview');
  const baseWidth = options.baseWidth ?? 960;
  const baseHeight = options.baseHeight ?? 540;

  container.innerHTML = '';

  const previewer = mod.init(container, {
    width: baseWidth,
    height: options.mode === 'slide' ? baseHeight : undefined,
    mode: options.mode,
  });

  // Always clone buffer slice if needed? JSZip reads ArrayBuffer non-destructively!
  const pptx = (await previewer.load(buffer)) as unknown as {
    width?: number;
    height?: number;
    slides?: unknown[];
  };

  // Detect true native slide aspect ratio (e.g. 16:9 vs 4:3)
  let nativeWidth = baseWidth;
  let nativeHeight = baseHeight;
  if (
    typeof pptx?.width === 'number' &&
    typeof pptx?.height === 'number' &&
    pptx.width > 0 &&
    pptx.height > 0
  ) {
    const ratio = pptx.height / pptx.width;
    nativeWidth = baseWidth;
    nativeHeight = Math.max(320, Math.min(900, Math.round(baseWidth * ratio)));
  }

  // Style internal pptx-preview wrapper cleanly (no black default backdrop)
  if (previewer.wrapper) {
    previewer.wrapper.style.background = 'transparent';
    previewer.wrapper.style.width = `${nativeWidth}px`;
    if (options.mode === 'slide') {
      previewer.wrapper.style.height = `${nativeHeight}px`;
      previewer.wrapper.style.overflow = 'hidden';
    } else {
      previewer.wrapper.style.height = 'auto';
      previewer.wrapper.style.overflow = 'visible';
    }
  }

  const slideCount = Math.max(
    0,
    previewer.slideCount ?? (Array.isArray(pptx?.slides) ? pptx.slides.length : 0)
  );

  if (options.mode === 'list') {
    for (let i = 0; i < slideCount; i++) {
      previewer.htmlRender?.renderSlide(i);
    }
  } else if (slideCount > 0) {
    previewer.currentIndex = 0;
    previewer.htmlRender?.renderSlide(0);
  }

  let destroyed = false;

  return {
    slideCount,
    nativeWidth,
    nativeHeight,
    renderSlide(index: number) {
      if (destroyed || slideCount <= 0) return;
      const clamped = Math.max(0, Math.min(slideCount - 1, index));
      previewer.renderSingleSlide(clamped);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      try {
        previewer.destroy();
      } catch {
        // Ignore cleanup errors from third-party library
      }
      container.innerHTML = '';
    },
  };
}
