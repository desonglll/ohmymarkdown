import type { en } from './locales/en';

export type Locale = 'zh-CN' | 'en' | 'ja';

export interface LocaleOption {
  code: Locale;
  label: string;
  nativeLabel: string;
}

export type TranslationKey = keyof typeof en;

export type TranslationDictionary = Record<TranslationKey, string>;

export type TranslationVars = Record<string, string | number>;
