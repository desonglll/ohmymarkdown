import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChatText,
  CheckCircle,
  NotePencil,
  Trash,
  X,
} from '@phosphor-icons/react';
import {
  NOTE_COLORS,
  type DocumentNote,
  type NoteColor,
} from '../editor/notes/noteStore';
import { useI18n } from '../i18n';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from '@/components/ui';

export interface NotesPanelProps {
  open: boolean;
  notes: DocumentNote[];
  activeNoteId: string | null;
  onClose: () => void;
  onSelectNote: (noteId: string) => void;
  onUpdateNote: (
    noteId: string,
    patch: Partial<Pick<DocumentNote, 'comment' | 'color' | 'resolved'>>
  ) => void;
  onDeleteNote: (noteId: string) => void;
  isMobile?: boolean;
}

type NoteFilter = 'all' | 'open' | 'resolved';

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

function formatNoteTimestamp(ts: number, locale: string): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();

    if (sameDay) {
      return d.toLocaleTimeString(locale, {
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    return d.toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

interface NoteCardProps {
  note: DocumentNote;
  isActive: boolean;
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
  onSelect: () => void;
  onUpdate: (
    patch: Partial<Pick<DocumentNote, 'comment' | 'color' | 'resolved'>>
  ) => void;
  onDelete: () => void;
}

const NoteCard: React.FC<NoteCardProps> = ({
  note,
  isActive,
  locale,
  labels,
  onSelect,
  onUpdate,
  onDelete,
}) => {
  const [draft, setDraft] = useState(note.comment);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestSavedRef = useRef(note.comment);

  // Sync external comment updates into local draft
  useEffect(() => {
    if (note.comment !== latestSavedRef.current) {
      latestSavedRef.current = note.comment;
      setDraft(note.comment);
    }
  }, [note.comment]);

  // Auto-scroll card into view and auto-focus empty newly created note when active
  useEffect(() => {
    if (!isActive) return;
    cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (note.comment === '') {
      const raf = requestAnimationFrame(() => {
        textareaRef.current?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [isActive, note.comment]);

  // Auto-size textarea height cleanly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(54, Math.min(el.scrollHeight, 200))}px`;
  }, [draft]);

  // Clear pending debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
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
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      flushComment(value);
    }, 320);
  };

  const palette = NOTE_COLOR_META[note.color] ?? NOTE_COLOR_META.amber;

  return (
    <div
      ref={cardRef}
      onClick={onSelect}
      className="group relative rounded-lg border transition-all overflow-hidden"
      style={{
        backgroundColor: isActive
          ? 'var(--panel-bg-color)'
          : 'var(--bg-color)',
        borderColor: isActive
          ? 'var(--accent-color)'
          : 'var(--subtle-border-color)',
        boxShadow: isActive
          ? '0 0 0 1px var(--accent-color), 0 4px 12px rgba(0, 0, 0, 0.06)'
          : '0 1px 2px rgba(0, 0, 0, 0.03)',
        opacity: note.resolved ? 0.72 : 1,
      }}
    >
      {/* Left color accent bar */}
      <div
        className="absolute left-0 top-0 bottom-0 w-[3.5px]"
        style={{ backgroundColor: palette.bar }}
        aria-hidden="true"
      />

      <div className="pl-3.5 pr-3 pt-2.5 pb-2">
        {/* Quoted excerpt — clicking jumps editor to anchor */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
          title={labels.jumpToQuote}
          className="w-full text-left mb-2 pl-2.5 pr-2 py-1 rounded-r border-l-2 transition-colors cursor-pointer hover:opacity-90"
          style={{
            borderLeftColor: palette.bar,
            backgroundColor: palette.quoteBg,
          }}
        >
          <p
            className="text-[12px] leading-[1.45] italic line-clamp-3 break-words"
            style={{
              color: 'var(--muted-text-color)',
              textDecoration: note.resolved ? 'line-through' : 'none',
            }}
          >
            “{note.quote}”
          </p>
        </button>

        {/* Inline editable comment */}
        <textarea
          ref={textareaRef}
          value={draft}
          aria-label={labels.commentAria}
          onClick={(e) => {
            e.stopPropagation();
            if (!isActive) onSelect();
          }}
          onChange={(e) => handleDraftChange(e.target.value)}
          onBlur={() => flushComment(draft)}
          onKeyDown={(e) => {
            if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              flushComment(draft);
              textareaRef.current?.blur();
            }
          }}
          placeholder={labels.placeholder}
          rows={2}
          className="w-full resize-none rounded-md px-2 py-1.5 text-[13px] leading-[1.5] outline-none border transition-colors"
          style={{
            backgroundColor: 'var(--code-bg)',
            borderColor: 'transparent',
            color: 'var(--text-color)',
          }}
          onFocus={(e) => {
            e.currentTarget.style.borderColor = 'var(--border-color)';
            e.currentTarget.style.backgroundColor = 'var(--bg-color)';
          }}
          onBlurCapture={(e) => {
            e.currentTarget.style.borderColor = 'transparent';
            e.currentTarget.style.backgroundColor = 'var(--code-bg)';
          }}
        />

        {/* Compact footer toolbar */}
        <div
          className="mt-2 pt-1.5 border-t flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          {/* 5 Color Dots */}
          <div
            className="flex items-center gap-1.5"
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
                  className="w-3.5 h-3.5 rounded-full transition-transform cursor-pointer hover:scale-115 flex items-center justify-center"
                  style={{
                    backgroundColor: meta.dot,
                    boxShadow: activeColor
                      ? `0 0 0 1.5px var(--panel-bg-color), 0 0 0 3px ${meta.bar}`
                      : 'none',
                  }}
                />
              );
            })}
          </div>

          {/* Timestamp + Resolve + Delete */}
          <div
            className="flex items-center gap-1 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            {note.resolved && (
              <span
                className="text-[10px] px-1.5 py-0.5 rounded font-medium mr-0.5"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--success-color, #059669) 14%, transparent)',
                  color: 'var(--success-color, #059669)',
                }}
              >
                {labels.resolvedTag}
              </span>
            )}
            <span
              className="text-[10.5px] tabular-nums mr-1"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {formatNoteTimestamp(note.updatedAt || note.createdAt, locale)}
            </span>
            <button
              type="button"
              onClick={() => onUpdate({ resolved: !note.resolved })}
              title={note.resolved ? labels.reopen : labels.resolve}
              aria-label={note.resolved ? labels.reopen : labels.resolve}
              className="p-1 rounded transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
              style={{
                color: note.resolved
                  ? 'var(--success-color, #059669)'
                  : 'var(--muted-text-color)',
              }}
            >
              <CheckCircle
                size={15}
                weight={note.resolved ? 'fill' : 'regular'}
              />
            </button>
            <button
              type="button"
              onClick={onDelete}
              title={labels.deleteNote}
              aria-label={labels.deleteNote}
              className="p-1 rounded transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
              style={{ color: 'var(--muted-text-color)' }}
            >
              <Trash size={14} weight="regular" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const NotesPanel: React.FC<NotesPanelProps> = ({
  open,
  notes,
  activeNoteId,
  onClose,
  onSelectNote,
  onUpdateNote,
  onDeleteNote,
  isMobile = false,
}) => {
  const { locale } = useI18n();
  const [filter, setFilter] = useState<NoteFilter>('all');

  const labels = useMemo(() => {
    if (locale === 'zh-CN') {
      return {
        title: '批注与想法',
        all: '全部',
        open: '未解决',
        resolved: '已解决',
        emptyTitle: '暂无批注',
        emptyHint: '选中任意正文后右键 →「添加批注」，即可记录想法与备注。',
        emptyFilter: '当前筛选下没有批注。',
        placeholder: '写下你的想法、理解或批注… (⌘/Ctrl+Enter 保存)',
        commentAria: '批注内容',
        jumpToQuote: '点击跳转到正文位置',
        resolve: '标记为已解决',
        reopen: '重新打开批注',
        deleteNote: '删除批注',
        resolvedTag: '已解决',
        close: '关闭批注面板',
      };
    }
    if (locale === 'ja') {
      return {
        title: 'メモ・注釈',
        all: 'すべて',
        open: '未解決',
        resolved: '解決済み',
        emptyTitle: '注釈はまだありません',
        emptyHint:
          'テキストを選択して右クリック →「メモを追加」で注釈を残せます。',
        emptyFilter: 'このフィルターに一致する注釈はありません。',
        placeholder: 'メモや気づきを入力… (⌘/Ctrl+Enter で保存)',
        commentAria: 'メモ内容',
        jumpToQuote: '本文の該当箇所へ移動',
        resolve: '解決済みにする',
        reopen: '未解決に戻す',
        deleteNote: '削除',
        resolvedTag: '解決済み',
        close: 'メモパネルを閉じる',
      };
    }
    return {
      title: 'Notes',
      all: 'All',
      open: 'Open',
      resolved: 'Resolved',
      emptyTitle: 'No notes yet',
      emptyHint:
        'Select any text and right-click → Add Note to attach remarks & thoughts.',
      emptyFilter: 'No notes match this filter.',
      placeholder: 'Write your note or thought… (⌘/Ctrl+Enter to save)',
      commentAria: 'Note comment',
      jumpToQuote: 'Jump to quoted text in document',
      resolve: 'Mark as resolved',
      reopen: 'Reopen note',
      deleteNote: 'Delete note',
      resolvedTag: 'Resolved',
      close: 'Close notes panel',
    };
  }, [locale]);

  const counts = useMemo(() => {
    let openCount = 0;
    let resolvedCount = 0;
    for (const n of notes) {
      if (n.resolved) resolvedCount++;
      else openCount++;
    }
    return { all: notes.length, open: openCount, resolved: resolvedCount };
  }, [notes]);

  const visibleNotes = useMemo(() => {
    if (filter === 'open') return notes.filter((n) => !n.resolved);
    if (filter === 'resolved') return notes.filter((n) => Boolean(n.resolved));
    return notes;
  }, [notes, filter]);

  if (!open && !isMobile) return null;

  const panelBody = (
    <aside
      className={
        isMobile
          ? 'w-full h-full flex flex-col select-none'
          : 'w-[310px] shrink-0 h-full border-l flex flex-col select-none'
      }
      style={{
        backgroundColor: 'var(--side-bar-bg-color)',
        borderColor: 'var(--border-color)',
        color: 'var(--text-color)',
      }}
      aria-label={labels.title}
    >
      {/* Header */}
      <div
        className="shrink-0 px-3.5 py-2.5 border-b flex items-center justify-between gap-2"
        style={{
          borderColor: 'var(--subtle-border-color)',
          backgroundColor: 'var(--panel-bg-color)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <ChatText
            size={18}
            weight="duotone"
            style={{ color: 'var(--accent-color)' }}
            className="shrink-0"
          />
          <h2
            className="text-[13.5px] font-semibold truncate"
            style={{ color: 'var(--heading-color)' }}
          >
            {labels.title}
          </h2>
          <span
            className="px-1.5 py-0.2 rounded-full text-[11px] font-medium tabular-nums"
            style={{
              backgroundColor: 'var(--active-item-bg)',
              color: 'var(--accent-color)',
            }}
          >
            {notes.length}
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          title={labels.close}
          aria-label={labels.close}
          className="p-1 rounded-md transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
          style={{ color: 'var(--muted-text-color)' }}
        >
          <X size={16} weight="bold" />
        </button>
      </div>

      {/* Filter Segmented Bar */}
      <div
        className="shrink-0 px-3 py-2 border-b"
        style={{ borderColor: 'var(--subtle-border-color)' }}
      >
        <div
          className="grid grid-cols-3 gap-1 p-0.5 rounded-lg border"
          style={{
            backgroundColor: 'var(--bg-color)',
            borderColor: 'var(--subtle-border-color)',
          }}
        >
          {(
            [
              { id: 'all', label: labels.all, count: counts.all },
              { id: 'open', label: labels.open, count: counts.open },
              { id: 'resolved', label: labels.resolved, count: counts.resolved },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className="px-2 py-1 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1"
                style={{
                  backgroundColor: active
                    ? 'var(--active-item-bg)'
                    : 'transparent',
                  color: active
                    ? 'var(--accent-color)'
                    : 'var(--muted-text-color)',
                }}
              >
                <span>{tab.label}</span>
                <span className="text-[10.5px] opacity-75 tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Notes List / Empty State */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
        {notes.length === 0 ? (
          <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center px-4">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center mb-3 border"
              style={{
                backgroundColor: 'var(--panel-bg-color)',
                borderColor: 'var(--subtle-border-color)',
                color: 'var(--accent-color)',
              }}
            >
              <NotePencil size={22} weight="duotone" />
            </div>
            <p
              className="text-[13px] font-semibold mb-1.5"
              style={{ color: 'var(--heading-color)' }}
            >
              {labels.emptyTitle}
            </p>
            <p
              className="text-[12px] leading-[1.55]"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {labels.emptyHint}
            </p>
          </div>
        ) : visibleNotes.length === 0 ? (
          <div className="py-12 text-center">
            <p
              className="text-[12.5px]"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {labels.emptyFilter}
            </p>
          </div>
        ) : (
          visibleNotes.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              isActive={activeNoteId === note.id}
              locale={locale}
              labels={labels}
              onSelect={() => onSelectNote(note.id)}
              onUpdate={(patch) => onUpdateNote(note.id, patch)}
              onDelete={() => onDeleteNote(note.id)}
            />
          ))
        )}
      </div>
    </aside>
  );

  if (isMobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && open) {
            onClose();
          }
        }}
        direction="right"
      >
        <DrawerContent
          direction="right"
          showHandle={false}
          className="p-0 overflow-hidden bg-[var(--side-bar-bg-color)]"
          style={{
            width: 'min(330px, 90vw)',
            paddingTop: 'env(safe-area-inset-top, 0px)',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
        >
          <DrawerTitle className="sr-only">{labels.title}</DrawerTitle>
          <DrawerDescription className="sr-only">{labels.title}</DrawerDescription>
          {panelBody}
        </DrawerContent>
      </Drawer>
    );
  }

  return panelBody;
};
