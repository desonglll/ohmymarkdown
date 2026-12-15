import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import type { OssClient } from './ossClient.ts';

export const MAX_SYSTEM_IMPORT_ZIP_BYTES = 200 * 1024 * 1024; // 200 MB compressed
const MAX_SYSTEM_IMPORT_UNZIPPED_BYTES = 500 * 1024 * 1024; // 500 MB uncompressed guard

export class BackupValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'BackupValidationError';
    this.status = status;
  }
}

export interface FullSystemExportOptions {
  includeRevisions?: boolean;
  includeGitBundles?: boolean;
  includeAssets?: boolean;
  saveToOss?: boolean;
  triggeredBy?: string;
}

export interface SystemBackupManifest {
  format: 'typomark-server-backup-v1' | 'typomark-full-system-backup-v2';
  id: string;
  createdAt: number;
  trigger: 'scheduled' | 'manual' | 'full-export' | 'pre-restore';
  triggeredBy: string;
  includeWorkspaces: boolean;
  includeRevisions?: boolean;
  includeGitBundles?: boolean;
  includeAssets?: boolean;
  userCount: number;
  workspaceCount: number;
  documentCount?: number;
  revisionCount?: number;
  assetCount?: number;
  gitBundleCount?: number;
  fileCount: number;
  totalUncompressedBytes: number;
  checksums: Record<string, string>;
}

export interface FullSystemExportResult {
  id: string;
  filename: string;
  data: Buffer;
  sha256: string;
  manifest: SystemBackupManifest;
  savedBackup?: BackupRecord;
}

export type SystemImportMode = 'replace' | 'merge';

export interface SystemImportOptions {
  mode?: SystemImportMode;
  createSafetyBackup?: boolean;
  triggeredBy?: string;
}

export interface SystemImportResult {
  ok: true;
  mode: SystemImportMode;
  sourceBackupId: string;
  sourceFormat: string;
  safetyBackupId: string | null;
  restored: {
    authFiles: number;
    users: number;
    workspaces: number;
    documents: number;
    revisions: number;
    assets: number;
    gitBundles: number;
    totalFiles: number;
  };
}

export type BackupScheduleType =
  | 'daily'
  | 'every_6h'
  | 'every_12h'
  | 'weekly'
  | 'custom_hours';

export interface BackupConfig {
  enabled: boolean;
  schedule: BackupScheduleType;
  /** 0-23 in configured timezone (used by 'daily' & 'weekly') */
  hour: number;
  /** 0-59 in configured timezone (used by 'daily' & 'weekly') */
  minute: number;
  /** 0 (Sun) - 6 (Sat) in configured timezone (used by 'weekly') */
  dayOfWeek: number;
  /** 1-168 hours (used by 'custom_hours') */
  intervalHours: number;
  /** Keep latest N snapshots in OSS & local mirror (1-365) */
  retentionCount: number;
  /** Also include local workspace WAL metadata/docs alongside _auth/ users & tokens */
  includeWorkspaces: boolean;
  /** Minutes ahead of UTC (default: 480 = UTC+8 Asia/Shanghai) */
  timezoneOffsetMinutes: number;
  updatedAt: number;
}

export interface BackupRecord {
  id: string;
  createdAt: number;
  completedAt: number;
  trigger: 'scheduled' | 'manual';
  triggeredBy?: string;
  status: 'completed' | 'failed';
  ossKey: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
  fileCount: number;
  userCount: number;
  workspaceCount: number;
  includeWorkspaces: boolean;
  uploadedToOss: boolean;
  error?: string;
}

export interface BackupStatusSnapshot {
  running: boolean;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastStatus: 'completed' | 'failed' | null;
  lastError: string | null;
  storageMode: 'oss' | 'local';
  bucket: string;
  prefix: string;
  backupPrefix: string;
}

export interface BackupOverviewResponse {
  config: BackupConfig;
  status: BackupStatusSnapshot;
  backups: BackupRecord[];
}

export interface BackupServiceOptions {
  oss: OssClient;
  dataDir: string;
  ossPrefix: string;
  /** Optional hot-reload hook invoked after a full system restore/import */
  onAfterRestore?: (workspaceIds: string[], mode: SystemImportMode) => Promise<void>;
  /** Scheduler check interval in ms (default: 60s) */
  tickIntervalMs?: number;
  /** Optional clock override for deterministic unit tests */
  now?: () => number;
}

const VALID_SCHEDULES = new Set<BackupScheduleType>([
  'daily',
  'every_6h',
  'every_12h',
  'weekly',
  'custom_hours',
]);

const DEFAULT_BACKUP_CONFIG: BackupConfig = {
  enabled: true,
  schedule: 'daily',
  hour: 3,
  minute: 0,
  dayOfWeek: 0,
  intervalHours: 24,
  retentionCount: 30,
  includeWorkspaces: true,
  timezoneOffsetMinutes: 480, // UTC+8
  updatedAt: 0,
};

const BACKUP_ID_RE = /^[a-zA-Z0-9._-]{6,96}$/;

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(raw)));
}

function sanitizeBackupConfig(
  raw: Partial<BackupConfig> | null | undefined,
  base: BackupConfig = DEFAULT_BACKUP_CONFIG
): BackupConfig {
  const input = raw ?? {};
  const schedule =
    typeof input.schedule === 'string' &&
    VALID_SCHEDULES.has(input.schedule as BackupScheduleType)
      ? (input.schedule as BackupScheduleType)
      : base.schedule;

  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : base.enabled,
    schedule,
    hour: clampInt(input.hour, base.hour, 0, 23),
    minute: clampInt(input.minute, base.minute, 0, 59),
    dayOfWeek: clampInt(input.dayOfWeek, base.dayOfWeek, 0, 6),
    intervalHours: clampInt(input.intervalHours, base.intervalHours, 1, 168),
    retentionCount: clampInt(input.retentionCount, base.retentionCount, 1, 365),
    includeWorkspaces:
      typeof input.includeWorkspaces === 'boolean'
        ? input.includeWorkspaces
        : base.includeWorkspaces,
    timezoneOffsetMinutes: clampInt(
      input.timezoneOffsetMinutes,
      base.timezoneOffsetMinutes,
      -720,
      840
    ),
    updatedAt:
      typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt)
        ? input.updatedAt
        : Date.now(),
  };
}

/**
 * Computes the next scheduled UTC epoch timestamp (ms) according to `config`.
 * Returns `null` when scheduled backups are disabled.
 */
export function computeNextBackupTimestamp(
  config: BackupConfig,
  nowMs: number,
  lastRunAt: number | null
): number | null {
  if (!config.enabled) return null;

  if (
    config.schedule === 'every_6h' ||
    config.schedule === 'every_12h' ||
    config.schedule === 'custom_hours'
  ) {
    const hours =
      config.schedule === 'every_6h'
        ? 6
        : config.schedule === 'every_12h'
          ? 12
          : config.intervalHours;
    const intervalMs = hours * 60 * 60 * 1000;
    if (lastRunAt && lastRunAt > 0) {
      const due = lastRunAt + intervalMs;
      return due > nowMs ? due : nowMs;
    }
    return nowMs + intervalMs;
  }

  // Daily or Weekly schedule in the configured timezone offset
  const offsetMs = config.timezoneOffsetMinutes * 60 * 1000;
  const shiftedNow = new Date(nowMs + offsetMs);
  const year = shiftedNow.getUTCFullYear();
  const month = shiftedNow.getUTCMonth();
  const day = shiftedNow.getUTCDate();

  let candidateShifted = Date.UTC(year, month, day, config.hour, config.minute, 0, 0);

  if (config.schedule === 'daily') {
    if (candidateShifted <= shiftedNow.getTime()) {
      candidateShifted += 24 * 60 * 60 * 1000;
    }
    return candidateShifted - offsetMs;
  }

  // Weekly
  const currentDow = shiftedNow.getUTCDay();
  let daysDelta = (config.dayOfWeek - currentDow + 7) % 7;
  candidateShifted += daysDelta * 24 * 60 * 60 * 1000;
  if (candidateShifted <= shiftedNow.getTime()) {
    candidateShifted += 7 * 24 * 60 * 60 * 1000;
  }
  return candidateShifted - offsetMs;
}

function formatBackupStamp(ts: number, offsetMinutes: number): string {
  const d = new Date(ts + offsetMinutes * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(
    d.getUTCHours()
  )}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

async function readJsonFileIfExists<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    return null;
  }
}

async function writeFileAtomic(filePath: string, data: Buffer | Uint8Array | string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, data);
  await fs.rename(tmpPath, filePath);
}

interface BackupIndexPayload {
  updatedAt: number;
  backups: BackupRecord[];
}

export class BackupService {
  readonly oss: OssClient;
  readonly dataDir: string;
  readonly ossPrefix: string;
  private readonly backupDir: string;
  private readonly snapshotsDir: string;
  private readonly tickIntervalMs: number;
  private readonly nowFn: () => number;
  private readonly onAfterRestore?: BackupServiceOptions['onAfterRestore'];

  private config: BackupConfig = { ...DEFAULT_BACKUP_CONFIG };
  private backups: BackupRecord[] = [];
  private running = false;
  private nextRunAt: number | null = null;
  private lastError: string | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: BackupServiceOptions) {
    this.oss = options.oss;
    this.dataDir = path.resolve(options.dataDir);
    this.ossPrefix = options.ossPrefix.replace(/^\/+|\/+$/g, '');
    this.backupDir = path.join(this.dataDir, '_backups');
    this.snapshotsDir = path.join(this.backupDir, 'snapshots');
    this.tickIntervalMs = Math.max(100, options.tickIntervalMs ?? 60_000);
    this.nowFn = options.now ?? (() => Date.now());
    this.onAfterRestore = options.onAfterRestore;
  }

  private backupPrefix(): string {
    return this.ossPrefix ? `${this.ossPrefix}/_backups` : '_backups';
  }

  private configOssKey(): string {
    return `${this.backupPrefix()}/config.json`;
  }

  private indexOssKey(): string {
    return `${this.backupPrefix()}/index.json`;
  }

  private snapshotOssKey(id: string): string {
    return `${this.backupPrefix()}/snapshots/${id}.zip`;
  }

  private configLocalPath(): string {
    return path.join(this.backupDir, 'config.json');
  }

  private indexLocalPath(): string {
    return path.join(this.backupDir, 'index.json');
  }

  private snapshotLocalPath(id: string): string {
    return path.join(this.snapshotsDir, `${id}.zip`);
  }

  async init(): Promise<void> {
    await fs.mkdir(this.snapshotsDir, { recursive: true });

    // Load config (local first, hydrate from OSS if missing locally)
    let loadedConfig = await readJsonFileIfExists<Partial<BackupConfig>>(this.configLocalPath());
    if (!loadedConfig) {
      try {
        const remote = await this.oss.getObject(this.configOssKey());
        if (remote) {
          loadedConfig = JSON.parse(
            new TextDecoder().decode(remote.body)
          ) as Partial<BackupConfig>;
          await writeFileAtomic(this.configLocalPath(), remote.body);
        }
      } catch {
        // Fallback to default config cleanly
      }
    }
    this.config = sanitizeBackupConfig(loadedConfig, DEFAULT_BACKUP_CONFIG);

    // Load backup history index (local first, hydrate from OSS if missing locally)
    let loadedIndex = await readJsonFileIfExists<BackupIndexPayload>(this.indexLocalPath());
    if (!loadedIndex) {
      try {
        const remote = await this.oss.getObject(this.indexOssKey());
        if (remote) {
          loadedIndex = JSON.parse(
            new TextDecoder().decode(remote.body)
          ) as BackupIndexPayload;
          await writeFileAtomic(this.indexLocalPath(), remote.body);
        }
      } catch {
        // Start with empty index
      }
    }
    if (loadedIndex && Array.isArray(loadedIndex.backups)) {
      this.backups = loadedIndex.backups
        .filter((b) => b && typeof b.id === 'string')
        .sort((a, b) => b.createdAt - a.createdAt);
    }

    this.recomputeNextRun();
    this.startScheduler();
  }

  private startScheduler(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => {
      void this.checkScheduledTick();
    }, this.tickIntervalMs);
    if (typeof this.tickTimer.unref === 'function') {
      this.tickTimer.unref();
    }
  }

  async shutdown(): Promise<void> {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private getLastSuccessfulRunAt(): number | null {
    const latest = this.backups.find((b) => b.status === 'completed');
    return latest ? latest.createdAt : null;
  }

  private recomputeNextRun(): void {
    this.nextRunAt = computeNextBackupTimestamp(
      this.config,
      this.nowFn(),
      this.getLastSuccessfulRunAt()
    );
  }

  /** Exposed for unit tests and scheduler ticks */
  async checkScheduledTick(): Promise<BackupRecord | null> {
    if (!this.config.enabled || this.running || this.nextRunAt === null) {
      return null;
    }
    if (this.nowFn() < this.nextRunAt) {
      return null;
    }
    try {
      return await this.runBackup('scheduled');
    } catch (err) {
      console.error('[backup] Scheduled backup failed:', err);
      return null;
    }
  }

  getOverview(): BackupOverviewResponse {
    const latest = this.backups[0] ?? null;
    return {
      config: { ...this.config },
      status: {
        running: this.running,
        nextRunAt: this.nextRunAt,
        lastRunAt: latest ? latest.createdAt : null,
        lastStatus: latest ? latest.status : null,
        lastError: this.lastError ?? (latest?.status === 'failed' ? latest.error ?? null : null),
        storageMode: this.oss.isCloudEnabled ? 'oss' : 'local',
        bucket: this.oss.bucket,
        prefix: this.ossPrefix,
        backupPrefix: this.backupPrefix(),
      },
      backups: this.backups.map((b) => ({ ...b })),
    };
  }

  async updateConfig(patch: Partial<BackupConfig>): Promise<BackupOverviewResponse> {
    const next = sanitizeBackupConfig(
      {
        ...this.config,
        ...patch,
        updatedAt: this.nowFn(),
      },
      this.config
    );
    this.config = next;
    await this.persistConfig();
    this.recomputeNextRun();
    return this.getOverview();
  }

  private async persistConfig(): Promise<void> {
    const payload = JSON.stringify(this.config, null, 2);
    await writeFileAtomic(this.configLocalPath(), payload);
    try {
      await this.oss.putObject(this.configOssKey(), payload, 'application/json; charset=utf-8');
    } catch (err) {
      console.warn('[backup] Failed to mirror backup config to OSS:', err);
    }
  }

  private async persistIndex(): Promise<void> {
    const payload: BackupIndexPayload = {
      updatedAt: this.nowFn(),
      backups: this.backups,
    };
    const json = JSON.stringify(payload, null, 2);
    await writeFileAtomic(this.indexLocalPath(), json);
    try {
      await this.oss.putObject(this.indexOssKey(), json, 'application/json; charset=utf-8');
    } catch (err) {
      console.warn('[backup] Failed to mirror backup index to OSS:', err);
    }
  }

  private async collectBackupFiles(opts?: {
    includeWorkspaces?: boolean;
    includeOssObjects?: boolean;
    includeRevisions?: boolean;
    includeGitBundles?: boolean;
    includeAssets?: boolean;
    includeBackupConfig?: boolean;
  }): Promise<{
    files: Record<string, Uint8Array>;
    fileChecksums: Record<string, string>;
    userCount: number;
    workspaceCount: number;
    documentCount: number;
    revisionCount: number;
    assetCount: number;
    gitBundleCount: number;
    totalUncompressedBytes: number;
  }> {
    const includeWorkspaces = opts?.includeWorkspaces ?? this.config.includeWorkspaces;
    const includeOssObjects = opts?.includeOssObjects ?? false;
    const includeRevisions = opts?.includeRevisions ?? false;
    const includeGitBundles = opts?.includeGitBundles ?? false;
    const includeAssets = opts?.includeAssets ?? false;
    const includeBackupConfig = opts?.includeBackupConfig ?? true;

    const files: Record<string, Uint8Array> = {};
    const fileChecksums: Record<string, string> = {};
    let userCount = 0;
    let totalUncompressedBytes = 0;
    const workspaceIds = new Set<string>();

    const addFile = (archivePath: string, data: Uint8Array) => {
      if (files[archivePath]) {
        totalUncompressedBytes -= files[archivePath].byteLength;
      }
      files[archivePath] = data;
      fileChecksums[archivePath] = crypto.createHash('sha256').update(data).digest('hex');
      totalUncompressedBytes += data.byteLength;
    };

    // 1. Collect ALL server-side auth & user data (`_auth/` local + OSS fallback)
    const authDir = path.join(this.dataDir, '_auth');
    try {
      const authEntries = await fs.readdir(authDir, { withFileTypes: true });
      for (const entry of authEntries) {
        if (!entry.isFile()) continue;
        if (entry.name.endsWith('.tmp') || entry.name === '.DS_Store') continue;
        const fullPath = path.join(authDir, entry.name);
        const buf = await fs.readFile(fullPath);
        addFile(`auth/${entry.name}`, new Uint8Array(buf));
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw err;
      }
    }

    // Hydrate any missing core auth files directly from OSS if not present on local disk
    const authPrefix = this.ossPrefix ? `${this.ossPrefix}/_auth/` : '_auth/';
    for (const coreAuthName of ['users.json', 'config.json', 'tokens.json']) {
      if (!files[`auth/${coreAuthName}`]) {
        try {
          const remote = await this.oss.getObject(`${authPrefix}${coreAuthName}`);
          if (remote) {
            addFile(`auth/${coreAuthName}`, new Uint8Array(remote.body));
          }
        } catch {
          // Optional
        }
      }
    }

    if (files['auth/users.json']) {
      try {
        const parsed = JSON.parse(
          new TextDecoder().decode(files['auth/users.json'])
        ) as { users?: unknown[] };
        if (Array.isArray(parsed.users)) {
          userCount = parsed.users.length;
        }
      } catch {
        // Ignore malformed users.json
      }
    }

    // Include backup schedule configuration itself
    if (includeBackupConfig) {
      addFile(
        'backup-config.json',
        new TextEncoder().encode(JSON.stringify(this.config, null, 2))
      );
    }

    // Also include pending-oss-sync.json at dataDir root if present
    const pendingSyncPath = path.join(this.dataDir, 'pending-oss-sync.json');
    try {
      const pendingBuf = await fs.readFile(pendingSyncPath);
      addFile('wal/pending-oss-sync.json', new Uint8Array(pendingBuf));
    } catch {
      // Optional file
    }

    // 2. Collect workspace data from OSS (when full export) AND local WAL cache dirs
    if (includeWorkspaces) {
      const wsOssPrefix = this.ossPrefix ? `${this.ossPrefix}/workspaces/` : 'workspaces/';

      // 2a. Pull ALL workspaces from OSS first (ensures even cold/unloaded workspaces are 100% exported!)
      if (includeOssObjects) {
        try {
          const listed = await this.oss.listObjects(wsOssPrefix);
          for (const obj of listed) {
            const relAfterWs = obj.key.startsWith(wsOssPrefix)
              ? obj.key.slice(wsOssPrefix.length)
              : null;
            if (!relAfterWs || relAfterWs.endsWith('/')) continue;
            const slashIdx = relAfterWs.indexOf('/');
            if (slashIdx <= 0) continue;
            const wsId = relAfterWs.slice(0, slashIdx);
            const innerRel = relAfterWs.slice(slashIdx + 1);
            if (!includeRevisions && innerRel.includes('/revisions/')) continue;
            if (!includeGitBundles && innerRel.startsWith('git/')) continue;
            if (!includeAssets && innerRel.startsWith('assets/')) continue;

            const fetched = await this.oss.getObject(obj.key);
            if (!fetched) continue;
            workspaceIds.add(wsId);
            addFile(`workspaces/${wsId}/${innerRel}`, new Uint8Array(fetched.body));
          }
        } catch (err) {
          console.warn('[backup] Failed listing OSS workspaces during full export:', err);
        }
      }

      // 2b. Overlay local WAL cache (`${dataDir}/cache/${ossPrefix}/workspaces/` and legacy `${dataDir}/workspaces/`)
      // so any unsynced/newer local WAL edits override older OSS copies cleanly!
      const candidateWsRoots = [
        path.join(this.dataDir, 'cache', ...(this.ossPrefix ? this.ossPrefix.split('/') : []), 'workspaces'),
        path.join(this.dataDir, 'workspaces'),
      ];

      const walkWorkspace = async (dirPath: string, relBase: string, wsId: string) => {
        let entries;
        try {
          entries = await fs.readdir(dirPath, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          if (entry.name.endsWith('.tmp') || entry.name === '.DS_Store') continue;
          if (entry.name === 'export-jobs' || entry.name === '.git') continue;
          if (!includeRevisions && entry.name === 'revisions') continue;
          if (!includeGitBundles && entry.name === 'git') continue;
          if (!includeAssets && entry.name === 'assets') continue;

          const full = path.join(dirPath, entry.name);
          const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            await walkWorkspace(full, rel, wsId);
          } else if (entry.isFile()) {
            const buf = await fs.readFile(full);
            addFile(`workspaces/${wsId}/${rel}`, new Uint8Array(buf));
          }
        }
      };

      for (const rootDir of candidateWsRoots) {
        try {
          const wsEntries = await fs.readdir(rootDir, { withFileTypes: true });
          for (const wsEntry of wsEntries) {
            if (!wsEntry.isDirectory()) continue;
            workspaceIds.add(wsEntry.name);
            await walkWorkspace(path.join(rootDir, wsEntry.name), '', wsEntry.name);
          }
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
            throw err;
          }
        }
      }
    }

    let documentCount = 0;
    let revisionCount = 0;
    let assetCount = 0;
    let gitBundleCount = 0;
    for (const key of Object.keys(files)) {
      if (/^workspaces\/[^/]+\/docs\/[^/]+\/current\.md$/.test(key)) documentCount += 1;
      else if (/^workspaces\/[^/]+\/docs\/[^/]+\/revisions\/.+\.md$/.test(key)) revisionCount += 1;
      else if (/^workspaces\/[^/]+\/assets\/.+/.test(key)) assetCount += 1;
      else if (/^workspaces\/[^/]+\/git\/repo\.bundle$/.test(key)) gitBundleCount += 1;
    }

    return {
      files,
      fileChecksums,
      userCount,
      workspaceCount: workspaceIds.size,
      documentCount,
      revisionCount,
      assetCount,
      gitBundleCount,
      totalUncompressedBytes,
    };
  }

  /**
   * Executes a server backup immediately, packages `_auth/` (+ optional workspace WAL)
   * into a SHA-256 verified ZIP snapshot, uploads to OSS, and enforces retention pruning.
   */
  async runBackup(
    trigger: 'scheduled' | 'manual',
    triggeredBy?: string
  ): Promise<BackupRecord> {
    if (this.running) {
      throw new Error('A backup is already running');
    }

    this.running = true;
    const startedAt = this.nowFn();
    const stamp = formatBackupStamp(startedAt, this.config.timezoneOffsetMinutes);
    const shortRand = crypto.randomBytes(3).toString('hex');
    const id = `backup-${stamp}-${shortRand}`;
    const filename = `typomark-${id}.zip`;
    const ossKey = this.snapshotOssKey(id);

    try {
      const collected = await this.collectBackupFiles();

      const manifest = {
        format: 'typomark-server-backup-v1',
        id,
        createdAt: startedAt,
        trigger,
        triggeredBy: triggeredBy ?? (trigger === 'scheduled' ? 'scheduler' : 'admin'),
        includeWorkspaces: this.config.includeWorkspaces,
        userCount: collected.userCount,
        workspaceCount: collected.workspaceCount,
        fileCount: Object.keys(collected.files).length,
        totalUncompressedBytes: collected.totalUncompressedBytes,
        checksums: collected.fileChecksums,
      };

      const zipEntries: Record<string, Uint8Array> = {
        'manifest.json': new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
        ...collected.files,
      };

      const zipped = zipSync(zipEntries, { level: 6 });
      const zipBuffer = Buffer.from(zipped);
      const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');

      // Save local mirror first (zero-data-loss)
      await writeFileAtomic(this.snapshotLocalPath(id), zipBuffer);

      // Upload to OSS with Content-MD5 integrity verification
      await this.oss.putObject(ossKey, zipBuffer, 'application/zip');

      const completedAt = this.nowFn();
      const record: BackupRecord = {
        id,
        createdAt: startedAt,
        completedAt,
        trigger,
        triggeredBy,
        status: 'completed',
        ossKey,
        filename,
        sizeBytes: zipBuffer.byteLength,
        sha256,
        fileCount: Object.keys(zipEntries).length,
        userCount: collected.userCount,
        workspaceCount: collected.workspaceCount,
        includeWorkspaces: this.config.includeWorkspaces,
        uploadedToOss: true,
      };

      this.backups.unshift(record);
      this.lastError = null;
      await this.enforceRetention();
      await this.persistIndex();
      return record;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.lastError = message;
      const failedRecord: BackupRecord = {
        id,
        createdAt: startedAt,
        completedAt: this.nowFn(),
        trigger,
        triggeredBy,
        status: 'failed',
        ossKey,
        filename,
        sizeBytes: 0,
        sha256: '',
        fileCount: 0,
        userCount: 0,
        workspaceCount: 0,
        includeWorkspaces: this.config.includeWorkspaces,
        uploadedToOss: false,
        error: message,
      };
      this.backups.unshift(failedRecord);
      await this.persistIndex();
      throw err;
    } finally {
      this.running = false;
      this.recomputeNextRun();
    }
  }

  private async enforceRetention(): Promise<void> {
    const keepCount = Math.max(1, this.config.retentionCount);
    const completed = this.backups.filter((b) => b.status === 'completed');
    if (completed.length <= keepCount) return;

    const toRemoveIds = new Set(completed.slice(keepCount).map((b) => b.id));
    const removed = this.backups.filter((b) => toRemoveIds.has(b.id));
    this.backups = this.backups.filter((b) => !toRemoveIds.has(b.id));

    for (const item of removed) {
      await fs.rm(this.snapshotLocalPath(item.id), { force: true }).catch(() => {});
      await this.oss.deleteObject(item.ossKey).catch(() => {});
    }
  }

  async getBackupArchive(
    id: string
  ): Promise<{ record: BackupRecord; data: Buffer } | null> {
    if (!BACKUP_ID_RE.test(id)) return null;
    const record = this.backups.find((b) => b.id === id && b.status === 'completed');
    if (!record) return null;

    // Try local cache first
    try {
      const localBuf = await fs.readFile(this.snapshotLocalPath(id));
      return { record, data: localBuf };
    } catch {
      // Fall back to OSS
    }

    const remote = await this.oss.getObject(record.ossKey);
    if (!remote) return null;
    const remoteBuf = Buffer.from(remote.body);
    await writeFileAtomic(this.snapshotLocalPath(id), remoteBuf).catch(() => {});
    return { record, data: remoteBuf };
  }

  async deleteBackup(id: string): Promise<boolean> {
    if (!BACKUP_ID_RE.test(id)) return false;
    const idx = this.backups.findIndex((b) => b.id === id);
    if (idx === -1) return false;
    const [removed] = this.backups.splice(idx, 1);

    await fs.rm(this.snapshotLocalPath(removed.id), { force: true }).catch(() => {});
    await this.oss.deleteObject(removed.ossKey).catch(() => {});
    await this.persistIndex();
    return true;
  }

  /**
   * Exports a COMPLETE portable system backup archive (.zip) containing ALL users,
   * auth configs, API/MCP tokens, backup schedule config, and ALL OSS + local WAL
   * workspaces (documents, optional immutable revisions, assets, and per-user Git bundles).
   */
  async exportFullSystemArchive(
    options: FullSystemExportOptions = {}
  ): Promise<FullSystemExportResult> {
    const includeRevisions = options.includeRevisions !== false;
    const includeGitBundles = options.includeGitBundles !== false;
    const includeAssets = options.includeAssets !== false;

    const startedAt = this.nowFn();
    const stamp = formatBackupStamp(startedAt, this.config.timezoneOffsetMinutes);
    const shortRand = crypto.randomBytes(3).toString('hex');
    const id = `full-system-${stamp}-${shortRand}`;
    const filename = `typomark-${id}.zip`;

    const collected = await this.collectBackupFiles({
      includeWorkspaces: true,
      includeOssObjects: true,
      includeRevisions,
      includeGitBundles,
      includeAssets,
      includeBackupConfig: true,
    });

    const manifest: SystemBackupManifest = {
      format: 'typomark-full-system-backup-v2',
      id,
      createdAt: startedAt,
      trigger: 'full-export',
      triggeredBy: options.triggeredBy ?? 'admin',
      includeWorkspaces: true,
      includeRevisions,
      includeGitBundles,
      includeAssets,
      userCount: collected.userCount,
      workspaceCount: collected.workspaceCount,
      documentCount: collected.documentCount,
      revisionCount: collected.revisionCount,
      assetCount: collected.assetCount,
      gitBundleCount: collected.gitBundleCount,
      fileCount: Object.keys(collected.files).length,
      totalUncompressedBytes: collected.totalUncompressedBytes,
      checksums: collected.fileChecksums,
    };

    const zipEntries: Record<string, Uint8Array> = {
      'manifest.json': new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
      ...collected.files,
    };

    const zipBuffer = Buffer.from(zipSync(zipEntries, { level: 6 }));
    const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');

    let savedBackup: BackupRecord | undefined;
    if (options.saveToOss) {
      const ossKey = this.snapshotOssKey(id);
      await writeFileAtomic(this.snapshotLocalPath(id), zipBuffer);
      await this.oss.putObject(ossKey, zipBuffer, 'application/zip');
      savedBackup = {
        id,
        createdAt: startedAt,
        completedAt: this.nowFn(),
        trigger: 'manual',
        triggeredBy: options.triggeredBy ?? 'admin',
        status: 'completed',
        ossKey,
        filename,
        sizeBytes: zipBuffer.byteLength,
        sha256,
        fileCount: Object.keys(zipEntries).length,
        userCount: collected.userCount,
        workspaceCount: collected.workspaceCount,
        includeWorkspaces: true,
        uploadedToOss: true,
      };
      this.backups.unshift(savedBackup);
      await this.enforceRetention();
      await this.persistIndex();
    }

    return {
      id,
      filename,
      data: zipBuffer,
      sha256,
      manifest,
      savedBackup,
    };
  }

  private assertSafeArchivePath(entryPath: string): string {
    const normalized = entryPath.replace(/\\/g, '/').replace(/^\.\//, '');
    if (
      !normalized ||
      normalized.startsWith('/') ||
      normalized.includes('\0') ||
      normalized.split('/').some((seg) => seg === '..' || seg === '.')
    ) {
      throw new BackupValidationError(`Unsafe archive entry path: ${entryPath}`);
    }
    return normalized;
  }

  private contentTypeForWorkspaceFile(relPath: string): string {
    const lower = relPath.toLowerCase();
    if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
    if (lower.endsWith('.md')) return 'text/markdown; charset=utf-8';
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.svg')) return 'image/svg+xml';
    if (lower.endsWith('.pdf')) return 'application/pdf';
    return 'application/octet-stream';
  }

  /**
   * Restores or merges an entire TypoMark system backup archive (.zip) into both
   * local server disk AND Aliyun OSS, then hot-reloads Auth, Storage & Git in memory.
   * Validates manifest + every file's SHA-256 checksum BEFORE touching any live data,
   * and creates an automatic pre-restore OSS safety backup by default.
   */
  async importFullSystemArchive(
    zipBytes: Uint8Array,
    options: SystemImportOptions = {}
  ): Promise<SystemImportResult> {
    if (this.running) {
      throw new BackupValidationError('Another backup or restore operation is already in progress', 409);
    }
    if (!zipBytes || zipBytes.byteLength === 0) {
      throw new BackupValidationError('Backup ZIP payload is empty');
    }
    if (zipBytes.byteLength > MAX_SYSTEM_IMPORT_ZIP_BYTES) {
      throw new BackupValidationError(
        `Backup ZIP exceeds maximum size of ${Math.round(MAX_SYSTEM_IMPORT_ZIP_BYTES / (1024 * 1024))} MB`,
        413
      );
    }

    let rawEntries: Record<string, Uint8Array>;
    try {
      rawEntries = unzipSync(zipBytes);
    } catch {
      throw new BackupValidationError('Invalid or corrupted ZIP archive');
    }

    // 1. Validate paths, total uncompressed bytes, manifest, and per-file SHA-256 checksums
    const entries = new Map<string, Uint8Array>();
    let totalUncompressed = 0;
    for (const [rawKey, bytes] of Object.entries(rawEntries)) {
      if (rawKey.endsWith('/')) continue;
      const safePath = this.assertSafeArchivePath(rawKey);
      totalUncompressed += bytes.byteLength;
      if (totalUncompressed > MAX_SYSTEM_IMPORT_UNZIPPED_BYTES) {
        throw new BackupValidationError('Uncompressed backup size exceeds safety limit (500 MB)', 413);
      }
      entries.set(safePath, bytes);
    }

    const manifestBytes = entries.get('manifest.json');
    if (!manifestBytes) {
      throw new BackupValidationError('Archive is missing required manifest.json');
    }

    let manifest: SystemBackupManifest;
    try {
      manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as SystemBackupManifest;
    } catch {
      throw new BackupValidationError('Archive manifest.json is not valid JSON');
    }

    if (
      !manifest ||
      typeof manifest.format !== 'string' ||
      !manifest.format.startsWith('typomark-')
    ) {
      throw new BackupValidationError('Unsupported backup archive format');
    }

    if (manifest.checksums && typeof manifest.checksums === 'object') {
      for (const [filePath, expectedSha] of Object.entries(manifest.checksums)) {
        const safePath = this.assertSafeArchivePath(filePath);
        const fileData = entries.get(safePath);
        if (!fileData) {
          throw new BackupValidationError(`Backup archive is missing declared file: ${safePath}`);
        }
        const actualSha = crypto.createHash('sha256').update(fileData).digest('hex');
        if (actualSha !== expectedSha) {
          throw new BackupValidationError(
            `Checksum mismatch for ${safePath} (archive may be corrupted)`
          );
        }
      }
    }

    const mode: SystemImportMode = options.mode === 'merge' ? 'merge' : 'replace';
    const createSafetyBackup = options.createSafetyBackup !== false;
    let safetyBackupId: string | null = null;

    // 2. Automatic pre-restore safety backup in OSS before mutating anything!
    if (createSafetyBackup) {
      try {
        const safety = await this.exportFullSystemArchive({
          includeRevisions: true,
          includeGitBundles: true,
          includeAssets: true,
          saveToOss: true,
          triggeredBy: `pre-restore:${options.triggeredBy ?? 'admin'}`,
        });
        safetyBackupId = safety.id;
      } catch (err) {
        console.warn('[backup] Pre-restore safety backup failed (continuing):', err);
      }
    }

    this.running = true;
    try {
      const authDir = path.join(this.dataDir, '_auth');
      await fs.mkdir(authDir, { recursive: true });

      const wsCacheRoot = path.join(
        this.dataDir,
        'cache',
        ...(this.ossPrefix ? this.ossPrefix.split('/') : []),
        'workspaces'
      );
      await fs.mkdir(wsCacheRoot, { recursive: true });

      let authFilesRestored = 0;
      let usersRestored = 0;
      let documentsRestored = 0;
      let revisionsRestored = 0;
      let assetsRestored = 0;
      let gitBundlesRestored = 0;
      let totalFilesRestored = 0;
      const restoredWorkspaces = new Set<string>();

      const authOssBase = this.ossPrefix ? `${this.ossPrefix}/_auth` : '_auth';
      const wsOssBase = this.ossPrefix ? `${this.ossPrefix}/workspaces` : 'workspaces';

      // 3. Restore Auth files (`auth/*`)
      for (const [entryPath, data] of entries.entries()) {
        if (!entryPath.startsWith('auth/')) continue;
        const filename = entryPath.slice('auth/'.length);
        if (!filename || filename.includes('/')) continue;

        const localTarget = path.join(authDir, filename);

        if (mode === 'merge' && filename === 'users.json') {
          const incoming = JSON.parse(new TextDecoder().decode(data)) as {
            updatedAt?: number;
            users?: Array<{ id: string; username: string }>;
          };
          const existing = await readJsonFileIfExists<{
            updatedAt?: number;
            users?: Array<{ id: string; username: string }>;
          }>(localTarget);
          const mergedUsers = Array.isArray(existing?.users) ? [...existing.users] : [];
          const seenIds = new Set(mergedUsers.map((u) => u.id));
          const seenNames = new Set(mergedUsers.map((u) => u.username.toLowerCase()));
          for (const u of incoming.users ?? []) {
            if (!seenIds.has(u.id) && !seenNames.has(u.username.toLowerCase())) {
              mergedUsers.push(u);
              seenIds.add(u.id);
              seenNames.add(u.username.toLowerCase());
            }
          }
          usersRestored = mergedUsers.length;
          const mergedPayload = JSON.stringify(
            { updatedAt: this.nowFn(), users: mergedUsers },
            null,
            2
          );
          await writeFileAtomic(localTarget, mergedPayload);
          await this.oss.putObject(
            `${authOssBase}/users.json`,
            mergedPayload,
            'application/json; charset=utf-8'
          );
          authFilesRestored += 1;
          totalFilesRestored += 1;
          continue;
        }

        if (mode === 'merge' && filename === 'tokens.json') {
          const incoming = JSON.parse(new TextDecoder().decode(data)) as {
            updatedAt?: number;
            tokens?: Array<{ id: string }>;
          };
          const existing = await readJsonFileIfExists<{
            updatedAt?: number;
            tokens?: Array<{ id: string }>;
          }>(localTarget);
          const mergedTokens = Array.isArray(existing?.tokens) ? [...existing.tokens] : [];
          const seenIds = new Set(mergedTokens.map((t) => t.id));
          for (const t of incoming.tokens ?? []) {
            if (!seenIds.has(t.id)) {
              mergedTokens.push(t);
              seenIds.add(t.id);
            }
          }
          const mergedPayload = JSON.stringify(
            { updatedAt: this.nowFn(), tokens: mergedTokens },
            null,
            2
          );
          await writeFileAtomic(localTarget, mergedPayload);
          await this.oss.putObject(
            `${authOssBase}/tokens.json`,
            mergedPayload,
            'application/json; charset=utf-8'
          );
          authFilesRestored += 1;
          totalFilesRestored += 1;
          continue;
        }

        // In merge mode, preserve existing session.secret so active sessions stay logged in
        if (mode === 'merge' && filename === 'session.secret') {
          try {
            await fs.access(localTarget);
            continue;
          } catch {
            // Write if missing
          }
        }

        await writeFileAtomic(localTarget, data);
        if (filename === 'users.json') {
          try {
            const parsed = JSON.parse(new TextDecoder().decode(data)) as { users?: unknown[] };
            if (Array.isArray(parsed.users)) usersRestored = parsed.users.length;
          } catch {
            // Ignore
          }
        }
        if (filename === 'users.json' || filename === 'config.json' || filename === 'tokens.json') {
          await this.oss.putObject(
            `${authOssBase}/${filename}`,
            Buffer.from(data),
            'application/json; charset=utf-8'
          );
        }
        authFilesRestored += 1;
        totalFilesRestored += 1;
      }

      // 4. Restore backup-config.json (in replace mode)
      const backupCfgBytes = entries.get('backup-config.json');
      if (mode === 'replace' && backupCfgBytes) {
        try {
          const parsedCfg = JSON.parse(
            new TextDecoder().decode(backupCfgBytes)
          ) as Partial<BackupConfig>;
          this.config = sanitizeBackupConfig(parsedCfg, this.config);
          await this.persistConfig();
          totalFilesRestored += 1;
        } catch {
          // Keep current backup config if malformed
        }
      }

      // 5. Restore all Workspaces (`workspaces/<wsId>/...`) to local WAL cache AND OSS
      if (mode === 'replace') {
        await fs.rm(wsCacheRoot, { recursive: true, force: true }).catch(() => {});
        await fs.mkdir(wsCacheRoot, { recursive: true });
      }

      for (const [entryPath, data] of entries.entries()) {
        if (!entryPath.startsWith('workspaces/')) continue;
        const rest = entryPath.slice('workspaces/'.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx <= 0) continue;
        const wsId = rest.slice(0, slashIdx);
        const innerRel = rest.slice(slashIdx + 1);
        if (!innerRel) continue;

        restoredWorkspaces.add(wsId);
        const localTarget = path.join(wsCacheRoot, wsId, ...innerRel.split('/'));
        const ossKey = `${wsOssBase}/${wsId}/${innerRel}`;

        if (mode === 'merge' && innerRel === 'index.json') {
          const incoming = JSON.parse(new TextDecoder().decode(data)) as {
            workspaceId?: string;
            updatedAt?: number;
            docs?: Record<string, Record<string, unknown>>;
            folders?: string[];
          };
          const existing = await readJsonFileIfExists<{
            workspaceId?: string;
            updatedAt?: number;
            docs?: Record<string, Record<string, unknown>>;
            folders?: string[];
          }>(localTarget);
          const mergedDocs: Record<string, Record<string, unknown>> =
            existing?.docs && typeof existing.docs === 'object' && !Array.isArray(existing.docs)
              ? { ...existing.docs }
              : {};
          if (incoming.docs && typeof incoming.docs === 'object' && !Array.isArray(incoming.docs)) {
            for (const [docId, meta] of Object.entries(incoming.docs)) {
              if (!(docId in mergedDocs) && meta && typeof meta === 'object') {
                mergedDocs[docId] = meta;
              }
            }
          }
          const folderSet = new Set<string>([
            ...(Array.isArray(existing?.folders) ? existing.folders : []),
            ...(Array.isArray(incoming.folders) ? incoming.folders : []),
          ]);
          const mergedManifest = JSON.stringify(
            {
              workspaceId: wsId,
              updatedAt: this.nowFn(),
              folders: Array.from(folderSet).sort(),
              docs: mergedDocs,
            },
            null,
            2
          );
          await writeFileAtomic(localTarget, mergedManifest);
          await this.oss.putObject(ossKey, mergedManifest, 'application/json; charset=utf-8');
          totalFilesRestored += 1;
          continue;
        }

        // In merge mode, do not overwrite an existing local file
        if (mode === 'merge') {
          try {
            await fs.access(localTarget);
            continue;
          } catch {
            // Proceed to restore missing file
          }
        }

        await writeFileAtomic(localTarget, data);
        await this.oss.putObject(
          ossKey,
          Buffer.from(data),
          this.contentTypeForWorkspaceFile(innerRel)
        );

        if (/^docs\/[^/]+\/current\.md$/.test(innerRel)) documentsRestored += 1;
        else if (/^docs\/[^/]+\/revisions\/.+\.md$/.test(innerRel)) revisionsRestored += 1;
        else if (innerRel.startsWith('assets/')) assetsRestored += 1;
        else if (innerRel === 'git/repo.bundle') gitBundlesRestored += 1;
        totalFilesRestored += 1;
      }

      // 6. Hot-reload in-memory AuthManager, DurableStorageEngine & GitWorkspaceHistory!
      if (this.onAfterRestore) {
        await this.onAfterRestore(Array.from(restoredWorkspaces), mode);
      }

      return {
        ok: true,
        mode,
        sourceBackupId: manifest.id,
        sourceFormat: manifest.format,
        safetyBackupId,
        restored: {
          authFiles: authFilesRestored,
          users: usersRestored,
          workspaces: restoredWorkspaces.size,
          documents: documentsRestored,
          revisions: revisionsRestored,
          assets: assetsRestored,
          gitBundles: gitBundlesRestored,
          totalFiles: totalFilesRestored,
        },
      };
    } finally {
      this.running = false;
      this.recomputeNextRun();
    }
  }

  /**
   * Restores the system directly from an existing OSS backup snapshot ID.
   */
  async restoreFromBackupId(
    id: string,
    options: SystemImportOptions = {}
  ): Promise<SystemImportResult> {
    const archive = await this.getBackupArchive(id);
    if (!archive) {
      throw new BackupValidationError('Backup snapshot not found', 404);
    }
    return this.importFullSystemArchive(new Uint8Array(archive.data), options);
  }
}
