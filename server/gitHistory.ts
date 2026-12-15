import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { zipSync } from 'fflate';
import type { OssClient } from './ossClient.ts';
import { validateDocId, validateWorkspaceId } from './storage.ts';
import type { CloudDocument } from './types.ts';

export interface GitCommitInfo {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  timestamp: number;
  docId?: string;
}

export interface ThreeWayMergeResult {
  clean: boolean;
  merged: string;
}

const SAFE_SHA_RE = /^[0-9a-f]{7,40}$/i;

export class GitWorkspaceHistory {
  private readonly oss: OssClient;
  private readonly gitRootDir: string;
  private readonly ossPrefix: string;
  private readonly initializedRepos = new Set<string>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly bundleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly lastBundledSha = new Map<string, string>();
  private readonly commitsSinceGc = new Map<string, number>();

  constructor(options: { oss: OssClient; dataDir: string; ossPrefix?: string }) {
    this.oss = options.oss;
    this.gitRootDir = path.join(path.resolve(options.dataDir), 'git');
    this.ossPrefix =
      (options.ossPrefix ?? options.oss.prefix ?? 'md-online')
        .trim()
        .replace(/^\/+|\/+$/g, '') || 'md-online';
  }

  private repoDir(ws: string): string {
    return path.join(this.gitRootDir, validateWorkspaceId(ws));
  }

  private docRelPath(docId: string): string {
    return `docs/${validateDocId(docId)}.md`;
  }

  private bundleOssKey(ws: string): string {
    return `${this.ossPrefix}/workspaces/${validateWorkspaceId(ws)}/git/repo.bundle`;
  }

  private async withRepoLock<T>(ws: string, fn: () => Promise<T>): Promise<T> {
    const key = validateWorkspaceId(ws);
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.catch(() => {}).then(() => current);
    this.locks.set(key, chained);

    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === chained) {
        this.locks.delete(key);
      }
    }
  }

  private async runGit(
    args: string[],
    cwd?: string,
    envExtra?: Record<string, string>
  ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    const proc = Bun.spawn(['git', ...args], {
      cwd,
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_AUTHOR_NAME: 'TypoMark',
        GIT_AUTHOR_EMAIL: 'sync@typomark.local',
        GIT_COMMITTER_NAME: 'TypoMark',
        GIT_COMMITTER_EMAIL: 'sync@typomark.local',
        ...envExtra,
      },
    });

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    return { exitCode, stdout, stderr };
  }

  private async ensureRepoUnlocked(ws: string): Promise<string> {
    const dir = this.repoDir(ws);
    if (this.initializedRepos.has(ws)) {
      return dir;
    }

    await fs.mkdir(dir, { recursive: true });
    const gitDir = path.join(dir, '.git');
    let hasGitDir = false;
    try {
      const stat = await fs.stat(gitDir);
      hasGitDir = stat.isDirectory();
    } catch {
      hasGitDir = false;
    }

    if (!hasGitDir) {
      // Try restoring full Git history from OSS repo.bundle first (disaster recovery!)
      const bundleObj = await this.oss.getObject(this.bundleOssKey(ws)).catch(() => null);
      if (bundleObj && bundleObj.body.byteLength > 0) {
        const tmpBundle = path.join(os.tmpdir(), `typomark-${ws}-${crypto.randomUUID()}.bundle`);
        try {
          await fs.writeFile(tmpBundle, bundleObj.body);
          const cloned = await this.runGit(['clone', tmpBundle, dir]);
          if (cloned.exitCode === 0) {
            hasGitDir = true;
          }
        } catch {
          // Fall back to fresh git init below
        } finally {
          await fs.unlink(tmpBundle).catch(() => {});
        }
      }
    }

    if (!hasGitDir) {
      await fs.mkdir(dir, { recursive: true });
      const initRes = await this.runGit(['init', '-b', 'main'], dir);
      if (initRes.exitCode !== 0) {
        // Older git fallback
        await this.runGit(['init'], dir);
      }
      await this.runGit(['config', 'user.name', 'TypoMark'], dir);
      await this.runGit(['config', 'user.email', 'sync@typomark.local'], dir);
      await this.runGit(['config', 'core.quotepath', 'false'], dir);
    }

    await fs.mkdir(path.join(dir, 'docs'), { recursive: true });
    this.initializedRepos.add(ws);
    return dir;
  }

  private scheduleOssBundleSync(ws: string): void {
    const existing = this.bundleTimers.get(ws);
    if (existing) clearTimeout(existing);
    // Debounce OSS bundle upload to 15s so rapid edits coalesce into a single compact upload
    const timer = setTimeout(() => {
      this.bundleTimers.delete(ws);
      void this.syncBundleToOss(ws).catch((err) => {
        console.warn(`[git] Failed to sync repo.bundle to OSS for "${ws}":`, err);
      });
    }, 15_000);
    (timer as unknown as { unref?: () => void })?.unref?.();
    this.bundleTimers.set(ws, timer);
  }

  async syncBundleToOss(rawWs: string): Promise<void> {
    const ws = validateWorkspaceId(rawWs);
    await this.withRepoLock(ws, async () => {
      const dir = await this.ensureRepoUnlocked(ws);
      const headCheck = await this.runGit(['rev-parse', '--verify', 'HEAD'], dir);
      if (headCheck.exitCode !== 0) return; // Empty repo, nothing to bundle yet
      const headSha = headCheck.stdout.trim();
      if (!headSha || this.lastBundledSha.get(ws) === headSha) {
        return; // HEAD unchanged since last OSS upload — skip zero-diff upload!
      }

      const tmpBundle = path.join(os.tmpdir(), `typomark-bundle-${ws}-${crypto.randomUUID()}.bundle`);
      try {
        const res = await this.runGit(['bundle', 'create', tmpBundle, '--all'], dir);
        if (res.exitCode !== 0) return;
        const bytes = new Uint8Array(await fs.readFile(tmpBundle));
        await this.oss.putObject(
          this.bundleOssKey(ws),
          bytes,
          'application/octet-stream'
        );
        this.lastBundledSha.set(ws, headSha);
      } finally {
        await fs.unlink(tmpBundle).catch(() => {});
      }
    });
  }

  /**
   * Commit a document snapshot into the workspace's native Git repository.
   */
  async commitDocument(
    rawWs: string,
    doc: CloudDocument,
    options: {
      message?: string;
      author?: string;
      action?: 'create' | 'save' | 'merge' | 'restore' | 'delete';
      syncBundleNow?: boolean;
    } = {}
  ): Promise<GitCommitInfo | null> {
    const ws = validateWorkspaceId(rawWs);
    return this.withRepoLock(ws, async () => {
      const dir = await this.ensureRepoUnlocked(ws);
      const relPath = this.docRelPath(doc.id);
      const fullPath = path.join(dir, relPath);

      if (options.action === 'delete') {
        await fs.unlink(fullPath).catch(() => {});
      } else {
        await fs.mkdir(path.dirname(fullPath), { recursive: true });
        await fs.writeFile(fullPath, doc.content, 'utf8');
      }

      // Keep lightweight metadata sidecar inside Git so title/folder/tags history is also tracked
      const metaPath = path.join(dir, 'docs', `${validateDocId(doc.id)}.meta.json`);
      if (options.action === 'delete') {
        await fs.unlink(metaPath).catch(() => {});
      } else {
        await fs.writeFile(
          metaPath,
          JSON.stringify(
            {
              id: doc.id,
              title: doc.title,
              folder: doc.folder,
              tags: doc.tags ?? [],
              version: doc.version,
            },
            null,
            2
          ),
          'utf8'
        );
      }

      await this.runGit(['add', '-A', '--', 'docs'], dir);

      const status = await this.runGit(['status', '--porcelain'], dir);
      if (!status.stdout.trim()) {
        return null; // No diff to commit
      }

      const cleanTitle = doc.title.replace(/[\r\n]+/g, ' ').trim() || doc.id;
      const defaultMsg =
        options.action === 'create'
          ? `Create ${cleanTitle}`
          : options.action === 'delete'
            ? `Delete ${cleanTitle}`
            : options.action === 'merge'
              ? `Merge offline edits: ${cleanTitle}`
              : options.action === 'restore'
                ? `Restore ${cleanTitle}`
                : `Update ${cleanTitle} (v${doc.version})`;

      const commitMsg = (options.message ?? defaultMsg).slice(0, 200);
      const authorName = (options.author ?? 'TypoMark').replace(/[<>]/g, '').trim() || 'TypoMark';

      const commitRes = await this.runGit(
        ['commit', '-m', commitMsg, '--no-gpg-sign'],
        dir,
        {
          GIT_AUTHOR_NAME: authorName,
          GIT_COMMITTER_NAME: authorName,
        }
      );

      if (commitRes.exitCode !== 0) {
        return null;
      }

      const shaRes = await this.runGit(['rev-parse', 'HEAD'], dir);
      const sha = shaRes.stdout.trim();
      if (!sha) return null;

      // Periodically delta-pack loose objects to keep disk & OSS bundle compact
      const count = (this.commitsSinceGc.get(ws) ?? 0) + 1;
      if (count >= 25) {
        this.commitsSinceGc.set(ws, 0);
        await this.runGit(['gc', '--auto', '--quiet'], dir).catch(() => {});
      } else {
        this.commitsSinceGc.set(ws, count);
      }

      if (options.syncBundleNow) {
        // Schedule immediate async upload outside the commit hot path
        void this.syncBundleToOss(ws).catch(() => {});
      } else {
        this.scheduleOssBundleSync(ws);
      }

      return {
        sha,
        shortSha: sha.slice(0, 7),
        message: commitMsg,
        author: authorName,
        timestamp: Date.now(),
        docId: doc.id,
      };
    });
  }

  /**
   * Native `git merge-file` 3-way merge for seamless offline-edit reconciliation!
   * - If `ours` (server latest) and `theirs` (offline client edit) modified different
   *   sections relative to `base` (common ancestor), Git merges them cleanly (`clean: true`).
   * - If both modified the exact same line differently, returns `clean: false` without data loss.
   */
  async threeWayMerge(
    baseContent: string,
    oursContent: string,
    theirsContent: string
  ): Promise<ThreeWayMergeResult> {
    if (oursContent === theirsContent) {
      return { clean: true, merged: oursContent };
    }
    if (baseContent === oursContent) {
      return { clean: true, merged: theirsContent };
    }
    if (baseContent === theirsContent) {
      return { clean: true, merged: oursContent };
    }

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-merge-'));
    const baseFile = path.join(tmpDir, 'base.md');
    const oursFile = path.join(tmpDir, 'ours.md');
    const theirsFile = path.join(tmpDir, 'theirs.md');

    try {
      await Promise.all([
        fs.writeFile(baseFile, baseContent, 'utf8'),
        fs.writeFile(oursFile, oursContent, 'utf8'),
        fs.writeFile(theirsFile, theirsContent, 'utf8'),
      ]);

      const res = await this.runGit([
        'merge-file',
        '-p',
        '-L',
        'Server',
        '-L',
        'Base',
        '-L',
        'Offline',
        oursFile,
        baseFile,
        theirsFile,
      ]);

      return {
        clean: res.exitCode === 0,
        merged: res.stdout,
      };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * List real Git commit history for the workspace or a specific document.
   */
  async getLog(
    rawWs: string,
    options: { docId?: string; limit?: number } = {}
  ): Promise<GitCommitInfo[]> {
    const ws = validateWorkspaceId(rawWs);
    const limit = Math.min(100, Math.max(1, options.limit ?? 50));

    return this.withRepoLock(ws, async () => {
      const dir = await this.ensureRepoUnlocked(ws);
      const headCheck = await this.runGit(['rev-parse', '--verify', 'HEAD'], dir);
      if (headCheck.exitCode !== 0) return [];

      const args = [
        'log',
        `-n`,
        String(limit),
        '--format=%H%x1f%h%x1f%an%x1f%ct%x1f%s',
      ];
      if (options.docId) {
        args.push('--', this.docRelPath(options.docId));
      }

      const res = await this.runGit(args, dir);
      if (res.exitCode !== 0 || !res.stdout.trim()) return [];

      const commits: GitCommitInfo[] = [];
      for (const line of res.stdout.trim().split('\n')) {
        const [sha, shortSha, author, tsSec, message] = line.split('\x1f');
        if (!sha) continue;
        commits.push({
          sha,
          shortSha: shortSha || sha.slice(0, 7),
          author: author || 'TypoMark',
          timestamp: Number.parseInt(tsSec || '0', 10) * 1000,
          message: message || '',
          docId: options.docId,
        });
      }
      return commits;
    });
  }

  /**
   * Read exact Markdown file content at a specific Git commit SHA (`git show <sha>:docs/<id>.md`).
   */
  async getDocAtCommit(
    rawWs: string,
    rawDocId: string,
    rawSha: string
  ): Promise<string | null> {
    const ws = validateWorkspaceId(rawWs);
    const docId = validateDocId(rawDocId);
    const sha = rawSha.trim();
    if (!SAFE_SHA_RE.test(sha)) return null;

    return this.withRepoLock(ws, async () => {
      const dir = await this.ensureRepoUnlocked(ws);
      const res = await this.runGit(['show', `${sha}:${this.docRelPath(docId)}`], dir);
      if (res.exitCode !== 0) return null;
      return res.stdout;
    });
  }

  /**
   * Return native unified `git diff` for a commit (against its parent, or full creation diff for root commit).
   */
  async getCommitDiff(
    rawWs: string,
    rawSha: string,
    rawDocId?: string
  ): Promise<string | null> {
    const ws = validateWorkspaceId(rawWs);
    const sha = rawSha.trim();
    if (!SAFE_SHA_RE.test(sha)) return null;

    return this.withRepoLock(ws, async () => {
      const dir = await this.ensureRepoUnlocked(ws);
      const args = ['show', '--format=', '--unified=3', sha];
      if (rawDocId) {
        args.push('--', this.docRelPath(rawDocId));
      }
      const res = await this.runGit(args, dir);
      if (res.exitCode !== 0) return null;
      return res.stdout;
    });
  }

  /**
   * Packages the user's isolated per-workspace Git repository (including full `.git/`
   * history + clean human-readable `<Folder>/<Title>.md` working tree + optional `assets/`)
   * into a ready-to-use `.zip` archive.
   * After unzipping locally: `git status` is clean, `git log` contains all commits,
   * and the user can immediately push to GitHub/GitLab or open in Obsidian/Typora.
   */
  async exportWorkspaceGitZip(
    rawWs: string,
    workspaceFiles: Array<{
      relPath: string;
      content: string;
      doc: CloudDocument;
    }>,
    assets: Array<{ filename: string; bytes: Uint8Array }> = []
  ): Promise<Uint8Array> {
    const ws = validateWorkspaceId(rawWs);

    // 1. Ensure all current active docs are committed in the user's isolated Git repo first
    for (const item of workspaceFiles) {
      await this.commitDocument(ws, item.doc, {
        action: 'save',
        message: `Sync ${item.doc.title}`,
      });
    }

    const tmpStage = await fs.mkdtemp(path.join(os.tmpdir(), `typomark-git-export-${ws}-`));
    try {
      await this.withRepoLock(ws, async () => {
        const repoDir = await this.ensureRepoUnlocked(ws);
        const headCheck = await this.runGit(['rev-parse', '--verify', 'HEAD'], repoDir);
        if (headCheck.exitCode === 0) {
          const cloneRes = await this.runGit(['clone', '--no-hardlinks', repoDir, tmpStage]);
          if (cloneRes.exitCode !== 0) {
            throw new Error(`git clone failed: ${cloneRes.stderr}`);
          }
          await this.runGit(['remote', 'remove', 'origin'], tmpStage).catch(() => {});
        } else {
          const initRes = await this.runGit(['init', '-b', 'main'], tmpStage);
          if (initRes.exitCode !== 0) {
            await this.runGit(['init'], tmpStage);
          }
        }
      });

      await this.runGit(['config', 'user.name', 'TypoMark'], tmpStage);
      await this.runGit(['config', 'user.email', 'sync@typomark.local'], tmpStage);
      await this.runGit(['config', 'core.quotepath', 'false'], tmpStage);

      // 2. Materialize clean human-readable folder/filename tree + assets in staging repo
      //    (remove internal `docs/` working-tree clutter while preserving ALL historical commits in `.git`)
      await fs.rm(path.join(tmpStage, 'docs'), { recursive: true, force: true }).catch(() => {});

      for (const item of workspaceFiles) {
        const normalizedRel = item.relPath.replace(/^\/+/, '');
        if (!normalizedRel || normalizedRel.includes('..')) continue;
        const abs = path.join(tmpStage, normalizedRel);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, item.content, 'utf8');
      }

      if (assets.length > 0) {
        const assetsDir = path.join(tmpStage, 'assets');
        await fs.mkdir(assetsDir, { recursive: true });
        for (const asset of assets) {
          const safeName = path.basename(asset.filename);
          if (!safeName || safeName === '.' || safeName === '..') continue;
          await fs.writeFile(path.join(assetsDir, safeName), asset.bytes);
        }
      }

      await fs.writeFile(
        path.join(tmpStage, '.gitignore'),
        '.DS_Store\nThumbs.db\n',
        'utf8'
      );

      await this.runGit(['add', '-A'], tmpStage);
      const statusRes = await this.runGit(['status', '--porcelain'], tmpStage);
      if (statusRes.stdout.trim()) {
        await this.runGit(
          ['commit', '-m', 'TypoMark workspace snapshot (organized by folder)', '--no-gpg-sign'],
          tmpStage
        );
      }

      // Pack loose git objects tightly while keeping `.git/refs/heads/<branch>` as a real file
      // so every OS unzip tool creates `.git/refs/` & `.git/objects/` cleanly!
      await this.runGit(
        ['-c', 'gc.packRefs=false', 'gc', '--prune=now', '--quiet'],
        tmpStage
      ).catch(() => {});

      // 3. Recursively pack the entire staging repo (including `.git/`) into a ZIP archive
      const zipEntries: Record<string, Uint8Array> = {};
      const walk = async (currentDir: string, prefix: string): Promise<void> => {
        const entries = await fs.readdir(currentDir, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(currentDir, entry.name);
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            await walk(full, rel);
          } else if (entry.isFile()) {
            const buf = await fs.readFile(full);
            zipEntries[rel] = new Uint8Array(buf);
          }
        }
      };
      await walk(tmpStage, '');

      return zipSync(zipEntries, { level: 6 });
    } finally {
      await fs.rm(tmpStage, { recursive: true, force: true }).catch(() => {});
    }
  }

  async shutdown(): Promise<void> {
    const pendingWorkspaces = Array.from(this.bundleTimers.keys());
    for (const timer of this.bundleTimers.values()) {
      clearTimeout(timer);
    }
    this.bundleTimers.clear();
    await Promise.all(
      pendingWorkspaces.map((ws) => this.syncBundleToOss(ws).catch(() => {}))
    );
  }

  /** Clears local Git repo caches after a full system restore so repos re-clone cleanly from restored bundles. */
  async resetAfterRestore(workspaceIds?: string[]): Promise<void> {
    for (const timer of this.bundleTimers.values()) {
      clearTimeout(timer);
    }
    this.bundleTimers.clear();
    this.initializedRepos.clear();
    this.lastBundledSha.clear();
    this.commitsSinceGc.clear();

    if (workspaceIds && workspaceIds.length > 0) {
      await Promise.all(
        workspaceIds.map((ws) =>
          fs.rm(this.repoDir(ws), { recursive: true, force: true }).catch(() => {})
        )
      );
    } else {
      await fs.rm(this.gitRootDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
