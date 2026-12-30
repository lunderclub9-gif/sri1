import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import {
  ALGERIA_CASH_TVA_THRESHOLD_MINOR,
  LOCALIZATION_PACKS,
  evaluateAlgerianCashTvaRule,
} from '../../src/domain/localization';

// Set isolated temp data directory BEFORE dynamically importing db/routes.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rvt-consistency-'));
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.REVETEMENT_SESSION_SECRET = 'test-consistency-secret-must-be-at-least-32-chars';
delete process.env.REVETEMENT_OWNER_PASSCODE;

const { attachAuth } = await import('../auth');
const { closeAndResetDbForRestore, getDb } = await import('../db');
const { adminRouter } = await import('../routes/admin');
const { authRouter } = await import('../routes/auth');
const { companiesRouter } = await import('../routes/companies');
const { operationsRouter } = await import('../routes/operations');

function createTempApp() {
  fs.mkdirSync(path.join(tmpDir, 'backups'), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, 'uploads'), { recursive: true });
  closeAndResetDbForRestore();
  getDb();

  const app = express();
  app.use(express.json());
  app.use(attachAuth);
  app.use('/api/auth', authRouter);
  app.use('/api', adminRouter);
  app.use('/api', companiesRouter);
  app.use('/api', operationsRouter);

  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    cleanup: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          closeAndResetDbForRestore();
          fs.rmSync(tmpDir, { recursive: true, force: true });
          resolve();
        });
      }),
  };
}

test('localization registry keeps regulatory honesty (only DZ implemented pending CPA sign-off)', () => {
  const dz = LOCALIZATION_PACKS.find((p) => p.countryCode === 'DZ');
  assert.ok(dz);
  assert.equal(dz.status, 'IMPLEMENTED_PENDING_CPA_SIGNOFF');
  assert.equal(dz.defaultCurrency, 'DZD');
  assert.deepEqual(dz.standardRatesPct, [19, 9, 0]);
  assert.equal(dz.cashDeductibilityThresholdMajor, 1_000_000);

  const others = LOCALIZATION_PACKS.filter((p) => p.countryCode !== 'DZ');
  assert.ok(others.length >= 5);
  for (const pack of others) {
    assert.equal(pack.status, 'FRAMEWORK_ONLY', `${pack.countryCode} must remain FRAMEWORK_ONLY until legally implemented`);
  }
});

test('evaluateAlgerianCashTvaRule flags DZD cash payments strictly above 1,000,000 DA TTC', () => {
  const exactLimitCash = evaluateAlgerianCashTvaRule({
    amountTtcMinor: ALGERIA_CASH_TVA_THRESHOLD_MINOR,
    paymentMethod: 'CASH',
    currency: 'DZD',
  });
  assert.equal(exactLimitCash.deductibleAllowed, true);
  assert.equal(exactLimitCash.requiresReview, false);

  const overLimitCash = evaluateAlgerianCashTvaRule({
    amountTtcMinor: ALGERIA_CASH_TVA_THRESHOLD_MINOR + 100,
    paymentMethod: 'Espèces',
    currency: 'DZD',
  });
  assert.equal(overLimitCash.deductibleAllowed, false);
  assert.equal(overLimitCash.requiresReview, true);

  const overLimitBank = evaluateAlgerianCashTvaRule({
    amountTtcMinor: ALGERIA_CASH_TVA_THRESHOLD_MINOR + 500_000_00,
    paymentMethod: 'BANK_TRANSFER',
    currency: 'DZD',
  });
  assert.equal(overLimitBank.deductibleAllowed, true);

  const overLimitEur = evaluateAlgerianCashTvaRule({
    amountTtcMinor: ALGERIA_CASH_TVA_THRESHOLD_MINOR + 500_000_00,
    paymentMethod: 'CASH',
    currency: 'EUR',
  });
  assert.equal(overLimitEur.deductibleAllowed, true);
});

test('consistency check enforces RBAC and tenant isolation while detecting seeded anomalies', async () => {
  const { baseUrl, cleanup } = createTempApp();
  try {
    // Setup OWNER
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Owner Audit',
        email: 'audit-owner@revetement.test',
        password: 'StrongPassword#2026',
        deviceName: 'Web Test',
        platform: 'WEB',
      }),
    });
    assert.equal(setupRes.status, 200);
    const ownerAuth = (await setupRes.json()) as { token: string };
    const ownerHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ownerAuth.token}`,
    };

    // Unauthenticated call must fail with 401
    const unauthRes = await fetch(`${baseUrl}/api/admin/consistency-check`);
    assert.equal(unauthRes.status, 401);

    // Create EMPLOYEE who must be denied with 403
    const empCreateRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        fullName: 'Opérateur Test',
        email: 'operator@revetement.test',
        role: 'EMPLOYEE',
        title: 'Technicien',
        password: 'OperatorPassword#2026',
      }),
    });
    assert.equal(empCreateRes.status, 201);
    const empLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'operator@revetement.test', password: 'OperatorPassword#2026' }),
    });
    const empAuth = (await empLoginRes.json()) as { token: string };
    const empCheckRes = await fetch(`${baseUrl}/api/admin/consistency-check`, {
      headers: { Authorization: `Bearer ${empAuth.token}` },
    });
    assert.equal(empCheckRes.status, 403);

    // Create second company
    const cmpRes = await fetch(`${baseUrl}/api/companies`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'SARL Isolation Test',
        legalForm: 'SARL',
        taxRegime: 'REEL_TVA',
        currency: 'DZD',
        defaultTvaBps: 1900,
      }),
    });
    assert.equal(cmpRes.status, 201);
    const cmp2 = (await cmpRes.json()) as { id: string };

    // Seed anomalies strictly in default company via SQL
    const db = getDb();
    db.prepare(
      `INSERT INTO journal_entries
        (id, entry_number, entry_date, period_code, journal_code, reference, description, status, total_debit_minor, total_credit_minor, company_id, created_by, created_at)
       VALUES ('je-bad-1', 'OD-BAD-001', '2026-01-10', '2026-01', 'OD', 'REF', 'Test déséquilibré', 'POSTED', 10000, 9000, 'default', 'Tester', '2026-01-10T00:00:00Z')`
    ).run();
    db.prepare(
      `INSERT INTO stock_products
        (id, sku, name, category, unit, warehouse, available_qty, reserved_qty, min_qty, unit_cost_minor, consumption_per_m2, coats_default, company_id)
       VALUES ('prd-neg-1', 'NEG-001', 'Résine test', 'Résine', 'kg', 'Principal', -4, 0, 5, 10000, 0, 1, 'default')`
    ).run();
    db.prepare(
      `INSERT INTO expenses
        (id, reference, category, description, amount_ht_minor, tva_rate_bps, amount_tva_minor, amount_ttc_minor, expense_date, status, company_id, created_by)
       VALUES ('exp-big-1', 'DEP-BIG-001', 'Achats', 'Grosse dépense test', 100000000, 1900, 19000000, 119000000, '2026-01-15', 'APPROVED', 'default', 'Tester')`
    ).run();

    // Default company must flag the seeded anomalies
    const defCheckRes = await fetch(`${baseUrl}/api/admin/consistency-check`, { headers: ownerHeaders });
    assert.equal(defCheckRes.status, 200);
    const defReport = (await defCheckRes.json()) as {
      overallStatus: string;
      checks: Array<{ id: string; severity: string; count: number }>;
      localizationPacks: Array<{ countryCode: string; status: string }>;
    };
    assert.equal(defReport.overallStatus, 'CRITICAL');
    assert.equal(defReport.checks.find((c) => c.id === 'scf-balance')?.count, 1);
    assert.equal(defReport.checks.find((c) => c.id === 'stock-negative')?.count, 1);
    assert.equal(defReport.checks.find((c) => c.id === 'dz-g50-cash-review')?.count, 1);
    assert.equal(defReport.checks.find((c) => c.id === 'backup-recency')?.severity, 'CRITICAL');
    assert.ok(defReport.localizationPacks.some((p) => p.countryCode === 'DZ' && p.status === 'IMPLEMENTED_PENDING_CPA_SIGNOFF'));

    // Switch into second company — anomalies from 'default' must NOT leak
    const switchRes = await fetch(`${baseUrl}/api/companies/switch`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ companyId: cmp2.id }),
    });
    assert.equal(switchRes.status, 200);

    const cmp2CheckRes = await fetch(`${baseUrl}/api/admin/consistency-check`, { headers: ownerHeaders });
    assert.equal(cmp2CheckRes.status, 200);
    const cmp2Report = (await cmp2CheckRes.json()) as {
      companyId: string;
      checks: Array<{ id: string; severity: string; count: number }>;
    };
    assert.equal(cmp2Report.companyId, cmp2.id);
    assert.equal(cmp2Report.checks.find((c) => c.id === 'scf-balance')?.count, 0);
    assert.equal(cmp2Report.checks.find((c) => c.id === 'stock-negative')?.count, 0);
    assert.equal(cmp2Report.checks.find((c) => c.id === 'dz-g50-cash-review')?.count, 0);
  } finally {
    await cleanup();
  }
});

test('multi-company sequence counters isolate auto-generated references across tenants', async () => {
  const { baseUrl, cleanup } = createTempApp();
  try {
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Owner Seq',
        email: 'seq-owner@revetement.test',
        password: 'StrongPassword#2026',
        deviceName: 'Web Test',
        platform: 'WEB',
      }),
    });
    const ownerAuth = (await setupRes.json()) as { token: string };
    const ownerHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ownerAuth.token}`,
    };

    // Create record in default company
    const defExpRes = await fetch(`${baseUrl}/api/finance/expenses`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        category: 'Transport',
        description: 'Frais défaut',
        amountHtMinor: 500000,
        tvaRateBps: 1900,
        expenseDate: '2026-02-01',
      }),
    });
    assert.equal(defExpRes.status, 201);
    const defPrdRes = await fetch(`${baseUrl}/api/stock/products`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'Primaire Epoxy', category: 'Primaire', unit: 'kg', availableQty: 10 }),
    });
    assert.equal(defPrdRes.status, 201);
    const defEmpRes = await fetch(`${baseUrl}/api/hr/employees`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        fullName: 'Ali Défaut',
        roleTitle: 'Chef chantier',
        department: 'Production',
        contractType: 'CDI',
      }),
    });
    assert.equal(defEmpRes.status, 201);

    // Create second company and switch into it
    const cmpRes = await fetch(`${baseUrl}/api/companies`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'EURL Secondaire', currency: 'DZD', defaultTvaBps: 1900 }),
    });
    const cmp2 = (await cmpRes.json()) as { id: string };
    await fetch(`${baseUrl}/api/companies/switch`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ companyId: cmp2.id }),
    });

    const expectedTag = `${cmp2.id.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase()}-`;

    const c2ExpRes = await fetch(`${baseUrl}/api/finance/expenses`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        category: 'Transport',
        description: 'Frais secondaire',
        amountHtMinor: 300000,
        tvaRateBps: 1900,
        expenseDate: '2026-02-02',
      }),
    });
    assert.equal(c2ExpRes.status, 201);
    const c2PrdRes = await fetch(`${baseUrl}/api/stock/products`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'Durcisseur PU', category: 'Résine', unit: 'kg', availableQty: 5 }),
    });
    assert.equal(c2PrdRes.status, 201);
    const c2EmpRes = await fetch(`${baseUrl}/api/hr/employees`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        fullName: 'Karim Secondaire',
        roleTitle: 'Applicateur',
        department: 'Chantier',
        contractType: 'CDD',
      }),
    });
    assert.equal(c2EmpRes.status, 201);

    // Verify scoped sequences start at 001 with company tag (no cross-company count leakage)
    const db = getDb();
    const c2Exp = db.prepare('SELECT reference FROM expenses WHERE company_id = ?').get(cmp2.id) as { reference: string };
    const c2Prd = db.prepare('SELECT sku FROM stock_products WHERE company_id = ?').get(cmp2.id) as { sku: string };
    const c2Emp = db.prepare('SELECT employee_code FROM employees WHERE company_id = ?').get(cmp2.id) as { employee_code: string };

    assert.ok(c2Exp.reference.includes(`-${expectedTag}001`), `Expected scoped expense ref with ${expectedTag}001, got ${c2Exp.reference}`);
    assert.equal(c2Prd.sku, `PRD-${expectedTag}001`);
    assert.equal(c2Emp.employee_code, `EMP-${expectedTag}001`);
  } finally {
    await cleanup();
  }
});
