import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  ArrowCounterClockwise,
  CloudArrowDown,
  Code,
  Eye,
  EyeSlash,
  Globe,
  LinkSimple,
  ListNumbers,
  SlidersHorizontal,
  Sparkle,
  TextAa,
  TextIndent,
} from '@phosphor-icons/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  Slider,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import type { EditorSettings, FontCdnSource } from '../types';
import {
  CJK_FONT_PRESETS,
  FONT_PAIRING_PRESETS,
  LATIN_FONT_PRESETS,
  MONO_FONT_PRESETS,
  computeFontStacks,
  findCjkFont,
  findLatinFont,
  findMonoFont,
  sanitizeExternalCssUrl,
  type FontPreset,
  type FontStyleCategory,
} from '../utils/fontManager';
import { useI18n } from '../i18n';
import {
  loadByokDirectConfig,
  saveByokDirectConfig,
  testClientDirectConnection,
  type ByokDirectConfig,
  type ByokDirectProtocol,
} from '../editor/ai/clientDirectAi';

export interface PreferencesModalProps {
  open: boolean;
  settings: EditorSettings;
  initialTab?: 'typography' | 'fonts' | 'ai';
  onClose: () => void;
  onUpdateSettings: (partial: Partial<EditorSettings>) => void;
}

type PrefTab = 'typography' | 'fonts' | 'ai';

const SYSTEM_SENTINEL = 'system';

const CATEGORY_ORDER: FontStyleCategory[] = [
  'system',
  'sans',
  'serif',
  'calligraphy',
  'mono',
];

const CATEGORY_BADGE: Record<
  FontStyleCategory,
  { zh: string; en: string; ja: string }
> = {
  system: { zh: '系统', en: 'System', ja: 'システム' },
  sans: { zh: '无衬线', en: 'Sans', ja: 'サンセリフ' },
  serif: { zh: '衬线', en: 'Serif', ja: 'セリフ' },
  calligraphy: { zh: '楷体', en: 'Kai', ja: '楷書' },
  mono: { zh: '等宽', en: 'Mono', ja: '等幅' },
};

function groupPresetsByCategory(
  presets: FontPreset[]
): Array<{ category: FontStyleCategory; items: FontPreset[] }> {
  const byCategory = new Map<FontStyleCategory, FontPreset[]>();
  for (const preset of presets) {
    const list = byCategory.get(preset.category) ?? [];
    list.push(preset);
    byCategory.set(preset.category, list);
  }
  return CATEGORY_ORDER.filter((cat) => byCategory.has(cat)).map((cat) => ({
    category: cat,
    items: byCategory.get(cat)!,
  }));
}

export const PreferencesModal: React.FC<PreferencesModalProps> = ({
  open,
  settings,
  initialTab = 'typography',
  onClose,
  onUpdateSettings,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const idPrefix = useId();

  const [activeTab, setActiveTab] = useState<PrefTab>(initialTab);
  const [byokCfg, setByokCfg] = useState<ByokDirectConfig>(() => loadByokDirectConfig());
  const [byokShowKey, setByokShowKey] = useState(false);
  const [byokTesting, setByokTesting] = useState(false);
  const [byokTestResult, setByokTestResult] = useState<{
    ok: boolean;
    latencyMs: number;
    error?: string;
  } | null>(null);

  const updateByok = (patch: Partial<ByokDirectConfig>) => {
    setByokCfg((prev) => {
      const next = { ...prev, ...patch };
      saveByokDirectConfig(next);
      return next;
    });
    setByokTestResult(null);
  };
  const [customUrlDraft, setCustomUrlDraft] = useState(settings.customFontCssUrl);
  const [customFamilyDraft, setCustomFamilyDraft] = useState(
    settings.customFontFamily
  );

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setCustomUrlDraft(settings.customFontCssUrl);
      setCustomFamilyDraft(settings.customFontFamily);
    }
  }, [open, initialTab, settings.customFontCssUrl, settings.customFontFamily]);

  const computedFonts = useMemo(() => computeFontStacks(settings), [settings]);

  const activePairingId = useMemo(() => {
    const found = FONT_PAIRING_PRESETS.find(
      (p) =>
        p.cjkFont === settings.cjkFont &&
        p.latinFont === settings.latinFont &&
        p.monoFont === settings.monoFont &&
        !settings.customFontFamily
    );
    return found?.id ?? null;
  }, [
    settings.cjkFont,
    settings.latinFont,
    settings.monoFont,
    settings.customFontFamily,
  ]);

  const cjkGroups = useMemo(() => groupPresetsByCategory(CJK_FONT_PRESETS), []);
  const latinGroups = useMemo(
    () => groupPresetsByCategory(LATIN_FONT_PRESETS),
    []
  );
  const monoGroups = useMemo(
    () => groupPresetsByCategory(MONO_FONT_PRESETS),
    []
  );

  const selectedCjk = useMemo(
    () => findCjkFont(settings.cjkFont || SYSTEM_SENTINEL),
    [settings.cjkFont]
  );
  const selectedLatin = useMemo(
    () => findLatinFont(settings.latinFont || SYSTEM_SENTINEL),
    [settings.latinFont]
  );
  const selectedMono = useMemo(
    () => findMonoFont(settings.monoFont || SYSTEM_SENTINEL),
    [settings.monoFont]
  );

  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const customUrlInvalid =
    customUrlDraft.trim().length > 0 && !sanitizeExternalCssUrl(customUrlDraft);

  const commitCustomFont = () => {
    const trimmedUrl = customUrlDraft.trim();
    if (trimmedUrl && !sanitizeExternalCssUrl(trimmedUrl)) return;
    onUpdateSettings({
      customFontCssUrl: trimmedUrl,
      customFontFamily: customFamilyDraft.trim(),
    });
  };

  const handleResetTypography = () => {
    setCustomUrlDraft('');
    setCustomFamilyDraft('');
    onUpdateSettings({
      fontSize: 16,
      lineHeight: 1.65,
      maxEditorWidth: 860,
      paragraphFirstLineIndent: false,
      fontCdnSource: 'mirror',
      cjkFont: 'system',
      latinFont: 'system',
      monoFont: 'system',
      customFontCssUrl: '',
      customFontFamily: '',
    });
  };

  const renderFontSelect = (opts: {
    id: string;
    label: React.ReactNode;
    ariaLabel: string;
    groups: Array<{ category: FontStyleCategory; items: FontPreset[] }>;
    selected: FontPreset;
    onSelect: (id: string) => void;
  }) => {
    const safeValue = opts.selected.id || SYSTEM_SENTINEL;
    return (
      <div
        className="p-3 rounded-lg border space-y-2"
        style={{
          backgroundColor: 'var(--bg-color)',
          borderColor: 'var(--subtle-border-color)',
        }}
      >
        <label
          htmlFor={opts.id}
          className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wider"
          style={{ color: 'var(--muted-text-color)' }}
        >
          {opts.label}
        </label>
        <Select value={safeValue} onValueChange={opts.onSelect}>
          <SelectTrigger id={opts.id} aria-label={opts.ariaLabel}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {opts.groups.map((group) => {
              const badge = CATEGORY_BADGE[group.category];
              return (
                <SelectGroup key={group.category}>
                  <SelectLabel>
                    {isZh ? badge.zh : isJa ? badge.ja : badge.en}
                  </SelectLabel>
                  {group.items.map((preset) => {
                    const itemValue = preset.id || SYSTEM_SENTINEL;
                    return (
                      <SelectItem key={itemValue} value={itemValue}>
                        {isZh && preset.nativeName !== preset.name
                          ? `${preset.nativeName} (${preset.name})`
                          : isZh
                            ? preset.nativeName
                            : preset.name}
                      </SelectItem>
                    );
                  })}
                </SelectGroup>
              );
            })}
          </SelectContent>
        </Select>
        <p
          className="text-[11px] leading-snug line-clamp-2 min-h-[2.2em]"
          style={{ color: 'var(--muted-text-color)' }}
        >
          {isZh ? opts.selected.descriptionZh : opts.selected.descriptionEn}
        </p>
      </div>
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        className="max-w-[760px] select-none"
        showCloseButton
        closeLabel={pick('关闭偏好设置', 'Close preferences', '環境設定を閉じる')}
      >
        {/* Modal Header */}
        <DialogHeader className="px-5 py-3.5 pr-12 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal
              size={18}
              weight="duotone"
              className="shrink-0"
              style={{ color: 'var(--accent-color)' }}
            />
            <div className="min-w-0">
              <DialogTitle className="text-[15px] truncate">
                {pick('偏好设置', 'Preferences', '環境設定')}
              </DialogTitle>
              <DialogDescription className="text-[11.5px] truncate">
                {pick(
                  '自定义编辑器排版、首行缩进与外部 CDN 字体方案',
                  'Customize editor typography, paragraph spacing, and client-side CDN web fonts',
                  'エディタの組版・字下げ・外部 CDN フォント設定をカスタマイズ'
                )}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Tabs Shell */}
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as PrefTab)}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div
            className="px-5 py-2.5 border-b shrink-0"
            style={{
              borderColor: 'var(--subtle-border-color)',
              backgroundColor: 'var(--status-bg-color)',
            }}
          >
            <TabsList
              aria-label={pick(
                '偏好设置分类',
                'Preferences sections',
                '環境設定タブ'
              )}
            >
              <TabsTrigger value="typography">
                <TextIndent size={15} weight="duotone" />
                <span>{pick('排版与段落', 'Typography & Editor', '組版と段落')}</span>
              </TabsTrigger>
              <TabsTrigger value="fonts">
                <TextAa size={15} weight="duotone" />
                <span>{pick('字体配置', 'Fonts (CDN)', 'フォント設定')}</span>
              </TabsTrigger>
              <TabsTrigger value="ai">
                <Sparkle size={15} weight="duotone" />
                <span>{pick('AI 写作', 'AI Copilot', 'AI 補完')}</span>
              </TabsTrigger>
            </TabsList>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
            <TabsContent value="typography" className="mt-0 space-y-5">
              {/* Featured Toggle: Chinese Paragraph 2-Character First-Line Indent */}
              <div
                className="p-4 rounded-xl border transition-colors"
                style={{
                  backgroundColor: settings.paragraphFirstLineIndent
                    ? 'var(--active-item-bg)'
                    : 'var(--bg-color)',
                  borderColor: settings.paragraphFirstLineIndent
                    ? 'var(--accent-color)'
                    : 'var(--border-color)',
                }}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <label
                      htmlFor={`${idPrefix}-indent`}
                      className="flex items-center gap-2 cursor-pointer"
                    >
                      <TextIndent
                        size={17}
                        weight="duotone"
                        style={{ color: 'var(--accent-color)' }}
                      />
                      <span
                        className="text-[13.5px] font-semibold"
                        style={{ color: 'var(--heading-color)' }}
                      >
                        {pick(
                          '中文段落首行缩进（两汉字排版）',
                          'First-Line Paragraph Indent (2ic / 2em)',
                          '段落の字下げ（2文字分）'
                        )}
                      </span>
                    </label>
                    <p
                      className="text-[12px] leading-relaxed"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      {pick(
                        '开启后，正文每个自然段严格按中文排版习惯首行缩进两个汉字宽（text-indent: 2ic / 2em），不向 Markdown 插入任何真实空格，自动跳过标题、列表、引用与代码块；段首按 Tab 也可直接切换。',
                        'Indents the first line of prose paragraphs by exactly 2 CJK ideographs (text-indent: 2ic / 2em) in Live Preview without mutating raw Markdown source. Headings, lists, blockquotes, and code blocks stay untouched.',
                        'ライブプレビューで本文段落の先頭を2文字分字下げ（text-indent: 2ic / 2em）します。見出し・リスト・コードブロックには影響せず、元のMarkdownにスペースも挿入しません。'
                      )}
                    </p>
                  </div>

                  <Switch
                    id={`${idPrefix}-indent`}
                    checked={settings.paragraphFirstLineIndent}
                    onCheckedChange={(checked) =>
                      onUpdateSettings({ paragraphFirstLineIndent: checked })
                    }
                    aria-label={pick(
                      '段落首行空两格（中文缩进）',
                      'First-Line Paragraph Indent (2em)',
                      '段落の字下げ（2文字分）'
                    )}
                    className="mt-0.5"
                  />
                </div>
              </div>

              {/* Formatting Preference: Reset Split Ordered Lists to 1 */}
              <div
                className="p-4 rounded-xl border transition-colors"
                style={{
                  backgroundColor: settings.formatResetOrderedLists
                    ? 'var(--active-item-bg)'
                    : 'var(--bg-color)',
                  borderColor: settings.formatResetOrderedLists
                    ? 'var(--accent-color)'
                    : 'var(--border-color)',
                }}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <label
                      htmlFor={`${idPrefix}-reset-ol`}
                      className="flex items-center gap-2 cursor-pointer"
                    >
                      <ListNumbers
                        size={17}
                        weight="duotone"
                        style={{ color: 'var(--accent-color)' }}
                      />
                      <span
                        className="text-[13.5px] font-semibold"
                        style={{ color: 'var(--heading-color)' }}
                      >
                        {pick(
                          '独立有序列表格式化时重置为 1',
                          'Reset Split Ordered Lists to 1 on Format',
                          '整形時に独立した番号付きリストを 1 にリセット'
                        )}
                      </span>
                    </label>
                    <p
                      className="text-[12px] leading-relaxed"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      {pick(
                        '开启后，格式化文档时会将被段落、标题或分隔线隔开的独立有序列表自动从 1. 重新编号；关闭则遵循 CommonMark/Prettier 默认规则保留起始编号（也可随时点击序号原地切换）。',
                        'When enabled, formatting automatically resets standalone ordered lists separated by paragraphs, headings, or rules back to 1. When off, preserves explicit CommonMark start numbers (you can still click any list number to switch anytime).',
                        '有効にすると、整形時に段落・見出し・区切り線で区切られた独立リストを自動で 1. から振り直します。無効時は開始番号を保持します（番号クリックでいつでも切替可能）。'
                      )}
                    </p>
                  </div>

                  <Switch
                    id={`${idPrefix}-reset-ol`}
                    checked={Boolean(settings.formatResetOrderedLists)}
                    onCheckedChange={(checked) =>
                      onUpdateSettings({ formatResetOrderedLists: checked })
                    }
                    aria-label={pick(
                      '独立有序列表格式化时重置为 1',
                      'Reset Split Ordered Lists to 1 on Format',
                      '整形時に独立した番号付きリストを 1 にリセット'
                    )}
                    className="mt-0.5"
                  />
                </div>
              </div>

              {/* Typography Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div
                  className="p-3 rounded-lg border space-y-2"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: 'var(--subtle-border-color)',
                  }}
                >
                  <div className="flex items-center justify-between text-[12px]">
                    <span
                      className="font-medium"
                      style={{ color: 'var(--heading-color)' }}
                    >
                      {pick('正文字号', 'Font Size', '文字サイズ')}
                    </span>
                    <span
                      className="font-mono text-[11.5px] tabular-nums"
                      style={{ color: 'var(--accent-color)' }}
                    >
                      {settings.fontSize}px
                    </span>
                  </div>
                  <Slider
                    min={12}
                    max={24}
                    step={1}
                    value={[settings.fontSize]}
                    aria-label={pick('正文字号', 'Font Size', '文字サイズ')}
                    onValueChange={([v]) =>
                      onUpdateSettings({ fontSize: v })
                    }
                  />
                </div>

                <div
                  className="p-3 rounded-lg border space-y-2"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: 'var(--subtle-border-color)',
                  }}
                >
                  <div className="flex items-center justify-between text-[12px]">
                    <span
                      className="font-medium"
                      style={{ color: 'var(--heading-color)' }}
                    >
                      {pick('正文行高', 'Line Height', '行間')}
                    </span>
                    <span
                      className="font-mono text-[11.5px] tabular-nums"
                      style={{ color: 'var(--accent-color)' }}
                    >
                      {Number(settings.lineHeight || 1.65).toFixed(2)}
                    </span>
                  </div>
                  <Slider
                    min={1.4}
                    max={2.1}
                    step={0.05}
                    value={[Number(settings.lineHeight || 1.65)]}
                    aria-label={pick('正文行高', 'Line Height', '行間')}
                    onValueChange={([v]) =>
                      onUpdateSettings({
                        lineHeight: Math.round(v * 100) / 100,
                      })
                    }
                  />
                </div>

                <div
                  className="p-3 rounded-lg border space-y-2"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: 'var(--subtle-border-color)',
                  }}
                >
                  <div className="flex items-center justify-between text-[12px]">
                    <span
                      className="font-medium"
                      style={{ color: 'var(--heading-color)' }}
                    >
                      {pick('最大行宽', 'Editor Width', '最大幅')}
                    </span>
                    <span
                      className="font-mono text-[11.5px] tabular-nums"
                      style={{ color: 'var(--accent-color)' }}
                    >
                      {settings.maxEditorWidth}px
                    </span>
                  </div>
                  <Slider
                    min={640}
                    max={1160}
                    step={20}
                    value={[settings.maxEditorWidth]}
                    aria-label={pick('最大行宽', 'Editor Width', '最大幅')}
                    onValueChange={([v]) =>
                      onUpdateSettings({ maxEditorWidth: v })
                    }
                  />
                </div>
              </div>

              {/* Editor Behavior Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {[
                  {
                    key: 'showLineNumbersInCode' as const,
                    label: pick(
                      '代码块显示行号',
                      'Line numbers in code blocks',
                      'コード行番号を表示'
                    ),
                    value: settings.showLineNumbersInCode,
                  },
                  {
                    key: 'autoPairMarkdown' as const,
                    label: pick(
                      '自动补全 Markdown 符号',
                      'Auto-pair Markdown syntax',
                      'Markdown記号を自動補完'
                    ),
                    value: settings.autoPairMarkdown,
                  },
                  {
                    key: 'wordWrap' as const,
                    label: pick(
                      '编辑器自动换行',
                      'Soft word wrap',
                      '自動折り返し'
                    ),
                    value: settings.wordWrap,
                  },
                  {
                    key: 'emacsMode' as const,
                    label: pick(
                      '启用 Emacs 键位模式',
                      'Enable Emacs keybindings',
                      'Emacs キーバインドを有効化'
                    ),
                    value: settings.emacsMode,
                  },
                ].map((item) => {
                  const switchId = `${idPrefix}-${item.key}`;
                  return (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border transition-colors hover:bg-[var(--hover-bg)]"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--subtle-border-color)',
                      }}
                    >
                      <label
                        htmlFor={switchId}
                        className="flex-1 cursor-pointer text-[12.5px]"
                        style={{ color: 'var(--text-color)' }}
                      >
                        {item.label}
                      </label>
                      <Switch
                        id={switchId}
                        checked={item.value}
                        onCheckedChange={(checked) =>
                          onUpdateSettings({ [item.key]: checked })
                        }
                        aria-label={item.label}
                      />
                    </div>
                  );
                })}
              </div>
            </TabsContent>

            <TabsContent value="fonts" className="mt-0 space-y-5">
              {/* Client-Side External CDN Notice + Source Select */}
              <div
                className="p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--code-bg)',
                  borderColor: 'var(--subtle-border-color)',
                }}
              >
                <div className="flex items-center gap-2 text-[12px] min-w-0">
                  <CloudArrowDown
                    size={16}
                    weight="duotone"
                    className="shrink-0"
                    style={{ color: 'var(--accent-color)' }}
                  />
                  <span style={{ color: 'var(--muted-text-color)' }}>
                    {pick(
                      '所有预设字体由浏览器直接向外部公共 CDN 请求加载，零本站服务器流量。',
                      'All web fonts load directly in your browser from external public CDNs (zero server bandwidth).',
                      'すべてのWebフォントはブラウザから外部CDNへ直接読み込みます（サーバー転送量ゼロ）。'
                    )}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Globe
                    size={14}
                    weight="regular"
                    className="shrink-0"
                    style={{ color: 'var(--muted-text-color)' }}
                  />
                  <Select
                    value={settings.fontCdnSource ?? 'mirror'}
                    onValueChange={(value) =>
                      onUpdateSettings({
                        fontCdnSource: value as FontCdnSource,
                      })
                    }
                  >
                    <SelectTrigger
                      className="w-[155px] h-7 text-[11.5px]"
                      aria-label={pick(
                        '字体 CDN 镜像源',
                        'Font CDN Mirror',
                        'フォント CDN ミラー'
                      )}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="mirror">
                        {pick('国内镜像源 (Loli)', 'China Mirror', '高速ミラー')}
                      </SelectItem>
                      <SelectItem value="google">Google Fonts</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* One-Click Harmonized Font Pairings */}
              <div className="space-y-2">
                <div
                  className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  <Sparkle
                    size={14}
                    weight="duotone"
                    style={{ color: 'var(--accent-color)' }}
                  />
                  <span>
                    {pick(
                      '一键推荐搭配（中英 + 等宽风格一致）',
                      'Harmonized Font Pairings',
                      'おすすめフォント組み合わせ'
                    )}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {FONT_PAIRING_PRESETS.map((pair) => {
                    const active = activePairingId === pair.id;
                    return (
                      <button
                        key={pair.id}
                        type="button"
                        onClick={() => {
                          setCustomUrlDraft('');
                          setCustomFamilyDraft('');
                          onUpdateSettings({
                            cjkFont: pair.cjkFont,
                            latinFont: pair.latinFont,
                            monoFont: pair.monoFont,
                            ...(pair.recommendedWeight
                              ? { bodyFontWeight: pair.recommendedWeight }
                              : {}),
                            customFontCssUrl: '',
                            customFontFamily: '',
                          });
                        }}
                        className="text-left p-2.5 rounded-lg border transition-all cursor-pointer hover:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-color)]/45"
                        style={{
                          backgroundColor: active
                            ? 'var(--active-item-bg)'
                            : 'var(--bg-color)',
                          borderColor: active
                            ? 'var(--accent-color)'
                            : 'var(--subtle-border-color)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span
                            className="text-[12.5px] font-semibold truncate"
                            style={{ color: 'var(--heading-color)' }}
                          >
                            {isZh ? pair.nameZh : pair.nameEn}
                          </span>
                          <span
                            className="px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0"
                            style={{
                              backgroundColor: active
                                ? 'var(--accent-color)'
                                : 'var(--code-bg)',
                              color: active
                                ? 'var(--accent-fg, #ffffff)'
                                : 'var(--muted-text-color)',
                            }}
                          >
                            {pair.badge}
                          </span>
                        </div>
                        <p
                          className="mt-1 text-[10.5px] leading-snug line-clamp-2"
                          style={{ color: 'var(--muted-text-color)' }}
                        >
                          {isZh ? pair.descriptionZh : pair.descriptionEn}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Granular CJK / Latin / Monospace Font Selects */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {renderFontSelect({
                  id: `${idPrefix}-cjk-font`,
                  label: (
                    <span>
                      {pick('中文字体', 'Chinese / CJK Font', '日中韓フォント')}
                    </span>
                  ),
                  ariaLabel: pick(
                    '中文字体（无衬线 / 衬线 / 楷体）',
                    'Chinese / CJK Font',
                    '日本語・中国語フォント'
                  ),
                  groups: cjkGroups,
                  selected: selectedCjk,
                  onSelect: (id) => onUpdateSettings({ cjkFont: id }),
                })}

                {renderFontSelect({
                  id: `${idPrefix}-latin-font`,
                  label: (
                    <span>
                      {pick('英文字体', 'English / Latin Font', '欧文フォント')}
                    </span>
                  ),
                  ariaLabel: pick(
                    '英文字体（无衬线 / 衬线）',
                    'English / Latin Font',
                    '欧文フォント'
                  ),
                  groups: latinGroups,
                  selected: selectedLatin,
                  onSelect: (id) => onUpdateSettings({ latinFont: id }),
                })}

                {renderFontSelect({
                  id: `${idPrefix}-mono-font`,
                  label: (
                    <>
                      <Code size={13} weight="regular" />
                      <span>
                        {pick(
                          '等宽代码字体',
                          'Monospace Font',
                          '等幅コードフォント'
                        )}
                      </span>
                    </>
                  ),
                  ariaLabel: pick(
                    '等宽代码字体',
                    'Monospace / Code Font',
                    '等幅コードフォント'
                  ),
                  groups: monoGroups,
                  selected: selectedMono,
                  onSelect: (id) => onUpdateSettings({ monoFont: id }),
                })}
              </div>

              {/* Custom External Font CSS URL */}
              <div
                className="p-3.5 rounded-xl border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--subtle-border-color)',
                }}
              >
                <div
                  className="flex items-center gap-1.5 text-[12px] font-semibold"
                  style={{ color: 'var(--heading-color)' }}
                >
                  <LinkSimple
                    size={14}
                    weight="duotone"
                    style={{ color: 'var(--accent-color)' }}
                  />
                  <span>
                    {pick(
                      '自定义外部字体 URL（可选）',
                      'Custom External Font CSS URL (Optional)',
                      'カスタム外部フォント CSS URL（任意）'
                    )}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input
                    type="url"
                    value={customUrlDraft}
                    onChange={(e) => setCustomUrlDraft(e.target.value)}
                    onBlur={commitCustomFont}
                    aria-label={pick(
                      '自定义外部字体 CSS URL',
                      'Custom External Font CSS URL',
                      'カスタム外部フォント CSS URL'
                    )}
                    aria-invalid={customUrlInvalid}
                    placeholder="https://fonts.googleapis.com/css2?family=..."
                    className={
                      customUrlInvalid
                        ? 'text-[12px] border-[var(--danger-color,#dc2626)] focus-visible:border-[var(--danger-color,#dc2626)]'
                        : 'text-[12px]'
                    }
                  />
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="text"
                      value={customFamilyDraft}
                      onChange={(e) => setCustomFamilyDraft(e.target.value)}
                      onBlur={commitCustomFont}
                      onKeyDown={(e) => {
                        if (e.nativeEvent?.isComposing || e.keyCode === 229)
                          return;
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitCustomFont();
                        }
                      }}
                      aria-label={pick(
                        '自定义字体名称',
                        'Custom Font Family Name',
                        'カスタムフォント名'
                      )}
                      placeholder={pick(
                        '字体名称，如 "LXGW WenKai"',
                        'Font family name',
                        'フォント名'
                      )}
                      className="flex-1 min-w-0 text-[12px]"
                    />
                    <Button
                      type="button"
                      variant="primary"
                      size="md"
                      onClick={commitCustomFont}
                      disabled={customUrlInvalid}
                      className="shrink-0"
                    >
                      {pick('应用', 'Apply', '適用')}
                    </Button>
                  </div>
                </div>
                {computedFonts.stylesheetUrls.length > 0 ? (
                  <div
                    className="text-[10.5px] font-mono space-y-0.5 pt-1 border-t break-all"
                    style={{
                      borderColor: 'var(--subtle-border-color)',
                      color: 'var(--muted-text-color)',
                    }}
                  >
                    <div className="font-sans font-medium opacity-80">
                      {pick(
                        '当前浏览器直连的外部字体源：',
                        'Active client-side CDN stylesheets:',
                        '読み込み中の外部CSS:'
                      )}
                    </div>
                    {computedFonts.stylesheetUrls.map((u) => (
                      <div
                        key={u.url}
                        className="truncate opacity-75"
                        title={u.url}
                      >
                        • {u.url}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </TabsContent>

            <TabsContent value="ai" className="mt-0 space-y-4">
              {/* Master AI Inline Completion Toggle */}
              <div
                className="p-4 rounded-xl border flex items-center justify-between gap-3"
                style={{
                  backgroundColor: settings.aiEnabled
                    ? 'color-mix(in srgb, var(--accent-color) 6%, var(--bg-color))'
                    : 'var(--bg-color)',
                  borderColor: settings.aiEnabled
                    ? 'color-mix(in srgb, var(--accent-color) 35%, var(--border-color))'
                    : 'var(--subtle-border-color)',
                }}
              >
                <div className="space-y-1">
                  <div className="text-[13.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                    {pick('启用 AI 内联续写（幽灵文字）', 'Enable AI Inline Completion', 'AI インライン補完を有効化')}
                  </div>
                  <div className="text-[12px]" style={{ color: 'var(--muted-text-color)' }}>
                    {pick(
                      '结合当前文档上下文与「我的仓库」笔记，在光标后以浅色幽灵文字给出多种续写方向。需管理员先在「账户 → AI 模型」中配置模型。',
                      'Suggests multi-candidate ghost continuations grounded in your workspace knowledge base.',
                      'コンテキストと知識ベースから複数の補完候補をゴーストテキストで提示します。'
                    )}
                  </div>
                </div>
                <Switch
                  checked={Boolean(settings.aiEnabled)}
                  onCheckedChange={(checked) => onUpdateSettings({ aiEnabled: checked })}
                />
              </div>

              {/* Trigger Mode & Candidate Count */}
              <div
                className="p-4 rounded-xl border space-y-4"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--subtle-border-color)',
                }}
              >
                <div className="space-y-2">
                  <div className="text-[12.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                    {pick('触发方式', 'Trigger Mode', 'トリガー方式')}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      {
                        value: 'auto' as const,
                        title: pick('输入停顿自动触发', 'Auto on pause', '自動トリガー'),
                        desc: pick('停顿片刻自动给出续写建议', 'Suggests after brief typing pause', '入力停止後に自動提案'),
                      },
                      {
                        value: 'manual' as const,
                        title: pick('仅 ⌥↵ 手动触发', 'Manual (⌥↵ only)', '手動のみ (⌥↵)'),
                        desc: pick('按 Option + 回车才调用 AI，更省 Token', 'Only triggers on Option+Enter', 'Option+Enter のみで呼び出し'),
                      },
                    ].map((opt) => {
                      const active = settings.aiTriggerMode === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => onUpdateSettings({ aiTriggerMode: opt.value })}
                          className="p-2.5 rounded-lg border text-left transition-colors cursor-pointer"
                          style={{
                            borderColor: active ? 'var(--accent-color)' : 'var(--border-color)',
                            backgroundColor: active
                              ? 'color-mix(in srgb, var(--accent-color) 8%, transparent)'
                              : 'transparent',
                          }}
                        >
                          <div className="text-[12.5px] font-semibold" style={{ color: active ? 'var(--accent-color)' : 'var(--heading-color)' }}>
                            {opt.title}
                          </div>
                          <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted-text-color)' }}>
                            {opt.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {settings.aiTriggerMode === 'auto' ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                        {pick('停顿触发延迟', 'Auto-trigger Delay', '自動トリガー遅延')}
                      </span>
                      <span className="text-[12px] font-mono tabular-nums" style={{ color: 'var(--muted-text-color)' }}>
                        {settings.aiDebounceMs} ms
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[300, 450, 700, 1000].map((ms) => {
                        const active = settings.aiDebounceMs === ms;
                        return (
                          <button
                            key={ms}
                            type="button"
                            onClick={() => onUpdateSettings({ aiDebounceMs: ms })}
                            className="h-8 rounded-lg border text-[12px] font-mono cursor-pointer transition-colors"
                            style={{
                              borderColor: active ? 'var(--accent-color)' : 'var(--border-color)',
                              backgroundColor: active
                                ? 'color-mix(in srgb, var(--accent-color) 10%, transparent)'
                                : 'transparent',
                              color: active ? 'var(--accent-color)' : 'var(--text-color)',
                            }}
                          >
                            {ms}ms
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                <div className="space-y-2">
                  <div className="text-[12.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                    {pick('每次生成的候选方向数量（支持 ↑↓ 切换）', 'Candidate Choices (↑↓ to switch)', '候補数 (↑↓ で切替)')}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {([1, 2, 3] as const).map((cnt) => {
                      const active = settings.aiCandidateCount === cnt;
                      return (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => onUpdateSettings({ aiCandidateCount: cnt })}
                          className="h-9 rounded-lg border text-[12.5px] font-medium cursor-pointer transition-colors"
                          style={{
                            borderColor: active ? 'var(--accent-color)' : 'var(--border-color)',
                            backgroundColor: active
                              ? 'color-mix(in srgb, var(--accent-color) 10%, transparent)'
                              : 'transparent',
                            color: active ? 'var(--accent-color)' : 'var(--text-color)',
                          }}
                        >
                          {cnt === 1
                            ? pick('1 个（最快）', '1 (Fastest)', '1 件')
                            : cnt === 2
                              ? pick('2 个方向', '2 choices', '2 件')
                              : pick('3 个方向（推荐）', '3 choices (Rec.)', '3 件（推奨）')}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  className="pt-3 border-t flex items-center justify-between gap-3"
                  style={{ borderColor: 'var(--subtle-border-color)' }}
                >
                  <div>
                    <div className="text-[12.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                      {pick('引用「我的仓库」知识库（Hybrid RAG）', 'Use Workspace Knowledge Base (RAG)', 'ワークスペース知識ベースを参照')}
                    </div>
                    <div className="text-[11.5px]" style={{ color: 'var(--muted-text-color)' }}>
                      {pick(
                        '自动检索你仓库中的历史笔记与概念空间卡片，确保术语、公式与论点前后一致',
                        'Retrieves relevant notes and Concept Vault cards strictly from your own workspace',
                        '自分のノートとコンセプトカードから関連情報を取得します'
                      )}
                    </div>
                  </div>
                  <Switch
                    checked={Boolean(settings.aiUseKnowledgeBase)}
                    onCheckedChange={(checked) => onUpdateSettings({ aiUseKnowledgeBase: checked })}
                  />
                </div>
              </div>

              {/* Keyboard Cheatsheet */}
              <div
                className="p-4 rounded-xl border space-y-3"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: byokCfg.enabled
                    ? 'color-mix(in srgb, var(--accent-color) 40%, var(--border-color))'
                    : 'var(--subtle-border-color)',
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[12.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                      {pick(
                        '浏览器直连模式（BYOK · 零服务器开销）',
                        'Browser-Direct Mode (BYOK · Zero Server Load)',
                        'ブラウザ直接接続モード (BYOK)'
                      )}
                    </div>
                    <div className="text-[11.5px]" style={{ color: 'var(--muted-text-color)' }}>
                      {pick(
                        '填入你自己的 API Key（仅存本机浏览器，不上传服务器），前端本地秒级检索个人仓库并直连大模型 API。要求服务商支持 CORS。',
                        'Calls the LLM directly from your browser using local-only API key & pure client-side RAG.',
                        'API キーをローカルのみに保存し、ブラウザから直接 LLM を呼び出します。'
                      )}
                    </div>
                  </div>
                  <Switch
                    checked={byokCfg.enabled}
                    onCheckedChange={(checked) => updateByok({ enabled: checked })}
                  />
                </div>

                {byokCfg.enabled ? (
                  <div
                    className="pt-3 border-t space-y-2.5"
                    style={{ borderColor: 'var(--subtle-border-color)' }}
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px]" style={{ color: 'var(--muted-text-color)' }}>
                        快速预设:
                      </span>
                      {[
                        {
                          label: 'Google Gemini (AI Studio)',
                          protocol: 'gemini' as ByokDirectProtocol,
                          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
                          modelId: 'gemini-2.5-flash',
                        },
                        {
                          label: 'Google Vertex AI (AQ. Key)',
                          protocol: 'gemini' as ByokDirectProtocol,
                          baseUrl: 'https://aiplatform.googleapis.com/v1/publishers/google',
                          modelId: 'gemini-2.5-flash',
                        },
                        {
                          label: 'Anthropic Claude (官方)',
                          protocol: 'anthropic' as ByokDirectProtocol,
                          baseUrl: 'https://api.anthropic.com/v1',
                          modelId: 'claude-3-5-haiku-latest',
                        },
                        {
                          label: 'OpenAI (官方)',
                          protocol: 'openai-compatible' as ByokDirectProtocol,
                          baseUrl: 'https://api.openai.com/v1',
                          modelId: 'gpt-4.1-mini',
                        },
                        {
                          label: 'Ollama 本地',
                          protocol: 'ollama' as ByokDirectProtocol,
                          baseUrl: 'http://127.0.0.1:11434',
                          modelId: 'qwen2.5:7b',
                        },
                      ].map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() =>
                            updateByok({
                              protocol: p.protocol,
                              baseUrl: p.baseUrl,
                              modelId: p.modelId,
                            })
                          }
                          className="px-2 py-0.5 rounded-full text-[11px] border hover:bg-[var(--hover-bg)] cursor-pointer"
                          style={{
                            borderColor: 'var(--subtle-border-color)',
                            color: 'var(--muted-text-color)',
                          }}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium mb-1 opacity-80">协议</label>
                        <select
                          value={byokCfg.protocol}
                          onChange={(e) =>
                            updateByok({ protocol: e.target.value as ByokDirectProtocol })
                          }
                          className="w-full h-8 px-2 rounded-lg border text-[12px]"
                          style={{
                            backgroundColor: 'var(--bg-color)',
                            borderColor: 'var(--border-color)',
                            color: 'var(--text-color)',
                          }}
                        >
                          <option value="gemini">Google Gemini / Vertex AI Express</option>
                          <option value="openai-compatible">OpenAI 兼容 (OpenAI / 自定义网关)</option>
                          <option value="anthropic">Anthropic Claude (官方直连)</option>
                          <option value="ollama">Ollama 本地</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium mb-1 opacity-80">Model ID</label>
                        <Input
                          value={byokCfg.modelId}
                          onChange={(e) => updateByok({ modelId: e.target.value })}
                          placeholder="如 gemini-2.5-flash"
                          className="h-8 text-[12px]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium mb-1 opacity-80">Base URL</label>
                        <Input
                          value={byokCfg.baseUrl}
                          onChange={(e) => updateByok({ baseUrl: e.target.value })}
                          placeholder="https://generativelanguage.googleapis.com/v1beta"
                          className="h-8 text-[12px]"
                        />
                      </div>
                      <div className="sm:col-span-2 flex items-end gap-2">
                        <div className="flex-1">
                          <label className="block text-[11px] font-medium mb-1 opacity-80">
                            官方 API Key（仅存本机浏览器，永不上传服务器，零封号风险）
                          </label>
                          <div className="relative">
                            <Input
                              type={byokShowKey ? 'text' : 'password'}
                              value={byokCfg.apiKey}
                              onChange={(e) =>
                                updateByok({
                                  apiKey: e.target.value.replace(
                                    /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD\r\n]/g,
                                    ''
                                  ),
                                })
                              }
                              placeholder="AIza... / AQ.... / sk-... / sk-ant-..."
                              className="h-8 pr-8 text-[12px] font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => setByokShowKey((v) => !v)}
                              title={byokShowKey ? '隐藏 API Key' : '显示 API Key 检查内容'}
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded opacity-65 hover:opacity-100 cursor-pointer"
                              style={{ color: 'var(--text-color)' }}
                            >
                              {byokShowKey ? <EyeSlash size={14} /> : <Eye size={14} />}
                            </button>
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={byokTesting}
                          onClick={() => {
                            setByokTesting(true);
                            setByokTestResult(null);
                            void testClientDirectConnection(byokCfg).then((res) => {
                              setByokTestResult(res);
                              setByokTesting(false);
                            });
                          }}
                        >
                          {byokTesting ? '测试中…' : '测试直连'}
                        </Button>
                      </div>
                    </div>

                    {/* Official API Key Console Quick Links */}
                    <div
                      className="flex items-center gap-2 flex-wrap text-[11px] pt-0.5"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      <span>官方 Key 获取：</span>
                      {[
                        { name: 'Google AI Studio', url: 'https://aistudio.google.com/apikey' },
                        { name: 'Vertex AI Studio', url: 'https://console.cloud.google.com/vertex-ai/studio' },
                        { name: 'Anthropic Console', url: 'https://console.anthropic.com/settings/keys' },
                        { name: 'OpenAI Platform', url: 'https://platform.openai.com/api-keys' },
                      ].map((item) => (
                        <a
                          key={item.name}
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:underline"
                          style={{ color: 'var(--accent-color)' }}
                        >
                          {item.name} ↗
                        </a>
                      ))}
                    </div>

                    {byokTestResult ? (
                      <div
                        className="px-2.5 py-1.5 rounded-lg text-[11.5px]"
                        style={{
                          backgroundColor: byokTestResult.ok
                            ? 'color-mix(in srgb, var(--success-color) 10%, transparent)'
                            : 'color-mix(in srgb, var(--danger-color) 10%, transparent)',
                          color: byokTestResult.ok
                            ? 'var(--success-color)'
                            : 'var(--danger-color)',
                        }}
                      >
                        {byokTestResult.ok
                          ? `✓ 浏览器直连成功（${byokTestResult.latencyMs}ms，支持 CORS）`
                          : `✗ ${byokTestResult.error}`}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Keyboard Cheatsheet */}
              <div
                className="p-3.5 rounded-xl border text-[12px] space-y-1.5"
                style={{
                  backgroundColor: 'var(--side-bar-bg-color)',
                  borderColor: 'var(--subtle-border-color)',
                  color: 'var(--muted-text-color)',
                }}
              >
                <div className="font-semibold" style={{ color: 'var(--heading-color)' }}>
                  {pick('AI 写作快捷键', 'AI Writing Shortcuts', 'AI ショートカット')}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <div><kbd className="px-1.5 py-0.5 rounded border text-[10.5px] font-mono">Tab</kbd> {pick('采纳当前幽灵续写', 'Accept active suggestion', '候補を採用')}</div>
                  <div><kbd className="px-1.5 py-0.5 rounded border text-[10.5px] font-mono">↑ / ↓</kbd> {pick('在多个续写方向间切换', 'Cycle candidate choices', '候補を切替')}</div>
                  <div><kbd className="px-1.5 py-0.5 rounded border text-[10.5px] font-mono">⌥ + Enter</kbd> {pick('输入想法迭代调整方向', 'Steer / refine with prompt', '指示を入力して再生成')}</div>
                  <div><kbd className="px-1.5 py-0.5 rounded border text-[10.5px] font-mono">⌘ + →</kbd> {pick('逐词 / 逐句部分采纳', 'Accept next phrase', '語句単位で採用')}</div>
                </div>
              </div>
            </TabsContent>

              {/* Optical Body Ink Weight Selector (400 / 450 Adobe Crisp / 500 Rich) */}
              <div
                className="p-3.5 rounded-xl border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--subtle-border-color)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div
                      className="text-[12.5px] font-semibold"
                      style={{ color: 'var(--heading-color)' }}
                    >
                      {pick(
                        '正文字重（Adobe 墨黑清晰度）',
                        'Body Ink Weight (Optical Crispness)',
                        '本文フォントウェイト'
                      )}
                    </div>
                    <div
                      className="text-[11px] mt-0.5"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      {pick(
                        '搭配「Adobe 思源黑体 / 思源宋体」等可变字体，450 与 500 字重可呈现饱满清晰的印刷黑度。',
                        'Pairs with variable fonts like Adobe Source Han Sans/Serif for crisp, substantial ink density.',
                        '可変フォントと組み合わせて、くっきりした印字品質の太さに調整できます。'
                      )}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      {
                        value: 400 as const,
                        zh: '400 · 轻盈常规',
                        en: '400 · Regular',
                        ja: '400 · 標準',
                      },
                      {
                        value: 450 as const,
                        zh: '450 · Adobe 墨黑',
                        en: '450 · Adobe Crisp',
                        ja: '450 · くっきり',
                      },
                      {
                        value: 500 as const,
                        zh: '500 · 饱满厚重',
                        en: '500 · Medium Bold',
                        ja: '500 · やや太め',
                      },
                    ] as const
                  ).map((opt) => {
                    const currentWeight = settings.bodyFontWeight ?? 450;
                    const active = currentWeight === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => onUpdateSettings({ bodyFontWeight: opt.value })}
                        className="px-2.5 py-2 rounded-lg border text-[12px] transition-all cursor-pointer hover:bg-[var(--hover-bg)]"
                        style={{
                          fontWeight: opt.value,
                          backgroundColor: active
                            ? 'var(--active-item-bg)'
                            : 'transparent',
                          borderColor: active
                            ? 'var(--accent-color)'
                            : 'var(--border-color)',
                          color: active
                            ? 'var(--accent-color)'
                            : 'var(--heading-color)',
                        }}
                      >
                        {pick(opt.zh, opt.en, opt.ja)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Live Typography Preview Card (always visible at bottom of modal!) */}
            <div
              className="p-4 rounded-xl border space-y-2"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--border-color)',
                fontFamily: 'var(--font-body)',
                fontSize: `${settings.fontSize}px`,
                fontWeight: settings.bodyFontWeight ?? 450,
                lineHeight: settings.lineHeight || 1.65,
              }}
            >
              <div
                className="text-[10.5px] uppercase tracking-wider font-sans font-semibold flex items-center justify-between"
                style={{ color: 'var(--muted-text-color)' }}
              >
                <span>
                  {pick('实时排版预览', 'Live Typography Preview', 'ライブプレビュー')}
                </span>
                <span className="font-mono normal-case tabular-nums">
                  {settings.fontSize}px · W{settings.bodyFontWeight ?? 450} · LH{' '}
                  {Number(settings.lineHeight || 1.65).toFixed(2)}
                  {settings.paragraphFirstLineIndent
                    ? pick(' · 首行空两格', ' · 2em Indent', ' · 2文字字下げ')
                    : ''}
                </span>
              </div>
              <div
                className="font-bold text-[1.25em] leading-snug"
                style={{
                  fontFamily: 'var(--font-heading)',
                  color: 'var(--heading-color)',
                }}
              >
                {pick(
                  'OhMyMarkdown 中英文混排与代码字体预览',
                  'OhMyMarkdown Mixed Typography & Code Font Preview',
                  'OhMyMarkdown 日本語・欧文・コードフォントのプレビュー'
                )}
              </div>
              <p
                className="m-0"
                style={{
                  color: 'var(--text-color)',
                  textIndent: settings.paragraphFirstLineIndent ? '2ic' : '0',
                }}
              >
                {pick(
                  '这是一段用于检验排版节奏的中文示例段落。The quick brown fox jumps over the lazy dog，通过精心搭配的中英文字体与行高，让长文阅读与技术写作都同样舒适自然。',
                  'This sample paragraph previews mixed typography rhythm. 这是一段用于检验排版节奏的中文示例段落，确保英文与中文在字重、基线与灰度上保持自然一致。',
                  'これは日本語と英語の混植プレビューです。The quick brown fox jumps over the lazy dog — 読みやすい行間とフォント設定をリアルタイムで確認できます。'
                )}
              </p>
              <div
                className="px-3 py-1.5 rounded-md border text-[0.86em] overflow-x-auto"
                style={{
                  fontFamily: 'var(--font-mono)',
                  backgroundColor: 'var(--code-bg)',
                  borderColor: 'var(--code-border)',
                  color: 'var(--text-color)',
                }}
              >
                {pick(
                  'const format = (text: string) => text.trim(); // 等宽代码对齐 0123456789 != === =>',
                  'const format = (text: string) => text.trim(); // Monospace alignment 0123456789 != === =>',
                  'const format = (text: string) => text.trim(); // 等幅コード整列 0123456789 != === =>'
                )}
              </div>
            </div>
          </div>
        </Tabs>

        {/* Footer */}
        <DialogFooter className="justify-between px-5 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleResetTypography}
            title={pick('恢复默认排版与字体', 'Reset defaults', '既定値に戻す')}
          >
            <ArrowCounterClockwise size={13} weight="regular" />
            <span>{pick('恢复默认', 'Reset Defaults', '既定値に戻す')}</span>
          </Button>
          <Button type="button" variant="primary" size="sm" onClick={onClose}>
            {pick('完成', 'Done', '完了')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
