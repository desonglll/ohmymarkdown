import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTypoMarkServer, type TypoMarkServerInstance } from '../index.ts';
import { OssClient } from '../ossClient.ts';

function extractCookieHeader(res: Response): string {
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0] || '';
}

describe('GitHub Account Binding, OAuth 2.0 Flow & Paginated Repository Sync', () => {
  let tmpDir: string;
  let srv: TypoMarkServerInstance;
  let adminCookie: string;
  let userCookie: string;
  let repoApiCallCount = 0;

  const mockGitHubFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    // 1. OAuth token exchange
    if (urlStr === 'https://github.com/login/oauth/access_token' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}')) as {
        client_id?: string;
        client_secret?: string;
        code?: string;
      };
      if (body.code === 'valid-oauth-code' && body.client_id === 'gh-client-id-123' && body.client_secret === 'gh-secret-xyz') {
        return new Response(
          JSON.stringify({
            access_token: 'gho_valid_oauth_token_999',
            scope: 'repo,read:user,user:email',
            token_type: 'bearer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ error: 'bad_verification_code', error_description: 'Code expired' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const authHeader =
      init?.headers instanceof Headers
        ? init.headers.get('Authorization')
        : (init?.headers as Record<string, string> | undefined)?.Authorization;

    if (authHeader !== 'Bearer ghp_valid_pat_token_12345' && authHeader !== 'Bearer gho_valid_oauth_token_999') {
      return new Response(JSON.stringify({ message: 'Bad credentials' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const isOAuth = authHeader === 'Bearer gho_valid_oauth_token_999';

    // 2. Profile endpoint
    if (urlStr === 'https://api.github.com/user') {
      return new Response(
        JSON.stringify({
          id: isOAuth ? 202 : 101,
          login: isOAuth ? 'oauth-dev' : 'octocat-dev',
          name: isOAuth ? 'OAuth Developer' : 'Octocat Developer',
          avatar_url: 'https://avatars.githubusercontent.com/u/101?v=4',
          html_url: isOAuth ? 'https://github.com/oauth-dev' : 'https://github.com/octocat-dev',
          email: null, // force fallback to /user/emails
          bio: 'Building markdown tools',
          company: 'Shunde Lab',
          location: 'Shanghai',
          public_repos: 2,
          total_private_repos: 1,
          followers: 42,
          following: 7,
          created_at: '2020-01-01T00:00:00Z',
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'x-oauth-scopes': 'repo, read:user, user:email',
          },
        }
      );
    }

    // 3. Emails fallback endpoint
    if (urlStr === 'https://api.github.com/user/emails') {
      return new Response(
        JSON.stringify([
          { email: 'secondary@example.com', primary: false, verified: true },
          {
            email: isOAuth ? 'oauth@example.com' : 'octo@example.com',
            primary: true,
            verified: true,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 4. Paginated /user/repos endpoint (2 pages via Link header)
    if (urlStr.startsWith('https://api.github.com/user/repos')) {
      repoApiCallCount++;
      const parsed = new URL(urlStr);
      const page = Number(parsed.searchParams.get('page') || '1');
      if (page === 1) {
        return new Response(
          JSON.stringify([
            {
              id: 1001,
              node_id: 'R_1001',
              name: 'ohmymarkdown',
              full_name: 'octocat-dev/ohmymarkdown',
              private: false,
              fork: false,
              archived: false,
              disabled: false,
              visibility: 'public',
              html_url: 'https://github.com/octocat-dev/ohmymarkdown',
              clone_url: 'https://github.com/octocat-dev/ohmymarkdown.git',
              ssh_url: 'git@github.com:octocat-dev/ohmymarkdown.git',
              description: 'Online Markdown Editor',
              language: 'TypeScript',
              topics: ['markdown', 'editor'],
              default_branch: 'main',
              stargazers_count: 128,
              forks_count: 14,
              open_issues_count: 2,
              size: 4096,
              owner: { login: 'octocat-dev', avatar_url: '', type: 'User' },
              permissions: { admin: true, push: true, pull: true },
              pushed_at: '2026-12-17T10:00:00Z',
              updated_at: '2026-12-17T10:00:00Z',
            },
            {
              id: 1002,
              node_id: 'R_1002',
              name: 'private-notes',
              full_name: 'octocat-dev/private-notes',
              private: true,
              fork: false,
              archived: false,
              disabled: false,
              visibility: 'private',
              html_url: 'https://github.com/octocat-dev/private-notes',
              clone_url: 'https://github.com/octocat-dev/private-notes.git',
              ssh_url: 'git@github.com:octocat-dev/private-notes.git',
              description: 'Private research vault',
              language: 'Markdown',
              topics: ['notes'],
              default_branch: 'main',
              stargazers_count: 0,
              forks_count: 0,
              open_issues_count: 0,
              size: 512,
              owner: { login: 'octocat-dev', avatar_url: '', type: 'User' },
              permissions: { admin: true, push: true, pull: true },
              pushed_at: '2026-12-16T08:00:00Z',
              updated_at: '2026-12-16T08:00:00Z',
            },
          ]),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              Link: '<https://api.github.com/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&direction=desc&per_page=100&page=2>; rel="next"',
            },
          }
        );
      }

      return new Response(
        JSON.stringify([
          {
            id: 1003,
            node_id: 'R_1003',
            name: 'org-platform',
            full_name: 'shunde-org/org-platform',
            private: true,
            fork: true,
            archived: false,
            disabled: false,
            visibility: 'private',
            html_url: 'https://github.com/shunde-org/org-platform',
            clone_url: 'https://github.com/shunde-org/org-platform.git',
            ssh_url: 'git@github.com:shunde-org/org-platform.git',
            description: 'Organization repository',
            language: 'Go',
            topics: [],
            default_branch: 'master',
            stargazers_count: 5,
            forks_count: 1,
            open_issues_count: 0,
            size: 1024,
            owner: { login: 'shunde-org', avatar_url: '', type: 'Organization' },
            permissions: { admin: false, push: true, pull: true },
            pushed_at: '2026-12-15T12:00:00Z',
            updated_at: '2026-12-15T12:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ message: `Unhandled mock URL: ${urlStr}` }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-gh-test-'));
    const oss = new OssClient({
      endpoint: '',
      bucket: '',
      accessKeyId: '',
      accessKeySecret: '',
      prefix: 'test-gh',
      localFallbackDir: path.join(tmpDir, 'oss-fallback'),
    });
    srv = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      oss,
      dataDir: tmpDir,
      disableRateLimit: true,
      githubFetchImpl: mockGitHubFetch,
    });

    // Bootstrap admin user (first registered user becomes admin)
    const setupRes = await fetch(`${srv.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'password123',
        displayName: 'Admin User',
      }),
    });
    expect(setupRes.status).toBe(201);
    adminCookie = extractCookieHeader(setupRes);

    // Register a regular second user to verify strict per-user isolation
    const regRes = await fetch(`${srv.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        password: 'password123',
        displayName: 'Alice',
      }),
    });
    expect(regRes.status).toBe(201);
    userCookie = extractCookieHeader(regRes);
  });

  afterAll(async () => {
    await srv.stop();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('binds via PAT, fetches profile + primary email + multi-page repos, encrypts token at rest, and isolates users', async () => {
    // Reject invalid PAT cleanly
    const badRes = await fetch(`${srv.url}/api/v1/github/connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ token: 'ghp_wrong_token_00000' }),
    });
    expect(badRes.status).toBe(401);

    // Connect with valid PAT
    const connectRes = await fetch(`${srv.url}/api/v1/github/connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ token: 'ghp_valid_pat_token_12345' }),
    });
    expect(connectRes.status).toBe(200);
    const connected = (await connectRes.json()) as {
      binding: { authMethod: string; profile: { login: string; email: string }; repoCount: number; scopes: string[] };
      repos: Array<{ fullName: string; private: boolean }>;
    };
    expect(connected.binding.authMethod).toBe('pat');
    expect(connected.binding.profile.login).toBe('octocat-dev');
    expect(connected.binding.profile.email).toBe('octo@example.com');
    expect(connected.binding.repoCount).toBe(3);
    expect(connected.repos.map((r) => r.fullName)).toEqual([
      'octocat-dev/ohmymarkdown',
      'octocat-dev/private-notes',
      'shunde-org/org-platform',
    ]);

    // Verify encrypted at rest — plaintext PAT must NEVER appear on disk
    const storedJson = await fs.readFile(path.join(tmpDir, '_github', 'bindings.json'), 'utf8');
    expect(storedJson.includes('ghp_valid_pat_token_12345')).toBe(false);
    expect(storedJson.includes('gh-enc:v1:')).toBe(true);

    // Verify cached GET /repos serves from cache without hitting GitHub again
    const callsBeforeCache = repoApiCallCount;
    const cachedRes = await fetch(`${srv.url}/api/v1/github/repos`, {
      headers: { Cookie: adminCookie },
    });
    expect(cachedRes.status).toBe(200);
    const cachedBody = (await cachedRes.json()) as { fromCache: boolean; repos: unknown[] };
    expect(cachedBody.fromCache).toBe(true);
    expect(cachedBody.repos.length).toBe(3);
    expect(repoApiCallCount).toBe(callsBeforeCache);

    // Verify refresh=1 forces live sync
    const liveRes = await fetch(`${srv.url}/api/v1/github/repos?refresh=1`, {
      headers: { Cookie: adminCookie },
    });
    expect(liveRes.status).toBe(200);
    const liveBody = (await liveRes.json()) as { fromCache: boolean; repos: unknown[] };
    expect(liveBody.fromCache).toBe(false);
    expect(liveBody.repos.length).toBe(3);
    expect(repoApiCallCount).toBeGreaterThan(callsBeforeCache);

    // Verify strict per-user isolation: Alice is NOT bound and cannot read Admin's repos
    const aliceStatus = await fetch(`${srv.url}/api/v1/github/status`, {
      headers: { Cookie: userCookie },
    });
    const aliceStatusJson = (await aliceStatus.json()) as { connected: boolean; binding: unknown };
    expect(aliceStatusJson.connected).toBe(false);
    expect(aliceStatusJson.binding).toBeNull();

    const aliceRepos = await fetch(`${srv.url}/api/v1/github/repos`, {
      headers: { Cookie: userCookie },
    });
    expect(aliceRepos.status).toBe(404);
  });

  it('supports Admin OAuth App config with RBAC, completes OAuth 2.0 callback for Alice, and rejects state replay', async () => {
    // Non-admin cannot modify OAuth config
    const forbidden = await fetch(`${srv.url}/api/v1/admin/github/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ clientId: 'x', clientSecret: 'y' }),
    });
    expect(forbidden.status).toBe(403);

    // Admin saves GitHub OAuth App config
    const saveCfg = await fetch(`${srv.url}/api/v1/admin/github/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        clientId: 'gh-client-id-123',
        clientSecret: 'gh-secret-xyz',
      }),
    });
    expect(saveCfg.status).toBe(200);
    const savedCfgJson = (await saveCfg.json()) as {
      config: { configured: boolean; source: string; clientId: string; hasClientSecret: boolean };
    };
    expect(savedCfgJson.config.configured).toBe(true);
    expect(savedCfgJson.config.source).toBe('admin');
    expect(savedCfgJson.config.clientId).toBe('gh-client-id-123');
    expect(savedCfgJson.config.hasClientSecret).toBe(true);

    // Client secret is encrypted on disk
    const cfgDisk = await fs.readFile(path.join(tmpDir, '_github', 'oauth-config.json'), 'utf8');
    expect(cfgDisk.includes('gh-secret-xyz')).toBe(false);
    expect(cfgDisk.includes('gh-enc:v1:')).toBe(true);

    // Alice starts OAuth flow
    const startRes = await fetch(`${srv.url}/api/v1/github/oauth/start`, {
      headers: { Cookie: userCookie },
    });
    expect(startRes.status).toBe(200);
    const { authorizeUrl } = (await startRes.json()) as { authorizeUrl: string };
    const authUrlObj = new URL(authorizeUrl);
    expect(authUrlObj.origin).toBe('https://github.com');
    expect(authUrlObj.searchParams.get('client_id')).toBe('gh-client-id-123');
    const state = authUrlObj.searchParams.get('state') || '';
    expect(state.length).toBeGreaterThan(16);

    // Admin attempting to hijack Alice's OAuth callback state is rejected
    const hijackRes = await fetch(
      `${srv.url}/api/v1/github/oauth/callback?code=valid-oauth-code&state=${encodeURIComponent(state)}`,
      { headers: { Cookie: adminCookie }, redirect: 'manual' }
    );
    expect(hijackRes.status).toBe(302);
    expect(hijackRes.headers.get('location') || '').toContain('github=error');

    // Start fresh state for Alice & complete callback
    const startRes2 = await fetch(`${srv.url}/api/v1/github/oauth/start`, {
      headers: { Cookie: userCookie },
    });
    const { authorizeUrl: authorizeUrl2 } = (await startRes2.json()) as { authorizeUrl: string };
    const state2 = new URL(authorizeUrl2).searchParams.get('state') || '';

    const cbRes = await fetch(
      `${srv.url}/api/v1/github/oauth/callback?code=valid-oauth-code&state=${encodeURIComponent(state2)}`,
      { headers: { Cookie: userCookie }, redirect: 'manual' }
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location') || '').toContain('github=connected');

    // Alice is now bound via OAuth and has her profile + repos
    const aliceAfter = await fetch(`${srv.url}/api/v1/github/repos`, {
      headers: { Cookie: userCookie },
    });
    expect(aliceAfter.status).toBe(200);
    const aliceData = (await aliceAfter.json()) as {
      binding: { authMethod: string; profile: { login: string; email: string } };
      repos: unknown[];
    };
    expect(aliceData.binding.authMethod).toBe('oauth');
    expect(aliceData.binding.profile.login).toBe('oauth-dev');
    expect(aliceData.binding.profile.email).toBe('oauth@example.com');
    expect(aliceData.repos.length).toBe(3);

    // Unbind Alice cleanly
    const unbindRes = await fetch(`${srv.url}/api/v1/github/binding`, {
      method: 'DELETE',
      headers: { Cookie: userCookie },
    });
    expect(unbindRes.status).toBe(200);
    const statusAfterUnbind = await fetch(`${srv.url}/api/v1/github/status`, {
      headers: { Cookie: userCookie },
    });
    const statusJson = (await statusAfterUnbind.json()) as { connected: boolean };
    expect(statusJson.connected).toBe(false);
  });
});
