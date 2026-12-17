import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { OssClient } from './ossClient.ts';
import type {
  ApiTokenScope,
  AuthConfig,
  PublicApiToken,
  PublicUser,
  StoredApiToken,
  StoredUser,
  UserRole,
} from './types.ts';

export type {
  ApiTokenScope,
  AuthConfig,
  PublicApiToken,
  PublicUser,
  StoredApiToken,
  StoredUser,
  UserRole,
};

export interface AuthContext {
  user: StoredUser;
  scopes: ApiTokenScope[];
  authMethod: 'cookie' | 'bearer';
  tokenId?: string;
}

const VALID_SCOPES = new Set<ApiTokenScope>(['read', 'write', 'export']);

export function normalizeApiScopes(raw: unknown): ApiTokenScope[] {
  if (!Array.isArray(raw)) return ['read', 'write'];
  const out: ApiTokenScope[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && VALID_SCOPES.has(item as ApiTokenScope)) {
      if (!out.includes(item as ApiTokenScope)) out.push(item as ApiTokenScope);
    }
  }
  return out.length > 0 ? out : ['read'];
}

export function toPublicApiToken(token: StoredApiToken): PublicApiToken {
  return {
    id: token.id,
    name: token.name,
    prefix: token.prefix,
    scopes: token.scopes,
    kind: token.kind,
    createdAt: token.createdAt,
    lastUsedAt: token.lastUsedAt,
    expiresAt: token.expiresAt,
    revokedAt: token.revokedAt,
    canReveal: Boolean(token.encryptedSecret && !token.revokedAt),
  };
}

const TOKEN_ENC_PREFIX = 'enc:v1:';

function deriveApiTokenEncryptionKey(masterSecret: string): Buffer {
  const key = crypto.hkdfSync(
    'sha256',
    Buffer.from(masterSecret, 'utf8'),
    Buffer.from('ohmymarkdown-api-tokens-salt-v1', 'utf8'),
    Buffer.from('personal-api-tokens-v1', 'utf8'),
    32
  );
  return Buffer.from(key);
}

function encryptApiTokenSecret(plaintext: string, masterSecret: string): string {
  const key = deriveApiTokenEncryptionKey(masterSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${TOKEN_ENC_PREFIX}${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
}

function decryptApiTokenSecret(stored: string, masterSecret: string): string {
  if (!stored || !stored.startsWith(TOKEN_ENC_PREFIX)) return '';
  const parts = stored.slice(TOKEN_ENC_PREFIX.length).split('.');
  if (parts.length !== 3) return '';
  try {
    const key = deriveApiTokenEncryptionKey(masterSecret);
    const iv = Buffer.from(parts[0], 'base64');
    const authTag = Buffer.from(parts[1], 'base64');
    const ciphertext = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

function hashBearerSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

export const SESSION_COOKIE_NAME = 'typomark_session';
export const SESSION_MAX_AGE_SECONDS = 2_592_000; // 30 days

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const HEX_RE = /^[0-9a-f]+$/i;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_KEY_BYTES = 64;
const PASSWORD_MIN_LEN = 6;
const PASSWORD_MAX_LEN = 128;
const DISPLAY_NAME_MAX_LEN = 64;
const DEFAULT_RATE_LIMIT_MAX = 15;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

// Dummy hash used to keep login verification timing roughly constant for unknown usernames
const DUMMY_SALT = Buffer.from('00112233445566778899aabbccddeeff', 'hex');

export class AuthError extends Error {
  status: number;
  retryAfter?: number;

  constructor(status: number, message: string, retryAfter?: number) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export interface AuthManagerOptions {
  oss: OssClient;
  dataDir?: string;
  ossPrefix?: string;
  sessionSecret?: string;
  disableRateLimit?: boolean;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  retryIntervalMs?: number;
}

interface UsersFilePayload {
  updatedAt: number;
  users: StoredUser[];
}

interface ConfigFilePayload {
  updatedAt: number;
  allowRegistration: boolean;
}

interface SessionsFilePayload {
  revoked: Record<string, number>; // sid -> exp (unix seconds)
}

interface TokensFilePayload {
  updatedAt: number;
  tokens: StoredApiToken[];
}

interface SessionTokenPayload {
  sid: string;
  uid: string;
  sv: number;
  exp: number;
}

function scryptAsync(password: string, salt: Buffer, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SCRYPT_SALT_BYTES);
  const derived = await scryptAsync(password, salt, SCRYPT_KEY_BYTES);
  return `scrypt:${salt.toString('hex')}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (typeof password !== 'string' || typeof storedHash !== 'string') {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, saltHex, keyHex] = parts;
  if (
    saltHex.length !== SCRYPT_SALT_BYTES * 2 ||
    keyHex.length !== SCRYPT_KEY_BYTES * 2 ||
    !HEX_RE.test(saltHex) ||
    !HEX_RE.test(keyHex)
  ) {
    return false;
  }
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(keyHex, 'hex');
  const derived = await scryptAsync(password, salt, SCRYPT_KEY_BYTES);
  if (expected.length !== derived.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, derived);
}

export function validateUsername(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AuthError(400, 'Username is required');
  }
  const normalized = raw.trim().toLowerCase();
  if (!USERNAME_RE.test(normalized)) {
    throw new AuthError(
      400,
      'Username must be 3-32 characters and contain only lowercase letters, numbers, ".", "_", or "-"'
    );
  }
  return normalized;
}

export function validatePassword(raw: unknown, fieldLabel = 'Password'): string {
  if (typeof raw !== 'string') {
    throw new AuthError(400, `${fieldLabel} is required`);
  }
  if (raw.length < PASSWORD_MIN_LEN) {
    throw new AuthError(400, `${fieldLabel} must be at least ${PASSWORD_MIN_LEN} characters`);
  }
  if (raw.length > PASSWORD_MAX_LEN) {
    throw new AuthError(400, `${fieldLabel} must be at most ${PASSWORD_MAX_LEN} characters`);
  }
  return raw;
}

export function validateDisplayName(raw: unknown, fallback?: string): string {
  if (raw === undefined || raw === null) {
    if (fallback !== undefined) return fallback;
    throw new AuthError(400, 'Display name is required');
  }
  if (typeof raw !== 'string') {
    throw new AuthError(400, 'Display name must be a string');
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    if (fallback !== undefined) return fallback;
    throw new AuthError(400, 'Display name cannot be empty');
  }
  if (trimmed.length > DISPLAY_NAME_MAX_LEN) {
    throw new AuthError(400, `Display name must be at most ${DISPLAY_NAME_MAX_LEN} characters`);
  }
  return trimmed;
}

export function validateRole(raw: unknown): UserRole {
  if (raw === 'admin' || raw === 'user') {
    return raw;
  }
  throw new AuthError(400, 'Role must be "admin" or "user"');
}

export function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    workspaceId: user.workspaceId,
    disabled: user.disabled,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export function parseCookies(cookieHeader: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const name = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(rawVal);
    } catch {
      result[name] = rawVal;
    }
  }
  return result;
}

export function isSecureRequest(req: Request, url: URL): boolean {
  const forwarded = req.headers.get('x-forwarded-proto') || '';
  const firstProto = forwarded.split(',')[0]?.trim().toLowerCase();
  return firstProto === 'https' || url.protocol === 'https:';
}

export function buildSessionCookie(token: string, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildClearSessionCookie(secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

async function atomicWriteTextFile(
  filePath: string,
  content: string,
  mode?: number
): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, content, { encoding: 'utf8', mode });
  if (mode !== undefined) {
    await fs.chmod(tmpPath, mode).catch(() => {});
  }
  await fs.rename(tmpPath, filePath);
}

function normalizeStoredUser(raw: unknown): StoredUser | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as Record<string, unknown>;
  if (
    typeof u.id !== 'string' ||
    !u.id ||
    typeof u.username !== 'string' ||
    !u.username ||
    typeof u.passwordHash !== 'string' ||
    !u.passwordHash ||
    typeof u.workspaceId !== 'string' ||
    !u.workspaceId
  ) {
    return null;
  }
  const role: UserRole = u.role === 'admin' ? 'admin' : 'user';
  const sessionVersion =
    typeof u.sessionVersion === 'number' && Number.isInteger(u.sessionVersion) && u.sessionVersion >= 1
      ? u.sessionVersion
      : 1;
  const createdAt = typeof u.createdAt === 'number' ? u.createdAt : Date.now();
  const updatedAt = typeof u.updatedAt === 'number' ? u.updatedAt : createdAt;
  const lastLoginAt = typeof u.lastLoginAt === 'number' ? u.lastLoginAt : null;

  return {
    id: u.id,
    username: u.username.trim().toLowerCase(),
    displayName:
      typeof u.displayName === 'string' && u.displayName.trim()
        ? u.displayName.trim()
        : u.username.trim().toLowerCase(),
    role,
    passwordHash: u.passwordHash,
    workspaceId: u.workspaceId,
    disabled: Boolean(u.disabled),
    sessionVersion,
    createdAt,
    updatedAt,
    lastLoginAt,
  };
}

function parseUsersPayload(raw: unknown): UsersFilePayload | null {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    const users = raw.map(normalizeStoredUser).filter((u): u is StoredUser => u !== null);
    const maxUpdated = users.reduce((acc, u) => Math.max(acc, u.updatedAt), 0);
    return { updatedAt: maxUpdated, users };
  }
  if (typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).users)) {
    const obj = raw as Record<string, unknown>;
    const users = (obj.users as unknown[])
      .map(normalizeStoredUser)
      .filter((u): u is StoredUser => u !== null);
    const updatedAt =
      typeof obj.updatedAt === 'number'
        ? obj.updatedAt
        : users.reduce((acc, u) => Math.max(acc, u.updatedAt), 0);
    return { updatedAt, users };
  }
  return null;
}

function parseConfigPayload(raw: unknown): ConfigFilePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.allowRegistration !== 'boolean') return null;
  return {
    allowRegistration: obj.allowRegistration,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : 0,
  };
}

class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const prev = this.buckets.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      this.buckets.set(key, recent);
      const oldest = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    recent.push(now);
    this.buckets.set(key, recent);

    // Opportunistic cleanup to bound map size
    if (this.buckets.size > 1000) {
      for (const [k, timestamps] of this.buckets.entries()) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
          this.buckets.delete(k);
        }
      }
    }

    return { allowed: true, retryAfterSec: 0 };
  }
}

export class AuthManager {
  readonly oss: OssClient;
  readonly dataDir: string;
  readonly authDir: string;
  readonly ossPrefix: string;

  private readonly usersLocalPath: string;
  private readonly configLocalPath: string;
  private readonly sessionsLocalPath: string;
  private readonly tokensLocalPath: string;
  private readonly secretLocalPath: string;
  private readonly usersOssKey: string;
  private readonly configOssKey: string;
  private readonly tokensOssKey: string;
  private readonly explicitSecret?: string;
  private readonly disableRateLimit: boolean;
  private readonly rateLimiter: SlidingWindowRateLimiter;
  private readonly retryIntervalMs: number;

  private sessionSecret = '';
  private usersById = new Map<string, StoredUser>();
  private usersByUsername = new Map<string, StoredUser>();
  private usersUpdatedAt = 0;
  private config: AuthConfig = { allowRegistration: true };
  private configUpdatedAt = 0;
  private revokedSessions = new Map<string, number>(); // sid -> exp (unix seconds)
  private tokensById = new Map<string, StoredApiToken>();
  private tokensByHash = new Map<string, StoredApiToken>();
  private tokensUpdatedAt = 0;

  private dirtyUsersOss = false;
  private dirtyConfigOss = false;
  private dirtyTokensOss = false;
  private retryTimer: ReturnType<typeof setInterval> | null = null;
  private mutationQueue: Promise<unknown> = Promise.resolve();
  private initialized = false;

  constructor(options: AuthManagerOptions) {
    this.oss = options.oss;
    this.dataDir = path.resolve(
      options.dataDir ?? process.env.DATA_DIR ?? path.resolve(import.meta.dir, '.data')
    );
    this.authDir = path.join(this.dataDir, '_auth');
    this.ossPrefix =
      (options.ossPrefix ?? this.oss.prefix ?? 'md-online')
        .trim()
        .replace(/^\/+|\/+$/g, '') || 'md-online';

    this.usersLocalPath = path.join(this.authDir, 'users.json');
    this.configLocalPath = path.join(this.authDir, 'config.json');
    this.sessionsLocalPath = path.join(this.authDir, 'sessions.json');
    this.tokensLocalPath = path.join(this.authDir, 'tokens.json');
    this.secretLocalPath = path.join(this.authDir, 'session.secret');
    this.usersOssKey = `${this.ossPrefix}/_auth/users.json`;
    this.configOssKey = `${this.ossPrefix}/_auth/config.json`;
    this.tokensOssKey = `${this.ossPrefix}/_auth/tokens.json`;

    this.explicitSecret = options.sessionSecret ?? process.env.SESSION_SECRET;
    this.disableRateLimit = Boolean(options.disableRateLimit);
    this.rateLimiter = new SlidingWindowRateLimiter(
      options.rateLimitMax ?? DEFAULT_RATE_LIMIT_MAX,
      options.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS
    );
    this.retryIntervalMs = options.retryIntervalMs ?? 15_000;
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.mutationQueue;
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.mutationQueue = prev.catch(() => {}).then(() => current);

    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    await fs.mkdir(this.authDir, { recursive: true });

    await this.loadOrGenerateSessionSecret();
    await this.hydrateUsers();
    await this.hydrateConfig();
    await this.hydrateTokens();
    await this.loadRevokedSessions();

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
    await this.flushPendingOssWrites().catch(() => {});
  }

  /** Hot-reloads users, config, API tokens, sessions & secret from local disk / OSS after a full restore. */
  async reloadFromStorage(): Promise<void> {
    return this.withLock(async () => {
      this.usersById.clear();
      this.usersByUsername.clear();
      this.usersUpdatedAt = 0;
      this.config = { allowRegistration: true };
      this.configUpdatedAt = 0;
      this.tokensById.clear();
      this.tokensByHash.clear();
      this.tokensUpdatedAt = 0;
      this.revokedSessions.clear();
      this.dirtyUsersOss = false;
      this.dirtyConfigOss = false;
      this.dirtyTokensOss = false;

      await fs.mkdir(this.authDir, { recursive: true });
      await this.loadOrGenerateSessionSecret();
      await this.hydrateUsers();
      await this.hydrateConfig();
      await this.hydrateTokens();
      await this.loadRevokedSessions();
    });
  }

  private async loadOrGenerateSessionSecret(): Promise<void> {
    const envSecret = this.explicitSecret?.trim();
    if (envSecret) {
      this.sessionSecret = envSecret;
      return;
    }

    try {
      const existing = (await fs.readFile(this.secretLocalPath, 'utf8')).trim();
      if (existing.length >= 32) {
        this.sessionSecret = existing;
        return;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('[auth] Could not read session.secret, regenerating:', err);
      }
    }

    const generated = crypto.randomBytes(32).toString('hex');
    await atomicWriteTextFile(this.secretLocalPath, `${generated}\n`, 0o600);
    this.sessionSecret = generated;
  }

  /**
   * Returns the durable server master secret (used for HKDF-derived AI credential encryption).
   */
  getMasterSecret(): string {
    return this.sessionSecret;
  }

  private async readLocalJson(filePath: string): Promise<unknown | null> {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  private async readOssJson(ossKey: string): Promise<unknown | null> {
    try {
      const obj = await this.oss.getObject(ossKey);
      if (!obj) return null;
      const raw = new TextDecoder().decode(obj.body);
      return JSON.parse(raw);
    } catch (err) {
      console.warn(`[auth] Failed to fetch ${ossKey} from OSS:`, err);
      return null;
    }
  }

  private setUsersInMemory(users: StoredUser[], updatedAt: number): void {
    this.usersById.clear();
    this.usersByUsername.clear();
    for (const user of users) {
      this.usersById.set(user.id, user);
      this.usersByUsername.set(user.username, user);
    }
    this.usersUpdatedAt = updatedAt;
  }

  private async hydrateUsers(): Promise<void> {
    const [localRaw, ossRaw] = await Promise.all([
      this.readLocalJson(this.usersLocalPath),
      this.readOssJson(this.usersOssKey),
    ]);

    const localPayload = parseUsersPayload(localRaw);
    const ossPayload = parseUsersPayload(ossRaw);

    if (localPayload && ossPayload) {
      if (localPayload.updatedAt > ossPayload.updatedAt) {
        this.setUsersInMemory(localPayload.users, localPayload.updatedAt);
        await this.syncUsersToOss();
      } else {
        this.setUsersInMemory(ossPayload.users, ossPayload.updatedAt);
        if (ossPayload.updatedAt > localPayload.updatedAt) {
          await this.writeUsersLocal();
        }
      }
    } else if (ossPayload) {
      this.setUsersInMemory(ossPayload.users, ossPayload.updatedAt);
      await this.writeUsersLocal();
    } else if (localPayload) {
      this.setUsersInMemory(localPayload.users, localPayload.updatedAt);
      await this.syncUsersToOss();
    } else {
      this.setUsersInMemory([], 0);
    }
  }

  private async hydrateConfig(): Promise<void> {
    const [localRaw, ossRaw] = await Promise.all([
      this.readLocalJson(this.configLocalPath),
      this.readOssJson(this.configOssKey),
    ]);

    const localPayload = parseConfigPayload(localRaw);
    const ossPayload = parseConfigPayload(ossRaw);

    if (localPayload && ossPayload) {
      if (localPayload.updatedAt > ossPayload.updatedAt) {
        this.config = { allowRegistration: localPayload.allowRegistration };
        this.configUpdatedAt = localPayload.updatedAt;
        await this.syncConfigToOss();
      } else {
        this.config = { allowRegistration: ossPayload.allowRegistration };
        this.configUpdatedAt = ossPayload.updatedAt;
        if (ossPayload.updatedAt > localPayload.updatedAt) {
          await this.writeConfigLocal();
        }
      }
    } else if (ossPayload) {
      this.config = { allowRegistration: ossPayload.allowRegistration };
      this.configUpdatedAt = ossPayload.updatedAt;
      await this.writeConfigLocal();
    } else if (localPayload) {
      this.config = { allowRegistration: localPayload.allowRegistration };
      this.configUpdatedAt = localPayload.updatedAt;
      await this.syncConfigToOss();
    } else {
      this.config = { allowRegistration: true };
      this.configUpdatedAt = 0;
    }
  }

  private async loadRevokedSessions(): Promise<void> {
    const raw = await this.readLocalJson(this.sessionsLocalPath);
    if (!raw || typeof raw !== 'object') return;
    const revoked = (raw as Partial<SessionsFilePayload>).revoked;
    if (!revoked || typeof revoked !== 'object') return;

    const nowSec = Math.floor(Date.now() / 1000);
    for (const [sid, exp] of Object.entries(revoked)) {
      if (typeof exp === 'number' && exp > nowSec) {
        this.revokedSessions.set(sid, exp);
      }
    }
  }

  private serializeUsersPayload(): string {
    const payload: UsersFilePayload = {
      updatedAt: this.usersUpdatedAt,
      users: Array.from(this.usersById.values()),
    };
    return JSON.stringify(payload, null, 2);
  }

  private serializeConfigPayload(): string {
    const payload: ConfigFilePayload = {
      updatedAt: this.configUpdatedAt,
      allowRegistration: this.config.allowRegistration,
    };
    return JSON.stringify(payload, null, 2);
  }

  private async writeUsersLocal(): Promise<void> {
    await atomicWriteTextFile(this.usersLocalPath, this.serializeUsersPayload(), 0o600);
  }

  private async writeConfigLocal(): Promise<void> {
    await atomicWriteTextFile(this.configLocalPath, this.serializeConfigPayload(), 0o600);
  }

  private async syncUsersToOss(): Promise<void> {
    try {
      await this.oss.putObject(
        this.usersOssKey,
        this.serializeUsersPayload(),
        'application/json; charset=utf-8'
      );
      this.dirtyUsersOss = false;
    } catch (err) {
      this.dirtyUsersOss = true;
      console.warn('[auth] OSS write failed for users.json, will retry:', err);
    }
  }

  private async syncConfigToOss(): Promise<void> {
    try {
      await this.oss.putObject(
        this.configOssKey,
        this.serializeConfigPayload(),
        'application/json; charset=utf-8'
      );
      this.dirtyConfigOss = false;
    } catch (err) {
      this.dirtyConfigOss = true;
      console.warn('[auth] OSS write failed for config.json, will retry:', err);
    }
  }

  private async persistUsers(): Promise<void> {
    this.usersUpdatedAt = Date.now();
    await this.writeUsersLocal();
    await this.syncUsersToOss();
  }

  private async persistConfig(): Promise<void> {
    this.configUpdatedAt = Date.now();
    await this.writeConfigLocal();
    await this.syncConfigToOss();
  }

  private async persistRevokedSessions(): Promise<void> {
    const nowSec = Math.floor(Date.now() / 1000);
    const activeRevoked: Record<string, number> = {};
    for (const [sid, exp] of this.revokedSessions.entries()) {
      if (exp > nowSec) {
        activeRevoked[sid] = exp;
      } else {
        this.revokedSessions.delete(sid);
      }
    }
    const payload: SessionsFilePayload = { revoked: activeRevoked };
    await atomicWriteTextFile(this.sessionsLocalPath, JSON.stringify(payload, null, 2), 0o600);
  }

  async flushPendingOssWrites(): Promise<void> {
    if (this.dirtyUsersOss) {
      await this.syncUsersToOss();
    }
    if (this.dirtyConfigOss) {
      await this.syncConfigToOss();
    }
    if (this.dirtyTokensOss) {
      await this.syncTokensToOss();
    }
  }

  private setTokensInMemory(tokens: StoredApiToken[], updatedAt: number): void {
    this.tokensById.clear();
    this.tokensByHash.clear();
    for (const token of tokens) {
      if (!token || typeof token.id !== 'string' || typeof token.tokenHash !== 'string') continue;
      this.tokensById.set(token.id, token);
      this.tokensByHash.set(token.tokenHash, token);
    }
    this.tokensUpdatedAt = updatedAt;
  }

  private async hydrateTokens(): Promise<void> {
    const [localRaw, ossRaw] = await Promise.all([
      this.readLocalJson(this.tokensLocalPath),
      this.readOssJson(this.tokensOssKey),
    ]);

    const parseTokens = (raw: unknown): TokensFilePayload | null => {
      if (!raw || typeof raw !== 'object') return null;
      const obj = raw as Record<string, unknown>;
      if (!Array.isArray(obj.tokens)) return null;
      return {
        updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : 0,
        tokens: obj.tokens as StoredApiToken[],
      };
    };

    const localPayload = parseTokens(localRaw);
    const ossPayload = parseTokens(ossRaw);

    if (localPayload && ossPayload) {
      if (localPayload.updatedAt > ossPayload.updatedAt) {
        this.setTokensInMemory(localPayload.tokens, localPayload.updatedAt);
        await this.syncTokensToOss();
      } else {
        this.setTokensInMemory(ossPayload.tokens, ossPayload.updatedAt);
        if (ossPayload.updatedAt > localPayload.updatedAt) {
          await this.writeTokensLocal();
        }
      }
    } else if (ossPayload) {
      this.setTokensInMemory(ossPayload.tokens, ossPayload.updatedAt);
      await this.writeTokensLocal();
    } else if (localPayload) {
      this.setTokensInMemory(localPayload.tokens, localPayload.updatedAt);
      await this.syncTokensToOss();
    } else {
      this.setTokensInMemory([], 0);
    }
  }

  private buildTokensPayload(): TokensFilePayload {
    return {
      updatedAt: this.tokensUpdatedAt,
      tokens: Array.from(this.tokensById.values()),
    };
  }

  private async writeTokensLocal(): Promise<void> {
    await atomicWriteTextFile(
      this.tokensLocalPath,
      JSON.stringify(this.buildTokensPayload(), null, 2),
      0o600
    );
  }

  private async syncTokensToOss(): Promise<void> {
    try {
      await this.oss.putObject(
        this.tokensOssKey,
        JSON.stringify(this.buildTokensPayload(), null, 2),
        'application/json; charset=utf-8'
      );
      this.dirtyTokensOss = false;
    } catch (err) {
      this.dirtyTokensOss = true;
      console.warn('[auth] OSS write failed for tokens.json, will retry:', err);
    }
  }

  private async persistTokens(): Promise<void> {
    this.tokensUpdatedAt = Date.now();
    await this.writeTokensLocal();
    await this.syncTokensToOss();
  }

  // ---- Query Helpers ----

  needsSetup(): boolean {
    return this.usersById.size === 0;
  }

  getConfig(): AuthConfig {
    return { ...this.config };
  }

  getUserCount(): number {
    return this.usersById.size;
  }

  listUsers(): PublicUser[] {
    return Array.from(this.usersById.values())
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(toPublicUser);
  }

  private countActiveAdmins(): number {
    let count = 0;
    for (const user of this.usersById.values()) {
      if (user.role === 'admin' && !user.disabled) {
        count++;
      }
    }
    return count;
  }

  // ---- Rate Limiting ----

  enforceRateLimit(clientKey: string): void {
    if (this.disableRateLimit) return;
    const result = this.rateLimiter.check(clientKey);
    if (!result.allowed) {
      throw new AuthError(
        429,
        'Too many authentication attempts. Please try again later.',
        result.retryAfterSec
      );
    }
  }

  // ---- Signed Revocable Session Tokens ----

  private signPayload(payloadB64: string): string {
    return crypto
      .createHmac('sha256', this.sessionSecret)
      .update(payloadB64, 'utf8')
      .digest('base64url');
  }

  createSessionToken(user: StoredUser): string {
    const payload: SessionTokenPayload = {
      sid: crypto.randomUUID(),
      uid: user.id,
      sv: user.sessionVersion,
      exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = this.signPayload(payloadB64);
    return `${payloadB64}.${sig}`;
  }

  private parseAndVerifyTokenPayload(token: string): SessionTokenPayload | null {
    if (!token || typeof token !== 'string') return null;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0 || dotIdx !== token.lastIndexOf('.')) return null;

    const payloadB64 = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    if (!payloadB64 || !sig) return null;

    const expectedSig = this.signPayload(payloadB64);
    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    try {
      const json = Buffer.from(payloadB64, 'base64url').toString('utf8');
      const parsed = JSON.parse(json) as Partial<SessionTokenPayload>;
      if (
        typeof parsed.sid !== 'string' ||
        !parsed.sid ||
        typeof parsed.uid !== 'string' ||
        !parsed.uid ||
        typeof parsed.sv !== 'number' ||
        typeof parsed.exp !== 'number'
      ) {
        return null;
      }
      if (parsed.exp <= Math.floor(Date.now() / 1000)) {
        return null;
      }
      return parsed as SessionTokenPayload;
    } catch {
      return null;
    }
  }

  verifySessionToken(token: string): StoredUser | null {
    const payload = this.parseAndVerifyTokenPayload(token);
    if (!payload) return null;

    if (this.revokedSessions.has(payload.sid)) {
      return null;
    }

    const user = this.usersById.get(payload.uid);
    if (!user || user.disabled || user.sessionVersion !== payload.sv) {
      return null;
    }

    return user;
  }

  extractSessionToken(req: Request): string | null {
    const cookies = parseCookies(req.headers.get('cookie'));
    const token = cookies[SESSION_COOKIE_NAME];
    return token && token.trim() ? token.trim() : null;
  }

  extractBearerToken(req: Request): string | null {
    const authHeader = req.headers.get('authorization');
    if (!authHeader) return null;
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) return null;
    const raw = match[1].trim();
    return raw || null;
  }

  authenticateBearerToken(rawSecret: string): AuthContext | null {
    if (!rawSecret) return null;
    const hash = hashBearerSecret(rawSecret);
    const stored = this.tokensByHash.get(hash);
    if (!stored || stored.revokedAt) return null;
    if (stored.expiresAt && stored.expiresAt <= Date.now()) return null;

    const user = this.usersById.get(stored.userId);
    if (!user || user.disabled) return null;

    // Update lastUsedAt lazily (avoid excessive disk writes on bursty MCP calls)
    const now = Date.now();
    if (!stored.lastUsedAt || now - stored.lastUsedAt > 60_000) {
      stored.lastUsedAt = now;
      void this.writeTokensLocal().catch(() => {});
    }

    return {
      user,
      scopes: stored.scopes,
      authMethod: 'bearer',
      tokenId: stored.id,
    };
  }

  authenticateRequestWithScopes(req: Request): AuthContext | null {
    const bearer = this.extractBearerToken(req);
    if (bearer) {
      return this.authenticateBearerToken(bearer);
    }
    const cookieToken = this.extractSessionToken(req);
    if (!cookieToken) return null;
    const user = this.verifySessionToken(cookieToken);
    if (!user) return null;
    return {
      user,
      scopes: ['read', 'write', 'export'],
      authMethod: 'cookie',
    };
  }

  authenticateRequest(req: Request): StoredUser | null {
    return this.authenticateRequestWithScopes(req)?.user ?? null;
  }

  async createApiToken(
    userId: string,
    input: {
      name: string;
      scopes?: unknown;
      expiresInDays?: number | null;
      kind?: 'api' | 'oauth';
      clientId?: string;
    }
  ): Promise<{ token: PublicApiToken; secret: string }> {
    const name = (input.name ?? '').trim().slice(0, 64);
    if (!name) {
      throw new AuthError(400, 'Token name is required');
    }
    const scopes = normalizeApiScopes(input.scopes);
    const kind = input.kind ?? 'api';

    return this.withLock(async () => {
      const user = this.usersById.get(userId);
      if (!user || user.disabled) {
        throw new AuthError(404, 'User not found');
      }

      const rawPrefix = kind === 'oauth' ? 'tm_oauth_' : 'tm_live_';
      const randomPart = crypto.randomBytes(32).toString('base64url');
      const secret = `${rawPrefix}${randomPart}`;
      const tokenHash = hashBearerSecret(secret);
      const now = Date.now();
      const expiresAt =
        typeof input.expiresInDays === 'number' && input.expiresInDays > 0
          ? now + Math.min(3650, input.expiresInDays) * 24 * 60 * 60 * 1000
          : null;

      const stored: StoredApiToken = {
        id: `tok_${crypto.randomBytes(8).toString('hex')}`,
        userId: user.id,
        name,
        prefix: secret.slice(0, 14),
        tokenHash,
        encryptedSecret: encryptApiTokenSecret(secret, this.sessionSecret),
        scopes,
        kind,
        clientId: input.clientId,
        createdAt: now,
        lastUsedAt: null,
        expiresAt,
        revokedAt: null,
      };

      this.tokensById.set(stored.id, stored);
      this.tokensByHash.set(stored.tokenHash, stored);
      await this.persistTokens();

      return { token: toPublicApiToken(stored), secret };
    });
  }

  listApiTokens(userId: string): PublicApiToken[] {
    const out: PublicApiToken[] = [];
    for (const token of this.tokensById.values()) {
      if (token.userId === userId && !token.revokedAt) {
        out.push(toPublicApiToken(token));
      }
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out;
  }

  revealApiToken(userId: string, tokenId: string): string {
    const token = this.tokensById.get(tokenId);
    if (!token || token.userId !== userId || token.revokedAt) {
      throw new AuthError(404, 'API token not found');
    }
    if (token.expiresAt && token.expiresAt <= Date.now()) {
      throw new AuthError(410, 'API token has expired');
    }
    if (!token.encryptedSecret) {
      throw new AuthError(
        409,
        'This legacy token was created before encrypted retrieval was enabled. Please generate a new token to view or copy it anytime.'
      );
    }
    const secret = decryptApiTokenSecret(token.encryptedSecret, this.sessionSecret);
    if (!secret) {
      throw new AuthError(500, 'Failed to decrypt API token');
    }
    return secret;
  }

  async revokeApiToken(userId: string, tokenId: string): Promise<boolean> {
    return this.withLock(async () => {
      const token = this.tokensById.get(tokenId);
      if (!token || token.userId !== userId) {
        throw new AuthError(404, 'API token not found');
      }
      if (!token.revokedAt) {
        token.revokedAt = Date.now();
        token.encryptedSecret = undefined;
        this.tokensByHash.delete(token.tokenHash);
        await this.persistTokens();
      }
      return true;
    });
  }

  async revokeSessionToken(token: string | null): Promise<void> {
    if (!token) return;
    const payload = this.parseAndVerifyTokenPayload(token);
    if (!payload) return;

    await this.withLock(async () => {
      this.revokedSessions.set(payload.sid, payload.exp);
      await this.persistRevokedSessions();
    });
  }

  // ---- Auth Operations ----

  async register(input: {
    username: unknown;
    password: unknown;
    displayName?: unknown;
  }): Promise<{ user: PublicUser; token: string; isFirstUser: boolean }> {
    const username = validateUsername(input.username);
    const password = validatePassword(input.password);
    const displayName = validateDisplayName(input.displayName, username);

    return this.withLock(async () => {
      const isFirstUser = this.usersById.size === 0;

      if (!isFirstUser && !this.config.allowRegistration) {
        throw new AuthError(403, 'Public registration is disabled');
      }

      if (this.usersByUsername.has(username)) {
        throw new AuthError(409, 'Username is already taken');
      }

      const id = crypto.randomBytes(12).toString('hex');
      const now = Date.now();
      const passwordHash = await hashPassword(password);
      const workspaceId = isFirstUser
        ? 'default'
        : `u_${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;

      const user: StoredUser = {
        id,
        username,
        displayName,
        role: isFirstUser ? 'admin' : 'user',
        passwordHash,
        workspaceId,
        disabled: false,
        sessionVersion: 1,
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
      };

      this.usersById.set(user.id, user);
      this.usersByUsername.set(user.username, user);
      await this.persistUsers();

      const token = this.createSessionToken(user);
      return { user: toPublicUser(user), token, isFirstUser };
    });
  }

  async login(input: {
    username: unknown;
    password: unknown;
  }): Promise<{ user: PublicUser; token: string }> {
    if (typeof input.username !== 'string' || typeof input.password !== 'string') {
      throw new AuthError(400, 'Username and password are required');
    }
    const normalizedUsername = input.username.trim().toLowerCase();
    if (!normalizedUsername || !input.password) {
      throw new AuthError(400, 'Username and password are required');
    }

    const user = this.usersByUsername.get(normalizedUsername);
    if (!user) {
      // Perform dummy scrypt work to mitigate username enumeration timing
      await scryptAsync(input.password, DUMMY_SALT, SCRYPT_KEY_BYTES).catch(() => {});
      throw new AuthError(401, 'Invalid username or password');
    }

    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      throw new AuthError(401, 'Invalid username or password');
    }

    if (user.disabled) {
      throw new AuthError(403, 'This account has been disabled');
    }

    return this.withLock(async () => {
      const latest = this.usersById.get(user.id);
      if (!latest) {
        throw new AuthError(401, 'Invalid username or password');
      }
      if (latest.disabled) {
        throw new AuthError(403, 'This account has been disabled');
      }
      latest.lastLoginAt = Date.now();
      await this.persistUsers();

      const token = this.createSessionToken(latest);
      return { user: toPublicUser(latest), token };
    });
  }

  async updateProfile(
    userId: string,
    input: { displayName: unknown }
  ): Promise<PublicUser> {
    const displayName = validateDisplayName(input.displayName);

    return this.withLock(async () => {
      const user = this.usersById.get(userId);
      if (!user) {
        throw new AuthError(404, 'User not found');
      }
      user.displayName = displayName;
      user.updatedAt = Date.now();
      await this.persistUsers();
      return toPublicUser(user);
    });
  }

  async changePassword(
    userId: string,
    input: { currentPassword: unknown; newPassword: unknown }
  ): Promise<{ user: PublicUser; token: string }> {
    if (typeof input.currentPassword !== 'string' || !input.currentPassword) {
      throw new AuthError(400, 'Current password is required');
    }
    const newPassword = validatePassword(input.newPassword, 'New password');

    return this.withLock(async () => {
      const user = this.usersById.get(userId);
      if (!user) {
        throw new AuthError(404, 'User not found');
      }
      const matches = await verifyPassword(input.currentPassword as string, user.passwordHash);
      if (!matches) {
        throw new AuthError(400, 'Current password is incorrect');
      }

      user.passwordHash = await hashPassword(newPassword);
      user.sessionVersion += 1;
      user.updatedAt = Date.now();
      await this.persistUsers();

      const token = this.createSessionToken(user);
      return { user: toPublicUser(user), token };
    });
  }

  // ---- Admin Operations ----

  async adminCreateUser(input: {
    username: unknown;
    password: unknown;
    displayName?: unknown;
    role?: unknown;
  }): Promise<PublicUser> {
    const username = validateUsername(input.username);
    const password = validatePassword(input.password);
    const displayName = validateDisplayName(input.displayName, username);
    const role: UserRole = input.role === undefined ? 'user' : validateRole(input.role);

    return this.withLock(async () => {
      if (this.usersByUsername.has(username)) {
        throw new AuthError(409, 'Username is already taken');
      }

      const isFirstUser = this.usersById.size === 0;
      const id = crypto.randomBytes(12).toString('hex');
      const now = Date.now();
      const passwordHash = await hashPassword(password);
      const workspaceId = isFirstUser
        ? 'default'
        : `u_${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;

      const user: StoredUser = {
        id,
        username,
        displayName,
        role: isFirstUser ? 'admin' : role,
        passwordHash,
        workspaceId,
        disabled: false,
        sessionVersion: 1,
        createdAt: now,
        updatedAt: now,
        lastLoginAt: null,
      };

      this.usersById.set(user.id, user);
      this.usersByUsername.set(user.username, user);
      await this.persistUsers();

      return toPublicUser(user);
    });
  }

  async adminUpdateUser(
    targetId: string,
    input: {
      displayName?: unknown;
      role?: unknown;
      disabled?: unknown;
      password?: unknown;
    }
  ): Promise<{ user: PublicUser; sessionsRevoked: boolean }> {
    const nextDisplayName =
      input.displayName !== undefined ? validateDisplayName(input.displayName) : undefined;
    const nextRole = input.role !== undefined ? validateRole(input.role) : undefined;
    if (input.disabled !== undefined && typeof input.disabled !== 'boolean') {
      throw new AuthError(400, 'disabled must be a boolean');
    }
    const nextDisabled = input.disabled as boolean | undefined;
    const nextPassword =
      input.password !== undefined ? validatePassword(input.password) : undefined;

    return this.withLock(async () => {
      const target = this.usersById.get(targetId);
      if (!target) {
        throw new AuthError(404, 'User not found');
      }

      const resolvedRole = nextRole ?? target.role;
      const resolvedDisabled = nextDisabled ?? target.disabled;

      const wasActiveAdmin = target.role === 'admin' && !target.disabled;
      const willBeActiveAdmin = resolvedRole === 'admin' && !resolvedDisabled;
      if (wasActiveAdmin && !willBeActiveAdmin && this.countActiveAdmins() <= 1) {
        throw new AuthError(400, 'Cannot disable or demote the last active admin');
      }

      let sessionsRevoked = false;

      if (nextDisplayName !== undefined) {
        target.displayName = nextDisplayName;
      }
      if (nextRole !== undefined) {
        target.role = nextRole;
      }
      if (nextDisabled !== undefined) {
        target.disabled = nextDisabled;
        if (nextDisabled) {
          target.sessionVersion += 1;
          sessionsRevoked = true;
        }
      }
      if (nextPassword !== undefined) {
        target.passwordHash = await hashPassword(nextPassword);
        target.sessionVersion += 1;
        sessionsRevoked = true;
      }

      target.updatedAt = Date.now();
      await this.persistUsers();

      return { user: toPublicUser(target), sessionsRevoked };
    });
  }

  async adminDeleteUser(
    actorId: string,
    targetId: string
  ): Promise<{ id: string; workspaceId: string }> {
    if (actorId === targetId) {
      throw new AuthError(400, 'Cannot delete your own account');
    }

    return this.withLock(async () => {
      const target = this.usersById.get(targetId);
      if (!target) {
        throw new AuthError(404, 'User not found');
      }

      if (target.role === 'admin' && !target.disabled && this.countActiveAdmins() <= 1) {
        throw new AuthError(400, 'Cannot delete the last active admin');
      }

      this.usersById.delete(target.id);
      this.usersByUsername.delete(target.username);
      await this.persistUsers();

      return { id: target.id, workspaceId: target.workspaceId };
    });
  }

  async updateSettings(input: { allowRegistration: unknown }): Promise<AuthConfig> {
    if (typeof input.allowRegistration !== 'boolean') {
      throw new AuthError(400, 'allowRegistration must be a boolean');
    }

    return this.withLock(async () => {
      this.config = { allowRegistration: input.allowRegistration as boolean };
      await this.persistConfig();
      return { ...this.config };
    });
  }
}
