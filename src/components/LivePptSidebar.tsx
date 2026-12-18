import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowsOutSimple,
  CaretLeft,
  CaretRight,
  CircleNotch,
  Export,
  FileHtml,
  FilePdf,
  FilePpt,
  Minus,
  Presentation,
  Rows,
  Square,
  Stack,
  WarningCircle,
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
  findSlideIndexForLine,
  parseMarkdownToSlideDeck,
  renderSlideHtml,
  type ParsedSlide,
  type SlideSplitMode,
} from '@/editor/slides';
import type { TyporaTheme } from '@/types';
import { useI18n } from '@/i18n';

export interface LivePptSidebarProps {
  open: boolean;
  markdown: string;
  documentTitle: string;
  theme: TyporaTheme;
  activeLine: number;
  width: number;
  isMobile?: boolean;
  onResizeWidth: (width: number) => void;
  onClose: () => void;
  onJumpToLine: (line: number) => void;
  onInsertSlideBreak: () => void;
  onEnterFullPresentation: (slideIndex: number, splitMode: SlideSplitMode) => void;
  onExportPptx: (splitMode: SlideSplitMode) => Promise<void> | void;
  onExportSlidesHtml: (splitMode: SlideSplitMode) => Promise<void> | void;
  onExportSlidesPdf: (splitMode: SlideSplitMode) => Promise<void> | void;
}

interface RenderedSlideContent {
  html: string;
  columnsHtml?: [string, string];
}

// Module-level LRU-like cache so editing 1 slide never re-renders untouched slides
const slideHtmlCache = new Map<string, RenderedSlideContent>();
const MAX_CACHE_ENTRIES = 160;

function setCachedSlide(key: string, value: RenderedSlideContent) {
  if (slideHtmlCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = slideHtmlCache.keys().next().value;
    if (firstKey !== undefined) slideHtmlCache.delete(firstKey);
  }
  slideHtmlCache.set(key, value);
}

interface SlidePreviewCardProps {
  slide: ParsedSlide;
  totalSlides: number;
  theme: TyporaTheme;
  showSlideNumber: boolean;
  isActive: boolean;
  cardWidth: number;
  isZh: boolean;
  isJa: boolean;
  onSelect: () => void;
  onPresentFromHere: () => void;
  cardRef?: (el: HTMLDivElement | null) => void;
}

const SlidePreviewCard: React.FC<SlidePreviewCardProps> = React.memo(
  ({
    slide,
    totalSlides,
    theme,
    showSlideNumber,
    isActive,
    cardWidth,
    isZh,
    isJa,
    onSelect,
    onPresentFromHere,
    cardRef,
  }) => {
    const pick = (zh: string, en: string, ja: string) =>
      isZh ? zh : isJa ? ja : en;

    const cacheKey = `${theme}::${slide.markdown}`;
    const [rendered, setRendered] = useState<RenderedSlideContent>(() => {
      return slideHtmlCache.get(cacheKey) ?? { html: '' };
    });
    const [isOverflowing, setIsOverflowing] = useState(false);
    const articleRef = useRef<HTMLElement>(null);

    useEffect(() => {
      const hit = slideHtmlCache.get(cacheKey);
      if (hit) {
        setRendered(hit);
        return;
      }
      let active = true;
      void renderSlideHtml(slide, theme).then((res) => {
        setCachedSlide(cacheKey, res);
        if (active) setRendered(res);
      });
      return () => {
        active = false;
      };
    }, [cacheKey, slide, theme]);

    // Check whether the 1280x720 virtual slide content overflows vertically
    useEffect(() => {
      const el = articleRef.current;
      if (!el) return;
      const measure = () => {
        setIsOverflowing(el.scrollHeight > el.clientHeight + 10);
      };
      measure();
      const raf = requestAnimationFrame(measure);
      const imgs = Array.from(el.querySelectorAll('img'));
      for (const img of imgs) {
        img.addEventListener('load', measure, { once: true });
      }
      return () => {
        cancelAnimationFrame(raf);
        for (const img of imgs) {
          img.removeEventListener('load', measure);
        }
      };
    }, [rendered, slide.layout]);

    const safeWidth = Math.max(180, cardWidth);
    const scale = safeWidth / 1280;
    const scaledHeight = Math.round(720 * scale);

    return (
      <div
        ref={cardRef}
        className="group space-y-1.5"
      >
        {/* Card Meta Header */}
        <div className="flex items-center justify-between gap-2 px-0.5 text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="font-mono tabular-nums font-semibold px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: isActive
                  ? 'var(--accent-color)'
                  : 'var(--bg-color)',
                color: isActive
                  ? 'var(--accent-fg, #ffffff)'
                  : 'var(--muted-text-color)',
              }}
            >
              {slide.index + 1}
            </span>
            <span
              className="truncate font-medium"
              style={{
                color: isActive ? 'var(--heading-color)' : 'var(--muted-text-color)',
              }}
            >
              {slide.title}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isOverflowing ? (
              <span
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-medium"
                style={{
                  backgroundColor: 'rgba(245, 158, 11, 0.14)',
                  color: '#D97706',
                }}
                title={pick(
                  '本页内容超出 16:9 画面，建议输入 --- 拆分为下一页',
                  'Content exceeds 16:9 slide height — insert --- to split into a new slide',
                  '内容が16:9画面を超えています。--- で改ページできます'
                )}
              >
                <WarningCircle className="w-3 h-3 shrink-0" weight="fill" />
                <span>{pick('超出本页 · 可加 ---', 'Overflow · add ---', '超過 · ---で分割')}</span>
              </span>
            ) : null}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPresentFromHere();
              }}
              className="opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded hover:bg-[var(--hover-bg)] cursor-pointer"
              style={{ color: 'var(--muted-text-color)' }}
              title={pick('从此页全屏演讲', 'Present from this slide', 'このスライドから発表')}
            >
              <ArrowsOutSimple className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Scaled 16:9 Slide Frame */}
        <div
          role="button"
          tabIndex={0}
          onClick={onSelect}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect();
            }
          }}
          className="relative w-full rounded-lg border overflow-hidden cursor-pointer transition-all"
          style={{
            height: `${scaledHeight}px`,
            backgroundColor: 'var(--bg-color)',
            borderColor: isOverflowing
              ? 'rgba(245, 158, 11, 0.65)'
              : isActive
                ? 'var(--accent-color)'
                : 'var(--border-color)',
            boxShadow: isActive
              ? '0 0 0 2px color-mix(in srgb, var(--accent-color) 24%, transparent), 0 8px 20px -10px rgba(0,0,0,0.18)'
              : '0 2px 8px -4px rgba(0,0,0,0.08)',
          }}
        >
          <div
            className="origin-top-left pointer-events-none select-none"
            style={{
              width: '1280px',
              height: '720px',
              transform: `scale(${scale})`,
              position: 'relative',
              backgroundColor: 'var(--bg-color)',
            }}
          >
            <article
              ref={articleRef}
              className="typomark-ppt-slide"
              data-layout={slide.layout}
              style={{ overflow: 'hidden' }}
            >
              {rendered.columnsHtml ? (
                <div className="slide-columns">
                  <div
                    className="slide-col"
                    dangerouslySetInnerHTML={{ __html: rendered.columnsHtml[0] }}
                  />
                  <div
                    className="slide-col"
                    dangerouslySetInnerHTML={{ __html: rendered.columnsHtml[1] }}
                  />
                </div>
              ) : (
                <div dangerouslySetInnerHTML={{ __html: rendered.html }} />
              )}
            </article>

            {showSlideNumber ? (
              <div
                className="absolute right-7 bottom-4 text-[15px] font-mono tabular-nums opacity-65"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {slide.index + 1} / {totalSlides}
              </div>
            ) : null}

            {/* Subtle bottom fade cue when content overflows the 720px frame */}
            {isOverflowing ? (
              <div
                className="absolute inset-x-0 bottom-0 h-16 pointer-events-none"
                style={{
                  background:
                    'linear-gradient(to bottom, transparent, rgba(245, 158, 11, 0.22))',
                }}
              />
            ) : null}
          </div>
        </div>
      </div>
    );
  }
);
SlidePreviewCard.displayName = 'SlidePreviewCard';

export const LivePptSidebar: React.FC<LivePptSidebarProps> = ({
  open,
  markdown,
  documentTitle,
  theme,
  activeLine,
  width,
  isMobile = false,
  onResizeWidth,
  onClose,
  onJumpToLine,
  onInsertSlideBreak,
  onEnterFullPresentation,
  onExportPptx,
  onExportSlidesHtml,
  onExportSlidesPdf,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [splitMode, setSplitMode] = useState<SlideSplitMode>('auto');
  const [viewLayout, setViewLayout] = useState<'stream' | 'single'>('stream');
  const [debouncedMd, setDebouncedMd] = useState(markdown);
  const [exportingFormat, setExportingFormat] = useState<'pptx' | 'html' | 'pdf' | null>(null);
  const [containerWidth, setContainerWidth] = useState(Math.max(260, width - 32));
  const [manualSingleIdx, setManualSingleIdx] = useState<number | null>(null);

  const listContainerRef = useRef<HTMLDivElement>(null);
  const cardElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const prevActiveSlideRef = useRef<number>(-1);
  const draggingRef = useRef(false);

  // Debounce rapid typing (110ms) so live preview updates fluidly at 60fps
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      setDebouncedMd(markdown);
    }, 110);
    return () => window.clearTimeout(timer);
  }, [markdown, open]);

  // Immediately sync when opening the panel
  useEffect(() => {
    if (open) {
      setDebouncedMd(markdown);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const deck = useMemo(
    () =>
      parseMarkdownToSlideDeck(debouncedMd, {
        documentTitle,
        splitMode,
      }),
    [debouncedMd, documentTitle, splitMode]
  );

  // Map editor's current cursor line -> active slide index in real time
  const syncedSlideIdx = useMemo(
    () => findSlideIndexForLine(deck.slides, activeLine),
    [deck.slides, activeLine]
  );

  // Reset manual single-page override whenever editor cursor moves to a new slide
  useEffect(() => {
    setManualSingleIdx(null);
  }, [syncedSlideIdx]);

  const activeSlideIdx =
    viewLayout === 'single' && manualSingleIdx !== null
      ? Math.max(0, Math.min(manualSingleIdx, deck.slides.length - 1))
      : syncedSlideIdx;

  // Measure live card width cleanly
  useEffect(() => {
    if (!open) return;
    const el = listContainerRef.current;
    if (!el) return;
    const updateWidth = () => {
      setContainerWidth(Math.max(200, el.clientWidth - 28));
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, width]);

  // Smoothly scroll the active slide card into view when cursor moves to another slide
  useEffect(() => {
    if (!open || viewLayout !== 'stream') return;
    if (prevActiveSlideRef.current === activeSlideIdx) return;
    prevActiveSlideRef.current = activeSlideIdx;
    const card = cardElsRef.current.get(activeSlideIdx);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [open, viewLayout, activeSlideIdx]);

  // Left-edge resize drag handler (desktop)
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    const startX = e.clientX;
    const startW = width;

    const onMove = (moveEvent: MouseEvent) => {
      if (!draggingRef.current) return;
      const delta = startX - moveEvent.clientX;
      const clamped = Math.max(300, Math.min(760, Math.round(startW + delta)));
      onResizeWidth(clamped);
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
    };

    document.body.style.cursor = 'col-resize';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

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

  if (!open) return null;

  const panelBody = (
    <aside
      aria-label={pick('右侧 PPT 实时预览', 'Live PPT Preview Sidebar', 'PPT リアルタイムプレビュー')}
      className="om-animate-panel-right h-full flex flex-col relative shrink-0 select-none border-l"
      style={{
        width: isMobile ? '100%' : `${width}px`,
        backgroundColor: 'var(--side-bar-bg-color)',
        borderColor: 'var(--border-color)',
        color: 'var(--text-color)',
      }}
    >
      {/* Left-edge Resize Handle (Desktop) */}
      {!isMobile ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={pick('拖拽调整 PPT 预览宽度', 'Resize PPT preview', 'プレビュー幅を調整')}
          onMouseDown={startResize}
          className="absolute left-0 top-0 bottom-0 w-1.5 -translate-x-1/2 cursor-col-resize z-20 hover:bg-[var(--accent-color)] opacity-0 hover:opacity-40 transition-opacity"
        />
      ) : null}

      {/* Top Panel Header */}
      <div
        className="shrink-0 flex items-center justify-between gap-2 px-3 h-10 border-b"
        style={{
          backgroundColor: 'var(--bg-color)',
          borderColor: 'var(--subtle-border-color)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Presentation
            className="w-4 h-4 shrink-0"
            weight="duotone"
            style={{ color: 'var(--accent-color)' }}
          />
          <span
            className="text-[12px] font-semibold truncate"
            style={{ color: 'var(--heading-color)' }}
          >
            {pick('PPT 实时预览', 'Live PPT', 'PPT プレビュー')}
          </span>
          <span
            className="text-[10.5px] font-mono tabular-nums px-1.5 py-0.5 rounded"
            style={{
              backgroundColor: 'var(--side-bar-bg-color)',
              color: 'var(--muted-text-color)',
            }}
          >
            {activeSlideIdx + 1}/{deck.slides.length}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Insert --- slide break button */}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onInsertSlideBreak}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{
              borderColor: 'var(--border-color)',
              color: 'var(--heading-color)',
            }}
            title={pick(
              '在当前光标处插入 --- 分页符',
              'Insert --- slide break at cursor',
              'カーソル位置に --- 改ページを挿入'
            )}
          >
            <Minus className="w-3 h-3" weight="bold" />
            <span>{pick('分页 ---', 'Break ---', '改ページ')}</span>
          </button>

          {/* Stream vs Single-page toggle */}
          <button
            type="button"
            onClick={() => setViewLayout((v) => (v === 'stream' ? 'single' : 'stream'))}
            className="p-1.5 rounded-md transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{ color: 'var(--muted-text-color)' }}
            title={
              viewLayout === 'stream'
                ? pick('切换为单页聚焦预览', 'Switch to single slide view', '単一スライド表示')
                : pick('切换为连续多页预览', 'Switch to all slides stream', '全スライド一覧表示')
            }
          >
            {viewLayout === 'stream' ? (
              <Square className="w-3.5 h-3.5" weight="duotone" />
            ) : (
              <Stack className="w-3.5 h-3.5" weight="duotone" />
            )}
          </button>

          {/* Export dropdown */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                disabled={Boolean(exportingFormat)}
                className="p-1.5 rounded-md transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
                style={{ color: 'var(--muted-text-color)' }}
                title={pick('导出幻灯片 (PPTX / PDF / HTML)', 'Export slides', 'スライド書き出し')}
              >
                {exportingFormat ? (
                  <CircleNotch className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Export className="w-3.5 h-3.5" weight="duotone" />
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel>
                {pick('导出幻灯片', 'Export Presentation', 'スライドを書き出す')}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void runExport('pptx')}>
                <FilePpt className="w-4 h-4 mr-2" weight="duotone" style={{ color: '#D24726' }} />
                <span>{pick('导出 PowerPoint (.pptx)', 'PowerPoint (.pptx)', 'PowerPoint (.pptx)')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void runExport('pdf')}>
                <FilePdf className="w-4 h-4 mr-2" weight="duotone" style={{ color: '#DC2626' }} />
                <span>{pick('导出 16:9 幻灯片 PDF', '16:9 Slides PDF', '16:9 スライド PDF')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void runExport('html')}>
                <FileHtml className="w-4 h-4 mr-2" weight="duotone" style={{ color: 'var(--accent-color)' }} />
                <span>{pick('导出独立 HTML 幻灯片', 'Standalone HTML Deck', 'HTML スライド単体')}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Launch Full Presentation */}
          <button
            type="button"
            onClick={() => onEnterFullPresentation(activeSlideIdx, splitMode)}
            className="p-1.5 rounded-md transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{ color: 'var(--accent-color)' }}
            title={pick('进入全屏 PPT 演讲 (⌥⌘P)', 'Full-screen PPT mode (⌥⌘P)', '全画面 PPT プレゼン')}
          >
            <ArrowsOutSimple className="w-3.5 h-3.5" weight="bold" />
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{ color: 'var(--muted-text-color)' }}
            title={pick('关闭 PPT 预览栏', 'Close live PPT preview', 'プレビューを閉じる')}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Subtle Split Mode Helper Strip */}
      <div
        className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-b text-[11px]"
        style={{
          borderColor: 'var(--subtle-border-color)',
          color: 'var(--muted-text-color)',
        }}
      >
        <span className="truncate">
          {deck.effectiveSplit === 'hr'
            ? pick('输入 --- 即可实时分出下一页', 'Type --- on a new line to split slides', '--- で改ページをリアルタイム反映')
            : pick('当前按标题自动分页 · 输入 --- 切换手动分页', 'Auto-split by headings · add --- for manual breaks', '見出し自動分割 · --- で手動分割')}
        </span>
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
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border shrink-0 transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
          style={{
            borderColor: 'var(--subtle-border-color)',
            color: 'var(--text-color)',
          }}
        >
          <Rows className="w-3 h-3" />
          <span>
            {deck.effectiveSplit === 'hr'
              ? pick('--- 分页', '--- Split', '--- 分割')
              : pick('标题分页', 'Headings', '見出し')}
          </span>
        </button>
      </div>

      {/* Live Slide Deck Stream or Single Active Slide */}
      <div
        ref={listContainerRef}
        className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3.5 space-y-4"
      >
        {viewLayout === 'stream' ? (
          deck.slides.map((slide) => (
            <SlidePreviewCard
              key={slide.index}
              slide={slide}
              totalSlides={deck.slides.length}
              theme={theme}
              showSlideNumber={deck.config.showSlideNumber}
              isActive={slide.index === activeSlideIdx}
              cardWidth={containerWidth}
              isZh={isZh}
              isJa={isJa}
              cardRef={(el) => {
                if (el) cardElsRef.current.set(slide.index, el);
                else cardElsRef.current.delete(slide.index);
              }}
              onSelect={() => {
                onJumpToLine(slide.startLine);
              }}
              onPresentFromHere={() =>
                onEnterFullPresentation(slide.index, splitMode)
              }
            />
          ))
        ) : (
          <div className="space-y-3">
            {deck.slides[activeSlideIdx] ? (
              <SlidePreviewCard
                slide={deck.slides[activeSlideIdx]}
                totalSlides={deck.slides.length}
                theme={theme}
                showSlideNumber={deck.config.showSlideNumber}
                isActive={true}
                cardWidth={containerWidth}
                isZh={isZh}
                isJa={isJa}
                onSelect={() => onJumpToLine(deck.slides[activeSlideIdx].startLine)}
                onPresentFromHere={() =>
                  onEnterFullPresentation(activeSlideIdx, splitMode)
                }
              />
            ) : null}

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={activeSlideIdx === 0}
                onClick={() => {
                  const next = Math.max(0, activeSlideIdx - 1);
                  setManualSingleIdx(next);
                  onJumpToLine(deck.slides[next].startLine);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[12px] cursor-pointer disabled:opacity-35 hover:bg-[var(--hover-bg)]"
                style={{
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-color)',
                }}
              >
                <CaretLeft className="w-3.5 h-3.5" />
                <span>{pick('上一页', 'Prev', '前へ')}</span>
              </button>

              <span
                className="text-[11.5px] font-mono tabular-nums"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {activeSlideIdx + 1} / {deck.slides.length}
              </span>

              <button
                type="button"
                disabled={activeSlideIdx >= deck.slides.length - 1}
                onClick={() => {
                  const next = Math.min(deck.slides.length - 1, activeSlideIdx + 1);
                  setManualSingleIdx(next);
                  onJumpToLine(deck.slides[next].startLine);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[12px] cursor-pointer disabled:opacity-35 hover:bg-[var(--hover-bg)]"
                style={{
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-color)',
                }}
              >
                <span>{pick('下一页', 'Next', '次へ')}</span>
                <CaretRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );

  if (isMobile) {
    return (
      <div
        className="fixed inset-0 z-40 flex justify-end"
        style={{ backgroundColor: 'rgba(0, 0, 0, 0.36)' }}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="w-[92vw] max-w-[460px] h-full shadow-2xl">{panelBody}</div>
      </div>
    );
  }

  return panelBody;
};
