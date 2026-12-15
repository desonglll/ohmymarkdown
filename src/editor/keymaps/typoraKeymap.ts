import { EditorSelection, Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap, type KeyBinding } from '@codemirror/view';
import type { EditorActionId } from '@/types';
import {
  handleListIndent,
  handleMoveSubtree,
  handleSmartBackspace,
  handleSmartEnter,
  handleSmartSoftBreak,
} from './listEngine';
import { toggleListFoldAtCursor } from '@/editor/livePreview/listFolding';
import { matchTyporaDomShortcut } from './platformKeys';

export {
  handleListIndent,
  handleMoveSubtree,
  handleSmartBackspace,
  handleSmartEnter,
  handleSmartSoftBreak,
};

export interface TyporaKeymapCallbacks {
  onAction: (action: EditorActionId) => void;
  autoPair?: boolean;
  emacsMode?: boolean;
}

const WRAP_CHARS = new Set(['*', '_', '`', '~', '=', '$']);

const autoPairExtension: Extension = EditorView.inputHandler.of(
  (view, from, to, text) => {
    if (view.composing) return false;
    if (text.length !== 1) return false;

    // Wrap non-empty selection when typing Markdown emphasis/code/math delimiters
    if (from < to && WRAP_CHARS.has(text)) {
      const selected = view.state.doc.sliceString(from, to);
      view.dispatch({
        changes: { from, to, insert: `${text}${selected}${text}` },
        selection: EditorSelection.range(from + 1, to + 1),
      });
      return true;
    }

    // Auto-close double markers (** / ~~ / ==) when typing the 2nd char at a boundary
    if (from === to && (text === '*' || text === '~' || text === '=')) {
      const prevChar = from > 0 ? view.state.doc.sliceString(from - 1, from) : '';
      const prevPrev = from > 1 ? view.state.doc.sliceString(from - 2, from - 1) : '';
      const nextChar =
        to < view.state.doc.length ? view.state.doc.sliceString(to, to + 1) : '';

      if (
        prevChar === text &&
        prevPrev !== text &&
        (nextChar === '' || nextChar === ' ' || nextChar === '\n' || nextChar === '\t')
      ) {
        view.dispatch({
          changes: { from, to, insert: `${text}${text}${text}` },
          selection: EditorSelection.cursor(from + 1),
        });
        return true;
      }
    }

    return false;
  }
);

/**
 * Creates the complete Typora keyboard shortcut extension + Typora-grade Markdown list/quote
 * editing engine (Smart Enter, Shift+Enter soft break, Tab/Shift+Tab nesting & auto-renumbering,
 * Smart Backspace marker removal/outdent) + optional selection-wrapping auto-pair handler.
 */
export function createTyporaKeymapExtension(
  callbacks: TyporaKeymapCallbacks
): Extension {
  // Physical event.code-based shortcut handler:
  // - 100% immune to macOS Option dead-keys (⌘⌥1 -> "¡", ⌥⇧F -> "Ï", ⌘⌥T -> "†")
  // - Strictly separates macOS ⌘ from Ctrl (Emacs) and respects Windows Emacs mode
  // - Guards IME composition and prevents browser-reserved actions cleanly
  const domShortcutHandler = Prec.high(
    EditorView.domEventHandlers({
      keydown(event) {
        const action = matchTyporaDomShortcut(event, {
          emacsMode: callbacks.emacsMode,
        });
        if (!action) return false;
        event.preventDefault();
        event.stopPropagation();
        callbacks.onAction(action);
        return true;
      },
    })
  );

  const structuralBindings: KeyBinding[] = [
    // Typora + Mubu Outliner Smart Enter, Shift+Enter, Tab/Shift-Tab, Backspace,
    // Subtree Move (Alt+Up/Down) & Tree Fold/Unfold (Cmd+. / Ctrl+.)
    { key: 'Enter', run: (view) => handleSmartEnter(view) },
    { key: 'Shift-Enter', run: (view) => handleSmartSoftBreak(view) },
    { key: 'Tab', run: (view) => handleListIndent(view, false) },
    { key: 'Shift-Tab', run: (view) => handleListIndent(view, true) },
    { key: 'Backspace', run: (view) => handleSmartBackspace(view) },
    { key: 'Alt-ArrowUp', run: (view) => handleMoveSubtree(view, 'up') },
    { key: 'Alt-ArrowDown', run: (view) => handleMoveSubtree(view, 'down') },
    { key: 'Mod-.', run: (view) => toggleListFoldAtCursor(view) },
  ];

  const extensions: Extension[] = [
    domShortcutHandler,
    Prec.highest(keymap.of(structuralBindings)),
  ];
  if (callbacks.autoPair !== false) {
    extensions.push(autoPairExtension);
  }
  return extensions;
}
