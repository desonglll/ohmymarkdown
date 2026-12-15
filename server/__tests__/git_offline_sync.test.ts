import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { GitWorkspaceHistory } from '../gitHistory.ts';
import { createTypoMarkServer, type TypoMarkServerInstance } from '../index.ts';
import { OssClient } from '../ossClient.ts';

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = raw.match(/typomark_session=[^;]+/);
  return match ? match[0] : '';
}

async function waitForGitLogCount(
  baseUrl: string,
  cookie: string,
  docId: string,
  minCount: number,
  timeoutMs = 3000
): Promise<Array<{ sha: string; shortSha: string; message: string; author: string; timestamp: number }>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/api/v1/git/log?docId=${encodeURIComponent(docId)}`, {
      headers: { Cookie: cookie },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        commits: Array<{ sha: string; shortSha: string; message: string; author: string; timestamp: number }>;
      };
      if (data.commits.length >= minCount) {
        return data.commits;
      }
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  const finalRes = await fetch(`${baseUrl}/api/v1/git/log?docId=${encodeURIComponent(docId)}`, {
    headers: { Cookie: cookie },
  });
  const finalData = (await finalRes.json()) as {
    commits: Array<{ sha: string; shortSha: string; message: string; author: string; timestamp: number }>;
  };
  return finalData.commits;
}

describe('Native Git Version Control, 3-Way Offline Auto-Merge & OSS Bundle Recovery', () => {
  let tmpDir: string;
  let oss: OssClient;
  let instance: TypoMarkServerInstance;
  let cookie: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-git-test-'));
    oss = new OssClient({
      localFallbackDir: path.join(tmpDir, 'oss'),
      prefix: 'md-online-git-test',
    });
    instance = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      oss,
      dataDir: tmpDir,
      disableRateLimit: true,
      retryIntervalMs: 0,
      heartbeatIntervalMs: 0,
    });

    const reg = await fetch(`${instance.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'gituser',
        password: 'password123',
        displayName: 'Git User',
      }),
    });
    expect(reg.status).toBe(201);
    cookie = extractCookie(reg);
  });

  afterAll(async () => {
    await instance.stop();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  test('creates real Git commits, returns unified git diff, and restores historical commits', async () => {
    // 1. Create document
    const createRes = await fetch(`${instance.url}/api/v1/docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        id: 'git-doc-1',
        title: 'Architecture.md',
        folder: 'Notes',
        content: '# Architecture\n\nInitial draft.\n',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { doc: { id: string; version: number } };
    expect(created.doc.version).toBe(1);

    // Wait for initial commit
    const commitsAfterCreate = await waitForGitLogCount(instance.url, cookie, 'git-doc-1', 1);
    expect(commitsAfterCreate.length).toBeGreaterThanOrEqual(1);
    const firstSha = commitsAfterCreate[commitsAfterCreate.length - 1].sha;

    // 2. Update document
    const updateRes = await fetch(`${instance.url}/api/v1/docs/git-doc-1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        content: '# Architecture\n\nInitial draft.\n\n## Offline Sync\nAdded Git support.\n',
        baseVersion: 1,
        baseContent: '# Architecture\n\nInitial draft.\n',
      }),
    });
    expect(updateRes.status).toBe(200);

    const commitsAfterUpdate = await waitForGitLogCount(instance.url, cookie, 'git-doc-1', 2);
    expect(commitsAfterUpdate.length).toBeGreaterThanOrEqual(2);
    const secondSha = commitsAfterUpdate[0].sha;

    // 3. Fetch commit diff and snapshot
    const commitDetailRes = await fetch(
      `${instance.url}/api/v1/git/commit/${secondSha}?docId=git-doc-1`,
      { headers: { Cookie: cookie } }
    );
    expect(commitDetailRes.status).toBe(200);
    const detail = (await commitDetailRes.json()) as { sha: string; content: string; diff: string };
    expect(detail.content).toContain('Added Git support.');
    expect(detail.diff).toContain('+Added Git support.');

    // 4. Restore back to first Git commit
    const restoreRes = await fetch(`${instance.url}/api/v1/git/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ docId: 'git-doc-1', sha: firstSha }),
    });
    expect(restoreRes.status).toBe(200);
    const restored = (await restoreRes.json()) as { doc: { content: string; version: number } };
    expect(restored.doc.content).toBe('# Architecture\n\nInitial draft.\n');

    const commitsAfterRestore = await waitForGitLogCount(instance.url, cookie, 'git-doc-1', 3);
    expect(commitsAfterRestore[0].message).toContain('Restore');
  });

  test('3-way auto-merges non-overlapping offline edits via native git merge-file', async () => {
    const baseContent = [
      '# Roadmap',
      '',
      '## Section A',
      'Original paragraph A.',
      '',
      '## Section B',
      'Original paragraph B.',
      '',
    ].join('\n');

    const createRes = await fetch(`${instance.url}/api/v1/docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        id: 'git-merge-doc',
        title: 'Roadmap.md',
        folder: 'Notes',
        content: baseContent,
      }),
    });
    expect(createRes.status).toBe(201);

    // Device A (online) modifies Section A -> server advances to version 2
    const deviceAContent = baseContent.replace(
      'Original paragraph A.',
      'Updated paragraph A on Desktop.'
    );
    const updateA = await fetch(`${instance.url}/api/v1/docs/git-merge-doc`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        content: deviceAContent,
        baseVersion: 1,
        baseContent,
        clientId: 'device-a',
      }),
    });
    expect(updateA.status).toBe(200);
    const resA = (await updateA.json()) as { doc: { version: number }; autoMerged: boolean };
    expect(resA.doc.version).toBe(2);
    expect(resA.autoMerged).toBe(false);

    // Device B (was offline since v1) modifies Section B and reconnects with stale baseVersion=1 + baseContent
    const deviceBContent = baseContent.replace(
      'Original paragraph B.',
      'Updated paragraph B offline on Mobile.'
    );
    const updateB = await fetch(`${instance.url}/api/v1/docs/git-merge-doc`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        content: deviceBContent,
        baseVersion: 1,
        baseContent,
        clientId: 'device-b',
      }),
    });

    // Server should cleanly 3-way merge BOTH edits instead of returning 409!
    expect(updateB.status).toBe(200);
    const resB = (await updateB.json()) as {
      doc: { version: number; content: string };
      autoMerged: boolean;
    };
    expect(resB.autoMerged).toBe(true);
    expect(resB.doc.version).toBe(3);
    expect(resB.doc.content).toContain('Updated paragraph A on Desktop.');
    expect(resB.doc.content).toContain('Updated paragraph B offline on Mobile.');

    // Verify Git recorded a Merge commit
    const commits = await waitForGitLogCount(instance.url, cookie, 'git-merge-doc', 3);
    expect(commits.some((c) => c.message.includes('Merge offline edits'))).toBe(true);
  });

  test('returns 409 Conflict with preserved snapshot when two devices edit the exact same line', async () => {
    const baseContent = '# Title\n\nSame line content.\n';

    const createRes = await fetch(`${instance.url}/api/v1/docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        id: 'git-conflict-doc',
        title: 'Conflict.md',
        folder: 'Notes',
        content: baseContent,
      }),
    });
    expect(createRes.status).toBe(201);

    // Device A edits line 3 -> v2
    const updateA = await fetch(`${instance.url}/api/v1/docs/git-conflict-doc`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        content: '# Title\n\nEdited by Device A.\n',
        baseVersion: 1,
        baseContent,
      }),
    });
    expect(updateA.status).toBe(200);

    // Device B (offline since v1) edits the EXACT same line 3 differently -> must return 409 safely!
    const updateB = await fetch(`${instance.url}/api/v1/docs/git-conflict-doc`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        content: '# Title\n\nEdited by Device B.\n',
        baseVersion: 1,
        baseContent,
      }),
    });
    expect(updateB.status).toBe(409);
    const conflictPayload = (await updateB.json()) as {
      conflict: boolean;
      serverDoc: { content: string; version: number };
      conflictRevisionKey: string;
    };
    expect(conflictPayload.conflict).toBe(true);
    expect(conflictPayload.serverDoc.content).toContain('Edited by Device A.');
    expect(typeof conflictPayload.conflictRevisionKey).toBe('string');
    expect(conflictPayload.conflictRevisionKey.length).toBeGreaterThan(0);
  });

  test('persists repo.bundle to OSS and recovers full Git history onto a fresh disk', async () => {
    const dirA = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-git-diskA-'));
    const dirB = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-git-diskB-'));
    const bundleOss = new OssClient({
      localFallbackDir: path.join(tmpDir, 'oss-bundle-test'),
      prefix: 'md-online-bundle',
    });

    try {
      const gitA = new GitWorkspaceHistory({
        oss: bundleOss,
        dataDir: dirA,
        ossPrefix: 'md-online-bundle',
      });

      const docV1 = {
        id: 'recover-me',
        title: 'DisasterRecovery.md',
        folder: 'Notes',
        tags: [],
        content: '# V1\n\nFirst line\n',
        version: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        deletedAt: null,
        contentHash: 'h1',
        sizeBytes: 20,
      };
      const c1 = await gitA.commitDocument('ws-recovery', docV1, { action: 'create' });
      expect(c1).not.toBeNull();

      const docV2 = { ...docV1, content: '# V2\n\nSecond line\n', version: 2 };
      const c2 = await gitA.commitDocument('ws-recovery', docV2, { action: 'save' });
      expect(c2).not.toBeNull();

      // Upload git bundle to OSS explicitly
      await gitA.syncBundleToOss('ws-recovery');
      await gitA.shutdown();

      // Create brand-new GitWorkspaceHistory on empty disk dirB -> must restore from OSS bundle!
      const gitB = new GitWorkspaceHistory({
        oss: bundleOss,
        dataDir: dirB,
        ossPrefix: 'md-online-bundle',
      });

      const restoredLog = await gitB.getLog('ws-recovery', { docId: 'recover-me', limit: 10 });
      expect(restoredLog.length).toBe(2);
      expect(restoredLog[0].sha).toBe(c2!.sha);
      expect(restoredLog[1].sha).toBe(c1!.sha);

      const oldContent = await gitB.getDocAtCommit('ws-recovery', 'recover-me', c1!.sha);
      expect(oldContent).toBe('# V1\n\nFirst line\n');
      await gitB.shutdown();
    } finally {
      await fs.rm(dirA, { recursive: true, force: true });
      await fs.rm(dirB, { recursive: true, force: true });
    }
  });

  test('deduplicates no-op saves (zero duplicate OSS revisions, zero empty Git commits, version unchanged)', async () => {
    const content = '# Stable Doc\n\nNothing changes here.\n';
    const createRes = await fetch(`${instance.url}/api/v1/docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        id: 'noop-doc',
        title: 'Stable.md',
        folder: 'Notes',
        content,
      }),
    });
    expect(createRes.status).toBe(201);
    const commitsBefore = await waitForGitLogCount(instance.url, cookie, 'noop-doc', 1);
    const revsBeforeRes = await fetch(`${instance.url}/api/v1/docs/noop-doc/revisions`, {
      headers: { Cookie: cookie },
    });
    const revsBefore = ((await revsBeforeRes.json()) as { revisions: unknown[] }).revisions.length;

    // Hit Save 3 times with forceRevision: true and ZERO changes
    for (let i = 0; i < 3; i++) {
      const saveRes = await fetch(`${instance.url}/api/v1/docs/noop-doc`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          title: 'Stable.md',
          folder: 'Notes',
          content,
          baseVersion: 1,
          forceRevision: true,
        }),
      });
      expect(saveRes.status).toBe(200);
      const payload = (await saveRes.json()) as {
        doc: { version: number };
        changed: boolean;
        revisionKey?: string;
      };
      expect(payload.changed).toBe(false);
      expect(payload.doc.version).toBe(1);
      expect(payload.revisionKey).toBeUndefined();
    }

    const revsAfterRes = await fetch(`${instance.url}/api/v1/docs/noop-doc/revisions`, {
      headers: { Cookie: cookie },
    });
    const revsAfter = ((await revsAfterRes.json()) as { revisions: unknown[] }).revisions.length;
    expect(revsAfter).toBe(revsBefore);

    const commitsAfterRes = await fetch(`${instance.url}/api/v1/git/log?docId=noop-doc`, {
      headers: { Cookie: cookie },
    });
    const commitsAfter = ((await commitsAfterRes.json()) as { commits: unknown[] }).commits;
    expect(commitsAfter.length).toBe(commitsBefore.length);
  });

  test('isolates per-user Git repositories and exports workspace as a clean, working Git repo ZIP', async () => {
    // Register a second completely isolated user
    const reg2 = await fetch(`${instance.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'isolateduser',
        password: 'password123',
        displayName: 'Isolated User',
      }),
    });
    expect(reg2.status).toBe(201);
    const cookie2 = extractCookie(reg2);

    // User 2 creates and edits a doc in their own folder
    const create2 = await fetch(`${instance.url}/api/v1/docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie2 },
      body: JSON.stringify({
        id: 'u2-note',
        title: 'PrivatePlan.md',
        folder: 'Work/Q4',
        content: '# Private Plan\n\nDraft v1\n',
      }),
    });
    expect(create2.status).toBe(201);
    await waitForGitLogCount(instance.url, cookie2, 'u2-note', 1);

    const update2 = await fetch(`${instance.url}/api/v1/docs/u2-note`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie2 },
      body: JSON.stringify({
        content: '# Private Plan\n\nDraft v2 with updates\n',
        baseVersion: 1,
      }),
    });
    expect(update2.status).toBe(200);
    await waitForGitLogCount(instance.url, cookie2, 'u2-note', 2);

    // Verify User 2's Git log NEVER leaks User 1's commits
    const u2AllLogRes = await fetch(`${instance.url}/api/v1/git/log`, {
      headers: { Cookie: cookie2 },
    });
    const u2AllLog = (await u2AllLogRes.json()) as { commits: Array<{ message: string }> };
    expect(u2AllLog.commits.length).toBeGreaterThanOrEqual(2);
    expect(u2AllLog.commits.some((c) => c.message.includes('Architecture.md'))).toBe(false);

    // Enqueue Git Repository ZIP export for User 2
    const enqueueRes = await fetch(`${instance.url}/api/v1/exports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie2 },
      body: JSON.stringify({ format: 'git', includeAssets: true }),
    });
    expect(enqueueRes.status).toBe(202);
    const { job } = (await enqueueRes.json()) as { job: { id: string; format: string; filename: string } };
    expect(job.format).toBe('git');
    expect(job.filename).toContain('git-repo');

    // Poll until completed
    let status = 'queued';
    for (let i = 0; i < 60 && (status === 'queued' || status === 'processing'); i++) {
      await new Promise((r) => setTimeout(r, 60));
      const checkRes = await fetch(`${instance.url}/api/v1/exports/${job.id}`, {
        headers: { Cookie: cookie2 },
      });
      const checkJson = (await checkRes.json()) as { job: { status: string } };
      status = checkJson.job.status;
    }
    expect(status).toBe('completed');

    // Download and unpack the exported Git repo ZIP into a fresh directory
    const dlRes = await fetch(`${instance.url}/api/v1/exports/${job.id}/download`, {
      headers: { Cookie: cookie2 },
    });
    expect(dlRes.status).toBe(200);
    const zipBytes = new Uint8Array(await dlRes.arrayBuffer());
    const unpacked = unzipSync(zipBytes);

    expect(unpacked['Work/Q4/PrivatePlan.md']).toBeDefined();
    expect(unpacked['.git/HEAD']).toBeDefined();
    expect(new TextDecoder().decode(unpacked['Work/Q4/PrivatePlan.md'])).toContain('Draft v2 with updates');

    // Extract to temp dir and verify real native `git status` & `git log` work cleanly!
    const verifyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-git-zip-verify-'));
    try {
      for (const [relPath, bytes] of Object.entries(unpacked)) {
        const dest = path.join(verifyDir, relPath);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.writeFile(dest, bytes);
      }

      const statusProc = Bun.spawn(['git', 'status', '--porcelain'], {
        cwd: verifyDir,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const statusOut = await new Response(statusProc.stdout).text();
      expect(await statusProc.exited).toBe(0);
      expect(statusOut.trim()).toBe(''); // Clean working tree!

      const logProc = Bun.spawn(['git', 'log', '--oneline'], {
        cwd: verifyDir,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const logOut = await new Response(logProc.stdout).text();
      expect(await logProc.exited).toBe(0);
      const logLines = logOut.trim().split('\n').filter(Boolean);
      expect(logLines.length).toBeGreaterThanOrEqual(3); // Create + Update + organized snapshot
      expect(logOut).toContain('PrivatePlan.md');
    } finally {
      await fs.rm(verifyDir, { recursive: true, force: true });
    }
  });
});
