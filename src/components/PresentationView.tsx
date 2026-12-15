import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowsInSimple,
  ArrowsOutSimple,
  CaretLeft,
  CaretRight,
  CircleNotch,
  Clock,
  Export,
  FileHtml,
  FilePdf,
  FilePpt,
  NotePencil,
  Presentation,
  Rows,
  SquaresFour,
  X,
} from '@phosphor-icons/react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui';
import {
  parseMarkdownToSlideDeck,
  renderSlideHtml,
  type SlideSplitMode,
} from '@/editor/slides';
import type { TyporaTheme } from '@/types';
import { useI18n } from '@/i18n';

export interface PresentationViewProps {
  markdown: string;
  documentTitle: string;
  theme: TyporaTheme;
  isMobile?: boolean;
  initialSlideIndex?: number;
  initialSplitMode?: SlideSplitMode;
  onExit: () => void;
  onExportPptx: (splitMode: SlideSplitMode) => Promise<void> | void;
  onExportSlidesHtml: (splitMode: SlideSplitMode) => Promise<void> | void;
  onExportSlidesPdf: (splitMode: SlideSplitMode) => Promise<void> | void;
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const PresentationView: React.FC<PresentationViewProps> = ({
  markdown,
  documentTitle,
  theme,
  isMobile = false,
  initialSlideIndex = 0,
  initialSplitMode = 'auto',
  onExit,
  onExportPptx,
  onExportSlidesHtml,
  onExportSlidesPdf,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const [splitMode, setSplitMode] = useState<SlideSplitMode>(initialSplitMode);
  const [currentIdx, setCurrentIdx] = useState(initialSlideIndex);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [scale, setScale] = useState(0.75);
  const [exportingFormat, setExportingFormat] = useState<'pptx' | 'html' | 'pdf' | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [timerPaused, setTimerPaused] = useState(false);

  const deck = useMemo(
    () =>
      parseMarkdownToSlideDeck(markdown, {
        documentTitle,
        splitMode,
      }),
    [markdown, documentTitle, splitMode]
  );

  // Clamp slide index if document edits shrink slide count
  const safeIdx = Math.max(0, Math.min(currentIdx, deck.slides.length - 1));
  const currentSlide = deck.slides[safeIdx];

  useEffect(() => {
    if (safeIdx !== currentIdx) {
      setCurrentIdx(safeIdx);
    }
  }, [safeIdx, currentIdx]);

  // Render current slide HTML (with KaTeX & Mermaid SVG)
  const [renderedSlide, setRenderedSlide] = useState<{
    html: string;
    columnsHtml?: [string, string];
  }>({ html: '' });

  useEffect(() => {
    let active = true;
    if (!currentSlide) return;
    void renderSlideHtml(currentSlide, theme).then((res) => {
      if (active) {
        setRenderedSlide(res);
      }
    });
    return () => {
      active = false;
    };
  }, [currentSlide, theme]);

  // Responsive 16:9 canvas scaling
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const recompute = () => {
      const padX = isFullscreen ? 12 : isMobile ? 16 : 48;
      const padY = isFullscreen ? 12 : isMobile ? 20 : 40;
      const availW = Math.max(200, stage.clientWidth - padX);
      const availH = Math.max(140, stage.clientHeight - padY);
      const next = Math.min(availW / 1280, availH / 720);
      setScale(Math.max(0.2, Math.min(1.6, next)));
    };
    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [isFullscreen, isMobile, notesOpen]);

  // Sync browser fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Elapsed presentation timer (runs while speaker notes panel is open or fullscreen)
  useEffect(() => {
    if (timerPaused) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [timerPaused]);

  const goTo = useCallback(
    (idx: number) => {
      setCurrentIdx(Math.max(0, Math.min(idx, deck.slides.length - 1)));
    },
    [deck.slides.length]
  );

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (rootRef.current?.requestFullscreen) {
      void rootRef.current.requestFullscreen().catch(() => {});
    }
  }, []);

  // Keyboard navigation (MiaoYan / Keynote / Reveal.js standard)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        if (overviewOpen) {
          setOverviewOpen(false);
        } else if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        } else {
          onExit();
        }
        return;
      }

      if (overviewOpen) {
        if (event.key === 'g' || event.key === 'G' || event.key === 'o' || event.key === 'O') {
          event.preventDefault();
          setOverviewOpen(false);
        }
        return;
      }

      if (
        event.key === 'ArrowRight' ||
        event.key === 'ArrowDown' ||
        event.key === ' ' ||
        event.key === 'PageDown' ||
        event.key === 'j' ||
        event.key === 'Enter'
      ) {
        event.preventDefault();
        goTo(safeIdx + 1);
      } else if (
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowUp' ||
        event.key === 'PageUp' ||
        event.key === 'k' ||
        event.key === 'Backspace'
      ) {
        event.preventDefault();
        goTo(safeIdx - 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        goTo(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        goTo(deck.slides.length - 1);
      } else if (event.key === 'g' || event.key === 'G' || event.key === 'o' || event.key === 'O') {
        event.preventDefault();
        setOverviewOpen((v) => !v);
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        toggleFullscreen();
      } else if (event.key === 's' || event.key === 'S') {
        event.preventDefault();
        setNotesOpen((v) => !v);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deck.slides.length, goTo, onExit, overviewOpen, safeIdx, toggleFullscreen]);

  // Mobile horizontal swipe gestures
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const runExport = async (kind: 'pptx' | 'html' | 'pdf') => {
    if (exportingFormat) return;
    setExportingFormat(kind);
    try {
      if (kind === 'pptx') await onExportPptx(splitMode);
      else if (kind === 'html') await onExportSlidesHtml(splitMode);
      else await onExportSlidesPdf(splitMode);
    } finally {
      setExportingFormat(null);
    }
  };

  const progressPct = ((safeIdx + 1) / Math.max(1, deck.slides.length)) * 100;

  return (
    <div
      ref={rootRef}
      className="typomark-ppt-root flex-1 min-w-0 h-full flex flex-col relative overflow-hidden"
    >
      {/* Top Minimal Control Bar */}
      <div
        className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-5 h-11 border-b"
        style={{
          backgroundColor: 'var(--bg-color)',
          borderColor: 'var(--subtle-border-color)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Presentation
            className="w-4 h-4 shrink-0"
            weight="duotone"
            style={{ color: 'var(--accent-color)' }}
          />
          <span
            className="text-[12.5px] font-semibold truncate max-w-[160px] sm:max-w-[260px]"
            style={{ color: 'var(--heading-color)' }}
          >
            {deck.title}
          </span>
          <span
            className="text-[11.5px] font-mono tabular-nums px-2 py-0.5 rounded-md border shrink-0"
            style={{
              backgroundColor: 'var(--side-bar-bg-color)',
              borderColor: 'var(--subtle-border-color)',
              color: 'var(--muted-text-color)',
            }}
          >
            {safeIdx + 1} / {deck.slides.length}
          </span>

          {/* Split Strategy Pill */}
          {!isMobile ? (
            <button
              type="button"
              onClick={() =>
                setSplitMode((prev) =>
                  prev === 'auto'
                    ? deck.effectiveSplit === 'hr'
                      ? 'headings'
                      : 'hr'
                    : prev === 'hr'
                      ? 'headings'
                      : 'hr'
                )
              }
              title={pick(
                '切换分页方式：按 --- 分隔线或按标题自动分页',
                'Switch slide split mode: --- rules or headings',
                'スライド分割方法を切替（--- または見出し）'
              )}
              className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
              style={{
                borderColor: 'var(--subtle-border-color)',
                color: 'var(--muted-text-color)',
              }}
            >
              <Rows className="w-3.5 h-3.5" />
              <span>
                {deck.effectiveSplit === 'hr'
                  ? pick('按 --- 分页', 'Split by ---', '--- 分割')
                  : pick('按标题自动分页', 'Auto by Headings', '見出し自動分割')}
              </span>
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setOverviewOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[12px] transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{
              color: overviewOpen ? 'var(--accent-color)' : 'var(--muted-text-color)',
              backgroundColor: overviewOpen ? 'var(--active-item-bg)' : undefined,
            }}
            title={pick('幻灯片总览 (G)', 'Slide overview (G)', 'スライド一覧 (G)')}
          >
            <SquaresFour className="w-4 h-4" weight="duotone" />
            <span className="hidden sm:inline">{pick('总览', 'Grid', '一覧')}</span>
          </button>

          <button
            type="button"
            onClick={() => setNotesOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[12px] transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{
              color: notesOpen ? 'var(--accent-color)' : 'var(--muted-text-color)',
              backgroundColor: notesOpen ? 'var(--active-item-bg)' : undefined,
            }}
            title={pick('演讲者备注与计时器 (S)', 'Speaker notes & timer (S)', '発表者ノート (S)')}
          >
            <NotePencil className="w-4 h-4" weight="duotone" />
            <span className="hidden sm:inline">{pick('备注', 'Notes', 'ノート')}</span>
          </button>

          {/* Export Presentation Dropdown */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                disabled={Boolean(exportingFormat)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium border transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
                style={{
                  borderColor: 'var(--border-color)',
                  color: 'var(--heading-color)',
                }}
              >
                {exportingFormat ? (
                  <CircleNotch className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Export className="w-3.5 h-3.5" weight="duotone" />
                )}
                <span className="hidden sm:inline">
                  {exportingFormat
                    ? pick('导出中…', 'Exporting…', '書き出し中…')
                    : pick('导出', 'Export', '書き出し')}
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>
                {pick('导出幻灯片', 'Export Presentation', 'スライドを書き出す')}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void runExport('pptx')}>
                <FilePpt className="w-4 h-4 mr-2" weight="duotone" style={{ color: '#D24726' }} />
                <span>{pick('导出 PowerPoint (.pptx)', 'Export PowerPoint (.pptx)', 'PowerPoint (.pptx)')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void runExport('pdf')}>
                <FilePdf className="w-4 h-4 mr-2" weight="duotone" style={{ color: '#DC2626' }} />
                <span>{pick('导出 16:9 幻灯片 PDF', 'Export 16:9 Slides PDF', '16:9 スライド PDF')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void runExport('html')}>
                <FileHtml className="w-4 h-4 mr-2" weight="duotone" style={{ color: 'var(--accent-color)' }} />
                <span>{pick('导出独立 HTML 幻灯片', 'Export Standalone HTML Deck', 'HTML スライド単体')}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[12px] transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{ color: 'var(--muted-text-color)' }}
            title={pick('全屏演讲 (F)', 'Fullscreen (F)', '全画面 (F)')}
          >
            {isFullscreen ? (
              <ArrowsInSimple className="w-4 h-4" />
            ) : (
              <ArrowsOutSimple className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[12px] transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{ color: 'var(--muted-text-color)' }}
            title={pick('返回编辑器 (Esc)', 'Exit PPT mode (Esc)', '編集に戻る (Esc)')}
          >
            <X className="w-4 h-4" />
            <span className="hidden md:inline">{pick('退出', 'Exit', '終了')}</span>
          </button>
        </div>
      </div>

      {/* Main 16:9 Adaptive Slide Stage */}
      <div
        ref={stageRef}
        className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden"
        onTouchStart={(e) => {
          const t = e.touches[0];
          touchStartRef.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchEnd={(e) => {
          if (!touchStartRef.current) return;
          const t = e.changedTouches[0];
          const dx = t.clientX - touchStartRef.current.x;
          const dy = t.clientY - touchStartRef.current.y;
          touchStartRef.current = null;
          if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
            goTo(dx < 0 ? safeIdx + 1 : safeIdx - 1);
          }
        }}
      >
        <div
          className="typomark-ppt-canvas shrink-0"
          style={{ transform: `scale(${scale})` }}
        >
          <article
            key={currentSlide.index}
            className="typomark-ppt-slide"
            data-layout={currentSlide.layout}
          >
            {renderedSlide.columnsHtml ? (
              <div className="slide-columns">
                <div
                  className="slide-col"
                  dangerouslySetInnerHTML={{ __html: renderedSlide.columnsHtml[0] }}
                />
                <div
                  className="slide-col"
                  dangerouslySetInnerHTML={{ __html: renderedSlide.columnsHtml[1] }}
                />
              </div>
            ) : (
              <div dangerouslySetInnerHTML={{ __html: renderedSlide.html }} />
            )}
          </article>

          {deck.config.showSlideNumber ? (
            <div
              className="absolute right-7 bottom-4 text-[15px] font-mono tabular-nums pointer-events-none select-none opacity-65"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {safeIdx + 1} / {deck.slides.length}
            </div>
          ) : null}
        </div>

        {/* Left / Right Subtle Hover Navigation Chevrons */}
        <button
          type="button"
          disabled={safeIdx === 0}
          onClick={() => goTo(safeIdx - 1)}
          aria-label={pick('上一页', 'Previous slide', '前のスライド')}
          className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full border flex items-center justify-center transition-all cursor-pointer disabled:opacity-20 disabled:cursor-default opacity-70 hover:opacity-100 hover:scale-105"
          style={{
            backgroundColor: 'var(--bg-color)',
            borderColor: 'var(--border-color)',
            color: 'var(--heading-color)',
          }}
        >
          <CaretLeft className="w-5 h-5" weight="bold" />
        </button>

        <button
          type="button"
          disabled={safeIdx >= deck.slides.length - 1}
          onClick={() => goTo(safeIdx + 1)}
          aria-label={pick('下一页', 'Next slide', '次のスライド')}
          className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full border flex items-center justify-center transition-all cursor-pointer disabled:opacity-20 disabled:cursor-default opacity-70 hover:opacity-100 hover:scale-105"
          style={{
            backgroundColor: 'var(--bg-color)',
            borderColor: 'var(--border-color)',
            color: 'var(--heading-color)',
          }}
        >
          <CaretRight className="w-5 h-5" weight="bold" />
        </button>
      </div>

      {/* Optional Speaker Notes & Presenter Timer Drawer */}
      {notesOpen ? (
        <div
          className="shrink-0 border-t px-4 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 max-h-[160px] overflow-y-auto"
          style={{
            backgroundColor: 'var(--bg-color)',
            borderColor: 'var(--border-color)',
          }}
        >
          <div className="min-w-0 flex-1 space-y-1">
            <div
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {pick('演讲者备注（Markdown 中使用 <!-- note: ... --> 添加）', 'Speaker Notes (add via <!-- note: ... -->)', '発表者ノート（<!-- note: ... --> で記述）')}
            </div>
            <p
              className="text-[13px] leading-relaxed whitespace-pre-wrap"
              style={{ color: currentSlide.speakerNotes ? 'var(--text-color)' : 'var(--muted-text-color)' }}
            >
              {currentSlide.speakerNotes ||
                pick('当前页暂无演讲备注。', 'No speaker notes for this slide.', 'このスライドにノートはありません。')}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTimerPaused((p) => !p)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[12px] font-mono tabular-nums cursor-pointer hover:bg-[var(--hover-bg)]"
              style={{
                borderColor: 'var(--border-color)',
                color: 'var(--heading-color)',
              }}
              title={pick('点击暂停/继续计时', 'Click to pause/resume timer', 'タイマーの一時停止/再開')}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{formatDuration(elapsedSeconds)}</span>
            </button>
            <button
              type="button"
              onClick={() => setElapsedSeconds(0)}
              className="px-2 py-1 rounded-md text-[11.5px] cursor-pointer hover:bg-[var(--hover-bg)]"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {pick('重置', 'Reset', 'リセット')}
            </button>
          </div>
        </div>
      ) : null}

      {/* Bottom Hairline Progress Bar */}
      <div
        className="shrink-0 h-[3px] w-full"
        style={{ backgroundColor: 'var(--subtle-border-color)' }}
      >
        <div
          className="h-full transition-all duration-200"
          style={{
            width: `${progressPct}%`,
            backgroundColor: 'var(--accent-color)',
          }}
        />
      </div>

      {/* Slide Overview Thumbnail Grid Overlay (G / O) */}
      {overviewOpen ? (
        <div
          className="absolute inset-0 z-30 flex flex-col p-5 sm:p-8 overflow-y-auto"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-color) 92%, transparent)',
            backdropFilter: 'blur(10px)',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setOverviewOpen(false);
          }}
        >
          <div className="max-w-5xl w-full mx-auto flex items-center justify-between mb-5">
            <div className="flex items-center gap-2">
              <SquaresFour
                className="w-4 h-4"
                weight="duotone"
                style={{ color: 'var(--accent-color)' }}
              />
              <h3
                className="text-[14px] font-semibold"
                style={{ color: 'var(--heading-color)' }}
              >
                {pick(
                  `全部幻灯片（共 ${deck.slides.length} 页）`,
                  `All Slides (${deck.slides.length})`,
                  `すべてのスライド（全 ${deck.slides.length} 枚）`
                )}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setOverviewOpen(false)}
              className="p-1.5 rounded-md cursor-pointer hover:bg-[var(--hover-bg)]"
              style={{ color: 'var(--muted-text-color)' }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="max-w-5xl w-full mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {deck.slides.map((slide, idx) => {
              const active = idx === safeIdx;
              return (
                <button
                  key={slide.index}
                  type="button"
                  onClick={() => {
                    goTo(idx);
                    setOverviewOpen(false);
                  }}
                  className="aspect-video rounded-xl border p-4 text-left flex flex-col justify-between transition-all cursor-pointer hover:scale-[1.02]"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: active ? 'var(--accent-color)' : 'var(--border-color)',
                    boxShadow: active
                      ? '0 0 0 2px color-mix(in srgb, var(--accent-color) 28%, transparent)'
                      : undefined,
                  }}
                >
                  <div className="min-w-0 space-y-1.5">
                    <div
                      className="text-[13px] font-semibold line-clamp-2 leading-snug"
                      style={{ color: 'var(--heading-color)' }}
                    >
                      {slide.title}
                    </div>
                    {slide.snippet ? (
                      <div
                        className="text-[11px] line-clamp-2 leading-snug"
                        style={{ color: 'var(--muted-text-color)' }}
                      >
                        {slide.snippet}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] font-mono tabular-nums pt-2">
                    <span
                      className="px-1.5 py-0.5 rounded"
                      style={{
                        backgroundColor: 'var(--side-bar-bg-color)',
                        color: 'var(--muted-text-color)',
                      }}
                    >
                      {slide.layout}
                    </span>
                    <span
                      style={{
                        color: active ? 'var(--accent-color)' : 'var(--muted-text-color)',
                      }}
                    >
                      {idx + 1} / {deck.slides.length}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
};
