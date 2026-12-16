import type { OssClient } from '../ossClient.ts';
import type { DurableStorageEngine } from '../storage.ts';
import {
  AiConfigStore,
  type CreateModelInput,
  type CreateProviderInput,
  type UpdateModelInput,
  type UpdateProviderInput,
} from './configStore.ts';
import {
  runInlineCompletionStream,
  type InlineCompletionStreamEvent,
} from './pipelines/inlineComplete.ts';
import { fetchRemoteModels, testProviderConnection } from './providerRegistry.ts';
import { WorkspaceRagEngine } from './rag/retriever.ts';
import { AiRouter } from './router.ts';
import type {
  AiSlotBinding,
  AiSlotRole,
  AiUserStatus,
  InlineCompletionRequest,
  PublicAiConfig,
  WorkspaceRagStats,
} from './types.ts';

export * from './types.ts';

export interface AiServiceOptions {
  oss: OssClient;
  storage: DurableStorageEngine;
  dataDir: string;
  ossPrefix: string;
  masterSecret: string;
  disableRateLimit?: boolean;
}

/**
 * Facade aggregating Admin AI Configuration, Protocol Drivers, Capability Routing,
 * Hybrid Workspace RAG, and Multi-Candidate Inline Completion.
 */
export class AiService {
  readonly configStore: AiConfigStore;
  readonly router: AiRouter;
  readonly rag: WorkspaceRagEngine;

  constructor(options: AiServiceOptions) {
    this.configStore = new AiConfigStore({
      oss: options.oss,
      dataDir: options.dataDir,
      ossPrefix: options.ossPrefix,
      masterSecret: options.masterSecret,
    });
    this.router = new AiRouter(this.configStore, {
      disableRateLimit: options.disableRateLimit,
    });
    this.rag = new WorkspaceRagEngine({
      storage: options.storage,
      router: this.router,
      dataDir: options.dataDir,
    });
  }

  async init(): Promise<void> {
    await this.configStore.init();
  }

  shutdown(): void {
    this.rag.shutdown();
  }

  markWorkspaceDirty(workspaceId: string): void {
    this.rag.markWorkspaceDirty(workspaceId);
  }

  getPublicConfig(): PublicAiConfig {
    return this.configStore.getPublicConfig();
  }

  getUserStatus(): AiUserStatus {
    return this.router.getUserStatus();
  }

  getWorkspaceRagStats(workspaceId: string): WorkspaceRagStats {
    return this.rag.getStats(workspaceId);
  }

  async reindexWorkspace(workspaceId: string): Promise<WorkspaceRagStats> {
    return this.rag.triggerFullReindex(workspaceId);
  }

  async updateGlobalSettings(patch: {
    enabled?: boolean;
    allowLocalUrls?: boolean;
    slots?: Partial<Record<AiSlotRole, Partial<AiSlotBinding>>>;
  }): Promise<PublicAiConfig> {
    return this.configStore.updateGlobalSettings(patch);
  }

  async createProvider(input: CreateProviderInput) {
    return this.configStore.createProvider(input);
  }

  async updateProvider(id: string, input: UpdateProviderInput) {
    return this.configStore.updateProvider(id, input);
  }

  async deleteProvider(id: string) {
    return this.configStore.deleteProvider(id);
  }

  async testProvider(id: string) {
    const resolved = this.configStore.resolveProviderById(id);
    if (!resolved) throw new Error('Provider not found');
    return testProviderConnection(resolved);
  }

  async fetchProviderModels(id: string) {
    const resolved = this.configStore.resolveProviderById(id);
    if (!resolved) throw new Error('Provider not found');
    return fetchRemoteModels(resolved);
  }

  async createModel(input: CreateModelInput) {
    return this.configStore.createModel(input);
  }

  async updateModel(id: string, input: UpdateModelInput) {
    return this.configStore.updateModel(id, input);
  }

  async deleteModel(id: string) {
    return this.configStore.deleteModel(id);
  }

  checkUserRateLimit(userId: string) {
    return this.router.checkRateLimit(userId);
  }

  streamInlineCompletion(
    workspaceId: string,
    request: InlineCompletionRequest,
    signal?: AbortSignal
  ): AsyncGenerator<InlineCompletionStreamEvent> {
    return runInlineCompletionStream({
      workspaceId,
      request,
      router: this.router,
      rag: this.rag,
      signal,
    });
  }
}
