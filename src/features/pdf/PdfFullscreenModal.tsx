import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  ArrowClockwise,
  CaretLeft,
  CaretRight,
  DownloadSimple,
  ListBullets,
  MagnifyingGlass,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Printer,
  Rows,
  SidebarSimple,
  SpinnerGap,
  Square,
  SquaresFour,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { formatFileSize } from '@/utils/mediaUpload';
import type { PdfFullscreenEventDetail } from './InlinePdfWidget';
import {
  extractPdfOutline,
  fetchPdfArrayBuffer,
  openPdfDocument,
  printPdfBuffer,
  renderPdfPageToCanvas,
  searchPdfDocument,
  triggerPdfDownload,
  type PdfOutlineNode,
  type PdfPageSearchHit,
} from './pdfAdapter';

export interface PdfFullscreenModalProps {
  pdf: PdfFullscreenEventDetail | null;
  onClose: () => void;
}

type SidebarTab = 'thumbs' | 'outline' | 'search';

const PdfThumbnailItem: React.FC<{
  doc: PDFDocumentProxy;
  pageNumber: number;
  active: boolean;
  onSelect: (pageNumber: number) => void;
}> = ({ doc, pageNumber, active, onSelect }) => {
  const containerRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || rendered) return;

    let cancelled = false;
    let task: RenderTask | null = null;

    const doRender = async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled || !canvasRef.current) return;
        const baseVp = page.getViewport({ scale: 1 });
        const thumbScale = 152 / Math.max(1, baseVp.width);
        const res = renderPdfPageToCanvas(page, canvasRef.current, thumbScale, 0);
        task = res.task;
        await task.promise;
        if (!cancelled) setRendered(true);
      } catch {
        // Ignore cancelled thumbnail renders
      }
    };

    if (typeof IntersectionObserver !== 'undefined') {
      const io = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            io.disconnect();
            void doRender();
          }
        },
        { rootMargin: '200px 0px' }
      );
      io.observe(el);
      return () => {
        cancelled = true;
        io.disconnect();
        try {
          task?.cancel();
        } catch {
          // Ignore
        }
      };
    }

    void doRender();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // Ignore
      }
    };
  }, [doc, pageNumber, rendered]);

  return (
    <button
      ref={containerRef}
      type="button"
      onClick={() => onSelect(pageNumber)}
      className="w-full flex flex-col items-center gap-1.5 p-2 rounded-xl transition-colors cursor-pointer"
      style={{
        backgroundColor: active ? 'rgba(220, 38, 38, 0.16)' : 'transparent',
        outline: active ? '1.5px solid rgba(239, 68, 68, 0.72)' : '1px solid transparent',
      }}
    >
      <div className="w-[152px] min-h-[196px] rounded-md overflow-hidden bg-white shadow-sm flex items-center justify-center">
        <canvas ref={canvasRef} className="block max-w-full h-auto" />
      </div>
      <span className="text-[11px] font-mono text-white/75">{pageNumber}</span>
    </button>
  );
};

const PdfOutlineList: React.FC<{
  nodes: PdfOutlineNode[];
  depth?: number;
  currentPage: number;
  onSelectPage: (pageNumber: number) => void;
}> = ({ nodes, depth = 0, currentPage, onSelectPage }) => (
  <div className="space-y-0.5">
    {nodes.map((node, idx) => {
      const isActive = node.pageNumber !== null && node.pageNumber === currentPage;
      return (
        <div key={`${depth}-${idx}-${node.title}`}>
          <button
            type="button"
            disabled={node.pageNumber === null}
            onClick={() => {
              if (node.pageNumber !== null) onSelectPage(node.pageNumber);
            }}
            className="w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-50 hover:bg-white/10"
            style={{
              paddingLeft: `${10 + depth * 12}px`,
              backgroundColor: isActive ? 'rgba(220, 38, 38, 0.22)' : undefined,
              color: isActive ? '#ffffff' : 'rgba(255,255,255,0.82)',
            }}
            title={node.title}
          >
            <span className="truncate">{node.title}</span>
            {node.pageNumber !== null ? (
              <span className="text-[10.5px] font-mono opacity-60 shrink-0">
                {node.pageNumber}
              </span>
            ) : null}
          </button>
          {node.children.length > 0 ? (
            <PdfOutlineList
              nodes={node.children}
              depth={depth + 1}
              currentPage={currentPage}
              onSelectPage={onSelectPage}
            />
          ) : null}
        </div>
      );
    })}
  </div>
);

export const PdfFullscreenModal: React.FC<PdfFullscreenModalProps> = ({ pdf, onClose }) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const singleCanvasRef = useRef<HTMLCanvasElement>(null);
  const scrollListRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const destroyPdfRef = useRef<(() => Promise<void>) | null>(null);
  const rawBufferRef = useRef<ArrayBuffer | null>(null);
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());
  const renderTaskRef = useRef<RenderTask | null>(null);
  const renderSeqRef = useRef(0);

  const [docReady, setDocReady] = useState<PDFDocumentProxy | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInputVal, setPageInputVal] = useState('1');
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [viewMode, setViewMode] = useState<'single' | 'scroll'>('single');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('thumbs');
  const [outline, setOutline] = useState<PdfOutlineNode[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<PdfPageSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [loadStatus, setLoadStatus] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  // Load PDF document
  useEffect(() => {
    if (!pdf) {
      setDocReady(null);
      setTotalPages(0);
      setOutline([]);
      setSearchHits([]);
      setSearchQuery('');
      setLoadStatus(null);
      setErrorText(null);
      rawBufferRef.current = null;
      pageTextCacheRef.current.clear();
      return;
    }

    let cancelled = false;
    setDocReady(null);
    setErrorText(null);
    setLoadStatus(`正在加载「${pdf.title}」…`);
    setZoom(1);
    setRotation(0);
    setViewMode('single');
    setSearchQuery('');
    setSearchHits([]);
    pageTextCacheRef.current.clear();

    fetchPdfArrayBuffer(pdf.url, ({ loadedBytes, totalBytes }) => {
      if (cancelled) return;
      if (totalBytes && totalBytes > 0) {
        const pct = Math.min(99, Math.round((loadedBytes / totalBytes) * 100));
        setLoadStatus(`正在加载 ${formatFileSize(loadedBytes)} / ${formatFileSize(totalBytes)} (${pct}%)`);
      } else {
        setLoadStatus(`正在加载 ${formatFileSize(loadedBytes)}…`);
      }
    })
      .then(async (buf) => {
        if (cancelled) return;
        rawBufferRef.current = buf;
        setLoadStatus('正在解析 PDF 页面…');
        const opened = await openPdfDocument(buf);
        if (cancelled) {
          void opened.destroy();
          return;
        }
        pdfDocRef.current = opened.doc;
        destroyPdfRef.current = opened.destroy;
        setDocReady(opened.doc);
        setTotalPages(opened.doc.numPages);
        const startPage = Math.max(1, Math.min(pdf.initialPage || 1, opened.doc.numPages));
        setCurrentPage(startPage);
        setPageInputVal(String(startPage));
        setLoadStatus(null);

        const extractedOutline = await extractPdfOutline(opened.doc);
        if (!cancelled) {
          setOutline(extractedOutline);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadStatus(null);
        setErrorText(err instanceof Error ? err.message : 'PDF 加载失败');
      });

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore
        }
        renderTaskRef.current = null;
      }
      if (destroyPdfRef.current) {
        void destroyPdfRef.current();
        destroyPdfRef.current = null;
      }
      pdfDocRef.current = null;
    };
  }, [pdf]);

  const computeFullscreenScale = useCallback(
    (baseWidth: number, baseHeight: number): number => {
      const box = viewportRef.current;
      const availW = Math.max(320, (box?.clientWidth || window.innerWidth) - 56);
      const availH = Math.max(320, (box?.clientHeight || window.innerHeight - 56) - 48);
      const fitW = Math.min(availW, 1080) / Math.max(1, baseWidth);
      const fitH = availH / Math.max(1, baseHeight);
      const baseFit = viewMode === 'single' ? Math.min(fitW, fitH * 1.15) : fitW;
      return Math.max(0.35, Math.min(4, baseFit * zoom));
    },
    [viewMode, zoom]
  );

  // Render active page in single-page mode
  useEffect(() => {
    if (!docReady || viewMode !== 'single' || !singleCanvasRef.current) return;
    let cancelled = false;
    const seq = ++renderSeqRef.current;

    if (renderTaskRef.current) {
      try {
        renderTaskRef.current.cancel();
      } catch {
        // Ignore
      }
      renderTaskRef.current = null;
    }

    (async () => {
      try {
        const page = await docReady.getPage(currentPage);
        if (cancelled || seq !== renderSeqRef.current || !singleCanvasRef.current) return;
        const baseVp = page.getViewport({ scale: 1, rotation });
        const scale = computeFullscreenScale(baseVp.width, baseVp.height);
        const { task } = renderPdfPageToCanvas(page, singleCanvasRef.current, scale, rotation);
        renderTaskRef.current = task;
        await task.promise;
        if (renderTaskRef.current === task) {
          renderTaskRef.current = null;
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'RenderingCancelledException') return;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [docReady, currentPage, zoom, rotation, viewMode, computeFullscreenScale]);

  // Build lazy continuous-scroll canvas list
  useEffect(() => {
    if (!docReady || viewMode !== 'scroll' || !scrollListRef.current) return;
    const listEl = scrollListRef.current;
    listEl.innerHTML = '';

    let cancelled = false;
    let io: IntersectionObserver | null = null;
    const tasks = new Map<number, RenderTask>();

    (async () => {
      const firstPage = await docReady.getPage(1);
      if (cancelled) return;
      const baseVp = firstPage.getViewport({ scale: 1, rotation });
      const initScale = computeFullscreenScale(baseVp.width, baseVp.height);
      const estW = Math.round(baseVp.width * initScale);
      const estH = Math.round(baseVp.height * initScale);

      const slots: HTMLDivElement[] = [];
      for (let p = 1; p <= docReady.numPages; p++) {
        const slot = document.createElement('div');
        slot.dataset.page = String(p);
        slot.className =
          'relative bg-white rounded-lg shadow-2xl overflow-hidden flex items-center justify-center shrink-0';
        slot.style.minWidth = `${estW}px`;
        slot.style.minHeight = `${estH}px`;

        const canvas = document.createElement('canvas');
        canvas.className = 'block';
        const pill = document.createElement('span');
        pill.className =
          'absolute right-2.5 bottom-2 px-2 py-0.5 rounded-full text-[10.5px] font-mono bg-black/55 text-white/90 pointer-events-none';
        pill.textContent = `${p} / ${docReady.numPages}`;
        slot.appendChild(canvas);
        slot.appendChild(pill);
        listEl.appendChild(slot);
        slots.push(slot);
      }

      const renderSlot = async (slot: HTMLDivElement) => {
        if (cancelled || slot.dataset.rendered === '1') return;
        const pNum = Number.parseInt(slot.dataset.page || '1', 10);
        if (tasks.has(pNum)) return;
        const canvas = slot.querySelector('canvas');
        if (!canvas) return;
        try {
          const page = await docReady.getPage(pNum);
          if (cancelled) return;
          const vp = page.getViewport({ scale: 1, rotation });
          const scale = computeFullscreenScale(vp.width, vp.height);
          const { task, cssWidth, cssHeight } = renderPdfPageToCanvas(page, canvas, scale, rotation);
          slot.style.minWidth = `${cssWidth}px`;
          slot.style.minHeight = `${cssHeight}px`;
          tasks.set(pNum, task);
          await task.promise;
          tasks.delete(pNum);
          slot.dataset.rendered = '1';
        } catch {
          tasks.delete(pNum);
        }
      };

      if (typeof IntersectionObserver !== 'undefined') {
        io = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting) {
                const slot = entry.target as HTMLDivElement;
                const pNum = Number.parseInt(slot.dataset.page || '1', 10);
                setCurrentPage(pNum);
                setPageInputVal(String(pNum));
                void renderSlot(slot);
              }
            }
          },
          { root: viewportRef.current, rootMargin: '600px 0px' }
        );
        for (const slot of slots) io.observe(slot);
      }

      const target = slots[Math.max(0, Math.min(currentPage - 1, slots.length - 1))];
      if (target) {
        void renderSlot(target);
        if (currentPage > 1) target.scrollIntoView({ block: 'start' });
      }
    })();

    return () => {
      cancelled = true;
      io?.disconnect();
      for (const task of tasks.values()) {
        try {
          task.cancel();
        } catch {
          // Ignore
        }
      }
      tasks.clear();
    };
    // Intentionally omit currentPage so scrolling doesn't rebuild the DOM list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docReady, viewMode, zoom, rotation, computeFullscreenScale]);

  // Debounced full-document text search
  useEffect(() => {
    if (!docReady) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchHits([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void searchPdfDocument(docReady, trimmed, pageTextCacheRef.current, () => cancelled).then(
        (hits) => {
          if (!cancelled) {
            setSearchHits(hits);
            setSearching(false);
          }
        }
      );
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [docReady, searchQuery]);

  const jumpToPage = useCallback(
    (targetPage: number) => {
      if (totalPages <= 0) return;
      const clamped = Math.max(1, Math.min(targetPage, totalPages));
      setCurrentPage(clamped);
      setPageInputVal(String(clamped));
      if (viewMode === 'scroll' && scrollListRef.current) {
        const slot = scrollListRef.current.querySelector<HTMLDivElement>(
          `[data-page="${clamped}"]`
        );
        slot?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [totalPages, viewMode]
  );

  // Keyboard shortcuts
  useEffect(() => {
    if (!pdf) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        e.stopPropagation();
        setSidebarOpen(true);
        setSidebarTab('search');
        requestAnimationFrame(() => searchInputRef.current?.focus());
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        jumpToPage(currentPage - 1);
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        jumpToPage(currentPage + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        jumpToPage(1);
      } else if (e.key === 'End') {
        e.preventDefault();
        jumpToPage(totalPages);
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        setZoom((z) => Math.min(2.6, Math.round((z + 0.15) * 100) / 100));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom((z) => Math.max(0.5, Math.round((z - 0.15) * 100) / 100));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoom(1);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [pdf, currentPage, totalPages, jumpToPage, onClose]);

  if (!pdf) return null;

  return (
    <div
      className="om-animate-fullscreen-enter fixed inset-0 z-[10055] flex flex-col bg-[#14171d] text-white select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`全屏阅读 ${pdf.title}`}
    >
      {/* Top Toolbar */}
      <header className="h-12 px-3 sm:px-4 flex items-center justify-between gap-2 bg-[#1c2028] border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-white/10 cursor-pointer shrink-0"
            title={sidebarOpen ? '收起侧边栏' : '展开缩略图 / 目录 / 搜索'}
          >
            <SidebarSimple size={17} weight={sidebarOpen ? 'fill' : 'regular'} />
          </button>
          <span className="px-1.5 py-0.5 rounded bg-red-600 text-[10px] font-bold tracking-wide shrink-0">
            PDF
          </span>
          <span className="text-[13px] font-semibold truncate max-w-[180px] sm:max-w-[280px]" title={pdf.title}>
            {pdf.title}
          </span>
          {pdf.sizeLabel ? (
            <span className="hidden md:inline-flex text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-white/70 shrink-0">
              {pdf.sizeLabel}
            </span>
          ) : null}
        </div>

        {/* Center Page & Zoom Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {totalPages > 0 ? (
            <div className="flex items-center gap-1 bg-white/8 rounded-lg px-1.5 py-0.5">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => jumpToPage(currentPage - 1)}
                className="w-6 h-6 rounded inline-flex items-center justify-center hover:bg-white/12 disabled:opacity-35 cursor-pointer"
                title="上一页 (←)"
              >
                <CaretLeft size={14} weight="bold" />
              </button>
              <input
                type="number"
                min={1}
                max={totalPages}
                value={pageInputVal}
                onChange={(e) => setPageInputVal(e.target.value)}
                onBlur={() => {
                  const n = Number.parseInt(pageInputVal, 10);
                  if (Number.isFinite(n)) jumpToPage(n);
                  else setPageInputVal(String(currentPage));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const n = Number.parseInt(pageInputVal, 10);
                    if (Number.isFinite(n)) jumpToPage(n);
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                className="w-11 h-6 bg-black/35 border border-white/15 rounded text-center text-[12px] font-mono text-white outline-none"
                aria-label="当前页码"
              />
              <span className="text-[12px] font-mono text-white/65 pr-1">/ {totalPages}</span>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => jumpToPage(currentPage + 1)}
                className="w-6 h-6 rounded inline-flex items-center justify-center hover:bg-white/12 disabled:opacity-35 cursor-pointer"
                title="下一页 (→)"
              >
                <CaretRight size={14} weight="bold" />
              </button>
            </div>
          ) : null}

          <div className="hidden sm:flex items-center gap-0.5 bg-white/8 rounded-lg px-1 py-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.15) * 100) / 100))}
              className="w-6 h-6 rounded inline-flex items-center justify-center hover:bg-white/12 cursor-pointer"
              title="缩小 (-)"
            >
              <MagnifyingGlassMinus size={14} />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="px-1.5 h-6 rounded text-[11.5px] font-mono hover:bg-white/12 cursor-pointer"
              title="重置为适合视口 (0)"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.6, Math.round((z + 0.15) * 100) / 100))}
              className="w-6 h-6 rounded inline-flex items-center justify-center hover:bg-white/12 cursor-pointer"
              title="放大 (+)"
            >
              <MagnifyingGlassPlus size={14} />
            </button>
          </div>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            className="hidden md:inline-flex w-8 h-8 rounded-lg items-center justify-center hover:bg-white/10 cursor-pointer"
            title="旋转 90°"
          >
            <ArrowClockwise size={16} />
          </button>
          <button
            type="button"
            onClick={() => setViewMode((m) => (m === 'single' ? 'scroll' : 'single'))}
            className="hidden sm:inline-flex h-8 px-2.5 rounded-lg text-[12px] items-center gap-1.5 bg-white/8 hover:bg-white/14 cursor-pointer"
            title="切换单页 / 连续滚动"
          >
            {viewMode === 'single' ? <Rows size={14} /> : <Square size={14} />}
            <span className="hidden lg:inline">{viewMode === 'single' ? '连续滚动' : '单页模式'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSidebarOpen(true);
              setSidebarTab('search');
              requestAnimationFrame(() => searchInputRef.current?.focus());
            }}
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-white/10 cursor-pointer"
            title="全文搜索 (⌘F)"
          >
            <MagnifyingGlass size={16} />
          </button>
          <button
            type="button"
            disabled={!rawBufferRef.current}
            onClick={() => {
              if (rawBufferRef.current) printPdfBuffer(rawBufferRef.current);
            }}
            className="hidden sm:inline-flex w-8 h-8 rounded-lg items-center justify-center hover:bg-white/10 disabled:opacity-40 cursor-pointer"
            title="打印 PDF"
          >
            <Printer size={16} />
          </button>
          <button
            type="button"
            onClick={() => void triggerPdfDownload(pdf.url, pdf.title)}
            className="h-8 px-2.5 rounded-lg text-[12px] inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/16 cursor-pointer"
            title="下载原文件（优先读取本地缓存）"
          >
            <DownloadSimple size={14} weight="bold" />
            <span className="hidden md:inline">下载</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center bg-white/10 hover:bg-white/20 cursor-pointer"
            title="关闭全屏 (Esc)"
          >
            <X size={16} weight="bold" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Collapsible Left Sidebar */}
        {sidebarOpen && docReady ? (
          <aside className="w-[232px] bg-[#191d24] border-r border-white/10 flex flex-col shrink-0">
            <div className="p-2 flex items-center gap-1 border-b border-white/10">
              <button
                type="button"
                onClick={() => setSidebarTab('thumbs')}
                className="flex-1 h-7 rounded-md text-[11.5px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                style={{
                  backgroundColor: sidebarTab === 'thumbs' ? 'rgba(255,255,255,0.14)' : 'transparent',
                  color: sidebarTab === 'thumbs' ? '#ffffff' : 'rgba(255,255,255,0.65)',
                }}
              >
                <SquaresFour size={13} />
                缩略图
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('outline')}
                className="flex-1 h-7 rounded-md text-[11.5px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                style={{
                  backgroundColor: sidebarTab === 'outline' ? 'rgba(255,255,255,0.14)' : 'transparent',
                  color: sidebarTab === 'outline' ? '#ffffff' : 'rgba(255,255,255,0.65)',
                }}
              >
                <ListBullets size={13} />
                目录
              </button>
              <button
                type="button"
                onClick={() => {
                  setSidebarTab('search');
                  requestAnimationFrame(() => searchInputRef.current?.focus());
                }}
                className="flex-1 h-7 rounded-md text-[11.5px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                style={{
                  backgroundColor: sidebarTab === 'search' ? 'rgba(255,255,255,0.14)' : 'transparent',
                  color: sidebarTab === 'search' ? '#ffffff' : 'rgba(255,255,255,0.65)',
                }}
              >
                <MagnifyingGlass size={13} />
                搜索
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-2">
              {sidebarTab === 'thumbs' ? (
                <div className="space-y-2">
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                    <PdfThumbnailItem
                      key={pageNum}
                      doc={docReady}
                      pageNumber={pageNum}
                      active={pageNum === currentPage}
                      onSelect={jumpToPage}
                    />
                  ))}
                </div>
              ) : sidebarTab === 'outline' ? (
                outline.length > 0 ? (
                  <PdfOutlineList
                    nodes={outline}
                    currentPage={currentPage}
                    onSelectPage={jumpToPage}
                  />
                ) : (
                  <div className="px-3 py-8 text-center text-[12px] text-white/50 leading-relaxed">
                    该 PDF 未内嵌书签目录，可切换「缩略图」或「搜索」快速定位页面。
                  </div>
                )
              ) : (
                <div className="flex flex-col gap-2">
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="输入关键词搜索 PDF 全文…"
                    className="w-full h-8 px-2.5 rounded-lg bg-black/35 border border-white/15 text-[12px] text-white placeholder:text-white/40 outline-none focus:border-red-500/70"
                  />
                  {searching ? (
                    <div className="py-4 flex items-center justify-center gap-2 text-[12px] text-white/60">
                      <SpinnerGap size={14} className="animate-spin" />
                      正在检索…
                    </div>
                  ) : searchQuery.trim() ? (
                    searchHits.length > 0 ? (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-white/50 px-1">
                          共 {searchHits.length} 页匹配
                        </div>
                        {searchHits.map((hit) => (
                          <button
                            key={hit.pageNumber}
                            type="button"
                            onClick={() => jumpToPage(hit.pageNumber)}
                            className="w-full text-left p-2 rounded-lg bg-white/5 hover:bg-white/12 transition-colors cursor-pointer"
                            style={{
                              outline:
                                hit.pageNumber === currentPage
                                  ? '1px solid rgba(239, 68, 68, 0.7)'
                                  : undefined,
                            }}
                          >
                            <div className="flex items-center justify-between text-[11px] mb-1">
                              <span className="font-semibold text-red-400">第 {hit.pageNumber} 页</span>
                              <span className="text-white/45">{hit.matchCount} 处</span>
                            </div>
                            <div className="text-[11.5px] text-white/75 line-clamp-3 leading-snug break-words">
                              {hit.snippet}
                            </div>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="py-6 text-center text-[12px] text-white/50">
                        未找到匹配内容
                      </div>
                    )
                  ) : (
                    <div className="py-6 text-center text-[12px] text-white/45">
                      支持检索所有页面正文并点击跳转
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        ) : null}

        {/* Viewport */}
        <div
          ref={viewportRef}
          className="flex-1 min-w-0 min-h-0 overflow-auto relative flex flex-col items-center p-5 sm:p-7"
        >
          {loadStatus ? (
            <div className="my-auto flex flex-col items-center gap-3 text-sm text-white/70">
              <SpinnerGap size={28} className="animate-spin text-red-500" />
              <div>{loadStatus}</div>
            </div>
          ) : errorText ? (
            <div className="my-auto flex flex-col items-center gap-3 text-center max-w-md">
              <WarningCircle size={34} weight="duotone" className="text-red-400" />
              <div className="text-sm text-red-300">{errorText}</div>
              <button
                type="button"
                onClick={() => void triggerPdfDownload(pdf.url, pdf.title)}
                className="h-8 px-4 rounded-lg text-xs font-medium bg-white/12 hover:bg-white/20 cursor-pointer"
              >
                下载原文件本地查看
              </button>
            </div>
          ) : viewMode === 'single' ? (
            <div className="my-auto relative flex items-center justify-center">
              <canvas
                ref={singleCanvasRef}
                className="block rounded-lg bg-white shadow-2xl"
              />
            </div>
          ) : (
            <div ref={scrollListRef} className="flex flex-col items-center gap-5 pb-10" />
          )}
        </div>
      </div>
    </div>
  );
};
