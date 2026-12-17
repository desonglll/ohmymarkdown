/**
 * Unified Always-Live VS Code Code Cell Widget for CodeMirror 6 Live Preview.
 *
 * Design principles (VS Code Notebooks / JupyterLab / Observable / Quarto):
 * 1. Single unified VS Code Monaco Editor — NO split "read mode" vs "edit mode".
 * 2. Zero vertical scroll trap — full natural height with `handleMouseWheel: false`
 *    so vertical mouse-wheel scrolling ALWAYS scrolls the Markdown document smoothly.
 * 3. Viewport-aware lazy mount via `IntersectionObserver` (`rootMargin: '420px 0px'`)
 *    so documents with dozens of code cells stay fast with exact reserved height.
 * 4. Optional clean collapse/expand toggle for very long code blocks (> 28 lines).
 * 5. Structured extension slots powered by `codeCellRegistry` (pluggable multi-language
 *    `CodeRunnerAdapter` execution, streaming cell output panel, and toolbar plugins).
 */

import { StateEffect, StateField } from '@codemirror/state';
import { EditorView, WidgetType } from '@codemirror/view';
import type { TyporaTheme } from '@/types';
import type { FencedCodeBlock } from '@/editor/livePreview/documentAnalysis';
import { CODE_LANGUAGES, resolveCodeLanguage } from './languages';
import { codeCellRegistry } from './registry';
import { createCellOutputPanel, type CellOutputPanelController } from './OutputRenderer';
import {
  estimateCodeCellHeight,
  mountMonacoCodeEditor,
  type MonacoCodeEditorHandle,
} from './monacoAdapter';
import type {
  CodeCellContext,
  CodeCellOutputItem,
  CodeExecutionStatus,
} from './types';

export const editRawCodeBlockLineEffect = StateEffect.define<number | null>();

export interface CodeBlockStructureLookup {
  codeBlocks: FencedCodeBlock[];
}

export function createRawCodeBlockEditLineField(
  getStructure: (state: EditorView['state']) => CodeBlockStructureLookup | null,
  selectionIntersectsLines: (
    state: EditorView['state'],
    startLine: number,
    endLine: number
  ) => boolean
) {
  return StateField.define<number | null>({
    create() {
      return null;
    },
    update(value, tr) {
      for (const e of tr.effects) {
        if (e.is(editRawCodeBlockLineEffect)) return e.value;
      }
      if (value !== null && (tr.selection || tr.docChanged)) {
        const structure = getStructure(tr.state);
        const matching = structure?.codeBlocks.find(
          (b) => value >= b.startLine && value <= b.endLine
        );
        if (
          !matching ||
          !selectionIntersectsLines(tr.state, matching.startLine, matching.endLine)
        ) {
          return null;
        }
        return matching.startLine;
      }
      return value;
    },
  });
}

/**
 * Serializes a fenced Markdown code block cleanly, preserving leading indentation,
 * fence char, and automatically widening fence length if `nextCode` contains backticks/tildes.
 */
export function serializeFencedCodeBlock(
  block: Pick<FencedCodeBlock, 'fenceChar' | 'fenceLen' | 'indentSpaces' | 'language'>,
  nextCode: string,
  overrideLang?: string
): string {
  const indent = block.indentSpaces > 0 ? ' '.repeat(block.indentSpaces) : '';
  const ch = block.fenceChar || '`';
  const lang = (overrideLang !== undefined ? overrideLang : block.language).trim();

  let fenceLen = Math.max(3, block.fenceLen || 3);
  const runRe = ch === '~' ? /~+/g : /`+/g;
  let m: RegExpExecArray | null;
  while ((m = runRe.exec(nextCode)) !== null) {
    if (m[0].length >= fenceLen) {
      fenceLen = m[0].length + 1;
    }
  }
  const fence = ch.repeat(fenceLen);

  const normalizedCode = nextCode.replace(/\r\n/g, '\n');
  if (normalizedCode.length === 0) {
    return `${indent}${fence}${lang}\n${indent}${fence}`;
  }
  const indentedBody =
    indent.length > 0
      ? normalizedCode
          .split('\n')
          .map((line) => (line.length > 0 ? `${indent}${line}` : line))
          .join('\n')
      : normalizedCode;
  return `${indent}${fence}${lang}\n${indentedBody}\n${indent}${fence}`;
}

const COLLAPSIBLE_LINE_THRESHOLD = 28;
const COLLAPSED_PREVIEW_HEIGHT = 280;

let nextCellUid = 1;

function countCodeLines(code: string): number {
  if (!code) return 1;
  return code.split('\n').length;
}

interface VsCodeCellController {
  cellId: string;
  view: EditorView;
  wrap: HTMLElement;
  card: HTMLElement;
  runBtn: HTMLButtonElement;
  langSelect: HTMLSelectElement;
  langLabelEl: HTMLElement;
  lineCountEl: HTMLElement;
  leftPluginSlot: HTMLElement;
  rightPluginSlot: HTMLElement;
  collapseBtn: HTMLButtonElement;
  collapseFooterBtn: HTMLButtonElement;
  lineNumBtn: HTMLButtonElement;
  wrapBtn: HTMLButtonElement;
  copyBtn: HTMLButtonElement;
  monacoHost: HTMLElement;
  placeholderPre: HTMLElement;
  outputPanel: CellOutputPanelController;
  currentBlock: FencedCodeBlock;
  theme: TyporaTheme;
  showLineNumbers: boolean;
  wordWrap: boolean;
  collapsed: boolean;
  focused: boolean;
  monacoHandle: MonacoCodeEditorHandle | null;
  mountingMonaco: boolean;
  disposed: boolean;
  lastEmittedCode: string | null;
  commitTimer: ReturnType<typeof setTimeout> | null;
  observer: IntersectionObserver | null;
  execStatus: CodeExecutionStatus;
  execAbort: AbortController | null;
  outputs: CodeCellOutputItem[];
  lastDurationMs: number | null;
  registryUnsub: (() => void) | null;
  pluginCleanups: Array<() => void>;
  syncFromMarkdown: (
    nextBlock: FencedCodeBlock,
    nextTheme: TyporaTheme,
    defaultLineNumbers: boolean
  ) => void;
  destroy: () => void;
}

const widgetControllers = new WeakMap<HTMLElement, VsCodeCellController>();

export class VsCodeBlockWidget extends WidgetType {
  constructor(
    private readonly codeBlock: FencedCodeBlock,
    private readonly theme: TyporaTheme,
    private readonly showLineNumbers: boolean,
    private readonly getStructure: (state: EditorView['state']) => CodeBlockStructureLookup | null
  ) {
    super();
  }

  eq(other: VsCodeBlockWidget): boolean {
    return (
      other.codeBlock.from === this.codeBlock.from &&
      other.codeBlock.to === this.codeBlock.to &&
      other.codeBlock.language === this.codeBlock.language &&
      other.codeBlock.code === this.codeBlock.code &&
      other.codeBlock.fenceChar === this.codeBlock.fenceChar &&
      other.codeBlock.fenceLen === this.codeBlock.fenceLen &&
      other.theme === this.theme &&
      other.showLineNumbers === this.showLineNumbers
    );
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const ctrl = widgetControllers.get(dom);
    if (!ctrl) return false;
    ctrl.view = view;
    ctrl.syncFromMarkdown(this.codeBlock, this.theme, this.showLineNumbers);
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    const cellId = `vs-cell-${nextCellUid++}`;
    const wrap = document.createElement('div');
    wrap.className = 'cm-vs-code-widget';
    wrap.contentEditable = 'false';
    wrap.setAttribute('data-cell-id', cellId);
    wrap.setAttribute('data-code-lang', this.codeBlock.language || 'plaintext');

    const card = document.createElement('div');
    card.className = 'cm-vs-code-card';
    if (this.codeBlock.indentSpaces > 0) {
      card.style.marginLeft = `${Math.min(this.codeBlock.indentSpaces * 8, 96)}px`;
    }
    wrap.appendChild(card);

    // -----------------------------------------------------------------------
    // VS Code Cell Header (Runner Slot + Language Picker + Extensible Plugins + Tools)
    // -----------------------------------------------------------------------
    const header = document.createElement('div');
    header.className = 'cm-vs-code-header';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'cm-vs-code-header-left';

    // Extensible Run / Stop button (lights up automatically when a runner is registered)
    const runBtn = document.createElement('button');
    runBtn.type = 'button';
    runBtn.className = 'cm-vs-code-btn cm-vs-code-btn-run';
    runBtn.style.display = 'none';

    // Interactive Language Picker Pill
    const langWrap = document.createElement('label');
    langWrap.className = 'cm-vs-code-lang-wrap';
    langWrap.title = '切换代码语言';

    const langLabelEl = document.createElement('span');
    langLabelEl.className = 'cm-vs-code-lang-label';

    const langChevron = document.createElement('span');
    langChevron.className = 'cm-vs-code-lang-chevron';
    langChevron.innerHTML =
      '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';

    const langSelect = document.createElement('select');
    langSelect.className = 'cm-vs-code-lang-select';
    langSelect.setAttribute('aria-label', 'Code language');
    for (const spec of CODE_LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = spec.id === 'plaintext' ? '' : spec.id;
      opt.textContent = spec.label;
      langSelect.appendChild(opt);
    }

    langWrap.appendChild(langLabelEl);
    langWrap.appendChild(langChevron);
    langWrap.appendChild(langSelect);

    const lineCountEl = document.createElement('span');
    lineCountEl.className = 'cm-vs-code-meta';

    const leftPluginSlot = document.createElement('div');
    leftPluginSlot.className = 'cm-vs-code-plugin-slot';

    leftGroup.appendChild(runBtn);
    leftGroup.appendChild(langWrap);
    leftGroup.appendChild(lineCountEl);
    leftGroup.appendChild(leftPluginSlot);

    // Right Action Cluster
    const rightGroup = document.createElement('div');
    rightGroup.className = 'cm-vs-code-header-right';

    const rightPluginSlot = document.createElement('div');
    rightPluginSlot.className = 'cm-vs-code-plugin-slot';

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'cm-vs-code-btn cm-vs-code-btn-subtle';
    collapseBtn.style.display = 'none';

    const lineNumBtn = document.createElement('button');
    lineNumBtn.type = 'button';
    lineNumBtn.className = 'cm-vs-code-btn cm-vs-code-btn-icon';
    lineNumBtn.title = '显示 / 隐藏行号';
    lineNumBtn.setAttribute('aria-label', 'Toggle line numbers');
    lineNumBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/></svg>';

    const wrapBtn = document.createElement('button');
    wrapBtn.type = 'button';
    wrapBtn.className = 'cm-vs-code-btn cm-vs-code-btn-icon';
    wrapBtn.title = '自动换行';
    wrapBtn.setAttribute('aria-label', 'Toggle word wrap');
    wrapBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="3" y1="6" x2="21" y2="6"/><path d="M3 12h15a3 3 0 1 1 0 6h-4"/><polyline points="16 16 14 18 16 20"/><line x1="3" y1="18" x2="10" y2="18"/></svg>';

    const rawBtn = document.createElement('button');
    rawBtn.type = 'button';
    rawBtn.className = 'cm-vs-code-btn cm-vs-code-btn-subtle';
    rawBtn.textContent = '源码';
    rawBtn.title = '编辑原始 Markdown 围栏源码';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'cm-vs-code-btn cm-vs-code-btn-copy';
    copyBtn.title = '复制代码';
    copyBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span>Copy</span>';

    rightGroup.appendChild(rightPluginSlot);
    rightGroup.appendChild(collapseBtn);
    rightGroup.appendChild(lineNumBtn);
    rightGroup.appendChild(wrapBtn);
    rightGroup.appendChild(rawBtn);
    rightGroup.appendChild(copyBtn);

    header.appendChild(leftGroup);
    header.appendChild(rightGroup);
    card.appendChild(header);

    // -----------------------------------------------------------------------
    // Unified Always-Live VS Code Editor Body + Optional Long-Block Expand Bar
    // -----------------------------------------------------------------------
    const body = document.createElement('div');
    body.className = 'cm-vs-code-body';

    const initialHeight = estimateCodeCellHeight(this.codeBlock.code, null);
    const placeholderPre = document.createElement('pre');
    placeholderPre.className = 'cm-vs-code-placeholder';
    placeholderPre.style.minHeight = `${initialHeight}px`;
    placeholderPre.textContent = this.codeBlock.code || ' ';

    const monacoHost = document.createElement('div');
    monacoHost.className = 'cm-vs-code-monaco-host';
    monacoHost.style.display = 'none';
    monacoHost.style.height = `${initialHeight}px`;

    const collapseFooterBtn = document.createElement('button');
    collapseFooterBtn.type = 'button';
    collapseFooterBtn.className = 'cm-vs-code-expand-bar';
    collapseFooterBtn.style.display = 'none';

    body.appendChild(placeholderPre);
    body.appendChild(monacoHost);
    body.appendChild(collapseFooterBtn);
    card.appendChild(body);

    const getStructureFn = this.getStructure;

    const ctrl: VsCodeCellController = {
      cellId,
      view,
      wrap,
      card,
      runBtn,
      langSelect,
      langLabelEl,
      lineCountEl,
      leftPluginSlot,
      rightPluginSlot,
      collapseBtn,
      collapseFooterBtn,
      lineNumBtn,
      wrapBtn,
      copyBtn,
      monacoHost,
      placeholderPre,
      outputPanel: null as unknown as CellOutputPanelController,
      currentBlock: this.codeBlock,
      theme: this.theme,
      showLineNumbers: this.showLineNumbers,
      wordWrap: false,
      collapsed: false,
      focused: false,
      monacoHandle: null,
      mountingMonaco: false,
      disposed: false,
      lastEmittedCode: null,
      commitTimer: null,
      observer: null,
      execStatus: 'idle',
      execAbort: null,
      outputs: [],
      lastDurationMs: null,
      registryUnsub: null,
      pluginCleanups: [],
      syncFromMarkdown: () => {},
      destroy: () => {},
    };

    const outputPanel = createCellOutputPanel(() => {
      ctrl.outputs = [];
      ctrl.lastDurationMs = null;
      if (ctrl.execStatus !== 'running') {
        ctrl.execStatus = 'idle';
      }
      outputPanel.render(ctrl.execStatus, ctrl.outputs, ctrl.lastDurationMs);
    });
    ctrl.outputPanel = outputPanel;
    card.appendChild(outputPanel.root);

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------
    const resolveFreshBlock = (): FencedCodeBlock => {
      const structure = getStructureFn(ctrl.view.state);
      if (structure) {
        const byStart = structure.codeBlocks.find(
          (b) => b.startLine === ctrl.currentBlock.startLine
        );
        if (byStart) {
          ctrl.currentBlock = byStart;
          return byStart;
        }
        try {
          const domPos = ctrl.view.posAtDOM(wrap);
          const byPos = structure.codeBlocks.find(
            (b) => domPos >= b.from && domPos <= b.to
          );
          if (byPos) {
            ctrl.currentBlock = byPos;
            return byPos;
          }
        } catch {
          // Ignore detached DOM
        }
      }
      return ctrl.currentBlock;
    };

    const commitToMarkdown = (nextCode: string, overrideLang?: string) => {
      const fresh = resolveFreshBlock();
      const targetLang = overrideLang !== undefined ? overrideLang : fresh.language;
      if (nextCode === fresh.code && targetLang === fresh.language) {
        return;
      }
      const serialized = serializeFencedCodeBlock(fresh, nextCode, targetLang);
      const docLen = ctrl.view.state.doc.length;
      const safeFrom = Math.max(0, Math.min(fresh.from, docLen));
      const safeTo = Math.max(safeFrom, Math.min(fresh.to, docLen));
      ctrl.lastEmittedCode = nextCode;
      ctrl.view.dispatch({
        changes: { from: safeFrom, to: safeTo, insert: serialized },
      });
    };

    const flushCommitNow = () => {
      if (ctrl.commitTimer !== null) {
        clearTimeout(ctrl.commitTimer);
        ctrl.commitTimer = null;
      }
      if (ctrl.monacoHandle) {
        commitToMarkdown(ctrl.monacoHandle.getValue());
      }
    };

    const getCurrentCode = () =>
      ctrl.monacoHandle ? ctrl.monacoHandle.getValue() : resolveFreshBlock().code;

    const syncLanguageUi = (rawLang: string) => {
      const spec = resolveCodeLanguage(rawLang);
      const normalizedVal = spec.id === 'plaintext' ? '' : spec.id;
      langLabelEl.textContent = rawLang.trim() ? spec.label : 'Plain Text';
      wrap.setAttribute('data-code-lang', normalizedVal || 'plaintext');

      const hasOption = Array.from(langSelect.options).some((o) => o.value === normalizedVal);
      if (!hasOption && normalizedVal) {
        const customOpt = document.createElement('option');
        customOpt.value = normalizedVal;
        customOpt.textContent = spec.label;
        langSelect.appendChild(customOpt);
      }
      langSelect.value = normalizedVal;
    };

    const syncCollapseUi = (code: string) => {
      const lineCount = countCodeLines(code);
      lineCountEl.textContent = `${lineCount} 行`;
      const isLong = lineCount > COLLAPSIBLE_LINE_THRESHOLD;

      if (!isLong && ctrl.collapsed) {
        ctrl.collapsed = false;
        ctrl.monacoHandle?.setCollapsedMaxHeight(null);
      }

      collapseBtn.style.display = isLong ? 'inline-flex' : 'none';
      collapseBtn.textContent = ctrl.collapsed ? `展开 (${lineCount} 行)` : '收起';
      card.classList.toggle('is-collapsed', ctrl.collapsed);

      collapseFooterBtn.style.display = isLong && ctrl.collapsed ? 'flex' : 'none';
      collapseFooterBtn.textContent = `展开全部 ${lineCount} 行`;
    };

    const syncToggleUi = () => {
      lineNumBtn.classList.toggle('is-active', ctrl.showLineNumbers);
      wrapBtn.classList.toggle('is-active', ctrl.wordWrap);
      card.classList.toggle('is-focused', ctrl.focused);
    };

    const cancelRun = () => {
      if (ctrl.execAbort) {
        ctrl.execAbort.abort();
        ctrl.execAbort = null;
      }
    };

    const executeCell = async () => {
      const runner = codeCellRegistry.getRunnerForLanguage(ctrl.currentBlock.language);
      if (!runner) return;

      if (ctrl.execStatus === 'running') {
        cancelRun();
        return;
      }

      flushCommitNow();
      const abort = new AbortController();
      ctrl.execAbort = abort;
      ctrl.execStatus = 'running';
      ctrl.outputs = [];
      ctrl.lastDurationMs = null;
      syncRunnerAndPlugins();
      outputPanel.render('running', [], null);

      const startedAt = performance.now();
      try {
        const result = await runner.execute({
          cellId: ctrl.cellId,
          language: resolveCodeLanguage(ctrl.currentBlock.language).id,
          code: getCurrentCode(),
          signal: abort.signal,
          onOutput: (item) => {
            if (ctrl.disposed) return;
            ctrl.outputs = [...ctrl.outputs, item];
            outputPanel.render('running', ctrl.outputs, performance.now() - startedAt);
          },
        });
        if (ctrl.disposed) return;
        ctrl.execAbort = null;
        ctrl.execStatus = result.status;
        ctrl.outputs = result.outputs.length > 0 ? result.outputs : ctrl.outputs;
        ctrl.lastDurationMs = result.durationMs ?? performance.now() - startedAt;
      } catch (err) {
        if (ctrl.disposed) return;
        ctrl.execAbort = null;
        const aborted = abort.signal.aborted;
        ctrl.execStatus = aborted ? 'cancelled' : 'error';
        if (!aborted) {
          ctrl.outputs = [
            ...ctrl.outputs,
            {
              id: `err-${Date.now()}`,
              kind: 'error',
              errorName: err instanceof Error ? err.name : 'ExecutionError',
              text: err instanceof Error ? err.message : String(err),
              stack: err instanceof Error ? err.stack : undefined,
              timestamp: Date.now(),
            },
          ];
        }
        ctrl.lastDurationMs = performance.now() - startedAt;
      }
      syncRunnerAndPlugins();
      outputPanel.render(ctrl.execStatus, ctrl.outputs, ctrl.lastDurationMs);
    };

    const cellContext: CodeCellContext = {
      cellId,
      get language() {
        return resolveCodeLanguage(ctrl.currentBlock.language).id;
      },
      getCode: getCurrentCode,
      setCode: (nextCode) => {
        if (ctrl.monacoHandle) {
          ctrl.monacoHandle.setValue(nextCode);
        } else {
          placeholderPre.textContent = nextCode || ' ';
        }
        commitToMarkdown(nextCode);
        syncCollapseUi(nextCode);
      },
      setLanguage: (nextLang) => {
        syncLanguageUi(nextLang);
        ctrl.monacoHandle?.setLanguage(nextLang);
        commitToMarkdown(getCurrentCode(), nextLang);
        syncRunnerAndPlugins();
      },
      getExecutionStatus: () => ctrl.execStatus,
      run: executeCell,
      cancelRun,
      clearOutputs: () => {
        ctrl.outputs = [];
        ctrl.lastDurationMs = null;
        if (ctrl.execStatus !== 'running') ctrl.execStatus = 'idle';
        outputPanel.render(ctrl.execStatus, ctrl.outputs, ctrl.lastDurationMs);
      },
    };

    const syncRunnerAndPlugins = () => {
      const runner = codeCellRegistry.getRunnerForLanguage(ctrl.currentBlock.language);
      if (runner) {
        runBtn.style.display = 'inline-flex';
        const isRunning = ctrl.execStatus === 'running';
        runBtn.classList.toggle('is-running', isRunning);
        runBtn.title = isRunning
          ? `停止运行 (${runner.label})`
          : `运行代码 (${runner.label} · ⇧Enter)`;
        runBtn.innerHTML = isRunning
          ? '<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="1.5"/></svg><span>停止</span>'
          : '<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.75a.75.75 0 0 1 1.14-.64l8.5 5.25a.75.75 0 0 1 0 1.28l-8.5 5.25A.75.75 0 0 1 4 13.25V2.75Z"/></svg><span>运行</span>';
      } else {
        runBtn.style.display = 'none';
      }

      // Render registered plugin toolbar actions
      leftPluginSlot.innerHTML = '';
      rightPluginSlot.innerHTML = '';
      const actions = codeCellRegistry.getToolbarActions(cellContext);
      for (const action of actions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cm-vs-code-btn cm-vs-code-btn-subtle';
        if (action.isActive?.(cellContext)) {
          btn.classList.add('is-active');
        }
        btn.title = action.title || action.label;
        if (action.iconSvg) {
          btn.innerHTML = `${action.iconSvg}<span>${action.label}</span>`;
        } else {
          btn.textContent = action.label;
        }
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          void action.onClick(cellContext);
        });
        if (action.placement === 'left') {
          leftPluginSlot.appendChild(btn);
        } else {
          rightPluginSlot.appendChild(btn);
        }
      }
    };

    // -----------------------------------------------------------------------
    // Always-Live Monaco Mount (Triggered automatically when near/in viewport)
    // -----------------------------------------------------------------------
    const ensureMonacoMounted = (focusOnReady = false) => {
      if (ctrl.disposed) return;
      if (ctrl.monacoHandle) {
        if (focusOnReady) ctrl.monacoHandle.focus();
        return;
      }
      if (ctrl.mountingMonaco) return;
      ctrl.mountingMonaco = true;

      const fresh = resolveFreshBlock();
      const cap = ctrl.collapsed ? COLLAPSED_PREVIEW_HEIGHT : null;
      monacoHost.style.height = `${estimateCodeCellHeight(fresh.code, cap)}px`;

      void mountMonacoCodeEditor(monacoHost, {
        value: fresh.code,
        language: fresh.language,
        theme: ctrl.theme,
        showLineNumbers: ctrl.showLineNumbers,
        wordWrap: ctrl.wordWrap,
        collapsedMaxHeight: cap,
        onChange: (nextVal) => {
          syncCollapseUi(nextVal);
          if (ctrl.commitTimer !== null) {
            clearTimeout(ctrl.commitTimer);
          }
          ctrl.commitTimer = setTimeout(() => {
            ctrl.commitTimer = null;
            commitToMarkdown(nextVal);
          }, 120);
        },
        onFocusChange: (isFocused) => {
          ctrl.focused = isFocused;
          syncToggleUi();
          if (!isFocused) {
            flushCommitNow();
          }
        },
        onRunRequested: () => {
          void executeCell();
        },
        onEscapeBlur: () => {
          flushCommitNow();
          ctrl.monacoHandle?.blur();
          const cur = resolveFreshBlock();
          const afterPos = Math.min(cur.to + 1, ctrl.view.state.doc.length);
          ctrl.view.dispatch({ selection: { anchor: afterPos } });
          ctrl.view.focus();
        },
      })
        .then((handle) => {
          if (ctrl.disposed || !wrap.isConnected) {
            handle.dispose();
            return;
          }
          ctrl.mountingMonaco = false;
          ctrl.monacoHandle = handle;
          placeholderPre.style.display = 'none';
          monacoHost.style.display = 'block';
          handle.layout();
          if (focusOnReady) {
            handle.focus();
          }
        })
        .catch(() => {
          ctrl.mountingMonaco = false;
        });
    };

    // Mount immediately if visible/near viewport; pre-warm 420px ahead of scroll
    if (typeof IntersectionObserver !== 'undefined') {
      const obs = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            obs.disconnect();
            ctrl.observer = null;
            ensureMonacoMounted(false);
          }
        },
        { rootMargin: '420px 0px' }
      );
      obs.observe(wrap);
      ctrl.observer = obs;
    } else {
      ensureMonacoMounted(false);
    }

    // Clicking the pre-mount placeholder mounts & focuses Monaco immediately
    placeholderPre.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      ensureMonacoMounted(true);
    });

    // -----------------------------------------------------------------------
    // Header Control Wiring
    // -----------------------------------------------------------------------
    wrap.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });

    runBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void executeCell();
    });

    langSelect.addEventListener('change', () => {
      const nextLang = langSelect.value;
      flushCommitNow();
      const fresh = resolveFreshBlock();
      const codeNow = ctrl.monacoHandle ? ctrl.monacoHandle.getValue() : fresh.code;
      syncLanguageUi(nextLang);
      ctrl.monacoHandle?.setLanguage(nextLang);
      commitToMarkdown(codeNow, nextLang);
      syncRunnerAndPlugins();
    });

    const toggleCollapsed = () => {
      ctrl.collapsed = !ctrl.collapsed;
      const cap = ctrl.collapsed ? COLLAPSED_PREVIEW_HEIGHT : null;
      if (ctrl.monacoHandle) {
        ctrl.monacoHandle.setCollapsedMaxHeight(cap);
      } else {
        const h = estimateCodeCellHeight(ctrl.currentBlock.code, cap);
        placeholderPre.style.minHeight = `${h}px`;
        monacoHost.style.height = `${h}px`;
      }
      syncCollapseUi(getCurrentCode());
    };

    collapseBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleCollapsed();
    });

    collapseFooterBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (ctrl.collapsed) toggleCollapsed();
    });

    lineNumBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ctrl.showLineNumbers = !ctrl.showLineNumbers;
      ctrl.monacoHandle?.setLineNumbers(ctrl.showLineNumbers);
      syncToggleUi();
    });

    wrapBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ctrl.wordWrap = !ctrl.wordWrap;
      ctrl.monacoHandle?.setWordWrap(ctrl.wordWrap);
      syncToggleUi();
    });

    rawBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      flushCommitNow();
      const fresh = resolveFreshBlock();
      ctrl.view.dispatch({
        effects: editRawCodeBlockLineEffect.of(fresh.startLine),
        selection: { anchor: fresh.from },
        scrollIntoView: true,
      });
      ctrl.view.focus();
    });

    copyBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = getCurrentCode();
      void navigator.clipboard?.writeText(text).then(() => {
        copyBtn.classList.add('is-copied');
        copyBtn.innerHTML =
          '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg><span>Copied</span>';
        window.setTimeout(() => {
          copyBtn.classList.remove('is-copied');
          copyBtn.innerHTML =
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span>Copy</span>';
        }, 1400);
      });
    });

    // Subscribe to dynamic runner/plugin registrations
    ctrl.registryUnsub = codeCellRegistry.subscribe(() => {
      if (!ctrl.disposed) syncRunnerAndPlugins();
    });

    for (const plugin of codeCellRegistry.listPlugins()) {
      const cleanup = plugin.onCellMount?.(cellContext);
      if (typeof cleanup === 'function') {
        ctrl.pluginCleanups.push(cleanup);
      }
    }

    // -----------------------------------------------------------------------
    // Live Markdown Sync (`updateDOM`) — Zero Monaco Teardown While Typing!
    // -----------------------------------------------------------------------
    ctrl.syncFromMarkdown = (nextBlock, nextTheme, defaultLineNumbers) => {
      const prevTheme = ctrl.theme;
      const prevLang = ctrl.currentBlock.language;
      const prevCode = ctrl.currentBlock.code;
      ctrl.currentBlock = nextBlock;
      ctrl.theme = nextTheme;

      if (nextBlock.language !== prevLang) {
        syncLanguageUi(nextBlock.language);
        ctrl.monacoHandle?.setLanguage(nextBlock.language);
        syncRunnerAndPlugins();
      }

      if (nextTheme !== prevTheme) {
        ctrl.monacoHandle?.setTheme(nextTheme);
      }

      if (!ctrl.focused && ctrl.showLineNumbers !== defaultLineNumbers) {
        ctrl.showLineNumbers = defaultLineNumbers;
        ctrl.monacoHandle?.setLineNumbers(defaultLineNumbers);
        syncToggleUi();
      }

      if (ctrl.monacoHandle) {
        if (
          nextBlock.code !== ctrl.lastEmittedCode &&
          nextBlock.code !== ctrl.monacoHandle.getValue()
        ) {
          ctrl.monacoHandle.setValue(nextBlock.code);
          syncCollapseUi(nextBlock.code);
        }
      } else if (nextBlock.code !== prevCode) {
        placeholderPre.textContent = nextBlock.code || ' ';
        const h = estimateCodeCellHeight(
          nextBlock.code,
          ctrl.collapsed ? COLLAPSED_PREVIEW_HEIGHT : null
        );
        placeholderPre.style.minHeight = `${h}px`;
        monacoHost.style.height = `${h}px`;
        syncCollapseUi(nextBlock.code);
      }
    };

    ctrl.destroy = () => {
      ctrl.disposed = true;
      cancelRun();
      if (ctrl.commitTimer !== null) {
        clearTimeout(ctrl.commitTimer);
        ctrl.commitTimer = null;
      }
      if (ctrl.observer) {
        ctrl.observer.disconnect();
        ctrl.observer = null;
      }
      if (ctrl.registryUnsub) {
        ctrl.registryUnsub();
        ctrl.registryUnsub = null;
      }
      for (const cleanup of ctrl.pluginCleanups) {
        try {
          cleanup();
        } catch {
          // Ignore plugin cleanup errors
        }
      }
      ctrl.pluginCleanups = [];
      if (ctrl.monacoHandle) {
        ctrl.monacoHandle.dispose();
        ctrl.monacoHandle = null;
      }
    };

    // Initial UI sync
    syncLanguageUi(this.codeBlock.language);
    syncCollapseUi(this.codeBlock.code);
    syncToggleUi();
    syncRunnerAndPlugins();

    widgetControllers.set(wrap, ctrl);
    return wrap;
  }

  destroy(dom: HTMLElement): void {
    const ctrl = widgetControllers.get(dom);
    if (ctrl) {
      ctrl.destroy();
      widgetControllers.delete(dom);
    }
  }

  ignoreEvent(): boolean {
    return true;
  }
}
