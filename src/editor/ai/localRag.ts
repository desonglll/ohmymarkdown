import type { MarkdownDocument } from '@/types';
import type { RagSourceRef } from '@/store/aiApi';

const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const NOTES_COMMENT_RE = /<!--\s*typomark:notes[\s\S]*?-->/g;
const WIKILINK_RE = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
const HEADING_RE = /^[ \t]{0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;

function tokenizeMixed(text: string): string[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  const out: string[] = [];

  const latin = lower.match(/[a-z0-9_+#.-]{2,32}/g);
  if (latin) {
    for (const w of latin) {
      const clean = w.replace(/^[.-]+|[.-]+$/g, '');
      if (clean.length >= 2) out.push(clean);
    }
  }

  const cjkRuns = lower.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      if (run.length === 1) {
        out.push(run);
      } else {
        for (let i = 0; i < run.length - 1; i++) {
          out.push(run.slice(i, i + 2));
        }
      }
    }
  }
  return out;
}

function extractWikiLinks(text: string): Set<string> {
  const out = new Set<string>();
  WIKILINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK_RE.exec(text)) !== null) {
    const t = m[1].trim().toLowerCase();
    if (t) out.add(t);
  }
  return out;
}

interface LocalChunk {
  docId: string;
  docTitle: string;
  folder: string;
  tags: string[];
  heading: string;
  contextualText: string;
  tokens: string[];
}

function splitDocIntoLightChunks(doc: MarkdownDocument): LocalChunk[] {
  const cleaned = doc.content
    .replace(FRONTMATTER_RE, '')
    .replace(NOTES_COMMENT_RE, '')
    .trim();
  if (!cleaned) return [];

  const title = doc.title.replace(/\.md$/i, '').trim() || 'Untitled';
  const lines = cleaned.split(/\r?\n/);
  const chunks: LocalChunk[] = [];
  let heading = '正文';
  let buf: string[] = [];

  const flush = () => {
    const body = buf.join('\n').trim();
    buf = [];
    if (!body) return;
    // Slice very long sections into ~900 char chunks
    for (let start = 0; start < body.length; start += 820) {
      const slice = body.slice(start, start + 900).trim();
      if (!slice) continue;
      const header = doc.folder
        ? `[文档: ${title} (${doc.folder}) | 章节: ${heading}]`
        : `[文档: ${title} | 章节: ${heading}]`;
      const contextualText = `${header}\n${slice}`;
      chunks.push({
        docId: doc.id,
        docTitle: title,
        folder: doc.folder,
        tags: doc.tags ?? [],
        heading,
        contextualText,
        tokens: tokenizeMixed(`${title} ${(doc.tags ?? []).join(' ')} ${contextualText}`),
      });
    }
  };

  let inFence = false;
  for (const line of lines) {
    if (/^[ \t]{0,3}(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      buf.push(line);
      continue;
    }
    if (!inFence) {
      const hm = HEADING_RE.exec(line);
      if (hm) {
        flush();
        heading = hm[2].trim();
        buf.push(line);
        continue;
      }
    }
    buf.push(line);
  }
  flush();
  return chunks;
}

/**
 * Pure client-side zero-server-overhead Workspace RAG over already-synced `allDocuments`.
 * Uses BM25 lexical scoring (CJK bigrams + Latin words) + [[Wiki-Link]] Concept Vault boost.
 * Typically executes in < 2ms with zero network requests and zero server RAM/CPU!
 */
export function retrieveLocalWorkspaceContext(params: {
  documents: MarkdownDocument[];
  currentDocId?: string;
  currentFolder?: string;
  currentTags?: string[];
  prefix: string;
  suffix: string;
  instruction?: string;
  maxChunks?: number;
  maxChars?: number;
}): { contextText: string; sources: RagSourceRef[] } {
  const {
    documents,
    currentDocId,
    currentFolder,
    currentTags,
    prefix,
    suffix,
    instruction,
    maxChunks = 4,
    maxChars = 2400,
  } = params;

  const queryWindow = [instruction ?? '', prefix.slice(-500), suffix.slice(0, 160)]
    .filter(Boolean)
    .join('\n');
  const queryTokens = Array.from(new Set(tokenizeMixed(queryWindow))).slice(0, 24);
  const wikiRefs = extractWikiLinks(`${prefix.slice(-500)}\n${instruction ?? ''}`);

  if (queryTokens.length === 0 && wikiRefs.size === 0) {
    return { contextText: '', sources: [] };
  }

  const allChunks: LocalChunk[] = [];
  for (const doc of documents) {
    if (doc.id === currentDocId) continue;
    allChunks.push(...splitDocIntoLightChunks(doc));
  }
  if (allChunks.length === 0) {
    return { contextText: '', sources: [] };
  }

  // Document frequency for BM25 IDF
  const df = new Map<string, number>();
  let totalLen = 0;
  for (const c of allChunks) {
    totalLen += c.tokens.length;
    const unique = new Set(c.tokens);
    for (const qt of queryTokens) {
      if (unique.has(qt)) df.set(qt, (df.get(qt) ?? 0) + 1);
    }
  }
  const avgLen = Math.max(1, totalLen / allChunks.length);
  const N = allChunks.length;
  const k1 = 1.2;
  const b = 0.75;
  const tagSet = new Set((currentTags ?? []).map((t) => t.toLowerCase()));

  const scored: Array<{ chunk: LocalChunk; score: number; isConcept: boolean }> = [];
  for (const chunk of allChunks) {
    let score = 0;
    const isConcept = wikiRefs.has(chunk.docTitle.toLowerCase());
    if (isConcept) score += 8.0;

    if (queryTokens.length > 0 && chunk.tokens.length > 0) {
      const tf = new Map<string, number>();
      for (const tok of chunk.tokens) {
        tf.set(tok, (tf.get(tok) ?? 0) + 1);
      }
      const lenNorm = 1 - b + (b * chunk.tokens.length) / avgLen;
      for (const qt of queryTokens) {
        const freq = tf.get(qt);
        if (!freq) continue;
        const docFreq = df.get(qt) ?? 0;
        const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
        score += idf * ((freq * (k1 + 1)) / (freq + k1 * lenNorm));
      }
    }

    if (score > 0.25) {
      if (chunk.folder === '_concepts') score += 0.35;
      if (currentFolder && chunk.folder === currentFolder) score += 0.25;
      if (tagSet.size > 0 && chunk.tags.some((t) => tagSet.has(t.toLowerCase()))) {
        score += 0.25;
      }
      scored.push({ chunk, score, isConcept });
    }
  }

  if (scored.length === 0) {
    return { contextText: '', sources: [] };
  }

  scored.sort((a, bItem) => bItem.score - a.score);

  const chosen: typeof scored = [];
  const perDoc = new Map<string, number>();
  let usedChars = 0;

  for (const item of scored) {
    if (chosen.length >= maxChunks) break;
    const docCnt = perDoc.get(item.chunk.docId) ?? 0;
    if (docCnt >= 2) continue;
    if (usedChars + item.chunk.contextualText.length > maxChars && chosen.length > 0) {
      continue;
    }
    chosen.push(item);
    perDoc.set(item.chunk.docId, docCnt + 1);
    usedChars += item.chunk.contextualText.length;
  }

  const contextText = chosen
    .map((entry, idx) => `--- 参考片段 ${idx + 1} ---\n${entry.chunk.contextualText}`)
    .join('\n\n');

  const sources: RagSourceRef[] = chosen.map((entry) => ({
    docId: entry.chunk.docId,
    title: entry.chunk.docTitle,
    folder: entry.chunk.folder,
    heading: entry.chunk.heading,
    score: Number(entry.score.toFixed(4)),
    matchKind: entry.isConcept ? 'concept' : 'lexical',
  }));

  return { contextText, sources };
}
