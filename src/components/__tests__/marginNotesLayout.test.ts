import { describe, expect, test } from 'bun:test';
import { computeMarginCardLayout } from '../MarginNotesLayer';

describe('computeMarginCardLayout (Feishu-style right-margin layout solver)', () => {
  test('returns empty map for empty items', () => {
    expect(computeMarginCardLayout([], null)).toEqual({});
  });

  test('places non-overlapping notes directly at their text anchor Y coordinates', () => {
    const layout = computeMarginCardLayout(
      [
        { id: 'n1', anchorY: 60, height: 100 },
        { id: 'n2', anchorY: 260, height: 100 },
        { id: 'n3', anchorY: 500, height: 120 },
      ],
      null,
      12,
      16
    );
    expect(layout).toEqual({
      n1: 60,
      n2: 260,
      n3: 500,
    });
  });

  test('prevents overlap when multiple notes sit on the exact same line', () => {
    const layout = computeMarginCardLayout(
      [
        { id: 'n1', anchorY: 120, height: 100 },
        { id: 'n2', anchorY: 120, height: 90 },
        { id: 'n3', anchorY: 130, height: 80 },
      ],
      null,
      12,
      16
    );
    expect(layout.n1).toBe(120);
    expect(layout.n2).toBe(232); // 120 + 100 + 12
    expect(layout.n3).toBe(334); // 232 + 90 + 12
  });

  test('pins the active note right at its anchorY and pushes neighbors above & below without overlap', () => {
    const layout = computeMarginCardLayout(
      [
        { id: 'n1', anchorY: 200, height: 100 },
        { id: 'n2', anchorY: 240, height: 100 },
        { id: 'n3', anchorY: 260, height: 100 },
      ],
      'n2',
      12,
      16
    );
    // Active n2 stays pinned at its exact anchorY (240)
    expect(layout.n2).toBe(240);
    // n1 is gently pushed upward: 240 - 12 - 100 = 128 (>= minTop 16)
    expect(layout.n1).toBe(128);
    // n3 is pushed downward: 240 + 100 + 12 = 352
    expect(layout.n3).toBe(352);
  });

  test('clamps at minTop and cascades cleanly downward if top runs out of space', () => {
    const layout = computeMarginCardLayout(
      [
        { id: 'n1', anchorY: 30, height: 100 },
        { id: 'n2', anchorY: 50, height: 100 },
        { id: 'n3', anchorY: 70, height: 100 },
      ],
      'n2',
      12,
      16
    );
    expect(layout.n1).toBe(16);
    expect(layout.n2).toBe(128); // 16 + 100 + 12
    expect(layout.n3).toBe(240); // 128 + 100 + 12
  });
});
