import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle,
  Eye,
  EyeSlash,
  Trash,
} from '@phosphor-icons/react';
import {
  NOTE_COLORS,
  type DocumentNote,
  type NoteColor,
} from '../editor/notes/noteStore';
import { useI18n } from '../i18n';

export interface MarginNoteLayoutInput {
  id: string;
  anchorY: number;
  height: number;
}

const DEFAULT_CARD_HEIGHT = 112;
const DEFAULT_CARD_GAP = 12;
const DEFAULT_MIN_TOP = 16;

/**
 * Feishu / Google Docs style non-overlapping vertical layout solver for right-margin note cards.
 *
 * - Keeps the `activeId` card pinned as close as possible to its exact text `anchorY`.
 * - Pushes cards below downward and cards above upward so two notes on the same or
 *   adjacent lines never collide.
 * - Clamps the top-most card to `minTop` and cascades cleanly if the top runs out of room.
 */
export function computeMarginCardLayout(
  items: MarginNoteLayoutInput[],
  activeId: string | null,
  gap = DEFAULT_CARD_GAP,
  minTop = DEFAULT_MIN_TOP
): Record<string, number> {
  if (items.length === 0) return {};

  const tops = new Array<number>(items.length);
  const activeIdx = activeId ? items.findIndex((it) => it.id === activeId) : -1;

  if (activeIdx === -1) {
    let cursor = minTop;
    for (let i = 0; i < items.length; i++) {
      const y = Math.max(items[i].anchorY, cursor);
      tops[i] = y;
      cursor = y + items[i].height + gap;
    }
  } else {
    // Pin active card at its natural anchor position (clamped to minTop)
    tops[activeIdx] = Math.max(minTop, items[activeIdx].anchorY);

    // Push cards above active card upward if needed
    for (let i = activeIdx - 1; i >= 0; i--) {
      const maxAllowedTop = tops[i + 1] - gap - items[i].height;
      tops[i] = Math.min(items[i].anchorY, maxAllowedTop);
    }

    // If the top-most card got pushed above minTop, pack 0..activeIdx from minTop
    // to minimize active card displacement and cascade remaining cards downward
    if (tops[0] < minTop) {
      let cursor = minTop;
      for (let i = 0; i < items.length; i++) {
        const y = i <= activeIdx ? cursor : Math.max(items[i].anchorY, cursor);
        tops[i] = y;
        cursor = y + items[i].height + gap;
      }
    } else {
      // Push cards below active card downward
      let cursor = tops[activeIdx] + items[activeIdx].height + gap;
      for (let i = activeIdx + 1; i < items.length; i++) {
        const y = Math.max(items[i].anchorY, cursor);
        tops[i] = y;
        cursor = y + items[i].height + gap;
      }
    }
  }

  const result: Record<string, number> = {};
  for (let i = 0; i < items.length; i++) {
    result[items[i].id] = Math.round(tops[i]);
  }
  return result;
}

const NOTE_COLOR_META: Record<
  NoteColor,
  { bar: string; dot: string; quoteBg: string; labelZh: string; labelEn: string; labelJa: string }
> = {
  amber: {
    bar: '#d97706',
    dot: '#f59e0b',
    quoteBg: 'rgba(245, 158, 11, 0.08)',
    labelZh: '琥珀黄',
    labelEn: 'Amber',
    labelJa: 'アンバー',
  },
  blue: {
    bar: '#2563eb',
    dot: '#3b82f6',
    quoteBg: 'rgba(59, 130, 246, 0.08)',
    labelZh: '天空蓝',
    labelEn: 'Blue',
    labelJa: 'ブルー',
  },
  emerald: {
    bar: '#059669',
    dot: '#10b981',
    quoteBg: 'rgba(16, 185, 129, 0.08)',
    labelZh: '翡翠绿',
    labelEn: 'Emerald',
    labelJa: 'エメラルド',
  },
  rose: {
    bar: '#e11d48',
    dot: '#f43f5e',
    quoteBg: 'rgba(244, 63, 94, 0.08)',
    labelZh: '玫瑰红',
    labelEn: 'Rose',
    labelJa: 'ローズ',
  },
  purple: {
    bar: '#9333ea',
    dot: '#a855f7',
    quoteBg: 'rgba(168, 85, 247, 0.08)',
    labelZh: '紫罗兰',
    labelEn: 'Purple',
    labelJa: 'パープル',
  },
};

function getColorLabel(color: NoteColor, locale: string): string {
  const meta = NOTE_COLOR_META[color];
  if (locale === 'zh-CN') return meta.labelZh;
  if (locale === 'ja') return meta.labelJa;
  return meta.labelEn;
}

function formatCompactTime(ts: number, locale: string): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

interface FloatingNoteCardProps {
  note: DocumentNote;
  top: number;
  width: number;
  isActive: boolean;
  isPositioned: boolean;
  locale: string;
  labels: {
    placeholder: string;
    commentAria: string;
    jumpToQuote: string;
    resolve: string;
    reopen: string;
    deleteNote: string;
    resolvedTag: string;
  };
  onHeightChange: (id: string, height: number) => void;
  onActivate: () => void;
  onJumpToAnchor: () => void;
  onUpdate: (
    patch: Partial<Pick<DocumentNote, 'comment' | 'color' | 'resolved'>>
  ) => void;
  onDelete: () => void;
  onWheelForward: (deltaY: number) => void;
}

const FloatingNoteCard: React.FC<FloatingNoteCardProps> = ({
  note,
  top,
  width,
  isActive,
  isPositioned,
  locale,
  labels,
  onHeightChange,
  onActivate,
  onJumpToAnchor,
  onUpdate,
  onDelete,
  onWheelForward,
}) => {
  const [draft, setDraft] = useState(note.comment);
  const [focused, setFocused] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestSavedRef = useRef(note.comment);

  useEffect(() => {
    if (note.comment !== latestSavedRef.current) {
      latestSavedRef.current = note.comment;
      setDraft(note.comment);
    }
  }, [note.comment]);

  // Auto-focus newly created empty note card ONLY once positioned in viewport,
  // and always with preventScroll: true so the browser NEVER shifts layout containers
  useEffect(() => {
    if (!isActive || !isPositioned || note.comment !== '') return;
    const raf = requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [isActive, isPositioned, note.comment]);

  // Measure real card height so collision solver updates smoothly as user types
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const report = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) onHeightChange(note.id, h);
    };
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [note.id, onHeightChange]);

  // Auto-size textarea height cleanly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(38, Math.min(el.scrollHeight, 180))}px`;
  }, [draft, isActive, focused]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const flushComment = (value: string) => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (value !== latestSavedRef.current) {
      latestSavedRef.current = value;
      onUpdate({ comment: value });
    }
  };

  const handleDraftChange = (value: string) => {
    setDraft(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      flushComment(value);
    }, 320);
  };

  const palette = NOTE_COLOR_META[note.color] ?? NOTE_COLOR_META.amber;
  const expanded = isActive || focused || draft === '';

  return (
    <div
      ref={cardRef}
      data-note-card-id={note.id}
      onClick={(e) => {
        e.stopPropagation();
        onActivate();
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
      }}
      onWheel={(e) => {
        const ta = textareaRef.current;
        if (ta && document.activeElement === ta && ta.scrollHeight > ta.clientHeight + 2) {
          return;
        }
        if (Math.abs(e.deltaY) > 0) {
          onWheelForward(e.deltaY);
        }
      }}
      className={`typomark-margin-note group absolute left-0 rounded-xl border overflow-clip select-text ${
        isPositioned ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      style={{
        top: `${top}px`,
        width: `${width}px`,
        transform: isActive ? 'translate3d(-7px, 0, 0)' : 'translate3d(0, 0, 0)',
        transition:
          'top 170ms cubic-bezier(0.2, 0.8, 0.2, 1), transform 160ms ease, box-shadow 160ms ease, border-color 160ms ease, opacity 140ms ease',
        backgroundColor: isActive
          ? 'var(--panel-bg-color)'
          : 'color-mix(in srgb, var(--panel-bg-color) 92%, var(--bg-color))',
        borderColor: isActive
          ? 'var(--accent-color)'
          : 'var(--subtle-border-color)',
        boxShadow: isActive
          ? '0 6px 20px rgba(0, 0, 0, 0.10), 0 0 0 1px color-mix(in srgb, var(--accent-color) 40%, transparent)'
          : '0 2px 8px rgba(0, 0, 0, 0.04)',
        opacity: !isPositioned ? 0 : note.resolved ? 0.68 : 1,
        zIndex: isActive ? 25 : 15,
      }}
    >
      {/* Left accent stripe */}
      <div
        className="absolute left-0 top-0 bottom-0 w-[3px]"
        style={{ backgroundColor: palette.bar }}
        aria-hidden="true"
      />

      <div className="pl-3 pr-2.5 pt-2 pb-1.5">
        {/* Quoted text snippet — click jumps editor to exact range */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onJumpToAnchor();
          }}
          title={labels.jumpToQuote}
          className="w-full text-left mb-1.5 pl-2 pr-1.5 py-0.5 rounded-r border-l-2 transition-colors cursor-pointer hover:opacity-90"
          style={{
            borderLeftColor: palette.bar,
            backgroundColor: palette.quoteBg,
          }}
        >
          <p
            className="text-[11px] leading-[1.4] line-clamp-2 break-words"
            style={{
              color: 'var(--muted-text-color)',
              textDecoration: note.resolved ? 'line-through' : 'none',
            }}
          >
            {note.quote}
          </p>
        </button>

        {/* Inline comment textarea — directly editable without extra clicks */}
        <textarea
          ref={textareaRef}
          value={draft}
          aria-label={labels.commentAria}
          onClick={(e) => {
            e.stopPropagation();
            if (!isActive) onActivate();
          }}
          onFocus={() => {
            setFocused(true);
            if (!isActive) onActivate();
          }}
          onBlur={() => {
            setFocused(false);
            flushComment(draft);
          }}
          onChange={(e) => handleDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              flushComment(draft);
              textareaRef.current?.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              flushComment(draft);
              textareaRef.current?.blur();
            }
          }}
          placeholder={labels.placeholder}
          rows={1}
          className="w-full resize-none rounded-md px-1.5 py-1 text-[12.5px] leading-[1.48] outline-none border transition-colors"
          style={{
            backgroundColor: focused ? 'var(--bg-color)' : 'transparent',
            borderColor: focused ? 'var(--border-color)' : 'transparent',
            color: 'var(--text-color)',
          }}
        />

        {/* Quiet footer: always visible when active/focused, subtly reveals on hover otherwise */}
        <div
          className={`mt-1 pt-1 border-t flex items-center justify-between gap-1.5 transition-opacity ${
            expanded ? 'opacity-100' : 'opacity-60 group-hover:opacity-100'
          }`}
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          {/* Color dots (appear when active/hovered) */}
          <div
            className={`flex items-center gap-1 transition-opacity ${
              expanded ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {NOTE_COLORS.map((c) => {
              const activeColor = note.color === c;
              const meta = NOTE_COLOR_META[c];
              const colorLabel = getColorLabel(c, locale);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => onUpdate({ color: c })}
                  title={colorLabel}
                  aria-label={colorLabel}
                  className="w-2.5 h-2.5 rounded-full transition-transform cursor-pointer hover:scale-125"
                  style={{
                    backgroundColor: meta.dot,
                    boxShadow: activeColor
                      ? `0 0 0 1.5px var(--panel-bg-color), 0 0 0 2.5px ${meta.bar}`
                      : 'none',
                  }}
                />
              );
            })}
          </div>

          <div
            className="flex items-center gap-0.5 shrink-0 ml-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {note.resolved ? (
              <span
                className="text-[9.5px] px-1 py-0.2 rounded font-medium mr-0.5"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--success-color, #059669) 14%, transparent)',
                  color: 'var(--success-color, #059669)',
                }}
              >
                {labels.resolvedTag}
              </span>
            ) : null}
            <span
              className="text-[10px] tabular-nums mr-0.5"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {formatCompactTime(note.updatedAt || note.createdAt, locale)}
            </span>
            <button
              type="button"
              onClick={() => onUpdate({ resolved: !note.resolved })}
              title={note.resolved ? labels.reopen : labels.resolve}
              aria-label={note.resolved ? labels.reopen : labels.resolve}
              className="p-0.5 rounded transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
              style={{
                color: note.resolved
                  ? 'var(--success-color, #059669)'
                  : 'var(--muted-text-color)',
              }}
            >
              <CheckCircle size={13} weight={note.resolved ? 'fill' : 'regular'} />
            </button>
            <button
              type="button"
              onClick={onDelete}
              title={labels.deleteNote}
              aria-label={labels.deleteNote}
              className="p-0.5 rounded transition-colors cursor-pointer hover:bg-[var(--hover-bg)] hover:text-red-500"
              style={{ color: 'var(--muted-text-color)' }}
            >
              <Trash size={13} weight="regular" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export interface MarginNotesLayerProps {
  notes: DocumentNote[];
  anchorYMap: Record<string, number>;
  anchorFromMap: Record<string, number>;
  activeNoteId: string | null;
  railLeft: number;
  railWidth: number;
  getScrollTop?: () => number;
  trackRef: React.RefObject<HTMLDivElement | null>;
  onSelectNote: (noteId: string, jumpToEditor?: boolean) => void;
  onUpdateNote: (
    noteId: string,
    patch: Partial<Pick<DocumentNote, 'comment' | 'color' | 'resolved'>>
  ) => void;
  onDeleteNote: (noteId: string) => void;
  onWheelForward: (deltaY: number) => void;
}

export const MarginNotesLayer: React.FC<MarginNotesLayerProps> = ({
  notes,
  anchorYMap,
  anchorFromMap,
  activeNoteId,
  railLeft,
  railWidth,
  getScrollTop,
  trackRef,
  onSelectNote,
  onUpdateNote,
  onDeleteNote,
  onWheelForward,
}) => {
  const { locale } = useI18n();
  const [showResolved, setShowResolved] = useState(false);
  const [cardHeights, setCardHeights] = useState<Record<string, number>>({});

  // Synchronously lock scroll transform before paint whenever the layer mounts or repositions
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || !getScrollTop) return;
    track.style.transform = `translate3d(0, ${-getScrollTop()}px, 0)`;
  }, [trackRef, getScrollTop, notes.length, railLeft, railWidth]);

  const handleHeightChange = useCallback((id: string, height: number) => {
    setCardHeights((prev) => (prev[id] === height ? prev : { ...prev, [id]: height }));
  }, []);

  const labels = useMemo(() => {
    if (locale === 'zh-CN') {
      return {
        regionAria: '文档边栏批注',
        placeholder: '输入批注或思考… (⌘Enter 完成)',
        commentAria: '批注内容',
        jumpToQuote: '点击定位到原文',
        resolve: '标记为已解决',
        reopen: '重新打开',
        deleteNote: '删除批注',
        resolvedTag: '已解决',
        showResolved: '显示已解决',
        hideResolved: '隐藏已解决',
      };
    }
    if (locale === 'ja') {
      return {
        regionAria: 'ドキュメントの余白メモ',
        placeholder: 'メモを入力… (⌘Enter 完了)',
        commentAria: 'メモ内容',
        jumpToQuote: '本文の該当箇所へ移動',
        resolve: '解決済みにする',
        reopen: '再オープン',
        deleteNote: 'メモを削除',
        resolvedTag: '解決済',
        showResolved: '解決済を表示',
        hideResolved: '解決済を隠す',
      };
    }
    return {
      regionAria: 'Document margin notes',
      placeholder: 'Write a note… (⌘Enter to save)',
      commentAria: 'Note comment',
      jumpToQuote: 'Jump to highlighted text',
      resolve: 'Resolve',
      reopen: 'Reopen',
      deleteNote: 'Delete note',
      resolvedTag: 'Resolved',
      showResolved: 'Show resolved',
      hideResolved: 'Hide resolved',
    };
  }, [locale]);

  const resolvedCount = useMemo(
    () => notes.filter((n) => n.resolved).length,
    [notes]
  );

  // Automatically reveal resolved notes if user clicks a resolved note anchor in the editor
  const activeIsResolved = useMemo(
    () => Boolean(activeNoteId && notes.some((n) => n.id === activeNoteId && n.resolved)),
    [activeNoteId, notes]
  );

  const visibleNotes = useMemo(() => {
    const filtered = notes.filter(
      (n) => !n.resolved || showResolved || n.id === activeNoteId
    );
    // Sort by document position (anchorFrom), falling back to creation time
    return [...filtered].sort((a, b) => {
      const posA = anchorFromMap[a.id] ?? Number.MAX_SAFE_INTEGER;
      const posB = anchorFromMap[b.id] ?? Number.MAX_SAFE_INTEGER;
      if (posA !== posB) return posA - posB;
      return a.createdAt - b.createdAt;
    });
  }, [notes, showResolved, activeNoteId, anchorFromMap]);

  const layoutMap = useMemo(() => {
    const items: MarginNoteLayoutInput[] = visibleNotes.map((n, idx) => ({
      id: n.id,
      anchorY: anchorYMap[n.id] ?? 40 + idx * 124,
      height: cardHeights[n.id] ?? DEFAULT_CARD_HEIGHT,
    }));
    return computeMarginCardLayout(items, activeNoteId);
  }, [visibleNotes, anchorYMap, cardHeights, activeNoteId]);

  if (notes.length === 0) return null;

  return (
    <div
      className="typomark-margin-notes-overlay pointer-events-none absolute inset-0 overflow-clip z-15"
      aria-label={labels.regionAria}
    >
      {/* Subtle floating chip in top-right corner when resolved notes exist */}
      {resolvedCount > 0 ? (
        <div
          className="pointer-events-auto absolute top-2.5 right-3 z-30"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => setShowResolved((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border shadow-xs transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--panel-bg-color) 92%, transparent)',
              borderColor:
                showResolved || activeIsResolved
                  ? 'var(--accent-color)'
                  : 'var(--subtle-border-color)',
              color:
                showResolved || activeIsResolved
                  ? 'var(--accent-color)'
                  : 'var(--muted-text-color)',
            }}
          >
            {showResolved ? (
              <EyeSlash size={12} weight="regular" />
            ) : (
              <Eye size={12} weight="regular" />
            )}
            <span>
              {showResolved ? labels.hideResolved : labels.showResolved} ({resolvedCount})
            </span>
          </button>
        </div>
      ) : null}

      {/* Scroll-synced track positioned right in the blank right margin beside the paper */}
      <div
        ref={trackRef}
        className="absolute top-0 will-change-transform"
        style={{
          left: `${railLeft}px`,
          width: `${railWidth}px`,
        }}
      >
        {visibleNotes.map((note) => (
          <FloatingNoteCard
            key={note.id}
            note={note}
            top={layoutMap[note.id] ?? 40}
            width={railWidth}
            isActive={activeNoteId === note.id}
            isPositioned={anchorYMap[note.id] !== undefined}
            locale={locale}
            labels={labels}
            onHeightChange={handleHeightChange}
            onActivate={() => onSelectNote(note.id, false)}
            onJumpToAnchor={() => onSelectNote(note.id, true)}
            onUpdate={(patch) => onUpdateNote(note.id, patch)}
            onDelete={() => onDeleteNote(note.id)}
            onWheelForward={onWheelForward}
          />
        ))}
      </div>
    </div>
  );
};
