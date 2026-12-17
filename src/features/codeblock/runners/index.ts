/**
 * Code Cell Runner extension entry point.
 *
 * Future language execution engines (e.g. Pyodide Python, sandboxed JS/TS,
 * DuckDB SQL, remote container runners for Go/Rust/C++/Shell) register here
 * using `codeCellRegistry.registerRunner(...)`.
 */

export { codeCellRegistry } from '../registry';
export type {
  CodeExecutionRequest,
  CodeExecutionResult,
  CodeExecutionStatus,
  CodeCellOutputItem,
  CodeRunnerAdapter,
} from '../types';
