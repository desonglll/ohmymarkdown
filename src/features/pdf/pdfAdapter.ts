import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import {
  fetchOfficeArrayBuffer,
  triggerOfficeDownload,
  type OfficeDownloadProgress,
} from '@/features/office/officeStorage';

export type PdfDownloadProgress = OfficeDownloadProgress;

export interface PdfOutlineNode {
  title: string;
  pageNumber: number | null; // 1-based
  children: PdfOutlineNode[];
}

export interface PdfPageSearchHit {
  pageNumber: number; // 1-based
  matchCount: number;
  snippet: string;
}

type PdfJsModule = typeof import('pdfjs-dist');

let pdfjsReadyPromise: Promise<PdfJsModule> | null = null;

/**
 * Lazily loads `pdfjs-dist` (bundled in the separate `pdfjs-vendor` chunk) and
 * binds its self-hosted same-origin worker URL so PDF viewing works reliably
 * offline and in mainland China with zero CDN calls.
 */
async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfjsReadyPromise) {
    pdfjsReadyPromise = (async () => {
      const pdfjs = await import('pdfjs-dist');
      if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs-assets/pdf.worker.min.js';
      }
      return pdfjs;
    })();
  }
  return pdfjsReadyPromise;
}

/**
 * Fetches a PDF binary via our shared 2-tier cache (L1 memory LRU + L2 IndexedDB
 * `typomark-office-cache`) before hitting Aliyun OSS presigned URLs.
 * Page refreshes, fullscreen transitions, and local downloads incur 0 repeat OSS traffic.
 */
export async function fetchPdfArrayBuffer(
  cleanUrl: string,
  onProgress?: (progress: PdfDownloadProgress) => void
): Promise<ArrayBuffer> {
  return fetchOfficeArrayBuffer(cleanUrl, onProgress);
}

export async function triggerPdfDownload(cleanUrl: string, filename: string): Promise<void> {
  return triggerOfficeDownload(cleanUrl, filename || 'document.pdf');
}

export interface OpenedPdfDocument {
  doc: PDFDocumentProxy;
  destroy: () => Promise<void>;
}

/**
 * Opens a `PDFDocumentProxy` from a cached `ArrayBuffer`.
 * Always passes a cloned `Uint8Array` so PDF.js worker transfer never detaches
 * the caller's cached `ArrayBuffer`.
 */
export async function openPdfDocument(buffer: ArrayBuffer): Promise<OpenedPdfDocument> {
  const pdfjs = await loadPdfJs();
  const dataCopy = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjs.getDocument({
    data: dataCopy,
    cMapUrl: '/pdfjs-assets/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs-assets/standard_fonts/',
    wasmUrl: '/pdfjs-assets/wasm/',
  });
  const doc = await loadingTask.promise;
  return {
    doc,
    destroy: async () => {
      try {
        await doc.cleanup();
      } catch {
        // Ignore
      }
      try {
        await loadingTask.destroy();
      } catch {
        // Ignore
      }
    },
  };
}

/**
 * Renders a single PDF page onto a target `<canvas>` at Retina sharpness
 * (`devicePixelRatio` capped at 2 for crisp text and bounded GPU memory).
 * Returns the active `RenderTask` so callers can cancel superseded renders cleanly.
 */
export function renderPdfPageToCanvas(
  page: PDFPageProxy,
  canvas: HTMLCanvasElement,
  scale: number,
  rotation = 0
): { task: RenderTask; cssWidth: number; cssHeight: number } {
  const normalizedRot = ((rotation % 360) + 360) % 360;
  const viewport = page.getViewport({ scale, rotation: normalizedRot });
  const dpr =
    typeof window !== 'undefined' ? Math.min(Math.max(window.devicePixelRatio || 1, 1), 2) : 1;

  const cssWidth = Math.max(1, Math.round(viewport.width));
  const cssHeight = Math.max(1, Math.round(viewport.height));

  canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
  canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;

  const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
  const task = page.render({
    canvas,
    viewport,
    ...(transform ? { transform } : {}),
  });

  return { task, cssWidth, cssHeight };
}

/**
 * Extracts a document's hierarchical bookmark/outline tree with resolved 1-based page numbers.
 */
export async function extractPdfOutline(doc: PDFDocumentProxy): Promise<PdfOutlineNode[]> {
  try {
    const rawOutline = await doc.getOutline();
    if (!rawOutline || rawOutline.length === 0) return [];

    const resolveDestPage = async (dest: string | unknown[] | null): Promise<number | null> => {
      if (!dest) return null;
      try {
        const resolved = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
        if (!Array.isArray(resolved) || !resolved[0]) return null;
        const ref = resolved[0];
        if (typeof ref === 'number') return ref + 1;
        if (typeof ref === 'object' && ref !== null) {
          const pageIndex = await doc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
          return pageIndex + 1;
        }
      } catch {
        // Ignore broken PDF outline destinations
      }
      return null;
    };

    const mapItems = async (
      items: NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>
    ): Promise<PdfOutlineNode[]> => {
      const result: PdfOutlineNode[] = [];
      for (const item of items) {
        const pageNumber = await resolveDestPage(item.dest);
        const children = item.items?.length ? await mapItems(item.items) : [];
        result.push({
          title: (item.title || '未命名章节').trim(),
          pageNumber,
          children,
        });
      }
      return result;
    };

    return await mapItems(rawOutline);
  } catch {
    return [];
  }
}

/**
 * Extracts normalized plain text of a single PDF page (for search).
 */
export async function extractPdfPageText(doc: PDFDocumentProxy, pageNumber: number): Promise<string> {
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent();
  const parts: string[] = [];
  for (const item of content.items) {
    if ('str' in item && typeof item.str === 'string') {
      parts.push(item.str);
      if ('hasEOL' in item && item.hasEOL) {
        parts.push('\n');
      }
    }
  }
  return parts.join('').replace(/[ \t]+/g, ' ').trim();
}

/**
 * Case-insensitive full-document text search over a `PDFDocumentProxy`.
 * Supports aborting via an optional `isCancelled` predicate for snappy typing.
 */
export async function searchPdfDocument(
  doc: PDFDocumentProxy,
  query: string,
  pageTextCache: Map<number, string>,
  isCancelled?: () => boolean
): Promise<PdfPageSearchHit[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const lowerQuery = trimmed.toLowerCase();
  const hits: PdfPageSearchHit[] = [];

  for (let p = 1; p <= doc.numPages; p++) {
    if (isCancelled?.()) return [];
    let text = pageTextCache.get(p);
    if (text === undefined) {
      text = await extractPdfPageText(doc, p);
      pageTextCache.set(p, text);
    }
    const lowerText = text.toLowerCase();
    let idx = lowerText.indexOf(lowerQuery);
    if (idx === -1) continue;

    let matchCount = 0;
    let searchFrom = idx;
    while (searchFrom !== -1) {
      matchCount += 1;
      searchFrom = lowerText.indexOf(lowerQuery, searchFrom + lowerQuery.length);
    }

    const start = Math.max(0, idx - 24);
    const end = Math.min(text.length, idx + trimmed.length + 48);
    const snippet =
      (start > 0 ? '…' : '') +
      text.slice(start, end).replace(/\s+/g, ' ') +
      (end < text.length ? '…' : '');

    hits.push({
      pageNumber: p,
      matchCount,
      snippet,
    });
  }

  return hits;
}

/**
 * Triggers native browser PDF printing via a hidden iframe pointed at an object URL.
 */
export function printPdfBuffer(buffer: ArrayBuffer): void {
  const blob = new Blob([buffer.slice(0)], { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '1px';
  iframe.style.height = '1px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.src = blobUrl;

  const cleanup = () => {
    window.setTimeout(() => {
      iframe.remove();
      URL.revokeObjectURL(blobUrl);
    }, 60_000);
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
    }
    cleanup();
  };
  document.body.appendChild(iframe);
}
