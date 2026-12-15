import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CaretDown,
  CaretRight,
  Check,
  CheckSquare,
  CopySimple,
  FilePlus,
  FileText,
  FolderOpen,
  FolderSimple,
  FolderSimplePlus,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Tag,
  Trash,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import type { MarkdownDocument } from '../types';
import type { ContextMenuTarget } from './ContextMenu';
import { useI18n } from '../i18n';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui';

const DOC_DRAG_MIME = 'application/x-typomark-doc-id';
const DOC_MULTI_DRAG_MIME = 'application/x-typomark-doc-ids';
const AUTO_EXPAND_DELAY_MS = 460;

export interface SidebarProps {
  open: boolean;
  isMobile?: boolean;
  width: number;
  documents: MarkdownDocument[];
  folders?: string[];
  activeDocId: string;
  onClose?: () => void;
  onResizeWidth: (width: number) => void;
  onSelectDoc: (id: string) => void;
  onCreateDoc: (folder?: string) => void;
  onCreateFolder?: (name: string) => void;
  onRenameFolder?: (from: string, to: string) => void;
  onDeleteFolder?: (name: string) => void;
  onImportDocs: () => void;
  onRenameDoc: (id: string, newTitle: string) => void;
  onDuplicateDoc: (id: string) => void;
  onDeleteDoc: (id: string) => void;
  onDeleteDocs?: (docIds: string[]) => void;
  onMoveDocToFolder?: (docId: string, folder: string) => void;
  onMoveDocsToFolder?: (docIds: string[], folder: string) => void;
  clearSelectionSeq?: number;
  onContextMenuTarget?: (
    event: React.MouseEvent,
    target: ContextMenuTarget
  ) => void;
  externalRenameDocId?: string | null;
  onExternalRenameHandled?: () => void;
  externalRenameFolder?: string | null;
  onExternalRenameFolderHandled?: () => void;
}

function formatRelativeTime(timestamp: number, locale: string): string {
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 45) return isZh ? '刚刚' : isJa ? 'たった今' : 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return isZh ? `${diffMin} 分钟前` : isJa ? `${diffMin}分前` : `${diffMin}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return isZh ? `${diffHours} 小时前` : isJa ? `${diffHours}時間前` : `${diffHours}h ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return isZh ? '昨天' : isJa ? '昨日' : 'Yesterday';
  if (diffDays < 7) {
    return isZh ? `${diffDays} 天前` : isJa ? `${diffDays}日前` : `${diffDays}d ago`;
  }
  return new Date(timestamp).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
  });
}

export const Sidebar: React.FC<SidebarProps> = ({
  open,
  isMobile = false,
  width,
  documents,
  folders = [],
  activeDocId,
  onClose,
  onResizeWidth,
  onSelectDoc,
  onCreateDoc,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onImportDocs,
  onRenameDoc,
  onDuplicateDoc,
  onDeleteDoc,
  onDeleteDocs,
  onMoveDocToFolder,
  onMoveDocsToFolder,
  clearSelectionSeq,
  onContextMenuTarget,
  externalRenameDocId,
  onExternalRenameHandled,
  externalRenameFolder,
  onExternalRenameFolderHandled,
}) => {
  const { locale, t } = useI18n();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderDraft, setNewFolderDraft] = useState('');
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [folderRenameDraft, setFolderRenameDraft] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Multi-select & drag-and-drop file movement state
  const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(() => new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const [draggingDocIds, setDraggingDocIds] = useState<string[]>([]);
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const autoExpandRef = useRef<{
    folder: string;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  const renameInputRef = useRef<HTMLInputElement>(null);

  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const dropHereLabel = pick('松开移入', 'Drop to move here', 'ここに移動');

  const emptyFolderLabel = pick(
    '空文件夹 · 可拖入文档',
    'Empty folder',
    '空のフォルダ'
  );

  const clearSelection = useCallback(() => {
    setSelectedDocIds((prev) => (prev.size > 0 ? new Set() : prev));
    setSelectionMode(false);
  }, []);

  const clearAutoExpandTimer = useCallback(() => {
    if (autoExpandRef.current) {
      clearTimeout(autoExpandRef.current.timer);
      autoExpandRef.current = null;
    }
  }, []);

  const clearDragState = useCallback(() => {
    clearAutoExpandTimer();
    setDraggingDocIds([]);
    setDragOverFolder(null);
  }, [clearAutoExpandTimer]);

  useEffect(() => {
    return () => clearAutoExpandTimer();
  }, [clearAutoExpandTimer]);

  // Prune deleted / missing documents from selection
  useEffect(() => {
    const validIds = new Set(documents.map((d) => d.id));
    setSelectedDocIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [documents]);

  // Allow external actions (e.g., ContextMenu "Clear Selection") to reset selection
  useEffect(() => {
    if (clearSelectionSeq && clearSelectionSeq > 0) {
      clearSelection();
    }
  }, [clearSelectionSeq, clearSelection]);

  // Escape clears file multi-selection when focus is not inside editor/inputs
  useEffect(() => {
    if (selectedDocIds.size === 0 && !selectionMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || renamingId || renamingFolder || creatingFolder) return;
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        (active.closest('.cm-editor') ||
          active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA')
      ) {
        return;
      }
      clearSelection();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedDocIds.size, selectionMode, renamingId, renamingFolder, creatingFolder, clearSelection]);

  // Allow global context menu to trigger inline document rename seamlessly
  useEffect(() => {
    if (!externalRenameDocId) return;
    const targetDoc = documents.find((d) => d.id === externalRenameDocId);
    if (targetDoc) {
      setCollapsedFolders((prev) =>
        prev[targetDoc.folder] ? { ...prev, [targetDoc.folder]: false } : prev
      );
      setRenameDraft(targetDoc.title);
      setRenamingId(targetDoc.id);
    }
    onExternalRenameHandled?.();
  }, [externalRenameDocId, documents, onExternalRenameHandled]);

  // Allow global context menu to trigger inline folder rename seamlessly
  useEffect(() => {
    if (!externalRenameFolder) return;
    setFolderRenameDraft(externalRenameFolder);
    setRenamingFolder(externalRenameFolder);
    onExternalRenameFolderHandled?.();
  }, [externalRenameFolder, onExternalRenameFolderHandled]);

  useEffect(() => {
    if (renamingId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renamingId]);

  useEffect(() => {
    if (!isDragging) return;
    const handleMouseMove = (event: MouseEvent) => {
      const clamped = Math.min(460, Math.max(180, event.clientX));
      onResizeWidth(clamped);
    };
    const handleMouseUp = () => {
      setIsDragging(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDragging, onResizeWidth]);

  const tagCounts = useMemo(() => {
    const map = new Map<string, { tag: string; count: number }>();
    for (const doc of documents) {
      for (const raw of doc.tags ?? []) {
        const key = raw.toLowerCase();
        const prev = map.get(key);
        if (prev) prev.count += 1;
        else map.set(key, { tag: raw, count: 1 });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.tag.localeCompare(b.tag)
    );
  }, [documents]);

  const groupedDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = documents.filter((doc) => {
      if (
        activeTagFilter &&
        !(doc.tags ?? []).some((tg) => tg.toLowerCase() === activeTagFilter.toLowerCase())
      ) {
        return false;
      }
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.folder.toLowerCase().includes(q) ||
        (doc.tags ?? []).some((tg) => tg.toLowerCase().includes(q))
      );
    });

    const groups = new Map<string, MarkdownDocument[]>();
    // Include explicitly created empty folders when not filtering by search/tag
    if (!q && !activeTagFilter) {
      for (const folder of folders) {
        const clean = folder.trim();
        if (clean && !groups.has(clean)) {
          groups.set(clean, []);
        }
      }
    }

    for (const doc of filtered) {
      const folderName = doc.folder || 'Notes';
      const existing = groups.get(folderName);
      if (existing) {
        existing.push(doc);
      } else {
        groups.set(folderName, [doc]);
      }
    }

    return Array.from(groups.entries()).sort(([a], [b]) => {
      if (a === 'Guides') return -1;
      if (b === 'Guides') return 1;
      return a.localeCompare(b);
    });
  }, [documents, folders, searchQuery, activeTagFilter]);

  const visibleDocIds = useMemo(() => {
    const ids: string[] = [];
    for (const [folder, docs] of groupedDocs) {
      if (collapsedFolders[folder]) continue;
      for (const d of docs) ids.push(d.id);
    }
    return ids;
  }, [groupedDocs, collapsedFolders]);

  const allFilteredDocIds = useMemo(
    () => groupedDocs.flatMap(([, docs]) => docs.map((d) => d.id)),
    [groupedDocs]
  );

  const allTargetFolders = useMemo(() => {
    const set = new Set<string>(['Notes']);
    for (const f of folders) {
      const clean = f.trim();
      if (clean) set.add(clean);
    }
    for (const d of documents) {
      if (d.folder?.trim()) set.add(d.folder.trim());
    }
    return Array.from(set).sort((a, b) => {
      if (a === 'Guides') return -1;
      if (b === 'Guides') return 1;
      return a.localeCompare(b);
    });
  }, [folders, documents]);

  const draggingDocIdSet = useMemo(() => new Set(draggingDocIds), [draggingDocIds]);

  const draggingDocs = useMemo(() => {
    if (draggingDocIds.length === 0) return [];
    return documents.filter((d) => draggingDocIdSet.has(d.id));
  }, [draggingDocIds.length, draggingDocIdSet, documents]);

  const hasMultiSelection = selectedDocIds.size > 0;
  const showSelectionCheckboxes = hasMultiSelection || selectionMode;

  if (!open && !isMobile) {
    return null;
  }

  const applyRangeSelect = (targetId: string, additive: boolean) => {
    const orderedIds = visibleDocIds.includes(targetId)
      ? visibleDocIds
      : allFilteredDocIds;
    const anchor = selectionAnchorId ?? (orderedIds.includes(activeDocId) ? activeDocId : targetId);
    const startIdx = orderedIds.indexOf(anchor);
    const endIdx = orderedIds.indexOf(targetId);
    if (startIdx === -1 || endIdx === -1) {
      setSelectedDocIds((prev) => {
        const next = additive ? new Set(prev) : new Set<string>();
        next.add(targetId);
        return next;
      });
      setSelectionAnchorId(targetId);
      return;
    }
    const lo = Math.min(startIdx, endIdx);
    const hi = Math.max(startIdx, endIdx);
    const rangeSlice = orderedIds.slice(lo, hi + 1);
    setSelectedDocIds((prev) => {
      const next = additive ? new Set(prev) : new Set<string>();
      for (const id of rangeSlice) next.add(id);
      return next;
    });
    if (!selectionAnchorId) {
      setSelectionAnchorId(anchor);
    }
  };

  const toggleDocSelection = (
    docId: string,
    opts?: { shiftKey?: boolean; seedActive?: boolean }
  ) => {
    if (opts?.shiftKey) {
      applyRangeSelect(docId, true);
      return;
    }
    setSelectedDocIds((prev) => {
      const next = new Set(prev);
      if (
        opts?.seedActive &&
        prev.size === 0 &&
        activeDocId &&
        activeDocId !== docId &&
        visibleDocIds.includes(activeDocId)
      ) {
        next.add(activeDocId);
      }
      if (next.has(docId)) {
        next.delete(docId);
      } else {
        next.add(docId);
      }
      return next;
    });
    setSelectionAnchorId(docId);
  };

  const handleBatchMove = (ids: string[], folder: string) => {
    const validSet = new Set(documents.map((d) => d.id));
    const uniqueIds = Array.from(new Set(ids)).filter((id) => validSet.has(id));
    const movableIds = uniqueIds.filter((id) => {
      const d = documents.find((item) => item.id === id);
      return !d || d.folder !== folder;
    });
    if (movableIds.length === 0) return;

    if (onMoveDocsToFolder) {
      onMoveDocsToFolder(movableIds, folder);
    } else if (onMoveDocToFolder) {
      for (const id of movableIds) {
        onMoveDocToFolder(id, folder);
      }
    }
    setCollapsedFolders((prev) =>
      prev[folder] ? { ...prev, [folder]: false } : prev
    );
    clearSelection();
  };

  const handleBatchDelete = (ids: string[]) => {
    const validSet = new Set(documents.map((d) => d.id));
    const uniqueIds = Array.from(new Set(ids)).filter((id) => validSet.has(id));
    if (uniqueIds.length === 0) return;

    if (onDeleteDocs) {
      onDeleteDocs(uniqueIds);
    } else {
      for (const id of uniqueIds) {
        onDeleteDoc(id);
      }
    }
    clearSelection();
  };

  const toggleFolder = (folder: string) => {
    setCollapsedFolders((prev) => ({
      ...prev,
      [folder]: !prev[folder],
    }));
  };

  const commitRename = (id: string) => {
    if (renameDraft.trim()) {
      onRenameDoc(id, renameDraft.trim());
    }
    setRenamingId(null);
  };

  const isDocDragEvent = (e: React.DragEvent): boolean => {
    if (draggingDocIds.length > 0) return true;
    const types = Array.from(e.dataTransfer?.types ?? []);
    return types.includes(DOC_MULTI_DRAG_MIME) || types.includes(DOC_DRAG_MIME);
  };

  const handleFolderDragOver = (e: React.DragEvent, folder: string) => {
    if (!isDocDragEvent(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';

    const hasMovableDoc =
      draggingDocs.length === 0 || draggingDocs.some((d) => d.folder !== folder);
    if (hasMovableDoc && dragOverFolder !== folder) {
      setDragOverFolder(folder);
    } else if (!hasMovableDoc && dragOverFolder === folder) {
      setDragOverFolder(null);
    }

    // Auto-expand collapsed folder after hovering >450ms while dragging
    if (collapsedFolders[folder]) {
      if (autoExpandRef.current?.folder !== folder) {
        clearAutoExpandTimer();
        autoExpandRef.current = {
          folder,
          timer: setTimeout(() => {
            setCollapsedFolders((prev) => ({
              ...prev,
              [folder]: false,
            }));
            autoExpandRef.current = null;
          }, AUTO_EXPAND_DELAY_MS),
        };
      }
    } else if (autoExpandRef.current?.folder === folder) {
      clearAutoExpandTimer();
    }
  };

  const handleFolderDragLeave = (e: React.DragEvent, folder: string) => {
    if (!isDocDragEvent(e)) return;
    const related = e.relatedTarget as Node | null;
    if (related && e.currentTarget.contains(related)) {
      return;
    }
    if (dragOverFolder === folder) {
      setDragOverFolder(null);
    }
    if (autoExpandRef.current?.folder === folder) {
      clearAutoExpandTimer();
    }
  };

  const handleFolderDrop = (e: React.DragEvent, folder: string) => {
    if (!isDocDragEvent(e)) return;
    e.preventDefault();
    e.stopPropagation();

    let droppedIds: string[] = [];
    const multiRaw = e.dataTransfer.getData(DOC_MULTI_DRAG_MIME);
    if (multiRaw) {
      try {
        const parsed = JSON.parse(multiRaw);
        if (Array.isArray(parsed)) {
          droppedIds = parsed.filter((v): v is string => typeof v === 'string' && v.length > 0);
        }
      } catch {
        // Fallback below
      }
    }
    if (droppedIds.length === 0 && draggingDocIds.length > 0) {
      droppedIds = [...draggingDocIds];
    }
    if (droppedIds.length === 0) {
      const single =
        e.dataTransfer.getData(DOC_DRAG_MIME) ||
        e.dataTransfer.getData('text/plain');
      if (single) droppedIds = [single];
    }

    clearDragState();

    if (droppedIds.length === 0) return;
    handleBatchMove(droppedIds, folder);
  };

  const asideNode = (
    <aside
      className={
        isMobile
          ? 'typomark-sidebar w-full h-full flex flex-col relative select-none'
          : 'typomark-sidebar shrink-0 h-full flex flex-col border-r relative select-none'
      }
      style={{
        width: isMobile ? undefined : `${width}px`,
        backgroundColor: 'var(--side-bar-bg-color)',
        borderColor: 'var(--border-color)',
        color: 'var(--text-color)',
      }}
      aria-label={pick('工作区侧边栏', 'Workspace sidebar', 'ワークスペースサイドバー')}
    >
      {/* Dedicated Workspace Files Header (Outline now lives inside the document canvas!) */}
      <div
        className="flex items-center justify-between border-b shrink-0 px-3 py-2"
        style={{ borderColor: 'var(--subtle-border-color)' }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <FolderSimple
            size={15}
            weight="duotone"
            style={{ color: 'var(--accent-color)' }}
            className="shrink-0"
          />
          <span
            className="text-[12.5px] font-semibold truncate"
            style={{ color: 'var(--heading-color)' }}
          >
            {t('sidebar.files')}
          </span>
          <span
            className="text-[10.5px] px-1.5 py-0.2 rounded-full tabular-nums"
            style={{
              backgroundColor: 'var(--hover-bg)',
              color: 'var(--muted-text-color)',
            }}
          >
            {documents.length}
          </span>
        </div>

        {isMobile && onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 active:bg-[var(--hover-bg)]"
            style={{ color: 'var(--muted-text-color)' }}
            aria-label={pick('关闭侧边栏', 'Close sidebar', 'サイドバーを閉じる')}
          >
            <X size={16} weight="regular" />
          </button>
        ) : null}
      </div>

      {/* Workspace Files Body */}
      <div className="flex-1 flex flex-col min-h-0">
          {/* Search + New / Import Controls */}
          <div
            className="p-2 space-y-2 border-b shrink-0"
            style={{ borderColor: 'var(--subtle-border-color)' }}
          >
            <div
              className="flex items-center gap-1.5 px-2 py-1 rounded border"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--border-color)',
              }}
            >
              <MagnifyingGlass
                size={14}
                weight="regular"
                className="shrink-0"
                style={{ color: 'var(--muted-text-color)' }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('sidebar.searchFiles')}
                className="w-full bg-transparent text-[16px] md:text-[12px] outline-none placeholder:opacity-60"
                style={{ color: 'var(--text-color)' }}
                aria-label={t('sidebar.searchFiles')}
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="p-0.5 rounded hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
                  style={{ color: 'var(--muted-text-color)' }}
                  aria-label={pick('清除搜索', 'Clear search', '検索をクリア')}
                >
                  <X size={12} weight="regular" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onCreateDoc()}
                className="flex-1 px-2 py-1.5 md:py-1 rounded text-[11.5px] font-medium flex items-center justify-center gap-1 border transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
                style={{
                  borderColor: 'var(--border-color)',
                  color: 'var(--heading-color)',
                  backgroundColor: 'var(--bg-color)',
                }}
                title={t('menu.newDoc')}
              >
                <FilePlus
                  size={14}
                  weight="duotone"
                  style={{ color: 'var(--accent-color)' }}
                />
                <span>{pick('新建', 'New', '新規')}</span>
              </button>
              {onCreateFolder ? (
                <button
                  type="button"
                  onClick={() => setCreatingFolder((v) => !v)}
                  className="px-2 py-1.5 md:py-1 rounded text-[11.5px] font-medium flex items-center justify-center gap-1 border transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
                  style={{
                    borderColor: creatingFolder ? 'var(--accent-color)' : 'var(--border-color)',
                    color: creatingFolder ? 'var(--accent-color)' : 'var(--text-color)',
                    backgroundColor: 'var(--bg-color)',
                  }}
                  title={pick('新建文件夹', 'New Folder', '新規フォルダ')}
                  aria-label={pick('新建文件夹', 'New Folder', '新規フォルダ')}
                >
                  <FolderSimplePlus size={15} weight="regular" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={onImportDocs}
                className="flex-1 px-2 py-1.5 md:py-1 rounded text-[11.5px] font-medium flex items-center justify-center gap-1 border transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
                style={{
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-color)',
                  backgroundColor: 'var(--bg-color)',
                }}
                title={t('sidebar.import')}
              >
                <UploadSimple
                  size={14}
                  weight="regular"
                  style={{ color: 'var(--muted-text-color)' }}
                />
                <span>{pick('导入', 'Import', 'インポート')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (showSelectionCheckboxes) {
                    clearSelection();
                  } else {
                    setSelectionMode(true);
                  }
                }}
                className="px-2 py-1.5 md:py-1 rounded text-[11.5px] font-medium flex items-center justify-center border transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
                style={{
                  borderColor: showSelectionCheckboxes
                    ? 'var(--accent-color)'
                    : 'var(--border-color)',
                  color: showSelectionCheckboxes
                    ? 'var(--accent-color)'
                    : 'var(--muted-text-color)',
                  backgroundColor: showSelectionCheckboxes
                    ? 'var(--active-item-bg)'
                    : 'var(--bg-color)',
                }}
                title={pick(
                  '批量选择文件 (也支持 ⌘/Ctrl 点击、Shift 范围选择)',
                  'Multi-select files (also Cmd/Ctrl-click or Shift-click)',
                  '複数選択 (⌘/Ctrl・Shift クリック対応)'
                )}
                aria-label={pick('批量选择', 'Multi-select', '複数選択')}
                aria-pressed={showSelectionCheckboxes}
              >
                <CheckSquare
                  size={15}
                  weight={showSelectionCheckboxes ? 'fill' : 'regular'}
                />
              </button>
            </div>

            {/* Inline Create Folder Bar */}
            {creatingFolder && onCreateFolder ? (
              <form
                className="flex items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = newFolderDraft.trim();
                  if (name) {
                    onCreateFolder(name);
                  }
                  setNewFolderDraft('');
                  setCreatingFolder(false);
                }}
              >
                <input
                  type="text"
                  autoFocus
                  value={newFolderDraft}
                  onChange={(e) => setNewFolderDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Escape') {
                      setNewFolderDraft('');
                      setCreatingFolder(false);
                    }
                  }}
                  placeholder={pick(
                    '文件夹名称 (如 Work/AI)…',
                    'Folder name (e.g. Work/AI)…',
                    'フォルダ名 (例: Work/AI)…'
                  )}
                  aria-label={pick('新建文件夹名称', 'New folder name', '新規フォルダ名')}
                  className="flex-1 min-w-0 px-2 py-1 rounded border outline-none text-[16px] md:text-[12px]"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: 'var(--accent-color)',
                    color: 'var(--text-color)',
                  }}
                />
                <button
                  type="submit"
                  className="px-2 py-1 rounded text-[11.5px] font-medium cursor-pointer shrink-0"
                  style={{
                    backgroundColor: 'var(--accent-color)',
                    color: 'var(--accent-fg, #ffffff)',
                  }}
                >
                  {pick('确定', 'OK', '作成')}
                </button>
              </form>
            ) : null}

            {/* Interactive Tag Filter Pills */}
            {tagCounts.length > 0 ? (
              <div className="flex items-center flex-wrap gap-1 pt-0.5">
                {tagCounts.map(({ tag, count }) => {
                  const active =
                    activeTagFilter?.toLowerCase() === tag.toLowerCase();
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() =>
                        setActiveTagFilter(active ? null : tag)
                      }
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10.5px] font-medium border transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active
                          ? 'var(--accent-color)'
                          : 'var(--bg-color)',
                        borderColor: active
                          ? 'var(--accent-color)'
                          : 'var(--subtle-border-color)',
                        color: active
                          ? 'var(--accent-fg, #ffffff)'
                          : 'var(--muted-text-color)',
                      }}
                    >
                      <Tag size={10} weight="regular" className="opacity-75" />
                      <span>{tag}</span>
                      <span className="opacity-70 ml-0.5">{count}</span>
                    </button>
                  );
                })}
                {activeTagFilter ? (
                  <button
                    type="button"
                    onClick={() => setActiveTagFilter(null)}
                    className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10.5px] cursor-pointer hover:bg-[var(--hover-bg)]"
                    style={{ color: 'var(--muted-text-color)' }}
                    title={pick('清除标签筛选', 'Clear tag filter', 'タグフィルターを解除')}
                    aria-label={pick('清除标签筛选', 'Clear tag filter', 'タグフィルターを解除')}
                  >
                    <X size={11} weight="regular" />
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Compact Batch Selection Action Bar */}
          {showSelectionCheckboxes ? (
            <div
              className="px-2 py-1.5 border-b flex flex-col gap-1.5 shrink-0"
              style={{
                borderColor: 'var(--subtle-border-color)',
                backgroundColor: 'var(--active-item-bg)',
              }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="text-[11.5px] font-semibold truncate"
                    style={{ color: 'var(--accent-color)' }}
                  >
                    {isZh
                      ? `已选 ${selectedDocIds.size} 项`
                      : isJa
                        ? `${selectedDocIds.size} 件選択中`
                        : `${selectedDocIds.size} selected`}
                  </span>
                  {allFilteredDocIds.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedDocIds.size >= allFilteredDocIds.length) {
                          setSelectedDocIds(new Set());
                        } else {
                          setSelectedDocIds(new Set(allFilteredDocIds));
                        }
                      }}
                      className="text-[10.5px] px-1.5 py-0.5 rounded hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      {selectedDocIds.size >= allFilteredDocIds.length
                        ? isZh
                          ? '清空'
                          : isJa
                            ? '解除'
                            : 'None'
                        : isZh
                          ? '全选'
                          : isJa
                            ? '全選択'
                            : 'All'}
                    </button>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="p-0.5 rounded hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
                  style={{ color: 'var(--muted-text-color)' }}
                  title={pick('退出多选 (Esc)', 'Exit selection (Esc)', '選択を終了 (Esc)')}
                  aria-label={pick('退出多选', 'Exit selection', '選択を終了')}
                >
                  <X size={13} weight="regular" />
                </button>
              </div>

              {selectedDocIds.size > 0 ? (
                <div className="flex items-center gap-1.5">
                  <Select
                    value=""
                    onValueChange={(target) => {
                      if (target) {
                        handleBatchMove(Array.from(selectedDocIds), target);
                      }
                    }}
                  >
                    <SelectTrigger
                      className="h-7 flex-1 min-w-0 px-2 text-[11px]"
                      aria-label={pick(
                        '批量移动到文件夹',
                        'Move selected files to folder',
                        '選択したファイルをフォルダへ移動'
                      )}
                    >
                      <SelectValue
                        placeholder={pick('移动到文件夹…', 'Move to folder…', 'フォルダへ移動…')}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {allTargetFolders.filter(Boolean).map((folderName) => (
                        <SelectItem key={folderName} value={folderName} className="text-[12px]">
                          {folderName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <button
                    type="button"
                    onClick={() => handleBatchDelete(Array.from(selectedDocIds))}
                    className="px-2 py-1 rounded border text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors hover:opacity-90 shrink-0"
                    style={{
                      borderColor: 'color-mix(in srgb, var(--danger-color, #dc2626) 35%, transparent)',
                      backgroundColor: 'color-mix(in srgb, var(--danger-color, #dc2626) 12%, transparent)',
                      color: 'var(--danger-color, #dc2626)',
                    }}
                    title={pick(
                      `批量删除已选的 ${selectedDocIds.size} 个文件`,
                      `Delete ${selectedDocIds.size} selected file(s)`,
                      `選択した ${selectedDocIds.size} 件のファイルを削除`
                    )}
                  >
                    <Trash size={12} weight="regular" />
                    <span>{t('sidebar.delete')}</span>
                  </button>
                </div>
              ) : (
                <div
                  className="text-[10.5px]"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  {isZh
                    ? '点击文件勾选，支持拖拽批量移动或批量删除'
                    : isJa
                      ? 'ファイルを選択して一括移動・削除できます'
                      : 'Click files to select, then drag to a folder or delete'}
                </div>
              )}
            </div>
          ) : null}

          {/* Grouped Folder List */}
          <div className="flex-1 overflow-y-auto py-2 px-1.5 space-y-2">
            {groupedDocs.length === 0 ? (
              <div
                className="px-3 py-6 text-center text-[12px]"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {t('sidebar.noMatchingFiles')}
              </div>
            ) : (
              groupedDocs.map(([folder, docs]) => {
                const isCollapsed = !!collapsedFolders[folder];
                const isRenamingThisFolder = renamingFolder === folder;
                const isDropTarget = dragOverFolder === folder;

                return (
                  <div
                    key={folder}
                    onDragOver={(e) => handleFolderDragOver(e, folder)}
                    onDragLeave={(e) => handleFolderDragLeave(e, folder)}
                    onDrop={(e) => handleFolderDrop(e, folder)}
                    className="rounded-lg transition-all duration-150"
                    style={{
                      backgroundColor: isDropTarget
                        ? 'var(--active-item-bg)'
                        : undefined,
                      boxShadow: isDropTarget
                        ? 'inset 0 0 0 1.5px var(--accent-color)'
                        : undefined,
                      padding: isDropTarget ? '2px' : undefined,
                    }}
                  >
                    <div
                      onContextMenu={(e) => {
                        if (!onContextMenuTarget) return;
                        e.preventDefault();
                        e.stopPropagation();
                        onContextMenuTarget(e, {
                          kind: 'folder',
                          folderName: folder,
                        });
                      }}
                      className="group/folder flex items-center gap-1 px-1.5 py-1 rounded hover:bg-[var(--hover-bg)]"
                    >
                      {isRenamingThisFolder && onRenameFolder ? (
                        <input
                          type="text"
                          autoFocus
                          value={folderRenameDraft}
                          aria-label={pick(
                            `重命名文件夹 ${folder}`,
                            `Rename folder ${folder}`,
                            `フォルダ「${folder}」の名前を変更`
                          )}
                          onChange={(e) => setFolderRenameDraft(e.target.value)}
                          onBlur={() => {
                            const next = folderRenameDraft.trim();
                            if (next && next !== folder) onRenameFolder(folder, next);
                            setRenamingFolder(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const next = folderRenameDraft.trim();
                              if (next && next !== folder) onRenameFolder(folder, next);
                              setRenamingFolder(null);
                            } else if (e.key === 'Escape') {
                              setRenamingFolder(null);
                            }
                          }}
                          className="flex-1 min-w-0 px-1.5 py-0.5 rounded border outline-none text-[16px] md:text-[11.5px]"
                          style={{
                            backgroundColor: 'var(--bg-color)',
                            borderColor: 'var(--accent-color)',
                            color: 'var(--text-color)',
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          aria-expanded={!isCollapsed}
                          onClick={() => toggleFolder(folder)}
                          className="flex-1 min-w-0 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider cursor-pointer text-left"
                          style={{
                            color: isDropTarget
                              ? 'var(--accent-color)'
                              : 'var(--muted-text-color)',
                          }}
                        >
                          {isCollapsed ? (
                            <CaretRight size={12} weight="regular" className="shrink-0" />
                          ) : (
                            <CaretDown size={12} weight="regular" className="shrink-0" />
                          )}
                          {isCollapsed ? (
                            <FolderSimple
                              size={15}
                              weight="duotone"
                              className="shrink-0"
                              style={{
                                color: isDropTarget
                                  ? 'var(--accent-color)'
                                  : undefined,
                              }}
                            />
                          ) : (
                            <FolderOpen
                              size={15}
                              weight="duotone"
                              className="shrink-0"
                              style={{
                                color: isDropTarget
                                  ? 'var(--accent-color)'
                                  : undefined,
                              }}
                            />
                          )}
                          <span className="truncate">{folder}</span>
                          <span className="text-[10px] opacity-65 ml-1">{docs.length}</span>
                        </button>
                      )}

                      {isDropTarget ? (
                        <span
                          className="px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0"
                          style={{
                            backgroundColor: 'var(--accent-color)',
                            color: 'var(--accent-fg, #ffffff)',
                          }}
                        >
                          {draggingDocIds.length > 1
                            ? `${dropHereLabel} (${draggingDocIds.length})`
                            : dropHereLabel}
                        </span>
                      ) : !isRenamingThisFolder ? (
                        <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover/folder:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onCreateDoc(folder);
                              if (isMobile) onClose?.();
                            }}
                            title={pick(
                              `在 ${folder} 中新建文档`,
                              `New document in ${folder}`,
                              `${folder} に新規ドキュメントを作成`
                            )}
                            aria-label={pick(
                              `在 ${folder} 中新建文档`,
                              `New document in ${folder}`,
                              `${folder} に新規ドキュメントを作成`
                            )}
                            className="p-1 md:p-0.5 rounded hover:bg-[var(--active-item-bg)] cursor-pointer"
                            style={{ color: 'var(--muted-text-color)' }}
                          >
                            <Plus size={12} weight="regular" />
                          </button>
                          {onRenameFolder ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFolderRenameDraft(folder);
                                setRenamingFolder(folder);
                              }}
                              title={pick(
                                `重命名文件夹 ${folder}`,
                                `Rename folder ${folder}`,
                                `フォルダ「${folder}」の名前を変更`
                              )}
                              aria-label={pick(
                                `重命名文件夹 ${folder}`,
                                `Rename folder ${folder}`,
                                `フォルダ「${folder}」の名前を変更`
                              )}
                              className="p-1 md:p-0.5 rounded hover:bg-[var(--active-item-bg)] cursor-pointer"
                              style={{ color: 'var(--muted-text-color)' }}
                            >
                              <PencilSimple size={12} weight="regular" />
                            </button>
                          ) : null}
                          {onDeleteFolder && folder !== 'Notes' ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteFolder(folder);
                              }}
                              title={pick(
                                `删除文件夹 ${folder}（文档将移至 Notes）`,
                                `Delete folder ${folder} (moves docs to Notes)`,
                                `フォルダ「${folder}」を削除（文書は Notes へ移動）`
                              )}
                              aria-label={pick(
                                `删除文件夹 ${folder}`,
                                `Delete folder ${folder}`,
                                `フォルダ「${folder}」を削除`
                              )}
                              className="p-1 md:p-0.5 rounded hover:bg-[var(--active-item-bg)] cursor-pointer"
                              style={{ color: 'var(--muted-text-color)' }}
                            >
                              <Trash size={12} weight="regular" />
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    {!isCollapsed && (
                      <div className="mt-0.5 space-y-0.5">
                        {docs.length === 0 ? (
                          <div
                            className="mx-1.5 my-1 px-2.5 py-2 rounded-md border border-dashed text-[11px] text-center transition-colors"
                            style={{
                              borderColor: isDropTarget
                                ? 'var(--accent-color)'
                                : 'var(--subtle-border-color)',
                              color: isDropTarget
                                ? 'var(--accent-color)'
                                : 'var(--muted-text-color)',
                              backgroundColor: isDropTarget
                                ? 'color-mix(in srgb, var(--active-item-bg) 75%, transparent)'
                                : 'transparent',
                            }}
                          >
                            {isDropTarget ? dropHereLabel : emptyFolderLabel}
                          </div>
                        ) : (
                          docs.map((doc) => {
                            const isActive = doc.id === activeDocId;
                            const isSelected = selectedDocIds.has(doc.id);
                            const isRenaming = renamingId === doc.id;
                            const isBeingDragged = draggingDocIdSet.has(doc.id);

                            return (
                              <div
                                key={doc.id}
                                role="button"
                                tabIndex={isRenaming ? -1 : 0}
                                aria-current={isActive ? 'page' : undefined}
                                draggable={!isRenaming}
                                onKeyDown={(e) => {
                                  if (isRenaming || e.nativeEvent?.isComposing || e.keyCode === 229) {
                                    return;
                                  }
                                  if (e.target !== e.currentTarget) return;
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    if (selectionMode) {
                                      toggleDocSelection(doc.id);
                                      return;
                                    }
                                    if (hasMultiSelection) {
                                      clearSelection();
                                    }
                                    setSelectionAnchorId(doc.id);
                                    onSelectDoc(doc.id);
                                    if (isMobile) onClose?.();
                                  }
                                }}
                                onDragStart={(e) => {
                                  if (isRenaming) {
                                    e.preventDefault();
                                    return;
                                  }
                                  e.stopPropagation();
                                  const idsToDrag =
                                    selectedDocIds.size > 1 && selectedDocIds.has(doc.id)
                                      ? Array.from(selectedDocIds)
                                      : [doc.id];
                                  e.dataTransfer.setData(
                                    DOC_MULTI_DRAG_MIME,
                                    JSON.stringify(idsToDrag)
                                  );
                                  e.dataTransfer.setData(DOC_DRAG_MIME, idsToDrag[0]);
                                  e.dataTransfer.setData('text/plain', idsToDrag.join('\n'));
                                  e.dataTransfer.effectAllowed = 'move';
                                  setDraggingDocIds(idsToDrag);

                                  // Custom compact multi-file drag ghost badge
                                  if (idsToDrag.length > 1 && typeof document !== 'undefined') {
                                    const badge = document.createElement('div');
                                    badge.textContent = isZh
                                      ? `移动 ${idsToDrag.length} 个文件`
                                      : isJa
                                        ? `${idsToDrag.length} 件のファイルを移動`
                                        : `Move ${idsToDrag.length} files`;
                                    badge.style.cssText =
                                      'position:fixed;top:-1000px;left:-1000px;padding:4px 10px;border-radius:9999px;font-size:12px;font-weight:600;color:#fff;background:#2563eb;box-shadow:0 4px 12px rgba(0,0,0,0.2);pointer-events:none;white-space:nowrap;z-index:9999;';
                                    document.body.appendChild(badge);
                                    e.dataTransfer.setDragImage(badge, 16, 14);
                                    requestAnimationFrame(() => badge.remove());
                                  }
                                }}
                                onDragEnd={() => {
                                  clearDragState();
                                }}
                                onContextMenu={(e) => {
                                  if (!onContextMenuTarget) return;
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (selectedDocIds.size > 1 && selectedDocIds.has(doc.id)) {
                                    onContextMenuTarget(e, {
                                      kind: 'files-batch',
                                      docIds: Array.from(selectedDocIds),
                                    });
                                    return;
                                  }
                                  onContextMenuTarget(e, {
                                    kind: 'file',
                                    docId: doc.id,
                                    docTitle: doc.title,
                                    docFolder: doc.folder,
                                  });
                                }}
                                onClick={(e) => {
                                  if (isRenaming) return;
                                  if (e.shiftKey) {
                                    e.preventDefault();
                                    applyRangeSelect(doc.id, e.metaKey || e.ctrlKey);
                                    return;
                                  }
                                  if (e.metaKey || e.ctrlKey) {
                                    e.preventDefault();
                                    toggleDocSelection(doc.id, { seedActive: true });
                                    return;
                                  }
                                  if (selectionMode) {
                                    e.preventDefault();
                                    toggleDocSelection(doc.id);
                                    return;
                                  }
                                  if (hasMultiSelection) {
                                    clearSelection();
                                  }
                                  setSelectionAnchorId(doc.id);
                                  onSelectDoc(doc.id);
                                  if (isMobile) onClose?.();
                                }}
                                title={`${doc.title} · ${formatRelativeTime(doc.updatedAt, locale)}${
                                  doc.tags && doc.tags.length > 0
                                    ? ` · ${doc.tags.map((tg) => `#${tg}`).join(' ')}`
                                    : ''
                                }`}
                                className={`group relative flex items-center gap-1.5 pl-4 pr-1.5 py-2 md:py-[5px] rounded-md transition-all cursor-pointer hover:bg-[var(--hover-bg)] ${
                                  isBeingDragged ? 'opacity-45 scale-[0.98]' : ''
                                }`}
                                style={{
                                  backgroundColor: isSelected
                                    ? 'color-mix(in srgb, var(--accent-color) 14%, var(--active-item-bg))'
                                    : isActive
                                      ? 'var(--active-item-bg)'
                                      : undefined,
                                  borderLeft: isSelected
                                    ? '2px solid var(--accent-color)'
                                    : isActive
                                      ? '2px solid var(--accent-color)'
                                      : '2px solid transparent',
                                }}
                              >
                                {!isRenaming && (!isMobile || showSelectionCheckboxes) ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleDocSelection(doc.id, {
                                        shiftKey: e.shiftKey,
                                      });
                                    }}
                                    aria-label={
                                      isSelected
                                        ? pick(
                                            `取消选择 ${doc.title}`,
                                            `Deselect ${doc.title}`,
                                            `${doc.title} の選択を解除`
                                          )
                                        : pick(
                                            `选择 ${doc.title}`,
                                            `Select ${doc.title}`,
                                            `${doc.title} を選択`
                                          )
                                    }
                                    aria-pressed={isSelected}
                                    className={`-ml-2.5 w-3.5 h-3.5 rounded-[3.5px] border flex items-center justify-center shrink-0 transition-opacity cursor-pointer ${
                                      isSelected
                                        ? 'opacity-100'
                                        : showSelectionCheckboxes
                                          ? 'opacity-80 hover:opacity-100'
                                          : 'opacity-0 md:group-hover:opacity-75 hover:!opacity-100'
                                    }`}
                                    style={{
                                      backgroundColor: isSelected
                                        ? 'var(--accent-color)'
                                        : 'var(--bg-color)',
                                      borderColor: isSelected
                                        ? 'var(--accent-color)'
                                        : 'var(--border-color)',
                                      color: 'var(--accent-fg, #ffffff)',
                                    }}
                                  >
                                    {isSelected ? <Check size={9} weight="bold" /> : null}
                                  </button>
                                ) : null}

                                <FileText
                                  size={14}
                                  weight="duotone"
                                  className="shrink-0"
                                  style={{
                                    color:
                                      isSelected || isActive
                                        ? 'var(--accent-color)'
                                        : 'var(--muted-text-color)',
                                  }}
                                />

                                {isRenaming ? (
                                  <input
                                    ref={renameInputRef}
                                    type="text"
                                    value={renameDraft}
                                    aria-label={pick(
                                      `重命名 ${doc.title}`,
                                      `Rename ${doc.title}`,
                                      `${doc.title} の名前を変更`
                                    )}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => setRenameDraft(e.target.value)}
                                    onBlur={() => commitRename(doc.id)}
                                    onKeyDown={(e) => {
                                      if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        commitRename(doc.id);
                                      } else if (e.key === 'Escape') {
                                        e.preventDefault();
                                        setRenamingId(null);
                                      }
                                    }}
                                    className="flex-1 min-w-0 text-[16px] md:text-[12.5px] px-1 py-0 rounded border outline-none"
                                    style={{
                                      backgroundColor: 'var(--bg-color)',
                                      borderColor: 'var(--accent-color)',
                                      color: 'var(--text-color)',
                                    }}
                                  />
                                ) : (
                                  <span
                                    className="flex-1 min-w-0 truncate text-[13.5px] md:text-[12.5px] leading-snug"
                                    style={{
                                      color: isActive
                                        ? 'var(--heading-color)'
                                        : 'var(--text-color)',
                                      fontWeight: isActive ? 600 : 400,
                                    }}
                                  >
                                    {doc.title}
                                  </span>
                                )}

                                {!isRenaming && (
                                  <div
                                    className="flex items-center gap-0.5 shrink-0 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      title={t('sidebar.rename')}
                                      onClick={() => {
                                        setRenameDraft(doc.title);
                                        setRenamingId(doc.id);
                                      }}
                                      className="p-1 md:p-0.5 rounded hover:bg-[var(--active-item-bg)] cursor-pointer"
                                      style={{ color: 'var(--muted-text-color)' }}
                                      aria-label={`${t('sidebar.rename')} ${doc.title}`}
                                    >
                                      <PencilSimple
                                        size={isMobile ? 14 : 12}
                                        weight="regular"
                                      />
                                    </button>
                                    <button
                                      type="button"
                                      title={t('sidebar.duplicate')}
                                      onClick={() => onDuplicateDoc(doc.id)}
                                      className="p-1 md:p-0.5 rounded hover:bg-[var(--active-item-bg)] cursor-pointer"
                                      style={{ color: 'var(--muted-text-color)' }}
                                      aria-label={`${t('sidebar.duplicate')} ${doc.title}`}
                                    >
                                      <CopySimple
                                        size={isMobile ? 14 : 12}
                                        weight="regular"
                                      />
                                    </button>
                                    <button
                                      type="button"
                                      title={t('sidebar.delete')}
                                      onClick={() => onDeleteDoc(doc.id)}
                                      className="p-1 md:p-0.5 rounded hover:bg-[var(--active-item-bg)] hover:text-red-500 cursor-pointer"
                                      style={{ color: 'var(--muted-text-color)' }}
                                      aria-label={`${t('sidebar.delete')} ${doc.title}`}
                                    >
                                      <Trash
                                        size={isMobile ? 14 : 12}
                                        weight="regular"
                                      />
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

      {/* Smooth Drag Resize Handle on Right Edge (Desktop only) */}
      {!isMobile ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={pick('调整侧边栏宽度', 'Resize sidebar', 'サイドバーの幅を調整')}
          onMouseDown={() => setIsDragging(true)}
          className="absolute top-0 right-0 w-1.5 h-full cursor-col-resize transition-colors z-10"
          style={{
            backgroundColor: isDragging ? 'var(--accent-color)' : 'transparent',
            opacity: isDragging ? 0.55 : 1,
          }}
        />
      ) : null}
    </aside>
  );

  if (isMobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && open) {
            onClose?.();
          }
        }}
        direction="left"
      >
        <DrawerContent
          direction="left"
          showHandle={false}
          className="p-0 overflow-hidden bg-[var(--side-bar-bg-color)]"
          style={{
            width: 'min(84vw, 320px)',
            paddingTop: 'env(safe-area-inset-top, 0px)',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
          onEscapeKeyDown={(e) => {
            if (renamingId || renamingFolder || creatingFolder) {
              e.preventDefault();
            }
          }}
        >
          <DrawerTitle className="sr-only">
            {pick('工作区导航', 'Workspace navigation', 'ワークスペースナビゲーション')}
          </DrawerTitle>
          <DrawerDescription className="sr-only">
            {t('sidebar.files')}
          </DrawerDescription>
          {asideNode}
        </DrawerContent>
      </Drawer>
    );
  }

  return asideNode;
};
