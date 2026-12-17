/**
 * Canonical language registry bridging Markdown fence tags, VS Code Shiki
 * TextMate grammars, and VS Code Monaco Editor language IDs.
 */

export interface CodeLanguageSpec {
  /** Preferred Markdown fence identifier (e.g. `typescript`, `shell`, `python`) */
  id: string;
  /** Human-readable display name shown in the code block header */
  label: string;
  /** Exact Shiki TextMate grammar ID */
  shikiLang: string;
  /** Exact Monaco Editor language ID */
  monacoLang: string;
  /** Common fence aliases mapped to this language */
  aliases: readonly string[];
}

export const CODE_LANGUAGES: readonly CodeLanguageSpec[] = [
  {
    id: 'plaintext',
    label: 'Plain Text',
    shikiLang: 'text',
    monacoLang: 'plaintext',
    aliases: ['text', 'txt', 'plain', ''],
  },
  {
    id: 'shell',
    label: 'Shell',
    shikiLang: 'shellscript',
    monacoLang: 'shell',
    aliases: ['sh', 'bash', 'zsh', 'shellscript', 'console', 'terminal'],
  },
  {
    id: 'python',
    label: 'Python',
    shikiLang: 'python',
    monacoLang: 'python',
    aliases: ['py', 'python3', 'py3'],
  },
  {
    id: 'typescript',
    label: 'TypeScript',
    shikiLang: 'typescript',
    monacoLang: 'typescript',
    aliases: ['ts', 'mts', 'cts'],
  },
  {
    id: 'tsx',
    label: 'TSX',
    shikiLang: 'tsx',
    monacoLang: 'typescript',
    aliases: ['typescriptreact'],
  },
  {
    id: 'javascript',
    label: 'JavaScript',
    shikiLang: 'javascript',
    monacoLang: 'javascript',
    aliases: ['js', 'mjs', 'cjs'],
  },
  {
    id: 'jsx',
    label: 'JSX',
    shikiLang: 'jsx',
    monacoLang: 'javascript',
    aliases: ['javascriptreact'],
  },
  {
    id: 'json',
    label: 'JSON',
    shikiLang: 'json',
    monacoLang: 'json',
    aliases: ['jsonc', 'json5'],
  },
  {
    id: 'yaml',
    label: 'YAML',
    shikiLang: 'yaml',
    monacoLang: 'yaml',
    aliases: ['yml'],
  },
  {
    id: 'toml',
    label: 'TOML',
    shikiLang: 'toml',
    monacoLang: 'ini',
    aliases: ['ini', 'conf', 'cfg', 'env'],
  },
  {
    id: 'sql',
    label: 'SQL',
    shikiLang: 'sql',
    monacoLang: 'sql',
    aliases: ['mysql', 'postgres', 'postgresql', 'sqlite', 'plsql'],
  },
  {
    id: 'html',
    label: 'HTML',
    shikiLang: 'html',
    monacoLang: 'html',
    aliases: ['htm', 'svg'],
  },
  {
    id: 'xml',
    label: 'XML',
    shikiLang: 'xml',
    monacoLang: 'xml',
    aliases: [],
  },
  {
    id: 'css',
    label: 'CSS',
    shikiLang: 'css',
    monacoLang: 'css',
    aliases: [],
  },
  {
    id: 'scss',
    label: 'SCSS',
    shikiLang: 'scss',
    monacoLang: 'scss',
    aliases: ['sass', 'less'],
  },
  {
    id: 'go',
    label: 'Go',
    shikiLang: 'go',
    monacoLang: 'go',
    aliases: ['golang'],
  },
  {
    id: 'rust',
    label: 'Rust',
    shikiLang: 'rust',
    monacoLang: 'rust',
    aliases: ['rs'],
  },
  {
    id: 'c',
    label: 'C',
    shikiLang: 'c',
    monacoLang: 'c',
    aliases: ['h'],
  },
  {
    id: 'cpp',
    label: 'C++',
    shikiLang: 'cpp',
    monacoLang: 'cpp',
    aliases: ['c++', 'cc', 'cxx', 'hpp', 'cuda', 'cu'],
  },
  {
    id: 'java',
    label: 'Java',
    shikiLang: 'java',
    monacoLang: 'java',
    aliases: [],
  },
  {
    id: 'kotlin',
    label: 'Kotlin',
    shikiLang: 'kotlin',
    monacoLang: 'kotlin',
    aliases: ['kt', 'kts'],
  },
  {
    id: 'swift',
    label: 'Swift',
    shikiLang: 'swift',
    monacoLang: 'swift',
    aliases: [],
  },
  {
    id: 'csharp',
    label: 'C#',
    shikiLang: 'csharp',
    monacoLang: 'csharp',
    aliases: ['cs', 'c#', 'dotnet'],
  },
  {
    id: 'php',
    label: 'PHP',
    shikiLang: 'php',
    monacoLang: 'php',
    aliases: [],
  },
  {
    id: 'ruby',
    label: 'Ruby',
    shikiLang: 'ruby',
    monacoLang: 'ruby',
    aliases: ['rb'],
  },
  {
    id: 'lua',
    label: 'Lua',
    shikiLang: 'lua',
    monacoLang: 'lua',
    aliases: [],
  },
  {
    id: 'dockerfile',
    label: 'Dockerfile',
    shikiLang: 'dockerfile',
    monacoLang: 'dockerfile',
    aliases: ['docker'],
  },
  {
    id: 'nginx',
    label: 'Nginx',
    shikiLang: 'nginx',
    monacoLang: 'plaintext',
    aliases: [],
  },
  {
    id: 'markdown',
    label: 'Markdown',
    shikiLang: 'markdown',
    monacoLang: 'markdown',
    aliases: ['md', 'mdx'],
  },
  {
    id: 'diff',
    label: 'Diff',
    shikiLang: 'diff',
    monacoLang: 'plaintext',
    aliases: ['patch'],
  },
  {
    id: 'graphql',
    label: 'GraphQL',
    shikiLang: 'graphql',
    monacoLang: 'graphql',
    aliases: ['gql'],
  },
  {
    id: 'powershell',
    label: 'PowerShell',
    shikiLang: 'powershell',
    monacoLang: 'powershell',
    aliases: ['ps1', 'pwsh'],
  },
  {
    id: 'latex',
    label: 'LaTeX',
    shikiLang: 'latex',
    monacoLang: 'plaintext',
    aliases: ['tex'],
  },
];

const ALIAS_INDEX = new Map<string, CodeLanguageSpec>();
for (const spec of CODE_LANGUAGES) {
  ALIAS_INDEX.set(spec.id.toLowerCase(), spec);
  ALIAS_INDEX.set(spec.shikiLang.toLowerCase(), spec);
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
    shikiLang: 'text',
    monacoLang: 'plaintext',
    aliases: [],
  };
}
