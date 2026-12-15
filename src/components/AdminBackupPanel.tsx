import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  CheckCircle,
  CircleNotch,
  Clock,
  CloudArrowUp,
  CloudCheck,
  Database,
  DownloadSimple,
  FileArchive,
  Trash,
  UploadSimple,
  WarningCircle,
} from '@phosphor-icons/react';
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@/components/ui';
import {
  authApi,
  type BackupConfig,
  type BackupOverviewResponse,
  type BackupScheduleType,
  type SystemImportMode,
  type SystemImportResult,
} from '@/store/authApi';
import { useI18n } from '@/i18n';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(ts: number | null, locale: string): string {
  if (!ts) return '—';
  try {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

export const AdminBackupPanel: React.FC = () => {
  const { locale } = useI18n();
  const isZh = locale === 'zh-CN';
  const isJa = locale === 'ja';
  const pick = (zh: string, en: string, ja: string) =>
    isZh ? zh : isJa ? ja : en;

  const idPrefix = useId();
  const [overview, setOverview] = useState<BackupOverviewResponse | null>(null);
  const [draft, setDraft] = useState<BackupConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningNow, setRunningNow] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [exportingFull, setExportingFull] = useState(false);
  const [importingFull, setImportingFull] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [exportIncludeRevisions, setExportIncludeRevisions] = useState(true);
  const [exportIncludeGit, setExportIncludeGit] = useState(true);
  const [exportIncludeAssets, setExportIncludeAssets] = useState(true);
  const [exportSaveToOss, setExportSaveToOss] = useState(false);
  const [importMode, setImportMode] = useState<SystemImportMode>('replace');
  const [createSafetyBackup, setCreateSafetyBackup] = useState(true);
  const [lastRestoreResult, setLastRestoreResult] = useState<SystemImportResult | null>(null);
  const importFileRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await authApi.getBackupOverview();
      setOverview(data);
      setDraft(data.config);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load backup status');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSaveConfig = async () => {
    if (!draft || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await authApi.updateBackupConfig({
        enabled: draft.enabled,
        schedule: draft.schedule,
        hour: draft.hour,
        minute: draft.minute,
        dayOfWeek: draft.dayOfWeek,
        intervalHours: draft.intervalHours,
        retentionCount: draft.retentionCount,
        includeWorkspaces: draft.includeWorkspaces,
        timezoneOffsetMinutes: draft.timezoneOffsetMinutes,
      });
      setOverview(updated);
      setDraft(updated.config);
      setNotice(
        pick(
          '定期备份策略已保存并同步至 OSS',
          'Backup schedule saved and synced to OSS',
          'バックアップ設定を保存し OSS に同期しました'
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save backup config');
    } finally {
      setSaving(false);
    }
  };

  const handleTriggerNow = async () => {
    if (runningNow) return;
    setRunningNow(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authApi.triggerBackupNow();
      setOverview({
        config: res.config,
        status: res.status,
        backups: res.backups,
      });
      setDraft(res.config);
      setNotice(
        pick(
          `备份完成并已上传至 OSS（${res.backup.filename}，${formatBytes(res.backup.sizeBytes)}）`,
          `Backup uploaded to OSS (${res.backup.filename}, ${formatBytes(res.backup.sizeBytes)})`,
          `OSS へバックアップ完了（${res.backup.filename}）`
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup failed');
    } finally {
      setRunningNow(false);
    }
  };

  const handleDeleteBackup = async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    setError(null);
    try {
      const updated = await authApi.deleteBackup(id);
      setOverview(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete backup');
    } finally {
      setDeletingId(null);
    }
  };

  const handleExportFullSystem = async () => {
    if (exportingFull) return;
    setExportingFull(true);
    setError(null);
    setNotice(null);
    try {
      const { blob, filename, sha256 } = await authApi.exportFullSystemArchive({
        includeRevisions: exportIncludeRevisions,
        includeGitBundles: exportIncludeGit,
        includeAssets: exportIncludeAssets,
        saveToOss: exportSaveToOss,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(
        pick(
          `整站数据包已导出：${filename}（${formatBytes(blob.size)}${sha256 ? `，SHA-256: ${sha256.slice(0, 12)}` : ''}）`,
          `Full system archive exported: ${filename} (${formatBytes(blob.size)})`,
          `システム全体のアーカイブをエクスポートしました: ${filename}（${formatBytes(blob.size)}）`
        )
      );
      if (exportSaveToOss) {
        void loadOverview();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Full system export failed');
    } finally {
      setExportingFull(false);
    }
  };

  const formatRestoreNotice = (res: SystemImportResult) => {
    const r = res.restored;
    const safetySuffix = res.safetyBackupId
      ? pick(
          `（恢复前安全快照：${res.safetyBackupId}）`,
          ` (pre-restore safety backup: ${res.safetyBackupId})`,
          `（復元前安全スナップショット: ${res.safetyBackupId}）`
        )
      : '';
    return pick(
      `系统数据恢复成功（${res.mode === 'replace' ? '完整覆盖' : '安全合并'}）：${r.users} 个用户、${r.workspaces} 个工作区、${r.documents} 篇文档、${r.revisions} 个历史版本、${r.assets} 个附件、${r.gitBundles} 个 Git 仓库${safetySuffix}`,
      `System restored (${res.mode}): ${r.users} users, ${r.workspaces} workspaces, ${r.documents} docs, ${r.revisions} revisions, ${r.assets} assets, ${r.gitBundles} git bundles${safetySuffix}`,
      `システムデータを復元しました（${res.mode}）: ユーザー ${r.users}・ワークスペース ${r.workspaces}・ドキュメント ${r.documents}${safetySuffix}`
    );
  };

  const handleImportFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || importingFull) return;

    const confirmMsg =
      importMode === 'replace'
        ? pick(
            `确认从 "${file.name}" 执行【完整覆盖恢复】吗？\n\n这将替换当前系统的所有用户账号、配置与工作区文档（${createSafetyBackup ? '恢复前会自动在 OSS 创建一份安全备份' : '未开启恢复前安全备份！'}）。`,
            `Restore full system from "${file.name}" in REPLACE mode?\n\nThis overwrites current users, config, and workspaces (${createSafetyBackup ? 'a pre-restore safety backup will be created on OSS first' : 'safety backup is disabled!'}).`,
            `"${file.name}" から【完全上書き復元】を実行しますか？`
          )
        : pick(
            `确认从 "${file.name}" 执行【安全合并导入】吗？\n\n已有账号和工作区文档将保留，缺失的数据会被导入合并。`,
            `Import "${file.name}" in MERGE mode?\n\nExisting users and documents are preserved while missing entries are merged.`,
            `"${file.name}" から【マージインポート】を実行しますか？`
          );

    if (!window.confirm(confirmMsg)) return;

    setImportingFull(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authApi.importFullSystemZip(file, {
        mode: importMode,
        createSafetyBackup,
      });
      setOverview({
        config: res.config,
        status: res.status,
        backups: res.backups,
      });
      setDraft(res.config);
      setLastRestoreResult(res);
      setNotice(formatRestoreNotice(res));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Full system import failed');
    } finally {
      setImportingFull(false);
    }
  };

  const handleRestoreSnapshot = async (id: string, filename: string) => {
    if (restoringId || importingFull) return;
    const confirmMsg =
      importMode === 'replace'
        ? pick(
            `确认从 OSS 快照 "${filename}" 执行【完整覆盖恢复】吗？\n\n${createSafetyBackup ? '恢复前会自动在 OSS 创建当前状态的安全备份。' : '警告：当前未开启恢复前安全备份！'}`,
            `Restore from OSS snapshot "${filename}" in REPLACE mode?`,
            `OSS スナップショット "${filename}" から復元しますか？`
          )
        : pick(
            `确认从 OSS 快照 "${filename}" 执行【安全合并恢复】吗？`,
            `Merge-restore from OSS snapshot "${filename}"?`,
            `OSS スナップショット "${filename}" からマージ復元しますか？`
          );

    if (!window.confirm(confirmMsg)) return;

    setRestoringId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await authApi.restoreBackupById(id, {
        mode: importMode,
        createSafetyBackup,
      });
      setOverview({
        config: res.config,
        status: res.status,
        backups: res.backups,
      });
      setDraft(res.config);
      setLastRestoreResult(res);
      setNotice(formatRestoreNotice(res));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Snapshot restore failed');
    } finally {
      setRestoringId(null);
    }
  };

  if (loading && !overview) {
    return (
      <div
        className="flex items-center justify-center gap-2 py-12 text-[13px]"
        style={{ color: 'var(--muted-text-color)' }}
      >
        <CircleNotch size={16} className="animate-spin" />
        <span>{pick('正在加载备份策略与历史…', 'Loading backup status…', '読み込み中…')}</span>
      </div>
    );
  }

  const status = overview?.status;
  const backups = overview?.backups ?? [];
  const timeValue = draft
    ? `${String(draft.hour).padStart(2, '0')}:${String(draft.minute).padStart(2, '0')}`
    : '03:00';

  const weekdays = [
    { value: '0', label: pick('每周日', 'Sunday', '日曜日') },
    { value: '1', label: pick('每周一', 'Monday', '月曜日') },
    { value: '2', label: pick('每周二', 'Tuesday', '火曜日') },
    { value: '3', label: pick('每周三', 'Wednesday', '水曜日') },
    { value: '4', label: pick('每周四', 'Thursday', '木曜日') },
    { value: '5', label: pick('每周五', 'Friday', '金曜日') },
    { value: '6', label: pick('每周六', 'Saturday', '土曜日') },
  ];

  return (
    <div className="space-y-4">
      {error ? (
        <div
          className="flex items-center gap-2 rounded-lg border px-3 py-2 text-[12.5px]"
          style={{
            backgroundColor: 'rgba(239, 68, 68, 0.08)',
            borderColor: 'rgba(239, 68, 68, 0.35)',
            color: 'var(--danger-color, #dc2626)',
          }}
        >
          <WarningCircle size={15} weight="fill" className="shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {notice ? (
        <div
          className="flex items-center gap-2 rounded-lg border px-3 py-2 text-[12.5px]"
          style={{
            backgroundColor: 'rgba(16, 185, 129, 0.08)',
            borderColor: 'rgba(16, 185, 129, 0.35)',
            color: 'var(--success-color, #059669)',
          }}
        >
          <CheckCircle size={15} weight="fill" className="shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      {/* Live Status & Immediate Trigger Card */}
      <div
        className="rounded-xl border p-4 space-y-3"
        style={{
          backgroundColor: 'var(--side-bar-bg-color, var(--bg-color))',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <CloudCheck
                size={17}
                weight="duotone"
                style={{ color: 'var(--accent-color)' }}
              />
              <h3
                className="text-[13.5px] font-semibold"
                style={{ color: 'var(--heading-color)' }}
              >
                {pick(
                  '服务端数据定期备份至阿里云 OSS',
                  'Scheduled Server Backup to Aliyun OSS',
                  'サーバーデータの OSS 定期バックアップ'
                )}
              </h3>
            </div>
            <p
              className="text-[12px] leading-relaxed"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {pick(
                '将服务器上的用户账号、密码哈希、权限配置、MCP 令牌、会话状态及本地工作区 WAL 打包为带 SHA-256 校验的 ZIP 快照并自动上传至 OSS。',
                'Packages server-side user accounts, auth config, API/MCP tokens, session revocations, and local workspace WAL into SHA-256 verified ZIP archives uploaded to OSS.',
                'ユーザー情報・認証設定・MCP トークン・ワークスペース WAL を SHA-256 付き ZIP で OSS へ自動バックアップします。'
              )}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => void loadOverview()}
              disabled={loading}
            >
              <ArrowsClockwise size={14} className={loading ? 'animate-spin' : ''} />
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void handleTriggerNow()}
              disabled={runningNow || Boolean(status?.running)}
            >
              {runningNow || status?.running ? (
                <CircleNotch size={14} className="animate-spin" />
              ) : (
                <CloudArrowUp size={14} weight="duotone" />
              )}
              <span>
                {runningNow || status?.running
                  ? pick('备份中…', 'Backing up…', 'バックアップ中…')
                  : pick('立即备份到 OSS', 'Backup Now', '今すぐバックアップ')}
              </span>
            </Button>
          </div>
        </div>

        {/* Status Metrics */}
        {status ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
            <div
              className="rounded-lg border px-3 py-2"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--subtle-border-color)',
              }}
            >
              <div className="text-[11px]" style={{ color: 'var(--muted-text-color)' }}>
                {pick('OSS 存储目标', 'OSS Target', 'OSS 保存先')}
              </div>
              <div
                className="text-[12px] font-mono truncate mt-0.5"
                style={{ color: 'var(--heading-color)' }}
                title={`${status.bucket}/${status.backupPrefix}/`}
              >
                {status.storageMode === 'oss'
                  ? `${status.bucket}/${status.backupPrefix}`
                  : `local/${status.backupPrefix}`}
              </div>
            </div>

            <div
              className="rounded-lg border px-3 py-2"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--subtle-border-color)',
              }}
            >
              <div className="text-[11px]" style={{ color: 'var(--muted-text-color)' }}>
                {pick('下次自动备份', 'Next Scheduled Run', '次回自動実行')}
              </div>
              <div
                className="text-[12px] font-mono tabular-nums mt-0.5"
                style={{ color: 'var(--heading-color)' }}
              >
                {status.nextRunAt
                  ? formatTime(status.nextRunAt, locale)
                  : pick('已暂停', 'Paused', '停止中')}
              </div>
            </div>

            <div
              className="rounded-lg border px-3 py-2"
              style={{
                backgroundColor: 'var(--bg-color)',
                borderColor: 'var(--subtle-border-color)',
              }}
            >
              <div className="text-[11px]" style={{ color: 'var(--muted-text-color)' }}>
                {pick('最近一次备份', 'Last Backup', '前回バックアップ')}
              </div>
              <div
                className="text-[12px] font-mono tabular-nums mt-0.5"
                style={{ color: 'var(--heading-color)' }}
              >
                {status.lastRunAt
                  ? formatTime(status.lastRunAt, locale)
                  : pick('暂无记录', 'Never', '未実行')}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* Full-System Export & Verified Import / Restore Card */}
      <div
        className="rounded-xl border p-4 space-y-4"
        style={{
          backgroundColor: 'var(--side-bar-bg-color, var(--bg-color))',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <FileArchive
              size={17}
              weight="duotone"
              style={{ color: 'var(--accent-color)' }}
            />
            <h3
              className="text-[13.5px] font-semibold"
              style={{ color: 'var(--heading-color)' }}
            >
              {pick(
                '整站全量数据导出 / 导入恢复',
                'Full-System Export & Verified Import / Restore',
                'システム全体データのエクスポート・復元'
              )}
            </h3>
          </div>
          <p
            className="text-[12px] leading-relaxed"
            style={{ color: 'var(--muted-text-color)' }}
          >
            {pick(
              '一键导出所有用户账号、权限配置、MCP 令牌及全部 OSS 工作区文档/历史版本/附件/Git 仓库为带全文件 SHA-256 校验的 ZIP 压缩包；导入时自动校验完整性、同步写回本地与 OSS 并热重载服务状态。',
              'Export all users, auth config, tokens, and every OSS workspace (docs, revisions, assets, Git bundles) into a SHA-256 verified ZIP archive. Importing verifies every checksum, writes back to local disk + OSS, and hot-reloads live server state.',
              '全ユーザー・設定・トークンと OSS 上の全ワークスペースを SHA-256 検証付き ZIP で一括エクスポート／復元できます。'
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Export Panel */}
          <div
            className="rounded-lg border p-3.5 flex flex-col justify-between gap-3"
            style={{
              backgroundColor: 'var(--bg-color)',
              borderColor: 'var(--subtle-border-color)',
            }}
          >
            <div className="space-y-2.5">
              <div
                className="text-[12.5px] font-semibold"
                style={{ color: 'var(--heading-color)' }}
              >
                {pick('导出整站数据包', 'Export Full System Archive', '全データエクスポート')}
              </div>
              <div className="space-y-1.5 text-[12px]" style={{ color: 'var(--text-color)' }}>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exportIncludeRevisions}
                    onChange={(e) => setExportIncludeRevisions(e.target.checked)}
                    className="rounded accent-[var(--accent-color)]"
                  />
                  <span>{pick('包含文档历史版本快照 (revisions)', 'Include document revisions', '履歴スナップショットを含む')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exportIncludeGit}
                    onChange={(e) => setExportIncludeGit(e.target.checked)}
                    className="rounded accent-[var(--accent-color)]"
                  />
                  <span>{pick('包含用户独立 Git 仓库 (repo.bundle)', 'Include per-user Git bundles', 'Git バンドルを含む')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exportIncludeAssets}
                    onChange={(e) => setExportIncludeAssets(e.target.checked)}
                    className="rounded accent-[var(--accent-color)]"
                  />
                  <span>{pick('包含工作区附件资源 (assets)', 'Include workspace assets', '添付ファイルを含む')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exportSaveToOss}
                    onChange={(e) => setExportSaveToOss(e.target.checked)}
                    className="rounded accent-[var(--accent-color)]"
                  />
                  <span>{pick('导出同时在 OSS 留存一份快照', 'Also archive a copy to OSS', 'OSS にも同時保存')}</span>
                </label>
              </div>
            </div>

            <Button
              type="button"
              variant="primary"
              size="sm"
              className="w-full"
              onClick={() => void handleExportFullSystem()}
              disabled={exportingFull}
            >
              {exportingFull ? (
                <CircleNotch size={14} className="animate-spin" />
              ) : (
                <DownloadSimple size={14} weight="bold" />
              )}
              <span>
                {exportingFull
                  ? pick('正在打包整站数据…', 'Packaging full system…', 'エクスポート中…')
                  : pick('一键导出整站数据 (.zip)', 'Export Full System (.zip)', '全データをエクスポート (.zip)')}
              </span>
            </Button>
          </div>

          {/* Import / Restore Panel */}
          <div
            className="rounded-lg border p-3.5 flex flex-col justify-between gap-3"
            style={{
              backgroundColor: 'var(--bg-color)',
              borderColor: 'var(--subtle-border-color)',
            }}
          >
            <div className="space-y-2.5">
              <div
                className="text-[12.5px] font-semibold"
                style={{ color: 'var(--heading-color)' }}
              >
                {pick('导入 / 恢复整站数据', 'Import / Restore System Archive', '全データインポート・復元')}
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={`${idPrefix}-import-mode`}
                  className="block text-[11.5px] font-medium"
                  style={{ color: 'var(--muted-text-color)' }}
                >
                  {pick('恢复模式（也适用于下方 OSS 快照一键恢复）', 'Restore Mode (also applies to OSS snapshots below)', '復元モード')}
                </label>
                <Select
                  value={importMode}
                  onValueChange={(val) => setImportMode(val as SystemImportMode)}
                >
                  <SelectTrigger id={`${idPrefix}-import-mode`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="replace">
                      {pick('完整覆盖恢复 (replace) — 整站回滚/迁移', 'Full Replace — Rollback / Migration', '完全上書き (replace)')}
                    </SelectItem>
                    <SelectItem value="merge">
                      {pick('安全合并导入 (merge) — 保留现有数据并补充缺失项', 'Safe Merge — Keep existing & add missing', '安全マージ (merge)')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <label
                htmlFor={`${idPrefix}-safety-backup`}
                className="flex items-center justify-between gap-2 cursor-pointer text-[12px] pt-0.5"
                style={{ color: 'var(--text-color)' }}
              >
                <span>
                  {pick(
                    '恢复前自动创建 OSS 安全备份（强烈建议）',
                    'Auto-create OSS safety backup before restore',
                    '復元前に OSS 安全バックアップを自動作成'
                  )}
                </span>
                <Switch
                  id={`${idPrefix}-safety-backup`}
                  checked={createSafetyBackup}
                  onCheckedChange={setCreateSafetyBackup}
                />
              </label>
            </div>

            <div>
              <input
                ref={importFileRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={(e) => void handleImportFileSelected(e)}
              />
              <Button
                type="button"
                variant="default"
                size="sm"
                className="w-full"
                onClick={() => importFileRef.current?.click()}
                disabled={importingFull || Boolean(restoringId)}
              >
                {importingFull ? (
                  <CircleNotch size={14} className="animate-spin" />
                ) : (
                  <UploadSimple size={14} weight="bold" />
                )}
                <span>
                  {importingFull
                    ? pick('正在校验并恢复数据…', 'Verifying & restoring…', '復元中…')
                    : pick('选择备份包 (.zip) 导入恢复', 'Import & Restore Backup (.zip)', 'ZIP から復元')}
                </span>
              </Button>
            </div>
          </div>
        </div>

        {lastRestoreResult ? (
          <div
            className="rounded-lg border px-3 py-2 text-[11.5px] font-mono"
            style={{
              backgroundColor: 'var(--bg-color)',
              borderColor: 'var(--subtle-border-color)',
              color: 'var(--muted-text-color)',
            }}
          >
            {pick('最近一次恢复摘要', 'Last restore summary', '直近の復元結果')}: format=
            {lastRestoreResult.sourceFormat} · files={lastRestoreResult.restored.totalFiles} ·
            users={lastRestoreResult.restored.users} · docs={lastRestoreResult.restored.documents}
            {lastRestoreResult.safetyBackupId
              ? ` · safety=${lastRestoreResult.safetyBackupId}`
              : ''}
          </div>
        ) : null}
      </div>

      {/* Schedule Configuration Form */}
      {draft ? (
        <div
          className="rounded-xl border p-4 space-y-4"
          style={{
            backgroundColor: 'var(--side-bar-bg-color, var(--bg-color))',
            borderColor: 'var(--border-color)',
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={`${idPrefix}-enabled`}
              className="flex items-center gap-2 cursor-pointer"
            >
              <Clock size={16} weight="duotone" style={{ color: 'var(--accent-color)' }} />
              <div>
                <div
                  className="text-[13px] font-semibold"
                  style={{ color: 'var(--heading-color)' }}
                >
                  {pick('启用自动定期备份', 'Enable Automatic Scheduled Backups', '自動定期バックアップを有効化')}
                </div>
                <div className="text-[11.5px]" style={{ color: 'var(--muted-text-color)' }}>
                  {pick(
                    '默认每天凌晨 03:00 (UTC+8) 自动执行并清理超出保留份数的旧快照',
                    'Runs automatically on schedule and prunes snapshots older than retention count',
                    'スケジュールに従い自動実行し、保存世代数を超えた古いスナップショットを自動削除します'
                  )}
                </div>
              </div>
            </label>
            <Switch
              id={`${idPrefix}-enabled`}
              checked={draft.enabled}
              onCheckedChange={(checked) => setDraft({ ...draft, enabled: checked })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Frequency */}
            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-schedule`}
                className="block text-[11.5px] font-semibold"
                style={{ color: 'var(--heading-color)' }}
              >
                {pick('备份频率', 'Frequency', '頻度')}
              </label>
              <Select
                value={draft.schedule}
                onValueChange={(val) =>
                  setDraft({ ...draft, schedule: val as BackupScheduleType })
                }
              >
                <SelectTrigger id={`${idPrefix}-schedule`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">
                    {pick('每天一次（推荐）', 'Daily (Recommended)', '毎日 1 回（推奨）')}
                  </SelectItem>
                  <SelectItem value="every_6h">
                    {pick('每 6 小时', 'Every 6 Hours', '6 時間ごと')}
                  </SelectItem>
                  <SelectItem value="every_12h">
                    {pick('每 12 小时', 'Every 12 Hours', '12 時間ごと')}
                  </SelectItem>
                  <SelectItem value="weekly">
                    {pick('每周一次', 'Weekly', '毎週 1 回')}
                  </SelectItem>
                  <SelectItem value="custom_hours">
                    {pick('自定义间隔（小时）', 'Custom Interval (Hours)', 'カスタム間隔（時間）')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Time of Day OR Custom Interval */}
            {draft.schedule === 'daily' || draft.schedule === 'weekly' ? (
              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-time`}
                  className="block text-[11.5px] font-semibold"
                  style={{ color: 'var(--heading-color)' }}
                >
                  {pick('执行时间 (UTC+8)', 'Run Time (UTC+8)', '実行時刻 (UTC+8)')}
                </label>
                <Input
                  id={`${idPrefix}-time`}
                  type="time"
                  value={timeValue}
                  onChange={(e) => {
                    const [hh, mm] = e.target.value.split(':').map((v) => Number.parseInt(v, 10));
                    if (Number.isFinite(hh) && Number.isFinite(mm)) {
                      setDraft({ ...draft, hour: hh, minute: mm });
                    }
                  }}
                />
              </div>
            ) : draft.schedule === 'custom_hours' ? (
              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-interval`}
                  className="block text-[11.5px] font-semibold"
                  style={{ color: 'var(--heading-color)' }}
                >
                  {pick('间隔小时数 (1-168)', 'Interval Hours (1-168)', '間隔（時間）')}
                </label>
                <Input
                  id={`${idPrefix}-interval`}
                  type="number"
                  min={1}
                  max={168}
                  value={draft.intervalHours}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      intervalHours: Math.max(
                        1,
                        Math.min(168, Number.parseInt(e.target.value, 10) || 24)
                      ),
                    })
                  }
                />
              </div>
            ) : null}

            {/* Weekday selector when Weekly */}
            {draft.schedule === 'weekly' ? (
              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-dow`}
                  className="block text-[11.5px] font-semibold"
                  style={{ color: 'var(--heading-color)' }}
                >
                  {pick('执行星期', 'Day of Week', '曜日')}
                </label>
                <Select
                  value={String(draft.dayOfWeek)}
                  onValueChange={(val) =>
                    setDraft({ ...draft, dayOfWeek: Number.parseInt(val, 10) || 0 })
                  }
                >
                  <SelectTrigger id={`${idPrefix}-dow`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {weekdays.map((d) => (
                      <SelectItem key={d.value} value={d.value}>
                        {d.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            {/* Retention count */}
            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-retention`}
                className="block text-[11.5px] font-semibold"
                style={{ color: 'var(--heading-color)' }}
              >
                {pick('保留最近份数', 'Retention Snapshots', '保持世代数')}
              </label>
              <Input
                id={`${idPrefix}-retention`}
                type="number"
                min={1}
                max={365}
                value={draft.retentionCount}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    retentionCount: Math.max(
                      1,
                      Math.min(365, Number.parseInt(e.target.value, 10) || 30)
                    ),
                  })
                }
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label
              htmlFor={`${idPrefix}-include-ws`}
              className="flex items-center gap-2.5 cursor-pointer text-[12px]"
              style={{ color: 'var(--text-color)' }}
            >
              <Switch
                id={`${idPrefix}-include-ws`}
                checked={draft.includeWorkspaces}
                onCheckedChange={(checked) =>
                  setDraft({ ...draft, includeWorkspaces: checked })
                }
              />
              <span>
                {pick(
                  '同时备份服务端本地工作区索引与文档缓存（推荐开启）',
                  'Also include server workspace indexes & local WAL docs (recommended)',
                  'サーバーのワークスペース索引・ローカルキャッシュも同時に含める'
                )}
              </span>
            </label>

            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void handleSaveConfig()}
              disabled={saving}
            >
              {saving ? <CircleNotch size={14} className="animate-spin" /> : null}
              <span>{pick('保存备份策略', 'Save Schedule', '設定を保存')}</span>
            </Button>
          </div>
        </div>
      ) : null}

      {/* OSS Backup History List */}
      <div
        className="rounded-xl border overflow-hidden"
        style={{
          backgroundColor: 'var(--side-bar-bg-color, var(--bg-color))',
          borderColor: 'var(--border-color)',
        }}
      >
        <div
          className="px-4 py-2.5 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          <div className="flex items-center gap-2">
            <Database size={15} weight="duotone" style={{ color: 'var(--accent-color)' }} />
            <span
              className="text-[12.5px] font-semibold"
              style={{ color: 'var(--heading-color)' }}
            >
              {pick(
                `OSS 备份历史记录（共 ${backups.length} 份）`,
                `OSS Backup History (${backups.length})`,
                `OSS バックアップ履歴（${backups.length} 件）`
              )}
            </span>
          </div>
        </div>

        {backups.length === 0 ? (
          <div
            className="px-4 py-8 text-center text-[12.5px]"
            style={{ color: 'var(--muted-text-color)' }}
          >
            {pick(
              '尚无备份快照，可点击右上角「立即备份到 OSS」生成首份全量备份。',
              'No backups yet. Click "Backup Now" above to create your first OSS snapshot.',
              'バックアップはまだありません。「今すぐバックアップ」をクリックして作成できます。'
            )}
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--subtle-border-color)' }}>
            {backups.map((item) => (
              <div
                key={item.id}
                className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                style={{ borderColor: 'var(--subtle-border-color)' }}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className="font-mono font-medium"
                      style={{ color: 'var(--heading-color)' }}
                    >
                      {formatTime(item.createdAt, locale)}
                    </span>
                    <span
                      className="px-1.5 py-0.5 rounded text-[10.5px] font-medium"
                      style={{
                        backgroundColor:
                          item.trigger === 'scheduled'
                            ? 'rgba(59, 130, 246, 0.12)'
                            : 'var(--active-item-bg)',
                        color:
                          item.trigger === 'scheduled'
                            ? 'var(--accent-color)'
                            : 'var(--text-color)',
                      }}
                    >
                      {item.trigger === 'scheduled'
                        ? pick('定时', 'Scheduled', '定期')
                        : pick('手动', 'Manual', '手動')}
                    </span>
                    {item.status === 'completed' ? (
                      <span
                        className="text-[11px] font-mono tabular-nums"
                        style={{ color: 'var(--muted-text-color)' }}
                      >
                        {formatBytes(item.sizeBytes)} · {item.userCount}{' '}
                        {pick('用户', 'users', 'ユーザー')} · {item.fileCount}{' '}
                        {pick('文件', 'files', 'ファイル')}
                      </span>
                    ) : (
                      <span
                        className="text-[11px]"
                        style={{ color: 'var(--danger-color, #dc2626)' }}
                      >
                        {pick('失败', 'Failed', '失敗')}: {item.error || 'Unknown'}
                      </span>
                    )}
                  </div>
                  <div
                    className="text-[11px] font-mono truncate opacity-75"
                    style={{ color: 'var(--muted-text-color)' }}
                  >
                    {item.ossKey}
                    {item.sha256 ? ` · sha256:${item.sha256.slice(0, 10)}` : ''}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {item.status === 'completed' ? (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(restoringId) || importingFull}
                        onClick={() => void handleRestoreSnapshot(item.id, item.filename)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11.5px] transition-colors cursor-pointer hover:bg-[var(--hover-bg)] disabled:opacity-50"
                        style={{
                          borderColor: 'var(--border-color)',
                          color: 'var(--accent-color)',
                        }}
                        title={pick(
                          '从此 OSS 备份快照恢复系统数据',
                          'Restore system from this OSS backup snapshot',
                          'このスナップショットから復元'
                        )}
                      >
                        {restoringId === item.id ? (
                          <CircleNotch size={13} className="animate-spin" />
                        ) : (
                          <ArrowCounterClockwise size={13} />
                        )}
                        <span>{pick('恢复', 'Restore', '復元')}</span>
                      </button>
                      <a
                        href={authApi.getBackupDownloadUrl(item.id)}
                        download={item.filename}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11.5px] transition-colors hover:bg-[var(--hover-bg)]"
                        style={{
                          borderColor: 'var(--border-color)',
                          color: 'var(--heading-color)',
                        }}
                      >
                        <DownloadSimple size={13} />
                        <span>{pick('下载', 'Download', 'DL')}</span>
                      </a>
                    </>
                  ) : null}
                  <button
                    type="button"
                    disabled={deletingId === item.id}
                    onClick={() => void handleDeleteBackup(item.id)}
                    className="p-1.5 rounded-md transition-colors cursor-pointer hover:bg-[var(--hover-bg)] disabled:opacity-50"
                    style={{ color: 'var(--danger-color, #dc2626)' }}
                    title={pick('删除此备份快照', 'Delete backup snapshot', '削除')}
                  >
                    {deletingId === item.id ? (
                      <CircleNotch size={13} className="animate-spin" />
                    ) : (
                      <Trash size={13} />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
