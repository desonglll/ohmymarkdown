import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Article, CheckCircle, LinkSimple, Sparkle } from '@phosphor-icons/react';
import type { MarkdownDocument } from '../types';
import {
  normalizeConceptTitle,
  resolveSubpageByTarget,
  type InferredSubpagePlan,
} from '../editor/subpages/subpageModel';
import { useI18n } from '../i18n';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui';

export interface SubpageExtractConfirmPayload {
  title: string;
  body: string;
  /** When true, converts the matched term directly above the selection into [[Title]] and removes the redundant block */
  linkAboveTerm: boolean;
  appendIfExists: boolean;
}

export interface SubpageExtractModalProps {
  open: boolean;
  plan: InferredSubpagePlan | null;
  documents: MarkdownDocument[];
  onClose: () => void;
  onConfirm: (payload: SubpageExtractConfirmPayload) => void;
}

export const SubpageExtractModal: React.FC<SubpageExtractModalProps> = ({
  open,
  plan,
  documents,
  onClose,
  onConfirm,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [title, setTitle] = useState('');
  const [linkAboveTerm, setLinkAboveTerm] = useState(true);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !plan) return;
    setTitle(plan.suggestedTitle);
    setLinkAboveTerm(Boolean(plan.aboveTermMatch));
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, plan]);

  const cleanedTitle = useMemo(() => normalizeConceptTitle(title), [title]);
  const existingMatch = useMemo(
    () => (cleanedTitle ? resolveSubpageByTarget(documents, cleanedTitle) : null),
    [documents, cleanedTitle]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!plan || !cleanedTitle) return;
    onConfirm({
      title: cleanedTitle,
      body: plan.initialBody,
      linkAboveTerm: Boolean(plan.aboveTermMatch && linkAboveTerm),
      appendIfExists: Boolean(existingMatch && plan.initialBody.trim().length > 0),
    });
  };

  if (!plan) return null;

  const isExtractMode = plan.mode === 'extract';

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent
        className="w-[92vw] max-w-[460px] p-0 overflow-hidden gap-0"
        style={{
          backgroundColor: 'var(--panel-bg-color)',
          borderColor: 'var(--border-color)',
          color: 'var(--text-color)',
        }}
      >
        <DialogHeader
          className="px-4 py-3 border-b text-left"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          <DialogTitle className="flex items-center gap-2 text-[14.5px] font-semibold">
            <Article size={17} weight="duotone" style={{ color: 'var(--accent-color)' }} />
            <span>
              {isExtractMode
                ? pick('抽离为独立概念详解卡', 'Extract to Concept Card', '概念カードへ抽出')
                : pick('创建 / 关联概念详解卡', 'Create / Link Concept Card', '概念カードを作成・リンク')}
            </span>
          </DialogTitle>
          <DialogDescription
            className="text-[12px] mt-0.5"
            style={{ color: 'var(--muted-text-color)' }}
          >
            {pick(
              '概念卡保存在独立概念空间中（支持完整 Markdown + LaTeX），不占用左侧文件树，并可通过 [[概念名]] 双向关联。',
              'Stored in your dedicated Concept Vault (full Markdown + LaTeX) without cluttering the file tree, linked via standard [[Concept]] syntax.',
              '概念カードは独立した概念空間に保存され、左側のファイルツリーを汚さずに [[概念名]] で双方向リンクされます。'
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5">
          <div>
            <label
              htmlFor="subpage-title-input"
              className="block text-[12px] font-medium mb-1.5"
              style={{ color: 'var(--heading-color)' }}
            >
              {pick('概念名称（Wiki-Link 引用名）', 'Concept Name (Wiki-Link target)', '概念名（Wikiリンク）')}
            </label>
            <input
              ref={inputRef}
              id="subpage-title-input"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={pick('例如：Softmax、Prefix Caching…', 'e.g. Softmax, Prefix Caching…', '例：Softmax、Prefix Caching…')}
              className="w-full px-3 py-2 rounded-lg border text-[13.5px] outline-none transition-colors"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-color)',
              }}
            />
            {cleanedTitle ? (
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                <span
                  className="inline-flex items-center gap-1"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  <LinkSimple size={12} weight="bold" />
                  <span>
                    {pick('文档内引用格式：', 'Inline link: ', 'リンク形式：')}
                    <code
                      className="px-1 py-0.5 rounded font-mono text-[11px]"
                      style={{
                        backgroundColor: 'var(--code-bg)',
                        color: 'var(--accent-color)',
                      }}
                    >
                      {`[[${cleanedTitle}]]`}
                    </code>
                  </span>
                </span>
              </div>
            ) : null}

            {existingMatch ? (
              <div
                className="mt-2 px-2.5 py-1.5 rounded-md text-[11.5px] flex items-center gap-1.5"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--accent-color) 10%, transparent)',
                  color: 'var(--accent-color)',
                }}
              >
                <CheckCircle size={14} weight="fill" className="shrink-0" />
                <span>
                  {isExtractMode
                    ? pick(
                        `已存在「${cleanedTitle}」概念卡，将把选中内容追加到该卡片中并打开。`,
                        `Concept "${cleanedTitle}" already exists — selected text will be appended and opened.`,
                        `「${cleanedTitle}」は既に存在します。選択内容を追記して開きます。`
                      )
                    : pick(
                        `已存在「${cleanedTitle}」概念卡，将直接建立双向关联并打开。`,
                        `Concept "${cleanedTitle}" already exists — will link directly and open.`,
                        `「${cleanedTitle}」は既に存在します。リンクを作成して開きます。`
                      )}
                </span>
              </div>
            ) : null}
          </div>

          {isExtractMode && plan.aboveTermMatch ? (
            <label
              className="flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer transition-colors hover:bg-[var(--hover-bg)]"
              style={{
                borderColor: linkAboveTerm
                  ? 'color-mix(in srgb, var(--accent-color) 45%, transparent)'
                  : 'var(--subtle-border-color)',
                backgroundColor: linkAboveTerm
                  ? 'color-mix(in srgb, var(--accent-color) 6%, transparent)'
                  : undefined,
              }}
            >
              <input
                type="checkbox"
                checked={linkAboveTerm}
                onChange={(e) => setLinkAboveTerm(e.target.checked)}
                className="mt-0.5 rounded cursor-pointer"
              />
              <span className="text-[12px] leading-[1.45]">
                <span className="font-medium flex items-center gap-1">
                  <Sparkle size={12} weight="fill" style={{ color: 'var(--accent-color)' }} />
                  {pick(
                    `自动将上方的「${plan.aboveTermMatch.text}」转为 [[${cleanedTitle || plan.aboveTermMatch.text}]]`,
                    `Link "${plan.aboveTermMatch.text}" above as [[${cleanedTitle || plan.aboveTermMatch.text}]]`,
                    `上の「${plan.aboveTermMatch.text}」を [[${cleanedTitle || plan.aboveTermMatch.text}]] に変換`
                  )}
                </span>
                <span
                  className="block text-[11px] mt-0.5"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  {pick(
                    '同时把下方选中的详细解释与公式抽离进概念卡，保持主文档极简清爽。',
                    'Moves the selected explanation & formulas into the concept card so your main document stays clean.',
                    '選択した解説と数式を概念カードへ移動し、メイン文書を簡潔に保ちます。'
                  )}
                </span>
              </span>
            </label>
          ) : null}

          {isExtractMode && plan.initialBody ? (
            <div>
              <div
                className="text-[11px] font-medium mb-1"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {pick('将抽离至概念卡的内容预览：', 'Content to extract:', '抽出される内容：')}
              </div>
              <pre
                className="p-2.5 rounded-lg border text-[11.5px] font-mono max-h-[110px] overflow-y-auto whitespace-pre-wrap break-words"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--subtle-border-color)',
                  color: 'var(--text-color)',
                }}
              >
                {plan.initialBody}
              </pre>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-[12.5px] hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {pick('取消', 'Cancel', 'キャンセル')}
            </button>
            <button
              type="submit"
              disabled={!cleanedTitle}
              className="px-3.5 py-1.5 rounded-lg text-[12.5px] font-medium transition-opacity cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              style={{
                backgroundColor: 'var(--accent-color)',
                color: '#ffffff',
              }}
            >
              {existingMatch
                ? pick('关联并打开概念卡', 'Link & Open', 'リンクして開く')
                : pick('创建并打开概念卡', 'Create & Open', '作成して開く')}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
