import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
              test: /node_modules\/(@phosphor-icons|radix-ui|@radix-ui|motion|framer-motion|@floating-ui|@headless-tree|vaul|sonner|cmdk|zustand|idb|fflate)\//,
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
              name: 'pptx-vendor',
              priority: 26,
              test: /node_modules\/(pptxgenjs|jszip)\//,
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
