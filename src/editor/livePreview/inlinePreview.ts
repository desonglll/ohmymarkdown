import { EditorSelection, EditorState, type Extension, type Range } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import katex from 'katex';
import { documentStructureField } from './blockWidgets';
import {
  scanDocumentStructure,
  type DocumentStructure,
  type FencedCodeBlock,
} from './documentAnalysis';
import { EMOJI_MAP } from './emojiMap';
import {
  caretIntersectsRange,
  caretOrHiddenPartSelectionIntersectsRange,
  caretOrInnerSelectionIntersectsRange,
  caretOrInteriorSelectionIntersectsRange,
  getCaretLineNumbers,
  livePreviewOptionsFacet,
  type ResolvedLivePreviewOptions,
} from './livePreviewConfig';
import {
  countPrecedingBackslashes,
  findInlineMathSpans,
  parseMarkdownTables,
  type ParsedTable,
} from './tableParser';
import { parseWhiteboardUri } from '../../features/whiteboard/whiteboardEmbed';
import { findNotesCommentRange } from '../notes/noteStore';
import {
  computeMovedLineDocument,
  formatImageWidthCss,
  MIN_IMAGE_WIDTH_PX,
  parseImageSpec,
  rewriteMarkdownImageMeta,
  rewriteMarkdownImageWidth,
  type ImageWidthSpec,
} from '../../utils/imageSize';
import {
  getCachedDirectOssUrl,
  invalidateDirectOssUrl,
  isOssMediaUrl,
} from '../../utils/mediaUpload';

// ---------------------------------------------------------------------------
// Constants & Patterns
// ---------------------------------------------------------------------------

type CalloutType = 'note' | 'tip' | 'important' | 'warning' | 'caution';

const CALLOUT_META: Record<CalloutType, { label: string; iconSvg: string }> = {
  note: {
    label: 'Note',
    iconSvg:
      '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>',
  },
  tip: {
    label: 'Tip',
    iconSvg:
      '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z"/></svg>',
  },
  important: {
    label: 'Important',
    iconSvg:
      '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/></svg>',
  },
  warning: {
    label: 'Warning',
    iconSvg:
      '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/></svg>',
  },
  caution: {
    label: 'Caution',
    iconSvg:
      '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>',
  },
};

const ATX_HEADING_RE = /^([ \t]{0,3})(#{1,6})([ \t]+)(.*)$/;
const CALLOUT_START_RE =
  /^([ \t]{0,3}>[ \t]?)\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+(.*))?$/i;
const BLOCKQUOTE_RE = /^([ \t]{0,3}(?:>[ \t]?)+)/;
const TASK_LIST_RE = /^([ \t]*)([-*+][ \t]+\[([ xX])\])([ \t]+|$)/;
const UL_RE = /^([ \t]*)([-*+])([ \t]+)/;
const UNICODE_BULLET_RE = /^([ \t]*)([•·◦▪])([ \t]*)(?=[^\s•·◦▪])/;
const OL_RE = /^([ \t]*)(\d+[.)])([ \t]+)/;
const FOOTNOTE_DEF_RE = /^[ \t]{0,3}(\[\^([^\]]+)\]:)([ \t]*)/;
const REF_LINK_DEF_RE = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]+<?([^>\s]+)>?(?:[ \t]+["'(]([^"')]+)["')])?[ \t]*$/;
const DEF_LIST_LINE_RE = /^([ \t]{0,3}:[ \t]+)/;

// Cache resolved idb:// image URLs so re-renders have zero flicker
const resolvedImageUrlCache = new Map<string, string>();

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

class TaskCheckboxWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly checkCharPos: number
  ) {
    super();
  }

  eq(other: TaskCheckboxWidget): boolean {
    return (
      other.checked === this.checked &&
      other.checkCharPos === this.checkCharPos
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const label = document.createElement('span');
    label.className = 'cm-md-task-checkbox-wrap';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'cm-md-task-checkbox';
    input.checked = this.checked;
    input.setAttribute('aria-label', this.checked ? 'Completed task' : 'Incomplete task');

    input.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    input.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const docLen = view.state.doc.length;
      if (this.checkCharPos >= 0 && this.checkCharPos < docLen) {
        const nextChar = this.checked ? ' ' : 'x';
        view.dispatch({
          changes: {
            from: this.checkCharPos,
            to: this.checkCharPos + 1,
            insert: nextChar,
          },
        });
      }
    });

    label.appendChild(input);
    return label;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class BulletDotWidget extends WidgetType {
  constructor(private readonly depth: number) {
    super();
  }

  eq(other: BulletDotWidget): boolean {
    return other.depth === this.depth;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    const level = this.depth % 3;
    span.className = `cm-md-bullet cm-md-bullet-d${level}`;
    span.dataset.depth = String(level);
    span.setAttribute('aria-hidden', 'true');
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class OrderedListMarkerWidget extends WidgetType {
  constructor(private readonly marker: string) {
    super();
  }

  eq(other: OrderedListMarkerWidget): boolean {
    return other.marker === this.marker;
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-md-ol-marker';
    span.style.whiteSpace = 'nowrap';
    span.textContent = this.marker;
    span.setAttribute('role', 'button');
    span.setAttribute('aria-label', `Ordered list ${this.marker}`);
    span.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
    });
    span.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      let pos = 0;
      try {
        pos = view.posAtDOM(span);
      } catch {
        return;
      }
      const clamped = Math.max(0, Math.min(pos, view.state.doc.length));
      const lineNumber = view.state.doc.lineAt(clamped).number;
      const rect = span.getBoundingClientRect();
      view.dom.dispatchEvent(
        new CustomEvent('typomark:ol-marker-click', {
          bubbles: true,
          detail: { lineNumber, rect },
        })
      );
    });
    return span;
  }

  ignoreEvent(event: Event): boolean {
    return event.type === 'mousedown' || event.type === 'click';
  }
}

class CalloutHeaderWidget extends WidgetType {
  constructor(
    private readonly type: CalloutType,
    private readonly title: string
  ) {
    super();
  }

  eq(other: CalloutHeaderWidget): boolean {
    return other.type === this.type && other.title === this.title;
  }

  toDOM(): HTMLElement {
    const meta = CALLOUT_META[this.type];
    const span = document.createElement('span');
    span.className = `cm-md-callout-title cm-md-callout-title-${this.type}`;

    const icon = document.createElement('span');
    icon.className = 'cm-md-callout-icon';
    icon.innerHTML = meta.iconSvg;

    const text = document.createElement('span');
    text.textContent = this.title || meta.label;

    span.append(icon, text);
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class CodeFenceToolbarWidget extends WidgetType {
  constructor(
    private readonly language: string,
    private readonly code: string,
    private readonly fenceLineFrom: number,
    private readonly fenceLineTo: number,
    private readonly fencePrefix: string,
    private readonly compact: boolean
  ) {
    super();
  }

  eq(other: CodeFenceToolbarWidget): boolean {
    return (
      other.language === this.language &&
      other.code === this.code &&
      other.fenceLineFrom === this.fenceLineFrom &&
      other.fenceLineTo === this.fenceLineTo &&
      other.compact === this.compact
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement('span');
    bar.className = this.compact
      ? 'cm-md-code-toolbar cm-md-code-toolbar-inline'
      : 'cm-md-code-toolbar';

    // Editable language badge
    const langInput = document.createElement('input');
    langInput.type = 'text';
    langInput.className = 'cm-md-code-lang-input';
    langInput.value = this.language;
    langInput.placeholder = 'text';
    langInput.setAttribute('aria-label', 'Code block language');
    langInput.size = Math.max(4, (this.language || 'text').length + 1);

    const commitLang = (): void => {
      const nextLang = langInput.value.trim();
      if (nextLang === this.language) return;
      const replacement = `${this.fencePrefix}${nextLang}`;
      view.dispatch({
        changes: {
          from: this.fenceLineFrom,
          to: this.fenceLineTo,
          insert: replacement,
        },
      });
    };

    langInput.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });
    langInput.addEventListener('input', () => {
      langInput.size = Math.max(5, langInput.value.length + 1);
    });
    langInput.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        commitLang();
        langInput.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        langInput.value = this.language;
        langInput.blur();
      }
    });
    langInput.addEventListener('blur', commitLang);

    // Copy button
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'cm-md-code-copy-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.title = 'Copy code block';

    copyBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    copyBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const copyText = this.code;
      const markCopied = (): void => {
        copyBtn.textContent = 'Copied!';
        copyBtn.classList.add('is-copied');
        setTimeout(() => {
          copyBtn.textContent = 'Copy';
          copyBtn.classList.remove('is-copied');
        }, 1600);
      };

      if (navigator?.clipboard?.writeText) {
        void navigator.clipboard.writeText(copyText).then(markCopied).catch(() => {
          fallbackCopyText(copyText);
          markCopied();
        });
      } else {
        fallbackCopyText(copyText);
        markCopied();
      }
    });

    bar.append(langInput, copyBtn);
    return bar;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function fallbackCopyText(text: string): void {
  if (typeof document === 'undefined') return;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } catch {
    // ignore
  }
  ta.remove();
}

function isRangeInsideSelection(state: EditorState, from: number, to: number): boolean {
  for (const r of state.selection.ranges) {
    if (!r.empty && r.from < to && r.to > from) {
      return true;
    }
  }
  return false;
}

class InlineMathWidget extends WidgetType {
  constructor(
    private readonly tex: string,
    private readonly from: number,
    private readonly selected = false
  ) {
    super();
  }

  eq(other: InlineMathWidget): boolean {
    return (
      other.tex === this.tex &&
      other.from === this.from &&
      other.selected === this.selected
    );
  }

  updateDOM(dom: HTMLElement): boolean {
    if (dom.dataset.tex !== this.tex || dom.dataset.from !== String(this.from)) {
      return false;
    }
    dom.classList.toggle('cm-md-selected', this.selected);
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span');
    span.dataset.tex = this.tex;
    span.dataset.from = String(this.from);
    span.className = this.selected ? 'cm-md-math-inline cm-md-selected' : 'cm-md-math-inline';
    try {
      span.innerHTML = katex.renderToString(this.tex, {
        displayMode: false,
        throwOnError: false,
        trust: false,
      });
    } catch {
      span.textContent = `$${this.tex}$`;
    }

    span.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = Math.min(this.from + 1, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos } });
      view.focus();
    });

    return span;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class InlineImageWidget extends WidgetType {
  constructor(
    private readonly alt: string,
    private readonly src: string,
    private readonly title: string | undefined,
    private readonly from: number,
    private readonly to: number,
    private readonly isStandalone: boolean,
    private readonly getImageUrl?: ResolvedLivePreviewOptions['getImageUrl']
  ) {
    super();
  }

  eq(other: InlineImageWidget): boolean {
    return (
      other.alt === this.alt &&
      other.src === this.src &&
      other.title === this.title &&
      other.from === this.from &&
      other.to === this.to &&
      other.isStandalone === this.isStandalone
    );
  }

  private commitWidth(view: EditorView, nextWidth: ImageWidthSpec | null): void {
    const docLen = view.state.doc.length;
    if (this.from < 0 || this.to > docLen || this.from >= this.to) return;
    const currentToken = view.state.sliceDoc(this.from, this.to);
    const rewritten = rewriteMarkdownImageWidth(currentToken, nextWidth);
    if (!rewritten || rewritten === currentToken) return;
    view.dispatch({
      changes: { from: this.from, to: this.to, insert: rewritten },
      userEvent: 'input.image.resize',
    });
  }

  private commitMeta(view: EditorView, nextAlt: string, nextTitle: string): void {
    const docLen = view.state.doc.length;
    if (this.from < 0 || this.to > docLen || this.from >= this.to) return;
    const currentToken = view.state.sliceDoc(this.from, this.to);
    const rewritten = rewriteMarkdownImageMeta(currentToken, {
      alt: nextAlt,
      title: nextTitle,
    });
    if (!rewritten || rewritten === currentToken) return;
    view.dispatch({
      changes: { from: this.from, to: this.to, insert: rewritten },
      userEvent: 'input.image.meta',
    });
  }

  toDOM(view: EditorView): HTMLElement {
    const parsed = parseImageSpec(this.alt, this.src);
    const displayAlt = parsed.displayAlt;
    const canonicalSrc = parsed.cleanSrc;
    const widthCss = formatImageWidthCss(parsed.width);

    const wrap = document.createElement('span');
    wrap.className = this.isStandalone
      ? 'cm-md-image-widget cm-md-image-block'
      : 'cm-md-image-widget cm-md-image-inline';

    const frame = document.createElement('span');
    frame.className = widthCss ? 'cm-md-image-frame is-sized' : 'cm-md-image-frame';
    if (widthCss) {
      frame.style.width = widthCss;
    }

    const img = document.createElement('img');
    img.className = 'cm-md-image-el';
    img.alt = displayAlt;
    if (this.title) img.title = this.title;
    img.loading = 'lazy';
    img.draggable = false;

    const isPrivateOss = isOssMediaUrl(canonicalSrc);
    let retriedOss = false;
    let suppressNextClick = false;

    const showBroken = (): void => {
      wrap.innerHTML = '';
      const placeholder = document.createElement('span');
      placeholder.className = 'cm-md-image-broken';
      placeholder.textContent = `🖼 ${displayAlt || canonicalSrc || 'Image unavailable'}`;
      placeholder.title = `Failed to load image: ${canonicalSrc}`;
      wrap.appendChild(placeholder);
      view.requestMeasure();
    };

    const applySrc = (resolved: string | null): void => {
      if (!resolved) {
        showBroken();
        return;
      }
      img.src = resolved;
    };

    img.addEventListener('load', () => {
      view.requestMeasure();
    });
    img.addEventListener('error', () => {
      // If a cached/presigned OSS URL expired (e.g. after laptop sleep), refresh once cleanly
      if (isPrivateOss && !retriedOss && this.getImageUrl) {
        retriedOss = true;
        invalidateDirectOssUrl(canonicalSrc);
        const retryResult = this.getImageUrl(canonicalSrc);
        if (retryResult && typeof (retryResult as Promise<string | null>).then === 'function') {
          void (retryResult as Promise<string | null>).then((freshUrl) => {
            if (freshUrl && freshUrl !== img.src) {
              img.src = freshUrl;
            } else {
              showBroken();
            }
          });
          return;
        }
        if (typeof retryResult === 'string' && retryResult && retryResult !== img.src) {
          img.src = retryResult;
          return;
        }
      }
      showBroken();
    });

    if (isPrivateOss) {
      const cachedOss = getCachedDirectOssUrl(canonicalSrc);
      if (cachedOss) {
        img.src = cachedOss;
      } else if (this.getImageUrl) {
        const result = this.getImageUrl(canonicalSrc);
        if (result && typeof (result as Promise<string | null>).then === 'function') {
          void (result as Promise<string | null>).then((url) => {
            applySrc(url);
          });
        } else {
          applySrc(result as string | null);
        }
      } else {
        img.src = canonicalSrc;
      }
    } else {
      const cached = resolvedImageUrlCache.get(canonicalSrc);
      if (cached) {
        img.src = cached;
      } else if (
        this.getImageUrl &&
        (canonicalSrc.startsWith('idb://') || !/^(https?:|data:|blob:)/i.test(canonicalSrc))
      ) {
        const result = this.getImageUrl(canonicalSrc);
        if (result && typeof (result as Promise<string | null>).then === 'function') {
          void (result as Promise<string | null>).then((url) => {
            if (url) resolvedImageUrlCache.set(canonicalSrc, url);
            applySrc(url);
          });
        } else {
          const syncUrl = result as string | null;
          if (syncUrl) {
            resolvedImageUrlCache.set(canonicalSrc, syncUrl);
            img.src = syncUrl;
          } else if (/^(https?:|data:|blob:|\/|\.)/i.test(canonicalSrc)) {
            img.src = canonicalSrc;
          } else {
            showBroken();
          }
        }
      } else {
        img.src = canonicalSrc;
      }
    }

    frame.appendChild(img);

    // Live floating size readout badge (visible only while actively dragging)
    const sizeBadge = document.createElement('span');
    sizeBadge.className = 'cm-md-image-size-badge';
    frame.appendChild(sizeBadge);

    // Notion-grade left & right pill resize handles (zero clutter at rest, appear on hover)
    const createResizeHandle = (side: 'left' | 'right'): HTMLButtonElement => {
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = `cm-md-image-handle cm-md-image-handle-${side}`;
      handle.title = '左右拖动调整图片大小 · 双击还原原始尺寸';
      handle.setAttribute('aria-label', side === 'left' ? '拖动左侧调整图片大小' : '拖动右侧调整图片大小');

      handle.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });

      handle.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.commitWidth(view, null);
      });

      handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();

        const startX = e.clientX;
        const startWidth = Math.max(
          MIN_IMAGE_WIDTH_PX,
          Math.round(frame.getBoundingClientRect().width || img.getBoundingClientRect().width || 320)
        );
        const containerEl =
          (wrap.closest('.cm-line') as HTMLElement | null) ??
          (wrap.parentElement as HTMLElement | null) ??
          view.contentDOM;
        const maxWidth = Math.max(
          MIN_IMAGE_WIDTH_PX,
          Math.floor(containerEl.getBoundingClientRect().width || 760)
        );
        // Standalone images are center-aligned, so multiplying delta by 2 keeps the handle
        // glued 1:1 under the user's pointer!
        const factor = this.isStandalone ? 2 : 1;
        const direction = side === 'right' ? 1 : -1;

        let latestWidthPx = startWidth;
        let snappedFull = false;
        let moved = false;

        frame.classList.add('is-resizing', 'is-sized');
        try {
          handle.setPointerCapture(e.pointerId);
        } catch {
          // Pointer capture may fail in synthetic test environments
        }

        const updateReadout = (px: number, full: boolean) => {
          const pct = Math.min(100, Math.max(1, Math.round((px / maxWidth) * 100)));
          sizeBadge.textContent = full ? `100% · ${px} px` : `${px} px · ${pct}%`;
        };
        updateReadout(startWidth, false);

        const onPointerMove = (moveEvt: PointerEvent) => {
          const dx = (moveEvt.clientX - startX) * direction * factor;
          if (Math.abs(moveEvt.clientX - startX) > 2) moved = true;
          const rawNext = Math.round(startWidth + dx);
          if (rawNext >= maxWidth - 10) {
            latestWidthPx = maxWidth;
            snappedFull = true;
            frame.style.width = '100%';
            updateReadout(maxWidth, true);
          } else {
            latestWidthPx = Math.max(MIN_IMAGE_WIDTH_PX, Math.min(maxWidth, rawNext));
            snappedFull = false;
            frame.style.width = `${latestWidthPx}px`;
            updateReadout(latestWidthPx, false);
          }
        };

        const finishDrag = (endEvt: PointerEvent) => {
          handle.removeEventListener('pointermove', onPointerMove);
          handle.removeEventListener('pointerup', finishDrag);
          handle.removeEventListener('pointercancel', finishDrag);
          try {
            if (handle.hasPointerCapture(endEvt.pointerId)) {
              handle.releasePointerCapture(endEvt.pointerId);
            }
          } catch {
            // Ignore
          }
          frame.classList.remove('is-resizing');
          if (moved) {
            suppressNextClick = true;
            window.setTimeout(() => {
              suppressNextClick = false;
            }, 80);
            if (snappedFull) {
              this.commitWidth(view, { value: 100, unit: '%' });
            } else {
              this.commitWidth(view, { value: latestWidthPx, unit: 'px' });
            }
          }
          view.requestMeasure();
        };

        handle.addEventListener('pointermove', onPointerMove);
        handle.addEventListener('pointerup', finishDrag);
        handle.addEventListener('pointercancel', finishDrag);
      });

      return handle;
    };

    if (this.isStandalone) {
      frame.appendChild(createResizeHandle('left'));
    }
    frame.appendChild(createResizeHandle('right'));

    // Hover floating quick-size & action micro-toolbar (top-right inside frame)
    if (this.isStandalone) {
      const toolbar = document.createElement('div');
      toolbar.className = 'cm-md-image-toolbar';
      toolbar.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });

      const presets: Array<{ label: string; spec: ImageWidthSpec | null; title: string }> = [
        { label: '25%', spec: { value: 25, unit: '%' }, title: '宽度设为 25%' },
        { label: '50%', spec: { value: 50, unit: '%' }, title: '宽度设为 50%' },
        { label: '75%', spec: { value: 75, unit: '%' }, title: '宽度设为 75%' },
        { label: '100%', spec: { value: 100, unit: '%' }, title: '铺满正文宽度 (100%)' },
        { label: '原图', spec: null, title: '还原图片原始尺寸' },
      ];

      for (const preset of presets) {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isActive =
          preset.spec === null
            ? parsed.width === null
            : parsed.width?.unit === preset.spec.unit && parsed.width?.value === preset.spec.value;
        btn.className = isActive ? 'cm-md-image-tb-btn is-active' : 'cm-md-image-tb-btn';
        btn.textContent = preset.label;
        btn.title = preset.title;
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.commitWidth(view, preset.spec);
        });
        toolbar.appendChild(btn);
      }

      const sep = document.createElement('span');
      sep.className = 'cm-md-image-tb-sep';
      toolbar.appendChild(sep);

      const captionBtn = document.createElement('button');
      captionBtn.type = 'button';
      captionBtn.className = 'cm-md-image-tb-btn';
      captionBtn.textContent = '图注';
      captionBtn.title = '编辑图片标题与说明 (Caption)';
      captionBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openMetaEditor('title');
      });
      toolbar.appendChild(captionBtn);

      const zoomBtn = document.createElement('button');
      zoomBtn.type = 'button';
      zoomBtn.className = 'cm-md-image-tb-btn';
      zoomBtn.textContent = '预览';
      zoomBtn.title = '大图灯箱预览';
      zoomBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!img.src) return;
        view.dom.dispatchEvent(
          new CustomEvent('typomark:image-lightbox', {
            bubbles: true,
            detail: {
              src: img.currentSrc || img.src,
              alt: displayAlt,
              title: this.title,
              from: this.from,
            },
          })
        );
      });
      toolbar.appendChild(zoomBtn);

      const srcBtn = document.createElement('button');
      srcBtn.type = 'button';
      srcBtn.className = 'cm-md-image-tb-btn';
      srcBtn.textContent = '源码';
      srcBtn.title = '编辑图片 Markdown 源码';
      srcBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({
          selection: { anchor: Math.min(this.from, view.state.doc.length) },
        });
        view.focus();
      });
      toolbar.appendChild(srcBtn);

      frame.appendChild(toolbar);

      // Top-left floating drag-to-reorder grip pill (also supports dragging directly on the image!)
      const dragGrip = document.createElement('button');
      dragGrip.type = 'button';
      dragGrip.className = 'cm-md-image-drag-grip';
      dragGrip.title = '按住上下拖动，调整图片在文档中的位置（也可直接拖住图片移动）';
      dragGrip.setAttribute('aria-label', '拖动调整图片位置');
      dragGrip.innerHTML =
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
        '<circle cx="5.5" cy="3.5" r="1.25"/><circle cx="10.5" cy="3.5" r="1.25"/>' +
        '<circle cx="5.5" cy="8" r="1.25"/><circle cx="10.5" cy="8" r="1.25"/>' +
        '<circle cx="5.5" cy="12.5" r="1.25"/><circle cx="10.5" cy="12.5" r="1.25"/>' +
        '</svg>';
      dragGrip.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      frame.appendChild(dragGrip);

      const attachImageReorderDrag = (triggerEl: HTMLElement, thresholdPx: number) => {
        triggerEl.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
          const targetNode = e.target as HTMLElement | null;
          if (targetNode?.closest('.cm-md-image-handle, .cm-md-image-toolbar, .cm-md-image-meta-editor')) {
            return;
          }

          e.preventDefault();
          e.stopPropagation();
          try {
            triggerEl.setPointerCapture(e.pointerId);
          } catch {
            // Ignore unsupported capture
          }

          const startX = e.clientX;
          const startY = e.clientY;
          let dragStarted = false;
          let latestClientY = startY;
          let autoScrollRaf: number | null = null;

          const docNow = view.state.doc;
          const safeFrom = Math.max(0, Math.min(this.from, docNow.length));
          const origLine = docNow.lineAt(safeFrom);
          const origLineNum = origLine.number;

          let ghost: HTMLDivElement | null = null;
          let dropLine: HTMLDivElement | null = null;
          let targetLineNum: number | null = null;
          let insertAfter = false;

          const getEditableLineBounds = () => {
            const doc = view.state.doc;
            const cachedStruct = view.state.field(documentStructureField, false)?.structure;
            let minLineNum = 1;
            if (cachedStruct?.frontmatter) {
              minLineNum = Math.min(doc.lines, cachedStruct.frontmatter.endLine + 1);
            }
            let maxLineNum = doc.lines;
            const notesRange = findNotesCommentRange(doc.toString());
            if (notesRange) {
              const notesStartLine = doc.lineAt(Math.max(0, Math.min(notesRange.from, doc.length))).number;
              maxLineNum = Math.max(minLineNum, notesStartLine - 1);
            }
            return { minLineNum, maxLineNum, structure: cachedStruct };
          };

          const snapOutOfAtomicBlock = (
            rawLineNum: number,
            rawAfter: boolean,
            structure: DocumentStructure | null | undefined,
            minLineNum: number,
            maxLineNum: number
          ): { lineNum: number; after: boolean } => {
            let ln = Math.max(minLineNum, Math.min(maxLineNum, rawLineNum));
            let after = rawAfter;
            if (!structure) return { lineNum: ln, after };

            const codeBlock = structure.codeBlocks.find(
              (b) => ln >= b.startLine && ln <= b.endLine
            );
            if (codeBlock) {
              const mid = (codeBlock.startLine + codeBlock.endLine) / 2;
              return ln <= mid
                ? { lineNum: Math.max(minLineNum, codeBlock.startLine), after: false }
                : { lineNum: Math.min(maxLineNum, codeBlock.endLine), after: true };
            }

            const mathBlock = structure.mathBlocks.find(
              (b) => ln >= b.startLine && ln <= b.endLine
            );
            if (mathBlock) {
              const mid = (mathBlock.startLine + mathBlock.endLine) / 2;
              return ln <= mid
                ? { lineNum: Math.max(minLineNum, mathBlock.startLine), after: false }
                : { lineNum: Math.min(maxLineNum, mathBlock.endLine), after: true };
            }

            const htmlBlock = structure.htmlBlocks.find(
              (b) => ln >= b.startLine && ln <= b.endLine
            );
            if (htmlBlock) {
              const mid = (htmlBlock.startLine + htmlBlock.endLine) / 2;
              return ln <= mid
                ? { lineNum: Math.max(minLineNum, htmlBlock.startLine), after: false }
                : { lineNum: Math.min(maxLineNum, htmlBlock.endLine), after: true };
            }

            return { lineNum: ln, after };
          };

          const computeTarget = (clientY: number) => {
            const scrollDOM = view.scrollDOM;
            const scrollRect = scrollDOM.getBoundingClientRect();
            const contentRect = view.contentDOM.getBoundingClientRect();
            const probeX = Math.min(contentRect.left + 28, contentRect.right - 8);
            const clampedY = Math.max(scrollRect.top + 4, Math.min(clientY, scrollRect.bottom - 4));
            const pos = view.posAtCoords({ x: probeX, y: clampedY });

            const doc = view.state.doc;
            const rawLine =
              pos !== null
                ? doc.lineAt(pos)
                : clientY <= scrollRect.top + 52
                  ? doc.line(1)
                  : doc.line(doc.lines);

            const rawCoords = view.coordsAtPos(rawLine.from);
            const rawBlock = view.lineBlockAt(rawLine.from);
            const rawTop = rawCoords
              ? rawCoords.top
              : contentRect.top + rawBlock.top - scrollDOM.scrollTop;
            const rawAfter = clientY > rawTop + Math.max(12, rawBlock.height / 2);

            const { minLineNum, maxLineNum, structure } = getEditableLineBounds();
            const snapped = snapOutOfAtomicBlock(
              rawLine.number,
              rawAfter,
              structure,
              minLineNum,
              maxLineNum
            );

            targetLineNum = snapped.lineNum;
            insertAfter = snapped.after;

            if (dropLine) {
              const snappedLine = doc.line(snapped.lineNum);
              const snappedCoords = view.coordsAtPos(snappedLine.from);
              const snappedBlock = view.lineBlockAt(snappedLine.from);
              const lineTop = snappedCoords
                ? snappedCoords.top
                : contentRect.top + snappedBlock.top - scrollDOM.scrollTop;
              const indicatorY = snapped.after ? lineTop + snappedBlock.height : lineTop;
              dropLine.style.display = 'block';
              dropLine.style.left = `${contentRect.left + 12}px`;
              dropLine.style.width = `${Math.max(140, contentRect.width - 24)}px`;
              dropLine.style.top = `${Math.round(indicatorY)}px`;
            }
          };

          const runAutoScroll = () => {
            if (!dragStarted) return;
            const scrollDOM = view.scrollDOM;
            const rect = scrollDOM.getBoundingClientRect();
            const edge = 56;
            let delta = 0;
            if (latestClientY < rect.top + edge) {
              delta = -Math.max(5, Math.round(((rect.top + edge - latestClientY) / edge) * 18));
            } else if (latestClientY > rect.bottom - edge) {
              delta = Math.max(5, Math.round(((latestClientY - (rect.bottom - edge)) / edge) * 18));
            }
            if (delta !== 0) {
              scrollDOM.scrollTop = Math.max(0, scrollDOM.scrollTop + delta);
              computeTarget(latestClientY);
            }
            autoScrollRaf = requestAnimationFrame(runAutoScroll);
          };

          const startVisualDrag = (cx: number, cy: number) => {
            dragStarted = true;
            frame.classList.add('is-dragging');

            ghost = document.createElement('div');
            ghost.className = 'cm-md-image-drag-ghost';
            if (img.currentSrc || img.src) {
              const thumb = document.createElement('img');
              thumb.src = img.currentSrc || img.src;
              thumb.alt = '';
              thumb.className = 'cm-md-image-drag-ghost-thumb';
              ghost.appendChild(thumb);
            }
            const label = document.createElement('span');
            const labelText = (this.title || displayAlt || '图片').trim();
            label.textContent = `移动「${labelText.slice(0, 18)}${labelText.length > 18 ? '…' : ''}」`;
            ghost.appendChild(label);
            ghost.style.left = `${cx + 16}px`;
            ghost.style.top = `${cy - 18}px`;
            document.body.appendChild(ghost);

            dropLine = document.createElement('div');
            dropLine.className = 'cm-md-image-drop-line';
            dropLine.style.display = 'none';
            document.body.appendChild(dropLine);

            autoScrollRaf = requestAnimationFrame(runAutoScroll);
          };

          const onPointerMove = (moveEvt: PointerEvent) => {
            latestClientY = moveEvt.clientY;
            if (!dragStarted) {
              if (Math.hypot(moveEvt.clientX - startX, moveEvt.clientY - startY) < thresholdPx) {
                return;
              }
              startVisualDrag(moveEvt.clientX, moveEvt.clientY);
            }
            if (ghost) {
              ghost.style.left = `${moveEvt.clientX + 16}px`;
              ghost.style.top = `${moveEvt.clientY - 18}px`;
            }
            computeTarget(moveEvt.clientY);
          };

          const finishDrag = (upEvt: PointerEvent) => {
            triggerEl.removeEventListener('pointermove', onPointerMove);
            triggerEl.removeEventListener('pointerup', finishDrag);
            triggerEl.removeEventListener('pointercancel', finishDrag);
            if (autoScrollRaf !== null) {
              cancelAnimationFrame(autoScrollRaf);
              autoScrollRaf = null;
            }
            try {
              if (triggerEl.hasPointerCapture(upEvt.pointerId)) {
                triggerEl.releasePointerCapture(upEvt.pointerId);
              }
            } catch {
              // Ignore
            }
            frame.classList.remove('is-dragging');
            ghost?.remove();
            dropLine?.remove();

            if (!dragStarted) return;

            suppressNextClick = true;
            window.setTimeout(() => {
              suppressNextClick = false;
            }, 90);

            if (targetLineNum === null) return;
            const doc = view.state.doc;
            const { minLineNum, maxLineNum } = getEditableLineBounds();
            const moved = computeMovedLineDocument(
              doc.toString(),
              origLineNum,
              targetLineNum,
              insertAfter,
              { minLineNum, maxLineNum }
            );
            if (!moved) return;

            const nextLines = moved.nextText.split('\n');
            const afterLineNum = Math.min(moved.movedLineNumber + 1, nextLines.length);
            let nextCursorOffset = 0;
            for (let i = 0; i < afterLineNum - 1; i++) {
              nextCursorOffset += nextLines[i].length + 1;
            }

            view.dispatch({
              changes: { from: 0, to: doc.length, insert: moved.nextText },
              selection: { anchor: Math.min(nextCursorOffset, moved.nextText.length) },
              scrollIntoView: true,
              userEvent: 'move.image',
            });
          };

          triggerEl.addEventListener('pointermove', onPointerMove);
          triggerEl.addEventListener('pointerup', finishDrag);
          triggerEl.addEventListener('pointercancel', finishDrag);
        });
      };

      // Both the dedicated top-left `⋮⋮` grip (4px threshold) and pressing directly on the image (7px threshold) reorder smoothly!
      attachImageReorderDrag(dragGrip, 4);
      attachImageReorderDrag(img, 7);
    }

    wrap.appendChild(frame);

    // Notion / Feishu-grade interactive figure title + caption block below standalone images
    const metaHost = document.createElement('div');
    metaHost.className = 'cm-md-image-meta-host';

    const trimmedAlt = displayAlt.trim();
    const trimmedTitle = (this.title ?? '').trim();
    const hasDistinctBoth =
      Boolean(trimmedAlt) && Boolean(trimmedTitle) && trimmedAlt !== trimmedTitle;
    const hasAnyMeta = Boolean(trimmedAlt || trimmedTitle);

    const renderMetaDisplay = () => {
      metaHost.innerHTML = '';
      if (!this.isStandalone) return;

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = hasAnyMeta
        ? 'cm-md-image-meta'
        : 'cm-md-image-meta cm-md-image-meta-empty';
      trigger.title = '点击编辑图片标题与说明 (Caption)';

      if (hasDistinctBoth) {
        const titleEl = document.createElement('span');
        titleEl.className = 'cm-md-image-title-line';
        titleEl.textContent = trimmedAlt;
        const captionEl = document.createElement('span');
        captionEl.className = 'cm-md-image-caption-line';
        captionEl.textContent = trimmedTitle;
        trigger.appendChild(titleEl);
        trigger.appendChild(captionEl);
      } else if (hasAnyMeta) {
        const singleEl = document.createElement('span');
        singleEl.className = 'cm-md-image-caption-line';
        singleEl.textContent = trimmedTitle || trimmedAlt;
        trigger.appendChild(singleEl);
      } else {
        const ghostEl = document.createElement('span');
        ghostEl.className = 'cm-md-image-meta-ghost';
        ghostEl.textContent = '+ 添加图片标题 / 说明';
        trigger.appendChild(ghostEl);
      }

      trigger.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      trigger.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openMetaEditor(hasDistinctBoth ? 'title' : trimmedTitle && !trimmedAlt ? 'caption' : 'title');
      });

      metaHost.appendChild(trigger);
    };

    const openMetaEditor = (focusField: 'title' | 'caption') => {
      if (!this.isStandalone) return;
      metaHost.innerHTML = '';

      const editor = document.createElement('div');
      editor.className = 'cm-md-image-meta-editor';

      let settled = false;

      const stopBubble = (e: Event) => {
        e.stopPropagation();
      };
      for (const evtName of ['mousedown', 'click', 'keydown', 'keyup', 'keypress', 'input']) {
        editor.addEventListener(evtName, stopBubble);
      }

      const makeRow = (
        labelText: string,
        initialValue: string,
        placeholder: string
      ): HTMLInputElement => {
        const row = document.createElement('label');
        row.className = 'cm-md-image-meta-row';

        const lbl = document.createElement('span');
        lbl.className = 'cm-md-image-meta-label';
        lbl.textContent = labelText;

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'cm-md-image-meta-input';
        input.value = initialValue;
        input.placeholder = placeholder;
        input.autocomplete = 'off';
        input.spellcheck = false;

        row.appendChild(lbl);
        row.appendChild(input);
        editor.appendChild(row);
        return input;
      };

      const titleInput = makeRow(
        '标题',
        trimmedAlt,
        '输入图片标题（如 图 1：系统架构）…'
      );
      const captionInput = makeRow(
        '图注',
        trimmedTitle,
        '添加图片说明 / Caption（可选）…'
      );

      const saveAndClose = () => {
        if (settled) return;
        settled = true;
        const nextAlt = titleInput.value.trim();
        const nextTitle = captionInput.value.trim();
        if (nextAlt !== trimmedAlt || nextTitle !== trimmedTitle) {
          this.commitMeta(view, nextAlt, nextTitle);
        } else {
          renderMetaDisplay();
          view.requestMeasure();
        }
      };

      const cancelAndClose = () => {
        if (settled) return;
        settled = true;
        renderMetaDisplay();
        view.requestMeasure();
        view.focus();
      };

      const clearAndClose = () => {
        if (settled) return;
        settled = true;
        if (trimmedAlt || trimmedTitle) {
          this.commitMeta(view, '', '');
        } else {
          renderMetaDisplay();
          view.requestMeasure();
        }
      };

      const onInputKeyDown = (e: KeyboardEvent) => {
        e.stopPropagation();
        // Never interrupt Chinese/Japanese/Korean IME composition
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          saveAndClose();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelAndClose();
        }
      };

      titleInput.addEventListener('keydown', onInputKeyDown);
      captionInput.addEventListener('keydown', onInputKeyDown);

      editor.addEventListener('focusout', (e) => {
        const nextFocus = (e as FocusEvent).relatedTarget as Node | null;
        if (nextFocus && editor.contains(nextFocus)) return;
        window.setTimeout(() => {
          if (!settled && !editor.contains(document.activeElement)) {
            saveAndClose();
          }
        }, 0);
      });

      const actions = document.createElement('div');
      actions.className = 'cm-md-image-meta-actions';

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'cm-md-image-meta-btn is-subtle';
      clearBtn.textContent = '清空';
      clearBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        clearAndClose();
      });

      const rightGroup = document.createElement('div');
      rightGroup.className = 'cm-md-image-meta-actions-right';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'cm-md-image-meta-btn';
      cancelBtn.textContent = '取消';
      cancelBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        cancelAndClose();
      });

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'cm-md-image-meta-btn is-primary';
      saveBtn.textContent = '保存';
      saveBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        saveAndClose();
      });

      rightGroup.appendChild(cancelBtn);
      rightGroup.appendChild(saveBtn);
      actions.appendChild(clearBtn);
      actions.appendChild(rightGroup);
      editor.appendChild(actions);

      metaHost.appendChild(editor);
      view.requestMeasure();

      const targetInput = focusField === 'caption' ? captionInput : titleInput;
      requestAnimationFrame(() => {
        targetInput.focus();
        targetInput.select();
      });
    };

    if (this.isStandalone) {
      renderMetaDisplay();
      wrap.appendChild(metaHost);
    }

    img.style.cursor = 'zoom-in';
    img.addEventListener('click', (e) => {
      if (suppressNextClick) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (!img.src) return;
      e.preventDefault();
      e.stopPropagation();
      view.dom.dispatchEvent(
        new CustomEvent('typomark:image-lightbox', {
          bubbles: true,
          detail: {
            src: img.currentSrc || img.src,
            alt: displayAlt,
            title: this.title,
            from: this.from,
          },
        })
      );
    });

    wrap.addEventListener('mousedown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.cm-md-image-meta-editor')) {
        // Allow native text input focus, cursor placement, and drag-selection inside caption editor
        e.stopPropagation();
        return;
      }
      if (target?.closest('.cm-md-image-handle, .cm-md-image-toolbar, .cm-md-image-drag-grip, .cm-md-image-meta')) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Clicking the image itself opens Lightbox on click; Alt/Cmd+click or clicking caption edits Markdown source
      if (
        target === img &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({
        selection: { anchor: Math.min(this.from, view.state.doc.length) },
      });
      view.focus();
    });

    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class FootnoteRefWidget extends WidgetType {
  constructor(
    private readonly id: string,
    private readonly from: number,
    private readonly defLine?: number,
    private readonly onJumpToLine?: (line: number) => void,
    private readonly selected = false
  ) {
    super();
  }

  eq(other: FootnoteRefWidget): boolean {
    return (
      other.id === this.id &&
      other.from === this.from &&
      other.defLine === this.defLine &&
      other.selected === this.selected
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const sup = document.createElement('sup');
    sup.className = this.selected ? 'cm-md-footnote-ref cm-md-selected' : 'cm-md-footnote-ref';
    sup.textContent = `[${this.id}]`;
    sup.title = this.defLine
      ? `Jump to footnote [^${this.id}] (line ${this.defLine})`
      : `Footnote [^${this.id}]`;

    sup.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.defLine && !e.altKey) {
        if (this.onJumpToLine) {
          this.onJumpToLine(this.defLine);
        } else {
          const doc = view.state.doc;
          const clamped = Math.max(1, Math.min(this.defLine, doc.lines));
          const pos = doc.line(clamped).from;
          view.dispatch({
            selection: { anchor: pos },
            effects: EditorView.scrollIntoView(pos, { y: 'center' }),
          });
          view.focus();
        }
      } else {
        view.dispatch({ selection: { anchor: this.from } });
        view.focus();
      }
    });

    return sup;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class EmojiWidget extends WidgetType {
  constructor(
    private readonly emoji: string,
    private readonly shortcode: string,
    private readonly selected = false
  ) {
    super();
  }

  eq(other: EmojiWidget): boolean {
    return (
      other.emoji === this.emoji &&
      other.shortcode === this.shortcode &&
      other.selected === this.selected
    );
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = this.selected ? 'cm-md-emoji cm-md-selected' : 'cm-md-emoji';
    span.title = this.shortcode;
    span.textContent = this.emoji;
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Inline Parser Helpers (strictly non-overlapping replace ranges per line)
// ---------------------------------------------------------------------------

interface OccupiedSpan {
  from: number;
  to: number;
}

class LineDecorationCollector {
  private readonly replaced: OccupiedSpan[] = [];
  private readonly atomic: OccupiedSpan[] = [];

  constructor(
    private readonly decos: Range<Decoration>[],
    private readonly lineFrom: number,
    private readonly lineTo: number
  ) {}

  isAtomic(from: number, to: number): boolean {
    return this.atomic.some((r) => from < r.to && to > r.from);
  }

  markAtomic(from: number, to: number): void {
    this.atomic.push({ from, to });
  }

  canReplace(from: number, to: number): boolean {
    if (from < this.lineFrom || to > this.lineTo || from >= to) return false;
    return !this.replaced.some((r) => from < r.to && to > r.from);
  }

  addReplace(from: number, to: number, widget?: WidgetType): boolean {
    if (!this.canReplace(from, to)) return false;
    this.replaced.push({ from, to });
    this.decos.push(
      (widget ? Decoration.replace({ widget }) : Decoration.replace({})).range(
        from,
        to
      )
    );
    return true;
  }

  addMark(
    from: number,
    to: number,
    className: string,
    attributes?: Record<string, string>,
    inclusive = false
  ): void {
    const safeFrom = Math.max(this.lineFrom, from);
    const safeTo = Math.min(this.lineTo, to);
    if (safeFrom >= safeTo) return;
    this.decos.push(
      Decoration.mark({
        class: className,
        attributes,
        ...(inclusive ? { inclusive: true } : {}),
      }).range(safeFrom, safeTo)
    );
  }

  addWidget(pos: number, widget: WidgetType, side = 1): void {
    const safePos = Math.max(this.lineFrom, Math.min(this.lineTo, pos));
    this.decos.push(Decoration.widget({ widget, side }).range(safePos));
  }
}

const KINSOKU_BEFORE_RE = /[（《【『「“‘(\[]{1,4}$/;
const KINSOKU_AFTER_RE =
  /^(?:(?:\*{1,3}|_{1,3}|~~|==)(?=[，。、；：！？）》】』」”’…—·,.;:!?\)\]]))?[，。、；：！？）》】』」”’…—·,.;:!?\)\]]{1,4}/;

/**
 * CJK Kinsoku (避头尾 / 禁则) glue for CodeMirror inline widgets (`$Q$`, `[^1]`, `:emoji:`, `<kbd>`).
 *
 * CodeMirror wraps `contenteditable="false"` inline widgets with `<img class="cm-widgetBuffer">`
 * and `display: inline-block`, which UAX #14 treats as Object Replacement Characters (`U+FFFC`),
 * causing Blink/WebKit to allow illegal line breaks before `，` / `。` / `）` or after `（`.
 * Wrapping the widget together with its immediately adjacent opening/closing punctuation in a
 * non-wrapping mark (`cm-md-kinsoku-glue`) preserves 100% cursor/selection fidelity while
 * guaranteeing punctuation never orphans at the start or end of a line.
 */
export function computeKinsokuGlueRange(
  lineText: string,
  startOffset: number,
  endOffset: number
): { from: number; to: number } | null {
  const beforeSlice = lineText.slice(Math.max(0, startOffset - 4), startOffset);
  const beforeMatch = KINSOKU_BEFORE_RE.exec(beforeSlice);
  const glueStart = beforeMatch ? startOffset - beforeMatch[0].length : startOffset;

  const afterSlice = lineText.slice(endOffset, endOffset + 10);
  const afterMatch = KINSOKU_AFTER_RE.exec(afterSlice);
  const glueEnd = afterMatch ? endOffset + afterMatch[0].length : endOffset;

  if (glueStart < startOffset || glueEnd > endOffset) {
    return { from: glueStart, to: glueEnd };
  }
  return null;
}

function glueKinsokuAround(
  collector: LineDecorationCollector,
  lineText: string,
  lineFrom: number,
  startOffset: number,
  endOffset: number
): void {
  const glued = computeKinsokuGlueRange(lineText, startOffset, endOffset);
  if (glued) {
    // CRITICAL: `inclusive: true` gives `startSide = -1` / `endSide = +1`, which sorts
    // strictly OUTSIDE `Decoration.replace({ widget })` (`startSide = 499999999`,
    // `endSide = -599999999`). Without `inclusive: true`, CM6 closes the replace widget
    // BEFORE opening the mark, leaving `$Q$` outside `.cm-md-kinsoku-glue`!
    collector.addMark(
      lineFrom + glued.from,
      lineFrom + glued.to,
      'cm-md-kinsoku-glue',
      undefined,
      true
    );
  }
}

function decorateInlineMarkdown(
  view: EditorView,
  lineText: string,
  lineFrom: number,
  contentStartOffset: number,
  decos: Range<Decoration>[],
  refLinks: Map<string, { url: string; title?: string }>,
  footnoteDefs: Map<string, number>,
  options: ResolvedLivePreviewOptions
): void {
  const state = view.state;
  const lineTo = lineFrom + lineText.length;
  const collector = new LineDecorationCollector(decos, lineFrom, lineTo);
  const abs = (idx: number): number => lineFrom + idx;
  const slice = lineText.slice(contentStartOffset);
  if (!slice) return;

  // -------------------------------------------------------------------------
  // Pass 1: Inline Code Spans (`...`, ``...``) — atomic (no inner parsing)
  // -------------------------------------------------------------------------
  const codeRe = /(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;
  let m: RegExpExecArray | null;
  while ((m = codeRe.exec(slice)) !== null) {
    if (countPrecedingBackslashes(slice, m.index) % 2 === 1) {
      codeRe.lastIndex = m.index + m[1].length;
      continue;
    }
    const start = contentStartOffset + m.index;
    const ticksLen = m[1].length;
    const end = start + m[0].length;
    const absStart = abs(start);
    const absEnd = abs(end);
    if (collector.isAtomic(absStart, absEnd)) continue;

    collector.markAtomic(absStart, absEnd);
    const active = caretIntersectsRange(state, absStart, absEnd);
    collector.addMark(absStart + ticksLen, absEnd - ticksLen, 'cm-md-code');
    if (active) {
      collector.addMark(absStart, absStart + ticksLen, 'cm-md-marker');
      collector.addMark(absEnd - ticksLen, absEnd, 'cm-md-marker');
    } else {
      collector.addReplace(absStart, absStart + ticksLen);
      collector.addReplace(absEnd - ticksLen, absEnd);
    }
  }

  // -------------------------------------------------------------------------
  // Pass 2: Inline Math ($...$, not $$, respecting backslash parity & currency)
  // -------------------------------------------------------------------------
  for (const mathSpan of findInlineMathSpans(slice)) {
    const start = contentStartOffset + mathSpan.from;
    const end = contentStartOffset + mathSpan.to;
    const absStart = abs(start);
    const absEnd = abs(end);
    if (collector.isAtomic(absStart, absEnd)) continue;

    collector.markAtomic(absStart, absEnd);
    const tex = mathSpan.tex;
    const active = caretOrInteriorSelectionIntersectsRange(state, absStart, absEnd);
    if (active) {
      collector.addMark(absStart, absStart + 1, 'cm-md-marker');
      collector.addMark(absStart + 1, absEnd - 1, 'cm-md-math-source');
      collector.addMark(absEnd - 1, absEnd, 'cm-md-marker');
    } else {
      collector.addReplace(
        absStart,
        absEnd,
        new InlineMathWidget(tex, absStart, isRangeInsideSelection(state, absStart, absEnd))
      );
      if (tex.length <= 80) {
        glueKinsokuAround(collector, lineText, lineFrom, start, end);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Pass 3: Images ![alt](url "title")
  // -------------------------------------------------------------------------
  const imageRe =
    /!\[([^\]]*)\]\(\s*<?([^>\s)]+)>?(?:\s+["']([^"']*)["'])?\s*\)/g;
  const trimmedSlice = slice.trim();
  while ((m = imageRe.exec(slice)) !== null) {
    if (countPrecedingBackslashes(slice, m.index) % 2 === 1) {
      imageRe.lastIndex = m.index + 1;
      continue;
    }
    const start = contentStartOffset + m.index;
    const end = start + m[0].length;
    const absStart = abs(start);
    const absEnd = abs(end);
    if (collector.isAtomic(absStart, absEnd)) continue;

    collector.markAtomic(absStart, absEnd);
    const alt = m[1];
    const src = m[2];
    const title = m[3];
    const isStandalone = trimmedSlice === m[0].trim();
    const active = caretOrInnerSelectionIntersectsRange(
      state,
      isStandalone ? lineFrom : absStart,
      isStandalone ? lineFrom + lineText.length : absEnd
    );

    const parsedWb = parseWhiteboardUri(src);
    if (parsedWb) {
      // Standalone whiteboard embeds are handled by atomic block widget `InlineWhiteboardBlockWidget`.
      // In raw-source edit mode (or inline mid-paragraph), highlight the raw markdown cleanly.
      collector.addMark(absStart, absEnd, 'cm-md-marker');
      continue;
    }

    if (active) {
      collector.addMark(absStart, absEnd, 'cm-md-marker');
      // Still show live preview right after the markdown when editing!
      collector.addWidget(
        absEnd,
        new InlineImageWidget(
          alt,
          src,
          title,
          absStart,
          absEnd,
          isStandalone,
          options.getImageUrl
        ),
        1
      );
    } else {
      collector.addReplace(
        absStart,
        absEnd,
        new InlineImageWidget(
          alt,
          src,
          title,
          absStart,
          absEnd,
          isStandalone,
          options.getImageUrl
        )
      );
    }
  }

  // -------------------------------------------------------------------------
  // Pass 4: Autolinks (<https://...> / <mailto:...>)
  // -------------------------------------------------------------------------
  const autolinkRe = /<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi;
  while ((m = autolinkRe.exec(slice)) !== null) {
    const start = contentStartOffset + m.index;
    const end = start + m[0].length;
    const absStart = abs(start);
    const absEnd = abs(end);
    if (collector.isAtomic(absStart, absEnd)) continue;

    collector.markAtomic(absStart, absEnd);
    const url = m[1];
    const active = caretIntersectsRange(state, absStart, absEnd);
    collector.addMark(absStart + 1, absEnd - 1, 'cm-md-link', {
      'data-href': url,
      title: `${url} (Cmd/Ctrl+Click to open)`,
    });
    if (active) {
      collector.addMark(absStart, absStart + 1, 'cm-md-marker');
      collector.addMark(absEnd - 1, absEnd, 'cm-md-marker');
    } else {
      collector.addReplace(absStart, absStart + 1);
      collector.addReplace(absEnd - 1, absEnd);
    }
  }

  // -------------------------------------------------------------------------
  // Pass 5: Footnote references [^id] (not followed by :)
  // -------------------------------------------------------------------------
  const fnRefRe = /\[\^([^\s\]]+)\](?!:)/g;
  while ((m = fnRefRe.exec(slice)) !== null) {
    if (countPrecedingBackslashes(slice, m.index) % 2 === 1) {
      fnRefRe.lastIndex = m.index + 1;
      continue;
    }
    const start = contentStartOffset + m.index;
    const end = start + m[0].length;
    const absStart = abs(start);
    const absEnd = abs(end);
    if (collector.isAtomic(absStart, absEnd)) continue;

    collector.markAtomic(absStart, absEnd);
    const id = m[1];
    const active = caretOrInteriorSelectionIntersectsRange(state, absStart, absEnd);
    if (active) {
      collector.addMark(absStart, absEnd, 'cm-md-marker');
    } else {
      collector.addReplace(
        absStart,
        absEnd,
        new FootnoteRefWidget(
          id,
          absStart,
          footnoteDefs.get(id),
          options.onJumpToLine,
          isRangeInsideSelection(state, absStart, absEnd)
        )
      );
      glueKinsokuAround(collector, lineText, lineFrom, start, end);
    }
  }

  // -------------------------------------------------------------------------
  // Pass 5.5: Standard Wiki-Links [[Concept]] & [[Concept|Alias]]
  // -------------------------------------------------------------------------
  const wikiLinkRe = /(?<!\\)\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g;
  while ((m = wikiLinkRe.exec(slice)) !== null) {
    if (countPrecedingBackslashes(slice, m.index) % 2 === 1) {
      wikiLinkRe.lastIndex = m.index + 1;
      continue;
    }
    const start = contentStartOffset + m.index;
    const end = start + m[0].length;
    const absStart = abs(start);
    const absEnd = abs(end);
    if (collector.isAtomic(absStart, absEnd)) continue;

    const targetRaw = m[1];
    const aliasRaw = m[2];
    const targetClean = targetRaw.trim();
    if (!targetClean) continue;

    const hasAlias = aliasRaw !== undefined && aliasRaw.length > 0;
    const displayStart = hasAlias
      ? absStart + 2 + targetRaw.length + 1
      : absStart + 2;
    const displayEnd = absEnd - 2;
    if (displayStart >= displayEnd) continue;

    const active = caretOrHiddenPartSelectionIntersectsRange(
      state,
      absStart,
      absEnd,
      displayStart,
      displayEnd
    );
    const targetKey = targetClean.replace(/\.md$/i, '').trim().toLowerCase();
    const exists = options.existingWikiTargets
      ? options.existingWikiTargets.has(targetKey)
      : true;

    const wikiClasses = exists
      ? 'cm-md-wikilink'
      : 'cm-md-wikilink cm-md-wikilink-missing';

    collector.addMark(displayStart, displayEnd, wikiClasses, {
      'data-wiki-target': targetClean,
      'data-wiki-exists': exists ? 'true' : 'false',
      'data-wiki-end': String(absEnd),
    });

    if (active) {
      collector.addMark(absStart, displayStart, 'cm-md-marker');
      collector.addMark(displayEnd, absEnd, 'cm-md-marker');
    } else {
      collector.addReplace(absStart, displayStart);
      collector.addReplace(displayEnd, absEnd);
      if (displayEnd - displayStart <= 24) {
        glueKinsokuAround(collector, lineText, lineFrom, start, end);
      }
    }

    collector.markAtomic(absStart, absEnd);
  }

  // -------------------------------------------------------------------------
  // Pass 6: Inline Links [text](url "title") & Reference Links [text][ref]
  // -------------------------------------------------------------------------
  const inlineLinkRe =
    /(?<!!)\[([^\]]+)\]\(\s*<?([^>\s)]+)>?(?:\s+["']([^"']*)["'])?\s*\)/g;
  while ((m = inlineLinkRe.exec(slice)) !== null) {
    if (countPrecedingBackslashes(slice, m.index) % 2 === 1) {
      inlineLinkRe.lastIndex = m.index + 1;
      continue;
    }
    const start = contentStartOffset + m.index;
    const end = start + m[0].length;
    const absStart = abs(start);
    const absEnd = abs(end);
    if (collector.isAtomic(absStart, absEnd)) continue;

    const label = m[1];
    const url = m[2];
    const title = m[3];
    const labelStart = absStart + 1;
    const labelEnd = labelStart + label.length;
    const active = caretOrHiddenPartSelectionIntersectsRange(
      state,
      absStart,
      absEnd,
      labelStart,
      labelEnd
    );

    collector.addMark(labelStart, labelEnd, 'cm-md-link', {
      'data-href': url,
      title: `${title ? `${title} — ` : ''}${url} (Cmd/Ctrl+Click to open)`,
    });

    if (active) {
      collector.addMark(absStart, labelStart, 'cm-md-marker');
      collector.addMark(labelEnd, absEnd, 'cm-md-marker');
    } else {
      collector.addReplace(absStart, labelStart);
      collector.addReplace(labelEnd, absEnd);
    }
    // Mark the URL suffix part atomic so inner passes don't parse _ or : inside URLs!
    collector.markAtomic(labelEnd, absEnd);
  }

  const refLinkRe = /(?<!!)\[([^\]]+)\]\[([^\]]*)\]/g;
  while ((m = refLinkRe.exec(slice)) !== null) {
    if (countPrecedingBackslashes(slice, m.index) % 2 === 1) {
      refLinkRe.lastIndex = m.index + 1;
      continue;
    }
    const start = contentStartOffset + m.index;
    const end = start + m[0].length;
    const absStart = abs(start);
    const absEnd = abs(end);
    if (collector.isAtomic(absStart, absEnd)) continue;

    const label = m[1];
    const refKey = (m[2] || label).trim().toLowerCase();
    const resolved = refLinks.get(refKey);
    if (!resolved) continue;

    const labelStart = absStart + 1;
    const labelEnd = labelStart + label.length;
    const active = caretOrHiddenPartSelectionIntersectsRange(
      state,
      absStart,
      absEnd,
      labelStart,
      labelEnd
    );

    collector.addMark(labelStart, labelEnd, 'cm-md-link', {
      'data-href': resolved.url,
      title: `${resolved.title ? `${resolved.title} — ` : ''}${resolved.url} (Cmd/Ctrl+Click to open)`,
    });

    if (active) {
      collector.addMark(absStart, labelStart, 'cm-md-marker');
      collector.addMark(labelEnd, absEnd, 'cm-md-marker');
    } else {
      collector.addReplace(absStart, labelStart);
      collector.addReplace(labelEnd, absEnd);
    }
    collector.markAtomic(labelEnd, absEnd);
  }

  // -------------------------------------------------------------------------
  // Pass 7: Backslash escapes (\*, \#, \[, \$, etc.)
  // -------------------------------------------------------------------------
  const escapeRe = /\\([\\`*_{}[\]()#+\-.!~^=<>|$])/g;
  while ((m = escapeRe.exec(slice)) !== null) {
    const start = contentStartOffset + m.index;
    const absStart = abs(start);
    const absEnd = absStart + 2;
    if (collector.isAtomic(absStart, absEnd)) continue;

    collector.markAtomic(absStart, absEnd);
    const active = caretIntersectsRange(state, absStart, absEnd);
    if (active) {
      collector.addMark(absStart, absStart + 1, 'cm-md-marker');
    } else {
      collector.addReplace(absStart, absStart + 1);
    }
  }

  // -------------------------------------------------------------------------
  // Pass 8: Paired Inline Formatting (Bold+Italic, Bold, Italic, Strike,
  //         Highlight, Subscript, Superscript, <u>, <kbd>)
  // -------------------------------------------------------------------------
  const applyPaired = (
    re: RegExp,
    openLen: number | ((match: RegExpExecArray) => number),
    closeLen: number | ((match: RegExpExecArray) => number),
    className: string
  ): void => {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(slice)) !== null) {
      const start = contentStartOffset + match.index;
      const end = start + match[0].length;
      const absStart = abs(start);
      const absEnd = abs(end);
      const oLen = typeof openLen === 'function' ? openLen(match) : openLen;
      const cLen = typeof closeLen === 'function' ? closeLen(match) : closeLen;

      // Skip if either delimiter sits inside an atomic span (code/math/url/escape)
      if (
        collector.isAtomic(absStart, absStart + oLen) ||
        collector.isAtomic(absEnd - cLen, absEnd)
      ) {
        continue;
      }

      const contentFrom = absStart + oLen;
      const contentTo = absEnd - cLen;
      if (contentFrom >= contentTo) continue;

      const active = caretIntersectsRange(state, absStart, absEnd);
      // Use `inclusive: true` so inline widgets (`$math$`, `[^fn]`, `:emoji:`)
      // positioned at the start/end boundary (e.g. `<u>$W$</u>`, `<u>通过 $W$</u>`)
      // are wrapped INSIDE the mark span rather than excluded outside it.
      collector.addMark(contentFrom, contentTo, className, undefined, true);

      if (active) {
        collector.addMark(absStart, contentFrom, 'cm-md-marker');
        collector.addMark(contentTo, absEnd, 'cm-md-marker');
      } else {
        collector.addReplace(absStart, contentFrom);
        collector.addReplace(contentTo, absEnd);
        if (className === 'cm-md-kbd' && contentTo - contentFrom <= 24) {
          glueKinsokuAround(collector, lineText, lineFrom, start, end);
        }
      }
    }
  };

  // Bold + Italic (***text*** or ___text___)
  applyPaired(
    /(?<!\\)\*\*\*(?!\s)([^\n]+?)(?<!\s)\*\*\*/g,
    3,
    3,
    'cm-md-strong cm-md-em'
  );
  applyPaired(
    /(?<![\p{L}\p{N}_\\])___(?!_)(?!\s)([^\n]+?)(?<!\s)(?<!_)___(?![\p{L}\p{N}_])/gu,
    3,
    3,
    'cm-md-strong cm-md-em'
  );

  // Bold (**text** or __text__)
  applyPaired(
    /(?<!\*)(?<!\\)\*\*(?!\*)(?!\s)([^\n]+?)(?<!\s)(?<!\*)\*\*(?!\*)/g,
    2,
    2,
    'cm-md-strong'
  );
  applyPaired(
    /(?<![\p{L}\p{N}_\\])__(?!_)(?!\s)([^\n]+?)(?<!\s)(?<!_)__(?![\p{L}\p{N}_])/gu,
    2,
    2,
    'cm-md-strong'
  );

  // Italic (*text* or _text_)
  applyPaired(
    /(?<!\*)(?<!\\)\*(?!\*)(?!\s)([^*\n]+?)(?<!\s)(?<!\*)\*(?!\*)/g,
    1,
    1,
    'cm-md-em'
  );
  applyPaired(
    /(?<![\p{L}\p{N}_\\])_(?!_)(?!\s)([^_\n]+?)(?<!\s)(?<!_)_(?![\p{L}\p{N}_])/gu,
    1,
    1,
    'cm-md-em'
  );

  // Strikethrough (~~text~~)
  applyPaired(/(?<!~)(?<!\\)~~(?!~)(?!\s)([^\n]+?)(?<!\s)~~(?!~)/g, 2, 2, 'cm-md-strike');

  // Highlight (==text==)
  applyPaired(/(?<!=)(?<!\\)==(?!=)(?!\s)([^\n]+?)(?<!\s)==(?!=)/g, 2, 2, 'cm-md-highlight');

  // Subscript (~sub~ — careful not to collide with ~~strike~~)
  applyPaired(/(?<!~)(?<!\\)~(?!~)(?!\s)([^~\s][^~\n]*?)(?<!\s)~(?!~)/g, 1, 1, 'cm-md-sub');

  // Superscript (^sup^ — careful not to collide with [^footnote])
  applyPaired(/(?<!\[)(?<!\\)\^(?!\s)([^^\s][^^\n]*?)(?<!\s)\^/g, 1, 1, 'cm-md-sup');

  // Underline (<u>text</u>)
  applyPaired(/<u>([^\n]+?)<\/u>/gi, 3, 4, 'cm-md-underline');

  // Keyboard key (<kbd>Ctrl</kbd>)
  applyPaired(/<kbd>([^\n]+?)<\/kbd>/gi, 5, 6, 'cm-md-kbd');

  // -------------------------------------------------------------------------
  // Pass 9: Emoji Shortcodes (:rocket:, :smile:, etc.)
  // -------------------------------------------------------------------------
  const emojiRe = /:([a-z0-9_+-]+):/gi;
  while ((m = emojiRe.exec(slice)) !== null) {
    const emoji = EMOJI_MAP[m[1].toLowerCase()];
    if (!emoji) continue;
    const start = contentStartOffset + m.index;
    const end = start + m[0].length;
    const absStart = abs(start);
    const absEnd = abs(end);
    if (collector.isAtomic(absStart, absEnd)) continue;

    const active = caretOrInteriorSelectionIntersectsRange(state, absStart, absEnd);
    if (!active) {
      collector.addReplace(
        absStart,
        absEnd,
        new EmojiWidget(emoji, m[0], isRangeInsideSelection(state, absStart, absEnd))
      );
      glueKinsokuAround(collector, lineText, lineFrom, start, end);
    }
  }
}

// ---------------------------------------------------------------------------
// Document-level index (reference links, footnote defs, callouts, tables)
// ---------------------------------------------------------------------------

interface InlineContextIndex {
  structure: DocumentStructure;
  codeBlockByLine: Map<number, FencedCodeBlock>;
  tableLines: Set<number>;
  setextHeadingLines: Map<number, 1 | 2>;
  setextUnderlineLines: Map<number, number>; // underlineLine -> headingLine
  calloutByLine: Map<
    number,
    {
      type: CalloutType;
      title: string;
      isFirst: boolean;
      isLast: boolean;
      prefixEndOffset: number;
    }
  >;
  refLinks: Map<string, { url: string; title?: string }>;
  footnoteDefs: Map<string, number>;
  defListTerms: Set<number>;
  defListDefs: Set<number>;
}

function buildInlineContextIndex(
  docText: string,
  precomputedStructure?: DocumentStructure | null,
  precomputedTables?: ParsedTable[]
): InlineContextIndex {
  const structure = precomputedStructure ?? scanDocumentStructure(docText);
  const tables = precomputedTables ?? parseMarkdownTables(docText, structure);

  const codeBlockByLine = new Map<number, FencedCodeBlock>();
  for (const cb of structure.codeBlocks) {
    for (let ln = cb.startLine; ln <= cb.endLine; ln++) {
      codeBlockByLine.set(ln, cb);
    }
  }

  const tableLines = new Set<number>();
  for (const t of tables) {
    for (let ln = t.startLine; ln <= t.endLine; ln++) {
      tableLines.add(ln);
    }
  }

  const setextHeadingLines = new Map<number, 1 | 2>();
  const setextUnderlineLines = new Map<number, number>();
  for (const sh of structure.setextHeadings) {
    setextHeadingLines.set(sh.headingLine, sh.level);
    setextUnderlineLines.set(sh.underlineLine, sh.headingLine);
  }

  const refLinks = new Map<string, { url: string; title?: string }>();
  const footnoteDefs = new Map<string, number>();
  const calloutByLine = new Map<
    number,
    {
      type: CalloutType;
      title: string;
      isFirst: boolean;
      isLast: boolean;
      prefixEndOffset: number;
    }
  >();
  const defListTerms = new Set<number>();
  const defListDefs = new Set<number>();

  const { lines, protectedLines } = structure;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (protectedLines.has(line.number) || tableLines.has(line.number)) {
      continue;
    }

    // Footnote definitions
    const fnMatch = FOOTNOTE_DEF_RE.exec(line.text);
    if (fnMatch) {
      footnoteDefs.set(fnMatch[2], line.number);
    }

    // Reference link definitions
    const refMatch = REF_LINK_DEF_RE.exec(line.text);
    if (refMatch && !line.text.trim().startsWith('[^')) {
      refLinks.set(refMatch[1].trim().toLowerCase(), {
        url: refMatch[2],
        title: refMatch[3],
      });
    }

    // GitHub / Typora Callouts (> [!NOTE] ...)
    const calloutMatch = CALLOUT_START_RE.exec(line.text);
    if (calloutMatch) {
      const type = calloutMatch[2].toLowerCase() as CalloutType;
      const title = (calloutMatch[3] ?? '').trim();
      const groupIndices: number[] = [i];

      let j = i + 1;
      while (j < lines.length) {
        if (protectedLines.has(lines[j].number)) break;
        if (!BLOCKQUOTE_RE.test(lines[j].text)) break;
        // Stop if a new callout begins
        if (CALLOUT_START_RE.test(lines[j].text)) break;
        groupIndices.push(j);
        j += 1;
      }

      groupIndices.forEach((lineIdx, posInGroup) => {
        const l = lines[lineIdx];
        const bqMatch = BLOCKQUOTE_RE.exec(l.text);
        calloutByLine.set(l.number, {
          type,
          title,
          isFirst: posInGroup === 0,
          isLast: posInGroup === groupIndices.length - 1,
          prefixEndOffset: bqMatch ? bqMatch[0].length : 0,
        });
      });

      i = groupIndices[groupIndices.length - 1];
      continue;
    }

    // Definition Lists (Term\n: Definition)
    if (
      i > 0 &&
      DEF_LIST_LINE_RE.test(line.text) &&
      !protectedLines.has(lines[i - 1].number) &&
      !tableLines.has(lines[i - 1].number) &&
      lines[i - 1].text.trim().length > 0 &&
      !DEF_LIST_LINE_RE.test(lines[i - 1].text)
    ) {
      defListTerms.add(lines[i - 1].number);
      defListDefs.add(line.number);
      let k = i + 1;
      while (k < lines.length && DEF_LIST_LINE_RE.test(lines[k].text)) {
        defListDefs.add(lines[k].number);
        k += 1;
      }
    }
  }

  return {
    structure,
    codeBlockByLine,
    tableLines,
    setextHeadingLines,
    setextUnderlineLines,
    calloutByLine,
    refLinks,
    footnoteDefs,
    defListTerms,
    defListDefs,
  };
}

// ---------------------------------------------------------------------------
// Main Decoration Builder for Visible Ranges
// ---------------------------------------------------------------------------

function buildInlineDecorations(
  view: EditorView,
  index: InlineContextIndex
): DecorationSet {
  const state = view.state;
  const doc = state.doc;
  if (doc.length === 0) return Decoration.none;

  const options = state.facet(livePreviewOptionsFacet);
  const activeLines = getCaretLineNumbers(state);
  const decos: Range<Decoration>[] = [];
  const processedLines = new Set<number>();

  const isPlainListLine = (lineNum: number): boolean => {
    if (lineNum < 1 || lineNum > doc.lines) return false;
    if (index.structure.protectedLines.has(lineNum) || index.tableLines.has(lineNum)) {
      return false;
    }
    const text = doc.line(lineNum).text;
    return (
      TASK_LIST_RE.test(text) ||
      UL_RE.test(text) ||
      UNICODE_BULLET_RE.test(text) ||
      OL_RE.test(text)
    );
  };

  const isPlainBlockquoteLine = (lineNum: number): boolean => {
    if (lineNum < 1 || lineNum > doc.lines) return false;
    if (
      index.structure.protectedLines.has(lineNum) ||
      index.tableLines.has(lineNum) ||
      index.calloutByLine.has(lineNum)
    ) {
      return false;
    }
    return BLOCKQUOTE_RE.test(doc.line(lineNum).text);
  };

  for (const { from, to } of view.visibleRanges) {
    const startLine = doc.lineAt(from).number;
    const endLine = doc.lineAt(to).number;

    for (let ln = startLine; ln <= endLine; ln++) {
      if (processedLines.has(ln)) continue;
      processedLines.add(ln);

      const line = doc.line(ln);
      const lineText = line.text;
      const isLineActive = activeLines.has(ln);

      // 1. Fenced code block lines (supports both top-level and list-indented code blocks)
      const codeBlock = index.codeBlockByLine.get(ln);
      if (codeBlock) {
        // Mermaid blocks when inactive are replaced by StateField widget
        const classes = ['cm-md-codeblock-line'];
        if (ln === codeBlock.startLine) classes.push('cm-md-codeblock-start');
        if (ln === codeBlock.endLine && codeBlock.closed) {
          classes.push('cm-md-codeblock-end');
          if (!isLineActive && codeBlock.language !== 'mermaid') {
            classes.push('cm-md-codeblock-end-collapsed');
          }
        }
        if (codeBlock.indentSpaces >= 2) {
          classes.push('cm-md-codeblock-indented');
        }
        if (options.showLineNumbersInCode && ln > codeBlock.startLine && ln < codeBlock.endLine) {
          classes.push('cm-md-codeblock-numbered');
        }

        const indentLevel =
          codeBlock.indentSpaces >= 2
            ? Math.min(4, Math.max(1, Math.floor((codeBlock.indentSpaces + 1) / 3)))
            : 0;
        const lineAttrs =
          indentLevel > 0
            ? {
                style: `--code-indent: calc(var(--list-gutter) + ${(indentLevel - 1).toFixed(0)} * var(--list-step));`,
              }
            : undefined;
        decos.push(
          Decoration.line({
            class: classes.join(' '),
            ...(lineAttrs ? { attributes: lineAttrs } : {}),
          }).range(line.from)
        );

        if (codeBlock.language !== 'mermaid') {
          if (ln === codeBlock.startLine) {
            const fencePrefix = codeBlock.fenceChar.repeat(codeBlock.fenceLen);
            if (!isLineActive && line.from < line.to) {
              decos.push(
                Decoration.replace({
                  widget: new CodeFenceToolbarWidget(
                    codeBlock.language,
                    codeBlock.code,
                    line.from,
                    line.to,
                    fencePrefix,
                    false
                  ),
                }).range(line.from, line.to)
              );
            } else {
              if (line.from < line.to) {
                decos.push(
                  Decoration.mark({ class: 'cm-md-marker' }).range(
                    line.from,
                    line.to
                  )
                );
              }
              decos.push(
                Decoration.widget({
                  widget: new CodeFenceToolbarWidget(
                    codeBlock.language,
                    codeBlock.code,
                    line.from,
                    line.to,
                    fencePrefix,
                    true
                  ),
                  side: 1,
                }).range(line.to)
              );
            }
          } else if (ln === codeBlock.endLine && codeBlock.closed) {
            if (!isLineActive && line.from < line.to) {
              decos.push(
                Decoration.mark({
                  class: 'cm-md-codeblock-fence-dim',
                }).range(line.from, line.to)
              );
            } else if (line.from < line.to) {
              decos.push(
                Decoration.mark({ class: 'cm-md-marker' }).range(
                  line.from,
                  line.to
                )
              );
            }
          } else if (codeBlock.indentSpaces >= 2 && !isLineActive) {
            // Visually hide the shared list-indentation prefix inside nested code blocks
            // so code starts cleanly at the card's left padding while preserving source edits
            let cols = 0;
            let cut = 0;
            while (cut < lineText.length && cols < codeBlock.indentSpaces) {
              if (lineText[cut] === ' ') {
                cols += 1;
                cut += 1;
              } else if (lineText[cut] === '\t') {
                cols += 2;
                cut += 1;
              } else {
                break;
              }
            }
            if (cut > 0) {
              decos.push(Decoration.replace({}).range(line.from, line.from + cut));
            }
          }
        }
        continue;
      }

      // Style active Display Math (`$$ ... $$`) source lines in crisp monospace frame
      const activeMath = index.structure.mathBlocks.find(
        (mb) => ln >= mb.startLine && ln <= mb.endLine
      );
      if (activeMath) {
        const classes = ['cm-md-math-source-line'];
        if (ln === activeMath.startLine) classes.push('cm-md-math-source-first');
        if (ln === activeMath.endLine) classes.push('cm-md-math-source-last');
        if (
          !activeMath.singleLine &&
          (ln === activeMath.startLine || (ln === activeMath.endLine && activeMath.closed))
        ) {
          classes.push('cm-md-math-source-delim');
        }
        decos.push(Decoration.line({ class: classes.join(' ') }).range(line.from));
        continue;
      }

      // Style raw GFM Table source lines (when user explicitly clicked `</>`) in crisp monospace
      if (index.tableLines.has(ln)) {
        decos.push(Decoration.line({ class: 'cm-md-table-source-line' }).range(line.from));
        continue;
      }

      // Skip other protected lines (frontmatter, HTML blocks)
      if (index.structure.protectedLines.has(ln)) {
        continue;
      }

      // 2. Setext heading underline line
      const setextHeadingLineNum = index.setextUnderlineLines.get(ln);
      if (setextHeadingLineNum !== undefined) {
        const eitherActive =
          isLineActive || activeLines.has(setextHeadingLineNum);
        decos.push(
          Decoration.line({
            class: eitherActive
              ? 'cm-md-setext-underline'
              : 'cm-md-setext-underline cm-md-setext-underline-dim',
          }).range(line.from)
        );
        if (line.from < line.to) {
          decos.push(
            Decoration.mark({ class: 'cm-md-marker' }).range(line.from, line.to)
          );
        }
        continue;
      }

      // 3. Setext heading text line
      const setextLevel = index.setextHeadingLines.get(ln);
      if (setextLevel !== undefined) {
        decos.push(
          Decoration.line({
            class: `cm-md-heading cm-md-h${setextLevel}`,
          }).range(line.from)
        );
        decorateInlineMarkdown(
          view,
          lineText,
          line.from,
          0,
          decos,
          index.refLinks,
          index.footnoteDefs,
          options
        );
        continue;
      }

      // 4. ATX Headings (# .. ######)
      const atxMatch = ATX_HEADING_RE.exec(lineText);
      if (atxMatch) {
        const indentLen = atxMatch[1].length;
        const hashesLen = atxMatch[2].length;
        const spaceLen = atxMatch[3].length;
        const markerEnd = indentLen + hashesLen + spaceLen;

        decos.push(
          Decoration.line({
            class: `cm-md-heading cm-md-h${hashesLen}`,
          }).range(line.from)
        );

        const showHeadingMarker =
          isLineActive ||
          caretOrHiddenPartSelectionIntersectsRange(
            state,
            line.from,
            line.to,
            line.from + markerEnd,
            line.to
          );

        if (showHeadingMarker) {
          decos.push(
            Decoration.mark({ class: 'cm-md-marker' }).range(
              line.from + indentLen,
              line.from + markerEnd
            )
          );
        } else {
          decos.push(
            Decoration.replace({}).range(
              line.from + indentLen,
              line.from + markerEnd
            )
          );
        }

        decorateInlineMarkdown(
          view,
          lineText,
          line.from,
          markerEnd,
          decos,
          index.refLinks,
          index.footnoteDefs,
          options
        );
        continue;
      }

      // 5. GitHub / Typora Callouts
      const callout = index.calloutByLine.get(ln);
      if (callout) {
        const classes = ['cm-md-callout', `cm-md-callout-${callout.type}`];
        if (callout.isFirst) classes.push('cm-md-callout-first');
        if (callout.isLast) classes.push('cm-md-callout-last');
        decos.push(
          Decoration.line({ class: classes.join(' ') }).range(line.from)
        );

        if (callout.isFirst) {
          if (isLineActive) {
            if (line.from < line.to) {
              decos.push(
                Decoration.mark({ class: 'cm-md-marker' }).range(
                  line.from,
                  line.to
                )
              );
            }
          } else if (line.from < line.to) {
            decos.push(
              Decoration.replace({
                widget: new CalloutHeaderWidget(callout.type, callout.title),
              }).range(line.from, line.to)
            );
          }
          continue;
        } else {
          const prefixEnd = callout.prefixEndOffset;
          if (prefixEnd > 0) {
            if (isLineActive) {
              decos.push(
                Decoration.mark({ class: 'cm-md-marker' }).range(
                  line.from,
                  line.from + prefixEnd
                )
              );
            } else {
              decos.push(
                Decoration.replace({}).range(line.from, line.from + prefixEnd)
              );
            }
          }
          decorateInlineMarkdown(
            view,
            lineText,
            line.from,
            prefixEnd,
            decos,
            index.refLinks,
            index.footnoteDefs,
            options
          );
          continue;
        }
      }

      // 6. Standard Blockquotes (>, >>, >>>)
      const bqMatch = BLOCKQUOTE_RE.exec(lineText);
      if (bqMatch) {
        const prefix = bqMatch[0];
        const depth = Math.min(3, (prefix.match(/>/g) ?? []).length);
        const bqClasses = ['cm-md-blockquote', `cm-md-blockquote-${depth}`];
        if (!isPlainBlockquoteLine(ln - 1)) bqClasses.push('cm-md-bq-first');
        if (!isPlainBlockquoteLine(ln + 1)) bqClasses.push('cm-md-bq-last');
        decos.push(
          Decoration.line({
            class: bqClasses.join(' '),
          }).range(line.from)
        );
        // Keep `> ` prefix hidden cleanly in Live Preview (zero width shift; Backspace strips one `> `)
        decos.push(
          Decoration.replace({}).range(line.from, line.from + prefix.length)
        );
        decorateInlineMarkdown(
          view,
          lineText,
          line.from,
          prefix.length,
          decos,
          index.refLinks,
          index.footnoteDefs,
          options
        );
        continue;
      }

      // 7. Task Lists (- [ ] / - [x])
      const taskMatch = TASK_LIST_RE.exec(lineText);
      if (taskMatch) {
        const indentStr = taskMatch[1];
        const indentLen = indentStr.length;
        const visualIndent = indentStr.replace(/\t/g, '  ').length;
        const depth = Math.min(6, Math.floor(visualIndent / 2));
        const markerToken = taskMatch[2]; // e.g. "- [x]"
        const checkState = taskMatch[3].toLowerCase() === 'x';
        const fullPrefixTo = line.from + indentLen + markerToken.length + taskMatch[4].length;
        // Position of the character inside `[ ]`
        const bracketIdx = lineText.indexOf('[', indentLen);
        const checkCharPos = line.from + bracketIdx + 1;

        const taskClasses = [
          'cm-md-list-item',
          'cm-md-task-item',
          ...(checkState ? ['cm-md-task-done'] : []),
          ...(depth > 0 ? ['cm-md-list-nested'] : []),
          ...(!isPlainListLine(ln - 1) ? ['cm-md-list-first'] : []),
          ...(!isPlainListLine(ln + 1) ? ['cm-md-list-last'] : []),
        ];

        decos.push(
          Decoration.line({
            class: taskClasses.join(' '),
            attributes: { style: `--list-depth: ${depth}` },
          }).range(line.from)
        );

        // Always render crisp checkbox widget in Live Preview (zero horizontal jump on click/focus)
        decos.push(
          Decoration.replace({
            widget: new TaskCheckboxWidget(checkState, checkCharPos),
          }).range(line.from, fullPrefixTo)
        );

        decorateInlineMarkdown(
          view,
          lineText,
          line.from,
          indentLen + markerToken.length + taskMatch[4].length,
          decos,
          index.refLinks,
          index.footnoteDefs,
          options
        );
        continue;
      }

      // 8. Unordered Lists (- , * , + , plus pasted Unicode bullets • / · / ◦ / ▪)
      const ulMatch = UL_RE.exec(lineText) ?? UNICODE_BULLET_RE.exec(lineText);
      if (ulMatch) {
        const indentStr = ulMatch[1];
        const indentLen = indentStr.length;
        const visualIndent = indentStr.replace(/\t/g, '  ').length;
        const depth = Math.min(6, Math.floor(visualIndent / 2));
        const fullPrefixTo = line.from + indentLen + ulMatch[2].length + ulMatch[3].length;

        const ulClasses = [
          'cm-md-list-item',
          'cm-md-ul-item',
          ...(depth > 0 ? ['cm-md-list-nested'] : []),
          ...(!isPlainListLine(ln - 1) ? ['cm-md-list-first'] : []),
          ...(!isPlainListLine(ln + 1) ? ['cm-md-list-last'] : []),
        ];

        decos.push(
          Decoration.line({
            class: ulClasses.join(' '),
            attributes: { style: `--list-depth: ${depth}` },
          }).range(line.from)
        );

        // Always keep geometric bullet widget in Live Preview (zero horizontal shift or raw marker flash)
        decos.push(
          Decoration.replace({
            widget: new BulletDotWidget(depth),
          }).range(line.from, fullPrefixTo)
        );

        decorateInlineMarkdown(
          view,
          lineText,
          line.from,
          indentLen + ulMatch[2].length + ulMatch[3].length,
          decos,
          index.refLinks,
          index.footnoteDefs,
          options
        );
        continue;
      }

      // 9. Ordered Lists (1. , 2) )
      const olMatch = OL_RE.exec(lineText);
      if (olMatch) {
        const indentStr = olMatch[1];
        const indentLen = indentStr.length;
        const visualIndent = indentStr.replace(/\t/g, '  ').length;
        const depth = Math.min(6, Math.floor(visualIndent / 2));
        const fullPrefixTo = line.from + indentLen + olMatch[2].length + olMatch[3].length;

        const olClasses = [
          'cm-md-list-item',
          'cm-md-ol-item',
          ...(depth > 0 ? ['cm-md-list-nested'] : []),
          ...(!isPlainListLine(ln - 1) ? ['cm-md-list-first'] : []),
          ...(!isPlainListLine(ln + 1) ? ['cm-md-list-last'] : []),
        ];

        decos.push(
          Decoration.line({
            class: olClasses.join(' '),
            attributes: { style: `--list-depth: ${depth}` },
          }).range(line.from)
        );
        // Always keep right-aligned tabular ordered marker widget in Live Preview (zero horizontal shift)
        decos.push(
          Decoration.replace({
            widget: new OrderedListMarkerWidget(olMatch[2]),
          }).range(line.from, fullPrefixTo)
        );

        decorateInlineMarkdown(
          view,
          lineText,
          line.from,
          indentLen + olMatch[2].length + olMatch[3].length,
          decos,
          index.refLinks,
          index.footnoteDefs,
          options
        );
        continue;
      }

      // 10. Footnote Definitions ([^id]: text)
      const fnDefMatch = FOOTNOTE_DEF_RE.exec(lineText);
      if (fnDefMatch) {
        const labelEnd = lineText.indexOf(fnDefMatch[1]) + fnDefMatch[1].length;
        decos.push(
          Decoration.line({ class: 'cm-md-footnote-def' }).range(line.from)
        );
        decos.push(
          Decoration.mark({ class: 'cm-md-footnote-def-label' }).range(
            line.from,
            line.from + labelEnd
          )
        );
        decorateInlineMarkdown(
          view,
          lineText,
          line.from,
          labelEnd,
          decos,
          index.refLinks,
          index.footnoteDefs,
          options
        );
        continue;
      }

      // 11. Definition Lists (Term / : Definition)
      if (index.defListTerms.has(ln)) {
        decos.push(
          Decoration.line({ class: 'cm-md-deflist-term' }).range(line.from)
        );
        decorateInlineMarkdown(
          view,
          lineText,
          line.from,
          0,
          decos,
          index.refLinks,
          index.footnoteDefs,
          options
        );
        continue;
      }

      if (index.defListDefs.has(ln)) {
        const defMatch = DEF_LIST_LINE_RE.exec(lineText);
        const prefixLen = defMatch ? defMatch[0].length : 0;
        decos.push(
          Decoration.line({ class: 'cm-md-deflist-def' }).range(line.from)
        );
        if (prefixLen > 0) {
          if (isLineActive) {
            decos.push(
              Decoration.mark({ class: 'cm-md-marker' }).range(
                line.from,
                line.from + prefixLen
              )
            );
          } else {
            decos.push(
              Decoration.replace({}).range(line.from, line.from + prefixLen)
            );
          }
        }
        decorateInlineMarkdown(
          view,
          lineText,
          line.from,
          prefixLen,
          decos,
          index.refLinks,
          index.footnoteDefs,
          options
        );
        continue;
      }

      // 12. Reference Link Definitions ([id]: url) — dim subtly when inactive
      if (REF_LINK_DEF_RE.test(lineText) && !lineText.trim().startsWith('[^')) {
        decos.push(
          Decoration.line({ class: 'cm-md-ref-def' }).range(line.from)
        );
        continue;
      }

      // 13. Blank lines (steady zero-jump Typora paragraph rhythm — never changes height on click)
      if (lineText.trim() === '') {
        decos.push(
          Decoration.line({
            class: 'cm-md-blank-line',
          }).range(line.from)
        );
        continue;
      }

      // 14. Standard paragraph line — tag prose paragraphs (excluding standalone images)
      // so Chinese 2-character typographic first-line indent (`text-indent: 2ic`) applies cleanly.
      // Also collapse stray/habitual leading spaces (`  ` or `　　`) on prose paragraphs into true
      // 2-character visual typography so users never see narrow half-width space gaps or green space selections!
      if (!/^[ \t]*!\[[^\]]*\]\([^)]+\)[ \t]*$/.test(lineText)) {
        const collapsedLeadLen = getParagraphCollapsedLeadingSpaceLength(
          lineText,
          options.paragraphFirstLineIndent
        );
        const paragraphClass =
          collapsedLeadLen > 0 && !options.paragraphFirstLineIndent
            ? 'cm-md-paragraph cm-md-paragraph-indented'
            : 'cm-md-paragraph';
        decos.push(
          Decoration.line({
            class: paragraphClass,
          }).range(line.from)
        );
        if (collapsedLeadLen > 0) {
          decos.push(
            Decoration.replace({}).range(line.from, line.from + collapsedLeadLen)
          );
        }
        decorateInlineMarkdown(
          view,
          lineText,
          line.from,
          collapsedLeadLen,
          decos,
          index.refLinks,
          index.footnoteDefs,
          options
        );
      } else {
        decorateInlineMarkdown(
          view,
          lineText,
          line.from,
          0,
          decos,
          index.refLinks,
          index.footnoteDefs,
          options
        );
      }
    }
  }

  return Decoration.set(decos, true);
}

// ---------------------------------------------------------------------------
// ViewPlugin + Ctrl/Cmd+Click Link Handler
// ---------------------------------------------------------------------------

function buildInlineContextIndexFromState(state: EditorState): InlineContextIndex {
  const cached = state.field(documentStructureField, false);
  if (cached) {
    return buildInlineContextIndex(
      cached.docText,
      cached.structure,
      cached.tables
    );
  }
  return buildInlineContextIndex(state.doc.toString());
}

export const inlinePreviewPlugin = ViewPlugin.fromClass(
  class InlinePreviewPlugin {
    decorations: DecorationSet;
    private index: InlineContextIndex;

    constructor(view: EditorView) {
      this.index = buildInlineContextIndexFromState(view.state);
      this.decorations = buildInlineDecorations(view, this.index);
    }

    update(update: ViewUpdate): void {
      if (update.docChanged) {
        this.index = buildInlineContextIndexFromState(update.state);
        this.decorations = buildInlineDecorations(update.view, this.index);
      } else if (
        update.selectionSet ||
        update.viewportChanged ||
        update.transactions.some((tr) => tr.reconfigured)
      ) {
        this.decorations = buildInlineDecorations(update.view, this.index);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

/**
 * Handles:
 * 1. Ctrl/Cmd+Click on `.cm-md-link` tokens to open external URLs safely.
 * 2. Single-click on `.cm-md-wikilink` pills -> opens/creates the Concept Card in the Right-Side Preview Drawer.
 * 3. Double-click (or Cmd/Ctrl+Click) on `.cm-md-wikilink` pills -> opens/creates the Concept Card directly as a Document Tab
 *    (Alt/Option+Click still places caret inside for raw `[[Concept]]` syntax editing).
 */
const WIKI_DBLCLICK_WINDOW_MS = 220;

let pendingWikiClick: {
  x: number;
  y: number;
  target: string;
  endPos: number | null;
  detail: number;
  openInTabModifier: boolean;
} | null = null;

let wikiSingleClickTimer: ReturnType<typeof setTimeout> | null = null;
let lastWikiTabOpen: { target: string; at: number } | null = null;

function cancelPendingWikiSingleClick(): void {
  if (wikiSingleClickTimer !== null) {
    clearTimeout(wikiSingleClickTimer);
    wikiSingleClickTimer = null;
  }
}

function moveCaretAfterWikiPill(view: EditorView, endPos: number | null): void {
  if (endPos === null) return;
  const safeEnd = Math.max(0, Math.min(endPos, view.state.doc.length));
  view.dispatch({ selection: EditorSelection.cursor(safeEnd) });
}

function triggerWikiOpenInTab(view: EditorView, target: string, endPos: number | null): boolean {
  const options = view.state.facet(livePreviewOptionsFacet);
  const handler = options.onOpenWikiLinkInTab ?? options.onOpenWikiLink;
  if (!handler) return false;

  const now = Date.now();
  if (lastWikiTabOpen && lastWikiTabOpen.target === target && now - lastWikiTabOpen.at < 260) {
    return true;
  }
  lastWikiTabOpen = { target, at: now };

  cancelPendingWikiSingleClick();
  moveCaretAfterWikiPill(view, endPos);
  handler(target);
  return true;
}

export const inlineLinkClickHandler: Extension = EditorView.domEventHandlers({
  mousedown(event, view) {
    const targetEl = event.target as HTMLElement | null;

    // Wiki-link pill tracking (allow Alt+Click or Shift+Click selection without intercepting)
    const wikiEl = targetEl?.closest('.cm-md-wikilink') as HTMLElement | null;
    if (wikiEl && event.button === 0 && !event.altKey && !event.shiftKey) {
      const wikiTarget = wikiEl.getAttribute('data-wiki-target');
      const rawEnd = wikiEl.getAttribute('data-wiki-end');
      const endPos = rawEnd !== null ? Number.parseInt(rawEnd, 10) : NaN;
      if (wikiTarget) {
        const safeEnd = Number.isFinite(endPos) ? endPos : null;
        pendingWikiClick = {
          x: event.clientX,
          y: event.clientY,
          target: wikiTarget,
          endPos: safeEnd,
          detail: event.detail,
          openInTabModifier: event.metaKey || event.ctrlKey,
        };
        // Prevent CodeMirror from moving the caret inside `[[Concept]]` (which would expand
        // raw `[[` `]]` brackets and shift the pill horizontally right before the 2nd click
        // of a double-click, or double-click-select the word). Alt/Option+Click still edits raw syntax.
        if (event.detail >= 2 || event.metaKey || event.ctrlKey) {
          cancelPendingWikiSingleClick();
        }
        event.preventDefault();
        return true;
      }
      return false;
    }
    pendingWikiClick = null;

    if (!(event.metaKey || event.ctrlKey)) return false;
    const linkEl = targetEl?.closest('.cm-md-link') as HTMLElement | null;
    if (!linkEl) return false;

    const href = linkEl.getAttribute('data-href');
    if (!href) return false;

    event.preventDefault();
    event.stopPropagation();

    const options = view.state.facet(livePreviewOptionsFacet);
    if (options.onOpenLink) {
      options.onOpenLink(href);
    } else if (/^(https?:|mailto:)/i.test(href)) {
      window.open(href, '_blank', 'noopener,noreferrer');
    }
    return true;
  },
  click(event, view) {
    const pending = pendingWikiClick;
    pendingWikiClick = null;
    if (!pending || event.altKey || event.shiftKey) return false;

    const dist = Math.hypot(event.clientX - pending.x, event.clientY - pending.y);
    if (dist > 6) return false;

    const clickCount = Math.max(event.detail, pending.detail);

    // Double-click or Cmd/Ctrl+Click -> open Concept Card directly in a Document Tab
    if (clickCount >= 2 || pending.openInTabModifier) {
      event.preventDefault();
      event.stopPropagation();
      return triggerWikiOpenInTab(view, pending.target, pending.endPos);
    }

    // Single-click: ignore if user dragged a text selection
    if (!view.state.selection.main.empty) return false;

    const options = view.state.facet(livePreviewOptionsFacet);
    if (!options.onOpenWikiLink) return false;

    event.preventDefault();
    event.stopPropagation();
    // Keep the clicked [[Concept]] pill visually crisp by placing caret right after `]]`
    moveCaretAfterWikiPill(view, pending.endPos);

    // If a Tab handler is wired, briefly wait to disambiguate single-click vs double-click
    // so double-clicking opens the Tab directly without flashing the right-side drawer first.
    if (options.onOpenWikiLinkInTab) {
      cancelPendingWikiSingleClick();
      const targetName = pending.target;
      wikiSingleClickTimer = setTimeout(() => {
        wikiSingleClickTimer = null;
        options.onOpenWikiLink?.(targetName);
      }, WIKI_DBLCLICK_WINDOW_MS);
    } else {
      options.onOpenWikiLink(pending.target);
    }
    return true;
  },
  dblclick(event, view) {
    const targetEl = event.target as HTMLElement | null;
    const wikiEl = targetEl?.closest('.cm-md-wikilink') as HTMLElement | null;
    if (!wikiEl || event.altKey || event.shiftKey) return false;

    const wikiTarget = wikiEl.getAttribute('data-wiki-target');
    if (!wikiTarget) return false;
    const rawEnd = wikiEl.getAttribute('data-wiki-end');
    const endPos = rawEnd !== null ? Number.parseInt(rawEnd, 10) : NaN;

    event.preventDefault();
    event.stopPropagation();
    return triggerWikiOpenInTab(
      view,
      wikiTarget,
      Number.isFinite(endPos) ? endPos : null
    );
  },
});

const PROSE_GLOBAL_COLLAPSE_LEAD_RE = /^([ \t\u3000]{1,4})(?=\S)/;
const PROSE_IMPLICIT_INDENT_LEAD_RE = /^( {2,3}|\t|\u3000{1,2})(?=\S)/;

/**
 * Returns the length of leading whitespace on a plain Markdown prose paragraph
 * that should be visually collapsed in Live Preview into pure CSS 2-character
 * Chinese typographic indentation (`text-indent: 2ic` / `2em`) instead of
 * rendering narrow selectable ASCII space boxes.
 */
export function getParagraphCollapsedLeadingSpaceLength(
  lineText: string,
  globalParagraphIndent: boolean
): number {
  if (!lineText || lineText.trim() === '') return 0;
  // Never collapse prefixes on structural Markdown syntax lines
  if (
    ATX_HEADING_RE.test(lineText) ||
    BLOCKQUOTE_RE.test(lineText) ||
    TASK_LIST_RE.test(lineText) ||
    UL_RE.test(lineText) ||
    UNICODE_BULLET_RE.test(lineText) ||
    OL_RE.test(lineText) ||
    FOOTNOTE_DEF_RE.test(lineText) ||
    DEF_LIST_LINE_RE.test(lineText) ||
    REF_LINK_DEF_RE.test(lineText) ||
    /^[ \t]*!\[[^\]]*\]\([^)]+\)[ \t]*$/.test(lineText)
  ) {
    return 0;
  }
  const match = globalParagraphIndent
    ? PROSE_GLOBAL_COLLAPSE_LEAD_RE.exec(lineText)
    : PROSE_IMPLICIT_INDENT_LEAD_RE.exec(lineText);
  return match ? match[1].length : 0;
}

export function getHiddenLinePrefixLength(
  lineText: string,
  paragraphFirstLineIndent = false
): number {
  const task = TASK_LIST_RE.exec(lineText);
  if (task) return task[1].length + task[2].length + task[4].length;

  const ul = UL_RE.exec(lineText) ?? UNICODE_BULLET_RE.exec(lineText);
  if (ul) return ul[1].length + ul[2].length + ul[3].length;

  const ol = OL_RE.exec(lineText);
  if (ol) return ol[1].length + ol[2].length + ol[3].length;

  const bq = BLOCKQUOTE_RE.exec(lineText);
  if (bq && !CALLOUT_START_RE.test(lineText)) return bq[0].length;

  return getParagraphCollapsedLeadingSpaceLength(lineText, paragraphFirstLineIndent);
}

/**
 * Typora / Notion-grade WYSIWYG cursor guard for hidden line prefixes
 * (list bullets/numbers/checkboxes, blockquotes `> `):
 * - Clicking to the left of a bullet/number/blockquote places the caret cleanly at
 *   the start of the text (`◦ |First`), never before the bullet or overlapping the fold toggle.
 * - Pressing ArrowLeft / C-b from `◦ |First` steps smoothly to the end of the previous line.
 * - Pressing Home / Cmd+Left / C-a from inside the item snaps cleanly to `◦ |First`.
 * - ATX headings (`# ` .. `###### `) reveal their `#` markers on active cursor so they are NOT hidden.
 * - Only active in Live Preview (never active in Source Code Mode).
 */
export const livePreviewLinePrefixGuard: Extension = EditorState.transactionFilter.of(
  (tr) => {
    if (tr.docChanged || !tr.selection) return tr;
    if (!tr.isUserEvent('select') && !tr.isUserEvent('move')) return tr;
    const sel = tr.selection.main;
    if (!sel.empty) return tr;

    const doc = tr.state.doc;
    const pos = sel.head;
    const line = doc.lineAt(pos);

    const cached = tr.startState.field(documentStructureField, false);
    if (cached?.structure?.protectedLines.has(line.number)) {
      return tr;
    }

    const options = tr.startState.facet(livePreviewOptionsFacet);
    const prefixLen = getHiddenLinePrefixLength(line.text, options.paragraphFirstLineIndent);
    if (prefixLen <= 0) return tr;

    const prefixEnd = line.from + prefixLen;
    if (pos < line.from || pos >= prefixEnd) return tr;

    const oldHead = tr.startState.selection.main.head;
    // Moving left (ArrowLeft / C-b) from the exact start of the item's text -> step cleanly to end of previous line
    if (
      oldHead === prefixEnd &&
      line.number > 1 &&
      !tr.isUserEvent('select.pointer') &&
      !tr.isUserEvent('move.linestart')
    ) {
      const prevLine = doc.line(line.number - 1);
      return [tr, { selection: EditorSelection.cursor(prevLine.to), sequential: true }];
    }

    // Clicking left of bullet / ArrowRight from previous line / Home / C-a -> snap cleanly to text start
    return [tr, { selection: EditorSelection.cursor(prefixEnd), sequential: true }];
  }
);

const SELECTED_MARK = Decoration.mark({ class: 'cm-md-selected' });

function buildSelectionMarkDecorations(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const r of view.state.selection.ranges) {
    if (r.from < r.to) {
      ranges.push(SELECTED_MARK.range(r.from, r.to));
    }
  }
  return ranges.length > 0 ? Decoration.set(ranges, true) : Decoration.none;
}

/**
 * Mirrors active non-empty selection ranges as inline `cm-md-selected` marks so
 * spans with their own background inside `.cm-content` (such as `==highlight==`,
 * inline `code`, `<kbd>`, and note anchors) always render the selection background
 * cleanly on top of their inline background (CM6's `.cm-selectionLayer` sits
 * behind `.cm-content` and would otherwise be occluded by opaque inline marks).
 */
export const selectionHighlightOverlayExtension: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildSelectionMarkDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.selectionSet || update.docChanged) {
        this.decorations = buildSelectionMarkDecorations(update.view);
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
  }
);
