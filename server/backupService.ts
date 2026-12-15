import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { zipSync } from 'fflate';
import type { OssClient } from './ossClient.ts';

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

  private async collectBackupFiles(): Promise<{
    files: Record<string, Uint8Array>;
    fileChecksums: Record<string, string>;
    userCount: number;
    workspaceCount: number;
    totalUncompressedBytes: number;
  }> {
    const files: Record<string, Uint8Array> = {};
    const fileChecksums: Record<string, string> = {};
    let userCount = 0;
    let totalUncompressedBytes = 0;
    const workspaceIds = new Set<string>();

    const addFile = (archivePath: string, data: Uint8Array) => {
      files[archivePath] = data;
      fileChecksums[archivePath] = crypto.createHash('sha256').update(data).digest('hex');
      totalUncompressedBytes += data.byteLength;
    };

    // 1. Collect ALL server-side auth & user data (`_auth/`)
    const authDir = path.join(this.dataDir, '_auth');
    try {
      const authEntries = await fs.readdir(authDir, { withFileTypes: true });
      for (const entry of authEntries) {
        if (!entry.isFile()) continue;
        if (entry.name.endsWith('.tmp')) continue;
        const fullPath = path.join(authDir, entry.name);
        const buf = await fs.readFile(fullPath);
        addFile(`auth/${entry.name}`, new Uint8Array(buf));
        if (entry.name === 'users.json') {
          try {
            const parsed = JSON.parse(buf.toString('utf8')) as { users?: unknown[] };
            if (Array.isArray(parsed.users)) {
              userCount = parsed.users.length;
            }
          } catch {
            // Ignore malformed users.json
          }
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw err;
      }
    }

    // Also include pending-oss-sync.json at dataDir root if present
    const pendingSyncPath = path.join(this.dataDir, 'pending-oss-sync.json');
    try {
      const pendingBuf = await fs.readFile(pendingSyncPath);
      addFile('wal/pending-oss-sync.json', new Uint8Array(pendingBuf));
    } catch {
      // Optional file
    }

    // 2. Optionally collect workspace WAL indexes, folders, & active docs (`workspaces/`)
    if (this.config.includeWorkspaces) {
      const workspacesDir = path.join(this.dataDir, 'workspaces');
      const walkWorkspace = async (dirPath: string, relBase: string, wsId: string) => {
        let entries;
        try {
          entries = await fs.readdir(dirPath, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          if (entry.name.endsWith('.tmp') || entry.name === '.DS_Store') continue;
          // Skip transient export jobs & heavy git internals (git bundles sync separately to OSS)
          if (entry.name === 'export-jobs' || entry.name === '.git' || entry.name === 'revisions') {
            continue;
          }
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

      try {
        const wsEntries = await fs.readdir(workspacesDir, { withFileTypes: true });
        for (const wsEntry of wsEntries) {
          if (!wsEntry.isDirectory()) continue;
          workspaceIds.add(wsEntry.name);
          await walkWorkspace(path.join(workspacesDir, wsEntry.name), '', wsEntry.name);
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
          throw err;
        }
      }
    }

    return {
      files,
      fileChecksums,
      userCount,
      workspaceCount: workspaceIds.size,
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
}
