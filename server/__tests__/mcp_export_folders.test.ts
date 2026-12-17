import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { createTypoMarkServer, type TypoMarkServerInstance } from '../index.ts';
import { OssClient } from '../ossClient.ts';

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = raw.match(/typomark_session=[^;]+/);
  return match ? match[0] : '';
}

describe('Folders, Tags, ZIP Export Queue, ZIP Import & Standard MCP (Bearer + OAuth 2.1 PKCE)', () => {
  let tmpDir: string;
  let instance: TypoMarkServerInstance;
  let adminCookie: string;
  let secondUserCookie: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-mcp-test-'));
    const oss = new OssClient({
      localFallbackDir: path.join(tmpDir, 'oss'),
      prefix: 'md-online-test',
    });
    instance = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      oss,
      dataDir: tmpDir,
      disableRateLimit: true,
      retryIntervalMs: 0,
      heartbeatIntervalMs: 0,
    });

    // Bootstrap admin user
    const regAdmin = await fetch(`${instance.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        password: 'password123',
        displayName: 'Alice',
      }),
    });
    expect(regAdmin.status).toBe(201);
    adminCookie = extractCookie(regAdmin);

    // Second isolated user for cross-workspace ZIP import test
    const regBob = await fetch(`${instance.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'bob',
        password: 'password123',
        displayName: 'Bob',
      }),
    });
    expect(regBob.status).toBe(201);
    secondUserCookie = extractCookie(regBob);
  });

  afterAll(async () => {
    await instance.stop();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  test('supports explicit Folder CRUD, document tags, tag listing & full-text search', async () => {
    // Create nested folder
    const createFolderRes = await fetch(`${instance.url}/api/v1/folders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ name: 'Work/AI' }),
    });
    expect(createFolderRes.status).toBe(201);
    const { folders: afterCreate } = (await createFolderRes.json()) as { folders: string[] };
    expect(afterCreate).toContain('Work/AI');

    // Create doc with tags inside folder
    const createDocRes = await fetch(`${instance.url}/api/v1/docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        title: 'vLLM Notes.md',
        folder: 'Work/AI',
        tags: ['#vLLM', 'inference', 'vllm'], // dedupes case-insensitively & strips #
        content: '# vLLM\n\nPagedAttention solves KV cache fragmentation.',
      }),
    });
    expect(createDocRes.status).toBe(201);
    const { doc } = (await createDocRes.json()) as {
      doc: { id: string; folder: string; tags: string[] };
    };
    expect(doc.folder).toBe('Work/AI');
    expect(doc.tags).toEqual(['vLLM', 'inference']);

    // Rename folder -> updates doc folder too
    const renameRes = await fetch(`${instance.url}/api/v1/folders`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ from: 'Work/AI', to: 'Research/LLM' }),
    });
    expect(renameRes.status).toBe(200);
    const renameJson = (await renameRes.json()) as { folders: string[]; updatedCount: number };
    expect(renameJson.folders).toContain('Research/LLM');
    expect(renameJson.updatedCount).toBe(1);

    // List tags & search
    const tagsRes = await fetch(`${instance.url}/api/v1/tags`, {
      headers: { Cookie: adminCookie },
    });
    const { tags } = (await tagsRes.json()) as { tags: Array<{ tag: string; count: number }> };
    expect(tags.some((t) => t.tag === 'vLLM' && t.count === 1)).toBe(true);

    const searchRes = await fetch(`${instance.url}/api/v1/search?q=PagedAttention&tag=vllm`, {
      headers: { Cookie: adminCookie },
    });
    const { results } = (await searchRes.json()) as {
      results: Array<{ meta: { id: string }; snippet: string }>;
    };
    expect(results.length).toBe(1);
    expect(results[0].meta.id).toBe(doc.id);
    expect(results[0].snippet).toContain('PagedAttention');

    // Delete folder safely moves doc to Notes (never loses docs)
    const delFolderRes = await fetch(`${instance.url}/api/v1/folders`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ name: 'Research/LLM', fallbackFolder: 'Notes' }),
    });
    expect(delFolderRes.status).toBe(200);
    const getDocRes = await fetch(`${instance.url}/api/v1/docs/${doc.id}`, {
      headers: { Cookie: adminCookie },
    });
    const { doc: movedDoc } = (await getDocRes.json()) as { doc: { folder: string } };
    expect(movedDoc.folder).toBe('Notes');
  });

  test('server ZIP export queue packages docs + tags + OSS assets and ZIP import restores them cleanly', async () => {
    // Upload a tiny PNG asset to Alice's workspace
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const uploadRes = await fetch(`${instance.url}/api/v1/assets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Filename': 'diagram.png',
        Cookie: adminCookie,
      },
      body: pngBytes,
    });
    expect(uploadRes.status).toBe(201);
    const { url: assetUrl } = (await uploadRes.json()) as { url: string };

    // Create a note referencing that OSS asset
    await fetch(`${instance.url}/api/v1/docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        title: 'Architecture.md',
        folder: 'Specs',
        tags: ['arch', 'zip-test'],
        content: `# Architecture\n\n![Arch Diagram](${assetUrl})\n`,
      }),
    });

    // Enqueue server ZIP export job
    const enqueueRes = await fetch(`${instance.url}/api/v1/exports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ scope: 'all', includeAssets: true }),
    });
    expect(enqueueRes.status).toBe(202);
    const { job } = (await enqueueRes.json()) as { job: { id: string; status: string } };

    // Poll until completed
    let status = job.status;
    for (let i = 0; i < 40 && status !== 'completed' && status !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 25));
      const pollRes = await fetch(`${instance.url}/api/v1/exports/${job.id}`, {
        headers: { Cookie: adminCookie },
      });
      const pollJson = (await pollRes.json()) as { job: { status: string } };
      status = pollJson.job.status;
    }
    expect(status).toBe('completed');

    // Download ZIP archive and inspect entries
    const dlRes = await fetch(`${instance.url}/api/v1/exports/${job.id}/download`, {
      headers: { Cookie: adminCookie },
    });
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get('content-type')).toBe('application/zip');
    const zipBytes = new Uint8Array(await dlRes.arrayBuffer());
    const entries = unzipSync(zipBytes);

    expect(entries['manifest.json']).toBeDefined();
    expect(entries['Specs/Architecture.md']).toBeDefined();
    const assetEntryKey = Object.keys(entries).find((k) => k.startsWith('assets/'));
    expect(assetEntryKey).toBeDefined();
    const archMd = new TextDecoder().decode(entries['Specs/Architecture.md']);
    expect(archMd).toContain('../assets/');

    // Import that exact ZIP into Bob's isolated workspace!
    const importRes = await fetch(`${instance.url}/api/v1/import/zip`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/zip',
        Cookie: secondUserCookie,
      },
      body: zipBytes,
    });
    expect(importRes.status).toBe(201);
    const importJson = (await importRes.json()) as {
      importedDocs: number;
      importedAssets: number;
      folders: string[];
      docs: Array<{ title: string; folder: string; tags: string[]; content: string }>;
    };
    expect(importJson.importedDocs).toBeGreaterThanOrEqual(2);
    expect(importJson.importedAssets).toBe(1);
    expect(importJson.folders).toContain('Specs');
    const importedArch = importJson.docs.find((d) => d.title === 'Architecture.md');
    expect(importedArch).toBeDefined();
    expect(importedArch?.tags).toEqual(['arch', 'zip-test']);
    expect(importedArch?.content).toContain('/api/v1/assets/');
  });

  test('standard MCP Streamable HTTP auth, RFC 9728/8414 discovery, OAuth 2.1 PKCE & tool execution', async () => {
    // 1. Unauthenticated /mcp returns 401 with RFC 9728 WWW-Authenticate resource_metadata
    const unauthMcp = await fetch(`${instance.url}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(unauthMcp.status).toBe(401);
    const wwwAuth = unauthMcp.headers.get('www-authenticate') ?? '';
    expect(wwwAuth).toContain('Bearer');
    expect(wwwAuth).toContain('/.well-known/oauth-protected-resource');

    // 2. RFC 9728 & RFC 8414 discovery metadata
    const prmRes = await fetch(`${instance.url}/.well-known/oauth-protected-resource`);
    expect(prmRes.status).toBe(200);
    const prm = (await prmRes.json()) as {
      resource: string;
      authorization_servers: string[];
      scopes_supported: string[];
    };
    expect(prm.resource).toBe(`${instance.url}/mcp`);
    expect(prm.scopes_supported).toEqual(['read', 'write', 'export']);

    const asRes = await fetch(`${instance.url}/.well-known/oauth-authorization-server`);
    expect(asRes.status).toBe(200);
    const asMeta = (await asRes.json()) as {
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
      code_challenge_methods_supported: string[];
    };
    expect(asMeta.code_challenge_methods_supported).toContain('S256');

    // 3. OAuth 2.1 Dynamic Client Registration + PKCE S256 token exchange
    const dcrRes = await fetch(asMeta.registration_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Test AI Agent',
        redirect_uris: ['http://127.0.0.1:9999/cb'],
      }),
    });
    expect(dcrRes.status).toBe(201);
    const { client_id } = (await dcrRes.json()) as { client_id: string };

    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto
      .createHash('sha256')
      .update(codeVerifier, 'ascii')
      .digest('base64url');

    const authForm = new FormData();
    authForm.set('client_id', client_id);
    authForm.set('redirect_uri', 'http://127.0.0.1:9999/cb');
    authForm.set('code_challenge', codeChallenge);
    authForm.set('scope', 'read write export');
    authForm.set('state', 'xyz123');
    authForm.set('decision', 'approve');

    const authPostRes = await fetch(asMeta.authorization_endpoint, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: authForm,
      redirect: 'manual',
    });
    expect(authPostRes.status).toBe(302);
    const loc = new URL(authPostRes.headers.get('location')!);
    expect(loc.searchParams.get('state')).toBe('xyz123');
    const authCode = loc.searchParams.get('code')!;
    expect(authCode.length).toBeGreaterThan(10);

    // Exchange authorization code with valid PKCE verifier
    const tokenRes = await fetch(asMeta.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: authCode,
        client_id,
        redirect_uri: 'http://127.0.0.1:9999/cb',
        code_verifier: codeVerifier,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    const { access_token } = (await tokenRes.json()) as { access_token: string };
    expect(access_token.startsWith('tm_oauth_')).toBe(true);

    // 4. Full MCP JSON-RPC 2.0 session using OAuth Bearer token
    const initRes = await fetch(`${instance.url}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${access_token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0' },
        },
      }),
    });
    expect(initRes.status).toBe(200);
    const sessionId = initRes.headers.get('mcp-session-id')!;
    expect(sessionId).toBeTruthy();

    // tools/list
    const listToolsRes = await fetch(`${instance.url}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${access_token}`,
        'Mcp-Session-Id': sessionId,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });
    const listToolsJson = (await listToolsRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(listToolsJson.result.tools.map((t) => t.name)).toContain('create_document');
    expect(listToolsJson.result.tools.map((t) => t.name)).toContain('create_export_zip');

    // tools/call -> create_document
    const callCreateRes = await fetch(`${instance.url}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${access_token}`,
        'Mcp-Session-Id': sessionId,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'create_document',
          arguments: {
            title: 'AI Generated Note.md',
            folder: 'AI',
            tags: ['mcp', 'ai'],
            content: '# Created via MCP\n\nHello from AI!',
          },
        },
      }),
    });
    const callCreateJson = (await callCreateRes.json()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    expect(callCreateJson.result.isError).toBeUndefined();
    const createdObj = JSON.parse(callCreateJson.result.content[0].text) as {
      created: { id: string; tags: string[] };
    };
    expect(createdObj.created.tags).toEqual(['mcp', 'ai']);

    // resources/read
    const readResourceRes = await fetch(`${instance.url}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${access_token}`,
        'Mcp-Session-Id': sessionId,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'resources/read',
        params: { uri: `typomark://document/${createdObj.created.id}` },
      }),
    });
    const readResourceJson = (await readResourceRes.json()) as {
      result: { contents: Array<{ text: string; mimeType: string }> };
    };
    expect(readResourceJson.result.contents[0].mimeType).toBe('text/markdown');
    expect(readResourceJson.result.contents[0].text).toContain('Hello from AI!');

    // 5. Personal read-only API token enforces scope & revocation
    const roTokenRes = await fetch(`${instance.url}/api/v1/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ name: 'ReadOnly Bot', scopes: ['read'] }),
    });
    expect(roTokenRes.status).toBe(201);
    const { token: roToken, secret: roSecret } = (await roTokenRes.json()) as {
      token: { id: string };
      secret: string;
    };

    // Read-only token is blocked from write tool
    const deniedWriteRes = await fetch(`${instance.url}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${roSecret}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'create_folder', arguments: { name: 'Forbidden' } },
      }),
    });
    const deniedWriteJson = (await deniedWriteRes.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(deniedWriteJson.result.isError).toBe(true);
    expect(deniedWriteJson.result.content[0].text).toContain('write');

    // Revoke token -> immediate 401 on /mcp
    const revokeRes = await fetch(`${instance.url}/api/v1/tokens/${roToken.id}`, {
      method: 'DELETE',
      headers: { Cookie: adminCookie },
    });
    expect(revokeRes.status).toBe(200);

    const afterRevokeRes = await fetch(`${instance.url}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${roSecret}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'ping', params: {} }),
    });
    expect(afterRevokeRes.status).toBe(401);
  });

  test('API tokens are encrypted at rest and can be revealed repeatedly by session owner only', async () => {
    const createRes = await fetch(`${instance.url}/api/v1/tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookie,
      },
      body: JSON.stringify({ name: 'Repeatable View Token', scopes: ['read', 'write'] }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      token: { id: string; canReveal: boolean };
      secret: string;
    };
    expect(created.token.canReveal).toBe(true);
    expect(created.secret.startsWith('tm_live_')).toBe(true);

    // Listing exposes canReveal without leaking plaintext
    const listRes = await fetch(`${instance.url}/api/v1/tokens`, {
      headers: { Cookie: adminCookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      tokens: Array<{ id: string; canReveal: boolean; secret?: string; encryptedSecret?: string }>;
    };
    const listed = listBody.tokens.find((t) => t.id === created.token.id);
    expect(listed?.canReveal).toBe(true);
    expect(listed?.secret).toBeUndefined();
    expect(listed?.encryptedSecret).toBeUndefined();

    // Session owner can reveal multiple times with Cache-Control: no-store
    for (let i = 0; i < 2; i++) {
      const revealRes = await fetch(`${instance.url}/api/v1/tokens/${created.token.id}/reveal`, {
        method: 'POST',
        headers: { Cookie: adminCookie },
      });
      expect(revealRes.status).toBe(200);
      expect(revealRes.headers.get('cache-control')).toBe('no-store');
      const revealed = (await revealRes.json()) as { id: string; secret: string };
      expect(revealed.id).toBe(created.token.id);
      expect(revealed.secret).toBe(created.secret);
    }

    // Bearer token itself cannot call reveal (cookie session required -> 403)
    const bearerRevealRes = await fetch(`${instance.url}/api/v1/tokens/${created.token.id}/reveal`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${created.secret}` },
    });
    expect(bearerRevealRes.status).toBe(403);

    // After revocation, reveal returns 404
    const delRes = await fetch(`${instance.url}/api/v1/tokens/${created.token.id}`, {
      method: 'DELETE',
      headers: { Cookie: adminCookie },
    });
    expect(delRes.status).toBe(200);

    const afterRevokeReveal = await fetch(
      `${instance.url}/api/v1/tokens/${created.token.id}/reveal`,
      {
        method: 'POST',
        headers: { Cookie: adminCookie },
      }
    );
    expect(afterRevokeReveal.status).toBe(404);
  });
});
