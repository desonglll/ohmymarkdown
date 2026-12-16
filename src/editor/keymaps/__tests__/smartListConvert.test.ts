import { describe, expect, it } from 'bun:test';
import type { MarkdownDocument } from '@/types';
import { buildWorkspaceFileTree, folderNodeId } from '@/utils/fileTreeModel';
import {
  convertLinesToListSmart,
  parseChineseNumeral,
  parseRomanNumeral,
  parseUnicodeOrdinalChar,
} from '../smartListConvert';

describe('Intelligent Sequence-Consensus List Conversion', () => {
  it('decodes general Chinese, Roman, and Unicode circled numerals accurately', () => {
    expect(parseChineseNumeral('一')).toBe(1);
    expect(parseChineseNumeral('十')).toBe(10);
    expect(parseChineseNumeral('十三')).toBe(13);
    expect(parseChineseNumeral('二十五')).toBe(25);
    expect(parseChineseNumeral('一百零八')).toBe(108);

    expect(parseRomanNumeral('I')).toBe(1);
    expect(parseRomanNumeral('IV')).toBe(4);
    expect(parseRomanNumeral('xii')).toBe(12);
    expect(parseRomanNumeral('Ix')).toBeNull();

    expect(parseUnicodeOrdinalChar('①')).toBe(1);
    expect(parseUnicodeOrdinalChar('⑩')).toBe(10);
    expect(parseUnicodeOrdinalChar('⑴')).toBe(1);
    expect(parseUnicodeOrdinalChar('⒈')).toBe(1);
  });

  it('normalizes tight missing-space numbering (1.Transformer .. 13.把3D...) without doubling', () => {
    const input = [
      '1.Transformer不能局限于模型架构',
      '2.Transformer不仅机制需要清楚',
      '10.列表数组等等相关概念',
      '13.把3D高斯渲染那个项目搞清楚一点',
    ];
    const res = convertLinesToListSmart(input, 'ordered');
    expect(res.toggledOff).toBe(false);
    expect(res.lines).toEqual([
      '1. Transformer不能局限于模型架构',
      '2. Transformer不仅机制需要清楚',
      '3. 列表数组等等相关概念',
      '4. 把3D高斯渲染那个项目搞清楚一点',
    ]);
  });

  it('self-heals accidentally doubled prefixes (1. 1.Transformer -> 1. Transformer)', () => {
    const doubled = [
      '1. 1.Transformer不能局限于模型架构',
      '2. 2.Transformer不仅机制需要清楚',
      '3. 3.统计相关机器学习方法必须熟悉',
      '10. 10.列表数组等等相关概念',
    ];
    const res = convertLinesToListSmart(doubled, 'ordered');
    expect(res.toggledOff).toBe(false);
    expect(res.healedCount).toBeGreaterThan(0);
    expect(res.lines).toEqual([
      '1. Transformer不能局限于模型架构',
      '2. Transformer不仅机制需要清楚',
      '3. 统计相关机器学习方法必须熟悉',
      '4. 列表数组等等相关概念',
    ]);
  });

  it('converts Chinese, circled, enclosed, Roman, alphabetic & Unicode bullets cleanly', () => {
    const zh = convertLinesToListSmart(['一、基础原理', '二、代码手写', '十二、性能调优'], 'ordered');
    expect(zh.lines).toEqual(['1. 基础原理', '2. 代码手写', '3. 性能调优']);

    const circled = convertLinesToListSmart(['①缓存命中率', '②队列与背压'], 'bullet');
    expect(circled.lines).toEqual(['- 缓存命中率', '- 队列与背压']);

    const enclosed = convertLinesToListSmart(['（1）系统设计', '（2）压测方案'], 'task');
    expect(enclosed.lines).toEqual(['- [ ] 系统设计', '- [ ] 压测方案']);

    const roman = convertLinesToListSmart(['I. Overview', 'II. Architecture', 'III. Benchmarks'], 'ordered');
    expect(roman.lines).toEqual(['1. Overview', '2. Architecture', '3. Benchmarks']);

    const unicodeBullets = convertLinesToListSmart(['•队列与背压', '▪ 限流与熔断'], 'ordered');
    expect(unicodeBullets.lines).toEqual(['1. 队列与背压', '2. 限流与熔断']);
  });

  it('protects decimals, years, 3D tokens, and single-line author initials from false stripping', () => {
    const prose = [
      '3.14 是圆周率近似值',
      '2026年学习计划',
      '3D高斯渲染项目复盘',
      'A. Einstein 提出了相对论',
    ];
    const res = convertLinesToListSmart(prose, 'ordered');
    expect(res.lines).toEqual([
      '1. 3.14 是圆周率近似值',
      '2. 2026年学习计划',
      '3. 3D高斯渲染项目复盘',
      '4. A. Einstein 提出了相对论',
    ]);
  });

  it('toggles clean canonical lists off and preserves blank separator lines', () => {
    const clean = ['1. Alpha', '', '2. Beta'];
    const off = convertLinesToListSmart(clean, 'ordered');
    expect(off.toggledOff).toBe(true);
    expect(off.lines).toEqual(['Alpha', '', 'Beta']);
  });

  it('sorts pinned documents to the top inside each folder in buildWorkspaceFileTree', () => {
    const mk = (id: string, title: string): MarkdownDocument => ({
      id,
      title,
      content: '',
      folder: 'Notes',
      tags: [],
      createdAt: 1,
      updatedAt: 1,
    });
    const docs = [mk('a', 'Alpha.md'), mk('b', 'Beta.md'), mk('z', 'Zeta.md')];
    const tree = buildWorkspaceFileTree(docs, ['Notes'], { pinnedDocIds: ['z'] });
    const folderNode = tree.nodes[folderNodeId('Notes')];
    expect(folderNode?.kind).toBe('folder');
    if (folderNode?.kind === 'folder') {
      expect(folderNode.children).toEqual(['doc:z', 'doc:a', 'doc:b']);
    }
  });
});
