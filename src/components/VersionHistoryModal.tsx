import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowsClockwise,
  Camera,
  Check,
  CircleNotch,
  Clock,
  ClockCounterClockwise,
  Columns,
  FileText,
  FolderSimple,
  GitBranch,
  ShieldWarning,
  Trash,
  X,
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { cloudSync, type RemoteRevision } from '@/store/cloudSync';
import { useMobileViewport } from '@/hooks/useMobileViewport';
import { useI18n } from '@/i18n';
import { GitHistoryTab } from './GitHistoryTab';

export interface TrashedDocSummary {
  id: string;
  title: string;
  folder: string;
  deletedAt?: number | null;
}

export interface VersionHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  docId: string;
  docTitle: string;
  currentContent: string;
  onRestoreRevision: (revKey: string) => Promise<void>;
  onRestoreGitCommit?: (sha: string) => Promise<void>;
  trashedDocs: TrashedDocSummary[];
  onRestoreTrashedDoc: (id: string) => Promise<void>;
  onCreateSnapshot: () => Promise<void>;
}

type ModalTab = 'git' | 'history' | 'trash';
type PreviewMode = 'content' | 'diff';

interface DiffLine {
  type: 'same' | 'added' | 'removed';
  text: string;
  oldLine?: number;
  newLine?: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimestamp(ts?: number | null): string {
  if (!ts) return 'Unknown time';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

function formatRelativeTime(ts?: number | null): string {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatTimestamp(ts);
}

function reasonBadgeMeta(reason?: string): {
  label: string;
  bg: string;
  border: string;
} | null {
  switch (reason) {
    case 'conflict':
      return {
        label: 'Conflict Draft',
        bg: 'var(--callout-warning-bg, rgba(210, 153, 34, 0.14))',
        border: 'var(--callout-warning-border, #d29922)',
      };
    case 'manual':
      return {
        label: 'Manual Snapshot',
        bg: 'var(--callout-note-bg, rgba(65, 131, 196, 0.14))',
        border: 'var(--callout-note-border, #4183c4)',
      };
    case 'delete':
      return {
        label: 'Pre-Delete',
        bg: 'var(--callout-caution-bg, rgba(207, 34, 46, 0.12))',
        border: 'var(--callout-caution-border, #cf222e)',
      };
    case 'pre-restore':
      return {
        label: 'Before Restore',
        bg: 'var(--callout-important-bg, rgba(130, 80, 223, 0.12))',
        border: 'var(--callout-important-border, #8250df)',
      };
    case 'restored':
      return {
        label: 'Restored',
        bg: 'var(--callout-tip-bg, rgba(26, 127, 55, 0.12))',
        border: 'var(--callout-tip-border, #1a7f37)',
      };
    default:
      return null;
  }
}

/**
 * Lightweight line-level diff between revision text (oldText) and current text (newText).
 * Falls back gracefully for very large files (> 1200 lines) to avoid heavy DP tables.
 */
function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const oldLines = oldText.split('\n');
  const newLines = newText.split('\n');

  if (oldLines.length * newLines.length > 350_000) {
    const out: DiffLine[] = [];
    const maxLen = Math.max(oldLines.length, newLines.length);
    for (let i = 0; i < maxLen; i++) {
      const a = oldLines[i];
      const b = newLines[i];
      if (a === b && a !== undefined) {
        out.push({ type: 'same', text: a, oldLine: i + 1, newLine: i + 1 });
      } else {
        if (a !== undefined) out.push({ type: 'removed', text: a, oldLine: i + 1 });
        if (b !== undefined) out.push({ type: 'added', text: b, newLine: i + 1 });
      }
    }
    return out;
  }

  const m = oldLines.length;
  const n = newLines.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      result.push({ type: 'same', text: oldLines[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'removed', text: oldLines[i], oldLine: i + 1 });
      i++;
    } else {
      result.push({ type: 'added', text: newLines[j], newLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    result.push({ type: 'removed', text: oldLines[i], oldLine: i + 1 });
    i++;
  }
  while (j < n) {
    result.push({ type: 'added', text: newLines[j], newLine: j + 1 });
    j++;
  }
  return result;
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  isOpen,
  onClose,
  docId,
  docTitle,
  currentContent,
  onRestoreRevision,
  onRestoreGitCommit,
  trashedDocs,
  onRestoreTrashedDoc,
  onCreateSnapshot,
}) => {
  const { isMobile } = useMobileViewport();
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<ModalTab>('git');
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [revisions, setRevisions] = useState<RemoteRevision[]>([]);
  const [loadingRevisions, setLoadingRevisions] = useState(false);
  const [revisionsError, setRevisionsError] = useState<string | null>(null);

  const [selectedRevKey, setSelectedRevKey] = useState<string | null>(null);
  const [selectedContent, setSelectedContent] = useState<string | null>(null);
  const [loadingContent, setLoadingContent] = useState(false);
  const [previewMode, setPreviewMode] = useState<PreviewMode>('content');

  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [snapshotSaved, setSnapshotSaved] = useState(false);
  const [restoringRevKey, setRestoringRevKey] = useState<string | null>(null);
  const [restoringTrashId, setRestoringTrashId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const contentCacheRef = useRef<Map<string, string>>(new Map());

  const loadRevisions = useCallback(async () => {
    if (!docId) return;
    setLoadingRevisions(true);
    setRevisionsError(null);
    try {
      const list = await cloudSync.listRevisions(docId);
      setRevisions(list);
      setSelectedRevKey((prev) => {
        if (prev && list.some((r) => r.key === prev)) return prev;
        return list[0]?.key ?? null;
      });
    } catch (err) {
      setRevisionsError(
        err instanceof Error ? err.message : 'Unable to fetch OSS revision history'
      );
      setRevisions([]);
      setSelectedRevKey(null);
    } finally {
      setLoadingRevisions(false);
    }
  }, [docId]);

  useEffect(() => {
    if (!isOpen) return;
    setActionError(null);
    setSnapshotSaved(false);
    setMobileShowDetail(false);
    contentCacheRef.current.clear();
    void loadRevisions();
  }, [isOpen, docId, loadRevisions]);

  useEffect(() => {
    if (!isOpen || !docId || !selectedRevKey) {
      setSelectedContent(null);
      return;
    }

    const cacheKey = `${docId}:${selectedRevKey}`;
    const cached = contentCacheRef.current.get(cacheKey);
    if (cached !== undefined) {
      setSelectedContent(cached);
      return;
    }

    let cancelled = false;
    setLoadingContent(true);
    cloudSync
      .getRevisionContent(docId, selectedRevKey)
      .then((res) => {
        if (cancelled) return;
        contentCacheRef.current.set(cacheKey, res.content);
        setSelectedContent(res.content);
      })
      .catch((err) => {
        if (cancelled) return;
        setActionError(err instanceof Error ? err.message : 'Failed to load revision content');
        setSelectedContent(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingContent(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, docId, selectedRevKey]);

  const selectedRevision = useMemo(
    () => revisions.find((r) => r.key === selectedRevKey) ?? null,
    [revisions, selectedRevKey]
  );

  const diffLines = useMemo(() => {
    if (previewMode !== 'diff' || selectedContent === null) return [];
    return computeLineDiff(selectedContent, currentContent);
  }, [previewMode, selectedContent, currentContent]);

  const diffSummary = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const line of diffLines) {
      if (line.type === 'added') added++;
      else if (line.type === 'removed') removed++;
    }
    return { added, removed };
  }, [diffLines]);

  const handleCreateSnapshot = async () => {
    setCreatingSnapshot(true);
    setActionError(null);
    setSnapshotSaved(false);
    try {
      await onCreateSnapshot();
      setSnapshotSaved(true);
      await loadRevisions();
      setTimeout(() => setSnapshotSaved(false), 2400);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create snapshot');
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const handleRestoreSelected = async () => {
    if (!selectedRevision) return;
    setRestoringRevKey(selectedRevision.key);
    setActionError(null);
    try {
      await onRestoreRevision(selectedRevision.key);
      contentCacheRef.current.clear();
      await loadRevisions();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to restore revision');
    } finally {
      setRestoringRevKey(null);
    }
  };

  const handleRestoreTrash = async (id: string) => {
    setRestoringTrashId(id);
    setActionError(null);
    try {
      await onRestoreTrashedDoc(id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to restore document');
    } finally {
      setRestoringTrashId(null);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        aria-label="Version History and Trash"
        className="max-w-4xl w-[calc(100vw-24px)] h-[min(84dvh,700px)] max-h-[88dvh] p-0"
        style={{ fontFamily: 'var(--font-body)' }}
      >
        {/* Header */}
        <DialogHeader
          className="shrink-0 px-[18px] py-3.5"
          style={{
            borderBottom: '1px solid var(--border-color)',
            backgroundColor: 'var(--side-bar-bg-color, var(--bg-color))',
          }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <ClockCounterClockwise
              size={18}
              weight="duotone"
              style={{ color: 'var(--accent-color)', flexShrink: 0 }}
            />
            <div className="min-w-0">
              <DialogTitle className="truncate text-[15px]">
                {docTitle || 'Untitled'}
              </DialogTitle>
              <DialogDescription className="truncate text-[12px]">
                Cloud OSS immutable snapshots &amp; Trash recovery
              </DialogDescription>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={snapshotSaved ? 'secondary' : 'default'}
              onClick={handleCreateSnapshot}
              disabled={creatingSnapshot || !docId}
              title="Save an immutable snapshot to OSS immediately"
              className={cn(
                'h-8 px-3 text-[12.5px]',
                snapshotSaved &&
                  'border-[var(--callout-tip-border,#1a7f37)] bg-[var(--callout-tip-bg,rgba(26,127,55,0.12))] text-[var(--callout-tip-border,#1a7f37)]'
              )}
            >
              {creatingSnapshot ? (
                <CircleNotch size={14} weight="bold" className="animate-spin" />
              ) : snapshotSaved ? (
                <Check size={14} weight="bold" />
              ) : (
                <Camera size={14} weight="duotone" />
              )}
              <span>{snapshotSaved ? 'Snapshot Saved' : 'Save Snapshot Now'}</span>
            </Button>

            <DialogClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close modal"
                className="text-[var(--muted-text-color)]"
              >
                <X size={16} weight="bold" />
              </Button>
            </DialogClose>
          </div>
        </DialogHeader>

        {/* Tabs Shell */}
        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as ModalTab)}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          {/* Tab Bar */}
          <div
            className="flex shrink-0 items-center justify-between gap-2 px-[18px] py-2"
            style={{
              borderBottom: '1px solid var(--border-color)',
              backgroundColor: 'var(--panel-bg-color, var(--bg-color))',
            }}
          >
            <TabsList className="max-w-full overflow-x-auto">
              <TabsTrigger value="git" className="text-[12.5px]">
                <GitBranch size={14} weight={activeTab === 'git' ? 'duotone' : 'regular'} />
                <span>Git History</span>
              </TabsTrigger>

              <TabsTrigger value="history" className="text-[12.5px]">
                <Clock size={14} weight={activeTab === 'history' ? 'duotone' : 'regular'} />
                <span>Version History (OSS Snapshots)</span>
                <span
                  className="rounded-full px-1.5 py-0.5 text-[11px] leading-none"
                  style={{
                    backgroundColor: 'var(--hover-bg)',
                    color: 'var(--muted-text-color)',
                  }}
                >
                  {revisions.length}
                </span>
              </TabsTrigger>

              <TabsTrigger value="trash" className="text-[12.5px]">
                <Trash size={14} weight={activeTab === 'trash' ? 'duotone' : 'regular'} />
                <span>Trash (Deleted Docs)</span>
                <span
                  className="rounded-full px-1.5 py-0.5 text-[11px] leading-none"
                  style={{
                    backgroundColor: 'var(--hover-bg)',
                    color: 'var(--muted-text-color)',
                  }}
                >
                  {trashedDocs.length}
                </span>
              </TabsTrigger>
            </TabsList>

            {activeTab === 'history' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadRevisions()}
                disabled={loadingRevisions}
                className="shrink-0 text-[12px] text-[var(--muted-text-color)]"
              >
                <ArrowsClockwise
                  size={12}
                  weight="regular"
                  className={loadingRevisions ? 'animate-spin' : ''}
                />
                <span>Refresh</span>
              </Button>
            )}
          </div>

          {/* Action Error Banner */}
          {actionError && (
            <div
              role="alert"
              className="flex shrink-0 items-center justify-between gap-2 px-[18px] py-2 text-[12.5px]"
              style={{
                backgroundColor: 'var(--callout-caution-bg, rgba(207, 34, 46, 0.1))',
                borderBottom: '1px solid var(--callout-caution-border, #cf222e)',
                color: 'var(--text-color)',
              }}
            >
              <div className="flex items-center gap-1.5">
                <ShieldWarning
                  size={14}
                  weight="duotone"
                  style={{ color: 'var(--callout-caution-border, #cf222e)' }}
                />
                <span>{actionError}</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setActionError(null)}
                aria-label="Dismiss error"
                className="text-[var(--muted-text-color)]"
              >
                <X size={13} weight="bold" />
              </Button>
            </div>
          )}

          {/* Tab 0: Git History */}
          <TabsContent
            value="git"
            className="flex min-h-0 flex-1 overflow-hidden data-[state=inactive]:hidden"
          >
            <GitHistoryTab
              docId={docId}
              onRestoreCommit={async (sha) => {
                if (onRestoreGitCommit) {
                  await onRestoreGitCommit(sha);
                }
              }}
            />
          </TabsContent>

          {/* Tab 1: OSS Revision History */}
          <TabsContent
            value="history"
            className="flex min-h-0 flex-1 overflow-hidden data-[state=inactive]:hidden"
          >
            {/* Left List: Revisions (Full-width on mobile until a revision is tapped) */}
            {(!isMobile || !mobileShowDetail) && (
              <div
                style={{
                  width: isMobile ? '100%' : '295px',
                  flexShrink: 0,
                  borderRight: isMobile ? 'none' : '1px solid var(--border-color)',
                  backgroundColor: 'var(--side-bar-bg-color, var(--bg-color))',
                  overflowY: 'auto',
                  padding: '10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                {loadingRevisions && revisions.length === 0 ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      padding: '40px 12px',
                      fontSize: '13px',
                      color: 'var(--muted-text-color)',
                    }}
                  >
                    <CircleNotch size={15} weight="bold" className="animate-spin" />
                    Loading OSS revisions...
                  </div>
                ) : revisionsError ? (
                  <div
                    style={{
                      padding: '16px 12px',
                      fontSize: '12.5px',
                      color: 'var(--muted-text-color)',
                      textAlign: 'center',
                    }}
                  >
                    <p style={{ marginBottom: '10px' }}>{revisionsError}</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void loadRevisions()}
                    >
                      Retry
                    </Button>
                  </div>
                ) : revisions.length === 0 ? (
                  <div
                    style={{
                      padding: '32px 14px',
                      fontSize: '12.5px',
                      color: 'var(--muted-text-color)',
                      textAlign: 'center',
                      lineHeight: 1.6,
                    }}
                  >
                    No cloud snapshots yet for this document. Click{' '}
                    <strong>Save Snapshot Now</strong> to pin the current version in OSS.
                  </div>
                ) : (
                  revisions.map((rev, idx) => {
                    const isSelected = rev.key === selectedRevKey;
                    const badge = reasonBadgeMeta(rev.reason);
                    return (
                      <button
                        key={rev.key}
                        type="button"
                        onClick={() => {
                          setSelectedRevKey(rev.key);
                          if (isMobile) setMobileShowDetail(true);
                        }}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '10px 11px',
                          borderRadius: '8px',
                          border: isSelected
                            ? '1px solid var(--accent-color)'
                            : '1px solid transparent',
                          backgroundColor: isSelected
                            ? 'var(--active-item-bg, rgba(65,131,196,0.12))'
                            : 'transparent',
                          color: 'var(--text-color)',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '4px',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '6px',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span
                              style={{
                                fontFamily: 'var(--font-mono)',
                                fontSize: '12px',
                                fontWeight: 600,
                                color: isSelected
                                  ? 'var(--accent-color)'
                                  : 'var(--heading-color, var(--text-color))',
                              }}
                            >
                              v{rev.version}
                            </span>
                            {idx === 0 && (
                              <span
                                style={{
                                  fontSize: '10px',
                                  fontWeight: 600,
                                  padding: '1px 5px',
                                  borderRadius: '4px',
                                  backgroundColor: 'var(--hover-bg)',
                                  color: 'var(--muted-text-color)',
                                }}
                              >
                                Latest
                              </span>
                            )}
                            {badge && (
                              <span
                                style={{
                                  fontSize: '10px',
                                  fontWeight: 600,
                                  padding: '1px 5px',
                                  borderRadius: '4px',
                                  backgroundColor: badge.bg,
                                  border: `1px solid ${badge.border}`,
                                  color: 'var(--text-color)',
                                }}
                              >
                                {badge.label}
                              </span>
                            )}
                          </div>
                          <span
                            style={{
                              fontSize: '11px',
                              color: 'var(--muted-text-color)',
                              fontFamily: 'var(--font-mono)',
                            }}
                          >
                            {formatBytes(rev.size)}
                          </span>
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            fontSize: '11.5px',
                            color: 'var(--muted-text-color)',
                          }}
                        >
                          <span>{formatTimestamp(rev.timestamp)}</span>
                          <span>{formatRelativeTime(rev.timestamp)}</span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {/* Right Pane: Preview & Restore */}
            {(!isMobile || mobileShowDetail) && (
              <div
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  backgroundColor: 'var(--bg-color)',
                }}
              >
                {isMobile ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      padding: '8px 12px',
                      borderBottom: '1px solid var(--subtle-border-color, var(--border-color))',
                      backgroundColor: 'var(--side-bar-bg-color)',
                    }}
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setMobileShowDetail(false)}
                      className="text-[var(--accent-color)]"
                    >
                      <ArrowLeft size={15} weight="bold" />
                      <span>{t('mobile.backToList')}</span>
                    </Button>
                  </div>
                ) : null}

                {selectedRevision ? (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        padding: '10px 16px',
                        borderBottom: '1px solid var(--subtle-border-color, var(--border-color))',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Button
                          type="button"
                          size="sm"
                          variant={previewMode === 'content' ? 'secondary' : 'outline'}
                          onClick={() => setPreviewMode('content')}
                          className={cn(
                            previewMode === 'content' &&
                              'border-[var(--accent-color)] bg-[var(--active-item-bg)] text-[var(--accent-color)] hover:bg-[var(--active-item-bg)]'
                          )}
                        >
                          <FileText size={13} weight="regular" />
                          <span>Markdown Preview</span>
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          variant={previewMode === 'diff' ? 'secondary' : 'outline'}
                          onClick={() => setPreviewMode('diff')}
                          className={cn(
                            previewMode === 'diff' &&
                              'border-[var(--accent-color)] bg-[var(--active-item-bg)] text-[var(--accent-color)] hover:bg-[var(--active-item-bg)]'
                          )}
                        >
                          <Columns size={13} weight="regular" />
                          <span>Diff vs Current</span>
                        </Button>

                        {previewMode === 'diff' && selectedContent !== null && (
                          <span
                            style={{
                              fontSize: '11.5px',
                              color: 'var(--muted-text-color)',
                              fontFamily: 'var(--font-mono)',
                            }}
                          >
                            +{diffSummary.added} / -{diffSummary.removed}
                          </span>
                        )}
                      </div>

                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() => void handleRestoreSelected()}
                        disabled={restoringRevKey === selectedRevision.key}
                        className="h-8 px-3.5 text-[12.5px] font-semibold"
                      >
                        {restoringRevKey === selectedRevision.key ? (
                          <CircleNotch size={14} weight="bold" className="animate-spin" />
                        ) : (
                          <ArrowCounterClockwise size={14} weight="regular" />
                        )}
                        <span>Restore this version</span>
                      </Button>
                    </div>

                    <div
                      style={{
                        flex: 1,
                        overflow: 'auto',
                        padding: '16px',
                        backgroundColor: 'var(--code-bg, var(--bg-color))',
                      }}
                    >
                      {loadingContent ? (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                            padding: '48px 16px',
                            color: 'var(--muted-text-color)',
                            fontSize: '13px',
                          }}
                        >
                          <CircleNotch size={16} weight="bold" className="animate-spin" />
                          Loading revision snapshot...
                        </div>
                      ) : selectedContent === null ? (
                        <div
                          style={{
                            padding: '32px',
                            color: 'var(--muted-text-color)',
                            fontSize: '13px',
                            textAlign: 'center',
                          }}
                        >
                          Unable to preview this revision.
                        </div>
                      ) : previewMode === 'content' ? (
                        <pre
                          style={{
                            margin: 0,
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                            fontFamily: 'var(--font-mono)',
                            fontSize: '13px',
                            lineHeight: 1.65,
                            color: 'var(--text-color)',
                          }}
                        >
                          {selectedContent || '(empty document)'}
                        </pre>
                      ) : (
                        <div
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: '12.5px',
                            lineHeight: 1.6,
                          }}
                        >
                          {diffLines.map((line, idx) => {
                            const bg =
                              line.type === 'added'
                                ? 'var(--callout-tip-bg, rgba(26, 127, 55, 0.14))'
                                : line.type === 'removed'
                                  ? 'var(--callout-caution-bg, rgba(207, 34, 46, 0.14))'
                                  : 'transparent';
                            const prefix =
                              line.type === 'added'
                                ? '+'
                                : line.type === 'removed'
                                  ? '-'
                                  : ' ';
                            return (
                              <div
                                key={idx}
                                style={{
                                  display: 'flex',
                                  gap: '10px',
                                  padding: '1px 8px',
                                  backgroundColor: bg,
                                  borderRadius: '3px',
                                  whiteSpace: 'pre-wrap',
                                  wordBreak: 'break-word',
                                }}
                              >
                                <span
                                  style={{
                                    width: '14px',
                                    flexShrink: 0,
                                    userSelect: 'none',
                                    color: 'var(--muted-text-color)',
                                    fontWeight: 600,
                                  }}
                                >
                                  {prefix}
                                </span>
                                <span style={{ flex: 1 }}>{line.text || ' '}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div
                    style={{
                      flex: 1,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '10px',
                      color: 'var(--muted-text-color)',
                      fontSize: '13px',
                      padding: '24px',
                    }}
                  >
                    <ClockCounterClockwise size={28} weight="duotone" style={{ opacity: 0.45 }} />
                    <span>Select a snapshot from the left to inspect or restore it.</span>
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          {/* Tab 2: Trash (Deleted Docs) */}
          <TabsContent
            value="trash"
            className="flex-1 min-h-0 overflow-y-auto p-[18px] bg-[var(--bg-color)] data-[state=inactive]:hidden"
          >
            {trashedDocs.length === 0 ? (
              <div
                style={{
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '10px',
                  color: 'var(--muted-text-color)',
                  fontSize: '13.5px',
                  textAlign: 'center',
                }}
              >
                <Trash size={30} weight="duotone" style={{ opacity: 0.4 }} />
                <div>Trash is empty.</div>
                <div style={{ fontSize: '12px', maxWidth: '380px', lineHeight: 1.6 }}>
                  Deleted documents are soft-deleted and preserved safely in Aliyun OSS so you can
                  recover them anytime.
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {trashedDocs.map((doc) => {
                  const isRestoring = restoringTrashId === doc.id;
                  return (
                    <div
                      key={doc.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        padding: '12px 14px',
                        borderRadius: '9px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--side-bar-bg-color, var(--panel-bg-color))',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: '14px',
                            fontWeight: 600,
                            color: 'var(--heading-color, var(--text-color))',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {doc.title || 'Untitled'}
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                            marginTop: '4px',
                            fontSize: '12px',
                            color: 'var(--muted-text-color)',
                          }}
                        >
                          {doc.folder && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <FolderSimple size={12} weight="regular" />
                              {doc.folder}
                            </span>
                          )}
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <Clock size={12} weight="regular" />
                            Deleted {formatTimestamp(doc.deletedAt)}
                          </span>
                        </div>
                      </div>

                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() => void handleRestoreTrash(doc.id)}
                        disabled={isRestoring}
                        className="shrink-0 px-3 text-[12.5px] font-semibold"
                      >
                        {isRestoring ? (
                          <CircleNotch size={14} weight="bold" className="animate-spin" />
                        ) : (
                          <ArrowCounterClockwise size={14} weight="regular" />
                        )}
                        <span>Restore</span>
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </TabsContent>
        </Tabs>

        {/* Footer */}
        <DialogFooter className="shrink-0 justify-between">
          <span className="truncate text-[11.5px] text-[var(--muted-text-color)]">
            {revisions.length} snapshot{revisions.length === 1 ? '' : 's'} · {trashedDocs.length} in trash
          </span>
          <DialogClose asChild>
            <Button type="button" variant="default" size="sm">
              Close
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default VersionHistoryModal;
