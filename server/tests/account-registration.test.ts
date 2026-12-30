import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-account-registration-test-'));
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

async function apiJson(method: string, urlPath: string, body?: unknown, token = ownerToken) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(baseUrl + urlPath, {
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
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Invalid test address');
  baseUrl = 'http://127.0.0.1:' + address.port;

  const setup = await apiJson('POST', '/api/auth/setup', {
    fullName: 'Direction Principale',
    email: 'owner-account-test@revetement.local',
    password: 'OwnerPassword!2026',
    companyName: 'REVÊTEMENT Account Test',
  }, '');
  assert.equal(setup.status, 200);
  ownerToken = String(setup.data.token || '');
  assert.ok(ownerToken);
});

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  try { dbMod.getDb().close(); } catch { /* ignore */ }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Public account registration requests', () => {
  it('keeps a new account pending until the owner approves it, then permits login as EMPLOYEE', async () => {
    const email = 'employee-approved@revetement.local';
    const request = await apiJson('POST', '/api/auth/request-account', {
      fullName: 'Amine Collaborateur',
      email,
      password: 'EmployeePassword!2026',
    }, '');
    assert.equal(request.status, 202);

    const db = dbMod.getDb();
    assert.equal(db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email), undefined);

    const list = await apiJson('GET', '/api/admin/account-requests');
    assert.equal(list.status, 200);
    const pending = (list.data as Array<{ id: string; email: string; status: string }>).find((item) => item.email === email);
    assert.ok(pending);
    assert.equal(pending.status, 'PENDING');

    const decision = await apiJson('POST', '/api/admin/account-requests/' + encodeURIComponent(pending.id) + '/decision', {
      decision: 'APPROVE',
    });
    assert.equal(decision.status, 200);
    assert.equal(decision.data.status, 'APPROVED');

    const user = db.prepare('SELECT id, role, is_active FROM users WHERE LOWER(email) = ?').get(email) as
      | { id: string; role: string; is_active: number }
      | undefined;
    assert.ok(user);
    assert.equal(user.role, 'EMPLOYEE');
    assert.equal(user.is_active, 1);

    const requestRow = db.prepare('SELECT status, password_salt, password_hash FROM account_requests WHERE id = ?').get(pending.id) as
      | { status: string; password_salt: string | null; password_hash: string | null }
      | undefined;
    assert.ok(requestRow);
    assert.equal(requestRow.status, 'APPROVED');
    assert.equal(requestRow.password_salt, null);
    assert.equal(requestRow.password_hash, null);

    const login = await apiJson('POST', '/api/auth/login', {
      email,
      password: 'EmployeePassword!2026',
    }, '');
    assert.equal(login.status, 200);
    assert.equal(login.data.user.role, 'EMPLOYEE');
  });

  it('rejects a request without creating a user', async () => {
    const email = 'employee-rejected@revetement.local';
    const request = await apiJson('POST', '/api/auth/request-account', {
      fullName: 'Samir Refus',
      email,
      password: 'EmployeePassword!2026',
    }, '');
    assert.equal(request.status, 202);

    const list = await apiJson('GET', '/api/admin/account-requests');
    const pending = (list.data as Array<{ id: string; email: string }>).find((item) => item.email === email);
    assert.ok(pending);

    const decision = await apiJson('POST', '/api/admin/account-requests/' + encodeURIComponent(pending.id) + '/decision', {
      decision: 'REJECT',
      reason: 'Demande de test',
    });
    assert.equal(decision.status, 200);
    assert.equal(decision.data.status, 'REJECTED');

    const user = dbMod.getDb().prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    assert.equal(user, undefined);
  });

  it('validates required registration fields and password length', async () => {
    const shortPassword = await apiJson('POST', '/api/auth/request-account', {
      fullName: 'Test User',
      email: 'short-password@revetement.local',
      password: '123',
    }, '');
    assert.equal(shortPassword.status, 400);

    const missingName = await apiJson('POST', '/api/auth/request-account', {
      email: 'missing-name@revetement.local',
      password: 'EmployeePassword!2026',
    }, '');
    assert.equal(missingName.status, 400);

    const badUsername = await apiJson('POST', '/api/auth/request-account', {
      fullName: 'Bad Username',
      username: 'a!',
      email: 'bad-user@revetement.local',
      password: 'EmployeePassword!2026',
    }, '');
    assert.equal(badUsername.status, 400);
  });

  it('rejects duplicate email and username registrations with 409', async () => {
    const first = await apiJson('POST', '/api/auth/request-account', {
      fullName: 'Karim Unique',
      username: 'karim.unique',
      email: 'karim.unique@revetement.local',
      password: 'StrongPassword!2026',
    }, '');
    assert.equal(first.status, 202);

    const dupEmail = await apiJson('POST', '/api/auth/request-account', {
      fullName: 'Karim Duplicate',
      username: 'karim.other',
      email: 'karim.unique@revetement.local',
      password: 'StrongPassword!2026',
    }, '');
    assert.equal(dupEmail.status, 409);

    const dupUsername = await apiJson('POST', '/api/auth/request-account', {
      fullName: 'Karim Duplicate 2',
      username: 'KARIM.UNIQUE',
      email: 'karim.second@revetement.local',
      password: 'StrongPassword!2026',
    }, '');
    assert.equal(dupUsername.status, 409);
  });

  it('supports cross-platform sign-in by email or username, session persistence, logout, recovery, and invalid login rejection', async () => {
    const list = await apiJson('GET', '/api/admin/account-requests');
    const pending = (list.data as Array<{ id: string; email: string; username?: string }>).find(
      (item) => item.email === 'karim.unique@revetement.local'
    );
    assert.ok(pending);
    assert.equal(pending.username, 'karim.unique');

    const decision = await apiJson('POST', '/api/admin/account-requests/' + encodeURIComponent(pending.id) + '/decision', {
      decision: 'APPROVE',
    });
    assert.equal(decision.status, 200);

    // Duplicate against existing approved user is also rejected
    const dupExisting = await apiJson('POST', '/api/auth/request-account', {
      fullName: 'Dup Existing',
      username: 'karim.unique',
      email: 'karim.new@revetement.local',
      password: 'StrongPassword!2026',
    }, '');
    assert.equal(dupExisting.status, 409);

    // Login from Android by username
    const androidLogin = await apiJson('POST', '/api/auth/login', {
      identifier: 'karim.unique',
      password: 'StrongPassword!2026',
      platform: 'ANDROID_COMPANION',
      deviceName: 'Pixel Test',
    }, '');
    assert.equal(androidLogin.status, 200);
    assert.equal(androidLogin.data.user.username, 'karim.unique');
    assert.equal(androidLogin.data.user.role, 'EMPLOYEE');

    // Login from Windows by email
    const winLogin = await apiJson('POST', '/api/auth/login', {
      identifier: 'karim.unique@revetement.local',
      password: 'StrongPassword!2026',
      platform: 'WINDOWS_ERP',
      deviceName: 'PC Windows Test',
    }, '');
    assert.equal(winLogin.status, 200);

    // Login from Web by username (mixed case)
    const webLogin = await apiJson('POST', '/api/auth/login', {
      identifier: 'Karim.Unique',
      password: 'StrongPassword!2026',
      platform: 'WEB',
      deviceName: 'Browser Test',
    }, '');
    assert.equal(webLogin.status, 200);
    const webToken = String(webLogin.data.token);

    // Session persistence check (reopen app -> /api/auth/status restores session)
    const statusOk = await apiJson('GET', '/api/auth/status', undefined, webToken);
    assert.equal(statusOk.status, 200);
    assert.equal(statusOk.data.authenticated, true);
    assert.equal(statusOk.data.user.username, 'karim.unique');

    // Invalid credentials rejected
    const badLogin = await apiJson('POST', '/api/auth/login', {
      identifier: 'karim.unique',
      password: 'WrongPassword!',
    }, '');
    assert.equal(badLogin.status, 401);

    // Logout revokes the session
    const logout = await apiJson('POST', '/api/auth/logout', {}, webToken);
    assert.equal(logout.status, 200);
    const statusAfterLogout = await apiJson('GET', '/api/auth/status', undefined, webToken);
    assert.equal(statusAfterLogout.data.authenticated, false);
    assert.equal(statusAfterLogout.data.sessionExpired, false);

    // Forgot password endpoint returns honest guidance without leaking account existence
    const recover = await apiJson('POST', '/api/auth/recover', {
      identifier: 'karim.unique',
    }, '');
    assert.equal(recover.status, 200);
    assert.ok(String(recover.data.message).includes('administrateur'));

    // Admin account still works with full permissions
    const ownerStatus = await apiJson('GET', '/api/auth/status', undefined, ownerToken);
    assert.equal(ownerStatus.status, 200);
    assert.equal(ownerStatus.data.authenticated, true);
    assert.equal(ownerStatus.data.user.role, 'OWNER');

    // Password reset by admin updates credentials and revokes prior sessions
    const reset = await apiJson('POST', '/api/admin/users/' + encodeURIComponent(String(decision.data.userId)) + '/reset-password', {
      newPassword: 'ResetPassword!2026',
    });
    assert.equal(reset.status, 200);

    const oldSessionCheck = await apiJson('GET', '/api/auth/status', undefined, String(androidLogin.data.token));
    assert.equal(oldSessionCheck.data.authenticated, false);

    const loginAfterReset = await apiJson('POST', '/api/auth/login', {
      identifier: 'karim.unique',
      password: 'ResetPassword!2026',
      platform: 'WEB',
    }, '');
    assert.equal(loginAfterReset.status, 200);
  });
});
