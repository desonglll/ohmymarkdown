import type { TyporaTheme } from '../types';

export interface ThemeDescriptor {
  id: TyporaTheme;
  label: string;
  swatch: string;
  bg: string;
  ink: string;
  accent: string;
  desc: string;
  isDark: boolean;
}

/**
 * Single source of truth for all OhMyMarkdown themes.
 * Adding a new theme only requires adding a CSS file in `src/styles/themes/`,
 * importing it in `src/styles/index.css`, and appending an entry here.
 */
export const THEME_REGISTRY: readonly ThemeDescriptor[] = [
  {
    id: 'github',
    label: 'GitHub',
    swatch: '#ffffff',
    bg: '#ffffff',
    ink: '#16191d',
    accent: '#0969da',
    desc: 'Crisp classic light',
    isDark: false,
  },
  {
    id: 'gemini',
    label: 'Gemini',
    swatch: '#d3e3fd',
    bg: '#ffffff',
    ink: '#1f1f1f',
    accent: '#1a73e8',
    desc: 'Google Gemini clean card',
    isDark: false,
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    swatch: '#ececec',
    bg: '#ffffff',
    ink: '#0d0d0d',
    accent: '#10a37f',
    desc: 'OpenAI ChatGPT editorial',
    isDark: false,
  },
  {
    id: 'newsprint',
    label: 'Newsprint',
    swatch: '#f3f2ee',
    bg: '#f3f2ee',
    ink: '#1f0909',
    accent: '#7a2e2e',
    desc: 'Warm serif paper',
    isDark: false,
  },
  {
    id: 'night',
    label: 'Night',
    swatch: '#363b40',
    bg: '#363b40',
    ink: '#dedede',
    accent: '#6ea8fe',
    desc: 'Iconic dark mode',
    isDark: true,
  },
  {
    id: 'vue',
    label: 'Vue',
    swatch: '#42b983',
    bg: '#ffffff',
    ink: '#34495e',
    accent: '#42b983',
    desc: 'Clean emerald accent',
    isDark: false,
  },
  {
    id: 'gothic',
    label: 'Gothic',
    swatch: '#fcfcfc',
    bg: '#fcfcfc',
    ink: '#333333',
    accent: '#2c3e50',
    desc: 'Minimalist sans',
    isDark: false,
  },
] as const;

export const VALID_THEME_IDS: ReadonlySet<TyporaTheme> = new Set(
  THEME_REGISTRY.map((t) => t.id)
);

export function isValidTheme(value: unknown): value is TyporaTheme {
  return typeof value === 'string' && VALID_THEME_IDS.has(value as TyporaTheme);
}

export function getThemeMeta(id: TyporaTheme): ThemeDescriptor {
  return THEME_REGISTRY.find((t) => t.id === id) ?? THEME_REGISTRY[0];
}
