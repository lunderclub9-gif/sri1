import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { attachAuth, warnIfSessionSecretWeak } from './server/auth';
import { closeAndResetDbForRestore, getDb } from './server/db';
import { authRouter } from './server/routes/auth';
import { coreRouter } from './server/routes/core';
import { operationsRouter } from './server/routes/operations';
import { documentsRouter } from './server/routes/documents';
import { contractsRouter } from './server/routes/contracts';
import { adminRouter } from './server/routes/admin';
import { syncRouter } from './server/routes/sync';
import { accountingRouter } from './server/routes/accounting';
import { taxRouter } from './server/routes/tax';
import { companiesRouter } from './server/routes/companies';
import { payrollRouter } from './server/routes/payroll';
import { licensePublicRouter, licenseRouter } from './server/routes/license';
import { startMonitoringScheduler } from './server/monitor';
import {
  createCorsMiddleware,
  createRateLimiter,
  isSecureRequest,
  resolveTrustProxyConfig,
} from './server/security';

const PORT = Number(process.env.REVETEMENT_PORT || process.env.PORT || 3000);
const HOST = (process.env.REVETEMENT_HOST || '0.0.0.0').trim() || '0.0.0.0';
const isProduction = process.env.NODE_ENV === 'production';

function readAppVersion(): string {
  const candidates = [
    path.resolve(process.cwd(), 'package.json'),
    path.resolve(path.dirname(new URL(import.meta.url).pathname), '../package.json'),
  ];
  for (const pkgPath of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown };
      if (typeof parsed.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim();
      }
    } catch {
      // try next candidate
    }
  }
  return 'unknown';
}

const APP_VERSION = readAppVersion();

// Initialize database and deterministic reminder scheduler eagerly on boot
getDb();
warnIfSessionSecretWeak();
startMonitoringScheduler();

const app = express();
const trustProxyConfig = resolveTrustProxyConfig();
app.set('trust proxy', trustProxyConfig);
app.disable('x-powered-by');
app.use(createCorsMiddleware());
app.use(express.json({ limit: '15mb' }));

// Security headers safe for iframe preview, Tauri desktop, and HTTPS deployments.
// HSTS is emitted ONLY when HTTPS is verified via TLS socket or a trusted local proxy.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  if (isProduction) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'"
    );
  }
  if (isSecureRequest(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Global API rate limiter (lightweight in-memory, safe for 4 GB RAM PCs)
const apiLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 300,
  message: 'Limite de requêtes atteinte. Veuillez patienter quelques secondes.',
});
app.use('/api', apiLimiter);

// Public health probe (no secrets exposed)
app.get('/api/health', (_req, res) => {
  const supabaseEnvConfigured = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
  res.json({
    status: 'ok',
    service: 'revetement-erp',
    version: APP_VERSION,
    mode: isProduction ? 'production' : 'development',
    databaseMode: 'sqlite-local',
    supabaseEnvConfigured,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api', licensePublicRouter);
app.use(attachAuth);
app.use('/api/auth', authRouter);
app.use('/api', coreRouter);
app.use('/api', operationsRouter);
app.use('/api', documentsRouter);
app.use('/api', contractsRouter);
app.use('/api', adminRouter);
app.use('/api', syncRouter);
app.use('/api', accountingRouter);
app.use('/api', taxRouter);
app.use('/api', companiesRouter);
app.use('/api', payrollRouter);
app.use('/api', licenseRouter);

async function start(): Promise<void> {
  if (!isProduction) {
    // Serve Web App Manifest cleanly in dev mode without requiring HMR dev-SW hooks
    app.get('/manifest.webmanifest', (_req, res) => {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.json({
        id: '/',
        name: 'REVÊTEMENT — Peinture · Décoration · Protection',
        short_name: 'REVÊTEMENT',
        description: 'Plateforme ERP pour le traitement de surfaces, peinture, décoration et protection industrielle.',
        theme_color: '#0A080A',
        background_color: '#0A080A',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        lang: 'fr',
        categories: ['business', 'productivity'],
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      });
    });

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) return next();
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled in middleware mode */'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve('./dist');
    if (fs.existsSync(distDir)) {
      // Cache fingerprinted static bundles aggressively to spare ADSL upload bandwidth
      const assetsDir = path.join(distDir, 'assets');
      if (fs.existsSync(assetsDir)) {
        app.use('/assets', express.static(assetsDir, { maxAge: '7d', immutable: true }));
      }
      app.use(express.static(distDir, { maxAge: '1h', index: false }));
      app.get(/^\/(?!api\/).*/, (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  // Centralized error handler — never leak stack traces
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[REVÊTEMENT] Erreur serveur:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Erreur interne du serveur.' });
    }
  });

  const server = app.listen(PORT, HOST, () => {
    console.log(
      `REVÊTEMENT ERP serveur prêt sur http://${HOST}:${PORT} (${isProduction ? 'production' : 'development'}, trust proxy: ${JSON.stringify(trustProxyConfig)})`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`Arrêt propre (${signal})…`);
    server.close(() => {
      closeAndResetDbForRestore();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((err) => {
  console.error('Échec démarrage serveur :', err);
  process.exit(1);
});
