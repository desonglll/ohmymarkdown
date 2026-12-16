import { describe, expect, test } from 'bun:test';
import { buildPasteUrlLink, isValidHttpUrl } from '../smartPaste';

describe('Smart Paste URL over Selection', () => {
  test('validates HTTP/HTTPS URLs strictly', () => {
    expect(isValidHttpUrl('https://github.com/desonglll/ohmymarkdown')).toBe(true);
    expect(isValidHttpUrl('http://localhost:18100/docs')).toBe(true);
    expect(isValidHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isValidHttpUrl('not a url')).toBe(false);
  });

  test('wraps selected text with pasted URL cleanly and escapes edge cases', () => {
    expect(
      buildPasteUrlLink('OhMyMarkdown', 'https://github.com/desonglll/ohmymarkdown')
    ).toBe('[OhMyMarkdown](https://github.com/desonglll/ohmymarkdown)');

    // Escapes closing bracket in label and wraps URLs containing parentheses
    expect(
      buildPasteUrlLink('Array[0]', 'https://en.wikipedia.org/wiki/Attention_(machine_learning)')
    ).toBe('[Array[0\\]](<https://en.wikipedia.org/wiki/Attention_(machine_learning)>)');
  });

  test('skips multi-line selections, non-URL pastes, or already-linked selections', () => {
    expect(buildPasteUrlLink('line1\nline2', 'https://example.com')).toBeNull();
    expect(buildPasteUrlLink('hello', 'plain text')).toBeNull();
    expect(buildPasteUrlLink('https://old.com', 'https://new.com')).toBeNull();
    expect(buildPasteUrlLink('[done](https://a.com)', 'https://b.com')).toBeNull();
  });
});
