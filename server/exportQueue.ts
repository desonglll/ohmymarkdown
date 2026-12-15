import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import type { SseEventHub } from './events.ts';
import type { GitWorkspaceHistory } from './gitHistory.ts';
import {
  normalizeFolderName,
  normalizeTags,
  StorageValidationError,
  type DurableStorageEngine,
} from './storage.ts';
import type { CloudDocument, ExportArchiveFormat, ExportJob } from './types.ts';

export const MAX_ZIP_IMPORT_BYTES = 80 * 1024 * 1024; // 80 MB compressed
const MAX_UNZIPPED_TOTAL_BYTES = 200 * 1024 * 1024; // 200 MB zip-bomb guard
const EXPORT_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_JOBS_PER_WORKSPACE = 20;

const ASSET_URL_RE = /\/api\/v1\/assets\/([a-zA-Z0-9._-]+)(?:\?ws=[^)"'\s>]*)?/g;
const IMPORTABLE_ASSET_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'avif',
  'bmp',
  'ico',
  'pdf',
]);

interface ExportManifestDocEntry {
  id: string;
  title: string;
  folder: string;
  tags: string[];
  path: string;
  createdAt: number;
  updatedAt: number;
}

interface ExportManifestPayload {
  format: 'typomark-export-v1';
  exportedAt: number;
  workspaceId: string;
  folders: string[];
  docs: ExportManifestDocEntry[];
}

export interface EnqueueExportInput {
  workspaceId: string;
  createdBy: string;
  format?: ExportArchiveFormat;
  scope?: 'all' | 'folder' | 'tag';
  folder?: string;
  tag?: string;
  includeAssets?: boolean;
}

export interface ZipImportResult {
  importedDocs: number;
  importedFolders: number;
  importedAssets: number;
  docs: CloudDocument[];
  folders: string[];
}

function sanitizeZipFilenameSegment(raw: string): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'Untitled';
}

function ensureMdExtension(title: string): string {
  const clean = sanitizeZipFilenameSegment(title);
  return clean.toLowerCase().endsWith('.md') ? clean : `${clean}.md`;
}

function inferMimeFromExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    case 'avif':
      return 'image/avif';
    case 'bmp':
      return 'image/bmp';
    case 'ico':
      return 'image/x-icon';
    case 'pdf':
      return 'application/pdf';
    default:
      return 'application/octet-stream';
  }
}

function extractFrontmatterTags(markdown: string): string[] {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return [];
  const yaml = match[1];
  const tags: string[] = [];

  // Inline array: tags: [a, b, "c"]
  const inlineMatch = yaml.match(/^[ \t]*tags[ \t]*:[ \t]*\[([^\]]*)\]/m);
  if (inlineMatch) {
    for (const part of inlineMatch[1].split(',')) {
      const cleaned = part.trim().replace(/^["']|["']$/g, '').trim();
      if (cleaned) tags.push(cleaned);
    }
    return normalizeTags(tags);
  }

  // Block list:
  // tags:
  //   - foo
  const lines = yaml.split(/\r?\n/);
  let inTags = false;
  for (const line of lines) {
    if (/^[ \t]*tags[ \t]*:[ \t]*$/.test(line)) {
      inTags = true;
      continue;
    }
    if (inTags) {
      const itemMatch = line.match(/^[ \t]+-[ \t]+(.+)$/);
      if (itemMatch) {
        const cleaned = itemMatch[1].trim().replace(/^["']|["']$/g, '').trim();
        if (cleaned) tags.push(cleaned);
      } else if (line.trim() !== '') {
        inTags = false;
      }
    }
  }

  return normalizeTags(tags);
}

export class ExportQueueService {
  private readonly storage: DurableStorageEngine;
  private readonly events: SseEventHub;
  private readonly git?: GitWorkspaceHistory;
  private readonly exportsDir: string;
  private readonly maxConcurrency: number;

  private readonly jobs = new Map<string, ExportJob>();
  private readonly queue: string[] = [];
  private activeWorkers = 0;
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: {
    storage: DurableStorageEngine;
    events: SseEventHub;
    git?: GitWorkspaceHistory;
    dataDir: string;
    maxConcurrency?: number;
  }) {
    this.storage = options.storage;
    this.events = options.events;
    this.git = options.git;
    this.exportsDir = path.join(options.dataDir, 'exports');
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? 2);
  }

  async init(): Promise<void> {
    await fs.mkdir(this.exportsDir, { recursive: true });
    this.cleanupTimer = setInterval(() => {
      void this.cleanupExpiredExports();
    }, 5 * 60 * 1000);
    (this.cleanupTimer as unknown as { unref?: () => void })?.unref?.();
  }

  private zipPathForJob(jobId: string): string {
    return path.join(this.exportsDir, `${jobId}.zip`);
  }

  private emitJobUpdate(job: ExportJob): void {
    this.events.broadcast(job.workspaceId, 'export.updated', { job });
  }

  enqueueExport(input: EnqueueExportInput): ExportJob {
    const format: ExportArchiveFormat = input.format === 'git' ? 'git' : 'markdown';
    const scope = format === 'git' ? 'all' : (input.scope ?? 'all');
    const folder = input.folder ? normalizeFolderName(input.folder) : undefined;
    const tag = input.tag ? input.tag.trim().replace(/^#+/, '') : undefined;
    const includeAssets = input.includeAssets !== false;
    const now = Date.now();
    const id = `exp-${now}-${crypto.randomBytes(4).toString('hex')}`;

    const dateLabel = new Date(now).toISOString().slice(0, 10);
    const scopeSuffix =
      scope === 'folder' && folder
        ? `-${sanitizeZipFilenameSegment(folder.replace(/\//g, '-'))}`
        : scope === 'tag' && tag
          ? `-tag-${sanitizeZipFilenameSegment(tag)}`
          : '';
    const filename =
      format === 'git'
        ? `typomark-git-repo-${dateLabel}.zip`
        : `typomark-export${scopeSuffix}-${dateLabel}.zip`;

    const job: ExportJob = {
      id,
      workspaceId: input.workspaceId,
      createdBy: input.createdBy,
      status: 'queued',
      format,
      scope,
      folder,
      tag,
      includeAssets,
      totalItems: 0,
      processedItems: 0,
      filename,
      sizeBytes: 0,
      createdAt: now,
    };

    this.jobs.set(id, job);
    this.pruneWorkspaceJobs(input.workspaceId);
    this.queue.push(id);
    this.emitJobUpdate(job);
    this.pumpQueue();

    return job;
  }

  listJobs(workspaceId: string): ExportJob[] {
    const list: ExportJob[] = [];
    for (const job of this.jobs.values()) {
      if (job.workspaceId === workspaceId) {
        list.push(job);
      }
    }
    list.sort((a, b) => b.createdAt - a.createdAt);
    return list;
  }

  getJob(workspaceId: string, jobId: string): ExportJob | null {
    const job = this.jobs.get(jobId);
    if (!job || job.workspaceId !== workspaceId) return null;
    return job;
  }

  async readExportZip(
    workspaceId: string,
    jobId: string
  ): Promise<{ bytes: Uint8Array; filename: string } | null> {
    const job = this.getJob(workspaceId, jobId);
    if (!job || job.status !== 'completed') return null;
    try {
      const buf = await fs.readFile(this.zipPathForJob(job.id));
      return {
        bytes: new Uint8Array(buf),
        filename: job.filename,
      };
    } catch {
      return null;
    }
  }

  private pruneWorkspaceJobs(workspaceId: string): void {
    const wsJobs = this.listJobs(workspaceId);
    if (wsJobs.length <= MAX_JOBS_PER_WORKSPACE) return;
    const toRemove = wsJobs.slice(MAX_JOBS_PER_WORKSPACE);
    for (const old of toRemove) {
      if (old.status === 'queued' || old.status === 'processing') continue;
      this.jobs.delete(old.id);
      void fs.unlink(this.zipPathForJob(old.id)).catch(() => {});
    }
  }

  private async cleanupExpiredExports(): Promise<void> {
    const now = Date.now();
    for (const [id, job] of this.jobs.entries()) {
      if (job.expiresAt && job.expiresAt < now) {
        this.jobs.delete(id);
        await fs.unlink(this.zipPathForJob(id)).catch(() => {});
      }
    }
  }

  private pumpQueue(): void {
    while (this.activeWorkers < this.maxConcurrency && this.queue.length > 0) {
      const jobId = this.queue.shift();
      if (!jobId) break;
      const job = this.jobs.get(jobId);
      if (!job || job.status !== 'queued') continue;
      this.activeWorkers++;
      void this.runExportJob(job).finally(() => {
        this.activeWorkers--;
        this.pumpQueue();
      });
    }
  }

  private async runExportJob(job: ExportJob): Promise<void> {
    job.status = 'processing';
    job.startedAt = Date.now();
    this.emitJobUpdate(job);

    try {
      const allDocs = await this.storage.listDocs(job.workspaceId, false);
      const allFolders = await this.storage.listFolders(job.workspaceId);

      const matchedDocs = allDocs.filter((doc) => {
        if (job.scope === 'folder' && job.folder) {
          return doc.folder === job.folder || doc.folder.startsWith(`${job.folder}/`);
        }
        if (job.scope === 'tag' && job.tag) {
          const target = job.tag.toLowerCase();
          return (doc.tags ?? []).some((t) => t.toLowerCase() === target);
        }
        return true;
      });

      const encoder = new TextEncoder();
      const zipEntries: Record<string, Uint8Array> = {};
      const usedPaths = new Set<string>();
      const referencedAssets = new Set<string>();
      const manifestDocs: ExportManifestDocEntry[] = [];
      const gitWorkspaceFiles: Array<{ relPath: string; content: string; doc: CloudDocument }> = [];
      const collectedAssets: Array<{ filename: string; bytes: Uint8Array }> = [];

      job.totalItems = matchedDocs.length + 1; // +1 for finalizing ZIP archive
      job.processedItems = 0;
      this.emitJobUpdate(job);

      for (const meta of matchedDocs) {
        const full = await this.storage.getDoc(job.workspaceId, meta.id);
        let content = full?.content ?? '';

        const safeFolder = normalizeFolderName(meta.folder)
          .split('/')
          .filter(Boolean)
          .map(sanitizeZipFilenameSegment)
          .join('/');

        const baseName = ensureMdExtension(meta.title);
        let relPath = safeFolder ? `${safeFolder}/${baseName}` : baseName;

        // Deduplicate colliding filenames inside the same folder
        let suffix = 2;
        while (usedPaths.has(relPath.toLowerCase())) {
          const stem = baseName.replace(/\.md$/i, '');
          const candidate = `${stem} (${suffix}).md`;
          relPath = safeFolder ? `${safeFolder}/${candidate}` : candidate;
          suffix++;
        }
        usedPaths.add(relPath.toLowerCase());

        if (job.includeAssets) {
          const depth = safeFolder ? safeFolder.split('/').length : 0;
          const relativePrefix = depth > 0 ? '../'.repeat(depth) : '';
          content = content.replace(ASSET_URL_RE, (_match, filename: string) => {
            referencedAssets.add(filename);
            return `${relativePrefix}assets/${filename}`;
          });
        }

        if (job.format === 'git' && full) {
          gitWorkspaceFiles.push({ relPath, content, doc: full });
        } else {
          zipEntries[relPath] = encoder.encode(content);
        }

        manifestDocs.push({
          id: meta.id,
          title: meta.title,
          folder: meta.folder,
          tags: meta.tags ?? [],
          path: relPath,
          createdAt: meta.createdAt,
          updatedAt: meta.updatedAt,
        });

        job.processedItems += 1;
      }

      if (job.includeAssets && referencedAssets.size > 0) {
        job.totalItems += referencedAssets.size;
        this.emitJobUpdate(job);

        for (const assetFilename of referencedAssets) {
          const asset = await this.storage.getAsset(job.workspaceId, assetFilename).catch(() => null);
          if (asset) {
            if (job.format === 'git') {
              collectedAssets.push({ filename: assetFilename, bytes: asset.bytes });
            } else {
              zipEntries[`assets/${assetFilename}`] = asset.bytes;
            }
          }
          job.processedItems += 1;
        }
      }

      let zipped: Uint8Array;
      if (job.format === 'git') {
        if (!this.git) {
          throw new Error('Git history engine is not available');
        }
        zipped = await this.git.exportWorkspaceGitZip(
          job.workspaceId,
          gitWorkspaceFiles,
          collectedAssets
        );
      } else {
        const manifest: ExportManifestPayload = {
          format: 'typomark-export-v1',
          exportedAt: Date.now(),
          workspaceId: job.workspaceId,
          folders: job.scope === 'all' ? allFolders : Array.from(new Set(manifestDocs.map((d) => d.folder).filter(Boolean))),
          docs: manifestDocs,
        };
        zipEntries['manifest.json'] = encoder.encode(JSON.stringify(manifest, null, 2));
        zipped = zipSync(zipEntries, { level: 6 });
      }
      const targetPath = this.zipPathForJob(job.id);
      const tmpPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fs.mkdir(this.exportsDir, { recursive: true });
      await fs.writeFile(tmpPath, zipped);
      await fs.rename(tmpPath, targetPath);

      job.processedItems = job.totalItems;
      job.sizeBytes = zipped.byteLength;
      job.status = 'completed';
      job.completedAt = Date.now();
      job.expiresAt = job.completedAt + EXPORT_TTL_MS;
      this.emitJobUpdate(job);
    } catch (err) {
      job.status = 'failed';
      job.error = err instanceof Error ? err.message : 'ZIP export failed';
      job.completedAt = Date.now();
      this.emitJobUpdate(job);
    }
  }

  /**
   * Unpacks a `.zip` archive (TypoMark export OR generic Markdown/Obsidian/Typora zip),
   * restores folders, documents, tags, and re-uploads embedded images to OSS.
   */
  async importZipArchive(
    workspaceId: string,
    zipBytes: Uint8Array,
    clientId?: string
  ): Promise<ZipImportResult> {
    if (zipBytes.byteLength === 0) {
      throw new StorageValidationError('ZIP archive is empty');
    }
    if (zipBytes.byteLength > MAX_ZIP_IMPORT_BYTES) {
      throw new StorageValidationError(
        `ZIP archive exceeds maximum size of ${MAX_ZIP_IMPORT_BYTES / (1024 * 1024)} MB`
      );
    }

    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(zipBytes);
    } catch {
      throw new StorageValidationError('Invalid or corrupted ZIP archive');
    }

    let totalUncompressed = 0;
    for (const [entryPath, data] of Object.entries(entries)) {
      if (entryPath.includes('..') || path.isAbsolute(entryPath)) {
        throw new StorageValidationError(`Unsafe path in ZIP archive: "${entryPath}"`);
      }
      totalUncompressed += data.byteLength;
      if (totalUncompressed > MAX_UNZIPPED_TOTAL_BYTES) {
        throw new StorageValidationError('Uncompressed ZIP content exceeds safety limit');
      }
    }

    const decoder = new TextDecoder();

    // Detect optional TypoMark manifest.json (at root or inside a single top-level directory)
    let manifest: ExportManifestPayload | null = null;
    let stripPrefix = '';
    const entryNames = Object.keys(entries).filter(
      (p) => !p.startsWith('__MACOSX/') && !p.endsWith('/.DS_Store') && p !== '.DS_Store'
    );

    if (entries['manifest.json']) {
      try {
        const parsed = JSON.parse(decoder.decode(entries['manifest.json'])) as ExportManifestPayload;
        if (parsed?.format === 'typomark-export-v1' && Array.isArray(parsed.docs)) {
          manifest = parsed;
        }
      } catch {
        // Ignore invalid manifest
      }
    } else {
      // Check if everything sits inside one single wrapper folder (common when zipping a folder on macOS)
      const topSegments = new Set(
        entryNames.map((name) => name.split('/')[0]).filter(Boolean)
      );
      if (topSegments.size === 1) {
        const onlyTop = Array.from(topSegments)[0];
        const nestedManifestKey = `${onlyTop}/manifest.json`;
        if (entries[nestedManifestKey]) {
          try {
            const parsed = JSON.parse(
              decoder.decode(entries[nestedManifestKey])
            ) as ExportManifestPayload;
            if (parsed?.format === 'typomark-export-v1' && Array.isArray(parsed.docs)) {
              manifest = parsed;
              stripPrefix = `${onlyTop}/`;
            }
          } catch {
            // Ignore
          }
        }
      }
    }

    const manifestByPath = new Map<string, ExportManifestDocEntry>();
    if (manifest) {
      for (const item of manifest.docs) {
        manifestByPath.set(item.path.toLowerCase(), item);
      }
    }

    // 1. Create explicit folders from manifest
    const foldersBefore = new Set(await this.storage.listFolders(workspaceId));
    if (manifest?.folders) {
      for (const f of manifest.folders) {
        const norm = normalizeFolderName(f);
        if (norm) {
          await this.storage.createFolder(workspaceId, norm);
        }
      }
    }

    // 2. Upload bundled image/asset files to OSS and build relative-path -> URL map
    const assetUrlByRelPath = new Map<string, string>();
    const assetUrlByBasename = new Map<string, string>();
    let importedAssets = 0;

    for (const rawName of entryNames) {
      if (rawName.endsWith('/')) continue;
      const rel = stripPrefix && rawName.startsWith(stripPrefix)
        ? rawName.slice(stripPrefix.length)
        : rawName;
      const ext = path.extname(rel).replace(/^\./, '').toLowerCase();
      if (!IMPORTABLE_ASSET_EXTS.has(ext)) continue;

      const bytes = entries[rawName];
      if (!bytes || bytes.byteLength === 0) continue;

      try {
        const uploaded = await this.storage.saveAsset(
          workspaceId,
          bytes,
          inferMimeFromExt(ext),
          path.basename(rel)
        );
        assetUrlByRelPath.set(rel.toLowerCase(), uploaded.url);
        assetUrlByBasename.set(path.basename(rel).toLowerCase(), uploaded.url);
        importedAssets += 1;
      } catch {
        // Skip oversized or invalid asset without failing entire import
      }
    }

    // 3. Import all Markdown files (.md / .markdown)
    const createdDocs: CloudDocument[] = [];

    for (const rawName of entryNames) {
      if (rawName.endsWith('/')) continue;
      const rel = stripPrefix && rawName.startsWith(stripPrefix)
        ? rawName.slice(stripPrefix.length)
        : rawName;
      const ext = path.extname(rel).toLowerCase();
      if (ext !== '.md' && ext !== '.markdown') continue;

      const bytes = entries[rawName];
      if (!bytes) continue;

      let content = decoder.decode(bytes);
      const manifestEntry = manifestByPath.get(rel.toLowerCase());

      // Rewrite relative asset links (e.g., `assets/foo.png`, `../assets/foo.png`) to uploaded OSS URLs
      if (assetUrlByBasename.size > 0) {
        const dirOfMd = path.posix.dirname(rel);
        content = content.replace(
          /(!?\[[^\]]*\]\()([^)\s]+)([^)]*\))/g,
          (full, open: string, target: string, close: string) => {
            if (/^(?:https?:|data:|blob:|\/api\/v1\/assets\/|#)/i.test(target)) {
              return full;
            }
            const cleanTarget = target.split('?')[0].split('#')[0];
            const resolved =
              dirOfMd && dirOfMd !== '.'
                ? path.posix.normalize(`${dirOfMd}/${cleanTarget}`).toLowerCase()
                : path.posix.normalize(cleanTarget).toLowerCase();
            const matchedUrl =
              assetUrlByRelPath.get(resolved) ??
              assetUrlByBasename.get(path.posix.basename(cleanTarget).toLowerCase());
            if (!matchedUrl) return full;
            return `${open}${matchedUrl}${close}`;
          }
        );
      }

      const derivedDir = path.posix.dirname(rel);
      const folder = manifestEntry
        ? normalizeFolderName(manifestEntry.folder)
        : derivedDir && derivedDir !== '.'
          ? normalizeFolderName(derivedDir)
          : 'Imported';

      const title = manifestEntry?.title || path.posix.basename(rel);
      const tags = manifestEntry
        ? normalizeTags(manifestEntry.tags)
        : extractFrontmatterTags(content);

      const created = await this.storage.createDoc(workspaceId, {
        title,
        folder,
        tags,
        content,
        clientId,
      });
      createdDocs.push(created);

      this.events.broadcast(workspaceId, 'doc.created', {
        doc: {
          id: created.id,
          title: created.title,
          folder: created.folder,
          tags: created.tags,
          version: created.version,
          sha256: created.sha256,
          size: created.size,
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
          ossKey: created.ossKey,
        },
        clientId,
      });
    }

    const foldersAfter = await this.storage.listFolders(workspaceId);
    const importedFolders = foldersAfter.filter((f) => !foldersBefore.has(f)).length;

    this.events.broadcast(workspaceId, 'folders.updated', {
      folders: foldersAfter,
      clientId,
    });

    return {
      importedDocs: createdDocs.length,
      importedFolders,
      importedAssets,
      docs: createdDocs,
      folders: foldersAfter,
    };
  }

  async shutdown(): Promise<void> {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}
