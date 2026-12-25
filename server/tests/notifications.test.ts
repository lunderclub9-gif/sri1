import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-notif-test-'));
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = path.join(tmpDir, 'uploads');
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const monitorMod = await import('../monitor');
const { authRouter } = await import('../routes/auth');
const { operationsRouter } = await import('../routes/operations');

let server: http.Server;
let baseUrl = '';
let ownerToken = '';

async function apiJson(method: string, urlPath: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (ownerToken) headers.Authorization = `Bearer ${ownerToken}`;

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

function isoOffsetDays(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

before(async () => {
  dbMod.getDb();

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(authMod.attachAuth);
  app.use('/api/auth', authRouter);
  app.use('/api', operationsRouter);

  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Invalid test address');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const setup = await apiJson('POST', '/api/auth/setup', {
    fullName: 'Direction Notif',
    email: 'notif-owner@revetement.local',
    password: 'StrongPassword!2026',
    companyName: 'REVÊTEMENT Test',
  });
  assert.ok(setup.status === 200 || setup.status === 201, `Unexpected setup status ${setup.status}`);
  ownerToken = String(setup.data.token || '');
  assert.ok(ownerToken.length > 10);
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('End-to-end notification and reminder engine', () => {
  it('monitors real contracts, documents, stock thresholds, stock-out, overdue invoices, and deduplicates across re-runs', async () => {
    const db = dbMod.getDb();
    const now = new Date().toISOString();

    // Seed real test entities directly in isolated temp DB
    db.prepare(
      `INSERT INTO partners (id, kind, code, name, contact_name, email, phone, address, tax_id, notes, is_archived, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run('prt-1', 'CUSTOMER', 'CLI-001', 'Client Indus SA', 'M. Karim', 'karim@test.dz', '0550000000', 'Alger', 'NIF-01', '', now);

    // Contract expiring in 7 days -> should hit INT_7
    db.prepare(
      `INSERT INTO contracts (id, reference, title, kind, partner_id, status, start_date, end_date, renewal_notice_days, auto_renew, value_minor, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('ctr-7d', 'CTR-2026-07', 'Maintenance annuelle', 'CLIENT_CONTRACT', 'prt-1', 'ACTIVE', isoOffsetDays(-100), isoOffsetDays(7), 0, 0, 500000, '', now);

    // Document expiring in 5 days -> should hit INT_7
    db.prepare(
      `INSERT INTO documents (id, title, category, file_name, mime_type, size_bytes, linked_type, linked_id, linked_label, version, uploaded_by, access_level, is_archived, is_trashed, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('doc-5d', 'Certificat ISO 9001', 'TECHNICAL_SHEET', 'iso.pdf', 'application/pdf', 1200, 'GENERAL', null, 'Siège', 1, 'Direction', 'COMPANY', 0, 0, isoOffsetDays(5), now);

    // Stock below minimum & out of stock
    db.prepare(
      `INSERT INTO stock_products (id, sku, name, category, unit, warehouse, available_qty, reserved_qty, min_qty, unit_cost_minor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('prd-low', 'PNT-01', 'Primaire Époxy', 'Peinture', 'L', 'Dépôt A', 5, 0, 20, 120000);
    db.prepare(
      `INSERT INTO stock_products (id, sku, name, category, unit, warehouse, available_qty, reserved_qty, min_qty, unit_cost_minor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('prd-out', 'SLV-00', 'Solvant Diluant', 'Solvant', 'L', 'Dépôt A', 0, 0, 10, 80000);

    // Overdue invoice
    db.prepare(
      `INSERT INTO invoices (id, number, type, customer_id, status, issue_date, due_date, currency, total_ht_minor, total_tva_minor, total_ttc_minor, paid_minor, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('inv-over', 'FAC-2026-99', 'INVOICE', 'prt-1', 'OVERDUE', isoOffsetDays(-40), isoOffsetDays(-10), 'DZD', 100000, 19000, 119000, 0, '', now);

    // First run (boot catch-up)
    const run1 = monitorMod.runMonitoringChecks('boot');
    assert.ok(run1.inserted >= 5, `Expected at least 5 real alerts, got ${run1.inserted}`);

    // Second run simulates server restart / scheduled cycle -> zero duplicates
    const run2 = monitorMod.runMonitoringChecks('interval');
    assert.equal(run2.inserted, 0, 'Re-running monitoring checks must not duplicate notifications');
    assert.ok(run2.skippedDuplicates >= 5);

    // Check API list and categories
    const allRes = await apiJson('GET', '/api/notifications');
    assert.equal(allRes.status, 200);
    const items = allRes.data as Array<{ id: string; dedupeKey: string; category: string; priority: string; linkedModule: string; intervalDays: number | null; isRead: boolean }>;

    const contractNotif = items.find((n) => n.linkedModule === 'contracts' && n.dedupeKey.includes('ctr-7d'));
    assert.ok(contractNotif, 'Contract expiring in 7d alert missing');
    assert.equal(contractNotif.intervalDays, 7);

    const docNotif = items.find((n) => n.linkedModule === 'documents' && n.dedupeKey.includes('doc-5d'));
    assert.ok(docNotif, 'Document expiring soon alert missing');

    const stockOutNotif = items.find((n) => n.dedupeKey.includes('STOCK_OUT:prd-out'));
    assert.ok(stockOutNotif, 'Out-of-stock alert missing');
    assert.equal(stockOutNotif.priority, 'URGENT');

    const stockLowNotif = items.find((n) => n.dedupeKey.includes('STOCK_LOW:prd-low'));
    assert.ok(stockLowNotif, 'Low stock alert missing');

    const invoiceNotif = items.find((n) => n.dedupeKey.includes('INV_DUE:inv-over'));
    assert.ok(invoiceNotif, 'Overdue invoice alert missing');
    assert.equal(invoiceNotif.priority, 'URGENT');
    assert.equal(invoiceNotif.category, 'FINANCE');

    // Category filters
    const stockOnly = await apiJson('GET', '/api/notifications?filter=stock');
    assert.equal(stockOnly.status, 200);
    assert.equal(stockOnly.data.length, 2);

    const financeOnly = await apiJson('GET', '/api/notifications?filter=finance');
    assert.equal(financeOnly.status, 200);
    assert.equal(financeOnly.data.length, 1);

    // Unread count + mark read + mark all read
    const countBefore = await apiJson('GET', '/api/notifications/unread-count');
    assert.equal(countBefore.status, 200);
    assert.ok(countBefore.data.unread >= 5);

    const markOne = await apiJson('PATCH', `/api/notifications/${contractNotif.id}`, { isRead: true });
    assert.equal(markOne.status, 200);

    const countAfterOne = await apiJson('GET', '/api/notifications/unread-count');
    assert.equal(countAfterOne.data.unread, countBefore.data.unread - 1);

    // Preferences save & load
    const prefSave = await apiJson('PUT', '/api/notifications/preferences', {
      desktopEnabled: true,
      mobileEnabled: true,
      minPriority: 'HIGH',
      quietHoursEnabled: true,
      quietStartHour: 22,
      quietEndHour: 7,
      categories: { STOCK: false, FINANCE: true },
    });
    assert.equal(prefSave.status, 200);
    const prefLoad = await apiJson('GET', '/api/notifications/preferences');
    assert.equal(prefLoad.data.minPriority, 'HIGH');
    assert.equal(prefLoad.data.categories.STOCK, false);
    assert.equal(prefLoad.data.categories.FINANCE, true);

    // Delivery log and monitor run history
    const dlv = await apiJson('POST', '/api/notifications/deliveries', {
      notificationId: invoiceNotif.id,
      channel: 'WINDOWS_DESKTOP',
      status: 'DELIVERED',
      detail: 'Test delivery verified',
    });
    assert.equal(dlv.status, 201);

    const dlvList = await apiJson('GET', '/api/notifications/deliveries');
    assert.equal(dlvList.status, 200);
    assert.equal(dlvList.data.length, 1);
    assert.equal(dlvList.data[0].channel, 'WINDOWS_DESKTOP');

    const runsRes = await apiJson('GET', '/api/notifications/runs');
    assert.equal(runsRes.status, 200);
    assert.ok(runsRes.data.length >= 2);
    assert.equal(runsRes.data[0].insertedCount, 0);

    // Mark all read clears unread badge
    const markAll = await apiJson('POST', '/api/notifications/mark-all-read');
    assert.equal(markAll.status, 200);
    const countFinal = await apiJson('GET', '/api/notifications/unread-count');
    assert.equal(countFinal.data.unread, 0);
  });

  it('supports updating multi-interval rule schedules via API', async () => {
    const patch = await apiJson('PATCH', '/api/notifications/rules/CONTRACT_EXPIRY', {
      intervalsDays: [60, 30, 15, 7, 3, 0],
      overdueEnabled: true,
      priority: 'URGENT',
    });
    assert.equal(patch.status, 200);
    assert.deepEqual(patch.data.intervalsDays, [60, 30, 15, 7, 3, 0]);
    assert.equal(patch.data.daysAhead, 60);

    const rulesRes = await apiJson('GET', '/api/notifications/rules');
    assert.equal(rulesRes.status, 200);
    const ctrRule = (rulesRes.data as Array<{ ruleKey: string; intervalsDays: number[]; priority: string }>).find(
      (r) => r.ruleKey === 'CONTRACT_EXPIRY'
    );
    assert.deepEqual(ctrRule?.intervalsDays, [60, 30, 15, 7, 3, 0]);
    assert.equal(ctrRule?.priority, 'URGENT');
  });
});
