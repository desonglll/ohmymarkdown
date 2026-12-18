export type GitHubAuthMethod = 'oauth' | 'pat';

export interface GitHubProfile {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
  email: string | null;
  bio: string | null;
  company: string | null;
  location: string | null;
  blog: string | null;
  publicRepos: number;
  totalPrivateRepos: number | null;
  followers: number;
  following: number;
  createdAt: string | null;
}

export interface GitHubRepoSummary {
  id: number;
  nodeId: string;
  name: string;
  fullName: string;
  private: boolean;
  fork: boolean;
  archived: boolean;
  disabled: boolean;
  visibility: string;
  htmlUrl: string;
  cloneUrl: string;
  sshUrl: string;
  description: string | null;
  homepage: string | null;
  language: string | null;
  topics: string[];
  defaultBranch: string;
  stargazersCount: number;
  forksCount: number;
  openIssuesCount: number;
  size: number;
  owner: {
    login: string;
    avatarUrl: string;
    type: string;
  };
  permissions: {
    admin: boolean;
    maintain: boolean;
    push: boolean;
    triage: boolean;
    pull: boolean;
  };
  pushedAt: string | null;
  updatedAt: string | null;
  createdAt: string | null;
}

export interface GitHubBindingInfo {
  userId: string;
  authMethod: GitHubAuthMethod;
  scopes: string[];
  profile: GitHubProfile;
  repoCount: number;
  reposSyncedAt: number | null;
  connectedAt: number;
  updatedAt: number;
}

export interface GitHubOAuthPublicConfig {
  configured: boolean;
  source: 'admin' | 'env' | 'none';
  clientId: string;
  hasClientSecret: boolean;
  callbackUrl: string;
}

export interface GitHubStatusResponse {
  oauth: GitHubOAuthPublicConfig;
  connected: boolean;
  binding: GitHubBindingInfo | null;
}

export interface GitHubReposResponse {
  binding: GitHubBindingInfo;
  repos: GitHubRepoSummary[];
  fromCache?: boolean;
}

export class GitHubApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });

  const payload = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  };

  if (!res.ok) {
    throw new GitHubApiError(
      res.status,
      payload.error || `Request failed (HTTP ${res.status})`,
      payload.code
    );
  }

  return payload as T;
}

export const githubApi = {
  async getStatus(): Promise<GitHubStatusResponse> {
    return requestJson<GitHubStatusResponse>('/api/v1/github/status');
  },

  async getOAuthAuthorizeUrl(): Promise<{ authorizeUrl: string; callbackUrl: string }> {
    return requestJson<{ authorizeUrl: string; callbackUrl: string }>(
      '/api/v1/github/oauth/start'
    );
  },

  async connectWithToken(token: string): Promise<GitHubReposResponse> {
    return requestJson<GitHubReposResponse>('/api/v1/github/connect/token', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  },

  async getRepos(refresh = false): Promise<GitHubReposResponse> {
    const qs = refresh ? '?refresh=1' : '';
    return requestJson<GitHubReposResponse>(`/api/v1/github/repos${qs}`);
  },

  async syncRepos(): Promise<GitHubReposResponse> {
    return requestJson<GitHubReposResponse>('/api/v1/github/repos/sync', {
      method: 'POST',
    });
  },

  async unbind(): Promise<{ unbound: boolean }> {
    return requestJson<{ unbound: boolean }>('/api/v1/github/binding', {
      method: 'DELETE',
    });
  },

  async getAdminOAuthConfig(): Promise<{ config: GitHubOAuthPublicConfig }> {
    return requestJson<{ config: GitHubOAuthPublicConfig }>('/api/v1/admin/github/config');
  },

  async saveAdminOAuthConfig(input: {
    clientId: string;
    clientSecret?: string;
    callbackUrl?: string;
  }): Promise<{ config: GitHubOAuthPublicConfig }> {
    return requestJson<{ config: GitHubOAuthPublicConfig }>('/api/v1/admin/github/config', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  async clearAdminOAuthConfig(): Promise<{ config: GitHubOAuthPublicConfig }> {
    return requestJson<{ config: GitHubOAuthPublicConfig }>('/api/v1/admin/github/config', {
      method: 'DELETE',
    });
  },
};
