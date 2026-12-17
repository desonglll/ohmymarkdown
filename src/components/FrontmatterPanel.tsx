import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Article,
  CalendarBlank,
  CaretDown,
  CaretUp,
  ChatText,
  Clock,
  EyeSlash,
  FileText,
  FolderSimple,
  ListBullets,
  Plus,
  PushPin,
  Question,
  SidebarSimple,
  SlidersHorizontal,
  Star,
  Tag,
  TextAlignLeft,
  Trash,
  User,
  X,
} from '@phosphor-icons/react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@/components/ui';
import {
  extractFrontmatter,
  formatYamlDate,
  type FrontmatterData,
} from '../editor/frontmatter/frontmatterManager';
import {
  getConceptDisplayName,
  isSubpageDocument,
} from '../editor/subpages/subpageModel';
import { isInternalFrontmatterKey } from '../editor/srs';
import { useI18n } from '../i18n';
import type { MarkdownDocument } from '../types';
import { InspirationalQuote } from './InspirationalQuote';

export interface FrontmatterPanelProps {
  doc: MarkdownDocument;
  allFolders: string[];
  allTags: string[];
  authorDefault?: string;
  notesCount: number;
  notesOpen: boolean;
  onToggleNotes: () => void;
  outlineOpen?: boolean;
  outlineCount?: number;
  onToggleOutline?: () => void;
  unknownsOpen?: boolean;
  unknownCount?: number;
  onToggleUnknowns?: () => void;
  conceptsOpen?: boolean;
  conceptsCount?: number;
  onToggleConcepts?: () => void;
  /** Optional parent doc info & dock action when viewing a Concept Card in full view */
  parentDoc?: { id: string; title: string } | null;
  onJumpToParentDoc?: (docId: string) => void;
  onDockConceptToDrawer?: (docId: string) => void;
  isPinned?: boolean;
  isFavorited?: boolean;
  onTogglePin?: () => void;
  onToggleFavorite?: () => void;
  onMoveFolder: (folder: string) => void;
  onChangeFrontmatter: (nextData: FrontmatterData) => void;
  onRenameTitle: (nextTitle: string) => void;
  onChangeTags: (nextTags: string[]) => void;
}

const RESERVED_CUSTOM_KEYS = new Set([
  'title',
  'date',
  'updated',
  'tags',
  'categories',
  'author',
  'description',
  'draft',
]);

function mergeTags(primary: string[], secondary: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...primary, ...secondary]) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export const FrontmatterPanel: React.FC<FrontmatterPanelProps> = ({
  doc,
  allFolders,
  allTags,
  authorDefault = '',
  notesCount,
  notesOpen,
  onToggleNotes,
  outlineOpen = false,
  outlineCount = 0,
  onToggleOutline,
  unknownsOpen = false,
  unknownCount = 0,
  onToggleUnknowns,
  conceptsOpen = false,
  conceptsCount = 0,
  onToggleConcepts,
  parentDoc = null,
  onJumpToParentDoc,
  onDockConceptToDrawer,
  isPinned = false,
  isFavorited = false,
  onTogglePin,
  onToggleFavorite,
  onMoveFolder,
  onChangeFrontmatter,
  onRenameTitle,
  onChangeTags,
}) => {
  const { locale } = useI18n();
  const fieldIdPrefix = useId();

  const [expanded, setExpanded] = useState(false);
  const [addingCustomProp, setAddingCustomProp] = useState(false);
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [addingFormTag, setAddingFormTag] = useState(false);
  const [formTagDraft, setFormTagDraft] = useState('');
  const [newPropKey, setNewPropKey] = useState('');
  const [newPropValue, setNewPropValue] = useState('');

  const tagInputRef = useRef<HTMLInputElement>(null);
  const formTagInputRef = useRef<HTMLInputElement>(null);

  const labels = useMemo(() => {
    if (locale === 'zh-CN') {
      return {
        properties: '属性',
        notes: '批注',
        tag: '标签',
        moveFolder: '移动到文件夹',
        title: '标题',
        created: '创建时间',
        updated: '更新时间',
        tags: '标签',
        author: '作者',
        description: '摘要描述',
        draft: '草稿状态',
        draftOn: '草稿',
        draftOff: '已发布',
        now: '当前时间',
        customFields: '自定义属性',
        propKey: '属性名 (如 slug, cover, layout)',
        propValue: '属性值',
        addProp: '添加属性',
        removeProp: '删除属性',
        titlePlaceholder: '文档标题…',
        authorPlaceholder: '作者姓名…',
        descPlaceholder: '一句话简介或 SEO 描述…',
        tagPlaceholder: '输入标签…',
        toggleOutline: '切换文档大纲',
        removeTag: (tag: string) => `移除标签 ${tag}`,
      };
    }
    if (locale === 'ja') {
      return {
        properties: 'プロパティ',
        notes: 'メモ',
        tag: 'タグ',
        moveFolder: 'フォルダーへ移動',
        title: 'タイトル',
        created: '作成日時',
        updated: '更新日時',
        tags: 'タグ',
        author: '作成者',
        description: '説明',
        draft: '下書き',
        draftOn: '下書き',
        draftOff: '公開',
        now: '現在時刻',
        customFields: 'カスタム項目',
        propKey: 'キー (slug, cover, layout など)',
        propValue: '値',
        addProp: 'プロパティを追加',
        removeProp: '削除',
        titlePlaceholder: 'ドキュメントのタイトル…',
        authorPlaceholder: '作成者名…',
        descPlaceholder: '短い概要や説明…',
        tagPlaceholder: 'タグ…',
        toggleOutline: '目次の表示を切り替え',
        removeTag: (tag: string) => `タグ「${tag}」を削除`,
      };
    }
    return {
      properties: 'Properties',
      notes: 'Notes',
      tag: 'Tag',
      moveFolder: 'Move document to folder',
      title: 'Title',
      created: 'Created',
      updated: 'Updated',
      tags: 'Tags',
      author: 'Author',
      description: 'Description',
      draft: 'Draft',
      draftOn: 'Draft',
      draftOff: 'Published',
      now: 'Now',
      customFields: 'Custom Properties',
      propKey: 'key (e.g. slug, cover, layout)',
      propValue: 'value',
      addProp: 'Add Property',
      removeProp: 'Remove property',
      titlePlaceholder: 'Document title…',
      authorPlaceholder: 'Author name…',
      descPlaceholder: 'Short summary or SEO description…',
      tagPlaceholder: 'tag…',
      toggleOutline: 'Toggle Document Outline',
      removeTag: (tag: string) => `Remove tag ${tag}`,
    };
  }, [locale]);

  // Parse live Front Matter from doc.content merged with MarkdownDocument metadata
  const frontmatter = useMemo<FrontmatterData>(() => {
    const { data } = extractFrontmatter(doc.content);
    const resolvedTags =
      data.tags !== undefined
        ? mergeTags(doc.tags ?? [], data.tags)
        : [...(doc.tags ?? [])];

    return {
      title: data.title !== undefined && data.title !== '' ? data.title : doc.title,
      date:
        data.date && data.date.trim() !== ''
          ? data.date
          : formatYamlDate(doc.createdAt),
      updated:
        data.updated && data.updated.trim() !== ''
          ? data.updated
          : formatYamlDate(doc.updatedAt),
      tags: resolvedTags,
      author: data.author ?? (authorDefault || ''),
      description: data.description ?? '',
      categories: data.categories,
      draft: Boolean(data.draft),
      custom: { ...(data.custom ?? {}) },
    };
  }, [doc.content, doc.title, doc.createdAt, doc.updatedAt, doc.tags, authorDefault]);

  // Local text drafts so typing inside inputs never fights async editor updates
  const [titleDraft, setTitleDraft] = useState(frontmatter.title);
  const [dateDraft, setDateDraft] = useState(frontmatter.date);
  const [updatedDraft, setUpdatedDraft] = useState(frontmatter.updated);
  const [authorDraft, setAuthorDraft] = useState(frontmatter.author ?? '');
  const [descDraft, setDescDraft] = useState(frontmatter.description ?? '');
  const [customDrafts, setCustomDrafts] = useState<Record<string, string>>(
    frontmatter.custom
  );

  useEffect(() => {
    setTitleDraft(frontmatter.title);
  }, [doc.id, frontmatter.title]);

  useEffect(() => {
    setDateDraft(frontmatter.date);
  }, [doc.id, frontmatter.date]);

  useEffect(() => {
    setUpdatedDraft(frontmatter.updated);
  }, [doc.id, frontmatter.updated]);

  useEffect(() => {
    setAuthorDraft(frontmatter.author ?? '');
  }, [doc.id, frontmatter.author]);

  useEffect(() => {
    setDescDraft(frontmatter.description ?? '');
  }, [doc.id, frontmatter.description]);

  useEffect(() => {
    setCustomDrafts(frontmatter.custom);
  }, [doc.id, frontmatter.custom]);

  const folderOptions = useMemo(() => {
    const set = new Set<string>(['Notes']);
    for (const f of allFolders) {
      if (f && f.trim()) set.add(f);
    }
    if (doc.folder && doc.folder.trim()) set.add(doc.folder);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allFolders, doc.folder]);

  const computeTagSuggestions = (query: string) => {
    const existing = new Set(frontmatter.tags.map((t) => t.toLowerCase()));
    const q = query.trim().toLowerCase();
    return allTags
      .filter(
        (t) => !existing.has(t.toLowerCase()) && (!q || t.toLowerCase().includes(q))
      )
      .slice(0, 6);
  };

  const headerTagSuggestions = useMemo(
    () => computeTagSuggestions(tagDraft),
    [allTags, frontmatter.tags, tagDraft]
  );

  const formTagSuggestions = useMemo(
    () => computeTagSuggestions(formTagDraft),
    [allTags, frontmatter.tags, formTagDraft]
  );

  const emitFrontmatter = (patch: Partial<FrontmatterData>) => {
    const next: FrontmatterData = {
      ...frontmatter,
      title: titleDraft,
      date: dateDraft,
      updated: updatedDraft,
      author: authorDraft.trim() ? authorDraft : undefined,
      description: descDraft.trim() ? descDraft : undefined,
      custom: { ...customDrafts },
      ...patch,
    };
    onChangeFrontmatter(next);
  };

  const commitTitle = (value: string) => {
    const trimmed = value.trim() || 'Untitled';
    setTitleDraft(trimmed);
    if (trimmed !== doc.title) {
      onRenameTitle(trimmed);
    }
    emitFrontmatter({ title: trimmed });
  };

  const commitTag = (raw: string, fromForm = false) => {
    const cleaned = raw.trim().replace(/^#+/, '').trim().slice(0, 32);
    if (cleaned) {
      if (
        !frontmatter.tags.some((t) => t.toLowerCase() === cleaned.toLowerCase())
      ) {
        const nextTags = [...frontmatter.tags, cleaned];
        onChangeTags(nextTags);
        emitFrontmatter({ tags: nextTags });
      }
    }
    if (fromForm) {
      setFormTagDraft('');
      setAddingFormTag(false);
    } else {
      setTagDraft('');
      setAddingTag(false);
    }
  };

  const removeTag = (target: string) => {
    const nextTags = frontmatter.tags.filter((t) => t !== target);
    onChangeTags(nextTags);
    emitFrontmatter({ tags: nextTags });
  };

  const handleAddCustomProp = () => {
    const cleanKey = newPropKey.trim().replace(/[^A-Za-z0-9_.-]/g, '');
    if (!cleanKey || RESERVED_CUSTOM_KEYS.has(cleanKey)) return;
    const nextCustom = {
      ...customDrafts,
      [cleanKey]: newPropValue.trim(),
    };
    setCustomDrafts(nextCustom);
    setNewPropKey('');
    setNewPropValue('');
    setAddingCustomProp(false);
    emitFrontmatter({ custom: nextCustom });
  };

  const handleRemoveCustomProp = (key: string) => {
    const nextCustom = { ...customDrafts };
    delete nextCustom[key];
    setCustomDrafts(nextCustom);
    emitFrontmatter({ custom: nextCustom });
  };

  const shortDate = useMemo(() => {
    const raw = frontmatter.date || frontmatter.updated || '';
    return raw.slice(0, 10);
  }, [frontmatter.date, frontmatter.updated]);

  const customEntries = Object.entries(customDrafts).filter(
    ([key]) => !isInternalFrontmatterKey(key)
  );

  return (
    <div
      className="typomark-frontmatter-panel shrink-0 w-full border-b select-none"
      style={{
        backgroundColor: 'var(--bg-color)',
        borderColor: 'var(--subtle-border-color)',
      }}
    >
      {/* Mobile-only subtle top inspirational motto strip (auto-hidden when keyboard opens or focus mode is on) */}
      <div
        className="md:hidden w-full px-2.5 py-0.5 border-b flex items-center justify-center"
        style={{
          borderColor: 'var(--subtle-border-color)',
          backgroundColor: 'var(--side-bar-bg-color)',
        }}
      >
        <InspirationalQuote compact />
      </div>

      <div className="w-full px-2.5 md:px-3.5 py-1.5 flex items-start gap-2">
        {/* Far-Left In-Document Outline & "我不懂的东西" Toggle Buttons (directly adjacent to left workspace sidebar!) */}
        {onToggleOutline || onToggleUnknowns ? (
          <div className="flex items-center gap-1.5 shrink-0">
            {onToggleOutline ? (
              <button
                type="button"
                data-rail-trigger="true"
                onClick={onToggleOutline}
                title={
                  locale === 'zh-CN'
                    ? outlineOpen
                      ? '收起文档大纲'
                      : '展开文档大纲'
                    : locale === 'ja'
                      ? outlineOpen
                        ? '目次を閉じる'
                        : '目次を開く'
                      : outlineOpen
                        ? 'Hide Document Outline'
                        : 'Show Document Outline'
                }
                aria-label={labels.toggleOutline}
                aria-pressed={outlineOpen}
                className="om-secondary-pill h-[26px] px-2.5 text-[12px] shrink-0"
                style={{
                  backgroundColor: outlineOpen ? 'var(--ui-surface-active)' : 'var(--ui-pill-bg)',
                  color: outlineOpen ? 'var(--ui-ink)' : 'var(--ui-ink-muted)',
                }}
              >
                <ListBullets
                  size={14}
                  weight={outlineOpen ? 'bold' : 'regular'}
                  className="shrink-0"
                />
                <span className="hidden sm:inline">
                  {locale === 'zh-CN' ? '目录' : locale === 'ja' ? '目次' : 'Outline'}
                </span>
                {outlineCount > 0 ? (
                  <span className="text-[10.5px] opacity-70 tabular-nums">
                    {outlineCount}
                  </span>
                ) : null}
              </button>
            ) : null}

            {onToggleUnknowns ? (
              <button
                type="button"
                data-rail-trigger="true"
                onClick={onToggleUnknowns}
                title={
                  locale === 'zh-CN'
                    ? unknownsOpen
                      ? '收起「我不懂的东西」'
                      : '查看标注的「我不懂的东西」'
                    : locale === 'ja'
                      ? unknownsOpen
                        ? '「わからないこと」を閉じる'
                        : '「わからないこと」一覧を開く'
                      : unknownsOpen
                        ? 'Hide "Things I Don\'t Know"'
                        : 'Show "Things I Don\'t Know"'
                }
                aria-label={
                  locale === 'zh-CN'
                    ? '我不懂的东西'
                    : locale === 'ja'
                      ? 'わからないこと'
                      : 'To Learn'
                }
                aria-pressed={unknownsOpen}
                className="om-secondary-pill h-[26px] px-2.5 text-[12px] shrink-0"
                style={{
                  backgroundColor: unknownsOpen
                    ? 'var(--ui-violet-soft)'
                    : 'var(--ui-pill-bg)',
                  color: unknownsOpen
                    ? 'var(--ui-violet)'
                    : unknownCount > 0
                      ? 'var(--ui-ink)'
                      : 'var(--ui-ink-muted)',
                }}
              >
                <Question
                  size={14}
                  weight={unknownsOpen || unknownCount > 0 ? 'duotone' : 'regular'}
                  className="shrink-0"
                  style={{
                    color: unknownsOpen || unknownCount > 0 ? 'var(--ui-violet)' : undefined,
                  }}
                />
                <span className="hidden sm:inline">
                  {locale === 'zh-CN'
                    ? '我不懂的东西'
                    : locale === 'ja'
                      ? 'わからないこと'
                      : 'To Learn'}
                </span>
                {unknownCount > 0 ? (
                  <span
                    className="px-1.5 py-0 rounded-full text-[10.5px] font-semibold tabular-nums leading-[1.45]"
                    style={{
                      backgroundColor: 'var(--ui-violet-soft)',
                      color: 'var(--ui-violet)',
                    }}
                  >
                    {unknownCount}
                  </span>
                ) : null}
              </button>
            ) : null}

            {onToggleConcepts ? (
              <button
                type="button"
                data-rail-trigger="true"
                onClick={onToggleConcepts}
                title={
                  locale === 'zh-CN'
                    ? conceptsOpen
                      ? '收起概念空间'
                      : '查看并管理所有概念详解卡'
                    : locale === 'ja'
                      ? conceptsOpen
                        ? '概念空間を閉じる'
                        : '概念カード一覧を開く'
                      : conceptsOpen
                        ? 'Hide Concept Vault'
                        : 'Browse & manage all Concept Cards'
                }
                aria-label={
                  locale === 'zh-CN'
                    ? '概念卡'
                    : locale === 'ja'
                      ? '概念カード'
                      : 'Concepts'
                }
                aria-pressed={conceptsOpen}
                className="om-secondary-pill h-[26px] px-2.5 text-[12px] shrink-0"
                style={{
                  backgroundColor: conceptsOpen
                    ? 'var(--ui-surface-active)'
                    : 'var(--ui-pill-bg)',
                  color: conceptsOpen
                    ? 'var(--ui-ink)'
                    : conceptsCount > 0
                      ? 'var(--ui-ink)'
                      : 'var(--ui-ink-muted)',
                }}
              >
                <Article
                  size={14}
                  weight={conceptsOpen || conceptsCount > 0 ? 'duotone' : 'regular'}
                  className="shrink-0"
                  style={{
                    color:
                      conceptsOpen || conceptsCount > 0
                        ? 'var(--ui-ink)'
                        : undefined,
                  }}
                />
                <span className="hidden sm:inline">
                  {locale === 'zh-CN'
                    ? '概念卡'
                    : locale === 'ja'
                      ? '概念'
                      : 'Concepts'}
                </span>
                {conceptsCount > 0 ? (
                  <span className="text-[10.5px] opacity-75 tabular-nums">
                    {conceptsCount}
                  </span>
                ) : null}
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="flex-1 min-w-0 max-w-[840px] mx-auto px-1 md:px-[44px]">
        {/* Compact Header Row */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center flex-wrap gap-1.5 text-[12px] min-w-0">
            {/* Folder Selector Pill OR Concept Space Badge + Return-to-Parent / Dock-to-Drawer */}
            {isSubpageDocument(doc) ? (
              <div className="inline-flex items-center gap-1.5 flex-wrap">
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[12px] font-medium"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--accent-color) 10%, transparent)',
                    borderColor: 'color-mix(in srgb, var(--accent-color) 32%, transparent)',
                    color: 'var(--accent-color)',
                  }}
                >
                  <Article size={13} weight="duotone" className="shrink-0" />
                  <span>
                    {locale === 'zh-CN'
                      ? '概念空间'
                      : locale === 'ja'
                        ? '概念空間'
                        : 'Concept Vault'}
                  </span>
                </span>

                {parentDoc && onJumpToParentDoc ? (
                  <button
                    type="button"
                    onClick={() => onJumpToParentDoc(parentDoc.id)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11.5px] font-medium transition-colors hover:bg-[var(--hover-bg)] cursor-pointer"
                    style={{
                      borderColor: 'var(--subtle-border-color)',
                      color: 'var(--muted-text-color)',
                    }}
                    title={
                      locale === 'zh-CN'
                        ? `返回来源文档：${getConceptDisplayName(parentDoc.title)}`
                        : `Back to ${getConceptDisplayName(parentDoc.title)}`
                    }
                  >
                    <ArrowLeft size={11} weight="bold" />
                    <span className="max-w-[140px] truncate">
                      {getConceptDisplayName(parentDoc.title)}
                    </span>
                  </button>
                ) : null}

                {onDockConceptToDrawer ? (
                  <button
                    type="button"
                    onClick={() => onDockConceptToDrawer(doc.id)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11.5px] font-medium transition-colors hover:bg-[var(--hover-bg)] cursor-pointer"
                    style={{
                      borderColor: 'var(--subtle-border-color)',
                      color: 'var(--accent-color)',
                    }}
                    title={
                      locale === 'zh-CN'
                        ? '停靠到右侧分栏继续编辑，同时回到主文档'
                        : 'Dock into right side drawer & return to main note'
                    }
                  >
                    <SidebarSimple size={12} weight="duotone" />
                    <span>
                      {locale === 'zh-CN'
                        ? '移至右侧分栏'
                        : locale === 'ja'
                          ? 'サイドへ戻す'
                          : 'Dock Side'}
                    </span>
                  </button>
                ) : null}
              </div>
            ) : (
              <Select
                value={doc.folder && doc.folder.trim() ? doc.folder : '__root__'}
                onValueChange={(val) => onMoveFolder(val === '__root__' ? '' : val)}
              >
                <SelectTrigger
                  className="h-auto w-auto min-w-0 max-w-[180px] gap-1.5 rounded-full border-transparent bg-[var(--ui-pill-bg)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--ui-ink-body)] hover:bg-[var(--ui-pill-bg-hover)]"
                  title={labels.moveFolder}
                  aria-label={labels.moveFolder}
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <FolderSimple
                      size={13}
                      weight="duotone"
                      style={{ color: 'var(--ui-ink-muted)' }}
                      className="shrink-0"
                    />
                    <span className="max-w-[140px] truncate">
                      <SelectValue />
                    </span>
                  </span>
                </SelectTrigger>
                <SelectContent className="min-w-[180px]">
                  <SelectItem value="__root__">
                    {locale === 'zh-CN' ? '根目录 (/)' : locale === 'ja' ? 'ルート (/)' : 'Root (/)'}
                  </SelectItem>
                  {folderOptions.map((folder) => (
                    <SelectItem key={folder} value={folder}>
                      {folder}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <span
              className="h-3.5 w-px mx-0.5"
              style={{ backgroundColor: 'var(--subtle-border-color)' }}
              aria-hidden="true"
            />

            {/* Calm Warm-Stone Tag Chips with Tactile Hover */}
            {frontmatter.tags.map((tag) => (
              <span
                key={tag}
                className="om-chip-pill pl-2.5 pr-1.5 py-0.5 text-[11.5px] font-medium"
              >
                <Tag size={10.5} weight="regular" className="opacity-65 shrink-0" />
                <span>{tag}</span>
                <button
                  type="button"
                  onClick={() => removeTag(tag)}
                  className="p-0.5 rounded-full hover:bg-[var(--ui-surface-hover)] cursor-pointer opacity-70 hover:opacity-100"
                  aria-label={labels.removeTag(tag)}
                >
                  <X size={10} weight="bold" />
                </button>
              </span>
            ))}

            {/* Quick + Tag Inline Input */}
            {addingTag ? (
              <div className="relative">
                <input
                  ref={tagInputRef}
                  type="text"
                  autoFocus
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onBlur={() => {
                    setTimeout(() => {
                      if (tagDraft.trim()) commitTag(tagDraft, false);
                      else setAddingTag(false);
                    }, 120);
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      commitTag(tagDraft, false);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setTagDraft('');
                      setAddingTag(false);
                    } else if (
                      e.key === 'Backspace' &&
                      !tagDraft &&
                      frontmatter.tags.length > 0
                    ) {
                      removeTag(frontmatter.tags[frontmatter.tags.length - 1]);
                    }
                  }}
                  placeholder={labels.tagPlaceholder}
                  className="w-28 px-2 py-0.5 rounded-full border outline-none text-[16px] md:text-[11.5px]"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: 'var(--accent-color)',
                    color: 'var(--text-color)',
                  }}
                  aria-label={labels.tag}
                />
                {headerTagSuggestions.length > 0 && (
                  <div
                    className="absolute left-0 top-[calc(100%+4px)] min-w-[150px] py-1 rounded-lg border z-40 shadow-lg"
                    style={{
                      backgroundColor: 'var(--panel-bg-color)',
                      borderColor: 'var(--border-color)',
                    }}
                  >
                    {headerTagSuggestions.map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          commitTag(sug, false);
                        }}
                        className="w-full px-2.5 py-1 text-left text-[12px] flex items-center gap-1.5 hover:bg-[var(--hover-bg)] cursor-pointer"
                        style={{ color: 'var(--text-color)' }}
                      >
                        <Tag size={12} weight="duotone" className="opacity-65" />
                        <span className="truncate">{sug}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAddingTag(true);
                  setTimeout(() => tagInputRef.current?.focus(), 0);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] border border-dashed transition-colors cursor-pointer hover:bg-[var(--hover-bg)]"
                style={{
                  borderColor: 'var(--border-color)',
                  color: 'var(--muted-text-color)',
                }}
              >
                <Plus size={11} weight="bold" />
                <span>{labels.tag}</span>
              </button>
            )}
          </div>

          {/* Right Controls: Pin, Favorite, Properties Popover & Notes Pill */}
          <div className="flex items-center gap-1.5 shrink-0 text-[12px]">
            {onTogglePin ? (
              <button
                type="button"
                onClick={onTogglePin}
                aria-pressed={isPinned}
                title={
                  locale === 'zh-CN'
                    ? isPinned
                      ? '取消置顶'
                      : '置顶文档'
                    : locale === 'ja'
                      ? isPinned
                        ? 'ピン留めを解除'
                        : '上にピン留め'
                      : isPinned
                        ? 'Unpin document'
                        : 'Pin document to top'
                }
                aria-label={locale === 'zh-CN' ? '置顶文档' : 'Pin document'}
                className={`om-icon-btn w-[26px] h-[26px] ${isPinned ? 'is-active' : ''}`}
                style={{
                  color: isPinned ? 'var(--ui-ink)' : 'var(--ui-ink-muted)',
                }}
              >
                <PushPin size={13} weight={isPinned ? 'fill' : 'regular'} />
              </button>
            ) : null}

            {onToggleFavorite ? (
              <button
                type="button"
                onClick={onToggleFavorite}
                aria-pressed={isFavorited}
                title={
                  locale === 'zh-CN'
                    ? isFavorited
                      ? '移出收藏夹'
                      : '加入收藏夹'
                    : locale === 'ja'
                      ? isFavorited
                        ? 'お気に入りから削除'
                        : 'お気に入りに追加'
                      : isFavorited
                        ? 'Remove from Favorites'
                        : 'Add to Favorites'
                }
                aria-label={locale === 'zh-CN' ? '收藏文档' : 'Favorite document'}
                className="om-icon-btn w-[26px] h-[26px]"
                style={{
                  backgroundColor: isFavorited ? 'rgba(245, 158, 11, 0.12)' : undefined,
                  color: isFavorited ? '#d97706' : 'var(--ui-ink-muted)',
                }}
              >
                <Star size={13} weight={isFavorited ? 'fill' : 'regular'} />
              </button>
            ) : null}

            {/* Floating Editorial Properties Popover (Zero layout shift on editor canvas!) */}
            <Popover
              open={expanded}
              onOpenChange={(nextOpen) => {
                setExpanded(nextOpen);
                if (!nextOpen) {
                  setAddingCustomProp(false);
                  setAddingFormTag(false);
                }
              }}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-expanded={expanded}
                  className="om-secondary-pill h-[26px] px-2.5 text-[12px]"
                  style={{
                    backgroundColor: expanded ? 'var(--ui-surface-active)' : 'var(--ui-pill-bg)',
                    color: expanded ? 'var(--ui-ink)' : 'var(--ui-ink-muted)',
                  }}
                >
                  <SlidersHorizontal size={13} weight={expanded ? 'bold' : 'regular'} />
                  <span className="font-medium">{labels.properties}</span>
                  {shortDate && (
                    <span className="hidden sm:inline text-[11px] opacity-65 tabular-nums">
                      · {shortDate}
                    </span>
                  )}
                  {expanded ? (
                    <CaretUp size={10} weight="bold" className="opacity-70" />
                  ) : (
                    <CaretDown size={10} weight="bold" className="opacity-70" />
                  )}
                </button>
              </PopoverTrigger>

              <PopoverContent
                align="end"
                sideOffset={8}
                className="w-[396px] max-w-[calc(100vw-24px)] p-0 overflow-hidden select-text"
                style={{
                  borderRadius: '16px',
                  backgroundColor: 'var(--ui-surface-elevated)',
                  border: '1px solid var(--ui-border)',
                  boxShadow: '0 20px 48px -12px rgba(17, 17, 17, 0.2)',
                }}
              >
                {/* Popover Header */}
                <div
                  className="flex items-center justify-between gap-2 px-4 py-2.5 border-b"
                  style={{
                    borderColor: 'var(--ui-border-subtle)',
                    backgroundColor: 'var(--ui-surface-subtle)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <SlidersHorizontal size={13} weight="duotone" style={{ color: 'var(--ui-ink)' }} />
                    <span
                      className="text-[12.5px] font-semibold tracking-[-0.01em]"
                      style={{ color: 'var(--ui-ink)' }}
                    >
                      {locale === 'zh-CN' ? '文档属性' : locale === 'ja' ? 'ドキュメント属性' : 'Document Properties'}
                    </span>
                    <span
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded-full"
                      style={{
                        backgroundColor: 'var(--ui-chip-bg)',
                        color: 'var(--ui-ink-muted)',
                      }}
                    >
                      YAML
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="om-icon-btn w-6 h-6"
                    aria-label="Close properties"
                  >
                    <X size={12} weight="bold" />
                  </button>
                </div>

                {/* Borderless Notion / Linear-style Property Rows */}
                <div className="px-3 py-2.5 max-h-[min(70vh,460px)] overflow-y-auto space-y-0.5 text-[12.5px]">
                  {/* Title */}
                  <div className="grid grid-cols-[88px_1fr] gap-2 items-center min-h-[32px]">
                    <label
                      htmlFor={`${fieldIdPrefix}-title`}
                      className="flex items-center gap-1.5 px-1.5 text-[12px]"
                      style={{ color: 'var(--ui-ink-muted)' }}
                    >
                      <FileText size={13} weight="regular" className="shrink-0 opacity-75" />
                      <span className="truncate">{labels.title}</span>
                    </label>
                    <input
                      id={`${fieldIdPrefix}-title`}
                      type="text"
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      onBlur={() => commitTitle(titleDraft)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                      placeholder={labels.titlePlaceholder}
                      className="w-full px-2 py-1 rounded-lg bg-transparent hover:bg-[var(--ui-surface-subtle)] focus:bg-[var(--ui-surface-subtle)] focus:outline-none focus:ring-1 focus:ring-[var(--ui-border-strong)] text-[12.5px] font-medium transition-colors"
                      style={{ color: 'var(--ui-ink)' }}
                    />
                  </div>

                  {/* Created Date */}
                  <div className="group grid grid-cols-[88px_1fr] gap-2 items-center min-h-[32px]">
                    <label
                      htmlFor={`${fieldIdPrefix}-created`}
                      className="flex items-center gap-1.5 px-1.5 text-[12px]"
                      style={{ color: 'var(--ui-ink-muted)' }}
                    >
                      <CalendarBlank size={13} weight="regular" className="shrink-0 opacity-75" />
                      <span className="truncate">{labels.created}</span>
                    </label>
                    <div className="relative flex items-center">
                      <input
                        id={`${fieldIdPrefix}-created`}
                        type="text"
                        value={dateDraft}
                        onChange={(e) => setDateDraft(e.target.value)}
                        onBlur={() => emitFrontmatter({ date: dateDraft.trim() })}
                        onKeyDown={(e) => {
                          if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                          if (e.key === 'Enter') e.currentTarget.blur();
                        }}
                        placeholder="YYYY-MM-DD HH:mm:ss"
                        className="w-full pl-2 pr-7 py-1 rounded-lg bg-transparent hover:bg-[var(--ui-surface-subtle)] focus:bg-[var(--ui-surface-subtle)] focus:outline-none focus:ring-1 focus:ring-[var(--ui-border-strong)] text-[12px] font-mono tabular-nums transition-colors"
                        style={{ color: 'var(--ui-ink-body)' }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const nowStr = formatYamlDate();
                          setDateDraft(nowStr);
                          emitFrontmatter({ date: nowStr });
                        }}
                        title={labels.now}
                        aria-label={labels.now}
                        className="om-icon-btn absolute right-1 w-5 h-5 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                      >
                        <Clock size={12} weight="regular" />
                      </button>
                    </div>
                  </div>

                  {/* Updated Date */}
                  <div className="group grid grid-cols-[88px_1fr] gap-2 items-center min-h-[32px]">
                    <label
                      htmlFor={`${fieldIdPrefix}-updated`}
                      className="flex items-center gap-1.5 px-1.5 text-[12px]"
                      style={{ color: 'var(--ui-ink-muted)' }}
                    >
                      <Clock size={13} weight="regular" className="shrink-0 opacity-75" />
                      <span className="truncate">{labels.updated}</span>
                    </label>
                    <div className="relative flex items-center">
                      <input
                        id={`${fieldIdPrefix}-updated`}
                        type="text"
                        value={updatedDraft}
                        onChange={(e) => setUpdatedDraft(e.target.value)}
                        onBlur={() => emitFrontmatter({ updated: updatedDraft.trim() })}
                        onKeyDown={(e) => {
                          if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                          if (e.key === 'Enter') e.currentTarget.blur();
                        }}
                        placeholder="YYYY-MM-DD HH:mm:ss"
                        className="w-full pl-2 pr-7 py-1 rounded-lg bg-transparent hover:bg-[var(--ui-surface-subtle)] focus:bg-[var(--ui-surface-subtle)] focus:outline-none focus:ring-1 focus:ring-[var(--ui-border-strong)] text-[12px] font-mono tabular-nums transition-colors"
                        style={{ color: 'var(--ui-ink-body)' }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const nowStr = formatYamlDate();
                          setUpdatedDraft(nowStr);
                          emitFrontmatter({ updated: nowStr });
                        }}
                        title={labels.now}
                        aria-label={labels.now}
                        className="om-icon-btn absolute right-1 w-5 h-5 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                      >
                        <Clock size={12} weight="regular" />
                      </button>
                    </div>
                  </div>

                  {/* Tags */}
                  <div className="grid grid-cols-[88px_1fr] gap-2 items-start py-1">
                    <label
                      htmlFor={`${fieldIdPrefix}-tags`}
                      className="flex items-center gap-1.5 px-1.5 pt-1 text-[12px]"
                      style={{ color: 'var(--ui-ink-muted)' }}
                    >
                      <Tag size={13} weight="regular" className="shrink-0 opacity-75" />
                      <span className="truncate">{labels.tags}</span>
                    </label>
                    <div className="flex items-center flex-wrap gap-1 px-1.5 py-0.5 min-h-[28px] rounded-lg hover:bg-[var(--ui-surface-subtle)] transition-colors">
                      {frontmatter.tags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full text-[11px] font-medium"
                          style={{
                            backgroundColor: 'var(--ui-chip-bg)',
                            color: 'var(--ui-ink)',
                          }}
                        >
                          <span>{tag}</span>
                          <button
                            type="button"
                            onClick={() => removeTag(tag)}
                            className="p-0.5 rounded-full hover:bg-black/10 cursor-pointer"
                            aria-label={labels.removeTag(tag)}
                          >
                            <X size={9} weight="bold" />
                          </button>
                        </span>
                      ))}
                      {addingFormTag ? (
                        <div className="relative">
                          <input
                            id={`${fieldIdPrefix}-tags`}
                            ref={formTagInputRef}
                            type="text"
                            autoFocus
                            value={formTagDraft}
                            onChange={(e) => setFormTagDraft(e.target.value)}
                            onBlur={() => {
                              setTimeout(() => {
                                if (formTagDraft.trim()) commitTag(formTagDraft, true);
                                else setAddingFormTag(false);
                              }, 120);
                            }}
                            onKeyDown={(e) => {
                              if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                              if (e.key === 'Enter' || e.key === ',') {
                                e.preventDefault();
                                commitTag(formTagDraft, true);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setFormTagDraft('');
                                setAddingFormTag(false);
                              }
                            }}
                            placeholder={labels.tagPlaceholder}
                            aria-label={labels.tags}
                            className="w-24 px-2 py-0.5 rounded-full text-[11px] outline-none"
                            style={{
                              backgroundColor: 'var(--ui-surface-active)',
                              color: 'var(--ui-ink)',
                            }}
                          />
                          {formTagSuggestions.length > 0 && (
                            <div
                              className="absolute left-0 top-[calc(100%+4px)] min-w-[140px] py-1 rounded-xl border z-50 shadow-lg"
                              style={{
                                backgroundColor: 'var(--ui-surface-elevated)',
                                borderColor: 'var(--ui-border)',
                              }}
                            >
                              {formTagSuggestions.map((sug) => (
                                <button
                                  key={sug}
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    commitTag(sug, true);
                                  }}
                                  className="w-full px-2.5 py-1 text-left text-[12px] flex items-center gap-1.5 hover:bg-[var(--ui-surface-hover)] cursor-pointer"
                                  style={{ color: 'var(--ui-ink-body)' }}
                                >
                                  <Tag size={11} weight="duotone" className="opacity-65" />
                                  <span className="truncate">{sug}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <button
                          id={`${fieldIdPrefix}-tags`}
                          type="button"
                          onClick={() => {
                            setAddingFormTag(true);
                            setTimeout(() => formTagInputRef.current?.focus(), 0);
                          }}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] transition-colors cursor-pointer hover:bg-[var(--ui-surface-hover)]"
                          style={{ color: 'var(--ui-ink-muted)' }}
                        >
                          <Plus size={10} weight="bold" />
                          <span>{labels.tag}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Author */}
                  <div className="grid grid-cols-[88px_1fr] gap-2 items-center min-h-[32px]">
                    <label
                      htmlFor={`${fieldIdPrefix}-author`}
                      className="flex items-center gap-1.5 px-1.5 text-[12px]"
                      style={{ color: 'var(--ui-ink-muted)' }}
                    >
                      <User size={13} weight="regular" className="shrink-0 opacity-75" />
                      <span className="truncate">{labels.author}</span>
                    </label>
                    <input
                      id={`${fieldIdPrefix}-author`}
                      type="text"
                      value={authorDraft}
                      onChange={(e) => setAuthorDraft(e.target.value)}
                      onBlur={() =>
                        emitFrontmatter({
                          author: authorDraft.trim() || undefined,
                        })
                      }
                      onKeyDown={(e) => {
                        if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                      placeholder={authorDefault || labels.authorPlaceholder}
                      className="w-full px-2 py-1 rounded-lg bg-transparent hover:bg-[var(--ui-surface-subtle)] focus:bg-[var(--ui-surface-subtle)] focus:outline-none focus:ring-1 focus:ring-[var(--ui-border-strong)] text-[12.5px] transition-colors"
                      style={{ color: 'var(--ui-ink-body)' }}
                    />
                  </div>

                  {/* Description */}
                  <div className="grid grid-cols-[88px_1fr] gap-2 items-center min-h-[32px]">
                    <label
                      htmlFor={`${fieldIdPrefix}-description`}
                      className="flex items-center gap-1.5 px-1.5 text-[12px]"
                      style={{ color: 'var(--ui-ink-muted)' }}
                    >
                      <TextAlignLeft size={13} weight="regular" className="shrink-0 opacity-75" />
                      <span className="truncate">{labels.description}</span>
                    </label>
                    <input
                      id={`${fieldIdPrefix}-description`}
                      type="text"
                      value={descDraft}
                      onChange={(e) => setDescDraft(e.target.value)}
                      onBlur={() =>
                        emitFrontmatter({
                          description: descDraft.trim() || undefined,
                        })
                      }
                      onKeyDown={(e) => {
                        if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                      placeholder={labels.descPlaceholder}
                      className="w-full px-2 py-1 rounded-lg bg-transparent hover:bg-[var(--ui-surface-subtle)] focus:bg-[var(--ui-surface-subtle)] focus:outline-none focus:ring-1 focus:ring-[var(--ui-border-strong)] text-[12.5px] transition-colors"
                      style={{ color: 'var(--ui-ink-body)' }}
                    />
                  </div>

                  {/* Draft Toggle Switch */}
                  <div className="grid grid-cols-[88px_1fr] gap-2 items-center min-h-[32px]">
                    <label
                      htmlFor={`${fieldIdPrefix}-draft`}
                      className="flex items-center gap-1.5 px-1.5 text-[12px]"
                      style={{ color: 'var(--ui-ink-muted)' }}
                    >
                      <EyeSlash size={13} weight="regular" className="shrink-0 opacity-75" />
                      <span className="truncate">{labels.draft}</span>
                    </label>
                    <div className="flex items-center gap-2 px-2">
                      <Switch
                        id={`${fieldIdPrefix}-draft`}
                        checked={Boolean(frontmatter.draft)}
                        onCheckedChange={(checked) => emitFrontmatter({ draft: checked })}
                        aria-label={labels.draft}
                      />
                      <span
                        className="text-[11.5px] font-medium"
                        style={{
                          color: frontmatter.draft ? 'var(--ui-ink)' : 'var(--ui-ink-muted)',
                        }}
                      >
                        {frontmatter.draft ? labels.draftOn : labels.draftOff}
                      </span>
                    </div>
                  </div>

                  {/* Existing Custom YAML Properties */}
                  {customEntries.length > 0 && (
                    <div
                      className="pt-1.5 mt-1.5 border-t space-y-0.5"
                      style={{ borderColor: 'var(--ui-border-subtle)' }}
                    >
                      {customEntries.map(([key, val]) => (
                        <div
                          key={key}
                          className="group grid grid-cols-[88px_1fr_auto] gap-1.5 items-center min-h-[30px]"
                        >
                          <span
                            className="px-1.5 text-[11.5px] font-mono truncate"
                            style={{ color: 'var(--ui-ink-muted)' }}
                            title={key}
                          >
                            {key}
                          </span>
                          <input
                            type="text"
                            value={val}
                            aria-label={key}
                            onChange={(e) => {
                              const nextCustom = {
                                ...customDrafts,
                                [key]: e.target.value,
                              };
                              setCustomDrafts(nextCustom);
                            }}
                            onBlur={() => emitFrontmatter({ custom: customDrafts })}
                            onKeyDown={(e) => {
                              if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                              if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            className="w-full px-2 py-1 rounded-lg bg-transparent hover:bg-[var(--ui-surface-subtle)] focus:bg-[var(--ui-surface-subtle)] focus:outline-none focus:ring-1 focus:ring-[var(--ui-border-strong)] text-[12px] transition-colors"
                            style={{ color: 'var(--ui-ink-body)' }}
                          />
                          <button
                            type="button"
                            onClick={() => handleRemoveCustomProp(key)}
                            title={labels.removeProp}
                            aria-label={`${labels.removeProp} ${key}`}
                            className="om-icon-btn w-6 h-6 opacity-0 group-hover:opacity-100 focus:opacity-100"
                          >
                            <Trash size={12} weight="regular" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Collapsible + Add Custom Property Trigger */}
                  <div
                    className="pt-2 mt-1.5 border-t"
                    style={{ borderColor: 'var(--ui-border-subtle)' }}
                  >
                    {addingCustomProp ? (
                      <div className="flex items-center gap-1.5 px-1">
                        <input
                          type="text"
                          autoFocus
                          value={newPropKey}
                          aria-label={labels.propKey}
                          onChange={(e) => setNewPropKey(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddCustomProp();
                            } else if (e.key === 'Escape') {
                              setAddingCustomProp(false);
                            }
                          }}
                          placeholder="slug / cover"
                          className="w-[108px] px-2 py-1 rounded-lg text-[11.5px] font-mono outline-none"
                          style={{
                            backgroundColor: 'var(--ui-surface-subtle)',
                            color: 'var(--ui-ink)',
                          }}
                        />
                        <input
                          type="text"
                          value={newPropValue}
                          aria-label={labels.propValue}
                          onChange={(e) => setNewPropValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddCustomProp();
                            } else if (e.key === 'Escape') {
                              setAddingCustomProp(false);
                            }
                          }}
                          placeholder={labels.propValue}
                          className="flex-1 min-w-0 px-2 py-1 rounded-lg text-[12px] outline-none"
                          style={{
                            backgroundColor: 'var(--ui-surface-subtle)',
                            color: 'var(--ui-ink)',
                          }}
                        />
                        <button
                          type="button"
                          onClick={handleAddCustomProp}
                          disabled={!newPropKey.trim()}
                          className="om-cta-pill h-[26px] px-2.5 text-[11px] shrink-0"
                        >
                          {labels.addProp}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setAddingCustomProp(true)}
                        className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer hover:bg-[var(--ui-surface-subtle)]"
                        style={{ color: 'var(--ui-ink-muted)' }}
                      >
                        <Plus size={12} weight="bold" />
                        <span>{labels.addProp}</span>
                      </button>
                    )}
                  </div>
                </div>
              </PopoverContent>
            </Popover>

            <button
              type="button"
              onClick={onToggleNotes}
              aria-pressed={notesOpen}
              className="om-secondary-pill h-[26px] px-2.5 text-[12px]"
              style={{
                backgroundColor: notesOpen ? 'var(--ui-surface-active)' : 'var(--ui-pill-bg)',
                color: notesOpen ? 'var(--ui-ink)' : 'var(--ui-ink-muted)',
              }}
            >
              <ChatText
                size={13}
                weight={notesOpen || notesCount > 0 ? 'duotone' : 'regular'}
              />
              <span className="font-medium">{labels.notes}</span>
              {notesCount > 0 && (
                <span
                  className="px-1.5 rounded-full text-[10.5px] font-semibold tabular-nums leading-[16px]"
                  style={{
                    backgroundColor: 'var(--ui-cta-bg)',
                    color: 'var(--ui-cta-fg)',
                  }}
                >
                  {notesCount}
                </span>
              )}
            </button>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
};
