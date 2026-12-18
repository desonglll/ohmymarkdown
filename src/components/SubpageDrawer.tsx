import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowSquareOut,
  Article,
  Brain,
  CaretDown,
  CaretRight,
  LinkSimple,
  MagnifyingGlass,
  Plus,
  Trash,
  X,
} from '@phosphor-icons/react';
import type { EditorSettings, MarkdownDocument } from '../types';
import { TyporaEditor } from './TyporaEditor';
import {
  computeBacklinks,
  getConceptDisplayName,
  getSubpageParentMeta,
  isSubpageDocument,
  type BacklinkItem,
} from '../editor/subpages/subpageModel';
import {
  computeProficiencySummary,
  formatSrsInterval,
  getProficiencyVisualMeta,
  readConceptSrsState,
} from '../editor/srs';
import { useI18n } from '../i18n';
import type { DirectUploadResult } from '../utils/mediaUpload';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from '@/components/ui';

export interface SubpageDrawerProps {
  open: boolean;
  subpageDoc: MarkdownDocument | null;
  allDocuments: MarkdownDocument[];
  /** Navigation breadcrumb stack of docIds when drilling into nested [[Concept]] links */
  historyStack: string[];
  settings: EditorSettings;
  width: number;
  isMobile: boolean;
  existingWikiTargets: ReadonlySet<string>;
  onResizeWidth: (width: number) => void;
  onChangeContent: (docId: string, content: string) => void;
  onRenameSubpage: (docId: string, nextTitle: string) => void;
  onDeleteSubpage: (docId: string) => void;
  onOpenFullView: (docId: string) => void;
  onOpenNestedWikiLink: (target: string) => void;
  onOpenNestedWikiLinkInTab?: (target: string) => void;
  onSelectSubpageId: (docId: string) => void;
  onCreateNewConcept: (title: string) => void;
  onNavigateBack: () => void;
  onJumpToBacklink: (item: BacklinkItem) => void;
  onReviewConcept?: (docId: string) => void;
  onResetConceptSrs?: (docId: string) => void;
  srsUpdateSeq?: number;
  onUploadImage?: (file: File | Blob, filename?: string) => Promise<string | DirectUploadResult>;
  onClose: () => void;
}

const NOOP = () => {};

export const SubpageDrawer: React.FC<SubpageDrawerProps> = ({
  open,
  subpageDoc,
  allDocuments,
  historyStack,
  settings,
  width,
  isMobile,
  existingWikiTargets,
  onResizeWidth,
  onChangeContent,
  onRenameSubpage,
  onDeleteSubpage,
  onOpenFullView,
  onOpenNestedWikiLink,
  onOpenNestedWikiLinkInTab,
  onSelectSubpageId,
  onCreateNewConcept,
  onNavigateBack,
  onJumpToBacklink,
  onReviewConcept,
  onResetConceptSrs,
  srsUpdateSeq = 0,
  onUploadImage,
  onClose,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [backlinksOpen, setBacklinksOpen] = useState(true);
  const [vaultPickerOpen, setVaultPickerOpen] = useState(false);
  const [vaultQuery, setVaultQuery] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const resizingRef = useRef(false);
  const vaultInputRef = useRef<HTMLInputElement | null>(null);

  const displayTitle = subpageDoc ? getConceptDisplayName(subpageDoc.title) : '';

  useEffect(() => {
    setTitleDraft(displayTitle);
    setEditingTitle(false);
  }, [subpageDoc?.id, displayTitle]);

  useEffect(() => {
    if (vaultPickerOpen) {
      requestAnimationFrame(() => vaultInputRef.current?.focus());
    } else {
      setVaultQuery('');
    }
  }, [vaultPickerOpen]);

  // All concept cards in the Concept Vault
  const allSubpages = useMemo(() => {
    const q = vaultQuery.trim().toLowerCase();
    return allDocuments
      .filter((d) => isSubpageDocument(d))
      .filter((d) => {
        if (!q) return true;
        return (
          d.title.toLowerCase().includes(q) ||
          d.content.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [allDocuments, vaultQuery]);

  const backlinks = useMemo(() => {
    if (!subpageDoc) return [];
    return computeBacklinks(allDocuments, subpageDoc);
  }, [allDocuments, subpageDoc]);

  const parentMeta = useMemo(() => {
    if (!subpageDoc) return { parentTitle: null, parentId: null };
    return getSubpageParentMeta(subpageDoc);
  }, [subpageDoc]);

  const srsInfo = useMemo(() => {
    if (!subpageDoc) return null;
    const state = readConceptSrsState(subpageDoc.content);
    const summary = computeProficiencySummary(state);
    const visual = getProficiencyVisualMeta(summary.level, locale);
    return { state, summary, visual };
  }, [subpageDoc, locale]);

  // Subpage editor uses calm, compact settings (never duplicates focus/typewriter/outline chrome)
  const subpageEditorSettings = useMemo<EditorSettings>(
    () => ({
      ...settings,
      outlineOpen: false,
      focusMode: false,
      typewriterMode: false,
      maxEditorWidth: 720,
    }),
    [settings]
  );

  const commitTitleRename = useCallback(() => {
    setEditingTitle(false);
    if (!subpageDoc) return;
    const cleaned = titleDraft.trim();
    if (!cleaned || cleaned === displayTitle) {
      setTitleDraft(displayTitle);
      return;
    }
    const nextFileTitle = cleaned.endsWith('.md') ? cleaned : `${cleaned}.md`;
    onRenameSubpage(subpageDoc.id, nextFileTitle);
  }, [subpageDoc, titleDraft, displayTitle, onRenameSubpage]);

  const startResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      resizingRef.current = true;
      const startX = e.clientX;
      const startWidth = width;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (ev: MouseEvent) => {
        if (!resizingRef.current) return;
        const delta = startX - ev.clientX;
        const clamped = Math.min(780, Math.max(340, startWidth + delta));
        onResizeWidth(clamped);
      };

      const onUp = () => {
        resizingRef.current = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [width, onResizeWidth]
  );

  if (!open || !subpageDoc) return null;

  const canGoBack = historyStack.length > 1;
  const trimmedVaultQuery = vaultQuery.trim();
  const hasExactConcept = allSubpages.some(
    (d) => getConceptDisplayName(d.title).toLowerCase() === trimmedVaultQuery.toLowerCase()
  );

  const drawerInner = (
    <div
      className="flex flex-col h-full w-full overflow-hidden relative"
      style={{
        backgroundColor: 'var(--bg-color)',
        color: 'var(--text-color)',
      }}
    >
      {/* Top Concept Header */}
      <div
        className="shrink-0 px-3 py-2 border-b flex items-center justify-between gap-2"
        style={{
          backgroundColor: 'var(--panel-bg-color)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {canGoBack ? (
            <button
              type="button"
              onClick={onNavigateBack}
              className="p-1 rounded-md hover:bg-[var(--hover-bg)] transition-colors cursor-pointer shrink-0"
              style={{ color: 'var(--muted-text-color)' }}
              title={pick('返回上一张概念卡', 'Back to previous concept', '前の概念カードへ戻る')}
            >
              <ArrowLeft size={14} weight="bold" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setVaultPickerOpen((v) => !v)}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium shrink-0 transition-colors hover:bg-[var(--hover-bg)] cursor-pointer"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--accent-color) 11%, transparent)',
              color: 'var(--accent-color)',
            }}
            title={pick('浏览/切换概念空间卡片', 'Browse Concept Vault', '概念空間を表示')}
          >
            <Article size={13} weight="duotone" />
            <span>{pick('概念卡', 'Concept', '概念')}</span>
            <CaretDown size={10} weight="bold" />
          </button>

          {editingTitle ? (
            <input
              type="text"
              value={titleDraft}
              autoFocus
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitleRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitTitleRename();
                } else if (e.key === 'Escape') {
                  setTitleDraft(displayTitle);
                  setEditingTitle(false);
                }
              }}
              className="min-w-0 flex-1 px-1.5 py-0.5 text-[13px] font-semibold rounded border outline-none"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--accent-color)',
                color: 'var(--heading-color)',
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingTitle(true)}
              className="min-w-0 truncate text-left text-[13.5px] font-semibold px-1 py-0.5 rounded hover:bg-[var(--hover-bg)] transition-colors cursor-text"
              style={{ color: 'var(--heading-color)' }}
              title={pick('点击重命名概念卡', 'Click to rename concept', 'クリックして名前を変更')}
            >
              {displayTitle}
            </button>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onOpenFullView(subpageDoc.id)}
            className="p-1.5 rounded-md hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
            style={{ color: 'var(--muted-text-color)' }}
            title={pick('在主编辑器全屏打开', 'Open in main editor', 'メインエディタで開く')}
            aria-label={pick('全屏打开', 'Open full', '全画面で開く')}
          >
            <ArrowSquareOut size={14} weight="regular" />
          </button>
          <button
            type="button"
            onClick={() => {
              onDeleteSubpage(subpageDoc.id);
              onClose();
            }}
            className="p-1.5 rounded-md hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
            style={{ color: 'var(--danger-color, #dc2626)' }}
            title={pick('删除此概念卡', 'Delete concept card', '概念カードを削除')}
            aria-label={pick('删除', 'Delete', '削除')}
          >
            <Trash size={14} weight="regular" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
            style={{ color: 'var(--muted-text-color)' }}
            title={pick('关闭侧栏', 'Close drawer', '閉じる')}
            aria-label={pick('关闭', 'Close', '閉じる')}
          >
            <X size={15} weight="bold" />
          </button>
        </div>
      </div>

      {/* Inline Concept Vault Quick Switcher */}
      {vaultPickerOpen ? (
        <div
          className="shrink-0 border-b px-3 py-2 space-y-2"
          style={{
            backgroundColor: 'var(--side-bar-bg-color)',
            borderColor: 'var(--border-color)',
          }}
        >
          <div className="relative">
            <MagnifyingGlass
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none opacity-60"
            />
            <input
              ref={vaultInputRef}
              type="text"
              value={vaultQuery}
              onChange={(e) => setVaultQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setVaultPickerOpen(false);
                } else if (e.key === 'Enter' && trimmedVaultQuery && !hasExactConcept) {
                  e.preventDefault();
                  onCreateNewConcept(trimmedVaultQuery);
                  setVaultPickerOpen(false);
                }
              }}
              placeholder={pick(
                '搜索概念空间，或输入新概念回车创建…',
                'Search Concept Vault or type new concept…',
                '概念空間を検索または新規作成…'
              )}
              className="w-full pl-7 pr-2.5 py-1.5 rounded-md border text-[12px] outline-none"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-color)',
              }}
            />
          </div>

          <div className="max-h-[170px] overflow-y-auto space-y-0.5">
            {allSubpages.map((item) => {
              const active = item.id === subpageDoc.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectSubpageId(item.id);
                    setVaultPickerOpen(false);
                  }}
                  className="w-full text-left px-2 py-1 rounded text-[12px] flex items-center justify-between gap-2 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--active-item-bg)' : undefined,
                    color: active ? 'var(--accent-color)' : 'var(--text-color)',
                  }}
                >
                  <span className="truncate">{getConceptDisplayName(item.title)}</span>
                  <span className="text-[10px] opacity-60 shrink-0 font-mono">
                    {`[[${getConceptDisplayName(item.title)}]]`}
                  </span>
                </button>
              );
            })}

            {trimmedVaultQuery && !hasExactConcept ? (
              <button
                type="button"
                onClick={() => {
                  onCreateNewConcept(trimmedVaultQuery);
                  setVaultPickerOpen(false);
                }}
                className="w-full text-left px-2 py-1.5 rounded text-[12px] flex items-center gap-1.5 font-medium hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{ color: 'var(--accent-color)' }}
              >
                <Plus size={13} weight="bold" />
                <span>
                  {pick(
                    `新建概念卡「${trimmedVaultQuery}」`,
                    `Create concept "${trimmedVaultQuery}"`,
                    `「${trimmedVaultQuery}」を作成`
                  )}
                </span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Subtle Origin & Wiki-Link Hint Strip */}
      <div
        className="shrink-0 px-3.5 py-1.5 border-b flex items-center justify-between gap-2 text-[11px]"
        style={{
          borderColor: 'var(--subtle-border-color)',
          color: 'var(--muted-text-color)',
          backgroundColor: 'var(--bg-color)',
        }}
      >
        <span className="truncate">
          {parentMeta.parentTitle
            ? pick(
                `源自文档：${parentMeta.parentTitle}`,
                `From: ${parentMeta.parentTitle}`,
                `元文書：${parentMeta.parentTitle}`
              )
            : pick('独立概念空间 · 支持跨文档引用', 'Concept Vault · Reusable across notes', '概念空間 · 横断リンク対応')}
        </span>
        <code
          className="shrink-0 px-1.5 py-0.5 rounded font-mono text-[10.5px]"
          style={{
            backgroundColor: 'var(--code-bg)',
            color: 'var(--accent-color)',
          }}
        >
          {`[[${displayTitle}]]`}
        </code>
      </div>

      {/* FSRS Memory & Proficiency Status Strip */}
      {srsInfo ? (
        <div
          className="shrink-0 px-3.5 py-1.5 border-b flex items-center justify-between gap-2 text-[11px]"
          style={{
            borderColor: 'var(--subtle-border-color)',
            backgroundColor: 'var(--side-bar-bg-color)',
            color: 'var(--muted-text-color)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10.5px] font-semibold shrink-0"
              style={{
                backgroundColor: srsInfo.visual.bg,
                color: srsInfo.visual.color,
                border: `1px solid ${srsInfo.visual.border}`,
              }}
            >
              <Brain size={11} weight="duotone" />
              <span>{srsInfo.visual.label}</span>
              {srsInfo.state.reps > 0 ? (
                <span className="tabular-nums">{srsInfo.summary.proficiencyScore}%</span>
              ) : null}
            </span>

            {srsInfo.state.reps > 0 ? (
              <span className="text-[10.5px] tabular-nums truncate">
                {pick(
                  `保留率 ${Math.round(srsInfo.summary.retrievability * 100)}% · 稳定度 ${srsInfo.state.stability.toFixed(1)}天 · 难度 ${srsInfo.state.difficulty.toFixed(1)} · ${srsInfo.state.reps}次`,
                  `R ${Math.round(srsInfo.summary.retrievability * 100)}% · S ${srsInfo.state.stability.toFixed(1)}d · D ${srsInfo.state.difficulty.toFixed(1)} · ${srsInfo.state.reps} reps`,
                  `保持率 ${Math.round(srsInfo.summary.retrievability * 100)}% · 安定性 ${srsInfo.state.stability.toFixed(1)}日 · 難易度 ${srsInfo.state.difficulty.toFixed(1)}`
                )}
                {srsInfo.summary.isDue
                  ? pick(' · 已到期', ' · Due now', ' · 復習期限')
                  : srsInfo.summary.daysUntilDue > 0
                    ? pick(
                        ` · ${formatSrsInterval(srsInfo.summary.daysUntilDue, locale)}后复习`,
                        ` · Due in ${formatSrsInterval(srsInfo.summary.daysUntilDue, locale)}`,
                        ` · ${formatSrsInterval(srsInfo.summary.daysUntilDue, locale)}後に復習`
                      )
                    : ''}
              </span>
            ) : (
              <span className="text-[10.5px] opacity-80 truncate">
                {pick(
                  'FSRS-5 记忆引擎已就绪 · 尚未复习',
                  'FSRS-5 ready · Not yet reviewed',
                  'FSRS-5 待機中 · 未復習'
                )}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onResetConceptSrs && srsInfo.state.reps > 0 ? (
              <button
                type="button"
                onClick={() => onResetConceptSrs(subpageDoc.id)}
                className="p-1 rounded hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{ color: 'var(--muted-text-color)' }}
                title={pick('重置该概念卡记忆进度', 'Reset SRS memory progress', '記憶進捗をリセット')}
              >
                <ArrowCounterClockwise size={12} weight="bold" />
              </button>
            ) : null}
            {onReviewConcept ? (
              <button
                type="button"
                onClick={() => onReviewConcept(subpageDoc.id)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--accent-color) 12%, transparent)',
                  color: 'var(--accent-color)',
                }}
              >
                <Brain size={12} weight="duotone" />
                <span>{pick('评估记忆', 'Review', '復習')}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Embedded Full-Featured Live Preview Markdown Editor */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden subpage-drawer-editor">
        <TyporaEditor
          docId={subpageDoc.id}
          docTitle={subpageDoc.title}
          onRenameTitle={(next) => {
            const trimmed = next.trim();
            if (!trimmed) return;
            onRenameSubpage(
              subpageDoc.id,
              trimmed.endsWith('.md') ? trimmed : `${trimmed}.md`
            );
          }}
          content={subpageDoc.content}
          remoteUpdateSeq={srsUpdateSeq}
          settings={subpageEditorSettings}
          outline={[]}
          unknownItems={[]}
          outlineOpen={false}
          showMarginNotes={false}
          notes={[]}
          isMobile={isMobile}
          isSubpageEditor={true}
          allDocuments={allDocuments}
          existingWikiTargets={existingWikiTargets}
          onOpenWikiLink={onOpenNestedWikiLink}
          onOpenWikiLinkInTab={onOpenNestedWikiLinkInTab}
          onOpenWikiLinkFull={onOpenFullView}
          onChange={(nextContent) => onChangeContent(subpageDoc.id, nextContent)}
          onActiveLineChange={NOOP}
          onEmacsStatusChange={NOOP}
          onAction={NOOP}
          onOpenCommandPalette={NOOP}
          onOpenShortcuts={NOOP}
          onSwitchBuffer={NOOP}
          onUploadImage={onUploadImage}
        />
      </div>

      {/* Collapsible Bidirectional Backlinks Footer (Graph Edges: Documents referencing [[Concept]]) */}
      <div
        className="shrink-0 border-t"
        style={{
          borderColor: 'var(--border-color)',
          backgroundColor: 'var(--panel-bg-color)',
        }}
      >
        <button
          type="button"
          onClick={() => setBacklinksOpen((v) => !v)}
          className="w-full px-3.5 py-2 flex items-center justify-between text-[11.5px] font-medium hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
          style={{ color: 'var(--heading-color)' }}
        >
          <span className="flex items-center gap-1.5">
            {backlinksOpen ? (
              <CaretDown size={12} weight="bold" />
            ) : (
              <CaretRight size={12} weight="bold" />
            )}
            <LinkSimple size={13} weight="bold" style={{ color: 'var(--accent-color)' }} />
            <span>
              {pick('关联文档（反向引用）', 'Linked References (Backlinks)', 'バックリンク')}
            </span>
          </span>
          <span
            className="px-1.5 py-0.2 rounded-full text-[10.5px] font-mono"
            style={{
              backgroundColor: 'var(--hover-bg)',
              color: 'var(--muted-text-color)',
            }}
          >
            {backlinks.length}
          </span>
        </button>

        {backlinksOpen ? (
          <div className="max-h-[150px] overflow-y-auto px-2.5 pb-2.5 space-y-1">
            {backlinks.length === 0 ? (
              <p
                className="px-2 py-1 text-[11.5px]"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {pick(
                  `在任意文档中输入 [[${displayTitle}]] 即可自动建立双向关联。`,
                  `Type [[${displayTitle}]] in any note to link here automatically.`,
                  `任意の文書に [[${displayTitle}]] と書くと自動的にリンクされます。`
                )}
              </p>
            ) : (
              backlinks.map((item, idx) => (
                <button
                  key={`${item.docId}-${item.from}-${idx}`}
                  type="button"
                  onClick={() => onJumpToBacklink(item)}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg border transition-colors hover:bg-[var(--hover-bg)] cursor-pointer block"
                  style={{
                    borderColor: 'var(--subtle-border-color)',
                    backgroundColor: 'var(--bg-color)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 text-[11.5px] font-medium">
                    <span className="truncate" style={{ color: 'var(--heading-color)' }}>
                      {item.docTitle}
                    </span>
                    <span
                      className="shrink-0 text-[10px] font-mono"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      L{item.line}
                    </span>
                  </div>
                  <div
                    className="text-[11px] mt-0.5 truncate"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    {item.excerpt}
                  </div>
                </button>
              ))
            )}
          </div>
        ) : null}
      </div>
    </div>
  );

  // Mobile: Native Vaul Bottom Drawer
  if (isMobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onClose();
        }}
      >
        <DrawerContent
          className="h-[88dvh] p-0 overflow-hidden"
          style={{
            backgroundColor: 'var(--bg-color)',
            color: 'var(--text-color)',
          }}
        >
          <DrawerTitle className="sr-only">{displayTitle}</DrawerTitle>
          <DrawerDescription className="sr-only">
            {pick('概念详解编辑器', 'Concept card editor', '概念カードエディタ')}
          </DrawerDescription>
          {drawerInner}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <aside
      aria-label={pick('概念详解侧栏', 'Concept Card Drawer', '概念カードドロワー')}
      className="om-animate-panel-right relative shrink-0 h-full border-l flex flex-col select-text"
      style={{
        width: `${width}px`,
        borderColor: 'var(--border-color)',
        backgroundColor: 'var(--bg-color)',
      }}
    >
      {/* Left Edge Resize Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={pick('调整概念侧栏宽度', 'Resize concept drawer', '幅を調整')}
        onMouseDown={startResize}
        className="absolute top-0 left-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[var(--accent-color)]/35 transition-colors z-20"
      />
      {drawerInner}
    </aside>
  );
};
