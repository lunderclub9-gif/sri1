import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getActiveCompanyId, requireAuth } from '../auth';
import { getDb, logAudit } from '../db';
import {
  evaluateLicenseEnvelope,
  getConfiguredLicensePublicKey,
  parseLicenseTokenInput,
} from '../license';
import {
  ANNUAL_DISCOUNT_RATE,
  COMMERCIAL_PLAN_MAP,
  COMMERCIAL_PLANS,
  computePlanTotalMinor,
} from '../../src/domain/plans';

export const licensePublicRouter = Router();
// Public commercial plan catalog (shared by welcome showcase and admin console; contains zero secrets).
licensePublicRouter.get('/license/plans', (_req, res) => {
  res.json({
    annualDiscountRate: ANNUAL_DISCOUNT_RATE,
    plans: COMMERCIAL_PLANS,
  });
});

export const licenseRouter = Router();
licenseRouter.use(requireAuth);

function requireCompanyAdmin(role: string): boolean {
  return role === 'OWNER' || role === 'ADMIN';
}

function getActiveLicenseRow(db: ReturnType<typeof getDb>, companyId: string) {
  return db
    .prepare(
      `SELECT * FROM company_licenses
       WHERE company_id = ?
       ORDER BY activated_at DESC
       LIMIT 1`
    )
    .get(companyId) as Record<string, unknown> | undefined;
}

function mapDeviceRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    licenseId: String(row.license_id),
    deviceFingerprint: String(row.device_fingerprint),
    deviceName: String(row.device_name),
    platform: String(row.platform),
    status: String(row.status),
    activatedAt: String(row.activated_at),
    lastSeenAt: String(row.last_seen_at),
    replacedByDeviceId: row.replaced_by_device_id ? String(row.replaced_by_device_id) : null,
    replacedAt: row.replaced_at ? String(row.replaced_at) : null,
    replacedReason: row.replaced_reason ? String(row.replaced_reason) : null,
  };
}

licenseRouter.get('/license/status', (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const row = getActiveLicenseRow(db, companyId);
  const evaluation = evaluateLicenseEnvelope({
    envelope: row
      ? {
          payloadJson: String(row.payload_json),
          signatureB64: String(row.signature_b64),
        }
      : null,
    expectedCompanyId: companyId,
    storedStatus: row ? String(row.status) : null,
  });

  const devices = row
    ? (db
        .prepare(
          `SELECT * FROM license_devices
           WHERE company_id = ? AND license_id = ?
           ORDER BY CASE status WHEN 'ACTIVE' THEN 0 ELSE 1 END, last_seen_at DESC`
        )
        .all(companyId, String(row.id)) as Array<Record<string, unknown>>)
    : [];

  const activeDeviceCount = devices.filter((d) => String(d.status) === 'ACTIVE').length;
  const maxDevices = row ? Number(row.max_devices) : evaluation.payload?.maxDevices ?? 0;

  res.json({
    companyId,
    enforced: evaluation.enforced,
    validForUse: evaluation.validForUse,
    status: evaluation.status,
    reason: evaluation.reason,
    offlineResilient: evaluation.offlineResilient,
    daysUntilExpiry: evaluation.daysUntilExpiry,
    graceDaysRemaining: evaluation.graceDaysRemaining,
    publicKeyConfigured: Boolean(getConfiguredLicensePublicKey()),
    license: row
      ? {
          id: String(row.id),
          licenseKeyId: String(row.license_key_id),
          planCode: String(row.plan_code),
          maxDevices: Number(row.max_devices),
          graceDays: Number(row.grace_days),
          issuedAt: String(row.issued_at),
          expiresAt: String(row.expires_at),
          lastVerifiedAt: String(row.last_verified_at),
          activatedBy: String(row.activated_by),
          activatedAt: String(row.activated_at),
          features: evaluation.payload?.features ?? [],
        }
      : null,
    activeDeviceCount,
    maxDevices,
    devices: devices.map(mapDeviceRow),
  });
});

licenseRouter.post('/license/activate', (req, res) => {
  if (!requireCompanyAdmin(req.auth!.user.role)) {
    res.status(403).json({ error: 'Seul le dirigeant ou un administrateur peut activer une licence.' });
    return;
  }

  const schema = z.object({
    token: z.string().min(10).max(20_000).optional(),
    payloadJson: z.string().min(2).max(16_000).optional(),
    signatureB64: z.string().min(16).max(512).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Format de licence invalide.' });
    return;
  }

  const envelope =
    parsed.data.payloadJson && parsed.data.signatureB64
      ? parseLicenseTokenInput({ payloadJson: parsed.data.payloadJson, signatureB64: parsed.data.signatureB64 })
      : parsed.data.token
        ? parseLicenseTokenInput(parsed.data.token)
        : null;

  if (!envelope) {
    res.status(400).json({ error: 'Impossible de lire le jeton de licence signé (JSON ou Base64 requis).' });
    return;
  }

  const companyId = getActiveCompanyId(req);
  const publicKeyPem = getConfiguredLicensePublicKey();
  if (!publicKeyPem) {
    res.status(503).json({
      error: 'Clé publique Ed25519 non configurée sur ce serveur (REVETEMENT_LICENSE_PUBLIC_KEY). Activation refusée par sécurité.',
    });
    return;
  }

  const evaluation = evaluateLicenseEnvelope({
    envelope,
    expectedCompanyId: companyId,
    publicKeyPem,
  });

  if (!evaluation.validForUse || !evaluation.payload) {
    const httpStatus = evaluation.status === 'COMPANY_MISMATCH' ? 403 : 400;
    res.status(httpStatus).json({ error: evaluation.reason, status: evaluation.status });
    return;
  }

  const db = getDb();
  const id = `lic-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const payload = evaluation.payload;

  db.prepare(
    `INSERT INTO company_licenses (
       id, company_id, license_key_id, plan_code, payload_json, signature_b64,
       status, max_devices, grace_days, issued_at, expires_at, last_verified_at,
       activated_by, activated_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    companyId,
    payload.licenseId,
    payload.planCode,
    envelope.payloadJson,
    envelope.signatureB64.trim(),
    evaluation.status,
    payload.maxDevices,
    payload.graceDays,
    payload.issuedAt,
    payload.expiresAt,
    now,
    req.auth!.user.fullName,
    now,
    now
  );

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'LICENSE_ACTIVATED',
    'admin',
    id,
    `Licence ${payload.planCode} (${payload.licenseId}) activée pour ${companyId} (valide jusqu’au ${payload.expiresAt.slice(0, 10)}, grâce ${payload.graceDays} j).`,
    { companyId, sessionId: req.auth!.sessionId }
  );

  res.status(201).json({
    id,
    status: evaluation.status,
    planCode: payload.planCode,
    licenseKeyId: payload.licenseId,
    maxDevices: payload.maxDevices,
    graceDays: payload.graceDays,
    expiresAt: payload.expiresAt,
    reason: evaluation.reason,
  });
});

licenseRouter.post('/license/devices/register', (req, res) => {
  const schema = z.object({
    deviceFingerprint: z.string().trim().min(4).max(160),
    deviceName: z.string().trim().min(2).max(120),
    platform: z.enum(['WINDOWS', 'ANDROID', 'WEB']).default('WEB'),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Informations appareil invalides.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const lic = getActiveLicenseRow(db, companyId);
  if (!lic) {
    res.status(200).json({ registered: false, status: 'DEV_UNRESTRICTED', message: 'Aucune licence active à lier.' });
    return;
  }

  const now = new Date().toISOString();
  const licenseId = String(lic.id);
  const existing = db
    .prepare(
      `SELECT * FROM license_devices
       WHERE company_id = ? AND license_id = ? AND device_fingerprint = ? AND status = 'ACTIVE'
       LIMIT 1`
    )
    .get(companyId, licenseId, parsed.data.deviceFingerprint) as Record<string, unknown> | undefined;

  if (existing) {
    db.prepare('UPDATE license_devices SET device_name = ?, platform = ?, last_seen_at = ? WHERE id = ? AND company_id = ?').run(
      parsed.data.deviceName,
      parsed.data.platform,
      now,
      String(existing.id),
      companyId
    );
    res.json({ registered: true, reused: true, deviceId: String(existing.id) });
    return;
  }

  const activeCount = Number(
    (
      db
        .prepare("SELECT COUNT(*) AS cnt FROM license_devices WHERE company_id = ? AND license_id = ? AND status = 'ACTIVE'")
        .get(companyId, licenseId) as { cnt: number }
    ).cnt
  );
  const maxDevices = Number(lic.max_devices);
  if (activeCount >= maxDevices) {
    res.status(409).json({
      error: `Limite de postes autorisés atteinte (${activeCount}/${maxDevices}). Remplacez un ancien appareil depuis Administration → Configuration.`,
    });
    return;
  }

  const deviceId = `ldv-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO license_devices (id, company_id, license_id, device_fingerprint, device_name, platform, status, activated_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
  ).run(deviceId, companyId, licenseId, parsed.data.deviceFingerprint, parsed.data.deviceName, parsed.data.platform, now, now);

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'LICENSE_DEVICE_REGISTERED',
    'admin',
    deviceId,
    `Appareil autorisé : ${parsed.data.deviceName} (${parsed.data.platform}).`,
    { companyId, sessionId: req.auth!.sessionId }
  );

  res.status(201).json({ registered: true, reused: false, deviceId, activeDeviceCount: activeCount + 1, maxDevices });
});

licenseRouter.post('/license/devices/:id/replace', (req, res) => {
  if (!requireCompanyAdmin(req.auth!.user.role)) {
    res.status(403).json({ error: 'Seul le dirigeant ou un administrateur peut remplacer un appareil licencié.' });
    return;
  }

  const schema = z.object({
    newDeviceFingerprint: z.string().trim().min(4).max(160),
    newDeviceName: z.string().trim().min(2).max(120),
    platform: z.enum(['WINDOWS', 'ANDROID', 'WEB']).default('WINDOWS'),
    reason: z.string().trim().min(3, 'Indiquez le motif du remplacement.').max(240),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Remplacement invalide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const oldDeviceId = String(req.params.id);
  const oldDevice = db
    .prepare('SELECT * FROM license_devices WHERE id = ? AND company_id = ?')
    .get(oldDeviceId, companyId) as Record<string, unknown> | undefined;

  if (!oldDevice) {
    res.status(404).json({ error: 'Appareil introuvable dans cette entreprise.' });
    return;
  }
  if (String(oldDevice.status) !== 'ACTIVE') {
    res.status(409).json({ error: 'Cet appareil n’est plus actif.' });
    return;
  }

  const now = new Date().toISOString();
  const newDeviceId = `ldv-${crypto.randomUUID().slice(0, 8)}`;

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO license_devices (id, company_id, license_id, device_fingerprint, device_name, platform, status, activated_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
    ).run(
      newDeviceId,
      companyId,
      String(oldDevice.license_id),
      parsed.data.newDeviceFingerprint,
      parsed.data.newDeviceName,
      parsed.data.platform,
      now,
      now
    );

    db.prepare(
      `UPDATE license_devices
       SET status = 'REPLACED', replaced_by_device_id = ?, replaced_at = ?, replaced_reason = ?
       WHERE id = ? AND company_id = ?`
    ).run(newDeviceId, now, parsed.data.reason, oldDeviceId, companyId);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur remplacement appareil licence:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible de remplacer cet appareil.' });
    return;
  }

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'LICENSE_DEVICE_REPLACED',
    'admin',
    oldDeviceId,
    `Appareil « ${String(oldDevice.device_name)} » remplacé par « ${parsed.data.newDeviceName} » (${parsed.data.platform}). Motif : ${parsed.data.reason}`,
    { companyId, sessionId: req.auth!.sessionId }
  );

  res.status(201).json({ replacedDeviceId: oldDeviceId, newDeviceId, replacedAt: now });
});

function mapCommercialOrderRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    companyId: String(r.company_id),
    companyName: String(r.company_name),
    planCode: String(r.plan_code),
    billingCycle: String(r.billing_cycle),
    currency: String(r.currency),
    amountMinor: Number(r.amount_minor),
    requestedDevices: Number(r.requested_devices),
    requestedUsers: Number(r.requested_users),
    contactName: String(r.contact_name),
    contactEmail: String(r.contact_email),
    contactPhone: String(r.contact_phone || ''),
    notes: String(r.notes || ''),
    status: String(r.status),
    createdBy: String(r.created_by),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

licenseRouter.get('/license/orders', (req, res) => {
  if (!requireCompanyAdmin(req.auth!.user.role)) {
    res.status(403).json({ error: 'Accès réservé au dirigeant ou à un administrateur.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const scopeAll = req.auth!.user.role === 'OWNER' && req.query.scope === 'all';
  const rows = scopeAll
    ? (db.prepare('SELECT * FROM commercial_orders ORDER BY created_at DESC LIMIT 100').all() as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM commercial_orders WHERE company_id = ? ORDER BY created_at DESC LIMIT 50')
        .all(companyId) as Array<Record<string, unknown>>);
  res.json({ orders: rows.map(mapCommercialOrderRow) });
});

licenseRouter.post('/license/orders', (req, res) => {
  if (!requireCompanyAdmin(req.auth!.user.role)) {
    res.status(403).json({ error: 'Seul le dirigeant ou un administrateur peut enregistrer une commande de licence.' });
    return;
  }
  const schema = z.object({
    planCode: z.enum(['TRIAL', 'STANDARD', 'PRO', 'ENTERPRISE']),
    billingCycle: z.enum(['MONTHLY', 'ANNUAL']).default('ANNUAL'),
    currency: z.enum(['DZD', 'EUR', 'USD']).default('DZD'),
    contactName: z.string().trim().min(2, 'Nom du contact requis.').max(120),
    contactEmail: z.string().trim().email('Adresse e-mail invalide.').max(160),
    contactPhone: z.string().trim().max(40).optional().default(''),
    notes: z.string().trim().max(500).optional().default(''),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Demande commerciale invalide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(companyId) as { name?: string } | undefined;
  const companyName = String(company?.name || companyId);
  const plan = COMMERCIAL_PLAN_MAP[parsed.data.planCode];
  // Always compute amount server-side from the canonical plan catalog.
  const amountMinor = computePlanTotalMinor(parsed.data.planCode, parsed.data.billingCycle, parsed.data.currency);
  const id = `ORD-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO commercial_orders (
       id, company_id, company_name, plan_code, billing_cycle, currency, amount_minor,
       requested_devices, requested_users, contact_name, contact_email, contact_phone,
       notes, status, created_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REQUESTED', ?, ?, ?)`
  ).run(
    id,
    companyId,
    companyName,
    plan.code,
    parsed.data.billingCycle,
    parsed.data.currency,
    amountMinor,
    plan.maxDevices,
    plan.maxUsers,
    parsed.data.contactName,
    parsed.data.contactEmail.toLowerCase(),
    parsed.data.contactPhone,
    parsed.data.notes,
    req.auth!.user.fullName,
    now,
    now
  );

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'COMMERCIAL_ORDER_CREATED',
    'admin',
    id,
    `Commande de licence ${plan.code} (${parsed.data.billingCycle}) enregistrée pour « ${companyName} ».`,
    { companyId, sessionId: req.auth!.sessionId }
  );

  const row = db.prepare('SELECT * FROM commercial_orders WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json(mapCommercialOrderRow(row));
});

licenseRouter.patch('/license/orders/:id/status', (req, res) => {
  if (req.auth!.user.role !== 'OWNER') {
    res.status(403).json({ error: 'Seul le Propriétaire peut modifier le statut d’une commande commerciale.' });
    return;
  }
  const schema = z.object({
    status: z.enum(['REQUESTED', 'QUOTED', 'FULFILLED', 'CANCELLED']),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Statut de commande invalide.' });
    return;
  }
  const db = getDb();
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM commercial_orders WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Commande introuvable.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE commercial_orders SET status = ?, updated_at = ? WHERE id = ?').run(parsed.data.status, now, id);
  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'COMMERCIAL_ORDER_UPDATED',
    'admin',
    id,
    `Statut commande ${id} mis à jour : ${String(existing.status)} → ${parsed.data.status}.`,
    { companyId: String(existing.company_id), sessionId: req.auth!.sessionId }
  );
  const updated = db.prepare('SELECT * FROM commercial_orders WHERE id = ?').get(id) as Record<string, unknown>;
  res.json(mapCommercialOrderRow(updated));
});

