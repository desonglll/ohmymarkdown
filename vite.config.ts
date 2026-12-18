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

export default defineConfig({
  plugins: [react(), tailwindcss(), excalidrawAssetsPlugin(), pptxPreviewSafariFixPlugin()],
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
