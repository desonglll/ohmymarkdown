<div align="center">

<img src="docs/banner.svg" alt="OhMyMarkdown Banner" width="100%" />

<br />

<h3>The open-source, self-hosted Markdown studio that brings Typora's effortless Live Preview, authentic Emacs keybindings, real-time Markdown-to-PPT slides, per-user Git history, and a standard AI MCP server together on the Web.</h3>

<p>
  <strong>English</strong> ·
  <a href="README.zh-CN.md"><strong>简体中文</strong></a>
</p>

<p>
  <a href="https://md.sd-machine.online"><strong>Live Demo</strong></a> ·
  <a href="#design-philosophy"><strong>Design Philosophy</strong></a> ·
  <a href="#document--workspace-structure"><strong>Document Structure</strong></a> ·
  <a href="#quick-start-60-seconds"><strong>Quick Start</strong></a> ·
  <a href="#connect-ai-agents-via-mcp"><strong>MCP for AI</strong></a> ·
  <a href="#architecture"><strong>Architecture</strong></a> ·
  <a href="CONTRIBUTING.md"><strong>Contributing</strong></a>
</p>

<p>
  <a href="https://github.com/desonglll/ohmymarkdown/stargazers"><img src="https://img.shields.io/github/stars/desonglll/ohmymarkdown?style=flat-square&logo=github&color=e11d48" alt="GitHub Stars" /></a>
  <a href="https://github.com/desonglll/ohmymarkdown/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/desonglll/ohmymarkdown/ci.yml?branch=main&style=flat-square&label=CI" alt="CI Status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/React-19-61dafb?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/Vite-8-646cff?style=flat-square&logo=vite&logoColor=white" alt="Vite 8" />
  <img src="https://img.shields.io/badge/Bun-1.3-f9f1e1?style=flat-square&logo=bun&logoColor=black" alt="Bun 1.3" />
  <img src="https://img.shields.io/badge/CodeMirror-6-d30707?style=flat-square&logo=codemirror&logoColor=white" alt="CodeMirror 6" />
  <img src="https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20OAuth%202.1-10b981?style=flat-square" alt="MCP Ready" />
  <img src="https://img.shields.io/badge/Tests-199%2B%20passing-22c55e?style=flat-square" alt="199+ Tests Passing" />
</p>

</div>

---

## Why OhMyMarkdown?

Most web Markdown editors force a painful trade-off: clunky side-by-side split panes, proprietary non-Markdown block storage, no real keyboard ergonomics, or zero AI/Git integration.

**OhMyMarkdown** is built from the ground up with a **2026 web stack** so your `.md` files stay 100% pure, portable Markdown while giving you a desktop-class writing, presenting, syncing, and AI-connected workspace in any browser (desktop & mobile).

| Capability | OhMyMarkdown | Typora | Notion | Obsidian |
| :--- | :---: | :---: | :---: | :---: |
| **Web & 100% Mobile Touch Support** | Yes (PWA + Offline) | Desktop only | Yes | App required |
| **Seamless Inline Live Preview (No Split Pane)** | Yes | Yes | Block-based | Yes |
| **Full Emacs Keybindings + Kill Ring + `M-x`** | Yes | No | No | Plugin |
| **Real-Time Markdown → Live PPT Sidebar & `.pptx` Export** | Yes | No | No | Plugin |
| **Native MCP Server (OAuth 2.1 + PKCE + Bearer)** | Yes | No | Separate | Plugin |
| **Per-User Git Repo + 3-Way Merge + OSS Sync** | Yes | No | Proprietary | Paid / Plugin |
| **100% Open Source & Single-Binary Self-Hosted** | Yes (MIT) | Paid | Closed | Closed |

---

## Design Philosophy

Every feature in **OhMyMarkdown** follows seven deliberate engineering & product principles — never bolted-on gimmicks:

1. **Plain Text as the Single Source of Truth (Zero Lock-In)**
   Documents, YAML frontmatter, margin notes, "To Learn" study bookmarks, Concept Vault cards, and `[[Wiki-Links]]` are all persisted as **100% standard, human-readable `.md` files** backed by real Git repositories. Export your workspace at any time into Obsidian, VS Code, GitHub, Hugo, or Hexo without losing a single link or annotation.
2. **Two-Layer Knowledge Architecture: Clean Trees + Atomic Concept Graph**
   Inspired by **Zettelkasten** and **Evergreen Notes**, OhMyMarkdown separates *narrative hierarchy* from *atomic concept definitions*:
   - Your **Files (`文件`)** tree stays calm and uncluttered, with cloud-synced **Pinned** and **Favorites** shelves for instant access.
   - Deep concept explanations (e.g., `Softmax`, `Prefix Caching`) live in a dedicated **Concept Vault (`概念空间`)** with full Markdown + KaTeX + Mermaid support, linked bidirectionally across notes via standard `[[Concept]]` pills, hover preview cards, a side-by-side editor drawer, and automatic **Backlinks**.
3. **Closed-Loop Active Learning**
   Encounter an unfamiliar term while reading → mark it as **"To Learn" (`我不懂的东西`)** → search via `Google / Perplexity / 秘塔 AI / 百度` or copy a 1-click AI learning prompt → extract your explanation & equations into a reusable **Concept Card** (auto-converting the term above into `[[Concept]]`) → check **"Understood"** while keeping the permanent concept link in your note.
4. **Quiet Flow & Progressive Disclosure**
   - Zero layout jump and zero scroll flicker: syntax markers stay out of sight until you actively edit them, and direct clicks on `[[Concept]]` keep the inline pill crisp while opening the side drawer.
   - **Restrained Floating Chrome**: desktop double/triple-click stays silent until the mouse actually moves (so quick typing/deleting never triggers noisy pop-ups); narrow desktop splits use compact floating popovers instead of full-screen modal backdrops.
5. **Linguistic & Structural Intelligence Over Brittle Regex Hacks**
   - **4-Stage Hybrid CJK/English Word Segmentation**: combines Unicode UAX #24 script partitioning, browser ICU (`Intl.Segmenter`), Viterbi DAG-DP domain lexicon, and Bouma (2009) NPMI + Shannon branching entropy document-adaptive OOV discovery.
   - **Sequence-Consensus List Engine**: multi-script numeral decoders (Arabic, Chinese `一..九百九十九`, Roman, Unicode circled `①..㊿`, enclosed `(1)`/`（一）`, pasted bullets) paired with cross-line monotonicity scoring — heals `1.Transformer` or accidentally doubled `1. 1.Transformer` cleanly while strictly protecting `3.14`, `2026年`, `3D`, and `A. Einstein`.
6. **Keyboard Ergonomics + 100% Mobile Touch Parity**
   Full Emacs Kill Ring / Mark / `M-x`, cross-OS Typora shortcuts, `/` Slash Commands, and `⌘⇧F` full-text workspace search — balanced with native Vaul bottom drawers, keyboard-docked mobile formatting bar, and touch-safe viewport geometry.
7. **Offline-First Durability, Performance & AI-Native Openness**
   IndexedDB offline WAL + 3-way Git merge + SSE real-time sync + lazy-loaded heavy engines (Mermaid, Prettier, PptxGenJS, 100+ language grammars loaded strictly on demand) + native **Streamable HTTP MCP (OAuth 2.1 PKCE)** so AI agents collaborate on the exact same Markdown files.

---

## Document & Workspace Structure

### 1. Logical Workspace Organization
```text
Workspace (Isolated Per User)
├── 📌 Pinned & ⭐ Favorites        # Cloud-synced quick-access shelves (stored in preferences.json)
├── Guides/                        # Clean nested folder hierarchy (shown in "Files" tab)
│   └── Welcome.md
├── Notes/
│   ├── AI Agent.md                # References [[Softmax]] & [[Attention]] inline
│   └── Engineering/
│       └── LLM Infra.md           # Reuses the exact same [[Softmax]] Concept Card
└── _subpages/                     # Dedicated Concept Vault (hidden from Files tree, managed in "Concepts" tab)
    ├── Softmax.md                 # Full Markdown + KaTeX + YAML `type: subpage` + automatic Backlinks
    └── Attention.md
```

### 2. Anatomy of a Portable `.md` Document
Every file remains 100% valid CommonMark/GFM across all Markdown tools:
```markdown
---
title: AI Agent
date: 2026-12-16 14:10:00
updated: 2026-12-16 15:20:00
tags:
  - AI
  - LLM
---

## Activation Functions

Multi-class: [[Softmax]]

$$
\text{Attention}(Q, K, V) = \text{softmax}\left(\frac{QK^T}{\sqrt{d_k}}\right)V
$$

---

<!-- Next PPT slide starts cleanly after `---` -->

<!-- typomark-notes:v1 [...] -->
```
- **YAML Frontmatter**: edited visually via the header form; Concept Cards add `type: subpage`, `parent`, and `parentId`.
- **Body**: pure Markdown + KaTeX + Mermaid + `[[Concept]]` / `[[Concept|Alias]]` wiki-links + `---` slide breaks.
- **Annotations**: Margin Notes and "To Learn" bookmarks are tucked inside a standard HTML comment at EOF (`<!-- typomark-notes:v1 ... -->`), invisible in GitHub/Typora/Obsidian and automatically stripped on HTML/PPT export.

### 3. Codebase & Durable Storage Layout
```text
ohmymarkdown/
├── src/
│   ├── components/                # TyporaEditor, Sidebar (Files & Concept Vault), SubpageDrawer,
│   │                              # LivePptSidebar, PresentationView, GlobalSearchModal, SlashCommandMenu
│   ├── editor/
│   │   ├── livePreview/           # CM6 block widgets, inline preview, [[Wiki-Links]], scroll navigation
│   │   ├── keymaps/               # Typora + Emacs engine, list outliner, smartListConvert, smartPaste
│   │   ├── wordSegmentation/      # 4-stage hybrid CJK/English/Markdown word segmentation
│   │   ├── subpages/              # Pure Concept Vault graph model, [[Wiki-Link]] parser & backlinks
│   │   ├── notes/                 # Margin notes & "To Learn" bookmark persistence + CM6 decorations
│   │   ├── frontmatter/           # Standard YAML frontmatter parser/serializer
│   │   ├── format/                # Official Prettier engine + cursor-preserving minimal diff + CJK spacing
│   │   ├── slides/                # Markdown-to-PPT parser, live renderer & PptxGenJS exporter
│   │   └── export/                # Unified remark/rehype/KaTeX/DOMPurify HTML exporter
│   └── store/                     # Zustand workspace store, IndexedDB offline WAL & cloudSync SSE client
├── server/
│   ├── index.ts                   # Bun HTTP + SSE + static SPA + REST API entry
│   ├── storage.ts                 # Durable WAL + Aliyun OSS REST v1 sync + preferences
│   ├── gitHistory.ts              # Per-user isolated Git repos, 3-way merge & repo.bundle backups
│   ├── mcpServer.ts               # Standard MCP Streamable HTTP + OAuth 2.1 PKCE server
│   └── backupService.ts           # Scheduled OSS backups & SHA-256 verified full-system export/import
└── public/sw.js                   # Offline-first PWA Service Worker (no-cache HTML + LRU hashed assets)
```

On the server / Aliyun OSS, each user workspace is strictly isolated:
```text
<OSS_PREFIX>/
├── _auth/                         # Users, RBAC, revoked sessions & scoped API/MCP tokens
├── _backups/                      # Scheduled & on-demand SHA-256 verified full-system ZIP snapshots
└── workspaces/<workspaceId>/
    ├── index.json                 # Workspace manifest (documents, folders, tags, soft-delete trash)
    ├── preferences.json           # Cloud-synced theme, fonts, layout, pinned & favorite doc IDs
    ├── docs/<docId>/
    │   ├── current.md             # Latest canonical Markdown snapshot
    │   └── revisions/             # Timestamped content-deduplicated revision history
    └── git/repo.bundle            # Portable per-user Git repository archive
```

---

## Key Features

### 1. Seamless Typora-Grade Live Preview (100% Markdown)
Write directly in rendered prose — syntax markers stay hidden until your cursor enters the span, with zero layout jump and zero scroll flicker.
- **Full CommonMark + GFM + Extended Syntax**: interactive GFM tables (add/remove/align rows & columns inline), task lists, GitHub Callouts (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`), footnotes, `[TOC]`, `==highlights==`, `~sub~`, `^sup^`, `<kbd>`, emoji shortcodes, and fenced code blocks.
- **Math & Diagrams**: inline `$...$` and display `$$...$$` **KaTeX** equations, plus live **Mermaid v11** diagrams (flowcharts, sequence, ER, class, state, Gantt, mindmap).
- **Visual YAML Frontmatter Editor**: edit `title`, `date`, `updated`, `tags`, `author`, `description`, `draft`, and custom properties in a clean form while writing standard YAML frontmatter underneath.
- **Feishu / Google Docs Style Inline Margin Notes**: select any phrase to attach color-coded margin comments right in the whitespace beside the document — persisted cleanly in the Markdown file without breaking other parsers.
- **Inline-Editable Document Title + In-Document Outline, "To Learn" & Concept Vault Rail**: filename renders as an inline-editable H1 header bidirectionally synced with YAML frontmatter, paired with collapsible floating **Outline**, **"To Learn"** (with `Google / Perplexity / 秘塔 AI / 百度` search + 1-click AI prompt), and **Concept Cards** panels.
- **Atomic Concept Vault & Bidirectional `[[Wiki-Links]]`**: manage reusable Markdown + KaTeX concept cards in a dedicated **Concepts (`概念空间`)** sidebar tab without cluttering your folder tree — with inline clickable `[[Concept]]` pills, rendered hover preview popovers, 1-click selection extraction, a resizable side-by-side Concept Editor Drawer, and automatic **Backlinks**.
- **Pinned & Favorites Quick Access**: pin important notes to the top of every folder and star any document or concept card into a cloud-synced **Favorites** shelf across Sidebar, Document Header, and Context Menu.
- **4-Stage Hybrid CJK / English / Markdown Word Segmentation**: precision double-click, double-click-drag, and `Option/Ctrl+Arrow` word selection powered by Unicode UAX #24 script partitioning, browser ICU (`Intl.Segmenter`), Viterbi DAG-DP domain lexicon, and Bouma (2009) NPMI + Shannon Entropy document-adaptive OOV discovery.
- **VSCode-Grade Nested File Explorer, Slash Commands (`/`) & Global Full-Text Search (`⌘⇧F`)**: powered by `@headless-tree/react`, `@floating-ui/react`, and `motion` spring animations — multi-level subfolders, batch drag-and-drop, `F2` rename, Notion-style `/` block insertion, instant regex-capable cross-document search, and smart selection toolbar (deferred on desktop multi-click until mouse moves).
- **Drag-and-Drop Media Direct to OSS**: drop or paste images/files — images are auto-compressed client-side to `<= 200 KB` and uploaded directly to a dedicated OSS media bucket via temporary presigned PUT URLs (zero backend traffic proxy).

### 2. Real Emacs Keybindings & Cross-OS Shortcuts
Built for keyboard-first thinkers who refuse to leave the home row:
- **Authentic Emacs Engine**: full Kill Ring (`C-k`, `C-w`, `M-w`, `C-y`, `M-y`), Mark & Region (`C-Space`), universal argument (`C-u`), `C-x` prefix chords (`C-x C-s`, `C-x b`, `C-x h`, `C-x u`), incremental search (`C-s` / `C-r`), interactive query-replace (`M-%`), goto-line (`M-g g`), and **`M-x` Command Palette** with live status-bar minibuffer.
- **Full Typora Shortcuts + OS Adaptation**: automatic macOS (`⌘`) / Windows & Linux (`Ctrl`) normalization so browser-reserved keys never get in your way.
- **Smart Outliner & List Engine**: Mubu/Typora-style `Enter` / `Tab` / `Shift+Tab` / `Backspace` list mechanics, clickable ordered-list numbering popover (*Restart at 1* / *Continue previous list* / *Custom start*), plus collapsible nested list folding.

### 3. Real-Time Markdown-to-PPT Studio
Turn any Markdown document into a presentation while you type:
- **Live Split PPT Sidebar**: edit Markdown on the left and watch slide pagination update in real time on the right.
- **Smart Slide Breaks**: split slides manually with `---` or click the hover **Slide-Break Flag** between any two lines to insert/remove a page break instantly; optional automatic heading-level splitting.
- **Fullscreen Presenter Mode**: keyboard & swipe navigation, slide overview grid, speaker progress bar, and theme-matched typography.
- **One-Click Multi-Format Export**: export decks to native **PowerPoint (`.pptx`)** via PptxGenJS, **Standalone HTML Slides**, or **Print-Ready PDF**, alongside `.md`, clean HTML, and workspace `.zip` bundles.

### 4. VSCode-Grade Prettier Formatting
- Powered by the official **Prettier** engine (`markdown`, `typescript`, `babel`, `html`, `css`, `yaml`).
- **Exact Cursor & Viewport Preservation**: applies minimal text hunks so formatting never jumps you back to line 1.
- **CJK-Latin Spacing ("盘古之白")**: smart spacing between CJK and Latin/digits while strictly protecting code blocks, inline math, URLs, and YAML frontmatter.

### 5. Offline-First Cloud Sync, Per-User Git History & Aliyun OSS
- **Edit Offline, Sync Automatically**: IndexedDB document cache + offline outbox queue; reconnects seamlessly with **3-way Git merge** and non-destructive conflict snapshots (zero data loss).
- **Real-Time Multi-Device Sync**: Server-Sent Events (SSE) push document updates, folder/tag changes, and user preferences across all open tabs and devices instantaneously.
- **Per-User Isolated Git Repositories**: every user gets an independent Git repository backed up as portable `repo.bundle` archives on OSS — browse full commit diffs, restore any historical commit in one click, or export your entire workspace as a real `.git` repository archive.
- **Cloud-Persisted Personal Preferences**: your theme, fonts, typography, language, layout widths, and custom top-bar motivational motto follow your account across every browser automatically.

### 6. Native MCP Server for AI Agents
Connect **Claude Desktop**, **Cursor**, **Windsurf**, **Codex**, or any MCP-compatible AI agent directly to your personal Markdown workspace using the official **Model Context Protocol (Streamable HTTP)**:
- Full **OAuth 2.1 + PKCE** with RFC 9728 / RFC 8414 metadata discovery, plus scoped **Personal Access Tokens (`read`, `write`, `export`)**.
- **12 Built-in MCP Tools**: `list_documents`, `get_document`, `search_documents`, `create_document`, `update_document`, `append_to_document`, `delete_document`, `list_folders`, `create_folder`, `list_tags`, `set_document_tags`, `create_export_zip`.
- **MCP Resources & Prompts**: `summarize_document`, `organize_tags`, `polish_markdown`, plus live workspace document resources.

### 7. Multi-User Auth, Scheduled OSS Backups & Full-System Recovery
- **Multi-User RBAC & Hardened Security**: scrypt password hashing, HMAC-signed `HttpOnly` sessions with instant server-side revocation, CSRF & CORS enforcement, per-IP rate limiting, SVG/HTML asset sandboxing, and strict per-user workspace isolation.
- **Admin Scheduled Backups to OSS**: configurable daily / every-6h / every-12h / weekly / custom-interval snapshots with automatic retention pruning.
- **Full-System Export & Verified Restore**: export the entire system (all users, tokens, configs, OSS workspaces, revisions, assets & Git bundles) into a **SHA-256 verified ZIP** (`GET /api/v1/admin/system/export`), and restore onto any instance in `replace` or `merge` mode (`POST /api/v1/admin/system/import`) with automatic pre-restore safety backup and live memory hot-reload — zero downtime.

### 8. Editorial Polish & 100% Mobile Support
- **5 Classic Typora Themes**: `GitHub`, `Newsprint`, `Night`, `Vue`, and `Gothic` — plus Focus Mode, Typewriter Mode, and Source Code Mode.
- **Web Font Studio**: curated CJK, Latin serif/sans, and monospace presets loaded directly from CDN mirrors (zero server bandwidth) plus custom CSS font URLs and optional Chinese two-character paragraph indent.
- **First-Class Mobile Experience**: touch-friendly drawers (Vaul), floating selection bubble toolbar, keyboard-docked Markdown quick toolbar, edge-swipe sidebar, and zero iOS zoom traps.
- **i18n**: built-in `English`, `简体中文`, and `日本語`.

---

## Architecture

```mermaid
flowchart LR
  subgraph Client["Web & Mobile PWA (React 19 · Vite 8 · CodeMirror 6 · Tailwind v4)"]
    UI["Typora Live Preview + Emacs + Live PPT + Margin Notes"]
    IDB["IndexedDB Cache & Offline Outbox"]
    UI <--> IDB
  end

  subgraph Server["Single-Binary Bun 1.3 Server"]
    API["REST API + RBAC Auth + Preferences"]
    SSE["Real-Time SSE Hub"]
    MCP["Standard MCP Server\n(Streamable HTTP + OAuth 2.1)"]
    WAL["Durable Local WAL + Per-User Git Repos"]
    BKP["Scheduled OSS Backup & Full-System Export/Import"]
    API --> WAL
    MCP --> WAL
    WAL --> SSE
    BKP --> WAL
  end

  subgraph Cloud["Object Storage (Aliyun OSS / Local Fallback)"]
    OSS1["Workspace Bucket\n(docs, revisions, git bundles, backups, prefs)"]
    OSS2["Dedicated Media Bucket\n(Presigned Direct PUT / Direct Read)"]
  end

  Client <-->|"HTTPS REST + SSE"| API
  Client <-->|"Direct Presigned Upload"| OSS2
  AI["Claude / Cursor / AI Agents"] <-->|"MCP + OAuth 2.1 / Bearer"| MCP
  WAL <-->|"Write-Ahead + Retry Queue"| OSS1
  BKP <-->|"SHA-256 Verified ZIP Snapshots"| OSS1
```

---

## Quick Start (60 Seconds)

### Option A — One-Command Docker Self-Hosting (Recommended)
Run the all-in-one container (serves both the built Vite frontend and the Bun + Git + MCP backend on port `18100`, with zero Nginx configuration required):

```bash
git clone https://github.com/desonglll/ohmymarkdown.git
cd ohmymarkdown
docker compose up -d
```

Open `http://localhost:18100`. The **first user you register automatically becomes the workspace Admin**. All data persists in the `ohmymarkdown_data` Docker volume (or set optional `ALIYUN_OSS_*` env vars in `.env` for cloud durability).

### Option B — Local Development (Bun >= 1.2)
Works out of the box with local disk storage — **Aliyun OSS is completely optional**!

```bash
git clone https://github.com/desonglll/ohmymarkdown.git
cd ohmymarkdown
bun install

# Terminal 1 — Backend API, Git history, SSE & MCP server (:18100)
bun run server/index.ts

# Terminal 2 — Frontend Vite 8 dev server (proxies /api and /mcp automatically)
bun run dev
```

Open `http://localhost:5173`.

### Option C — Single Standalone Binary Production Build
Compile the entire backend into one zero-dependency executable and build the static frontend:

```bash
# Build frontend -> dist/
bun run build

# Compile standalone Linux x64 (or omit --target for current OS) server binary
bun build server/index.ts --compile --target=bun-linux-x64 --outfile=dist-server/ohmymarkdown-server

# Run in production
cp .env.example .env
# Edit .env with your SESSION_SECRET and optional OSS credentials
./dist-server/ohmymarkdown-server
```

Serve `dist/` with Nginx or Caddy and reverse-proxy `/api/`, `/mcp`, `/oauth/`, and `/.well-known/oauth-` to `http://127.0.0.1:18100` (disable proxy buffering on `/api/v1/events` and `/mcp` for SSE).

### 4. Run Tests
```bash
bun run typecheck
bun test
```

---

## Connect AI Agents via MCP

1. Sign in to OhMyMarkdown, open **Account → API & MCP Tokens**, and generate a scoped Personal Access Token (`omm_...` / `tm_...`), **or** connect directly using standard OAuth 2.1 PKCE discovery.
2. Add OhMyMarkdown to **Claude Desktop**, **Cursor**, or any MCP client:

```json
{
  "mcpServers": {
    "ohmymarkdown": {
      "url": "https://your-domain.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_PERSONAL_ACCESS_TOKEN"
      }
    }
  }
}
```

Your AI agent can now search your notes, read documents, create/append Markdown, organize folders & tags, and trigger ZIP exports — strictly scoped to your isolated workspace.

---

## Configuration

Copy [`.env.example`](.env.example) to `.env`. Without OSS credentials, OhMyMarkdown automatically runs in durable local-disk mode under `DATA_DIR`.

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `PORT` | No | `18100` | HTTP listen port |
| `HOST` | No | `0.0.0.0` | Bind address |
| `DATA_DIR` | No | `./server/.data` | Local WAL, auth, Git repos & backup mirror directory |
| `SESSION_SECRET` | Recommended | Auto-generated | High-entropy secret (>= 32 chars) for HMAC session signing |
| `ALLOWED_ORIGINS` | No | Same-origin | Comma-separated allowed CORS origins |
| `OSS_ENDPOINT` | Optional | — | Aliyun OSS endpoint (e.g. `oss-cn-shanghai.aliyuncs.com`) |
| `OSS_BUCKET` | Optional | — | Primary OSS bucket for workspaces, Git bundles, prefs & backups |
| `OSS_ACCESS_KEY_ID` | Optional | — | Aliyun OSS Access Key ID |
| `OSS_ACCESS_KEY_SECRET` | Optional | — | Aliyun OSS Access Key Secret |
| `OSS_PREFIX` | Optional | `md-online` | Object key namespace inside the primary bucket |
| `OSS_MEDIA_BUCKET` | Optional | — | Dedicated OSS bucket for client-side direct image/file uploads |
| `OSS_MEDIA_ENDPOINT` | Optional | `OSS_ENDPOINT` | Endpoint for the dedicated media bucket |
| `OSS_MEDIA_PUBLIC` | Optional | `false` | Set `true` if media bucket allows public direct reads |

---

<details>
<summary><strong>Keyboard Shortcuts Cheat Sheet (Typora + Emacs)</strong></summary>

| Action | macOS | Windows / Linux | Emacs |
| :--- | :--- | :--- | :--- |
| Command Palette | `⌘⇧P` | `Ctrl+Shift+P` | `M-x` |
| Save & Sync | `⌘S` | `Ctrl+S` | `C-x C-s` |
| Format Document (Prettier) | `⌥⇧F` | `Alt+Shift+F` | — |
| Toggle Source Mode | `⌘/` | `Ctrl+/` | — |
| Toggle Live PPT Sidebar | `⌘⇧E` | `Ctrl+Shift+E` | — |
| Focus Mode / Typewriter Mode | `F8` / `F9` | `F8` / `F9` | — |
| Heading 1–6 / Paragraph | `⌘1`–`⌘6` / `⌘0` | `Ctrl+1`–`Ctrl+6` / `Ctrl+0` | — |
| Bold / Italic / Code / Highlight | `⌘B` / `⌘I` / `⌘\`` / `⌘⇧H` | `Ctrl+B` / `Ctrl+I` / `Ctrl+\`` / `Ctrl+Shift+H` | — |
| Incremental Search / Replace | `⌘F` / `⌘⌥F` | `Ctrl+F` / `Ctrl+H` | `C-s` / `C-r` / `M-%` |
| Kill Line / Yank / Cycle Kill Ring | — | — | `C-k` / `C-y` / `M-y` |
| Set Mark / Kill Region / Copy Region | — | — | `C-Space` / `C-w` / `M-w` |
| Goto Line / Switch Document | — | — | `M-g g` / `C-x b` |

</details>

<details>
<summary><strong>Admin Disaster Recovery & Full-System API</strong></summary>

All `/api/v1/admin/*` endpoints require an authenticated Admin session (`Cache-Control: no-store`):

- `GET /api/v1/admin/system/export` — Stream a SHA-256 verified ZIP containing all users, tokens, configs, backup settings, and every OSS/WAL workspace (docs, revisions, assets, Git bundles).
- `POST /api/v1/admin/system/import` — Verify every file checksum, auto-create a pre-restore safety snapshot on OSS, restore to local disk + OSS in `replace` or `merge` mode, and hot-reload live server memory without restart.
- `GET /api/v1/admin/backups` / `PATCH /api/v1/admin/backups/config` / `POST /api/v1/admin/backups/run` / `POST /api/v1/admin/backups/:id/restore` — Manage scheduled OSS backups and one-click point-in-time recovery.

</details>

---

## Tech Stack

- **Frontend**: React 19, TypeScript 5.9, Vite 8, Tailwind CSS v4, CodeMirror 6, Radix UI, Vaul, cmdk, Zustand, Phosphor Icons
- **Markdown & Media**: unified / remark / rehype, KaTeX, Mermaid v11, Prettier v3, PptxGenJS v4, DOMPurify, fflate, idb
- **Backend**: Bun 1.3 native HTTP + SSE server, zero-dependency Aliyun OSS REST v1 signer, per-user Git CLI engine, Streamable HTTP MCP + OAuth 2.1 PKCE server

---

## Contributing

Contributions, feature ideas, and bug reports are warmly welcome!
1. Fork the repository
2. Create your feature branch (`git checkout -b feat/amazing-feature`)
3. Run `bun run typecheck && bun test` to verify all 199+ tests pass
4. Open a Pull Request

---

## License

Released under the [MIT License](LICENSE).

<div align="center">
  <br />
  <strong>If OhMyMarkdown helps you write, think, or present better — consider giving it a ⭐ on GitHub!</strong>
</div>
