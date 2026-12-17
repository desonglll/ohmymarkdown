import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OssClient } from './ossClient.ts';
import type {
  ExcalidrawSceneData,
  WhiteboardDetail,
  WhiteboardSummary,
} from './types.ts';

export interface WhiteboardManagerOptions {
  oss: OssClient;
  dataDir: string;
  ossPrefix: string;
}

interface WhiteboardIndexFile {
  schemaVersion: 1;
  updatedAt: number;
  boards: WhiteboardSummary[];
}

export class WhiteboardError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const BOARD_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;
const MAX_SCENE_BYTES = 16 * 1024 * 1024; // 16 MB (supports embedded raster images in Excalidraw files)
const MAX_THUMBNAIL_BYTES = 256 * 1024; // 256 KB
const MAX_TITLE_LEN = 120;

export function createEmptyExcalidrawScene(): ExcalidrawSceneData {
  return {
    type: 'excalidraw',
    version: 2,
    source: 'https://md.sd-machine.online',
    elements: [],
    appState: {
      gridSize: null,
      viewBackgroundColor: '#ffffff',
    },
    files: {},
  };
}

export function normalizeExcalidrawScene(raw: unknown): ExcalidrawSceneData {
  if (!raw || typeof raw !== 'object') {
    return createEmptyExcalidrawScene();
  }
  const obj = raw as Record<string, unknown>;
  const elements = Array.isArray(obj.elements) ? obj.elements : [];
  const rawAppState =
    obj.appState && typeof obj.appState === 'object' && !Array.isArray(obj.appState)
      ? (obj.appState as Record<string, unknown>)
      : {};
  // Strip transient/non-serializable Excalidraw runtime fields before persisting
  const safeAppState: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawAppState)) {
    if (
      k === 'collaborators' ||
      k === 'currentItemFontFamily' ||
      typeof v === 'function'
    ) {
      if (k === 'currentItemFontFamily' && typeof v === 'number') {
        safeAppState[k] = v;
      }
      continue;
    }
    safeAppState[k] = v;
  }
  const files =
    obj.files && typeof obj.files === 'object' && !Array.isArray(obj.files)
      ? (obj.files as Record<string, unknown>)
      : {};

  return {
    type: 'excalidraw',
    version: typeof obj.version === 'number' && obj.version > 0 ? obj.version : 2,
    source:
      typeof obj.source === 'string' && obj.source.trim()
        ? obj.source.trim().slice(0, 200)
        : 'https://md.sd-machine.online',
    elements,
    appState: safeAppState,
    files,
  };
}

function countVisibleElements(elements: unknown[]): number {
  let count = 0;
  for (const el of elements) {
    if (el && typeof el === 'object' && !(el as { isDeleted?: boolean }).isDeleted) {
      count += 1;
    }
  }
  return count;
}

function sanitizeTitle(raw: unknown, fallback = 'Untitled Whiteboard'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_TITLE_LEN);
  return cleaned || fallback;
}

function validateBoardId(id: string): string {
  if (!id || !BOARD_ID_RE.test(id)) {
    throw new WhiteboardError(400, 'Invalid whiteboard ID');
  }
  return id;
}

function sanitizeSvgThumbnail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith('<svg') || !trimmed.endsWith('</svg>')) {
    return null;
  }
  if (Buffer.byteLength(trimmed, 'utf8') > MAX_THUMBNAIL_BYTES) {
    return null;
  }
  // Defense-in-depth: strip script tags, foreignObject, and inline event handlers
  return trimmed
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

/**
 * Strictly isolated per-user Excalidraw Whiteboard storage manager.
 * Stores standard `.excalidraw` JSON v2 files + SVG thumbnails under:
 *   Local WAL: <dataDir>/workspaces/<ws>/whiteboards/
 *   Aliyun OSS: <ossPrefix>/workspaces/<ws>/whiteboards/
 * Completely separated from Markdown documents (`docs/`).
 */
export class WhiteboardManager {
  private readonly oss: OssClient;
  private readonly dataDir: string;
  private readonly ossPrefix: string;
  private readonly hydratedWorkspaces = new Set<string>();
  private readonly indexCache = new Map<string, Map<string, WhiteboardSummary>>();
  private readonly workspaceLocks = new Map<string, Promise<unknown>>();

  constructor(options: WhiteboardManagerOptions) {
    this.oss = options.oss;
    this.dataDir = path.resolve(options.dataDir);
    this.ossPrefix =
      options.ossPrefix.trim().replace(/^\/+|\/+$/g, '') || 'md-online';
  }

  private withWorkspaceLock<T>(ws: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.workspaceLocks.get(ws) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const next = prev.catch(() => {}).then(() => current);
    this.workspaceLocks.set(ws, next);
    return prev
      .catch(() => {})
      .then(() => fn())
      .finally(() => {
        release();
        if (this.workspaceLocks.get(ws) === next) {
          this.workspaceLocks.delete(ws);
        }
      });
  }

  private localRoot(ws: string): string {
    return path.join(this.dataDir, 'workspaces', ws, 'whiteboards');
  }

  private localIndexPath(ws: string): string {
    return path.join(this.localRoot(ws), 'index.json');
  }

  private localScenePath(ws: string, id: string): string {
    return path.join(this.localRoot(ws), id, 'scene.excalidraw.json');
  }

  private localThumbPath(ws: string, id: string): string {
    return path.join(this.localRoot(ws), id, 'thumb.svg');
  }

  private ossRoot(ws: string): string {
    return `${this.ossPrefix}/workspaces/${ws}/whiteboards`;
  }

  private ossIndexKey(ws: string): string {
    return `${this.ossRoot(ws)}/index.json`;
  }

  private ossSceneKey(ws: string, id: string): string {
    return `${this.ossRoot(ws)}/${id}/scene.excalidraw.json`;
  }

  private ossThumbKey(ws: string, id: string): string {
    return `${this.ossRoot(ws)}/${id}/thumb.svg`;
  }

  private atomicWriteFile(filePath: string, content: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, filePath);
  }

  private async ensureWorkspaceLoaded(ws: string): Promise<Map<string, WhiteboardSummary>> {
    const existing = this.indexCache.get(ws);
    if (existing && this.hydratedWorkspaces.has(ws)) {
      return existing;
    }

    let localParsed: WhiteboardIndexFile | null = null;
    const localIdx = this.localIndexPath(ws);
    if (fs.existsSync(localIdx)) {
      try {
        localParsed = JSON.parse(fs.readFileSync(localIdx, 'utf8')) as WhiteboardIndexFile;
      } catch {
        localParsed = null;
      }
    }

    let chosen = localParsed;
    if (this.oss.isCloudEnabled) {
      try {
        const remote = await this.oss.getObject(this.ossIndexKey(ws));
        if (remote) {
          const remoteParsed = JSON.parse(remote.text) as WhiteboardIndexFile;
          if (!chosen || (remoteParsed.updatedAt ?? 0) > (chosen.updatedAt ?? 0)) {
            chosen = remoteParsed;
            this.atomicWriteFile(localIdx, JSON.stringify(chosen, null, 2));
          }
        }
      } catch {
        // Fallback cleanly to local WAL if OSS is transiently unreachable
      }
    }

    const map = new Map<string, WhiteboardSummary>();
    if (chosen && Array.isArray(chosen.boards)) {
      for (const b of chosen.boards) {
        if (b && typeof b.id === 'string' && BOARD_ID_RE.test(b.id)) {
          map.set(b.id, {
            id: b.id,
            title: sanitizeTitle(b.title),
            version: typeof b.version === 'number' && b.version >= 1 ? b.version : 1,
            elementCount: typeof b.elementCount === 'number' && b.elementCount >= 0 ? b.elementCount : 0,
            hasThumbnail: Boolean(b.hasThumbnail),
            createdAt: typeof b.createdAt === 'number' ? b.createdAt : Date.now(),
            updatedAt: typeof b.updatedAt === 'number' ? b.updatedAt : Date.now(),
          });
        }
      }
    }

    this.indexCache.set(ws, map);
    this.hydratedWorkspaces.add(ws);
    return map;
  }

  private async persistIndex(ws: string, map: Map<string, WhiteboardSummary>): Promise<void> {
    const boards = Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    const payload: WhiteboardIndexFile = {
      schemaVersion: 1,
      updatedAt: Date.now(),
      boards,
    };
    const json = JSON.stringify(payload, null, 2);
    this.atomicWriteFile(this.localIndexPath(ws), json);

    if (this.oss.isCloudEnabled) {
      try {
        await this.oss.putObject(
          this.ossIndexKey(ws),
          json,
          'application/json; charset=utf-8'
        );
      } catch (err) {
        console.warn(`[whiteboard] OSS index write failed for ${ws}:`, err);
      }
    }
  }

  private async readScene(ws: string, id: string): Promise<ExcalidrawSceneData> {
    const localPath = this.localScenePath(ws, id);
    if (fs.existsSync(localPath)) {
      try {
        return normalizeExcalidrawScene(JSON.parse(fs.readFileSync(localPath, 'utf8')));
      } catch {
        // Fall through to OSS recovery if local file is corrupted
      }
    }

    if (this.oss.isCloudEnabled) {
      try {
        const remote = await this.oss.getObject(this.ossSceneKey(ws, id));
        if (remote) {
          const parsed = normalizeExcalidrawScene(JSON.parse(remote.text));
          this.atomicWriteFile(localPath, JSON.stringify(parsed));
          return parsed;
        }
      } catch {
        // Ignore transient error
      }
    }

    return createEmptyExcalidrawScene();
  }

  private async writeScene(ws: string, id: string, scene: ExcalidrawSceneData): Promise<void> {
    const serialized = JSON.stringify(scene);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_SCENE_BYTES) {
      throw new WhiteboardError(413, 'Whiteboard scene exceeds maximum allowed size (16 MB)');
    }
    this.atomicWriteFile(this.localScenePath(ws, id), serialized);
    if (this.oss.isCloudEnabled) {
      try {
        await this.oss.putObject(
          this.ossSceneKey(ws, id),
          serialized,
          'application/json; charset=utf-8'
        );
      } catch (err) {
        console.warn(`[whiteboard] OSS scene write failed for ${ws}/${id}:`, err);
      }
    }
  }

  private async writeThumbnail(ws: string, id: string, svg: string): Promise<void> {
    this.atomicWriteFile(this.localThumbPath(ws, id), svg);
    if (this.oss.isCloudEnabled) {
      try {
        await this.oss.putObject(
          this.ossThumbKey(ws, id),
          svg,
          'image/svg+xml; charset=utf-8'
        );
      } catch (err) {
        console.warn(`[whiteboard] OSS thumbnail write failed for ${ws}/${id}:`, err);
      }
    }
  }

  async list(ws: string): Promise<WhiteboardSummary[]> {
    const map = await this.ensureWorkspaceLoaded(ws);
    return Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async get(ws: string, rawId: string): Promise<WhiteboardDetail | null> {
    const id = validateBoardId(rawId);
    const map = await this.ensureWorkspaceLoaded(ws);
    const meta = map.get(id);
    if (!meta) return null;
    const scene = await this.readScene(ws, id);
    return { ...meta, scene };
  }

  async getThumbnail(ws: string, rawId: string): Promise<string | null> {
    const id = validateBoardId(rawId);
    const map = await this.ensureWorkspaceLoaded(ws);
    const meta = map.get(id);
    if (!meta || !meta.hasThumbnail) return null;

    const localPath = this.localThumbPath(ws, id);
    if (fs.existsSync(localPath)) {
      try {
        return fs.readFileSync(localPath, 'utf8');
      } catch {
        // Fall through
      }
    }

    if (this.oss.isCloudEnabled) {
      try {
        const remote = await this.oss.getObject(this.ossThumbKey(ws, id));
        if (remote && remote.text) {
          this.atomicWriteFile(localPath, remote.text);
          return remote.text;
        }
      } catch {
        // Ignore
      }
    }
    return null;
  }

  async create(
    ws: string,
    input: { title?: unknown; scene?: unknown; thumbnailSvg?: unknown }
  ): Promise<WhiteboardDetail> {
    return this.withWorkspaceLock(ws, async () => {
      const map = await this.ensureWorkspaceLoaded(ws);
      const id = `wb_${crypto.randomBytes(6).toString('hex')}`;
      const now = Date.now();
      const title = sanitizeTitle(input.title, 'Untitled Whiteboard');
      const scene = normalizeExcalidrawScene(input.scene);
      const thumb = sanitizeSvgThumbnail(input.thumbnailSvg);

      await this.writeScene(ws, id, scene);
      if (thumb) {
        await this.writeThumbnail(ws, id, thumb);
      }

      const meta: WhiteboardSummary = {
        id,
        title,
        version: 1,
        elementCount: countVisibleElements(scene.elements),
        hasThumbnail: Boolean(thumb),
        createdAt: now,
        updatedAt: now,
      };
      map.set(id, meta);
      await this.persistIndex(ws, map);
      return { ...meta, scene };
    });
  }

  async save(
    ws: string,
    rawId: string,
    input: {
      title?: unknown;
      scene: unknown;
      thumbnailSvg?: unknown;
      baseVersion?: number;
    }
  ): Promise<WhiteboardDetail> {
    const id = validateBoardId(rawId);
    return this.withWorkspaceLock(ws, async () => {
      const map = await this.ensureWorkspaceLoaded(ws);
      const existing = map.get(id);
      if (!existing) {
        throw new WhiteboardError(404, 'Whiteboard not found');
      }

      const scene = normalizeExcalidrawScene(input.scene);
      const thumb = sanitizeSvgThumbnail(input.thumbnailSvg);

      await this.writeScene(ws, id, scene);
      if (thumb) {
        await this.writeThumbnail(ws, id, thumb);
      }

      const updated: WhiteboardSummary = {
        ...existing,
        title: input.title !== undefined ? sanitizeTitle(input.title, existing.title) : existing.title,
        version: existing.version + 1,
        elementCount: countVisibleElements(scene.elements),
        hasThumbnail: thumb ? true : existing.hasThumbnail,
        updatedAt: Date.now(),
      };
      map.set(id, updated);
      await this.persistIndex(ws, map);
      return { ...updated, scene };
    });
  }

  async rename(ws: string, rawId: string, rawTitle: unknown): Promise<WhiteboardSummary> {
    const id = validateBoardId(rawId);
    return this.withWorkspaceLock(ws, async () => {
      const map = await this.ensureWorkspaceLoaded(ws);
      const existing = map.get(id);
      if (!existing) {
        throw new WhiteboardError(404, 'Whiteboard not found');
      }
      const nextTitle = sanitizeTitle(rawTitle, existing.title);
      const updated: WhiteboardSummary = {
        ...existing,
        title: nextTitle,
        version: existing.version + 1,
        updatedAt: Date.now(),
      };
      map.set(id, updated);
      await this.persistIndex(ws, map);
      return updated;
    });
  }

  async duplicate(ws: string, rawId: string): Promise<WhiteboardDetail> {
    const id = validateBoardId(rawId);
    const existing = await this.get(ws, id);
    if (!existing) {
      throw new WhiteboardError(404, 'Whiteboard not found');
    }
    const thumb = existing.hasThumbnail ? await this.getThumbnail(ws, id) : null;
    return this.create(ws, {
      title: `${existing.title} (Copy)`,
      scene: existing.scene,
      thumbnailSvg: thumb ?? undefined,
    });
  }

  async delete(ws: string, rawId: string): Promise<boolean> {
    const id = validateBoardId(rawId);
    return this.withWorkspaceLock(ws, async () => {
      const map = await this.ensureWorkspaceLoaded(ws);
      if (!map.has(id)) {
        throw new WhiteboardError(404, 'Whiteboard not found');
      }
      map.delete(id);
      await this.persistIndex(ws, map);

      const dir = path.join(this.localRoot(ws), id);
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup failure
      }

      if (this.oss.isCloudEnabled) {
        await Promise.allSettled([
          this.oss.deleteObject(this.ossSceneKey(ws, id)),
          this.oss.deleteObject(this.ossThumbKey(ws, id)),
        ]);
      }
      return true;
    });
  }
}
