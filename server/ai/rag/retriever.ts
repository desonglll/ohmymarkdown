import type { DurableStorageEngine } from '../../storage.ts';
import type { AiRouter } from '../router.ts';
import type { RagSourceRef, WorkspaceRagStats } from '../types.ts';
import {
  chunkMarkdownDocument,
  extractWikiLinkTargets,
} from './chunker.ts';
import { WorkspaceRagIndexStore, type StoredChunkRow } from './indexStore.ts';

export interface RetrievedContextBlock {
  chunk: StoredChunkRow;
  score: number;
  matchKind: RagSourceRef['matchKind'];
}

export interface RetrievalOutput {
  contextText: string;
  sources: RagSourceRef[];
}

const RRF_K = 60;
const EMBED_BATCH_SIZE = 16;
const RAG_CACHE_TTL_MS = 20_000;
const RAG_CACHE_MAX_ENTRIES = 48;
const EXTERNAL_RAG_SOFT_TIMEOUT_MS = 260;

interface RagCacheEntry {
  workspaceId: string;
  expiresAt: number;
  result: RetrievalOutput;
}

/**
 * Race an external RAG API call (Embedding / Rerank) against a tight soft timeout.
 * If the upstream API spikes, immediately returns null so local SQLite FTS5 BM25 +
 * [[Concept]] recall serves the completion with zero perceived stutter.
 */
async function withSoftTimeout<T>(
  promise: Promise<T | null>,
  timeoutMs: number
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise.catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Low-footprint Workspace Hybrid RAG Engine:
 * - Lazy incremental sync on read/write (only re-chunks changed docs by sha256)
 * - Throttled serial background Embedding API worker (never spikes server CPU/RAM)
 * - 3-signal Hybrid Recall: SQLite FTS5 BM25 + External Embedding API + [[Wiki-Link]] Concept Boost
 * - Optional External Rerank API pass + strict Token Budget Packer
 */
export class WorkspaceRagEngine {
  private readonly storage: DurableStorageEngine;
  private readonly router: AiRouter;
  private readonly store: WorkspaceRagIndexStore;
  private readonly dirtyWorkspaces = new Set<string>();
  private readonly syncedWorkspaces = new Set<string>();
  private readonly indexingWorkspaces = new Set<string>();
  private readonly retrievalCache = new Map<string, RagCacheEntry>();

  constructor(options: {
    storage: DurableStorageEngine;
    router: AiRouter;
    dataDir: string;
  }) {
    this.storage = options.storage;
    this.router = options.router;
    this.store = new WorkspaceRagIndexStore(options.dataDir);
  }

  shutdown(): void {
    this.store.shutdown();
  }

  /**
   * O(1) non-blocking dirty flag called whenever a user saves/deletes a document.
   */
  markWorkspaceDirty(workspaceId: string): void {
    this.dirtyWorkspaces.add(workspaceId);
    // Invalidate short-window retrieval cache for this workspace
    for (const [k, entry] of this.retrievalCache) {
      if (entry.workspaceId === workspaceId) {
        this.retrievalCache.delete(k);
      }
    }
  }

  getStats(workspaceId: string): WorkspaceRagStats {
    return this.store.getStats(
      workspaceId,
      this.router.getEmbeddingFingerprint(),
      this.indexingWorkspaces.has(workspaceId)
    );
  }

  /**
   * Incrementally syncs changed/deleted Markdown files into the workspace's on-disk SQLite FTS5 store.
   * Fast enough (< 15ms for incremental delta) to run right before retrieval.
   */
  async syncWorkspaceIncremental(workspaceId: string): Promise<void> {
    if (this.syncedWorkspaces.has(workspaceId) && !this.dirtyWorkspaces.has(workspaceId)) {
      return;
    }
    this.dirtyWorkspaces.delete(workspaceId);

    const docs = await this.storage.listDocs(workspaceId, false);
    const existingHashes = this.store.getIndexedDocHashes(workspaceId);
    const activeIds = new Set<string>();

    for (const meta of docs) {
      activeIds.add(meta.id);
      if (existingHashes.get(meta.id) === meta.sha256) continue;

      const fullDoc = await this.storage.getDoc(workspaceId, meta.id);
      if (!fullDoc) continue;
      const chunks = chunkMarkdownDocument(fullDoc.title, fullDoc.folder, fullDoc.content);
      this.store.upsertDocumentChunks(
        workspaceId,
        {
          docId: fullDoc.id,
          docSha: fullDoc.sha256,
          title: fullDoc.title,
          folder: fullDoc.folder,
          tags: fullDoc.tags,
          updatedAt: fullDoc.updatedAt,
        },
        chunks
      );
    }

    // Prune deleted docs
    for (const oldId of existingHashes.keys()) {
      if (!activeIds.has(oldId)) {
        this.store.deleteDocument(workspaceId, oldId);
      }
    }

    this.syncedWorkspaces.add(workspaceId);

    // Kick off throttled background embedding if an Embedding API model is configured
    this.scheduleBackgroundEmbedding(workspaceId);
  }

  /**
   * Trigger a full rebuild (e.g. after admin switches Embedding model).
   */
  async triggerFullReindex(workspaceId: string): Promise<WorkspaceRagStats> {
    this.store.clearWorkspace(workspaceId);
    this.syncedWorkspaces.delete(workspaceId);
    this.dirtyWorkspaces.add(workspaceId);
    await this.syncWorkspaceIncremental(workspaceId);
    return this.getStats(workspaceId);
  }

  private scheduleBackgroundEmbedding(workspaceId: string): void {
    const fingerprint = this.router.getEmbeddingFingerprint();
    if (!fingerprint) return;
    if (this.indexingWorkspaces.has(workspaceId)) return;

    this.indexingWorkspaces.add(workspaceId);
    void (async () => {
      try {
        // Process at most 12 batches (192 chunks) per wake cycle to stay gentle on API rate limits & RAM
        for (let round = 0; round < 12; round++) {
          const fpNow = this.router.getEmbeddingFingerprint();
          if (!fpNow) break;
          const pending = this.store.getUnembeddedChunks(workspaceId, fpNow, EMBED_BATCH_SIZE);
          if (pending.length === 0) break;

          const res = await this.router.embedTexts(
            pending.map((p) => p.contextualText)
          );
          if (!res || res.vectors.length !== pending.length) break;

          this.store.saveEmbeddings(
            workspaceId,
            res.fingerprint,
            pending.map((p, idx) => ({
              contentHash: p.contentHash,
              vector: res.vectors[idx],
            }))
          );
          // Yield briefly between batches so HTTP requests stay snappy
          await new Promise((r) => setTimeout(r, 120));
        }
      } catch {
        // Best-effort background embedding
      } finally {
        this.indexingWorkspaces.delete(workspaceId);
      }
    })();
  }

  /**
   * Hybrid Knowledge Base Retrieval with strict token budget & multi-user isolation.
   */
  async retrieveForCompletion(params: {
    workspaceId: string;
    currentDocId?: string;
    currentFolder?: string;
    currentTags?: string[];
    prefix: string;
    suffix: string;
    instruction?: string;
    maxContextTokens?: number;
    maxChunks?: number;
    signal?: AbortSignal;
  }): Promise<RetrievalOutput> {
    // Fast-path: 20-second short-window cache for continuous Tab->Tab->Tab in the same doc/section
    // Skips redundant external Embedding API round-trips (~150-300ms saved per Tab!)
    const now = Date.now();
    const normInstruction = (params.instruction ?? '').trim().slice(0, 120);
    const coarseBucket = Math.floor(params.prefix.length / 400);
    const cacheKey = `${params.workspaceId}::${params.currentDocId ?? ''}::${coarseBucket}::${normInstruction}`;
    const cached = this.retrievalCache.get(cacheKey);
    if (cached && cached.expiresAt > now && !this.dirtyWorkspaces.has(params.workspaceId)) {
      return cached.result;
    }

    await this.syncWorkspaceIncremental(params.workspaceId);

    // Focus query on the immediate local window around cursor + steering instruction
    const tailPrefix = params.prefix.slice(-520);
    const headSuffix = params.suffix.slice(0, 180);
    const queryText = [params.instruction ?? '', tailPrefix, headSuffix]
      .filter(Boolean)
      .join('\n')
      .trim();

    if (!queryText) {
      return { contextText: '', sources: [] };
    }

    const rrfScores = new Map<
      number,
      {
        chunk: StoredChunkRow;
        score: number;
        hasLexical: boolean;
        hasSemantic: boolean;
        isConcept: boolean;
      }
    >();

    const addHit = (
      chunk: StoredChunkRow,
      delta: number,
      kind: 'lexical' | 'semantic' | 'concept'
    ) => {
      const existing = rrfScores.get(chunk.chunkId);
      if (existing) {
        existing.score += delta;
        if (kind === 'lexical') existing.hasLexical = true;
        if (kind === 'semantic') existing.hasSemantic = true;
        if (kind === 'concept') existing.isConcept = true;
      } else {
        rrfScores.set(chunk.chunkId, {
          chunk,
          score: delta,
          hasLexical: kind === 'lexical',
          hasSemantic: kind === 'semantic',
          isConcept: kind === 'concept',
        });
      }
    };

    // Signal 1: On-disk SQLite FTS5 BM25 lexical recall (works even without Embedding API)
    const lexicalHits = this.store.searchLexical(
      params.workspaceId,
      queryText,
      params.currentDocId,
      24
    );
    lexicalHits.forEach((hit, idx) => {
      addHit(hit, 1 / (RRF_K + idx + 1), 'lexical');
    });

    // Signal 2: Direct [[Wiki-Link]] Concept Vault & linked note lookup
    const referencedTitles = extractWikiLinkTargets(
      `${tailPrefix}\n${params.instruction ?? ''}`
    );
    if (referencedTitles.length > 0) {
      const linkedChunks = this.store.findChunksByTitles(
        params.workspaceId,
        referencedTitles,
        params.currentDocId,
        6
      );
      linkedChunks.forEach((chunk, idx) => {
        addHit(chunk, 0.032 / (idx + 1), 'concept');
      });
    }

    // Signal 3: External Embedding API dense semantic recall (bounded by 260ms soft timeout circuit breaker)
    const embedFp = this.router.getEmbeddingFingerprint();
    if (embedFp && !params.signal?.aborted) {
      const queryEmbed = await withSoftTimeout(
        this.router.embedTexts([queryText.slice(0, 1200)], params.signal),
        EXTERNAL_RAG_SOFT_TIMEOUT_MS
      );
      if (queryEmbed && queryEmbed.vectors[0]) {
        const semanticHits = this.store.searchSemantic(
          params.workspaceId,
          queryEmbed.vectors[0],
          queryEmbed.fingerprint,
          params.currentDocId,
          18
        );
        semanticHits.forEach((hit, idx) => {
          addHit(hit, 1.15 / (RRF_K + idx + 1), 'semantic');
        });
      }
    }

    if (rrfScores.size === 0) {
      return { contextText: '', sources: [] };
    }

    // Structural graph priors: Concept Vault folder, same folder, overlapping tags
    const tagSet = new Set((params.currentTags ?? []).map((t) => t.toLowerCase()));
    const candidates = Array.from(rrfScores.values()).map((item) => {
      let boost = 0;
      if (item.chunk.folder === '_concepts') boost += 0.004;
      if (params.currentFolder && item.chunk.folder === params.currentFolder) boost += 0.003;
      if (tagSet.size > 0 && item.chunk.tags.some((t) => tagSet.has(t.toLowerCase()))) {
        boost += 0.003;
      }
      return {
        ...item,
        score: item.score + boost,
      };
    });

    candidates.sort((a, b) => b.score - a.score);

    // Optional Stage 2: External Rerank API over top 12 candidates (bounded by 260ms soft timeout)
    const maxChunks = params.maxChunks ?? 4;
    let ranked = candidates.slice(0, 12);
    if (ranked.length > 1 && !params.signal?.aborted) {
      const reranked = await withSoftTimeout(
        this.router.rerank(
          queryText.slice(0, 1000),
          ranked.map((r) => r.chunk.contextualText),
          maxChunks,
          params.signal
        ),
        EXTERNAL_RAG_SOFT_TIMEOUT_MS
      );
      if (reranked && reranked.length > 0) {
        const reordered: typeof ranked = [];
        for (const r of reranked) {
          const target = ranked[r.index];
          if (target) {
            reordered.push({ ...target, score: r.score });
          }
        }
        if (reordered.length > 0) {
          ranked = reordered;
        }
      }
    }

    // Strict Token Budget Packer (keeps TTFT low & context razor-sharp)
    const tokenBudget = params.maxContextTokens ?? 1350;
    let usedTokens = 0;
    const chosen: RetrievedContextBlock[] = [];
    const perDocCount = new Map<string, number>();

    for (const item of ranked) {
      if (chosen.length >= maxChunks) break;
      // Diversity guard: at most 2 chunks from the same document
      const docUsed = perDocCount.get(item.chunk.docId) ?? 0;
      if (docUsed >= 2) continue;

      if (usedTokens + item.chunk.estimatedTokens > tokenBudget && chosen.length > 0) {
        continue;
      }

      const matchKind: RagSourceRef['matchKind'] = item.isConcept
        ? 'concept'
        : item.hasLexical && item.hasSemantic
          ? 'hybrid'
          : item.hasSemantic
            ? 'semantic'
            : 'lexical';

      chosen.push({
        chunk: item.chunk,
        score: item.score,
        matchKind,
      });
      perDocCount.set(item.chunk.docId, docUsed + 1);
      usedTokens += item.chunk.estimatedTokens;
    }

    if (chosen.length === 0) {
      return { contextText: '', sources: [] };
    }

    const contextText = chosen
      .map((entry, idx) => `--- 参考片段 ${idx + 1} ---\n${entry.chunk.contextualText}`)
      .join('\n\n');

    const sources: RagSourceRef[] = chosen.map((entry) => ({
      docId: entry.chunk.docId,
      title: entry.chunk.docTitle.replace(/\.md$/i, ''),
      folder: entry.chunk.folder,
      heading: entry.chunk.headingPath,
      score: Number(entry.score.toFixed(4)),
      matchKind: entry.matchKind,
    }));

    const output: RetrievalOutput = { contextText, sources };
    if (this.retrievalCache.size >= RAG_CACHE_MAX_ENTRIES) {
      const oldestKey = this.retrievalCache.keys().next().value;
      if (oldestKey !== undefined) this.retrievalCache.delete(oldestKey);
    }
    this.retrievalCache.set(cacheKey, {
      workspaceId: params.workspaceId,
      expiresAt: Date.now() + RAG_CACHE_TTL_MS,
      result: output,
    });
    return output;
  }
}
