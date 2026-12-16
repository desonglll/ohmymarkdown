import type { AiConfigStore } from './configStore.ts';
import {
  generateEmbeddings,
  rerankDocuments,
  streamChatCompletion,
} from './providerRegistry.ts';
import type {
  AiModelConfig,
  AiProviderResolved,
  AiSlotRole,
  AiUserStatus,
  ChatGenerateOptions,
  ChatMessage,
} from './types.ts';

export interface ResolvedSlotTarget {
  provider: AiProviderResolved;
  model: AiModelConfig;
  temperature?: number;
  maxTokens?: number;
}

/**
 * Capability Slot Router with automatic Primary -> Fallback failover and lightweight per-user rate limiting.
 */
export class AiRouter {
  private readonly configStore: AiConfigStore;
  private readonly rateBuckets = new Map<string, number[]>();
  private readonly maxReqPerMinute: number;
  private readonly disableRateLimit: boolean;

  constructor(
    configStore: AiConfigStore,
    options?: { maxReqPerMinute?: number; disableRateLimit?: boolean }
  ) {
    this.configStore = configStore;
    this.maxReqPerMinute = options?.maxReqPerMinute ?? 45;
    this.disableRateLimit = Boolean(options?.disableRateLimit);
  }

  checkRateLimit(userId: string): { allowed: boolean; retryAfterSec?: number } {
    if (this.disableRateLimit) return { allowed: true };
    const now = Date.now();
    const cutoff = now - 60_000;
    const list = (this.rateBuckets.get(userId) ?? []).filter((ts) => ts > cutoff);
    if (list.length >= this.maxReqPerMinute) {
      const oldest = list[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000));
      this.rateBuckets.set(userId, list);
      return { allowed: false, retryAfterSec };
    }
    list.push(now);
    this.rateBuckets.set(userId, list);
    // Keep map bounded
    if (this.rateBuckets.size > 500) {
      for (const [k, v] of this.rateBuckets) {
        if (v.length === 0 || v[v.length - 1] < cutoff) {
          this.rateBuckets.delete(k);
        }
      }
    }
    return { allowed: true };
  }

  resolveTargets(role: AiSlotRole): ResolvedSlotTarget[] {
    if (!this.configStore.isEnabled()) return [];
    const binding = this.configStore.getSlotBinding(role);
    const ids = [binding.primaryModelId, binding.fallbackModelId].filter(
      (id): id is string => Boolean(id)
    );
    // Steering gracefully falls back to inlineCompletion if not explicitly bound
    if (role === 'steeringRefine' && ids.length === 0) {
      const comp = this.configStore.getSlotBinding('inlineCompletion');
      if (comp.primaryModelId) ids.push(comp.primaryModelId);
      if (comp.fallbackModelId) ids.push(comp.fallbackModelId);
    }

    const targets: ResolvedSlotTarget[] = [];
    const seen = new Set<string>();
    for (const modelId of ids) {
      if (seen.has(modelId)) continue;
      seen.add(modelId);
      const model = this.configStore.getModelById(modelId);
      if (!model || !model.enabled) continue;
      const provider = this.configStore.resolveProviderById(model.providerId);
      if (!provider || !provider.enabled) continue;
      targets.push({
        provider,
        model,
        temperature: binding.temperature,
        maxTokens: binding.maxTokens,
      });
    }
    return targets;
  }

  getUserStatus(): AiUserStatus {
    const enabled = this.configStore.isEnabled();
    const completionTargets = this.resolveTargets('inlineCompletion');
    const steeringTargets = this.resolveTargets('steeringRefine');
    const embeddingTargets = this.resolveTargets('embedding');
    const rerankTargets = this.resolveTargets('rerank');

    return {
      enabled,
      available: enabled && completionTargets.length > 0,
      hasCompletion: completionTargets.length > 0,
      hasSteering: steeringTargets.length > 0,
      hasEmbedding: embeddingTargets.length > 0,
      hasRerank: rerankTargets.length > 0,
      completionModelLabel: completionTargets[0]?.model.label,
      embeddingModelLabel: embeddingTargets[0]?.model.label,
    };
  }

  getEmbeddingFingerprint(): string | null {
    const target = this.resolveTargets('embedding')[0];
    if (!target) return null;
    return `${target.provider.id}:${target.model.modelId}:${target.model.dimensions ?? 'auto'}`;
  }

  async *streamRoleChat(
    role: 'inlineCompletion' | 'steeringRefine' | 'chatAssistant',
    messages: ChatMessage[],
    options: ChatGenerateOptions = {},
    signal?: AbortSignal
  ): AsyncGenerator<{ delta: string; modelLabel: string }> {
    const targets = this.resolveTargets(role);
    if (targets.length === 0) {
      throw new Error('AI completion model is not configured by administrator');
    }

    let lastErr: unknown = null;
    for (const target of targets) {
      let emittedAny = false;
      try {
        for await (const delta of streamChatCompletion(
          target.provider,
          target.model,
          messages,
          {
            temperature: options.temperature ?? target.temperature,
            maxTokens: options.maxTokens ?? target.maxTokens,
            stop: options.stop,
          },
          signal
        )) {
          emittedAny = true;
          yield { delta, modelLabel: target.model.label };
        }
        return;
      } catch (err) {
        lastErr = err;
        // If user aborted or partial stream already yielded, do not fail over mid-sentence
        if (signal?.aborted || emittedAny) throw err;
      }
    }
    throw lastErr ?? new Error('All configured AI providers failed');
  }

  async embedTexts(texts: string[], signal?: AbortSignal): Promise<{
    vectors: number[][];
    fingerprint: string;
  } | null> {
    const targets = this.resolveTargets('embedding');
    if (targets.length === 0) return null;

    for (const target of targets) {
      try {
        const vectors = await generateEmbeddings(
          target.provider,
          target.model,
          texts,
          signal
        );
        if (vectors.length === texts.length) {
          const dims = target.model.dimensions ?? vectors[0]?.length ?? 0;
          return {
            vectors,
            fingerprint: `${target.provider.id}:${target.model.modelId}:${dims || 'auto'}`,
          };
        }
      } catch {
        if (signal?.aborted) return null;
      }
    }
    return null;
  }

  async rerank(
    query: string,
    documents: string[],
    topN: number,
    signal?: AbortSignal
  ): Promise<Array<{ index: number; score: number }> | null> {
    const targets = this.resolveTargets('rerank');
    if (targets.length === 0) return null;

    for (const target of targets) {
      try {
        return await rerankDocuments(
          target.provider,
          target.model,
          query,
          documents,
          topN,
          signal
        );
      } catch {
        if (signal?.aborted) return null;
      }
    }
    return null;
  }
}
