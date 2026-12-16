import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  autoUpdate,
  flip,
  offset,
  shift,
  useFloating,
} from '@floating-ui/react';
import {
  Article,
  ArrowSquareOut,
  PencilSimple,
  PlusCircle,
} from '@phosphor-icons/react';
import type { MarkdownDocument, TyporaTheme } from '../types';
import {
  extractSubpagePreviewMarkdown,
  getConceptDisplayName,
  isSubpageDocument,
} from '../editor/subpages/subpageModel';
import { useI18n } from '../i18n';

export interface WikiLinkPopoverProps {
  anchorEl: HTMLElement | null;
  target: string;
  resolvedDoc: MarkdownDocument | null;
  theme: TyporaTheme;
  onOpenInDrawer: (target: string) => void;
  onOpenFull?: (docId: string) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export const WikiLinkPopover: React.FC<WikiLinkPopoverProps> = ({
  anchorEl,
  target,
  resolvedDoc,
  theme,
  onOpenInDrawer,
  onOpenFull,
  onMouseEnter,
  onMouseLeave,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [previewHtml, setPreviewHtml] = useState<string>('');
  const [loading, setLoading] = useState(false);

  const open = Boolean(anchorEl && target);

  const { refs, floatingStyles, isPositioned } = useFloating({
    open,
    strategy: 'fixed',
    placement: 'bottom-start',
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(8),
      flip({ padding: 12 }),
      shift({ padding: 12 }),
    ],
  });

  useEffect(() => {
    refs.setReference(anchorEl);
  }, [refs, anchorEl]);

  // Dynamically import Markdown+KaTeX renderer only when user actually hovers a wiki-link
  useEffect(() => {
    if (!open || !resolvedDoc) {
      setPreviewHtml('');
      setLoading(false);
      return;
    }

    const snippet = extractSubpagePreviewMarkdown(resolvedDoc.content, 18);
    if (!snippet) {
      setPreviewHtml('');
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    void import('../editor/export')
      .then((mod) =>
        mod.renderMarkdownToHtml(snippet, {
          standalone: false,
          theme,
        })
      )
      .then((html) => {
        if (!cancelled) {
          setPreviewHtml(html);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewHtml('');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, resolvedDoc?.id, resolvedDoc?.content, theme]);

  if (!open || typeof document === 'undefined') return null;

  const displayTitle = resolvedDoc
    ? getConceptDisplayName(resolvedDoc.title)
    : target;
  const isConcept = resolvedDoc ? isSubpageDocument(resolvedDoc) : true;

  return createPortal(
    <div
      ref={refs.setFloating}
      style={{
        ...floatingStyles,
        visibility: isPositioned ? 'visible' : 'hidden',
        zIndex: 85,
        backgroundColor: 'var(--panel-bg-color)',
        borderColor: 'var(--border-color)',
        color: 'var(--text-color)',
        boxShadow: 'var(--shadow-lg)',
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDown={(e) => e.stopPropagation()}
      className="w-[340px] max-w-[90vw] rounded-xl border overflow-hidden select-text"
      role="dialog"
      aria-label={displayTitle}
    >
      {/* Header */}
      <div
        className="px-3 py-2 border-b flex items-center justify-between gap-2"
        style={{
          borderColor: 'var(--subtle-border-color)',
          backgroundColor: 'var(--bg-color)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Article
            size={15}
            weight="duotone"
            className="shrink-0"
            style={{ color: 'var(--accent-color)' }}
          />
          <span
            className="text-[13px] font-semibold truncate"
            style={{ color: 'var(--heading-color)' }}
          >
            {displayTitle}
          </span>
          <span
            className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium"
            style={{
              backgroundColor: resolvedDoc
                ? 'color-mix(in srgb, var(--accent-color) 12%, transparent)'
                : 'var(--hover-bg)',
              color: resolvedDoc ? 'var(--accent-color)' : 'var(--muted-text-color)',
            }}
          >
            {!resolvedDoc
              ? pick('未创建', 'New', '未作成')
              : isConcept
                ? pick('概念卡', 'Concept', '概念カード')
                : pick('文档', 'Doc', '文書')}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onOpenInDrawer(target)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer"
            style={{
              backgroundColor: 'var(--accent-color)',
              color: '#ffffff',
            }}
          >
            {resolvedDoc ? (
              <>
                <PencilSimple size={11} weight="bold" />
                <span>{pick('编辑', 'Edit', '編集')}</span>
              </>
            ) : (
              <>
                <PlusCircle size={12} weight="bold" />
                <span>{pick('创建', 'Create', '作成')}</span>
              </>
            )}
          </button>
          {resolvedDoc && onOpenFull ? (
            <button
              type="button"
              onClick={() => onOpenFull(resolvedDoc.id)}
              className="p-1 rounded-md hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
              style={{ color: 'var(--muted-text-color)' }}
              title={pick('在主视图打开', 'Open in main view', 'メインで開く')}
            >
              <ArrowSquareOut size={13} weight="regular" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Body Preview */}
      <div className="px-3.5 py-2.5 max-h-[220px] overflow-y-auto text-[12.5px] leading-[1.6]">
        {!resolvedDoc ? (
          <p className="text-[12px]" style={{ color: 'var(--muted-text-color)' }}>
            {pick(
              `「${target}」还没有专属概念详解卡。点击上方「创建」或在文档中点击链接，即可在右侧抽屉里用完整 Markdown + LaTeX 公式编写它的详解，不会干扰左侧文件目录。`,
              `"${target}" has no concept card yet. Click Create (or click the link) to write its full Markdown + LaTeX explanation in the side drawer without cluttering your file tree.`,
              `「${target}」の概念カードはまだありません。作成をクリックすると、サイドドロワーで Markdown + LaTeX 解説を書けます。`
            )}
          </p>
        ) : loading ? (
          <p className="text-[12px] opacity-65">
            {pick('正在渲染预览…', 'Rendering preview…', 'プレビューを読み込み中…')}
          </p>
        ) : previewHtml ? (
          <div
            className="wiki-popover-preview prose-sm max-w-none [&_p]:my-1.5 [&_h1]:text-[14px] [&_h1]:font-semibold [&_h1]:my-1.5 [&_h2]:text-[13.5px] [&_h2]:font-semibold [&_h2]:my-1.5 [&_h3]:text-[13px] [&_h3]:font-semibold [&_ul]:pl-4 [&_ol]:pl-4 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-[11.5px] [&_.katex-display]:my-2 [&_.katex-display]:overflow-x-auto"
            dangerouslySetInnerHTML={{ __html: previewHtml }}
          />
        ) : (
          <p className="text-[12px] italic" style={{ color: 'var(--muted-text-color)' }}>
            {pick(
              '该概念卡目前为空，点击「编辑」开始补充详解。',
              'This concept card is currently empty. Click Edit to write your notes.',
              'この概念カードは空です。「編集」をクリックして記入してください。'
            )}
          </p>
        )}
      </div>

      {/* Footer Hint */}
      <div
        className="px-3 py-1.5 border-t text-[10.5px] flex items-center justify-between"
        style={{
          borderColor: 'var(--subtle-border-color)',
          color: 'var(--muted-text-color)',
          backgroundColor: 'var(--bg-color)',
        }}
      >
        <span>
          {pick(
            '点击链接打开侧栏 · Option/Alt+点击编辑源码',
            'Click to open drawer · Alt+Click to edit raw syntax',
            'クリックでドロワーを開く · Alt+クリックで編集'
          )}
        </span>
      </div>
    </div>,
    document.body
  );
};
