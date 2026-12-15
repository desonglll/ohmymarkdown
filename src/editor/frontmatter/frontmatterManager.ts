export interface FrontmatterData {
  title: string;
  date: string; // e.g. '2026-12-15 17:55:00'
  updated: string; // e.g. '2026-12-15 17:55:00'
  tags: string[];
  description?: string;
  author?: string;
  categories?: string[];
  draft?: boolean;
  custom: Record<string, string>; // preserves any extra YAML keys (slug, cover, layout, etc.)
}

export interface ExtractedFrontmatter {
  hasFrontmatter: boolean;
  rawBlock: string;
  body: string;
  data: Partial<FrontmatterData>;
}

const YAML_LITERAL_RE = /^(?:true|false|null|~|yes|no|on|off)$/i;
const YAML_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const YAML_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/;
const YAML_LEADING_SPECIAL_RE = /^[-?:,\[\]{}#&*!|>'"%@`]/;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Formats a timestamp in local `YYYY-MM-DD HH:mm:ss` format, compatible with
 * Hexo, Hugo, Astro, VitePress, Obsidian, and Jekyll front matter.
 */
export function formatYamlDate(ts?: number): string {
  const d = new Date(ts ?? Date.now());
  if (Number.isNaN(d.getTime())) {
    return formatYamlDate(Date.now());
  }
  const year = d.getFullYear();
  const month = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  const hours = pad2(d.getHours());
  const minutes = pad2(d.getMinutes());
  const seconds = pad2(d.getSeconds());
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

/**
 * Unquotes a single YAML scalar token (double-quoted, single-quoted, or plain).
 */
function parseYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const inner = trimmed.slice(1, -1);
    return inner.replace(/\\(["\\ntr])/g, (_, esc: string) => {
      switch (esc) {
        case '"':
          return '"';
        case '\\':
          return '\\';
        case 'n':
          return '\n';
        case 't':
          return '\t';
        case 'r':
          return '\r';
        default:
          return esc;
      }
    });
  }

  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }

  // Strip trailing inline YAML comment (` # ...`) on unquoted plain scalars
  return trimmed.replace(/\s+#.*$/, '').trim();
}

/**
 * Parses an inline YAML flow array such as `[a, "b, c", 'd']` into string items.
 */
function parseInlineYamlArray(raw: string): string[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return null;
  }

  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];

  const items: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (quote === '"' && ch === '\\') {
      current += ch;
      escaped = true;
      continue;
    }
    if (quote === "'" && ch === "'" && inner[i + 1] === "'") {
      current += "''";
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (quote === null) {
        quote = ch;
      } else if (quote === ch) {
        quote = null;
      }
      current += ch;
      continue;
    }
    if (ch === ',' && quote === null) {
      const val = parseYamlScalar(current);
      if (val) items.push(val);
      current = '';
      continue;
    }
    current += ch;
  }

  const last = parseYamlScalar(current);
  if (last) items.push(last);

  return items;
}

/**
 * Serializes a string scalar with YAML double-quoting whenever it contains
 * `:`, `#`, quotes, control characters, leading/trailing spaces, special YAML
 * leading indicators, or looks like a YAML boolean/null/number literal.
 */
function formatYamlScalar(value: string): string {
  if (value === '') return '""';

  const needsQuoting =
    /^\s|\s$/.test(value) ||
    /[:#"'\n\r\t\\]/.test(value) ||
    YAML_LEADING_SPECIAL_RE.test(value) ||
    YAML_LITERAL_RE.test(value) ||
    YAML_NUMBER_RE.test(value);

  if (!needsQuoting) {
    return value;
  }

  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');

  return `"${escaped}"`;
}

function formatYamlDateScalar(value: string): string {
  const trimmed = value.trim();
  if (YAML_DATE_RE.test(trimmed)) {
    return trimmed;
  }
  return formatYamlScalar(value);
}

function deduplicateStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

interface RawFrontmatterBounds {
  rawBlock: string;
  innerYaml: string;
  bodyStart: number;
  lineEnding: '\r\n' | '\n';
}

function locateFrontmatterBlock(markdown: string): RawFrontmatterBounds | null {
  if (!markdown.startsWith('---')) return null;

  const firstNewline = markdown.indexOf('\n');
  if (firstNewline === -1) return null;

  const firstLineRaw = markdown.slice(0, firstNewline);
  const lineEnding: '\r\n' | '\n' = firstLineRaw.endsWith('\r') ? '\r\n' : '\n';
  const firstLine = firstLineRaw.replace(/\r$/, '');
  if (!/^---[ \t]*$/.test(firstLine)) return null;

  let pos = firstNewline + 1;
  while (pos <= markdown.length) {
    const nextNl = markdown.indexOf('\n', pos);
    const lineEnd = nextNl === -1 ? markdown.length : nextNl;
    const lineRaw = markdown.slice(pos, lineEnd).replace(/\r$/, '');

    if (/^(?:---|\.\.\.)[ \t]*$/.test(lineRaw)) {
      const rawBlock = markdown.slice(0, lineEnd);
      const innerYaml = markdown.slice(firstNewline + 1, pos);
      const bodyStart = nextNl === -1 ? markdown.length : nextNl + 1;
      return { rawBlock, innerYaml, bodyStart, lineEnding };
    }

    if (nextNl === -1) break;
    pos = nextNl + 1;
  }

  return null;
}

/**
 * Extracts and parses leading YAML front matter from a Markdown document.
 * Handles inline arrays (`tags: [a, b]`), block lists (`tags:\n  - a`),
 * quoted strings, booleans (`draft: true`), and arbitrary custom keys.
 */
export function extractFrontmatter(markdown: string): ExtractedFrontmatter {
  const bounds = locateFrontmatterBlock(markdown);
  if (!bounds) {
    return {
      hasFrontmatter: false,
      rawBlock: '',
      body: markdown,
      data: {},
    };
  }

  const body = markdown.slice(bounds.bodyStart).replace(/^(?:\r?\n)+/, '');
  const lines = bounds.innerYaml.split(/\r?\n/);

  const data: Partial<FrontmatterData> = {};
  const custom: Record<string, string> = {};

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      i++;
      continue;
    }

    const kvMatch = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (!kvMatch) {
      i++;
      continue;
    }

    const key = kvMatch[1];
    const rawVal = kvMatch[2].trim();

    // Collect subsequent indented block list items when value is empty
    let blockList: string[] | null = null;
    if (rawVal === '') {
      const collected: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const subLine = lines[j];
        if (!subLine.trim() || subLine.trim().startsWith('#')) {
          j++;
          continue;
        }
        const listMatch = /^[ \t]+-\s*(.*)$/.exec(subLine);
        if (!listMatch) break;
        const item = parseYamlScalar(listMatch[1]);
        if (item) collected.push(item);
        j++;
      }
      if (collected.length > 0) {
        blockList = collected;
        i = j;
      } else {
        i++;
      }
    } else {
      i++;
    }

    const inlineArray = blockList === null ? parseInlineYamlArray(rawVal) : null;

    switch (key) {
      case 'title':
        data.title = parseYamlScalar(rawVal);
        break;
      case 'date':
        data.date = parseYamlScalar(rawVal);
        break;
      case 'updated':
        data.updated = parseYamlScalar(rawVal);
        break;
      case 'author':
        data.author = parseYamlScalar(rawVal);
        break;
      case 'description':
        data.description = parseYamlScalar(rawVal);
        break;
      case 'draft': {
        const lower = parseYamlScalar(rawVal).toLowerCase();
        if (lower === 'true') data.draft = true;
        else if (lower === 'false') data.draft = false;
        break;
      }
      case 'tags': {
        if (blockList !== null) {
          data.tags = deduplicateStrings(blockList);
        } else if (inlineArray !== null) {
          data.tags = deduplicateStrings(inlineArray);
        } else {
          const single = parseYamlScalar(rawVal);
          data.tags = single ? [single] : [];
        }
        break;
      }
      case 'categories': {
        if (blockList !== null) {
          data.categories = deduplicateStrings(blockList);
        } else if (inlineArray !== null) {
          data.categories = deduplicateStrings(inlineArray);
        } else {
          const single = parseYamlScalar(rawVal);
          data.categories = single ? [single] : [];
        }
        break;
      }
      default: {
        if (blockList !== null) {
          custom[key] = blockList.join(', ');
        } else if (inlineArray !== null) {
          custom[key] = inlineArray.join(', ');
        } else {
          custom[key] = parseYamlScalar(rawVal);
        }
        break;
      }
    }
  }

  data.custom = custom;

  return {
    hasFrontmatter: true,
    rawBlock: bounds.rawBlock,
    body,
    data,
  };
}

const RESERVED_KEYS = new Set([
  'title',
  'date',
  'updated',
  'tags',
  'categories',
  'author',
  'description',
  'draft',
]);

/**
 * Serializes `FrontmatterData` into canonical YAML wrapped in `--- ... ---`.
 */
export function serializeFrontmatter(data: FrontmatterData): string {
  const lines: string[] = ['---'];

  lines.push(`title: ${formatYamlScalar(data.title ?? '')}`);
  lines.push(`date: ${formatYamlDateScalar(data.date || formatYamlDate())}`);
  lines.push(
    `updated: ${formatYamlDateScalar(data.updated || data.date || formatYamlDate())}`
  );

  const tags = deduplicateStrings(data.tags ?? []);
  if (tags.length > 0) {
    lines.push('tags:');
    for (const tag of tags) {
      lines.push(`  - ${formatYamlScalar(tag)}`);
    }
  } else {
    lines.push('tags: []');
  }

  const categories = deduplicateStrings(data.categories ?? []);
  if (categories.length > 0) {
    lines.push('categories:');
    for (const cat of categories) {
      lines.push(`  - ${formatYamlScalar(cat)}`);
    }
  }

  if (data.author !== undefined && data.author.trim() !== '') {
    lines.push(`author: ${formatYamlScalar(data.author)}`);
  }

  if (data.description !== undefined && data.description.trim() !== '') {
    lines.push(`description: ${formatYamlScalar(data.description)}`);
  }

  if (typeof data.draft === 'boolean') {
    lines.push(`draft: ${data.draft ? 'true' : 'false'}`);
  }

  if (data.custom) {
    for (const [rawKey, rawVal] of Object.entries(data.custom)) {
      const key = rawKey.trim();
      if (!key || RESERVED_KEYS.has(key)) continue;
      lines.push(`${key}: ${formatYamlScalar(rawVal ?? '')}`);
    }
  }

  lines.push('---');
  return lines.join('\n');
}

/**
 * Replaces an existing front matter block or prepends a new one cleanly before
 * the document body without duplicating blank lines.
 */
export function upsertFrontmatter(
  markdown: string,
  data: FrontmatterData
): string {
  const extracted = extractFrontmatter(markdown);
  const serialized = serializeFrontmatter(data);
  const cleanBody = extracted.hasFrontmatter
    ? extracted.body
    : markdown.replace(/^(?:\r?\n)+/, '');

  if (cleanBody.length === 0) {
    return `${serialized}\n\n`;
  }

  return `${serialized}\n\n${cleanBody}`;
}

export interface EnsureFrontmatterDefaults {
  title: string;
  createdAt?: number;
  updatedAt?: number;
  tags?: string[];
  author?: string;
}

/**
 * Ensures the document has standard YAML front matter, automatically filling
 * missing `title`, `date`, `updated`, optional `author`, and merging `tags`.
 */
export function ensureStandardFrontmatter(
  markdown: string,
  defaults: EnsureFrontmatterDefaults
): { markdown: string; data: FrontmatterData; changed: boolean } {
  const extracted = extractFrontmatter(markdown);
  const existing = extracted.data;

  const existingTags = existing.tags ?? [];
  const mergedTags = deduplicateStrings([
    ...existingTags,
    ...(defaults.tags ?? []),
  ]);

  const title =
    existing.title && existing.title.trim() !== ''
      ? existing.title
      : defaults.title || 'Untitled';
  const date =
    existing.date && existing.date.trim() !== ''
      ? existing.date
      : formatYamlDate(defaults.createdAt);
  const updated =
    existing.updated && existing.updated.trim() !== ''
      ? existing.updated
      : formatYamlDate(defaults.updatedAt ?? defaults.createdAt);
  const author =
    existing.author && existing.author.trim() !== ''
      ? existing.author
      : defaults.author && defaults.author.trim() !== ''
        ? defaults.author.trim()
        : undefined;

  const data: FrontmatterData = {
    title,
    date,
    updated,
    tags: mergedTags,
    ...(existing.description !== undefined
      ? { description: existing.description }
      : {}),
    ...(author !== undefined ? { author } : {}),
    ...(existing.categories !== undefined
      ? { categories: existing.categories }
      : {}),
    ...(existing.draft !== undefined ? { draft: existing.draft } : {}),
    custom: { ...(existing.custom ?? {}) },
  };

  const missingCoreField =
    !extracted.hasFrontmatter ||
    !existing.title ||
    !existing.date ||
    !existing.updated ||
    existing.tags === undefined ||
    mergedTags.length !== existingTags.length ||
    (!existing.author && Boolean(author));

  if (!missingCoreField) {
    return { markdown, data, changed: false };
  }

  const nextMarkdown = upsertFrontmatter(markdown, data);
  return {
    markdown: nextMarkdown,
    data,
    changed: nextMarkdown !== markdown,
  };
}

/**
 * Fast, non-intrusive helper that updates ONLY the `updated:` line inside an
 * existing YAML front matter block. Returns `markdown` unchanged if no front matter exists.
 */
export function syncFrontmatterUpdatedTime(
  markdown: string,
  updatedAt?: number
): string {
  const bounds = locateFrontmatterBlock(markdown);
  if (!bounds) return markdown;

  const nextUpdated = formatYamlDate(updatedAt);
  const nl = bounds.lineEnding;
  const rawLines = bounds.rawBlock.split(/\r?\n/);

  // rawLines[0] is opening `---`, rawLines[rawLines.length - 1] is closing `---`
  let updatedIdx = -1;
  let dateIdx = -1;
  for (let i = 1; i < rawLines.length - 1; i++) {
    if (/^updated\s*:/.test(rawLines[i])) {
      updatedIdx = i;
      break;
    }
    if (dateIdx === -1 && /^date\s*:/.test(rawLines[i])) {
      dateIdx = i;
    }
  }

  const newLine = `updated: ${nextUpdated}`;
  if (updatedIdx !== -1) {
    if (rawLines[updatedIdx] === newLine) return markdown;
    rawLines[updatedIdx] = newLine;
  } else {
    const insertAt = dateIdx !== -1 ? dateIdx + 1 : rawLines.length - 1;
    rawLines.splice(insertAt, 0, newLine);
  }

  const nextBlock = rawLines.join(nl);
  return nextBlock + markdown.slice(bounds.rawBlock.length);
}
