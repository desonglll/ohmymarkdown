import { useEffect, useState } from 'react';

export interface MobileViewportState {
  /** True when viewport width < 768px */
  isMobile: boolean;
  /** True when primary pointer is coarse (touch screen) */
  isTouch: boolean;
  /** True when software keyboard is currently open on mobile */
  isKeyboardOpen: boolean;
  /** Live visual viewport height in px (shrinks smoothly above iOS/Android keyboard) */
  viewportHeight: number | null;
}

const MOBILE_QUERY = '(max-width: 767px)';
const COARSE_QUERY = '(hover: none) and (pointer: coarse)';

function readInitialMatches(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(query).matches;
}

/**
 * Tracks mobile breakpoint, touch capabilities, and live `visualViewport` height
 * so the editor canvas and mobile Markdown toolbar dock seamlessly above the
 * iOS Safari / Android Chrome virtual keyboard with zero clipped content.
 */
export function useMobileViewport(): MobileViewportState {
  const [isMobile, setIsMobile] = useState<boolean>(() => readInitialMatches(MOBILE_QUERY));
  const [isTouch, setIsTouch] = useState<boolean>(() => readInitialMatches(COARSE_QUERY));
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mobileMq = window.matchMedia(MOBILE_QUERY);
    const coarseMq = window.matchMedia(COARSE_QUERY);

    const onMobileChange = () => setIsMobile(mobileMq.matches);
    const onCoarseChange = () => setIsTouch(coarseMq.matches);

    setIsMobile(mobileMq.matches);
    setIsTouch(coarseMq.matches);

    mobileMq.addEventListener('change', onMobileChange);
    coarseMq.addEventListener('change', onCoarseChange);
    return () => {
      mobileMq.removeEventListener('change', onMobileChange);
      coarseMq.removeEventListener('change', onCoarseChange);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;

    let baselineHeight = Math.max(window.innerHeight, vv.height);

    const syncViewport = () => {
      const currentHeight = Math.round(vv.height);
      if (window.innerHeight > baselineHeight) {
        baselineHeight = window.innerHeight;
      }
      // Keyboard is considered open when visual viewport shrinks significantly (>120px)
      const keyboardDelta = baselineHeight - currentHeight;
      const keyboardVisible = isMobile && keyboardDelta > 120;

      setIsKeyboardOpen(keyboardVisible);
      setViewportHeight(currentHeight);

      document.documentElement.style.setProperty('--app-height', `${currentHeight}px`);
      document.documentElement.dataset.keyboardOpen = keyboardVisible ? 'true' : 'false';

      // Keep iOS visualViewport pinned at top when software keyboard pushes layout
      if (keyboardVisible && vv.offsetTop > 0) {
        window.scrollTo(0, 0);
      }
    };

    const onOrientationChange = () => {
      baselineHeight = window.innerHeight;
      syncViewport();
    };

    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', onOrientationChange);

    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', onOrientationChange);
      document.documentElement.style.removeProperty('--app-height');
      delete document.documentElement.dataset.keyboardOpen;
    };
  }, [isMobile]);

  return { isMobile, isTouch, isKeyboardOpen, viewportHeight };
}
