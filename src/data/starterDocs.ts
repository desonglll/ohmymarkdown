import type { MarkdownDocument } from '../types';

export const STARTER_WELCOME_ID = 'starter-welcome-showcase';
export const STARTER_EMACS_ID = 'starter-emacs-typora-guide';

const WELCOME_CONTENT = `---
title: Welcome & 100% Markdown Showcase
author: TypoMark Studio
tags: [markdown, typora, latex, mermaid, emacs, showcase]
date: 2026-12-15
---

# Welcome to TypoMark :sparkles:

TypoMark is a **seamless live-preview Markdown editor** inspired by Typora, engineered for the modern web with full CommonMark + GFM + Math + Mermaid + Emacs keybinding support. Move your cursor onto any formatted element to reveal its raw Markdown syntax, or click away to watch it snap back into crisp typography. :rocket:

[TOC]

## 1. Headings Hierarchy (H1–H6)

Below is a demonstration of all six Markdown heading levels so you can inspect the live **Outline** in the left sidebar and jump directly to any section:

### Level 3 Heading — Typography & Rhythm

#### Level 4 Heading — Subsection Detail

##### Level 5 Heading — Fine-Grained Annotation

###### Level 6 Heading — Deepest Outline Node

---

## 2. Rich Inline Formatting :memo:

TypoMark renders inline styles instantaneously as you type:

- **Bold text** with \`**double asterisks**\` and *italic text* with \`*single asterisks*\`
- ***Bold and italic combined*** for strong emphasis
- ~~Strikethrough~~ for completed or deprecated statements
- ==Highlighted text== using \`==double equals==\` for key takeaways
- \`inline code\` snippets like \`const mode = 'seamless';\`
- Chemical formulas with subscript: H~2~O, CO~2~, and C~6~H~12~O~6~
- Exponents with superscript: E = mc^2^, 2^10^ = 1024, and 1^st^ place
- HTML <u>underlined text</u> and keyboard badges like <kbd>Ctrl</kbd>+<kbd>K</kbd> or <kbd>Cmd</kbd>+<kbd>/</kbd>
- Emoji shortcodes: :rocket: launch, :sparkles: polish, :memo: notes, :tada: celebration!
- Named links like [TypoMark Markdown Specification](https://spec.commonmark.org/), autolinks such as <https://typora.io>, and inline footnotes[^1] with multiple references[^2].

---

## 3. Blockquotes & GitHub/Typora Callouts

Standard and nested blockquotes flow naturally across lines:

> Simplicity is prerequisite for reliability.
>
> > Good writing tools disappear between your thoughts and the page—leaving only clear structure and quiet focus.
> > — *Edsger W. Dijkstra & Modern Editing Philosophy*

All five **GitHub / Typora Callout Alerts** are supported out of the box:

> [!NOTE]
> Useful background context that readers should keep in mind, even when skimming quickly.

> [!TIP]
> Press <kbd>Cmd</kbd>+<kbd>/</kbd> (or <kbd>Ctrl</kbd>+<kbd>/</kbd>) at any time to toggle **Source Code Mode**, or hit <kbd>F8</kbd> for **Focus Mode** and <kbd>F9</kbd> for **Typewriter Mode**.

> [!IMPORTANT]
> Every document you edit is automatically persisted to local **IndexedDB** storage in your browser—no cloud account required, and your notes remain completely private.

> [!WARNING]
> Clearing browser site data will erase locally stored IndexedDB documents unless you export them via **File → Save** or **Export Markdown (.md)**.

> [!CAUTION]
> Always verify destructive shell commands or database migrations before running them in production environments.

---

## 4. Interactive Task Lists & Nested Lists

Click any checkbox below to toggle its completion state directly in the document:

- [x] Launch TypoMark with seamless live Markdown rendering
- [x] Explore Typora themes (**GitHub**, **Newsprint**, **Night**, **Vue**, **Gothic**)
- [ ] Try editing a cell inside the interactive table below
- [ ] Practice Emacs chords (\`C-f\`, \`C-k\`, \`C-y\`, \`C-s\`, \`M-x\`) in the second starter guide
- [ ] Export this document as styled HTML or print-ready PDF

### Nested Ordered & Unordered Lists

1. **Drafting Phase**
   - Outline core arguments using headings
   - Capture rough ideas without worrying about formatting
     - Keep paragraphs concise
     - Use inline \`==highlights==\` for facts to verify later
2. **Refinement Phase**
   1. Switch to **Focus Mode** (<kbd>F8</kbd>) to polish one paragraph at a time
   2. Enable **Typewriter Mode** (<kbd>F9</kbd>) to keep the active line vertically centered
   3. Run **Document Statistics** from the bottom-right word count badge

---

## 5. Interactive GFM Tables

Click any cell in the table below to edit it live—supporting **left**, **center**, and **right** column alignment (\`:---\`, \`:---:\`, \`---:\`):

| Feature | Shortcut / Syntax | Support Status | Latency (ms) |
| :--- | :---: | :---: | ---: |
| Seamless Live Preview | Auto on cursor move | :sparkles: 100% Native | 0.8 |
| KaTeX Mathematics | \`$...$\` & \`$$...$$\` | :tada: Full LaTeX | 1.4 |
| Mermaid Diagrams | \` \`\`\`mermaid \` | :rocket: Auto SVG | 12.5 |
| Emacs Keybindings | \`C-f/b/n/p\`, \`M-x\` | :memo: Built-in | 0.2 |
| Local IndexedDB Sync | Automatic debounce | :sparkles: Offline-first | 3.1 |

---

## 6. LaTeX Mathematics (Inline & Display)

Inline math blends harmoniously with prose: Albert Einstein's mass-energy equivalence is $E = mc^2$, and the closed form of the arithmetic series is $\\sum_{i=1}^n i = \\frac{n(n+1)}{2}$.

### Display Equations, Matrices & Integrals

The normalized Gaussian integral and probability density function:

$$
\\int_{-\\infty}^{\\infty} e^{-x^2} \\, dx = \\sqrt{\\pi}, \\qquad f(x) = \\frac{1}{\\sigma\\sqrt{2\\pi}} \\exp\\!\\left(-\\frac{(x - \\mu)^2}{2\\sigma^2}\\right)
$$

Maxwell's equations in differential form:

$$
\\begin{aligned}
\\nabla \\cdot \\mathbf{E} &= \\frac{\\rho}{\\varepsilon_0} \\\\
\\nabla \\cdot \\mathbf{B} &= 0 \\\\
\\nabla \\times \\mathbf{E} &= -\\frac{\\partial \\mathbf{B}}{\\partial t} \\\\
\\nabla \\times \\mathbf{B} &= \\mu_0\\mathbf{J} + \\mu_0\\varepsilon_0\\frac{\\partial \\mathbf{E}}{\\partial t}
\\end{aligned}
$$

A $3 \\times 3$ rotation matrix $R_z(\\theta)$ about the $z$-axis:

$$
R_z(\\theta) = \\begin{bmatrix}
\\cos\\theta & -\\sin\\theta & 0 \\\\
\\sin\\theta & \\cos\\theta & 0 \\\\
0 & 0 & 1
\\end{bmatrix}
$$

---

## 7. Mermaid Diagrams

Mermaid code fences render automatically into crisp, theme-aware vector diagrams. Click the block to edit its diagram syntax at any time.

### System Architecture Flowchart

\`\`\`mermaid
flowchart LR
    A[Markdown Input] --> B[CodeMirror 6 AST]
    B --> C{Cursor Inside?}
    C -->|Yes| D[Reveal Raw Syntax]
    C -->|No| E[Seamless Live Widget]
    E --> F[KaTeX / Mermaid / Table]
    B --> G[(IndexedDB Auto-Save)]
\`\`\`

### Live Editing & Persistence Sequence

\`\`\`mermaid
sequenceDiagram
    participant User
    participant Editor as TypoMark Editor
    participant Store as Zustand Store
    participant IDB as IndexedDB

    User->>Editor: Type Markdown or Emacs chord
    Editor->>Editor: Update live decorations & outline
    Editor->>Store: updateActiveDocContent(markdown)
    Store-->>IDB: Debounced auto-save (350ms)
    IDB-->>Store: Persisted timestamp
    Store-->>User: Subtle "Saved" indicator
\`\`\`

---

## 8. Syntax-Highlighted Fenced Code Blocks

### TypeScript

\`\`\`typescript
interface LivePreviewOptions {
  theme: 'github' | 'newsprint' | 'night' | 'vue' | 'gothic';
  emacsMode: boolean;
  focusMode: boolean;
}

export function formatReadingTime(words: number, wpm = 220): string {
  const minutes = Math.max(1, Math.ceil(words / wpm));
  return \`\${minutes} min read (\${words.toLocaleString()} words)\`;
}
\`\`\`

### Python

\`\`\`python
from dataclasses import dataclass
from math import sqrt

@dataclass(frozen=True)
class Vector2D:
    x: float
    y: float

    def magnitude(self) -> float:
        return sqrt(self.x ** 2 + self.y ** 2)

v = Vector2D(3.0, 4.0)
print(f"|{v}| = {v.magnitude():.1f}")
\`\`\`

### Rust

\`\`\`rust
#[derive(Debug, Clone)]
struct DocumentSummary {
    title: String,
    word_count: usize,
}

fn main() {
    let doc = DocumentSummary {
        title: String::from("TypoMark Showcase"),
        word_count: 640,
    };
    println!("Loaded '{}' ({} words)", doc.title, doc.word_count);
}
\`\`\`

---

## 9. Definition Lists & Collapsible Details

TypoMark
: A minimalist, live-preview Markdown workspace with full Typora themes and Emacs keybindings.

Kill Ring
: An Emacs clipboard history buffer populated by \`C-k\`, \`C-w\`, and \`M-w\`, yanked with \`C-y\` and cycled with \`M-y\`.

<details>
<summary>Click to expand: Quick Tips for Power Users</summary>

1. Press **Alt+X** (\`M-x\`) or **Cmd+Shift+P** to open the interactive **Command Palette**.
2. Drag the right edge of the sidebar to resize your Outline or File tree smoothly.
3. Paste or drop any image directly into the editor—it is saved to local IndexedDB and rendered immediately.
4. Double-click the document title in the top menu bar to rename the active file in place.

</details>

---

## Footnotes

[^1]: Footnotes automatically pair inline references with their definitions at the bottom of the document.
[^2]: You can insert a new footnote anytime via **Paragraph → Footnote** or the \`M-x\` Command Palette.
`;

const EMACS_GUIDE_CONTENT = `---
title: Emacs & Typora Shortcuts Guide
author: TypoMark Studio
tags: [emacs, typora, shortcuts, keybindings, playground]
date: 2026-12-15
---

# Emacs & Typora Shortcuts Playground

Welcome to your interactive keybinding dojo! Every chord below works live right inside this editor. Make sure the **Emacs** pill in the bottom status bar is enabled (green dot), or toggle it anytime via **View → Emacs Keybindings**.

> [!TIP]
> Press \`C-h b\` (or click the **?** button in the top-right corner) to open the full searchable **Keyboard & Emacs Keybindings Cheat Sheet** modal at any moment.

[TOC]

## 1. Navigation Chords (\`C-f/b/n/p/a/e\`, \`M-f/b\`)

| Keybinding | Action | Description |
| :--- | :--- | :--- |
| \`C-f\` / \`C-b\` | Forward / Backward Char | Move cursor right or left by one character |
| \`C-n\` / \`C-p\` | Next / Previous Line | Move cursor down or up one visual line |
| \`C-a\` / \`C-e\` | Line Start / Line End | Jump to beginning or end of the current line |
| \`M-f\` / \`M-b\` | Forward / Backward Word | Jump forward or backward by one word |
| \`M-<\` / \`M->\` | Buffer Start / End | Jump to the very top or very bottom of the document |
| \`C-v\` / \`M-v\` | Page Down / Page Up | Scroll one viewport down or up |
| \`C-l\` | Recenter Window | Cycle cursor between center, top, and bottom of viewport |
| \`M-g g\` | Goto Line | Open minibuffer prompt \`Goto line:\` and jump immediately |

### Practice Paragraph — Navigation

Place your cursor at the beginning of this sentence and try hopping word-by-word with \`M-f\` and \`M-b\`, jumping to the line end with \`C-e\`, returning to the start with \`C-a\`, and recentering your viewport with \`C-l\`. Next, type \`M-g g\`, enter \`1\`, and hit \`Enter\` to soar straight back to the top!

---

## 2. Mark, Region & Kill Ring (\`C-Space\`, \`C-k\`, \`C-w\`, \`M-w\`, \`C-y\`, \`M-y\`)

Emacs keeps a multi-entry **Kill Ring** so you never lose cut text:

| Keybinding | Action | Description |
| :--- | :--- | :--- |
| \`C-Space\` | Set Mark | Anchor the selection mark (status bar shows \`MARK\`) |
| \`C-g\` | Keyboard Quit | Cancel active mark, prefix chord, or minibuffer |
| \`C-k\` | Kill Line | Cut from cursor to end of line (consecutive \`C-k\` appends!) |
| \`C-w\` | Kill Region | Cut the active region between mark and point |
| \`M-w\` | Copy Region | Copy the active region to the kill ring without deleting |
| \`C-y\` | Yank | Paste the most recent entry from the kill ring |
| \`M-y\` | Yank Pop | Immediately after \`C-y\`, cycle through older kill ring entries |
| \`C-d\` / \`M-d\` | Delete Char / Kill Word | Delete character or kill word ahead of the cursor |
| \`C-/\` or \`C-x u\` | Undo | Step backward through edits |

### Practice Sandbox — Kill Ring & Region

Try cutting each line below with \`C-k\`, or selecting a phrase with \`C-Space\` + \`M-f\` + \`M-w\`, then pasting with \`C-y\` and cycling history with \`M-y\`:

1. Alpha line: quick brown fox jumps over the lazy dog.
2. Beta line: crisp Markdown typography stays out of your way.
3. Gamma line: practice \`C-k\` twice, move down, and press \`C-y\`.

---

## 3. Incremental Search, Query Replace & Universal Argument

| Keybinding | Action | Description |
| :--- | :--- | :--- |
| \`C-s\` | I-search Forward | Open \`I-search:\` in the bottom minibuffer; press \`C-s\` again for next match |
| \`C-r\` | I-search Backward | Open \`I-search backward:\` and cycle upward through matches |
| \`M-%\` | Query Replace | Prompt for find text, replacement text, then confirm with \`y\`, \`n\`, \`!\`, or \`q\` |
| \`C-u\` | Universal Argument | Repeat the next command 4 times (e.g. \`C-u C-f\` or \`C-u 8 =\`) |
| \`M-x\` | Command Palette | Fuzzy-search every editor, formatting, view, and theme command |
| \`C-x C-s\` | Save Document | Trigger an immediate save to IndexedDB / local file |

### Practice Paragraph — Search & Query Replace

Try pressing \`C-s\` and typing \`banana\` to jump across occurrences, then press \`Enter\` to accept or \`C-g\` to cancel. Next, press \`M-%\`, type \`banana\` → \`Enter\`, type \`mango\` → \`Enter\`, and step through each replacement using \`y\` (replace), \`n\` (skip), \`!\` (replace all), or \`q\` (quit):

> A tropical fruit basket contained one ripe banana, two green banana bunches, and a recipe for banana bread with caramelized banana slices on top.

Try the **Universal Argument**: place your cursor on the blank line below and type \`C-u 20 -\` to insert twenty dashes in one burst:



---

## 4. Typora Essential Shortcuts

Whether Emacs mode is on or off, classic Typora shortcuts are always at your fingertips:

| Typora Shortcut | Action |
| :--- | :--- |
| \`Cmd+/\` (\`Ctrl+/\`) | Toggle **Source Code Mode** |
| \`F8\` | Toggle **Focus Mode** (dims surrounding paragraphs) |
| \`F9\` | Toggle **Typewriter Mode** (centers active line) |
| \`Cmd+Shift+L\` (\`Ctrl+Shift+L\`) | Toggle **Sidebar** (Files & Outline) |
| \`Cmd+1\` … \`Cmd+6\` | Set Heading Level 1 through 6 |
| \`Cmd+0\` | Convert to normal Paragraph |
| \`Cmd+B\` / \`Cmd+I\` / \`Cmd+U\` | **Bold** / *Italic* / <u>Underline</u> |
| \`Cmd+K\` | Insert Hyperlink |
| \`Cmd+Shift+K\` | Insert Fenced Code Block |
| \`Cmd+Shift+M\` | Insert Display Math Block (\`$$\`) |
| \`Cmd+T\` | Insert Table (opens interactive grid picker) |
| \`Cmd+Shift+P\` / \`M-x\` | Open **Command Palette** |

---

> [!NOTE]
> Need a fresh copy of these starter guides after experimenting? You can restore them anytime or create a brand-new document from the **Files** tab in the sidebar!
`;

export function createStarterDocuments(): MarkdownDocument[] {
  const now = Date.now();
  return [
    {
      id: STARTER_WELCOME_ID,
      title: 'Welcome & 100% Markdown Showcase.md',
      content: WELCOME_CONTENT,
      folder: 'Guides',
      tags: ['guide', 'markdown'],
      createdAt: now - 60_000,
      updatedAt: now,
    },
    {
      id: STARTER_EMACS_ID,
      title: 'Emacs & Typora Shortcuts Guide.md',
      content: EMACS_GUIDE_CONTENT,
      folder: 'Guides',
      tags: ['guide', 'emacs'],
      createdAt: now - 120_000,
      updatedAt: now - 30_000,
    },
  ];
}
