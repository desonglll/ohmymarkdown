/**
 * Atomic, IDE-grade VS Code Code Block Widget for CodeMirror 6 Live Preview.
 *
 * Architecture:
 * - Resting / Reading state: Rendered with Shiki (VS Code's official TextMate
 *   grammar + official GitHub Light / Dark themes) inside an isolated atomic block
 *   widget — 0ms scroll overhead, zero CM6 selection-layer bleed, native code copy/select.
 * - Editing state: Clicking anywhere in the code area (or the "编辑" button) mounts
 *   Microsoft's real open-source VS Code editor (`monaco-editor`) lazily in-place with
 *   auto-height, bracket pair colorization, multi-cursor, Cmd+/, Cmd+F, folding, and
 *   live sync back to the Markdown document.
 * - Uses CM6 `WidgetType.updateDOM` so live typing in Monaco NEVER tears down or
 *   recreates the editor instance.
 */

import { StateEffect, StateField } from '@codemirror/state';
import { EditorView, WidgetType } from '@codemirror/view';
import type { TyporaTheme } from '@/types';
import type { FencedCodeBlock } from '@/editor/livePreview/documentAnalysis';
import { CODE_LANGUAGES, resolveCodeLanguage } from './languages';
import {
  getCachedHighlightedCodeHtml,
  highlightCodeWithVsCode,
  renderPlainCodeLinesHtml,
} from './shikiHighlighter';
import {
  mountMonacoCodeEditor,
  type MonacoCodeEditorHandle,
} from './monacoAdapter';

/**
 * StateEffect + StateField to toggle raw Markdown fence editing (` ```lang ... ``` `)
 * for a specific code block when the user explicitly clicks the `源码` button.
 */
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
 * Computes a safe Markdown fenced code block string preserving indentation,
 * fence character, and automatically widening fence length if `code` itself
 * contains a backtick/tilde run.
 */
export function serializeFencedCodeBlock(
  block: Pick<FencedCodeBlock, 'fenceChar' | 'fenceLen' | 'indentSpaces' | 'language'>,
  nextCode: string,
  overrideLang?: string
): string {
  const indent = block.indentSpaces > 0 ? ' '.repeat(block.indentSpaces) : '';
  const ch = block.fenceChar || '`';
  const lang = (overrideLang !== undefined ? overrideLang : block.language).trim();

  // Ensure closing fence is strictly longer than any matching fence run in `nextCode`
  let fenceLen = Math.max(3, block.fenceLen || 3);
  const runRe = ch === '~' ? /~+/g : /`+/g;
  let m: RegExpExecArray | null;
  while ((m = runRe.exec(nextCode)) !== null) {
    if (m[0].length >= fenceLen) {
      fenceLen = m[0].length + 1;
    }
  }
  const fence = ch.repeat(fenceLen);

  // Strip a single trailing newline only if empty code, otherwise preserve exact lines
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

function isDarkTheme(theme: TyporaTheme): boolean {
  return theme === 'night';
}

function countCodeLines(code: string): number {
  if (!code) return 1;
  return code.split('\n').length;
}

interface VsCodeBlockController {
  view: EditorView;
  card: HTMLElement;
  langSelect: HTMLSelectElement;
  langLabelEl: HTMLElement;
  lineCountEl: HTMLElement;
  lineNumBtn: HTMLButtonElement;
  wrapBtn: HTMLButtonElement;
  editBtn: HTMLButtonElement;
  copyBtn: HTMLButtonElement;
  previewWrap: HTMLElement;
  codeEl: HTMLElement;
  monacoHost: HTMLElement;
  monacoLoadingEl: HTMLElement;
  currentBlock: FencedCodeBlock;
  theme: TyporaTheme;
  showLineNumbers: boolean;
  wordWrap: boolean;
  editing: boolean;
  mountingMonaco: boolean;
  monacoHandle: MonacoCodeEditorHandle | null;
  lastEmittedCode: string | null;
  commitTimer: ReturnType<typeof setTimeout> | null;
  highlightSeq: number;
  outsidePointerHandler: ((e: PointerEvent) => void) | null;
  syncFromMarkdown: (
    nextBlock: FencedCodeBlock,
    nextTheme: TyporaTheme,
    defaultLineNumbers: boolean
  ) => void;
  destroy: () => void;
}

const widgetControllers = new WeakMap<HTMLElement, VsCodeBlockController>();

// Keep user-toggled preferences per-session in memory for crisp UX
const globalWordWrapDefault = false;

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
    const wrap = document.createElement('div');
    wrap.className = 'cm-vs-code-widget';
    wrap.setAttribute('data-code-lang', this.codeBlock.language || 'plaintext');

    const card = document.createElement('div');
    card.className = 'cm-vs-code-card';
    if (this.codeBlock.indentSpaces > 0) {
      card.style.marginLeft = `${Math.min(this.codeBlock.indentSpaces * 8, 96)}px`;
    }
    wrap.appendChild(card);

    // -----------------------------------------------------------------------
    // IDE Header Bar
    // -----------------------------------------------------------------------
    const header = document.createElement('div');
    header.className = 'cm-vs-code-header';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'cm-vs-code-header-left';

    // Interactive Language Picker Pill
    const langWrap = document.createElement('label');
    langWrap.className = 'cm-vs-code-lang-wrap';
    langWrap.title = '切换代码语言（VS Code 语法高亮）';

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

    leftGroup.appendChild(langWrap);
    leftGroup.appendChild(lineCountEl);

    // Right Action Cluster
    const rightGroup = document.createElement('div');
    rightGroup.className = 'cm-vs-code-header-right';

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

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm-vs-code-btn cm-vs-code-btn-edit';
    editBtn.title = '使用 VS Code 编辑器编辑代码（⌘Enter 或 Esc 完成）';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'cm-vs-code-btn cm-vs-code-btn-copy';
    copyBtn.title = '复制代码';
    copyBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span>Copy</span>';

    rightGroup.appendChild(lineNumBtn);
    rightGroup.appendChild(wrapBtn);
    rightGroup.appendChild(rawBtn);
    rightGroup.appendChild(editBtn);
    rightGroup.appendChild(copyBtn);

    header.appendChild(leftGroup);
    header.appendChild(rightGroup);
    card.appendChild(header);

    // -----------------------------------------------------------------------
    // Body: Shiki VS Code Preview + On-Demand Real Monaco Editor Host
    // -----------------------------------------------------------------------
    const body = document.createElement('div');
    body.className = 'cm-vs-code-body';

    const previewWrap = document.createElement('pre');
    previewWrap.className = 'cm-vs-code-preview';
    const codeEl = document.createElement('code');
    codeEl.className = 'cm-vs-code-code';
    previewWrap.appendChild(codeEl);

    const monacoHost = document.createElement('div');
    monacoHost.className = 'cm-vs-code-monaco-host';
    monacoHost.style.display = 'none';

    const monacoLoadingEl = document.createElement('div');
    monacoLoadingEl.className = 'cm-vs-code-loading';
    monacoLoadingEl.style.display = 'none';
    monacoLoadingEl.textContent = '正在加载 VS Code 编辑器…';

    body.appendChild(previewWrap);
    body.appendChild(monacoLoadingEl);
    body.appendChild(monacoHost);
    card.appendChild(body);

    const getStructureFn = this.getStructure;

    const ctrl: VsCodeBlockController = {
      view,
      card,
      langSelect,
      langLabelEl,
      lineCountEl,
      lineNumBtn,
      wrapBtn,
      editBtn,
      copyBtn,
      previewWrap,
      codeEl,
      monacoHost,
      monacoLoadingEl,
      currentBlock: this.codeBlock,
      theme: this.theme,
      showLineNumbers: this.showLineNumbers,
      wordWrap: globalWordWrapDefault,
      editing: false,
      mountingMonaco: false,
      monacoHandle: null,
      lastEmittedCode: null,
      commitTimer: null,
      highlightSeq: 0,
      outsidePointerHandler: null,
      syncFromMarkdown: () => {},
      destroy: () => {},
    };

    const syncLanguageUi = (rawLang: string) => {
      const spec = resolveCodeLanguage(rawLang);
      const normalizedVal = spec.id === 'plaintext' ? '' : spec.id;
      langLabelEl.textContent = rawLang.trim() ? spec.label : 'plain';
      wrap.setAttribute('data-code-lang', normalizedVal || 'plaintext');

      // Add custom option dynamically if the user wrote an uncommon fence tag
      const hasOption = Array.from(langSelect.options).some((o) => o.value === normalizedVal);
      if (!hasOption && normalizedVal) {
        const customOpt = document.createElement('option');
        customOpt.value = normalizedVal;
        customOpt.textContent = spec.label;
        langSelect.appendChild(customOpt);
      }
      langSelect.value = normalizedVal;
    };

    const syncToggleUi = () => {
      lineNumBtn.classList.toggle('is-active', ctrl.showLineNumbers);
      wrapBtn.classList.toggle('is-active', ctrl.wordWrap);
      previewWrap.classList.toggle('has-line-numbers', ctrl.showLineNumbers);
      previewWrap.classList.toggle('is-wrapped', ctrl.wordWrap);
      card.classList.toggle('is-editing', ctrl.editing);

      if (ctrl.editing) {
        editBtn.innerHTML =
          '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg><span>完成</span>';
        editBtn.classList.add('is-active');
      } else {
        editBtn.innerHTML =
          '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg><span>编辑</span>';
        editBtn.classList.remove('is-active');
      }
    };

    const updateLineCount = (code: string) => {
      const n = countCodeLines(code);
      lineCountEl.textContent = `${n} 行`;
    };

    const renderShikiPreview = (code: string, lang: string, theme: TyporaTheme) => {
      const themeKind = isDarkTheme(theme) ? 'dark' : 'light';
      const cached = getCachedHighlightedCodeHtml(code, lang, themeKind);
      if (cached !== null) {
        codeEl.innerHTML = cached;
        return;
      }
      // Instant zero-flicker plain render while Shiki loads the grammar (~15ms)
      codeEl.innerHTML = renderPlainCodeLinesHtml(code);
      const seq = ++ctrl.highlightSeq;
      void highlightCodeWithVsCode(code, lang, themeKind).then((html) => {
        if (seq !== ctrl.highlightSeq || !wrap.isConnected) return;
        codeEl.innerHTML = html;
      });
    };

    const resolveFreshBlock = (): FencedCodeBlock => {
      const structure = getStructureFn(ctrl.view.state);
      if (structure) {
        // Match by startLine first, fallback to nearest block at `from`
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

    const exitMonacoEditing = (focusParentAfter = false) => {
      if (!ctrl.editing && !ctrl.mountingMonaco) return;
      flushCommitNow();

      const latestCode = ctrl.monacoHandle
        ? ctrl.monacoHandle.getValue()
        : ctrl.currentBlock.code;

      if (ctrl.outsidePointerHandler) {
        document.removeEventListener('pointerdown', ctrl.outsidePointerHandler, true);
        ctrl.outsidePointerHandler = null;
      }

      ctrl.editing = false;
      ctrl.mountingMonaco = false;
      if (ctrl.monacoHandle) {
        ctrl.monacoHandle.dispose();
        ctrl.monacoHandle = null;
      }
      ctrl.lastEmittedCode = null;
      monacoHost.style.display = 'none';
      monacoLoadingEl.style.display = 'none';
      monacoHost.innerHTML = '';
      previewWrap.style.display = 'block';
      renderShikiPreview(latestCode, ctrl.currentBlock.language, ctrl.theme);
      updateLineCount(latestCode);
      syncToggleUi();

      if (focusParentAfter) {
        const fresh = resolveFreshBlock();
        const afterPos = Math.min(fresh.to + 1, ctrl.view.state.doc.length);
        ctrl.view.dispatch({ selection: { anchor: afterPos } });
        ctrl.view.focus();
      }
    };

    const enterMonacoEditing = (initialLineNumber?: number) => {
      if (ctrl.editing || ctrl.mountingMonaco) {
        ctrl.monacoHandle?.focus();
        return;
      }
      ctrl.mountingMonaco = true;
      ctrl.editing = true;
      syncToggleUi();

      const fresh = resolveFreshBlock();
      const previewHeight = Math.max(64, Math.min(560, previewWrap.getBoundingClientRect().height));
      previewWrap.style.display = 'none';
      monacoLoadingEl.style.display = 'flex';
      monacoHost.style.display = 'block';
      monacoHost.style.height = `${previewHeight}px`;

      const onOutsidePointerDown = (ev: PointerEvent) => {
        const target = ev.target as HTMLElement | null;
        if (!target) return;
        if (card.contains(target)) return;
        // Never close Monaco when interacting with Monaco's own fixed overflow popups
        if (target.closest('.monaco-editor, .context-view, .monaco-menu-container')) {
          return;
        }
        exitMonacoEditing(false);
      };
      ctrl.outsidePointerHandler = onOutsidePointerDown;
      document.addEventListener('pointerdown', onOutsidePointerDown, true);

      void mountMonacoCodeEditor(monacoHost, {
        value: fresh.code,
        language: fresh.language,
        isDark: isDarkTheme(ctrl.theme),
        showLineNumbers: ctrl.showLineNumbers,
        wordWrap: ctrl.wordWrap,
        initialLineNumber,
        onChange: (nextVal) => {
          updateLineCount(nextVal);
          if (ctrl.commitTimer !== null) {
            clearTimeout(ctrl.commitTimer);
          }
          ctrl.commitTimer = setTimeout(() => {
            ctrl.commitTimer = null;
            commitToMarkdown(nextVal);
          }, 140);
        },
        onExit: () => {
          exitMonacoEditing(true);
        },
      })
        .then((handle) => {
          if (!ctrl.editing || !wrap.isConnected) {
            handle.dispose();
            return;
          }
          ctrl.mountingMonaco = false;
          ctrl.monacoHandle = handle;
          monacoLoadingEl.style.display = 'none';
        })
        .catch(() => {
          exitMonacoEditing(false);
        });
    };

    // -----------------------------------------------------------------------
    // Event Wiring
    // -----------------------------------------------------------------------

    // Isolate mousedown on header buttons from CM6 cursor placement
    header.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });

    langSelect.addEventListener('change', () => {
      const nextLang = langSelect.value;
      flushCommitNow();
      const fresh = resolveFreshBlock();
      const codeNow = ctrl.monacoHandle ? ctrl.monacoHandle.getValue() : fresh.code;
      syncLanguageUi(nextLang);
      ctrl.monacoHandle?.setLanguage(nextLang);
      commitToMarkdown(codeNow, nextLang);
      if (!ctrl.editing) {
        renderShikiPreview(codeNow, nextLang, ctrl.theme);
      }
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
      exitMonacoEditing(false);
      const fresh = resolveFreshBlock();
      ctrl.view.dispatch({
        effects: editRawCodeBlockLineEffect.of(fresh.startLine),
        selection: { anchor: fresh.from },
        scrollIntoView: true,
      });
      ctrl.view.focus();
    });

    editBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (ctrl.editing) {
        exitMonacoEditing(true);
      } else {
        enterMonacoEditing(1);
      }
    });

    copyBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = ctrl.monacoHandle
        ? ctrl.monacoHandle.getValue()
        : resolveFreshBlock().code;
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

    // Preview click vs drag-select:
    // - Dragging selects code cleanly inside the block (Cmd+C ready, zero CM6 bleed!)
    // - Clicking without dragging immediately mounts real VS Code Monaco at that line!
    let pointerDownPos: { x: number; y: number } | null = null;
    previewWrap.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      if (e.button === 0) {
        pointerDownPos = { x: e.clientX, y: e.clientY };
      }
    });

    previewWrap.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (pointerDownPos) {
        const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
        pointerDownPos = null;
        if (dist > 4) return;
      }
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && previewWrap.contains(sel.anchorNode)) {
        return;
      }
      const rect = previewWrap.getBoundingClientRect();
      const relY = Math.max(0, e.clientY - rect.top - 12);
      const clickedLine = Math.max(1, Math.floor(relY / 22) + 1);
      enterMonacoEditing(clickedLine);
    });

    // -----------------------------------------------------------------------
    // Live Sync from Markdown Updates (`updateDOM`)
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
      }

      if (isDarkTheme(nextTheme) !== isDarkTheme(prevTheme)) {
        ctrl.monacoHandle?.setTheme(isDarkTheme(nextTheme));
      }

      if (!ctrl.editing) {
        // Keep default line number setting synced when not overridden mid-edit
        if (ctrl.showLineNumbers !== defaultLineNumbers) {
          ctrl.showLineNumbers = defaultLineNumbers;
          syncToggleUi();
        }
        if (
          nextBlock.code !== prevCode ||
          nextBlock.language !== prevLang ||
          isDarkTheme(nextTheme) !== isDarkTheme(prevTheme)
        ) {
          renderShikiPreview(nextBlock.code, nextBlock.language, nextTheme);
          updateLineCount(nextBlock.code);
        }
      } else if (ctrl.monacoHandle) {
        // Only push external updates (undo / remote sync) into Monaco — never fight active typing
        if (
          nextBlock.code !== ctrl.lastEmittedCode &&
          nextBlock.code !== ctrl.monacoHandle.getValue()
        ) {
          ctrl.monacoHandle.setValue(nextBlock.code);
          updateLineCount(nextBlock.code);
        }
      }
    };

    ctrl.destroy = () => {
      if (ctrl.commitTimer !== null) {
        clearTimeout(ctrl.commitTimer);
        ctrl.commitTimer = null;
      }
      if (ctrl.outsidePointerHandler) {
        document.removeEventListener('pointerdown', ctrl.outsidePointerHandler, true);
        ctrl.outsidePointerHandler = null;
      }
      if (ctrl.monacoHandle) {
        ctrl.monacoHandle.dispose();
        ctrl.monacoHandle = null;
      }
      ctrl.editing = false;
      ctrl.mountingMonaco = false;
    };

    // Initial render
    syncLanguageUi(this.codeBlock.language);
    updateLineCount(this.codeBlock.code);
    syncToggleUi();
    renderShikiPreview(this.codeBlock.code, this.codeBlock.language, this.theme);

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
