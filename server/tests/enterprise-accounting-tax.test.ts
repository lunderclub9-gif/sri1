import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { neutralizeCsvCell } from '../../src/api/client';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-ent-acc-tax-'));
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = path.join(tmpDir, 'uploads');
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const { authRouter } = await import('../routes/auth');
const { coreRouter } = await import('../routes/core');
const { operationsRouter } = await import('../routes/operations');
const { adminRouter } = await import('../routes/admin');
const { accountingRouter } = await import('../routes/accounting');
const { taxRouter } = await import('../routes/tax');

let server: http.Server;
let baseUrl = '';
let ownerToken = '';
let employeeToken = '';
let customerId = '';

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
  app.use('/api', adminRouter);
  app.use('/api', accountingRouter);
  app.use('/api', taxRouter);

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
      fullName: 'Direction Générale',
      email: 'owner-scf@revetement.local',
      password: 'StrongPassword!2026',
      companyName: 'REVÊTEMENT Test DZ',
    },
    ''
  );
  assert.ok(setup.status === 200 || setup.status === 201);
  ownerToken = String(setup.data.token || '');

  // Create EMPLOYEE user to test strict server-side RBAC enforcement
  const emp = await apiJson('POST', '/api/admin/users', {
    fullName: 'Technicien Terrain',
    email: 'emp-scf@revetement.local',
    role: 'EMPLOYEE',
    title: 'Technicien',
    phone: '0550998877',
    password: 'EmpPassword!2026',
  });
  assert.equal(emp.status, 201);

  const empLogin = await apiJson(
    'POST',
    '/api/auth/login',
    { email: 'emp-scf@revetement.local', password: 'EmpPassword!2026' },
    ''
  );
  assert.equal(empLogin.status, 200);
  employeeToken = String(empLogin.data.token || '');

  // Create a test customer
  const partner = await apiJson('POST', '/api/partners', {
    kind: 'CUSTOMER',
    name: 'SARL Peinture Nord',
    contactName: 'Karim B.',
    phone: '0550001122',
  });
  assert.equal(partner.status, 201);
  customerId = String(partner.data.id);
});

after(() => {
  server?.close();
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Enterprise security, SCF accounting & Algerian tax API', () => {
  it('neutralizes CSV spreadsheet formula injection payloads', () => {
    assert.equal(neutralizeCsvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
    assert.equal(neutralizeCsvCell('+cmd|"/C calc"!A0'), "'+cmd|\"/C calc\"!A0");
    assert.equal(neutralizeCsvCell('-1+2'), "'-1+2");
    assert.equal(neutralizeCsvCell('@HYPERLINK("http://x")'), "'@HYPERLINK(\"http://x\")");
    assert.equal(neutralizeCsvCell('\t=1+1'), "'\t=1+1");
    assert.equal(neutralizeCsvCell('Facture normale'), 'Facture normale');
    assert.equal(neutralizeCsvCell(12500), '12500');
  });

  it('exposes /api/auth/permissions and blocks EMPLOYEE from accounting & tax endpoints', async () => {
    const ownerPerms = await apiJson('GET', '/api/auth/permissions');
    assert.equal(ownerPerms.status, 200);
    assert.equal(ownerPerms.data.role, 'OWNER');
    assert.ok(Array.isArray(ownerPerms.data.permissions.finance));

    const empPerms = await apiJson('GET', '/api/auth/permissions', undefined, employeeToken);
    assert.equal(empPerms.status, 200);
    assert.equal(empPerms.data.role, 'EMPLOYEE');
    assert.equal(empPerms.data.permissions.finance, undefined);

    assert.equal((await apiJson('GET', '/api/accounting/entries', undefined, employeeToken)).status, 403);
    assert.equal((await apiJson('GET', '/api/tax/g50-preview?month=2026-04', undefined, employeeToken)).status, 403);
    assert.equal(
      (
        await apiJson(
          'POST',
          '/api/accounting/entries',
          {
            entryDate: '2026-04-10',
            journalCode: 'OD',
            description: 'Tentative interdite',
            lines: [
              { accountCode: '512', label: 'D', debitMinor: 1000, creditMinor: 0 },
              { accountCode: '411', label: 'C', debitMinor: 0, creditMinor: 1000 },
            ],
          },
          employeeToken
        )
      ).status,
      403
    );
  });

  it('posts balanced SCF entries, rejects unbalanced ones, supports reversal, and enforces closed periods', async () => {
    const unbalanced = await apiJson('POST', '/api/accounting/entries', {
      entryDate: '2026-04-10',
      journalCode: 'VE',
      description: 'Écriture déséquilibrée',
      lines: [
        { accountCode: '411', label: 'Client', debitMinor: 119000, creditMinor: 0 },
        { accountCode: '704', label: 'Vente', debitMinor: 0, creditMinor: 100000 },
      ],
    });
    assert.equal(unbalanced.status, 400);

    const posted = await apiJson('POST', '/api/accounting/entries', {
      entryDate: '2026-04-12',
      journalCode: 'VE',
      description: 'Facture revêtement époxy',
      lines: [
        { accountCode: '411', label: 'Client TTC', debitMinor: 1190000, creditMinor: 0 },
        { accountCode: '704', label: 'Travaux HT', debitMinor: 0, creditMinor: 1000000 },
        { accountCode: '4457', label: 'TVA collectée', debitMinor: 0, creditMinor: 190000 },
      ],
    });
    assert.equal(posted.status, 201);
    assert.ok(String(posted.data.entryNumber).startsWith('VE-2026-'));

    const reversed = await apiJson('POST', `/api/accounting/entries/${posted.data.id}/reverse`, {
      reason: 'Erreur de client',
      reversalDate: '2026-04-13',
    });
    assert.equal(reversed.status, 201);
    assert.equal(reversed.data.originalStatus, 'REVERSED');

    // Reversing a second time must fail with 409
    const doubleRev = await apiJson('POST', `/api/accounting/entries/${posted.data.id}/reverse`, {
      reason: 'Double extourne',
    });
    assert.equal(doubleRev.status, 409);

    // Trial balance remains balanced and nets to 0 after full reversal
    const tb = await apiJson('GET', '/api/accounting/trial-balance?period=2026-04');
    assert.equal(tb.status, 200);
    assert.equal(tb.data.isBalanced, true);
    assert.equal(tb.data.totalDebitBalanceMinor, 0);
    assert.equal(tb.data.totalCreditBalanceMinor, 0);

    // Close period 2026-03 and reject new entry in closed period
    const closeRes = await apiJson('POST', '/api/accounting/periods/2026-03/close');
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.data.status, 'CLOSED');

    const closedEntry = await apiJson('POST', '/api/accounting/entries', {
      entryDate: '2026-03-20',
      journalCode: 'OD',
      description: 'Écriture sur mois clôturé',
      lines: [
        { accountCode: '512', label: 'D', debitMinor: 5000, creditMinor: 0 },
        { accountCode: '411', label: 'C', debitMinor: 0, creditMinor: 5000 },
      ],
    });
    assert.equal(closedEntry.status, 409);
  });

  it('protects finalized financial records from hard delete and audits invoice cancellations', async () => {
    const inv = await apiJson('POST', '/api/finance/invoices', {
      type: 'INVOICE',
      customerId,
      issueDate: '2026-05-05',
      dueDate: '2026-06-05',
      lines: [{ description: 'Peinture industrielle', quantity: 10, unit: 'm²', unitPriceMinor: 100000, tvaRateBps: 1900 }],
    });
    assert.equal(inv.status, 201);

    const cancelRes = await apiJson('POST', `/api/finance/invoices/${inv.data.id}/cancel`, {
      reason: 'Double émission constatée',
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.status, 'CANCELLED');

    // Cancelled invoices cannot be hard-deleted
    const delCancelled = await apiJson('DELETE', `/api/finance/invoices/${inv.data.id}`);
    assert.equal(delCancelled.status, 409);

    // Create and approve an expense, then verify hard delete is blocked (409)
    const exp = await apiJson('POST', '/api/finance/expenses', {
      category: 'Matières premières',
      description: 'Achat primaire époxy',
      amountHtMinor: 200000,
      tvaRateBps: 1900,
      expenseDate: '2026-05-10',
    });
    assert.equal(exp.status, 201);

    const db = dbMod.getDb();
    db.prepare("UPDATE expenses SET status = 'APPROVED' WHERE id = ?").run(exp.data.id);

    const delApproved = await apiJson('DELETE', `/api/finance/expenses/${exp.data.id}`);
    assert.equal(delApproved.status, 409);

    // Verify enriched audit_events stores session_id and structured prev/new JSON
    const auditRow = db
      .prepare("SELECT session_id, prev_value_json, new_value_json FROM audit_events WHERE action = 'INVOICE_CANCELLED' AND entity_id = ?")
      .get(inv.data.id) as { session_id: string | null; prev_value_json: string | null; new_value_json: string | null } | undefined;
    assert.ok(auditRow, 'Expected INVOICE_CANCELLED audit event');
    assert.ok(auditRow.session_id, 'Expected session_id on audit event');
    assert.ok(auditRow.prev_value_json && auditRow.new_value_json, 'Expected structured prev/new JSON');
  });

  it('calculates real-data G50 in REEL_TVA, disables TVA in IFU, versions tax rules, and enforces declaration transitions', async () => {
    // Active invoice in 2026-05: 100 000 DA HT / 19 000 DA TVA
    const inv = await apiJson('POST', '/api/finance/invoices', {
      type: 'INVOICE',
      customerId,
      issueDate: '2026-05-12',
      dueDate: '2026-06-12',
      lines: [{ description: 'Revêtement sol', quantity: 1, unit: 'forfait', unitPriceMinor: 10000000, tvaRateBps: 1900 }],
    });
    assert.equal(inv.status, 201);

    const g50Reel = await apiJson('GET', '/api/tax/g50-preview?month=2026-05');
    assert.equal(g50Reel.status, 200);
    assert.equal(g50Reel.data.applicable, true);
    assert.equal(g50Reel.data.tvaCollectedMinor, 1900000);
    // Deductible from approved expense above: 2000 DA * 19% = 380 DA = 38000 centimes
    assert.equal(g50Reel.data.tvaDeductibleMinor, 38000);
    assert.equal(g50Reel.data.netTvaDueMinor, 1900000 - 38000);
    assert.equal(g50Reel.data.requiresProfessionalValidation, true);

    // Save declaration and advance status through valid transitions
    const decl = await apiJson('POST', '/api/tax/declarations', {
      periodKey: '2026-05',
      declarationType: 'G50',
    });
    assert.equal(decl.status, 201);
    assert.equal(decl.data.status, 'PREPARED');

    // Invalid jump PREPARED -> PAID must fail with 409
    assert.equal(
      (await apiJson('PATCH', `/api/tax/declarations/${decl.data.id}/status`, { status: 'PAID' })).status,
      409
    );
    assert.equal(
      (await apiJson('PATCH', `/api/tax/declarations/${decl.data.id}/status`, { status: 'REVIEWED' })).status,
      200
    );

    // Switch company fiscal regime to IFU and confirm TVA is disabled automatically
    const prof = await apiJson('PATCH', '/api/tax/profile', {
      taxRegime: 'IFU',
      nif: '002616000123456',
      rcNumber: '26A1234567',
      nis: '002616000123456',
      aiNumber: '16010012345',
    });
    assert.equal(prof.status, 200);
    assert.equal(prof.data.taxRegime, 'IFU');

    const g50Ifu = await apiJson('GET', '/api/tax/g50-preview?month=2026-05');
    assert.equal(g50Ifu.status, 200);
    assert.equal(g50Ifu.data.applicable, false);
    assert.equal(g50Ifu.data.tvaCollectedMinor, 0);
    assert.equal(g50Ifu.data.netTvaDueMinor, 0);

    // Versioned tax rule creation
    const newRule = await apiJson('POST', '/api/tax/rules', {
      ruleKey: 'TVA_STANDARD',
      name: 'TVA — Révision test',
      taxType: 'TVA',
      rateBps: 1900,
      effectiveFrom: '2027-01-01',
      legalReference: 'Test Loi de Finances',
      validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    });
    assert.equal(newRule.status, 201);
  });
});
