/**
 * 4-Stage Academic & Production Hybrid CJK + English + Markdown Word Segmenter.
 *
 * Stage 1 — Markdown Syntax & Atomic Technical Lexer:
 *   Isolates Markdown delimiters (`**`, `==`, `~~`, `` ` ``, `<u>`, `</u>`, etc.)
 *   and preserves atomic technical identifiers (`C++`, `C#`, `UTF-8`, `GPT-4o`,
 *   `v2.3.1`, `3.14`, `Node.js`, `B站`, `C端`).
 *
 * Stage 2 — Strict Unicode Script Partitioning (UAX #24):
 *   Partitions Han (`\p{Script=Han}`), Kana, Hangul, Latin/Digits/Underscore,
 *   Emoji grapheme clusters, punctuation, and whitespace so mixed CJK/English
 *   text (`用TTFT评估`, `React19组件`, `压测llmgateway`) NEVER fuses together.
 *
 * Stage 3 — Hybrid Viterbi Maximum-Probability DAG-DP Solver:
 *   For every Han span, merges three lattice sources:
 *     (a) Native browser ICU CJK Dictionary (`Intl.Segmenter('zh-CN')`, ~200K words)
 *     (b) Curated Modern Chinese & Engineering/AI/Editor Lexicon Prefix Trie
 *     (c) Document-Adaptive Unsupervised PMI + Branching Entropy OOV Trie
 *   and solves the globally optimal segmentation path via backward Viterbi DP.
 *
 * Stage 4 — Pointer-Side-Aware Boundary Lookup & Word Motion:
 *   Uses CodeMirror's `posAndSideAtCoords` bias (`assoc`) to disambiguate clicks
 *   landing directly on a CJK/Latin boundary with pixel-level precision.
 */

import {
  CJK_FUNCTION_CHARS,
  getDomainLexiconTrie,
  HYBRID_CJK_LATIN_TERMS,
  type TrieNode,
} from './domainLexicon';
import {
  buildDocumentOovContext,
  type DocumentOovContext,
} from './documentTermDiscovery';

export type WordTokenKind = 'word' | 'whitespace' | 'punctuation' | 'syntax';

export interface WordToken {
  /** Start offset within the segmented line (0-based, UTF-16 code units). */
  from: number;
  /** End offset within the segmented line (exclusive). */
  to: number;
  /** Exact slice of the line text. */
  text: string;
  /** Semantic category of the token. */
  kind: WordTokenKind;
}

// ---------------------------------------------------------------------------
// Cached Intl.Segmenter instances (native C++ ICU inside V8 / JSC / SpiderMonkey)
// ---------------------------------------------------------------------------

type WordSegmenterLike = {
  segment(input: string): Iterable<{ segment: string; index: number; isWordLike?: boolean }>;
};

let zhWordSegmenter: WordSegmenterLike | null | undefined;
let jaWordSegmenter: WordSegmenterLike | null | undefined;
let graphemeSegmenter: { segment(input: string): Iterable<{ segment: string; index: number }> } | null | undefined;

function getZhWordSegmenter(): WordSegmenterLike | null {
  if (zhWordSegmenter !== undefined) return zhWordSegmenter;
  try {
    const Seg = (Intl as unknown as { Segmenter?: new (loc: string, opts: { granularity: string }) => WordSegmenterLike }).Segmenter;
    zhWordSegmenter = Seg ? new Seg('zh-CN', { granularity: 'word' }) : null;
  } catch {
    zhWordSegmenter = null;
  }
  return zhWordSegmenter;
}

function getJaWordSegmenter(): WordSegmenterLike | null {
  if (jaWordSegmenter !== undefined) return jaWordSegmenter;
  try {
    const Seg = (Intl as unknown as { Segmenter?: new (loc: string, opts: { granularity: string }) => WordSegmenterLike }).Segmenter;
    jaWordSegmenter = Seg ? new Seg('ja', { granularity: 'word' }) : null;
  } catch {
    jaWordSegmenter = null;
  }
  return jaWordSegmenter;
}

function getGraphemeSegmenter() {
  if (graphemeSegmenter !== undefined) return graphemeSegmenter;
  try {
    const Seg = (Intl as unknown as {
      Segmenter?: new (loc: string, opts: { granularity: string }) => {
        segment(input: string): Iterable<{ segment: string; index: number }>;
      };
    }).Segmenter;
    graphemeSegmenter = Seg ? new Seg('en', { granularity: 'grapheme' }) : null;
  } catch {
    graphemeSegmenter = null;
  }
  return graphemeSegmenter;
}

// ---------------------------------------------------------------------------
// Stage 1 & 2: Structural + Script Tokenizer Regexes
// ---------------------------------------------------------------------------

const HYBRID_ALTERNATIVES = [...HYBRID_CJK_LATIN_TERMS]
  .sort((a, b) => b.length - a.length)
  .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');

/**
 * Sticky master lexer capturing structural syntax, atomic technical tokens,
 * and strict Unicode script runs. Order matters: higher-specificity atomic
 * patterns run before generic script runs.
 */
const MASTER_TOKEN_RE = new RegExp(
  [
    // 1. Whitespace run
    '(?<ws>[ \\t]+)',
    // 2. Inline HTML / Markdown syntax markers (never fused into adjacent words)
    '(?<syntax><!--|-->|<\\/?(?:u|kbd|mark|sub|sup|del|ins|br\\s*\\/?)>|\\*\\*|__|~~|==|\\$\\$|`+|\\]\\()',
    // 3. Explicit CJK-Latin hybrid nouns (B站, C端, U盘, T恤, UP主, ...)
    `(?<hybrid>(?<![A-Za-z0-9_])(?:${HYBRID_ALTERNATIVES})(?![A-Za-z0-9_]))`,
    // 4. Atomic technical tokens:
    //    - C++, C#, F#, Objective-C
    //    - Well-known dotted framework names (Node.js, Next.js, Vue.js, Bun.sh, ...)
    //    - Dotted version / decimal numbers (v2.3.1, 3.14, 99.9%)
    //    - Hyphenated/slashed tech identifiers (UTF-8, GPT-4o, LLaMA-3.1, SHA-256, HTTP/2, TCP/IP, CI/CD, I/O)
    '(?<tech>' +
      '(?<![A-Za-z0-9_])(?:Objective-C|[Cc]\\+\\+|[CcFf]#)(?![A-Za-z0-9_])' +
      '|(?<![A-Za-z0-9_])(?:Node|Next|Nuxt|Vue|React|Three|Alpine|Solid|Express|Nest|Electron|Chart|D3|Socket|Preact|Svelte)\\.js(?![A-Za-z0-9_])' +
      '|(?<![A-Za-z0-9_])Bun\\.sh(?![A-Za-z0-9_])' +
      '|(?<![A-Za-z0-9_])(?:TCP\\/IP|CI\\/CD|I\\/O|HTTP\\/[123](?:\\.\\d)?)(?![A-Za-z0-9_])' +
      '|(?<![A-Za-z0-9_])[vV]?\\d+(?:\\.\\d+)+%?(?![A-Za-z0-9_])' +
      '|(?<![A-Za-z0-9_])[A-Za-z]{1,8}-\\d+(?:[A-Za-z0-9.]*)(?![A-Za-z0-9_])' +
      '|(?<![A-Za-z0-9_])\\d+(?:\\.\\d+)?%(?![A-Za-z0-9_])' +
    ')',
    // 5. Latin / ASCII identifier + numbers (supports snake_case, camelCase, don't, React19, 200KB)
    "(?<latin>[A-Za-z0-9](?:[A-Za-z0-9_]*(?:['’][A-Za-z]+)?)*)",
    // 6. Pure Han (CJK Ideographs) run -> routed to Stage 3 Viterbi DAG-DP
    '(?<han>\\p{Script=Han}+)',
    // 7. Pure Japanese Kana run -> routed to Intl.Segmenter('ja')
    '(?<kana>[\\p{Script=Hiragana}\\p{Script=Katakana}ー]+)',
    // 8. Pure Korean Hangul run
    '(?<hangul>\\p{Script=Hangul}+)',
    // 9. Extended Latin / Cyrillic / Greek / Arabic / other alphabetic scripts
    '(?<otherWord>[\\p{L}\\p{N}]+)',
  ].join('|'),
  'guy'
);

// ---------------------------------------------------------------------------
// Stage 3: Hybrid Viterbi Maximum-Probability DAG-DP for Han Spans
// ---------------------------------------------------------------------------

interface DagEdge {
  to: number;
  weight: number;
}

function addTrieEdges(
  run: string,
  startIdx: number,
  trie: TrieNode,
  maxLen: number,
  edges: DagEdge[]
): void {
  if (maxLen < 2) return;
  let node: TrieNode | undefined = trie;
  const limit = Math.min(run.length, startIdx + maxLen);
  for (let j = startIdx; j < limit; j++) {
    node = node.children.get(run[j]);
    if (!node) break;
    if (node.weight !== null && j > startIdx) {
      edges.push({ to: j + 1, weight: node.weight });
    }
  }
}

/**
 * Segment a contiguous Han run using a globally optimal backward Viterbi DP
 * over the merged DAG of:
 *   1. Native ICU `Intl.Segmenter('zh-CN')` statistical segments
 *   2. Static Modern Chinese + Engineering/AI Domain Lexicon Trie
 *   3. Document-Adaptive Unsupervised PMI + Entropy OOV Trie
 */
function segmentHanRunViterbi(
  run: string,
  baseOffset: number,
  oovCtx?: DocumentOovContext | null
): WordToken[] {
  const n = run.length;
  if (n === 0) return [];
  if (n === 1) {
    return [{ from: baseOffset, to: baseOffset + 1, text: run, kind: 'word' }];
  }

  const dag: DagEdge[][] = Array.from({ length: n }, () => []);

  // 1. Base single-character edges (unigram fallback)
  for (let i = 0; i < n; i++) {
    const ch = run[i];
    const singleWeight = CJK_FUNCTION_CHARS.has(ch) ? -5.2 : -6.0;
    dag[i].push({ to: i + 1, weight: singleWeight });
  }

  // 2. ICU statistical multi-char edges (~200K general Chinese dictionary)
  const zhSeg = getZhWordSegmenter();
  if (zhSeg) {
    for (const seg of zhSeg.segment(run)) {
      const len = seg.segment.length;
      if (len >= 2) {
        const start = seg.index;
        const end = start + len;
        if (start >= 0 && end <= n) {
          // Calibrated log-probability: strongly prefers ICU multi-char words
          // over single-char splits while allowing domain/OOV overrides when
          // those provide a strictly better global path.
          const icuWeight = -2.0 - 0.35 * len;
          dag[start].push({ to: end, weight: icuWeight });
        }
      }
    }
  }

  // 3. Domain Lexicon Trie edges + Document-Adaptive PMI/Entropy OOV Trie edges
  const { root: domainRoot, maxLen: domainMaxLen } = getDomainLexiconTrie();
  const hasOov = Boolean(oovCtx && oovCtx.maxLen >= 2);

  for (let i = 0; i < n; i++) {
    addTrieEdges(run, i, domainRoot, domainMaxLen, dag[i]);
    if (hasOov && oovCtx) {
      addTrieEdges(run, i, oovCtx.trie, oovCtx.maxLen, dag[i]);
    }
  }

  // 4. Backward Viterbi Dynamic Programming:
  //    bestScore[i] = max_{(i, j) in E} ( weight(i, j) + bestScore[j] )
  const bestScore = new Float64Array(n + 1);
  const bestNext = new Int32Array(n);
  bestScore[n] = 0;

  for (let i = n - 1; i >= 0; i--) {
    let maxScore = -Infinity;
    let chosenNext = i + 1;
    const edges = dag[i];

    for (let k = 0; k < edges.length; k++) {
      const edge = edges[k];
      const candidate = edge.weight + bestScore[edge.to];
      if (candidate > maxScore) {
        maxScore = candidate;
        chosenNext = edge.to;
      }
    }

    bestScore[i] = maxScore;
    bestNext[i] = chosenNext;
  }

  // 5. Reconstruct globally optimal word sequence
  const tokens: WordToken[] = [];
  let cursor = 0;
  while (cursor < n) {
    const next = bestNext[cursor] > cursor ? bestNext[cursor] : cursor + 1;
    tokens.push({
      from: baseOffset + cursor,
      to: baseOffset + next,
      text: run.slice(cursor, next),
      kind: 'word',
    });
    cursor = next;
  }

  return tokens;
}

function segmentKanaRun(run: string, baseOffset: number): WordToken[] {
  const jaSeg = getJaWordSegmenter();
  if (!jaSeg || run.length <= 1) {
    return [{ from: baseOffset, to: baseOffset + run.length, text: run, kind: 'word' }];
  }
  const tokens: WordToken[] = [];
  for (const seg of jaSeg.segment(run)) {
    const from = baseOffset + seg.index;
    const to = from + seg.segment.length;
    tokens.push({ from, to, text: seg.segment, kind: 'word' });
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// Line-Level Memoized Segmentation
// ---------------------------------------------------------------------------

const lineCache = new Map<string, WordToken[]>();
const MAX_LINE_CACHE_SIZE = 256;

/**
 * Segment a single line of Markdown / mixed CJK+English text into exact,
 * non-overlapping `WordToken`s covering `[0, lineText.length]`.
 */
export function segmentLine(
  lineText: string,
  oovCtx?: DocumentOovContext | null
): WordToken[] {
  if (!lineText) return [];

  const cacheKey = `${oovCtx?.id ?? 0}\u0000${lineText}`;
  const cached = lineCache.get(cacheKey);
  if (cached) return cached;

  const tokens: WordToken[] = [];
  const len = lineText.length;
  let pos = 0;

  while (pos < len) {
    MASTER_TOKEN_RE.lastIndex = pos;
    const m = MASTER_TOKEN_RE.exec(lineText);

    if (m && m.index === pos && m.groups) {
      const text = m[0];
      const end = pos + text.length;
      const g = m.groups;

      if (g.ws) {
        tokens.push({ from: pos, to: end, text, kind: 'whitespace' });
      } else if (g.syntax) {
        tokens.push({ from: pos, to: end, text, kind: 'syntax' });
      } else if (g.hybrid || g.tech || g.latin || g.hangul || g.otherWord) {
        tokens.push({ from: pos, to: end, text, kind: 'word' });
      } else if (g.han) {
        const hanTokens = segmentHanRunViterbi(text, pos, oovCtx);
        for (let i = 0; i < hanTokens.length; i++) tokens.push(hanTokens[i]);
      } else if (g.kana) {
        const kanaTokens = segmentKanaRun(text, pos);
        for (let i = 0; i < kanaTokens.length; i++) tokens.push(kanaTokens[i]);
      } else {
        tokens.push({ from: pos, to: end, text, kind: 'word' });
      }

      pos = end;
      continue;
    }

    // Punctuation, single Markdown char (`*`, `_`, `#`, `>`), or Emoji grapheme
    const gSeg = getGraphemeSegmenter();
    let step = 1;
    if (gSeg) {
      const slice = lineText.slice(pos, Math.min(len, pos + 16));
      const iter = gSeg.segment(slice)[Symbol.iterator]();
      const first = iter.next();
      if (!first.done && first.value.segment.length > 0) {
        step = first.value.segment.length;
      }
    } else {
      const cp = lineText.codePointAt(pos);
      step = cp !== undefined && cp > 0xffff ? 2 : 1;
    }

    const ch = lineText.slice(pos, pos + step);
    const isEmojiOrSymbol = /\p{Extended_Pictographic}/u.test(ch);
    tokens.push({
      from: pos,
      to: pos + step,
      text: ch,
      kind: isEmojiOrSymbol ? 'word' : 'punctuation',
    });
    pos += step;
  }

  if (lineCache.size >= MAX_LINE_CACHE_SIZE) {
    const oldest = lineCache.keys().next().value;
    if (oldest !== undefined) lineCache.delete(oldest);
  }
  lineCache.set(cacheKey, tokens);
  return tokens;
}

// ---------------------------------------------------------------------------
// Stage 4: Pointer-Side-Aware Token Lookup & Word Navigation
// ---------------------------------------------------------------------------

/**
 * Find the exact token in `lineText` targeted by column `col` with optional
 * CodeMirror pointer side bias `assoc`:
 *   - `assoc > 0`: click landed on the RIGHT side of boundary `col` (prefer token starting at `col`)
 *   - `assoc < 0`: click landed on the LEFT side of boundary `col` (prefer token ending at `col`)
 *   - `assoc === 0`: keyboard/caret query (prefer `'word'` token adjacent to `col`)
 */
export function findTokenAtColumn(
  lineText: string,
  col: number,
  assoc: -1 | 0 | 1 = 0,
  oovCtx?: DocumentOovContext | null
): WordToken | null {
  if (!lineText) return null;
  const clamped = Math.max(0, Math.min(col, lineText.length));
  const tokens = segmentLine(lineText, oovCtx);
  if (tokens.length === 0) return null;

  // 1. Strictly inside a token -> unambiguous
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (clamped > tok.from && clamped < tok.to) {
      return tok;
    }
  }

  // 2. Exactly on a token boundary: locate left and right adjacent tokens
  let leftTok: WordToken | null = null;
  let rightTok: WordToken | null = null;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.to === clamped) leftTok = tok;
    if (tok.from === clamped) {
      rightTok = tok;
      break;
    }
  }

  if (!leftTok) return rightTok;
  if (!rightTok) return leftTok;

  // When pointer side is known (mouse double-click via posAndSideAtCoords),
  // honor the exact side clicked unless it is whitespace next to a word when
  // the user clicked near the edge of the word.
  if (assoc > 0) {
    if (rightTok.kind !== 'whitespace') return rightTok;
    return leftTok.kind === 'word' ? leftTok : rightTok;
  }
  if (assoc < 0) {
    if (leftTok.kind !== 'whitespace') return leftTok;
    return rightTok.kind === 'word' ? rightTok : leftTok;
  }

  // Neutral caret (assoc === 0): prefer a `'word'` token over syntax/punctuation/whitespace
  if (rightTok.kind === 'word' && leftTok.kind !== 'word') return rightTok;
  if (leftTok.kind === 'word' && rightTok.kind !== 'word') return leftTok;
  return rightTok;
}

/**
 * Find the `'word'` token at `pos` in a full document string (used by inline
 * formatting shortcuts like Cmd+B / Cmd+U when the caret is collapsed).
 * Returns `null` if the caret is not touching a `'word'` token.
 */
export function findWordBoundsInDoc(
  docText: string,
  pos: number
): { from: number; to: number } | null {
  const clamped = Math.max(0, Math.min(pos, docText.length));
  const lineStart = docText.lastIndexOf('\n', clamped - 1) + 1;
  const nextNl = docText.indexOf('\n', clamped);
  const lineEnd = nextNl === -1 ? docText.length : nextNl;
  const lineText = docText.slice(lineStart, lineEnd);
  if (!lineText) return null;

  const oovCtx = buildDocumentOovContext(docText);
  const tok = findTokenAtColumn(lineText, clamped - lineStart, 0, oovCtx);
  if (!tok || tok.kind !== 'word') return null;

  return {
    from: lineStart + tok.from,
    to: lineStart + tok.to,
  };
}

/**
 * Move forward by `count` word tokens across the document (used for smart
 * keyboard Alt+Right / Emacs M-f word stepping).
 */
export function findNextWordEndInDoc(
  docText: string,
  pos: number,
  count = 1,
  oovCtx?: DocumentOovContext | null
): number {
  const ctx = oovCtx === undefined ? buildDocumentOovContext(docText) : oovCtx;
  let cur = Math.max(0, Math.min(pos, docText.length));

  for (let step = 0; step < count && cur < docText.length; step++) {
    let advanced = false;

    while (cur < docText.length) {
      if (docText[cur] === '\n') {
        cur += 1;
        continue;
      }

      const lineStart = docText.lastIndexOf('\n', cur - 1) + 1;
      const nextNl = docText.indexOf('\n', cur);
      const lineEnd = nextNl === -1 ? docText.length : nextNl;
      const lineText = docText.slice(lineStart, lineEnd);
      const col = cur - lineStart;
      const tokens = segmentLine(lineText, ctx);

      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.kind === 'word' && tok.to > col) {
          cur = lineStart + tok.to;
          advanced = true;
          break;
        }
      }

      if (advanced) break;
      cur = lineEnd < docText.length ? lineEnd + 1 : docText.length;
    }
  }

  return cur;
}

/**
 * Move backward by `count` word tokens across the document (used for smart
 * keyboard Alt+Left / Emacs M-b word stepping).
 */
export function findPrevWordStartInDoc(
  docText: string,
  pos: number,
  count = 1,
  oovCtx?: DocumentOovContext | null
): number {
  const ctx = oovCtx === undefined ? buildDocumentOovContext(docText) : oovCtx;
  let cur = Math.max(0, Math.min(pos, docText.length));

  for (let step = 0; step < count && cur > 0; step++) {
    let moved = false;

    while (cur > 0) {
      if (docText[cur - 1] === '\n') {
        cur -= 1;
        continue;
      }

      const lineStart = docText.lastIndexOf('\n', cur - 1) + 1;
      const nextNl = docText.indexOf('\n', cur);
      const lineEnd = nextNl === -1 ? docText.length : nextNl;
      const lineText = docText.slice(lineStart, lineEnd);
      const col = cur - lineStart;
      const tokens = segmentLine(lineText, ctx);

      for (let i = tokens.length - 1; i >= 0; i--) {
        const tok = tokens[i];
        if (tok.kind === 'word' && tok.from < col) {
          cur = lineStart + tok.from;
          moved = true;
          break;
        }
      }

      if (moved) break;
      cur = lineStart > 0 ? lineStart - 1 : 0;
    }
  }

  return cur;
}
