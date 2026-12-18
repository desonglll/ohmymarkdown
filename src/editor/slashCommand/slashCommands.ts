import type { EditorActionId } from '@/types';

export interface SlashTriggerMatch {
  /** Exact document offset of the leading `/` character */
  from: number;
  /** Exact document offset of the caret (end of query) */
  to: number;
  /** Raw query typed after `/` (empty string immediately after typing `/`) */
  query: string;
}

export type SlashCommandExecution =
  | { kind: 'action'; action: EditorActionId }
  | { kind: 'snippet'; insert: string; cursorOffset?: number }
  | { kind: 'date' }
  | { kind: 'uploadImage' }
  | { kind: 'uploadPptx' }
  | { kind: 'uploadWord' }
  | { kind: 'uploadExcel' }
  | { kind: 'uploadPdf' }
  | { kind: 'createOffice'; officeKind: 'word' | 'excel' | 'pptx' }
  | { kind: 'createWhiteboard' };

export interface SlashCommandItem {
  id: string;
  category: 'heading' | 'list' | 'block' | 'media';
  labelZh: string;
  labelEn: string;
  labelJa: string;
  descZh: string;
  descEn: string;
  keywords: readonly string[];
  iconKey:
    | 'h1'
    | 'h2'
    | 'h3'
    | 'task'
    | 'bullet'
    | 'ordered'
    | 'table'
    | 'code'
    | 'mermaid'
    | 'math'
    | 'note'
    | 'tip'
    | 'warning'
    | 'quote'
    | 'slide'
    | 'toc'
    | 'hr'
    | 'date'
    | 'image'
    | 'pptx'
    | 'word'
    | 'excel'
    | 'pdf'
    | 'whiteboard'
    | 'concept';
  exec: SlashCommandExecution;
}

export const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    id: 'h1',
    category: 'heading',
    labelZh: '一级标题',
    labelEn: 'Heading 1',
    labelJa: '見出し 1',
    descZh: '章节大标题 (# )',
    descEn: 'Large section heading',
    keywords: ['h1', 'heading1', 'title', 'biaoti', 'yiji', '一级', '标题', '#'],
    iconKey: 'h1',
    exec: { kind: 'snippet', insert: '# ', cursorOffset: 2 },
  },
  {
    id: 'h2',
    category: 'heading',
    labelZh: '二级标题',
    labelEn: 'Heading 2',
    labelJa: '見出し 2',
    descZh: '小节标题 (## )',
    descEn: 'Medium section heading',
    keywords: ['h2', 'heading2', 'biaoti', 'erji', '二级', '标题', '##'],
    iconKey: 'h2',
    exec: { kind: 'snippet', insert: '## ', cursorOffset: 3 },
  },
  {
    id: 'h3',
    category: 'heading',
    labelZh: '三级标题',
    labelEn: 'Heading 3',
    labelJa: '見出し 3',
    descZh: '子标题 (### )',
    descEn: 'Small subsection heading',
    keywords: ['h3', 'heading3', 'biaoti', 'sanji', '三级', '标题', '###'],
    iconKey: 'h3',
    exec: { kind: 'snippet', insert: '### ', cursorOffset: 4 },
  },
  {
    id: 'task',
    category: 'list',
    labelZh: '任务列表',
    labelEn: 'Task List',
    labelJa: 'タスクリスト',
    descZh: '待办复选框 (- [ ] )',
    descEn: 'Track to-dos with checkboxes',
    keywords: ['todo', 'task', 'checkbox', 'renwu', 'daiban', '任务', '待办', '勾选'],
    iconKey: 'task',
    exec: { kind: 'snippet', insert: '- [ ] ', cursorOffset: 6 },
  },
  {
    id: 'bullet',
    category: 'list',
    labelZh: '无序列表',
    labelEn: 'Bullet List',
    labelJa: '箇条書き',
    descZh: '项目符号列表 (- )',
    descEn: 'Simple bulleted list',
    keywords: ['ul', 'bullet', 'list', 'wuxu', 'liebiao', '无序', '列表'],
    iconKey: 'bullet',
    exec: { kind: 'snippet', insert: '- ', cursorOffset: 2 },
  },
  {
    id: 'ordered',
    category: 'list',
    labelZh: '有序列表',
    labelEn: 'Ordered List',
    labelJa: '番号付きリスト',
    descZh: '编号列表 (1. )',
    descEn: 'Numbered list',
    keywords: ['ol', 'ordered', 'number', 'youxu', 'bianhao', '有序', '编号', '列表'],
    iconKey: 'ordered',
    exec: { kind: 'snippet', insert: '1. ', cursorOffset: 3 },
  },
  {
    id: 'table',
    category: 'block',
    labelZh: '插入表格',
    labelEn: 'Insert Table',
    labelJa: 'テーブルを挿入',
    descZh: '可视化创建 GFM 表格',
    descEn: 'Interactive GFM table builder',
    keywords: ['table', 'grid', 'biaoge', 'bg', '表格'],
    iconKey: 'table',
    exec: { kind: 'action', action: 'block.table' },
  },
  {
    id: 'code',
    category: 'block',
    labelZh: '代码块',
    labelEn: 'Code Block',
    labelJa: 'コードブロック',
    descZh: '语法高亮围栏代码块',
    descEn: 'Fenced code block with highlighting',
    keywords: ['code', 'fence', 'daima', 'dm', '代码', '代码块'],
    iconKey: 'code',
    exec: { kind: 'snippet', insert: '```ts\n\n```', cursorOffset: 6 },
  },
  {
    id: 'whiteboard',
    category: 'media',
    labelZh: 'Excalidraw 白板',
    labelEn: 'Excalidraw Whiteboard',
    labelJa: 'Excalidraw ホワイトボード',
    descZh: '插入可点击绘制的手绘白板卡片（云端独立存储）',
    descEn: 'Embed an interactive Excalidraw whiteboard card',
    keywords: [
      'whiteboard',
      'excalidraw',
      'board',
      'draw',
      'canvas',
      'sketch',
      'diagram',
      'baiban',
      'huaban',
      '白板',
      '画板',
      '手绘',
      '草图',
      '架构图',
    ],
    iconKey: 'whiteboard',
    exec: { kind: 'createWhiteboard' },
  },
  {
    id: 'mermaid',
    category: 'block',
    labelZh: 'Mermaid 图表',
    labelEn: 'Mermaid Diagram',
    labelJa: 'Mermaid 図表',
    descZh: '流程图 / 时序图 / 架构图',
    descEn: 'Flowchart, sequence, ER or mindmap',
    keywords: ['mermaid', 'diagram', 'flowchart', 'chart', 'tubiao', 'liuchengtu', '图表', '流程图'],
    iconKey: 'mermaid',
    exec: {
      kind: 'snippet',
      insert: '```mermaid\nflowchart LR\n  A[Start] --> B[Done]\n```',
      cursorOffset: 24,
    },
  },
  {
    id: 'math',
    category: 'block',
    labelZh: 'LaTeX 公式块',
    labelEn: 'LaTeX Math Block',
    labelJa: '数式ブロック',
    descZh: 'KaTeX 块级数学公式 ($$)',
    descEn: 'Display math equation block',
    keywords: ['math', 'latex', 'katex', 'formula', 'gongshi', 'shuxue', '公式', '数学'],
    iconKey: 'math',
    exec: { kind: 'snippet', insert: '$$\n\n$$', cursorOffset: 3 },
  },
  {
    id: 'concept',
    category: 'block',
    labelZh: '概念卡引用 [[...]]',
    labelEn: 'Concept Card Link [[...]]',
    labelJa: '概念カードリンク [[...]]',
    descZh: '插入 [[概念名]] 双向关联独立概念详解卡',
    descEn: 'Link an atomic concept card via [[Concept]]',
    keywords: [
      'concept',
      'subpage',
      'wiki',
      'wikilink',
      'card',
      'gainian',
      'ziye',
      '概念',
      '概念卡',
      '子页',
      '详解',
      '[[',
    ],
    iconKey: 'concept',
    exec: { kind: 'snippet', insert: '[[]]', cursorOffset: 2 },
  },
  {
    id: 'slide-break',
    category: 'block',
    labelZh: 'PPT 分页符',
    labelEn: 'PPT Slide Break',
    labelJa: 'スライド区切り',
    descZh: '插入 --- 将下方内容切到下一页 PPT',
    descEn: 'Split into next presentation slide (---)',
    keywords: ['ppt', 'slide', 'page', 'break', 'fenye', 'huandengpian', '分页', '幻灯片'],
    iconKey: 'slide',
    exec: { kind: 'snippet', insert: '\n---\n\n', cursorOffset: 6 },
  },
  {
    id: 'word-create',
    category: 'media',
    labelZh: '新建 Word 文档 (.docx)',
    labelEn: 'New Word Document (.docx)',
    labelJa: '新規 Word 文書 (.docx)',
    descZh: '直接创建空白 .docx 文档并打开在线 Word 编辑器',
    descEn: 'Create a blank .docx file and open the WYSIWYG Word studio',
    keywords: ['word', 'docx', 'doc', 'wendang', 'xinjian', '新建', '文档'],
    iconKey: 'word',
    exec: { kind: 'createOffice', officeKind: 'word' },
  },
  {
    id: 'word-upload',
    category: 'media',
    labelZh: '上传 Word 文档 (.docx)',
    labelEn: 'Upload Word (.docx)',
    labelJa: 'Word (.docx) を挿入',
    descZh: '上传 .docx 文件并在文档中内嵌预览与在线编辑',
    descEn: 'Upload a .docx file with inline preview & WYSIWYG editing',
    keywords: ['word', 'docx', 'doc', 'upload', 'wendang', '上传', '文档'],
    iconKey: 'word',
    exec: { kind: 'uploadWord' },
  },
  {
    id: 'excel-create',
    category: 'media',
    labelZh: '新建 Excel 表格 (.xlsx)',
    labelEn: 'New Excel Spreadsheet (.xlsx)',
    labelJa: '新規 Excel (.xlsx)',
    descZh: '直接创建空白 .xlsx 工作簿并打开在线公式表格编辑器',
    descEn: 'Create a blank .xlsx workbook and open the Univer spreadsheet studio',
    keywords: ['excel', 'xlsx', 'xls', 'sheet', 'biaoge', 'spreadsheet', '新建', '表格'],
    iconKey: 'excel',
    exec: { kind: 'createOffice', officeKind: 'excel' },
  },
  {
    id: 'excel-upload',
    category: 'media',
    labelZh: '上传 Excel 表格 (.xlsx / .csv)',
    labelEn: 'Upload Excel (.xlsx / .csv)',
    labelJa: 'Excel (.xlsx / .csv) を挿入',
    descZh: '上传 .xlsx / .csv 文件并在文档中内嵌多表预览与在线编辑',
    descEn: 'Upload a .xlsx or .csv file with multi-sheet preview & editing',
    keywords: ['excel', 'xlsx', 'xls', 'csv', 'sheet', 'biaoge', '上传', '表格'],
    iconKey: 'excel',
    exec: { kind: 'uploadExcel' },
  },
  {
    id: 'pptx-create',
    category: 'media',
    labelZh: '新建 PPT 演示文稿 (.pptx)',
    labelEn: 'New PowerPoint (.pptx)',
    labelJa: '新規 PowerPoint (.pptx)',
    descZh: '直接创建空白 .pptx 幻灯片并打开在线演示编辑器',
    descEn: 'Create a blank .pptx deck and open the interactive slide editor',
    keywords: ['pptx', 'ppt', 'powerpoint', 'slides', 'deck', 'yanshi', '新建', '演示文稿', '幻灯片'],
    iconKey: 'pptx',
    exec: { kind: 'createOffice', officeKind: 'pptx' },
  },
  {
    id: 'pptx',
    category: 'media',
    labelZh: '上传 PPTX 演示文稿',
    labelEn: 'Upload PowerPoint (.pptx)',
    labelJa: 'PowerPoint (.pptx) を挿入',
    descZh: '上传 .pptx 文件并在文档中直接在线翻页、编辑与全屏演示',
    descEn: 'Upload a .pptx deck with inline preview, editing & fullscreen playback',
    keywords: ['pptx', 'ppt', 'powerpoint', 'slides', 'deck', 'yanshi', '上传', '演示文稿', '幻灯片'],
    iconKey: 'pptx',
    exec: { kind: 'uploadPptx' },
  },
  {
    id: 'pdf-upload',
    category: 'media',
    labelZh: '上传 PDF 文档 (.pdf)',
    labelEn: 'Upload PDF Document (.pdf)',
    labelJa: 'PDF (.pdf) を挿入',
    descZh: '上传 .pdf 文件并在文档中内嵌翻页、缩放、目录与全屏全文搜索阅读',
    descEn: 'Upload a .pdf file with inline reader, outline, search & fullscreen mode',
    keywords: ['pdf', 'document', 'paper', 'lunwen', 'wenjian', 'wendang', '上传', '文档', '论文'],
    iconKey: 'pdf',
    exec: { kind: 'uploadPdf' },
  },
  {
    id: 'callout-note',
    category: 'block',
    labelZh: '提示卡片 (NOTE)',
    labelEn: 'Callout Note',
    labelJa: 'コールアウト (NOTE)',
    descZh: 'GitHub 风格高亮提示块',
    descEn: 'Highlighted [!NOTE] callout block',
    keywords: ['callout', 'note', 'info', 'tishi', 'zhuyi', '提示', '卡片'],
    iconKey: 'note',
    exec: { kind: 'snippet', insert: '> [!NOTE]\n> ', cursorOffset: 12 },
  },
  {
    id: 'callout-tip',
    category: 'block',
    labelZh: '技巧卡片 (TIP)',
    labelEn: 'Callout Tip',
    labelJa: 'コールアウト (TIP)',
    descZh: '最佳实践 / 建议提示块',
    descEn: 'Highlighted [!TIP] callout block',
    keywords: ['tip', 'callout', 'jiqiao', 'jianyi', '技巧', '建议'],
    iconKey: 'tip',
    exec: { kind: 'snippet', insert: '> [!TIP]\n> ', cursorOffset: 11 },
  },
  {
    id: 'callout-warning',
    category: 'block',
    labelZh: '警告卡片 (WARNING)',
    labelEn: 'Callout Warning',
    labelJa: 'コールアウト (WARNING)',
    descZh: '注意事项 / 风险警告块',
    descEn: 'Highlighted [!WARNING] callout block',
    keywords: ['warning', 'warn', 'alert', 'callout', 'jinggao', '警告', '注意'],
    iconKey: 'warning',
    exec: { kind: 'snippet', insert: '> [!WARNING]\n> ', cursorOffset: 15 },
  },
  {
    id: 'quote',
    category: 'block',
    labelZh: '引用块',
    labelEn: 'Blockquote',
    labelJa: '引用ブロック',
    descZh: '引用段落 (> )',
    descEn: 'Quoted callout text',
    keywords: ['quote', 'blockquote', 'yinyong', '引用'],
    iconKey: 'quote',
    exec: { kind: 'snippet', insert: '> ', cursorOffset: 2 },
  },
  {
    id: 'toc',
    category: 'block',
    labelZh: '文内目录 [TOC]',
    labelEn: 'Table of Contents',
    labelJa: '目次 [TOC]',
    descZh: '自动生成文档章节目录',
    descEn: 'Auto-generated heading directory',
    keywords: ['toc', 'outline', 'mulu', 'dagang', '目录', '大纲'],
    iconKey: 'toc',
    exec: { kind: 'snippet', insert: '[TOC]\n\n', cursorOffset: 7 },
  },
  {
    id: 'hr',
    category: 'block',
    labelZh: '分割线',
    labelEn: 'Divider',
    labelJa: '区切り線',
    descZh: '水平分割线 (---)',
    descEn: 'Horizontal thematic break',
    keywords: ['hr', 'divider', 'line', 'fengexian', '分割线'],
    iconKey: 'hr',
    exec: { kind: 'snippet', insert: '---\n\n', cursorOffset: 5 },
  },
  {
    id: 'date',
    category: 'media',
    labelZh: '当前日期',
    labelEn: 'Today Date',
    labelJa: '今日の日付',
    descZh: '插入 YYYY-MM-DD',
    descEn: 'Insert ISO date YYYY-MM-DD',
    keywords: ['date', 'today', 'time', 'riqi', 'jintian', '日期', '今天'],
    iconKey: 'date',
    exec: { kind: 'date' },
  },
  {
    id: 'image',
    category: 'media',
    labelZh: '上传图片 / 附件',
    labelEn: 'Upload Image',
    labelJa: '画像をアップロード',
    descZh: '压缩直传 OSS 并嵌入文档',
    descEn: 'Compress & upload directly to OSS',
    keywords: ['image', 'img', 'pic', 'photo', 'upload', 'tupian', 'shangchuan', '图片', '上传'],
    iconKey: 'image',
    exec: { kind: 'uploadImage' },
  },
];

/**
 * Detect whether the collapsed caret at `caretPos` is currently typing a `/`
 * slash command (e.g. `/` at line start, after whitespace, or after a list prefix).
 * Never triggers inside URLs (`https://...`), inline code, or protected lines
 * (fenced code blocks, math blocks, frontmatter, HTML blocks).
 */
export function detectSlashTrigger(
  docText: string,
  caretPos: number,
  protectedLines?: ReadonlySet<number>
): SlashTriggerMatch | null {
  if (caretPos <= 0 || caretPos > docText.length) return null;

  const lineStart = docText.lastIndexOf('\n', caretPos - 1) + 1;
  const beforeCaret = docText.slice(lineStart, caretPos);
  if (!beforeCaret.includes('/')) return null;

  if (protectedLines && protectedLines.size > 0) {
    let lineNumber = 1;
    for (let i = 0; i < lineStart; i++) {
      if (docText.charCodeAt(i) === 10) lineNumber += 1;
    }
    if (protectedLines.has(lineNumber)) return null;
  }

  // Must not be inside an open inline code span on this line
  const backticksBefore = (beforeCaret.match(/`/g) ?? []).length;
  if (backticksBefore % 2 === 1) return null;

  const slashIdx = beforeCaret.lastIndexOf('/');
  if (slashIdx === -1) return null;

  const query = beforeCaret.slice(slashIdx + 1);
  // Query must be a short single token without spaces or punctuation
  if (query.length > 24 || /[\s/\\()[\]{}:]/.test(query)) return null;

  // Character immediately preceding `/` must be start-of-line or whitespace
  // (this naturally excludes URLs like `https://`, file paths `a/b`, fractions `1/2`, HTML `</u>`).
  if (slashIdx > 0) {
    const prevCh = beforeCaret[slashIdx - 1];
    if (prevCh !== ' ' && prevCh !== '\t') return null;
  }

  // Also ensure the user isn't typing inside an already-populated middle of a prose sentence
  // unless preceded by whitespace and line prefix is clean (e.g. empty, list prefix, or quote prefix).
  const prefixBeforeSlash = beforeCaret.slice(0, slashIdx);
  const isCleanLineStart =
    /^[ \t]*(?:(?:>[ \t]*)+|(?:[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+))?[ \t]*$/.test(
      prefixBeforeSlash
    );
  if (!isCleanLineStart) return null;

  return {
    from: lineStart + slashIdx,
    to: caretPos,
    query,
  };
}

/**
 * Filter & rank slash commands by English, Chinese, or Pinyin query.
 */
export function filterSlashCommands(rawQuery: string): SlashCommandItem[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [...SLASH_COMMANDS];

  const scored: Array<{ item: SlashCommandItem; score: number }> = [];

  for (const item of SLASH_COMMANDS) {
    let best = 0;
    const id = item.id.toLowerCase();
    if (id === q) best = Math.max(best, 100);
    else if (id.startsWith(q)) best = Math.max(best, 85);

    for (const kw of item.keywords) {
      const k = kw.toLowerCase();
      if (k === q) best = Math.max(best, 95);
      else if (k.startsWith(q)) best = Math.max(best, 75);
      else if (k.includes(q)) best = Math.max(best, 45);
    }

    const labels = [item.labelZh, item.labelEn, item.labelJa, item.descZh, item.descEn];
    for (const text of labels) {
      const lower = text.toLowerCase();
      if (lower.startsWith(q)) best = Math.max(best, 70);
      else if (lower.includes(q)) best = Math.max(best, 40);
    }

    if (best > 0) {
      scored.push({ item, score: best });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.item);
}
