import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, logAudit } from '../db';
import { getActiveCompanyId, requireAuth, requirePermission } from '../auth';
import { hasPermission } from '../../src/domain/rbac';
import {
  canTransitionDeclarationStatus,
  computeG50Preparation,
  computeNextMonthDay20,
  type DeclarationStatus,
  type DeclarationType,
  type TaxRegime,
  type TaxRule,
  type TaxType,
  type ValidationStatus,
} from '../../src/domain/algerianTax';

export const taxRouter = Router();
taxRouter.use(requireAuth);

const PERIOD_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function previousPeriodKey(periodKey: string): string {
  const [y, m] = periodKey.split('-').map(Number);
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  return `${prevY}-${String(prevM).padStart(2, '0')}`;
}

function mapRuleRow(r: Record<string, unknown>): TaxRule {
  return {
    id: String(r.id),
    ruleKey: String(r.rule_key),
    name: String(r.name),
    taxType: String(r.tax_type) as TaxType,
    rateBps: Number(r.rate_bps),
    calculationMethod: String(r.calculation_method) as TaxRule['calculationMethod'],
    eligibleRegime: String(r.eligible_regime) as TaxRule['eligibleRegime'],
    effectiveFrom: String(r.effective_from),
    effectiveTo: r.effective_to ? String(r.effective_to) : null,
    legalReference: String(r.legal_reference || ''),
    validationStatus: String(r.validation_status) as ValidationStatus,
    notes: String(r.notes || ''),
    isActive: Number(r.is_active) === 1,
  };
}

function getFiscalProfile(db: ReturnType<typeof getDb>, companyId: string) {
  const row = db
    .prepare(
      `SELECT name AS company_name, currency, default_tva_bps, tax_regime, rc_number, nif, nis, ai_number, updated_at
       FROM companies WHERE id = ?`
    )
    .get(companyId) as Record<string, unknown> | undefined;
  const fallback = !row && companyId === 'default'
    ? (db
        .prepare(
          `SELECT company_name, currency, default_tva_bps, tax_regime, rc_number, nif, nis, ai_number, updated_at
           FROM company_settings WHERE id = 'default'`
        )
        .get() as Record<string, unknown> | undefined)
    : row;
  const regimeRaw = String(fallback?.tax_regime || 'REEL_TVA');
  const taxRegime: TaxRegime =
    regimeRaw === 'IFU' || regimeRaw === 'EXEMPT' ? regimeRaw : 'REEL_TVA';
  return {
    companyId,
    companyName: String(fallback?.company_name || ''),
    currency: String(fallback?.currency || 'DZD'),
    defaultTvaBps: Number(fallback?.default_tva_bps ?? 0),
    taxRegime,
    rcNumber: String(fallback?.rc_number || ''),
    nif: String(fallback?.nif || ''),
    nis: String(fallback?.nis || ''),
    aiNumber: String(fallback?.ai_number || ''),
    updatedAt: String(fallback?.updated_at || ''),
  };
}

function computeG50FromDb(db: ReturnType<typeof getDb>, companyId: string, periodKey: string) {
  const profile = getFiscalProfile(db, companyId);
  const invAgg = db
    .prepare(
      `SELECT
         COALESCE(SUM(total_ht_minor), 0) AS revenue_ht,
         COALESCE(SUM(total_tva_minor), 0) AS tva_collected
       FROM invoices
       WHERE company_id = ? AND type = 'INVOICE' AND status != 'CANCELLED' AND substr(issue_date, 1, 7) = ?`
    )
    .get(companyId, periodKey) as { revenue_ht: number; tva_collected: number };

  const expAgg = db
    .prepare(
      `SELECT
         COALESCE(SUM(amount_ht_minor), 0) AS expenses_ht,
         COALESCE(SUM(amount_tva_minor), 0) AS tva_deductible
       FROM expenses
       WHERE company_id = ? AND status IN ('APPROVED', 'PAID') AND substr(expense_date, 1, 7) = ?`
    )
    .get(companyId, periodKey) as { expenses_ht: number; tva_deductible: number };

  const prevPeriod = previousPeriodKey(periodKey);
  const prevDecl = db
    .prepare(
      `SELECT credit_carry_forward_minor FROM tax_declarations
       WHERE company_id = ? AND declaration_type = 'G50' AND period_key = ?
       ORDER BY updated_at DESC LIMIT 1`
    )
    .get(companyId, prevPeriod) as { credit_carry_forward_minor: number } | undefined;

  return computeG50Preparation({
    periodKey,
    regime: profile.taxRegime,
    revenueHtMinor: Number(invAgg?.revenue_ht || 0),
    tvaCollectedMinor: Number(invAgg?.tva_collected || 0),
    deductibleExpensesHtMinor: Number(expAgg?.expenses_ht || 0),
    tvaDeductibleMinor: Number(expAgg?.tva_deductible || 0),
    priorCreditMinor: Number(prevDecl?.credit_carry_forward_minor || 0),
  });
}

// --- Fiscal Profile ---
taxRouter.get('/tax/profile', requirePermission('finance', 'view'), (req, res) => {
  res.json(getFiscalProfile(getDb(), getActiveCompanyId(req)));
});

const updateProfileSchema = z.object({
  taxRegime: z.enum(['REEL_TVA', 'IFU', 'EXEMPT']),
  rcNumber: z.string().trim().max(64).optional().default(''),
  nif: z.string().trim().max(64).optional().default(''),
  nis: z.string().trim().max(64).optional().default(''),
  aiNumber: z.string().trim().max(64).optional().default(''),
});

taxRouter.patch('/tax/profile', (req, res) => {
  const role = req.auth!.user.role;
  if (!hasPermission(role, 'admin', 'manage') && !hasPermission(role, 'finance', 'approve')) {
    res.status(403).json({ error: 'Permissions insuffisantes pour modifier le profil fiscal.' });
    return;
  }
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Profil fiscal invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const prev = getFiscalProfile(db, companyId);
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE companies
     SET tax_regime = ?, rc_number = ?, nif = ?, nis = ?, ai_number = ?, updated_at = ?
     WHERE id = ?`
  ).run(parsed.data.taxRegime, parsed.data.rcNumber, parsed.data.nif, parsed.data.nis, parsed.data.aiNumber, now, companyId);

  if (companyId === 'default') {
    db.prepare(
      `UPDATE company_settings
       SET tax_regime = ?, rc_number = ?, nif = ?, nis = ?, ai_number = ?, updated_at = ?
       WHERE id = 'default'`
    ).run(parsed.data.taxRegime, parsed.data.rcNumber, parsed.data.nif, parsed.data.nis, parsed.data.aiNumber, now);
  }

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'FISCAL_PROFILE_UPDATED',
    'company',
    companyId,
    `Profil fiscal mis à jour (${parsed.data.taxRegime})`,
    {
      companyId,
      sessionId: req.auth?.sessionId,
      prevValue: { taxRegime: prev.taxRegime, rcNumber: prev.rcNumber, nif: prev.nif, nis: prev.nis, aiNumber: prev.aiNumber },
      newValue: parsed.data,
    }
  );

  res.json(getFiscalProfile(db, companyId));
});

// --- Versioned Tax Rules Catalog ---
taxRouter.get('/tax/rules', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const rows = db
    .prepare("SELECT * FROM tax_rules WHERE company_id = ? OR company_id = 'default' ORDER BY tax_type ASC, rule_key ASC, effective_from DESC")
    .all(companyId) as Array<Record<string, unknown>>;
  res.json(rows.map(mapRuleRow));
});

const createRuleSchema = z.object({
  ruleKey: z.string().trim().regex(/^[A-Z0-9_]{3,40}$/, 'Clé de règle invalide (majuscules, chiffres, _).'),
  name: z.string().trim().min(3).max(160),
  taxType: z.enum(['TVA', 'IBS', 'IRG', 'IFU', 'TIMBRE', 'CNAS', 'CASNOS', 'LOCAL_TAX', 'OTHER']),
  rateBps: z.number().int().min(0).max(10000),
  calculationMethod: z.enum(['PERCENT_HT', 'PERCENT_GROSS', 'PROGRESSIVE_SCALE', 'FIXED_OR_TIERED']).default('PERCENT_HT'),
  eligibleRegime: z.enum(['REEL_TVA', 'IFU', 'EXEMPT', 'ALL']).default('ALL'),
  effectiveFrom: z.string().regex(DATE_REGEX, 'Date effectiveFrom invalide (AAAA-MM-JJ).'),
  effectiveTo: z.string().regex(DATE_REGEX).nullable().optional(),
  legalReference: z.string().trim().max(200).optional().default(''),
  validationStatus: z.enum(['REQUIRES_PROFESSIONAL_VALIDATION', 'VALIDATED', 'DEPRECATED']).default('REQUIRES_PROFESSIONAL_VALIDATION'),
  notes: z.string().trim().max(500).optional().default(''),
});

taxRouter.post('/tax/rules', requirePermission('admin', 'manage'), (req, res) => {
  const parsed = createRuleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Règle fiscale invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const id = `txr-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO tax_rules (
       id, rule_key, name, tax_type, rate_bps, calculation_method, eligible_regime,
       effective_from, effective_to, legal_reference, validation_status, notes, is_active, company_id, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    parsed.data.ruleKey,
    parsed.data.name,
    parsed.data.taxType,
    parsed.data.rateBps,
    parsed.data.calculationMethod,
    parsed.data.eligibleRegime,
    parsed.data.effectiveFrom,
    parsed.data.effectiveTo ?? null,
    parsed.data.legalReference,
    parsed.data.validationStatus,
    parsed.data.notes,
    companyId,
    now
  );

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'TAX_RULE_CREATED',
    'tax_rule',
    id,
    `Nouvelle version de règle fiscale ${parsed.data.ruleKey} (${(parsed.data.rateBps / 100).toFixed(2)}%) à compter du ${parsed.data.effectiveFrom}`,
    {
      companyId,
      sessionId: req.auth?.sessionId,
      newValue: parsed.data,
    }
  );

  const created = db.prepare('SELECT * FROM tax_rules WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json(mapRuleRow(created));
});

const patchRuleSchema = z.object({
  validationStatus: z.enum(['REQUIRES_PROFESSIONAL_VALIDATION', 'VALIDATED', 'DEPRECATED']).optional(),
  effectiveTo: z.string().regex(DATE_REGEX).nullable().optional(),
  legalReference: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(500).optional(),
  isActive: z.boolean().optional(),
});

taxRouter.patch('/tax/rules/:id', requirePermission('admin', 'manage'), (req, res) => {
  const parsed = patchRuleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Mise à jour de règle invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db
    .prepare('SELECT * FROM tax_rules WHERE id = ? AND company_id = ?')
    .get(String(req.params.id), companyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Règle fiscale introuvable.' });
    return;
  }
  const prev = mapRuleRow(existing);
  const nextValidation = parsed.data.validationStatus ?? prev.validationStatus;
  const nextEffectiveTo = parsed.data.effectiveTo !== undefined ? parsed.data.effectiveTo : prev.effectiveTo;
  const nextRef = parsed.data.legalReference ?? prev.legalReference;
  const nextNotes = parsed.data.notes ?? prev.notes;
  const nextActive = parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : prev.isActive ? 1 : 0;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE tax_rules
     SET validation_status = ?, effective_to = ?, legal_reference = ?, notes = ?, is_active = ?, updated_at = ?
     WHERE id = ?`
  ).run(nextValidation, nextEffectiveTo, nextRef, nextNotes, nextActive, now, prev.id);

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'TAX_RULE_UPDATED',
    'tax_rule',
    prev.id,
    `Règle fiscale ${prev.ruleKey} mise à jour (statut : ${nextValidation})`,
    {
      companyId,
      sessionId: req.auth?.sessionId,
      prevValue: { validationStatus: prev.validationStatus, effectiveTo: prev.effectiveTo, isActive: prev.isActive },
      newValue: { validationStatus: nextValidation, effectiveTo: nextEffectiveTo, isActive: nextActive === 1 },
    }
  );

  const updated = db.prepare('SELECT * FROM tax_rules WHERE id = ?').get(prev.id) as Record<string, unknown>;
  res.json(mapRuleRow(updated));
});

// --- Monthly G50 Preparation Preview ---
taxRouter.get('/tax/g50-preview', requirePermission('finance', 'view'), (req, res) => {
  const month =
    typeof req.query.month === 'string' && PERIOD_REGEX.test(req.query.month)
      ? req.query.month
      : new Date().toISOString().slice(0, 7);
  res.json(computeG50FromDb(getDb(), getActiveCompanyId(req), month));
});

// --- Tax Declarations Workflow ---
taxRouter.get('/tax/declarations', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const rows = db
    .prepare('SELECT * FROM tax_declarations WHERE company_id = ? ORDER BY period_key DESC, updated_at DESC')
    .all(companyId) as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      periodKey: String(r.period_key),
      declarationType: String(r.declaration_type) as DeclarationType,
      status: String(r.status) as DeclarationStatus,
      taxableBaseMinor: Number(r.taxable_base_minor),
      collectedMinor: Number(r.collected_minor),
      deductibleMinor: Number(r.deductible_minor),
      priorCreditMinor: Number(r.prior_credit_minor),
      netDueMinor: Number(r.net_due_minor),
      creditCarryForwardMinor: Number(r.credit_carry_forward_minor),
      dueDate: r.due_date ? String(r.due_date) : null,
      reference: String(r.reference || ''),
      notes: String(r.notes || ''),
      preparedBy: String(r.prepared_by),
      updatedAt: String(r.updated_at),
    }))
  );
});

const createDeclarationSchema = z.object({
  periodKey: z.string().regex(PERIOD_REGEX, 'Période invalide (AAAA-MM).'),
  declarationType: z.enum(['G50', 'IBS', 'IRG', 'IFU', 'CNAS', 'OTHER']).default('G50'),
  reference: z.string().trim().max(80).optional().default(''),
  notes: z.string().trim().max(500).optional().default(''),
  // Optional overrides only for non-G50 manual preparations
  taxableBaseMinor: z.number().int().min(0).optional(),
  netDueMinor: z.number().int().min(0).optional(),
});

taxRouter.post('/tax/declarations', requirePermission('finance', 'create'), (req, res) => {
  const parsed = createDeclarationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Déclaration fiscale invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const duplicate = db
    .prepare('SELECT id FROM tax_declarations WHERE company_id = ? AND declaration_type = ? AND period_key = ?')
    .get(companyId, parsed.data.declarationType, parsed.data.periodKey);
  if (duplicate) {
    res.status(409).json({
      error: `Une déclaration ${parsed.data.declarationType} existe déjà pour la période ${parsed.data.periodKey}.`,
    });
    return;
  }

  const id = `txd-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();

  let taxableBaseMinor = parsed.data.taxableBaseMinor ?? 0;
  let collectedMinor = 0;
  let deductibleMinor = 0;
  let priorCreditMinor = 0;
  let netDueMinor = parsed.data.netDueMinor ?? 0;
  let creditCarryForwardMinor = 0;
  let dueDate = computeNextMonthDay20(parsed.data.periodKey);
  let notes = parsed.data.notes;

  if (parsed.data.declarationType === 'G50') {
    const calc = computeG50FromDb(db, companyId, parsed.data.periodKey);
    taxableBaseMinor = calc.revenueHtMinor;
    collectedMinor = calc.tvaCollectedMinor;
    deductibleMinor = calc.tvaDeductibleMinor;
    priorCreditMinor = calc.priorCreditMinor;
    netDueMinor = calc.netTvaDueMinor;
    creditCarryForwardMinor = calc.creditCarryForwardMinor;
    dueDate = calc.indicativeDueDate;
    if (!notes) notes = calc.notice;
  }

  db.prepare(
    `INSERT INTO tax_declarations (
       id, period_key, declaration_type, status, taxable_base_minor, collected_minor,
       deductible_minor, prior_credit_minor, net_due_minor, credit_carry_forward_minor,
       due_date, reference, notes, company_id, prepared_by, updated_at
     ) VALUES (?, ?, ?, 'PREPARED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    parsed.data.periodKey,
    parsed.data.declarationType,
    taxableBaseMinor,
    collectedMinor,
    deductibleMinor,
    priorCreditMinor,
    netDueMinor,
    creditCarryForwardMinor,
    dueDate,
    parsed.data.reference,
    notes,
    companyId,
    req.auth!.user.fullName,
    now
  );

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'TAX_DECLARATION_PREPARED',
    'tax_declaration',
    id,
    `Déclaration ${parsed.data.declarationType} (${parsed.data.periodKey}) enregistrée comme préparée`,
    {
      companyId,
      sessionId: req.auth?.sessionId,
      newValue: { declarationType: parsed.data.declarationType, periodKey: parsed.data.periodKey, status: 'PREPARED', netDueMinor, creditCarryForwardMinor },
    }
  );

  res.status(201).json({
    id,
    periodKey: parsed.data.periodKey,
    declarationType: parsed.data.declarationType,
    status: 'PREPARED',
    taxableBaseMinor,
    collectedMinor,
    deductibleMinor,
    priorCreditMinor,
    netDueMinor,
    creditCarryForwardMinor,
    dueDate,
    reference: parsed.data.reference,
    notes,
    preparedBy: req.auth!.user.fullName,
    updatedAt: now,
  });
});

const patchDeclStatusSchema = z.object({
  status: z.enum(['ESTIMATED', 'PREPARED', 'REVIEWED', 'SUBMITTED', 'PAID']),
  reference: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(500).optional(),
});

taxRouter.patch('/tax/declarations/:id/status', requirePermission('finance', 'approve'), (req, res) => {
  const parsed = patchDeclStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Statut de déclaration invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const row = db
    .prepare('SELECT * FROM tax_declarations WHERE id = ? AND company_id = ?')
    .get(String(req.params.id), companyId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Déclaration fiscale introuvable.' });
    return;
  }
  const currentStatus = String(row.status) as DeclarationStatus;
  if (!canTransitionDeclarationStatus(currentStatus, parsed.data.status)) {
    res.status(409).json({
      error: `Transition invalide de ${currentStatus} vers ${parsed.data.status}.`,
    });
    return;
  }

  const nextRef = parsed.data.reference ?? String(row.reference || '');
  const nextNotes = parsed.data.notes ?? String(row.notes || '');
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE tax_declarations SET status = ?, reference = ?, notes = ?, updated_at = ? WHERE id = ? AND company_id = ?`
  ).run(parsed.data.status, nextRef, nextNotes, now, String(row.id), companyId);

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'TAX_DECLARATION_STATUS_UPDATED',
    'tax_declaration',
    String(row.id),
    `Déclaration ${String(row.declaration_type)} (${String(row.period_key)}) : ${currentStatus} → ${parsed.data.status}`,
    {
      companyId,
      sessionId: req.auth?.sessionId,
      prevValue: { status: currentStatus, reference: String(row.reference || '') },
      newValue: { status: parsed.data.status, reference: nextRef },
    }
  );

  res.json({
    id: String(row.id),
    status: parsed.data.status,
    reference: nextRef,
    notes: nextNotes,
    updatedAt: now,
  });
});
