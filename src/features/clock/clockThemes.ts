/**
 * Faithfully ported color palettes & configuration model from `ohmyclock`
 * (iPhone StandBy-inspired floating timepiece).
 */

export type StandByClockStyle = 'digital' | 'analog' | 'flip';
export type StandByClockThemeId = 'standByClassic' | 'nightRed' | 'warmAmber' | 'graphite';

export interface StandByClockPalette {
  id: StandByClockThemeId;
  labelZh: string;
  labelEn: string;
  swatch: string;
  background: string;
  ambientGlow: string;
  primaryInk: string;
  secondaryInk: string;
  accent: string;
  bezelBorder: string;
  tileSurface: string;
}

export const STANDBY_CLOCK_PALETTES: Record<StandByClockThemeId, StandByClockPalette> = {
  standByClassic: {
    id: 'standByClassic',
    labelZh: 'StandBy 经典',
    labelEn: 'StandBy Classic',
    swatch: '#ff9500',
    background: '#0a0a0d',
    ambientGlow: 'rgba(255, 255, 255, 0.065)',
    primaryInk: '#f7f7fa',
    secondaryInk: 'rgba(255, 255, 255, 0.42)',
    accent: '#ff9500',
    bezelBorder: 'rgba(255, 255, 255, 0.14)',
    tileSurface: '#15151a',
  },
  nightRed: {
    id: 'nightRed',
    labelZh: '夜间红',
    labelEn: 'Night Red',
    swatch: '#ff3b30',
    background: '#080303',
    ambientGlow: 'rgba(242, 41, 36, 0.16)',
    primaryInk: '#ff3b30',
    secondaryInk: 'rgba(242, 56, 46, 0.48)',
    accent: '#ff523d',
    bezelBorder: 'rgba(255, 61, 51, 0.24)',
    tileSurface: '#140707',
  },
  warmAmber: {
    id: 'warmAmber',
    labelZh: '暖琥珀',
    labelEn: 'Warm Amber',
    swatch: '#ff9e1f',
    background: '#0c0a08',
    ambientGlow: 'rgba(255, 173, 64, 0.13)',
    primaryInk: '#ffd68f',
    secondaryInk: 'rgba(255, 199, 112, 0.45)',
    accent: '#ff9e1f',
    bezelBorder: 'rgba(255, 199, 107, 0.2)',
    tileSurface: '#18130d',
  },
  graphite: {
    id: 'graphite',
    labelZh: '石墨灰',
    labelEn: 'Graphite',
    swatch: '#9ca3af',
    background: '#121316',
    ambientGlow: 'rgba(255, 255, 255, 0.045)',
    primaryInk: '#d6dbe3',
    secondaryInk: 'rgba(255, 255, 255, 0.34)',
    accent: '#f5f5fa',
    bezelBorder: 'rgba(255, 255, 255, 0.13)',
    tileSurface: '#1b1d22',
  },
};

export const STANDBY_THEME_ORDER: readonly StandByClockThemeId[] = [
  'standByClassic',
  'nightRed',
  'warmAmber',
  'graphite',
];

export const STANDBY_STYLE_ORDER: readonly StandByClockStyle[] = [
  'digital',
  'analog',
  'flip',
];

export interface StandByClockPrefs {
  style: StandByClockStyle;
  theme: StandByClockThemeId;
  showSeconds: boolean;
  minimized: boolean;
}

const STORAGE_KEY = 'ohmymarkdown-standby-clock-v1';

export const DEFAULT_CLOCK_PREFS: StandByClockPrefs = {
  style: 'digital',
  theme: 'standByClassic',
  showSeconds: true,
  minimized: false,
};

export function loadStandByClockPrefs(): StandByClockPrefs {
  if (typeof window === 'undefined') return DEFAULT_CLOCK_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CLOCK_PREFS;
    const parsed = JSON.parse(raw) as Partial<StandByClockPrefs>;
    return {
      style:
        parsed.style === 'digital' || parsed.style === 'analog' || parsed.style === 'flip'
          ? parsed.style
          : DEFAULT_CLOCK_PREFS.style,
      theme:
        parsed.theme && parsed.theme in STANDBY_CLOCK_PALETTES
          ? parsed.theme
          : DEFAULT_CLOCK_PREFS.theme,
      showSeconds:
        typeof parsed.showSeconds === 'boolean'
          ? parsed.showSeconds
          : DEFAULT_CLOCK_PREFS.showSeconds,
      minimized:
        typeof parsed.minimized === 'boolean'
          ? parsed.minimized
          : DEFAULT_CLOCK_PREFS.minimized,
    };
  } catch {
    return DEFAULT_CLOCK_PREFS;
  }
}

export function saveStandByClockPrefs(prefs: StandByClockPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function formatStandByDateLine(date: Date, locale: 'zh-CN' | 'en' | 'ja', compact = false): string {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (compact) {
    const enDays = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
    return `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')} ${enDays[date.getDay()]}`;
  }
  if (locale === 'zh-CN') {
    const zhDays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return `${month}月${day}日 · ${zhDays[date.getDay()]}`;
  }
  if (locale === 'ja') {
    const jaDays = ['日', '月', '火', '水', '木', '金', '土'];
    return `${month}/${day} (${jaDays[date.getDay()]})`;
  }
  const enMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const enDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return `${enMonths[date.getMonth()]} ${day} · ${enDays[date.getDay()]}`;
}

export function formatRemainingSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
