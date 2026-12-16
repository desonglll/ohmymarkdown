import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  Check,
  CircleNotch,
  CloudArrowDown,
  Cpu,
  Database,
  PencilSimple,
  PlugsConnected,
  Plus,
  Sparkle,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import { Button, Input, Switch } from '@/components/ui';
import {
  aiApi,
  type AiModelCapability,
  type AiModelConfig,
  type AiProtocol,
  type AiSlotRole,
  type PublicAiConfig,
  type PublicAiProvider,
  type WorkspaceRagStats,
} from '@/store/aiApi';

const PROTOCOL_OPTIONS: Array<{ value: AiProtocol; label: string }> = [
  { value: 'openai-compatible', label: 'OpenAI 兼容 (DeepSeek / Qwen / SiliconFlow / OpenAI / vLLM)' },
  { value: 'anthropic', label: 'Anthropic (Claude Messages API)' },
  { value: 'gemini', label: 'Google Gemini API' },
  { value: 'ollama', label: 'Ollama 本地 / 私有部署' },
];

const PROVIDER_PRESETS: Array<{
  label: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  suggestedModels: Array<{
    modelId: string;
    label: string;
    capabilities: AiModelCapability[];
  }>;
}> = [
  {
    label: 'DeepSeek',
    name: 'DeepSeek',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    suggestedModels: [
      { modelId: 'deepseek-chat', label: 'DeepSeek-V3 Chat', capabilities: ['completion', 'chat'] },
    ],
  },
  {
    label: 'OpenAI',
    name: 'OpenAI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    suggestedModels: [
      { modelId: 'gpt-4.1-mini', label: 'GPT-4.1 mini', capabilities: ['completion', 'chat'] },
      { modelId: 'text-embedding-3-small', label: 'Embedding 3 Small', capabilities: ['embedding'] },
    ],
  },
  {
    label: '硅基流动 SiliconFlow',
    name: 'SiliconFlow',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.siliconflow.cn/v1',
    suggestedModels: [
      { modelId: 'Qwen/Qwen2.5-7B-Instruct', label: 'Qwen2.5-7B', capabilities: ['completion', 'chat'] },
      { modelId: 'BAAI/bge-m3', label: 'BGE-M3 Embedding', capabilities: ['embedding'] },
      { modelId: 'BAAI/bge-reranker-v2-m3', label: 'BGE Reranker v2', capabilities: ['rerank'] },
    ],
  },
  {
    label: 'Anthropic',
    name: 'Anthropic',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    suggestedModels: [
      { modelId: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku', capabilities: ['completion', 'chat'] },
    ],
  },
  {
    label: 'Google Gemini',
    name: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    suggestedModels: [
      { modelId: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', capabilities: ['completion', 'chat'] },
      { modelId: 'text-embedding-004', label: 'Gemini Embedding 004', capabilities: ['embedding'] },
    ],
  },
  {
    label: 'Ollama 本地',
    name: 'Local Ollama',
    protocol: 'ollama',
    baseUrl: 'http://127.0.0.1:11434',
    suggestedModels: [
      { modelId: 'qwen2.5:7b', label: 'Qwen2.5 7B (Local)', capabilities: ['completion', 'chat'] },
      { modelId: 'nomic-embed-text', label: 'Nomic Embed', capabilities: ['embedding'] },
    ],
  },
];

const CAPABILITY_OPTIONS: Array<{ id: AiModelCapability; label: string }> = [
  { id: 'completion', label: '续写 Completion' },
  { id: 'chat', label: '对话 Chat' },
  { id: 'embedding', label: '向量 Embedding' },
  { id: 'rerank', label: '重排 Rerank' },
];

const SLOT_META: Array<{
  role: AiSlotRole;
  title: string;
  desc: string;
  filterCap: AiModelCapability;
}> = [
  {
    role: 'inlineCompletion',
    title: '内联续写模型 (Tab 幽灵补全)',
    desc: '推荐低延迟高速模型（如 DeepSeek-V3 / GPT-4.1-mini / Gemini Flash）',
    filterCap: 'completion',
  },
  {
    role: 'steeringRefine',
    title: '方向引导精修模型 (⌥↵ Steering)',
    desc: '留空时自动复用「内联续写模型」，也可单独指定更强的推理/写作模型',
    filterCap: 'chat',
  },
  {
    role: 'embedding',
    title: '知识库 Embedding 模型（可选）',
    desc: '调用外部 API 向量化仓库文档；未配置时自动以低内存 SQLite FTS5 BM25 运行',
    filterCap: 'embedding',
  },
  {
    role: 'rerank',
    title: '知识库 Rerank 重排模型（可选）',
    desc: '调用外部 Rerank API 对召回片段精排，零服务器 CPU 开销',
    filterCap: 'rerank',
  },
  {
    role: 'chatAssistant',
    title: '通用对话 / 扩展助手槽位（预留）',
    desc: '为后续划词润色、概念卡生成、仓库问答预留的统一能力槽位',
    filterCap: 'chat',
  },
];

function notifyConfigUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('ohmymarkdown:ai-config-updated'));
  }
}

export const AdminAiPanel: React.FC = () => {
  const [config, setConfig] = useState<PublicAiConfig | null>(null);
  const [ragStats, setRagStats] = useState<WorkspaceRagStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [reindexing, setReindexing] = useState(false);

  // Provider form state
  const [providerFormOpen, setProviderFormOpen] = useState(false);
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [pName, setPName] = useState('');
  const [pProtocol, setPProtocol] = useState<AiProtocol>('openai-compatible');
  const [pBaseUrl, setPBaseUrl] = useState('');
  const [pApiKey, setPApiKey] = useState('');
  const [pTimeoutMs, setPTimeoutMs] = useState('25000');
  const [savingProvider, setSavingProvider] = useState(false);

  // Connection test & remote model fetch states
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; latencyMs: number; modelCount?: number; error?: string }>
  >({});
  const [fetchingModelsFor, setFetchingModelsFor] = useState<string | null>(null);
  const [remoteModelsMap, setRemoteModelsMap] = useState<Record<string, string[]>>({});
  const [remoteFilter, setRemoteFilter] = useState('');

  // Model form state
  const [modelFormOpen, setModelFormOpen] = useState(false);
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [mProviderId, setMProviderId] = useState('');
  const [mModelId, setMModelId] = useState('');
  const [mLabel, setMLabel] = useState('');
  const [mCaps, setMCaps] = useState<AiModelCapability[]>(['completion', 'chat']);
  const [mMaxTokens, setMMaxTokens] = useState('');
  const [mDimensions, setMDimensions] = useState('');
  const [savingModel, setSavingModel] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await aiApi.getAdminConfig();
      setConfig(res.config);
      setRagStats(res.ragStats);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载 AI 配置失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const showFlash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3200);
  };

  const handleGlobalPatch = async (
    patch: Parameters<typeof aiApi.updateAdminConfig>[0],
    successMsg?: string
  ) => {
    setSavingGlobal(true);
    setError(null);
    try {
      const res = await aiApi.updateAdminConfig(patch);
      setConfig(res.config);
      notifyConfigUpdated();
      if (successMsg) showFlash(successMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新配置失败');
    } finally {
      setSavingGlobal(false);
    }
  };

  const openNewProvider = (preset?: (typeof PROVIDER_PRESETS)[number]) => {
    setEditingProviderId(null);
    setPName(preset?.name ?? '');
    setPProtocol(preset?.protocol ?? 'openai-compatible');
    setPBaseUrl(preset?.baseUrl ?? '');
    setPApiKey('');
    setPTimeoutMs('25000');
    setProviderFormOpen(true);
  };

  const openEditProvider = (prov: PublicAiProvider) => {
    setEditingProviderId(prov.id);
    setPName(prov.name);
    setPProtocol(prov.protocol);
    setPBaseUrl(prov.baseUrl);
    setPApiKey('');
    setPTimeoutMs(String(prov.timeoutMs));
    setProviderFormOpen(true);
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProvider(true);
    setError(null);
    try {
      const timeoutMs = Number.parseInt(pTimeoutMs, 10) || 25_000;
      if (editingProviderId) {
        const res = await aiApi.updateProvider(editingProviderId, {
          name: pName.trim(),
          protocol: pProtocol,
          baseUrl: pBaseUrl.trim(),
          ...(pApiKey.trim() ? { apiKey: pApiKey.trim() } : {}),
          timeoutMs,
        });
        setConfig(res.config);
        showFlash('已更新模型提供商配置');
      } else {
        const res = await aiApi.createProvider({
          name: pName.trim(),
          protocol: pProtocol,
          baseUrl: pBaseUrl.trim(),
          apiKey: pApiKey.trim(),
          timeoutMs,
        });
        setConfig(res.config);
        showFlash('已添加模型提供商');
      }
      setProviderFormOpen(false);
      notifyConfigUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存提供商失败');
    } finally {
      setSavingProvider(false);
    }
  };

  const handleDeleteProvider = async (id: string, name: string) => {
    if (!window.confirm(`确定删除提供商「${name}」及其关联的所有模型吗？`)) return;
    setError(null);
    try {
      const res = await aiApi.deleteProvider(id);
      setConfig(res.config);
      notifyConfigUpdated();
      showFlash('已删除提供商');
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleTestProvider = async (id: string) => {
    setTestingId(id);
    try {
      const res = await aiApi.testProvider(id);
      setTestResults((prev) => ({ ...prev, [id]: res }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          latencyMs: 0,
          error: err instanceof Error ? err.message : '连接失败',
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleFetchRemoteModels = async (id: string) => {
    setFetchingModelsFor(id);
    setError(null);
    try {
      const res = await aiApi.fetchProviderModels(id);
      setRemoteModelsMap((prev) => ({ ...prev, [id]: res.models }));
      setRemoteFilter('');
      if (res.models.length === 0) {
        showFlash('该接口返回了空模型列表，请手动添加模型 ID');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '拉取远程模型失败');
    } finally {
      setFetchingModelsFor(null);
    }
  };

  const openNewModel = (prefill?: {
    providerId?: string;
    modelId?: string;
    label?: string;
    capabilities?: AiModelCapability[];
  }) => {
    setEditingModelId(null);
    setMProviderId(prefill?.providerId ?? config?.providers[0]?.id ?? '');
    setMModelId(prefill?.modelId ?? '');
    setMLabel(prefill?.label ?? prefill?.modelId ?? '');
    const guessEmbed = /embed|bge-m3|e5-|text-embedding/i.test(prefill?.modelId ?? '');
    const guessRerank = /rerank/i.test(prefill?.modelId ?? '');
    setMCaps(
      prefill?.capabilities ??
        (guessRerank
          ? ['rerank']
          : guessEmbed
            ? ['embedding']
            : ['completion', 'chat'])
    );
    setMMaxTokens('');
    setMDimensions('');
    setModelFormOpen(true);
  };

  const openEditModel = (m: AiModelConfig) => {
    setEditingModelId(m.id);
    setMProviderId(m.providerId);
    setMModelId(m.modelId);
    setMLabel(m.label);
    setMCaps([...m.capabilities]);
    setMMaxTokens(m.maxOutputTokens ? String(m.maxOutputTokens) : '');
    setMDimensions(m.dimensions ? String(m.dimensions) : '');
    setModelFormOpen(true);
  };

  const toggleCap = (cap: AiModelCapability) => {
    setMCaps((prev) =>
      prev.includes(cap)
        ? prev.length > 1
          ? prev.filter((c) => c !== cap)
          : prev
        : [...prev, cap]
    );
  };

  const handleSaveModel = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingModel(true);
    setError(null);
    try {
      const maxOutputTokens = Number.parseInt(mMaxTokens, 10) || undefined;
      const dimensions = Number.parseInt(mDimensions, 10) || undefined;
      if (editingModelId) {
        const res = await aiApi.updateModel(editingModelId, {
          providerId: mProviderId,
          modelId: mModelId.trim(),
          label: mLabel.trim() || mModelId.trim(),
          capabilities: mCaps,
          maxOutputTokens,
          dimensions,
        });
        setConfig(res.config);
        showFlash('已更新模型');
      } else {
        const res = await aiApi.createModel({
          providerId: mProviderId,
          modelId: mModelId.trim(),
          label: mLabel.trim() || mModelId.trim(),
          capabilities: mCaps,
          maxOutputTokens,
          dimensions,
        });
        setConfig(res.config);
        showFlash('已添加模型');
      }
      setModelFormOpen(false);
      notifyConfigUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存模型失败');
    } finally {
      setSavingModel(false);
    }
  };

  const handleDeleteModel = async (id: string) => {
    setError(null);
    try {
      const res = await aiApi.deleteModel(id);
      setConfig(res.config);
      notifyConfigUpdated();
      showFlash('已删除模型');
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除模型失败');
    }
  };

  const handleReindex = async () => {
    setReindexing(true);
    setError(null);
    try {
      const res = await aiApi.adminReindexWorkspace();
      setRagStats(res.ragStats);
      showFlash('已触发工作区知识库重建（低内存增量索引）');
    } catch (err) {
      setError(err instanceof Error ? err.message : '重建索引失败');
    } finally {
      setReindexing(false);
    }
  };

  if (loading || !config) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-[13px] opacity-70">
        <CircleNotch size={16} className="animate-spin" />
        <span>正在加载 AI 模型配置…</span>
      </div>
    );
  }

  const providerNameById = new Map(config.providers.map((p) => [p.id, p.name]));

  return (
    <div className="space-y-4">
      {/* Status banners */}
      {error ? (
        <div
          className="px-3.5 py-2.5 rounded-xl border text-[12.5px] flex items-start gap-2"
          style={{
            borderColor: 'var(--danger-color)',
            backgroundColor: 'color-mix(in srgb, var(--danger-color) 8%, transparent)',
            color: 'var(--danger-color)',
          }}
        >
          <WarningCircle size={16} weight="duotone" className="shrink-0 mt-0.5" />
          <span className="flex-1">{error}</span>
        </div>
      ) : null}

      {notice ? (
        <div
          className="px-3.5 py-2 rounded-xl border text-[12.5px] flex items-center gap-2"
          style={{
            borderColor: 'var(--success-color)',
            backgroundColor: 'color-mix(in srgb, var(--success-color) 8%, transparent)',
            color: 'var(--success-color)',
          }}
        >
          <Check size={14} weight="bold" />
          <span>{notice}</span>
        </div>
      ) : null}

      {/* 1. Global AI Control & Low-RAM RAG Status */}
      <div
        className="p-4 rounded-xl border space-y-3"
        style={{
          backgroundColor: 'var(--side-bar-bg-color)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Sparkle size={18} weight="duotone" style={{ color: 'var(--accent-color)' }} />
            <div>
              <div className="text-[13.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                全局启用 AI 续写与知识库增强
              </div>
              <div className="text-[11.5px]" style={{ color: 'var(--muted-text-color)' }}>
                API Key 采用服务端 AES-256-GCM 静态加密存储，所有推理与 Embedding 均通过外部 API 完成（极低服务器内存开销）
              </div>
            </div>
          </div>
          <Switch
            checked={config.enabled}
            disabled={savingGlobal}
            onCheckedChange={(checked) =>
              void handleGlobalPatch(
                { enabled: checked },
                checked ? '已全局启用 AI 功能' : '已暂停全局 AI 功能'
              )
            }
          />
        </div>

        <div
          className="pt-3 border-t flex items-center justify-between gap-3 flex-wrap"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          <div>
            <div className="text-[12.5px] font-medium" style={{ color: 'var(--text-color)' }}>
              允许本地 / 内网 Base URL（Ollama / vLLM）
            </div>
            <div className="text-[11px]" style={{ color: 'var(--muted-text-color)' }}>
              默认关闭以防 SSRF；如需连接 localhost 或局域网自托管模型请开启
            </div>
          </div>
          <Switch
            checked={config.allowLocalUrls}
            disabled={savingGlobal}
            onCheckedChange={(checked) =>
              void handleGlobalPatch(
                { allowLocalUrls: checked },
                checked ? '已允许本地/私有部署地址' : '已限制仅公网 HTTPS 地址'
              )
            }
          />
        </div>

        {ragStats ? (
          <div
            className="pt-3 border-t flex items-center justify-between gap-3 flex-wrap text-[12px]"
            style={{ borderColor: 'var(--subtle-border-color)' }}
          >
            <div className="flex items-center gap-2 flex-wrap" style={{ color: 'var(--muted-text-color)' }}>
              <Database size={14} weight="duotone" style={{ color: 'var(--accent-color)' }} />
              <span>
                知识库索引（SQLite FTS5）：
                <strong style={{ color: 'var(--text-color)' }}>{ragStats.indexedDocs}</strong> 篇文档 ·{' '}
                <strong style={{ color: 'var(--text-color)' }}>{ragStats.totalChunks}</strong> 分块
                {ragStats.embeddingFingerprint ? (
                  <>
                    {' '}
                    · 已向量化{' '}
                    <strong style={{ color: 'var(--accent-color)' }}>
                      {ragStats.embeddedChunks}/{ragStats.totalChunks}
                    </strong>
                  </>
                ) : (
                  ' · 当前纯 BM25 零 API 成本模式'
                )}
                {ragStats.dbSizeBytes > 0
                  ? ` · 磁盘 ${(ragStats.dbSizeBytes / 1024).toFixed(1)} KB`
                  : ''}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={reindexing}
              onClick={() => void handleReindex()}
            >
              <ArrowsClockwise size={13} className={reindexing ? 'animate-spin' : ''} />
              <span>{reindexing ? '索引中…' : '重建索引'}</span>
            </Button>
          </div>
        ) : null}
      </div>

      {/* 2. Providers Registry */}
      <div
        className="p-4 rounded-xl border space-y-3"
        style={{
          backgroundColor: 'var(--bg-color)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <PlugsConnected size={16} weight="duotone" style={{ color: 'var(--accent-color)' }} />
            <h3 className="text-[13.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
              1. 模型提供商（Providers · 服务端请求）
            </h3>
          </div>
          <Button type="button" size="sm" variant="default" onClick={() => openNewProvider()}>
            <Plus size={13} weight="bold" />
            <span>添加提供商</span>
          </Button>
        </div>

        <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--muted-text-color)' }}>
          此处配置由后端服务器发起请求（适合火山引擎 / DeepSeek / 硅基流动等服务器可直连服务）。如需从本机浏览器直连 Google Gemini / Vertex AI / Claude / OpenAI 等海外官方 API，请按 <kbd className="px-1 py-0.5 rounded border text-[10px] font-mono">⌘,</kbd> 打开「偏好设置 → AI 写作」开启「浏览器直连模式」。
        </p>

        {/* Quick Presets */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px]" style={{ color: 'var(--muted-text-color)' }}>
            快速预设:
          </span>
          {PROVIDER_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => openNewProvider(preset)}
              className="px-2 py-0.5 rounded-full text-[11px] border hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
              style={{
                borderColor: 'var(--subtle-border-color)',
                color: 'var(--muted-text-color)',
              }}
            >
              + {preset.label}
            </button>
          ))}
        </div>

        {/* Provider Create/Edit Form */}
        {providerFormOpen ? (
          <form
            onSubmit={handleSaveProvider}
            className="p-3.5 rounded-xl border space-y-3"
            style={{
              backgroundColor: 'var(--side-bar-bg-color)',
              borderColor: 'var(--accent-color)',
            }}
          >
            <div className="text-[12.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
              {editingProviderId ? '编辑提供商' : '新增模型提供商'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11.5px] font-medium mb-1">显示名称</label>
                <Input
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="例如：DeepSeek / SiliconFlow"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-medium mb-1">协议类型</label>
                <select
                  value={pProtocol}
                  onChange={(e) => setPProtocol(e.target.value as AiProtocol)}
                  className="w-full h-9 px-2.5 rounded-lg border text-[12.5px]"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-color)',
                  }}
                >
                  {PROTOCOL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11.5px] font-medium mb-1">Base URL</label>
                <Input
                  required
                  value={pBaseUrl}
                  onChange={(e) => setPBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-medium mb-1">
                  API Key {editingProviderId ? '（留空则保持原密钥不变）' : '（Ollama 可留空）'}
                </label>
                <Input
                  type="password"
                  value={pApiKey}
                  onChange={(e) => setPApiKey(e.target.value)}
                  placeholder={editingProviderId ? '••••••••（留空不修改）' : 'sk-...'}
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-medium mb-1">超时时间 (ms)</label>
                <Input
                  type="number"
                  min={3000}
                  max={120000}
                  value={pTimeoutMs}
                  onChange={(e) => setPTimeoutMs(e.target.value)}
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setProviderFormOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" size="sm" variant="default" disabled={savingProvider}>
                {savingProvider ? '保存中…' : '保存提供商'}
              </Button>
            </div>
          </form>
        ) : null}

        {/* Provider List */}
        {config.providers.length === 0 ? (
          <div
            className="py-5 text-center text-[12.5px] rounded-lg border border-dashed"
            style={{ borderColor: 'var(--border-color)', color: 'var(--muted-text-color)' }}
          >
            尚未添加任何模型提供商。点击上方预设或「添加提供商」快速配置。
          </div>
        ) : (
          <div className="space-y-2">
            {config.providers.map((prov) => {
              const testRes = testResults[prov.id];
              const fetchedList = remoteModelsMap[prov.id];
              const filteredRemote = fetchedList
                ? fetchedList
                    .filter((m) =>
                      remoteFilter.trim()
                        ? m.toLowerCase().includes(remoteFilter.trim().toLowerCase())
                        : true
                    )
                    .slice(0, 30)
                : [];
              return (
                <div
                  key={prov.id}
                  className="p-3 rounded-lg border space-y-2"
                  style={{
                    borderColor: 'var(--subtle-border-color)',
                    backgroundColor: 'var(--side-bar-bg-color)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className="text-[13px] font-semibold"
                          style={{ color: 'var(--heading-color)' }}
                        >
                          {prov.name}
                        </span>
                        <span
                          className="px-1.5 py-0.5 rounded text-[10.5px] font-mono"
                          style={{
                            backgroundColor: 'var(--bg-color)',
                            border: '1px solid var(--subtle-border-color)',
                            color: 'var(--muted-text-color)',
                          }}
                        >
                          {prov.protocol}
                        </span>
                        {prov.hasApiKey ? (
                          <span
                            className="text-[11px] font-mono"
                            style={{ color: 'var(--muted-text-color)' }}
                          >
                            {prov.apiKeyHint}
                          </span>
                        ) : (
                          <span
                            className="text-[11px]"
                            style={{ color: 'var(--muted-text-color)' }}
                          >
                            无密钥
                          </span>
                        )}
                      </div>
                      <div
                        className="text-[11.5px] font-mono truncate"
                        style={{ color: 'var(--muted-text-color)' }}
                      >
                        {prov.baseUrl}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={testingId === prov.id}
                        onClick={() => void handleTestProvider(prov.id)}
                      >
                        {testingId === prov.id ? (
                          <CircleNotch size={12} className="animate-spin" />
                        ) : (
                          <Check size={12} />
                        )}
                        <span>测试连通</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={fetchingModelsFor === prov.id}
                        onClick={() => void handleFetchRemoteModels(prov.id)}
                      >
                        <CloudArrowDown size={13} />
                        <span>拉取模型</span>
                      </Button>
                      <button
                        type="button"
                        onClick={() => openEditProvider(prov)}
                        className="p-1.5 rounded-lg hover:bg-[var(--hover-bg)] cursor-pointer"
                        style={{ color: 'var(--muted-text-color)' }}
                        title="编辑"
                      >
                        <PencilSimple size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteProvider(prov.id, prov.name)}
                        className="p-1.5 rounded-lg hover:bg-[var(--hover-bg)] cursor-pointer"
                        style={{ color: 'var(--danger-color)' }}
                        title="删除"
                      >
                        <Trash size={14} />
                      </button>
                    </div>
                  </div>

                  {testRes ? (
                    <div
                      className="text-[11.5px] px-2.5 py-1 rounded-md"
                      style={{
                        backgroundColor: testRes.ok
                          ? 'color-mix(in srgb, var(--success-color) 10%, transparent)'
                          : 'color-mix(in srgb, var(--danger-color) 10%, transparent)',
                        color: testRes.ok ? 'var(--success-color)' : 'var(--danger-color)',
                      }}
                    >
                      {testRes.ok
                        ? `✓ 连通成功（${testRes.latencyMs}ms${
                            typeof testRes.modelCount === 'number'
                              ? ` · 发现 ${testRes.modelCount} 个远程模型`
                              : ''
                          }）`
                        : `✗ 连接失败（${testRes.latencyMs}ms）：${testRes.error}`}
                    </div>
                  ) : null}

                  {fetchedList && fetchedList.length > 0 ? (
                    <div
                      className="p-2.5 rounded-lg border space-y-2"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--subtle-border-color)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Input
                          value={remoteFilter}
                          onChange={(e) => setRemoteFilter(e.target.value)}
                          placeholder={`筛选远程模型（共 ${fetchedList.length} 个），点击快速导入…`}
                          className="h-7 text-[12px]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setRemoteModelsMap((prev) => {
                              const next = { ...prev };
                              delete next[prov.id];
                              return next;
                            })
                          }
                          className="text-[11px] px-2 py-1 rounded hover:bg-[var(--hover-bg)] cursor-pointer shrink-0"
                          style={{ color: 'var(--muted-text-color)' }}
                        >
                          收起
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap max-h-[120px] overflow-y-auto">
                        {filteredRemote.map((mid) => (
                          <button
                            key={mid}
                            type="button"
                            onClick={() =>
                              openNewModel({
                                providerId: prov.id,
                                modelId: mid,
                                label: mid,
                              })
                            }
                            className="px-2 py-0.5 rounded text-[11px] font-mono border hover:border-[var(--accent-color)] hover:text-[var(--accent-color)] cursor-pointer transition-colors"
                            style={{
                              borderColor: 'var(--subtle-border-color)',
                              color: 'var(--text-color)',
                            }}
                          >
                            + {mid}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Models Catalog */}
      <div
        className="p-4 rounded-xl border space-y-3"
        style={{
          backgroundColor: 'var(--bg-color)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Cpu size={16} weight="duotone" style={{ color: 'var(--accent-color)' }} />
            <h3 className="text-[13.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
              2. 模型目录（续写 / 对话 / Embedding / Rerank）
            </h3>
          </div>
          <Button
            type="button"
            size="sm"
            variant="default"
            disabled={config.providers.length === 0}
            onClick={() => openNewModel()}
          >
            <Plus size={13} weight="bold" />
            <span>添加模型</span>
          </Button>
        </div>

        {modelFormOpen ? (
          <form
            onSubmit={handleSaveModel}
            className="p-3.5 rounded-xl border space-y-3"
            style={{
              backgroundColor: 'var(--side-bar-bg-color)',
              borderColor: 'var(--accent-color)',
            }}
          >
            <div className="text-[12.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
              {editingModelId ? '编辑模型' : '注册新模型'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11.5px] font-medium mb-1">所属提供商</label>
                <select
                  required
                  value={mProviderId}
                  onChange={(e) => setMProviderId(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border text-[12.5px]"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-color)',
                  }}
                >
                  {config.providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.protocol})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] font-medium mb-1">模型 ID（API 传参名）</label>
                <Input
                  required
                  value={mModelId}
                  onChange={(e) => setMModelId(e.target.value)}
                  placeholder="例如：deepseek-chat / BAAI/bge-m3"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-medium mb-1">显示名称</label>
                <Input
                  value={mLabel}
                  onChange={(e) => setMLabel(e.target.value)}
                  placeholder="例如：DeepSeek V3"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11.5px] font-medium mb-1">最大输出 Token</label>
                  <Input
                    type="number"
                    value={mMaxTokens}
                    onChange={(e) => setMMaxTokens(e.target.value)}
                    placeholder="默认 400"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] font-medium mb-1">向量维度（可选）</label>
                  <Input
                    type="number"
                    value={mDimensions}
                    onChange={(e) => setMDimensions(e.target.value)}
                    placeholder="如 1024 / 1536"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-[11.5px] font-medium mb-1.5">模型能力标签</label>
              <div className="flex items-center gap-1.5 flex-wrap">
                {CAPABILITY_OPTIONS.map((cap) => {
                  const active = mCaps.includes(cap.id);
                  return (
                    <button
                      key={cap.id}
                      type="button"
                      onClick={() => toggleCap(cap.id)}
                      className="px-2.5 py-1 rounded-lg border text-[11.5px] font-medium cursor-pointer transition-colors"
                      style={{
                        borderColor: active ? 'var(--accent-color)' : 'var(--border-color)',
                        backgroundColor: active
                          ? 'color-mix(in srgb, var(--accent-color) 12%, transparent)'
                          : 'var(--bg-color)',
                        color: active ? 'var(--accent-color)' : 'var(--muted-text-color)',
                      }}
                    >
                      {cap.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setModelFormOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" size="sm" variant="default" disabled={savingModel}>
                {savingModel ? '保存中…' : '保存模型'}
              </Button>
            </div>
          </form>
        ) : null}

        {config.models.length === 0 ? (
          <div
            className="py-4 text-center text-[12.5px] rounded-lg border border-dashed"
            style={{ borderColor: 'var(--border-color)', color: 'var(--muted-text-color)' }}
          >
            请先添加提供商，再注册至少一个「续写」模型（可点击提供商卡片上的「拉取模型」快速导入）。
          </div>
        ) : (
          <div className="space-y-1.5">
            {config.models.map((m) => (
              <div
                key={m.id}
                className="px-3 py-2 rounded-lg border flex items-center justify-between gap-2 flex-wrap"
                style={{
                  borderColor: 'var(--subtle-border-color)',
                  backgroundColor: 'var(--side-bar-bg-color)',
                }}
              >
                <div className="min-w-0 flex items-center gap-2 flex-wrap">
                  <span
                    className="text-[12.5px] font-semibold"
                    style={{ color: 'var(--heading-color)' }}
                  >
                    {m.label}
                  </span>
                  <span
                    className="text-[11px] font-mono"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    {m.modelId}
                  </span>
                  <span
                    className="text-[10.5px] px-1.5 py-0.5 rounded"
                    style={{
                      backgroundColor: 'var(--bg-color)',
                      color: 'var(--muted-text-color)',
                    }}
                  >
                    {providerNameById.get(m.providerId) ?? 'Unknown'}
                  </span>
                  {m.capabilities.map((c) => (
                    <span
                      key={c}
                      className="text-[10.5px] px-1.5 py-0.5 rounded font-medium"
                      style={{
                        backgroundColor:
                          'color-mix(in srgb, var(--accent-color) 11%, transparent)',
                        color: 'var(--accent-color)',
                      }}
                    >
                      {c}
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModel(m)}
                    className="p-1.5 rounded-lg hover:bg-[var(--hover-bg)] cursor-pointer"
                    style={{ color: 'var(--muted-text-color)' }}
                    title="编辑模型"
                  >
                    <PencilSimple size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteModel(m.id)}
                    className="p-1.5 rounded-lg hover:bg-[var(--hover-bg)] cursor-pointer"
                    style={{ color: 'var(--danger-color)' }}
                    title="删除模型"
                  >
                    <Trash size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4. Capability Slot Routing (Primary + Fallback) */}
      <div
        className="p-4 rounded-xl border space-y-3"
        style={{
          backgroundColor: 'var(--bg-color)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div>
          <h3 className="text-[13.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
            3. 能力槽位路由（Slot Routing + 自动容灾 Fallback）
          </h3>
          <p className="text-[11.5px] mt-0.5" style={{ color: 'var(--muted-text-color)' }}>
            按场景解耦绑定主模型与备用模型；主模型超时或失败时自动无缝切换至备用模型
          </p>
        </div>

        <div className="space-y-2.5">
          {SLOT_META.map((slot) => {
            const binding = config.slots[slot.role];
            const compatibleModels = config.models.filter(
              (m) =>
                m.enabled &&
                (m.capabilities.includes(slot.filterCap) ||
                  (slot.role === 'steeringRefine' && m.capabilities.includes('completion')))
            );
            return (
              <div
                key={slot.role}
                className="p-3 rounded-lg border space-y-2"
                style={{
                  borderColor: 'var(--subtle-border-color)',
                  backgroundColor: 'var(--side-bar-bg-color)',
                }}
              >
                <div>
                  <div
                    className="text-[12.5px] font-semibold"
                    style={{ color: 'var(--heading-color)' }}
                  >
                    {slot.title}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--muted-text-color)' }}>
                    {slot.desc}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10.5px] mb-1 opacity-75">主模型 (Primary)</label>
                    <select
                      value={binding.primaryModelId ?? ''}
                      onChange={(e) =>
                        void handleGlobalPatch(
                          {
                            slots: {
                              [slot.role]: {
                                primaryModelId: e.target.value || null,
                              },
                            },
                          },
                          '已更新槽位主模型'
                        )
                      }
                      className="w-full h-8 px-2 rounded-lg border text-[12px]"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--border-color)',
                        color: 'var(--text-color)',
                      }}
                    >
                      <option value="">— 未绑定 —</option>
                      {compatibleModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label} ({providerNameById.get(m.providerId) ?? ''})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10.5px] mb-1 opacity-75">备用模型 (Fallback)</label>
                    <select
                      value={binding.fallbackModelId ?? ''}
                      onChange={(e) =>
                        void handleGlobalPatch(
                          {
                            slots: {
                              [slot.role]: {
                                fallbackModelId: e.target.value || null,
                              },
                            },
                          },
                          '已更新槽位备用模型'
                        )
                      }
                      className="w-full h-8 px-2 rounded-lg border text-[12px]"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--border-color)',
                        color: 'var(--text-color)',
                      }}
                    >
                      <option value="">— 无备用 —</option>
                      {compatibleModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label} ({providerNameById.get(m.providerId) ?? ''})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
