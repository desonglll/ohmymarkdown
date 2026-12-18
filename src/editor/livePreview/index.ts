import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import {
  blockWidgetsField,
  documentStructureField,
  frontmatterAtomicRanges,
  livePreviewMetadataGuard,
  rawCodeBlockEditLineField,
  rawTableEditLineField,
} from './blockWidgets';
import { rawWhiteboardEditLineField } from '@/features/whiteboard/InlineWhiteboardWidget';
import { rawPptxEditLineField } from '@/features/pptx/InlinePptxWidget';
import { rawOfficeEditLineField } from '@/features/office/InlineOfficeWidget';
import { rawPdfEditLineField } from '@/features/pdf/InlinePdfWidget';
import { rawLinkCardEditLineField } from '@/features/linkCard/InlineLinkCardWidget';
import {
  inlineLinkClickHandler,
  inlinePreviewPlugin,
  livePreviewLinePrefixGuard,
} from './inlinePreview';
import { createListFoldingExtension } from './listFolding';
import {
  livePreviewOptionsFacet,
  type LivePreviewOptions,
} from './livePreviewConfig';

/**
 * Low-specificity structural defaults for live-preview widgets so theme CSS
 * in src/styles/ can customize colors, fonts, and spacing freely.
 */
const livePreviewBaseTheme = EditorView.baseTheme({
  '.cm-md-marker': {
    color: 'var(--syntax-marker-color, #9ca3af)',
    fontWeight: '400',
  },
  '.cm-md-table-widget': {
    position: 'relative',
    margin: '0',
  },
  '.cm-md-table-toolbar': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    marginBottom: '4px',
    opacity: '0',
    transition: 'opacity 140ms ease',
  },
  '.cm-md-table-widget:hover .cm-md-table-toolbar, .cm-md-table-widget:focus-within .cm-md-table-toolbar': {
    opacity: '1',
  },
  '.cm-md-table-toolbar-group': {
    display: 'inline-flex',
    gap: '4px',
  },
  '.cm-md-table-scroll': {
    overflowX: 'auto',
  },
  '.cm-md-table-cell-input': {
    width: '100%',
    minWidth: '48px',
    border: 'none',
    outline: 'none',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    padding: '0',
    margin: '0',
  },
  '.cm-md-mermaid-widget, .cm-md-html-widget, .cm-md-toc-widget': {
    position: 'relative',
  },
  '.cm-md-widget-edit-btn': {
    position: 'absolute',
    top: '6px',
    right: '6px',
    opacity: '0',
    transition: 'opacity 140ms ease',
    cursor: 'pointer',
  },
  '.cm-md-mermaid-widget:hover .cm-md-widget-edit-btn, .cm-md-html-widget:hover .cm-md-widget-edit-btn, .cm-md-toc-widget:hover .cm-md-widget-edit-btn': {
    opacity: '1',
  },
  '.cm-md-task-checkbox-wrap': {
    display: 'inline-flex',
    alignItems: 'center',
    verticalAlign: 'middle',
    marginRight: '0.35em',
  },
  '.cm-md-task-checkbox': {
    cursor: 'pointer',
    margin: '0',
  },
  '.cm-md-code-toolbar': {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    gap: '8px',
    fontSize: '0.8em',
  },
  '.cm-md-code-toolbar-inline': {
    width: 'auto',
    marginLeft: '12px',
  },
  '.cm-md-code-lang-input': {
    border: 'none',
    background: 'transparent',
    color: 'inherit',
    fontFamily: 'var(--font-mono, monospace)',
    fontSize: 'inherit',
    outline: 'none',
  },
  '.cm-md-code-copy-btn': {
    cursor: 'pointer',
  },
  '.cm-md-image-block': {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    margin: '0',
  },
  '.cm-md-image-el': {
    maxWidth: '100%',
    height: 'auto',
    borderRadius: '4px',
  },
  '.cm-md-footnote-ref': {
    cursor: 'pointer',
    fontSize: '0.75em',
    padding: '0 2px',
  },
  '.cm-md-link': {
    cursor: 'pointer',
  },
  '&.cm-focus-mode .cm-line': {
    opacity: '0.28',
    transition: 'opacity 180ms ease',
  },
  '&.cm-focus-mode .cm-line.cm-focus-active': {
    opacity: '1',
  },
});

/**
 * Complete Typora-style seamless Live Preview extension for CodeMirror 6.
 * Combines the StateField block widgets (tables, frontmatter, KaTeX display math,
 * Mermaid diagrams, HR, [TOC], HTML blocks) with the ViewPlugin inline/line preview.
 */
export function createLivePreviewExtension(
  options: LivePreviewOptions = {}
): Extension {
  return [
    livePreviewOptionsFacet.of(options),
    documentStructureField,
    livePreviewMetadataGuard,
    frontmatterAtomicRanges,
    rawTableEditLineField,
    rawCodeBlockEditLineField,
    rawWhiteboardEditLineField,
    rawPptxEditLineField,
    rawOfficeEditLineField,
    rawPdfEditLineField,
    rawLinkCardEditLineField,
    blockWidgetsField,
    createListFoldingExtension(),
    livePreviewLinePrefixGuard,
    inlinePreviewPlugin,
    inlineLinkClickHandler,
    livePreviewBaseTheme,
  ];
}

// Re-exports
export {
  blockWidgetsField,
  documentStructureField,
  formatDocumentDisplayTitle,
  frontmatterAtomicRanges,
  getEditableBodyBounds,
  livePreviewMetadataGuard,
  preprocessDetailsHtml,
  rawCodeBlockEditLineField,
  rawTableEditLineField,
  type CachedDocumentStructure,
} from './blockWidgets';
export {
  computeDocumentStats,
  extractOutline,
  parseFrontmatterYaml,
  scanDocumentStructure,
  slugifyHeading,
  splitLinesWithOffsets,
  stripInlineMarkdown,
  type DocumentStructure,
  type FencedCodeBlock,
  type FrontmatterBlock,
  type HtmlBlock,
  type LineInfo,
  type MathBlock,
  type SetextHeadingBlock,
  type ThematicBreakBlock,
  type TocBlock,
} from './documentAnalysis';
export {
  EMOJI_MAP,
  lookupEmoji,
  replaceEmojiShortcodes,
} from './emojiMap';
export {
  computeKinsokuGlueRange,
  inlineLinkClickHandler,
  inlinePreviewPlugin,
  livePreviewLinePrefixGuard,
  selectionHighlightOverlayExtension,
} from './inlinePreview';
export {
  createListFoldingExtension,
  findDocSubtreeEndLine,
  foldedListStartsField,
  isListLineFolded,
  listFoldDecorationsField,
  toggleListFoldAtCursor,
  toggleListFoldEffect,
  unfoldAllListsEffect,
} from './listFolding';
export {
  caretIntersectsRange,
  caretOrInnerSelectionIntersectsBlock,
  getActiveLineNumbers,
  getCaretLineNumbers,
  livePreviewOptionsFacet,
  selectionIntersectsLines,
  selectionIntersectsRange,
  type LivePreviewOptions,
  type ResolvedLivePreviewOptions,
} from './livePreviewConfig';
export {
  createMarkdownHighlightExtension,
  createMarkdownLanguageSupport,
  markdownHighlightStyle,
} from './markdownConfig';
export {
  createFocusModeExtension,
  createTypewriterExtension,
} from './modes';
export {
  addTableColumn,
  addTableRow,
  countPrecedingBackslashes,
  findInlineMathSpans,
  isLikelyCurrencyMath,
  parseDelimiterRow,
  parseMarkdownTables,
  parseTableRow,
  removeTableColumn,
  removeTableRow,
  renderTableCellInlineHtml,
  serializeMarkdownTable,
  setTableColumnAlignment,
  updateTableCell,
  type ParsedTable,
  type TableAlignment,
} from './tableParser';
