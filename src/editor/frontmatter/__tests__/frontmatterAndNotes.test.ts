import { describe, expect, test } from 'bun:test';
import {
  ensureStandardFrontmatter,
  extractFrontmatter,
  formatYamlDate,
  serializeFrontmatter,
  syncFrontmatterUpdatedTime,
  upsertFrontmatter,
  type FrontmatterData,
} from '../frontmatterManager';
import {
  createDocumentNote,
  deleteDocumentNote,
  findNoteAnchorInDoc,
  findNotesCommentRange,
  parseDocumentNotes,
  stripNotesComment,
  updateDocumentNote,
  writeDocumentNotes,
  type DocumentNote,
} from '../../notes/noteStore';

describe('YAML Front Matter Manager', () => {
  test('formatYamlDate outputs local YYYY-MM-DD HH:mm:ss', () => {
    const ts = new Date(2026, 11, 15, 9, 5, 3).getTime();
    expect(formatYamlDate(ts)).toBe('2026-12-15 09:05:03');
  });

  test('extractFrontmatter parses inline arrays, block lists, quoted strings, booleans, and custom fields', () => {
    const md = [
      '---',
      'title: "Part 1: Deep Dive #2"',
      "author: 'Jane O''Connor'",
      'date: 2026-12-15 17:55:00',
      'updated: 2026-12-15 18:10:00',
      'tags: [TypeScript, "React, Hooks", \'CodeMirror\']',
      'categories:',
      '  - Engineering',
      '  - "Web Dev"',
      'description: "Notes: handles \\"quotes\\" & #hashes"',
      'draft: true',
      'slug: custom-post-slug',
      'cover: "https://cdn.example.com/hero.png"',
      'layout: post',
      '---',
      '',
      '# Body Heading',
      '',
      'Hello world.',
    ].join('\n');

    const extracted = extractFrontmatter(md);
    expect(extracted.hasFrontmatter).toBe(true);
    expect(extracted.body).toBe('# Body Heading\n\nHello world.');
    expect(extracted.data.title).toBe('Part 1: Deep Dive #2');
    expect(extracted.data.author).toBe("Jane O'Connor");
    expect(extracted.data.date).toBe('2026-12-15 17:55:00');
    expect(extracted.data.updated).toBe('2026-12-15 18:10:00');
    expect(extracted.data.tags).toEqual(['TypeScript', 'React, Hooks', 'CodeMirror']);
    expect(extracted.data.categories).toEqual(['Engineering', 'Web Dev']);
    expect(extracted.data.description).toBe('Notes: handles "quotes" & #hashes');
    expect(extracted.data.draft).toBe(true);
    expect(extracted.data.custom).toEqual({
      slug: 'custom-post-slug',
      cover: 'https://cdn.example.com/hero.png',
      layout: 'post',
    });
  });

  test('extractFrontmatter parses block list tags and returns hasFrontmatter=false when missing', () => {
    const plain = '# Just a markdown doc\n\nNo frontmatter here.';
    const noFm = extractFrontmatter(plain);
    expect(noFm.hasFrontmatter).toBe(false);
    expect(noFm.rawBlock).toBe('');
    expect(noFm.body).toBe(plain);

    const blockListMd = [
      '---',
      'title: Block List Test',
      'tags:',
      '  - alpha',
      '  - beta',
      '  - ALPHA',
      'draft: false',
      '---',
      '',
      'Content',
    ].join('\n');
    const parsed = extractFrontmatter(blockListMd);
    expect(parsed.hasFrontmatter).toBe(true);
    expect(parsed.data.tags).toEqual(['alpha', 'beta']);
    expect(parsed.data.draft).toBe(false);
  });

  test('serializeFrontmatter quotes special values and maintains round-trip stability', () => {
    const data: FrontmatterData = {
      title: 'Guide: YAML & #Markdown',
      date: '2026-12-15 17:55:00',
      updated: '2026-12-15 18:00:00',
      tags: ['true', 'docs', 'tag:special'],
      author: '  spaced name  ',
      description: 'Quote "test" here',
      draft: true,
      custom: {
        slug: 'my-guide',
        cover: 'https://example.com/img.png',
        priority: '123',
      },
    };

    const yaml = serializeFrontmatter(data);
    expect(yaml).toContain('title: "Guide: YAML & #Markdown"');
    expect(yaml).toContain('date: 2026-12-15 17:55:00');
    expect(yaml).toContain('updated: 2026-12-15 18:00:00');
    expect(yaml).toContain('  - "true"');
    expect(yaml).toContain('  - docs');
    expect(yaml).toContain('  - "tag:special"');
    expect(yaml).toContain('author: "  spaced name  "');
    expect(yaml).toContain('description: "Quote \\"test\\" here"');
    expect(yaml).toContain('draft: true');
    expect(yaml).toContain('slug: my-guide');
    expect(yaml).toContain('cover: "https://example.com/img.png"');
    expect(yaml).toContain('priority: "123"');

    // Round-trip stability through upsertFrontmatter & extractFrontmatter
    const doc1 = upsertFrontmatter('# Hello\n\nParagraph.', data);
    const parsed = extractFrontmatter(doc1);
    expect(parsed.hasFrontmatter).toBe(true);
    expect(parsed.body).toBe('# Hello\n\nParagraph.');
    expect(parsed.data.title).toBe(data.title);
    expect(parsed.data.date).toBe(data.date);
    expect(parsed.data.updated).toBe(data.updated);
    expect(parsed.data.tags).toEqual(data.tags);
    expect(parsed.data.author).toBe(data.author);
    expect(parsed.data.description).toBe(data.description);
    expect(parsed.data.draft).toBe(true);
    expect(parsed.data.custom).toEqual(data.custom);

    const doc2 = upsertFrontmatter(doc1, {
      title: parsed.data.title!,
      date: parsed.data.date!,
      updated: parsed.data.updated!,
      tags: parsed.data.tags!,
      author: parsed.data.author,
      description: parsed.data.description,
      draft: parsed.data.draft,
      custom: parsed.data.custom!,
    });
    expect(doc2).toBe(doc1);
  });

  test('ensureStandardFrontmatter auto-fills missing fields and merges tags cleanly', () => {
    const createdAt = new Date(2026, 5, 1, 10, 0, 0).getTime();
    const updatedAt = new Date(2026, 5, 2, 12, 30, 0).getTime();

    // Case 1: No existing front matter
    const res1 = ensureStandardFrontmatter('# Hello World', {
      title: 'My Doc',
      createdAt,
      updatedAt,
      tags: ['notes', 'ideas'],
      author: 'Alice',
    });
    expect(res1.changed).toBe(true);
    expect(res1.data.title).toBe('My Doc');
    expect(res1.data.date).toBe('2026-06-01 10:00:00');
    expect(res1.data.updated).toBe('2026-06-02 12:30:00');
    expect(res1.data.tags).toEqual(['notes', 'ideas']);
    expect(res1.data.author).toBe('Alice');
    expect(res1.markdown).toContain('\n---\n\n# Hello World');

    // Case 2: Calling again with same defaults is a no-op
    const res2 = ensureStandardFrontmatter(res1.markdown, {
      title: 'Different Title',
      createdAt,
      updatedAt,
      tags: ['NOTES'], // case-insensitive duplicate
      author: 'Bob',
    });
    expect(res2.changed).toBe(false);
    expect(res2.markdown).toBe(res1.markdown);
    expect(res2.data.title).toBe('My Doc');
    expect(res2.data.author).toBe('Alice');

    // Case 3: Partial front matter preserves existing fields & custom keys while filling gaps
    const partial = '---\ntitle: Existing\nslug: keep-me\ntags: [one]\n---\n\nBody';
    const res3 = ensureStandardFrontmatter(partial, {
      title: 'Fallback',
      createdAt,
      updatedAt,
      tags: ['two'],
    });
    expect(res3.changed).toBe(true);
    expect(res3.data.title).toBe('Existing');
    expect(res3.data.date).toBe('2026-06-01 10:00:00');
    expect(res3.data.updated).toBe('2026-06-02 12:30:00');
    expect(res3.data.tags).toEqual(['one', 'two']);
    expect(res3.data.custom).toEqual({ slug: 'keep-me' });
  });

  test('syncFrontmatterUpdatedTime updates only the updated line without touching other lines', () => {
    const plain = '# No frontmatter\n\nBody text.';
    expect(syncFrontmatterUpdatedTime(plain)).toBe(plain);

    const md = [
      '---',
      '# preserve this comment',
      'title: Untouched Title',
      'date: 2026-01-01 08:00:00',
      'updated: 2026-01-01 09:00:00',
      'tags: [a, b]',
      '---',
      '',
      'Body stays exact.',
    ].join('\n');

    const newTs = new Date(2026, 11, 15, 20, 30, 45).getTime();
    const synced = syncFrontmatterUpdatedTime(md, newTs);

    expect(synced).toContain('# preserve this comment');
    expect(synced).toContain('tags: [a, b]');
    expect(synced).toContain('updated: 2026-12-15 20:30:45');
    expect(synced.includes('updated: 2026-01-01 09:00:00')).toBe(false);
    expect(synced.endsWith('\n\nBody stays exact.')).toBe(true);
  });
});

describe('Inline Notes / Annotations Store', () => {
  test('write, parse, and strip notes safely with --, -->, quotes, and CJK text', () => {
    const base = '# 阅读笔记\n\n人工智能正在重塑软件工程流程。';
    const notes: DocumentNote[] = [
      {
        id: 'n1',
        quote: '重塑软件工程',
        prefix: '# 阅读笔记\n\n人工智能正在',
        suffix: '流程。',
        comment: '注意：这里包含 -- 双短横线、--> 闭合标记、"引号" 和中文批注！',
        color: 'blue',
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
        resolved: false,
      },
    ];

    const withNotes = writeDocumentNotes(base, notes);
    const range = findNotesCommentRange(withNotes);
    expect(range !== null).toBe(true);

    // Ensure raw HTML comment never contains unescaped `--` inside the JSON payload
    const innerPayload = withNotes.slice(range!.from + 4, range!.to - 3);
    expect(innerPayload.includes('--')).toBe(false);

    // Parse restores exact original comment including `--` and `-->`
    const parsed = parseDocumentNotes(withNotes);
    expect(parsed.length).toBe(1);
    expect(parsed[0].comment).toBe(notes[0].comment);
    expect(parsed[0].quote).toBe('重塑软件工程');
    expect(parsed[0].color).toBe('blue');

    // Strip restores original base cleanly
    expect(stripNotesComment(withNotes)).toBe(base);
    expect(writeDocumentNotes(withNotes, [])).toBe(base);
  });

  test('createDocumentNote, updateDocumentNote, and deleteDocumentNote full lifecycle', () => {
    const doc = 'Alpha beta gamma delta epsilon.';
    const start = doc.indexOf('gamma');
    const end = start + 'gamma'.length;

    const { note, nextMarkdown } = createDocumentNote(
      doc,
      start,
      end,
      'Initial thought',
      'emerald'
    );

    expect(note.quote).toBe('gamma');
    expect(note.prefix).toBe('Alpha beta ');
    expect(note.suffix).toBe(' delta epsilon.');
    expect(note.color).toBe('emerald');
    expect(note.resolved).toBe(false);

    const parsed1 = parseDocumentNotes(nextMarkdown);
    expect(parsed1.length).toBe(1);
    expect(parsed1[0].id).toBe(note.id);

    // Update comment, color, and resolved state
    const updatedMd = updateDocumentNote(nextMarkdown, note.id, {
      comment: 'Updated remark -- with dashes',
      color: 'purple',
      resolved: true,
    });
    const parsed2 = parseDocumentNotes(updatedMd);
    expect(parsed2.length).toBe(1);
    expect(parsed2[0].comment).toBe('Updated remark -- with dashes');
    expect(parsed2[0].color).toBe('purple');
    expect(parsed2[0].resolved).toBe(true);

    // Deleting the only note strips the trailing comment block completely
    const deletedMd = deleteDocumentNote(updatedMd, note.id);
    expect(deletedMd).toBe(doc);
    expect(findNotesCommentRange(deletedMd)).toBeNull();
    expect(parseDocumentNotes(deletedMd)).toEqual([]);
  });

  test('findNoteAnchorInDoc disambiguates repeated words using prefix and suffix context', () => {
    const doc = [
      'First paragraph mentions model architecture briefly.',
      'Second paragraph explains how the model trains on tokens.',
      'Third paragraph benchmarks model latency in production.',
    ].join('\n');

    // Anchor specifically to the SECOND occurrence of "model"
    const secondIdx = doc.indexOf('model', doc.indexOf('model') + 1);
    const { note, nextMarkdown } = createDocumentNote(
      doc,
      secondIdx,
      secondIdx + 'model'.length,
      'This is about training',
      'rose'
    );

    const anchor = findNoteAnchorInDoc(nextMarkdown, note);
    expect(anchor).toEqual({
      from: secondIdx,
      to: secondIdx + 'model'.length,
    });
    expect(nextMarkdown.slice(anchor!.from, anchor!.to)).toBe('model');

    // Also anchor to the THIRD occurrence and verify both stay pinned accurately
    const thirdIdx = doc.lastIndexOf('model');
    const createdThird = createDocumentNote(
      nextMarkdown,
      thirdIdx,
      thirdIdx + 'model'.length,
      'Latency note',
      'amber'
    );

    const anchor2 = findNoteAnchorInDoc(createdThird.nextMarkdown, note);
    const anchor3 = findNoteAnchorInDoc(
      createdThird.nextMarkdown,
      createdThird.note
    );

    expect(anchor2).toEqual({ from: secondIdx, to: secondIdx + 5 });
    expect(anchor3).toEqual({ from: thirdIdx, to: thirdIdx + 5 });

    // Even if an earlier paragraph is edited slightly, anchor still finds the right spot
    const editedDoc = createdThird.nextMarkdown.replace(
      'briefly.',
      'briefly with extra context.'
    );
    const shift = ' with extra context'.length;
    const shiftedAnchor2 = findNoteAnchorInDoc(editedDoc, note);
    expect(shiftedAnchor2).toEqual({
      from: secondIdx + shift,
      to: secondIdx + shift + 5,
    });
  });

  test('findNoteAnchorInDoc never matches quote text inside the trailing notes comment', () => {
    const doc = 'Only body text here.';
    const { note, nextMarkdown } = createDocumentNote(
      doc,
      5,
      9,
      'A note on body',
      'amber'
    );

    // Remove the word "body" from the document body while leaving the notes comment intact
    const commentRange = findNotesCommentRange(nextMarkdown)!;
    const mutated =
      'Only content here.\n\n' + nextMarkdown.slice(commentRange.from);

    expect(findNoteAnchorInDoc(mutated, note)).toBeNull();
  });
});
