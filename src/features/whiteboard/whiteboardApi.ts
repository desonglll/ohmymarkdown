import type {
  WhiteboardDetail,
  WhiteboardSceneData,
  WhiteboardSummary,
} from './types';

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) msg = data.error;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const whiteboardApi = {
  async list(): Promise<{ boards: WhiteboardSummary[]; storageBackend: 'oss' | 'local' }> {
    return requestJson<{ boards: WhiteboardSummary[]; storageBackend: 'oss' | 'local' }>(
      '/api/v1/whiteboards',
      { method: 'GET' }
    );
  },

  async get(id: string): Promise<WhiteboardDetail> {
    const data = await requestJson<{ board: WhiteboardDetail }>(
      `/api/v1/whiteboards/${encodeURIComponent(id)}`,
      { method: 'GET' }
    );
    return data.board;
  },

  async create(payload: {
    title: string;
    scene?: WhiteboardSceneData;
    thumbnailSvg?: string;
  }): Promise<WhiteboardDetail> {
    const data = await requestJson<{ board: WhiteboardDetail }>('/api/v1/whiteboards', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.board;
  },

  async save(
    id: string,
    payload: {
      title?: string;
      scene: WhiteboardSceneData;
      thumbnailSvg?: string | null;
      baseVersion?: number;
    },
    options?: { keepalive?: boolean }
  ): Promise<WhiteboardDetail> {
    const data = await requestJson<{ board: WhiteboardDetail }>(
      `/api/v1/whiteboards/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        keepalive: options?.keepalive,
        body: JSON.stringify({
          title: payload.title,
          scene: payload.scene,
          thumbnailSvg: payload.thumbnailSvg ?? undefined,
          baseVersion: payload.baseVersion,
        }),
      }
    );
    return data.board;
  },

  async rename(id: string, title: string): Promise<WhiteboardSummary> {
    const data = await requestJson<{ board: WhiteboardSummary }>(
      `/api/v1/whiteboards/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ title }),
      }
    );
    return data.board;
  },

  async duplicate(id: string): Promise<WhiteboardDetail> {
    const data = await requestJson<{ board: WhiteboardDetail }>(
      `/api/v1/whiteboards/${encodeURIComponent(id)}/duplicate`,
      { method: 'POST' }
    );
    return data.board;
  },

  async remove(id: string): Promise<void> {
    await requestJson<{ ok: boolean }>(
      `/api/v1/whiteboards/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  },

  thumbnailUrl(id: string, version: number): string {
    return `/api/v1/whiteboards/${encodeURIComponent(id)}/thumbnail?v=${encodeURIComponent(String(version))}`;
  },
};

export function downloadExcalidrawFile(title: string, scene: WhiteboardSceneData): void {
  const safeName =
    title
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, ' ')
      .trim() || 'whiteboard';
  const blob = new Blob([JSON.stringify(scene, null, 2)], {
    type: 'application/vnd.excalidraw+json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName.endsWith('.excalidraw') ? safeName : `${safeName}.excalidraw`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function parseExcalidrawFile(
  file: File
): Promise<{ title: string; scene: WhiteboardSceneData }> {
  const text = await file.text();
  const parsed = JSON.parse(text) as Partial<WhiteboardSceneData>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.elements)) {
    throw new Error('Invalid .excalidraw file (missing elements array)');
  }
  const title = file.name.replace(/\.excalidraw(\.json)?$/i, '').trim() || 'Imported Whiteboard';
  return {
    title,
    scene: {
      type: 'excalidraw',
      version: typeof parsed.version === 'number' ? parsed.version : 2,
      source: typeof parsed.source === 'string' ? parsed.source : 'https://md.sd-machine.online',
      elements: parsed.elements,
      appState:
        parsed.appState && typeof parsed.appState === 'object'
          ? (parsed.appState as Record<string, unknown>)
          : {},
      files:
        parsed.files && typeof parsed.files === 'object'
          ? (parsed.files as Record<string, unknown>)
          : {},
    },
  };
}
