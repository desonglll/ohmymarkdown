import {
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

export type AiGhostPhase = 'idle' | 'loading' | 'streaming' | 'ready' | 'error';

export interface AiGhostState {
  phase: AiGhostPhase;
  anchorPos: number;
  candidates: InlineCompletionCandidate[];
  activeIndex: number;
  sources: RagSourceRef[];
  modelLabel: string;
  steeringOpen: boolean;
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
  instructionHistory: [],
  errorMessage: null,
};

export const setAiGhostStateEffect = StateEffect.define<Partial<AiGhostState>>();
export const clearAiGhostEffect = StateEffect.define<void>();
export const selectAiCandidateEffect = StateEffect.define<number>();
export const cycleAiCandidateEffect = StateEffect.define<1 | -1>();

/**
 * Extracts the next natural partial-accept segment (1 CJK clause/phrase or 1 English word + trailing space).
 */
export function takeNextPartialSegment(text: string): string {
  if (!text) return '';
  // Leading newline or bullet prefix
  const leadBreak = /^\n[ \t]*(?:[-*+] |\d+\. )?/.exec(text);
  if (leadBreak) {
    const after = text.slice(leadBreak[0].length);
    const firstPart = takeNextPartialSegment(after);
    return leadBreak[0] + firstPart;
  }
  // CJK clause up to natural punctuation or 6 chars
  const cjkMatch = /^[\u3400-\u9fff\u3040-\u30ff]{1,8}[，。、；：！？,.;:!?]?/.exec(text);
  if (cjkMatch) return cjkMatch[0];
  // Latin word + optional following space/punctuation
  const wordMatch = /^[ \t]*[^\s\u3400-\u9fff]+[ \t]*/.exec(text);
  if (wordMatch) return wordMatch[0];
  return text.slice(0, Math.min(8, text.length));
}

class AiGhostTextWidget extends WidgetType {
  constructor(private readonly text: string) {
    super();
  }

  eq(other: AiGhostTextWidget): boolean {
    return other.text === this.text;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-ai-ghost-text';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = this.text;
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
          next = { ...next, activeIndex: idx };
        }
      }
      if (effect.is(cycleAiCandidateEffect)) {
        if (next.candidates.length > 1) {
          const len = next.candidates.length;
          const idx = (next.activeIndex + effect.value + len) % len;
          next = { ...next, activeIndex: idx };
        }
      }
    }

    // Handle document edits with Copilot-style Prefix-Match continuity (zero flicker!)
    if (tr.docChanged) {
      // If state was updated in this very same transaction (e.g. accept/partial-accept), keep it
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

    // Dismiss ghost text if cursor moved away from anchorPos (unless steering prompt is open)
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
          widget: new AiGhostTextWidget(active.text),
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
    }),
    userEvent: 'input.complete',
  });
  return true;
}

export interface AiInlineCompletionCallbacks {
  onOpenSteering: (view: EditorView) => void;
  onDismiss: (view: EditorView) => void;
  onAccepted?: () => void;
}

/**
 * CodeMirror 6 Inline Completion & Multi-Candidate Keymap Extension.
 * Uses Prec.highest conditional bindings so Tab / Up / Down / Esc ONLY capture
 * when ghost candidates are actually visible — zero disruption to normal editing!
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
