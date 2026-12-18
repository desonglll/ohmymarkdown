import React, { useEffect, useState } from 'react';
import {
  ArrowSquareOut,
  ArrowsInSimple,
  CodeSimple,
  DownloadSimple,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  X,
} from '@phosphor-icons/react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui';
import { useI18n } from '@/i18n';

export interface LightboxImagePayload {
  src: string;
  alt: string;
  title?: string;
  from: number;
}

export interface ImageLightboxProps {
  image: LightboxImagePayload | null;
  onClose: () => void;
  onEditSource?: (from: number) => void;
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  image,
  onClose,
  onEditSource,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [scale, setScale] = useState(1);

  useEffect(() => {
    setScale(1);
  }, [image?.src]);

  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setScale((s) => Math.min(4, Number((s + 0.25).toFixed(2))));
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))));
      } else if (e.key === '0') {
        e.preventDefault();
        setScale(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [image]);

  const lastImageRef = React.useRef<LightboxImagePayload | null>(null);
  if (image) lastImageRef.current = image;
  const activeImage = image ?? lastImageRef.current;

  if (!activeImage) return null;

  const caption = activeImage.title || activeImage.alt || '';

  return (
    <Dialog open={Boolean(image)} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        className="max-w-[96vw] w-auto max-h-[94vh] p-0 gap-0 border-0 bg-transparent shadow-none flex flex-col items-center justify-center overflow-visible"
      >
        <DialogTitle className="sr-only">
          {caption || pick('图片预览', 'Image Preview', '画像プレビュー')}
        </DialogTitle>

        {/* Top Floating Controls */}
        <div
          className="fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1 px-2.5 py-1.5 rounded-full border shadow-xl text-white/90 text-xs"
          style={{
            backgroundColor: 'rgba(15, 23, 42, 0.84)',
            borderColor: 'rgba(255, 255, 255, 0.14)',
            backdropFilter: 'blur(14px)',
          }}
        >
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))))}
            title={pick('缩小 (-)', 'Zoom Out (-)', '縮小')}
            className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer transition-colors"
          >
            <MagnifyingGlassMinus size={15} weight="bold" />
          </button>
          <span className="px-1.5 font-mono tabular-nums min-w-[44px] text-center text-[11px]">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(4, Number((s + 0.25).toFixed(2))))}
            title={pick('放大 (+)', 'Zoom In (+)', '拡大')}
            className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer transition-colors"
          >
            <MagnifyingGlassPlus size={15} weight="bold" />
          </button>
          <button
            type="button"
            onClick={() => setScale(1)}
            title={pick('还原 100% (0)', 'Reset 100% (0)', 'リセット')}
            className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer transition-colors"
          >
            <ArrowsInSimple size={15} weight="bold" />
          </button>

          <span className="w-px h-3.5 bg-white/20 mx-1" aria-hidden="true" />

          {onEditSource ? (
            <button
              type="button"
              onClick={() => {
                const pos = activeImage.from;
                onClose();
                onEditSource(pos);
              }}
              title={pick('编辑图片 Markdown 源码', 'Edit Markdown source', 'Markdownを編集')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-full hover:bg-white/15 cursor-pointer transition-colors"
            >
              <CodeSimple size={14} weight="bold" />
              <span className="hidden sm:inline">{pick('编辑源码', 'Source', '編集')}</span>
            </button>
          ) : null}

          <a
            href={activeImage.src}
            target="_blank"
            rel="noopener noreferrer"
            title={pick('新标签页打开', 'Open in new tab', '新しいタブで開く')}
            className="p-1.5 rounded-full hover:bg-white/15 transition-colors"
          >
            <ArrowSquareOut size={15} weight="bold" />
          </a>

          <a
            href={activeImage.src}
            download={caption || 'image'}
            title={pick('下载图片', 'Download image', 'ダウンロード')}
            className="p-1.5 rounded-full hover:bg-white/15 transition-colors"
          >
            <DownloadSimple size={15} weight="bold" />
          </a>

          <button
            type="button"
            onClick={onClose}
            title={pick('关闭 (Esc)', 'Close (Esc)', '閉じる')}
            className="p-1.5 rounded-full hover:bg-white/20 cursor-pointer transition-colors ml-0.5"
          >
            <X size={15} weight="bold" />
          </button>
        </div>

        {/* Zoomable Image Canvas */}
        <div
          className="max-w-[92vw] max-h-[82vh] overflow-auto flex items-center justify-center rounded-xl p-2"
          onWheel={(e) => {
            if (Math.abs(e.deltaY) < 4) return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.15 : -0.15;
            setScale((s) => Math.max(0.5, Math.min(4, Number((s + delta).toFixed(2)))));
          }}
        >
          <img
            src={activeImage.src}
            alt={activeImage.alt}
            onClick={() => setScale((s) => (s === 1 ? 1.75 : 1))}
            className="rounded-lg shadow-2xl transition-transform duration-150 select-none"
            style={{
              maxWidth: scale === 1 ? '88vw' : 'none',
              maxHeight: scale === 1 ? '78vh' : 'none',
              transform: `scale(${scale})`,
              transformOrigin: 'center center',
              cursor: scale > 1 ? 'zoom-out' : 'zoom-in',
            }}
          />
        </div>

        {activeImage.alt || activeImage.title ? (
          <div
            className="mt-3 px-3.5 py-1.5 rounded-2xl text-xs text-white/90 max-w-[80vw] text-center"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.78)', backdropFilter: 'blur(10px)' }}
          >
            {activeImage.alt && activeImage.title && activeImage.alt.trim() !== activeImage.title.trim() ? (
              <div className="flex flex-col gap-0.5">
                <span className="font-medium text-white truncate">{activeImage.alt}</span>
                <span className="text-[11px] text-white/75 truncate">{activeImage.title}</span>
              </div>
            ) : (
              <span className="truncate block">{caption}</span>
            )}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
