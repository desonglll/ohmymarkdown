/**
 * Canonical language registry for OhMyMarkdown's VS Code Code Cell.
 * Bridges Markdown fence identifiers, VS Code Monaco language IDs,
 * and future language runner capabilities.
 */

export interface CodeLanguageSpec {
  /** Preferred Markdown fence identifier (e.g. `python`, `shell`, `typescript`) */
  id: string;
  /** Human-readable display name shown in the cell header */
  label: string;
  /** Exact Monaco Editor language ID */
  monacoLang: string;
  /** Standard file extension (used by future runners & download/export extensions) */
  extension: string;
  /** Common fence aliases mapped to this language */
  aliases: readonly string[];
}

export const CODE_LANGUAGES: readonly CodeLanguageSpec[] = [
  {
    id: 'plaintext',
    label: 'Plain Text',
    monacoLang: 'plaintext',
    extension: 'txt',
    aliases: ['text', 'txt', 'plain', ''],
  },
  {
    id: 'shell',
    label: 'Shell',
    monacoLang: 'shell',
    extension: 'sh',
    aliases: ['sh', 'bash', 'zsh', 'shellscript', 'console', 'terminal'],
  },
  {
    id: 'python',
    label: 'Python',
    monacoLang: 'python',
    extension: 'py',
    aliases: ['py', 'python3', 'py3'],
  },
  {
    id: 'typescript',
    label: 'TypeScript',
    monacoLang: 'typescript',
    extension: 'ts',
    aliases: ['ts', 'mts', 'cts', 'tsx', 'typescriptreact'],
  },
  {
    id: 'javascript',
    label: 'JavaScript',
    monacoLang: 'javascript',
    extension: 'js',
    aliases: ['js', 'mjs', 'cjs', 'jsx', 'javascriptreact'],
  },
  {
    id: 'json',
    label: 'JSON',
    monacoLang: 'json',
    extension: 'json',
    aliases: ['jsonc', 'json5'],
  },
  {
    id: 'yaml',
    label: 'YAML',
    monacoLang: 'yaml',
    extension: 'yaml',
    aliases: ['yml'],
  },
  {
    id: 'toml',
    label: 'TOML / INI',
    monacoLang: 'ini',
    extension: 'toml',
    aliases: ['ini', 'conf', 'cfg', 'env'],
  },
  {
    id: 'sql',
    label: 'SQL',
    monacoLang: 'sql',
    extension: 'sql',
    aliases: ['mysql', 'postgres', 'postgresql', 'sqlite', 'plsql'],
  },
  {
    id: 'html',
    label: 'HTML',
    monacoLang: 'html',
    extension: 'html',
    aliases: ['htm', 'svg'],
  },
  {
    id: 'xml',
    label: 'XML',
    monacoLang: 'xml',
    extension: 'xml',
    aliases: [],
  },
  {
    id: 'css',
    label: 'CSS',
    monacoLang: 'css',
    extension: 'css',
    aliases: [],
  },
  {
    id: 'scss',
    label: 'SCSS',
    monacoLang: 'scss',
    extension: 'scss',
    aliases: ['sass', 'less'],
  },
  {
    id: 'go',
    label: 'Go',
    monacoLang: 'go',
    extension: 'go',
    aliases: ['golang'],
  },
  {
    id: 'rust',
    label: 'Rust',
    monacoLang: 'rust',
    extension: 'rs',
    aliases: ['rs'],
  },
  {
    id: 'c',
    label: 'C',
    monacoLang: 'c',
    extension: 'c',
    aliases: ['h'],
  },
  {
    id: 'cpp',
    label: 'C++',
    monacoLang: 'cpp',
    extension: 'cpp',
    aliases: ['c++', 'cc', 'cxx', 'hpp', 'cuda', 'cu'],
  },
  {
    id: 'java',
    label: 'Java',
    monacoLang: 'java',
    extension: 'java',
    aliases: [],
  },
  {
    id: 'kotlin',
    label: 'Kotlin',
    monacoLang: 'kotlin',
    extension: 'kt',
    aliases: ['kt', 'kts'],
  },
  {
    id: 'swift',
    label: 'Swift',
    monacoLang: 'swift',
    extension: 'swift',
    aliases: [],
  },
  {
    id: 'csharp',
    label: 'C#',
    monacoLang: 'csharp',
    extension: 'cs',
    aliases: ['cs', 'c#', 'dotnet'],
  },
  {
    id: 'php',
    label: 'PHP',
    monacoLang: 'php',
    extension: 'php',
    aliases: [],
  },
  {
    id: 'ruby',
    label: 'Ruby',
    monacoLang: 'ruby',
    extension: 'rb',
    aliases: ['rb'],
  },
  {
    id: 'lua',
    label: 'Lua',
    monacoLang: 'lua',
    extension: 'lua',
    aliases: [],
  },
  {
    id: 'dockerfile',
    label: 'Dockerfile',
    monacoLang: 'dockerfile',
    extension: 'Dockerfile',
    aliases: ['docker'],
  },
  {
    id: 'markdown',
    label: 'Markdown',
    monacoLang: 'markdown',
    extension: 'md',
    aliases: ['md', 'mdx'],
  },
  {
    id: 'graphql',
    label: 'GraphQL',
    monacoLang: 'graphql',
    extension: 'graphql',
    aliases: ['gql'],
  },
  {
    id: 'powershell',
    label: 'PowerShell',
    monacoLang: 'powershell',
    extension: 'ps1',
    aliases: ['ps1', 'pwsh'],
  },
];

const ALIAS_INDEX = new Map<string, CodeLanguageSpec>();
for (const spec of CODE_LANGUAGES) {
  ALIAS_INDEX.set(spec.id.toLowerCase(), spec);
  ALIAS_INDEX.set(spec.monacoLang.toLowerCase(), spec);
  for (const alias of spec.aliases) {
    if (alias) {
      ALIAS_INDEX.set(alias.toLowerCase(), spec);
    }
  }
}

export function resolveCodeLanguage(rawLang: string | undefined | null): CodeLanguageSpec {
  const cleaned = (rawLang ?? '').trim().toLowerCase().split(/\s+/)[0] ?? '';
  if (!cleaned) {
    return CODE_LANGUAGES[0];
  }
  const found = ALIAS_INDEX.get(cleaned);
  if (found) return found;
  return {
    id: cleaned,
    label: cleaned,
    monacoLang: 'plaintext',
    extension: cleaned,
    aliases: [],
  };
}
