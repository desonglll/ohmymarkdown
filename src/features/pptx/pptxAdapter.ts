import {
  fetchOfficeArrayBuffer,
  getCachedOfficeBuffer,
  type OfficeDownloadProgress,
} from '@/features/office/officeStorage';

export type PptxDownloadProgress = OfficeDownloadProgress;

export type PptxViewMode = 'slide' | 'list';

export interface PptxPreviewHandle {
  slideCount: number;
  nativeWidth: number;
  nativeHeight: number;
  renderSlide: (index: number) => void;
  destroy: () => void;
}

export function getCachedPptxBuffer(cleanUrl: string): ArrayBuffer | null {
  return getCachedOfficeBuffer(cleanUrl);
}

/**
 * Fetches a `.pptx` file directly from Aliyun OSS (using presigned GET URL for private buckets)
 * with unified LRU caching, expired-signature retry, and streaming byte progress.
 */
export async function fetchPptxArrayBuffer(
  cleanUrl: string,
  onProgress?: (progress: PptxDownloadProgress) => void
): Promise<ArrayBuffer> {
  return fetchOfficeArrayBuffer(cleanUrl, onProgress);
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
