/**
 * Structured VS Code Notebook-style Cell Output Panel.
 *
 * Hidden automatically when a cell has no outputs; smoothly opens underneath
 * the editor whenever a registered `CodeRunnerAdapter` emits stdout, stderr,
 * sanitized HTML, images/plots, JSON, or structured error traces.
 */

import DOMPurify from 'dompurify';
import type { CodeCellOutputItem, CodeExecutionStatus } from './types';

export interface CellOutputPanelController {
  root: HTMLElement;
  render: (
    status: CodeExecutionStatus,
    outputs: readonly CodeCellOutputItem[],
    durationMs?: number | null
  ) => void;
}

export function createCellOutputPanel(onClear: () => void): CellOutputPanelController {
  const root = document.createElement('div');
  root.className = 'cm-vs-output-panel';
  root.style.display = 'none';

  const bar = document.createElement('div');
  bar.className = 'cm-vs-output-bar';

  const statusEl = document.createElement('span');
  statusEl.className = 'cm-vs-output-status';

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'cm-vs-code-btn cm-vs-code-btn-subtle';
  clearBtn.textContent = '清空输出';
  clearBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClear();
  });

  bar.appendChild(statusEl);
  bar.appendChild(clearBtn);

  const list = document.createElement('div');
  list.className = 'cm-vs-output-list';

  root.appendChild(bar);
  root.appendChild(list);

  const render = (
    status: CodeExecutionStatus,
    outputs: readonly CodeCellOutputItem[],
    durationMs?: number | null
  ) => {
    const visible = status === 'running' || outputs.length > 0;
    root.style.display = visible ? 'block' : 'none';
    if (!visible) {
      list.innerHTML = '';
      return;
    }

    const durLabel =
      typeof durationMs === 'number' && Number.isFinite(durationMs)
        ? durationMs < 1000
          ? `${Math.round(durationMs)} ms`
          : `${(durationMs / 1000).toFixed(2)} s`
        : '';

    statusEl.className = `cm-vs-output-status is-${status}`;
    if (status === 'running') {
      statusEl.textContent = '运行中…';
    } else if (status === 'error') {
      statusEl.textContent = durLabel ? `运行出错 · ${durLabel}` : '运行出错';
    } else if (status === 'cancelled') {
      statusEl.textContent = '已停止';
    } else {
      statusEl.textContent = durLabel ? `输出 · ${durLabel}` : '输出';
    }

    list.innerHTML = '';
    for (const item of outputs) {
      const row = document.createElement('div');
      row.className = `cm-vs-output-item is-${item.kind}`;

      if (item.kind === 'html' && item.html) {
        row.innerHTML = DOMPurify.sanitize(item.html);
      } else if (item.kind === 'image' && item.imageUrl) {
        const img = document.createElement('img');
        img.src = item.imageUrl;
        img.alt = item.imageAlt || 'Cell output';
        img.className = 'cm-vs-output-img';
        row.appendChild(img);
      } else if (item.kind === 'error') {
        const pre = document.createElement('pre');
        pre.className = 'cm-vs-output-pre is-error';
        pre.textContent = [item.errorName, item.text, item.stack].filter(Boolean).join('\n');
        row.appendChild(pre);
      } else {
        const pre = document.createElement('pre');
        pre.className = 'cm-vs-output-pre';
        pre.textContent = item.text ?? '';
        row.appendChild(pre);
      }
      list.appendChild(row);
    }
  };

  return { root, render };
}
