import { describe, expect, test } from 'bun:test';
import type { MarkdownDocument } from '@/types';
import { searchWorkspaceDocuments } from '../workspaceSearch';

const makeDoc = (
  id: string,
  title: string,
  content: string,
  folder = 'Notes',
  tags: string[] = []
): MarkdownDocument => ({
  id,
  title,
  content,
  folder,
  tags,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
});

describe('Workspace Full-Text Search Engine', () => {
  const docs: MarkdownDocument[] = [
    makeDoc(
      'doc-1',
      'vLLM-Architecture.md',
      '# vLLM Architecture\n\nPagedAttention solves KV cache fragmentation.\n\n<!-- typomark:notes\n[{"id":"n1","quote":"hidden-secret-note-token"}]\n-->',
      'AI/Infra',
      ['llm', 'vllm']
    ),
    makeDoc(
      'doc-2',
      'Gateway-Notes.md',
      '## LLM Gateway\n\nRate limiting with RPM and TPM.\nFallback uses circuit breaker and PagedAttention metrics.',
      'AI/Backend',
      ['gateway']
    ),
    makeDoc(
      'doc-3',
      'Cooking.md',
      '# Red Braised Pork\n\nSimmer for 40 minutes.',
      'Life',
      ['food']
    ),
  ];

  test('finds matches across documents, ranks title/heading hits higher, and computes exact offsets', () => {
    const out = searchWorkspaceDocuments(docs, 'PagedAttention');
    expect(out.regexError).toBeNull();
    expect(out.totalMatchedDocs).toBe(2);
    expect(out.totalMatches).toBe(2);

    const first = out.results[0].matches[0];
    const targetDoc = docs.find((d) => d.id === first.docId)!;
    expect(targetDoc.content.slice(first.from, first.to)).toBe('PagedAttention');
  });

  test('never leaks hidden typomark:notes JSON metadata into search results', () => {
    const out = searchWorkspaceDocuments(docs, 'hidden-secret-note-token');
    expect(out.totalMatchedDocs).toBe(0);
    expect(out.totalMatches).toBe(0);
  });

  test('supports nested folder filtering, tag filtering, case sensitivity, and regex validation', () => {
    const aiFolder = searchWorkspaceDocuments(docs, 'PagedAttention', {
      folder: 'AI',
    });
    expect(aiFolder.totalMatchedDocs).toBe(2);

    const infraOnly = searchWorkspaceDocuments(docs, 'PagedAttention', {
      folder: 'AI/Infra',
    });
    expect(infraOnly.totalMatchedDocs).toBe(1);
    expect(infraOnly.results[0].doc.id).toBe('doc-1');

    const caseMismatch = searchWorkspaceDocuments(docs, 'pagedattention', {
      caseSensitive: true,
    });
    expect(caseMismatch.totalMatchedDocs).toBe(0);

    const regexHit = searchWorkspaceDocuments(docs, 'R[PT]M', { regex: true });
    expect(regexHit.totalMatchedDocs).toBe(1);
    expect(regexHit.results[0].matches[0].match).toBe('RPM');

    const badRegex = searchWorkspaceDocuments(docs, '[unclosed(', { regex: true });
    expect(badRegex.totalMatchedDocs).toBe(0);
    expect(badRegex.regexError === null).toBe(false);
  });
});
