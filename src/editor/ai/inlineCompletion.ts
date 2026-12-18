import {
  EditorState,
  Prec,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
  keymap,
} from '@codemirror/view';
import type {
  InlineCompletionCandidate,
  RagSourceRef,
} from '@/store/aiApi';
import { parseListLine } from '@/editor/keymaps/listEngine';
import { documentStructureField } from '@/editor/livePreview';
import { renderGhostMarkdownToDom } from './ghostRenderer';

export type AiGhostPhase = 'idle' | 'loading' | 'streaming' | 'ready' | 'error';

export type CursorStructuralZone =
  | 'selection'
  | 'frontmatter'
  | 'code-indent'
  | 'code-body'
  | 'list-empty-nestable'
  | 'list-leading'
  | 'list-body'
  | 'prose-leading'
  | 'prose-blank'
  | 'prose-body';

export type TabIntent =
  | 'ai-accept'
  | 'ai-wait-swallow'
  | 'ai-trigger'
  | 'native-indent'
  | 'noop-swallow';

export interface AiGhostState {
  phase: AiGhostPhase;
  anchorPos: number;
  candidates: InlineCompletionCandidate[];
  activeIndex: number;
  sources: RagSourceRef[];
  modelLabel: string;
  steeringOpen: boolean;
  /** True once user explicitly interacts with AI (↑/↓ candidate pick, click, or ⌥↵ steering) */
  userEngaged: boolean;
  instructionHistory: string[];
  errorMessage: string | null;
}

export const INITIAL_AI_GHOST_STATE: AiGhostState = {
  phase: 'idle',
  anchorPos: 0,
  candidates: [],
  activeIndex: 0,
  sources: [],
  modelLabel: '',
  steeringOpen: false,
  userEngaged: false,
  instructionHistory: [],
  errorMessage: null,
};

export const setAiGhostStateEffect = StateEffect.define<Partial<AiGhostState>>();
export const clearAiGhostEffect = StateEffect.define<void>();
export const selectAiCandidateEffect = StateEffect.define<number>();
export const cycleAiCandidateEffect = StateEffect.define<1 | -1>();

/**
 * Classifies the cursor's structural Markdown zone for conflict-free Tab disambiguation
 * (aligned with VS Code inlineSuggest + Cursor Tab + Typora/Mubu outliner semantics).
 */
export function getCursorStructuralZone(state: EditorState): CursorStructuralZone {
  const sel = state.selection.main;
  if (!sel.empty) return 'selection';

  const line = state.doc.lineAt(sel.head);
  const col = sel.head - line.from;
  const structure = state.field(documentStructureField, false)?.structure;

  if (
    structure?.frontmatter &&
    line.number >= structure.frontmatter.startLine &&
    line.number <= structure.frontmatter.endLine
  ) {
    return 'frontmatter';
  }

  if (structure?.codeBlocks) {
    for (const cb of structure.codeBlocks) {
      if (line.number >= cb.startLine && line.number <= cb.endLine) {
        const leadingLen = (/^[ \t]*/.exec(line.text)?.[0].length) ?? 0;
        return col <= leadingLen ? 'code-indent' : 'code-body';
      }
    }
  }

  // Fallback fence scan when documentStructureField is not mounted (e.g. unit tests)
  if (!structure) {
    let inFence = false;
    for (let ln = 1; ln < line.number; ln++) {
      if (/^[ \t]{0,3}(`{3,}|~{3,})/.test(state.doc.line(ln).text)) {
        inFence = !inFence;
      }
    }
    if (inFence) {
      const leadingLen = (/^[ \t]*/.exec(line.text)?.[0].length) ?? 0;
      return col <= leadingLen ? 'code-indent' : 'code-body';
    }
  }

  const parsedList = parseListLine(line.text);
  if (parsedList) {
    // Check if this is an empty list item that can legitimately nest deeper under the previous item
    if (parsedList.content.trim() === '' && line.number > 1) {
      const prevLine = state.doc.line(line.number - 1);
      const prevList = parseListLine(prevLine.text);
      if (prevList && parsedList.depth <= prevList.depth) {
        return 'list-empty-nestable';
      }
    }
    if (col <= parsedList.prefixLength && parsedList.content.trim().length > 0) {
      return 'list-leading';
    }
    return 'list-body';
  }

  if (line.text.trim() === '') {
    return 'prose-blank';
  }

  const leadingWsLen = (/^[ \t]*/.exec(line.text)?.[0].length) ?? 0;
  if (col <= leadingWsLen) {
    return 'prose-leading';
  }

  return 'prose-body';
}

/**
 * Deterministic Industry-Standard Tab Arbiter:
 * - Protects structural indentation (selections, frontmatter, code-line start, nestable empty bullets `- |`)
 * - Never injects stray spaces/tabs into regular Markdown prose lines (even while AI is loading!)
 * - Supports instant AI trigger on blank/prose lines when idle
 */
export function resolveTabIntent(
  state: EditorState,
  aiState: AiGhostState,
  options: { aiAvailable: boolean; aiEnabled: boolean }
): TabIntent {
  const zone = getCursorStructuralZone(state);

  // 1. Multi-line selections and YAML frontmatter ALWAYS belong to native indentation
  if (zone === 'selection' || zone === 'frontmatter') {
    return 'native-indent';
  }

  const hasCandidate =
    (aiState.phase === 'ready' || aiState.phase === 'streaming') &&
    aiState.candidates.length > 0 &&
    Boolean(aiState.candidates[aiState.activeIndex]?.text);

  // 2. When a ghost candidate is visible
  if (hasCandidate) {
    // Structural indent zones yield Tab to native indent UNLESS user explicitly engaged AI (↑↓ / ⌥↵)
    if (
      (zone === 'list-empty-nestable' ||
        zone === 'code-indent' ||
        zone === 'prose-leading') &&
      !aiState.userEngaged &&
      !aiState.steeringOpen
    ) {
      return zone === 'prose-leading' ? 'noop-swallow' : 'native-indent';
    }
    return 'ai-accept';
  }

  // 3. When AI is actively loading (e.g. eager Tab during Tab->Tab->Tab):
  //    Swallow Tab on prose/body positions so raw spaces are NEVER inserted accidentally!
  if (aiState.phase === 'loading') {
    if (zone === 'list-empty-nestable' || zone === 'list-leading' || zone === 'code-indent') {
      return 'native-indent';
    }
    return 'ai-wait-swallow';
  }

  // 4. When AI is idle (no active ghost suggestion)
  if (
    zone === 'list-empty-nestable' ||
    zone === 'list-leading' ||
    zone === 'list-body' ||
    zone === 'code-indent' ||
    zone === 'code-body'
  ) {
    return 'native-indent';
  }

  // Regular Markdown prose line or blank line:
  // Never insert garbage leading spaces via indentWithTab! Trigger AI if available, else swallow cleanly.
  if (zone === 'prose-body' || zone === 'prose-blank') {
    if (options.aiEnabled && options.aiAvailable) {
      const sel = state.selection.main;
      const prefixSample = state.doc.sliceString(Math.max(0, sel.head - 240), sel.head);
      if (prefixSample.trim().length >= 2) {
        return 'ai-trigger';
      }
    }
    return 'noop-swallow';
  }

  // 'prose-leading' (cursor at very start of an existing prose paragraph): never inject stray spaces
  return 'noop-swallow';
}

/**
 * Extracts the next natural partial-accept segment (1 CJK clause/phrase or 1 English word + trailing space).
 */
export function takeNextPartialSegment(text: string): string {
  if (!text) return '';
  const leadBreak = /^\n[ \t]*(?:[-*+] |\d+\. )?/.exec(text);
  if (leadBreak) {
    const after = text.slice(leadBreak[0].length);
    const firstPart = takeNextPartialSegment(after);
    return leadBreak[0] + firstPart;
  }
  const cjkMatch = /^[\u3400-\u9fff\u3040-\u30ff]{1,8}[，。、；：！？,.;:!?]?/.exec(text);
  if (cjkMatch) return cjkMatch[0];
  const wordMatch = /^[ \t]*[^\s\u3400-\u9fff]+[ \t]*/.exec(text);
  if (wordMatch) return wordMatch[0];
  return text.slice(0, Math.min(8, text.length));
}

class AiGhostTextWidget extends WidgetType {
  constructor(
    private readonly text: string,
    private readonly renderRich: boolean,
    private readonly anchorPos: number
  ) {
    super();
  }

  eq(other: AiGhostTextWidget): boolean {
    return (
      other.text === this.text &&
      other.renderRich === this.renderRich &&
      other.anchorPos === this.anchorPos
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-ai-ghost-text';
    span.setAttribute('aria-hidden', 'true');
    const isSourceMode = view.dom.classList.contains('cm-source-mode');
    if (this.renderRich && !isSourceMode) {
      const safePos = Math.max(0, Math.min(this.anchorPos, view.state.doc.length));
      const line = view.state.doc.lineAt(safePos);
      const atLineStart = line.text.slice(0, safePos - line.from).trim() === '';
      span.appendChild(renderGhostMarkdownToDom(this.text, atLineStart));
    } else {
      span.textContent = this.text;
    }
    return span;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export const aiGhostStateField = StateField.define<AiGhostState>({
  create() {
    return INITIAL_AI_GHOST_STATE;
  },
  update(value, tr) {
    let next = value;

    for (const effect of tr.effects) {
      if (effect.is(clearAiGhostEffect)) {
        return INITIAL_AI_GHOST_STATE;
      }
      if (effect.is(setAiGhostStateEffect)) {
        const patch = effect.value;
        const candidates = patch.candidates ?? next.candidates;
        const rawIdx = patch.activeIndex ?? next.activeIndex;
        const clampedIdx =
          candidates.length > 0
            ? Math.max(0, Math.min(rawIdx, candidates.length - 1))
            : 0;
        next = {
          ...next,
          ...patch,
          candidates,
          activeIndex: clampedIdx,
        };
      }
      if (effect.is(selectAiCandidateEffect)) {
        if (next.candidates.length > 0) {
          const idx = Math.max(0, Math.min(effect.value, next.candidates.length - 1));
          next = { ...next, activeIndex: idx, userEngaged: true };
        }
      }
      if (effect.is(cycleAiCandidateEffect)) {
        if (next.candidates.length > 1) {
          const len = next.candidates.length;
          const idx = (next.activeIndex + effect.value + len) % len;
          next = { ...next, activeIndex: idx, userEngaged: true };
        }
      }
    }

    // Handle document edits with Copilot-style Prefix-Match continuity (zero flicker!)
    if (tr.docChanged) {
      const hadExplicitEffect = tr.effects.some(
        (e) => e.is(setAiGhostStateEffect) || e.is(clearAiGhostEffect)
      );
      if (hadExplicitEffect) return next;

      if (next.phase === 'ready' || next.phase === 'streaming') {
        const active = next.candidates[next.activeIndex];
        let matchedInsertion: string | null = null;
        let singleInsertAtAnchor = true;
        let changeCount = 0;

        tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
          changeCount += 1;
          const ins = inserted.toString();
          if (fromA === next.anchorPos && toA === next.anchorPos && ins.length > 0) {
            matchedInsertion = ins;
          } else {
            singleInsertAtAnchor = false;
          }
        });

        if (
          changeCount === 1 &&
          singleInsertAtAnchor &&
          matchedInsertion &&
          active &&
          active.text.startsWith(matchedInsertion)
        ) {
          const typed: string = matchedInsertion;
          const updatedCandidates = next.candidates
            .map((c) =>
              c.text.startsWith(typed)
                ? { ...c, text: c.text.slice(typed.length) }
                : c
            )
            .filter((c) => c.text.length > 0);

          if (updatedCandidates.length === 0) {
            return INITIAL_AI_GHOST_STATE;
          }
          return {
            ...next,
            anchorPos: next.anchorPos + typed.length,
            candidates: updatedCandidates,
            activeIndex: Math.min(next.activeIndex, updatedCandidates.length - 1),
          };
        }
      }

      if (next.phase !== 'idle' || next.steeringOpen) {
        return INITIAL_AI_GHOST_STATE;
      }
      return next;
    }

    if (tr.selection && !next.steeringOpen && next.phase !== 'idle') {
      const sel = tr.state.selection.main;
      if (!sel.empty || sel.head !== next.anchorPos) {
        return INITIAL_AI_GHOST_STATE;
      }
    }

    return next;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (state): DecorationSet => {
      if (
        (state.phase !== 'ready' && state.phase !== 'streaming') ||
        state.candidates.length === 0
      ) {
        return Decoration.none;
      }
      const active = state.candidates[state.activeIndex];
      if (!active || !active.text) return Decoration.none;
      return Decoration.set([
        Decoration.widget({
          widget: new AiGhostTextWidget(active.text, true, state.anchorPos),
          side: 1,
        }).range(state.anchorPos),
      ]);
    }),
});

export function acceptActiveAiCandidate(view: EditorView): boolean {
  const state = view.state.field(aiGhostStateField, false);
  if (!state || state.candidates.length === 0) return false;
  const active = state.candidates[state.activeIndex];
  if (!active || !active.text) return false;

  const pos = Math.max(0, Math.min(state.anchorPos, view.state.doc.length));
  view.dispatch({
    changes: { from: pos, to: pos, insert: active.text },
    selection: { anchor: pos + active.text.length },
    effects: clearAiGhostEffect.of(undefined),
    userEvent: 'input.complete',
  });
  return true;
}

export function acceptPartialAiCandidate(view: EditorView): boolean {
  const state = view.state.field(aiGhostStateField, false);
  if (!state || state.candidates.length === 0) return false;
  const active = state.candidates[state.activeIndex];
  if (!active || !active.text) return false;

  const piece = takeNextPartialSegment(active.text);
  if (!piece) return false;

  const remaining = active.text.slice(piece.length);
  const pos = Math.max(0, Math.min(state.anchorPos, view.state.doc.length));

  if (!remaining) {
    return acceptActiveAiCandidate(view);
  }

  const nextCandidates = state.candidates.map((c, idx) =>
    idx === state.activeIndex ? { ...c, text: remaining } : c
  );

  view.dispatch({
    changes: { from: pos, to: pos, insert: piece },
    selection: { anchor: pos + piece.length },
    effects: setAiGhostStateEffect.of({
      anchorPos: pos + piece.length,
      candidates: nextCandidates,
      userEngaged: true,
    }),
    userEvent: 'input.complete',
  });
  return true;
}

export interface AiInlineCompletionCallbacks {
  getAiFlags: () => { aiAvailable: boolean; aiEnabled: boolean };
  onTriggerNow: (view: EditorView) => void;
  onOpenSteering: (view: EditorView) => void;
  onDismiss: (view: EditorView) => void;
  onAccepted?: () => void;
  /** Handles Chinese typographic first-line paragraph indent (Tab / Shift-Tab at prose start) without inserting literal spaces */
  onProseIndent?: (view: EditorView, direction: 'indent' | 'outdent') => boolean;
}

/**
 * CodeMirror 6 Context-Aware Inline Completion & Multi-Candidate Extension.
 * Uses `resolveTabIntent` so Tab NEVER injects stray spaces into Markdown prose
 * AND never hijacks list nesting / code indentation!
 */
export function createAiInlineCompletionExtension(
  callbacks: AiInlineCompletionCallbacks
): Extension {
  const aiKeymap = Prec.highest(
    keymap.of([
      {
        key: 'Tab',
        run: (view) => {
          if (view.composing) return false;
          const st = view.state.field(aiGhostStateField, false) ?? INITIAL_AI_GHOST_STATE;
          const flags = callbacks.getAiFlags();
          const intent = resolveTabIntent(view.state, st, flags);

          if (intent === 'ai-accept') {
            const accepted = acceptActiveAiCandidate(view);
            if (accepted) callbacks.onAccepted?.();
            return accepted;
          }
          if (intent === 'ai-trigger') {
            callbacks.onTriggerNow(view);
            return true;
          }
          if (intent === 'ai-wait-swallow') {
            return true;
          }
          if (intent === 'noop-swallow') {
            if (getCursorStructuralZone(view.state) === 'prose-leading') {
              callbacks.onProseIndent?.(view, 'indent');
            }
            return true;
          }
          // 'native-indent': let handleListIndent / indentWithTab handle it cleanly
          return false;
        },
      },
      {
        key: 'Shift-Tab',
        run: (view) => {
          if (view.composing) return false;
          if (getCursorStructuralZone(view.state) === 'prose-leading') {
            return callbacks.onProseIndent?.(view, 'outdent') ?? false;
          }
          return false;
        },
      },
      {
        key: 'Alt-Tab',
        run: (view) => {
          if (view.composing) return false;
          const accepted = acceptActiveAiCandidate(view);
          if (accepted) callbacks.onAccepted?.();
          return accepted;
        },
      },
      {
        key: 'Mod-ArrowRight',
        run: (view) => {
          if (view.composing) return false;
          return acceptPartialAiCandidate(view);
        },
      },
      {
        key: 'Alt-ArrowRight',
        run: (view) => {
          if (view.composing) return false;
          return acceptPartialAiCandidate(view);
        },
      },
      {
        key: 'ArrowDown',
        run: (view) => {
          if (view.composing) return false;
          const st = view.state.field(aiGhostStateField, false);
          if (!st || st.candidates.length <= 1) return false;
          view.dispatch({ effects: cycleAiCandidateEffect.of(1) });
          return true;
        },
      },
      {
        key: 'ArrowUp',
        run: (view) => {
          if (view.composing) return false;
          const st = view.state.field(aiGhostStateField, false);
          if (!st || st.candidates.length <= 1) return false;
          view.dispatch({ effects: cycleAiCandidateEffect.of(-1) });
          return true;
        },
      },
      {
        key: 'Alt-]',
        run: (view) => {
          const st = view.state.field(aiGhostStateField, false);
          if (!st || st.candidates.length <= 1) return false;
          view.dispatch({ effects: cycleAiCandidateEffect.of(1) });
          return true;
        },
      },
      {
        key: 'Alt-[',
        run: (view) => {
          const st = view.state.field(aiGhostStateField, false);
          if (!st || st.candidates.length <= 1) return false;
          view.dispatch({ effects: cycleAiCandidateEffect.of(-1) });
          return true;
        },
      },
      {
        key: 'Alt-Enter',
        run: (view) => {
          if (view.composing) return false;
          callbacks.onOpenSteering(view);
          return true;
        },
      },
      {
        key: 'Escape',
        run: (view) => {
          const st = view.state.field(aiGhostStateField, false);
          if (!st || (st.phase === 'idle' && !st.steeringOpen)) return false;
          callbacks.onDismiss(view);
          return true;
        },
      },
    ])
  );

  return [aiGhostStateField, aiKeymap];
}
