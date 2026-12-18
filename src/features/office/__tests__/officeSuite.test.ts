import { describe, expect, it } from 'bun:test';
import { LocaleType } from '@univerjs/presets';
import {
  buildOfficeAttachmentLine,
  findStandaloneOfficeBlocks,
  getOfficeFormatFromUrl,
  isOfficeFileName,
  locateOfficeAttachmentLine,
} from '../officeEmbed';
import { columnIndexToLetters, parseCsvText, parseExcelForPreview } from '../xlsxAdapter';
import {
  excelBufferToUniverWorkbook,
  univerWorkbookToExcelBuffer,
} from '../excelUniverBridge';
import { createBlankOfficeDocument } from '../officeStorage';
import { isImmutableOfficeUrl, normalizeOfficeCacheKey } from '../officeCacheDb';
import { renderSlideToSvg, resolveBrowserSvgFamily } from '../pptxPreviewShim';

describe('officeEmbed parser & Markdown updater', () => {
  it('classifies Word, Excel, CSV, and PowerPoint URLs accurately', () => {
    expect(getOfficeFormatFromUrl('https://bucket.oss.aliyuncs.com/uploads/a/report.docx')).toBe('docx');
    expect(getOfficeFormatFromUrl('https://bucket.oss.aliyuncs.com/uploads/a/old.doc?sig=1')).toBe('doc');
    expect(getOfficeFormatFromUrl('https://bucket.oss.aliyuncs.com/uploads/a/budget.xlsx#v2')).toBe('xlsx');
    expect(getOfficeFormatFromUrl('https://bucket.oss.aliyuncs.com/uploads/a/legacy.xls')).toBe('xls');
    expect(getOfficeFormatFromUrl('https://bucket.oss.aliyuncs.com/uploads/a/data.csv')).toBe('csv');
    expect(getOfficeFormatFromUrl('https://bucket.oss.aliyuncs.com/uploads/a/deck.pptx')).toBe('pptx');
    expect(getOfficeFormatFromUrl('https://bucket.oss.aliyuncs.com/uploads/a/deck.ppt')).toBe('ppt');
    expect(getOfficeFormatFromUrl('https://example.com/photo.png')).toBeNull();
    expect(isOfficeFileName('季度总结.docx')).toBe(true);
    expect(isOfficeFileName('明细.xlsx')).toBe(true);
    expect(isOfficeFileName('readme.md')).toBe(false);
  });

  it('finds standalone Office blocks while skipping inline links and protected lines', () => {
    const doc = [
      '# 资料汇总',
      '[📎 产品方案.docx (1.25 MB)](https://cdn.example.com/uploads/u1/plan.docx)',
      '正文里提及的 [预算表.xlsx](https://cdn.example.com/uploads/u1/budget.xlsx) 不应被替换。',
      '[📎 财务明细.xlsx (48 KB)](https://cdn.example.com/uploads/u1/finance.xlsx)',
      '[📎 旧合同.doc (210 KB)](https://cdn.example.com/uploads/u1/old.doc)',
      '```md',
      '[📎 代码块内.docx](https://cdn.example.com/uploads/u1/ignored.docx)',
      '```',
    ].join('\n');

    const blocks = findStandaloneOfficeBlocks(doc, new Set([6, 7, 8]));
    expect(blocks.length).toBe(3);

    expect(blocks[0].kind).toBe('word');
    expect(blocks[0].format).toBe('docx');
    expect(blocks[0].isEditable).toBe(true);
    expect(blocks[0].isLegacy).toBe(false);
    expect(blocks[0].displayName).toBe('产品方案.docx');
    expect(blocks[0].sizeLabel).toBe('1.25 MB');

    expect(blocks[1].kind).toBe('excel');
    expect(blocks[1].format).toBe('xlsx');
    expect(blocks[1].isEditable).toBe(true);
    expect(blocks[1].displayName).toBe('财务明细.xlsx');

    expect(blocks[2].kind).toBe('word');
    expect(blocks[2].format).toBe('doc');
    expect(blocks[2].isLegacy).toBe(true);
    expect(blocks[2].isEditable).toBe(false);
  });

  it('locates and atomically replaces Office attachment lines even after line shifts', () => {
    const oldUrl = 'https://oss.example.com/uploads/ws/2026/12/aaa-report.docx';
    const newUrl = 'https://oss.example.com/uploads/ws/2026/12/bbb-report.docx';
    const doc = [
      '新增段落 1',
      '新增段落 2',
      buildOfficeAttachmentLine('季度报告.docx', 20480, oldUrl),
      '尾注',
    ].join('\n');

    // Pass stale preferredLineNumber = 1; should fall back to scanning for oldUrl
    const located = locateOfficeAttachmentLine(doc, oldUrl, 1);
    expect(Boolean(located)).toBe(true);
    expect(located!.lineNumber).toBe(3);

    const updated =
      doc.slice(0, located!.from) +
      buildOfficeAttachmentLine('季度报告.docx', 32768, newUrl) +
      doc.slice(located!.to);
    expect(updated).toContain(`[📎 季度报告.docx (32 KB)](${newUrl})`);
    expect(updated.includes(oldUrl)).toBe(false);
  });
});

describe('CSV & Excel preview helpers', () => {
  it('parses RFC-4180 CSV with BOM, quotes, commas, and escaped quotes', () => {
    const csv = '\uFEFFName,Amount,Note\r\n"Alice, Inc.",1200,"Said ""OK"""\r\nBob,350,Plain\r\n';
    const rows = parseCsvText(csv);
    expect(rows).toEqual([
      ['Name', 'Amount', 'Note'],
      ['Alice, Inc.', '1200', 'Said "OK"'],
      ['Bob', '350', 'Plain'],
    ]);
    expect(columnIndexToLetters(0)).toBe('A');
    expect(columnIndexToLetters(25)).toBe('Z');
    expect(columnIndexToLetters(26)).toBe('AA');
  });
});

describe('ExcelJS <-> Univer bidirectional round-trip & blank document creation', () => {
  it('round-trips multi-sheet .xlsx with formulas, styles, merges, and widths losslessly', async () => {
    const ExcelJSMod = await import('exceljs');
    const ExcelJS = (ExcelJSMod as unknown as { default?: typeof import('exceljs') }).default ?? ExcelJSMod;
    const wb = new ExcelJS.Workbook();
    const s1 = wb.addWorksheet('销售汇总', {
      views: [{ state: 'frozen', ySplit: 1, xSplit: 0 }],
    });
    s1.getColumn(1).width = 20;
    s1.getCell('A1').value = '季度报表';
    s1.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF1F2937' } };
    s1.getCell('A1').fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE5F3EA' },
    };
    s1.mergeCells('A1:B1');
    s1.getCell('A2').value = 'Q1';
    s1.getCell('B2').value = 120;
    s1.getCell('A3').value = 'Q2';
    s1.getCell('B3').value = 280;
    s1.getCell('A4').value = '合计';
    s1.getCell('B4').value = { formula: 'SUM(B2:B3)', result: 400 };

    const s2 = wb.addWorksheet('备注');
    s2.getCell('A1').value = '说明文字';

    const origRaw = await wb.xlsx.writeBuffer();
    const origBuf = new Uint8Array(origRaw as ArrayBuffer).slice().buffer;

    // 1. Preview parser works cleanly
    const previewSheets = await parseExcelForPreview(origBuf, 'xlsx');
    expect(previewSheets.length).toBe(2);
    expect(previewSheets[0].name).toBe('销售汇总');
    expect(previewSheets[0].grid[0][0].colSpan).toBe(2);
    expect(previewSheets[0].grid[3][1].text).toBe('400');

    // 2. Convert to Univer snapshot
    const univerData = await excelBufferToUniverWorkbook(
      origBuf,
      'xlsx',
      'sales.xlsx',
      LocaleType.ZH_CN
    );
    expect(univerData.sheetOrder?.length).toBe(2);
    const firstSheet = univerData.sheets![univerData.sheetOrder![0]];
    expect(firstSheet.name).toBe('销售汇总');
    expect(firstSheet.mergeData?.length).toBe(1);
    expect(firstSheet.cellData?.[3]?.[1]?.f).toBe('=SUM(B2:B3)');
    expect(firstSheet.freeze?.ySplit).toBe(1);

    // Simulate user edit inside Univer: change Q2 from 280 -> 300
    firstSheet.cellData![2][1] = { v: 300, t: 2 };

    // 3. Export Univer snapshot back to .xlsx binary
    const exportedBuf = await univerWorkbookToExcelBuffer(univerData as Parameters<typeof univerWorkbookToExcelBuffer>[0]);
    expect(exportedBuf.byteLength).toBeGreaterThan(1000);

    // 4. Reload exported .xlsx with ExcelJS and verify lossless preservation
    const wbReload = new ExcelJS.Workbook();
    await wbReload.xlsx.load(exportedBuf);
    expect(wbReload.worksheets.length).toBe(2);
    const r1 = wbReload.getWorksheet('销售汇总')!;
    expect(r1.getCell('A1').value).toBe('季度报表');
    expect(r1.getCell('A1').font?.bold).toBe(true);
    expect(r1.getCell('B3').value).toBe(300);
    const sumVal = r1.getCell('B4').value as { formula?: string };
    expect(sumVal.formula).toBe('SUM(B2:B3)');
    expect(wbReload.getWorksheet('备注')!.getCell('A1').value).toBe('说明文字');
  });

  it('creates valid OOXML ZIP binaries for blank Word, Excel, and PowerPoint files', async () => {
    for (const kind of ['word', 'excel', 'pptx'] as const) {
      const created = await createBlankOfficeDocument(kind, `测试-${kind}`);
      expect(created.bytes.byteLength).toBeGreaterThan(500);
      const header = new Uint8Array(created.bytes.slice(0, 4));
      // Valid ZIP / OOXML magic bytes: PK\x03\x04
      expect(Array.from(header)).toEqual([0x50, 0x4b, 0x03, 0x04]);
    }
  });

  it('normalizes volatile OSS presigned query params into stable immutable cache keys', () => {
    const canonical =
      'https://sd-markdown-media.oss-cn-shanghai.aliyuncs.com/uploads/default/2026/12/a1b2c3d4e5f67890-deck.pptx';
    const presigned1 = `${canonical}?OSSAccessKeyId=LTAI5t&Expires=1797600000&Signature=abc123%3D#slide=2`;
    const presigned2 = `${canonical}?OSSAccessKeyId=LTAI5t&Expires=1797699999&Signature=xyz999%3D`;

    expect(normalizeOfficeCacheKey(presigned1)).toBe(canonical);
    expect(normalizeOfficeCacheKey(presigned2)).toBe(canonical);
    expect(isImmutableOfficeUrl(canonical)).toBe(true);
    expect(isImmutableOfficeUrl('https://example.com/public/slides.pptx')).toBe(false);
  });

  it('renders PPTX slides via pure SVG text (zero foreignObject) to avoid Safari viewBox misalignment', async () => {
    const { loadPresentation, getSlides } = await import('@office-kit/pptx');
    const created = await createBlankOfficeDocument('pptx', '评估金标准');
    const pres = await loadPresentation(new Uint8Array(created.bytes));
    const slides = getSlides(pres);
    expect(slides.length).toBeGreaterThan(0);

    const svg = renderSlideToSvg(pres, slides[0]);
    expect(svg).toContain('<svg ');
    expect(svg).toContain('viewBox=');
    expect(svg.includes('<foreignObject')).toBe(false);
    expect(svg).toContain('<text');
    expect(svg).toContain('评估金标准');

    expect(resolveBrowserSvgFamily('Calibri')).toBe('sans-serif');
    expect(resolveBrowserSvgFamily('PingFang SC')).toBe('sans-serif');
    expect(resolveBrowserSvgFamily('Microsoft YaHei')).toBe('sans-serif');
    expect(resolveBrowserSvgFamily('Times New Roman')).toBe('serif');
    expect(resolveBrowserSvgFamily('宋体')).toBe('serif');
    expect(resolveBrowserSvgFamily('Consolas')).toBe('monospace');
    expect(resolveBrowserSvgFamily(null)).toBe('sans-serif');
  });
});
