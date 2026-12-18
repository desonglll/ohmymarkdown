import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { SPRING_PANEL } from '../utils/motionPresets';
import {
  CornersIn,
  CornersOut,
  Eye,
  FlowerLotus,
  TextAlignCenter,
  X,
} from '@phosphor-icons/react';
import type { DocumentStats } from '../types';
import { useI18n } from '../i18n';
import { formatShortcut } from '../editor/keymaps';

export interface ZenModeHudProps {
  active: boolean;
  docTitle: string;
  isDirty: boolean;
  stats: DocumentStats;
  focusMode: boolean;
  typewriterMode: boolean;
  isMobile: boolean;
  onToggleFocusMode: () => void;
  onToggleTypewriterMode: () => void;
  onExitZenMode: () => void;
}

/**
 * Ultra-minimal floating HUD for Zen Mode:
 * - Stays completely invisible while writing so the viewport is 100% pure text.
 * - Briefly whispers for 2.6s when entering Zen Mode so exit shortcuts are discoverable.
 * - Glides in smoothly when the pointer enters the top hover zone (or on mobile tap target).
 */
export const ZenModeHud: React.FC<ZenModeHudProps> = ({
  active,
  docTitle,
  isDirty,
  stats,
  focusMode,
  typewriterMode,
  isMobile,
  onToggleFocusMode,
  onToggleTypewriterMode,
  onExitZenMode,
}) => {
  const { locale, t } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [hovered, setHovered] = useState(false);
  const [introVisible, setIntroVisible] = useState(false);
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(false);
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!active) {
      setHovered(false);
      setIntroVisible(false);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      return;
    }

    setIntroVisible(true);
    hideTimerRef.current = window.setTimeout(() => {
      setIntroVisible(false);
      hideTimerRef.current = null;
    }, 2600);

    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [active]);

  useEffect(() => {
    const syncFs = () => {
      setIsBrowserFullscreen(Boolean(document.fullscreenElement));
    };
    syncFs();
    document.addEventListener('fullscreenchange', syncFs);
    return () => document.removeEventListener('fullscreenchange', syncFs);
  }, []);

  const toggleBrowserFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore user gesture / browser fullscreen restrictions
    }
  };

  const visible = hovered || introVisible || isMobile;
  const altShiftZ = formatShortcut('Alt-Shift-z');
  const cleanTitle = docTitle.replace(/\.md$/i, '');

  return (
    <AnimatePresence>
      {active ? (
        <motion.div
          key="zen-mode-hud"
          initial={{ opacity: 0, y: -14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -14 }}
          transition={SPRING_PANEL}
          className="typomark-zen-hud-zone fixed top-0 left-0 right-0 z-[90] flex justify-center pointer-events-none"
          style={{ height: isMobile ? 52 : 56 }}
        >
      {/* Invisible top-edge hover trigger strip (desktop) */}
      {!isMobile ? (
        <div
          className="absolute inset-x-0 top-0 h-11 pointer-events-auto"
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        />
      ) : null}

      <div
        className="pointer-events-auto mt-3 px-2.5 h-9 rounded-full border flex items-center gap-1.5 shadow-lg select-none max-w-[calc(100vw-24px)]"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          opacity: visible ? 1 : 0,
          transform: visible ? 'translateY(0px) scale(1)' : 'translateY(-10px) scale(0.975)',
          transition:
            'opacity 220ms cubic-bezier(0.22, 1, 0.36, 1), transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
          pointerEvents: visible ? 'auto' : 'none',
          backgroundColor: 'color-mix(in srgb, var(--panel-bg-color) 88%, transparent)',
          backdropFilter: 'blur(16px) saturate(160%)',
          WebkitBackdropFilter: 'blur(16px) saturate(160%)',
          borderColor: 'var(--border-color)',
          color: 'var(--text-color)',
        }}
      >
        {/* Zen indicator + quiet doc title */}
        <div className="flex items-center gap-1.5 pl-1 pr-1 min-w-0">
          <FlowerLotus
            size={15}
            weight="duotone"
            className="shrink-0"
            style={{ color: 'var(--accent-color)' }}
          />
          <span
            className="text-[12px] font-medium truncate max-w-[140px] sm:max-w-[210px]"
            style={{ color: 'var(--heading-color)' }}
            title={docTitle}
          >
            {cleanTitle}
          </span>
          {isDirty ? (
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--accent-color)' }}
              title={t('menu.unsaved')}
            />
          ) : null}
        </div>

        <span
          className="hidden sm:inline-block h-3.5 border-l shrink-0"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        />

        {/* Quiet live word count */}
        <span
          className="hidden sm:inline-flex items-center gap-1 px-1 text-[11px] tabular-nums shrink-0"
          style={{ color: 'var(--muted-text-color)' }}
        >
          <span>{t('status.words', { count: stats.words.toLocaleString() })}</span>
          <span className="opacity-45">·</span>
          <span>{t('status.minRead', { count: Math.max(1, stats.readingTimeMinutes) })}</span>
        </span>

        <span
          className="h-3.5 border-l shrink-0"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        />

        {/* Focus paragraph toggle */}
        <button
          type="button"
          onClick={onToggleFocusMode}
          title={`${t('menu.focusMode')} (F8)`}
          className="h-6.5 px-2 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
          style={{
            backgroundColor: focusMode ? 'var(--active-item-bg)' : 'transparent',
            color: focusMode ? 'var(--accent-color)' : 'var(--muted-text-color)',
          }}
        >
          <Eye size={13} weight={focusMode ? 'duotone' : 'regular'} />
          <span className="hidden md:inline">{t('status.focus')}</span>
        </button>

        {/* Typewriter vertical center toggle */}
        <button
          type="button"
          onClick={onToggleTypewriterMode}
          title={`${t('menu.typewriterMode')} (F9)`}
          className="h-6.5 px-2 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
          style={{
            backgroundColor: typewriterMode ? 'var(--active-item-bg)' : 'transparent',
            color: typewriterMode ? 'var(--accent-color)' : 'var(--muted-text-color)',
          }}
        >
          <TextAlignCenter size={13} weight="regular" />
          <span className="hidden md:inline">{t('status.typewriter')}</span>
        </button>

        {/* Native browser fullscreen toggle (desktop) */}
        {!isMobile &&
        typeof document !== 'undefined' &&
        typeof document.documentElement.requestFullscreen === 'function' ? (
          <button
            type="button"
            onClick={() => void toggleBrowserFullscreen()}
            title={
              isBrowserFullscreen
                ? pick('退出全屏窗口', 'Exit Fullscreen', '全画面を終了')
                : pick('全屏窗口', 'Browser Fullscreen', '全画面表示')
            }
            className="w-6.5 h-6.5 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--hover-bg)]"
            style={{
              color: isBrowserFullscreen ? 'var(--accent-color)' : 'var(--muted-text-color)',
            }}
          >
            {isBrowserFullscreen ? <CornersIn size={13} /> : <CornersOut size={13} />}
          </button>
        ) : null}

        {/* Exit Zen Mode button */}
        <button
          type="button"
          onClick={onExitZenMode}
          title={pick(
            `退出禅模式 (F10 / ${altShiftZ} / 连按两次 Esc)`,
            `Exit Zen Mode (F10 / ${altShiftZ} / Esc twice)`,
            `Zen モードを終了 (F10 / ${altShiftZ} / Esc 2回)`
          )}
          className="h-6.5 pl-2 pr-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors hover:opacity-90 shrink-0"
          style={{
            backgroundColor: 'var(--ui-cta-bg, var(--accent-color))',
            color: 'var(--ui-cta-fg, #ffffff)',
          }}
        >
          <X size={12} weight="bold" />
          <span>{pick('退出禅模式', 'Exit Zen', '終了')}</span>
        </button>
      </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
};
