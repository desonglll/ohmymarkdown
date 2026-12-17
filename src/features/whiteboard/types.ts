export interface WhiteboardSceneData {
  type: 'excalidraw';
  version: number;
  source: string;
  elements: unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}

export interface WhiteboardSummary {
  id: string;
  title: string;
  version: number;
  elementCount: number;
  hasThumbnail: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface WhiteboardDetail extends WhiteboardSummary {
  scene: WhiteboardSceneData;
}

export type WhiteboardSaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

/**
 * Clean imperative contract exported by ExcalidrawCanvasAdapter.
 * Keeps the rest of OhMyMarkdown 100% decoupled from `@excalidraw/excalidraw` internals
 * so future library upgrades only touch a single adapter file.
 */
export interface WhiteboardCanvasHandle {
  getSceneSnapshot: () => WhiteboardSceneData | null;
  exportThumbnailSvg: () => Promise<string | null>;
  exportPngBlob: () => Promise<Blob | null>;
}
