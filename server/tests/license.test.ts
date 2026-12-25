import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

// Generate an EPHEMERAL Ed25519 keypair strictly in-memory for tests only.
// No private key is ever committed to the repository or exposed to clients.
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-license-'));
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.REVETEMENT_LICENSE_PUBLIC_KEY = publicKeyPem;
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const licenseMod = await import('../license');
const { authRouter } = await import('../routes/auth');
const { companiesRouter } = await import('../routes/companies');
const { licenseRouter } = await import('../routes/license');

function signLicense(payload: Record<string, unknown>) {
  const payloadJson = JSON.stringify(payload);
  const sig = crypto.sign(null, Buffer.from(payloadJson, 'utf8'), privateKey);
  return { payloadJson, signatureB64: sig.toString('base64') };
}

describe('Pure Ed25519 commercial licensing verification', () => {
  it('allows dev/unrestricted mode only when no public key is configured and no envelope is stored', () => {
    const res = licenseMod.evaluateLicenseEnvelope({
      envelope: null,
      expectedCompanyId: 'default',
      publicKeyPem: null,
    });
    assert.equal(res.enforced, false);
    assert.equal(res.validForUse, true);
    assert.equal(res.status, 'DEV_UNRESTRICTED');
  });

  it('validates an authentic signed license offline', () => {
    const now = new Date('2026-06-01T10:00:00.000Z');
    const env = signLicense({
      licenseId: 'LIC-2026-0001',
      companyId: 'default',
      planCode: 'ENTERPRISE',
      maxDevices: 2,
      graceDays: 14,
      issuedAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2027-01-01T00:00:00.000Z',
      features: ['multi-company', 'scf', 'g50'],
    });
    const res = licenseMod.evaluateLicenseEnvelope({
      envelope: env,
      expectedCompanyId: 'default',
      publicKeyPem,
      now,
    });
    assert.equal(res.validForUse, true);
    assert.equal(res.status, 'ACTIVE');
    assert.equal(res.offlineResilient, true);
    assert.ok((res.daysUntilExpiry ?? 0) > 200);
  });

  it('rejects tampered payloads and wrong companyId', () => {
    const env = signLicense({
      licenseId: 'LIC-2026-0002',
      companyId: 'company-alpha',
      planCode: 'PRO',
      maxDevices: 10,
      graceDays: 14,
      issuedAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2027-01-01T00:00:00.000Z',
    });

    const tampered = {
      payloadJson: env.payloadJson.replace('"maxDevices":10', '"maxDevices":999'),
      signatureB64: env.signatureB64,
    };
    const tamperedRes = licenseMod.evaluateLicenseEnvelope({
      envelope: tampered,
      expectedCompanyId: 'company-alpha',
      publicKeyPem,
    });
    assert.equal(tamperedRes.validForUse, false);
    assert.equal(tamperedRes.status, 'INVALID_SIGNATURE');

    const mismatchRes = licenseMod.evaluateLicenseEnvelope({
      envelope: env,
      expectedCompanyId: 'company-beta',
      publicKeyPem,
    });
    assert.equal(mismatchRes.validForUse, false);
    assert.equal(mismatchRes.status, 'COMPANY_MISMATCH');
  });

  it('supports offline grace period after expiry and blocks only past grace window', () => {
    const env = signLicense({
      licenseId: 'LIC-2026-0003',
      companyId: 'default',
      planCode: 'STANDARD',
      maxDevices: 3,
      graceDays: 14,
      issuedAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2026-01-01T00:00:00.000Z',
    });

    const insideGrace = licenseMod.evaluateLicenseEnvelope({
      envelope: env,
      expectedCompanyId: 'default',
      publicKeyPem,
      now: new Date('2026-01-10T00:00:00.000Z'),
    });
    assert.equal(insideGrace.validForUse, true);
    assert.equal(insideGrace.status, 'GRACE_PERIOD');
    assert.equal(insideGrace.graceDaysRemaining, 5);

    const pastGrace = licenseMod.evaluateLicenseEnvelope({
      envelope: env,
      expectedCompanyId: 'default',
      publicKeyPem,
      now: new Date('2026-01-20T00:00:00.000Z'),
    });
    assert.equal(pastGrace.validForUse, false);
    assert.equal(pastGrace.status, 'EXPIRED');
  });
});

describe('Commercial licensing API routes', () => {
  let server: http.Server;
  let baseUrl = '';
  let ownerToken = '';
  let companyBId = '';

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
    app.use(express.json({ limit: '2mb' }));
    app.use(authMod.attachAuth);
    app.use('/api/auth', authRouter);
    app.use('/api', companiesRouter);
    app.use('/api', licenseRouter);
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
        fullName: 'Dirigeant Licence',
        email: 'owner-lic@revetement.local',
        password: 'OwnerPassword!2026',
        companyName: 'Alpha Coatings',
      },
      ''
    );
    assert.ok(setup.status === 200 || setup.status === 201);
    ownerToken = String(setup.data.token);

    const cmpB = await apiJson('POST', '/api/companies', { name: 'Beta Coatings' });
    assert.equal(cmpB.status, 201);
    companyBId = String(cmpB.data.id);
  });

  after(() => {
    server?.close();
    dbMod.closeAndResetDbForRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('activates a valid license, enforces device limit, replaces device, and isolates across companies', async () => {
    const initial = await apiJson('GET', '/api/license/status');
    assert.equal(initial.status, 200);
    assert.equal(initial.data.status, 'NOT_ACTIVATED');

    // Reject wrong company license
    const wrongCompany = signLicense({
      licenseId: 'LIC-BETA-ONLY',
      companyId: companyBId,
      planCode: 'STANDARD',
      maxDevices: 2,
      graceDays: 14,
      issuedAt: new Date(Date.now() - 86_400_000).toISOString(),
      expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString(),
    });
    const rejectedMismatch = await apiJson('POST', '/api/license/activate', wrongCompany);
    assert.equal(rejectedMismatch.status, 403);

    // Activate valid 1-device license on default company
    const valid = signLicense({
      licenseId: 'LIC-ALPHA-2026',
      companyId: 'default',
      planCode: 'PRO',
      maxDevices: 1,
      graceDays: 14,
      issuedAt: new Date(Date.now() - 86_400_000).toISOString(),
      expiresAt: new Date(Date.now() + 180 * 86_400_000).toISOString(),
      features: ['offline-sync', 'scf'],
    });
    const activated = await apiJson('POST', '/api/license/activate', valid);
    assert.equal(activated.status, 201);
    assert.equal(activated.data.status, 'ACTIVE');

    // Register first device -> OK
    const dev1 = await apiJson('POST', '/api/license/devices/register', {
      deviceFingerprint: 'fp-win-001',
      deviceName: 'PC Bureau Direction',
      platform: 'WINDOWS',
    });
    assert.equal(dev1.status, 201);
    const dev1Id = String(dev1.data.deviceId);

    // Register second device -> 409 max devices reached
    const dev2Blocked = await apiJson('POST', '/api/license/devices/register', {
      deviceFingerprint: 'fp-win-002',
      deviceName: 'Nouveau PC',
      platform: 'WINDOWS',
    });
    assert.equal(dev2Blocked.status, 409);

    // Replace first device -> OK, audited
    const replaced = await apiJson('POST', `/api/license/devices/${dev1Id}/replace`, {
      newDeviceFingerprint: 'fp-win-002',
      newDeviceName: 'PC Bureau Renouvelé',
      platform: 'WINDOWS',
      reason: 'Remplacement matériel',
    });
    assert.equal(replaced.status, 201);

    // Switch to Company B -> must still be NOT_ACTIVATED
    assert.equal((await apiJson('POST', '/api/companies/switch', { companyId: companyBId })).status, 200);
    const statusB = await apiJson('GET', '/api/license/status');
    assert.equal(statusB.status, 200);
    assert.equal(statusB.data.status, 'NOT_ACTIVATED');
    assert.equal(statusB.data.devices.length, 0);
  });
});
