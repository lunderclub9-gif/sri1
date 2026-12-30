import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, logAudit } from '../db';
import { getActiveCompanyId, requireAuth } from '../auth';

export const companiesRouter = Router();
companiesRouter.use(requireAuth);

const ALL_MODULE_KEYS = [
  'dashboard',
  'projects',
  'crm',
  'finance',
  'stock',
  'planning',
  'hr',
  'assets',
  'documents',
  'contracts',
  'reports',
  'admin',
] as const;

function parseEnabledModules(raw: unknown): string[] {
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter((m): m is string => typeof m === 'string' && (ALL_MODULE_KEYS as readonly string[]).includes(m));
        if (filtered.length > 0) return Array.from(new Set([...filtered, 'dashboard', 'admin']));
      }
    } catch {
      // fall through to default modules
    }
  }
  return [...ALL_MODULE_KEYS];
}

function mapCompany(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    name: String(r.name || ''),
    legalForm: String(r.legal_form || ''),
    taxRegime: String(r.tax_regime || 'REEL_TVA'),
    rcNumber: String(r.rc_number || ''),
    nif: String(r.nif || ''),
    nis: String(r.nis || ''),
    aiNumber: String(r.ai_number || ''),
    address: String(r.address || ''),
    phone: String(r.phone || ''),
    email: String(r.email || ''),
    website: String(r.website || ''),
    logoDataUrl: String(r.logo_data_url || ''),
    currency: String(r.currency || 'DZD'),
    defaultTvaBps: Number(r.default_tva_bps ?? 0),
    invoicePrefix: String(r.invoice_prefix || 'FAC'),
    quotePrefix: String(r.quote_prefix || 'DEV'),
    invoiceFooter: String(r.invoice_footer || ''),
    enabledModules: parseEnabledModules(r.enabled_modules_json),
    defaultLanguage: String(r.default_language || 'fr'),
    autoBackupEnabled: Number(r.auto_backup_enabled ?? 1) === 1,
    autoBackupIntervalHours: Number(r.auto_backup_interval_hours ?? 24),
    isActive: Number(r.is_active) === 1,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

// Lists strictly the companies the authenticated user belongs to (or all active for OWNER)
companiesRouter.get('/companies', (req, res) => {
  const db = getDb();
  const user = req.auth!.user;
  const activeCompanyId = getActiveCompanyId(req);

  const rows =
    user.role === 'OWNER'
      ? (db.prepare('SELECT * FROM companies WHERE is_active = 1 ORDER BY created_at ASC').all() as Array<Record<string, unknown>>)
      : (db
          .prepare(
            `SELECT c.*
             FROM companies c
             JOIN company_memberships m ON m.company_id = c.id
             WHERE m.user_id = ? AND c.is_active = 1
             ORDER BY c.created_at ASC`
          )
          .all(user.id) as Array<Record<string, unknown>>);

  res.json({
    activeCompanyId,
    companies: rows.map(mapCompany),
  });
});

// Commercial portfolio overview across all active client companies (OWNER only)
companiesRouter.get('/companies/summary', (req, res) => {
  const user = req.auth!.user;
  if (user.role !== 'OWNER') {
    res.status(403).json({ error: 'Seul le Propriétaire peut consulter le portefeuille multi-sociétés.' });
    return;
  }
  const db = getDb();
  const activeCompanyId = getActiveCompanyId(req);
  const rows = db
    .prepare('SELECT * FROM companies WHERE is_active = 1 ORDER BY created_at ASC')
    .all() as Array<Record<string, unknown>>;

  const items = rows.map((r) => {
    const companyId = String(r.id);
    const lic = db
      .prepare(
        `SELECT id, plan_code, status, max_devices, expires_at
         FROM company_licenses
         WHERE company_id = ?
         ORDER BY activated_at DESC
         LIMIT 1`
      )
      .get(companyId) as
      | { id: string; plan_code: string; status: string; max_devices: number; expires_at: string }
      | undefined;

    const usersRow = db
      .prepare(
        `SELECT COUNT(DISTINCT m.user_id) AS cnt
         FROM company_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.company_id = ? AND u.is_active = 1`
      )
      .get(companyId) as { cnt: number };

    const activeDevicesRow = lic
      ? (db
          .prepare("SELECT COUNT(*) AS cnt FROM license_devices WHERE company_id = ? AND license_id = ? AND status = 'ACTIVE'")
          .get(companyId, lic.id) as { cnt: number })
      : { cnt: 0 };

    const ordersRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM commercial_orders WHERE company_id = ? AND status IN ('REQUESTED','QUOTED')")
      .get(companyId) as { cnt: number };

    const enabledModules = parseEnabledModules(r.enabled_modules_json);
    return {
      ...mapCompany(r),
      usersCount: Number(usersRow?.cnt || 0),
      activeDevicesCount: Number(activeDevicesRow?.cnt || 0),
      openOrdersCount: Number(ordersRow?.cnt || 0),
      enabledModulesCount: enabledModules.length,
      license: lic
        ? {
            planCode: String(lic.plan_code),
            status: String(lic.status),
            maxDevices: Number(lic.max_devices),
            expiresAt: String(lic.expires_at),
          }
        : null,
    };
  });

  res.json({ activeCompanyId, companies: items });
});

const createCompanySchema = z.object({
  name: z.string().trim().min(2, 'Nom de société requis (minimum 2 caractères).').max(140),
  legalForm: z.string().trim().max(40).optional().default(''),
  taxRegime: z.enum(['REEL_TVA', 'IFU', 'EXEMPT']).default('REEL_TVA'),
  rcNumber: z.string().trim().max(64).optional().default(''),
  nif: z.string().trim().max(64).optional().default(''),
  nis: z.string().trim().max(64).optional().default(''),
  aiNumber: z.string().trim().max(64).optional().default(''),
  address: z.string().trim().max(240).optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  email: z.string().trim().email('Adresse e-mail invalide.').optional().or(z.literal('')),
  currency: z.enum(['DZD', 'EUR', 'USD', 'MAD', 'TND']).default('DZD'),
  defaultTvaBps: z.number().int().min(0).max(5000).default(1900),
  invoicePrefix: z.string().trim().regex(/^[A-Za-z0-9_-]{2,12}$/).optional(),
  quotePrefix: z.string().trim().regex(/^[A-Za-z0-9_-]{2,12}$/).optional(),
  enabledModules: z.array(z.enum(ALL_MODULE_KEYS)).min(2).optional(),
});

companiesRouter.post('/companies', (req, res) => {
  const user = req.auth!.user;
  if (user.role !== 'OWNER') {
    res.status(403).json({ error: 'Seul le Propriétaire peut créer une nouvelle société.' });
    return;
  }
  const parsed = createCompanySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données de société invalides.' });
    return;
  }
  const db = getDb();
  const id = `cmp-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();

  const enabledModulesJson = JSON.stringify(
    parsed.data.enabledModules
      ? Array.from(new Set([...parsed.data.enabledModules, 'dashboard', 'admin']))
      : [...ALL_MODULE_KEYS]
  );

  db.prepare(
    `INSERT INTO companies (
       id, name, legal_form, tax_regime, rc_number, nif, nis, ai_number,
       address, phone, email, currency, default_tva_bps, invoice_prefix, quote_prefix,
       enabled_modules_json, is_active, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    parsed.data.name,
    parsed.data.legalForm,
    parsed.data.taxRegime,
    parsed.data.rcNumber,
    parsed.data.nif,
    parsed.data.nis,
    parsed.data.aiNumber,
    parsed.data.address,
    parsed.data.phone,
    parsed.data.email || '',
    parsed.data.currency,
    parsed.data.defaultTvaBps,
    (parsed.data.invoicePrefix || 'FAC').toUpperCase(),
    (parsed.data.quotePrefix || 'DEV').toUpperCase(),
    enabledModulesJson,
    now,
    now
  );

  db.prepare(
    `INSERT OR IGNORE INTO company_memberships (user_id, company_id, role, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(user.id, id, user.role, now);

  logAudit(
    user.fullName,
    user.role,
    'COMPANY_CREATED',
    'company',
    id,
    `Création de la société « ${parsed.data.name} » (${parsed.data.taxRegime})`,
    {
      companyId: id,
      sessionId: req.auth?.sessionId,
      newValue: { id, name: parsed.data.name, taxRegime: parsed.data.taxRegime },
    }
  );

  const row = db.prepare('SELECT * FROM companies WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json(mapCompany(row));
});

const switchSchema = z.object({
  companyId: z.string().trim().min(1).max(64),
});

companiesRouter.post('/companies/switch', (req, res) => {
  const parsed = switchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Identifiant de société requis.' });
    return;
  }
  const db = getDb();
  const user = req.auth!.user;
  const targetId = parsed.data.companyId;
  const prevCompanyId = getActiveCompanyId(req);

  const company = db
    .prepare('SELECT * FROM companies WHERE id = ? AND is_active = 1')
    .get(targetId) as Record<string, unknown> | undefined;
  if (!company) {
    res.status(404).json({ error: 'Société introuvable ou inactive.' });
    return;
  }

  if (user.role !== 'OWNER') {
    const member = db
      .prepare('SELECT 1 FROM company_memberships WHERE user_id = ? AND company_id = ?')
      .get(user.id, targetId);
    if (!member) {
      res.status(403).json({ error: 'Accès refusé : vous n’êtes pas membre de cette société.' });
      return;
    }
  }

  db.prepare('UPDATE sessions SET company_id = ? WHERE id = ?').run(targetId, req.auth!.sessionId);

  logAudit(
    user.fullName,
    user.role,
    'COMPANY_SWITCHED',
    'session',
    req.auth!.sessionId,
    `Changement de société active : ${prevCompanyId} → ${targetId}`,
    {
      companyId: targetId,
      sessionId: req.auth?.sessionId,
      prevValue: { companyId: prevCompanyId },
      newValue: { companyId: targetId },
    }
  );

  res.json({ activeCompanyId: targetId, company: mapCompany(company) });
});

const addMemberSchema = z.object({
  userId: z.string().trim().min(1),
  role: z.enum(['OWNER', 'ADMIN', 'MANAGER', 'SUPERVISOR', 'ACCOUNTANT', 'EMPLOYEE']).optional(),
});

companiesRouter.post('/companies/:id/members', (req, res) => {
  const actor = req.auth!.user;
  if (actor.role !== 'OWNER') {
    res.status(403).json({ error: 'Seul le Propriétaire peut gérer les appartenances multi-sociétés.' });
    return;
  }
  const parsed = addMemberSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Membre invalide.' });
    return;
  }
  const db = getDb();
  const companyId = String(req.params.id);
  const company = db.prepare('SELECT id FROM companies WHERE id = ?').get(companyId);
  if (!company) {
    res.status(404).json({ error: 'Société introuvable.' });
    return;
  }
  const targetUser = db.prepare('SELECT id, role, full_name FROM users WHERE id = ?').get(parsed.data.userId) as
    | { id: string; role: string; full_name: string }
    | undefined;
  if (!targetUser) {
    res.status(404).json({ error: 'Utilisateur introuvable.' });
    return;
  }
  const assignedRole = parsed.data.role || targetUser.role;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO company_memberships (user_id, company_id, role, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, company_id) DO UPDATE SET role = excluded.role`
  ).run(targetUser.id, companyId, assignedRole, now);

  logAudit(
    actor.fullName,
    actor.role,
    'COMPANY_MEMBER_ASSIGNED',
    'company_membership',
    `${companyId}:${targetUser.id}`,
    `Affectation de ${targetUser.full_name} à la société ${companyId} (${assignedRole})`,
    { companyId, sessionId: req.auth?.sessionId, newValue: { userId: targetUser.id, role: assignedRole } }
  );

  res.status(201).json({ companyId, userId: targetUser.id, role: assignedRole });
});

// Active company profile & customization (isolated to the authenticated session's active company)
companiesRouter.get('/companies/current', (req, res) => {
  const db = getDb();
  const activeCompanyId = getActiveCompanyId(req);
  let row = db.prepare('SELECT * FROM companies WHERE id = ?').get(activeCompanyId) as Record<string, unknown> | undefined;
  if (!row && activeCompanyId === 'default') {
    const s = db.prepare("SELECT * FROM company_settings WHERE id = 'default'").get() as Record<string, unknown> | undefined;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO companies (id, name, legal_form, tax_regime, rc_number, nif, nis, ai_number, address, phone, email, currency, default_tva_bps, is_active, created_at, updated_at)
       VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      String(s?.company_name || ''),
      String(s?.legal_form || ''),
      String(s?.tax_regime || 'REEL_TVA'),
      String(s?.rc_number || ''),
      String(s?.nif || ''),
      String(s?.nis || ''),
      String(s?.ai_number || ''),
      String(s?.address || ''),
      String(s?.phone || ''),
      String(s?.email || ''),
      String(s?.currency || 'DZD'),
      Number(s?.default_tva_bps ?? 0),
      now,
      now
    );
    row = db.prepare('SELECT * FROM companies WHERE id = ?').get('default') as Record<string, unknown> | undefined;
  }
  if (!row) {
    res.status(404).json({ error: 'Société active introuvable.' });
    return;
  }
  res.json(mapCompany(row));
});

const safeLogoSchema = z
  .string()
  .max(480_000, 'Le logo dépasse la taille maximale autorisée (environ 350 Ko).')
  .refine(
    (val) =>
      val === '' ||
      /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(val),
    'Format de logo invalide. Utilisez une image PNG, JPEG ou WebP.'
  );

const safeWebsiteSchema = z
  .string()
  .trim()
  .max(180)
  .refine(
    (val) => val === '' || /^https?:\/\/[^\s]+$/i.test(val),
    'L’adresse web doit commencer par https:// ou http://.'
  );

const updateCurrentCompanySchema = z.object({
  name: z.string().trim().min(2, 'Raison sociale requise (minimum 2 caractères).').max(140),
  legalForm: z.string().trim().max(40).optional(),
  taxRegime: z.enum(['REEL_TVA', 'IFU', 'EXEMPT']).optional(),
  rcNumber: z.string().trim().max(64).optional(),
  nif: z.string().trim().max(64).optional(),
  nis: z.string().trim().max(64).optional(),
  aiNumber: z.string().trim().max(64).optional(),
  address: z.string().trim().max(240).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().email('Adresse e-mail invalide.').optional().or(z.literal('')),
  website: safeWebsiteSchema.optional(),
  logoDataUrl: safeLogoSchema.optional(),
  currency: z.enum(['DZD', 'EUR', 'USD', 'MAD', 'TND']).optional(),
  defaultTvaBps: z.number().int().min(0).max(5000).optional(),
  invoicePrefix: z.string().trim().regex(/^[A-Za-z0-9_-]{2,12}$/, 'Préfixe facture invalide (2 à 12 caractères alphanumériques).').optional(),
  quotePrefix: z.string().trim().regex(/^[A-Za-z0-9_-]{2,12}$/, 'Préfixe devis invalide (2 à 12 caractères alphanumériques).').optional(),
  invoiceFooter: z.string().trim().max(400).optional(),
  enabledModules: z.array(z.enum(ALL_MODULE_KEYS)).min(2).optional(),
  autoBackupEnabled: z.boolean().optional(),
  autoBackupIntervalHours: z.number().int().min(1).max(168).optional(),
});

companiesRouter.patch('/companies/current', (req, res) => {
  const actor = req.auth!.user;
  if (actor.role !== 'OWNER' && actor.role !== 'ADMIN') {
    res.status(403).json({ error: 'Seuls le Propriétaire et l’Administrateur peuvent personnaliser la société.' });
    return;
  }
  const activeCompanyId = getActiveCompanyId(req);
  const parsed = updateCurrentCompanySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Paramètres société invalides.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM companies WHERE id = ?').get(activeCompanyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Société active introuvable.' });
    return;
  }

  const d = parsed.data;
  const now = new Date().toISOString();
  const nextModules = d.enabledModules
    ? JSON.stringify(Array.from(new Set([...d.enabledModules, 'dashboard', 'admin'])))
    : String(existing.enabled_modules_json || JSON.stringify(ALL_MODULE_KEYS));

  db.prepare(
    `UPDATE companies
     SET name = ?,
         legal_form = COALESCE(?, legal_form),
         tax_regime = COALESCE(?, tax_regime),
         rc_number = COALESCE(?, rc_number),
         nif = COALESCE(?, nif),
         nis = COALESCE(?, nis),
         ai_number = COALESCE(?, ai_number),
         address = COALESCE(?, address),
         phone = COALESCE(?, phone),
         email = COALESCE(?, email),
         website = COALESCE(?, website),
         logo_data_url = COALESCE(?, logo_data_url),
         currency = COALESCE(?, currency),
         default_tva_bps = COALESCE(?, default_tva_bps),
         invoice_prefix = COALESCE(?, invoice_prefix),
         quote_prefix = COALESCE(?, quote_prefix),
         invoice_footer = COALESCE(?, invoice_footer),
         enabled_modules_json = ?,
         auto_backup_enabled = COALESCE(?, auto_backup_enabled),
         auto_backup_interval_hours = COALESCE(?, auto_backup_interval_hours),
         updated_at = ?
     WHERE id = ?`
  ).run(
    d.name,
    d.legalForm ?? null,
    d.taxRegime ?? null,
    d.rcNumber ?? null,
    d.nif ?? null,
    d.nis ?? null,
    d.aiNumber ?? null,
    d.address ?? null,
    d.phone ?? null,
    d.email ?? null,
    d.website ?? null,
    d.logoDataUrl ?? null,
    d.currency ?? null,
    d.defaultTvaBps ?? null,
    d.invoicePrefix ? d.invoicePrefix.toUpperCase() : null,
    d.quotePrefix ? d.quotePrefix.toUpperCase() : null,
    d.invoiceFooter ?? null,
    nextModules,
    d.autoBackupEnabled === undefined ? null : d.autoBackupEnabled ? 1 : 0,
    d.autoBackupIntervalHours ?? null,
    now,
    activeCompanyId
  );

  // Mirror legacy company_settings strictly for the default company so legacy exports stay consistent
  if (activeCompanyId === 'default') {
    db.prepare(
      `UPDATE company_settings
       SET company_name = ?,
           legal_form = COALESCE(?, legal_form),
           tax_id = COALESCE(?, tax_id),
           tax_regime = COALESCE(?, tax_regime),
           rc_number = COALESCE(?, rc_number),
           nif = COALESCE(?, nif),
           nis = COALESCE(?, nis),
           ai_number = COALESCE(?, ai_number),
           address = COALESCE(?, address),
           phone = COALESCE(?, phone),
           email = COALESCE(?, email),
           currency = COALESCE(?, currency),
           default_tva_bps = COALESCE(?, default_tva_bps),
           auto_backup_enabled = COALESCE(?, auto_backup_enabled),
           auto_backup_interval_hours = COALESCE(?, auto_backup_interval_hours),
           updated_at = ?
       WHERE id = 'default'`
    ).run(
      d.name,
      d.legalForm ?? null,
      d.nif ?? null,
      d.taxRegime ?? null,
      d.rcNumber ?? null,
      d.nif ?? null,
      d.nis ?? null,
      d.aiNumber ?? null,
      d.address ?? null,
      d.phone ?? null,
      d.email ?? null,
      d.currency ?? null,
      d.defaultTvaBps ?? null,
      d.autoBackupEnabled === undefined ? null : d.autoBackupEnabled ? 1 : 0,
      d.autoBackupIntervalHours ?? null,
      now
    );
  }

  logAudit(
    actor.fullName,
    actor.role,
    'COMPANY_UPDATED',
    'company',
    activeCompanyId,
    `Personnalisation de la société « ${d.name} » mise à jour.`,
    { companyId: activeCompanyId, sessionId: req.auth?.sessionId }
  );

  const updated = db.prepare('SELECT * FROM companies WHERE id = ?').get(activeCompanyId) as Record<string, unknown>;
  res.json(mapCompany(updated));
});

