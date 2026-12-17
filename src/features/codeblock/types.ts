/**
 * Extensible VS Code Code Cell contracts for OhMyMarkdown.
 *
 * Designed after VS Code Notebook Cells / JupyterLab / Quarto:
 * - Single unified editor surface (no jarring read/edit mode switch)
 * - Clean extension points for future multi-language execution runners
 *   (Python/Pyodide/Remote Kernel, JS/TS Sandbox, Shell, SQL, Go/Rust, etc.)
 * - Structured output items (stdout, stderr, rich HTML, image, JSON, error)
 * - Pluggable toolbar actions & cell lifecycle hooks
 */

export type CodeCellOutputKind =
  | 'stdout'
  | 'stderr'
  | 'html'
  | 'image'
  | 'json'
  | 'error';

export interface CodeCellOutputItem {
  id: string;
  kind: CodeCellOutputKind;
  /** Plain text content for stdout / stderr / json / error */
  text?: string;
  /** Sanitized HTML payload for rich tables/charts */
  html?: string;
  /** Image data URL or OSS URL for matplotlib/chart plots */
  imageUrl?: string;
  imageAlt?: string;
  /** Optional error name & stack trace */
  errorName?: string;
  stack?: string;
  timestamp: number;
}

export type CodeExecutionStatus = 'idle' | 'running' | 'success' | 'error' | 'cancelled';

export interface CodeExecutionResult {
  status: Exclude<CodeExecutionStatus, 'idle' | 'running'>;
  outputs: CodeCellOutputItem[];
  durationMs: number;
  exitCode?: number;
}

export interface CodeExecutionRequest {
  cellId: string;
  language: string;
  code: string;
  signal: AbortSignal;
  /** Streaming callback so long-running scripts can emit stdout/plots incrementally */
  onOutput?: (item: CodeCellOutputItem) => void;
}

/**
 * Pluggable execution backend for one or more programming languages.
 * Register via `codeCellRegistry.registerRunner(adapter)`.
 */
export interface CodeRunnerAdapter {
  /** Unique adapter identifier (e.g. `pyodide-python`, `remote-shell`, `js-sandbox`) */
  id: string;
  /** Human-readable name displayed in tooltips / status */
  label: string;
  /** Canonical language IDs handled by this runner (e.g. `['python']`, `['javascript', 'typescript']`) */
  languages: readonly string[];
  /** Higher priority wins when multiple runners support the same language */
  priority?: number;
  /** Execute code and return structured cell outputs */
  execute: (req: CodeExecutionRequest) => Promise<CodeExecutionResult>;
  /** Optional environment teardown / kernel reset */
  reset?: () => Promise<void>;
}

export interface CodeCellContext {
  cellId: string;
  language: string;
  getCode: () => string;
  setCode: (nextCode: string) => void;
  setLanguage: (nextLang: string) => void;
  getExecutionStatus: () => CodeExecutionStatus;
  run: () => Promise<void>;
  cancelRun: () => void;
  clearOutputs: () => void;
}

export interface CodeCellToolbarAction {
  id: string;
  label: string;
  title?: string;
  /** Optional inline SVG markup for icon */
  iconSvg?: string;
  /** Where to place the button in the cell header */
  placement?: 'left' | 'right';
  /** Return false to hide this action for the current cell/language */
  isVisible?: (ctx: CodeCellContext) => boolean;
  /** Return true to highlight button as active */
  isActive?: (ctx: CodeCellContext) => boolean;
  onClick: (ctx: CodeCellContext) => void | Promise<void>;
}

/**
 * Extensible plugin interface for future IDE features (formatters, linters,
 * AI explain/fix buttons, snippet runners, diagnostics, etc.).
 */
export interface CodeCellPlugin {
  id: string;
  name: string;
  toolbarActions?: readonly CodeCellToolbarAction[];
  onCellMount?: (ctx: CodeCellContext) => void | (() => void);
}
