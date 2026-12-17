/**
 * Central extensible registry for Code Cell runners & plugins.
 *
 * Adding multi-language execution later (e.g. Python via Pyodide or remote sandbox,
 * JavaScript/TypeScript WebWorker, Shell via backend runner, SQL via DuckDB-WASM)
 * requires ONLY registering an adapter here — zero edits to the editor widget!
 *
 * Example:
 *   codeCellRegistry.registerRunner({
 *     id: 'python-pyodide',
 *     label: 'Python (Pyodide)',
 *     languages: ['python'],
 *     execute: async ({ code, signal, onOutput }) => { ... },
 *   });
 */

import { resolveCodeLanguage } from './languages';
import type {
  CodeCellContext,
  CodeCellPlugin,
  CodeCellToolbarAction,
  CodeRunnerAdapter,
} from './types';

type RegistryListener = () => void;

export class CodeCellRegistry {
  private readonly runners = new Map<string, CodeRunnerAdapter>();
  private readonly plugins = new Map<string, CodeCellPlugin>();
  private readonly listeners = new Set<RegistryListener>();

  subscribe(listener: RegistryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  registerRunner(adapter: CodeRunnerAdapter): () => void {
    this.runners.set(adapter.id, adapter);
    this.notify();
    return () => {
      if (this.runners.get(adapter.id) === adapter) {
        this.runners.delete(adapter.id);
        this.notify();
      }
    };
  }

  unregisterRunner(id: string): void {
    if (this.runners.delete(id)) {
      this.notify();
    }
  }

  /**
   * Returns the highest-priority registered runner supporting `rawLang`, or `null`
   * if no execution backend is registered for that language yet.
   */
  getRunnerForLanguage(rawLang: string): CodeRunnerAdapter | null {
    const spec = resolveCodeLanguage(rawLang);
    const candidates: CodeRunnerAdapter[] = [];
    for (const runner of this.runners.values()) {
      const normalized = runner.languages.map((l) => resolveCodeLanguage(l).id);
      if (normalized.includes(spec.id) || runner.languages.includes('*')) {
        candidates.push(runner);
      }
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    return candidates[0];
  }

  listRunners(): CodeRunnerAdapter[] {
    return Array.from(this.runners.values());
  }

  registerPlugin(plugin: CodeCellPlugin): () => void {
    this.plugins.set(plugin.id, plugin);
    this.notify();
    return () => {
      if (this.plugins.get(plugin.id) === plugin) {
        this.plugins.delete(plugin.id);
        this.notify();
      }
    };
  }

  unregisterPlugin(id: string): void {
    if (this.plugins.delete(id)) {
      this.notify();
    }
  }

  listPlugins(): CodeCellPlugin[] {
    return Array.from(this.plugins.values());
  }

  getToolbarActions(ctx: CodeCellContext): CodeCellToolbarAction[] {
    const actions: CodeCellToolbarAction[] = [];
    for (const plugin of this.plugins.values()) {
      if (!plugin.toolbarActions) continue;
      for (const action of plugin.toolbarActions) {
        if (!action.isVisible || action.isVisible(ctx)) {
          actions.push(action);
        }
      }
    }
    return actions;
  }
}

export const codeCellRegistry = new CodeCellRegistry();
