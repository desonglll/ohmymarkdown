import { describe, expect, it } from 'bun:test';
import { resolveCodeLanguage } from '../languages';
import { serializeFencedCodeBlock } from '../VsCodeBlockWidget';
import { highlightCodeWithVsCode } from '../shikiHighlighter';

describe('VS Code CodeBlock module (languages, serializer, Shiki TextMate)', () => {
  it('maps common Markdown fence aliases to canonical VS Code Shiki & Monaco IDs', () => {
    const sh = resolveCodeLanguage('sh');
    expect(sh.id).toBe('shell');
    expect(sh.shikiLang).toBe('shellscript');
    expect(sh.monacoLang).toBe('shell');

    const bash = resolveCodeLanguage('bash');
    expect(bash.id).toBe('shell');
    expect(bash.shikiLang).toBe('shellscript');

    const py = resolveCodeLanguage('py');
    expect(py.id).toBe('python');
    expect(py.monacoLang).toBe('python');

    const ts = resolveCodeLanguage('ts');
    expect(ts.id).toBe('typescript');
    expect(ts.monacoLang).toBe('typescript');

    const plain = resolveCodeLanguage('');
    expect(plain.id).toBe('plaintext');
    expect(plain.shikiLang).toBe('text');
    expect(plain.monacoLang).toBe('plaintext');
  });

  it('serializes fenced code blocks safely and widens fence if body contains backticks', () => {
    const basic = serializeFencedCodeBlock(
      { fenceChar: '`', fenceLen: 3, indentSpaces: 0, language: 'shell' },
      'python3 -m venv .venv\nsource .venv/bin/activate'
    );
    expect(basic).toBe('```shell\npython3 -m venv .venv\nsource .venv/bin/activate\n```');

    const nestedFence = serializeFencedCodeBlock(
      { fenceChar: '`', fenceLen: 3, indentSpaces: 0, language: 'markdown' },
      'Example:\n```ts\nconst x = 1;\n```'
    );
    expect(nestedFence.startsWith('````markdown\n')).toBe(true);
    expect(nestedFence.endsWith('\n````')).toBe(true);

    const indented = serializeFencedCodeBlock(
      { fenceChar: '`', fenceLen: 3, indentSpaces: 2, language: 'python' },
      'print("hi")\nprint("ok")',
      'py'
    );
    expect(indented).toBe('  ```py\n  print("hi")\n  print("ok")\n  ```');
  });

  it('highlights shell & python snippets via VS Code TextMate engine (Shiki)', async () => {
    const html = await highlightCodeWithVsCode(
      'python3 -m venv .venv\nsource .venv/bin/activate',
      'shell',
      'light'
    );
    expect(html).toContain('cm-vs-line');
    expect(html).toContain('python3');
    expect(html).toContain('source');
    expect(html).toContain('color:');
  });
});
