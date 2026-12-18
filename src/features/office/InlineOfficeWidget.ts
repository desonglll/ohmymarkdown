import { StateEffect, StateField } from '@codemirror/state';
import { EditorView, WidgetType } from '@codemirror/view';
import { formatFileSize } from '@/utils/mediaUpload';
import { computeMovedLineDocument } from '@/utils/imageSize';
import { findNotesCommentRange } from '@/editor/notes/noteStore';
import {
  getOfficeMeta,
  type OfficeFileFormat,
  type OfficeKind,
} from './officeEmbed';
import {
  fetchOfficeArrayBuffer,
  triggerOfficeDownload,
} from './officeStorage';
import type { OfficeEditRequest } from './OfficeStudioModal';

export const OFFICE_EDIT_EVENT = 'typomark:office-edit';

export const setRawOfficeEditLineEffect = StateEffect.define<number | null>();

export const rawOfficeEditLineField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setRawOfficeEditLineEffect)) {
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

interface OfficeCardController {
  view: EditorView;
  kind: OfficeKind;
  format: OfficeFileFormat;
  cleanUrl: string;
  displayName: string;
  sizeLabel: string | null;
  isLegacy: boolean;
  destroy: () => void;
}

const officeControllers = new WeakMap<HTMLElement, OfficeCardController>();

export class InlineOfficeBlockWidget extends WidgetType {
  constructor(
    private readonly kind: 'word' | 'excel',
    private readonly format: OfficeFileFormat,
    private readonly displayName: string,
    private readonly sizeLabel: string | null,
    private readonly cleanUrl: string,
    private readonly isLegacy: boolean,
    private readonly from: number
  ) {
    super();
  }

  eq(other: InlineOfficeBlockWidget): boolean {
    return (
      other.kind === this.kind &&
      other.format === this.format &&
      other.displayName === this.displayName &&
      other.sizeLabel === this.sizeLabel &&
      other.cleanUrl === this.cleanUrl &&
      other.isLegacy === this.isLegacy
    );
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const ctrl = officeControllers.get(dom);
    if (
      !ctrl ||
      ctrl.cleanUrl !== this.cleanUrl ||
      ctrl.format !== this.format ||
      ctrl.isLegacy !== this.isLegacy
    ) {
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
    const meta = getOfficeMeta(this.kind);

    const wrap = document.createElement('div');
    wrap.className = `cm-md-office-widget cm-md-office-${this.kind}`;
    wrap.contentEditable = 'false';
    wrap.tabIndex = -1;

    const card = document.createElement('div');
    card.className = 'cm-md-office-card';
    wrap.appendChild(card);

    let disposed = false;
    let loading = false;
    let loaded = false;
    let previewDestroy: (() => void) | null = null;
    let io: IntersectionObserver | null = null;

    const ctrl: OfficeCardController = {
      view,
      kind: this.kind,
      format: this.format,
      cleanUrl: this.cleanUrl,
      displayName: this.displayName,
      sizeLabel: this.sizeLabel,
      isLegacy: this.isLegacy,
      destroy: () => {
        disposed = true;
        io?.disconnect();
        io = null;
        previewDestroy?.();
        previewDestroy = null;
      },
    };

    // -----------------------------------------------------------------------
    // 1. Editorial Header
    // -----------------------------------------------------------------------
    const header = document.createElement('div');
    header.className = 'cm-md-pptx-header';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'cm-md-pptx-header-left';
    leftGroup.title = `按住上下拖动，调整 ${meta.shortLabel} 文档在正文中的位置`;

    const dragHandle = document.createElement('span');
    dragHandle.className = 'cm-md-pptx-drag-handle';
    dragHandle.setAttribute('aria-label', `拖动调整 ${meta.shortLabel} 位置`);
    dragHandle.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
      '<circle cx="5.5" cy="3.5" r="1.25"/><circle cx="10.5" cy="3.5" r="1.25"/>' +
      '<circle cx="5.5" cy="8" r="1.25"/><circle cx="10.5" cy="8" r="1.25"/>' +
      '<circle cx="5.5" cy="12.5" r="1.25"/><circle cx="10.5" cy="12.5" r="1.25"/>' +
      '</svg>';

    const iconBadge = document.createElement('span');
    iconBadge.className = 'cm-md-office-icon';
    iconBadge.style.backgroundColor = meta.color;
    iconBadge.textContent = meta.letter;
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

    const metaBadge = document.createElement('span');
    metaBadge.className = 'cm-md-pptx-badge cm-md-pptx-badge-count';
    metaBadge.style.display = 'none';
    leftGroup.appendChild(metaBadge);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'cm-md-pptx-header-right';

    const sourceBtn = document.createElement('button');
    sourceBtn.type = 'button';
    sourceBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    sourceBtn.textContent = '源码';
    sourceBtn.title = '编辑原始 Markdown 附件链接';

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'cm-md-pptx-btn cm-md-pptx-btn-subtle';
    downloadBtn.textContent = '下载';
    downloadBtn.title = `下载原始 ${meta.shortLabel} 文件`;

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm-md-pptx-btn cm-md-office-btn-edit';
    editBtn.style.backgroundColor = meta.color;
    editBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/>' +
      '</svg><span>在线编辑</span>';
    editBtn.title = `打开 ${meta.label} 在线编辑器并保存回文档`;
    if (this.isLegacy) editBtn.style.display = 'none';

    rightGroup.appendChild(sourceBtn);
    rightGroup.appendChild(downloadBtn);
    rightGroup.appendChild(editBtn);

    header.appendChild(leftGroup);
    header.appendChild(rightGroup);
    card.appendChild(header);

    // -----------------------------------------------------------------------
    // 2. Preview Stage
    // -----------------------------------------------------------------------
    const stage = document.createElement('div');
    stage.className = 'cm-md-office-stage';
    card.appendChild(stage);

    if (this.isLegacy) {
      const legacyExt = this.format === 'doc' ? '.doc' : '.xls';
      const modernExt = this.format === 'doc' ? '.docx' : '.xlsx';
      const legacyBox = document.createElement('div');
      legacyBox.className = 'cm-md-pptx-status';
      legacyBox.innerHTML =
        `<div class="cm-md-pptx-status-title">旧版 ${legacyExt} 二进制格式暂不支持浏览器在线预览与编辑</div>` +
        `<div class="cm-md-pptx-status-sub">点击右上角「下载」本地查看，或另存为 ${modernExt} 后拖入即可在线预览与实时编辑</div>`;
      stage.appendChild(legacyBox);
    } else {
      const previewMount = document.createElement('div');
      previewMount.className =
        this.kind === 'word' ? 'cm-md-docx-stage' : 'cm-md-xlsx-stage';
      stage.appendChild(previewMount);

      const statusBox = document.createElement('div');
      statusBox.className = 'cm-md-pptx-status';
      const statusTitle = document.createElement('div');
      statusTitle.className = 'cm-md-pptx-status-title';
      statusTitle.textContent = `准备加载「${this.displayName}」…`;
      const progressTrack = document.createElement('div');
      progressTrack.className = 'cm-md-pptx-progress-track';
      const progressFill = document.createElement('div');
      progressFill.className = 'cm-md-pptx-progress-fill';
      progressFill.style.backgroundColor = meta.color;
      progressTrack.appendChild(progressFill);
      const statusSub = document.createElement('div');
      statusSub.className = 'cm-md-pptx-status-sub';
      statusSub.textContent = '优先读取本地持久化缓存（刷新免重下），点击「在线编辑」即可实时修改';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'cm-md-pptx-btn cm-md-office-btn-edit';
      retryBtn.style.backgroundColor = meta.color;
      retryBtn.textContent = '重新加载';
      retryBtn.style.display = 'none';
      retryBtn.style.marginTop = '8px';

      statusBox.appendChild(statusTitle);
      statusBox.appendChild(progressTrack);
      statusBox.appendChild(statusSub);
      statusBox.appendChild(retryBtn);
      stage.appendChild(statusBox);

      const startLoad = async () => {
        if (loading || disposed || loaded) return;
        loading = true;
        retryBtn.style.display = 'none';
        statusBox.style.display = 'flex';
        statusTitle.textContent = `正在加载「${this.displayName}」…`;
        progressFill.style.width = '12%';

        try {
          const buf = await fetchOfficeArrayBuffer(this.cleanUrl, ({ loadedBytes, totalBytes }) => {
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

          statusTitle.textContent = this.kind === 'word' ? '正在排版 Word 文档…' : '正在解析工作表…';
          progressFill.style.width = '100%';

          if (this.kind === 'word') {
            const { mountDocxPreviewer } = await import('./docxAdapter');
            const handle = await mountDocxPreviewer(previewMount, buf);
            if (disposed) {
              handle.destroy();
              return;
            }
            previewDestroy = handle.destroy;
            metaBadge.textContent = `${handle.pageCount} 页`;
            metaBadge.style.display = 'inline-flex';
          } else {
            const { mountExcelPreviewer } = await import('./xlsxAdapter');
            const handle = await mountExcelPreviewer(
              previewMount,
              buf,
              this.format === 'csv' ? 'csv' : 'xlsx'
            );
            if (disposed) {
              handle.destroy();
              return;
            }
            previewDestroy = handle.destroy;
            metaBadge.textContent = `${handle.sheetCount} 个工作表`;
            metaBadge.style.display = 'inline-flex';
          }

          loaded = true;
          statusBox.style.display = 'none';
          card.classList.add('is-loaded');
          requestAnimationFrame(() => {
            if (!disposed) ctrl.view.requestMeasure();
          });
        } catch (err) {
          if (disposed) return;
          const msg = err instanceof Error ? err.message : `加载 ${meta.shortLabel} 失败`;
          statusTitle.textContent = `${meta.label}加载失败`;
          statusSub.textContent = `${msg} · 可点击「重新加载」或「下载」查看`;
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
    }

    // Header actions
    editBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const line = this.resolveCurrentLine(ctrl.view, wrap, ctrl.cleanUrl);
      ctrl.view.dom.dispatchEvent(
        new CustomEvent<OfficeEditRequest>(OFFICE_EDIT_EVENT, {
          bubbles: true,
          detail: {
            kind: ctrl.kind,
            format: ctrl.format,
            url: ctrl.cleanUrl,
            title: ctrl.displayName,
            sizeLabel: ctrl.sizeLabel,
            lineNumber: line.number,
          },
        })
      );
    });

    sourceBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const line = this.resolveCurrentLine(ctrl.view, wrap, ctrl.cleanUrl);
      ctrl.view.dispatch({
        effects: setRawOfficeEditLineEffect.of(line.number),
        selection: { anchor: line.from },
        scrollIntoView: true,
      });
      ctrl.view.focus();
    });

    downloadBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void triggerOfficeDownload(ctrl.cleanUrl, ctrl.displayName);
    });

    wrap.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });

    // -----------------------------------------------------------------------
    // 3. Drag-to-Reorder Card Anywhere in Markdown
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
          ghost.textContent = `↕ 移动 ${meta.shortLabel}「${ctrl.displayName}」`;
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
          userEvent: 'move.office',
        });
      };

      leftGroup.addEventListener('pointermove', onMove);
      leftGroup.addEventListener('pointerup', finishDrag);
      leftGroup.addEventListener('pointercancel', finishDrag);
    });

    officeControllers.set(wrap, ctrl);
    return wrap;
  }

  destroy(dom: HTMLElement): void {
    const ctrl = officeControllers.get(dom);
    if (ctrl) {
      ctrl.destroy();
      officeControllers.delete(dom);
    }
  }

  ignoreEvent(): boolean {
    return true;
  }
}
