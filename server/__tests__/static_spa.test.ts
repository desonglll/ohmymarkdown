import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTypoMarkServer, type TypoMarkServerInstance } from '../index.ts';

const servers: TypoMarkServerInstance[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop();
    if (s) await s.stop();
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('All-in-One Static SPA Serving (STATIC_DIR)', () => {
  test('serves index.html, immutable hashed assets, SPA fallback, and blocks path traversal', async () => {
    const rootTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omm-static-test-'));
    tempDirs.push(rootTmp);

    const dataDir = path.join(rootTmp, 'data');
    const staticDir = path.join(rootTmp, 'dist');
    fs.mkdirSync(path.join(staticDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(rootTmp, 'secret.txt'), 'TOP_SECRET', 'utf8');
    fs.writeFileSync(
      path.join(staticDir, 'index.html'),
      '<!doctype html><title>OhMyMarkdown</title>',
      'utf8'
    );
    fs.writeFileSync(
      path.join(staticDir, 'assets', 'index-HASH123.js'),
      'console.log("ok");',
      'utf8'
    );

    const srv = await createTypoMarkServer({
      port: 0,
      dataDir,
      staticDir,
      disableRateLimit: true,
    });
    servers.push(srv);

    // 1. Root index.html with no-cache
    const rootRes = await fetch(`${srv.url}/`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('cache-control')).toBe('no-cache');
    expect(await rootRes.text()).toContain('OhMyMarkdown');

    // 2. Hashed Vite asset with immutable 1-year cache
    const assetRes = await fetch(`${srv.url}/assets/index-HASH123.js`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('cache-control')).toContain('immutable');
    expect(await assetRes.text()).toContain('console.log("ok")');

    // 3. SPA route fallback for extensionless paths
    const spaRes = await fetch(`${srv.url}/workspace/notes`);
    expect(spaRes.status).toBe(200);
    expect(await spaRes.text()).toContain('OhMyMarkdown');

    // 4. Path traversal blocked strictly
    const traversalRes = await fetch(`${srv.url}/%2e%2e/secret.txt`);
    expect(traversalRes.status).toBe(404);
    expect(await traversalRes.text()).not.toContain('TOP_SECRET');

    // 5. Unmatched API routes still return JSON 404 (never HTML fallback)
    const api404 = await fetch(`${srv.url}/api/v1/does-not-exist`);
    expect(api404.status).toBe(404);
    const body = (await api404.json()) as { error?: string };
    expect(body.error).toBe('Not found');
  });
});
