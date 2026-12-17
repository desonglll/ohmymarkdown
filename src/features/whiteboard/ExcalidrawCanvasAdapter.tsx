import React, { forwardRef, useCallback, useImperativeHandle, useMemo, useRef } from 'react';
import {
  Excalidraw,
  exportToBlob,
  exportToSvg,
  getSceneVersion,
  serializeAsJSON,
} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { WhiteboardCanvasHandle, WhiteboardSceneData } from './types';

// Self-hosted bundled Excalidraw fonts (copied automatically by vite.config.ts)
if (typeof window !== 'undefined') {
  (window as Window & { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH =
    '/excalidraw-assets/';
}

export interface ExcalidrawCanvasAdapterProps {
  boardId: string;
  initialScene: WhiteboardSceneData;
  isDark: boolean;
  locale: 'zh-CN' | 'en' | 'ja';
  onSceneDirty: (scene: WhiteboardSceneData, elementCount: number) => void;
}

function mapLocale(locale: 'zh-CN' | 'en' | 'ja'): string {
  if (locale === 'zh-CN') return 'zh-CN';
  if (locale === 'ja') return 'ja-JP';
  return 'en';
}

function buildSceneFingerprint(
  elements: readonly unknown[],
  appState: { viewBackgroundColor?: string; gridSize?: number | null },
  files: Record<string, unknown>
): string {
  const version = getSceneVersion(elements as Parameters<typeof getSceneVersion>[0]);
  const fileCount = Object.keys(files || {}).length;
  const bg = appState?.viewBackgroundColor ?? '#ffffff';
  const grid = appState?.gridSize ?? 'null';
  return `${version}:${fileCount}:${bg}:${grid}`;
}

/**
 * Isolated single-boundary adapter around `@excalidraw/excalidraw`.
 * No other module in OhMyMarkdown imports `@excalidraw/excalidraw` directly,
 * making future Excalidraw upgrades a clean drop-in update.
 */
export const ExcalidrawCanvasAdapter = forwardRef<
  WhiteboardCanvasHandle,
  ExcalidrawCanvasAdapterProps
>(({ boardId, initialScene, isDark, locale, onSceneDirty }, ref) => {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const lastFingerprintRef = useRef<string>(
    buildSceneFingerprint(
      initialScene.elements ?? [],
      (initialScene.appState as { viewBackgroundColor?: string; gridSize?: number | null }) ?? {},
      initialScene.files ?? {}
    )
  );

  const initialData = useMemo(() => {
    const rawAppState = (initialScene.appState ?? {}) as Record<string, unknown>;
    return {
      elements: (initialScene.elements ?? []) as never[],
      appState: {
        ...rawAppState,
        // Never pass non-Map collaborators from serialized JSON into Excalidraw runtime
        collaborators: undefined,
      },
      files: (initialScene.files ?? {}) as never,
      scrollToContent: (initialScene.elements?.length ?? 0) > 0,
    };
  }, [boardId]); // eslint-disable-line react-hooks/exhaustive-deps

  const getSceneSnapshot = useCallback((): WhiteboardSceneData | null => {
    const api = apiRef.current;
    if (!api) return null;
    const elements = api.getSceneElements();
    const appState = api.getAppState();
    const files = api.getFiles();
    const jsonText = serializeAsJSON(elements, appState, files, 'local');
    const parsed = JSON.parse(jsonText) as WhiteboardSceneData;
    return {
      type: 'excalidraw',
      version: parsed.version ?? 2,
      source: 'https://md.sd-machine.online',
      elements: parsed.elements ?? [],
      appState: parsed.appState ?? {},
      files: parsed.files ?? {},
    };
  }, []);

  const exportThumbnailSvg = useCallback(async (): Promise<string | null> => {
    const api = apiRef.current;
    if (!api) return null;
    const elements = api.getSceneElements().filter((el) => !el.isDeleted);
    if (elements.length === 0) return null;
    try {
      const appState = api.getAppState();
      const files = api.getFiles();
      const svgEl = await exportToSvg({
        elements,
        appState: {
          ...appState,
          exportWithDarkMode: false,
          exportBackground: true,
        },
        files,
        exportPadding: 20,
      });
      // Strip embedded @font-face base64 blocks if oversized so thumbnails stay lightweight (< 80KB)
      const raw = new XMLSerializer().serializeToString(svgEl);
      const compact = raw.replace(/@font-face\s*\{[^}]*\}/gi, '');
      return compact.length <= 240_000 ? compact : null;
    } catch {
      return null;
    }
  }, []);

  const exportPngBlob = useCallback(async (): Promise<Blob | null> => {
    const api = apiRef.current;
    if (!api) return null;
    const elements = api.getSceneElements().filter((el) => !el.isDeleted);
    if (elements.length === 0) return null;
    try {
      const appState = api.getAppState();
      const files = api.getFiles();
      return await exportToBlob({
        elements,
        appState: {
          ...appState,
          exportWithDarkMode: isDark,
          exportBackground: true,
        },
        files,
        mimeType: 'image/png',
        exportPadding: 20,
      });
    } catch {
      return null;
    }
  }, [isDark]);

  useImperativeHandle(
    ref,
    () => ({
      getSceneSnapshot,
      exportThumbnailSvg,
      exportPngBlob,
    }),
    [getSceneSnapshot, exportThumbnailSvg, exportPngBlob]
  );

  const handleChange = useCallback(
    (
      elements: readonly unknown[],
      appState: { viewBackgroundColor?: string; gridSize?: number | null },
      files: Record<string, unknown>
    ) => {
      const nextFingerprint = buildSceneFingerprint(elements, appState, files);
      if (nextFingerprint === lastFingerprintRef.current) return;
      lastFingerprintRef.current = nextFingerprint;

      const snapshot = getSceneSnapshot();
      if (!snapshot) return;
      const visibleCount = snapshot.elements.filter(
        (el) => el && typeof el === 'object' && !(el as { isDeleted?: boolean }).isDeleted
      ).length;
      onSceneDirty(snapshot, visibleCount);
    },
    [getSceneSnapshot, onSceneDirty]
  );

  return (
    <div
      className="h-full w-full relative overflow-hidden"
      style={{ isolation: 'isolate' }}
    >
      <Excalidraw
        key={boardId}
        excalidrawAPI={(api) => {
          apiRef.current = api;
        }}
        initialData={initialData as never}
        theme={isDark ? 'dark' : 'light'}
        langCode={mapLocale(locale)}
        onChange={handleChange as never}
        UIOptions={{
          canvasActions: {
            saveToActiveFile: false,
            loadScene: true,
            export: { saveFileToDisk: true },
            toggleTheme: false,
          },
        }}
      />
    </div>
  );
});

ExcalidrawCanvasAdapter.displayName = 'ExcalidrawCanvasAdapter';
