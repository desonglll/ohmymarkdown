import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CircleNotch,
  Copy,
  Eye,
  EyeSlash,
  Key,
  Plus,
  TerminalWindow,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import { authApi } from '@/store/authApi';
import type { ApiTokenInfo, ApiTokenScope } from '@/types';

const ALL_SCOPES: Array<{ id: ApiTokenScope; label: string; desc: string }> = [
  { id: 'read', label: 'read', desc: 'Read & search documents, folders, tags' },
  { id: 'write', label: 'write', desc: 'Create, edit, tag & organize notes' },
  { id: 'export', label: 'export', desc: 'Trigger & download ZIP exports' },
];

export const McpTokensPanel: React.FC = () => {
  const [tokens, setTokens] = useState<ApiTokenInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ApiTokenScope[]>(['read', 'write', 'export']);
  const [creating, setCreating] = useState(false);
  const [activeSecret, setActiveSecret] = useState<string | null>(null);
  const [newlyCreatedId, setNewlyCreatedId] = useState<string | null>(null);
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, string>>({});
  const [visibleIds, setVisibleIds] = useState<Record<string, boolean>>({});
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://md.sd-machine.online';
  const mcpUrl = `${origin}/mcp`;

  const loadTokens = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await authApi.listApiTokens();
      setTokens(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load API tokens');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  const toggleScope = (scope: ApiTokenScope) => {
    setScopes((prev) => {
      if (prev.includes(scope)) {
        const next = prev.filter((s) => s !== scope);
        return next.length > 0 ? next : prev;
      }
      return [...prev, scope];
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Please enter a token name (e.g. Cursor, Claude Desktop, OpenClaw)');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const { token, secret } = await authApi.createApiToken({
        name: trimmed,
        scopes,
      });
      setTokens((prev) => [token, ...prev]);
      setRevealedSecrets((prev) => ({ ...prev, [token.id]: secret }));
      setVisibleIds((prev) => ({ ...prev, [token.id]: true }));
      setNewlyCreatedId(token.id);
      setActiveSecret(secret);
      setName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create token');
    } finally {
      setCreating(false);
    }
  };

  const fetchTokenSecret = async (id: string): Promise<string | null> => {
    const cached = revealedSecrets[id];
    if (cached) return cached;
    setRevealingId(id);
    setError(null);
    try {
      const { secret } = await authApi.revealApiToken(id);
      setRevealedSecrets((prev) => ({ ...prev, [id]: secret }));
      return secret;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reveal API token');
      return null;
    } finally {
      setRevealingId((prev) => (prev === id ? null : prev));
    }
  };

  const handleToggleReveal = async (tok: ApiTokenInfo) => {
    if (visibleIds[tok.id]) {
      setVisibleIds((prev) => ({ ...prev, [tok.id]: false }));
      return;
    }
    const secret = await fetchTokenSecret(tok.id);
    if (!secret) return;
    setVisibleIds((prev) => ({ ...prev, [tok.id]: true }));
    setActiveSecret(secret);
  };

  const handleCopyToken = async (tok: ApiTokenInfo) => {
    const secret = await fetchTokenSecret(tok.id);
    if (!secret) return;
    setActiveSecret(secret);
    await copyText(`tok-${tok.id}`, secret);
  };

  const handleRevoke = async (id: string) => {
    setError(null);
    try {
      await authApi.revokeApiToken(id);
      setTokens((prev) => prev.filter((t) => t.id !== id));
      setRevealedSecrets((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setVisibleIds((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (newlyCreatedId === id) {
        setNewlyCreatedId(null);
      }
      if (activeSecret && revealedSecrets[id] === activeSecret) {
        setActiveSecret(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke token');
    }
  };

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const newlyCreatedSecret = newlyCreatedId ? revealedSecrets[newlyCreatedId] ?? null : null;

  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        typomark: {
          type: 'http',
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${activeSecret || '<YOUR_TYPOMARK_TOKEN>'}`,
          },
        },
      },
    },
    null,
    2
  );

  return (
    <div className="space-y-4">
      {error ? (
        <div
          className="p-3 rounded-xl border text-[12.5px] flex items-center gap-2"
          style={{
            backgroundColor: 'var(--ui-danger-soft)',
            borderColor: 'var(--ui-danger)',
            color: 'var(--ui-ink)',
          }}
        >
          <WarningCircle
            className="w-4 h-4 shrink-0"
            weight="duotone"
            style={{ color: 'var(--ui-danger)' }}
          />
          <span>{error}</span>
        </div>
      ) : null}

      {/* Standard MCP Endpoint & OAuth 2.1 Discovery Info */}
      <div
        className="p-4 rounded-2xl border space-y-2.5"
        style={{
          backgroundColor: 'var(--ui-surface-rail)',
          borderColor: 'var(--ui-border)',
        }}
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <TerminalWindow className="w-4 h-4" weight="duotone" style={{ color: 'var(--ui-ink)' }} />
            <span
              className="text-[13.5px] font-semibold tracking-[-0.01em]"
              style={{ color: 'var(--ui-ink)' }}
            >
              Standard MCP Server (Streamable HTTP + OAuth 2.1 PKCE)
            </span>
          </div>
          <span
            className="text-[10.5px] font-mono px-2.5 py-0.5 rounded-full"
            style={{
              backgroundColor: 'var(--ui-chip-bg)',
              color: 'var(--ui-chip-fg)',
            }}
          >
            MCP 2025-03-26 / 2025-06-18
          </span>
        </div>

        <p className="text-[12px]" style={{ color: 'var(--ui-ink-muted)' }}>
          Connect Cursor, Claude Code, Windsurf, ChatGPT, or custom AI agents directly to your isolated cloud OSS workspace using Bearer Token or standard MCP OAuth 2.1 auto-discovery.
        </p>

        <div className="flex items-center gap-2">
          <code
            className="flex-1 min-w-0 px-3 py-1.5 rounded-[10px] border text-[12px] font-mono truncate"
            style={{
              backgroundColor: 'var(--ui-surface-elevated)',
              borderColor: 'var(--ui-border)',
              color: 'var(--ui-ink)',
            }}
          >
            {mcpUrl}
          </code>
          <button
            type="button"
            onClick={() => void copyText('endpoint', mcpUrl)}
            className="om-secondary-pill h-[32px] px-3 text-[12px] shrink-0"
          >
            {copiedId === 'endpoint' ? (
              <Check className="w-3.5 h-3.5" weight="bold" style={{ color: 'var(--ui-success)' }} />
            ) : (
              <Copy className="w-3.5 h-3.5" weight="regular" />
            )}
            <span>{copiedId === 'endpoint' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <div className="text-[11px] font-mono opacity-80" style={{ color: 'var(--ui-ink-muted)' }}>
          OAuth Discovery: {origin}/.well-known/oauth-protected-resource
        </div>
      </div>

      {/* Newly Created Token Banner (Encrypted & Always Viewable Later) */}
      {newlyCreatedSecret ? (
        <div
          className="p-4 rounded-2xl border space-y-2.5"
          style={{
            backgroundColor: 'var(--ui-success-soft)',
            borderColor: 'color-mix(in srgb, var(--ui-success) 38%, transparent)',
          }}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="text-[12.5px] font-semibold" style={{ color: 'var(--ui-ink)' }}>
              New MCP / API Bearer Token Created
            </div>
            <span
              className="text-[11px] px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: 'var(--ui-surface-elevated)',
                color: 'var(--ui-ink-muted)',
              }}
            >
              已 AES-256 加密保存 · 随时可在下方再次查看或复制
            </span>
          </div>
          <div className="flex items-center gap-2">
            <code
              className="flex-1 min-w-0 px-3 py-1.5 rounded-[10px] border text-[12px] font-mono break-all select-all"
              style={{
                backgroundColor: 'var(--ui-surface-elevated)',
                borderColor: 'var(--ui-border)',
                color: 'var(--ui-ink)',
              }}
            >
              {newlyCreatedSecret}
            </code>
            <button
              type="button"
              onClick={() => void copyText('secret', newlyCreatedSecret)}
              className="om-cta-pill h-[32px] px-3.5 text-[12px] shrink-0"
            >
              {copiedId === 'secret' ? <Check className="w-3.5 h-3.5" weight="bold" /> : <Copy className="w-3.5 h-3.5" weight="regular" />}
              <span>{copiedId === 'secret' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* Create New Token Form */}
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="p-4 rounded-2xl border space-y-3"
        style={{
          backgroundColor: 'var(--ui-surface-rail)',
          borderColor: 'var(--ui-border)',
        }}
      >
        <div className="text-[13px] font-semibold" style={{ color: 'var(--ui-ink)' }}>
          Generate Personal MCP / API Token
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Token name (e.g. Cursor MCP, Claude Code)"
            className="flex-1 px-3 py-2 rounded-[10px] border text-[13px] outline-none transition-colors focus:border-[var(--ui-ink)]"
            style={{
              backgroundColor: 'var(--ui-surface-elevated)',
              borderColor: 'var(--ui-border)',
              color: 'var(--ui-ink)',
            }}
          />
          <button
            type="submit"
            disabled={creating}
            className="om-cta-pill h-[38px] px-4 text-[13px] shrink-0"
          >
            {creating ? <CircleNotch className="w-4 h-4 animate-spin" weight="bold" /> : <Plus className="w-4 h-4" weight="bold" />}
            <span>Generate Token</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {ALL_SCOPES.map((s) => {
            const active = scopes.includes(s.id);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => toggleScope(s.id)}
                title={s.desc}
                className="px-3 py-1 rounded-full border text-[11.5px] font-medium cursor-pointer transition-colors"
                style={{
                  backgroundColor: active ? 'var(--ui-cta-bg)' : 'var(--ui-surface-elevated)',
                  borderColor: active ? 'var(--ui-cta-bg)' : 'var(--ui-border)',
                  color: active ? 'var(--ui-cta-fg)' : 'var(--ui-ink-muted)',
                }}
              >
                {active ? '✓ ' : ''}
                {s.label} — {s.desc}
              </button>
            );
          })}
        </div>
      </form>

      {/* Active Tokens List (Supports Repeated View & Copy) */}
      <div
        className="p-4 rounded-2xl border space-y-2.5"
        style={{
          backgroundColor: 'var(--ui-surface-rail)',
          borderColor: 'var(--ui-border)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold" style={{ color: 'var(--ui-ink)' }}>
            Active Tokens ({tokens.length})
          </span>
          <span className="text-[11px]" style={{ color: 'var(--ui-ink-muted)' }}>
            支持随时查看与复制（点击眼睛可填入下方配置）
          </span>
        </div>

        {loading && tokens.length === 0 ? (
          <div className="py-4 text-center text-[12px]" style={{ color: 'var(--ui-ink-muted)' }}>
            Loading tokens…
          </div>
        ) : tokens.length === 0 ? (
          <div className="py-4 text-center text-[12px]" style={{ color: 'var(--ui-ink-muted)' }}>
            No API or MCP tokens created yet.
          </div>
        ) : (
          <div className="space-y-2">
            {tokens.map((tok) => {
              const canReveal = tok.canReveal !== false;
              const isVisible = Boolean(visibleIds[tok.id] && revealedSecrets[tok.id]);
              const isRevealing = revealingId === tok.id;
              const copied = copiedId === `tok-${tok.id}`;

              return (
                <div
                  key={tok.id}
                  className="p-3 rounded-xl border space-y-2"
                  style={{
                    backgroundColor: 'var(--ui-surface-elevated)',
                    borderColor: 'var(--ui-border)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Key className="w-3.5 h-3.5 shrink-0" weight="duotone" style={{ color: 'var(--ui-ink)' }} />
                        <span className="text-[13px] font-semibold" style={{ color: 'var(--ui-ink)' }}>
                          {tok.name}
                        </span>
                        <code className="text-[11px] font-mono opacity-75" style={{ color: 'var(--ui-ink-muted)' }}>
                          {tok.prefix}••••
                        </code>
                        {tok.kind === 'oauth' ? (
                          <span
                            className="text-[10px] px-2 py-0.5 rounded-full font-medium"
                            style={{
                              backgroundColor: 'var(--ui-chip-bg)',
                              color: 'var(--ui-chip-fg)',
                            }}
                          >
                            OAuth 2.1
                          </span>
                        ) : null}
                        {!canReveal ? (
                          <span
                            className="text-[10px] px-2 py-0.5 rounded-full"
                            style={{
                              backgroundColor: 'var(--ui-chip-bg)',
                              color: 'var(--ui-ink-muted)',
                            }}
                            title="旧版仅存储单向哈希，如需随时查看请重新生成令牌"
                          >
                            旧版（仅哈希）
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 flex-wrap text-[11px]" style={{ color: 'var(--ui-ink-muted)' }}>
                        {tok.scopes.map((sc) => (
                          <span
                            key={sc}
                            className="px-1.5 py-0 rounded-full font-mono text-[10px]"
                            style={{
                              backgroundColor: 'var(--ui-chip-bg)',
                              color: 'var(--ui-chip-fg)',
                            }}
                          >
                            {sc}
                          </span>
                        ))}
                        <span>
                          · Created {new Date(tok.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {canReveal ? (
                        <>
                          <button
                            type="button"
                            disabled={isRevealing}
                            onClick={() => void handleToggleReveal(tok)}
                            className="om-secondary-pill h-[28px] px-2.5 text-[11.5px]"
                            title={isVisible ? '隐藏明文令牌' : '查看明文令牌并填入下方 MCP 配置'}
                          >
                            {isRevealing ? (
                              <CircleNotch className="w-3.5 h-3.5 animate-spin" weight="bold" />
                            ) : isVisible ? (
                              <EyeSlash className="w-3.5 h-3.5" weight="regular" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" weight="regular" />
                            )}
                            <span>{isVisible ? '隐藏' : '查看'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={isRevealing}
                            onClick={() => void handleCopyToken(tok)}
                            className="om-secondary-pill h-[28px] px-2.5 text-[11.5px]"
                            title="复制完整 Bearer Token"
                          >
                            {copied ? (
                              <Check className="w-3.5 h-3.5" weight="bold" style={{ color: 'var(--ui-success)' }} />
                            ) : (
                              <Copy className="w-3.5 h-3.5" weight="regular" />
                            )}
                            <span>{copied ? '已复制' : '复制'}</span>
                          </button>
                        </>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => void handleRevoke(tok.id)}
                        className="h-[28px] px-2.5 rounded-full border text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors hover:bg-[var(--ui-danger-soft)]"
                        style={{
                          borderColor: 'color-mix(in srgb, var(--ui-danger) 40%, transparent)',
                          color: 'var(--ui-danger)',
                          backgroundColor: 'transparent',
                        }}
                      >
                        <Trash className="w-3.5 h-3.5" weight="regular" />
                        <span>Revoke</span>
                      </button>
                    </div>
                  </div>

                  {isVisible && revealedSecrets[tok.id] ? (
                    <div
                      className="flex items-center gap-2 pt-2 border-t"
                      style={{ borderColor: 'var(--ui-border-subtle)' }}
                    >
                      <code
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-[8px] border text-[11.5px] font-mono break-all select-all"
                        style={{
                          backgroundColor: 'var(--ui-surface-rail)',
                          borderColor: 'var(--ui-border)',
                          color: 'var(--ui-ink)',
                        }}
                      >
                        {revealedSecrets[tok.id]}
                      </code>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Ready-to-Paste MCP Client JSON Snippet */}
      <div
        className="p-4 rounded-2xl border space-y-2"
        style={{
          backgroundColor: 'var(--ui-surface-rail)',
          borderColor: 'var(--ui-border)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold" style={{ color: 'var(--ui-ink)' }}>
            MCP Client Configuration (Cursor / Claude Code / Windsurf)
          </span>
          <button
            type="button"
            onClick={() => void copyText('mcp-json', mcpConfigJson)}
            className="om-secondary-pill h-[28px] px-3 text-[11.5px]"
          >
            {copiedId === 'mcp-json' ? (
              <Check className="w-3.5 h-3.5" weight="bold" style={{ color: 'var(--ui-success)' }} />
            ) : (
              <Copy className="w-3.5 h-3.5" weight="regular" />
            )}
            <span>{copiedId === 'mcp-json' ? 'Copied JSON' : 'Copy JSON'}</span>
          </button>
        </div>
        <pre
          className="p-3 rounded-xl border text-[11.5px] font-mono overflow-x-auto m-0 select-all"
          style={{
            backgroundColor: 'var(--code-bg)',
            borderColor: 'var(--ui-border-subtle)',
            color: 'var(--text-color)',
          }}
        >
          {mcpConfigJson}
        </pre>
      </div>
    </div>
  );
};
