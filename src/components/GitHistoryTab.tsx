import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowLeft,
  CircleNotch,
  GitCommit,
} from '@phosphor-icons/react';
import { cloudSync, type RemoteGitCommit } from '@/store/cloudSync';
import { useMobileViewport } from '@/hooks/useMobileViewport';

export interface GitHistoryTabProps {
  docId: string;
  onRestoreCommit: (sha: string) => Promise<void>;
}

export const GitHistoryTab: React.FC<GitHistoryTabProps> = ({
  docId,
  onRestoreCommit,
}) => {
  const { isMobile } = useMobileViewport();
  const [commits, setCommits] = useState<RemoteGitCommit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedSha, setSelectedSha] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'diff' | 'content'>('diff');
  const [commitContent, setCommitContent] = useState<string | null>(null);
  const [commitDiff, setCommitDiff] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);

  const loadLog = useCallback(async () => {
    if (!docId) return;
    setLoading(true);
    setError(null);
    try {
      const list = await cloudSync.getGitLog(docId, 50);
      setCommits(list);
      setSelectedSha((prev) =>
        prev && list.some((c) => c.sha === prev) ? prev : (list[0]?.sha ?? null)
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch Git log (offline?)');
    } finally {
      setLoading(false);
    }
  }, [docId]);

  useEffect(() => {
    void loadLog();
  }, [loadLog]);

  useEffect(() => {
    if (!selectedSha || !docId) {
      setCommitContent(null);
      setCommitDiff(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    void cloudSync
      .getGitCommit(selectedSha, docId)
      .then((res) => {
        if (cancelled) return;
        setCommitContent(res.content);
        setCommitDiff(res.diff);
      })
      .catch(() => {
        if (cancelled) return;
        setCommitContent(null);
        setCommitDiff(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSha, docId]);

  const selectedCommit = commits.find((c) => c.sha === selectedSha) ?? null;

  const handleRestore = async () => {
    if (!selectedCommit || restoring) return;
    setRestoring(true);
    try {
      await onRestoreCommit(selectedCommit.sha);
      await loadLog();
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>
      {/* Left: Git Commit Log */}
      {(!isMobile || !mobileShowDetail) && (
        <div
          style={{
            width: isMobile ? '100%' : '305px',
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
          {loading && commits.length === 0 ? (
            <div className="py-10 flex items-center justify-center gap-2 text-[13px]" style={{ color: 'var(--muted-text-color)' }}>
              <CircleNotch className="w-4 h-4 animate-spin" weight="bold" />
              <span>Loading Git commits…</span>
            </div>
          ) : error ? (
            <div className="p-4 text-center text-[12.5px]" style={{ color: 'var(--muted-text-color)' }}>
              {error}
            </div>
          ) : commits.length === 0 ? (
            <div className="p-6 text-center text-[12.5px]" style={{ color: 'var(--muted-text-color)' }}>
              No Git commits recorded yet. Save to create the first commit.
            </div>
          ) : (
            commits.map((commit, idx) => {
              const active = commit.sha === selectedSha;
              return (
                <button
                  key={commit.sha}
                  type="button"
                  onClick={() => {
                    setSelectedSha(commit.sha);
                    if (isMobile) setMobileShowDetail(true);
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '10px 11px',
                    borderRadius: '8px',
                    border: active
                      ? '1px solid var(--accent-color)'
                      : '1px solid transparent',
                    backgroundColor: active ? 'var(--active-item-bg)' : 'transparent',
                    color: 'var(--text-color)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <GitCommit
                        className="w-3.5 h-3.5 shrink-0"
                        weight={active ? 'duotone' : 'regular'}
                        style={{ color: active ? 'var(--accent-color)' : 'var(--muted-text-color)' }}
                      />
                      <code
                        className="text-[11.5px] font-mono font-semibold"
                        style={{ color: active ? 'var(--accent-color)' : 'var(--heading-color)' }}
                      >
                        {commit.shortSha}
                      </code>
                      {idx === 0 ? (
                        <span
                          className="text-[10px] font-semibold px-1.5 py-0 rounded"
                          style={{
                            backgroundColor: 'var(--hover-bg)',
                            color: 'var(--muted-text-color)',
                          }}
                        >
                          HEAD
                        </span>
                      ) : null}
                    </div>
                    <span className="text-[10.5px] shrink-0" style={{ color: 'var(--muted-text-color)' }}>
                      {new Date(commit.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div className="text-[12.5px] font-medium truncate" style={{ color: 'var(--heading-color)' }}>
                    {commit.message}
                  </div>
                  <div className="text-[11px] flex items-center justify-between" style={{ color: 'var(--muted-text-color)' }}>
                    <span>{commit.author}</span>
                    <span>{new Date(commit.timestamp).toLocaleDateString()}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}

      {/* Right: Native git diff / File Preview + Restore */}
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
              className="px-3 py-2 border-b"
              style={{
                borderColor: 'var(--subtle-border-color)',
                backgroundColor: 'var(--side-bar-bg-color)',
              }}
            >
              <button
                type="button"
                onClick={() => setMobileShowDetail(false)}
                className="inline-flex items-center gap-1.5 text-[13px] font-medium cursor-pointer"
                style={{ color: 'var(--accent-color)' }}
              >
                <ArrowLeft className="w-4 h-4" weight="bold" />
                <span>Back to commits</span>
              </button>
            </div>
          ) : null}

          {selectedCommit ? (
            <>
              <div
                className="px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2"
                style={{ borderColor: 'var(--subtle-border-color)' }}
              >
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setViewMode('diff')}
                    className="px-2.5 py-1 rounded-md text-[12px] font-medium border cursor-pointer"
                    style={{
                      backgroundColor:
                        viewMode === 'diff' ? 'var(--active-item-bg)' : 'transparent',
                      borderColor:
                        viewMode === 'diff' ? 'var(--accent-color)' : 'var(--border-color)',
                      color:
                        viewMode === 'diff' ? 'var(--accent-color)' : 'var(--muted-text-color)',
                    }}
                  >
                    git diff
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('content')}
                    className="px-2.5 py-1 rounded-md text-[12px] font-medium border cursor-pointer"
                    style={{
                      backgroundColor:
                        viewMode === 'content' ? 'var(--active-item-bg)' : 'transparent',
                      borderColor:
                        viewMode === 'content' ? 'var(--accent-color)' : 'var(--border-color)',
                      color:
                        viewMode === 'content' ? 'var(--accent-color)' : 'var(--muted-text-color)',
                    }}
                  >
                    Snapshot Content
                  </button>
                </div>

                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => void handleRestore()}
                  className="px-3 py-1.5 rounded-md text-[12px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  style={{ backgroundColor: 'var(--accent-color)' }}
                >
                  {restoring ? (
                    <CircleNotch className="w-3.5 h-3.5 animate-spin" weight="bold" />
                  ) : (
                    <ArrowCounterClockwise className="w-3.5 h-3.5" weight="regular" />
                  )}
                  <span>Restore {selectedCommit.shortSha}</span>
                </button>
              </div>

              <div className="flex-1 overflow-auto p-4 font-mono text-[12px] leading-relaxed">
                {loadingDetail ? (
                  <div className="py-10 flex items-center justify-center gap-2" style={{ color: 'var(--muted-text-color)' }}>
                    <CircleNotch className="w-4 h-4 animate-spin" weight="bold" />
                    <span>Loading commit…</span>
                  </div>
                ) : viewMode === 'diff' ? (
                  <div className="space-y-0.5">
                    {(commitDiff || '(No text diff in this commit)').split('\n').map((line, i) => {
                      const isAdd = line.startsWith('+') && !line.startsWith('+++');
                      const isDel = line.startsWith('-') && !line.startsWith('---');
                      const isHunk = line.startsWith('@@');
                      return (
                        <div
                          key={i}
                          className="px-2 py-0.5 rounded-sm whitespace-pre-wrap break-words"
                          style={{
                            backgroundColor: isAdd
                              ? 'rgba(26, 127, 55, 0.14)'
                              : isDel
                                ? 'rgba(207, 34, 46, 0.12)'
                                : isHunk
                                  ? 'var(--active-item-bg)'
                                  : 'transparent',
                            color: isHunk ? 'var(--accent-color)' : 'var(--text-color)',
                          }}
                        >
                          {line || ' '}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <pre className="whitespace-pre-wrap break-words m-0">{commitContent ?? ''}</pre>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
};
