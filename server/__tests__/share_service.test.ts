import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTypoMarkServer, type RunningServer } from '../index.ts';
import { OssClient } from '../ossClient.ts';

describe('Public Document Sharing API (Anonymous Reader, Passcode, Revoke & Scoping)', () => {
  let tmpDir: string;
  let running: RunningServer;
  let cookieA: string;
  let cookieB: string;
  let docId: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ohmymd-share-test-'));
    running = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: tmpDir,
      oss: new OssClient({
        endpoint: '',
        bucket: '',
        accessKeyId: '',
        accessKeySecret: '',
        prefix: 'md-online-share-test',
        localFallbackDir: path.join(tmpDir, 'oss-fallback'),
      }),
      disableRateLimit: true,
    });

    // Bootstrap User A (admin)
    const regA = await fetch(`${running.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        displayName: 'Alice',
        password: 'Password123!',
      }),
    });
    expect(regA.status).toBe(201);
    cookieA = (regA.headers.get('set-cookie') ?? '').split(';')[0];

    // Register User B (separate workspace)
    const regB = await fetch(`${running.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'bob',
        displayName: 'Bob',
        password: 'Password123!',
      }),
    });
    expect(regB.status).toBe(201);
    cookieB = (regB.headers.get('set-cookie') ?? '').split(';')[0];

    // Upload two assets in Alice's workspace: one referenced in doc, one private unreferenced
    const imgBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);
    const form1 = new FormData();
    form1.append('file', new Blob([imgBytes], { type: 'image/png' }), 'public.png');
    const asset1Res = await fetch(`${running.url}/api/v1/assets`, {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: form1,
    });
    const asset1 = (await asset1Res.json()) as { url: string; filename: string };

    const imgBytes2 = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 9, 9, 9, 9]);
    const form2 = new FormData();
    form2.append('file', new Blob([imgBytes2], { type: 'image/png' }), 'secret.png');
    const asset2Res = await fetch(`${running.url}/api/v1/assets`, {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: form2,
    });
    const asset2 = (await asset2Res.json()) as { url: string; filename: string };

    // Create a document with a private margin note and asset1 embedded
    const createRes = await fetch(`${running.url}/api/v1/docs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
      },
      body: JSON.stringify({
        title: 'Softmax Guide.md',
        folder: 'Notes',
        tags: ['DL', 'Math'],
        content: [
          '# Softmax Guide',
          '',
          `![fig](${asset1.url})`,
          '',
          'Private secret filename is not linked here.',
          '',
          '<!-- typomark:notes [{"id":"n1","quote":"Softmax","comment":"private note","color":"amber","createdAt":1,"updatedAt":1}] -->',
        ].join('\n'),
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { doc: { id: string } };
    docId = created.doc.id;

    // Stash filenames on globalThis for asset scoping test
    (globalThis as Record<string, unknown>).__testPublicAsset = asset1.filename;
    (globalThis as Record<string, unknown>).__testSecretAsset = asset2.filename;
  });

  afterAll(async () => {
    await running.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('creates share link, serves anonymous readers cleanly, strips private notes, and scopes assets', async () => {
    // Initially not shared
    const initGet = await fetch(`${running.url}/api/v1/docs/${docId}/share`, {
      headers: { Cookie: cookieA },
    });
    expect(initGet.status).toBe(200);
    expect(((await initGet.json()) as { share: unknown }).share).toBeNull();

    // Create public share link
    const createShare = await fetch(`${running.url}/api/v1/docs/${docId}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
      },
      body: JSON.stringify({ allowDownload: true }),
    });
    expect(createShare.status).toBe(200);
    const { share } = (await createShare.json()) as {
      share: { token: string; hasPasscode: boolean; allowDownload: boolean };
    };
    expect(share.token.length).toBeGreaterThan(10);
    expect(share.hasPasscode).toBe(false);

    // Anonymous user (NO Cookie!) reads the shared document
    const pubRes = await fetch(`${running.url}/api/v1/public/shares/${share.token}`);
    expect(pubRes.status).toBe(200);
    const pubData = (await pubRes.json()) as {
      requiresPasscode: boolean;
      title: string;
      content: string;
      authorName: string;
      viewCount: number;
    };
    expect(pubData.requiresPasscode).toBe(false);
    expect(pubData.title).toBe('Softmax Guide.md');
    expect(pubData.authorName).toBe('Alice');
    expect(pubData.viewCount).toBe(1);
    expect(pubData.content).toContain('# Softmax Guide');
    // Private margin notes MUST be stripped!
    expect(pubData.content.includes('typomark:notes')).toBe(false);
    expect(pubData.content.includes('private note')).toBe(false);
    // Referenced asset link is rewritten to public share asset route
    const publicAsset = String((globalThis as Record<string, unknown>).__testPublicAsset);
    const secretAsset = String((globalThis as Record<string, unknown>).__testSecretAsset);
    expect(pubData.content).toContain(`/api/v1/public/shares/${share.token}/assets/${publicAsset}`);

    // Referenced asset is accessible anonymously
    const okAssetRes = await fetch(
      `${running.url}/api/v1/public/shares/${share.token}/assets/${publicAsset}`
    );
    expect(okAssetRes.status).toBe(200);

    // Unreferenced workspace asset MUST return 404 (no workspace leakage!)
    const blockedAssetRes = await fetch(
      `${running.url}/api/v1/public/shares/${share.token}/assets/${secretAsset}`
    );
    expect(blockedAssetRes.status).toBe(404);

    // User B cannot view or revoke Alice's share link
    const bobGet = await fetch(`${running.url}/api/v1/docs/${docId}/share`, {
      headers: { Cookie: cookieB },
    });
    expect(bobGet.status).toBe(404);
  });

  test('enforces passcode protection, token regeneration, and immediate revocation', async () => {
    // Enable passcode
    const passRes = await fetch(`${running.url}/api/v1/docs/${docId}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
      },
      body: JSON.stringify({ passcode: '2026secret', expiresInDays: 7 }),
    });
    expect(passRes.status).toBe(200);
    const { share } = (await passRes.json()) as {
      share: { token: string; hasPasscode: boolean; expiresAt: number | null };
    };
    expect(share.hasPasscode).toBe(true);
    expect(share.expiresAt).not.toBeNull();

    // Anonymous GET returns locked metadata without content
    const lockedRes = await fetch(`${running.url}/api/v1/public/shares/${share.token}`);
    expect(lockedRes.status).toBe(200);
    const lockedJson = (await lockedRes.json()) as {
      requiresPasscode: boolean;
      content?: string;
    };
    expect(lockedJson.requiresPasscode).toBe(true);
    expect(lockedJson.content).toBeUndefined();

    // Wrong passcode -> 403
    const wrongRes = await fetch(`${running.url}/api/v1/public/shares/${share.token}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'wrong' }),
    });
    expect(wrongRes.status).toBe(403);

    // Correct passcode -> 200 with full content
    const rightRes = await fetch(`${running.url}/api/v1/public/shares/${share.token}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: '2026secret' }),
    });
    expect(rightRes.status).toBe(200);
    const unlockedJson = (await rightRes.json()) as { requiresPasscode: boolean; content: string };
    expect(unlockedJson.requiresPasscode).toBe(false);
    expect(unlockedJson.content).toContain('# Softmax Guide');

    // Regenerate token invalidates old token
    const oldToken = share.token;
    const regenRes = await fetch(`${running.url}/api/v1/docs/${docId}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
      },
      body: JSON.stringify({ regenerateToken: true, passcode: null }),
    });
    expect(regenRes.status).toBe(200);
    const { share: newShare } = (await regenRes.json()) as {
      share: { token: string; hasPasscode: boolean };
    };
    expect(newShare.token).not.toBe(oldToken);
    expect(newShare.hasPasscode).toBe(false);

    const oldCheck = await fetch(`${running.url}/api/v1/public/shares/${oldToken}`);
    expect(oldCheck.status).toBe(404);

    // Revoke share immediately disables new token
    const revokeRes = await fetch(`${running.url}/api/v1/docs/${docId}/share`, {
      method: 'DELETE',
      headers: { Cookie: cookieA },
    });
    expect(revokeRes.status).toBe(200);

    const afterRevoke = await fetch(`${running.url}/api/v1/public/shares/${newShare.token}`);
    expect(afterRevoke.status).toBe(404);
  });
});
