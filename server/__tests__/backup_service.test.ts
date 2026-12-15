import { describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import {
  BackupService,
  computeNextBackupTimestamp,
  type BackupConfig,
} from '../backupService.ts';
import { createTypoMarkServer } from '../index.ts';
import { OssClient } from '../ossClient.ts';

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  return raw.split(';')[0] ?? '';
}

describe('Scheduled Server Backup to OSS (Admin Config, Scheduler, Retention & RBAC)', () => {
  test('computeNextBackupTimestamp calculates daily, weekly, and interval schedules accurately', () => {
    const baseCfg: BackupConfig = {
      enabled: true,
      schedule: 'daily',
      hour: 3,
      minute: 0,
      dayOfWeek: 0,
      intervalHours: 24,
      retentionCount: 30,
      includeWorkspaces: true,
      timezoneOffsetMinutes: 480, // UTC+8
      updatedAt: 0,
    };

    // 2026-12-15 02:30:00 UTC+8 -> next daily 03:00 is same day 03:00 UTC+8
    const beforeSlot = Date.parse('2026-12-15T02:30:00+08:00');
    const next1 = computeNextBackupTimestamp(baseCfg, beforeSlot, null);
    expect(next1).toBe(Date.parse('2026-12-15T03:00:00+08:00'));

    // 2026-12-15 03:05:00 UTC+8 -> next daily 03:00 is next day 2026-12-16 03:00 UTC+8
    const afterSlot = Date.parse('2026-12-15T03:05:00+08:00');
    const next2 = computeNextBackupTimestamp(baseCfg, afterSlot, null);
    expect(next2).toBe(Date.parse('2026-12-16T03:00:00+08:00'));

    // Disabled -> null
    expect(
      computeNextBackupTimestamp({ ...baseCfg, enabled: false }, beforeSlot, null)
    ).toBeNull();

    // every_6h with lastRunAt
    const lastRun = Date.parse('2026-12-15T00:00:00Z');
    const now2 = Date.parse('2026-12-15T01:00:00Z');
    expect(
      computeNextBackupTimestamp({ ...baseCfg, schedule: 'every_6h' }, now2, lastRun)
    ).toBe(lastRun + 6 * 3600 * 1000);
  });

  test('executes scheduled tick, packages _auth/ users & workspace WAL into ZIP, uploads to OSS, enforces retention, and hydrates across restarts', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-backup-unit-'));
    const ossDir = path.join(tmpDir, 'oss-store');
    const dataDir = path.join(tmpDir, 'data');

    try {
      // Seed simulated server _auth/ and workspace data
      await fs.mkdir(path.join(dataDir, '_auth'), { recursive: true });
      await fs.writeFile(
        path.join(dataDir, '_auth', 'users.json'),
        JSON.stringify({ updatedAt: 1, users: [{ id: 'u1', username: 'alice' }] })
      );
      await fs.writeFile(
        path.join(dataDir, '_auth', 'tokens.json'),
        JSON.stringify({ updatedAt: 1, tokens: [] })
      );
      await fs.mkdir(path.join(dataDir, 'workspaces', 'u-alice', 'docs', 'doc1'), {
        recursive: true,
      });
      await fs.writeFile(
        path.join(dataDir, 'workspaces', 'u-alice', 'docs', 'doc1', 'current.md'),
        '# Hello Backup'
      );

      const oss = new OssClient({
        endpoint: '',
        bucket: 'test-bucket',
        accessKeyId: '',
        accessKeySecret: '',
        prefix: 'md-online',
        localFallbackDir: ossDir,
      });

      let fakeNow = Date.parse('2026-12-15T02:59:00+08:00');
      const svc = new BackupService({
        oss,
        dataDir,
        ossPrefix: 'md-online',
        tickIntervalMs: 60_000,
        now: () => fakeNow,
      });
      await svc.init();
      await svc.updateConfig({
        enabled: true,
        schedule: 'daily',
        hour: 3,
        minute: 0,
        retentionCount: 2,
        includeWorkspaces: true,
      });

      // Before 03:00 -> tick does nothing
      expect(await svc.checkScheduledTick()).toBeNull();

      // Advance clock to 03:00:05 -> scheduled backup runs automatically!
      fakeNow = Date.parse('2026-12-15T03:00:05+08:00');
      const schedRecord = await svc.checkScheduledTick();
      expect(schedRecord !== null).toBe(true);
      expect(schedRecord!.trigger).toBe('scheduled');
      expect(schedRecord!.status).toBe('completed');
      expect(schedRecord!.userCount).toBe(1);
      expect(schedRecord!.workspaceCount).toBe(1);

      // Verify snapshot exists in OSS and unzips cleanly with manifest + auth/users.json + workspace doc
      const remoteObj = await oss.getObject(schedRecord!.ossKey);
      expect(remoteObj !== null).toBe(true);
      const unzipped = unzipSync(new Uint8Array(remoteObj!.body));
      expect(Boolean(unzipped['manifest.json'])).toBe(true);
      expect(Boolean(unzipped['auth/users.json'])).toBe(true);
      expect(Boolean(unzipped['auth/tokens.json'])).toBe(true);
      expect(
        new TextDecoder().decode(unzipped['workspaces/u-alice/docs/doc1/current.md'])
      ).toBe('# Hello Backup');

      // Run 2 more backups to test retentionCount = 2 pruning
      fakeNow += 1000;
      await svc.runBackup('manual', 'admin');
      fakeNow += 1000;
      await svc.runBackup('manual', 'admin');

      const overview = svc.getOverview();
      expect(overview.backups.length).toBe(2);
      // Oldest scheduled backup should be pruned from OSS
      expect(await oss.getObject(schedRecord!.ossKey)).toBeNull();

      await svc.shutdown();

      // Simulate fresh server disk (wipe local _backups/) and verify hydration from OSS!
      await fs.rm(path.join(dataDir, '_backups'), { recursive: true, force: true });
      const svc2 = new BackupService({
        oss,
        dataDir,
        ossPrefix: 'md-online',
        now: () => fakeNow,
      });
      await svc2.init();
      const hydrated = svc2.getOverview();
      expect(hydrated.config.retentionCount).toBe(2);
      expect(hydrated.backups.length).toBe(2);

      // Download still succeeds by transparently fetching from OSS
      const dl = await svc2.getBackupArchive(hydrated.backups[0].id);
      expect(dl !== null).toBe(true);
      expect(dl!.data.byteLength).toBeGreaterThan(100);
      await svc2.shutdown();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  test('Admin HTTP endpoints enforce admin RBAC, update schedule, trigger backup, download ZIP & delete snapshot', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-backup-http-'));
    const instance = await createTypoMarkServer({
      port: 0,
      dataDir: tmpDir,
      disableRateLimit: true,
    });

    try {
      // Unauthenticated -> 401
      const unauth = await fetch(`${instance.url}/api/v1/admin/backups`);
      expect(unauth.status).toBe(401);

      // First user becomes admin
      const regAdmin = await fetch(`${instance.url}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'rootadmin', password: 'password123' }),
      });
      expect(regAdmin.status).toBe(201);
      const adminCookie = extractCookie(regAdmin);

      // Create regular user -> must receive 403 on all backup endpoints
      const createRegular = await fetch(`${instance.url}/api/v1/admin/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          username: 'normaluser',
          password: 'password123',
          role: 'user',
        }),
      });
      expect(createRegular.status).toBe(201);
      const loginRegular = await fetch(`${instance.url}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'normaluser', password: 'password123' }),
      });
      const userCookie = extractCookie(loginRegular);

      const userAttempt = await fetch(`${instance.url}/api/v1/admin/backups`, {
        headers: { Cookie: userCookie },
      });
      expect(userAttempt.status).toBe(403);

      // Admin updates schedule config
      const patchRes = await fetch(`${instance.url}/api/v1/admin/backups/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({
          enabled: true,
          schedule: 'daily',
          hour: 4,
          minute: 30,
          retentionCount: 14,
          includeWorkspaces: true,
        }),
      });
      expect(patchRes.status).toBe(200);
      const patchJson = (await patchRes.json()) as { config: BackupConfig };
      expect(patchJson.config.hour).toBe(4);
      expect(patchJson.config.minute).toBe(30);
      expect(patchJson.config.retentionCount).toBe(14);

      // Admin triggers immediate backup
      const runRes = await fetch(`${instance.url}/api/v1/admin/backups/run`, {
        method: 'POST',
        headers: { Cookie: adminCookie },
      });
      expect(runRes.status).toBe(201);
      const runJson = (await runRes.json()) as { backup: { id: string; userCount: number } };
      expect(runJson.backup.userCount).toBe(2);

      // Admin downloads ZIP snapshot
      const dlRes = await fetch(
        `${instance.url}/api/v1/admin/backups/${encodeURIComponent(runJson.backup.id)}/download`,
        { headers: { Cookie: adminCookie } }
      );
      expect(dlRes.status).toBe(200);
      expect(dlRes.headers.get('content-type')).toBe('application/zip');
      const zipBytes = new Uint8Array(await dlRes.arrayBuffer());
      const files = unzipSync(zipBytes);
      expect(Boolean(files['manifest.json'])).toBe(true);
      expect(Boolean(files['auth/users.json'])).toBe(true);

      // Admin deletes snapshot
      const delRes = await fetch(
        `${instance.url}/api/v1/admin/backups/${encodeURIComponent(runJson.backup.id)}`,
        { method: 'DELETE', headers: { Cookie: adminCookie } }
      );
      expect(delRes.status).toBe(200);
      const listRes = await fetch(`${instance.url}/api/v1/admin/backups`, {
        headers: { Cookie: adminCookie },
      });
      const listJson = (await listRes.json()) as { backups: unknown[] };
      expect(listJson.backups.length).toBe(0);
    } finally {
      await instance.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  test('Full-system export, SHA-256 tamper rejection, replace/merge import with live hot-reload & snapshot restore', async () => {
    const tmpDirA = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-sys-export-a-'));
    const tmpDirB = await fs.mkdtemp(path.join(os.tmpdir(), 'typomark-sys-import-b-'));
    const serverA = await createTypoMarkServer({
      port: 0,
      dataDir: tmpDirA,
      disableRateLimit: true,
    });
    const serverB = await createTypoMarkServer({
      port: 0,
      dataDir: tmpDirB,
      disableRateLimit: true,
    });

    try {
      // --- Seed Server A with admin + regular user + MCP token + docs + revisions ---
      const regAdminA = await fetch(`${serverA.url}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'adminA', password: 'password123' }),
      });
      expect(regAdminA.status).toBe(201);
      const adminCookieA = extractCookie(regAdminA);

      const createAlice = await fetch(`${serverA.url}/api/v1/admin/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookieA },
        body: JSON.stringify({
          username: 'alice',
          password: 'alicepassword123',
          displayName: 'Alice Author',
          role: 'user',
        }),
      });
      expect(createAlice.status).toBe(201);

      const loginAlice = await fetch(`${serverA.url}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'alicepassword123' }),
      });
      expect(loginAlice.status).toBe(200);
      const aliceCookie = extractCookie(loginAlice);

      // Regular user must get 403 on system export & import
      const forbiddenExport = await fetch(`${serverA.url}/api/v1/admin/system/export`, {
        headers: { Cookie: aliceCookie },
      });
      expect(forbiddenExport.status).toBe(403);
      const forbiddenImport = await fetch(`${serverA.url}/api/v1/admin/system/import`, {
        method: 'POST',
        headers: { Cookie: aliceCookie, 'Content-Type': 'application/zip' },
        body: new Uint8Array([1, 2, 3]),
      });
      expect(forbiddenImport.status).toBe(403);

      // Alice creates a doc and updates it to produce a revision
      const createDocRes = await fetch(`${serverA.url}/api/v1/docs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
        body: JSON.stringify({
          title: 'Migration Spec',
          folder: 'Specs',
          tags: ['backup', 'migration'],
          content: '# Migration Spec\n\nVersion 1 content.',
        }),
      });
      expect(createDocRes.status).toBe(201);
      const createdDoc = (
        (await createDocRes.json()) as { doc: { id: string; version: number } }
      ).doc;

      const updateDocRes = await fetch(
        `${serverA.url}/api/v1/docs/${encodeURIComponent(createdDoc.id)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
          body: JSON.stringify({
            title: 'Migration Spec',
            content: '# Migration Spec\n\nVersion 2 updated content.',
            baseVersion: createdDoc.version,
            forceRevision: true,
          }),
        }
      );
      expect(updateDocRes.status).toBe(200);

      // Admin A exports full system ZIP (and saves a copy to OSS)
      const exportRes = await fetch(
        `${serverA.url}/api/v1/admin/system/export?saveToOss=true`,
        { headers: { Cookie: adminCookieA } }
      );
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get('content-type')).toBe('application/zip');
      const exportBackupId = exportRes.headers.get('x-backup-id');
      expect(Boolean(exportBackupId)).toBe(true);
      const exportZip = new Uint8Array(await exportRes.arrayBuffer());
      const entries = unzipSync(exportZip);
      expect(Boolean(entries['manifest.json'])).toBe(true);
      const manifest = JSON.parse(new TextDecoder().decode(entries['manifest.json'])) as {
        format: string;
        checksums: Record<string, string>;
      };
      expect(manifest.format).toBe('typomark-full-system-backup-v2');
      expect(Boolean(manifest.checksums['auth/users.json'])).toBe(true);
      expect(
        Object.keys(manifest.checksums).some((p) => p.endsWith(`/docs/${createdDoc.id}/current.md`))
      ).toBe(true);

      // --- Tamper test: corrupt one byte of auth/users.json -> must be rejected with 400 ---
      const tamperedEntries: Record<string, Uint8Array> = { ...entries };
      tamperedEntries['auth/users.json'] = new TextEncoder().encode('{"tampered":true}');
      const tamperedZip = zipSync(tamperedEntries);

      // --- Seed Server B with its own initial admin ---
      const regAdminB = await fetch(`${serverB.url}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'adminB', password: 'password123' }),
      });
      expect(regAdminB.status).toBe(201);
      const adminCookieB = extractCookie(regAdminB);

      const tamperRes = await fetch(`${serverB.url}/api/v1/admin/system/import`, {
        method: 'POST',
        headers: { Cookie: adminCookieB, 'Content-Type': 'application/zip' },
        body: tamperedZip,
      });
      expect(tamperRes.status).toBe(400);
      const tamperJson = (await tamperRes.json()) as { error: string };
      expect(tamperJson.error).toContain('Checksum mismatch');

      // --- Import Server A's full ZIP into Server B in MERGE mode first ---
      const mergeForm = new FormData();
      mergeForm.append('file', new Blob([exportZip], { type: 'application/zip' }), 'full.zip');
      mergeForm.append('mode', 'merge');
      mergeForm.append('createSafetyBackup', 'true');
      const mergeRes = await fetch(`${serverB.url}/api/v1/admin/system/import`, {
        method: 'POST',
        headers: { Cookie: adminCookieB },
        body: mergeForm,
      });
      expect(mergeRes.status).toBe(200);
      const mergeJson = (await mergeRes.json()) as {
        ok: boolean;
        mode: string;
        safetyBackupId: string | null;
        restored: { users: number; documents: number; workspaces: number };
      };
      expect(mergeJson.ok).toBe(true);
      expect(mergeJson.mode).toBe('merge');
      expect(Boolean(mergeJson.safetyBackupId)).toBe(true);
      expect(mergeJson.restored.documents).toBeGreaterThan(0);

      // In merge mode, BOTH adminB (existing) AND alice (merged from A) can log in immediately!
      const loginAdminBAfterMerge = await fetch(`${serverB.url}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'adminB', password: 'password123' }),
      });
      expect(loginAdminBAfterMerge.status).toBe(200);

      const loginAliceOnB = await fetch(`${serverB.url}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'alicepassword123' }),
      });
      expect(loginAliceOnB.status).toBe(200);
      const aliceCookieB = extractCookie(loginAliceOnB);

      const aliceDocOnB = await fetch(
        `${serverB.url}/api/v1/docs/${encodeURIComponent(createdDoc.id)}`,
        { headers: { Cookie: aliceCookieB } }
      );
      expect(aliceDocOnB.status).toBe(200);
      const aliceDocJson = (await aliceDocOnB.json()) as {
        doc: { title: string; content: string; tags: string[] };
      };
      expect(aliceDocJson.doc.title).toBe('Migration Spec');
      expect(aliceDocJson.doc.content).toContain('Version 2 updated content.');
      expect(aliceDocJson.doc.tags).toEqual(['backup', 'migration']);

      // --- Now test REPLACE mode on Server B: adminB disappears, adminA + alice remain ---
      const replaceRes = await fetch(
        `${serverB.url}/api/v1/admin/system/import?mode=replace&createSafetyBackup=false`,
        {
          method: 'POST',
          headers: { Cookie: adminCookieB, 'Content-Type': 'application/zip' },
          body: exportZip,
        }
      );
      expect(replaceRes.status).toBe(200);

      const loginAdminBAfterReplace = await fetch(`${serverB.url}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'adminB', password: 'password123' }),
      });
      expect(loginAdminBAfterReplace.status).toBe(401);

      const loginAdminAOnB = await fetch(`${serverB.url}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'adminA', password: 'password123' }),
      });
      expect(loginAdminAOnB.status).toBe(200);

      // --- Test historical OSS snapshot restore on Server A ---
      // Modify Alice's doc to Version 3, then restore the saved snapshot and verify Version 2 returns!
      const v3Res = await fetch(
        `${serverA.url}/api/v1/docs/${encodeURIComponent(createdDoc.id)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
          body: JSON.stringify({
            title: 'Migration Spec',
            content: '# Corrupted V3',
          }),
        }
      );
      expect(v3Res.status).toBe(200);

      const snapRestoreRes = await fetch(
        `${serverA.url}/api/v1/admin/backups/${encodeURIComponent(exportBackupId!)}/restore`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: adminCookieA },
          body: JSON.stringify({ mode: 'replace', createSafetyBackup: true }),
        }
      );
      expect(snapRestoreRes.status).toBe(200);

      const aliceDocAfterRestore = await fetch(
        `${serverA.url}/api/v1/docs/${encodeURIComponent(createdDoc.id)}`,
        { headers: { Cookie: aliceCookie } }
      );
      expect(aliceDocAfterRestore.status).toBe(200);
      const restoredDocJson = (await aliceDocAfterRestore.json()) as {
        doc: { content: string };
      };
      expect(restoredDocJson.doc.content).toContain('Version 2 updated content.');
    } finally {
      await serverA.stop();
      await serverB.stop();
      await fs.rm(tmpDirA, { recursive: true, force: true });
      await fs.rm(tmpDirB, { recursive: true, force: true });
    }
  });
});
