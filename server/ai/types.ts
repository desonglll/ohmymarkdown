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

export interface AiProviderStored {
  id: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  /** AES-256-GCM encrypted payload (or empty string if provider requires no key, e.g. local Ollama) */
  apiKeyEncrypted: string;
  /** Non-sensitive masked preview such as "sk-••••9a2f" */
  apiKeyHint: string;
  customHeaders?: Record<string, string>;
  timeoutMs: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AiProviderResolved {
  id: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  apiKey: string;
  customHeaders?: Record<string, string>;
  timeoutMs: number;
  enabled: boolean;
}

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
  /** Provider-side model identifier, e.g. "deepseek-chat", "gpt-4.1-mini", "BAAI/bge-m3" */
  modelId: string;
  label: string;
  capabilities: AiModelCapability[];
  contextWindow?: number;
  maxOutputTokens?: number;
  /** Vector dimensionality for embedding models (optional, auto-detected on first embed) */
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

export interface AiConfigPayload {
  version: 1;
  enabled: boolean;
  /** Explicit admin opt-in to allow localhost / RFC1918 provider base URLs (e.g. local Ollama / vLLM) */
  allowLocalUrls: boolean;
  providers: AiProviderStored[];
  models: AiModelConfig[];
  slots: AiSlotMap;
  updatedAt: number;
}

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

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatGenerateOptions {
  temperature?: number;
  maxTokens?: number;
  stop?: string[];
}

export interface InlineCompletionCandidate {
  id: string;
  /** Concise Chinese/English direction label, e.g. "顺延阐述" / "举例说明" / "总结过渡" */
  label: string;
  /** Ready-to-insert continuation text at exact cursor position */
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
  /** Number of candidate continuations to return (1..3) */
  candidateCount?: number;
  /** User direction prompt from Option+Enter Steering */
  instruction?: string;
  /** Previous active candidate text when refining via Option+Enter */
  previousCandidate?: string;
  /** Earlier steering instructions in the current cursor session */
  instructionHistory?: string[];
  /** Whether to enrich with workspace knowledge base RAG */
  useKnowledgeBase?: boolean;
  /** Stream SSE events vs single JSON response */
  stream?: boolean;
}

export interface InlineCompletionResult {
  candidates: InlineCompletionCandidate[];
  sources: RagSourceRef[];
  modelLabel: string;
  latencyMs: number;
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
