import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OssClient } from './ossClient.ts';
import type { PublicShareInfo, ShareLinkRecord } from './types.ts';

export interface ShareManagerOptions {
  oss: OssClient;
  dataDir: string;
  ossPrefix: string;
  disableRateLimit?: boolean;
}

export interface UpsertShareInput {
  workspaceId: string;
  docId: string;
  ownerUserId: string;
  authorName: string;
  expiresInDays?: number | null;
  /** undefined = keep existing passcode; '' or null = clear passcode; non-empty = set new passcode */
  passcode?: string | null;
  allowDownload?: boolean;
  regenerateToken?: boolean;
}

interface ShareStoreFile {
  version: 1;
  updatedAt: number;
  shares: ShareLinkRecord[];
}

const PASSCODE_SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 32 };
const MAX_PASSCODE_ATTEMPTS = 15;
const PASSCODE_WINDOW_MS = 10 * 60 * 1000;
const NOTES_COMMENT_RE = /\n*<!--\s*typomark:notes\s+[\s\S]*?-->\s*$/i;

function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .scryptSync(passcode, salt, PASSCODE_SCRYPT_PARAMS.keylen, {
      N: PASSCODE_SCRYPT_PARAMS.N,
      r: PASSCODE_SCRYPT_PARAMS.r,
      p: PASSCODE_SCRYPT_PARAMS.p,
    })
    .toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPasscodeHash(passcode: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(
      passcode,
      salt,
      PASSCODE_SCRYPT_PARAMS.keylen,
      {
        N: PASSCODE_SCRYPT_PARAMS.N,
        r: PASSCODE_SCRYPT_PARAMS.r,
        p: PASSCODE_SCRYPT_PARAMS.p,
      }
    );
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function generateShareToken(): string {
  return crypto.randomBytes(12).toString('base64url');
}

export function toPublicShareInfo(record: ShareLinkRecord): PublicShareInfo {
  return {
    token: record.token,
    docId: record.docId,
    authorName: record.authorName,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
    hasPasscode: Boolean(record.passcodeHash),
    allowDownload: record.allowDownload,
    viewCount: record.viewCount,
  };
}

/**
 * Strips private margin notes (`<!-- typomark:notes ... -->`) and rewrites legacy
 * workspace-scoped `/api/v1/assets/<file>` links to the share-scoped public asset route.
 */
export function sanitizeSharedMarkdown(rawMarkdown: string, shareToken: string): string {
  const withoutNotes = rawMarkdown.replace(NOTES_COMMENT_RE, '').trimEnd();
  return withoutNotes.replace(
    /\/api\/v1\/assets\/([A-Za-z0-9._-]+)/g,
    `/api/v1/public/shares/${encodeURIComponent(shareToken)}/assets/$1`
  );
}

/**
 * Checks whether `filename` is actually referenced as a workspace asset inside `rawMarkdown`.
 * Prevents an anonymous share token from reading arbitrary assets in the author's workspace.
 */
export function isAssetReferencedInMarkdown(rawMarkdown: string, filename: string): boolean {
  if (!filename || filename.includes('/') || filename.includes('..')) return false;
  return rawMarkdown.includes(`/api/v1/assets/${filename}`);
}

export class ShareManager {
  private readonly oss: OssClient;
  private readonly localPath: string;
  private readonly ossKey: string;
  private readonly disableRateLimit: boolean;
  private sharesByToken = new Map<string, ShareLinkRecord>();
  private passcodeRateMap = new Map<string, { count: number; resetAt: number }>();

  constructor(options: ShareManagerOptions) {
    this.oss = options.oss;
    this.localPath = path.join(options.dataDir, '_shares', 'shares.json');
    this.ossKey = `${options.ossPrefix.replace(/^\/+|\/+$/g, '')}/_shares/shares.json`;
    this.disableRateLimit = Boolean(options.disableRateLimit);
  }

  async init(): Promise<void> {
    fs.mkdirSync(path.dirname(this.localPath), { recursive: true });
    let loaded: ShareStoreFile | null = null;

    if (fs.existsSync(this.localPath)) {
      try {
        loaded = JSON.parse(fs.readFileSync(this.localPath, 'utf8')) as ShareStoreFile;
      } catch {
        loaded = null;
      }
    }

    if (this.oss.isCloudEnabled) {
      try {
        const remote = await this.oss.getObject(this.ossKey);
        if (remote) {
          const remoteParsed = JSON.parse(remote.text) as ShareStoreFile;
          if (!loaded || (remoteParsed.updatedAt ?? 0) > (loaded.updatedAt ?? 0)) {
            loaded = remoteParsed;
            this.writeLocal(loaded);
          }
        }
      } catch {
        // Ignore transient OSS read errors on boot
      }
    }

    if (loaded && Array.isArray(loaded.shares)) {
      for (const rec of loaded.shares) {
        if (rec && typeof rec.token === 'string' && rec.token) {
          this.sharesByToken.set(rec.token, rec);
        }
      }
    }
  }

  private writeLocal(payload: ShareStoreFile): void {
    fs.mkdirSync(path.dirname(this.localPath), { recursive: true });
    const tmp = `${this.localPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, this.localPath);
  }

  private async persist(): Promise<void> {
    const payload: ShareStoreFile = {
      version: 1,
      updatedAt: Date.now(),
      shares: Array.from(this.sharesByToken.values()),
    };
    this.writeLocal(payload);
    if (this.oss.isCloudEnabled) {
      try {
        await this.oss.putObject(
          this.ossKey,
          JSON.stringify(payload, null, 2),
          'application/json; charset=utf-8'
        );
      } catch {
        // Local file already durable; next write retries OSS
      }
    }
  }

  private findActiveRecordForDoc(workspaceId: string, docId: string): ShareLinkRecord | null {
    for (const rec of this.sharesByToken.values()) {
      if (rec.workspaceId === workspaceId && rec.docId === docId && !rec.revokedAt) {
        return rec;
      }
    }
    return null;
  }

  getShareForDoc(workspaceId: string, docId: string): PublicShareInfo | null {
    const rec = this.findActiveRecordForDoc(workspaceId, docId);
    return rec ? toPublicShareInfo(rec) : null;
  }

  listShares(workspaceId: string): PublicShareInfo[] {
    return Array.from(this.sharesByToken.values())
      .filter((r) => r.workspaceId === workspaceId && !r.revokedAt)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(toPublicShareInfo);
  }

  async upsertShare(input: UpsertShareInput): Promise<PublicShareInfo> {
    const now = Date.now();
    const existing = this.findActiveRecordForDoc(input.workspaceId, input.docId);

    const computeExpiresAt = (): number | null => {
      if (input.expiresInDays === undefined) {
        return existing ? existing.expiresAt : null;
      }
      if (input.expiresInDays === null || input.expiresInDays <= 0) {
        return null;
      }
      const clampedDays = Math.min(3650, Math.max(1, Math.round(input.expiresInDays)));
      return now + clampedDays * 24 * 60 * 60 * 1000;
    };

    const computePasscodeHash = (): string | null => {
      if (input.passcode === undefined) {
        return existing ? existing.passcodeHash : null;
      }
      if (input.passcode === null || input.passcode.trim() === '') {
        return null;
      }
      return hashPasscode(input.passcode.trim().slice(0, 64));
    };

    let token = existing?.token ?? generateShareToken();
    if (existing && input.regenerateToken) {
      this.sharesByToken.delete(existing.token);
      token = generateShareToken();
    }

    const next: ShareLinkRecord = {
      token,
      workspaceId: input.workspaceId,
      docId: input.docId,
      ownerUserId: input.ownerUserId,
      authorName: input.authorName.trim() || 'OhMyMarkdown Author',
      createdAt: existing && !input.regenerateToken ? existing.createdAt : now,
      updatedAt: now,
      expiresAt: computeExpiresAt(),
      passcodeHash: computePasscodeHash(),
      allowDownload:
        input.allowDownload !== undefined
          ? Boolean(input.allowDownload)
          : existing
            ? existing.allowDownload
            : true,
      viewCount: existing && !input.regenerateToken ? existing.viewCount : 0,
      revokedAt: null,
    };

    this.sharesByToken.set(token, next);
    await this.persist();
    return toPublicShareInfo(next);
  }

  async revokeShare(workspaceId: string, docId: string): Promise<boolean> {
    const existing = this.findActiveRecordForDoc(workspaceId, docId);
    if (!existing) return false;
    existing.revokedAt = Date.now();
    existing.updatedAt = existing.revokedAt;
    this.sharesByToken.delete(existing.token);
    await this.persist();
    return true;
  }

  getActiveRecordByToken(
    token: string
  ): { status: 'ok'; record: ShareLinkRecord } | { status: 'not_found' } | { status: 'expired' } {
    const rec = this.sharesByToken.get(token);
    if (!rec || rec.revokedAt) return { status: 'not_found' };
    if (rec.expiresAt !== null && rec.expiresAt <= Date.now()) {
      return { status: 'expired' };
    }
    return { status: 'ok', record: rec };
  }

  verifyPasscode(
    record: ShareLinkRecord,
    passcode: string | null | undefined,
    clientIp: string
  ): { ok: true } | { ok: false; rateLimited?: boolean } {
    if (!record.passcodeHash) return { ok: true };
    if (!passcode || !passcode.trim()) return { ok: false };

    if (!this.disableRateLimit) {
      const now = Date.now();
      const key = `${record.token}:${clientIp}`;
      const bucket = this.passcodeRateMap.get(key);
      if (bucket && bucket.resetAt > now && bucket.count >= MAX_PASSCODE_ATTEMPTS) {
        return { ok: false, rateLimited: true };
      }
      if (!verifyPasscodeHash(passcode.trim(), record.passcodeHash)) {
        const nextCount = bucket && bucket.resetAt > now ? bucket.count + 1 : 1;
        this.passcodeRateMap.set(key, {
          count: nextCount,
          resetAt: bucket && bucket.resetAt > now ? bucket.resetAt : now + PASSCODE_WINDOW_MS,
        });
        return { ok: false };
      }
      this.passcodeRateMap.delete(key);
      return { ok: true };
    }

    return verifyPasscodeHash(passcode.trim(), record.passcodeHash)
      ? { ok: true }
      : { ok: false };
  }

  async incrementViewCount(token: string): Promise<number> {
    const rec = this.sharesByToken.get(token);
    if (!rec) return 0;
    rec.viewCount += 1;
    // Persist asynchronously so reads stay blazingly fast
    void this.persist();
    return rec.viewCount;
  }
}
