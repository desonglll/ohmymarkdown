import type {
  AiModelConfig,
  AiProviderResolved,
  ChatGenerateOptions,
  ChatMessage,
} from './types.ts';

function joinUrl(base: string, suffix: string): string {
  const cleanBase = base.replace(/\/+$/, '');
  const cleanSuffix = suffix.startsWith('/') ? suffix : `/${suffix}`;
  return `${cleanBase}${cleanSuffix}`;
}

function buildAbortSignal(timeoutMs: number, external?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`AI provider request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(external?.reason ?? new Error('Request cancelled'));
  };
  if (external) {
    if (external.aborted) {
      onExternalAbort();
    } else {
      external.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      external?.removeEventListener('abort', onExternalAbort);
    },
  };
}

async function readErrorSummary(res: Response): Promise<string> {
  try {
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed) return `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { message?: string } | string;
        message?: string;
      };
      if (typeof parsed.error === 'string') return `HTTP ${res.status}: ${parsed.error}`;
      if (parsed.error?.message) return `HTTP ${res.status}: ${parsed.error.message}`;
      if (parsed.message) return `HTTP ${res.status}: ${parsed.message}`;
    } catch {
      // Plain text error body
    }
    return `HTTP ${res.status}: ${trimmed.slice(0, 220)}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

function buildAuthHeaders(provider: AiProviderResolved): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(provider.customHeaders ?? {}),
  };
  if (provider.protocol === 'anthropic') {
    if (provider.apiKey) headers['x-api-key'] = provider.apiKey;
    if (!headers['anthropic-version']) headers['anthropic-version'] = '2023-06-01';
  } else if (provider.protocol === 'gemini') {
    if (provider.apiKey) headers['x-goog-api-key'] = provider.apiKey;
  } else {
    if (provider.apiKey) headers['Authorization'] = `Bearer ${provider.apiKey}`;
  }
  return headers;
}

/**
 * Parse standard SSE (`data: ...\n\n`) byte stream into raw `data` payload strings.
 */
async function* parseSseDataStream(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':')) continue;
        if (trimmed.startsWith('data:')) {
          const data = trimmed.slice(5).trim();
          if (data) yield data;
        }
      }
    }
    if (buffer.trim().startsWith('data:')) {
      const data = buffer.trim().slice(5).trim();
      if (data) yield data;
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Parse newline-delimited JSON stream (used by Ollama `/api/chat`).
 */
async function* parseNdjsonStream(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          yield JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          // Ignore malformed chunk
        }
      }
    }
    if (buffer.trim()) {
      try {
        yield JSON.parse(buffer.trim()) as Record<string, unknown>;
      } catch {
        // Ignore trailing fragment
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Stream text deltas across all 4 standardized protocols (OpenAI-Compatible, Anthropic, Gemini, Ollama).
 */
export async function* streamChatCompletion(
  provider: AiProviderResolved,
  model: AiModelConfig,
  messages: ChatMessage[],
  options: ChatGenerateOptions = {},
  externalSignal?: AbortSignal
): AsyncGenerator<string> {
  const { signal, cleanup } = buildAbortSignal(provider.timeoutMs, externalSignal);
  try {
    const temperature = options.temperature ?? 0.45;
    const maxTokens = options.maxTokens ?? model.maxOutputTokens ?? 400;

    if (provider.protocol === 'openai-compatible') {
      const url = joinUrl(provider.baseUrl, '/chat/completions');
      const res = await fetch(url, {
        method: 'POST',
        headers: buildAuthHeaders(provider),
        body: JSON.stringify({
          model: model.modelId,
          messages,
          temperature,
          max_tokens: maxTokens,
          stream: true,
          ...(options.stop?.length ? { stop: options.stop } : {}),
        }),
        signal,
      });
      if (!res.ok) throw new Error(await readErrorSummary(res));
      if (!res.body) return;

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const parsed = (await res.json()) as {
          choices?: Array<{ message?: { content?: string }; text?: string }>;
        };
        const text = parsed.choices?.[0]?.message?.content ?? parsed.choices?.[0]?.text;
        if (text) yield text;
        return;
      }

      for await (const data of parseSseDataStream(res.body)) {
        if (data === '[DONE]') break;
        try {
          const parsed = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string }; text?: string }>;
          };
          const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.text;
          if (delta) yield delta;
        } catch {
          // Skip non-JSON SSE keepalives
        }
      }
      return;
    }

    if (provider.protocol === 'anthropic') {
      const url = joinUrl(provider.baseUrl, '/messages');
      const systemText = messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n');
      const nonSystem = messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role, content: m.content }));

      const res = await fetch(url, {
        method: 'POST',
        headers: buildAuthHeaders(provider),
        body: JSON.stringify({
          model: model.modelId,
          max_tokens: maxTokens,
          temperature,
          stream: true,
          ...(systemText ? { system: systemText } : {}),
          messages: nonSystem,
          ...(options.stop?.length ? { stop_sequences: options.stop } : {}),
        }),
        signal,
      });
      if (!res.ok) throw new Error(await readErrorSummary(res));
      if (!res.body) return;

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const parsed = (await res.json()) as {
          content?: Array<{ type?: string; text?: string }>;
        };
        const text = (parsed.content ?? [])
          .filter((b) => b.type === 'text' && b.text)
          .map((b) => b.text)
          .join('');
        if (text) yield text;
        return;
      }

      for await (const data of parseSseDataStream(res.body)) {
        try {
          const parsed = JSON.parse(data) as {
            type?: string;
            delta?: { type?: string; text?: string };
          };
          if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
            yield parsed.delta.text;
          }
        } catch {
          // Skip keepalive
        }
      }
      return;
    }

    if (provider.protocol === 'gemini') {
      const cleanModel = model.modelId.replace(/^models\//, '');
      const url = `${joinUrl(provider.baseUrl, `/models/${encodeURIComponent(cleanModel)}:streamGenerateContent`)}?alt=sse`;
      const systemText = messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n');
      const contents = messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        }));

      const res = await fetch(url, {
        method: 'POST',
        headers: buildAuthHeaders(provider),
        body: JSON.stringify({
          ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
          contents,
          generationConfig: {
            temperature,
            maxOutputTokens: maxTokens,
            ...(options.stop?.length ? { stopSequences: options.stop } : {}),
          },
        }),
        signal,
      });
      if (!res.ok) throw new Error(await readErrorSummary(res));
      if (!res.body) return;

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const parsed = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const parts = parsed.candidates?.[0]?.content?.parts ?? [];
        const text = parts.map((p) => p.text ?? '').join('');
        if (text) yield text;
        return;
      }

      for await (const data of parseSseDataStream(res.body)) {
        try {
          const parsed = JSON.parse(data) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const parts = parsed.candidates?.[0]?.content?.parts;
          if (parts) {
            for (const part of parts) {
              if (part.text) yield part.text;
            }
          }
        } catch {
          // Skip malformed SSE line
        }
      }
      return;
    }

    if (provider.protocol === 'ollama') {
      const url = joinUrl(provider.baseUrl, '/api/chat');
      const res = await fetch(url, {
        method: 'POST',
        headers: buildAuthHeaders(provider),
        body: JSON.stringify({
          model: model.modelId,
          messages,
          stream: true,
          options: {
            temperature,
            num_predict: maxTokens,
            ...(options.stop?.length ? { stop: options.stop } : {}),
          },
        }),
        signal,
      });
      if (!res.ok) throw new Error(await readErrorSummary(res));
      if (!res.body) return;

      for await (const obj of parseNdjsonStream(res.body)) {
        const msg = obj.message as { content?: string } | undefined;
        if (msg?.content) yield msg.content;
        if (obj.done === true) break;
      }
    }
  } finally {
    cleanup();
  }
}

/**
 * Call an external Embedding API (OpenAI-compatible / Gemini / Ollama).
 * Zero local model execution — keeps server memory flat.
 */
export async function generateEmbeddings(
  provider: AiProviderResolved,
  model: AiModelConfig,
  texts: string[],
  externalSignal?: AbortSignal
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const { signal, cleanup } = buildAbortSignal(provider.timeoutMs, externalSignal);
  try {
    if (provider.protocol === 'openai-compatible') {
      const url = joinUrl(provider.baseUrl, '/embeddings');
      const res = await fetch(url, {
        method: 'POST',
        headers: buildAuthHeaders(provider),
        body: JSON.stringify({
          model: model.modelId,
          input: texts,
          ...(model.dimensions ? { dimensions: model.dimensions } : {}),
        }),
        signal,
      });
      if (!res.ok) throw new Error(await readErrorSummary(res));
      const parsed = (await res.json()) as {
        data?: Array<{ index: number; embedding: number[] }>;
      };
      const items = (parsed.data ?? []).sort((a, b) => a.index - b.index);
      return items.map((item) => item.embedding);
    }

    if (provider.protocol === 'ollama') {
      const url = joinUrl(provider.baseUrl, '/api/embed');
      const res = await fetch(url, {
        method: 'POST',
        headers: buildAuthHeaders(provider),
        body: JSON.stringify({
          model: model.modelId,
          input: texts,
        }),
        signal,
      });
      if (!res.ok) throw new Error(await readErrorSummary(res));
      const parsed = (await res.json()) as { embeddings?: number[][] };
      return parsed.embeddings ?? [];
    }

    if (provider.protocol === 'gemini') {
      const cleanModel = model.modelId.replace(/^models\//, '');
      const url = joinUrl(
        provider.baseUrl,
        `/models/${encodeURIComponent(cleanModel)}:batchEmbedContents`
      );
      const res = await fetch(url, {
        method: 'POST',
        headers: buildAuthHeaders(provider),
        body: JSON.stringify({
          requests: texts.map((text) => ({
            model: `models/${cleanModel}`,
            content: { parts: [{ text }] },
            ...(model.dimensions ? { outputDimensionality: model.dimensions } : {}),
          })),
        }),
        signal,
      });
      if (!res.ok) throw new Error(await readErrorSummary(res));
      const parsed = (await res.json()) as {
        embeddings?: Array<{ values: number[] }>;
      };
      return (parsed.embeddings ?? []).map((e) => e.values);
    }

    throw new Error(`Protocol "${provider.protocol}" does not support embeddings`);
  } finally {
    cleanup();
  }
}

/**
 * Call an external Rerank API (Cohere / Jina / SiliconFlow / OneAPI standard `/rerank` schema).
 */
export async function rerankDocuments(
  provider: AiProviderResolved,
  model: AiModelConfig,
  query: string,
  documents: string[],
  topN: number,
  externalSignal?: AbortSignal
): Promise<Array<{ index: number; score: number }>> {
  if (documents.length === 0) return [];
  const { signal, cleanup } = buildAbortSignal(provider.timeoutMs, externalSignal);
  try {
    const url = joinUrl(provider.baseUrl, '/rerank');
    const res = await fetch(url, {
      method: 'POST',
      headers: buildAuthHeaders(provider),
      body: JSON.stringify({
        model: model.modelId,
        query,
        documents,
        top_n: Math.min(topN, documents.length),
      }),
      signal,
    });
    if (!res.ok) throw new Error(await readErrorSummary(res));
    const parsed = (await res.json()) as {
      results?: Array<{ index: number; relevance_score?: number; score?: number }>;
    };
    return (parsed.results ?? []).map((r) => ({
      index: r.index,
      score: typeof r.relevance_score === 'number' ? r.relevance_score : (r.score ?? 0),
    }));
  } finally {
    cleanup();
  }
}

/**
 * Fetch remote model IDs from the provider (for Admin UI auto-discovery).
 */
export async function fetchRemoteModels(
  provider: AiProviderResolved
): Promise<string[]> {
  const { signal, cleanup } = buildAbortSignal(Math.min(provider.timeoutMs, 15_000));
  try {
    if (provider.protocol === 'openai-compatible') {
      const res = await fetch(joinUrl(provider.baseUrl, '/models'), {
        method: 'GET',
        headers: buildAuthHeaders(provider),
        signal,
      });
      if (!res.ok) throw new Error(await readErrorSummary(res));
      const parsed = (await res.json()) as { data?: Array<{ id?: string }> };
      return (parsed.data ?? [])
        .map((m) => m.id || '')
        .filter(Boolean)
        .sort();
    }

    if (provider.protocol === 'ollama') {
      const res = await fetch(joinUrl(provider.baseUrl, '/api/tags'), {
        method: 'GET',
        headers: buildAuthHeaders(provider),
        signal,
      });
      if (!res.ok) throw new Error(await readErrorSummary(res));
      const parsed = (await res.json()) as { models?: Array<{ name?: string }> };
      return (parsed.models ?? [])
        .map((m) => m.name || '')
        .filter(Boolean)
        .sort();
    }

    if (provider.protocol === 'gemini') {
      const res = await fetch(joinUrl(provider.baseUrl, '/models'), {
        method: 'GET',
        headers: buildAuthHeaders(provider),
        signal,
      });
      if (!res.ok) throw new Error(await readErrorSummary(res));
      const parsed = (await res.json()) as { models?: Array<{ name?: string }> };
      return (parsed.models ?? [])
        .map((m) => (m.name || '').replace(/^models\//, ''))
        .filter(Boolean)
        .sort();
    }

    if (provider.protocol === 'anthropic') {
      const res = await fetch(joinUrl(provider.baseUrl, '/models'), {
        method: 'GET',
        headers: buildAuthHeaders(provider),
        signal,
      });
      if (!res.ok) throw new Error(await readErrorSummary(res));
      const parsed = (await res.json()) as { data?: Array<{ id?: string }> };
      return (parsed.data ?? [])
        .map((m) => m.id || '')
        .filter(Boolean)
        .sort();
    }

    return [];
  } finally {
    cleanup();
  }
}

export async function testProviderConnection(
  provider: AiProviderResolved
): Promise<{ ok: boolean; latencyMs: number; modelCount?: number; error?: string }> {
  const start = Date.now();
  try {
    const models = await fetchRemoteModels(provider);
    return {
      ok: true,
      latencyMs: Date.now() - start,
      modelCount: models.length,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Connection test failed',
    };
  }
}
