import { describe, expect, test } from 'bun:test';
import { computeSelectionBubblePosition } from '../SelectionBubbleToolbar';

describe('computeSelectionBubblePosition (Feishu Floating Selection Bubble — Desktop & Touch Mobile)', () => {
  test('desktop places compact bubble 10px above selection centered horizontally', () => {
    const pos = computeSelectionBubblePosition({
      selectionRect: { left: 400, right: 600, top: 300, bottom: 324 },
      bubbleWidth: 340,
      bubbleHeight: 38,
      viewport: { left: 0, top: 0, width: 1440, height: 900 },
      isTouchMobile: false,
    });
    expect(pos.placement).toBe('above');
    expect(pos.left).toBe(330); // center 500 - 170
    expect(pos.top).toBe(252); // 300 - 38 - 10
  });

  test('desktop flips below selection when near top bar and clamps horizontally inside viewport', () => {
    const pos = computeSelectionBubblePosition({
      selectionRect: { left: 10, right: 60, top: 60, bottom: 82 },
      bubbleWidth: 340,
      bubbleHeight: 38,
      viewport: { left: 0, top: 0, width: 1200, height: 800 },
      isTouchMobile: false,
      topReserved: 52,
    });
    expect(pos.placement).toBe('below');
    expect(pos.left).toBe(12); // clamped to left padding
    expect(pos.top).toBe(92); // 82 + 10
  });

  test('touch mobile floats 28px below selection to avoid iOS/Android native callout & drag teardrops', () => {
    const pos = computeSelectionBubblePosition({
      selectionRect: { left: 60, right: 240, top: 180, bottom: 204 },
      bubbleWidth: 320,
      bubbleHeight: 44,
      viewport: { left: 0, top: 0, width: 390, height: 844 },
      isTouchMobile: true,
      topReserved: 54,
      bottomReserved: 66,
    });
    expect(pos.placement).toBe('below');
    expect(pos.top).toBe(232); // 204 + 28
    expect(pos.left).toBeGreaterThan(0);
    expect(pos.left + 320 <= 380).toBe(true);
  });

  test('touch mobile docks cleanly above virtual keyboard / MobileToolbar when selection is near bottom', () => {
    const pos = computeSelectionBubblePosition({
      selectionRect: { left: 40, right: 320, top: 380, bottom: 408 },
      bubbleWidth: 340,
      bubbleHeight: 44,
      // Simulated iPhone visualViewport shrunk while software keyboard is open
      viewport: { left: 0, top: 0, width: 390, height: 470 },
      isTouchMobile: true,
      topReserved: 54,
      bottomReserved: 58,
    });
    expect(pos.placement).toBe('docked-bottom');
    expect(pos.left).toBe(25); // centered: (390 - 340) / 2
    expect(pos.top).toBe(360); // 470 - 58 - 44 - 8
  });
});
