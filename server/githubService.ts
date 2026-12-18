import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { OssClient } from './ossClient.ts';

export type GitHubAuthMethod = 'oauth' | 'pat';

export interface GitHubProfile {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
  email: string | null;
  bio: string | null;
  company: string | null;
  location: string | null;
  blog: string | null;
  publicRepos: number;
  totalPrivateRepos: number | null;
  followers: number;
  following: number;
  createdAt: string | null;
}

export interface GitHubRepoOwner {
  login: string;
  avatarUrl: string;
  type: string;
}

export interface GitHubRepoPermissions {
  admin: boolean;
  maintain: boolean;
  push: boolean;
  triage: boolean;
  pull: boolean;
}

export interface GitHubRepoSummary {
  id: number;
  nodeId: string;
  name: string;
  fullName: string;
  private: boolean;
  fork: boolean;
  archived: boolean;
  disabled: boolean;
  visibility: string;
  htmlUrl: string;
  cloneUrl: string;
  sshUrl: string;
  description: string | null;
  homepage: string | null;
  language: string | null;
  topics: string[];
  defaultBranch: string;
  stargazersCount: number;
  forksCount: number;
  openIssuesCount: number;
  size: number;
  owner: GitHubRepoOwner;
  permissions: GitHubRepoPermissions;
  pushedAt: string | null;
  updatedAt: string | null;
  createdAt: string | null;
}

export interface StoredGitHubBinding {
  userId: string;
  authMethod: GitHubAuthMethod;
  encryptedAccessToken: string;
  scopes: string[];
  profile: GitHubProfile;
  repos: GitHubRepoSummary[];
  reposSyncedAt: number | null;
  connectedAt: number;
  updatedAt: number;
}

export interface PublicGitHubBinding {
  userId: string;
  authMethod: GitHubAuthMethod;
  scopes: string[];
  profile: GitHubProfile;
  repoCount: number;
  reposSyncedAt: number | null;
  connectedAt: number;
  updatedAt: number;
}

export interface StoredGitHubOAuthConfig {
  clientId: string;
  encryptedClientSecret: string;
  callbackUrl?: string;
  updatedAt: number;
}

export interface GitHubOAuthPublicConfig {
  configured: boolean;
  source: 'admin' | 'env' | 'none';
  clientId: string;
  hasClientSecret: boolean;
  callbackUrl: string;
}

export class GitHubServiceError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'GitHubServiceError';
    this.status = status;
    this.code = code;
  }
}

export interface GitHubServiceOptions {
  oss: OssClient;
  dataDir: string;
  ossPrefix: string;
  masterSecret: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  apiBaseUrl?: string;
  oauthBaseUrl?: string;
}

interface BindingsFilePayload {
  version: 1;
  updatedAt: number;
  bindings: StoredGitHubBinding[];
}

interface PendingOAuthState {
  userId: string;
  origin: string;
  callbackUrl: string;
  expiresAt: number;
}

const ENC_PREFIX = 'gh-enc:v1:';
const OAUTH_SCOPES = 'read:user user:email repo';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const REPO_CACHE_FRESH_MS = 10 * 60 * 1000;
const MAX_REPO_PAGES = 10; // up to 1,000 repositories
const GITHUB_REQUEST_TIMEOUT_MS = 15_000;

function deriveEncryptionKey(masterSecret: string): Buffer {
  const key = crypto.hkdfSync(
    'sha256',
    Buffer.from(masterSecret, 'utf8'),
    Buffer.from('ohmymarkdown-github-binding-salt-v1', 'utf8'),
    Buffer.from('github-oauth-tokens-v1', 'utf8'),
    32
  );
  return Buffer.from(key);
}

function encryptSecret(plaintext: string, masterSecret: string): string {
  const key = deriveEncryptionKey(masterSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
}

function decryptSecret(stored: string, masterSecret: string): string {
  if (!stored || !stored.startsWith(ENC_PREFIX)) return '';
  const parts = stored.slice(ENC_PREFIX.length).split('.');
  if (parts.length !== 3) return '';
  try {
    const key = deriveEncryptionKey(masterSecret);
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

function parseScopesHeader(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseNextLinkUrl(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  // Match `<url>; rel="next"` directly so commas inside query params (e.g. affiliation=owner,collaborator) never split the URL
  const re = /<([^>]+)>\s*;([^<]*)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(linkHeader)) !== null) {
    if (/\brel="next"/i.test(match[2])) {
      return match[1];
    }
  }
  return null;
}

export function toPublicGitHubBinding(record: StoredGitHubBinding): PublicGitHubBinding {
  return {
    userId: record.userId,
    authMethod: record.authMethod,
    scopes: record.scopes,
    profile: record.profile,
    repoCount: record.repos.length,
    reposSyncedAt: record.reposSyncedAt,
    connectedAt: record.connectedAt,
    updatedAt: record.updatedAt,
  };
}

function normalizeGitHubProfile(
  raw: Record<string, unknown>,
  fallbackEmail: string | null = null
): GitHubProfile {
  return {
    id: typeof raw.id === 'number' ? raw.id : 0,
    login: typeof raw.login === 'string' ? raw.login : '',
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : null,
    avatarUrl: typeof raw.avatar_url === 'string' ? raw.avatar_url : '',
    htmlUrl:
      typeof raw.html_url === 'string'
        ? raw.html_url
        : typeof raw.login === 'string'
          ? `https://github.com/${raw.login}`
          : 'https://github.com',
    email:
      typeof raw.email === 'string' && raw.email.trim()
        ? raw.email.trim()
        : fallbackEmail,
    bio: typeof raw.bio === 'string' && raw.bio.trim() ? raw.bio.trim() : null,
    company: typeof raw.company === 'string' && raw.company.trim() ? raw.company.trim() : null,
    location:
      typeof raw.location === 'string' && raw.location.trim() ? raw.location.trim() : null,
    blog: typeof raw.blog === 'string' && raw.blog.trim() ? raw.blog.trim() : null,
    publicRepos: typeof raw.public_repos === 'number' ? raw.public_repos : 0,
    totalPrivateRepos:
      typeof raw.total_private_repos === 'number'
        ? raw.total_private_repos
        : typeof raw.owned_private_repos === 'number'
          ? raw.owned_private_repos
          : null,
    followers: typeof raw.followers === 'number' ? raw.followers : 0,
    following: typeof raw.following === 'number' ? raw.following : 0,
    createdAt: typeof raw.created_at === 'string' ? raw.created_at : null,
  };
}

function normalizeGitHubRepo(raw: Record<string, unknown>): GitHubRepoSummary {
  const ownerRaw = (raw.owner && typeof raw.owner === 'object'
    ? raw.owner
    : {}) as Record<string, unknown>;
  const permRaw = (raw.permissions && typeof raw.permissions === 'object'
    ? raw.permissions
    : {}) as Record<string, unknown>;
  const isPrivate = Boolean(raw.private);
  const name = typeof raw.name === 'string' ? raw.name : '';
  const ownerLogin = typeof ownerRaw.login === 'string' ? ownerRaw.login : '';
  const fullName =
    typeof raw.full_name === 'string' && raw.full_name
      ? raw.full_name
      : ownerLogin && name
        ? `${ownerLogin}/${name}`
        : name;

  return {
    id: typeof raw.id === 'number' ? raw.id : 0,
    nodeId: typeof raw.node_id === 'string' ? raw.node_id : '',
    name,
    fullName,
    private: isPrivate,
    fork: Boolean(raw.fork),
    archived: Boolean(raw.archived),
    disabled: Boolean(raw.disabled),
    visibility:
      typeof raw.visibility === 'string' && raw.visibility
        ? raw.visibility
        : isPrivate
          ? 'private'
          : 'public',
    htmlUrl:
      typeof raw.html_url === 'string'
        ? raw.html_url
        : `https://github.com/${fullName}`,
    cloneUrl: typeof raw.clone_url === 'string' ? raw.clone_url : '',
    sshUrl: typeof raw.ssh_url === 'string' ? raw.ssh_url : '',
    description:
      typeof raw.description === 'string' && raw.description.trim()
        ? raw.description.trim()
        : null,
    homepage:
      typeof raw.homepage === 'string' && raw.homepage.trim()
        ? raw.homepage.trim()
        : null,
    language:
      typeof raw.language === 'string' && raw.language.trim()
        ? raw.language.trim()
        : null,
    topics: Array.isArray(raw.topics)
      ? raw.topics.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      : [],
    defaultBranch:
      typeof raw.default_branch === 'string' && raw.default_branch
        ? raw.default_branch
        : 'main',
    stargazersCount:
      typeof raw.stargazers_count === 'number' ? raw.stargazers_count : 0,
    forksCount: typeof raw.forks_count === 'number' ? raw.forks_count : 0,
    openIssuesCount:
      typeof raw.open_issues_count === 'number' ? raw.open_issues_count : 0,
    size: typeof raw.size === 'number' ? raw.size : 0,
    owner: {
      login: ownerLogin,
      avatarUrl: typeof ownerRaw.avatar_url === 'string' ? ownerRaw.avatar_url : '',
      type: typeof ownerRaw.type === 'string' ? ownerRaw.type : 'User',
    },
    permissions: {
      admin: Boolean(permRaw.admin),
      maintain: Boolean(permRaw.maintain),
      push: Boolean(permRaw.push),
      triage: Boolean(permRaw.triage),
      pull: Boolean(permRaw.pull),
    },
    pushedAt: typeof raw.pushed_at === 'string' ? raw.pushed_at : null,
    updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : null,
    createdAt: typeof raw.created_at === 'string' ? raw.created_at : null,
  };
}

export class GitHubService {
  private readonly oss: OssClient;
  private readonly dirPath: string;
  private readonly bindingsFilePath: string;
  private readonly oauthConfigFilePath: string;
  private readonly bindingsOssKey: string;
  private readonly oauthConfigOssKey: string;
  private readonly masterSecret: string;
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof fetch;
  private readonly apiBaseUrl: string;
  private readonly oauthBaseUrl: string;

  private bindings = new Map<string, StoredGitHubBinding>();
  private adminOAuthConfig: StoredGitHubOAuthConfig | null = null;
  private pendingStates = new Map<string, PendingOAuthState>();

  constructor(options: GitHubServiceOptions) {
    this.oss = options.oss;
    this.dirPath = path.join(options.dataDir, '_github');
    this.bindingsFilePath = path.join(this.dirPath, 'bindings.json');
    this.oauthConfigFilePath = path.join(this.dirPath, 'oauth-config.json');
    const cleanPrefix = options.ossPrefix.replace(/^\/+|\/+$/g, '');
    this.bindingsOssKey = cleanPrefix
      ? `${cleanPrefix}/_github/bindings.json`
      : '_github/bindings.json';
    this.oauthConfigOssKey = cleanPrefix
      ? `${cleanPrefix}/_github/oauth-config.json`
      : '_github/oauth-config.json';
    this.masterSecret = options.masterSecret;
    this.env = options.env ?? process.env;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.apiBaseUrl = (options.apiBaseUrl || 'https://api.github.com').replace(/\/+$/, '');
    this.oauthBaseUrl = (options.oauthBaseUrl || 'https://github.com').replace(/\/+$/, '');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.dirPath, { recursive: true });
    await Promise.all([this.loadBindings(), this.loadOAuthConfig()]);
  }

  private async loadBindings(): Promise<void> {
    let raw: string | null = null;
    try {
      raw = await fs.readFile(this.bindingsFilePath, 'utf8');
    } catch {
      // Try hydrating from OSS if local cache is empty
      if (this.oss.isCloudEnabled) {
        try {
          const obj = await this.oss.getObject(this.bindingsOssKey);
          if (obj) {
            raw = new TextDecoder().decode(obj.body);
            await fs.writeFile(this.bindingsFilePath, raw, 'utf8');
          }
        } catch {
          // Ignore hydration errors on cold start
        }
      }
    }

    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as BindingsFilePayload;
      if (Array.isArray(parsed.bindings)) {
        this.bindings.clear();
        for (const item of parsed.bindings) {
          if (item && typeof item.userId === 'string' && item.encryptedAccessToken) {
            this.bindings.set(item.userId, item);
          }
        }
      }
    } catch {
      // Ignore corrupt file gracefully
    }
  }

  private async persistBindings(): Promise<void> {
    const payload: BindingsFilePayload = {
      version: 1,
      updatedAt: Date.now(),
      bindings: Array.from(this.bindings.values()),
    };
    const serialized = JSON.stringify(payload, null, 2);
    await fs.mkdir(this.dirPath, { recursive: true });
    const tmpPath = `${this.bindingsFilePath}.tmp.${crypto.randomBytes(4).toString('hex')}`;
    await fs.writeFile(tmpPath, serialized, 'utf8');
    await fs.rename(tmpPath, this.bindingsFilePath);

    if (this.oss.isCloudEnabled) {
      void this.oss
        .putObject(this.bindingsOssKey, Buffer.from(serialized, 'utf8'), 'application/json')
        .catch(() => {
          // Local durable write already succeeded; OSS sync is best-effort
        });
    }
  }

  private async loadOAuthConfig(): Promise<void> {
    let raw: string | null = null;
    try {
      raw = await fs.readFile(this.oauthConfigFilePath, 'utf8');
    } catch {
      if (this.oss.isCloudEnabled) {
        try {
          const obj = await this.oss.getObject(this.oauthConfigOssKey);
          if (obj) {
            raw = new TextDecoder().decode(obj.body);
            await fs.writeFile(this.oauthConfigFilePath, raw, 'utf8');
          }
        } catch {
          // Ignore cold-start hydration error
        }
      }
    }
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as StoredGitHubOAuthConfig;
      if (parsed && typeof parsed.clientId === 'string' && parsed.clientId.trim()) {
        this.adminOAuthConfig = parsed;
      }
    } catch {
      // Ignore corrupt config
    }
  }

  private async persistOAuthConfig(): Promise<void> {
    await fs.mkdir(this.dirPath, { recursive: true });
    if (!this.adminOAuthConfig) {
      await fs.rm(this.oauthConfigFilePath, { force: true });
      if (this.oss.isCloudEnabled) {
        void this.oss.deleteObject(this.oauthConfigOssKey).catch(() => {});
      }
      return;
    }
    const serialized = JSON.stringify(this.adminOAuthConfig, null, 2);
    const tmpPath = `${this.oauthConfigFilePath}.tmp.${crypto.randomBytes(4).toString('hex')}`;
    await fs.writeFile(tmpPath, serialized, 'utf8');
    await fs.rename(tmpPath, this.oauthConfigFilePath);

    if (this.oss.isCloudEnabled) {
      void this.oss
        .putObject(this.oauthConfigOssKey, Buffer.from(serialized, 'utf8'), 'application/json')
        .catch(() => {});
    }
  }

  // ---------------------------------------------------------------------------
  // OAuth App Configuration (Admin UI OR Environment Variables)
  // ---------------------------------------------------------------------------

  private resolveEffectiveOAuthCredentials(): {
    source: 'admin' | 'env' | 'none';
    clientId: string;
    clientSecret: string;
    callbackUrl: string;
  } {
    if (this.adminOAuthConfig?.clientId && this.adminOAuthConfig.encryptedClientSecret) {
      const secret = decryptSecret(this.adminOAuthConfig.encryptedClientSecret, this.masterSecret);
      if (secret) {
        return {
          source: 'admin',
          clientId: this.adminOAuthConfig.clientId,
          clientSecret: secret,
          callbackUrl: this.adminOAuthConfig.callbackUrl || '',
        };
      }
    }

    const envClientId = (this.env.GITHUB_CLIENT_ID || '').trim();
    const envClientSecret = (this.env.GITHUB_CLIENT_SECRET || '').trim();
    const envCallbackUrl = (this.env.GITHUB_OAUTH_CALLBACK_URL || '').trim();
    if (envClientId && envClientSecret) {
      return {
        source: 'env',
        clientId: envClientId,
        clientSecret: envClientSecret,
        callbackUrl: envCallbackUrl,
      };
    }

    return {
      source: 'none',
      clientId: this.adminOAuthConfig?.clientId || envClientId || '',
      clientSecret: '',
      callbackUrl: this.adminOAuthConfig?.callbackUrl || envCallbackUrl || '',
    };
  }

  getPublicOAuthConfig(defaultOrigin?: string): GitHubOAuthPublicConfig {
    const resolved = this.resolveEffectiveOAuthCredentials();
    const fallbackCallback = defaultOrigin
      ? `${defaultOrigin.replace(/\/+$/, '')}/api/v1/github/oauth/callback`
      : '/api/v1/github/oauth/callback';
    return {
      configured: Boolean(resolved.clientId && resolved.clientSecret),
      source: resolved.source,
      clientId: resolved.clientId,
      hasClientSecret: Boolean(resolved.clientSecret),
      callbackUrl: resolved.callbackUrl || fallbackCallback,
    };
  }

  async saveAdminOAuthConfig(input: {
    clientId: string;
    clientSecret?: string;
    callbackUrl?: string;
  }): Promise<GitHubOAuthPublicConfig> {
    const clientId = input.clientId.trim();
    if (!clientId) {
      throw new GitHubServiceError(400, 'INVALID_CONFIG', 'GitHub OAuth Client ID 不能为空');
    }
    const providedSecret = (input.clientSecret || '').trim();
    let encryptedSecret = this.adminOAuthConfig?.encryptedClientSecret || '';
    if (providedSecret) {
      encryptedSecret = encryptSecret(providedSecret, this.masterSecret);
    }
    if (!encryptedSecret) {
      throw new GitHubServiceError(400, 'INVALID_CONFIG', '首次配置时必须填写 GitHub OAuth Client Secret');
    }

    const callbackUrl = (input.callbackUrl || '').trim();
    if (callbackUrl) {
      try {
        const parsed = new URL(callbackUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('bad protocol');
        }
      } catch {
        throw new GitHubServiceError(400, 'INVALID_CONFIG', 'Callback URL 格式无效，必须以 http:// 或 https:// 开头');
      }
    }

    this.adminOAuthConfig = {
      clientId,
      encryptedClientSecret: encryptedSecret,
      ...(callbackUrl ? { callbackUrl } : {}),
      updatedAt: Date.now(),
    };
    await this.persistOAuthConfig();
    return this.getPublicOAuthConfig();
  }

  async clearAdminOAuthConfig(): Promise<GitHubOAuthPublicConfig> {
    this.adminOAuthConfig = null;
    await this.persistOAuthConfig();
    return this.getPublicOAuthConfig();
  }

  // ---------------------------------------------------------------------------
  // GitHub REST API Client
  // ---------------------------------------------------------------------------

  private async githubFetch(url: string, accessToken: string): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GITHUB_REQUEST_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${accessToken}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'OhMyMarkdown',
        },
        signal: controller.signal,
      });
      return res;
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      throw new GitHubServiceError(
        504,
        'GITHUB_NETWORK_ERROR',
        isAbort ? '请求 GitHub API 超时，请稍后重试' : '无法连接到 GitHub API，请检查网络'
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchProfile(accessToken: string): Promise<{
    profile: GitHubProfile;
    scopes: string[];
  }> {
    const res = await this.githubFetch(`${this.apiBaseUrl}/user`, accessToken);
    if (res.status === 401) {
      throw new GitHubServiceError(
        401,
        'GITHUB_AUTH_EXPIRED',
        'GitHub 访问令牌无效或已过期，请重新绑定'
      );
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new GitHubServiceError(
        502,
        'GITHUB_API_ERROR',
        body.message || `获取 GitHub 用户信息失败 (HTTP ${res.status})`
      );
    }

    const rawUser = (await res.json()) as Record<string, unknown>;
    const scopes = parseScopesHeader(res.headers.get('x-oauth-scopes'));

    let primaryEmail: string | null =
      typeof rawUser.email === 'string' && rawUser.email.trim()
        ? rawUser.email.trim()
        : null;

    // Best-effort lookup of primary verified email when profile email is private
    if (!primaryEmail && (scopes.length === 0 || scopes.includes('user:email') || scopes.includes('user'))) {
      try {
        const emailRes = await this.githubFetch(`${this.apiBaseUrl}/user/emails`, accessToken);
        if (emailRes.ok) {
          const emails = (await emailRes.json()) as Array<{
            email?: string;
            primary?: boolean;
            verified?: boolean;
          }>;
          if (Array.isArray(emails)) {
            const best =
              emails.find((e) => e.primary && e.verified && e.email) ||
              emails.find((e) => e.primary && e.email) ||
              emails.find((e) => e.verified && e.email) ||
              emails[0];
            if (best?.email) primaryEmail = best.email;
          }
        }
      } catch {
        // Non-fatal: email is optional
      }
    }

    const profile = normalizeGitHubProfile(rawUser, primaryEmail);
    if (!profile.login) {
      throw new GitHubServiceError(502, 'GITHUB_API_ERROR', 'GitHub 返回了无效的用户信息');
    }
    return { profile, scopes };
  }

  /**
   * Paginates through `/user/repos` (owner, collaborator, organization_member)
   * following GitHub `Link: rel="next"` headers so ALL accessible repositories are fetched.
   */
  async fetchAllRepos(accessToken: string): Promise<GitHubRepoSummary[]> {
    const allRepos: GitHubRepoSummary[] = [];
    const seenIds = new Set<number>();

    let nextUrl: string | null =
      `${this.apiBaseUrl}/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&direction=desc&per_page=100&page=1`;

    for (let page = 1; page <= MAX_REPO_PAGES && nextUrl; page++) {
      const res = await this.githubFetch(nextUrl, accessToken);
      if (res.status === 401) {
        throw new GitHubServiceError(
          401,
          'GITHUB_AUTH_EXPIRED',
          'GitHub 访问令牌已过期或被撤销，请重新绑定'
        );
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new GitHubServiceError(
          502,
          'GITHUB_API_ERROR',
          body.message || `获取 GitHub 仓库列表失败 (HTTP ${res.status})`
        );
      }

      const items = (await res.json()) as unknown;
      if (!Array.isArray(items)) break;

      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const normalized = normalizeGitHubRepo(item as Record<string, unknown>);
        if (normalized.id && seenIds.has(normalized.id)) continue;
        if (normalized.id) seenIds.add(normalized.id);
        allRepos.push(normalized);
      }

      const linkNext = parseNextLinkUrl(res.headers.get('link'));
      if (linkNext) {
        nextUrl = linkNext;
      } else if (items.length === 100) {
        nextUrl = `${this.apiBaseUrl}/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&direction=desc&per_page=100&page=${page + 1}`;
      } else {
        nextUrl = null;
      }
    }

    return allRepos;
  }

  // ---------------------------------------------------------------------------
  // OAuth 2.0 Authorization Code Flow
  // ---------------------------------------------------------------------------

  private pruneExpiredStates(): void {
    const now = Date.now();
    for (const [state, entry] of this.pendingStates.entries()) {
      if (entry.expiresAt <= now) {
        this.pendingStates.delete(state);
      }
    }
  }

  createOAuthAuthorizeUrl(
    userId: string,
    requestOrigin: string
  ): { authorizeUrl: string; state: string; callbackUrl: string } {
    const creds = this.resolveEffectiveOAuthCredentials();
    if (!creds.clientId || !creds.clientSecret) {
      throw new GitHubServiceError(
        400,
        'OAUTH_NOT_CONFIGURED',
        '管理员尚未配置 GitHub OAuth App，请先在管理员配置中填写 Client ID / Client Secret，或使用 Personal Access Token 绑定'
      );
    }

    this.pruneExpiredStates();
    const state = crypto.randomBytes(24).toString('base64url');
    const cleanOrigin = requestOrigin.replace(/\/+$/, '');
    const callbackUrl = creds.callbackUrl || `${cleanOrigin}/api/v1/github/oauth/callback`;

    this.pendingStates.set(state, {
      userId,
      origin: cleanOrigin,
      callbackUrl,
      expiresAt: Date.now() + OAUTH_STATE_TTL_MS,
    });

    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: callbackUrl,
      scope: OAUTH_SCOPES,
      state,
      allow_signup: 'true',
    });

    return {
      state,
      callbackUrl,
      authorizeUrl: `${this.oauthBaseUrl}/login/oauth/authorize?${params.toString()}`,
    };
  }

  async completeOAuthCallback(input: {
    code: string;
    state: string;
    expectedUserId: string;
  }): Promise<{
    binding: PublicGitHubBinding;
    repos: GitHubRepoSummary[];
    redirectOrigin: string;
  }> {
    this.pruneExpiredStates();
    const stateRecord = this.pendingStates.get(input.state);
    this.pendingStates.delete(input.state);

    if (!stateRecord || stateRecord.expiresAt <= Date.now()) {
      throw new GitHubServiceError(
        400,
        'INVALID_STATE',
        'GitHub 授权状态已过期或无效，请重新发起绑定'
      );
    }

    if (stateRecord.userId !== input.expectedUserId) {
      throw new GitHubServiceError(
        403,
        'STATE_USER_MISMATCH',
        '当前登录账号与发起 GitHub 绑定的账号不一致，请重试'
      );
    }

    const creds = this.resolveEffectiveOAuthCredentials();
    if (!creds.clientId || !creds.clientSecret) {
      throw new GitHubServiceError(400, 'OAUTH_NOT_CONFIGURED', 'GitHub OAuth 配置缺失');
    }

    let tokenData: {
      access_token?: string;
      scope?: string;
      error?: string;
      error_description?: string;
    };
    try {
      const tokenRes = await this.fetchImpl(`${this.oauthBaseUrl}/login/oauth/access_token`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'OhMyMarkdown',
        },
        body: JSON.stringify({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          code: input.code,
          redirect_uri: stateRecord.callbackUrl,
        }),
      });
      if (!tokenRes.ok) {
        throw new GitHubServiceError(
          502,
          'OAUTH_EXCHANGE_FAILED',
          `GitHub 令牌交换失败 (HTTP ${tokenRes.status})`
        );
      }
      tokenData = (await tokenRes.json()) as typeof tokenData;
    } catch (err) {
      if (err instanceof GitHubServiceError) throw err;
      throw new GitHubServiceError(502, 'OAUTH_EXCHANGE_FAILED', '无法连接 GitHub 完成 OAuth 授权');
    }

    if (tokenData.error || !tokenData.access_token) {
      throw new GitHubServiceError(
        400,
        'OAUTH_EXCHANGE_FAILED',
        tokenData.error_description || tokenData.error || 'GitHub 未返回有效访问令牌'
      );
    }

    const result = await this.bindWithVerifiedToken(
      stateRecord.userId,
      tokenData.access_token,
      'oauth',
      parseScopesHeader(tokenData.scope || null)
    );

    return {
      ...result,
      redirectOrigin: stateRecord.origin,
    };
  }

  // ---------------------------------------------------------------------------
  // Personal Access Token (PAT) Flow & Shared Binding Operations
  // ---------------------------------------------------------------------------

  async connectWithToken(
    userId: string,
    rawToken: string
  ): Promise<{ binding: PublicGitHubBinding; repos: GitHubRepoSummary[] }> {
    const token = rawToken.trim();
    if (!token || token.length < 10) {
      throw new GitHubServiceError(
        400,
        'INVALID_TOKEN',
        '请输入有效的 GitHub Personal Access Token'
      );
    }
    return this.bindWithVerifiedToken(userId, token, 'pat', []);
  }

  private async bindWithVerifiedToken(
    userId: string,
    accessToken: string,
    authMethod: GitHubAuthMethod,
    initialScopes: string[]
  ): Promise<{ binding: PublicGitHubBinding; repos: GitHubRepoSummary[] }> {
    const { profile, scopes: headerScopes } = await this.fetchProfile(accessToken);
    const repos = await this.fetchAllRepos(accessToken);

    const mergedScopes = Array.from(new Set([...initialScopes, ...headerScopes]));
    const now = Date.now();
    const existing = this.bindings.get(userId);

    const record: StoredGitHubBinding = {
      userId,
      authMethod,
      encryptedAccessToken: encryptSecret(accessToken, this.masterSecret),
      scopes: mergedScopes,
      profile,
      repos,
      reposSyncedAt: now,
      connectedAt: existing?.connectedAt ?? now,
      updatedAt: now,
    };

    this.bindings.set(userId, record);
    await this.persistBindings();

    return {
      binding: toPublicGitHubBinding(record),
      repos,
    };
  }

  getStatus(
    userId: string,
    defaultOrigin?: string
  ): {
    oauth: GitHubOAuthPublicConfig;
    connected: boolean;
    binding: PublicGitHubBinding | null;
  } {
    const record = this.bindings.get(userId);
    return {
      oauth: this.getPublicOAuthConfig(defaultOrigin),
      connected: Boolean(record),
      binding: record ? toPublicGitHubBinding(record) : null,
    };
  }

  async getUserRepos(
    userId: string,
    options: { refresh?: boolean } = {}
  ): Promise<{
    binding: PublicGitHubBinding;
    repos: GitHubRepoSummary[];
    fromCache: boolean;
  }> {
    const record = this.bindings.get(userId);
    if (!record) {
      throw new GitHubServiceError(404, 'NOT_CONNECTED', '当前账号尚未绑定 GitHub');
    }

    const cacheFresh =
      !options.refresh &&
      record.reposSyncedAt !== null &&
      Date.now() - record.reposSyncedAt < REPO_CACHE_FRESH_MS;

    if (cacheFresh) {
      return {
        binding: toPublicGitHubBinding(record),
        repos: record.repos,
        fromCache: true,
      };
    }

    const synced = await this.syncUserBinding(userId);
    return {
      binding: synced.binding,
      repos: synced.repos,
      fromCache: false,
    };
  }

  async syncUserBinding(userId: string): Promise<{
    binding: PublicGitHubBinding;
    repos: GitHubRepoSummary[];
  }> {
    const record = this.bindings.get(userId);
    if (!record) {
      throw new GitHubServiceError(404, 'NOT_CONNECTED', '当前账号尚未绑定 GitHub');
    }

    const accessToken = decryptSecret(record.encryptedAccessToken, this.masterSecret);
    if (!accessToken) {
      throw new GitHubServiceError(
        401,
        'GITHUB_AUTH_EXPIRED',
        '本地凭据解密失败，请重新绑定 GitHub 账号'
      );
    }

    const { profile, scopes } = await this.fetchProfile(accessToken);
    const repos = await this.fetchAllRepos(accessToken);
    const now = Date.now();

    const updated: StoredGitHubBinding = {
      ...record,
      profile,
      scopes: scopes.length > 0 ? scopes : record.scopes,
      repos,
      reposSyncedAt: now,
      updatedAt: now,
    };
    this.bindings.set(userId, updated);
    await this.persistBindings();

    return {
      binding: toPublicGitHubBinding(updated),
      repos,
    };
  }

  async unbindUser(userId: string): Promise<{ unbound: boolean }> {
    const existed = this.bindings.delete(userId);
    if (existed) {
      await this.persistBindings();
    }
    return { unbound: existed };
  }
}
