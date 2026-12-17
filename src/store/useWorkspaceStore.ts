import { create } from 'zustand';
import type {
  EditorSettings,
  ExportJobInfo,
  MarkdownDocument,
  TyporaTheme,
} from '../types';
import { createStarterDocuments, STARTER_WELCOME_ID } from '../data';
import { VALID_THEME_IDS } from '../styles/themeRegistry';
import {
  clearAllDocumentsFromDb,
  deleteDocumentFromDb,
  loadAllBaseSnapshots,
  loadAllDocuments,
  loadBaseSnapshot,
  loadOutboxEntries,
  putOutboxEntry,
  removeOutboxEntry,
  saveBaseSnapshot,
  saveDocumentToDb,
  saveImageBlob,
} from './db';
import {
  cloudSync,
  type CloudSyncStatus,
  type DocViewportState,
  type PreferencesPatch,
  type RemoteDocPayload,
  type RemotePreferencesPayload,
  type WorkbenchStateSnapshot,
} from './cloudSync';
import { onUserLocaleChange, useI18nStore } from '../i18n';
import { applyTypographyToDocument } from '../utils/fontManager';
import {
  ensureStandardFrontmatter,
  extractFrontmatter,
  formatYamlDate,
  syncFrontmatterUpdatedTime,
  upsertFrontmatter,
} from '../editor/frontmatter/frontmatterManager';
import {
  buildSubpageMarkdown,
  isSubpageDocument,
  isSubpageFolder,
  normalizeConceptTitle,
  SUBPAGES_FOLDER,
} from '../editor/subpages/subpageModel';
import {
  closeAllTabsInList,
  closeOtherTabsInList,
  closeTabInList,
  closeTabsToRightInList,
  createEmptyNavHistory,
  openTabInList,
  pruneNavHistory,
  pushNavHistory,
  reconcileTabsWithDocuments,
  reorderTabInList,
  stepNavHistoryBack,
  stepNavHistoryForward,
  togglePinTabInList,
  type NavHistoryState,
} from './tabModel';

const SETTINGS_STORAGE_KEY = 'typomark-settings';
const ACTIVE_DOC_STORAGE_KEY = 'typomark-active-doc-id';
const HOME_ACTIVE_SENTINEL = '__home__';
const CUSTOM_MOTTO_STORAGE_KEY = 'typomark-custom-motto';
const LIVE_PPT_WIDTH_STORAGE_KEY = 'typomark-live-ppt-width';
const PINNED_DOCS_STORAGE_KEY = 'typomark-pinned-doc-ids';
const FAVORITE_DOCS_STORAGE_KEY = 'typomark-favorite-doc-ids';
const OPEN_TABS_STORAGE_KEY = 'typomark-open-tab-ids';
const PINNED_TABS_STORAGE_KEY = 'typomark-pinned-tab-ids';
const EXPANDED_FOLDERS_STORAGE_KEY = 'typomark-expanded-folders';
const LEFT_RAIL_MODE_STORAGE_KEY = 'typomark-left-rail-mode';
const LIVE_PPT_OPEN_STORAGE_KEY = 'typomark-live-ppt-open';
const CURSOR_POSITIONS_STORAGE_KEY = 'typomark-cursor-positions';
const MAX_LOCAL_VIEWPORTS = 100;
const AUTOSAVE_DEBOUNCE_MS = 350;
const CLOUD_SYNC_DEBOUNCE_MS = 650;
const PREFS_SYNC_DEBOUNCE_MS = 350;
const VALID_THEMES = VALID_THEME_IDS;

export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  theme: 'github',
  sourceMode: false,
  focusMode: false,
  typewriterMode: false,
  emacsMode: true,
  sidebarOpen: true,
  sidebarTab: 'files',
  sidebarWidth: 260,
  outlineOpen: true,
  fontSize: 16,
  bodyFontWeight: 450,
  lineHeight: 1.65,
  maxEditorWidth: 860,
  showLineNumbersInCode: false,
  autoPairMarkdown: true,
  wordWrap: true,
  paragraphFirstLineIndent: false,
  formatResetOrderedLists: false,
  fontCdnSource: 'mirror',
  cjkFont: 'system',
  latinFont: 'system',
  monoFont: 'system',
  customFontCssUrl: '',
  customFontFamily: '',
  aiEnabled: true,
  aiTriggerMode: 'auto',
  aiDebounceMs: 450,
  aiCandidateCount: 3,
  aiUseKnowledgeBase: true,
};

export interface TrashedDocInfo {
  id: string;
  title: string;
  folder: string;
  deletedAt?: number | null;
}

function applyThemeToDocument(theme: TyporaTheme): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.theme = theme;
  }
}

function mergeEditorSettings(raw?: Partial<EditorSettings> | Record<string, unknown> | null): EditorSettings {
  const parsed = (raw && typeof raw === 'object' ? raw : {}) as Partial<EditorSettings>;
  const theme =
    typeof parsed.theme === 'string' && VALID_THEMES.has(parsed.theme as TyporaTheme)
      ? (parsed.theme as TyporaTheme)
      : DEFAULT_EDITOR_SETTINGS.theme;
  const sidebarWidth = Number(parsed.sidebarWidth ?? DEFAULT_EDITOR_SETTINGS.sidebarWidth);
  const fontSize = Number(parsed.fontSize ?? DEFAULT_EDITOR_SETTINGS.fontSize);
  const rawWeight = Number(parsed.bodyFontWeight ?? DEFAULT_EDITOR_SETTINGS.bodyFontWeight);
  const bodyFontWeight: EditorSettings['bodyFontWeight'] =
    rawWeight === 400 || rawWeight === 450 || rawWeight === 500
      ? rawWeight
      : DEFAULT_EDITOR_SETTINGS.bodyFontWeight;
  const lineHeight = Number(parsed.lineHeight ?? DEFAULT_EDITOR_SETTINGS.lineHeight);
  const maxEditorWidth = Number(parsed.maxEditorWidth ?? DEFAULT_EDITOR_SETTINGS.maxEditorWidth);
  return {
    ...DEFAULT_EDITOR_SETTINGS,
    ...parsed,
    theme,
    sidebarWidth: Number.isFinite(sidebarWidth)
      ? Math.min(460, Math.max(180, sidebarWidth))
      : DEFAULT_EDITOR_SETTINGS.sidebarWidth,
    fontSize: Number.isFinite(fontSize)
      ? Math.min(28, Math.max(12, fontSize))
      : DEFAULT_EDITOR_SETTINGS.fontSize,
    bodyFontWeight,
    lineHeight: Number.isFinite(lineHeight)
      ? Math.min(2.4, Math.max(1.2, lineHeight))
      : DEFAULT_EDITOR_SETTINGS.lineHeight,
    maxEditorWidth: Number.isFinite(maxEditorWidth)
      ? Math.min(1400, Math.max(600, maxEditorWidth))
      : DEFAULT_EDITOR_SETTINGS.maxEditorWidth,
    aiEnabled: typeof parsed.aiEnabled === 'boolean' ? parsed.aiEnabled : DEFAULT_EDITOR_SETTINGS.aiEnabled,
    aiTriggerMode: parsed.aiTriggerMode === 'manual' ? 'manual' : 'auto',
    aiDebounceMs:
      typeof parsed.aiDebounceMs === 'number' && Number.isFinite(parsed.aiDebounceMs)
        ? Math.min(2000, Math.max(200, Math.round(parsed.aiDebounceMs)))
        : DEFAULT_EDITOR_SETTINGS.aiDebounceMs,
    aiCandidateCount:
      parsed.aiCandidateCount === 1 || parsed.aiCandidateCount === 2 || parsed.aiCandidateCount === 3
        ? parsed.aiCandidateCount
        : DEFAULT_EDITOR_SETTINGS.aiCandidateCount,
    aiUseKnowledgeBase:
      typeof parsed.aiUseKnowledgeBase === 'boolean'
        ? parsed.aiUseKnowledgeBase
        : DEFAULT_EDITOR_SETTINGS.aiUseKnowledgeBase,
  };
}

function loadPersistedSettings(): EditorSettings {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_EDITOR_SETTINGS };
  }
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      applyThemeToDocument(DEFAULT_EDITOR_SETTINGS.theme);
      applyTypographyToDocument(DEFAULT_EDITOR_SETTINGS);
      return { ...DEFAULT_EDITOR_SETTINGS };
    }
    const parsed = JSON.parse(raw) as Partial<EditorSettings>;
    const merged = mergeEditorSettings(parsed);
    applyThemeToDocument(merged.theme);
    applyTypographyToDocument(merged);
    return merged;
  } catch {
    applyThemeToDocument(DEFAULT_EDITOR_SETTINGS.theme);
    applyTypographyToDocument(DEFAULT_EDITOR_SETTINGS);
    return { ...DEFAULT_EDITOR_SETTINGS };
  }
}

function loadPersistedCustomMotto(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(CUSTOM_MOTTO_STORAGE_KEY)?.trim().slice(0, 120) ?? '';
  } catch {
    return '';
  }
}

function persistCustomMotto(motto: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (motto) {
      window.localStorage.setItem(CUSTOM_MOTTO_STORAGE_KEY, motto);
    } else {
      window.localStorage.removeItem(CUSTOM_MOTTO_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function loadPersistedLivePptWidth(): number {
  if (typeof window === 'undefined') return 440;
  try {
    const saved = Number(window.localStorage.getItem(LIVE_PPT_WIDTH_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= 300 && saved <= 760) return saved;
  } catch {
    // Ignore storage errors
  }
  return 440;
}

function persistLivePptWidth(width: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LIVE_PPT_WIDTH_STORAGE_KEY, String(width));
  } catch {
    // Ignore storage errors
  }
}

function loadPersistedIdList(storageKey: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const cleaned = item.trim();
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      out.push(cleaned);
      if (out.length >= 200) break;
    }
    return out;
  } catch {
    return [];
  }
}

function persistIdList(storageKey: string, ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(ids));
  } catch {
    // Ignore storage errors
  }
}

function persistSettings(settings: EditorSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota or privacy errors
  }
}

function loadPersistedActiveDocId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ACTIVE_DOC_STORAGE_KEY);
  } catch {
    return null;
  }
}

function persistActiveDocId(id: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ACTIVE_DOC_STORAGE_KEY, id);
  } catch {
    // Ignore storage errors
  }
}

function loadPersistedExpandedFolders(): string[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(EXPANDED_FOLDERS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return Array.from(
      new Set(parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0))
    ).slice(0, 200);
  } catch {
    return null;
  }
}

function persistExpandedFolders(folders: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(EXPANDED_FOLDERS_STORAGE_KEY, JSON.stringify(folders.slice(0, 200)));
  } catch {
    // Ignore storage errors
  }
}

function loadPersistedLeftRailMode(): 'outline' | 'unknowns' | 'concepts' {
  if (typeof window === 'undefined') return 'outline';
  try {
    const raw = window.localStorage.getItem(LEFT_RAIL_MODE_STORAGE_KEY);
    if (raw === 'unknowns' || raw === 'concepts') return raw;
    return 'outline';
  } catch {
    return 'outline';
  }
}

function persistLeftRailMode(mode: 'outline' | 'unknowns' | 'concepts'): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LEFT_RAIL_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

function loadPersistedLivePptOpen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(LIVE_PPT_OPEN_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function persistLivePptOpen(open: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LIVE_PPT_OPEN_STORAGE_KEY, open ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

function loadPersistedDocViewports(): Record<string, DocViewportState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CURSOR_POSITIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, DocViewportState>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function persistDocViewports(viewports: Record<string, DocViewportState>): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.entries(viewports).sort(
      (a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0)
    );
    const trimmed: Record<string, DocViewportState> = {};
    for (const [k, v] of entries.slice(0, MAX_LOCAL_VIEWPORTS)) {
      trimmed[k] = v;
    }
    window.localStorage.setItem(CURSOR_POSITIONS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage errors
  }
}

function mergeDocViewportsMap(
  localMap: Record<string, DocViewportState>,
  remoteMap?: Record<string, DocViewportState>
): Record<string, DocViewportState> {
  if (!remoteMap) return localMap;
  const merged: Record<string, DocViewportState> = { ...localMap };
  for (const [docId, vp] of Object.entries(remoteMap)) {
    if (
      !vp ||
      typeof vp.anchor !== 'number' ||
      typeof vp.head !== 'number' ||
      typeof vp.scrollTop !== 'number'
    ) {
      continue;
    }
    const prev = merged[docId];
    if (!prev || (vp.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) {
      merged[docId] = {
        anchor: Math.max(0, Math.round(vp.anchor)),
        head: Math.max(0, Math.round(vp.head)),
        scrollTop: Math.max(0, Math.round(vp.scrollTop)),
        ...(typeof vp.topLine === 'number' && Number.isFinite(vp.topLine) && vp.topLine >= 1
          ? { topLine: Math.round(vp.topLine) }
          : {}),
        updatedAt: typeof vp.updatedAt === 'number' ? vp.updatedAt : Date.now(),
      };
    }
  }
  return merged;
}

function generateDocumentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `doc-${crypto.randomUUID()}`;
  }
  return `doc-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeTagsClient(raw?: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().replace(/^#+/, '').trim().slice(0, 32);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function remoteToLocal(remote: RemoteDocPayload): MarkdownDocument {
  return {
    id: remote.id,
    title: typeof remote.title === 'string' && remote.title.trim() ? remote.title : 'Untitled',
    folder: typeof remote.folder === 'string' ? remote.folder.trim() : '',
    tags: normalizeTagsClient(remote.tags),
    content: typeof remote.content === 'string' ? remote.content : '',
    createdAt: typeof remote.createdAt === 'number' ? remote.createdAt : Date.now(),
    updatedAt: typeof remote.updatedAt === 'number' ? remote.updatedAt : Date.now(),
  };
}

let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSaveDoc: MarkdownDocument | null = null;
let cloudSyncTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCloudDoc: MarkdownDocument | null = null;
let prefsSyncTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPrefsPatch: PreferencesPatch | null = null;
let disconnectEvents: (() => void) | null = null;
let unsubscribeLocaleSync: (() => void) | null = null;
const dirtyCloudIds = new Set<string>();
const secondarySaveTimers = new Map<
  string,
  {
    localTimer: ReturnType<typeof setTimeout> | null;
    cloudTimer: ReturnType<typeof setTimeout> | null;
    doc: MarkdownDocument;
  }
>();

export interface ImportedDocumentInput {
  title: string;
  folder?: string;
  content: string;
  localFileName?: string;
}

export interface WorkspaceState {
  documents: MarkdownDocument[];
  folders: string[];
  exportJobs: ExportJobInfo[];
  activeDocId: string;
  initialized: boolean;
  settings: EditorSettings;
  customMotto: string;
  livePptWidth: number;
  pinnedDocIds: string[];
  favoriteDocIds: string[];
  openTabIds: string[];
  pinnedTabIds: string[];
  expandedFolders: string[] | null;
  leftRailMode: 'outline' | 'unknowns' | 'concepts';
  livePptOpen: boolean;
  docViewports: Record<string, DocViewportState>;
  /** Incremented when cloud workbench viewports hydrate so mounted editor snaps to saved scroll/cursor */
  viewportHydratedSeq: number;
  navHistory: NavHistoryState;
  isDirty: boolean;
  lastSavedAt: number | null;
  syncStatus: CloudSyncStatus;
  docVersions: Record<string, number>;
  trashedDocs: TrashedDocInfo[];
  /** Incremented when a remote SSE update or version restore modifies active doc */
  remoteUpdateSeq: number;

  initWorkspace: (ownerUserId?: string) => Promise<void>;
  resetWorkspace: () => Promise<void>;
  setActiveDoc: (id: string) => void;
  goHome: () => void;
  closeTab: (id: string) => void;
  closeAllTabs: () => void;
  closeOtherTabs: (keepId: string) => void;
  closeTabsToRight: (pivotId: string) => void;
  togglePinTab: (id: string) => boolean;
  reorderTabs: (fromId: string, toId: string) => void;
  navigateBack: () => boolean;
  navigateForward: () => boolean;
  updateActiveDocContent: (content: string) => void;
  updateDocumentContentById: (id: string, content: string) => void;
  applyProgrammaticContent: (
    id: string,
    content: string,
    patch?: { title?: string; tags?: string[] }
  ) => void;
  flushSave: (forceRevision?: boolean) => Promise<void>;
  flushBeforeUnload: () => void;
  createDocument: (title?: string, folder?: string, content?: string, tags?: string[]) => MarkdownDocument;
  createSubpageDocument: (options: {
    title: string;
    body?: string;
    parentTitle?: string;
    parentId?: string;
    tags?: string[];
  }) => MarkdownDocument;
  renameDocument: (id: string, newTitle: string) => void;
  togglePinDocument: (id: string) => boolean;
  toggleFavoriteDocument: (id: string) => boolean;
  moveDocumentToFolder: (id: string, folder: string) => void;
  moveDocumentsToFolder: (ids: string[], folder: string) => number;
  setDocumentTags: (id: string, tags: string[]) => void;
  createFolder: (name: string) => Promise<void>;
  renameFolder: (from: string, to: string) => Promise<void>;
  deleteFolder: (name: string) => Promise<void>;
  deleteDocument: (id: string) => void;
  deleteDocuments: (ids: string[]) => number;
  duplicateDocument: (id: string) => MarkdownDocument | null;
  importDocuments: (docs: ImportedDocumentInput[]) => MarkdownDocument[];
  enqueueWorkspaceExport: (opts?: {
    format?: 'markdown' | 'git';
    scope?: 'all' | 'folder' | 'tag';
    folder?: string;
    tag?: string;
    includeAssets?: boolean;
  }) => Promise<ExportJobInfo>;
  refreshExportJobs: () => Promise<void>;
  importWorkspaceZip: (file: File) => Promise<{
    importedDocs: number;
    importedFolders: number;
    importedAssets: number;
  }>;
  updateSettings: (partial: Partial<EditorSettings>) => void;
  setTheme: (theme: TyporaTheme) => void;
  setCustomMotto: (motto: string) => void;
  setLivePptWidth: (width: number) => void;
  setExpandedFolders: (folders: string[]) => void;
  setLeftRailMode: (mode: 'outline' | 'unknowns' | 'concepts') => void;
  setLivePptOpen: (open: boolean) => void;
  saveDocViewport: (docId: string, viewport: DocViewportState) => void;
  toggleSourceMode: () => void;
  toggleFocusMode: () => void;
  toggleTypewriterMode: () => void;
  toggleEmacsMode: () => void;
  toggleSidebar: () => void;
  toggleOutline: () => void;
  resetStarterDocs: () => Promise<void>;
  refreshTrashedDocs: () => Promise<void>;
  restoreRevision: (docId: string, revKey: string) => Promise<void>;
  restoreGitCommit: (docId: string, sha: string) => Promise<void>;
  restoreTrashedDoc: (id: string) => Promise<void>;
  resolveConflict: (choice: 'keep-mine' | 'load-server') => Promise<void>;
  uploadImageAsset: (file: File | Blob, filename?: string) => Promise<string>;
  flushOfflineOutbox: () => Promise<void>;
  pendingOfflineCount: number;
}

const initialSettings = loadPersistedSettings();
const initialCustomMotto = loadPersistedCustomMotto();
const initialLivePptWidth = loadPersistedLivePptWidth();

const INITIAL_SYNC_STATUS: CloudSyncStatus = {
  state: 'idle',
  onlinePeers: 1,
  lastSyncedAt: null,
  storageBackend: 'offline',
  conflictDoc: null,
};

export const useWorkspaceStore = create<WorkspaceState>((set, get) => {
  const markDocOfflineDirty = async (
    doc: MarkdownDocument,
    op: 'upsert' | 'delete' = 'upsert'
  ): Promise<void> => {
    dirtyCloudIds.add(doc.id);
    const snap = await loadBaseSnapshot(doc.id);
    await putOutboxEntry({
      docId: doc.id,
      op,
      baseVersion: get().docVersions[doc.id] ?? snap?.version,
      baseContent: snap?.content,
      queuedAt: Date.now(),
    });
    const entries = await loadOutboxEntries();
    set({ pendingOfflineCount: entries.length });
  };

  const pushDocToCloud = async (
    doc: MarkdownDocument,
    forceRevision = false
  ): Promise<void> => {
    const { docVersions, syncStatus } = get();
    if (
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      (syncStatus.storageBackend === 'offline' && typeof navigator !== 'undefined' && !navigator.onLine)
    ) {
      await markDocOfflineDirty(doc, 'upsert');
      set((s) => ({
        syncStatus: { ...s.syncStatus, state: 'offline' },
      }));
      return;
    }

    set((s) => ({
      syncStatus: { ...s.syncStatus, state: 'syncing', error: undefined },
    }));

    const outboxEntries = await loadOutboxEntries();
    const outboxForDoc = outboxEntries.find((e) => e.docId === doc.id);
    const baseSnap = await loadBaseSnapshot(doc.id);
    const baseVersion = outboxForDoc?.baseVersion ?? docVersions[doc.id] ?? baseSnap?.version;
    const baseContent = outboxForDoc?.baseContent ?? baseSnap?.content;

    const result = await cloudSync.saveDoc(
      {
        id: doc.id,
        title: doc.title,
        folder: doc.folder,
        tags: doc.tags ?? [],
        content: doc.content,
      },
      baseVersion,
      forceRevision,
      baseContent
    );

    if (result.ok) {
      dirtyCloudIds.delete(doc.id);
      await removeOutboxEntry(doc.id);
      const remainingOutbox = await loadOutboxEntries();

      const syncedDoc = remoteToLocal(result.doc);
      await saveBaseSnapshot({
        docId: syncedDoc.id,
        version: result.doc.version,
        content: syncedDoc.content,
        syncedAt: Date.now(),
      });

      if (result.autoMerged) {
        await saveDocumentToDb(syncedDoc);
      }

      const nextVersions = { ...get().docVersions, [doc.id]: result.doc.version };
      set((s) => ({
        documents: result.autoMerged
          ? s.documents.map((d) => (d.id === syncedDoc.id ? syncedDoc : d))
          : s.documents,
        remoteUpdateSeq:
          result.autoMerged && s.activeDocId === syncedDoc.id
            ? s.remoteUpdateSeq + 1
            : s.remoteUpdateSeq,
        docVersions: nextVersions,
        pendingOfflineCount: remainingOutbox.length,
        isDirty: pendingCloudDoc !== null || pendingSaveDoc !== null,
        lastSavedAt: Date.now(),
        syncStatus: {
          ...s.syncStatus,
          state: 'synced',
          lastSyncedAt: Date.now(),
          conflictDoc:
            s.syncStatus.conflictDoc?.id === doc.id ? null : s.syncStatus.conflictDoc,
          error: undefined,
        },
      }));
      return;
    }

    if (result.conflict) {
      set((s) => ({
        syncStatus: {
          ...s.syncStatus,
          state: 'conflict',
          conflictDoc: {
            id: result.serverDoc.id,
            serverContent: result.serverDoc.content,
            serverVersion: result.serverDoc.version,
            serverTitle: result.serverDoc.title,
          },
          error: 'Document was edited on another device',
        },
      }));
      return;
    }

    await markDocOfflineDirty(doc, 'upsert');
    set((s) => ({
      syncStatus: {
        ...s.syncStatus,
        state: result.offline ? 'offline' : 'error',
        error: result.error,
      },
    }));
  };

  const flushDirtyOfflineDocs = async (): Promise<void> => {
    const outbox = await loadOutboxEntries();
    for (const entry of outbox) {
      dirtyCloudIds.add(entry.docId);
    }
    if (dirtyCloudIds.size === 0) {
      set({ pendingOfflineCount: 0 });
      return;
    }
    const ids = Array.from(dirtyCloudIds);
    for (const id of ids) {
      const entry = outbox.find((e) => e.docId === id);
      if (entry?.op === 'delete') {
        try {
          await cloudSync.deleteDoc(id);
          dirtyCloudIds.delete(id);
          await removeOutboxEntry(id);
        } catch {
          // Retry on next reconnect
        }
        continue;
      }
      const doc = get().documents.find((d) => d.id === id);
      if (doc) {
        await pushDocToCloud(doc, false);
      } else {
        dirtyCloudIds.delete(id);
        await removeOutboxEntry(id);
      }
    }
    const remaining = await loadOutboxEntries();
    set({ pendingOfflineCount: remaining.length });
  };

  const scheduleSaves = (doc: MarkdownDocument): void => {
    // 1. Local IndexedDB offline safety net (fast 350ms)
    pendingSaveDoc = doc;
    if (autoSaveTimer !== null) clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => {
      const target = pendingSaveDoc;
      autoSaveTimer = null;
      pendingSaveDoc = null;
      if (!target) return;
      void saveDocumentToDb(target).then(() => {
        if (!pendingSaveDoc && !pendingCloudDoc) {
          set({ lastSavedAt: Date.now() });
        }
      });
    }, AUTOSAVE_DEBOUNCE_MS);

    // 2. Cloud OSS sync (debounced 650ms)
    pendingCloudDoc = doc;
    if (cloudSyncTimer !== null) clearTimeout(cloudSyncTimer);
    cloudSyncTimer = setTimeout(() => {
      const target = pendingCloudDoc;
      cloudSyncTimer = null;
      pendingCloudDoc = null;
      if (!target) return;
      void pushDocToCloud(target, false);
    }, CLOUD_SYNC_DEBOUNCE_MS);
  };

  const connectRealtimeEvents = (): void => {
    if (disconnectEvents) {
      disconnectEvents();
      disconnectEvents = null;
    }

    disconnectEvents = cloudSync.connectEvents({
      onConnectionChange: (connected) => {
        set((s) => ({
          syncStatus: {
            ...s.syncStatus,
            state: connected
              ? s.syncStatus.state === 'conflict'
                ? 'conflict'
                : 'synced'
              : 'offline',
          },
        }));
        if (connected) {
          void flushDirtyOfflineDocs();
        }
      },
      onPresence: (payload) => {
        set((s) => ({
          syncStatus: {
            ...s.syncStatus,
            onlinePeers: Math.max(1, payload.onlineCount),
          },
        }));
      },
      onDocCreated: (remote) => {
        const applyCreated = (fullRemote: RemoteDocPayload) => {
          const localDoc = remoteToLocal(fullRemote);
          void saveDocumentToDb(localDoc);
          set((s) => {
            const exists = s.documents.some((d) => d.id === localDoc.id);
            const nextDocs = exists
              ? s.documents.map((d) => (d.id === localDoc.id ? localDoc : d))
              : [localDoc, ...s.documents];
            return {
              documents: nextDocs,
              docVersions: { ...s.docVersions, [fullRemote.id]: fullRemote.version },
            };
          });
        };
        if (typeof remote.content !== 'string') {
          void cloudSync
            .getDoc(remote.id)
            .then((full) => {
              if (full) applyCreated(full);
            })
            .catch(() => {});
          return;
        }
        applyCreated(remote);
      },
      onDocUpdated: (remote) => {
        if (typeof remote.content !== 'string') {
          void cloudSync
            .getDoc(remote.id)
            .then((full) => {
              if (!full) return;
              const localDoc = remoteToLocal(full);
              void saveDocumentToDb(localDoc);
              set((s) => ({
                documents: s.documents.some((d) => d.id === localDoc.id)
                  ? s.documents.map((d) => (d.id === localDoc.id ? localDoc : d))
                  : [localDoc, ...s.documents],
                docVersions: { ...s.docVersions, [full.id]: full.version },
              }));
            })
            .catch(() => {});
          return;
        }
        const { activeDocId, documents, docVersions } = get();
        const existing = documents.find((d) => d.id === remote.id);
        const localDoc = remoteToLocal(remote);

        // If user currently has unsaved local edits on this exact doc, preserve safety!
        const hasPendingLocal =
          (pendingCloudDoc?.id === remote.id || dirtyCloudIds.has(remote.id)) &&
          existing &&
          existing.content !== remote.content;

        if (hasPendingLocal) {
          set((s) => ({
            syncStatus: {
              ...s.syncStatus,
              state: 'conflict',
              conflictDoc: {
                id: remote.id,
                serverContent: remote.content,
                serverVersion: remote.version,
                serverTitle: remote.title,
              },
            },
          }));
          return;
        }

        void saveDocumentToDb(localDoc);
        const nextDocs = existing
          ? documents.map((d) => (d.id === localDoc.id ? localDoc : d))
          : [localDoc, ...documents];

        set((s) => ({
          documents: nextDocs,
          docVersions: { ...docVersions, [remote.id]: remote.version },
          remoteUpdateSeq:
            activeDocId === remote.id ? s.remoteUpdateSeq + 1 : s.remoteUpdateSeq,
          syncStatus: {
            ...s.syncStatus,
            lastSyncedAt: Date.now(),
          },
        }));
      },
      onDocDeleted: ({ id, deletedAt }) => {
        const { documents, activeDocId } = get();
        const removed = documents.find((d) => d.id === id);
        if (!removed) return;

        void deleteDocumentFromDb(id);
        const remaining = documents.filter((d) => d.id !== id);
        const nextActiveId =
          activeDocId === id ? remaining[0]?.id ?? '' : activeDocId;
        if (nextActiveId) persistActiveDocId(nextActiveId);

        set((s) => ({
          documents: remaining,
          activeDocId: nextActiveId,
          trashedDocs: [
            { id: removed.id, title: removed.title, folder: removed.folder, deletedAt },
            ...s.trashedDocs.filter((t) => t.id !== id),
          ],
        }));
      },
      onDocRestored: (remote) => {
        const localDoc = remoteToLocal(remote);
        void saveDocumentToDb(localDoc);
        set((s) => ({
          documents: [localDoc, ...s.documents.filter((d) => d.id !== localDoc.id)],
          docVersions: { ...s.docVersions, [remote.id]: remote.version },
          trashedDocs: s.trashedDocs.filter((t) => t.id !== remote.id),
        }));
      },
      onFoldersUpdated: (folders) => {
        set({ folders });
      },
      onExportUpdated: (job) => {
        set((s) => {
          const exists = s.exportJobs.some((j) => j.id === job.id);
          const next = exists
            ? s.exportJobs.map((j) => (j.id === job.id ? job : j))
            : [job, ...s.exportJobs];
          return { exportJobs: next.slice(0, 20) };
        });
      },
      onPreferencesUpdated: (prefs) => {
        applyRemotePreferences(prefs, false);
      },
    });
  };

  const applyRemotePreferences = (
    remote: RemotePreferencesPayload,
    applySessionWorkbench = false
  ) => {
    const mergedSettings = mergeEditorSettings(remote.settings);
    applyThemeToDocument(mergedSettings.theme);
    applyTypographyToDocument(mergedSettings);
    persistSettings(mergedSettings);

    const patchState: Partial<WorkspaceState> = { settings: mergedSettings };
    if (typeof remote.customMotto === 'string') {
      const cleaned = remote.customMotto.trim().slice(0, 120);
      persistCustomMotto(cleaned);
      patchState.customMotto = cleaned;
    }
    if (
      typeof remote.livePptWidth === 'number' &&
      Number.isFinite(remote.livePptWidth) &&
      remote.livePptWidth >= 300 &&
      remote.livePptWidth <= 760
    ) {
      persistLivePptWidth(remote.livePptWidth);
      patchState.livePptWidth = remote.livePptWidth;
    }
    if (Array.isArray(remote.pinnedDocIds)) {
      const cleanPinned = Array.from(
        new Set(remote.pinnedDocIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
      ).slice(0, 200);
      persistIdList(PINNED_DOCS_STORAGE_KEY, cleanPinned);
      patchState.pinnedDocIds = cleanPinned;
    }
    if (Array.isArray(remote.favoriteDocIds)) {
      const cleanFav = Array.from(
        new Set(remote.favoriteDocIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
      ).slice(0, 200);
      persistIdList(FAVORITE_DOCS_STORAGE_KEY, cleanFav);
      patchState.favoriteDocIds = cleanFav;
    }
    if (remote.locale) {
      useI18nStore.getState().applyRemoteLocale(remote.locale);
    }

    const wb = remote.workbench;
    if (wb && typeof wb === 'object') {
      if (Array.isArray(wb.expandedFolders)) {
        const cleanExpanded = Array.from(
          new Set(wb.expandedFolders.filter((f): f is string => typeof f === 'string' && f.trim().length > 0))
        ).slice(0, 200);
        persistExpandedFolders(cleanExpanded);
        patchState.expandedFolders = cleanExpanded;
      }
      if (wb.docViewports && typeof wb.docViewports === 'object') {
        const mergedViewports = mergeDocViewportsMap(get().docViewports, wb.docViewports);
        persistDocViewports(mergedViewports);
        patchState.docViewports = mergedViewports;
        if (applySessionWorkbench) {
          patchState.viewportHydratedSeq = get().viewportHydratedSeq + 1;
        }
      }
      if (applySessionWorkbench) {
        if (
          wb.leftRailMode === 'outline' ||
          wb.leftRailMode === 'unknowns' ||
          wb.leftRailMode === 'concepts'
        ) {
          persistLeftRailMode(wb.leftRailMode);
          patchState.leftRailMode = wb.leftRailMode;
        }
        if (typeof wb.livePptOpen === 'boolean') {
          persistLivePptOpen(wb.livePptOpen);
          patchState.livePptOpen = wb.livePptOpen;
        }
      }
    }
    set(patchState);
  };

  const mergeWorkbenchPatch = (
    prev?: WorkbenchStateSnapshot,
    next?: WorkbenchStateSnapshot
  ): WorkbenchStateSnapshot | undefined => {
    if (!prev && !next) return undefined;
    const merged: WorkbenchStateSnapshot = {
      ...(prev ?? {}),
      ...(next ?? {}),
    };
    if (prev?.docViewports || next?.docViewports) {
      merged.docViewports = {
        ...(prev?.docViewports ?? {}),
        ...(next?.docViewports ?? {}),
      };
    }
    return merged;
  };

  const schedulePreferencesSync = (patch: PreferencesPatch, debounceMs = PREFS_SYNC_DEBOUNCE_MS) => {
    const mergedWb = mergeWorkbenchPatch(pendingPrefsPatch?.workbench, patch.workbench);
    pendingPrefsPatch = {
      ...(pendingPrefsPatch ?? {}),
      ...patch,
      ...(patch.settings || pendingPrefsPatch?.settings
        ? {
            settings: {
              ...(pendingPrefsPatch?.settings ?? {}),
              ...(patch.settings ?? {}),
            },
          }
        : {}),
      ...(mergedWb ? { workbench: mergedWb } : {}),
    };

    if (prefsSyncTimer !== null) {
      clearTimeout(prefsSyncTimer);
    }
    prefsSyncTimer = setTimeout(() => {
      prefsSyncTimer = null;
      const toSend = pendingPrefsPatch;
      pendingPrefsPatch = null;
      if (!toSend) return;
      void cloudSync.savePreferences(toSend).catch(() => {
        // Offline graceful degradation: localStorage still holds the preference
      });
    }, debounceMs);
  };

  return {
    documents: [],
    folders: [],
    exportJobs: [],
    activeDocId: '',
    initialized: false,
    settings: initialSettings,
    customMotto: initialCustomMotto,
    livePptWidth: initialLivePptWidth,
    pinnedDocIds: loadPersistedIdList(PINNED_DOCS_STORAGE_KEY),
    favoriteDocIds: loadPersistedIdList(FAVORITE_DOCS_STORAGE_KEY),
    openTabIds: loadPersistedIdList(OPEN_TABS_STORAGE_KEY),
    pinnedTabIds: loadPersistedIdList(PINNED_TABS_STORAGE_KEY),
    expandedFolders: loadPersistedExpandedFolders(),
    leftRailMode: loadPersistedLeftRailMode(),
    livePptOpen: loadPersistedLivePptOpen(),
    docViewports: loadPersistedDocViewports(),
    viewportHydratedSeq: 0,
    navHistory: createEmptyNavHistory(),
    isDirty: false,
    lastSavedAt: null,
    syncStatus: INITIAL_SYNC_STATUS,
    docVersions: {},
    trashedDocs: [],
    remoteUpdateSeq: 0,
    pendingOfflineCount: 0,

    initWorkspace: async (ownerUserId?: string) => {
      if (get().initialized) return;

      applyThemeToDocument(get().settings.theme);

      // Ensure different users on the same browser never see another user's cached local docs/prefs
      const OWNER_KEY = 'typomark-cache-owner';
      let switchedUser = false;
      if (ownerUserId && typeof window !== 'undefined') {
        try {
          const prevOwner = window.localStorage.getItem(OWNER_KEY);
          if (prevOwner && prevOwner !== ownerUserId) {
            switchedUser = true;
            await clearAllDocumentsFromDb();
            window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
            window.localStorage.removeItem(CUSTOM_MOTTO_STORAGE_KEY);
            window.localStorage.removeItem(LIVE_PPT_WIDTH_STORAGE_KEY);
            window.localStorage.removeItem(PINNED_DOCS_STORAGE_KEY);
            window.localStorage.removeItem(FAVORITE_DOCS_STORAGE_KEY);
            window.localStorage.removeItem(OPEN_TABS_STORAGE_KEY);
            window.localStorage.removeItem(PINNED_TABS_STORAGE_KEY);
            window.localStorage.removeItem(EXPANDED_FOLDERS_STORAGE_KEY);
            window.localStorage.removeItem(LEFT_RAIL_MODE_STORAGE_KEY);
            window.localStorage.removeItem(LIVE_PPT_OPEN_STORAGE_KEY);
            window.localStorage.removeItem(CURSOR_POSITIONS_STORAGE_KEY);
            window.localStorage.removeItem(ACTIVE_DOC_STORAGE_KEY);
            applyThemeToDocument(DEFAULT_EDITOR_SETTINGS.theme);
            applyTypographyToDocument(DEFAULT_EDITOR_SETTINGS);
            set({
              settings: { ...DEFAULT_EDITOR_SETTINGS },
              customMotto: '',
              livePptWidth: 440,
              pinnedDocIds: [],
              favoriteDocIds: [],
              openTabIds: [],
              pinnedTabIds: [],
              expandedFolders: null,
              leftRailMode: 'outline',
              livePptOpen: false,
              docViewports: {},
              navHistory: createEmptyNavHistory(),
            });
          }
          window.localStorage.setItem(OWNER_KEY, ownerUserId);
        } catch {
          // Ignore storage issues
        }
      }

      if (unsubscribeLocaleSync) {
        unsubscribeLocaleSync();
      }
      unsubscribeLocaleSync = onUserLocaleChange((nextLocale) => {
        schedulePreferencesSync({ locale: nextLocale });
      });

      // Step 1: Instant local hydration from IndexedDB (works 100% offline!)
      const [rawLocalDocs, persistedOutbox, baseSnapshotsMap] = await Promise.all([
        loadAllDocuments(),
        loadOutboxEntries(),
        loadAllBaseSnapshots(),
      ]);
      const outboxById = new Map(persistedOutbox.map((e) => [e.docId, e]));
      for (const entry of persistedOutbox) {
        dirtyCloudIds.add(entry.docId);
      }

      let localDocs = rawLocalDocs.map((d) => ({
        ...d,
        tags: normalizeTagsClient(d.tags),
      }));
      if (localDocs.length === 0) {
        localDocs = createStarterDocuments();
        await Promise.all(localDocs.map((d) => saveDocumentToDb(d)));
      }

      const initialVersions: Record<string, number> = {};
      for (const [docId, snap] of Object.entries(baseSnapshotsMap)) {
        initialVersions[docId] = snap.version;
      }

      const savedActiveId = loadPersistedActiveDocId();
      const explicitlyHome = savedActiveId === HOME_ACTIVE_SENTINEL;
      const firstRegularLocal = localDocs.find((d) => !isSubpageDocument(d));
      const initialActiveId = explicitlyHome
        ? ''
        : (savedActiveId && localDocs.some((d) => d.id === savedActiveId) && savedActiveId) ||
          (localDocs.some((d) => d.id === STARTER_WELCOME_ID)
            ? STARTER_WELCOME_ID
            : firstRegularLocal?.id ?? localDocs[0]?.id ?? '');

      if (initialActiveId) {
        persistActiveDocId(initialActiveId);
      } else if (explicitlyHome) {
        persistActiveDocId(HOME_ACTIVE_SENTINEL);
      }

      const localDocIds = new Set(localDocs.map((d) => d.id));
      const hydratedTabs = reconcileTabsWithDocuments(
        get().openTabIds,
        get().pinnedTabIds,
        localDocIds,
        initialActiveId
      );
      persistIdList(OPEN_TABS_STORAGE_KEY, hydratedTabs.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, hydratedTabs.pinnedTabIds);

      set({
        documents: localDocs,
        docVersions: initialVersions,
        pendingOfflineCount: persistedOutbox.length,
        activeDocId: initialActiveId,
        openTabIds: hydratedTabs.openTabIds,
        pinnedTabIds: hydratedTabs.pinnedTabIds,
        navHistory: createEmptyNavHistory(initialActiveId),
        initialized: true,
        isDirty: false,
        lastSavedAt: Date.now(),
      });

      // Step 2: Connect to Server + Aliyun OSS backend
      try {
        const health = await cloudSync.checkHealth();
        if (!health.ok) {
          set((s) => ({
            syncStatus: {
              ...s.syncStatus,
              state: 'offline',
              storageBackend: 'offline',
            },
          }));
          return;
        }

        set((s) => ({
          syncStatus: {
            ...s.syncStatus,
            state: 'syncing',
            storageBackend: health.storage,
          },
        }));

        const [{ docs: remoteMetaList, folders: remoteFolders }, remotePrefs] =
          await Promise.all([
            cloudSync.listDocs(true),
            cloudSync.getPreferences().catch(() => null),
          ]);

        if (remotePrefs) {
          applyRemotePreferences(remotePrefs, true);
        } else if (!switchedUser) {
          // First time this account syncs preferences: upload current local profile & workbench to OSS
          const currentState = get();
          void cloudSync
            .savePreferences({
              settings: currentState.settings as unknown as Record<string, unknown>,
              locale: useI18nStore.getState().locale,
              customMotto: currentState.customMotto,
              livePptWidth: currentState.livePptWidth,
              pinnedDocIds: currentState.pinnedDocIds,
              favoriteDocIds: currentState.favoriteDocIds,
              workbench: {
                activeDocId: currentState.activeDocId,
                openTabIds: currentState.openTabIds,
                pinnedTabIds: currentState.pinnedTabIds,
                ...(currentState.expandedFolders
                  ? { expandedFolders: currentState.expandedFolders }
                  : {}),
                leftRailMode: currentState.leftRailMode,
                livePptOpen: currentState.livePptOpen,
                docViewports: currentState.docViewports,
              },
            })
            .catch(() => {});
        }
        if (Array.isArray(remoteFolders)) {
          set({ folders: remoteFolders.filter((f) => !isSubpageFolder(f)) });
        }
        const activeMetas = remoteMetaList.filter((m) => !m.deletedAt);
        const trashMetas: TrashedDocInfo[] = remoteMetaList
          .filter((m) => Boolean(m.deletedAt))
          .map((m) => ({
            id: m.id,
            title: m.title,
            folder: m.folder || 'Notes',
            deletedAt: m.deletedAt,
          }));

        if (activeMetas.length === 0) {
          // Fresh cloud workspace: seed current starter/local docs into OSS!
          const versions: Record<string, number> = {};
          for (const doc of get().documents) {
            try {
              const created = await cloudSync.createDoc({
                id: doc.id,
                title: doc.title,
                folder: doc.folder,
                tags: doc.tags ?? [],
                content: doc.content,
              });
              versions[created.id] = created.version;
            } catch {
              dirtyCloudIds.add(doc.id);
            }
          }
          set((s) => ({
            docVersions: versions,
            trashedDocs: trashMetas,
            syncStatus: {
              ...s.syncStatus,
              state: 'synced',
              lastSyncedAt: Date.now(),
              storageBackend: health.storage,
            },
          }));
        } else {
          // Hydrate all active docs from OSS
          const fetched = await Promise.all(
            activeMetas.map(async (m) => {
              try {
                return await cloudSync.getDoc(m.id);
              } catch {
                return null;
              }
            })
          );

          const remoteDocs: MarkdownDocument[] = [];
          const versions: Record<string, number> = {};
          const localById = new Map(localDocs.map((d) => [d.id, d]));

          for (const item of fetched) {
            if (!item) continue;
            const outboxEntry = outboxById.get(item.id);
            if (outboxEntry?.op === 'delete') {
              continue;
            }
            if (outboxEntry?.op === 'upsert' && localById.has(item.id)) {
              remoteDocs.push(localById.get(item.id)!);
              versions[item.id] = outboxEntry.baseVersion ?? item.version;
              continue;
            }
            const local = remoteToLocal(item);
            remoteDocs.push(local);
            versions[item.id] = item.version;
            void saveDocumentToDb(local);
            void saveBaseSnapshot({
              docId: item.id,
              version: item.version,
              content: item.content,
              syncedAt: Date.now(),
            });
          }

          for (const [docId, entry] of outboxById.entries()) {
            if (entry.op === 'upsert' && !remoteDocs.some((d) => d.id === docId)) {
              const localNew = localById.get(docId);
              if (localNew) {
                remoteDocs.unshift(localNew);
              }
            }
          }

          if (remoteDocs.length > 0) {
            remoteDocs.sort((a, b) => b.updatedAt - a.updatedAt);
            const remoteWb = remotePrefs?.workbench;
            const hasRemoteWorkbenchTabs = Boolean(
              remoteWb &&
                (remoteWb.activeDocId !== undefined ||
                  Array.isArray(remoteWb.openTabIds) ||
                  Array.isArray(remoteWb.pinnedTabIds))
            );
            const currentActive = get().activeDocId;
            const stayedHome = hasRemoteWorkbenchTabs
              ? remoteWb?.activeDocId === ''
              : currentActive === '' &&
                loadPersistedActiveDocId() === HOME_ACTIVE_SENTINEL;
            const preferredActive =
              hasRemoteWorkbenchTabs && remoteWb?.activeDocId
                ? remoteWb.activeDocId
                : currentActive;
            const firstRegularRemote = remoteDocs.find((d) => !isSubpageDocument(d));
            const resolvedActive = stayedHome
              ? ''
              : (remoteDocs.some((d) => d.id === preferredActive) && preferredActive) ||
                (remoteDocs.some((d) => d.id === currentActive) && currentActive) ||
                (remoteDocs.some((d) => d.id === STARTER_WELCOME_ID)
                  ? STARTER_WELCOME_ID
                  : firstRegularRemote?.id ?? remoteDocs[0].id);

            persistActiveDocId(resolvedActive || HOME_ACTIVE_SENTINEL);
            const remoteDocIds = new Set(remoteDocs.map((d) => d.id));
            const seedOpenTabs =
              hasRemoteWorkbenchTabs && Array.isArray(remoteWb?.openTabIds)
                ? remoteWb.openTabIds
                : get().openTabIds;
            const seedPinnedTabs =
              hasRemoteWorkbenchTabs && Array.isArray(remoteWb?.pinnedTabIds)
                ? remoteWb.pinnedTabIds
                : get().pinnedTabIds;
            const remoteTabs = reconcileTabsWithDocuments(
              seedOpenTabs,
              seedPinnedTabs,
              remoteDocIds,
              resolvedActive
            );
            persistIdList(OPEN_TABS_STORAGE_KEY, remoteTabs.openTabIds);
            persistIdList(PINNED_TABS_STORAGE_KEY, remoteTabs.pinnedTabIds);
            set((s) => ({
              documents: remoteDocs,
              activeDocId: resolvedActive,
              openTabIds: remoteTabs.openTabIds,
              pinnedTabIds: remoteTabs.pinnedTabIds,
              navHistory: pruneNavHistory(s.navHistory, remoteDocIds, resolvedActive),
              docVersions: versions,
              trashedDocs: trashMetas,
              remoteUpdateSeq: s.remoteUpdateSeq + 1,
              viewportHydratedSeq: s.viewportHydratedSeq + 1,
              syncStatus: {
                ...s.syncStatus,
                state: 'synced',
                lastSyncedAt: Date.now(),
                storageBackend: health.storage,
              },
            }));

            // If cloud preferences existed from an older version without `workbench`, seed it now
            if (remotePrefs && !hasRemoteWorkbenchTabs && !switchedUser) {
              schedulePreferencesSync({
                workbench: {
                  activeDocId: resolvedActive,
                  openTabIds: remoteTabs.openTabIds,
                  pinnedTabIds: remoteTabs.pinnedTabIds,
                  ...(get().expandedFolders
                    ? { expandedFolders: get().expandedFolders! }
                    : {}),
                  leftRailMode: get().leftRailMode,
                  livePptOpen: get().livePptOpen,
                  docViewports: get().docViewports,
                },
              });
            }
          }
        }

        // Step 3: Subscribe to real-time SSE events (Notion-like live sync) & replay offline outbox
        connectRealtimeEvents();
        if (dirtyCloudIds.size > 0) {
          void flushDirtyOfflineDocs();
        }
      } catch {
        set((s) => ({
          syncStatus: {
            ...s.syncStatus,
            state: 'offline',
            storageBackend: 'offline',
          },
        }));
      }
    },

    setActiveDoc: (id: string) => {
      const { documents, activeDocId, openTabIds, pinnedTabIds, navHistory } = get();
      if (!documents.some((d) => d.id === id)) return;
      if (id === activeDocId && openTabIds.includes(id)) return;

      // Flush pending local & cloud saves before switching
      if (pendingSaveDoc) {
        const toFlush = pendingSaveDoc;
        if (autoSaveTimer !== null) {
          clearTimeout(autoSaveTimer);
          autoSaveTimer = null;
        }
        pendingSaveDoc = null;
        void saveDocumentToDb(toFlush);
      }
      if (pendingCloudDoc) {
        const toCloud = pendingCloudDoc;
        if (cloudSyncTimer !== null) {
          clearTimeout(cloudSyncTimer);
          cloudSyncTimer = null;
        }
        pendingCloudDoc = null;
        void pushDocToCloud(toCloud, false);
      }

      const nextTabs = openTabInList(openTabIds, pinnedTabIds, id, activeDocId);
      const nextHistory = pushNavHistory(navHistory, id);
      persistActiveDocId(id);
      persistIdList(OPEN_TABS_STORAGE_KEY, nextTabs.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, nextTabs.pinnedTabIds);
      set({
        activeDocId: id,
        openTabIds: nextTabs.openTabIds,
        pinnedTabIds: nextTabs.pinnedTabIds,
        navHistory: nextHistory,
        isDirty: false,
      });
      schedulePreferencesSync({
        workbench: {
          activeDocId: id,
          openTabIds: nextTabs.openTabIds,
          pinnedTabIds: nextTabs.pinnedTabIds,
        },
      });
    },

    goHome: () => {
      if (pendingSaveDoc) {
        const docToSave = pendingSaveDoc;
        pendingSaveDoc = null;
        if (autoSaveTimer !== null) {
          clearTimeout(autoSaveTimer);
          autoSaveTimer = null;
        }
        void saveDocumentToDb(docToSave);
      }
      if (pendingCloudDoc) {
        const docToPush = pendingCloudDoc;
        pendingCloudDoc = null;
        if (cloudSyncTimer !== null) {
          clearTimeout(cloudSyncTimer);
          cloudSyncTimer = null;
        }
        void pushDocToCloud(docToPush, false);
      }
      persistActiveDocId(HOME_ACTIVE_SENTINEL);
      set({ activeDocId: '', isDirty: false });
      schedulePreferencesSync({
        workbench: {
          activeDocId: '',
        },
      });
    },

    closeTab: (id: string) => {
      const { activeDocId, openTabIds, pinnedTabIds, navHistory } = get();
      if (id === activeDocId) {
        if (pendingSaveDoc) {
          const docToSave = pendingSaveDoc;
          pendingSaveDoc = null;
          if (autoSaveTimer !== null) {
            clearTimeout(autoSaveTimer);
            autoSaveTimer = null;
          }
          void saveDocumentToDb(docToSave);
        }
        if (pendingCloudDoc) {
          const docToPush = pendingCloudDoc;
          pendingCloudDoc = null;
          if (cloudSyncTimer !== null) {
            clearTimeout(cloudSyncTimer);
            cloudSyncTimer = null;
          }
          void pushDocToCloud(docToPush, false);
        }
      }
      const result = closeTabInList(openTabIds, pinnedTabIds, id, activeDocId, null);
      persistIdList(OPEN_TABS_STORAGE_KEY, result.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, result.pinnedTabIds);
      persistActiveDocId(result.nextActiveDocId || HOME_ACTIVE_SENTINEL);
      set({
        openTabIds: result.openTabIds,
        pinnedTabIds: result.pinnedTabIds,
        activeDocId: result.nextActiveDocId,
        navHistory:
          result.nextActiveDocId && result.nextActiveDocId !== activeDocId
            ? pushNavHistory(navHistory, result.nextActiveDocId)
            : navHistory,
        isDirty: false,
      });
      schedulePreferencesSync({
        workbench: {
          activeDocId: result.nextActiveDocId,
          openTabIds: result.openTabIds,
          pinnedTabIds: result.pinnedTabIds,
        },
      });
    },

    closeAllTabs: () => {
      if (pendingSaveDoc) {
        const docToSave = pendingSaveDoc;
        pendingSaveDoc = null;
        if (autoSaveTimer !== null) {
          clearTimeout(autoSaveTimer);
          autoSaveTimer = null;
        }
        void saveDocumentToDb(docToSave);
      }
      if (pendingCloudDoc) {
        const docToPush = pendingCloudDoc;
        pendingCloudDoc = null;
        if (cloudSyncTimer !== null) {
          clearTimeout(cloudSyncTimer);
          cloudSyncTimer = null;
        }
        void pushDocToCloud(docToPush, false);
      }
      const { openTabIds, pinnedTabIds } = get();
      const result = closeAllTabsInList(openTabIds, pinnedTabIds, false);
      persistIdList(OPEN_TABS_STORAGE_KEY, result.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, result.pinnedTabIds);
      persistActiveDocId(HOME_ACTIVE_SENTINEL);
      set({
        openTabIds: result.openTabIds,
        pinnedTabIds: result.pinnedTabIds,
        activeDocId: '',
        isDirty: false,
      });
      schedulePreferencesSync({
        workbench: {
          activeDocId: '',
          openTabIds: result.openTabIds,
          pinnedTabIds: result.pinnedTabIds,
        },
      });
    },

    closeOtherTabs: (keepId: string) => {
      const { activeDocId, openTabIds, pinnedTabIds, navHistory } = get();
      const result = closeOtherTabsInList(openTabIds, pinnedTabIds, keepId);
      persistIdList(OPEN_TABS_STORAGE_KEY, result.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, result.pinnedTabIds);
      persistActiveDocId(result.nextActiveDocId);
      set({
        openTabIds: result.openTabIds,
        pinnedTabIds: result.pinnedTabIds,
        activeDocId: result.nextActiveDocId,
        navHistory:
          result.nextActiveDocId !== activeDocId
            ? pushNavHistory(navHistory, result.nextActiveDocId)
            : navHistory,
        isDirty: false,
      });
      schedulePreferencesSync({
        workbench: {
          activeDocId: result.nextActiveDocId,
          openTabIds: result.openTabIds,
          pinnedTabIds: result.pinnedTabIds,
        },
      });
    },

    closeTabsToRight: (pivotId: string) => {
      const { activeDocId, openTabIds, pinnedTabIds, navHistory } = get();
      const result = closeTabsToRightInList(openTabIds, pinnedTabIds, pivotId, activeDocId);
      persistIdList(OPEN_TABS_STORAGE_KEY, result.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, result.pinnedTabIds);
      if (result.nextActiveDocId !== activeDocId) {
        persistActiveDocId(result.nextActiveDocId);
      }
      set({
        openTabIds: result.openTabIds,
        pinnedTabIds: result.pinnedTabIds,
        activeDocId: result.nextActiveDocId,
        navHistory:
          result.nextActiveDocId !== activeDocId
            ? pushNavHistory(navHistory, result.nextActiveDocId)
            : navHistory,
      });
      schedulePreferencesSync({
        workbench: {
          activeDocId: result.nextActiveDocId,
          openTabIds: result.openTabIds,
          pinnedTabIds: result.pinnedTabIds,
        },
      });
    },

    togglePinTab: (id: string) => {
      const { openTabIds, pinnedTabIds } = get();
      const result = togglePinTabInList(openTabIds, pinnedTabIds, id);
      persistIdList(OPEN_TABS_STORAGE_KEY, result.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, result.pinnedTabIds);
      set({
        openTabIds: result.openTabIds,
        pinnedTabIds: result.pinnedTabIds,
      });
      schedulePreferencesSync({
        workbench: {
          openTabIds: result.openTabIds,
          pinnedTabIds: result.pinnedTabIds,
        },
      });
      return result.pinned;
    },

    reorderTabs: (fromId: string, toId: string) => {
      const { openTabIds, pinnedTabIds } = get();
      const result = reorderTabInList(openTabIds, pinnedTabIds, fromId, toId);
      persistIdList(OPEN_TABS_STORAGE_KEY, result.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, result.pinnedTabIds);
      set({
        openTabIds: result.openTabIds,
        pinnedTabIds: result.pinnedTabIds,
      });
      schedulePreferencesSync({
        workbench: {
          openTabIds: result.openTabIds,
          pinnedTabIds: result.pinnedTabIds,
        },
      });
    },

    navigateBack: () => {
      const { documents, openTabIds, pinnedTabIds, navHistory, activeDocId } = get();
      const validIds = new Set(documents.map((d) => d.id));
      const pruned = pruneNavHistory(navHistory, validIds, activeDocId);
      const { history, targetDocId } = stepNavHistoryBack(pruned);
      if (!targetDocId || !validIds.has(targetDocId)) return false;
      const nextTabs = openTabInList(openTabIds, pinnedTabIds, targetDocId, activeDocId);
      persistActiveDocId(targetDocId);
      persistIdList(OPEN_TABS_STORAGE_KEY, nextTabs.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, nextTabs.pinnedTabIds);
      set({
        activeDocId: targetDocId,
        openTabIds: nextTabs.openTabIds,
        pinnedTabIds: nextTabs.pinnedTabIds,
        navHistory: history,
        isDirty: false,
      });
      schedulePreferencesSync({
        workbench: {
          activeDocId: targetDocId,
          openTabIds: nextTabs.openTabIds,
          pinnedTabIds: nextTabs.pinnedTabIds,
        },
      });
      return true;
    },

    navigateForward: () => {
      const { documents, openTabIds, pinnedTabIds, navHistory, activeDocId } = get();
      const validIds = new Set(documents.map((d) => d.id));
      const pruned = pruneNavHistory(navHistory, validIds, activeDocId);
      const { history, targetDocId } = stepNavHistoryForward(pruned);
      if (!targetDocId || !validIds.has(targetDocId)) return false;
      const nextTabs = openTabInList(openTabIds, pinnedTabIds, targetDocId, activeDocId);
      persistActiveDocId(targetDocId);
      persistIdList(OPEN_TABS_STORAGE_KEY, nextTabs.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, nextTabs.pinnedTabIds);
      set({
        activeDocId: targetDocId,
        openTabIds: nextTabs.openTabIds,
        pinnedTabIds: nextTabs.pinnedTabIds,
        navHistory: history,
        isDirty: false,
      });
      schedulePreferencesSync({
        workbench: {
          activeDocId: targetDocId,
          openTabIds: nextTabs.openTabIds,
          pinnedTabIds: nextTabs.pinnedTabIds,
        },
      });
      return true;
    },

    updateActiveDocContent: (content: string) => {
      const { activeDocId, documents } = get();
      const idx = documents.findIndex((d) => d.id === activeDocId);
      if (idx === -1) return;

      const current = documents[idx];
      if (current.content === content) return;

      const updatedDoc: MarkdownDocument = {
        ...current,
        content,
        updatedAt: Date.now(),
      };

      const nextDocuments = [...documents];
      nextDocuments[idx] = updatedDoc;

      set({
        documents: nextDocuments,
        isDirty: true,
      });

      scheduleSaves(updatedDoc);
    },

    updateDocumentContentById: (id: string, content: string) => {
      const { activeDocId, documents } = get();
      if (id === activeDocId) {
        get().updateActiveDocContent(content);
        return;
      }
      const idx = documents.findIndex((d) => d.id === id);
      if (idx === -1) return;

      const current = documents[idx];
      if (current.content === content) return;

      const updatedDoc: MarkdownDocument = {
        ...current,
        content,
        updatedAt: Date.now(),
      };

      const nextDocuments = [...documents];
      nextDocuments[idx] = updatedDoc;

      set({
        documents: nextDocuments,
        lastSavedAt: updatedDoc.updatedAt,
      });

      const prev = secondarySaveTimers.get(id);
      if (prev?.localTimer) clearTimeout(prev.localTimer);
      if (prev?.cloudTimer) clearTimeout(prev.cloudTimer);

      const entry = {
        doc: updatedDoc,
        localTimer: setTimeout(() => {
          const latest = secondarySaveTimers.get(id);
          if (!latest) return;
          latest.localTimer = null;
          void saveDocumentToDb(latest.doc);
        }, AUTOSAVE_DEBOUNCE_MS),
        cloudTimer: setTimeout(() => {
          const latest = secondarySaveTimers.get(id);
          if (!latest) return;
          latest.cloudTimer = null;
          const docToPush = latest.doc;
          if (!latest.localTimer) {
            secondarySaveTimers.delete(id);
          }
          void pushDocToCloud(docToPush, false);
        }, CLOUD_SYNC_DEBOUNCE_MS),
      };
      secondarySaveTimers.set(id, entry);
    },

    applyProgrammaticContent: (
      id: string,
      content: string,
      patch?: { title?: string; tags?: string[] }
    ) => {
      const { documents, activeDocId } = get();
      const idx = documents.findIndex((d) => d.id === id);
      if (idx === -1) return;

      const current = documents[idx];
      const now = Date.now();
      const nextTitle = patch?.title !== undefined ? patch.title.trim() || current.title : current.title;
      const nextTags = patch?.tags !== undefined ? normalizeTagsClient(patch.tags) : current.tags;

      const updatedDoc: MarkdownDocument = {
        ...current,
        title: nextTitle,
        tags: nextTags,
        content,
        updatedAt: now,
      };

      const nextDocuments = [...documents];
      nextDocuments[idx] = updatedDoc;

      set((s) => ({
        documents: nextDocuments,
        lastSavedAt: now,
        isDirty: false,
        remoteUpdateSeq: activeDocId === id ? s.remoteUpdateSeq + 1 : s.remoteUpdateSeq,
      }));

      void saveDocumentToDb(updatedDoc);
      void pushDocToCloud(updatedDoc, false);
    },

    flushSave: async (forceRevision = false) => {
      const { activeDocId, documents, isDirty } = get();
      if (autoSaveTimer !== null) {
        clearTimeout(autoSaveTimer);
        autoSaveTimer = null;
      }
      if (cloudSyncTimer !== null) {
        clearTimeout(cloudSyncTimer);
        cloudSyncTimer = null;
      }
      const hadPending = pendingCloudDoc !== null || pendingSaveDoc !== null;
      const docToSave =
        pendingCloudDoc ??
        pendingSaveDoc ??
        documents.find((d) => d.id === activeDocId) ??
        null;
      pendingSaveDoc = null;
      pendingCloudDoc = null;
      if (!docToSave) return;

      // Smart no-op guard: if nothing changed since last synced snapshot,
      // skip mutating `updated:` and skip sending redundant OSS/Git writes!
      const baseSnap = await loadBaseSnapshot(docToSave.id);
      const hasContentChange =
        !baseSnap || baseSnap.content !== docToSave.content;
      const needsSync =
        hadPending || isDirty || dirtyCloudIds.has(docToSave.id) || hasContentChange;

      if (!needsSync) {
        set({ isDirty: false });
        return;
      }

      // Only refresh YAML `updated:` timestamp when the user actually changed content
      let finalDoc = docToSave;
      if (forceRevision && hasContentChange) {
        const syncedContent = syncFrontmatterUpdatedTime(docToSave.content, Date.now());
        if (syncedContent !== docToSave.content) {
          finalDoc = { ...docToSave, content: syncedContent, updatedAt: Date.now() };
          set((s) => ({
            documents: s.documents.map((d) => (d.id === finalDoc.id ? finalDoc : d)),
            remoteUpdateSeq:
              s.activeDocId === finalDoc.id ? s.remoteUpdateSeq + 1 : s.remoteUpdateSeq,
          }));
        }
      }

      await saveDocumentToDb(finalDoc);
      await pushDocToCloud(finalDoc, forceRevision && hasContentChange);
      set({ isDirty: false, lastSavedAt: Date.now() });
    },

    flushBeforeUnload: () => {
      if (pendingPrefsPatch) {
        const toSend = pendingPrefsPatch;
        pendingPrefsPatch = null;
        if (prefsSyncTimer !== null) {
          clearTimeout(prefsSyncTimer);
          prefsSyncTimer = null;
        }
        cloudSync.savePreferencesKeepalive(toSend);
      }
      const target = pendingCloudDoc ?? pendingSaveDoc;
      if (target) {
        const baseVersion = get().docVersions[target.id];
        cloudSync.saveDocKeepalive(
          {
            id: target.id,
            title: target.title,
            folder: target.folder,
            tags: target.tags ?? [],
            content: target.content,
          },
          baseVersion
        );
      }
      for (const entry of secondarySaveTimers.values()) {
        const subDoc = entry.doc;
        cloudSync.saveDocKeepalive(
          {
            id: subDoc.id,
            title: subDoc.title,
            folder: subDoc.folder,
            tags: subDoc.tags ?? [],
            content: subDoc.content,
          },
          get().docVersions[subDoc.id]
        );
      }
    },

    createDocument: (title?: string, folder?: string, content?: string, tags?: string[]) => {
      const { documents, folders } = get();
      const now = Date.now();
      const baseTitle = title?.trim() || `Untitled ${documents.length + 1}.md`;
      const normalizedTitle = baseTitle.endsWith('.md') ? baseTitle : `${baseTitle}.md`;
      const displayName = normalizedTitle.replace(/\.md$/i, '');
      const normalizedFolder =
        folder === undefined ? 'Notes' : folder.trim();
      const normalizedTags = normalizeTagsClient(tags);

      const rawBody = content ?? '';
      const { markdown: initialContent, data: fmData } = ensureStandardFrontmatter(rawBody, {
        title: displayName,
        createdAt: now,
        updatedAt: now,
        tags: normalizedTags,
      });

      const newDoc: MarkdownDocument = {
        id: generateDocumentId(),
        title: normalizedTitle,
        folder: normalizedFolder,
        tags: fmData.tags.length > 0 ? normalizeTagsClient(fmData.tags) : normalizedTags,
        content: initialContent,
        createdAt: now,
        updatedAt: now,
      };

      const nextDocuments = [newDoc, ...documents];
      const nextFolders =
        !normalizedFolder || folders.includes(normalizedFolder)
          ? folders
          : [...folders, normalizedFolder].sort((a, b) => a.localeCompare(b));
      persistActiveDocId(newDoc.id);
      const { openTabIds, pinnedTabIds, activeDocId: prevActiveId, navHistory } = get();
      const createdTabs = openTabInList(openTabIds, pinnedTabIds, newDoc.id, prevActiveId);
      persistIdList(OPEN_TABS_STORAGE_KEY, createdTabs.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, createdTabs.pinnedTabIds);

      set({
        documents: nextDocuments,
        folders: nextFolders,
        activeDocId: newDoc.id,
        openTabIds: createdTabs.openTabIds,
        pinnedTabIds: createdTabs.pinnedTabIds,
        navHistory: pushNavHistory(navHistory, newDoc.id),
        isDirty: false,
        lastSavedAt: now,
      });

      void saveDocumentToDb(newDoc);
      void cloudSync
        .createDoc({
          id: newDoc.id,
          title: newDoc.title,
          folder: newDoc.folder,
          tags: newDoc.tags,
          content: newDoc.content,
        })
        .then((created) => {
          void saveBaseSnapshot({
            docId: created.id,
            version: created.version,
            content: created.content,
            syncedAt: Date.now(),
          });
          set((s) => ({
            docVersions: { ...s.docVersions, [created.id]: created.version },
            syncStatus: { ...s.syncStatus, state: 'synced', lastSyncedAt: Date.now() },
          }));
        })
        .catch(() => {
          void markDocOfflineDirty(newDoc, 'upsert');
          set((s) => ({
            syncStatus: { ...s.syncStatus, state: 'offline' },
          }));
        });

      return newDoc;
    },

    createSubpageDocument: (options: {
      title: string;
      body?: string;
      parentTitle?: string;
      parentId?: string;
      tags?: string[];
    }) => {
      const { documents } = get();
      const now = Date.now();
      const cleanConcept = normalizeConceptTitle(options.title) || `Concept ${documents.length + 1}`;
      const normalizedTitle = `${cleanConcept}.md`;
      const normalizedTags = normalizeTagsClient(options.tags);

      const initialContent = buildSubpageMarkdown({
        title: cleanConcept,
        body: options.body,
        parentTitle: options.parentTitle,
        parentId: options.parentId,
        createdAt: now,
        tags: normalizedTags,
      });

      const newDoc: MarkdownDocument = {
        id: generateDocumentId(),
        title: normalizedTitle,
        folder: SUBPAGES_FOLDER,
        tags: normalizedTags,
        content: initialContent,
        createdAt: now,
        updatedAt: now,
      };

      set({
        documents: [newDoc, ...documents],
        lastSavedAt: now,
      });

      void saveDocumentToDb(newDoc);
      void cloudSync
        .createDoc({
          id: newDoc.id,
          title: newDoc.title,
          folder: newDoc.folder,
          tags: newDoc.tags,
          content: newDoc.content,
        })
        .then((created) => {
          void saveBaseSnapshot({
            docId: created.id,
            version: created.version,
            content: created.content,
            syncedAt: Date.now(),
          });
          set((s) => ({
            docVersions: { ...s.docVersions, [created.id]: created.version },
            syncStatus: { ...s.syncStatus, state: 'synced', lastSyncedAt: Date.now() },
          }));
        })
        .catch(() => {
          void markDocOfflineDirty(newDoc, 'upsert');
          set((s) => ({
            syncStatus: { ...s.syncStatus, state: 'offline' },
          }));
        });

      return newDoc;
    },

    renameDocument: (id: string, newTitle: string) => {
      const trimmed = newTitle.trim();
      if (!trimmed) return;

      const { documents, activeDocId } = get();
      const idx = documents.findIndex((d) => d.id === id);
      if (idx === -1) return;

      const current = documents[idx];
      const now = Date.now();
      const cleanDisplay = trimmed.replace(/\.md$/i, '');
      const extracted = extractFrontmatter(current.content);
      let nextContent = current.content;
      if (extracted.hasFrontmatter) {
        nextContent = upsertFrontmatter(current.content, {
          title: cleanDisplay,
          date: extracted.data.date || formatYamlDate(current.createdAt),
          updated: formatYamlDate(now),
          tags: extracted.data.tags ?? current.tags ?? [],
          description: extracted.data.description,
          author: extracted.data.author,
          categories: extracted.data.categories,
          draft: extracted.data.draft,
          custom: extracted.data.custom ?? {},
        });
      }

      const updatedDoc: MarkdownDocument = {
        ...current,
        title: trimmed,
        content: nextContent,
        updatedAt: now,
      };

      const nextDocuments = [...documents];
      nextDocuments[idx] = updatedDoc;

      set((s) => ({
        documents: nextDocuments,
        lastSavedAt: now,
        remoteUpdateSeq:
          nextContent !== current.content && activeDocId === id
            ? s.remoteUpdateSeq + 1
            : s.remoteUpdateSeq,
      }));
      void saveDocumentToDb(updatedDoc);
      void pushDocToCloud(updatedDoc, false);
    },

    togglePinDocument: (id: string) => {
      const { pinnedDocIds } = get();
      const exists = pinnedDocIds.includes(id);
      const next = exists
        ? pinnedDocIds.filter((item) => item !== id)
        : [id, ...pinnedDocIds].slice(0, 200);
      persistIdList(PINNED_DOCS_STORAGE_KEY, next);
      set({ pinnedDocIds: next });
      schedulePreferencesSync({ pinnedDocIds: next });
      return !exists;
    },

    toggleFavoriteDocument: (id: string) => {
      const { favoriteDocIds } = get();
      const exists = favoriteDocIds.includes(id);
      const next = exists
        ? favoriteDocIds.filter((item) => item !== id)
        : [id, ...favoriteDocIds].slice(0, 200);
      persistIdList(FAVORITE_DOCS_STORAGE_KEY, next);
      set({ favoriteDocIds: next });
      schedulePreferencesSync({ favoriteDocIds: next });
      return !exists;
    },

    moveDocumentToFolder: (id: string, folder: string) => {
      get().moveDocumentsToFolder([id], folder);
    },

    moveDocumentsToFolder: (ids: string[], folder: string) => {
      const targetFolder = folder.trim();
      const idSet = new Set(ids);
      if (idSet.size === 0) return 0;

      const { documents, folders } = get();
      const now = Date.now();
      const movedDocs: MarkdownDocument[] = [];
      const nextDocuments = documents.map((doc) => {
        if (!idSet.has(doc.id) || doc.folder === targetFolder) return doc;
        const updated: MarkdownDocument = { ...doc, folder: targetFolder, updatedAt: now };
        movedDocs.push(updated);
        return updated;
      });

      if (movedDocs.length === 0) return 0;

      const nextFolders =
        !targetFolder || folders.includes(targetFolder)
          ? folders
          : [...folders, targetFolder].sort((a, b) => a.localeCompare(b));

      set({ documents: nextDocuments, folders: nextFolders, lastSavedAt: now });
      for (const updatedDoc of movedDocs) {
        void saveDocumentToDb(updatedDoc);
        void pushDocToCloud(updatedDoc, false);
      }
      return movedDocs.length;
    },

    setDocumentTags: (id: string, tags: string[]) => {
      const normalized = normalizeTagsClient(tags);
      const { documents, activeDocId } = get();
      const idx = documents.findIndex((d) => d.id === id);
      if (idx === -1) return;

      const current = documents[idx];
      const now = Date.now();
      const extracted = extractFrontmatter(current.content);
      const nextContent = upsertFrontmatter(current.content, {
        title: extracted.data.title || current.title.replace(/\.md$/i, ''),
        date: extracted.data.date || formatYamlDate(current.createdAt),
        updated: formatYamlDate(now),
        tags: normalized,
        description: extracted.data.description,
        author: extracted.data.author,
        categories: extracted.data.categories,
        draft: extracted.data.draft,
        custom: extracted.data.custom ?? {},
      });

      const updatedDoc: MarkdownDocument = {
        ...current,
        tags: normalized,
        content: nextContent,
        updatedAt: now,
      };
      const nextDocuments = [...documents];
      nextDocuments[idx] = updatedDoc;

      set((s) => ({
        documents: nextDocuments,
        lastSavedAt: now,
        remoteUpdateSeq:
          nextContent !== current.content && activeDocId === id
            ? s.remoteUpdateSeq + 1
            : s.remoteUpdateSeq,
      }));
      void saveDocumentToDb(updatedDoc);
      void pushDocToCloud(updatedDoc, false);
    },

    createFolder: async (name: string) => {
      const cleaned = name
        .replace(/\\/g, '/')
        .split('/')
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s !== '.' && s !== '..')
        .join('/');
      if (!cleaned) return;

      set((s) => ({
        folders: s.folders.includes(cleaned)
          ? s.folders
          : [...s.folders, cleaned].sort((a, b) => a.localeCompare(b)),
      }));

      try {
        const folders = await cloudSync.createFolder(cleaned);
        set({ folders });
      } catch {
        // Optimistic local folder remains
      }
    },

    renameFolder: async (from: string, to: string) => {
      const cleanFrom = from.trim();
      const cleanTo = to.trim();
      if (!cleanFrom || !cleanTo || cleanFrom === cleanTo) return;

      set((s) => {
        const nextDocs = s.documents.map((d) => {
          if (d.folder === cleanFrom) return { ...d, folder: cleanTo, updatedAt: Date.now() };
          if (d.folder.startsWith(`${cleanFrom}/`)) {
            return { ...d, folder: `${cleanTo}${d.folder.slice(cleanFrom.length)}`, updatedAt: Date.now() };
          }
          return d;
        });
        const nextFolders = Array.from(
          new Set(
            s.folders.map((f) => {
              if (f === cleanFrom) return cleanTo;
              if (f.startsWith(`${cleanFrom}/`)) return `${cleanTo}${f.slice(cleanFrom.length)}`;
              return f;
            })
          )
        ).sort((a, b) => a.localeCompare(b));
        for (const doc of nextDocs) {
          void saveDocumentToDb(doc);
        }
        return { documents: nextDocs, folders: nextFolders };
      });

      try {
        const folders = await cloudSync.renameFolder(cleanFrom, cleanTo);
        set({ folders });
      } catch {
        // Ignore offline error
      }
    },

    deleteFolder: async (name: string) => {
      const target = name.trim();
      if (!target) return;
      const fallback = target === 'Notes' ? '' : 'Notes';

      set((s) => {
        const nextDocs = s.documents.map((d) => {
          if (d.folder === target || d.folder.startsWith(`${target}/`)) {
            return { ...d, folder: fallback, updatedAt: Date.now() };
          }
          return d;
        });
        const nextFolders = s.folders.filter(
          (f) => f !== target && !f.startsWith(`${target}/`)
        );
        for (const doc of nextDocs) {
          void saveDocumentToDb(doc);
        }
        return { documents: nextDocs, folders: nextFolders };
      });

      try {
        const folders = await cloudSync.deleteFolder(target, fallback);
        set({ folders });
      } catch {
        // Ignore offline error
      }
    },

    deleteDocument: (id: string) => {
      get().deleteDocuments([id]);
    },

    deleteDocuments: (ids: string[]) => {
      const idSet = new Set(ids);
      if (idSet.size === 0) return 0;

      const { documents, activeDocId } = get();
      const targets = documents.filter((d) => idSet.has(d.id));
      if (targets.length === 0) return 0;

      let remaining = documents.filter((d) => !idSet.has(d.id));

      for (const target of targets) {
        void deleteDocumentFromDb(target.id);
        void cloudSync
          .deleteDoc(target.id)
          .then(({ deletedAt }) => {
            set((s) => ({
              trashedDocs: [
                { id: target.id, title: target.title, folder: target.folder, deletedAt },
                ...s.trashedDocs.filter((t) => t.id !== target.id),
              ],
            }));
          })
          .catch(() => {
            void markDocOfflineDirty(target, 'delete');
            set((s) => ({
              syncStatus: { ...s.syncStatus, state: 'offline' },
            }));
          });
      }

      if (remaining.length === 0) {
        const now = Date.now();
        const { markdown: initialContent } = ensureStandardFrontmatter('', {
          title: 'Untitled',
          createdAt: now,
          updatedAt: now,
          tags: [],
        });
        const fallbackDoc: MarkdownDocument = {
          id: generateDocumentId(),
          title: 'Untitled.md',
          folder: 'Notes',
          tags: [],
          content: initialContent,
          createdAt: now,
          updatedAt: now,
        };
        remaining = [fallbackDoc];
        void saveDocumentToDb(fallbackDoc);
        void cloudSync
          .createDoc({
            id: fallbackDoc.id,
            title: fallbackDoc.title,
            folder: fallbackDoc.folder,
            content: fallbackDoc.content,
          })
          .then((created) => {
            void saveBaseSnapshot({
              docId: created.id,
              version: created.version,
              content: created.content,
              syncedAt: Date.now(),
            });
            set((s) => ({
              docVersions: { ...s.docVersions, [created.id]: created.version },
            }));
          })
          .catch(() => {
            void markDocOfflineDirty(fallbackDoc, 'upsert');
          });
      }

      const firstRegularRemaining = remaining.find((d) => !isSubpageDocument(d));
      const nextActiveId = idSet.has(activeDocId)
        ? (firstRegularRemaining?.id ?? remaining[0].id)
        : activeDocId;
      const { pinnedDocIds, favoriteDocIds, openTabIds, pinnedTabIds, navHistory } = get();
      const nextPinned = pinnedDocIds.filter((id) => !idSet.has(id));
      const nextFav = favoriteDocIds.filter((id) => !idSet.has(id));
      if (nextPinned.length !== pinnedDocIds.length) {
        persistIdList(PINNED_DOCS_STORAGE_KEY, nextPinned);
        schedulePreferencesSync({ pinnedDocIds: nextPinned });
      }
      if (nextFav.length !== favoriteDocIds.length) {
        persistIdList(FAVORITE_DOCS_STORAGE_KEY, nextFav);
        schedulePreferencesSync({ favoriteDocIds: nextFav });
      }
      const remainingIds = new Set(remaining.map((d) => d.id));
      const nextTabs = reconcileTabsWithDocuments(
        openTabIds,
        pinnedTabIds,
        remainingIds,
        nextActiveId
      );
      persistIdList(OPEN_TABS_STORAGE_KEY, nextTabs.openTabIds);
      persistIdList(PINNED_TABS_STORAGE_KEY, nextTabs.pinnedTabIds);
      persistActiveDocId(nextActiveId);
      set({
        documents: remaining,
        activeDocId: nextActiveId,
        openTabIds: nextTabs.openTabIds,
        pinnedTabIds: nextTabs.pinnedTabIds,
        navHistory: pruneNavHistory(navHistory, remainingIds, nextActiveId),
        pinnedDocIds: nextPinned,
        favoriteDocIds: nextFav,
        isDirty: false,
      });
      return targets.length;
    },

    duplicateDocument: (id: string) => {
      const { documents } = get();
      const source = documents.find((d) => d.id === id);
      if (!source) return null;

      const baseName = source.title.replace(/\.md$/i, '');
      return get().createDocument(
        `${baseName} (Copy).md`,
        source.folder,
        source.content
      );
    },

    importDocuments: (docs: ImportedDocumentInput[]) => {
      if (docs.length === 0) return [];
      const now = Date.now();
      const created: MarkdownDocument[] = docs.map((item, idx) => ({
        id: generateDocumentId(),
        title: item.title.trim() || `Imported ${idx + 1}.md`,
        folder: item.folder?.trim() || 'Imported',
        tags: [],
        content: item.content,
        createdAt: now - idx,
        updatedAt: now - idx,
        localFileName: item.localFileName,
      }));

      const nextDocuments = [...created, ...get().documents];
      const firstId = created[0].id;
      persistActiveDocId(firstId);

      set({
        documents: nextDocuments,
        activeDocId: firstId,
        isDirty: false,
        lastSavedAt: now,
      });

      for (const doc of created) {
        void saveDocumentToDb(doc);
        void cloudSync
          .createDoc({
            id: doc.id,
            title: doc.title,
            folder: doc.folder,
            content: doc.content,
          })
          .then((res) => {
            set((s) => ({
              docVersions: { ...s.docVersions, [res.id]: res.version },
            }));
          })
          .catch(() => {
            dirtyCloudIds.add(doc.id);
          });
      }

      return created;
    },

    updateSettings: (partial: Partial<EditorSettings>) => {
      const current = get().settings;
      const next: EditorSettings = {
        ...current,
        ...partial,
        sidebarWidth:
          partial.sidebarWidth !== undefined
            ? Math.min(460, Math.max(180, partial.sidebarWidth))
            : current.sidebarWidth,
      };
      if (partial.theme && partial.theme !== current.theme) {
        applyThemeToDocument(partial.theme);
      }
      if (
        partial.cjkFont !== undefined ||
        partial.latinFont !== undefined ||
        partial.monoFont !== undefined ||
        partial.fontCdnSource !== undefined ||
        partial.customFontCssUrl !== undefined ||
        partial.customFontFamily !== undefined ||
        partial.lineHeight !== undefined
      ) {
        applyTypographyToDocument(next);
      }
      persistSettings(next);
      set({ settings: next });
      schedulePreferencesSync({ settings: next as unknown as Record<string, unknown> });
    },

    setTheme: (theme: TyporaTheme) => {
      applyThemeToDocument(theme);
      const next: EditorSettings = { ...get().settings, theme };
      persistSettings(next);
      set({ settings: next });
      schedulePreferencesSync({ settings: next as unknown as Record<string, unknown> });
    },

    setCustomMotto: (motto: string) => {
      const cleaned = motto.trim().slice(0, 120);
      persistCustomMotto(cleaned);
      set({ customMotto: cleaned });
      schedulePreferencesSync({ customMotto: cleaned });
    },

    setLivePptWidth: (width: number) => {
      const clamped = Math.min(760, Math.max(300, Math.round(width)));
      persistLivePptWidth(clamped);
      set({ livePptWidth: clamped });
      schedulePreferencesSync({ livePptWidth: clamped });
    },

    setExpandedFolders: (folders: string[]) => {
      const clean = Array.from(
        new Set(folders.filter((f): f is string => typeof f === 'string' && f.trim().length > 0))
      ).slice(0, 200);
      persistExpandedFolders(clean);
      set({ expandedFolders: clean });
      schedulePreferencesSync({ workbench: { expandedFolders: clean } });
    },

    setLeftRailMode: (mode: 'outline' | 'unknowns' | 'concepts') => {
      persistLeftRailMode(mode);
      set({ leftRailMode: mode });
      schedulePreferencesSync({ workbench: { leftRailMode: mode } });
    },

    setLivePptOpen: (open: boolean) => {
      persistLivePptOpen(open);
      set({ livePptOpen: open });
      schedulePreferencesSync({ workbench: { livePptOpen: open } });
    },

    saveDocViewport: (docId: string, viewport: DocViewportState) => {
      if (!docId) return;
      const topLine =
        typeof viewport.topLine === 'number' && Number.isFinite(viewport.topLine) && viewport.topLine >= 1
          ? Math.round(viewport.topLine)
          : undefined;
      const normalized: DocViewportState = {
        anchor: Math.max(0, Math.round(viewport.anchor)),
        head: Math.max(0, Math.round(viewport.head)),
        scrollTop: Math.max(0, Math.round(viewport.scrollTop)),
        ...(topLine !== undefined ? { topLine } : {}),
        updatedAt: typeof viewport.updatedAt === 'number' ? viewport.updatedAt : Date.now(),
      };
      const prev = get().docViewports[docId];
      // Skip no-op updates (same cursor, topLine, and scroll within 4px) to avoid noisy writes
      if (
        prev &&
        prev.anchor === normalized.anchor &&
        prev.head === normalized.head &&
        prev.topLine === normalized.topLine &&
        Math.abs(prev.scrollTop - normalized.scrollTop) <= 4
      ) {
        return;
      }
      const nextMap = { ...get().docViewports, [docId]: normalized };
      persistDocViewports(nextMap);
      set({ docViewports: nextMap });
      // Fast 450ms debounce for responsive cross-browser sync; flushed immediately on blur/hide/unload
      schedulePreferencesSync({ workbench: { docViewports: { [docId]: normalized } } }, 450);
    },

    toggleSourceMode: () => {
      const next = { ...get().settings, sourceMode: !get().settings.sourceMode };
      persistSettings(next);
      set({ settings: next });
      schedulePreferencesSync({ settings: next as unknown as Record<string, unknown> });
    },

    toggleFocusMode: () => {
      const next = { ...get().settings, focusMode: !get().settings.focusMode };
      persistSettings(next);
      set({ settings: next });
      schedulePreferencesSync({ settings: next as unknown as Record<string, unknown> });
    },

    toggleTypewriterMode: () => {
      const next = { ...get().settings, typewriterMode: !get().settings.typewriterMode };
      persistSettings(next);
      set({ settings: next });
      schedulePreferencesSync({ settings: next as unknown as Record<string, unknown> });
    },

    toggleEmacsMode: () => {
      const next = { ...get().settings, emacsMode: !get().settings.emacsMode };
      persistSettings(next);
      set({ settings: next });
      schedulePreferencesSync({ settings: next as unknown as Record<string, unknown> });
    },

    toggleSidebar: () => {
      const next = { ...get().settings, sidebarOpen: !get().settings.sidebarOpen };
      persistSettings(next);
      set({ settings: next });
      schedulePreferencesSync({ settings: next as unknown as Record<string, unknown> });
    },

    toggleOutline: () => {
      const next = { ...get().settings, outlineOpen: !get().settings.outlineOpen };
      persistSettings(next);
      set({ settings: next });
      schedulePreferencesSync({ settings: next as unknown as Record<string, unknown> });
    },

    resetStarterDocs: async () => {
      const starters = createStarterDocuments();
      const starterIds = new Set(starters.map((d) => d.id));
      const existingNonStarters = get().documents.filter((d) => !starterIds.has(d.id));
      const nextDocuments = [...starters, ...existingNonStarters];

      await Promise.all(starters.map((d) => saveDocumentToDb(d)));
      for (const doc of starters) {
        void pushDocToCloud(doc, true);
      }

      persistActiveDocId(STARTER_WELCOME_ID);
      set((s) => ({
        documents: nextDocuments,
        activeDocId: STARTER_WELCOME_ID,
        isDirty: false,
        lastSavedAt: Date.now(),
        remoteUpdateSeq: s.remoteUpdateSeq + 1,
      }));
    },

    refreshTrashedDocs: async () => {
      try {
        const { docs } = await cloudSync.listDocs(true);
        const trashed: TrashedDocInfo[] = docs
          .filter((d) => Boolean(d.deletedAt))
          .map((d) => ({
            id: d.id,
            title: d.title,
            folder: d.folder || 'Notes',
            deletedAt: d.deletedAt,
          }));
        set({ trashedDocs: trashed });
      } catch {
        // Offline
      }
    },

    restoreRevision: async (docId: string, revKey: string) => {
      const restored = await cloudSync.restoreRevision(docId, revKey);
      const localDoc = remoteToLocal(restored);
      await saveDocumentToDb(localDoc);
      set((s) => ({
        documents: s.documents.map((d) => (d.id === docId ? localDoc : d)),
        docVersions: { ...s.docVersions, [docId]: restored.version },
        remoteUpdateSeq: s.remoteUpdateSeq + 1,
        isDirty: false,
        lastSavedAt: Date.now(),
        syncStatus: { ...s.syncStatus, state: 'synced', lastSyncedAt: Date.now() },
      }));
    },

    restoreTrashedDoc: async (id: string) => {
      const restored = await cloudSync.restoreDoc(id);
      const localDoc = remoteToLocal(restored);
      await saveDocumentToDb(localDoc);
      persistActiveDocId(localDoc.id);
      set((s) => ({
        documents: [localDoc, ...s.documents.filter((d) => d.id !== localDoc.id)],
        activeDocId: localDoc.id,
        docVersions: { ...s.docVersions, [localDoc.id]: restored.version },
        trashedDocs: s.trashedDocs.filter((t) => t.id !== id),
        remoteUpdateSeq: s.remoteUpdateSeq + 1,
      }));
    },

    resolveConflict: async (choice: 'keep-mine' | 'load-server') => {
      const conflict = get().syncStatus.conflictDoc;
      if (!conflict) return;
      const localDoc = get().documents.find((d) => d.id === conflict.id);
      if (!localDoc) return;

      if (choice === 'load-server') {
        const merged: MarkdownDocument = {
          ...localDoc,
          title: conflict.serverTitle,
          content: conflict.serverContent,
          updatedAt: Date.now(),
        };
        await saveDocumentToDb(merged);
        set((s) => ({
          documents: s.documents.map((d) => (d.id === conflict.id ? merged : d)),
          docVersions: { ...s.docVersions, [conflict.id]: conflict.serverVersion },
          remoteUpdateSeq: s.remoteUpdateSeq + 1,
          isDirty: false,
          syncStatus: {
            ...s.syncStatus,
            state: 'synced',
            conflictDoc: null,
            error: undefined,
            lastSyncedAt: Date.now(),
          },
        }));
      } else {
        // Keep local content, rebasing onto serverVersion (server already saved a conflict snapshot in OSS!)
        set((s) => ({
          docVersions: { ...s.docVersions, [conflict.id]: conflict.serverVersion },
          syncStatus: { ...s.syncStatus, conflictDoc: null, error: undefined },
        }));
        await pushDocToCloud(localDoc, true);
      }
    },

    restoreGitCommit: async (docId: string, sha: string) => {
      const restored = await cloudSync.restoreGitCommit(docId, sha);
      const localDoc = remoteToLocal(restored);
      await saveDocumentToDb(localDoc);
      await saveBaseSnapshot({
        docId: localDoc.id,
        version: restored.version,
        content: localDoc.content,
        syncedAt: Date.now(),
      });
      set((s) => ({
        documents: s.documents.map((d) => (d.id === docId ? localDoc : d)),
        docVersions: { ...s.docVersions, [docId]: restored.version },
        remoteUpdateSeq: s.activeDocId === docId ? s.remoteUpdateSeq + 1 : s.remoteUpdateSeq,
        isDirty: false,
        lastSavedAt: Date.now(),
      }));
    },

    flushOfflineOutbox: async () => {
      await flushDirtyOfflineDocs();
    },

    uploadImageAsset: async (file: File | Blob, filename?: string): Promise<string> => {
      try {
        return await cloudSync.uploadAsset(file, filename);
      } catch {
        // Offline graceful fallback to IndexedDB
        return await saveImageBlob(file, filename);
      }
    },

    enqueueWorkspaceExport: async (opts = {}) => {
      const job = await cloudSync.enqueueExport(opts);
      set((s) => ({
        exportJobs: [job, ...s.exportJobs.filter((j) => j.id !== job.id)].slice(0, 20),
      }));
      return job;
    },

    refreshExportJobs: async () => {
      try {
        const jobs = await cloudSync.listExports();
        set({ exportJobs: jobs });
      } catch {
        // Ignore offline error
      }
    },

    importWorkspaceZip: async (file: File) => {
      const res = await cloudSync.importZip(file);
      const localDocs = res.docs.map(remoteToLocal);
      const nextVersions: Record<string, number> = { ...get().docVersions };
      for (const remote of res.docs) {
        nextVersions[remote.id] = remote.version;
      }
      for (const doc of localDocs) {
        void saveDocumentToDb(doc);
      }

      set((s) => {
        const existingIds = new Set(localDocs.map((d) => d.id));
        const merged = [
          ...localDocs,
          ...s.documents.filter((d) => !existingIds.has(d.id)),
        ];
        const nextActiveId = localDocs[0]?.id ?? s.activeDocId;
        if (nextActiveId) persistActiveDocId(nextActiveId);
        return {
          documents: merged,
          folders: res.folders,
          activeDocId: nextActiveId,
          docVersions: nextVersions,
          remoteUpdateSeq: s.remoteUpdateSeq + 1,
          lastSavedAt: Date.now(),
        };
      });

      return {
        importedDocs: res.importedDocs,
        importedFolders: res.importedFolders,
        importedAssets: res.importedAssets,
      };
    },

    resetWorkspace: async () => {
      if (disconnectEvents) {
        disconnectEvents();
        disconnectEvents = null;
      }
      if (unsubscribeLocaleSync) {
        unsubscribeLocaleSync();
        unsubscribeLocaleSync = null;
      }
      if (autoSaveTimer !== null) {
        clearTimeout(autoSaveTimer);
        autoSaveTimer = null;
      }
      if (cloudSyncTimer !== null) {
        clearTimeout(cloudSyncTimer);
        cloudSyncTimer = null;
      }
      if (prefsSyncTimer !== null) {
        clearTimeout(prefsSyncTimer);
        prefsSyncTimer = null;
      }
      pendingSaveDoc = null;
      pendingCloudDoc = null;
      pendingPrefsPatch = null;
      dirtyCloudIds.clear();
      await clearAllDocumentsFromDb();
      set({
        documents: [],
        folders: [],
        exportJobs: [],
        activeDocId: '',
        initialized: false,
        isDirty: false,
        lastSavedAt: null,
        syncStatus: INITIAL_SYNC_STATUS,
        docVersions: {},
        trashedDocs: [],
        remoteUpdateSeq: 0,
      });
    },
  };
});
