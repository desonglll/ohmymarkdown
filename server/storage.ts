import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { OssClient } from './ossClient.ts';
import type {
  AssetUploadResult,
  CloudDocument,
  CloudDocumentMeta,
  CreateDocInput,
  DocViewportState,
  DocumentRevision,
  PendingOssWrite,
  UpdateDocInput,
  UpdateDocResult,
  UserPreferencesRecord,
  WorkbenchStateSnapshot,
  WorkspaceManifest,
} from './types.ts';

export const MAX_ASSET_BYTES = 20 * 1024 * 1024; // 20 MB

const SAFE_WORKSPACE_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_REV_KEY_RE = /^[a-zA-Z0-9._-]{1,180}\.md$/;
const SAFE_ASSET_FILENAME_RE = /^[a-zA-Z0-9._-]{1,128}$/;

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'application/json': 'json',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
};

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  json: 'application/json; charset=utf-8',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};

export interface DurableStorageOptions {
  oss: OssClient;
  dataDir?: string;
  ossPrefix?: string;
  retryIntervalMs?: number;
  revisionMinIntervalMs?: number;
  revisionMinCharDelta?: number;
  threeWayMerge?: (
    baseContent: string,
    oursContent: string,
    theirsContent: string
  ) => Promise<{ clean: boolean; merged: string }>;
}

interface RevisionTrackingState {
  lastRevisionAt: number;
  lastRevisionSha256: string;
  lastRevisionLength: number;
}

const MAX_REVISION_TRACKER_ENTRIES = 500;

export function sha256Hex(input: Uint8Array | string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function validateWorkspaceId(ws: string): string {
  const cleaned = ws.trim() || 'default';
  if (!SAFE_WORKSPACE_RE.test(cleaned)) {
    throw new StorageValidationError(`Invalid workspace ID: "${ws}"`);
  }
  return cleaned;
}

export function validateDocId(id: string): string {
  if (!SAFE_DOC_ID_RE.test(id)) {
    throw new StorageValidationError(`Invalid document ID: "${id}"`);
  }
  return id;
}

export function validateRevisionKey(revKey: string): string {
  if (!SAFE_REV_KEY_RE.test(revKey) || revKey.includes('..')) {
    throw new StorageValidationError(`Invalid revision key: "${revKey}"`);
  }
  return revKey;
}

export function validateAssetFilename(filename: string): string {
  if (!SAFE_ASSET_FILENAME_RE.test(filename) || filename.includes('..')) {
    throw new StorageValidationError(`Invalid asset filename: "${filename}"`);
  }
  return filename;
}

export function normalizeFolderName(raw: string | undefined | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .join('/')
    .slice(0, 160);
  return cleaned;
}

export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const cleaned = entry.trim().replace(/^#+/, '').trim().slice(0, 32);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 24) break;
  }
  return out;
}

function sameTags(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export class StorageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageValidationError';
  }
}

export class StorageConflictError extends Error {
  doc: CloudDocument;
  constructor(message: string, doc: CloudDocument) {
    super(message);
    this.name = 'StorageConflictError';
    this.doc = doc;
  }
}

/**
 * Estimates the number of changed characters between two strings in O(N) time
 * by stripping their shared prefix and suffix.
 */
export function computeChangedCharCount(a: string, b: string): number {
  if (a === b) return 0;
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a.charCodeAt(prefix) === b.charCodeAt(prefix)) {
    prefix++;
  }
  let suffix = 0;
  const remainingA = a.length - prefix;
  const remainingB = b.length - prefix;
  const maxSuffix = Math.min(remainingA, remainingB);
  while (
    suffix < maxSuffix &&
    a.charCodeAt(a.length - 1 - suffix) === b.charCodeAt(b.length - 1 - suffix)
  ) {
    suffix++;
  }
  return Math.max(a.length, b.length) - prefix - suffix;
}

export function parseRevisionFilename(filename: string): {
  version: number;
  timestamp: number;
  reason?: string;
} | null {
  const conflictMatch = filename.match(/^v(\d+)-conflict-(\d+)\.md$/);
  if (conflictMatch) {
    return {
      version: Number.parseInt(conflictMatch[1], 10),
      timestamp: Number.parseInt(conflictMatch[2], 10),
      reason: 'conflict',
    };
  }
  const stdMatch = filename.match(/^v(\d+)-(\d+)(?:-([a-z0-9_-]+))?\.md$/i);
  if (stdMatch) {
    return {
      version: Number.parseInt(stdMatch[1], 10),
      timestamp: Number.parseInt(stdMatch[2], 10),
      reason: stdMatch[3] || undefined,
    };
  }
  return null;
}

export function inferAssetExtension(
  contentType?: string,
  originalFilename?: string
): string {
  const baseMime = (contentType ?? '').split(';')[0].trim().toLowerCase();
  if (baseMime && MIME_TO_EXT[baseMime]) {
    return MIME_TO_EXT[baseMime];
  }
  if (originalFilename) {
    const ext = path.extname(originalFilename).replace(/^\./, '').toLowerCase();
    if (/^[a-z0-9]{1,10}$/.test(ext)) {
      return ext;
    }
  }
  return 'bin';
}

export function inferMimeFromFilename(filename: string): string {
  const ext = path.extname(filename).replace(/^\./, '').toLowerCase();
  return EXT_TO_MIME[ext] ?? 'application/octet-stream';
}

async function atomicWriteFile(filePath: string, data: Uint8Array | string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, data);
  await fs.rename(tmpPath, filePath);
}

export class DurableStorageEngine {
  readonly oss: OssClient;
  readonly dataDir: string;
  readonly ossPrefix: string;

  private readonly cacheDir: string;
  private readonly pendingQueuePath: string;
  private readonly retryIntervalMs: number;
  private readonly revisionMinIntervalMs: number;
  private readonly revisionMinCharDelta: number;
  private readonly threeWayMerge?: DurableStorageOptions['threeWayMerge'];

  private readonly manifests = new Map<string, WorkspaceManifest>();
  private readonly hydratedWorkspaces = new Set<string>();
  private readonly preferencesCache = new Map<string, UserPreferencesRecord | null>();
  private readonly workspaceLocks = new Map<string, Promise<unknown>>();
  private readonly revisionTracker = new Map<string, RevisionTrackingState>();
  private readonly pendingOssWrites = new Map<string, PendingOssWrite>();

  private retryTimer: ReturnType<typeof setInterval> | null = null;
  private flushingPending = false;
  private initialized = false;

  constructor(options: DurableStorageOptions) {
    this.oss = options.oss;
    this.dataDir = path.resolve(
      options.dataDir ?? process.env.DATA_DIR ?? path.resolve(import.meta.dir, '.data')
    );
    this.ossPrefix = (options.ossPrefix ?? this.oss.prefix ?? 'md-online')
      .trim()
      .replace(/^\/+|\/+$/g, '') || 'md-online';
    this.cacheDir = path.join(this.dataDir, 'cache');
    this.pendingQueuePath = path.join(this.dataDir, 'pending-oss-sync.json');
    this.retryIntervalMs = options.retryIntervalMs ?? 15_000;
    this.revisionMinIntervalMs = options.revisionMinIntervalMs ?? 60_000;
    this.revisionMinCharDelta = options.revisionMinCharDelta ?? 200;
    this.threeWayMerge = options.threeWayMerge;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    await fs.mkdir(this.cacheDir, { recursive: true });
    await this.loadPendingQueue();
    await this.discoverAndHydrateLocalWorkspaces();
    await this.ensureWorkspaceHydrated('default');

    if (this.pendingOssWrites.size > 0) {
      void this.flushPendingOssWrites();
    }

    if (this.retryIntervalMs > 0) {
      this.retryTimer = setInterval(() => {
        void this.flushPendingOssWrites();
      }, this.retryIntervalMs);
      (this.retryTimer as unknown as { unref?: () => void })?.unref?.();
    }

    this.initialized = true;
  }

  async shutdown(): Promise<void> {
    if (this.retryTimer) {
      clearInterval(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.pendingOssWrites.size > 0) {
      await this.flushPendingOssWrites().catch(() => {});
    }
  }

  getPendingOssWriteCount(): number {
    return this.pendingOssWrites.size;
  }

  getLoadedWorkspaces(): string[] {
    return Array.from(this.manifests.keys()).sort();
  }

  /** Clears in-memory caches and re-hydrates workspaces from local WAL / OSS after a system restore. */
  async reloadFromStorage(): Promise<void> {
    this.manifests.clear();
    this.hydratedWorkspaces.clear();
    this.preferencesCache.clear();
    this.revisionTracker.clear();
    this.pendingOssWrites.clear();
    await fs.mkdir(this.cacheDir, { recursive: true });
    await this.loadPendingQueue();
    await this.discoverAndHydrateLocalWorkspaces();
    await this.ensureWorkspaceHydrated('default');
  }

  // ---- Key & Path Helpers ----

  private workspaceOssBase(ws: string): string {
    return `${this.ossPrefix}/workspaces/${ws}`;
  }

  private manifestOssKey(ws: string): string {
    return `${this.workspaceOssBase(ws)}/index.json`;
  }

  private preferencesOssKey(ws: string): string {
    return `${this.workspaceOssBase(ws)}/preferences.json`;
  }

  private docCurrentOssKey(ws: string, docId: string): string {
    return `${this.workspaceOssBase(ws)}/docs/${docId}/current.md`;
  }

  private docRevisionsOssPrefix(ws: string, docId: string): string {
    return `${this.workspaceOssBase(ws)}/docs/${docId}/revisions/`;
  }

  private docRevisionOssKey(ws: string, docId: string, revFilename: string): string {
    return `${this.docRevisionsOssPrefix(ws, docId)}${revFilename}`;
  }

  private assetOssKey(ws: string, filename: string): string {
    return `${this.workspaceOssBase(ws)}/assets/${filename}`;
  }

  private localPathForOssKey(ossKey: string): string {
    const normalized = ossKey.replace(/^\/+/, '');
    const segments = normalized.split('/').filter((s) => s && s !== '.');
    if (segments.some((s) => s === '..')) {
      throw new StorageValidationError(`Unsafe key path: ${ossKey}`);
    }
    return path.join(this.cacheDir, ...segments);
  }

  private trackerKey(ws: string, docId: string): string {
    return `${ws}:${docId}`;
  }

  private async withWorkspaceLock<T>(ws: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.workspaceLocks.get(ws) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.catch(() => {}).then(() => current);
    this.workspaceLocks.set(ws, chained);

    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (this.workspaceLocks.get(ws) === chained) {
        this.workspaceLocks.delete(ws);
      }
    }
  }

  // ---- Write-Ahead Local Mirror + OSS Sync Queue ----

  private async loadPendingQueue(): Promise<void> {
    try {
      const raw = await fs.readFile(this.pendingQueuePath, 'utf8');
      const parsed = JSON.parse(raw) as PendingOssWrite[];
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.ossKey === 'string' && typeof item.localPath === 'string') {
            this.pendingOssWrites.set(item.ossKey, item);
          }
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('[storage] Failed to load pending-oss-sync.json:', err);
      }
    }
  }

  private async persistPendingQueue(): Promise<void> {
    const items = Array.from(this.pendingOssWrites.values());
    await atomicWriteFile(this.pendingQueuePath, JSON.stringify(items, null, 2));
  }

  private async writeObjectDurable(
    ossKey: string,
    body: Uint8Array | string,
    contentType: string
  ): Promise<{ ossSynced: boolean }> {
    const localPath = this.localPathForOssKey(ossKey);
    // Step 1: Write-ahead atomic write to local disk (never lose bytes!)
    await atomicWriteFile(localPath, body);

    // Step 2: Replicate to Aliyun OSS (or fallback)
    try {
      await this.oss.putObject(ossKey, body, contentType);
      if (this.pendingOssWrites.has(ossKey)) {
        this.pendingOssWrites.delete(ossKey);
        await this.persistPendingQueue();
      }
      return { ossSynced: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const existing = this.pendingOssWrites.get(ossKey);
      this.pendingOssWrites.set(ossKey, {
        ossKey,
        localPath,
        contentType,
        enqueuedAt: existing?.enqueuedAt ?? Date.now(),
        attempts: (existing?.attempts ?? 0) + 1,
        lastError: message,
      });
      await this.persistPendingQueue();
      console.warn(`[storage] OSS write queued for retry (${ossKey}): ${message}`);
      return { ossSynced: false };
    }
  }

  async flushPendingOssWrites(): Promise<{ succeeded: number; remaining: number }> {
    if (this.flushingPending || this.pendingOssWrites.size === 0) {
      return { succeeded: 0, remaining: this.pendingOssWrites.size };
    }

    this.flushingPending = true;
    let succeeded = 0;
    try {
      const entries = Array.from(this.pendingOssWrites.values());
      for (const entry of entries) {
        try {
          const bytes = await fs.readFile(entry.localPath);
          await this.oss.putObject(entry.ossKey, new Uint8Array(bytes), entry.contentType);
          this.pendingOssWrites.delete(entry.ossKey);
          succeeded++;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            // Local file disappeared; drop dead entry
            this.pendingOssWrites.delete(entry.ossKey);
          } else {
            entry.attempts += 1;
            entry.lastError = err instanceof Error ? err.message : String(err);
            this.pendingOssWrites.set(entry.ossKey, entry);
          }
        }
      }
      await this.persistPendingQueue();
    } finally {
      this.flushingPending = false;
    }

    return { succeeded, remaining: this.pendingOssWrites.size };
  }

  private async readObjectWithCache(
    ossKey: string,
    expectedSha256?: string
  ): Promise<{ bytes: Uint8Array; contentType: string } | null> {
    const localPath = this.localPathForOssKey(ossKey);

    // 1. Try local write-ahead cache first
    try {
      const localBuf = await fs.readFile(localPath);
      const bytes = new Uint8Array(localBuf);
      if (!expectedSha256 || sha256Hex(bytes) === expectedSha256) {
        return { bytes, contentType: inferMimeFromFilename(ossKey) };
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }

    // 2. Fetch from Aliyun OSS and refresh local cache
    const remote = await this.oss.getObject(ossKey);
    if (!remote) {
      return null;
    }

    await atomicWriteFile(localPath, remote.body).catch(() => {});
    return { bytes: remote.body, contentType: remote.contentType };
  }

  // ---- Workspace Hydration & Reconciliation ----

  private async discoverAndHydrateLocalWorkspaces(): Promise<void> {
    const wsRoot = path.join(this.cacheDir, this.ossPrefix, 'workspaces');
    try {
      const entries = await fs.readdir(wsRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory() && SAFE_WORKSPACE_RE.test(entry.name)) {
          await this.ensureWorkspaceHydrated(entry.name);
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('[storage] Workspace discovery warning:', err);
      }
    }
  }

  private async readLocalManifest(ws: string): Promise<WorkspaceManifest | null> {
    const localPath = this.localPathForOssKey(this.manifestOssKey(ws));
    try {
      const raw = await fs.readFile(localPath, 'utf8');
      const parsed = JSON.parse(raw) as WorkspaceManifest;
      if (parsed && typeof parsed === 'object' && parsed.docs && typeof parsed.docs === 'object') {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  private async readOssManifest(ws: string): Promise<WorkspaceManifest | null> {
    try {
      const obj = await this.oss.getObject(this.manifestOssKey(ws));
      if (!obj) return null;
      const raw = new TextDecoder().decode(obj.body);
      const parsed = JSON.parse(raw) as WorkspaceManifest;
      if (parsed && typeof parsed === 'object' && parsed.docs && typeof parsed.docs === 'object') {
        return parsed;
      }
      return null;
    } catch (err) {
      console.warn(`[storage] Failed to fetch OSS manifest for "${ws}":`, err);
      return null;
    }
  }

  async ensureWorkspaceHydrated(rawWs: string): Promise<WorkspaceManifest> {
    const ws = validateWorkspaceId(rawWs);
    if (this.hydratedWorkspaces.has(ws) && this.manifests.has(ws)) {
      return this.manifests.get(ws)!;
    }

    return this.withWorkspaceLock(ws, async () => {
      if (this.hydratedWorkspaces.has(ws) && this.manifests.has(ws)) {
        return this.manifests.get(ws)!;
      }

      const [localManifest, ossManifest] = await Promise.all([
        this.readLocalManifest(ws),
        this.readOssManifest(ws),
      ]);

      const mergedDocs: Record<string, CloudDocumentMeta> = {};
      const mergedFolders = new Set<string>();
      const localAheadDocIds: string[] = [];

      if (ossManifest) {
        for (const f of ossManifest.folders ?? []) {
          const norm = normalizeFolderName(f);
          if (norm) mergedFolders.add(norm);
        }
        for (const [docId, meta] of Object.entries(ossManifest.docs)) {
          mergedDocs[docId] = {
            ...meta,
            folder: normalizeFolderName(meta.folder),
            tags: normalizeTags(meta.tags),
          };
        }
      }

      if (localManifest) {
        for (const f of localManifest.folders ?? []) {
          const norm = normalizeFolderName(f);
          if (norm) mergedFolders.add(norm);
        }
        for (const [docId, localMeta] of Object.entries(localManifest.docs)) {
          const remoteMeta = mergedDocs[docId];
          const localWins =
            !remoteMeta ||
            localMeta.version > remoteMeta.version ||
            (localMeta.version === remoteMeta.version &&
              localMeta.updatedAt > remoteMeta.updatedAt);

          if (localWins) {
            mergedDocs[docId] = {
              ...localMeta,
              folder: normalizeFolderName(localMeta.folder),
              tags: normalizeTags(localMeta.tags),
            };
            localAheadDocIds.push(docId);
          }
        }
      }

      const merged: WorkspaceManifest = {
        workspaceId: ws,
        updatedAt: Math.max(
          localManifest?.updatedAt ?? 0,
          ossManifest?.updatedAt ?? 0,
          Date.now()
        ),
        folders: Array.from(mergedFolders).sort((a, b) => a.localeCompare(b)),
        docs: mergedDocs,
      };

      this.manifests.set(ws, merged);
      this.hydratedWorkspaces.add(ws);

      // Persist reconciled local cache if OSS had newer data
      if (ossManifest && Object.keys(mergedDocs).length > 0) {
        await atomicWriteFile(
          this.localPathForOssKey(this.manifestOssKey(ws)),
          JSON.stringify(merged, null, 2)
        ).catch(() => {});
      }

      // If local had newer / unsynced documents, push them to OSS so cloud catches up
      if (localAheadDocIds.length > 0) {
        for (const docId of localAheadDocIds) {
          const docKey = this.docCurrentOssKey(ws, docId);
          const localDocPath = this.localPathForOssKey(docKey);
          try {
            const bytes = await fs.readFile(localDocPath);
            await this.writeObjectDurable(
              docKey,
              new Uint8Array(bytes),
              'text/markdown; charset=utf-8'
            );
          } catch {
            // Content may not exist locally if only metadata was cached
          }
        }
        await this.writeObjectDurable(
          this.manifestOssKey(ws),
          JSON.stringify(merged, null, 2),
          'application/json; charset=utf-8'
        );
      }

      return merged;
    });
  }

  private async saveManifest(ws: string, manifest: WorkspaceManifest): Promise<void> {
    manifest.updatedAt = Date.now();
    this.manifests.set(ws, manifest);
    await this.writeObjectDurable(
      this.manifestOssKey(ws),
      JSON.stringify(manifest, null, 2),
      'application/json; charset=utf-8'
    );
  }

  private formatRevisionFilename(version: number, timestamp: number, reason?: string): string {
    const padded = String(version).padStart(6, '0');
    if (reason === 'conflict') {
      return `v${padded}-conflict-${timestamp}.md`;
    }
    if (reason) {
      const safeReason = reason.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
      if (safeReason) {
        return `v${padded}-${timestamp}-${safeReason}.md`;
      }
    }
    return `v${padded}-${timestamp}.md`;
  }

  private async writeRevisionSnapshot(
    ws: string,
    docId: string,
    version: number,
    content: string,
    reason?: string
  ): Promise<string> {
    const timestamp = Date.now();
    const revFilename = this.formatRevisionFilename(version, timestamp, reason);
    const revOssKey = this.docRevisionOssKey(ws, docId, revFilename);
    await this.writeObjectDurable(revOssKey, content, 'text/markdown; charset=utf-8');

    if (reason !== 'conflict') {
      const key = this.trackerKey(ws, docId);
      // Bounded LRU map so server memory never grows unboundedly
      if (this.revisionTracker.has(key)) {
        this.revisionTracker.delete(key);
      } else if (this.revisionTracker.size >= MAX_REVISION_TRACKER_ENTRIES) {
        const oldestKey = this.revisionTracker.keys().next().value;
        if (oldestKey) this.revisionTracker.delete(oldestKey);
      }
      this.revisionTracker.set(key, {
        lastRevisionAt: timestamp,
        lastRevisionSha256: sha256Hex(content),
        lastRevisionLength: content.length,
      });
    }

    return revFilename;
  }

  // ---- Document Operations ----

  async listDocs(rawWs: string, includeTrash = false): Promise<CloudDocumentMeta[]> {
    const ws = validateWorkspaceId(rawWs);
    const manifest = await this.ensureWorkspaceHydrated(ws);
    const docs = Object.values(manifest.docs).filter((doc) =>
      includeTrash ? true : !doc.deletedAt
    );
    docs.sort((a, b) => b.updatedAt - a.updatedAt);
    return docs;
  }

  async getDoc(rawWs: string, rawId: string): Promise<CloudDocument | null> {
    const ws = validateWorkspaceId(rawWs);
    const id = validateDocId(rawId);
    const manifest = await this.ensureWorkspaceHydrated(ws);
    const meta = manifest.docs[id];
    if (!meta) return null;

    const loaded = await this.readObjectWithCache(meta.ossKey, meta.sha256);
    if (!loaded) {
      return { ...meta, content: '' };
    }
    const content = new TextDecoder().decode(loaded.bytes);
    return { ...meta, content };
  }

  async createDoc(rawWs: string, input: CreateDocInput): Promise<CloudDocument> {
    const ws = validateWorkspaceId(rawWs);
    await this.ensureWorkspaceHydrated(ws);

    return this.withWorkspaceLock(ws, async () => {
      const manifest = this.manifests.get(ws)!;
      const id = input.id
        ? validateDocId(input.id)
        : `doc-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

      const existing = manifest.docs[id];
      if (existing && !existing.deletedAt) {
        const existingObj = await this.readObjectWithCache(existing.ossKey, existing.sha256);
        const existingContent = existingObj ? new TextDecoder().decode(existingObj.bytes) : '';
        throw new StorageConflictError(`Document "${id}" already exists`, {
          ...existing,
          content: existingContent,
        });
      }

      const content = input.content ?? '';
      const title = (input.title ?? 'Untitled').trim() || 'Untitled';
      const folder = normalizeFolderName(input.folder);
      const tags = normalizeTags(input.tags);
      const now = Date.now();
      const bytes = new TextEncoder().encode(content);
      const ossKey = this.docCurrentOssKey(ws, id);

      const meta: CloudDocumentMeta = {
        id,
        title,
        folder,
        tags,
        version: existing ? existing.version + 1 : 1,
        sha256: sha256Hex(bytes),
        size: bytes.byteLength,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        deletedAt: null,
        ossKey,
      };

      await this.writeObjectDurable(ossKey, bytes, 'text/markdown; charset=utf-8');
      await this.writeRevisionSnapshot(ws, id, meta.version, content);

      manifest.docs[id] = meta;
      if (folder) {
        const folderSet = new Set(manifest.folders ?? []);
        folderSet.add(folder);
        manifest.folders = Array.from(folderSet).sort((a, b) => a.localeCompare(b));
      }
      await this.saveManifest(ws, manifest);

      return { ...meta, content };
    });
  }

  async updateDoc(
    rawWs: string,
    rawId: string,
    input: UpdateDocInput
  ): Promise<UpdateDocResult> {
    const ws = validateWorkspaceId(rawWs);
    const id = validateDocId(rawId);
    await this.ensureWorkspaceHydrated(ws);

    return this.withWorkspaceLock(ws, async () => {
      const manifest = this.manifests.get(ws)!;
      const current = manifest.docs[id];
      if (!current) {
        return { status: 'not_found' };
      }

      const currentLoaded = await this.readObjectWithCache(current.ossKey, current.sha256);
      const currentContent = currentLoaded
        ? new TextDecoder().decode(currentLoaded.bytes)
        : '';

      let incomingContent = input.content;
      let incomingBytes = new TextEncoder().encode(incomingContent);
      let incomingSha256 = sha256Hex(incomingBytes);
      let autoMerged = false;

      const nextTitle =
        input.title !== undefined ? input.title.trim() || 'Untitled' : current.title;
      const nextFolder =
        input.folder !== undefined ? normalizeFolderName(input.folder) : current.folder;
      const currentTags = normalizeTags(current.tags);
      const nextTags =
        input.tags !== undefined ? normalizeTags(input.tags) : currentTags;

      // Optimistic concurrency conflict protection + native Git 3-way auto-merge
      if (
        input.baseVersion !== undefined &&
        input.baseVersion < current.version &&
        incomingSha256 !== current.sha256
      ) {
        if (input.baseContent !== undefined && this.threeWayMerge) {
          const mergeRes = await this.threeWayMerge(
            input.baseContent,
            currentContent,
            incomingContent
          );
          if (mergeRes.clean) {
            incomingContent = mergeRes.merged;
            incomingBytes = new TextEncoder().encode(incomingContent);
            incomingSha256 = sha256Hex(incomingBytes);
            autoMerged = true;
          }
        }

        if (!autoMerged) {
          // NEVER lose conflicted edits — save incoming content as an immutable conflict revision!
          const conflictRevisionKey = await this.writeRevisionSnapshot(
            ws,
            id,
            current.version,
            incomingContent,
            'conflict'
          );
          return {
            status: 'conflict',
            serverDoc: { ...current, content: currentContent },
            conflictRevisionKey,
          };
        }
      }

      const contentChanged = incomingSha256 !== current.sha256;
      const metaChanged =
        nextTitle !== current.title ||
        nextFolder !== current.folder ||
        !sameTags(nextTags, currentTags);

      // Strict no-op deduplication: if neither content nor metadata changed,
      // perform ZERO OSS writes, ZERO duplicate revision snapshots, and ZERO manifest rewrites!
      if (!contentChanged && !metaChanged) {
        return {
          status: 'ok',
          doc: { ...current, tags: currentTags, content: currentContent },
          changed: false,
        };
      }

      const now = Date.now();
      const nextVersion = current.version + 1;

      const updatedMeta: CloudDocumentMeta = {
        ...current,
        title: nextTitle,
        folder: nextFolder,
        tags: nextTags,
        version: nextVersion,
        sha256: incomingSha256,
        size: incomingBytes.byteLength,
        updatedAt: now,
      };

      if (contentChanged) {
        await this.writeObjectDurable(
          updatedMeta.ossKey,
          incomingBytes,
          'text/markdown; charset=utf-8'
        );
      }

      // Decide whether to create an immutable OSS revision snapshot:
      // Never write duplicate snapshots for identical SHA-256 or metadata-only changes.
      const tracker = this.revisionTracker.get(this.trackerKey(ws, id));
      const elapsedSinceRev = tracker ? now - tracker.lastRevisionAt : Number.POSITIVE_INFINITY;
      const charDelta = tracker
        ? Math.max(
            Math.abs(incomingContent.length - tracker.lastRevisionLength),
            computeChangedCharCount(currentContent, incomingContent)
          )
        : computeChangedCharCount(currentContent, incomingContent);
      const revAlreadySaved = tracker?.lastRevisionSha256 === incomingSha256;

      const shouldCreateRevision =
        contentChanged &&
        !revAlreadySaved &&
        (Boolean(input.forceRevision) ||
          elapsedSinceRev >= this.revisionMinIntervalMs ||
          charDelta >= this.revisionMinCharDelta);

      let revisionKey: string | undefined;
      if (shouldCreateRevision) {
        revisionKey = await this.writeRevisionSnapshot(
          ws,
          id,
          updatedMeta.version,
          incomingContent,
          input.forceRevision ? 'manual' : undefined
        );
      }

      manifest.docs[id] = updatedMeta;
      if (updatedMeta.folder) {
        const folderSet = new Set(manifest.folders ?? []);
        folderSet.add(updatedMeta.folder);
        manifest.folders = Array.from(folderSet).sort((a, b) => a.localeCompare(b));
      }
      await this.saveManifest(ws, manifest);

      return {
        status: 'ok',
        doc: { ...updatedMeta, content: incomingContent },
        changed: contentChanged || metaChanged,
        autoMerged,
        revisionKey,
      };
    });
  }

  async deleteDoc(rawWs: string, rawId: string): Promise<CloudDocumentMeta | null> {
    const ws = validateWorkspaceId(rawWs);
    const id = validateDocId(rawId);
    await this.ensureWorkspaceHydrated(ws);

    return this.withWorkspaceLock(ws, async () => {
      const manifest = this.manifests.get(ws)!;
      const current = manifest.docs[id];
      if (!current) return null;

      // Preserve a snapshot before soft-deleting (never erase from OSS!)
      const loaded = await this.readObjectWithCache(current.ossKey, current.sha256);
      if (loaded) {
        const currentContent = new TextDecoder().decode(loaded.bytes);
        await this.writeRevisionSnapshot(
          ws,
          id,
          current.version,
          currentContent,
          'delete'
        );
      }

      const now = Date.now();
      const updated: CloudDocumentMeta = {
        ...current,
        deletedAt: now,
        updatedAt: now,
      };

      manifest.docs[id] = updated;
      await this.saveManifest(ws, manifest);
      return updated;
    });
  }

  async restoreDoc(rawWs: string, rawId: string): Promise<CloudDocument | null> {
    const ws = validateWorkspaceId(rawWs);
    const id = validateDocId(rawId);
    await this.ensureWorkspaceHydrated(ws);

    return this.withWorkspaceLock(ws, async () => {
      const manifest = this.manifests.get(ws)!;
      const current = manifest.docs[id];
      if (!current) return null;

      const updated: CloudDocumentMeta = {
        ...current,
        deletedAt: null,
        updatedAt: Date.now(),
      };

      manifest.docs[id] = updated;
      await this.saveManifest(ws, manifest);

      const loaded = await this.readObjectWithCache(updated.ossKey, updated.sha256);
      const content = loaded ? new TextDecoder().decode(loaded.bytes) : '';
      return { ...updated, content };
    });
  }

  // ---- Revision Operations ----

  async listRevisions(rawWs: string, rawId: string): Promise<DocumentRevision[]> {
    const ws = validateWorkspaceId(rawWs);
    const id = validateDocId(rawId);
    await this.ensureWorkspaceHydrated(ws);

    const revPrefix = this.docRevisionsOssPrefix(ws, id);
    const byFilename = new Map<string, DocumentRevision>();

    // 1. List from Aliyun OSS
    try {
      const ossObjs = await this.oss.listObjects(revPrefix);
      for (const obj of ossObjs) {
        const filename = obj.key.slice(revPrefix.length);
        if (!filename || filename.includes('/')) continue;
        const parsed = parseRevisionFilename(filename);
        if (!parsed) continue;
        byFilename.set(filename, {
          key: filename,
          version: parsed.version,
          timestamp: parsed.timestamp,
          size: obj.size,
          reason: parsed.reason,
        });
      }
    } catch (err) {
      console.warn(`[storage] OSS listRevisions failed for ${ws}/${id}:`, err);
    }

    // 2. Merge with local write-ahead cache so unsynced snapshots are visible too
    const localRevDir = this.localPathForOssKey(revPrefix);
    try {
      const entries = await fs.readdir(localRevDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
        if (byFilename.has(entry.name)) continue;
        const parsed = parseRevisionFilename(entry.name);
        if (!parsed) continue;
        const stat = await fs.stat(path.join(localRevDir, entry.name));
        byFilename.set(entry.name, {
          key: entry.name,
          version: parsed.version,
          timestamp: parsed.timestamp,
          size: stat.size,
          reason: parsed.reason,
        });
      }
    } catch {
      // Local rev dir may not exist yet
    }

    const list = Array.from(byFilename.values());
    list.sort((a, b) => b.timestamp - a.timestamp || b.version - a.version);
    return list;
  }

  async getRevisionContent(
    rawWs: string,
    rawId: string,
    rawRevKey: string
  ): Promise<{ key: string; content: string } | null> {
    const ws = validateWorkspaceId(rawWs);
    const id = validateDocId(rawId);
    const revKey = validateRevisionKey(rawRevKey);

    const ossKey = this.docRevisionOssKey(ws, id, revKey);
    const loaded = await this.readObjectWithCache(ossKey);
    if (!loaded) return null;

    return {
      key: revKey,
      content: new TextDecoder().decode(loaded.bytes),
    };
  }

  async restoreRevision(
    rawWs: string,
    rawId: string,
    rawRevKey: string
  ): Promise<CloudDocument | null> {
    const ws = validateWorkspaceId(rawWs);
    const id = validateDocId(rawId);
    const revKey = validateRevisionKey(rawRevKey);
    await this.ensureWorkspaceHydrated(ws);

    return this.withWorkspaceLock(ws, async () => {
      const manifest = this.manifests.get(ws)!;
      const current = manifest.docs[id];
      if (!current) return null;

      const revOssKey = this.docRevisionOssKey(ws, id, revKey);
      const revLoaded = await this.readObjectWithCache(revOssKey);
      if (!revLoaded) return null;

      // Step 1: Always snapshot current content before overwriting!
      const currentLoaded = await this.readObjectWithCache(current.ossKey, current.sha256);
      if (currentLoaded) {
        const currentContent = new TextDecoder().decode(currentLoaded.bytes);
        await this.writeRevisionSnapshot(
          ws,
          id,
          current.version,
          currentContent,
          'pre-restore'
        );
      }

      // Step 2: Apply restored content as a new monotonically increasing version
      const restoredContent = new TextDecoder().decode(revLoaded.bytes);
      const restoredBytes = new TextEncoder().encode(restoredContent);
      const now = Date.now();
      const updatedMeta: CloudDocumentMeta = {
        ...current,
        version: current.version + 1,
        sha256: sha256Hex(restoredBytes),
        size: restoredBytes.byteLength,
        updatedAt: now,
        deletedAt: null,
      };

      await this.writeObjectDurable(
        updatedMeta.ossKey,
        restoredBytes,
        'text/markdown; charset=utf-8'
      );
      await this.writeRevisionSnapshot(
        ws,
        id,
        updatedMeta.version,
        restoredContent,
        'restored'
      );

      manifest.docs[id] = updatedMeta;
      if (updatedMeta.folder) {
        const folderSet = new Set(manifest.folders ?? []);
        folderSet.add(updatedMeta.folder);
        manifest.folders = Array.from(folderSet).sort((a, b) => a.localeCompare(b));
      }
      await this.saveManifest(ws, manifest);

      return { ...updatedMeta, content: restoredContent };
    });
  }

  // ---- Asset Operations (Content-Addressed Deduplication) ----

  async saveAsset(
    rawWs: string,
    bytes: Uint8Array,
    contentType?: string,
    originalFilename?: string
  ): Promise<AssetUploadResult> {
    const ws = validateWorkspaceId(rawWs);

    if (bytes.byteLength === 0) {
      throw new StorageValidationError('Asset file is empty');
    }
    if (bytes.byteLength > MAX_ASSET_BYTES) {
      throw new StorageValidationError(
        `Asset exceeds maximum allowed size of ${MAX_ASSET_BYTES} bytes`
      );
    }

    const ext = inferAssetExtension(contentType, originalFilename);
    const resolvedMime =
      (contentType && contentType.split(';')[0].trim()) ||
      EXT_TO_MIME[ext] ||
      'application/octet-stream';
    const hash = sha256Hex(bytes);
    const filename = `${hash}.${ext}`;
    const ossKey = this.assetOssKey(ws, filename);
    const localPath = this.localPathForOssKey(ossKey);

    // Check deduplication (local cache first, then OSS)
    let deduplicated = false;
    try {
      const stat = await fs.stat(localPath);
      if (stat.size === bytes.byteLength) {
        deduplicated = true;
      }
    } catch {
      // Not cached locally yet
    }

    if (!deduplicated) {
      const existingRemote = await this.oss.getObject(ossKey).catch(() => null);
      if (existingRemote && existingRemote.body.byteLength === bytes.byteLength) {
        await atomicWriteFile(localPath, existingRemote.body).catch(() => {});
        deduplicated = true;
      }
    }

    if (!deduplicated) {
      await this.writeObjectDurable(ossKey, bytes, resolvedMime);
    }

    const url =
      ws === 'default'
        ? `/api/v1/assets/${filename}`
        : `/api/v1/assets/${filename}?ws=${encodeURIComponent(ws)}`;

    return {
      url,
      key: ossKey,
      filename,
      size: bytes.byteLength,
      contentType: resolvedMime,
      deduplicated,
    };
  }

  async getAsset(
    rawWs: string,
    rawFilename: string
  ): Promise<{ bytes: Uint8Array; contentType: string } | null> {
    const ws = validateWorkspaceId(rawWs);
    const filename = validateAssetFilename(rawFilename);
    const ossKey = this.assetOssKey(ws, filename);
    const loaded = await this.readObjectWithCache(ossKey);
    if (!loaded) return null;

    const contentType =
      loaded.contentType && loaded.contentType !== 'application/octet-stream'
        ? loaded.contentType
        : inferMimeFromFilename(filename);

    return {
      bytes: loaded.bytes,
      contentType,
    };
  }

  // ---- Folders, Tags & Search ----

  async listFolders(rawWs: string): Promise<string[]> {
    const ws = validateWorkspaceId(rawWs);
    const manifest = await this.ensureWorkspaceHydrated(ws);
    const set = new Set<string>();
    for (const f of manifest.folders ?? []) {
      const norm = normalizeFolderName(f);
      if (norm) set.add(norm);
    }
    for (const doc of Object.values(manifest.docs)) {
      if (doc.deletedAt) continue;
      const norm = normalizeFolderName(doc.folder);
      if (norm) set.add(norm);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  async createFolder(rawWs: string, rawName: string): Promise<string[]> {
    const ws = validateWorkspaceId(rawWs);
    const name = normalizeFolderName(rawName);
    if (!name) {
      throw new StorageValidationError('Folder name cannot be empty');
    }
    await this.ensureWorkspaceHydrated(ws);

    return this.withWorkspaceLock(ws, async () => {
      const manifest = this.manifests.get(ws)!;
      const set = new Set(manifest.folders ?? []);
      set.add(name);
      manifest.folders = Array.from(set).sort((a, b) => a.localeCompare(b));
      await this.saveManifest(ws, manifest);
      return this.listFolders(ws);
    });
  }

  async renameFolder(
    rawWs: string,
    rawFrom: string,
    rawTo: string
  ): Promise<{ folders: string[]; updatedDocs: CloudDocumentMeta[] }> {
    const ws = validateWorkspaceId(rawWs);
    const from = normalizeFolderName(rawFrom);
    const to = normalizeFolderName(rawTo);
    if (!from || !to) {
      throw new StorageValidationError('Both source and target folder names are required');
    }
    await this.ensureWorkspaceHydrated(ws);

    return this.withWorkspaceLock(ws, async () => {
      const manifest = this.manifests.get(ws)!;
      const now = Date.now();
      const updatedDocs: CloudDocumentMeta[] = [];

      const nextFolderSet = new Set<string>();
      for (const f of manifest.folders ?? []) {
        const norm = normalizeFolderName(f);
        if (!norm) continue;
        if (norm === from) {
          nextFolderSet.add(to);
        } else if (norm.startsWith(`${from}/`)) {
          nextFolderSet.add(`${to}${norm.slice(from.length)}`);
        } else {
          nextFolderSet.add(norm);
        }
      }
      nextFolderSet.add(to);

      for (const doc of Object.values(manifest.docs)) {
        if (doc.deletedAt) continue;
        const cur = normalizeFolderName(doc.folder);
        if (cur === from) {
          doc.folder = to;
          doc.version += 1;
          doc.updatedAt = now;
          updatedDocs.push(doc);
        } else if (cur.startsWith(`${from}/`)) {
          doc.folder = `${to}${cur.slice(from.length)}`;
          doc.version += 1;
          doc.updatedAt = now;
          updatedDocs.push(doc);
        }
      }

      manifest.folders = Array.from(nextFolderSet).sort((a, b) => a.localeCompare(b));
      await this.saveManifest(ws, manifest);
      const folders = await this.listFolders(ws);
      return { folders, updatedDocs };
    });
  }

  async deleteFolder(
    rawWs: string,
    rawName: string,
    fallbackFolder = 'Notes'
  ): Promise<{ folders: string[]; movedDocs: CloudDocumentMeta[] }> {
    const ws = validateWorkspaceId(rawWs);
    const name = normalizeFolderName(rawName);
    if (!name) {
      throw new StorageValidationError('Folder name is required');
    }
    const targetFallback =
      normalizeFolderName(fallbackFolder) === name ? '' : normalizeFolderName(fallbackFolder);
    await this.ensureWorkspaceHydrated(ws);

    return this.withWorkspaceLock(ws, async () => {
      const manifest = this.manifests.get(ws)!;
      const now = Date.now();
      const movedDocs: CloudDocumentMeta[] = [];

      manifest.folders = (manifest.folders ?? []).filter((f) => {
        const norm = normalizeFolderName(f);
        return norm !== name && !norm.startsWith(`${name}/`);
      });

      for (const doc of Object.values(manifest.docs)) {
        if (doc.deletedAt) continue;
        const cur = normalizeFolderName(doc.folder);
        if (cur === name || cur.startsWith(`${name}/`)) {
          doc.folder = targetFallback;
          doc.version += 1;
          doc.updatedAt = now;
          movedDocs.push(doc);
        }
      }

      await this.saveManifest(ws, manifest);
      const folders = await this.listFolders(ws);
      return { folders, movedDocs };
    });
  }

  async listTags(rawWs: string): Promise<Array<{ tag: string; count: number }>> {
    const ws = validateWorkspaceId(rawWs);
    const docs = await this.listDocs(ws, false);
    const counts = new Map<string, { tag: string; count: number }>();
    for (const doc of docs) {
      for (const rawTag of doc.tags ?? []) {
        const key = rawTag.toLowerCase();
        const existing = counts.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          counts.set(key, { tag: rawTag, count: 1 });
        }
      }
    }
    return Array.from(counts.values()).sort(
      (a, b) => b.count - a.count || a.tag.localeCompare(b.tag)
    );
  }

  async searchDocs(
    rawWs: string,
    opts: { query?: string; folder?: string; tag?: string; limit?: number } = {}
  ): Promise<Array<{ meta: CloudDocumentMeta; snippet: string }>> {
    const ws = validateWorkspaceId(rawWs);
    const docs = await this.listDocs(ws, false);
    const q = (opts.query ?? '').trim().toLowerCase();
    const filterFolder = opts.folder ? normalizeFolderName(opts.folder) : '';
    const filterTag = (opts.tag ?? '').trim().replace(/^#+/, '').toLowerCase();
    const limit = Math.min(100, Math.max(1, opts.limit ?? 30));

    const results: Array<{ meta: CloudDocumentMeta; snippet: string }> = [];

    for (const meta of docs) {
      if (filterFolder && meta.folder !== filterFolder && !meta.folder.startsWith(`${filterFolder}/`)) {
        continue;
      }
      if (filterTag && !(meta.tags ?? []).some((t) => t.toLowerCase() === filterTag)) {
        continue;
      }

      if (!q) {
        results.push({ meta, snippet: '' });
        if (results.length >= limit) break;
        continue;
      }

      const full = await this.getDoc(ws, meta.id);
      const content = full?.content ?? '';
      const titleMatch = meta.title.toLowerCase().includes(q);
      const tagMatch = (meta.tags ?? []).some((t) => t.toLowerCase().includes(q));
      const idx = content.toLowerCase().indexOf(q);

      if (titleMatch || tagMatch || idx !== -1) {
        let snippet = '';
        if (idx !== -1) {
          const start = Math.max(0, idx - 60);
          const end = Math.min(content.length, idx + q.length + 100);
          snippet = (start > 0 ? '…' : '') + content.slice(start, end).replace(/\s+/g, ' ') + (end < content.length ? '…' : '');
        } else {
          snippet = content.slice(0, 140).replace(/\s+/g, ' ');
        }
        results.push({ meta, snippet });
        if (results.length >= limit) break;
      }
    }

    return results;
  }

  /**
   * Loads persisted per-user UI/editor preferences from local WAL or Aliyun OSS.
   * Returns `null` if the user has not saved cloud preferences yet.
   */
  async getPreferences(rawWs: string): Promise<UserPreferencesRecord | null> {
    const ws = validateWorkspaceId(rawWs);
    if (this.preferencesCache.has(ws)) {
      return this.preferencesCache.get(ws) ?? null;
    }
    const obj = await this.readObjectWithCache(this.preferencesOssKey(ws));
    if (!obj) {
      this.preferencesCache.set(ws, null);
      return null;
    }
    try {
      const parsed = JSON.parse(new TextDecoder().decode(obj.bytes)) as UserPreferencesRecord;
      if (!parsed || typeof parsed !== 'object') {
        this.preferencesCache.set(ws, null);
        return null;
      }
      const normalized: UserPreferencesRecord = {
        settings:
          parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings)
            ? parsed.settings
            : {},
        locale:
          parsed.locale === 'zh-CN' || parsed.locale === 'en' || parsed.locale === 'ja'
            ? parsed.locale
            : undefined,
        customMotto:
          typeof parsed.customMotto === 'string' ? parsed.customMotto.slice(0, 120) : undefined,
        livePptWidth:
          typeof parsed.livePptWidth === 'number' && Number.isFinite(parsed.livePptWidth)
            ? Math.min(1200, Math.max(260, Math.round(parsed.livePptWidth)))
            : undefined,
        pinnedDocIds: Array.isArray(parsed.pinnedDocIds)
          ? parsed.pinnedDocIds
              .filter((id): id is string => typeof id === 'string' && SAFE_DOC_ID_RE.test(id))
              .slice(0, 200)
          : undefined,
        favoriteDocIds: Array.isArray(parsed.favoriteDocIds)
          ? parsed.favoriteDocIds
              .filter((id): id is string => typeof id === 'string' && SAFE_DOC_ID_RE.test(id))
              .slice(0, 200)
          : undefined,
        workbench: this.sanitizeWorkbench(parsed.workbench),
        updatedAt:
          typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
            ? parsed.updatedAt
            : Date.now(),
      };
      this.preferencesCache.set(ws, normalized);
      return normalized;
    } catch {
      this.preferencesCache.set(ws, null);
      return null;
    }
  }

  private sanitizeWorkbench(
    raw: unknown,
    existing?: WorkbenchStateSnapshot
  ): WorkbenchStateSnapshot | undefined {
    if (raw === undefined) return existing;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return existing;
    }
    const obj = raw as Record<string, unknown>;
    const next: WorkbenchStateSnapshot = existing ? { ...existing } : {};

    if (obj.activeDocId !== undefined) {
      if (obj.activeDocId === '') {
        next.activeDocId = '';
      } else if (
        typeof obj.activeDocId === 'string' &&
        SAFE_DOC_ID_RE.test(obj.activeDocId.trim())
      ) {
        next.activeDocId = obj.activeDocId.trim();
      }
    }

    const cleanIdList = (val: unknown, maxLen: number): string[] | undefined => {
      if (!Array.isArray(val)) return undefined;
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of val) {
        if (typeof item !== 'string') continue;
        const cleaned = item.trim();
        if (!cleaned || !SAFE_DOC_ID_RE.test(cleaned) || seen.has(cleaned)) continue;
        seen.add(cleaned);
        out.push(cleaned);
        if (out.length >= maxLen) break;
      }
      return out;
    };

    const nextOpenTabs = cleanIdList(obj.openTabIds, 60);
    if (nextOpenTabs !== undefined) next.openTabIds = nextOpenTabs;

    const nextPinnedTabs = cleanIdList(obj.pinnedTabIds, 60);
    if (nextPinnedTabs !== undefined) next.pinnedTabIds = nextPinnedTabs;

    if (Array.isArray(obj.expandedFolders)) {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of obj.expandedFolders) {
        if (typeof item !== 'string') continue;
        const cleaned = item.trim().slice(0, 240);
        if (!cleaned || seen.has(cleaned)) continue;
        seen.add(cleaned);
        out.push(cleaned);
        if (out.length >= 200) break;
      }
      next.expandedFolders = out;
    }

    if (
      obj.leftRailMode === 'outline' ||
      obj.leftRailMode === 'unknowns' ||
      obj.leftRailMode === 'concepts'
    ) {
      next.leftRailMode = obj.leftRailMode;
    }

    if (typeof obj.livePptOpen === 'boolean') {
      next.livePptOpen = obj.livePptOpen;
    }

    if (obj.docViewports && typeof obj.docViewports === 'object' && !Array.isArray(obj.docViewports)) {
      const merged: Record<string, DocViewportState> = { ...(existing?.docViewports ?? {}) };
      for (const [docId, entry] of Object.entries(obj.docViewports as Record<string, unknown>)) {
        if (!SAFE_DOC_ID_RE.test(docId) || !entry || typeof entry !== 'object') continue;
        const e = entry as Record<string, unknown>;
        const anchor = typeof e.anchor === 'number' && Number.isFinite(e.anchor) ? Math.max(0, Math.round(e.anchor)) : 0;
        const head = typeof e.head === 'number' && Number.isFinite(e.head) ? Math.max(0, Math.round(e.head)) : anchor;
        const scrollTop = typeof e.scrollTop === 'number' && Number.isFinite(e.scrollTop) ? Math.max(0, Math.round(e.scrollTop)) : 0;
        const topLine =
          typeof e.topLine === 'number' && Number.isFinite(e.topLine) && e.topLine >= 1
            ? Math.round(e.topLine)
            : undefined;
        const updatedAt = typeof e.updatedAt === 'number' && Number.isFinite(e.updatedAt) ? e.updatedAt : Date.now();
        const prev = merged[docId];
        if (!prev || updatedAt >= prev.updatedAt) {
          merged[docId] = {
            anchor,
            head,
            scrollTop,
            ...(topLine !== undefined ? { topLine } : {}),
            updatedAt,
          };
        }
      }
      // Trim to 60 most recently updated viewports to keep preferences compact
      const entries = Object.entries(merged).sort((a, b) => b[1].updatedAt - a[1].updatedAt);
      const trimmed: Record<string, DocViewportState> = {};
      for (const [id, vp] of entries.slice(0, 60)) {
        trimmed[id] = vp;
      }
      next.docViewports = trimmed;
    }

    return Object.keys(next).length > 0 ? next : undefined;
  }

  /**
   * Merges and durably persists per-user UI/editor preferences to local WAL + Aliyun OSS.
   */
  async savePreferences(
    rawWs: string,
    patch: {
      settings?: Record<string, unknown>;
      locale?: unknown;
      customMotto?: unknown;
      livePptWidth?: unknown;
      pinnedDocIds?: unknown;
      favoriteDocIds?: unknown;
      workbench?: unknown;
    }
  ): Promise<UserPreferencesRecord> {
    const ws = validateWorkspaceId(rawWs);
    return this.withWorkspaceLock(ws, async () => {
      const existing = (await this.getPreferences(ws)) ?? {
        settings: {},
        updatedAt: 0,
      };
      const mergedSettings: Record<string, string | number | boolean> = {
        ...existing.settings,
      };

      if (patch.settings !== undefined) {
        if (
          !patch.settings ||
          typeof patch.settings !== 'object' ||
          Array.isArray(patch.settings)
        ) {
          throw new StorageValidationError('preferences.settings must be a JSON object');
        }
        const entries = Object.entries(patch.settings);
        if (entries.length > 64) {
          throw new StorageValidationError('Too many preference keys');
        }
        for (const [k, v] of entries) {
          if (
            !k ||
            k.length > 64 ||
            k === '__proto__' ||
            k === 'constructor' ||
            k === 'prototype'
          ) {
            continue;
          }
          if (typeof v === 'boolean') {
            mergedSettings[k] = v;
          } else if (typeof v === 'number' && Number.isFinite(v)) {
            mergedSettings[k] = v;
          } else if (typeof v === 'string') {
            mergedSettings[k] = v.slice(0, 512);
          }
        }
      }

      let nextLocale = existing.locale;
      if (patch.locale !== undefined) {
        if (patch.locale === 'zh-CN' || patch.locale === 'en' || patch.locale === 'ja') {
          nextLocale = patch.locale;
        } else {
          throw new StorageValidationError('Invalid locale value');
        }
      }

      let nextCustomMotto = existing.customMotto;
      if (patch.customMotto !== undefined) {
        if (typeof patch.customMotto !== 'string') {
          throw new StorageValidationError('customMotto must be a string');
        }
        nextCustomMotto = patch.customMotto.trim().slice(0, 120);
      }

      let nextLivePptWidth = existing.livePptWidth;
      if (patch.livePptWidth !== undefined) {
        if (typeof patch.livePptWidth !== 'number' || !Number.isFinite(patch.livePptWidth)) {
          throw new StorageValidationError('livePptWidth must be a finite number');
        }
        nextLivePptWidth = Math.min(1200, Math.max(260, Math.round(patch.livePptWidth)));
      }

      const sanitizeDocIdList = (raw: unknown, fieldName: string): string[] => {
        if (!Array.isArray(raw)) {
          throw new StorageValidationError(`${fieldName} must be an array of document IDs`);
        }
        const seen = new Set<string>();
        const out: string[] = [];
        for (const item of raw) {
          if (typeof item !== 'string') continue;
          const cleaned = item.trim();
          if (!cleaned || !SAFE_DOC_ID_RE.test(cleaned) || seen.has(cleaned)) continue;
          seen.add(cleaned);
          out.push(cleaned);
          if (out.length >= 200) break;
        }
        return out;
      };

      let nextPinnedDocIds = existing.pinnedDocIds;
      if (patch.pinnedDocIds !== undefined) {
        nextPinnedDocIds = sanitizeDocIdList(patch.pinnedDocIds, 'pinnedDocIds');
      }

      let nextFavoriteDocIds = existing.favoriteDocIds;
      if (patch.favoriteDocIds !== undefined) {
        nextFavoriteDocIds = sanitizeDocIdList(patch.favoriteDocIds, 'favoriteDocIds');
      }

      const nextWorkbench = this.sanitizeWorkbench(patch.workbench, existing.workbench);

      const nextRecord: UserPreferencesRecord = {
        settings: mergedSettings,
        ...(nextLocale !== undefined ? { locale: nextLocale } : {}),
        ...(nextCustomMotto !== undefined ? { customMotto: nextCustomMotto } : {}),
        ...(nextLivePptWidth !== undefined ? { livePptWidth: nextLivePptWidth } : {}),
        ...(nextPinnedDocIds !== undefined ? { pinnedDocIds: nextPinnedDocIds } : {}),
        ...(nextFavoriteDocIds !== undefined ? { favoriteDocIds: nextFavoriteDocIds } : {}),
        ...(nextWorkbench !== undefined ? { workbench: nextWorkbench } : {}),
        updatedAt: Date.now(),
      };

      const serialized = JSON.stringify(nextRecord, null, 2);
      if (Buffer.byteLength(serialized, 'utf8') > 64 * 1024) {
        throw new StorageValidationError('Preferences payload exceeds 64 KB limit');
      }

      await this.writeObjectDurable(
        this.preferencesOssKey(ws),
        serialized,
        'application/json; charset=utf-8'
      );
      this.preferencesCache.set(ws, nextRecord);
      return nextRecord;
    });
  }
}
