import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowCounterClockwise,
  Check,
  Hash,
  ListNumbers,
} from '@phosphor-icons/react';
import type { OrderedListRunInfo } from '@/editor/keymaps';
import { useI18n } from '@/i18n';

export interface OrderedListMarkerPopoverState {
  info: OrderedListRunInfo;
  anchorRect: { left: number; top: number; bottom: number; right: number };
}

interface OrderedListMarkerPopoverProps {
  popover: OrderedListMarkerPopoverState | null;
  onClose: () => void;
  onSetStartNumber: (lineNumber: number, newStart: number) => void;
}

export const OrderedListMarkerPopover: React.FC<OrderedListMarkerPopoverProps> = ({
  popover,
  onClose,
  onSetStartNumber,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [customDraft, setCustomDraft] = useState('1');
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  useEffect(() => {
    if (!popover) return;
    setCustomDraft(String(popover.info.currentStart));
  }, [popover]);

  useLayoutEffect(() => {
    if (!popover) return;
    const el = panelRef.current;
    const width = el?.offsetWidth ?? 240;
    const height = el?.offsetHeight ?? 148;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 10;

    let left = popover.anchorRect.left;
    if (left + width > vw - pad) {
      left = Math.max(pad, vw - width - pad);
    }
    left = Math.max(pad, left);

    let top = popover.anchorRect.bottom + 6;
    if (top + height > vh - pad) {
      top = Math.max(pad, popover.anchorRect.top - height - 6);
    }
    setPos({ left, top });
  }, [popover]);

  useEffect(() => {
    if (!popover) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (panelRef.current && target && panelRef.current.contains(target)) {
        return;
      }
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('touchstart', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('touchstart', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [popover, onClose]);

  if (!popover || typeof document === 'undefined') return null;

  const { info } = popover;
  const isAtOne = info.currentStart === 1;
  const canContinuePrev = info.previousNextNumber !== null;
  const isContinuingPrev =
    canContinuePrev && info.currentStart === info.previousNextNumber;

  const applyCustomStart = (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = Number.parseInt(customDraft.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      inputRef.current?.focus();
      return;
    }
    onSetStartNumber(info.lineNumber, parsed);
    onClose();
  };

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={pick('有序列表编号设置', 'Ordered list numbering', '番号付きリストの設定')}
      className="typomark-ol-popover fixed z-[10050] w-[248px] rounded-xl border p-1.5 shadow-lg select-none"
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        backgroundColor: 'var(--bg-color)',
        borderColor: 'var(--border-color)',
        color: 'var(--text-color)',
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        className="px-2.5 py-1 text-[11px] font-medium flex items-center justify-between"
        style={{ color: 'var(--muted-text-color)' }}
      >
        <span>{pick('有序列表编号', 'List Numbering', 'リスト番号')}</span>
        <span className="font-mono tabular-nums opacity-80">
          {info.currentStart}
          {info.delim} · {info.itemCount}
          {pick(' 项', info.itemCount === 1 ? ' item' : ' items', ' 項目')}
        </span>
      </div>

      <button
        type="button"
        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[12.5px] text-left transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
        style={{
          color: isAtOne ? 'var(--accent-color)' : 'var(--text-color)',
        }}
        onClick={() => {
          onSetStartNumber(info.lineNumber, 1);
          onClose();
        }}
      >
        <span className="flex items-center gap-2 min-w-0">
          <ArrowCounterClockwise className="w-4 h-4 shrink-0" weight="duotone" />
          <span className="truncate">
            {pick('从 1 重新开始编号', 'Restart numbering at 1', '1 から番号を振り直す')}
          </span>
        </span>
        {isAtOne ? <Check className="w-3.5 h-3.5 shrink-0" weight="bold" /> : null}
      </button>

      {canContinuePrev && info.previousNextNumber !== null ? (
        <button
          type="button"
          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[12.5px] text-left transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
          style={{
            color: isContinuingPrev ? 'var(--accent-color)' : 'var(--text-color)',
          }}
          onClick={() => {
            onSetStartNumber(info.lineNumber, info.previousNextNumber!);
            onClose();
          }}
        >
          <span className="flex items-center gap-2 min-w-0">
            <ListNumbers className="w-4 h-4 shrink-0" weight="duotone" />
            <span className="truncate">
              {pick(
                `继续上一列表（从 ${info.previousNextNumber} 开始）`,
                `Continue previous (from ${info.previousNextNumber})`,
                `前のリストから続行（${info.previousNextNumber} から）`
              )}
            </span>
          </span>
          {isContinuingPrev ? (
            <Check className="w-3.5 h-3.5 shrink-0" weight="bold" />
          ) : null}
        </button>
      ) : null}

      <div
        className="my-1.5 h-px"
        style={{ backgroundColor: 'var(--subtle-border-color)' }}
      />

      <form
        onSubmit={applyCustomStart}
        className="flex items-center gap-1.5 px-2 py-1"
      >
        <Hash
          className="w-3.5 h-3.5 shrink-0"
          style={{ color: 'var(--muted-text-color)' }}
        />
        <label
          htmlFor="typomark-ol-start-input"
          className="text-[11.5px] shrink-0"
          style={{ color: 'var(--muted-text-color)' }}
        >
          {pick('起始编号', 'Start at', '開始番号')}
        </label>
        <input
          id="typomark-ol-start-input"
          ref={inputRef}
          type="number"
          min={0}
          max={999999}
          value={customDraft}
          onChange={(e) => setCustomDraft(e.target.value)}
          className="w-16 px-2 py-1 rounded-md border text-[12px] font-mono tabular-nums outline-none focus:border-[var(--accent-color)]"
          style={{
            backgroundColor: 'var(--side-bar-bg-color)',
            borderColor: 'var(--border-color)',
            color: 'var(--heading-color)',
          }}
        />
        <button
          type="submit"
          className="ml-auto px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-opacity cursor-pointer hover:opacity-90"
          style={{
            backgroundColor: 'var(--accent-color)',
            color: 'var(--accent-fg, #ffffff)',
          }}
        >
          {pick('应用', 'Set', '適用')}
        </button>
      </form>
    </div>,
    document.body
  );
};
