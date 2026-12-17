import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CircleNotch,
  CloudCheck,
  Copy,
  DownloadSimple,
  FileImage,
  FloppyDisk,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Shapes,
  Trash,
  UploadSimple,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { ExcalidrawCanvasAdapter } from './ExcalidrawCanvasAdapter';
import {
  downloadExcalidrawFile,
  parseExcalidrawFile,
  whiteboardApi,
} from './whiteboardApi';
import { bumpWhiteboardThumbnailVersion } from './whiteboardEmbed';
import type {
  WhiteboardCanvasHandle,
  WhiteboardDetail,
  WhiteboardSaveStatus,
  WhiteboardSceneData,
  WhiteboardSummary,
} from './types';

export interface WhiteboardStudioProps {
  isDark: boolean;
  hasActiveMarkdownDoc: boolean;
  initialBoardId?: string | null;
  returnDocTitle?: string | null;
  onExitToMarkdown: () => void;
  onInsertWhiteboardEmbed?: (board: { id: string; title: string }) => void;
  onInsertPngIntoMarkdown?: (blob: Blob, boardTitle: string) => Promise<void>;
}

const AUTOSAVE_DELAY_MS = 900;

function formatRelativeTime(ts: number, locale: 'zh-CN' | 'en' | 'ja'): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) {
    return locale === 'zh-CN' ? '刚刚' : locale === 'ja' ? 'たった今' : 'Just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return locale === 'zh-CN'
      ? `${diffMin} 分钟前`
      : locale === 'ja'
        ? `${diffMin} 分前`
        : `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return locale === 'zh-CN'
      ? `${diffHr} 小时前`
      : locale === 'ja'
        ? `${diffHr} 時間前`
        : `${diffHr}h ago`;
  }
  return new Date(ts).toLocaleDateString(locale === 'zh-CN' ? 'zh-CN' : locale === 'ja' ? 'ja-JP' : 'en-US');
}

export const WhiteboardStudio: React.FC<WhiteboardStudioProps> = ({
  isDark,
  hasActiveMarkdownDoc,
  initialBoardId = null,
  returnDocTitle = null,
  onExitToMarkdown,
  onInsertWhiteboardEmbed,
  onInsertPngIntoMarkdown,
}) => {
  const { locale } = useI18n();
  const pick = useCallback(
    (zh: string, en: string, ja: string) =>
      locale === 'zh-CN' ? zh : locale === 'ja' ? ja : en,
    [locale]
  );

  const [boards, setBoards] = useState<WhiteboardSummary[]>([]);
  const [storageBackend, setStorageBackend] = useState<'oss' | 'local'>('oss');
  const [loadingList, setLoadingList] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [activeBoard, setActiveBoard] = useState<WhiteboardDetail | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(Boolean(initialBoardId));
  const [saveStatus, setSaveStatus] = useState<WhiteboardSaveStatus>('saved');
  const [insertingPng, setInsertingPng] = useState(false);
  const [returningToDoc, setReturningToDoc] = useState(false);

  // Title editing (in canvas header or gallery card)
  const [editingHeaderTitle, setEditingHeaderTitle] = useState(false);
  const [headerTitleDraft, setHeaderTitleDraft] = useState('');
  const [renamingCardId, setRenamingCardId] = useState<string | null>(null);
  const [cardTitleDraft, setCardTitleDraft] = useState('');

  const canvasRef = useRef<WhiteboardCanvasHandle | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const pendingSceneRef = useRef<{
    boardId: string;
    scene: WhiteboardSceneData;
    version: number;
  } | null>(null);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeBoardRef = useRef<WhiteboardDetail | null>(null);
  activeBoardRef.current = activeBoard;

  const refreshList = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const data = await whiteboardApi.list();
      setBoards(data.boards);
      setStorageBackend(data.storageBackend);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load whiteboards');
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const flushPendingSave = useCallback(
    async (opts?: { keepalive?: boolean; withThumbnail?: boolean }) => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      const pending = pendingSceneRef.current;
      if (!pending) return;
      pendingSceneRef.current = null;

      setSaveStatus('saving');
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
        setBoards((prev) => {
          const summary: WhiteboardSummary = {
            id: saved.id,
            title: saved.title,
            version: saved.version,
            elementCount: saved.elementCount,
            hasThumbnail: saved.hasThumbnail,
            createdAt: saved.createdAt,
            updatedAt: saved.updatedAt,
          };
          const rest = prev.filter((b) => b.id !== saved.id);
          return [summary, ...rest];
        });
        setActiveBoard((prev) =>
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
        setSaveStatus(pendingSceneRef.current ? 'dirty' : 'saved');
      } catch (err) {
        // Restore pending payload so next retry can persist it
        if (!pendingSceneRef.current) {
          pendingSceneRef.current = pending;
        }
        setSaveStatus('error');
        if (!opts?.keepalive) {
          toast.error(
            err instanceof Error
              ? err.message
              : pick('白板保存失败', 'Failed to save whiteboard', '保存に失敗しました')
          );
        }
      }
    },
    [pick]
  );

  // Flush unsaved canvas strokes on pagehide/unmount
  useEffect(() => {
    const onPageHide = () => {
      if (pendingSceneRef.current) {
        void flushPendingSave({ keepalive: true, withThumbnail: false });
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      if (pendingSceneRef.current) {
        void flushPendingSave({ keepalive: true, withThumbnail: false });
      }
    };
  }, [flushPendingSave]);

  // Keyboard Cmd/Ctrl+S manual save inside whiteboard view
  useEffect(() => {
    if (!activeBoard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        const snap = canvasRef.current?.getSceneSnapshot();
        if (snap && activeBoardRef.current) {
          pendingSceneRef.current = {
            boardId: activeBoardRef.current.id,
            scene: snap,
            version: activeBoardRef.current.version,
          };
        }
        void flushPendingSave({ withThumbnail: true });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeBoard, flushPendingSave]);

  const handleOpenBoard = useCallback(
    async (id: string) => {
      if (pendingSceneRef.current) {
        await flushPendingSave({ withThumbnail: true });
      }
      setLoadingBoard(true);
      setError(null);
      try {
        const detail = await whiteboardApi.get(id);
        setActiveBoard(detail);
        setSaveStatus('saved');
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : pick('加载白板失败', 'Failed to open whiteboard', '読み込みに失敗しました')
        );
      } finally {
        setLoadingBoard(false);
      }
    },
    [flushPendingSave, pick]
  );

  // Auto-open specific board directly when launched from an inline Markdown whiteboard card
  const openedInitialRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialBoardId) {
      openedInitialRef.current = null;
      return;
    }
    if (openedInitialRef.current === initialBoardId) return;
    openedInitialRef.current = initialBoardId;
    void handleOpenBoard(initialBoardId);
  }, [initialBoardId, handleOpenBoard]);

  const handleReturnToMarkdown = useCallback(async () => {
    if (returningToDoc) return;
    setReturningToDoc(true);
    try {
      const cur = activeBoardRef.current;
      if (cur && pendingSceneRef.current) {
        await flushPendingSave({ withThumbnail: true });
      }
      if (cur) {
        bumpWhiteboardThumbnailVersion(cur.id, undefined, cur.title);
      }
    } finally {
      setReturningToDoc(false);
      onExitToMarkdown();
    }
  }, [flushPendingSave, onExitToMarkdown, returningToDoc]);

  const handleEmbedInMarkdown = useCallback(async () => {
    if (!activeBoard || !onInsertWhiteboardEmbed || returningToDoc) return;
    setReturningToDoc(true);
    try {
      if (pendingSceneRef.current) {
        await flushPendingSave({ withThumbnail: true });
      }
      bumpWhiteboardThumbnailVersion(activeBoard.id, undefined, activeBoard.title);
      onInsertWhiteboardEmbed({ id: activeBoard.id, title: activeBoard.title });
    } finally {
      setReturningToDoc(false);
    }
  }, [activeBoard, flushPendingSave, onInsertWhiteboardEmbed, returningToDoc]);

  const handleBackToGallery = useCallback(async () => {
    if (pendingSceneRef.current) {
      await flushPendingSave({ withThumbnail: true });
    }
    setActiveBoard(null);
    setEditingHeaderTitle(false);
  }, [flushPendingSave]);

  const handleCreateBoard = useCallback(
    async (initial?: { title?: string; scene?: WhiteboardSceneData }) => {
      if (pendingSceneRef.current) {
        await flushPendingSave({ withThumbnail: true });
      }
      const defaultTitle =
        initial?.title ||
        pick(
          `未命名白板 ${boards.length + 1}`,
          `Untitled Whiteboard ${boards.length + 1}`,
          `無題のホワイトボード ${boards.length + 1}`
        );
      try {
        const created = await whiteboardApi.create({
          title: defaultTitle,
          scene: initial?.scene,
        });
        setBoards((prev) => [
          {
            id: created.id,
            title: created.title,
            version: created.version,
            elementCount: created.elementCount,
            hasThumbnail: created.hasThumbnail,
            createdAt: created.createdAt,
            updatedAt: created.updatedAt,
          },
          ...prev,
        ]);
        setActiveBoard(created);
        setSaveStatus('saved');
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : pick('创建白板失败', 'Failed to create whiteboard', '作成に失敗しました')
        );
      }
    },
    [boards.length, flushPendingSave, pick]
  );

  const handleImportFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const parsed = await parseExcalidrawFile(file);
        await handleCreateBoard(parsed);
        toast.success(
          pick(
            `已导入白板「${parsed.title}」并同步至云端`,
            `Imported "${parsed.title}" to cloud storage`,
            `「${parsed.title}」をインポートしました`
          )
        );
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : pick('无法解析 .excalidraw 文件', 'Invalid .excalidraw file', '無効なファイルです')
        );
      }
    },
    [handleCreateBoard, pick]
  );

  const handleSceneDirty = useCallback(
    (scene: WhiteboardSceneData, elementCount: number) => {
      const cur = activeBoardRef.current;
      if (!cur) return;
      pendingSceneRef.current = {
        boardId: cur.id,
        scene,
        version: cur.version,
      };
      setSaveStatus('dirty');
      setBoards((prev) =>
        prev.map((b) =>
          b.id === cur.id ? { ...b, elementCount, updatedAt: Date.now() } : b
        )
      );
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }
      autosaveTimerRef.current = setTimeout(() => {
        void flushPendingSave({ withThumbnail: true });
      }, AUTOSAVE_DELAY_MS);
    },
    [flushPendingSave]
  );

  const handleRenameBoard = useCallback(
    async (id: string, nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed) return;
      try {
        const updated = await whiteboardApi.rename(id, trimmed);
        setBoards((prev) => prev.map((b) => (b.id === id ? updated : b)));
        setActiveBoard((prev) =>
          prev && prev.id === id ? { ...prev, title: updated.title, version: updated.version } : prev
        );
        bumpWhiteboardThumbnailVersion(updated.id, updated.version, updated.title);
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : pick('重命名失败', 'Rename failed', '名前変更に失敗しました')
        );
      }
    },
    [pick]
  );

  const handleDuplicateBoard = useCallback(
    async (id: string) => {
      try {
        const copy = await whiteboardApi.duplicate(id);
        setBoards((prev) => [
          {
            id: copy.id,
            title: copy.title,
            version: copy.version,
            elementCount: copy.elementCount,
            hasThumbnail: copy.hasThumbnail,
            createdAt: copy.createdAt,
            updatedAt: copy.updatedAt,
          },
          ...prev,
        ]);
        toast.success(pick(`已创建副本「${copy.title}」`, `Duplicated "${copy.title}"`, '複製しました'));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Duplicate failed');
      }
    },
    [pick]
  );

  const handleDeleteBoard = useCallback(
    async (board: WhiteboardSummary) => {
      const confirmed = window.confirm(
        pick(
          `确定永久删除白板「${board.title}」吗？（将同时从 OSS 移除，不可恢复）`,
          `Permanently delete whiteboard "${board.title}" from cloud storage?`,
          `ホワイトボード「${board.title}」を削除しますか？`
        )
      );
      if (!confirmed) return;
      try {
        await whiteboardApi.remove(board.id);
        setBoards((prev) => prev.filter((b) => b.id !== board.id));
        if (activeBoardRef.current?.id === board.id) {
          pendingSceneRef.current = null;
          setActiveBoard(null);
        }
        toast.success(pick('已删除白板', 'Whiteboard deleted', '削除しました'));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Delete failed');
      }
    },
    [pick]
  );

  const handleDownloadActive = useCallback(async () => {
    if (!activeBoard) return;
    const snap = canvasRef.current?.getSceneSnapshot() ?? activeBoard.scene;
    downloadExcalidrawFile(activeBoard.title, snap);
  }, [activeBoard]);

  const handleDownloadFromGallery = useCallback(
    async (summary: WhiteboardSummary) => {
      try {
        const full = await whiteboardApi.get(summary.id);
        downloadExcalidrawFile(full.title, full.scene);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Download failed');
      }
    },
    []
  );

  const handleExportPng = useCallback(async () => {
    if (!activeBoard || !canvasRef.current) return;
    const blob = await canvasRef.current.exportPngBlob();
    if (!blob) {
      toast.info(pick('画布为空，先画点内容再导出 PNG', 'Canvas is empty', 'キャンバスが空です'));
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeBoard.title.replace(/[\\/:*?"<>|]+/g, '-') || 'whiteboard'}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [activeBoard, pick]);

  const handleInsertIntoMarkdown = useCallback(async () => {
    if (!activeBoard || !canvasRef.current || !onInsertPngIntoMarkdown || insertingPng) return;
    setInsertingPng(true);
    try {
      await flushPendingSave({ withThumbnail: true });
      const blob = await canvasRef.current.exportPngBlob();
      if (!blob) {
        toast.info(pick('画布为空，先画点内容再插入笔记', 'Canvas is empty', 'キャンバスが空です'));
        return;
      }
      await onInsertPngIntoMarkdown(blob, activeBoard.title);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : pick('插入图片失败', 'Failed to insert image', '挿入に失敗しました')
      );
    } finally {
      setInsertingPng(false);
    }
  }, [activeBoard, flushPendingSave, insertingPng, onInsertPngIntoMarkdown, pick]);

  const filteredBoards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return boards;
    return boards.filter((b) => b.title.toLowerCase().includes(q));
  }, [boards, searchQuery]);

  // Direct-launch loading state (when opening an embedded whiteboard from Markdown)
  if (loadingBoard && initialBoardId && !activeBoard) {
    return (
      <div
        className="flex-1 min-h-0 flex items-center justify-center gap-2.5 text-[13px]"
        style={{ backgroundColor: 'var(--ui-bg)', color: 'var(--ui-ink-muted)' }}
      >
        <CircleNotch size={16} weight="bold" className="animate-spin" />
        <span>{pick('正在打开白板…', 'Opening whiteboard…', 'ホワイトボードを開いています…')}</span>
      </div>
    );
  }

  // =========================================================================
  // VIEW A: Full-Bleed Excalidraw Canvas View
  // =========================================================================
  if (activeBoard) {
    const isEditingEmbeddedFromDoc = Boolean(
      returnDocTitle && initialBoardId && activeBoard.id === initialBoardId
    );
    return (
      <div
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--ui-bg)' }}
      >
        {/* Editorial Canvas Sub-Header */}
        <div
          className="h-[44px] shrink-0 px-3 flex items-center justify-between gap-2 border-b select-none"
          style={{
            backgroundColor: 'var(--ui-surface-bar)',
            borderColor: 'var(--ui-border-subtle)',
          }}
        >
          {/* Left: Return to Note (if entered from doc) + Gallery + Editable Title */}
          <div className="flex items-center gap-2 min-w-0">
            {returnDocTitle ? (
              <button
                type="button"
                disabled={returningToDoc}
                onClick={() => void handleReturnToMarkdown()}
                className="om-cta-pill h-[28px] px-3 text-[12px] shrink-0 max-w-[220px]"
                title={pick(
                  `保存并返回笔记「${returnDocTitle}」`,
                  `Save and return to "${returnDocTitle}"`,
                  `保存して「${returnDocTitle}」へ戻る`
                )}
              >
                {returningToDoc ? (
                  <CircleNotch size={13} weight="bold" className="animate-spin shrink-0" />
                ) : (
                  <ArrowLeft size={13} weight="bold" className="shrink-0" />
                )}
                <span className="truncate">
                  {pick(`返回「${returnDocTitle}」`, `Back to ${returnDocTitle}`, `${returnDocTitle} へ戻る`)}
                </span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => void handleBackToGallery()}
              className="om-secondary-pill h-[28px] px-3 text-[12px] shrink-0"
              title={pick('返回白板列表', 'Back to Whiteboards', '一覧へ戻る')}
            >
              {!returnDocTitle ? <ArrowLeft size={13} weight="bold" /> : null}
              <span className="hidden sm:inline">{pick('白板列表', 'Boards', '一覧')}</span>
            </button>

            <span
              className="h-3.5 w-px shrink-0"
              style={{ backgroundColor: 'var(--ui-border)' }}
            />

            {editingHeaderTitle ? (
              <input
                type="text"
                autoFocus
                value={headerTitleDraft}
                onChange={(e) => setHeaderTitleDraft(e.target.value)}
                onBlur={() => {
                  setEditingHeaderTitle(false);
                  if (headerTitleDraft.trim() && headerTitleDraft.trim() !== activeBoard.title) {
                    void handleRenameBoard(activeBoard.id, headerTitleDraft);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') {
                    setEditingHeaderTitle(false);
                    if (headerTitleDraft.trim() && headerTitleDraft.trim() !== activeBoard.title) {
                      void handleRenameBoard(activeBoard.id, headerTitleDraft);
                    }
                  } else if (e.key === 'Escape') {
                    setEditingHeaderTitle(false);
                  }
                }}
                className="h-[28px] px-2.5 rounded-[8px] border text-[13px] font-semibold outline-none w-52 sm:w-64"
                style={{
                  backgroundColor: 'var(--ui-surface-elevated)',
                  borderColor: 'var(--ui-ink)',
                  color: 'var(--ui-ink)',
                }}
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  setHeaderTitleDraft(activeBoard.title);
                  setEditingHeaderTitle(true);
                }}
                className="om-nav-trigger h-[28px] px-2.5 text-[13px] font-semibold truncate max-w-[240px] gap-1.5"
                title={pick('点击重命名白板', 'Click to rename whiteboard', 'クリックして名前変更')}
              >
                <Shapes size={14} weight="duotone" className="shrink-0 opacity-75" />
                <span className="truncate">{activeBoard.title}</span>
              </button>
            )}
          </div>

          {/* Right: Sync Status + Manual Save + Export + Insert to Markdown */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const snap = canvasRef.current?.getSceneSnapshot();
                if (snap) {
                  pendingSceneRef.current = {
                    boardId: activeBoard.id,
                    scene: snap,
                    version: activeBoard.version,
                  };
                }
                void flushPendingSave({ withThumbnail: true });
              }}
              className="om-secondary-pill h-[28px] px-2.5 text-[11.5px]"
              title={pick('立即保存到云端 (⌘S)', 'Save to cloud now (⌘S)', '今すぐ保存 (⌘S)')}
            >
              {saveStatus === 'saving' ? (
                <CircleNotch size={13} weight="bold" className="animate-spin" />
              ) : saveStatus === 'error' ? (
                <WarningCircle size={13} weight="duotone" style={{ color: 'var(--ui-danger)' }} />
              ) : saveStatus === 'dirty' ? (
                <FloppyDisk size={13} weight="duotone" />
              ) : (
                <CloudCheck size={13} weight="duotone" style={{ color: 'var(--ui-success)' }} />
              )}
              <span className="hidden md:inline">
                {saveStatus === 'saving'
                  ? pick('保存中…', 'Saving…', '保存中…')
                  : saveStatus === 'error'
                    ? pick('重试保存', 'Retry Save', '再試行')
                    : saveStatus === 'dirty'
                      ? pick('保存中待同步', 'Unsaved', '未保存')
                      : storageBackend === 'oss'
                        ? pick('OSS 已同步', 'OSS Synced', 'OSS 同期済')
                        : pick('已保存', 'Saved', '保存済')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleDownloadActive()}
              className="om-secondary-pill h-[28px] px-2.5 text-[11.5px]"
              title={pick('下载标准 .excalidraw 源文件', 'Export .excalidraw file', '.excalidraw を保存')}
            >
              <DownloadSimple size={13} weight="regular" />
              <span className="hidden lg:inline">.excalidraw</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportPng()}
              className="om-secondary-pill h-[28px] px-2.5 text-[11.5px]"
              title={pick('导出高清 PNG 图片', 'Export PNG image', 'PNG で書き出し')}
            >
              <FileImage size={13} weight="regular" />
              <span className="hidden lg:inline">PNG</span>
            </button>

            {hasActiveMarkdownDoc && onInsertPngIntoMarkdown ? (
              <button
                type="button"
                disabled={insertingPng}
                onClick={() => void handleInsertIntoMarkdown()}
                className="om-secondary-pill h-[28px] px-2.5 text-[11.5px]"
                title={pick(
                  '导出高清 PNG 静态图片并插入当前光标位置',
                  'Render PNG snapshot and insert at cursor',
                  'PNG 画像としてカーソル位置に挿入'
                )}
              >
                {insertingPng ? (
                  <CircleNotch size={13} weight="bold" className="animate-spin" />
                ) : (
                  <FileImage size={13} weight="regular" />
                )}
                <span className="hidden sm:inline">
                  {pick('插入 PNG', 'Insert PNG', 'PNG 挿入')}
                </span>
              </button>
            ) : null}

            {isEditingEmbeddedFromDoc ? (
              <button
                type="button"
                disabled={returningToDoc}
                onClick={() => void handleReturnToMarkdown()}
                className="om-cta-pill h-[28px] px-3 text-[11.5px]"
                title={pick(
                  '保存画板并返回当前 Markdown 文档',
                  'Save whiteboard and return to Markdown note',
                  '保存してノートに戻る'
                )}
              >
                {returningToDoc ? (
                  <CircleNotch size={13} weight="bold" className="animate-spin" />
                ) : (
                  <Check size={13} weight="bold" />
                )}
                <span>{pick('完成并返回', 'Done', '完了')}</span>
              </button>
            ) : hasActiveMarkdownDoc && onInsertWhiteboardEmbed ? (
              <button
                type="button"
                disabled={returningToDoc}
                onClick={() => void handleEmbedInMarkdown()}
                className="om-cta-pill h-[28px] px-3 text-[11.5px]"
                title={pick(
                  '在当前光标位置嵌入可点击编辑的白板卡片',
                  'Embed interactive whiteboard card at cursor',
                  'カーソル位置にインタラクティブ白板を埋め込む'
                )}
              >
                {returningToDoc ? (
                  <CircleNotch size={13} weight="bold" className="animate-spin" />
                ) : (
                  <Shapes size={13} weight="bold" />
                )}
                <span>{pick('嵌入当前光标', 'Embed at Cursor', 'カーソルに埋め込む')}</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Full-Bleed Excalidraw Canvas */}
        <div className="flex-1 min-h-0 relative">
          <ExcalidrawCanvasAdapter
            ref={canvasRef}
            boardId={activeBoard.id}
            initialScene={activeBoard.scene}
            isDark={isDark}
            locale={locale}
            onSceneDirty={handleSceneDirty}
          />
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW B: Whiteboard Gallery / Library (Independent OSS Space)
  // =========================================================================
  return (
    <div
      className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10"
      style={{
        backgroundColor: 'var(--ui-bg)',
        color: 'var(--ui-ink-body)',
      }}
    >
      <input
        ref={importInputRef}
        type="file"
        accept=".excalidraw,.json,application/json"
        className="hidden"
        onChange={(e) => void handleImportFile(e)}
      />

      <div className="max-w-[1040px] mx-auto space-y-7 pb-12">
        {/* Editorial Studio Header */}
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5">
              <span
                className="om-brand-mark w-8 h-8 rounded-[10px]"
                aria-hidden="true"
              >
                <Shapes size={17} weight="bold" />
              </span>
              <h1
                className="text-[26px] sm:text-[30px] font-bold tracking-[-0.03em] leading-none"
                style={{ color: 'var(--ui-ink)', fontFamily: 'var(--font-ui-display)' }}
              >
                {pick('Excalidraw 白板空间', 'Excalidraw Studio', 'Excalidraw ホワイトボード')}
              </h1>
              <span
                className="text-[11px] font-medium px-2.5 py-0.5 rounded-full"
                style={{
                  backgroundColor: 'var(--ui-chip-bg)',
                  color: 'var(--ui-chip-fg)',
                }}
              >
                {storageBackend === 'oss'
                  ? pick('OSS 独立存储', 'Isolated OSS Storage', 'OSS 独立保存')
                  : pick('本地独立存储', 'Isolated Local Storage', 'ローカル独立保存')}
              </span>
            </div>
            <p className="text-[13px]" style={{ color: 'var(--ui-ink-muted)' }}>
              {pick(
                '与 Markdown 笔记完全隔离存储，采用标准 .excalidraw 格式，支持云端自动同步与一键插入笔记。',
                'Stored separately from Markdown notes in standard .excalidraw v2 format with automatic cloud OSS sync.',
                'Markdown ノートと分離して標準 .excalidraw 形式で OSS に自動保存されます。'
              )}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={onExitToMarkdown}
              className="om-secondary-pill h-[36px] px-3.5 text-[12.5px]"
            >
              <ArrowLeft size={13} weight="bold" />
              <span>{pick('返回文档', 'Notes', 'ノートへ')}</span>
            </button>

            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="om-secondary-pill h-[36px] px-4 text-[12.5px]"
            >
              <UploadSimple size={14} weight="regular" />
              <span>{pick('导入 .excalidraw', 'Import .excalidraw', 'インポート')}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCreateBoard()}
              className="om-cta-pill h-[36px] px-4.5 text-[12.5px]"
            >
              <Plus size={14} weight="bold" />
              <span>{pick('新建白板', 'New Whiteboard', '新規ボード')}</span>
            </button>
          </div>
        </header>

        {/* Search Strip */}
        {boards.length > 0 ? (
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div
              className="flex items-center gap-2 px-3.5 h-[36px] w-full sm:w-[320px] rounded-full border transition-all focus-within:border-[var(--ui-border-strong)] focus-within:bg-[var(--ui-surface-elevated)]"
              style={{
                backgroundColor: 'var(--ui-surface-subtle)',
                borderColor: 'transparent',
              }}
            >
              <MagnifyingGlass size={14} style={{ color: 'var(--ui-ink-muted)' }} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={pick('搜索白板名称…', 'Search whiteboards…', 'ボードを検索…')}
                className="flex-1 min-w-0 bg-transparent text-[13px] outline-none"
                style={{ color: 'var(--ui-ink)' }}
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="om-icon-btn w-5 h-5"
                >
                  <X size={11} weight="bold" />
                </button>
              ) : null}
            </div>

            <span className="text-[12px] tabular-nums" style={{ color: 'var(--ui-ink-muted)' }}>
              {pick(
                `共 ${filteredBoards.length} 张白板`,
                `${filteredBoards.length} whiteboard${filteredBoards.length === 1 ? '' : 's'}`,
                `全 ${filteredBoards.length} 件`
              )}
            </span>
          </div>
        ) : null}

        {error ? (
          <div
            className="p-3.5 rounded-2xl border text-[13px] flex items-center gap-2"
            style={{
              backgroundColor: 'var(--ui-danger-soft)',
              borderColor: 'var(--ui-danger)',
              color: 'var(--ui-ink)',
            }}
          >
            <WarningCircle size={16} weight="duotone" style={{ color: 'var(--ui-danger)' }} />
            <span>{error}</span>
          </div>
        ) : null}

        {/* Loading State */}
        {loadingList || loadingBoard ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((k) => (
              <div
                key={k}
                className="h-[220px] rounded-[18px] border animate-pulse"
                style={{
                  backgroundColor: 'var(--ui-surface-rail)',
                  borderColor: 'var(--ui-border-subtle)',
                }}
              />
            ))}
          </div>
        ) : filteredBoards.length === 0 ? (
          /* Editorial Empty State */
          <div
            className="rounded-[24px] border py-16 px-6 flex flex-col items-center text-center gap-4"
            style={{
              backgroundColor: 'var(--ui-surface-rail)',
              borderColor: 'var(--ui-border)',
            }}
          >
            <span className="om-brand-mark w-12 h-12 rounded-[14px]">
              <Shapes size={24} weight="bold" />
            </span>
            <div className="space-y-1.5 max-w-[420px]">
              <h2
                className="text-[18px] font-semibold tracking-[-0.02em]"
                style={{ color: 'var(--ui-ink)' }}
              >
                {searchQuery
                  ? pick('未找到匹配的白板', 'No matching whiteboards', '一致するボードがありません')
                  : pick('还没有 Excalidraw 白板', 'Your Excalidraw Space is Empty', 'まだホワイトボードがありません')}
              </h2>
              <p className="text-[13px]" style={{ color: 'var(--ui-ink-muted)' }}>
                {searchQuery
                  ? pick('尝试更换关键词或清除筛选条件。', 'Try a different keyword.', '別のキーワードをお試しください。')
                  : pick(
                      '绘制系统架构图、流程图与思维草图，独立保存在你的云端 OSS 空间，随时导出或嵌入 Markdown 文档。',
                      'Sketch architecture diagrams, flows, and visual ideas in your private OSS whiteboard space.',
                      'アーキテクチャ図やアイデアを専用の OSS ホワイトボード空間に保存できます。'
                    )}
              </p>
            </div>
            {!searchQuery ? (
              <div className="flex items-center gap-2.5 pt-1 flex-wrap justify-center">
                <button
                  type="button"
                  onClick={() => void handleCreateBoard()}
                  className="om-cta-pill h-[38px] px-5 text-[13px]"
                >
                  <Plus size={15} weight="bold" />
                  <span>{pick('新建第一张白板', 'Create First Whiteboard', '最初のボードを作成')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="om-secondary-pill h-[38px] px-4.5 text-[13px]"
                >
                  <UploadSimple size={14} />
                  <span>{pick('导入 .excalidraw', 'Import .excalidraw', 'インポート')}</span>
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          /* Visual Board Card Grid */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredBoards.map((board) => {
              const isRenaming = renamingCardId === board.id;
              return (
                <div
                  key={board.id}
                  onClick={() => {
                    if (!isRenaming) void handleOpenBoard(board.id);
                  }}
                  className="om-card-interactive group rounded-[18px] border overflow-hidden cursor-pointer flex flex-col"
                  style={{
                    backgroundColor: 'var(--ui-surface-elevated)',
                    borderColor: 'var(--ui-border)',
                  }}
                >
                  {/* 16:10 Preview Thumbnail Surface */}
                  <div
                    className="relative aspect-[16/10] w-full flex items-center justify-center overflow-hidden border-b"
                    style={{
                      backgroundColor: isDark ? '#25292e' : '#faf9f6',
                      borderColor: 'var(--ui-border-subtle)',
                      backgroundImage:
                        'radial-gradient(circle, var(--ui-border) 1px, transparent 1px)',
                      backgroundSize: '16px 16px',
                    }}
                  >
                    {board.hasThumbnail ? (
                      <img
                        src={whiteboardApi.thumbnailUrl(board.id, board.version)}
                        alt={board.title}
                        loading="lazy"
                        className="w-full h-full object-contain p-3 transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    ) : (
                      <div
                        className="flex flex-col items-center gap-1.5 opacity-45"
                        style={{ color: 'var(--ui-ink-muted)' }}
                      >
                        <Shapes size={28} weight="duotone" />
                        <span className="text-[11px]">
                          {board.elementCount > 0
                            ? pick(`${board.elementCount} 个元素`, `${board.elementCount} elements`, `${board.elementCount} 要素`)
                            : pick('空白画布', 'Empty canvas', '空のキャンバス')}
                        </span>
                      </div>
                    )}

                    {/* Floating Hover Quick Actions */}
                    <div
                      className="absolute top-2.5 right-2.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150 p-1 rounded-full border shadow-sm"
                      style={{
                        backgroundColor: 'var(--ui-surface-elevated)',
                        borderColor: 'var(--ui-border)',
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingCardId(board.id);
                          setCardTitleDraft(board.title);
                        }}
                        className="om-icon-btn w-6 h-6"
                        title={pick('重命名', 'Rename', '名前変更')}
                      >
                        <PencilSimple size={12.5} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDuplicateBoard(board.id)}
                        className="om-icon-btn w-6 h-6"
                        title={pick('复制副本', 'Duplicate', '複製')}
                      >
                        <Copy size={12.5} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadFromGallery(board)}
                        className="om-icon-btn w-6 h-6"
                        title={pick('下载 .excalidraw', 'Download .excalidraw', 'ダウンロード')}
                      >
                        <DownloadSimple size={12.5} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteBoard(board)}
                        className="om-icon-btn w-6 h-6"
                        style={{ color: 'var(--ui-danger)' }}
                        title={pick('删除白板', 'Delete', '削除')}
                      >
                        <Trash size={12.5} />
                      </button>
                    </div>
                  </div>

                  {/* Card Meta Footer */}
                  <div className="p-3.5 flex flex-col gap-1">
                    {isRenaming ? (
                      <input
                        type="text"
                        autoFocus
                        value={cardTitleDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setCardTitleDraft(e.target.value)}
                        onBlur={() => {
                          setRenamingCardId(null);
                          if (cardTitleDraft.trim() && cardTitleDraft.trim() !== board.title) {
                            void handleRenameBoard(board.id, cardTitleDraft);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                          if (e.key === 'Enter') {
                            setRenamingCardId(null);
                            if (cardTitleDraft.trim() && cardTitleDraft.trim() !== board.title) {
                              void handleRenameBoard(board.id, cardTitleDraft);
                            }
                          } else if (e.key === 'Escape') {
                            setRenamingCardId(null);
                          }
                        }}
                        className="h-[26px] px-2 rounded-[6px] border text-[13px] font-semibold outline-none w-full"
                        style={{
                          backgroundColor: 'var(--ui-bg)',
                          borderColor: 'var(--ui-ink)',
                          color: 'var(--ui-ink)',
                        }}
                      />
                    ) : (
                      <div
                        className="text-[14px] font-semibold truncate tracking-[-0.01em]"
                        style={{ color: 'var(--ui-ink)' }}
                      >
                        {board.title}
                      </div>
                    )}

                    <div
                      className="flex items-center justify-between text-[11.5px] tabular-nums"
                      style={{ color: 'var(--ui-ink-muted)' }}
                    >
                      <span>
                        {pick(
                          `${board.elementCount} 个元素`,
                          `${board.elementCount} element${board.elementCount === 1 ? '' : 's'}`,
                          `${board.elementCount} 要素`
                        )}
                      </span>
                      <span>{formatRelativeTime(board.updatedAt, locale)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default WhiteboardStudio;
