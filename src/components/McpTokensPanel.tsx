import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CircleNotch,
  Copy,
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
  const [newlyCreatedSecret, setNewlyCreatedSecret] = useState<string | null>(null);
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
      setNewlyCreatedSecret(secret);
      setName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create token');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string) => {
    setError(null);
    try {
      await authApi.revokeApiToken(id);
      setTokens((prev) => prev.filter((t) => t.id !== id));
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

  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        typomark: {
          type: 'http',
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${newlyCreatedSecret || '<YOUR_TYPOMARK_TOKEN>'}`,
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
          className="p-3 rounded-lg border text-[12.5px] flex items-center gap-2"
          style={{
            backgroundColor: 'var(--callout-caution-bg)',
            borderColor: 'var(--callout-caution-border)',
          }}
        >
          <WarningCircle
            className="w-4 h-4 shrink-0"
            weight="duotone"
            style={{ color: 'var(--callout-caution-border)' }}
          />
          <span>{error}</span>
        </div>
      ) : null}

      {/* Standard MCP Endpoint & OAuth 2.1 Discovery Info */}
      <div
        className="p-4 rounded-xl border space-y-2.5"
        style={{
          backgroundColor: 'var(--side-bar-bg-color)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TerminalWindow className="w-4 h-4" weight="duotone" style={{ color: 'var(--accent-color)' }} />
            <span
              className="text-[13.5px] font-semibold"
              style={{ color: 'var(--heading-color)' }}
            >
              Standard MCP Server (Streamable HTTP + OAuth 2.1 PKCE)
            </span>
          </div>
          <span
            className="text-[10.5px] font-mono px-2 py-0.5 rounded-full"
            style={{
              backgroundColor: 'var(--active-item-bg)',
              color: 'var(--accent-color)',
            }}
          >
            MCP 2025-03-26 / 2025-06-18
          </span>
        </div>

        <p className="text-[12px]" style={{ color: 'var(--muted-text-color)' }}>
          Connect Cursor, Claude Code, Windsurf, ChatGPT, or custom AI agents directly to your isolated cloud OSS workspace using Bearer Token or standard MCP OAuth 2.1 auto-discovery.
        </p>

        <div className="flex items-center gap-2">
          <code
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md border text-[12px] font-mono truncate"
            style={{
              backgroundColor: 'var(--bg-color)',
              borderColor: 'var(--border-color)',
              color: 'var(--heading-color)',
            }}
          >
            {mcpUrl}
          </code>
          <button
            type="button"
            onClick={() => void copyText('endpoint', mcpUrl)}
            className="px-2.5 py-1.5 rounded-md border text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--hover-bg)] shrink-0"
            style={{
              backgroundColor: 'var(--bg-color)',
              borderColor: 'var(--border-color)',
            }}
          >
            {copiedId === 'endpoint' ? <Check className="w-3.5 h-3.5 text-green-500" weight="bold" /> : <Copy className="w-3.5 h-3.5" weight="regular" />}
            <span>{copiedId === 'endpoint' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <div className="text-[11px] font-mono opacity-80" style={{ color: 'var(--muted-text-color)' }}>
          OAuth Discovery: {origin}/.well-known/oauth-protected-resource
        </div>
      </div>

      {/* Newly Created Token Secret (Shown Once) */}
      {newlyCreatedSecret ? (
        <div
          className="p-4 rounded-xl border space-y-2"
          style={{
            backgroundColor: 'var(--callout-tip-bg)',
            borderColor: 'var(--callout-tip-border)',
          }}
        >
          <div className="text-[12.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
            New MCP / API Bearer Token Created (copy now — shown only once!)
          </div>
          <div className="flex items-center gap-2">
            <code
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md border text-[12px] font-mono break-all select-all"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--border-color)',
                color: 'var(--heading-color)',
              }}
            >
              {newlyCreatedSecret}
            </code>
            <button
              type="button"
              onClick={() => void copyText('secret', newlyCreatedSecret)}
              className="px-3 py-1.5 rounded-md text-[12px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer shrink-0"
              style={{ backgroundColor: 'var(--accent-color)' }}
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
        className="p-4 rounded-xl border space-y-3"
        style={{
          backgroundColor: 'var(--side-bar-bg-color)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="text-[13px] font-semibold" style={{ color: 'var(--heading-color)' }}>
          Generate Personal MCP / API Token
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Token name (e.g. Cursor MCP, Claude Code)"
            className="flex-1 px-3 py-2 rounded-lg border text-[13px] outline-none"
            style={{
              backgroundColor: 'var(--bg-color)',
              borderColor: 'var(--border-color)',
              color: 'var(--text-color)',
            }}
          />
          <button
            type="submit"
            disabled={creating}
            className="px-4 py-2 rounded-lg text-[13px] font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
            style={{ backgroundColor: 'var(--accent-color)' }}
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
                className="px-2.5 py-1 rounded-md border text-[11.5px] font-medium cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--active-item-bg)' : 'var(--bg-color)',
                  borderColor: active ? 'var(--accent-color)' : 'var(--border-color)',
                  color: active ? 'var(--accent-color)' : 'var(--muted-text-color)',
                }}
              >
                {active ? '✓ ' : ''}
                {s.label} — {s.desc}
              </button>
            );
          })}
        </div>
      </form>

      {/* Ready-to-Paste MCP Client JSON Snippet */}
      <div
        className="p-4 rounded-xl border space-y-2"
        style={{
          backgroundColor: 'var(--side-bar-bg-color)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold" style={{ color: 'var(--heading-color)' }}>
            MCP Client Configuration (Cursor / Claude Code / Windsurf)
          </span>
          <button
            type="button"
            onClick={() => void copyText('mcp-json', mcpConfigJson)}
            className="px-2.5 py-1 rounded-md border text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--hover-bg)]"
            style={{
              backgroundColor: 'var(--bg-color)',
              borderColor: 'var(--border-color)',
            }}
          >
            {copiedId === 'mcp-json' ? <Check className="w-3.5 h-3.5 text-green-500" weight="bold" /> : <Copy className="w-3.5 h-3.5" weight="regular" />}
            <span>{copiedId === 'mcp-json' ? 'Copied JSON' : 'Copy JSON'}</span>
          </button>
        </div>
        <pre
          className="p-3 rounded-lg border text-[11.5px] font-mono overflow-x-auto m-0 select-all"
          style={{
            backgroundColor: 'var(--code-bg)',
            borderColor: 'var(--subtle-border-color)',
            color: 'var(--text-color)',
          }}
        >
          {mcpConfigJson}
        </pre>
      </div>

      {/* Active Tokens List */}
      <div
        className="p-4 rounded-xl border space-y-2.5"
        style={{
          backgroundColor: 'var(--side-bar-bg-color)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold" style={{ color: 'var(--heading-color)' }}>
            Active Tokens ({tokens.length})
          </span>
        </div>

        {loading && tokens.length === 0 ? (
          <div className="py-4 text-center text-[12px]" style={{ color: 'var(--muted-text-color)' }}>
            Loading tokens…
          </div>
        ) : tokens.length === 0 ? (
          <div className="py-4 text-center text-[12px]" style={{ color: 'var(--muted-text-color)' }}>
            No API or MCP tokens created yet.
          </div>
        ) : (
          <div className="space-y-2">
            {tokens.map((tok) => (
              <div
                key={tok.id}
                className="p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--subtle-border-color)',
                }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Key className="w-3.5 h-3.5 shrink-0" weight="duotone" style={{ color: 'var(--accent-color)' }} />
                    <span className="text-[13px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                      {tok.name}
                    </span>
                    <code className="text-[11px] font-mono opacity-75">{tok.prefix}…</code>
                    {tok.kind === 'oauth' ? (
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                        style={{
                          backgroundColor: 'var(--active-item-bg)',
                          color: 'var(--accent-color)',
                        }}
                      >
                        OAuth 2.1
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1.5 mt-1 flex-wrap text-[11px]" style={{ color: 'var(--muted-text-color)' }}>
                    {tok.scopes.map((sc) => (
                      <span
                        key={sc}
                        className="px-1.5 py-0 rounded border font-mono text-[10px]"
                        style={{ borderColor: 'var(--border-color)' }}
                      >
                        {sc}
                      </span>
                    ))}
                    <span>
                      · Created {new Date(tok.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRevoke(tok.id)}
                  className="px-2.5 py-1 rounded-md border text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer hover:opacity-85"
                  style={{
                    borderColor: 'var(--callout-caution-border)',
                    color: 'var(--callout-caution-border)',
                    backgroundColor: 'transparent',
                  }}
                >
                  <Trash className="w-3.5 h-3.5" weight="regular" />
                  <span>Revoke</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
