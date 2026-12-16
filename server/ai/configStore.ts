import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { OssClient } from '../ossClient.ts';
import {
  decryptApiKey,
  deriveAiSecretKey,
  encryptApiKey,
  maskApiKey,
  validateProviderBaseUrl,
} from './crypto.ts';
import type {
  AiConfigPayload,
  AiModelCapability,
  AiModelConfig,
  AiProtocol,
  AiProviderResolved,
  AiProviderStored,
  AiSlotBinding,
  AiSlotMap,
  AiSlotRole,
  PublicAiConfig,
  PublicAiProvider,
} from './types.ts';

const VALID_PROTOCOLS = new Set<AiProtocol>([
  'openai-compatible',
  'anthropic',
  'gemini',
  'ollama',
]);

const VALID_CAPABILITIES = new Set<AiModelCapability>([
  'completion',
  'chat',
  'embedding',
  'rerank',
]);

const ALL_SLOTS: AiSlotRole[] = [
  'inlineCompletion',
  'steeringRefine',
  'embedding',
  'rerank',
  'chatAssistant',
];

function createDefaultSlots(): AiSlotMap {
  return {
    inlineCompletion: {
      primaryModelId: null,
      fallbackModelId: null,
      temperature: 0.45,
      maxTokens: 360,
    },
    steeringRefine: {
      primaryModelId: null,
      fallbackModelId: null,
      temperature: 0.55,
      maxTokens: 480,
    },
    embedding: {
      primaryModelId: null,
      fallbackModelId: null,
    },
    rerank: {
      primaryModelId: null,
      fallbackModelId: null,
    },
    chatAssistant: {
      primaryModelId: null,
      fallbackModelId: null,
      temperature: 0.6,
      maxTokens: 1200,
    },
  };
}

function createEmptyConfig(): AiConfigPayload {
  return {
    version: 1,
    enabled: false,
    allowLocalUrls: false,
    providers: [],
    models: [],
    slots: createDefaultSlots(),
    updatedAt: Date.now(),
  };
}

export interface AiConfigStoreOptions {
  oss: OssClient;
  dataDir: string;
  ossPrefix: string;
  masterSecret: string;
}

export interface CreateProviderInput {
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  apiKey?: string;
  customHeaders?: Record<string, string>;
  timeoutMs?: number;
  enabled?: boolean;
}

export interface UpdateProviderInput {
  name?: string;
  protocol?: AiProtocol;
  baseUrl?: string;
  /** Pass non-empty string to replace, empty string to clear, undefined to keep unchanged */
  apiKey?: string;
  customHeaders?: Record<string, string>;
  timeoutMs?: number;
  enabled?: boolean;
}

export interface CreateModelInput {
  providerId: string;
  modelId: string;
  label?: string;
  capabilities?: AiModelCapability[];
  contextWindow?: number;
  maxOutputTokens?: number;
  dimensions?: number;
  supportsFim?: boolean;
  enabled?: boolean;
}

export interface UpdateModelInput {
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

function sanitizeHeaders(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (!key || typeof v !== 'string') continue;
    // Block hop-by-hop or host override headers
    const lower = key.toLowerCase();
    if (lower === 'host' || lower === 'content-length' || lower === 'transfer-encoding') {
      continue;
    }
    out[key] = v.trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeCapabilities(raw: unknown): AiModelCapability[] {
  if (!Array.isArray(raw)) return ['completion', 'chat'];
  const out: AiModelCapability[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && VALID_CAPABILITIES.has(item as AiModelCapability)) {
      if (!out.includes(item as AiModelCapability)) {
        out.push(item as AiModelCapability);
      }
    }
  }
  return out.length > 0 ? out : ['completion', 'chat'];
}

export class AiConfigStore {
  private readonly oss: OssClient;
  private readonly localPath: string;
  private readonly ossKey: string;
  private readonly secretKey: Buffer;
  private config: AiConfigPayload = createEmptyConfig();

  constructor(options: AiConfigStoreOptions) {
    this.oss = options.oss;
    this.localPath = path.join(options.dataDir, '_ai', 'config.enc.json');
    const cleanPrefix = options.ossPrefix.replace(/^\/+|\/+$/g, '');
    this.ossKey = cleanPrefix ? `${cleanPrefix}/_ai/config.enc.json` : '_ai/config.enc.json';
    this.secretKey = deriveAiSecretKey(options.masterSecret);
  }

  async init(): Promise<void> {
    let loaded: AiConfigPayload | null = null;
    try {
      const raw = await fs.readFile(this.localPath, 'utf8');
      loaded = this.normalizePayload(JSON.parse(raw));
    } catch {
      // Fall through to OSS hydration
    }

    if (!loaded && this.oss.isConfigured) {
      try {
        const res = await this.oss.getObject(this.ossKey);
        if (res) {
          loaded = this.normalizePayload(JSON.parse(res.body.toString('utf8')));
          await this.writeLocal(loaded);
        }
      } catch {
        // Ignore OSS read errors on cold boot
      }
    }

    this.config = loaded ?? createEmptyConfig();
  }

  private normalizePayload(raw: unknown): AiConfigPayload {
    const base = createEmptyConfig();
    if (!raw || typeof raw !== 'object') return base;
    const obj = raw as Partial<AiConfigPayload>;
    const providers = Array.isArray(obj.providers)
      ? obj.providers.filter(
          (p): p is AiProviderStored =>
            Boolean(p && typeof p.id === 'string' && typeof p.baseUrl === 'string')
        )
      : [];
    const models = Array.isArray(obj.models)
      ? obj.models.filter(
          (m): m is AiModelConfig =>
            Boolean(m && typeof m.id === 'string' && typeof m.providerId === 'string')
        )
      : [];
    const slots = createDefaultSlots();
    if (obj.slots && typeof obj.slots === 'object') {
      for (const role of ALL_SLOTS) {
        const incoming = obj.slots[role];
        if (incoming && typeof incoming === 'object') {
          slots[role] = {
            ...slots[role],
            primaryModelId:
              typeof incoming.primaryModelId === 'string' ? incoming.primaryModelId : null,
            fallbackModelId:
              typeof incoming.fallbackModelId === 'string' ? incoming.fallbackModelId : null,
            ...(typeof incoming.temperature === 'number'
              ? { temperature: incoming.temperature }
              : {}),
            ...(typeof incoming.maxTokens === 'number'
              ? { maxTokens: incoming.maxTokens }
              : {}),
          };
        }
      }
    }
    return {
      version: 1,
      enabled: Boolean(obj.enabled),
      allowLocalUrls: Boolean(obj.allowLocalUrls),
      providers,
      models,
      slots,
      updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
    };
  }

  private async writeLocal(payload: AiConfigPayload): Promise<void> {
    await fs.mkdir(path.dirname(this.localPath), { recursive: true });
    const tmp = `${this.localPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(payload, null, 2), { mode: 0o600 });
    await fs.rename(tmp, this.localPath);
  }

  private async persist(): Promise<void> {
    this.config.updatedAt = Date.now();
    await this.writeLocal(this.config);
    if (this.oss.isConfigured) {
      try {
        await this.oss.putObject(
          this.ossKey,
          Buffer.from(JSON.stringify(this.config, null, 2), 'utf8'),
          'application/json'
        );
      } catch {
        // Keep local durable state; OSS sync is best-effort
      }
    }
  }

  private toPublicProvider(p: AiProviderStored): PublicAiProvider {
    return {
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      baseUrl: p.baseUrl,
      hasApiKey: Boolean(p.apiKeyEncrypted),
      apiKeyHint: p.apiKeyHint,
      customHeaders: p.customHeaders,
      timeoutMs: p.timeoutMs,
      enabled: p.enabled,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }

  getPublicConfig(): PublicAiConfig {
    return {
      version: 1,
      enabled: this.config.enabled,
      allowLocalUrls: this.config.allowLocalUrls,
      providers: this.config.providers.map((p) => this.toPublicProvider(p)),
      models: this.config.models.map((m) => ({ ...m, capabilities: [...m.capabilities] })),
      slots: structuredClone(this.config.slots),
      updatedAt: this.config.updatedAt,
    };
  }

  isEnabled(): boolean {
    return this.config.enabled;
  }

  getAllowLocalUrls(): boolean {
    return this.config.allowLocalUrls;
  }

  getSlotBinding(role: AiSlotRole): AiSlotBinding {
    return this.config.slots[role];
  }

  getModelById(id: string | null | undefined): AiModelConfig | null {
    if (!id) return null;
    return this.config.models.find((m) => m.id === id) ?? null;
  }

  resolveProviderById(id: string): AiProviderResolved | null {
    const stored = this.config.providers.find((p) => p.id === id);
    if (!stored) return null;
    return {
      id: stored.id,
      name: stored.name,
      protocol: stored.protocol,
      baseUrl: stored.baseUrl,
      apiKey: decryptApiKey(stored.apiKeyEncrypted, this.secretKey),
      customHeaders: stored.customHeaders,
      timeoutMs: stored.timeoutMs,
      enabled: stored.enabled,
    };
  }

  async updateGlobalSettings(patch: {
    enabled?: boolean;
    allowLocalUrls?: boolean;
    slots?: Partial<Record<AiSlotRole, Partial<AiSlotBinding>>>;
  }): Promise<PublicAiConfig> {
    if (typeof patch.enabled === 'boolean') {
      this.config.enabled = patch.enabled;
    }
    if (typeof patch.allowLocalUrls === 'boolean') {
      this.config.allowLocalUrls = patch.allowLocalUrls;
    }
    if (patch.slots && typeof patch.slots === 'object') {
      for (const role of ALL_SLOTS) {
        const incoming = patch.slots[role];
        if (!incoming) continue;
        const cur = this.config.slots[role];
        if (incoming.primaryModelId !== undefined) {
          if (incoming.primaryModelId !== null && !this.getModelById(incoming.primaryModelId)) {
            throw new Error(`Unknown model ID for ${role}.primaryModelId`);
          }
          cur.primaryModelId = incoming.primaryModelId;
        }
        if (incoming.fallbackModelId !== undefined) {
          if (incoming.fallbackModelId !== null && !this.getModelById(incoming.fallbackModelId)) {
            throw new Error(`Unknown model ID for ${role}.fallbackModelId`);
          }
          cur.fallbackModelId = incoming.fallbackModelId;
        }
        if (typeof incoming.temperature === 'number' && Number.isFinite(incoming.temperature)) {
          cur.temperature = Math.max(0, Math.min(2, incoming.temperature));
        }
        if (typeof incoming.maxTokens === 'number' && Number.isFinite(incoming.maxTokens)) {
          cur.maxTokens = Math.max(32, Math.min(8192, Math.round(incoming.maxTokens)));
        }
      }
    }
    await this.persist();
    return this.getPublicConfig();
  }

  async createProvider(input: CreateProviderInput): Promise<PublicAiProvider> {
    const name = (input.name || '').trim();
    if (!name) throw new Error('Provider name is required');
    if (!VALID_PROTOCOLS.has(input.protocol)) {
      throw new Error(`Unsupported protocol: ${input.protocol}`);
    }
    const urlCheck = validateProviderBaseUrl(input.baseUrl, this.config.allowLocalUrls);
    if (!urlCheck.ok) throw new Error(urlCheck.error);

    const apiKeyRaw = (input.apiKey || '').trim();
    const now = Date.now();
    const stored: AiProviderStored = {
      id: `prov_${crypto.randomBytes(6).toString('hex')}`,
      name: name.slice(0, 80),
      protocol: input.protocol,
      baseUrl: urlCheck.normalized,
      apiKeyEncrypted: apiKeyRaw ? encryptApiKey(apiKeyRaw, this.secretKey) : '',
      apiKeyHint: apiKeyRaw ? maskApiKey(apiKeyRaw) : '',
      customHeaders: sanitizeHeaders(input.customHeaders),
      timeoutMs: Math.max(3_000, Math.min(120_000, Math.round(input.timeoutMs ?? 25_000))),
      enabled: input.enabled !== false,
      createdAt: now,
      updatedAt: now,
    };

    this.config.providers.push(stored);
    await this.persist();
    return this.toPublicProvider(stored);
  }

  async updateProvider(id: string, input: UpdateProviderInput): Promise<PublicAiProvider> {
    const existing = this.config.providers.find((p) => p.id === id);
    if (!existing) throw new Error('Provider not found');

    if (input.name !== undefined) {
      const trimmed = input.name.trim();
      if (!trimmed) throw new Error('Provider name cannot be empty');
      existing.name = trimmed.slice(0, 80);
    }
    if (input.protocol !== undefined) {
      if (!VALID_PROTOCOLS.has(input.protocol)) {
        throw new Error(`Unsupported protocol: ${input.protocol}`);
      }
      existing.protocol = input.protocol;
    }
    if (input.baseUrl !== undefined) {
      const urlCheck = validateProviderBaseUrl(input.baseUrl, this.config.allowLocalUrls);
      if (!urlCheck.ok) throw new Error(urlCheck.error);
      existing.baseUrl = urlCheck.normalized;
    }
    if (input.apiKey !== undefined) {
      const trimmed = input.apiKey.trim();
      existing.apiKeyEncrypted = trimmed ? encryptApiKey(trimmed, this.secretKey) : '';
      existing.apiKeyHint = trimmed ? maskApiKey(trimmed) : '';
    }
    if (input.customHeaders !== undefined) {
      existing.customHeaders = sanitizeHeaders(input.customHeaders);
    }
    if (typeof input.timeoutMs === 'number' && Number.isFinite(input.timeoutMs)) {
      existing.timeoutMs = Math.max(3_000, Math.min(120_000, Math.round(input.timeoutMs)));
    }
    if (typeof input.enabled === 'boolean') {
      existing.enabled = input.enabled;
    }
    existing.updatedAt = Date.now();
    await this.persist();
    return this.toPublicProvider(existing);
  }

  async deleteProvider(id: string): Promise<boolean> {
    const idx = this.config.providers.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    this.config.providers.splice(idx, 1);

    // Cascade-remove models belonging to this provider & clear dangling slot references
    const removedModelIds = new Set(
      this.config.models.filter((m) => m.providerId === id).map((m) => m.id)
    );
    this.config.models = this.config.models.filter((m) => m.providerId !== id);
    for (const role of ALL_SLOTS) {
      if (this.config.slots[role].primaryModelId && removedModelIds.has(this.config.slots[role].primaryModelId!)) {
        this.config.slots[role].primaryModelId = null;
      }
      if (this.config.slots[role].fallbackModelId && removedModelIds.has(this.config.slots[role].fallbackModelId!)) {
        this.config.slots[role].fallbackModelId = null;
      }
    }
    await this.persist();
    return true;
  }

  async createModel(input: CreateModelInput): Promise<AiModelConfig> {
    const provider = this.config.providers.find((p) => p.id === input.providerId);
    if (!provider) throw new Error('Target provider not found');
    const modelId = (input.modelId || '').trim();
    if (!modelId) throw new Error('Model ID is required');

    const now = Date.now();
    const model: AiModelConfig = {
      id: `mdl_${crypto.randomBytes(6).toString('hex')}`,
      providerId: provider.id,
      modelId: modelId.slice(0, 160),
      label: (input.label || modelId).trim().slice(0, 100),
      capabilities: normalizeCapabilities(input.capabilities),
      contextWindow:
        typeof input.contextWindow === 'number' && input.contextWindow > 0
          ? Math.round(input.contextWindow)
          : undefined,
      maxOutputTokens:
        typeof input.maxOutputTokens === 'number' && input.maxOutputTokens > 0
          ? Math.round(input.maxOutputTokens)
          : undefined,
      dimensions:
        typeof input.dimensions === 'number' && input.dimensions > 0
          ? Math.round(input.dimensions)
          : undefined,
      supportsFim: Boolean(input.supportsFim),
      enabled: input.enabled !== false,
      createdAt: now,
      updatedAt: now,
    };

    this.config.models.push(model);

    // Convenience: auto-bind empty slots on first configured model matching capability
    if (model.enabled) {
      if (
        model.capabilities.includes('completion') &&
        !this.config.slots.inlineCompletion.primaryModelId
      ) {
        this.config.slots.inlineCompletion.primaryModelId = model.id;
      }
      if (
        (model.capabilities.includes('chat') || model.capabilities.includes('completion')) &&
        !this.config.slots.steeringRefine.primaryModelId
      ) {
        this.config.slots.steeringRefine.primaryModelId = model.id;
      }
      if (
        model.capabilities.includes('embedding') &&
        !this.config.slots.embedding.primaryModelId
      ) {
        this.config.slots.embedding.primaryModelId = model.id;
      }
      if (
        model.capabilities.includes('rerank') &&
        !this.config.slots.rerank.primaryModelId
      ) {
        this.config.slots.rerank.primaryModelId = model.id;
      }
    }

    await this.persist();
    return { ...model, capabilities: [...model.capabilities] };
  }

  async updateModel(id: string, input: UpdateModelInput): Promise<AiModelConfig> {
    const existing = this.config.models.find((m) => m.id === id);
    if (!existing) throw new Error('Model not found');

    if (input.providerId !== undefined) {
      if (!this.config.providers.some((p) => p.id === input.providerId)) {
        throw new Error('Target provider not found');
      }
      existing.providerId = input.providerId;
    }
    if (input.modelId !== undefined) {
      const trimmed = input.modelId.trim();
      if (!trimmed) throw new Error('Model ID cannot be empty');
      existing.modelId = trimmed.slice(0, 160);
    }
    if (input.label !== undefined) {
      existing.label = (input.label.trim() || existing.modelId).slice(0, 100);
    }
    if (input.capabilities !== undefined) {
      existing.capabilities = normalizeCapabilities(input.capabilities);
    }
    if (input.contextWindow !== undefined) {
      existing.contextWindow =
        input.contextWindow && input.contextWindow > 0
          ? Math.round(input.contextWindow)
          : undefined;
    }
    if (input.maxOutputTokens !== undefined) {
      existing.maxOutputTokens =
        input.maxOutputTokens && input.maxOutputTokens > 0
          ? Math.round(input.maxOutputTokens)
          : undefined;
    }
    if (input.dimensions !== undefined) {
      existing.dimensions =
        input.dimensions && input.dimensions > 0 ? Math.round(input.dimensions) : undefined;
    }
    if (typeof input.supportsFim === 'boolean') {
      existing.supportsFim = input.supportsFim;
    }
    if (typeof input.enabled === 'boolean') {
      existing.enabled = input.enabled;
    }
    existing.updatedAt = Date.now();
    await this.persist();
    return { ...existing, capabilities: [...existing.capabilities] };
  }

  async deleteModel(id: string): Promise<boolean> {
    const idx = this.config.models.findIndex((m) => m.id === id);
    if (idx === -1) return false;
    this.config.models.splice(idx, 1);
    for (const role of ALL_SLOTS) {
      if (this.config.slots[role].primaryModelId === id) {
        this.config.slots[role].primaryModelId = null;
      }
      if (this.config.slots[role].fallbackModelId === id) {
        this.config.slots[role].fallbackModelId = null;
      }
    }
    await this.persist();
    return true;
  }
}
