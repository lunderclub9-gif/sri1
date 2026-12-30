import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';

// Set isolated temp data directory BEFORE dynamically importing db/routes.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rvt-hardening-'));
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.REVETEMENT_SESSION_SECRET = 'test-hardening-secret-must-be-at-least-32-chars';
delete process.env.REVETEMENT_OWNER_PASSCODE;

const { attachAuth } = await import('../auth');
const {
  BACKUP_DIR,
  DB_PATH,
  UNIQUE_CONSTRAINT_CLASSIFICATION,
  closeAndResetDbForRestore,
  createNotification,
  getDb,
} = await import('../db');
const { runMonitoringChecks } = await import('../monitor');
const { accountingRouter } = await import('../routes/accounting');
const { adminRouter } = await import('../routes/admin');
const { authRouter } = await import('../routes/auth');
const { companiesRouter } = await import('../routes/companies');
const { contractsRouter } = await import('../routes/contracts');
const { coreRouter } = await import('../routes/core');
const { operationsRouter } = await import('../routes/operations');
const { payrollRouter } = await import('../routes/payroll');
const { syncRouter } = await import('../routes/sync');
const { taxRouter } = await import('../routes/tax');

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
  app.use('/api', accountingRouter);
  app.use('/api', contractsRouter);
  app.use('/api', coreRouter);
  app.use('/api', operationsRouter);
  app.use('/api', payrollRouter);
  app.use('/api', syncRouter);
  app.use('/api', taxRouter);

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

async function setupOwner(baseUrl: string) {
  const res = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Directeur Audit',
      email: 'director@revetement-audit.test',
      password: 'StrongPassword#2026',
      deviceName: 'Web Test',
      platform: 'WEB',
    }),
  });
  assert.equal(res.status, 200);
  const data = (await res.json()) as { token: string };
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${data.token}`,
  };
}

test('composite per-company UNIQUE migration preserves populated legacy data, writes snapshot, and passes FK check', () => {
  fs.mkdirSync(path.join(tmpDir, 'backups'), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, 'uploads'), { recursive: true });
  closeAndResetDbForRestore();

  // Seed a legacy-schema SQLite DB on disk with single-column UNIQUE constraints and historical records
  const legacyDb = new DatabaseSync(DB_PATH, { enableForeignKeyConstraints: true });
  legacyDb.exec(`
    CREATE TABLE company_settings (
      id TEXT PRIMARY KEY, company_name TEXT NOT NULL, legal_form TEXT NOT NULL, tax_id TEXT NOT NULL,
      address TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'DZD',
      default_tva_bps INTEGER NOT NULL DEFAULT 0, default_language TEXT NOT NULL DEFAULT 'fr',
      offline_note_drafts INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL
    );
    INSERT INTO company_settings VALUES ('default','SARL Legacy','SARL','NIF123','Alger','0555','a@b.dz','DZD',1900,'fr',1,'2025-01-01T00:00:00Z');
    CREATE TABLE users (
      id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, full_name TEXT NOT NULL, role TEXT NOT NULL,
      title TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', avatar_initials TEXT NOT NULL,
      password_salt TEXT, password_hash TEXT, is_active INTEGER NOT NULL DEFAULT 1, last_login_at TEXT, created_at TEXT NOT NULL
    );
    INSERT INTO users (id,email,full_name,role,title,avatar_initials,created_at)
      VALUES ('u1','legacy@test.dz','Legacy Owner','OWNER','DG','LO','2025-01-01T00:00:00Z');
    CREATE TABLE partners (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('CUSTOMER','SUPPLIER')),
      code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, sector TEXT NOT NULL DEFAULT '', contact_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
      tax_id TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', is_archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    INSERT INTO partners VALUES ('p1','CUSTOMER','CL-001','Client Historique','','','','','','','',0,'2025-01-01T00:00:00Z');
    CREATE TABLE projects (
      id TEXT PRIMARY KEY, reference TEXT UNIQUE NOT NULL, name TEXT NOT NULL, customer_id TEXT NOT NULL,
      site_address TEXT NOT NULL, substrate TEXT NOT NULL DEFAULT 'Béton', surface_m2 REAL NOT NULL DEFAULT 0,
      manager_id TEXT NOT NULL, status TEXT NOT NULL, progress_percent INTEGER NOT NULL DEFAULT 0,
      budget_minor INTEGER NOT NULL DEFAULT 0, actual_cost_minor INTEGER NOT NULL DEFAULT 0, revenue_minor INTEGER NOT NULL DEFAULT 0,
      start_date TEXT NOT NULL, due_date TEXT NOT NULL, cover_image TEXT, notes TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES partners(id), FOREIGN KEY (manager_id) REFERENCES users(id)
    );
    INSERT INTO projects VALUES ('prj1','CH-2025-001','Chantier Legacy','p1','Alger','Béton',500,'u1','ACTIVE',40,100000,20000,150000,'2025-01-01','2025-06-01',NULL,'','2025-01-01T00:00:00Z');
    CREATE TABLE accounting_periods (
      code TEXT PRIMARY KEY, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('OPEN','CLOSED')) DEFAULT 'OPEN',
      company_id TEXT NOT NULL DEFAULT 'default', closed_at TEXT, closed_by TEXT
    );
    INSERT INTO accounting_periods VALUES ('2025-01','2025-01-01','2025-01-31','CLOSED','default','2025-02-01T00:00:00Z','Legacy Owner');
    CREATE TABLE backup_records (
      file_name TEXT PRIMARY KEY, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL
    );
  `);
  legacyDb.close();

  // Opening via getDb() triggers additive column upgrades + composite UNIQUE migration + auto pre-migration snapshot
  const migrated = getDb();
  const prj = migrated.prepare('SELECT reference, name, company_id FROM projects WHERE id = ?').get('prj1') as { reference: string; name: string; company_id: string };
  assert.equal(prj.reference, 'CH-2025-001');
  assert.equal(prj.company_id, 'default');

  const fk = migrated.prepare('PRAGMA foreign_key_check;').all();
  assert.equal(fk.length, 0, 'Expected zero foreign key violations after migration');

  // Verify accounting_periods now has composite PRIMARY KEY (company_id, code)
  const pkCols = (migrated.prepare('PRAGMA table_info(accounting_periods)').all() as Array<{ name: string; pk: number }>)
    .filter((c) => Number(c.pk) > 0)
    .map((c) => c.name);
  assert.ok(pkCols.includes('company_id') && pkCols.includes('code'), `Expected composite PK on accounting_periods, got ${pkCols.join(',')}`);

  // Verify pre-migration backup snapshot was created on disk
  const backups = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('revetement_pre_migration_mt_'));
  assert.ok(backups.length >= 1, 'Expected automatic pre-migration snapshot');

  // Verify explicit constraint classification exists
  assert.ok(UNIQUE_CONSTRAINT_CLASSIFICATION.perCompany.includes('invoices(company_id, number)'));
  assert.ok(UNIQUE_CONSTRAINT_CLASSIFICATION.global.some((g) => g.startsWith('users.email')));

  closeAndResetDbForRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('adversarial multi-tenant isolation: composite codes, notifications, monitor, sync assets, and period closing', async () => {
  const { baseUrl, cleanup } = createTempApp();
  try {
    const headers = await setupOwner(baseUrl);

    // Create Company B
    const cmpRes = await fetch(`${baseUrl}/api/companies`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'EURL Société B', currency: 'DZD', defaultTvaBps: 1900 }),
    });
    assert.equal(cmpRes.status, 201);
    const cmpB = (await cmpRes.json()) as { id: string };

    // In Company A ('default'): create SKU, asset, contract, notification, and close period 2026-01
    const skuARes = await fetch(`${baseUrl}/api/stock/products`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sku: 'SAME-SKU-01', name: 'Résine A', category: 'Résine', unit: 'kg', availableQty: 20 }),
    });
    assert.equal(skuARes.status, 201);

    const dupSkuARes = await fetch(`${baseUrl}/api/stock/products`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sku: 'SAME-SKU-01', name: 'Résine A Doublon', category: 'Résine', unit: 'kg', availableQty: 1 }),
    });
    assert.equal(dupSkuARes.status, 409, 'Same company MUST reject duplicate SKU');

    const assetARes = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: 'VEH-SAME', name: 'Camion A', kind: 'VEHICLE', category: 'Transport', conditionState: 'GOOD', nextMaintenanceDate: '2027-01-01' }),
    });
    assert.equal(assetARes.status, 201);

    const ctrARes = await fetch(`${baseUrl}/api/contracts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ reference: 'CTR-SAME-1', title: 'Contrat A', kind: 'CLIENT_CONTRACT', startDate: '2026-01-01', endDate: '2026-12-31' }),
    });
    assert.equal(ctrARes.status, 201);

    const closeARes = await fetch(`${baseUrl}/api/accounting/periods/2026-01/close`, { method: 'POST', headers });
    assert.equal(closeARes.status, 200);

    // Seed sensitive notification in Company A directly
    createNotification({
      companyId: 'default',
      dedupeKey: 'SHARED-ALERT-KEY',
      recipientRole: 'ALL',
      title: 'Alerte Confidentielle Société A',
      summary: 'Détail financier interne Société A',
      priority: 'URGENT',
      linkedModule: 'finance',
    });

    const notifsARes = await fetch(`${baseUrl}/api/notifications`, { headers });
    const notifsA = (await notifsARes.json()) as Array<{ id: string; title: string }>;
    const secretNotif = notifsA.find((n) => n.title === 'Alerte Confidentielle Société A');
    assert.ok(secretNotif);

    // Switch to Company B
    await fetch(`${baseUrl}/api/companies/switch`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ companyId: cmpB.id }),
    });

    // Company B can reuse the EXACT SAME SKU, asset code, and contract reference!
    const skuBRes = await fetch(`${baseUrl}/api/stock/products`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sku: 'SAME-SKU-01', name: 'Résine B', category: 'Résine', unit: 'kg', availableQty: 50 }),
    });
    assert.equal(skuBRes.status, 201, 'Company B must be allowed to use SAME-SKU-01');

    const assetBRes = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: 'VEH-SAME', name: 'Camion B', kind: 'VEHICLE', category: 'Transport', conditionState: 'GOOD', nextMaintenanceDate: '2027-01-01' }),
    });
    assert.equal(assetBRes.status, 201, 'Company B must be allowed to use VEH-SAME');

    const ctrBRes = await fetch(`${baseUrl}/api/contracts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ reference: 'CTR-SAME-1', title: 'Contrat B', kind: 'CLIENT_CONTRACT', startDate: '2026-01-01', endDate: '2026-12-31' }),
    });
    assert.equal(ctrBRes.status, 201, 'Company B must be allowed to use CTR-SAME-1');

    // Company B sync pull must expose Company B's OWN asset (not empty and not Company A's!)
    const pullBRes = await fetch(`${baseUrl}/api/sync/pull`, { headers });
    assert.equal(pullBRes.status, 200);
    const pullB = (await pullBRes.json()) as { changes: { assets: Array<{ name: string }> } };
    assert.deepEqual(pullB.changes.assets.map((a) => a.name), ['Camion B']);

    // Company B period 2026-01 MUST still be OPEN independently of Company A!
    const periodsBRes = await fetch(`${baseUrl}/api/accounting/periods`, { headers });
    const periodsB = (await periodsBRes.json()) as Array<{ code: string; status: string }>;
    const p202601B = periodsB.find((p) => p.code === '2026-01');
    assert.ok(!p202601B || p202601B.status === 'OPEN', 'Closing 2026-01 in Company A must NOT close Company B');

    // Closing 2026-02 in Company B must NOT affect Company A
    const closeBRes = await fetch(`${baseUrl}/api/accounting/periods/2026-02/close`, { method: 'POST', headers });
    assert.equal(closeBRes.status, 200);

    // Company B can create a notification with the same dedupe_key without interfering with Company A
    const notifBCreated = createNotification({
      companyId: cmpB.id,
      dedupeKey: 'SHARED-ALERT-KEY',
      recipientRole: 'ALL',
      title: 'Alerte Société B',
      summary: 'Interne B',
      priority: 'LOW',
      linkedModule: 'stock',
    });
    assert.equal(notifBCreated, true);

    // Adversarial notification checks: Company B must NOT see, mutate, or delete Company A's notification
    const notifsBRes = await fetch(`${baseUrl}/api/notifications`, { headers });
    const notifsB = (await notifsBRes.json()) as Array<{ id: string; title: string }>;
    assert.ok(!notifsB.some((n) => n.title.includes('Société A')), 'Company A notification leaked to Company B');

    const patchCross = await fetch(`${baseUrl}/api/notifications/${secretNotif.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ isArchived: true }),
    });
    assert.equal(patchCross.status, 404);

    const delCross = await fetch(`${baseUrl}/api/notifications/${secretNotif.id}`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(delCross.status, 404);

    // Verify monitoring checks isolate overdue alerts per company
    const db = getDb();
    db.prepare("INSERT INTO partners (id,company_id,kind,code,name,created_at) VALUES ('cust-b',?,'CUSTOMER','CL-B1','Client Secret B','2026-01-01T00:00:00Z')").run(cmpB.id);
    db.prepare(
      `INSERT INTO invoices (id,company_id,type,number,customer_id,status,issue_date,due_date,currency,total_ht_minor,total_tva_minor,total_ttc_minor,paid_minor,updated_at)
       VALUES ('inv-b-late',?,'INVOICE','FAC-B-LATE','cust-b','SENT','2025-01-01','2025-01-15','DZD',100000,19000,119000,0,'2025-01-01T00:00:00Z')`
    ).run(cmpB.id);
    runMonitoringChecks('manual');

    // Switch back to Company A and verify NO Company B alert leaked into Company A
    await fetch(`${baseUrl}/api/companies/switch`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ companyId: 'default' }),
    });
    const notifsAAfter = (await (await fetch(`${baseUrl}/api/notifications`, { headers })).json()) as Array<{ title: string; summary: string }>;
    assert.ok(!notifsAAfter.some((n) => n.summary.includes('FAC-B-LATE') || n.summary.includes('Client Secret B')));

    // Verify Company A period 2026-02 is still OPEN
    const periodsAAfter = (await (await fetch(`${baseUrl}/api/accounting/periods`, { headers })).json()) as Array<{ code: string; status: string }>;
    const p202602A = periodsAAfter.find((p) => p.code === '2026-02');
    assert.ok(!p202602A || p202602A.status === 'OPEN');
  } finally {
    await cleanup();
  }
});

test('double-entry accounting engine: independent math verification, immutability guards, cash flow, AR/AP, and reversal', async () => {
  const { baseUrl, cleanup } = createTempApp();
  try {
    const headers = await setupOwner(baseUrl);

    const postEntry = async (body: unknown) => {
      const res = await fetch(`${baseUrl}/api/accounting/entries`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 201, `Entry failed: ${await res.clone().text()}`);
      return (await res.json()) as { id: string; entryNumber: string };
    };

    // 1. Capital injection: 1,000,000.00 DA (100,000,000 centimes)
    const e1 = await postEntry({
      entryDate: '2026-03-01',
      journalCode: 'BQ',
      description: 'Apport en capital',
      lines: [
        { accountCode: '512', label: 'Dépôt banque', debitMinor: 100_000_000, creditMinor: 0 },
        { accountCode: '101', label: 'Capital social', debitMinor: 0, creditMinor: 100_000_000 },
      ],
    });

    // 2. Customer sale HT 200,000.00 + TVA 19% 38,000.00 = TTC 238,000.00
    await postEntry({
      entryDate: '2026-03-05',
      journalCode: 'VE',
      description: 'Facture travaux revêtement',
      lines: [
        { accountCode: '411', label: 'Client SARL', debitMinor: 23_800_000, creditMinor: 0 },
        { accountCode: '704', label: 'Travaux HT', debitMinor: 0, creditMinor: 20_000_000 },
        { accountCode: '4457', label: 'TVA collectée 19%', debitMinor: 0, creditMinor: 3_800_000 },
      ],
    });

    // 3. Supplier purchase HT 50,000.00 + TVA 19% 9,500.00 = TTC 59,500.00
    await postEntry({
      entryDate: '2026-03-10',
      journalCode: 'AC',
      description: 'Achat résine époxy',
      lines: [
        { accountCode: '601', label: 'Matières HT', debitMinor: 5_000_000, creditMinor: 0 },
        { accountCode: '4456', label: 'TVA déductible 19%', debitMinor: 950_000, creditMinor: 0 },
        { accountCode: '401', label: 'Fournisseur', debitMinor: 0, creditMinor: 5_950_000 },
      ],
    });

    // 4. Customer partial payment 100,000.00 DA
    await postEntry({
      entryDate: '2026-03-15',
      journalCode: 'BQ',
      description: 'Encaissement partiel client',
      lines: [
        { accountCode: '512', label: 'Virement reçu', debitMinor: 10_000_000, creditMinor: 0 },
        { accountCode: '411', label: 'Règlement client', debitMinor: 0, creditMinor: 10_000_000 },
      ],
    });

    // 5. Independently verified Trial Balance & Financial Statements
    const tb = (await (await fetch(`${baseUrl}/api/accounting/trial-balance?period=2026-03`, { headers })).json()) as {
      isBalanced: boolean;
      totalDebitMinor: number;
      totalCreditMinor: number;
    };
    assert.equal(tb.isBalanced, true);
    assert.equal(tb.totalDebitMinor, 139_750_000);
    assert.equal(tb.totalCreditMinor, 139_750_000);

    const fsRep = (await (await fetch(`${baseUrl}/api/accounting/financial-statements?period=2026-03`, { headers })).json()) as {
      isBalanced: boolean;
      balanceCheckMinor: number;
      totalRevenueMinor: number;
      totalExpenseMinor: number;
      netResultMinor: number;
    };
    assert.equal(fsRep.isBalanced, true);
    assert.equal(fsRep.balanceCheckMinor, 0);
    assert.equal(fsRep.totalRevenueMinor, 20_000_000);
    assert.equal(fsRep.totalExpenseMinor, 5_000_000);
    assert.equal(fsRep.netResultMinor, 15_000_000);

    // 6. Cash Flow Statement check
    const cf = (await (await fetch(`${baseUrl}/api/accounting/cash-flow?period=2026-03`, { headers })).json()) as {
      openingBalanceMinor: number;
      totalInflowsMinor: number;
      totalOutflowsMinor: number;
      closingBalanceMinor: number;
    };
    assert.equal(cf.openingBalanceMinor, 0);
    assert.equal(cf.totalInflowsMinor, 110_000_000);
    assert.equal(cf.totalOutflowsMinor, 0);
    assert.equal(cf.closingBalanceMinor, 110_000_000);

    // 7. AR/AP GL reconciliation check (411 = 138,000.00 DA; 401 = 59,500.00 DA)
    const arap = (await (await fetch(`${baseUrl}/api/accounting/ar-ap-summary?asOf=2026-03-31`, { headers })).json()) as {
      receivables: { gl411BalanceMinor: number };
      payables: { gl401BalanceMinor: number };
    };
    assert.equal(arap.receivables.gl411BalanceMinor, 13_800_000);
    assert.equal(arap.payables.gl401BalanceMinor, 5_950_000);

    // 8. Immutability guards reject PUT/PATCH/DELETE on posted entries
    assert.equal((await fetch(`${baseUrl}/api/accounting/entries/${e1.id}`, { method: 'PUT', headers, body: '{}' })).status, 409);
    assert.equal((await fetch(`${baseUrl}/api/accounting/entries/${e1.id}`, { method: 'PATCH', headers, body: '{}' })).status, 409);
    assert.equal((await fetch(`${baseUrl}/api/accounting/entries/${e1.id}`, { method: 'DELETE', headers })).status, 409);

    // 9. Backup creation, integrity + FK check, and dry-run restore test
    const bkpRes = await fetch(`${baseUrl}/api/admin/backups`, { method: 'POST', headers });
    assert.equal(bkpRes.status, 201);
    const bkp = (await bkpRes.json()) as { fileName: string };

    const verifyRes = await fetch(`${baseUrl}/api/admin/backups/${encodeURIComponent(bkp.fileName)}/verify`, { method: 'POST', headers });
    assert.equal(verifyRes.status, 200);
    const verify = (await verifyRes.json()) as { valid: boolean; foreignKeyViolations: number };
    assert.equal(verify.valid, true);
    assert.equal(verify.foreignKeyViolations, 0);

    const dryRunRes = await fetch(`${baseUrl}/api/admin/backups/${encodeURIComponent(bkp.fileName)}/test-restore`, { method: 'POST', headers });
    assert.equal(dryRunRes.status, 200);
    const dryRun = (await dryRunRes.json()) as { restorable: boolean; foreignKeyViolations: number; rowCounts: Record<string, number> };
    assert.equal(dryRun.restorable, true);
    assert.equal(dryRun.foreignKeyViolations, 0);
    assert.equal(dryRun.rowCounts.journal_entries, 4);
  } finally {
    await cleanup();
  }
});
