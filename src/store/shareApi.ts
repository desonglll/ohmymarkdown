export interface DocShareInfo {
  token: string;
  docId: string;
  authorName: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  hasPasscode: boolean;
  allowDownload: boolean;
  viewCount: number;
}

export interface UpsertSharePayload {
  expiresInDays?: number | null;
  passcode?: string | null;
  allowDownload?: boolean;
  regenerateToken?: boolean;
}

export interface PublicShareLockedResponse {
  requiresPasscode: true;
  token: string;
  title: string;
  authorName: string;
  updatedAt: number;
  expiresAt: number | null;
}

export interface PublicShareUnlockedResponse {
  requiresPasscode: false;
  token: string;
  title: string;
  tags: string[];
  content: string;
  authorName: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  allowDownload: boolean;
  viewCount: number;
}

export type PublicShareFetchResult =
  | { status: 'ok'; data: PublicShareUnlockedResponse }
  | { status: 'locked'; data: PublicShareLockedResponse }
  | { status: 'expired'; error: string }
  | { status: 'not_found'; error: string }
  | { status: 'error'; error: string; httpStatus?: number };

export function buildPublicShareUrl(token: string): string {
  if (typeof window === 'undefined') return `/s/${encodeURIComponent(token)}`;
  return `${window.location.origin}/s/${encodeURIComponent(token)}`;
}

export function extractShareTokenFromPathname(pathname: string): string | null {
  const match = /^\/s\/([A-Za-z0-9_-]{6,64})\/?$/.exec(pathname.trim());
  return match ? match[1] : null;
}

export const shareApi = {
  async getDocShare(docId: string): Promise<DocShareInfo | null> {
    const res = await fetch(`/api/v1/docs/${encodeURIComponent(docId)}/share`, {
      credentials: 'include',
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Failed to load share status (${res.status})`);
    }
    const json = (await res.json()) as { share: DocShareInfo | null };
    return json.share ?? null;
  },

  async upsertDocShare(docId: string, payload: UpsertSharePayload): Promise<DocShareInfo> {
    const res = await fetch(`/api/v1/docs/${encodeURIComponent(docId)}/share`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Failed to update share link (${res.status})`);
    }
    const json = (await res.json()) as { share: DocShareInfo };
    return json.share;
  },

  async revokeDocShare(docId: string): Promise<void> {
    const res = await fetch(`/api/v1/docs/${encodeURIComponent(docId)}/share`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Failed to revoke share link (${res.status})`);
    }
  },

  async fetchPublicShare(token: string): Promise<PublicShareFetchResult> {
    const res = await fetch(`/api/v1/public/shares/${encodeURIComponent(token)}`, {
      cache: 'no-store',
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 410) {
      return {
        status: 'expired',
        error: typeof body.error === 'string' ? body.error : 'Share link has expired',
      };
    }
    if (res.status === 404) {
      return {
        status: 'not_found',
        error: typeof body.error === 'string' ? body.error : 'Share link not found',
      };
    }
    if (!res.ok) {
      return {
        status: 'error',
        error: typeof body.error === 'string' ? body.error : `Error (${res.status})`,
        httpStatus: res.status,
      };
    }
    if (body.requiresPasscode === true) {
      return {
        status: 'locked',
        data: body as unknown as PublicShareLockedResponse,
      };
    }
    return {
      status: 'ok',
      data: body as unknown as PublicShareUnlockedResponse,
    };
  },

  async verifyPublicSharePasscode(
    token: string,
    passcode: string
  ): Promise<PublicShareFetchResult> {
    const res = await fetch(
      `/api/v1/public/shares/${encodeURIComponent(token)}/verify`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      }
    );
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 410) {
      return {
        status: 'expired',
        error: typeof body.error === 'string' ? body.error : 'Share link has expired',
      };
    }
    if (res.status === 404) {
      return {
        status: 'not_found',
        error: typeof body.error === 'string' ? body.error : 'Share link not found',
      };
    }
    if (!res.ok) {
      return {
        status: 'error',
        error: typeof body.error === 'string' ? body.error : 'Invalid passcode',
        httpStatus: res.status,
      };
    }
    return {
      status: 'ok',
      data: body as unknown as PublicShareUnlockedResponse,
    };
  },
};
