/**
 * Single-boundary adapter for Microsoft's open-source VS Code Editor (`monaco-editor`).
 *
 * Designed following VS Code Notebook Cell / JupyterLab / Observable best practices:
 * 1. Always-live unified editor — NO jarring read-mode vs edit-mode switching.
 * 2. Zero vertical scroll trap: grows naturally to full content height with
 *    `vertical: 'hidden'` + `handleMouseWheel: false`, so vertical mouse-wheel /
 *    trackpad scrolling NEVER gets captured inside a code block.
 * 3. CJK-clean: disables `unicodeHighlight` boxes around Chinese punctuation (`！`, `【】`).
 * 4. Calm focus-only line highlight (`renderLineHighlightOnlyWhenFocus: true`).
 * 5. Theme-matched surfaces (`om-vs-light`, `om-vs-gemini`, `om-vs-chatgpt`, `om-vs-dark`).
 * 6. Strictly isolated single-boundary module + Vite-bundled local Worker (0 CDN calls).
 */

import type { TyporaTheme } from '@/types';
import { resolveCodeLanguage } from './languages';

export interface MonacoCellMountOptions {
  value: string;
  language: string;
  theme: TyporaTheme;
  showLineNumbers: boolean;
  wordWrap: boolean;
  /** Optional max height cap when user explicitly collapses a long block */
  collapsedMaxHeight?: number | null;
  fontSize?: number;
  onChange: (nextValue: string) => void;
  onFocusChange?: (focused: boolean) => void;
  /** Invoked on Shift+Enter / Cmd+Enter when a language runner is registered */
  onRunRequested?: () => void;
  onEscapeBlur?: () => void;
}

export interface MonacoCodeEditorHandle {
  getValue: () => string;
  setValue: (nextValue: string) => void;
  setLanguage: (rawLang: string) => void;
  setTheme: (theme: TyporaTheme) => void;
  setLineNumbers: (show: boolean) => void;
  setWordWrap: (wrap: boolean) => void;
  setCollapsedMaxHeight: (maxPx: number | null) => void;
  focus: () => void;
  blur: () => void;
  layout: () => void;
  dispose: () => void;
}

type MonacoModule = typeof import('monaco-editor');

const MIN_EDITOR_HEIGHT = 46;
const CODE_LINE_HEIGHT = 22;

let monacoLoadPromise: Promise<MonacoModule> | null = null;
let environmentConfigured = false;
let themesRegistered = false;
let cachedWorkerCtor: (new () => Worker) | null = null;

function mapMonacoThemeName(theme: TyporaTheme): string {
  if (theme === 'night') return 'om-vs-dark';
  if (theme === 'gemini') return 'om-vs-gemini';
  if (theme === 'chatgpt') return 'om-vs-chatgpt';
  return 'om-vs-light';
}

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
        return new Worker(
          URL.createObjectURL(
            new Blob(['self.onmessage = () => {};'], { type: 'text/javascript' })
          )
        );
      },
    };
  }
}

function registerEditorThemes(monaco: MonacoModule): void {
  if (themesRegistered) return;
  themesRegistered = true;

  const lightRules = [
    { token: 'comment', foreground: '6e7781', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'cf222e' },
    { token: 'string', foreground: '0a3069' },
    { token: 'number', foreground: '0550ae' },
    { token: 'type', foreground: '953800' },
    { token: 'function', foreground: '8250df' },
    { token: 'variable', foreground: '24292f' },
    { token: 'operator', foreground: '0550ae' },
  ];

  const makeLightTheme = (bg: string, lineHighlight: string) => ({
    base: 'vs' as const,
    inherit: true,
    rules: lightRules,
    colors: {
      'editor.background': bg,
      'editor.foreground': '#1f2328',
      'editor.lineHighlightBackground': lineHighlight,
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': '#b6d4fe99',
      'editor.inactiveSelectionBackground': '#d8e6fb70',
      'editorLineNumber.foreground': '#9aa0a6',
      'editorLineNumber.activeForeground': '#1f2328',
      'editorCursor.foreground': '#111111',
      'editorGutter.background': bg,
      'editorWidget.background': '#ffffff',
      'editorWidget.border': '#d8d5cc',
      'editorIndentGuide.background1': '#00000010',
      'editorIndentGuide.activeBackground1': '#00000028',
    },
  });

  monaco.editor.defineTheme('om-vs-light', makeLightTheme('#f8f8f6', '#efeee9'));
  monaco.editor.defineTheme('om-vs-gemini', makeLightTheme('#f8fafd', '#edf2fa'));
  monaco.editor.defineTheme('om-vs-chatgpt', makeLightTheme('#f9f9f9', '#efefef'));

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
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': '#388bfd44',
      'editor.inactiveSelectionBackground': '#388bfd28',
      'editorLineNumber.foreground': '#6e7681',
      'editorLineNumber.activeForeground': '#e6edf3',
      'editorCursor.foreground': '#f5f4ef',
      'editorGutter.background': '#1b1d23',
      'editorWidget.background': '#21242c',
      'editorWidget.border': '#353945',
      'editorIndentGuide.background1': '#ffffff10',
      'editorIndentGuide.activeBackground1': '#ffffff24',
    },
  });
}

export async function preloadMonaco(): Promise<MonacoModule> {
  if (!monacoLoadPromise) {
    monacoLoadPromise = Promise.all([
      import('monaco-editor'),
      import('monaco-editor/editor/editor.worker.js?worker'),
    ])
      .then(([monacoMod, workerMod]) => {
        cachedWorkerCtor = workerMod.default;
        ensureMonacoEnvironment();
        registerEditorThemes(monacoMod);
        return monacoMod;
      })
      .catch((err) => {
        monacoLoadPromise = null;
        throw err;
      });
  }
  return monacoLoadPromise;
}

export function estimateCodeCellHeight(code: string, collapsedMaxHeight?: number | null): number {
  const lineCount = Math.max(1, code ? code.split('\n').length : 1);
  const natural = Math.max(MIN_EDITOR_HEIGHT, lineCount * CODE_LINE_HEIGHT + 24);
  if (typeof collapsedMaxHeight === 'number' && collapsedMaxHeight > 0) {
    return Math.min(natural, collapsedMaxHeight);
  }
  return natural;
}

export async function mountMonacoCodeEditor(
  container: HTMLElement,
  options: MonacoCellMountOptions
): Promise<MonacoCodeEditorHandle> {
  const monaco = await preloadMonaco();
  const langSpec = resolveCodeLanguage(options.language);
  let collapsedCap: number | null = options.collapsedMaxHeight ?? null;

  const editor = monaco.editor.create(container, {
    value: options.value,
    language: langSpec.monacoLang,
    theme: mapMonacoThemeName(options.theme),
    automaticLayout: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    lineNumbers: options.showLineNumbers ? 'on' : 'off',
    lineNumbersMinChars: 3,
    lineDecorationsWidth: 10,
    glyphMargin: false,
    folding: true,
    foldingHighlight: false,
    showFoldingControls: 'mouseover',
    renderLineHighlight: 'line',
    renderLineHighlightOnlyWhenFocus: true,
    occurrencesHighlight: 'off',
    selectionHighlight: true,
    wordWrap: options.wordWrap ? 'on' : 'off',
    tabSize: 2,
    insertSpaces: true,
    fontSize: options.fontSize ?? 13.5,
    lineHeight: CODE_LINE_HEIGHT,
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
    // Critical for CJK notes: never draw ugly orange warning boxes around Chinese punctuation
    unicodeHighlight: {
      ambiguousCharacters: false,
      invisibleCharacters: false,
      nonBasicASCII: false,
    },
    guides: {
      indentation: true,
      highlightActiveIndentation: true,
    },
    cursorBlinking: 'smooth',
    cursorSmoothCaretAnimation: 'on',
    // Critical for document-flow UX: NEVER hijack vertical page scrolling!
    scrollbar: {
      vertical: 'hidden',
      verticalScrollbarSize: 0,
      horizontal: 'auto',
      horizontalScrollbarSize: 8,
      handleMouseWheel: false,
      alwaysConsumeMouseWheel: false,
      useShadows: false,
    },
    fixedOverflowWidgets: true,
  });

  const syncHeight = () => {
    const natural = Math.max(MIN_EDITOR_HEIGHT, Math.ceil(editor.getContentHeight()));
    const target =
      collapsedCap !== null && collapsedCap > 0 ? Math.min(natural, collapsedCap) : natural;
    if (container.style.height !== `${target}px`) {
      container.style.height = `${target}px`;
    }
    editor.layout();
  };

  syncHeight();
  const sizeDisp = editor.onDidContentSizeChange(() => {
    syncHeight();
  });

  // Allow pure horizontal trackpad/Shift+Wheel scrolling for wide unwrapped lines
  // while leaving 100% of vertical wheel gestures untouched so the Markdown page scrolls freely!
  const onWheelHorizontalOnly = (e: WheelEvent) => {
    const scrollWidth = editor.getScrollWidth();
    const layoutWidth = editor.getLayoutInfo().contentWidth;
    if (scrollWidth <= layoutWidth + 1) return;

    const isHorizontalGesture =
      Math.abs(e.deltaX) > Math.abs(e.deltaY) || (e.shiftKey && Math.abs(e.deltaY) > 0);
    if (!isHorizontalGesture) return;

    const delta = Math.abs(e.deltaX) > 0 ? e.deltaX : e.deltaY;
    const prevLeft = editor.getScrollLeft();
    const maxLeft = Math.max(0, scrollWidth - layoutWidth);
    const nextLeft = Math.max(0, Math.min(maxLeft, prevLeft + delta));
    if (nextLeft !== prevLeft) {
      e.preventDefault();
      editor.setScrollLeft(nextLeft);
    }
  };
  container.addEventListener('wheel', onWheelHorizontalOnly, { passive: false });

  let suppressChange = false;
  const changeDisp = editor.onDidChangeModelContent(() => {
    if (suppressChange) return;
    options.onChange(editor.getValue());
  });

  const focusDisp = editor.onDidFocusEditorWidget(() => {
    options.onFocusChange?.(true);
  });
  const blurDisp = editor.onDidBlurEditorWidget(() => {
    options.onFocusChange?.(false);
  });

  // VS Code Notebook standard run shortcuts (Shift+Enter / Cmd+Enter)
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
    options.onRunRequested?.();
  });
  editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.Enter, () => {
    options.onRunRequested?.();
  });

  // Escape blurs the cell cleanly when no Find/Suggest popup is open
  const domKeyHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      const hasOpenOverlay = Boolean(
        container.querySelector(
          '.find-widget.visible, .suggest-widget.visible, .parameter-hints-widget.visible'
        )
      );
      if (!hasOpenOverlay) {
        e.preventDefault();
        e.stopPropagation();
        options.onEscapeBlur?.();
      }
    }
  };
  container.addEventListener('keydown', domKeyHandler, { capture: true });

  return {
    getValue: () => editor.getValue(),
    setValue: (nextValue: string) => {
      if (editor.getValue() === nextValue) return;
      suppressChange = true;
      const prevPos = editor.getPosition();
      editor.setValue(nextValue);
      if (prevPos) {
        editor.setPosition(prevPos);
      }
      suppressChange = false;
      syncHeight();
    },
    setLanguage: (rawLang: string) => {
      const model = editor.getModel();
      if (!model) return;
      const spec = resolveCodeLanguage(rawLang);
      monaco.editor.setModelLanguage(model, spec.monacoLang);
    },
    setTheme: (nextTheme: TyporaTheme) => {
      monaco.editor.setTheme(mapMonacoThemeName(nextTheme));
    },
    setLineNumbers: (show: boolean) => {
      editor.updateOptions({ lineNumbers: show ? 'on' : 'off' });
    },
    setWordWrap: (wrap: boolean) => {
      editor.updateOptions({ wordWrap: wrap ? 'on' : 'off' });
      syncHeight();
    },
    setCollapsedMaxHeight: (maxPx: number | null) => {
      collapsedCap = maxPx;
      if (maxPx !== null) {
        editor.setScrollTop(0);
      }
      syncHeight();
    },
    focus: () => editor.focus(),
    blur: () => {
      const active = document.activeElement as HTMLElement | null;
      if (active && container.contains(active)) {
        active.blur();
      }
    },
    layout: () => syncHeight(),
    dispose: () => {
      container.removeEventListener('wheel', onWheelHorizontalOnly);
      container.removeEventListener('keydown', domKeyHandler, { capture: true });
      sizeDisp.dispose();
      changeDisp.dispose();
      focusDisp.dispose();
      blurDisp.dispose();
      const model = editor.getModel();
      editor.dispose();
      model?.dispose();
    },
  };
}
