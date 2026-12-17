import { describe, expect, test } from 'bun:test';
import {
  formatImageWidthCss,
  parseImageSpec,
  rewriteMarkdownImageWidth,
  stripImageWidthHash,
} from '../imageSize';
import { isOssMediaUrl } from '../mediaUpload';
import { renderMarkdownToHtml } from '@/editor/export';

describe('Inline image resizing helpers & export fidelity', () => {
  const ossUrl =
    'https://sd-markdown-media.oss-cn-shanghai.aliyuncs.com/uploads/default/2026/12/a766816f2f275728-image.png';

  test('parses #w=<px> and #w=<pct>% hash suffixes and strips them cleanly for OSS matching', () => {
    const pxSpec = parseImageSpec('架构图', `${ossUrl}#w=480`);
    expect(pxSpec.displayAlt).toBe('架构图');
    expect(pxSpec.cleanSrc).toBe(ossUrl);
    expect(pxSpec.width).toEqual({ value: 480, unit: 'px' });
    expect(formatImageWidthCss(pxSpec.width)).toBe('480px');
    expect(isOssMediaUrl(`${ossUrl}#w=480`)).toBe(true);
    expect(stripImageWidthHash(`${ossUrl}#w=480`)).toBe(ossUrl);

    const pctSpec = parseImageSpec('图1', `${ossUrl}#w=50%`);
    expect(pctSpec.cleanSrc).toBe(ossUrl);
    expect(pctSpec.width).toEqual({ value: 50, unit: '%' });
    expect(formatImageWidthCss(pctSpec.width)).toBe('50%');
  });

  test('supports Obsidian-style ![alt|width](url) syntax and normalizes on rewrite', () => {
    const parsed = parseImageSpec('diagram|360', ossUrl);
    expect(parsed.displayAlt).toBe('diagram');
    expect(parsed.width).toEqual({ value: 360, unit: 'px' });

    const rewritten = rewriteMarkdownImageWidth(`![diagram|360](${ossUrl})`, {
      value: 520,
      unit: 'px',
    });
    expect(rewritten).toBe(`![diagram](${ossUrl}#w=520)`);
  });

  test('rewrites Markdown image tokens losslessly while preserving titles and clearing width cleanly', () => {
    const base = `![demo](${ossUrl} "My Caption")`;
    const resized = rewriteMarkdownImageWidth(base, { value: 75, unit: '%' });
    expect(resized).toBe(`![demo](${ossUrl}#w=75% "My Caption")`);

    const resizedPx = rewriteMarkdownImageWidth(resized!, { value: 420, unit: 'px' });
    expect(resizedPx).toBe(`![demo](${ossUrl}#w=420 "My Caption")`);

    const reset = rewriteMarkdownImageWidth(resizedPx!, null);
    expect(reset).toBe(base);
  });

  test('renderMarkdownToHtml applies width style and strips #w= hash from img src', async () => {
    const md = `![架构图](https://example.com/pic.png#w=420)\n\n![半宽图](https://example.com/half.png#w=50%)`;
    const html = await renderMarkdownToHtml(md);
    expect(html).toContain('src="https://example.com/pic.png"');
    expect(html).toContain('width:420px;max-width:100%;height:auto;');
    expect(html).toContain('src="https://example.com/half.png"');
    expect(html).toContain('width:50%;max-width:100%;height:auto;');
    expect(html.includes('#w=420')).toBe(false);
    expect(html.includes('#w=50%')).toBe(false);
  });
});
