// OhMyMarkdown Offline-First Service Worker (v2)
// Strategy:
//  - /api/*, /mcp, /oauth/*, /.well-known/* -> Network-Only (never stale API data)
//  - /assets/* (Vite content-hashed immutable bundles/fonts) -> Cache-First + bounded LRU pruning
//  - HTML navigations & app shell -> Network-First with Cache fallback (works in airplane mode!)

const SHELL_CACHE = 'ohmymarkdown-shell-v3';
const ASSETS_CACHE = 'ohmymarkdown-assets-v3';
const MAX_ASSET_ENTRIES = 120;

async function pruneAssetsCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_ASSET_ENTRIES) return;
  const excess = keys.length - MAX_ASSET_ENTRIES;
  await Promise.all(keys.slice(0, excess).map((req) => cache.delete(req)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        cache.addAll([
          new Request('/', { cache: 'no-cache' }),
          new Request('/index.html', { cache: 'no-cache' }),
        ]).catch(() => {})
      )
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== ASSETS_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept API, SSE, MCP, or OAuth traffic
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/mcp') ||
    url.pathname.startsWith('/oauth/') ||
    url.pathname.startsWith('/.well-known/')
  ) {
    return;
  }

  // Immutable hashed Vite assets & KaTeX fonts -> Cache-First with bounded pruning
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(ASSETS_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          cache
            .put(req, fresh.clone())
            .then(() => pruneAssetsCache(cache))
            .catch(() => {});
        }
        return fresh;
      })
    );
    return;
  }

  // App shell & navigation -> Network-First with cache revalidation, fall back to cache when offline
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(
      fetch(new Request(req, { cache: 'no-cache' }))
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put('/index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE);
          return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
        })
    );
  }
});
