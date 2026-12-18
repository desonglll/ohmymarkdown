import { describe, expect, test } from 'bun:test';
import {
  findStandalonePptxBlocks,
  getPptUrlKind,
  parsePptxLabel,
  stripPptxUrlHash,
} from '../pptxEmbed';

describe('Embedded PPTX / PPT Markdown scanner & parser', () => {
  test('detects .pptx and legacy .ppt URLs cleanly across query strings and hashes', () => {
    expect(
      getPptUrlKind(
        'https://sd-markdown-media.oss-cn-shanghai.aliyuncs.com/uploads/default/2026/12/a1b2c3-deck.pptx'
      )
    ).toBe('pptx');
    expect(getPptUrlKind('https://example.com/slides.PPTX?Expires=123#p=2')).toBe('pptx');
    expect(getPptUrlKind('https://example.com/legacy.ppt')).toBe('ppt');
    expect(getPptUrlKind('https://example.com/report.pdf')).toBeNull();
    expect(stripPptxUrlHash('https://example.com/a.pptx#h=480')).toBe(
      'https://example.com/a.pptx'
    );
  });

  test('extracts clean display filename and size badge from attachment labels', () => {
    expect(parsePptxLabel('📎 项目介绍.pptx (9.15 MB)', 'https://example.com/x.pptx')).toEqual({
      displayName: '项目介绍.pptx',
      sizeLabel: '9.15 MB',
    });

    expect(parsePptxLabel('架构评审.pptx', 'https://example.com/x.pptx')).toEqual({
      displayName: '架构评审.pptx',
      sizeLabel: null,
    });
  });

  test('scans standalone PPTX/PPT attachment lines while skipping protected code blocks & inline links', () => {
    const doc = [
      '提高了 minutex 的缓存命中率，怎么做的有什么方法',
      '[📎 项目介绍.pptx (9.15 MB)](https://sd-markdown-media.oss-cn-shanghai.aliyuncs.com/uploads/default/2026/12/1234567890abcdef-intro.pptx)',
      '这里有一个行内链接 [demo.pptx](https://example.com/inline.pptx) 不应整行替换',
      '```md',
      '[📎 code.pptx (1 MB)](https://example.com/code.pptx)',
      '```',
      '[📎 旧版汇报.ppt (2.4 MB)](https://example.com/old.ppt)',
    ].join('\n');

    const protectedLines = new Set<number>([4, 5, 6]);
    const blocks = findStandalonePptxBlocks(doc, protectedLines);

    expect(blocks.length).toBe(2);
    expect(blocks[0].lineNumber).toBe(2);
    expect(blocks[0].displayName).toBe('项目介绍.pptx');
    expect(blocks[0].sizeLabel).toBe('9.15 MB');
    expect(blocks[0].isLegacyPpt).toBe(false);

    expect(blocks[1].lineNumber).toBe(7);
    expect(blocks[1].displayName).toBe('旧版汇报.ppt');
    expect(blocks[1].sizeLabel).toBe('2.4 MB');
    expect(blocks[1].isLegacyPpt).toBe(true);
  });
});
