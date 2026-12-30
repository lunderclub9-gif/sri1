import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-3co-accept-'));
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
const { accountingRouter } = await import('../routes/accounting');
const { payrollRouter } = await import('../routes/payroll');
const { taxRouter } = await import('../routes/tax');

let server: http.Server;
let baseUrl = '';
let token = '';
const periodKey = new Date().toISOString().slice(0, 7);

interface CompanySpec {
  key: 'alpha' | 'beta' | 'gamma';
  name: string;
  employeeName: string;
  customerName: string;
  supplierName: string;
  projectName: string;
  bankName: string;
  openingMinor: number;
  quoteHtMinor: number;
  poQty: number;
  poUnitCostMinor: number;
  expenseHtMinor: number;
  stockOutQty: number;
}

interface CompanyState {
  spec: CompanySpec;
  companyId: string;
  employeeId: string;
  customerId: string;
  supplierId: string;
  accountId: string;
  projectId: string;
  quoteId: string;
  invoiceId: string;
  invoiceNumber: string;
  invoiceTtcMinor: number;
  productId: string;
  poId: string;
  poTtcMinor: number;
  expenseId: string;
  customerPaymentId: string;
  supplierPaymentId: string;
  journalEntryId: string;
}

const SPECS: CompanySpec[] = [
  {
    key: 'alpha',
    name: '[TEST] Alpha Revêtements',
    employeeName: '[TEST] Amine Alpha',
    customerName: '[TEST] Client Alpha Construction',
    supplierName: '[TEST] Fournisseur Alpha Chimie',
    projectName: '[TEST] Hangar Alpha Blida',
    bankName: 'Banque Alpha BNA',
    openingMinor: 100_000_00,
    quoteHtMinor: 200_000_00,
    poQty: 10,
    poUnitCostMinor: 2_000_00,
    expenseHtMinor: 15_000_00,
    stockOutQty: 4,
  },
  {
    key: 'beta',
    name: '[TEST] Beta Industrielle',
    employeeName: '[TEST] Nadia Beta',
    customerName: '[TEST] Client Beta Logistique',
    supplierName: '[TEST] Fournisseur Beta Résines',
    projectName: '[TEST] Dépôt Beta Oran',
    bankName: 'Banque Beta BEA',
    openingMinor: 250_000_00,
    quoteHtMinor: 350_000_00,
    poQty: 20,
    poUnitCostMinor: 3_000_00,
    expenseHtMinor: 25_000_00,
    stockOutQty: 5,
  },
  {
    key: 'gamma',
    name: '[TEST] Gamma Maintenance',
    employeeName: '[TEST] Karim Gamma',
    customerName: '[TEST] Client Gamma Agro',
    supplierName: '[TEST] Fournisseur Gamma Outils',
    projectName: '[TEST] Usine Gamma Sétif',
    bankName: 'Banque Gamma CPA',
    openingMinor: 500_000_00,
    quoteHtMinor: 500_000_00,
    poQty: 15,
    poUnitCostMinor: 4_000_00,
    expenseHtMinor: 35_000_00,
    stockOutQty: 6,
  },
];

const states: CompanyState[] = [];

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
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

async function switchCompany(companyId: string) {
  const res = await apiJson('POST', '/api/companies/switch', { companyId });
  assert.equal(res.status, 200, `Failed to switch to ${companyId}: ${JSON.stringify(res.data)}`);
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
  app.use('/api', accountingRouter);
  app.use('/api', payrollRouter);
  app.use('/api', taxRouter);

  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Invalid test address');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const setup = await apiJson('POST', '/api/auth/setup', {
    fullName: '[TEST] Owner Multi-Sociétés',
    email: 'three-company-test@revetement.local',
    password: 'StrongPassword!2026',
    companyName: SPECS[0].name,
    currency: 'DZD',
  });
  assert.equal(setup.status, 200);
  token = String(setup.data.token);
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Three-company full business lifecycle acceptance suite', () => {
  it('executes the complete end-to-end ERP workflow independently for 3 companies', async () => {
    for (let i = 0; i < SPECS.length; i++) {
      const spec = SPECS[i];
      let companyId = 'default';

      if (i > 0) {
        const cmpRes = await apiJson('POST', '/api/companies', {
          name: spec.name,
          currency: 'DZD',
          country: 'DZ',
        });
        assert.equal(cmpRes.status, 201, `Company creation failed for ${spec.name}: ${JSON.stringify(cmpRes.data)}`);
        companyId = String(cmpRes.data.company?.id || cmpRes.data.id);
      }

      await switchCompany(companyId);

      // Employee onboarding
      const emp = await apiJson('POST', '/api/hr/employees', {
        fullName: spec.employeeName,
        roleTitle: 'Responsable chantier',
        department: 'Production',
        contractType: 'CDI',
        baseSalaryMinor: 75_000_00 + i * 10_000_00,
        hourlyRateMinor: 450_00,
      });
      assert.equal(emp.status, 201);

      // Customer & supplier creation
      const cust = await apiJson('POST', '/api/partners', {
        kind: 'CUSTOMER',
        name: spec.customerName,
        contactName: `Contact ${spec.key}`,
        phone: `066000000${i}`,
      });
      assert.equal(cust.status, 201);

      const sup = await apiJson('POST', '/api/partners', {
        kind: 'SUPPLIER',
        name: spec.supplierName,
        contactName: `Vendeur ${spec.key}`,
        phone: `055000000${i}`,
      });
      assert.equal(sup.status, 201);

      // Bank account
      const acc = await apiJson('POST', '/api/finance/accounts', {
        name: spec.bankName,
        kind: 'BANK',
        iban: `0010000000000${i}`,
        currency: 'DZD',
        balanceMinor: spec.openingMinor,
      });
      assert.equal(acc.status, 201);

      // Activity & Project
      let acts = await apiJson('GET', '/api/activities');
      let activityId = acts.data?.[0]?.id;
      if (!activityId) {
        const createdAct = await apiJson('POST', '/api/activities', {
          displayName: `Application ${spec.key}`,
          colorHex: '#A21F56',
        });
        assert.equal(createdAct.status, 201);
        activityId = createdAct.data.id;
      }

      const prj = await apiJson('POST', '/api/projects', {
        name: spec.projectName,
        customerId: cust.data.id,
        siteAddress: `Zone Industrielle ${spec.key}`,
        surfaceM2: 300 + i * 100,
        budgetMinor: spec.quoteHtMinor * 2,
        startDate: `${periodKey}-01`,
        dueDate: `${periodKey}-28`,
        activityIds: [activityId],
      });
      assert.equal(prj.status, 201);

      // Quotation -> Sales Invoice conversion
      const quote = await apiJson('POST', '/api/finance/invoices', {
        type: 'QUOTE',
        customerId: cust.data.id,
        projectId: prj.data.id,
        issueDate: `${periodKey}-05`,
        dueDate: `${periodKey}-25`,
        lines: [
          {
            description: `Travaux ${spec.name}`,
            quantity: 1,
            unit: 'forfait',
            unitPriceMinor: spec.quoteHtMinor,
            tvaRateBps: 1900,
          },
        ],
      });
      assert.equal(quote.status, 201);

      const converted = await apiJson('POST', `/api/finance/invoices/${quote.data.id}/convert`, {
        target: 'INVOICE',
      });
      assert.equal(converted.status, 201, `Quote conversion failed: ${JSON.stringify(converted.data)}`);
      const invoiceId = String(converted.data.id);
      const invoiceNumber = String(converted.data.number);
      const invoiceTtcMinor = Math.round(spec.quoteHtMinor * 1.19);
      assert.equal(converted.data.totalTtcMinor, invoiceTtcMinor);

      // Stock product using the EXACT SAME SKU across all 3 companies
      const prod = await apiJson('POST', '/api/stock/products', {
        sku: 'SHARED-RESIN-01',
        name: `Résine Époxy (${spec.key})`,
        category: 'Résines',
        unit: 'kg',
        warehouse: 'Dépôt Principal',
        availableQty: 5,
        minQty: 2,
        unitCostMinor: spec.poUnitCostMinor,
        supplierId: sup.data.id,
      });
      assert.equal(prod.status, 201, `Shared SKU rejected in ${spec.name}: ${JSON.stringify(prod.data)}`);

      // Purchase Order -> Receive
      const po = await apiJson('POST', '/api/stock/purchase-orders', {
        supplierId: sup.data.id,
        projectId: prj.data.id,
        productId: prod.data.id,
        quantity: spec.poQty,
        unitCostMinor: spec.poUnitCostMinor,
        tvaRateBps: 1900,
        expectedDate: `${periodKey}-15`,
      });
      assert.equal(po.status, 201);
      const poTtcMinor = Math.round(spec.poQty * spec.poUnitCostMinor * 1.19);
      assert.equal(po.data.totalTtcMinor, poTtcMinor);

      const rec = await apiJson('POST', `/api/stock/purchase-orders/${po.data.id}/receive`, {});
      assert.equal(rec.status, 200);

      // Stock movement OUT linked to project
      const mv = await apiJson('POST', '/api/stock/movements', {
        productId: prod.data.id,
        kind: 'OUT',
        quantity: spec.stockOutQty,
        projectId: prj.data.id,
        reason: `Sortie chantier ${spec.key}`,
      });
      assert.equal(mv.status, 201);

      const stockAfter = await apiJson('GET', '/api/stock');
      const updatedProd = stockAfter.data.products.find((p: { id: string }) => p.id === prod.data.id);
      assert.equal(updatedProd.availableQty, 5 + spec.poQty - spec.stockOutQty);

      // Operating expense
      const exp = await apiJson('POST', '/api/finance/expenses', {
        category: 'Logistique',
        description: `Transport chantier ${spec.key}`,
        projectId: prj.data.id,
        amountHtMinor: spec.expenseHtMinor,
        tvaRateBps: 1900,
        expenseDate: `${periodKey}-12`,
      });
      assert.equal(exp.status, 201);

      // Customer payment & supplier payment
      const custPay = await apiJson(
        'POST',
        '/api/finance/payments',
        {
          invoiceId,
          accountId: acc.data.id,
          amountMinor: invoiceTtcMinor,
          paymentDate: `${periodKey}-18`,
          method: 'BANK_TRANSFER',
          reference: `VIR-CL-${spec.key.toUpperCase()}`,
        },
        { 'Idempotency-Key': `3co-cust-${spec.key}` }
      );
      assert.equal(custPay.status, 201);

      const supPay = await apiJson('POST', '/api/finance/supplier-payments', {
        supplierId: sup.data.id,
        accountId: acc.data.id,
        purchaseOrderId: po.data.id,
        amountMinor: poTtcMinor,
        paymentDate: `${periodKey}-19`,
        method: 'BANK_TRANSFER',
        reference: `VIR-FR-${spec.key.toUpperCase()}`,
      });
      assert.equal(supPay.status, 201);

      // Accounting journal entry
      const je = await apiJson('POST', '/api/accounting/entries', {
        entryDate: `${periodKey}-20`,
        journalCode: 'BQ',
        description: `Écriture d'ouverture ${spec.name}`,
        lines: [
          { accountCode: '512', label: `Banque ${spec.key}`, debitMinor: spec.openingMinor, creditMinor: 0 },
          { accountCode: '101', label: `Capital ${spec.key}`, debitMinor: 0, creditMinor: spec.openingMinor },
        ],
      });
      assert.equal(je.status, 201);

      // Bank reconciliation
      const t1 = await apiJson('POST', '/api/finance/reconciliations/toggle-entry', {
        sourceType: 'PAYMENT',
        sourceId: custPay.data.id,
        accountId: acc.data.id,
        reconciled: true,
      });
      assert.equal(t1.status, 200);
      const t2 = await apiJson('POST', '/api/finance/reconciliations/toggle-entry', {
        sourceType: 'SUPPLIER_PAYMENT',
        sourceId: supPay.data.id,
        accountId: acc.data.id,
        reconciled: true,
      });
      assert.equal(t2.status, 200);

      const expectedBankMinor = spec.openingMinor + invoiceTtcMinor - poTtcMinor;
      const bankRec = await apiJson('POST', '/api/finance/reconciliations', {
        accountId: acc.data.id,
        statementDate: `${periodKey}-21`,
        statementBalanceMinor: expectedBankMinor,
        notes: `Rapprochement ${spec.name}`,
      });
      assert.equal(bankRec.status, 201);
      assert.equal(bankRec.data.status, 'BALANCED');
      assert.equal(bankRec.data.differenceMinor, 0);

      // Project profitability
      const prof = await apiJson('GET', `/api/projects/${prj.data.id}/profitability`);
      assert.equal(prof.status, 200);
      assert.ok(prof.data, 'Profitability report must return data');

      // Trial Balance, Cash Flow, and AR/AP summary
      const tb = await apiJson('GET', '/api/accounting/trial-balance');
      assert.equal(tb.status, 200);
      const cf = await apiJson('GET', '/api/accounting/cash-flow');
      assert.equal(cf.status, 200);
      assert.equal(cf.data.netChangeMinor, spec.openingMinor);
      const arAp = await apiJson('GET', '/api/accounting/ar-ap-summary');
      assert.equal(arAp.status, 200);

      states.push({
        spec,
        companyId,
        employeeId: emp.data.id,
        customerId: cust.data.id,
        supplierId: sup.data.id,
        accountId: acc.data.id,
        projectId: prj.data.id,
        quoteId: quote.data.id,
        invoiceId,
        invoiceNumber,
        invoiceTtcMinor,
        productId: prod.data.id,
        poId: po.data.id,
        poTtcMinor,
        expenseId: exp.data.id,
        customerPaymentId: custPay.data.id,
        supplierPaymentId: supPay.data.id,
        journalEntryId: je.data.id,
      });
    }
  });

  it('enforces strict 3-way isolation across all modules and financial reports', async () => {
    assert.equal(states.length, 3);

    for (const current of states) {
      await switchCompany(current.companyId);
      const others = states.filter((s) => s.companyId !== current.companyId);

      // Partners isolation
      const partners = await apiJson('GET', '/api/partners');
      assert.equal(partners.status, 200);
      const partnerIds = new Set((partners.data as Array<{ id: string }>).map((p) => p.id));
      assert.ok(partnerIds.has(current.customerId) && partnerIds.has(current.supplierId));
      for (const o of others) {
        assert.ok(!partnerIds.has(o.customerId), `Leaked customer from ${o.spec.name} into ${current.spec.name}`);
        assert.ok(!partnerIds.has(o.supplierId), `Leaked supplier from ${o.spec.name} into ${current.spec.name}`);
      }

      // Projects isolation + cross-company direct ID access blocked
      const projects = await apiJson('GET', '/api/projects');
      assert.equal(projects.status, 200);
      const projectIds = new Set((projects.data as Array<{ id: string }>).map((p) => p.id));
      assert.ok(projectIds.has(current.projectId));
      for (const o of others) {
        assert.ok(!projectIds.has(o.projectId), `Leaked project from ${o.spec.name} into ${current.spec.name}`);
        const crossProf = await apiJson('GET', `/api/projects/${o.projectId}/profitability`);
        assert.equal(crossProf.status, 404, `Cross-company profitability must 404`);
      }

      // Stock isolation
      const stock = await apiJson('GET', '/api/stock');
      assert.equal(stock.status, 200);
      assert.equal(stock.data.products.length, 1);
      assert.equal(stock.data.products[0].id, current.productId);
      assert.equal(stock.data.purchaseOrders.length, 1);
      assert.equal(stock.data.purchaseOrders[0].id, current.poId);

      // HR isolation
      const hr = await apiJson('GET', '/api/hr');
      assert.equal(hr.status, 200);
      const empIds = new Set((hr.data.employees as Array<{ id: string }>).map((e) => e.id));
      assert.ok(empIds.has(current.employeeId));
      for (const o of others) {
        assert.ok(!empIds.has(o.employeeId), `Leaked employee from ${o.spec.name} into ${current.spec.name}`);
      }

      // Finance summary isolation
      const summary = await apiJson('GET', '/api/finance/summary');
      assert.equal(summary.status, 200);
      const invIds = new Set((summary.data.invoices as Array<{ id: string }>).map((inv) => inv.id));
      assert.ok(invIds.has(current.invoiceId));
      for (const o of others) {
        assert.ok(!invIds.has(o.invoiceId), `Leaked invoice from ${o.spec.name} into ${current.spec.name}`);
      }

      // Reconciliation isolation
      const recs = await apiJson('GET', '/api/finance/reconciliations');
      assert.equal(recs.status, 200);
      assert.equal(recs.data.reconciliations.length, 1);
      assert.equal(recs.data.reconciliations[0].accountId, current.accountId);

      // Accounting isolation & exact per-company cash flow
      const entries = await apiJson('GET', '/api/accounting/entries');
      assert.equal(entries.status, 200);
      const entryIds = new Set((entries.data as Array<{ id: string }>).map((e) => e.id));
      assert.ok(entryIds.has(current.journalEntryId));
      for (const o of others) {
        assert.ok(!entryIds.has(o.journalEntryId), `Leaked journal entry from ${o.spec.name} into ${current.spec.name}`);
      }

      const cf = await apiJson('GET', '/api/accounting/cash-flow');
      assert.equal(cf.status, 200);
      assert.equal(cf.data.netChangeMinor, current.spec.openingMinor);
    }
  });
});
