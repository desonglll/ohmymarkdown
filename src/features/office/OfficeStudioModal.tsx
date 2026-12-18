import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  DownloadSimple,
  FloppyDisk,
  SpinnerGap,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { formatFileSize } from '@/utils/mediaUpload';
import {
  getOfficeMeta,
  getOfficeMimeType,
  type OfficeFileFormat,
  type OfficeKind,
} from './officeEmbed';
import {
  fetchOfficeArrayBuffer,
  saveOfficeBytesToOss,
  triggerBlobDownload,
} from './officeStorage';
import type { OfficeStudioEditorHandle } from './WordEditorStudio';

const WordEditorStudio = lazy(() =>
  import('./WordEditorStudio').then((m) => ({ default: m.WordEditorStudio }))
);
const ExcelEditorStudio = lazy(() =>
  import('./ExcelEditorStudio').then((m) => ({ default: m.ExcelEditorStudio }))
);
const PptxEditorStudio = lazy(() =>
  import('./PptxEditorStudio').then((m) => ({ default: m.PptxEditorStudio }))
);

export interface OfficeEditRequest {
  kind: OfficeKind;
  format: OfficeFileFormat;
  url: string;
  title: string;
  sizeLabel: string | null;
  lineNumber?: number;
}

export interface OfficeSavedPayload {
  oldUrl: string;
  newUrl: string;
  filename: string;
  sizeBytes: number;
  lineNumber?: number;
}

export interface OfficeStudioModalProps {
  request: OfficeEditRequest | null;
  isDark: boolean;
  locale: string;
  fallbackUpload?: (blob: File | Blob, name?: string) => Promise<string>;
  onSaved: (payload: OfficeSavedPayload) => void;
  onClose: () => void;
}

export const OfficeStudioModal: React.FC<OfficeStudioModalProps> = ({
  request,
  isDark,
  locale,
  fallbackUpload,
  onSaved,
  onClose,
}) => {
  const editorRef = useRef<OfficeStudioEditorHandle>(null);
  const currentUrlRef = useRef<string>('');
  const currentLineRef = useRef<number | undefined>(undefined);

  const [buffer, setBuffer] = useState<ArrayBuffer | null>(null);
  const [loadStatus, setLoadStatus] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const activeKind = request?.kind ?? 'word';
  const meta = getOfficeMeta(activeKind);

  // Resolve target save filename & MIME (CSV upgrades to XLSX when edited in Univer to keep styles/formulas)
  const getSaveTarget = useCallback((req: OfficeEditRequest) => {
    if (req.format === 'csv') {
      const base = req.title.replace(/\.csv$/i, '') || 'spreadsheet';
      return {
        filename: `${base}.xlsx`,
        mimeType: getOfficeMimeType('xlsx'),
      };
    }
    const ext = meta.defaultExt;
    const filename = req.title.toLowerCase().endsWith(`.${ext}`)
      ? req.title
      : `${req.title}.${ext}`;
    return {
      filename,
      mimeType: getOfficeMimeType(ext),
    };
  }, [meta.defaultExt]);

  useEffect(() => {
    if (!request) {
      setBuffer(null);
      setLoadStatus(null);
      setErrorText(null);
      setDirty(false);
      setSaving(false);
      setJustSaved(false);
      setConfirmClose(false);
      return;
    }

    currentUrlRef.current = request.url;
    currentLineRef.current = request.lineNumber;

    let cancelled = false;
    setBuffer(null);
    setErrorText(null);
    setDirty(false);
    setJustSaved(false);
    setConfirmClose(false);
    setLoadStatus(`正在加载「${request.title}」…`);

    fetchOfficeArrayBuffer(request.url, ({ loadedBytes, totalBytes }) => {
      if (cancelled) return;
      if (totalBytes && totalBytes > 0) {
        const pct = Math.min(99, Math.round((loadedBytes / totalBytes) * 100));
        setLoadStatus(
          `正在拉取 ${formatFileSize(loadedBytes)} / ${formatFileSize(totalBytes)} (${pct}%)`
        );
      } else {
        setLoadStatus(`正在拉取 ${formatFileSize(loadedBytes)}…`);
      }
    })
      .then((buf) => {
        if (cancelled) return;
        setBuffer(buf);
        setLoadStatus(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadStatus(null);
        setErrorText(err instanceof Error ? err.message : '加载文件失败');
      });

    return () => {
      cancelled = true;
    };
  }, [request]);

  const persistBytes = useCallback(
    async (bytes: ArrayBuffer) => {
      if (!request || saving) return;
      setSaving(true);
      setErrorText(null);
      try {
        const { filename, mimeType } = getSaveTarget(request);
        const saved = await saveOfficeBytesToOss(bytes, filename, mimeType, fallbackUpload);
        const oldUrl = currentUrlRef.current || request.url;
        currentUrlRef.current = saved.url;
        setDirty(false);
        setJustSaved(true);
        window.setTimeout(() => setJustSaved(false), 2200);
        onSaved({
          oldUrl,
          newUrl: saved.url,
          filename: saved.filename,
          sizeBytes: saved.sizeBytes,
          lineNumber: currentLineRef.current,
        });
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : '保存到云端失败，请重试');
      } finally {
        setSaving(false);
      }
    },
    [request, saving, getSaveTarget, fallbackUpload, onSaved]
  );

  const handleSaveClick = useCallback(async () => {
    if (!request || saving || !editorRef.current) return;
    setSaving(true);
    setErrorText(null);
    try {
      const exported = await editorRef.current.exportBytes();
      if (!exported) {
        setSaving(false);
        return;
      }
      const { filename, mimeType } = getSaveTarget(request);
      const saved = await saveOfficeBytesToOss(exported, filename, mimeType, fallbackUpload);
      const oldUrl = currentUrlRef.current || request.url;
      currentUrlRef.current = saved.url;
      setDirty(false);
      setJustSaved(true);
      window.setTimeout(() => setJustSaved(false), 2200);
      onSaved({
        oldUrl,
        newUrl: saved.url,
        filename: saved.filename,
        sizeBytes: saved.sizeBytes,
        lineNumber: currentLineRef.current,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : '保存文件失败，请重试');
    } finally {
      setSaving(false);
    }
  }, [request, saving, getSaveTarget, fallbackUpload, onSaved]);

  const handleDownloadLocal = useCallback(async () => {
    if (!request) return;
    const { filename, mimeType } = getSaveTarget(request);
    try {
      const exported = await editorRef.current?.exportBytes();
      if (exported) {
        triggerBlobDownload(exported, filename, mimeType);
        return;
      }
    } catch {
      // Fallback to original loaded buffer below
    }
    if (buffer) {
      triggerBlobDownload(buffer, filename, mimeType);
    }
  }, [request, buffer, getSaveTarget]);

  const handleAttemptClose = useCallback(() => {
    if (saving) return;
    if (dirty && !confirmClose) {
      setConfirmClose(true);
      return;
    }
    onClose();
  }, [saving, dirty, confirmClose, onClose]);

  // Global Cmd/Ctrl+S save shortcut while Office Studio is open
  useEffect(() => {
    if (!request) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        e.stopPropagation();
        void handleSaveClick();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [request, handleSaveClick]);

  if (!request) return null;

  return (
    <div
      className="om-animate-fullscreen-enter fixed inset-0 z-[10060] flex flex-col"
      style={{
        backgroundColor: isDark ? '#121418' : '#f7f8fa',
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`在线编辑 ${request.title}`}
    >
      {/* Unified Studio Header */}
      <header
        className="h-12 px-4 flex items-center justify-between gap-3 border-b shrink-0"
        style={{
          backgroundColor: isDark ? '#181b21' : '#ffffff',
          borderColor: isDark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.09)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-6 h-6 rounded-md inline-flex items-center justify-center text-[12px] font-bold text-white shrink-0 shadow-xs"
            style={{ backgroundColor: meta.color }}
          >
            {meta.letter}
          </span>
          <span
            className="text-[13.5px] font-semibold truncate"
            style={{ color: isDark ? '#f1f5f9' : '#0f172a' }}
            title={request.title}
          >
            {request.title}
          </span>
          <span
            className="text-[11px] px-2 py-0.5 rounded-full shrink-0 hidden sm:inline-flex"
            style={{
              backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)',
              color: isDark ? 'rgba(241,245,249,0.75)' : 'rgba(15,23,42,0.65)',
            }}
          >
            {meta.label}
          </span>
          {dirty ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              未保存更改
            </span>
          ) : justSaved ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
              <Check size={12} weight="bold" />
              已同步至文档与云端
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {errorText ? (
            <span
              className="hidden md:inline-flex items-center gap-1 text-[11.5px] text-red-500 max-w-[260px] truncate"
              title={errorText}
            >
              <WarningCircle size={14} weight="fill" className="shrink-0" />
              {errorText}
            </span>
          ) : null}

          <button
            type="button"
            disabled={!buffer || saving}
            onClick={() => void handleDownloadLocal()}
            className="h-8 px-3 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-45"
            style={{
              backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)',
              color: isDark ? '#e2e8f0' : '#334155',
            }}
            title="导出并下载到本地电脑"
          >
            <DownloadSimple size={14} weight="bold" />
            <span className="hidden sm:inline">下载本地</span>
          </button>

          <button
            type="button"
            disabled={!buffer || saving}
            onClick={() => void handleSaveClick()}
            className="h-8 px-3.5 rounded-lg text-[12px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-92 disabled:opacity-45 shadow-xs"
            style={{ backgroundColor: meta.color }}
            title="保存修改并回写到当前 Markdown 文档 (⌘S)"
          >
            {saving ? (
              <SpinnerGap size={14} weight="bold" className="animate-spin" />
            ) : (
              <FloppyDisk size={14} weight="bold" />
            )}
            <span>{saving ? '保存中…' : '保存回文档'}</span>
            <kbd className="hidden md:inline text-[10px] opacity-80 font-mono ml-0.5">⌘S</kbd>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={handleAttemptClose}
            title="关闭编辑器"
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors"
            style={{
              backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)',
              color: isDark ? '#cbd5e1' : '#475569',
            }}
          >
            <X size={16} weight="bold" />
          </button>
        </div>
      </header>

      {/* Unsaved confirmation strip */}
      {confirmClose ? (
        <div
          className="px-4 py-2 flex items-center justify-between gap-3 border-b text-[12.5px] shrink-0"
          style={{
            backgroundColor: isDark ? 'rgba(245,158,11,0.14)' : '#fffbeb',
            borderColor: isDark ? 'rgba(245,158,11,0.28)' : '#fde68a',
            color: isDark ? '#fcd34d' : '#92400e',
          }}
        >
          <span>当前文件还有未保存的修改，是否先保存回文档再关闭？</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmClose(false)}
              className="px-2.5 py-1 rounded-md text-[12px] font-medium hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              继续编辑
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmClose(false);
                onClose();
              }}
              className="px-2.5 py-1 rounded-md text-[12px] font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
            >
              放弃更改
            </button>
            <button
              type="button"
              onClick={async () => {
                setConfirmClose(false);
                await handleSaveClick();
                onClose();
              }}
              className="px-3 py-1 rounded-md text-[12px] font-semibold text-white cursor-pointer"
              style={{ backgroundColor: meta.color }}
            >
              保存并关闭
            </button>
          </div>
        </div>
      ) : null}

      {/* Main Studio Body */}
      <div className="flex-1 min-h-0 relative overflow-hidden">
        {loadStatus ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-sm text-neutral-500">
            <SpinnerGap size={26} className="animate-spin" style={{ color: meta.color }} />
            <div>{loadStatus}</div>
          </div>
        ) : errorText && !buffer ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3 px-6 text-center">
            <WarningCircle size={32} weight="duotone" className="text-red-500" />
            <div className="text-sm font-medium text-red-500">{errorText}</div>
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-4 rounded-lg text-xs font-medium bg-neutral-200 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 cursor-pointer"
            >
              返回文档
            </button>
          </div>
        ) : buffer ? (
          <Suspense
            fallback={
              <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-sm text-neutral-500">
                <SpinnerGap size={26} className="animate-spin" style={{ color: meta.color }} />
                <div>正在加载 {meta.label} 编辑器模块…</div>
              </div>
            }
          >
            {request.kind === 'word' ? (
              <WordEditorStudio
                ref={editorRef}
                buffer={buffer}
                fileName={request.title}
                isDark={isDark}
                locale={locale}
                onDirtyChange={setDirty}
                onSaveRequest={persistBytes}
                onError={setErrorText}
              />
            ) : request.kind === 'excel' ? (
              <ExcelEditorStudio
                ref={editorRef}
                buffer={buffer}
                format={request.format === 'csv' ? 'csv' : 'xlsx'}
                fileName={request.title}
                isDark={isDark}
                locale={locale}
                onDirtyChange={setDirty}
                onError={setErrorText}
              />
            ) : (
              <PptxEditorStudio
                ref={editorRef}
                buffer={buffer}
                fileName={request.title}
                locale={locale}
                onDirtyChange={setDirty}
                onSaveRequest={persistBytes}
                onError={setErrorText}
              />
            )}
          </Suspense>
        ) : null}
      </div>
    </div>
  );
};
