import type { EditorSettings, FontCdnSource } from '../types';

export type FontStyleCategory = 'system' | 'sans' | 'serif' | 'calligraphy' | 'mono';

export interface FontPreset {
  id: string;
  name: string;
  nativeName: string;
  category: FontStyleCategory;
  /** Exact CSS font-family name declared in the loaded stylesheet (empty for 'system') */
  cssFamily: string;
  /** Generic fallback family when used standalone */
  genericFallback: 'sans-serif' | 'serif' | 'monospace';
  /** Google Fonts css2 query fragment, e.g. "Inter:wght@400;500;600;700" */
  googleFamilyQuery?: string;
  /** Direct external CSS URL (for fonts hosted on ZeoSeven / jsDelivr, not Google Fonts) */
  directCssUrl?: string;
  /** Optional alternate direct CSS URL when user picks global Google/jsDelivr mode */
  globalDirectCssUrl?: string;
  descriptionZh: string;
  descriptionEn: string;
}

export interface FontPairingPreset {
  id: string;
  nameZh: string;
  nameEn: string;
  badge: string;
  cjkFont: string;
  latinFont: string;
  monoFont: string;
  /** Optional recommended optical body ink weight (400 / 450 / 500) */
  recommendedWeight?: 400 | 450 | 500;
  descriptionZh: string;
  descriptionEn: string;
}

// ---------------------------------------------------------------------------
// Curated Popular Chinese (CJK) Fonts — 100% Client-Side External CDN URLs
// ---------------------------------------------------------------------------
export const CJK_FONT_PRESETS: FontPreset[] = [
  {
    id: 'system',
    name: 'System Default',
    nativeName: '系统默认',
    category: 'system',
    cssFamily: '',
    genericFallback: 'sans-serif',
    descriptionZh: '苹方 / 微软雅黑 · 零网络请求',
    descriptionEn: 'PingFang SC / Microsoft YaHei · Zero network',
  },
  {
    id: 'noto-sans-sc',
    name: 'Source Han / Noto Sans SC',
    nativeName: 'Adobe 思源黑体',
    category: 'sans',
    cssFamily: '"Noto Sans SC"',
    genericFallback: 'sans-serif',
    googleFamilyQuery: 'Noto+Sans+SC:wght@300..900',
    descriptionZh: 'Adobe × Google 可变字重无衬线，支持 450/500 墨黑清晰质感',
    descriptionEn: 'Adobe & Google variable Chinese sans-serif (supports crisp 450/500 ink weight)',
  },
  {
    id: 'sarasa-ui-sc',
    name: 'Sarasa UI SC',
    nativeName: '更纱黑体 (Adobe 骨架)',
    category: 'sans',
    cssFamily: '"Sarasa UI SC"',
    genericFallback: 'sans-serif',
    directCssUrl: 'https://fontsapi.zeoseven.com/214/main/result.css',
    descriptionZh: '以 Adobe 思源黑体 + Inter 融合，中英混排极其锐利饱满',
    descriptionEn: 'Built on Adobe Source Han Sans + Inter for razor-sharp CJK/Latin clarity',
  },
  {
    id: 'lxgw-neo-xihei',
    name: 'LXGW Neo XiHei',
    nativeName: '霞鹜新晰黑',
    category: 'sans',
    cssFamily: '"LXGW Neo XiHei"',
    genericFallback: 'sans-serif',
    directCssUrl: 'https://fontsapi.zeoseven.com/19/main/result.css',
    descriptionZh: '开源高分屏显黑体，中宫饱满、笔画清晰厚实不发虚',
    descriptionEn: 'Crisp open-source HiDPI Chinese sans-serif with balanced stroke density',
  },
  {
    id: 'local-hidpi-sans',
    name: 'HarmonyOS / MiSans / PuHuiTi',
    nativeName: '鸿蒙 · MiSans · 普惠体 (本机)',
    category: 'sans',
    cssFamily: '"HarmonyOS Sans SC", "MiSans", "Alibaba PuHuiTi 3.0", "Source Han Sans SC", "PingFang SC"',
    genericFallback: 'sans-serif',
    descriptionZh: '优先调用本机已安装的鸿蒙黑体 / MiSans / 阿里普惠体 / 思源黑体（零流量）',
    descriptionEn: 'Uses locally installed HarmonyOS Sans, MiSans, PuHuiTi 3.0, or Source Han Sans',
  },
  {
    id: 'noto-serif-sc',
    name: 'Source Han / Noto Serif SC',
    nativeName: 'Adobe 思源宋体',
    category: 'serif',
    cssFamily: '"Noto Serif SC"',
    genericFallback: 'serif',
    googleFamilyQuery: 'Noto+Serif+SC:wght@300..900',
    descriptionZh: 'Adobe 出版级可变衬线宋体，450/500 字重下极具纸书墨黑质感',
    descriptionEn: 'Adobe editorial variable Chinese serif ideal for crisp long-form reading',
  },
  {
    id: 'lxgw-wenkai',
    name: 'LXGW WenKai',
    nativeName: '霞鹜文楷',
    category: 'calligraphy',
    cssFamily: '"LXGW WenKai"',
    genericFallback: 'serif',
    directCssUrl: 'https://fontsapi.zeoseven.com/292/main/result.css',
    descriptionZh: '高人气开源人文楷体，温润耐看（分片按需加载）',
    descriptionEn: 'Beloved warm literary Chinese Kai font (chunked WOFF2)',
  },
  {
    id: 'zcool-xiaowei',
    name: 'ZCOOL XiaoWei',
    nativeName: '站酷小薇体',
    category: 'serif',
    cssFamily: '"ZCOOL XiaoWei"',
    genericFallback: 'serif',
    googleFamilyQuery: 'ZCOOL+XiaoWei',
    descriptionZh: '清雅细衬线中文，轻盈有设计感',
    descriptionEn: 'Delicate modern Chinese serif with refined strokes',
  },
  {
    id: 'ma-shan-zheng',
    name: 'Ma Shan Zheng',
    nativeName: '马善政楷书',
    category: 'calligraphy',
    cssFamily: '"Ma Shan Zheng"',
    genericFallback: 'serif',
    googleFamilyQuery: 'Ma+Shan+Zheng',
    descriptionZh: '手写毛笔楷书质感，适合随笔与摘录',
    descriptionEn: 'Expressive brush-script Chinese calligraphy style',
  },
];

// ---------------------------------------------------------------------------
// Curated Popular English (Latin) Fonts — Harmonized Sans & Serif Families
// ---------------------------------------------------------------------------
export const LATIN_FONT_PRESETS: FontPreset[] = [
  {
    id: 'system',
    name: 'System Default',
    nativeName: '系统默认',
    category: 'system',
    cssFamily: '',
    genericFallback: 'sans-serif',
    descriptionZh: 'SF Pro / Segoe UI · 零网络请求',
    descriptionEn: 'SF Pro / Segoe UI · Zero network',
  },
  {
    id: 'source-sans-3',
    name: 'Source Sans 3',
    nativeName: 'Adobe Source Sans 3',
    category: 'sans',
    cssFamily: '"Source Sans 3"',
    genericFallback: 'sans-serif',
    googleFamilyQuery: 'Source+Sans+3:wght@300..900',
    descriptionZh: 'Adobe 思源黑体同源英文可变字体，笔画饱满极清晰',
    descriptionEn: 'Adobe official Latin companion to Source Han Sans (variable 300-900)',
  },
  {
    id: 'inter',
    name: 'Inter',
    nativeName: 'Inter',
    category: 'sans',
    cssFamily: '"Inter"',
    genericFallback: 'sans-serif',
    googleFamilyQuery: 'Inter:wght@300..900',
    descriptionZh: '现代屏幕阅读标杆可变无衬线体',
    descriptionEn: 'Modern UI & documentation variable sans-serif standard',
  },
  {
    id: 'plus-jakarta-sans',
    name: 'Plus Jakarta Sans',
    nativeName: 'Plus Jakarta Sans',
    category: 'sans',
    cssFamily: '"Plus Jakarta Sans"',
    genericFallback: 'sans-serif',
    googleFamilyQuery: 'Plus+Jakarta+Sans:wght@400;500;600;700',
    descriptionZh: '几何温润无衬线，观感轻快精致',
    descriptionEn: 'Warm geometric sans-serif with clean proportions',
  },
  {
    id: 'ibm-plex-sans',
    name: 'IBM Plex Sans',
    nativeName: 'IBM Plex Sans',
    category: 'sans',
    cssFamily: '"IBM Plex Sans"',
    genericFallback: 'sans-serif',
    googleFamilyQuery: 'IBM+Plex+Sans:wght@400;500;600;700',
    descriptionZh: '理性工程质感，与 IBM Plex Mono 绝配',
    descriptionEn: 'Crisp humanist-grotesque pairing with IBM Plex Mono',
  },
  {
    id: 'source-serif-4',
    name: 'Source Serif 4',
    nativeName: 'Source Serif 4',
    category: 'serif',
    cssFamily: '"Source Serif 4"',
    genericFallback: 'serif',
    googleFamilyQuery: 'Source+Serif+4:ital,opsz,wght@0,8..60,400..700;1,8..60,400..700',
    descriptionZh: 'Adobe 思源同源衬线，与思源宋体高度一致',
    descriptionEn: 'Adobe Source family serif matching Noto Serif SC',
  },
  {
    id: 'newsreader',
    name: 'Newsreader',
    nativeName: 'Newsreader',
    category: 'serif',
    cssFamily: '"Newsreader"',
    genericFallback: 'serif',
    googleFamilyQuery: 'Newsreader:ital,opsz,wght@0,6..72,400..700;1,6..72,400..700',
    descriptionZh: '优雅报刊长文阅读衬线体',
    descriptionEn: 'Refined editorial serif crafted for long-form reading',
  },
  {
    id: 'lora',
    name: 'Lora',
    nativeName: 'Lora',
    category: 'serif',
    cssFamily: '"Lora"',
    genericFallback: 'serif',
    googleFamilyQuery: 'Lora:ital,wght@0,400..700;1,400..700',
    descriptionZh: '温润书法笔韵衬线，与霞鹜文楷风格契合',
    descriptionEn: 'Calligraphic contemporary serif matching LXGW WenKai',
  },
  {
    id: 'merriweather',
    name: 'Merriweather',
    nativeName: 'Merriweather',
    category: 'serif',
    cssFamily: '"Merriweather"',
    genericFallback: 'serif',
    googleFamilyQuery: 'Merriweather:ital,wght@0,400;0,700;1,400',
    descriptionZh: '高 X 字高屏幕衬线，高清晰度易读',
    descriptionEn: 'High-readability screen serif with strong presence',
  },
  {
    id: 'ibm-plex-serif',
    name: 'IBM Plex Serif',
    nativeName: 'IBM Plex Serif',
    category: 'serif',
    cssFamily: '"IBM Plex Serif"',
    genericFallback: 'serif',
    googleFamilyQuery: 'IBM+Plex+Serif:wght@400;600;700',
    descriptionZh: 'IBM Plex 家族衬线，知性克制',
    descriptionEn: 'Structured IBM Plex serif with clean geometry',
  },
];

// ---------------------------------------------------------------------------
// Curated Popular Monospace (Code) Fonts
// ---------------------------------------------------------------------------
export const MONO_FONT_PRESETS: FontPreset[] = [
  {
    id: 'system',
    name: 'System Default',
    nativeName: '系统默认',
    category: 'system',
    cssFamily: '',
    genericFallback: 'monospace',
    descriptionZh: 'SF Mono / Menlo / Consolas · 零网络请求',
    descriptionEn: 'SF Mono / Menlo / Consolas · Zero network',
  },
  {
    id: 'jetbrains-mono',
    name: 'JetBrains Mono',
    nativeName: 'JetBrains Mono',
    category: 'mono',
    cssFamily: '"JetBrains Mono"',
    genericFallback: 'monospace',
    googleFamilyQuery: 'JetBrains+Mono:wght@400;500;600',
    descriptionZh: '开发者最爱，字符辨识度与连字极佳',
    descriptionEn: 'Developer favorite with tall x-height & ligatures',
  },
  {
    id: 'maple-mono',
    name: 'Maple Mono NF CN',
    nativeName: 'Maple Mono 中英等宽',
    category: 'mono',
    cssFamily: '"Maple Mono NF CN", "Maple Mono"',
    genericFallback: 'monospace',
    directCssUrl: 'https://fontsapi.zeoseven.com/442/main/result.css',
    globalDirectCssUrl: 'https://cdn.jsdelivr.net/npm/@fontsource/maple-mono@5.2.5/index.css',
    descriptionZh: '中英文严格 2:1 等宽对齐，表格与代码利器',
    descriptionEn: 'Exact 2:1 CJK-Latin monospace alignment for tables & code',
  },
  {
    id: 'fira-code',
    name: 'Fira Code',
    nativeName: 'Fira Code',
    category: 'mono',
    cssFamily: '"Fira Code"',
    genericFallback: 'monospace',
    googleFamilyQuery: 'Fira+Code:wght@400;500;600',
    descriptionZh: '经典开源编程连字等宽字体',
    descriptionEn: 'Classic open-source programming font with ligatures',
  },
  {
    id: 'ibm-plex-mono',
    name: 'IBM Plex Mono',
    nativeName: 'IBM Plex Mono',
    category: 'mono',
    cssFamily: '"IBM Plex Mono"',
    genericFallback: 'monospace',
    googleFamilyQuery: 'IBM+Plex+Mono:wght@400;500;600',
    descriptionZh: 'IBM Plex 统一家族等宽，清爽工整',
    descriptionEn: 'Clean technical monospace from the IBM Plex family',
  },
  {
    id: 'source-code-pro',
    name: 'Source Code Pro',
    nativeName: 'Source Code Pro',
    category: 'mono',
    cssFamily: '"Source Code Pro"',
    genericFallback: 'monospace',
    googleFamilyQuery: 'Source+Code+Pro:wght@400;500;600',
    descriptionZh: 'Adobe 思源家族等宽，温和耐看',
    descriptionEn: 'Adobe Source family monospace matching Source Serif',
  },
];

// ---------------------------------------------------------------------------
// Harmonized One-Click Font Pairings (Unified CJK + Latin + Mono Aesthetic)
// ---------------------------------------------------------------------------
export const FONT_PAIRING_PRESETS: FontPairingPreset[] = [
  {
    id: 'adobe-ink-sans',
    nameZh: 'Adobe 思源墨黑',
    nameEn: 'Adobe Ink Crisp',
    badge: '推荐',
    cjkFont: 'noto-sans-sc',
    latinFont: 'source-sans-3',
    monoFont: 'jetbrains-mono',
    recommendedWeight: 450,
    descriptionZh: 'Adobe Source Sans 3 + 思源黑体 (450 墨黑字重) + JetBrains Mono',
    descriptionEn: 'Adobe Source Sans 3 + Source Han Sans (450 crisp weight) + JetBrains Mono',
  },
  {
    id: 'sarasa-sharp',
    nameZh: '更纱锐利工程',
    nameEn: 'Sarasa Sharp',
    badge: '锐利',
    cjkFont: 'sarasa-ui-sc',
    latinFont: 'inter',
    monoFont: 'jetbrains-mono',
    recommendedWeight: 450,
    descriptionZh: '更纱黑体 (Adobe 思源骨架) + Inter + JetBrains Mono',
    descriptionEn: 'Sarasa UI SC (Adobe Source Han skeleton) + Inter + JetBrains Mono',
  },
  {
    id: 'xihei-hidpi',
    nameZh: '霞鹜高清黑体',
    nameEn: 'XiHei HiDPI',
    badge: '清晰',
    cjkFont: 'lxgw-neo-xihei',
    latinFont: 'inter',
    monoFont: 'maple-mono',
    recommendedWeight: 450,
    descriptionZh: '霞鹜新晰黑 + Inter + Maple Mono 中英等宽',
    descriptionEn: 'LXGW Neo XiHei + Inter + Maple Mono CN',
  },
  {
    id: 'system-native',
    nameZh: '系统原生极速',
    nameEn: 'System Native',
    badge: '0 KB',
    cjkFont: 'system',
    latinFont: 'system',
    monoFont: 'system',
    descriptionZh: '零外部请求，跟随主题原生系统字体',
    descriptionEn: 'Zero downloads, uses native OS & theme fonts',
  },
  {
    id: 'source-editorial-serif',
    nameZh: 'Adobe 思源宋体',
    nameEn: 'Adobe Editorial Serif',
    badge: 'Serif',
    cjkFont: 'noto-serif-sc',
    latinFont: 'source-serif-4',
    monoFont: 'source-code-pro',
    recommendedWeight: 450,
    descriptionZh: 'Source Serif 4 + Adobe 思源宋体 (450 字重) + Source Code Pro',
    descriptionEn: 'Source Serif 4 + Source Han Serif (450 ink weight) + Source Code Pro',
  },
  {
    id: 'wenkai-literary',
    nameZh: '温润人文写作',
    nameEn: 'WenKai Literary',
    badge: '文楷',
    cjkFont: 'lxgw-wenkai',
    latinFont: 'lora',
    monoFont: 'maple-mono',
    recommendedWeight: 450,
    descriptionZh: 'Lora + 霞鹜文楷 + Maple Mono 中英等宽',
    descriptionEn: 'Lora + LXGW WenKai + Maple Mono CN',
  },
  {
    id: 'ibm-plex-unified',
    nameZh: 'IBM 理性工程',
    nameEn: 'IBM Plex Unified',
    badge: 'Tech',
    cjkFont: 'noto-sans-sc',
    latinFont: 'ibm-plex-sans',
    monoFont: 'ibm-plex-mono',
    recommendedWeight: 450,
    descriptionZh: 'IBM Plex Sans + 思源黑体 + IBM Plex Mono',
    descriptionEn: 'IBM Plex Sans + Noto Sans SC + IBM Plex Mono',
  },
  {
    id: 'local-brand-sans',
    nameZh: '大厂本机黑体',
    nameEn: 'Local HiDPI Sans',
    badge: '本机',
    cjkFont: 'local-hidpi-sans',
    latinFont: 'system',
    monoFont: 'system',
    recommendedWeight: 450,
    descriptionZh: '本机鸿蒙黑体 / MiSans / 普惠体 / 思源黑体（零下载）',
    descriptionEn: 'Local HarmonyOS Sans / MiSans / PuHuiTi / Source Han Sans',
  },
];

// ---------------------------------------------------------------------------
// Helpers: Resolve External CDN URLs & Build Harmonized CSS Font Stacks
// ---------------------------------------------------------------------------

export function findCjkFont(id: string): FontPreset {
  return CJK_FONT_PRESETS.find((f) => f.id === id) ?? CJK_FONT_PRESETS[0];
}

export function findLatinFont(id: string): FontPreset {
  return LATIN_FONT_PRESETS.find((f) => f.id === id) ?? LATIN_FONT_PRESETS[0];
}

export function findMonoFont(id: string): FontPreset {
  return MONO_FONT_PRESETS.find((f) => f.id === id) ?? MONO_FONT_PRESETS[0];
}

/**
 * Returns the external public CDN stylesheet URL for a given font preset.
 * Returns null for 'system' fonts (zero network requests).
 */
export function resolveFontStylesheetUrl(
  preset: FontPreset,
  cdnSource: FontCdnSource = 'mirror'
): string | null {
  if (preset.id === 'system') return null;

  if (preset.googleFamilyQuery) {
    const host =
      cdnSource === 'google' ? 'https://fonts.googleapis.com' : 'https://fonts.loli.net';
    return `${host}/css2?family=${preset.googleFamilyQuery}&display=swap`;
  }

  if (cdnSource === 'google' && preset.globalDirectCssUrl) {
    return preset.globalDirectCssUrl;
  }

  return preset.directCssUrl ?? null;
}

/**
 * Validates a user-provided external stylesheet URL (only http/https allowed).
 */
export function sanitizeExternalCssUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export interface ComputedFontStacks {
  /** Override for `--font-body` (null means use active theme's native font stack) */
  bodyStack: string | null;
  /** Override for `--font-heading` (null means use active theme's native font stack) */
  headingStack: string | null;
  /** Override for `--font-mono` (null means use active theme's native font stack) */
  monoStack: string | null;
  /** External CDN stylesheet URLs that the browser should load directly */
  stylesheetUrls: Array<{ key: string; url: string }>;
}

const SYSTEM_SANS_FALLBACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Segoe UI", "Microsoft YaHei", sans-serif';
const SYSTEM_SERIF_FALLBACK =
  'Georgia, "Songti SC", "STSong", "SimSun", serif';
const SYSTEM_MONO_FALLBACK =
  '"SFMono-Regular", Menlo, Consolas, "Liberation Mono", "PingFang SC", monospace';

/**
 * Pure helper that computes CSS font stacks and the minimal set of external CDN
 * `<link rel="stylesheet">` URLs required for the user's typography configuration.
 */
export function computeFontStacks(
  settings: Pick<
    EditorSettings,
    | 'cjkFont'
    | 'latinFont'
    | 'monoFont'
    | 'fontCdnSource'
    | 'customFontCssUrl'
    | 'customFontFamily'
  >
): ComputedFontStacks {
  const cjk = findCjkFont(settings.cjkFont);
  const latin = findLatinFont(settings.latinFont);
  const mono = findMonoFont(settings.monoFont);
  const cdn = settings.fontCdnSource ?? 'mirror';

  const stylesheetUrls: Array<{ key: string; url: string }> = [];
  const seenUrl = new Set<string>();
  const addUrl = (key: string, url: string | null) => {
    if (!url || seenUrl.has(url)) return;
    seenUrl.add(url);
    stylesheetUrls.push({ key, url });
  };

  addUrl(`latin:${latin.id}`, resolveFontStylesheetUrl(latin, cdn));
  addUrl(`cjk:${cjk.id}`, resolveFontStylesheetUrl(cjk, cdn));
  addUrl(`mono:${mono.id}`, resolveFontStylesheetUrl(mono, cdn));

  const safeCustomUrl = sanitizeExternalCssUrl(settings.customFontCssUrl ?? '');
  if (safeCustomUrl) {
    addUrl('custom', safeCustomUrl);
  }

  const customFamilyClean = (settings.customFontFamily ?? '')
    .trim()
    .replace(/[;{}<>]/g, '');

  // Build body & heading stack: Custom -> Latin -> CJK -> harmonized fallback
  const bodyParts: string[] = [];
  if (customFamilyClean) {
    bodyParts.push(
      customFamilyClean.includes(',') || customFamilyClean.startsWith('"') || customFamilyClean.startsWith("'")
        ? customFamilyClean
        : `"${customFamilyClean}"`
    );
  }
  if (latin.cssFamily) bodyParts.push(latin.cssFamily);
  if (cjk.cssFamily) bodyParts.push(cjk.cssFamily);

  const wantsSerifFallback =
    cjk.genericFallback === 'serif' || latin.genericFallback === 'serif';

  const bodyStack =
    bodyParts.length > 0
      ? [...bodyParts, wantsSerifFallback ? SYSTEM_SERIF_FALLBACK : SYSTEM_SANS_FALLBACK].join(', ')
      : null;

  const monoStack = mono.cssFamily
    ? `${mono.cssFamily}, ${SYSTEM_MONO_FALLBACK}`
    : null;

  return {
    bodyStack,
    headingStack: bodyStack,
    monoStack,
    stylesheetUrls,
  };
}

/**
 * Applies typography CSS variables to `document.documentElement` and injects
 * external `<link rel="stylesheet">` tags directly in the browser (0 server bandwidth).
 */
export function applyTypographyToDocument(
  settings: Pick<
    EditorSettings,
    | 'cjkFont'
    | 'latinFont'
    | 'monoFont'
    | 'fontCdnSource'
    | 'customFontCssUrl'
    | 'customFontFamily'
    | 'lineHeight'
  > & { bodyFontWeight?: EditorSettings['bodyFontWeight'] }
): ComputedFontStacks {
  const computed = computeFontStacks(settings);

  if (typeof document === 'undefined' || !document.documentElement) {
    return computed;
  }

  const root = document.documentElement;

  // Apply or clear custom font stack overrides (clearing lets theme CSS take over natively)
  if (computed.bodyStack) {
    root.style.setProperty('--font-body', computed.bodyStack);
    root.style.setProperty('--font-heading', computed.headingStack ?? computed.bodyStack);
  } else {
    root.style.removeProperty('--font-body');
    root.style.removeProperty('--font-heading');
  }

  if (computed.monoStack) {
    root.style.setProperty('--font-mono', computed.monoStack);
  } else {
    root.style.removeProperty('--font-mono');
  }

  const clampedLineHeight = Math.min(2.2, Math.max(1.35, Number(settings.lineHeight || 1.65)));
  root.style.setProperty('--editor-line-height', String(clampedLineHeight));

  const bodyWeight =
    settings.bodyFontWeight === 400 ||
    settings.bodyFontWeight === 450 ||
    settings.bodyFontWeight === 500
      ? settings.bodyFontWeight
      : 450;
  root.style.setProperty('--editor-body-weight', String(bodyWeight));

  // Sync external CDN <link rel="stylesheet"> tags cleanly
  const desiredUrls = new Map<string, string>();
  for (const item of computed.stylesheetUrls) {
    desiredUrls.set(item.key, item.url);
  }

  const existingLinks = Array.from(
    document.head.querySelectorAll<HTMLLinkElement>('link[data-typomark-font]')
  );
  const activeUrlSet = new Set<string>();

  for (const link of existingLinks) {
    const key = link.dataset.typomarkFont || '';
    const expectedUrl = desiredUrls.get(key);
    if (!expectedUrl || link.href !== expectedUrl) {
      link.remove();
    } else {
      activeUrlSet.add(expectedUrl);
    }
  }

  for (const { key, url } of computed.stylesheetUrls) {
    if (activeUrlSet.has(url)) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = url;
    link.crossOrigin = 'anonymous';
    link.dataset.typomarkFont = key;
    document.head.appendChild(link);
  }

  return computed;
}
