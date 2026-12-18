import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { SPRING_SNAPPY } from '../utils/motionPresets';
import {
  ArrowLeft,
  ArrowRight,
  Article,
  FileText,
  House,
  Plus,
  PushPin,
  SidebarSimple,
  X,
} from '@phosphor-icons/react';
import type { MarkdownDocument } from '../types';
import {
  getConceptDisplayName,
  isSubpageDocument,
} from '../editor/subpages/subpageModel';
import { useI18n } from '../i18n';

export interface DocumentTabBarProps {
  documents: MarkdownDocument[];
  openTabIds: string[];
  pinnedTabIds: string[];
  activeDocId: string;
  isDirty: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isMobile?: boolean;
  onSelectTab: (docId: string) => void;
  onGoHome: () => void;
  onCloseTab: (docId: string) => void;
  onCloseAllTabs: () => void;
  onCloseOtherTabs: (docId: string) => void;
  onCloseTabsToRight: (docId: string) => void;
  onTogglePinTab: (docId: string) => void;
  onReorderTabs: (fromId: string, toId: string) => void;
  onCreateNewDoc: () => void;
  onNavigateBack: () => void;
  onNavigateForward: () => void;
  /** Docks a full-view Concept Card tab back into the Right-Side Drawer and returns focus to the main note */
  onDockConceptToDrawer?: (docId: string) => void;
}

interface TabMenuState {
  x: number;
  y: number;
  docId: string;
  isConcept: boolean;
  isPinned: boolean;
}

export const DocumentTabBar: React.FC<DocumentTabBarProps> = ({
  documents,
  openTabIds,
  pinnedTabIds,
  activeDocId,
  isDirty,
  canGoBack,
  canGoForward,
  isMobile = false,
  onSelectTab,
  onGoHome,
  onCloseTab,
  onCloseAllTabs,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onTogglePinTab,
  onReorderTabs,
  onCreateNewDoc,
  onNavigateBack,
  onNavigateForward,
  onDockConceptToDrawer,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const activeTabRef = useRef<HTMLDivElement | null>(null);
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [tabMenu, setTabMenu] = useState<TabMenuState | null>(null);

  const docById = useMemo(() => {
    const map = new Map<string, MarkdownDocument>();
    for (const d of documents) map.set(d.id, d);
    return map;
  }, [documents]);

  const pinnedSet = useMemo(() => new Set(pinnedTabIds), [pinnedTabIds]);

  const tabDocs = useMemo(() => {
    const out: MarkdownDocument[] = [];
    for (const id of openTabIds) {
      const doc = docById.get(id);
      if (doc) out.push(doc);
    }
    if (out.length === 0 && activeDocId) {
      const active = docById.get(activeDocId);
      if (active) out.push(active);
    }
    return out;
  }, [openTabIds, docById, activeDocId]);

  useEffect(() => {
    activeTabRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });
  }, [activeDocId]);

  useEffect(() => {
    if (!tabMenu) return;
    const close = () => setTabMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTabMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [tabMenu]);

  const isHomeActive = !activeDocId;

  return (
    <div
      className="shrink-0 flex items-center border-b select-none px-2 gap-1.5"
      style={{
        height: 'var(--chrome-tabbar-h, 36px)',
        backgroundColor: 'var(--ui-surface-rail)',
        borderColor: 'var(--ui-border-subtle)',
      }}
      role="tablist"
      aria-label={pick('已打开文档标签栏', 'Open Document Tabs', 'ドキュメントタブ')}
    >
      {/* Home + Back / Forward Navigation History Buttons */}
      <div className="flex items-center gap-0.5 shrink-0 pr-1.5 border-r" style={{ borderColor: 'var(--ui-border-subtle)' }}>
        <button
          type="button"
          onClick={onGoHome}
          title={pick('首页 · 每日概念记忆与工作台', 'Home · Daily Concept Recall', 'ホーム · 毎日の概念復習')}
          aria-label={pick('首页', 'Home', 'ホーム')}
          aria-pressed={isHomeActive}
          className="om-icon-btn h-[26px] px-2 text-[11.5px]"
          style={{
            backgroundColor: isHomeActive ? 'var(--ui-surface-elevated)' : 'transparent',
            color: isHomeActive ? 'var(--ui-ink)' : 'var(--ui-ink-muted)',
            fontWeight: isHomeActive ? 600 : 400,
            boxShadow: isHomeActive ? 'var(--elev-xs)' : undefined,
          }}
        >
          <House size={13} weight={isHomeActive ? 'duotone' : 'regular'} />
          {tabDocs.length === 0 ? (
            <span>{pick('首页', 'Home', 'ホーム')}</span>
          ) : null}
        </button>
        <button
          type="button"
          disabled={!canGoBack}
          onClick={onNavigateBack}
          title={pick('返回上一篇文档 (Alt+[)', 'Navigate Back (Alt+[)', '戻る (Alt+[)')}
          aria-label={pick('返回上一篇', 'Back', '戻る')}
          className="w-[24px] h-[24px] rounded-full flex items-center justify-center transition-colors cursor-pointer hover:bg-[var(--ui-surface-hover)] hover:text-[var(--ui-ink)] disabled:opacity-30 disabled:cursor-default disabled:hover:bg-transparent"
          style={{ color: 'var(--ui-ink-muted)' }}
        >
          <ArrowLeft size={13} weight="bold" />
        </button>
        {!isMobile ? (
          <button
            type="button"
            disabled={!canGoForward}
            onClick={onNavigateForward}
            title={pick('前进到下一篇文档 (Alt+])', 'Navigate Forward (Alt+])', '進む (Alt+])')}
            aria-label={pick('前进', 'Forward', '進む')}
            className="w-[24px] h-[24px] rounded-full flex items-center justify-center transition-colors cursor-pointer hover:bg-[var(--ui-surface-hover)] hover:text-[var(--ui-ink)] disabled:opacity-30 disabled:cursor-default disabled:hover:bg-transparent"
            style={{ color: 'var(--ui-ink-muted)' }}
          >
            <ArrowRight size={13} weight="bold" />
          </button>
        ) : null}
      </div>

      {/* Scrollable Horizontal Tab Strip */}
      {/* Scrollable Tabs Strip with spring layout choreography */}
      <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar h-full py-1">
        <AnimatePresence initial={false} mode="popLayout">
          {tabDocs.map((doc) => {
            const isActive = doc.id === activeDocId;
            const isPinned = pinnedSet.has(doc.id);
            const isConcept = isSubpageDocument(doc);
            const title = getConceptDisplayName(doc.title);
            const isDropTarget = dropTargetId === doc.id && draggedTabId !== doc.id;

            return (
              <motion.div
                key={doc.id}
                layout="position"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.88 }}
                transition={SPRING_SNAPPY}
                className="shrink-0"
              >
                <div
                  ref={isActive ? activeTabRef : null}
                  role="tab"
                  aria-selected={isActive}
                  draggable={!isMobile}
                  onDragStart={(e) => {
                    setDraggedTabId(doc.id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', doc.id);
                  }}
                  onDragOver={(e) => {
                    if (!draggedTabId || draggedTabId === doc.id) return;
                    e.preventDefault();
                    setDropTargetId(doc.id);
                  }}
                  onDragLeave={() => {
                    if (dropTargetId === doc.id) setDropTargetId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const fromId = draggedTabId || e.dataTransfer.getData('text/plain');
                    setDraggedTabId(null);
                    setDropTargetId(null);
                    if (fromId && fromId !== doc.id) {
                      onReorderTabs(fromId, doc.id);
                    }
                  }}
                  onDragEnd={() => {
                    setDraggedTabId(null);
                    setDropTargetId(null);
                  }}
                  onClick={() => onSelectTab(doc.id)}
                  onAuxClick={(e) => {
                    if (e.button === 1 && !isPinned) {
                      e.preventDefault();
                      onCloseTab(doc.id);
                    }
                  }}
                  onContextMenu={(e) => {
                    if (e.shiftKey) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setTabMenu({
                      x: e.clientX,
                      y: e.clientY,
                      docId: doc.id,
                      isConcept,
                      isPinned,
                    });
                  }}
                  title={
                    isConcept
                      ? `${title} · ${pick('概念卡', 'Concept Card', '概念カード')}`
                      : `${doc.folder ? `${doc.folder}/` : ''}${doc.title}`
                  }
                  className="om-doc-tab group relative h-[26px] max-w-[196px] min-w-[82px] px-2.5 rounded-full flex items-center gap-1.5 text-[12px] cursor-pointer shrink-0"
                  style={{
                    backgroundColor: 'transparent',
                    color: isActive ? 'var(--ui-ink)' : 'var(--ui-ink-muted)',
                    fontWeight: isActive ? 550 : 400,
                    boxShadow: isDropTarget ? 'inset 2px 0 0 0 var(--ui-ink)' : undefined,
                  }}
                >
                  {isActive ? (
                    <motion.span
                      layoutId="active-doc-tab-pill"
                      transition={SPRING_SNAPPY}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full pointer-events-none"
                      style={{
                        backgroundColor: 'var(--ui-surface-elevated)',
                        boxShadow: 'var(--elev-xs)',
                      }}
                    />
                  ) : null}

                  {isConcept ? (
                    <Article
                      size={13}
                      weight="duotone"
                      className="shrink-0 relative z-10"
                      style={{ color: isActive ? 'var(--ui-ink)' : 'var(--ui-ink-muted)' }}
                    />
                  ) : (
                    <FileText
                      size={13}
                      weight={isActive ? 'duotone' : 'regular'}
                      className="shrink-0 opacity-80 relative z-10"
                      style={{
                        color: isActive ? 'var(--ui-ink)' : 'var(--ui-ink-muted)',
                      }}
                    />
                  )}

                  <span className="truncate flex-1 min-w-0 relative z-10">{title}</span>

                  {isConcept ? (
                    <span
                      className="hidden sm:inline shrink-0 px-1.5 rounded-full text-[9.5px] font-medium relative z-10"
                      style={{
                        backgroundColor: 'var(--ui-chip-bg)',
                        color: 'var(--ui-chip-fg)',
                      }}
                    >
                      {pick('概念', 'Card', '概念')}
                    </span>
                  ) : null}

                  {isActive && isDirty ? (
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0 group-hover:hidden relative z-10"
                      style={{ backgroundColor: 'var(--ui-ink)' }}
                      aria-label={pick('未保存修改', 'Unsaved changes', '未保存')}
                    />
                  ) : null}

                  {isPinned ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePinTab(doc.id);
                      }}
                      className="w-[16px] h-[16px] rounded-full flex items-center justify-center shrink-0 hover:bg-[var(--ui-surface-hover)] cursor-pointer relative z-10"
                      style={{ color: 'var(--ui-ink)' }}
                      title={pick('取消固定标签页', 'Unpin tab', 'ピン留めを解除')}
                      aria-label={pick('取消固定标签页', 'Unpin tab', 'ピン留めを解除')}
                    >
                      <PushPin size={10.5} weight="fill" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(doc.id);
                      }}
                      className={`w-[16px] h-[16px] rounded-full flex items-center justify-center shrink-0 hover:bg-[var(--ui-surface-hover)] transition-opacity cursor-pointer relative z-10 ${
                        isActive || isMobile
                          ? 'opacity-60 hover:opacity-100'
                          : 'opacity-0 group-hover:opacity-70 hover:!opacity-100'
                      }`}
                      style={{ color: 'var(--ui-ink-muted)' }}
                      title={pick('关闭标签页', 'Close tab', 'タブを閉じる')}
                      aria-label={pick('关闭标签页', 'Close tab', 'タブを閉じる')}
                    >
                      <X size={10.5} weight="bold" />
                    </button>
                  )}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* Quick New Document Tab & Close All Tabs Buttons */}
      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={onCreateNewDoc}
          title={pick('新建文档标签页', 'New document tab', '新規ドキュメント')}
          aria-label={pick('新建文档', 'New document', '新規ドキュメント')}
          className="om-icon-btn w-[24px] h-[24px] shrink-0"
        >
          <Plus size={13} weight="bold" />
        </button>
        {tabDocs.length > 0 ? (
          <button
            type="button"
            onClick={onCloseAllTabs}
            title={pick('关闭全部标签页并返回首页', 'Close all tabs & go Home', 'すべてのタブを閉じてホームへ')}
            aria-label={pick('关闭全部标签页', 'Close all tabs', 'すべてのタブを閉じる')}
            className="om-icon-btn h-[24px] px-2 shrink-0 text-[11px]"
          >
            <X size={11.5} weight="bold" />
            <span className="hidden lg:inline">{pick('全部关闭', 'Close All', '全閉じる')}</span>
          </button>
        ) : null}
      </div>

      {/* Right-Click Tab Context Menu */}
      {tabMenu && typeof document !== 'undefined'
        ? createPortal(
            <div
              onMouseDown={(e) => e.stopPropagation()}
              style={{
                position: 'fixed',
                left: `${Math.min(tabMenu.x, window.innerWidth - 200)}px`,
                top: `${Math.min(tabMenu.y, window.innerHeight - 210)}px`,
                zIndex: 110,
                backgroundColor: 'var(--panel-bg-color)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-color)',
                boxShadow: 'var(--shadow-lg)',
              }}
              className="w-[188px] rounded-lg border py-1 text-[12px] select-none"
              role="menu"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onTogglePinTab(tabMenu.docId);
                  setTabMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--hover-bg)] cursor-pointer"
              >
                <PushPin
                  size={13}
                  weight={tabMenu.isPinned ? 'fill' : 'regular'}
                  style={{ color: tabMenu.isPinned ? 'var(--accent-color)' : undefined }}
                />
                <span>
                  {tabMenu.isPinned
                    ? pick('取消固定标签页', 'Unpin Tab', 'ピン解除')
                    : pick('固定标签页', 'Pin Tab', 'タブを固定')}
                </span>
              </button>

              {tabMenu.isConcept && onDockConceptToDrawer ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onDockConceptToDrawer(tabMenu.docId);
                    setTabMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--hover-bg)] cursor-pointer"
                  style={{ color: 'var(--accent-color)' }}
                >
                  <SidebarSimple size={13} weight="duotone" />
                  <span>
                    {pick('移至右侧分栏编辑', 'Dock to Side Drawer', 'サイドバーで開く')}
                  </span>
                </button>
              ) : null}

              <div
                className="my-1 border-t"
                style={{ borderColor: 'var(--subtle-border-color)' }}
              />

              {!tabMenu.isPinned ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseTab(tabMenu.docId);
                    setTabMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--hover-bg)] cursor-pointer"
                >
                  <X size={13} weight="regular" />
                  <span>{pick('关闭标签页', 'Close Tab', 'タブを閉じる')}</span>
                </button>
              ) : null}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseOtherTabs(tabMenu.docId);
                  setTabMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer pl-7"
              >
                {pick('关闭其他标签页', 'Close Others', '他をすべて閉じる')}
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseTabsToRight(tabMenu.docId);
                  setTabMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer pl-7"
              >
                {pick('关闭右侧标签页', 'Close to the Right', '右側のタブを閉じる')}
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseAllTabs();
                  setTabMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[var(--hover-bg)] cursor-pointer pl-7"
              >
                {pick('关闭全部标签页（回到首页）', 'Close All Tabs (Home)', 'すべて閉じる（ホーム）')}
              </button>
            </div>,
            document.body
          )
        : null}
    </div>
  );
};
