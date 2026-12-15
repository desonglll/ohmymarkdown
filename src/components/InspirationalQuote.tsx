import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowsClockwise, Check, PencilSimple, Quotes, X } from '@phosphor-icons/react';
import {
  getDailyQuoteIndex,
  INSPIRATIONAL_QUOTES,
} from '../data/inspirationalQuotes';
import { useI18n } from '../i18n';

const CUSTOM_MOTTO_STORAGE_KEY = 'typomark-custom-motto';
const QUOTE_INDEX_STORAGE_KEY = 'typomark-quote-index';

export interface InspirationalQuoteProps {
  /** Compact mobile variant rendered as a subtle thin strip */
  compact?: boolean;
  className?: string;
}

function readStoredCustomMotto(): string {
  try {
    return window.localStorage.getItem(CUSTOM_MOTTO_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

function readStoredQuoteIndex(listLength: number): number {
  try {
    const raw = window.sessionStorage.getItem(QUOTE_INDEX_STORAGE_KEY);
    if (raw !== null) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return parsed % Math.max(1, listLength);
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return getDailyQuoteIndex(listLength);
}

export const InspirationalQuote: React.FC<InspirationalQuoteProps> = ({
  compact = false,
  className = '',
}) => {
  const { locale } = useI18n();
  const quotes = useMemo(
    () => INSPIRATIONAL_QUOTES[locale] ?? INSPIRATIONAL_QUOTES['zh-CN'],
    [locale]
  );

  const [quoteIndex, setQuoteIndex] = useState<number>(() =>
    readStoredQuoteIndex(quotes.length)
  );
  const [customMotto, setCustomMotto] = useState<string>(() => readStoredCustomMotto());
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [fading, setFading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fadeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setQuoteIndex((prev) => prev % Math.max(1, quotes.length));
  }, [quotes.length]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  useEffect(() => {
    return () => {
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
      }
    };
  }, []);

  const pick = useCallback(
    (zh: string, en: string, ja: string) =>
      locale === 'zh-CN' ? zh : locale === 'ja' ? ja : en,
    [locale]
  );

  const currentQuote = quotes[quoteIndex % quotes.length] ?? quotes[0];

  const cycleNextQuote = useCallback(() => {
    if (editing) return;
    if (customMotto) {
      // If user has a custom motto, clicking the refresh icon clears custom mode temporarily
      // or cycles curated quotes while keeping custom motto cleared on explicit switch.
      try {
        window.localStorage.removeItem(CUSTOM_MOTTO_STORAGE_KEY);
      } catch {
        // Ignore
      }
      setCustomMotto('');
    }
    setFading(true);
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
    }
    fadeTimerRef.current = window.setTimeout(() => {
      setQuoteIndex((prev) => {
        const next = (prev + 1) % Math.max(1, quotes.length);
        try {
          window.sessionStorage.setItem(QUOTE_INDEX_STORAGE_KEY, String(next));
        } catch {
          // Ignore
        }
        return next;
      });
      setFading(false);
    }, 110);
  }, [customMotto, editing, quotes.length]);

  const startEditing = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      setDraft(customMotto || currentQuote.text);
      setEditing(true);
    },
    [customMotto, currentQuote.text]
  );

  const commitEdit = useCallback(() => {
    const cleaned = draft.trim().slice(0, 120);
    setCustomMotto(cleaned);
    try {
      if (cleaned) {
        window.localStorage.setItem(CUSTOM_MOTTO_STORAGE_KEY, cleaned);
      } else {
        window.localStorage.removeItem(CUSTOM_MOTTO_STORAGE_KEY);
      }
    } catch {
      // Ignore
    }
    setEditing(false);
  }, [draft]);

  const cancelEdit = useCallback(() => {
    setEditing(false);
  }, []);

  const displayText = customMotto || currentQuote.text;
  const displayAuthor = customMotto ? undefined : currentQuote.author;
  const fullTooltip = displayAuthor
    ? `「${displayText}」 — ${displayAuthor}\n${pick(
        '点击换一句 · 点击铅笔自定义座右铭',
        'Click for next quote · Click pencil to set custom motto',
        'クリックで次の言葉 · 鉛筆でカスタム座右の銘を設定'
      )}`
    : `${displayText}\n${pick(
        '点击切换每日一句 · 点击铅笔编辑座右铭（留空恢复每日名言）',
        'Click to resume daily quotes · Click pencil to edit (clear to reset)',
        'クリックで日替わり名言へ · 鉛筆で編集（空欄でリセット）'
      )}`;

  if (editing) {
    return (
      <div
        className={`inline-flex items-center gap-1 min-w-0 max-w-full ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          type="text"
          value={draft}
          maxLength={120}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitEdit}
          onKeyDown={(e) => {
            if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              commitEdit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancelEdit();
            }
          }}
          placeholder={pick(
            '输入你的专属励志座右铭（留空恢复每日精选）…',
            'Type your personal motto (leave blank for daily quotes)…',
            '座右の銘を入力（空欄で日替わり名言に戻す）…'
          )}
          className="w-[220px] sm:w-[280px] lg:w-[320px] px-2 py-0.5 text-[12px] rounded-md border outline-none"
          style={{
            backgroundColor: 'var(--bg-color)',
            borderColor: 'var(--accent-color)',
            color: 'var(--text-color)',
          }}
          aria-label={pick('自定义励志语录', 'Custom inspirational motto', 'カスタム座右の銘')}
        />
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            commitEdit();
          }}
          className="p-1 rounded hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
          style={{ color: 'var(--accent-color)' }}
          aria-label={pick('保存', 'Save', '保存')}
        >
          <Check size={12} weight="bold" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            cancelEdit();
          }}
          className="p-1 rounded hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
          style={{ color: 'var(--muted-text-color)' }}
          aria-label={pick('取消', 'Cancel', 'キャンセル')}
        >
          <X size={12} weight="bold" />
        </button>
      </div>
    );
  }

  return (
    <div
      className={`group inline-flex items-center gap-1.5 min-w-0 max-w-full ${className}`}
      title={fullTooltip}
    >
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={cycleNextQuote}
        className={`inline-flex items-center gap-1.5 min-w-0 max-w-full rounded-md transition-all duration-150 cursor-pointer hover:bg-[var(--hover-bg)] ${
          compact ? 'px-2 py-0.5 text-[11px]' : 'px-2 py-1 text-[11.5px]'
        }`}
        style={{
          color: 'var(--muted-text-color)',
          opacity: fading ? 0.25 : 1,
        }}
        aria-label={pick(
          `励志语录：${displayText}，点击切换下一句`,
          `Inspirational quote: ${displayText}. Click for next quote`,
          `名言: ${displayText}。クリックで次へ`
        )}
      >
        <Quotes
          size={compact ? 11 : 12}
          weight="duotone"
          className="shrink-0 opacity-70"
          style={{ color: 'var(--accent-color)' }}
          aria-hidden="true"
        />
        <span className="truncate italic tracking-[0.01em] leading-snug">
          {displayText}
        </span>
        {displayAuthor ? (
          <span
            className="hidden 2xl:inline shrink-0 text-[10.5px] opacity-65 not-italic"
            style={{ color: 'var(--muted-text-color)' }}
          >
            — {displayAuthor}
          </span>
        ) : null}
      </button>

      {/* Subtle hover controls: next quote & custom motto */}
      {!compact ? (
        <span className="inline-flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={cycleNextQuote}
            className="p-1 rounded hover:bg-[var(--hover-bg)] cursor-pointer"
            style={{ color: 'var(--muted-text-color)' }}
            title={pick('换一句励志语录', 'Next quote', '次の言葉')}
            aria-label={pick('换一句励志语录', 'Next quote', '次の言葉')}
          >
            <ArrowsClockwise size={11} weight="regular" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={startEditing}
            className="p-1 rounded hover:bg-[var(--hover-bg)] cursor-pointer"
            style={{ color: 'var(--muted-text-color)' }}
            title={pick('自定义我的座右铭', 'Customize my motto', '座右の銘を編集')}
            aria-label={pick('自定义我的座右铭', 'Customize my motto', '座右の銘を編集')}
          >
            <PencilSimple size={11} weight="regular" />
          </button>
        </span>
      ) : null}
    </div>
  );
};
