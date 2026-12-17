import type { ExportJobInfo } from '../types';

export type SyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'conflict'
  | 'error';

export interface CloudSyncStatus {
  state: SyncState;
  onlinePeers: number;
  lastSyncedAt: number | null;
  storageBackend: 'oss' | 'local' | 'offline';
  error?: string;
  conflictDoc?: {
    id: string;
    serverContent: string;
    serverVersion: number;
    serverTitle: string;
  } | null;
}

export interface RemoteGitCommit {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  timestamp: number;
  docId?: string;
}

export interface RemoteRevision {
  key: string;
  version: number;
  timestamp: number;
  size: number;
  reason?: string;
}

export interface RemoteDocMeta {
  id: string;
  title: string;
  folder: string;
  tags?: string[];
  version: number;
  sha256?: string;
  size?: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
  ossKey?: string;
}

export interface RemoteDocPayload {
  id: string;
  title: string;
  folder: string;
  tags?: string[];
  content: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface CloudHealthInfo {
  ok: boolean;
  storage: 'oss' | 'local' | 'offline';
  bucket: string | null;
  prefix: string;
  pendingOssWrites: number;
  workspaces: string[];
  uptime: number;
}

export type SaveDocResult =
  | {
      ok: true;
      doc: RemoteDocPayload;
      changed: boolean;
      autoMerged?: boolean;
      revisionKey?: string;
    }
  | {
      ok: false;
      conflict: true;
      serverDoc: RemoteDocPayload;
      conflictRevisionKey?: string;
    }
  | {
      ok: false;
      conflict?: false;
      offline?: boolean;
      status?: number;
      error: string;
    };

export interface PresenceEventPayload {
  onlineCount: number;
  clients: Array<{ clientId: string; connectedAt: number }>;
}

export interface DocViewportState {
  anchor: number;
  head: number;
  scrollTop: number;
  topLine?: number;
  updatedAt: number;
}

export interface WorkbenchStateSnapshot {
  activeDocId?: string;
  openTabIds?: string[];
  pinnedTabIds?: string[];
  expandedFolders?: string[];
  leftRailMode?: 'outline' | 'unknowns' | 'concepts';
  livePptOpen?: boolean;
  docViewports?: Record<string, DocViewportState>;
}

export interface RemotePreferencesPayload {
  settings: Record<string, string | number | boolean>;
  locale?: 'zh-CN' | 'en' | 'ja';
  customMotto?: string;
  livePptWidth?: number;
  pinnedDocIds?: string[];
  favoriteDocIds?: string[];
  workbench?: WorkbenchStateSnapshot;
  updatedAt: number;
}

export interface PreferencesPatch {
  settings?: Record<string, unknown>;
  locale?: 'zh-CN' | 'en' | 'ja';
  customMotto?: string;
  livePptWidth?: number;
  pinnedDocIds?: string[];
  favoriteDocIds?: string[];
  workbench?: WorkbenchStateSnapshot;
}

export interface CloudEventHandlers {
  onDocCreated?: (doc: RemoteDocPayload, clientId?: string) => void;
  onDocUpdated?: (doc: RemoteDocPayload, clientId?: string) => void;
  onDocDeleted?: (payload: { id: string; deletedAt: number; clientId?: string }) => void;
  onDocRestored?: (doc: RemoteDocPayload, clientId?: string) => void;
  onFoldersUpdated?: (folders: string[], clientId?: string) => void;
  onExportUpdated?: (job: ExportJobInfo) => void;
  onPreferencesUpdated?: (preferences: RemotePreferencesPayload, clientId?: string) => void;
  onPresence?: (payload: PresenceEventPayload) => void;
  onConnectionChange?: (connected: boolean) => void;
}

export interface SaveDocInput {
  id: string;
  title: string;
  folder: string;
  tags?: string[];
  content: string;
}

export interface CreateDocInput {
  id?: string;
  title: string;
  folder?: string;
  tags?: string[];
  content: string;
}

export interface ZipImportResponse {
  importedDocs: number;
  importedFolders: number;
  importedAssets: number;
  docs: RemoteDocPayload[];
  folders: string[];
}

const SAFE_WS_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const KEEPALIVE_MAX_BYTES = 60 * 1024; // Browsers enforce ~64KB keepalive body limit

function generateClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function detectInitialWorkspace(): string {
  if (typeof window === 'undefined') return 'default';
  try {
    const params = new URLSearchParams(window.location.search);
    const ws = params.get('ws')?.trim();
    if (ws && SAFE_WS_RE.test(ws)) {
      return ws;
    }
  } catch {
    // Ignore URL parse issues in non-standard environments
  }
  return 'default';
}

export class CloudSyncClient {
  readonly clientId: string;
  private apiBase: string;
  private workspaceId: string;

  constructor(options?: { apiBase?: string; workspaceId?: string; clientId?: string }) {
    this.apiBase = (options?.apiBase ?? '/api/v1').replace(/\/+$/, '');
    this.workspaceId =
      options?.workspaceId && SAFE_WS_RE.test(options.workspaceId)
        ? options.workspaceId
        : detectInitialWorkspace();
    this.clientId = options?.clientId ?? generateClientId();
  }

  getWorkspaceId(): string {
    return this.workspaceId;
  }

  setWorkspaceId(workspaceId: string): void {
    const cleaned = workspaceId.trim();
    if (SAFE_WS_RE.test(cleaned)) {
      this.workspaceId = cleaned;
    }
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      'X-Workspace-Id': this.workspaceId,
      'X-Client-Id': this.clientId,
      ...extra,
    };
  }

  private buildUrl(path: string, query?: Record<string, string | undefined>): string {
    const params = new URLSearchParams();
    if (this.workspaceId && this.workspaceId !== 'default') {
      params.set('ws', this.workspaceId);
    }
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined) params.set(k, v);
      }
    }
    const qs = params.toString();
    return `${this.apiBase}${path}${qs ? `?${qs}` : ''}`;
  }

  async checkHealth(): Promise<CloudHealthInfo> {
    try {
      const res = await fetch(`${this.apiBase}/health`, {
        method: 'GET',
        headers: this.buildHeaders(),
        cache: 'no-store',
      });
      if (!res.ok) {
        return {
          ok: false,
          storage: 'offline',
          bucket: null,
          prefix: '',
          pendingOssWrites: 0,
          workspaces: [],
          uptime: 0,
        };
      }
      const data = (await res.json()) as Partial<CloudHealthInfo>;
      return {
        ok: Boolean(data.ok),
        storage: data.storage === 'oss' ? 'oss' : data.storage === 'local' ? 'local' : 'offline',
        bucket: data.bucket ?? null,
        prefix: data.prefix ?? '',
        pendingOssWrites: data.pendingOssWrites ?? 0,
        workspaces: Array.isArray(data.workspaces) ? data.workspaces : [],
        uptime: data.uptime ?? 0,
      };
    } catch {
      return {
        ok: false,
        storage: 'offline',
        bucket: null,
        prefix: '',
        pendingOssWrites: 0,
        workspaces: [],
        uptime: 0,
      };
    }
  }

  async listDocs(
    includeTrash = false
  ): Promise<{ docs: RemoteDocMeta[]; folders?: string[]; syncedAt: number }> {
    const res = await fetch(
      this.buildUrl('/docs', { includeTrash: includeTrash ? 'true' : undefined }),
      {
        method: 'GET',
        headers: this.buildHeaders(),
        cache: 'no-store',
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to list documents (HTTP ${res.status})`);
    }
    return (await res.json()) as {
      docs: RemoteDocMeta[];
      folders?: string[];
      syncedAt: number;
    };
  }

  async getDoc(id: string): Promise<RemoteDocPayload | null> {
    const res = await fetch(this.buildUrl(`/docs/${encodeURIComponent(id)}`), {
      method: 'GET',
      headers: this.buildHeaders(),
      cache: 'no-store',
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Failed to fetch document "${id}" (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { doc: RemoteDocPayload };
    return data.doc;
  }

  async createDoc(doc: CreateDocInput): Promise<RemoteDocPayload> {
    const res = await fetch(this.buildUrl('/docs'), {
      method: 'POST',
      headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: doc.id,
        title: doc.title,
        folder: doc.folder ?? '',
        tags: doc.tags ?? [],
        content: doc.content,
        clientId: this.clientId,
      }),
    });

    if (res.status === 409) {
      const data = (await res.json()) as { doc?: RemoteDocPayload; error?: string };
      if (data.doc) return data.doc;
      throw new Error(data.error ?? 'Document already exists');
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Failed to create document (HTTP ${res.status}): ${errText}`);
    }

    const data = (await res.json()) as { doc: RemoteDocPayload };
    return data.doc;
  }

  async saveDoc(
    doc: SaveDocInput,
    baseVersion?: number,
    forceRevision = false,
    baseContent?: string
  ): Promise<SaveDocResult> {
    try {
      const res = await fetch(this.buildUrl(`/docs/${encodeURIComponent(doc.id)}`), {
        method: 'PUT',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          title: doc.title,
          folder: doc.folder,
          tags: doc.tags ?? [],
          content: doc.content,
          baseVersion,
          baseContent,
          forceRevision,
          clientId: this.clientId,
        }),
      });

      if (res.status === 409) {
        const data = (await res.json()) as {
          serverDoc: RemoteDocPayload;
          conflictRevisionKey?: string;
        };
        return {
          ok: false,
          conflict: true,
          serverDoc: data.serverDoc,
          conflictRevisionKey: data.conflictRevisionKey,
        };
      }

      if (res.status === 404) {
        // Document doesn't exist on server yet (e.g. created offline); create it seamlessly
        const created = await this.createDoc({
          id: doc.id,
          title: doc.title,
          folder: doc.folder,
          tags: doc.tags ?? [],
          content: doc.content,
        });
        return { ok: true, doc: created, changed: true };
      }

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return {
          ok: false,
          status: res.status,
          error: errData.error ?? `Save failed (HTTP ${res.status})`,
        };
      }

      const data = (await res.json()) as {
        doc: RemoteDocPayload;
        changed?: boolean;
        autoMerged?: boolean;
        revisionKey?: string;
      };
      return {
        ok: true,
        doc: data.doc,
        changed: data.changed ?? true,
        autoMerged: Boolean(data.autoMerged),
        revisionKey: data.revisionKey,
      };
    } catch (err) {
      return {
        ok: false,
        offline: true,
        error: err instanceof Error ? err.message : 'Network error',
      };
    }
  }

  /**
   * Fires a keepalive PUT request suitable for `beforeunload` and `visibilitychange`
   * handlers so closing a tab never drops the last few keystrokes.
   */
  saveDocKeepalive(doc: SaveDocInput, baseVersion?: number): void {
    const body = JSON.stringify({
      title: doc.title,
      folder: doc.folder,
      tags: doc.tags ?? [],
      content: doc.content,
      baseVersion,
      clientId: this.clientId,
    });

    const byteLength = new TextEncoder().encode(body).byteLength;
    const useKeepalive = byteLength <= KEEPALIVE_MAX_BYTES;

    try {
      void fetch(this.buildUrl(`/docs/${encodeURIComponent(doc.id)}`), {
        method: 'PUT',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body,
        keepalive: useKeepalive,
      }).catch(() => {
        // Best-effort flush during page unload
      });
    } catch {
      // Ignore unload fetch exceptions
    }
  }

  async deleteDoc(id: string): Promise<{ id: string; deletedAt: number }> {
    const res = await fetch(this.buildUrl(`/docs/${encodeURIComponent(id)}`), {
      method: 'DELETE',
      headers: this.buildHeaders(),
    });
    if (!res.ok) {
      throw new Error(`Failed to delete document "${id}" (HTTP ${res.status})`);
    }
    return (await res.json()) as { id: string; deletedAt: number };
  }

  async restoreDoc(id: string): Promise<RemoteDocPayload> {
    const res = await fetch(this.buildUrl(`/docs/${encodeURIComponent(id)}/restore`), {
      method: 'POST',
      headers: this.buildHeaders(),
    });
    if (!res.ok) {
      throw new Error(`Failed to restore document "${id}" (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { doc: RemoteDocPayload };
    return data.doc;
  }

  async listRevisions(docId: string): Promise<RemoteRevision[]> {
    const res = await fetch(this.buildUrl(`/docs/${encodeURIComponent(docId)}/revisions`), {
      method: 'GET',
      headers: this.buildHeaders(),
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`Failed to list revisions (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { revisions: RemoteRevision[] };
    return data.revisions;
  }

  async getRevisionContent(
    docId: string,
    revKey: string
  ): Promise<{ key: string; content: string }> {
    const res = await fetch(
      this.buildUrl(
        `/docs/${encodeURIComponent(docId)}/revisions/${encodeURIComponent(revKey)}`
      ),
      {
        method: 'GET',
        headers: this.buildHeaders(),
        cache: 'no-store',
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to load revision "${revKey}" (HTTP ${res.status})`);
    }
    return (await res.json()) as { key: string; content: string };
  }

  async restoreRevision(docId: string, revKey: string): Promise<RemoteDocPayload> {
    const res = await fetch(
      this.buildUrl(
        `/docs/${encodeURIComponent(docId)}/revisions/${encodeURIComponent(revKey)}/restore`
      ),
      {
        method: 'POST',
        headers: this.buildHeaders(),
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to restore revision "${revKey}" (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { doc: RemoteDocPayload };
    return data.doc;
  }

  // ---- Native Git Version Control ----

  async getGitLog(docId?: string, limit = 50): Promise<RemoteGitCommit[]> {
    const res = await fetch(
      this.buildUrl('/git/log', { docId, limit: String(limit) }),
      {
        method: 'GET',
        headers: this.buildHeaders(),
        cache: 'no-store',
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to fetch Git log (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { commits: RemoteGitCommit[] };
    return Array.isArray(data.commits) ? data.commits : [];
  }

  async getGitCommit(
    sha: string,
    docId?: string
  ): Promise<{ sha: string; content: string | null; diff: string | null }> {
    const res = await fetch(
      this.buildUrl(`/git/commit/${encodeURIComponent(sha)}`, { docId }),
      {
        method: 'GET',
        headers: this.buildHeaders(),
        cache: 'no-store',
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to load Git commit "${sha}" (HTTP ${res.status})`);
    }
    return (await res.json()) as { sha: string; content: string | null; diff: string | null };
  }

  async restoreGitCommit(docId: string, sha: string): Promise<RemoteDocPayload> {
    const res = await fetch(this.buildUrl('/git/restore'), {
      method: 'POST',
      headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ docId, sha, clientId: this.clientId }),
    });
    if (!res.ok) {
      throw new Error(`Failed to restore Git commit "${sha}" (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { doc: RemoteDocPayload };
    return data.doc;
  }

  async uploadAsset(file: File | Blob, filename?: string): Promise<string> {
    const formData = new FormData();
    const resolvedName =
      filename ||
      (typeof File !== 'undefined' && file instanceof File ? file.name : undefined) ||
      'upload.bin';
    formData.append('file', file, resolvedName);

    const res = await fetch(this.buildUrl('/assets'), {
      method: 'POST',
      headers: this.buildHeaders(),
      body: formData,
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error ?? `Asset upload failed (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { url: string };
    return data.url;
  }

  // ---- Folders CRUD ----

  async listFolders(): Promise<string[]> {
    const res = await fetch(this.buildUrl('/folders'), {
      method: 'GET',
      headers: this.buildHeaders(),
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`Failed to list folders (HTTP ${res.status})`);
    const data = (await res.json()) as { folders: string[] };
    return Array.isArray(data.folders) ? data.folders : [];
  }

  async createFolder(name: string): Promise<string[]> {
    const res = await fetch(this.buildUrl('/folders'), {
      method: 'POST',
      headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name, clientId: this.clientId }),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error ?? `Failed to create folder (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { folders: string[] };
    return Array.isArray(data.folders) ? data.folders : [];
  }

  async renameFolder(from: string, to: string): Promise<string[]> {
    const res = await fetch(this.buildUrl('/folders'), {
      method: 'PATCH',
      headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ from, to, clientId: this.clientId }),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error ?? `Failed to rename folder (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { folders: string[] };
    return Array.isArray(data.folders) ? data.folders : [];
  }

  async deleteFolder(name: string, fallbackFolder = 'Notes'): Promise<string[]> {
    const res = await fetch(this.buildUrl('/folders'), {
      method: 'DELETE',
      headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name, fallbackFolder, clientId: this.clientId }),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error ?? `Failed to delete folder (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { folders: string[] };
    return Array.isArray(data.folders) ? data.folders : [];
  }

  // ---- Server ZIP Export Queue & ZIP Import ----

  async enqueueExport(opts: {
    format?: 'markdown' | 'git';
    scope?: 'all' | 'folder' | 'tag';
    folder?: string;
    tag?: string;
    includeAssets?: boolean;
  } = {}): Promise<ExportJobInfo> {
    const res = await fetch(this.buildUrl('/exports'), {
      method: 'POST',
      headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(opts),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error ?? `Failed to start ZIP export (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { job: ExportJobInfo };
    return data.job;
  }

  async listExports(): Promise<ExportJobInfo[]> {
    const res = await fetch(this.buildUrl('/exports'), {
      method: 'GET',
      headers: this.buildHeaders(),
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`Failed to load export jobs (HTTP ${res.status})`);
    const data = (await res.json()) as { jobs: ExportJobInfo[] };
    return Array.isArray(data.jobs) ? data.jobs : [];
  }

  async getExportJob(jobId: string): Promise<ExportJobInfo> {
    const res = await fetch(this.buildUrl(`/exports/${encodeURIComponent(jobId)}`), {
      method: 'GET',
      headers: this.buildHeaders(),
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`Failed to fetch export job (HTTP ${res.status})`);
    const data = (await res.json()) as { job: ExportJobInfo };
    return data.job;
  }

  getExportDownloadUrl(jobId: string): string {
    return this.buildUrl(`/exports/${encodeURIComponent(jobId)}/download`);
  }

  async importZip(file: File): Promise<ZipImportResponse> {
    const formData = new FormData();
    formData.append('file', file, file.name || 'import.zip');
    const res = await fetch(this.buildUrl('/import/zip'), {
      method: 'POST',
      headers: this.buildHeaders(),
      body: formData,
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error ?? `ZIP import failed (HTTP ${res.status})`);
    }
    return (await res.json()) as ZipImportResponse;
  }

  /**
   * Connects to `/api/v1/events` SSE stream with automatic exponential-backoff
   * reconnect and connection health watchdog. Returns a cleanup `disconnect` function.
   */
  connectEvents(handlers: CloudEventHandlers): () => void {
    if (typeof EventSource === 'undefined') {
      handlers.onConnectionChange?.(false);
      return () => {};
    }

    let closed = false;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let watchdogTimer: ReturnType<typeof setInterval> | null = null;
    let retryAttempt = 0;
    let isConnected = false;

    const setConnected = (next: boolean) => {
      if (isConnected !== next) {
        isConnected = next;
        handlers.onConnectionChange?.(next);
      }
    };

    const cleanupSource = () => {
      if (source) {
        try {
          source.close();
        } catch {
          // Ignore close errors
        }
        source = null;
      }
    };

    const scheduleReconnect = () => {
      if (closed || reconnectTimer) return;
      const delay = Math.min(30_000, 1_000 * Math.pow(2, retryAttempt));
      retryAttempt = Math.min(retryAttempt + 1, 5);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!closed) connect();
      }, delay);
    };

    const parsePayload = <T>(raw: string): T | null => {
      try {
        return JSON.parse(raw) as T;
      } catch {
        return null;
      }
    };

    const connect = () => {
      if (closed) return;
      cleanupSource();

      const url = this.buildUrl('/events', {
        ws: this.workspaceId,
        clientId: this.clientId,
      });

      try {
        const es = new EventSource(url);
        source = es;

        es.onopen = () => {
          retryAttempt = 0;
          setConnected(true);
        };

        es.addEventListener('presence', (evt) => {
          const data = parsePayload<PresenceEventPayload>((evt as MessageEvent).data);
          if (data) handlers.onPresence?.(data);
        });

        es.addEventListener('doc.created', (evt) => {
          const data = parsePayload<{ doc: RemoteDocPayload; clientId?: string }>(
            (evt as MessageEvent).data
          );
          if (!data || data.clientId === this.clientId) return;
          handlers.onDocCreated?.(data.doc, data.clientId);
        });

        es.addEventListener('doc.updated', (evt) => {
          const data = parsePayload<{ doc: RemoteDocPayload; clientId?: string }>(
            (evt as MessageEvent).data
          );
          if (!data || data.clientId === this.clientId) return;
          handlers.onDocUpdated?.(data.doc, data.clientId);
        });

        es.addEventListener('doc.deleted', (evt) => {
          const data = parsePayload<{ id: string; deletedAt: number; clientId?: string }>(
            (evt as MessageEvent).data
          );
          if (!data || data.clientId === this.clientId) return;
          handlers.onDocDeleted?.(data);
        });

        es.addEventListener('doc.restored', (evt) => {
          const data = parsePayload<{ doc: RemoteDocPayload; clientId?: string }>(
            (evt as MessageEvent).data
          );
          if (!data || data.clientId === this.clientId) return;
          handlers.onDocRestored?.(data.doc, data.clientId);
        });

        es.addEventListener('folders.updated', (evt) => {
          const data = parsePayload<{ folders: string[]; clientId?: string }>(
            (evt as MessageEvent).data
          );
          if (!data || !Array.isArray(data.folders)) return;
          handlers.onFoldersUpdated?.(data.folders, data.clientId);
        });

        es.addEventListener('export.updated', (evt) => {
          const data = parsePayload<{ job: ExportJobInfo }>(
            (evt as MessageEvent).data
          );
          if (!data?.job) return;
          handlers.onExportUpdated?.(data.job);
        });

        es.addEventListener('preferences.updated', (evt) => {
          const data = parsePayload<{
            preferences: RemotePreferencesPayload;
            clientId?: string;
          }>((evt as MessageEvent).data);
          if (!data?.preferences || data.clientId === this.clientId) return;
          handlers.onPreferencesUpdated?.(data.preferences, data.clientId);
        });

        es.onerror = () => {
          setConnected(false);
          cleanupSource();
          scheduleReconnect();
        };
      } catch {
        setConnected(false);
        scheduleReconnect();
      }
    };

    const handleOnline = () => {
      if (closed) return;
      retryAttempt = 0;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      connect();
    };

    const handleOffline = () => {
      setConnected(false);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
    }

    // Watchdog: recover if EventSource quietly ended in CLOSED state
    watchdogTimer = setInterval(() => {
      if (closed) return;
      if (!source || source.readyState === EventSource.CLOSED) {
        if (!reconnectTimer) {
          scheduleReconnect();
        }
      }
    }, 30_000);

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (watchdogTimer) {
        clearInterval(watchdogTimer);
        watchdogTimer = null;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      }
      cleanupSource();
      setConnected(false);
    };
  }

  async getPreferences(): Promise<RemotePreferencesPayload | null> {
    const res = await fetch(`${this.apiBase}/preferences`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`getPreferences failed: HTTP ${res.status}`);
    }
    const data = (await res.json()) as { preferences: RemotePreferencesPayload | null };
    return data.preferences ?? null;
  }

  async savePreferences(patch: PreferencesPatch): Promise<RemotePreferencesPayload> {
    const res = await fetch(`${this.apiBase}/preferences`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': this.clientId,
      },
      credentials: 'same-origin',
      body: JSON.stringify({
        ...patch,
        clientId: this.clientId,
      }),
    });
    if (!res.ok) {
      throw new Error(`savePreferences failed: HTTP ${res.status}`);
    }
    const data = (await res.json()) as { preferences: RemotePreferencesPayload };
    return data.preferences;
  }

  savePreferencesKeepalive(patch: PreferencesPatch): void {
    const payload = JSON.stringify({
      ...patch,
      clientId: this.clientId,
    });
    if (payload.length > KEEPALIVE_MAX_BYTES) return;
    try {
      void fetch(`${this.apiBase}/preferences`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Id': this.clientId,
        },
        credentials: 'same-origin',
        keepalive: true,
        body: payload,
      });
    } catch {
      // Ignore keepalive unload errors
    }
  }
}

export const cloudSync = new CloudSyncClient();
