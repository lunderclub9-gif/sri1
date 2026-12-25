import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

// Strictly isolate SQLite DB, uploads, and backups in a disposable temp folder.
// Never touches workspace ./data/revetement.sqlite or production files.
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-clean-'));
process.env.REVETEMENT_DATA_DIR = tempRoot;
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const secMod = await import('../security');
const { runMonitoringChecks } = await import('../monitor');
const { authRouter } = await import('../routes/auth');
const { coreRouter } = await import('../routes/core');
const { operationsRouter } = await import('../routes/operations');
const { documentsRouter } = await import('../routes/documents');
const { contractsRouter } = await import('../routes/contracts');
const { adminRouter } = await import('../routes/admin');

let server: http.Server;
let baseUrl = '';
let ownerToken = '';
let ownerId = '';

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
  app.use(express.json({ limit: '5mb' }));
  app.use(authMod.attachAuth);
  app.use('/api/auth', authRouter);
  app.use('/api', coreRouter);
  app.use('/api', operationsRouter);
  app.use('/api', documentsRouter);
  app.use('/api', contractsRouter);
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
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('Clean production installation (zero demo data)', () => {
  it('initializes with zero business/demo records and keeps only neutral system defaults', () => {
    const db = dbMod.getDb();
    const businessTables = [
      'users',
      'sessions',
      'activities',
      'partners',
      'projects',
      'project_activities',
      'project_phases',
      'work_logs',
      'inspections',
      'bank_accounts',
      'invoices',
      'invoice_lines',
      'payments',
      'expenses',
      'stock_products',
      'stock_movements',
      'purchase_orders',
      'tasks',
      'task_comments',
      'calendar_events',
      'employees',
      'leave_requests',
      'assets',
      'maintenance_records',
      'contracts',
      'documents',
      'document_versions',
      'approvals',
      'notifications',
      'notes',
    ];
    for (const tbl of businessTables) {
      const cnt = Number((db.prepare(`SELECT COUNT(*) AS cnt FROM "${tbl}"`).get() as { cnt: number }).cnt);
      assert.equal(cnt, 0, `Table ${tbl} must start empty on a clean install`);
    }

    const company = db.prepare("SELECT * FROM company_settings WHERE id = 'default'").get() as Record<string, unknown>;
    assert.ok(company);
    assert.equal(company.company_name, '');
    assert.equal(company.currency, 'DZD');
    assert.equal(Number(company.default_tva_bps), 0, 'A clean install must not assume a statutory TVA rate');
    assert.equal(company.default_language, 'fr');

    const rulesCount = Number((db.prepare('SELECT COUNT(*) AS cnt FROM notification_rules').get() as { cnt: number }).cnt);
    assert.equal(rulesCount, 13, 'System monitoring rules must be preserved');

    const check = runMonitoringChecks();
    assert.equal(check.inserted, 0, 'Empty DB must not generate fake notifications');
  });

  it('activates real owner account, enforces auth, and supports admin password reset with session revocation', async () => {
    const status0 = await apiJson('GET', '/api/auth/status');
    assert.equal(status0.status, 200);
    assert.equal(status0.data.setupRequired, true);

    const setup = await apiJson('POST', '/api/auth/setup', {
      fullName: 'Direction Réelle',
      email: 'owner@entreprise.local',
      password: 'OwnerPassword#2026',
    });
    assert.equal(setup.status, 200);
    ownerToken = String(setup.data.token);
    ownerId = String((setup.data.user as { id: string }).id);

    // Second setup attempt must be blocked
    const dup = await apiJson('POST', '/api/auth/setup', {
      fullName: 'Rogue',
      email: 'rogue@entreprise.local',
      password: 'RoguePassword#2026',
    });
    assert.equal(dup.status, 409);

    // Create a real employee account
    const empCreate = await apiJson(
      'POST',
      '/api/admin/users',
      {
        fullName: 'Employé Terrain',
        email: 'emp@entreprise.local',
        role: 'EMPLOYEE',
        title: 'Technicien',
        password: 'InitialEmpPassword!1',
      },
      ownerToken
    );
    assert.equal(empCreate.status, 201);
    const empId = String(empCreate.data.id);

    // Employee logs in and holds an active session
    const empLogin1 = await apiJson('POST', '/api/auth/login', {
      email: 'emp@entreprise.local',
      password: 'InitialEmpPassword!1',
      platform: 'ANDROID_COMPANION',
    });
    assert.equal(empLogin1.status, 200);
    const empOldToken = String(empLogin1.data.token);

    // Admin resets employee password -> old session revoked, old password fails, new password works
    const reset = await apiJson(
      'POST',
      `/api/admin/users/${empId}/reset-password`,
      { newPassword: 'ResetEmpPassword!2' },
      ownerToken
    );
    assert.equal(reset.status, 200);

    const meAfterReset = await apiJson('GET', '/api/auth/me', undefined, empOldToken);
    assert.equal(meAfterReset.status, 401, 'Old session must be revoked after password reset');

    const oldPwLogin = await apiJson('POST', '/api/auth/login', {
      email: 'emp@entreprise.local',
      password: 'InitialEmpPassword!1',
    });
    assert.equal(oldPwLogin.status, 401);

    const newPwLogin = await apiJson('POST', '/api/auth/login', {
      email: 'emp@entreprise.local',
      password: 'ResetEmpPassword!2',
    });
    assert.equal(newPwLogin.status, 200);

    // Non-OWNER ADMIN cannot reset OWNER password
    const adminCreate = await apiJson(
      'POST',
      '/api/admin/users',
      {
        fullName: 'Admin Secondaire',
        email: 'admin2@entreprise.local',
        role: 'ADMIN',
        title: 'Administrateur',
        password: 'AdminPassword!1',
      },
      ownerToken
    );
    assert.equal(adminCreate.status, 201);
    const adminLogin = await apiJson('POST', '/api/auth/login', {
      email: 'admin2@entreprise.local',
      password: 'AdminPassword!1',
    });
    const blockedReset = await apiJson(
      'POST',
      `/api/admin/users/${ownerId}/reset-password`,
      { newPassword: 'HijackPassword!9' },
      String(adminLogin.data.token)
    );
    assert.equal(blockedReset.status, 403);
  });

  it('returns clean empty states across all ERP modules before real data is entered', async () => {
    const routes = [
      '/api/dashboard',
      '/api/projects',
      '/api/partners',
      '/api/activities',
      '/api/finance/summary',
      '/api/stock',
      '/api/hr',
      '/api/assets',
      '/api/contracts',
      '/api/documents',
      '/api/notifications',
      '/api/reports/analytics',
    ];
    for (const route of routes) {
      const res = await apiJson('GET', route, undefined, ownerToken);
      assert.equal(res.status, 200, `${route} must return 200 on an empty database`);
    }

    const fin = await apiJson('GET', '/api/finance/summary', undefined, ownerToken);
    assert.deepEqual(fin.data.invoices, []);
    assert.deepEqual(fin.data.payments, []);
    assert.deepEqual(fin.data.expenses, []);
    assert.deepEqual(fin.data.accounts, []);
  });

  it('supports clean -001 numbering, bank account CRUD with referential guard, and real financial workflow', async () => {
    const year = new Date().getUTCFullYear();

    // Real customer
    const cust = await apiJson(
      'POST',
      '/api/partners',
      { kind: 'CUSTOMER', name: 'Client Industriel Réel', sector: 'Industrie' },
      ownerToken
    );
    assert.equal(cust.status, 201);
    const customerId = String(cust.data.id);

    // Real industrial activity required to create a project
    const act = await apiJson(
      'POST',
      '/api/activities',
      { displayName: 'Résine époxy' },
      ownerToken
    );
    assert.equal(act.status, 201);
    const activityId = String(act.data.id);

    // Real project -> starts at CH-<year>-001 (no leftover +14 demo offset)
    const prj = await apiJson(
      'POST',
      '/api/projects',
      {
        name: 'Chantier Réel Test',
        customerId,
        siteAddress: 'Zone Industrielle',
        surfaceM2: 200,
        budgetMinor: 50000000,
        revenueMinor: 75000000,
        startDate: `${year}-01-10`,
        dueDate: `${year}-03-10`,
        activityIds: [activityId],
      },
      ownerToken
    );
    assert.equal(prj.status, 201);
    assert.equal(prj.data.reference, `CH-${year}-001`);

    // Real bank account + disposable cash account
    const bank = await apiJson(
      'POST',
      '/api/finance/accounts',
      { name: 'Banque Principale', kind: 'BANK', iban: '00200001000012345678', balanceMinor: 0 },
      ownerToken
    );
    assert.equal(bank.status, 201);
    const bankId = String(bank.data.id);

    const cash = await apiJson(
      'POST',
      '/api/finance/accounts',
      { name: 'Caisse Temporaire', kind: 'CASH', balanceMinor: 0 },
      ownerToken
    );
    assert.equal(cash.status, 201);
    const cashId = String(cash.data.id);

    // Real invoice -> starts at FAC-<year>-001 (no leftover +42 demo offset)
    const inv = await apiJson(
      'POST',
      '/api/finance/invoices',
      {
        type: 'INVOICE',
        customerId,
        projectId: String(prj.data.id),
        issueDate: `${year}-01-15`,
        dueDate: `${year}-02-15`,
        lines: [{ description: 'Revêtement époxy', quantity: 100, unit: 'm²', unitPriceMinor: 400000, tvaRateBps: 1900 }],
      },
      ownerToken
    );
    assert.equal(inv.status, 201);
    assert.equal(inv.data.number, `FAC-${year}-001`);
    assert.equal(inv.data.totalHtMinor, 40000000);
    assert.equal(inv.data.totalTvaMinor, 7600000);
    assert.equal(inv.data.totalTtcMinor, 47600000);

    // Record real payment -> updates bank account balance
    const pay = await apiJson(
      'POST',
      '/api/finance/payments',
      {
        invoiceId: String(inv.data.id),
        amountMinor: 20000000,
        paymentDate: `${year}-01-20`,
        method: 'BANK_TRANSFER',
        accountId: bankId,
        reference: 'VIR-001',
      },
      ownerToken
    );
    assert.equal(pay.status, 201);

    const finAfter = await apiJson('GET', '/api/finance/summary', undefined, ownerToken);
    const accountsAfter = finAfter.data.accounts as Array<{ id: string; balanceMinor: number }>;
    assert.equal(accountsAfter.find((a) => a.id === bankId)?.balanceMinor, 20000000);

    // Referential guard: cannot delete bank account referenced by payment
    const delBlocked = await apiJson('DELETE', `/api/finance/accounts/${bankId}`, undefined, ownerToken);
    assert.equal(delBlocked.status, 409);

    // Can delete unreferenced cash account
    const delCash = await apiJson('DELETE', `/api/finance/accounts/${cashId}`, undefined, ownerToken);
    assert.equal(delCash.status, 200);
  });
});
