import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import type { TrustProxySetting } from '../security';

// Strictly isolate DB, uploads, and backups inside a disposable temp folder.
// Never touches workspace ./data/revetement.sqlite or production files.
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'revetement-remote-sec-'));
process.env.REVETEMENT_DATA_DIR = tempRoot;
process.env.REVETEMENT_SESSION_SECRET = 'test-session-secret-0123456789abcdef';
delete process.env.REVETEMENT_OWNER_PASSCODE;

const dbMod = await import('../db');
const authMod = await import('../auth');
const secMod = await import('../security');
const { authRouter } = await import('../routes/auth');
const { coreRouter } = await import('../routes/core');

function buildApp(trustProxy: TrustProxySetting, rateLimitMax = 300) {
  const app = express();
  app.set('trust proxy', trustProxy);
  app.disable('x-powered-by');
  app.use(secMod.createCorsMiddleware());
  app.use(express.json({ limit: '2mb' }));
  app.use((req, res, next) => {
    if (secMod.isSecureRequest(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });
  app.use(
    '/api',
    secMod.createRateLimiter({
      windowMs: 60_000,
      maxRequests: rateLimitMax,
      message: 'Rate limit exceeded',
    })
  );
  app.use(authMod.attachAuth);
  app.use('/api/auth', authRouter);
  app.use('/api', coreRouter);
  return app;
}

async function listen(app: express.Express): Promise<{ server: http.Server; baseUrl: string; port: number }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}`, port: addr.port });
    });
  });
}

async function closeServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

function extractSessionCookie(setCookie: string | null): string {
  assert.ok(setCookie, 'Expected Set-Cookie header');
  const first = setCookie.split(';')[0];
  assert.ok(first.startsWith(`${authMod.SESSION_COOKIE_NAME}=`));
  return first;
}

describe('Remote connectivity, proxy trust, session persistence, CORS & CSRF security', () => {
  let ownerEmail = 'owner-remote@entreprise.local';
  let ownerPassword = 'RemoteOwnerPassword#2026';

  before(() => {
    dbMod.getDb();
  });

  after(() => {
    dbMod.closeAndResetDbForRestore();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('rejects dangerous blanket trust proxy settings and accepts explicit rules', () => {
    assert.equal(secMod.resolveTrustProxyConfig(undefined), false);
    assert.equal(secMod.resolveTrustProxyConfig(''), false);
    assert.equal(secMod.resolveTrustProxyConfig('false'), false);
    assert.equal(secMod.resolveTrustProxyConfig('true'), false);
    assert.equal(secMod.resolveTrustProxyConfig('*'), false);
    assert.equal(secMod.resolveTrustProxyConfig('all'), false);
    assert.equal(secMod.resolveTrustProxyConfig('evil-host'), false);
    assert.equal(secMod.resolveTrustProxyConfig('loopback'), 'loopback');
    assert.equal(secMod.resolveTrustProxyConfig('1'), 1);
    assert.deepEqual(secMod.resolveTrustProxyConfig('127.0.0.1, ::1'), ['127.0.0.1', '::1']);
  });

  it('ignores spoofed X-Forwarded-* headers when trust proxy is disabled (direct mode)', async () => {
    const app = buildApp(false, 2);
    const { server, baseUrl } = await listen(app);
    try {
      // Request 1 & 2 with spoofed different X-Forwarded-For values must still share the same peer IP bucket
      const r1 = await fetch(`${baseUrl}/api/auth/status`, {
        headers: {
          'X-Forwarded-For': '203.0.113.10',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'evil.example',
          Origin: 'https://evil.example',
        },
      });
      assert.equal(r1.status, 200);
      assert.equal(r1.headers.get('strict-transport-security'), null, 'Direct client must not spoof HSTS');
      assert.equal(r1.headers.get('access-control-allow-origin'), null, 'Direct client must not spoof CORS host');

      const r2 = await fetch(`${baseUrl}/api/auth/status`, {
        headers: { 'X-Forwarded-For': '203.0.113.11' },
      });
      assert.equal(r2.status, 200);

      // Request 3 must be rate-limited even with a brand-new spoofed X-Forwarded-For
      const r3 = await fetch(`${baseUrl}/api/auth/status`, {
        headers: { 'X-Forwarded-For': '203.0.113.12' },
      });
      assert.equal(r3.status, 429, 'Spoofed X-Forwarded-For must NOT bypass rate limiting');
    } finally {
      await closeServer(server);
    }
  });

  it('honors forwarded HTTPS/host/IP headers strictly when peer is a trusted loopback proxy (Caddy)', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const app = buildApp('loopback', 2);
    const { server, baseUrl } = await listen(app);
    try {
      // Client A hits limit (2 requests)
      const a1 = await fetch(`${baseUrl}/api/auth/status`, {
        headers: {
          'X-Forwarded-For': '198.51.100.1',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'erp.company.dz',
          Origin: 'https://erp.company.dz',
        },
      });
      assert.equal(a1.status, 200);
      assert.equal(a1.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
      assert.equal(a1.headers.get('access-control-allow-origin'), 'https://erp.company.dz');
      assert.equal(a1.headers.get('access-control-allow-credentials'), 'true');

      const a2 = await fetch(`${baseUrl}/api/auth/status`, {
        headers: { 'X-Forwarded-For': '198.51.100.1' },
      });
      assert.equal(a2.status, 200);

      const a3 = await fetch(`${baseUrl}/api/auth/status`, {
        headers: { 'X-Forwarded-For': '198.51.100.1' },
      });
      assert.equal(a3.status, 429);

      // Client B (distinct real IP behind trusted Caddy) is NOT blocked by Client A
      const b1 = await fetch(`${baseUrl}/api/auth/status`, {
        headers: { 'X-Forwarded-For': '198.51.100.2' },
      });
      assert.equal(b1.status, 200);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      await closeServer(server);
    }
  });

  it('persists cookies across restarts, handles malformed/expired/revoked cookies, enforces CSRF & preserves Android Bearer', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const app = buildApp('loopback', 200);
    const { server, baseUrl, port } = await listen(app);
    const trustedHost = `127.0.0.1:${port}`;
    try {
      // 1. Setup owner account via simulated HTTPS reverse proxy
      const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'erp.company.dz',
          'X-Forwarded-For': '198.51.100.55',
        },
        body: JSON.stringify({
          fullName: 'Owner Remote',
          email: ownerEmail,
          password: ownerPassword,
          platform: 'WINDOWS_ERP',
        }),
      });
      assert.equal(setupRes.status, 200);
      const setCookie = setupRes.headers.get('set-cookie');
      assert.ok(setCookie, 'Login/setup must emit Set-Cookie');
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /Secure/i);
      assert.match(setCookie, /SameSite=Lax/i);
      assert.match(setCookie, /Max-Age=604800/);

      const cookiePair = extractSessionCookie(setCookie);
      const setupBody = (await setupRes.json()) as { token: string; sessionId: string; csrfToken: string };
      assert.ok(setupBody.csrfToken && setupBody.csrfToken.length >= 20);

      // Verify trusted client IP was stored (not spoofed raw header mismatch)
      const sessionRow = dbMod.getDb().prepare('SELECT ip_address FROM sessions WHERE id = ?').get(setupBody.sessionId) as {
        ip_address: string;
      };
      assert.equal(sessionRow.ip_address, '198.51.100.55');

      // 2. Restore session via cookie alone (simulating Windows Tauri restart)
      const statusRestored = await fetch(`${baseUrl}/api/auth/status`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(statusRestored.status, 200);
      const restoredBody = (await statusRestored.json()) as {
        authenticated: boolean;
        sessionExpired: boolean;
        csrfToken: string;
        user: { email: string };
      };
      assert.equal(restoredBody.authenticated, true);
      assert.equal(restoredBody.sessionExpired, false);
      assert.equal(restoredBody.user.email, ownerEmail);
      assert.equal(restoredBody.csrfToken, setupBody.csrfToken);

      // 3. Malformed, empty, and unknown cookies must NEVER crash with 500
      for (const badCookie of [
        `${authMod.SESSION_COOKIE_NAME}=%E0%A4%A`,
        `${authMod.SESSION_COOKIE_NAME}=`,
        `${authMod.SESSION_COOKIE_NAME}=short`,
        `${authMod.SESSION_COOKIE_NAME}=nonexistent_token_value_1234567890`,
      ]) {
        const resBad = await fetch(`${baseUrl}/api/auth/status`, {
          headers: { Cookie: badCookie },
        });
        assert.equal(resBad.status, 200, `Malformed cookie must not cause 500: ${badCookie}`);
        const badJson = (await resBad.json()) as { authenticated: boolean };
        assert.equal(badJson.authenticated, false);
        assert.match(resBad.headers.get('set-cookie') || '', /Max-Age=0/);
      }

      // 4. CORS blocks untrusted origin preflight
      const preflightEvil = await fetch(`${baseUrl}/api/auth/status`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://attacker.example', 'X-Forwarded-Host': 'erp.company.dz' },
      });
      assert.equal(preflightEvil.status, 403);
      assert.equal(preflightEvil.headers.get('access-control-allow-origin'), null);

      // 5. CSRF defense: mismatched Origin is blocked even when X-Requested-With is present!
      const csrfEvilOrigin = await fetch(`${baseUrl}/api/activities`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
          Origin: 'https://attacker.example',
          'X-Requested-With': 'REVETEMENT-WebClient',
          'X-CSRF-Token': setupBody.csrfToken,
        },
        body: JSON.stringify({ displayName: 'Blocked Activity' }),
      });
      assert.equal(csrfEvilOrigin.status, 403, 'X-Requested-With must NOT bypass Origin check');

      // 6. CSRF defense: matching Origin without X-CSRF-Token is blocked
      const csrfNoToken = await fetch(`${baseUrl}/api/activities`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
          Origin: `http://${trustedHost}`,
        },
        body: JSON.stringify({ displayName: 'Blocked No CSRF' }),
      });
      assert.equal(csrfNoToken.status, 403);

      // 7. CSRF defense: valid Origin + wrong X-CSRF-Token is blocked
      const csrfWrongToken = await fetch(`${baseUrl}/api/activities`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
          Origin: `http://${trustedHost}`,
          'X-CSRF-Token': 'wrong-csrf-token-value',
        },
        body: JSON.stringify({ displayName: 'Blocked Wrong CSRF' }),
      });
      assert.equal(csrfWrongToken.status, 403);

      // 8. Cookie mutation succeeds with matching Origin + valid X-CSRF-Token
      const csrfOk = await fetch(`${baseUrl}/api/activities`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
          Origin: `http://${trustedHost}`,
          'X-CSRF-Token': setupBody.csrfToken,
        },
        body: JSON.stringify({ displayName: 'Sablage Valide' }),
      });
      assert.equal(csrfOk.status, 201);

      // 9. Android native Bearer mutation works WITHOUT Origin or CSRF header
      const bearerOk = await fetch(`${baseUrl}/api/activities`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${setupBody.token}`,
        },
        body: JSON.stringify({ displayName: 'Époxy Mobile' }),
      });
      assert.equal(bearerOk.status, 201);

      // 10. Expired session cookie is rejected and flagged sessionExpired: true
      dbMod
        .getDb()
        .prepare('UPDATE sessions SET expires_at = ? WHERE id = ?')
        .run('2020-01-01T00:00:00.000Z', setupBody.sessionId);
      const expiredStatus = await fetch(`${baseUrl}/api/auth/status`, {
        headers: { Cookie: cookiePair },
      });
      const expiredJson = (await expiredStatus.json()) as { authenticated: boolean; sessionExpired: boolean };
      assert.equal(expiredJson.authenticated, false);
      assert.equal(expiredJson.sessionExpired, true);
      const expiredMe = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(expiredMe.status, 401);

      // 11. Fresh login, logout CSRF guard, then valid logout clears cookie and revokes session
      const login2 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ownerEmail, password: ownerPassword, platform: 'WINDOWS_ERP' }),
      });
      assert.equal(login2.status, 200);
      const cookie2 = extractSessionCookie(login2.headers.get('set-cookie'));
      const login2Body = (await login2.json()) as { csrfToken: string };

      const logoutBlocked = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Cookie: cookie2, Origin: 'https://attacker.example' },
      });
      assert.equal(logoutBlocked.status, 403);

      const logoutOk = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Cookie: cookie2,
          Origin: `http://${trustedHost}`,
          'X-CSRF-Token': login2Body.csrfToken,
        },
      });
      assert.equal(logoutOk.status, 200);
      assert.match(logoutOk.headers.get('set-cookie') || '', /Max-Age=0/);

      const afterLogout = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: cookie2 },
      });
      assert.equal(afterLogout.status, 401);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      await closeServer(server);
    }
  });
});
