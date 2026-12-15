import { describe, expect, test } from 'bun:test';
import {
  createDocumentNote,
  deleteDocumentNote,
  findNoteAnchorInDoc,
  parseDocumentNotes,
  stripNotesComment,
  updateDocumentNote,
} from '../noteStore';

describe('Document Notes & "我不懂的东西" (To-Learn) Annotations', () => {
  test('creates, parses, anchors, resolves, and separates unknown bookmarks from margin notes', () => {
    const doc = '# Transformer\n\nFlashAttention reduces HBM memory bandwidth via tiling.\n\nPagedAttention manages KV cache blocks.';
    const flashIdx = doc.indexOf('FlashAttention');
    const kvIdx = doc.indexOf('KV cache');

    // 1. Add a regular margin note on FlashAttention
    const step1 = createDocumentNote(
      doc,
      flashIdx,
      flashIdx + 'FlashAttention'.length,
      'IO-aware exact attention',
      'amber',
      'note'
    );
    expect(step1.note.kind).toBe('note');

    // 2. Add an "我不懂的东西" (unknown) study bookmark on KV cache
    const step2 = createDocumentNote(
      step1.nextMarkdown,
      kvIdx,
      kvIdx + 'KV cache'.length,
      '',
      'purple',
      'unknown'
    );
    expect(step2.note.kind).toBe('unknown');
    expect(step2.note.quote).toBe('KV cache');

    // 3. Parse back & verify separation
    const parsed = parseDocumentNotes(step2.nextMarkdown);
    expect(parsed.length).toBe(2);
    const marginNotes = parsed.filter((n) => n.kind !== 'unknown');
    const unknownItems = parsed.filter((n) => n.kind === 'unknown');
    expect(marginNotes.length).toBe(1);
    expect(unknownItems.length).toBe(1);
    expect(unknownItems[0].quote).toBe('KV cache');

    // 4. Anchor survives edits inserted above the marked term
    const editedDoc = `Intro paragraph added above.\n\n${step2.nextMarkdown}`;
    const anchor = findNoteAnchorInDoc(editedDoc, unknownItems[0]);
    expect(anchor === null).toBe(false);
    expect(editedDoc.slice(anchor!.from, anchor!.to)).toBe('KV cache');

    // 5. Mark unknown item as resolved ("已搞懂")
    const resolvedDoc = updateDocumentNote(step2.nextMarkdown, unknownItems[0].id, {
      resolved: true,
    });
    const afterResolve = parseDocumentNotes(resolvedDoc).find(
      (n) => n.id === unknownItems[0].id
    );
    expect(afterResolve?.resolved).toBe(true);
    expect(afterResolve?.kind).toBe('unknown');

    // 6. Delete unknown item without touching margin note or body text
    const afterDelete = deleteDocumentNote(resolvedDoc, unknownItems[0].id);
    expect(parseDocumentNotes(afterDelete).length).toBe(1);
    expect(stripNotesComment(afterDelete)).toBe(doc);
  });
});
