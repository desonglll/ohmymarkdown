import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  dragAndDropFeature,
  expandAllFeature,
  hotkeysCoreFeature,
  renamingFeature,
  selectionFeature,
  syncDataLoaderFeature,
  type ItemInstance,
} from '@headless-tree/core';
import { useTree } from '@headless-tree/react';
import {
  ArrowsInSimple,
  Article,
  Brain,
  CaretDown,
  CaretRight,
  Check,
  FilePlus,
  FileText,
  FolderOpen,
  FolderSimple,
  FolderSimplePlus,
  LinkSimple,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  PushPin,
  Star,
  Tag,
  Trash,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import type { MarkdownDocument } from '../types';
import {
  computeBacklinks,
  extractSubpagePreviewMarkdown,
  getConceptDisplayName,
  isSubpageDocument,
} from '../editor/subpages/subpageModel';
import {
  computeProficiencySummary,
  formatSrsInterval,
  getProficiencyVisualMeta,
  readConceptSrsState,
} from '../editor/srs';
import type { ContextMenuTarget } from './ContextMenu';
import { useI18n } from '../i18n';
import {
  buildWorkspaceFileTree,
  computeMovedFolderPath,
  computeRenamedFolderPath,
  docNodeId,
  folderNodeId,
  getAncestorFolderPaths,
  isSameOrDescendantFolder,
  joinFolderPath,
  normalizeFolderPath,
  TREE_ROOT_ID,
  type FileTreeNode,
} from '../utils/fileTreeModel';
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

export interface SidebarProps {
  open: boolean;
  isMobile?: boolean;
  width: number;
  documents: MarkdownDocument[];
  folders?: string[];
  activeDocId: string;
  pinnedDocIds?: string[];
  favoriteDocIds?: string[];
  onTogglePinDoc?: (docId: string) => void;
  onToggleFavoriteDoc?: (docId: string) => void;
  onClose?: () => void;
  onOpenGlobalSearch?: (initialQuery?: string) => void;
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
  onOpenSubpage?: (docId: string) => void;
  onCreateSubpage?: (title: string) => void;
  onStartConceptReview?: (focusDocId?: string) => void;
  activeSubpageId?: string | null;
  clearSelectionSeq?: number;
  onContextMenuTarget?: (
    event: React.MouseEvent,
    target: ContextMenuTarget
  ) => void;
  externalRenameDocId?: string | null;
  onExternalRenameHandled?: () => void;
  externalRenameFolder?: string | null;
  onExternalRenameFolderHandled?: () => void;
  externalCreateSubfolderParent?: string | null;
  onExternalCreateSubfolderHandled?: () => void;
  /** Cloud-synced expanded folder node IDs (`null` until user customizes or cloud hydrates) */
  expandedFolders?: string[] | null;
  onExpandedFoldersChange?: (next: string[]) => void;
}

interface InlineFolderCreateState {
  /** Parent folder path, or "" for workspace root */
  parentPath: string;
  draft: string;
}

const INDENT_STEP_PX = 14;

export const Sidebar: React.FC<SidebarProps> = ({
  open,
  isMobile = false,
  width,
  documents,
  folders = [],
  activeDocId,
  pinnedDocIds = [],
  favoriteDocIds = [],
  onTogglePinDoc,
  onToggleFavoriteDoc,
  onClose,
  onOpenGlobalSearch,
  onResizeWidth,
  onSelectDoc,
  onCreateDoc,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onImportDocs,
  onRenameDoc,
  onDeleteDoc,
  onDeleteDocs,
  onMoveDocToFolder,
  onMoveDocsToFolder,
  onOpenSubpage,
  onCreateSubpage,
  onStartConceptReview,
  activeSubpageId = null,
  clearSelectionSeq,
  onContextMenuTarget,
  externalRenameDocId,
  onExternalRenameHandled,
  externalRenameFolder,
  onExternalRenameFolderHandled,
  externalCreateSubfolderParent,
  onExternalCreateSubfolderHandled,
  expandedFolders = null,
  onExpandedFoldersChange,
}) => {
  const { locale, t } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = useCallback(
    (zh: string, en: string, ja: string) => (isZh ? zh : isJa ? ja : en),
    [isZh, isJa]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [inlineCreate, setInlineCreate] = useState<InlineFolderCreateState | null>(null);
  const [batchMoveTarget, setBatchMoveTarget] = useState('');
  const [rootDropActive, setRootDropActive] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [pinnedExpanded, setPinnedExpanded] = useState(true);
  const [favoritesExpanded, setFavoritesExpanded] = useState(true);
  const [sidebarSpace, setSidebarSpace] = useState<'files' | 'concepts'>('files');
  const [conceptQuery, setConceptQuery] = useState('');
  const [conceptFilter, setConceptFilter] = useState<'all' | 'due' | 'linked' | 'orphan'>('all');
  const [creatingConcept, setCreatingConcept] = useState(false);
  const [newConceptDraft, setNewConceptDraft] = useState('');
  const [renamingConceptId, setRenamingConceptId] = useState<string | null>(null);
  const [renameConceptDraft, setRenameConceptDraft] = useState('');

  // Controlled @headless-tree state (seeded from cloud/localStorage when available)
  const [expandedItems, setExpandedItemsState] = useState<string[]>(() => {
    if (Array.isArray(expandedFolders)) {
      return expandedFolders;
    }
    const initial = new Set<string>();
    for (const f of folders) {
      const top = getAncestorFolderPaths(f)[0];
      if (top) initial.add(folderNodeId(top));
    }
    for (const d of documents) {
      for (const anc of getAncestorFolderPaths(d.folder)) {
        initial.add(folderNodeId(anc));
      }
    }
    return Array.from(initial);
  });
  const expandedItemsRef = useRef(expandedItems);
  expandedItemsRef.current = expandedItems;
  const onExpandedFoldersChangeRef = useRef(onExpandedFoldersChange);
  onExpandedFoldersChangeRef.current = onExpandedFoldersChange;

  const setExpandedItems = useCallback(
    (updater: string[] | ((prev: string[]) => string[])) => {
      const next =
        typeof updater === 'function' ? updater(expandedItemsRef.current) : updater;
      const deduped = Array.from(new Set(next));
      expandedItemsRef.current = deduped;
      setExpandedItemsState(deduped);
      onExpandedFoldersChangeRef.current?.(deduped);
    },
    []
  );

  // Sync external cloud/store updates to expandedFolders (e.g. hydration in another browser or SSE)
  useEffect(() => {
    if (!Array.isArray(expandedFolders)) return;
    const cur = expandedItemsRef.current;
    if (
      cur.length === expandedFolders.length &&
      cur.every((v, idx) => v === expandedFolders[idx])
    ) {
      return;
    }
    expandedItemsRef.current = expandedFolders;
    setExpandedItemsState(expandedFolders);
  }, [expandedFolders]);
  const [selectedItems, setSelectedItems] = useState<string[]>(() =>
    activeDocId ? [docNodeId(activeDocId)] : []
  );
  const [focusedItem, setFocusedItem] = useState<string | null>(() =>
    activeDocId ? docNodeId(activeDocId) : null
  );

  const resizingRef = useRef(false);
  const inlineCreateInputRef = useRef<HTMLInputElement | null>(null);
  const hasInitializedExpandedRef = useRef(false);
  const conceptClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const regularDocCount = useMemo(
    () => documents.filter((d) => !isSubpageDocument(d)).length,
    [documents]
  );

  // Collect all atomic concept cards with backlink counts, FSRS proficiency & preview snippets
  const conceptCardsWithMeta = useMemo(() => {
    const now = Date.now();
    const allSubs = documents
      .filter((doc) => isSubpageDocument(doc))
      .sort((a, b) => b.updatedAt - a.updatedAt);

    return allSubs.map((doc) => {
      const backlinks = computeBacklinks(documents, doc);
      const uniqueReferrerDocs = new Set(backlinks.map((b) => b.docId)).size;
      const snippet = extractSubpagePreviewMarkdown(doc.content, 3)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 90);
      const srsState = readConceptSrsState(doc.content);
      const srsSummary = computeProficiencySummary(srsState, now);
      const needsReview =
        !srsState.suspended &&
        (srsState.state === 'new' ||
          srsState.state === 'learning' ||
          srsState.state === 'relearning' ||
          srsSummary.isDue);
      return {
        doc,
        displayName: getConceptDisplayName(doc.title),
        refCount: backlinks.length,
        referrerDocCount: uniqueReferrerDocs,
        snippet,
        srsState,
        srsSummary,
        needsReview,
      };
    });
  }, [documents]);

  const filteredConceptCards = useMemo(() => {
    const q = conceptQuery.trim().toLowerCase();
    return conceptCardsWithMeta.filter((item) => {
      if (conceptFilter === 'due' && !item.needsReview) return false;
      if (conceptFilter === 'linked' && item.refCount === 0) return false;
      if (conceptFilter === 'orphan' && item.refCount > 0) return false;
      if (!q) return true;
      return (
        item.displayName.toLowerCase().includes(q) ||
        item.doc.content.toLowerCase().includes(q)
      );
    });
  }, [conceptCardsWithMeta, conceptFilter, conceptQuery]);

  const dueConceptCount = useMemo(
    () => conceptCardsWithMeta.filter((c) => c.needsReview).length,
    [conceptCardsWithMeta]
  );
  const linkedConceptCount = useMemo(
    () => conceptCardsWithMeta.filter((c) => c.refCount > 0).length,
    [conceptCardsWithMeta]
  );
  const orphanConceptCount = conceptCardsWithMeta.length - linkedConceptCount;

  // Collect all tags across main workspace documents for quick tag filter pills
  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const doc of documents) {
      if (isSubpageDocument(doc)) continue;
      for (const tag of doc.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, count]) => ({ tag, count }));
  }, [documents]);

  const pinnedSet = useMemo(() => new Set(pinnedDocIds), [pinnedDocIds]);
  const favoriteSet = useMemo(() => new Set(favoriteDocIds), [favoriteDocIds]);

  const docById = useMemo(() => {
    const map = new Map<string, MarkdownDocument>();
    for (const d of documents) map.set(d.id, d);
    return map;
  }, [documents]);

  const pinnedDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const out: MarkdownDocument[] = [];
    for (const id of pinnedDocIds) {
      const doc = docById.get(id);
      if (!doc) continue;
      if (q && !doc.title.toLowerCase().includes(q) && !doc.content.toLowerCase().includes(q)) {
        continue;
      }
      out.push(doc);
    }
    return out;
  }, [pinnedDocIds, docById, searchQuery]);

  const favoriteDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const out: MarkdownDocument[] = [];
    for (const id of favoriteDocIds) {
      const doc = docById.get(id);
      if (!doc) continue;
      if (q && !doc.title.toLowerCase().includes(q) && !doc.content.toLowerCase().includes(q)) {
        continue;
      }
      out.push(doc);
    }
    return out;
  }, [favoriteDocIds, docById, searchQuery]);

  // Build canonical nested tree model (pinned docs automatically rise to top of each folder!)
  const treeModel = useMemo(
    () =>
      buildWorkspaceFileTree(documents, folders, {
        searchQuery,
        activeTag,
        pinnedDocIds,
      }),
    [documents, folders, searchQuery, activeTag, pinnedDocIds]
  );

  const treeModelRef = useRef(treeModel);
  treeModelRef.current = treeModel;

  // Keep latest callbacks in ref so @headless-tree handlers never hold stale closures
  const callbacksRef = useRef({
    onSelectDoc,
    onCreateDoc,
    onCreateFolder,
    onRenameDoc,
    onRenameFolder,
    onDeleteDoc,
    onDeleteDocs,
    onDeleteFolder,
    onMoveDocToFolder,
    onMoveDocsToFolder,
    onClose,
    isMobile,
  });
  callbacksRef.current = {
    onSelectDoc,
    onCreateDoc,
    onCreateFolder,
    onRenameDoc,
    onRenameFolder,
    onDeleteDoc,
    onDeleteDocs,
    onDeleteFolder,
    onMoveDocToFolder,
    onMoveDocsToFolder,
    onClose,
    isMobile,
  };

  // Auto-expand top-level folders when workspace first hydrates (only if user has no persisted folder state)
  useEffect(() => {
    if (Array.isArray(expandedFolders)) {
      hasInitializedExpandedRef.current = true;
      return;
    }
    if (treeModel.allFolderPaths.length === 0) return;
    const toExpand = new Set<string>(expandedItemsRef.current);
    let added = false;
    for (const fp of treeModel.allFolderPaths) {
      const top = getAncestorFolderPaths(fp)[0];
      if (top) {
        const id = folderNodeId(top);
        if (!toExpand.has(id)) {
          toExpand.add(id);
          added = true;
        }
      }
    }
    if (added) {
      const next = Array.from(toExpand);
      expandedItemsRef.current = next;
      setExpandedItemsState(next);
    }
  }, [treeModel.allFolderPaths, expandedFolders]);

  // Auto-reveal active document's ancestor folders (VSCode Auto-Reveal behavior)
  useEffect(() => {
    if (!activeDocId) return;
    const activeDoc = documents.find((d) => d.id === activeDocId);
    if (!activeDoc) return;
    const ancestors = getAncestorFolderPaths(activeDoc.folder).map(folderNodeId);
    if (ancestors.length > 0) {
      const prev = expandedItemsRef.current;
      const missing = ancestors.filter((id) => !prev.includes(id));
      if (missing.length > 0) {
        const next = [...prev, ...missing];
        expandedItemsRef.current = next;
        setExpandedItemsState(next);
      }
    }
  }, [activeDocId, documents]);

  // Effective expanded list merges auto-expanded filter ancestors when searching/filtering
  const effectiveExpandedItems = useMemo(() => {
    if (treeModel.filterExpandedIds.length === 0) return expandedItems;
    const merged = new Set(expandedItems);
    for (const id of treeModel.filterExpandedIds) {
      merged.add(id);
    }
    return Array.from(merged);
  }, [expandedItems, treeModel.filterExpandedIds]);

  const resolveDropTargetFolder = useCallback((targetItem: ItemInstance<FileTreeNode>): string => {
    const data = targetItem.getItemData();
    if (!data || data.kind === 'root') return '';
    return data.folderPath;
  }, []);

  // Official @headless-tree/react VSCode Explorer engine
  const tree = useTree<FileTreeNode>({
    rootItemId: TREE_ROOT_ID,
    indent: INDENT_STEP_PX,
    canReorder: false,
    openOnDropDelay: 450,
    draggedItemOverwritesSelection: true,
    state: {
      expandedItems: effectiveExpandedItems,
      selectedItems,
      focusedItem,
    },
    setExpandedItems,
    setSelectedItems,
    setFocusedItem,
    getItemName: (item) => item.getItemData()?.name ?? '',
    isItemFolder: (item) => {
      const data = item.getItemData();
      return data?.kind === 'root' || data?.kind === 'folder';
    },
    dataLoader: {
      getItem: (itemId) =>
        treeModelRef.current.nodes[itemId] ?? {
          id: TREE_ROOT_ID,
          kind: 'root',
          name: 'Workspace',
          children: [],
        },
      getChildren: (itemId) => {
        const node = treeModelRef.current.nodes[itemId];
        if (!node || node.kind === 'doc') return [];
        return node.children;
      },
    },
    canRename: (item) => {
      const data = item.getItemData();
      return data?.kind === 'doc' || data?.kind === 'folder';
    },
    onRename: (item, value) => {
      const data = item.getItemData();
      const trimmed = value.trim();
      if (!data || !trimmed) return;
      if (data.kind === 'doc') {
        const nextTitle = trimmed.endsWith('.md') ? trimmed : `${trimmed}.md`;
        if (nextTitle !== data.doc.title) {
          callbacksRef.current.onRenameDoc(data.docId, nextTitle);
        }
      } else if (data.kind === 'folder') {
        const nextPath = computeRenamedFolderPath(data.folderPath, trimmed);
        if (nextPath && nextPath !== data.folderPath) {
          callbacksRef.current.onRenameFolder?.(data.folderPath, nextPath);
          setExpandedItems((prev) =>
            prev.map((id) => {
              if (id === folderNodeId(data.folderPath)) return folderNodeId(nextPath);
              const prefix = `${folderNodeId(data.folderPath)}/`;
              if (id.startsWith(prefix)) {
                return `${folderNodeId(nextPath)}/${id.slice(prefix.length)}`;
              }
              return id;
            })
          );
        }
      }
    },
    onPrimaryAction: (item) => {
      const data = item.getItemData();
      if (!data) return;
      if (data.kind === 'doc') {
        callbacksRef.current.onSelectDoc(data.docId);
        if (callbacksRef.current.isMobile) {
          callbacksRef.current.onClose?.();
        }
      }
      // NOTE: Do NOT call item.expand()/item.collapse() here for folders —
      // @headless-tree's built-in onClick ALREADY toggles expand/collapse immediately
      // after primaryAction(). Toggling here caused a synchronous expand->collapse
      // double-toggle that made collapsed folders impossible to open on click!
    },
    canDrag: (items) =>
      items.length > 0 && items.every((item) => item.getId() !== TREE_ROOT_ID),
    canDrop: (items, target) => {
      if (items.length === 0) return false;
      const targetFolder = resolveDropTargetFolder(target.item);
      let hasValidMove = false;
      for (const item of items) {
        const data = item.getItemData();
        if (!data || data.kind === 'root') return false;
        if (data.kind === 'folder') {
          if (targetFolder && isSameOrDescendantFolder(targetFolder, data.folderPath)) {
            return false;
          }
          if (computeMovedFolderPath(data.folderPath, targetFolder)) {
            hasValidMove = true;
          }
        } else if (data.kind === 'doc') {
          if (normalizeFolderPath(data.folderPath) !== targetFolder) {
            hasValidMove = true;
          }
        }
      }
      return hasValidMove;
    },
    onDrop: (items, target) => {
      const targetFolder = resolveDropTargetFolder(target.item);
      const docIds: string[] = [];
      const folderPaths: string[] = [];

      for (const item of items) {
        const data = item.getItemData();
        if (!data) continue;
        if (data.kind === 'doc') {
          if (normalizeFolderPath(data.folderPath) !== targetFolder) {
            docIds.push(data.docId);
          }
        } else if (data.kind === 'folder') {
          folderPaths.push(data.folderPath);
        }
      }

      // Move documents
      if (docIds.length === 1) {
        callbacksRef.current.onMoveDocToFolder?.(docIds[0], targetFolder);
      } else if (docIds.length > 1) {
        if (callbacksRef.current.onMoveDocsToFolder) {
          callbacksRef.current.onMoveDocsToFolder(docIds, targetFolder);
        } else {
          for (const id of docIds) {
            callbacksRef.current.onMoveDocToFolder?.(id, targetFolder);
          }
        }
      }

      // Move folders (skip nested child folders whose ancestor is already being moved)
      const topFolders = folderPaths.filter(
        (fp) =>
          !folderPaths.some(
            (other) => other !== fp && isSameOrDescendantFolder(fp, other)
          )
      );
      for (const srcPath of topFolders) {
        const nextPath = computeMovedFolderPath(srcPath, targetFolder);
        if (nextPath) {
          callbacksRef.current.onRenameFolder?.(srcPath, nextPath);
        }
      }

      if (targetFolder) {
        const targetId = folderNodeId(targetFolder);
        setExpandedItems((prev) =>
          prev.includes(targetId) ? prev : [...prev, targetId]
        );
      }

      // Always clear @headless-tree's internal drag state after drop so the
      // root drop zone never gets stuck visible when a dragged DOM node unmounts.
      setRootDropActive(false);
      target.item.getTree().applySubStateUpdate('dnd', () => undefined);
    },
    hotkeys: {
      customDeleteSelected: {
        hotkey: 'Delete',
        handler: (_e, treeInstance) => {
          const sel = treeInstance.getSelectedItems();
          const selectedDocIds = sel
            .map((i) => i.getItemData())
            .filter((d): d is Extract<FileTreeNode, { kind: 'doc' }> => d?.kind === 'doc')
            .map((d) => d.docId);
          if (selectedDocIds.length > 1) {
            if (
              window.confirm(
                pick(
                  `确定删除选中的 ${selectedDocIds.length} 篇文档吗？（可在回收站恢复）`,
                  `Delete ${selectedDocIds.length} selected documents?`,
                  `選択した ${selectedDocIds.length} 件のドキュメントを削除しますか？`
                )
              )
            ) {
              callbacksRef.current.onDeleteDocs?.(selectedDocIds);
              setSelectedItems([]);
            }
            return;
          }
          if (selectedDocIds.length === 1) {
            callbacksRef.current.onDeleteDoc(selectedDocIds[0]);
          }
        },
      },
    },
    features: [
      syncDataLoaderFeature,
      selectionFeature,
      hotkeysCoreFeature,
      dragAndDropFeature,
      renamingFeature,
      expandAllFeature,
    ],
  });

  // Rebuild @headless-tree structure whenever workspace docs/folders/filters change
  useEffect(() => {
    tree.rebuildTree();
  }, [tree, treeModel]);

  // Clear multi-selection when requested by parent (e.g. after batch delete/move via context menu)
  useEffect(() => {
    if (clearSelectionSeq === undefined || clearSelectionSeq === 0) return;
    setSelectedItems(activeDocId ? [docNodeId(activeDocId)] : []);
  }, [clearSelectionSeq, activeDocId]);

  // External rename triggers from ContextMenu
  useEffect(() => {
    if (!externalRenameDocId) return;
    const id = docNodeId(externalRenameDocId);
    const item = tree.getItemInstance(id);
    if (item && treeModelRef.current.nodes[id]) {
      item.startRenaming();
    }
    onExternalRenameHandled?.();
  }, [externalRenameDocId, onExternalRenameHandled, tree]);

  useEffect(() => {
    if (!externalRenameFolder) return;
    const id = folderNodeId(normalizeFolderPath(externalRenameFolder));
    const item = tree.getItemInstance(id);
    if (item && treeModelRef.current.nodes[id]) {
      item.startRenaming();
    }
    onExternalRenameFolderHandled?.();
  }, [externalRenameFolder, onExternalRenameFolderHandled, tree]);

  // External "New Subfolder" trigger from ContextMenu
  const startInlineSubfolder = useCallback((parentPath: string) => {
    const cleanParent = normalizeFolderPath(parentPath);
    if (cleanParent) {
      const ancestors = getAncestorFolderPaths(cleanParent).map(folderNodeId);
      setExpandedItems((prev) => {
        const next = new Set(prev);
        for (const a of ancestors) next.add(a);
        return Array.from(next);
      });
    }
    setInlineCreate({ parentPath: cleanParent, draft: '' });
  }, []);

  useEffect(() => {
    if (externalCreateSubfolderParent === null || externalCreateSubfolderParent === undefined) {
      return;
    }
    startInlineSubfolder(externalCreateSubfolderParent);
    onExternalCreateSubfolderHandled?.();
  }, [
    externalCreateSubfolderParent,
    onExternalCreateSubfolderHandled,
    startInlineSubfolder,
  ]);

  useEffect(() => {
    if (inlineCreate) {
      setTimeout(() => inlineCreateInputRef.current?.focus(), 0);
    }
  }, [inlineCreate?.parentPath]);

  const commitInlineFolderCreate = useCallback(() => {
    if (!inlineCreate) return;
    const fullPath = joinFolderPath(inlineCreate.parentPath, inlineCreate.draft);
    setInlineCreate(null);
    if (!fullPath) return;
    onCreateFolder?.(fullPath);
    const ancestors = getAncestorFolderPaths(fullPath).map(folderNodeId);
    setExpandedItems((prev) => {
      const next = new Set(prev);
      for (const a of ancestors) next.add(a);
      return Array.from(next);
    });
  }, [inlineCreate, onCreateFolder]);

  // Resolve target folder for top-toolbar "New File" button (respects explicit root focus!)
  const resolveFocusedFolderPath = useCallback((): string => {
    const candidateId = focusedItem ?? selectedItems[0] ?? null;
    if (candidateId) {
      const node = treeModelRef.current.nodes[candidateId];
      if (node && node.kind === 'folder') return node.folderPath;
      if (node && node.kind === 'doc') return node.folderPath;
    }
    return '';
  }, [focusedItem, selectedItems]);

  // Selected document IDs for multi-select batch bar
  const selectedDocIds = useMemo(() => {
    const out: string[] = [];
    for (const id of selectedItems) {
      const node = treeModel.nodes[id];
      if (node && node.kind === 'doc') out.push(node.docId);
    }
    return out;
  }, [selectedItems, treeModel.nodes]);

  const isMultiSelectingDocs = selectedDocIds.length >= 2;

  const handleBatchMove = (targetFolder: string) => {
    if (selectedDocIds.length === 0) return;
    if (onMoveDocsToFolder) {
      onMoveDocsToFolder(selectedDocIds, targetFolder);
    } else {
      for (const id of selectedDocIds) {
        onMoveDocToFolder?.(id, targetFolder);
      }
    }
    setBatchMoveTarget('');
    setSelectedItems(activeDocId ? [docNodeId(activeDocId)] : []);
  };

  const handleBatchDelete = () => {
    if (selectedDocIds.length === 0) return;
    if (
      !window.confirm(
        pick(
          `确定将选中的 ${selectedDocIds.length} 篇文档移至回收站吗？`,
          `Move ${selectedDocIds.length} selected documents to Trash?`,
          `選択した ${selectedDocIds.length} 件のドキュメントをゴミ箱へ移動しますか？`
        )
      )
    ) {
      return;
    }
    if (onDeleteDocs) {
      onDeleteDocs(selectedDocIds);
    } else {
      for (const id of selectedDocIds) {
        onDeleteDoc(id);
      }
    }
    setSelectedItems([]);
  };

  // Drag-resize sidebar width handle (desktop only)
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizingRef.current = true;
    setIsResizing(true);
    const onMove = (ev: MouseEvent) => {
      if (!resizingRef.current) return;
      onResizeWidth(Math.min(460, Math.max(196, ev.clientX)));
    };
    const onUp = () => {
      resizingRef.current = false;
      setIsResizing(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const clearTreeDragState = useCallback(() => {
    setRootDropActive(false);
    if (tree.getState().dnd) {
      tree.applySubStateUpdate('dnd', () => undefined);
    }
  }, [tree]);

  // Root-zone drop handler so users can drag nested folders or files back to workspace root
  const handleRootZoneDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const dragged = tree.getState().dnd?.draggedItems ?? [];
    clearTreeDragState();
    if (dragged.length === 0) return;
    const docIds: string[] = [];
    const folderPaths: string[] = [];
    for (const item of dragged) {
      const data = item.getItemData();
      if (!data) continue;
      if (data.kind === 'doc' && data.folderPath !== '') docIds.push(data.docId);
      if (data.kind === 'folder' && data.parentPath !== '') folderPaths.push(data.folderPath);
    }
    if (docIds.length === 1) onMoveDocToFolder?.(docIds[0], '');
    else if (docIds.length > 1) onMoveDocsToFolder?.(docIds, '');
    for (const src of folderPaths) {
      const next = computeMovedFolderPath(src, '');
      if (next) onRenameFolder?.(src, next);
    }
  };

  const renderInlineFolderInput = (parentPath: string, depth: number) => (
    <div
      key={`inline-create-${parentPath || '__root__'}`}
      className="flex items-center gap-1.5 pr-2 py-0.5"
      style={{
        height: isMobile ? '36px' : '26px',
        paddingLeft: `${10 + depth * INDENT_STEP_PX}px`,
      }}
    >
      <FolderSimple
        size={14}
        weight="duotone"
        className="shrink-0"
        style={{ color: 'var(--accent-color)' }}
      />
      <input
        ref={inlineCreateInputRef}
        type="text"
        value={inlineCreate?.draft ?? ''}
        onChange={(e) =>
          setInlineCreate((prev) => (prev ? { ...prev, draft: e.target.value } : null))
        }
        onBlur={commitInlineFolderCreate}
        onKeyDown={(e) => {
          if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            commitInlineFolderCreate();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setInlineCreate(null);
          }
        }}
        placeholder={
          parentPath
            ? pick('子文件夹名称（支持 a/b）…', 'Subfolder name…', 'サブフォルダ名…')
            : pick('文件夹名称（支持 a/b）…', 'Folder name…', 'フォルダ名…')
        }
        className="flex-1 min-w-0 h-[22px] px-1.5 text-[16px] md:text-[12px] rounded border outline-none"
        style={{
          backgroundColor: 'var(--bg-color)',
          borderColor: 'var(--accent-color)',
          color: 'var(--text-color)',
        }}
        aria-label={pick('新建文件夹名称', 'New folder name', '新規フォルダ名')}
      />
    </div>
  );

  const visibleItems = tree.getItems();
  const isDragging = Boolean(tree.getState().dnd?.draggedItems?.length);

  // Global drag-cleanup safety net: if the browser drops outside the tree, cancels via Escape,
  // or unmounts the dragged DOM node before `dragend` fires, always clear stuck DnD state.
  useEffect(() => {
    if (!isDragging && !rootDropActive) return;
    const onEnd = () => {
      // Let React `onDrop` run first on the current event turn, then guarantee cleanup
      requestAnimationFrame(() => clearTreeDragState());
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearTreeDragState();
    };
    window.addEventListener('dragend', onEnd, true);
    window.addEventListener('drop', onEnd, true);
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('blur', clearTreeDragState);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('dragend', onEnd, true);
      window.removeEventListener('drop', onEnd, true);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('blur', clearTreeDragState);
      window.removeEventListener('keydown', onKey);
    };
  }, [isDragging, rootDropActive, clearTreeDragState]);

  const sidebarContent = (
    <div className="flex flex-col h-full min-h-0">
      {/* =================================================================== */}
      {/* Top Space Switcher: Warm Stone Pill Segmented Control               */}
      {/* =================================================================== */}
      <div
        className="px-2.5 pt-2.5 pb-2 border-b shrink-0"
        style={{ borderColor: 'var(--ui-border-subtle)' }}
      >
        <div
          className="om-segmented om-segmented-grid-2 w-full"
          role="tablist"
          aria-label={pick('切换工作空间视图', 'Switch sidebar space', 'サイドバー切替')}
        >
          <button
            type="button"
            role="tab"
            aria-selected={sidebarSpace === 'files'}
            onClick={() => setSidebarSpace('files')}
            className={`om-segmented-item w-full min-w-0 py-1 px-2 text-[11.5px] ${
              sidebarSpace === 'files' ? 'is-active' : ''
            }`}
          >
            <FolderSimple
              size={13}
              weight={sidebarSpace === 'files' ? 'duotone' : 'regular'}
            />
            <span className="truncate">{pick('文件', 'Files', 'ファイル')}</span>
            <span className="text-[10px] opacity-65 tabular-nums font-mono">
              {regularDocCount}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={sidebarSpace === 'concepts'}
            onClick={() => setSidebarSpace('concepts')}
            className={`om-segmented-item w-full min-w-0 py-1 px-2 text-[11.5px] ${
              sidebarSpace === 'concepts' ? 'is-active' : ''
            }`}
          >
            <Article
              size={13}
              weight={sidebarSpace === 'concepts' ? 'duotone' : 'regular'}
            />
            <span className="truncate">{pick('概念空间', 'Concepts', '概念空間')}</span>
            <span className="text-[10px] opacity-65 tabular-nums font-mono">
              {conceptCardsWithMeta.length}
            </span>
            {dueConceptCount > 0 ? (
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: 'var(--ui-warning)' }}
                title={pick(
                  `${dueConceptCount} 张概念卡待复习`,
                  `${dueConceptCount} concept(s) due for review`,
                  `${dueConceptCount} 件の復習待ち`
                )}
              />
            ) : null}
          </button>
        </div>
      </div>

      {sidebarSpace === 'concepts' ? (
        /* ================================================================= */
        /* Dedicated Concept Vault Management Workspace                      */
        /* ================================================================= */
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Concept Search + New Concept Button */}
          <div
            className="px-2.5 py-2 border-b space-y-2 shrink-0"
            style={{ borderColor: 'var(--subtle-border-color)' }}
          >
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <MagnifyingGlass
                  size={13}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none opacity-60"
                />
                <input
                  type="text"
                  value={conceptQuery}
                  onChange={(e) => setConceptQuery(e.target.value)}
                  placeholder={pick(
                    '搜索全部概念卡…',
                    'Search all concepts…',
                    '概念カードを検索…'
                  )}
                  className="w-full h-[28px] pl-7 pr-6 rounded-md border text-[12px] outline-none"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-color)',
                  }}
                />
                {conceptQuery ? (
                  <button
                    type="button"
                    onClick={() => setConceptQuery('')}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded opacity-65 hover:opacity-100 cursor-pointer"
                    aria-label="Clear"
                  >
                    <X size={11} weight="bold" />
                  </button>
                ) : null}
              </div>

              {onCreateSubpage ? (
                <button
                  type="button"
                  onClick={() => {
                    setCreatingConcept(true);
                    setNewConceptDraft(conceptQuery.trim());
                  }}
                  className="h-[28px] px-2 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--accent-color)',
                    color: '#ffffff',
                  }}
                  title={pick('新建独立概念详解卡', 'New concept card', '新規概念カード')}
                >
                  <Plus size={12} weight="bold" />
                  <span>{pick('新建', 'New', '新規')}</span>
                </button>
              ) : null}
            </div>

            {/* Inline New Concept Creator */}
            {creatingConcept && onCreateSubpage ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = newConceptDraft.trim();
                  if (!clean) return;
                  onCreateSubpage(clean);
                  setCreatingConcept(false);
                  setNewConceptDraft('');
                  if (isMobile) onClose?.();
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  autoFocus
                  value={newConceptDraft}
                  onChange={(e) => setNewConceptDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setCreatingConcept(false);
                      setNewConceptDraft('');
                    }
                  }}
                  placeholder={pick('输入概念名回车创建，如 Softmax…', 'Concept name (Enter)…', '概念名を入力…')}
                  className="flex-1 min-w-0 h-[26px] px-2 rounded-md border text-[12px] outline-none"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: 'var(--accent-color)',
                    color: 'var(--text-color)',
                  }}
                />
                <button
                  type="submit"
                  className="h-[26px] px-2 rounded-md text-[11px] font-medium cursor-pointer shrink-0"
                  style={{
                    backgroundColor: 'var(--active-item-bg)',
                    color: 'var(--accent-color)',
                  }}
                >
                  {pick('确定', 'Add', '作成')}
                </button>
              </form>
            ) : null}

            {/* FSRS Daily Review CTA Strip */}
            {onStartConceptReview && conceptCardsWithMeta.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  onStartConceptReview();
                  if (isMobile) onClose?.();
                }}
                className="w-full h-[30px] px-2.5 rounded-md border flex items-center justify-between gap-2 text-[11.5px] font-medium transition-colors cursor-pointer hover:opacity-95"
                style={{
                  backgroundColor:
                    dueConceptCount > 0
                      ? 'color-mix(in srgb, var(--accent-color) 11%, transparent)'
                      : 'var(--bg-color)',
                  borderColor:
                    dueConceptCount > 0
                      ? 'color-mix(in srgb, var(--accent-color) 35%, transparent)'
                      : 'var(--border-color)',
                  color:
                    dueConceptCount > 0
                      ? 'var(--accent-color)'
                      : 'var(--text-color)',
                }}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  <Brain size={14} weight="duotone" className="shrink-0" />
                  <span className="truncate">
                    {dueConceptCount > 0
                      ? pick('开始今日记忆复习', 'Start Daily Review', '今日の復習を開始')
                      : pick('自由练习记忆卡片', 'Practice Concepts', '概念カードを復習')}
                  </span>
                </span>
                <span
                  className="px-1.5 py-0.2 rounded-full text-[10px] font-semibold tabular-nums shrink-0"
                  style={{
                    backgroundColor:
                      dueConceptCount > 0
                        ? 'var(--accent-color)'
                        : 'var(--hover-bg)',
                    color:
                      dueConceptCount > 0 ? '#ffffff' : 'var(--muted-text-color)',
                  }}
                >
                  {dueConceptCount > 0
                    ? pick(`${dueConceptCount} 待复习`, `${dueConceptCount} due`, `${dueConceptCount} 件`)
                    : pick('已清空', 'Done', '完了')}
                </span>
              </button>
            ) : null}

            {/* Filter Pills: All / Due / Linked / Orphan */}
            <div className="flex items-center gap-1 text-[11px] flex-wrap">
              {(
                [
                  { id: 'all', label: pick('全部', 'All', 'すべて'), count: conceptCardsWithMeta.length },
                  { id: 'due', label: pick('待复习', 'Due', '復習待ち'), count: dueConceptCount },
                  { id: 'linked', label: pick('已引用', 'Linked', '引用あり'), count: linkedConceptCount },
                  { id: 'orphan', label: pick('未引用', 'Orphan', '未引用'), count: orphanConceptCount },
                ] as const
              ).map((tab) => {
                const active = conceptFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setConceptFilter(tab.id)}
                    className="px-2 py-0.5 rounded-full transition-colors cursor-pointer inline-flex items-center gap-1"
                    style={{
                      backgroundColor: active ? 'var(--active-item-bg)' : 'transparent',
                      color: active ? 'var(--accent-color)' : 'var(--muted-text-color)',
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    <span>{tab.label}</span>
                    <span className="text-[10px] opacity-75 tabular-nums">{tab.count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Concept Cards List */}
          <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1.5">
            {filteredConceptCards.length === 0 ? (
              <div
                className="px-3 py-8 text-center text-[12px] space-y-2"
                style={{ color: 'var(--muted-text-color)' }}
              >
                <Article size={24} weight="duotone" className="mx-auto opacity-45" />
                <p className="font-medium" style={{ color: 'var(--heading-color)' }}>
                  {conceptCardsWithMeta.length === 0
                    ? pick('概念空间还是空的', 'Your Concept Vault is empty', '概念空間は空です')
                    : pick('没有匹配的概念卡', 'No matching concepts', '一致する概念がありません')}
                </p>
                <p className="text-[11px] leading-relaxed opacity-80">
                  {pick(
                    '在文档里选中术语点击「概念卡」、或在「我不懂的东西」点击「写详解」，即可将详细 Markdown + 公式独立沉淀在这里。',
                    'Select any term and click "Concept", or click "New" above to build your reusable atomic knowledge vault.',
                    '本文で用語を選択して「概念」をクリックするか、上の「新規」から概念カードを作成できます。'
                  )}
                </p>
              </div>
            ) : (
              filteredConceptCards.map(({ doc, displayName, refCount, referrerDocCount, snippet, srsState, srsSummary }) => {
                const isOpen = doc.id === activeSubpageId || doc.id === activeDocId;
                const isRenamingThis = renamingConceptId === doc.id;
                const isPinned = pinnedSet.has(doc.id);
                const isFav = favoriteSet.has(doc.id);
                const profVisual = getProficiencyVisualMeta(srsSummary.level, locale);

                return (
                  <div
                    key={doc.id}
                    onClick={() => {
                      if (isRenamingThis) return;
                      if (conceptClickTimerRef.current) {
                        clearTimeout(conceptClickTimerRef.current);
                        conceptClickTimerRef.current = null;
                      }
                      if (isMobile) {
                        if (onOpenSubpage) onOpenSubpage(doc.id);
                        else onSelectDoc(doc.id);
                        onClose?.();
                        return;
                      }
                      conceptClickTimerRef.current = setTimeout(() => {
                        conceptClickTimerRef.current = null;
                        if (onOpenSubpage) onOpenSubpage(doc.id);
                        else onSelectDoc(doc.id);
                      }, 200);
                    }}
                    onDoubleClick={(e) => {
                      if (isRenamingThis) return;
                      e.preventDefault();
                      if (conceptClickTimerRef.current) {
                        clearTimeout(conceptClickTimerRef.current);
                        conceptClickTimerRef.current = null;
                      }
                      onSelectDoc(doc.id);
                      if (isMobile) onClose?.();
                    }}
                    onContextMenu={(e) => {
                      if (e.shiftKey || !onContextMenuTarget) return;
                      onContextMenuTarget(e, {
                        kind: 'file',
                        docId: doc.id,
                        docTitle: doc.title,
                        docFolder: doc.folder,
                      });
                    }}
                    className="group concept-card-surface rounded-lg border px-2.5 py-2 cursor-pointer"
                    style={{
                      borderColor: isOpen
                        ? 'color-mix(in srgb, var(--accent-color) 50%, transparent)'
                        : 'var(--subtle-border-color)',
                      backgroundColor: isOpen
                        ? 'var(--active-item-bg)'
                        : undefined,
                    }}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      {isRenamingThis ? (
                        <input
                          type="text"
                          autoFocus
                          value={renameConceptDraft}
                          onClick={(e) => e.stopPropagation()}
                          onMouseDown={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameConceptDraft(e.target.value)}
                          onBlur={() => {
                            const cleaned = renameConceptDraft.trim();
                            if (cleaned && cleaned !== displayName) {
                              onRenameDoc(
                                doc.id,
                                cleaned.endsWith('.md') ? cleaned : `${cleaned}.md`
                              );
                            }
                            setRenamingConceptId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const cleaned = renameConceptDraft.trim();
                              if (cleaned && cleaned !== displayName) {
                                onRenameDoc(
                                  doc.id,
                                  cleaned.endsWith('.md') ? cleaned : `${cleaned}.md`
                                );
                              }
                              setRenamingConceptId(null);
                            } else if (e.key === 'Escape') {
                              setRenamingConceptId(null);
                            }
                          }}
                          className="flex-1 min-w-0 h-[22px] px-1.5 rounded border text-[12.5px] font-medium outline-none"
                          style={{
                            backgroundColor: 'var(--bg-color)',
                            borderColor: 'var(--accent-color)',
                            color: 'var(--text-color)',
                          }}
                        />
                      ) : (
                        <span
                          className="flex items-center gap-1.5 min-w-0 flex-1 text-[12.5px] font-medium truncate"
                          style={{
                            color: isOpen ? 'var(--accent-color)' : 'var(--heading-color)',
                          }}
                          title={displayName}
                        >
                          <Article
                            size={13}
                            weight="duotone"
                            className="shrink-0"
                            style={{ color: 'var(--accent-color)' }}
                          />
                          <span className="truncate">{displayName}</span>
                        </span>
                      )}

                      {/* Hover Quick Actions */}
                      {!isRenamingThis ? (
                        <div
                          className={`items-center gap-0.5 shrink-0 ${
                            isMobile
                              ? 'flex'
                              : 'hidden group-hover:flex group-focus-within:flex'
                          }`}
                          onClick={(e) => e.stopPropagation()}
                          onMouseDown={(e) => e.stopPropagation()}
                        >
                          {onStartConceptReview ? (
                            <button
                              type="button"
                              onClick={() => {
                                onStartConceptReview(doc.id);
                                if (isMobile) onClose?.();
                              }}
                              className="w-[20px] h-[20px] rounded flex items-center justify-center hover:bg-[var(--panel-bg-color)] cursor-pointer"
                              style={{ color: 'var(--accent-color)' }}
                              title={pick('立即记忆复习此概念卡', 'Review this concept card', 'この概念カードを復習')}
                            >
                              <Brain size={11} weight="duotone" />
                            </button>
                          ) : null}
                          {onTogglePinDoc ? (
                            <button
                              type="button"
                              onClick={() => onTogglePinDoc(doc.id)}
                              className="w-[20px] h-[20px] rounded flex items-center justify-center hover:bg-[var(--panel-bg-color)] cursor-pointer"
                              style={{
                                color: isPinned
                                  ? 'var(--accent-color)'
                                  : 'var(--muted-text-color)',
                              }}
                              title={isPinned ? pick('取消置顶', 'Unpin', 'ピン解除') : pick('置顶', 'Pin', 'ピン留め')}
                            >
                              <PushPin size={11} weight={isPinned ? 'fill' : 'regular'} />
                            </button>
                          ) : null}
                          {onToggleFavoriteDoc ? (
                            <button
                              type="button"
                              onClick={() => onToggleFavoriteDoc(doc.id)}
                              className="w-[20px] h-[20px] rounded flex items-center justify-center hover:bg-[var(--panel-bg-color)] cursor-pointer"
                              style={{
                                color: isFav ? '#f59e0b' : 'var(--muted-text-color)',
                              }}
                              title={isFav ? pick('取消收藏', 'Unfavorite', 'お気に入り解除') : pick('收藏', 'Favorite', 'お気に入り')}
                            >
                              <Star size={11} weight={isFav ? 'fill' : 'regular'} />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingConceptId(doc.id);
                              setRenameConceptDraft(displayName);
                            }}
                            className="w-[20px] h-[20px] rounded flex items-center justify-center hover:bg-[var(--panel-bg-color)] cursor-pointer"
                            style={{ color: 'var(--muted-text-color)' }}
                            title={pick('重命名概念卡', 'Rename concept', '名前を変更')}
                          >
                            <PencilSimple size={11} weight="regular" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteDoc(doc.id)}
                            className="w-[20px] h-[20px] rounded flex items-center justify-center hover:bg-[var(--panel-bg-color)] cursor-pointer"
                            style={{ color: 'var(--danger-color, #dc2626)' }}
                            title={pick('删除概念卡', 'Delete concept', '削除')}
                          >
                            <Trash size={11} weight="regular" />
                          </button>
                        </div>
                      ) : null}
                    </div>

                    {/* Excerpt Preview */}
                    {snippet ? (
                      <p
                        className="mt-1 text-[11px] leading-[1.45] line-clamp-2 break-words"
                        style={{ color: 'var(--muted-text-color)' }}
                      >
                        {snippet}
                      </p>
                    ) : null}

                    {/* FSRS Proficiency & Retention Bar */}
                    <div className="mt-1.5 space-y-1">
                      <div className="flex items-center justify-between gap-1.5 text-[10px]">
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full font-medium"
                          style={{
                            backgroundColor: profVisual.bg,
                            color: profVisual.color,
                          }}
                        >
                          <span>{profVisual.label}</span>
                          {srsState.reps > 0 ? (
                            <span className="tabular-nums">{srsSummary.proficiencyScore}%</span>
                          ) : null}
                        </span>
                        <span
                          className="tabular-nums truncate opacity-75"
                          style={{ color: 'var(--muted-text-color)' }}
                        >
                          {srsState.reps > 0
                            ? srsSummary.isDue
                              ? pick(
                                  `保留率 ${Math.round(srsSummary.retrievability * 100)}%`,
                                  `R ${Math.round(srsSummary.retrievability * 100)}%`,
                                  `保持 ${Math.round(srsSummary.retrievability * 100)}%`
                                )
                              : pick(
                                  `稳定 ${srsState.stability.toFixed(0)}天 · ${formatSrsInterval(srsSummary.daysUntilDue, locale)}后`,
                                  `S ${srsState.stability.toFixed(0)}d · in ${formatSrsInterval(srsSummary.daysUntilDue, locale)}`,
                                  `安定 ${srsState.stability.toFixed(0)}日`
                                )
                            : pick('未复习', 'Unstudied', '未学習')}
                        </span>
                      </div>
                      <div
                        className="h-[3px] w-full rounded-full overflow-hidden"
                        style={{ backgroundColor: 'var(--hover-bg)' }}
                      >
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${srsState.reps > 0 ? Math.max(8, srsSummary.proficiencyScore) : 0}%`,
                            backgroundColor: profVisual.color,
                          }}
                        />
                      </div>
                    </div>

                    {/* Backlink Graph Metadata Row */}
                    <div className="mt-1.5 flex items-center justify-between gap-1 text-[10.5px]">
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded"
                        style={{
                          backgroundColor:
                            refCount > 0
                              ? 'color-mix(in srgb, var(--accent-color) 10%, transparent)'
                              : 'var(--hover-bg)',
                          color:
                            refCount > 0
                              ? 'var(--accent-color)'
                              : 'var(--muted-text-color)',
                        }}
                      >
                        <LinkSimple size={10} weight="bold" />
                        <span>
                          {refCount > 0
                            ? pick(
                                `${referrerDocCount} 篇文档 · ${refCount} 处引用`,
                                `${referrerDocCount} doc(s) · ${refCount} ref(s)`,
                                `${referrerDocCount} 文書 · ${refCount} 参照`
                              )
                            : pick('暂未被文档引用', 'Not linked yet', '未参照')}
                        </span>
                      </span>

                      <span className="flex items-center gap-1 opacity-70">
                        {isPinned ? (
                          <PushPin size={10} weight="fill" style={{ color: 'var(--accent-color)' }} />
                        ) : null}
                        {isFav ? (
                          <Star size={10} weight="fill" style={{ color: '#f59e0b' }} />
                        ) : null}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
      <>
      {/* =================================================================== */}
      {/* VSCode-Standard Explorer Header + 4 Uniform Action Icon Buttons     */}
      {/* =================================================================== */}
      <div
        className="h-[34px] px-2.5 flex items-center justify-between gap-1 border-b shrink-0"
        style={{ borderColor: 'var(--subtle-border-color)' }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="text-[11px] font-semibold uppercase tracking-[0.06em] truncate"
            style={{ color: 'var(--muted-text-color)' }}
          >
            {pick('目录树', 'Explorer', 'エクスプローラー')}
          </span>
        </div>

        {/* Standardized VSCode Explorer Toolbar (uniform 26x26 icon buttons) */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              const targetFolder = resolveFocusedFolderPath();
              onCreateDoc(targetFolder);
            }}
            className="w-[26px] h-[26px] rounded-md flex items-center justify-center transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{ color: 'var(--muted-text-color)' }}
            title={pick(
              '新建文档（在当前选中目录或根目录）',
              'New File (in selected folder or root)',
              '新規ファイル'
            )}
            aria-label={t('menu.newDoc')}
          >
            <FilePlus size={15} weight="regular" />
          </button>

          {onCreateFolder ? (
            <button
              type="button"
              onClick={() => startInlineSubfolder('')}
              className="w-[26px] h-[26px] rounded-md flex items-center justify-center transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
              style={{
                color: inlineCreate?.parentPath === '' ? 'var(--accent-color)' : 'var(--muted-text-color)',
                backgroundColor: inlineCreate?.parentPath === '' ? 'var(--active-item-bg)' : undefined,
              }}
              title={pick(
                '在根目录新建一级文件夹（子文件夹可在文件夹行右侧点击新建）',
                'New Root Folder (use folder row action for subfolders)',
                'ルートに新規フォルダを作成'
              )}
              aria-label={pick('新建根目录文件夹', 'New Root Folder', 'ルートに新規フォルダ')}
            >
              <FolderSimplePlus size={15} weight="regular" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={onImportDocs}
            className="w-[26px] h-[26px] rounded-md flex items-center justify-center transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{ color: 'var(--muted-text-color)' }}
            title={t('sidebar.import')}
            aria-label={t('sidebar.import')}
          >
            <UploadSimple size={15} weight="regular" />
          </button>

          <button
            type="button"
            onClick={() => tree.collapseAll()}
            className="w-[26px] h-[26px] rounded-md flex items-center justify-center transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{ color: 'var(--muted-text-color)' }}
            title={pick('折叠所有文件夹', 'Collapse All Folders', 'すべて折りたたむ')}
            aria-label={pick('折叠所有文件夹', 'Collapse All Folders', 'すべて折りたたむ')}
          >
            <ArrowsInSimple size={15} weight="regular" />
          </button>

          {isMobile && onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-md flex items-center justify-center ml-0.5 active:bg-[var(--hover-bg)]"
              style={{ color: 'var(--muted-text-color)' }}
              aria-label={pick('关闭侧边栏', 'Close sidebar', 'サイドバーを閉じる')}
            >
              <X size={16} weight="regular" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Compact Search & Tag Filter Strip */}
      <div
        className="px-2.5 py-2 space-y-1.5 border-b shrink-0"
        style={{ borderColor: 'var(--ui-border-subtle)' }}
      >
        <div
          className="flex items-center gap-1.5 px-2.5 h-[30px] md:h-[28px] rounded-full border transition-all duration-150 focus-within:border-[var(--ui-border-strong)] focus-within:bg-[var(--ui-surface-elevated)]"
          style={{
            backgroundColor: 'var(--ui-surface-subtle)',
            borderColor: 'transparent',
          }}
        >
          <MagnifyingGlass
            size={13}
            weight="regular"
            className="shrink-0 opacity-65"
            style={{ color: 'var(--ui-ink-muted)' }}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchQuery.trim() && onOpenGlobalSearch) {
                e.preventDefault();
                onOpenGlobalSearch(searchQuery.trim());
              }
            }}
            placeholder={t('sidebar.searchFiles')}
            className="w-full bg-transparent text-[16px] md:text-[12px] outline-none placeholder:opacity-60"
            style={{ color: 'var(--ui-ink)' }}
            aria-label={t('sidebar.searchFiles')}
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="p-0.5 rounded-full hover:bg-[var(--ui-surface-hover)] cursor-pointer shrink-0"
              style={{ color: 'var(--ui-ink-muted)' }}
              aria-label={pick('清除搜索', 'Clear search', '検索をクリア')}
            >
              <X size={11} weight="bold" />
            </button>
          ) : null}
          {onOpenGlobalSearch ? (
            <button
              type="button"
              onClick={() => onOpenGlobalSearch(searchQuery.trim() || undefined)}
              title={pick(
                '打开全局全文搜索与替换 (⌘⇧F)',
                'Open Full-Text Workspace Search & Replace (⌘⇧F)',
                '全文検索・置換を開く (⌘⇧F)'
              )}
              className="px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0 cursor-pointer transition-colors hover:bg-[var(--ui-surface-hover)]"
              style={{
                color: searchQuery.trim() ? 'var(--accent-color)' : 'var(--ui-ink-muted)',
              }}
            >
              {searchQuery.trim() ? pick('全文', 'All', '全文') : '⌘⇧F'}
            </button>
          ) : null}
        </div>

        {/* Compact Tag Filter Pills (only shown when workspace has tags) */}
        {allTags.length > 0 ? (
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5">
            {activeTag ? (
              <button
                type="button"
                onClick={() => setActiveTag(null)}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-medium shrink-0 cursor-pointer border"
                style={{
                  borderColor: 'var(--border-color)',
                  color: 'var(--muted-text-color)',
                }}
              >
                <X size={10} weight="bold" />
                <span>{pick('全部', 'All', 'すべて')}</span>
              </button>
            ) : null}
            {allTags.slice(0, 12).map(({ tag, count }) => {
              const selected = activeTag?.toLowerCase() === tag.toLowerCase();
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setActiveTag(selected ? null : tag)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] shrink-0 transition-colors cursor-pointer"
                  style={{
                    backgroundColor: selected
                      ? 'var(--active-item-bg)'
                      : 'var(--hover-bg)',
                    color: selected
                      ? 'var(--accent-color)'
                      : 'var(--muted-text-color)',
                    fontWeight: selected ? 600 : 400,
                  }}
                >
                  <Tag size={10} weight="duotone" className="opacity-75" />
                  <span>{tag}</span>
                  <span className="opacity-60 tabular-nums">{count}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Multi-Select Batch Action Bar (appears automatically when >=2 docs selected) */}
        {isMultiSelectingDocs ? (
          <div
            className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-md border text-[11px]"
            style={{
              backgroundColor: 'var(--active-item-bg)',
              borderColor: 'color-mix(in srgb, var(--accent-color) 35%, transparent)',
              color: 'var(--heading-color)',
            }}
          >
            <span className="font-semibold tabular-nums shrink-0">
              {pick(
                `已选 ${selectedDocIds.length} 篇`,
                `${selectedDocIds.length} selected`,
                `${selectedDocIds.length} 件選択`
              )}
            </span>
            <div className="flex items-center gap-1 min-w-0">
              <Select
                value={batchMoveTarget}
                onValueChange={(val) => {
                  setBatchMoveTarget(val);
                  handleBatchMove(val === '__root__' ? '' : val);
                }}
              >
                <SelectTrigger className="h-[22px] w-[104px] px-1.5 text-[11px] bg-[var(--bg-color)]">
                  <SelectValue placeholder={pick('移动到…', 'Move to…', '移動先…')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__root__">
                    / ({pick('根目录', 'Root', 'ルート')})
                  </SelectItem>
                  {treeModel.allFolderPaths.map((fp) => (
                    <SelectItem key={fp} value={fp}>
                      {fp}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <button
                type="button"
                onClick={handleBatchDelete}
                className="p-1 rounded hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
                style={{ color: 'var(--danger-color, #dc2626)' }}
                title={pick('批量删除选中文档', 'Delete selected', '一括削除')}
                aria-label={pick('批量删除', 'Delete selected', '一括削除')}
              >
                <Trash size={13} weight="regular" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setSelectedItems(activeDocId ? [docNodeId(activeDocId)] : [])
                }
                className="p-1 rounded hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
                style={{ color: 'var(--muted-text-color)' }}
                title={pick('取消多选', 'Clear selection', '選択解除')}
                aria-label={pick('取消多选', 'Clear selection', '選択解除')}
              >
                <X size={12} weight="bold" />
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Quick-Access Pinned & Favorites Shelves (only shown when non-empty) */}
      {pinnedDocs.length > 0 || favoriteDocs.length > 0 ? (
        <div
          className="shrink-0 border-b px-1.5 py-1 space-y-1 max-h-[34%] overflow-y-auto"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          {/* Pinned Shelf */}
          {pinnedDocs.length > 0 ? (
            <div>
              <button
                type="button"
                onClick={() => setPinnedExpanded((v) => !v)}
                className="w-full px-1.5 py-1 flex items-center justify-between text-[11px] font-medium rounded hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{ color: 'var(--muted-text-color)' }}
                aria-expanded={pinnedExpanded}
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  {pinnedExpanded ? (
                    <CaretDown size={10} weight="bold" />
                  ) : (
                    <CaretRight size={10} weight="bold" />
                  )}
                  <PushPin
                    size={12}
                    weight="fill"
                    style={{ color: 'var(--accent-color)' }}
                  />
                  <span className="truncate">
                    {pick('已置顶', 'Pinned', 'ピン留め')}
                  </span>
                </span>
                <span className="text-[10px] font-mono opacity-65 tabular-nums">
                  {pinnedDocs.length}
                </span>
              </button>
              {pinnedExpanded ? (
                <div className="mt-0.5 space-y-0.5">
                  {pinnedDocs.map((doc) => {
                    const isSub = isSubpageDocument(doc);
                    const isActive = isSub
                      ? doc.id === activeSubpageId || doc.id === activeDocId
                      : doc.id === activeDocId;
                    const display = getConceptDisplayName(doc.title);
                    return (
                      <div
                        key={`pin-${doc.id}`}
                        onClick={() => {
                          if (isSub && onOpenSubpage) onOpenSubpage(doc.id);
                          else onSelectDoc(doc.id);
                          if (isMobile) onClose?.();
                        }}
                        onContextMenu={(e) => {
                          if (e.shiftKey || !onContextMenuTarget) return;
                          onContextMenuTarget(e, {
                            kind: 'file',
                            docId: doc.id,
                            docTitle: doc.title,
                            docFolder: doc.folder || 'Notes',
                          });
                        }}
                        className="group flex items-center justify-between gap-1 px-2 py-1 rounded text-[12.5px] cursor-pointer transition-colors hover:bg-[var(--hover-bg)]"
                        style={{
                          backgroundColor: isActive ? 'var(--active-item-bg)' : undefined,
                          color: isActive ? 'var(--accent-color)' : 'var(--text-color)',
                          fontWeight: isActive ? 500 : 400,
                        }}
                        title={doc.title}
                      >
                        <span className="flex items-center gap-1.5 min-w-0 flex-1">
                          {isSub ? (
                            <Article size={13} weight="duotone" className="shrink-0 opacity-80" />
                          ) : (
                            <FileText size={13} weight={isActive ? 'duotone' : 'regular'} className="shrink-0 opacity-80" />
                          )}
                          <span className="truncate">{display}</span>
                        </span>
                        {onTogglePinDoc ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onTogglePinDoc(doc.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--bg-color)] transition-opacity cursor-pointer shrink-0"
                            style={{ color: 'var(--accent-color)' }}
                            title={pick('取消置顶', 'Unpin', 'ピン解除')}
                            aria-label={pick('取消置顶', 'Unpin', 'ピン解除')}
                          >
                            <PushPin size={11} weight="fill" />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Favorites Shelf */}
          {favoriteDocs.length > 0 ? (
            <div>
              <button
                type="button"
                onClick={() => setFavoritesExpanded((v) => !v)}
                className="w-full px-1.5 py-1 flex items-center justify-between text-[11px] font-medium rounded hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{ color: 'var(--muted-text-color)' }}
                aria-expanded={favoritesExpanded}
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  {favoritesExpanded ? (
                    <CaretDown size={10} weight="bold" />
                  ) : (
                    <CaretRight size={10} weight="bold" />
                  )}
                  <Star size={12} weight="fill" style={{ color: '#f59e0b' }} />
                  <span className="truncate">
                    {pick('收藏夹', 'Favorites', 'お気に入り')}
                  </span>
                </span>
                <span className="text-[10px] font-mono opacity-65 tabular-nums">
                  {favoriteDocs.length}
                </span>
              </button>
              {favoritesExpanded ? (
                <div className="mt-0.5 space-y-0.5">
                  {favoriteDocs.map((doc) => {
                    const isSub = isSubpageDocument(doc);
                    const isActive = isSub
                      ? doc.id === activeSubpageId || doc.id === activeDocId
                      : doc.id === activeDocId;
                    const display = getConceptDisplayName(doc.title);
                    return (
                      <div
                        key={`fav-${doc.id}`}
                        onClick={() => {
                          if (isSub && onOpenSubpage) onOpenSubpage(doc.id);
                          else onSelectDoc(doc.id);
                          if (isMobile) onClose?.();
                        }}
                        onContextMenu={(e) => {
                          if (e.shiftKey || !onContextMenuTarget) return;
                          onContextMenuTarget(e, {
                            kind: 'file',
                            docId: doc.id,
                            docTitle: doc.title,
                            docFolder: doc.folder || 'Notes',
                          });
                        }}
                        className="group flex items-center justify-between gap-1 px-2 py-1 rounded text-[12.5px] cursor-pointer transition-colors hover:bg-[var(--hover-bg)]"
                        style={{
                          backgroundColor: isActive ? 'var(--active-item-bg)' : undefined,
                          color: isActive ? 'var(--accent-color)' : 'var(--text-color)',
                          fontWeight: isActive ? 500 : 400,
                        }}
                        title={doc.title}
                      >
                        <span className="flex items-center gap-1.5 min-w-0 flex-1">
                          {isSub ? (
                            <Article size={13} weight="duotone" className="shrink-0 opacity-80" />
                          ) : (
                            <FileText size={13} weight={isActive ? 'duotone' : 'regular'} className="shrink-0 opacity-80" />
                          )}
                          <span className="truncate">{display}</span>
                        </span>
                        {onToggleFavoriteDoc ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavoriteDoc(doc.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--bg-color)] transition-opacity cursor-pointer shrink-0"
                            style={{ color: '#f59e0b' }}
                            title={pick('移出收藏夹', 'Remove from favorites', 'お気に入り解除')}
                            aria-label={pick('移出收藏夹', 'Remove from favorites', 'お気に入り解除')}
                          >
                            <Star size={11} weight="fill" />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* @headless-tree VSCode Hierarchical Tree Canvas                      */}
      {/* =================================================================== */}
      <div
        {...tree.getContainerProps(pick('工作区文件树', 'Workspace File Explorer', 'ファイルツリー'))}
        className="flex-1 overflow-y-auto overflow-x-hidden py-1 flex flex-col outline-none"
        onContextMenu={(e) => {
          if (e.defaultPrevented || e.shiftKey) return;
          if (!onContextMenuTarget) return;
          onContextMenuTarget(e, { kind: 'global' });
        }}
      >
        {/* Root-level inline folder creation input */}
        {inlineCreate && inlineCreate.parentPath === ''
          ? renderInlineFolderInput('', 0)
          : null}

        {visibleItems.length === 0 && !inlineCreate ? (
          <div
            className="px-4 py-8 text-center text-[12px] space-y-1"
            style={{ color: 'var(--muted-text-color)' }}
          >
            <p className="opacity-80">
              {searchQuery || activeTag
                ? pick('未找到匹配的文档或文件夹', 'No matching files or folders', '一致するファイルがありません')
                : pick('暂无文档，点击上方图标新建', 'No files yet', 'ファイルがありません')}
            </p>
          </div>
        ) : (
          <div className="relative">
            {visibleItems.map((item) => {
              const data = item.getItemData();
              if (!data || data.kind === 'root') return null;

              const meta = item.getItemMeta();
              const level = meta.level;
              const isFolder = data.kind === 'folder';
              const isExpanded = isFolder && item.isExpanded();
              const isRenaming = item.isRenaming();
              const isSelected = item.isSelected();
              const isFocused = item.isFocused();
              const isActiveDoc = data.kind === 'doc' && data.docId === activeDocId;
              const isDropTarget = item.isDragTarget();

              const itemProps = item.getProps();
              const rowBg = isDropTarget
                ? 'var(--ui-surface-active)'
                : isSelected && isMultiSelectingDocs
                  ? 'var(--ui-surface-active)'
                  : isActiveDoc
                    ? 'var(--ui-surface-active)'
                    : isFocused
                      ? 'var(--ui-surface-hover)'
                      : undefined;

              return (
                <React.Fragment key={item.getKey()}>
                  <div
                    {...itemProps}
                    onContextMenu={(e) => {
                      if (e.shiftKey || !onContextMenuTarget) return;
                      if (data.kind === 'folder') {
                        onContextMenuTarget(e, {
                          kind: 'folder',
                          folderName: data.folderPath,
                        });
                      } else if (data.kind === 'doc') {
                        if (isMultiSelectingDocs && selectedDocIds.includes(data.docId)) {
                          onContextMenuTarget(e, {
                            kind: 'files-batch',
                            docIds: selectedDocIds,
                          });
                        } else {
                          onContextMenuTarget(e, {
                            kind: 'file',
                            docId: data.docId,
                            docTitle: data.doc.title,
                            docFolder: data.folderPath || 'Notes',
                          });
                        }
                      }
                    }}
                    className="om-tree-row group relative flex items-center gap-1 pr-2 mx-1.5 rounded-[8px] cursor-pointer focus-visible:outline-none"
                    style={{
                      height: isMobile ? '38px' : '28px',
                      paddingLeft: `${8 + level * INDENT_STEP_PX}px`,
                      backgroundColor: rowBg,
                      boxShadow: isDropTarget
                        ? 'inset 0 0 0 1.5px var(--ui-ink)'
                        : undefined,
                      color:
                        isActiveDoc || (isSelected && isMultiSelectingDocs)
                          ? 'var(--ui-ink)'
                          : isFolder
                            ? 'var(--ui-ink)'
                            : 'var(--ui-ink-body)',
                      fontWeight: isActiveDoc ? 600 : undefined,
                    }}
                  >
                    {/* Subtle Vertical Indent Guides */}
                    {Array.from({ length: level }).map((_, d) => (
                      <span
                        key={d}
                        aria-hidden="true"
                        className="pointer-events-none absolute top-0 bottom-0 w-px opacity-50 group-hover:opacity-85"
                        style={{
                          left: `${14 + d * INDENT_STEP_PX}px`,
                          backgroundColor: 'var(--ui-border-subtle)',
                        }}
                      />
                    ))}

                    {/* Active Document Left Indicator Pill */}
                    {isActiveDoc ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-full"
                        style={{ backgroundColor: 'var(--ui-ink)' }}
                      />
                    ) : null}

                    {/* Leading Chevron (folders) or Spacer (files) */}
                    {isFolder ? (
                      <span
                        className="w-3.5 h-3.5 flex items-center justify-center shrink-0 opacity-70 group-hover:opacity-100 transition-transform duration-150"
                        style={{
                          color: 'var(--ui-ink-muted)',
                          transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                        }}
                      >
                        <CaretRight size={11} weight="bold" />
                      </span>
                    ) : (
                      <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">
                        {isMultiSelectingDocs && isSelected ? (
                          <Check
                            size={11}
                            weight="bold"
                            style={{ color: 'var(--accent-color)' }}
                          />
                        ) : null}
                      </span>
                    )}

                    {/* Node Icon */}
                    {isFolder ? (
                      isExpanded ? (
                        <FolderOpen
                          size={15}
                          weight="duotone"
                          className="shrink-0"
                          style={{ color: 'var(--ui-ink-muted)' }}
                        />
                      ) : (
                        <FolderSimple
                          size={15}
                          weight="duotone"
                          className="shrink-0"
                          style={{ color: 'var(--ui-ink-muted)' }}
                        />
                      )
                    ) : (
                      <FileText
                        size={14}
                        weight={isActiveDoc ? 'duotone' : 'regular'}
                        className="shrink-0 opacity-85"
                        style={{
                          color: isActiveDoc
                            ? 'var(--ui-ink)'
                            : 'var(--ui-ink-muted)',
                        }}
                      />
                    )}

                    {/* Node Name OR Inline Rename Input (F2) */}
                    {isRenaming ? (
                      <input
                        {...item.getRenameInputProps()}
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="flex-1 min-w-0 h-[21px] px-1.5 text-[16px] md:text-[12px] rounded border outline-none"
                        style={{
                          backgroundColor: 'var(--bg-color)',
                          borderColor: 'var(--accent-color)',
                          color: 'var(--text-color)',
                        }}
                      />
                    ) : (
                      <span
                        className="flex-1 min-w-0 truncate text-[13.5px] md:text-[12.5px] leading-none"
                        style={{
                          fontWeight: isActiveDoc || isFolder ? 500 : 400,
                        }}
                        title={
                          data.kind === 'folder'
                            ? data.folderPath
                            : data.doc.title
                        }
                      >
                        {data.name}
                      </span>
                    )}

                    {/* Right Side: Subtle Count (folders) / Pin+Star badges + VSCode Hover Quick Actions */}
                    {!isRenaming ? (
                      <div className="flex items-center gap-0.5 shrink-0">
                        {isFolder && data.docCount > 0 ? (
                          <span
                            className="text-[10px] tabular-nums opacity-55 pr-1 group-hover:hidden"
                            style={{ color: 'var(--muted-text-color)' }}
                          >
                            {data.docCount}
                          </span>
                        ) : null}

                        {!isFolder && (pinnedSet.has(data.docId) || favoriteSet.has(data.docId)) ? (
                          <span className="flex items-center gap-0.5 pr-0.5 group-hover:hidden">
                            {pinnedSet.has(data.docId) ? (
                              <PushPin
                                size={11}
                                weight="fill"
                                style={{ color: 'var(--accent-color)' }}
                              />
                            ) : null}
                            {favoriteSet.has(data.docId) ? (
                              <Star size={11} weight="fill" style={{ color: '#f59e0b' }} />
                            ) : null}
                          </span>
                        ) : null}

                        <div
                          className={`items-center gap-0.5 ${
                            isMobile
                              ? 'flex'
                              : 'hidden group-hover:flex group-focus-within:flex'
                          }`}
                          onClick={(e) => e.stopPropagation()}
                          onMouseDown={(e) => e.stopPropagation()}
                        >
                          {isFolder ? (
                            <>
                              <button
                                type="button"
                                onClick={() => onCreateDoc(data.folderPath)}
                                className="om-icon-btn w-[20px] h-[20px]"
                                title={pick(
                                  `在 "${data.name}" 中新建文档`,
                                  `New file in "${data.name}"`,
                                  `"${data.name}" に新規ファイル`
                                )}
                                aria-label={pick('新建文档', 'New file', '新規ファイル')}
                              >
                                <FilePlus size={12} weight="regular" />
                              </button>
                              {onCreateFolder ? (
                                <button
                                  type="button"
                                  onClick={() => startInlineSubfolder(data.folderPath)}
                                  className="om-icon-btn w-[20px] h-[20px]"
                                  title={pick(
                                    `在 "${data.name}" 中新建子文件夹`,
                                    `New subfolder in "${data.name}"`,
                                    `"${data.name}" にサブフォルダを作成`
                                  )}
                                  aria-label={pick('新建子文件夹', 'New subfolder', '新規サブフォルダ')}
                                >
                                  <FolderSimplePlus size={12} weight="regular" />
                                </button>
                              ) : null}
                              {onRenameFolder ? (
                                <button
                                  type="button"
                                  onClick={() => item.startRenaming()}
                                  className="om-icon-btn w-[20px] h-[20px]"
                                  title={pick('重命名文件夹 (F2)', 'Rename folder (F2)', '名前を変更 (F2)')}
                                  aria-label={pick('重命名文件夹', 'Rename folder', '名前を変更')}
                                >
                                  <PencilSimple size={12} weight="regular" />
                                </button>
                              ) : null}
                            </>
                          ) : (
                            <>
                              {onTogglePinDoc ? (
                                <button
                                  type="button"
                                  onClick={() => onTogglePinDoc(data.docId)}
                                  className="w-[20px] h-[20px] rounded flex items-center justify-center hover:bg-[var(--bg-color)] cursor-pointer"
                                  style={{
                                    color: pinnedSet.has(data.docId)
                                      ? 'var(--accent-color)'
                                      : 'var(--muted-text-color)',
                                  }}
                                  title={
                                    pinnedSet.has(data.docId)
                                      ? pick('取消置顶', 'Unpin', 'ピン解除')
                                      : pick('置顶文档', 'Pin to top', '上にピン留め')
                                  }
                                  aria-label={pick('置顶', 'Pin', 'ピン留め')}
                                >
                                  <PushPin
                                    size={12}
                                    weight={pinnedSet.has(data.docId) ? 'fill' : 'regular'}
                                  />
                                </button>
                              ) : null}
                              {onToggleFavoriteDoc ? (
                                <button
                                  type="button"
                                  onClick={() => onToggleFavoriteDoc(data.docId)}
                                  className="w-[20px] h-[20px] rounded flex items-center justify-center hover:bg-[var(--bg-color)] cursor-pointer"
                                  style={{
                                    color: favoriteSet.has(data.docId)
                                      ? '#f59e0b'
                                      : 'var(--muted-text-color)',
                                  }}
                                  title={
                                    favoriteSet.has(data.docId)
                                      ? pick('取消收藏', 'Unfavorite', 'お気に入り解除')
                                      : pick('加入收藏夹', 'Add to favorites', 'お気に入りに追加')
                                  }
                                  aria-label={pick('收藏', 'Favorite', 'お気に入り')}
                                >
                                  <Star
                                    size={12}
                                    weight={favoriteSet.has(data.docId) ? 'fill' : 'regular'}
                                  />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => item.startRenaming()}
                                className="w-[20px] h-[20px] rounded flex items-center justify-center hover:bg-[var(--bg-color)] cursor-pointer"
                                style={{ color: 'var(--muted-text-color)' }}
                                title={pick('重命名 (F2)', 'Rename (F2)', '名前を変更 (F2)')}
                                aria-label={pick('重命名', 'Rename', '名前を変更')}
                              >
                                <PencilSimple size={12} weight="regular" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteDoc(data.docId)}
                                className="w-[20px] h-[20px] rounded flex items-center justify-center hover:bg-[var(--bg-color)] cursor-pointer"
                                style={{ color: 'var(--danger-color, #dc2626)' }}
                                title={pick('移至回收站', 'Move to Trash', 'ゴミ箱へ移動')}
                                aria-label={pick('删除', 'Delete', '削除')}
                              >
                                <Trash size={12} weight="regular" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {/* Inline Subfolder Input rendered directly inside this expanded folder */}
                  {isFolder &&
                  inlineCreate &&
                  inlineCreate.parentPath === data.folderPath
                    ? renderInlineFolderInput(data.folderPath, level + 1)
                    : null}
                </React.Fragment>
              );
            })}
          </div>
        )}

        {/* Flexible Empty Root Drop Area (click to focus root; drop dragged subfolder/file to move to root) */}
        <div
          className="flex-1 min-h-[36px] mx-1.5 mt-1 rounded-md transition-colors flex items-center justify-center"
          style={{
            border:
              isDragging || rootDropActive
                ? '1px dashed var(--accent-color)'
                : '1px dashed transparent',
            backgroundColor: rootDropActive ? 'var(--active-item-bg)' : undefined,
          }}
          onClick={() => {
            if (isDragging) {
              clearTreeDragState();
              return;
            }
            setFocusedItem(null);
            setSelectedItems([]);
          }}
          onDragOver={(e) => {
            if (!isDragging) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setRootDropActive(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setRootDropActive(false);
            }
          }}
          onDrop={handleRootZoneDrop}
        >
          {isDragging ? (
            <span
              className="text-[11px] opacity-75 pointer-events-none"
              style={{ color: 'var(--accent-color)' }}
            >
              {pick('拖放到此处移至根目录', 'Drop here to move to root', 'ここにドロップしてルートへ移動')}
            </span>
          ) : null}
        </div>
      </div>
      </>
      )}
    </div>
  );

  // Mobile: Left-edge Vaul Drawer
  if (isMobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onClose?.();
        }}
        direction="left"
      >
        <DrawerContent
          direction="left"
          className="w-[82vw] max-w-[320px] p-0 select-none"
          style={{
            backgroundColor: 'var(--side-bar-bg-color)',
            color: 'var(--text-color)',
          }}
        >
          <DrawerTitle className="sr-only">
            {pick('工作区文件浏览器', 'Workspace File Explorer', 'ファイルエクスプローラー')}
          </DrawerTitle>
          <DrawerDescription className="sr-only">
            {pick('管理多级文件夹与 Markdown 文档', 'Manage nested folders and Markdown documents', 'フォルダとドキュメントを管理')}
          </DrawerDescription>
          {sidebarContent}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <aside
      aria-label={pick('工作区文件浏览器', 'Workspace File Explorer', 'ファイルエクスプローラー')}
      aria-hidden={!open}
      className={`typomark-sidebar relative shrink-0 h-full border-r select-none flex flex-col ${
        open ? '' : 'is-collapsed'
      } ${isResizing ? 'is-resizing' : ''}`}
      style={{
        width: open ? `${width}px` : '0px',
        backgroundColor: 'var(--side-bar-bg-color)',
        borderColor: 'var(--border-color)',
        color: 'var(--text-color)',
      }}
    >
      <div
        className="typomark-sidebar-inner"
        style={{ width: `${width}px`, minWidth: `${width}px` }}
      >
        {sidebarContent}
      </div>

      {/* Right Edge Resize Handle */}
      {open ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={pick('调整侧边栏宽度', 'Resize sidebar', 'サイドバーの幅を調整')}
          onMouseDown={startResize}
          className="absolute top-0 right-0 bottom-0 w-1 cursor-col-resize hover:bg-[var(--accent-color)]/35 transition-colors z-10"
        />
      ) : null}
    </aside>
  );
};
