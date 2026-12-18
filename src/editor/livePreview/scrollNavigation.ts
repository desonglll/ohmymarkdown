import { EditorView } from '@codemirror/view';

export interface ScrollToLineOptions {
  /** Desired pixel offset from the top of `view.scrollDOM` (default 28px). */
  topOffset?: number;
  /** True when jumping to the synthetic document title header above line 1. */
  isDocTitle?: boolean;
  /** Optional custom caret offset when `isDocTitle` is true. */
  docTitleCaretPos?: number;
}

export interface ScrollToRangeOptions {
  /** Alignment inside the scroll viewport (`'center'` or `'start'`, default `'center'`). */
  align?: 'center' | 'start';
  /** Pixel offset from top when `align === 'start'` (default 32px). */
  topOffset?: number;
}

/**
 * Pure calculation for the exact `scrollTop` that places a target block or
 * measured DOM coordinate cleanly inside `scrollDOM`.
 */
export function computeTargetScrollTop(params: {
  currentScrollTop: number;
  viewportHeight: number;
  scrollerRectTop: number;
  coordsTop: number | null;
  coordsBottom: number | null;
  blockTop: number | null;
  blockHeight: number;
  align: 'start' | 'center';
  topOffset: number;
}): number | null {
  const {
    currentScrollTop,
    viewportHeight,
    scrollerRectTop,
    coordsTop,
    coordsBottom,
    blockTop,
    blockHeight,
    align,
    topOffset,
  } = params;

  if (coordsTop !== null && Number.isFinite(coordsTop)) {
    const relativeTop = coordsTop - scrollerRectTop;
    if (align === 'center' && viewportHeight > 0) {
      const h =
        coordsBottom !== null && Number.isFinite(coordsBottom)
          ? Math.max(0, coordsBottom - coordsTop)
          : blockHeight;
      return Math.max(
        0,
        Math.round(currentScrollTop + relativeTop + h / 2 - viewportHeight * 0.42)
      );
    }
    return Math.max(0, Math.round(currentScrollTop + relativeTop - topOffset));
  }

  if (blockTop !== null && Number.isFinite(blockTop)) {
    if (align === 'center' && viewportHeight > 0) {
      return Math.max(
        0,
        Math.round(blockTop + blockHeight / 2 - viewportHeight * 0.42)
      );
    }
    return Math.max(0, Math.round(blockTop - topOffset));
  }

  return null;
}

const jumpPulseTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/**
 * Briefly illuminates the destination `.cm-line` after an Outline / Search /
 * `[TOC]` / Note jump so the reader's eye locks onto the landing line instantly.
 */
function pulseTargetLine(view: EditorView, pos: number): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const safePos = Math.max(0, Math.min(pos, view.state.doc.length));
    const domPos = view.domAtPos(safePos);
    const baseNode = domPos.node;
    const el =
      baseNode instanceof HTMLElement
        ? baseNode
        : baseNode.parentElement;
    const lineEl = el?.closest?.('.cm-line') as HTMLElement | null;
    if (!lineEl || !lineEl.isConnected) return;

    const prevTimer = jumpPulseTimers.get(lineEl);
    if (prevTimer !== undefined) {
      clearTimeout(prevTimer);
    }

    lineEl.classList.remove('om-jump-line-pulse');
    // Force reflow so repeated jumps to the same line replay the arrival glow cleanly
    void lineEl.offsetWidth;
    lineEl.classList.add('om-jump-line-pulse');

    const timer = setTimeout(() => {
      lineEl.classList.remove('om-jump-line-pulse');
      jumpPulseTimers.delete(lineEl);
    }, 960);
    jumpPulseTimers.set(lineEl, timer);
  } catch {
    // Ignore detached DOM or virtualized range edge cases
  }
}

/**
 * Measure and converge `view.scrollDOM.scrollTop` onto `pos` across 2 animation
 * frames after CodeMirror finishes virtual viewport redrawing & Live Preview
 * widget height measurement.
 *
 * Why this is required in CodeMirror 6:
 *   1. `EditorView.scrollIntoView(pos)` silently no-ops if `coordsAt(pos)` returns
 *      `null` (e.g. hidden/replaced Markdown syntax prefix or off-viewport gap).
 *   2. Jumping across long virtualized documents causes Live Preview headings,
 *      tables, KaTeX, and Mermaid widgets to expand height AFTER the first scroll
 *      pass, leaving the target heading scrolled off-screen unless re-aligned
 *      post-measure.
 *   3. Calling `contentDOM.focus({ preventScroll: true })` instead of bare
 *      `view.focus()` guarantees the browser never yanks scroll back to an old
 *      selection range.
 */
function convergeScrollToPos(
  view: EditorView,
  pos: number,
  align: 'start' | 'center',
  topOffset: number
): void {
  const alignOnce = (): boolean => {
    const scrollDOM = view.scrollDOM;
    if (!scrollDOM || scrollDOM.clientHeight === 0) return false;

    const safePos = Math.max(0, Math.min(pos, view.state.doc.length));
    let coordsTop: number | null = null;
    let coordsBottom: number | null = null;
    try {
      const coords = view.coordsAtPos(safePos, 1) ?? view.coordsAtPos(safePos, -1);
      if (coords) {
        coordsTop = coords.top;
        coordsBottom = coords.bottom;
      }
    } catch {
      coordsTop = null;
    }

    let blockTop: number | null = null;
    let blockHeight = 24;
    try {
      const block = view.lineBlockAt(safePos);
      blockTop = block.top;
      blockHeight = block.height || 24;
    } catch {
      blockTop = null;
    }

    const scrollerRect = scrollDOM.getBoundingClientRect();
    const desired = computeTargetScrollTop({
      currentScrollTop: scrollDOM.scrollTop,
      viewportHeight: scrollDOM.clientHeight,
      scrollerRectTop: scrollerRect.top,
      coordsTop,
      coordsBottom,
      blockTop,
      blockHeight,
      align,
      topOffset,
    });

    if (desired === null) return false;
    const maxScroll = Math.max(0, scrollDOM.scrollHeight - scrollDOM.clientHeight);
    const clampedDesired = Math.min(desired, maxScroll);
    if (Math.abs(scrollDOM.scrollTop - clampedDesired) > 2) {
      scrollDOM.scrollTop = clampedDesired;
      return true;
    }
    return false;
  };

  if (typeof requestAnimationFrame !== 'function') {
    alignOnce();
    return;
  }

  // Pass 1: align immediately after CM6 finishes its scheduled measure/viewport redraw
  view.requestMeasure({
    read() {
      return null;
    },
    write() {
      alignOnce();
    },
  });

  // Pass 2 & 3: re-verify across two RAFs after Live Preview widgets/headings settle height
  requestAnimationFrame(() => {
    alignOnce();
    requestAnimationFrame(() => {
      alignOnce();
      pulseTargetLine(view, pos);
      try {
        view.contentDOM.focus({ preventScroll: true });
      } catch {
        view.focus();
      }
    });
  });
}

/**
 * Bulletproof heading / line jump for Outline Rail, `[TOC]` links, and Live PPT.
 */
export function scrollEditorToLine(
  view: EditorView,
  line: number,
  options: ScrollToLineOptions = {}
): void {
  const { topOffset = 28, isDocTitle = false, docTitleCaretPos } = options;

  if (isDocTitle) {
    const targetCaret =
      typeof docTitleCaretPos === 'number'
        ? Math.max(0, Math.min(docTitleCaretPos, view.state.doc.length))
        : 0;
    view.dispatch({
      selection: { anchor: targetCaret },
      effects: EditorView.scrollIntoView(0, { y: 'start', yMargin: 0 }),
    });
    if (view.scrollDOM) {
      view.scrollDOM.scrollTop = 0;
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (view.scrollDOM) view.scrollDOM.scrollTop = 0;
        try {
          view.contentDOM.focus({ preventScroll: true });
        } catch {
          view.focus();
        }
      });
    }
    return;
  }

  const clampedLine = Math.min(Math.max(1, line), view.state.doc.lines);
  const lineInfo = view.state.doc.line(clampedLine);

  // Place caret right after ATX `# ` marker when present so Live Preview doesn't
  // land on a hidden/replaced decoration boundary that could yield null coordsAtPos.
  const headingPrefix = /^#{1,6}[ \t]+/.exec(lineInfo.text);
  const caretPos = headingPrefix
    ? Math.min(lineInfo.to, lineInfo.from + headingPrefix[0].length)
    : lineInfo.from;

  view.dispatch({
    selection: { anchor: caretPos },
    effects: EditorView.scrollIntoView(caretPos, { y: 'start', yMargin: topOffset }),
  });

  try {
    view.contentDOM.focus({ preventScroll: true });
  } catch {
    view.focus();
  }

  convergeScrollToPos(view, caretPos, 'start', topOffset);
}

/**
 * Bulletproof range selection & scroll for "To Learn" bookmarks and Margin Notes.
 */
export function scrollEditorToRange(
  view: EditorView,
  from: number,
  to: number,
  options: ScrollToRangeOptions = {}
): void {
  const { align = 'center', topOffset = 32 } = options;
  const len = view.state.doc.length;
  const safeFrom = Math.max(0, Math.min(from, len));
  const safeTo = Math.max(safeFrom, Math.min(to, len));

  view.dispatch({
    selection: { anchor: safeFrom, head: safeTo },
    effects: EditorView.scrollIntoView(safeFrom, {
      y: align,
      yMargin: align === 'start' ? topOffset : 0,
    }),
  });

  try {
    view.contentDOM.focus({ preventScroll: true });
  } catch {
    view.focus();
  }

  convergeScrollToPos(view, safeFrom, align, topOffset);
}
