import type { MarkdownDocument } from '@/types';
import type {
  InlineCompletionCandidate,
  InlineCompletionRequest,
  StreamCompletionCallbacks,
} from '@/store/aiApi';
import { retrieveLocalWorkspaceContext } from './localRag';

export type ByokDirectProtocol = 'openai-compatible' | 'anthropic' | 'gemini' | 'ollama';

export interface ByokDirectConfig {
  /** When true, calls LLM directly from browser using user's local key + pure client-side RAG (zero server load!) */
  enabled: boolean;
  protocol: ByokDirectProtocol;
  baseUrl: string;
  apiKey: string;
  modelId: string;
}

const BYOK_STORAGE_KEY = 'ohmymarkdown-byok-direct-ai';

export const DEFAULT_BYOK_CONFIG: ByokDirectConfig = {
  enabled: false,
  protocol: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  apiKey: '',
  modelId: 'gemini-2.5-flash',
};

/**
 * Stored strictly in local browser storage — NEVER sent to or saved on the OhMyMarkdown server.
 */
export function loadByokDirectConfig(): ByokDirectConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_BYOK_CONFIG };
  try {
    const raw = window.localStorage.getItem(BYOK_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BYOK_CONFIG };
    const parsed = JSON.parse(raw) as Partial<ByokDirectConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      protocol:
        parsed.protocol === 'anthropic' ||
        parsed.protocol === 'gemini' ||
        parsed.protocol === 'ollama'
          ? parsed.protocol
          : 'openai-compatible',
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : DEFAULT_BYOK_CONFIG.baseUrl,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      modelId: typeof parsed.modelId === 'string' ? parsed.modelId : '',
    };
  } catch {
    return { ...DEFAULT_BYOK_CONFIG };
  }
}

export function saveByokDirectConfig(cfg: ByokDirectConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify(cfg));
    window.dispatchEvent(new Event('ohmymarkdown:ai-config-updated'));
  } catch {
    // Ignore storage errors
  }
}

export function isByokDirectReady(cfg?: ByokDirectConfig): boolean {
  const c = cfg ?? loadByokDirectConfig();
  return Boolean(c.enabled && c.baseUrl.trim() && c.modelId.trim());
}

const OPTION_HEADER_RE = /<<<OPTION:([^\n>]{1,28})>>>[ \t]*\r?\n?/g;
const END_TAG_RE = /<<<END>>>[\s\S]*$/;

function stitchClientCandidate(rawText: string, prefix: string, suffix: string): string {
  let text = rawText.replace(/\r\n/g, '\n');
  const trimmed = text.trim();
  if (
    /^```(?:markdown|md)?\n[\s\S]*\n```$/i.test(trimmed) &&
    !prefix.trimEnd().endsWith('```')
  ) {
    text = trimmed.replace(/^```(?:markdown|md)?\n/i, '').replace(/\n```$/, '');
  }
  text = text.replace(/[ \t]+$/, '').replace(/\n{3,}$/, '\n\n');

  const fenceCount = (prefix.match(/^[ \t]{0,3}(?:`{3,}|~{3,})/gm) ?? []).length;
  const inCodeFence = fenceCount % 2 === 1;
  const lastLineOfPrefix = prefix.slice(prefix.lastIndexOf('\n') + 1);
  if (!inCodeFence && lastLineOfPrefix.trim() === '') {
    text = text.replace(/^[ \t]+(?!(?:[-*+]\s|\d+[.)]\s))/, '');
    text = text.replace(/(\n\n)[ \t]+(?!(?:[-*+]\s|\d+[.)]\s))/g, '$1');
  }

  const prefixTail = prefix.slice(-40);
  if (prefixTail.length >= 4 && text.length >= 4) {
    for (let len = Math.min(prefixTail.length, text.length); len >= 4; len--) {
      if (prefixTail.endsWith(text.slice(0, len))) {
        text = text.slice(len);
        break;
      }
    }
  }
  const suffixHead = suffix.slice(0, 40);
  if (suffixHead.length >= 4 && text.length >= 4) {
    for (let len = Math.min(suffixHead.length, text.length); len >= 4; len--) {
      if (suffixHead.startsWith(text.slice(-len))) {
        text = text.slice(0, -len);
        break;
      }
    }
  }
  return text;
}

function parseClientCandidates(
  rawBuffer: string,
  prefix: string,
  suffix: string,
  expectedCount: number
): InlineCompletionCandidate[] {
  const cleaned = rawBuffer.replace(END_TAG_RE, '');
  OPTION_HEADER_RE.lastIndex = 0;
  const headers: Array<{ label: string; start: number; contentStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = OPTION_HEADER_RE.exec(cleaned)) !== null) {
    headers.push({
      label: m[1].trim() || `选项 ${headers.length + 1}`,
      start: m.index,
      contentStart: m.index + m[0].length,
    });
  }

  if (headers.length > 0) {
    const out: InlineCompletionCandidate[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < headers.length; i++) {
      const end = i + 1 < headers.length ? headers[i + 1].start : cleaned.length;
      const chunk = cleaned.slice(headers[i].contentStart, end).replace(/\r?\n$/, '');
      const stitched = stitchClientCandidate(chunk, prefix, suffix);
      const key = stitched.trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ id: `cand_${out.length + 1}`, label: headers[i].label, text: stitched });
      if (out.length >= expectedCount) break;
    }
    return out;
  }

  if (/^\s*<{1,3}(?:O(?:P(?:T(?:I(?:O(?:N(?::[^\n>]*)?)?)?)?)?)?)?$/.test(cleaned)) {
    return [];
  }
  const stitched = stitchClientCandidate(cleaned, prefix, suffix);
  return stitched.trim() ? [{ id: 'cand_1', label: '推荐续写', text: stitched }] : [];
}

function joinUrl(base: string, suffix: string): string {
  return `${base.replace(/\/+$/, '')}${suffix.startsWith('/') ? suffix : `/${suffix}`}`;
}

/**
 * Strips invisible Unicode characters (zero-width spaces, BOM, NBSP, newlines, surrounding quotes,
 * or accidental "Bearer " prefix) and validates that the API key contains only printable ASCII
 * characters so browser Fetch Headers never crash with "non ISO-8859-1 code point".
 */
export function sanitizeByokApiKey(raw: string): { key: string; error?: string } {
  let cleaned = raw
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD\r\n\t]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim()
    .replace(/^['"“”‘’]+|['"“”‘’]+$/g, '')
    .replace(/^Bearer\s+/i, '')
    .trim();

  if (!cleaned) return { key: '' };

  if (/[^\x21-\x7E]/.test(cleaned)) {
    const hasMaskDots = /[•·*…]/.test(cleaned);
    return {
      key: cleaned,
      error: hasMaskDots
        ? '检测到 API Key 中包含脱敏星号/圆点/省略号（如 •••• 或 …），请去平台重新复制完整明文 API Key（点击输入框右侧眼睛图标可检查内容）'
        : 'API Key 包含非法字符（如中文、全角标点或中间空格），浏览器请求头仅允许纯英文数字 ASCII 字符；请点击输入框右侧眼睛图标检查并重新粘贴',
    };
  }
  return { key: cleaned };
}

export async function testClientDirectConnection(
  cfg: ByokDirectConfig
): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const started = Date.now();
  const base = cfg.baseUrl.trim();
  const model = cfg.modelId.trim();
  if (!base || !model) {
    return { ok: false, latencyMs: 0, error: '请先填写 Base URL 和 Model ID' };
  }
  const { key: cleanApiKey, error: keyError } = sanitizeByokApiKey(cfg.apiKey);
  if (cfg.protocol !== 'ollama' && keyError) {
    return { ok: false, latencyMs: 0, error: keyError };
  }
  if (cfg.protocol !== 'ollama' && !cleanApiKey) {
    return { ok: false, latencyMs: 0, error: '请先填写有效的官方 API Key' };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      let res: Response;
      if (cfg.protocol === 'ollama') {
        res = await fetch(joinUrl(base, '/api/tags'), { signal: controller.signal });
      } else if (cfg.protocol === 'anthropic') {
        const headers: Record<string, string> = {
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        };
        if (cleanApiKey) headers['x-api-key'] = cleanApiKey;
        res = await fetch(joinUrl(base, '/models'), { headers, signal: controller.signal });
      } else if (cfg.protocol === 'gemini') {
        const cleanModel = model.replace(/^models\//, '');
        const isVertexExpress = base.includes('aiplatform.googleapis.com');
        if (isVertexExpress) {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (cleanApiKey) headers['x-goog-api-key'] = cleanApiKey;
          res = await fetch(
            joinUrl(base, `/models/${encodeURIComponent(cleanModel)}:generateContent`),
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
                generationConfig: { maxOutputTokens: 1 },
              }),
              signal: controller.signal,
            }
          );
        } else {
          const headers: Record<string, string> = {};
          if (cleanApiKey) headers['x-goog-api-key'] = cleanApiKey;
          res = await fetch(joinUrl(base, '/models'), { headers, signal: controller.signal });
        }
      } else {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (cleanApiKey) headers['Authorization'] = `Bearer ${cleanApiKey}`;
        res = await fetch(joinUrl(base, '/models'), { headers, signal: controller.signal });
      }
      if (!res.ok) {
        let detail = '';
        try {
          const bodyText = await res.text();
          const parsed = JSON.parse(bodyText) as { error?: { message?: string } | string };
          const msg =
            typeof parsed.error === 'string' ? parsed.error : parsed.error?.message;
          if (msg) detail = ` — ${msg.slice(0, 140)}`;
        } catch {
          // Ignore parse error
        }
        return { ok: false, latencyMs: Date.now() - started, error: `HTTP ${res.status}${detail}` };
      }
      return { ok: true, latencyMs: Date.now() - started };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const corsHint =
      /failed to fetch|networkerror|load failed/i.test(msg)
        ? '浏览器直连失败（请检查本机海外网络代理，或确认该服务商支持浏览器 CORS 跨域；否则可切换回「服务端托管模式」）'
        : msg;
    return { ok: false, latencyMs: Date.now() - started, error: corsHint };
  }
}

/**
 * Pure Browser-Direct Multi-Candidate Completion + Client-Side Local RAG (ZERO server load!).
 */
export async function streamClientDirectCompletion(
  cfg: ByokDirectConfig,
  request: InlineCompletionRequest,
  allDocuments: MarkdownDocument[],
  callbacks: StreamCompletionCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const startedAt = Date.now();
  const candidateCount = Math.max(1, Math.min(3, Math.round(request.candidateCount ?? 3)));
  const isSteering = Boolean(request.instruction?.trim());

  const rag =
    request.useKnowledgeBase !== false
      ? retrieveLocalWorkspaceContext({
          documents: allDocuments,
          currentDocId: request.docId,
          currentFolder: request.folder,
          currentTags: request.tags,
          prefix: request.prefix,
          suffix: request.suffix,
          instruction: request.instruction,
        })
      : { contextText: '', sources: [] };

  const modelLabel = `${cfg.modelId.trim()} · 直连`;
  callbacks.onMeta?.({ sources: rag.sources, modelLabel });

  const systemLines = [
    'You are an inline Markdown writing co-pilot inside OhMyMarkdown.',
    'Continue seamlessly AT THE EXACT <CURSOR> POSITION matching the user’s language, Markdown formatting, and LaTeX style.',
    'Output ONLY ready-to-insert continuation text. Never repeat text before or after <CURSOR>. Never add meta-commentary.',
  ];
  if (candidateCount > 1) {
    systemLines.push(
      `Provide ${candidateCount} DISTINCT continuation options using this exact format:`,
      '<<<OPTION:2-5字方向标签>>>',
      '<continuation text>',
      '<<<END>>>'
    );
  }

  const userParts: string[] = [
    `Document: ${request.docTitle || 'Untitled'}${request.folder ? ` (Folder: ${request.folder})` : ''}`,
  ];
  if (rag.contextText) {
    userParts.push(`=== Related Notes From Local Workspace ===\n${rag.contextText}`);
  }
  userParts.push(
    `=== Document Context Around Cursor ===\n${request.prefix.slice(-2200)}<CURSOR>${request.suffix.slice(0, 700)}`
  );
  if (isSteering) {
    const steerParts = ['=== User Steering Direction ==='];
    if (request.previousCandidate) {
      steerParts.push(`Previous draft:\n${request.previousCandidate.slice(0, 600)}`);
    }
    if (request.instructionHistory?.length) {
      steerParts.push(`Earlier notes:\n- ${request.instructionHistory.slice(-4).join('\n- ')}`);
    }
    steerParts.push(`Current instruction: ${request.instruction!.trim()}`);
    userParts.push(steerParts.join('\n\n'));
  }

  const messages = [
    { role: 'system', content: systemLines.join('\n') },
    { role: 'user', content: userParts.join('\n\n') },
  ];
  const maxTokens = candidateCount > 1 ? Math.min(1800, candidateCount * 420) : 420;
  const temperature = isSteering ? 0.55 : candidateCount > 1 ? 0.6 : 0.4;

  let res: Response;
  try {
    const base = cfg.baseUrl.trim();
    const { key: apiKey, error: keyError } = sanitizeByokApiKey(cfg.apiKey);
    if (cfg.protocol !== 'ollama' && keyError) {
      callbacks.onError?.(keyError);
      return;
    }
    if (cfg.protocol === 'ollama') {
      res = await fetch(joinUrl(base, '/api/chat'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: cfg.modelId.trim(),
          messages,
          stream: true,
          options: { temperature, num_predict: maxTokens },
        }),
        signal,
      });
    } else if (cfg.protocol === 'anthropic') {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      };
      if (apiKey) headers['x-api-key'] = apiKey;
      res = await fetch(joinUrl(base, '/messages'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: cfg.modelId.trim(),
          max_tokens: maxTokens,
          temperature,
          stream: true,
          system: messages[0].content,
          messages: [{ role: 'user', content: messages[1].content }],
        }),
        signal,
      });
    } else if (cfg.protocol === 'gemini') {
      const cleanModel = cfg.modelId.trim().replace(/^models\//, '');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers['x-goog-api-key'] = apiKey;
      res = await fetch(
        `${joinUrl(base, `/models/${encodeURIComponent(cleanModel)}:streamGenerateContent`)}?alt=sse`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: messages[0].content }] },
            contents: [{ role: 'user', parts: [{ text: messages[1].content }] }],
            generationConfig: { temperature, maxOutputTokens: maxTokens },
          }),
          signal,
        }
      );
    } else {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
      res = await fetch(joinUrl(base, '/chat/completions'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: cfg.modelId.trim(),
          messages,
          temperature,
          max_tokens: maxTokens,
          stream: true,
        }),
        signal,
      });
    }
  } catch (err) {
    if (signal?.aborted) return;
    const msg = err instanceof Error ? err.message : '浏览器直连失败';
    callbacks.onError?.(
      /failed to fetch|networkerror|load failed/i.test(msg)
        ? '浏览器直连失败（可能受 CORS 跨域限制），可在「偏好设置 → AI 写作」切换回服务端托管模式'
        : msg
    );
    return;
  }

  if (!res.ok) {
    callbacks.onError?.(`直连 API 返回 HTTP ${res.status}`);
    return;
  }
  if (!res.body) {
    callbacks.onError?.('直连 API 未返回内容');
    return;
  }

  let fullBuffer = '';
  let lastEmitAt = 0;

  const pushDelta = (delta: string) => {
    fullBuffer += delta;
    const now = Date.now();
    if (now - lastEmitAt >= 55) {
      lastEmitAt = now;
      const partial = parseClientCandidates(
        fullBuffer,
        request.prefix,
        request.suffix,
        candidateCount
      );
      if (partial.length > 0) {
        callbacks.onCandidates?.({ candidates: partial, partial: true });
      }
    }
  };

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json') && cfg.protocol !== 'ollama') {
    const parsed = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      content?: Array<{ type?: string; text?: string }>;
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text =
      parsed.choices?.[0]?.message?.content ??
      (parsed.content ?? [])
        .filter((b) => b.type === 'text' && b.text)
        .map((b) => b.text)
        .join('') ??
      (parsed.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
    if (text) pushDelta(text);
  } else {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const t = line.trim();
          if (!t) continue;
          if (cfg.protocol === 'ollama') {
            try {
              const obj = JSON.parse(t) as { message?: { content?: string } };
              if (obj.message?.content) pushDelta(obj.message.content);
            } catch {
              // Ignore
            }
          } else if (t.startsWith('data:')) {
            const payload = t.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const obj = JSON.parse(payload) as {
                type?: string;
                delta?: { type?: string; text?: string };
                choices?: Array<{ delta?: { content?: string }; text?: string }>;
                candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
              };
              const delta =
                (obj.type === 'content_block_delta' ? obj.delta?.text : undefined) ??
                obj.choices?.[0]?.delta?.content ??
                obj.choices?.[0]?.text ??
                (obj.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
              if (delta) pushDelta(delta);
            } catch {
              // Ignore keepalive
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  if (signal?.aborted) return;

  const finalCandidates = parseClientCandidates(
    fullBuffer,
    request.prefix,
    request.suffix,
    candidateCount
  );
  callbacks.onDone?.({
    candidates: finalCandidates,
    sources: rag.sources,
    modelLabel,
    latencyMs: Date.now() - startedAt,
  });
}
