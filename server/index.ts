import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AiService,
  type AiSlotBinding,
  type AiSlotRole,
  type InlineCompletionRequest,
} from './ai/index.ts';
import {
  AuthError,
  AuthManager,
  buildClearSessionCookie,
  buildSessionCookie,
  isSecureRequest,
  toPublicUser,
  type ApiTokenScope,
  type AuthContext,
  type StoredUser,
} from './auth.ts';
import {
  BackupService,
  BackupValidationError,
  MAX_SYSTEM_IMPORT_ZIP_BYTES,
  type BackupConfig,
  type SystemImportMode,
} from './backupService.ts';
import { SseEventHub } from './events.ts';
import { ExportQueueService, MAX_ZIP_IMPORT_BYTES } from './exportQueue.ts';
import { GitWorkspaceHistory } from './gitHistory.ts';
import { McpServerHandler } from './mcp.ts';
import { OssClient } from './ossClient.ts';
import {
  ShareManager,
  isAssetReferencedInMarkdown,
  sanitizeSharedMarkdown,
} from './shareService.ts';
import {
  WhiteboardError,
  WhiteboardManager,
} from './whiteboardService.ts';
import {
  GitHubService,
  GitHubServiceError,
} from './githubService.ts';
import { fetchLinkPreview } from './linkPreviewService.ts';
import {
  DurableStorageEngine,
  MAX_ASSET_BYTES,
  StorageConflictError,
  StorageValidationError,
  validateWorkspaceId,
} from './storage.ts';

export interface ServerOptions {
  port?: number;
  hostname?: string;
  oss?: OssClient;
  mediaOss?: OssClient;
  mediaPublicRead?: boolean;
  dataDir?: string;
  retryIntervalMs?: number;
  heartbeatIntervalMs?: number;
  backupTickIntervalMs?: number;
  revisionMinIntervalMs?: number;
  revisionMinCharDelta?: number;
  sessionSecret?: string;
  disableRateLimit?: boolean;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  /** Optional directory containing built Vite frontend (`dist/`) for all-in-one self-hosting. */
  staticDir?: string;
  /** Optional custom fetch implementation for GitHub API tests. */
  githubFetchImpl?: typeof fetch;
}

export interface TypoMarkServerInstance {
  server: ReturnType<typeof Bun.serve>;
  storage: DurableStorageEngine;
  events: SseEventHub;
  auth: AuthManager;
  exports: ExportQueueService;
  git: GitWorkspaceHistory;
  backups: BackupService;
  ai: AiService;
  github: GitHubService;
  url: string;
  port: number;
  stop: () => Promise<void>;
}

const DEFAULT_JSON_BODY_MAX_BYTES = 16 * 1024 * 1024; // 16 MB
const AUTH_JSON_BODY_MAX_BYTES = 64 * 1024; // 64 KB

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

const ACTIVE_ASSET_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/xml',
  'application/xml',
  'application/javascript',
  'text/javascript',
  'text/ecmascript',
  'application/ecmascript',
  'application/x-javascript',
]);

const ACTIVE_ASSET_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.svg',
  '.svgz',
  '.xhtml',
  '.xml',
  '.js',
  '.mjs',
  '.cjs',
]);

class PayloadTooLargeError extends Error {
  constructor(message = 'Payload Too Large') {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

export function isAllowedOrigin(origin: string, req: Request): boolean {
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
    return false;
  }

  // Allow local Vite dev & automated tests on localhost / 127.0.0.1
  const hostname = originUrl.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return true;
  }

  // Allow same-origin matching Host or X-Forwarded-Host
  let fallbackUrlHost = '';
  try {
    fallbackUrlHost = new URL(req.url).host.toLowerCase();
  } catch {
    // ignore invalid req.url
  }
  const rawReqHost = (
    req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    req.headers.get('host')?.trim() ||
    fallbackUrlHost
  ).toLowerCase();

  if (rawReqHost) {
    const normalizedReqHost =
      originUrl.protocol === 'http:' && rawReqHost.endsWith(':80')
        ? rawReqHost.slice(0, -3)
        : originUrl.protocol === 'https:' && rawReqHost.endsWith(':443')
          ? rawReqHost.slice(0, -4)
          : rawReqHost;
    if (originUrl.host.toLowerCase() === normalizedReqHost) {
      return true;
    }
  }

  // Allow explicitly configured comma-separated origins from ALLOWED_ORIGINS
  const allowedEnv = process.env.ALLOWED_ORIGINS;
  if (allowedEnv) {
    const entries = allowedEnv
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    for (const entry of entries) {
      try {
        if (new URL(entry).origin === originUrl.origin) {
          return true;
        }
      } catch {
        // Ignore malformed ALLOWED_ORIGINS entries
      }
    }
  }

  return false;
}

function isSensitiveNoStorePath(pathname: string): boolean {
  return (
    pathname === '/api/v1/auth' ||
    pathname.startsWith('/api/v1/auth/') ||
    pathname === '/api/v1/tokens' ||
    pathname.startsWith('/api/v1/tokens/') ||
    pathname === '/api/v1/github' ||
    pathname.startsWith('/api/v1/github/') ||
    pathname === '/api/v1/admin' ||
    pathname.startsWith('/api/v1/admin/')
  );
}

function resolvePublicOrigin(req: Request, url: URL): string {
  const fwdHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = fwdHost || req.headers.get('host')?.trim();
  const fwdProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (host) {
    const proto =
      fwdProto === 'https' || fwdProto === 'http'
        ? fwdProto
        : isSecureRequest(req, url)
          ? 'https'
          : url.protocol.replace(/:$/, '') || 'http';
    return `${proto}://${host}`;
  }
  return url.origin;
}

function isActiveAsset(contentType: string, filename: string): boolean {
  const normalizedMime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (ACTIVE_ASSET_MIME_TYPES.has(normalizedMime)) {
    return true;
  }
  const ext = path.extname(filename).toLowerCase();
  return ACTIVE_ASSET_EXTENSIONS.has(ext);
}

function isLoopbackIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '::ffff:127.0.0.1'
  );
}

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin');
  const base: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, X-Workspace-Id, X-Client-Id, X-Filename, Authorization',
    'Access-Control-Max-Age': '86400',
  };
  if (origin) {
    if (isAllowedOrigin(origin, req)) {
      return {
        ...base,
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        Vary: 'Origin',
      };
    }
    return {
      Vary: 'Origin',
    };
  }
  return {
    Vary: 'Origin',
  };
}

function jsonResponse(
  req: Request,
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  let pathname = '/';
  try {
    pathname = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
  } catch {
    // ignore
  }
  const sensitiveHeaders: Record<string, string> = isSensitiveNoStorePath(pathname)
    ? { 'Cache-Control': 'no-store' }
    : {};
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
      ...sensitiveHeaders,
      ...buildCorsHeaders(req),
      ...extraHeaders,
    },
  });
}

export function getClientIp(req: Request, bunServer?: ReturnType<typeof Bun.serve>): string {
  const socketIp = bunServer?.requestIP(req)?.address?.trim() || '';
  const trustProxyHeaders = !socketIp || isLoopbackIp(socketIp);

  if (trustProxyHeaders) {
    const realIp = req.headers.get('x-real-ip')?.trim();
    if (realIp) return realIp;

    const forwarded = req.headers.get('x-forwarded-for');
    if (forwarded) {
      const ips = forwarded
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      for (let i = ips.length - 1; i >= 0; i--) {
        if (!isLoopbackIp(ips[i])) {
          return ips[i];
        }
      }
      if (ips.length > 0) {
        return ips[ips.length - 1];
      }
    }
  }

  if (socketIp) return socketIp;
  return 'local';
}

function getClientIdFromRequest(req: Request, url: URL, bodyClientId?: unknown): string | undefined {
  if (typeof bodyClientId === 'string' && bodyClientId.trim()) {
    return bodyClientId.trim().slice(0, 64);
  }
  const headerId = req.headers.get('x-client-id');
  if (headerId && headerId.trim()) {
    return headerId.trim().slice(0, 64);
  }
  const queryId = url.searchParams.get('clientId');
  if (queryId && queryId.trim()) {
    return queryId.trim().slice(0, 64);
  }
  return undefined;
}

async function readJsonBody<T extends Record<string, unknown>>(
  req: Request,
  maxBytes = DEFAULT_JSON_BODY_MAX_BYTES
): Promise<T> {
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new PayloadTooLargeError('Payload Too Large');
    }
  }

  let text = '';
  if (req.body) {
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new PayloadTooLargeError('Payload Too Large');
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    if (totalBytes > 0) {
      const combined = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }
      text = new TextDecoder().decode(combined);
    }
  } else {
    const raw = await req.text();
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
      throw new PayloadTooLargeError('Payload Too Large');
    }
    text = raw;
  }

  if (!text.trim()) {
    return {} as T;
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
    throw new StorageValidationError('Request body must be a JSON object');
  } catch (err) {
    if (err instanceof StorageValidationError) throw err;
    throw new StorageValidationError('Invalid JSON request body');
  }
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new StorageValidationError('Malformed URL path segment');
  }
}

export async function createTypoMarkServer(
  options: ServerOptions = {}
): Promise<TypoMarkServerInstance> {
  const startedAt = Date.now();
  const dataDir =
    options.dataDir ?? process.env.DATA_DIR ?? path.resolve(import.meta.dir, '.data');
  const oss =
    options.oss ??
    OssClient.fromEnv({
      localFallbackDir: path.join(dataDir, 'oss-fallback'),
    });

  // Dedicated OSS bucket for user-uploaded images & files (isolated from Markdown document bucket!)
  const mediaBucketName = (process.env.OSS_MEDIA_BUCKET || '').trim();
  const mediaOss =
    options.mediaOss ??
    (mediaBucketName && process.env.OSS_ACCESS_KEY_ID && process.env.OSS_ACCESS_KEY_SECRET
      ? new OssClient({
          endpoint: process.env.OSS_MEDIA_ENDPOINT || process.env.OSS_ENDPOINT || 'oss-cn-shanghai.aliyuncs.com',
          bucket: mediaBucketName,
          accessKeyId: process.env.OSS_ACCESS_KEY_ID,
          accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET,
          prefix: 'uploads',
          localFallbackDir: path.join(dataDir, 'oss-media-fallback'),
        })
      : null);
  const mediaPublicRead =
    options.mediaPublicRead ?? process.env.OSS_MEDIA_PUBLIC === 'true';

  const git = new GitWorkspaceHistory({
    oss,
    dataDir,
    ossPrefix: oss.prefix,
  });

  const storage = new DurableStorageEngine({
    oss,
    dataDir,
    retryIntervalMs: options.retryIntervalMs,
    revisionMinIntervalMs: options.revisionMinIntervalMs,
    revisionMinCharDelta: options.revisionMinCharDelta,
    threeWayMerge: (base, ours, theirs) => git.threeWayMerge(base, ours, theirs),
  });
  await storage.init();

  const auth = new AuthManager({
    oss,
    dataDir,
    ossPrefix: storage.ossPrefix,
    sessionSecret: options.sessionSecret,
    disableRateLimit: options.disableRateLimit,
    rateLimitMax: options.rateLimitMax,
    rateLimitWindowMs: options.rateLimitWindowMs,
    retryIntervalMs: options.retryIntervalMs,
  });
  await auth.init();

  const shares = new ShareManager({
    oss,
    dataDir,
    ossPrefix: storage.ossPrefix,
    disableRateLimit: options.disableRateLimit,
  });
  await shares.init();

  const ai = new AiService({
    oss,
    storage,
    dataDir,
    ossPrefix: storage.ossPrefix,
    masterSecret: auth.getMasterSecret(),
    disableRateLimit: options.disableRateLimit,
  });
  await ai.init();

  const whiteboards = new WhiteboardManager({
    oss,
    dataDir,
    ossPrefix: storage.ossPrefix,
  });

  const github = new GitHubService({
    oss,
    dataDir,
    ossPrefix: storage.ossPrefix,
    masterSecret: auth.getMasterSecret(),
    fetchImpl: options.githubFetchImpl,
  });
  await github.init();

  const resolvedStaticDir = (() => {
    const raw = (options.staticDir ?? process.env.STATIC_DIR ?? '').trim();
    if (!raw) return null;
    const abs = path.resolve(raw);
    return fs.existsSync(abs) && fs.statSync(abs).isDirectory() ? abs : null;
  })();

  const tryServeStaticAsset = async (
    req: Request,
    method: string,
    pathname: string
  ): Promise<Response | null> => {
    if (!resolvedStaticDir) return null;
    if (method !== 'GET' && method !== 'HEAD') return null;
    if (
      pathname.startsWith('/api/') ||
      pathname === '/api' ||
      pathname.startsWith('/mcp') ||
      pathname.startsWith('/oauth/') ||
      pathname.startsWith('/.well-known/')
    ) {
      return null;
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      return null;
    }
    if (decodedPath.includes('\0')) return null;

    const relativePath = decodedPath.replace(/^\/+/, '');
    const candidate = path.resolve(resolvedStaticDir, relativePath || 'index.html');
    const isInside =
      candidate === resolvedStaticDir ||
      candidate.startsWith(`${resolvedStaticDir}${path.sep}`);
    if (!isInside) return null;

    let targetPath: string | null = null;
    let isFallbackHtml = false;
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        targetPath = candidate;
      } else if (!path.extname(relativePath)) {
        const indexPath = path.join(resolvedStaticDir, 'index.html');
        if (fs.existsSync(indexPath) && fs.statSync(indexPath).isFile()) {
          targetPath = indexPath;
          isFallbackHtml = true;
        }
      }
    } catch {
      return null;
    }

    if (!targetPath) return null;

    const bunFile = Bun.file(targetPath);
    const isHashedAsset = pathname.startsWith('/assets/');
    const isSwOrHtml =
      isFallbackHtml ||
      pathname === '/' ||
      pathname === '/index.html' ||
      pathname === '/sw.js' ||
      pathname === '/manifest.webmanifest';

    const headers: Record<string, string> = {
      ...SECURITY_HEADERS,
      'Content-Type': bunFile.type || 'application/octet-stream',
      'Cache-Control': isHashedAsset
        ? 'public, max-age=31536000, immutable'
        : isSwOrHtml
          ? 'no-cache'
          : 'public, max-age=3600',
    };
    if (req.headers.get('origin')) {
      Object.assign(headers, corsHeaders(req));
    }
    if (method === 'HEAD') {
      return new Response(null, { status: 200, headers });
    }
    return new Response(bunFile, { status: 200, headers });
  };

  const events = new SseEventHub(options.heartbeatIntervalMs ?? 25_000);
  const rawBroadcast = events.broadcast.bind(events);
  events.broadcast = (workspaceId, event, data) => {
    if (
      event === 'doc.created' ||
      event === 'doc.updated' ||
      event === 'doc.deleted' ||
      event === 'doc.restored'
    ) {
      ai.markWorkspaceDirty(workspaceId);
    }
    return rawBroadcast(workspaceId, event, data);
  };
  const exportsQueue = new ExportQueueService({
    storage,
    events,
    git,
    dataDir,
  });
  await exportsQueue.init();

  const backups = new BackupService({
    oss,
    dataDir,
    ossPrefix: storage.ossPrefix,
    tickIntervalMs: options.backupTickIntervalMs,
    onAfterRestore: async (workspaceIds, mode) => {
      await auth.reloadFromStorage();
      await storage.reloadFromStorage();
      await git.resetAfterRestore(mode === 'replace' ? undefined : workspaceIds);
    },
  });
  await backups.init();

  const mcpHandler = new McpServerHandler({
    storage,
    auth,
    events,
    exports: exportsQueue,
  });

  const port = options.port ?? (Number(process.env.PORT) || 18100);
  const hostname = options.hostname ?? process.env.HOST ?? '0.0.0.0';

  const requireAuthWithScope = (req: Request, requiredScope?: ApiTokenScope): AuthContext => {
    const ctx = auth.authenticateRequestWithScopes(req);
    if (!ctx) {
      throw new AuthError(401, 'Authentication required');
    }
    if (requiredScope && !ctx.scopes.includes(requiredScope)) {
      throw new AuthError(403, `Token lacks required "${requiredScope}" scope`);
    }
    return ctx;
  };

  const requireAuth = (req: Request, requiredScope?: ApiTokenScope): StoredUser =>
    requireAuthWithScope(req, requiredScope).user;

  const requireAdmin = (req: Request): StoredUser => {
    const user = requireAuth(req);
    if (user.role !== 'admin') {
      throw new AuthError(403, 'Admin privileges required');
    }
    return user;
  };

  const handleRequest = async (
    req: Request,
    bunServer: ReturnType<typeof Bun.serve>
  ): Promise<Response> => {
    const url = new URL(req.url);
    const method = req.method.toUpperCase();
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    // Standard MCP Streamable HTTP + RFC 9728 / RFC 8414 / OAuth 2.1 PKCE endpoints
    const mcpResponse = await mcpHandler.handleRequest(req, url);
    if (mcpResponse) {
      return mcpResponse;
    }

    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...SECURITY_HEADERS,
          ...buildCorsHeaders(req),
        },
      });
    }

    // CSRF defense-in-depth for non-Bearer state-changing API requests
    if (
      pathname.startsWith('/api/v1/') &&
      (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
      !auth.extractBearerToken(req)
    ) {
      const origin = req.headers.get('origin');
      if (origin && !isAllowedOrigin(origin, req)) {
        return jsonResponse(req, { error: 'Cross-origin request blocked' }, 403);
      }
      const secFetchSite = (req.headers.get('sec-fetch-site') ?? '').trim().toLowerCase();
      if (secFetchSite === 'cross-site') {
        return jsonResponse(req, { error: 'Cross-origin request blocked' }, 403);
      }
    }

    try {
      // ---- Public: Health ----
      if (method === 'GET' && pathname === '/api/v1/health') {
        return jsonResponse(req, {
          ok: true,
          storage: oss.isCloudEnabled ? 'oss' : 'local',
          bucket: oss.isCloudEnabled ? oss.bucket : null,
          mediaBucket: mediaOss?.isCloudEnabled ? mediaOss.bucket : null,
          mediaPublicRead,
          prefix: storage.ossPrefix,
          pendingOssWrites: storage.getPendingOssWriteCount(),
          sseConnections: events.getTotalConnections(),
          uptime: Math.floor((Date.now() - startedAt) / 1000),
          authRequired: true,
          needsSetup: auth.needsSetup(),
        });
      }

      // ---- Public: Anonymous Shared Document Reader & Scoped Assets ----
      if (pathname.startsWith('/api/v1/public/shares/')) {
        const rest = pathname.slice('/api/v1/public/shares/'.length).split('/');
        const shareToken = safeDecodeSegment(rest[0] ?? '');
        if (!shareToken || shareToken.includes('/')) {
          return jsonResponse(req, { error: 'Share link not found' }, 404);
        }

        const lookup = shares.getActiveRecordByToken(shareToken);
        if (lookup.status === 'not_found') {
          return jsonResponse(req, { error: 'Share link not found or revoked' }, 404);
        }
        if (lookup.status === 'expired') {
          return jsonResponse(req, { error: 'Share link has expired', expired: true }, 410);
        }

        const { record } = lookup;
        const doc = await storage.getDoc(record.workspaceId, record.docId);
        if (!doc || doc.deletedAt) {
          return jsonResponse(req, { error: 'Shared document no longer exists' }, 404);
        }

        const clientIp = getClientIp(req, bunServer);

        // GET /api/v1/public/shares/:token/assets/:filename (strictly scoped to referenced assets)
        if (rest.length === 3 && rest[1] === 'assets' && method === 'GET') {
          const filename = safeDecodeSegment(rest[2] ?? '');
          if (!isAssetReferencedInMarkdown(doc.content, filename)) {
            return jsonResponse(req, { error: 'Asset not found' }, 404);
          }
          if (record.passcodeHash) {
            const supplied =
              req.headers.get('x-share-passcode') ?? url.searchParams.get('passcode');
            const verified = shares.verifyPasscode(record, supplied, clientIp);
            if (!verified.ok) {
              return jsonResponse(
                req,
                { error: verified.rateLimited ? 'Too many passcode attempts' : 'Passcode required' },
                verified.rateLimited ? 429 : 403
              );
            }
          }
          const asset = await storage.getAsset(record.workspaceId, filename);
          if (!asset) {
            return jsonResponse(req, { error: 'Asset not found' }, 404);
          }
          const assetHeaders: Record<string, string> = {
            'Content-Type': asset.contentType,
            'Content-Length': String(asset.bytes.byteLength),
            'Cache-Control': 'public, max-age=3600',
            ...SECURITY_HEADERS,
            'Content-Security-Policy': "default-src 'none'; sandbox",
            ...buildCorsHeaders(req),
          };
          if (isActiveAsset(asset.contentType, filename)) {
            assetHeaders['Content-Disposition'] = 'attachment';
          }
          return new Response(Buffer.from(asset.bytes), {
            status: 200,
            headers: assetHeaders,
          });
        }

        // POST /api/v1/public/shares/:token/verify (passcode unlock)
        if (rest.length === 2 && rest[1] === 'verify' && method === 'POST') {
          const body = await readJsonBody<{ passcode?: string }>(req);
          const supplied = typeof body.passcode === 'string' ? body.passcode : '';
          const verified = shares.verifyPasscode(record, supplied, clientIp);
          if (!verified.ok) {
            return jsonResponse(
              req,
              {
                error: verified.rateLimited
                  ? 'Too many attempts. Please try again later.'
                  : 'Invalid passcode',
                requiresPasscode: true,
              },
              verified.rateLimited ? 429 : 403,
              { 'Cache-Control': 'no-store' }
            );
          }
          const viewCount = await shares.incrementViewCount(record.token);
          const cleanContent = sanitizeSharedMarkdown(doc.content, record.token);
          return jsonResponse(
            req,
            {
              requiresPasscode: false,
              token: record.token,
              title: doc.title,
              tags: doc.tags,
              content: cleanContent,
              authorName: record.authorName,
              createdAt: doc.createdAt,
              updatedAt: doc.updatedAt,
              expiresAt: record.expiresAt,
              allowDownload: record.allowDownload,
              viewCount,
            },
            200,
            { 'Cache-Control': 'no-store' }
          );
        }

        // GET /api/v1/public/shares/:token
        if (rest.length === 1 && method === 'GET') {
          if (record.passcodeHash) {
            const supplied = req.headers.get('x-share-passcode');
            if (!supplied) {
              return jsonResponse(
                req,
                {
                  requiresPasscode: true,
                  token: record.token,
                  title: doc.title,
                  authorName: record.authorName,
                  updatedAt: doc.updatedAt,
                  expiresAt: record.expiresAt,
                },
                200,
                { 'Cache-Control': 'no-store' }
              );
            }
            const verified = shares.verifyPasscode(record, supplied, clientIp);
            if (!verified.ok) {
              return jsonResponse(
                req,
                {
                  error: verified.rateLimited
                    ? 'Too many attempts. Please try again later.'
                    : 'Invalid passcode',
                  requiresPasscode: true,
                },
                verified.rateLimited ? 429 : 403,
                { 'Cache-Control': 'no-store' }
              );
            }
          }

          const viewCount = await shares.incrementViewCount(record.token);
          const cleanContent = sanitizeSharedMarkdown(doc.content, record.token);
          return jsonResponse(
            req,
            {
              requiresPasscode: false,
              token: record.token,
              title: doc.title,
              tags: doc.tags,
              content: cleanContent,
              authorName: record.authorName,
              createdAt: doc.createdAt,
              updatedAt: doc.updatedAt,
              expiresAt: record.expiresAt,
              allowDownload: record.allowDownload,
              viewCount,
            },
            200,
            { 'Cache-Control': 'no-store' }
          );
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      // ---- Authenticated: List All Active Shares in Workspace ----
      if (pathname === '/api/v1/shares' && method === 'GET') {
        const sessionUser = requireAuth(req, 'read');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        return jsonResponse(req, { shares: shares.listShares(ws) });
      }

      // ---- Public: Auth Status & Session Lifecycle ----
      if (method === 'GET' && pathname === '/api/v1/auth/me') {
        const sessionUser = auth.authenticateRequest(req);
        return jsonResponse(
          req,
          {
            authenticated: Boolean(sessionUser),
            needsSetup: auth.needsSetup(),
            allowRegistration: auth.getConfig().allowRegistration,
            user: sessionUser ? toPublicUser(sessionUser) : null,
          },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (method === 'POST' && pathname === '/api/v1/auth/register') {
        auth.enforceRateLimit(`auth:${getClientIp(req, bunServer)}`);
        const body = await readJsonBody<{
          username?: unknown;
          password?: unknown;
          displayName?: unknown;
        }>(req, AUTH_JSON_BODY_MAX_BYTES);
        const { user, token } = await auth.register({
          username: body.username,
          password: body.password,
          displayName: body.displayName,
        });
        return jsonResponse(
          req,
          { user, needsSetup: false },
          201,
          {
            'Set-Cookie': buildSessionCookie(token, isSecureRequest(req, url)),
            'Cache-Control': 'no-store',
          }
        );
      }

      if (method === 'POST' && pathname === '/api/v1/auth/login') {
        auth.enforceRateLimit(`auth:${getClientIp(req, bunServer)}`);
        const body = await readJsonBody<{
          username?: unknown;
          password?: unknown;
        }>(req, AUTH_JSON_BODY_MAX_BYTES);
        const { user, token } = await auth.login({
          username: body.username,
          password: body.password,
        });
        return jsonResponse(
          req,
          { user },
          200,
          {
            'Set-Cookie': buildSessionCookie(token, isSecureRequest(req, url)),
            'Cache-Control': 'no-store',
          }
        );
      }

      if (method === 'POST' && pathname === '/api/v1/auth/logout') {
        const token = auth.extractSessionToken(req);
        await auth.revokeSessionToken(token);
        return jsonResponse(
          req,
          { ok: true },
          200,
          {
            'Set-Cookie': buildClearSessionCookie(isSecureRequest(req, url)),
            'Cache-Control': 'no-store',
          }
        );
      }

      // ---- Authenticated User Profile & Password ----
      if (method === 'PATCH' && pathname === '/api/v1/auth/profile') {
        const sessionUser = requireAuth(req);
        const body = await readJsonBody<{ displayName?: unknown }>(req, AUTH_JSON_BODY_MAX_BYTES);
        const user = await auth.updateProfile(sessionUser.id, {
          displayName: body.displayName,
        });
        return jsonResponse(req, { user }, 200, { 'Cache-Control': 'no-store' });
      }

      if (method === 'POST' && pathname === '/api/v1/auth/password') {
        const sessionUser = requireAuth(req);
        const clientIp = getClientIp(req, bunServer);
        auth.enforceRateLimit(`password:${clientIp}`);
        auth.enforceRateLimit(`password-user:${sessionUser.id}`);
        const body = await readJsonBody<{
          currentPassword?: unknown;
          newPassword?: unknown;
        }>(req, AUTH_JSON_BODY_MAX_BYTES);
        const { user, token } = await auth.changePassword(sessionUser.id, {
          currentPassword: body.currentPassword,
          newPassword: body.newPassword,
        });
        return jsonResponse(
          req,
          { user, ok: true },
          200,
          {
            'Set-Cookie': buildSessionCookie(token, isSecureRequest(req, url)),
            'Cache-Control': 'no-store',
          }
        );
      }

      // ---- Admin-Only Routes ----
      if (pathname === '/api/v1/admin/users') {
        requireAdmin(req);

        if (method === 'GET') {
          return jsonResponse(
            req,
            {
              users: auth.listUsers(),
              allowRegistration: auth.getConfig().allowRegistration,
            },
            200,
            { 'Cache-Control': 'no-store' }
          );
        }

        if (method === 'POST') {
          const body = await readJsonBody<{
            username?: unknown;
            password?: unknown;
            displayName?: unknown;
            role?: unknown;
          }>(req);
          const user = await auth.adminCreateUser({
            username: body.username,
            password: body.password,
            displayName: body.displayName,
            role: body.role,
          });
          return jsonResponse(req, { user }, 201, { 'Cache-Control': 'no-store' });
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname.startsWith('/api/v1/admin/users/')) {
        const adminUser = requireAdmin(req);
        const targetId = safeDecodeSegment(pathname.slice('/api/v1/admin/users/'.length));
        if (!targetId || targetId.includes('/')) {
          const staticResp = await tryServeStaticAsset(req, method, pathname);
      if (staticResp) return staticResp;

      return jsonResponse(req, { error: 'Not found' }, 404);
        }

        if (method === 'PATCH') {
          const body = await readJsonBody<{
            displayName?: unknown;
            role?: unknown;
            disabled?: unknown;
            password?: unknown;
          }>(req);
          const { user, sessionsRevoked } = await auth.adminUpdateUser(targetId, {
            displayName: body.displayName,
            role: body.role,
            disabled: body.disabled,
            password: body.password,
          });
          if (sessionsRevoked) {
            events.disconnectWorkspace(user.workspaceId);
          }
          return jsonResponse(req, { user }, 200, { 'Cache-Control': 'no-store' });
        }

        if (method === 'DELETE') {
          const deleted = await auth.adminDeleteUser(adminUser.id, targetId);
          events.disconnectWorkspace(deleted.workspaceId);
          return jsonResponse(req, { ok: true, id: deleted.id }, 200, {
            'Cache-Control': 'no-store',
          });
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname === '/api/v1/admin/settings') {
        requireAdmin(req);

        if (method === 'GET') {
          return jsonResponse(req, auth.getConfig(), 200, { 'Cache-Control': 'no-store' });
        }

        if (method === 'PATCH') {
          const body = await readJsonBody<{ allowRegistration?: unknown }>(req);
          const config = await auth.updateSettings({
            allowRegistration: body.allowRegistration,
          });
          return jsonResponse(req, config, 200, { 'Cache-Control': 'no-store' });
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      // ---- Admin Complete System Export & Full Restore/Import ----
      if (pathname === '/api/v1/admin/system/export') {
        const admin = requireAdmin(req);
        if (method === 'GET' || method === 'POST') {
          let includeRevisions = url.searchParams.get('includeRevisions') !== 'false';
          let includeGitBundles = url.searchParams.get('includeGitBundles') !== 'false';
          let includeAssets = url.searchParams.get('includeAssets') !== 'false';
          let saveToOss = url.searchParams.get('saveToOss') === 'true';

          if (method === 'POST') {
            const contentType = req.headers.get('content-type') || '';
            if (contentType.includes('application/json')) {
              const body = await readJsonBody<{
                includeRevisions?: boolean;
                includeGitBundles?: boolean;
                includeAssets?: boolean;
                saveToOss?: boolean;
              }>(req, AUTH_JSON_BODY_MAX_BYTES);
              if (typeof body.includeRevisions === 'boolean') includeRevisions = body.includeRevisions;
              if (typeof body.includeGitBundles === 'boolean') includeGitBundles = body.includeGitBundles;
              if (typeof body.includeAssets === 'boolean') includeAssets = body.includeAssets;
              if (typeof body.saveToOss === 'boolean') saveToOss = body.saveToOss;
            }
          }

          const exported = await backups.exportFullSystemArchive({
            includeRevisions,
            includeGitBundles,
            includeAssets,
            saveToOss,
            triggeredBy: admin.username,
          });

          return new Response(new Uint8Array(exported.data), {
            status: 200,
            headers: {
              'Content-Type': 'application/zip',
              'Content-Length': String(exported.data.byteLength),
              'Content-Disposition': `attachment; filename="${exported.filename}"`,
              'X-Backup-Id': exported.id,
              'X-Backup-Sha256': exported.sha256,
              'Cache-Control': 'no-store',
              ...SECURITY_HEADERS,
              ...buildCorsHeaders(req),
            },
          });
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname === '/api/v1/admin/system/import') {
        const admin = requireAdmin(req);
        if (method === 'POST') {
          let mode: SystemImportMode =
            url.searchParams.get('mode') === 'merge' ? 'merge' : 'replace';
          let createSafetyBackup =
            url.searchParams.get('createSafetyBackup') !== 'false';
          let zipBytes: Uint8Array;

          const contentType = (req.headers.get('content-type') || '').toLowerCase();
          if (contentType.includes('multipart/form-data')) {
            const form = await req.formData();
            const fileField = form.get('file');
            if (!(fileField instanceof Blob)) {
              throw new BackupValidationError('Missing "file" ZIP upload in multipart form');
            }
            const modeField = form.get('mode');
            if (modeField === 'merge' || modeField === 'replace') {
              mode = modeField;
            }
            const safetyField = form.get('createSafetyBackup');
            if (safetyField === 'false') {
              createSafetyBackup = false;
            } else if (safetyField === 'true') {
              createSafetyBackup = true;
            }
            zipBytes = new Uint8Array(await fileField.arrayBuffer());
          } else {
            zipBytes = new Uint8Array(await req.arrayBuffer());
          }

          const result = await backups.importFullSystemArchive(zipBytes, {
            mode,
            createSafetyBackup,
            triggeredBy: admin.username,
          });
          return jsonResponse(
            req,
            { ...result, ...backups.getOverview() },
            200,
            { 'Cache-Control': 'no-store' }
          );
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      // ---- Admin Scheduled Server Backups to OSS ----
      if (pathname === '/api/v1/admin/backups') {
        requireAdmin(req);
        if (method === 'GET') {
          return jsonResponse(req, backups.getOverview(), 200, {
            'Cache-Control': 'no-store',
          });
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname === '/api/v1/admin/backups/config') {
        requireAdmin(req);
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody<Partial<BackupConfig>>(req, AUTH_JSON_BODY_MAX_BYTES);
          const overview = await backups.updateConfig(body);
          return jsonResponse(req, overview, 200, { 'Cache-Control': 'no-store' });
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname === '/api/v1/admin/backups/run') {
        const admin = requireAdmin(req);
        if (method === 'POST') {
          try {
            const backup = await backups.runBackup('manual', admin.username);
            return jsonResponse(
              req,
              { backup, ...backups.getOverview() },
              201,
              { 'Cache-Control': 'no-store' }
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Backup failed';
            const status = msg.includes('already running') ? 409 : 500;
            return jsonResponse(req, { error: msg, ...backups.getOverview() }, status, {
              'Cache-Control': 'no-store',
            });
          }
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname.startsWith('/api/v1/admin/backups/')) {
        const admin = requireAdmin(req);
        const rest = pathname.slice('/api/v1/admin/backups/'.length);

        if (rest.endsWith('/restore')) {
          if (method !== 'POST') {
            return jsonResponse(req, { error: 'Method not allowed' }, 405);
          }
          const backupId = safeDecodeSegment(rest.slice(0, -'/restore'.length));
          let mode: SystemImportMode = 'replace';
          let createSafetyBackup = true;
          const contentType = (req.headers.get('content-type') || '').toLowerCase();
          if (contentType.includes('application/json')) {
            const body = await readJsonBody<{
              mode?: SystemImportMode;
              createSafetyBackup?: boolean;
            }>(req, AUTH_JSON_BODY_MAX_BYTES);
            if (body.mode === 'merge' || body.mode === 'replace') mode = body.mode;
            if (typeof body.createSafetyBackup === 'boolean') {
              createSafetyBackup = body.createSafetyBackup;
            }
          }
          const result = await backups.restoreFromBackupId(backupId, {
            mode,
            createSafetyBackup,
            triggeredBy: admin.username,
          });
          return jsonResponse(
            req,
            { ...result, ...backups.getOverview() },
            200,
            { 'Cache-Control': 'no-store' }
          );
        }

        if (rest.endsWith('/download')) {
          if (method !== 'GET') {
            return jsonResponse(req, { error: 'Method not allowed' }, 405);
          }
          const backupId = safeDecodeSegment(rest.slice(0, -'/download'.length));
          const archive = await backups.getBackupArchive(backupId);
          if (!archive) {
            return jsonResponse(req, { error: 'Backup not found' }, 404, {
              'Cache-Control': 'no-store',
            });
          }
          return new Response(new Uint8Array(archive.data), {
            status: 200,
            headers: {
              'Content-Type': 'application/zip',
              'Content-Length': String(archive.data.byteLength),
              'Content-Disposition': `attachment; filename="${archive.record.filename}"`,
              'Cache-Control': 'no-store',
              ...SECURITY_HEADERS,
              ...buildCorsHeaders(req),
            },
          });
        }

        const backupId = safeDecodeSegment(rest);
        if (method === 'DELETE') {
          const deleted = await backups.deleteBackup(backupId);
          if (!deleted) {
            return jsonResponse(req, { error: 'Backup not found' }, 404, {
              'Cache-Control': 'no-store',
            });
          }
          return jsonResponse(req, { deleted: true, ...backups.getOverview() }, 200, {
            'Cache-Control': 'no-store',
          });
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      // ---- Admin AI Configuration Control Plane (Providers, Models, Capability Slots & RAG Index) ----
      if (pathname === '/api/v1/admin/ai/config') {
        const admin = requireAdmin(req);
        if (method === 'GET') {
          const ws = validateWorkspaceId(admin.workspaceId);
          return jsonResponse(
            req,
            {
              config: ai.getPublicConfig(),
              ragStats: ai.getWorkspaceRagStats(ws),
            },
            200,
            { 'Cache-Control': 'no-store' }
          );
        }
        if (method === 'PUT' || method === 'PATCH') {
          const body = await readJsonBody<{
            enabled?: boolean;
            allowLocalUrls?: boolean;
            slots?: Partial<Record<AiSlotRole, Partial<AiSlotBinding>>>;
          }>(req, AUTH_JSON_BODY_MAX_BYTES);
          try {
            const config = await ai.updateGlobalSettings(body);
            return jsonResponse(req, { config }, 200, { 'Cache-Control': 'no-store' });
          } catch (err) {
            return jsonResponse(
              req,
              { error: err instanceof Error ? err.message : 'Invalid AI config' },
              400,
              { 'Cache-Control': 'no-store' }
            );
          }
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname === '/api/v1/admin/ai/providers') {
        requireAdmin(req);
        if (method === 'POST') {
          const body = await readJsonBody<{
            name: string;
            protocol: 'openai-compatible' | 'anthropic' | 'gemini' | 'ollama';
            baseUrl: string;
            apiKey?: string;
            customHeaders?: Record<string, string>;
            timeoutMs?: number;
            enabled?: boolean;
          }>(req, AUTH_JSON_BODY_MAX_BYTES);
          try {
            const provider = await ai.createProvider(body);
            return jsonResponse(
              req,
              { provider, config: ai.getPublicConfig() },
              201,
              { 'Cache-Control': 'no-store' }
            );
          } catch (err) {
            return jsonResponse(
              req,
              { error: err instanceof Error ? err.message : 'Failed to create provider' },
              400,
              { 'Cache-Control': 'no-store' }
            );
          }
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname.startsWith('/api/v1/admin/ai/providers/')) {
        requireAdmin(req);
        const rest = pathname.slice('/api/v1/admin/ai/providers/'.length);

        if (rest.endsWith('/test')) {
          if (method !== 'POST') return jsonResponse(req, { error: 'Method not allowed' }, 405);
          const providerId = safeDecodeSegment(rest.slice(0, -'/test'.length));
          try {
            const result = await ai.testProvider(providerId);
            return jsonResponse(req, result, 200, { 'Cache-Control': 'no-store' });
          } catch (err) {
            return jsonResponse(
              req,
              { ok: false, latencyMs: 0, error: err instanceof Error ? err.message : 'Test failed' },
              404,
              { 'Cache-Control': 'no-store' }
            );
          }
        }

        if (rest.endsWith('/models/fetch')) {
          if (method !== 'POST') return jsonResponse(req, { error: 'Method not allowed' }, 405);
          const providerId = safeDecodeSegment(rest.slice(0, -'/models/fetch'.length));
          try {
            const models = await ai.fetchProviderModels(providerId);
            return jsonResponse(req, { models }, 200, { 'Cache-Control': 'no-store' });
          } catch (err) {
            return jsonResponse(
              req,
              { error: err instanceof Error ? err.message : 'Failed to fetch remote models' },
              502,
              { 'Cache-Control': 'no-store' }
            );
          }
        }

        const providerId = safeDecodeSegment(rest);
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody<{
            name?: string;
            protocol?: 'openai-compatible' | 'anthropic' | 'gemini' | 'ollama';
            baseUrl?: string;
            apiKey?: string;
            customHeaders?: Record<string, string>;
            timeoutMs?: number;
            enabled?: boolean;
          }>(req, AUTH_JSON_BODY_MAX_BYTES);
          try {
            const provider = await ai.updateProvider(providerId, body);
            return jsonResponse(
              req,
              { provider, config: ai.getPublicConfig() },
              200,
              { 'Cache-Control': 'no-store' }
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to update provider';
            return jsonResponse(req, { error: msg }, msg === 'Provider not found' ? 404 : 400, {
              'Cache-Control': 'no-store',
            });
          }
        }

        if (method === 'DELETE') {
          const deleted = await ai.deleteProvider(providerId);
          if (!deleted) {
            return jsonResponse(req, { error: 'Provider not found' }, 404, {
              'Cache-Control': 'no-store',
            });
          }
          return jsonResponse(
            req,
            { deleted: true, config: ai.getPublicConfig() },
            200,
            { 'Cache-Control': 'no-store' }
          );
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname === '/api/v1/admin/ai/models') {
        requireAdmin(req);
        if (method === 'POST') {
          const body = await readJsonBody<{
            providerId: string;
            modelId: string;
            label?: string;
            capabilities?: Array<'completion' | 'chat' | 'embedding' | 'rerank'>;
            contextWindow?: number;
            maxOutputTokens?: number;
            dimensions?: number;
            supportsFim?: boolean;
            enabled?: boolean;
          }>(req, AUTH_JSON_BODY_MAX_BYTES);
          try {
            const model = await ai.createModel(body);
            return jsonResponse(
              req,
              { model, config: ai.getPublicConfig() },
              201,
              { 'Cache-Control': 'no-store' }
            );
          } catch (err) {
            return jsonResponse(
              req,
              { error: err instanceof Error ? err.message : 'Failed to create model' },
              400,
              { 'Cache-Control': 'no-store' }
            );
          }
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname.startsWith('/api/v1/admin/ai/models/')) {
        requireAdmin(req);
        const modelId = safeDecodeSegment(pathname.slice('/api/v1/admin/ai/models/'.length));
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody<{
            providerId?: string;
            modelId?: string;
            label?: string;
            capabilities?: Array<'completion' | 'chat' | 'embedding' | 'rerank'>;
            contextWindow?: number;
            maxOutputTokens?: number;
            dimensions?: number;
            supportsFim?: boolean;
            enabled?: boolean;
          }>(req, AUTH_JSON_BODY_MAX_BYTES);
          try {
            const model = await ai.updateModel(modelId, body);
            return jsonResponse(
              req,
              { model, config: ai.getPublicConfig() },
              200,
              { 'Cache-Control': 'no-store' }
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to update model';
            return jsonResponse(req, { error: msg }, msg === 'Model not found' ? 404 : 400, {
              'Cache-Control': 'no-store',
            });
          }
        }
        if (method === 'DELETE') {
          const deleted = await ai.deleteModel(modelId);
          if (!deleted) {
            return jsonResponse(req, { error: 'Model not found' }, 404, {
              'Cache-Control': 'no-store',
            });
          }
          return jsonResponse(
            req,
            { deleted: true, config: ai.getPublicConfig() },
            200,
            { 'Cache-Control': 'no-store' }
          );
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname === '/api/v1/admin/ai/rag/reindex' && method === 'POST') {
        const admin = requireAdmin(req);
        const ws = validateWorkspaceId(admin.workspaceId);
        const ragStats = await ai.reindexWorkspace(ws);
        return jsonResponse(req, { ragStats }, 200, { 'Cache-Control': 'no-store' });
      }

      // ---- Authenticated User AI Status & Multi-Candidate Inline Completion (Strictly Workspace-Isolated) ----
      if (pathname === '/api/v1/ai/status' && method === 'GET') {
        const sessionUser = requireAuth(req, 'read');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        return jsonResponse(
          req,
          {
            status: ai.getUserStatus(),
            ragStats: ai.getWorkspaceRagStats(ws),
          },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (pathname === '/api/v1/ai/rag/reindex' && method === 'POST') {
        const sessionUser = requireAuth(req, 'write');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const ragStats = await ai.reindexWorkspace(ws);
        return jsonResponse(req, { ragStats }, 200, { 'Cache-Control': 'no-store' });
      }

      if (pathname === '/api/v1/ai/complete' && method === 'POST') {
        const sessionUser = requireAuth(req, 'read');
        const ws = validateWorkspaceId(sessionUser.workspaceId);

        const rate = ai.checkUserRateLimit(sessionUser.id);
        if (!rate.allowed) {
          return jsonResponse(
            req,
            { error: 'AI 请求过于频繁，请稍后再试' },
            429,
            {
              'Cache-Control': 'no-store',
              'Retry-After': String(rate.retryAfterSec ?? 15),
            }
          );
        }

        const body = await readJsonBody<InlineCompletionRequest>(req, 256 * 1024);
        const reqPayload: InlineCompletionRequest = {
          docId: typeof body.docId === 'string' ? body.docId : undefined,
          docTitle: typeof body.docTitle === 'string' ? body.docTitle.slice(0, 160) : undefined,
          folder: typeof body.folder === 'string' ? body.folder.slice(0, 160) : undefined,
          tags: Array.isArray(body.tags)
            ? body.tags.filter((t): t is string => typeof t === 'string').slice(0, 20)
            : undefined,
          prefix: typeof body.prefix === 'string' ? body.prefix.slice(-4000) : '',
          suffix: typeof body.suffix === 'string' ? body.suffix.slice(0, 1500) : '',
          candidateCount:
            typeof body.candidateCount === 'number'
              ? Math.max(1, Math.min(3, Math.round(body.candidateCount)))
              : 3,
          instruction:
            typeof body.instruction === 'string' ? body.instruction.slice(0, 600) : undefined,
          previousCandidate:
            typeof body.previousCandidate === 'string'
              ? body.previousCandidate.slice(0, 1200)
              : undefined,
          instructionHistory: Array.isArray(body.instructionHistory)
            ? body.instructionHistory
                .filter((x): x is string => typeof x === 'string')
                .slice(-6)
            : undefined,
          useKnowledgeBase: body.useKnowledgeBase !== false,
          stream: body.stream !== false,
        };

        if (reqPayload.stream === false) {
          let finalResult: {
            candidates: unknown[];
            sources: unknown[];
            modelLabel: string;
            latencyMs: number;
          } | null = null;
          let errMsg: string | null = null;

          for await (const ev of ai.streamInlineCompletion(ws, reqPayload, req.signal)) {
            if (ev.type === 'done') {
              finalResult = {
                candidates: ev.candidates,
                sources: ev.sources,
                modelLabel: ev.modelLabel,
                latencyMs: ev.latencyMs,
              };
            } else if (ev.type === 'error') {
              errMsg = ev.message;
            }
          }
          if (errMsg) {
            return jsonResponse(req, { error: errMsg }, 503, { 'Cache-Control': 'no-store' });
          }
          return jsonResponse(
            req,
            finalResult ?? { candidates: [], sources: [], modelLabel: '', latencyMs: 0 },
            200,
            { 'Cache-Control': 'no-store' }
          );
        }

        // Default: Zero-buffering SSE stream for instant live ghost text
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const sendEvent = (eventName: string, data: unknown) => {
              controller.enqueue(
                encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`)
              );
            };
            try {
              for await (const ev of ai.streamInlineCompletion(ws, reqPayload, req.signal)) {
                sendEvent(ev.type, ev);
              }
            } catch (err) {
              if (!req.signal.aborted) {
                sendEvent('error', {
                  type: 'error',
                  message: err instanceof Error ? err.message : 'AI completion failed',
                });
              }
            } finally {
              try {
                controller.close();
              } catch {
                // Already closed
              }
            }
          },
        });

        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
            ...SECURITY_HEADERS,
            ...buildCorsHeaders(req),
          },
        });
      }

      // ---- Authenticated: SSRF-safe OpenGraph Link Preview & Frame Embeddability ----
      if (method === 'GET' && pathname === '/api/v1/link-preview') {
        requireAuth(req, 'read');
        const targetUrl = (url.searchParams.get('url') ?? '').trim();
        if (!targetUrl) {
          return jsonResponse(req, { error: 'Missing url parameter' }, 400);
        }
        try {
          const preview = await fetchLinkPreview(targetUrl);
          return jsonResponse(req, { preview }, 200, {
            'Cache-Control': 'private, max-age=300',
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to inspect URL';
          return jsonResponse(req, { error: msg }, 400);
        }
      }

      // ---- Authenticated & Strictly Workspace-Isolated SSE Events ----
      if (method === 'GET' && pathname === '/api/v1/events') {
        const sessionUser = requireAuth(req);
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const clientId = getClientIdFromRequest(req, url);
        const stream = events.createStream(ws, clientId, req.signal);
        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
            ...SECURITY_HEADERS,
            ...buildCorsHeaders(req),
          },
        });
      }

      // ---- Authenticated & Strictly Workspace-Isolated User Preferences (OSS Persisted) ----
      if (pathname === '/api/v1/preferences') {
        if (method === 'GET') {
          const sessionUser = requireAuth(req, 'read');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          const preferences = await storage.getPreferences(ws);
          return jsonResponse(req, { preferences }, 200, { 'Cache-Control': 'no-store' });
        }

        if (method === 'PUT' || method === 'PATCH') {
          const sessionUser = requireAuth(req, 'write');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          const body = await readJsonBody<{
            settings?: Record<string, unknown>;
            locale?: unknown;
            customMotto?: unknown;
            livePptWidth?: unknown;
            pinnedDocIds?: unknown;
            favoriteDocIds?: unknown;
            workbench?: unknown;
            clientId?: string;
          }>(req, AUTH_JSON_BODY_MAX_BYTES);
          const clientId = getClientIdFromRequest(req, url, body.clientId);
          const preferences = await storage.savePreferences(ws, {
            settings: body.settings,
            locale: body.locale,
            customMotto: body.customMotto,
            livePptWidth: body.livePptWidth,
            pinnedDocIds: body.pinnedDocIds,
            favoriteDocIds: body.favoriteDocIds,
            workbench: body.workbench,
          });
          events.broadcast(ws, 'preferences.updated', { preferences, clientId });
          return jsonResponse(req, { preferences }, 200, { 'Cache-Control': 'no-store' });
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      // ---- Authenticated & Strictly Workspace-Isolated Docs Collection ----
      if (pathname === '/api/v1/docs') {
        if (method === 'GET') {
          const sessionUser = requireAuth(req, 'read');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          const includeTrash = url.searchParams.get('includeTrash') === 'true';
          const [docs, folders, tags] = await Promise.all([
            storage.listDocs(ws, includeTrash),
            storage.listFolders(ws),
            storage.listTags(ws),
          ]);
          return jsonResponse(req, { docs, folders, tags, syncedAt: Date.now() });
        }

        if (method === 'POST') {
          const sessionUser = requireAuth(req, 'write');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          const body = await readJsonBody<{
            id?: string;
            title?: string;
            folder?: string;
            tags?: string[];
            content?: string;
            clientId?: string;
          }>(req);
          const clientId = getClientIdFromRequest(req, url, body.clientId);

          if (body.content !== undefined && typeof body.content !== 'string') {
            throw new StorageValidationError('content must be a string');
          }

          const doc = await storage.createDoc(ws, {
            id: typeof body.id === 'string' ? body.id : undefined,
            title: typeof body.title === 'string' ? body.title : undefined,
            folder: typeof body.folder === 'string' ? body.folder : undefined,
            tags: Array.isArray(body.tags) ? body.tags : undefined,
            content: body.content ?? '',
            clientId,
          });

          events.broadcast(ws, 'doc.created', { doc, clientId });
          void git
            .commitDocument(ws, doc, {
              action: 'create',
              author: sessionUser.displayName || sessionUser.username,
            })
            .catch(() => {});
          return jsonResponse(req, { doc }, 201);
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      // ---- Folders CRUD (/api/v1/folders) ----
      if (pathname === '/api/v1/folders') {
        if (method === 'GET') {
          const sessionUser = requireAuth(req, 'read');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          const folders = await storage.listFolders(ws);
          return jsonResponse(req, { folders });
        }

        if (method === 'POST') {
          const sessionUser = requireAuth(req, 'write');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          const body = await readJsonBody<{ name?: string; clientId?: string }>(req);
          const clientId = getClientIdFromRequest(req, url, body.clientId);
          const folders = await storage.createFolder(ws, body.name ?? '');
          events.broadcast(ws, 'folders.updated', { folders, clientId });
          return jsonResponse(req, { folders }, 201);
        }

        if (method === 'PATCH') {
          const sessionUser = requireAuth(req, 'write');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          const body = await readJsonBody<{ from?: string; to?: string; clientId?: string }>(req);
          const clientId = getClientIdFromRequest(req, url, body.clientId);
          const result = await storage.renameFolder(ws, body.from ?? '', body.to ?? '');
          events.broadcast(ws, 'folders.updated', { folders: result.folders, clientId });
          for (const docMeta of result.updatedDocs) {
            const full = await storage.getDoc(ws, docMeta.id);
            if (full) {
              events.broadcast(ws, 'doc.updated', { doc: full, clientId });
            }
          }
          return jsonResponse(req, { folders: result.folders, updatedCount: result.updatedDocs.length });
        }

        if (method === 'DELETE') {
          const sessionUser = requireAuth(req, 'write');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          const body = await readJsonBody<{ name?: string; fallbackFolder?: string; clientId?: string }>(req);
          const targetName = body.name ?? url.searchParams.get('name') ?? '';
          const clientId = getClientIdFromRequest(req, url, body.clientId);
          const result = await storage.deleteFolder(ws, targetName, body.fallbackFolder ?? 'Notes');
          events.broadcast(ws, 'folders.updated', { folders: result.folders, clientId });
          for (const docMeta of result.movedDocs) {
            const full = await storage.getDoc(ws, docMeta.id);
            if (full) {
              events.broadcast(ws, 'doc.updated', { doc: full, clientId });
            }
          }
          return jsonResponse(req, { folders: result.folders, movedCount: result.movedDocs.length });
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      // ---- Tags & Search (/api/v1/tags, /api/v1/search) ----
      if (pathname === '/api/v1/tags' && method === 'GET') {
        const sessionUser = requireAuth(req, 'read');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const tags = await storage.listTags(ws);
        return jsonResponse(req, { tags });
      }

      if (pathname === '/api/v1/search' && method === 'GET') {
        const sessionUser = requireAuth(req, 'read');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const results = await storage.searchDocs(ws, {
          query: url.searchParams.get('q') ?? undefined,
          folder: url.searchParams.get('folder') ?? undefined,
          tag: url.searchParams.get('tag') ?? undefined,
          limit: Number(url.searchParams.get('limit') || '30') || 30,
        });
        return jsonResponse(req, { results });
      }

      // ---- Server Export Job Queue (/api/v1/exports) ----
      if (pathname === '/api/v1/exports') {
        if (method === 'GET') {
          const sessionUser = requireAuth(req, 'export');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          return jsonResponse(req, { jobs: exportsQueue.listJobs(ws) });
        }

        if (method === 'POST') {
          const sessionUser = requireAuth(req, 'export');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          const body = await readJsonBody<{
            format?: 'markdown' | 'git';
            scope?: 'all' | 'folder' | 'tag';
            folder?: string;
            tag?: string;
            includeAssets?: boolean;
          }>(req);
          const job = exportsQueue.enqueueExport({
            workspaceId: ws,
            createdBy: sessionUser.id,
            format: body.format === 'git' ? 'git' : 'markdown',
            scope: body.scope === 'folder' || body.scope === 'tag' ? body.scope : 'all',
            folder: typeof body.folder === 'string' ? body.folder : undefined,
            tag: typeof body.tag === 'string' ? body.tag : undefined,
            includeAssets: body.includeAssets !== false,
          });
          return jsonResponse(req, { job }, 202);
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname.startsWith('/api/v1/exports/')) {
        const sessionUser = requireAuth(req, 'export');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const rest = pathname.slice('/api/v1/exports/'.length).split('/');
        const jobId = safeDecodeSegment(rest[0] ?? '');

        if (rest.length === 1 && method === 'GET') {
          const job = exportsQueue.getJob(ws, jobId);
          if (!job) {
            return jsonResponse(req, { error: 'Export job not found' }, 404);
          }
          return jsonResponse(req, { job });
        }

        if (rest.length === 2 && rest[1] === 'download' && method === 'GET') {
          const result = await exportsQueue.readExportZip(ws, jobId);
          if (!result) {
            return jsonResponse(req, { error: 'Export archive not ready or expired' }, 404);
          }
          const encodedFilename = encodeURIComponent(result.filename);
          return new Response(Buffer.from(result.bytes), {
            status: 200,
            headers: {
              'Content-Type': 'application/zip',
              'Content-Length': String(result.bytes.byteLength),
              'Content-Disposition': `attachment; filename="${result.filename.replace(/"/g, '')}"; filename*=UTF-8''${encodedFilename}`,
              'Cache-Control': 'no-store',
              ...SECURITY_HEADERS,
              ...buildCorsHeaders(req),
            },
          });
        }

        const staticResp = await tryServeStaticAsset(req, method, pathname);
      if (staticResp) return staticResp;

      return jsonResponse(req, { error: 'Not found' }, 404);
      }

      // ---- ZIP Archive Import (/api/v1/import/zip) ----
      if (pathname === '/api/v1/import/zip' && method === 'POST') {
        const sessionUser = requireAuth(req, 'write');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const clientId = getClientIdFromRequest(req, url);
        const contentTypeHeader = (req.headers.get('content-type') || '').toLowerCase();

        let bytes: Uint8Array;
        if (contentTypeHeader.includes('multipart/form-data')) {
          const formData = await req.formData();
          const fileEntry = formData.get('file');
          if (!fileEntry || typeof fileEntry === 'string') {
            throw new StorageValidationError('Multipart field "file" (.zip) is required');
          }
          bytes = new Uint8Array(await (fileEntry as File).arrayBuffer());
        } else {
          bytes = new Uint8Array(await req.arrayBuffer());
        }

        const result = await exportsQueue.importZipArchive(ws, bytes, clientId);
        return jsonResponse(req, result, 201);
      }

      // ---- API / MCP Personal Access Tokens (/api/v1/tokens) ----
      // Require cookie auth so an AI Bearer token cannot mint/revoke other tokens
      if (pathname === '/api/v1/tokens') {
        const ctx = requireAuthWithScope(req);
        if (ctx.authMethod !== 'cookie') {
          throw new AuthError(403, 'Session authentication required to manage API tokens');
        }
        if (method === 'GET') {
          return jsonResponse(req, { tokens: auth.listApiTokens(ctx.user.id) });
        }
        if (method === 'POST') {
          const body = await readJsonBody<{
            name?: string;
            scopes?: string[];
            expiresInDays?: number | null;
          }>(req);
          const created = await auth.createApiToken(ctx.user.id, {
            name: body.name ?? '',
            scopes: body.scopes,
            expiresInDays: body.expiresInDays,
          });
          return jsonResponse(req, created, 201, { 'Cache-Control': 'no-store' });
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname.startsWith('/api/v1/tokens/')) {
        const rest = pathname.slice('/api/v1/tokens/'.length).split('/');
        const tokenId = safeDecodeSegment(rest[0] ?? '');

        if (rest.length === 2 && rest[1] === 'reveal' && method === 'POST') {
          const ctx = requireAuthWithScope(req);
          if (ctx.authMethod !== 'cookie') {
            throw new AuthError(403, 'Session authentication required to reveal API tokens');
          }
          const secret = auth.revealApiToken(ctx.user.id, tokenId);
          return jsonResponse(
            req,
            { id: tokenId, secret },
            200,
            { 'Cache-Control': 'no-store' }
          );
        }

        if (rest.length === 1 && method === 'DELETE') {
          const ctx = requireAuthWithScope(req);
          if (ctx.authMethod !== 'cookie') {
            throw new AuthError(403, 'Session authentication required to revoke API tokens');
          }
          await auth.revokeApiToken(ctx.user.id, tokenId);
          return jsonResponse(req, { ok: true, id: tokenId });
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      // ---- GitHub Account Binding & Repository Listing (/api/v1/github/*) ----
      if (pathname === '/api/v1/github/status' && method === 'GET') {
        const sessionUser = requireAuth(req, 'read');
        const publicOrigin = resolvePublicOrigin(req, url);
        return jsonResponse(req, github.getStatus(sessionUser.id, publicOrigin));
      }

      if (pathname === '/api/v1/github/oauth/start' && method === 'GET') {
        const ctx = requireAuthWithScope(req);
        if (ctx.authMethod !== 'cookie') {
          throw new AuthError(403, 'Session authentication required to bind GitHub via OAuth');
        }
        const publicOrigin = resolvePublicOrigin(req, url);
        const { authorizeUrl, callbackUrl } = github.createOAuthAuthorizeUrl(
          ctx.user.id,
          publicOrigin
        );
        if (url.searchParams.get('redirect') === '1') {
          return new Response(null, {
            status: 302,
            headers: {
              ...SECURITY_HEADERS,
              'Cache-Control': 'no-store',
              Location: authorizeUrl,
            },
          });
        }
        return jsonResponse(req, { authorizeUrl, callbackUrl });
      }

      if (pathname === '/api/v1/github/oauth/callback' && method === 'GET') {
        const publicOrigin = resolvePublicOrigin(req, url);
        const buildCallbackRedirect = (params: Record<string, string>) => {
          const qs = new URLSearchParams(params).toString();
          return new Response(null, {
            status: 302,
            headers: {
              ...SECURITY_HEADERS,
              'Cache-Control': 'no-store',
              Location: `${publicOrigin}/?${qs}`,
            },
          });
        };

        const oauthError = url.searchParams.get('error');
        if (oauthError) {
          const desc = url.searchParams.get('error_description') || oauthError;
          return buildCallbackRedirect({ github: 'error', reason: desc.slice(0, 180) });
        }

        const code = (url.searchParams.get('code') || '').trim();
        const state = (url.searchParams.get('state') || '').trim();
        if (!code || !state) {
          return buildCallbackRedirect({
            github: 'error',
            reason: 'Missing authorization code or state',
          });
        }

        const sessionUser = auth.authenticateRequest(req);
        if (!sessionUser) {
          return buildCallbackRedirect({
            github: 'error',
            reason: '请先登录账号后再完成 GitHub 绑定',
          });
        }

        try {
          await github.completeOAuthCallback({
            code,
            state,
            expectedUserId: sessionUser.id,
          });
          return buildCallbackRedirect({ github: 'connected' });
        } catch (cbErr) {
          const reason =
            cbErr instanceof Error ? cbErr.message : 'GitHub 授权回调失败';
          return buildCallbackRedirect({
            github: 'error',
            reason: reason.slice(0, 180),
          });
        }
      }

      if (pathname === '/api/v1/github/connect/token' && method === 'POST') {
        const ctx = requireAuthWithScope(req);
        if (ctx.authMethod !== 'cookie') {
          throw new AuthError(403, 'Session authentication required to bind GitHub');
        }
        const body = await readJsonBody<{ token?: unknown }>(req, AUTH_JSON_BODY_MAX_BYTES);
        const token = typeof body.token === 'string' ? body.token : '';
        const result = await github.connectWithToken(ctx.user.id, token);
        return jsonResponse(req, result);
      }

      if (pathname === '/api/v1/github/binding' && method === 'DELETE') {
        const ctx = requireAuthWithScope(req);
        if (ctx.authMethod !== 'cookie') {
          throw new AuthError(403, 'Session authentication required to unbind GitHub');
        }
        const result = await github.unbindUser(ctx.user.id);
        return jsonResponse(req, result);
      }

      if (pathname === '/api/v1/github/repos' && method === 'GET') {
        const sessionUser = requireAuth(req, 'read');
        const refresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
        const result = await github.getUserRepos(sessionUser.id, { refresh });
        return jsonResponse(req, result);
      }

      if (pathname === '/api/v1/github/repos/sync' && method === 'POST') {
        const sessionUser = requireAuth(req, 'write');
        const result = await github.syncUserBinding(sessionUser.id);
        return jsonResponse(req, result);
      }

      // ---- Admin GitHub OAuth App Configuration (/api/v1/admin/github/config) ----
      if (pathname === '/api/v1/admin/github/config') {
        requireAdmin(req);
        const publicOrigin = resolvePublicOrigin(req, url);
        if (method === 'GET') {
          return jsonResponse(req, {
            config: github.getPublicOAuthConfig(publicOrigin),
          });
        }
        if (method === 'PUT') {
          const body = await readJsonBody<{
            clientId?: unknown;
            clientSecret?: unknown;
            callbackUrl?: unknown;
          }>(req, AUTH_JSON_BODY_MAX_BYTES);
          const config = await github.saveAdminOAuthConfig({
            clientId: typeof body.clientId === 'string' ? body.clientId : '',
            clientSecret: typeof body.clientSecret === 'string' ? body.clientSecret : undefined,
            callbackUrl: typeof body.callbackUrl === 'string' ? body.callbackUrl : undefined,
          });
          return jsonResponse(req, { config });
        }
        if (method === 'DELETE') {
          const config = await github.clearAdminOAuthConfig();
          return jsonResponse(req, { config });
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      // ---- Strictly Isolated Excalidraw Whiteboards (/api/v1/whiteboards) ----
      // Stored separately from Markdown docs under workspaces/<ws>/whiteboards/ (Local WAL + OSS)
      if (pathname === '/api/v1/whiteboards') {
        const sessionUser = requireAuth(req, method === 'GET' ? 'read' : 'write');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        if (method === 'GET') {
          const boards = await whiteboards.list(ws);
          return jsonResponse(req, {
            boards,
            storageBackend: oss.isCloudEnabled ? 'oss' : 'local',
          });
        }
        if (method === 'POST') {
          const body = await readJsonBody<{
            title?: string;
            scene?: unknown;
            thumbnailSvg?: string;
          }>(req, 18 * 1024 * 1024);
          const board = await whiteboards.create(ws, body);
          return jsonResponse(req, { board }, 201);
        }
        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      if (pathname.startsWith('/api/v1/whiteboards/')) {
        const rest = pathname.slice('/api/v1/whiteboards/'.length).split('/');
        const boardId = safeDecodeSegment(rest[0] ?? '');

        if (rest.length === 2 && rest[1] === 'thumbnail' && method === 'GET') {
          const sessionUser = requireAuth(req, 'read');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          const svg = await whiteboards.getThumbnail(ws, boardId);
          if (!svg) {
            return new Response(null, { status: 404, headers: buildCorsHeaders(req) });
          }
          return new Response(svg, {
            status: 200,
            headers: {
              ...buildCorsHeaders(req),
              'Content-Type': 'image/svg+xml; charset=utf-8',
              'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'private, max-age=300',
            },
          });
        }

        if (rest.length === 2 && rest[1] === 'duplicate' && method === 'POST') {
          const sessionUser = requireAuth(req, 'write');
          const ws = validateWorkspaceId(sessionUser.workspaceId);
          const board = await whiteboards.duplicate(ws, boardId);
          return jsonResponse(req, { board }, 201);
        }

        if (rest.length === 1) {
          if (method === 'GET') {
            const sessionUser = requireAuth(req, 'read');
            const ws = validateWorkspaceId(sessionUser.workspaceId);
            const board = await whiteboards.get(ws, boardId);
            if (!board) {
              return jsonResponse(req, { error: 'Whiteboard not found' }, 404);
            }
            return jsonResponse(req, { board });
          }
          if (method === 'PUT') {
            const sessionUser = requireAuth(req, 'write');
            const ws = validateWorkspaceId(sessionUser.workspaceId);
            const body = await readJsonBody<{
              title?: string;
              scene?: unknown;
              thumbnailSvg?: string;
              baseVersion?: number;
            }>(req, 18 * 1024 * 1024);
            const board = await whiteboards.save(ws, boardId, {
              title: body.title,
              scene: body.scene,
              thumbnailSvg: body.thumbnailSvg,
              baseVersion: body.baseVersion,
            });
            return jsonResponse(req, { board });
          }
          if (method === 'PATCH') {
            const sessionUser = requireAuth(req, 'write');
            const ws = validateWorkspaceId(sessionUser.workspaceId);
            const body = await readJsonBody<{ title?: string }>(req);
            const board = await whiteboards.rename(ws, boardId, body.title);
            return jsonResponse(req, { board });
          }
          if (method === 'DELETE') {
            const sessionUser = requireAuth(req, 'write');
            const ws = validateWorkspaceId(sessionUser.workspaceId);
            await whiteboards.delete(ws, boardId);
            return jsonResponse(req, { ok: true, id: boardId });
          }
        }

        return jsonResponse(req, { error: 'Method not allowed' }, 405);
      }

      // ---- Authenticated & Strictly Workspace-Isolated Single Document & Sub-resources ----
      if (pathname.startsWith('/api/v1/docs/')) {
        const sessionUser = requireAuth(req);
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const rest = pathname.slice('/api/v1/docs/'.length).split('/');
        const docId = safeDecodeSegment(rest[0] ?? '');

        // /api/v1/docs/:id
        if (rest.length === 1) {
          if (method === 'GET') {
            const doc = await storage.getDoc(ws, docId);
            if (!doc) {
              return jsonResponse(req, { error: 'Document not found' }, 404);
            }
            return jsonResponse(req, { doc });
          }

          if (method === 'PUT') {
            requireAuth(req, 'write');
            const body = await readJsonBody<{
              title?: string;
              folder?: string;
              tags?: string[];
              content?: string;
              baseVersion?: number;
              baseContent?: string;
              clientId?: string;
              forceRevision?: boolean;
            }>(req);

            if (typeof body.content !== 'string') {
              throw new StorageValidationError('content (string) is required');
            }
            if (
              body.baseVersion !== undefined &&
              (typeof body.baseVersion !== 'number' || !Number.isFinite(body.baseVersion))
            ) {
              throw new StorageValidationError('baseVersion must be a finite number');
            }

            const clientId = getClientIdFromRequest(req, url, body.clientId);
            const result = await storage.updateDoc(ws, docId, {
              title: typeof body.title === 'string' ? body.title : undefined,
              folder: typeof body.folder === 'string' ? body.folder : undefined,
              tags: Array.isArray(body.tags) ? body.tags : undefined,
              content: body.content,
              baseVersion: body.baseVersion,
              baseContent: typeof body.baseContent === 'string' ? body.baseContent : undefined,
              clientId,
              forceRevision: Boolean(body.forceRevision),
            });

            if (result.status === 'not_found') {
              return jsonResponse(req, { error: 'Document not found' }, 404);
            }

            if (result.status === 'conflict') {
              return jsonResponse(
                req,
                {
                  conflict: true,
                  error: 'Document version conflict; incoming draft preserved as revision',
                  serverDoc: result.serverDoc,
                  conflictRevisionKey: result.conflictRevisionKey,
                },
                409
              );
            }

            if (result.changed) {
              events.broadcast(ws, 'doc.updated', { doc: result.doc, clientId });
            }

            if (result.changed || result.autoMerged) {
              void git
                .commitDocument(ws, result.doc, {
                  action: result.autoMerged ? 'merge' : 'save',
                  author: sessionUser.displayName || sessionUser.username,
                })
                .catch(() => {});
            }

            return jsonResponse(req, {
              doc: result.doc,
              changed: result.changed,
              autoMerged: Boolean(result.autoMerged),
              revisionKey: result.revisionKey,
            });
          }

          if (method === 'DELETE') {
            requireAuth(req, 'write');
            const clientId = getClientIdFromRequest(req, url);
            const existingBeforeDelete = await storage.getDoc(ws, docId);
            const deleted = await storage.deleteDoc(ws, docId);
            if (!deleted) {
              return jsonResponse(req, { error: 'Document not found' }, 404);
            }
            if (existingBeforeDelete) {
              void git
                .commitDocument(ws, existingBeforeDelete, {
                  action: 'delete',
                  author: sessionUser.displayName || sessionUser.username,
                })
                .catch(() => {});
            }
            events.broadcast(ws, 'doc.deleted', {
              id: deleted.id,
              deletedAt: deleted.deletedAt,
              clientId,
            });
            return jsonResponse(req, { id: deleted.id, deletedAt: deleted.deletedAt });
          }

          return jsonResponse(req, { error: 'Method not allowed' }, 405);
        }

        // /api/v1/docs/:id/share (Authenticated Share Link Management)
        if (rest.length === 2 && rest[1] === 'share') {
          if (method === 'GET') {
            const doc = await storage.getDoc(ws, docId);
            if (!doc || doc.deletedAt) {
              return jsonResponse(req, { error: 'Document not found' }, 404);
            }
            return jsonResponse(req, {
              share: shares.getShareForDoc(ws, docId),
            });
          }

          if (method === 'POST') {
            requireAuth(req, 'write');
            const doc = await storage.getDoc(ws, docId);
            if (!doc || doc.deletedAt) {
              return jsonResponse(req, { error: 'Document not found' }, 404);
            }
            const body = await readJsonBody<{
              expiresInDays?: number | null;
              passcode?: string | null;
              allowDownload?: boolean;
              regenerateToken?: boolean;
            }>(req);

            const share = await shares.upsertShare({
              workspaceId: ws,
              docId,
              ownerUserId: sessionUser.id,
              authorName: sessionUser.displayName || sessionUser.username,
              expiresInDays: body.expiresInDays,
              passcode: body.passcode,
              allowDownload: body.allowDownload,
              regenerateToken: Boolean(body.regenerateToken),
            });
            return jsonResponse(req, { share }, 200, { 'Cache-Control': 'no-store' });
          }

          if (method === 'DELETE') {
            requireAuth(req, 'write');
            await shares.revokeShare(ws, docId);
            return jsonResponse(req, { ok: true, revoked: true });
          }

          return jsonResponse(req, { error: 'Method not allowed' }, 405);
        }

        // /api/v1/docs/:id/restore
        if (rest.length === 2 && rest[1] === 'restore' && method === 'POST') {
          requireAuth(req, 'write');
          const clientId = getClientIdFromRequest(req, url);
          const doc = await storage.restoreDoc(ws, docId);
          if (!doc) {
            return jsonResponse(req, { error: 'Document not found' }, 404);
          }
          void git
            .commitDocument(ws, doc, {
              action: 'restore',
              author: sessionUser.displayName || sessionUser.username,
            })
            .catch(() => {});
          events.broadcast(ws, 'doc.restored', { doc, clientId });
          return jsonResponse(req, { doc });
        }

        // /api/v1/docs/:id/revisions
        if (rest.length === 2 && rest[1] === 'revisions' && method === 'GET') {
          const revisions = await storage.listRevisions(ws, docId);
          return jsonResponse(req, { revisions });
        }

        // /api/v1/docs/:id/revisions/:revKey
        if (rest.length === 3 && rest[1] === 'revisions' && method === 'GET') {
          const revKey = safeDecodeSegment(rest[2] ?? '');
          const revision = await storage.getRevisionContent(ws, docId, revKey);
          if (!revision) {
            return jsonResponse(req, { error: 'Revision not found' }, 404);
          }
          return jsonResponse(req, revision);
        }

        // /api/v1/docs/:id/revisions/:revKey/restore
        if (
          rest.length === 4 &&
          rest[1] === 'revisions' &&
          rest[3] === 'restore' &&
          method === 'POST'
        ) {
          requireAuth(req, 'write');
          const revKey = safeDecodeSegment(rest[2] ?? '');
          const clientId = getClientIdFromRequest(req, url);
          const doc = await storage.restoreRevision(ws, docId, revKey);
          if (!doc) {
            return jsonResponse(req, { error: 'Document or revision not found' }, 404);
          }
          void git
            .commitDocument(ws, doc, {
              action: 'restore',
              author: sessionUser.displayName || sessionUser.username,
            })
            .catch(() => {});
          events.broadcast(ws, 'doc.updated', { doc, clientId });
          return jsonResponse(req, { doc });
        }

        const staticResp = await tryServeStaticAsset(req, method, pathname);
      if (staticResp) return staticResp;

      return jsonResponse(req, { error: 'Not found' }, 404);
      }

      // ---- Native Git Version Control Endpoints (/api/v1/git/*) ----
      if (pathname === '/api/v1/git/log' && method === 'GET') {
        const sessionUser = requireAuth(req, 'read');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const docId = url.searchParams.get('docId') || undefined;
        const limit = Number(url.searchParams.get('limit') || '50') || 50;
        let commits = await git.getLog(ws, { docId, limit });
        // Backfill initial Git commit lazily for pre-existing documents created before Git was enabled
        if (commits.length === 0 && docId) {
          const existing = await storage.getDoc(ws, docId);
          if (existing && !existing.deletedAt) {
            await git.commitDocument(ws, existing, {
              action: 'create',
              message: `Initial Git snapshot: ${existing.title}`,
              author: sessionUser.displayName || sessionUser.username,
            });
            commits = await git.getLog(ws, { docId, limit });
          }
        }
        return jsonResponse(req, { commits });
      }

      if (pathname.startsWith('/api/v1/git/commit/') && method === 'GET') {
        const sessionUser = requireAuth(req, 'read');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const sha = safeDecodeSegment(pathname.slice('/api/v1/git/commit/'.length));
        const docId = url.searchParams.get('docId') || undefined;
        const [content, diff] = await Promise.all([
          docId ? git.getDocAtCommit(ws, docId, sha) : Promise.resolve(null),
          git.getCommitDiff(ws, sha, docId),
        ]);
        if (content === null && diff === null) {
          return jsonResponse(req, { error: 'Git commit not found' }, 404);
        }
        return jsonResponse(req, { sha, content, diff });
      }

      if (pathname === '/api/v1/git/restore' && method === 'POST') {
        const sessionUser = requireAuth(req, 'write');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const body = await readJsonBody<{ docId?: string; sha?: string; clientId?: string }>(req);
        const docId = typeof body.docId === 'string' ? body.docId.trim() : '';
        const sha = typeof body.sha === 'string' ? body.sha.trim() : '';
        if (!docId || !sha) {
          throw new StorageValidationError('docId and sha are required');
        }
        const historicalContent = await git.getDocAtCommit(ws, docId, sha);
        if (historicalContent === null) {
          return jsonResponse(req, { error: 'Document not found in that Git commit' }, 404);
        }
        const clientId = getClientIdFromRequest(req, url, body.clientId);
        const updated = await storage.updateDoc(ws, docId, {
          content: historicalContent,
          forceRevision: true,
          clientId,
        });
        if (updated.status !== 'ok') {
          return jsonResponse(req, { error: 'Document not found' }, 404);
        }
        await git.commitDocument(ws, updated.doc, {
          action: 'restore',
          message: `Restore ${updated.doc.title} to ${sha.slice(0, 7)}`,
          author: sessionUser.displayName || sessionUser.username,
        });
        events.broadcast(ws, 'doc.updated', { doc: updated.doc, clientId });
        return jsonResponse(req, { doc: updated.doc });
      }

      // ---- Direct Browser -> Dedicated Media OSS Bucket Presigned Upload & Direct Read ----
      // Zero file bytes ever pass through the backend!
      if (pathname === '/api/v1/media/presign' && method === 'POST') {
        const sessionUser = requireAuth(req, 'write');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const body = await readJsonBody<{
          filename?: unknown;
          contentType?: unknown;
          size?: unknown;
          sha256?: unknown;
        }>(req);

        const rawName = typeof body.filename === 'string' ? body.filename.trim() : 'file';
        const rawType =
          typeof body.contentType === 'string' && body.contentType.trim()
            ? body.contentType.split(';')[0].trim().toLowerCase()
            : 'application/octet-stream';
        const size = typeof body.size === 'number' && Number.isFinite(body.size) ? body.size : 0;
        const MAX_MEDIA_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB direct to OSS
        if (size < 0 || size > MAX_MEDIA_UPLOAD_BYTES) {
          return jsonResponse(
            req,
            { error: `File exceeds maximum upload limit of ${MAX_MEDIA_UPLOAD_BYTES / (1024 * 1024)} MB` },
            413
          );
        }

        if (!mediaOss || !mediaOss.isCloudEnabled) {
          return jsonResponse(req, {
            directUpload: false,
            fallbackEndpoint: '/api/v1/assets',
          });
        }

        // Sanitize filename & preserve safe extension
        const baseName = path.basename(rawName).replace(/[^a-zA-Z0-9._\u4e00-\u9fa5-]/g, '_');
        const extMatch = /\.([a-zA-Z0-9]{1,12})$/.exec(baseName);
        const ext = extMatch ? extMatch[1].toLowerCase() : '';
        const stem = (extMatch ? baseName.slice(0, -extMatch[0].length) : baseName)
          .replace(/[^a-zA-Z0-9_-]/g, '-')
          .replace(/-+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 48) || 'file';

        const now = new Date();
        const yyyy = String(now.getUTCFullYear());
        const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
        const hashPart =
          typeof body.sha256 === 'string' && /^[0-9a-f]{12,64}$/i.test(body.sha256)
            ? body.sha256.slice(0, 16).toLowerCase()
            : crypto.randomBytes(8).toString('hex');

        const safeFileName = ext ? `${hashPart}-${stem}.${ext}` : `${hashPart}-${stem}`;
        const objectKey = `uploads/${ws}/${yyyy}/${mm}/${safeFileName}`;

        const signed = mediaOss.presignPutUrl(objectKey, rawType, 300);
        const readSigned = mediaPublicRead ? null : mediaOss.presignGetUrl(objectKey, 3600);

        return jsonResponse(
          req,
          {
            directUpload: true,
            method: 'PUT',
            bucket: mediaOss.bucket,
            key: signed.key,
            uploadUrl: signed.uploadUrl,
            publicUrl: signed.publicUrl,
            readUrl: readSigned ? readSigned.signedUrl : signed.publicUrl,
            publicRead: mediaPublicRead,
            headers: {
              'Content-Type': rawType,
            },
            expiresAt: signed.expiresAt,
          },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (pathname === '/api/v1/media/presign-read' && method === 'POST') {
        const sessionUser = requireAuth(req, 'read');
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        if (!mediaOss || !mediaOss.isCloudEnabled) {
          return jsonResponse(req, { error: 'Media OSS bucket is not configured' }, 404);
        }

        const body = await readJsonBody<{ url?: unknown; urls?: unknown }>(req);
        const inputUrls: string[] = [];
        if (typeof body.url === 'string' && body.url.trim()) {
          inputUrls.push(body.url.trim());
        }
        if (Array.isArray(body.urls)) {
          for (const item of body.urls.slice(0, 50)) {
            if (typeof item === 'string' && item.trim()) inputUrls.push(item.trim());
          }
        }

        const origin = mediaOss.publicOrigin;
        const allowedPrefix = `uploads/${ws}/`;
        const signedMap: Record<string, { signedUrl: string; expiresAt: number }> = {};

        for (const rawUrl of inputUrls) {
          try {
            const parsed = new URL(rawUrl);
            if (parsed.origin !== origin) continue;
            const decodedKey = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
            if (!decodedKey.startsWith(allowedPrefix) || decodedKey.includes('..')) continue;
            if (mediaPublicRead) {
              signedMap[rawUrl] = {
                signedUrl: mediaOss.getObjectPublicUrl(decodedKey),
                expiresAt: Date.now() + 24 * 60 * 60 * 1000,
              };
            } else {
              const s = mediaOss.presignGetUrl(decodedKey, 3600);
              signedMap[rawUrl] = { signedUrl: s.signedUrl, expiresAt: s.expiresAt };
            }
          } catch {
            // Skip malformed URLs
          }
        }

        const firstUrl = inputUrls[0];
        const firstSigned = firstUrl ? signedMap[firstUrl] : undefined;
        return jsonResponse(
          req,
          {
            signedUrl: firstSigned?.signedUrl ?? null,
            expiresAt: firstSigned?.expiresAt ?? null,
            urls: signedMap,
          },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

      // ---- Authenticated & Strictly Workspace-Isolated Assets Upload ----
      if (pathname === '/api/v1/assets' && method === 'POST') {
        const sessionUser = requireAuth(req);
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const contentLength = Number(req.headers.get('content-length') || '0');
        if (contentLength > MAX_ASSET_BYTES + 65536) {
          return jsonResponse(
            req,
            { error: `Payload exceeds maximum size of ${MAX_ASSET_BYTES} bytes` },
            413
          );
        }

        const contentTypeHeader = req.headers.get('content-type') || '';
        let bytes: Uint8Array;
        let fileMime: string | undefined;
        let originalFilename: string | undefined;

        if (contentTypeHeader.toLowerCase().includes('multipart/form-data')) {
          const formData = await req.formData();
          const fileEntry = formData.get('file');
          if (!fileEntry || typeof fileEntry === 'string') {
            throw new StorageValidationError('Multipart field "file" is required');
          }
          const blob = fileEntry as File;
          bytes = new Uint8Array(await blob.arrayBuffer());
          fileMime = blob.type || undefined;
          originalFilename = blob.name || undefined;
        } else {
          bytes = new Uint8Array(await req.arrayBuffer());
          fileMime = contentTypeHeader || undefined;
          originalFilename =
            req.headers.get('x-filename') || url.searchParams.get('filename') || undefined;
        }

        const result = await storage.saveAsset(ws, bytes, fileMime, originalFilename);
        return jsonResponse(req, result, 201);
      }

      // ---- Authenticated & Strictly Workspace-Isolated Assets Download ----
      if (pathname.startsWith('/api/v1/assets/') && method === 'GET') {
        const sessionUser = requireAuth(req);
        const ws = validateWorkspaceId(sessionUser.workspaceId);
        const filename = safeDecodeSegment(pathname.slice('/api/v1/assets/'.length));
        if (filename.includes('/')) {
          return jsonResponse(req, { error: 'Invalid asset filename' }, 400);
        }

        const asset = await storage.getAsset(ws, filename);
        if (!asset) {
          return jsonResponse(req, { error: 'Asset not found' }, 404);
        }

        const assetHeaders: Record<string, string> = {
          'Content-Type': asset.contentType,
          'Content-Length': String(asset.bytes.byteLength),
          'Cache-Control': 'private, max-age=31536000, immutable',
          ...SECURITY_HEADERS,
          'Content-Security-Policy': "default-src 'none'; sandbox",
          ...buildCorsHeaders(req),
        };
        if (isActiveAsset(asset.contentType, filename)) {
          assetHeaders['Content-Disposition'] = 'attachment';
        }
        return new Response(Buffer.from(asset.bytes), {
          status: 200,
          headers: assetHeaders,
        });
      }

      const staticResp = await tryServeStaticAsset(req, method, pathname);
      if (staticResp) return staticResp;

      return jsonResponse(req, { error: 'Not found' }, 404);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return jsonResponse(req, { error: err.message }, 413);
      }
      if (err instanceof AuthError) {
        const extraHeaders: Record<string, string> = { 'Cache-Control': 'no-store' };
        if (err.retryAfter !== undefined) {
          extraHeaders['Retry-After'] = String(err.retryAfter);
        }
        return jsonResponse(req, { error: err.message }, err.status, extraHeaders);
      }
      if (err instanceof BackupValidationError) {
        return jsonResponse(req, { error: err.message }, err.status, {
          'Cache-Control': 'no-store',
        });
      }
      if (err instanceof StorageValidationError) {
        return jsonResponse(req, { error: err.message }, 400);
      }
      if (err instanceof StorageConflictError) {
        return jsonResponse(req, { error: err.message, conflict: true, doc: err.doc }, 409);
      }
      if (err instanceof WhiteboardError) {
        return jsonResponse(req, { error: err.message }, err.status);
      }
      if (err instanceof GitHubServiceError) {
        return jsonResponse(req, { error: err.message, code: err.code }, err.status);
      }
      console.error(`[server] Error handling ${method} ${pathname}:`, err);
      return jsonResponse(req, { error: 'Internal server error' }, 500);
    }
  };

  const server = Bun.serve({
    port,
    hostname,
    idleTimeout: 255, // Keep SSE connections alive across 25s heartbeats
    maxRequestBodySize: MAX_SYSTEM_IMPORT_ZIP_BYTES + 2 * 1024 * 1024, // 202 MB headroom for full system ZIP imports
    fetch: handleRequest,
  });

  const resolvedPort = server.port ?? port;
  const resolvedHost = hostname === '0.0.0.0' ? '127.0.0.1' : hostname;

  return {
    server,
    storage,
    events,
    auth,
    exports: exportsQueue,
    git,
    backups,
    ai,
    github,
    port: resolvedPort,
    url: `http://${resolvedHost}:${resolvedPort}`,
    stop: async () => {
      events.shutdown();
      ai.shutdown();
      await backups.shutdown();
      await exportsQueue.shutdown();
      await git.shutdown();
      server.stop(true);
      await auth.shutdown();
      await storage.shutdown();
    },
  };
}

if (import.meta.main) {
  const instance = await createTypoMarkServer();
  console.log(
    `[ohmymarkdown-server] Listening on ${instance.url} (storage=${
      instance.storage.oss.isCloudEnabled ? 'oss' : 'local'
    }, prefix=${instance.storage.ossPrefix}, dataDir=${instance.storage.dataDir}${
      process.env.STATIC_DIR ? `, staticDir=${process.env.STATIC_DIR}` : ''
    })`
  );

  const shutdown = async (signal: string) => {
    console.log(`[ohmymarkdown-server] Received ${signal}, flushing pending OSS writes...`);
    await instance.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}
