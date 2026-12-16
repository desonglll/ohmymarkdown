import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  ArrowSquareOut,
  Check,
  Copy,
  Eye,
  GlobeSimple,
  LinkSimple,
  Lock,
  ShareNetwork,
  X,
} from '@phosphor-icons/react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Switch,
} from '@/components/ui';
import { useI18n } from '../i18n';
import {
  buildPublicShareUrl,
  shareApi,
  type DocShareInfo,
} from '../store/shareApi';

export interface ShareModalProps {
  open: boolean;
  docId: string;
  docTitle: string;
  onBeforeShare?: () => Promise<void>;
  onClose: () => void;
}

const EXPIRY_OPTIONS: readonly { days: number | null; zh: string; en: string; ja: string }[] = [
  { days: null, zh: '永久有效', en: 'Never expires', ja: '無期限' },
  { days: 1, zh: '1 天', en: '1 day', ja: '1 日' },
  { days: 7, zh: '7 天', en: '7 days', ja: '7 日' },
  { days: 30, zh: '30 天', en: '30 days', ja: '30 日' },
];

export const ShareModal: React.FC<ShareModalProps> = ({
  open,
  docId,
  docTitle,
  onBeforeShare,
  onClose,
}) => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [share, setShare] = useState<DocShareInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [passcodeDraft, setPasscodeDraft] = useState('');
  const [editingPasscode, setEditingPasscode] = useState(false);

  const cleanTitle = docTitle.replace(/\.md$/i, '');

  const loadShare = useCallback(async () => {
    if (!docId) return;
    setLoading(true);
    setError(null);
    try {
      const info = await shareApi.getDocShare(docId);
      setShare(info);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load share status');
    } finally {
      setLoading(false);
    }
  }, [docId]);

  useEffect(() => {
    if (!open) return;
    setCopied(false);
    setPasscodeDraft('');
    setEditingPasscode(false);
    void loadShare();
  }, [open, loadShare]);

  const shareUrl = share ? buildPublicShareUrl(share.token) : '';

  const handleToggleShare = async (enabled: boolean) => {
    setSaving(true);
    setError(null);
    try {
      if (enabled) {
        // Flush any unsaved edits first so the shared page reflects latest text immediately
        await onBeforeShare?.();
        const created = await shareApi.upsertDocShare(docId, {
          allowDownload: true,
        });
        setShare(created);
      } else {
        await shareApi.revokeDocShare(docId);
        setShare(null);
        setEditingPasscode(false);
        setPasscodeDraft('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateSettings = async (patch: {
    expiresInDays?: number | null;
    passcode?: string | null;
    allowDownload?: boolean;
    regenerateToken?: boolean;
  }) => {
    setSaving(true);
    setError(null);
    try {
      const updated = await shareApi.upsertDocShare(docId, patch);
      setShare(updated);
      if (patch.passcode !== undefined) {
        setEditingPasscode(false);
        setPasscodeDraft('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update share settings');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(pick('复制失败，请手动复制链接', 'Copy failed, please copy manually', 'コピーに失敗しました'));
    }
  };

  const formatExpiryDate = (ts: number | null) => {
    if (!ts) return pick('永久有效', 'Never expires', '無期限');
    const d = new Date(ts);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return pick(`${yyyy}-${mm}-${dd} 到期`, `Expires ${yyyy}-${mm}-${dd}`, `${yyyy}-${mm}-${dd} まで`);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="max-w-[500px] w-[94vw] p-0 overflow-hidden rounded-2xl border shadow-2xl gap-0"
        style={{
          backgroundColor: 'var(--bg-color)',
          borderColor: 'var(--border-color)',
          color: 'var(--text-color)',
        }}
      >
        <DialogTitle className="sr-only">
          {pick('分享文档', 'Share Document', 'ドキュメントを共有')}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {pick('生成公开只读链接将文档分享给他人阅读。', 'Create a public read-only link to share this document.', '公開閲覧リンクを作成します。')}
        </DialogDescription>

        {/* Header */}
        <div
          className="px-5 py-3.5 border-b flex items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--panel-bg-color)',
            borderColor: 'var(--border-color)',
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--accent-color) 13%, transparent)',
                color: 'var(--accent-color)',
              }}
            >
              <ShareNetwork size={15} weight="duotone" />
            </span>
            <div className="min-w-0">
              <div
                className="text-[14px] font-semibold truncate"
                style={{ color: 'var(--heading-color)' }}
              >
                {pick('分享文档', 'Share Document', 'ドキュメントを共有')}
              </div>
              <div
                className="text-[11px] truncate"
                style={{ color: 'var(--muted-text-color)' }}
              >
                {cleanTitle}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-[28px] h-[28px] rounded-md flex items-center justify-center hover:bg-[var(--hover-bg)] transition-colors cursor-pointer"
            style={{ color: 'var(--muted-text-color)' }}
            aria-label={pick('关闭', 'Close', '閉じる')}
          >
            <X size={15} weight="bold" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {error ? (
            <div
              className="px-3 py-2 rounded-lg border text-[12px]"
              style={{
                backgroundColor: 'rgba(220, 38, 38, 0.08)',
                borderColor: 'rgba(220, 38, 38, 0.25)',
                color: '#dc2626',
              }}
            >
              {error}
            </div>
          ) : null}

          {/* Master Public Link Toggle */}
          <div
            className="rounded-xl border px-4 py-3 flex items-center justify-between gap-3"
            style={{
              backgroundColor: 'var(--side-bar-bg-color)',
              borderColor: share
                ? 'color-mix(in srgb, var(--accent-color) 32%, var(--border-color))'
                : 'var(--subtle-border-color)',
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <GlobeSimple
                size={18}
                weight="duotone"
                style={{ color: share ? 'var(--accent-color)' : 'var(--muted-text-color)' }}
                className="shrink-0"
              />
              <div className="min-w-0">
                <div className="text-[13px] font-semibold" style={{ color: 'var(--heading-color)' }}>
                  {pick('公开只读链接分享', 'Public Read-Only Link', '公開リンク共有')}
                </div>
                <div className="text-[11.5px]" style={{ color: 'var(--muted-text-color)' }}>
                  {share
                    ? pick(
                        '拥有链接的人可免登录阅读最新内容（批注不会公开）',
                        'Anyone with the link can view latest content (private notes excluded)',
                        'リンクを知っている人はログイン不要で閲覧できます'
                      )
                    : pick(
                        '当前仅自己可见，开启后生成可分享网页链接',
                        'Private by default. Enable to create a shareable link',
                        '現在は非公開です。オンにすると共有リンクを作成します'
                      )}
                </div>
              </div>
            </div>

            <Switch
              checked={Boolean(share)}
              disabled={loading || saving}
              onCheckedChange={(checked) => void handleToggleShare(checked)}
              aria-label={pick('开启公开链接分享', 'Toggle public share link', '公開リンクを切替')}
            />
          </div>

          {loading ? (
            <div
              className="py-4 text-center text-[12px] opacity-70"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {pick('正在加载分享状态…', 'Loading share status…', '読み込み中…')}
            </div>
          ) : share ? (
            <div className="space-y-4">
              {/* Share URL Copy Box */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <div
                    className="flex-1 min-w-0 h-[36px] px-3 rounded-lg border flex items-center gap-2 text-[12px] font-mono"
                    style={{
                      backgroundColor: 'var(--side-bar-bg-color)',
                      borderColor: 'var(--border-color)',
                      color: 'var(--text-color)',
                    }}
                  >
                    <LinkSimple size={14} className="shrink-0 opacity-60" />
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 min-w-0 bg-transparent outline-none truncate"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleCopyUrl()}
                    className="h-[36px] px-3.5 rounded-lg text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-opacity hover:opacity-90"
                    style={{
                      backgroundColor: copied ? '#059669' : 'var(--accent-color)',
                      color: '#ffffff',
                    }}
                  >
                    {copied ? <Check size={14} weight="bold" /> : <Copy size={14} weight="bold" />}
                    <span>
                      {copied
                        ? pick('已复制', 'Copied', 'コピー済')
                        : pick('复制链接', 'Copy Link', 'コピー')}
                    </span>
                  </button>
                </div>

                {/* Telemetry & Preview / Regenerate */}
                <div
                  className="flex items-center justify-between gap-2 text-[11px]"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  <div className="flex items-center gap-3 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Eye size={12} />
                      <span>
                        {pick(
                          `已浏览 ${share.viewCount} 次`,
                          `${share.viewCount} view(s)`,
                          `${share.viewCount} 回閲覧`
                        )}
                      </span>
                    </span>
                    <span>·</span>
                    <span>{formatExpiryDate(share.expiresAt)}</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <a
                      href={shareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 hover:underline"
                      style={{ color: 'var(--accent-color)' }}
                    >
                      <ArrowSquareOut size={12} />
                      <span>{pick('预览页面', 'Preview', 'プレビュー')}</span>
                    </a>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleUpdateSettings({ regenerateToken: true })}
                      className="inline-flex items-center gap-1 hover:underline cursor-pointer disabled:opacity-50"
                      title={pick('生成全新链接，旧链接立即失效', 'Generate a fresh link and invalidate the old one', 'リンクを再生成')}
                    >
                      <ArrowsClockwise size={11.5} />
                      <span>{pick('重置链接', 'Reset Link', '再生成')}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Expiry Quick Pills */}
              <div
                className="pt-3 border-t space-y-2"
                style={{ borderColor: 'var(--subtle-border-color)' }}
              >
                <div className="text-[12px] font-medium" style={{ color: 'var(--heading-color)' }}>
                  {pick('链接有效期', 'Link Expiration', '有効期限')}
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {EXPIRY_OPTIONS.map((opt) => (
                    <button
                      key={String(opt.days)}
                      type="button"
                      disabled={saving}
                      onClick={() => void handleUpdateSettings({ expiresInDays: opt.days })}
                      className="h-[28px] rounded-lg border text-[11.5px] font-medium transition-colors hover:bg-[var(--hover-bg)] cursor-pointer disabled:opacity-50"
                      style={{
                        borderColor:
                          opt.days === null && share.expiresAt === null
                            ? 'var(--accent-color)'
                            : 'var(--border-color)',
                        backgroundColor:
                          opt.days === null && share.expiresAt === null
                            ? 'color-mix(in srgb, var(--accent-color) 10%, transparent)'
                            : 'var(--bg-color)',
                        color:
                          opt.days === null && share.expiresAt === null
                            ? 'var(--accent-color)'
                            : 'var(--text-color)',
                      }}
                    >
                      {pick(opt.zh, opt.en, opt.ja)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Access Passcode */}
              <div
                className="pt-3 border-t space-y-2"
                style={{ borderColor: 'var(--subtle-border-color)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[12px] font-medium" style={{ color: 'var(--heading-color)' }}>
                    <Lock size={13} weight="duotone" style={{ color: share.hasPasscode ? 'var(--accent-color)' : 'var(--muted-text-color)' }} />
                    <span>{pick('访问密码保护', 'Passcode Protection', 'パスワード保護')}</span>
                    {share.hasPasscode ? (
                      <span
                        className="px-1.5 py-[1px] rounded text-[10px] font-semibold"
                        style={{
                          backgroundColor: 'rgba(5, 150, 105, 0.12)',
                          color: '#059669',
                        }}
                      >
                        {pick('已启用', 'Active', '有効')}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2 text-[11.5px]">
                    {share.hasPasscode ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleUpdateSettings({ passcode: null })}
                        className="hover:underline cursor-pointer"
                        style={{ color: '#dc2626' }}
                      >
                        {pick('清除密码', 'Remove', '解除')}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setEditingPasscode((v) => !v)}
                      className="hover:underline cursor-pointer"
                      style={{ color: 'var(--accent-color)' }}
                    >
                      {editingPasscode
                        ? pick('取消', 'Cancel', 'キャンセル')
                        : share.hasPasscode
                          ? pick('修改密码', 'Change', '変更')
                          : pick('设置密码', 'Set Passcode', '設定')}
                    </button>
                  </div>
                </div>

                {editingPasscode ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = passcodeDraft.trim();
                      if (!clean) return;
                      void handleUpdateSettings({ passcode: clean });
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={passcodeDraft}
                      onChange={(e) => setPasscodeDraft(e.target.value)}
                      placeholder={pick('输入 4–32 位访问密码…', 'Enter access passcode…', 'パスワードを入力…')}
                      className="flex-1 min-w-0 h-[32px] px-2.5 rounded-lg border text-[12px] outline-none"
                      style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'var(--accent-color)',
                        color: 'var(--text-color)',
                      }}
                    />
                    <button
                      type="submit"
                      disabled={saving || !passcodeDraft.trim()}
                      className="h-[32px] px-3 rounded-lg text-[12px] font-medium cursor-pointer disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--accent-color)',
                        color: '#ffffff',
                      }}
                    >
                      {pick('保存', 'Save', '保存')}
                    </button>
                  </form>
                ) : null}
              </div>

              {/* Allow Download Toggle */}
              <div
                className="pt-3 border-t flex items-center justify-between gap-2"
                style={{ borderColor: 'var(--subtle-border-color)' }}
              >
                <span className="text-[12px] font-medium" style={{ color: 'var(--heading-color)' }}>
                  {pick('允许访客复制与下载 Markdown 原文', 'Allow viewers to copy / download Markdown', 'Markdown のコピー・ダウンロードを許可')}
                </span>
                <Switch
                  checked={share.allowDownload}
                  disabled={saving}
                  onCheckedChange={(checked) =>
                    void handleUpdateSettings({ allowDownload: checked })
                  }
                />
              </div>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
};
