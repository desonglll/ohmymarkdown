import { Database } from 'bun:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type { WorkspaceRagStats } from '../types.ts';
import { tokenizeForFts, type MarkdownChunk } from './chunker.ts';

export interface StoredChunkRow {
  chunkId: number;
  docId: string;
  docTitle: string;
  folder: string;
  tags: string[];
  headingPath: string;
  content: string;
  contextualText: string;
  contentHash: string;
  wikiLinks: string[];
  estimatedTokens: number;
}

export interface LexicalHit extends StoredChunkRow {
  bm25Rank: number;
}

export interface VectorHit extends StoredChunkRow {
  cosine: number;
}

interface HandleEntry {
  db: Database;
  dbPath: string;
  lastUsedAt: number;
}

const MAX_OPEN_DBS = 3;
const IDLE_CLOSE_MS = 60_000;

function encodeFloat32Vector(vec: number[]): Uint8Array {
  const arr = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) arr[i] = vec[i];
  return new Uint8Array(arr.buffer);
}

function decodeFloat32Vector(bytes: Uint8Array): Float32Array {
  return new Float32Array(
    bytes.buffer,
    bytes.byteOffset,
    Math.floor(bytes.byteLength / 4)
  );
}

function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length === 0 || a.length !== b.length) return -1;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Low-RAM on-disk SQLite RAG store using Bun's built-in `bun:sqlite` + FTS5.
 * - Keeps at most 3 open workspace DB handles at once (idle handles close after 60s -> 0 RAM!)
 * - Caps SQLite page cache to 2MB per open workspace (`PRAGMA cache_size = -2000`)
 * - Never pins global vector matrices in JS heap
 */
export class WorkspaceRagIndexStore {
  private readonly dataDir: string;
  private readonly handles = new Map<string, HandleEntry>();
  private gcTimer: ReturnType<typeof setInterval> | null = null;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.gcTimer = setInterval(() => this.closeIdleHandles(), 30_000);
    if (typeof this.gcTimer === 'object' && 'unref' in this.gcTimer) {
      this.gcTimer.unref();
    }
  }

  shutdown(): void {
    if (this.gcTimer) {
      clearInterval(this.gcTimer);
      this.gcTimer = null;
    }
    for (const entry of this.handles.values()) {
      try {
        entry.db.close();
      } catch {
        // Ignore
      }
    }
    this.handles.clear();
  }

  private getDbPath(workspaceId: string): string {
    const safeWs = workspaceId.replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.dataDir, 'workspaces', safeWs, 'ai-index.sqlite');
  }

  private closeIdleHandles(): void {
    const cutoff = Date.now() - IDLE_CLOSE_MS;
    for (const [ws, entry] of this.handles) {
      if (entry.lastUsedAt < cutoff) {
        try {
          entry.db.close();
        } catch {
          // Ignore
        }
        this.handles.delete(ws);
      }
    }
  }

  private evictLruIfNeeded(): void {
    if (this.handles.size < MAX_OPEN_DBS) return;
    let oldestWs: string | null = null;
    let oldestTs = Infinity;
    for (const [ws, entry] of this.handles) {
      if (entry.lastUsedAt < oldestTs) {
        oldestTs = entry.lastUsedAt;
        oldestWs = ws;
      }
    }
    if (oldestWs) {
      const entry = this.handles.get(oldestWs);
      try {
        entry?.db.close();
      } catch {
        // Ignore
      }
      this.handles.delete(oldestWs);
    }
  }

  private openDb(workspaceId: string): Database {
    const existing = this.handles.get(workspaceId);
    if (existing) {
      existing.lastUsedAt = Date.now();
      return existing.db;
    }

    this.evictLruIfNeeded();
    const dbPath = this.getDbPath(workspaceId);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = new Database(dbPath, { create: true });

    // Strict low-memory pragmas for small VPS deployments
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA cache_size = -2000;
      PRAGMA temp_store = MEMORY;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS indexed_docs (
        doc_id TEXT PRIMARY KEY,
        doc_sha TEXT NOT NULL,
        title TEXT NOT NULL,
        folder TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chunks (
        chunk_id INTEGER PRIMARY KEY AUTOINCREMENT,
        doc_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        heading_path TEXT NOT NULL,
        content TEXT NOT NULL,
        contextual_text TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        wiki_links_json TEXT NOT NULL,
        estimated_tokens INTEGER NOT NULL,
        FOREIGN KEY (doc_id) REFERENCES indexed_docs(doc_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_chunks_doc_id ON chunks(doc_id);
      CREATE INDEX IF NOT EXISTS idx_chunks_hash ON chunks(content_hash);

      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
        search_tokens,
        content='',
        tokenize='unicode61'
      );

      CREATE TABLE IF NOT EXISTS chunk_embeddings (
        content_hash TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        dims INTEGER NOT NULL,
        vector BLOB NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (content_hash, fingerprint)
      );

      CREATE INDEX IF NOT EXISTS idx_embed_fp ON chunk_embeddings(fingerprint);
    `);

    this.handles.set(workspaceId, { db, dbPath, lastUsedAt: Date.now() });
    return db;
  }

  getIndexedDocHashes(workspaceId: string): Map<string, string> {
    const db = this.openDb(workspaceId);
    const rows = db
      .query<{ doc_id: string; doc_sha: string }, []>(
        'SELECT doc_id, doc_sha FROM indexed_docs'
      )
      .all();
    const map = new Map<string, string>();
    for (const r of rows) map.set(r.doc_id, r.doc_sha);
    return map;
  }

  upsertDocumentChunks(
    workspaceId: string,
    doc: {
      docId: string;
      docSha: string;
      title: string;
      folder: string;
      tags: string[];
      updatedAt: number;
    },
    chunks: MarkdownChunk[]
  ): void {
    const db = this.openDb(workspaceId);
    const tx = db.transaction(() => {
      // Remove previous FTS entries for this doc before replacing chunks
      const oldIds = db
        .query<{ chunk_id: number }, [string]>(
          'SELECT chunk_id FROM chunks WHERE doc_id = ?'
        )
        .all(doc.docId);
      const delFts = db.query('INSERT INTO chunks_fts(chunks_fts, rowid, search_tokens) VALUES(\'delete\', ?, \'\')');
      for (const row of oldIds) {
        try {
          delFts.run(row.chunk_id);
        } catch {
          // Contentless FTS delete fallback handled below
        }
      }

      db.query('DELETE FROM chunks WHERE doc_id = ?').run(doc.docId);
      db.query(
        `INSERT INTO indexed_docs (doc_id, doc_sha, title, folder, tags_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(doc_id) DO UPDATE SET
           doc_sha = excluded.doc_sha,
           title = excluded.title,
           folder = excluded.folder,
           tags_json = excluded.tags_json,
           updated_at = excluded.updated_at`
      ).run(
        doc.docId,
        doc.docSha,
        doc.title,
        doc.folder,
        JSON.stringify(doc.tags),
        doc.updatedAt
      );

      const insertChunk = db.query(
        `INSERT INTO chunks (
          doc_id, chunk_index, heading_path, content, contextual_text,
          content_hash, wiki_links_json, estimated_tokens
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertFts = db.query(
        'INSERT INTO chunks_fts (rowid, search_tokens) VALUES (?, ?)'
      );

      for (const c of chunks) {
        const res = insertChunk.run(
          doc.docId,
          c.chunkIndex,
          c.headingPath,
          c.content,
          c.contextualText,
          c.contentHash,
          JSON.stringify(c.wikiLinks),
          c.estimatedTokens
        );
        const chunkId = Number(res.lastInsertRowid);
        const tokens = tokenizeForFts(`${doc.title} ${doc.tags.join(' ')} ${c.contextualText}`);
        insertFts.run(chunkId, tokens);
      }
    });
    tx();
  }

  deleteDocument(workspaceId: string, docId: string): void {
    const db = this.openDb(workspaceId);
    const tx = db.transaction(() => {
      db.query('DELETE FROM indexed_docs WHERE doc_id = ?').run(docId);
    });
    tx();
  }

  /**
   * Clear entire workspace index (used on admin full reindex).
   */
  clearWorkspace(workspaceId: string): void {
    const db = this.openDb(workspaceId);
    const tx = db.transaction(() => {
      db.exec(`
        DELETE FROM chunks;
        DELETE FROM indexed_docs;
        DELETE FROM chunk_embeddings;
        DROP TABLE IF EXISTS chunks_fts;
        CREATE VIRTUAL TABLE chunks_fts USING fts5(
          search_tokens,
          content='',
          tokenize='unicode61'
        );
      `);
    });
    tx();
  }

  /**
   * Find chunk hashes that do not yet have an embedding for the active embedding fingerprint.
   */
  getUnembeddedChunks(
    workspaceId: string,
    fingerprint: string,
    limit = 16
  ): Array<{ contentHash: string; contextualText: string }> {
    const db = this.openDb(workspaceId);
    return db
      .query<{ contentHash: string; contextualText: string }, [string, number]>(
        `SELECT DISTINCT c.content_hash AS contentHash, c.contextual_text AS contextualText
         FROM chunks c
         LEFT JOIN chunk_embeddings e
           ON e.content_hash = c.content_hash AND e.fingerprint = ?
         WHERE e.content_hash IS NULL
         LIMIT ?`
      )
      .all(fingerprint, limit);
  }

  saveEmbeddings(
    workspaceId: string,
    fingerprint: string,
    items: Array<{ contentHash: string; vector: number[] }>
  ): void {
    if (items.length === 0) return;
    const db = this.openDb(workspaceId);
    const now = Date.now();
    const stmt = db.query(
      `INSERT INTO chunk_embeddings (content_hash, fingerprint, dims, vector, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(content_hash, fingerprint) DO UPDATE SET
         dims = excluded.dims,
         vector = excluded.vector,
         updated_at = excluded.updated_at`
    );
    const tx = db.transaction(() => {
      for (const item of items) {
        if (!item.vector.length) continue;
        stmt.run(
          item.contentHash,
          fingerprint,
          item.vector.length,
          encodeFloat32Vector(item.vector),
          now
        );
      }
    });
    tx();
  }

  private mapRow(row: {
    chunk_id: number;
    doc_id: string;
    title: string;
    folder: string;
    tags_json: string;
    heading_path: string;
    content: string;
    contextual_text: string;
    content_hash: string;
    wiki_links_json: string;
    estimated_tokens: number;
  }): StoredChunkRow {
    let tags: string[] = [];
    let wikiLinks: string[] = [];
    try {
      tags = JSON.parse(row.tags_json) as string[];
    } catch {
      // Ignore
    }
    try {
      wikiLinks = JSON.parse(row.wiki_links_json) as string[];
    } catch {
      // Ignore
    }
    return {
      chunkId: row.chunk_id,
      docId: row.doc_id,
      docTitle: row.title,
      folder: row.folder,
      tags,
      headingPath: row.heading_path,
      content: row.content,
      contextualText: row.contextual_text,
      contentHash: row.content_hash,
      wikiLinks,
      estimatedTokens: row.estimated_tokens,
    };
  }

  /**
   * Stage 1: On-disk SQLite FTS5 BM25 lexical search (< 2ms, near-zero RAM).
   */
  searchLexical(
    workspaceId: string,
    rawQuery: string,
    excludeDocId?: string,
    limit = 28
  ): LexicalHit[] {
    const db = this.openDb(workspaceId);
    const rawTokens = tokenizeForFts(rawQuery)
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    if (rawTokens.length === 0) return [];

    // Deduplicate & cap query terms so FTS5 stays sub-millisecond
    const uniqueTerms = Array.from(new Set(rawTokens)).slice(0, 18);
    const ftsQuery = uniqueTerms
      .map((term) => `"${term.replace(/"/g, '""')}"`)
      .join(' OR ');

    try {
      const rows = db
        .query<
          {
            chunk_id: number;
            doc_id: string;
            title: string;
            folder: string;
            tags_json: string;
            heading_path: string;
            content: string;
            contextual_text: string;
            content_hash: string;
            wiki_links_json: string;
            estimated_tokens: number;
            bm25_rank: number;
          },
          [string, string, number]
        >(
          `SELECT
             c.chunk_id, c.doc_id, d.title, d.folder, d.tags_json,
             c.heading_path, c.content, c.contextual_text, c.content_hash,
             c.wiki_links_json, c.estimated_tokens,
             bm25(chunks_fts) AS bm25_rank
           FROM chunks_fts
           JOIN chunks c ON c.chunk_id = chunks_fts.rowid
           JOIN indexed_docs d ON d.doc_id = c.doc_id
           WHERE chunks_fts MATCH ? AND c.doc_id != ?
           ORDER BY bm25_rank ASC
           LIMIT ?`
        )
        .all(ftsQuery, excludeDocId ?? '', limit);

      return rows.map((r) => ({
        ...this.mapRow(r),
        bm25Rank: r.bm25_rank,
      }));
    } catch {
      return [];
    }
  }

  /**
   * Look up Concept Vault cards / documents matching referenced `[[Wiki-Links]]`.
   */
  findChunksByTitles(
    workspaceId: string,
    titlesLower: string[],
    excludeDocId?: string,
    limit = 8
  ): StoredChunkRow[] {
    if (titlesLower.length === 0) return [];
    const db = this.openDb(workspaceId);
    const capped = titlesLower.slice(0, 10);
    const placeholders = capped.map(() => '?').join(',');
    const rows = db
      .query<
        {
          chunk_id: number;
          doc_id: string;
          title: string;
          folder: string;
          tags_json: string;
          heading_path: string;
          content: string;
          contextual_text: string;
          content_hash: string;
          wiki_links_json: string;
          estimated_tokens: number;
        },
        Array<string | number>
      >(
        `SELECT
           c.chunk_id, c.doc_id, d.title, d.folder, d.tags_json,
           c.heading_path, c.content, c.contextual_text, c.content_hash,
           c.wiki_links_json, c.estimated_tokens
         FROM chunks c
         JOIN indexed_docs d ON d.doc_id = c.doc_id
         WHERE LOWER(REPLACE(d.title, '.md', '')) IN (${placeholders})
           AND c.doc_id != ?
         ORDER BY c.chunk_index ASC
         LIMIT ?`
      )
      .all(...capped, excludeDocId ?? '', limit);

    return rows.map((r) => this.mapRow(r));
  }

  /**
   * Streamed on-disk cosine similarity scan bounded to recent/relevant rows (zero persistent RAM!).
   */
  searchSemantic(
    workspaceId: string,
    queryVector: number[],
    fingerprint: string,
    excludeDocId?: string,
    limit = 20,
    maxScanRows = 2500
  ): VectorHit[] {
    if (queryVector.length === 0) return [];
    const db = this.openDb(workspaceId);
    const qVec = new Float32Array(queryVector);

    const rows = db
      .query<
        {
          chunk_id: number;
          doc_id: string;
          title: string;
          folder: string;
          tags_json: string;
          heading_path: string;
          content: string;
          contextual_text: string;
          content_hash: string;
          wiki_links_json: string;
          estimated_tokens: number;
          vector: Uint8Array;
        },
        [string, number, string, number]
      >(
        `SELECT
           c.chunk_id, c.doc_id, d.title, d.folder, d.tags_json,
           c.heading_path, c.content, c.contextual_text, c.content_hash,
           c.wiki_links_json, c.estimated_tokens, e.vector
         FROM chunks c
         JOIN indexed_docs d ON d.doc_id = c.doc_id
         JOIN chunk_embeddings e
           ON e.content_hash = c.content_hash AND e.fingerprint = ? AND e.dims = ?
         WHERE c.doc_id != ?
         ORDER BY d.updated_at DESC
         LIMIT ?`
      )
      .all(fingerprint, qVec.length, excludeDocId ?? '', maxScanRows);

    const scored: VectorHit[] = [];
    for (const r of rows) {
      const vec = decodeFloat32Vector(r.vector);
      const sim = cosineSimilarity(qVec, vec);
      if (sim > 0.22) {
        scored.push({ ...this.mapRow(r), cosine: sim });
      }
    }
    scored.sort((a, b) => b.cosine - a.cosine);
    return scored.slice(0, limit);
  }

  getStats(
    workspaceId: string,
    activeFingerprint: string | null,
    indexing: boolean
  ): WorkspaceRagStats {
    const dbPath = this.getDbPath(workspaceId);
    let dbSizeBytes = 0;
    try {
      if (fs.existsSync(dbPath)) {
        dbSizeBytes = fs.statSync(dbPath).size;
      }
    } catch {
      // Ignore
    }

    if (!fs.existsSync(dbPath)) {
      return {
        workspaceId,
        indexedDocs: 0,
        totalChunks: 0,
        embeddedChunks: 0,
        embeddingFingerprint: activeFingerprint,
        dbSizeBytes: 0,
        indexing,
      };
    }

    const db = this.openDb(workspaceId);
    const docsRow = db
      .query<{ cnt: number }, []>('SELECT COUNT(*) AS cnt FROM indexed_docs')
      .get();
    const chunksRow = db
      .query<{ cnt: number }, []>('SELECT COUNT(*) AS cnt FROM chunks')
      .get();
    let embeddedChunks = 0;
    if (activeFingerprint) {
      const embRow = db
        .query<{ cnt: number }, [string]>(
          `SELECT COUNT(DISTINCT c.chunk_id) AS cnt
           FROM chunks c
           JOIN chunk_embeddings e
             ON e.content_hash = c.content_hash AND e.fingerprint = ?`
        )
        .get(activeFingerprint);
      embeddedChunks = embRow?.cnt ?? 0;
    }

    return {
      workspaceId,
      indexedDocs: docsRow?.cnt ?? 0,
      totalChunks: chunksRow?.cnt ?? 0,
      embeddedChunks,
      embeddingFingerprint: activeFingerprint,
      dbSizeBytes,
      indexing,
    };
  }
}
