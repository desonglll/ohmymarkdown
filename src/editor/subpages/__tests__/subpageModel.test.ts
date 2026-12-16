import { describe, expect, it } from 'bun:test';
import type { MarkdownDocument } from '@/types';
import { buildWorkspaceFileTree } from '@/utils/fileTreeModel';
import {
  applySubpageExtractionToMarkdown,
  buildSubpageMarkdown,
  computeBacklinks,
  extractWikiLinks,
  inferSubpageFromSelection,
  isSubpageDocument,
  isSubpageFolder,
  linkOccurrenceInMarkdown,
  resolveSubpageByTarget,
  stripWikiLinksForPlainText,
  SUBPAGES_FOLDER,
  transformWikiLinksToHtml,
} from '../subpageModel';

function makeDoc(partial: Partial<MarkdownDocument>): MarkdownDocument {
  return {
    id: partial.id ?? 'doc-1',
    title: partial.title ?? 'Untitled.md',
    content: partial.content ?? '',
    folder: partial.folder ?? 'Notes',
    tags: partial.tags ?? [],
    createdAt: partial.createdAt ?? 1_700_000_000_000,
    updatedAt: partial.updatedAt ?? 1_700_000_000_000,
  };
}

describe('Concept Subpages & Wiki-Link Graph Model', () => {
  it('identifies subpage folders and YAML type: subpage documents accurately', () => {
    expect(isSubpageFolder(SUBPAGES_FOLDER)).toBe(true);
    expect(isSubpageFolder('_subpages/ml')).toBe(true);
    expect(isSubpageFolder('Notes')).toBe(false);

    const byFolder = makeDoc({ folder: '_subpages', title: 'Softmax.md' });
    expect(isSubpageDocument(byFolder)).toBe(true);

    const byFrontmatter = makeDoc({
      folder: 'Notes',
      title: 'Attention.md',
      content: buildSubpageMarkdown({
        title: 'Attention',
        body: 'Scaled dot-product attention.',
        parentTitle: 'AI Agent.md',
        parentId: 'doc-parent',
      }),
    });
    expect(isSubpageDocument(byFrontmatter)).toBe(true);

    const regular = makeDoc({ folder: 'Notes', content: '# Regular Note\nHello' });
    expect(isSubpageDocument(regular)).toBe(false);
  });

  it('hides _subpages and concept cards from the main left file tree by default', () => {
    const mainDoc = makeDoc({ id: 'main', title: 'AI Agent.md', folder: 'Notes' });
    const subDoc = makeDoc({
      id: 'sub-1',
      title: 'Softmax.md',
      folder: SUBPAGES_FOLDER,
      content: buildSubpageMarkdown({ title: 'Softmax', body: 'Formula' }),
    });

    const tree = buildWorkspaceFileTree([mainDoc, subDoc], ['Notes', SUBPAGES_FOLDER]);
    expect(tree.totalVisibleDocs).toBe(1);
    expect(tree.allFolderPaths).toEqual(['Notes']);

    const fullTree = buildWorkspaceFileTree(
      [mainDoc, subDoc],
      ['Notes', SUBPAGES_FOLDER],
      { includeSubpages: true }
    );
    expect(fullTree.totalVisibleDocs).toBe(2);
  });

  it('extracts [[Target]] and [[Target|Alias]] while skipping code & math blocks', () => {
    const md = [
      '---',
      'title: AI Agent',
      '---',
      '',
      '多分类：[[Softmax]] 和 [[Cross-Entropy|交叉熵损失]]。',
      '代码里 `[[NotALink]]` 不应解析。',
      '```ts',
      'const x = "[[InsideFence]]";',
      '```',
      '$$',
      '[[InsideMath]]',
      '$$',
    ].join('\n');

    const links = extractWikiLinks(md);
    expect(links.length).toBe(2);
    expect(links[0].target).toBe('Softmax');
    expect(links[0].displayText).toBe('Softmax');
    expect(links[1].target).toBe('Cross-Entropy');
    expect(links[1].alias).toBe('交叉熵损失');
    expect(links[1].displayText).toBe('交叉熵损失');
  });

  it('resolves wiki targets with subpage priority and computes bidirectional backlinks', () => {
    const mainA = makeDoc({
      id: 'a',
      title: 'AI Agent.md',
      content: '多分类：[[Softmax]]\n第3步：变成百分比权重（[[softmax|Softmax 归一化]]）',
    });
    const mainB = makeDoc({
      id: 'b',
      title: 'LLM Infra.md',
      content: '温度采样结合 [[Softmax]] 控制输出熵。',
    });
    const concept = makeDoc({
      id: 'c-softmax',
      title: 'Softmax.md',
      folder: SUBPAGES_FOLDER,
      content: buildSubpageMarkdown({ title: 'Softmax', body: '$$\\frac{e^{z_i}}{\\sum e^{z_j}}$$' }),
    });

    const resolved = resolveSubpageByTarget([mainA, mainB, concept], 'softmax');
    expect(resolved?.id).toBe('c-softmax');

    const backlinks = computeBacklinks([mainA, mainB, concept], concept);
    expect(backlinks.length).toBe(3);
    expect(backlinks[0].docId).toBe('a');
    expect(backlinks[0].line).toBe(1);
    expect(backlinks[2].docId).toBe('b');
  });

  it('infers concept title and above-line term match when extracting a multi-line explanation + KaTeX block', () => {
    const explanation = [
      '对于一个包含 $K$ 个元素的输入向量 $\\mathbf{z} = [z_1, z_2, \\dots, z_K]$，Softmax 对第 $i$ 个元素的计算公式为：',
      '',
      '$$',
      '\\text{Softmax}(z_i) = \\frac{e^{z_i}}{\\sum_{j=1}^K e^{z_j}}',
      '$$',
    ].join('\n');

    const fullDoc = `激活函数\n二分类：Sigmoid\n多分类：Softmax\n${explanation}\n回归预测：Linear`;
    const from = fullDoc.indexOf(explanation);
    const to = from + explanation.length;

    const plan = inferSubpageFromSelection({
      selectedText: explanation,
      fullMarkdown: fullDoc,
      selectionFrom: from,
      selectionTo: to,
      unknownTerms: ['Softmax'],
    });

    expect(plan.mode).toBe('extract');
    expect(plan.suggestedTitle).toBe('Softmax');
    expect(plan.aboveTermMatch?.text).toBe('Softmax');

    const applied = applySubpageExtractionToMarkdown({
      markdown: fullDoc,
      selectionFrom: from,
      selectionTo: to,
      targetTitle: plan.suggestedTitle,
      linkAboveTermRange: plan.aboveTermMatch,
    });

    expect(applied.nextMarkdown).toContain('多分类：[[Softmax]]');
    expect(applied.nextMarkdown.includes('计算公式为')).toBe(false);
    expect(applied.nextMarkdown).toContain('回归预测：Linear');
  });

  it('links To-Learn term occurrences idempotently and renders clean HTML/plain text', () => {
    const raw = '多分类：Softmax\n回归预测';
    const idx = raw.indexOf('Softmax');
    const once = linkOccurrenceInMarkdown(raw, idx, idx + 'Softmax'.length, 'Softmax');
    expect(once).toBe('多分类：[[Softmax]]\n回归预测');

    const idx2 = once.indexOf('Softmax');
    const twice = linkOccurrenceInMarkdown(once, idx2, idx2 + 'Softmax'.length, 'Softmax');
    expect(twice).toBe(once);

    expect(stripWikiLinksForPlainText('使用 [[Softmax|归一化]] 和 [[Attention]]')).toBe(
      '使用 归一化 和 Attention'
    );
    expect(transformWikiLinksToHtml('多分类：[[Softmax]]')).toBe(
      '多分类：<span class="md-wikilink" data-wiki-target="Softmax">Softmax</span>'
    );
  });
});
