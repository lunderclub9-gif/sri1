import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, logAudit } from '../db';
import { getActiveCompanyId, requireAuth, requirePermission } from '../auth';
import {
  PAYROLL_VALIDATION_STATUS,
  computePayrollItemTotals,
  resolvePayrollItemStatus,
  resolvePayrollRunStatus,
  summarizePayrollRun,
  type PayrollRunStatus,
} from '../../src/domain/payroll';

export const payrollRouter = Router();
payrollRouter.use(requireAuth);

function safeExcelText(value: unknown): string {
  const text = String(value ?? '');
  if (/^[\s]*[=+\-@\t\r]/.test(text)) {
    return `'${text}`;
  }
  return text;
}

function getScopedIdempKey(req: { headers: Record<string, unknown> }, endpoint: string): string | null {
  const raw = req.headers['idempotency-key'];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed ? `${endpoint}:${trimmed}`.slice(0, 200) : null;
}

function findReplay(db: ReturnType<typeof getDb>, key: string, userId: string): { statusCode: number; body: Record<string, unknown> } | null {
  const row = db
    .prepare('SELECT user_id, status_code, response_json FROM sync_operations WHERE idempotency_key = ?')
    .get(key) as { user_id: string; status_code: number; response_json: string } | undefined;
  if (!row || row.user_id !== userId) return null;
  try {
    return { statusCode: Number(row.status_code), body: JSON.parse(row.response_json) as Record<string, unknown> };
  } catch {
    return null;
  }
}

function saveReplay(
  db: ReturnType<typeof getDb>,
  key: string,
  userId: string,
  endpoint: string,
  statusCode: number,
  body: Record<string, unknown>
): void {
  db.prepare(
    `INSERT OR IGNORE INTO sync_operations (idempotency_key, user_id, endpoint, method, status_code, response_json, created_at)
     VALUES (?, ?, ?, 'POST', ?, ?, ?)`
  ).run(key, userId, endpoint, statusCode, JSON.stringify(body), new Date().toISOString());
}

// --- ATTENDANCE ---
payrollRouter.get('/hr/attendance', requirePermission('hr', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const period = typeof req.query.period === 'string' && /^\d{4}-\d{2}$/.test(req.query.period) ? req.query.period : null;

  const rows = period
    ? db
        .prepare(
          `SELECT a.*, e.full_name AS employee_name, e.employee_code
           FROM employee_attendance a
           JOIN employees e ON e.id = a.employee_id
           WHERE a.company_id = ? AND a.work_date LIKE ?
           ORDER BY a.work_date DESC, e.employee_code ASC`
        )
        .all(companyId, `${period}%`)
    : db
        .prepare(
          `SELECT a.*, e.full_name AS employee_name, e.employee_code
           FROM employee_attendance a
           JOIN employees e ON e.id = a.employee_id
           WHERE a.company_id = ?
           ORDER BY a.work_date DESC, e.employee_code ASC LIMIT 200`
        )
        .all(companyId);

  res.json({
    records: (rows as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      employeeId: String(r.employee_id),
      employeeCode: String(r.employee_code),
      employeeName: String(r.employee_name),
      workDate: String(r.work_date),
      status: String(r.status),
      hoursWorked: Number(r.hours_worked),
      overtimeHours: Number(r.overtime_hours),
      projectId: r.project_id ? String(r.project_id) : null,
      notes: String(r.notes || ''),
      recordedBy: String(r.recorded_by),
      createdAt: String(r.created_at),
    })),
  });
});

payrollRouter.post('/hr/attendance', requirePermission('hr', 'create'), (req, res) => {
  const schema = z.object({
    employeeId: z.string().min(1),
    workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date invalide (AAAA-MM-JJ).'),
    status: z.enum(['PRESENT', 'ABSENT', 'LATE', 'LEAVE']),
    hoursWorked: z.number().finite().min(0).max(24).default(8),
    overtimeHours: z.number().finite().min(0).max(16).default(0),
    projectId: z.string().nullable().optional(),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Pointage invalide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const emp = db
    .prepare('SELECT id, full_name FROM employees WHERE id = ? AND company_id = ?')
    .get(parsed.data.employeeId, companyId) as { id: string; full_name: string } | undefined;
  if (!emp) {
    res.status(404).json({ error: 'Collaborateur introuvable.' });
    return;
  }

  const id = `att-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO employee_attendance (id, company_id, employee_id, work_date, status, hours_worked, overtime_hours, project_id, notes, recorded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    companyId,
    parsed.data.employeeId,
    parsed.data.workDate,
    parsed.data.status,
    parsed.data.status === 'ABSENT' || parsed.data.status === 'LEAVE' ? 0 : parsed.data.hoursWorked,
    parsed.data.status === 'ABSENT' || parsed.data.status === 'LEAVE' ? 0 : parsed.data.overtimeHours,
    parsed.data.projectId || null,
    parsed.data.notes?.trim() || '',
    req.auth!.user.fullName,
    now
  );

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'ATTENDANCE_RECORDED',
    'hr',
    id,
    `Pointage ${parsed.data.status} de ${emp.full_name} le ${parsed.data.workDate} (${parsed.data.overtimeHours} h sup.).`,
    { companyId, sessionId: req.auth!.sessionId }
  );
  res.status(201).json({ id });
});

// --- PAYROLL RUNS ---
payrollRouter.get('/hr/payroll/runs', requirePermission('hr', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);

  const runRows = db
    .prepare('SELECT * FROM payroll_runs WHERE company_id = ? ORDER BY period_key DESC, created_at DESC')
    .all(companyId) as Array<Record<string, unknown>>;

  const itemStmt = db.prepare(
    `SELECT pi.*, e.full_name AS employee_name, e.employee_code, e.role_title, e.department
     FROM payroll_items pi
     JOIN employees e ON e.id = pi.employee_id
     WHERE pi.run_id = ? AND pi.company_id = ?
     ORDER BY e.employee_code ASC`
  );

  const paymentStmt = db.prepare(
    `SELECT pp.*, e.full_name AS employee_name, ba.name AS account_name
     FROM payroll_payments pp
     JOIN employees e ON e.id = pp.employee_id
     JOIN bank_accounts ba ON ba.id = pp.account_id
     WHERE pp.run_id = ? AND pp.company_id = ?
     ORDER BY pp.payment_date DESC, pp.created_at DESC`
  );

  const runs = runRows.map((r) => {
    const runId = String(r.id);
    const items = (itemStmt.all(runId, companyId) as Array<Record<string, unknown>>).map((i) => ({
      id: String(i.id),
      runId: String(i.run_id),
      employeeId: String(i.employee_id),
      employeeCode: String(i.employee_code),
      employeeName: String(i.employee_name),
      roleTitle: String(i.role_title),
      department: String(i.department),
      baseSalaryMinor: Number(i.base_salary_minor),
      overtimeHours: Number(i.overtime_hours),
      overtimeMinor: Number(i.overtime_minor),
      bonusMinor: Number(i.bonus_minor),
      advanceMinor: Number(i.advance_minor),
      deductionMinor: Number(i.deduction_minor),
      socialEstimateMinor: Number(i.social_estimate_minor),
      grossMinor: Number(i.gross_minor),
      totalDeductionsMinor: Number(i.total_deductions_minor),
      netPayableMinor: Number(i.net_payable_minor),
      paidMinor: Number(i.paid_minor),
      remainingMinor: Math.max(0, Number(i.net_payable_minor) - Number(i.paid_minor)),
      status: String(i.status),
      notes: String(i.notes || ''),
      updatedAt: String(i.updated_at),
    }));

    const payments = (paymentStmt.all(runId, companyId) as Array<Record<string, unknown>>).map((p) => ({
      id: String(p.id),
      itemId: String(p.item_id),
      employeeId: String(p.employee_id),
      employeeName: String(p.employee_name),
      accountId: String(p.account_id),
      accountName: String(p.account_name),
      amountMinor: Number(p.amount_minor),
      paymentDate: String(p.payment_date),
      method: String(p.method),
      reference: String(p.reference || ''),
      expenseId: p.expense_id ? String(p.expense_id) : null,
      createdBy: String(p.created_by),
      createdAt: String(p.created_at),
    }));

    return {
      id: runId,
      periodKey: String(r.period_key),
      status: String(r.status),
      totalGrossMinor: Number(r.total_gross_minor),
      totalDeductionsMinor: Number(r.total_deductions_minor),
      totalNetMinor: Number(r.total_net_minor),
      totalPaidMinor: Number(r.total_paid_minor),
      totalRemainingMinor: Math.max(0, Number(r.total_net_minor) - Number(r.total_paid_minor)),
      validationStatus: String(r.validation_status || PAYROLL_VALIDATION_STATUS),
      notes: String(r.notes || ''),
      createdBy: String(r.created_by),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      items,
      payments,
    };
  });

  res.json({ runs, validationStatus: PAYROLL_VALIDATION_STATUS });
});

payrollRouter.post('/hr/payroll/runs', requirePermission('hr', 'create'), (req, res) => {
  const schema = z.object({
    periodKey: z.string().regex(/^\d{4}-\d{2}$/, 'Période invalide (AAAA-MM).'),
    notes: z.string().max(400).optional(),
    items: z
      .array(
        z.object({
          employeeId: z.string().min(1),
          baseSalaryMinor: z.number().int().min(0).optional(),
          overtimeHours: z.number().finite().min(0).optional(),
          overtimeMinorOverride: z.number().int().min(0).optional(),
          bonusMinor: z.number().int().min(0).optional(),
          advanceMinor: z.number().int().min(0).optional(),
          deductionMinor: z.number().int().min(0).optional(),
          socialEstimateMinor: z.number().int().min(0).optional(),
          notes: z.string().max(240).optional(),
        })
      )
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Cycle de paie invalide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const activeEmployees = db
    .prepare("SELECT * FROM employees WHERE company_id = ? AND status != 'INACTIVE' ORDER BY employee_code ASC")
    .all(companyId) as Array<Record<string, unknown>>;

  if (activeEmployees.length === 0) {
    res.status(400).json({ error: 'Aucun collaborateur actif trouvé pour générer la paie.' });
    return;
  }

  const overtimeRows = db
    .prepare(
      `SELECT employee_id, COALESCE(SUM(overtime_hours), 0) AS ot_hours
       FROM employee_attendance
       WHERE company_id = ? AND work_date LIKE ?
       GROUP BY employee_id`
    )
    .all(companyId, `${parsed.data.periodKey}%`) as Array<{ employee_id: string; ot_hours: number }>;
  const overtimeMap = new Map(overtimeRows.map((o) => [String(o.employee_id), Number(o.ot_hours || 0)]));
  const overridesMap = new Map((parsed.data.items || []).map((it) => [it.employeeId, it]));

  const runId = `prun-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const computedItems: Array<{
    id: string;
    employeeId: string;
    notes: string;
    totals: ReturnType<typeof computePayrollItemTotals>;
    status: string;
  }> = [];

  for (const emp of activeEmployees) {
    const empId = String(emp.id);
    const ov = overridesMap.get(empId);
    const totals = computePayrollItemTotals({
      baseSalaryMinor: ov?.baseSalaryMinor ?? Number(emp.base_salary_minor ?? 0),
      hourlyRateMinor: Number(emp.hourly_rate_minor ?? 0),
      overtimeHours: ov?.overtimeHours ?? overtimeMap.get(empId) ?? 0,
      overtimeMinorOverride: ov?.overtimeMinorOverride,
      bonusMinor: ov?.bonusMinor ?? 0,
      advanceMinor: ov?.advanceMinor ?? 0,
      deductionMinor: ov?.deductionMinor ?? 0,
      socialEstimateMinor: ov?.socialEstimateMinor ?? 0,
    });
    const status = resolvePayrollItemStatus(totals.netPayableMinor, 0);
    computedItems.push({
      id: `pitm-${crypto.randomUUID().slice(0, 8)}`,
      employeeId: empId,
      notes: ov?.notes?.trim() || '',
      totals,
      status,
    });
  }

  const summary = summarizePayrollRun(
    computedItems.map((i) => ({
      grossMinor: i.totals.grossMinor,
      totalDeductionsMinor: i.totals.totalDeductionsMinor,
      netPayableMinor: i.totals.netPayableMinor,
      paidMinor: 0,
    }))
  );

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO payroll_runs (id, company_id, period_key, status, total_gross_minor, total_deductions_minor, total_net_minor, total_paid_minor, validation_status, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'DRAFT', ?, ?, ?, 0, ?, ?, ?, ?, ?)`
    ).run(
      runId,
      companyId,
      parsed.data.periodKey,
      summary.totalGrossMinor,
      summary.totalDeductionsMinor,
      summary.totalNetMinor,
      PAYROLL_VALIDATION_STATUS,
      parsed.data.notes?.trim() || 'Estimations sociales et fiscales configurables — validation professionnelle requise.',
      req.auth!.user.fullName,
      now,
      now
    );

    const insItem = db.prepare(
      `INSERT INTO payroll_items (id, run_id, company_id, employee_id, base_salary_minor, overtime_hours, overtime_minor, bonus_minor, advance_minor, deduction_minor, social_estimate_minor, gross_minor, total_deductions_minor, net_payable_minor, paid_minor, status, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    );
    for (const item of computedItems) {
      insItem.run(
        item.id,
        runId,
        companyId,
        item.employeeId,
        item.totals.baseSalaryMinor,
        item.totals.overtimeHours,
        item.totals.overtimeMinor,
        item.totals.bonusMinor,
        item.totals.advanceMinor,
        item.totals.deductionMinor,
        item.totals.socialEstimateMinor,
        item.totals.grossMinor,
        item.totals.totalDeductionsMinor,
        item.totals.netPayableMinor,
        item.status,
        item.notes,
        now
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur création paie:', err instanceof Error ? err.message : err);
    res.status(400).json({ error: 'Impossible de créer le cycle de paie.' });
    return;
  }

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'PAYROLL_RUN_CREATED',
    'hr',
    runId,
    `Création du cycle de paie ${parsed.data.periodKey} (${computedItems.length} collaborateur(s), net ${(summary.totalNetMinor / 100).toFixed(2)} DA).`,
    { companyId, sessionId: req.auth!.sessionId }
  );

  res.status(201).json({ id: runId, periodKey: parsed.data.periodKey, validationStatus: PAYROLL_VALIDATION_STATUS, ...summary });
});

payrollRouter.post('/hr/payroll/items/:id/pay', requirePermission('finance', 'create'), (req, res) => {
  const itemId = String(req.params.id);
  const schema = z.object({
    accountId: z.string().min(1),
    amountMinor: z.number().int().positive('Le montant versé doit être positif.'),
    paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date de paiement invalide.'),
    method: z.enum(['BANK_TRANSFER', 'CHECK', 'CASH', 'CARD']),
    reference: z.string().max(80).optional(),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Paiement de salaire invalide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const scopedKey = getScopedIdempKey(req, `/api/hr/payroll/items/${itemId}/pay`);
  if (scopedKey) {
    const replay = findReplay(db, scopedKey, req.auth!.user.id);
    if (replay) {
      res.setHeader('X-Idempotent-Replay', 'true');
      res.status(replay.statusCode).json({ ...replay.body, duplicate: true });
      return;
    }
  }

  const payId = `ppay-${crypto.randomUUID().slice(0, 8)}`;
  const expenseId = `exp-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  let responsePayload: Record<string, unknown> = {};

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (scopedKey) {
      const replay = findReplay(db, scopedKey, req.auth!.user.id);
      if (replay) {
        db.exec('ROLLBACK;');
        res.setHeader('X-Idempotent-Replay', 'true');
        res.status(replay.statusCode).json({ ...replay.body, duplicate: true });
        return;
      }
    }

    const item = db
      .prepare(
        `SELECT pi.*, e.full_name AS employee_name, pr.period_key, pr.status AS run_status
         FROM payroll_items pi
         JOIN employees e ON e.id = pi.employee_id
         JOIN payroll_runs pr ON pr.id = pi.run_id
         WHERE pi.id = ? AND pi.company_id = ?`
      )
      .get(itemId, companyId) as Record<string, unknown> | undefined;
    if (!item) {
      db.exec('ROLLBACK;');
      res.status(404).json({ error: 'Ligne de paie introuvable.' });
      return;
    }

    const remaining = Number(item.net_payable_minor) - Number(item.paid_minor);
    if (parsed.data.amountMinor > remaining) {
      db.exec('ROLLBACK;');
      res.status(400).json({ error: 'Le montant dépasse le solde net restant à verser.' });
      return;
    }

    const account = db
      .prepare('SELECT id, balance_minor FROM bank_accounts WHERE id = ? AND company_id = ?')
      .get(parsed.data.accountId, companyId) as { id: string; balance_minor: number } | undefined;
    if (!account) {
      db.exec('ROLLBACK;');
      res.status(404).json({ error: 'Compte bancaire ou caisse introuvable.' });
      return;
    }
    if (Number(account.balance_minor) < parsed.data.amountMinor) {
      db.exec('ROLLBACK;');
      res.status(409).json({ error: 'Solde insuffisant sur le compte sélectionné.' });
      return;
    }

    // Create linked SALAIRE PAID expense
    const year = new Date().getUTCFullYear();
    const compTag = companyId === 'default' ? '' : `${companyId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase()}-`;
    let seq = Number((db.prepare('SELECT COUNT(*) AS cnt FROM expenses WHERE company_id = ?').get(companyId) as { cnt: number }).cnt) + 1;
    let expenseRef = '';
    do {
      expenseRef = `DEP-${year}-${compTag}${String(seq).padStart(3, '0')}`;
      seq += 1;
    } while (db.prepare('SELECT 1 FROM expenses WHERE company_id = ? AND reference = ?').get(companyId, expenseRef));

    db.prepare(
      `INSERT INTO expenses (id, reference, category, description, project_id, supplier_id, amount_ht_minor, tva_rate_bps, amount_tva_minor, amount_ttc_minor, expense_date, status, paid_minor, company_id, created_by)
       VALUES (?, ?, 'SALAIRE', ?, NULL, NULL, ?, 0, 0, ?, ?, 'PAID', ?, ?, ?)`
    ).run(
      expenseId,
      expenseRef,
      `Salaire ${String(item.period_key)} — ${String(item.employee_name)}`.slice(0, 200),
      parsed.data.amountMinor,
      parsed.data.amountMinor,
      parsed.data.paymentDate,
      parsed.data.amountMinor,
      companyId,
      req.auth!.user.fullName
    );

    db.prepare(
      `INSERT INTO payroll_payments (id, item_id, run_id, company_id, employee_id, account_id, amount_minor, payment_date, method, reference, notes, expense_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      payId,
      itemId,
      String(item.run_id),
      companyId,
      String(item.employee_id),
      parsed.data.accountId,
      parsed.data.amountMinor,
      parsed.data.paymentDate,
      parsed.data.method,
      parsed.data.reference?.trim() || '',
      parsed.data.notes?.trim() || '',
      expenseId,
      req.auth!.user.fullName,
      now
    );

    db.prepare('UPDATE bank_accounts SET balance_minor = balance_minor - ? WHERE id = ? AND company_id = ?').run(
      parsed.data.amountMinor,
      parsed.data.accountId,
      companyId
    );

    const newItemPaid = Number(item.paid_minor) + parsed.data.amountMinor;
    const newItemStatus = resolvePayrollItemStatus(Number(item.net_payable_minor), newItemPaid);
    db.prepare('UPDATE payroll_items SET paid_minor = ?, status = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(
      newItemPaid,
      newItemStatus,
      now,
      itemId,
      companyId
    );

    const allRunItems = db
      .prepare('SELECT net_payable_minor, paid_minor FROM payroll_items WHERE run_id = ? AND company_id = ?')
      .all(String(item.run_id), companyId) as Array<{ net_payable_minor: number; paid_minor: number }>;
    const newTotalPaid = allRunItems.reduce((s, r) => s + Number(r.paid_minor || 0), 0);
    const newRunStatus = resolvePayrollRunStatus(
      allRunItems.map((r) => ({ netPayableMinor: Number(r.net_payable_minor), paidMinor: Number(r.paid_minor) })),
      String(item.run_status) as PayrollRunStatus
    );
    db.prepare('UPDATE payroll_runs SET total_paid_minor = ?, status = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(
      newTotalPaid,
      newRunStatus,
      now,
      String(item.run_id),
      companyId
    );

    responsePayload = {
      id: payId,
      expenseId,
      expenseRef,
      itemPaidMinor: newItemPaid,
      itemStatus: newItemStatus,
      runStatus: newRunStatus,
    };

    if (scopedKey) {
      saveReplay(db, scopedKey, req.auth!.user.id, `/api/hr/payroll/items/${itemId}/pay`, 201, responsePayload);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur paiement salaire:', err instanceof Error ? err.message : err);
    res.status(400).json({ error: 'Impossible d’enregistrer le paiement du salaire.' });
    return;
  }

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'PAYROLL_PAYMENT_RECORDED',
    'hr',
    payId,
    `Versement salaire de ${(parsed.data.amountMinor / 100).toFixed(2)} DA enregistré.`,
    { companyId, sessionId: req.auth!.sessionId }
  );
  res.status(201).json(responsePayload);
});

// --- 5-SHEET PROFESSIONAL PAYROLL XLSX WORKBOOK ---
payrollRouter.get('/hr/payroll/export/xlsx', requirePermission('reports', 'export'), async (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const runId = typeof req.query.runId === 'string' && req.query.runId.trim() ? req.query.runId.trim() : null;

  const company = db
    .prepare('SELECT name FROM companies WHERE id = ?')
    .get(companyId) as { name?: string } | undefined;
  const companyName = company?.name?.trim() || 'REVÊTEMENT';

  const employees = db
    .prepare('SELECT * FROM employees WHERE company_id = ? ORDER BY employee_code ASC')
    .all(companyId) as Array<Record<string, unknown>>;

  const runs = runId
    ? (db.prepare('SELECT * FROM payroll_runs WHERE company_id = ? AND id = ?').all(companyId, runId) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM payroll_runs WHERE company_id = ? ORDER BY period_key DESC').all(companyId) as Array<Record<string, unknown>>);

  const runIds = runs.map((r) => String(r.id));
  const items = runIds.length
    ? (db
        .prepare(
          `SELECT pi.*, pr.period_key, e.employee_code, e.full_name AS employee_name, e.role_title, e.department
           FROM payroll_items pi
           JOIN payroll_runs pr ON pr.id = pi.run_id
           JOIN employees e ON e.id = pi.employee_id
           WHERE pi.company_id = ? AND pi.run_id IN (${runIds.map(() => '?').join(',')})
           ORDER BY pr.period_key DESC, e.employee_code ASC`
        )
        .all(companyId, ...runIds) as Array<Record<string, unknown>>)
    : [];

  const payments = runIds.length
    ? (db
        .prepare(
          `SELECT pp.*, pr.period_key, e.employee_code, e.full_name AS employee_name, ba.name AS account_name
           FROM payroll_payments pp
           JOIN payroll_runs pr ON pr.id = pp.run_id
           JOIN employees e ON e.id = pp.employee_id
           JOIN bank_accounts ba ON ba.id = pp.account_id
           WHERE pp.company_id = ? AND pp.run_id IN (${runIds.map(() => '?').join(',')})
           ORDER BY pp.payment_date DESC, pp.created_at DESC`
        )
        .all(companyId, ...runIds) as Array<Record<string, unknown>>)
    : [];

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'REVÊTEMENT ERP';
  workbook.created = new Date();

  const headerFill: ExcelJS.FillPattern = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4A1324' } };
  const headerFont: Partial<ExcelJS.Font> = { color: { argb: 'FFFFFFFF' }, bold: true, size: 11 };
  const dzdFmt = '#,##0.00 "DA"';

  const styleSheet = (sheet: ExcelJS.Worksheet, headerRowIdx: number, colCount: number) => {
    sheet.views = [{ state: 'frozen', ySplit: headerRowIdx }];
    sheet.pageSetup = {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
      printTitlesRow: `${headerRowIdx}:${headerRowIdx}`,
    };
    const hdr = sheet.getRow(headerRowIdx);
    hdr.height = 24;
    for (let c = 1; c <= colCount; c += 1) {
      const cell = hdr.getCell(c);
      cell.fill = headerFill;
      cell.font = headerFont;
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    }
    sheet.autoFilter = {
      from: { row: headerRowIdx, column: 1 },
      to: { row: headerRowIdx, column: colCount },
    };
  };

  // Sheet 1: Résumé
  const wsSummary = workbook.addWorksheet('Résumé');
  wsSummary.columns = [
    { header: 'Indicateur', key: 'label', width: 38 },
    { header: 'Valeur', key: 'value', width: 28 },
    { header: 'Observation', key: 'note', width: 48 },
  ];
  wsSummary.addRow({ label: 'Entreprise', value: safeExcelText(companyName), note: 'REVÊTEMENT ERP v1.3.0' });
  wsSummary.addRow({ label: 'Date d’export', value: new Date().toISOString().slice(0, 10), note: 'Données réelles enregistrées' });
  wsSummary.addRow({ label: 'Cycles de paie inclus', value: runs.length, note: runs.map((r) => String(r.period_key)).join(', ') || 'Aucun' });
  wsSummary.addRow({ label: 'Effectif total entreprise', value: employees.length, note: 'Collaborateurs suivis' });
  const sumBrutRow = wsSummary.addRow({
    label: 'Masse salariale brute totale',
    value: items.length > 0 ? { formula: `SUM('Détail des salaires'!H2:H${items.length + 1})` } : 0,
    note: 'Formule dynamique liée à Détail des salaires',
  });
  sumBrutRow.getCell(2).numFmt = dzdFmt;
  const sumDedRow = wsSummary.addRow({
    label: 'Total retenues, avances & estim. sociales',
    value: items.length > 0 ? { formula: `SUM('Détail des salaires'!I2:I${items.length + 1})` } : 0,
    note: 'Validation professionnelle requise pour les taux légaux DZ',
  });
  sumDedRow.getCell(2).numFmt = dzdFmt;
  const sumNetRow = wsSummary.addRow({
    label: 'Total net à payer',
    value: items.length > 0 ? { formula: `SUM('Détail des salaires'!J2:J${items.length + 1})` } : 0,
    note: 'Net après retenues configurées',
  });
  sumNetRow.getCell(2).numFmt = dzdFmt;
  const sumPaidRow = wsSummary.addRow({
    label: 'Total effectivement versé',
    value: payments.length > 0 ? { formula: `SUM('Paiements'!F2:F${payments.length + 1})` } : 0,
    note: 'Cumul des règlements validés',
  });
  sumPaidRow.getCell(2).numFmt = dzdFmt;
  const sumRemRow = wsSummary.addRow({
    label: 'Reste net à verser',
    value: { formula: 'MAX(0,B8-B9)' },
    note: 'Écart Net à payer − Versé',
  });
  sumRemRow.getCell(2).numFmt = dzdFmt;
  wsSummary.addRow({
    label: 'Statut de validation réglementaire',
    value: PAYROLL_VALIDATION_STATUS,
    note: 'Aucun taux légal algérien CNAS/IRG n’est inventé automatiquement.',
  });
  styleSheet(wsSummary, 1, 3);

  // Sheet 2: Personnel
  const wsStaff = workbook.addWorksheet('Personnel');
  wsStaff.columns = [
    { header: 'Matricule', key: 'code', width: 14 },
    { header: 'Nom complet', key: 'name', width: 28 },
    { header: 'Poste', key: 'role', width: 24 },
    { header: 'Département', key: 'dept', width: 20 },
    { header: 'Contrat', key: 'contract', width: 12 },
    { header: 'Statut', key: 'status', width: 14 },
    { header: 'Salaire de base (DA)', key: 'base', width: 20 },
    { header: 'Taux horaire (DA)', key: 'hourly', width: 18 },
    { header: 'Présence (%)', key: 'att', width: 14 },
  ];
  for (const e of employees) {
    const row = wsStaff.addRow({
      code: safeExcelText(e.employee_code),
      name: safeExcelText(e.full_name),
      role: safeExcelText(e.role_title),
      dept: safeExcelText(e.department),
      contract: safeExcelText(e.contract_type),
      status: safeExcelText(e.status),
      base: Number(e.base_salary_minor ?? 0) / 100,
      hourly: Number(e.hourly_rate_minor ?? 0) / 100,
      att: Number(e.attendance_rate ?? 100),
    });
    row.getCell(7).numFmt = dzdFmt;
    row.getCell(8).numFmt = dzdFmt;
  }
  styleSheet(wsStaff, 1, 9);

  // Sheet 3: Détail des salaires
  const wsDetails = workbook.addWorksheet('Détail des salaires');
  wsDetails.columns = [
    { header: 'Période', key: 'period', width: 12 },
    { header: 'Matricule', key: 'code', width: 13 },
    { header: 'Collaborateur', key: 'name', width: 26 },
    { header: 'Base (DA)', key: 'base', width: 15 },
    { header: 'H. sup.', key: 'otHours', width: 10 },
    { header: 'Montant H. sup.', key: 'otAmt', width: 16 },
    { header: 'Prime (DA)', key: 'bonus', width: 15 },
    { header: 'Brut (DA)', key: 'gross', width: 16 },
    { header: 'Retenues totales', key: 'deductions', width: 18 },
    { header: 'Net à payer (DA)', key: 'net', width: 17 },
    { header: 'Versé (DA)', key: 'paid', width: 16 },
    { header: 'Reste (DA)', key: 'rem', width: 16 },
    { header: 'Statut', key: 'status', width: 14 },
  ];
  items.forEach((it, idx) => {
    const r = idx + 2;
    const row = wsDetails.addRow({
      period: safeExcelText(it.period_key),
      code: safeExcelText(it.employee_code),
      name: safeExcelText(it.employee_name),
      base: Number(it.base_salary_minor) / 100,
      otHours: Number(it.overtime_hours),
      otAmt: Number(it.overtime_minor) / 100,
      bonus: Number(it.bonus_minor) / 100,
      gross: { formula: `D${r}+F${r}+G${r}` },
      deductions: Number(it.total_deductions_minor) / 100,
      net: { formula: `MAX(0,H${r}-I${r})` },
      paid: Number(it.paid_minor) / 100,
      rem: { formula: `MAX(0,J${r}-K${r})` },
      status: safeExcelText(it.status),
    });
    for (const c of [4, 6, 7, 8, 9, 10, 11, 12]) {
      row.getCell(c).numFmt = dzdFmt;
    }
  });
  if (items.length > 0) {
    const last = items.length + 1;
    const totalRow = wsDetails.addRow({
      period: 'TOTAL',
      code: '',
      name: `${items.length} bulletin(s)`,
      base: { formula: `SUM(D2:D${last})` },
      otHours: { formula: `SUM(E2:E${last})` },
      otAmt: { formula: `SUM(F2:F${last})` },
      bonus: { formula: `SUM(G2:G${last})` },
      gross: { formula: `SUM(H2:H${last})` },
      deductions: { formula: `SUM(I2:I${last})` },
      net: { formula: `SUM(J2:J${last})` },
      paid: { formula: `SUM(K2:K${last})` },
      rem: { formula: `SUM(L2:L${last})` },
      status: '',
    });
    totalRow.font = { bold: true };
    totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3E8EE' } };
    for (const c of [4, 6, 7, 8, 9, 10, 11, 12]) {
      totalRow.getCell(c).numFmt = dzdFmt;
    }
  }
  styleSheet(wsDetails, 1, 13);

  // Sheet 4: Paiements
  const wsPayments = workbook.addWorksheet('Paiements');
  wsPayments.columns = [
    { header: 'Date', key: 'date', width: 14 },
    { header: 'Période', key: 'period', width: 12 },
    { header: 'Matricule', key: 'code', width: 13 },
    { header: 'Collaborateur', key: 'name', width: 26 },
    { header: 'Compte débité', key: 'account', width: 22 },
    { header: 'Montant (DA)', key: 'amount', width: 16 },
    { header: 'Mode', key: 'method', width: 16 },
    { header: 'Référence', key: 'ref', width: 20 },
    { header: 'Saisi par', key: 'by', width: 20 },
  ];
  for (const p of payments) {
    const row = wsPayments.addRow({
      date: safeExcelText(p.payment_date),
      period: safeExcelText(p.period_key),
      code: safeExcelText(p.employee_code),
      name: safeExcelText(p.employee_name),
      account: safeExcelText(p.account_name),
      amount: Number(p.amount_minor) / 100,
      method: safeExcelText(p.method),
      ref: safeExcelText(p.reference),
      by: safeExcelText(p.created_by),
    });
    row.getCell(6).numFmt = dzdFmt;
  }
  if (payments.length > 0) {
    const last = payments.length + 1;
    const totalPayRow = wsPayments.addRow({
      date: 'TOTAL',
      period: '',
      code: '',
      name: `${payments.length} versement(s)`,
      account: '',
      amount: { formula: `SUM(F2:F${last})` },
      method: '',
      ref: '',
      by: '',
    });
    totalPayRow.font = { bold: true };
    totalPayRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3E8EE' } };
    totalPayRow.getCell(6).numFmt = dzdFmt;
  }
  styleSheet(wsPayments, 1, 9);

  // Sheet 5: Historique
  const wsHistory = workbook.addWorksheet('Historique');
  wsHistory.columns = [
    { header: 'Période', key: 'period', width: 12 },
    { header: 'Statut', key: 'status', width: 14 },
    { header: 'Brut total (DA)', key: 'gross', width: 18 },
    { header: 'Retenues (DA)', key: 'deductions', width: 16 },
    { header: 'Net total (DA)', key: 'net', width: 18 },
    { header: 'Versé (DA)', key: 'paid', width: 16 },
    { header: 'Validation', key: 'val', width: 32 },
    { header: 'Créé par', key: 'by', width: 20 },
    { header: 'Date création', key: 'createdAt', width: 20 },
  ];
  for (const r of runs) {
    const row = wsHistory.addRow({
      period: safeExcelText(r.period_key),
      status: safeExcelText(r.status),
      gross: Number(r.total_gross_minor) / 100,
      deductions: Number(r.total_deductions_minor) / 100,
      net: Number(r.total_net_minor) / 100,
      paid: Number(r.total_paid_minor) / 100,
      val: safeExcelText(r.validation_status),
      by: safeExcelText(r.created_by),
      createdAt: safeExcelText(String(r.created_at).slice(0, 16).replace('T', ' ')),
    });
    for (const c of [3, 4, 5, 6]) {
      row.getCell(c).numFmt = dzdFmt;
    }
  }
  styleSheet(wsHistory, 1, 9);

  const fileSuffix = runId ? `-${runId}` : `-${new Date().toISOString().slice(0, 10)}`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="revetement-paie${fileSuffix}.xlsx"`);
  res.setHeader('Cache-Control', 'no-store');
  await workbook.xlsx.write(res);
  res.end();
});
