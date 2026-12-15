import { useCallback } from 'react';
import { create } from 'zustand';
import { en } from './locales/en';
import { zhCN } from './locales/zh-CN';
import { ja } from './locales/ja';
import type {
  Locale,
  LocaleOption,
  TranslationDictionary,
  TranslationKey,
  TranslationVars,
} from './types';

export type {
  Locale,
  LocaleOption,
  TranslationDictionary,
  TranslationKey,
  TranslationVars,
};

export const LOCALE_STORAGE_KEY = 'typomark-locale';

export const LOCALE_OPTIONS: LocaleOption[] = [
  { code: 'zh-CN', label: 'Chinese (Simplified)', nativeLabel: '简体中文' },
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'ja', label: 'Japanese', nativeLabel: '日本語' },
];

export const DICTIONARIES: Record<Locale, TranslationDictionary> = {
  en,
  'zh-CN': zhCN,
  ja,
};

export function isValidLocale(value: unknown): value is Locale {
  return value === 'zh-CN' || value === 'en' || value === 'ja';
}

export function resolveLocaleFromLanguage(lang: string | undefined | null): Locale {
  if (!lang) return 'en';
  const normalized = lang.toLowerCase().trim();
  if (normalized.startsWith('zh')) return 'zh-CN';
  if (normalized.startsWith('ja')) return 'ja';
  return 'en';
}

export function detectInitialLocale(): Locale {
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
      if (isValidLocale(stored)) {
        return stored;
      }
    }
  } catch {
    // Ignore storage access errors (private browsing / restricted environments)
  }

  try {
    if (typeof navigator !== 'undefined' && navigator.language) {
      return resolveLocaleFromLanguage(navigator.language);
    }
  } catch {
    // Ignore navigator access errors
  }

  return 'en';
}

function persistLocale(locale: Locale): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    }
  } catch {
    // Ignore storage write errors
  }
}

function syncDocumentLang(locale: Locale): void {
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = locale;
    }
  } catch {
    // Ignore DOM access errors in headless/SSR test environments
  }
}

export function interpolate(
  template: string,
  vars?: TranslationVars
): string {
  if (!vars) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const value = vars[key];
    return value !== undefined ? String(value) : match;
  });
}

export function translate(
  locale: Locale,
  key: TranslationKey,
  vars?: TranslationVars
): string {
  const dict = DICTIONARIES[locale] ?? DICTIONARIES.en;
  const template = dict[key] ?? DICTIONARIES.en[key] ?? key;
  return interpolate(template, vars);
}

export interface I18nState {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  applyRemoteLocale: (locale: Locale) => void;
}

const initialLocale = detectInitialLocale();
syncDocumentLang(initialLocale);

const localeChangeListeners = new Set<(locale: Locale) => void>();

export function onUserLocaleChange(listener: (locale: Locale) => void): () => void {
  localeChangeListeners.add(listener);
  return () => {
    localeChangeListeners.delete(listener);
  };
}

export const useI18nStore = create<I18nState>((set, get) => ({
  locale: initialLocale,
  setLocale: (locale: Locale) => {
    if (!isValidLocale(locale)) return;
    const changed = get().locale !== locale;
    persistLocale(locale);
    syncDocumentLang(locale);
    set({ locale });
    if (changed) {
      for (const listener of localeChangeListeners) {
        try {
          listener(locale);
        } catch {
          // Ignore subscriber errors
        }
      }
    }
  },
  applyRemoteLocale: (locale: Locale) => {
    if (!isValidLocale(locale)) return;
    persistLocale(locale);
    syncDocumentLang(locale);
    set({ locale });
  },
}));

/**
 * Standalone translation function for non-React contexts (stores, commands, utilities).
 */
export function t(
  key: TranslationKey,
  vars?: TranslationVars,
  localeOverride?: Locale
): string {
  const locale = localeOverride ?? useI18nStore.getState().locale;
  return translate(locale, key, vars);
}

/**
 * Reactive React hook subscribing to the current locale and returning `{ locale, setLocale, t }`.
 */
export function useI18n(): {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey, vars?: TranslationVars) => string;
} {
  const locale = useI18nStore((state) => state.locale);
  const setLocale = useI18nStore((state) => state.setLocale);

  const boundT = useCallback(
    (key: TranslationKey, vars?: TranslationVars) => translate(locale, key, vars),
    [locale]
  );

  return { locale, setLocale, t: boundT };
}
