import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-stability-'));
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

let server: http.Server;
let baseUrl = '';

async function apiJson(
  method: string,
  route: string,
  body?: unknown,
  token?: string
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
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
  return { status: res.status, data };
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

describe('Master stability, RBAC, PO hardening, and cross-platform auth', () => {
  let ownerToken = '';
  let ownerId = '';
  let adminToken = '';
  let employeeToken = '';
  let employeeId = '';
  let otherEmployeeId = '';
  let mgmtDocId = '';
  let mgmtVersionId = '';
  let companyDocId = '';

  it('reports setupRequired=true before Owner activation and enforces atomic one-time setup', async () => {
    const statusBefore = await apiJson('GET', '/api/auth/status');
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.data.setupRequired, true);
    assert.equal(statusBefore.data.authenticated, false);

    // Concurrent activation from Android and Windows: exactly one must succeed.
    const [androidAttempt, windowsAttempt] = await Promise.all([
      apiJson('POST', '/api/auth/setup', {
        fullName: 'Direction Principale',
        email: 'owner@revetement.test',
        password: 'StrongPassword123!',
        deviceName: 'Android Pixel',
        platform: 'ANDROID_COMPANION',
      }),
      apiJson('POST', '/api/auth/setup', {
        fullName: 'Autre Direction',
        email: 'attacker@revetement.test',
        password: 'StrongPassword456!',
        deviceName: 'PC Windows',
        platform: 'WINDOWS_ERP',
      }),
    ]);

    const statuses = [androidAttempt.status, windowsAttempt.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const winner = androidAttempt.status === 200 ? androidAttempt : windowsAttempt;
    const winnerEmail = (winner.data.user as Record<string, unknown>).email as string;
    const winnerPass = winnerEmail === 'owner@revetement.test' ? 'StrongPassword123!' : 'StrongPassword456!';
    ownerId = (winner.data.user as Record<string, unknown>).id as string;

    // Cross-platform login succeeds on the other client platform.
    const winLogin = await apiJson('POST', '/api/auth/login', {
      email: winnerEmail,
      password: winnerPass,
      deviceName: 'Poste Windows ERP',
      platform: 'WINDOWS_ERP',
    });
    assert.equal(winLogin.status, 200);
    ownerToken = winLogin.data.token as string;
    assert.ok(ownerToken);

    const statusAfter = await apiJson('GET', '/api/auth/status', undefined, ownerToken);
    assert.equal(statusAfter.status, 200);
    assert.equal(statusAfter.data.setupRequired, false);
    assert.equal(statusAfter.data.authenticated, true);
  });

  it('keeps POST /api/auth/recover honest without claiming email delivery or leaking accounts', async () => {
    const known = await apiJson('POST', '/api/auth/recover', { email: 'owner@revetement.test' });
    const unknown = await apiJson('POST', '/api/auth/recover', { email: 'nobody@revetement.test' });
    assert.equal(known.status, 200);
    assert.equal(unknown.status, 200);
    assert.equal(known.data.message, unknown.data.message);
    assert.match(String(known.data.message), /aucun e-mail automatique/i);
    assert.match(String(known.data.message), /administrateur/i);
  });

  it('creates ADMIN and EMPLOYEE accounts and prevents ADMIN from toggling OWNER', async () => {
    const createAdmin = await apiJson(
      'POST',
      '/api/admin/users',
      {
        fullName: 'Admin Système',
        email: 'admin@revetement.test',
        role: 'ADMIN',
        password: 'AdminPassword123!',
        title: 'Administrateur',
      },
      ownerToken
    );
    assert.equal(createAdmin.status, 201);

    const createEmp1 = await apiJson(
      'POST',
      '/api/admin/users',
      {
        fullName: 'Employé Chantier',
        email: 'emp1@revetement.test',
        role: 'EMPLOYEE',
        password: 'EmpPassword123!',
        title: 'Applicateur',
      },
      ownerToken
    );
    assert.equal(createEmp1.status, 201);
    employeeId = createEmp1.data.id as string;

    const createEmp2 = await apiJson(
      'POST',
      '/api/admin/users',
      {
        fullName: 'Autre Employé',
        email: 'emp2@revetement.test',
        role: 'EMPLOYEE',
        password: 'EmpPassword456!',
        title: 'Peintre',
      },
      ownerToken
    );
    assert.equal(createEmp2.status, 201);
    otherEmployeeId = createEmp2.data.id as string;

    const adminLogin = await apiJson('POST', '/api/auth/login', {
      email: 'admin@revetement.test',
      password: 'AdminPassword123!',
      platform: 'WEB',
    });
    assert.equal(adminLogin.status, 200);
    adminToken = adminLogin.data.token as string;

    const empLogin = await apiJson('POST', '/api/auth/login', {
      email: 'emp1@revetement.test',
      password: 'EmpPassword123!',
      platform: 'ANDROID_COMPANION',
    });
    assert.equal(empLogin.status, 200);
    employeeToken = empLogin.data.token as string;

    const toggleOwnerByAdmin = await apiJson('PATCH', `/api/admin/users/${ownerId}/toggle`, {}, adminToken);
    assert.equal(toggleOwnerByAdmin.status, 403);
  });

  it('enforces MANAGEMENT document access restrictions across all document endpoints and /api/search', async () => {
    const mgmtUpload = await apiJson(
      'POST',
      '/api/documents',
      {
        title: 'Rapport Direction Confidential',
        category: 'OTHER',
        fileName: 'rapport-direction.pdf',
        mimeType: 'application/pdf',
        contentBase64: MINIMAL_PDF.toString('base64'),
        accessLevel: 'MANAGEMENT',
      },
      ownerToken
    );
    assert.equal(mgmtUpload.status, 201);
    mgmtDocId = mgmtUpload.data.id as string;

    const companyUpload = await apiJson(
      'POST',
      '/api/documents',
      {
        title: 'Fiche Sécurité Chantier',
        category: 'OTHER',
        fileName: 'securite-chantier.pdf',
        mimeType: 'application/pdf',
        contentBase64: MINIMAL_PDF.toString('base64'),
        accessLevel: 'COMPANY',
      },
      ownerToken
    );
    assert.equal(companyUpload.status, 201);
    companyDocId = companyUpload.data.id as string;

    const replaceOwner = await apiJson(
      'POST',
      `/api/documents/${mgmtDocId}/replace`,
      {
        fileName: 'rapport-direction-v2.pdf',
        mimeType: 'application/pdf',
        contentBase64: MINIMAL_PDF.toString('base64'),
        changeNote: 'Version révisée',
      },
      ownerToken
    );
    assert.equal(replaceOwner.status, 200);

    const versionsOwner = await apiJson('GET', `/api/documents/${mgmtDocId}/versions`, undefined, ownerToken);
    assert.equal(versionsOwner.status, 200);
    const vList = versionsOwner.data as unknown as Array<Record<string, unknown>>;
    assert.ok(Array.isArray(vList) && vList.length >= 1);
    mgmtVersionId = vList[0].id as string;

    // EMPLOYEE cannot list, search, download, version, patch, replace, trash, delete, or create MANAGEMENT docs.
    const listEmp = await apiJson('GET', '/api/documents', undefined, employeeToken);
    assert.equal(listEmp.status, 200);
    const docsEmp = listEmp.data as unknown as Array<Record<string, unknown>>;
    assert.ok(Array.isArray(docsEmp));
    assert.ok(docsEmp.every((d) => d.id !== mgmtDocId));
    assert.ok(docsEmp.some((d) => d.id === companyDocId));

    const searchEmp = await apiJson('GET', '/api/search?q=Rapport', undefined, employeeToken);
    assert.equal(searchEmp.status, 200);
    const searchResults = (searchEmp.data.results as Array<Record<string, unknown>>) || [];
    assert.ok(searchResults.every((r) => r.id !== mgmtDocId));

    const dlEmp = await fetch(`${baseUrl}/api/documents/${mgmtDocId}/download`, {
      headers: { Authorization: `Bearer ${employeeToken}` },
    });
    assert.equal(dlEmp.status, 403);

    const verEmp = await apiJson('GET', `/api/documents/${mgmtDocId}/versions`, undefined, employeeToken);
    assert.equal(verEmp.status, 403);

    const verDlEmp = await fetch(`${baseUrl}/api/documents/${mgmtDocId}/versions/${mgmtVersionId}/download`, {
      headers: { Authorization: `Bearer ${employeeToken}` },
    });
    assert.equal(verDlEmp.status, 403);

    const patchEmp = await apiJson('PATCH', `/api/documents/${mgmtDocId}`, { title: 'Tampered' }, employeeToken);
    assert.equal(patchEmp.status, 403);

    const replaceEmp = await apiJson(
      'POST',
      `/api/documents/${mgmtDocId}/replace`,
      {
        fileName: 'tampered.pdf',
        mimeType: 'application/pdf',
        contentBase64: MINIMAL_PDF.toString('base64'),
      },
      employeeToken
    );
    assert.equal(replaceEmp.status, 403);

    const trashEmp = await apiJson('PATCH', `/api/documents/${mgmtDocId}/trash`, { trashed: true }, employeeToken);
    assert.equal(trashEmp.status, 403);

    const delEmp = await apiJson('DELETE', `/api/documents/${mgmtDocId}`, undefined, employeeToken);
    assert.equal(delEmp.status, 403);
  });

  it('scopes /api/search tasks to assignee for EMPLOYEE and respects module permissions', async () => {
    const t1 = await apiJson(
      'POST',
      '/api/tasks',
      {
        title: 'PeintureAlpha Perso',
        assigneeId: employeeId,
        priority: 'MEDIUM',
        dueDate: '2026-12-30',
      },
      ownerToken
    );
    assert.equal(t1.status, 201);

    const t2 = await apiJson(
      'POST',
      '/api/tasks',
      {
        title: 'PeintureAlpha Autre',
        assigneeId: otherEmployeeId,
        priority: 'MEDIUM',
        dueDate: '2026-12-30',
      },
      ownerToken
    );
    assert.equal(t2.status, 201);

    const searchEmp = await apiJson('GET', '/api/search?q=PeintureAlpha', undefined, employeeToken);
    assert.equal(searchEmp.status, 200);
    const items = (searchEmp.data.results as Array<Record<string, unknown>>) || [];
    assert.ok(items.some((i) => i.title === 'PeintureAlpha Perso'));
    assert.ok(items.every((i) => i.title !== 'PeintureAlpha Autre'));
  });

  it('rejects reusing current password in change-password and revokes other sessions', async () => {
    const empSession1 = await apiJson('POST', '/api/auth/login', {
      email: 'emp2@revetement.test',
      password: 'EmpPassword456!',
      deviceName: 'Appareil A',
      platform: 'ANDROID_COMPANION',
    });
    const empSession2 = await apiJson('POST', '/api/auth/login', {
      email: 'emp2@revetement.test',
      password: 'EmpPassword456!',
      deviceName: 'Appareil B',
      platform: 'WEB',
    });
    assert.equal(empSession1.status, 200);
    assert.equal(empSession2.status, 200);
    const tokA = empSession1.data.token as string;
    const tokB = empSession2.data.token as string;

    const reuseRes = await apiJson(
      'POST',
      '/api/auth/change-password',
      { currentPassword: 'EmpPassword456!', newPassword: 'EmpPassword456!' },
      tokA
    );
    assert.equal(reuseRes.status, 400);

    const changeRes = await apiJson(
      'POST',
      '/api/auth/change-password',
      { currentPassword: 'EmpPassword456!', newPassword: 'NewEmpPassword789!' },
      tokA
    );
    assert.equal(changeRes.status, 200);

    const meA = await apiJson('GET', '/api/auth/me', undefined, tokA);
    assert.equal(meA.status, 200);

    const meB = await apiJson('GET', '/api/auth/me', undefined, tokB);
    assert.equal(meB.status, 401);
  });

  it('validates purchase order receipt atomically and merges duplicate lines', async () => {
    const prodRes = await apiJson(
      'POST',
      '/api/stock/products',
      {
        sku: 'PNT-001',
        name: 'Peinture Acrylique Satinée',
        category: 'Peinture',
        unit: 'POT',
        availableQty: 10,
        reservedQty: 0,
        reorderLevel: 5,
        unitCostMinor: 250000,
      },
      ownerToken
    );
    assert.equal(prodRes.status, 201);
    const prodId = prodRes.data.id as string;

    const db = dbMod.getDb();
    const today = '2026-12-23';
    const supRes = await apiJson(
      'POST',
      '/api/partners',
      {
        kind: 'SUPPLIER',
        name: 'Fournisseur Peinture Test',
        contactName: 'Service Commandes',
        email: 'orders@supplier.test',
        phone: '+213550000001',
        address: 'Alger',
      },
      ownerToken
    );
    assert.equal(supRes.status, 201);
    const supplierId = supRes.data.id as string;

    const insertPo = (id: string, num: string, itemsJson: string) => {
      db.prepare(
        `INSERT INTO purchase_orders (id, number, supplier_id, project_id, status, total_ht_minor, total_tva_minor, total_ttc_minor, order_date, expected_date, items_summary, items_json)
         VALUES (?, ?, ?, NULL, 'ORDERED', 420000, 79800, 499800, ?, ?, 'Test articles', ?)`
      ).run(id, num, supplierId, today, today, itemsJson);
    };

    insertPo('po-bad-json', 'BC-BAD', '{not-valid-json');
    insertPo('po-neg-qty', 'BC-NEG', JSON.stringify([{ productId: prodId, quantity: -2 }]));
    insertPo('po-zero-qty', 'BC-ZERO', JSON.stringify([{ productId: prodId, quantity: 0 }]));
    insertPo(
      'po-missing-prod',
      'BC-MISS',
      JSON.stringify([
        { productId: prodId, quantity: 5 },
        { productId: 'prod-does-not-exist', quantity: 3 },
      ])
    );
    insertPo(
      'po-dup-valid',
      'BC-DUP',
      JSON.stringify([
        { productId: prodId, quantity: 4 },
        { productId: prodId, quantity: 6 },
      ])
    );

    assert.equal((await apiJson('POST', '/api/stock/purchase-orders/po-bad-json/receive', {}, ownerToken)).status, 400);
    assert.equal((await apiJson('POST', '/api/stock/purchase-orders/po-neg-qty/receive', {}, ownerToken)).status, 400);
    assert.equal((await apiJson('POST', '/api/stock/purchase-orders/po-zero-qty/receive', {}, ownerToken)).status, 400);
    assert.equal((await apiJson('POST', '/api/stock/purchase-orders/po-missing-prod/receive', {}, ownerToken)).status, 400);

    // Ensure full rollback: stock must still be 10 after all failed receipts.
    const qtyAfterFailures = db.prepare('SELECT available_qty FROM stock_products WHERE id = ?').get(prodId) as { available_qty: number };
    assert.equal(qtyAfterFailures.available_qty, 10);

    // Valid PO with duplicate lines adds 4 + 6 = 10 deterministically, and second call returns 409.
    const okReceive = await apiJson('POST', '/api/stock/purchase-orders/po-dup-valid/receive', {}, ownerToken);
    assert.equal(okReceive.status, 200);
    const qtyAfterValid = db.prepare('SELECT available_qty FROM stock_products WHERE id = ?').get(prodId) as { available_qty: number };
    assert.equal(qtyAfterValid.available_qty, 20);

    const dupReceive = await apiJson('POST', '/api/stock/purchase-orders/po-dup-valid/receive', {}, ownerToken);
    assert.equal(dupReceive.status, 409);
  });

  it('creates idempotent SQLite indexes and throttles session last_active_at updates', async () => {
    // Reopening the database must re-run schema creation cleanly and idempotently.
    dbMod.closeAndResetDbForRestore();
    const db = dbMod.getDb();

    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'")
      .all() as Array<{ name: string }>;
    const names = new Set(indexes.map((i) => i.name));
    assert.ok(names.has('idx_sessions_user_last_active'));
    assert.ok(names.has('idx_tasks_assignee_status_due'));
    assert.ok(names.has('idx_documents_trashed_access'));
    assert.ok(names.has('idx_invoices_status_due'));
    assert.ok(names.has('idx_stock_movements_product_created'));
    assert.ok(indexes.length >= 17);

    const plan = db
      .prepare("EXPLAIN QUERY PLAN SELECT * FROM documents WHERE is_trashed = 0 AND access_level = 'COMPANY'")
      .all() as Array<{ detail: string }>;
    assert.ok(plan.some((p) => p.detail.includes('idx_documents_trashed_access')));

    // Fresh session last_active_at should NOT be rewritten on an immediate request.
    const me1 = await apiJson('GET', '/api/auth/me', undefined, ownerToken);
    assert.equal(me1.status, 200);
    const sessRowBefore = db
      .prepare('SELECT id, last_active_at FROM sessions WHERE user_id = ? ORDER BY last_active_at DESC LIMIT 1')
      .get(ownerId) as { id: string; last_active_at: string };

    await new Promise((r) => setTimeout(r, 20));
    await apiJson('GET', '/api/auth/me', undefined, ownerToken);
    const sessRowUnchanged = db
      .prepare('SELECT last_active_at FROM sessions WHERE id = ?')
      .get(sessRowBefore.id) as { last_active_at: string };
    assert.equal(sessRowUnchanged.last_active_at, sessRowBefore.last_active_at);

    // Backdating last_active_at by 10 minutes must trigger a throttled refresh.
    const staleIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    db.prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?').run(staleIso, sessRowBefore.id);
    await apiJson('GET', '/api/auth/me', undefined, ownerToken);
    const sessRowUpdated = db
      .prepare('SELECT last_active_at FROM sessions WHERE id = ?')
      .get(sessRowBefore.id) as { last_active_at: string };
    assert.notEqual(sessRowUpdated.last_active_at, staleIso);
  });

  it('serves only commercial French guides and strips engineering/Supabase metadata from admin APIs', async () => {
    const empDocs = await apiJson('GET', '/api/admin/docs', undefined, employeeToken);
    assert.equal(empDocs.status, 403);
    const empDiag = await apiJson('GET', '/api/admin/diagnostics', undefined, employeeToken);
    assert.equal(empDiag.status, 403);

    const docsRes = await apiJson('GET', '/api/admin/docs', undefined, ownerToken);
    assert.equal(docsRes.status, 200);
    const list = docsRes.data as unknown as Array<{ id: string; title: string }>;
    assert.deepEqual(
      list.map((d) => d.id),
      ['user_fr', 'admin_fr', 'backup_fr']
    );

    // Internal engineering docs in /docs must never be served through the commercial API.
    for (const blocked of ['architecture', 'traceability', 'windows_fr', 'backup']) {
      const blockedRes = await apiJson('GET', `/api/admin/docs/${blocked}`, undefined, ownerToken);
      assert.equal(blockedRes.status, 404);
    }

    for (const entry of list) {
      const detail = await apiJson('GET', `/api/admin/docs/${entry.id}`, undefined, ownerToken);
      assert.equal(detail.status, 200);
      const serialized = JSON.stringify(detail.data).toLowerCase();
      assert.ok(!serialized.includes('supabase'));
      assert.ok(!serialized.includes('node:sqlite'));
      assert.ok(!serialized.includes('pragma'));
      assert.ok(!serialized.includes('.ps1'));
      assert.ok(!serialized.includes('v1.1'));
    }

    const diagRes = await apiJson('GET', '/api/admin/diagnostics', undefined, ownerToken);
    assert.equal(diagRes.status, 200);
    assert.equal(diagRes.data.status, 'ok');
    assert.equal('supabaseEnvConfigured' in diagRes.data, false);
    assert.equal('trustProxyMode' in diagRes.data, false);
    assert.equal('nodeVersion' in diagRes.data, false);
    assert.equal('platform' in diagRes.data, false);
  });
});
