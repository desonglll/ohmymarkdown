import { StateEffect, StateField } from '@codemirror/state';
import { EditorView, WidgetType } from '@codemirror/view';
import { formatFileSize, isOssMediaUrl, resolveDirectOssUrl } from '@/utils/mediaUpload';
import { computeMovedLineDocument } from '@/utils/imageSize';
import { findNotesCommentRange } from '@/editor/notes/noteStore';
import {
  fetchPptxArrayBuffer,
  mountPptxPreviewer,
  type PptxPreviewHandle,
  type PptxViewMode,
} from './pptxAdapter';
import { OFFICE_EDIT_EVENT } from '@/features/office/InlineOfficeWidget';
import type { OfficeEditRequest } from '@/features/office/OfficeStudioModal';

export const PPTX_FULLSCREEN_EVENT = 'typomark:pptx-fullscreen';

export interface PptxFullscreenEventDetail {
  url: string;
  title: string;
  sizeLabel: string | null;
  initialSlide: number;
}

/**
 * Tracks a single 1-based line number explicitly opened in raw Markdown source mode
 * via the PPTX card's "源码" button so normal clicks/nav never collapse the deck.
 */
export const setRawPptxEditLineEffect = StateEffect.define<number | null>();

export const rawPptxEditLineField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setRawPptxEditLineEffect)) {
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

interface PptxCardController {
  view: EditorView;
  cleanUrl: string;
  displayName: string;
  sizeLabel: string | null;
  isLegacyPpt: boolean;
  destroy: () => void;
}

const pptxControllers = new WeakMap<HTMLElement, PptxCardController>();

async function triggerDirectDownload(cleanUrl: string, filename: string): Promise<void> {
  const href = isOssMediaUrl(cleanUrl) ? await resolveDirectOssUrl(cleanUrl) : cleanUrl;
  const a = document.createElement('a');
  a.href = href;
  a.download = filename || 'presentation.pptx';
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export class InlinePptxBlockWidget extends WidgetType {
  constructor(
    private readonly displayName: string,
    private readonly sizeLabel: string | null,
    private readonly cleanUrl: string,
    private readonly isLegacyPpt: boolean,
    private readonly from: number
  ) {
    super();
  }

  eq(other: InlinePptxBlockWidget): boolean {
    return (
      other.displayName === this.displayName &&
      other.sizeLabel === this.sizeLabel &&
      other.cleanUrl === this.cleanUrl &&
      other.isLegacyPpt === this.isLegacyPpt
    );
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const ctrl = pptxControllers.get(dom);
    if (!ctrl || ctrl.cleanUrl !== this.cleanUrl || ctrl.isLegacyPpt !== this.isLegacyPpt) {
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
    wrap.className = 'cm-md-pptx-widget';
    wrap.contentEditable = 'false';
    wrap.tabIndex = -1;

    const card = document.createElement('div');
    card.className = 'cm-md-pptx-card';
    wrap.appendChild(card);

    let disposed = false;
    let previewHandle: PptxPreviewHandle | null = null;
    let currentSlide = 0;
    let totalSlides = 0;
    let viewMode: PptxViewMode = 'slide';
    let loadedBuffer: ArrayBuffer | null = null;
    let loading = false;
    let nativeWidth = 960;
    let nativeHeight = 540;
    let io: IntersectionObserver | null = null;
    let ro: ResizeObserver | null = null;

    const ctrl: PptxCardController = {
      view,
      cleanUrl: this.cleanUrl,
      displayName: this.displayName,
      sizeLabel: this.sizeLabel,
      isLegacyPpt: this.isLegacyPpt,
      destroy: () => {
        disposed = true;
        io?.disconnect();
        io = null;
        ro?.disconnect();
        ro = null;
        previewHandle?.destroy();
        previewHandle = null;
      },
    };

    // -----------------------------------------------------------------------
    // 1. Editorial Header (Draggable left grip + title + pills + action bar)
    // -----------------------------------------------------------------------
    const header = document.createElement('div');
    header.className = 'cm-md-pptx-header';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'cm-md-pptx-header-left';
    leftGroup.title = '按住上下拖动，调整演示文稿在文档中的位置';

    const dragHandle = document.createElement('span');
    dragHandle.className = 'cm-md-pptx-drag-handle';
    dragHandle.setAttribute('aria-label', '拖动调整 PPT 位置');
    dragHandle.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
      '<circle cx="5.5" cy="3.5" r="1.25"/><circle cx="10.5" cy="3.5" r="1.25"/>' +
      '<circle cx="5.5" cy="8" r="1.25"/><circle cx="10.5" cy="8" r="1.25"/>' +
      '<circle cx="5.5" cy="12.5" r="1.25"/><circle cx="10.5" cy="12.5" r="1.25"/>' +
      '</svg>';

    const iconBadge = document.createElement('span');
    iconBadge.className = 'cm-md-pptx-icon';
    iconBadge.textContent = 'P';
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

    const slideCountBadge = document.createElement('span');
    slideCountBadge.className = 'cm-md-pptx-badge cm-md-pptx-badge-count';
    slideCountBadge.style.display = 'none';
    leftGroup.appendChild(slideCountBadge);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'cm-md-pptx-header-right';

    const modeBtn = document.createElement('button');
    modeBtn.type = 'button';
    modeBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    modeBtn.textContent = '纵向滚动';
    modeBtn.title = '切换单页翻页 / 纵向连续浏览';
    if (this.isLegacyPpt) modeBtn.style.display = 'none';

    const sourceBtn = document.createElement('button');
    sourceBtn.type = 'button';
    sourceBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    sourceBtn.textContent = '源码';
    sourceBtn.title = '编辑原始 Markdown 附件链接';

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    downloadBtn.textContent = '下载';
    downloadBtn.title = '下载原始 PPT 文件';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    editBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/>' +
      '</svg><span>在线编辑</span>';
    editBtn.title = '打开 PowerPoint 在线编辑器并保存回文档';
    if (this.isLegacyPpt) editBtn.style.display = 'none';

    const fullscreenBtn = document.createElement('button');
    fullscreenBtn.type = 'button';
    fullscreenBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-primary';
    fullscreenBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/>' +
      '<line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>' +
      '</svg><span>全屏演示</span>';
    fullscreenBtn.title = '进入全屏幻灯片演示模式';
    if (this.isLegacyPpt) fullscreenBtn.style.display = 'none';

    rightGroup.appendChild(modeBtn);
    rightGroup.appendChild(sourceBtn);
    rightGroup.appendChild(downloadBtn);
    rightGroup.appendChild(editBtn);
    rightGroup.appendChild(fullscreenBtn);

    header.appendChild(leftGroup);
    header.appendChild(rightGroup);
    card.appendChild(header);

    // -----------------------------------------------------------------------
    // 2. Stage (Legacy `.ppt` notice OR live responsive `.pptx` deck)
    // -----------------------------------------------------------------------
    const stage = document.createElement('div');
    stage.className = 'cm-md-pptx-stage';
    card.appendChild(stage);

    if (this.isLegacyPpt) {
      const legacyBox = document.createElement('div');
      legacyBox.className = 'cm-md-pptx-status';
      legacyBox.innerHTML =
        '<div class="cm-md-pptx-status-title">旧版 .ppt 二进制格式暂不支持浏览器直渲</div>' +
        '<div class="cm-md-pptx-status-sub">点击右上角「下载」本地查看，或在 PowerPoint / Keynote / WPS 中另存为 .pptx 后拖入即可在线翻页与全屏演示</div>';
      stage.appendChild(legacyBox);
    } else {
      const viewport = document.createElement('div');
      viewport.className = 'cm-md-pptx-viewport';

      const scaleHost = document.createElement('div');
      scaleHost.className = 'cm-md-pptx-scale-host';
      viewport.appendChild(scaleHost);

      // Left & right hover navigation chevrons in slide mode
      const prevArrow = document.createElement('button');
      prevArrow.type = 'button';
      prevArrow.className = 'cm-md-pptx-nav-arrow cm-md-pptx-nav-prev';
      prevArrow.setAttribute('aria-label', '上一页');
      prevArrow.title = '上一页 (←)';
      prevArrow.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>';

      const nextArrow = document.createElement('button');
      nextArrow.type = 'button';
      nextArrow.className = 'cm-md-pptx-nav-arrow cm-md-pptx-nav-next';
      nextArrow.setAttribute('aria-label', '下一页');
      nextArrow.title = '下一页 (→)';
      nextArrow.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>';

      viewport.appendChild(prevArrow);
      viewport.appendChild(nextArrow);
      stage.appendChild(viewport);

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
      progressTrack.appendChild(progressFill);
      const statusSub = document.createElement('div');
      statusSub.className = 'cm-md-pptx-status-sub';
      statusSub.textContent = '直连云端 OSS 解析渲染，零服务器中转';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-primary';
      retryBtn.textContent = '重新加载';
      retryBtn.style.display = 'none';
      retryBtn.style.marginTop = '8px';

      statusBox.appendChild(statusTitle);
      statusBox.appendChild(progressTrack);
      statusBox.appendChild(statusSub);
      statusBox.appendChild(retryBtn);
      stage.appendChild(statusBox);

      // Bottom Footer Control Bar (Prev / Scrubber / Page Counter / Next)
      const footer = document.createElement('div');
      footer.className = 'cm-md-pptx-footer';
      footer.style.display = 'none';

      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'cm-md-pptx-foot-btn';
      prevBtn.textContent = '上一页';
      prevBtn.title = '上一页 (←)';

      const scrubberWrap = document.createElement('div');
      scrubberWrap.className = 'cm-md-pptx-scrubber-wrap';
      const scrubber = document.createElement('input');
      scrubber.type = 'range';
      scrubber.className = 'cm-md-pptx-scrubber';
      scrubber.min = '1';
      scrubber.max = '1';
      scrubber.value = '1';
      scrubber.setAttribute('aria-label', '幻灯片页码进度');
      scrubberWrap.appendChild(scrubber);

      const pageLabel = document.createElement('span');
      pageLabel.className = 'cm-md-pptx-page-label';
      pageLabel.textContent = '1 / 1';

      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'cm-md-pptx-foot-btn';
      nextBtn.textContent = '下一页';
      nextBtn.title = '下一页 (→)';

      footer.appendChild(prevBtn);
      footer.appendChild(scrubberWrap);
      footer.appendChild(pageLabel);
      footer.appendChild(nextBtn);
      card.appendChild(footer);

      const applyScale = () => {
        const availableWidth = Math.max(240, viewport.clientWidth);
        const scale = availableWidth / nativeWidth;
        scaleHost.style.width = `${nativeWidth}px`;
        scaleHost.style.transform = `scale(${scale})`;
        scaleHost.style.transformOrigin = 'top left';

        if (viewMode === 'slide') {
          const scaledHeight = Math.round(nativeHeight * scale);
          viewport.style.height = `${scaledHeight}px`;
          viewport.style.maxHeight = 'none';
          viewport.style.overflow = 'hidden';
        } else {
          // List mode: scale smoothly inside scrollable deck container
          const wrapperHeight = scaleHost.scrollHeight || nativeHeight * Math.max(1, totalSlides);
          viewport.style.height = `${Math.min(620, Math.max(360, Math.round(wrapperHeight * scale)))}px`;
          viewport.style.overflowY = 'auto';
          viewport.style.overflowX = 'hidden';
        }
        ctrl.view.requestMeasure();
      };

      const updatePaginationUi = () => {
        const displayTotal = Math.max(1, totalSlides);
        const displayCur = Math.min(displayTotal, currentSlide + 1);
        pageLabel.textContent = `${displayCur} / ${displayTotal}`;
        slideCountBadge.textContent = `${displayCur} / ${displayTotal} 页`;
        slideCountBadge.style.display = totalSlides > 0 ? 'inline-flex' : 'none';
        scrubber.max = String(displayTotal);
        scrubber.value = String(displayCur);
        prevBtn.disabled = currentSlide <= 0;
        nextBtn.disabled = currentSlide >= displayTotal - 1;
        prevArrow.style.display = viewMode === 'slide' && totalSlides > 1 ? 'inline-flex' : 'none';
        nextArrow.style.display = viewMode === 'slide' && totalSlides > 1 ? 'inline-flex' : 'none';
        footer.style.display = viewMode === 'slide' && totalSlides > 0 ? 'flex' : 'none';
      };

      const goToSlide = (idx: number) => {
        if (!previewHandle || totalSlides <= 0) return;
        const clamped = Math.max(0, Math.min(totalSlides - 1, idx));
        currentSlide = clamped;
        previewHandle.renderSlide(clamped);
        updatePaginationUi();
      };

      const mountLoadedBuffer = async (mode: PptxViewMode) => {
        if (!loadedBuffer || disposed) return;
        viewMode = mode;
        modeBtn.textContent = mode === 'slide' ? '纵向滚动' : '单页翻页';
        previewHandle?.destroy();
        previewHandle = null;

        statusBox.style.display = 'flex';
        statusTitle.textContent = '正在渲染幻灯片…';
        progressFill.style.width = '100%';
        statusSub.textContent = this.displayName;
        retryBtn.style.display = 'none';

        const handle = await mountPptxPreviewer(scaleHost, loadedBuffer, {
          mode,
          baseWidth: 960,
          baseHeight: 540,
        });
        if (disposed) {
          handle.destroy();
          return;
        }
        previewHandle = handle;
        totalSlides = handle.slideCount;
        nativeWidth = handle.nativeWidth;
        nativeHeight = handle.nativeHeight;

        if (mode === 'slide' && currentSlide > 0 && currentSlide < totalSlides) {
          handle.renderSlide(currentSlide);
        }

        statusBox.style.display = 'none';
        card.classList.add('is-loaded');
        updatePaginationUi();
        requestAnimationFrame(() => {
          if (!disposed) applyScale();
        });
      };

      const startLoad = async () => {
        if (loading || disposed || loadedBuffer) return;
        loading = true;
        retryBtn.style.display = 'none';
        statusBox.style.display = 'flex';
        statusTitle.textContent = `正在加载「${this.displayName}」…`;
        progressFill.style.width = '10%';
        statusSub.textContent = '正在请求云端 OSS 签名链接…';

        try {
          const buf = await fetchPptxArrayBuffer(this.cleanUrl, ({ loadedBytes, totalBytes }) => {
            if (disposed) return;
            if (totalBytes && totalBytes > 0) {
              const pct = Math.min(98, Math.max(8, Math.round((loadedBytes / totalBytes) * 100)));
              progressFill.style.width = `${pct}%`;
              statusSub.textContent = `已下载 ${formatFileSize(loadedBytes)} / ${formatFileSize(totalBytes)} (${pct}%)`;
            } else {
              progressFill.style.width = '55%';
              statusSub.textContent = `已下载 ${formatFileSize(loadedBytes)}…`;
            }
          });
          if (disposed) return;
          loadedBuffer = buf;
          await mountLoadedBuffer(viewMode);
        } catch (err) {
          if (disposed) return;
          const msg = err instanceof Error ? err.message : '加载 PPTX 失败';
          statusTitle.textContent = '演示文稿加载失败';
          statusSub.textContent = `${msg} · 可点击「重新加载」或右上角「下载」查看`;
          progressFill.style.width = '0%';
          retryBtn.style.display = 'inline-flex';
        } finally {
          loading = false;
        }
      };

      // Wire controls
      prevBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        goToSlide(currentSlide - 1);
      });
      nextBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        goToSlide(currentSlide + 1);
      });
      prevArrow.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        goToSlide(currentSlide - 1);
      });
      nextArrow.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        goToSlide(currentSlide + 1);
      });
      scrubber.addEventListener('input', (e) => {
        e.stopPropagation();
        const nextIdx = Number.parseInt(scrubber.value, 10) - 1;
        if (Number.isFinite(nextIdx)) {
          goToSlide(nextIdx);
        }
      });
      retryBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void startLoad();
      });
      modeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!loadedBuffer) return;
        void mountLoadedBuffer(viewMode === 'slide' ? 'list' : 'slide');
      });
      fullscreenBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        ctrl.view.dom.dispatchEvent(
          new CustomEvent<PptxFullscreenEventDetail>(PPTX_FULLSCREEN_EVENT, {
            bubbles: true,
            detail: {
              url: this.cleanUrl,
              title: this.displayName,
              sizeLabel: this.sizeLabel,
              initialSlide: currentSlide,
            },
          })
        );
      });
      editBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const line = this.resolveCurrentLine(ctrl.view, wrap, ctrl.cleanUrl);
        ctrl.view.dom.dispatchEvent(
          new CustomEvent<OfficeEditRequest>(OFFICE_EDIT_EVENT, {
            bubbles: true,
            detail: {
              kind: 'pptx',
              format: 'pptx',
              url: ctrl.cleanUrl,
              title: ctrl.displayName,
              sizeLabel: ctrl.sizeLabel,
              lineNumber: line.number,
            },
          })
        );
      });

      // Keyboard navigation when focused on the PPTX card
      wrap.addEventListener('keydown', (e) => {
        if (viewMode !== 'slide' || totalSlides <= 1) return;
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          e.stopPropagation();
          goToSlide(currentSlide + 1);
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          e.stopPropagation();
          goToSlide(currentSlide - 1);
        }
      });

      // Responsive scaling via ResizeObserver
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => {
          if (!disposed && loadedBuffer) applyScale();
        });
        ro.observe(viewport);
      }

      // Lazy-load automatically once scrolled near viewport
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
    }

    // Common header actions
    sourceBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const line = this.resolveCurrentLine(ctrl.view, wrap, ctrl.cleanUrl);
      ctrl.view.dispatch({
        effects: setRawPptxEditLineEffect.of(line.number),
        selection: { anchor: line.from },
        scrollIntoView: true,
      });
      ctrl.view.focus();
    });

    downloadBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void triggerDirectDownload(ctrl.cleanUrl, ctrl.displayName);
    });

    // Prevent CodeMirror from stealing clicks inside card controls
    wrap.addEventListener('mousedown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input[type="range"]')) {
        e.stopPropagation();
        return;
      }
      e.stopPropagation();
    });

    // -----------------------------------------------------------------------
    // 3. Drag-to-Reorder PPTX Card Anywhere in Markdown (Header Left Grip)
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
          ghost.textContent = `↕ 移动 PPT「${ctrl.displayName}」`;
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
          userEvent: 'move.pptx',
        });
      };

      leftGroup.addEventListener('pointermove', onMove);
      leftGroup.addEventListener('pointerup', finishDrag);
      leftGroup.addEventListener('pointercancel', finishDrag);
    });

    pptxControllers.set(wrap, ctrl);
    return wrap;
  }

  destroy(dom: HTMLElement): void {
    const ctrl = pptxControllers.get(dom);
    if (ctrl) {
      ctrl.destroy();
      pptxControllers.delete(dom);
    }
  }

  ignoreEvent(): boolean {
    return true;
  }
}
