import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-multicompany-'));
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = path.join(tmpDir, 'uploads');
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const { authRouter } = await import('../routes/auth');
const { companiesRouter } = await import('../routes/companies');
const { coreRouter } = await import('../routes/core');
const { operationsRouter } = await import('../routes/operations');
const { adminRouter } = await import('../routes/admin');
const { accountingRouter } = await import('../routes/accounting');
const { taxRouter } = await import('../routes/tax');
const { syncRouter } = await import('../routes/sync');
const { contractsRouter } = await import('../routes/contracts');
const { documentsRouter } = await import('../routes/documents');

let server: http.Server;
let baseUrl = '';
let ownerToken = '';
let accountantAToken = '';
let accountantBToken = '';
let userAId = '';
let userBId = '';
let companyBId = '';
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
  app.use('/api', companiesRouter);
  app.use('/api', coreRouter);
  app.use('/api', operationsRouter);
  app.use('/api', adminRouter);
  app.use('/api', accountingRouter);
  app.use('/api', taxRouter);
  app.use('/api', syncRouter);
  app.use('/api', contractsRouter);
  app.use('/api', documentsRouter);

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
      fullName: 'Direction Groupe',
      email: 'owner-group@revetement.local',
      password: 'OwnerPassword!2026',
      companyName: 'Société Alpha DZ',
    },
    ''
  );
  assert.ok(setup.status === 200 || setup.status === 201);
  ownerToken = String(setup.data.token || '');

  // Create Company B as OWNER
  const cmpB = await apiJson('POST', '/api/companies', {
    name: 'Société Beta Coatings',
    taxRegime: 'REEL_TVA',
    nif: '002699000999999',
  });
  assert.equal(cmpB.status, 201);
  companyBId = String(cmpB.data.id);

  // Create User A (default company only) and User B (Company B only)
  const uA = await apiJson('POST', '/api/admin/users', {
    fullName: 'Comptable Alpha',
    email: 'alpha@revetement.local',
    role: 'ACCOUNTANT',
    title: 'Chef Comptable',
    phone: '0550111111',
    password: 'AlphaPassword!2026',
  });
  assert.equal(uA.status, 201);
  userAId = String(uA.data.id);

  const uB = await apiJson('POST', '/api/admin/users', {
    fullName: 'Comptable Beta',
    email: 'beta@revetement.local',
    role: 'ACCOUNTANT',
    title: 'Chef Comptable',
    phone: '0550222222',
    password: 'BetaPassword!2026',
  });
  assert.equal(uB.status, 201);
  userBId = String(uB.data.id);

  // Assign User A strictly to default, User B strictly to Company B
  const db = dbMod.getDb();
  db.prepare('DELETE FROM company_memberships WHERE user_id = ?').run(userBId);
  const assignA = await apiJson('POST', '/api/companies/default/members', {
    userId: userAId,
    role: 'ACCOUNTANT',
  });
  assert.equal(assignA.status, 201);
  const assignB = await apiJson('POST', `/api/companies/${companyBId}/members`, {
    userId: userBId,
    role: 'ACCOUNTANT',
  });
  assert.equal(assignB.status, 201);

  const loginA = await apiJson('POST', '/api/auth/login', {
    email: 'alpha@revetement.local',
    password: 'AlphaPassword!2026',
  }, '');
  assert.equal(loginA.status, 200);
  accountantAToken = String(loginA.data.token);

  const loginB = await apiJson('POST', '/api/auth/login', {
    email: 'beta@revetement.local',
    password: 'BetaPassword!2026',
  }, '');
  assert.equal(loginB.status, 200);
  accountantBToken = String(loginB.data.token);

  // Switch User B's session into Company B (allowed!)
  const switchB = await apiJson('POST', '/api/companies/switch', { companyId: companyBId }, accountantBToken);
  assert.equal(switchB.status, 200);
  assert.equal(switchB.data.activeCompanyId, companyBId);

  // Create customer in default company
  const partner = await apiJson('POST', '/api/partners', {
    kind: 'CUSTOMER',
    name: 'Client Alpha Exclusive',
    contactName: 'Yacine A.',
    phone: '0550333333',
  });
  assert.equal(partner.status, 201);
  customerId = String(partner.data.id);
});

after(() => {
  server?.close();
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Server-side multi-company isolation', () => {
  it('rejects purchase orders that reference suppliers or products from another company', async () => {
    const db = dbMod.getDb();
    const now = new Date().toISOString();
    const supplierA = 'mc-supplier-alpha';
    const supplierB = 'mc-supplier-beta';
    const productA = 'mc-product-alpha';
    const productB = 'mc-product-beta';

    const insertSupplier = db.prepare(
      'INSERT INTO partners (id, kind, code, name, created_at, company_id) VALUES (?, \'SUPPLIER\', ?, ?, ?, ?)'
    );
    insertSupplier.run(supplierA, 'MC-SUP-A', 'Supplier Alpha', now, 'default');
    insertSupplier.run(supplierB, 'MC-SUP-B', 'Supplier Beta', now, companyBId);

    const insertProduct = db.prepare(
      `INSERT INTO stock_products
       (id, sku, name, category, unit, warehouse, available_qty, reserved_qty, min_qty, unit_cost_minor, consumption_per_m2, coats_default, company_id)
       VALUES (?, ?, ?, 'Test', 'unit', 'Main', 10, 0, 0, 100, 0, 1, ?)`
    );
    insertProduct.run(productA, 'MC-PRD-A', 'Product Alpha', 'default');
    insertProduct.run(productB, 'MC-PRD-B', 'Product Beta', companyBId);

    const switched = await apiJson('POST', '/api/companies/switch', { companyId: companyBId }, ownerToken);
    assert.equal(switched.status, 200);

    const foreignSupplier = await apiJson('POST', '/api/stock/purchase-orders', {
      supplierId: supplierA,
      productId: productB,
      quantity: 1,
      unitCostMinor: 100,
      tvaRateBps: 0,
      expectedDate: '2026-12-31',
    }, ownerToken);
    assert.equal(foreignSupplier.status, 404);

    const foreignProduct = await apiJson('POST', '/api/stock/purchase-orders', {
      supplierId: supplierB,
      productId: productA,
      quantity: 1,
      unitCostMinor: 100,
      tvaRateBps: 0,
      expectedDate: '2026-12-31',
    }, ownerToken);
    assert.equal(foreignProduct.status, 404);

    const validOrder = await apiJson('POST', '/api/stock/purchase-orders', {
      supplierId: supplierB,
      productId: productB,
      quantity: 1,
      unitCostMinor: 100,
      tvaRateBps: 0,
      expectedDate: '2026-12-31',
    }, ownerToken);
    assert.equal(validOrder.status, 201);

    const restored = await apiJson('POST', '/api/companies/switch', { companyId: 'default' }, ownerToken);
    assert.equal(restored.status, 200);
  });

  it('blocks non-OWNER company creation and unauthorized cross-company session switching', async () => {
    const deniedCreate = await apiJson('POST', '/api/companies', { name: 'Pirate SAS' }, accountantAToken);
    assert.equal(deniedCreate.status, 403);

    const deniedMember = await apiJson('POST', `/api/companies/${companyBId}/members`, { userId: userAId }, accountantAToken);
    assert.equal(deniedMember.status, 403);

    const listA = await apiJson('GET', '/api/companies', undefined, accountantAToken);
    assert.equal(listA.status, 200);
    assert.deepEqual(listA.data.companies.map((c: { id: string }) => c.id), ['default']);

    const listB = await apiJson('GET', '/api/companies', undefined, accountantBToken);
    assert.equal(listB.status, 200);
    assert.deepEqual(listB.data.companies.map((c: { id: string }) => c.id), [companyBId]);

    // Cross-company switch attempts MUST return 403
    const switchAToB = await apiJson('POST', '/api/companies/switch', { companyId: companyBId }, accountantAToken);
    assert.equal(switchAToB.status, 403);

    const switchBToA = await apiJson('POST', '/api/companies/switch', { companyId: 'default' }, accountantBToken);
    assert.equal(switchBToA.status, 403);
  });

  it('isolates accounting entries, invoices, tax declarations, G50 previews, and sync pull across companies', async () => {
    // 1. Company A posts an SCF journal entry, an invoice, and a G50 declaration
    const entryA = await apiJson('POST', '/api/accounting/entries', {
      entryDate: '2026-06-10',
      journalCode: 'VE',
      description: 'Vente confidentielle Alpha',
      lines: [
        { accountCode: '411', label: 'Client Alpha', debitMinor: 1190000, creditMinor: 0 },
        { accountCode: '704', label: 'Travaux HT', debitMinor: 0, creditMinor: 1000000 },
        { accountCode: '4457', label: 'TVA', debitMinor: 0, creditMinor: 190000 },
      ],
    }, accountantAToken);
    assert.equal(entryA.status, 201);

    const invA = await apiJson('POST', '/api/finance/invoices', {
      type: 'INVOICE',
      customerId,
      issueDate: '2026-06-12',
      dueDate: '2026-07-12',
      lines: [{ description: 'Prestation Alpha', quantity: 1, unit: 'lot', unitPriceMinor: 5000000, tvaRateBps: 1900 }],
    }, accountantAToken);
    assert.equal(invA.status, 201);

    const declA = await apiJson('POST', '/api/tax/declarations', {
      periodKey: '2026-06',
      declarationType: 'G50',
    }, accountantAToken);
    assert.equal(declA.status, 201);

    // Company A pushes a note as ACCOUNTANT and a task as OWNER via sync
    // (also confirms ACCOUNTANT cannot create planning tasks via sync)
    const syncPushA = await apiJson('POST', '/api/sync/push', {
      deviceId: 'dev-alpha',
      operations: [
        {
          idempotencyKey: 'mc-note-alpha-001',
          entityType: 'NOTE_CREATE',
          method: 'POST',
          payload: { title: 'Note Alpha secrète', body: 'Confidentiel Alpha', visibility: 'SHARED' },
        },
        {
          idempotencyKey: 'mc-task-alpha-denied',
          entityType: 'TASK_CREATE',
          method: 'POST',
          payload: { title: 'Tâche interdite', priority: 'HIGH', dueDate: '2026-06-20' },
        },
      ],
    }, accountantAToken);
    assert.equal(syncPushA.status, 200);
    assert.equal(syncPushA.data.results[0].status, 'SYNCED');
    assert.equal(syncPushA.data.results[1].status, 'FORBIDDEN');

    const syncPushOwnerA = await apiJson('POST', '/api/sync/push', {
      deviceId: 'dev-alpha-owner',
      operations: [
        {
          idempotencyKey: 'mc-task-alpha-001',
          entityType: 'TASK_CREATE',
          method: 'POST',
          payload: { title: 'Tâche Alpha', priority: 'HIGH', dueDate: '2026-06-20' },
        },
      ],
    }, ownerToken);
    assert.equal(syncPushOwnerA.status, 200);
    assert.equal(syncPushOwnerA.data.results[0].status, 'SYNCED');

    // 2. Company B MUST see zero of Company A's records
    const entriesB = await apiJson('GET', '/api/accounting/entries', undefined, accountantBToken);
    assert.equal(entriesB.status, 200);
    assert.equal(entriesB.data.length, 0);

    const tbB = await apiJson('GET', '/api/accounting/trial-balance?period=2026-06', undefined, accountantBToken);
    assert.equal(tbB.status, 200);
    assert.equal(tbB.data.totalDebitBalanceMinor, 0);
    assert.equal(tbB.data.totalCreditBalanceMinor, 0);

    const finB = await apiJson('GET', '/api/finance/summary', undefined, accountantBToken);
    assert.equal(finB.status, 200);
    assert.equal(finB.data.invoices.length, 0);

    const g50B = await apiJson('GET', '/api/tax/g50-preview?month=2026-06', undefined, accountantBToken);
    assert.equal(g50B.status, 200);
    assert.equal(g50B.data.tvaCollectedMinor, 0);

    const declsB = await apiJson('GET', '/api/tax/declarations', undefined, accountantBToken);
    assert.equal(declsB.status, 200);
    assert.equal(declsB.data.length, 0);

    const pullB = await apiJson('GET', '/api/sync/pull', undefined, accountantBToken);
    assert.equal(pullB.status, 200);
    assert.equal(pullB.data.changes.notes.length, 0);
    assert.equal(pullB.data.changes.tasks.length, 0);

    // 3. Company B MUST get 404 when targeting Company A's entity IDs directly
    assert.equal(
      (await apiJson('POST', `/api/accounting/entries/${entryA.data.id}/reverse`, { reason: 'Tentative cross-tenant' }, accountantBToken)).status,
      404
    );
    assert.equal(
      (await apiJson('POST', `/api/finance/invoices/${invA.data.id}/cancel`, { reason: 'Tentative cross-tenant' }, accountantBToken)).status,
      404
    );
    assert.equal(
      (await apiJson('DELETE', `/api/finance/invoices/${invA.data.id}`, undefined, accountantBToken)).status,
      403
    );
    // Even OWNER switched to Company B MUST get 404 when trying to delete Company A's invoice
    assert.equal(
      (await apiJson('POST', '/api/companies/switch', { companyId: companyBId }, ownerToken)).status,
      200
    );
    assert.equal(
      (await apiJson('DELETE', `/api/finance/invoices/${invA.data.id}`, undefined, ownerToken)).status,
      404
    );
    assert.equal(
      (await apiJson('POST', '/api/companies/switch', { companyId: 'default' }, ownerToken)).status,
      200
    );
    assert.equal(
      (await apiJson('PATCH', `/api/tax/declarations/${declA.data.id}/status`, { status: 'REVIEWED' }, accountantBToken)).status,
      404
    );

    // 4. Verify audit_events records the correct company_id for both companies
    const db = dbMod.getDb();
    const auditAlpha = db
      .prepare("SELECT company_id FROM audit_events WHERE entity_id = ?")
      .get(entryA.data.id) as { company_id: string } | undefined;
    assert.equal(auditAlpha?.company_id, 'default');

    const auditSwitchB = db
      .prepare("SELECT company_id FROM audit_events WHERE action = 'COMPANY_SWITCHED' AND company_id = ?")
      .get(companyBId) as { company_id: string } | undefined;
    assert.equal(auditSwitchB?.company_id, companyBId);
  });

  it('isolates contracts, documents, projects, HR, assets, approvals, analytics, and validates company customization', async () => {
    // 1. Validate GET/PATCH /api/companies/current security checks
    const currentA = await apiJson('GET', '/api/companies/current', undefined, ownerToken);
    assert.equal(currentA.status, 200);
    assert.equal(currentA.data.id, 'default');

    // Reject unsafe SVG logo data URL and javascript: website URL
    const badLogo = await apiJson('PATCH', '/api/companies/current', {
      name: 'Société Alpha DZ',
      logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+',
    }, ownerToken);
    assert.equal(badLogo.status, 400);

    const badWeb = await apiJson('PATCH', '/api/companies/current', {
      name: 'Société Alpha DZ',
      website: 'javascript:alert(1)',
    }, ownerToken);
    assert.equal(badWeb.status, 400);

    const validUpdate = await apiJson('PATCH', '/api/companies/current', {
      name: 'Société Alpha DZ',
      legalForm: 'SARL',
      invoicePrefix: 'ALF',
      quotePrefix: 'DVA',
      website: 'https://alpha-coatings.dz',
      enabledModules: ['dashboard', 'projects', 'finance', 'admin'],
    }, ownerToken);
    assert.equal(validUpdate.status, 200);
    assert.equal(validUpdate.data.invoicePrefix, 'ALF');

    // 2. Create Company A activity, project, contract, employee, asset, document
    const db = dbMod.getDb();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO activities (id, activity_key, display_name, description, color_hex, icon_tag, is_active, is_archived, sort_order, company_id, created_at, updated_at)
       VALUES ('act-mc-alpha', 'PEINTURE_ALPHA', 'Peinture Alpha', 'Activité test', '#941B4B', 'Layers', 1, 0, 1, 'default', ?, ?)`
    ).run(now, now);

    const projA = await apiJson('POST', '/api/projects', {
      name: 'Chantier Confidentiel Alpha',
      customerId,
      siteAddress: 'Zone Industrielle Alger',
      substrate: 'Béton industriel',
      surfaceM2: 500,
      budgetMinor: 10000000,
      revenueMinor: 15000000,
      startDate: '2026-06-01',
      dueDate: '2026-08-01',
      activityIds: ['act-mc-alpha'],
    }, ownerToken);
    assert.equal(projA.status, 201);

    const contractA = await apiJson('POST', '/api/contracts', {
      title: 'Contrat cadre Alpha',
      kind: 'CLIENT_CONTRACT',
      partnerId: customerId,
      projectId: projA.data.id,
      valueMinor: 5000000,
      startDate: '2026-06-01',
      endDate: '2027-06-01',
      renewalNoticeDays: 30,
    }, ownerToken);
    assert.equal(contractA.status, 201);

    const empA = await apiJson('POST', '/api/hr/employees', {
      fullName: 'Karim Alpha',
      roleTitle: 'Peintre industriel',
      department: 'Terrain',
      contractType: 'CDI',
      hireDate: '2025-01-10',
      baseSalaryMinor: 6000000,
    }, ownerToken);
    assert.equal(empA.status, 201);

    const assetA = await apiJson('POST', '/api/assets', {
      name: 'Compresseur Alpha',
      kind: 'EQUIPMENT',
      category: 'Sablage',
      nextMaintenanceDate: '2026-12-01',
    }, ownerToken);
    assert.equal(assetA.status, 201);

    const docA = await apiJson('POST', '/api/documents', {
      title: 'Attestation Alpha',
      category: 'CONTRACT',
      fileName: 'attestation.txt',
      mimeType: 'text/plain',
      contentBase64: Buffer.from('Confidentiel Alpha').toString('base64'),
      linkedType: 'PROJECT',
      linkedId: projA.data.id,
    }, ownerToken);
    assert.equal(docA.status, 201);

    // 3. Switch OWNER to Company B and verify ZERO leakage & 404 on direct IDs
    assert.equal((await apiJson('POST', '/api/companies/switch', { companyId: companyBId }, ownerToken)).status, 200);

    const currentB = await apiJson('GET', '/api/companies/current', undefined, ownerToken);
    assert.equal(currentB.status, 200);
    assert.equal(currentB.data.id, companyBId);
    assert.notEqual(currentB.data.invoicePrefix, 'ALF');

    const projectsB = await apiJson('GET', '/api/projects', undefined, ownerToken);
    assert.equal(projectsB.status, 200);
    assert.equal(projectsB.data.length, 0);

    const contractsB = await apiJson('GET', '/api/contracts', undefined, ownerToken);
    assert.equal(contractsB.status, 200);
    assert.equal(contractsB.data.length, 0);

    const docsB = await apiJson('GET', '/api/documents', undefined, ownerToken);
    assert.equal(docsB.status, 200);
    assert.equal(docsB.data.length, 0);

    const hrB = await apiJson('GET', '/api/hr', undefined, ownerToken);
    assert.equal(hrB.status, 200);
    assert.equal(hrB.data.employees.length, 0);

    const assetsB = await apiJson('GET', '/api/assets', undefined, ownerToken);
    assert.equal(assetsB.status, 200);
    assert.equal(assetsB.data.assets.length, 0);

    const analyticsB = await apiJson('GET', '/api/reports/analytics', undefined, ownerToken);
    assert.equal(analyticsB.status, 200);
    assert.equal(analyticsB.data.totals.totalProjects, 0);
    assert.equal(analyticsB.data.contractsSummary.totalCount, 0);
    assert.equal(analyticsB.data.employeesSummary.length, 0);

    // Direct ID tampering MUST return 404
    assert.equal((await apiJson('DELETE', `/api/contracts/${contractA.data.id}`, undefined, ownerToken)).status, 404);
    assert.equal((await apiJson('DELETE', `/api/documents/${docA.data.id}`, undefined, ownerToken)).status, 404);
    assert.equal((await apiJson('DELETE', `/api/hr/employees/${empA.data.id}`, undefined, ownerToken)).status, 404);
    assert.equal((await apiJson('DELETE', `/api/assets/${assetA.data.id}`, undefined, ownerToken)).status, 404);
    assert.equal((await apiJson('GET', `/api/projects/${projA.data.id}`, undefined, ownerToken)).status, 404);

    // Foreign partnerId in Company B contract creation MUST fail (404)
    const crossContract = await apiJson('POST', '/api/contracts', {
      title: 'Contrat cross-tenant',
      kind: 'CLIENT_CONTRACT',
      partnerId: customerId,
      valueMinor: 1000,
      startDate: '2026-06-01',
      endDate: '2027-06-01',
    }, ownerToken);
    assert.equal(crossContract.status, 404);

    // Restore OWNER back to default company
    assert.equal((await apiJson('POST', '/api/companies/switch', { companyId: 'default' }, ownerToken)).status, 200);
  });
});
