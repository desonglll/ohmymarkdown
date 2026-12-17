import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { MarkdownDocument } from '../types';

export interface StoredImageRecord {
  id: string;
  name: string;
  mimeType: string;
  blob: Blob;
  createdAt: number;
}

export interface OfflineOutboxEntry {
  docId: string;
  op: 'upsert' | 'delete';
  baseVersion?: number;
  baseContent?: string;
  queuedAt: number;
}

export interface SyncedBaseSnapshot {
  docId: string;
  version: number;
  content: string;
  syncedAt: number;
}

interface TypoMarkDBSchema extends DBSchema {
  documents: {
    key: string;
    value: MarkdownDocument;
  };
  images: {
    key: string;
    value: StoredImageRecord;
  };
  outbox: {
    key: string;
    value: OfflineOutboxEntry;
  };
  baseSnapshots: {
    key: string;
    value: SyncedBaseSnapshot;
  };
}

const DB_NAME = 'typomark-db';
const DB_VERSION = 2;
const IDB_IMAGE_PREFIX = 'idb://';

let dbPromise: Promise<IDBPDatabase<TypoMarkDBSchema>> | null = null;
const resolvedImageCache = new Map<string, string>();

function getDb(): Promise<IDBPDatabase<TypoMarkDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<TypoMarkDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('documents')) {
          db.createObjectStore('documents', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('images')) {
          db.createObjectStore('images', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('outbox')) {
          db.createObjectStore('outbox', { keyPath: 'docId' });
        }
        if (!db.objectStoreNames.contains('baseSnapshots')) {
          db.createObjectStore('baseSnapshots', { keyPath: 'docId' });
        }
      },
    });
  }
  return dbPromise;
}

function normalizeStoredDoc(raw: MarkdownDocument): MarkdownDocument {
  return {
    ...raw,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : 'Untitled',
    folder: typeof raw.folder === 'string' ? raw.folder : '',
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    content: typeof raw.content === 'string' ? raw.content : '',
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
  };
}

export async function loadAllDocuments(): Promise<MarkdownDocument[]> {
  try {
    const db = await getDb();
    const docs = await db.getAll('documents');
    return docs
      .filter((d): d is MarkdownDocument => Boolean(d && typeof d.id === 'string' && d.id))
      .map(normalizeStoredDoc)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (err) {
    console.warn('[TypoMark DB] Failed to load documents from IndexedDB:', err);
    return [];
  }
}

export async function saveDocumentToDb(doc: MarkdownDocument): Promise<void> {
  try {
    const db = await getDb();
    await db.put('documents', normalizeStoredDoc(doc));
  } catch (err) {
    console.warn('[TypoMark DB] Failed to save document to IndexedDB:', err);
  }
}

export async function deleteDocumentFromDb(id: string): Promise<void> {
  try {
    const db = await getDb();
    await db.delete('documents', id);
  } catch (err) {
    console.warn('[TypoMark DB] Failed to delete document from IndexedDB:', err);
  }
}

export async function clearAllDocumentsFromDb(): Promise<void> {
  try {
    const db = await getDb();
    await db.clear('documents');
    await db.clear('outbox');
    await db.clear('baseSnapshots');
  } catch (err) {
    console.warn('[TypoMark DB] Failed to clear documents from IndexedDB:', err);
  }
}

// ---- Persistent Offline Outbox & Synced Base Snapshots (for Git 3-Way Auto-Merge) ----

export async function loadOutboxEntries(): Promise<OfflineOutboxEntry[]> {
  try {
    const db = await getDb();
    const entries = await db.getAll('outbox');
    return entries.sort((a, b) => a.queuedAt - b.queuedAt);
  } catch {
    return [];
  }
}

export async function putOutboxEntry(entry: OfflineOutboxEntry): Promise<void> {
  try {
    const db = await getDb();
    const existing = await db.get('outbox', entry.docId);
    // Preserve the earliest baseContent/baseVersion while offline so 3-way merge uses true common ancestor!
    const merged: OfflineOutboxEntry = {
      docId: entry.docId,
      op: entry.op,
      baseVersion: existing?.baseVersion ?? entry.baseVersion,
      baseContent: existing?.baseContent ?? entry.baseContent,
      queuedAt: existing?.queuedAt ?? entry.queuedAt,
    };
    await db.put('outbox', merged);
  } catch {
    // Ignore IDB errors
  }
}

export async function removeOutboxEntry(docId: string): Promise<void> {
  try {
    const db = await getDb();
    await db.delete('outbox', docId);
  } catch {
    // Ignore IDB errors
  }
}

export async function saveBaseSnapshot(snapshot: SyncedBaseSnapshot): Promise<void> {
  try {
    const db = await getDb();
    await db.put('baseSnapshots', snapshot);
  } catch {
    // Ignore IDB errors
  }
}

export async function loadBaseSnapshot(docId: string): Promise<SyncedBaseSnapshot | null> {
  try {
    const db = await getDb();
    return (await db.get('baseSnapshots', docId)) ?? null;
  } catch {
    return null;
  }
}

export async function loadAllBaseSnapshots(): Promise<Record<string, SyncedBaseSnapshot>> {
  try {
    const db = await getDb();
    const all = await db.getAll('baseSnapshots');
    const map: Record<string, SyncedBaseSnapshot> = {};
    for (const s of all) {
      map[s.docId] = s;
    }
    return map;
  } catch {
    return {};
  }
}

export async function saveImageBlob(file: File | Blob, name?: string): Promise<string> {
  const randomSuffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const id = `img-${randomSuffix}`;
  const fileName =
    name ||
    (file instanceof File && file.name ? file.name : `${id}.png`);
  const mimeType = file.type || 'image/png';

  const record: StoredImageRecord = {
    id,
    name: fileName,
    mimeType,
    blob: file,
    createdAt: Date.now(),
  };

  try {
    const db = await getDb();
    await db.put('images', record);
  } catch (err) {
    console.warn('[TypoMark DB] Failed to persist image blob in IndexedDB:', err);
  }

  const uri = `${IDB_IMAGE_PREFIX}${id}`;
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(file);
    resolvedImageCache.set(uri, objectUrl);
  }
  return uri;
}

export async function resolveImageUrl(src: string): Promise<string> {
  if (!src.startsWith(IDB_IMAGE_PREFIX)) {
    return src;
  }

  const cached = resolvedImageCache.get(src);
  if (cached) {
    return cached;
  }

  const id = src.slice(IDB_IMAGE_PREFIX.length);
  if (!id) {
    return src;
  }

  try {
    const db = await getDb();
    const record = await db.get('images', id);
    if (!record || !record.blob) {
      return src;
    }
    const objectUrl = URL.createObjectURL(record.blob);
    resolvedImageCache.set(src, objectUrl);
    return objectUrl;
  } catch (err) {
    console.warn('[TypoMark DB] Failed to resolve image URL:', src, err);
    return src;
  }
}

export function revokeCachedImageUrls(): void {
  for (const url of resolvedImageCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore cleanup failures
    }
  }
  resolvedImageCache.clear();
}
