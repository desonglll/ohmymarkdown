import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Self-hosts @excalidraw/excalidraw bundled fonts under `/excalidraw-assets/fonts/`
 * so Excalidraw renders offline / in mainland China without external CDN calls,
 * and upgrades automatically whenever `@excalidraw/excalidraw` is bumped.
 */
function excalidrawAssetsPlugin(): Plugin {
  const srcFontsDir = path.resolve(
    import.meta.dirname,
    'node_modules/@excalidraw/excalidraw/dist/prod/fonts'
  );
  return {
    name: 'ohmymarkdown-excalidraw-assets',
    configureServer(server) {
      server.middlewares.use('/excalidraw-assets/fonts', (req, res, next) => {
        const rel = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, '');
        const target = path.resolve(srcFontsDir, rel);
        if (!target.startsWith(srcFontsDir) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
          next();
          return;
        }
        if (target.endsWith('.woff2')) res.setHeader('Content-Type', 'font/woff2');
        else if (target.endsWith('.ttf')) res.setHeader('Content-Type', 'font/ttf');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(target).pipe(res);
      });
    },
    closeBundle() {
      if (!fs.existsSync(srcFontsDir)) return;
      const destFontsDir = path.resolve(import.meta.dirname, 'dist/excalidraw-assets/fonts');
      fs.mkdirSync(destFontsDir, { recursive: true });
      fs.cpSync(srcFontsDir, destFontsDir, { recursive: true, force: true });
    },
  };
}

/**
 * Redirects `@office-kit/pptx-editor`'s internal `@office-kit/pptx-preview` imports
 * to our non-invasive shim (`pptxPreviewShim.ts`), which defaults slide & thumbnail
 * rendering to pure native SVG text (`textLayout: 'svg'`) with Canvas 2D metrics.
 * This eliminates Safari/WebKit `<foreignObject>` viewBox scaling misalignment
 * without mutating `node_modules`.
 */
function pptxPreviewSafariFixPlugin(): Plugin {
  const shimPath = path.resolve(import.meta.dirname, 'src/features/office/pptxPreviewShim.ts');
  const normalizedShim = shimPath.replace(/\\/g, '/');
  return {
    name: 'ohmymarkdown-pptx-preview-svg-fix',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source !== '@office-kit/pptx-preview') return null;
      const normalizedImporter = importer?.replace(/\\/g, '/').split('?')[0] ?? '';
      if (normalizedImporter === normalizedShim || normalizedImporter.endsWith('/pptxPreviewShim.ts')) {
        return null;
      }
      return shimPath;
    },
  };
}

/**
 * Self-hosts `pdfjs-dist` CMaps (for CJK fonts), standard fonts, and WASM decoders
 * under `/pdfjs-assets/{cmaps,standard_fonts,wasm}/` so Chinese/Japanese/Korean and
 * scanned PDFs render reliably offline and in mainland China without external CDNs.
 */
function pdfjsAssetsPlugin(): Plugin {
  const workerSrcPath = path.resolve(
    import.meta.dirname,
    'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'
  );
  const assetGroups = [
    { route: '/pdfjs-assets/cmaps', src: 'node_modules/pdfjs-dist/cmaps', dest: 'dist/pdfjs-assets/cmaps' },
    {
      route: '/pdfjs-assets/standard_fonts',
      src: 'node_modules/pdfjs-dist/standard_fonts',
      dest: 'dist/pdfjs-assets/standard_fonts',
    },
    { route: '/pdfjs-assets/wasm', src: 'node_modules/pdfjs-dist/wasm', dest: 'dist/pdfjs-assets/wasm' },
  ].map((g) => ({
    route: g.route,
    srcDir: path.resolve(import.meta.dirname, g.src),
    destDir: path.resolve(import.meta.dirname, g.dest),
  }));

  const mimeFor = (target: string): string => {
    if (target.endsWith('.wasm')) return 'application/wasm';
    if (target.endsWith('.mjs') || target.endsWith('.js')) return 'application/javascript';
    if (target.endsWith('.ttf')) return 'font/ttf';
    if (target.endsWith('.pfb') || target.endsWith('.bcmap')) return 'application/octet-stream';
    return 'application/octet-stream';
  };

  return {
    name: 'ohmymarkdown-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs-assets/pdf.worker.min.js', (_req, res, next) => {
        if (!fs.existsSync(workerSrcPath)) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(workerSrcPath).pipe(res);
      });
      for (const group of assetGroups) {
        server.middlewares.use(group.route, (req, res, next) => {
          const rel = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, '');
          const target = path.resolve(group.srcDir, rel);
          if (
            !target.startsWith(group.srcDir) ||
            !fs.existsSync(target) ||
            fs.statSync(target).isDirectory()
          ) {
            next();
            return;
          }
          res.setHeader('Content-Type', mimeFor(target));
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          fs.createReadStream(target).pipe(res);
        });
      }
    },
    closeBundle() {
      const workerDestDir = path.resolve(import.meta.dirname, 'dist/pdfjs-assets');
      if (fs.existsSync(workerSrcPath)) {
        fs.mkdirSync(workerDestDir, { recursive: true });
        // Emit with `.js` extension so even nginx 1.18 (lacking `.mjs` MIME) serves it as application/javascript
        fs.copyFileSync(workerSrcPath, path.join(workerDestDir, 'pdf.worker.min.js'));
      }
      for (const group of assetGroups) {
        if (!fs.existsSync(group.srcDir)) continue;
        fs.mkdirSync(group.destDir, { recursive: true });
        fs.cpSync(group.srcDir, group.destDir, { recursive: true, force: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    excalidrawAssetsPlugin(),
    pdfjsAssetsPlugin(),
    pptxPreviewSafariFixPlugin(),
  ],
  optimizeDeps: {
    exclude: ['@office-kit/pptx-editor', '@office-kit/pptx-preview'],
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:18100',
        changeOrigin: true,
      },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rolldownOptions: {
      output: {
        // Explicit Rolldown codeSplitting groups ensure heavy on-demand libraries
        // (mermaid 3MB, prettier 2.3MB, pptxgenjs, unified/remark/rehype) stay
        // strictly lazy and NEVER leak shared helpers like dompurify into mermaid-vendor.
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              priority: 40,
              test: /node_modules\/(react|react-dom|scheduler|react-error-boundary)\//,
            },
            {
              name: 'dompurify-vendor',
              priority: 38,
              test: /node_modules\/dompurify\//,
            },
            {
              name: 'codemirror-vendor',
              priority: 35,
              // Keep ONLY core CodeMirror + Markdown parser in initial bundle;
              // allow @codemirror/language-data's 100+ fenced code block grammars
              // (@codemirror/lang-*, @codemirror/legacy-modes, @lezer/*) to stay lazy!
              test: /node_modules\/(@codemirror\/(state|view|commands|language|language-data|lang-markdown|autocomplete|search)|@lezer\/(common|highlight|markdown|lr)|style-mod|w3c-keyname|crelt)\//,
            },
            {
              name: 'katex-vendor',
              priority: 34,
              test: /node_modules\/katex\//,
            },
            {
              name: 'ui-vendor',
              priority: 32,
              test: /node_modules\/(@phosphor-icons|radix-ui|@radix-ui|motion|framer-motion|@floating-ui|@headless-tree|vaul|sonner|cmdk|zustand|idb|fflate|clsx|class-variance-authority|tailwind-merge)\//,
            },
            {
              name: 'markdown-export-vendor',
              priority: 30,
              test: /node_modules\/(unified|remark|rehype|micromark|mdast|hast|unist|vfile|property-information|comma-separated-tokens|space-separated-tokens|decode-named-character-reference|character-entities)/,
            },
            {
              name: 'prettier-vendor',
              priority: 28,
              test: /node_modules\/prettier\//,
            },
            {
              name: 'pptx-preview-vendor',
              priority: 27,
              test: /node_modules\/(pptx-preview|echarts|zrender|lodash|uuid|tslib)\//,
            },
            {
              name: 'pdfjs-vendor',
              priority: 26.9,
              test: /node_modules\/pdfjs-dist\//,
            },
            {
              name: 'pptx-editor-vendor',
              priority: 26.8,
              test: /(node_modules\/@office-kit\/|src\/features\/office\/pptxPreviewShim\.ts)/,
            },
            {
              name: 'docx-preview-vendor',
              priority: 26.6,
              test: /node_modules\/docx-preview\//,
            },
            {
              name: 'docx-editor-vendor',
              priority: 26.4,
              test: /node_modules\/(@eigenpal\/docx-editor-|prosemirror-|docxtemplater|pizzip|xml-js)\//,
            },
            {
              name: 'exceljs-vendor',
              priority: 26.2,
              test: /node_modules\/exceljs\//,
            },
            {
              name: 'univer-vendor',
              priority: 26.1,
              test: /node_modules\/(@univerjs|@wendellhu\/redi|rxjs)\//,
            },
            {
              name: 'pptx-vendor',
              priority: 26,
              test: /node_modules\/(pptxgenjs|jszip)\//,
            },
            {
              name: 'excalidraw-vendor',
              priority: 25,
              test: /node_modules\/(@excalidraw|roughjs|perfect-freehand|points-on-curve|jotai|jotai-scope|pica|pako|open-color|png-chunk|fractional-indexing|fuzzy|browser-fs-access|tunnel-rat)\//,
            },
            {
              name: 'monaco-vendor',
              priority: 24.5,
              test: /node_modules\/monaco-editor\//,
            },
            {
              name: 'mermaid-vendor',
              priority: 24,
              test: /node_modules\/(mermaid|cytoscape|d3|dagre|elkjs|khroma|stylis|dayjs|chevrotain|langium|lodash-es)/,
            },
          ],
        },
      },
    },
  },
});
