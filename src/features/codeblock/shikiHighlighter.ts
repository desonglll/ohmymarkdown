/**
 * Lazy VS Code TextMate syntax highlighter powered by Shiki + JS RegExp engine
 * (zero WASM files, zero external CDN requests, 100% genuine VS Code TextMate grammars).
 *
 * Only the grammars actually encountered in the user's documents are dynamically
 * loaded on demand, and rendered line HTML is memoized in an LRU cache for
 * synchronous 0ms scrolling.
 */

import type { HighlighterCore } from 'shiki/core';
import { resolveCodeLanguage } from './languages';

export type ShikiThemeKind = 'light' | 'dark';

const MAX_CACHE_ENTRIES = 320;
const htmlCache = new Map<string, string>();
let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadedLangs = new Set<string>(['text']);
const pendingLangLoads = new Map<string, Promise<void>>();

/**
 * Vite-analyzable lazy grammar loaders so every language stays in its own tiny
 * on-demand chunk instead of bloating the main bundle.
 */
const GRAMMAR_LOADERS: Record<string, () => Promise<unknown>> = {
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  lua: () => import('shiki/langs/lua.mjs'),
  dockerfile: () => import('shiki/langs/dockerfile.mjs'),
  nginx: () => import('shiki/langs/nginx.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  graphql: () => import('shiki/langs/graphql.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
  latex: () => import('shiki/langs/latex.mjs'),
};

function getCacheKey(code: string, shikiLang: string, themeKind: ShikiThemeKind): string {
  return `${themeKind}::${shikiLang}::${code}`;
}

export function getCachedHighlightedCodeHtml(
  code: string,
  rawLang: string,
  themeKind: ShikiThemeKind
): string | null {
  const spec = resolveCodeLanguage(rawLang);
  const key = getCacheKey(code, spec.shikiLang, themeKind);
  const hit = htmlCache.get(key);
  if (hit !== undefined) {
    // Refresh LRU order
    htmlCache.delete(key);
    htmlCache.set(key, hit);
    return hit;
  }
  return null;
}

async function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      const [
        { createHighlighterCore },
        { createJavaScriptRegexEngine },
        githubLight,
        githubDark,
      ] = await Promise.all([
        import('shiki/core'),
        import('shiki/engine/javascript'),
        import('shiki/themes/github-light.mjs'),
        import('shiki/themes/github-dark-default.mjs'),
      ]);

      return createHighlighterCore({
        themes: [githubLight.default ?? githubLight, githubDark.default ?? githubDark],
        langs: [],
        engine: createJavaScriptRegexEngine({ forgiving: true }),
      });
    })().catch((err) => {
      highlighterPromise = null;
      throw err;
    });
  }
  return highlighterPromise;
}

async function ensureLanguageLoaded(
  highlighter: HighlighterCore,
  shikiLang: string
): Promise<string> {
  if (shikiLang === 'text' || loadedLangs.has(shikiLang)) {
    return loadedLangs.has(shikiLang) ? shikiLang : 'text';
  }
  const loader = GRAMMAR_LOADERS[shikiLang];
  if (!loader) {
    return 'text';
  }

  let pending = pendingLangLoads.get(shikiLang);
  if (!pending) {
    pending = (async () => {
      try {
        const mod = (await loader()) as { default?: unknown };
        const grammar = mod.default ?? mod;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await highlighter.loadLanguage(grammar as any);
        loadedLangs.add(shikiLang);
      } catch {
        // Fallback gracefully to plaintext if a grammar fails to load
      } finally {
        pendingLangLoads.delete(shikiLang);
      }
    })();
    pendingLangLoads.set(shikiLang, pending);
  }
  await pending;
  return loadedLangs.has(shikiLang) ? shikiLang : 'text';
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function renderPlainCodeLinesHtml(code: string): string {
  const lines = code.split('\n');
  return lines
    .map((line) => `<span class="cm-vs-line">${line.length > 0 ? escapeHtml(line) : '&#8203;'}</span>`)
    .join('\n');
}

/**
 * Highlights a code snippet using VS Code's official TextMate grammar engine
 * and returns clean `<span class="cm-vs-line">...</span>` HTML.
 */
export async function highlightCodeWithVsCode(
  code: string,
  rawLang: string,
  themeKind: ShikiThemeKind
): Promise<string> {
  const spec = resolveCodeLanguage(rawLang);
  const cacheKey = getCacheKey(code, spec.shikiLang, themeKind);
  const cached = htmlCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  if (spec.shikiLang === 'text' || !code.trim()) {
    const plain = renderPlainCodeLinesHtml(code);
    htmlCache.set(cacheKey, plain);
    return plain;
  }

  try {
    const highlighter = await getHighlighter();
    const effectiveLang = await ensureLanguageLoaded(highlighter, spec.shikiLang);
    if (effectiveLang === 'text') {
      return renderPlainCodeLinesHtml(code);
    }

    const themeName = themeKind === 'dark' ? 'github-dark-default' : 'github-light';
    const tokensResult = highlighter.codeToTokens(code, {
      lang: effectiveLang,
      theme: themeName,
    });

    const linesHtml = tokensResult.tokens
      .map((lineTokens) => {
        if (lineTokens.length === 0) {
          return '<span class="cm-vs-line">&#8203;</span>';
        }
        const inner = lineTokens
          .map((tok) => {
            const safe = escapeHtml(tok.content);
            const styles: string[] = [];
            if (tok.color) styles.push(`color:${tok.color}`);
            if (tok.fontStyle) {
              if (tok.fontStyle & 1) styles.push('font-style:italic');
              if (tok.fontStyle & 2) styles.push('font-weight:600');
              if (tok.fontStyle & 4) styles.push('text-decoration:underline');
            }
            return styles.length > 0
              ? `<span style="${styles.join(';')}">${safe}</span>`
              : safe;
          })
          .join('');
        return `<span class="cm-vs-line">${inner}</span>`;
      })
      .join('\n');

    if (htmlCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = htmlCache.keys().next().value;
      if (oldest !== undefined) htmlCache.delete(oldest);
    }
    htmlCache.set(cacheKey, linesHtml);
    return linesHtml;
  } catch {
    return renderPlainCodeLinesHtml(code);
  }
}
