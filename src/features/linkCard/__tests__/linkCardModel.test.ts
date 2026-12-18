import { describe, expect, it } from 'bun:test';
import {
  DEFAULT_EMBED_HEIGHT,
  extractStandalonePlainUrl,
  findStandaloneLinkCardBlocks,
  isEligibleForPasteUrlMenu,
  parseStandaloneLinkCardLine,
  serializeLinkLine,
} from '../linkCardModel';

describe('linkCardModel', () => {
  it('recognizes web URLs eligible for Notion-style paste menu while excluding direct media/PDF files', () => {
    expect(isEligibleForPasteUrlMenu('https://kcnw8jqlswwm.feishu.cn/docx/C1VNdURG1oedCxxZhHpc2dPhnMe')).toBe(true);
    expect(isEligibleForPasteUrlMenu('https://github.com/desonglll/ohmymarkdown')).toBe(true);
    expect(isEligibleForPasteUrlMenu('https://example.com/photo.png')).toBe(false);
    expect(isEligibleForPasteUrlMenu('https://example.com/report.pdf?v=1')).toBe(false);
    expect(isEligibleForPasteUrlMenu('https://example.com/slides.pptx')).toBe(false);
    expect(isEligibleForPasteUrlMenu('not a url')).toBe(false);
  });

  it('serializes and parses bookmark, embed, and custom-height embed Markdown lines cleanly', () => {
    const url = 'https://kcnw8jqlswwm.feishu.cn/docx/C1VNdURG1oedCxxZhHpc2dPhnMe';

    const bmLine = serializeLinkLine('bookmark', url, '汇报计划');
    expect(bmLine).toBe(`[汇报计划](${url} "bookmark")`);
    expect(parseStandaloneLinkCardLine(bmLine)).toEqual({
      mode: 'bookmark',
      title: '汇报计划',
      url,
      embedHeight: DEFAULT_EMBED_HEIGHT,
    });

    const embedLine = serializeLinkLine('embed', url, '汇报计划', 540);
    expect(embedLine).toBe(`[汇报计划](${url} "embed:540")`);
    expect(parseStandaloneLinkCardLine(embedLine)).toEqual({
      mode: 'embed',
      title: '汇报计划',
      url,
      embedHeight: 540,
    });

    expect(serializeLinkLine('url', url, '汇报计划')).toBe(url);
    expect(extractStandalonePlainUrl(`  ${url}  `)).toBe(url);
  });

  it('finds standalone link cards while ignoring fenced code blocks and inline links', () => {
    const doc = [
      '# 汇报计划',
      '',
      '[飞书文档](https://kcnw8jqlswwm.feishu.cn/docx/ABC "bookmark")',
      '正文里的行内链接 [示例](https://example.com "bookmark") 不应被当成块',
      '```md',
      '[代码块里的](https://example.com "embed")',
      '```',
      '[视频演示](https://www.youtube.com/watch?v=dQw4w9WgXcQ "embed:520")',
    ].join('\n');

    const protectedLines = new Set([5, 6, 7]);
    const blocks = findStandaloneLinkCardBlocks(doc, protectedLines);
    expect(blocks.length).toBe(2);
    expect(blocks[0].lineNumber).toBe(3);
    expect(blocks[0].mode).toBe('bookmark');
    expect(blocks[1].lineNumber).toBe(8);
    expect(blocks[1].mode).toBe('embed');
    expect(blocks[1].embedHeight).toBe(520);
  });
});
