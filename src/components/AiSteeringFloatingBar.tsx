import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowBendDownLeft,
  ArrowDown,
  ArrowUp,
  BookOpenText,
  Check,
  CircleNotch,
  MagicWand,
  Sparkle,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import type { AiGhostState } from '@/editor/ai/inlineCompletion';

export interface AiSteeringFloatingBarProps {
  state: AiGhostState;
  coords: { top: number; bottom: number; left: number } | null;
  onSelectCandidate: (index: number) => void;
  onAcceptActive: () => void;
  onOpenSteering: () => void;
  onSubmitSteering: (instruction: string) => void;
  onDismiss: () => void;
  onOpenSourceDoc?: (docId: string) => void;
}

const QUICK_STEERING_CHIPS = [
  '更简洁精炼',
  '举例说明',
  '改成要点列表',
  '深入原理解释',
  '总结过渡到下一段',
];

export const AiSteeringFloatingBar: React.FC<AiSteeringFloatingBarProps> = ({
  state,
  coords,
  onSelectCandidate,
  onAcceptActive,
  onOpenSteering,
  onSubmitSteering,
  onDismiss,
  onOpenSourceDoc,
}) => {
  const [instruction, setInstruction] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (state.steeringOpen) {
      // Focus smoothly on next frame so Option+Enter doesn't leak a newline
      const raf = window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(raf);
    } else {
      setInstruction('');
    }
  }, [state.steeringOpen]);

  const visible =
    coords !== null &&
    (state.steeringOpen ||
      state.phase === 'loading' ||
      state.phase === 'streaming' ||
      state.phase === 'error' ||
      (state.phase === 'ready' && state.candidates.length > 0));

  if (!visible || !coords) return null;

  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const panelWidth = Math.min(460, viewportW - 24);
  const left = Math.max(12, Math.min(coords.left, viewportW - panelWidth - 12));

  // Place neatly below the cursor line; flip above if close to bottom edge
  const estimatedHeight = state.steeringOpen ? 240 : 185;
  const placeAbove = coords.bottom + estimatedHeight + 16 > viewportH && coords.top > estimatedHeight + 24;
  const top = placeAbove
    ? Math.max(12, coords.top - estimatedHeight - 8)
    : Math.min(viewportH - 60, coords.bottom + 8);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = instruction.trim();
    if (!trimmed) return;
    onSubmitSteering(trimmed);
    setInstruction('');
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onDismiss();
      return;
    }
    if (e.key === 'Tab' && !instruction.trim() && state.candidates.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      onAcceptActive();
      return;
    }
    if (e.key === 'ArrowDown' && !instruction.trim() && state.candidates.length > 1) {
      e.preventDefault();
      onSelectCandidate((state.activeIndex + 1) % state.candidates.length);
      return;
    }
    if (e.key === 'ArrowUp' && !instruction.trim() && state.candidates.length > 1) {
      e.preventDefault();
      onSelectCandidate(
        (state.activeIndex - 1 + state.candidates.length) % state.candidates.length
      );
      return;
    }
  };

  const isBusy = state.phase === 'loading' || state.phase === 'streaming';

  return (
    <div
      className="fixed z-50 rounded-xl border overflow-hidden select-none"
      style={{
        left: `${left}px`,
        top: `${top}px`,
        width: `${panelWidth}px`,
        backgroundColor: 'var(--panel-bg-color)',
        borderColor: 'var(--border-color)',
        boxShadow: 'var(--shadow-lg)',
      }}
      onMouseDown={(e) => {
        // Keep focus inside editor unless interacting with the steering input
        if ((e.target as HTMLElement).tagName !== 'INPUT') {
          e.preventDefault();
        }
      }}
    >
      {/* Top Status & Controls Header */}
      <div
        className="px-3 py-1.5 border-b flex items-center justify-between gap-2 text-[11.5px]"
        style={{
          backgroundColor: 'var(--side-bar-bg-color)',
          borderColor: 'var(--subtle-border-color)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {isBusy ? (
            <CircleNotch
              size={13}
              className="animate-spin shrink-0"
              style={{ color: 'var(--accent-color)' }}
            />
          ) : state.phase === 'error' ? (
            <WarningCircle
              size={13}
              weight="duotone"
              className="shrink-0"
              style={{ color: 'var(--danger-color)' }}
            />
          ) : (
            <Sparkle
              size={13}
              weight="duotone"
              className="shrink-0"
              style={{ color: 'var(--accent-color)' }}
            />
          )}
          <span className="font-semibold truncate" style={{ color: 'var(--heading-color)' }}>
            {state.phase === 'loading'
              ? 'AI 正在检索知识库并构思续写…'
              : state.phase === 'streaming'
                ? 'AI 正在生成候选方案…'
                : state.phase === 'error'
                  ? 'AI 续写未完成'
                  : state.candidates.length > 1
                    ? `AI 续写建议 (${state.activeIndex + 1}/${state.candidates.length})`
                    : state.candidates.length === 1
                      ? 'AI 续写建议'
                      : 'AI 方向引导 (⌥↵)'}
          </span>
          {state.modelLabel ? (
            <span
              className="text-[10.5px] font-mono px-1.5 py-0.5 rounded truncate max-w-[130px]"
              style={{
                backgroundColor: 'var(--bg-color)',
                color: 'var(--muted-text-color)',
                border: '1px solid var(--subtle-border-color)',
              }}
            >
              {state.modelLabel}
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onDismiss}
          className="w-5 h-5 rounded flex items-center justify-center hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
          style={{ color: 'var(--muted-text-color)' }}
          title="关闭 (Esc)"
        >
          <X size={12} weight="bold" />
        </button>
      </div>

      {/* Error Message */}
      {state.phase === 'error' && state.errorMessage ? (
        <div
          className="px-3 py-2 text-[12px] leading-snug"
          style={{ color: 'var(--danger-color)' }}
        >
          {state.errorMessage}
        </div>
      ) : null}

      {/* Multi-Candidate Selectable List (Up/Down to switch, Tab to accept) */}
      {state.candidates.length > 0 ? (
        <div className="p-1.5 space-y-1 max-h-[190px] overflow-y-auto">
          {state.candidates.map((cand, idx) => {
            const active = idx === state.activeIndex;
            const singleLinePreview = cand.text.replace(/\s+/g, ' ').trim();
            return (
              <button
                key={cand.id}
                type="button"
                onClick={() => onSelectCandidate(idx)}
                onDoubleClick={() => {
                  onSelectCandidate(idx);
                  onAcceptActive();
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg border transition-colors cursor-pointer flex items-start gap-2"
                style={{
                  borderColor: active ? 'var(--accent-color)' : 'transparent',
                  backgroundColor: active
                    ? 'color-mix(in srgb, var(--accent-color) 9%, transparent)'
                    : 'transparent',
                }}
              >
                <span
                  className="mt-0.5 px-1.5 py-0.5 rounded text-[10.5px] font-medium shrink-0 leading-none"
                  style={{
                    backgroundColor: active
                      ? 'var(--accent-color)'
                      : 'var(--side-bar-bg-color)',
                    color: active
                      ? 'var(--accent-fg, #ffffff)'
                      : 'var(--muted-text-color)',
                  }}
                >
                  {idx + 1} · {cand.label}
                </span>
                <span
                  className="text-[12px] leading-[1.45] line-clamp-2 flex-1 min-w-0"
                  style={{
                    color: active ? 'var(--heading-color)' : 'var(--muted-text-color)',
                  }}
                >
                  {singleLinePreview}
                </span>
                {active ? (
                  <Check
                    size={13}
                    weight="bold"
                    className="shrink-0 mt-0.5"
                    style={{ color: 'var(--accent-color)' }}
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Option+Enter Iterative Steering Prompt Box */}
      {state.steeringOpen ? (
        <form
          onSubmit={handleSubmit}
          className="p-2.5 border-t space-y-2"
          style={{
            borderColor: 'var(--subtle-border-color)',
            backgroundColor: 'color-mix(in srgb, var(--side-bar-bg-color) 55%, var(--panel-bg-color))',
          }}
        >
          {state.instructionHistory.length > 0 ? (
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[10.5px]" style={{ color: 'var(--muted-text-color)' }}>
                已引导:
              </span>
              {state.instructionHistory.slice(-3).map((item, i) => (
                <span
                  key={`${i}-${item}`}
                  className="px-1.5 py-0.5 rounded text-[10.5px] max-w-[160px] truncate"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    border: '1px solid var(--subtle-border-color)',
                    color: 'var(--muted-text-color)',
                  }}
                  title={item}
                >
                  {item}
                </span>
              ))}
            </div>
          ) : null}

          <div className="flex items-center gap-1.5">
            <input
              ref={inputRef}
              type="text"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder="输入调整方向，如“结合我的 Softmax 笔记举例”…"
              className="flex-1 h-[32px] px-2.5 rounded-lg border text-[12.5px] outline-none"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-color)',
              }}
            />
            <button
              type="submit"
              disabled={isBusy || !instruction.trim()}
              className="h-[32px] px-2.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 shrink-0"
              style={{
                backgroundColor: 'var(--accent-color)',
                color: 'var(--accent-fg, #ffffff)',
              }}
            >
              <ArrowBendDownLeft size={13} weight="bold" />
              <span>生成</span>
            </button>
          </div>

          <div className="flex items-center gap-1 flex-wrap">
            {QUICK_STEERING_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={isBusy}
                onClick={() => onSubmitSteering(chip)}
                className="px-2 py-0.5 rounded-full text-[11px] border hover:bg-[var(--hover-bg)] transition-colors cursor-pointer disabled:opacity-50"
                style={{
                  borderColor: 'var(--subtle-border-color)',
                  backgroundColor: 'var(--bg-color)',
                  color: 'var(--muted-text-color)',
                }}
              >
                {chip}
              </button>
            ))}
          </div>
        </form>
      ) : null}

      {/* Retrieved Workspace Knowledge Base Sources (Subtle Citations) */}
      {state.sources.length > 0 ? (
        <div
          className="px-3 py-1.5 border-t flex items-center gap-1.5 flex-wrap text-[11px]"
          style={{
            borderColor: 'var(--subtle-border-color)',
            color: 'var(--muted-text-color)',
          }}
        >
          <BookOpenText size={12} weight="duotone" className="shrink-0 opacity-75" />
          <span className="shrink-0">参考仓库:</span>
          {state.sources.slice(0, 3).map((src, i) => (
            <button
              key={`${src.docId}-${i}`}
              type="button"
              onClick={() => onOpenSourceDoc?.(src.docId)}
              className="px-1.5 py-0.5 rounded text-[10.5px] max-w-[140px] truncate hover:underline cursor-pointer"
              style={{
                backgroundColor: 'var(--side-bar-bg-color)',
                color: 'var(--accent-color)',
              }}
              title={`${src.title} — ${src.heading}`}
            >
              {src.title}
            </button>
          ))}
        </div>
      ) : null}

      {/* Compact Action Footer */}
      <div
        className="px-3 py-1.5 border-t flex items-center justify-between gap-2 text-[11px]"
        style={{
          borderColor: 'var(--subtle-border-color)',
          backgroundColor: 'var(--side-bar-bg-color)',
          color: 'var(--muted-text-color)',
        }}
      >
        <div className="flex items-center gap-2.5 flex-wrap">
          {state.candidates.length > 0 ? (
            <button
              type="button"
              onClick={onAcceptActive}
              className="inline-flex items-center gap-1 font-medium hover:underline cursor-pointer"
              style={{ color: 'var(--accent-color)' }}
            >
              <kbd className="px-1 py-0.5 rounded border text-[10px] font-mono">Tab</kbd>
              <span>采纳</span>
            </button>
          ) : null}
          {state.candidates.length > 1 ? (
            <span className="inline-flex items-center gap-0.5">
              <ArrowUp size={10} weight="bold" />
              <ArrowDown size={10} weight="bold" />
              <span>切换</span>
            </span>
          ) : null}
          {!state.steeringOpen ? (
            <button
              type="button"
              onClick={onOpenSteering}
              className="inline-flex items-center gap-1 hover:text-[var(--text-color)] cursor-pointer"
            >
              <MagicWand size={11} weight="duotone" />
              <span>⌥↵ 调整方向</span>
            </button>
          ) : null}
        </div>
        <span className="opacity-75">Esc 取消</span>
      </div>
    </div>
  );
};
