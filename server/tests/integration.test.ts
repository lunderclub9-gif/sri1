import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

// Isolate all SQLite DB, uploads, and backups inside a disposable temp directory
// BEFORE importing server/db.ts so the workspace database is never touched.
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-it-'));
process.env.REVETEMENT_DATA_DIR = tempRoot;
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const secMod = await import('../security');
const { authRouter } = await import('../routes/auth');
const { coreRouter } = await import('../routes/core');
const { documentsRouter } = await import('../routes/documents');
const { operationsRouter } = await import('../routes/operations');
const { adminRouter } = await import('../routes/admin');

const MINIMAL_PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf-8');
const MINIMAL_PDF_V2 = Buffer.from('%PDF-1.4\n% Updated v2\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf-8');
const MINIMAL_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const MINIMAL_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

let server: http.Server;
let baseUrl = '';
let authToken = '';
let ownerUserId = '';

async function apiJson(
  method: string,
  route: string,
  body?: unknown,
  token?: string,
  extraHeaders?: Record<string, string>
): Promise<{ status: number; data: Record<string, unknown>; headers: Headers }> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(extraHeaders || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, headers: res.headers };
}

before(async () => {
  dbMod.getDb();

  const app = express();
  app.use(secMod.createCorsMiddleware());
  app.use(express.json({ limit: '15mb' }));
  app.use(authMod.attachAuth);
  app.use('/api/auth', authRouter);
  app.use('/api', coreRouter);
  app.use('/api', operationsRouter);
  app.use('/api', documentsRouter);
  app.use('/api', adminRouter);

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('Security helpers', () => {
  it('validates genuine file content by magic bytes', () => {
    const pdf = secMod.validateUploadedFileContent('.pdf', MINIMAL_PDF);
    assert.equal(pdf.valid, true);
    assert.equal(pdf.detectedMimeType, 'application/pdf');

    const png = secMod.validateUploadedFileContent('.png', MINIMAL_PNG);
    assert.equal(png.valid, true);
    assert.equal(png.detectedMimeType, 'image/png');

    const jpg = secMod.validateUploadedFileContent('.jpg', MINIMAL_JPEG);
    assert.equal(jpg.valid, true);
    assert.equal(jpg.detectedMimeType, 'image/jpeg');

    const txt = secMod.validateUploadedFileContent('.txt', Buffer.from('Rapport chantier epoxy', 'utf-8'));
    assert.equal(txt.valid, true);
  });

  it('rejects disguised executables, HTML/SVG scripts, empty files, and mismatched magic bytes', () => {
    const exeAsPdf = secMod.validateUploadedFileContent('.pdf', Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]));
    assert.equal(exeAsPdf.valid, false);

    const elfAsPng = secMod.validateUploadedFileContent('.png', Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02]));
    assert.equal(elfAsPng.valid, false);

    const htmlAsTxt = secMod.validateUploadedFileContent('.txt', Buffer.from('<!doctype html><script>alert(1)</script>'));
    assert.equal(htmlAsTxt.valid, false);

    const svgAsTxt = secMod.validateUploadedFileContent('.txt', Buffer.from('<svg onload="alert(1)"></svg>'));
    assert.equal(svgAsTxt.valid, false);

    const empty = secMod.validateUploadedFileContent('.pdf', Buffer.alloc(0));
    assert.equal(empty.valid, false);

    const fakePdf = secMod.validateUploadedFileContent('.pdf', Buffer.from('not really a pdf'));
    assert.equal(fakePdf.valid, false);

    const binaryTxt = secMod.validateUploadedFileContent('.txt', Buffer.from([0x41, 0x00, 0x42]));
    assert.equal(binaryTxt.valid, false);
  });

  it('sanitizes download filenames against CRLF, quotes, and traversal', () => {
    const cleaned = secMod.sanitizeFileName('../../secret\r\n"bad".pdf');
    assert.ok(!cleaned.includes('/') && !cleaned.includes('\\') && !cleaned.includes('\r') && !cleaned.includes('\n') && !cleaned.includes('"'));
    assert.ok(cleaned.endsWith('.pdf'));
    assert.equal(secMod.sanitizeFileName('devis chantier 2026.pdf'), 'devis chantier 2026.pdf');
    assert.equal(secMod.sanitizeFileName('   '), 'document');
  });

  it('compares secrets using timingSafeStringEqual', () => {
    assert.equal(secMod.timingSafeStringEqual('passphrase-123', 'passphrase-123'), true);
    assert.equal(secMod.timingSafeStringEqual('passphrase-123', 'passphrase-124'), false);
    assert.equal(secMod.timingSafeStringEqual('short', 'much-longer-value'), false);
  });

  it('enforces in-memory rate limits with 429 and Retry-After', () => {
    const limiter = secMod.createRateLimiter({ windowMs: 60_000, maxRequests: 2, message: 'Too many' });
    const makeRes = () => {
      const headers: Record<string, string> = {};
      let statusCode = 200;
      let payload: unknown = null;
      return {
        get statusCode() {
          return statusCode;
        },
        get headers() {
          return headers;
        },
        get payload() {
          return payload;
        },
        setHeader(k: string, v: string) {
          headers[k] = v;
        },
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(body: unknown) {
          payload = body;
          return this;
        },
      };
    };

    const req = { headers: {}, ip: '198.51.100.10', socket: { remoteAddress: '198.51.100.10' } } as unknown as express.Request;
    let passed = 0;
    const next = () => {
      passed += 1;
    };

    limiter(req, makeRes() as unknown as express.Response, next);
    limiter(req, makeRes() as unknown as express.Response, next);
    const blockedRes = makeRes();
    limiter(req, blockedRes as unknown as express.Response, next);

    assert.equal(passed, 2);
    assert.equal(blockedRes.statusCode, 429);
    assert.ok(blockedRes.headers['Retry-After']);
  });
});

describe('API auth, document lifecycle, safe deletions, and admin guards', () => {
  it('starts with an empty production workspace and only system notification rules', () => {
    const db = dbMod.getDb();
    const count = (table: string) => Number(
      (db.prepare(`SELECT COUNT(*) AS cnt FROM "${table}"`).get() as { cnt: number }).cnt
    );
    for (const table of ['users', 'partners', 'projects', 'activities', 'invoices', 'contracts', 'employees', 'assets', 'stock_products', 'tasks', 'calendar_events', 'documents', 'notifications']) {
      assert.equal(count(table), 0, `Expected ${table} to start empty`);
    }
    assert.equal(count('notification_rules'), 13);
    const settings = db.prepare('SELECT company_name, legal_form, tax_id, address, phone, email, currency FROM company_settings WHERE id = ?').get('default') as Record<string, string>;
    assert.equal(settings.company_name, '');
    assert.equal(settings.legal_form, '');
    assert.equal(settings.tax_id, '');
    assert.equal(settings.currency, 'DZD');
  });

  it('completes initial Owner setup, login, and password change', async () => {
    const status0 = await apiJson('GET', '/api/auth/status');
    assert.equal(status0.status, 200);
    assert.equal(status0.data.setupRequired, true);

    const setup = await apiJson('POST', '/api/auth/setup', {
      fullName: 'Direction Test',
      email: 'owner@test.dz',
      password: 'InitialPassword!1',
    });
    assert.equal(setup.status, 200);
    assert.ok(setup.data.token);
    const user = setup.data.user as { id: string };
    ownerUserId = user.id;

    // Second setup attempt must fail with 409
    const setupAgain = await apiJson('POST', '/api/auth/setup', { password: 'AnotherPassword!2' });
    assert.equal(setupAgain.status, 409);

    const login = await apiJson('POST', '/api/auth/login', {
      email: 'owner@test.dz',
      password: 'InitialPassword!1',
    });
    assert.equal(login.status, 200);
    authToken = String(login.data.token);

    // Bad login returns 401
    const badLogin = await apiJson('POST', '/api/auth/login', {
      email: 'owner@test.dz',
      password: 'WrongPassword',
    });
    assert.equal(badLogin.status, 401);

    // Change password and verify old password is rejected afterwards
    const changed = await apiJson(
      'POST',
      '/api/auth/change-password',
      {
        currentPassword: 'InitialPassword!1',
        newPassword: 'UpdatedPassword!2',
      },
      authToken
    );
    assert.equal(changed.status, 200);

    const oldLogin = await apiJson('POST', '/api/auth/login', {
      email: 'owner@test.dz',
      password: 'InitialPassword!1',
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await apiJson('POST', '/api/auth/login', {
      email: 'owner@test.dz',
      password: 'UpdatedPassword!2',
    });
    assert.equal(newLogin.status, 200);
    authToken = String(newLogin.data.token);
  });

  it('handles document upload via contentBase64, replacement, trash via isTrashed, and trash-first deletion', async () => {
    const upload = await apiJson(
      'POST',
      '/api/documents',
      {
        title: 'Fiche technique Epoxy',
        category: 'TECHNICAL_SHEET',
        fileName: 'epoxy-spec.pdf',
        mimeType: 'application/pdf',
        contentBase64: MINIMAL_PDF.toString('base64'),
        linkedType: 'GENERAL',
        accessLevel: 'COMPANY',
      },
      authToken
    );
    assert.equal(upload.status, 201);
    const docId = String(upload.data.id);
    assert.equal(upload.data.mimeType, 'application/pdf');

    // Reject disguised binary uploaded as PDF
    const badUpload = await apiJson(
      'POST',
      '/api/documents',
      {
        title: 'Faux PDF',
        category: 'OTHER',
        fileName: 'fake.pdf',
        contentBase64: Buffer.from('MZfake-executable').toString('base64'),
      },
      authToken
    );
    assert.equal(badUpload.status, 400);

    // Replace document version using canonical contentBase64
    const replace = await apiJson(
      'POST',
      `/api/documents/${docId}/replace`,
      {
        fileName: 'epoxy-spec-v2.pdf',
        contentBase64: MINIMAL_PDF_V2.toString('base64'),
        changeNote: 'Mise à jour fiche v2',
      },
      authToken
    );
    assert.equal(replace.status, 200);
    assert.equal(replace.data.version, 2);

    // Active delete must be refused with 409 (trash-first safety)
    const activeDelete = await apiJson('DELETE', `/api/documents/${docId}`, undefined, authToken);
    assert.equal(activeDelete.status, 409);

    // Move to trash with canonical isTrashed
    const trash = await apiJson('PATCH', `/api/documents/${docId}/trash`, { isTrashed: true }, authToken);
    assert.equal(trash.status, 200);
    assert.equal(trash.data.isTrashed, true);

    // Legacy restore alias { trashed: false } also works
    const restore = await apiJson('PATCH', `/api/documents/${docId}/trash`, { trashed: false }, authToken);
    assert.equal(restore.status, 200);
    assert.equal(restore.data.isTrashed, false);

    // Move to trash again and permanently delete
    await apiJson('PATCH', `/api/documents/${docId}/trash`, { isTrashed: true }, authToken);
    const deleted = await apiJson('DELETE', `/api/documents/${docId}`, undefined, authToken);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.data.deleted, true);
  });

  it('enforces safe delete guards for purchase orders, notifications, and admin users', async () => {
    const db = dbMod.getDb();
    const fixtureNow = new Date().toISOString();
    db.prepare(
      `INSERT INTO partners (id, kind, code, name, created_at) VALUES (?, 'SUPPLIER', ?, ?, ?)`
    ).run('it-supplier', 'IT-SUP-001', 'Integration Test Supplier', fixtureNow);
    db.prepare(
      `INSERT INTO stock_products (id, sku, name, category, unit, warehouse, available_qty, reserved_qty, min_qty, unit_cost_minor, consumption_per_m2, coats_default, supplier_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('it-product', 'IT-PROD-001', 'Integration Test Product', 'Test', 'unit', 'Test Warehouse', 10, 0, 1, 100, 0, 1, 'it-supplier');
    const supplier = db.prepare("SELECT id FROM partners WHERE id = 'it-supplier'").get() as { id: string };
    const product = db.prepare("SELECT id FROM stock_products WHERE id = 'it-product'").get() as { id: string };
    assert.ok(supplier && product);

    // Create PO (ORDERED) -> deletable
    const po = await apiJson(
      'POST',
      '/api/stock/purchase-orders',
      {
        supplierId: supplier.id,
        productId: product.id,
        quantity: 2,
        unitCostMinor: 500000,
        tvaRateBps: 1900,
        expectedDate: '2027-01-15',
      },
      authToken
    );
    assert.equal(po.status, 201);
    const poId = String(po.data.id);

    const poDel = await apiJson('DELETE', `/api/stock/purchase-orders/${poId}`, undefined, authToken);
    assert.equal(poDel.status, 200);

    // RECEIVED PO must be blocked with 409
    const receivedPo = db.prepare("SELECT id FROM purchase_orders WHERE status = 'RECEIVED' LIMIT 1").get() as
      | { id: string }
      | undefined;
    if (receivedPo) {
      const blocked = await apiJson('DELETE', `/api/stock/purchase-orders/${receivedPo.id}`, undefined, authToken);
      assert.equal(blocked.status, 409);
    }

    // Notification must be archived before deletion
    dbMod.createNotification({
      dedupeKey: `it-${Date.now()}`,
      title: 'Alert test',
      summary: 'Message de test',
      linkedModule: 'notifications',
      linkedId: 'test-it-1',
    });
    const notifRow = db.prepare('SELECT id FROM notifications ORDER BY created_at DESC LIMIT 1').get() as { id: string };
    const activeNotifDel = await apiJson('DELETE', `/api/notifications/${notifRow.id}`, undefined, authToken);
    assert.equal(activeNotifDel.status, 409);

    await apiJson('PATCH', `/api/notifications/${notifRow.id}`, { isArchived: true }, authToken);
    const archivedNotifDel = await apiJson('DELETE', `/api/notifications/${notifRow.id}`, undefined, authToken);
    assert.equal(archivedNotifDel.status, 200);

    // Owner/self cannot be deleted
    const selfDel = await apiJson('DELETE', `/api/admin/users/${ownerUserId}`, undefined, authToken);
    assert.equal(selfDel.status, 400);
  });

  it('creates full SQLite+uploads backups, detects tampering, restores safely, and blocks deleting last backup', async () => {
    const sentinelName = 'doc-sentinel_v1.pdf';
    const sentinelPath = path.join(dbMod.UPLOAD_DIR, sentinelName);
    fs.writeFileSync(sentinelPath, MINIMAL_PDF);

    const backup1 = await dbMod.createDatabaseBackup('test');
    assert.ok(backup1.uploadedFileCount >= 1);

    const verified1 = dbMod.verifyBackupIntegrity(backup1.fileName);
    assert.equal(verified1.valid, true);
    assert.equal(verified1.missingOrCorruptFiles.length, 0);

    // Deleting the sole remaining backup must throw
    assert.throws(() => dbMod.deleteBackup(backup1.fileName));

    // Delete live uploaded file and restore from backup1
    fs.unlinkSync(sentinelPath);
    assert.equal(fs.existsSync(sentinelPath), false);

    const restored = await dbMod.restoreFromBackup(backup1.fileName);
    assert.ok(restored.safetyBackup.includes('pre_restore_'));
    assert.equal(fs.existsSync(sentinelPath), true);
    assert.deepEqual(fs.readFileSync(sentinelPath), MINIMAL_PDF);

    // Tamper with mirrored file and confirm verifyBackupIntegrity flags it
    const mirroredSentinel = path.join(dbMod.BACKUP_DIR, `${backup1.fileName}.files`, sentinelName);
    fs.writeFileSync(mirroredSentinel, Buffer.from('corrupted'));
    const tampered = dbMod.verifyBackupIntegrity(backup1.fileName);
    assert.equal(tampered.valid, false);
    assert.ok(tampered.missingOrCorruptFiles.includes(sentinelName));

    // Now there are >= 2 backups (backup1 + pre_restore_*), deleting backup1 succeeds
    const del = dbMod.deleteBackup(backup1.fileName);
    assert.equal(del.deleted, true);
  });

  it('synchronizes Desktop ↔ Android clients with Idempotency-Key deduplication, RBAC isolation, and restart persistence', async () => {
    // 1. Separate Android companion session
    const mobileLogin = await apiJson('POST', '/api/auth/login', {
      email: 'owner@test.dz',
      password: 'UpdatedPassword!2',
      platform: 'ANDROID_COMPANION',
      deviceName: 'Pixel Test',
    });
    assert.equal(mobileLogin.status, 200);
    const mobileToken = String(mobileLogin.data.token);

    // 2. Desktop creates a task with Idempotency-Key; retry must NOT create a duplicate
    const taskKey = `desk-task-${Date.now()}`;
    const taskPayload = {
      title: 'Inspecter couche époxy zone B',
      assigneeId: ownerUserId,
      priority: 'HIGH',
      dueDate: '2027-01-20',
    };
    const t1 = await apiJson('POST', '/api/tasks', taskPayload, authToken, { 'Idempotency-Key': taskKey });
    const t2 = await apiJson('POST', '/api/tasks', taskPayload, authToken, { 'Idempotency-Key': taskKey });
    assert.equal(t1.status, 201);
    assert.equal(t2.status, 201);
    assert.equal(t1.data.id, t2.data.id);
    const taskId = String(t1.data.id);

    // 3. Android reads tasks & sees exact Desktop task, then updates status
    const mobileTasksRes = await fetch(`${baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${mobileToken}` },
    });
    assert.equal(mobileTasksRes.status, 200);
    const mobileTasks = (await mobileTasksRes.json()) as Array<{ id: string; status: string }>;
    assert.ok(mobileTasks.some((t) => t.id === taskId));

    const patchRes = await apiJson('PATCH', `/api/tasks/${taskId}`, { status: 'IN_PROGRESS' }, mobileToken);
    assert.equal(patchRes.status, 200);

    // 4. Android posts a note matching real Android payload ({ title, body, visibility }) and replays Idempotency-Key
    const noteKey = `android-note-${Date.now()}`;
    const notePayload = { title: 'Note chantier Android', body: 'Humidité conforme 3.8%', visibility: 'SHARED' };
    const n1 = await apiJson('POST', '/api/notes', notePayload, mobileToken, { 'Idempotency-Key': noteKey });
    const n2 = await apiJson('POST', '/api/notes', notePayload, mobileToken, { 'Idempotency-Key': noteKey });
    assert.equal(n1.status, 201);
    assert.equal(n2.status, 201);
    assert.equal(n1.data.id, n2.data.id);
    const noteId = String(n1.data.id);

    // 5. Simulate server restart (close & reopen SQLite from persistent dir)
    dbMod.closeAndResetDbForRestore();
    dbMod.getDb();

    // Desktop sees Android note and updated task after restart
    const deskNotesRes = await fetch(`${baseUrl}/api/notes`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const deskNotes = (await deskNotesRes.json()) as Array<{ id: string; body: string }>;
    assert.ok(deskNotes.some((n) => n.id === noteId && n.body === 'Humidité conforme 3.8%'));
    assert.equal(deskNotes.filter((n) => n.id === noteId).length, 1);

    const deskTasksRes = await fetch(`${baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const deskTasks = (await deskTasksRes.json()) as Array<{ id: string; status: string }>;
    const updatedTask = deskTasks.find((t) => t.id === taskId);
    assert.equal(updatedTask?.status, 'IN_PROGRESS');

    // Notifications endpoint must return a JSON array (matching fixed Android ApiClient)
    const notifRes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${mobileToken}` },
    });
    assert.equal(notifRes.status, 200);
    const notifList = await notifRes.json();
    assert.ok(Array.isArray(notifList));

    // 6. Verify RBAC consistency: EMPLOYEE cannot read finance, admin users, or RESTRICTED_HR docs
    const hrDoc = await apiJson(
      'POST',
      '/api/documents',
      {
        title: 'Contrat confidentiel RH',
        category: 'HR_RESTRICTED',
        fileName: 'hr-secret.pdf',
        contentBase64: MINIMAL_PDF.toString('base64'),
        accessLevel: 'RESTRICTED_HR',
      },
      authToken
    );
    assert.equal(hrDoc.status, 201);
    const hrDocId = String(hrDoc.data.id);

    const empEmail = 'employe.rbac@test.dz';
    const createdEmp = await apiJson(
      'POST',
      '/api/admin/users',
      {
        fullName: 'Agent Terrain',
        email: empEmail,
        role: 'EMPLOYEE',
        title: 'Applicateur',
        password: 'EmpPassword!1',
      },
      authToken
    );
    assert.equal(createdEmp.status, 201);

    const empLogin = await apiJson('POST', '/api/auth/login', {
      email: empEmail,
      password: 'EmpPassword!1',
      platform: 'ANDROID_COMPANION',
    });
    assert.equal(empLogin.status, 200);
    const empToken = String(empLogin.data.token);

    assert.equal((await apiJson('GET', '/api/finance/summary', undefined, empToken)).status, 403);
    assert.equal((await apiJson('GET', '/api/admin/overview', undefined, empToken)).status, 403);
    assert.equal((await apiJson('GET', `/api/documents/${hrDocId}/download`, undefined, empToken)).status, 403);

    // Clean up test records
    assert.equal((await apiJson('DELETE', `/api/notes/${noteId}`, undefined, authToken)).status, 200);
    assert.equal((await apiJson('DELETE', `/api/tasks/${taskId}`, undefined, authToken)).status, 200);
    await apiJson('PATCH', `/api/documents/${hrDocId}/trash`, { isTrashed: true }, authToken);
    assert.equal((await apiJson('DELETE', `/api/documents/${hrDocId}`, undefined, authToken)).status, 200);
  });
});
