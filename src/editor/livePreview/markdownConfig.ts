import type { Extension } from '@codemirror/state';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { tags } from '@lezer/highlight';
import {
  Autolink,
  GFM,
  Strikethrough,
  Subscript,
  Superscript,
  Table,
  TaskList,
  type MarkdownConfig,
} from '@lezer/markdown';
import { isLikelyCurrencyMath } from './tableParser';

function isEscapedAt(
  charAt: (index: number) => number,
  startBound: number,
  pos: number
): boolean {
  let backslashes = 0;
  for (let i = pos - 1; i >= startBound && charAt(i) === 92; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

/**
 * First-class @lezer/markdown YAML Frontmatter extension (`--- ... ---` at document start).
 *
 * Prevents Lezer from misparsing YAML frontmatter blocks in Source Mode as a HorizontalRule
 * followed by a bold SetextHeading2 (which also mis-highlighted timestamps like `19:44:26`).
 */
export const YamlFrontmatterExtension: MarkdownConfig = {
  defineNodes: [
    { name: 'YamlFrontmatter', style: tags.meta },
    { name: 'YamlFrontmatterMark', style: tags.processingInstruction },
  ],
  parseBlock: [
    {
      name: 'YamlFrontmatter',
      before: 'HorizontalRule',
      parse(cx, line) {
        if (cx.lineStart !== 0 || line.pos !== 0) return false;
        if (!/^---\s*$/.test(line.text)) return false;

        // Peek next line without mutating parser state so a lone `---` HR still works
        const nextText = cx.peekLine();
        if (!/^(?:[A-Za-z0-9_.-]+\s*:|(?:---|\.\.\.)\s*$)/.test(nextText)) {
          return false;
        }

        const openStart = 0;
        const openEnd = line.text.length;
        const marks = [cx.elt('YamlFrontmatterMark', openStart, openEnd)];

        while (cx.nextLine()) {
          if (/^(?:---|\.\.\.)\s*$/.test(line.text)) {
            const closeStart = cx.lineStart;
            const closeEnd = closeStart + line.text.length;
            marks.push(cx.elt('YamlFrontmatterMark', closeStart, closeEnd));
            cx.nextLine();
            cx.addElement(cx.elt('YamlFrontmatter', openStart, closeEnd, marks));
            return true;
          }
        }

        cx.addElement(
          cx.elt('YamlFrontmatter', openStart, cx.lineStart + line.text.length, marks)
        );
        return true;
      },
    },
  ],
};

/**
 * First-class @lezer/markdown LaTeX Math extension (`$...$` inline & `$$...$$` display).
 *
 * Consumes math spans atomically BEFORE Lezer's `Emphasis`, `Subscript`, `Superscript`,
 * and `Strikethrough` parsers run, so LaTeX subscripts (`$h'_u$ ... $h_{\mathcal{N}(v)}$`),
 * multiplication (`$a * b$ ... $c * d$`), superscripts (`$x^2$ ... $y^2$`), and tildes
 * NEVER leak out to falsely italicize or format surrounding prose in Live Preview or Source mode.
 */
export const LatexMathExtension: MarkdownConfig = {
  defineNodes: [
    { name: 'InlineMath' },
    { name: 'InlineMathMark', style: tags.processingInstruction },
    { name: 'BlockMath' },
    { name: 'BlockMathMark', style: tags.processingInstruction },
  ],
  parseBlock: [
    {
      name: 'BlockMath',
      before: 'FencedCode',
      parse(cx, line) {
        const rest = line.text.slice(line.pos);
        if (!/^\$\$\s*$/.test(rest)) return false;

        const openStart = cx.lineStart + line.pos;
        const openEnd = openStart + 2;
        const marks = [cx.elt('BlockMathMark', openStart, openEnd)];

        while (cx.nextLine()) {
          const closeRest = line.text.slice(line.pos);
          if (/^\$\$\s*$/.test(closeRest)) {
            const closeStart = cx.lineStart + line.pos;
            const closeEnd = closeStart + 2;
            marks.push(cx.elt('BlockMathMark', closeStart, closeEnd));
            cx.nextLine();
            cx.addElement(cx.elt('BlockMath', openStart, closeEnd, marks));
            return true;
          }
        }

        // Unclosed block math extends to end of document
        cx.addElement(
          cx.elt('BlockMath', openStart, cx.lineStart + line.text.length, marks)
        );
        return true;
      },
      endLeaf(_cx, line) {
        return /^\$\$\s*$/.test(line.text.slice(line.pos));
      },
    },
  ],
  parseInline: [
    {
      name: 'InlineMath',
      before: 'Emphasis',
      parse(cx, next, pos) {
        if (next !== 36 /* '$' */) return -1;
        if (isEscapedAt((idx) => cx.char(idx), cx.offset, pos)) return -1;

        // Inline display math `$$...$$` on a single line (or across wrapped paragraph lines)
        if (cx.char(pos + 1) === 36) {
          for (let i = pos + 2; i < cx.end - 1; i++) {
            if (cx.char(i) === 10 && cx.char(i + 1) === 10) return -1;
            if (
              cx.char(i) === 36 &&
              cx.char(i + 1) === 36 &&
              !isEscapedAt((idx) => cx.char(idx), pos + 2, i)
            ) {
              const inner = cx.slice(pos + 2, i).trim();
              if (!inner) return -1;
              return cx.addElement(
                cx.elt('InlineMath', pos, i + 2, [
                  cx.elt('InlineMathMark', pos, pos + 2),
                  cx.elt('InlineMathMark', i, i + 2),
                ])
              );
            }
          }
          return -1;
        }

        // Single-dollar inline math `$...$` (Pandoc / KaTeX / Obsidian rules)
        const afterOpen = cx.char(pos + 1);
        if (
          afterOpen === -1 ||
          afterOpen === 32 ||
          afterOpen === 9 ||
          afterOpen === 10 ||
          afterOpen === 13
        ) {
          return -1;
        }

        for (let i = pos + 1; i < cx.end; i++) {
          const ch = cx.char(i);
          if (ch === 10 || ch === 13) return -1;
          if (ch === 36 && !isEscapedAt((idx) => cx.char(idx), pos + 1, i)) {
            // Do not close single-$ with `$$`
            if (cx.char(i + 1) === 36) return -1;
            const beforeClose = cx.char(i - 1);
            if (beforeClose === 32 || beforeClose === 9) continue;
            const inner = cx.slice(pos + 1, i);
            const afterClose = cx.slice(i + 1, i + 2);
            if (!inner || isLikelyCurrencyMath(inner, afterClose)) return -1;
            return cx.addElement(
              cx.elt('InlineMath', pos, i + 1, [
                cx.elt('InlineMathMark', pos, pos + 1),
                cx.elt('InlineMathMark', i, i + 1),
              ])
            );
          }
        }
        return -1;
      },
    },
  ],
};

/**
 * Clean CSS-variable-driven syntax highlight style for both code blocks
 * (100+ languages via @codemirror/language-data) and source-mode Markdown.
 */
export const markdownHighlightStyle = HighlightStyle.define([
  // Keywords & control flow
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
      tags.operatorKeyword,
    ],
    color: 'var(--code-keyword, #d73a49)',
  },
  // Strings & regex
  {
    tag: [tags.string, tags.special(tags.string), tags.regexp, tags.character],
    color: 'var(--code-string, #032f62)',
  },
  // Comments
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: 'var(--code-comment, #6a737d)',
    fontStyle: 'italic',
  },
  // Numbers, booleans, atoms, constants
  {
    tag: [tags.number, tags.integer, tags.float, tags.bool, tags.atom, tags.null],
    color: 'var(--code-number, #005cc5)',
  },
  // Functions & methods
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.definition(tags.function(tags.variableName)),
      tags.labelName,
    ],
    color: 'var(--code-func, #6f42c1)',
  },
  // Types, classes, interfaces, tags
  {
    tag: [
      tags.typeName,
      tags.className,
      tags.namespace,
      tags.tagName,
      tags.macroName,
    ],
    color: 'var(--code-type, #22863a)',
  },
  // Attributes & properties
  {
    tag: [tags.attributeName, tags.propertyName],
    color: 'var(--code-attr, var(--code-func, #6f42c1))',
  },
  // Operators & punctuation
  {
    tag: [
      tags.operator,
      tags.arithmeticOperator,
      tags.logicOperator,
      tags.compareOperator,
      tags.bitwiseOperator,
      tags.updateOperator,
      tags.punctuation,
    ],
    color: 'var(--code-operator, #d73a49)',
  },
  // Variables
  {
    tag: [tags.variableName, tags.definition(tags.variableName)],
    color: 'var(--code-variable, inherit)',
  },
  // Markdown source-mode syntax & formatting
  {
    tag: [tags.processingInstruction, tags.meta, tags.contentSeparator],
    color: 'var(--syntax-marker-color, #9ca3af)',
  },
  {
    tag: tags.heading,
    fontWeight: '600',
  },
  {
    tag: tags.strong,
    fontWeight: '600',
  },
  {
    tag: tags.emphasis,
    fontStyle: 'italic',
  },
  {
    tag: tags.strikethrough,
    textDecoration: 'line-through',
  },
  {
    tag: [tags.link, tags.url],
    color: 'var(--md-link, var(--code-number, #0969da))',
  },
  {
    tag: tags.monospace,
    fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
  },
  {
    tag: tags.quote,
    color: 'var(--md-blockquote-color, var(--code-comment, #6a737d))',
  },
  {
    tag: tags.invalid,
    color: '#ef4444',
    textDecoration: 'underline wavy',
  },
]);

/**
 * Returns the syntax highlighting extension alone.
 */
export function createMarkdownHighlightExtension(): Extension {
  return syntaxHighlighting(markdownHighlightStyle, { fallback: true });
}

/**
 * Full Markdown language support with GFM (Tables, TaskList, Strikethrough, Autolink),
 * Subscript, Superscript, nested syntax highlighting for 100+ fenced code block languages,
 * and Typora CSS-variable highlight theme.
 */
export function createMarkdownLanguageSupport(): Extension {
  return [
    markdown({
      base: markdownLanguage,
      codeLanguages: languages,
      // Disable @codemirror/lang-markdown's built-in Prec.high keymap so it never
      // hijacks Enter/Backspace ahead of our Typora-grade listEngine keymap.
      addKeymap: false,
      extensions: [
        YamlFrontmatterExtension,
        GFM,
        Table,
        TaskList,
        Strikethrough,
        Autolink,
        Subscript,
        Superscript,
        LatexMathExtension,
      ],
    }),
    createMarkdownHighlightExtension(),
  ];
}
