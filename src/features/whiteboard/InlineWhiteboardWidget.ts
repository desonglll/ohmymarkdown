/**
 * Atomic, Interactive, Draggable, Resizable Embedded Excalidraw Whiteboard Block Widget
 * for CodeMirror 6 Live Preview (`![Title](whiteboard:<id>)` or `![Title](whiteboard:<id>?h=420)`).
 *
 * UX design:
 * 1. Resting state: Lightweight dot-grid preview card showing live OSS SVG thumbnail
 *    (or blank placeholder) with zero canvas memory overhead.
 * 2. Click inside the small window: Lazily mounts the FULL interactive Excalidraw canvas
 *    in-place inside the card (drag elements, pan, zoom, draw, undo/redo, live OSS autosave).
 * 3. Click "放大全屏": Flushes any unsaved strokes from the mini window, then opens the
 *    full-screen WhiteboardStudio formal window with one-click return back to this document.
 * 4. Drag header / `⋮⋮` grip: Smoothly reorders the whiteboard block anywhere in the
 *    Markdown document (Safari/Chrome pointer-capture safe, undoable via Cmd+Z).
 * 5. Drag bottom handle: Smoothly resizes the mini window height (200px–760px) and
 *    persists `?h=<px>` directly in the Markdown link.
 */

import { StateEffect, StateField } from '@codemirror/state';
import { EditorView, WidgetType } from '@codemirror/view';
import { toast } from 'sonner';
import type { TyporaTheme } from '@/types';
import { whiteboardApi } from './whiteboardApi';
import {
  buildWhiteboardMarkdown,
  clampWhiteboardHeight,
  getWhiteboardThumbnailUrl,
  getWhiteboardThumbnailVersion,
  parseWhiteboardUri,
  WHITEBOARD_UPDATED_EVENT,
  type WhiteboardUpdatedDetail,
} from './whiteboardEmbed';
import type {
  InlineExcalidrawHandle,
  InlineWhiteboardStatus,
} from './InlineExcalidrawMount';

export interface StandaloneWhiteboardBlock {
  from: number;
  to: number;
  lineNumber: number;
  alt: string;
  boardId: string;
  height: number;
}

const STANDALONE_IMG_RE =
  /^[ \t]*!\[([^\]]*)\]\(\s*<?([^>\s)]+)>?(?:\s+["']([^"']*)["'])?\s*\)[ \t]*$/;

/**
 * Scans non-protected document lines for standalone `![Title](whiteboard:<id>)` embeds.
 */
export function findStandaloneWhiteboardBlocks(
  docText: string,
  protectedLines?: ReadonlySet<number>
): StandaloneWhiteboardBlock[] {
  const results: StandaloneWhiteboardBlock[] = [];
  const lines = docText.split('\n');
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    const lineFrom = offset;
    const lineTo = offset + rawLine.length;
    offset = lineTo + 1;

    if (protectedLines?.has(lineNum)) continue;
    if (!rawLine.includes('whiteboard:')) continue;

    const match = STANDALONE_IMG_RE.exec(rawLine);
    if (!match) continue;

    const parsed = parseWhiteboardUri(match[2]);
    if (!parsed) continue;

    results.push({
      from: lineFrom,
      to: lineTo,
      lineNumber: lineNum,
      alt: match[1],
      boardId: parsed.boardId,
      height: parsed.height,
    });
  }

  return results;
}

export const editRawWhiteboardLineEffect = StateEffect.define<number | null>();

export const rawWhiteboardEditLineField = StateField.define<number | null>({
  create() {
    return null;
  },
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(editRawWhiteboardLineEffect)) return e.value;
    }
    if (value !== null && (tr.selection || tr.docChanged)) {
      const sel = tr.state.selection.main;
      const headLine = tr.state.doc.lineAt(sel.head).number;
      const anchorLine = tr.state.doc.lineAt(sel.anchor).number;
      const minLine = Math.min(headLine, anchorLine);
      const maxLine = Math.max(headLine, anchorLine);
      if (value < minLine || value > maxLine) {
        return null;
      }
    }
    return value;
  },
});

const INTERACTIVE_MIN_HEIGHT = 440;

interface WhiteboardWidgetController {
  view: EditorView;
  wrap: HTMLElement;
  card: HTMLElement;
  stage: HTMLElement;
  img: HTMLImageElement;
  emptyState: HTMLElement;
  liveHost: HTMLElement;
  titleEl: HTMLElement;
  badgeEl: HTMLElement;
  doneBtn: HTMLButtonElement;
  expandBtn: HTMLButtonElement;
  sizeBadge: HTMLElement;
  alt: string;
  boardId: string;
  savedHeight: number;
  theme: TyporaTheme;
  interactive: boolean;
  mounting: boolean;
  expanding: boolean;
  liveHandle: InlineExcalidrawHandle | null;
  outsidePointerHandler: ((e: PointerEvent) => void) | null;
  syncFromMarkdown: (
    alt: string,
    boardId: string,
    height: number,
    theme: TyporaTheme
  ) => void;
  destroy: () => void;
}

const wbControllers = new WeakMap<HTMLElement, WhiteboardWidgetController>();

function isDarkTheme(theme: TyporaTheme): boolean {
  return theme === 'night';
}

let activeWbPopupCleanup: (() => void) | null = null;

function dismissActiveWbPopup(): void {
  if (activeWbPopupCleanup) {
    const fn = activeWbPopupCleanup;
    activeWbPopupCleanup = null;
    fn();
  }
}

/**
 * Cleanly removes a standalone whiteboard line from the CM6 document while avoiding
 * awkward leftover double blank lines. Fully undoable via Cmd/Ctrl+Z.
 */
function removeWhiteboardLineFromEditor(view: EditorView, lineNumber: number): void {
  const doc = view.state.doc;
  if (lineNumber < 1 || lineNumber > doc.lines) return;
  const line = doc.line(lineNumber);

  let delFrom = line.from;
  let delTo = line.to;

  if (lineNumber < doc.lines) {
    // Consume trailing newline
    delTo = line.to + 1;
    // If both previous and next lines are empty, also trim one redundant blank line
    if (
      lineNumber > 1 &&
      doc.line(lineNumber - 1).text.trim() === '' &&
      doc.line(lineNumber + 1).text.trim() === '' &&
      lineNumber + 1 < doc.lines
    ) {
      delTo = doc.line(lineNumber + 1).to + 1;
    }
  } else if (lineNumber > 1) {
    // Last line in document: consume preceding newline
    delFrom = line.from - 1;
  }

  view.dispatch({
    changes: { from: delFrom, to: delTo, insert: '' },
    selection: { anchor: Math.min(delFrom, doc.length - (delTo - delFrom)) },
  });
  view.focus();
}

function openWhiteboardDeleteDialog(options: {
  title: string;
  onRemoveReferenceOnly: () => Promise<void> | void;
  onDeleteWithSourceFile: () => Promise<void>;
}): void {
  dismissActiveWbPopup();

  const backdrop = document.createElement('div');
  backdrop.className = 'cm-md-wb-modal-backdrop';

  const modal = document.createElement('div');
  modal.className = 'cm-md-wb-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');

  const heading = document.createElement('div');
  heading.className = 'cm-md-wb-modal-title';
  heading.textContent = `删除白板「${options.title}」`;

  const desc = document.createElement('div');
  desc.className = 'cm-md-wb-modal-desc';
  desc.textContent =
    '请选择仅从当前 Markdown 文档中移除引用，还是连同云端 OSS 源文件一起永久删除：';

  const choices = document.createElement('div');
  choices.className = 'cm-md-wb-modal-choices';

  const removeOnlyBtn = document.createElement('button');
  removeOnlyBtn.type = 'button';
  removeOnlyBtn.className = 'cm-md-wb-choice-btn';
  removeOnlyBtn.innerHTML =
    '<div class="cm-md-wb-choice-head">仅从当前位置移除</div>' +
    '<div class="cm-md-wb-choice-sub">保留 OSS 白板源文件，稍后仍可在顶部「白板」空间找回或重新嵌入（支持 ⌘Z 撤销）</div>';

  const deleteAllBtn = document.createElement('button');
  deleteAllBtn.type = 'button';
  deleteAllBtn.className = 'cm-md-wb-choice-btn is-danger';
  deleteAllBtn.innerHTML =
    '<div class="cm-md-wb-choice-head">连同源文件一起永久删除</div>' +
    '<div class="cm-md-wb-choice-sub">从当前文档移除，并永久删除 OSS 白板空间中的 .excalidraw 源文件（不可恢复）</div>';

  choices.appendChild(removeOnlyBtn);
  choices.appendChild(deleteAllBtn);

  const footer = document.createElement('div');
  footer.className = 'cm-md-wb-modal-footer';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'cm-md-wb-modal-cancel';
  cancelBtn.textContent = '取消';
  footer.appendChild(cancelBtn);

  modal.appendChild(heading);
  modal.appendChild(desc);
  modal.appendChild(choices);
  modal.appendChild(footer);
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  let busy = false;

  const close = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    backdrop.remove();
    if (activeWbPopupCleanup === close) {
      activeWbPopupCleanup = null;
    }
  };
  activeWbPopupCleanup = close;

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && !busy) {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  };
  window.addEventListener('keydown', onKeyDown, true);

  backdrop.addEventListener('mousedown', (ev) => {
    if (ev.target === backdrop && !busy) {
      close();
    }
  });
  cancelBtn.addEventListener('click', () => {
    if (!busy) close();
  });

  removeOnlyBtn.addEventListener('click', () => {
    if (busy) return;
    busy = true;
    void Promise.resolve(options.onRemoveReferenceOnly()).finally(() => {
      busy = false;
      close();
    });
  });

  deleteAllBtn.addEventListener('click', () => {
    if (busy) return;
    busy = true;
    removeOnlyBtn.disabled = true;
    deleteAllBtn.disabled = true;
    cancelBtn.disabled = true;
    const head = deleteAllBtn.querySelector('.cm-md-wb-choice-head');
    if (head) head.textContent = '正在从云端 OSS 永久删除…';

    void options
      .onDeleteWithSourceFile()
      .then(() => {
        busy = false;
        close();
      })
      .catch(() => {
        busy = false;
        removeOnlyBtn.disabled = false;
        deleteAllBtn.disabled = false;
        cancelBtn.disabled = false;
        if (head) head.textContent = '连同源文件一起永久删除';
      });
  });
}

function openWhiteboardContextMenu(
  x: number,
  y: number,
  items: Array<
    | { type: 'separator' }
    | {
        type: 'item';
        label: string;
        danger?: boolean;
        onSelect: () => void;
      }
  >
): void {
  dismissActiveWbPopup();

  const menu = document.createElement('div');
  menu.className = 'cm-md-wb-menu';
  menu.setAttribute('role', 'menu');

  const close = () => {
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('scroll', close, true);
    menu.remove();
    if (activeWbPopupCleanup === close) {
      activeWbPopupCleanup = null;
    }
  };
  activeWbPopupCleanup = close;

  for (const entry of items) {
    if (entry.type === 'separator') {
      const sep = document.createElement('div');
      sep.className = 'cm-md-wb-menu-sep';
      menu.appendChild(sep);
      continue;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cm-md-wb-menu-item${entry.danger ? ' is-danger' : ''}`;
    btn.setAttribute('role', 'menuitem');
    btn.textContent = entry.label;
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      close();
      entry.onSelect();
    });
    menu.appendChild(btn);
  }

  document.body.appendChild(menu);

  // Clamp cleanly within viewport bounds
  const rect = menu.getBoundingClientRect();
  const clampedX = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
  const clampedY = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
  menu.style.left = `${clampedX}px`;
  menu.style.top = `${clampedY}px`;

  const onDocPointerDown = (ev: PointerEvent) => {
    if (!menu.contains(ev.target as Node)) {
      close();
    }
  };
  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      close();
    }
  };

  document.addEventListener('pointerdown', onDocPointerDown, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('scroll', close, true);
}

export class InlineWhiteboardBlockWidget extends WidgetType {
  private readonly thumbVersion: number;

  constructor(
    private readonly alt: string,
    private readonly boardId: string,
    private readonly height: number,
    private readonly from: number,
    private readonly theme: TyporaTheme
  ) {
    super();
    this.thumbVersion = getWhiteboardThumbnailVersion(boardId);
  }

  eq(other: InlineWhiteboardBlockWidget): boolean {
    return (
      other.alt === this.alt &&
      other.boardId === this.boardId &&
      other.height === this.height &&
      other.theme === this.theme &&
      other.thumbVersion === this.thumbVersion
    );
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const ctrl = wbControllers.get(dom);
    if (!ctrl || ctrl.boardId !== this.boardId) return false;
    ctrl.view = view;
    ctrl.syncFromMarkdown(this.alt, this.boardId, this.height, this.theme);
    return true;
  }

  private resolveCurrentLine(view: EditorView, dom: HTMLElement, boardId: string) {
    // 1. Try CM6 DOM-to-offset mapping first
    try {
      const pos = view.posAtDOM(dom);
      const line = view.state.doc.lineAt(Math.max(0, Math.min(pos, view.state.doc.length)));
      if (line.text.includes(`whiteboard:${boardId}`)) {
        return line;
      }
    } catch {
      // Fallback below
    }
    // 2. Try constructor's original offset
    const safePos = Math.max(0, Math.min(this.from, view.state.doc.length));
    const atFrom = view.state.doc.lineAt(safePos);
    if (atFrom.text.includes(`whiteboard:${boardId}`)) {
      return atFrom;
    }
    // 3. Scan doc lines for exact boardId token (100% immune to stale offsets)
    const doc = view.state.doc;
    for (let ln = 1; ln <= doc.lines; ln++) {
      const line = doc.line(ln);
      if (line.text.includes(`whiteboard:${boardId}`)) {
        return line;
      }
    }
    return atFrom;
  }

  toDOM(view: EditorView): HTMLElement {
    const displayTitle = this.alt.trim() || 'Excalidraw 白板';

    const wrap = document.createElement('div');
    wrap.className = 'cm-md-whiteboard-widget';
    wrap.contentEditable = 'false';
    wrap.setAttribute('data-whiteboard-id', this.boardId);

    const card = document.createElement('div');
    card.className = 'cm-md-whiteboard-card';
    wrap.appendChild(card);

    // -----------------------------------------------------------------------
    // Editorial Header (Entire left/empty area + `⋮⋮` grip is draggable!)
    // -----------------------------------------------------------------------
    const header = document.createElement('div');
    header.className = 'cm-md-whiteboard-header';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'cm-md-whiteboard-header-left';
    leftGroup.title = '按住上下拖动，调整白板在文档中的位置';

    const dragHandle = document.createElement('span');
    dragHandle.className = 'cm-md-whiteboard-drag-handle';
    dragHandle.setAttribute('aria-label', 'Drag to reorder whiteboard');
    dragHandle.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
      '<circle cx="5.5" cy="3.5" r="1.25"/><circle cx="10.5" cy="3.5" r="1.25"/>' +
      '<circle cx="5.5" cy="8" r="1.25"/><circle cx="10.5" cy="8" r="1.25"/>' +
      '<circle cx="5.5" cy="12.5" r="1.25"/><circle cx="10.5" cy="12.5" r="1.25"/>' +
      '</svg>';

    const iconBadge = document.createElement('span');
    iconBadge.className = 'cm-md-whiteboard-icon';
    iconBadge.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<polygon points="12 3 21 19 3 19 12 3"/>' +
      '</svg>';

    const titleEl = document.createElement('span');
    titleEl.className = 'cm-md-whiteboard-title';
    titleEl.textContent = displayTitle;

    const badgeEl = document.createElement('span');
    badgeEl.className = 'cm-md-whiteboard-badge';
    badgeEl.textContent = 'Excalidraw';

    leftGroup.appendChild(dragHandle);
    leftGroup.appendChild(iconBadge);
    leftGroup.appendChild(titleEl);
    leftGroup.appendChild(badgeEl);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'cm-md-whiteboard-header-right';

    const sourceBtn = document.createElement('button');
    sourceBtn.type = 'button';
    sourceBtn.className = 'cm-md-whiteboard-btn cm-md-whiteboard-btn-subtle';
    sourceBtn.textContent = '源码';
    sourceBtn.title = '编辑原始 Markdown 引用行';

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'cm-md-whiteboard-btn cm-md-whiteboard-btn-danger';
    deleteBtn.title = '移除或永久删除此白板';
    deleteBtn.setAttribute('aria-label', 'Delete whiteboard');
    deleteBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>' +
      '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>' +
      '</svg>';

    const inlineEditBtn = document.createElement('button');
    inlineEditBtn.type = 'button';
    inlineEditBtn.className = 'cm-md-whiteboard-btn cm-md-whiteboard-btn-edit';
    inlineEditBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>' +
      '</svg><span>原地编辑</span>';
    inlineEditBtn.title = '在此小窗内开启完整 Excalidraw 编辑功能';

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'cm-md-whiteboard-btn cm-md-whiteboard-btn-subtle cm-md-whiteboard-btn-done';
    doneBtn.style.display = 'none';
    doneBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg><span>完成编辑</span>';
    doneBtn.title = '保存并返回自由拖动观看模式';

    const expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'cm-md-whiteboard-btn cm-md-whiteboard-btn-primary';
    expandBtn.title = '放大进入全屏 Excalidraw 正式画板窗口';
    expandBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/>' +
      '<line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>' +
      '</svg><span>放大全屏</span>';

    rightGroup.appendChild(sourceBtn);
    rightGroup.appendChild(deleteBtn);
    rightGroup.appendChild(inlineEditBtn);
    rightGroup.appendChild(doneBtn);
    rightGroup.appendChild(expandBtn);
    header.appendChild(leftGroup);
    header.appendChild(rightGroup);
    card.appendChild(header);

    // -----------------------------------------------------------------------
    // Stage: Direct Pan/Zoom Viewer (Default) + Explicit In-Place Excalidraw Host
    // -----------------------------------------------------------------------
    const stage = document.createElement('div');
    stage.className = 'cm-md-whiteboard-stage';
    stage.style.height = `${this.height}px`;

    const viewportLayer = document.createElement('div');
    viewportLayer.className = 'cm-md-whiteboard-viewport';

    const img = document.createElement('img');
    img.className = 'cm-md-whiteboard-thumb';
    img.alt = displayTitle;
    img.draggable = false;
    img.decoding = 'async';
    img.style.display = 'none';
    viewportLayer.appendChild(img);

    const emptyState = document.createElement('div');
    emptyState.className = 'cm-md-whiteboard-empty';
    emptyState.innerHTML =
      '<div class="cm-md-whiteboard-empty-mark">' +
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="3" y="3" width="8" height="8" rx="2"/><circle cx="17.5" cy="7.5" r="4"/><polygon points="7 14 12 21 2 21 7 14"/><path d="M14 15h7v6h-7z"/>' +
      '</svg></div>' +
      '<div class="cm-md-whiteboard-empty-title">空白白板 · 点击「原地编辑」或「放大全屏」开始绘制</div>' +
      '<div class="cm-md-whiteboard-empty-sub">绘制后默认进入观看模式，支持直接拖动平移与缩放查看</div>';

    // Floating Viewer Pan/Zoom Toolbar (Bottom-Right)
    const zoomBar = document.createElement('div');
    zoomBar.className = 'cm-md-whiteboard-zoom-bar';

    const zoomOutBtn = document.createElement('button');
    zoomOutBtn.type = 'button';
    zoomOutBtn.className = 'cm-md-whiteboard-zoom-btn';
    zoomOutBtn.title = '缩小画布';
    zoomOutBtn.setAttribute('aria-label', 'Zoom out');
    zoomOutBtn.textContent = '−';

    const zoomResetBtn = document.createElement('button');
    zoomResetBtn.type = 'button';
    zoomResetBtn.className = 'cm-md-whiteboard-zoom-pct';
    zoomResetBtn.title = '重置为 100% 并居中';
    zoomResetBtn.textContent = '100%';

    const zoomInBtn = document.createElement('button');
    zoomInBtn.type = 'button';
    zoomInBtn.className = 'cm-md-whiteboard-zoom-btn';
    zoomInBtn.title = '放大画布';
    zoomInBtn.setAttribute('aria-label', 'Zoom in');
    zoomInBtn.textContent = '+';

    const fitBtn = document.createElement('button');
    fitBtn.type = 'button';
    fitBtn.className = 'cm-md-whiteboard-zoom-btn';
    fitBtn.title = '居中复位（或双击画布）';
    fitBtn.setAttribute('aria-label', 'Reset pan and zoom');
    fitBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="3"/><path d="M12 2v4"/><path d="M12 18v4"/><path d="M2 12h4"/><path d="M18 12h4"/>' +
      '</svg>';

    zoomBar.appendChild(zoomOutBtn);
    zoomBar.appendChild(zoomResetBtn);
    zoomBar.appendChild(zoomInBtn);
    zoomBar.appendChild(fitBtn);

    const liveHost = document.createElement('div');
    liveHost.className = 'cm-md-whiteboard-live-host';
    liveHost.style.display = 'none';

    const sizeBadge = document.createElement('span');
    sizeBadge.className = 'cm-md-whiteboard-size-badge';
    sizeBadge.textContent = `${this.height} px`;

    stage.appendChild(viewportLayer);
    stage.appendChild(emptyState);
    stage.appendChild(zoomBar);
    stage.appendChild(liveHost);
    stage.appendChild(sizeBadge);
    card.appendChild(stage);

    // -----------------------------------------------------------------------
    // Bottom Vertical Drag-Resize Bar (Pointer-Capture Safe)
    // -----------------------------------------------------------------------
    const resizeBar = document.createElement('div');
    resizeBar.className = 'cm-md-whiteboard-resize';
    resizeBar.title = '上下拖动调整画板小窗高度';
    const resizePill = document.createElement('span');
    resizePill.className = 'cm-md-whiteboard-resize-pill';
    resizeBar.appendChild(resizePill);
    card.appendChild(resizeBar);

    const ctrl: WhiteboardWidgetController = {
      view,
      wrap,
      card,
      stage,
      img,
      emptyState,
      liveHost,
      titleEl,
      badgeEl,
      doneBtn,
      expandBtn,
      sizeBadge,
      alt: this.alt,
      boardId: this.boardId,
      savedHeight: this.height,
      theme: this.theme,
      interactive: false,
      mounting: false,
      expanding: false,
      liveHandle: null,
      outsidePointerHandler: null,
      syncFromMarkdown: () => {},
      destroy: () => {},
    };

    const loadThumbnail = (version?: number) => {
      img.src = getWhiteboardThumbnailUrl(ctrl.boardId, version);
    };

    // -----------------------------------------------------------------------
    // Default Viewer Pan & Zoom State (No Click Needed — Drag Immediately!)
    // -----------------------------------------------------------------------
    let panX = 0;
    let panY = 0;
    let zoom = 1;
    const MIN_ZOOM = 0.25;
    const MAX_ZOOM = 5;

    const applyViewerTransform = () => {
      viewportLayer.style.transform = `translate3d(${panX.toFixed(1)}px, ${panY.toFixed(1)}px, 0) scale(${zoom.toFixed(4)})`;
      zoomResetBtn.textContent = `${Math.round(zoom * 100)}%`;
      stage.style.backgroundPosition = `${Math.round(panX)}px ${Math.round(panY)}px`;
    };

    const resetViewerTransform = () => {
      panX = 0;
      panY = 0;
      zoom = 1;
      applyViewerTransform();
    };

    const zoomByFactor = (factor: number, anchorClientX?: number, anchorClientY?: number) => {
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * factor));
      if (Math.abs(nextZoom - zoom) < 0.0005) return;

      if (typeof anchorClientX === 'number' && typeof anchorClientY === 'number') {
        const rect = stage.getBoundingClientRect();
        const cx = anchorClientX - (rect.left + rect.width / 2);
        const cy = anchorClientY - (rect.top + rect.height / 2);
        const ratio = nextZoom / zoom;
        panX = cx - (cx - panX) * ratio;
        panY = cy - (cy - panY) * ratio;
      }
      zoom = nextZoom;
      applyViewerTransform();
    };

    img.onload = () => {
      if (img.naturalWidth > 0 && !ctrl.interactive) {
        img.style.display = 'block';
        emptyState.style.display = 'none';
        card.classList.add('has-preview');
      }
    };
    img.onerror = () => {
      if (!ctrl.interactive) {
        img.style.display = 'none';
        emptyState.style.display = 'flex';
        card.classList.remove('has-preview');
      }
    };
    loadThumbnail(this.thumbVersion);

    const onBoardUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<WhiteboardUpdatedDetail>).detail;
      if (!detail || detail.boardId !== ctrl.boardId) return;
      if (detail.title && detail.title.trim()) {
        titleEl.textContent = detail.title.trim();
      }
      if (!ctrl.interactive) {
        loadThumbnail(detail.version);
      }
    };
    window.addEventListener(WHITEBOARD_UPDATED_EVENT, onBoardUpdated);

    const updateStatusBadge = (status: InlineWhiteboardStatus) => {
      if (!ctrl.interactive) {
        badgeEl.textContent = 'Excalidraw';
        badgeEl.classList.remove('is-live');
        return;
      }
      badgeEl.classList.add('is-live');
      if (status === 'loading') badgeEl.textContent = '加载中…';
      else if (status === 'saving') badgeEl.textContent = '保存中…';
      else if (status === 'dirty') badgeEl.textContent = '未保存';
      else if (status === 'error') badgeEl.textContent = '保存异常';
      else badgeEl.textContent = '交互中 · 已同步';
    };

    const exitInteractiveMode = async () => {
      if (!ctrl.interactive && !ctrl.mounting) return;
      if (ctrl.outsidePointerHandler) {
        document.removeEventListener('pointerdown', ctrl.outsidePointerHandler, true);
        ctrl.outsidePointerHandler = null;
      }
      const handle = ctrl.liveHandle;
      ctrl.interactive = false;
      ctrl.mounting = false;
      ctrl.liveHandle = null;

      if (handle) {
        try {
          await handle.flushSave();
        } catch {
          // Ignore flush error on exit
        }
        handle.dispose();
      }

      liveHost.style.display = 'none';
      liveHost.innerHTML = '';
      card.classList.remove('is-interactive');
      doneBtn.style.display = 'none';
      inlineEditBtn.style.display = 'inline-flex';
      viewportLayer.style.display = 'flex';
      stage.style.height = `${ctrl.savedHeight}px`;
      updateStatusBadge('saved');
      loadThumbnail(getWhiteboardThumbnailVersion(ctrl.boardId) || Date.now());
    };

    const enterInteractiveMode = () => {
      if (ctrl.interactive || ctrl.mounting) return;
      ctrl.interactive = true;
      ctrl.mounting = true;
      card.classList.add('is-interactive');
      inlineEditBtn.style.display = 'none';
      doneBtn.style.display = 'inline-flex';
      viewportLayer.style.display = 'none';
      img.style.display = 'none';
      emptyState.style.display = 'none';
      liveHost.style.display = 'block';
      liveHost.innerHTML =
        '<div class="cm-md-whiteboard-live-loading">正在启动 Excalidraw 交互画板…</div>';

      // Give interactive Excalidraw comfortable height if preview card was compact
      const activeHeight = Math.max(ctrl.savedHeight, INTERACTIVE_MIN_HEIGHT);
      stage.style.height = `${activeHeight}px`;
      updateStatusBadge('loading');

      const onOutsidePointerDown = (ev: PointerEvent) => {
        const target = ev.target as HTMLElement | null;
        if (!target) return;
        if (card.contains(target)) return;
        // Never collapse when interacting with Excalidraw's portaled popups/menus/dialogs
        if (
          target.closest(
            '.excalidraw, .excalidraw-modal-container, .Island, .popover, [data-radix-popper-content-wrapper]'
          )
        ) {
          return;
        }
        void exitInteractiveMode();
      };
      ctrl.outsidePointerHandler = onOutsidePointerDown;
      document.addEventListener('pointerdown', onOutsidePointerDown, true);

      void import('./InlineExcalidrawMount')
        .then(({ mountInlineExcalidraw }) => {
          if (!ctrl.interactive || !wrap.isConnected) return;
          liveHost.innerHTML = '';
          ctrl.mounting = false;
          ctrl.liveHandle = mountInlineExcalidraw(liveHost, {
            boardId: ctrl.boardId,
            isDark: isDarkTheme(ctrl.theme),
            locale: 'zh-CN',
            onStatusChange: (status) => updateStatusBadge(status),
            onTitleLoaded: (loadedTitle) => {
              if (loadedTitle && !ctrl.alt.trim()) {
                titleEl.textContent = loadedTitle;
              }
            },
          });
        })
        .catch(() => {
          void exitInteractiveMode();
        });
    };

    const triggerExpandFullscreen = async () => {
      if (ctrl.expanding) return;
      ctrl.expanding = true;
      try {
        if (ctrl.interactive || ctrl.mounting) {
          await exitInteractiveMode();
        }
        ctrl.view.dom.dispatchEvent(
          new CustomEvent('typomark:whiteboard-open', {
            bubbles: true,
            detail: {
              boardId: ctrl.boardId,
              title: ctrl.alt.trim() || titleEl.textContent || undefined,
            },
          })
        );
      } finally {
        ctrl.expanding = false;
      }
    };

    const removeReferenceOnly = async () => {
      if (ctrl.interactive || ctrl.mounting) {
        await exitInteractiveMode();
      }
      const line = this.resolveCurrentLine(ctrl.view, wrap, ctrl.boardId);
      removeWhiteboardLineFromEditor(ctrl.view, line.number);
      toast.success(`已从当前文档移除白板「${titleEl.textContent || displayTitle}」（源文件仍保留在白板空间）`);
    };

    const deleteWithSourceFile = async () => {
      if (ctrl.interactive || ctrl.mounting) {
        await exitInteractiveMode();
      }
      try {
        await whiteboardApi.remove(ctrl.boardId);
      } catch (err) {
        toast.error(
          err instanceof Error ? `删除 OSS 源文件失败：${err.message}` : '删除 OSS 源文件失败'
        );
        throw err;
      }
      const line = this.resolveCurrentLine(ctrl.view, wrap, ctrl.boardId);
      removeWhiteboardLineFromEditor(ctrl.view, line.number);
      toast.success(`已移除并永久删除白板「${titleEl.textContent || displayTitle}」源文件`);
    };

    const openDeletePrompt = () => {
      openWhiteboardDeleteDialog({
        title: titleEl.textContent || displayTitle,
        onRemoveReferenceOnly: removeReferenceOnly,
        onDeleteWithSourceFile: deleteWithSourceFile,
      });
    };

    // Dedicated right-click context menu for whiteboard card (replaces generic text menu)
    card.addEventListener('contextmenu', (e) => {
      // Let Excalidraw's own canvas context menu work when actively editing inside the canvas
      if (
        ctrl.interactive &&
        (e.target as HTMLElement | null)?.closest('.cm-md-whiteboard-live-host')
      ) {
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      openWhiteboardContextMenu(e.clientX, e.clientY, [
        {
          type: 'item',
          label: ctrl.interactive ? '完成原地编辑' : '原地编辑画板',
          onSelect: () => {
            if (ctrl.interactive) {
              void exitInteractiveMode();
            } else {
              enterInteractiveMode();
            }
          },
        },
        {
          type: 'item',
          label: '放大进入全屏窗口',
          onSelect: () => {
            void triggerExpandFullscreen();
          },
        },
        {
          type: 'item',
          label: '编辑 Markdown 源码',
          onSelect: () => {
            void exitInteractiveMode().then(() => {
              const line = this.resolveCurrentLine(ctrl.view, wrap, ctrl.boardId);
              ctrl.view.dispatch({
                effects: editRawWhiteboardLineEffect.of(line.number),
                selection: { anchor: line.from },
                scrollIntoView: true,
              });
              ctrl.view.focus();
            });
          },
        },
        { type: 'separator' },
        {
          type: 'item',
          label: '仅从当前位置移除',
          onSelect: () => {
            void removeReferenceOnly();
          },
        },
        {
          type: 'item',
          label: '连同源文件一起删除…',
          danger: true,
          onSelect: () => {
            openDeletePrompt();
          },
        },
      ]);
    });

    // Isolate pointer/mouse events inside widget from CM6
    wrap.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });

    sourceBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void exitInteractiveMode().then(() => {
        const line = this.resolveCurrentLine(ctrl.view, wrap, ctrl.boardId);
        ctrl.view.dispatch({
          effects: editRawWhiteboardLineEffect.of(line.number),
          selection: { anchor: line.from },
          scrollIntoView: true,
        });
        ctrl.view.focus();
      });
    });

    deleteBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openDeletePrompt();
    });

    inlineEditBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      enterInteractiveMode();
    });

    doneBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void exitInteractiveMode();
    });

    expandBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void triggerExpandFullscreen();
    });

    // Viewer Zoom Bar Buttons
    zoomBar.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    zoomOutBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      zoomByFactor(0.8);
    });
    zoomInBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      zoomByFactor(1.25);
    });
    zoomResetBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      resetViewerTransform();
    });
    fitBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      resetViewerTransform();
    });

    let interactingChrome = false;

    // Default Watch/Viewer Mode: Direct Drag-to-Pan & Pinch/Cmd+Wheel Zoom!
    // Never enters full edit mode on click — only when clicking "原地编辑" button!
    stage.addEventListener('pointerdown', (e) => {
      if (ctrl.interactive || interactingChrome) return;
      if (e.button !== 0) return;
      if ((e.target as HTMLElement | null)?.closest('.cm-md-whiteboard-zoom-bar, button')) {
        return;
      }

      // If completely blank (no preview yet), clicking empty canvas gently opens inline editor
      if (!card.classList.contains('has-preview')) {
        e.preventDefault();
        e.stopPropagation();
        enterInteractiveMode();
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      try {
        stage.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported capture
      }

      const startX = e.clientX;
      const startY = e.clientY;
      const startPanX = panX;
      const startPanY = panY;
      stage.classList.add('is-panning');

      const onPanMove = (moveEv: PointerEvent) => {
        panX = startPanX + (moveEv.clientX - startX);
        panY = startPanY + (moveEv.clientY - startY);
        applyViewerTransform();
      };

      const finishPan = (upEv: PointerEvent) => {
        stage.removeEventListener('pointermove', onPanMove);
        stage.removeEventListener('pointerup', finishPan);
        stage.removeEventListener('pointercancel', finishPan);
        try {
          if (stage.hasPointerCapture(upEv.pointerId)) {
            stage.releasePointerCapture(upEv.pointerId);
          }
        } catch {
          // Ignore
        }
        stage.classList.remove('is-panning');
      };

      stage.addEventListener('pointermove', onPanMove);
      stage.addEventListener('pointerup', finishPan);
      stage.addEventListener('pointercancel', finishPan);
    });

    // Double-click in watch mode resets pan & zoom cleanly back to 100% centered
    stage.addEventListener('dblclick', (e) => {
      if (ctrl.interactive || !card.classList.contains('has-preview')) return;
      if ((e.target as HTMLElement | null)?.closest('.cm-md-whiteboard-zoom-bar, button')) return;
      e.preventDefault();
      e.stopPropagation();
      resetViewerTransform();
    });

    // Pinch-to-zoom (trackpad sends ctrlKey:true) or Cmd/Ctrl + Wheel zooms around cursor;
    // normal vertical mouse-wheel scrolling passes straight through to the Markdown document!
    stage.addEventListener(
      'wheel',
      (e) => {
        if (ctrl.interactive || !card.classList.contains('has-preview')) return;
        if (!(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        e.stopPropagation();
        const factor = Math.exp(-e.deltaY * 0.008);
        zoomByFactor(factor, e.clientX, e.clientY);
      },
      { passive: false }
    );

    // -----------------------------------------------------------------------
    // 1. Vertical Resize Handle (with setPointerCapture for rock-solid Safari/Chrome drag)
    // -----------------------------------------------------------------------
    resizeBar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      interactingChrome = true;
      try {
        resizeBar.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported capture
      }

      const startY = e.clientY;
      const startHeight = stage.getBoundingClientRect().height || ctrl.savedHeight;
      let latestHeight = clampWhiteboardHeight(startHeight);
      card.classList.add('is-resizing');
      sizeBadge.textContent = `${latestHeight} px`;

      const onMove = (moveEvent: PointerEvent) => {
        const delta = moveEvent.clientY - startY;
        latestHeight = clampWhiteboardHeight(startHeight + delta);
        stage.style.height = `${latestHeight}px`;
        sizeBadge.textContent = `${latestHeight} px`;
      };

      const finishResize = (upEvent: PointerEvent) => {
        resizeBar.removeEventListener('pointermove', onMove);
        resizeBar.removeEventListener('pointerup', finishResize);
        resizeBar.removeEventListener('pointercancel', finishResize);
        try {
          if (resizeBar.hasPointerCapture(upEvent.pointerId)) {
            resizeBar.releasePointerCapture(upEvent.pointerId);
          }
        } catch {
          // Ignore
        }
        card.classList.remove('is-resizing');
        window.setTimeout(() => {
          interactingChrome = false;
        }, 40);

        if (latestHeight === ctrl.savedHeight) return;
        ctrl.savedHeight = latestHeight;

        const line = this.resolveCurrentLine(ctrl.view, wrap, ctrl.boardId);
        const match = /!\[([^\]]*)\]\(\s*<?([^>\s)]+)>?(?:\s+["']([^"']*)["'])?\s*\)/.exec(
          line.text
        );
        if (!match) return;
        const parsed = parseWhiteboardUri(match[2]);
        if (!parsed || parsed.boardId !== ctrl.boardId) return;
        const replacement = buildWhiteboardMarkdown(
          match[1] || ctrl.alt,
          ctrl.boardId,
          latestHeight
        );
        const matchFrom = line.from + match.index;
        const matchTo = matchFrom + match[0].length;
        ctrl.view.dispatch({
          changes: { from: matchFrom, to: matchTo, insert: replacement },
        });
      };

      resizeBar.addEventListener('pointermove', onMove);
      resizeBar.addEventListener('pointerup', finishResize);
      resizeBar.addEventListener('pointercancel', finishResize);
    });

    // -----------------------------------------------------------------------
    // 2. Drag-to-Reorder Card Anywhere in Markdown (Whole Header Left + Grip!)
    // -----------------------------------------------------------------------
    leftGroup.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      interactingChrome = true;
      try {
        leftGroup.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }

      const startX = e.clientX;
      const startY = e.clientY;
      let dragStarted = false;

      const origLine = this.resolveCurrentLine(ctrl.view, wrap, ctrl.boardId);
      const origLineNum = origLine.number;
      const origLineText = origLine.text;

      let ghost: HTMLDivElement | null = null;
      let dropLine: HTMLDivElement | null = null;
      let targetLineNum: number | null = null;
      let insertAfter = false;

      const startVisualDrag = (cx: number, cy: number) => {
        dragStarted = true;
        card.classList.add('is-dragging');
        ghost = document.createElement('div');
        ghost.className = 'cm-md-whiteboard-drag-ghost';
        ghost.textContent = `↕ 移动白板「${titleEl.textContent || displayTitle}」`;
        ghost.style.left = `${cx + 14}px`;
        ghost.style.top = `${cy - 16}px`;
        document.body.appendChild(ghost);

        dropLine = document.createElement('div');
        dropLine.className = 'cm-md-whiteboard-drop-line';
        dropLine.style.display = 'none';
        document.body.appendChild(dropLine);
      };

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
        const lineMid = lineTop + Math.max(12, block.height / 2);
        const after = clientY > lineMid;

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
          if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4) {
            return;
          }
          startVisualDrag(moveEvent.clientX, moveEvent.clientY);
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
        window.setTimeout(() => {
          interactingChrome = false;
        }, 40);

        if (!dragStarted || targetLineNum === null) return;
        const doc = ctrl.view.state.doc;
        if (origLineNum < 1 || origLineNum > doc.lines) return;

        let destIdx = insertAfter ? targetLineNum : targetLineNum - 1;
        const origIdx = origLineNum - 1;
        if (destIdx === origIdx || destIdx === origIdx + 1) {
          return;
        }

        const lines = doc.toString().split('\n');
        const [moved] = lines.splice(origIdx, 1);
        if (destIdx > origIdx) destIdx -= 1;
        const clampedDest = Math.max(0, Math.min(destIdx, lines.length));
        lines.splice(clampedDest, 0, moved ?? origLineText);

        const nextText = lines.join('\n');
        if (nextText === doc.toString()) return;

        const afterLineNum = Math.min(clampedDest + 2, lines.length);
        let nextCursorOffset = 0;
        for (let i = 0; i < afterLineNum - 1; i++) {
          nextCursorOffset += lines[i].length + 1;
        }

        ctrl.view.dispatch({
          changes: { from: 0, to: doc.length, insert: nextText },
          selection: { anchor: Math.min(nextCursorOffset, nextText.length) },
          scrollIntoView: true,
        });
      };

      leftGroup.addEventListener('pointermove', onMove);
      leftGroup.addEventListener('pointerup', finishDrag);
      leftGroup.addEventListener('pointercancel', finishDrag);
    });

    ctrl.syncFromMarkdown = (nextAlt, nextBoardId, nextHeight, nextTheme) => {
      ctrl.alt = nextAlt;
      ctrl.boardId = nextBoardId;
      ctrl.savedHeight = nextHeight;
      const prevDark = isDarkTheme(ctrl.theme);
      ctrl.theme = nextTheme;

      titleEl.textContent = nextAlt.trim() || 'Excalidraw 白板';

      if (ctrl.interactive) {
        if (isDarkTheme(nextTheme) !== prevDark) {
          ctrl.liveHandle?.setTheme(isDarkTheme(nextTheme));
        }
        stage.style.height = `${Math.max(nextHeight, INTERACTIVE_MIN_HEIGHT)}px`;
      } else {
        stage.style.height = `${nextHeight}px`;
        loadThumbnail(getWhiteboardThumbnailVersion(nextBoardId));
      }
    };

    ctrl.destroy = () => {
      window.removeEventListener(WHITEBOARD_UPDATED_EVENT, onBoardUpdated);
      if (ctrl.outsidePointerHandler) {
        document.removeEventListener('pointerdown', ctrl.outsidePointerHandler, true);
        ctrl.outsidePointerHandler = null;
      }
      if (ctrl.liveHandle) {
        ctrl.liveHandle.dispose();
        ctrl.liveHandle = null;
      }
      ctrl.interactive = false;
      ctrl.mounting = false;
    };

    wbControllers.set(wrap, ctrl);
    return wrap;
  }

  destroy(dom: HTMLElement): void {
    const ctrl = wbControllers.get(dom);
    if (ctrl) {
      ctrl.destroy();
      wbControllers.delete(dom);
    }
  }

  ignoreEvent(): boolean {
    return true;
  }
}
