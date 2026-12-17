import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowBendDownLeft,
  ArrowDown,
  ArrowUp,
  BookOpenText,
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
  /** True when cursor sits in a structural indent zone (e.g. empty nestable `- |`) so Tab indents and ⌥Tab accepts */
  tabYieldsToIndent?: boolean;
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
  '过渡到下一节',
];

export const AiSteeringFloatingBar: React.FC<AiSteeringFloatingBarProps> = ({
  state,
  coords,
  tabYieldsToIndent = false,
  onSelectCandidate,
  onAcceptActive,
  onOpenSteering,
  onSubmitSteering,
  onDismiss,
  onOpenSourceDoc,
}) => {
  const [instruction, setInstruction] = useState('');
  const [panelHeight, setPanelHeight] = useState(84);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (state.steeringOpen) {
      const raf = window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(raf);
    } else {
      setInstruction('');
    }
  }, [state.steeringOpen]);

  // Deduplicate cited workspace documents so the same doc isn't shown twice
  const uniqueSources = useMemo(() => {
    const seen = new Set<string>();
    const out: typeof state.sources = [];
    for (const s of state.sources) {
      if (seen.has(s.docId)) continue;
      seen.add(s.docId);
      out.push(s);
    }
    return out;
  }, [state.sources]);

  const visible =
    coords !== null &&
    (state.steeringOpen ||
      state.phase === 'loading' ||
      state.phase === 'streaming' ||
      state.phase === 'error' ||
      (state.phase === 'ready' && state.candidates.length > 0));

  useLayoutEffect(() => {
    if (!visible || !panelRef.current) return;
    const h = Math.round(panelRef.current.getBoundingClientRect().height);
    if (h > 0 && Math.abs(h - panelHeight) > 2) {
      setPanelHeight(h);
    }
  }, [visible, state.steeringOpen, state.phase, state.candidates.length, uniqueSources.length, panelHeight]);

  if (!visible || !coords) return null;

  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const maxWidth = Math.min(state.steeringOpen ? 500 : 540, viewportW - 24);
  const left = Math.max(12, Math.min(coords.left, viewportW - maxWidth - 12));

  // Always place strictly BELOW the entire multi-line ghost text block (0px overlap!).
  // Only flip ABOVE the first cursor line if there is genuinely no room below.
  const gap = 10;
  const roomBelow = viewportH - coords.bottom - gap;
  const roomAbove = coords.top - gap;
  const placeAbove = roomBelow < panelHeight + 8 && roomAbove >= panelHeight + 8;
  const top = placeAbove
    ? Math.max(12, coords.top - panelHeight - gap)
    : Math.min(viewportH - panelHeight - 10, coords.bottom + gap);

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
      ref={panelRef}
      data-print-hide="true"
      className="typomark-ai-steering-bar fixed z-50 rounded-xl border overflow-hidden select-none"
      style={{
        left: `${left}px`,
        top: `${top}px`,
        maxWidth: `${maxWidth}px`,
        minWidth: state.steeringOpen ? `${Math.min(440, maxWidth)}px` : '320px',
        backgroundColor: 'color-mix(in srgb, var(--panel-bg-color) 96%, transparent)',
        borderColor: 'var(--border-color)',
        boxShadow: 'var(--shadow-md)',
        backdropFilter: 'blur(10px)',
      }}
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).tagName !== 'INPUT') {
          e.preventDefault();
        }
      }}
    >
      {/* Row 1: Compact Candidate Switcher Pills + Status + Close */}
      <div className="px-2.5 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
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

          {state.candidates.length > 0 ? (
            state.candidates.map((cand, idx) => {
              const active = idx === state.activeIndex;
              const previewTip = cand.text.replace(/\s+/g, ' ').trim().slice(0, 120);
              return (
                <button
                  key={cand.id}
                  type="button"
                  onClick={() => onSelectCandidate(idx)}
                  onDoubleClick={() => {
                    onSelectCandidate(idx);
                    onAcceptActive();
                  }}
                  title={previewTip}
                  className="px-2 py-1 rounded-lg text-[11.5px] font-medium leading-none border transition-colors cursor-pointer inline-flex items-center gap-1"
                  style={{
                    borderColor: active ? 'var(--accent-color)' : 'var(--subtle-border-color)',
                    backgroundColor: active
                      ? 'var(--accent-color)'
                      : 'var(--side-bar-bg-color)',
                    color: active
                      ? 'var(--accent-fg, #ffffff)'
                      : 'var(--text-color)',
                  }}
                >
                  <span className="opacity-75 font-mono text-[10.5px]">{idx + 1}</span>
                  <span>{cand.label}</span>
                </button>
              );
            })
          ) : (
            <span className="text-[12px] font-medium" style={{ color: 'var(--heading-color)' }}>
              {state.phase === 'loading'
                ? '正在检索仓库并生成续写…'
                : state.phase === 'streaming'
                  ? '正在流式生成…'
                  : state.phase === 'error'
                    ? 'AI 续写失败'
                    : 'AI 方向引导 (⌥↵)'}
            </span>
          )}

          {uniqueSources.length > 0 ? (
            <div className="inline-flex items-center gap-1 pl-1 text-[11px]" style={{ color: 'var(--muted-text-color)' }}>
              <BookOpenText size={11.5} weight="duotone" className="opacity-70 shrink-0" />
              {uniqueSources.slice(0, 2).map((src) => (
                <button
                  key={src.docId}
                  type="button"
                  onClick={() => onOpenSourceDoc?.(src.docId)}
                  className="px-1.5 py-0.5 rounded text-[10.5px] max-w-[100px] truncate hover:underline cursor-pointer"
                  style={{
                    backgroundColor: 'var(--side-bar-bg-color)',
                    color: 'var(--accent-color)',
                  }}
                  title={`参考仓库文档：${src.title} (${src.heading})`}
                >
                  {src.title}
                </button>
              ))}
            </div>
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

      {/* Error Message (if any) */}
      {state.phase === 'error' && state.errorMessage ? (
        <div
          className="px-3 pb-2 text-[11.5px] leading-snug"
          style={{ color: 'var(--danger-color)' }}
        >
          {state.errorMessage}
        </div>
      ) : null}

      {/* Option+Enter Iterative Steering Prompt Input */}
      {state.steeringOpen ? (
        <form
          onSubmit={handleSubmit}
          className="px-2.5 py-2 border-t space-y-2"
          style={{
            borderColor: 'var(--subtle-border-color)',
            backgroundColor: 'var(--side-bar-bg-color)',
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
              className="flex-1 h-[30px] px-2.5 rounded-lg border text-[12px] outline-none"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-color)',
              }}
            />
            <button
              type="submit"
              disabled={isBusy || !instruction.trim()}
              className="h-[30px] px-2.5 rounded-lg text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 shrink-0"
              style={{
                backgroundColor: 'var(--accent-color)',
                color: 'var(--accent-fg, #ffffff)',
              }}
            >
              <ArrowBendDownLeft size={12} weight="bold" />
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
                className="px-2 py-0.5 rounded-full text-[10.5px] border hover:bg-[var(--hover-bg)] transition-colors cursor-pointer disabled:opacity-50"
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

      {/* Compact Keyboard Hint Strip */}
      <div
        className="px-2.5 py-1 border-t flex items-center justify-between gap-3 text-[10.5px]"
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
              <kbd className="px-1 py-0.2 rounded border text-[9.5px] font-mono">
                {tabYieldsToIndent ? '⌥Tab' : 'Tab'}
              </kbd>
              <span>采纳</span>
            </button>
          ) : null}
          {tabYieldsToIndent && state.candidates.length > 0 ? (
            <span className="inline-flex items-center gap-1 opacity-85">
              <kbd className="px-1 py-0.2 rounded border text-[9.5px] font-mono">Tab</kbd>
              <span>缩进</span>
            </span>
          ) : null}
          {state.candidates.length > 1 ? (
            <span className="inline-flex items-center gap-0.5">
              <ArrowUp size={9.5} weight="bold" />
              <ArrowDown size={9.5} weight="bold" />
              <span>切换方案</span>
            </span>
          ) : null}
          {!state.steeringOpen ? (
            <button
              type="button"
              onClick={onOpenSteering}
              className="inline-flex items-center gap-1 hover:text-[var(--text-color)] cursor-pointer"
            >
              <MagicWand size={10.5} weight="duotone" />
              <span>⌥↵ 调整方向</span>
            </button>
          ) : null}
        </div>
        <span className="opacity-70">Esc</span>
      </div>
    </div>
  );
};
