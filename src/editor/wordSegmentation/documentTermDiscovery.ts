/**
 * Document-Adaptive Unsupervised Chinese New-Word Discovery
 * (Pointwise Mutual Information + Left/Right Branching Entropy).
 *
 * Implements the classic unsupervised Chinese OOV discovery criterion
 * (Sun et al., 1998; Liang, 2005; Matrix67):
 *   1. Cohesion  — PMI(w) = min_{1 <= k < |w|} log2( P(w) / (P(w[0..k]) * P(w[k..])) )
 *   2. Freedom   — H(w) = min( H_left(w), H_right(w) )  (Shannon branching entropy)
 *
 * Runs over the active document in ~1-2 ms (cached per document text) so that
 * user-specific domain terms, project codenames, and emerging technical jargon
 * repeated in a document are automatically recognized as intact words on
 * double-click — even when absent from both ICU and the static lexicon.
 */

import {
  CJK_FUNCTION_CHARS,
  createTrieNode,
  insertTrieWord,
  type TrieNode,
} from './domainLexicon';

export interface DocumentOovContext {
  /** Cache identity key for line-level memoization. */
  id: number;
  /** Trie of unsupervised discovered terms for this document. */
  trie: TrieNode;
  /** Max length of discovered terms (2..4). */
  maxLen: number;
  /** List of discovered terms (useful for debugging & unit tests). */
  discoveredTerms: readonly string[];
}

const HAN_RUN_RE = /\p{Script=Han}+/gu;
const MAX_NGRAM = 4;
const MAX_SCAN_CHARS = 80_000;

let nextContextId = 1;
const docCache = new Map<string, DocumentOovContext>();
const MAX_DOC_CACHE_SIZE = 12;

function computeShannonEntropy(counts: Map<string, number>): number {
  let total = 0;
  for (const c of counts.values()) total += c;
  if (total <= 1 || counts.size <= 1) return 0;

  let h = 0;
  for (const c of counts.values()) {
    const p = c / total;
    h -= p * Math.log2(p);
  }
  return h;
}

function bumpNeighbor(
  table: Map<string, Map<string, number>>,
  gram: string,
  neighbor: string
): void {
  let map = table.get(gram);
  if (!map) {
    map = new Map<string, number>();
    table.set(gram, map);
  }
  map.set(neighbor, (map.get(neighbor) ?? 0) + 1);
}

/**
 * Extract document-adaptive OOV Han terms using PMI + Left/Right Entropy.
 * Results are LRU-cached by exact `docText` reference/value so interactive
 * clicks incur zero recomputation cost.
 */
export function buildDocumentOovContext(docText: string): DocumentOovContext {
  const existing = docCache.get(docText);
  if (existing) return existing;

  const trie = createTrieNode();
  const discoveredTerms: string[] = [];

  if (!docText || docText.length < 12) {
    const empty: DocumentOovContext = {
      id: nextContextId++,
      trie,
      maxLen: 0,
      discoveredTerms,
    };
    rememberContext(docText, empty);
    return empty;
  }

  const scanText =
    docText.length > MAX_SCAN_CHARS ? docText.slice(0, MAX_SCAN_CHARS) : docText;

  const gramFreq = new Map<string, number>();
  const leftNeighbors = new Map<string, Map<string, number>>();
  const rightNeighbors = new Map<string, Map<string, number>>();

  let totalHanChars = 0;
  let match: RegExpExecArray | null;
  HAN_RUN_RE.lastIndex = 0;

  while ((match = HAN_RUN_RE.exec(scanText)) !== null) {
    const run = match[0];
    const runStart = match.index;
    const runEnd = runStart + run.length;
    totalHanChars += run.length;

    // Boundary sentinel differentiates distinct non-Han surroundings (punctuation,
    // spaces, line breaks, Latin tokens) so terms at phrase boundaries still have
    // valid left/right freedom.
    const leftBoundary =
      runStart > 0 ? `^${scanText[runStart - 1]}` : '^BOS';
    const rightBoundary =
      runEnd < scanText.length ? `$${scanText[runEnd]}` : '$EOS';

    for (let i = 0; i < run.length; i++) {
      const maxK = Math.min(MAX_NGRAM, run.length - i);
      for (let len = 1; len <= maxK; len++) {
        const gram = run.slice(i, i + len);
        gramFreq.set(gram, (gramFreq.get(gram) ?? 0) + 1);

        if (len >= 2) {
          const leftCh = i > 0 ? run[i - 1] : leftBoundary;
          const rightCh = i + len < run.length ? run[i + len] : rightBoundary;
          bumpNeighbor(leftNeighbors, gram, leftCh);
          bumpNeighbor(rightNeighbors, gram, rightCh);
        }
      }
    }
  }

  // Only attempt statistical discovery when the document has enough Han text
  if (totalHanChars < 24) {
    const minimal: DocumentOovContext = {
      id: nextContextId++,
      trie,
      maxLen: 0,
      discoveredTerms,
    };
    rememberContext(docText, minimal);
    return minimal;
  }

  // Candidate scoring
  const minCount = totalHanChars >= 300 ? 3 : 2;
  const candidates: Array<{ term: string; freq: number; pmi: number; freedom: number }> = [];

  for (const [gram, freq] of gramFreq.entries()) {
    const len = gram.length;
    if (len < 2 || len > MAX_NGRAM) continue;
    if (freq < minCount) continue;

    // Reject candidates starting or ending with pure function particles (e.g. "的方", "模型和")
    if (CJK_FUNCTION_CHARS.has(gram[0]) || CJK_FUNCTION_CHARS.has(gram[len - 1])) {
      continue;
    }

    // 1. Scale-Invariant Cohesion: Bouma (2009) Normalized Pointwise Mutual Information (NPMI)
    //    NPMI(w) = PMI(w) / (-log2 P(w)) in [-1, +1], invariant to document length N.
    const pWhole = freq / totalHanChars;
    const selfInfo = -Math.log2(pWhole);
    if (selfInfo <= 0) continue;

    let minPmi = Infinity;
    let minNpmi = Infinity;
    for (let split = 1; split < len; split++) {
      const leftFreq = gramFreq.get(gram.slice(0, split)) ?? 1;
      const rightFreq = gramFreq.get(gram.slice(split)) ?? 1;
      const pLeft = leftFreq / totalHanChars;
      const pRight = rightFreq / totalHanChars;
      const pmi = Math.log2(pWhole / (pLeft * pRight));
      const npmi = pmi / selfInfo;
      if (pmi < minPmi) minPmi = pmi;
      if (npmi < minNpmi) minNpmi = npmi;
    }

    const npmiThreshold = len === 2 ? 0.68 : len === 3 ? 0.72 : 0.75;
    if (minNpmi < npmiThreshold || minPmi < 2.2) continue;

    // 2. Freedom: Left & Right branching entropy (must appear in genuinely varied contexts)
    const leftMap = leftNeighbors.get(gram);
    const rightMap = rightNeighbors.get(gram);
    const hLeft = leftMap ? computeShannonEntropy(leftMap) : 0;
    const hRight = rightMap ? computeShannonEntropy(rightMap) : 0;
    const minFreedom = Math.min(hLeft, hRight);
    const maxFreedom = Math.max(hLeft, hRight);

    // Require non-zero freedom on BOTH sides (at least 2 distinct left AND 2 distinct right contexts),
    // which filters out fragments strictly trapped inside a single repeated longer phrase.
    if (minFreedom < 0.45 || maxFreedom < 0.75) continue;

    candidates.push({ term: gram, freq, pmi: minNpmi, freedom: minFreedom });
  }

  // Sub-term suppression: if a longer term (e.g., "星云引擎") accounts for >=80%
  // of a sub-gram's occurrences ("云引"), suppress the fragment.
  const kept = new Map<string, { freq: number; pmi: number; freedom: number }>();
  candidates.sort((a, b) => b.term.length - a.term.length || b.pmi - a.pmi);

  for (const cand of candidates) {
    let dominated = false;
    for (const [longer, longerInfo] of kept.entries()) {
      if (longer.length > cand.term.length && longer.includes(cand.term)) {
        if (longerInfo.freq >= cand.freq * 0.8) {
          dominated = true;
          break;
        }
      }
    }
    if (!dominated) {
      kept.set(cand.term, { freq: cand.freq, pmi: cand.pmi, freedom: cand.freedom });
    }
  }

  let maxLen = 0;
  for (const [term, info] of kept.entries()) {
    // Slightly below static domain lexicon, strongly above ICU single-char splits
    const bonus = Math.min(0.35, Math.max(0, info.pmi - 0.65) * 0.9);
    const weight = -1.55 - 0.22 * term.length + bonus;
    insertTrieWord(trie, term, weight);
    discoveredTerms.push(term);
    if (term.length > maxLen) maxLen = term.length;
  }

  const ctx: DocumentOovContext = {
    id: nextContextId++,
    trie,
    maxLen,
    discoveredTerms,
  };
  rememberContext(docText, ctx);
  return ctx;
}

function rememberContext(docText: string, ctx: DocumentOovContext): void {
  if (docCache.size >= MAX_DOC_CACHE_SIZE) {
    const oldest = docCache.keys().next().value;
    if (oldest !== undefined) docCache.delete(oldest);
  }
  docCache.set(docText, ctx);
}
