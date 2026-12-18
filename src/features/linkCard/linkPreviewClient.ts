import { deriveQuickLinkTitle } from './linkCardModel';

export interface ClientLinkPreview {
  url: string;
  finalUrl: string;
  hostname: string;
  siteName: string;
  title: string;
  description: string;
  image: string | null;
  favicon: string;
  embeddable: boolean;
  embedUrl: string;
  embedBlockedReason: string | null;
  fetchedAt: number;
}

const STORAGE_KEY = 'ohmymarkdown-link-preview-cache-v1';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_LOCAL_ENTRIES = 120;

const memoryCache = new Map<string, ClientLinkPreview>();
const inFlight = new Map<string, Promise<ClientLinkPreview>>();

function hydrateLocalStorageCache(): void {
  if (typeof window === 'undefined' || memoryCache.size > 0) return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, ClientLinkPreview>;
    const now = Date.now();
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.fetchedAt === 'number' && now - v.fetchedAt < CACHE_TTL_MS) {
        memoryCache.set(k, v);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

function persistLocalStorageCache(): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Array.from(memoryCache.entries()).slice(-MAX_LOCAL_ENTRIES);
    const obj: Record<string, ClientLinkPreview> = {};
    for (const [k, v] of entries) {
      obj[k] = v;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore quota errors
  }
}

export function resolveClientSmartEmbedUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\/+/, '').split('/')[0];
      if (id && /^[A-Za-z0-9_-]{6,20}$/.test(id)) {
        return `https://www.youtube.com/embed/${id}`;
      }
    }
    if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
      if (u.pathname === '/watch') {
        const v = u.searchParams.get('v');
        if (v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) {
          return `https://www.youtube.com/embed/${v}`;
        }
      }
      const shorts = /^\/shorts\/([A-Za-z0-9_-]{6,20})/.exec(u.pathname);
      if (shorts) return `https://www.youtube.com/embed/${shorts[1]}`;
    }
    if (host === 'bilibili.com' || host === 'www.bilibili.com' || host === 'm.bilibili.com') {
      const bv = /\/video\/(BV[0-9A-Za-z]+)/i.exec(u.pathname);
      if (bv) {
        return `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bv[1])}&autoplay=0`;
      }
    }
    if ((host === 'figma.com' || host === 'www.figma.com') && /^\/(file|design|board|proto)\//.test(u.pathname)) {
      return `https://www.figma.com/embed?embed_host=ohmymarkdown&url=${encodeURIComponent(rawUrl)}`;
    }
    if ((host === 'loom.com' || host === 'www.loom.com') && u.pathname.startsWith('/share/')) {
      const id = u.pathname.slice('/share/'.length).split('/')[0];
      if (id) return `https://www.loom.com/embed/${encodeURIComponent(id)}`;
    }
  } catch {
    // Ignore
  }
  return rawUrl;
}

export function buildLocalFallbackPreview(rawUrl: string): ClientLinkPreview {
  let hostname = rawUrl;
  let origin = '';
  try {
    const u = new URL(rawUrl);
    hostname = u.hostname;
    origin = u.origin;
  } catch {
    // Ignore
  }
  const siteName = deriveQuickLinkTitle(rawUrl);
  return {
    url: rawUrl,
    finalUrl: rawUrl,
    hostname,
    siteName,
    title: siteName,
    description: '',
    image: null,
    favicon: origin ? `${origin}/favicon.ico` : '',
    embeddable: true,
    embedUrl: resolveClientSmartEmbedUrl(rawUrl),
    embedBlockedReason: null,
    fetchedAt: Date.now(),
  };
}

export function getCachedLinkPreview(url: string): ClientLinkPreview | null {
  hydrateLocalStorageCache();
  const hit = memoryCache.get(url);
  if (hit && Date.now() - hit.fetchedAt < CACHE_TTL_MS) {
    return hit;
  }
  return null;
}

export async function fetchClientLinkPreview(
  url: string,
  forceRefresh = false
): Promise<ClientLinkPreview> {
  hydrateLocalStorageCache();
  if (!forceRefresh) {
    const hit = memoryCache.get(url);
    if (hit && Date.now() - hit.fetchedAt < CACHE_TTL_MS) {
      return hit;
    }
    const existing = inFlight.get(url);
    if (existing) return existing;
  }

  const req = (async () => {
    try {
      const resp = await fetch(
        `/api/v1/link-preview?url=${encodeURIComponent(url)}`,
        {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        }
      );
      if (resp.ok) {
        const payload = (await resp.json()) as { preview?: ClientLinkPreview };
        if (payload?.preview) {
          memoryCache.set(url, payload.preview);
          persistLocalStorageCache();
          return payload.preview;
        }
      }
    } catch {
      // Offline / backend unreachable -> graceful local fallback
    }
    const fallback = buildLocalFallbackPreview(url);
    memoryCache.set(url, fallback);
    return fallback;
  })();

  inFlight.set(url, req);
  try {
    return await req;
  } finally {
    inFlight.delete(url);
  }
}
