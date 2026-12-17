import type { TyporaTheme } from '@/types';
import { stripWikiLinksForPlainText } from '../subpages/subpageModel';
import { renderMarkdownToHtml } from '@/editor/export';
import {
  parseMarkdownToSlideDeck,
  type ParsedSlide,
  type ParsedSlideDeck,
  type SlideSplitMode,
} from './slideParser';

export interface SlideExportOptions {
  title?: string;
  theme?: TyporaTheme;
  splitMode?: SlideSplitMode;
}

export interface SlideThemePalette {
  bg: string;
  surface: string;
  text: string;
  heading: string;
  muted: string;
  accent: string;
  codeBg: string;
  border: string;
  tableHeaderBg: string;
  isDark: boolean;
  fontBody: string;
  fontHeading: string;
}

export const SLIDE_THEME_PALETTES: Record<TyporaTheme, SlideThemePalette> = {
  github: {
    bg: '#FFFFFF',
    surface: '#F6F8FA',
    text: '#24292F',
    heading: '#1F2328',
    muted: '#656D76',
    accent: '#0969DA',
    codeBg: '#F6F8FA',
    border: '#D0D7DE',
    tableHeaderBg: '#F3F4F6',
    isDark: false,
    fontBody: 'PingFang SC',
    fontHeading: 'PingFang SC',
  },
  newsprint: {
    bg: '#F3F2EE',
    surface: '#EAE8E1',
    text: '#1F0909',
    heading: '#1F0909',
    muted: '#6B625C',
    accent: '#065588',
    codeBg: '#E6E4DC',
    border: '#C5C0B5',
    tableHeaderBg: '#E4E1D8',
    isDark: false,
    fontBody: 'Songti SC',
    fontHeading: 'Songti SC',
  },
  night: {
    bg: '#2B3036',
    surface: '#343A42',
    text: '#C8D1DC',
    heading: '#F0F4F8',
    muted: '#8B949E',
    accent: '#6CB6FF',
    codeBg: '#22272E',
    border: '#444C56',
    tableHeaderBg: '#373E47',
    isDark: true,
    fontBody: 'PingFang SC',
    fontHeading: 'PingFang SC',
  },
  vue: {
    bg: '#FFFFFF',
    surface: '#F8FAF9',
    text: '#34495E',
    heading: '#2C3E50',
    muted: '#7F8C8D',
    accent: '#42B983',
    codeBg: '#F4F8F6',
    border: '#DCE5E1',
    tableHeaderBg: '#EEF7F3',
    isDark: false,
    fontBody: 'PingFang SC',
    fontHeading: 'PingFang SC',
  },
  gothic: {
    bg: '#FCFCFC',
    surface: '#F2F3F5',
    text: '#333333',
    heading: '#1A1A1A',
    muted: '#757575',
    accent: '#2484C1',
    codeBg: '#F2F3F5',
    border: '#E0E2E6',
    tableHeaderBg: '#EFEFF2',
    isDark: false,
    fontBody: 'PingFang SC',
    fontHeading: 'PingFang SC',
  },
  gemini: {
    bg: '#FFFFFF',
    surface: '#F0F4F9',
    text: '#1F1F1F',
    heading: '#1F1F1F',
    muted: '#5F6368',
    accent: '#1A73E8',
    codeBg: '#F8F9FA',
    border: '#E3E3E3',
    tableHeaderBg: '#F0F4F9',
    isDark: false,
    fontBody: 'PingFang SC',
    fontHeading: 'PingFang SC',
  },
  chatgpt: {
    bg: '#FFFFFF',
    surface: '#F9F9F9',
    text: '#0D0D0D',
    heading: '#0D0D0D',
    muted: '#5D5D5D',
    accent: '#10A37F',
    codeBg: '#F9F9F9',
    border: '#E5E5E5',
    tableHeaderBg: '#F9F9F9',
    isDark: false,
    fontBody: 'PingFang SC',
    fontHeading: 'PingFang SC',
  },
};

function sanitizeFilename(name: string): string {
  return (
    name
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
      .replace(/\s+/g, ' ')
      .trim() || 'presentation'
  );
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hexNoHash(hex: string): string {
  return hex.replace(/^#/, '').toUpperCase();
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Renders `<pre class="mermaid">...</pre>` blocks inside an HTML string into
 * real inline `<svg>` diagrams in browser contexts. Gracefully no-ops in headless tests.
 */
export async function renderMermaidBlocksInHtml(
  html: string,
  isDark: boolean
): Promise<string> {
  if (!html.includes('class="mermaid"') || typeof document === 'undefined') {
    return html;
  }

  try {
    const mermaidMod = await import('mermaid');
    const mermaid = mermaidMod.default;
    mermaid.initialize({
      startOnLoad: false,
      theme: isDark ? 'dark' : 'default',
      securityLevel: 'strict',
    });

    const regex = /<pre class="mermaid">([\s\S]*?)<\/pre>/g;
    const matches = [...html.matchAll(regex)];
    if (matches.length === 0) return html;

    let result = html;
    for (let idx = 0; idx < matches.length; idx++) {
      const m = matches[idx];
      const rawCode = decodeHtmlEntities(m[1]).trim();
      if (!rawCode) continue;
      try {
        const id = `typomark-slide-mmd-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`;
        const rendered = await mermaid.render(id, rawCode);
        result = result.replace(
          m[0],
          `<div class="slide-mermaid">${rendered.svg}</div>`
        );
      } catch {
        // Keep raw block on syntax error
      }
    }
    return result;
  } catch {
    return html;
  }
}

export async function renderSlideHtml(
  slide: ParsedSlide,
  theme: TyporaTheme
): Promise<{ html: string; columnsHtml?: [string, string] }> {
  const isDark = SLIDE_THEME_PALETTES[theme].isDark;
  if (slide.columns) {
    const [leftRaw, rightRaw] = await Promise.all([
      renderMarkdownToHtml(slide.columns[0], { standalone: false, theme }),
      renderMarkdownToHtml(slide.columns[1], { standalone: false, theme }),
    ]);
    const [left, right] = await Promise.all([
      renderMermaidBlocksInHtml(leftRaw, isDark),
      renderMermaidBlocksInHtml(rightRaw, isDark),
    ]);
    return { html: '', columnsHtml: [left, right] };
  }
  const raw = await renderMarkdownToHtml(slide.markdown, {
    standalone: false,
    theme,
  });
  const html = await renderMermaidBlocksInHtml(raw, isDark);
  return { html };
}

// ---------------------------------------------------------------------------
// 1. Standalone Single-File HTML Presentation Exporter (Interactive + Printable)
// ---------------------------------------------------------------------------

function buildSlidesCss(palette: SlideThemePalette): string {
  const fontFamily =
    palette.fontBody === 'Songti SC'
      ? "'Songti SC', 'Noto Serif SC', Georgia, 'Times New Roman', serif"
      : "'PingFang SC', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Noto Sans SC', sans-serif";

  return `
:root {
  --slide-bg: ${palette.bg};
  --slide-surface: ${palette.surface};
  --slide-text: ${palette.text};
  --slide-heading: ${palette.heading};
  --slide-muted: ${palette.muted};
  --slide-accent: ${palette.accent};
  --slide-code-bg: ${palette.codeBg};
  --slide-border: ${palette.border};
  --slide-table-header: ${palette.tableHeaderBg};
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  background: ${palette.isDark ? '#181C20' : '#E8EAED'};
  color: var(--slide-text);
  font-family: ${fontFamily};
  -webkit-font-smoothing: antialiased;
  overflow: hidden;
}
.deck-stage {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.slide-viewport {
  position: relative;
  width: 1280px;
  height: 720px;
  transform-origin: center center;
  background: var(--slide-bg);
  border-radius: 12px;
  box-shadow: 0 24px 72px rgba(0, 0, 0, ${palette.isDark ? '0.52' : '0.18'});
  overflow: hidden;
}
.slide {
  position: absolute;
  inset: 0;
  display: none;
  flex-direction: column;
  padding: 64px 80px 56px;
  background: var(--slide-bg);
  color: var(--slide-text);
  overflow-y: auto;
  font-size: 26px;
  line-height: 1.6;
}
.slide.active { display: flex; }
.slide[data-layout="cover"],
.slide[data-layout="section"] {
  justify-content: center;
  align-items: center;
  text-align: center;
  padding: 72px 104px;
}
.slide[data-layout="cover"] h1 {
  font-size: 56px;
  line-height: 1.2;
  margin: 0 0 20px;
  border: none;
  padding: 0;
}
.slide[data-layout="cover"] p {
  font-size: 24px;
  color: var(--slide-muted);
  margin: 8px 0;
}
.slide[data-layout="section"] h1,
.slide[data-layout="section"] h2 {
  font-size: 46px;
  line-height: 1.25;
  margin: 0 0 16px;
  border: none;
  padding: 0;
}
.slide h1 {
  font-size: 42px;
  line-height: 1.25;
  color: var(--slide-heading);
  margin: 0 0 24px;
  padding-bottom: 12px;
  border-bottom: 2px solid var(--slide-border);
  font-weight: 700;
}
.slide h2 {
  font-size: 36px;
  line-height: 1.3;
  color: var(--slide-heading);
  margin: 0 0 20px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--slide-border);
  font-weight: 700;
}
.slide h3 {
  font-size: 28px;
  color: var(--slide-heading);
  margin: 18px 0 10px;
  font-weight: 600;
}
.slide p { margin: 0 0 16px; }
.slide ul, .slide ol { margin: 0 0 16px; padding-left: 1.4em; }
.slide li { margin: 8px 0; }
.slide li > ul, .slide li > ol { margin-top: 6px; margin-bottom: 6px; font-size: 0.92em; }
.slide a { color: var(--slide-accent); text-decoration: none; }
.slide blockquote {
  margin: 16px 0;
  padding: 12px 20px;
  border-left: 4px solid var(--slide-accent);
  background: var(--slide-surface);
  color: var(--slide-muted);
  border-radius: 0 8px 8px 0;
}
.slide blockquote > p:last-child { margin-bottom: 0; }
.slide pre {
  margin: 16px 0;
  padding: 18px 22px;
  background: var(--slide-code-bg);
  border: 1px solid var(--slide-border);
  border-radius: 10px;
  overflow-x: auto;
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 18px;
  line-height: 1.55;
}
.slide code {
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.86em;
  background: var(--slide-code-bg);
  padding: 2px 6px;
  border-radius: 5px;
}
.slide pre code { background: none; padding: 0; font-size: inherit; }
.slide table {
  width: 100%;
  border-collapse: collapse;
  margin: 16px 0;
  font-size: 21px;
}
.slide th, .slide td {
  border: 1px solid var(--slide-border);
  padding: 10px 14px;
  text-align: left;
}
.slide th {
  background: var(--slide-table-header);
  color: var(--slide-heading);
  font-weight: 600;
}
.slide img {
  max-width: 100%;
  max-height: 440px;
  object-fit: contain;
  border-radius: 8px;
  display: block;
  margin: 12px auto;
}
.slide mark {
  background: rgba(250, 204, 21, 0.35);
  color: inherit;
  padding: 0 4px;
  border-radius: 3px;
}
.slide-columns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 36px;
  align-items: start;
  width: 100%;
}
.slide-mermaid {
  display: flex;
  justify-content: center;
  margin: 16px 0;
}
.slide-mermaid svg { max-width: 100%; max-height: 420px; height: auto; }
.slide-footer {
  position: absolute;
  right: 28px;
  bottom: 18px;
  font-size: 15px;
  font-variant-numeric: tabular-nums;
  color: var(--slide-muted);
  opacity: 0.78;
}
.deck-progress {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: rgba(128, 128, 128, 0.16);
  z-index: 20;
}
.deck-progress-bar {
  height: 100%;
  background: var(--slide-accent);
  transition: width 180ms ease;
}
.deck-hud {
  position: fixed;
  right: 20px;
  bottom: 16px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 999px;
  background: ${palette.isDark ? 'rgba(30,34,40,0.82)' : 'rgba(255,255,255,0.88)'};
  border: 1px solid var(--slide-border);
  backdrop-filter: blur(10px);
  z-index: 30;
  font-size: 13px;
  color: var(--slide-text);
}
.deck-hud button {
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 13px;
}
.deck-hud button:hover { background: rgba(128, 128, 128, 0.15); }
.deck-overview {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: none;
  background: rgba(0, 0, 0, 0.72);
  backdrop-filter: blur(8px);
  padding: 36px;
  overflow-y: auto;
}
.deck-overview.open { display: block; }
.deck-overview-grid {
  max-width: 1120px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 18px;
}
.deck-overview-card {
  background: var(--slide-bg);
  color: var(--slide-text);
  border: 2px solid var(--slide-border);
  border-radius: 10px;
  padding: 18px;
  aspect-ratio: 16 / 9;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  text-align: left;
}
.deck-overview-card.active { border-color: var(--slide-accent); }
.deck-overview-card h4 { margin: 0; font-size: 15px; color: var(--slide-heading); }
.deck-overview-card p { margin: 6px 0 0; font-size: 12px; color: var(--slide-muted); overflow: hidden; }
@media print {
  @page { size: 1280px 720px; margin: 0; }
  html, body {
    width: 1280px;
    height: auto;
    overflow: visible !important;
    background: var(--slide-bg) !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .deck-hud, .deck-progress, .deck-overview { display: none !important; }
  .deck-stage {
    position: static !important;
    display: block !important;
    padding: 0 !important;
  }
  .slide-viewport {
    width: 1280px !important;
    height: auto !important;
    transform: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    overflow: visible !important;
  }
  .slide {
    position: relative !important;
    display: flex !important;
    width: 1280px !important;
    height: 720px !important;
    overflow: hidden !important;
    page-break-after: always;
    break-after: page;
  }
  .slide:last-child {
    page-break-after: auto;
    break-after: auto;
  }
}
`;
}

export async function exportDeckToStandaloneHtml(
  markdown: string,
  options?: SlideExportOptions
): Promise<{ html: string; filename: string; deck: ParsedSlideDeck }> {
  const theme: TyporaTheme = options?.theme ?? 'github';
  const palette = SLIDE_THEME_PALETTES[theme];
  const deck = parseMarkdownToSlideDeck(markdown, {
    documentTitle: options?.title,
    splitMode: options?.splitMode ?? 'auto',
  });

  const renderedSlides = await Promise.all(
    deck.slides.map((slide) => renderSlideHtml(slide, theme))
  );

  const slidesMarkup = deck.slides
    .map((slide, idx) => {
      const rendered = renderedSlides[idx];
      const inner = rendered.columnsHtml
        ? `<div class="slide-columns"><div class="slide-col">${rendered.columnsHtml[0]}</div><div class="slide-col">${rendered.columnsHtml[1]}</div></div>`
        : rendered.html;
      const footer = deck.config.showSlideNumber
        ? `<div class="slide-footer">${idx + 1} / ${deck.slides.length}</div>`
        : '';
      return `<section class="slide${idx === 0 ? ' active' : ''}" data-index="${idx}" data-layout="${slide.layout}">${inner}${footer}</section>`;
    })
    .join('\n');

  const overviewMarkup = deck.slides
    .map(
      (slide, idx) =>
        `<button class="deck-overview-card${idx === 0 ? ' active' : ''}" data-jump="${idx}"><div><h4>${escapeHtml(slide.title)}</h4><p>${escapeHtml(slide.snippet)}</p></div><span style="font-size:12px;opacity:.65">${idx + 1} / ${deck.slides.length}</span></button>`
    )
    .join('\n');

  const katexCdn =
    markdown.includes('$')
      ? `<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" />`
      : '';

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(deck.title)} — Slides</title>
  ${katexCdn}
  <style>${buildSlidesCss(palette)}</style>
</head>
<body>
  <main class="deck-stage">
    <div class="slide-viewport" id="viewport">
      ${slidesMarkup}
    </div>
  </main>
  <div class="deck-progress"><div class="deck-progress-bar" id="progressBar" style="width:${(1 / deck.slides.length) * 100}%"></div></div>
  <nav class="deck-hud" aria-label="Slide controls">
    <button type="button" id="prevBtn" title="Previous (←)">◀</button>
    <span id="counter">1 / ${deck.slides.length}</span>
    <button type="button" id="nextBtn" title="Next (→)">▶</button>
    <button type="button" id="gridBtn" title="Overview (G)">⊞</button>
    <button type="button" id="fsBtn" title="Fullscreen (F)">⛶</button>
    <button type="button" id="printBtn" title="Print / PDF">⎙</button>
  </nav>
  <div class="deck-overview" id="overview">
    <div class="deck-overview-grid">${overviewMarkup}</div>
  </div>
  <script>
    (function(){
      var slides = Array.prototype.slice.call(document.querySelectorAll('.slide'));
      var cards = Array.prototype.slice.call(document.querySelectorAll('.deck-overview-card'));
      var viewport = document.getElementById('viewport');
      var counter = document.getElementById('counter');
      var progress = document.getElementById('progressBar');
      var overview = document.getElementById('overview');
      var cur = 0;
      function fit() {
        var pad = document.fullscreenElement ? 0 : 48;
        var scale = Math.min((window.innerWidth - pad) / 1280, (window.innerHeight - pad) / 720);
        viewport.style.transform = 'scale(' + Math.max(0.2, scale) + ')';
      }
      function go(idx) {
        cur = Math.max(0, Math.min(idx, slides.length - 1));
        slides.forEach(function(s, i){ s.classList.toggle('active', i === cur); });
        cards.forEach(function(c, i){ c.classList.toggle('active', i === cur); });
        counter.textContent = (cur + 1) + ' / ' + slides.length;
        progress.style.width = (((cur + 1) / slides.length) * 100) + '%';
        if (window.location.hash !== '#' + (cur + 1)) {
          try { history.replaceState(null, '', '#' + (cur + 1)); } catch(e) {}
        }
      }
      document.getElementById('prevBtn').onclick = function(){ go(cur - 1); };
      document.getElementById('nextBtn').onclick = function(){ go(cur + 1); };
      document.getElementById('gridBtn').onclick = function(){ overview.classList.toggle('open'); };
      document.getElementById('fsBtn').onclick = function(){
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
      };
      document.getElementById('printBtn').onclick = function(){ window.print(); };
      cards.forEach(function(c){
        c.onclick = function(){
          go(Number(c.getAttribute('data-jump')) || 0);
          overview.classList.remove('open');
        };
      });
      overview.onclick = function(e){ if (e.target === overview) overview.classList.remove('open'); };
      window.addEventListener('keydown', function(e){
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ' || e.key === 'PageDown' || e.key === 'j') { e.preventDefault(); go(cur + 1); }
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'k' || e.key === 'Backspace') { e.preventDefault(); go(cur - 1); }
        else if (e.key === 'Home') { e.preventDefault(); go(0); }
        else if (e.key === 'End') { e.preventDefault(); go(slides.length - 1); }
        else if (e.key === 'g' || e.key === 'G' || e.key === 'o' || e.key === 'O') { e.preventDefault(); overview.classList.toggle('open'); }
        else if (e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          if (document.fullscreenElement) document.exitFullscreen();
          else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
        }
        else if (e.key === 'Escape') { overview.classList.remove('open'); }
      });
      var touchStartX = null;
      window.addEventListener('touchstart', function(e){ touchStartX = e.touches[0].clientX; }, { passive: true });
      window.addEventListener('touchend', function(e){
        if (touchStartX === null) return;
        var dx = e.changedTouches[0].clientX - touchStartX;
        touchStartX = null;
        if (Math.abs(dx) > 48) go(dx < 0 ? cur + 1 : cur - 1);
      }, { passive: true });
      window.addEventListener('resize', fit);
      document.addEventListener('fullscreenchange', fit);
      var initHash = parseInt(window.location.hash.replace('#',''), 10);
      if (!isNaN(initHash) && initHash >= 1) go(initHash - 1);
      fit();
    })();
  </script>
</body>
</html>`;

  return {
    html,
    filename: `${sanitizeFilename(deck.title)}-slides.html`,
    deck,
  };
}

// ---------------------------------------------------------------------------
// 2. Landscape 16:9 Slides PDF Print Exporter (1 Slide = 1 Crisp PDF Page)
// ---------------------------------------------------------------------------

export async function printDeckToPdf(
  markdown: string,
  options?: SlideExportOptions
): Promise<void> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const { html } = await exportDeckToStandaloneHtml(markdown, options);

  // Inject KaTeX local stylesheet link if already loaded in parent document so offline PDF prints math perfectly
  const existingStyles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
    .filter((el) => {
      const href = el.getAttribute('href') ?? '';
      const text = el.textContent ?? '';
      return href.includes('katex') || text.includes('.katex');
    })
    .map((el) => el.outerHTML)
    .join('\n');

  const printReadyHtml = existingStyles
    ? html.replace('</head>', `${existingStyles}\n</head>`)
    : html;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const cleanup = () => {
    setTimeout(() => {
      iframe.remove();
    }, 1000);
  };

  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    iframe.remove();
    return;
  }

  doc.open();
  doc.write(printReadyHtml);
  doc.close();

  await new Promise<void>((resolve) => {
    setTimeout(() => {
      try {
        win.focus();
        win.print();
      } finally {
        cleanup();
        resolve();
      }
    }, 320);
  });
}

// ---------------------------------------------------------------------------
// 3. Native PowerPoint (.pptx) Exporter (Lazy-loaded PptxGenJS)
// ---------------------------------------------------------------------------

interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  code?: boolean;
  strike?: boolean;
  highlight?: boolean;
}

function parseInlineRuns(rawText: string): InlineRun[] {
  const text = stripWikiLinksForPlainText(rawText);
  const runs: InlineRun[] = [];
  const tokenRe =
    /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|`[^`\n]+?`|~~[^~\n]+?~~|==[^=\n]+?==|<u>[^\n]+?<\/u>|\*[^*\n]+?\*|\[([^\]\n]+)\]\([^)\n]+\))/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: text.slice(lastIndex, match.index) });
    }
    const tok = match[0];
    if (tok.startsWith('**') || tok.startsWith('__')) {
      runs.push({ text: tok.slice(2, -2), bold: true });
    } else if (tok.startsWith('`')) {
      runs.push({ text: tok.slice(1, -1), code: true });
    } else if (tok.startsWith('~~')) {
      runs.push({ text: tok.slice(2, -2), strike: true });
    } else if (tok.startsWith('==')) {
      runs.push({ text: tok.slice(2, -2), highlight: true });
    } else if (/^<u>/i.test(tok)) {
      runs.push({ text: tok.slice(3, -4), underline: true });
    } else if (tok.startsWith('*')) {
      runs.push({ text: tok.slice(1, -1), italic: true });
    } else if (match[2] !== undefined) {
      runs.push({ text: match[2] });
    } else {
      runs.push({ text: tok });
    }
    lastIndex = match.index + tok.length;
  }

  if (lastIndex < text.length) {
    runs.push({ text: text.slice(lastIndex) });
  }
  return runs.length > 0 ? runs : [{ text }];
}

type SlideBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: Array<{ text: string; ordered: boolean; indent: number }> }
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'quote'; text: string }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'image'; alt: string; url: string };

function parseSlideBlocks(markdown: string): SlideBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: SlideBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Code fence
    const fence = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fence) {
      const char = fence[1][0];
      const len = fence[1].length;
      const lang = fence[2].trim().split(/\s+/)[0] || '';
      const codeLines: string[] = [];
      i += 1;
      const closeRe = new RegExp(`^${char}{${len},}[ \\t]*$`);
      while (i < lines.length && !closeRe.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ kind: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // Heading
    const heading = /^(#{1,6})[ \t]+(.+?)[ \t]*#*$/.exec(trimmed);
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] });
      i += 1;
      continue;
    }

    // Standalone image
    const img = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/.exec(trimmed);
    if (img) {
      blocks.push({ kind: 'image', alt: img[1], url: img[2] });
      i += 1;
      continue;
    }

    // GFM Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?$/.test(lines[i + 1].trim())
    ) {
      const parseRow = (rowLine: string) =>
        rowLine
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const rows: string[][] = [parseRow(trimmed)];
      i += 2; // skip header & delimiter
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      blocks.push({ kind: 'table', rows });
      continue;
    }

    // Blockquote
    if (/^>[ \t]?/.test(trimmed)) {
      const qLines: string[] = [];
      while (i < lines.length && /^>[ \t]?/.test(lines[i].trim())) {
        qLines.push(lines[i].trim().replace(/^>[ \t]?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'quote', text: qLines.join('\n').trim() });
      continue;
    }

    // List
    const listMatch = /^([ \t]*)(?:([-*+])[ \t]+(?:\[([ xX])\][ \t]+)?|(\d+)[.)][ \t]+)(.+)$/.exec(
      line
    );
    if (listMatch) {
      const items: Array<{ text: string; ordered: boolean; indent: number }> = [];
      while (i < lines.length) {
        const m = /^([ \t]*)(?:([-*+])[ \t]+(?:\[([ xX])\][ \t]+)?|(\d+)[.)][ \t]+)(.+)$/.exec(
          lines[i]
        );
        if (!m) break;
        const rawIndent = m[1].replace(/\t/g, '  ').length;
        const checkbox =
          m[3] !== undefined ? (m[3].toLowerCase() === 'x' ? '☑ ' : '☐ ') : '';
        items.push({
          text: `${checkbox}${m[5].trim()}`,
          ordered: Boolean(m[4]),
          indent: Math.min(3, Math.floor(rawIndent / 2)),
        });
        i += 1;
      }
      blocks.push({ kind: 'list', items });
      continue;
    }

    // Single-line display math $$...$$
    const singleMath = /^\$\$(.+?)\$\$$/.exec(trimmed);
    if (singleMath) {
      blocks.push({ kind: 'code', lang: 'latex', code: singleMath[1].trim() });
      i += 1;
      continue;
    }

    // Multi-line math block $$...$$
    if (trimmed === '$$') {
      const mathLines: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== '$$') {
        mathLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ kind: 'code', lang: 'latex', code: mathLines.join('\n') });
      continue;
    }

    // Paragraph (preserve intentional single-newline breaks just like Live Preview)
    const pLines: string[] = [trimmed];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(?:#{1,6}[ \t]+|>|```|~~~|\$\$|[-*+][ \t]+|\d+[.)][ \t]+)/.test(lines[i].trim())
    ) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ kind: 'paragraph', text: pLines.join('\n') });
  }

  return blocks;
}

async function rasterizeMermaidToPngDataUri(
  code: string,
  isDark: boolean
): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  try {
    const mermaidMod = await import('mermaid');
    const mermaid = mermaidMod.default;
    mermaid.initialize({
      startOnLoad: false,
      theme: isDark ? 'dark' : 'default',
      securityLevel: 'strict',
    });
    const id = `typomark-pptx-mmd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const { svg } = await mermaid.render(id, code);
    const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      const w = Math.max(320, Math.min(1600, img.naturalWidth || 800));
      const h = Math.max(180, Math.min(900, img.naturalHeight || 450));
      const canvas = document.createElement('canvas');
      canvas.width = w * 2;
      canvas.height = h * 2;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.scale(2, 2);
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/png');
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

export async function exportDeckToPptx(
  markdown: string,
  options?: SlideExportOptions
): Promise<{ blob: Blob; filename: string; deck: ParsedSlideDeck }> {
  const theme: TyporaTheme = options?.theme ?? 'github';
  const palette = SLIDE_THEME_PALETTES[theme];
  const deck = parseMarkdownToSlideDeck(markdown, {
    documentTitle: options?.title,
    splitMode: options?.splitMode ?? 'auto',
  });

  const pptxMod = await import('pptxgenjs');
  const PptxGenJS = pptxMod.default ?? (pptxMod as unknown as new () => unknown);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pptx = new (PptxGenJS as any)();
  pptx.layout = 'LAYOUT_16x9'; // 10 x 5.625 in
  pptx.title = deck.title;
  if (deck.author) pptx.author = deck.author;
  pptx.subject = 'Exported from TypoMark';

  const bgHex = hexNoHash(palette.bg);
  const textHex = hexNoHash(palette.text);
  const headingHex = hexNoHash(palette.heading);
  const mutedHex = hexNoHash(palette.muted);
  const accentHex = hexNoHash(palette.accent);
  const codeBgHex = hexNoHash(palette.codeBg);
  const borderHex = hexNoHash(palette.border);
  const surfaceHex = hexNoHash(palette.surface);
  const tableHeaderHex = hexNoHash(palette.tableHeaderBg);

  const toTextRuns = (raw: string, fontSize: number, baseColor = textHex) =>
    parseInlineRuns(raw).map((run) => ({
      text: run.text,
      options: {
        fontSize: run.code ? Math.max(10, fontSize - 1) : fontSize,
        fontFace: run.code ? 'Menlo' : palette.fontBody,
        color: run.code ? accentHex : baseColor,
        bold: Boolean(run.bold),
        italic: Boolean(run.italic),
        underline: run.underline ? { style: 'sng' as const } : undefined,
        strike: Boolean(run.strike),
        highlight: run.highlight ? 'FEF08A' : undefined,
      },
    }));

  const renderBlocksIntoRegion = async (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    slide: any,
    blocks: SlideBlock[],
    region: { x: number; y: number; w: number; maxY: number }
  ) => {
    let y = region.y;

    for (const block of blocks) {
      if (y >= region.maxY) break;

      if (block.kind === 'heading') {
        const size = block.level === 1 ? 26 : block.level === 2 ? 22 : 18;
        const h = block.level <= 2 ? 0.56 : 0.42;
        slide.addText(block.text, {
          x: region.x,
          y,
          w: region.w,
          h,
          fontSize: size,
          fontFace: palette.fontHeading,
          color: headingHex,
          bold: true,
          valign: 'top',
          margin: 0,
        });
        y += h;
        if (block.level <= 2) {
          slide.addShape(pptx.ShapeType.line, {
            x: region.x,
            y: y - 0.06,
            w: region.w,
            h: 0,
            line: { color: borderHex, width: 0.75 },
          });
          y += 0.1;
        }
        continue;
      }

      if (block.kind === 'paragraph') {
        const estLines = Math.max(1, Math.ceil(block.text.length / Math.max(24, region.w * 7.2)));
        const h = Math.min(region.maxY - y, Math.max(0.36, estLines * 0.28 + 0.08));
        slide.addText(toTextRuns(block.text, 15), {
          x: region.x,
          y,
          w: region.w,
          h,
          valign: 'top',
          margin: 0,
          lineSpacingMultiple: 1.25,
        });
        y += h + 0.1;
        continue;
      }

      if (block.kind === 'list') {
        const paraItems = block.items.flatMap((item, idx) => {
          const runs = toTextRuns(item.text, 14.5);
          return runs.map((r, rIdx) => ({
            text: r.text,
            options: {
              ...r.options,
              bullet:
                rIdx === 0
                  ? item.ordered
                    ? { type: 'number' as const }
                    : true
                  : false,
              indentLevel: item.indent,
              breakLine: rIdx === runs.length - 1 && idx < block.items.length - 1,
              paraSpaceAfter: 5,
            },
          }));
        });
        const estLines = block.items.reduce(
          (sum, it) => sum + Math.max(1, Math.ceil(it.text.length / Math.max(22, region.w * 6.8))),
          0
        );
        const h = Math.min(region.maxY - y, Math.max(0.45, estLines * 0.31 + 0.12));
        slide.addText(paraItems, {
          x: region.x,
          y,
          w: region.w,
          h,
          valign: 'top',
          margin: 0,
        });
        y += h + 0.1;
        continue;
      }

      if (block.kind === 'quote') {
        const estLines = Math.max(1, Math.ceil(block.text.length / Math.max(22, region.w * 6.5)));
        const h = Math.min(region.maxY - y, Math.max(0.46, estLines * 0.28 + 0.2));
        slide.addShape(pptx.ShapeType.rect, {
          x: region.x,
          y,
          w: region.w,
          h,
          fill: { color: surfaceHex },
          line: { color: surfaceHex, width: 0 },
        });
        slide.addShape(pptx.ShapeType.rect, {
          x: region.x,
          y,
          w: 0.06,
          h,
          fill: { color: accentHex },
          line: { color: accentHex, width: 0 },
        });
        slide.addText(toTextRuns(block.text, 14, mutedHex), {
          x: region.x + 0.18,
          y: y + 0.08,
          w: region.w - 0.28,
          h: h - 0.14,
          valign: 'middle',
          margin: 0,
        });
        y += h + 0.12;
        continue;
      }

      if (block.kind === 'code') {
        if (block.lang.toLowerCase() === 'mermaid') {
          const png = await rasterizeMermaidToPngDataUri(block.code, palette.isDark);
          if (png) {
            const imgH = Math.min(region.maxY - y, 2.8);
            slide.addImage({
              data: png,
              x: region.x,
              y,
              w: region.w,
              h: imgH,
              sizing: { type: 'contain', w: region.w, h: imgH },
            });
            y += imgH + 0.12;
            continue;
          }
        }
        const lineCount = Math.min(14, block.code.split('\n').length);
        const h = Math.min(region.maxY - y, Math.max(0.65, lineCount * 0.22 + 0.28));
        slide.addShape(pptx.ShapeType.roundRect, {
          x: region.x,
          y,
          w: region.w,
          h,
          rectRadius: 0.08,
          fill: { color: codeBgHex },
          line: { color: borderHex, width: 0.75 },
        });
        slide.addText(block.code, {
          x: region.x + 0.16,
          y: y + 0.1,
          w: region.w - 0.32,
          h: h - 0.18,
          fontFace: 'Menlo',
          fontSize: 11,
          color: textHex,
          valign: 'top',
          margin: 0,
        });
        y += h + 0.12;
        continue;
      }

      if (block.kind === 'table' && block.rows.length > 0) {
        const tableRows = block.rows.map((row, rowIdx) =>
          row.map((cell) => ({
            text: cell,
            options: {
              fontFace: palette.fontBody,
              fontSize: 12,
              bold: rowIdx === 0,
              color: rowIdx === 0 ? headingHex : textHex,
              fill: { color: rowIdx === 0 ? tableHeaderHex : bgHex },
              border: { pt: 0.5, color: borderHex },
              margin: [4, 6, 4, 6],
            },
          }))
        );
        const h = Math.min(region.maxY - y, Math.max(0.7, block.rows.length * 0.34));
        slide.addTable(tableRows, {
          x: region.x,
          y,
          w: region.w,
          h,
          border: { pt: 0.5, color: borderHex },
          autoPage: false,
        });
        y += h + 0.14;
        continue;
      }

      if (block.kind === 'image') {
        const imgH = Math.min(region.maxY - y, 2.6);
        if (block.url.startsWith('data:')) {
          slide.addImage({
            data: block.url,
            x: region.x,
            y,
            w: region.w,
            h: imgH,
            sizing: { type: 'contain', w: region.w, h: imgH },
          });
          y += imgH + 0.12;
        } else if (/^https?:\/\//i.test(block.url)) {
          try {
            slide.addImage({
              path: block.url,
              x: region.x,
              y,
              w: region.w,
              h: imgH,
              sizing: { type: 'contain', w: region.w, h: imgH },
            });
            y += imgH + 0.12;
          } catch {
            slide.addText(`[Image: ${block.alt || block.url}]`, {
              x: region.x,
              y,
              w: region.w,
              h: 0.35,
              fontSize: 12,
              color: mutedHex,
            });
            y += 0.4;
          }
        }
      }
    }
  };

  for (let idx = 0; idx < deck.slides.length; idx++) {
    const parsedSlide = deck.slides[idx];
    const slide = pptx.addSlide();
    slide.background = { color: bgHex };

    if (parsedSlide.layout === 'cover' || parsedSlide.layout === 'section') {
      const blocks = parseSlideBlocks(parsedSlide.markdown);
      const headingBlock = blocks.find((b) => b.kind === 'heading');
      const subtitleTexts = blocks
        .filter((b) => b !== headingBlock)
        .map((b) => ('text' in b ? b.text : ''))
        .filter(Boolean);

      slide.addText(headingBlock && 'text' in headingBlock ? headingBlock.text : parsedSlide.title, {
        x: 0.8,
        y: parsedSlide.layout === 'cover' ? 1.75 : 2.05,
        w: 8.4,
        h: 1.1,
        fontSize: parsedSlide.layout === 'cover' ? 36 : 32,
        fontFace: palette.fontHeading,
        color: headingHex,
        bold: true,
        align: 'center',
        valign: 'middle',
      });

      slide.addShape(pptx.ShapeType.rect, {
        x: 4.4,
        y: parsedSlide.layout === 'cover' ? 2.95 : 3.2,
        w: 1.2,
        h: 0.05,
        fill: { color: accentHex },
        line: { color: accentHex, width: 0 },
      });

      if (subtitleTexts.length > 0) {
        slide.addText(subtitleTexts.join('\n'), {
          x: 1.2,
          y: parsedSlide.layout === 'cover' ? 3.2 : 3.42,
          w: 7.6,
          h: 1.0,
          fontSize: 16,
          fontFace: palette.fontBody,
          color: mutedHex,
          align: 'center',
          valign: 'top',
        });
      }
    } else if (parsedSlide.columns) {
      await renderBlocksIntoRegion(slide, parseSlideBlocks(parsedSlide.columns[0]), {
        x: 0.65,
        y: 0.5,
        w: 4.15,
        maxY: 5.15,
      });
      await renderBlocksIntoRegion(slide, parseSlideBlocks(parsedSlide.columns[1]), {
        x: 5.2,
        y: 0.5,
        w: 4.15,
        maxY: 5.15,
      });
    } else {
      await renderBlocksIntoRegion(slide, parseSlideBlocks(parsedSlide.markdown), {
        x: 0.65,
        y: 0.45,
        w: 8.7,
        maxY: 5.15,
      });
    }

    if (deck.config.showSlideNumber) {
      slide.addText(`${idx + 1} / ${deck.slides.length}`, {
        x: 8.3,
        y: 5.2,
        w: 1.2,
        h: 0.3,
        fontSize: 10,
        fontFace: palette.fontBody,
        color: mutedHex,
        align: 'right',
      });
    }

    if (parsedSlide.speakerNotes) {
      slide.addNotes(parsedSlide.speakerNotes);
    }
  }

  const blob = (await pptx.write({ outputType: 'blob' })) as Blob;
  return {
    blob,
    filename: `${sanitizeFilename(deck.title)}.pptx`,
    deck,
  };
}
