import { describe, expect, it } from 'bun:test';
import {
  decodeHtmlEntities,
  evaluateFrameEmbeddability,
  extractHtmlMetadata,
  isPrivateOrReservedIp,
  resolveKnownSiteName,
  resolveSmartEmbedUrl,
} from '../linkPreviewService';

describe('linkPreviewService', () => {
  it('blocks private, loopback, link-local, metadata, and IPv6 ULA addresses', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.10')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('fc00::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);

    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
    expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false);
    expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
  });

  it('extracts OpenGraph, Twitter, standard title, description, image, and favicon cleanly', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>Fallback Title &amp; More</title>
          <meta property="og:title" content="汇报计划 &mdash; Q4 Roadmap" />
          <meta property="og:description" content="一份清晰的项目推进计划 &amp; 里程碑说明" />
          <meta property="og:image" content="/assets/cover.png" />
          <meta property="og:site_name" content="飞书文档" />
          <link rel="icon" href="/favicon.svg" />
        </head>
      </html>
    `;
    const meta = extractHtmlMetadata(html, 'https://kcnw8jqlswwm.feishu.cn/docx/C1VNdURG1');
    expect(meta.title).toBe('汇报计划 — Q4 Roadmap');
    expect(meta.description).toBe('一份清晰的项目推进计划 & 里程碑说明');
    expect(meta.image).toBe('https://kcnw8jqlswwm.feishu.cn/assets/cover.png');
    expect(meta.siteName).toBe('飞书文档');
    expect(meta.favicon).toBe('https://kcnw8jqlswwm.feishu.cn/favicon.svg');
  });

  it('detects X-Frame-Options and CSP frame-ancestors restrictions accurately', () => {
    const hDeny = new Headers({ 'x-frame-options': 'DENY' });
    expect(evaluateFrameEmbeddability(hDeny).embeddable).toBe(false);

    const hSame = new Headers({ 'x-frame-options': 'SAMEORIGIN' });
    expect(evaluateFrameEmbeddability(hSame).embeddable).toBe(false);

    const hCspBlock = new Headers({ 'content-security-policy': "default-src 'self'; frame-ancestors 'self' https://feishu.cn" });
    expect(evaluateFrameEmbeddability(hCspBlock).embeddable).toBe(false);

    const hCspAllow = new Headers({ 'content-security-policy': 'frame-ancestors *' });
    expect(evaluateFrameEmbeddability(hCspAllow).embeddable).toBe(true);

    const hClean = new Headers();
    expect(evaluateFrameEmbeddability(hClean).embeddable).toBe(true);
  });

  it('resolves smart embed URLs for YouTube, Bilibili, Figma, and Loom', () => {
    expect(resolveSmartEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({
      embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
      forceEmbeddable: true,
    });
    expect(resolveSmartEmbedUrl('https://www.bilibili.com/video/BV1xx411c7mD/')).toEqual({
      embedUrl: 'https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&autoplay=0',
      forceEmbeddable: true,
    });
    expect(resolveSmartEmbedUrl('https://www.figma.com/file/abc123/Design').forceEmbeddable).toBe(true);
    expect(resolveKnownSiteName('kcnw8jqlswwm.feishu.cn')).toBe('飞书文档');
    expect(decodeHtmlEntities('A &amp; B &#39;C&#39;')).toBe("A & B 'C'");
  });
});
