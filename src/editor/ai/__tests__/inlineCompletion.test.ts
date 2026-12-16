import { describe, expect, test } from 'bun:test';
import { EditorState, type TransactionSpec } from '@codemirror/state';
import {
  INITIAL_AI_GHOST_STATE,
  getCursorStructuralZone,
  resolveTabIntent,
  type AiGhostState,
} from '../inlineCompletion';
import { retrieveLocalWorkspaceContext } from '../localRag';
import { executeEditorAction, type CommandTarget } from '../../keymaps/markdownCommands';

function makeState(doc: string, anchor: number, head = anchor): EditorState {
  return EditorState.create({
    doc,
    selection: { anchor, head },
  });
}

function readyAi(overrides: Partial<AiGhostState> = {}): AiGhostState {
  return {
    ...INITIAL_AI_GHOST_STATE,
    phase: 'ready',
    candidates: [{ id: 'cand_1', label: '顺延', text: '继续说明原理。' }],
    activeIndex: 0,
    ...overrides,
  };
}

describe('AI Context-Aware Tab Disambiguation (VS Code / Cursor / Typora standard)', () => {
  const aiOn = { aiAvailable: true, aiEnabled: true };
  const aiOff = { aiAvailable: false, aiEnabled: false };

  test('old prose line end: accepts ghost candidate, swallows while loading, triggers AI when idle, never inserts stray spaces', () => {
    const doc = '注意力机制的核心是加权求和';
    const st = makeState(doc, doc.length);
    expect(getCursorStructuralZone(st)).toBe('prose-body');

    expect(resolveTabIntent(st, readyAi({ anchorPos: doc.length }), aiOn)).toBe('ai-accept');
    expect(
      resolveTabIntent(st, { ...INITIAL_AI_GHOST_STATE, phase: 'loading' }, aiOn)
    ).toBe('ai-wait-swallow');
    expect(resolveTabIntent(st, INITIAL_AI_GHOST_STATE, aiOn)).toBe('ai-trigger');
    expect(resolveTabIntent(st, INITIAL_AI_GHOST_STATE, aiOff)).toBe('noop-swallow');
  });

  test('brand-new blank prose line: accepts ghost candidate or triggers AI, NEVER inserts leading spaces', () => {
    const doc = '- 第一点：注意力权重\n\n';
    const st = makeState(doc, doc.length);
    expect(getCursorStructuralZone(st)).toBe('prose-blank');

    expect(resolveTabIntent(st, readyAi({ anchorPos: doc.length }), aiOn)).toBe('ai-accept');
    expect(resolveTabIntent(st, INITIAL_AI_GHOST_STATE, aiOn)).toBe('ai-trigger');
    expect(
      resolveTabIntent(st, { ...INITIAL_AI_GHOST_STATE, phase: 'loading' }, aiOn)
    ).toBe('ai-wait-swallow');
    expect(resolveTabIntent(st, INITIAL_AI_GHOST_STATE, aiOff)).toBe('noop-swallow');
  });

  test('empty nestable list item (`- |` after previous bullet): Tab yields to list indent unless user engaged AI', () => {
    const doc = '- 第一点：注意力权重\n- ';
    const st = makeState(doc, doc.length);
    expect(getCursorStructuralZone(st)).toBe('list-empty-nestable');

    // Auto-popped ghost text on empty bullet -> yields Tab to list nesting!
    expect(resolveTabIntent(st, readyAi({ anchorPos: doc.length, userEngaged: false }), aiOn)).toBe(
      'native-indent'
    );
    // Once user picks candidate (↑/↓) or opens Steering (⌥↵) -> Tab accepts AI!
    expect(resolveTabIntent(st, readyAi({ anchorPos: doc.length, userEngaged: true }), aiOn)).toBe(
      'ai-accept'
    );
    // When idle -> native list indent
    expect(resolveTabIntent(st, INITIAL_AI_GHOST_STATE, aiOn)).toBe('native-indent');
  });

  test('fenced code block: Tab indents at line start, accepts AI after code', () => {
    const doc = '```python\n    def f(x):\n    \n```';
    const indentPos = doc.indexOf('    \n') + 4;
    const afterCodePos = doc.indexOf('def f(x):') + 'def f(x):'.length;

    const stIndent = makeState(doc, indentPos);
    expect(getCursorStructuralZone(stIndent)).toBe('code-indent');
    expect(resolveTabIntent(stIndent, readyAi({ anchorPos: indentPos }), aiOn)).toBe(
      'native-indent'
    );

    const stBody = makeState(doc, afterCodePos);
    expect(getCursorStructuralZone(stBody)).toBe('code-body');
    expect(resolveTabIntent(stBody, readyAi({ anchorPos: afterCodePos }), aiOn)).toBe('ai-accept');
  });

  test('non-empty selection always yields Tab to native block indentation', () => {
    const doc = '第一行\n第二行';
    const st = makeState(doc, 0, doc.length);
    expect(getCursorStructuralZone(st)).toBe('selection');
    expect(resolveTabIntent(st, readyAi(), aiOn)).toBe('native-indent');
  });

  test('Cmd+2 (block.h2), block.quote, and block.bulletList place cursor AFTER marker on empty lines', () => {
    let state = makeState('', 0);
    const target = {
      get state() {
        return state;
      },
      dispatch(...specs: TransactionSpec[]) {
        state = state.update(...specs).state;
      },
    } as unknown as CommandTarget;

    // Empty line + Cmd+2 -> "## |" (cursor at offset 3, AFTER "## ", NEVER before!)
    executeEditorAction(target, 'block.h2');
    expect(state.doc.toString()).toBe('## ');
    expect(state.selection.main.head).toBe(3);

    // Typing "Flash" right after Cmd+2 produces "## Flash", NOT "Flash## "
    state = state.update({
      changes: { from: state.selection.main.head, insert: 'Flash' },
      selection: { anchor: state.selection.main.head + 5 },
    }).state;
    expect(state.doc.toString()).toBe('## Flash');

    // Empty line + block.quote -> "> |"
    state = makeState('', 0);
    executeEditorAction(target, 'block.quote');
    expect(state.doc.toString()).toBe('> ');
    expect(state.selection.main.head).toBe(2);

    // Empty line + block.bulletList -> "- |"
    state = makeState('', 0);
    executeEditorAction(target, 'block.bulletList');
    expect(state.doc.toString()).toBe('- ');
    expect(state.selection.main.head).toBe(2);

    // Non-empty line with cursor at column 0 ("|Hello") + Cmd+2 -> "## |Hello"
    state = makeState('Hello', 0);
    executeEditorAction(target, 'block.h2');
    expect(state.doc.toString()).toBe('## Hello');
    expect(state.selection.main.head).toBe(3);
  });

  test('pure client-side local RAG retrieves relevant Concept Vault notes with zero server requests', () => {
    const res = retrieveLocalWorkspaceContext({
      documents: [
        {
          id: 'doc_curr',
          title: 'Attention.md',
          folder: 'Notes',
          tags: ['ml'],
          content: '当前正在写注意力机制',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'doc_softmax',
          title: 'Softmax.md',
          folder: '_concepts',
          tags: ['ml'],
          content: '# 原理\nSoftmax 将 logits 归一化为概率分布，常用于多分类与注意力权重。',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'doc_cooking',
          title: '红烧肉.md',
          folder: 'Life',
          tags: ['food'],
          content: '# 做法\n五花肉焯水炒糖色小火慢炖。',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      currentDocId: 'doc_curr',
      currentFolder: 'Notes',
      currentTags: ['ml'],
      prefix: '注意力权重通过 [[Softmax]] 将点积分数归一化为概率分布',
      suffix: '',
    });

    expect(res.sources.length).toBeGreaterThan(0);
    expect(res.sources[0].title).toBe('Softmax');
    expect(res.contextText).toContain('Softmax');
  });
});
