/**
 * Intelligent Sequence-Consensus List Prefix Analyzer & Converter
 *
 * Instead of brittle hardcoded single-line regexes, this module parses every
 * line into structured multi-script numeral/bullet grammar tokens and scores
 * structural consensus + ordinal monotonicity across the selected block.
 *
 * Capabilities:
 * - Converts informal/tight numbering (`1.Transformer`, `10.列表...`, `一、...`,
 *   `(1)...`, `（二）...`, `①...`, `a)...`, `I. ...`, `•...`, `☐ ...`) directly
 *   into canonical Markdown lists without ever producing `1. 1.Transformer`.
 * - Self-heals accidentally doubled prefixes (`1. 1.Transformer` -> `1. Transformer`).
 * - Protects real prose numbers (`3.14 是圆周率`, `2026年计划`, `3D高斯渲染`,
 *   `A. Einstein`, `v2.0`) from false-positive stripping.
 * - Preserves blank separator lines in multi-line selections cleanly.
 */

export type ListTargetKind = 'bullet' | 'ordered' | 'task';

export type PrefixFamily =
  | 'canonical-task'
  | 'canonical-bullet'
  | 'canonical-ol'
  | 'informal-task'
  | 'informal-bullet'
  | 'arabic'
  | 'chinese'
  | 'circled'
  | 'roman'
  | 'alpha-lower'
  | 'alpha-upper';

export type PrefixShape =
  | 'canonical'
  | 'dot'
  | 'pause'
  | 'paren-right'
  | 'paren-both'
  | 'bracket-both'
  | 'self-delimited'
  | 'bullet';

export interface ParsedPrefixToken {
  family: PrefixFamily;
  shape: PrefixShape;
  /** Raw numeral token (for contextual Roman vs Alphabetic disambiguation, e.g. `I.` followed by `II.`) */
  rawToken?: string;
  /** Numeric ordinal value (1-based) for numbered families, or null for bullets/tasks */
  ordinal: number | null;
  /** True when the prefix is already valid CommonMark / GFM syntax */
  isCanonical: boolean;
  /** True when this token requires multi-line sequence consensus to avoid prose false positives */
  requiresConsensus: boolean;
  /** Character length of the prefix token (excluding leading indent) */
  length: number;
  /** Remaining body text after stripping this prefix */
  rest: string;
}

const CJK_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  壹: 1,
  贰: 2,
  叁: 3,
  肆: 4,
  伍: 5,
  陆: 6,
  柒: 7,
  捌: 8,
  玖: 9,
};

const CJK_UNITS: Record<string, number> = {
  十: 10,
  拾: 10,
  百: 100,
  佰: 100,
};

/**
 * General Chinese numeral parser for 1..999 (e.g., 一, 十, 十一, 二十三, 一百零五).
 */
export function parseChineseNumeral(raw: string): number | null {
  if (!raw || raw.length > 6) return null;
  let total = 0;
  let current = 0;
  let sawAny = false;

  for (const ch of raw) {
    if (ch in CJK_DIGITS) {
      current = CJK_DIGITS[ch];
      sawAny = true;
    } else if (ch in CJK_UNITS) {
      const unit = CJK_UNITS[ch];
      total += (current === 0 ? 1 : current) * unit;
      current = 0;
      sawAny = true;
    } else {
      return null;
    }
  }

  if (!sawAny) return null;
  const value = total + current;
  return value >= 1 && value <= 999 ? value : null;
}

const ROMAN_VALS: Record<string, number> = {
  I: 1,
  V: 5,
  X: 10,
  L: 50,
  C: 100,
};

/**
 * General Roman numeral parser for 1..100 (case-consistent: all upper or all lower).
 */
export function parseRomanNumeral(raw: string): number | null {
  if (!raw || raw.length > 7) return null;
  const isUpper = raw === raw.toUpperCase();
  const isLower = raw === raw.toLowerCase();
  if (!isUpper && !isLower) return null;

  const upper = raw.toUpperCase();
  if (!/^C?X{0,3}(?:IX|IV|V?I{0,3})$/.test(upper) && !/^L?X{0,3}(?:IX|IV|V?I{0,3})$/.test(upper)) {
    return null;
  }

  let total = 0;
  for (let i = 0; i < upper.length; i++) {
    const cur = ROMAN_VALS[upper[i]];
    const next = i + 1 < upper.length ? ROMAN_VALS[upper[i + 1]] : 0;
    if (!cur) return null;
    total += cur < next ? -cur : cur;
  }
  return total >= 1 && total <= 100 ? total : null;
}

/**
 * Decodes Unicode circled / parenthesized / dotted numeral characters (①..㊿, ⑴..⒇, ⒈..⒛, ❶..❿, ㊀..㊉).
 */
export function parseUnicodeOrdinalChar(ch: string): number | null {
  if (!ch) return null;
  const cp = ch.codePointAt(0);
  if (cp === undefined) return null;
  // ① - ⑳ (1..20)
  if (cp >= 0x2460 && cp <= 0x2473) return cp - 0x2460 + 1;
  // ⑴ - ⒇ (1..20)
  if (cp >= 0x2474 && cp <= 0x2487) return cp - 0x2474 + 1;
  // ⒈ - ⒛ (1..20)
  if (cp >= 0x2488 && cp <= 0x249b) return cp - 0x2488 + 1;
  // ❶ - ❿ (1..10)
  if (cp >= 0x2776 && cp <= 0x277f) return cp - 0x2776 + 1;
  // ㉑ - ㉟ (21..35)
  if (cp >= 0x3251 && cp <= 0x325f) return cp - 0x3251 + 21;
  // ㊀ - ㊉ (1..10)
  if (cp >= 0x3280 && cp <= 0x3289) return cp - 0x3280 + 1;
  // ㊱ - ㊿ (36..50)
  if (cp >= 0x32b1 && cp <= 0x32bf) return cp - 0x32b1 + 36;
  return null;
}

const CANONICAL_TASK_RE = /^([-*+][ \t]+\[[ xX]\][ \t]+)(.*)$/;
const CANONICAL_BULLET_RE = /^([-*+][ \t]+)(?!\[[ xX]\][ \t])(.*)$/;
const CANONICAL_OL_RE = /^(\d{1,4})([.)])[ \t]+(.*)$/;

const INFORMAL_TASK_RE = /^(?:(\[[ xX]\][ \t]+)|([☐☑☒✅⬜☑️][ \t]*))(.*)$/;
const INFORMAL_BULLET_RE = /^([•·◦▪▫▸▹►◆◇○●–—➢➤➔→✓✔][ \t]*)(.*)$/;

// Enclosed ordinals: (1), （1）, [1], 【1】, （一）, (a), (iv)
const ENCLOSED_RE = /^([(（\[【])([^)）\]】\s]{1,6})([)）\]】])([ \t]*)(.*)$/;

// Delimited ordinals: 1.Transformer, 10.列表, 1、内容, 一、内容, 1）内容, a)内容, II. 内容
// Strictly requires that a dot `.` is NOT immediately followed by a digit (protects `3.14`, `1.0.2`)
const DELIMITED_RE =
  /^(\d{1,4}|[一二两三四五六七八九十百零〇壹贰叁肆伍陆柒捌玖拾佰]{1,6}|[IVXLCDMivxlcdm]{1,7}|[a-zA-Z])([.．。、)）])([ \t]*)(.*)$/;

function classifyNumeralToken(
  token: string,
  shape: PrefixShape,
  hasSpace: boolean
): { family: PrefixFamily; ordinal: number; requiresConsensus: boolean } | null {
  if (/^\d{1,4}$/.test(token)) {
    const val = Number.parseInt(token, 10);
    // Reject years or huge numbers on single lines unless consensus confirms a sequence
    if (val < 1 || val > 999) return null;
    const requiresConsensus = val > 99 && !hasSpace;
    return { family: 'arabic', ordinal: val, requiresConsensus };
  }

  const zhVal = parseChineseNumeral(token);
  if (zhVal !== null) {
    return { family: 'chinese', ordinal: zhVal, requiresConsensus: false };
  }

  if (token.length === 1 && /^[a-z]$/.test(token)) {
    return {
      family: 'alpha-lower',
      ordinal: token.charCodeAt(0) - 96,
      // Single-line `a)` or `(a)` is very likely a list; `a.` needs consensus
      requiresConsensus: shape === 'dot',
    };
  }

  if (token.length === 1 && /^[A-Z]$/.test(token)) {
    return {
      family: 'alpha-upper',
      ordinal: token.charCodeAt(0) - 64,
      // Protect prose initials like "A. Einstein" on isolated lines
      requiresConsensus: shape === 'dot',
    };
  }

  const romanVal = parseRomanNumeral(token);
  if (romanVal !== null) {
    return {
      family: 'roman',
      ordinal: romanVal,
      // Multi-line consensus prevents stripping stray words/initials
      requiresConsensus: true,
    };
  }

  return null;
}

/**
 * Parses a single structural list prefix from the start of `body` (leading indent already removed).
 */
export function parseSingleListPrefix(body: string): ParsedPrefixToken | null {
  if (!body) return null;

  // 1. Canonical Markdown Task List
  const taskMatch = CANONICAL_TASK_RE.exec(body);
  if (taskMatch) {
    return {
      family: 'canonical-task',
      shape: 'canonical',
      ordinal: null,
      isCanonical: true,
      requiresConsensus: false,
      length: taskMatch[1].length,
      rest: taskMatch[2],
    };
  }

  // 2. Canonical Markdown Bullet List
  const bulletMatch = CANONICAL_BULLET_RE.exec(body);
  if (bulletMatch) {
    return {
      family: 'canonical-bullet',
      shape: 'canonical',
      ordinal: null,
      isCanonical: true,
      requiresConsensus: false,
      length: bulletMatch[1].length,
      rest: bulletMatch[2],
    };
  }

  // 3. Canonical Markdown Ordered List (`1. ` or `1) ` with whitespace)
  const olMatch = CANONICAL_OL_RE.exec(body);
  if (olMatch) {
    const val = Number.parseInt(olMatch[1], 10);
    return {
      family: 'canonical-ol',
      shape: 'canonical',
      ordinal: Number.isFinite(val) ? val : null,
      isCanonical: true,
      requiresConsensus: false,
      length: body.length - olMatch[3].length,
      rest: olMatch[3],
    };
  }

  // 4. Informal Task Checkboxes (`☐ Foo`, `[ ] Foo`, `✅ Foo`)
  const infTask = INFORMAL_TASK_RE.exec(body);
  if (infTask && infTask[3].length > 0) {
    const prefixLen = (infTask[1] ?? infTask[2] ?? '').length;
    return {
      family: 'informal-task',
      shape: 'bullet',
      ordinal: null,
      isCanonical: false,
      requiresConsensus: false,
      length: prefixLen,
      rest: infTask[3],
    };
  }

  // 5. Informal / Pasted Unicode Bullets (`•Foo`, `▪ Bar`)
  const infBullet = INFORMAL_BULLET_RE.exec(body);
  if (infBullet && infBullet[2].length > 0) {
    return {
      family: 'informal-bullet',
      shape: 'bullet',
      ordinal: null,
      isCanonical: false,
      requiresConsensus: false,
      length: infBullet[1].length,
      rest: infBullet[2],
    };
  }

  // 6. Self-delimited Unicode Circled / Parenthesized / Dotted Numerals (`①Foo`, `② Bar`)
  const firstChar = Array.from(body)[0];
  const circledOrd = parseUnicodeOrdinalChar(firstChar);
  if (circledOrd !== null) {
    const afterChar = body.slice(firstChar.length);
    const wsMatch = /^[ \t]*/.exec(afterChar);
    const wsLen = wsMatch ? wsMatch[0].length : 0;
    const rest = afterChar.slice(wsLen);
    if (rest.length > 0) {
      return {
        family: 'circled',
        shape: 'self-delimited',
        ordinal: circledOrd,
        isCanonical: false,
        requiresConsensus: false,
        length: firstChar.length + wsLen,
        rest,
      };
    }
  }

  // 7. Enclosed Ordinals (`(1)Foo`, `（一）Foo`, `[2] Bar`, `【3】Baz`)
  const enclosed = ENCLOSED_RE.exec(body);
  if (enclosed) {
    const [, open, inner, close, ws, rest] = enclosed;
    const validPair =
      (open === '(' && (close === ')' || close === '）')) ||
      (open === '（' && (close === '）' || close === ')')) ||
      (open === '[' && close === ']') ||
      (open === '【' && close === '】');
    if (validPair && rest.length > 0) {
      const shape: PrefixShape =
        open === '[' || open === '【' ? 'bracket-both' : 'paren-both';
      const classified = classifyNumeralToken(inner, shape, ws.length > 0);
      if (classified) {
        return {
          family: classified.family,
          shape,
          rawToken: inner,
          ordinal: classified.ordinal,
          isCanonical: false,
          requiresConsensus: classified.requiresConsensus,
          length: open.length + inner.length + close.length + ws.length,
          rest,
        };
      }
    }
  }

  // 8. Delimited Ordinals (`1.Transformer`, `10.列表...`, `一、内容`, `1）内容`, `a)内容`)
  const delimited = DELIMITED_RE.exec(body);
  if (delimited) {
    const [, numTok, delim, ws, rest] = delimited;
    // Reject decimal numbers / semver (`3.14`, `1.0.2`): dot followed immediately by digit
    if ((delim === '.' || delim === '．') && ws.length === 0 && /^\d/.test(rest)) {
      return null;
    }
    // Reject bare trailing period with no body content
    if (!rest) return null;

    const shape: PrefixShape =
      delim === '.' || delim === '．' || delim === '。'
        ? 'dot'
        : delim === '、'
          ? 'pause'
          : 'paren-right';

    const classified = classifyNumeralToken(numTok, shape, ws.length > 0);
    if (classified) {
      return {
        family: classified.family,
        shape,
        rawToken: numTok,
        ordinal: classified.ordinal,
        isCanonical: false,
        requiresConsensus: classified.requiresConsensus,
        length: numTok.length + delim.length + ws.length,
        rest,
      };
    }
  }

  return null;
}

function signatureKey(token: ParsedPrefixToken): string {
  return `${token.family}:${token.shape}`;
}

/**
 * Contextually resolves single-letter Roman numerals (`I`, `V`, `X`, `i`, `v`, `x`)
 * when sibling lines in the same block use multi-character Roman numerals (`II`, `III`, `IV`, ...).
 * Preserves alphabetic sequences (`G.`, `H.`, `I.`, `J.`) when no multi-char Roman siblings exist!
 */
function disambiguateRomanVsAlpha(tokens: Array<ParsedPrefixToken | null>): void {
  const romanShapes = new Set<PrefixShape>();
  for (const tok of tokens) {
    if (tok && tok.family === 'roman') {
      romanShapes.add(tok.shape);
    }
  }
  if (romanShapes.size === 0) return;

  for (const tok of tokens) {
    if (!tok || !tok.rawToken) continue;
    if (
      (tok.family === 'alpha-upper' || tok.family === 'alpha-lower') &&
      romanShapes.has(tok.shape)
    ) {
      const romanVal = parseRomanNumeral(tok.rawToken);
      if (romanVal !== null) {
        tok.family = 'roman';
        tok.ordinal = romanVal;
        tok.requiresConsensus = true;
      }
    }
  }
}

/**
 * Evaluates multi-line consensus across a layer of parsed tokens.
 * Returns the set of signature keys that form a strong structural list pattern
 * (e.g., ≥2 items with monotonic ordinals or shared bullet/ordinal signature).
 */
function computeConsensusSignatures(
  tokens: ReadonlyArray<ParsedPrefixToken | null>
): Set<string> {
  const bySignature = new Map<string, ParsedPrefixToken[]>();
  for (const tok of tokens) {
    if (!tok) continue;
    const key = signatureKey(tok);
    const list = bySignature.get(key) ?? [];
    list.push(tok);
    bySignature.set(key, list);
  }

  const strong = new Set<string>();
  for (const [key, list] of bySignature.entries()) {
    if (list.length < 2) continue;
    const ordinals = list
      .map((t) => t.ordinal)
      .filter((v): v is number => v !== null);

    if (ordinals.length === 0) {
      // Bullet / task uniform consensus
      strong.add(key);
      continue;
    }

    // Check monotonic / sequential progression (allows nested resets back to 1)
    let sequentialPairs = 0;
    for (let i = 1; i < ordinals.length; i++) {
      const prev = ordinals[i - 1];
      const cur = ordinals[i];
      if (cur === prev + 1 || (cur > prev && cur - prev <= 3) || cur === 1) {
        sequentialPairs++;
      }
    }
    if (sequentialPairs >= Math.max(1, Math.floor((ordinals.length - 1) * 0.6))) {
      strong.add(key);
    }
  }

  return strong;
}

function isCanonicalMatchForTarget(
  token: ParsedPrefixToken | null,
  targetKind: ListTargetKind
): boolean {
  if (!token || !token.isCanonical) return false;
  if (targetKind === 'task') return token.family === 'canonical-task';
  if (targetKind === 'bullet') return token.family === 'canonical-bullet';
  return token.family === 'canonical-ol';
}

export interface SmartListConversionResult {
  lines: string[];
  /** True when the operation toggled an already-clean canonical list back to plain paragraphs */
  toggledOff: boolean;
  /** Number of informal or duplicated prefixes healed/normalized */
  healedCount: number;
}

/**
 * Intelligently converts or toggles a selected block of lines to the target Markdown list kind.
 */
export function convertLinesToListSmart(
  rawLines: readonly string[],
  targetKind: ListTargetKind
): SmartListConversionResult {
  if (rawLines.length === 0) {
    return { lines: [], toggledOff: false, healedCount: 0 };
  }

  const nonEmptyIndices: number[] = [];
  const indents: string[] = [];
  const bodies: string[] = [];
  const outerTokens: Array<ParsedPrefixToken | null> = [];
  const innerTokens: Array<ParsedPrefixToken | null> = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const m = /^([ \t]*)(.*)$/.exec(line);
    const indent = m ? m[1] : '';
    const body = m ? m[2] : line;
    indents.push(indent);
    bodies.push(body);

    if (body.trim().length > 0) {
      nonEmptyIndices.push(i);
      const outer = parseSingleListPrefix(body);
      outerTokens.push(outer);
      // Detect accidentally doubled prefixes such as `1. 1.Transformer` or `- •Foo`
      const inner = outer ? parseSingleListPrefix(outer.rest) : null;
      innerTokens.push(inner);
    } else {
      outerTokens.push(null);
      innerTokens.push(null);
    }
  }

  // Single empty line selected -> insert starter list prefix on that line
  if (nonEmptyIndices.length === 0) {
    const starter =
      targetKind === 'task'
        ? '- [ ] '
        : targetKind === 'bullet'
          ? '- '
          : '1. ';
    return {
      lines: rawLines.map((l, idx) => (idx === 0 ? `${indents[idx]}${starter}` : l)),
      toggledOff: false,
      healedCount: 0,
    };
  }

  disambiguateRomanVsAlpha(outerTokens);
  disambiguateRomanVsAlpha(innerTokens);

  const outerStrong = computeConsensusSignatures(outerTokens);
  const innerStrong = computeConsensusSignatures(innerTokens);

  const shouldStripToken = (
    tok: ParsedPrefixToken | null,
    strongSet: Set<string>
  ): boolean => {
    if (!tok) return false;
    if (!tok.requiresConsensus) return true;
    return strongSet.has(signatureKey(tok));
  };

  // Detect whether any canonical line carries a redundant inner list prefix (e.g. `1. 1.Transformer`)
  const hasAnyDuplicateInner = nonEmptyIndices.some((i) => {
    const outer = outerTokens[i];
    const inner = innerTokens[i];
    if (!outer || !inner) return false;
    if (shouldStripToken(inner, innerStrong)) {
      // Confirm inner is genuinely a duplicate list marker (either strong consensus,
      // same ordinal as outer like `1. 1.Foo`, or non-consensus-gated bullet/ordinal)
      return (
        innerStrong.has(signatureKey(inner)) ||
        (outer.ordinal !== null && inner.ordinal === outer.ordinal) ||
        inner.family === 'informal-bullet' ||
        inner.family === 'circled'
      );
    }
    return false;
  });

  // Toggle OFF only if every non-empty line is ALREADY cleanly in targetKind with ZERO duplicate inner prefixes
  const allCleanTargetKind =
    !hasAnyDuplicateInner &&
    nonEmptyIndices.every((i) => isCanonicalMatchForTarget(outerTokens[i], targetKind));

  let healedCount = 0;
  const indentCounters = new Map<number, number>();
  const outLines = rawLines.map((originalLine, i) => {
    const body = bodies[i];
    if (body.trim().length === 0) {
      // Preserve blank separator lines inside multi-line selections untouched
      return originalLine;
    }

    const indent = indents[i];
    const outer = outerTokens[i];
    const inner = innerTokens[i];

    let cleanContent = body;

    if (shouldStripToken(outer, outerStrong)) {
      cleanContent = outer!.rest;
      if (!outer!.isCanonical) {
        healedCount += 1;
      }
      // Also peel redundant duplicate inner prefix (`1. 1.Transformer` -> `Transformer`)
      if (
        hasAnyDuplicateInner &&
        inner &&
        shouldStripToken(inner, innerStrong)
      ) {
        cleanContent = inner.rest;
        healedCount += 1;
      }
    }

    if (allCleanTargetKind) {
      return `${indent}${cleanContent}`;
    }

    if (targetKind === 'task') {
      return `${indent}- [ ] ${cleanContent}`;
    }
    if (targetKind === 'bullet') {
      return `${indent}- ${cleanContent}`;
    }

    // Track sequential numbering per visual indent depth
    const visualIndent = indent.replace(/\t/g, '  ').length;
    const nextNum = (indentCounters.get(visualIndent) ?? 0) + 1;
    indentCounters.set(visualIndent, nextNum);
    // Reset deeper nested counters when returning to a shallower level
    for (const depth of Array.from(indentCounters.keys())) {
      if (depth > visualIndent) {
        indentCounters.delete(depth);
      }
    }
    return `${indent}${nextNum}. ${cleanContent}`;
  });

  return {
    lines: outLines,
    toggledOff: allCleanTargetKind,
    healedCount,
  };
}
