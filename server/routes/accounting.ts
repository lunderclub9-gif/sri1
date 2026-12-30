import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, logAudit } from '../db';
import { getActiveCompanyId, requireAuth, requirePermission } from '../auth';
import {
  buildReversalLines,
  computeFinancialStatements,
  computeTrialBalance,
  formatEntryNumber,
  inferAccountClass,
  inferAccountType,
  validateJournalEntry,
  type AccountType,
  type JournalCode,
  type JournalEntryStatus,
  type PostedJournalLine,
  type ScfAccount,
} from '../../src/domain/accounting';

export const accountingRouter = Router();
accountingRouter.use(requireAuth);

const JOURNAL_CODES = ['VE', 'AC', 'BQ', 'CA', 'OD'] as const;
const PERIOD_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function loadAccounts(db: ReturnType<typeof getDb>, companyId: string): ScfAccount[] {
  const rows = db
    .prepare(
      "SELECT * FROM accounting_accounts WHERE company_id = ? OR (company_id = 'default' AND is_system = 1) ORDER BY code ASC"
    )
    .all(companyId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    code: String(r.code),
    name: String(r.name),
    accountClass: Number(r.account_class),
    type: String(r.type) as AccountType,
    isSystem: Number(r.is_system) === 1,
    isActive: Number(r.is_active) === 1,
  }));
}

function loadPostedLines(db: ReturnType<typeof getDb>, companyId: string, period?: string): PostedJournalLine[] {
  const params: string[] = [companyId];
  let where = "WHERE je.status != 'DRAFT' AND je.company_id = ?";
  if (period && PERIOD_REGEX.test(period)) {
    where += ' AND je.period_code = ?';
    params.push(period);
  }
  const rows = db
    .prepare(
      `SELECT
         je.id AS entry_id,
         je.entry_number,
         je.entry_date,
         je.journal_code,
         je.description AS entry_description,
         je.status AS entry_status,
         jl.account_code,
         aa.name AS account_name,
         jl.label AS line_label,
         jl.debit_minor,
         jl.credit_minor,
         jl.project_id,
         jl.cost_center
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
       LEFT JOIN accounting_accounts aa ON aa.code = jl.account_code
       ${where}
       ORDER BY je.entry_date ASC, je.entry_number ASC, jl.id ASC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    entryId: String(r.entry_id),
    entryNumber: String(r.entry_number),
    entryDate: String(r.entry_date),
    journalCode: String(r.journal_code) as JournalCode,
    entryDescription: String(r.entry_description),
    entryStatus: String(r.entry_status) as JournalEntryStatus,
    accountCode: String(r.account_code),
    accountName: r.account_name ? String(r.account_name) : undefined,
    lineLabel: String(r.line_label),
    debitMinor: Number(r.debit_minor),
    creditMinor: Number(r.credit_minor),
    projectId: r.project_id ? String(r.project_id) : null,
    costCenter: r.cost_center ? String(r.cost_center) : null,
  }));
}

function isPeriodClosed(db: ReturnType<typeof getDb>, companyId: string, periodCode: string): boolean {
  const row = db
    .prepare('SELECT status FROM accounting_periods WHERE code = ? AND company_id = ?')
    .get(periodCode, companyId) as { status: string } | undefined;
  return row?.status === 'CLOSED';
}

function nextEntryNumber(db: ReturnType<typeof getDb>, companyId: string, journalCode: JournalCode, year: number): string {
  const prefix = `${journalCode}-${year}-`;
  const row = db
    .prepare('SELECT entry_number FROM journal_entries WHERE company_id = ? AND entry_number LIKE ? ORDER BY entry_number DESC LIMIT 1')
    .get(companyId, `${prefix}%`) as { entry_number: string } | undefined;
  if (!row) return formatEntryNumber(journalCode, year, 1);
  const lastSeq = Number(String(row.entry_number).slice(prefix.length)) || 0;
  return formatEntryNumber(journalCode, year, lastSeq + 1);
}

// --- Chart of Accounts (Plan comptable SCF) ---
accountingRouter.get('/accounting/accounts', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  res.json(loadAccounts(db, getActiveCompanyId(req)));
});

const createAccountSchema = z.object({
  code: z.string().trim().regex(/^[1-7]\d{2,6}$/, 'Code compte SCF invalide (3 à 7 chiffres, classe 1 à 7).'),
  name: z.string().trim().min(2).max(160),
  accountClass: z.number().int().min(1).max(7).optional(),
  type: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE']).optional(),
});

accountingRouter.post('/accounting/accounts', requirePermission('finance', 'create'), (req, res) => {
  const parsed = createAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données de compte invalides.' });
    return;
  }
  const db = getDb();
  const exists = db.prepare('SELECT code FROM accounting_accounts WHERE code = ?').get(parsed.data.code);
  if (exists) {
    res.status(409).json({ error: `Le compte ${parsed.data.code} existe déjà dans le plan comptable.` });
    return;
  }
  const accountClass = parsed.data.accountClass ?? inferAccountClass(parsed.data.code);
  const type = parsed.data.type ?? inferAccountType(accountClass);
  const now = new Date().toISOString();

  const companyId = getActiveCompanyId(req);
  db.prepare(
    `INSERT INTO accounting_accounts (code, name, account_class, type, company_id, is_system, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, 0, 1, ?)`
  ).run(parsed.data.code, parsed.data.name, accountClass, type, companyId, now);

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'SCF_ACCOUNT_CREATED',
    'accounting_account',
    parsed.data.code,
    `Création du compte SCF ${parsed.data.code} — ${parsed.data.name}`,
    {
      companyId,
      sessionId: req.auth?.sessionId,
      newValue: { code: parsed.data.code, name: parsed.data.name, accountClass, type },
    }
  );

  res.status(201).json({
    code: parsed.data.code,
    name: parsed.data.name,
    accountClass,
    type,
    isSystem: false,
    isActive: true,
  });
});

// --- Accounting Periods ---
accountingRouter.get('/accounting/periods', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const rows = db
    .prepare('SELECT * FROM accounting_periods WHERE company_id = ? ORDER BY code DESC')
    .all(companyId) as Array<Record<string, unknown>>;
  const byCode = new Map<
    string,
    { code: string; startDate: string; endDate: string; status: 'OPEN' | 'CLOSED'; closedAt: string | null; closedBy: string | null }
  >();
  for (const r of rows) {
    const code = String(r.code);
    byCode.set(code, {
      code,
      startDate: String(r.start_date),
      endDate: String(r.end_date),
      status: String(r.status) as 'OPEN' | 'CLOSED',
      closedAt: r.closed_at ? String(r.closed_at) : null,
      closedBy: r.closed_by ? String(r.closed_by) : null,
    });
  }

  // Include distinct entry periods and the current month as OPEN if not yet recorded
  const entryPeriods = db
    .prepare('SELECT DISTINCT period_code FROM journal_entries WHERE company_id = ?')
    .all(companyId) as Array<{ period_code: string }>;
  const currentMonth = new Date().toISOString().slice(0, 7);
  for (const code of [...entryPeriods.map((e) => String(e.period_code)), currentMonth]) {
    if (!byCode.has(code) && PERIOD_REGEX.test(code)) {
      const [y, m] = code.split('-').map(Number);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      byCode.set(code, {
        code,
        startDate: `${code}-01`,
        endDate: `${code}-${String(lastDay).padStart(2, '0')}`,
        status: 'OPEN',
        closedAt: null,
        closedBy: null,
      });
    }
  }

  res.json(Array.from(byCode.values()).sort((a, b) => b.code.localeCompare(a.code)));
});

accountingRouter.post('/accounting/periods/:code/close', requirePermission('finance', 'approve'), (req, res) => {
  const code = String(req.params.code || '').trim();
  if (!PERIOD_REGEX.test(code)) {
    res.status(400).json({ error: 'Code période invalide (format attendu : AAAA-MM).' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  if (isPeriodClosed(db, companyId, code)) {
    res.status(409).json({ error: `La période ${code} est déjà clôturée.` });
    return;
  }
  const [y, m] = code.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const startDate = `${code}-01`;
  const endDate = `${code}-${String(lastDay).padStart(2, '0')}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO accounting_periods (code, start_date, end_date, status, company_id, closed_at, closed_by)
     VALUES (?, ?, ?, 'CLOSED', ?, ?, ?)
     ON CONFLICT(company_id, code) DO UPDATE SET status = 'CLOSED', closed_at = excluded.closed_at, closed_by = excluded.closed_by`
  ).run(code, startDate, endDate, companyId, now, req.auth!.user.fullName);

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'ACCOUNTING_PERIOD_CLOSED',
    'accounting_period',
    code,
    `Clôture comptable de la période ${code}`,
    {
      companyId,
      sessionId: req.auth?.sessionId,
      prevValue: { code, status: 'OPEN' },
      newValue: { code, status: 'CLOSED', closedAt: now },
    }
  );

  res.json({ code, startDate, endDate, status: 'CLOSED', closedAt: now, closedBy: req.auth!.user.fullName });
});

// --- Journal Entries ---
accountingRouter.get('/accounting/entries', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const period = typeof req.query.period === 'string' && PERIOD_REGEX.test(req.query.period) ? req.query.period : '';
  const journal =
    typeof req.query.journal === 'string' && (JOURNAL_CODES as readonly string[]).includes(req.query.journal)
      ? req.query.journal
      : '';

  const companyId = getActiveCompanyId(req);
  const clauses: string[] = ['company_id = ?'];
  const params: string[] = [companyId];
  if (period) {
    clauses.push('period_code = ?');
    params.push(period);
  }
  if (journal) {
    clauses.push('journal_code = ?');
    params.push(journal);
  }
  const where = `WHERE ${clauses.join(' AND ')}`;
  const entries = db
    .prepare(`SELECT * FROM journal_entries ${where} ORDER BY entry_date DESC, entry_number DESC LIMIT 250`)
    .all(...params) as Array<Record<string, unknown>>;

  const lineStmt = db.prepare(
    `SELECT jl.*, aa.name AS account_name
     FROM journal_lines jl
     LEFT JOIN accounting_accounts aa ON aa.code = jl.account_code
     WHERE jl.entry_id = ?
     ORDER BY jl.id ASC`
  );

  res.json(
    entries.map((e) => ({
      id: String(e.id),
      entryNumber: String(e.entry_number),
      entryDate: String(e.entry_date),
      periodCode: String(e.period_code),
      journalCode: String(e.journal_code),
      reference: String(e.reference || ''),
      description: String(e.description),
      status: String(e.status),
      sourceType: e.source_type ? String(e.source_type) : null,
      sourceId: e.source_id ? String(e.source_id) : null,
      reversedByEntryId: e.reversed_by_entry_id ? String(e.reversed_by_entry_id) : null,
      reversesEntryId: e.reverses_entry_id ? String(e.reverses_entry_id) : null,
      totalDebitMinor: Number(e.total_debit_minor),
      totalCreditMinor: Number(e.total_credit_minor),
      createdBy: String(e.created_by),
      createdAt: String(e.created_at),
      lines: (lineStmt.all(String(e.id)) as Array<Record<string, unknown>>).map((l) => ({
        id: String(l.id),
        accountCode: String(l.account_code),
        accountName: l.account_name ? String(l.account_name) : String(l.account_code),
        label: String(l.label),
        debitMinor: Number(l.debit_minor),
        creditMinor: Number(l.credit_minor),
        costCenter: l.cost_center ? String(l.cost_center) : null,
        projectId: l.project_id ? String(l.project_id) : null,
        partnerId: l.partner_id ? String(l.partner_id) : null,
      })),
    }))
  );
});

const createEntrySchema = z.object({
  entryDate: z.string().regex(DATE_REGEX, 'Date invalide (AAAA-MM-JJ).'),
  journalCode: z.enum(JOURNAL_CODES),
  reference: z.string().trim().max(80).optional().default(''),
  description: z.string().trim().min(3, 'Libellé trop court (minimum 3 caractères).').max(240),
  lines: z
    .array(
      z.object({
        accountCode: z.string().trim().min(3).max(10),
        label: z.string().trim().max(200).optional().default(''),
        debitMinor: z.number().int().min(0),
        creditMinor: z.number().int().min(0),
        costCenter: z.string().trim().max(80).nullable().optional(),
        projectId: z.string().trim().max(80).nullable().optional(),
        partnerId: z.string().trim().max(80).nullable().optional(),
      })
    )
    .min(2, 'Au moins 2 lignes sont requises en partie double.'),
});

accountingRouter.post('/accounting/entries', requirePermission('finance', 'create'), (req, res) => {
  const parsed = createEntrySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Écriture comptable invalide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const periodCode = parsed.data.entryDate.slice(0, 7);
  if (isPeriodClosed(db, companyId, periodCode)) {
    res.status(409).json({
      error: `La période comptable ${periodCode} est clôturée. Saisissez l’écriture sur une période ouverte.`,
    });
    return;
  }

  const activeCodes = new Set(
    (
      db
        .prepare(
          "SELECT code FROM accounting_accounts WHERE is_active = 1 AND (company_id = ? OR (company_id = 'default' AND is_system = 1))"
        )
        .all(companyId) as Array<{ code: string }>
    ).map((r) => String(r.code))
  );
  const check = validateJournalEntry(parsed.data.lines, activeCodes);
  if (!check.valid) {
    res.status(400).json({ error: check.errors[0], errors: check.errors });
    return;
  }

  const year = Number(parsed.data.entryDate.slice(0, 4));
  const id = `je-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  let entryNumber = '';

  db.exec('BEGIN IMMEDIATE');
  try {
    entryNumber = nextEntryNumber(db, companyId, parsed.data.journalCode, year);
    db.prepare(
      `INSERT INTO journal_entries (
         id, entry_number, entry_date, period_code, journal_code, reference, description, status,
         total_debit_minor, total_credit_minor, company_id, created_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'POSTED', ?, ?, ?, ?, ?)`
    ).run(
      id,
      entryNumber,
      parsed.data.entryDate,
      periodCode,
      parsed.data.journalCode,
      parsed.data.reference,
      parsed.data.description,
      check.totalDebitMinor,
      check.totalCreditMinor,
      companyId,
      req.auth!.user.fullName,
      now
    );

    const insLine = db.prepare(
      `INSERT INTO journal_lines (id, entry_id, account_code, label, debit_minor, credit_minor, cost_center, project_id, partner_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const line of check.lines) {
      insLine.run(
        `jl-${crypto.randomUUID().slice(0, 12)}`,
        id,
        line.accountCode,
        line.label,
        line.debitMinor,
        line.creditMinor,
        line.costCenter ?? null,
        line.projectId ?? null,
        line.partnerId ?? null
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'JOURNAL_ENTRY_POSTED',
    'journal_entry',
    id,
    `Écriture ${entryNumber} (${parsed.data.journalCode}) : ${parsed.data.description} — ${(check.totalDebitMinor / 100).toFixed(2)} DA`,
    {
      companyId,
      sessionId: req.auth?.sessionId,
      newValue: {
        entryNumber,
        entryDate: parsed.data.entryDate,
        journalCode: parsed.data.journalCode,
        totalDebitMinor: check.totalDebitMinor,
        totalCreditMinor: check.totalCreditMinor,
        lineCount: check.lines.length,
      },
    }
  );

  res.status(201).json({
    id,
    entryNumber,
    entryDate: parsed.data.entryDate,
    periodCode,
    journalCode: parsed.data.journalCode,
    status: 'POSTED',
    totalDebitMinor: check.totalDebitMinor,
    totalCreditMinor: check.totalCreditMinor,
  });
});

// --- Immutable Reversal (Extourne) ---
const reverseSchema = z.object({
  reason: z.string().trim().min(3, 'Motif d’extourne requis (minimum 3 caractères).').max(240),
  reversalDate: z.string().regex(DATE_REGEX).optional(),
});

accountingRouter.post('/accounting/entries/:id/reverse', requirePermission('finance', 'approve'), (req, res) => {
  const parsed = reverseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Motif d’extourne invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const original = db
    .prepare('SELECT * FROM journal_entries WHERE id = ? AND company_id = ?')
    .get(String(req.params.id), companyId) as Record<string, unknown> | undefined;
  if (!original) {
    res.status(404).json({ error: 'Écriture comptable introuvable.' });
    return;
  }
  if (String(original.status) !== 'POSTED') {
    res.status(409).json({ error: 'Seule une écriture validée (POSTED) non extournée peut être extournée.' });
    return;
  }

  const reversalDate = parsed.data.reversalDate || new Date().toISOString().slice(0, 10);
  const periodCode = reversalDate.slice(0, 7);
  if (isPeriodClosed(db, companyId, periodCode)) {
    res.status(409).json({ error: `La période ${periodCode} est clôturée : impossible d’y enregistrer l’extourne.` });
    return;
  }

  const origLines = (
    db.prepare('SELECT * FROM journal_lines WHERE entry_id = ?').all(String(original.id)) as Array<Record<string, unknown>>
  ).map((l) => ({
    accountCode: String(l.account_code),
    label: String(l.label),
    debitMinor: Number(l.debit_minor),
    creditMinor: Number(l.credit_minor),
    costCenter: l.cost_center ? String(l.cost_center) : null,
    projectId: l.project_id ? String(l.project_id) : null,
    partnerId: l.partner_id ? String(l.partner_id) : null,
  }));

  const reversalLines = buildReversalLines(origLines, `Extourne ${String(original.entry_number)}`);
  const check = validateJournalEntry(reversalLines);
  if (!check.valid) {
    res.status(500).json({ error: 'Échec de génération des contre-lignes d’extourne.' });
    return;
  }

  const revId = `je-${crypto.randomUUID().slice(0, 12)}`;
  const journalCode = String(original.journal_code) as JournalCode;
  const year = Number(reversalDate.slice(0, 4));
  const now = new Date().toISOString();
  let revNumber = '';

  db.exec('BEGIN IMMEDIATE');
  try {
    revNumber = nextEntryNumber(db, companyId, journalCode, year);
    db.prepare(
      `INSERT INTO journal_entries (
         id, entry_number, entry_date, period_code, journal_code, reference, description, status,
         source_type, source_id, reverses_entry_id, total_debit_minor, total_credit_minor,
         company_id, created_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'POSTED', 'REVERSAL', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      revId,
      revNumber,
      reversalDate,
      periodCode,
      journalCode,
      String(original.entry_number),
      `Extourne ${String(original.entry_number)} — ${parsed.data.reason}`.slice(0, 240),
      String(original.id),
      String(original.id),
      check.totalDebitMinor,
      check.totalCreditMinor,
      companyId,
      req.auth!.user.fullName,
      now
    );

    const insLine = db.prepare(
      `INSERT INTO journal_lines (id, entry_id, account_code, label, debit_minor, credit_minor, cost_center, project_id, partner_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const line of check.lines) {
      insLine.run(
        `jl-${crypto.randomUUID().slice(0, 12)}`,
        revId,
        line.accountCode,
        line.label,
        line.debitMinor,
        line.creditMinor,
        line.costCenter ?? null,
        line.projectId ?? null,
        line.partnerId ?? null
      );
    }

    db.prepare("UPDATE journal_entries SET status = 'REVERSED', reversed_by_entry_id = ? WHERE id = ? AND company_id = ?").run(
      revId,
      String(original.id),
      companyId
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'JOURNAL_ENTRY_REVERSED',
    'journal_entry',
    String(original.id),
    `Extourne de ${String(original.entry_number)} par ${revNumber} : ${parsed.data.reason}`,
    {
      companyId,
      sessionId: req.auth?.sessionId,
      prevValue: { status: 'POSTED', entryNumber: String(original.entry_number) },
      newValue: { status: 'REVERSED', reversedByEntryId: revId, reversalNumber: revNumber, reason: parsed.data.reason },
    }
  );

  res.status(201).json({
    originalEntryId: String(original.id),
    originalStatus: 'REVERSED',
    reversalEntryId: revId,
    reversalEntryNumber: revNumber,
    totalDebitMinor: check.totalDebitMinor,
    totalCreditMinor: check.totalCreditMinor,
  });
});

// --- Reports: Trial Balance, General Ledger, Financial Statements ---
accountingRouter.get('/accounting/trial-balance', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const period = typeof req.query.period === 'string' && PERIOD_REGEX.test(req.query.period) ? req.query.period : undefined;
  const accounts = loadAccounts(db, companyId);
  const lines = loadPostedLines(db, companyId, period);
  res.json(computeTrialBalance(accounts, lines));
});

accountingRouter.get('/accounting/ledger', requirePermission('finance', 'view'), (req, res) => {
  const accountCode = typeof req.query.accountCode === 'string' ? req.query.accountCode.trim() : '';
  if (!accountCode) {
    res.status(400).json({ error: 'Paramètre accountCode requis.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const period = typeof req.query.period === 'string' && PERIOD_REGEX.test(req.query.period) ? req.query.period : undefined;
  const lines = loadPostedLines(db, companyId, period).filter((l) => l.accountCode === accountCode);

  let runningBalanceMinor = 0;
  const rows = lines.map((l) => {
    runningBalanceMinor += l.debitMinor - l.creditMinor;
    return { ...l, runningBalanceMinor };
  });
  const account = db
    .prepare("SELECT code, name, type FROM accounting_accounts WHERE code = ? AND (company_id = ? OR (company_id = 'default' AND is_system = 1))")
    .get(accountCode, companyId);
  res.json({ account: account || null, rows, endingBalanceMinor: runningBalanceMinor });
});

accountingRouter.get('/accounting/financial-statements', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const period = typeof req.query.period === 'string' && PERIOD_REGEX.test(req.query.period) ? req.query.period : undefined;
  const accounts = loadAccounts(db, companyId);
  const lines = loadPostedLines(db, companyId, period);
  const trial = computeTrialBalance(accounts, lines);
  res.json(computeFinancialStatements(trial.rows));
});

// --- Immutability Guards: Posted journal entries can NEVER be edited or deleted directly ---
function rejectEntryMutation(_req: unknown, res: { status: (code: number) => { json: (body: unknown) => void } }) {
  res.status(409).json({
    error: 'Les écritures comptables validées sont immuables. Utilisez une écriture d’extourne pour corriger un mouvement.',
  });
}

accountingRouter.put('/accounting/entries/:id', requirePermission('finance', 'edit'), rejectEntryMutation);
accountingRouter.patch('/accounting/entries/:id', requirePermission('finance', 'edit'), rejectEntryMutation);
accountingRouter.delete('/accounting/entries/:id', requirePermission('finance', 'delete'), rejectEntryMutation);

// --- Cash Flow Statement (Treasury Class 5 movements, integer centimes) ---
accountingRouter.get('/accounting/cash-flow', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const period = typeof req.query.period === 'string' && PERIOD_REGEX.test(req.query.period) ? req.query.period : undefined;
  const lines = loadPostedLines(db, companyId, period);

  let openingBalanceMinor = 0;
  if (period) {
    const prior = db
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_minor - jl.credit_minor), 0) AS bal
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.entry_id
         WHERE je.company_id = ? AND je.status != 'DRAFT' AND je.period_code < ?
           AND substr(jl.account_code, 1, 1) = '5'`
      )
      .get(companyId, period) as { bal: number } | undefined;
    openingBalanceMinor = Math.trunc(Number(prior?.bal || 0));
  }

  let totalInflowsMinor = 0;
  let totalOutflowsMinor = 0;
  const byAccount = new Map<string, { accountCode: string; accountName: string; inflowsMinor: number; outflowsMinor: number }>();

  for (const l of lines) {
    if (!l.accountCode.startsWith('5')) continue;
    totalInflowsMinor += Math.trunc(l.debitMinor);
    totalOutflowsMinor += Math.trunc(l.creditMinor);
    const cur = byAccount.get(l.accountCode) || {
      accountCode: l.accountCode,
      accountName: l.accountName || `Compte ${l.accountCode}`,
      inflowsMinor: 0,
      outflowsMinor: 0,
    };
    cur.inflowsMinor += Math.trunc(l.debitMinor);
    cur.outflowsMinor += Math.trunc(l.creditMinor);
    byAccount.set(l.accountCode, cur);
  }

  const netChangeMinor = totalInflowsMinor - totalOutflowsMinor;
  res.json({
    period: period || 'ALL',
    openingBalanceMinor,
    totalInflowsMinor,
    totalOutflowsMinor,
    netChangeMinor,
    closingBalanceMinor: openingBalanceMinor + netChangeMinor,
    accounts: Array.from(byAccount.values()).map((a) => ({
      ...a,
      netMinor: a.inflowsMinor - a.outflowsMinor,
    })),
  });
});

// --- Accounts Receivable & Payable Aging Summary (strictly integer centimes, company-scoped) ---
accountingRouter.get('/accounting/ar-ap-summary', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const asOf = typeof req.query.asOf === 'string' && DATE_REGEX.test(req.query.asOf)
    ? req.query.asOf
    : new Date().toISOString().slice(0, 10);
  const asOfMs = Date.parse(`${asOf}T00:00:00Z`);

  type BucketKey = 'current' | 'days1to30' | 'days31to60' | 'days61to90' | 'over90';
  const emptyBuckets = (): Record<BucketKey, number> => ({
    current: 0,
    days1to30: 0,
    days31to60: 0,
    days61to90: 0,
    over90: 0,
  });
  const assignBucket = (buckets: Record<BucketKey, number>, dueDate: string, amountMinor: number) => {
    const dueMs = Date.parse(`${dueDate.slice(0, 10)}T00:00:00Z`);
    const daysPastDue = Number.isNaN(dueMs) ? 0 : Math.floor((asOfMs - dueMs) / 86_400_000);
    if (daysPastDue <= 0) buckets.current += amountMinor;
    else if (daysPastDue <= 30) buckets.days1to30 += amountMinor;
    else if (daysPastDue <= 60) buckets.days31to60 += amountMinor;
    else if (daysPastDue <= 90) buckets.days61to90 += amountMinor;
    else buckets.over90 += amountMinor;
  };

  const openInvoices = db
    .prepare(
      `SELECT due_date, total_ttc_minor, paid_minor FROM invoices
       WHERE company_id = ? AND type = 'INVOICE' AND status != 'CANCELLED' AND paid_minor < total_ttc_minor`
    )
    .all(companyId) as Array<{ due_date: string; total_ttc_minor: number; paid_minor: number }>;

  const arBuckets = emptyBuckets();
  let totalArMinor = 0;
  for (const inv of openInvoices) {
    const rem = Math.max(0, Math.trunc(Number(inv.total_ttc_minor)) - Math.trunc(Number(inv.paid_minor)));
    totalArMinor += rem;
    assignBucket(arBuckets, String(inv.due_date), rem);
  }

  const openExpenses = db
    .prepare(
      `SELECT expense_date, amount_ttc_minor, COALESCE(paid_minor, 0) AS paid_minor FROM expenses
       WHERE company_id = ? AND status = 'APPROVED' AND COALESCE(paid_minor, 0) < amount_ttc_minor`
    )
    .all(companyId) as Array<{ expense_date: string; amount_ttc_minor: number; paid_minor: number }>;

  const apBuckets = emptyBuckets();
  let totalApMinor = 0;
  for (const exp of openExpenses) {
    const rem = Math.max(0, Math.trunc(Number(exp.amount_ttc_minor)) - Math.trunc(Number(exp.paid_minor)));
    totalApMinor += rem;
    assignBucket(apBuckets, String(exp.expense_date), rem);
  }

  // Reconcile against GL control accounts 411 (Clients) and 401 (Fournisseurs)
  const gl411 = db
    .prepare(
      `SELECT COALESCE(SUM(jl.debit_minor - jl.credit_minor), 0) AS bal
       FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
       WHERE je.company_id = ? AND je.status != 'DRAFT' AND jl.account_code LIKE '411%'`
    )
    .get(companyId) as { bal: number };
  const gl401 = db
    .prepare(
      `SELECT COALESCE(SUM(jl.credit_minor - jl.debit_minor), 0) AS bal
       FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
       WHERE je.company_id = ? AND je.status != 'DRAFT' AND jl.account_code LIKE '401%'`
    )
    .get(companyId) as { bal: number };

  res.json({
    asOf,
    receivables: {
      subledgerTotalMinor: totalArMinor,
      gl411BalanceMinor: Math.trunc(Number(gl411?.bal || 0)),
      openCount: openInvoices.length,
      aging: arBuckets,
    },
    payables: {
      subledgerTotalMinor: totalApMinor,
      gl401BalanceMinor: Math.trunc(Number(gl401?.bal || 0)),
      openCount: openExpenses.length,
      aging: apBuckets,
    },
  });
});
