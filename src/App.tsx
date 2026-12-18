import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Warning } from '@phosphor-icons/react';
import { SPRING_PANEL } from './utils/motionPresets';
import type {
  CommandDescriptor,
  EditorActionId,
  EditorBridge,
  EmacsStatusState,
  OutlineItem,
  TyporaTheme,
} from './types';
import {
  ContextMenu,
  type ContextMenuState,
  type ContextMenuTarget,
} from './components/ContextMenu';
import { FrontmatterPanel } from './components/FrontmatterPanel';
import { DocumentTabBar } from './components/DocumentTabBar';
import {
  DailyConceptPushBanner,
  type DailyPushCardItem,
} from './components/DailyConceptPushBanner';
import { WorkspaceHomeView } from './components/WorkspaceHomeView';
import { MenuBar } from './components/MenuBar';
import { MobileToolbar } from './components/MobileToolbar';
import { Sidebar } from './components/Sidebar';
import { StatusBar } from './components/StatusBar';
import { ZenModeHud } from './components/ZenModeHud';
import { AppErrorBoundary } from './components/ErrorBoundary';
import { AppToaster, TooltipProvider, toast } from '@/components/ui';
import { TyporaEditor } from './components/TyporaEditor';
import type { LeftRailMode, UnknownBookmarkItem } from './components/DocumentOutlineRail';
import { useMobileViewport } from './hooks/useMobileViewport';
import {
  authApi,
  openLocalFolder,
  openLocalMarkdownFile,
  saveLocalMarkdownFile,
  useWorkspaceStore,
  type AuthUser,
} from './store';
import {
  computeDocumentStats,
  extractOutline,
  formatDocumentDisplayTitle,
  slugifyHeading,
} from './editor/livePreview';
import { exportMarkdownFile } from './editor/export/markdownDownload';
import type { SlideSplitMode } from './editor/slides/slideParser';

// On-demand lazy chunks: kept out of initial entry bundle for instant startup
const AuthScreen = lazy(() =>
  import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen }))
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const GlobalSearchModal = lazy(() =>
  import('./components/GlobalSearchModal').then((m) => ({
    default: m.GlobalSearchModal,
  }))
);
const ExportModal = lazy(() =>
  import('./components/ExportModal').then((m) => ({ default: m.ExportModal }))
);
const LivePptSidebar = lazy(() =>
  import('./components/LivePptSidebar').then((m) => ({ default: m.LivePptSidebar }))
);
const NotesPanel = lazy(() =>
  import('./components/NotesPanel').then((m) => ({ default: m.NotesPanel }))
);
const PreferencesModal = lazy(() =>
  import('./components/PreferencesModal').then((m) => ({ default: m.PreferencesModal }))
);
const PresentationView = lazy(() =>
  import('./components/PresentationView').then((m) => ({ default: m.PresentationView }))
);
const ShortcutsModal = lazy(() =>
  import('./components/ShortcutsModal').then((m) => ({ default: m.ShortcutsModal }))
);
const TableInsertModal = lazy(() =>
  import('./components/TableInsertModal').then((m) => ({ default: m.TableInsertModal }))
);
import type { AccountModalTab } from './components/UserManagementModal';
const UserManagementModal = lazy(() =>
  import('./components/UserManagementModal').then((m) => ({
    default: m.UserManagementModal,
  }))
);
const VersionHistoryModal = lazy(() =>
  import('./components/VersionHistoryModal').then((m) => ({
    default: m.VersionHistoryModal,
  }))
);
const SubpageDrawer = lazy(() =>
  import('./components/SubpageDrawer').then((m) => ({
    default: m.SubpageDrawer,
  }))
);
const WhiteboardStudio = lazy(() =>
  import('./features/whiteboard/WhiteboardStudio').then((m) => ({
    default: m.WhiteboardStudio,
  }))
);
import { whiteboardApi } from './features/whiteboard/whiteboardApi';
import {
  buildWhiteboardMarkdown,
  spliceBlockAtCursor,
} from './features/whiteboard/whiteboardEmbed';
const SubpageExtractModal = lazy(() =>
  import('./components/SubpageExtractModal').then((m) => ({
    default: m.SubpageExtractModal,
  }))
);
const ConceptReviewModal = lazy(() =>
  import('./components/ConceptReviewModal').then((m) => ({
    default: m.ConceptReviewModal,
  }))
);
const ShareModal = lazy(() =>
  import('./components/ShareModal').then((m) => ({
    default: m.ShareModal,
  }))
);
import type { SubpageExtractConfirmPayload } from './components/SubpageExtractModal';
import {
  applySubpageExtractionToMarkdown,
  buildExistingWikiTargetsSet,
  computeBacklinks,
  extractSubpagePreviewMarkdown,
  getConceptDisplayName,
  getSubpageParentMeta,
  inferSubpageFromSelection,
  isSubpageDocument,
  isSubpageFolder,
  linkOccurrenceInMarkdown,
  normalizeConceptTitle,
  resolveSubpageByTarget,
  type BacklinkItem,
  type InferredSubpagePlan,
} from './editor/subpages/subpageModel';
import {
  applyConceptReviewToMarkdown,
  computeProficiencySummary,
  formatSrsInterval,
  loadDailyPushState,
  rankConceptStudyQueue,
  readConceptSrsState,
  resetConceptSrsInMarkdown,
  saveDailyPushState,
  type DailyConceptPushState,
  type SrsRating,
} from './editor/srs';
import { canNavigateBack, canNavigateForward } from './store/tabModel';
import { COMMAND_REGISTRY, isMacPlatform, matchTyporaDomShortcut } from './editor/keymaps';
import { formatFileSize, uploadMediaDirectToOss } from './utils/mediaUpload';
import {
  upsertFrontmatter,
  type FrontmatterData,
} from './editor/frontmatter/frontmatterManager';
import {
  createDocumentNote,
  deleteDocumentNote,
  findNoteAnchorInDoc,
  parseDocumentNotes,
  updateDocumentNote,
  type DocumentNote,
} from './editor/notes/noteStore';
import { useI18n } from './i18n';

const DEFAULT_EMACS_STATUS: EmacsStatusState = {
  enabled: true,
  prefix: '',
  message: '',
  messageSeq: 0,
  markActive: false,
  minibufferMode: 'none',
  minibufferQuery: '',
  minibufferInfo: '',
};

function useMountLatch(active: boolean): boolean {
  const [hasMounted, setHasMounted] = useState(active);
  useEffect(() => {
    if (active && !hasMounted) setHasMounted(true);
  }, [active, hasMounted]);
  return active || hasMounted;
}

export function App() {
  const { t } = useI18n();
  const {
    documents,
    folders,
    exportJobs,
    activeDocId,
    initialized,
    settings,
    livePptWidth,
    pinnedDocIds,
    favoriteDocIds,
    openTabIds,
    pinnedTabIds,
    navHistory,
    isDirty,
    lastSavedAt,
    syncStatus,
    trashedDocs,
    remoteUpdateSeq,
    initWorkspace,
    resetWorkspace,
    setActiveDoc,
    goHome,
    closeTab,
    closeAllTabs,
    closeOtherTabs,
    closeTabsToRight,
    togglePinTab,
    reorderTabs,
    navigateBack,
    navigateForward,
    updateActiveDocContent,
    updateDocumentContentById,
    applyProgrammaticContent,
    flushSave,
    flushBeforeUnload,
    createDocument,
    createSubpageDocument,
    renameDocument,
    togglePinDocument,
    toggleFavoriteDocument,
    moveDocumentToFolder,
    moveDocumentsToFolder,
    setDocumentTags,
    createFolder,
    renameFolder,
    deleteFolder,
    deleteDocument,
    deleteDocuments,
    duplicateDocument,
    importDocuments,
    enqueueWorkspaceExport,
    refreshExportJobs,
    importWorkspaceZip,
    updateSettings,
    setTheme,
    setLivePptWidth,
    expandedFolders,
    setExpandedFolders,
    leftRailMode,
    setLeftRailMode,
    livePptOpen,
    setLivePptOpen,
    docViewports,
    viewportHydratedSeq,
    saveDocViewport,
    toggleSourceMode,
    toggleFocusMode,
    toggleTypewriterMode,
    toggleEmacsMode,
    toggleSidebar,
    toggleOutline,
    refreshTrashedDocs,
    restoreRevision,
    restoreGitCommit,
    restoreTrashedDoc,
    resolveConflict,
    uploadImageAsset,
    flushOfflineOutbox,
  } = useWorkspaceStore();

  // Authentication Gate state
  const [authChecked, setAuthChecked] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [allowRegistration, setAllowRegistration] = useState(true);

  const editorRef = useRef<EditorBridge>(null);
  const localFileHandlesRef = useRef<Map<string, FileSystemFileHandle>>(new Map());

  const { isMobile, isKeyboardOpen } = useMobileViewport();
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [clearSelectionSeq, setClearSelectionSeq] = useState(0);
  const edgeSwipeRef = useRef<{ x: number; y: number } | null>(null);

  const [activeLine, setActiveLine] = useState(1);
  const [emacsStatus, setEmacsStatus] = useState<EmacsStatusState>({
    ...DEFAULT_EMACS_STATUS,
    enabled: settings.emacsMode,
  });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearchInitialQuery, setGlobalSearchInitialQuery] = useState<string | undefined>(
    undefined
  );
  const pendingSearchJumpRef = useRef<{
    docId: string;
    from: number;
    to: number;
    line: number;
  } | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [accountModalTab, setAccountModalTab] = useState<AccountModalTab>('account');
  const [githubOAuthNotice, setGithubOAuthNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [preferencesTab, setPreferencesTab] = useState<'typography' | 'fonts'>('typography');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [showMarginNotes, setShowMarginNotes] = useState(true);
  const [inlineMarginMode, setInlineMarginMode] = useState(true);
  const [mobileNotesOpen, setMobileNotesOpen] = useState(false);
  const [presentationMode, setPresentationMode] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const lastZenEscRef = useRef<number>(0);
  const [whiteboardMode, setWhiteboardMode] = useState(false);
  const [whiteboardInitialId, setWhiteboardInitialId] = useState<string | null>(null);
  const [whiteboardReturnDocTitle, setWhiteboardReturnDocTitle] = useState<string | null>(null);
  const savedMarkdownCursorRef = useRef<{
    docId: string;
    from: number;
    to: number;
  } | null>(null);
  const [presentationLaunch, setPresentationLaunch] = useState<{
    slideIndex: number;
    splitMode: SlideSplitMode;
  }>({ slideIndex: 0, splitMode: 'auto' });
  const [subpageStack, setSubpageStack] = useState<string[]>([]);
  const [subpageDrawerWidth, setSubpageDrawerWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return 480;
    try {
      const saved = Number(window.localStorage.getItem('typomark-subpage-width'));
      if (Number.isFinite(saved) && saved >= 340 && saved <= 780) return saved;
    } catch {
      // Ignore storage errors
    }
    return 480;
  });
  const [extractModalState, setExtractModalState] = useState<{
    plan: InferredSubpagePlan;
    from: number;
    to: number;
  } | null>(null);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [reviewFocusDocId, setReviewFocusDocId] = useState<string | null>(null);
  const [shareDocId, setShareDocId] = useState<string | null>(null);

  // Keep lazy modals mounted after first open so AnimatePresence exit animations
  // always play smoothly and subsequent re-opens are 0ms instant (zero startup bloat).
  const globalSearchMounted = useMountLatch(globalSearchOpen);
  const paletteMounted = useMountLatch(paletteOpen);
  const shortcutsMounted = useMountLatch(shortcutsOpen);
  const tableModalMounted = useMountLatch(tableModalOpen);
  const exportModalMounted = useMountLatch(exportModalOpen);
  const historyModalMounted = useMountLatch(historyModalOpen);
  const accountModalMounted = useMountLatch(accountModalOpen);
  const preferencesMounted = useMountLatch(preferencesOpen);
  const extractModalMounted = useMountLatch(Boolean(extractModalState));
  const reviewModalMounted = useMountLatch(reviewModalOpen);
  const shareModalMounted = useMountLatch(Boolean(shareDocId));
  const lastExtractStateRef = useRef(extractModalState);
  if (extractModalState) lastExtractStateRef.current = extractModalState;
  const lastShareDocRef = useRef<typeof activeDoc>(null);
  const currentShareDoc = shareDocId ? documents.find((d) => d.id === shareDocId) ?? null : null;
  if (currentShareDoc) lastShareDocRef.current = currentShareDoc;
  const [srsUpdateSeq, setSrsUpdateSeq] = useState(0);
  const [dailyPushState, setDailyPushState] = useState<DailyConceptPushState>(() =>
    loadDailyPushState()
  );
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [externalRenameDocId, setExternalRenameDocId] = useState<string | null>(null);
  const [externalRenameFolder, setExternalRenameFolder] = useState<string | null>(null);
  const [externalCreateSubfolderParent, setExternalCreateSubfolderParent] = useState<string | null>(null);

  // Check authentication status first on mount (with seamless Offline PWA fallback!)
  useEffect(() => {
    let active = true;
    const OFFLINE_USER_KEY = 'typomark-offline-user';
    void authApi
      .getStatus()
      .then((res) => {
        if (!active) return;
        setNeedsSetup(res.needsSetup);
        setAllowRegistration(res.allowRegistration);
        if (res.authenticated && res.user) {
          setCurrentUser(res.user);
          try {
            window.localStorage.setItem(OFFLINE_USER_KEY, JSON.stringify(res.user));
          } catch {
            // Ignore storage errors
          }
        } else {
          setCurrentUser(null);
          try {
            window.localStorage.removeItem(OFFLINE_USER_KEY);
          } catch {
            // Ignore
          }
        }
        setAuthChecked(true);
      })
      .catch(() => {
        if (!active) return;
        // Network unreachable / airplane mode: restore cached authenticated user so offline editing works immediately!
        let cachedUser: AuthUser | null = null;
        try {
          const raw = window.localStorage.getItem(OFFLINE_USER_KEY);
          if (raw) cachedUser = JSON.parse(raw) as AuthUser;
        } catch {
          cachedUser = null;
        }
        setCurrentUser(cachedUser);
        setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Automatically flush offline outbox & reconnect when network returns
  useEffect(() => {
    if (!currentUser) return;
    const onOnline = () => {
      void flushOfflineOutbox();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [currentUser, flushOfflineOutbox]);

  // Initialize isolated user workspace + OSS real-time sync ONLY after authentication
  useEffect(() => {
    if (authChecked && currentUser) {
      void initWorkspace(currentUser.id);
    }
  }, [authChecked, currentUser, initWorkspace]);

  // Handle GitHub OAuth callback redirect (`/?github=connected` or `/?github=error&reason=...`)
  useEffect(() => {
    if (!authChecked || !currentUser || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const ghStatus = params.get('github');
    if (ghStatus !== 'connected' && ghStatus !== 'error') return;

    const reason = params.get('reason');
    params.delete('github');
    params.delete('reason');
    const cleanSearch = params.toString();
    const nextUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', nextUrl);

    setGithubOAuthNotice(
      ghStatus === 'connected'
        ? { type: 'success', message: 'GitHub OAuth 授权绑定成功，已自动获取账号信息与全部仓库！' }
        : { type: 'error', message: reason || 'GitHub OAuth 授权未能完成，请重试' }
    );
    setAccountModalTab('github');
    setAccountModalOpen(true);
  }, [authChecked, currentUser]);

  // Keepalive flush to OSS on tab close / hide so zero keystrokes are ever lost
  useEffect(() => {
    if (!currentUser) return;
    const handleBeforeUnload = () => {
      flushBeforeUnload();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushBeforeUnload();
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handleBeforeUnload);
    window.addEventListener('blur', handleBeforeUnload);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handleBeforeUnload);
      window.removeEventListener('blur', handleBeforeUnload);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentUser, flushBeforeUnload]);

  // Sync emacs enabled state into status bar indicator
  useEffect(() => {
    setEmacsStatus((prev) => ({
      ...prev,
      enabled: settings.emacsMode,
      prefix: settings.emacsMode ? prev.prefix : '',
      markActive: settings.emacsMode ? prev.markActive : false,
      minibufferMode: settings.emacsMode ? prev.minibufferMode : 'none',
    }));
  }, [settings.emacsMode]);

  const activeDoc = useMemo(
    () => (activeDocId ? documents.find((d) => d.id === activeDocId) ?? null : null),
    [documents, activeDocId]
  );

  const allDocAnnotations = useMemo<DocumentNote[]>(
    () => (activeDoc ? parseDocumentNotes(activeDoc.content) : []),
    [activeDoc?.content]
  );

  const docNotes = useMemo<DocumentNote[]>(
    () => allDocAnnotations.filter((n) => n.kind !== 'unknown'),
    [allDocAnnotations]
  );

  const unknownItems = useMemo<UnknownBookmarkItem[]>(() => {
    if (!activeDoc) return [];
    const content = activeDoc.content;
    const list: UnknownBookmarkItem[] = [];
    for (const note of allDocAnnotations) {
      if (note.kind !== 'unknown') continue;
      const anchor = findNoteAnchorInDoc(content, note);
      if (!anchor) continue;
      let lineNumber = 1;
      for (let i = 0; i < anchor.from; i++) {
        if (content.charCodeAt(i) === 10) lineNumber++;
      }
      list.push({
        note,
        lineNumber,
        from: anchor.from,
        to: anchor.to,
      });
    }
    list.sort((a, b) => a.from - b.from);
    return list;
  }, [activeDoc?.content, allDocAnnotations]);

  // Reset active note selection when switching documents
  useEffect(() => {
    setActiveNoteId(null);
  }, [activeDocId]);

  // Global custom right-click context menu takeover across the entire page
  // (Hold Shift + Right-Click anytime if you need native browser inspect menu)
  useEffect(() => {
    if (!currentUser) return;
    const onGlobalContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented || event.shiftKey) return;
      event.preventDefault();
      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        target: { kind: 'global' },
      });
    };
    window.addEventListener('contextmenu', onGlobalContextMenu);
    return () => window.removeEventListener('contextmenu', onGlobalContextMenu);
  }, [currentUser]);

  const allFolders = useMemo(() => {
    const set = new Set<string>();
    for (const f of folders) {
      if (f && !isSubpageFolder(f)) set.add(f);
    }
    for (const d of documents) {
      if (d.folder && !isSubpageFolder(d.folder)) set.add(d.folder);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [folders, documents]);

  const existingWikiTargets = useMemo(
    () => buildExistingWikiTargetsSet(documents),
    [documents]
  );

  const conceptCount = useMemo(
    () => documents.filter((d) => isSubpageDocument(d)).length,
    [documents]
  );

  const activeSubpageId = subpageStack[subpageStack.length - 1] ?? null;
  const activeSubpageDoc = useMemo(
    () => (activeSubpageId ? documents.find((d) => d.id === activeSubpageId) ?? null : null),
    [activeSubpageId, documents]
  );

  // If the currently focused main tab is a Concept Card, resolve its origin parent document
  const activeConceptParentDoc = useMemo(() => {
    if (!activeDoc || !isSubpageDocument(activeDoc)) return null;
    const meta = getSubpageParentMeta(activeDoc);
    if (meta.parentId) {
      const found = documents.find((d) => d.id === meta.parentId);
      if (found) return { id: found.id, title: found.title };
    }
    if (meta.parentTitle) {
      const found = resolveSubpageByTarget(documents, meta.parentTitle);
      if (found && found.id !== activeDoc.id) {
        return { id: found.id, title: found.title };
      }
    }
    return null;
  }, [activeDoc, documents]);

  // Global Alt+[ / Alt+] workbench back & forward navigation shortcuts
  useEffect(() => {
    if (!currentUser) return;
    const onNavKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (e.code === 'BracketLeft') {
        if (navigateBack()) {
          e.preventDefault();
        }
      } else if (e.code === 'BracketRight') {
        if (navigateForward()) {
          e.preventDefault();
        }
      }
    };
    window.addEventListener('keydown', onNavKey);
    return () => window.removeEventListener('keydown', onNavKey);
  }, [currentUser, navigateBack, navigateForward]);

  // Auto-prune deleted docs from subpageStack
  useEffect(() => {
    if (subpageStack.length === 0) return;
    const validIds = new Set(documents.map((d) => d.id));
    if (subpageStack.some((id) => !validIds.has(id))) {
      setSubpageStack((prev) => prev.filter((id) => validIds.has(id)));
    }
  }, [documents, subpageStack]);

  const allTags = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of documents) {
      for (const tg of d.tags ?? []) {
        const key = tg.toLowerCase();
        if (!map.has(key)) map.set(key, tg);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [documents]);

  // Update browser document title
  useEffect(() => {
    if (currentUser && activeDoc) {
      document.title = `${activeDoc.title.replace(/\.md$/i, '')} — OhMyMarkdown`;
    } else {
      document.title = 'OhMyMarkdown — Seamless Online Markdown Studio';
    }
  }, [currentUser, activeDoc]);

  const outline = useMemo<OutlineItem[]>(() => {
    if (!activeDoc) return [];
    const bodyOutline = extractOutline(activeDoc.content);
    const displayTitle = formatDocumentDisplayTitle(activeDoc.title);
    if (!displayTitle) return bodyOutline;

    const first = bodyOutline[0];
    if (
      first &&
      first.level === 1 &&
      first.text.trim().toLowerCase() === displayTitle.toLowerCase()
    ) {
      return bodyOutline;
    }

    return [
      {
        id: `__doc_title__-${slugifyHeading(displayTitle)}`,
        level: 1,
        text: displayTitle,
        line: 1,
        from: 0,
      },
      ...bodyOutline,
    ];
  }, [activeDoc?.content, activeDoc?.title]);

  const stats = useMemo(
    () =>
      activeDoc
        ? computeDocumentStats(activeDoc.content)
        : {
            words: 0,
            cjkChars: 0,
            characters: 0,
            charactersNoSpaces: 0,
            lines: 0,
            paragraphs: 0,
            readingTimeMinutes: 0,
          },
    [activeDoc?.content]
  );

  const echoMessage = useCallback((message: string) => {
    setEmacsStatus((prev) => ({
      ...prev,
      message,
      messageSeq: prev.messageSeq + 1,
    }));
    toast(message);
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await flushSave(false);
    } catch {
      // Proceed with logout even if flush fails
    }
    try {
      await authApi.logout();
    } catch {
      // Ignore network error on logout
    }
    await resetWorkspace();
    try {
      window.localStorage.removeItem('typomark-offline-user');
    } catch {
      // Ignore
    }
    setAccountModalOpen(false);
    setCurrentUser(null);
    // Refresh auth flags (e.g. allowRegistration)
    try {
      const status = await authApi.getStatus();
      setNeedsSetup(status.needsSetup);
      setAllowRegistration(status.allowRegistration);
    } catch {
      // Ignore
    }
  }, [flushSave, resetWorkspace]);

  const handleOpenLocalFile = useCallback(async () => {
    const opened = await openLocalMarkdownFile();
    if (!opened) return;
    const [created] = importDocuments([
      {
        title: opened.title,
        folder: 'Local Files',
        content: opened.content,
        localFileName: opened.title,
      },
    ]);
    if (created && opened.handle) {
      localFileHandlesRef.current.set(created.id, opened.handle);
    }
    echoMessage(`Opened ${opened.title}`);
  }, [importDocuments, echoMessage]);

  const handleOpenLocalFolder = useCallback(async () => {
    const files = await openLocalFolder();
    if (files.length === 0) return;
    importDocuments(files);
    echoMessage(`Imported ${files.length} Markdown file(s)`);
  }, [importDocuments, echoMessage]);

  const handleSave = useCallback(async () => {
    await flushSave(true);
    if (activeDoc) {
      const existingHandle = localFileHandlesRef.current.get(activeDoc.id);
      if (existingHandle) {
        await saveLocalMarkdownFile(activeDoc.content, activeDoc.title, existingHandle);
      }
    }
    echoMessage(t('echo.savedSnapshot'));
  }, [flushSave, activeDoc, echoMessage, t]);

  const handleSwitchBuffer = useCallback(() => {
    if (documents.length <= 1) {
      echoMessage('Only one document open');
      return;
    }
    const idx = documents.findIndex((d) => d.id === activeDocId);
    const next = documents[(idx + 1) % documents.length];
    if (next) {
      setActiveDoc(next.id);
      echoMessage(t('echo.switchedTo', { name: next.title }));
    }
  }, [documents, activeDocId, setActiveDoc, echoMessage, t]);

  const triggerBlobDownload = useCallback((blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const handleExportPptx = useCallback(
    async (theme: TyporaTheme = settings.theme, splitMode: SlideSplitMode = 'auto') => {
      if (!activeDoc) return;
      echoMessage('正在生成 PowerPoint (.pptx)…');
      try {
        const { exportDeckToPptx } = await import('./editor/slides/slideExport');
        const { blob, filename } = await exportDeckToPptx(activeDoc.content, {
          title: activeDoc.title,
          theme,
          splitMode,
        });
        triggerBlobDownload(blob, filename);
        echoMessage(`已导出 ${filename}`);
      } catch (err) {
        echoMessage(err instanceof Error ? `导出 PPTX 失败: ${err.message}` : '导出 PPTX 失败');
      }
    },
    [activeDoc, echoMessage, settings.theme, triggerBlobDownload]
  );

  const handleExportSlidesHtml = useCallback(
    async (theme: TyporaTheme = settings.theme, splitMode: SlideSplitMode = 'auto') => {
      if (!activeDoc) return;
      try {
        const { exportDeckToStandaloneHtml } = await import('./editor/slides/slideExport');
        const { html, filename } = await exportDeckToStandaloneHtml(activeDoc.content, {
          title: activeDoc.title,
          theme,
          splitMode,
        });
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        triggerBlobDownload(blob, filename);
        echoMessage(`已导出 ${filename}`);
      } catch (err) {
        echoMessage(err instanceof Error ? `导出 HTML 幻灯片失败: ${err.message}` : '导出失败');
      }
    },
    [activeDoc, echoMessage, settings.theme, triggerBlobDownload]
  );

  const handleExportSlidesPdf = useCallback(
    async (theme: TyporaTheme = settings.theme, splitMode: SlideSplitMode = 'auto') => {
      if (!activeDoc) return;
      try {
        const { printDeckToPdf } = await import('./editor/slides/slideExport');
        await printDeckToPdf(activeDoc.content, {
          title: activeDoc.title,
          theme,
          splitMode,
        });
      } catch (err) {
        echoMessage(err instanceof Error ? `导出 PPT PDF 失败: ${err.message}` : '导出失败');
      }
    },
    [activeDoc, echoMessage, settings.theme]
  );

  const handleAction = useCallback(
    async (action: EditorActionId) => {
      switch (action) {
        // File
        case 'file.new':
          createDocument();
          editorRef.current?.focusEditor();
          return;
        case 'file.open':
          await handleOpenLocalFile();
          return;
        case 'file.openFolder':
          await handleOpenLocalFolder();
          return;
        case 'file.save':
          await handleSave();
          return;
        case 'file.exportMarkdown':
          if (activeDoc) {
            exportMarkdownFile(activeDoc.title, activeDoc.content);
            echoMessage(`Exported ${activeDoc.title}`);
          }
          return;
        case 'file.exportHtml':
          setExportModalOpen(true);
          return;
        case 'file.exportPptx':
          await handleExportPptx(settings.theme);
          return;
        case 'file.exportSlidesHtml':
          await handleExportSlidesHtml(settings.theme);
          return;
        case 'file.exportSlidesPdf':
          await handleExportSlidesPdf(settings.theme);
          return;
        case 'file.printPdf':
          if (activeDoc) {
            const { printDocument } = await import('./editor/export');
            await printDocument(activeDoc.title, activeDoc.content, settings.theme, {
              paragraphIndent: settings.paragraphFirstLineIndent,
              fontSize: settings.fontSize,
            });
          }
          return;

        // Edit clipboard helpers
        case 'edit.copyMarkdown':
          if (activeDoc) {
            const text = editorRef.current?.getSelectedText() || activeDoc.content;
            await navigator.clipboard?.writeText(text).catch(() => {});
            echoMessage(t('echo.copiedMd'));
          }
          return;
        case 'edit.copyHtml':
          if (activeDoc) {
            const text = editorRef.current?.getSelectedText() || activeDoc.content;
            const { renderMarkdownToHtml } = await import('./editor/export');
            const html = await renderMarkdownToHtml(text, { standalone: false });
            await navigator.clipboard?.writeText(html).catch(() => {});
            echoMessage(t('echo.copiedHtml'));
          }
          return;

        // Markdown Formatter
        case 'format.document':
          editorRef.current?.executeAction('format.document');
          echoMessage(t('echo.formattedDoc'));
          return;
        case 'format.cjkSpacing':
          editorRef.current?.executeAction('format.cjkSpacing');
          echoMessage(t('echo.formattedCjk'));
          return;

        // Table modal
        case 'block.table':
          setTableModalOpen(true);
          return;

        // View & Modes
        case 'view.toggleSidebar':
          if (isMobile) {
            setMobileSidebarOpen((v) => !v);
          } else {
            toggleSidebar();
          }
          return;
        case 'view.outline':
          toggleOutline();
          return;
        case 'view.files':
          updateSettings({ sidebarOpen: true, sidebarTab: 'files' });
          if (isMobile) setMobileSidebarOpen(true);
          return;
        case 'view.toggleSourceMode':
          setPresentationMode(false);
          toggleSourceMode();
          echoMessage(settings.sourceMode ? t('status.livePreview') : t('status.sourceMode'));
          return;
        case 'view.toggleLivePptSidebar':
          setPresentationMode(false);
          setLivePptOpen(!useWorkspaceStore.getState().livePptOpen);
          return;
        case 'view.togglePresentationMode':
          setPresentationLaunch({ slideIndex: 0, splitMode: 'auto' });
          setPresentationMode((v) => !v);
          return;
        case 'view.toggleFocusMode':
          toggleFocusMode();
          return;
        case 'view.toggleTypewriterMode':
          toggleTypewriterMode();
          return;
        case 'view.toggleZenMode': {
          setZenMode((prev) => {
            const next = !prev;
            if (next) {
              setPresentationMode(false);
              setWhiteboardMode(false);
              setMobileSidebarOpen(false);
              setMobileNotesOpen(false);
              requestAnimationFrame(() => editorRef.current?.focusEditor());
            } else if (document.fullscreenElement) {
              void document.exitFullscreen().catch(() => {});
            }
            return next;
          });
          return;
        }
        case 'view.toggleEmacsMode':
          toggleEmacsMode();
          return;
        case 'view.toggleWordWrap':
          updateSettings({ wordWrap: !settings.wordWrap });
          return;
        case 'view.toggleParagraphIndent': {
          const next = !settings.paragraphFirstLineIndent;
          updateSettings({ paragraphFirstLineIndent: next });
          echoMessage(
            next
              ? '已开启中文段落首行缩进（两汉字排版，不插空格）'
              : '已关闭中文段落首行缩进'
          );
          return;
        }
        case 'edit.searchWorkspace': {
          const sel = (editorRef.current?.getSelectedText() || '').trim();
          const seed = sel && !sel.includes('\n') && sel.length <= 64 ? sel : undefined;
          setGlobalSearchInitialQuery(seed);
          setGlobalSearchOpen(true);
          return;
        }
        case 'view.commandPalette':
          setPaletteOpen(true);
          return;
        case 'view.shortcuts':
          setShortcutsOpen(true);
          return;

        // Themes
        case 'theme.github':
        case 'theme.newsprint':
        case 'theme.night':
        case 'theme.vue':
        case 'theme.gothic':
        case 'theme.gemini':
        case 'theme.chatgpt': {
          const theme = action.replace('theme.', '') as TyporaTheme;
          setTheme(theme);
          echoMessage(`${t('menu.themes')}: ${theme}`);
          return;
        }

        // Everything else delegates directly to CodeMirror Markdown commands
        default:
          editorRef.current?.executeAction(action);
      }
    },
    [
      activeDoc,
      createDocument,
      echoMessage,
      handleOpenLocalFile,
      handleOpenLocalFolder,
      handleSave,
      handleExportPptx,
      handleExportSlidesHtml,
      handleExportSlidesPdf,
      isMobile,
      setTheme,
      settings.sourceMode,
      settings.theme,
      settings.wordWrap,
      t,
      toggleEmacsMode,
      toggleFocusMode,
      toggleSidebar,
      toggleOutline,
      toggleSourceMode,
      toggleTypewriterMode,
      updateSettings,
    ]
  );

  // Global window keyboard shortcuts (OS-aware macOS ⌘ vs Windows Ctrl, browser-safe & IME-safe)
  useEffect(() => {
    if (!currentUser) return;
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === ',') {
        e.preventDefault();
        setPreferencesTab('typography');
        setPreferencesOpen((v) => !v);
        return;
      }
      const action = matchTyporaDomShortcut(e, {
        emacsMode: settings.emacsMode,
        globalOnly: true,
      });
      if (!action) return;
      e.preventDefault();
      if (action === 'view.commandPalette') {
        setPaletteOpen((v) => !v);
        return;
      }
      if (action === 'edit.searchWorkspace') {
        setGlobalSearchOpen((v) => {
          if (!v) {
            const sel = (editorRef.current?.getSelectedText() || '').trim();
            const seed = sel && !sel.includes('\n') && sel.length <= 64 ? sel : undefined;
            setGlobalSearchInitialQuery(seed);
          }
          return !v;
        });
        return;
      }
      void handleAction(action);
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [currentUser, handleAction, settings.emacsMode]);

  const handlePaletteExecute = useCallback(
    (command: CommandDescriptor) => {
      setPaletteOpen(false);
      if (command.id === 'view.history' || command.emacsName === 'version-history') {
        void refreshTrashedDocs();
        setHistoryModalOpen(true);
        return;
      }
      if (command.id === 'view.account' || command.emacsName === 'account-settings') {
        setAccountModalOpen(true);
        return;
      }
      if (command.id === 'view.preferences' || command.emacsName === 'preferences') {
        setPreferencesTab('typography');
        setPreferencesOpen(true);
        return;
      }
      if (command.id === 'view.fonts' || command.emacsName === 'font-settings') {
        setPreferencesTab('fonts');
        setPreferencesOpen(true);
        return;
      }
      if (command.id.startsWith('emacs.')) {
        echoMessage(`Use ${command.emacsShortcut ?? command.emacsName} in editor`);
        editorRef.current?.focusEditor();
        return;
      }
      void handleAction(command.id as EditorActionId);
    },
    [handleAction, echoMessage, refreshTrashedDocs]
  );

  const allCommands = useMemo<CommandDescriptor[]>(
    () => [
      ...COMMAND_REGISTRY,
      {
        id: 'view.history',
        title: t('menu.versionHistory'),
        emacsName: 'version-history',
        category: 'File',
        description: 'Browse and restore immutable OSS document snapshots and deleted files',
      },
      {
        id: 'view.account',
        title: t('menu.account'),
        emacsName: 'account-settings',
        category: 'View',
        description: 'Manage profile, password, and (admin) workspace users',
      },
      {
        id: 'view.preferences',
        title: 'Preferences & Typography',
        emacsName: 'preferences',
        category: 'View',
        shortcut: isMacPlatform() ? '⌘,' : 'Ctrl+,',
        description: 'Configure paragraph indent (2em), font size, line height, and editor preferences',
      },
      {
        id: 'view.fonts',
        title: 'Font Settings (Chinese / English / Mono CDN)',
        emacsName: 'font-settings',
        category: 'View',
        description: 'Configure CJK, Latin, and Monospace fonts loaded directly from external CDNs',
      },
    ],
    [t]
  );

  const handleOpenHistory = useCallback(() => {
    void refreshTrashedDocs();
    setHistoryModalOpen(true);
  }, [refreshTrashedDocs]);

  const handleOpenContextMenuTarget = useCallback(
    (event: React.MouseEvent, target: ContextMenuTarget) => {
      event.preventDefault();
      event.stopPropagation();
      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        target,
      });
    },
    []
  );

  const handleAddNote = useCallback(
    (from: number, to: number) => {
      if (!activeDoc || to <= from) {
        echoMessage('Select text first to add a Note');
        return;
      }
      const { note, nextMarkdown } = createDocumentNote(activeDoc.content, from, to, '', 'amber');
      applyProgrammaticContent(activeDoc.id, nextMarkdown);
      setActiveNoteId(note.id);
      if (inlineMarginMode) {
        setShowMarginNotes(true);
      } else {
        setMobileNotesOpen(true);
      }
    },
    [activeDoc, applyProgrammaticContent, echoMessage, inlineMarginMode]
  );

  const handleAddUnknown = useCallback(
    (from: number, to: number) => {
      if (!activeDoc || to <= from) {
        echoMessage('请先选中不懂的内容');
        return;
      }
      // Deduplicate if the exact same range is already marked
      const existingSame = unknownItems.find(
        (item) => Math.abs(item.from - from) <= 1 && Math.abs(item.to - to) <= 1
      );
      if (existingSame) {
        setActiveNoteId(existingSame.note.id);
        setLeftRailMode('unknowns');
        if (!settings.outlineOpen) toggleOutline();
        echoMessage('该片段已在「我不懂的东西」列表中');
        return;
      }
      const { note, nextMarkdown } = createDocumentNote(
        activeDoc.content,
        from,
        to,
        '',
        'purple',
        'unknown'
      );
      applyProgrammaticContent(activeDoc.id, nextMarkdown);
      setActiveNoteId(note.id);
      echoMessage('已加入「我不懂的东西」');
    },
    [activeDoc, applyProgrammaticContent, echoMessage, settings.outlineOpen, toggleOutline, unknownItems]
  );

  const handleToggleOutlinePanel = useCallback(() => {
    if (settings.outlineOpen && leftRailMode === 'outline') {
      toggleOutline();
    } else {
      setLeftRailMode('outline');
      if (!settings.outlineOpen) {
        toggleOutline();
      }
    }
  }, [leftRailMode, settings.outlineOpen, toggleOutline]);

  const handleToggleUnknownsPanel = useCallback(() => {
    if (settings.outlineOpen && leftRailMode === 'unknowns') {
      toggleOutline();
    } else {
      setLeftRailMode('unknowns');
      if (!settings.outlineOpen) {
        toggleOutline();
      }
    }
  }, [leftRailMode, settings.outlineOpen, toggleOutline]);

  const handleToggleConceptsPanel = useCallback(() => {
    if (settings.outlineOpen && leftRailMode === 'concepts') {
      toggleOutline();
    } else {
      setLeftRailMode('concepts');
      if (!settings.outlineOpen) {
        toggleOutline();
      }
    }
  }, [leftRailMode, settings.outlineOpen, toggleOutline]);

  const handleJumpToUnknown = useCallback((item: UnknownBookmarkItem) => {
    setActiveNoteId(item.note.id);
    editorRef.current?.selectRangeAndScroll(item.from, item.to);
  }, []);

  const openSubpageIdInDrawer = useCallback((docId: string, push = false) => {
    setLivePptOpen(false);
    setSubpageStack((prev) => {
      if (!push || prev.length === 0) return [docId];
      if (prev[prev.length - 1] === docId) return prev;
      return [...prev.filter((id) => id !== docId), docId];
    });
  }, []);

  // Docks a full-view Concept Card tab back into the Right-Side Drawer and returns focus to the main document
  const handleDockConceptToDrawer = useCallback(
    (conceptDocId: string) => {
      const conceptDoc = documents.find((d) => d.id === conceptDocId);
      if (!conceptDoc) return;

      let targetMainId: string | null = null;
      const meta = getSubpageParentMeta(conceptDoc);
      if (meta.parentId && documents.some((d) => d.id === meta.parentId)) {
        targetMainId = meta.parentId;
      }
      if (!targetMainId) {
        // Prefer the most recent non-concept tab that is already open
        const openRegular = openTabIds.find((id) => {
          if (id === conceptDocId) return false;
          const d = documents.find((doc) => doc.id === id);
          return Boolean(d && !isSubpageDocument(d));
        });
        if (openRegular) targetMainId = openRegular;
      }
      if (!targetMainId) {
        // Fallback to any regular document in history or workspace
        for (let i = navHistory.index; i >= 0; i--) {
          const histId = navHistory.entries[i];
          const d = documents.find((doc) => doc.id === histId);
          if (d && d.id !== conceptDocId && !isSubpageDocument(d)) {
            targetMainId = d.id;
            break;
          }
        }
      }
      if (!targetMainId) {
        targetMainId =
          documents.find((d) => d.id !== conceptDocId && !isSubpageDocument(d))?.id ??
          null;
      }

      if (targetMainId) {
        setActiveDoc(targetMainId);
        if (openTabIds.includes(conceptDocId)) {
          closeTab(conceptDocId);
        }
      }
      openSubpageIdInDrawer(conceptDocId, false);
    },
    [closeTab, documents, navHistory, openSubpageIdInDrawer, openTabIds, setActiveDoc]
  );

  // ============================================================================
  // Concept Vault Anki FSRS-5 Spaced Repetition & Daily Push Engine
  // ============================================================================
  const dailyPushInfo = useMemo<{
    card: DailyPushCardItem | null;
    totalQueueCount: number;
  }>(() => {
    const now = Date.now();
    const conceptDocs = documents.filter((d) => isSubpageDocument(d));
    if (conceptDocs.length === 0) {
      return { card: null, totalQueueCount: 0 };
    }

    const candidates = conceptDocs.map((doc) => {
      const state = readConceptSrsState(doc.content);
      const summary = computeProficiencySummary(state, now);
      const backlinks = computeBacklinks(documents, doc);
      const parentMeta = getSubpageParentMeta(doc);
      const snippet = extractSubpagePreviewMarkdown(doc.content, 2)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
      return {
        docId: doc.id,
        displayName: getConceptDisplayName(doc.title),
        snippet,
        parentTitle: parentMeta.parentTitle,
        backlinkCount: backlinks.length,
        updatedAt: doc.updatedAt,
        state,
        summary,
      };
    });

    const ranked = rankConceptStudyQueue(candidates, { includeUpcoming: false });
    if (ranked.length === 0) {
      return { card: null, totalQueueCount: 0 };
    }

    const skippedSet = new Set(dailyPushState.skippedIds);
    const chosen = ranked.find((c) => !skippedSet.has(c.docId)) ?? ranked[0];
    return {
      card: {
        docId: chosen.docId,
        displayName: chosen.displayName,
        snippet: chosen.snippet,
        backlinkCount: chosen.backlinkCount,
        parentTitle: chosen.parentTitle,
        srsState: chosen.state,
        srsSummary: chosen.summary,
      },
      totalQueueCount: ranked.length,
    };
  }, [documents, dailyPushState.skippedIds]);

  const handleOpenConceptReview = useCallback((focusDocId?: string) => {
    setReviewFocusDocId(focusDocId ?? null);
    setReviewModalOpen(true);
  }, []);

  const handleGradeConcept = useCallback(
    (docId: string, rating: SrsRating) => {
      const target = documents.find((d) => d.id === docId);
      if (!target) return;

      const { outcome, nextMarkdown } = applyConceptReviewToMarkdown(
        target.content,
        rating,
        Date.now(),
        {
          title: target.title,
          createdAt: target.createdAt,
          updatedAt: target.updatedAt,
          tags: target.tags,
        }
      );

      applyProgrammaticContent(docId, nextMarkdown);
      setSrsUpdateSeq((n) => n + 1);

      setDailyPushState((prev) => {
        const reviewedIds = prev.reviewedIds.includes(docId)
          ? prev.reviewedIds
          : [...prev.reviewedIds, docId];
        const next: DailyConceptPushState = {
          ...prev,
          reviewedIds,
          skippedIds: prev.skippedIds.filter((id) => id !== docId),
        };
        saveDailyPushState(next);
        return next;
      });

      const intervalLabel = formatSrsInterval(outcome.intervalDays, 'zh-CN');
      echoMessage(
        `已记录「${getConceptDisplayName(target.title)}」记忆状态 · 下次复习：${intervalLabel}后`
      );
    },
    [applyProgrammaticContent, documents, echoMessage]
  );

  const handleResetConceptSrs = useCallback(
    (docId: string) => {
      const target = documents.find((d) => d.id === docId);
      if (!target) return;

      const nextMarkdown = resetConceptSrsInMarkdown(target.content, {
        title: target.title,
        createdAt: target.createdAt,
        updatedAt: target.updatedAt,
        tags: target.tags,
      });

      applyProgrammaticContent(docId, nextMarkdown);
      setSrsUpdateSeq((n) => n + 1);
      echoMessage(`已重置「${getConceptDisplayName(target.title)}」记忆进度`);
    },
    [applyProgrammaticContent, documents, echoMessage]
  );

  const handleDismissDailyPushToday = useCallback(() => {
    setDailyPushState((prev) => {
      const next: DailyConceptPushState = { ...prev, dismissed: true };
      saveDailyPushState(next);
      return next;
    });
  }, []);

  const handleSkipDailyPushCard = useCallback((docId: string) => {
    setDailyPushState((prev) => {
      const nextSkipped = prev.skippedIds.includes(docId)
        ? prev.skippedIds
        : [...prev.skippedIds, docId];
      // Cycle cleanly back to the first card once every card in the active pool has been visited
      const poolSize =
        dailyPushInfo.totalQueueCount > 0 ? dailyPushInfo.totalQueueCount : conceptCount;
      const resetIfExhausted =
        poolSize > 0 && nextSkipped.length >= poolSize ? [] : nextSkipped;
      const next: DailyConceptPushState = {
        ...prev,
        skippedIds: resetIfExhausted,
      };
      saveDailyPushState(next);
      return next;
    });
  }, [conceptCount, dailyPushInfo.totalQueueCount]);

  const handleOpenWikiLink = useCallback(
    (target: string, pushToStack = false) => {
      const cleanTarget = normalizeConceptTitle(target);
      if (!cleanTarget) return;

      const existing = resolveSubpageByTarget(documents, cleanTarget);
      if (existing) {
        if (existing.id === activeDoc?.id) {
          echoMessage(`当前已在「${getConceptDisplayName(existing.title)}」文档中`);
          return;
        }
        openSubpageIdInDrawer(existing.id, pushToStack);
        return;
      }

      const created = createSubpageDocument({
        title: cleanTarget,
        parentTitle: activeDoc?.title,
        parentId: activeDoc?.id,
      });
      openSubpageIdInDrawer(created.id, pushToStack);
      echoMessage(`已创建概念详解卡「${cleanTarget}」`);
    },
    [activeDoc?.id, activeDoc?.title, createSubpageDocument, documents, echoMessage, openSubpageIdInDrawer]
  );

  // Double-click (or Cmd/Ctrl+Click) on [[Concept]] pill opens/creates the Concept Card directly in a Workbench Tab
  const handleOpenWikiLinkInTab = useCallback(
    (target: string) => {
      const cleanTarget = normalizeConceptTitle(target);
      if (!cleanTarget) return;

      const existing = resolveSubpageByTarget(documents, cleanTarget);
      if (existing) {
        setSubpageStack([]);
        setActiveDoc(existing.id);
        return;
      }

      const created = createSubpageDocument({
        title: cleanTarget,
        parentTitle: activeDoc?.title,
        parentId: activeDoc?.id,
      });
      setSubpageStack([]);
      setActiveDoc(created.id);
      echoMessage(`已在新标签页创建概念卡「${cleanTarget}」`);
    },
    [activeDoc?.id, activeDoc?.title, createSubpageDocument, documents, echoMessage, setActiveDoc]
  );

  const handleCreateSubpageFromSelection = useCallback(
    (from: number, to: number, selectedText: string) => {
      if (!activeDoc) return;
      const text = selectedText.trim() || activeDoc.content.slice(from, to).trim();
      if (!text) return;

      const plan = inferSubpageFromSelection({
        selectedText: text,
        fullMarkdown: activeDoc.content,
        selectionFrom: from,
        selectionTo: to,
        unknownTerms: unknownItems.map((u) => u.note.quote),
      });
      setExtractModalState({ plan, from, to });
    },
    [activeDoc, unknownItems]
  );

  const handleConfirmSubpageExtract = useCallback(
    (payload: SubpageExtractConfirmPayload) => {
      if (!activeDoc || !extractModalState) return;
      const cleanTitle = normalizeConceptTitle(payload.title);
      if (!cleanTitle) return;

      let targetDoc = resolveSubpageByTarget(documents, cleanTitle);
      if (!targetDoc) {
        targetDoc = createSubpageDocument({
          title: cleanTitle,
          body: payload.body,
          parentTitle: activeDoc.title,
          parentId: activeDoc.id,
        });
      } else if (payload.appendIfExists && payload.body.trim()) {
        const appended = `${targetDoc.content.trimEnd()}\n\n${payload.body.trim()}\n`;
        applyProgrammaticContent(targetDoc.id, appended);
      }

      const extraction = applySubpageExtractionToMarkdown({
        markdown: activeDoc.content,
        selectionFrom: extractModalState.from,
        selectionTo: extractModalState.to,
        targetTitle: getConceptDisplayName(targetDoc.title),
        linkAboveTermRange: payload.linkAboveTerm
          ? extractModalState.plan.aboveTermMatch
          : null,
      });

      if (extraction.nextMarkdown !== activeDoc.content) {
        applyProgrammaticContent(activeDoc.id, extraction.nextMarkdown);
      }

      setExtractModalState(null);
      openSubpageIdInDrawer(targetDoc.id, false);
      echoMessage(`已关联概念详解卡 [[${getConceptDisplayName(targetDoc.title)}]]`);
    },
    [
      activeDoc,
      applyProgrammaticContent,
      createSubpageDocument,
      documents,
      echoMessage,
      extractModalState,
      openSubpageIdInDrawer,
    ]
  );

  const handleOpenUnknownConcept = useCallback(
    (item: UnknownBookmarkItem) => {
      if (!activeDoc) return;
      const cleanTitle = normalizeConceptTitle(item.note.quote);
      if (!cleanTitle) return;

      let targetDoc = resolveSubpageByTarget(documents, cleanTitle);
      if (!targetDoc) {
        targetDoc = createSubpageDocument({
          title: cleanTitle,
          parentTitle: activeDoc.title,
          parentId: activeDoc.id,
        });
      }

      const linkedTitle = getConceptDisplayName(targetDoc.title);
      const nextMarkdown = linkOccurrenceInMarkdown(
        activeDoc.content,
        item.from,
        item.to,
        linkedTitle
      );
      if (nextMarkdown !== activeDoc.content) {
        applyProgrammaticContent(activeDoc.id, nextMarkdown);
      }

      openSubpageIdInDrawer(targetDoc.id, false);
      echoMessage(`已打开概念详解卡 [[${linkedTitle}]]`);
    },
    [
      activeDoc,
      applyProgrammaticContent,
      createSubpageDocument,
      documents,
      echoMessage,
      openSubpageIdInDrawer,
    ]
  );

  const handleResizeSubpageWidth = useCallback((nextWidth: number) => {
    setSubpageDrawerWidth(nextWidth);
    try {
      window.localStorage.setItem('typomark-subpage-width', String(nextWidth));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleUpdateNote = useCallback(
    (noteId: string, patch: Partial<Pick<DocumentNote, 'comment' | 'color' | 'resolved'>>) => {
      if (!activeDoc) return;
      const nextMarkdown = updateDocumentNote(activeDoc.content, noteId, patch);
      if (nextMarkdown !== activeDoc.content) {
        applyProgrammaticContent(activeDoc.id, nextMarkdown);
      }
    },
    [activeDoc, applyProgrammaticContent]
  );

  const handleDeleteNote = useCallback(
    (noteId: string) => {
      if (!activeDoc) return;
      const nextMarkdown = deleteDocumentNote(activeDoc.content, noteId);
      if (nextMarkdown !== activeDoc.content) {
        applyProgrammaticContent(activeDoc.id, nextMarkdown);
      }
      setActiveNoteId((prev) => (prev === noteId ? null : prev));
    },
    [activeDoc, applyProgrammaticContent]
  );

  const handleSelectNote = useCallback(
    (noteId: string, jumpToEditor = true) => {
      setActiveNoteId(noteId);
      if (inlineMarginMode) {
        setShowMarginNotes(true);
      } else if (!jumpToEditor) {
        setMobileNotesOpen(true);
      }
      if (!jumpToEditor || !activeDoc) return;
      const note = docNotes.find((n) => n.id === noteId);
      if (!note) return;
      const range = findNoteAnchorInDoc(activeDoc.content, note);
      if (range) {
        editorRef.current?.selectRangeAndScroll(range.from, range.to);
      }
    },
    [activeDoc, docNotes, inlineMarginMode]
  );

  const handleChangeFrontmatter = useCallback(
    (nextData: FrontmatterData) => {
      if (!activeDoc) return;
      const nextContent = upsertFrontmatter(activeDoc.content, nextData);
      const cleanTitle = nextData.title.trim();
      const nextFileTitle = cleanTitle
        ? cleanTitle.endsWith('.md')
          ? cleanTitle
          : `${cleanTitle}.md`
        : activeDoc.title;
      applyProgrammaticContent(activeDoc.id, nextContent, {
        title: nextFileTitle,
        tags: nextData.tags,
      });
    },
    [activeDoc, applyProgrammaticContent]
  );

  const handleJumpToHeading = useCallback((item: OutlineItem) => {
    editorRef.current?.jumpToLine(item.line, item.id.startsWith('__doc_title__'));
  }, []);

  // Execute cross-document jump after activeDoc switches from GlobalSearchModal
  useEffect(() => {
    const pending = pendingSearchJumpRef.current;
    if (!pending || !activeDoc || activeDoc.id !== pending.docId) return;
    pendingSearchJumpRef.current = null;
    const raf = requestAnimationFrame(() => {
      if (pending.to > pending.from) {
        editorRef.current?.selectRangeAndScroll(pending.from, pending.to);
      } else {
        editorRef.current?.jumpToLine(pending.line);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [activeDoc?.id]);

  const handleGlobalSearchJump = useCallback(
    (docId: string, from: number, to: number, line: number) => {
      if (activeDoc?.id === docId) {
        if (to > from) {
          editorRef.current?.selectRangeAndScroll(from, to);
        } else {
          editorRef.current?.jumpToLine(line);
        }
        return;
      }
      pendingSearchJumpRef.current = { docId, from, to, line };
      setActiveDoc(docId);
    },
    [activeDoc?.id, setActiveDoc]
  );

  const handleJumpToBacklink = useCallback(
    (item: BacklinkItem) => {
      handleGlobalSearchJump(item.docId, item.from, item.to, item.line);
    },
    [handleGlobalSearchJump]
  );

  // Notify user gently when a new offline Service Worker version is ready
  useEffect(() => {
    const onSwUpdate = (event: Event) => {
      const custom = event as CustomEvent<{ applyUpdate?: () => void }>;
      toast('发现新版本 / Update ready', {
        description: '点击刷新即可加载最新版本的 OhMyMarkdown（不影响已保存数据）。',
        duration: 12_000,
        action: {
          label: '立即刷新',
          onClick: () => {
            if (custom.detail?.applyUpdate) {
              custom.detail.applyUpdate();
            } else {
              window.location.reload();
            }
          },
        },
      });
    };
    window.addEventListener('ohmymarkdown:sw-updated', onSwUpdate);
    return () => window.removeEventListener('ohmymarkdown:sw-updated', onSwUpdate);
  }, []);

  const effectiveZenMode = zenMode && Boolean(activeDoc) && !whiteboardMode && !presentationMode;
  const effectiveSidebarOpen = effectiveZenMode
    ? false
    : isMobile
      ? mobileSidebarOpen
      : settings.sidebarOpen;

  const exitZenMode = useCallback(() => {
    setZenMode(false);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    requestAnimationFrame(() => editorRef.current?.focusEditor());
  }, []);

  // Double-press Escape within 450ms exits Zen Mode cleanly without interfering with single-Esc UI dismissal
  useEffect(() => {
    if (!effectiveZenMode) {
      lastZenEscRef.current = 0;
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (
        paletteOpen ||
        globalSearchOpen ||
        shortcutsOpen ||
        tableModalOpen ||
        exportModalOpen ||
        historyModalOpen ||
        accountModalOpen ||
        preferencesOpen ||
        Boolean(contextMenu) ||
        emacsStatus.minibufferMode !== 'none'
      ) {
        lastZenEscRef.current = 0;
        return;
      }
      const now = Date.now();
      if (now - lastZenEscRef.current <= 450) {
        lastZenEscRef.current = 0;
        e.preventDefault();
        exitZenMode();
      } else {
        lastZenEscRef.current = now;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    effectiveZenMode,
    paletteOpen,
    globalSearchOpen,
    shortcutsOpen,
    tableModalOpen,
    exportModalOpen,
    historyModalOpen,
    accountModalOpen,
    preferencesOpen,
    contextMenu,
    emacsStatus.minibufferMode,
    exitZenMode,
  ]);

  let body: React.ReactNode;

  // 1. Checking session cookie
  if (!authChecked) {
    body = (
      <div
        className="w-screen flex items-center justify-center text-sm"
        style={{
          height: 'var(--app-height, 100dvh)',
          backgroundColor: 'var(--bg-color)',
          color: 'var(--muted-text-color)',
        }}
      >
        Loading OhMyMarkdown…
      </div>
    );
  } else if (!currentUser) {
    // 2. Unauthenticated -> Standard Auth Gate (Login / First-Run Admin Setup)
    body = (
      <AppErrorBoundary level="app" title="登录界面加载异常">
        <Suspense
          fallback={
            <div
              className="w-screen flex items-center justify-center text-sm"
              style={{
                height: 'var(--app-height, 100dvh)',
                backgroundColor: 'var(--bg-color)',
                color: 'var(--muted-text-color)',
              }}
            >
              Loading OhMyMarkdown…
            </div>
          }
        >
          <AuthScreen
            needsSetup={needsSetup}
            allowRegistration={allowRegistration}
            onAuthenticated={(user) => {
              setNeedsSetup(false);
              setCurrentUser(user);
              try {
                window.localStorage.setItem('typomark-offline-user', JSON.stringify(user));
              } catch {
                // Ignore
              }
            }}
          />
        </Suspense>
      </AppErrorBoundary>
    );
  } else if (!initialized) {
    // 3. Hydrating authenticated user's isolated OSS workspace
    body = (
      <div
        className="w-screen flex items-center justify-center text-sm"
        style={{
          height: 'var(--app-height, 100dvh)',
          backgroundColor: 'var(--bg-color)',
          color: 'var(--muted-text-color)',
        }}
      >
        Syncing workspace…
      </div>
    );
  } else {
    body = (
    <div
      className="w-screen flex flex-col overflow-clip select-none relative"
      style={{
        height: 'var(--app-height, 100dvh)',
        backgroundColor: 'var(--bg-color)',
        color: 'var(--text-color)',
      }}
    >
      {/* Minimal Typora Top Menu Bar (hidden cleanly in Zen Mode) */}
      {!effectiveZenMode ? (
      <MenuBar
        activeDoc={activeDoc}
        settings={{ ...settings, sidebarOpen: effectiveSidebarOpen }}
        isDirty={isDirty}
        lastSavedAt={lastSavedAt}
        syncStatus={syncStatus}
        currentUser={currentUser}
        onAction={(action) => void handleAction(action)}
        onRenameDoc={renameDocument}
        onSetTheme={setTheme}
        onChangeFontSize={(fontSize) => updateSettings({ fontSize })}
        onOpenCommandPalette={() => setPaletteOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenHistory={handleOpenHistory}
        onOpenAccount={() => {
          setAccountModalTab('account');
          setAccountModalOpen(true);
        }}
        onOpenGitHub={() => {
          setAccountModalTab('github');
          setAccountModalOpen(true);
        }}
        onOpenPreferences={(tab = 'typography') => {
          setPreferencesTab(tab);
          setPreferencesOpen(true);
        }}
        presentationMode={presentationMode}
        livePptOpen={livePptOpen}
        whiteboardMode={whiteboardMode}
        zenMode={effectiveZenMode}
        onShareDoc={!whiteboardMode && activeDoc ? () => setShareDocId(activeDoc.id) : undefined}
        onSelectViewMode={(mode) => {
          if (mode === 'whiteboard') {
            if (activeDoc && !whiteboardMode) {
              const sel = editorRef.current?.getSelectionRange();
              if (sel) {
                savedMarkdownCursorRef.current = {
                  docId: activeDoc.id,
                  from: sel.from,
                  to: sel.to,
                };
              }
            }
            setWhiteboardInitialId(null);
            setWhiteboardReturnDocTitle(null);
            setPresentationMode(false);
            setWhiteboardMode(true);
            return;
          }
          setWhiteboardMode(false);
          setWhiteboardInitialId(null);
          setWhiteboardReturnDocTitle(null);
          if (mode === 'ppt') {
            setPresentationMode(true);
          } else if (mode === 'source') {
            setPresentationMode(false);
            if (!settings.sourceMode) toggleSourceMode();
          } else {
            setPresentationMode(false);
            if (settings.sourceMode) toggleSourceMode();
          }
        }}
      />
      ) : null}

      {/* Minimalist Top-Edge Hover HUD when Zen Mode is active */}
      {effectiveZenMode && activeDoc ? (
        <ZenModeHud
          active={effectiveZenMode}
          docTitle={activeDoc.title}
          isDirty={isDirty}
          stats={stats}
          focusMode={settings.focusMode}
          typewriterMode={settings.typewriterMode}
          isMobile={isMobile}
          onToggleFocusMode={toggleFocusMode}
          onToggleTypewriterMode={toggleTypewriterMode}
          onExitZenMode={exitZenMode}
        />
      ) : null}

      {/* Non-intrusive Sync Conflict Safety Banner */}
      {syncStatus.state === 'conflict' && syncStatus.conflictDoc ? (
        <div
          className="px-3 md:px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2 md:gap-3 border-b"
          style={{
            backgroundColor: 'rgba(245, 158, 11, 0.12)',
            borderColor: 'rgba(245, 158, 11, 0.35)',
            color: 'var(--text-color)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Warning size={16} weight="duotone" className="shrink-0 text-amber-500" />
            <span className="truncate">
              <strong>{t('modals.conflictTitle')}:</strong> {t('modals.conflictDesc')}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void resolveConflict('load-server')}
              className="px-2.5 py-1.5 md:py-1 rounded border text-xs font-medium cursor-pointer hover:opacity-90"
              style={{
                borderColor: 'var(--border-color)',
                backgroundColor: 'var(--panel-bg-color)',
              }}
            >
              {t('modals.loadLatest')}
            </button>
            <button
              type="button"
              onClick={() => void resolveConflict('keep-mine')}
              className="px-2.5 py-1.5 md:py-1 rounded text-xs font-medium cursor-pointer hover:opacity-90"
              style={{
                backgroundColor: 'var(--accent-color)',
                color: 'var(--accent-fg, #ffffff)',
              }}
            >
              {t('modals.keepMine')}
            </button>
          </div>
        </div>
      ) : null}

      {/* Dedicated Excalidraw Whiteboard Studio (Isolated from Markdown Docs) OR Markdown Workspace */}
      {whiteboardMode ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <AppErrorBoundary level="panel" title="Excalidraw 白板加载异常">
            <Suspense
              fallback={
                <div
                  className="flex-1 flex items-center justify-center text-sm"
                  style={{ color: 'var(--ui-ink-muted)' }}
                >
                  正在加载 Excalidraw 白板工作室…
                </div>
              }
            >
              <WhiteboardStudio
                isDark={settings.theme === 'night'}
                hasActiveMarkdownDoc={Boolean(activeDoc)}
                initialBoardId={whiteboardInitialId}
                returnDocTitle={whiteboardReturnDocTitle}
                onExitToMarkdown={() => {
                  setWhiteboardMode(false);
                  setWhiteboardInitialId(null);
                  setWhiteboardReturnDocTitle(null);
                }}
                onInsertWhiteboardEmbed={
                  activeDoc
                    ? ({ id, title }) => {
                        const saved = savedMarkdownCursorRef.current;
                        const from =
                          saved && saved.docId === activeDoc.id
                            ? saved.from
                            : activeDoc.content.length;
                        const to =
                          saved && saved.docId === activeDoc.id
                            ? saved.to
                            : activeDoc.content.length;
                        const md = buildWhiteboardMarkdown(title, id);
                        const { nextContent, cursorPos } = spliceBlockAtCursor(
                          activeDoc.content,
                          from,
                          to,
                          md
                        );
                        updateDocumentContentById(activeDoc.id, nextContent);
                        saveDocViewport(activeDoc.id, {
                          anchor: cursorPos,
                          head: cursorPos,
                          scrollTop: docViewports[activeDoc.id]?.scrollTop ?? 0,
                          updatedAt: Date.now(),
                        });
                        savedMarkdownCursorRef.current = {
                          docId: activeDoc.id,
                          from: cursorPos,
                          to: cursorPos,
                        };
                        setWhiteboardMode(false);
                        setWhiteboardInitialId(null);
                        setWhiteboardReturnDocTitle(null);
                        toast.success(`已在光标位置嵌入白板「${title}」`);
                      }
                    : undefined
                }
                onInsertPngIntoMarkdown={
                  activeDoc
                    ? async (blob, boardTitle) => {
                        const safeFile = `${
                          boardTitle.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 48) || 'whiteboard'
                        }.png`;
                        const uploaded = await uploadMediaDirectToOss(
                          blob,
                          safeFile,
                          uploadImageAsset
                        );
                        const alt = boardTitle.replace(/[\[\]]/g, '').trim() || 'whiteboard';
                        const saved = savedMarkdownCursorRef.current;
                        const from =
                          saved && saved.docId === activeDoc.id
                            ? saved.from
                            : activeDoc.content.length;
                        const to =
                          saved && saved.docId === activeDoc.id
                            ? saved.to
                            : activeDoc.content.length;
                        const { nextContent, cursorPos } = spliceBlockAtCursor(
                          activeDoc.content,
                          from,
                          to,
                          `![${alt}](${uploaded.url})`
                        );
                        updateDocumentContentById(activeDoc.id, nextContent);
                        saveDocViewport(activeDoc.id, {
                          anchor: cursorPos,
                          head: cursorPos,
                          scrollTop: docViewports[activeDoc.id]?.scrollTop ?? 0,
                          updatedAt: Date.now(),
                        });
                        savedMarkdownCursorRef.current = {
                          docId: activeDoc.id,
                          from: cursorPos,
                          to: cursorPos,
                        };
                        setWhiteboardMode(false);
                        setWhiteboardInitialId(null);
                        setWhiteboardReturnDocTitle(null);
                        toast.success(`已将白板「${boardTitle}」PNG 插入当前光标位置`);
                      }
                    : undefined
                }
              />
            </Suspense>
          </AppErrorBoundary>
        </div>
      ) : (
      <>
      {/* Main Split Workspace: Collapsible Left Sidebar (Drawer on Mobile) + Seamless Typora Canvas */}
      <div className="flex-1 min-h-0 flex overflow-clip">
        <Sidebar
          open={effectiveSidebarOpen}
          isMobile={isMobile}
          width={settings.sidebarWidth}
          documents={documents}
          folders={allFolders}
          activeDocId={activeDoc?.id ?? ''}
          expandedFolders={expandedFolders}
          onExpandedFoldersChange={setExpandedFolders}
          pinnedDocIds={pinnedDocIds}
          favoriteDocIds={favoriteDocIds}
          onTogglePinDoc={(docId) => {
            const pinned = togglePinDocument(docId);
            echoMessage(pinned ? '已置顶文档' : '已取消置顶');
          }}
          onToggleFavoriteDoc={(docId) => {
            const fav = toggleFavoriteDocument(docId);
            echoMessage(fav ? '已加入收藏夹' : '已移出收藏夹');
          }}
          onClose={() => setMobileSidebarOpen(false)}
          onOpenGlobalSearch={(initialQuery) => {
            setGlobalSearchInitialQuery(initialQuery?.trim() || undefined);
            setGlobalSearchOpen(true);
            if (isMobile) setMobileSidebarOpen(false);
          }}
          onResizeWidth={(width) => updateSettings({ sidebarWidth: width })}
          onSelectDoc={setActiveDoc}
          onCreateDoc={(folder?: string) => {
            createDocument(undefined, folder);
            if (isMobile) setMobileSidebarOpen(false);
          }}
          onCreateFolder={(name) => {
            void createFolder(name);
            echoMessage(`Folder "${name}" created`);
          }}
          onRenameFolder={(from, to) => {
            void renameFolder(from, to);
            echoMessage(`Renamed folder "${from}" → "${to}"`);
          }}
          onDeleteFolder={(name) => {
            void deleteFolder(name);
            echoMessage(`Deleted folder "${name}"`);
          }}
          onImportDocs={() => setExportModalOpen(true)}
          onRenameDoc={renameDocument}
          onDuplicateDoc={duplicateDocument}
          onDeleteDoc={deleteDocument}
          onDeleteDocs={(docIds) => {
            const count = deleteDocuments(docIds);
            if (count > 0) {
              echoMessage(`Deleted ${count} document(s)`);
            }
          }}
          onMoveDocToFolder={(docId, folder) => {
            moveDocumentToFolder(docId, folder);
            echoMessage(folder ? `Moved to ${folder}` : '已移至根目录');
          }}
          onMoveDocsToFolder={(docIds, folder) => {
            const count = moveDocumentsToFolder(docIds, folder);
            if (count > 0) {
              echoMessage(
                folder ? `Moved ${count} document(s) to ${folder}` : `已将 ${count} 篇文档移至根目录`
              );
            }
          }}
          onOpenSubpage={(docId) => openSubpageIdInDrawer(docId, false)}
          onCreateSubpage={(title) => handleOpenWikiLink(title, false)}
          onStartConceptReview={handleOpenConceptReview}
          activeSubpageId={activeSubpageId}
          clearSelectionSeq={clearSelectionSeq}
          onContextMenuTarget={handleOpenContextMenuTarget}
          externalRenameDocId={externalRenameDocId}
          onExternalRenameHandled={() => setExternalRenameDocId(null)}
          externalRenameFolder={externalRenameFolder}
          onExternalRenameFolderHandled={() => setExternalRenameFolder(null)}
          externalCreateSubfolderParent={externalCreateSubfolderParent}
          onExternalCreateSubfolderHandled={() => setExternalCreateSubfolderParent(null)}
        />

        <main
          className="flex-1 min-w-0 h-full flex flex-col overflow-clip select-text relative"
          style={
            {
              '--editor-max-width': `${settings.maxEditorWidth}px`,
            } as React.CSSProperties
          }
          onTouchStart={(e) => {
            if (!isMobile || mobileSidebarOpen || e.touches.length !== 1) return;
            const touch = e.touches[0];
            if (touch.clientX <= 28) {
              edgeSwipeRef.current = { x: touch.clientX, y: touch.clientY };
            }
          }}
          onTouchEnd={(e) => {
            if (!edgeSwipeRef.current || e.changedTouches.length === 0) return;
            const touch = e.changedTouches[0];
            const dx = touch.clientX - edgeSwipeRef.current.x;
            const dy = Math.abs(touch.clientY - edgeSwipeRef.current.y);
            edgeSwipeRef.current = null;
            if (dx > 50 && dy < 70) {
              setMobileSidebarOpen(true);
            }
          }}
        >
          {activeDoc && presentationMode ? (
            <AppErrorBoundary
              level="panel"
              title="PPT 演示视图出现异常"
              resetKeys={[activeDoc.id, presentationMode]}
            >
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-sm opacity-70">
                    Loading Presentation…
                  </div>
                }
              >
                <PresentationView
                  markdown={activeDoc.content}
                  documentTitle={activeDoc.title}
                  theme={settings.theme}
                  isMobile={isMobile}
                  initialSlideIndex={presentationLaunch.slideIndex}
                  initialSplitMode={presentationLaunch.splitMode}
                  onExit={() => setPresentationMode(false)}
                  onExportPptx={(splitMode) => handleExportPptx(settings.theme, splitMode)}
                  onExportSlidesHtml={(splitMode) => handleExportSlidesHtml(settings.theme, splitMode)}
                  onExportSlidesPdf={(splitMode) => handleExportSlidesPdf(settings.theme, splitMode)}
                />
              </Suspense>
            </AppErrorBoundary>
          ) : (
            <>
              {!effectiveZenMode && !settings.focusMode && !isKeyboardOpen ? (
                <DocumentTabBar
                  documents={documents}
                  openTabIds={openTabIds}
                  pinnedTabIds={pinnedTabIds}
                  activeDocId={activeDoc?.id ?? ''}
                  isDirty={isDirty}
                  canGoBack={canNavigateBack(navHistory)}
                  canGoForward={canNavigateForward(navHistory)}
                  isMobile={isMobile}
                  onSelectTab={setActiveDoc}
                  onGoHome={() => {
                    setSubpageStack([]);
                    goHome();
                  }}
                  onCloseTab={closeTab}
                  onCloseAllTabs={() => {
                    setSubpageStack([]);
                    closeAllTabs();
                    echoMessage('已关闭全部标签页，回到首页');
                  }}
                  onCloseOtherTabs={closeOtherTabs}
                  onCloseTabsToRight={closeTabsToRight}
                  onTogglePinTab={(id) => {
                    const pinned = togglePinTab(id);
                    echoMessage(pinned ? '已固定标签页' : '已取消固定标签页');
                  }}
                  onReorderTabs={reorderTabs}
                  onCreateNewDoc={() => createDocument()}
                  onNavigateBack={() => {
                    navigateBack();
                  }}
                  onNavigateForward={() => {
                    navigateForward();
                  }}
                  onDockConceptToDrawer={handleDockConceptToDrawer}
                />
              ) : null}
              {activeDoc ? (
                <>
                  {!effectiveZenMode && !settings.focusMode && !isKeyboardOpen ? (
                    <FrontmatterPanel
                  doc={activeDoc}
                  allFolders={allFolders}
                  allTags={allTags}
                  authorDefault={currentUser?.displayName || currentUser?.username}
                  notesCount={docNotes.filter((n) => !n.resolved).length}
                  notesOpen={
                    inlineMarginMode
                      ? showMarginNotes && docNotes.length > 0
                      : mobileNotesOpen
                  }
                  onToggleNotes={() => {
                    if (inlineMarginMode) {
                      setShowMarginNotes((v) => !v);
                    } else {
                      setMobileNotesOpen((v) => !v);
                    }
                  }}
                  outlineOpen={settings.outlineOpen && leftRailMode === 'outline'}
                  outlineCount={outline.length}
                  onToggleOutline={handleToggleOutlinePanel}
                  unknownsOpen={settings.outlineOpen && leftRailMode === 'unknowns'}
                  unknownCount={unknownItems.filter((item) => !item.note.resolved).length}
                  onToggleUnknowns={handleToggleUnknownsPanel}
                  conceptsOpen={settings.outlineOpen && leftRailMode === 'concepts'}
                  conceptsCount={conceptCount}
                  onToggleConcepts={handleToggleConceptsPanel}
                  parentDoc={activeConceptParentDoc}
                  onJumpToParentDoc={(docId) => setActiveDoc(docId)}
                  onDockConceptToDrawer={handleDockConceptToDrawer}
                  isPinned={pinnedDocIds.includes(activeDoc.id)}
                  isFavorited={favoriteDocIds.includes(activeDoc.id)}
                  onTogglePin={() => {
                    const pinned = togglePinDocument(activeDoc.id);
                    echoMessage(pinned ? '已置顶当前文档' : '已取消置顶');
                  }}
                  onToggleFavorite={() => {
                    const fav = toggleFavoriteDocument(activeDoc.id);
                    echoMessage(fav ? '已加入收藏夹' : '已移出收藏夹');
                  }}
                  onMoveFolder={(folder) => {
                    moveDocumentToFolder(activeDoc.id, folder);
                    echoMessage(folder ? `Moved to ${folder}` : '已移至根目录');
                  }}
                  onChangeFrontmatter={handleChangeFrontmatter}
                  onRenameTitle={(nextTitle) => renameDocument(activeDoc.id, nextTitle)}
                  onChangeTags={(tags) => setDocumentTags(activeDoc.id, tags)}
                />
              ) : null}
              {!effectiveZenMode &&
              !settings.focusMode &&
              !isKeyboardOpen &&
              !dailyPushState.dismissed &&
              dailyPushInfo.card ? (
                <DailyConceptPushBanner
                  card={dailyPushInfo.card}
                  totalQueueCount={dailyPushInfo.totalQueueCount}
                  reviewedTodayCount={dailyPushState.reviewedIds.length}
                  canSwitchAnother={dailyPushInfo.totalQueueCount > 1}
                  onStartReview={(docId) => handleOpenConceptReview(docId)}
                  onOpenCard={(docId) => openSubpageIdInDrawer(docId, false)}
                  onSkipToNext={handleSkipDailyPushCard}
                  onDismissToday={handleDismissDailyPushToday}
                />
              ) : null}
              <AppErrorBoundary
                level="editor"
                rawMarkdown={activeDoc.content}
                resetKeys={[activeDoc.id, settings.sourceMode]}
              >
                <TyporaEditor
                ref={editorRef}
                docId={activeDoc.id}
                docTitle={activeDoc.title}
                onRenameTitle={(nextTitle) => {
                  const trimmed = nextTitle.trim();
                  if (!trimmed) return;
                  const nextFileTitle = trimmed.endsWith('.md') ? trimmed : `${trimmed}.md`;
                  if (nextFileTitle !== activeDoc.title) {
                    renameDocument(activeDoc.id, nextFileTitle);
                  }
                }}
                content={activeDoc.content}
                remoteUpdateSeq={remoteUpdateSeq}
                docViewports={docViewports}
                viewportHydratedSeq={viewportHydratedSeq}
                onViewportChange={saveDocViewport}
                settings={settings}
                activeNoteId={activeNoteId}
                notes={docNotes}
                showMarginNotes={showMarginNotes}
                outline={outline}
                unknownItems={unknownItems}
                leftRailMode={leftRailMode}
                activeLine={activeLine}
                outlineOpen={settings.outlineOpen}
                onToggleOutline={toggleOutline}
                onJumpToHeading={handleJumpToHeading}
                onJumpToUnknown={handleJumpToUnknown}
                onOpenUnknownConcept={handleOpenUnknownConcept}
                onToggleUnknownResolved={(id, resolved) => handleUpdateNote(id, { resolved })}
                onDeleteUnknown={handleDeleteNote}
                isMobile={isMobile}
                isKeyboardOpen={isKeyboardOpen}
                livePptOpen={effectiveZenMode ? false : livePptOpen}
                zenMode={effectiveZenMode}
                contextMenuOpen={Boolean(contextMenu)}
                allDocuments={documents}
                existingWikiTargets={existingWikiTargets}
                onOpenWikiLink={(target) => handleOpenWikiLink(target, false)}
                onOpenWikiLinkInTab={handleOpenWikiLinkInTab}
                onOpenWikiLinkFull={(targetDocId) => {
                  setSubpageStack([]);
                  setActiveDoc(targetDocId);
                }}
                onCreateSubpage={handleCreateSubpageFromSelection}
                onAddNote={handleAddNote}
                onAddUnknown={handleAddUnknown}
                onClickNote={(noteId, kind) => {
                  setActiveNoteId(noteId);
                  if (kind === 'unknown') {
                    setLeftRailMode('unknowns');
                    if (!settings.outlineOpen) {
                      toggleOutline();
                    }
                    return;
                  }
                  if (inlineMarginMode) {
                    setShowMarginNotes(true);
                  } else {
                    setMobileNotesOpen(true);
                  }
                }}
                onSelectNote={handleSelectNote}
                onUpdateNote={handleUpdateNote}
                onDeleteNote={handleDeleteNote}
                onClearActiveNote={() => setActiveNoteId(null)}
                onMarginModeChange={setInlineMarginMode}
                onEditorContextMenu={(event, selection) => {
                  setContextMenu({
                    x: event.clientX,
                    y: event.clientY,
                    target: {
                      kind: 'editor',
                      hasSelection: selection.to > selection.from,
                      selectedText: selection.text,
                      selectionFrom: selection.from,
                      selectionTo: selection.to,
                      orderedListInfo: selection.orderedListInfo ?? null,
                    },
                  });
                }}
                onChange={updateActiveDocContent}
                onActiveLineChange={setActiveLine}
                onEmacsStatusChange={setEmacsStatus}
                onAction={(action) => void handleAction(action)}
                onOpenCommandPalette={() => setPaletteOpen(true)}
                onOpenGlobalSearch={(initialQuery) => {
                  setGlobalSearchInitialQuery(initialQuery?.trim() || undefined);
                  setGlobalSearchOpen(true);
                }}
                onOpenShortcuts={() => setShortcutsOpen(true)}
                onSwitchBuffer={handleSwitchBuffer}
                onCreateWhiteboard={async () => {
                  try {
                    const baseTitle = activeDoc?.title
                      ? `${activeDoc.title} · 白板`
                      : '未命名白板';
                    const created = await whiteboardApi.create({ title: baseTitle });
                    toast.success(`已创建空白白板「${created.title}」，点击卡片即可进入绘制`);
                    return { id: created.id, title: created.title };
                  } catch (err) {
                    toast.error(
                      err instanceof Error ? `创建白板失败：${err.message}` : '创建白板失败'
                    );
                    return null;
                  }
                }}
                onOpenWhiteboard={(boardId) => {
                  if (activeDoc) {
                    const sel = editorRef.current?.getSelectionRange();
                    if (sel) {
                      savedMarkdownCursorRef.current = {
                        docId: activeDoc.id,
                        from: sel.from,
                        to: sel.to,
                      };
                    }
                  }
                  setWhiteboardInitialId(boardId);
                  setWhiteboardReturnDocTitle(activeDoc?.title ?? '当前笔记');
                  setPresentationMode(false);
                  setWhiteboardMode(true);
                }}
                onUploadImage={async (file, filename) => {
                  try {
                    const result = await uploadMediaDirectToOss(
                      file,
                      filename,
                      uploadImageAsset
                    );
                    if (result.isImage && result.wasCompressed) {
                      echoMessage(
                        `已压缩 ${formatFileSize(result.originalBytes)} → ${formatFileSize(
                          result.uploadedBytes
                        )}，直传 OSS 成功`
                      );
                    } else if (result.isImage) {
                      echoMessage(
                        `图片已直传 OSS (${formatFileSize(result.uploadedBytes)})`
                      );
                    } else {
                      echoMessage(
                        `附件 ${result.filename} (${formatFileSize(
                          result.uploadedBytes
                        )}) 已直传 OSS`
                      );
                    }
                    return result;
                  } catch (err) {
                    echoMessage(
                      err instanceof Error ? `上传失败: ${err.message}` : '上传失败'
                    );
                    throw err;
                  }
                }}
                  onDropMarkdownFiles={(files) => {
                    importDocuments(files.map((f) => ({ ...f, folder: 'Dropped' })));
                    echoMessage(`Imported ${files.length} file(s)`);
                  }}
                />
              </AppErrorBoundary>
                </>
              ) : (
                <WorkspaceHomeView
                  documents={documents}
                  pinnedDocIds={pinnedDocIds}
                  favoriteDocIds={favoriteDocIds}
                  reviewedTodayCount={dailyPushState.reviewedIds.length}
                  skippedPushIds={dailyPushState.skippedIds}
                  userDisplayName={currentUser?.displayName || currentUser?.username}
                  onOpenDocumentInTab={(docId) => {
                    setSubpageStack([]);
                    setActiveDoc(docId);
                  }}
                  onOpenConceptInDrawer={(docId) => openSubpageIdInDrawer(docId, false)}
                  onStartConceptReview={handleOpenConceptReview}
                  onGradeConcept={handleGradeConcept}
                  onSkipDailyConcept={handleSkipDailyPushCard}
                  onCreateNewDoc={() => createDocument()}
                  onCreateNewConcept={(title) => handleOpenWikiLinkInTab(title)}
                  onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
                />
              )}
            </>
          )}
        </main>

        {/* Right-Side Atomic Concept Card / Subpage Editor Drawer (smooth spring enter & exit) */}
        <AnimatePresence initial={false}>
          {activeSubpageDoc && !presentationMode && !effectiveZenMode ? (
            <motion.div
              key="subpage-drawer-slot"
              initial={isMobile ? undefined : { width: 0, opacity: 0 }}
              animate={isMobile ? undefined : { width: subpageDrawerWidth, opacity: 1 }}
              exit={isMobile ? undefined : { width: 0, opacity: 0 }}
              transition={SPRING_PANEL}
              className={isMobile ? 'contents' : 'h-full shrink-0 overflow-hidden'}
            >
              <AppErrorBoundary
                level="panel"
                title="概念详解侧栏出现异常"
                resetKeys={[activeSubpageDoc.id]}
              >
                <Suspense fallback={null}>
                  <SubpageDrawer
                    open={Boolean(activeSubpageDoc)}
                    subpageDoc={activeSubpageDoc}
                    allDocuments={documents}
                    historyStack={subpageStack}
                    settings={settings}
                    width={subpageDrawerWidth}
                    isMobile={isMobile}
                    existingWikiTargets={existingWikiTargets}
                    onResizeWidth={handleResizeSubpageWidth}
                    onChangeContent={updateDocumentContentById}
                    onRenameSubpage={renameDocument}
                    onDeleteSubpage={deleteDocument}
                    onOpenFullView={(targetDocId) => {
                      setSubpageStack([]);
                      setActiveDoc(targetDocId);
                    }}
                    onOpenNestedWikiLink={(target) => handleOpenWikiLink(target, true)}
                    onOpenNestedWikiLinkInTab={handleOpenWikiLinkInTab}
                    onSelectSubpageId={(docId) => openSubpageIdInDrawer(docId, true)}
                    onCreateNewConcept={(title) => handleOpenWikiLink(title, true)}
                    onNavigateBack={() => {
                      setSubpageStack((prev) =>
                        prev.length > 1 ? prev.slice(0, -1) : prev
                      );
                    }}
                    onJumpToBacklink={handleJumpToBacklink}
                    onReviewConcept={(docId) => handleOpenConceptReview(docId)}
                    onResetConceptSrs={handleResetConceptSrs}
                    srsUpdateSeq={srsUpdateSeq}
                    onUploadImage={async (file, filename) =>
                      uploadMediaDirectToOss(file, filename, uploadImageAsset)
                    }
                    onClose={() => setSubpageStack([])}
                  />
                </Suspense>
              </AppErrorBoundary>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {/* Right-Side Real-Time Split PPT Preview Sidebar (smooth spring enter & exit) */}
        <AnimatePresence initial={false}>
          {activeDoc && !presentationMode && !effectiveZenMode && livePptOpen ? (
            <motion.div
              key="live-ppt-sidebar-slot"
              initial={isMobile ? undefined : { width: 0, opacity: 0 }}
              animate={isMobile ? undefined : { width: livePptWidth, opacity: 1 }}
              exit={isMobile ? undefined : { width: 0, opacity: 0 }}
              transition={SPRING_PANEL}
              className={isMobile ? 'contents' : 'h-full shrink-0 overflow-hidden'}
            >
              <AppErrorBoundary
                level="panel"
                title="PPT 实时预览侧栏出现异常"
                resetKeys={[activeDoc.id, livePptOpen]}
              >
                <Suspense fallback={null}>
                  <LivePptSidebar
                    open={livePptOpen}
                    markdown={activeDoc.content}
                    documentTitle={activeDoc.title}
                    theme={settings.theme}
                    activeLine={activeLine}
                    width={livePptWidth}
                    isMobile={isMobile}
                    onResizeWidth={(nextWidth) => {
                      setLivePptWidth(nextWidth);
                    }}
                    onClose={() => setLivePptOpen(false)}
                    onJumpToLine={(line) => {
                      editorRef.current?.jumpToLine(line);
                    }}
                    onInsertSlideBreak={() => {
                      editorRef.current?.insertText('\n\n---\n\n');
                      echoMessage('已插入 --- PPT 分页符');
                    }}
                    onEnterFullPresentation={(slideIndex, splitMode) => {
                      setPresentationLaunch({ slideIndex, splitMode });
                      setPresentationMode(true);
                    }}
                    onExportPptx={(splitMode) => handleExportPptx(settings.theme, splitMode)}
                    onExportSlidesHtml={(splitMode) => handleExportSlidesHtml(settings.theme, splitMode)}
                    onExportSlidesPdf={(splitMode) => handleExportSlidesPdf(settings.theme, splitMode)}
                  />
                </Suspense>
              </AppErrorBoundary>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {/* Mobile / Narrow-Viewport Fallback Notes Sheet (lazy-loaded when opened) */}
        {activeDoc && !inlineMarginMode && mobileNotesOpen ? (
          <AppErrorBoundary level="panel" title="批注面板出现异常">
            <Suspense fallback={null}>
              <NotesPanel
                open={mobileNotesOpen}
                notes={docNotes}
                activeNoteId={activeNoteId}
                isMobile={true}
                onClose={() => setMobileNotesOpen(false)}
                onSelectNote={(noteId) => {
                  handleSelectNote(noteId, true);
                  setMobileNotesOpen(false);
                }}
                onUpdateNote={handleUpdateNote}
                onDeleteNote={handleDeleteNote}
              />
            </Suspense>
          </AppErrorBoundary>
        ) : null}
      </div>

      {/* Mobile Markdown Quick-Formatting Toolbar (docks cleanly above iOS/Android keyboard) */}
      <MobileToolbar
        visible={isMobile && !presentationMode && emacsStatus.minibufferMode === 'none'}
        isKeyboardOpen={isKeyboardOpen}
        onAction={(action) => void handleAction(action)}
        onUploadImageFile={(file) => editorRef.current?.uploadImageFile(file)}
        onDismissKeyboard={() => editorRef.current?.blurEditor()}
      />

      {/* Bottom Typora Status Bar (hidden in Zen Mode unless Emacs minibuffer is active) */}
      {(!isMobile && !effectiveZenMode) || emacsStatus.minibufferMode !== 'none' ? (
        <StatusBar
          settings={settings}
          stats={stats}
          emacsStatus={emacsStatus}
          onToggleSidebar={() => {
            if (isMobile) setMobileSidebarOpen((v) => !v);
            else toggleSidebar();
          }}
          onToggleSourceMode={toggleSourceMode}
          onToggleFocusMode={toggleFocusMode}
          onToggleTypewriterMode={toggleTypewriterMode}
          zenMode={effectiveZenMode}
          onToggleZenMode={() => void handleAction('view.toggleZenMode')}
          onToggleEmacsMode={toggleEmacsMode}
          onMinibufferChange={(value) => editorRef.current?.updateMinibuffer(value)}
          onMinibufferSubmit={(value) => editorRef.current?.submitMinibuffer(value)}
          onMinibufferCancel={() => editorRef.current?.cancelMinibuffer()}
          onIsearchNext={() => editorRef.current?.isearchNext()}
          onIsearchPrev={() => editorRef.current?.isearchPrev()}
          onQueryReplaceConfirm={(action) =>
            editorRef.current?.confirmQueryReplace(action)
          }
        />
      ) : null}
      </>
      )}

      {/* On-Demand Lazy Modals & Palettes (lazy-loaded on first open, kept mounted for real exit animations) */}
      {globalSearchMounted ? (
        <AppErrorBoundary level="panel" title="全局全文搜索加载异常">
          <Suspense fallback={null}>
            <GlobalSearchModal
              open={globalSearchOpen}
              documents={documents}
              folders={allFolders}
              allTags={allTags}
              pinnedDocIds={pinnedDocIds}
              favoriteDocIds={favoriteDocIds}
              activeDocId={activeDoc?.id ?? ''}
              initialQuery={globalSearchInitialQuery}
              onClose={() => {
                setGlobalSearchOpen(false);
                setGlobalSearchInitialQuery(undefined);
                editorRef.current?.focusEditor();
              }}
              onJumpToMatch={handleGlobalSearchJump}
              onReplaceInDocuments={(updates) => {
                let totalCount = 0;
                for (const u of updates) {
                  updateDocumentContentById(u.docId, u.nextContent);
                  totalCount += u.replacedCount;
                }
                toast.success(`已在 ${updates.length} 篇文档中替换 ${totalCount} 处匹配`);
              }}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}

      {paletteMounted ? (
        <AppErrorBoundary level="panel" title="命令面板加载异常">
          <Suspense fallback={null}>
            <CommandPalette
              open={paletteOpen}
              commands={allCommands}
              onClose={() => {
                setPaletteOpen(false);
                editorRef.current?.focusEditor();
              }}
              onExecute={handlePaletteExecute}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}

      {shortcutsMounted ? (
        <AppErrorBoundary level="panel" title="快捷键面板加载异常">
          <Suspense fallback={null}>
            <ShortcutsModal
              open={shortcutsOpen}
              onClose={() => {
                setShortcutsOpen(false);
                editorRef.current?.focusEditor();
              }}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}

      {tableModalMounted ? (
        <AppErrorBoundary level="panel" title="表格弹窗加载异常">
          <Suspense fallback={null}>
            <TableInsertModal
              open={tableModalOpen}
              onClose={() => {
                setTableModalOpen(false);
                editorRef.current?.focusEditor();
              }}
              onInsert={(rows, cols) => editorRef.current?.insertTable(rows, cols)}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}

      {exportModalMounted ? (
        <AppErrorBoundary level="panel" title="导出与备份弹窗加载异常">
          <Suspense fallback={null}>
            <ExportModal
              open={exportModalOpen}
              document={activeDoc}
              activeTheme={settings.theme}
              folders={allFolders}
              allTags={allTags}
              exportJobs={exportJobs}
              onClose={() => {
                setExportModalOpen(false);
                editorRef.current?.focusEditor();
              }}
              onExportMarkdown={() => {
                if (activeDoc) exportMarkdownFile(activeDoc.title, activeDoc.content);
              }}
              onExportHtml={(theme) => {
                if (activeDoc) {
                  void import('./editor/export').then(({ exportHtmlFile }) =>
                    exportHtmlFile(activeDoc.title, activeDoc.content, theme)
                  );
                }
              }}
              onExportPptx={(theme) => handleExportPptx(theme)}
              onExportSlidesHtml={(theme) => handleExportSlidesHtml(theme)}
              onExportSlidesPdf={(theme) => handleExportSlidesPdf(theme)}
              onPrintPdf={async (theme, printOpts) => {
                if (activeDoc) {
                  const { printDocument } = await import('./editor/export');
                  await printDocument(activeDoc.title, activeDoc.content, theme, {
                    paragraphIndent: settings.paragraphFirstLineIndent,
                    fontSize: settings.fontSize,
                    ...printOpts,
                  });
                }
              }}
              onCopyHtml={async (theme) => {
                if (!activeDoc) return;
                const { renderMarkdownToHtml } = await import('./editor/export');
                const html = await renderMarkdownToHtml(activeDoc.content, {
                  standalone: false,
                  theme,
                });
                await navigator.clipboard?.writeText(html);
              }}
              onEnqueueZipExport={enqueueWorkspaceExport}
              onRefreshExportJobs={refreshExportJobs}
              onImportZip={async (file) => {
                const res = await importWorkspaceZip(file);
                echoMessage(`Imported ${res.importedDocs} doc(s) from ZIP`);
                return res;
              }}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}

      {activeDoc && historyModalMounted ? (
        <AppErrorBoundary level="panel" title="版本历史弹窗加载异常">
          <Suspense fallback={null}>
            <VersionHistoryModal
              isOpen={historyModalOpen}
              onClose={() => {
                setHistoryModalOpen(false);
                editorRef.current?.focusEditor();
              }}
              docId={activeDoc.id}
              docTitle={activeDoc.title}
              currentContent={activeDoc.content}
              onRestoreRevision={async (revKey) => {
                await restoreRevision(activeDoc.id, revKey);
                echoMessage('Restored revision from OSS');
              }}
              onRestoreGitCommit={async (sha) => {
                await restoreGitCommit(activeDoc.id, sha);
                echoMessage(`Restored Git commit ${sha.slice(0, 7)}`);
              }}
              trashedDocs={trashedDocs}
              onRestoreTrashedDoc={async (id) => {
                await restoreTrashedDoc(id);
                echoMessage('Restored document from Trash');
              }}
              onCreateSnapshot={async () => {
                await flushSave(true);
                echoMessage(t('echo.savedSnapshot'));
              }}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}

      {accountModalMounted ? (
        <AppErrorBoundary level="panel" title="账号与管理弹窗加载异常">
          <Suspense fallback={null}>
            <UserManagementModal
              open={accountModalOpen}
              currentUser={currentUser}
              initialTab={accountModalTab}
              githubNotice={githubOAuthNotice}
              onClearGitHubNotice={() => setGithubOAuthNotice(null)}
              onClose={() => {
                setAccountModalOpen(false);
                setGithubOAuthNotice(null);
                editorRef.current?.focusEditor();
              }}
              onUserUpdated={(updated) => setCurrentUser(updated)}
              onLogout={handleLogout}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}

      {preferencesMounted ? (
        <AppErrorBoundary level="panel" title="偏好设置弹窗加载异常">
          <Suspense fallback={null}>
            <PreferencesModal
              open={preferencesOpen}
              settings={settings}
              initialTab={preferencesTab}
              onClose={() => {
                setPreferencesOpen(false);
                editorRef.current?.focusEditor();
              }}
              onUpdateSettings={updateSettings}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}

      {extractModalMounted && lastExtractStateRef.current ? (
        <AppErrorBoundary level="panel" title="概念卡抽离弹窗加载异常">
          <Suspense fallback={null}>
            <SubpageExtractModal
              open={Boolean(extractModalState)}
              plan={(extractModalState ?? lastExtractStateRef.current).plan}
              documents={documents}
              onClose={() => {
                setExtractModalState(null);
                editorRef.current?.focusEditor();
              }}
              onConfirm={handleConfirmSubpageExtract}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}

      {/* Anki FSRS-5 Active Recall Review Modal for Concept Vault (lazy-loaded on demand) */}
      {reviewModalMounted ? (
        <AppErrorBoundary level="panel" title="概念复习窗口出现异常" resetKeys={[reviewModalOpen]}>
          <Suspense fallback={null}>
            <ConceptReviewModal
              open={reviewModalOpen}
              documents={documents}
              initialFocusDocId={reviewFocusDocId}
              reviewedTodayCount={dailyPushState.reviewedIds.length}
              onGradeConcept={handleGradeConcept}
              onResetConceptSrs={handleResetConceptSrs}
              onOpenConceptEditor={(docId) => openSubpageIdInDrawer(docId, false)}
              onClose={() => {
                setReviewModalOpen(false);
                setReviewFocusDocId(null);
              }}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}

      {/* Public Document Share Dialog (lazy-loaded on demand) */}
      {shareModalMounted && (currentShareDoc ?? lastShareDocRef.current) ? (() => {
        const shareDoc = (currentShareDoc ?? lastShareDocRef.current)!;
        return (
          <AppErrorBoundary level="panel" title="分享窗口出现异常" resetKeys={[shareDoc.id]}>
            <Suspense fallback={null}>
              <ShareModal
                open={Boolean(shareDocId)}
                docId={shareDoc.id}
                docTitle={shareDoc.title}
                onBeforeShare={() => flushSave(false)}
                onClose={() => setShareDocId(null)}
              />
            </Suspense>
          </AppErrorBoundary>
        );
      })() : null}

      {/* Global Custom Right-Click Context Menu */}
      <ContextMenu
        menu={contextMenu}
        folders={allFolders}
        sourceMode={settings.sourceMode}
        presentationMode={presentationMode}
        livePptOpen={livePptOpen}
        focusMode={settings.focusMode}
        typewriterMode={settings.typewriterMode}
        zenMode={effectiveZenMode}
        onClose={() => setContextMenu(null)}
        onAction={(action) => void handleAction(action)}
        onAddNote={handleAddNote}
        onAddUnknown={handleAddUnknown}
        onCreateSubpage={handleCreateSubpageFromSelection}
        onSetOrderedListStart={(lineNumber, newStart) => {
          editorRef.current?.setOrderedListStart(lineNumber, newStart);
        }}
        onClipboardAction={(op) => void editorRef.current?.performClipboard(op)}
        onCreateDocInFolder={(folder) => {
          createDocument(undefined, folder);
          editorRef.current?.focusEditor();
        }}
        onRenameDoc={(docId) => {
          if (!effectiveSidebarOpen) {
            if (isMobile) setMobileSidebarOpen(true);
            else toggleSidebar();
          }
          updateSettings({ sidebarTab: 'files' });
          setExternalRenameDocId(docId);
        }}
        onDuplicateDoc={(docId) => duplicateDocument(docId)}
        pinnedDocIds={pinnedDocIds}
        favoriteDocIds={favoriteDocIds}
        onTogglePinDoc={(docId) => {
          const pinned = togglePinDocument(docId);
          echoMessage(pinned ? '已置顶文档' : '已取消置顶');
        }}
        onToggleFavoriteDoc={(docId) => {
          const fav = toggleFavoriteDocument(docId);
          echoMessage(fav ? '已加入收藏夹' : '已移出收藏夹');
        }}
        onDeleteDoc={(docId) => deleteDocument(docId)}
        onDeleteDocs={(docIds) => {
          const count = deleteDocuments(docIds);
          setClearSelectionSeq((n) => n + 1);
          if (count > 0) {
            echoMessage(`Deleted ${count} document(s)`);
          }
        }}
        onMoveDocToFolder={(docId, folder) => {
          moveDocumentToFolder(docId, folder);
          echoMessage(folder ? `Moved to ${folder}` : '已移至根目录');
        }}
        onMoveDocsToFolder={(docIds, folder) => {
          const count = moveDocumentsToFolder(docIds, folder);
          setClearSelectionSeq((n) => n + 1);
          if (count > 0) {
            echoMessage(
              folder ? `Moved ${count} document(s) to ${folder}` : `已将 ${count} 篇文档移至根目录`
            );
          }
        }}
        onClearSelection={() => setClearSelectionSeq((n) => n + 1)}
        onExportDocMarkdown={(docId) => {
          const target = documents.find((d) => d.id === docId);
          if (target) {
            exportMarkdownFile(target.title, target.content);
            echoMessage(`Exported ${target.title}`);
          }
        }}
        onShareDoc={(docId) => setShareDocId(docId)}
        onCreateSubfolder={(parentFolder) => {
          if (!effectiveSidebarOpen) {
            if (isMobile) setMobileSidebarOpen(true);
            else toggleSidebar();
          }
          updateSettings({ sidebarTab: 'files' });
          setExternalCreateSubfolderParent(parentFolder);
        }}
        onRenameFolder={(folder) => {
          if (!effectiveSidebarOpen) {
            if (isMobile) setMobileSidebarOpen(true);
            else toggleSidebar();
          }
          updateSettings({ sidebarTab: 'files' });
          setExternalRenameFolder(folder);
        }}
        onDeleteFolder={(folder) => {
          void deleteFolder(folder);
          echoMessage(`Deleted folder "${folder}"`);
        }}
        onOpenHistory={handleOpenHistory}
      />
    </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={350}>
        {body}
        <AppToaster theme={settings.theme} />
      </TooltipProvider>
    </MotionConfig>
  );
}

export default App;
