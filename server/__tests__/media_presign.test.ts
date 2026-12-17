import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTypoMarkServer, type TypoMarkServerInstance } from '../index.ts';
import { OssClient } from '../ossClient.ts';
import {
  cacheDirectReadUrl,
  compressImageToTarget,
  formatFileSize,
  getCachedDirectOssUrl,
  invalidateDirectOssUrl,
  isOssMediaUrl,
  resolveDirectOssUrlsInHtml,
} from '../../src/utils/mediaUpload.ts';

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = raw.match(/typomark_session=[^;]+/);
  return match ? match[0] : '';
}

describe('Dedicated Media OSS Bucket Presigned Direct Upload & Direct Read', () => {
  let tmpDir: string;
  let instance: TypoMarkServerInstance;
  let aliceCookie: string;
  let bobCookie: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-media-test-'));
    const docOss = new OssClient({
      localFallbackDir: path.join(tmpDir, 'oss-docs'),
      prefix: 'md-online-test',
    });
    const mediaOss = new OssClient({
      endpoint: 'oss-cn-shanghai.aliyuncs.com',
      bucket: 'sd-markdown-media',
      accessKeyId: 'TEST_MEDIA_AK',
      accessKeySecret: 'TEST_MEDIA_SK',
      prefix: 'uploads',
      localFallbackDir: path.join(tmpDir, 'oss-media'),
    });

    instance = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      oss: docOss,
      mediaOss,
      mediaPublicRead: false,
      dataDir: tmpDir,
      disableRateLimit: true,
      retryIntervalMs: 0,
      heartbeatIntervalMs: 0,
    });

    const regA = await fetch(`${instance.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'password123', displayName: 'Alice' }),
    });
    expect(regA.status).toBe(201);
    aliceCookie = extractCookie(regA);

    const regB = await fetch(`${instance.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'password123', displayName: 'Bob' }),
    });
    expect(regB.status).toBe(201);
    bobCookie = extractCookie(regB);
  });

  afterAll(async () => {
    await instance.stop();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  test('requires auth for /api/v1/media/presign and returns temporary presigned PUT URL on dedicated media bucket', async () => {
    const unauth = await fetch(`${instance.url}/api/v1/media/presign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'shot.webp', contentType: 'image/webp', size: 120_000 }),
    });
    expect(unauth.status).toBe(401);

    const res = await fetch(`${instance.url}/api/v1/media/presign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({
        filename: 'screenshot.webp',
        contentType: 'image/webp',
        size: 145_000,
        sha256: '0123456789abcdef0123456789abcdef',
      }),
    });
    expect(res.status).toBe(200);
    const payload = (await res.json()) as {
      directUpload: boolean;
      method: string;
      bucket: string;
      key: string;
      uploadUrl: string;
      publicUrl: string;
      readUrl: string;
      headers: Record<string, string>;
    };

    expect(payload.directUpload).toBe(true);
    expect(payload.method).toBe('PUT');
    expect(payload.bucket).toBe('sd-markdown-media');
    expect(payload.key).toMatch(/^uploads\/[a-zA-Z0-9_-]+\/\d{4}\/\d{2}\/0123456789abcdef-screenshot\.webp$/);
    expect(payload.publicUrl).toStartWith('https://sd-markdown-media.oss-cn-shanghai.aliyuncs.com/uploads/');
    expect(payload.uploadUrl).toContain('OSSAccessKeyId=TEST_MEDIA_AK');
    expect(payload.uploadUrl).toContain('Expires=');
    expect(payload.uploadUrl).toContain('Signature=');
    expect(payload.readUrl).toContain('Signature=');
    expect(payload.headers['Content-Type']).toBe('image/webp');
    expect(isOssMediaUrl(payload.publicUrl)).toBe(true);

    // Alice can presign-read her own media URL directly from OSS
    const readOwn = await fetch(`${instance.url}/api/v1/media/presign-read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({ url: payload.publicUrl }),
    });
    expect(readOwn.status).toBe(200);
    const readOwnJson = (await readOwn.json()) as { signedUrl: string | null };
    expect(readOwnJson.signedUrl).toStartWith(payload.publicUrl);
    expect(readOwnJson.signedUrl).toContain('Signature=');

    // Bob CANNOT sign a read URL for Alice's private media object!
    const readCrossUser = await fetch(`${instance.url}/api/v1/media/presign-read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: bobCookie },
      body: JSON.stringify({ url: payload.publicUrl }),
    });
    expect(readCrossUser.status).toBe(200);
    const readCrossJson = (await readCrossUser.json()) as { signedUrl: string | null };
    expect(readCrossJson.signedUrl).toBeNull();
  });

  test('frontend helpers detect OSS media URLs and preserve SVG/GIF and <=200KB images losslessly', async () => {
    expect(isOssMediaUrl('https://sd-markdown-media.oss-cn-shanghai.aliyuncs.com/uploads/u_1/2026/12/a.webp')).toBe(true);
    expect(isOssMediaUrl('https://example.com/image.png')).toBe(false);
    expect(formatFileSize(148 * 1024)).toBe('148 KB');

    const smallPng = new Blob([new Uint8Array(40 * 1024)], { type: 'image/png' });
    const resSmall = await compressImageToTarget(smallPng, 'small.png');
    expect(resSmall.wasCompressed).toBe(false);
    expect(resSmall.compressedBytes).toBe(40 * 1024);

    const svgBlob = new Blob(['<svg></svg>'], { type: 'image/svg+xml' });
    const resSvg = await compressImageToTarget(svgBlob, 'icon.svg');
    expect(resSvg.wasCompressed).toBe(false);
    expect(resSvg.contentType).toBe('image/svg+xml');
  });

  test('OSS signed-read cache TTL, invalidation, and HTML attribute rewriting work cleanly', async () => {
    const rawUrl =
      'https://sd-markdown-media.oss-cn-shanghai.aliyuncs.com/uploads/default/2026/12/a766816f2f275728-image.png';
    const signedUrl = `${rawUrl}?OSSAccessKeyId=LTAI5t&Expires=1999999999&Signature=abc%2B123`;

    invalidateDirectOssUrl(rawUrl);
    expect(getCachedDirectOssUrl(rawUrl)).toBeNull();

    // Expired entry is ignored
    cacheDirectReadUrl(rawUrl, signedUrl, Date.now() + 60_000);
    expect(getCachedDirectOssUrl(rawUrl)).toBeNull();

    // Valid future entry is returned synchronously and rewritten in HTML
    cacheDirectReadUrl(rawUrl, signedUrl, Date.now() + 30 * 60_000);
    expect(getCachedDirectOssUrl(rawUrl)).toBe(signedUrl);

    const html = `<p><img src="${rawUrl}" alt="diagram"></p>`;
    const rewritten = await resolveDirectOssUrlsInHtml(html);
    expect(rewritten).toContain('Signature=abc%2B123');
    expect(rewritten).toContain('&amp;Expires=1999999999&amp;Signature=abc%2B123');

    invalidateDirectOssUrl(rawUrl);
    expect(getCachedDirectOssUrl(rawUrl)).toBeNull();
  });
});
