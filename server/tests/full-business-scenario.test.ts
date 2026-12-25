import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import ExcelJS from 'exceljs';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-scenario-'));
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = path.join(tmpDir, 'uploads');
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const { authRouter } = await import('../routes/auth');
const { coreRouter } = await import('../routes/core');
const { operationsRouter } = await import('../routes/operations');
const { payrollRouter } = await import('../routes/payroll');
const { taxRouter } = await import('../routes/tax');
const { syncRouter } = await import('../routes/sync');

let server: http.Server;
let baseUrl = '';
let token = '';

const OPENING_BALANCE_MINOR = 500_000_00; // 500 000,00 DA
let supplierId = '';
let customerId = '';
let projectId = '';
let accountId = '';
let productId = '';
let employeeId = '';
let poId = '';
let invoiceId = '';
let customerPaymentId = '';
let supplierPaymentId = '';
let payrollRunId = '';
let payrollItemId = '';
let payrollPaymentId = '';
let periodKey = '';

async function apiJson(method: string, urlPath: string, body?: unknown, extraHeaders?: Record<string, string>) {
  const headers: Record<string, string> = { ...(extraHeaders || {}) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : null };
}

before(async () => {
  dbMod.getDb();

  const app = express();
  app.use(express.json({ limit: '4mb' }));
  app.use(authMod.attachAuth);
  app.use('/api/auth', authRouter);
  app.use('/api', coreRouter);
  app.use('/api', operationsRouter);
  app.use('/api', payrollRouter);
  app.use('/api', taxRouter);
  app.use('/api', syncRouter);

  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Invalid test address');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const setup = await apiJson('POST', '/api/auth/setup', {
    fullName: 'Direction Scénario',
    email: 'scenario@revetement.dz',
    password: 'StrongPassword!2026',
    companyName: 'SARL REVÊTEMENT TEST',
    currency: 'DZD',
  });
  assert.equal(setup.status, 200);
  token = String(setup.data.token);
  periodKey = new Date().toISOString().slice(0, 7);
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('10-scenario real end-to-end ERP integration', () => {
  it('1-3. Creates purchase linked to project, receives materials, updates stock & project cost', async () => {
    // Seed base master records via real APIs
    const sup = await apiJson('POST', '/api/partners', {
      kind: 'SUPPLIER',
      name: 'Fournisseur Peinture Atlas',
      contactName: 'Karim',
      phone: '0550111222',
    });
    assert.equal(sup.status, 201);
    supplierId = sup.data.id;

    const cust = await apiJson('POST', '/api/partners', {
      kind: 'CUSTOMER',
      name: 'Promoteur Soleil',
      contactName: 'Amine',
      phone: '0660333444',
    });
    assert.equal(cust.status, 201);
    customerId = cust.data.id;

    const acc = await apiJson('POST', '/api/finance/accounts', {
      name: 'Banque BNA Principale',
      kind: 'BANK',
      iban: '00100123456789',
      currency: 'DZD',
      balanceMinor: OPENING_BALANCE_MINOR,
    });
    assert.equal(acc.status, 201);
    accountId = acc.data.id;

    const acts = await apiJson('GET', '/api/activities');
    let activityId = acts.data?.[0]?.id;
    if (!activityId) {
      const createdAct = await apiJson('POST', '/api/activities', {
        displayName: 'Peinture industrielle',
        colorHex: '#A21F56',
      });
      assert.equal(createdAct.status, 201);
      activityId = createdAct.data.id;
    }

    const prj = await apiJson('POST', '/api/projects', {
      name: 'Entrepôt Blida',
      customerId,
      siteAddress: 'Zone industrielle Blida',
      surfaceM2: 450,
      budgetMinor: 300_000_00,
      startDate: `${periodKey}-01`,
      dueDate: `${periodKey}-28`,
      activityIds: [activityId],
    });
    assert.equal(prj.status, 201);
    projectId = prj.data.id;

    const prod = await apiJson('POST', '/api/stock/products', {
      sku: 'EPX-100',
      name: 'Résine Époxy 100',
      category: 'Résines',
      unit: 'kg',
      warehouse: 'Dépôt Alger',
      availableQty: 10,
      minQty: 5,
      unitCostMinor: 1_000_00, // 1 000 DA / kg
      supplierId,
    });
    assert.equal(prod.status, 201);
    productId = prod.data.id;

    // Create PO linked to project: 20 kg @ 1 000 DA HT + 19% TVA = 20 000 HT, 3 800 TVA, 23 800 TTC
    const po = await apiJson('POST', '/api/stock/purchase-orders', {
      supplierId,
      projectId,
      productId,
      quantity: 20,
      unitCostMinor: 1_000_00,
      tvaRateBps: 1900,
      expectedDate: `${periodKey}-25`,
    });
    assert.equal(po.status, 201);
    poId = po.data.id;
    assert.equal(po.data.totalTtcMinor, 23_800_00);

    // Receive PO
    const rec = await apiJson('POST', `/api/stock/purchase-orders/${poId}/receive`, {});
    assert.equal(rec.status, 200);

    // Verify stock increased from 10 to 30 kg
    const stock = await apiJson('GET', '/api/stock');
    const updatedProd = stock.data.products.find((p: { id: string }) => p.id === productId);
    assert.equal(updatedProd.availableQty, 30);

    // Issue 5 kg OUT to project
    const outMove = await apiJson('POST', '/api/stock/movements', {
      productId,
      kind: 'OUT',
      quantity: 5,
      projectId,
      reason: 'Consommation chantier Blida',
    });
    assert.equal(outMove.status, 201);

    // Verify project actual cost updated (PO expense TTC 23 800 + OUT 5 * 1 000 = 28 800 DA)
    const prjList = await apiJson('GET', '/api/projects');
    const updatedPrj = prjList.data.find((p: { id: string }) => p.id === projectId);
    assert.ok(updatedPrj.actualCostMinor >= 23_800_00, `Expected project actual cost >= 2380000, got ${updatedPrj.actualCostMinor}`);
  });

  it('3b. Moves partial stock quantities between warehouses without changing company totals', async () => {
    const first = await apiJson('POST', '/api/stock/transfers', {
      productId,
      toWarehouse: 'Dépôt Oran',
      quantity: 4,
      reason: 'Transfert partiel de contrôle',
    });
    assert.equal(first.status, 201);

    let stock = await apiJson('GET', '/api/stock');
    let product = stock.data.products.find((p: { id: string }) => p.id === productId);
    assert.equal(product.availableQty, 25, 'A transfer must preserve the company-wide available quantity');
    const oran = product.warehouseBalances.find((b: { warehouse: string }) => b.warehouse === 'Dépôt Oran');
    const alger = product.warehouseBalances.find((b: { warehouse: string }) => b.warehouse === 'Dépôt Alger');
    assert.equal(alger.availableQty, 21);
    assert.equal(oran.availableQty, 4);

    const second = await apiJson('POST', '/api/stock/transfers', {
      productId,
      fromWarehouse: 'Dépôt Oran',
      toWarehouse: 'Dépôt Tizi Ouzou',
      quantity: 2,
      reason: 'Transfert depuis dépôt secondaire',
    });
    assert.equal(second.status, 201);

    const rejected = await apiJson('POST', '/api/stock/transfers', {
      productId,
      fromWarehouse: 'Dépôt Oran',
      toWarehouse: 'Dépôt Béjaïa',
      quantity: 3,
      reason: 'Ne doit pas dépasser le solde',
    });
    assert.equal(rejected.status, 409);

    stock = await apiJson('GET', '/api/stock');
    product = stock.data.products.find((p: { id: string }) => p.id === productId);
    assert.equal(product.availableQty, 25);
    const balances = new Map(product.warehouseBalances.map((b: { warehouse: string; availableQty: number }) => [b.warehouse, b.availableQty]));
    assert.equal(balances.get('Dépôt Alger'), 21);
    assert.equal(balances.get('Dépôt Oran'), 2);
    assert.equal(balances.get('Dépôt Tizi Ouzou'), 2);
    assert.equal(balances.get('Dépôt Béjaïa') || 0, 0);
  });

  it('3c. Applies stock movements to the selected secondary warehouse', async () => {
    const movement = await apiJson('POST', '/api/stock/movements', {
      productId,
      warehouse: 'Dépôt Tizi Ouzou',
      kind: 'OUT',
      quantity: 1,
      reason: 'Sortie depuis dépôt secondaire',
    });
    assert.equal(movement.status, 201);

    const stock = await apiJson('GET', '/api/stock');
    const product = stock.data.products.find((p: { id: string }) => p.id === productId);
    assert.equal(product.availableQty, 24);
    const tizi = product.warehouseBalances.find((b: { warehouse: string }) => b.warehouse === 'Dépôt Tizi Ouzou');
    assert.equal(tizi.availableQty, 1);
    const lastMovement = stock.data.movements.find((m: { id: string }) => m.id === movement.data.id);
    assert.equal(lastMovement.warehouse, 'Dépôt Tizi Ouzou');
  });

  it('4. Pays supplier partially and updates outstanding balance', async () => {
    const pay = await apiJson('POST', '/api/finance/supplier-payments', {
      supplierId,
      accountId,
      purchaseOrderId: poId,
      amountMinor: 10_000_00, // Partial 10 000 DA out of 23 800 DA
      paymentDate: `${periodKey}-15`,
      method: 'BANK_TRANSFER',
      reference: 'VIR-SUP-001',
    });
    assert.equal(pay.status, 201);
    supplierPaymentId = pay.data.id;

    const balances = await apiJson('GET', '/api/finance/supplier-balances');
    const supBal = balances.data.balances.find((b: { supplierId: string }) => b.supplierId === supplierId);
    assert.equal(supBal.totalInvoicedMinor, 23_800_00);
    assert.equal(supBal.totalPaidMinor, 10_000_00);
    assert.equal(supBal.remainingDueMinor, 13_800_00);
  });

  it('5. Records employee payroll run and partial salary payment', async () => {
    const emp = await apiJson('POST', '/api/hr/employees', {
      fullName: 'Nabil Benali',
      roleTitle: 'Chef de chantier',
      department: 'Chantiers',
      contractType: 'CDI',
      baseSalaryMinor: 80_000_00,
      hourlyRateMinor: 500_00,
    });
    assert.equal(emp.status, 201);
    employeeId = emp.data.id;

    const run = await apiJson('POST', '/api/hr/payroll/runs', {
      periodKey,
    });
    assert.equal(run.status, 201);
    payrollRunId = run.data.id;

    const runsList = await apiJson('GET', '/api/hr/payroll/runs');
    const createdRun = runsList.data.runs.find((r: { id: string }) => r.id === payrollRunId);
    assert.ok(createdRun && createdRun.items.length > 0);
    payrollItemId = createdRun.items[0].id;

    const pay = await apiJson(
      'POST',
      `/api/hr/payroll/items/${payrollItemId}/pay`,
      {
        accountId,
        amountMinor: 50_000_00,
        paymentDate: `${periodKey}-16`,
        method: 'BANK_TRANSFER',
        reference: 'PAIE-001',
      },
      { 'Idempotency-Key': 'scenario-payroll-1' }
    );
    assert.equal(pay.status, 201);
    payrollPaymentId = pay.data.id;
  });

  it('6. Creates customer invoice and receives idempotent payment', async () => {
    const inv = await apiJson('POST', '/api/finance/invoices', {
      type: 'INVOICE',
      customerId,
      projectId,
      issueDate: `${periodKey}-10`,
      dueDate: `${periodKey}-28`,
      lines: [
        {
          description: 'Travaux revêtement époxy 450m²',
          quantity: 1,
          unit: 'forfait',
          unitPriceMinor: 100_000_00, // 100 000 DA HT + 19 000 TVA = 119 000 TTC
          tvaRateBps: 1900,
        },
      ],
    });
    assert.equal(inv.status, 201);
    invoiceId = inv.data.id;

    // Duplicate payment replay with same Idempotency-Key must NOT double-credit bank
    const p1 = await apiJson(
      'POST',
      '/api/finance/payments',
      {
        invoiceId,
        accountId,
        amountMinor: 119_000_00,
        paymentDate: `${periodKey}-18`,
        method: 'BANK_TRANSFER',
        reference: 'VIR-CLI-001',
      },
      { 'Idempotency-Key': 'scenario-cust-pay-1' }
    );
    assert.equal(p1.status, 201);
    customerPaymentId = p1.data.id;

    const p2 = await apiJson(
      'POST',
      '/api/finance/payments',
      {
        invoiceId,
        accountId,
        amountMinor: 119_000_00,
        paymentDate: `${periodKey}-18`,
        method: 'BANK_TRANSFER',
        reference: 'VIR-CLI-001',
      },
      { 'Idempotency-Key': 'scenario-cust-pay-1' }
    );
    assert.equal(p2.status, 201);
    assert.equal(p2.data.id, customerPaymentId);
  });

  it('7. Verifies exact cash/bank balance, unified cash ledger, and bank reconciliation', async () => {
    const expectedBalance = OPENING_BALANCE_MINOR + 119_000_00 - 10_000_00 - 50_000_00; // 559 000 DA

    const ledger = await apiJson('GET', `/api/finance/cash-ledger?accountId=${encodeURIComponent(accountId)}`);
    assert.equal(ledger.status, 200);
    assert.equal(ledger.data.summary.currentBookBalanceMinor, expectedBalance);
    assert.equal(ledger.data.summary.totalInMinor, 119_000_00);
    assert.equal(ledger.data.summary.totalOutMinor, 60_000_00);
    assert.equal(ledger.data.entries.length, 3);

    // Toggle entry reconciliation flags
    const t1 = await apiJson('POST', '/api/finance/reconciliations/toggle-entry', {
      sourceType: 'PAYMENT',
      sourceId: customerPaymentId,
      accountId,
      reconciled: true,
    });
    assert.equal(t1.status, 200);
    const t2 = await apiJson('POST', '/api/finance/reconciliations/toggle-entry', {
      sourceType: 'SUPPLIER_PAYMENT',
      sourceId: supplierPaymentId,
      accountId,
      reconciled: true,
    });
    assert.equal(t2.status, 200);
    const t3 = await apiJson('POST', '/api/finance/reconciliations/toggle-entry', {
      sourceType: 'PAYROLL_PAYMENT',
      sourceId: payrollPaymentId,
      accountId,
      reconciled: true,
    });
    assert.equal(t3.status, 200);

    // A statement dated before all three movements must use the opening balance
    // and must not consume later-dated reconciled entries.
    const historical = await apiJson('POST', '/api/finance/reconciliations', {
      accountId,
      statementDate: `${periodKey}-12`,
      statementBalanceMinor: OPENING_BALANCE_MINOR,
      notes: 'Contrôle de coupure historique',
    });
    assert.equal(historical.status, 201);
    assert.equal(historical.data.bookBalanceMinor, OPENING_BALANCE_MINOR);
    assert.equal(historical.data.differenceMinor, 0);
    assert.equal(historical.data.reconciledCount, 0);

    // Save balanced reconciliation snapshot
    const rec = await apiJson('POST', '/api/finance/reconciliations', {
      accountId,
      statementDate: `${periodKey}-20`,
      statementBalanceMinor: expectedBalance,
      notes: 'Rapprochement complet scénario E2E',
    });
    assert.equal(rec.status, 201);
    assert.equal(rec.data.status, 'BALANCED');
    assert.equal(rec.data.differenceMinor, 0);
    assert.equal(rec.data.reconciledCount, 3);
  });

  it('8. Verifies G50 tax preview and 5-sheet payroll XLSX workbook with TOTAL formulas', async () => {
    const g50 = await apiJson('GET', `/api/tax/g50-preview?month=${encodeURIComponent(periodKey)}`);
    assert.equal(g50.status, 200);
    // Customer invoice TVA collected = 19 000 DA; PO linked expense TVA deductible = 3 800 DA => net = 15 200 DA
    assert.equal(g50.data.tvaCollectedMinor, 19_000_00);
    assert.equal(g50.data.tvaDeductibleMinor, 3_800_00);
    assert.equal(g50.data.netTvaDueMinor, 15_200_00);
    assert.equal(g50.data.requiresProfessionalValidation, true);

    const xlsxRes = await fetch(`${baseUrl}/api/hr/payroll/export/xlsx?runId=${encodeURIComponent(payrollRunId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(xlsxRes.status, 200);
    const buf = Buffer.from(await xlsxRes.arrayBuffer());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    assert.deepEqual(
      wb.worksheets.map((w) => w.name),
      ['Résumé', 'Personnel', 'Détail des salaires', 'Paiements', 'Historique']
    );
    const details = wb.getWorksheet('Détail des salaires')!;
    // Row 2 = item, Row 3 = TOTAL row with formula SUM(H2:H2)
    assert.equal(details.getRow(3).getCell(1).value, 'TOTAL');
    assert.deepEqual(details.getRow(3).getCell(8).value, { formula: 'SUM(H2:H2)' });
    assert.equal(details.pageSetup.printTitlesRow, '1:1');

    const paymentsSheet = wb.getWorksheet('Paiements')!;
    assert.equal(paymentsSheet.getRow(3).getCell(1).value, 'TOTAL');
    assert.deepEqual(paymentsSheet.getRow(3).getCell(6).value, { formula: 'SUM(F2:F2)' });
  });

  it('9-10. Verifies Android-to-Windows sync push, duplicate prevention, and server-only offline policy', async () => {
    const firstPush = await apiJson('POST', '/api/sync/push', {
      deviceId: 'android-field-01',
      operations: [
        {
          idempotencyKey: 'android-emp-sync-1',
          entityType: 'EMPLOYEE_CREATE',
          action: 'CREATE',
          clientRecordId: 'local-emp-1',
          payload: {
            fullName: 'Yacine Khelifi',
            roleTitle: 'Peintre industriel',
            department: 'Chantiers',
            contractType: 'CDD',
            phone: '0550998877',
          },
        },
        {
          idempotencyKey: 'android-blocked-finance-1',
          entityType: 'FINANCE_TRANSACTION',
          action: 'CREATE',
          payload: { amountMinor: 1000 },
        },
      ],
    });
    assert.equal(firstPush.status, 200);
    assert.equal(firstPush.data.results[0].status, 'SYNCED');
    assert.equal(firstPush.data.results[1].status, 'POLICY_REJECTED');

    // Replay same operation key after network drop => DUPLICATE (no double insert)
    const replayPush = await apiJson('POST', '/api/sync/push', {
      deviceId: 'android-field-01',
      operations: [
        {
          idempotencyKey: 'android-emp-sync-1',
          entityType: 'EMPLOYEE_CREATE',
          action: 'CREATE',
          clientRecordId: 'local-emp-1',
          payload: {
            fullName: 'Yacine Khelifi',
            roleTitle: 'Peintre industriel',
            department: 'Chantiers',
            contractType: 'CDD',
            phone: '0550998877',
          },
        },
      ],
    });
    assert.equal(replayPush.status, 200);
    assert.equal(replayPush.data.results[0].status, 'DUPLICATE');
  });
});
