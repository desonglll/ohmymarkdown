import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { isOssMediaUrl } from '@/utils/mediaUpload';
import { stripOfficeUrlHash } from './officeEmbed';

export interface PersistentOfficeCacheEntry {
  url: string;
  blob: Blob;
  byteLength: number;
  cachedAt: number;
  lastAccessedAt: number;
  immutable: boolean;
}

interface OfficeCacheDBSchema extends DBSchema {
  files: {
    key: string;
    value: PersistentOfficeCacheEntry;
    indexes: { 'by-last-accessed': number };
  };
}

const DB_NAME = 'typomark-office-cache';
const DB_VERSION = 1;
export const MAX_OFFICE_CACHE_BYTES = 200 * 1024 * 1024; // 200 MB persistent local disk budget
export const MAX_OFFICE_CACHE_FILES = 60;
const MAX_SINGLE_FILE_BYTES = 50 * 1024 * 1024; // 50 MB max single file
const EXTERNAL_URL_TTL_MS = 24 * 60 * 60 * 1000; // 24h TTL for non-content-addressed external URLs

const OSS_SIGNATURE_PARAMS = new Set([
  'Expires',
  'OSSAccessKeyId',
  'Signature',
  'security-token',
  'x-oss-signature',
  'x-oss-signature-version',
  'x-oss-credential',
  'x-oss-date',
  'x-oss-expires',
  'x-oss-additional-headers',
]);

/**
 * Normalizes an Office file URL to its canonical persistent cache key:
 * - Always strips `#...` hash fragments.
 * - For Aliyun OSS URLs, strips volatile presigned query parameters (`Expires`, `Signature`, etc.)
 *   so repeated page reloads with newly signed URLs always hit the exact same local disk cache!
 */
export function normalizeOfficeCacheKey(rawUrl: string): string {
  const withoutHash = stripOfficeUrlHash(rawUrl).trim();
  if (!withoutHash) return '';
  if (!isOssMediaUrl(withoutHash)) return withoutHash;
  try {
    const parsed = new URL(withoutHash);
    let mutated = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (OSS_SIGNATURE_PARAMS.has(key)) {
        parsed.searchParams.delete(key);
        mutated = true;
      }
    }
    if (!mutated) return withoutHash;
    const qs = parsed.searchParams.toString();
    return `${parsed.origin}${parsed.pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return withoutHash;
  }
}

/**
 * Checks whether a canonical URL is content-addressed / immutable
 * (TypoMark OSS uploads embed a 12-16 hex SHA-256 prefix in the object filename).
 */
export function isImmutableOfficeUrl(canonicalUrl: string): boolean {
  if (!isOssMediaUrl(canonicalUrl)) return false;
  try {
    const parsed = new URL(canonicalUrl);
    const seg = parsed.pathname.split('/').pop() || '';
    return /^[0-9a-f]{12,64}-/i.test(seg);
  } catch {
    return false;
  }
}

let dbPromise: Promise<IDBPDatabase<OfficeCacheDBSchema>> | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function getCacheDb(): Promise<IDBPDatabase<OfficeCacheDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<OfficeCacheDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('files')) {
          const store = db.createObjectStore('files', { keyPath: 'url' });
          store.createIndex('by-last-accessed', 'lastAccessedAt');
        }
      },
    });
  }
  return dbPromise;
}

export async function getPersistentOfficeBuffer(rawUrl: string): Promise<ArrayBuffer | null> {
  if (!isIndexedDbAvailable()) return null;
  const key = normalizeOfficeCacheKey(rawUrl);
  if (!key) return null;

  try {
    const db = await getCacheDb();
    const entry = await db.get('files', key);
    if (!entry || !entry.blob) return null;

    // Non-immutable external URLs expire after 24 hours; immutable OSS URLs stay valid until LRU eviction
    if (!entry.immutable && Date.now() - entry.cachedAt > EXTERNAL_URL_TTL_MS) {
      void db.delete('files', key).catch(() => {});
      return null;
    }

    const buffer = await entry.blob.arrayBuffer();

    // Touch lastAccessedAt asynchronously (only if > 60s old to avoid needless IDB write amplification)
    const now = Date.now();
    if (now - entry.lastAccessedAt > 60_000) {
      void db
        .put('files', {
          ...entry,
          lastAccessedAt: now,
        })
        .catch(() => {});
    }

    return buffer;
  } catch {
    return null;
  }
}

export async function putPersistentOfficeBuffer(
  rawUrl: string,
  buffer: ArrayBuffer,
  mimeType = 'application/octet-stream'
): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const key = normalizeOfficeCacheKey(rawUrl);
  if (!key || !buffer || buffer.byteLength <= 0 || buffer.byteLength > MAX_SINGLE_FILE_BYTES) {
    return;
  }

  try {
    const db = await getCacheDb();
    const now = Date.now();
    // Copy slice into a standalone Blob so detached/reused ArrayBuffers never corrupt storage
    const blob = new Blob([buffer.slice(0)], { type: mimeType });
    const entry: PersistentOfficeCacheEntry = {
      url: key,
      blob,
      byteLength: buffer.byteLength,
      cachedAt: now,
      lastAccessedAt: now,
      immutable: isImmutableOfficeUrl(key),
    };

    await db.put('files', entry);
    await evictExcessEntries(db, key);
  } catch {
    // Gracefully ignore QuotaExceededError / Safari Private Mode restrictions
  }
}

async function evictExcessEntries(
  db: IDBPDatabase<OfficeCacheDBSchema>,
  keepKey: string
): Promise<void> {
  try {
    const all = await db.getAllFromIndex('files', 'by-last-accessed');
    let totalBytes = 0;
    for (const item of all) {
      totalBytes += item.byteLength || item.blob?.size || 0;
    }

    if (totalBytes <= MAX_OFFICE_CACHE_BYTES && all.length <= MAX_OFFICE_CACHE_FILES) {
      return;
    }

    let remainingCount = all.length;
    const tx = db.transaction('files', 'readwrite');
    for (const item of all) {
      if (totalBytes <= MAX_OFFICE_CACHE_BYTES && remainingCount <= MAX_OFFICE_CACHE_FILES) {
        break;
      }
      if (item.url === keepKey) continue;
      await tx.store.delete(item.url);
      totalBytes -= item.byteLength || item.blob?.size || 0;
      remainingCount -= 1;
    }
    await tx.done;
  } catch {
    // Ignore eviction errors
  }
}

export async function deletePersistentOfficeBuffer(rawUrl: string): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const key = normalizeOfficeCacheKey(rawUrl);
  if (!key) return;
  try {
    const db = await getCacheDb();
    await db.delete('files', key);
  } catch {
    // Ignore
  }
}

export async function getPersistentOfficeCacheStats(): Promise<{
  fileCount: number;
  totalBytes: number;
}> {
  if (!isIndexedDbAvailable()) return { fileCount: 0, totalBytes: 0 };
  try {
    const db = await getCacheDb();
    const all = await db.getAll('files');
    let totalBytes = 0;
    for (const item of all) {
      totalBytes += item.byteLength || item.blob?.size || 0;
    }
    return { fileCount: all.length, totalBytes };
  } catch {
    return { fileCount: 0, totalBytes: 0 };
  }
}

export async function clearPersistentOfficeCache(): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    const db = await getCacheDb();
    await db.clear('files');
  } catch {
    // Ignore
  }
}
