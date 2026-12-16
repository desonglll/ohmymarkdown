export type AiProtocol =
  | 'openai-compatible'
  | 'anthropic'
  | 'gemini'
  | 'ollama';

export type AiModelCapability =
  | 'completion'
  | 'chat'
  | 'embedding'
  | 'rerank';

export type AiSlotRole =
  | 'inlineCompletion'
  | 'steeringRefine'
  | 'embedding'
  | 'rerank'
  | 'chatAssistant';

export interface PublicAiProvider {
  id: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyHint: string;
  customHeaders?: Record<string, string>;
  timeoutMs: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AiModelConfig {
  id: string;
  providerId: string;
  modelId: string;
  label: string;
  capabilities: AiModelCapability[];
  contextWindow?: number;
  maxOutputTokens?: number;
  dimensions?: number;
  supportsFim?: boolean;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AiSlotBinding {
  primaryModelId: string | null;
  fallbackModelId: string | null;
  temperature?: number;
  maxTokens?: number;
}

export type AiSlotMap = Record<AiSlotRole, AiSlotBinding>;

export interface PublicAiConfig {
  version: 1;
  enabled: boolean;
  allowLocalUrls: boolean;
  providers: PublicAiProvider[];
  models: AiModelConfig[];
  slots: AiSlotMap;
  updatedAt: number;
}

export interface AiUserStatus {
  enabled: boolean;
  available: boolean;
  hasCompletion: boolean;
  hasSteering: boolean;
  hasEmbedding: boolean;
  hasRerank: boolean;
  completionModelLabel?: string;
  embeddingModelLabel?: string;
}

export interface WorkspaceRagStats {
  workspaceId: string;
  indexedDocs: number;
  totalChunks: number;
  embeddedChunks: number;
  embeddingFingerprint: string | null;
  dbSizeBytes: number;
  indexing: boolean;
}

export interface InlineCompletionCandidate {
  id: string;
  label: string;
  text: string;
}

export interface RagSourceRef {
  docId: string;
  title: string;
  folder: string;
  heading: string;
  score: number;
  matchKind: 'hybrid' | 'lexical' | 'semantic' | 'concept';
}

export interface InlineCompletionRequest {
  docId?: string;
  docTitle?: string;
  folder?: string;
  tags?: string[];
  prefix: string;
  suffix: string;
  candidateCount?: number;
  instruction?: string;
  previousCandidate?: string;
  instructionHistory?: string[];
  useKnowledgeBase?: boolean;
}

export interface StreamCompletionCallbacks {
  onMeta?: (payload: { sources: RagSourceRef[]; modelLabel: string }) => void;
  onCandidates?: (payload: { candidates: InlineCompletionCandidate[]; partial: boolean }) => void;
  onDone?: (payload: {
    candidates: InlineCompletionCandidate[];
    sources: RagSourceRef[];
    modelLabel: string;
    latencyMs: number;
  }) => void;
  onError?: (message: string) => void;
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const aiApi = {
  async getStatus(): Promise<{ status: AiUserStatus; ragStats: WorkspaceRagStats }> {
    const res = await fetch('/api/v1/ai/status', {
      credentials: 'include',
      cache: 'no-store',
    });
    return parseJsonResponse(res);
  },

  async reindexMyWorkspace(): Promise<{ ragStats: WorkspaceRagStats }> {
    const res = await fetch('/api/v1/ai/rag/reindex', {
      method: 'POST',
      credentials: 'include',
    });
    return parseJsonResponse(res);
  },

  async streamInlineCompletion(
    request: InlineCompletionRequest,
    callbacks: StreamCompletionCallbacks,
    signal?: AbortSignal
  ): Promise<void> {
    const res = await fetch('/api/v1/ai/complete', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({ ...request, stream: true }),
      signal,
    });

    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      callbacks.onError?.(errData.error || `AI 请求失败 (${res.status})`);
      return;
    }

    if (!res.body) {
      callbacks.onError?.('服务器未返回流式响应');
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let currentEvent = 'message';

    const dispatchBlock = (block: string) => {
      const lines = block.split(/\r?\n/);
      let evName = currentEvent;
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith('event:')) {
          evName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;
      const rawData = dataLines.join('\n');
      try {
        const payload = JSON.parse(rawData) as Record<string, unknown>;
        const kind = (payload.type as string) || evName;
        if (kind === 'meta') {
          callbacks.onMeta?.({
            sources: (payload.sources as RagSourceRef[]) ?? [],
            modelLabel: (payload.modelLabel as string) ?? '',
          });
        } else if (kind === 'candidates') {
          callbacks.onCandidates?.({
            candidates: (payload.candidates as InlineCompletionCandidate[]) ?? [],
            partial: Boolean(payload.partial),
          });
        } else if (kind === 'done') {
          callbacks.onDone?.({
            candidates: (payload.candidates as InlineCompletionCandidate[]) ?? [],
            sources: (payload.sources as RagSourceRef[]) ?? [],
            modelLabel: (payload.modelLabel as string) ?? '',
            latencyMs: Number(payload.latencyMs ?? 0),
          });
        } else if (kind === 'error') {
          callbacks.onError?.(String(payload.message || 'AI 生成失败'));
        }
      } catch {
        // Ignore malformed SSE chunk
      }
      currentEvent = 'message';
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split(/\r?\n\r?\n/);
        buffer = parts.pop() ?? '';
        for (const part of parts) {
          if (part.trim()) dispatchBlock(part);
        }
      }
      if (buffer.trim()) dispatchBlock(buffer);
    } finally {
      reader.releaseLock();
    }
  },

  // ---- Admin Control Plane ----
  async getAdminConfig(): Promise<{ config: PublicAiConfig; ragStats: WorkspaceRagStats }> {
    const res = await fetch('/api/v1/admin/ai/config', {
      credentials: 'include',
      cache: 'no-store',
    });
    return parseJsonResponse(res);
  },

  async updateAdminConfig(patch: {
    enabled?: boolean;
    allowLocalUrls?: boolean;
    slots?: Partial<Record<AiSlotRole, Partial<AiSlotBinding>>>;
  }): Promise<{ config: PublicAiConfig }> {
    const res = await fetch('/api/v1/admin/ai/config', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    return parseJsonResponse(res);
  },

  async createProvider(input: {
    name: string;
    protocol: AiProtocol;
    baseUrl: string;
    apiKey?: string;
    customHeaders?: Record<string, string>;
    timeoutMs?: number;
    enabled?: boolean;
  }): Promise<{ provider: PublicAiProvider; config: PublicAiConfig }> {
    const res = await fetch('/api/v1/admin/ai/providers', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    return parseJsonResponse(res);
  },

  async updateProvider(
    id: string,
    input: {
      name?: string;
      protocol?: AiProtocol;
      baseUrl?: string;
      apiKey?: string;
      customHeaders?: Record<string, string>;
      timeoutMs?: number;
      enabled?: boolean;
    }
  ): Promise<{ provider: PublicAiProvider; config: PublicAiConfig }> {
    const res = await fetch(`/api/v1/admin/ai/providers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    return parseJsonResponse(res);
  },

  async deleteProvider(id: string): Promise<{ deleted: boolean; config: PublicAiConfig }> {
    const res = await fetch(`/api/v1/admin/ai/providers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    return parseJsonResponse(res);
  },

  async testProvider(
    id: string
  ): Promise<{ ok: boolean; latencyMs: number; modelCount?: number; error?: string }> {
    const res = await fetch(`/api/v1/admin/ai/providers/${encodeURIComponent(id)}/test`, {
      method: 'POST',
      credentials: 'include',
    });
    return parseJsonResponse(res);
  },

  async fetchProviderModels(id: string): Promise<{ models: string[] }> {
    const res = await fetch(
      `/api/v1/admin/ai/providers/${encodeURIComponent(id)}/models/fetch`,
      {
        method: 'POST',
        credentials: 'include',
      }
    );
    return parseJsonResponse(res);
  },

  async createModel(input: {
    providerId: string;
    modelId: string;
    label?: string;
    capabilities?: AiModelCapability[];
    contextWindow?: number;
    maxOutputTokens?: number;
    dimensions?: number;
    supportsFim?: boolean;
    enabled?: boolean;
  }): Promise<{ model: AiModelConfig; config: PublicAiConfig }> {
    const res = await fetch('/api/v1/admin/ai/models', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    return parseJsonResponse(res);
  },

  async updateModel(
    id: string,
    input: {
      providerId?: string;
      modelId?: string;
      label?: string;
      capabilities?: AiModelCapability[];
      contextWindow?: number;
      maxOutputTokens?: number;
      dimensions?: number;
      supportsFim?: boolean;
      enabled?: boolean;
    }
  ): Promise<{ model: AiModelConfig; config: PublicAiConfig }> {
    const res = await fetch(`/api/v1/admin/ai/models/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    return parseJsonResponse(res);
  },

  async deleteModel(id: string): Promise<{ deleted: boolean; config: PublicAiConfig }> {
    const res = await fetch(`/api/v1/admin/ai/models/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    return parseJsonResponse(res);
  },

  async adminReindexWorkspace(): Promise<{ ragStats: WorkspaceRagStats }> {
    const res = await fetch('/api/v1/admin/ai/rag/reindex', {
      method: 'POST',
      credentials: 'include',
    });
    return parseJsonResponse(res);
  },
};
