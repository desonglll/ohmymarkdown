import { describe, expect, test } from 'bun:test';
import type { MarkdownDocument } from '@/types';
import {
  parseSearchQuery,
  replaceInDocumentContent,
  searchWorkspaceDocuments,
} from '../workspaceSearch';

const makeDoc = (
  id: string,
  title: string,
  content: string,
  folder = 'Notes',
  tags: string[] = [],
  updatedAt = 1_700_000_000_000
): MarkdownDocument => ({
  id,
  title,
  content,
  folder,
  tags,
  createdAt: 1_700_000_000_000,
  updatedAt,
});

describe('Workspace Full-Text Search Engine', () => {
  const docs: MarkdownDocument[] = [
    makeDoc(
      'doc-1',
      'vLLM-Architecture.md',
      [
        '# vLLM Architecture',
        '',
        '## Memory Management',
        '',
        'PagedAttention solves KV cache fragmentation with block tables.',
        '- [ ] Benchmark prefix caching',
        'Formula: $O(N^2)$',
        '',
        '<!-- typomark:notes',
        '[{"id":"n1","quote":"PagedAttention","comment":"hidden-secret-note-token"}]',
        '-->',
      ].join('\n'),
      'AI/Infra',
      ['llm', 'vllm'],
      1_700_000_100_000
    ),
    makeDoc(
      'doc-2',
      'Gateway-Notes.md',
      [
        '## LLM Gateway',
        '',
        'Rate limiting with RPM and TPM.',
        'Fallback uses circuit breaker and PagedAttention metrics.',
        '```ts',
        'const rpm = 60;',
        '```',
      ].join('\n'),
      'AI/Backend',
      ['gateway'],
      1_700_000_200_000
    ),
    makeDoc(
      'doc-3',
      'Cooking.md',
      '# Red Braised Pork\n\nSimmer for 40 minutes. cat catalog.',
      'Life',
      ['food'],
      1_700_000_300_000
    ),
  ];

  test('finds matches across documents, ranks title/heading hits higher, and tracks heading breadcrumbs + context', () => {
    const out = searchWorkspaceDocuments(docs, 'PagedAttention');
    expect(out.regexError).toBeNull();
    expect(out.totalMatchedDocs).toBe(2);
    expect(out.totalMatches).toBe(2);

    const doc1Res = out.results.find((r) => r.doc.id === 'doc-1')!;
    const first = doc1Res.matches[0];
    expect(docs[0].content.slice(first.from, first.to)).toBe('PagedAttention');
    expect(first.headingPath).toEqual(['vLLM Architecture', 'Memory Management']);
    expect(first.contextLines.length).toBeGreaterThan(2);
    expect(first.contextLines.some((l) => l.isMatchLine && l.highlights.length > 0)).toBe(true);
  });

  test('never leaks hidden typomark:notes JSON metadata in default scope, but searches it in scope=notes', () => {
    const defaultOut = searchWorkspaceDocuments(docs, 'hidden-secret-note-token');
    expect(defaultOut.totalMatchedDocs).toBe(0);
    expect(defaultOut.totalMatches).toBe(0);

    const notesOut = searchWorkspaceDocuments(docs, 'in:notes hidden-secret-note-token');
    expect(notesOut.totalMatchedDocs).toBe(1);
    expect(notesOut.results[0].doc.id).toBe('doc-1');
    expect(notesOut.results[0].matches[0].isNoteMatch).toBe(true);
  });

  test('supports multi-term AND queries, quoted phrases, and -exclusions', () => {
    const parsed = parseSearchQuery('PagedAttention "KV cache" -circuit tag:llm has:todo');
    expect(parsed.positiveTerms).toEqual(['PagedAttention', 'KV cache']);
    expect(parsed.excludedTerms).toEqual(['circuit']);
    expect(parsed.tags).toEqual(['llm']);
    expect(parsed.hasFilters.has('todo')).toBe(true);

    const andOut = searchWorkspaceDocuments(docs, 'PagedAttention fragmentation');
    expect(andOut.totalMatchedDocs).toBe(1);
    expect(andOut.results[0].doc.id).toBe('doc-1');

    const exclOut = searchWorkspaceDocuments(docs, 'PagedAttention -circuit');
    expect(exclOut.totalMatchedDocs).toBe(1);
    expect(exclOut.results[0].doc.id).toBe('doc-1');

    const phraseOut = searchWorkspaceDocuments(docs, '"circuit breaker"');
    expect(phraseOut.totalMatchedDocs).toBe(1);
    expect(phraseOut.results[0].doc.id).toBe('doc-2');
  });

  test('supports structured operators: tag:, #tag, folder:, in:title, in:heading, has:*, is:pinned', () => {
    expect(searchWorkspaceDocuments(docs, 'tag:gateway').totalMatchedDocs).toBe(1);
    expect(searchWorkspaceDocuments(docs, '#vllm').totalMatchedDocs).toBe(1);
    expect(searchWorkspaceDocuments(docs, 'folder:AI/Infra').totalMatchedDocs).toBe(1);
    expect(searchWorkspaceDocuments(docs, 'has:todo').results[0].doc.id).toBe('doc-1');
    expect(searchWorkspaceDocuments(docs, 'has:math').results[0].doc.id).toBe('doc-1');
    expect(searchWorkspaceDocuments(docs, 'has:code').results[0].doc.id).toBe('doc-2');
    expect(searchWorkspaceDocuments(docs, 'in:heading Gateway').totalMatchedDocs).toBe(1);
    expect(searchWorkspaceDocuments(docs, 'in:title Cooking').results[0].doc.id).toBe('doc-3');

    const pinnedOnly = searchWorkspaceDocuments(docs, 'is:pinned', {
      pinnedDocIds: ['doc-2'],
    });
    expect(pinnedOnly.totalMatchedDocs).toBe(1);
    expect(pinnedOnly.results[0].doc.id).toBe('doc-2');
  });

  test('supports whole-word matching, case sensitivity, regex validation, and custom sort', () => {
    const partial = searchWorkspaceDocuments(docs, 'cat', { wholeWord: false });
    expect(partial.results[0].totalMatches).toBe(2); // "cat" and "catalog"

    const whole = searchWorkspaceDocuments(docs, 'cat', { wholeWord: true });
    expect(whole.results[0].totalMatches).toBe(1); // only "cat"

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

    const byRecent = searchWorkspaceDocuments(docs, 'PagedAttention', { sortBy: 'updated' });
    expect(byRecent.results[0].doc.id).toBe('doc-2');
  });

  test('replaces matches safely in visible body without touching trailing typomark:notes block', () => {
    const res = replaceInDocumentContent(docs[0].content, 'PagedAttention', 'FlashPaged', {
      caseSensitive: true,
    });
    expect(res.regexError).toBeNull();
    expect(res.replacedCount).toBe(1);
    expect(res.nextContent).toContain('FlashPaged solves KV cache');
    // Hidden notes comment preserves original quote untouched
    expect(res.nextContent).toContain('"quote":"PagedAttention"');

    const regexRes = replaceInDocumentContent('RPM and TPM', '([RT])PM', '$1PS', { regex: true });
    expect(regexRes.replacedCount).toBe(2);
    expect(regexRes.nextContent).toBe('RPS and TPS');
  });
});
