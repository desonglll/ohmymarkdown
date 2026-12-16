import crypto from 'node:crypto';

const ENC_PREFIX = 'enc:v1:';

/**
 * Derive a dedicated 256-bit encryption key from the server's master secret using HKDF-SHA256.
 * Keeps AI credential encryption cryptographically domain-separated from session JWT signing.
 */
export function deriveAiSecretKey(masterSecret: string): Buffer {
  const key = crypto.hkdfSync(
    'sha256',
    Buffer.from(masterSecret, 'utf8'),
    Buffer.from('ohmymarkdown-ai-secrets-salt-v1', 'utf8'),
    Buffer.from('ai-provider-api-keys', 'utf8'),
    32
  );
  return Buffer.from(key);
}

export function encryptApiKey(plaintext: string, key: Buffer): string {
  const trimmed = plaintext.trim();
  if (!trimmed) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptApiKey(stored: string, key: Buffer): string {
  if (!stored) return '';
  if (!stored.startsWith(ENC_PREFIX)) {
    // Graceful fallback if ever read from a raw test fixture
    return stored;
  }
  const rest = stored.slice(ENC_PREFIX.length);
  const parts = rest.split('.');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const authTag = Buffer.from(parts[1], 'base64');
    const ciphertext = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

export function maskApiKey(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return '••••';
  }
  const prefix = trimmed.slice(0, Math.min(4, trimmed.length - 4));
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}

const PRIVATE_IPV4_RE =
  /^(?:10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[0-1])\.|0\.)/;

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (PRIVATE_IPV4_RE.test(lower)) return true;
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
    return true;
  }
  return false;
}

/**
 * Validates provider Base URL to prevent accidental SSRF against cloud metadata / internal services.
 * Local/private URLs (such as Ollama on 127.0.0.1:11434 or private vLLM) require explicit admin opt-in.
 */
export function validateProviderBaseUrl(
  rawUrl: string,
  allowLocalUrls: boolean
): { ok: true; normalized: string } | { ok: false; error: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Base URL cannot be empty' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid Base URL format' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Base URL must use http:// or https://' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Base URL must not embed credentials' };
  }

  // Always block cloud metadata IP (169.254.169.254) even when local URLs are allowed
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    return { ok: false, error: 'Cloud metadata endpoints are blocked for security' };
  }

  if (isPrivateOrLoopbackHost(host) && !allowLocalUrls) {
    return {
      ok: false,
      error:
        'Private/localhost URLs are disabled by default. Enable "Allow local/private URLs" for Ollama or self-hosted models.',
    };
  }

  const normalized = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  return { ok: true, normalized };
}
