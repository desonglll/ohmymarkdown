import { StateEffect, StateField } from '@codemirror/state';
import { EditorView, WidgetType } from '@codemirror/view';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { formatFileSize } from '@/utils/mediaUpload';
import { computeMovedLineDocument } from '@/utils/imageSize';
import { findNotesCommentRange } from '@/editor/notes/noteStore';
import {
  fetchPdfArrayBuffer,
  openPdfDocument,
  renderPdfPageToCanvas,
  triggerPdfDownload,
} from './pdfAdapter';

export const PDF_FULLSCREEN_EVENT = 'typomark:pdf-fullscreen';

export interface PdfFullscreenEventDetail {
  url: string;
  title: string;
  sizeLabel: string | null;
  initialPage: number; // 1-based
}

export const setRawPdfEditLineEffect = StateEffect.define<number | null>();

export const rawPdfEditLineField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setRawPdfEditLineEffect)) {
        return effect.value;
      }
    }
    if (value === null) return null;
    if (tr.selection) {
      const selLine = tr.state.doc.lineAt(tr.selection.main.head).number;
      if (selLine !== value) return null;
    }
    return value <= tr.state.doc.lines ? value : null;
  },
});

interface PdfCardController {
  view: EditorView;
  cleanUrl: string;
  displayName: string;
  sizeLabel: string | null;
  initialPage: number;
  destroy: () => void;
}

const pdfControllers = new WeakMap<HTMLElement, PdfCardController>();

export class InlinePdfBlockWidget extends WidgetType {
  constructor(
    private readonly displayName: string,
    private readonly sizeLabel: string | null,
    private readonly cleanUrl: string,
    private readonly initialPage: number,
    private readonly from: number
  ) {
    super();
  }

  eq(other: InlinePdfBlockWidget): boolean {
    return (
      other.displayName === this.displayName &&
      other.sizeLabel === this.sizeLabel &&
      other.cleanUrl === this.cleanUrl &&
      other.initialPage === this.initialPage
    );
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const ctrl = pdfControllers.get(dom);
    if (!ctrl || ctrl.cleanUrl !== this.cleanUrl) {
      return false;
    }
    ctrl.view = view;
    return true;
  }

  private resolveCurrentLine(view: EditorView, dom: HTMLElement, cleanUrl: string) {
    try {
      const pos = view.posAtDOM(dom);
      const line = view.state.doc.lineAt(Math.max(0, Math.min(pos, view.state.doc.length)));
      if (line.text.includes(cleanUrl)) return line;
    } catch {
      // Fallback below
    }
    const safePos = Math.max(0, Math.min(this.from, view.state.doc.length));
    const atFrom = view.state.doc.lineAt(safePos);
    if (atFrom.text.includes(cleanUrl)) return atFrom;

    const doc = view.state.doc;
    for (let ln = 1; ln <= doc.lines; ln++) {
      const line = doc.line(ln);
      if (line.text.includes(cleanUrl)) return line;
    }
    return atFrom;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-md-pdf-widget';
    wrap.contentEditable = 'false';
    wrap.tabIndex = 0;

    const card = document.createElement('div');
    card.className = 'cm-md-pdf-card';
    wrap.appendChild(card);

    let disposed = false;
    let loading = false;
    let loaded = false;
    let pdfDoc: PDFDocumentProxy | null = null;
    let destroyPdfDoc: (() => Promise<void>) | null = null;
    let totalPages = 0;
    let currentPage = Math.max(1, this.initialPage);
    let viewMode: 'single' | 'scroll' = 'single';
    let zoomFactor = 1; // multiplier on top of fit-width
    let rotation = 0;
    let activeRenderTask: RenderTask | null = null;
    let renderToken = 0;
    let io: IntersectionObserver | null = null;
    let scrollPageIo: IntersectionObserver | null = null;
    let ro: ResizeObserver | null = null;
    const scrollRenderTasks = new Map<number, RenderTask>();

    const cancelAllScrollTasks = () => {
      for (const task of scrollRenderTasks.values()) {
        try {
          task.cancel();
        } catch {
          // Ignore
        }
      }
      scrollRenderTasks.clear();
      scrollPageIo?.disconnect();
      scrollPageIo = null;
    };

    const ctrl: PdfCardController = {
      view,
      cleanUrl: this.cleanUrl,
      displayName: this.displayName,
      sizeLabel: this.sizeLabel,
      initialPage: this.initialPage,
      destroy: () => {
        disposed = true;
        io?.disconnect();
        io = null;
        ro?.disconnect();
        ro = null;
        cancelAllScrollTasks();
        if (activeRenderTask) {
          try {
            activeRenderTask.cancel();
          } catch {
            // Ignore
          }
          activeRenderTask = null;
        }
        if (destroyPdfDoc) {
          void destroyPdfDoc();
          destroyPdfDoc = null;
        }
        pdfDoc = null;
      },
    };

    // -----------------------------------------------------------------------
    // 1. Editorial Header
    // -----------------------------------------------------------------------
    const header = document.createElement('div');
    header.className = 'cm-md-pptx-header';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'cm-md-pptx-header-left';
    leftGroup.title = '按住上下拖动，调整 PDF 文档在正文中的位置';

    const dragHandle = document.createElement('span');
    dragHandle.className = 'cm-md-pptx-drag-handle';
    dragHandle.setAttribute('aria-label', '拖动调整 PDF 位置');
    dragHandle.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
      '<circle cx="5.5" cy="3.5" r="1.25"/><circle cx="10.5" cy="3.5" r="1.25"/>' +
      '<circle cx="5.5" cy="8" r="1.25"/><circle cx="10.5" cy="8" r="1.25"/>' +
      '<circle cx="5.5" cy="12.5" r="1.25"/><circle cx="10.5" cy="12.5" r="1.25"/>' +
      '</svg>';

    const iconBadge = document.createElement('span');
    iconBadge.className = 'cm-md-pdf-icon';
    iconBadge.textContent = 'PDF';
    iconBadge.setAttribute('aria-hidden', 'true');

    const titleEl = document.createElement('span');
    titleEl.className = 'cm-md-pptx-title';
    titleEl.textContent = this.displayName;
    titleEl.title = this.displayName;

    leftGroup.appendChild(dragHandle);
    leftGroup.appendChild(iconBadge);
    leftGroup.appendChild(titleEl);

    if (this.sizeLabel) {
      const sizeBadge = document.createElement('span');
      sizeBadge.className = 'cm-md-pptx-badge';
      sizeBadge.textContent = this.sizeLabel;
      leftGroup.appendChild(sizeBadge);
    }

    const pageCountBadge = document.createElement('span');
    pageCountBadge.className = 'cm-md-pptx-badge cm-md-pptx-badge-count';
    pageCountBadge.style.display = 'none';
    leftGroup.appendChild(pageCountBadge);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'cm-md-pptx-header-right';

    const zoomOutBtn = document.createElement('button');
    zoomOutBtn.type = 'button';
    zoomOutBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle cm-md-pdf-zoom-btn';
    zoomOutBtn.textContent = '−';
    zoomOutBtn.title = '缩小';
    zoomOutBtn.style.display = 'none';

    const zoomLabelBtn = document.createElement('button');
    zoomLabelBtn.type = 'button';
    zoomLabelBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle cm-md-pdf-zoom-label';
    zoomLabelBtn.textContent = '100%';
    zoomLabelBtn.title = '重置为适合宽度';
    zoomLabelBtn.style.display = 'none';

    const zoomInBtn = document.createElement('button');
    zoomInBtn.type = 'button';
    zoomInBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle cm-md-pdf-zoom-btn';
    zoomInBtn.textContent = '+';
    zoomInBtn.title = '放大';
    zoomInBtn.style.display = 'none';

    const rotateBtn = document.createElement('button');
    rotateBtn.type = 'button';
    rotateBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    rotateBtn.textContent = '旋转';
    rotateBtn.title = '顺时针旋转 90°';
    rotateBtn.style.display = 'none';

    const modeBtn = document.createElement('button');
    modeBtn.type = 'button';
    modeBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    modeBtn.textContent = '连续滚动';
    modeBtn.title = '切换单页翻页 / 纵向连续滚动模式';
    modeBtn.style.display = 'none';

    const sourceBtn = document.createElement('button');
    sourceBtn.type = 'button';
    sourceBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    sourceBtn.textContent = '源码';
    sourceBtn.title = '编辑原始 Markdown 附件链接';

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    downloadBtn.textContent = '下载';
    downloadBtn.title = '下载原始 PDF 文件（优先本地缓存）';

    const fullscreenBtn = document.createElement('button');
    fullscreenBtn.type = 'button';
    fullscreenBtn.className = 'cm-md-pptx-btn cm-md-pdf-btn-primary';
    fullscreenBtn.textContent = '全屏阅读';
    fullscreenBtn.title = '打开全屏 PDF 阅读器（支持缩略图、目录、全文搜索与打印）';

    rightGroup.appendChild(zoomOutBtn);
    rightGroup.appendChild(zoomLabelBtn);
    rightGroup.appendChild(zoomInBtn);
    rightGroup.appendChild(rotateBtn);
    rightGroup.appendChild(modeBtn);
    rightGroup.appendChild(sourceBtn);
    rightGroup.appendChild(downloadBtn);
    rightGroup.appendChild(fullscreenBtn);

    header.appendChild(leftGroup);
    header.appendChild(rightGroup);
    card.appendChild(header);

    // -----------------------------------------------------------------------
    // 2. Stage (Single-Page Canvas + Continuous Lazy-Scroll Container)
    // -----------------------------------------------------------------------
    const stage = document.createElement('div');
    stage.className = 'cm-md-pdf-stage';
    card.appendChild(stage);

    const singleCanvasWrap = document.createElement('div');
    singleCanvasWrap.className = 'cm-md-pdf-single-wrap';
    const singleCanvas = document.createElement('canvas');
    singleCanvas.className = 'cm-md-pdf-canvas';
    singleCanvasWrap.appendChild(singleCanvas);
    stage.appendChild(singleCanvasWrap);

    const scrollList = document.createElement('div');
    scrollList.className = 'cm-md-pdf-scroll-list';
    scrollList.style.display = 'none';
    stage.appendChild(scrollList);

    const prevArrow = document.createElement('button');
    prevArrow.type = 'button';
    prevArrow.className = 'cm-md-pptx-nav-arrow cm-md-pptx-nav-prev';
    prevArrow.setAttribute('aria-label', '上一页');
    prevArrow.innerHTML = '‹';
    prevArrow.style.display = 'none';

    const nextArrow = document.createElement('button');
    nextArrow.type = 'button';
    nextArrow.className = 'cm-md-pptx-nav-arrow cm-md-pptx-nav-next';
    nextArrow.setAttribute('aria-label', '下一页');
    nextArrow.innerHTML = '›';
    nextArrow.style.display = 'none';

    stage.appendChild(prevArrow);
    stage.appendChild(nextArrow);

    // Status / Progress overlay
    const statusBox = document.createElement('div');
    statusBox.className = 'cm-md-pptx-status';
    const statusTitle = document.createElement('div');
    statusTitle.className = 'cm-md-pptx-status-title';
    statusTitle.textContent = `准备加载「${this.displayName}」…`;
    const progressTrack = document.createElement('div');
    progressTrack.className = 'cm-md-pptx-progress-track';
    const progressFill = document.createElement('div');
    progressFill.className = 'cm-md-pptx-progress-fill';
    progressFill.style.backgroundColor = '#dc2626';
    progressTrack.appendChild(progressFill);
    const statusSub = document.createElement('div');
    statusSub.className = 'cm-md-pptx-status-sub';
    statusSub.textContent = '优先读取本地持久化缓存（刷新免重下），支持目录大纲与全文搜索';
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'cm-md-pptx-btn cm-md-pdf-btn-primary';
    retryBtn.textContent = '重新加载';
    retryBtn.style.display = 'none';
    retryBtn.style.marginTop = '8px';

    statusBox.appendChild(statusTitle);
    statusBox.appendChild(progressTrack);
    statusBox.appendChild(statusSub);
    statusBox.appendChild(retryBtn);
    stage.appendChild(statusBox);

    // -----------------------------------------------------------------------
    // 3. Footer Navigation Bar
    // -----------------------------------------------------------------------
    const footer = document.createElement('div');
    footer.className = 'cm-md-pptx-footer';
    footer.style.display = 'none';

    const navControls = document.createElement('div');
    navControls.className = 'cm-md-pptx-footer-nav';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    prevBtn.textContent = '上一页';

    const pageInput = document.createElement('input');
    pageInput.type = 'number';
    pageInput.min = '1';
    pageInput.className = 'cm-md-pdf-page-input';
    pageInput.setAttribute('aria-label', '页码');

    const pageTotalLabel = document.createElement('span');
    pageTotalLabel.className = 'cm-md-pptx-counter';
    pageTotalLabel.textContent = '/ 1';

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    nextBtn.textContent = '下一页';

    navControls.appendChild(prevBtn);
    navControls.appendChild(pageInput);
    navControls.appendChild(pageTotalLabel);
    navControls.appendChild(nextBtn);

    const scrubber = document.createElement('input');
    scrubber.type = 'range';
    scrubber.min = '1';
    scrubber.max = '1';
    scrubber.value = '1';
    scrubber.className = 'cm-md-pdf-scrubber';
    scrubber.setAttribute('aria-label', '快速跳转页码');

    footer.appendChild(navControls);
    footer.appendChild(scrubber);
    card.appendChild(footer);

    // -----------------------------------------------------------------------
    // 4. Rendering Engine Helpers
    // -----------------------------------------------------------------------
    const computeBaseScale = (baseWidth: number): number => {
      const stageWidth = Math.max(280, (stage.clientWidth || card.clientWidth || 720) - 32);
      const fitWidth = Math.min(stageWidth, 820) / Math.max(1, baseWidth);
      return Math.max(0.35, Math.min(3.5, fitWidth * zoomFactor));
    };

    const updateNavUi = () => {
      if (!loaded || totalPages <= 0) return;
      zoomLabelBtn.textContent = `${Math.round(zoomFactor * 100)}%`;
      pageInput.value = String(currentPage);
      pageInput.max = String(totalPages);
      pageTotalLabel.textContent = `/ ${totalPages}`;
      scrubber.max = String(totalPages);
      scrubber.value = String(currentPage);
      prevBtn.disabled = currentPage <= 1;
      nextBtn.disabled = currentPage >= totalPages;
      prevArrow.disabled = currentPage <= 1;
      nextArrow.disabled = currentPage >= totalPages;

      const showSingleNav = viewMode === 'single' && totalPages > 1;
      prevArrow.style.display = showSingleNav ? 'flex' : 'none';
      nextArrow.style.display = showSingleNav ? 'flex' : 'none';
      footer.style.display = viewMode === 'single' && totalPages > 1 ? 'flex' : 'none';
      modeBtn.textContent = viewMode === 'single' ? '连续滚动' : '单页翻页';
    };

    const renderSinglePage = async (pageNum: number) => {
      if (!pdfDoc || disposed) return;
      const clamped = Math.max(1, Math.min(pageNum, totalPages));
      currentPage = clamped;
      updateNavUi();

      const myToken = ++renderToken;
      if (activeRenderTask) {
        try {
          activeRenderTask.cancel();
        } catch {
          // Ignore
        }
        activeRenderTask = null;
      }

      try {
        const page = await pdfDoc.getPage(clamped);
        if (disposed || myToken !== renderToken) return;
        const baseViewport = page.getViewport({ scale: 1, rotation });
        const scale = computeBaseScale(baseViewport.width);
        const { task } = renderPdfPageToCanvas(page, singleCanvas, scale, rotation);
        activeRenderTask = task;
        await task.promise;
        if (activeRenderTask === task) {
          activeRenderTask = null;
        }
        if (!disposed) {
          requestAnimationFrame(() => {
            if (!disposed) ctrl.view.requestMeasure();
          });
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'RenderingCancelledException') return;
      }
    };

    const buildContinuousScrollPages = async () => {
      if (!pdfDoc || disposed) return;
      cancelAllScrollTasks();
      scrollList.innerHTML = '';

      // Estimate initial aspect ratio from page 1 so placeholders have crisp height before scroll
      const firstPage = await pdfDoc.getPage(1);
      if (disposed) return;
      const baseVp = firstPage.getViewport({ scale: 1, rotation });
      const initialScale = computeBaseScale(baseVp.width);
      const estWidth = Math.round(baseVp.width * initialScale);
      const estHeight = Math.round(baseVp.height * initialScale);

      const slots: HTMLDivElement[] = [];
      for (let p = 1; p <= totalPages; p++) {
        const slot = document.createElement('div');
        slot.className = 'cm-md-pdf-scroll-page';
        slot.dataset.page = String(p);
        slot.style.minWidth = `${estWidth}px`;
        slot.style.minHeight = `${estHeight}px`;

        const canvas = document.createElement('canvas');
        canvas.className = 'cm-md-pdf-canvas';
        const badge = document.createElement('div');
        badge.className = 'cm-md-pdf-scroll-badge';
        badge.textContent = `${p} / ${totalPages}`;

        slot.appendChild(canvas);
        slot.appendChild(badge);
        scrollList.appendChild(slot);
        slots.push(slot);
      }

      const renderSlot = async (slot: HTMLDivElement) => {
        if (!pdfDoc || disposed || slot.dataset.rendered === '1') return;
        const pNum = Number.parseInt(slot.dataset.page || '1', 10);
        if (scrollRenderTasks.has(pNum)) return;
        const canvas = slot.querySelector('canvas');
        if (!canvas) return;
        try {
          const page = await pdfDoc.getPage(pNum);
          if (disposed) return;
          const vp = page.getViewport({ scale: 1, rotation });
          const scale = computeBaseScale(vp.width);
          const { task, cssWidth, cssHeight } = renderPdfPageToCanvas(page, canvas, scale, rotation);
          slot.style.minWidth = `${cssWidth}px`;
          slot.style.minHeight = `${cssHeight}px`;
          scrollRenderTasks.set(pNum, task);
          await task.promise;
          scrollRenderTasks.delete(pNum);
          slot.dataset.rendered = '1';
        } catch (err) {
          scrollRenderTasks.delete(pNum);
          if ((err as { name?: string })?.name === 'RenderingCancelledException') return;
        }
      };

      if (typeof IntersectionObserver !== 'undefined') {
        scrollPageIo = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting) {
                const slot = entry.target as HTMLDivElement;
                const pNum = Number.parseInt(slot.dataset.page || '1', 10);
                currentPage = pNum;
                void renderSlot(slot);
              }
            }
          },
          { root: scrollList, rootMargin: '420px 0px' }
        );
        for (const slot of slots) {
          scrollPageIo.observe(slot);
        }
      } else {
        for (const slot of slots.slice(0, 5)) {
          void renderSlot(slot);
        }
      }

      const targetSlot = slots[Math.max(0, Math.min(currentPage - 1, slots.length - 1))];
      if (targetSlot) {
        void renderSlot(targetSlot);
        if (currentPage > 1) {
          targetSlot.scrollIntoView({ block: 'start' });
        }
      }
    };

    const refreshCurrentView = () => {
      if (!loaded || !pdfDoc || disposed) return;
      updateNavUi();
      if (viewMode === 'single') {
        cancelAllScrollTasks();
        scrollList.style.display = 'none';
        singleCanvasWrap.style.display = 'flex';
        void renderSinglePage(currentPage);
      } else {
        singleCanvasWrap.style.display = 'none';
        scrollList.style.display = 'flex';
        void buildContinuousScrollPages();
      }
    };

    const startLoad = async () => {
      if (loading || disposed || loaded) return;
      loading = true;
      retryBtn.style.display = 'none';
      statusBox.style.display = 'flex';
      statusTitle.textContent = `正在加载「${this.displayName}」…`;
      progressFill.style.width = '12%';

      try {
        const buf = await fetchPdfArrayBuffer(this.cleanUrl, ({ loadedBytes, totalBytes }) => {
          if (disposed) return;
          if (totalBytes && totalBytes > 0) {
            const pct = Math.min(96, Math.max(10, Math.round((loadedBytes / totalBytes) * 100)));
            progressFill.style.width = `${pct}%`;
            statusSub.textContent = `已下载 ${formatFileSize(loadedBytes)} / ${formatFileSize(totalBytes)} (${pct}%)`;
          } else {
            progressFill.style.width = '55%';
            statusSub.textContent = `已下载 ${formatFileSize(loadedBytes)}…`;
          }
        });
        if (disposed) return;

        statusTitle.textContent = '正在解析 PDF 页面…';
        progressFill.style.width = '100%';

        const opened = await openPdfDocument(buf);
        if (disposed) {
          void opened.destroy();
          return;
        }
        pdfDoc = opened.doc;
        destroyPdfDoc = opened.destroy;
        totalPages = opened.doc.numPages;
        currentPage = Math.max(1, Math.min(this.initialPage, totalPages));
        loaded = true;

        pageCountBadge.textContent = `${totalPages} 页`;
        pageCountBadge.style.display = 'inline-flex';
        zoomOutBtn.style.display = 'inline-flex';
        zoomLabelBtn.style.display = 'inline-flex';
        zoomInBtn.style.display = 'inline-flex';
        rotateBtn.style.display = 'inline-flex';
        if (totalPages > 1) {
          modeBtn.style.display = 'inline-flex';
        }
        statusBox.style.display = 'none';
        card.classList.add('is-loaded');

        refreshCurrentView();

        if (typeof ResizeObserver !== 'undefined') {
          let lastWidth = stage.clientWidth;
          let resizeTimer: number | null = null;
          ro = new ResizeObserver(() => {
            if (disposed || !loaded) return;
            const nextWidth = stage.clientWidth;
            if (Math.abs(nextWidth - lastWidth) < 20) return;
            lastWidth = nextWidth;
            if (resizeTimer !== null) window.clearTimeout(resizeTimer);
            resizeTimer = window.setTimeout(() => {
              resizeTimer = null;
              refreshCurrentView();
            }, 140);
          });
          ro.observe(stage);
        }
      } catch (err) {
        if (disposed) return;
        const msg = err instanceof Error ? err.message : '加载 PDF 文档失败';
        statusTitle.textContent = 'PDF 文档加载失败';
        statusSub.textContent = `${msg} · 可点击「重新加载」或「下载」本地打开`;
        progressFill.style.width = '0%';
        retryBtn.style.display = 'inline-flex';
      } finally {
        loading = false;
      }
    };

    retryBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void startLoad();
    });

    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            io?.disconnect();
            io = null;
            void startLoad();
          }
        },
        { rootMargin: '260px 0px' }
      );
      io.observe(wrap);
    } else {
      void startLoad();
    }

    // -----------------------------------------------------------------------
    // 5. Controls & Keyboard Events
    // -----------------------------------------------------------------------
    const goToPage = (nextPage: number) => {
      if (!loaded || totalPages <= 0) return;
      const clamped = Math.max(1, Math.min(nextPage, totalPages));
      if (clamped === currentPage && viewMode === 'single') return;
      currentPage = clamped;
      if (viewMode === 'single') {
        void renderSinglePage(clamped);
      } else {
        const targetSlot = scrollList.querySelector<HTMLDivElement>(
          `.cm-md-pdf-scroll-page[data-page="${clamped}"]`
        );
        targetSlot?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        updateNavUi();
      }
    };

    prevBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      goToPage(currentPage - 1);
    });
    nextBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      goToPage(currentPage + 1);
    });
    prevArrow.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      goToPage(currentPage - 1);
    });
    nextArrow.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      goToPage(currentPage + 1);
    });
    scrubber.addEventListener('input', (e) => {
      e.stopPropagation();
      const val = Number.parseInt(scrubber.value, 10);
      if (Number.isFinite(val)) goToPage(val);
    });
    pageInput.addEventListener('change', (e) => {
      e.stopPropagation();
      const val = Number.parseInt(pageInput.value, 10);
      if (Number.isFinite(val)) {
        goToPage(val);
      } else {
        pageInput.value = String(currentPage);
      }
    });
    pageInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const val = Number.parseInt(pageInput.value, 10);
        if (Number.isFinite(val)) goToPage(val);
        pageInput.blur();
      }
    });

    zoomOutBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      zoomFactor = Math.max(0.5, Math.round((zoomFactor - 0.15) * 100) / 100);
      refreshCurrentView();
    });
    zoomInBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      zoomFactor = Math.min(2.2, Math.round((zoomFactor + 0.15) * 100) / 100);
      refreshCurrentView();
    });
    zoomLabelBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      zoomFactor = 1;
      refreshCurrentView();
    });
    rotateBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      rotation = (rotation + 90) % 360;
      refreshCurrentView();
    });
    modeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      viewMode = viewMode === 'single' ? 'scroll' : 'single';
      refreshCurrentView();
    });

    sourceBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const line = this.resolveCurrentLine(ctrl.view, wrap, ctrl.cleanUrl);
      ctrl.view.dispatch({
        effects: setRawPdfEditLineEffect.of(line.number),
        selection: { anchor: line.from },
        scrollIntoView: true,
      });
      ctrl.view.focus();
    });

    downloadBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void triggerPdfDownload(ctrl.cleanUrl, ctrl.displayName);
    });

    fullscreenBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ctrl.view.dom.dispatchEvent(
        new CustomEvent<PdfFullscreenEventDetail>(PDF_FULLSCREEN_EVENT, {
          bubbles: true,
          detail: {
            url: ctrl.cleanUrl,
            title: ctrl.displayName,
            sizeLabel: ctrl.sizeLabel,
            initialPage: currentPage,
          },
        })
      );
    });

    wrap.addEventListener('keydown', (e) => {
      if (!loaded || viewMode !== 'single') return;
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        e.stopPropagation();
        goToPage(currentPage - 1);
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        e.stopPropagation();
        goToPage(currentPage + 1);
      }
    });

    wrap.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });

    // -----------------------------------------------------------------------
    // 6. Drag-to-Reorder Card Anywhere in Markdown
    // -----------------------------------------------------------------------
    leftGroup.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        leftGroup.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }

      const startX = e.clientX;
      const startY = e.clientY;
      let dragStarted = false;

      const origLine = this.resolveCurrentLine(ctrl.view, wrap, ctrl.cleanUrl);
      const origLineNum = origLine.number;

      let ghost: HTMLDivElement | null = null;
      let dropLine: HTMLDivElement | null = null;
      let targetLineNum: number | null = null;
      let insertAfter = false;

      const computeTarget = (clientY: number) => {
        const scrollDOM = ctrl.view.scrollDOM;
        const scrollRect = scrollDOM.getBoundingClientRect();
        if (clientY < scrollRect.top + 48) {
          scrollDOM.scrollTop = Math.max(0, scrollDOM.scrollTop - 22);
        } else if (clientY > scrollRect.bottom - 48) {
          scrollDOM.scrollTop += 22;
        }

        const contentRect = ctrl.view.contentDOM.getBoundingClientRect();
        const probeX = Math.min(contentRect.left + 24, contentRect.right - 8);
        const clampedY = Math.max(scrollRect.top + 4, Math.min(clientY, scrollRect.bottom - 4));
        const pos = ctrl.view.posAtCoords({ x: probeX, y: clampedY });

        const doc = ctrl.view.state.doc;
        const line =
          pos !== null
            ? doc.lineAt(pos)
            : clientY <= scrollRect.top + 48
              ? doc.line(1)
              : doc.line(doc.lines);

        const coords = ctrl.view.coordsAtPos(line.from);
        const block = ctrl.view.lineBlockAt(line.from);
        const lineTop = coords ? coords.top : contentRect.top + block.top - scrollDOM.scrollTop;
        const after = clientY > lineTop + Math.max(12, block.height / 2);

        targetLineNum = line.number;
        insertAfter = after;

        if (dropLine) {
          const indicatorY = after ? lineTop + block.height : lineTop;
          dropLine.style.display = 'block';
          dropLine.style.left = `${contentRect.left + 12}px`;
          dropLine.style.width = `${Math.max(140, contentRect.width - 24)}px`;
          dropLine.style.top = `${Math.round(indicatorY)}px`;
        }
      };

      const onMove = (moveEvent: PointerEvent) => {
        if (!dragStarted) {
          if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4) return;
          dragStarted = true;
          card.classList.add('is-dragging');

          ghost = document.createElement('div');
          ghost.className = 'cm-md-image-drag-ghost';
          ghost.textContent = `↕ 移动 PDF「${ctrl.displayName}」`;
          ghost.style.left = `${moveEvent.clientX + 14}px`;
          ghost.style.top = `${moveEvent.clientY - 16}px`;
          document.body.appendChild(ghost);

          dropLine = document.createElement('div');
          dropLine.className = 'cm-md-image-drop-line';
          dropLine.style.display = 'none';
          document.body.appendChild(dropLine);
        }
        if (ghost) {
          ghost.style.left = `${moveEvent.clientX + 14}px`;
          ghost.style.top = `${moveEvent.clientY - 16}px`;
        }
        computeTarget(moveEvent.clientY);
      };

      const finishDrag = (upEvent: PointerEvent) => {
        leftGroup.removeEventListener('pointermove', onMove);
        leftGroup.removeEventListener('pointerup', finishDrag);
        leftGroup.removeEventListener('pointercancel', finishDrag);
        try {
          if (leftGroup.hasPointerCapture(upEvent.pointerId)) {
            leftGroup.releasePointerCapture(upEvent.pointerId);
          }
        } catch {
          // Ignore
        }
        card.classList.remove('is-dragging');
        ghost?.remove();
        dropLine?.remove();

        if (!dragStarted || targetLineNum === null) return;
        const doc = ctrl.view.state.doc;
        const docStr = doc.toString();
        const notesRange = findNotesCommentRange(docStr);
        const maxLineNum = notesRange
          ? Math.max(1, doc.lineAt(Math.max(0, Math.min(notesRange.from, doc.length))).number - 1)
          : doc.lines;

        const moved = computeMovedLineDocument(docStr, origLineNum, targetLineNum, insertAfter, {
          minLineNum: 1,
          maxLineNum,
        });
        if (!moved) return;

        ctrl.view.dispatch({
          changes: { from: 0, to: doc.length, insert: moved.nextText },
          scrollIntoView: true,
          userEvent: 'move.pdf',
        });
      };

      leftGroup.addEventListener('pointermove', onMove);
      leftGroup.addEventListener('pointerup', finishDrag);
      leftGroup.addEventListener('pointercancel', finishDrag);
    });

    pdfControllers.set(wrap, ctrl);
    return wrap;
  }

  destroy(dom: HTMLElement): void {
    const ctrl = pdfControllers.get(dom);
    if (ctrl) {
      ctrl.destroy();
      pdfControllers.delete(dom);
    }
  }

  ignoreEvent(): boolean {
    return true;
  }
}
