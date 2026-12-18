import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CaretLeft,
  CaretRight,
  DownloadSimple,
  X,
} from '@phosphor-icons/react';
import { formatFileSize, isOssMediaUrl, resolveDirectOssUrl } from '@/utils/mediaUpload';
import {
  fetchPptxArrayBuffer,
  mountPptxPreviewer,
  type PptxPreviewHandle,
} from './pptxAdapter';
import type { PptxFullscreenEventDetail } from './InlinePptxWidget';

export interface PptxFullscreenModalProps {
  deck: PptxFullscreenEventDetail | null;
  onClose: () => void;
}

export const PptxFullscreenModal: React.FC<PptxFullscreenModalProps> = ({
  deck,
  onClose,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const scaleHostRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<PptxPreviewHandle | null>(null);
  const nativeSizeRef = useRef({ width: 960, height: 540 });

  const [currentSlide, setCurrentSlide] = useState(0);
  const [totalSlides, setTotalSlides] = useState(0);
  const [statusText, setStatusText] = useState<string | null>('正在加载演示文稿…');
  const [errorText, setErrorText] = useState<string | null>(null);

  const applyFitScale = useCallback(() => {
    const stage = stageRef.current;
    const host = scaleHostRef.current;
    if (!stage || !host) return;
    const { width: nw, height: nh } = nativeSizeRef.current;
    const availW = Math.max(320, stage.clientWidth - 96);
    const availH = Math.max(200, stage.clientHeight - 36);
    const scale = Math.min(availW / nw, availH / nh);
    host.style.width = `${nw}px`;
    host.style.height = `${nh}px`;
    host.style.transform = `scale(${scale})`;
    host.style.transformOrigin = 'center center';
  }, []);

  const goToSlide = useCallback((idx: number) => {
    const h = handleRef.current;
    if (!h || h.slideCount <= 0) return;
    const clamped = Math.max(0, Math.min(h.slideCount - 1, idx));
    setCurrentSlide(clamped);
    h.renderSlide(clamped);
  }, []);

  useEffect(() => {
    if (!deck) return;
    let cancelled = false;
    setErrorText(null);
    setStatusText('正在加载演示文稿…');
    setTotalSlides(0);
    setCurrentSlide(deck.initialSlide || 0);

    (async () => {
      try {
        const buf = await fetchPptxArrayBuffer(deck.url, ({ loadedBytes, totalBytes }) => {
          if (cancelled) return;
          if (totalBytes && totalBytes > 0) {
            const pct = Math.min(99, Math.round((loadedBytes / totalBytes) * 100));
            setStatusText(
              `正在加载 ${formatFileSize(loadedBytes)} / ${formatFileSize(totalBytes)} (${pct}%)`
            );
          } else {
            setStatusText(`正在加载 ${formatFileSize(loadedBytes)}…`);
          }
        });
        if (cancelled || !scaleHostRef.current) return;

        const handle = await mountPptxPreviewer(scaleHostRef.current, buf, {
          mode: 'slide',
          baseWidth: 960,
          baseHeight: 540,
        });
        if (cancelled) {
          handle.destroy();
          return;
        }
        handleRef.current = handle;
        nativeSizeRef.current = { width: handle.nativeWidth, height: handle.nativeHeight };
        setTotalSlides(handle.slideCount);
        const startIdx = Math.max(
          0,
          Math.min(Math.max(0, handle.slideCount - 1), deck.initialSlide || 0)
        );
        setCurrentSlide(startIdx);
        if (startIdx > 0) {
          handle.renderSlide(startIdx);
        }
        setStatusText(null);
        requestAnimationFrame(() => {
          if (!cancelled) applyFitScale();
        });
      } catch (err) {
        if (cancelled) return;
        setStatusText(null);
        setErrorText(err instanceof Error ? err.message : '加载 PPTX 失败');
      }
    })();

    return () => {
      cancelled = true;
      handleRef.current?.destroy();
      handleRef.current = null;
    };
  }, [deck, applyFitScale]);

  useEffect(() => {
    if (!deck) return;
    const onResize = () => applyFitScale();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [deck, applyFitScale]);

  useEffect(() => {
    if (!deck) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        goToSlide(currentSlide + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goToSlide(currentSlide - 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        goToSlide(0);
      } else if (e.key === 'End' && totalSlides > 0) {
        e.preventDefault();
        goToSlide(totalSlides - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [deck, currentSlide, totalSlides, goToSlide, onClose]);

  const handleDownload = useCallback(async () => {
    if (!deck) return;
    const href = isOssMediaUrl(deck.url) ? await resolveDirectOssUrl(deck.url) : deck.url;
    const a = document.createElement('a');
    a.href = href;
    a.download = deck.title || 'presentation.pptx';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [deck]);

  if (!deck) return null;

  return (
    <div
      className="fixed inset-0 z-[10050] flex flex-col select-none"
      style={{ backgroundColor: '#0b0c10' }}
      role="dialog"
      aria-modal="true"
      aria-label={deck.title}
    >
      {/* Top cinema header */}
      <div
        className="h-12 px-4 flex items-center justify-between border-b shrink-0"
        style={{
          borderColor: 'rgba(255, 255, 255, 0.1)',
          backgroundColor: 'rgba(15, 17, 23, 0.9)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-6 h-6 rounded-md inline-flex items-center justify-center text-[12px] font-bold text-white shrink-0"
            style={{ backgroundColor: '#d9532f' }}
          >
            P
          </span>
          <span className="text-[13px] font-medium text-white/95 truncate">{deck.title}</span>
          {deck.sizeLabel ? (
            <span className="text-[11px] px-2 py-0.5 rounded-full text-white/65 bg-white/10 shrink-0">
              {deck.sizeLabel}
            </span>
          ) : null}
          {totalSlides > 0 ? (
            <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full text-white/80 bg-white/10 shrink-0">
              {currentSlide + 1} / {totalSlides}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleDownload()}
            className="h-8 px-3 rounded-full text-[12px] font-medium text-white/85 bg-white/10 hover:bg-white/20 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <DownloadSimple size={14} weight="bold" />
            <span>下载原文件</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            title="退出全屏 (Esc)"
            className="w-8 h-8 rounded-full text-white/80 hover:text-white bg-white/10 hover:bg-white/20 inline-flex items-center justify-center cursor-pointer transition-colors"
          >
            <X size={16} weight="bold" />
          </button>
        </div>
      </div>

      {/* Main slide cinema viewport */}
      <div
        ref={stageRef}
        className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden"
      >
        {totalSlides > 1 ? (
          <>
            <button
              type="button"
              disabled={currentSlide <= 0}
              onClick={() => goToSlide(currentSlide - 1)}
              aria-label="上一页"
              className="absolute left-4 z-20 w-10 h-10 rounded-full flex items-center justify-center text-white bg-white/12 hover:bg-white/24 disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer transition-all"
            >
              <CaretLeft size={20} weight="bold" />
            </button>
            <button
              type="button"
              disabled={currentSlide >= totalSlides - 1}
              onClick={() => goToSlide(currentSlide + 1)}
              aria-label="下一页"
              className="absolute right-4 z-20 w-10 h-10 rounded-full flex items-center justify-center text-white bg-white/12 hover:bg-white/24 disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer transition-all"
            >
              <CaretRight size={20} weight="bold" />
            </button>
          </>
        ) : null}

        <div
          ref={scaleHostRef}
          className="rounded-lg overflow-hidden shadow-2xl"
          style={{
            opacity: statusText || errorText ? 0 : 1,
            transition: 'opacity 140ms ease',
          }}
        />

        {statusText ? (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-white/80">
            {statusText}
          </div>
        ) : null}

        {errorText ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center px-6">
            <div className="text-sm font-medium text-red-400">{errorText}</div>
            <button
              type="button"
              onClick={() => void handleDownload()}
              className="h-8 px-4 rounded-full text-xs font-medium text-white bg-white/15 hover:bg-white/25 cursor-pointer"
            >
              下载原文件查看
            </button>
          </div>
        ) : null}
      </div>

      {/* Bottom scrubber dock */}
      {totalSlides > 0 ? (
        <div
          className="h-12 px-5 flex items-center justify-center gap-4 border-t shrink-0"
          style={{
            borderColor: 'rgba(255, 255, 255, 0.1)',
            backgroundColor: 'rgba(15, 17, 23, 0.92)',
          }}
        >
          <span className="text-[11px] text-white/50 hidden sm:inline">← / → / Space 翻页 · Esc 退出</span>
          <input
            type="range"
            min={1}
            max={totalSlides}
            value={currentSlide + 1}
            onChange={(e) => goToSlide(Number.parseInt(e.target.value, 10) - 1)}
            className="w-56 sm:w-80 accent-[#d9532f] cursor-pointer"
            aria-label="幻灯片页码"
          />
          <span className="text-[12px] font-mono tabular-nums text-white/90 min-w-[54px] text-right">
            {currentSlide + 1} / {totalSlides}
          </span>
        </div>
      ) : null}
    </div>
  );
};
