import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-sync-test-'));
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = path.join(tmpDir, 'uploads');
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const { authRouter } = await import('../routes/auth');
const { coreRouter } = await import('../routes/core');
const { operationsRouter } = await import('../routes/operations');
const { documentsRouter } = await import('../routes/documents');
const { syncRouter } = await import('../routes/sync');

let server: http.Server;
let baseUrl = '';
let ownerToken = '';
let employeeToken = '';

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
  app.use('/api', coreRouter);
  app.use('/api', operationsRouter);
  app.use('/api', documentsRouter);
  app.use('/api', syncRouter);

  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Invalid test address');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const setup = await apiJson('POST', '/api/auth/setup', {
    fullName: 'Direction Sync',
    email: 'sync-owner@revetement.local',
    password: 'StrongPassword!2026',
    companyName: 'REVÊTEMENT Sync Test',
  }, '');
  assert.ok(setup.status === 200 || setup.status === 201);
  ownerToken = String(setup.data.token || '');

  // Create a low-privilege employee user directly in DB to verify RBAC enforcement on /api/sync/push
  const db = dbMod.getDb();
  const empId = 'u-emp-sync-test';
  const pw = authMod.hashPassword('EmpPass!2026');
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, email, full_name, role, title, phone, avatar_initials, password_salt, password_hash, is_active, created_at)
     VALUES (?, ?, ?, 'EMPLOYEE', 'Opérateur terrain', '', 'ES', ?, ?, 1, ?)`
  ).run(empId, 'emp-sync@revetement.local', 'Employe Terrain', pw.salt, pw.hash, nowIso);
  db.prepare(
    `INSERT OR IGNORE INTO company_memberships (user_id, company_id, role, created_at)
     VALUES (?, 'default', 'EMPLOYEE', ?)`
  ).run(empId, nowIso);
  const loginEmp = await apiJson('POST', '/api/auth/login', {
    email: 'emp-sync@revetement.local',
    password: 'EmpPass!2026',
  }, '');
  assert.equal(loginEmp.status, 200);
  employeeToken = String(loginEmp.data.token || '');
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Offline-first sync, conflict resolution, snooze notifications, and photo idempotency', () => {
  it('exposes sync status and blocks restricted offline policy actions explicitly', async () => {
    const status = await apiJson('GET', '/api/sync/status');
    assert.equal(status.status, 200);
    assert.equal(status.data.syncProtocolVersion, 2);
    assert.equal(status.data.policies.PAYROLL_OPERATION, 'SERVER_REQUIRED');

    const push = await apiJson('POST', '/api/sync/push', {
      deviceId: 'android-test-1',
      operations: [
        {
          idempotencyKey: 'pol_fin_1',
          entityType: 'FINANCE_TRANSACTION',
          endpoint: '/api/finance/invoices',
          method: 'POST',
          payload: { amount: 1000 },
        },
        {
          idempotencyKey: 'pol_pay_1',
          entityType: 'PAYROLL_OPERATION',
          endpoint: '/api/hr/payroll',
          method: 'POST',
          payload: { amount: 2000 },
        },
      ],
    });
    assert.equal(push.status, 200);
    assert.equal(push.data.results[0].status, 'POLICY_REJECTED');
    assert.equal(push.data.results[1].status, 'POLICY_REJECTED');
  });

  it('syncs offline employee creation from Android to Windows pull and replays duplicates safely', async () => {
    const clientRecordId = 'emp-offline-android-001';
    const push1 = await apiJson('POST', '/api/sync/push', {
      deviceId: 'android-field-01',
      operations: [
        {
          idempotencyKey: 'sync_emp_create_001',
          entityType: 'EMPLOYEE_CREATE',
          endpoint: '/api/hr/employees',
          method: 'POST',
          clientRecordId,
          payload: {
            fullName: 'Yacine Mansouri',
            roleTitle: 'Peintre industriel',
            department: 'Opérations',
            contractType: 'CDI',
            phone: '0551-00-11-22',
            email: 'yacine@revetement.local',
            skills: 'Époxy, Sablage',
            status: 'ACTIVE',
          },
        },
      ],
    });
    assert.equal(push1.status, 200);
    assert.equal(push1.data.results[0].status, 'SYNCED');
    const createdId = push1.data.results[0].entityId;
    assert.ok(createdId);

    // Replay same idempotencyKey -> must return DUPLICATE without inserting a second row
    const push2 = await apiJson('POST', '/api/sync/push', {
      deviceId: 'android-field-01',
      operations: [
        {
          idempotencyKey: 'sync_emp_create_001',
          entityType: 'EMPLOYEE_CREATE',
          endpoint: '/api/hr/employees',
          method: 'POST',
          clientRecordId,
          payload: { fullName: 'Yacine Mansouri', roleTitle: 'Peintre industriel', department: 'Opérations', contractType: 'CDI' },
        },
      ],
    });
    assert.equal(push2.data.results[0].status, 'DUPLICATE');

    // Low-privilege employee must be forbidden from creating employees via sync
    const rbacPush = await apiJson('POST', '/api/sync/push', {
      deviceId: 'android-emp-01',
      operations: [
        {
          idempotencyKey: 'sync_emp_forbidden_001',
          entityType: 'EMPLOYEE_CREATE',
          endpoint: '/api/hr/employees',
          method: 'POST',
          payload: { fullName: 'Test RBAC', roleTitle: 'Opérateur', department: 'Terrain', contractType: 'CDD' },
        },
      ],
    }, employeeToken);
    assert.equal(rbacPush.status, 200);
    assert.equal(rbacPush.data.results[0].status, 'FORBIDDEN');

    // Windows pulls snapshot and receives the employee created on Android
    const pull = await apiJson('GET', '/api/sync/pull');
    assert.equal(pull.status, 200);
    const found = pull.data.changes.employees.find((e: { id: string }) => e.id === createdId);
    assert.ok(found);
    assert.equal(found.fullName, 'Yacine Mansouri');
    assert.equal(found.version, 1);
  });

  it('auto-merges disjoint employee edits, logs true conflicts, and resolves them cleanly', async () => {
    const createRes = await apiJson('POST', '/api/hr/employees', {
      fullName: 'Karim Haddad',
      roleTitle: 'Chef chantier',
      department: 'Opérations',
      contractType: 'CDI',
      phone: '0552-11-11-11',
      email: 'karim@revetement.local',
      skills: 'Résine',
      status: 'ACTIVE',
    });
    assert.equal(createRes.status, 201);
    const empId = createRes.data.id;

    // Server updates department to Atelier (version becomes 2)
    const serverPatch = await apiJson('PATCH', `/api/hr/employees/${empId}`, {
      department: 'Atelier',
      expectedVersion: 1,
    });
    assert.equal(serverPatch.status, 200);
    assert.equal(serverPatch.data.version, 2);

    // Direct stale PATCH must return HTTP 409 (no silent overwrite)
    const stalePatch = await apiJson('PATCH', `/api/hr/employees/${empId}`, {
      phone: '0552-99-99-99',
      expectedVersion: 1,
    });
    assert.equal(stalePatch.status, 409);

    // Disjoint 3-way merge via /api/sync/push succeeds automatically (phone changed locally, department changed on server)
    const mergePush = await apiJson('POST', '/api/sync/push', {
      deviceId: 'win-desktop-01',
      operations: [
        {
          idempotencyKey: 'emp_automerge_1',
          entityType: 'EMPLOYEE_UPDATE',
          endpoint: `/api/hr/employees/${empId}`,
          method: 'PATCH',
          expectedVersion: 1,
          baseSnapshot: { phone: '0552-11-11-11', department: 'Opérations' },
          payload: { phone: '0552-22-22-22', department: 'Opérations' },
        },
      ],
    });
    assert.equal(mergePush.data.results[0].status, 'SYNCED');

    // Verify both phone (local) and department (server) survived!
    const hrRes = await apiJson('GET', '/api/hr');
    const mergedEmp = hrRes.data.employees.find((e: { id: string }) => e.id === empId);
    assert.equal(mergedEmp.phone, '0552-22-22-22');
    assert.equal(mergedEmp.department, 'Atelier');
    assert.equal(mergedEmp.version, 3);

    // True conflict: both edited phone relative to base
    const conflictPush = await apiJson('POST', '/api/sync/push', {
      deviceId: 'android-field-02',
      operations: [
        {
          idempotencyKey: 'emp_conflict_1',
          entityType: 'EMPLOYEE_UPDATE',
          endpoint: `/api/hr/employees/${empId}`,
          method: 'PATCH',
          expectedVersion: 2,
          baseSnapshot: { phone: '0552-11-11-11' },
          payload: { phone: '0552-33-33-33' },
        },
      ],
    });
    assert.equal(conflictPush.data.results[0].status, 'CONFLICT');
    const conflictId = conflictPush.data.results[0].conflictId;
    assert.ok(conflictId);

    const openConflicts = await apiJson('GET', '/api/sync/conflicts');
    assert.ok(Array.isArray(openConflicts.data));
    assert.ok(openConflicts.data.some((c: { id: string }) => c.id === conflictId));

    const resolveRes = await apiJson('POST', `/api/sync/conflicts/${conflictId}/resolve`, {
      resolution: 'KEEP_LOCAL',
    });
    assert.equal(resolveRes.status, 200);

    const afterResolve = await apiJson('GET', '/api/hr');
    const resolvedEmp = afterResolve.data.employees.find((e: { id: string }) => e.id === empId);
    assert.equal(resolvedEmp.phone, '0552-33-33-33');
  });

  it('persists notification snooze, completed state, and sound/repeat preferences', async () => {
    const prefsPut = await apiJson('PUT', '/api/notifications/preferences', {
      desktopEnabled: true,
      mobileEnabled: true,
      soundEnabled: false,
      repeatOverdueEnabled: false,
      minPriority: 'MEDIUM',
      quietHoursEnabled: true,
      quietStartHour: 22,
      quietEndHour: 7,
      categories: { URGENT: true, DEADLINE: true, STOCK: true, FINANCE: true, HR: true, GENERAL: true },
    });
    assert.equal(prefsPut.status, 200);
    assert.equal(prefsPut.data.soundEnabled, false);
    assert.equal(prefsPut.data.repeatOverdueEnabled, false);

    // Insert a notification directly and exercise snooze + complete
    const db = dbMod.getDb();
    const notifId = 'notif-snooze-test-1';
    db.prepare(
      `INSERT INTO notifications (id, dedupe_key, recipient_role, title, summary, priority, linked_module, category, is_read, is_archived, created_at)
       VALUES (?, ?, 'ALL', 'Test alerte', 'Détail alerte', 'HIGH', 'planning', 'DEADLINE', 0, 0, ?)`
    ).run(notifId, 'test:snooze:1', new Date().toISOString());

    const snoozeRes = await apiJson('PATCH', `/api/notifications/${notifId}`, { snoozeMinutes: 120 });
    assert.equal(snoozeRes.status, 200);
    assert.ok(snoozeRes.data.snoozedUntil);

    const unreadCount = await apiJson('GET', '/api/notifications/unread-count');
    assert.equal(unreadCount.data.unread, 0);

    const completeRes = await apiJson('PATCH', `/api/notifications/${notifId}`, { completed: true });
    assert.equal(completeRes.status, 200);
    assert.ok(completeRes.data.completedAt);
  });

  it('deduplicates offline photo uploads using clientDocumentId', async () => {
    const clientDocumentId = 'doc-mobile-11111111-2222-3333-4444-555555555555';
    // Minimal 1x1 PNG base64
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const up1 = await apiJson('POST', '/api/documents', {
      clientDocumentId,
      title: 'Photo chantier test',
      category: 'SITE_PHOTO',
      fileName: 'chantier.png',
      mimeType: 'image/png',
      contentBase64: tinyPng,
      accessLevel: 'COMPANY',
    });
    assert.ok(up1.status === 200 || up1.status === 201);

    const up2 = await apiJson('POST', '/api/documents', {
      clientDocumentId,
      title: 'Photo chantier test',
      category: 'SITE_PHOTO',
      fileName: 'chantier.png',
      mimeType: 'image/png',
      contentBase64: tinyPng,
      accessLevel: 'COMPANY',
    });
    assert.ok(up2.status === 200 || up2.status === 201);
    assert.equal(up2.data.id, up1.data.id);
  });
});
