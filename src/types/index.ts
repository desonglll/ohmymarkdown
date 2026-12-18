export type TyporaTheme =
  | 'github'
  | 'newsprint'
  | 'night'
  | 'vue'
  | 'gothic'
  | 'gemini'
  | 'chatgpt';

export type SidebarTab = 'files' | 'outline';

export interface MarkdownDocument {
  id: string;
  title: string;
  content: string;
  folder: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  /** Optional handle name if opened via File System Access API */
  localFileName?: string;
}

export type ExportJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface ExportJobInfo {
  id: string;
  workspaceId: string;
  status: ExportJobStatus;
  format?: 'markdown' | 'git';
  scope: 'all' | 'folder' | 'tag';
  folder?: string;
  tag?: string;
  includeAssets: boolean;
  totalItems: number;
  processedItems: number;
  filename: string;
  sizeBytes: number;
  error?: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  expiresAt?: number;
}

export type ApiTokenScope = 'read' | 'write' | 'export';

export interface ApiTokenInfo {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiTokenScope[];
  kind: 'api' | 'oauth';
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
  revokedAt: number | null;
  canReveal?: boolean;
}

export interface OutlineItem {
  id: string;
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  line: number;
  from: number;
}

export interface DocumentStats {
  words: number;
  cjkChars: number;
  characters: number;
  charactersNoSpaces: number;
  lines: number;
  paragraphs: number;
  readingTimeMinutes: number;
}

export type EmacsMinibufferMode =
  | 'none'
  | 'isearch-forward'
  | 'isearch-backward'
  | 'goto-line'
  | 'query-replace-find'
  | 'query-replace-with'
  | 'query-replace-confirm';

export interface EmacsStatusState {
  enabled: boolean;
  /** Current prefix chord, e.g. "C-x", "C-u", "C-u 4", "M-g", "C-h" */
  prefix: string;
  /** Transient echo-area status message, e.g. "Mark set", "Quit", "Saved" */
  message: string;
  /** Timestamp for message fade/dedup */
  messageSeq: number;
  /** Whether Emacs mark is active */
  markActive: boolean;
  /** Current minibuffer prompt mode */
  minibufferMode: EmacsMinibufferMode;
  /** Current minibuffer query text */
  minibufferQuery: string;
  /** Match counter info for isearch/replace */
  minibufferInfo: string;
  /** Replacement string during M-% query-replace */
  replaceTarget?: string;
}

export type EditorActionId =
  // File
  | 'file.new'
  | 'file.open'
  | 'file.openFolder'
  | 'file.save'
  | 'file.exportMarkdown'
  | 'file.exportHtml'
  | 'file.exportPptx'
  | 'file.exportSlidesHtml'
  | 'file.exportSlidesPdf'
  | 'file.printPdf'
  // Edit
  | 'edit.undo'
  | 'edit.redo'
  | 'edit.find'
  | 'edit.searchWorkspace'
  | 'edit.replace'
  | 'edit.copyHtml'
  | 'edit.copyMarkdown'
  | 'edit.selectAll'
  | 'edit.indent'
  | 'edit.outdent'
  // Paragraph / Blocks
  | 'block.h1'
  | 'block.h2'
  | 'block.h3'
  | 'block.h4'
  | 'block.h5'
  | 'block.h6'
  | 'block.paragraph'
  | 'block.headingIncrease'
  | 'block.headingDecrease'
  | 'block.table'
  | 'block.codeFence'
  | 'block.mathBlock'
  | 'block.mermaid'
  | 'block.quote'
  | 'block.calloutNote'
  | 'block.calloutTip'
  | 'block.calloutWarning'
  | 'block.orderedList'
  | 'block.bulletList'
  | 'block.taskList'
  | 'block.horizontalRule'
  | 'block.toc'
  | 'block.footnote'
  | 'block.frontmatter'
  // Inline Format
  | 'format.bold'
  | 'format.italic'
  | 'format.underline'
  | 'format.code'
  | 'format.strike'
  | 'format.highlight'
  | 'format.sub'
  | 'format.sup'
  | 'format.inlineMath'
  | 'format.link'
  | 'format.image'
  | 'format.clear'
  | 'format.document'
  | 'format.cjkSpacing'
  // View & Modes
  | 'view.toggleSidebar'
  | 'view.outline'
  | 'view.files'
  | 'view.toggleSourceMode'
  | 'view.toggleLivePptSidebar'
  | 'view.togglePresentationMode'
  | 'view.toggleFocusMode'
  | 'view.toggleTypewriterMode'
  | 'view.toggleZenMode'
  | 'view.toggleEmacsMode'
  | 'view.toggleWordWrap'
  | 'view.toggleParagraphIndent'
  | 'view.commandPalette'
  | 'view.shortcuts'
  // Themes
  | 'theme.github'
  | 'theme.newsprint'
  | 'theme.night'
  | 'theme.vue'
  | 'theme.gothic'
  | 'theme.gemini'
  | 'theme.chatgpt';

export interface CommandDescriptor {
  id: EditorActionId | string;
  title: string;
  /** Emacs M-x style hyphenated command name, e.g. "toggle-source-mode" */
  emacsName: string;
  category: 'File' | 'Edit' | 'Paragraph' | 'Format' | 'View' | 'Theme' | 'Emacs' | 'Help';
  shortcut?: string;
  emacsShortcut?: string;
  description?: string;
}

export type FontCdnSource = 'mirror' | 'google';

export type BodyFontWeight = 400 | 450 | 500;

export interface EditorSettings {
  theme: TyporaTheme;
  sourceMode: boolean;
  focusMode: boolean;
  typewriterMode: boolean;
  emacsMode: boolean;
  sidebarOpen: boolean;
  sidebarTab: SidebarTab;
  sidebarWidth: number;
  /** Whether the in-document left-margin outline is expanded */
  outlineOpen: boolean;
  fontSize: number;
  /** Optical body ink weight: 400 (regular), 450 (Adobe crisp), 500 (rich bold-regular) */
  bodyFontWeight: BodyFontWeight;
  lineHeight: number;
  maxEditorWidth: number;
  showLineNumbersInCode: boolean;
  autoPairMarkdown: boolean;
  wordWrap: boolean;
  /** Chinese-style 2-character first-line paragraph indent (text-indent: 2em) */
  paragraphFirstLineIndent: boolean;
  /** Reset standalone ordered lists separated by paragraphs/headings back to 1. when formatting */
  formatResetOrderedLists: boolean;
  /** External CDN mirror for client-side web fonts (zero origin server bandwidth) */
  fontCdnSource: FontCdnSource;
  /** Selected CJK / Chinese font preset ID ('system' | 'noto-sans-sc' | ...) */
  cjkFont: string;
  /** Selected Latin / English font preset ID ('system' | 'inter' | ...) */
  latinFont: string;
  /** Selected monospace code font preset ID ('system' | 'jetbrains-mono' | ...) */
  monoFont: string;
  /** Optional user-supplied external @font-face CSS stylesheet URL */
  customFontCssUrl: string;
  /** Optional font-family name declared by customFontCssUrl */
  customFontFamily: string;
  /** Enable AI inline continuation suggestions */
  aiEnabled: boolean;
  /** Trigger inline suggestions automatically after typing pause or only via Option+Enter */
  aiTriggerMode: 'auto' | 'manual';
  /** Pause duration (ms) before auto-triggering AI inline completion */
  aiDebounceMs: number;
  /** Number of alternative continuation candidates (1..3) */
  aiCandidateCount: 1 | 2 | 3;
  /** Ground AI continuations in user's own workspace notes & Concept Vault via Hybrid RAG */
  aiUseKnowledgeBase: boolean;
}

export interface EditorBridge {
  executeAction: (action: EditorActionId, payload?: unknown) => void;
  jumpToLine: (line: number, isDocTitle?: boolean) => void;
  focusEditor: () => void;
  blurEditor: () => void;
  uploadImageFile: (file: File) => void;
  insertText: (text: string) => void;
  insertTable: (rows: number, cols: number) => void;
  submitMinibuffer: (value: string) => void;
  updateMinibuffer: (value: string) => void;
  cancelMinibuffer: () => void;
  isearchNext: () => void;
  isearchPrev: () => void;
  confirmQueryReplace: (action: 'yes' | 'no' | 'all' | 'quit') => void;
  getSelectedText: () => string;
  getSelectionRange: () => { from: number; to: number; text: string };
  selectRangeAndScroll: (from: number, to: number) => void;
  setOrderedListStart: (lineNumber: number, newStart: number) => void;
  performClipboard: (op: 'copy' | 'cut' | 'paste') => Promise<void>;
}
