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
} from '@lezer/markdown';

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
        GFM,
        Table,
        TaskList,
        Strikethrough,
        Autolink,
        Subscript,
        Superscript,
      ],
    }),
    createMarkdownHighlightExtension(),
  ];
}
