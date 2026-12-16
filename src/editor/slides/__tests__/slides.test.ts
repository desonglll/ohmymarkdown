import { describe, expect, test } from 'bun:test';
import { EditorState } from '@codemirror/state';
import {
  exportDeckToPptx,
  exportDeckToStandaloneHtml,
  findSlideIndexForLine,
  getSlideBreakLineStatus,
  insertSlideBreakAfterLine,
  parseMarkdownToSlideDeck,
  removeSlideBreakAtLine,
  renderSlideHtml,
} from '../index';
import type { CommandTarget } from '../../keymaps/markdownCommands';

describe('MiaoYan-Style Markdown PPT Slide Engine & Multi-Format Export', () => {
  test('splits slides on --- while ignoring YAML frontmatter and fenced code blocks, extracts speaker notes & columns', () => {
    const md = [
      '---',
      'title: Attention 架构演进',
      'author: TypoMark',
      'tags:',
      '  - LLM',
      '  - Transformer',
      '---',
      '',
      '<!-- transition: slide slideNumber: c/t -->',
      '',
      '# Attention 架构演进',
      '',
      '从 MHA 到 MQA 与 GQA',
      '',
      '<!-- note: 开场先介绍为什么 KV Cache 会成为显存瓶颈 -->',
      '',
      '---',
      '',
      '## 核心代码与表格',
      '',
      '```yaml',
      '---',
      'not_a_slide_break: true',
      '---',
      '```',
      '',
      '---',
      '',
      '## 左右对比',
      '',
      '- MHA：独立 K/V 头',
      '- 精度最高',
      '',
      '<!-- col -->',
      '',
      '- GQA：分组共享 K/V',
      '- 显存与速度平衡',
      '',
      '<!-- typomark:notes [{"id":"n1"}] -->',
    ].join('\n');

    const deck = parseMarkdownToSlideDeck(md, { documentTitle: 'fallback.md' });

    expect(deck.title).toBe('Attention 架构演进');
    expect(deck.author).toBe('TypoMark');
    expect(deck.effectiveSplit).toBe('hr');
    expect(deck.hasManualBreaks).toBe(true);
    expect(deck.config.transition).toBe('slide');
    expect(deck.config.showSlideNumber).toBe(true);
    expect(deck.slides.length).toBe(3);

    // Slide 0: cover layout with speaker notes stripped from slide markdown
    expect(deck.slides[0].layout).toBe('cover');
    expect(deck.slides[0].speakerNotes).toContain('KV Cache');
    expect(deck.slides[0].markdown.includes('<!-- note:')).toBe(false);

    // Slide 1: --- inside ```yaml fence did NOT split the slide
    expect(deck.slides[1].title).toBe('核心代码与表格');
    expect(deck.slides[1].markdown).toContain('not_a_slide_break: true');

    // Slide 2: two-column layout & internal typomark:notes comment stripped
    expect(deck.slides[2].layout).toBe('two-column');
    expect(deck.slides[2].columns?.[0]).toContain('MHA');
    expect(deck.slides[2].columns?.[1]).toContain('GQA');
    expect(deck.slides[2].markdown.includes('typomark:notes')).toBe(false);
  });

  test('auto-splits ordinary Markdown notes without --- by headings and synthesizes a clean cover slide when no H1 starts the doc', () => {
    const md = [
      '## 第一部分：背景',
      '',
      '- 痛点一',
      '- 痛点二',
      '',
      '## 第二部分：方案',
      '',
      '1. 模块拆分',
      '2. 增量发布',
    ].join('\n');

    const deck = parseMarkdownToSlideDeck(md, { documentTitle: '技术方案.md' });

    expect(deck.hasManualBreaks).toBe(false);
    expect(deck.effectiveSplit).toBe('headings');
    expect(deck.slides.length).toBe(3);
    expect(deck.slides[0].isSyntheticCover).toBe(true);
    expect(deck.slides[0].layout).toBe('cover');
    expect(deck.slides[0].title).toBe('技术方案');
    expect(deck.slides[1].title).toBe('第一部分：背景');
    expect(deck.slides[2].title).toBe('第二部分：方案');
  });

  test('exportDeckToStandaloneHtml generates self-contained interactive & 16:9 printable HTML slides', async () => {
    const md = [
      '# 季度复盘',
      '',
      '2026 Q4',
      '',
      '---',
      '',
      '## 关键指标',
      '',
      '| 指标 | 数值 |',
      '| :--- | ---: |',
      '| 延迟 | 12ms |',
    ].join('\n');

    const { html, filename, deck } = await exportDeckToStandaloneHtml(md, {
      title: '季度复盘.md',
      theme: 'night',
    });

    expect(deck.slides.length).toBe(2);
    expect(filename).toBe('季度复盘-slides.html');
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('@page { size: 1280px 720px; margin: 0; }');
    expect(html).toContain('季度复盘');
    expect(html).toContain('<table>');
    expect(html).toContain('12ms');
    expect(html).toContain('deck-overview');
  });

  test('exportDeckToPptx generates a valid 16:9 PowerPoint (.pptx) OpenXML ZIP archive', async () => {
    const md = [
      '# TypoMark Presentation',
      '',
      'Markdown to PPTX',
      '',
      '<!-- note: Welcome everyone! -->',
      '',
      '---',
      '',
      '## Key Features',
      '',
      '- **Fast** & clean typography',
      '- Native `PPTX` tables & code blocks',
      '',
      '> Quoted insight',
      '',
      '| Engine | Format |',
      '| :--- | :--- |',
      '| TypoMark | PPTX / PDF / HTML |',
      '',
      '```ts',
      'const ready = true;',
      '```',
    ].join('\n');

    const { blob, filename, deck } = await exportDeckToPptx(md, {
      title: 'TypoMark Demo.md',
      theme: 'vue',
    });

    expect(deck.slides.length).toBe(2);
    expect(filename).toBe('TypoMark Demo.pptx');
    expect(blob.size).toBeGreaterThan(1000);

    // Verify ZIP/OOXML magic header (PK\x03\x04)
    const header = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    expect(header[0]).toBe(0x50);
    expect(header[1]).toBe(0x4b);
    expect(header[2]).toBe(0x03);
    expect(header[3]).toBe(0x04);
  });

  test('tracks exact 1-based startLine/endLine across frontmatter & --- breaks for real-time cursor-to-slide sync', () => {
    const md = [
      '---', // 1
      'title: Sync Demo', // 2
      '---', // 3
      '', // 4
      '# Slide One', // 5
      'Line inside slide one', // 6
      '', // 7
      '---', // 8
      '', // 9
      '## Slide Two', // 10
      '- Bullet A', // 11
      '- Bullet B', // 12
      '', // 13
      '---', // 14
      '', // 15
      '## Slide Three', // 16
      'Final notes', // 17
    ].join('\n');

    const deck = parseMarkdownToSlideDeck(md);
    expect(deck.slides.length).toBe(3);

    expect(deck.slides[0].startLine).toBe(5);
    expect(deck.slides[0].endLine).toBe(6);
    expect(deck.slides[1].startLine).toBe(10);
    expect(deck.slides[1].endLine).toBe(12);
    expect(deck.slides[2].startLine).toBe(16);
    expect(deck.slides[2].endLine).toBe(17);

    expect(findSlideIndexForLine(deck.slides, 5)).toBe(0);
    expect(findSlideIndexForLine(deck.slides, 6)).toBe(0);
    expect(findSlideIndexForLine(deck.slides, 10)).toBe(1);
    expect(findSlideIndexForLine(deck.slides, 12)).toBe(1);
    expect(findSlideIndexForLine(deck.slides, 16)).toBe(2);
    expect(findSlideIndexForLine(deck.slides, 17)).toBe(2);
  });

  test('slide break hover flag commands insert & remove --- cleanly and block protected code/frontmatter lines', () => {
    const doc = [
      '---', // 1
      'title: Flag Test', // 2
      '---', // 3
      '', // 4
      '# Slide One', // 5
      'Paragraph A', // 6
      'Paragraph B', // 7
      '', // 8
      '```ts', // 9
      'const a = 1;', // 10
      '```', // 11
      'Paragraph C', // 12
    ].join('\n');

    // Protected regions are forbidden
    expect(getSlideBreakLineStatus(doc, 2).allowed).toBe(false); // frontmatter
    expect(getSlideBreakLineStatus(doc, 9).allowed).toBe(false); // code fence open
    expect(getSlideBreakLineStatus(doc, 10).allowed).toBe(false); // inside code fence

    // Normal prose lines are allowed
    expect(getSlideBreakLineStatus(doc, 6)).toEqual({
      allowed: true,
      isExistingBreak: false,
    });

    let state = EditorState.create({ doc });
    const target: CommandTarget = {
      get state() {
        return state;
      },
      dispatch(spec) {
        state = state.update(spec as Parameters<EditorState['update']>[0]).state;
      },
    };

    // Insert slide break between Paragraph A (line 6) and Paragraph B (line 7)
    expect(insertSlideBreakAfterLine(target, 6)).toBe(true);
    const afterInsert = state.doc.toString();
    expect(afterInsert).toContain('Paragraph A\n\n---\n\nParagraph B');

    // Find the inserted `---` line and verify status flips to isExistingBreak: true
    const breakLineNum = afterInsert
      .split('\n')
      .findIndex((l, idx) => idx > 4 && l.trim() === '---') + 1;
    expect(breakLineNum).toBeGreaterThan(6);
    expect(getSlideBreakLineStatus(afterInsert, breakLineNum)).toEqual({
      allowed: true,
      isExistingBreak: true,
    });
    // Line immediately above an existing `---` cannot insert a duplicate break
    expect(getSlideBreakLineStatus(afterInsert, 6).allowed).toBe(false);

    // Click flag on existing `---` removes it and merges cleanly back to single paragraph gap
    expect(removeSlideBreakAtLine(target, breakLineNum)).toBe(true);
    const afterRemove = state.doc.toString();
    expect(afterRemove).toContain('Paragraph A\n\nParagraph B');
    expect(afterRemove.includes('\n---\n\nParagraph B')).toBe(false);
  });

  test('preserves single-newline line breaks and isolates $$ display math blocks in Live PPT / HTML rendering', async () => {
    const md = [
      '**激活函数 (Activation Functions)**',
      '二分类: Sigmoid(Logistic)',
      '多分类: Softmax',
      '回归预测: 无激活函数 Linear/Identity',
      '**经典缩放点积注意力 (Scaled Dot-Product Attention) 的核心公式**',
      '$$Attention(Q, K, V) = \\text{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V$$',
      'QKV 随机初始化 Random Initialization',
      '第 1 步: 算相关性打分 ($Q \\cdot K^T$)',
    ].join('\n');

    const { html } = await renderSlideHtml(
      {
        index: 0,
        markdown: md,
        layout: 'content',
        title: '激活函数',
        snippet: '',
        speakerNotes: '',
        startLine: 1,
        endLine: 8,
      },
      'github'
    );

    // Every single-newline prose break must render as <br> (never mashed into one flat line)
    expect(html).toContain('<br>');
    // $$...$$ adjacent to prose without blank lines must still render as a centered KaTeX display block
    expect(html).toContain('katex-display');
  });
});
