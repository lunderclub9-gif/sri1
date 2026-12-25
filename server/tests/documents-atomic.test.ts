import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-docs-sec-'));
const uploadDir = path.join(tmpDir, 'uploads');
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = uploadDir;
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const { authRouter } = await import('../routes/auth');
const { documentsRouter } = await import('../routes/documents');
const { adminRouter } = await import('../routes/admin');
const { companiesRouter } = await import('../routes/companies');

let server: http.Server;
let baseUrl = '';
let ownerToken = '';
let adminBToken = '';
let userAId = '';
let companyBId = '';

const PDF_V1 = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'ascii');
const PDF_V2 = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /V 2 >>\nendobj\n%%EOF\n', 'ascii');

async function apiJson(method: string, urlPath: string, token: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown> | null = null;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    data = null;
  }
  return { status: res.status, headers: res.headers, data, rawText: text };
}

before(async () => {
  dbMod.getDb();

  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use(authMod.attachAuth);
  app.use('/api/auth', authRouter);
  app.use('/api', documentsRouter);
  app.use('/api', adminRouter);
  app.use('/api', companiesRouter);

  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Invalid test address');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const setup = await apiJson('POST', '/api/auth/setup', '', {
    fullName: 'Owner QA',
    email: 'owner-qa@revetement.dz',
    password: 'StrongPassword!2026',
    companyName: 'Société A',
  });
  assert.equal(setup.status, 200);
  ownerToken = String(setup.data!.token);

  // Create a user strictly inside Company A (default)
  const userA = await apiJson('POST', '/api/admin/users', ownerToken, {
    fullName: 'Employé A',
    email: 'emp-a@revetement.dz',
    role: 'EMPLOYEE',
    title: 'Technicien',
    password: 'StrongPassword!2026',
  });
  assert.equal(userA.status, 201);
  userAId = String(userA.data!.id);

  // Create Company B and switch owner temporarily to create Admin B strictly inside Company B
  const cmpB = await apiJson('POST', '/api/companies', ownerToken, { name: 'Société B', taxRegime: 'REEL_TVA' });
  assert.equal(cmpB.status, 201);
  companyBId = String(cmpB.data!.id);

  const swB = await apiJson('POST', '/api/companies/switch', ownerToken, { companyId: companyBId });
  assert.equal(swB.status, 200);

  const adminB = await apiJson('POST', '/api/admin/users', ownerToken, {
    fullName: 'Admin B',
    email: 'admin-b@revetement.dz',
    role: 'ADMIN',
    title: 'Administrateur B',
    password: 'StrongPassword!2026',
  });
  assert.equal(adminB.status, 201);

  const swDefault = await apiJson('POST', '/api/companies/switch', ownerToken, { companyId: 'default' });
  assert.equal(swDefault.status, 200);

  const loginB = await apiJson('POST', '/api/auth/login', '', {
    email: 'admin-b@revetement.dz',
    password: 'StrongPassword!2026',
  });
  assert.equal(loginB.status, 200);
  assert.equal(loginB.data!.companyId, companyBId);
  adminBToken = String(loginB.data!.token);
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  dbMod.closeAndResetDbForRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('QA v1.4.2 atomic documents & multi-company admin hardening', () => {
  it('uploads and replaces a PDF atomically without leaving .tmp files', async () => {
    const up = await apiJson('POST', '/api/documents', ownerToken, {
      title: 'Fiche technique QA',
      category: 'TECHNICAL_SHEET',
      fileName: 'fiche_qa.pdf',
      contentBase64: PDF_V1.toString('base64'),
    });
    assert.equal(up.status, 201);
    const docId = String(up.data!.id);

    const filesAfterUpload = fs.readdirSync(uploadDir);
    assert.equal(filesAfterUpload.some((f) => f.endsWith('.tmp')), false);
    assert.equal(filesAfterUpload.length, 1);

    const rep = await apiJson('POST', `/api/documents/${docId}/replace`, ownerToken, {
      fileName: 'fiche_qa_v2.pdf',
      contentBase64: PDF_V2.toString('base64'),
      changeNote: 'Mise à jour QA v2',
    });
    assert.equal(rep.status, 200);
    assert.equal(rep.data!.version, 2);

    const filesAfterReplace = fs.readdirSync(uploadDir);
    assert.equal(filesAfterReplace.some((f) => f.endsWith('.tmp')), false);
    assert.equal(filesAfterReplace.length, 2);

    const versions = await apiJson('GET', `/api/documents/${docId}/versions`, ownerToken);
    assert.equal(versions.status, 200);
    assert.equal((versions.data as unknown as unknown[]).length, 1);

    // Company B Admin must not access or replace Company A document
    const dlB = await apiJson('GET', `/api/documents/${docId}/download`, adminBToken);
    assert.equal(dlB.status, 404);
    const repB = await apiJson('POST', `/api/documents/${docId}/replace`, adminBToken, {
      fileName: 'evil.pdf',
      contentBase64: PDF_V2.toString('base64'),
    });
    assert.equal(repB.status, 404);

    // Owner download returns exact v2 bytes with nosniff
    const dlA = await fetch(`${baseUrl}/api/documents/${docId}/download?download=1`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(dlA.status, 200);
    assert.equal(dlA.headers.get('x-content-type-options'), 'nosniff');
    const dlBuf = Buffer.from(await dlA.arrayBuffer());
    assert.deepEqual(dlBuf, PDF_V2);
  });

  it('blocks Company B ADMIN from mutating Company A users or reading global backups', async () => {
    const patchCross = await apiJson('PATCH', `/api/admin/users/${userAId}`, adminBToken, {
      fullName: 'Hacked Name',
      email: 'emp-a@revetement.dz',
      role: 'ADMIN',
      title: 'Piraté',
    });
    assert.equal(patchCross.status, 404);

    const toggleCross = await apiJson('PATCH', `/api/admin/users/${userAId}/toggle`, adminBToken);
    assert.equal(toggleCross.status, 404);

    const resetCross = await apiJson('POST', `/api/admin/users/${userAId}/reset-password`, adminBToken, {
      newPassword: 'HackedPassword!999',
    });
    assert.equal(resetCross.status, 404);

    const delCross = await apiJson('DELETE', `/api/admin/users/${userAId}`, adminBToken);
    assert.equal(delCross.status, 404);

    // Non-OWNER ADMIN cannot create, verify, download, restore, or delete global multi-company backups
    const bkCreateB = await apiJson('POST', '/api/admin/backups', adminBToken);
    assert.equal(bkCreateB.status, 403);

    // OWNER can create and download backup, and overview for Admin B hides backups
    const bkCreateOwner = await apiJson('POST', '/api/admin/backups', ownerToken);
    assert.equal(bkCreateOwner.status, 201);
    const bkFile = String(bkCreateOwner.data!.fileName);

    const overviewB = await apiJson('GET', '/api/admin/overview', adminBToken);
    assert.equal(overviewB.status, 200);
    assert.deepEqual(overviewB.data!.backups, []);

    const bkDownloadB = await apiJson('GET', `/api/admin/backups/${encodeURIComponent(bkFile)}/download`, adminBToken);
    assert.equal(bkDownloadB.status, 403);

    const bkVerifyB = await apiJson('POST', `/api/admin/backups/${encodeURIComponent(bkFile)}/verify`, adminBToken);
    assert.equal(bkVerifyB.status, 403);

    const bkRestoreB = await apiJson('POST', `/api/admin/backups/${encodeURIComponent(bkFile)}/restore`, adminBToken);
    assert.equal(bkRestoreB.status, 403);

    const bkDelB = await apiJson('DELETE', `/api/admin/backups/${encodeURIComponent(bkFile)}`, adminBToken);
    assert.equal(bkDelB.status, 403);

    // Company B ADMIN session list must not expose Company A / OWNER sessions
    const ownerSessions = await apiJson('GET', '/api/auth/sessions', ownerToken);
    assert.equal(ownerSessions.status, 200);
    const ownerSessionId = String(((ownerSessions.data as unknown as Array<{ id: string; isCurrent?: boolean }>).find((s) => s.isCurrent) || { id: '' }).id);
    assert.ok(ownerSessionId);

    const adminBSessions = await apiJson('GET', '/api/auth/sessions', adminBToken);
    assert.equal(adminBSessions.status, 200);
    assert.equal(
      (adminBSessions.data as unknown as Array<{ id: string }>).some((s) => s.id === ownerSessionId),
      false
    );

    const revokeOwnerByB = await apiJson('POST', `/api/auth/sessions/${ownerSessionId}/revoke`, adminBToken);
    assert.equal(revokeOwnerByB.status, 403);
  });
});
