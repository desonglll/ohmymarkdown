import { describe, expect, it } from 'bun:test';
import { resolveCodeLanguage } from '../languages';
import { CodeCellRegistry } from '../registry';
import { serializeFencedCodeBlock } from '../VsCodeBlockWidget';
import { estimateCodeCellHeight } from '../monacoAdapter';
import type { CodeCellContext } from '../types';

describe('VS Code Code Cell architecture (languages, serializer, auto-height, extensible registry)', () => {
  it('maps Markdown fence aliases to canonical VS Code Monaco language specs & file extensions', () => {
    const sh = resolveCodeLanguage('bash');
    expect(sh.id).toBe('shell');
    expect(sh.monacoLang).toBe('shell');
    expect(sh.extension).toBe('sh');

    const py = resolveCodeLanguage('py');
    expect(py.id).toBe('python');
    expect(py.monacoLang).toBe('python');
    expect(py.extension).toBe('py');

    const ts = resolveCodeLanguage('tsx');
    expect(ts.id).toBe('typescript');
    expect(ts.monacoLang).toBe('typescript');

    const plain = resolveCodeLanguage('');
    expect(plain.id).toBe('plaintext');
    expect(plain.monacoLang).toBe('plaintext');
  });

  it('serializes fenced code blocks safely and widens fences when content includes backticks', () => {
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

  it('computes natural full height (zero scroll trap) and honors optional collapse cap', () => {
    const lines44 = Array.from({ length: 44 }, (_, i) => `line ${i + 1}`).join('\n');
    const fullHeight = estimateCodeCellHeight(lines44, null);
    expect(fullHeight).toBe(44 * 22 + 24);

    const collapsedHeight = estimateCodeCellHeight(lines44, 280);
    expect(collapsedHeight).toBe(280);
  });

  it('supports pluggable language runner registration, priority resolution & toolbar plugins', () => {
    const registry = new CodeCellRegistry();
    let notifications = 0;
    const unsub = registry.subscribe(() => {
      notifications += 1;
    });

    expect(registry.getRunnerForLanguage('python')).toBeNull();

    const removeLow = registry.registerRunner({
      id: 'py-local',
      label: 'Pyodide',
      languages: ['python'],
      priority: 10,
      execute: async () => ({ status: 'success', outputs: [], durationMs: 5 }),
    });

    const removeHigh = registry.registerRunner({
      id: 'py-remote',
      label: 'Remote Python Kernel',
      languages: ['python'],
      priority: 50,
      execute: async () => ({ status: 'success', outputs: [], durationMs: 12 }),
    });

    // Resolves by alias (`py` -> `python`) and chooses highest priority
    expect(registry.getRunnerForLanguage('py')?.id).toBe('py-remote');
    expect(notifications).toBe(2);

    removeHigh();
    expect(registry.getRunnerForLanguage('python')?.id).toBe('py-local');

    removeLow();
    expect(registry.getRunnerForLanguage('python')).toBeNull();

    // Plugin toolbar actions with language-scoped visibility
    const removePlugin = registry.registerPlugin({
      id: 'format-plugin',
      name: 'Formatter',
      toolbarActions: [
        {
          id: 'fmt-py',
          label: 'Format',
          isVisible: (ctx) => ctx.language === 'python',
          onClick: () => {},
        },
      ],
    });

    const mockCtx: CodeCellContext = {
      cellId: 'c1',
      language: 'python',
      getCode: () => 'x=1',
      setCode: () => {},
      setLanguage: () => {},
      getExecutionStatus: () => 'idle',
      run: async () => {},
      cancelRun: () => {},
      clearOutputs: () => {},
    };

    expect(registry.getToolbarActions(mockCtx).length).toBe(1);
    expect(registry.getToolbarActions({ ...mockCtx, language: 'shell' }).length).toBe(0);

    removePlugin();
    unsub();
  });
});
