import React, { useEffect, useRef, useState } from 'react';
import {
  CaretDown,
  CaretUp,
  Code,
  Eye,
  SidebarSimple,
  TextAlignCenter,
  X,
} from '@phosphor-icons/react';
import type {
  DocumentStats,
  EditorSettings,
  EmacsStatusState,
} from '../types';
import { useI18n } from '../i18n';
import { formatShortcut, getActionShortcutLabel } from '../editor/keymaps';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui';

export interface StatusBarProps {
  settings: EditorSettings;
  stats: DocumentStats;
  emacsStatus: EmacsStatusState;
  onToggleSidebar: () => void;
  onToggleSourceMode: () => void;
  onToggleFocusMode: () => void;
  onToggleTypewriterMode: () => void;
  onToggleEmacsMode: () => void;
  onMinibufferChange: (value: string) => void;
  onMinibufferSubmit: (value: string) => void;
  onMinibufferCancel: () => void;
  onIsearchNext: () => void;
  onIsearchPrev: () => void;
  onQueryReplaceConfirm: (action: 'yes' | 'no' | 'all' | 'quit') => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  settings,
  stats,
  emacsStatus,
  onToggleSidebar,
  onToggleSourceMode,
  onToggleFocusMode,
  onToggleTypewriterMode,
  onToggleEmacsMode,
  onMinibufferChange,
  onMinibufferSubmit,
  onMinibufferCancel,
  onIsearchNext,
  onIsearchPrev,
  onQueryReplaceConfirm,
}) => {
  const { t } = useI18n();
  const [statsOpen, setStatsOpen] = useState(false);
  const [echoVisible, setEchoVisible] = useState(false);
  const minibufferInputRef = useRef<HTMLInputElement>(null);

  const isMinibufferActive = emacsStatus.minibufferMode !== 'none';
  const isConfirmMode = emacsStatus.minibufferMode === 'query-replace-confirm';
  const isIsearch =
    emacsStatus.minibufferMode === 'isearch-forward' ||
    emacsStatus.minibufferMode === 'isearch-backward';

  // Auto-fade transient echo messages after 3.2s
  useEffect(() => {
    if (!emacsStatus.message) {
      setEchoVisible(false);
      return;
    }
    setEchoVisible(true);
    const timer = setTimeout(() => setEchoVisible(false), 3200);
    return () => clearTimeout(timer);
  }, [emacsStatus.message, emacsStatus.messageSeq]);

  // Focus minibuffer input whenever minibuffer mode opens/changes
  useEffect(() => {
    if (isMinibufferActive && !isConfirmMode && minibufferInputRef.current) {
      minibufferInputRef.current.focus();
    }
  }, [isMinibufferActive, isConfirmMode, emacsStatus.minibufferMode]);

  // Global keyboard handler for query-replace-confirm mode ([y], [n], [!], [q], Esc, C-g)
  useEffect(() => {
    if (!isConfirmMode) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' || (event.ctrlKey && event.key.toLowerCase() === 'g')) {
        event.preventDefault();
        event.stopPropagation();
        onQueryReplaceConfirm('quit');
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'y' || key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        onQueryReplaceConfirm('yes');
      } else if (key === 'n' || key === 'backspace') {
        event.preventDefault();
        event.stopPropagation();
        onQueryReplaceConfirm('no');
      } else if (key === '!') {
        event.preventDefault();
        event.stopPropagation();
        onQueryReplaceConfirm('all');
      } else if (key === 'q' || key === 'enter') {
        event.preventDefault();
        event.stopPropagation();
        onQueryReplaceConfirm('quit');
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isConfirmMode, onQueryReplaceConfirm]);

  const minibufferPrompt = (() => {
    switch (emacsStatus.minibufferMode) {
      case 'isearch-forward':
        return 'I-search:';
      case 'isearch-backward':
        return 'I-search backward:';
      case 'goto-line':
        return 'Goto line:';
      case 'query-replace-find':
        return 'Query replace:';
      case 'query-replace-with':
        return `Replace "${emacsStatus.replaceTarget ?? ''}" with:`;
      case 'query-replace-confirm':
        return 'Query replace:';
      default:
        return '';
    }
  })();

  const handleMinibufferKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent?.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' || (event.ctrlKey && event.key.toLowerCase() === 'g')) {
      event.preventDefault();
      event.stopPropagation();
      onMinibufferCancel();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      onMinibufferSubmit(emacsStatus.minibufferQuery);
      return;
    }
    if (isIsearch && event.ctrlKey && !event.metaKey && !event.altKey) {
      const k = event.key.toLowerCase();
      if (k === 's') {
        event.preventDefault();
        event.stopPropagation();
        onIsearchNext();
      } else if (k === 'r') {
        event.preventDefault();
        event.stopPropagation();
        onIsearchPrev();
      }
    }
  };

  return (
    <footer
      className="typomark-statusbar h-[28px] shrink-0 select-none flex items-center justify-between gap-2 px-3 text-[11.5px] border-t relative z-30"
      style={{
        backgroundColor: 'var(--ui-surface-bar)',
        borderColor: 'var(--ui-border-subtle)',
        color: 'var(--ui-ink-muted)',
      }}
    >
      {/* Left: Typora Mode Toggles & Emacs Status */}
      <div className="flex items-center gap-1 min-w-0 shrink-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          title="Toggle Sidebar (Cmd+Shift+L)"
          className="p-1 rounded-full transition-colors cursor-pointer hover:bg-[var(--ui-surface-hover)] hover:text-[var(--ui-ink)]"
          style={{
            color: settings.sidebarOpen
              ? 'var(--ui-ink)'
              : 'var(--ui-ink-muted)',
          }}
          aria-label="Toggle Sidebar"
        >
          <SidebarSimple className="w-3.5 h-3.5" weight={settings.sidebarOpen ? 'duotone' : 'regular'} />
        </button>

        <button
          type="button"
          onClick={onToggleSourceMode}
          title={`Toggle Source Code Mode (${getActionShortcutLabel('view.toggleSourceMode')})`}
          className="px-1.5 py-0.5 rounded-full flex items-center gap-1 transition-colors cursor-pointer hover:bg-[var(--ui-surface-hover)] hover:text-[var(--ui-ink)]"
          style={{
            backgroundColor: settings.sourceMode ? 'var(--ui-surface-active)' : undefined,
            color: settings.sourceMode
              ? 'var(--ui-ink)'
              : 'var(--ui-ink-muted)',
          }}
          aria-label="Toggle Source Code Mode"
        >
          <Code className="w-3.5 h-3.5" weight="regular" />
        </button>

        <button
          type="button"
          onClick={onToggleFocusMode}
          title={`Toggle Focus Mode (F8 / ${formatShortcut('Alt-Shift-8')})`}
          className="px-2 py-0.5 rounded-full text-[11px] flex items-center gap-1 transition-colors cursor-pointer hover:bg-[var(--ui-surface-hover)] hover:text-[var(--ui-ink)] hidden sm:inline-flex"
          style={{
            backgroundColor: settings.focusMode ? 'var(--ui-surface-active)' : undefined,
            color: settings.focusMode
              ? 'var(--ui-ink)'
              : 'var(--ui-ink-muted)',
          }}
        >
          <Eye className="w-3 h-3" weight={settings.focusMode ? 'duotone' : 'regular'} />
          <span>{t('status.focus')}</span>
          <span className="opacity-55 font-mono text-[10px]">F8</span>
        </button>

        <button
          type="button"
          onClick={onToggleTypewriterMode}
          title={`Toggle Typewriter Mode (F9 / ${formatShortcut('Alt-Shift-9')})`}
          className="px-2 py-0.5 rounded-full text-[11px] flex items-center gap-1 transition-colors cursor-pointer hover:bg-[var(--ui-surface-hover)] hover:text-[var(--ui-ink)] hidden md:inline-flex"
          style={{
            backgroundColor: settings.typewriterMode
              ? 'var(--ui-surface-active)'
              : undefined,
            color: settings.typewriterMode
              ? 'var(--ui-ink)'
              : 'var(--ui-ink-muted)',
          }}
        >
          <TextAlignCenter className="w-3 h-3" weight="regular" />
          <span>{t('status.typewriter')}</span>
          <span className="opacity-55 font-mono text-[10px]">F9</span>
        </button>

        <div
          className="h-3 border-l mx-0.5"
          style={{ borderColor: 'var(--ui-border-subtle)' }}
        />

        {/* Emacs Mode Toggle Pill */}
        <button
          type="button"
          onClick={onToggleEmacsMode}
          title={
            settings.emacsMode
              ? 'Emacs Keybindings Active (click to disable)'
              : 'Emacs Keybindings Disabled (click to enable)'
          }
          className="px-2.5 py-0.5 rounded-full text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer hover:bg-[var(--ui-pill-bg-hover)]"
          style={{
            backgroundColor: settings.emacsMode ? 'var(--ui-pill-bg)' : undefined,
            color: settings.emacsMode ? 'var(--ui-ink)' : 'var(--ui-ink-muted)',
          }}
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{
              backgroundColor: settings.emacsMode ? 'var(--ui-success)' : 'var(--ui-ink-subtle)',
              opacity: settings.emacsMode ? 1 : 0.5,
            }}
          />
          <span>Emacs</span>
        </button>

        {/* Live Emacs Indicators (when minibuffer is closed) */}
        {!isMinibufferActive && settings.emacsMode && (
          <div className="flex items-center gap-1.5 ml-1 min-w-0">
            {emacsStatus.prefix ? (
              <span
                className="px-2 py-0.2 rounded-full font-mono text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--ui-cta-bg)',
                  color: 'var(--ui-cta-fg)',
                }}
              >
                {emacsStatus.prefix}-
              </span>
            ) : null}

            {emacsStatus.markActive ? (
              <span
                className="px-2 py-0.2 rounded-full font-mono text-[10px] font-semibold tracking-wide"
                style={{
                  backgroundColor: 'var(--ui-surface-active)',
                  color: 'var(--ui-ink)',
                }}
              >
                MARK
              </span>
            ) : null}

            {echoVisible && emacsStatus.message ? (
              <span
                className="font-mono text-[11px] truncate max-w-[260px]"
                style={{ color: 'var(--ui-ink-body)' }}
              >
                {emacsStatus.message}
              </span>
            ) : null}
          </div>
        )}
      </div>

      {/* Center: Integrated Emacs Minibuffer */}
      {isMinibufferActive ? (
        <div
          className="flex-1 min-w-0 max-w-[560px] mx-auto flex items-center gap-2 px-2.5 h-[22px] rounded-full border"
          style={{
            backgroundColor: 'var(--ui-surface-elevated)',
            borderColor: 'var(--ui-border-strong)',
            color: 'var(--ui-ink)',
          }}
        >
          <span
            className="font-mono text-[11px] font-semibold shrink-0"
            style={{ color: 'var(--ui-ink)' }}
          >
            {minibufferPrompt}
          </span>

          {isConfirmMode ? (
            <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-x-auto">
              <button
                type="button"
                onClick={() => onQueryReplaceConfirm('yes')}
                className="px-1.5 py-0.2 rounded text-[11px] font-mono cursor-pointer hover:bg-[var(--hover-bg)] border"
                style={{ borderColor: 'var(--border-color)' }}
              >
                [y] Replace
              </button>
              <button
                type="button"
                onClick={() => onQueryReplaceConfirm('no')}
                className="px-1.5 py-0.2 rounded text-[11px] font-mono cursor-pointer hover:bg-[var(--hover-bg)] border"
                style={{ borderColor: 'var(--border-color)' }}
              >
                [n] Skip
              </button>
              <button
                type="button"
                onClick={() => onQueryReplaceConfirm('all')}
                className="px-1.5 py-0.2 rounded text-[11px] font-mono cursor-pointer hover:bg-[var(--hover-bg)] border"
                style={{ borderColor: 'var(--border-color)' }}
              >
                [!] All
              </button>
              <button
                type="button"
                onClick={() => onQueryReplaceConfirm('quit')}
                className="px-1.5 py-0.2 rounded text-[11px] font-mono cursor-pointer hover:bg-[var(--hover-bg)] border"
                style={{ borderColor: 'var(--border-color)' }}
              >
                [q] Quit
              </button>
              {emacsStatus.minibufferInfo ? (
                <span
                  className="ml-auto font-mono text-[10.5px] shrink-0"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  {emacsStatus.minibufferInfo}
                </span>
              ) : null}
            </div>
          ) : (
            <>
              <input
                ref={minibufferInputRef}
                type={emacsStatus.minibufferMode === 'goto-line' ? 'number' : 'text'}
                min={emacsStatus.minibufferMode === 'goto-line' ? 1 : undefined}
                value={emacsStatus.minibufferQuery}
                onChange={(e) => onMinibufferChange(e.target.value)}
                onKeyDown={handleMinibufferKeyDown}
                placeholder={
                  emacsStatus.minibufferMode === 'goto-line'
                    ? 'Line number…'
                    : 'Type and press Enter…'
                }
                className="flex-1 min-w-0 bg-transparent outline-none font-mono text-[11.5px]"
                style={{ color: 'var(--text-color)' }}
                aria-label={minibufferPrompt}
              />

              {emacsStatus.minibufferInfo ? (
                <span
                  className="font-mono text-[10.5px] shrink-0 px-1"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  {emacsStatus.minibufferInfo}
                </span>
              ) : null}

              {isIsearch ? (
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={onIsearchPrev}
                    title="Previous match (C-r)"
                    className="p-0.5 rounded hover:bg-[var(--hover-bg)] cursor-pointer"
                    style={{ color: 'var(--muted-text-color)' }}
                    aria-label="Previous match"
                  >
                    <CaretUp className="w-3 h-3" weight="bold" />
                  </button>
                  <button
                    type="button"
                    onClick={onIsearchNext}
                    title="Next match (C-s)"
                    className="p-0.5 rounded hover:bg-[var(--hover-bg)] cursor-pointer"
                    style={{ color: 'var(--muted-text-color)' }}
                    aria-label="Next match"
                  >
                    <CaretDown className="w-3 h-3" weight="bold" />
                  </button>
                </div>
              ) : null}

              <button
                type="button"
                onClick={onMinibufferCancel}
                title="Cancel (Esc / C-g)"
                className="p-0.5 rounded hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
                style={{ color: 'var(--muted-text-color)' }}
                aria-label="Cancel minibuffer"
              >
                <X className="w-3 h-3" weight="bold" />
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="flex-1" />
      )}

      {/* Right: Interactive Words / Characters Counter + Typora Stats Popover (Radix Popover) */}
      <div className="shrink-0">
        <Popover open={statsOpen} onOpenChange={setStatsOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              title="Click for full document statistics"
              className="px-2 py-0.5 rounded transition-colors cursor-pointer hover:bg-[var(--hover-bg)] flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-color)]/45"
              style={{
                backgroundColor: statsOpen ? 'var(--active-item-bg)' : undefined,
                color: statsOpen ? 'var(--accent-color)' : 'var(--muted-text-color)',
              }}
            >
              <span className="tabular-nums font-medium">
                {t('status.words', { count: stats.words.toLocaleString() })}
              </span>
              <span className="opacity-50 hidden sm:inline">·</span>
              <span className="tabular-nums hidden sm:inline">
                {t('status.chars', { count: stats.characters.toLocaleString() })}
              </span>
            </button>
          </PopoverTrigger>

          <PopoverContent
            side="top"
            align="end"
            sideOffset={8}
            className="w-64 p-3.5 rounded-lg"
            aria-label={t('status.docStats')}
          >
            <div
              className="flex items-center justify-between mb-2.5 pb-2 border-b"
              style={{ borderColor: 'var(--subtle-border-color)' }}
            >
              <span
                className="text-[12px] font-semibold"
                style={{ color: 'var(--heading-color)' }}
              >
                {t('status.docStats')}
              </span>
              <span
                className="text-[11px] px-1.5 py-0.5 rounded"
                style={{
                  backgroundColor: 'var(--active-item-bg)',
                  color: 'var(--accent-color)',
                }}
              >
                {t('status.minRead', { count: Math.max(1, stats.readingTimeMinutes) })}
              </span>
            </div>

            <dl className="space-y-1.5 text-[12px]">
              <StatRow label={t('status.wordsLabel')} value={stats.words} />
              <StatRow label={t('status.cjkChars')} value={stats.cjkChars} />
              <StatRow label={t('status.charsLabel')} value={stats.characters} />
              <StatRow label={t('status.noSpaces')} value={stats.charactersNoSpaces} />
              <StatRow label={t('status.lines')} value={stats.lines} />
              <StatRow label={t('status.paragraphs')} value={stats.paragraphs} />
            </dl>
          </PopoverContent>
        </Popover>
      </div>
    </footer>
  );
};

const StatRow: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <div className="flex items-center justify-between">
    <dt style={{ color: 'var(--muted-text-color)' }}>{label}</dt>
    <dd
      className="font-mono tabular-nums font-medium"
      style={{ color: 'var(--heading-color)' }}
    >
      {value.toLocaleString()}
    </dd>
  </div>
);
