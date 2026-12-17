import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTypoMarkServer, type RunningServer } from '../index.ts';
import { OssClient } from '../ossClient.ts';
import { WhiteboardManager } from '../whiteboardService.ts';

describe('Excalidraw Whiteboards API (OSS Isolation, CRUD, SVG Sanitization & Multi-User Scoping)', () => {
  let tmpDir: string;
  let running: RunningServer;
  let cookieA: string;
  let cookieB: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ohmymd-wb-test-'));
    running = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: tmpDir,
      oss: new OssClient({
        endpoint: '',
        bucket: '',
        accessKeyId: '',
        accessKeySecret: '',
        prefix: 'md-online-wb-test',
        localFallbackDir: path.join(tmpDir, 'oss-fallback'),
      }),
      disableRateLimit: true,
    });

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
  });

  afterAll(async () => {
    await running?.stop();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  });

  test('supports full CRUD, keeps whiteboards strictly separate from Markdown docs, sanitizes SVG thumbnails, and enforces workspace isolation', async () => {
    // 1. Unauthenticated request rejected (401)
    const unauth = await fetch(`${running.url}/api/v1/whiteboards`);
    expect(unauth.status).toBe(401);

    // 2. Create whiteboard for Alice
    const createRes = await fetch(`${running.url}/api/v1/whiteboards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        title: 'System Architecture',
        scene: {
          type: 'excalidraw',
          version: 2,
          source: 'test',
          elements: [
            { id: 'rect-1', type: 'rectangle', x: 10, y: 20, width: 100, height: 60 },
            { id: 'del-1', type: 'ellipse', isDeleted: true },
          ],
          appState: { viewBackgroundColor: '#ffffff' },
          files: {},
        },
        thumbnailSvg:
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60" onload="alert(1)"><script>alert(2)</script><rect width="100" height="60" fill="#fff"/></svg>',
      }),
    });
    expect(createRes.status).toBe(201);
    const { board } = (await createRes.json()) as {
      board: {
        id: string;
        title: string;
        version: number;
        elementCount: number;
        hasThumbnail: boolean;
        scene: { type: string; elements: unknown[] };
      };
    };
    expect(board.id.startsWith('wb_')).toBe(true);
    expect(board.title).toBe('System Architecture');
    expect(board.elementCount).toBe(1); // deleted element excluded
    expect(board.hasThumbnail).toBe(true);
    expect(board.scene.type).toBe('excalidraw');

    // 3. Verify whiteboards NEVER appear in Markdown docs list
    const docsRes = await fetch(`${running.url}/api/v1/docs`, {
      headers: { Cookie: cookieA },
    });
    expect(docsRes.status).toBe(200);
    const docsBody = (await docsRes.json()) as { docs: Array<{ id: string; title: string }> };
    expect(docsBody.docs.some((d) => d.id === board.id || d.title === 'System Architecture')).toBe(
      false
    );

    // 4. Verify sanitized SVG thumbnail
    const thumbRes = await fetch(`${running.url}/api/v1/whiteboards/${board.id}/thumbnail`, {
      headers: { Cookie: cookieA },
    });
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get('content-type')).toContain('image/svg+xml');
    const thumbText = await thumbRes.text();
    expect(thumbText).toContain('<rect');
    expect(thumbText).not.toContain('<script');
    expect(thumbText).not.toContain('onload=');

    // 5. Save updated scene & rename
    const saveRes = await fetch(`${running.url}/api/v1/whiteboards/${board.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        scene: {
          type: 'excalidraw',
          version: 2,
          elements: [
            { id: 'r1', type: 'rectangle' },
            { id: 'r2', type: 'arrow' },
          ],
          appState: { viewBackgroundColor: '#f8fafd' },
          files: {},
        },
      }),
    });
    expect(saveRes.status).toBe(200);
    const savedBody = (await saveRes.json()) as {
      board: { version: number; elementCount: number };
    };
    expect(savedBody.board.version).toBe(2);
    expect(savedBody.board.elementCount).toBe(2);

    const renameRes = await fetch(`${running.url}/api/v1/whiteboards/${board.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ title: 'Core Pipeline Diagram' }),
    });
    expect(renameRes.status).toBe(200);
    const renamedBody = (await renameRes.json()) as { board: { title: string } };
    expect(renamedBody.board.title).toBe('Core Pipeline Diagram');

    // 6. Duplicate board
    const dupRes = await fetch(`${running.url}/api/v1/whiteboards/${board.id}/duplicate`, {
      method: 'POST',
      headers: { Cookie: cookieA },
    });
    expect(dupRes.status).toBe(201);
    const dupBody = (await dupRes.json()) as { board: { id: string; title: string } };
    expect(dupBody.board.id).not.toBe(board.id);
    expect(dupBody.board.title).toBe('Core Pipeline Diagram (Copy)');

    // 7. Strict multi-user workspace isolation: Bob cannot see or access Alice's boards
    const bobListRes = await fetch(`${running.url}/api/v1/whiteboards`, {
      headers: { Cookie: cookieB },
    });
    expect(bobListRes.status).toBe(200);
    const bobList = (await bobListRes.json()) as { boards: unknown[] };
    expect(bobList.boards.length).toBe(0);

    const bobGet = await fetch(`${running.url}/api/v1/whiteboards/${board.id}`, {
      headers: { Cookie: cookieB },
    });
    expect(bobGet.status).toBe(404);

    const bobThumb = await fetch(`${running.url}/api/v1/whiteboards/${board.id}/thumbnail`, {
      headers: { Cookie: cookieB },
    });
    expect(bobThumb.status).toBe(404);

    const bobDel = await fetch(`${running.url}/api/v1/whiteboards/${board.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieB },
    });
    expect(bobDel.status).toBe(404);

    // 8. Delete by owner succeeds and removes board
    const delRes = await fetch(`${running.url}/api/v1/whiteboards/${board.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieA },
    });
    expect(delRes.status).toBe(200);

    const afterDelGet = await fetch(`${running.url}/api/v1/whiteboards/${board.id}`, {
      headers: { Cookie: cookieA },
    });
    expect(afterDelGet.status).toBe(404);
  });

  test('hydrates whiteboards, scenes & thumbnails cleanly from OSS under dedicated whiteboards/ prefix', async () => {
    const ossObjects = new Map<string, string>();
    const fakeOss = {
      isCloudEnabled: true,
      async putObject(key: string, body: string | Uint8Array) {
        ossObjects.set(key, typeof body === 'string' ? body : Buffer.from(body).toString('utf8'));
      },
      async getObject(key: string) {
        const text = ossObjects.get(key);
        return text !== undefined ? { text, bytes: Buffer.from(text, 'utf8') } : null;
      },
      async deleteObject(key: string) {
        ossObjects.delete(key);
      },
    } as unknown as OssClient;

    const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'ohmymd-wb-oss1-'));
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ohmymd-wb-oss2-'));
    try {
      const mgr1 = new WhiteboardManager({ oss: fakeOss, dataDir: dir1, ossPrefix: 'md-online' });
      const created = await mgr1.create('u_alice', {
        title: 'Cloud Hydrated Board',
        scene: {
          type: 'excalidraw',
          version: 2,
          elements: [{ id: 'a1', type: 'text', text: 'Hello OSS' }],
          appState: {},
          files: {},
        },
        thumbnailSvg: '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>',
      });

      // Verify OSS keys live strictly under workspaces/u_alice/whiteboards/ (never docs/)
      expect(ossObjects.has('md-online/workspaces/u_alice/whiteboards/index.json')).toBe(true);
      expect(
        ossObjects.has(`md-online/workspaces/u_alice/whiteboards/${created.id}/scene.excalidraw.json`)
      ).toBe(true);
      expect(
        ossObjects.has(`md-online/workspaces/u_alice/whiteboards/${created.id}/thumb.svg`)
      ).toBe(true);

      // Fresh manager with empty local disk hydrates completely from OSS
      const mgr2 = new WhiteboardManager({ oss: fakeOss, dataDir: dir2, ossPrefix: 'md-online' });
      const list = await mgr2.list('u_alice');
      expect(list.length).toBe(1);
      expect(list[0].title).toBe('Cloud Hydrated Board');

      const detail = await mgr2.get('u_alice', created.id);
      expect(detail?.scene.elements.length).toBe(1);

      const thumb = await mgr2.getThumbnail('u_alice', created.id);
      expect(thumb).toContain('<circle');
    } finally {
      fs.rmSync(dir1, { recursive: true, force: true });
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  });
});
