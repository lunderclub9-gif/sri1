import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-admin-users-test-'));
process.env.REVETEMENT_DATA_DIR = tmpDir;
process.env.REVETEMENT_BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.REVETEMENT_UPLOAD_DIR = path.join(tmpDir, 'uploads');
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const { authRouter } = await import('../routes/auth');
const { adminRouter } = await import('../routes/admin');

let server: http.Server;
let baseUrl = '';
let ownerToken = '';
let ownerId = '';
let adminToken = '';
let targetUserId = '';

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
  app.use('/api', adminRouter);

  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Invalid test address');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const setup = await apiJson('POST', '/api/auth/setup', {
    fullName: 'Direction Principale',
    email: 'owner-admin-test@revetement.local',
    password: 'StrongPassword!2026',
    companyName: 'REVÊTEMENT Admin Test',
  }, '');
  assert.ok(setup.status === 200 || setup.status === 201);
  ownerToken = String(setup.data.token || '');
  ownerId = String(setup.data.user?.id || '');

  const adminCreated = await apiJson('POST', '/api/admin/users', {
    fullName: 'Nadia Admin',
    email: 'nadia-admin@revetement.local',
    role: 'ADMIN',
    title: 'Administratrice ERP',
    phone: '0550112233',
    password: 'AdminPassword!2026',
  });
  assert.equal(adminCreated.status, 201);

  const adminLogin = await apiJson('POST', '/api/auth/login', {
    email: 'nadia-admin@revetement.local',
    password: 'AdminPassword!2026',
  }, '');
  assert.equal(adminLogin.status, 200);
  adminToken = String(adminLogin.data.token || '');

  const targetCreated = await apiJson('POST', '/api/admin/users', {
    fullName: 'Amine Conducteur',
    email: 'amine@revetement.local',
    role: 'SUPERVISOR',
    title: 'Chef de chantier',
    phone: '0550445566',
    password: 'UserPassword!2026',
  });
  assert.equal(targetCreated.status, 201);
  targetUserId = String(targetCreated.data.id || '');
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  try {
    dbMod.getDb().close();
  } catch {
    // ignore
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('PATCH /api/admin/users/:id', () => {
  it('updates user details, recalculates initials, and logs USER_UPDATED', async () => {
    const res = await apiJson('PATCH', `/api/admin/users/${targetUserId}`, {
      fullName: 'Amine Khelifi',
      email: 'amine.khelifi@revetement.local',
      role: 'MANAGER',
      title: 'Conducteur travaux époxy',
      phone: '0661998877',
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.fullName, 'Amine Khelifi');
    assert.equal(res.data.email, 'amine.khelifi@revetement.local');
    assert.equal(res.data.role, 'MANAGER');
    assert.equal(res.data.title, 'Conducteur travaux époxy');
    assert.equal(res.data.phone, '0661998877');
    assert.equal(res.data.avatarInitials, 'AK');

    const audit = await apiJson('GET', '/api/admin/overview');
    assert.equal(audit.status, 200);
    const hit = (audit.data.auditEvents as Array<{ action: string; entityId: string }>).find(
      (ev) => ev.action === 'USER_UPDATED' && ev.entityId === targetUserId
    );
    assert.ok(hit, 'Expected USER_UPDATED audit event');
  });

  it('rejects duplicate email with HTTP 409', async () => {
    const res = await apiJson('PATCH', `/api/admin/users/${targetUserId}`, {
      fullName: 'Amine Khelifi',
      email: 'nadia-admin@revetement.local',
      role: 'MANAGER',
      title: 'Conducteur travaux époxy',
      phone: '0661998877',
    });
    assert.equal(res.status, 409);
  });

  it('forbids non-OWNER from editing OWNER account with HTTP 403', async () => {
    const res = await apiJson('PATCH', `/api/admin/users/${ownerId}`, {
      fullName: 'Direction Modifiée',
      email: 'owner-admin-test@revetement.local',
      role: 'OWNER',
      title: 'Directeur Général',
    }, adminToken);
    assert.equal(res.status, 403);
  });

  it('forbids non-OWNER from promoting a user to OWNER with HTTP 403', async () => {
    const res = await apiJson('PATCH', `/api/admin/users/${targetUserId}`, {
      fullName: 'Amine Khelifi',
      email: 'amine.khelifi@revetement.local',
      role: 'OWNER',
      title: 'Conducteur travaux époxy',
    }, adminToken);
    assert.equal(res.status, 403);
  });

  it('rejects demoting the OWNER account with HTTP 400', async () => {
    const res = await apiJson('PATCH', `/api/admin/users/${ownerId}`, {
      fullName: 'Direction Principale',
      email: 'owner-admin-test@revetement.local',
      role: 'ADMIN',
      title: 'Directeur Général',
    }, ownerToken);
    assert.equal(res.status, 400);
  });
});
