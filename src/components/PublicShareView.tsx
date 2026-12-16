import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  DownloadSimple,
  Eye,
  ListBullets,
  Lock,
  Moon,
  Sun,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import {
  shareApi,
  type PublicShareLockedResponse,
  type PublicShareUnlockedResponse,
} from '../store/shareApi';
import { extractFrontmatter } from '../editor/frontmatter/frontmatterManager';
import { extractOutline, slugifyHeading } from '../editor/livePreview';
import { exportMarkdownFile } from '../editor/export/markdownDownload';
import type { OutlineItem } from '../types';

export interface PublicShareViewProps {
  token: string;
}

export const PublicShareView: React.FC<PublicShareViewProps> = ({ token }) => {
  const [loading, setLoading] = useState(true);
  const [unlocked, setUnlocked] = useState<PublicShareUnlockedResponse | null>(null);
  const [locked, setLocked] = useState<PublicShareLockedResponse | null>(null);
  const [errorState, setErrorState] = useState<{ kind: 'not_found' | 'expired' | 'error'; message: string } | null>(null);
  const [passcode, setPasscode] = useState('');
  const [passcodeError, setPasscodeError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [renderedHtml, setRenderedHtml] = useState('');
  const [rendering, setRendering] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const [dark, setDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', dark ? 'night' : 'github');
  }, [dark]);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setErrorState(null);
    setLocked(null);
    setUnlocked(null);
    const res = await shareApi.fetchPublicShare(token);
    if (res.status === 'ok') {
      setUnlocked(res.data);
    } else if (res.status === 'locked') {
      setLocked(res.data);
    } else if (res.status === 'expired') {
      setErrorState({ kind: 'expired', message: res.error });
    } else if (res.status === 'not_found') {
      setErrorState({ kind: 'not_found', message: res.error });
    } else {
      setErrorState({ kind: 'error', message: res.error });
    }
    setLoading(false);
  }, [token]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const parsedDoc = useMemo(() => {
    if (!unlocked) return null;
    const extracted = extractFrontmatter(unlocked.content);
    const displayTitle = (
      extracted.data.title ||
      unlocked.title.replace(/\.md$/i, '') ||
      'Untitled'
    ).trim();
    const outline: OutlineItem[] = extractOutline(unlocked.content);
    return {
      displayTitle,
      body: extracted.body,
      tags: extracted.data.tags?.length ? extracted.data.tags : unlocked.tags,
      outline,
    };
  }, [unlocked]);

  useEffect(() => {
    if (parsedDoc?.displayTitle) {
      document.title = `${parsedDoc.displayTitle} — OhMyMarkdown`;
    } else if (locked?.title) {
      document.title = `${locked.title.replace(/\.md$/i, '')} — OhMyMarkdown`;
    } else {
      document.title = 'OhMyMarkdown — Shared Document';
    }
  }, [parsedDoc?.displayTitle, locked?.title]);

  // Dynamically import full Markdown + KaTeX + Mermaid HTML renderer (zero initial bundle impact)
  useEffect(() => {
    if (!parsedDoc) {
      setRenderedHtml('');
      return;
    }
    let cancelled = false;
    setRendering(true);
    void import('../editor/export')
      .then(({ renderMarkdownToHtml }) => renderMarkdownToHtml(parsedDoc.body))
      .then((html) => {
        if (!cancelled) {
          setRenderedHtml(html);
          setRendering(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRenderedHtml('');
          setRendering(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [parsedDoc]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || verifying) return;
    setVerifying(true);
    setPasscodeError(null);
    const res = await shareApi.verifyPublicSharePasscode(token, passcode.trim());
    if (res.status === 'ok') {
      setLocked(null);
      setUnlocked(res.data);
    } else {
      setPasscodeError(
        res.status === 'error' && res.httpStatus === 429
          ? '尝试次数过多，请稍后再试'
          : '访问密码不正确，请重试'
      );
    }
    setVerifying(false);
  };

  const handleCopyMarkdown = async () => {
    if (!unlocked || !parsedDoc) return;
    try {
      await navigator.clipboard.writeText(unlocked.content);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const jumpToHeading = (slug: string, text: string) => {
    const container = document.getElementById('ohmymarkdown-share-article');
    if (!container) return;
    const byId = document.getElementById(slug);
    if (byId) {
      byId.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setMobileTocOpen(false);
      return;
    }
    const headings = container.querySelectorAll('h1, h2, h3, h4, h5, h6');
    for (const h of Array.from(headings)) {
      if ((h.textContent ?? '').trim() === text.trim()) {
        h.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setMobileTocOpen(false);
        return;
      }
    }
  };

  const formatDate = (ts: number) => {
    const d = new Date(ts);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };

  return (
    <div
      className="h-full w-full overflow-y-auto overflow-x-hidden flex flex-col"
      style={{
        backgroundColor: 'var(--bg-color)',
        color: 'var(--text-color)',
        WebkitOverflowScrolling: 'touch',
        overscrollBehaviorY: 'contain',
      }}
    >
      {/* Top Reader Navigation Bar */}
      <header
        className="sticky top-0 z-30 h-[52px] px-4 sm:px-6 border-b flex items-center justify-between gap-3 backdrop-blur-md"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-color) 90%, transparent)',
          borderColor: 'var(--subtle-border-color)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <a
            href="/"
            className="text-[14px] font-bold tracking-tight shrink-0 hover:opacity-80 transition-opacity"
            style={{ color: 'var(--heading-color)' }}
          >
            OhMyMarkdown
          </a>
          {parsedDoc ? (
            <>
              <span className="opacity-30">/</span>
              <span
                className="text-[13px] font-medium truncate"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {parsedDoc.displayTitle}
              </span>
            </>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {parsedDoc && parsedDoc.outline.length > 0 ? (
            <button
              type="button"
              onClick={() => setMobileTocOpen((v) => !v)}
              className="lg:hidden h-[30px] px-2.5 rounded-lg border text-[12px] inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] cursor-pointer"
              style={{
                borderColor: 'var(--border-color)',
                color: 'var(--text-color)',
              }}
            >
              <ListBullets size={14} />
              <span>目录</span>
            </button>
          ) : null}

          {unlocked?.allowDownload && parsedDoc ? (
            <>
              <button
                type="button"
                onClick={() => void handleCopyMarkdown()}
                className="h-[30px] px-2.5 rounded-lg border text-[12px] inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{
                  borderColor: 'var(--border-color)',
                  color: copiedMd ? '#059669' : 'var(--text-color)',
                }}
                title="复制 Markdown 原文"
              >
                {copiedMd ? <Check size={13} weight="bold" /> : <Copy size={13} />}
                <span className="hidden sm:inline">{copiedMd ? '已复制' : '复制 MD'}</span>
              </button>
              <button
                type="button"
                onClick={() => exportMarkdownFile(unlocked.title, unlocked.content)}
                className="h-[30px] px-2.5 rounded-lg border text-[12px] inline-flex items-center gap-1 hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
                style={{
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-color)',
                }}
                title="下载 .md 文件"
              >
                <DownloadSimple size={13} />
                <span className="hidden sm:inline">下载</span>
              </button>
            </>
          ) : null}

          <button
            type="button"
            onClick={() => setDark((v) => !v)}
            className="w-[30px] h-[30px] rounded-lg border flex items-center justify-center hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
            style={{
              borderColor: 'var(--border-color)',
              color: 'var(--muted-text-color)',
            }}
            title={dark ? '切换浅色模式' : '切换深色模式'}
            aria-label="Toggle theme"
          >
            {dark ? <Sun size={14} weight="duotone" /> : <Moon size={14} weight="duotone" />}
          </button>

          <a
            href="/"
            className="h-[30px] px-3 rounded-lg text-[12px] font-medium inline-flex items-center transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--accent-color)',
              color: '#ffffff',
            }}
          >
            打开工作台
          </a>
        </div>
      </header>

      {/* Main Content */}
      {loading ? (
        <div className="flex-1 flex items-center justify-center p-10 text-[13px] opacity-70">
          正在加载分享文档…
        </div>
      ) : errorState ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <div
            className="max-w-[420px] w-full rounded-2xl border p-7 text-center space-y-3"
            style={{
              backgroundColor: 'var(--side-bar-bg-color)',
              borderColor: 'var(--border-color)',
            }}
          >
            <WarningCircle size={36} weight="duotone" className="mx-auto opacity-60" />
            <h1 className="text-[17px] font-bold" style={{ color: 'var(--heading-color)' }}>
              {errorState.kind === 'expired'
                ? '该分享链接已过期'
                : '分享链接不存在或已被取消'}
            </h1>
            <p className="text-[13px] leading-relaxed" style={{ color: 'var(--muted-text-color)' }}>
              {errorState.kind === 'expired'
                ? '作者设置的访问有效期已结束，请联系作者重新获取链接。'
                : '该链接可能已被作者关闭分享，或原文档已被删除。'}
            </p>
            <div className="pt-2">
              <a
                href="/"
                className="inline-flex h-[34px] px-4 items-center rounded-lg text-[12.5px] font-medium"
                style={{
                  backgroundColor: 'var(--accent-color)',
                  color: '#ffffff',
                }}
              >
                返回 OhMyMarkdown
              </a>
            </div>
          </div>
        </div>
      ) : locked ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <form
            onSubmit={handleUnlock}
            className="max-w-[400px] w-full rounded-2xl border p-6 space-y-4"
            style={{
              backgroundColor: 'var(--side-bar-bg-color)',
              borderColor: 'var(--border-color)',
            }}
          >
            <div className="flex items-center gap-2.5">
              <span
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--accent-color) 12%, transparent)',
                  color: 'var(--accent-color)',
                }}
              >
                <Lock size={18} weight="duotone" />
              </span>
              <div className="min-w-0">
                <h1 className="text-[15px] font-bold truncate" style={{ color: 'var(--heading-color)' }}>
                  {locked.title.replace(/\.md$/i, '')}
                </h1>
                <p className="text-[12px]" style={{ color: 'var(--muted-text-color)' }}>
                  作者 {locked.authorName} 设置了访问密码
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <input
                type="password"
                autoFocus
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="请输入访问密码…"
                className="w-full h-[38px] px-3 rounded-lg border text-[13.5px] outline-none"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: passcodeError ? '#dc2626' : 'var(--border-color)',
                  color: 'var(--text-color)',
                }}
              />
              {passcodeError ? (
                <p className="text-[12px]" style={{ color: '#dc2626' }}>
                  {passcodeError}
                </p>
              ) : null}
            </div>

            <button
              type="submit"
              disabled={verifying || !passcode.trim()}
              className="w-full h-[38px] rounded-lg text-[13px] font-semibold cursor-pointer disabled:opacity-50"
              style={{
                backgroundColor: 'var(--accent-color)',
                color: '#ffffff',
              }}
            >
              {verifying ? '正在验证…' : '验证并阅读文档'}
            </button>
          </form>
        </div>
      ) : unlocked && parsedDoc ? (
        <div className="flex-1 w-full max-w-[1120px] mx-auto px-4 sm:px-8 py-8 sm:py-12 flex items-start gap-10">
          {/* Desktop Sticky TOC Outline */}
          {parsedDoc.outline.length > 0 ? (
            <aside className="hidden lg:block w-[220px] shrink-0 sticky top-[76px] max-h-[calc(100vh-110px)] overflow-y-auto pr-2">
              <div
                className="text-[11px] font-semibold uppercase tracking-wider mb-2.5"
                style={{ color: 'var(--muted-text-color)' }}
              >
                目录大纲
              </div>
              <nav className="space-y-1">
                {parsedDoc.outline.map((item) => {
                  const slug = slugifyHeading(item.text);
                  return (
                    <button
                      key={`${item.line}-${slug}`}
                      type="button"
                      onClick={() => jumpToHeading(slug, item.text)}
                      className="w-full text-left py-1 text-[12.5px] leading-snug truncate hover:underline cursor-pointer block transition-colors"
                      style={{
                        paddingLeft: `${Math.max(0, item.level - 1) * 12}px`,
                        color: 'var(--muted-text-color)',
                      }}
                      title={item.text}
                    >
                      {item.text}
                    </button>
                  );
                })}
              </nav>
            </aside>
          ) : null}

          {/* Mobile TOC Overlay */}
          {mobileTocOpen && parsedDoc.outline.length > 0 ? (
            <div
              className="lg:hidden fixed inset-0 z-50 bg-black/30 flex justify-end"
              onClick={() => setMobileTocOpen(false)}
            >
              <div
                className="w-[260px] h-full p-4 overflow-y-auto space-y-3 border-l"
                style={{
                  backgroundColor: 'var(--bg-color)',
                  borderColor: 'var(--border-color)',
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                    目录大纲
                  </span>
                  <button
                    type="button"
                    onClick={() => setMobileTocOpen(false)}
                    className="p-1 rounded hover:bg-[var(--hover-bg)]"
                  >
                    <X size={14} weight="bold" />
                  </button>
                </div>
                <nav className="space-y-1">
                  {parsedDoc.outline.map((item) => {
                    const slug = slugifyHeading(item.text);
                    return (
                      <button
                        key={`${item.line}-${slug}`}
                        type="button"
                        onClick={() => jumpToHeading(slug, item.text)}
                        className="w-full text-left py-1.5 text-[13px] truncate block"
                        style={{
                          paddingLeft: `${Math.max(0, item.level - 1) * 12}px`,
                          color: 'var(--text-color)',
                        }}
                      >
                        {item.text}
                      </button>
                    );
                  })}
                </nav>
              </div>
            </div>
          ) : null}

          {/* Main Reading Article */}
          <article className="flex-1 min-w-0 max-w-[780px] mx-auto w-full">
            <header
              className="pb-6 mb-7 border-b space-y-3"
              style={{ borderColor: 'var(--subtle-border-color)' }}
            >
              <h1
                className="text-[28px] sm:text-[34px] font-bold tracking-tight leading-tight"
                style={{ color: 'var(--heading-color)' }}
              >
                {parsedDoc.displayTitle}
              </h1>

              <div
                className="flex items-center gap-3 flex-wrap text-[12.5px]"
                style={{ color: 'var(--muted-text-color)' }}
              >
                <span>作者：{unlocked.authorName}</span>
                <span>·</span>
                <span>更新于 {formatDate(unlocked.updatedAt)}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Eye size={13} />
                  <span>{unlocked.viewCount} 次阅读</span>
                </span>
              </div>

              {parsedDoc.tags.length > 0 ? (
                <div className="flex items-center gap-1.5 flex-wrap pt-1">
                  {parsedDoc.tags.map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 rounded-full text-[11px] font-medium"
                      style={{
                        backgroundColor: 'var(--side-bar-bg-color)',
                        color: 'var(--muted-text-color)',
                        border: '1px solid var(--subtle-border-color)',
                      }}
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              ) : null}
            </header>

            {rendering ? (
              <div className="py-12 text-center text-[13px] opacity-65">
                正在渲染文档内容…
              </div>
            ) : (
              <div
                id="ohmymarkdown-share-article"
                className="typomark-review-prose prose max-w-none text-[15.5px] leading-[1.8]"
                style={{ color: 'var(--text-color)' }}
                dangerouslySetInnerHTML={{ __html: renderedHtml }}
              />
            )}

            <footer
              className="mt-14 pt-6 border-t flex items-center justify-between text-[12px]"
              style={{
                borderColor: 'var(--subtle-border-color)',
                color: 'var(--muted-text-color)',
              }}
            >
              <span>由 OhMyMarkdown 公开分享</span>
              <a
                href="/"
                className="hover:underline"
                style={{ color: 'var(--accent-color)' }}
              >
                使用 OhMyMarkdown 写作 →
              </a>
            </footer>
          </article>
        </div>
      ) : null}
    </div>
  );
};
