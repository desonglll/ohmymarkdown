import { describe, expect, test } from 'bun:test';
import {
  computeMovedLineDocument,
  formatImageWidthCss,
  parseImageSpec,
  rewriteMarkdownImageMeta,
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

  test('rewrites image title (alt) and caption ("title") cleanly while preserving #w= size', () => {
    const sized = `![image](${ossUrl}#w=480)`;
    const withBoth = rewriteMarkdownImageMeta(sized, {
      alt: 'DFA-SAGE 架构',
      title: '图 1：单层双步聚合流程',
    });
    expect(withBoth).toBe(`![DFA-SAGE 架构](${ossUrl}#w=480 "图 1：单层双步聚合流程")`);

    // Sanitizes quotes and brackets so CommonMark syntax never breaks
    const sanitized = rewriteMarkdownImageMeta(withBoth!, {
      alt: '模型[v2]',
      title: '包含"双引号"的说明',
    });
    expect(sanitized).toBe(`![模型［v2］](${ossUrl}#w=480 "包含”双引号”的说明")`);

    // Clearing both removes title & caption cleanly while keeping width
    const cleared = rewriteMarkdownImageMeta(withBoth!, { alt: '', title: '' });
    expect(cleared).toBe(`![](${ossUrl}#w=480)`);
  });

  test('renderMarkdownToHtml applies width style, strips #w= hash, and renders semantic <figure>/<figcaption>', async () => {
    const md = [
      `![架构图](https://example.com/pic.png#w=420 "图 1：系统总览")`,
      '',
      `![半宽图](https://example.com/half.png#w=50%)`,
    ].join('\n');
    const html = await renderMarkdownToHtml(md);
    expect(html).toContain('src="https://example.com/pic.png"');
    expect(html).toContain('width:420px;max-width:100%;height:auto;');
    expect(html).toContain('<figure class="md-figure"');
    expect(html).toContain('<figcaption');
    expect(html).toContain('架构图');
    expect(html).toContain('图 1：系统总览');
    expect(html).toContain('src="https://example.com/half.png"');
    expect(html).toContain('width:50%;max-width:100%;height:auto;');
    expect(html.includes('#w=420')).toBe(false);
    expect(html.includes('#w=50%')).toBe(false);
  });

  test('computeMovedLineDocument reorders standalone image lines up/down and respects frontmatter/notes bounds', () => {
    const doc = [
      '---',
      'title: Demo',
      '---',
      'Paragraph A',
      '![图1](https://example.com/1.png#w=480)',
      'Paragraph B',
      'Paragraph C',
      '<!-- typomark:notes [] -->',
    ].join('\n');

    // Move image down after Paragraph C (line 7)
    const movedDown = computeMovedLineDocument(doc, 5, 7, true, {
      minLineNum: 4,
      maxLineNum: 7,
    });
    expect(movedDown !== null).toBe(true);
    expect(movedDown!.movedLineNumber).toBe(7);
    expect(movedDown!.nextText.split('\n')[6]).toBe('![图1](https://example.com/1.png#w=480)');

    // Move image up above frontmatter attempt -> clamped safely to line 4 (below frontmatter!)
    const movedUp = computeMovedLineDocument(doc, 5, 1, false, {
      minLineNum: 4,
      maxLineNum: 7,
    });
    expect(movedUp !== null).toBe(true);
    expect(movedUp!.movedLineNumber).toBe(4);
    expect(movedUp!.nextText.split('\n')[3]).toBe('![图1](https://example.com/1.png#w=480)');

    // Dropping right onto its own slot is a no-op
    expect(computeMovedLineDocument(doc, 5, 5, false, { minLineNum: 4, maxLineNum: 7 })).toBeNull();
    expect(computeMovedLineDocument(doc, 5, 5, true, { minLineNum: 4, maxLineNum: 7 })).toBeNull();
  });
});
