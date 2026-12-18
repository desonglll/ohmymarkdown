import { lookup } from 'node:dns/promises';
import net from 'node:net';

export interface LinkPreviewMetadata {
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

interface CacheEntry {
  data: LinkPreviewMetadata;
  expiresAt: number;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 250;
const MAX_HTML_BYTES = 160 * 1024;
const FETCH_TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 4;

const previewCache = new Map<string, CacheEntry>();

const KNOWN_SITE_NAMES: Array<{ test: (host: string) => boolean; name: string }> = [
  { test: (h) => h === 'feishu.cn' || h.endsWith('.feishu.cn'), name: '飞书文档' },
  { test: (h) => h === 'larksuite.com' || h.endsWith('.larksuite.com') || h.endsWith('.larkoffice.com'), name: 'Lark Docs' },
  { test: (h) => h === 'notion.so' || h.endsWith('.notion.so') || h.endsWith('.notion.site'), name: 'Notion' },
  { test: (h) => h === 'github.com' || h.endsWith('.github.com'), name: 'GitHub' },
  { test: (h) => h === 'gitlab.com' || h.endsWith('.gitlab.com'), name: 'GitLab' },
  { test: (h) => h === 'figma.com' || h.endsWith('.figma.com'), name: 'Figma' },
  { test: (h) => h === 'youtube.com' || h.endsWith('.youtube.com') || h === 'youtu.be', name: 'YouTube' },
  { test: (h) => h === 'bilibili.com' || h.endsWith('.bilibili.com') || h === 'b23.tv', name: '哔哩哔哩' },
  { test: (h) => h === 'zhihu.com' || h.endsWith('.zhihu.com'), name: '知乎' },
  { test: (h) => h === 'juejin.cn' || h.endsWith('.juejin.cn'), name: '稀土掘金' },
  { test: (h) => h === 'mp.weixin.qq.com', name: '微信公众号' },
  { test: (h) => h === 'arxiv.org' || h.endsWith('.arxiv.org'), name: 'arXiv' },
  { test: (h) => h === 'docs.google.com', name: 'Google Docs' },
  { test: (h) => h === 'yuque.com' || h.endsWith('.yuque.com'), name: '语雀' },
  { test: (h) => h === 'x.com' || h === 'twitter.com', name: 'X' },
];

export function resolveKnownSiteName(hostname: string): string {
  const lower = hostname.toLowerCase();
  for (const entry of KNOWN_SITE_NAMES) {
    if (entry.test(lower)) return entry.name;
  }
  return lower.replace(/^www\./, '');
}

/**
 * Resolve friendly iframe embed URL for popular platforms (YouTube, Bilibili, Figma, Loom, CodePen).
 */
export function resolveSmartEmbedUrl(rawUrl: string): {
  embedUrl: string;
  forceEmbeddable: boolean;
} {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();

    // YouTube watch / shorts / youtu.be
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\/+/, '').split('/')[0];
      if (id && /^[A-Za-z0-9_-]{6,20}$/.test(id)) {
        return { embedUrl: `https://www.youtube.com/embed/${id}`, forceEmbeddable: true };
      }
    }
    if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
      if (u.pathname === '/watch') {
        const v = u.searchParams.get('v');
        if (v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) {
          return { embedUrl: `https://www.youtube.com/embed/${v}`, forceEmbeddable: true };
        }
      }
      const shorts = /^\/shorts\/([A-Za-z0-9_-]{6,20})/.exec(u.pathname);
      if (shorts) {
        return { embedUrl: `https://www.youtube.com/embed/${shorts[1]}`, forceEmbeddable: true };
      }
    }

    // Bilibili video
    if (host === 'bilibili.com' || host === 'www.bilibili.com' || host === 'm.bilibili.com') {
      const bv = /\/video\/(BV[0-9A-Za-z]+)/i.exec(u.pathname);
      if (bv) {
        return {
          embedUrl: `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bv[1])}&autoplay=0`,
          forceEmbeddable: true,
        };
      }
    }

    // Figma files / design / board
    if ((host === 'figma.com' || host === 'www.figma.com') && /^\/(file|design|board|proto)\//.test(u.pathname)) {
      return {
        embedUrl: `https://www.figma.com/embed?embed_host=ohmymarkdown&url=${encodeURIComponent(rawUrl)}`,
        forceEmbeddable: true,
      };
    }

    // Loom share -> embed
    if ((host === 'loom.com' || host === 'www.loom.com') && u.pathname.startsWith('/share/')) {
      const id = u.pathname.slice('/share/'.length).split('/')[0];
      if (id) {
        return { embedUrl: `https://www.loom.com/embed/${encodeURIComponent(id)}`, forceEmbeddable: true };
      }
    }
  } catch {
    // Fall back to rawUrl
  }
  return { embedUrl: rawUrl, forceEmbeddable: false };
}

/**
 * Strict SSRF guard for IPv4 & IPv6 addresses.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;

  // Strip IPv4-mapped IPv6 prefix ::ffff:
  const v4Mapped = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
  if (net.isIPv4(v4Mapped)) {
    const parts = v4Mapped.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Link-local & cloud metadata (169.254.169.254)
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // Link-local fe80::/10
    }
    if (normalized.startsWith('ff')) return true; // Multicast
    return false;
  }

  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || rawUrl.length > 2048) {
    throw new Error('Invalid URL length');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Malformed URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP(S) URLs are supported');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Local or internal hosts are blocked');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private IP addresses are blocked');
    }
    return parsed;
  }

  try {
    const records = await lookup(host, { all: true, verbatim: true });
    if (!records || records.length === 0) {
      throw new Error('Host could not be resolved');
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new Error('Resolved IP is private or reserved');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('blocked')) throw err;
    if (err instanceof Error && err.message.includes('private')) throw err;
    throw new Error('Unable to resolve target host');
  }

  return parsed;
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveHttpAssetUrl(raw: string | null | undefined, baseUrl: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:')) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

export function extractHtmlMetadata(html: string, finalUrl: string): {
  title: string;
  description: string;
  image: string | null;
  siteName: string | null;
  favicon: string | null;
} {
  const metas = new Map<string, string>();
  const metaTagRe = /<meta\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaTagRe.exec(html)) !== null) {
    const tag = m[0];
    const keyMatch = /\b(?:property|name)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag);
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const key = (keyMatch?.[1] ?? keyMatch?.[2] ?? keyMatch?.[3] ?? '').trim().toLowerCase();
    const content = (contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? '').trim();
    if (key && content && !metas.has(key)) {
      metas.set(key, decodeHtmlEntities(content));
    }
  }

  let rawTitle = '';
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleMatch?.[1]) {
    rawTitle = decodeHtmlEntities(titleMatch[1]);
  }

  let rawFavicon: string | null = null;
  const linkTagRe = /<link\b[^>]*>/gi;
  while ((m = linkTagRe.exec(html)) !== null) {
    const tag = m[0];
    const relMatch = /\brel\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag);
    const rel = (relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? '').toLowerCase();
    if (!/\bicon\b/.test(rel)) continue;
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag);
    const href = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim();
    if (href) {
      rawFavicon = href;
      if (rel === 'icon' || rel === 'shortcut icon') break;
    }
  }

  const title = (
    metas.get('og:title') ||
    metas.get('twitter:title') ||
    rawTitle ||
    ''
  ).slice(0, 180);

  const description = (
    metas.get('og:description') ||
    metas.get('twitter:description') ||
    metas.get('description') ||
    ''
  ).slice(0, 320);

  const image = resolveHttpAssetUrl(
    metas.get('og:image') || metas.get('og:image:secure_url') || metas.get('twitter:image'),
    finalUrl
  );

  const siteName = (metas.get('og:site_name') || '').slice(0, 80) || null;
  const favicon = resolveHttpAssetUrl(rawFavicon, finalUrl);

  return { title, description, image, siteName, favicon };
}

export function evaluateFrameEmbeddability(headers: Headers): {
  embeddable: boolean;
  reason: string | null;
} {
  const xfo = (headers.get('x-frame-options') || '').trim().toLowerCase();
  if (xfo.includes('deny') || xfo.includes('sameorigin')) {
    return {
      embeddable: false,
      reason: `目标网站设置了 X-Frame-Options: ${xfo.toUpperCase()}，禁止被第三方网页内嵌`,
    };
  }

  const csp = headers.get('content-security-policy') || '';
  const faMatch = /frame-ancestors\s+([^;]+)/i.exec(csp);
  if (faMatch) {
    const directive = faMatch[1].trim().toLowerCase();
    const tokens = directive.split(/\s+/).filter(Boolean);
    const allowsWildcard =
      tokens.includes('*') || tokens.includes('https:') || tokens.includes('http:');
    if (!allowsWildcard) {
      return {
        embeddable: false,
        reason: '目标网站通过 CSP frame-ancestors 限制了内嵌权限',
      };
    }
  }

  return { embeddable: true, reason: null };
}

function buildFallbackTitle(parsed: URL): string {
  const site = resolveKnownSiteName(parsed.hostname);
  const segs = parsed.pathname.split('/').filter(Boolean);
  if (segs.length === 0) return site;
  const last = decodeURIComponent(segs[segs.length - 1] || '').replace(/[-_]+/g, ' ').trim();
  if (last && last.length >= 2 && last.length <= 48 && !/^[A-Za-z0-9]{18,}$/.test(last)) {
    return `${last} · ${site}`;
  }
  return site;
}

function putCache(key: string, data: LinkPreviewMetadata): void {
  if (previewCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = previewCache.keys().next().value;
    if (oldest) previewCache.delete(oldest);
  }
  previewCache.set(key, {
    data,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

async function readLimitedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remain = maxBytes - total;
      const slice = value.byteLength > remain ? value.subarray(0, remain) : value;
      chunks.push(slice);
      total += slice.byteLength;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel error
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

export async function fetchLinkPreview(rawUrl: string): Promise<LinkPreviewMetadata> {
  const initialUrl = await assertSafePublicUrl(rawUrl);
  const cacheKey = initialUrl.toString();

  const cached = previewCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let currentUrl = initialUrl;
  let finalResponse: Response | null = null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) {
          finalResponse = res;
          break;
        }
        const nextUrlStr = new URL(loc, currentUrl).toString();
        currentUrl = await assertSafePublicUrl(nextUrlStr);
        try {
          await res.body?.cancel();
        } catch {
          // Ignore
        }
        continue;
      }

      finalResponse = res;
      break;
    }
  } catch {
    // Graceful fallback below if upstream blocks bots or times out
    finalResponse = null;
  } finally {
    clearTimeout(timer);
  }

  const finalUrlStr = currentUrl.toString();
  const hostname = currentUrl.hostname;
  const smartEmbed = resolveSmartEmbedUrl(finalUrlStr);
  const defaultFavicon = `${currentUrl.origin}/favicon.ico`;

  let title = '';
  let description = '';
  let image: string | null = null;
  let siteName = resolveKnownSiteName(hostname);
  let favicon = defaultFavicon;
  let embeddable = true;
  let embedBlockedReason: string | null = null;

  if (finalResponse) {
    const frameCheck = evaluateFrameEmbeddability(finalResponse.headers);
    if (smartEmbed.forceEmbeddable) {
      embeddable = true;
      embedBlockedReason = null;
    } else {
      embeddable = frameCheck.embeddable;
      embedBlockedReason = frameCheck.reason;
    }

    const contentType = (finalResponse.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
      try {
        const html = await readLimitedText(finalResponse, MAX_HTML_BYTES);
        const extracted = extractHtmlMetadata(html, finalUrlStr);
        if (extracted.title) title = extracted.title;
        if (extracted.description) description = extracted.description;
        if (extracted.image) image = extracted.image;
        if (extracted.siteName) siteName = extracted.siteName;
        if (extracted.favicon) favicon = extracted.favicon;
      } catch {
        // Use graceful fallback metadata
      }
    } else {
      try {
        await finalResponse.body?.cancel();
      } catch {
        // Ignore
      }
    }
  }

  const result: LinkPreviewMetadata = {
    url: cacheKey,
    finalUrl: finalUrlStr,
    hostname,
    siteName,
    title: title || buildFallbackTitle(currentUrl),
    description,
    image,
    favicon,
    embeddable,
    embedUrl: smartEmbed.embedUrl,
    embedBlockedReason,
    fetchedAt: Date.now(),
  };

  putCache(cacheKey, result);
  return result;
}
