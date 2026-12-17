/**
 * Single-boundary adapter for Microsoft's open-source VS Code Editor (`monaco-editor`).
 *
 * Architecture rules:
 * 1. This is the ONLY file in the repository that imports `monaco-editor`.
 *    Upgrading `monaco-editor` in the future only requires touching this file.
 * 2. Loaded strictly on-demand via dynamic `import('monaco-editor')` when the user
 *    clicks a code block to edit — 0 KB added to the initial Markdown editor bundle.
 * 3. Self-hosted Web Worker bundled by Vite (`new URL(..., import.meta.url)`) with
 *    zero external CDN requests.
 */

import { resolveCodeLanguage } from './languages';

export interface MonacoMountOptions {
  value: string;
  language: string;
  isDark: boolean;
  showLineNumbers: boolean;
  wordWrap: boolean;
  initialLineNumber?: number;
  initialColumn?: number;
  fontSize?: number;
  onChange: (nextValue: string) => void;
  onExit: () => void;
}

export interface MonacoCodeEditorHandle {
  getValue: () => string;
  setValue: (nextValue: string) => void;
  setLanguage: (rawLang: string) => void;
  setTheme: (isDark: boolean) => void;
  setLineNumbers: (show: boolean) => void;
  setWordWrap: (wrap: boolean) => void;
  focus: () => void;
  layout: () => void;
  dispose: () => void;
}

type MonacoModule = typeof import('monaco-editor');

const MIN_EDITOR_HEIGHT = 52;
const MAX_EDITOR_HEIGHT = 560;

let monacoLoadPromise: Promise<MonacoModule> | null = null;
let environmentConfigured = false;
let themesRegistered = false;
let cachedWorkerCtor: (new () => Worker) | null = null;

function ensureMonacoEnvironment(): void {
  if (environmentConfigured || typeof self === 'undefined') return;
  environmentConfigured = true;

  const globalSelf = self as unknown as {
    MonacoEnvironment?: {
      getWorker: (workerId: string, label: string) => Worker;
    };
  };

  if (!globalSelf.MonacoEnvironment) {
    globalSelf.MonacoEnvironment = {
      getWorker(_workerId: string, _label: string) {
        if (cachedWorkerCtor) {
          return new cachedWorkerCtor();
        }
        // Fallback no-op worker if somehow invoked before ctor loaded
        return new Worker(
          URL.createObjectURL(new Blob(['self.onmessage = () => {};'], { type: 'text/javascript' }))
        );
      },
    };
  }
}

async function loadMonaco(): Promise<MonacoModule> {
  if (!monacoLoadPromise) {
    monacoLoadPromise = Promise.all([
      import('monaco-editor'),
      import('monaco-editor/editor/editor.worker.js?worker'),
    ])
      .then(([monacoMod, workerMod]) => {
        cachedWorkerCtor = workerMod.default;
        ensureMonacoEnvironment();
        return monacoMod;
      })
      .catch((err) => {
        monacoLoadPromise = null;
        throw err;
      });
  }
  const monaco = await monacoLoadPromise;

  if (!themesRegistered) {
    themesRegistered = true;
    monaco.editor.defineTheme('om-vs-light', {
      base: 'vs',
      inherit: true,
      rules: [
        { token: 'comment', foreground: '6e7781', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'cf222e' },
        { token: 'string', foreground: '0a3069' },
        { token: 'number', foreground: '0550ae' },
        { token: 'type', foreground: '953800' },
        { token: 'function', foreground: '8250df' },
        { token: 'variable', foreground: '24292f' },
      ],
      colors: {
        'editor.background': '#f8f8f6',
        'editor.foreground': '#1f2328',
        'editor.lineHighlightBackground': '#efeee9',
        'editor.selectionBackground': '#b6d4fe99',
        'editor.inactiveSelectionBackground': '#d8e6fb80',
        'editorLineNumber.foreground': '#8c959f',
        'editorLineNumber.activeForeground': '#1f2328',
        'editorCursor.foreground': '#111111',
        'editorGutter.background': '#f8f8f6',
        'editorWidget.background': '#ffffff',
        'editorWidget.border': '#d8d5cc',
      },
    });

    monaco.editor.defineTheme('om-vs-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'comment', foreground: '8b949e', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'ff7b72' },
        { token: 'string', foreground: 'a5d6ff' },
        { token: 'number', foreground: '79c0ff' },
        { token: 'type', foreground: 'ffa657' },
        { token: 'function', foreground: 'd2a8ff' },
        { token: 'variable', foreground: 'e6edf3' },
      ],
      colors: {
        'editor.background': '#1b1d23',
        'editor.foreground': '#e6edf3',
        'editor.lineHighlightBackground': '#252832',
        'editor.selectionBackground': '#388bfd44',
        'editor.inactiveSelectionBackground': '#388bfd28',
        'editorLineNumber.foreground': '#6e7681',
        'editorLineNumber.activeForeground': '#e6edf3',
        'editorCursor.foreground': '#f5f4ef',
        'editorGutter.background': '#1b1d23',
        'editorWidget.background': '#21242c',
        'editorWidget.border': '#353945',
      },
    });
  }

  return monaco;
}

export async function mountMonacoCodeEditor(
  container: HTMLElement,
  options: MonacoMountOptions
): Promise<MonacoCodeEditorHandle> {
  const monaco = await loadMonaco();
  const langSpec = resolveCodeLanguage(options.language);

  const editor = monaco.editor.create(container, {
    value: options.value,
    language: langSpec.monacoLang,
    theme: options.isDark ? 'om-vs-dark' : 'om-vs-light',
    automaticLayout: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    lineNumbers: options.showLineNumbers ? 'on' : 'off',
    lineNumbersMinChars: 3,
    glyphMargin: false,
    folding: true,
    renderLineHighlight: 'line',
    wordWrap: options.wordWrap ? 'on' : 'off',
    tabSize: 2,
    insertSpaces: true,
    fontSize: options.fontSize ?? 13.5,
    lineHeight: 22,
    fontFamily:
      'var(--font-mono, "JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Consolas, monospace)',
    fontLigatures: true,
    padding: { top: 12, bottom: 12 },
    overviewRulerLanes: 0,
    overviewRulerBorder: false,
    hideCursorInOverviewRuler: true,
    bracketPairColorization: { enabled: true },
    autoClosingBrackets: 'always',
    autoClosingQuotes: 'always',
    smoothScrolling: true,
    cursorBlinking: 'smooth',
    cursorSmoothCaretAnimation: 'on',
    scrollbar: {
      vertical: 'auto',
      horizontal: 'auto',
      verticalScrollbarSize: 8,
      horizontalScrollbarSize: 8,
      alwaysConsumeMouseWheel: false,
    },
    fixedOverflowWidgets: true,
  });

  const syncHeight = () => {
    const contentHeight = editor.getContentHeight();
    const clamped = Math.max(
      MIN_EDITOR_HEIGHT,
      Math.min(MAX_EDITOR_HEIGHT, Math.ceil(contentHeight))
    );
    container.style.height = `${clamped}px`;
    editor.layout();
  };

  syncHeight();
  const sizeDisp = editor.onDidContentSizeChange(() => {
    syncHeight();
  });

  let suppressChange = false;
  const changeDisp = editor.onDidChangeModelContent(() => {
    if (suppressChange) return;
    options.onChange(editor.getValue());
  });

  // Cmd/Ctrl + Enter exits Monaco back to crisp VS Code preview seamlessly
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
    options.onExit();
  });

  // Escape exits Monaco only when no suggest/find/parameter widget is open
  const domKeyHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      const hasOpenOverlay = Boolean(
        container.querySelector('.find-widget.visible, .suggest-widget.visible, .parameter-hints-widget.visible')
      );
      if (!hasOpenOverlay) {
        e.preventDefault();
        e.stopPropagation();
        options.onExit();
      }
    }
  };
  container.addEventListener('keydown', domKeyHandler, { capture: true });

  // Place initial caret cleanly at clicked line/column
  if (typeof options.initialLineNumber === 'number' && options.initialLineNumber >= 1) {
    const model = editor.getModel();
    const maxLine = model ? model.getLineCount() : 1;
    const lineNumber = Math.max(1, Math.min(options.initialLineNumber, maxLine));
    const maxCol = model ? model.getLineMaxColumn(lineNumber) : 1;
    const column = Math.max(1, Math.min(options.initialColumn ?? maxCol, maxCol));
    editor.setPosition({ lineNumber, column });
  }
  editor.focus();

  return {
    getValue: () => editor.getValue(),
    setValue: (nextValue: string) => {
      if (editor.getValue() === nextValue) return;
      suppressChange = true;
      editor.setValue(nextValue);
      suppressChange = false;
      syncHeight();
    },
    setLanguage: (rawLang: string) => {
      const model = editor.getModel();
      if (!model) return;
      const spec = resolveCodeLanguage(rawLang);
      monaco.editor.setModelLanguage(model, spec.monacoLang);
    },
    setTheme: (isDark: boolean) => {
      monaco.editor.setTheme(isDark ? 'om-vs-dark' : 'om-vs-light');
    },
    setLineNumbers: (show: boolean) => {
      editor.updateOptions({ lineNumbers: show ? 'on' : 'off' });
    },
    setWordWrap: (wrap: boolean) => {
      editor.updateOptions({ wordWrap: wrap ? 'on' : 'off' });
      syncHeight();
    },
    focus: () => editor.focus(),
    layout: () => syncHeight(),
    dispose: () => {
      container.removeEventListener('keydown', domKeyHandler, { capture: true });
      sizeDisp.dispose();
      changeDisp.dispose();
      const model = editor.getModel();
      editor.dispose();
      model?.dispose();
    },
  };
}
