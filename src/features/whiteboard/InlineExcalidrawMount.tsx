import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ExcalidrawCanvasAdapter } from './ExcalidrawCanvasAdapter';
import { whiteboardApi } from './whiteboardApi';
import { bumpWhiteboardThumbnailVersion } from './whiteboardEmbed';
import type {
  WhiteboardCanvasHandle,
  WhiteboardDetail,
  WhiteboardSaveStatus,
  WhiteboardSceneData,
} from './types';

export type InlineWhiteboardStatus = WhiteboardSaveStatus | 'loading';

export interface InlineExcalidrawMountOptions {
  boardId: string;
  isDark: boolean;
  locale?: 'zh-CN' | 'en' | 'ja';
  onStatusChange?: (status: InlineWhiteboardStatus) => void;
  onTitleLoaded?: (title: string) => void;
}

export interface InlineExcalidrawHandle {
  flushSave: () => Promise<void>;
  setTheme: (isDark: boolean) => void;
  dispose: () => void;
}

const AUTOSAVE_DELAY_MS = 850;

interface LiveCanvasProps {
  boardId: string;
  isDark: boolean;
  locale: 'zh-CN' | 'en' | 'ja';
  onStatusChange?: (status: InlineWhiteboardStatus) => void;
  onTitleLoaded?: (title: string) => void;
  registerFlush: (fn: () => Promise<void>) => void;
}

const InlineWhiteboardLiveCanvas: React.FC<LiveCanvasProps> = ({
  boardId,
  isDark,
  locale,
  onStatusChange,
  onTitleLoaded,
  registerFlush,
}) => {
  const [board, setBoard] = useState<WhiteboardDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<WhiteboardCanvasHandle | null>(null);
  const boardRef = useRef<WhiteboardDetail | null>(null);
  boardRef.current = board;

  const pendingSceneRef = useRef<{
    boardId: string;
    scene: WhiteboardSceneData;
    version: number;
  } | null>(null);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushingPromiseRef = useRef<Promise<void> | null>(null);

  const flushPendingSave = useCallback(
    async (opts?: { keepalive?: boolean; withThumbnail?: boolean }) => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }

      if (flushingPromiseRef.current) {
        await flushingPromiseRef.current;
      }

      const pending = pendingSceneRef.current;
      if (!pending) return;
      pendingSceneRef.current = null;

      const task = (async () => {
        onStatusChange?.('saving');
        try {
          let thumbSvg: string | null = null;
          if (opts?.withThumbnail !== false && !opts?.keepalive && canvasRef.current) {
            thumbSvg = await canvasRef.current.exportThumbnailSvg();
          }
          const saved = await whiteboardApi.save(
            pending.boardId,
            {
              scene: pending.scene,
              thumbnailSvg: thumbSvg,
              baseVersion: pending.version,
            },
            { keepalive: opts?.keepalive }
          );
          setBoard((prev) =>
            prev && prev.id === saved.id
              ? {
                  ...prev,
                  version: saved.version,
                  elementCount: saved.elementCount,
                  hasThumbnail: saved.hasThumbnail,
                  updatedAt: saved.updatedAt,
                }
              : prev
          );
          bumpWhiteboardThumbnailVersion(saved.id, saved.version, saved.title);
          onStatusChange?.(pendingSceneRef.current ? 'dirty' : 'saved');
        } catch {
          if (!pendingSceneRef.current) {
            pendingSceneRef.current = pending;
          }
          onStatusChange?.('error');
        }
      })();

      flushingPromiseRef.current = task;
      try {
        await task;
      } finally {
        if (flushingPromiseRef.current === task) {
          flushingPromiseRef.current = null;
        }
      }
    },
    [onStatusChange]
  );

  useEffect(() => {
    registerFlush(() => flushPendingSave({ withThumbnail: true }));
  }, [flushPendingSave, registerFlush]);

  useEffect(() => {
    let cancelled = false;
    onStatusChange?.('loading');
    setError(null);
    void whiteboardApi
      .get(boardId)
      .then((detail) => {
        if (cancelled) return;
        setBoard(detail);
        onTitleLoaded?.(detail.title);
        onStatusChange?.('saved');
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '加载白板失败');
        onStatusChange?.('error');
      });

    return () => {
      cancelled = true;
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      if (pendingSceneRef.current) {
        void flushPendingSave({ keepalive: true, withThumbnail: false });
      }
    };
  }, [boardId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSceneDirty = useCallback(
    (scene: WhiteboardSceneData) => {
      const cur = boardRef.current;
      if (!cur) return;
      pendingSceneRef.current = {
        boardId: cur.id,
        scene,
        version: cur.version,
      };
      onStatusChange?.('dirty');
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }
      autosaveTimerRef.current = setTimeout(() => {
        void flushPendingSave({ withThumbnail: true });
      }, AUTOSAVE_DELAY_MS);
    },
    [flushPendingSave, onStatusChange]
  );

  if (error) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center gap-2 text-[12.5px] px-4 text-center">
        <div style={{ color: 'var(--ui-danger, #dc2626)' }}>无法加载白板：{error}</div>
      </div>
    );
  }

  if (!board) {
    return (
      <div
        className="h-full w-full flex items-center justify-center text-[12.5px]"
        style={{ color: 'var(--ui-ink-muted, #6f6d66)' }}
      >
        正在加载 Excalidraw 交互画板…
      </div>
    );
  }

  return (
    <ExcalidrawCanvasAdapter
      ref={canvasRef}
      boardId={board.id}
      initialScene={board.scene}
      isDark={isDark}
      locale={locale}
      onSceneDirty={handleSceneDirty}
    />
  );
};

/**
 * Imperatively mounts a full-featured interactive Excalidraw canvas inside
 * an embedded Markdown whiteboard card container.
 */
export function mountInlineExcalidraw(
  container: HTMLElement,
  options: InlineExcalidrawMountOptions
): InlineExcalidrawHandle {
  const root: Root = createRoot(container);
  let currentDark = options.isDark;
  let flushImpl: () => Promise<void> = async () => {};
  const locale = options.locale ?? 'zh-CN';

  const render = () => {
    root.render(
      <InlineWhiteboardLiveCanvas
        boardId={options.boardId}
        isDark={currentDark}
        locale={locale}
        onStatusChange={options.onStatusChange}
        onTitleLoaded={options.onTitleLoaded}
        registerFlush={(fn) => {
          flushImpl = fn;
        }}
      />
    );
  };

  render();

  return {
    flushSave: () => flushImpl(),
    setTheme: (nextDark: boolean) => {
      if (currentDark === nextDark) return;
      currentDark = nextDark;
      render();
    },
    dispose: () => {
      try {
        root.unmount();
      } catch {
        // Ignore unmount race
      }
    },
  };
}
