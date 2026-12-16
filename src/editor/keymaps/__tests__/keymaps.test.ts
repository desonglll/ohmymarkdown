import { describe, expect, test } from 'bun:test';
import { history } from '@codemirror/commands';
import {
  EditorSelection,
  EditorState,
  Transaction,
  type TransactionSpec,
} from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { EditorActionId, EmacsStatusState } from '@/types';
import {
  createLivePreviewExtension,
  createMarkdownLanguageSupport,
  isListLineFolded,
  toggleListFoldAtCursor,
} from '@/editor/livePreview';
import { keymap as cmKeymap } from '@codemirror/view';
import { defaultKeymap } from '@codemirror/commands';
import { createTyporaKeymapExtension } from '../typoraKeymap';
import { findNotesCommentRange, parseDocumentNotes } from '@/editor/notes/noteStore';
import {
  COMMAND_REGISTRY,
  KillRing,
  emacsDecorationsExtension,
  emacsMinibufferController,
  emacsStateField,
  executeEditorAction,
  findAllMatches,
  formatPrefixDisplay,
  formatShortcut,
  getActionShortcutLabel,
  handleEmacsKeyEvent,
  handleListIndent,
  handleMoveSubtree,
  handleSmartBackspace,
  handleSmartEnter,
  handleSmartSoftBreak,
  insertMarkdownTable,
  matchTyporaDomShortcut,
  normalizeEmacsKey,
  renumberListLines,
  searchCommands,
  type EmacsCallbacks,
  type EmacsViewLike,
} from '../index';

function createHeadlessView(
  doc: string,
  anchor = 0,
  head = anchor,
  withEmacs = false
): EmacsViewLike & { text: () => string; cursor: () => number; sel: () => { from: number; to: number } } {
  const extensions = [history()];
  if (withEmacs) {
    extensions.push(emacsStateField, emacsDecorationsExtension);
  }

  let state = EditorState.create({
    doc,
    selection: EditorSelection.single(anchor, head),
    extensions,
  });

  const dispatch = ((...args: unknown[]) => {
    if (args.length === 1 && args[0] instanceof Transaction) {
      state = args[0].state;
      return;
    }
    if (args.length === 1 && Array.isArray(args[0])) {
      const trs = args[0] as readonly Transaction[];
      if (trs.length > 0) state = trs[trs.length - 1].state;
      return;
    }
    const tr = state.update(...(args as TransactionSpec[]));
    state = tr.state;
  }) as EditorView['dispatch'];

  const view: EmacsViewLike & {
    text: () => string;
    cursor: () => number;
    sel: () => { from: number; to: number };
  } = {
    get state() {
      return state;
    },
    dispatch,
    text: () => state.doc.toString(),
    cursor: () => state.selection.main.head,
    sel: () => ({
      from: state.selection.main.from,
      to: state.selection.main.to,
    }),
  };

  return view;
}

function makeKeyEvent(
  init: Partial<{
    key: string;
    code: string;
    ctrlKey: boolean;
    altKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  }>
): KeyboardEvent {
  return {
    key: init.key ?? '',
    code: init.code ?? '',
    ctrlKey: init.ctrlKey ?? false,
    altKey: init.altKey ?? false,
    metaKey: init.metaKey ?? false,
    shiftKey: init.shiftKey ?? false,
  } as KeyboardEvent;
}

function createCallbacks() {
  const actions: EditorActionId[] = [];
  const statuses: EmacsStatusState[] = [];
  let commandPaletteOpened = 0;
  let shortcutsOpened = 0;
  let bufferSwitched = 0;

  const callbacks: EmacsCallbacks = {
    onStatusChange: (s) => statuses.push(s),
    onOpenCommandPalette: () => {
      commandPaletteOpened++;
    },
    onOpenShortcuts: () => {
      shortcutsOpened++;
    },
    onAction: (a) => actions.push(a),
    onSwitchBuffer: () => {
      bufferSwitched++;
    },
  };

  return {
    callbacks,
    actions,
    statuses,
    get commandPaletteOpened() {
      return commandPaletteOpened;
    },
    get shortcutsOpened() {
      return shortcutsOpened;
    },
    get bufferSwitched() {
      return bufferSwitched;
    },
  };
}

describe('KillRing', () => {
  test('push, consecutive append, prepend, yank, and yankPop rotation', () => {
    const ring = new KillRing(60);
    expect(ring.current()).toBeNull();
    expect(ring.yankPop()).toBeNull();

    ring.push('first');
    ring.push('second');
    ring.push('third');
    expect(ring.size).toBe(3);
    expect(ring.current()).toBe('third');

    // Consecutive C-k appends to top entry
    ring.push('\nmore', true);
    expect(ring.size).toBe(3);
    expect(ring.current()).toBe('third\nmore');

    // Backward kill prepend
    ring.push('pre-', false, true);
    expect(ring.current()).toBe('pre-third\nmore');

    // M-y rotation cycles through entries and wraps around
    expect(ring.yankPop()).toBe('second');
    expect(ring.yankPop()).toBe('first');
    expect(ring.yankPop()).toBe('pre-third\nmore');

    // Fresh C-y resets pointer to top
    expect(ring.yank()).toBe('pre-third\nmore');
  });

  test('enforces max capacity of 60 entries', () => {
    const ring = new KillRing(60);
    for (let i = 1; i <= 75; i++) {
      ring.push(`item-${i}`);
    }
    expect(ring.size).toBe(60);
    expect(ring.current()).toBe('item-75');
    expect(ring.all()[59]).toBe('item-16');
  });
});

describe('Markdown Inline Formatting Commands', () => {
  test('format.bold wraps, toggles off, and handles empty cursor / word auto-wrap', () => {
    // Wrap selection
    const v1 = createHeadlessView('Hello world', 0, 5);
    executeEditorAction(v1, 'format.bold');
    expect(v1.text()).toBe('**Hello** world');
    expect(v1.sel()).toEqual({ from: 2, to: 7 });

    // Toggle off
    executeEditorAction(v1, 'format.bold');
    expect(v1.text()).toBe('Hello world');
    expect(v1.sel()).toEqual({ from: 0, to: 5 });

    // Auto-wrap word at caret
    const v2 = createHeadlessView('Hello world', 2);
    executeEditorAction(v2, 'format.bold');
    expect(v2.text()).toBe('**Hello** world');
    executeEditorAction(v2, 'format.bold');
    expect(v2.text()).toBe('Hello world');

    // Empty cursor inserts pair and toggles off
    const v3 = createHeadlessView('Hello ', 6);
    executeEditorAction(v3, 'format.bold');
    expect(v3.text()).toBe('Hello ****');
    expect(v3.cursor()).toBe(8);
    executeEditorAction(v3, 'format.bold');
    expect(v3.text()).toBe('Hello ');
    expect(v3.cursor()).toBe(6);
  });

  test('format.italic works cleanly inside bold without stripping bold markers', () => {
    const v = createHeadlessView('**bold**', 2, 6);
    executeEditorAction(v, 'format.italic');
    expect(v.text()).toBe('***bold***');
    executeEditorAction(v, 'format.italic');
    expect(v.text()).toBe('**bold**');
  });

  test('format.highlight, format.underline, format.link, and format.clear', () => {
    const v = createHeadlessView('important note', 0, 9);
    executeEditorAction(v, 'format.highlight');
    expect(v.text()).toBe('==important== note');
    executeEditorAction(v, 'format.highlight');
    expect(v.text()).toBe('important note');

    executeEditorAction(v, 'format.link');
    expect(v.text()).toBe('[important](url) note');
    // `url` should be selected
    expect(v.text().slice(v.sel().from, v.sel().to)).toBe('url');

    const vClear = createHeadlessView('**Bold** ==mark== `code` [link](https://a.b) <u>u</u>', 0);
    executeEditorAction(vClear, 'format.clear');
    expect(vClear.text()).toBe('Bold mark code link u');
  });
});

describe('Markdown Block Transforms & Table Insertion', () => {
  test('block.h1..h3, toggle off, headingIncrease, headingDecrease', () => {
    const v = createHeadlessView('Title line', 0);
    executeEditorAction(v, 'block.h1');
    expect(v.text()).toBe('# Title line');

    // Switch to H3
    executeEditorAction(v, 'block.h3');
    expect(v.text()).toBe('### Title line');

    // Toggle H3 off -> paragraph
    executeEditorAction(v, 'block.h3');
    expect(v.text()).toBe('Title line');

    // headingIncrease: Paragraph -> H1
    executeEditorAction(v, 'block.headingIncrease');
    expect(v.text()).toBe('# Title line');

    // headingDecrease: H1 -> H2 -> H3
    executeEditorAction(v, 'block.headingDecrease');
    expect(v.text()).toBe('## Title line');
    executeEditorAction(v, 'block.headingDecrease');
    expect(v.text()).toBe('### Title line');

    // headingIncrease: H3 -> H2
    executeEditorAction(v, 'block.headingIncrease');
    expect(v.text()).toBe('## Title line');
  });

  test('block.taskList toggles multi-line selections cleanly', () => {
    const v = createHeadlessView('First\nSecond\nThird', 0, 18);
    executeEditorAction(v, 'block.taskList');
    expect(v.text()).toBe('- [ ] First\n- [ ] Second\n- [ ] Third');

    // Toggle back off
    v.dispatch({ selection: EditorSelection.single(0, v.text().length) });
    executeEditorAction(v, 'block.taskList');
    expect(v.text()).toBe('First\nSecond\nThird');
  });

  test('insertMarkdownTable generates aligned GFM table and selects first header', () => {
    const v = createHeadlessView('', 0);
    insertMarkdownTable(v, 3, 3);
    const lines = v.text().trim().split('\n');
    expect(lines.length).toBe(4); // header + separator + 2 body rows
    expect(lines[0]).toBe('| Header 1 | Header 2 | Header 3 |');
    expect(lines[1]).toBe('| -------- | -------- | -------- |');
    expect(lines[2]).toContain('Cell 1,1');
    expect(lines[3]).toContain('Cell 2,3');
    expect(v.text().slice(v.sel().from, v.sel().to)).toBe('Header 1');
  });

  test('smart Enter continues lists and exits on empty item; Tab indents list', () => {
    const v = createHeadlessView('1. First item', 13);
    expect(handleSmartEnter(v)).toBe(true);
    expect(v.text()).toBe('1. First item\n2. ');

    // Pressing Enter again on empty `2. ` exits list
    expect(handleSmartEnter(v)).toBe(true);
    expect(v.text()).toBe('1. First item\n');

    // Tab indents bullet list and Shift-Tab outdents
    const v2 = createHeadlessView('- item', 6);
    expect(handleListIndent(v2, false)).toBe(true);
    expect(v2.text()).toBe('  - item');
    expect(handleListIndent(v2, true)).toBe(true);
    expect(v2.text()).toBe('- item');
  });
});

describe('Emacs Engine State Transitions & Keybindings', () => {
  test('macOS Alt/Meta event.code normalization', () => {
    expect(
      normalizeEmacsKey(makeKeyEvent({ altKey: true, key: 'ƒ', code: 'KeyF' }))
    ).toBe('M-f');
    expect(
      normalizeEmacsKey(
        makeKeyEvent({ altKey: true, shiftKey: true, key: '¯', code: 'Comma' })
      )
    ).toBe('M-<');
    expect(
      normalizeEmacsKey(
        makeKeyEvent({ altKey: true, shiftKey: true, key: '˘', code: 'Period' })
      )
    ).toBe('M->');
    expect(
      normalizeEmacsKey(
        makeKeyEvent({ altKey: true, shiftKey: true, key: 'ﬁ', code: 'Digit5' })
      )
    ).toBe('M-%');
    expect(
      normalizeEmacsKey(makeKeyEvent({ ctrlKey: true, key: ' ', code: 'Space' }))
    ).toBe('C-Space');
    // Cmd/Meta keys must not be captured by Emacs
    expect(
      normalizeEmacsKey(makeKeyEvent({ metaKey: true, key: 'c', code: 'KeyC' }))
    ).toBeNull();
  });

  test('C-Space sets mark, C-f extends region, C-w kills, C-y yanks, M-y cycles kill ring', () => {
    const v = createHeadlessView('alpha beta gamma', 0, 0, true);
    const { callbacks } = createCallbacks();
    const ring = new KillRing(60);

    // Pre-populate an older kill so M-y has something to cycle to
    ring.push('OLDER');

    // C-Space sets mark at 0
    expect(
      handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'Space', key: ' ' }), callbacks, ring)
    ).toBe(true);
    expect(v.state.field(emacsStateField).markActive).toBe(true);
    expect(v.state.field(emacsStateField).mark).toBe(0);

    // M-f moves forward one word ("alpha") while extending region
    expect(
      handleEmacsKeyEvent(v, makeKeyEvent({ altKey: true, code: 'KeyF', key: 'ƒ' }), callbacks, ring)
    ).toBe(true);
    expect(v.sel()).toEqual({ from: 0, to: 5 });

    // C-w kills "alpha"
    expect(
      handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'KeyW', key: 'w' }), callbacks, ring)
    ).toBe(true);
    expect(v.text()).toBe(' beta gamma');
    expect(v.state.field(emacsStateField).markActive).toBe(false);
    expect(ring.current()).toBe('alpha');

    // C-y yanks "alpha" back
    expect(
      handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'KeyY', key: 'y' }), callbacks, ring)
    ).toBe(true);
    expect(v.text()).toBe('alpha beta gamma');

    // M-y replaces yanked "alpha" in-place with "OLDER"
    expect(
      handleEmacsKeyEvent(v, makeKeyEvent({ altKey: true, code: 'KeyY', key: '¥' }), callbacks, ring)
    ).toBe(true);
    expect(v.text()).toBe('OLDER beta gamma');
  });

  test('consecutive C-k kills append into a single kill ring entry', () => {
    const v = createHeadlessView('line1\nline2\nline3', 0, 0, true);
    const { callbacks } = createCallbacks();
    const ring = new KillRing(60);

    const ck = makeKeyEvent({ ctrlKey: true, code: 'KeyK', key: 'k' });
    handleEmacsKeyEvent(v, ck, callbacks, ring); // kills "line1"
    handleEmacsKeyEvent(v, ck, callbacks, ring); // kills "\n"
    handleEmacsKeyEvent(v, ck, callbacks, ring); // kills "line2"

    expect(v.text()).toBe('\nline3');
    expect(ring.size).toBe(1);
    expect(ring.current()).toBe('line1\nline2');
  });

  test('C-u universal argument (4 -> 16, digits -> 7) and C-g quit', () => {
    const v = createHeadlessView('abcdefghijklmno', 0, 0, true);
    const { callbacks } = createCallbacks();
    const ring = new KillRing(60);

    const cu = makeKeyEvent({ ctrlKey: true, code: 'KeyU', key: 'u' });
    handleEmacsKeyEvent(v, cu, callbacks, ring);
    expect(v.state.field(emacsStateField).universalArg).toBe(4);
    expect(formatPrefixDisplay(v.state.field(emacsStateField))).toBe('C-u 4');

    handleEmacsKeyEvent(v, cu, callbacks, ring);
    expect(v.state.field(emacsStateField).universalArg).toBe(16);

    // C-g cancels universal arg and sets Quit message
    handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'KeyG', key: 'g' }), callbacks, ring);
    expect(v.state.field(emacsStateField).universalArg).toBeNull();
    expect(v.state.field(emacsStateField).message).toBe('Quit');

    // C-u 7 C-f moves cursor 7 chars forward
    handleEmacsKeyEvent(v, cu, callbacks, ring);
    handleEmacsKeyEvent(v, makeKeyEvent({ code: 'Digit7', key: '7' }), callbacks, ring);
    expect(v.state.field(emacsStateField).universalArg).toBe(7);

    handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'KeyF', key: 'f' }), callbacks, ring);
    expect(v.cursor()).toBe(7);
    expect(v.state.field(emacsStateField).universalArg).toBeNull();
  });

  test('isearch (C-s / C-r), C-g origin restore, goto-line (M-g g), and M-% query-replace', () => {
    const v = createHeadlessView('foo bar Foo baz foo', 0, 0, true);
    const { callbacks } = createCallbacks();
    const ring = new KillRing(60);

    // Smart-case search: lowercase matches all 3, uppercase matches only 1
    expect(findAllMatches('foo bar Foo baz foo', 'foo').length).toBe(3);
    expect(findAllMatches('foo bar Foo baz foo', 'Foo').length).toBe(1);

    // Start isearch-forward
    handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'KeyS', key: 's' }), callbacks, ring);
    expect(v.state.field(emacsStateField).minibufferMode).toBe('isearch-forward');

    emacsMinibufferController.updateQuery(v, 'foo');
    expect(v.state.field(emacsStateField).isearchMatches.length).toBe(3);
    expect(v.state.field(emacsStateField).isearchIndex).toBe(0);

    // C-s jumps to next match
    handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'KeyS', key: 's' }), callbacks, ring);
    expect(v.state.field(emacsStateField).isearchIndex).toBe(1);
    expect(v.sel()).toEqual({ from: 8, to: 11 });

    // C-g cancels isearch and restores cursor to origin (0)
    handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'KeyG', key: 'g' }), callbacks, ring);
    expect(v.state.field(emacsStateField).minibufferMode).toBe('none');
    expect(v.cursor()).toBe(0);

    // M-% query-replace: replace first ("y"), skip second ("n"), replace all remaining ("!")
    handleEmacsKeyEvent(
      v,
      makeKeyEvent({ altKey: true, shiftKey: true, code: 'Digit5', key: '%' }),
      callbacks,
      ring
    );
    expect(v.state.field(emacsStateField).minibufferMode).toBe('query-replace-find');
    emacsMinibufferController.submit(v, 'foo');
    expect(v.state.field(emacsStateField).minibufferMode).toBe('query-replace-with');
    emacsMinibufferController.submit(v, 'qux');
    expect(v.state.field(emacsStateField).minibufferMode).toBe('query-replace-confirm');

    emacsMinibufferController.confirmReplace(v, 'yes');
    emacsMinibufferController.confirmReplace(v, 'no');
    emacsMinibufferController.confirmReplace(v, 'all');
    expect(v.text()).toBe('qux bar Foo baz qux');
    expect(v.state.field(emacsStateField).minibufferMode).toBe('none');

    // M-g g goto-line
    const vLines = createHeadlessView('l1\nl2\nl3\nl4', 0, 0, true);
    handleEmacsKeyEvent(vLines, makeKeyEvent({ altKey: true, code: 'KeyG', key: '©' }), callbacks, ring);
    handleEmacsKeyEvent(vLines, makeKeyEvent({ code: 'KeyG', key: 'g' }), callbacks, ring);
    expect(vLines.state.field(emacsStateField).minibufferMode).toBe('goto-line');
    emacsMinibufferController.submit(vLines, '3');
    expect(vLines.state.doc.lineAt(vLines.cursor()).number).toBe(3);
  });

  test('prefix callbacks: M-x, C-h b, C-x C-s, C-x b, and C-l recenter cycle', () => {
    const v = createHeadlessView('hello world', 0, 0, true);
    const tracker = createCallbacks();
    const ring = new KillRing(60);

    // M-x -> command palette
    handleEmacsKeyEvent(v, makeKeyEvent({ altKey: true, code: 'KeyX', key: '≈' }), tracker.callbacks, ring);
    expect(tracker.commandPaletteOpened).toBe(1);

    // C-h b -> shortcuts modal
    handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'KeyH', key: 'h' }), tracker.callbacks, ring);
    expect(v.state.field(emacsStateField).prefix).toBe('C-h');
    handleEmacsKeyEvent(v, makeKeyEvent({ code: 'KeyB', key: 'b' }), tracker.callbacks, ring);
    expect(tracker.shortcutsOpened).toBe(1);

    // C-x C-s -> file.save
    handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'KeyX', key: 'x' }), tracker.callbacks, ring);
    handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'KeyS', key: 's' }), tracker.callbacks, ring);
    expect(tracker.actions).toContain('file.save');

    // C-x b -> switch buffer
    handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, code: 'KeyX', key: 'x' }), tracker.callbacks, ring);
    handleEmacsKeyEvent(v, makeKeyEvent({ code: 'KeyB', key: 'b' }), tracker.callbacks, ring);
    expect(tracker.bufferSwitched).toBe(1);

    // C-l cycles center -> top -> bottom -> center
    const cl = makeKeyEvent({ ctrlKey: true, code: 'KeyL', key: 'l' });
    handleEmacsKeyEvent(v, cl, tracker.callbacks, ring);
    expect(v.state.field(emacsStateField).recenterStep).toBe(0);
    handleEmacsKeyEvent(v, cl, tracker.callbacks, ring);
    expect(v.state.field(emacsStateField).recenterStep).toBe(1);
    handleEmacsKeyEvent(v, cl, tracker.callbacks, ring);
    expect(v.state.field(emacsStateField).recenterStep).toBe(2);
    handleEmacsKeyEvent(v, cl, tracker.callbacks, ring);
    expect(v.state.field(emacsStateField).recenterStep).toBe(0);
  });

  test('editing helpers: C-t, M-t, M-u, M-l, M-c, C-o, M-\\, and C-/ undo', () => {
    const { callbacks } = createCallbacks();
    const ring = new KillRing(60);

    // C-t transpose chars
    const v1 = createHeadlessView('ab', 1, 1, true);
    handleEmacsKeyEvent(v1, makeKeyEvent({ ctrlKey: true, code: 'KeyT', key: 't' }), callbacks, ring);
    expect(v1.text()).toBe('ba');

    // C-/ undo restores 'ab'
    handleEmacsKeyEvent(v1, makeKeyEvent({ ctrlKey: true, code: 'Slash', key: '/' }), callbacks, ring);
    expect(v1.text()).toBe('ab');

    // M-t transpose words
    const v2 = createHeadlessView('hello world', 5, 5, true);
    handleEmacsKeyEvent(v2, makeKeyEvent({ altKey: true, code: 'KeyT', key: '†' }), callbacks, ring);
    expect(v2.text()).toBe('world hello');

    // M-u / M-l / M-c
    const v3 = createHeadlessView('hello WORLD test', 0, 0, true);
    handleEmacsKeyEvent(v3, makeKeyEvent({ altKey: true, code: 'KeyU', key: 'u' }), callbacks, ring);
    expect(v3.text()).toBe('HELLO WORLD test');
    handleEmacsKeyEvent(v3, makeKeyEvent({ altKey: true, code: 'KeyL', key: 'l' }), callbacks, ring);
    expect(v3.text()).toBe('HELLO world test');
    handleEmacsKeyEvent(v3, makeKeyEvent({ altKey: true, code: 'KeyC', key: 'c' }), callbacks, ring);
    expect(v3.text()).toBe('HELLO world Test');

    // C-o open line without moving cursor
    const v4 = createHeadlessView('abc', 1, 1, true);
    handleEmacsKeyEvent(v4, makeKeyEvent({ ctrlKey: true, code: 'KeyO', key: 'o' }), callbacks, ring);
    expect(v4.text()).toBe('a\nbc');
    expect(v4.cursor()).toBe(1);

    // M-\ delete horizontal space
    const v5 = createHeadlessView('foo   \t  bar', 5, 5, true);
    handleEmacsKeyEvent(v5, makeKeyEvent({ altKey: true, code: 'Backslash', key: '\\' }), callbacks, ring);
    expect(v5.text()).toBe('foobar');
  });
});

describe('Shortcut & Command Registry', () => {
  test('contains Typora, Theme, View, and Emacs commands and supports search', () => {
    expect(COMMAND_REGISTRY.length).toBeGreaterThan(60);
    expect(searchCommands('kill-line').some((c) => c.emacsShortcut === 'C-k')).toBe(true);
    expect(searchCommands('source-mode').some((c) => c.id === 'view.toggleSourceMode')).toBe(true);
    expect(searchCommands('github').some((c) => c.id === 'theme.github')).toBe(true);
  });
});

describe('macOS / Windows Browser-Safe Shortcut Adaptation & Emacs ESC Prefix', () => {
  test('formats canonical shortcuts natively for macOS vs Windows/Linux', () => {
    expect(formatShortcut('Mod-Alt-1', true)).toBe('⌥⌘1');
    expect(formatShortcut('Mod-Alt-1', false)).toBe('Ctrl+Alt+1');
    expect(formatShortcut('Mod-Shift-p', true)).toBe('⇧⌘P');
    expect(formatShortcut('Mod-Shift-p', false)).toBe('Ctrl+Shift+P');
    expect(formatShortcut('Alt-Shift-f', true)).toBe('⌥⇧F');
    expect(formatShortcut('Alt-Shift-f', false)).toBe('Alt+Shift+F');
    expect(getActionShortcutLabel('edit.redo', true)).toBe('⇧⌘Z');
    expect(getActionShortcutLabel('edit.redo', false)).toBe('Ctrl+Y');
  });

  test('resolves macOS Option dead-keys via event.code and isolates Ctrl for Emacs', () => {
    // macOS Cmd+Opt+1 produces "¡" as key, must still trigger block.h1
    expect(
      matchTyporaDomShortcut(
        makeKeyEvent({ metaKey: true, altKey: true, code: 'Digit1', key: '¡' }),
        { isMac: true, emacsMode: true }
      )
    ).toBe('block.h1');

    // macOS Opt+Shift+F produces "Ï", must still trigger Prettier format.document
    expect(
      matchTyporaDomShortcut(
        makeKeyEvent({ altKey: true, shiftKey: true, code: 'KeyF', key: 'Ï' }),
        { isMac: true, emacsMode: true }
      )
    ).toBe('format.document');

    // macOS Cmd+Opt+T produces "†", triggers table without opening browser new tab
    expect(
      matchTyporaDomShortcut(
        makeKeyEvent({ metaKey: true, altKey: true, code: 'KeyT', key: '†' }),
        { isMac: true, emacsMode: true }
      )
    ).toBe('block.table');

    // On macOS, Ctrl+S belongs strictly to Emacs (NOT file.save)
    expect(
      matchTyporaDomShortcut(
        makeKeyEvent({ ctrlKey: true, code: 'KeyS', key: 's' }),
        { isMac: true, emacsMode: true }
      )
    ).toBeNull();

    // IME composing events never trigger shortcuts
    const imeEvent = {
      ...makeKeyEvent({ metaKey: true, code: 'KeyB', key: 'b' }),
      isComposing: true,
    } as KeyboardEvent;
    expect(matchTyporaDomShortcut(imeEvent, { isMac: true })).toBeNull();
  });

  test('handles Windows Emacs mode cleanly while keeping Ctrl+Alt browser-safe shortcuts active', () => {
    // Windows + Emacs ON: Ctrl+B yields to Emacs backward-char
    expect(
      matchTyporaDomShortcut(
        makeKeyEvent({ ctrlKey: true, code: 'KeyB', key: 'b' }),
        { isMac: false, emacsMode: true }
      )
    ).toBeNull();

    // Windows + Emacs OFF: Ctrl+B triggers format.bold
    expect(
      matchTyporaDomShortcut(
        makeKeyEvent({ ctrlKey: true, code: 'KeyB', key: 'b' }),
        { isMac: false, emacsMode: false }
      )
    ).toBe('format.bold');

    // Windows + Emacs ON: browser-safe Ctrl+Alt+2 / Ctrl+Alt+T / Ctrl+Alt+/ still work!
    expect(
      matchTyporaDomShortcut(
        makeKeyEvent({ ctrlKey: true, altKey: true, code: 'Digit2', key: '2' }),
        { isMac: false, emacsMode: true }
      )
    ).toBe('block.h2');
    expect(
      matchTyporaDomShortcut(
        makeKeyEvent({ ctrlKey: true, altKey: true, code: 'KeyT', key: 't' }),
        { isMac: false, emacsMode: true }
      )
    ).toBe('block.table');
    expect(
      matchTyporaDomShortcut(
        makeKeyEvent({ ctrlKey: true, altKey: true, code: 'Slash', key: '/' }),
        { isMac: false, emacsMode: true }
      )
    ).toBe('view.toggleSourceMode');
  });

  test('Emacs ESC acts as Meta prefix (ESC x -> M-x, ESC f -> M-f) and C-M-w kills region safely', () => {
    const v = createHeadlessView('hello world', 0, 0, true);
    const cb = createCallbacks();
    const { callbacks } = cb;
    const ring = new KillRing(60);

    // ESC then f moves forward word (M-f)
    expect(
      handleEmacsKeyEvent(v, makeKeyEvent({ code: 'Escape', key: 'Escape' }), callbacks, ring)
    ).toBe(true);
    expect(v.state.field(emacsStateField).prefix).toBe('ESC');
    expect(
      handleEmacsKeyEvent(v, makeKeyEvent({ code: 'KeyF', key: 'f' }), callbacks, ring)
    ).toBe(true);
    expect(v.cursor()).toBe(5);
    expect(v.state.field(emacsStateField).prefix).toBe('');

    // ESC then x opens command palette (M-x)
    handleEmacsKeyEvent(v, makeKeyEvent({ code: 'Escape', key: 'Escape' }), callbacks, ring);
    handleEmacsKeyEvent(v, makeKeyEvent({ code: 'KeyX', key: 'x' }), callbacks, ring);
    expect(cb.commandPaletteOpened).toBe(1);

    // M-Space sets mark + C-M-w kills region without closing Windows browser tab
    handleEmacsKeyEvent(v, makeKeyEvent({ altKey: true, code: 'Space', key: ' ' }), callbacks, ring);
    handleEmacsKeyEvent(v, makeKeyEvent({ altKey: true, code: 'KeyF', key: 'f' }), callbacks, ring);
    handleEmacsKeyEvent(v, makeKeyEvent({ ctrlKey: true, altKey: true, code: 'KeyW', key: 'w' }), callbacks, ring);
    expect(v.text()).toBe('hello');
    expect(ring.current()).toBe(' world');
  });

  test('inline formatting trims trailing newline (triple-click selection) and preserves block prefixes', () => {
    // 1. Triple-click selection including trailing "\n" must NEVER bleed ** onto line 2
    const doc1 = '不足之处\n目前最明显的不足是跨数据集泛化。';
    const v1 = createHeadlessView(doc1, 0, '不足之处\n'.length);
    executeEditorAction(v1, 'format.bold');
    expect(v1.text()).toBe('**不足之处**\n目前最明显的不足是跨数据集泛化。');

    // 2. Triple-click on a list item preserves "- " prefix cleanly
    const doc2 = '- 不足之处\n- 第二点';
    const v2 = createHeadlessView(doc2, 0, '- 不足之处\n'.length);
    executeEditorAction(v2, 'format.bold');
    expect(v2.text()).toBe('- **不足之处**\n- 第二点');

    // 3. Multi-line selection wraps each non-empty line independently
    const doc3 = '第一行\n第二行';
    const v3 = createHeadlessView(doc3, 0, doc3.length);
    executeEditorAction(v3, 'format.highlight');
    expect(v3.text()).toBe('==第一行==\n==第二行==');
  });

  test('insertFootnote inserts definition BEFORE trailing typomark:notes comment', () => {
    const notesComment =
      '<!-- typomark:notes [{"id":"n1","quote":"Hello","prefix":"","suffix":" world","comment":"keep me","color":"amber","createdAt":1,"updatedAt":1}] -->';
    const doc = `Hello world\n\n${notesComment}`;
    const v = createHeadlessView(doc, 5, 5);

    executeEditorAction(v, 'block.footnote');
    const result = v.text();

    expect(result).toContain('Hello[^1] world');
    expect(result).toContain('[^1]: Footnote text');
    // Notes comment must remain valid at the trailing end of the document
    const range = findNotesCommentRange(result);
    expect(range !== null).toBe(true);
    expect(result.indexOf('[^1]: Footnote text') < range!.from).toBe(true);
    const parsedNotes = parseDocumentNotes(result);
    expect(parsedNotes.length).toBe(1);
    expect(parsedNotes[0].comment).toBe('keep me');
  });

  test('edit.selectAll and Emacs C-x h select only editable body in Live Preview and full doc in Source Mode', () => {
    const notesComment =
      '<!-- typomark:notes [{"id":"n1","quote":"Body","prefix":"","suffix":"","comment":"note","color":"blue","createdAt":1,"updatedAt":1}] -->';
    const doc = `---\ntitle: Hidden\n---\nBody content\n\n${notesComment}`;

    // 1. Source Mode (no blockWidgetsField) -> selects full document [0, doc.length]
    const sourceView = createHeadlessView(doc, 0, 0, true);
    executeEditorAction(sourceView, 'edit.selectAll');
    expect(sourceView.sel()).toEqual({ from: 0, to: doc.length });

    // 2. Live Preview Mode (with blockWidgetsField) -> selects editable body only
    let liveState = EditorState.create({
      doc,
      selection: EditorSelection.cursor(22),
      extensions: [createLivePreviewExtension(), emacsStateField],
    });
    const liveDispatch = ((...args: unknown[]) => {
      if (args.length === 1 && args[0] instanceof Transaction) {
        liveState = args[0].state;
        return;
      }
      if (args.length === 1 && Array.isArray(args[0])) {
        const trs = args[0] as readonly Transaction[];
        if (trs.length > 0) liveState = trs[trs.length - 1].state;
        return;
      }
      liveState = liveState.update(...(args as TransactionSpec[])).state;
    }) as EditorView['dispatch'];

    const liveView: EmacsViewLike = {
      get state() {
        return liveState;
      },
      dispatch: liveDispatch,
    };

    executeEditorAction(liveView, 'edit.selectAll');
    const sel1 = liveState.selection.main;
    expect(doc.slice(sel1.from, sel1.to)).toBe('Body content');

    // Reset selection and test Emacs C-x h in Live Preview
    liveState = liveState.update({ selection: EditorSelection.cursor(22) }).state;
    const { callbacks } = createCallbacks();
    const ring = new KillRing(60);
    handleEmacsKeyEvent(
      liveView,
      makeKeyEvent({ ctrlKey: true, code: 'KeyX', key: 'x' }),
      callbacks,
      ring
    );
    handleEmacsKeyEvent(
      liveView,
      makeKeyEvent({ code: 'KeyH', key: 'h' }),
      callbacks,
      ring
    );
    const sel2 = liveState.selection.main;
    expect(doc.slice(sel2.from, sel2.to)).toBe('Body content');
  });
});

describe('Typora-Grade List Engine (Enter, Shift+Enter, Tab/Shift+Tab, Backspace & Auto-Renumbering)', () => {
  test('Enter in the middle of an ordered list inserts next item and renumbers all subsequent siblings', () => {
    const doc = '1. First\n2. Second\n3. Third';
    const v = createHeadlessView(doc, '1. First'.length);
    expect(handleSmartEnter(v)).toBe(true);
    expect(v.text()).toBe('1. First\n2. \n3. Second\n4. Third');
    expect(v.cursor()).toBe('1. First\n2. '.length);
  });

  test('Enter on an empty nested item outdents one level, adapts to parent ordered list, and renumbers siblings', () => {
    const doc = '1. First\n  - Sub A\n  - \n2. Second';
    const cursorPos = '1. First\n  - Sub A\n  - '.length;
    const v = createHeadlessView(doc, cursorPos);

    // First Enter on empty nested `  - ` outdents to parent ordered list (`2. `) and renumbers `2. Second` -> `3. Second`
    expect(handleSmartEnter(v)).toBe(true);
    expect(v.text()).toBe('1. First\n  - Sub A\n2. \n3. Second');
    expect(v.cursor()).toBe('1. First\n  - Sub A\n2. '.length);

    // Second Enter on now top-level empty `2. ` exits the list cleanly and renumbers `3. Second` -> `2. Second`
    expect(handleSmartEnter(v)).toBe(true);
    expect(v.text()).toBe('1. First\n  - Sub A\n\n2. Second');
    expect(v.cursor()).toBe('1. First\n  - Sub A\n'.length);
  });

  test('Tab indents ordered item to 1. (or joins existing sub-list), enforces max nesting depth, and renumbers parent level', () => {
    // 1. Indenting `2. Second` under `1. First` resets it to `  1. Second` and renumbers `3. Third` -> `2. Third`
    const doc1 = '1. First\n2. Second\n3. Third';
    const v1 = createHeadlessView(doc1, '1. First\n2. Sec'.length);
    expect(handleListIndent(v1, false)).toBe(true);
    expect(v1.text()).toBe('1. First\n  1. Second\n2. Third');
    expect(v1.cursor()).toBe('1. First\n  1. Sec'.length);

    // Pressing Tab a 2nd time on `  1. Second` MUST NOT jump to depth 2 (no depth-1 parent above it)
    expect(handleListIndent(v1, false)).toBe(true);
    expect(v1.text()).toBe('1. First\n  1. Second\n2. Third');

    // 2. Indenting `2. Second` when `1. First` already has `  1. Sub A` smoothly joins as `  2. Second`
    const doc2 = '1. First\n  1. Sub A\n2. Second\n3. Third';
    const v2 = createHeadlessView(doc2, '1. First\n  1. Sub A\n2. Second'.length);
    expect(handleListIndent(v2, false)).toBe(true);
    expect(v2.text()).toBe('1. First\n  1. Sub A\n  2. Second\n2. Third');
    expect(v2.cursor()).toBe('1. First\n  1. Sub A\n  2. Second'.length);
  });

  test('Shift+Tab promotes nested ordered item, resets remaining children to 1., and renumbers outer siblings', () => {
    const doc = '1. First\n  1. Sub A\n  2. Sub B\n  3. Sub C\n2. Second';
    const v = createHeadlessView(doc, '1. First\n  1. Sub A\n  2. Sub B'.length);
    expect(handleListIndent(v, true)).toBe(true);
    expect(v.text()).toBe('1. First\n  1. Sub A\n2. Sub B\n  1. Sub C\n3. Second');
    expect(v.cursor()).toBe('1. First\n  1. Sub A\n2. Sub B'.length);
  });

  test('Smart Backspace outdents nested items and strips top-level list markers in one keystroke', () => {
    // Nested item: Backspace right after `  1. ` outdents one level cleanly
    const doc1 = '1. First\n  1. Sub A\n2. Second';
    const v1 = createHeadlessView(doc1, '1. First\n  1. '.length);
    expect(handleSmartBackspace(v1)).toBe(true);
    expect(v1.text()).toBe('1. First\n2. Sub A\n3. Second');
    expect(v1.cursor()).toBe('1. First\n2. '.length);

    // Top-level item: Backspace right after `2. ` strips the entire marker in one keystroke
    const doc2 = '1. First\n2. Second\n3. Third';
    const v2 = createHeadlessView(doc2, '1. First\n2. '.length);
    expect(handleSmartBackspace(v2)).toBe(true);
    expect(v2.text()).toBe('1. First\nSecond\n1. Third');
    expect(v2.cursor()).toBe('1. First\n'.length);

    // Top-level empty item: Backspace strips marker and renumbers loose sibling below
    const doc3 = '1. First\n2. \n3. Third';
    const v3 = createHeadlessView(doc3, '1. First\n2. '.length);
    expect(handleSmartBackspace(v3)).toBe(true);
    expect(v3.text()).toBe('1. First\n\n2. Third');

    // Top-level task item: Backspace right after `- [ ] ` strips full marker
    const v4 = createHeadlessView('- [ ] Buy milk', '- [ ] '.length);
    expect(handleSmartBackspace(v4)).toBe(true);
    expect(v4.text()).toBe('Buy milk');
    expect(v4.cursor()).toBe(0);
  });

  test('Shift+Enter inserts aligned soft continuation line without creating a new marker', () => {
    const v = createHeadlessView('1. First line', '1. First line'.length);
    expect(handleSmartSoftBreak(v)).toBe(true);
    expect(v.text()).toBe('1. First line\n  ');
    expect(v.cursor()).toBe('1. First line\n  '.length);
  });

  test('Enter with selection inside ordered list splits cleanly and preserves custom start numbers', () => {
    const doc = '5. Hello world\n6. Next';
    const v = createHeadlessView(doc, '5. Hello '.length, '5. Hello world'.length);
    expect(handleSmartEnter(v)).toBe(true);
    expect(v.text()).toBe('5. Hello \n6. \n7. Next');
    expect(v.cursor()).toBe('5. Hello \n6. '.length);

    // Enter inside marker `1|. First` never breaks marker across lines
    const vMarker = createHeadlessView('1. First\n2. Second', 1);
    expect(handleSmartEnter(vMarker)).toBe(true);
    expect(vMarker.text()).toBe('1. \n2. First\n3. Second');
  });

  test('Nested empty blockquote outdents one level on Enter and strips on Backspace; code fences untouched', () => {
    const vBq = createHeadlessView('> > ', 4);
    expect(handleSmartEnter(vBq)).toBe(true);
    expect(vBq.text()).toBe('> ');
    expect(handleSmartBackspace(vBq)).toBe(true);
    expect(vBq.text()).toBe('');

    const vCode = createHeadlessView('```md\n1. Not a list\n```', '```md\n1. Not a list'.length);
    expect(handleSmartEnter(vCode)).toBe(false);
    expect(handleListIndent(vCode, false)).toBe(false);
  });

  test('renumberListLines handles multi-digit expansion (9. -> 10.) and mixed nested lists', () => {
    const input = [
      '1. One',
      '2. Two',
      '3. Three',
      '4. Four',
      '5. Five',
      '6. Six',
      '7. Seven',
      '8. Eight',
      '9. Nine',
      '9. Duplicate nine',
      '  4. Nested wrong',
      '  9. Nested wrong 2',
      '10. Ten',
    ];
    expect(renumberListLines(input)).toEqual([
      '1. One',
      '2. Two',
      '3. Three',
      '4. Four',
      '5. Five',
      '6. Six',
      '7. Seven',
      '8. Eight',
      '9. Nine',
      '10. Duplicate nine',
      '  1. Nested wrong',
      '  2. Nested wrong 2',
      '11. Ten',
    ]);
  });

  test('full TyporaEditor extension stack routes Enter and Backspace to listEngine (not lang-markdown keymap)', () => {
    const doc = '1. First\n  - Sub A\n2. Second\n3. Third';
    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor('1. First\n  - Sub A'.length),
      extensions: [
        createMarkdownLanguageSupport(),
        createLivePreviewExtension(),
        createTyporaKeymapExtension({ onAction: () => {} }),
        cmKeymap.of(defaultKeymap),
      ],
    });

    const view = {
      get state() {
        return state;
      },
      dispatch(spec: TransactionSpec) {
        state = state.update(spec).state;
      },
    } as unknown as EditorView;

    // Extract registered keymap handlers in exact CodeMirror precedence order
    const bindings = state.facet(cmKeymap).flat();
    const runKey = (keyName: string): boolean => {
      for (const b of bindings) {
        if (b.key === keyName && b.run) {
          if (b.run(view)) return true;
        }
      }
      return false;
    };

    // Enter #1 at end of `  - Sub A` -> creates `  - `
    expect(runKey('Enter')).toBe(true);
    expect(state.doc.toString()).toBe('1. First\n  - Sub A\n  - \n2. Second\n3. Third');

    // Enter #2 on empty nested `  - ` -> outdents to `2. ` and renumbers `2. Second` -> `3. Second`, `3. Third` -> `4. Third`
    expect(runKey('Enter')).toBe(true);
    expect(state.doc.toString()).toBe('1. First\n  - Sub A\n2. \n3. Second\n4. Third');

    // Enter #3 on empty top-level `2. ` -> exits list cleanly AND renumbers `3. Second` -> `2. Second`, `4. Third` -> `3. Third`!
    expect(runKey('Enter')).toBe(true);
    expect(state.doc.toString()).toBe('1. First\n  - Sub A\n\n2. Second\n3. Third');
  });

  test('splitting a nested bullet before V and pressing Shift+Tab (or Backspace) promotes directly to 3. V', () => {
    const doc = [
      '1. Q (Query)',
      '  · Sub Q',
      '2. K (Key)',
      '  · K 代表说明。V (Value) = 真正的教学画面',
      '  · 视频 A 的内容',
    ].join('\n');
    const splitPos = doc.indexOf('V (Value)');

    // Path A: Enter then Shift+Tab
    const vA = createHeadlessView(doc, splitPos);
    expect(handleSmartEnter(vA)).toBe(true);
    expect(vA.text()).toContain('  · K 代表说明。\n  - V (Value) = 真正的教学画面');
    expect(handleListIndent(vA, true)).toBe(true);
    expect(vA.text()).toBe(
      [
        '1. Q (Query)',
        '  · Sub Q',
        '2. K (Key)',
        '  · K 代表说明。',
        '3. V (Value) = 真正的教学画面',
        '  · 视频 A 的内容',
      ].join('\n')
    );

    // Path B: Enter then Backspace right before `V`
    const vB = createHeadlessView(doc, splitPos);
    expect(handleSmartEnter(vB)).toBe(true);
    expect(handleSmartBackspace(vB)).toBe(true);
    expect(vB.text()).toBe(
      [
        '1. Q (Query)',
        '  · Sub Q',
        '2. K (Key)',
        '  · K 代表说明。',
        '3. V (Value) = 真正的教学画面',
        '  · 视频 A 的内容',
      ].join('\n')
    );
  });

  test('Mubu: parent Tab & Shift+Tab carry all nested children together as one subtree', () => {
    const doc = [
      '1. Q',
      '2. K',
      '  - Child K1',
      '  - Child K2',
      '3. V',
    ].join('\n');
    const v = createHeadlessView(doc, '1. Q\n2. K'.length);

    // Tab on `2. K` indents `2. K` AND both of its children together, renumbering `3. V` -> `2. V`
    expect(handleListIndent(v, false)).toBe(true);
    expect(v.text()).toBe(
      [
        '1. Q',
        '  1. K',
        '    - Child K1',
        '    - Child K2',
        '2. V',
      ].join('\n')
    );

    // Shift+Tab promotes `  1. K` AND both of its children back together, restoring `2. K` and `3. V`
    expect(handleListIndent(v, true)).toBe(true);
    expect(v.text()).toBe(
      [
        '1. Q',
        '2. K',
        '  - Child K1',
        '  - Child K2',
        '3. V',
      ].join('\n')
    );
  });

  test('Mubu: Enter at end of expanded parent with children inserts new first child (never splits parent from children)', () => {
    const doc = [
      '1. Q',
      '  - Existing Q child',
      '2. K',
    ].join('\n');
    const v = createHeadlessView(doc, '1. Q'.length);

    expect(handleSmartEnter(v)).toBe(true);
    expect(v.text()).toBe(
      [
        '1. Q',
        '  - ',
        '  - Existing Q child',
        '2. K',
      ].join('\n')
    );
    expect(v.cursor()).toBe('1. Q\n  - '.length);
  });

  test('Mubu: Alt+Up / Alt+Down moves parent + entire nested subtree and auto-renumbers ordered lists', () => {
    const doc = [
      '1. Q',
      '  - Sub Q',
      '2. K',
      '  - Sub K1',
      '  - Sub K2',
      '3. V',
    ].join('\n');
    const v = createHeadlessView(doc, doc.indexOf('2. K') + 4);

    // Move `2. K` (with Sub K1 + Sub K2) UP past `1. Q` (with Sub Q)
    expect(handleMoveSubtree(v, 'up')).toBe(true);
    expect(v.text()).toBe(
      [
        '1. K',
        '  - Sub K1',
        '  - Sub K2',
        '2. Q',
        '  - Sub Q',
        '3. V',
      ].join('\n')
    );

    // Move `1. K` subtree back DOWN past `2. Q` subtree
    expect(handleMoveSubtree(v, 'down')).toBe(true);
    expect(v.text()).toBe(doc);
  });

  test('Mubu: Backspace on empty nested child deletes the line cleanly and moves cursor to previous line end', () => {
    const doc = '1. Q\n  - Sub 1\n  - \n2. K';
    const v = createHeadlessView(doc, '1. Q\n  - Sub 1\n  - '.length);
    expect(handleSmartBackspace(v)).toBe(true);
    expect(v.text()).toBe('1. Q\n  - Sub 1\n2. K');
    expect(v.cursor()).toBe('1. Q\n  - Sub 1'.length);
  });

  test('Mubu: Cmd+. folds and unfolds parent subtree cleanly, and Enter on folded parent inserts sibling after subtree', () => {
    const doc = [
      '1. Q',
      '  - Sub Q1',
      '  - Sub Q2',
      '2. K',
    ].join('\n');
    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor('1. Q'.length),
      extensions: [createMarkdownLanguageSupport(), createLivePreviewExtension()],
    });
    const view: EmacsViewLike = {
      get state() {
        return state;
      },
      dispatch: ((...args: unknown[]) => {
        state = state.update(...(args as TransactionSpec[])).state;
      }) as EditorView['dispatch'],
    };

    // Fold `1. Q`
    expect(toggleListFoldAtCursor(view)).toBe(true);
    expect(isListLineFolded(state, 0)).toBe(true);
    // Underlying Markdown text is 100% untouched!
    expect(state.doc.toString()).toBe(doc);

    // Pressing Enter at end of FOLDED `1. Q` inserts a new sibling `2. ` AFTER its folded children, renumbering `2. K` -> `3. K`!
    expect(handleSmartEnter(view)).toBe(true);
    expect(state.doc.toString()).toBe(
      [
        '1. Q',
        '  - Sub Q1',
        '  - Sub Q2',
        '2. ',
        '3. K',
      ].join('\n')
    );

    // Toggle unfold back cleanly
    state = state.update({ selection: EditorSelection.cursor('1. Q'.length) }).state;
    expect(toggleListFoldAtCursor(view)).toBe(true);
    expect(isListLineFolded(state, 0)).toBe(false);
  });

  test('Emacs C-d deletes entire active selection (delete-selection-mode) and single char/emoji when collapsed', () => {
    const { callbacks } = createCallbacks();
    const killRing = new KillRing();

    // 1. Non-empty selection -> C-d deletes the whole selected block
    const vSel = createHeadlessView('Hello 大模型网关 World', 6, 11, true);
    expect(
      handleEmacsKeyEvent(
        vSel,
        makeKeyEvent({ key: 'd', code: 'KeyD', ctrlKey: true }),
        callbacks,
        killRing
      )
    ).toBe(true);
    expect(vSel.text()).toBe('Hello  World');
    expect(vSel.cursor()).toBe(6);

    // 2. Collapsed caret -> C-d deletes one character (including surrogate-pair emoji) forward
    const vCollapsed = createHeadlessView('A🚀B', 1, 1, true);
    expect(
      handleEmacsKeyEvent(
        vCollapsed,
        makeKeyEvent({ key: 'd', code: 'KeyD', ctrlKey: true }),
        callbacks,
        killRing
      )
    ).toBe(true);
    expect(vCollapsed.text()).toBe('AB');
    expect(vCollapsed.cursor()).toBe(1);
  });
});
