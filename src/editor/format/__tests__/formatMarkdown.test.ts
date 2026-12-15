import { describe, expect, test } from 'bun:test';
import { ChangeSet, EditorSelection, EditorState } from '@codemirror/state';
import {
  applyCjkSpacing,
  computeMinimalTextChanges,
  formatMarkdown,
  formatMarkdownWithPrettier,
  formatMarkdownWithPrettierAndCursor,
  getDisplayWidth,
} from '../index';
import { executeEditorAction, type CommandTarget } from '../../keymaps/markdownCommands';
import {
  getOrderedListRunInfo,
  setOrderedListStartNumber,
} from '../../keymaps/listEngine';
import {
  DICTIONARIES,
  LOCALE_OPTIONS,
  resolveLocaleFromLanguage,
  t,
  translate,
  useI18nStore,
  type Locale,
  type TranslationKey,
} from '../../../i18n';

describe('formatMarkdown — headings & spacing', () => {
  test('normalizes ATX heading spacing, strips redundant trailing #, and ensures surrounding blank lines', () => {
    const input = [
      '##Heading One   ',
      'Some paragraph right after.',
      '###   Heading Two   ###  ',
      'Another paragraph.',
      '#### C# and Issue #42',
    ].join('\n');

    const expected = [
      '## Heading One',
      '',
      'Some paragraph right after.',
      '',
      '### Heading Two',
      '',
      'Another paragraph.',
      '',
      '#### C# and Issue #42',
      '',
    ].join('\n');

    expect(formatMarkdown(input)).toBe(expected);
  });

  test('does not insert blank line at start of doc or immediately after frontmatter', () => {
    const input = [
      '---',
      'title: TypoMark',
      'tags: [markdown, editor]',
      '---',
      '#First Heading',
      'Body text.',
    ].join('\n');

    const expected = [
      '---',
      'title: TypoMark',
      'tags: [markdown, editor]',
      '---',
      '# First Heading',
      '',
      'Body text.',
      '',
    ].join('\n');

    expect(formatMarkdown(input)).toBe(expected);
    expect(formatMarkdown(expected)).toBe(expected);
  });

  test('preserves Setext headings without converting underline to thematic break', () => {
    const input = ['Setext Title', '---', 'Paragraph below.'].join('\n');
    const expected = ['Setext Title', '---', '', 'Paragraph below.', ''].join('\n');
    expect(formatMarkdown(input)).toBe(expected);
    expect(formatMarkdown(expected)).toBe(expected);
  });
});

describe('formatMarkdown — CJK-aware GFM table alignment', () => {
  test('computes CJK display width accurately (CJK = 2, ASCII = 1)', () => {
    expect(getDisplayWidth('abc')).toBe(3);
    expect(getDisplayWidth('中文')).toBe(4);
    expect(getDisplayWidth('中a文1')).toBe(6);
    expect(getDisplayWidth('日本語')).toBe(6);
    expect(getDisplayWidth('한국어')).toBe(6);
  });

  test('aligns CJK and ASCII columns cleanly while preserving column alignments and escaped/code pipes', () => {
    const input = [
      'Intro paragraph.',
      '|名称|Score|备注|代码|',
      '|:---|:---:|---:|---|',
      '|张三|100|优秀|`a|b`|',
      '|Alice|95|Good|foo\\|bar|',
      'Outro paragraph.',
    ].join('\n');

    const formatted = formatMarkdown(input);
    const lines = formatted.trimEnd().split('\n');

    // Blank lines around table
    expect(lines[0]).toBe('Intro paragraph.');
    expect(lines[1]).toBe('');
    expect(lines[lines.length - 2]).toBe('');
    expect(lines[lines.length - 1]).toBe('Outro paragraph.');

    // Extract table lines
    const tableLines = lines.slice(2, -2);
    expect(tableLines.length).toBe(4);

    // Delimiter preserves left, center, right, and default alignments
    expect(tableLines[1]).toContain(':----');
    expect(tableLines[1]).toContain(':---:');
    expect(tableLines[1]).toContain('---:');

    // Every table line MUST have identical monospace display width so pipes align vertically
    const widths = tableLines.map((l) => getDisplayWidth(l));
    expect(new Set(widths).size).toBe(1);

    // Pipes inside inline code and escaped pipes preserved
    expect(tableLines[2]).toContain('`a|b`');
    expect(tableLines[3]).toContain('foo\\|bar');
  });

  test('respects alignTables: false option', () => {
    const input = '|A|B|\n|---|---|\n|1|2|\n';
    expect(formatMarkdown(input, { alignTables: false })).toBe(input);
  });
});

describe('formatMarkdown — lists, task lists, blockquotes & thematic breaks', () => {
  test('normalizes unordered markers, task checkboxes, and renumbers ordered lists per indent level', () => {
    const input = [
      '* First bullet',
      '+ Second bullet',
      '  * [X] Completed nested task',
      '  + [ ] Pending nested task',
      '',
      '4. Step one',
      '9. Step two',
      '   7) Sub-step A',
      '   12) Sub-step B',
      '20. Step three',
      '   3. Fresh sub-step',
      '',
      'Break paragraph.',
      '',
      '8. New list starts at one',
      '15. Second item',
    ].join('\n');

    const expected = [
      '- First bullet',
      '- Second bullet',
      '  - [x] Completed nested task',
      '  - [ ] Pending nested task',
      '',
      '1. Step one',
      '2. Step two',
      '   1. Sub-step A',
      '   2. Sub-step B',
      '3. Step three',
      '   1. Fresh sub-step',
      '',
      'Break paragraph.',
      '',
      '1. New list starts at one',
      '2. Second item',
      '',
    ].join('\n');

    expect(formatMarkdown(input)).toBe(expected);
  });

  test('respects normalizeBullets: false and renumberOrderedLists: false', () => {
    const input = ['* Keep star', '+ Keep plus', '', '5. Keep five', '9) Keep nine'].join('\n');
    const result = formatMarkdown(input, {
      normalizeBullets: false,
      renumberOrderedLists: false,
    });
    expect(result).toBe(input + '\n');
  });

  test('normalizes blockquotes and preserves callouts', () => {
    const input = [
      '>[!NOTE]',
      '>hello world',
      '>   spaced text',
      '>',
      '>>nested quote',
      '> [!TIP] Pro Tip',
    ].join('\n');

    const expected = [
      '> [!NOTE]',
      '> hello world',
      '> spaced text',
      '>',
      '> > nested quote',
      '> [!TIP] Pro Tip',
      '',
    ].join('\n');

    expect(formatMarkdown(input)).toBe(expected);
  });

  test('normalizes thematic breaks to --- with surrounding blank lines', () => {
    const input = ['Above', '* * *', 'Middle', '_____', 'Below', '', '-----', 'End'].join('\n');
    const expected = [
      'Above',
      '',
      '---',
      '',
      'Middle',
      '',
      '---',
      '',
      'Below',
      '',
      '---',
      '',
      'End',
      '',
    ].join('\n');
    expect(formatMarkdown(input)).toBe(expected);
  });

  test('collapses excessive blank lines and trims trailing spaces while preserving 2-space hard line breaks', () => {
    const input = [
      '',
      '',
      'Line one  ',
      'Line two   ',
      '',
      '',
      '',
      '',
      'Single space trimmed ',
      'Next line',
      '',
      '',
    ].join('\n');

    const expected = [
      'Line one  ',
      'Line two',
      '',
      'Single space trimmed',
      'Next line',
      '',
    ].join('\n');

    expect(formatMarkdown(input)).toBe(expected);
  });
});

describe('formatMarkdown — strict verbatim preservation', () => {
  test('preserves frontmatter, nested/longer fenced code blocks, display math, HTML blocks, [TOC], footnotes, and link refs untouched', () => {
    const input = [
      '---',
      'title:   Unmodified   YAML   ',
      'note: 中文English不加空格',
      '---',
      '',
      '[TOC]',
      '',
      '````markdown',
      '##NotAHeadingInsideOuterFence',
      '```ts',
      'const s = "中文Test123";   ',
      '',
      '',
      '',
      '```',
      '````',
      '',
      '~~~python',
      '#   Not a markdown heading',
      'x = 1   ',
      '~~~',
      '',
      '$$',
      '\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}',
      '',
      '',
      '$$',
      '',
      '$$ E = mc^2 $$',
      '',
      '<details>',
      '  <summary>展开中文Summary123</summary>',
      '  <div>* * * 不被格式化</div>',
      '</details>',
      '',
      '<table>',
      '  <tr><td>中文123</td></tr>',
      '</table>',
      '',
      '<pre>',
      '##   Not formatted   ',
      '</pre>',
      '',
      '<script>',
      'const a = "中文123";',
      '</script>',
      '',
      '<style>',
      '.cls { color: red; }',
      '</style>',
      '',
      '<figure>',
      '  <figcaption>图1Caption</figcaption>',
      '</figure>',
      '',
      '[^note1]: 这是脚注123不被修改  ',
      '    续行内容Test456',
      '',
      '[ref-id]: https://example.com/中文123 "Title"',
      '',
    ].join('\n');

    // Even with cjkSpacing: true, every protected block above must remain 100% verbatim!
    expect(formatMarkdown(input, { cjkSpacing: true })).toBe(input);
  });
});

describe('applyCjkSpacing — "盘古之白"', () => {
  test('inserts spaces between CJK (Chinese/Japanese/Korean) and Latin/digits', () => {
    expect(applyCjkSpacing('欢迎使用TypoMark编辑器2026版')).toBe(
      '欢迎使用 TypoMark 编辑器 2026 版'
    );
    expect(applyCjkSpacing('日本語123テストABC')).toBe('日本語 123 テスト ABC');
    expect(applyCjkSpacing('한국어Test123테스트')).toBe('한국어 Test123 테스트');
    // Already spaced text stays unchanged
    expect(applyCjkSpacing('已经 有空格 的 TypeScript 代码')).toBe(
      '已经 有空格 的 TypeScript 代码'
    );
  });

  test('strictly skips inline code, inline math, URLs, autolinks, HTML tags, emoji shortcodes, and footnote refs', () => {
    expect(applyCjkSpacing('运行`npm123测试`命令和``双反引号abc中文``吧')).toBe(
      '运行`npm123测试`命令和``双反引号abc中文``吧'
    );

    expect(applyCjkSpacing('公式$x_1=中文a$与$$y=2中文$$都很美')).toBe(
      '公式$x_1=中文a$与$$y=2中文$$都很美'
    );

    expect(
      applyCjkSpacing('查看[React文档](https://example.com/中文123_(v2))和![图1](img/图1a.png)')
    ).toBe('查看[React 文档](https://example.com/中文123_(v2))和![图 1](img/图1a.png)');

    expect(applyCjkSpacing('访问<https://example.com/测试1>或https://example.com/路径2a')).toBe(
      '访问<https://example.com/测试1>或https://example.com/路径2a'
    );

    expect(applyCjkSpacing('标签<span class="中文a1" data-v="2">测试2</span>结束')).toBe(
      '标签<span class="中文a1" data-v="2">测试 2</span>结束'
    );

    expect(applyCjkSpacing('表情:rocket:和:+1:测试123[^note1]')).toBe(
      '表情:rocket:和:+1:测试 123[^note1]'
    );

    expect(applyCjkSpacing('引用[中文1][ref中文2]链接')).toBe(
      '引用[中文 1][ref中文2]链接'
    );
  });
});

describe('formatMarkdown — idempotency', () => {
  test('formatMarkdown(formatMarkdown(doc)) === formatMarkdown(doc) with and without cjkSpacing', () => {
    const complexDoc = [
      '---',
      'title: Complex Test',
      'author: TypoMark',
      '---',
      '##开始使用TypoMark2026   ###',
      '这是一段包含TypeScript和`inline中文1`与$a+b=1$以及[文档v2](https://example.com/路径1)的段落  ',
      '强制换行的第二行。   ',
      '',
      '',
      '',
      '* 项目A',
      '+ 项目B',
      '  * [X] 任务1完成',
      '  * [ ] 任务2待办',
      '',
      '5. 第一步',
      '9. 第二步',
      '   3. 子步骤1',
      '   8. 子步骤2',
      '12. 第三步',
      '',
      '|功能名称|状态|说明|',
      '|:---|:---:|---:|',
      '|实时预览|Done|支持CJK排版|',
      '|Emacs模式|Beta|M-x命令面板|',
      '>[!TIP] 小技巧',
      '>使用Cmd+Shift+F快速格式化文档',
      '* * *',
      '```ts',
      'const msg = "保留原样123";   ',
      '',
      '',
      '```',
      '$$',
      'a^2 + b^2 = c^2',
      '$$',
      '<details><summary>折叠123</summary></details>',
      '[TOC]',
      '[^1]: 脚注内容123',
      '[home]: https://md.sd-machine.online/中文1',
    ].join('\n');

    const pass1Default = formatMarkdown(complexDoc);
    const pass2Default = formatMarkdown(pass1Default);
    expect(pass2Default).toBe(pass1Default);

    const pass1Cjk = formatMarkdown(complexDoc, { cjkSpacing: true });
    const pass2Cjk = formatMarkdown(pass1Cjk, { cjkSpacing: true });
    expect(pass2Cjk).toBe(pass1Cjk);

    // Verify CJK spacing actually applied to prose, heading, blockquote, and table
    expect(pass1Cjk).toContain('## 开始使用 TypoMark2026');
    expect(pass1Cjk).toContain('这是一段包含 TypeScript 和`inline中文1`');
    expect(pass1Cjk).toContain('> 使用 Cmd+Shift+F 快速格式化文档');
    expect(pass1Cjk).toContain('支持 CJK 排版');
    // And preserved protected blocks untouched
    expect(pass1Cjk).toContain('const msg = "保留原样123";   ');
    expect(pass1Cjk).toContain('[^1]: 脚注内容123');
    expect(pass1Cjk).toContain('[home]: https://md.sd-machine.online/中文1');
  });

  test('returns empty string for empty or whitespace-only input', () => {
    expect(formatMarkdown('')).toBe('');
    expect(formatMarkdown('   \n\n\t  ')).toBe('');
  });
});

describe('i18n — dictionary parity, interpolation & reactive store', () => {
  const locales: Locale[] = ['en', 'zh-CN', 'ja'];

  test('en, zh-CN, and ja dictionaries have 100% identical key coverage and non-empty values', () => {
    const enKeys = Object.keys(DICTIONARIES.en).sort();
    expect(enKeys.length).toBeGreaterThan(150);

    for (const locale of locales) {
      const dict = DICTIONARIES[locale];
      const keys = Object.keys(dict).sort();
      expect(keys).toEqual(enKeys);

      for (const key of enKeys) {
        const value = dict[key as TranslationKey];
        expect(typeof value).toBe('string');
        expect(value.trim().length).toBeGreaterThan(0);
      }
    }
  });

  test('all placeholder variables ({{var}}) match across en, zh-CN, and ja', () => {
    const extractVars = (str: string): string[] =>
      [...str.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();

    for (const key of Object.keys(DICTIONARIES.en) as TranslationKey[]) {
      const expectedVars = extractVars(DICTIONARIES.en[key]);
      for (const locale of locales) {
        expect(extractVars(DICTIONARIES[locale][key])).toEqual(expectedVars);
      }
    }
  });

  test('LOCALE_OPTIONS exposes all three supported locales', () => {
    const codes = LOCALE_OPTIONS.map((o) => o.code).sort();
    expect(codes).toEqual(['en', 'ja', 'zh-CN']);
  });

  test('resolves navigator language codes accurately', () => {
    expect(resolveLocaleFromLanguage('zh-CN')).toBe('zh-CN');
    expect(resolveLocaleFromLanguage('zh-TW')).toBe('zh-CN');
    expect(resolveLocaleFromLanguage('zh')).toBe('zh-CN');
    expect(resolveLocaleFromLanguage('ja-JP')).toBe('ja');
    expect(resolveLocaleFromLanguage('ja')).toBe('ja');
    expect(resolveLocaleFromLanguage('en-US')).toBe('en');
    expect(resolveLocaleFromLanguage('fr-FR')).toBe('en');
    expect(resolveLocaleFromLanguage(undefined)).toBe('en');
  });

  test('interpolates {{var}} placeholders and switches store locale reactively', () => {
    expect(translate('en', 'status.words', { count: 42 })).toBe('42 words');
    expect(translate('zh-CN', 'status.words', { count: 42 })).toBe('42 词');
    expect(translate('ja', 'status.words', { count: 42 })).toBe('42 語');

    expect(translate('en', 'echo.switchedTo', { name: 'Night' })).toBe(
      'Switched to Night'
    );
    expect(translate('zh-CN', 'echo.switchedTo', { name: 'Night' })).toBe(
      '已切换至 Night'
    );
    expect(translate('ja', 'echo.switchedTo', { name: 'Night' })).toBe(
      'Night に切り替えました'
    );

    // Test Zustand store switching + standalone t()
    useI18nStore.getState().setLocale('zh-CN');
    expect(useI18nStore.getState().locale).toBe('zh-CN');
    expect(t('menu.formatDocument')).toBe('格式化文档');
    expect(t('status.words', { count: 128 })).toBe('128 词');

    useI18nStore.getState().setLocale('ja');
    expect(useI18nStore.getState().locale).toBe('ja');
    expect(t('menu.formatDocument')).toBe('ドキュメントを整形');

    useI18nStore.getState().setLocale('en');
    expect(useI18nStore.getState().locale).toBe('en');
    expect(t('menu.formatDocument')).toBe('Format Document');
  });
});

describe('formatMarkdownWithPrettier — official Prettier engine', () => {
  test('formats headings, GFM tables, lists, and embedded TypeScript/JSON code blocks via Prettier', async () => {
    const input = [
      '##   VLLM 推理',
      '*   PagedAttention',
      '+  Continuous Batching',
      '',
      '|名称|Score|',
      '|:---|---:|',
      '|张三|100|',
      '',
      '```ts',
      'const   x:number=42;function add(a:number,b:number){return a+b}',
      '```',
    ].join('\n');

    const formatted = await formatMarkdownWithPrettier(input);

    expect(formatted).toContain('## VLLM 推理');
    expect(formatted).toContain('| 名称');
    expect(formatted).toContain('const x: number = 42;');
    expect(formatted).toContain('function add(a: number, b: number) {');
    // Idempotent
    expect(await formatMarkdownWithPrettier(formatted)).toBe(formatted);
  });

  test('applies safe CJK-Latin spacing with Prettier while preserving code/math/frontmatter', async () => {
    const input = [
      '---',
      'title: 中文2026测试',
      '---',
      '',
      '使用vLLM加速LLM推理，公式$E=mc^2$和代码`foo中文123`不受影响。',
      '',
      '```js',
      'const msg="中文2026不变"',
      '```',
    ].join('\n');

    const formatted = await formatMarkdownWithPrettier(input, { cjkSpacing: true });

    expect(formatted).toContain('title: 中文2026测试');
    expect(formatted).toContain('使用 vLLM 加速 LLM 推理');
    expect(formatted).toContain('$E=mc^2$');
    expect(formatted).toContain('`foo中文123`');
    expect(formatted).toContain('const msg = "中文2026不变";');
  });

  test('returns empty string for empty or whitespace-only input', async () => {
    expect(await formatMarkdownWithPrettier('')).toBe('');
    expect(await formatMarkdownWithPrettier('   \n\t  ')).toBe('');
  });

  test('protects blockquoted code fences, backticks in fence info strings, and nested HTML blocks during CJK spacing', async () => {
    const input = [
      '> ```js',
      '> const msg = "中文2026不变";',
      '> ```',
      '>',
      '> 外部引用中文2026会加空格',
      '',
      '```inline中文123```测试2026',
      '',
      '<div>',
      '  <div>内层中文123不变</div>',
      '  外层中文456也不变',
      '</div>',
      '',
      '普通段落中文789会加空格',
    ].join('\n');

    const formatted = await formatMarkdownWithPrettier(input, { cjkSpacing: true });

    // Blockquoted code block stays verbatim
    expect(formatted).toContain('const msg = "中文2026不变";');
    // Text after blockquoted code block gets CJK spacing
    expect(formatted).toContain('外部引用中文 2026 会加空格');
    // Inline triple-backtick span (not a fence because info string contains backticks) stays protected while surrounding prose gets spaced
    expect(formatted).toContain('inline中文123');
    expect(formatted).toContain('测试 2026');
    // Nested HTML block stays verbatim until outer </div> closes
    expect(formatted).toContain('内层中文123不变');
    expect(formatted).toContain('外层中文456也不变');
    // Prose after outer </div> gets CJK spacing
    expect(formatted).toContain('普通段落中文 789 会加空格');
  });

  test('strips stray leading/trailing spaces, fullwidth spaces, excessive blank lines, and normalizes pasted Unicode bullets', async () => {
    const messy = [
      '---',
      'title: Transformer',
      '---',
      '',
      '',
      '   \u3000\u3000Q、K、V分别是Query的缩写   ',
      '  假设你打开B站想学做菜：  ',
      '',
      '   ',
      '',
      '1. Q（Query）= 关键词   ',
      '  · 比如你输入：“红烧肉”。  ',
      '  • 另一条\u200B   ',
      '3. K（Key）= 标签  ',
      '  · 视频A   ',
      '',
      '',
      '   整个匹配过程怎么算？   ',
      '  · 第一步   ',
      '',
      '',
    ].join('\n');

    const formatted = await formatMarkdownWithPrettier(messy, { cjkSpacing: true });

    // No stray trailing spaces on any line!
    for (const line of formatted.split('\n')) {
      expect(/[ \t\u3000]$/.test(line)).toBe(false);
    }
    // No 3+ consecutive newlines (excessive blank lines collapsed)
    expect(/\n{3,}/.test(formatted)).toBe(false);
    // No invisible zero-width spaces or stray fullwidth leading spaces
    expect(formatted.includes('\u200B')).toBe(false);
    expect(formatted.includes('\u3000')).toBe(false);
    // Pasted Unicode bullets normalized to clean nested Markdown `- `
    expect(formatted).toContain('   - 比如你输入：“红烧肉”。');
    expect(formatted).toContain('   - 另一条');
    expect(formatted).toContain('2. K（Key）= 标签');
    expect(formatted).toContain('   - 视频 A');
    // Stray leading spaces stripped from prose lines
    expect(formatted).toContain('\nQ、K、V 分别是 Query 的缩写\n');
    expect(formatted).toContain('\n整个匹配过程怎么算？\n');
    // Strictly idempotent
    expect(await formatMarkdownWithPrettier(formatted, { cjkSpacing: true })).toBe(formatted);
  });

  test('formatMarkdownWithPrettierAndCursor preserves exact character cursor position across deleted blank lines & renumbering (VSCode-grade)', async () => {
    const doc = [
      '---',
      'title: Attention Notes',
      '---',
      '',
      '',
      '',
      '   多余空格开头的段落   ',
      '',
      '',
      '1. Q (Query)   ',
      '  · 第一条子项   ',
      '3. K (Key) = 每个视频贴在封面上的标签   ',
      '  · 视频A的标签   ',
      '',
      '',
      '',
      '   整个匹配过程怎么算？   ',
      '',
      '<!-- typomark:notes [{"id":"n1"}] -->',
    ].join('\n');

    // Cursor right in the middle of "每个视频" (`每个|视频`)
    const needle = '每个视频';
    const oldCursor = doc.indexOf(needle) + 2;
    const res = await formatMarkdownWithPrettierAndCursor(doc, oldCursor, {
      cjkSpacing: true,
    });

    expect(res.formatted.slice(res.cursorOffset - 2, res.cursorOffset + 2)).toBe('每个视频');

    // Cursor inside the bottom paragraph after multiple collapsed blank lines (`匹配|过程`)
    const bottomCursor = doc.indexOf('匹配过程') + 2;
    const bottomRes = await formatMarkdownWithPrettierAndCursor(doc, bottomCursor, {
      cjkSpacing: false,
    });
    expect(
      bottomRes.formatted.slice(bottomRes.cursorOffset - 2, bottomRes.cursorOffset + 2)
    ).toBe('匹配过程');

    // Cursor on a redundant blank line stays right around that blank line (never jumps to 0)
    const blankCursor = doc.indexOf('\n\n\n   整个匹配') + 2;
    const blankRes = await formatMarkdownWithPrettierAndCursor(doc, blankCursor);
    expect(blankRes.cursorOffset).toBeGreaterThan(bottomRes.formatted.indexOf('视频A'));
    expect(
      blankRes.cursorOffset <= bottomRes.formatted.indexOf('整个匹配过程怎么算？')
    ).toBe(true);
  });

  test('computeMinimalTextChanges produces minimal VSCode-style hunks and transforms oldText -> newText identically', () => {
    const oldText = [
      '# Stable Header',
      '',
      'Untouched intro paragraph.',
      '',
      '1. First item   ',
      '3. Second item',
      '',
      'Untouched footer paragraph.',
      '',
    ].join('\n');

    const newText = [
      '# Stable Header',
      '',
      'Untouched intro paragraph.',
      '',
      '1. First item',
      '2. Second item',
      '',
      'Untouched footer paragraph.',
      '',
    ].join('\n');

    const hunks = computeMinimalTextChanges(oldText, newText);
    // Should NOT replace the whole document; untouched header and footer remain outside all hunks
    expect(hunks.length).toBeGreaterThan(0);
    expect(hunks[0].from).toBeGreaterThan(oldText.indexOf('First item'));
    expect(hunks[hunks.length - 1].to < oldText.indexOf('Untouched footer')).toBe(true);

    // Applying hunks via CodeMirror ChangeSet yields exact newText
    const cs = ChangeSet.of(hunks, oldText.length);
    expect(cs.apply(EditorState.create({ doc: oldText }).doc).toString()).toBe(newText);
  });

  test('executeEditorAction(format.document) keeps cursor on the exact word in CodeMirror after removing many blank lines above', async () => {
    const doc = [
      '# Heading',
      '',
      '',
      '',
      '',
      'Paragraph one   ',
      '',
      '',
      '',
      'Target paragraph: keep cursor right here!',
      '',
    ].join('\n');

    const targetOffset = doc.indexOf('cursor') + 3; // cur|sor
    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(targetOffset),
    });

    const dispatchedChanges: unknown[] = [];
    const target: CommandTarget = {
      get state() {
        return state;
      },
      dispatch(spec) {
        if (spec && typeof spec === 'object' && 'changes' in spec && spec.changes) {
          dispatchedChanges.push(spec.changes);
        }
        state = state.update(spec as Parameters<EditorState['update']>[0]).state;
      },
    };

    const handled = executeEditorAction(target, 'format.document');
    expect(handled).toBe(true);

    // Wait for async Prettier formatting promise to resolve
    for (let i = 0; i < 40 && dispatchedChanges.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }

    expect(dispatchedChanges.length).toBe(1);
    const nextDoc = state.doc.toString();
    const nextHead = state.selection.main.head;
    expect(nextDoc !== doc).toBe(true);
    expect(nextHead).toBeGreaterThan(0);
    expect(nextDoc.slice(nextHead - 3, nextHead + 3)).toBe('cursor');
  });

  test('dedents orphan indented lists flush-left while preserving relative child nesting, and supports resetOrderedLists toggle', async () => {
    const doc = [
      '1. Q (Query) = 关键词',
      '   - 子项 Q',
      '2. K (Key) = 标签',
      '3. V (Value) = 内容',
      '',
      '**整个匹配过程怎么算？（Attention 三步曲）**',
      '',
      '   - 第一步（算相关性）',
      '     - 子说明（应保持为二级缩进）',
      '   - 第二步（算注意力权重）',
      '',
      '4. **MHA — Multi-Head Attention**',
      '   - 全称直译：多头注意力机制',
      '5. **MQA — Multi-Query Attention**',
      '   - 全称直译：多查询注意力机制',
      '',
    ].join('\n');

    // Default (resetOrderedLists: false):
    // - Orphan indented list under paragraph becomes flush-left `- 第一步` with nested `  - 子说明`
    // - Split ordered list preserves explicit start `4.` / `5.`
    const defaultFormatted = await formatMarkdownWithPrettier(doc, {
      resetOrderedLists: false,
    });
    expect(defaultFormatted).toContain('\n- 第一步（算相关性）\n  - 子说明（应保持为二级缩进）\n- 第二步（算注意力权重）\n');
    expect(defaultFormatted).toContain('\n4. **MHA — Multi-Head Attention**\n');
    expect(defaultFormatted).toContain('\n5. **MQA — Multi-Query Attention**\n');

    // With resetOrderedLists: true:
    // - Split ordered list after paragraph/bullets resets cleanly to `1.` / `2.`
    const resetFormatted = await formatMarkdownWithPrettier(doc, {
      resetOrderedLists: true,
    });
    expect(resetFormatted).toContain('\n- 第一步（算相关性）\n  - 子说明（应保持为二级缩进）\n- 第二步（算注意力权重）\n');
    expect(resetFormatted).toContain('\n1. **MHA — Multi-Head Attention**\n');
    expect(resetFormatted).toContain('\n2. **MQA — Multi-Query Attention**\n');

    // Loose ordered list with NO intervening non-list paragraph stays contiguous (1. -> 2.) even with resetOrderedLists: true
    const looseDoc = '1. First\n\n2. Second\n\n3. Third\n';
    const looseFormatted = await formatMarkdownWithPrettier(looseDoc, {
      resetOrderedLists: true,
    });
    expect(looseFormatted).toContain('1. First');
    expect(looseFormatted).toContain('2. Second');
    expect(looseFormatted).toContain('3. Third');
  });

  test('getOrderedListRunInfo & setOrderedListStartNumber support Restart at 1, Continue previous list, and custom start', () => {
    const initial = [
      '1. Q',
      '   - sub Q',
      '2. K',
      '3. V',
      '',
      '**整个匹配过程怎么算？**',
      '',
      '- 第一步',
      '',
      '4. MHA',
      '   - multi-head',
      '5. MQA',
      '6. GQA',
    ].join('\n');

    let state = EditorState.create({ doc: initial });
    const target: CommandTarget = {
      get state() {
        return state;
      },
      dispatch(spec) {
        state = state.update(spec as Parameters<EditorState['update']>[0]).state;
      },
    };

    // Inspect line 10 (`4. MHA`)
    const info1 = getOrderedListRunInfo(state.doc, 10);
    expect(info1?.runStartLine).toBe(10);
    expect(info1?.runEndLine).toBe(13);
    expect(info1?.currentStart).toBe(4);
    expect(info1?.itemCount).toBe(3);
    expect(info1?.previousNextNumber).toBe(4);

    // Restart at 1 (from clicking `4. MHA` or right-clicking `5. MQA` on line 12)
    expect(setOrderedListStartNumber(target, 12, 1)).toBe(true);
    expect(state.doc.line(10).text).toBe('1. MHA');
    expect(state.doc.line(12).text).toBe('2. MQA');
    expect(state.doc.line(13).text).toBe('3. GQA');
    // Upper list untouched
    expect(state.doc.line(1).text).toBe('1. Q');
    expect(state.doc.line(4).text).toBe('3. V');

    // Now info reports currentStart = 1, previousNextNumber = 4
    const info2 = getOrderedListRunInfo(state.doc, 10);
    expect(info2?.currentStart).toBe(1);
    expect(info2?.previousNextNumber).toBe(4);

    // Continue previous list (from 4)
    expect(setOrderedListStartNumber(target, 10, info2!.previousNextNumber!)).toBe(true);
    expect(state.doc.line(10).text).toBe('4. MHA');
    expect(state.doc.line(12).text).toBe('5. MQA');
    expect(state.doc.line(13).text).toBe('6. GQA');

    // Custom start number (e.g., 10)
    expect(setOrderedListStartNumber(target, 10, 10)).toBe(true);
    expect(state.doc.line(10).text).toBe('10. MHA');
    expect(state.doc.line(12).text).toBe('11. MQA');
    expect(state.doc.line(13).text).toBe('12. GQA');
  });
});
