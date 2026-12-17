import type { ApiTokenInfo, ApiTokenScope } from '../types';

export type UserRole = 'admin' | 'user';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  workspaceId: string;
  disabled: boolean;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number | null;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  needsSetup: boolean;
  allowRegistration: boolean;
  user: AuthUser | null;
}

export interface RegisterPayload {
  username: string;
  password: string;
  displayName?: string;
}

export interface CreateUserPayload {
  username: string;
  password: string;
  displayName?: string;
  role: UserRole;
}

export interface UpdateUserPayload {
  displayName?: string;
  role?: UserRole;
  disabled?: boolean;
  password?: string;
}

export interface AdminUsersListResponse {
  users: AuthUser[];
  allowRegistration: boolean;
}

export type BackupScheduleType =
  | 'daily'
  | 'every_6h'
  | 'every_12h'
  | 'weekly'
  | 'custom_hours';

export interface BackupConfig {
  enabled: boolean;
  schedule: BackupScheduleType;
  hour: number;
  minute: number;
  dayOfWeek: number;
  intervalHours: number;
  retentionCount: number;
  includeWorkspaces: boolean;
  timezoneOffsetMinutes: number;
  updatedAt: number;
}

export interface BackupRecord {
  id: string;
  createdAt: number;
  completedAt: number;
  trigger: 'scheduled' | 'manual';
  triggeredBy?: string;
  status: 'completed' | 'failed';
  ossKey: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
  fileCount: number;
  userCount: number;
  workspaceCount: number;
  includeWorkspaces: boolean;
  uploadedToOss: boolean;
  error?: string;
}

export interface BackupStatusSnapshot {
  running: boolean;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastStatus: 'completed' | 'failed' | null;
  lastError: string | null;
  storageMode: 'oss' | 'local';
  bucket: string;
  prefix: string;
  backupPrefix: string;
}

export interface BackupOverviewResponse {
  config: BackupConfig;
  status: BackupStatusSnapshot;
  backups: BackupRecord[];
}

export type SystemImportMode = 'replace' | 'merge';

export interface SystemExportOptions {
  includeRevisions?: boolean;
  includeGitBundles?: boolean;
  includeAssets?: boolean;
  saveToOss?: boolean;
}

export interface SystemImportResult {
  ok: true;
  mode: SystemImportMode;
  sourceBackupId: string;
  sourceFormat: string;
  safetyBackupId: string | null;
  restored: {
    authFiles: number;
    users: number;
    workspaces: number;
    documents: number;
    revisions: number;
    assets: number;
    gitBundles: number;
    totalFiles: number;
  };
}

export type SystemImportResponse = SystemImportResult & BackupOverviewResponse;

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (
    init.body !== undefined &&
    !(init.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      credentials: 'same-origin',
      cache: init.method && init.method.toUpperCase() !== 'GET' ? undefined : 'no-store',
    });
  } catch (err) {
    const message =
      err instanceof Error && err.message
        ? `Network error: ${err.message}`
        : 'Unable to reach server. Please check your connection.';
    throw new Error(message);
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText.trim().length > 0) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    let errorMessage = `Request failed (${response.status})`;
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      if (typeof record.error === 'string' && record.error.trim().length > 0) {
        errorMessage = record.error.trim();
      } else if (typeof record.message === 'string' && record.message.trim().length > 0) {
        errorMessage = record.message.trim();
      }
    } else if (response.statusText) {
      errorMessage = `${response.status} ${response.statusText}`;
    }
    throw new Error(errorMessage);
  }

  return parsed as T;
}

function extractUser(data: unknown): AuthUser {
  if (data && typeof data === 'object' && 'user' in data) {
    const nested = (data as { user?: unknown }).user;
    if (nested && typeof nested === 'object') {
      return nested as AuthUser;
    }
  }
  return data as AuthUser;
}

export const authApi = {
  async getStatus(): Promise<AuthStatusResponse> {
    const data = await requestJson<AuthStatusResponse>('/api/v1/auth/me', {
      method: 'GET',
    });
    return {
      authenticated: Boolean(data?.authenticated),
      needsSetup: Boolean(data?.needsSetup),
      allowRegistration: Boolean(data?.allowRegistration),
      user: data?.user ?? null,
    };
  },

  async login(username: string, password: string): Promise<AuthUser> {
    const data = await requestJson<AuthUser | { user: AuthUser }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    return extractUser(data);
  },

  async register(payload: RegisterPayload): Promise<AuthUser> {
    const body: RegisterPayload = {
      username: payload.username,
      password: payload.password,
    };
    if (payload.displayName !== undefined && payload.displayName.trim().length > 0) {
      body.displayName = payload.displayName.trim();
    }
    const data = await requestJson<AuthUser | { user: AuthUser }>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return extractUser(data);
  },

  async logout(): Promise<void> {
    await requestJson<unknown>('/api/v1/auth/logout', {
      method: 'POST',
    });
  },

  async updateProfile(displayName: string): Promise<AuthUser> {
    const data = await requestJson<AuthUser | { user: AuthUser }>('/api/v1/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ displayName }),
    });
    return extractUser(data);
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await requestJson<unknown>('/api/v1/auth/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },

  async listUsers(): Promise<AdminUsersListResponse> {
    const data = await requestJson<AdminUsersListResponse>('/api/v1/admin/users', {
      method: 'GET',
    });
    return {
      users: Array.isArray(data?.users) ? data.users : [],
      allowRegistration: Boolean(data?.allowRegistration),
    };
  },

  async createUser(payload: CreateUserPayload): Promise<AuthUser> {
    const body: CreateUserPayload = {
      username: payload.username,
      password: payload.password,
      role: payload.role,
    };
    if (payload.displayName !== undefined && payload.displayName.trim().length > 0) {
      body.displayName = payload.displayName.trim();
    }
    const data = await requestJson<AuthUser | { user: AuthUser }>('/api/v1/admin/users', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return extractUser(data);
  },

  async updateUser(id: string, payload: UpdateUserPayload): Promise<AuthUser> {
    const data = await requestJson<AuthUser | { user: AuthUser }>(
      `/api/v1/admin/users/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
    return extractUser(data);
  },

  async deleteUser(id: string): Promise<void> {
    await requestJson<unknown>(`/api/v1/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async updateSettings(payload: {
    allowRegistration: boolean;
  }): Promise<{ allowRegistration: boolean }> {
    const data = await requestJson<{ allowRegistration: boolean }>('/api/v1/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    return {
      allowRegistration: Boolean(data?.allowRegistration),
    };
  },

  async listApiTokens(): Promise<ApiTokenInfo[]> {
    const data = await requestJson<{ tokens: ApiTokenInfo[] }>('/api/v1/tokens', {
      method: 'GET',
    });
    return Array.isArray(data?.tokens) ? data.tokens : [];
  },

  async createApiToken(payload: {
    name: string;
    scopes: ApiTokenScope[];
    expiresInDays?: number | null;
  }): Promise<{ token: ApiTokenInfo; secret: string }> {
    return requestJson<{ token: ApiTokenInfo; secret: string }>('/api/v1/tokens', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async revealApiToken(id: string): Promise<{ id: string; secret: string }> {
    return requestJson<{ id: string; secret: string }>(
      `/api/v1/tokens/${encodeURIComponent(id)}/reveal`,
      {
        method: 'POST',
      }
    );
  },

  async revokeApiToken(id: string): Promise<void> {
    await requestJson<unknown>(`/api/v1/tokens/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async getBackupOverview(): Promise<BackupOverviewResponse> {
    return requestJson<BackupOverviewResponse>('/api/v1/admin/backups', {
      method: 'GET',
    });
  },

  async updateBackupConfig(
    patch: Partial<BackupConfig>
  ): Promise<BackupOverviewResponse> {
    return requestJson<BackupOverviewResponse>('/api/v1/admin/backups/config', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  async triggerBackupNow(): Promise<BackupOverviewResponse & { backup: BackupRecord }> {
    return requestJson<BackupOverviewResponse & { backup: BackupRecord }>(
      '/api/v1/admin/backups/run',
      { method: 'POST' }
    );
  },

  async deleteBackup(id: string): Promise<BackupOverviewResponse> {
    return requestJson<BackupOverviewResponse>(
      `/api/v1/admin/backups/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  },

  getBackupDownloadUrl(id: string): string {
    return `/api/v1/admin/backups/${encodeURIComponent(id)}/download`;
  },

  getFullSystemExportUrl(opts: SystemExportOptions = {}): string {
    const params = new URLSearchParams();
    if (opts.includeRevisions === false) params.set('includeRevisions', 'false');
    if (opts.includeGitBundles === false) params.set('includeGitBundles', 'false');
    if (opts.includeAssets === false) params.set('includeAssets', 'false');
    if (opts.saveToOss === true) params.set('saveToOss', 'true');
    const qs = params.toString();
    return qs ? `/api/v1/admin/system/export?${qs}` : '/api/v1/admin/system/export';
  },

  async exportFullSystemArchive(
    opts: SystemExportOptions = {}
  ): Promise<{ blob: Blob; filename: string; backupId: string | null; sha256: string | null }> {
    const response = await fetch(this.getFullSystemExportUrl(opts), {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!response.ok) {
      let message = `Export failed (${response.status})`;
      try {
        const json = (await response.json()) as { error?: string };
        if (json?.error) message = json.error;
      } catch {
        // ignore
      }
      throw new Error(message);
    }
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/i);
    const filename = match?.[1] || `typomark-full-system-${Date.now()}.zip`;
    const blob = await response.blob();
    return {
      blob,
      filename,
      backupId: response.headers.get('X-Backup-Id'),
      sha256: response.headers.get('X-Backup-Sha256'),
    };
  },

  async importFullSystemZip(
    file: File,
    opts: { mode?: SystemImportMode; createSafetyBackup?: boolean } = {}
  ): Promise<SystemImportResponse> {
    const form = new FormData();
    form.append('file', file);
    form.append('mode', opts.mode ?? 'replace');
    form.append('createSafetyBackup', opts.createSafetyBackup === false ? 'false' : 'true');
    return requestJson<SystemImportResponse>('/api/v1/admin/system/import', {
      method: 'POST',
      body: form,
    });
  },

  async restoreBackupById(
    id: string,
    opts: { mode?: SystemImportMode; createSafetyBackup?: boolean } = {}
  ): Promise<SystemImportResponse> {
    return requestJson<SystemImportResponse>(
      `/api/v1/admin/backups/${encodeURIComponent(id)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({
          mode: opts.mode ?? 'replace',
          createSafetyBackup: opts.createSafetyBackup !== false,
        }),
      }
    );
  },
};
