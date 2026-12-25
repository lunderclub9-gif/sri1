import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import ExcelJS from 'exceljs';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-v130-'));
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

let server: http.Server;
let baseUrl = '';
let token = '';
let customerId = '';
let supplierId = '';
let projectId = '';
let accountId = '';
let productId = '';
let employeeId = '';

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

  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Invalid test address');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const setup = await apiJson('POST', '/api/auth/setup', {
    fullName: 'Direction Intégration',
    email: 'v130@revetement.local',
    password: 'StrongPassword!2026',
    companyName: 'REVÊTEMENT v1.3 Test',
  });
  assert.equal(setup.status, 200);
  token = String(setup.data.token);

  const customer = await apiJson('POST', '/api/partners', {
    kind: 'CUSTOMER',
    name: 'Client Industriel DZ',
    phone: '0550112233',
  });
  assert.equal(customer.status, 201);
  customerId = String(customer.data.id);

  const supplier = await apiJson('POST', '/api/partners', {
    kind: 'SUPPLIER',
    name: 'Fournisseur Résines Alger',
    phone: '0550445566',
  });
  assert.equal(supplier.status, 201);
  supplierId = String(supplier.data.id);

  const acts = await apiJson('GET', '/api/activities');
  let activityId = acts.data?.[0]?.id ? String(acts.data[0].id) : '';
  if (!activityId) {
    const createdAct = await apiJson('POST', '/api/activities', {
      displayName: 'Revêtement époxy',
      description: 'Sol industriel',
      colorHex: '#8E1E3C',
    });
    assert.equal(createdAct.status, 201);
    activityId = String(createdAct.data.id);
  }

  const project = await apiJson('POST', '/api/projects', {
    name: 'Hangar Époxy Rouiba',
    customerId,
    siteAddress: 'Zone industrielle Rouiba',
    surfaceM2: 500,
    budgetMinor: 50_000_000,
    startDate: '2026-03-01',
    dueDate: '2026-06-30',
    activityIds: [activityId],
  });
  assert.equal(project.status, 201);
  projectId = String(project.data.id);

  const account = await apiJson('POST', '/api/finance/accounts', {
    name: 'Banque Principale BNA',
    kind: 'BANK',
    balanceMinor: 100_000_000, // 1 000 000 DA
  });
  assert.equal(account.status, 201);
  accountId = String(account.data.id);

  const product = await apiJson('POST', '/api/stock/products', {
    name: 'Résine Époxy Bi-Composant',
    category: 'Résines',
    unit: 'kg',
    warehouse: 'Entrepôt Alger',
    availableQty: 10,
    minQty: 20,
    unitCostMinor: 200_000, // 2 000 DA/kg
    supplierId,
  });
  assert.equal(product.status, 201);
  productId = String(product.data.id);
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('v1.3.0 integrated ERP workflows & payroll XLSX', () => {
  it('links PO receipt -> stock IN cost -> APPROVED expense -> project cost -> partial/final supplier payment', async () => {
    const po = await apiJson('POST', '/api/stock/purchase-orders', {
      supplierId,
      projectId,
      productId,
      quantity: 20,
      unitCostMinor: 200_000, // 2 000 DA/kg -> HT 40 000 DA, TVA 19% 7 600 DA, TTC 47 600 DA
      tvaRateBps: 1900,
      expectedDate: '2026-03-15',
    });
    assert.equal(po.status, 201);
    const poId = String(po.data.id);
    assert.equal(po.data.totalTtcMinor, 4_760_000);

    const receive = await apiJson('POST', `/api/stock/purchase-orders/${poId}/receive`, {});
    assert.equal(receive.status, 200);
    assert.ok(receive.data.expenseId);
    const expenseId = String(receive.data.expenseId);

    // Stock increased from 10 to 30, movement stores unit_cost_minor snapshot
    const stock = await apiJson('GET', '/api/stock');
    assert.equal(stock.status, 200);
    const prod = stock.data.products.find((p: { id: string }) => p.id === productId);
    assert.equal(prod.availableQty, 30);
    const inMove = stock.data.movements.find((m: { purchaseOrderId: string | null }) => m.purchaseOrderId === poId);
    assert.ok(inMove);
    assert.equal(inMove.unitCostMinor, 200_000);
    assert.equal(inMove.supplierId, supplierId);

    // Project actual_cost_minor synced with APPROVED expense HT (4 000 000 centimes)
    const projAfterPo = await apiJson('GET', '/api/projects');
    const pRow = projAfterPo.data.find((p: { id: string }) => p.id === projectId);
    assert.equal(pRow.actualCostMinor, 4_000_000);

    // Supplier balances shows exact single liability (no double counting PO + linked expense!)
    const bal1 = await apiJson('GET', '/api/finance/supplier-balances');
    assert.equal(bal1.status, 200);
    const supBal = bal1.data.balances.find((b: { supplierId: string }) => b.supplierId === supplierId);
    assert.equal(supBal.totalInvoicedMinor, 4_760_000);
    assert.equal(supBal.remainingDueMinor, 4_760_000);

    // Partial supplier payment with idempotency replay
    const key1 = 'sup-pay-key-1';
    const sp1 = await apiJson(
      'POST',
      '/api/finance/supplier-payments',
      {
        supplierId,
        purchaseOrderId: poId,
        accountId,
        amountMinor: 2_000_000,
        paymentDate: '2026-03-16',
        method: 'BANK_TRANSFER',
        reference: 'VIR-SUP-01',
      },
      { 'Idempotency-Key': key1 }
    );
    assert.equal(sp1.status, 201);
    const sp1Replay = await apiJson(
      'POST',
      '/api/finance/supplier-payments',
      {
        supplierId,
        purchaseOrderId: poId,
        accountId,
        amountMinor: 2_000_000,
        paymentDate: '2026-03-16',
        method: 'BANK_TRANSFER',
        reference: 'VIR-SUP-01',
      },
      { 'Idempotency-Key': key1 }
    );
    assert.equal(sp1Replay.status, 201);
    assert.equal(sp1Replay.headers.get('x-idempotent-replay'), 'true');
    assert.equal(sp1Replay.data.duplicate, true);

    // Final supplier payment settles linked expense to PAID
    const sp2 = await apiJson('POST', '/api/finance/supplier-payments', {
      supplierId,
      expenseId,
      accountId,
      amountMinor: 2_760_000,
      paymentDate: '2026-03-20',
      method: 'CHECK',
      reference: 'CHQ-SUP-02',
    });
    assert.equal(sp2.status, 201);
    assert.equal(sp2.data.status, 'PAID');

    const finAfter = await apiJson('GET', '/api/finance/summary');
    const accAfter = finAfter.data.accounts.find((a: { id: string }) => a.id === accountId);
    assert.equal(accAfter.balanceMinor, 100_000_000 - 4_760_000);
    const expAfter = finAfter.data.expenses.find((e: { id: string }) => e.id === expenseId);
    assert.equal(expAfter.status, 'PAID');
    assert.equal(expAfter.paidMinor, 4_760_000);
  });

  it('syncs project actual cost on stock OUT and records warehouse transfers cleanly', async () => {
    const outMove = await apiJson('POST', '/api/stock/movements', {
      productId,
      kind: 'OUT',
      quantity: 5, // 5 * 200_000 = 1_000_000 centimes
      projectId,
      reason: 'Consommation chantier zone A',
    });
    assert.equal(outMove.status, 201);

    const projAfterOut = await apiJson('GET', '/api/projects');
    const pRow = projAfterOut.data.find((p: { id: string }) => p.id === projectId);
    assert.equal(pRow.actualCostMinor, 5_000_000); // 4_000_000 expense HT + 1_000_000 OUT material cost

    const trf = await apiJson('POST', '/api/stock/transfers', {
      productId,
      toWarehouse: 'Dépôt Oran',
      quantity: 5,
      reason: 'Approvisionnement équipe ouest',
    });
    assert.equal(trf.status, 201);
    assert.equal(trf.data.fromWarehouse, 'Entrepôt Alger');
    assert.equal(trf.data.toWarehouse, 'Dépôt Oran');

    const trfList = await apiJson('GET', '/api/stock/transfers');
    assert.equal(trfList.status, 200);
    assert.equal(trfList.data.transfers.length, 1);
  });

  it('enforces idempotency on customer invoice payments', async () => {
    const inv = await apiJson('POST', '/api/finance/invoices', {
      type: 'INVOICE',
      customerId,
      projectId,
      issueDate: '2026-03-01',
      dueDate: '2026-04-01',
      lines: [
        {
          description: 'Application revêtement époxy',
          quantity: 100,
          unit: 'm²',
          unitPriceMinor: 100_000, // 1 000 DA/m²
          tvaRateBps: 1900,
        },
      ],
    });
    assert.equal(inv.status, 201);
    const invId = String(inv.data.id);

    const finBefore = await apiJson('GET', '/api/finance/summary');
    const balBefore = finBefore.data.accounts.find((a: { id: string }) => a.id === accountId).balanceMinor;

    const pKey = 'cust-pay-idemp-1';
    const p1 = await apiJson(
      'POST',
      '/api/finance/payments',
      {
        invoiceId: invId,
        amountMinor: 5_000_000,
        paymentDate: '2026-03-10',
        method: 'BANK_TRANSFER',
        accountId,
        reference: 'VIR-CLI-01',
      },
      { 'Idempotency-Key': pKey }
    );
    assert.equal(p1.status, 201);

    const p2 = await apiJson(
      'POST',
      '/api/finance/payments',
      {
        invoiceId: invId,
        amountMinor: 5_000_000,
        paymentDate: '2026-03-10',
        method: 'BANK_TRANSFER',
        accountId,
        reference: 'VIR-CLI-01',
      },
      { 'Idempotency-Key': pKey }
    );
    assert.equal(p2.status, 201);
    assert.equal(p2.headers.get('x-idempotent-replay'), 'true');

    const finAfter = await apiJson('GET', '/api/finance/summary');
    const balAfter = finAfter.data.accounts.find((a: { id: string }) => a.id === accountId).balanceMinor;
    assert.equal(balAfter, balBefore + 5_000_000);
  });

  it('runs attendance -> payroll run -> idempotent partial/final salary payment -> 5-sheet XLSX export', async () => {
    const emp = await apiJson('POST', '/api/hr/employees', {
      fullName: 'Karim Benali',
      roleTitle: 'Applicateur senior',
      department: 'Opérations',
      contractType: 'CDI',
      baseSalaryMinor: 6_000_000, // 60 000 DA
      hourlyRateMinor: 50_000, // 500 DA/h
    });
    assert.equal(emp.status, 201);
    employeeId = String(emp.data.id);

    const att = await apiJson('POST', '/api/hr/attendance', {
      employeeId,
      workDate: '2026-03-12',
      status: 'PRESENT',
      hoursWorked: 8,
      overtimeHours: 4, // 4 * 50_000 = 200_000 centimes
      notes: 'Finition urgence',
    });
    assert.equal(att.status, 201);

    const run = await apiJson('POST', '/api/hr/payroll/runs', {
      periodKey: '2026-03',
    });
    assert.equal(run.status, 201);
    assert.equal(run.data.validationStatus, 'REQUIRES_PROFESSIONAL_VALIDATION');
    assert.equal(run.data.totalGrossMinor, 6_200_000);
    assert.equal(run.data.totalNetMinor, 6_200_000);

    const runsList = await apiJson('GET', '/api/hr/payroll/runs');
    const createdRun = runsList.data.runs.find((r: { id: string }) => r.id === run.data.id);
    const itemId = String(createdRun.items[0].id);

    // Partial payment with idempotency replay
    const payKey = 'payroll-pay-1';
    const pay1 = await apiJson(
      'POST',
      `/api/hr/payroll/items/${itemId}/pay`,
      {
        accountId,
        amountMinor: 3_000_000,
        paymentDate: '2026-03-28',
        method: 'BANK_TRANSFER',
        reference: 'SAL-03-A',
      },
      { 'Idempotency-Key': payKey }
    );
    assert.equal(pay1.status, 201);
    assert.equal(pay1.data.itemStatus, 'PARTIAL');
    assert.equal(pay1.data.runStatus, 'PARTIAL');

    const pay1Replay = await apiJson(
      'POST',
      `/api/hr/payroll/items/${itemId}/pay`,
      {
        accountId,
        amountMinor: 3_000_000,
        paymentDate: '2026-03-28',
        method: 'BANK_TRANSFER',
        reference: 'SAL-03-A',
      },
      { 'Idempotency-Key': payKey }
    );
    assert.equal(pay1Replay.status, 201);
    assert.equal(pay1Replay.headers.get('x-idempotent-replay'), 'true');

    // Final payment settles run to PAID and records SALAIRE expenses
    const pay2 = await apiJson('POST', `/api/hr/payroll/items/${itemId}/pay`, {
      accountId,
      amountMinor: 3_200_000,
      paymentDate: '2026-03-30',
      method: 'CASH',
      reference: 'SAL-03-B',
    });
    assert.equal(pay2.status, 201);
    assert.equal(pay2.data.itemStatus, 'PAID');
    assert.equal(pay2.data.runStatus, 'PAID');

    const fin = await apiJson('GET', '/api/finance/summary');
    const salaryExpenses = fin.data.expenses.filter((e: { category: string }) => e.category === 'SALAIRE');
    assert.equal(salaryExpenses.length, 2);

    // Download and verify 5-sheet XLSX workbook
    const xlsxRes = await fetch(`${baseUrl}/api/hr/payroll/export/xlsx?runId=${encodeURIComponent(String(run.data.id))}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(xlsxRes.status, 200);
    const buf = Buffer.from(await xlsxRes.arrayBuffer());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);

    const sheetNames = wb.worksheets.map((ws) => ws.name);
    assert.deepEqual(sheetNames, ['Résumé', 'Personnel', 'Détail des salaires', 'Paiements', 'Historique']);

    assert.ok(wb.getWorksheet('Personnel')!.rowCount >= 2);
    assert.ok(wb.getWorksheet('Détail des salaires')!.rowCount >= 2);
    const paySheet = wb.getWorksheet('Paiements')!;
    assert.equal(paySheet.rowCount, 4); // header + 2 payments + TOTAL formula row
    assert.equal(paySheet.getRow(4).getCell(1).value, 'TOTAL');
    assert.deepEqual(paySheet.getRow(4).getCell(6).value, { formula: 'SUM(F2:F3)' });
    assert.equal(wb.getWorksheet('Historique')!.rowCount, 2); // header + 1 run
  });
});
