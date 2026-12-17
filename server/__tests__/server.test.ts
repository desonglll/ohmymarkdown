import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'bun:test';
import {
  OssClient,
  computeContentMd5,
  encodeOssKey,
  parseListObjectsXml,
  sanitizeEndpoint,
  sanitizePrefix,
  signRequest,
} from '../ossClient.ts';
import { DurableStorageEngine } from '../storage.ts';
import { SESSION_COOKIE_NAME, hashPassword, verifyPassword } from '../auth.ts';
import {
  createTypoMarkServer,
  getClientIp,
  isAllowedOrigin,
  type TypoMarkServerInstance,
} from '../index.ts';

const tempDirs: string[] = [];
const runningServers: TypoMarkServerInstance[] = [];

async function makeTempDir(label: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `typomark-${label}-`));
  tempDirs.push(dir);
  return dir;
}

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  if (!match) {
    throw new Error(`Expected ${SESSION_COOKIE_NAME} cookie in Set-Cookie: "${setCookie}"`);
  }
  return `${SESSION_COOKIE_NAME}=${match[1]}`;
}

afterEach(async () => {
  while (runningServers.length > 0) {
    const srv = runningServers.pop()!;
    await srv.stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Aliyun OSS Client (Signature, XML Parsing & Retry)', () => {
  test('signRequest computes canonical Aliyun OSS REST v1 HMAC-SHA1 signature', () => {
    const body = new TextEncoder().encode('# Hello Aliyun OSS\n');
    const contentMd5 = computeContentMd5(body);
    const date = 'Tue, 15 Dec 2026 08:00:00 GMT';

    const signed = signRequest({
      method: 'PUT',
      bucket: 'sd-share-player',
      objectKey: 'md-online/workspaces/default/docs/doc-1/current.md',
      contentMd5,
      contentType: 'text/markdown; charset=utf-8',
      date,
      accessKeyId: 'LTAI_TEST_KEY',
      accessKeySecret: 'TEST_SECRET_123456',
      ossHeaders: {
        'X-OSS-Meta-Author': 'typomark',
        'x-oss-acl': 'private',
      },
    });

    const expectedStringToSign = [
      'PUT',
      contentMd5,
      'text/markdown; charset=utf-8',
      date,
      'x-oss-acl:private\nx-oss-meta-author:typomark\n/sd-share-player/md-online/workspaces/default/docs/doc-1/current.md',
    ].join('\n');

    const expectedSig = crypto
      .createHmac('sha1', 'TEST_SECRET_123456')
      .update(expectedStringToSign, 'utf8')
      .digest('base64');

    expect(signed.stringToSign).toBe(expectedStringToSign);
    expect(signed.signature).toBe(expectedSig);
    expect(signed.authorization).toBe(`OSS LTAI_TEST_KEY:${expectedSig}`);
  });

  test('sanitizeEndpoint, sanitizePrefix and encodeOssKey normalize paths safely', () => {
    expect(sanitizeEndpoint('https://oss-cn-shanghai.aliyuncs.com/')).toBe(
      'oss-cn-shanghai.aliyuncs.com'
    );
    expect(sanitizePrefix('/md-online/prod/')).toBe('md-online/prod');
    expect(encodeOssKey('/workspaces/default/docs/my doc/file #1.md')).toBe(
      'workspaces/default/docs/my%20doc/file%20%231.md'
    );
  });

  test('parseListObjectsXml parses ListObjectsV2 XML including entities and continuation token', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <Name>sd-share-player</Name>
  <Prefix>md-online/workspaces/default/docs/doc-1/revisions/</Prefix>
  <IsTruncated>true</IsTruncated>
  <NextContinuationToken>token-page-2&amp;next</NextContinuationToken>
  <Contents>
    <Key>md-online/workspaces/default/docs/doc-1/revisions/v000001-1700000000000.md</Key>
    <LastModified>2026-12-15T08:00:00.000Z</LastModified>
    <ETag>&quot;d41d8cd98f00b204e9800998ecf8427e&quot;</ETag>
    <Size>128</Size>
  </Contents>
  <Contents>
    <Key>md-online/workspaces/default/docs/doc-1/revisions/v000002-1700000060000.md</Key>
    <LastModified>2026-12-15T08:01:00.000Z</LastModified>
    <ETag>&quot;abc123&quot;</ETag>
    <Size>512</Size>
  </Contents>
</ListBucketResult>`;

    const parsed = parseListObjectsXml(xml);
    expect(parsed.isTruncated).toBe(true);
    expect(parsed.nextContinuationToken).toBe('token-page-2&next');
    expect(parsed.objects).toHaveLength(2);
    expect(parsed.objects[0]).toEqual({
      key: 'md-online/workspaces/default/docs/doc-1/revisions/v000001-1700000000000.md',
      size: 128,
      lastModified: '2026-12-15T08:00:00.000Z',
      etag: '"d41d8cd98f00b204e9800998ecf8427e"',
    });
    expect(parsed.objects[1].size).toBe(512);
  });

  test('OssClient retries transient 5xx PUT failures and follows ListObjectsV2 pagination', async () => {
    let putAttempts = 0;
    let listCalls = 0;
    let capturedMd5 = '';
    let capturedAuth = '';
    let capturedUrl = '';

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (method === 'PUT') {
        putAttempts++;
        capturedUrl = url;
        const headers = new Headers(init?.headers);
        capturedMd5 = headers.get('Content-MD5') ?? '';
        capturedAuth = headers.get('Authorization') ?? '';

        if (putAttempts < 3) {
          return new Response('Service Unavailable', { status: 503 });
        }
        return new Response(null, { status: 200, headers: { ETag: '"ok-etag"' } });
      }

      if (method === 'GET' && url.includes('list-type=2')) {
        listCalls++;
        if (listCalls === 1) {
          return new Response(
            `<ListBucketResult>
              <IsTruncated>true</IsTruncated>
              <NextContinuationToken>page2</NextContinuationToken>
              <Contents><Key>md-online/a.md</Key><Size>10</Size><LastModified>2026-01-01T00:00:00Z</LastModified><ETag>"1"</ETag></Contents>
            </ListBucketResult>`,
            { status: 200 }
          );
        }
        return new Response(
          `<ListBucketResult>
            <IsTruncated>false</IsTruncated>
            <Contents><Key>md-online/b.md</Key><Size>20</Size><LastModified>2026-01-02T00:00:00Z</LastModified><ETag>"2"</ETag></Contents>
          </ListBucketResult>`,
          { status: 200 }
        );
      }

      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const client = new OssClient({
      endpoint: 'https://oss-cn-shanghai.aliyuncs.com',
      bucket: 'sd-share-player',
      accessKeyId: 'KEY_ID',
      accessKeySecret: 'KEY_SECRET',
      prefix: 'md-online',
      retryBaseDelayMs: 5,
      maxRetries: 3,
      fetchImpl: mockFetch,
    });

    expect(client.isCloudEnabled).toBe(true);

    const payload = '# Retry Verified';
    const putRes = await client.putObject('md-online/test.md', payload, 'text/markdown');
    expect(putAttempts).toBe(3);
    expect(putRes.etag).toBe('"ok-etag"');
    expect(capturedUrl).toBe('https://sd-share-player.oss-cn-shanghai.aliyuncs.com/md-online/test.md');
    expect(capturedMd5).toBe(computeContentMd5(new TextEncoder().encode(payload)));
    expect(capturedAuth.startsWith('OSS KEY_ID:')).toBe(true);

    const listed = await client.listObjects('md-online/');
    expect(listCalls).toBe(2);
    expect(listed.map((o) => o.key)).toEqual(['md-online/a.md', 'md-online/b.md']);
  });
});

describe('Durable Storage Engine (Zero-Data-Loss, Revisions, Conflicts & Retry Queue)', () => {
  test('supports CRUD, version increments, auto-revisions, soft-delete Trash & restore', async () => {
    const tmp = await makeTempDir('storage');
    const oss = new OssClient({
      endpoint: '',
      bucket: '',
      accessKeyId: '',
      accessKeySecret: '',
      prefix: 'md-online',
      localFallbackDir: path.join(tmp, 'oss-fallback'),
    });

    const storage = new DurableStorageEngine({
      oss,
      dataDir: path.join(tmp, 'data'),
      retryIntervalMs: 0,
      revisionMinIntervalMs: 60_000,
      revisionMinCharDelta: 200,
    });
    await storage.init();

    // 1. Create doc -> v1 + initial revision
    const created = await storage.createDoc('default', {
      id: 'welcome-doc',
      title: 'Welcome',
      folder: 'Notes',
      content: '# Welcome\nInitial content.',
    });
    expect(created.version).toBe(1);
    expect(created.title).toBe('Welcome');

    let revs = await storage.listRevisions('default', 'welcome-doc');
    expect(revs.length).toBe(1);
    expect(revs[0].version).toBe(1);

    // 2. Small update (< 200 chars, < 60s) -> increments version without extra revision
    const smallUpdate = await storage.updateDoc('default', 'welcome-doc', {
      content: '# Welcome\nInitial content!!',
      baseVersion: 1,
    });
    expect(smallUpdate.status).toBe('ok');
    if (smallUpdate.status === 'ok') {
      expect(smallUpdate.doc.version).toBe(2);
      expect(smallUpdate.revisionKey).toBeUndefined();
    }

    // 3. Large update (>= 200 chars) -> creates automatic revision snapshot!
    const largeText = '# Welcome\n' + 'A'.repeat(260);
    const largeUpdate = await storage.updateDoc('default', 'welcome-doc', {
      content: largeText,
      baseVersion: 2,
    });
    expect(largeUpdate.status).toBe('ok');
    if (largeUpdate.status === 'ok') {
      expect(largeUpdate.doc.version).toBe(3);
      expect(largeUpdate.revisionKey).toBeDefined();
    }

    revs = await storage.listRevisions('default', 'welcome-doc');
    expect(revs.length).toBe(2);

    // 4. Optimistic concurrency conflict -> preserves incoming content as conflict revision!
    const conflictRes = await storage.updateDoc('default', 'welcome-doc', {
      content: '# Conflicting offline draft from another tab',
      baseVersion: 1, // stale! server is at v3
    });
    expect(conflictRes.status).toBe('conflict');
    if (conflictRes.status === 'conflict') {
      expect(conflictRes.serverDoc.version).toBe(3);
      expect(conflictRes.conflictRevisionKey).toContain('-conflict-');

      const preserved = await storage.getRevisionContent(
        'default',
        'welcome-doc',
        conflictRes.conflictRevisionKey
      );
      expect(preserved?.content).toBe('# Conflicting offline draft from another tab');
    }

    // 5. Soft-delete to Trash -> creates pre-delete snapshot, hides from default list
    const deletedMeta = await storage.deleteDoc('default', 'welcome-doc');
    expect(deletedMeta?.deletedAt).toBeTruthy();

    const activeDocs = await storage.listDocs('default', false);
    expect(activeDocs.find((d) => d.id === 'welcome-doc')).toBeUndefined();

    const allWithTrash = await storage.listDocs('default', true);
    expect(allWithTrash.find((d) => d.id === 'welcome-doc')?.deletedAt).toBeTruthy();

    // 6. Restore from Trash
    const restored = await storage.restoreDoc('default', 'welcome-doc');
    expect(restored?.deletedAt).toBeNull();
    expect(restored?.content).toBe(largeText);

    await storage.shutdown();
  });

  test('queues failed OSS writes to pending-oss-sync.json and flushes when OSS recovers', async () => {
    const tmp = await makeTempDir('retry-queue');
    let failOss = true;

    const oss = new OssClient({
      endpoint: '',
      bucket: '',
      accessKeyId: '',
      accessKeySecret: '',
      prefix: 'md-online',
      localFallbackDir: path.join(tmp, 'oss-fallback'),
    });

    const originalPut = oss.putObject.bind(oss);
    oss.putObject = async (key, body, contentType) => {
      if (failOss) {
        throw new Error('Simulated OSS outage');
      }
      return originalPut(key, body, contentType);
    };

    const dataDir = path.join(tmp, 'data');
    const storage = new DurableStorageEngine({
      oss,
      dataDir,
      retryIntervalMs: 0,
    });
    await storage.init();

    const doc = await storage.createDoc('default', {
      id: 'offline-safe',
      title: 'Survives Outage',
      content: '# Zero Data Loss Guaranteed',
    });

    expect(doc.version).toBe(1);
    expect(storage.getPendingOssWriteCount()).toBeGreaterThanOrEqual(3); // current.md + rev + index.json

    // Verify local read still works immediately even while OSS is down
    const localRead = await storage.getDoc('default', 'offline-safe');
    expect(localRead?.content).toBe('# Zero Data Loss Guaranteed');

    // Recover OSS and flush pending queue
    failOss = false;
    const flushRes = await storage.flushPendingOssWrites();
    expect(flushRes.remaining).toBe(0);
    expect(flushRes.succeeded).toBeGreaterThanOrEqual(3);

    // Verify OSS now actually has current.md!
    const fromOss = await oss.getObject(doc.ossKey);
    expect(fromOss).not.toBeNull();
    expect(new TextDecoder().decode(fromOss!.body)).toBe('# Zero Data Loss Guaranteed');

    // Simulate server restart on same dataDir
    await storage.shutdown();
    const restarted = new DurableStorageEngine({
      oss,
      dataDir,
      retryIntervalMs: 0,
    });
    await restarted.init();
    const afterRestart = await restarted.getDoc('default', 'offline-safe');
    expect(afterRestart?.content).toBe('# Zero Data Loss Guaranteed');
    await restarted.shutdown();
  });

  test('deduplicates content-addressed assets by SHA-256', async () => {
    const tmp = await makeTempDir('assets');
    const oss = new OssClient({
      endpoint: '',
      bucket: '',
      accessKeyId: '',
      accessKeySecret: '',
      localFallbackDir: path.join(tmp, 'oss-fallback'),
    });
    const storage = new DurableStorageEngine({
      oss,
      dataDir: path.join(tmp, 'data'),
      retryIntervalMs: 0,
    });
    await storage.init();

    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const first = await storage.saveAsset('default', pngBytes, 'image/png', 'diagram.png');
    expect(first.deduplicated).toBe(false);
    expect(first.url).toMatch(/^\/api\/v1\/assets\/[a-f0-9]{64}\.png$/);

    const second = await storage.saveAsset('default', pngBytes, 'image/png', 'copy.png');
    expect(second.deduplicated).toBe(true);
    expect(second.url).toBe(first.url);
    expect(second.key).toBe(first.key);

    const loaded = await storage.getAsset('default', first.filename);
    expect(loaded?.contentType).toBe('image/png');
    expect(Array.from(loaded!.bytes)).toEqual(Array.from(pngBytes));

    await storage.shutdown();
  });
});

describe('HTTP API & Real-Time SSE Integration (Authenticated)', () => {
  test('enforces auth (401) and supports full HTTP round-trip: bootstrap admin, docs CRUD, conflict 409, revisions restore, assets & SSE', async () => {
    const tmp = await makeTempDir('http');
    const srv = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: tmp,
      retryIntervalMs: 0,
      heartbeatIntervalMs: 60_000,
      disableRateLimit: true,
    });
    runningServers.push(srv);

    const base = srv.url;

    // 1. Health check (public, does not expose workspaces)
    const healthRes = await fetch(`${base}/api/v1/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as {
      ok: boolean;
      storage: string;
      pendingOssWrites: number;
      authRequired: boolean;
      needsSetup: boolean;
      workspaces?: unknown;
    };
    expect(health.ok).toBe(true);
    expect(health.storage).toBe('local');
    expect(health.pendingOssWrites).toBe(0);
    expect(health.authRequired).toBe(true);
    expect(health.needsSetup).toBe(true);
    expect(health.workspaces).toBeUndefined();

    // 2. Unauthenticated requests to protected endpoints MUST return 401
    expect((await fetch(`${base}/api/v1/docs`)).status).toBe(401);
    expect((await fetch(`${base}/api/v1/docs/api-doc-1`)).status).toBe(401);
    expect((await fetch(`${base}/api/v1/events`)).status).toBe(401);
    expect((await fetch(`${base}/api/v1/assets/test.png`)).status).toBe(401);
    expect((await fetch(`${base}/api/v1/admin/users`)).status).toBe(401);

    const meBefore = (await (await fetch(`${base}/api/v1/auth/me`)).json()) as {
      authenticated: boolean;
      needsSetup: boolean;
      allowRegistration: boolean;
      user: unknown;
    };
    expect(meBefore).toEqual({
      authenticated: false,
      needsSetup: true,
      allowRegistration: true,
      user: null,
    });

    // 3. First-run bootstrap: register first user -> becomes admin with workspaceId = 'default'
    const regRes = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'Admin.One',
        password: 'super-secret-password',
        displayName: 'Primary Admin',
      }),
    });
    expect(regRes.status).toBe(201);
    const setCookieHeader = regRes.headers.get('set-cookie') ?? '';
    expect(setCookieHeader).toContain('HttpOnly');
    expect(setCookieHeader).toContain('SameSite=Lax');
    expect(setCookieHeader).toContain('Path=/');
    expect(setCookieHeader).toContain('Max-Age=2592000');

    const adminCookie = extractSessionCookie(regRes);
    const regJson = (await regRes.json()) as {
      user: {
        id: string;
        username: string;
        displayName: string;
        role: string;
        workspaceId: string;
        passwordHash?: string;
      };
      needsSetup: boolean;
    };
    expect(regJson.needsSetup).toBe(false);
    expect(regJson.user.username).toBe('admin.one');
    expect(regJson.user.role).toBe('admin');
    expect(regJson.user.workspaceId).toBe('default');
    expect(regJson.user.passwordHash).toBeUndefined();

    // 4. Connect authenticated SSE client before mutating docs
    const sseAbort = new AbortController();
    const sseRes = await fetch(`${base}/api/v1/events?clientId=listener-tab`, {
      headers: { Cookie: adminCookie },
      signal: sseAbort.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    expect(sseRes.headers.get('x-accel-buffering')).toBe('no');

    const receivedEvents: Array<{ event: string; data: unknown }> = [];
    const sseReader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';

    const pumpSse = (async () => {
      try {
        while (true) {
          const { done, value } = await sseReader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });
          const frames = sseBuffer.split('\n\n');
          sseBuffer = frames.pop() ?? '';
          for (const frame of frames) {
            const lines = frame.split('\n');
            let eventName = 'message';
            let dataStr = '';
            for (const line of lines) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
            }
            if (dataStr) {
              receivedEvents.push({ event: eventName, data: JSON.parse(dataStr) });
            }
          }
        }
      } catch {
        // Expected on abort
      }
    })();

    // Wait briefly for initial presence frame
    await new Promise((r) => setTimeout(r, 40));

    // 5. Create doc
    const createRes = await fetch(`${base}/api/v1/docs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'editor-tab',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        id: 'api-doc-1',
        title: 'API Spec',
        folder: 'Docs',
        content: '# API Spec\nVersion 1 content',
      }),
    });
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as {
      doc: { id: string; version: number; content: string };
    };
    expect(createdJson.doc.version).toBe(1);

    // 6. Update doc with forceRevision
    const updateRes = await fetch(`${base}/api/v1/docs/api-doc-1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'editor-tab',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        title: 'API Spec v2',
        folder: 'Docs',
        content: '# API Spec\nVersion 2 updated content',
        baseVersion: 1,
        forceRevision: true,
      }),
    });
    expect(updateRes.status).toBe(200);
    const updatedJson = (await updateRes.json()) as {
      doc: { version: number };
      revisionKey?: string;
    };
    expect(updatedJson.doc.version).toBe(2);
    expect(updatedJson.revisionKey).toBeTruthy();

    // 7. Trigger 409 conflict with stale baseVersion
    const conflictRes = await fetch(`${base}/api/v1/docs/api-doc-1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'stale-tab',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        content: '# Stale tab content that must not be lost',
        baseVersion: 1,
      }),
    });
    expect(conflictRes.status).toBe(409);
    const conflictJson = (await conflictRes.json()) as {
      conflict: boolean;
      serverDoc: { version: number };
      conflictRevisionKey: string;
    };
    expect(conflictJson.conflict).toBe(true);
    expect(conflictJson.serverDoc.version).toBe(2);

    // 8. List revisions and restore v1
    const listRevRes = await fetch(`${base}/api/v1/docs/api-doc-1/revisions`, {
      headers: { Cookie: adminCookie },
    });
    expect(listRevRes.status).toBe(200);
    const { revisions } = (await listRevRes.json()) as {
      revisions: Array<{ key: string; version: number; reason?: string }>;
    };
    expect(revisions.length).toBeGreaterThanOrEqual(3); // v1, v2 manual, conflict draft
    expect(revisions.some((r) => r.reason === 'conflict')).toBe(true);

    const v1Rev = revisions.find((r) => r.version === 1 && !r.reason)!;
    expect(v1Rev).toBeDefined();

    const getRevRes = await fetch(
      `${base}/api/v1/docs/api-doc-1/revisions/${encodeURIComponent(v1Rev.key)}`,
      { headers: { Cookie: adminCookie } }
    );
    expect(getRevRes.status).toBe(200);
    const revBody = (await getRevRes.json()) as { content: string };
    expect(revBody.content).toBe('# API Spec\nVersion 1 content');

    const restoreRevRes = await fetch(
      `${base}/api/v1/docs/api-doc-1/revisions/${encodeURIComponent(v1Rev.key)}/restore`,
      {
        method: 'POST',
        headers: { 'X-Client-Id': 'editor-tab', Cookie: adminCookie },
      }
    );
    expect(restoreRevRes.status).toBe(200);
    const restoredRevJson = (await restoreRevRes.json()) as {
      doc: { version: number; content: string };
    };
    expect(restoredRevJson.doc.version).toBe(3);
    expect(restoredRevJson.doc.content).toBe('# API Spec\nVersion 1 content');

    // 9. Soft-delete & restore from Trash
    const delRes = await fetch(`${base}/api/v1/docs/api-doc-1`, {
      method: 'DELETE',
      headers: { 'X-Client-Id': 'editor-tab', Cookie: adminCookie },
    });
    expect(delRes.status).toBe(200);

    const restoreTrashRes = await fetch(`${base}/api/v1/docs/api-doc-1/restore`, {
      method: 'POST',
      headers: { 'X-Client-Id': 'editor-tab', Cookie: adminCookie },
    });
    expect(restoreTrashRes.status).toBe(200);

    // 10. Assets upload (multipart) & download
    const form = new FormData();
    const imgData = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 42, 43]);
    form.append('file', new File([imgData], 'shot.png', { type: 'image/png' }));

    const uploadRes = await fetch(`${base}/api/v1/assets`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: form,
    });
    expect(uploadRes.status).toBe(201);
    const uploadJson = (await uploadRes.json()) as { url: string; size: number };
    expect(uploadJson.size).toBe(imgData.byteLength);

    const downloadRes = await fetch(`${base}${uploadJson.url}`, {
      headers: { Cookie: adminCookie },
    });
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get('content-type')).toBe('image/png');
    expect(downloadRes.headers.get('cache-control')).toContain('private');
    expect(downloadRes.headers.get('cache-control')).toContain('immutable');
    const downloadedBytes = new Uint8Array(await downloadRes.arrayBuffer());
    expect(Array.from(downloadedBytes)).toEqual(Array.from(imgData));

    // 11. Path traversal / invalid doc ID rejected with 400
    const badDocRes = await fetch(`${base}/api/v1/docs/..%2Fsecret`, {
      headers: { Cookie: adminCookie },
    });
    expect(badDocRes.status).toBe(400);

    // 12. Verify SSE received presence, doc.created, doc.updated, doc.deleted, doc.restored
    await new Promise((r) => setTimeout(r, 60));
    sseAbort.abort();
    await pumpSse;

    const eventNames = receivedEvents.map((e) => e.event);
    expect(eventNames).toContain('presence');
    expect(eventNames).toContain('doc.created');
    expect(eventNames).toContain('doc.updated');
    expect(eventNames).toContain('doc.deleted');
    expect(eventNames).toContain('doc.restored');
  });
});

describe('Auth, Workspace Isolation, RBAC, Session Revocation & Persistence', () => {
  test('password hashing uses scrypt with random salt and timingSafeEqual verification', async () => {
    const h1 = await hashPassword('my-pass-123');
    const h2 = await hashPassword('my-pass-123');
    expect(h1.startsWith('scrypt:')).toBe(true);
    expect(h1).not.toBe(h2); // distinct random salt
    expect(await verifyPassword('my-pass-123', h1)).toBe(true);
    expect(await verifyPassword('wrong-pass', h1)).toBe(false);
    expect(await verifyPassword('my-pass-123', 'invalid-hash')).toBe(false);
  });

  test('strictly isolates workspaces between users, enforces admin RBAC, revocation, safety guards & registration toggle', async () => {
    const tmp = await makeTempDir('auth-rbac');
    const srv = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: tmp,
      retryIntervalMs: 0,
      heartbeatIntervalMs: 60_000,
      disableRateLimit: true,
    });
    runningServers.push(srv);
    const base = srv.url;

    // 1. Register admin (user 1) -> workspaceId = 'default'
    const adminReg = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' },
      body: JSON.stringify({ username: 'alice', password: 'password123', displayName: 'Alice' }),
    });
    expect(adminReg.status).toBe(201);
    expect(adminReg.headers.get('set-cookie')).toContain('Secure');
    const adminCookie = extractSessionCookie(adminReg);
    const { user: adminUser } = (await adminReg.json()) as {
      user: { id: string; workspaceId: string; role: string };
    };
    expect(adminUser.role).toBe('admin');
    expect(adminUser.workspaceId).toBe('default');

    // Admin creates a secret doc & uploads an asset in 'default' workspace
    const adminDocRes = await fetch(`${base}/api/v1/docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        id: 'alice-secret',
        title: 'Alice Secret',
        content: '# Top Secret Admin Doc',
      }),
    });
    expect(adminDocRes.status).toBe(201);

    const adminAssetRes = await fetch(`${base}/api/v1/assets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Filename': 'secret.png',
        Cookie: adminCookie,
      },
      body: new Uint8Array([1, 2, 3, 4, 5]),
    });
    expect(adminAssetRes.status).toBe(201);
    const adminAsset = (await adminAssetRes.json()) as { url: string };

    // 2. Register second user (bob) -> role = 'user', isolated workspace 'u_<id>'
    const bobReg = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'bobpassword', displayName: 'Bob' }),
    });
    expect(bobReg.status).toBe(201);
    let bobCookie = extractSessionCookie(bobReg);
    const { user: bobUser } = (await bobReg.json()) as {
      user: { id: string; workspaceId: string; role: string };
    };
    expect(bobUser.role).toBe('user');
    expect(bobUser.workspaceId).toBe(`u_${bobUser.id}`);

    // Duplicate username rejected with 409
    const dupReg = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'BOB', password: 'otherpassword' }),
    });
    expect(dupReg.status).toBe(409);

    // 3. Strict Workspace Isolation: Bob tries to read Alice's workspace via ?ws=default and X-Workspace-Id: default
    const bobListTampered = await fetch(`${base}/api/v1/docs?ws=default`, {
      headers: { Cookie: bobCookie, 'X-Workspace-Id': 'default' },
    });
    expect(bobListTampered.status).toBe(200);
    const bobDocs = (await bobListTampered.json()) as { docs: Array<{ id: string }> };
    expect(bobDocs.docs).toHaveLength(0);

    const bobGetAliceDoc = await fetch(`${base}/api/v1/docs/alice-secret?ws=default`, {
      headers: { Cookie: bobCookie, 'X-Workspace-Id': 'default' },
    });
    expect(bobGetAliceDoc.status).toBe(404);

    const bobGetAliceAsset = await fetch(`${base}${adminAsset.url}?ws=default`, {
      headers: { Cookie: bobCookie, 'X-Workspace-Id': 'default' },
    });
    expect(bobGetAliceAsset.status).toBe(404);

    // Bob creates his own doc; Alice cannot see it either
    const bobCreateRes = await fetch(`${base}/api/v1/docs?ws=default`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: bobCookie,
        'X-Workspace-Id': 'default',
      },
      body: JSON.stringify({ id: 'bob-note', title: 'Bob Note', content: 'Hello Bob' }),
    });
    expect(bobCreateRes.status).toBe(201);

    const aliceList = (await (
      await fetch(`${base}/api/v1/docs?ws=${bobUser.workspaceId}`, {
        headers: { Cookie: adminCookie, 'X-Workspace-Id': bobUser.workspaceId },
      })
    ).json()) as { docs: Array<{ id: string }> };
    expect(aliceList.docs.map((d) => d.id)).toEqual(['alice-secret']);

    // 4. RBAC: Bob cannot access admin endpoints (403)
    expect(
      (await fetch(`${base}/api/v1/admin/users`, { headers: { Cookie: bobCookie } })).status
    ).toBe(403);
    expect(
      (
        await fetch(`${base}/api/v1/admin/settings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: bobCookie },
          body: JSON.stringify({ allowRegistration: false }),
        })
      ).status
    ).toBe(403);

    // 5. Profile update & self password change (invalidates old cookie!)
    const profRes = await fetch(`${base}/api/v1/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: bobCookie },
      body: JSON.stringify({ displayName: 'Robert' }),
    });
    expect(profRes.status).toBe(200);
    expect(((await profRes.json()) as { user: { displayName: string } }).user.displayName).toBe(
      'Robert'
    );

    const oldBobCookie = bobCookie;
    const pwdRes = await fetch(`${base}/api/v1/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: oldBobCookie },
      body: JSON.stringify({ currentPassword: 'bobpassword', newPassword: 'bobpassword2' }),
    });
    expect(pwdRes.status).toBe(200);
    bobCookie = extractSessionCookie(pwdRes);

    // Old cookie is immediately revoked -> 401
    expect(
      (await fetch(`${base}/api/v1/docs`, { headers: { Cookie: oldBobCookie } })).status
    ).toBe(401);
    // New cookie works
    expect(
      (await fetch(`${base}/api/v1/docs`, { headers: { Cookie: bobCookie } })).status
    ).toBe(200);

    // 6. Admin disables Bob -> immediately invalidates Bob's cookie (401) & blocks login (403)
    const disableRes = await fetch(`${base}/api/v1/admin/users/${bobUser.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ disabled: true }),
    });
    expect(disableRes.status).toBe(200);

    expect(
      (await fetch(`${base}/api/v1/docs`, { headers: { Cookie: bobCookie } })).status
    ).toBe(401);

    const disabledLoginRes = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'bobpassword2' }),
    });
    expect(disabledLoginRes.status).toBe(403);

    // Wrong password for disabled/active user still returns 401
    const badCredsRes = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'wrongpassword' }),
    });
    expect(badCredsRes.status).toBe(401);

    // 7. Re-enable Bob & admin resets Bob's password -> invalidates active cookie
    await fetch(`${base}/api/v1/admin/users/${bobUser.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ disabled: false }),
    });

    const bobLogin2 = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'bobpassword2' }),
    });
    expect(bobLogin2.status).toBe(200);
    const bobPreResetCookie = extractSessionCookie(bobLogin2);

    const resetRes = await fetch(`${base}/api/v1/admin/users/${bobUser.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ password: 'adminResetPassword' }),
    });
    expect(resetRes.status).toBe(200);

    // Pre-reset cookie is immediately revoked -> 401
    expect(
      (await fetch(`${base}/api/v1/docs`, { headers: { Cookie: bobPreResetCookie } })).status
    ).toBe(401);

    // Login with reset password works
    const bobLogin3 = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'adminResetPassword' }),
    });
    expect(bobLogin3.status).toBe(200);
    const bobLogoutCookie = extractSessionCookie(bobLogin3);

    // Logout revokes cookie explicitly
    const logoutRes = await fetch(`${base}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Cookie: bobLogoutCookie },
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(
      (await fetch(`${base}/api/v1/docs`, { headers: { Cookie: bobLogoutCookie } })).status
    ).toBe(401);

    // 8. Admin safety guards: cannot delete self, cannot disable or demote last active admin
    expect(
      (
        await fetch(`${base}/api/v1/admin/users/${adminUser.id}`, {
          method: 'DELETE',
          headers: { Cookie: adminCookie },
        })
      ).status
    ).toBe(400);

    expect(
      (
        await fetch(`${base}/api/v1/admin/users/${adminUser.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
          body: JSON.stringify({ disabled: true }),
        })
      ).status
    ).toBe(400);

    expect(
      (
        await fetch(`${base}/api/v1/admin/users/${adminUser.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
          body: JSON.stringify({ role: 'user' }),
        })
      ).status
    ).toBe(400);

    // 9. Toggle allowRegistration = false -> blocks public register (403) while admin can still create users (201)
    const toggleRes = await fetch(`${base}/api/v1/admin/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ allowRegistration: false }),
    });
    expect(toggleRes.status).toBe(200);

    const blockedReg = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'charlie', password: 'password123' }),
    });
    expect(blockedReg.status).toBe(403);

    const adminCreatedRes = await fetch(`${base}/api/v1/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        username: 'charlie',
        password: 'password123',
        displayName: 'Charlie',
        role: 'user',
      }),
    });
    expect(adminCreatedRes.status).toBe(201);

    const usersListRes = await fetch(`${base}/api/v1/admin/users`, {
      headers: { Cookie: adminCookie },
    });
    expect(usersListRes.status).toBe(200);
    const usersListJson = (await usersListRes.json()) as {
      users: Array<{ username: string }>;
      allowRegistration: boolean;
    };
    expect(usersListJson.allowRegistration).toBe(false);
    expect(usersListJson.users.map((u) => u.username)).toEqual(['alice', 'bob', 'charlie']);

    // Admin can delete bob
    const delBobRes = await fetch(`${base}/api/v1/admin/users/${bobUser.id}`, {
      method: 'DELETE',
      headers: { Cookie: adminCookie },
    });
    expect(delBobRes.status).toBe(200);
  });

  test('persists users, config, session secret & revocations across server restarts and hydrates from OSS', async () => {
    const tmp = await makeTempDir('auth-persist');
    const ossDir = path.join(tmp, 'shared-oss');
    const dataDir1 = path.join(tmp, 'data-1');

    const makeOss = () =>
      new OssClient({
        endpoint: '',
        bucket: '',
        accessKeyId: '',
        accessKeySecret: '',
        prefix: 'md-online',
        localFallbackDir: ossDir,
      });

    // Boot server 1
    const srv1 = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: dataDir1,
      oss: makeOss(),
      retryIntervalMs: 0,
      heartbeatIntervalMs: 60_000,
      disableRateLimit: true,
    });
    runningServers.push(srv1);

    const reg = await fetch(`${srv1.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'founder', password: 'founder-password' }),
    });
    expect(reg.status).toBe(201);
    const keepCookie = extractSessionCookie(reg);

    // Login a second session and log it out (revoked)
    const login2 = await fetch(`${srv1.url}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'founder', password: 'founder-password' }),
    });
    const revokedCookie = extractSessionCookie(login2);
    await fetch(`${srv1.url}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Cookie: revokedCookie },
    });

    // Disable public registration
    await fetch(`${srv1.url}/api/v1/admin/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: keepCookie },
      body: JSON.stringify({ allowRegistration: false }),
    });

    await srv1.stop();
    runningServers.pop();

    // Restart server 2 on SAME dataDir -> cookie stays valid, revoked stays revoked!
    const srv2 = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: dataDir1,
      oss: makeOss(),
      retryIntervalMs: 0,
      heartbeatIntervalMs: 60_000,
      disableRateLimit: true,
    });
    runningServers.push(srv2);

    const meAfterRestart = (await (
      await fetch(`${srv2.url}/api/v1/auth/me`, { headers: { Cookie: keepCookie } })
    ).json()) as {
      authenticated: boolean;
      needsSetup: boolean;
      allowRegistration: boolean;
      user: { username: string } | null;
    };
    expect(meAfterRestart.authenticated).toBe(true);
    expect(meAfterRestart.needsSetup).toBe(false);
    expect(meAfterRestart.allowRegistration).toBe(false);
    expect(meAfterRestart.user?.username).toBe('founder');

    expect(
      (await fetch(`${srv2.url}/api/v1/docs`, { headers: { Cookie: revokedCookie } })).status
    ).toBe(401);

    await srv2.stop();
    runningServers.pop();

    // Cold-start server 3 on FRESH empty dataDir2 with same OSS -> hydrates users & config from OSS!
    const dataDir2 = path.join(tmp, 'data-fresh');
    const srv3 = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: dataDir2,
      oss: makeOss(),
      retryIntervalMs: 0,
      heartbeatIntervalMs: 60_000,
      disableRateLimit: true,
    });
    runningServers.push(srv3);

    const meCold = (await (await fetch(`${srv3.url}/api/v1/auth/me`)).json()) as {
      needsSetup: boolean;
      allowRegistration: boolean;
    };
    expect(meCold.needsSetup).toBe(false);
    expect(meCold.allowRegistration).toBe(false);

    const loginCold = await fetch(`${srv3.url}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'founder', password: 'founder-password' }),
    });
    expect(loginCold.status).toBe(200);
  });

  test('rate limits login and register requests per IP', async () => {
    const tmp = await makeTempDir('auth-ratelimit');
    const srv = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: tmp,
      retryIntervalMs: 0,
      heartbeatIntervalMs: 60_000,
      rateLimitMax: 3,
      rateLimitWindowMs: 60_000,
    });
    runningServers.push(srv);

    const headers = {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '203.0.113.42',
    };

    for (let i = 0; i < 3; i++) {
      const res = await fetch(`${srv.url}/api/v1/auth/login`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ username: 'nobody', password: 'wrongpassword' }),
      });
      expect(res.status).toBe(401);
    }

    const blocked = await fetch(`${srv.url}/api/v1/auth/login`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ username: 'nobody', password: 'wrongpassword' }),
    });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
  });
});

describe('HTTP Security Hardening (CORS, CSRF, Headers, Asset XSS, Body Caps & Rate Limits)', () => {
  test('blocks disallowed CORS origins, enforces CSRF on cookie mutations, and keeps MCP wildcard non-credentialed', async () => {
    const tmp = await makeTempDir('sec-cors-csrf');
    const srv = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: tmp,
      retryIntervalMs: 0,
      heartbeatIntervalMs: 60_000,
      disableRateLimit: true,
    });
    runningServers.push(srv);
    const base = srv.url;

    // 1. Disallowed origin gets NO ACAO and NO ACAC, while emitting Vary: Origin
    const evilHealth = await fetch(`${base}/api/v1/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(evilHealth.status).toBe(200);
    expect(evilHealth.headers.get('access-control-allow-origin')).toBeNull();
    expect(evilHealth.headers.get('access-control-allow-credentials')).toBeNull();
    expect(evilHealth.headers.get('vary')).toContain('Origin');

    const evilPreflight = await fetch(`${base}/api/v1/docs`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    });
    expect(evilPreflight.status).toBe(204);
    expect(evilPreflight.headers.get('access-control-allow-origin')).toBeNull();
    expect(evilPreflight.headers.get('access-control-allow-credentials')).toBeNull();
    expect(evilPreflight.headers.get('vary')).toContain('Origin');

    // Absent Origin omits credentials and wildcard
    const noOriginHealth = await fetch(`${base}/api/v1/health`);
    expect(noOriginHealth.headers.get('access-control-allow-credentials')).toBeNull();
    expect(noOriginHealth.headers.get('access-control-allow-origin')).toBeNull();

    // Allowed localhost Vite dev origin receives credentialed CORS
    const localDevHealth = await fetch(`${base}/api/v1/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(localDevHealth.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(localDevHealth.headers.get('access-control-allow-credentials')).toBe('true');
    expect(localDevHealth.headers.get('vary')).toContain('Origin');

    // ALLOWED_ORIGINS env & invalid origin handling in isAllowedOrigin
    const prevAllowed = process.env.ALLOWED_ORIGINS;
    process.env.ALLOWED_ORIGINS = 'https://notes.trusted.example, https://app.trusted.example/';
    try {
      const syntheticReq = new Request('https://api.example.com/api/v1/docs', {
        headers: { Host: 'api.example.com' },
      });
      expect(isAllowedOrigin('https://notes.trusted.example', syntheticReq)).toBe(true);
      expect(isAllowedOrigin('https://app.trusted.example', syntheticReq)).toBe(true);
      expect(isAllowedOrigin('https://api.example.com', syntheticReq)).toBe(true);
      expect(isAllowedOrigin('https://localhost.evil.example', syntheticReq)).toBe(false);
      expect(isAllowedOrigin('null', syntheticReq)).toBe(false);
      expect(isAllowedOrigin('javascript:alert(1)', syntheticReq)).toBe(false);
    } finally {
      if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = prevAllowed;
    }

    // 2. MCP / OAuth discovery returns wildcard '*' WITHOUT Access-Control-Allow-Credentials
    const mcpMetaRes = await fetch(`${base}/.well-known/oauth-protected-resource`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(mcpMetaRes.status).toBe(200);
    expect(mcpMetaRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(mcpMetaRes.headers.get('access-control-allow-credentials')).toBeNull();

    // 3. Register admin user and test cookie CSRF defense-in-depth
    const regRes = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'secadmin', password: 'password123' }),
    });
    expect(regRes.status).toBe(201);
    const cookie = extractSessionCookie(regRes);

    // Mutating cookie request with disallowed Origin -> 403
    const csrfOriginRes = await fetch(`${base}/api/v1/docs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ title: 'Blocked', content: 'nope' }),
    });
    expect(csrfOriginRes.status).toBe(403);
    expect(csrfOriginRes.headers.get('access-control-allow-origin')).toBeNull();
    expect(csrfOriginRes.headers.get('access-control-allow-credentials')).toBeNull();

    // Mutating cookie request with Sec-Fetch-Site: cross-site -> 403
    const csrfFetchSiteRes = await fetch(`${base}/api/v1/docs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({ title: 'Blocked 2', content: 'nope' }),
    });
    expect(csrfFetchSiteRes.status).toBe(403);

    // Bearer-authenticated mutation is NOT blocked by cookie CSRF check
    const tokRes = await fetch(`${base}/api/v1/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'CLI Token', scopes: ['read', 'write'] }),
    });
    expect(tokRes.status).toBe(201);
    const { secret } = (await tokRes.json()) as { secret: string };

    const bearerMutateRes = await fetch(`${base}/api/v1/docs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
        Origin: 'https://external-tool.example',
      },
      body: JSON.stringify({ title: 'Allowed via Bearer', content: '# OK' }),
    });
    expect(bearerMutateRes.status).toBe(201);
  });

  test('sets standard security headers on API responses and Cache-Control: no-store on sensitive auth/token/admin routes', async () => {
    const tmp = await makeTempDir('sec-headers');
    const srv = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: tmp,
      retryIntervalMs: 0,
      heartbeatIntervalMs: 60_000,
      disableRateLimit: true,
    });
    runningServers.push(srv);
    const base = srv.url;

    const healthRes = await fetch(`${base}/api/v1/health`);
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(healthRes.headers.get('x-frame-options')).toBe('DENY');
    expect(healthRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');

    const meRes = await fetch(`${base}/api/v1/auth/me`);
    expect(meRes.status).toBe(200);
    expect(meRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(meRes.headers.get('x-frame-options')).toBe('DENY');
    expect(meRes.headers.get('cache-control')).toBe('no-store');

    const regRes = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'hdradmin', password: 'password123' }),
    });
    const cookie = extractSessionCookie(regRes);

    const tokensRes = await fetch(`${base}/api/v1/tokens`, {
      headers: { Cookie: cookie },
    });
    expect(tokensRes.status).toBe(200);
    expect(tokensRes.headers.get('cache-control')).toBe('no-store');
    expect(tokensRes.headers.get('x-content-type-options')).toBe('nosniff');

    const adminUsersRes = await fetch(`${base}/api/v1/admin/users`, {
      headers: { Cookie: cookie },
    });
    expect(adminUsersRes.status).toBe(200);
    expect(adminUsersRes.headers.get('cache-control')).toBe('no-store');
    expect(adminUsersRes.headers.get('x-frame-options')).toBe('DENY');
  });

  test('sandboxes all assets and forces Content-Disposition: attachment for SVG/HTML while keeping PNG inline', async () => {
    const tmp = await makeTempDir('sec-assets-xss');
    const srv = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: tmp,
      retryIntervalMs: 0,
      heartbeatIntervalMs: 60_000,
      disableRateLimit: true,
    });
    runningServers.push(srv);
    const base = srv.url;

    const regRes = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'assetuser', password: 'password123' }),
    });
    const cookie = extractSessionCookie(regRes);

    // 1. SVG asset -> nosniff + sandbox CSP + attachment
    const svgBody = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const svgUp = await fetch(`${base}/api/v1/assets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/svg+xml',
        'X-Filename': 'diagram.svg',
        Cookie: cookie,
      },
      body: svgBody,
    });
    expect(svgUp.status).toBe(201);
    const { url: svgUrl } = (await svgUp.json()) as { url: string };

    const svgGet = await fetch(`${base}${svgUrl}`, { headers: { Cookie: cookie } });
    expect(svgGet.status).toBe(200);
    expect(svgGet.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(svgGet.headers.get('x-content-type-options')).toBe('nosniff');
    expect(svgGet.headers.get('content-disposition')).toBe('attachment');

    // 2. HTML asset -> nosniff + sandbox CSP + attachment
    const htmlUp = await fetch(`${base}/api/v1/assets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/html',
        'X-Filename': 'poc.html',
        Cookie: cookie,
      },
      body: '<html><body><script>alert(document.domain)</script></body></html>',
    });
    expect(htmlUp.status).toBe(201);
    const { url: htmlUrl } = (await htmlUp.json()) as { url: string };

    const htmlGet = await fetch(`${base}${htmlUrl}`, { headers: { Cookie: cookie } });
    expect(htmlGet.status).toBe(200);
    expect(htmlGet.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(htmlGet.headers.get('x-content-type-options')).toBe('nosniff');
    expect(htmlGet.headers.get('content-disposition')).toBe('attachment');

    // 3. PNG asset -> stays inline (no attachment), with nosniff + sandbox CSP
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const pngUp = await fetch(`${base}/api/v1/assets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Filename': 'photo.png',
        Cookie: cookie,
      },
      body: pngBytes,
    });
    expect(pngUp.status).toBe(201);
    const { url: pngUrl } = (await pngUp.json()) as { url: string };

    const pngGet = await fetch(`${base}${pngUrl}`, { headers: { Cookie: cookie } });
    expect(pngGet.status).toBe(200);
    expect(pngGet.headers.get('content-type')).toBe('image/png');
    expect(pngGet.headers.get('x-content-type-options')).toBe('nosniff');
    expect(pngGet.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(pngGet.headers.get('content-disposition')).toBeNull();
  });

  test('rejects oversized JSON body (>64KB) on /api/v1/auth/login with 413', async () => {
    const tmp = await makeTempDir('sec-body-cap');
    const srv = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: tmp,
      retryIntervalMs: 0,
      heartbeatIntervalMs: 60_000,
      disableRateLimit: true,
    });
    runningServers.push(srv);

    const oversized = JSON.stringify({
      username: 'alice',
      password: 'x'.repeat(70 * 1024),
    });
    const res = await fetch(`${srv.url}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversized,
    });
    expect(res.status).toBe(413);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  test('rate limits POST /api/v1/auth/password and hardens proxy IP extraction against header spoofing', async () => {
    const tmp = await makeTempDir('sec-pwd-ratelimit');
    const srv = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: tmp,
      retryIntervalMs: 0,
      heartbeatIntervalMs: 60_000,
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });
    runningServers.push(srv);

    const regRes = await fetch(`${srv.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': '198.51.100.10' },
      body: JSON.stringify({ username: 'pwduser', password: 'correct-password' }),
    });
    expect(regRes.status).toBe(201);
    const cookie = extractSessionCookie(regRes);

    // 2 wrong currentPassword attempts allowed (400), 3rd blocked with 429 even if X-Forwarded-For is spoofed!
    for (let i = 0; i < 2; i++) {
      const attempt = await fetch(`${srv.url}/api/v1/auth/password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie,
          'X-Real-IP': '198.51.100.10',
          'X-Forwarded-For': `10.0.0.${i + 1}, 198.51.100.10`,
        },
        body: JSON.stringify({
          currentPassword: 'wrong-password',
          newPassword: 'new-password-123',
        }),
      });
      expect(attempt.status).toBe(400);
    }

    const blockedPwd = await fetch(`${srv.url}/api/v1/auth/password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        'X-Real-IP': '198.51.100.10',
        'X-Forwarded-For': '10.0.0.99, 198.51.100.10',
      },
      body: JSON.stringify({
        currentPassword: 'wrong-password',
        newPassword: 'new-password-123',
      }),
    });
    expect(blockedPwd.status).toBe(429);
    expect(Number(blockedPwd.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

    // Direct unit checks on getClientIp proxy trust boundary
    const spoofedReq = new Request('http://127.0.0.1/api/v1/auth/login', {
      headers: {
        'X-Real-IP': '203.0.113.9',
        'X-Forwarded-For': '192.0.2.1, 198.51.100.55',
      },
    });
    const fakeLoopbackServer = {
      requestIP: () => ({ address: '127.0.0.1', family: 'IPv4', port: 50000 }),
    } as unknown as ReturnType<typeof Bun.serve>;
    const fakeExternalServer = {
      requestIP: () => ({ address: '198.51.100.77', family: 'IPv4', port: 50000 }),
    } as unknown as ReturnType<typeof Bun.serve>;

    // Loopback peer trusts x-real-ip first
    expect(getClientIp(spoofedReq, fakeLoopbackServer)).toBe('203.0.113.9');
    // Without x-real-ip, loopback peer takes rightmost non-loopback IP in x-forwarded-for
    const xffOnlyReq = new Request('http://127.0.0.1/api/v1/auth/login', {
      headers: { 'X-Forwarded-For': '192.0.2.1, 198.51.100.55, 127.0.0.1' },
    });
    expect(getClientIp(xffOnlyReq, fakeLoopbackServer)).toBe('198.51.100.55');
    // Non-loopback TCP peer ignores spoofed proxy headers completely!
    expect(getClientIp(spoofedReq, fakeExternalServer)).toBe('198.51.100.77');
  });
});

describe('User Preferences Cloud Persistence & Isolation (/api/v1/preferences)', () => {
  test('persists per-user theme/fonts/locale/motto across server restarts with strict user isolation', async () => {
    const tmpDir = await makeTempDir();
    const srv1 = await createTypoMarkServer({
      port: 0,
      dataDir: tmpDir,
      disableRateLimit: true,
    });

    try {
      // Unauthenticated -> 401
      const unauth = await fetch(`${srv1.url}/api/v1/preferences`);
      expect(unauth.status).toBe(401);

      // Register Alice & Bob
      const regAlice = await fetch(`${srv1.url}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'pref_alice', password: 'password123' }),
      });
      expect(regAlice.status).toBe(201);
      const aliceCookie = extractSessionCookie(regAlice);

      const regBob = await fetch(`${srv1.url}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'pref_bob', password: 'password123' }),
      });
      expect(regBob.status).toBe(201);
      const bobCookie = extractSessionCookie(regBob);

      // Initially null
      const initGet = await fetch(`${srv1.url}/api/v1/preferences`, {
        headers: { Cookie: aliceCookie },
      });
      expect(initGet.status).toBe(200);
      expect(((await initGet.json()) as { preferences: unknown }).preferences).toBeNull();

      // Alice saves her personalized settings, locale, motto & PPT width
      const putRes = await fetch(`${srv1.url}/api/v1/preferences`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
        body: JSON.stringify({
          settings: {
            theme: 'night',
            fontSize: 18,
            cjkFont: 'noto-serif-sc',
            paragraphFirstLineIndent: true,
          },
          locale: 'zh-CN',
          customMotto: '行而不辍，未来可期',
          livePptWidth: 520,
        }),
      });
      expect(putRes.status).toBe(200);

      // Partial PATCH merges without clobbering existing settings or motto, and persists full workbench state
      const patchRes = await fetch(`${srv1.url}/api/v1/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
        body: JSON.stringify({
          settings: { fontSize: 19 },
          workbench: {
            activeDocId: 'doc-flash-attn',
            openTabIds: ['doc-welcome', 'doc-flash-attn', 'doc-llm-gw'],
            pinnedTabIds: ['doc-welcome'],
            expandedFolders: ['folder:Guides', 'folder:Notes', 'folder:work'],
            leftRailMode: 'concepts',
            livePptOpen: true,
            docViewports: {
              'doc-flash-attn': { anchor: 420, head: 420, scrollTop: 860, updatedAt: 1000 },
              'doc-llm-gw': { anchor: 120, head: 150, scrollTop: 310, updatedAt: 900 },
            },
          },
        }),
      });
      expect(patchRes.status).toBe(200);
      // Second partial viewport patch merges per-docId without dropping earlier doc viewports or tabs
      const patchVpRes = await fetch(`${srv1.url}/api/v1/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
        body: JSON.stringify({
          workbench: {
            docViewports: {
              'doc-flash-attn': { anchor: 512, head: 512, scrollTop: 1024, updatedAt: 2000 },
            },
          },
        }),
      });
      expect(patchVpRes.status).toBe(200);
      const patched = (
        (await patchVpRes.json()) as {
          preferences: {
            settings: Record<string, unknown>;
            locale: string;
            customMotto: string;
            livePptWidth: number;
            workbench?: {
              activeDocId?: string;
              openTabIds?: string[];
              pinnedTabIds?: string[];
              expandedFolders?: string[];
              leftRailMode?: string;
              livePptOpen?: boolean;
              docViewports?: Record<string, { anchor: number; head: number; scrollTop: number; updatedAt: number }>;
            };
          };
        }
      ).preferences;
      expect(patched.settings.theme).toBe('night');
      expect(patched.settings.fontSize).toBe(19);
      expect(patched.settings.cjkFont).toBe('noto-serif-sc');
      expect(patched.customMotto).toBe('行而不辍，未来可期');
      expect(patched.livePptWidth).toBe(520);
      expect(patched.workbench?.activeDocId).toBe('doc-flash-attn');
      expect(patched.workbench?.openTabIds).toEqual(['doc-welcome', 'doc-flash-attn', 'doc-llm-gw']);
      expect(patched.workbench?.pinnedTabIds).toEqual(['doc-welcome']);
      expect(patched.workbench?.expandedFolders).toEqual(['folder:Guides', 'folder:Notes', 'folder:work']);
      expect(patched.workbench?.leftRailMode).toBe('concepts');
      expect(patched.workbench?.livePptOpen).toBe(true);
      expect(patched.workbench?.docViewports?.['doc-flash-attn']?.scrollTop).toBe(1024);
      expect(patched.workbench?.docViewports?.['doc-llm-gw']?.scrollTop).toBe(310);

      // Strict user isolation: Bob still sees null (not Alice's preferences!)
      const bobGet = await fetch(`${srv1.url}/api/v1/preferences`, {
        headers: { Cookie: bobCookie },
      });
      expect(bobGet.status).toBe(200);
      expect(((await bobGet.json()) as { preferences: unknown }).preferences).toBeNull();
    } finally {
      await srv1.stop();
    }

    // Restart server on the same dataDir -> Alice logs in from a "new browser" and gets her exact prefs!
    const srv2 = await createTypoMarkServer({
      port: 0,
      dataDir: tmpDir,
      disableRateLimit: true,
    });
    try {
      const loginAlice2 = await fetch(`${srv2.url}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'pref_alice', password: 'password123' }),
      });
      expect(loginAlice2.status).toBe(200);
      const cookie2 = extractSessionCookie(loginAlice2);

      const persistedRes = await fetch(`${srv2.url}/api/v1/preferences`, {
        headers: { Cookie: cookie2 },
      });
      expect(persistedRes.status).toBe(200);
      const persisted = (
        (await persistedRes.json()) as {
          preferences: {
            settings: Record<string, unknown>;
            locale: string;
            customMotto: string;
            livePptWidth: number;
            workbench?: {
              activeDocId?: string;
              openTabIds?: string[];
              pinnedTabIds?: string[];
              expandedFolders?: string[];
              leftRailMode?: string;
              livePptOpen?: boolean;
              docViewports?: Record<string, { anchor: number; head: number; scrollTop: number; updatedAt: number }>;
            };
          };
        }
      ).preferences;
      expect(persisted.settings.theme).toBe('night');
      expect(persisted.settings.fontSize).toBe(19);
      expect(persisted.settings.paragraphFirstLineIndent).toBe(true);
      expect(persisted.locale).toBe('zh-CN');
      expect(persisted.customMotto).toBe('行而不辍，未来可期');
      expect(persisted.livePptWidth).toBe(520);
      expect(persisted.workbench?.activeDocId).toBe('doc-flash-attn');
      expect(persisted.workbench?.openTabIds).toEqual(['doc-welcome', 'doc-flash-attn', 'doc-llm-gw']);
      expect(persisted.workbench?.pinnedTabIds).toEqual(['doc-welcome']);
      expect(persisted.workbench?.expandedFolders).toEqual(['folder:Guides', 'folder:Notes', 'folder:work']);
      expect(persisted.workbench?.leftRailMode).toBe('concepts');
      expect(persisted.workbench?.livePptOpen).toBe(true);
      expect(persisted.workbench?.docViewports?.['doc-flash-attn']?.scrollTop).toBe(1024);
      expect(persisted.workbench?.docViewports?.['doc-llm-gw']?.scrollTop).toBe(310);
    } finally {
      await srv2.stop();
    }
  });
});
