import { describe, expect, test } from 'bun:test';
import { EditorState, RangeSet, Transaction } from '@codemirror/state';
import { Decoration, WidgetType } from '@codemirror/view';
import { ensureSyntaxTree } from '@codemirror/language';
import {
  addTableColumn,
  addTableRow,
  blockWidgetsField,
  computeDocumentStats,
  computeKinsokuGlueRange,
  createFocusModeExtension,
  createLivePreviewExtension,
  createMarkdownLanguageSupport,
  documentStructureField,
  EMOJI_MAP,
  extractOutline,
  findInlineMathSpans,
  formatDocumentDisplayTitle,
  getEditableBodyBounds,
  isLikelyCurrencyMath,
  lookupEmoji,
  parseDelimiterRow,
  parseMarkdownTables,
  parseTableRow,
  preprocessDetailsHtml,
  removeTableColumn,
  removeTableRow,
  renderTableCellInlineHtml,
  replaceEmojiShortcodes,
  serializeMarkdownTable,
  setTableColumnAlignment,
  updateTableCell,
} from '../index';
import { renderMarkdownToHtml } from '../../export/index';
import { createNoteDecorationsExtension } from '../../notes/noteDecorations';

describe('extractOutline', () => {
  test('extracts ATX & Setext headings while ignoring frontmatter and fenced code blocks', () => {
    const doc = [
      '---',
      'title: Demo',
      '# not a heading in yaml',
      '---',
      '',
      '# Welcome **TypoMark**',
      '',
      '```markdown',
      '# Fake Heading Inside Code',
      '## Another Fake Heading',
      '```',
      '',
      '~~~bash',
      '# Shell comment',
      '~~~',
      '',
      'Setext Title',
      '============',
      '',
      'Setext Sub',
      '----------',
      '',
      '## Section `alpha`',
      '### Duplicate',
      '### Duplicate',
      '###### Level Six ###',
    ].join('\n');

    const outline = extractOutline(doc);
    expect(outline.map((h) => ({ level: h.level, text: h.text, id: h.id }))).toEqual([
      { level: 1, text: 'Welcome TypoMark', id: 'welcome-typomark' },
      { level: 1, text: 'Setext Title', id: 'setext-title' },
      { level: 2, text: 'Setext Sub', id: 'setext-sub' },
      { level: 2, text: 'Section alpha', id: 'section-alpha' },
      { level: 3, text: 'Duplicate', id: 'duplicate' },
      { level: 3, text: 'Duplicate', id: 'duplicate-1' },
      { level: 6, text: 'Level Six', id: 'level-six' },
    ]);
    expect(outline[0].line).toBe(6);
  });

  test('returns empty array for empty document', () => {
    expect(extractOutline('')).toEqual([]);
  });
});

describe('computeDocumentStats', () => {
  test('returns all zeroes for empty doc', () => {
    expect(computeDocumentStats('')).toEqual({
      words: 0,
      cjkChars: 0,
      characters: 0,
      charactersNoSpaces: 0,
      lines: 0,
      paragraphs: 0,
      readingTimeMinutes: 0,
    });
  });

  test('counts English words, CJK characters, paragraphs, lines, and reading time', () => {
    const doc = [
      '---',
      'title: Ignored Frontmatter',
      '---',
      '',
      'Hello world from TypoMark editor.',
      '',
      '这是一段中文测试文本，包含十七个汉字。',
    ].join('\n');

    const stats = computeDocumentStats(doc);
    expect(stats.words).toBe(5);
    expect(stats.cjkChars).toBe(17);
    expect(stats.lines).toBe(7);
    expect(stats.paragraphs).toBe(2);
    expect(stats.characters).toBe(doc.length);
    expect(stats.charactersNoSpaces).toBe(doc.replace(/\s/g, '').length);
    expect(stats.readingTimeMinutes).toBe(1);
  });

  test('scales reading time for longer Latin + CJK documents', () => {
    const english = Array(440).fill('word').join(' '); // 2 min
    const cjk = '字'.repeat(400); // 1 min
    const stats = computeDocumentStats(`${english}\n\n${cjk}`);
    expect(stats.words).toBe(440);
    expect(stats.cjkChars).toBe(400);
    expect(stats.readingTimeMinutes).toBe(3);
  });
});

describe('tableParser & serializer', () => {
  test('parses rows with escaped pipes and inline code pipes', () => {
    expect(parseTableRow('| `a | b` | foo \\| bar | **bold** |')).toEqual([
      '`a | b`',
      'foo \\| bar',
      '**bold**',
    ]);
  });

  test('parses delimiter alignments and rejects non-table HR', () => {
    expect(parseDelimiterRow('| :--- | :---: | ---: | --- |')).toEqual([
      'left',
      'center',
      'right',
      null,
    ]);
    expect(parseDelimiterRow('---')).toBeNull();
    expect(parseDelimiterRow('| not-a-delim | --- |')).toBeNull();
  });

  test('parses tables, ignores tables in code blocks, mutates and round-trips cleanly', () => {
    const doc = [
      '```md',
      '| Fake | Table |',
      '| --- | --- |',
      '| 1 | 2 |',
      '```',
      '',
      '| Feature | Status | Score |',
      '| :--- | :---: | ---: |',
      '| Tables | :check: | 100 |',
      '| Math | $x^2$ | 99 |',
    ].join('\n');

    const tables = parseMarkdownTables(doc);
    expect(tables.length).toBe(1);
    const t = tables[0];
    expect(t.headers).toEqual(['Feature', 'Status', 'Score']);
    expect(t.alignments).toEqual(['left', 'center', 'right']);
    expect(t.rows).toEqual([
      ['Tables', ':check:', '100'],
      ['Math', '$x^2$', '99'],
    ]);

    const updated = addTableColumn(
      addTableRow(
        setTableColumnAlignment(updateTableCell(t, 0, 2, '100%'), 2, 'center'),
        1
      ),
      2
    );
    expect(updated.headers.length).toBe(4);
    expect(updated.rows.length).toBe(3);
    expect(updated.rows[0][2]).toBe('100%');
    expect(updated.alignments[2]).toBe('center');

    const shrunk = removeTableColumn(removeTableRow(updated, 2), 3);
    const serialized = serializeMarkdownTable(shrunk);
    const reparsed = parseMarkdownTables(serialized);
    expect(reparsed.length).toBe(1);
    expect(reparsed[0].headers).toEqual(shrunk.headers);
    expect(reparsed[0].alignments).toEqual(shrunk.alignments);
    expect(reparsed[0].rows).toEqual(shrunk.rows);
  });

  test('renders inline markdown inside table cells safely', () => {
    const html = renderTableCellInlineHtml(
      '**bold** `a|b` ==mark== H~2~O x^2^ :rocket: foo \\| bar'
    );
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<code>a|b</code>');
    expect(html).toContain('<mark>mark</mark>');
    expect(html).toContain('<sub>2</sub>');
    expect(html).toContain('<sup>2</sup>');
    expect(html).toContain('🚀');
    expect(html).toContain('foo | bar');
  });
});

describe('emojiMap', () => {
  test('contains 100+ shortcodes and resolves cleanly', () => {
    expect(Object.keys(EMOJI_MAP).length).toBeGreaterThan(100);
    expect(lookupEmoji(':rocket:')).toBe('🚀');
    expect(lookupEmoji('sparkles')).toBe('✨');
    expect(lookupEmoji('nonexistent_emoji_xyz')).toBe(undefined);
    expect(replaceEmojiShortcodes('Ship :rocket: with :heart: and :unknown:')).toBe(
      'Ship 🚀 with ❤️ and :unknown:'
    );
  });
});

describe('CodeMirror 6 livePreview StateField & extensions', () => {
  test('initializes and updates cleanly across full Markdown feature document', () => {
    const sample = [
      '---',
      'title: Full Test',
      'tags: [md, cm6]',
      '---',
      '',
      '[TOC]',
      '',
      '# Heading 1',
      '',
      '| A | B |',
      '| :--- | ---: |',
      '| 1 | 2 |',
      '',
      '$$',
      'E = mc^2',
      '$$',
      '',
      '```mermaid',
      'graph TD;',
      '  A --> B;',
      '```',
      '',
      '---',
      '',
      '<details><summary>More</summary>Hidden</details>',
    ].join('\n');

    const state = EditorState.create({
      doc: sample,
      extensions: [
        createMarkdownLanguageSupport(),
        createLivePreviewExtension({ theme: 'night' }),
        createFocusModeExtension(),
      ],
    });

    const blockDecos = state.field(blockWidgetsField);
    expect(blockDecos.size).toBeGreaterThan(0);

    // Move cursor into the math block and verify update succeeds cleanly
    const mathIdx = sample.indexOf('E = mc^2');
    const nextState = state.update({
      selection: { anchor: mathIdx },
    }).state;
    expect(nextState.field(blockWidgetsField).size).toBeGreaterThan(0);
  });
});

describe('renderMarkdownToHtml export pipeline', () => {
  test('renders GFM tables, task lists, math, highlight, sub/sup, callouts, footnotes, frontmatter, TOC, code, and mermaid', async () => {
    const md = [
      '---',
      'title: Export Spec',
      'author: TypoMark',
      '---',
      '',
      '[TOC]',
      '',
      '# Overview :rocket:',
      '',
      'Text with ==highlight==, H~2~O, E=mc^2^, ~~strike~~, inline math $a^2 + b^2 = c^2$, and footnote[^1].',
      '',
      '$$',
      '\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}',
      '$$',
      '',
      '| Col A | Col B |',
      '| :--- | ---: |',
      '| Alpha | 42 |',
      '',
      '- [x] Completed task',
      '- [ ] Pending task',
      '',
      '> [!WARNING] Watch Out',
      '> Always validate inputs with `==raw==` untouched.',
      '',
      '```ts',
      'const x = "H~2~O ==not-highlighted==";',
      '```',
      '',
      '```mermaid',
      'graph LR',
      '  A --> B',
      '```',
      '',
      '[^1]: Footnote explanation here.',
      '',
      '<script>alert("xss")</script>',
    ].join('\n');

    const html = await renderMarkdownToHtml(md);

    // Frontmatter does not leak raw YAML text into rendered body
    expect(html.includes('author: TypoMark')).toBe(false);
    // TOC with matching anchor ID
    expect(html).toContain('<nav class="md-toc"');
    expect(html).toContain('href="#overview"');
    expect(html).toContain('id="overview"');
    // Emoji shortcode replaced outside code
    expect(html).toContain('🚀');
    // Typora inline extensions
    expect(html).toContain('<mark>highlight</mark>');
    expect(html).toContain('H<sub>2</sub>O');
    expect(html).toContain('E=mc<sup>2</sup>');
    expect(html).toContain('<del>strike</del>');
    // KaTeX math rendered (inline + display)
    expect(html).toContain('class="katex"');
    expect(html).toContain('class="katex-display"');
    // GFM Table
    expect(html).toContain('<table>');
    expect(html).toContain('Alpha');
    // Task list
    expect(html).toContain('type="checkbox"');
    // GitHub Callout
    expect(html).toContain('md-callout md-callout-warning');
    expect(html).toContain('Watch Out');
    // Code spans & fenced code blocks preserved untouched (no <mark> or <sub> inside code)
    expect(html).toContain('<code>==raw==</code>');
    expect(html).toContain('H~2~O ==not-highlighted==');
    // Mermaid preserved for CDN rendering
    expect(html).toContain('<pre class="mermaid">');
    // Footnotes
    expect(html).toContain('Footnote explanation here.');
    // XSS script stripped
    expect(html.includes('<script>')).toBe(false);
  });

  test('wraps standalone HTML5 document with Typora theme CSS, KaTeX CDN, and Mermaid CDN', async () => {
    const full = await renderMarkdownToHtml(
      '# Hello\n\n```mermaid\ngraph TD\n  A-->B\n```',
      {
        standalone: true,
        title: 'My Notes',
        theme: 'night',
      }
    );

    expect(full).toContain('<!DOCTYPE html>');
    expect(full).toContain('<title>My Notes</title>');
    expect(full).toContain('katex.min.css');
    expect(full).toContain('color-scheme: dark');
    expect(full).toContain("theme: 'dark'");
    expect(full).toContain('<article class="typomark-doc">');
  });

  test('renders Markdown inside <details>, converts emoji in TOC/Outline, and keeps tables rendered on cursor move', () => {
    // 1. Emoji shortcodes converted cleanly in Outline & [TOC]
    const outline = extractOutline('# Welcome :sparkles:\n\n## Notes :memo:\n');
    expect(outline[0].text).toBe('Welcome ✨');
    expect(outline[1].text).toBe('Notes 📝');

    // 2. Markdown inside <details><summary>...</summary>...</details> renders lists, bold, and code
    const detailsMd = [
      '<details>',
      '<summary>Click to expand</summary>',
      '',
      '1. Press **Alt+X** (`M-x`) for palette.',
      '2. Enjoy clean formatting.',
      '</details>',
    ].join('\n');
    const renderedDetails = preprocessDetailsHtml(detailsMd);
    expect(renderedDetails).toContain('<div class="cm-md-details-body">');
    expect(renderedDetails).toContain('<ol><li>Press <strong>Alt+X</strong> (<code>M-x</code>) for palette.</li><li>Enjoy clean formatting.</li></ol>');

    // 3. Interactive GFM Table remains rendered even when cursor enters table lines
    const tableDoc = [
      '| Feature | Status |',
      '| :--- | :---: |',
      '| Tables | :sparkles: Ready |',
    ].join('\n');
    const state = EditorState.create({
      doc: tableDoc,
      selection: { anchor: 5 }, // Cursor inside table header line
      extensions: [createMarkdownLanguageSupport(), createLivePreviewExtension()],
    });
    expect(state.field(blockWidgetsField).size).toBeGreaterThan(0);
  });

  test('renders read-only filename H1 widget cleanly for empty, plain, and frontmatter docs and supports default export H1', async () => {
    expect(formatDocumentDisplayTitle('2026 年度规划.md')).toBe('2026 年度规划');
    expect(formatDocumentDisplayTitle('Design Spec.MARKDOWN')).toBe('Design Spec');
    expect(formatDocumentDisplayTitle('Plain Note')).toBe('Plain Note');

    // 1. Empty document still renders the read-only H1 title widget at pos 0
    const emptyState = EditorState.create({
      doc: '',
      extensions: [
        createMarkdownLanguageSupport(),
        createLivePreviewExtension({ documentTitle: 'My Draft.md' }),
      ],
    });
    expect(emptyState.field(blockWidgetsField).size).toBe(1);

    // 2. Document with YAML frontmatter renders BOTH read-only H1 title and hidden frontmatter widget cleanly
    const fmDoc = [
      '---',
      'title: Architecture Notes',
      'date: 2026-12-15',
      '---',
      '',
      'Body paragraph right below the default H1.',
    ].join('\n');
    const fmState = EditorState.create({
      doc: fmDoc,
      extensions: [
        createMarkdownLanguageSupport(),
        createLivePreviewExtension({ documentTitle: 'Architecture Notes.md' }),
      ],
    });
    expect(fmState.field(blockWidgetsField).size).toBe(2);

    // 3. Export with includeDefaultTitle prepends <h1> only when body does not already start with <h1>
    const htmlWithoutH1 = await renderMarkdownToHtml('## Section A\n\nBody text.', {
      standalone: true,
      title: 'Project Plan.md',
      includeDefaultTitle: true,
    });
    expect(htmlWithoutH1).toContain('<title>Project Plan</title>');
    expect(htmlWithoutH1).toContain('<h1>Project Plan</h1>');

    const htmlWithExistingH1 = await renderMarkdownToHtml('# Custom Title\n\nBody text.', {
      standalone: true,
      title: 'Project Plan.md',
      includeDefaultTitle: true,
    });
    expect(htmlWithExistingH1.includes('<h1>Project Plan</h1>')).toBe(false);
    expect(htmlWithExistingH1).toContain('Custom Title');
  });

  test('enforces zero vertical margins on direct .cm-content children to prevent click-to-caret drift', async () => {
    const bunRuntime = (globalThis as unknown as {
      Bun: { file(url: URL): { text(): Promise<string> } };
    }).Bun;
    const css = await bunRuntime
      .file(new URL('../../../styles/editor-base.css', import.meta.url))
      .text();
    const indexTs = await bunRuntime
      .file(new URL('../index.ts', import.meta.url))
      .text();
    const editorTsx = await bunRuntime
      .file(new URL('../../../components/TyporaEditor.tsx', import.meta.url))
      .text();

    // 1. Hard CSS invariant blocking any unmeasured vertical margin on direct .cm-content children
    expect(css).toContain('.cm-editor .cm-content > *');
    expect(css).toContain('margin-top: 0 !important;');
    expect(css).toContain('margin-bottom: 0 !important;');
    expect(css).toContain('.cm-md-block-shell');

    // 2. Key direct-child widget/line selectors must never re-introduce non-zero vertical margin
    const extractBlock = (selector: string): string => {
      const idx = css.indexOf(`${selector} {`);
      if (idx === -1) return '';
      const end = css.indexOf('}', idx);
      return end === -1 ? '' : css.slice(idx, end + 1);
    };

    const guardedSelectors = [
      '.cm-md-doc-title',
      '.cm-md-doc-title.cm-md-doc-title-spaced',
      '.cm-md-codeblock-start',
      '.cm-md-codeblock-end',
      '.cm-md-table-widget',
      '.cm-md-math-block',
      '.cm-md-math-live-preview',
      '.cm-md-mermaid-widget',
      '.cm-md-toc-widget',
      '.cm-md-image-widget',
      '.cm-md-html-widget',
    ];
    for (const sel of guardedSelectors) {
      const block = extractBlock(sel);
      expect(block.length).toBeGreaterThan(0);
      // Must not have margin-top / margin-bottom / shorthand margin with non-zero length
      expect(
        /margin(?:-(?:top|bottom))?\s*:\s*[^;\n]*[1-9](?:\.\d+)?(?:px|em|rem)/.test(block)
      ).toBe(false);
    }

    // 3. BaseTheme in livePreview/index.ts must not inject vertical margin either
    expect(indexTs.includes("margin: '0.75em 0'")).toBe(false);

    // 4. TyporaEditor "click below last line" handler must never intercept clicks inside .cm-line
    expect(editorTsx).toContain("'.cm-line, .cm-md-block-shell");
  });

  test('livePreviewLinePrefixGuard snaps clicks before list bullets to text start and ArrowLeft to previous line', () => {
    const doc = '整个匹配过程怎么算？\n  · 第一步（算相关性）\n  · 第二步';
    const state = EditorState.create({
      doc,
      extensions: [createMarkdownLanguageSupport(), createLivePreviewExtension()],
    });

    const line2 = state.doc.line(2);
    const textStart = line2.from + '  · '.length;

    // 1. Clicking at line2.from (left of `◦ 第一步`) snaps cleanly to `textStart` (before `第一步`)
    const clickTr = state.update({
      selection: { anchor: line2.from },
      userEvent: 'select.pointer',
    });
    expect(clickTr.state.selection.main.head).toBe(textStart);

    // 2. Pressing ArrowLeft from `textStart` steps cleanly to end of previous line (`整个匹配过程怎么算？|`)
    const leftTr = clickTr.state.update({
      selection: { anchor: textStart - 1 },
      userEvent: 'move.backward',
    });
    expect(leftTr.state.selection.main.head).toBe(state.doc.line(1).to);
  });
});

describe('CM6 performance, metadata protection, XSS hardening & Markdown spec compliance', () => {
  test('documentStructureField caches structure across selection moves and recomputes on docChanged', () => {
    const doc = [
      '---',
      'title: Cache Test',
      '---',
      '',
      '# Heading',
      '',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
    ].join('\n');

    const state = EditorState.create({
      doc,
      extensions: [createMarkdownLanguageSupport(), createLivePreviewExtension()],
    });

    const cached1 = state.field(documentStructureField);
    expect(cached1.structure !== null).toBe(true);
    expect(cached1.tables.length).toBe(1);

    // Selection-only update must reuse the exact same cached object reference
    const moved = state.update({
      selection: { anchor: doc.indexOf('# Heading') },
    }).state;
    expect(moved.field(documentStructureField)).toBe(cached1);

    // Document edit must recompute
    const edited = moved.update({
      changes: { from: doc.length, to: doc.length, insert: '\nMore text' },
    }).state;
    expect(edited.field(documentStructureField) !== cached1).toBe(true);
    expect(edited.field(documentStructureField).docText).toContain('More text');
  });

  test('getEditableBodyBounds excludes hidden frontmatter & trailing notes comment and guards user edits', () => {
    const notesComment =
      '<!-- typomark:notes [{"id":"n1","quote":"Hello","prefix":"","suffix":" world","comment":"Note","color":"amber","createdAt":1,"updatedAt":1}] -->';
    const doc = ['---', 'title: Guarded', '---', 'Hello world', '', notesComment].join('\n');

    const bounds = getEditableBodyBounds(doc);
    expect(doc.slice(bounds.from, bounds.to)).toBe('Hello world');

    // Also works with frontmatter only
    const fmOnly = '---\ntitle: Only FM\n---\nBody line';
    const fmBounds = getEditableBodyBounds(fmOnly);
    expect(fmOnly.slice(fmBounds.from, fmBounds.to)).toBe('Body line');

    // Also works with notes only
    const notesOnly = `Body line\n\n${notesComment}`;
    const notesBounds = getEditableBodyBounds(notesOnly);
    expect(notesOnly.slice(notesBounds.from, notesBounds.to)).toBe('Body line');

    // Live Preview metadata guard blocks user Backspace into frontmatter & Delete into notes
    const state = EditorState.create({
      doc,
      selection: { anchor: bounds.from },
      extensions: [
        createMarkdownLanguageSupport(),
        createLivePreviewExtension(),
        createNoteDecorationsExtension({ sourceMode: false }),
      ],
    });

    // User Backspace at line 1 (eating newline after `---`) must be cancelled
    const afterBackspace = state.update({
      changes: { from: bounds.from - 1, to: bounds.from, insert: '' },
      annotations: Transaction.userEvent.of('delete.backward'),
    }).state;
    expect(afterBackspace.doc.toString()).toBe(doc);

    // User Delete at end of visible body (eating `\n\n<!-- typomark:notes`) must be cancelled
    const afterDelete = state.update({
      changes: { from: bounds.to, to: bounds.to + 1, insert: '' },
      annotations: Transaction.userEvent.of('delete.forward'),
    }).state;
    expect(afterDelete.doc.toString()).toBe(doc);

    // User cursor move into frontmatter or notes gets clamped to editable body bounds
    const movedUp = state.update({
      selection: { anchor: 0 },
      annotations: Transaction.userEvent.of('select'),
    }).state;
    expect(movedUp.selection.main.head).toBe(bounds.from);

    const movedDown = state.update({
      selection: { anchor: doc.length },
      annotations: Transaction.userEvent.of('select'),
    }).state;
    expect(movedDown.selection.main.head).toBe(bounds.to);

    // Programmatic update (no userEvent, e.g. FrontmatterPanel) MUST still pass through
    const programmatic = state.update({
      changes: { from: 4, to: 18, insert: 'title: Updated' },
    }).state;
    expect(programmatic.doc.toString()).toContain('title: Updated');
  });

  test('MathBlockWidget uses trust: false and HtmlBlockWidget forbids <style> and never falls back to raw innerHTML', async () => {
    const bunRuntime = (globalThis as unknown as {
      Bun: { file(url: URL): { text(): Promise<string> } };
    }).Bun;
    const blockWidgetsTs = await bunRuntime
      .file(new URL('../blockWidgets.ts', import.meta.url))
      .text();

    // MathBlockWidget must never pass trust: true
    expect(blockWidgetsTs.includes('trust: true')).toBe(false);
    expect(blockWidgetsTs).toContain('trust: false');

    // HtmlBlockWidget must forbid <style>, <script>, etc. and fall back to textContent
    expect(blockWidgetsTs).toContain("'style'");
    expect(blockWidgetsTs).toContain('FORBID_TAGS');
    expect(blockWidgetsTs).toContain('FORBID_ATTR');
    expect(blockWidgetsTs).toContain('content.textContent = this.html');

    // Export pipeline strips <style>, event handlers, and entity-encoded javascript: URIs
    const xssMd = [
      '<style>body { display: none; }</style>',
      '<svg onload="alert(1)"><script>alert(2)</script></svg>',
      '<a href="&#106;avascript:alert(3)">click</a>',
      'Safe paragraph.',
    ].join('\n\n');
    const html = await renderMarkdownToHtml(xssMd);
    expect(html.includes('<style')).toBe(false);
    expect(html.includes('<script')).toBe(false);
    expect(html.includes('onload=')).toBe(false);
    expect(html.toLowerCase().includes('javascript:')).toBe(false);
    expect(html).toContain('Safe paragraph.');
  });

  test('currency strings are NOT rendered as math while valid inline math IS rendered (and respects backslash parity)', async () => {
    expect(isLikelyCurrencyMath('5 and ', '1')).toBe(true);
    expect(isLikelyCurrencyMath('5 (', 'U')).toBe(true);
    expect(isLikelyCurrencyMath('a^2 + b^2', '')).toBe(false);

    // Scanner checks
    expect(findInlineMathSpans('Costs $5 ($USD)')).toEqual([]);
    expect(findInlineMathSpans('Price is $5 and $10 today')).toEqual([]);
    expect(findInlineMathSpans('Range $5 to $foo')).toEqual([]);
    expect(findInlineMathSpans('Escaped \\$x$ is literal')).toEqual([]);
    expect(findInlineMathSpans('Even backslashes \\\\$x$ is math')).toEqual([
      { from: 19, to: 22, tex: 'x' },
    ]);
    expect(findInlineMathSpans('Costs $5 ($USD) and formula $a^2 + b^2$')).toEqual([
      { from: 28, to: 39, tex: 'a^2 + b^2' },
    ]);

    // Table cell inline HTML checks
    const currencyCell = renderTableCellInlineHtml('Costs $5 ($USD) and $5 and $10');
    expect(currencyCell.includes('katex')).toBe(false);
    expect(currencyCell).toContain('$5');

    const mathCell = renderTableCellInlineHtml('Formula $a^2 + b^2$');
    expect(mathCell).toContain('katex');

    // Protocol-relative link blocked in table cells
    const protoRelCell = renderTableCellInlineHtml('[evil](//evil.com/phish) and [ok](/docs)');
    expect(protoRelCell).toContain('href="#"');
    expect(protoRelCell).toContain('href="/docs"');

    // HTML export checks
    const currencyHtml = await renderMarkdownToHtml('Costs $5 ($USD), between $5 and $10, or $5 to $foo.');
    expect(currencyHtml.includes('katex')).toBe(false);
    expect(currencyHtml).toContain('$5');
    expect(currencyHtml).toContain('$10');

    const validMathHtml = await renderMarkdownToHtml('Pythagoras: $a^2 + b^2 = c^2$');
    expect(validMathHtml).toContain('class="katex"');
  });

  test('CJK intraword underscores like 配置_名称_值 are NOT italicized', () => {
    const cjkCell = renderTableCellInlineHtml('配置_名称_值 与 配置__粗体__值');
    expect(cjkCell.includes('<em>')).toBe(false);
    expect(cjkCell.includes('<strong>')).toBe(false);
    expect(cjkCell).toContain('配置_名称_值');

    // Standalone _斜体_ and __粗体__ still format cleanly
    const standalone = renderTableCellInlineHtml('这是 _斜体_ 和 __粗体__ 文本');
    expect(standalone).toContain('<em>斜体</em>');
    expect(standalone).toContain('<strong>粗体</strong>');
  });

  test('renderMarkdownToHtml strips trailing typomark:notes comment block', async () => {
    const md = [
      '# Document Title',
      '',
      'Annotated paragraph text.',
      '',
      '<!-- typomark:notes [{"id":"note_1","quote":"Annotated","prefix":"","suffix":" paragraph","comment":"secret note","color":"blue","createdAt":1,"updatedAt":1}] -->',
    ].join('\n');

    const html = await renderMarkdownToHtml(md);
    expect(html).toContain('Annotated paragraph text.');
    expect(html.includes('typomark:notes')).toBe(false);
    expect(html.includes('secret note')).toBe(false);
  });

  test('LatexMathExtension prevents underscores/asterisks inside $...$ from leaking italic Emphasis across prose', () => {
    const doc = [
      "1. 现在每个邻居节点都有了 128 维的行为档案 ($h'_u$)。你把邻居的档案（128 维）和你们俩之间这条边的原始特征（13 维）拼在一起（变成 141 维），再做一次线性变换和邻居均值聚合，得到周围一圈的综合情报 ($h_{\\mathcal{N}(v)}$)。",
      "2. 最关键的一步（无参数残差连接）：你把第一棒算出来的自己 ($h'_v$) 和第二棒收上来的邻居综合情报 ($h_{\\mathcal{N}(v)}$)，直接相加 (th.add)，输出 ($h_v^K$)。",
      '普通 *斜体* 依然正常，价格 $5 和 $10 不会被当成公式。',
    ].join('\n');

    const state = EditorState.create({
      doc,
      extensions: [createMarkdownLanguageSupport()],
    });
    const tree = ensureSyntaxTree(state, doc.length, 2000);
    expect(tree !== null).toBe(true);

    const emphasisSpans: string[] = [];
    const mathSpans: string[] = [];
    tree!.iterate({
      enter(node) {
        if (node.name === 'Emphasis') {
          emphasisSpans.push(doc.slice(node.from, node.to));
        } else if (node.name === 'InlineMath') {
          mathSpans.push(doc.slice(node.from, node.to));
        }
      },
    });

    // Only the real `*斜体*` is emphasized — ZERO false italics between `$h'_u$` and `$h_{\mathcal{N}(v)}$`!
    expect(emphasisSpans).toEqual(['*斜体*']);
    expect(mathSpans).toEqual([
      "$h'_u$",
      '$h_{\\mathcal{N}(v)}$',
      "$h'_v$",
      '$h_{\\mathcal{N}(v)}$',
      '$h_v^K$',
    ]);
  });

  test('YamlFrontmatterExtension parses YAML frontmatter atomically instead of SetextHeading2', () => {
    const doc = [
      '---',
      'title: LLM Gateway 压测报告 PPT',
      'date: 2026-12-16 19:44:26',
      'tags: []',
      '---',
      '',
      '# 正文标题',
    ].join('\n');

    const state = EditorState.create({
      doc,
      extensions: [createMarkdownLanguageSupport()],
    });
    const tree = ensureSyntaxTree(state, doc.length, 2000);
    expect(tree !== null).toBe(true);

    const nodes: string[] = [];
    tree!.iterate({
      enter(node) {
        if (node.name === 'YamlFrontmatter' || node.name.startsWith('SetextHeading')) {
          nodes.push(node.name);
        }
      },
    });

    expect(nodes).toEqual(['YamlFrontmatter']);
  });

  test('computeKinsokuGlueRange binds inline widgets to adjacent CJK/Western punctuation (避头尾禁则)', () => {
    const line1 = '把外循环从遍历 $K, V$ 改成了遍历 $Q$，减少了同步通信';
    const qStart = line1.indexOf('$Q$');
    const qEnd = qStart + '$Q$'.length;
    const glued1 = computeKinsokuGlueRange(line1, qStart, qEnd);
    expect(glued1 !== null).toBe(true);
    expect(line1.slice(glued1!.from, glued1!.to)).toBe('$Q$，');

    // Space-separated `$K, V$` has no adjacent punctuation -> no unnecessary glue
    const kvStart = line1.indexOf('$K, V$');
    expect(computeKinsokuGlueRange(line1, kvStart, kvStart + '$K, V$'.length)).toBeNull();

    // Opening bracket before + closing bracket & comma after
    const line2 = '减少同步通信（$Q$），以及 **$x$**。';
    const q2Start = line2.indexOf('$Q$');
    const glued2 = computeKinsokuGlueRange(line2, q2Start, q2Start + 3);
    expect(glued2 !== null).toBe(true);
    expect(line2.slice(glued2!.from, glued2!.to)).toBe('（$Q$），');

    // Inline math inside bold followed by CJK period
    const xStart = line2.indexOf('$x$');
    const glued3 = computeKinsokuGlueRange(line2, xStart, xStart + 3);
    expect(glued3 !== null).toBe(true);
    expect(line2.slice(glued3!.from, glued3!.to)).toBe('$x$**。');

    // Verify CodeMirror 6 RangeSet.spans nests BOTH the replace widget AND trailing `，`
    // inside the SAME `.cm-md-kinsoku-glue` mark when `inclusive: true` is set!
    class DummyInlineMath extends WidgetType {
      toDOM(): HTMLElement {
        return null as unknown as HTMLElement;
      }
    }
    const decoSet = Decoration.set(
      [
        Decoration.replace({ widget: new DummyInlineMath() }).range(qStart, qEnd),
        Decoration.mark({ class: 'cm-md-kinsoku-glue', inclusive: true }).range(
          glued1!.from,
          glued1!.to
        ),
      ],
      true
    );
    let widgetInsideGlue = false;
    let commaReusedSameGlueSpan = false;
    RangeSet.spans([decoSet], qStart - 2, qEnd + 2, {
      span(from, to, active, openStart) {
        if (
          from === qEnd &&
          to === qEnd + 1 &&
          active.some((m) => m.spec.class === 'cm-md-kinsoku-glue') &&
          openStart === 1
        ) {
          commaReusedSameGlueSpan = true;
        }
      },
      point(from, to, _value, active) {
        if (
          from === qStart &&
          to === qEnd &&
          active.some((m) => m.spec.class === 'cm-md-kinsoku-glue')
        ) {
          widgetInsideGlue = true;
        }
      },
    });
    expect(widgetInsideGlue).toBe(true);
    expect(commaReusedSameGlueSpan).toBe(true);
  });

  test('renderMarkdownToHtml produces publication-grade PDF print CSS, Kinsoku math glue, and local-print mode', async () => {
    const md = [
      '# 性能评估报告',
      '',
      '把外循环从遍历 $K, V$ 改成了遍历 $Q$，减少了同步通信。',
      '',
      '```python',
      'def softmax(x):',
      '    return x',
      '```',
      '',
      '| 指标 | 数值 |',
      '| --- | --- |',
      '| P99 | 12ms |',
    ].join('\n');

    const html = await renderMarkdownToHtml(md, {
      standalone: true,
      title: '性能评估报告',
      theme: 'night',
      forLocalPrint: true,
      printOptions: {
        pageSize: 'Letter',
        margin: 'wide',
        paragraphIndent: true,
        showHeaderFooter: true,
        pageBreakBeforeH1: true,
      },
    });

    // Local print omits external CDN links so China/offline prints never hang
    expect(html.includes('cdn.jsdelivr.net')).toBe(false);
    // @page size, wide margins, running header & page counter
    expect(html).toContain('size: Letter;');
    expect(html).toContain('margin: 24mm 22mm 24mm;');
    expect(html).toContain('counter(page) " / " counter(pages)');
    expect(html).toContain('break-before: page');
    // Chinese typography: strict kinsoku + 2em first-line indent + glued inline math comma
    expect(html).toContain('line-break: strict;');
    expect(html).toContain('text-indent: 2em;');
    expect(html).toContain('class="md-kinsoku-glue"');
    // Smart multi-page tables & short code block tag
    expect(html).toContain('display: table-header-group;');
    expect(html).toContain('md-code-short');
    expect(html).toContain('data-lang="python"');
    // High-contrast light print override even when Night theme is selected
    expect(html).toContain('print-color-adjust: exact !important;');
    expect(html).toContain('.tok-keyword');
  });

  test('supports nested indented fenced code blocks inside lists and Gemini/ChatGPT export themes', async () => {
    const md = [
      '2. **把“双方设备背景”和“这条流自己的数据”拼成一份完整卷宗**',
      '   - 然后把两串数字首尾接在一起：',
      '',
      '     ```text',
      '     完整卷宗 = [ 放大10倍的(A档案 + B档案)  |  这条流自己的数据 ]',
      '     ```',
      '',
      '   - 这样，判官既能看到背景也能看到单条流。',
    ].join('\n');

    const { scanDocumentStructure } = await import('../documentAnalysis');
    const structure = scanDocumentStructure(md);
    expect(structure.codeBlocks.length).toBe(1);
    expect(structure.codeBlocks[0].language).toBe('text');
    expect(structure.codeBlocks[0].indentSpaces).toBe(5);
    expect(structure.codeBlocks[0].code).toBe(
      '完整卷宗 = [ 放大10倍的(A档案 + B档案)  |  这条流自己的数据 ]'
    );

    const geminiHtml = await renderMarkdownToHtml(md, { standalone: true, theme: 'gemini' });
    expect(geminiHtml).toContain('border-radius: 14px;');
    expect(geminiHtml).toContain('border-bottom: none;');

    const chatgptHtml = await renderMarkdownToHtml(md, { standalone: true, theme: 'chatgpt' });
    expect(chatgptHtml).toContain('border-radius: 12px;');
    expect(chatgptHtml).toContain('#10a37f');
  });

  test('dragging to select image URLs, link URLs, or inner math keeps raw syntax revealed without exploding outer selections', async () => {
    const {
      caretOrHiddenPartSelectionIntersectsRange,
      caretOrInnerSelectionIntersectsRange,
      caretOrInteriorSelectionIntersectsRange,
    } = await import('../livePreviewConfig');

    const imgLine =
      '![image](https://sd-markdown-media.oss-cn-shanghai.aliyuncs.com/uploads/default/2026/12/a766816f2f275728-image.png)';
    const doc = `before\n${imgLine}\nsee [docs](https://example.com/guide) and $x^2+y^2$ after`;
    const imgStart = doc.indexOf(imgLine);
    const imgEnd = imgStart + imgLine.length;
    const urlStart = doc.indexOf('https://sd-markdown-media');
    const urlEnd = imgEnd - 1;

    // Dragging to select the image URL inside ![image](url) stays active
    const dragImgUrl = EditorState.create({
      doc,
      selection: { anchor: urlStart, head: urlEnd },
    });
    expect(caretOrInnerSelectionIntersectsRange(dragImgUrl, imgStart, imgEnd)).toBe(true);

    // Selecting across surrounding lines does NOT reveal the image syntax
    const multiLineSel = EditorState.create({
      doc,
      selection: { anchor: 0, head: doc.length },
    });
    expect(caretOrInnerSelectionIntersectsRange(multiLineSel, imgStart, imgEnd)).toBe(false);

    // Dragging inside link URL keeps link open, while dragging only over visible label does NOT explode it
    const linkStart = doc.indexOf('[docs]');
    const linkEnd = doc.indexOf(')', linkStart) + 1;
    const labelStart = linkStart + 1;
    const labelEnd = labelStart + 4;
    const linkUrlStart = doc.indexOf('https://example.com');
    const dragLinkUrl = EditorState.create({
      doc,
      selection: { anchor: linkUrlStart, head: linkEnd - 1 },
    });
    const dragLinkLabel = EditorState.create({
      doc,
      selection: { anchor: labelStart, head: labelEnd },
    });
    expect(
      caretOrHiddenPartSelectionIntersectsRange(dragLinkUrl, linkStart, linkEnd, labelStart, labelEnd)
    ).toBe(true);
    expect(
      caretOrHiddenPartSelectionIntersectsRange(dragLinkLabel, linkStart, linkEnd, labelStart, labelEnd)
    ).toBe(false);

    // Dragging inside already-open inline math stays active; selecting whole widget stays collapsed
    const mathStart = doc.indexOf('$x^2+y^2$');
    const mathEnd = mathStart + '$x^2+y^2$'.length;
    const dragInnerMath = EditorState.create({
      doc,
      selection: { anchor: mathStart + 1, head: mathEnd - 1 },
    });
    const selectWholeMath = EditorState.create({
      doc,
      selection: { anchor: mathStart, head: mathEnd },
    });
    expect(caretOrInteriorSelectionIntersectsRange(dragInnerMath, mathStart, mathEnd)).toBe(true);
    expect(caretOrInteriorSelectionIntersectsRange(selectWholeMath, mathStart, mathEnd)).toBe(false);
  });

  test('ATX heading allows cursor inside ## marker while list C-a snaps to text start and fold toggle never anchors at line.from', async () => {
    const { getHiddenLinePrefixLength, livePreviewLinePrefixGuard } = await import(
      '../inlinePreview'
    );
    const { createListFoldingExtension, listFoldDecorationsField } = await import(
      '../listFolding'
    );

    // ATX headings reveal ## on cursor, so prefix guard must NOT skip ##
    expect(getHiddenLinePrefixLength('## 二级标题')).toBe(0);
    expect(getHiddenLinePrefixLength('- 列表项')).toBe(2);

    const doc = '## 二级标题\n- 父列表项\n  - 子列表项';
    let state = EditorState.create({
      doc,
      selection: { anchor: doc.indexOf('父列表项') + 2 },
      extensions: [livePreviewLinePrefixGuard, createListFoldingExtension()],
    });

    // Fold toggle widget must anchor at line.to (not line.from) so caret at line start never overlaps it
    const listLine = state.doc.line(2);
    const foldDecos = state.field(listFoldDecorationsField);
    const widgetPositions: number[] = [];
    foldDecos.between(listLine.from, listLine.to, (from) => {
      widgetPositions.push(from);
    });
    expect(widgetPositions).toEqual([listLine.to]);

    // Pressing C-a (move.linestart) from middle of `- 父列表项` snaps to `父` (never line.from, never prev line!)
    state = state.update({
      selection: { anchor: listLine.from },
      userEvent: 'move.linestart',
    }).state;
    expect(state.selection.main.head).toBe(listLine.from + 2);

    // Moving cursor to start of `## 二级标题` stays at 0 (before `## `)
    state = state.update({
      selection: { anchor: 0 },
      userEvent: 'move.linestart',
    }).state;
    expect(state.selection.main.head).toBe(0);
  });

  test('.cm-md-selected never declares box-model properties so text selection causes 0px height or line-wrap shift', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(
      path.resolve(process.cwd(), 'src/styles/editor-base.css'),
      'utf8'
    );
    const match = /\.cm-editor\s+\.cm-md-selected\s*\{([^}]*)\}/.exec(css);
    expect(match !== null).toBe(true);
    const block = match![1];
    expect(/\b(padding|margin|border-width|border:|line-height|font-size)\b/i.test(block)).toBe(false);

    // Inline math inside underline / strikethrough / unknown-concept marks gets continuous line decorations
    expect(css).toContain('.cm-md-underline .cm-md-math-inline::after');
    expect(css).toContain('.cm-md-strike .cm-md-math-inline::before');
    expect(css).toContain('.cm-md-unknown-anchor .cm-md-math-inline::after');
  });

  test('Chinese 2-character paragraph indent collapses stray leading spaces and uses exact 2ic / 2em visual typography', async () => {
    const { getParagraphCollapsedLeadingSpaceLength } = await import('../inlinePreview');
    const fs = await import('node:fs');
    const path = await import('node:path');

    // Habitual leading ASCII spaces (`  选 GraphSAGE...`) or fullwidth spaces (`　　选...`) collapse cleanly
    expect(getParagraphCollapsedLeadingSpaceLength('  选 GraphSAGE 是因为', false)).toBe(2);
    expect(getParagraphCollapsedLeadingSpaceLength('\u3000\u3000选 GraphSAGE 是因为', false)).toBe(2);
    expect(getParagraphCollapsedLeadingSpaceLength(' 选 GraphSAGE', true)).toBe(1);
    expect(getParagraphCollapsedLeadingSpaceLength('选 GraphSAGE', true)).toBe(0);

    // Structural Markdown syntax lines are NEVER collapsed
    expect(getParagraphCollapsedLeadingSpaceLength('  - 列表项', true)).toBe(0);
    expect(getParagraphCollapsedLeadingSpaceLength('  1. 有序列表', true)).toBe(0);
    expect(getParagraphCollapsedLeadingSpaceLength('  > 引用', true)).toBe(0);
    expect(getParagraphCollapsedLeadingSpaceLength('  ## 标题', true)).toBe(0);
    expect(getParagraphCollapsedLeadingSpaceLength('  ![alt](https://example.com/a.png)', true)).toBe(0);

    const css = fs.readFileSync(
      path.resolve(process.cwd(), 'src/styles/editor-base.css'),
      'utf8'
    );
    expect(css).toContain('.cm-line.cm-md-paragraph.cm-md-paragraph-indented');
    expect(css).toContain('text-indent: 2ic;');
  });
});
