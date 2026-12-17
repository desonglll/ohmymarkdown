import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowSquareOut,
  ArrowUp,
  ArrowsInSimple,
  BookOpenText,
  CalendarBlank,
  Check,
  Clock,
  Copy,
  DownloadSimple,
  Eye,
  ListBullets,
  Lock,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Moon,
  SidebarSimple,
  Sun,
  TextAa,
  User,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import {
  shareApi,
  type PublicShareLockedResponse,
  type PublicShareUnlockedResponse,
} from '../store/shareApi';
import { extractFrontmatter } from '../editor/frontmatter/frontmatterManager';
import {
  computeDocumentStats,
  extractOutline,
} from '../editor/livePreview/documentAnalysis';
import { exportMarkdownFile } from '../editor/export/markdownDownload';
import type { OutlineItem, TyporaTheme } from '../types';

export interface PublicShareViewProps {
  token: string;
}

interface ShareReaderPrefs {
  theme: TyporaTheme;
  lastLightTheme: Exclude<TyporaTheme, 'night'>;
  fontSize: number;
  wide: boolean;
}

interface LightboxImage {
  src: string;
  alt: string;
}

const PREFS_STORAGE_KEY = 'ohmymarkdown-share-reader-prefs';

const THEME_OPTIONS: Array<{
  id: TyporaTheme;
  label: string;
  bg: string;
  ink: string;
  accent: string;
}> = [
  { id: 'github', label: 'GitHub', bg: '#ffffff', ink: '#16191d', accent: '#0969da' },
  { id: 'gemini', label: 'Gemini', bg: '#ffffff', ink: '#1f1f1f', accent: '#1a73e8' },
  { id: 'chatgpt', label: 'ChatGPT', bg: '#ffffff', ink: '#0d0d0d', accent: '#10a37f' },
  { id: 'newsprint', label: 'Newsprint', bg: '#f3f2ee', ink: '#1f0909', accent: '#8c3b2b' },
  { id: 'vue', label: 'Vue', bg: '#ffffff', ink: '#34495e', accent: '#42b983' },
  { id: 'gothic', label: 'Gothic', bg: '#fcfcfc', ink: '#111827', accent: '#111827' },
  { id: 'night', label: 'Night', bg: '#363b40', ink: '#e8edf2', accent: '#6ea8fe' },
];

const VALID_THEMES = new Set<TyporaTheme>([
  'github',
  'gemini',
  'chatgpt',
  'newsprint',
  'night',
  'vue',
  'gothic',
]);
const VALID_LIGHT_THEMES = new Set<Exclude<TyporaTheme, 'night'>>([
  'github',
  'gemini',
  'chatgpt',
  'newsprint',
  'vue',
  'gothic',
]);

function loadReaderPrefs(): ShareReaderPrefs {
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const fallback: ShareReaderPrefs = {
    theme: prefersDark ? 'night' : 'github',
    lastLightTheme: 'github',
    fontSize: 16,
    wide: false,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ShareReaderPrefs>;
    const theme = parsed.theme && VALID_THEMES.has(parsed.theme) ? parsed.theme : fallback.theme;
    const lastLightTheme: Exclude<TyporaTheme, 'night'> =
      parsed.lastLightTheme && VALID_LIGHT_THEMES.has(parsed.lastLightTheme)
        ? parsed.lastLightTheme
        : theme !== 'night'
          ? theme
          : 'github';
    const fontSize =
      typeof parsed.fontSize === 'number' && parsed.fontSize >= 14 && parsed.fontSize <= 20
        ? Math.round(parsed.fontSize)
        : 16;
    return {
      theme,
      lastLightTheme,
      fontSize,
      wide: Boolean(parsed.wide),
    };
  } catch {
    return fallback;
  }
}

function saveReaderPrefs(prefs: ShareReaderPrefs): void {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

/**
 * Strip a leading `# H1` line when it duplicates the document's Hero H1 title,
 * preventing readers from seeing the title rendered twice in a row.
 */
function stripDuplicateLeadingH1(body: string, displayTitle: string): string {
  const normalizedTitle = displayTitle.trim().toLowerCase();
  if (!normalizedTitle) return body;
  const match = /^([ \t\r\n]*)#[ \t]+([^\r\n]+)(?:\r?\n|$)/.exec(body);
  if (!match) return body;
  const headingText = match[2]
    .replace(/[ \t]+#+[ \t]*$/, '')
    .trim()
    .toLowerCase();
  if (headingText === normalizedTitle) {
    return body.slice(match[0].length).replace(/^\r?\n/, '');
  }
  return body;
}

// Module-level caches for lazy Lezer code highlighting & Mermaid rendering
let mermaidModPromise: Promise<typeof import('mermaid').default> | null = null;
let mermaidLastTheme: 'dark' | 'default' | null = null;
let mermaidSeq = 0;
const mermaidCache = new Map<string, string>();

let highlightDepsPromise: Promise<{
  languages: typeof import('@codemirror/language-data').languages;
  LanguageDescription: typeof import('@codemirror/language').LanguageDescription;
  highlightTree: typeof import('@lezer/highlight').highlightTree;
  classHighlighter: typeof import('@lezer/highlight').classHighlighter;
}> | null = null;

async function highlightCodeElement(codeEl: HTMLElement, langName: string): Promise<void> {
  const raw = codeEl.textContent ?? '';
  if (!raw || !langName || langName === 'text' || langName === 'plaintext') return;

  try {
    if (!highlightDepsPromise) {
      highlightDepsPromise = Promise.all([
        import('@codemirror/language-data'),
        import('@codemirror/language'),
        import('@lezer/highlight'),
      ]).then(([langData, cmLang, lezerHl]) => ({
        languages: langData.languages,
        LanguageDescription: cmLang.LanguageDescription,
        highlightTree: lezerHl.highlightTree,
        classHighlighter: lezerHl.classHighlighter,
      }));
    }
    const { languages, LanguageDescription, highlightTree, classHighlighter } =
      await highlightDepsPromise;

    const desc = LanguageDescription.matchLanguageName(languages, langName, true);
    if (!desc) return;
    const support = await desc.load();
    const tree = support.language.parser.parse(raw);

    const frag = document.createDocumentFragment();
    let pos = 0;
    highlightTree(tree, classHighlighter, (from, to, classes) => {
      if (from > pos) {
        frag.appendChild(document.createTextNode(raw.slice(pos, from)));
      }
      const span = document.createElement('span');
      span.className = classes;
      span.textContent = raw.slice(from, to);
      frag.appendChild(span);
      pos = to;
    });
    if (pos < raw.length) {
      frag.appendChild(document.createTextNode(raw.slice(pos)));
    }
    codeEl.textContent = '';
    codeEl.appendChild(frag);
  } catch {
    // Gracefully keep plain monospaced text if grammar fails to load
  }
}

export const PublicShareView: React.FC<PublicShareViewProps> = ({ token }) => {
  const [loading, setLoading] = useState(true);
  const [unlocked, setUnlocked] = useState<PublicShareUnlockedResponse | null>(null);
  const [locked, setLocked] = useState<PublicShareLockedResponse | null>(null);
  const [errorState, setErrorState] = useState<{
    kind: 'not_found' | 'expired' | 'error';
    message: string;
  } | null>(null);
  const [passcode, setPasscode] = useState('');
  const [passcodeError, setPasscodeError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [renderedHtml, setRenderedHtml] = useState('');
  const [rendering, setRendering] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [desktopTocOpen, setDesktopTocOpen] = useState(true);
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [prefs, setPrefs] = useState<ShareReaderPrefs>(() => loadReaderPrefs());

  const [scrollProgress, setScrollProgress] = useState(0);
  const [showHeaderTitle, setShowHeaderTitle] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);
  const [lightboxScale, setLightboxScale] = useState(1);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLDivElement | null>(null);
  const appearanceRef = useRef<HTMLDivElement | null>(null);

  const isDark = prefs.theme === 'night';

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', prefs.theme);
    saveReaderPrefs(prefs);
  }, [prefs]);

  // Close appearance popover on outside click or Escape
  useEffect(() => {
    if (!appearanceOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (appearanceRef.current && !appearanceRef.current.contains(e.target as Node)) {
        setAppearanceOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAppearanceOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [appearanceOpen]);

  // Lightbox keyboard controls
  useEffect(() => {
    if (!lightboxImage) return;
    setLightboxScale(1);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxImage(null);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setLightboxScale((s) => Math.min(4, Number((s + 0.25).toFixed(2))));
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setLightboxScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))));
      } else if (e.key === '0') {
        e.preventDefault();
        setLightboxScale(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxImage]);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setErrorState(null);
    setLocked(null);
    setUnlocked(null);
    const res = await shareApi.fetchPublicShare(token);
    if (res.status === 'ok') {
      setUnlocked(res.data);
    } else if (res.status === 'locked') {
      setLocked(res.data);
    } else if (res.status === 'expired') {
      setErrorState({ kind: 'expired', message: res.error });
    } else if (res.status === 'not_found') {
      setErrorState({ kind: 'not_found', message: res.error });
    } else {
      setErrorState({ kind: 'error', message: res.error });
    }
    setLoading(false);
  }, [token]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const parsedDoc = useMemo(() => {
    if (!unlocked) return null;
    const extracted = extractFrontmatter(unlocked.content);
    const displayTitle = (
      extracted.data.title ||
      unlocked.title.replace(/\.md$/i, '') ||
      'Untitled'
    ).trim();
    const renderBody = stripDuplicateLeadingH1(extracted.body, displayTitle);
    const outline: OutlineItem[] = extractOutline(renderBody);
    const stats = computeDocumentStats(unlocked.content);
    const totalWords = stats.cjkChars + stats.words;
    return {
      displayTitle,
      renderBody,
      tags: extracted.data.tags?.length ? extracted.data.tags : unlocked.tags,
      outline,
      totalWords,
      readingTimeMinutes: stats.readingTimeMinutes,
    };
  }, [unlocked]);

  const minOutlineLevel = useMemo(() => {
    if (!parsedDoc || parsedDoc.outline.length === 0) return 1;
    return Math.min(...parsedDoc.outline.map((item) => item.level));
  }, [parsedDoc]);

  useEffect(() => {
    if (parsedDoc?.displayTitle) {
      document.title = `${parsedDoc.displayTitle} — OhMyMarkdown`;
    } else if (locked?.title) {
      document.title = `${locked.title.replace(/\.md$/i, '')} — OhMyMarkdown`;
    } else {
      document.title = 'OhMyMarkdown — Shared Document';
    }
  }, [parsedDoc?.displayTitle, locked?.title]);

  // Dynamically import full Markdown + KaTeX HTML renderer (zero initial bundle impact)
  useEffect(() => {
    if (!parsedDoc) {
      setRenderedHtml('');
      return;
    }
    let cancelled = false;
    setRendering(true);
    void import('../editor/export')
      .then(({ renderMarkdownToHtml }) => renderMarkdownToHtml(parsedDoc.renderBody))
      .then((html) => {
        if (!cancelled) {
          setRenderedHtml(html);
          setRendering(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRenderedHtml('');
          setRendering(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [parsedDoc]);

  // Post-render DOM hydration: code headers + Copy + Lezer syntax highlight, table scroll wrap,
  // heading anchor copy, image click-to-zoom, and internal anchor scroll
  useEffect(() => {
    const root = articleRef.current;
    if (!root || !renderedHtml) return;
    let cancelled = false;

    // 1. Preserve raw Mermaid sources before any theme-driven SVG replacement
    const mermaidPres = Array.from(root.querySelectorAll('pre.mermaid'));
    for (const pre of mermaidPres) {
      if (!pre.getAttribute('data-mermaid-source')) {
        pre.setAttribute('data-mermaid-source', (pre.textContent ?? '').trim());
      }
    }

    // 2. Wrap tables in horizontal scroll frame
    const tables = Array.from(root.querySelectorAll('table'));
    for (const table of tables) {
      if (table.parentElement?.classList.contains('share-table-wrap')) continue;
      const wrapper = document.createElement('div');
      wrapper.className = 'share-table-wrap';
      table.parentNode?.insertBefore(wrapper, table);
      wrapper.appendChild(table);
    }

    // 3. Enhance fenced code blocks with header bar, 1-click Copy & Lezer syntax highlighting
    const codePres = Array.from(root.querySelectorAll('pre')).filter(
      (pre) => !pre.classList.contains('mermaid') && !pre.parentElement?.classList.contains('share-code-block')
    );
    for (const pre of codePres) {
      const codeEl = pre.querySelector('code');
      const rawText = codeEl?.textContent ?? pre.textContent ?? '';
      const langClass = Array.from(codeEl?.classList ?? []).find((c) =>
        c.startsWith('language-')
      );
      const lang = langClass ? langClass.slice('language-'.length).toLowerCase() : '';

      const block = document.createElement('div');
      block.className = 'share-code-block';

      const header = document.createElement('div');
      header.className = 'share-code-header';

      const langBadge = document.createElement('span');
      langBadge.className = 'share-code-lang';
      langBadge.textContent = lang || 'text';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'share-code-copy';
      copyBtn.textContent = '复制';
      copyBtn.addEventListener('click', () => {
        void navigator.clipboard?.writeText(rawText).then(() => {
          copyBtn.textContent = '已复制';
          copyBtn.classList.add('is-copied');
          window.setTimeout(() => {
            copyBtn.textContent = '复制';
            copyBtn.classList.remove('is-copied');
          }, 1800);
        });
      });

      header.appendChild(langBadge);
      header.appendChild(copyBtn);

      pre.parentNode?.insertBefore(block, pre);
      block.appendChild(header);
      block.appendChild(pre);

      if (codeEl && lang) {
        void highlightCodeElement(codeEl, lang);
      }
    }

    // 4. Add subtle hover `#` copy-link anchor buttons on h1/h2/h3
    const headings = Array.from(root.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id]'));
    for (const h of headings) {
      if (h.querySelector('.share-heading-anchor')) continue;
      const id = h.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'share-heading-anchor';
      btn.textContent = '#';
      btn.title = '复制标题链接';
      btn.setAttribute('aria-label', '复制标题链接');
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const url = `${window.location.origin}${window.location.pathname}#${encodeURIComponent(id)}`;
        window.history.replaceState(null, '', `#${encodeURIComponent(id)}`);
        void navigator.clipboard?.writeText(url).then(() => {
          btn.textContent = '✓';
          btn.classList.add('is-copied');
          window.setTimeout(() => {
            btn.textContent = '#';
            btn.classList.remove('is-copied');
          }, 1500);
        });
      });
      h.insertBefore(btn, h.firstChild);
    }

    // 5. Image click-to-zoom lightbox + external link safety
    const onArticleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      if (target.tagName === 'IMG') {
        const img = target as HTMLImageElement;
        if (img.src) {
          setLightboxImage({ src: img.src, alt: img.alt || img.title || '' });
        }
        return;
      }

      const anchor = target.closest('a[href^="#"]') as HTMLAnchorElement | null;
      if (anchor) {
        const rawHash = anchor.getAttribute('href')?.slice(1) ?? '';
        const targetId = decodeURIComponent(rawHash);
        const targetEl = targetId ? document.getElementById(targetId) : null;
        if (targetEl) {
          e.preventDefault();
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    };

    const externalLinks = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'));
    for (const link of externalLinks) {
      const href = link.getAttribute('href') ?? '';
      if (/^https?:\/\//i.test(href)) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
    }

    root.addEventListener('click', onArticleClick);

    // Handle initial hash navigation if shared link includes #heading-id
    if (window.location.hash && !cancelled) {
      const hashId = decodeURIComponent(window.location.hash.slice(1));
      const hashEl = hashId ? document.getElementById(hashId) : null;
      if (hashEl) {
        window.requestAnimationFrame(() => {
          hashEl.scrollIntoView({ behavior: 'auto', block: 'start' });
        });
      }
    }

    return () => {
      cancelled = true;
      root.removeEventListener('click', onArticleClick);
    };
  }, [renderedHtml]);

  // Hydrate & theme-sync Mermaid diagrams dynamically (lazy mermaid import ONLY if present)
  useEffect(() => {
    const root = articleRef.current;
    if (!root || !renderedHtml) return;
    const mermaidNodes = Array.from(
      root.querySelectorAll<HTMLElement>('[data-mermaid-source], pre.mermaid')
    );
    if (mermaidNodes.length === 0) return;

    let cancelled = false;
    const mermaidTheme: 'dark' | 'default' = isDark ? 'dark' : 'default';

    void (async () => {
      try {
        if (!mermaidModPromise) {
          mermaidModPromise = import('mermaid').then((m) => m.default);
        }
        const mermaid = await mermaidModPromise;
        if (cancelled) return;

        if (mermaidLastTheme !== mermaidTheme) {
          mermaid.initialize({
            startOnLoad: false,
            theme: mermaidTheme,
            securityLevel: 'strict',
            fontFamily: 'inherit',
            suppressErrorRendering: true,
          });
          mermaidLastTheme = mermaidTheme;
        }

        for (const node of mermaidNodes) {
          if (cancelled) return;
          const code = (node.getAttribute('data-mermaid-source') ?? node.textContent ?? '').trim();
          if (!code) continue;
          node.setAttribute('data-mermaid-source', code);

          const cacheKey = `${mermaidTheme}::${code}`;
          let svg = mermaidCache.get(cacheKey);
          if (!svg) {
            mermaidSeq += 1;
            const renderId = `share-mermaid-${mermaidSeq}`;
            try {
              const rendered = await mermaid.render(renderId, code);
              svg = rendered.svg;
              document.getElementById(`d${renderId}`)?.remove();
              if (mermaidCache.size > 80) {
                const firstKey = mermaidCache.keys().next().value;
                if (firstKey !== undefined) mermaidCache.delete(firstKey);
              }
              mermaidCache.set(cacheKey, svg);
            } catch (err) {
              document.getElementById(`d${renderId}`)?.remove();
              const msg = err instanceof Error ? err.message : 'Invalid Mermaid syntax';
              const errCard = document.createElement('div');
              errCard.className = 'share-mermaid-error';
              errCard.setAttribute('data-mermaid-source', code);
              errCard.textContent = `Mermaid 图表渲染失败：${msg}`;
              node.replaceWith(errCard);
              continue;
            }
          }

          if (cancelled) return;
          const card = document.createElement('div');
          card.className = 'share-mermaid-card';
          card.setAttribute('data-mermaid-source', code);
          card.innerHTML = svg;
          node.replaceWith(card);
        }
      } catch {
        // Keep raw mermaid code block fallback if dynamic import fails
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [renderedHtml, isDark]);

  // Scroll listener on scrollContainerRef: Reading Progress Bar + Scroll-Spy Active TOC + Back-to-Top
  useEffect(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller || !renderedHtml) return;

    let rafId = 0;
    const syncScrollState = () => {
      rafId = 0;
      const top = scroller.scrollTop;
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      setScrollProgress(maxScroll > 0 ? Math.min(100, Math.max(0, (top / maxScroll) * 100)) : 0);
      setShowHeaderTitle(top > 110);
      setShowBackToTop(top > 420);

      const articleEl = articleRef.current;
      if (!articleEl) return;
      const headings = Array.from(
        articleEl.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]')
      );
      if (headings.length === 0) return;

      let currentId = headings[0].id;
      for (const h of headings) {
        if (h.getBoundingClientRect().top <= 116) {
          currentId = h.id;
        } else {
          break;
        }
      }
      setActiveHeadingId(currentId);
    };

    const onScroll = () => {
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(syncScrollState);
      }
    };

    syncScrollState();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [renderedHtml]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || verifying) return;
    setVerifying(true);
    setPasscodeError(null);
    const res = await shareApi.verifyPublicSharePasscode(token, passcode.trim());
    if (res.status === 'ok') {
      setLocked(null);
      setUnlocked(res.data);
    } else {
      setPasscodeError(
        res.status === 'error' && res.httpStatus === 429
          ? '尝试次数过多，请稍后再试'
          : '访问密码不正确，请重试'
      );
    }
    setVerifying(false);
  };

  const handleCopyMarkdown = async () => {
    if (!unlocked || !parsedDoc) return;
    try {
      await navigator.clipboard.writeText(unlocked.content);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const jumpToHeading = (id: string, text: string) => {
    const byId = document.getElementById(id);
    if (byId) {
      byId.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setActiveHeadingId(id);
      setMobileTocOpen(false);
      return;
    }
    const container = articleRef.current;
    if (!container) return;
    const headings = container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6');
    for (const h of Array.from(headings)) {
      const clean = (h.textContent ?? '').replace(/^#/, '').trim();
      if (clean === text.trim()) {
        h.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (h.id) setActiveHeadingId(h.id);
        setMobileTocOpen(false);
        return;
      }
    }
  };

  const setTheme = (theme: TyporaTheme) => {
    setPrefs((prev) => ({
      ...prev,
      theme,
      lastLightTheme: theme === 'night' ? prev.lastLightTheme : theme,
    }));
  };

  const toggleQuickDark = () => {
    setPrefs((prev) => ({
      ...prev,
      theme: prev.theme === 'night' ? prev.lastLightTheme : 'night',
    }));
  };

  const formatDate = (ts: number) => {
    const d = new Date(ts);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };

  const hasOutline = Boolean(parsedDoc && parsedDoc.outline.length > 0);

  return (
    <div
      ref={scrollContainerRef}
      className="h-full w-full overflow-y-auto overflow-x-hidden flex flex-col"
      style={{
        backgroundColor: 'var(--bg-color)',
        color: 'var(--text-color)',
        WebkitOverflowScrolling: 'touch',
        overscrollBehaviorY: 'contain',
      }}
    >
      {/* Top Studio Reader Bar */}
      <header
        className="sticky top-0 z-30 h-[52px] shrink-0 px-4 sm:px-6 border-b flex items-center justify-between gap-3 backdrop-blur-md"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-color) 88%, transparent)',
          borderColor: 'var(--subtle-border-color)',
        }}
      >
        {/* Left: Brand + Desktop TOC toggle + Scrolling Title */}
        <div className="flex items-center gap-2 min-w-0">
          {hasOutline ? (
            <button
              type="button"
              onClick={() => setDesktopTocOpen((v) => !v)}
              className="hidden lg:inline-flex w-[30px] h-[30px] rounded-lg items-center justify-center hover:bg-[var(--hover-bg)] transition-colors cursor-pointer shrink-0"
              style={{
                color: desktopTocOpen ? 'var(--accent-color)' : 'var(--muted-text-color)',
                backgroundColor: desktopTocOpen
                  ? 'color-mix(in srgb, var(--accent-color) 10%, transparent)'
                  : 'transparent',
              }}
              title={desktopTocOpen ? '收起目录大纲' : '展开目录大纲'}
              aria-label="Toggle table of contents"
            >
              <SidebarSimple size={16} weight={desktopTocOpen ? 'duotone' : 'regular'} />
            </button>
          ) : null}

          <a
            href="/"
            className="inline-flex items-center gap-1.5 text-[14px] font-bold tracking-tight shrink-0 hover:opacity-80 transition-opacity"
            style={{ color: 'var(--heading-color)' }}
          >
            <BookOpenText size={16} weight="duotone" style={{ color: 'var(--accent-color)' }} />
            <span>OhMyMarkdown</span>
          </a>

          {parsedDoc ? (
            <div
              className="hidden sm:flex items-center gap-2 min-w-0 transition-opacity duration-200"
              style={{ opacity: showHeaderTitle ? 1 : 0 }}
            >
              <span className="opacity-30 shrink-0">/</span>
              <span
                className="text-[13px] font-medium truncate"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {parsedDoc.displayTitle}
              </span>
            </div>
          ) : null}
        </div>

        {/* Right: TOC (Mobile) + Download + Typography Popover + Dark Toggle + CTA */}
        <div className="flex items-center gap-1.5 shrink-0">
          {hasOutline ? (
            <button
              type="button"
              onClick={() => setMobileTocOpen((v) => !v)}
              className="lg:hidden h-[30px] px-2.5 rounded-lg border text-[12px] inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] cursor-pointer"
              style={{
                borderColor: 'var(--border-color)',
                color: 'var(--text-color)',
              }}
            >
              <ListBullets size={14} />
              <span>目录</span>
            </button>
          ) : null}

          {unlocked?.allowDownload && parsedDoc ? (
            <>
              <button
                type="button"
                onClick={() => void handleCopyMarkdown()}
                className="h-[30px] px-2.5 rounded-lg border text-[12px] inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{
                  borderColor: 'var(--border-color)',
                  color: copiedMd ? 'var(--success-color)' : 'var(--text-color)',
                }}
                title="复制 Markdown 原文"
              >
                {copiedMd ? <Check size={13} weight="bold" /> : <Copy size={13} />}
                <span className="hidden md:inline">{copiedMd ? '已复制' : '复制 MD'}</span>
              </button>
              <button
                type="button"
                onClick={() => exportMarkdownFile(unlocked.title, unlocked.content)}
                className="h-[30px] px-2.5 rounded-lg border text-[12px] inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-color)',
                }}
                title="下载 .md 文件"
              >
                <DownloadSimple size={13} />
                <span className="hidden md:inline">下载</span>
              </button>
            </>
          ) : null}

          {/* Reading Typography & 5-Theme Popover */}
          <div ref={appearanceRef} className="relative">
            <button
              type="button"
              onClick={() => setAppearanceOpen((v) => !v)}
              className="h-[30px] px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
              style={{
                borderColor: appearanceOpen ? 'var(--accent-color)' : 'var(--border-color)',
                color: appearanceOpen ? 'var(--accent-color)' : 'var(--text-color)',
              }}
              title="阅读主题与排版设置"
              aria-expanded={appearanceOpen}
            >
              <TextAa size={14} weight="bold" />
              <span className="hidden sm:inline">排版</span>
            </button>

            {appearanceOpen ? (
              <div
                className="absolute right-0 mt-2 w-[264px] rounded-xl border p-3.5 space-y-3.5 z-50"
                style={{
                  backgroundColor: 'var(--panel-bg-color)',
                  borderColor: 'var(--border-color)',
                  boxShadow: 'var(--shadow-lg)',
                }}
              >
                {/* 5 Typora Themes */}
                <div className="space-y-2">
                  <div
                    className="text-[11px] font-semibold tracking-wide uppercase"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    阅读主题
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {THEME_OPTIONS.map((item) => {
                      const active = prefs.theme === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setTheme(item.id)}
                          className="flex flex-col items-center gap-1 py-1.5 px-1 rounded-lg border transition-colors cursor-pointer"
                          style={{
                            borderColor: active ? 'var(--accent-color)' : 'var(--subtle-border-color)',
                            backgroundColor: active
                              ? 'color-mix(in srgb, var(--accent-color) 10%, transparent)'
                              : 'transparent',
                          }}
                          title={item.label}
                        >
                          <span
                            className="w-6 h-6 rounded-full border flex items-center justify-center text-[10px] font-bold"
                            style={{
                              backgroundColor: item.bg,
                              color: item.ink,
                              borderColor: active ? item.accent : 'rgba(128,128,128,0.28)',
                            }}
                          >
                            A
                          </span>
                          <span
                            className="text-[10px] leading-none truncate max-w-full"
                            style={{
                              color: active ? 'var(--accent-color)' : 'var(--muted-text-color)',
                              fontWeight: active ? 600 : 400,
                            }}
                          >
                            {item.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Font Size */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span
                      className="text-[11px] font-semibold tracking-wide uppercase"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      正文字号
                    </span>
                    <span
                      className="text-[11.5px] font-mono tabular-nums"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      {prefs.fontSize}px
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      disabled={prefs.fontSize <= 14}
                      onClick={() =>
                        setPrefs((p) => ({ ...p, fontSize: Math.max(14, p.fontSize - 1) }))
                      }
                      className="h-[30px] rounded-lg border text-[12px] font-medium hover:bg-[var(--hover-bg)] disabled:opacity-40 cursor-pointer"
                      style={{ borderColor: 'var(--border-color)', color: 'var(--text-color)' }}
                    >
                      A-
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrefs((p) => ({ ...p, fontSize: 16 }))}
                      className="h-[30px] rounded-lg border text-[12px] font-medium hover:bg-[var(--hover-bg)] cursor-pointer"
                      style={{ borderColor: 'var(--border-color)', color: 'var(--muted-text-color)' }}
                    >
                      默认
                    </button>
                    <button
                      type="button"
                      disabled={prefs.fontSize >= 20}
                      onClick={() =>
                        setPrefs((p) => ({ ...p, fontSize: Math.min(20, p.fontSize + 1) }))
                      }
                      className="h-[30px] rounded-lg border text-[12px] font-medium hover:bg-[var(--hover-bg)] disabled:opacity-40 cursor-pointer"
                      style={{ borderColor: 'var(--border-color)', color: 'var(--text-color)' }}
                    >
                      A+
                    </button>
                  </div>
                </div>

                {/* Reading Width */}
                <div className="space-y-1.5">
                  <div
                    className="text-[11px] font-semibold tracking-wide uppercase"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    阅读版宽
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {[
                      { wide: false, label: '标准阅读' },
                      { wide: true, label: '宽屏视野' },
                    ].map((opt) => {
                      const active = prefs.wide === opt.wide;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => setPrefs((p) => ({ ...p, wide: opt.wide }))}
                          className="h-[30px] rounded-lg border text-[12px] font-medium transition-colors cursor-pointer"
                          style={{
                            borderColor: active ? 'var(--accent-color)' : 'var(--border-color)',
                            backgroundColor: active
                              ? 'color-mix(in srgb, var(--accent-color) 10%, transparent)'
                              : 'transparent',
                            color: active ? 'var(--accent-color)' : 'var(--text-color)',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={toggleQuickDark}
            className="w-[30px] h-[30px] rounded-lg border flex items-center justify-center hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
            style={{
              borderColor: 'var(--border-color)',
              color: 'var(--muted-text-color)',
            }}
            title={isDark ? '切换浅色主题' : '切换夜间主题'}
            aria-label="Toggle dark theme"
          >
            {isDark ? <Sun size={14} weight="duotone" /> : <Moon size={14} weight="duotone" />}
          </button>

          <a
            href="/"
            className="h-[30px] px-3 rounded-lg text-[12px] font-medium inline-flex items-center transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--accent-color)',
              color: 'var(--accent-fg, #ffffff)',
            }}
          >
            打开工作台
          </a>
        </div>

        {/* 2px Razor Reading Progress Bar */}
        {unlocked && !rendering ? (
          <div
            className="absolute left-0 bottom-[-1px] h-[2px] pointer-events-none transition-[width] duration-75"
            style={{
              width: `${scrollProgress}%`,
              backgroundColor: 'var(--accent-color)',
              opacity: scrollProgress > 0.5 ? 0.85 : 0,
            }}
          />
        ) : null}
      </header>

      {/* Main Content */}
      {loading ? (
        <div className="flex-1 w-full max-w-[780px] mx-auto px-6 sm:px-10 py-14 space-y-6 animate-pulse">
          <div
            className="h-9 w-2/3 rounded-lg"
            style={{ backgroundColor: 'var(--side-bar-bg-color)' }}
          />
          <div className="flex items-center gap-3">
            <div
              className="h-4 w-24 rounded"
              style={{ backgroundColor: 'var(--side-bar-bg-color)' }}
            />
            <div
              className="h-4 w-28 rounded"
              style={{ backgroundColor: 'var(--side-bar-bg-color)' }}
            />
            <div
              className="h-4 w-20 rounded"
              style={{ backgroundColor: 'var(--side-bar-bg-color)' }}
            />
          </div>
          <div
            className="h-px w-full"
            style={{ backgroundColor: 'var(--subtle-border-color)' }}
          />
          <div className="space-y-3 pt-2">
            <div
              className="h-4 w-full rounded"
              style={{ backgroundColor: 'var(--side-bar-bg-color)' }}
            />
            <div
              className="h-4 w-11/12 rounded"
              style={{ backgroundColor: 'var(--side-bar-bg-color)' }}
            />
            <div
              className="h-4 w-4/5 rounded"
              style={{ backgroundColor: 'var(--side-bar-bg-color)' }}
            />
            <div
              className="h-28 w-full rounded-xl mt-4"
              style={{ backgroundColor: 'var(--side-bar-bg-color)' }}
            />
          </div>
        </div>
      ) : errorState ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <div
            className="max-w-[420px] w-full rounded-2xl border p-7 text-center space-y-3"
            style={{
              backgroundColor: 'var(--side-bar-bg-color)',
              borderColor: 'var(--border-color)',
            }}
          >
            <WarningCircle size={36} weight="duotone" className="mx-auto opacity-60" />
            <h1 className="text-[17px] font-bold" style={{ color: 'var(--heading-color)' }}>
              {errorState.kind === 'expired'
                ? '该分享链接已过期'
                : '分享链接不存在或已被取消'}
            </h1>
            <p className="text-[13px] leading-relaxed" style={{ color: 'var(--muted-text-color)' }}>
              {errorState.kind === 'expired'
                ? '作者设置的访问有效期已结束，请联系作者重新获取链接。'
                : '该链接可能已被作者关闭分享，或原文档已被删除。'}
            </p>
            <div className="pt-2">
              <a
                href="/"
                className="inline-flex h-[34px] px-4 items-center rounded-lg text-[12.5px] font-medium"
                style={{
                  backgroundColor: 'var(--accent-color)',
                  color: 'var(--accent-fg, #ffffff)',
                }}
              >
                返回 OhMyMarkdown
              </a>
            </div>
          </div>
        </div>
      ) : locked ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <form
            onSubmit={handleUnlock}
            className="max-w-[400px] w-full rounded-2xl border p-6 space-y-4"
            style={{
              backgroundColor: 'var(--side-bar-bg-color)',
              borderColor: 'var(--border-color)',
            }}
          >
            <div className="flex items-center gap-2.5">
              <span
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--accent-color) 12%, transparent)',
                  color: 'var(--accent-color)',
                }}
              >
                <Lock size={18} weight="duotone" />
              </span>
              <div className="min-w-0">
                <h1
                  className="text-[15px] font-bold truncate"
                  style={{ color: 'var(--heading-color)' }}
                >
                  {locked.title.replace(/\.md$/i, '')}
                </h1>
                <p className="text-[12px]" style={{ color: 'var(--muted-text-color)' }}>
                  作者 {locked.authorName} 设置了访问密码
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <input
                type="password"
                autoFocus
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="请输入访问密码…"
                className="w-full h-[38px] px-3 rounded-lg border text-[13.5px] outline-none"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: passcodeError ? 'var(--danger-color)' : 'var(--border-color)',
                  color: 'var(--text-color)',
                }}
              />
              {passcodeError ? (
                <p className="text-[12px]" style={{ color: 'var(--danger-color)' }}>
                  {passcodeError}
                </p>
              ) : null}
            </div>

            <button
              type="submit"
              disabled={verifying || !passcode.trim()}
              className="w-full h-[38px] rounded-lg text-[13px] font-semibold cursor-pointer disabled:opacity-50"
              style={{
                backgroundColor: 'var(--accent-color)',
                color: 'var(--accent-fg, #ffffff)',
              }}
            >
              {verifying ? '正在验证…' : '验证并阅读文档'}
            </button>
          </form>
        </div>
      ) : unlocked && parsedDoc ? (
        <div
          className={`flex-1 w-full mx-auto px-5 sm:px-10 py-10 sm:py-14 flex items-start gap-12 transition-[max-width] duration-200 ${
            prefs.wide ? 'max-w-[1280px]' : 'max-w-[1140px]'
          }`}
        >
          {/* Desktop Sticky Scroll-Spy Outline Rail */}
          {hasOutline && desktopTocOpen ? (
            <aside className="hidden lg:block w-[228px] shrink-0 sticky top-[76px] max-h-[calc(100vh-112px)] overflow-y-auto pr-2">
              <div
                className="text-[11px] font-semibold uppercase tracking-wider mb-2.5 pl-3"
                style={{ color: 'var(--muted-text-color)' }}
              >
                目录大纲
              </div>
              <nav className="share-toc-rail">
                {parsedDoc.outline.map((item) => {
                  const isActive = activeHeadingId === item.id;
                  const depth = Math.max(0, item.level - minOutlineLevel);
                  return (
                    <button
                      key={`${item.line}-${item.id}`}
                      type="button"
                      onClick={() => jumpToHeading(item.id, item.text)}
                      className={`share-toc-item truncate ${isActive ? 'is-active' : ''}`}
                      style={{
                        paddingLeft: `${12 + depth * 12}px`,
                      }}
                      title={item.text}
                    >
                      {item.text}
                    </button>
                  );
                })}
              </nav>
            </aside>
          ) : null}

          {/* Mobile TOC Drawer */}
          {mobileTocOpen && hasOutline ? (
            <div
              className="lg:hidden fixed inset-0 z-50 bg-black/35 flex justify-end backdrop-blur-[2px]"
              onClick={() => setMobileTocOpen(false)}
            >
              <div
                className="w-[272px] h-full p-4 overflow-y-auto space-y-3 border-l"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--border-color)',
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between pb-2 border-b" style={{ borderColor: 'var(--subtle-border-color)' }}>
                  <span className="text-[13px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                    目录大纲
                  </span>
                  <button
                    type="button"
                    onClick={() => setMobileTocOpen(false)}
                    className="p-1.5 rounded-lg hover:bg-[var(--hover-bg)] cursor-pointer"
                  >
                    <X size={14} weight="bold" />
                  </button>
                </div>
                <nav className="share-toc-rail">
                  {parsedDoc.outline.map((item) => {
                    const isActive = activeHeadingId === item.id;
                    const depth = Math.max(0, item.level - minOutlineLevel);
                    return (
                      <button
                        key={`${item.line}-${item.id}`}
                        type="button"
                        onClick={() => jumpToHeading(item.id, item.text)}
                        className={`share-toc-item truncate ${isActive ? 'is-active' : ''}`}
                        style={{
                          paddingLeft: `${12 + depth * 12}px`,
                        }}
                      >
                        {item.text}
                      </button>
                    );
                  })}
                </nav>
              </div>
            </div>
          ) : null}

          {/* Main Reading Paper Column */}
          <article
            className={`flex-1 min-w-0 mx-auto w-full transition-[max-width] duration-200 ${
              prefs.wide ? 'max-w-[920px]' : 'max-w-[760px]'
            }`}
          >
            {/* Editorial Document Hero Header */}
            <header
              className="pb-6 mb-8 space-y-3.5"
              style={{ borderBottom: 'var(--h1-border)' }}
            >
              {parsedDoc.tags.length > 0 ? (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {parsedDoc.tags.map((tag) => (
                    <span
                      key={tag}
                      className="px-2.5 py-0.5 rounded-full text-[11.5px] font-medium"
                      style={{
                        backgroundColor: 'var(--side-bar-bg-color)',
                        color: 'var(--muted-text-color)',
                        border: '1px solid var(--subtle-border-color)',
                      }}
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              ) : null}

              <h1
                className="text-[28px] sm:text-[34px] font-bold tracking-[-0.025em] leading-[1.22] break-words"
                style={{
                  fontFamily: 'var(--font-heading)',
                  color: 'var(--heading-color)',
                }}
              >
                {parsedDoc.displayTitle}
              </h1>

              <div
                className="flex items-center gap-x-4 gap-y-1.5 flex-wrap text-[12.5px]"
                style={{ color: 'var(--muted-text-color)' }}
              >
                <span className="inline-flex items-center gap-1.5">
                  <User size={13.5} weight="duotone" />
                  <span>{unlocked.authorName}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <CalendarBlank size={13.5} weight="duotone" />
                  <span>{formatDate(unlocked.updatedAt)}</span>
                </span>
                {parsedDoc.totalWords > 0 ? (
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Clock size={13.5} weight="duotone" />
                    <span>
                      {parsedDoc.totalWords.toLocaleString()} 字 · 约 {parsedDoc.readingTimeMinutes}{' '}
                      分钟阅读
                    </span>
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Eye size={13.5} weight="duotone" />
                  <span>{unlocked.viewCount} 次阅读</span>
                </span>
              </div>
            </header>

            {/* Rendered Typora-Grade Document Prose */}
            {rendering ? (
              <div className="py-12 space-y-3.5 animate-pulse">
                <div
                  className="h-4 w-full rounded"
                  style={{ backgroundColor: 'var(--side-bar-bg-color)' }}
                />
                <div
                  className="h-4 w-5/6 rounded"
                  style={{ backgroundColor: 'var(--side-bar-bg-color)' }}
                />
                <div
                  className="h-4 w-3/4 rounded"
                  style={{ backgroundColor: 'var(--side-bar-bg-color)' }}
                />
              </div>
            ) : (
              <div
                ref={articleRef}
                id="ohmymarkdown-share-article"
                className="typomark-share-prose"
                style={
                  {
                    '--share-font-size': `${prefs.fontSize}px`,
                  } as React.CSSProperties
                }
                dangerouslySetInnerHTML={{ __html: renderedHtml }}
              />
            )}

            {/* Quiet Studio Footer */}
            <footer
              className="mt-16 pt-6 border-t flex items-center justify-between gap-4 flex-wrap text-[12px]"
              style={{
                borderColor: 'var(--subtle-border-color)',
                color: 'var(--muted-text-color)',
              }}
            >
              <span className="inline-flex items-center gap-1.5">
                <BookOpenText size={14} weight="duotone" />
                <span>由 OhMyMarkdown 公开分享</span>
              </span>
              <a
                href="/"
                className="font-medium hover:underline"
                style={{ color: 'var(--accent-color)' }}
              >
                使用 OhMyMarkdown 写作 →
              </a>
            </footer>
          </article>
        </div>
      ) : null}

      {/* Floating Quiet Back-to-Top Button */}
      {showBackToTop ? (
        <button
          type="button"
          onClick={() =>
            scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
          }
          className="fixed bottom-6 right-6 z-40 w-9 h-9 rounded-full border flex items-center justify-center hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
          style={{
            backgroundColor: 'var(--panel-bg-color)',
            borderColor: 'var(--border-color)',
            color: 'var(--muted-text-color)',
            boxShadow: 'var(--shadow-md)',
          }}
          title="回到顶部"
          aria-label="回到顶部"
        >
          <ArrowUp size={16} weight="bold" />
        </button>
      ) : null}

      {/* Self-Contained Image Zoom Lightbox */}
      {lightboxImage ? (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.alt || '图片预览'}
        >
          <div
            className="fixed top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-white/90 text-xs"
            style={{
              backgroundColor: 'rgba(15, 23, 42, 0.86)',
              borderColor: 'rgba(255, 255, 255, 0.14)',
              backdropFilter: 'blur(14px)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() =>
                setLightboxScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))))
              }
              title="缩小 (-)"
              className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
            >
              <MagnifyingGlassMinus size={15} weight="bold" />
            </button>
            <span className="px-1.5 font-mono tabular-nums min-w-[44px] text-center text-[11px]">
              {Math.round(lightboxScale * 100)}%
            </span>
            <button
              type="button"
              onClick={() =>
                setLightboxScale((s) => Math.min(4, Number((s + 0.25).toFixed(2))))
              }
              title="放大 (+)"
              className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
            >
              <MagnifyingGlassPlus size={15} weight="bold" />
            </button>
            <button
              type="button"
              onClick={() => setLightboxScale(1)}
              title="还原 100% (0)"
              className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
            >
              <ArrowsInSimple size={15} weight="bold" />
            </button>
            <span className="w-px h-3.5 bg-white/20 mx-1" aria-hidden="true" />
            <a
              href={lightboxImage.src}
              target="_blank"
              rel="noopener noreferrer"
              title="新标签页打开"
              className="p-1.5 rounded-full hover:bg-white/15"
            >
              <ArrowSquareOut size={15} weight="bold" />
            </a>
            <a
              href={lightboxImage.src}
              download={lightboxImage.alt || 'image'}
              title="下载图片"
              className="p-1.5 rounded-full hover:bg-white/15"
            >
              <DownloadSimple size={15} weight="bold" />
            </a>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              title="关闭 (Esc)"
              className="p-1.5 rounded-full hover:bg-white/20 cursor-pointer ml-0.5"
            >
              <X size={15} weight="bold" />
            </button>
          </div>

          <div
            className="max-w-[92vw] max-h-[82vh] overflow-auto flex items-center justify-center rounded-xl p-2"
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => {
              if (Math.abs(e.deltaY) < 4) return;
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.15 : -0.15;
              setLightboxScale((s) => Math.max(0.5, Math.min(4, Number((s + delta).toFixed(2)))));
            }}
          >
            <img
              src={lightboxImage.src}
              alt={lightboxImage.alt}
              onClick={() => setLightboxScale((s) => (s === 1 ? 1.75 : 1))}
              className="rounded-lg shadow-2xl transition-transform duration-150 select-none"
              style={{
                maxWidth: lightboxScale === 1 ? '88vw' : 'none',
                maxHeight: lightboxScale === 1 ? '78vh' : 'none',
                transform: `scale(${lightboxScale})`,
                transformOrigin: 'center center',
                cursor: lightboxScale > 1 ? 'zoom-out' : 'zoom-in',
              }}
            />
          </div>

          {lightboxImage.alt ? (
            <div
              className="mt-3 px-3 py-1 rounded-full text-xs text-white/90 max-w-[80vw] truncate"
              style={{ backgroundColor: 'rgba(15, 23, 42, 0.72)' }}
              onClick={(e) => e.stopPropagation()}
            >
              {lightboxImage.alt}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
