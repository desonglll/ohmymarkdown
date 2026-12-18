import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowSquareOut,
  ArrowsClockwise,
  Buildings,
  Check,
  CheckCircle,
  CircleNotch,
  Copy,
  EnvelopeSimple,
  Eye,
  EyeSlash,
  Gear,
  GitBranch,
  GitFork,
  GithubLogo,
  Globe,
  Key,
  LinkBreak,
  Lock,
  MagnifyingGlass,
  MapPin,
  Star,
  WarningCircle,
} from '@phosphor-icons/react';
import { Button, Input } from '@/components/ui';
import {
  githubApi,
  type GitHubBindingInfo,
  type GitHubOAuthPublicConfig,
  type GitHubRepoSummary,
} from '@/store/githubApi';

export interface GitHubBindingPanelProps {
  isAdmin: boolean;
  oauthNotice?: { type: 'success' | 'error'; message: string } | null;
  onClearNotice?: () => void;
}

type RepoFilter = 'all' | 'private' | 'public' | 'owned' | 'forks';
type RepoSort = 'updated' | 'stars' | 'name';

const LANG_COLORS: Record<string, string> = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Python: '#3572a5',
  Go: '#00add8',
  Rust: '#dea584',
  Java: '#b07219',
  'C++': '#f34b7d',
  C: '#555555',
  'C#': '#178600',
  Swift: '#f05138',
  Kotlin: '#a97bff',
  Vue: '#41b883',
  HTML: '#e34c26',
  CSS: '#563d7c',
  Shell: '#89e051',
  Markdown: '#083fa1',
};

const PAT_CREATION_URL =
  'https://github.com/settings/tokens/new?description=OhMyMarkdown&scopes=repo,read:user,user:email';

const CARD_STYLE: React.CSSProperties = {
  padding: '16px',
  borderRadius: '10px',
  backgroundColor: 'var(--side-bar-bg-color, var(--bg-color))',
  border: '1px solid var(--border-color)',
};

function formatRelativeIso(iso?: string | null): string {
  if (!iso) return '未知';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatSyncTimestamp(ts?: number | null): string {
  if (!ts) return '未同步';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleTimeString();
  }
}

export const GitHubBindingPanel: React.FC<GitHubBindingPanelProps> = ({
  isAdmin,
  oauthNotice,
  onClearNotice,
}) => {
  const [loading, setLoading] = useState(true);
  const [oauthConfig, setOAuthConfig] = useState<GitHubOAuthPublicConfig | null>(null);
  const [binding, setBinding] = useState<GitHubBindingInfo | null>(null);
  const [repos, setRepos] = useState<GitHubRepoSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Connect via OAuth / PAT state
  const [startingOAuth, setStartingOAuth] = useState(false);
  const [patInput, setPatInput] = useState('');
  const [showPat, setShowPat] = useState(false);
  const [connectingPat, setConnectingPat] = useState(false);

  // Bound operations state
  const [syncing, setSyncing] = useState(false);
  const [confirmUnbind, setConfirmUnbind] = useState(false);
  const [unbinding, setUnbinding] = useState(false);

  // Repository search / filter / sort
  const [searchQuery, setSearchQuery] = useState('');
  const [repoFilter, setRepoFilter] = useState<RepoFilter>('all');
  const [languageFilter, setLanguageFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<RepoSort>('updated');

  // Admin OAuth App config state
  const [showAdminConfig, setShowAdminConfig] = useState(false);
  const [adminClientId, setAdminClientId] = useState('');
  const [adminClientSecret, setAdminClientSecret] = useState('');
  const [adminCallbackUrl, setAdminCallbackUrl] = useState('');
  const [savingAdminConfig, setSavingAdminConfig] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://md.sd-machine.online';
  const defaultCallbackUrl = `${origin}/api/v1/github/oauth/callback`;

  const loadStatusAndRepos = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const status = await githubApi.getStatus();
      setOAuthConfig(status.oauth);
      setAdminClientId(status.oauth.clientId || '');
      setAdminCallbackUrl(status.oauth.callbackUrl || defaultCallbackUrl);

      if (status.connected && status.binding) {
        setBinding(status.binding);
        try {
          const repoRes = await githubApi.getRepos(false);
          setBinding(repoRes.binding);
          setRepos(repoRes.repos);
        } catch (repoErr) {
          setError(
            repoErr instanceof Error ? repoErr.message : '加载 GitHub 仓库列表失败'
          );
        }
      } else {
        setBinding(null);
        setRepos([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载 GitHub 绑定状态失败');
    } finally {
      setLoading(false);
    }
  }, [defaultCallbackUrl]);

  useEffect(() => {
    void loadStatusAndRepos();
  }, [loadStatusAndRepos]);

  useEffect(() => {
    if (!oauthNotice) return;
    if (oauthNotice.type === 'success') {
      setSuccessMsg(oauthNotice.message);
      setError(null);
      void loadStatusAndRepos();
    } else {
      setError(oauthNotice.message);
    }
  }, [oauthNotice, loadStatusAndRepos]);

  const handleStartOAuth = async () => {
    if (startingOAuth) return;
    setStartingOAuth(true);
    setError(null);
    onClearNotice?.();
    try {
      const { authorizeUrl } = await githubApi.getOAuthAuthorizeUrl();
      window.location.assign(authorizeUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : '发起 GitHub OAuth 授权失败');
      setStartingOAuth(false);
    }
  };

  const handleConnectPat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (connectingPat) return;
    const trimmed = patInput.trim();
    if (!trimmed) {
      setError('请粘贴 GitHub Personal Access Token');
      return;
    }
    setConnectingPat(true);
    setError(null);
    setSuccessMsg(null);
    onClearNotice?.();
    try {
      const res = await githubApi.connectWithToken(trimmed);
      setBinding(res.binding);
      setRepos(res.repos);
      setPatInput('');
      setShowPat(false);
      setSuccessMsg(
        `已成功绑定 GitHub 账号 @${res.binding.profile.login}，共获取到 ${res.repos.length} 个仓库`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '验证 GitHub Token 失败');
    } finally {
      setConnectingPat(false);
    }
  };

  const handleSyncRepos = async () => {
    if (syncing) return;
    setSyncing(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await githubApi.syncRepos();
      setBinding(res.binding);
      setRepos(res.repos);
      setSuccessMsg(`同步完成，最新获取到 ${res.repos.length} 个仓库`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '同步 GitHub 仓库失败');
    } finally {
      setSyncing(false);
    }
  };

  const handleUnbind = async () => {
    if (unbinding) return;
    setUnbinding(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await githubApi.unbind();
      setBinding(null);
      setRepos([]);
      setConfirmUnbind(false);
      setSuccessMsg('已解除 GitHub 账号绑定并清除本地加密令牌');
    } catch (err) {
      setError(err instanceof Error ? err.message : '解绑失败');
    } finally {
      setUnbinding(false);
    }
  };

  const handleSaveAdminConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingAdminConfig) return;
    setSavingAdminConfig(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const { config } = await githubApi.saveAdminOAuthConfig({
        clientId: adminClientId.trim(),
        clientSecret: adminClientSecret.trim() || undefined,
        callbackUrl: adminCallbackUrl.trim() || undefined,
      });
      setOAuthConfig(config);
      setAdminClientSecret('');
      setShowAdminConfig(false);
      setSuccessMsg('GitHub OAuth App 配置已加密保存，全站用户现可一键 OAuth 绑定');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存 GitHub OAuth 配置失败');
    } finally {
      setSavingAdminConfig(false);
    }
  };

  const handleClearAdminConfig = async () => {
    if (savingAdminConfig) return;
    setSavingAdminConfig(true);
    setError(null);
    try {
      const { config } = await githubApi.clearAdminOAuthConfig();
      setOAuthConfig(config);
      setAdminClientId(config.clientId || '');
      setAdminClientSecret('');
      setSuccessMsg('已清除后台配置的 GitHub OAuth App 凭据');
    } catch (err) {
      setError(err instanceof Error ? err.message : '清除 OAuth 配置失败');
    } finally {
      setSavingAdminConfig(false);
    }
  };

  const copyValue = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      window.setTimeout(() => setCopiedField((cur) => (cur === key ? null : cur)), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const repoStats = useMemo(() => {
    let privateCount = 0;
    let publicCount = 0;
    let ownedCount = 0;
    let forkCount = 0;
    const ownerLogin = binding?.profile.login.toLowerCase() || '';
    const langSet = new Set<string>();

    for (const r of repos) {
      if (r.private) privateCount++;
      else publicCount++;
      if (r.owner.login.toLowerCase() === ownerLogin) ownedCount++;
      if (r.fork) forkCount++;
      if (r.language) langSet.add(r.language);
    }

    return {
      total: repos.length,
      privateCount,
      publicCount,
      ownedCount,
      forkCount,
      languages: Array.from(langSet).sort((a, b) => a.localeCompare(b)),
    };
  }, [repos, binding?.profile.login]);

  const filteredRepos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const ownerLogin = binding?.profile.login.toLowerCase() || '';

    const list = repos.filter((r) => {
      if (repoFilter === 'private' && !r.private) return false;
      if (repoFilter === 'public' && r.private) return false;
      if (repoFilter === 'owned' && r.owner.login.toLowerCase() !== ownerLogin) return false;
      if (repoFilter === 'forks' && !r.fork) return false;
      if (languageFilter !== 'all' && r.language !== languageFilter) return false;

      if (q) {
        const hay = `${r.fullName} ${r.description || ''} ${r.language || ''} ${r.topics.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'stars') {
        return b.stargazersCount - a.stargazersCount || a.fullName.localeCompare(b.fullName);
      }
      if (sortBy === 'name') {
        return a.fullName.localeCompare(b.fullName);
      }
      const ta = Date.parse(a.pushedAt || a.updatedAt || '') || 0;
      const tb = Date.parse(b.pushedAt || b.updatedAt || '') || 0;
      return tb - ta;
    });

    return list;
  }, [repos, searchQuery, repoFilter, languageFilter, sortBy, binding?.profile.login]);

  if (loading) {
    return (
      <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-[13px] text-[var(--muted-text-color)]">
        <CircleNotch size={22} className="animate-spin" />
        <span>正在读取 GitHub 绑定状态…</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error ? (
        <div
          className="p-3 rounded-xl border text-[12.5px] flex items-start gap-2"
          style={{
            backgroundColor: 'var(--ui-danger-soft, rgba(239,68,68,0.08))',
            borderColor: 'var(--ui-danger, rgba(239,68,68,0.35))',
            color: 'var(--text-color)',
          }}
        >
          <WarningCircle size={16} weight="fill" className="text-red-500 shrink-0 mt-0.5" />
          <span className="flex-1 leading-relaxed">{error}</span>
        </div>
      ) : null}

      {successMsg ? (
        <div
          className="p-3 rounded-xl border text-[12.5px] flex items-start gap-2"
          style={{
            backgroundColor: 'rgba(16, 185, 129, 0.08)',
            borderColor: 'rgba(16, 185, 129, 0.32)',
            color: 'var(--text-color)',
          }}
        >
          <CheckCircle size={16} weight="fill" className="text-emerald-500 shrink-0 mt-0.5" />
          <span className="flex-1 leading-relaxed">{successMsg}</span>
        </div>
      ) : null}

      {/* ===================== UNBOUND STATE ===================== */}
      {!binding ? (
        <div className="space-y-4">
          {/* Card 1: GitHub OAuth 2.0 One-Click Connect */}
          <div style={CARD_STYLE} className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: 'var(--text-color)',
                    color: 'var(--bg-color)',
                  }}
                >
                  <GithubLogo size={22} weight="fill" />
                </div>
                <div>
                  <div className="text-[14px] font-semibold text-[var(--heading-color,var(--text-color))]">
                    通过 GitHub OAuth 一键授权绑定
                  </div>
                  <p className="text-[12px] text-[var(--muted-text-color)] mt-0.5 leading-relaxed">
                    跳转到 GitHub 官方页面完成安全授权，自动获取你的个人资料及全部公开 / 私有 / 组织仓库（令牌在服务端使用 AES-256-GCM 加密存储）。
                  </p>
                </div>
              </div>
              {isAdmin ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAdminConfig((v) => !v)}
                  className="shrink-0 text-[12px] gap-1"
                >
                  <Gear size={14} />
                  <span>OAuth 配置</span>
                </Button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button
                type="button"
                disabled={!oauthConfig?.configured || startingOAuth}
                onClick={() => void handleStartOAuth()}
                className="gap-2"
              >
                {startingOAuth ? (
                  <CircleNotch size={15} className="animate-spin" />
                ) : (
                  <GithubLogo size={16} weight="fill" />
                )}
                <span>
                  {startingOAuth ? '正在前往 GitHub 授权…' : '连接 GitHub 账号 (OAuth)'}
                </span>
              </Button>
              {!oauthConfig?.configured ? (
                <span className="text-[11.5px] text-[var(--muted-text-color)]">
                  {isAdmin
                    ? '尚未配置 OAuth App，点击右上角「OAuth 配置」填写 Client ID / Secret，或直接使用下方 Token 绑定。'
                    : '管理员暂未启用 OAuth App，你可以直接使用下方 Personal Access Token 快速绑定。'}
                </span>
              ) : (
                <span className="text-[11.5px] text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                  <CheckCircle size={13} weight="fill" />
                  OAuth App 已就绪（来源：{oauthConfig.source === 'env' ? '环境变量' : '后台配置'}）
                </span>
              )}
            </div>

            {/* Admin OAuth App Configuration Drawer */}
            {isAdmin && showAdminConfig ? (
              <form
                onSubmit={handleSaveAdminConfig}
                className="mt-3 pt-3 border-t space-y-3"
                style={{ borderColor: 'var(--border-color)' }}
              >
                <div className="text-[12px] font-semibold text-[var(--heading-color,var(--text-color))]">
                  管理员：GitHub OAuth App 凭据配置
                </div>
                <p className="text-[11.5px] text-[var(--muted-text-color)] leading-relaxed">
                  在{' '}
                  <a
                    href="https://github.com/settings/developers"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline text-[var(--accent-color)]"
                  >
                    GitHub Developer Settings → OAuth Apps
                  </a>{' '}
                  新建应用，填写下方回调地址后，将 Client ID 与 Client Secret 填入此处即可立即生效。
                </p>

                <div className="space-y-1.5">
                  <label className="block text-[11.5px] font-medium text-[var(--muted-text-color)]">
                    Authorization callback URL（点击复制）
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      value={adminCallbackUrl}
                      onChange={(e) => setAdminCallbackUrl(e.target.value)}
                      placeholder={defaultCallbackUrl}
                      className="font-mono text-[12px]"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void copyValue('cb', adminCallbackUrl || defaultCallbackUrl)}
                      className="shrink-0 gap-1"
                    >
                      {copiedField === 'cb' ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copiedField === 'cb' ? '已复制' : '复制'}</span>
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11.5px] font-medium text-[var(--muted-text-color)]">
                      Client ID
                    </label>
                    <Input
                      value={adminClientId}
                      onChange={(e) => setAdminClientId(e.target.value)}
                      placeholder="Ov23li..."
                      autoComplete="off"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11.5px] font-medium text-[var(--muted-text-color)]">
                      Client Secret {oauthConfig?.hasClientSecret ? '（留空则保持原值）' : ''}
                    </label>
                    <Input
                      type="password"
                      value={adminClientSecret}
                      onChange={(e) => setAdminClientSecret(e.target.value)}
                      placeholder={oauthConfig?.hasClientSecret ? '••••••••••••' : '输入 Client Secret'}
                      autoComplete="new-password"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <div>
                    {oauthConfig?.source === 'admin' ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={savingAdminConfig}
                        onClick={() => void handleClearAdminConfig()}
                        className="text-red-500 hover:text-red-600 text-[12px]"
                      >
                        清除后台配置
                      </Button>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowAdminConfig(false)}
                    >
                      取消
                    </Button>
                    <Button type="submit" size="sm" disabled={savingAdminConfig}>
                      {savingAdminConfig ? '保存中…' : '加密保存配置'}
                    </Button>
                  </div>
                </div>
              </form>
            ) : null}
          </div>

          {/* Card 2: Personal Access Token (PAT) Instant Binding */}
          <form onSubmit={handleConnectPat} style={CARD_STYLE} className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Key size={18} weight="duotone" className="mt-0.5 text-[var(--accent-color)] shrink-0" />
                <div>
                  <div className="text-[13.5px] font-semibold text-[var(--heading-color,var(--text-color))]">
                    使用 Personal Access Token 快速绑定（开箱即用）
                  </div>
                  <p className="text-[12px] text-[var(--muted-text-color)] mt-0.5 leading-relaxed">
                    支持 Classic Token（建议勾选 <code className="font-mono">repo</code>、<code className="font-mono">read:user</code>）或 Fine-grained Token，立即验证并拉取全部仓库。
                  </p>
                </div>
              </div>
              <a
                href={PAT_CREATION_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[12px] text-[var(--accent-color)] hover:underline inline-flex items-center gap-1 shrink-0"
              >
                <span>去 GitHub 生成</span>
                <ArrowSquareOut size={13} />
              </a>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Input
                  type={showPat ? 'text' : 'password'}
                  value={patInput}
                  onChange={(e) => setPatInput(e.target.value)}
                  placeholder="粘贴 ghp_... 或 github_pat_..."
                  autoComplete="off"
                  className="pr-9 font-mono text-[12.5px]"
                />
                <button
                  type="button"
                  onClick={() => setShowPat((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-text-color)] hover:text-[var(--text-color)] cursor-pointer"
                  aria-label={showPat ? '隐藏 Token' : '显示 Token'}
                >
                  {showPat ? <EyeSlash size={15} /> : <Eye size={15} />}
                </button>
              </div>
              <Button type="submit" disabled={connectingPat || !patInput.trim()} className="shrink-0 gap-1.5">
                {connectingPat ? <CircleNotch size={14} className="animate-spin" /> : null}
                <span>{connectingPat ? '验证并拉取…' : '验证并绑定'}</span>
              </Button>
            </div>
          </form>
        </div>
      ) : (
        /* ===================== BOUND STATE ===================== */
        <div className="space-y-4">
          {/* GitHub Profile Summary Card */}
          <div style={CARD_STYLE} className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                {binding.profile.avatarUrl ? (
                  <img
                    src={binding.profile.avatarUrl}
                    alt={binding.profile.login}
                    className="w-12 h-12 rounded-full border shrink-0 object-cover"
                    style={{ borderColor: 'var(--border-color)' }}
                  />
                ) : (
                  <div
                    className="w-12 h-12 rounded-full flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--text-color)', color: 'var(--bg-color)' }}
                  >
                    <GithubLogo size={24} weight="fill" />
                  </div>
                )}

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-semibold text-[var(--heading-color,var(--text-color))] truncate">
                      {binding.profile.name || binding.profile.login}
                    </span>
                    <a
                      href={binding.profile.htmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[12.5px] font-mono text-[var(--accent-color)] hover:underline inline-flex items-center gap-0.5"
                    >
                      @{binding.profile.login}
                      <ArrowSquareOut size={12} />
                    </a>
                    <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                      已绑定 · {binding.authMethod === 'oauth' ? 'OAuth' : 'PAT'}
                    </span>
                  </div>

                  {binding.profile.bio ? (
                    <p className="text-[12px] text-[var(--muted-text-color)] mt-1 leading-relaxed">
                      {binding.profile.bio}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[11.5px] text-[var(--muted-text-color)]">
                    {binding.profile.email ? (
                      <span className="inline-flex items-center gap-1">
                        <EnvelopeSimple size={13} />
                        {binding.profile.email}
                      </span>
                    ) : null}
                    {binding.profile.company ? (
                      <span className="inline-flex items-center gap-1">
                        <Buildings size={13} />
                        {binding.profile.company}
                      </span>
                    ) : null}
                    {binding.profile.location ? (
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={13} />
                        {binding.profile.location}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={syncing}
                  onClick={() => void handleSyncRepos()}
                  className="gap-1.5"
                >
                  <ArrowsClockwise size={14} className={syncing ? 'animate-spin' : ''} />
                  <span>{syncing ? '同步中…' : '刷新同步'}</span>
                </Button>

                {!confirmUnbind ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmUnbind(true)}
                    className="text-red-500 hover:text-red-600 gap-1"
                  >
                    <LinkBreak size={14} />
                    <span>解绑</span>
                  </Button>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={unbinding}
                      onClick={() => setConfirmUnbind(false)}
                    >
                      取消
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={unbinding}
                      onClick={() => void handleUnbind()}
                      className="bg-red-600 hover:bg-red-700 text-white"
                    >
                      {unbinding ? '解绑中…' : '确认解绑'}
                    </Button>
                  </div>
                )}
              </div>
            </div>

            {/* Stats & Scopes Footer */}
            <div
              className="pt-2.5 border-t flex flex-wrap items-center justify-between gap-2 text-[11.5px]"
              style={{ borderColor: 'var(--border-color)' }}
            >
              <div className="flex flex-wrap items-center gap-3 text-[var(--muted-text-color)]">
                <span>
                  已获取仓库：<strong className="text-[var(--text-color)]">{repoStats.total}</strong>
                </span>
                <span>
                  公开：<strong className="text-[var(--text-color)]">{repoStats.publicCount}</strong>
                </span>
                <span>
                  私有：<strong className="text-[var(--text-color)]">{repoStats.privateCount}</strong>
                </span>
                <span>
                  Followers：<strong className="text-[var(--text-color)]">{binding.profile.followers}</strong>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--muted-text-color)]">
                {binding.scopes.slice(0, 4).map((sc) => (
                  <span
                    key={sc}
                    className="px-1.5 py-0.5 rounded font-mono border"
                    style={{ borderColor: 'var(--border-color)' }}
                  >
                    {sc}
                  </span>
                ))}
                <span>更新于 {formatSyncTimestamp(binding.reposSyncedAt)}</span>
              </div>
            </div>
          </div>

          {/* Repositories Explorer */}
          <div style={CARD_STYLE} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[13.5px] font-semibold text-[var(--heading-color,var(--text-color))]">
                GitHub 仓库列表（{filteredRepos.length} / {repoStats.total}）
              </div>
              <div className="flex items-center gap-2">
                {repoStats.languages.length > 0 ? (
                  <select
                    value={languageFilter}
                    onChange={(e) => setLanguageFilter(e.target.value)}
                    className="h-7 px-2 rounded-md border text-[11.5px] bg-transparent text-[var(--text-color)]"
                    style={{ borderColor: 'var(--border-color)' }}
                    aria-label="按编程语言筛选"
                  >
                    <option value="all">全部语言</option>
                    {repoStats.languages.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                ) : null}
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as RepoSort)}
                  className="h-7 px-2 rounded-md border text-[11.5px] bg-transparent text-[var(--text-color)]"
                  style={{ borderColor: 'var(--border-color)' }}
                  aria-label="排序方式"
                >
                  <option value="updated">最近活跃</option>
                  <option value="stars">Star 最多</option>
                  <option value="name">名称 A-Z</option>
                </select>
              </div>
            </div>

            {/* Search & Quick Filter Pills */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <MagnifyingGlass
                  size={14}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-text-color)]"
                />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索仓库名、描述、语言或 topic…"
                  className="pl-8 h-8 text-[12.5px]"
                />
              </div>
              <div className="flex items-center gap-1 flex-wrap">
                {(
                  [
                    ['all', `全部 (${repoStats.total})`],
                    ['private', `私有 (${repoStats.privateCount})`],
                    ['public', `公开 (${repoStats.publicCount})`],
                    ['owned', `自有 (${repoStats.ownedCount})`],
                    ['forks', `Fork (${repoStats.forkCount})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setRepoFilter(key)}
                    className="h-7 px-2.5 rounded-md text-[11.5px] font-medium border transition-colors cursor-pointer"
                    style={{
                      borderColor:
                        repoFilter === key ? 'var(--accent-color)' : 'var(--border-color)',
                      backgroundColor:
                        repoFilter === key
                          ? 'color-mix(in srgb, var(--accent-color) 12%, transparent)'
                          : 'transparent',
                      color:
                        repoFilter === key
                          ? 'var(--accent-color)'
                          : 'var(--muted-text-color)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Scrollable Repo List */}
            {filteredRepos.length === 0 ? (
              <div className="py-10 text-center text-[12.5px] text-[var(--muted-text-color)]">
                {repos.length === 0
                  ? '暂未获取到仓库，可点击上方「刷新同步」重试，或检查 Token 是否勾选了 repo 权限。'
                  : '没有匹配当前筛选条件的仓库。'}
              </div>
            ) : (
              <div
                className="max-h-[340px] overflow-y-auto divide-y rounded-lg border"
                style={{
                  borderColor: 'var(--border-color)',
                  backgroundColor: 'var(--bg-color)',
                }}
              >
                {filteredRepos.map((repo) => (
                  <div
                    key={repo.id || repo.fullName}
                    className="px-3.5 py-2.5 hover:bg-[var(--hover-bg)] transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <a
                            href={repo.htmlUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[13px] font-semibold text-[var(--heading-color,var(--text-color))] hover:text-[var(--accent-color)] hover:underline truncate max-w-[340px]"
                            title={repo.fullName}
                          >
                            {repo.fullName}
                          </a>
                          <span
                            className="inline-flex items-center gap-0.5 text-[10.5px] px-1.5 py-0.5 rounded-full border"
                            style={{
                              borderColor: 'var(--border-color)',
                              color: repo.private
                                ? 'var(--accent-color)'
                                : 'var(--muted-text-color)',
                            }}
                          >
                            {repo.private ? <Lock size={10} /> : <Globe size={10} />}
                            {repo.private ? 'Private' : 'Public'}
                          </span>
                          {repo.fork ? (
                            <span
                              className="text-[10.5px] px-1.5 py-0.5 rounded-full border text-[var(--muted-text-color)]"
                              style={{ borderColor: 'var(--border-color)' }}
                            >
                              Fork
                            </span>
                          ) : null}
                          {repo.archived ? (
                            <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400">
                              Archived
                            </span>
                          ) : null}
                        </div>

                        {repo.description ? (
                          <p className="text-[12px] text-[var(--muted-text-color)] mt-1 line-clamp-2 leading-snug">
                            {repo.description}
                          </p>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[11px] text-[var(--muted-text-color)]">
                          {repo.language ? (
                            <span className="inline-flex items-center gap-1">
                              <span
                                className="w-2 h-2 rounded-full inline-block"
                                style={{
                                  backgroundColor: LANG_COLORS[repo.language] || '#94a3b8',
                                }}
                              />
                              {repo.language}
                            </span>
                          ) : null}
                          <span className="inline-flex items-center gap-0.5 tabular-nums">
                            <Star size={11} />
                            {repo.stargazersCount}
                          </span>
                          <span className="inline-flex items-center gap-0.5 tabular-nums">
                            <GitFork size={11} />
                            {repo.forksCount}
                          </span>
                          <span className="inline-flex items-center gap-0.5 font-mono">
                            <GitBranch size={11} />
                            {repo.defaultBranch}
                          </span>
                          <span>更新于 {formatRelativeIso(repo.pushedAt || repo.updatedAt)}</span>
                        </div>
                      </div>

                      <a
                        href={repo.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded-md text-[var(--muted-text-color)] hover:text-[var(--text-color)] hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                        title="在 GitHub 中打开仓库"
                      >
                        <ArrowSquareOut size={14} />
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
