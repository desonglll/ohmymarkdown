import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  CheckCircle,
  CircleNotch,
  ClipboardText,
  DownloadSimple,
  FileArrowDown,
  FileArrowUp,
  FileCode,
  FileHtml,
  FilePdf,
  FilePpt,
  FileZip,
  GitBranch,
  Presentation,
  Printer,
  WarningCircle,
} from '@phosphor-icons/react';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { cloudSync } from '../store/cloudSync';
import type { ExportJobInfo, MarkdownDocument, TyporaTheme } from '../types';
import type { PdfMarginPreset, PdfPageSize, PrintPdfOptions } from '../editor/export';

export interface ExportModalProps {
  open: boolean;
  document: MarkdownDocument | null;
  activeTheme: TyporaTheme;
  folders?: string[];
  allTags?: string[];
  exportJobs?: ExportJobInfo[];
  onClose: () => void;
  onExportMarkdown: () => void;
  onExportHtml: (theme: TyporaTheme) => void;
  onExportPptx?: (theme: TyporaTheme) => Promise<void> | void;
  onExportSlidesHtml?: (theme: TyporaTheme) => Promise<void> | void;
  onExportSlidesPdf?: (theme: TyporaTheme) => Promise<void> | void;
  onPrintPdf: (theme: TyporaTheme, options: PrintPdfOptions) => Promise<void> | void;
  onCopyHtml: (theme: TyporaTheme) => Promise<void> | void;
  onEnqueueZipExport?: (opts: {
    format?: 'markdown' | 'git';
    scope: 'all' | 'folder' | 'tag';
    folder?: string;
    tag?: string;
    includeAssets: boolean;
  }) => Promise<ExportJobInfo>;
  onRefreshExportJobs?: () => Promise<void>;
  onImportZip?: (file: File) => Promise<{
    importedDocs: number;
    importedFolders: number;
    importedAssets: number;
  }>;
}

const EXPORT_THEMES: Array<{ id: TyporaTheme; label: string; swatch: string }> = [
  { id: 'github', label: 'GitHub', swatch: '#ffffff' },
  { id: 'gemini', label: 'Gemini', swatch: '#d3e3fd' },
  { id: 'chatgpt', label: 'ChatGPT', swatch: '#ececec' },
  { id: 'newsprint', label: 'Newsprint', swatch: '#f3f2ee' },
  { id: 'night', label: 'Night', swatch: '#363b40' },
  { id: 'vue', label: 'Vue', swatch: '#42b983' },
  { id: 'gothic', label: 'Gothic', swatch: '#fcfcfc' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  document: activeDoc,
  activeTheme,
  folders = [],
  allTags = [],
  exportJobs = [],
  onClose,
  onExportMarkdown,
  onExportHtml,
  onExportPptx,
  onExportSlidesHtml,
  onExportSlidesPdf,
  onPrintPdf,
  onCopyHtml,
  onEnqueueZipExport,
  onRefreshExportJobs,
  onImportZip,
}) => {
  const idPrefix = useId();
  const [activeTab, setActiveTab] = useState<'zip' | 'single'>('zip');
  const [selectedTheme, setSelectedTheme] = useState<TyporaTheme>(activeTheme);
  const [copiedHtml, setCopiedHtml] = useState(false);
  const [exportingSlideKind, setExportingSlideKind] = useState<'pptx' | 'html' | 'pdf' | null>(null);
  const [printingPdf, setPrintingPdf] = useState(false);
  const [pdfPageSize, setPdfPageSize] = useState<PdfPageSize>('A4');
  const [pdfMargin, setPdfMargin] = useState<PdfMarginPreset>('normal');
  const [pdfShowHeaderFooter, setPdfShowHeaderFooter] = useState(true);
  const [pdfBreakH1, setPdfBreakH1] = useState(false);

  // ZIP Export Queue state
  const [archiveFormat, setArchiveFormat] = useState<'markdown' | 'git'>('markdown');
  const [scope, setScope] = useState<'all' | 'folder' | 'tag'>('all');
  const [selectedFolder, setSelectedFolder] = useState<string>('');
  const [selectedTag, setSelectedTag] = useState<string>('');
  const [includeAssets, setIncludeAssets] = useState(true);
  const [enqueueing, setEnqueueing] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);

  // ZIP Import state
  const [importingZip, setImportingZip] = useState(false);
  const [importSummary, setImportSummary] = useState<string | null>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const foldersRef = useRef(folders);
  const allTagsRef = useRef(allTags);
  foldersRef.current = folders;
  allTagsRef.current = allTags;

  useEffect(() => {
    if (!open) return;
    setSelectedTheme(activeTheme);
    setCopiedHtml(false);
    setZipError(null);
    setImportSummary(null);
    setSelectedFolder(activeDoc?.folder || foldersRef.current[0] || 'Notes');
    setSelectedTag(allTagsRef.current[0] || '');
    void onRefreshExportJobs?.();
  }, [open, activeTheme, activeDoc?.folder, onRefreshExportJobs]);

  // Lightweight fallback poll while any job is queued/processing
  useEffect(() => {
    if (!open || !onRefreshExportJobs) return;
    const hasRunning = exportJobs.some(
      (j) => j.status === 'queued' || j.status === 'processing'
    );
    if (!hasRunning) return;
    const timer = setInterval(() => {
      void onRefreshExportJobs();
    }, 1200);
    return () => clearInterval(timer);
  }, [open, exportJobs, onRefreshExportJobs]);

  const handleCopyHtmlClick = async () => {
    await onCopyHtml(selectedTheme);
    setCopiedHtml(true);
    setTimeout(() => setCopiedHtml(false), 2000);
  };

  const handleStartZipExport = async () => {
    if (!onEnqueueZipExport || enqueueing) return;
    setEnqueueing(true);
    setZipError(null);
    try {
      await onEnqueueZipExport({
        format: archiveFormat,
        scope: archiveFormat === 'git' ? 'all' : scope,
        folder: archiveFormat === 'markdown' && scope === 'folder' ? selectedFolder : undefined,
        tag: archiveFormat === 'markdown' && scope === 'tag' ? selectedTag : undefined,
        includeAssets,
      });
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'Failed to enqueue ZIP export');
    } finally {
      setEnqueueing(false);
    }
  };

  const handleZipFilePicked = async (file: File) => {
    if (!onImportZip || importingZip) return;
    setImportingZip(true);
    setZipError(null);
    setImportSummary(null);
    try {
      const res = await onImportZip(file);
      setImportSummary(
        `Imported ${res.importedDocs} document(s), ${res.importedFolders} folder(s), and ${res.importedAssets} asset(s).`
      );
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'ZIP import failed');
    } finally {
      setImportingZip(false);
    }
  };

  const folderOptions = folders.length === 0 ? ['Notes'] : folders;
  const effectiveFolder =
    selectedFolder && folderOptions.includes(selectedFolder)
      ? selectedFolder
      : folderOptions[0];

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        className="max-w-[540px] max-h-[90dvh] p-0"
        showCloseButton
        closeLabel="Close export modal"
      >
        {/* Header */}
        <DialogHeader className="px-5 py-3.5 pr-12 shrink-0">
          <div className="min-w-0">
            <DialogTitle className="text-[15px]">Import &amp; Export</DialogTitle>
            <DialogDescription className="mt-0.5 truncate text-[11.5px]">
              {activeDoc ? activeDoc.title : 'Export documents or import workspace archives'}
            </DialogDescription>
          </div>
        </DialogHeader>

        {/* Mode Tabs */}
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as 'zip' | 'single')}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="shrink-0 border-b border-[var(--subtle-border-color)] px-5 py-2.5">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="zip" className="text-[12px]">
                <FileZip className="h-3.5 w-3.5 shrink-0" weight="duotone" />
                <span className="truncate">Workspace ZIP (Export &amp; Import)</span>
              </TabsTrigger>
              <TabsTrigger value="single" className="text-[12px]">
                <FileArrowDown className="h-3.5 w-3.5 shrink-0" weight="duotone" />
                <span className="truncate">Current Document</span>
              </TabsTrigger>
            </TabsList>
          </div>

          {/* Workspace ZIP Tab */}
          <TabsContent
            value="zip"
            className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 data-[state=inactive]:hidden"
          >
            {zipError ? (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg border p-3 text-[12.5px]"
                style={{
                  backgroundColor: 'var(--callout-caution-bg)',
                  borderColor: 'var(--callout-caution-border)',
                }}
              >
                <WarningCircle
                  className="h-4 w-4 shrink-0"
                  weight="duotone"
                  style={{ color: 'var(--callout-caution-border)' }}
                />
                <span>{zipError}</span>
              </div>
            ) : null}

            {importSummary ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-lg border p-3 text-[12.5px]"
                style={{
                  backgroundColor: 'var(--callout-tip-bg)',
                  borderColor: 'var(--callout-tip-border)',
                }}
              >
                <CheckCircle
                  className="h-4 w-4 shrink-0"
                  weight="duotone"
                  style={{ color: 'var(--callout-tip-border)' }}
                />
                <span>{importSummary}</span>
              </div>
            ) : null}

            {/* Server Queue ZIP Export Card */}
            <div
              className="space-y-3 rounded-xl border p-4"
              style={{
                backgroundColor: 'var(--side-bar-bg-color)',
                borderColor: 'var(--border-color)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div
                    className="text-[13.5px] font-semibold"
                    style={{ color: 'var(--heading-color)' }}
                  >
                    One-Click Server ZIP Export
                  </div>
                  <div
                    className="text-[11.5px]"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    Packages folders, Markdown notes, tags manifest &amp; OSS images via server queue.
                  </div>
                </div>
              </div>

              {/* Export Archive Format Selector: Standard Markdown ZIP vs Full Git Repository ZIP */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setArchiveFormat('markdown')}
                  className="cursor-pointer rounded-lg border p-2.5 text-left transition-colors"
                  style={{
                    backgroundColor:
                      archiveFormat === 'markdown' ? 'var(--active-item-bg)' : 'var(--bg-color)',
                    borderColor:
                      archiveFormat === 'markdown' ? 'var(--accent-color)' : 'var(--border-color)',
                  }}
                >
                  <div
                    className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                    style={{
                      color:
                        archiveFormat === 'markdown'
                          ? 'var(--accent-color)'
                          : 'var(--heading-color)',
                    }}
                  >
                    <FileZip className="h-4 w-4 shrink-0" weight="duotone" />
                    <span>Markdown ZIP</span>
                  </div>
                  <div
                    className="mt-0.5 text-[11px]"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    Folders, notes, tags &amp; assets
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setArchiveFormat('git')}
                  className="cursor-pointer rounded-lg border p-2.5 text-left transition-colors"
                  style={{
                    backgroundColor:
                      archiveFormat === 'git' ? 'var(--active-item-bg)' : 'var(--bg-color)',
                    borderColor:
                      archiveFormat === 'git' ? 'var(--accent-color)' : 'var(--border-color)',
                  }}
                >
                  <div
                    className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                    style={{
                      color:
                        archiveFormat === 'git'
                          ? 'var(--accent-color)'
                          : 'var(--heading-color)',
                    }}
                  >
                    <GitBranch className="h-4 w-4 shrink-0" weight="duotone" />
                    <span>Git Repository (.zip)</span>
                  </div>
                  <div
                    className="mt-0.5 text-[11px]"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    Full .git history + clean working tree
                  </div>
                </button>
              </div>

              {/* Scope Selector (for Markdown ZIP) */}
              {archiveFormat === 'markdown' ? (
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  {(['all', 'folder', 'tag'] as const).map((s) => (
                    <Button
                      key={s}
                      type="button"
                      size="sm"
                      variant={scope === s ? 'secondary' : 'outline'}
                      onClick={() => setScope(s)}
                      className={cn(
                        scope === s &&
                          'border-[var(--accent-color)] bg-[var(--active-item-bg)] text-[var(--accent-color)] hover:bg-[var(--active-item-bg)]'
                      )}
                    >
                      {s === 'all' ? 'All Workspace' : s === 'folder' ? 'By Folder' : 'By Tag'}
                    </Button>
                  ))}

                  {scope === 'folder' && (
                    <Select
                      value={effectiveFolder}
                      onValueChange={(value) => setSelectedFolder(value)}
                    >
                      <SelectTrigger
                        aria-label="Export folder"
                        className="h-7 w-auto min-w-[140px] text-[12px]"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {folderOptions.map((f) => (
                          <SelectItem key={f} value={f}>
                            {f}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}

                  {scope === 'tag' && (
                    <Select
                      value={selectedTag || undefined}
                      onValueChange={(value) => setSelectedTag(value)}
                      disabled={allTags.length === 0}
                    >
                      <SelectTrigger
                        aria-label="Export tag"
                        className="h-7 w-auto min-w-[140px] text-[12px]"
                      >
                        <SelectValue placeholder="(No tags yet)" />
                      </SelectTrigger>
                      <SelectContent>
                        {allTags.map((tg) => (
                          <SelectItem key={tg} value={tg}>
                            #{tg}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              ) : (
                <div
                  className="rounded-md border px-2.5 py-2 text-[11.5px]"
                  style={{
                    backgroundColor: 'var(--bg-color)',
                    borderColor: 'var(--subtle-border-color)',
                    color: 'var(--muted-text-color)',
                  }}
                >
                  Exports your isolated per-user Git repository with complete{' '}
                  <code className="font-mono">.git/</code> commit history, organized folders, and
                  clean <code className="font-mono">git status</code> — ready to unzip and push to
                  GitHub/GitLab.
                </div>
              )}

              <div className="flex items-center gap-2.5">
                <Switch
                  id={`${idPrefix}-include-assets`}
                  checked={includeAssets}
                  onCheckedChange={setIncludeAssets}
                />
                <label
                  htmlFor={`${idPrefix}-include-assets`}
                  className="cursor-pointer select-none text-[12px]"
                >
                  Include uploaded OSS images &amp; attachments (portable relative paths)
                </label>
              </div>

              <Button
                type="button"
                variant="primary"
                size="lg"
                disabled={enqueueing || (archiveFormat === 'markdown' && scope === 'tag' && !selectedTag)}
                onClick={() => void handleStartZipExport()}
                className="w-full h-10 text-[13px] font-semibold"
              >
                {enqueueing ? (
                  <CircleNotch className="h-4 w-4 animate-spin" weight="bold" />
                ) : archiveFormat === 'git' ? (
                  <GitBranch className="h-4 w-4" weight="duotone" />
                ) : (
                  <FileZip className="h-4 w-4" weight="duotone" />
                )}
                <span>
                  {archiveFormat === 'git'
                    ? 'Export Workspace as Git Repo (.zip)'
                    : 'Start Server ZIP Packaging'}
                </span>
              </Button>

              {/* Live Export Queue Jobs */}
              {exportJobs.length > 0 ? (
                <div
                  className="space-y-1.5 border-t pt-2"
                  style={{ borderColor: 'var(--subtle-border-color)' }}
                >
                  <div
                    className="text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    Export Queue ({exportJobs.length})
                  </div>
                  <div className="max-h-[180px] space-y-1.5 overflow-y-auto">
                    {exportJobs.slice(0, 6).map((job) => {
                      const pct =
                        job.totalItems > 0
                          ? Math.min(100, Math.round((job.processedItems / job.totalItems) * 100))
                          : job.status === 'completed'
                            ? 100
                            : 10;
                      return (
                        <div
                          key={job.id}
                          className="flex items-center justify-between gap-2 rounded-lg border p-2.5 text-[12px]"
                          style={{
                            backgroundColor: 'var(--bg-color)',
                            borderColor: 'var(--subtle-border-color)',
                          }}
                        >
                          <div className="min-w-0 flex-1">
                            <div
                              className="truncate font-medium"
                              style={{ color: 'var(--heading-color)' }}
                            >
                              {job.filename}
                            </div>
                            <div
                              className="mt-0.5 flex items-center gap-2 text-[11px]"
                              style={{ color: 'var(--muted-text-color)' }}
                            >
                              {job.status === 'queued' || job.status === 'processing' ? (
                                <>
                                  <CircleNotch className="h-3 w-3 animate-spin" weight="bold" />
                                  <span>
                                    {job.status === 'queued' ? 'Queued…' : `Packaging ${pct}%`}
                                  </span>
                                </>
                              ) : job.status === 'completed' ? (
                                <>
                                  <Check className="h-3 w-3 text-green-500" weight="bold" />
                                  <span>Ready · {formatBytes(job.sizeBytes)}</span>
                                </>
                              ) : (
                                <span style={{ color: 'var(--callout-caution-border)' }}>
                                  Failed: {job.error || 'Unknown error'}
                                </span>
                              )}
                            </div>
                          </div>
                          {job.status === 'completed' ? (
                            <Button
                              variant="primary"
                              size="sm"
                              asChild
                              className="shrink-0 text-[11.5px] font-semibold"
                            >
                              <a
                                href={cloudSync.getExportDownloadUrl(job.id)}
                                download={job.filename}
                              >
                                <DownloadSimple className="h-3.5 w-3.5" weight="bold" />
                                <span>Download</span>
                              </a>
                            </Button>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            {/* ZIP Archive Import Card */}
            <div
              className="space-y-2.5 rounded-xl border p-4"
              style={{
                backgroundColor: 'var(--side-bar-bg-color)',
                borderColor: 'var(--border-color)',
              }}
            >
              <div
                className="text-[13.5px] font-semibold"
                style={{ color: 'var(--heading-color)' }}
              >
                Import ZIP Archive
              </div>
              <div
                className="text-[11.5px]"
                style={{ color: 'var(--muted-text-color)' }}
              >
                Restore an OhMyMarkdown backup ZIP or import any Obsidian / Typora Markdown folder
                archive (restores folders, tags &amp; uploads images to OSS).
              </div>
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip,application/x-zip-compressed"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleZipFilePicked(f);
                  e.target.value = '';
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={importingZip}
                onClick={() => zipInputRef.current?.click()}
                className="w-full h-10 bg-[var(--bg-color)] text-[13px] font-medium"
                style={{ color: 'var(--heading-color)' }}
              >
                {importingZip ? (
                  <CircleNotch className="h-4 w-4 animate-spin" weight="bold" />
                ) : (
                  <FileArrowUp
                    className="h-4 w-4"
                    weight="duotone"
                    style={{ color: 'var(--accent-color)' }}
                  />
                )}
                <span>
                  {importingZip ? 'Importing ZIP into OSS…' : 'Choose .zip Archive to Import'}
                </span>
              </Button>
            </div>
          </TabsContent>

          {/* Current Document Tab */}
          <TabsContent
            value="single"
            className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 data-[state=inactive]:hidden"
          >
            {/* Theme Choice for Styled HTML Export */}
            <div>
              <div
                className="mb-2 text-[11.5px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--muted-text-color)' }}
              >
                HTML Export Theme
              </div>
              <div className="flex flex-wrap gap-1.5">
                {EXPORT_THEMES.map((theme) => {
                  const active = selectedTheme === theme.id;
                  return (
                    <Button
                      key={theme.id}
                      type="button"
                      size="sm"
                      variant={active ? 'secondary' : 'outline'}
                      onClick={() => setSelectedTheme(theme.id)}
                      className={cn(
                        'h-8 px-2.5 text-[12px]',
                        active
                          ? 'border-[var(--accent-color)] bg-[var(--active-item-bg)] font-semibold text-[var(--accent-color)] hover:bg-[var(--active-item-bg)]'
                          : 'bg-[var(--bg-color)] font-normal'
                      )}
                    >
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border"
                        style={{
                          backgroundColor: theme.swatch,
                          borderColor: 'var(--border-color)',
                        }}
                      />
                      <span>{theme.label}</span>
                    </Button>
                  );
                })}
              </div>
            </div>

            {/* Single Document Export Actions */}
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  onExportMarkdown();
                  onClose();
                }}
                className="flex w-full cursor-pointer items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-[var(--hover-bg)]"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--border-color)',
                }}
              >
                <FileArrowDown
                  className="h-4 w-4 shrink-0"
                  weight="duotone"
                  style={{ color: 'var(--accent-color)' }}
                />
                <div className="min-w-0 flex-1">
                  <div
                    className="text-[13px] font-medium"
                    style={{ color: 'var(--heading-color)' }}
                  >
                    Export Markdown (.md)
                  </div>
                  <div
                    className="text-[11.5px]"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    Download clean, portable raw Markdown source.
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onExportHtml(selectedTheme);
                  onClose();
                }}
                className="flex w-full cursor-pointer items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-[var(--hover-bg)]"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--border-color)',
                }}
              >
                <FileCode
                  className="h-4 w-4 shrink-0"
                  weight="duotone"
                  style={{ color: 'var(--accent-color)' }}
                />
                <div className="min-w-0 flex-1">
                  <div
                    className="text-[13px] font-medium"
                    style={{ color: 'var(--heading-color)' }}
                  >
                    Export Styled HTML (.html)
                  </div>
                  <div
                    className="text-[11.5px]"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    Self-contained HTML document styled with the {selectedTheme} Typora theme.
                  </div>
                </div>
              </button>

              <div
                className="rounded-lg border p-3 space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--border-color)',
                }}
              >
                <button
                  type="button"
                  disabled={printingPdf}
                  onClick={async () => {
                    setPrintingPdf(true);
                    try {
                      await onPrintPdf(selectedTheme, {
                        pageSize: pdfPageSize,
                        margin: pdfMargin,
                        showHeaderFooter: pdfShowHeaderFooter,
                        pageBreakBeforeH1: pdfBreakH1,
                      });
                      onClose();
                    } finally {
                      setPrintingPdf(false);
                    }
                  }}
                  className="flex w-full cursor-pointer items-center gap-3 text-left transition-opacity hover:opacity-90 disabled:opacity-60"
                >
                  {printingPdf ? (
                    <CircleNotch
                      className="h-4 w-4 shrink-0 animate-spin"
                      style={{ color: 'var(--accent-color)' }}
                    />
                  ) : (
                    <Printer
                      className="h-4 w-4 shrink-0"
                      weight="duotone"
                      style={{ color: 'var(--accent-color)' }}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div
                      className="text-[13px] font-medium"
                      style={{ color: 'var(--heading-color)' }}
                    >
                      {printingPdf ? '正在渲染代码高亮与图表…' : '打印 / 导出 PDF (Print / Save as PDF)'}
                    </div>
                    <div
                      className="text-[11.5px]"
                      style={{ color: 'var(--muted-text-color)' }}
                    >
                      自动同步字体与中文排版、本地渲染 KaTeX 公式 / Mermaid 图表 / 代码高亮，表格跨页自动续表头。
                    </div>
                  </div>
                </button>

                <div
                  className="pt-2 border-t flex flex-wrap items-center gap-x-3 gap-y-2 text-[11.5px]"
                  style={{
                    borderColor: 'var(--subtle-border-color)',
                    color: 'var(--muted-text-color)',
                  }}
                >
                  <div className="flex items-center gap-1.5">
                    <span>纸张:</span>
                    {(['A4', 'Letter'] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setPdfPageSize(sz)}
                        className="px-2 py-0.5 rounded border text-[11px] cursor-pointer transition-colors"
                        style={{
                          borderColor:
                            pdfPageSize === sz ? 'var(--accent-color)' : 'var(--border-color)',
                          backgroundColor:
                            pdfPageSize === sz ? 'var(--active-item-bg)' : 'transparent',
                          color:
                            pdfPageSize === sz ? 'var(--accent-color)' : 'var(--muted-text-color)',
                        }}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span>页边距:</span>
                    {(
                      [
                        { id: 'compact', label: '紧凑' },
                        { id: 'normal', label: '标准' },
                        { id: 'wide', label: '宽敞' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPdfMargin(m.id)}
                        className="px-2 py-0.5 rounded border text-[11px] cursor-pointer transition-colors"
                        style={{
                          borderColor:
                            pdfMargin === m.id ? 'var(--accent-color)' : 'var(--border-color)',
                          backgroundColor:
                            pdfMargin === m.id ? 'var(--active-item-bg)' : 'transparent',
                          color:
                            pdfMargin === m.id ? 'var(--accent-color)' : 'var(--muted-text-color)',
                        }}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={pdfShowHeaderFooter}
                      onChange={(e) => setPdfShowHeaderFooter(e.target.checked)}
                      className="accent-[var(--accent-color)]"
                    />
                    <span>页眉页码</span>
                  </label>

                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={pdfBreakH1}
                      onChange={(e) => setPdfBreakH1(e.target.checked)}
                      className="accent-[var(--accent-color)]"
                    />
                    <span>H1 自动分页</span>
                  </label>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleCopyHtmlClick()}
                className="flex w-full cursor-pointer items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-[var(--hover-bg)]"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--border-color)',
                }}
              >
                {copiedHtml ? (
                  <Check className="h-4 w-4 shrink-0" weight="bold" style={{ color: '#22c55e' }} />
                ) : (
                  <ClipboardText
                    className="h-4 w-4 shrink-0"
                    weight="duotone"
                    style={{ color: 'var(--accent-color)' }}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div
                    className="text-[13px] font-medium"
                    style={{ color: 'var(--heading-color)' }}
                  >
                    {copiedHtml ? 'Copied HTML to Clipboard!' : 'Copy HTML to Clipboard'}
                  </div>
                  <div
                    className="text-[11.5px]"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    Paste cleanly into blogs, emails, Notion, or CMS editors.
                  </div>
                </div>
              </button>

              {onExportPptx || onExportSlidesHtml || onExportSlidesPdf ? (
                <div className="pt-2 space-y-2">
                  <div
                    className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider px-0.5"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    <Presentation className="w-3.5 h-3.5" weight="duotone" />
                    <span>PPT 幻灯片导出 / Presentation Export</span>
                  </div>

                  {onExportPptx ? (
                    <button
                      type="button"
                      disabled={exportingSlideKind !== null}
                      onClick={async () => {
                        setExportingSlideKind('pptx');
                        try {
                          await onExportPptx(selectedTheme);
                          onClose();
                        } finally {
                          setExportingSlideKind(null);
                        }
                      }}
                      className="flex w-full cursor-pointer items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-[var(--hover-bg)] disabled:opacity-60"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--border-color)',
                      }}
                    >
                      {exportingSlideKind === 'pptx' ? (
                        <CircleNotch className="h-4 w-4 shrink-0 animate-spin" style={{ color: '#D24726' }} />
                      ) : (
                        <FilePpt className="h-4 w-4 shrink-0" weight="duotone" style={{ color: '#D24726' }} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium" style={{ color: 'var(--heading-color)' }}>
                          导出 PowerPoint (.pptx)
                        </div>
                        <div className="text-[11.5px]" style={{ color: 'var(--muted-text-color)' }}>
                          原生 16:9 可编辑幻灯片，兼容 PowerPoint / Keynote / WPS，含表格、代码块、Mermaid 图与演讲备注。
                        </div>
                      </div>
                    </button>
                  ) : null}

                  {onExportSlidesPdf ? (
                    <button
                      type="button"
                      disabled={exportingSlideKind !== null}
                      onClick={async () => {
                        setExportingSlideKind('pdf');
                        try {
                          await onExportSlidesPdf(selectedTheme);
                          onClose();
                        } finally {
                          setExportingSlideKind(null);
                        }
                      }}
                      className="flex w-full cursor-pointer items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-[var(--hover-bg)] disabled:opacity-60"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--border-color)',
                      }}
                    >
                      {exportingSlideKind === 'pdf' ? (
                        <CircleNotch className="h-4 w-4 shrink-0 animate-spin" style={{ color: '#DC2626' }} />
                      ) : (
                        <FilePdf className="h-4 w-4 shrink-0" weight="duotone" style={{ color: '#DC2626' }} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium" style={{ color: 'var(--heading-color)' }}>
                          导出 16:9 幻灯片 PDF
                        </div>
                        <div className="text-[11.5px]" style={{ color: 'var(--muted-text-color)' }}>
                          每页幻灯片 1:1 映射为横版 PDF 页面，完整保留 KaTeX 公式、Mermaid 图与所选主题配色。
                        </div>
                      </div>
                    </button>
                  ) : null}

                  {onExportSlidesHtml ? (
                    <button
                      type="button"
                      disabled={exportingSlideKind !== null}
                      onClick={async () => {
                        setExportingSlideKind('html');
                        try {
                          await onExportSlidesHtml(selectedTheme);
                          onClose();
                        } finally {
                          setExportingSlideKind(null);
                        }
                      }}
                      className="flex w-full cursor-pointer items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-[var(--hover-bg)] disabled:opacity-60"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--border-color)',
                      }}
                    >
                      {exportingSlideKind === 'html' ? (
                        <CircleNotch className="h-4 w-4 shrink-0 animate-spin" style={{ color: 'var(--accent-color)' }} />
                      ) : (
                        <FileHtml className="h-4 w-4 shrink-0" weight="duotone" style={{ color: 'var(--accent-color)' }} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium" style={{ color: 'var(--heading-color)' }}>
                          导出独立 HTML 幻灯片 (.html)
                        </div>
                        <div className="text-[11.5px]" style={{ color: 'var(--muted-text-color)' }}>
                          单文件可离线演示网页，内置键盘翻页、全屏演讲、总览网格与移动端滑动手势，便于直接分享。
                        </div>
                      </div>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter className="shrink-0">
          <DialogClose asChild>
            <Button variant="default" size="sm">
              Close
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
