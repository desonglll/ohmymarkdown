import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface OssConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  accessKeySecret: string;
  prefix?: string;
  localFallbackDir?: string;
  retryBaseDelayMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
}

export interface OssPutResult {
  etag: string;
  key: string;
}

export interface OssGetResult {
  body: Uint8Array;
  contentType: string;
  etag: string;
}

export interface OssObjectSummary {
  key: string;
  size: number;
  lastModified: string;
  etag: string;
}

export interface SignRequestParams {
  method: string;
  bucket: string;
  objectKey?: string;
  contentMd5?: string;
  contentType?: string;
  date: string;
  accessKeyId: string;
  accessKeySecret: string;
  ossHeaders?: Record<string, string>;
  subResource?: string;
}

export interface ParsedListObjectsResult {
  objects: OssObjectSummary[];
  isTruncated: boolean;
  nextContinuationToken?: string;
}

export function sanitizeEndpoint(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
}

export function sanitizePrefix(raw?: string): string {
  const cleaned = (raw ?? 'md-online').trim().replace(/^\/+|\/+$/g, '');
  return cleaned || 'md-online';
}

export function normalizeObjectKey(key: string): string {
  return key.replace(/^\/+/, '');
}

export function encodeOssKey(key: string): string {
  const normalized = normalizeObjectKey(key);
  if (!normalized) return '';
  return normalized
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function computeContentMd5(bytes: Uint8Array): string {
  return crypto.createHash('md5').update(bytes).digest('base64');
}

export function computeEtag(bytes: Uint8Array): string {
  return `"${crypto.createHash('md5').update(bytes).digest('hex')}"`;
}

/**
 * Computes Aliyun OSS REST v1 canonical signature & Authorization header.
 * Ref: https://help.aliyun.com/zh/oss/developer-reference/include-signatures-in-the-authorization-header
 */
export function signRequest(params: SignRequestParams): {
  signature: string;
  authorization: string;
  stringToSign: string;
  canonicalizedResource: string;
} {
  const method = params.method.toUpperCase();
  const contentMd5 = params.contentMd5 ?? '';
  const contentType = params.contentType ?? '';
  const date = params.date;

  // CanonicalizedOSSHeaders: lowercase x-oss-* headers sorted lexicographically
  const normalizedOssHeaders: Array<[string, string]> = [];
  if (params.ossHeaders) {
    const grouped = new Map<string, string[]>();
    for (const [k, v] of Object.entries(params.ossHeaders)) {
      const lower = k.toLowerCase().trim();
      if (!lower.startsWith('x-oss-')) continue;
      const existing = grouped.get(lower) ?? [];
      existing.push(v.trim());
      grouped.set(lower, existing);
    }
    const sortedKeys = Array.from(grouped.keys()).sort();
    for (const k of sortedKeys) {
      normalizedOssHeaders.push([k, grouped.get(k)!.join(',')]);
    }
  }

  const canonicalizedOssHeaders = normalizedOssHeaders
    .map(([k, v]) => `${k}:${v}\n`)
    .join('');

  const keyPart = normalizeObjectKey(params.objectKey ?? '');
  const subResource = params.subResource ? `?${params.subResource}` : '';
  const canonicalizedResource = `/${params.bucket}/${keyPart}${subResource}`;

  const stringToSign = [
    method,
    contentMd5,
    contentType,
    date,
    `${canonicalizedOssHeaders}${canonicalizedResource}`,
  ].join('\n');

  const signature = crypto
    .createHmac('sha1', params.accessKeySecret)
    .update(stringToSign, 'utf8')
    .digest('base64');

  return {
    signature,
    authorization: `OSS ${params.accessKeyId}:${signature}`,
    stringToSign,
    canonicalizedResource,
  };
}

function unescapeXml(value: string): string {
  return value
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function extractXmlTag(block: string, tagName: string): string | undefined {
  const regex = new RegExp(`<${tagName}>([\\s\\S]*?)</${tagName}>`, 'i');
  const match = block.match(regex);
  return match ? unescapeXml(match[1].trim()) : undefined;
}

/**
 * Parses Aliyun OSS ListObjectsV2 XML (`ListBucketResult`).
 */
export function parseListObjectsXml(xml: string): ParsedListObjectsResult {
  const objects: OssObjectSummary[] = [];
  const contentsRegex = /<Contents>([\s\S]*?)<\/Contents>/gi;
  let match: RegExpExecArray | null;

  while ((match = contentsRegex.exec(xml)) !== null) {
    const block = match[1];
    const key = extractXmlTag(block, 'Key');
    if (!key) continue;
    const sizeStr = extractXmlTag(block, 'Size') ?? '0';
    const lastModified = extractXmlTag(block, 'LastModified') ?? '';
    const etag = extractXmlTag(block, 'ETag') ?? '';

    objects.push({
      key,
      size: Number.parseInt(sizeStr, 10) || 0,
      lastModified,
      etag,
    });
  }

  const isTruncatedRaw = extractXmlTag(xml, 'IsTruncated') ?? 'false';
  const isTruncated = isTruncatedRaw.toLowerCase() === 'true';
  const nextContinuationToken = extractXmlTag(xml, 'NextContinuationToken');

  return {
    objects,
    isTruncated,
    nextContinuationToken: nextContinuationToken || undefined,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toBytes(body: Uint8Array | string): Uint8Array {
  if (typeof body === 'string') {
    return new TextEncoder().encode(body);
  }
  return body;
}

export class OssRequestError extends Error {
  status: number;
  responseBody: string;

  constructor(message: string, status: number, responseBody: string) {
    super(message);
    this.name = 'OssRequestError';
    this.status = status;
    this.responseBody = responseBody;
  }
}

export class OssClient {
  readonly endpoint: string;
  readonly bucket: string;
  readonly prefix: string;
  readonly isCloudEnabled: boolean;

  private readonly accessKeyId: string;
  private readonly accessKeySecret: string;
  private readonly localFallbackDir: string;
  private readonly retryBaseDelayMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: OssConfig) {
    this.endpoint = sanitizeEndpoint(config.endpoint || '');
    this.bucket = (config.bucket || '').trim();
    this.accessKeyId = (config.accessKeyId || '').trim();
    this.accessKeySecret = (config.accessKeySecret || '').trim();
    this.prefix = sanitizePrefix(config.prefix);
    this.localFallbackDir = path.resolve(
      config.localFallbackDir || path.join(process.cwd(), 'server', '.data', 'oss-fallback')
    );
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 250;
    this.maxRetries = config.maxRetries ?? 3;
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch;

    this.isCloudEnabled = Boolean(
      this.accessKeyId && this.accessKeySecret && this.bucket && this.endpoint
    );
  }

  static fromEnv(options?: { localFallbackDir?: string }): OssClient {
    return new OssClient({
      endpoint: process.env.OSS_ENDPOINT ?? '',
      bucket: process.env.OSS_BUCKET ?? '',
      accessKeyId: process.env.OSS_ACCESS_KEY_ID ?? '',
      accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET ?? '',
      prefix: process.env.OSS_PREFIX ?? 'md-online',
      localFallbackDir:
        options?.localFallbackDir ??
        path.join(
          process.env.DATA_DIR || path.resolve(import.meta.dir, '.data'),
          'oss-fallback'
        ),
    });
  }

  private buildObjectUrl(key: string): string {
    const encoded = encodeOssKey(key);
    return `https://${this.bucket}.${this.endpoint}/${encoded}`;
  }

  get publicOrigin(): string {
    return this.isCloudEnabled ? `https://${this.bucket}.${this.endpoint}` : '';
  }

  getObjectPublicUrl(key: string): string {
    return this.buildObjectUrl(key);
  }

  /**
   * Generates a temporary Aliyun OSS REST v1 presigned PUT URL so the browser
   * can upload directly to OSS without routing binary traffic through the backend.
   */
  presignPutUrl(
    key: string,
    contentType: string,
    expiresSeconds = 300
  ): {
    uploadUrl: string;
    publicUrl: string;
    key: string;
    expiresAt: number;
    contentType: string;
  } {
    if (!this.isCloudEnabled) {
      throw new Error('Cloud OSS credentials are not configured for presigned URLs');
    }
    const normalizedKey = normalizeObjectKey(key);
    const ttl = Math.max(30, Math.min(3600, Math.floor(expiresSeconds)));
    const expiresSec = Math.floor(Date.now() / 1000) + ttl;
    const { signature } = signRequest({
      method: 'PUT',
      bucket: this.bucket,
      objectKey: normalizedKey,
      contentType,
      date: String(expiresSec),
      accessKeyId: this.accessKeyId,
      accessKeySecret: this.accessKeySecret,
    });
    const publicUrl = this.buildObjectUrl(normalizedKey);
    const uploadUrl = `${publicUrl}?OSSAccessKeyId=${encodeURIComponent(
      this.accessKeyId
    )}&Expires=${expiresSec}&Signature=${encodeURIComponent(signature)}`;

    return {
      uploadUrl,
      publicUrl,
      key: normalizedKey,
      expiresAt: expiresSec * 1000,
      contentType,
    };
  }

  /**
   * Generates a temporary Aliyun OSS REST v1 presigned GET URL so the browser
   * can fetch private-bucket images/files directly from OSS with zero backend traffic.
   */
  presignGetUrl(
    key: string,
    expiresSeconds = 3600
  ): {
    signedUrl: string;
    publicUrl: string;
    key: string;
    expiresAt: number;
  } {
    if (!this.isCloudEnabled) {
      throw new Error('Cloud OSS credentials are not configured for presigned URLs');
    }
    const normalizedKey = normalizeObjectKey(key);
    const ttl = Math.max(60, Math.min(86400, Math.floor(expiresSeconds)));
    const expiresSec = Math.floor(Date.now() / 1000) + ttl;
    const { signature } = signRequest({
      method: 'GET',
      bucket: this.bucket,
      objectKey: normalizedKey,
      date: String(expiresSec),
      accessKeyId: this.accessKeyId,
      accessKeySecret: this.accessKeySecret,
    });
    const publicUrl = this.buildObjectUrl(normalizedKey);
    const signedUrl = `${publicUrl}?OSSAccessKeyId=${encodeURIComponent(
      this.accessKeyId
    )}&Expires=${expiresSec}&Signature=${encodeURIComponent(signature)}`;

    return {
      signedUrl,
      publicUrl,
      key: normalizedKey,
      expiresAt: expiresSec * 1000,
    };
  }

  private buildBucketUrl(query: URLSearchParams): string {
    return `https://${this.bucket}.${this.endpoint}/?${query.toString()}`;
  }

  private async executeWithRetry<T>(operation: () => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return await operation();
      } catch (err) {
        lastError = err;
        const isRetryable =
          !(err instanceof OssRequestError) ||
          err.status === 429 ||
          err.status >= 500;

        if (!isRetryable || attempt === this.maxRetries) {
          throw err;
        }
        const delay = this.retryBaseDelayMs * Math.pow(2, attempt);
        await sleep(delay);
      }
    }
    throw lastError;
  }

  private resolveLocalPath(key: string): string {
    const normalized = normalizeObjectKey(key);
    const segments = normalized.split('/').filter((s) => s && s !== '.');
    if (segments.some((s) => s === '..')) {
      throw new Error(`Invalid OSS key path traversal: ${key}`);
    }
    const target = path.resolve(this.localFallbackDir, ...segments);
    const rootWithSep = this.localFallbackDir.endsWith(path.sep)
      ? this.localFallbackDir
      : `${this.localFallbackDir}${path.sep}`;
    if (target !== this.localFallbackDir && !target.startsWith(rootWithSep)) {
      throw new Error(`Invalid OSS key outside fallback directory: ${key}`);
    }
    return target;
  }

  private metaPathFor(localFilePath: string): string {
    return `${localFilePath}.ossmeta.json`;
  }

  async putObject(
    key: string,
    body: Uint8Array | string,
    contentType = 'application/octet-stream'
  ): Promise<OssPutResult> {
    const normalizedKey = normalizeObjectKey(key);
    const bytes = toBytes(body);

    if (!this.isCloudEnabled) {
      const target = this.resolveLocalPath(normalizedKey);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(tmp, bytes);
      await fs.rename(tmp, target);

      const etag = computeEtag(bytes);
      const metaTmp = `${this.metaPathFor(target)}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(
        metaTmp,
        JSON.stringify({ contentType, etag, updatedAt: Date.now() }),
        'utf8'
      );
      await fs.rename(metaTmp, this.metaPathFor(target));

      return { etag, key: normalizedKey };
    }

    const contentMd5 = computeContentMd5(bytes);

    return this.executeWithRetry(async () => {
      const date = new Date().toUTCString();
      const { authorization } = signRequest({
        method: 'PUT',
        bucket: this.bucket,
        objectKey: normalizedKey,
        contentMd5,
        contentType,
        date,
        accessKeyId: this.accessKeyId,
        accessKeySecret: this.accessKeySecret,
      });

      const res = await this.fetchImpl(this.buildObjectUrl(normalizedKey), {
        method: 'PUT',
        headers: {
          Date: date,
          'Content-Type': contentType,
          'Content-MD5': contentMd5,
          Authorization: authorization,
        },
        body: Buffer.from(bytes),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new OssRequestError(
          `OSS PUT ${normalizedKey} failed with HTTP ${res.status}`,
          res.status,
          errText
        );
      }

      const etag = res.headers.get('etag') ?? computeEtag(bytes);
      return { etag, key: normalizedKey };
    });
  }

  async getObject(key: string): Promise<OssGetResult | null> {
    const normalizedKey = normalizeObjectKey(key);

    if (!this.isCloudEnabled) {
      const target = this.resolveLocalPath(normalizedKey);
      try {
        const data = await fs.readFile(target);
        let contentType = 'application/octet-stream';
        let etag = computeEtag(data);
        try {
          const metaRaw = await fs.readFile(this.metaPathFor(target), 'utf8');
          const meta = JSON.parse(metaRaw) as { contentType?: string; etag?: string };
          if (meta.contentType) contentType = meta.contentType;
          if (meta.etag) etag = meta.etag;
        } catch {
          // Sidecar optional
        }
        return { body: new Uint8Array(data), contentType, etag };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return null;
        }
        throw err;
      }
    }

    return this.executeWithRetry(async () => {
      const date = new Date().toUTCString();
      const { authorization } = signRequest({
        method: 'GET',
        bucket: this.bucket,
        objectKey: normalizedKey,
        date,
        accessKeyId: this.accessKeyId,
        accessKeySecret: this.accessKeySecret,
      });

      const res = await this.fetchImpl(this.buildObjectUrl(normalizedKey), {
        method: 'GET',
        headers: {
          Date: date,
          Authorization: authorization,
        },
      });

      if (res.status === 404) {
        return null;
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new OssRequestError(
          `OSS GET ${normalizedKey} failed with HTTP ${res.status}`,
          res.status,
          errText
        );
      }

      const buf = new Uint8Array(await res.arrayBuffer());
      return {
        body: buf,
        contentType: res.headers.get('content-type') ?? 'application/octet-stream',
        etag: res.headers.get('etag') ?? computeEtag(buf),
      };
    });
  }

  async listObjects(prefix: string): Promise<OssObjectSummary[]> {
    const normalizedPrefix = normalizeObjectKey(prefix);

    if (!this.isCloudEnabled) {
      return this.listLocalObjects(normalizedPrefix);
    }

    const allObjects: OssObjectSummary[] = [];
    let continuationToken: string | undefined;

    while (true) {
      const page = await this.executeWithRetry(async () => {
        const query = new URLSearchParams();
        query.set('list-type', '2');
        if (normalizedPrefix) {
          query.set('prefix', normalizedPrefix);
        }
        query.set('max-keys', '1000');
        if (continuationToken) {
          query.set('continuation-token', continuationToken);
        }

        const date = new Date().toUTCString();
        const { authorization } = signRequest({
          method: 'GET',
          bucket: this.bucket,
          objectKey: '',
          date,
          accessKeyId: this.accessKeyId,
          accessKeySecret: this.accessKeySecret,
        });

        const res = await this.fetchImpl(this.buildBucketUrl(query), {
          method: 'GET',
          headers: {
            Date: date,
            Authorization: authorization,
          },
        });

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          throw new OssRequestError(
            `OSS ListObjects(${normalizedPrefix}) failed with HTTP ${res.status}`,
            res.status,
            errText
          );
        }

        const xml = await res.text();
        return parseListObjectsXml(xml);
      });

      allObjects.push(...page.objects);
      if (!page.isTruncated || !page.nextContinuationToken) {
        break;
      }
      continuationToken = page.nextContinuationToken;
    }

    return allObjects;
  }

  private async listLocalObjects(prefix: string): Promise<OssObjectSummary[]> {
    const results: OssObjectSummary[] = [];

    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return;
        }
        throw err;
      }

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile()) {
          if (entry.name.endsWith('.ossmeta.json') || entry.name.endsWith('.tmp')) {
            continue;
          }
          const relKey = path
            .relative(this.localFallbackDir, fullPath)
            .split(path.sep)
            .join('/');
          if (!relKey.startsWith(prefix)) continue;
          const stat = await fs.stat(fullPath);
          let etag = '';
          try {
            const metaRaw = await fs.readFile(this.metaPathFor(fullPath), 'utf8');
            const meta = JSON.parse(metaRaw) as { etag?: string };
            etag = meta.etag ?? '';
          } catch {
            // Optional
          }
          results.push({
            key: relKey,
            size: stat.size,
            lastModified: stat.mtime.toISOString(),
            etag,
          });
        }
      }
    };

    await walk(this.localFallbackDir);
    results.sort((a, b) => a.key.localeCompare(b.key));
    return results;
  }

  async deleteObject(key: string): Promise<void> {
    const normalizedKey = normalizeObjectKey(key);

    if (!this.isCloudEnabled) {
      const target = this.resolveLocalPath(normalizedKey);
      await fs.rm(target, { force: true });
      await fs.rm(this.metaPathFor(target), { force: true });
      return;
    }

    await this.executeWithRetry(async () => {
      const date = new Date().toUTCString();
      const { authorization } = signRequest({
        method: 'DELETE',
        bucket: this.bucket,
        objectKey: normalizedKey,
        date,
        accessKeyId: this.accessKeyId,
        accessKeySecret: this.accessKeySecret,
      });

      const res = await this.fetchImpl(this.buildObjectUrl(normalizedKey), {
        method: 'DELETE',
        headers: {
          Date: date,
          Authorization: authorization,
        },
      });

      if (res.status === 404) {
        return;
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new OssRequestError(
          `OSS DELETE ${normalizedKey} failed with HTTP ${res.status}`,
          res.status,
          errText
        );
      }
    });
  }

  async healthCheck(): Promise<boolean> {
    if (!this.isCloudEnabled) {
      try {
        await fs.mkdir(this.localFallbackDir, { recursive: true });
        return true;
      } catch {
        return false;
      }
    }

    try {
      const query = new URLSearchParams();
      query.set('list-type', '2');
      query.set('prefix', `${this.prefix}/`);
      query.set('max-keys', '1');

      const date = new Date().toUTCString();
      const { authorization } = signRequest({
        method: 'GET',
        bucket: this.bucket,
        objectKey: '',
        date,
        accessKeyId: this.accessKeyId,
        accessKeySecret: this.accessKeySecret,
      });

      const res = await this.fetchImpl(this.buildBucketUrl(query), {
        method: 'GET',
        headers: {
          Date: date,
          Authorization: authorization,
        },
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
