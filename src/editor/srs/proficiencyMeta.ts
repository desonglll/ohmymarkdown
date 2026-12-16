import type { ProficiencyLevel } from './types';

export interface ProficiencyVisualMeta {
  level: ProficiencyLevel;
  label: string;
  /** Primary semantic accent color */
  color: string;
  /** Subtle background tint */
  bg: string;
  /** Border accent */
  border: string;
}

export function getProficiencyVisualMeta(
  level: ProficiencyLevel,
  locale: 'zh-CN' | 'en' | 'ja' = 'zh-CN'
): ProficiencyVisualMeta {
  const pick = (zh: string, en: string, ja: string) =>
    locale === 'zh-CN' ? zh : locale === 'ja' ? ja : en;

  switch (level) {
    case 'new':
      return {
        level,
        label: pick('新卡片', 'New', '新規'),
        color: '#64748b',
        bg: 'rgba(100, 116, 139, 0.12)',
        border: 'rgba(100, 116, 139, 0.25)',
      };
    case 'learning':
      return {
        level,
        label: pick('学习中', 'Learning', '学習中'),
        color: '#d97706',
        bg: 'rgba(217, 119, 6, 0.12)',
        border: 'rgba(217, 119, 6, 0.28)',
      };
    case 'due':
      return {
        level,
        label: pick('待复习', 'Due', '復習待ち'),
        color: '#dc2626',
        bg: 'rgba(220, 38, 38, 0.11)',
        border: 'rgba(220, 38, 38, 0.28)',
      };
    case 'familiar':
      return {
        level,
        label: pick('熟悉', 'Familiar', '定着中'),
        color: '#2563eb',
        bg: 'rgba(37, 99, 235, 0.11)',
        border: 'rgba(37, 99, 235, 0.26)',
      };
    case 'mastered':
      return {
        level,
        label: pick('已掌握', 'Mastered', '習得済み'),
        color: '#059669',
        bg: 'rgba(5, 150, 105, 0.12)',
        border: 'rgba(5, 150, 105, 0.28)',
      };
  }
}
