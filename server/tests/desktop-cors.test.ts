import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { it } from 'node:test';
import { createCorsMiddleware } from '../security';

async function listen(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function close(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

it('allows the Windows Tauri Zrok health-check preflight without widening CORS origins', async () => {
  const app = express();
  app.use(createCorsMiddleware());
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'revetement-erp' }));

  const { server, baseUrl } = await listen(app);
  try {
    const allowed = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://tauri.localhost',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'skip_zrok_interstitial',
      },
    });

    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://tauri.localhost');
    assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');
    assert.match(allowed.headers.get('access-control-allow-methods') || '', /GET/);
    const allowedHeaders = (allowed.headers.get('access-control-allow-headers') || '')
      .split(',')
      .map((header) => header.trim().toLowerCase());
    assert.ok(
      allowedHeaders.includes('skip_zrok_interstitial'),
      'Tauri preflight must allow the Zrok interstitial-bypass request header'
    );

    const rejected = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://attacker.example',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'skip_zrok_interstitial',
      },
    });
    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers.get('access-control-allow-origin'), null);
  } finally {
    await close(server);
  }
});
