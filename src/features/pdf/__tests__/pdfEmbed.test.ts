import { describe, expect, it } from 'bun:test';
import {
  buildPdfAttachmentLine,
  findStandalonePdfBlocks,
  isPdfFileName,
  isPdfUrl,
  parsePdfInitialPage,
  parsePdfLabel,
  stripPdfUrlHash,
} from '../pdfEmbed';

describe('pdfEmbed parser & attachment helpers', () => {
  it('classifies PDF URLs and filenames accurately', () => {
    expect(isPdfUrl('https://sd-markdown-media.oss-cn-shanghai.aliyuncs.com/uploads/u/paper.pdf')).toBe(true);
    expect(isPdfUrl('https://cdn.example.com/files/report.PDF?Expires=123#page=4')).toBe(true);
    expect(isPdfUrl('https://cdn.example.com/files/slides.pptx')).toBe(false);
    expect(isPdfFileName('论文阅读.pdf')).toBe(true);
    expect(isPdfFileName('notes.md')).toBe(false);
  });

  it('extracts #page=N hash and strips URL hashes cleanly', () => {
    expect(parsePdfInitialPage('https://cdn.example.com/doc.pdf#page=7')).toBe(7);
    expect(parsePdfInitialPage('https://cdn.example.com/doc.pdf#view=FitH&page=12')).toBe(12);
    expect(parsePdfInitialPage('https://cdn.example.com/doc.pdf')).toBe(1);
    expect(parsePdfInitialPage('https://cdn.example.com/doc.pdf#page=0')).toBe(1);
    expect(stripPdfUrlHash('https://cdn.example.com/doc.pdf?sig=abc#page=3')).toBe(
      'https://cdn.example.com/doc.pdf?sig=abc'
    );
  });

  it('parses PDF labels with size pills and falls back to decoded URL filenames', () => {
    expect(parsePdfLabel('📎 架构白皮书.pdf (3.45 MB)', 'https://a.com/x.pdf')).toEqual({
      displayName: '架构白皮书.pdf',
      sizeLabel: '3.45 MB',
    });
    expect(
      parsePdfLabel('', 'https://bucket.oss.aliyuncs.com/uploads/u/abcdef1234567890-%E8%AE%BA%E6%96%87.pdf')
    ).toEqual({
      displayName: '论文.pdf',
      sizeLabel: null,
    });
  });

  it('finds standalone PDF blocks while ignoring inline mentions and protected lines', () => {
    const doc = [
      '# 参考文献',
      '[📎 GraphSAGE 论文.pdf (2.10 MB)](https://cdn.example.com/uploads/u1/graphsage.pdf)',
      '正文里提到 [附录.pdf](https://cdn.example.com/uploads/u1/appendix.pdf) 不应替换。',
      '[系统设计手册.pdf](https://cdn.example.com/uploads/u1/design.pdf#page=5)',
      '```md',
      '[📎 代码块内.pdf](https://cdn.example.com/uploads/u1/ignored.pdf)',
      '```',
    ].join('\n');

    const blocks = findStandalonePdfBlocks(doc, new Set([5, 6, 7]));
    expect(blocks.length).toBe(2);

    expect(blocks[0].lineNumber).toBe(2);
    expect(blocks[0].displayName).toBe('GraphSAGE 论文.pdf');
    expect(blocks[0].sizeLabel).toBe('2.10 MB');
    expect(blocks[0].initialPage).toBe(1);

    expect(blocks[1].lineNumber).toBe(4);
    expect(blocks[1].displayName).toBe('系统设计手册.pdf');
    expect(blocks[1].initialPage).toBe(5);
    expect(blocks[1].cleanUrl).toBe('https://cdn.example.com/uploads/u1/design.pdf');
  });

  it('builds canonical Markdown attachment lines for PDFs', () => {
    const line = buildPdfAttachmentLine('需求规格[v2].pdf', 1536 * 1024, 'https://oss.example.com/spec.pdf');
    expect(line).toBe('[📎 需求规格v2.pdf (1.50 MB)](https://oss.example.com/spec.pdf)');
  });
});
