import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import {
  COMMERCIAL_PLANS,
  computePlanTotalMajor,
  computePlanTotalMinor,
  estimateCommercialRevenue,
} from '../../src/domain/plans';

// Set isolated temp data directory BEFORE dynamically importing db/routes.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rvt-commercial-'));
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.REVETEMENT_SESSION_SECRET = 'test-commercial-secret-must-be-at-least-32-chars';
delete process.env.REVETEMENT_OWNER_PASSCODE;

const { attachAuth } = await import('../auth');
const { closeAndResetDbForRestore, getDb } = await import('../db');
const { evaluateLicenseEnvelope } = await import('../license');
const { adminRouter } = await import('../routes/admin');
const { authRouter } = await import('../routes/auth');
const { companiesRouter } = await import('../routes/companies');
const { licensePublicRouter, licenseRouter } = await import('../routes/license');
const { signCommercialLicense } = await import('../scripts/license-cli');

function createTempApp() {
  closeAndResetDbForRestore();
  getDb();

  const app = express();
  app.use(express.json());
  app.use('/api', licensePublicRouter);
  app.use(attachAuth);
  app.use('/api/auth', authRouter);
  app.use('/api', adminRouter);
  app.use('/api', companiesRouter);
  app.use('/api', licenseRouter);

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
          delete process.env.REVETEMENT_LICENSE_PUBLIC_KEY;
          resolve();
        });
      }),
  };
}

test('commercial plans catalog computes annual discount and B2B revenue accurately', () => {
  assert.equal(COMMERCIAL_PLANS.length, 4);
  assert.equal(computePlanTotalMajor('TRIAL', 'MONTHLY', 'DZD'), 0);
  assert.equal(computePlanTotalMajor('PRO', 'MONTHLY', 'EUR'), 179);
  assert.equal(computePlanTotalMajor('PRO', 'ANNUAL', 'EUR'), Math.round(179 * 12 * 0.8));
  assert.equal(computePlanTotalMinor('STANDARD', 'MONTHLY', 'DZD'), 14900 * 100);

  const revAnnual = estimateCommercialRevenue({
    standardCount: 5,
    proCount: 3,
    enterpriseCount: 1,
    cycle: 'ANNUAL',
    currency: 'EUR',
  });
  assert.equal(revAnnual.totalClients, 9);
  assert.ok(revAnnual.mrrMajor > 0);
  assert.equal(revAnnual.arrMajor, revAnnual.mrrMajor * 12);
  assert.ok(revAnnual.annualSavingsGivenMajor > 0);
});

test('offline license CLI signs tokens verified by server license evaluator', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const signed = signCommercialLicense({
    privateKeyPem: privateKey,
    companyId: 'cmp-atlas-01',
    companyName: 'SARL Atlas',
    planCode: 'PRO',
    days: 365,
  });

  const okEval = evaluateLicenseEnvelope({
    envelope: signed.envelope,
    expectedCompanyId: 'cmp-atlas-01',
    publicKeyPem: publicKey,
  });
  assert.equal(okEval.validForUse, true);
  assert.equal(okEval.status, 'ACTIVE');
  assert.equal(okEval.payload?.planCode, 'PRO');
  assert.equal(okEval.payload?.maxDevices, 15);

  const wrongCompany = evaluateLicenseEnvelope({
    envelope: signed.envelope,
    expectedCompanyId: 'cmp-other-99',
    publicKeyPem: publicKey,
  });
  assert.equal(wrongCompany.validForUse, false);
  assert.equal(wrongCompany.status, 'COMPANY_MISMATCH');
});

test('commercial API enforces OWNER RBAC, multi-company creation, white-label config, and server-side order pricing', async () => {
  const { baseUrl, cleanup } = createTempApp();
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  process.env.REVETEMENT_LICENSE_PUBLIC_KEY = publicKey;

  try {
    // 1. Public plans endpoint works without authentication
    const plansRes = await fetch(`${baseUrl}/api/license/plans`);
    assert.equal(plansRes.status, 200);
    const plansData = (await plansRes.json()) as { plans: Array<{ code: string }> };
    assert.deepEqual(
      plansData.plans.map((p) => p.code),
      ['TRIAL', 'STANDARD', 'PRO', 'ENTERPRISE']
    );

    // 2. Setup OWNER
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Owner Test',
        email: 'owner@revetement.test',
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

    // 3. Create an EMPLOYEE user who must be blocked from OWNER/ADMIN commercial endpoints
    const empCreateRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        fullName: 'Agent Commercial',
        email: 'agent@revetement.test',
        role: 'EMPLOYEE',
        title: 'Agent commercial',
        password: 'AgentPassword#2026',
      }),
    });
    assert.equal(empCreateRes.status, 201);

    const empLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'agent@revetement.test',
        password: 'AgentPassword#2026',
      }),
    });
    const empAuth = (await empLoginRes.json()) as { token: string };
    const empHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${empAuth.token}`,
    };

    const empSummary = await fetch(`${baseUrl}/api/companies/summary`, { headers: empHeaders });
    assert.equal(empSummary.status, 403);
    const empOrder = await fetch(`${baseUrl}/api/license/orders`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({
        planCode: 'PRO',
        billingCycle: 'ANNUAL',
        currency: 'DZD',
        contactName: 'Agent',
        contactEmail: 'agent@revetement.test',
      }),
    });
    assert.equal(empOrder.status, 403);

    // 4. OWNER creates a new client company with custom branding/prefixes
    const createCmpRes = await fetch(`${baseUrl}/api/companies`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'SARL Peinture Atlas',
        legalForm: 'SARL',
        taxRegime: 'REEL_TVA',
        currency: 'EUR',
        defaultTvaBps: 1900,
        invoicePrefix: 'ATL',
        quotePrefix: 'ATD',
        enabledModules: ['dashboard', 'projects', 'finance', 'admin'],
      }),
    });
    assert.equal(createCmpRes.status, 201);
    const atlas = (await createCmpRes.json()) as { id: string; name: string; enabledModules: string[]; invoicePrefix: string };
    assert.equal(atlas.name, 'SARL Peinture Atlas');
    assert.equal(atlas.invoicePrefix, 'ATL');
    assert.ok(atlas.enabledModules.includes('projects'));
    assert.ok(!atlas.enabledModules.includes('stock'));

    // 5. Switch into the client company, activate a signed Ed25519 license, and create an order
    const switchRes = await fetch(`${baseUrl}/api/companies/switch`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ companyId: atlas.id }),
    });
    assert.equal(switchRes.status, 200);

    const signed = signCommercialLicense({
      privateKeyPem: privateKey,
      companyId: atlas.id,
      companyName: atlas.name,
      planCode: 'PRO',
      days: 365,
    });
    const activateRes = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ token: signed.tokenBase64Url }),
    });
    assert.equal(activateRes.status, 201);

    // Server must ignore any client-supplied amount and calculate from canonical plan catalog
    const orderRes = await fetch(`${baseUrl}/api/license/orders`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        planCode: 'ENTERPRISE',
        billingCycle: 'ANNUAL',
        currency: 'EUR',
        amountMinor: 1,
        contactName: 'Directeur Atlas',
        contactEmail: 'direction@atlas.dz',
      }),
    });
    assert.equal(orderRes.status, 201);
    const order = (await orderRes.json()) as { id: string; amountMinor: number; status: string };
    assert.equal(order.amountMinor, computePlanTotalMinor('ENTERPRISE', 'ANNUAL', 'EUR'));
    assert.equal(order.status, 'REQUESTED');

    // 6. OWNER updates order status and inspects multi-company summary
    const statusRes = await fetch(`${baseUrl}/api/license/orders/${order.id}/status`, {
      method: 'PATCH',
      headers: ownerHeaders,
      body: JSON.stringify({ status: 'QUOTED' }),
    });
    assert.equal(statusRes.status, 200);

    const summaryRes = await fetch(`${baseUrl}/api/companies/summary`, { headers: ownerHeaders });
    assert.equal(summaryRes.status, 200);
    const summary = (await summaryRes.json()) as {
      companies: Array<{ id: string; license: { planCode: string; status: string } | null; openOrdersCount: number }>;
    };
    const atlasSummary = summary.companies.find((c) => c.id === atlas.id);
    assert.ok(atlasSummary);
    assert.equal(atlasSummary.license?.planCode, 'PRO');
    assert.equal(atlasSummary.license?.status, 'ACTIVE');
    assert.equal(atlasSummary.openOrdersCount, 1);
  } finally {
    await cleanup();
  }
});
