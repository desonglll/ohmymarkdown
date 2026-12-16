import { describe, expect, test } from 'bun:test';
import { EditorState } from '@codemirror/state';
import {
  computeTargetScrollTop,
  scrollEditorToLine,
} from '../scrollNavigation';
import type { EditorView } from '@codemirror/view';

describe('Outline & Bookmark Scroll Navigation', () => {
  test('computeTargetScrollTop aligns heading to topOffset when scrolled far below', () => {
    // Viewport is scrolled down to 2000px; heading is measured at -1400px above scroller top (scrollerTop = 100)
    const target = computeTargetScrollTop({
      currentScrollTop: 2000,
      viewportHeight: 800,
      scrollerRectTop: 100,
      coordsTop: -1300,
      coordsBottom: -1264,
      blockTop: 580,
      blockHeight: 36,
      align: 'start',
      topOffset: 28,
    });
    expect(target).toBe(572);
  });

  test('computeTargetScrollTop falls back to lineBlockAt when coordsAtPos is null (offscreen virtualized line)', () => {
    const target = computeTargetScrollTop({
      currentScrollTop: 2400,
      viewportHeight: 800,
      scrollerRectTop: 100,
      coordsTop: null,
      coordsBottom: null,
      blockTop: 320,
      blockHeight: 34,
      align: 'start',
      topOffset: 28,
    });
    expect(target).toBe(292);
  });

  test('computeTargetScrollTop centers bookmark/note ranges cleanly in viewport', () => {
    const target = computeTargetScrollTop({
      currentScrollTop: 100,
      viewportHeight: 800,
      scrollerRectTop: 80,
      coordsTop: 680,
      coordsBottom: 704,
      blockTop: 700,
      blockHeight: 24,
      align: 'center',
      topOffset: 32,
    });
    // relativeTop = 600, center = 100 + 600 + 12 - 336 = 376
    expect(target).toBe(376);
  });

  test('scrollEditorToLine places caret right after ATX # prefix and converges scrollTop', () => {
    const doc = '---\ntitle: interview\n---\n\n## AI 常识\n\n多分类: Softmax\n\n## 大模型网关\n\n限流\n';
    let state = EditorState.create({ doc, selection: { anchor: doc.length - 1 } });
    const scrollDOM = {
      scrollTop: 1200,
      clientHeight: 600,
      scrollHeight: 3000,
      getBoundingClientRect: () => ({ top: 100, bottom: 700, left: 0, right: 800, width: 800, height: 600 }),
    };
    let focusedWithPreventScroll = false;
    const measureCallbacks: Array<() => void> = [];

    const mockView = {
      get state() {
        return state;
      },
      scrollDOM,
      contentDOM: {
        focus(opts?: { preventScroll?: boolean }) {
          focusedWithPreventScroll = Boolean(opts?.preventScroll);
        },
      },
      dispatch(spec: Parameters<EditorState['update']>[0]) {
        state = state.update(spec).state;
      },
      focus() {},
      coordsAtPos() {
        // Simulate offscreen virtualized heading on pass 1
        return null;
      },
      lineBlockAt() {
        return { top: 160, height: 34 };
      },
      requestMeasure(req?: { read?: () => unknown; write?: (v: unknown) => void }) {
        if (req?.write) {
          measureCallbacks.push(() => req.write?.(req.read?.()));
        }
      },
    } as unknown as EditorView;

    // Jump to line 5 ("## AI 常识")
    scrollEditorToLine(mockView, 5, { topOffset: 28 });
    for (const cb of measureCallbacks) cb();

    const line5 = state.doc.line(5);
    // Caret should sit right at "AI 常识" (after "## ")
    expect(state.selection.main.head).toBe(line5.from + 3);
    expect(focusedWithPreventScroll).toBe(true);
    // scrollTop converged to block.top (160) - topOffset (28) = 132
    expect(scrollDOM.scrollTop).toBe(132);
  });
});
