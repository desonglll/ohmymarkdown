# Contributing to OhMyMarkdown

Thank you for your interest in contributing to **OhMyMarkdown**!

## Development Setup

Requirements: **Bun >= 1.2** and **Git**.

```bash
git clone https://github.com/desonglll/ohmymarkdown.git
cd ohmymarkdown
bun install
```

Run backend + frontend in two terminals:

```bash
# Terminal 1 — API, Git History, SSE & MCP server (http://127.0.0.1:18100)
bun run server/index.ts

# Terminal 2 — Vite dev server with HMR (http://localhost:5173)
bun run dev
```

## Engineering Guidelines

1. **Keep the initial bundle lean**: Heavy optional modules (exporters, modal panels, diagram renderers) should stay behind dynamic `import()` / `React.lazy`. CI enforces that `mermaid-vendor`, `prettier-vendor`, `pptx-vendor`, and `markdown-export-vendor` never leak into `dist/index.html`.
2. **CodeMirror 6 invariants**: Keep `.cm-editor .cm-content > *` margins at `0` so CodeMirror's line-height measurement stays exact, and avoid dynamic vertical padding shifts on active lines.
3. **Prefer battle-tested primitives**: Reuse existing Radix UI (`src/components/ui`), `@phosphor-icons/react`, `@floating-ui/react`, `@headless-tree/react`, `motion`, and `react-error-boundary` instead of hand-rolling complex UI plumbing.
4. **Tests & types**: Every PR must pass:
   ```bash
   bun run typecheck
   bun test
   bun run build
   ```

## Pull Request Process

1. Fork the repository and create a descriptive branch (`feat/...` or `fix/...`).
2. Keep commits focused and well-scoped.
3. Add or update unit/integration tests for any new behavior or bug fix.
4. Open a PR using the repository PR template.
