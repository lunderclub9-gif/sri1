import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-offline-recovery-'));
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = path.join(tmpDir, 'uploads');
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const { authRouter } = await import('../routes/auth');
const { syncRouter } = await import('../routes/sync');

let server: http.Server;
let baseUrl = '';
let ownerToken = '';

async function apiJson(method: string, urlPath: string, body?: unknown, token = ownerToken) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

before(async () => {
  dbMod.getDb();

  const app = express();
  app.use(express.json({ limit: '4mb' }));
  app.use(authMod.attachAuth);
  app.use('/api/auth', authRouter);
  app.use('/api', syncRouter);

  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Invalid test address');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const setup = await apiJson(
    'POST',
    '/api/auth/setup',
    {
      fullName: 'Direction Recovery',
      email: 'owner-rec@revetement.local',
      password: 'RecoveryPassword!2026',
      companyName: 'REVÊTEMENT Recovery DZ',
    },
    ''
  );
  assert.ok(setup.status === 200 || setup.status === 201);
  ownerToken = String(setup.data.token || '');
});

after(() => {
  server?.close();
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Offline restart replay, conflict handling, and backup tamper detection', () => {
  it('persists queued ops on disk, survives DB restart, replays idempotently, and blocks server-only offline actions', async () => {
    const queueFile = path.join(tmpDir, 'offline-outbox.json');
    const queuedOps = [
      {
        idempotencyKey: 'rec-note-001',
        entityType: 'NOTE_CREATE',
        method: 'POST',
        payload: { title: 'Note terrain persistée', body: 'Contrôle humidité support', visibility: 'SHARED' },
      },
      {
        idempotencyKey: 'rec-evt-001',
        entityType: 'CALENDAR_EVENT_CREATE',
        method: 'POST',
        payload: {
          title: 'Visite chantier Alger',
          startAt: '2026-07-01T09:00:00.000Z',
          location: 'Bab Ezzouar',
        },
      },
      {
        idempotencyKey: 'rec-task-001',
        entityType: 'TASK_CREATE',
        method: 'POST',
        payload: { title: 'Préparer primaire époxy', priority: 'HIGH', dueDate: '2026-07-05' },
      },
    ];
    fs.writeFileSync(queueFile, JSON.stringify(queuedOps, null, 2), 'utf8');

    // Simulate full server/SQLite restart before replaying outbox
    dbMod.closeAndResetDbForRestore();
    dbMod.getDb();

    const restoredQueue = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
    const push1 = await apiJson('POST', '/api/sync/push', {
      deviceId: 'device-restart-1',
      operations: restoredQueue,
    });
    assert.equal(push1.status, 200);
    assert.deepEqual(
      push1.data.results.map((r: { status: string }) => r.status),
      ['SYNCED', 'SYNCED', 'SYNCED']
    );
    const createdTaskId = String(push1.data.results[2].entityId);

    // Replay the exact same queue again -> guaranteed DUPLICATE (exactly-once)
    const push2 = await apiJson('POST', '/api/sync/push', {
      deviceId: 'device-restart-1',
      operations: restoredQueue,
    });
    assert.equal(push2.status, 200);
    assert.deepEqual(
      push2.data.results.map((r: { status: string }) => r.status),
      ['DUPLICATE', 'DUPLICATE', 'DUPLICATE']
    );

    // Server-only actions submitted offline MUST be rejected with POLICY_REJECTED
    const forbiddenOffline = await apiJson('POST', '/api/sync/push', {
      deviceId: 'device-restart-1',
      operations: [
        { idempotencyKey: 'rec-fin-001', entityType: 'FINANCE_TRANSACTION', method: 'POST', payload: { amount: 5000 } },
        { idempotencyKey: 'rec-app-001', entityType: 'APPROVAL_DECISION', method: 'POST', payload: { approved: true } },
        { idempotencyKey: 'rec-stk-001', entityType: 'STOCK_MOVEMENT', method: 'POST', payload: { qty: -10 } },
        { idempotencyKey: 'rec-pay-001', entityType: 'PAYROLL_OPERATION', method: 'POST', payload: { run: '2026-07' } },
      ],
    });
    assert.equal(forbiddenOffline.status, 200);
    assert.deepEqual(
      forbiddenOffline.data.results.map((r: { status: string }) => r.status),
      ['POLICY_REJECTED', 'POLICY_REJECTED', 'POLICY_REJECTED', 'POLICY_REJECTED']
    );

    // Simulate concurrent server update on task (version 1 -> 2) before stale offline update (expectedVersion: 1)
    const db = dbMod.getDb();
    db.prepare("UPDATE tasks SET status = 'IN_PROGRESS', version = 2 WHERE id = ?").run(createdTaskId);

    const conflictPush = await apiJson('POST', '/api/sync/push', {
      deviceId: 'device-restart-2',
      operations: [
        {
          idempotencyKey: 'rec-task-conflict-001',
          entityType: 'TASK_STATUS',
          method: 'PATCH',
          expectedVersion: 1,
          payload: { id: createdTaskId, status: 'BLOCKED', blockerReason: 'Pluie chantier' },
        },
      ],
    });
    assert.equal(conflictPush.status, 200);
    assert.equal(conflictPush.data.results[0].status, 'CONFLICT');

    // Confirm server record remained untouched at IN_PROGRESS v2 and conflict is listed OPEN
    const taskRow = db.prepare('SELECT status, version FROM tasks WHERE id = ?').get(createdTaskId) as {
      status: string;
      version: number;
    };
    assert.equal(taskRow.status, 'IN_PROGRESS');
    assert.equal(taskRow.version, 2);

    const conflicts = await apiJson('GET', '/api/sync/conflicts');
    assert.equal(conflicts.status, 200);
    assert.ok(conflicts.data.some((c: { entityId: string; status: string }) => c.entityId === createdTaskId && c.status === 'OPEN'));
  });

  it('verifies clean backup integrity and rejects tampered backups before overwriting live data', async () => {
    const db = dbMod.getDb();
    const markerBefore = 'SENTINEL-LIVE-OK';
    db.prepare(
      `INSERT INTO notes (id, title, body, visibility, linked_type, author_id, author_name, version, company_id, updated_at)
       VALUES ('note-sentinel', ?, 'Donnée active intacte', 'SHARED', 'NONE', 'usr-sentinel', 'Owner', 1, 'default', ?)`
    ).run(markerBefore, new Date().toISOString());

    const created = await dbMod.createDatabaseBackup('verifytest');
    const cleanCheck = dbMod.verifyBackupIntegrity(created.fileName);
    assert.equal(cleanCheck.valid, true);
    assert.equal(cleanCheck.missingOrCorruptFiles.length, 0);

    // Tamper directly with the backup file on disk
    const backupFilePath = path.join(dbMod.BACKUP_DIR, created.fileName);
    fs.writeFileSync(backupFilePath, Buffer.from('CORRUPTED-BACKUP-CONTENT'));

    const tamperedCheck = dbMod.verifyBackupIntegrity(created.fileName);
    assert.equal(tamperedCheck.valid, false);

    // restoreFromBackup MUST refuse to overwrite the live database
    await assert.rejects(
      () => dbMod.restoreFromBackup(created.fileName),
      /intégrité/i
    );

    const liveNote = dbMod.getDb()
      .prepare("SELECT title FROM notes WHERE id = 'note-sentinel'")
      .get() as { title: string } | undefined;
    assert.equal(liveNote?.title, markerBefore);
  });
});
