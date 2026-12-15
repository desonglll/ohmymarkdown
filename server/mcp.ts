import crypto from 'node:crypto';
import type { AuthContext, AuthManager } from './auth.ts';
import type { SseEventHub } from './events.ts';
import type { ExportQueueService } from './exportQueue.ts';
import {
  normalizeFolderName,
  normalizeTags,
  type DurableStorageEngine,
} from './storage.ts';
import type { ApiTokenScope } from './types.ts';

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

interface RegisteredOAuthClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: number;
}

interface PendingAuthCode {
  code: string;
  userId: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: ApiTokenScope[];
  expiresAt: number;
}

interface McpSession {
  id: string;
  userId: string;
  workspaceId: string;
  protocolVersion: string;
  createdAt: number;
  lastSeenAt: number;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getExternalOrigin(req: Request, url: URL): string {
  const proto =
    req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    url.protocol.replace(/:$/, '') ||
    'https';
  const host = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || req.headers.get('host') || url.host;
  return `${proto}://${host}`;
}

function parseScopeString(raw: string | null | undefined): ApiTokenScope[] {
  if (!raw || !raw.trim()) return ['read', 'write', 'export'];
  const valid = new Set<ApiTokenScope>(['read', 'write', 'export']);
  const out: ApiTokenScope[] = [];
  for (const part of raw.trim().split(/[\s,]+/)) {
    if (valid.has(part as ApiTokenScope) && !out.includes(part as ApiTokenScope)) {
      out.push(part as ApiTokenScope);
    }
  }
  return out.length > 0 ? out : ['read'];
}

function verifyPkceS256(verifier: string, expectedChallenge: string): boolean {
  if (!verifier || !expectedChallenge) return false;
  const computed = crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(expectedChallenge, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isSafeRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
    ) {
      return true;
    }
    // Custom app URI schemes used by desktop MCP clients (e.g. cursor://, vscode://)
    if (/^[a-z][a-z0-9+.-]*:$/.test(parsed.protocol) && parsed.protocol !== 'javascript:' && parsed.protocol !== 'data:') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

const MCP_TOOLS = [
  {
    name: 'list_documents',
    description: 'List Markdown documents in the user workspace, optionally filtered by folder or tag.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'Optional folder path filter (e.g. "Notes" or "Work/AI").' },
        tag: { type: 'string', description: 'Optional tag filter (without leading #).' },
      },
    },
  },
  {
    name: 'get_document',
    description: 'Read the full Markdown content and metadata (title, folder, tags, version) of a document by ID.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Document ID.' },
      },
    },
  },
  {
    name: 'search_documents',
    description: 'Full-text search across document titles, tags, and Markdown body content.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Search keyword or phrase.' },
        folder: { type: 'string', description: 'Optional folder path filter.' },
        tag: { type: 'string', description: 'Optional tag filter.' },
        limit: { type: 'number', description: 'Maximum results (1-100, default 20).' },
      },
    },
  },
  {
    name: 'create_document',
    description: 'Create a new Markdown document persisted to cloud OSS and synced live to all connected devices.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string', description: 'Document title (e.g. "Meeting Notes.md").' },
        content: { type: 'string', description: 'Initial Markdown content.' },
        folder: { type: 'string', description: 'Target folder path (default "Notes").' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of tags to attach.',
        },
      },
    },
  },
  {
    name: 'update_document',
    description: 'Update an existing document content, title, folder, and/or tags (persisted to OSS with automatic version snapshot).',
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Document ID.' },
        content: { type: 'string', description: 'Full updated Markdown content (omit to keep existing content).' },
        title: { type: 'string', description: 'Optional new title.' },
        folder: { type: 'string', description: 'Optional new folder path.' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional replacement list of tags.',
        },
      },
    },
  },
  {
    name: 'append_to_document',
    description: 'Append Markdown text to the end of an existing document without replacing earlier content.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: 'object',
      required: ['id', 'content'],
      properties: {
        id: { type: 'string', description: 'Document ID.' },
        content: { type: 'string', description: 'Markdown text to append.' },
      },
    },
  },
  {
    name: 'delete_document',
    description: 'Soft-delete a document to Trash (an immutable pre-delete snapshot is preserved in OSS).',
    annotations: { readOnlyHint: false, destructiveHint: true },
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Document ID to soft-delete.' },
      },
    },
  },
  {
    name: 'list_folders',
    description: 'List all folders in the workspace.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'create_folder',
    description: 'Create a folder (supports nested paths like "Work/Specs").',
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Folder name or nested path.' },
      },
    },
  },
  {
    name: 'list_tags',
    description: 'List all tags used across the workspace with document counts.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'set_document_tags',
    description: 'Set or replace the tags attached to a specific document.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: 'object',
      required: ['id', 'tags'],
      properties: {
        id: { type: 'string', description: 'Document ID.' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Array of tag names.',
        },
      },
    },
  },
  {
    name: 'create_export_zip',
    description: 'Enqueue a server-side ZIP export job for the workspace (or a specific folder/tag) and return the job status and download URL.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['all', 'folder', 'tag'],
          description: 'Export scope (default "all").',
        },
        folder: { type: 'string', description: 'Folder name when scope is "folder".' },
        tag: { type: 'string', description: 'Tag name when scope is "tag".' },
        includeAssets: { type: 'boolean', description: 'Include embedded OSS images in the ZIP (default true).' },
      },
    },
  },
];

const MCP_PROMPTS = [
  {
    name: 'summarize_document',
    description: 'Summarize a TypoMark document into key bullet points and action items.',
    arguments: [
      { name: 'id', description: 'Document ID to summarize', required: true },
    ],
  },
  {
    name: 'organize_tags',
    description: 'Analyze a document and suggest concise, consistent tags based on existing workspace tags.',
    arguments: [
      { name: 'id', description: 'Document ID to tag', required: true },
    ],
  },
  {
    name: 'polish_markdown',
    description: 'Improve structure, headings, and readability of a Markdown document while preserving technical accuracy.',
    arguments: [
      { name: 'id', description: 'Document ID to polish', required: true },
    ],
  },
];

const MCP_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

export class McpServerHandler {
  private readonly storage: DurableStorageEngine;
  private readonly auth: AuthManager;
  private readonly events: SseEventHub;
  private readonly exports: ExportQueueService;

  private readonly oauthClients = new Map<string, RegisteredOAuthClient>();
  private readonly authCodes = new Map<string, PendingAuthCode>();
  private readonly sessions = new Map<string, McpSession>();

  constructor(options: {
    storage: DurableStorageEngine;
    auth: AuthManager;
    events: SseEventHub;
    exports: ExportQueueService;
  }) {
    this.storage = options.storage;
    this.auth = options.auth;
    this.events = options.events;
    this.exports = options.exports;
  }

  private corsHeaders(_req?: Request): Record<string, string> {
    // MCP & OAuth discovery/token endpoints use Bearer tokens (not session cookies),
    // so wildcard ACAO without Access-Control-Allow-Credentials is RFC-compliant for AI clients.
    return {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers':
        'Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version',
      'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate',
      'Access-Control-Max-Age': '86400',
    };
  }

  private json(req: Request, body: unknown, status = 200, extra?: Record<string, string>): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...MCP_SECURITY_HEADERS,
        ...this.corsHeaders(req),
        ...extra,
      },
    });
  }

  private rpcOk(
    req: Request,
    id: string | number | null | undefined,
    result: unknown,
    sessionId?: string
  ): Response {
    return this.json(
      req,
      { jsonrpc: '2.0', id: id ?? null, result },
      200,
      sessionId ? { 'Mcp-Session-Id': sessionId } : undefined
    );
  }

  private rpcError(
    req: Request,
    id: string | number | null | undefined,
    code: number,
    message: string,
    status = 200,
    sessionId?: string
  ): Response {
    return this.json(
      req,
      { jsonrpc: '2.0', id: id ?? null, error: { code, message } },
      status,
      sessionId ? { 'Mcp-Session-Id': sessionId } : undefined
    );
  }

  /**
   * Handle RFC 9728 / RFC 8414 discovery, RFC 7591 DCR, OAuth 2.1 PKCE, and /mcp Streamable HTTP.
   * Returns null if pathname does not belong to MCP/OAuth.
   */
  async handleRequest(req: Request, url: URL): Promise<Response | null> {
    const pathname = url.pathname;
    const method = req.method.toUpperCase();

    // ---- 1. RFC 9728 OAuth Protected Resource Metadata ----
    if (
      pathname === '/.well-known/oauth-protected-resource' ||
      pathname === '/.well-known/oauth-protected-resource/mcp'
    ) {
      if (method === 'OPTIONS') return new Response(null, { status: 204, headers: this.corsHeaders(req) });
      if (method !== 'GET') return this.json(req, { error: 'Method not allowed' }, 405);
      const origin = getExternalOrigin(req, url);
      return this.json(req, {
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        scopes_supported: ['read', 'write', 'export'],
        bearer_methods_supported: ['header'],
        resource_name: 'TypoMark Markdown Workspace MCP',
      });
    }

    // ---- 2. RFC 8414 OAuth Authorization Server Metadata ----
    if (pathname === '/.well-known/oauth-authorization-server') {
      if (method === 'OPTIONS') return new Response(null, { status: 204, headers: this.corsHeaders(req) });
      if (method !== 'GET') return this.json(req, { error: 'Method not allowed' }, 405);
      const origin = getExternalOrigin(req, url);
      return this.json(req, {
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
        scopes_supported: ['read', 'write', 'export'],
      });
    }

    // ---- 3. RFC 7591 Dynamic Client Registration ----
    if (pathname === '/oauth/register') {
      if (method === 'OPTIONS') return new Response(null, { status: 204, headers: this.corsHeaders(req) });
      if (method !== 'POST') return this.json(req, { error: 'Method not allowed' }, 405);
      return this.handleOAuthRegister(req);
    }

    // ---- 4. OAuth 2.1 Authorization Endpoint (PKCE S256) ----
    if (pathname === '/oauth/authorize') {
      if (method === 'GET') return this.handleOAuthAuthorizeGet(req, url);
      if (method === 'POST') return this.handleOAuthAuthorizePost(req);
      return this.json(req, { error: 'Method not allowed' }, 405);
    }

    // ---- 5. OAuth 2.1 Token Endpoint (PKCE S256 Verification) ----
    if (pathname === '/oauth/token') {
      if (method === 'OPTIONS') return new Response(null, { status: 204, headers: this.corsHeaders(req) });
      if (method !== 'POST') return this.json(req, { error: 'Method not allowed' }, 405);
      return this.handleOAuthToken(req);
    }

    // ---- 6. MCP Streamable HTTP Endpoint (/mcp) ----
    if (pathname === '/mcp') {
      if (method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: this.corsHeaders(req) });
      }
      return this.handleMcpEndpoint(req, url);
    }

    return null;
  }

  private async handleOAuthRegister(req: Request): Promise<Response> {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return this.json(req, { error: 'invalid_client_metadata', error_description: 'Invalid JSON body' }, 400);
    }

    const rawRedirects = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
    const redirectUris = rawRedirects.filter(
      (u): u is string => typeof u === 'string' && isSafeRedirectUri(u)
    );
    if (redirectUris.length === 0) {
      return this.json(
        req,
        { error: 'invalid_redirect_uri', error_description: 'At least one valid redirect_uri is required' },
        400
      );
    }

    const clientName =
      typeof body.client_name === 'string' && body.client_name.trim()
        ? body.client_name.trim().slice(0, 64)
        : 'MCP Client';
    const clientId = `mcp_client_${crypto.randomBytes(12).toString('hex')}`;

    const client: RegisteredOAuthClient = {
      clientId,
      clientName,
      redirectUris,
      createdAt: Date.now(),
    };
    this.oauthClients.set(clientId, client);

    return this.json(
      req,
      {
        client_id: clientId,
        client_name: clientName,
        redirect_uris: redirectUris,
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      201
    );
  }

  private handleOAuthAuthorizeGet(req: Request, url: URL): Response {
    const clientId = url.searchParams.get('client_id') ?? '';
    const redirectUri = url.searchParams.get('redirect_uri') ?? '';
    const responseType = url.searchParams.get('response_type') ?? '';
    const codeChallenge = url.searchParams.get('code_challenge') ?? '';
    const codeChallengeMethod = url.searchParams.get('code_challenge_method') ?? 'S256';
    const state = url.searchParams.get('state') ?? '';
    const scope = url.searchParams.get('scope') ?? 'read write export';

    if (responseType !== 'code' || !clientId || !redirectUri || !isSafeRedirectUri(redirectUri)) {
      return new Response('Invalid OAuth authorization request parameters.', {
        status: 400,
        headers: { ...MCP_SECURITY_HEADERS, 'Cache-Control': 'no-store' },
      });
    }
    if (!codeChallenge || codeChallengeMethod !== 'S256') {
      return new Response('PKCE S256 code_challenge is required per MCP OAuth 2.1.', {
        status: 400,
        headers: { ...MCP_SECURITY_HEADERS, 'Cache-Control': 'no-store' },
      });
    }

    const registered = this.oauthClients.get(clientId);
    if (registered && !registered.redirectUris.includes(redirectUri)) {
      return new Response('redirect_uri does not match registered client.', {
        status: 400,
        headers: { ...MCP_SECURITY_HEADERS, 'Cache-Control': 'no-store' },
      });
    }

    const existingUser = this.auth.authenticateRequest(req);
    const clientName = registered?.clientName ?? clientId;
    const scopes = parseScopeString(scope);

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Authorize ${escapeHtml(clientName)} — TypoMark MCP</title>
  <style>
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif; background:#f7f8fa; color:#24292f; display:flex; align-items:center; justify-content:center; min-height:100dvh; padding:20px; box-sizing:border-box; }
    .card { width:100%; max-width:420px; background:#fff; border:1px solid #e6e9ed; border-radius:14px; padding:24px; box-shadow:0 12px 36px rgba(0,0,0,0.08); }
    h1 { margin:0 0 8px; font-size:18px; }
    p { margin:0 0 16px; font-size:13.5px; color:#57606a; line-height:1.5; }
    .scopes { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:18px; }
    .scope { font-size:12px; font-weight:600; padding:4px 10px; border-radius:999px; background:#eef4ff; color:#0969da; }
    label { display:block; font-size:12.5px; font-weight:600; margin:10px 0 4px; }
    input[type=text], input[type=password] { width:100%; height:40px; padding:0 12px; border:1px solid #d0d7de; border-radius:8px; font-size:15px; box-sizing:border-box; }
    .actions { display:flex; gap:10px; margin-top:20px; }
    button { flex:1; height:40px; border-radius:8px; font-size:14px; font-weight:600; cursor:pointer; border:1px solid #d0d7de; background:#fff; color:#24292f; }
    button.primary { background:#0969da; border-color:#0969da; color:#fff; }
  </style>
</head>
<body>
  <form class="card" method="POST" action="/oauth/authorize">
    <h1>Authorize MCP Access</h1>
    <p><strong>${escapeHtml(clientName)}</strong> requests access to your TypoMark Markdown workspace via MCP.</p>
    <div class="scopes">${scopes.map((s) => `<span class="scope">${escapeHtml(s)}</span>`).join('')}</div>
    <input type="hidden" name="client_id" value="${escapeHtml(clientId)}" />
    <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}" />
    <input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}" />
    <input type="hidden" name="state" value="${escapeHtml(state)}" />
    <input type="hidden" name="scope" value="${escapeHtml(scopes.join(' '))}" />
    ${
      existingUser
        ? `<p>Signed in as <strong>@${escapeHtml(existingUser.username)}</strong> (${escapeHtml(existingUser.displayName)}).</p>`
        : `<label for="username">Username</label>
           <input id="username" name="username" type="text" required autocomplete="username" />
           <label for="password">Password</label>
           <input id="password" name="password" type="password" required autocomplete="current-password" />`
    }
    <div class="actions">
      <button type="submit" name="decision" value="deny">Cancel</button>
      <button type="submit" name="decision" value="approve" class="primary">Approve</button>
    </div>
  </form>
</body>
</html>`;

    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        ...MCP_SECURITY_HEADERS,
      },
    });
  }

  private async handleOAuthAuthorizePost(req: Request): Promise<Response> {
    const form = await req.formData();
    const decision = String(form.get('decision') ?? 'approve');
    const clientId = String(form.get('client_id') ?? '');
    const redirectUri = String(form.get('redirect_uri') ?? '');
    const codeChallenge = String(form.get('code_challenge') ?? '');
    const state = String(form.get('state') ?? '');
    const scope = String(form.get('scope') ?? 'read write export');

    if (!clientId || !redirectUri || !isSafeRedirectUri(redirectUri) || !codeChallenge) {
      return new Response('Invalid authorization submission.', {
        status: 400,
        headers: { ...MCP_SECURITY_HEADERS, 'Cache-Control': 'no-store' },
      });
    }

    const redirect = new URL(redirectUri);
    if (decision !== 'approve') {
      redirect.searchParams.set('error', 'access_denied');
      if (state) redirect.searchParams.set('state', state);
      return Response.redirect(redirect.toString(), 302);
    }

    let user = this.auth.authenticateRequest(req);
    if (!user) {
      const username = String(form.get('username') ?? '');
      const password = String(form.get('password') ?? '');
      try {
        const result = await this.auth.login(username, password, 'oauth-authorize');
        user = result.user;
      } catch {
        return new Response('Invalid username or password. Please go back and try again.', {
          status: 401,
          headers: { ...MCP_SECURITY_HEADERS, 'Cache-Control': 'no-store' },
        });
      }
    }

    const registered = this.oauthClients.get(clientId);
    const code = crypto.randomBytes(24).toString('base64url');
    this.authCodes.set(code, {
      code,
      userId: user.id,
      clientId,
      clientName: registered?.clientName ?? clientId,
      redirectUri,
      codeChallenge,
      scopes: parseScopeString(scope),
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    redirect.searchParams.set('code', code);
    if (state) redirect.searchParams.set('state', state);
    return Response.redirect(redirect.toString(), 302);
  }

  private async handleOAuthToken(req: Request): Promise<Response> {
    const contentType = (req.headers.get('content-type') ?? '').toLowerCase();
    let params: Record<string, string> = {};

    if (contentType.includes('application/json')) {
      try {
        const parsed = (await req.json()) as Record<string, unknown>;
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') params[k] = v;
        }
      } catch {
        return this.json(req, { error: 'invalid_request' }, 400);
      }
    } else {
      const text = await req.text();
      const sp = new URLSearchParams(text);
      for (const [k, v] of sp.entries()) {
        params[k] = v;
      }
    }

    if (params.grant_type !== 'authorization_code') {
      return this.json(req, { error: 'unsupported_grant_type' }, 400);
    }

    const code = params.code ?? '';
    const codeVerifier = params.code_verifier ?? '';
    const clientId = params.client_id ?? '';
    const redirectUri = params.redirect_uri ?? '';

    const pending = this.authCodes.get(code);
    if (!pending) {
      return this.json(req, { error: 'invalid_grant', error_description: 'Authorization code is invalid or expired' }, 400);
    }
    // Single-use code
    this.authCodes.delete(code);

    if (pending.expiresAt <= Date.now()) {
      return this.json(req, { error: 'invalid_grant', error_description: 'Authorization code expired' }, 400);
    }
    if (clientId && pending.clientId !== clientId) {
      return this.json(req, { error: 'invalid_grant', error_description: 'client_id mismatch' }, 400);
    }
    if (redirectUri && pending.redirectUri !== redirectUri) {
      return this.json(req, { error: 'invalid_grant', error_description: 'redirect_uri mismatch' }, 400);
    }
    if (!verifyPkceS256(codeVerifier, pending.codeChallenge)) {
      return this.json(req, { error: 'invalid_grant', error_description: 'PKCE code_verifier verification failed' }, 400);
    }

    const { secret } = await this.auth.createApiToken(pending.userId, {
      name: `MCP OAuth (${pending.clientName})`,
      scopes: pending.scopes,
      expiresInDays: 90,
      kind: 'oauth',
      clientId: pending.clientId,
    });

    return this.json(
      req,
      {
        access_token: secret,
        token_type: 'Bearer',
        expires_in: 90 * 24 * 60 * 60,
        scope: pending.scopes.join(' '),
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  private async handleMcpEndpoint(req: Request, url: URL): Promise<Response> {
    const authCtx = this.auth.authenticateRequestWithScopes(req);
    const origin = getExternalOrigin(req, url);

    if (!authCtx) {
      return this.json(
        req,
        {
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32001,
            message: 'Unauthorized: Bearer token or OAuth 2.1 authentication required',
          },
        },
        401,
        {
          'WWW-Authenticate': `Bearer realm="TypoMark MCP", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
        }
      );
    }

    const method = req.method.toUpperCase();

    if (method === 'DELETE') {
      const sessionId = req.headers.get('mcp-session-id');
      if (sessionId) {
        this.sessions.delete(sessionId);
      }
      return new Response(null, { status: 204, headers: this.corsHeaders(req) });
    }

    if (method === 'GET') {
      // Optional Streamable HTTP server-initiated notification stream
      const accept = req.headers.get('accept') ?? '';
      if (accept.includes('text/event-stream')) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(': mcp-stream-ready\n\n'));
            req.signal.addEventListener('abort', () => {
              try {
                controller.close();
              } catch {
                // ignore
              }
            });
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            ...MCP_SECURITY_HEADERS,
            ...this.corsHeaders(req),
          },
        });
      }
      return this.json(req, { error: 'Use POST for MCP JSON-RPC requests' }, 405);
    }

    if (method !== 'POST') {
      return this.json(req, { error: 'Method not allowed' }, 405);
    }

    let payload: JsonRpcRequest;
    try {
      payload = (await req.json()) as JsonRpcRequest;
    } catch {
      return this.rpcError(req, null, -32700, 'Parse error: Invalid JSON', 400);
    }

    if (!payload || typeof payload !== 'object' || payload.jsonrpc !== '2.0' || typeof payload.method !== 'string') {
      return this.rpcError(req, payload?.id ?? null, -32600, 'Invalid JSON-RPC 2.0 request', 400);
    }

    const reqSessionId = req.headers.get('mcp-session-id') ?? undefined;
    const rpcMethod = payload.method;
    const params = payload.params ?? {};

    // Notifications (no id) -> 202 Accepted per MCP Streamable HTTP spec
    if (rpcMethod === 'notifications/initialized' || (payload.id === undefined && rpcMethod.startsWith('notifications/'))) {
      return new Response(null, {
        status: 202,
        headers: {
          ...this.corsHeaders(req),
          ...(reqSessionId ? { 'Mcp-Session-Id': reqSessionId } : {}),
        },
      });
    }

    if (rpcMethod === 'initialize') {
      const requestedVersion =
        typeof params.protocolVersion === 'string' ? params.protocolVersion : DEFAULT_PROTOCOL_VERSION;
      const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requestedVersion)
        ? requestedVersion
        : DEFAULT_PROTOCOL_VERSION;

      const sessionId = crypto.randomUUID();
      this.sessions.set(sessionId, {
        id: sessionId,
        userId: authCtx.user.id,
        workspaceId: authCtx.user.workspaceId,
        protocolVersion,
        createdAt: Date.now(),
        lastSeenAt: Date.now(),
      });

      return this.rpcOk(
        req,
        payload.id,
        {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: {
            name: 'typomark-mcp',
            version: '1.0.0',
          },
          instructions:
            'TypoMark Cloud Markdown Workspace MCP server. Use tools to read, search, create, update, tag, organize folders, and export Markdown notes.',
        },
        sessionId
      );
    }

    // Touch session if present
    if (reqSessionId) {
      const session = this.sessions.get(reqSessionId);
      if (session && session.userId === authCtx.user.id) {
        session.lastSeenAt = Date.now();
      }
    }

    if (rpcMethod === 'ping') {
      return this.rpcOk(req, payload.id, {}, reqSessionId);
    }

    if (rpcMethod === 'tools/list') {
      return this.rpcOk(req, payload.id, { tools: MCP_TOOLS }, reqSessionId);
    }

    if (rpcMethod === 'tools/call') {
      return this.handleToolCall(req, url, authCtx, payload.id, params, reqSessionId);
    }

    if (rpcMethod === 'resources/list') {
      if (!authCtx.scopes.includes('read')) {
        return this.rpcError(req, payload.id, -32003, 'Insufficient scope: "read" required', 403, reqSessionId);
      }
      const docs = await this.storage.listDocs(authCtx.user.workspaceId, false);
      return this.rpcOk(
        req,
        payload.id,
        {
          resources: [
            {
              uri: 'typomark://documents',
              name: 'Workspace Documents Index',
              description: 'JSON list of all documents, folders, and tags in your workspace',
              mimeType: 'application/json',
            },
            ...docs.map((d) => ({
              uri: `typomark://document/${d.id}`,
              name: d.title,
              description: `${d.folder || 'Notes'}${d.tags?.length ? ` · #${d.tags.join(' #')}` : ''}`,
              mimeType: 'text/markdown',
            })),
          ],
        },
        reqSessionId
      );
    }

    if (rpcMethod === 'resources/templates/list') {
      return this.rpcOk(
        req,
        payload.id,
        {
          resourceTemplates: [
            {
              uriTemplate: 'typomark://document/{id}',
              name: 'TypoMark Markdown Document',
              description: 'Read a specific Markdown document by its ID',
              mimeType: 'text/markdown',
            },
          ],
        },
        reqSessionId
      );
    }

    if (rpcMethod === 'resources/read') {
      if (!authCtx.scopes.includes('read')) {
        return this.rpcError(req, payload.id, -32003, 'Insufficient scope: "read" required', 403, reqSessionId);
      }
      const uri = typeof params.uri === 'string' ? params.uri : '';
      const ws = authCtx.user.workspaceId;

      if (uri === 'typomark://documents') {
        const [docs, folders, tags] = await Promise.all([
          this.storage.listDocs(ws, false),
          this.storage.listFolders(ws),
          this.storage.listTags(ws),
        ]);
        return this.rpcOk(
          req,
          payload.id,
          {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify({ folders, tags, docs }, null, 2),
              },
            ],
          },
          reqSessionId
        );
      }

      const docMatch = uri.match(/^typomark:\/\/document\/([^/]+)$/);
      if (docMatch) {
        const doc = await this.storage.getDoc(ws, docMatch[1]);
        if (!doc || doc.deletedAt) {
          return this.rpcError(req, payload.id, -32002, `Resource not found: ${uri}`, 200, reqSessionId);
        }
        return this.rpcOk(
          req,
          payload.id,
          {
            contents: [
              {
                uri,
                mimeType: 'text/markdown',
                text: doc.content,
              },
            ],
          },
          reqSessionId
        );
      }

      return this.rpcError(req, payload.id, -32002, `Unknown resource URI: ${uri}`, 200, reqSessionId);
    }

    if (rpcMethod === 'prompts/list') {
      return this.rpcOk(req, payload.id, { prompts: MCP_PROMPTS }, reqSessionId);
    }

    if (rpcMethod === 'prompts/get') {
      if (!authCtx.scopes.includes('read')) {
        return this.rpcError(req, payload.id, -32003, 'Insufficient scope: "read" required', 403, reqSessionId);
      }
      const promptName = typeof params.name === 'string' ? params.name : '';
      const promptArgs = (params.arguments && typeof params.arguments === 'object'
        ? params.arguments
        : {}) as Record<string, unknown>;
      const docId = typeof promptArgs.id === 'string' ? promptArgs.id : '';
      const doc = docId ? await this.storage.getDoc(authCtx.user.workspaceId, docId) : null;
      if (!doc || doc.deletedAt) {
        return this.rpcError(req, payload.id, -32602, `Document "${docId}" not found`, 200, reqSessionId);
      }

      if (promptName === 'summarize_document') {
        return this.rpcOk(
          req,
          payload.id,
          {
            description: `Summarize ${doc.title}`,
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: `Please summarize the following Markdown document ("${doc.title}") into concise key points and action items:\n\n${doc.content}`,
                },
              },
            ],
          },
          reqSessionId
        );
      }

      if (promptName === 'organize_tags') {
        const existingTags = await this.storage.listTags(authCtx.user.workspaceId);
        return this.rpcOk(
          req,
          payload.id,
          {
            description: `Suggest tags for ${doc.title}`,
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: `Existing workspace tags: ${existingTags.map((t) => t.tag).join(', ') || '(none)'}.\nCurrent document tags: ${(doc.tags ?? []).join(', ') || '(none)'}.\nSuggest 2-5 clean tags for "${doc.title}" and apply them using set_document_tags:\n\n${doc.content}`,
                },
              },
            ],
          },
          reqSessionId
        );
      }

      if (promptName === 'polish_markdown') {
        return this.rpcOk(
          req,
          payload.id,
          {
            description: `Polish ${doc.title}`,
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: `Please refine the structure, headings, clarity, and Markdown formatting of "${doc.title}" without losing any technical facts:\n\n${doc.content}`,
                },
              },
            ],
          },
          reqSessionId
        );
      }

      return this.rpcError(req, payload.id, -32602, `Unknown prompt: ${promptName}`, 200, reqSessionId);
    }

    return this.rpcError(req, payload.id, -32601, `Method not found: ${rpcMethod}`, 200, reqSessionId);
  }

  private async handleToolCall(
    req: Request,
    url: URL,
    authCtx: AuthContext,
    rpcId: string | number | null | undefined,
    params: Record<string, unknown>,
    sessionId?: string
  ): Promise<Response> {
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args = (params.arguments && typeof params.arguments === 'object'
      ? params.arguments
      : {}) as Record<string, unknown>;
    const ws = authCtx.user.workspaceId;
    const mcpClientId = `mcp:${authCtx.tokenId ?? authCtx.user.id}`;

    const needScope = (scope: ApiTokenScope): Response | null => {
      if (!authCtx.scopes.includes(scope)) {
        return this.rpcOk(
          req,
          rpcId,
          {
            isError: true,
            content: [{ type: 'text', text: `Permission denied: token lacks "${scope}" scope.` }],
          },
          sessionId
        );
      }
      return null;
    };

    const okText = (data: unknown): Response =>
      this.rpcOk(
        req,
        rpcId,
        {
          content: [
            {
              type: 'text',
              text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
            },
          ],
        },
        sessionId
      );

    try {
      switch (toolName) {
        case 'list_documents': {
          const denied = needScope('read');
          if (denied) return denied;
          const folder = typeof args.folder === 'string' ? normalizeFolderName(args.folder) : '';
          const tag = typeof args.tag === 'string' ? args.tag.trim().replace(/^#+/, '').toLowerCase() : '';
          let docs = await this.storage.listDocs(ws, false);
          if (folder) {
            docs = docs.filter((d) => d.folder === folder || d.folder.startsWith(`${folder}/`));
          }
          if (tag) {
            docs = docs.filter((d) => (d.tags ?? []).some((t) => t.toLowerCase() === tag));
          }
          return okText({ count: docs.length, documents: docs });
        }

        case 'get_document': {
          const denied = needScope('read');
          if (denied) return denied;
          const id = typeof args.id === 'string' ? args.id.trim() : '';
          if (!id) throw new Error('id is required');
          const doc = await this.storage.getDoc(ws, id);
          if (!doc || doc.deletedAt) {
            return this.rpcOk(
              req,
              rpcId,
              { isError: true, content: [{ type: 'text', text: `Document "${id}" not found.` }] },
              sessionId
            );
          }
          return okText(doc);
        }

        case 'search_documents': {
          const denied = needScope('read');
          if (denied) return denied;
          const query = typeof args.query === 'string' ? args.query : '';
          const folder = typeof args.folder === 'string' ? args.folder : undefined;
          const tag = typeof args.tag === 'string' ? args.tag : undefined;
          const limit = typeof args.limit === 'number' ? args.limit : 20;
          const results = await this.storage.searchDocs(ws, { query, folder, tag, limit });
          return okText({ count: results.length, results });
        }

        case 'create_document': {
          const denied = needScope('write');
          if (denied) return denied;
          const title = typeof args.title === 'string' ? args.title : 'Untitled.md';
          const content = typeof args.content === 'string' ? args.content : '';
          const folder = typeof args.folder === 'string' ? args.folder : 'Notes';
          const tags = Array.isArray(args.tags) ? normalizeTags(args.tags) : [];
          const created = await this.storage.createDoc(ws, {
            title,
            content,
            folder,
            tags,
            clientId: mcpClientId,
          });
          this.events.broadcast(ws, 'doc.created', {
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
            clientId: mcpClientId,
          });
          return okText({ created });
        }

        case 'update_document': {
          const denied = needScope('write');
          if (denied) return denied;
          const id = typeof args.id === 'string' ? args.id.trim() : '';
          if (!id) throw new Error('id is required');
          const existing = await this.storage.getDoc(ws, id);
          if (!existing || existing.deletedAt) {
            return this.rpcOk(
              req,
              rpcId,
              { isError: true, content: [{ type: 'text', text: `Document "${id}" not found.` }] },
              sessionId
            );
          }
          const result = await this.storage.updateDoc(ws, id, {
            content: typeof args.content === 'string' ? args.content : existing.content,
            title: typeof args.title === 'string' ? args.title : undefined,
            folder: typeof args.folder === 'string' ? args.folder : undefined,
            tags: Array.isArray(args.tags) ? normalizeTags(args.tags) : undefined,
            clientId: mcpClientId,
          });
          if (result.status !== 'ok') {
            return this.rpcOk(
              req,
              rpcId,
              { isError: true, content: [{ type: 'text', text: `Update failed (${result.status}).` }] },
              sessionId
            );
          }
          if (result.changed) {
            this.events.broadcast(ws, 'doc.updated', {
              doc: result.doc,
              clientId: mcpClientId,
            });
          }
          return okText({ updated: result.doc, changed: result.changed });
        }

        case 'append_to_document': {
          const denied = needScope('write');
          if (denied) return denied;
          const id = typeof args.id === 'string' ? args.id.trim() : '';
          const addition = typeof args.content === 'string' ? args.content : '';
          if (!id) throw new Error('id is required');
          const existing = await this.storage.getDoc(ws, id);
          if (!existing || existing.deletedAt) {
            return this.rpcOk(
              req,
              rpcId,
              { isError: true, content: [{ type: 'text', text: `Document "${id}" not found.` }] },
              sessionId
            );
          }
          const separator = existing.content && !existing.content.endsWith('\n') ? '\n\n' : '';
          const result = await this.storage.updateDoc(ws, id, {
            content: `${existing.content}${separator}${addition}`,
            clientId: mcpClientId,
          });
          if (result.status !== 'ok') {
            return this.rpcOk(
              req,
              rpcId,
              { isError: true, content: [{ type: 'text', text: `Append failed (${result.status}).` }] },
              sessionId
            );
          }
          this.events.broadcast(ws, 'doc.updated', {
            doc: result.doc,
            clientId: mcpClientId,
          });
          return okText({ updated: result.doc });
        }

        case 'delete_document': {
          const denied = needScope('write');
          if (denied) return denied;
          const id = typeof args.id === 'string' ? args.id.trim() : '';
          if (!id) throw new Error('id is required');
          const deleted = await this.storage.deleteDoc(ws, id);
          if (!deleted) {
            return this.rpcOk(
              req,
              rpcId,
              { isError: true, content: [{ type: 'text', text: `Document "${id}" not found.` }] },
              sessionId
            );
          }
          this.events.broadcast(ws, 'doc.deleted', {
            id,
            deletedAt: deleted.deletedAt,
            clientId: mcpClientId,
          });
          return okText({ deleted: true, id, trashedAt: deleted.deletedAt });
        }

        case 'list_folders': {
          const denied = needScope('read');
          if (denied) return denied;
          const folders = await this.storage.listFolders(ws);
          return okText({ folders });
        }

        case 'create_folder': {
          const denied = needScope('write');
          if (denied) return denied;
          const name = typeof args.name === 'string' ? args.name : '';
          const folders = await this.storage.createFolder(ws, name);
          this.events.broadcast(ws, 'folders.updated', { folders, clientId: mcpClientId });
          return okText({ created: normalizeFolderName(name), folders });
        }

        case 'list_tags': {
          const denied = needScope('read');
          if (denied) return denied;
          const tags = await this.storage.listTags(ws);
          return okText({ tags });
        }

        case 'set_document_tags': {
          const denied = needScope('write');
          if (denied) return denied;
          const id = typeof args.id === 'string' ? args.id.trim() : '';
          const tags = normalizeTags(args.tags);
          if (!id) throw new Error('id is required');
          const existing = await this.storage.getDoc(ws, id);
          if (!existing || existing.deletedAt) {
            return this.rpcOk(
              req,
              rpcId,
              { isError: true, content: [{ type: 'text', text: `Document "${id}" not found.` }] },
              sessionId
            );
          }
          const result = await this.storage.updateDoc(ws, id, {
            content: existing.content,
            tags,
            clientId: mcpClientId,
          });
          if (result.status === 'ok' && result.changed) {
            this.events.broadcast(ws, 'doc.updated', { doc: result.doc, clientId: mcpClientId });
          }
          return okText({ id, tags });
        }

        case 'create_export_zip': {
          const denied = needScope('export');
          if (denied) return denied;
          const scope =
            args.scope === 'folder' || args.scope === 'tag' ? args.scope : 'all';
          const job = this.exports.enqueueExport({
            workspaceId: ws,
            createdBy: authCtx.user.id,
            scope,
            folder: typeof args.folder === 'string' ? args.folder : undefined,
            tag: typeof args.tag === 'string' ? args.tag : undefined,
            includeAssets: args.includeAssets !== false,
          });
          const origin = getExternalOrigin(req, url);
          return okText({
            job,
            statusUrl: `${origin}/api/v1/exports/${job.id}`,
            downloadUrl: `${origin}/api/v1/exports/${job.id}/download`,
          });
        }

        default:
          return this.rpcError(req, rpcId, -32602, `Unknown tool: ${toolName}`, 200, sessionId);
      }
    } catch (err) {
      return this.rpcOk(
        req,
        rpcId,
        {
          isError: true,
          content: [
            {
              type: 'text',
              text: err instanceof Error ? err.message : 'Tool execution error',
            },
          ],
        },
        sessionId
      );
    }
  }
}
