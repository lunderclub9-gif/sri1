import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { createNotification, getDb, logAudit } from '../db';
import { getActiveCompanyId, requireAuth, requirePermission } from '../auth';
import { canAccessDocumentLevel, canSeeCompanyFinancials, hasPermission } from '../../src/domain/rbac';
import { canTransitionProject, canTransitionTask, computeOverallProgress, normalizeActivityKey } from '../../src/domain/workflow';
import type { ProjectStatus, TaskStatus } from '../../src/types/domain';

export const coreRouter = Router();
coreRouter.use(requireAuth);

export function runIdempotent(req: Request, res: Response, handler: () => { status: number; body: unknown }): void {
  const key = req.headers['idempotency-key'];
  const idempKey = typeof key === 'string' && key.trim().length > 0 ? key.trim().slice(0, 128) : null;
  const db = getDb();

  if (idempKey) {
    const existing = db
      .prepare('SELECT status_code, response_json FROM sync_operations WHERE idempotency_key = ?')
      .get(idempKey) as { status_code: number; response_json: string } | undefined;
    if (existing) {
      res.setHeader('X-Idempotent-Replay', 'true');
      res.status(Number(existing.status_code)).json(JSON.parse(existing.response_json));
      return;
    }
  }

  const result = handler();
  if (idempKey && result.status < 500) {
    db.prepare(
      `INSERT OR IGNORE INTO sync_operations (idempotency_key, user_id, endpoint, method, status_code, response_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(idempKey, req.auth!.user.id, req.originalUrl, req.method, result.status, JSON.stringify(result.body), new Date().toISOString());
  }
  res.status(result.status).json(result.body);
}

// Helper to hydrate project with linked activities
function hydrateProjects(rows: Record<string, unknown>[], includeFinancials: boolean) {
  const db = getDb();
  const paStmt = db.prepare(
    `SELECT pa.*, a.activity_key, a.display_name, a.color_hex
     FROM project_activities pa
     JOIN activities a ON a.id = pa.activity_id
     WHERE pa.project_id = ?
     ORDER BY pa.sequence_order ASC`
  );
  return rows.map((r) => ({
    id: String(r.id),
    reference: String(r.reference),
    name: String(r.name),
    customerId: String(r.customer_id),
    customerName: String(r.customer_name || ''),
    siteAddress: String(r.site_address),
    substrate: String(r.substrate),
    surfaceM2: Number(r.surface_m2),
    managerId: String(r.manager_id),
    managerName: String(r.manager_name || ''),
    status: String(r.status) as ProjectStatus,
    progressPercent: Number(r.progress_percent),
    budgetMinor: includeFinancials ? Number(r.budget_minor) : 0,
    actualCostMinor: includeFinancials ? Number(r.actual_cost_minor) : 0,
    revenueMinor: includeFinancials ? Number(r.revenue_minor) : 0,
    startDate: String(r.start_date),
    dueDate: String(r.due_date),
    coverImage: r.cover_image ? String(r.cover_image) : null,
    notes: String(r.notes || ''),
    updatedAt: String(r.updated_at),
    activities: paStmt.all(String(r.id)).map((pa) => ({
      id: String(pa.id),
      projectId: String(pa.project_id),
      activityId: String(pa.activity_id),
      activityKey: String(pa.activity_key),
      displayName: String(pa.display_name),
      colorHex: String(pa.color_hex),
      sequenceOrder: Number(pa.sequence_order),
      allocationPercent: Number(pa.allocation_percent),
      surfaceM2: Number(pa.surface_m2),
      estimatedCostMinor: includeFinancials ? Number(pa.estimated_cost_minor) : 0,
      actualCostMinor: includeFinancials ? Number(pa.actual_cost_minor) : 0,
      status: String(pa.status),
    })),
  }));
}

// --- DASHBOARD / COMMAND CENTER ---
coreRouter.get('/dashboard', requirePermission('dashboard', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const role = req.auth!.user.role;
  const showFinance = canSeeCompanyFinancials(role);
  const todayIso = new Date().toISOString().slice(0, 10);

  const isValidCalendarDate = (value: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  };
  const rawFrom = typeof req.query.from === 'string' && req.query.from.trim() ? req.query.from.trim() : null;
  const rawTo = typeof req.query.to === 'string' && req.query.to.trim() ? req.query.to.trim() : null;
  if ((rawFrom && !isValidCalendarDate(rawFrom)) || (rawTo && !isValidCalendarDate(rawTo))) {
    res.status(400).json({ error: 'Date invalide (attendu date calendaire réelle AAAA-MM-JJ).' });
    return;
  }
  if (rawFrom && rawTo && rawFrom > rawTo) {
    res.status(400).json({ error: 'La date de début ne peut pas être postérieure à la date de fin.' });
    return;
  }
  const fromDate = rawFrom;
  const toDate = rawTo;

  const projectRows = db
    .prepare(
      `SELECT p.*, c.name AS customer_name, u.full_name AS manager_name
       FROM projects p
       JOIN partners c ON c.id = p.customer_id AND c.company_id = p.company_id
       JOIN users u ON u.id = p.manager_id
       WHERE p.company_id = ?
       ORDER BY p.due_date ASC`
    )
    .all(companyId);
  const projects = hydrateProjects(projectRows, showFinance);

  const activeProjects = projects.filter((p) => !['COMPLETED', 'ARCHIVED'].includes(p.status));
  const completedProjects = projects.filter((p) => p.status === 'COMPLETED').length;
  const delayedProjects = activeProjects.filter((p) => p.dueDate < todayIso);

  const tasksOpen = (db.prepare("SELECT COUNT(*) AS cnt FROM tasks WHERE company_id = ? AND status != 'DONE'").get(companyId) as { cnt: number }).cnt;
  const overdueTasksCount = Number(
    (db.prepare("SELECT COUNT(*) AS cnt FROM tasks WHERE company_id = ? AND status != 'DONE' AND due_date < ?").get(companyId, todayIso) as { cnt: number }).cnt
  );
  const myOpenTasks = (
    db.prepare("SELECT COUNT(*) AS cnt FROM tasks WHERE company_id = ? AND status != 'DONE' AND assignee_id = ?").get(companyId, req.auth!.user.id) as {
      cnt: number;
    }
  ).cnt;
  const pendingApprovals = (
    db.prepare("SELECT COUNT(*) AS cnt FROM approvals WHERE company_id = ? AND status = 'PENDING'").get(companyId) as { cnt: number }
  ).cnt;
  const lowStockCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM stock_products WHERE company_id = ? AND available_qty <= min_qty').get(companyId) as { cnt: number }
  ).cnt;

  let revenueMinor = 0;
  let revenueHtMinor = 0;
  let unpaidInvoicesMinor = 0;
  let paymentsReceivedMinor = 0;
  let overdueInvoicesCount = 0;
  let expensesMinor = 0;
  let confirmedExpensesHtMinor = 0;
  let pendingExpensesMinor = 0;
  let rejectedExpensesMinor = 0;
  let cashBalanceMinor = 0;
  let unpaidInvoices: unknown[] = [];

  if (showFinance) {
    const invClauses = ['company_id = ?', "type = 'INVOICE'", "status != 'CANCELLED'"];
    const invParams: string[] = [companyId];
    if (fromDate) {
      invClauses.push('issue_date >= ?');
      invParams.push(fromDate);
    }
    if (toDate) {
      invClauses.push('issue_date <= ?');
      invParams.push(toDate);
    }
    const invSummary = db
      .prepare(
        `SELECT COALESCE(SUM(total_ttc_minor), 0) AS rev, COALESCE(SUM(total_ht_minor), 0) AS rev_ht, COALESCE(SUM(paid_minor), 0) AS paid, COALESCE(SUM(total_ttc_minor - paid_minor), 0) AS unpaid FROM invoices WHERE ${invClauses.join(' AND ')}`
      )
      .get(...invParams) as { rev: number; rev_ht: number; paid: number; unpaid: number };
    revenueMinor = Number(invSummary.rev);
    revenueHtMinor = Number(invSummary.rev_ht);
    unpaidInvoicesMinor = Number(invSummary.unpaid);

    if (fromDate || toDate) {
      const payClauses: string[] = ['company_id = ?'];
      const payParams: string[] = [companyId];
      if (fromDate) {
        payClauses.push('payment_date >= ?');
        payParams.push(fromDate);
      }
      if (toDate) {
        payClauses.push('payment_date <= ?');
        payParams.push(toDate);
      }
      paymentsReceivedMinor = Number(
        (db.prepare(`SELECT COALESCE(SUM(amount_minor), 0) AS s FROM payments WHERE ${payClauses.join(' AND ')}`).get(...payParams) as { s: number }).s
      );
    } else {
      paymentsReceivedMinor = Number(invSummary.paid);
    }

    overdueInvoicesCount = Number(
      (
        db
          .prepare("SELECT COUNT(*) AS cnt FROM invoices WHERE company_id = ? AND type = 'INVOICE' AND paid_minor < total_ttc_minor AND due_date < ? AND status != 'CANCELLED'")
          .get(companyId, todayIso) as { cnt: number }
      ).cnt
    );

    const expClauses: string[] = ['company_id = ?'];
    const expParams: string[] = [companyId];
    if (fromDate) {
      expClauses.push('expense_date >= ?');
      expParams.push(fromDate);
    }
    if (toDate) {
      expClauses.push('expense_date <= ?');
      expParams.push(toDate);
    }
    const expenseSummary = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status IN ('APPROVED','PAID') THEN amount_ttc_minor ELSE 0 END), 0) AS confirmed_ttc,
           COALESCE(SUM(CASE WHEN status IN ('APPROVED','PAID') THEN amount_ht_minor ELSE 0 END), 0) AS confirmed_ht,
           COALESCE(SUM(CASE WHEN status = 'PENDING' THEN amount_ttc_minor ELSE 0 END), 0) AS pending_ttc,
           COALESCE(SUM(CASE WHEN status = 'REJECTED' THEN amount_ttc_minor ELSE 0 END), 0) AS rejected_ttc
         FROM expenses WHERE ${expClauses.join(' AND ')}`
      )
      .get(...expParams) as {
        confirmed_ttc: number;
        confirmed_ht: number;
        pending_ttc: number;
        rejected_ttc: number;
      };
    expensesMinor = Number(expenseSummary.confirmed_ttc);
    confirmedExpensesHtMinor = Number(expenseSummary.confirmed_ht);
    pendingExpensesMinor = Number(expenseSummary.pending_ttc);
    rejectedExpensesMinor = Number(expenseSummary.rejected_ttc);
    cashBalanceMinor = Number(
      (db.prepare('SELECT COALESCE(SUM(balance_minor), 0) AS s FROM bank_accounts WHERE company_id = ?').get(companyId) as { s: number }).s
    );
    unpaidInvoices = db
      .prepare(
        `SELECT i.id, i.number, i.due_date, i.status, i.total_ttc_minor, i.paid_minor, c.name AS customer_name
         FROM invoices i JOIN partners c ON c.id = i.customer_id AND c.company_id = i.company_id
         WHERE i.company_id = ? AND i.type = 'INVOICE' AND i.paid_minor < i.total_ttc_minor AND i.status != 'CANCELLED'
         ORDER BY i.due_date ASC LIMIT 5`
      )
      .all(companyId)
      .map((r) => ({
        id: String(r.id),
        number: String(r.number),
        dueDate: String(r.due_date),
        status: String(r.status),
        totalTtcMinor: Number(r.total_ttc_minor),
        paidMinor: Number(r.paid_minor),
        remainingMinor: Number(r.total_ttc_minor) - Number(r.paid_minor),
        customerName: String(r.customer_name),
      }));
  }

  const upcomingEvents = db
    .prepare(
      `SELECT e.*, p.name AS project_name FROM calendar_events e LEFT JOIN projects p ON p.id = e.project_id AND p.company_id = e.company_id
       WHERE e.company_id = ?
       ORDER BY e.start_at ASC LIMIT 4`
    )
    .all(companyId)
    .map((e) => ({
      id: String(e.id),
      title: String(e.title),
      startAt: String(e.start_at),
      location: String(e.location),
      projectName: e.project_name ? String(e.project_name) : null,
    }));

  const canSeeAdminAudit = ['OWNER', 'ADMIN'].includes(role);
  const recentAuditRows = canSeeAdminAudit
    ? db.prepare('SELECT * FROM audit_events WHERE company_id = ? ORDER BY created_at DESC LIMIT 8').all(companyId)
    : showFinance
    ? db
        .prepare("SELECT * FROM audit_events WHERE company_id = ? AND entity_type NOT IN ('user','backup','company') ORDER BY created_at DESC LIMIT 8")
        .all(companyId)
    : db
        .prepare("SELECT * FROM audit_events WHERE company_id = ? AND entity_type IN ('project','task','document','activity','asset') ORDER BY created_at DESC LIMIT 8")
        .all(companyId);
  const recentAudit = recentAuditRows.map((a) => ({
    id: String(a.id),
    actorName: String(a.actor_name),
    action: String(a.action),
    entityType: String(a.entity_type),
    entityId: String(a.entity_id),
    summary: String(a.summary),
    createdAt: String(a.created_at),
  }));

  const priorityTasks = db
    .prepare(
      `SELECT t.*, p.name AS project_name, u.full_name AS assignee_name
       FROM tasks t LEFT JOIN projects p ON p.id = t.project_id AND p.company_id = t.company_id JOIN users u ON u.id = t.assignee_id
       WHERE t.company_id = ? AND t.status != 'DONE'
       ORDER BY CASE t.priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 ELSE 3 END, t.due_date ASC
       LIMIT 6`
    )
    .all(companyId)
    .map((t) => ({
      id: String(t.id),
      title: String(t.title),
      projectName: t.project_name ? String(t.project_name) : null,
      assigneeName: String(t.assignee_name),
      priority: String(t.priority),
      status: String(t.status),
      dueDate: String(t.due_date),
    }));

  const activeCompanyRow = db.prepare('SELECT name, currency FROM companies WHERE id = ?').get(companyId) as
    | { name: string; currency: string }
    | undefined;
  const legacyCompany = db.prepare('SELECT company_name, currency FROM company_settings WHERE id = ?').get('default') as {
    company_name: string;
    currency: string;
  };
  const company = {
    company_name: activeCompanyRow?.name || legacyCompany.company_name,
    currency: activeCompanyRow?.currency || legacyCompany.currency,
  };

  // --- Automated deadlines & alerts summary (pure deterministic date comparisons) ---
  const addDaysIso = (baseIso: string, days: number): string => {
    const dt = new Date(`${baseIso}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + days);
    return dt.toISOString().slice(0, 10);
  };
  const horizon30 = addDaysIso(todayIso, 30);
  const horizon45 = addDaysIso(todayIso, 45);
  const diffDays = (targetIso: string): number => {
    const a = Date.parse(`${todayIso}T00:00:00Z`);
    const b = Date.parse(`${targetIso.slice(0, 10)}T00:00:00Z`);
    return Math.round((b - a) / 86_400_000);
  };

  const upcomingDeadlines: Array<{
    id: string;
    category: string;
    module: string;
    title: string;
    dueDate: string;
    daysLeft: number;
    severity: 'OVERDUE' | 'URGENT' | 'SOON';
  }> = [];

  const maintAssets = db
    .prepare('SELECT id, code, name, next_maintenance_date FROM assets WHERE company_id = ? AND next_maintenance_date IS NOT NULL AND next_maintenance_date <= ? ORDER BY next_maintenance_date ASC')
    .all(companyId, horizon30);
  for (const a of maintAssets) {
    const d = diffDays(String(a.next_maintenance_date));
    upcomingDeadlines.push({
      id: `mnt-${String(a.id)}`,
      category: 'Maintenance',
      module: 'assets',
      title: `${String(a.code)} · ${String(a.name)}`,
      dueDate: String(a.next_maintenance_date),
      daysLeft: d,
      severity: d < 0 ? 'OVERDUE' : d <= 7 ? 'URGENT' : 'SOON',
    });
  }

  const inspAssets = db
    .prepare('SELECT id, code, name, technical_inspection_date FROM assets WHERE company_id = ? AND technical_inspection_date IS NOT NULL AND technical_inspection_date <= ? ORDER BY technical_inspection_date ASC')
    .all(companyId, horizon30);
  for (const a of inspAssets) {
    const d = diffDays(String(a.technical_inspection_date));
    upcomingDeadlines.push({
      id: `insp-${String(a.id)}`,
      category: 'Contrôle technique',
      module: 'assets',
      title: `${String(a.code)} · ${String(a.name)}`,
      dueDate: String(a.technical_inspection_date),
      daysLeft: d,
      severity: d < 0 ? 'OVERDUE' : d <= 7 ? 'URGENT' : 'SOON',
    });
  }

  const insAssets = db
    .prepare('SELECT id, code, name, insurance_expiry FROM assets WHERE company_id = ? AND insurance_expiry IS NOT NULL AND insurance_expiry <= ? ORDER BY insurance_expiry ASC')
    .all(companyId, horizon45);
  for (const a of insAssets) {
    const d = diffDays(String(a.insurance_expiry));
    upcomingDeadlines.push({
      id: `ins-${String(a.id)}`,
      category: 'Assurance',
      module: 'assets',
      title: `${String(a.code)} · ${String(a.name)}`,
      dueDate: String(a.insurance_expiry),
      daysLeft: d,
      severity: d < 0 ? 'OVERDUE' : d <= 10 ? 'URGENT' : 'SOON',
    });
  }

  const expiringContracts = db
    .prepare("SELECT id, reference, title, end_date FROM contracts WHERE company_id = ? AND status IN ('ACTIVE','EXPIRED') AND end_date <= ? ORDER BY end_date ASC")
    .all(companyId, horizon45);
  for (const c of expiringContracts) {
    const d = diffDays(String(c.end_date));
    upcomingDeadlines.push({
      id: `ctr-${String(c.id)}`,
      category: 'Contrat',
      module: 'contracts',
      title: `${String(c.reference)} · ${String(c.title)}`,
      dueDate: String(c.end_date),
      daysLeft: d,
      severity: d < 0 ? 'OVERDUE' : d <= 10 ? 'URGENT' : 'SOON',
    });
  }

  const canSeeHr = ['OWNER', 'ADMIN', 'MANAGER'].includes(role);
  let hrExpiringCount = 0;
  if (canSeeHr) {
    const expiringEmployees = db
      .prepare("SELECT id, employee_code, full_name, contract_type, contract_end_date FROM employees WHERE company_id = ? AND status = 'ACTIVE' AND contract_end_date IS NOT NULL AND contract_end_date <= ? ORDER BY contract_end_date ASC")
      .all(companyId, horizon45);
    hrExpiringCount = expiringEmployees.length;
    for (const e of expiringEmployees) {
      const d = diffDays(String(e.contract_end_date));
      upcomingDeadlines.push({
        id: `emp-${String(e.id)}`,
        category: `Contrat ${String(e.contract_type)}`,
        module: 'hr',
        title: `${String(e.employee_code)} · ${String(e.full_name)}`,
        dueDate: String(e.contract_end_date),
        daysLeft: d,
        severity: d < 0 ? 'OVERDUE' : d <= 10 ? 'URGENT' : 'SOON',
      });
    }
  }

  const expiringDocs = db
    .prepare(`SELECT id, title, expires_at FROM documents WHERE company_id = ? AND is_trashed = 0 AND expires_at IS NOT NULL AND expires_at <= ? ${canSeeHr ? '' : "AND access_level != 'RESTRICTED_HR'"} ORDER BY expires_at ASC`)
    .all(companyId, horizon45);
  for (const doc of expiringDocs) {
    const d = diffDays(String(doc.expires_at));
    upcomingDeadlines.push({
      id: `doc-${String(doc.id)}`,
      category: 'Document',
      module: 'documents',
      title: String(doc.title),
      dueDate: String(doc.expires_at),
      daysLeft: d,
      severity: d < 0 ? 'OVERDUE' : d <= 10 ? 'URGENT' : 'SOON',
    });
  }

  upcomingDeadlines.sort((a, b) => a.daysLeft - b.daysLeft);

  // --- Monthly Cashflow (last 6 months, authoritative server totals) ---
  const monthNames = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];
  const monthlyCashflow: Array<{ month: string; key: string; revenueMinor: number; expensesMinor: number }> = [];
  if (showFinance) {
    const nowDate = new Date();
    for (let offset = 5; offset >= 0; offset -= 1) {
      const dt = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - offset, 1));
      const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      const rev = Number(
        (
          db
            .prepare("SELECT COALESCE(SUM(total_ttc_minor), 0) AS s FROM invoices WHERE company_id = ? AND type = 'INVOICE' AND status != 'CANCELLED' AND substr(issue_date, 1, 7) = ?")
            .get(companyId, key) as { s: number }
        ).s
      );
      const exp = Number(
        (
          db
            .prepare("SELECT COALESCE(SUM(amount_ttc_minor), 0) AS s FROM expenses WHERE company_id = ? AND status IN ('APPROVED','PAID') AND substr(expense_date, 1, 7) = ?")
            .get(companyId, key) as { s: number }
        ).s
      );
      monthlyCashflow.push({
        key,
        month: `${monthNames[dt.getUTCMonth()]} ${String(dt.getUTCFullYear()).slice(2)}`,
        revenueMinor: rev,
        expensesMinor: exp,
      });
    }
  }

  const unreadNotifications = Number(
    (
      db
        .prepare("SELECT COUNT(*) AS cnt FROM notifications WHERE company_id = ? AND is_archived = 0 AND is_read = 0 AND (recipient_role = 'ALL' OR recipient_role = ? OR ? IN ('OWNER','ADMIN'))")
        .get(companyId, role, role) as { cnt: number }
    ).cnt
  );

  res.json({
    companyName: company.company_name,
    currency: company.currency,
    showFinance,
    period: { from: fromDate, to: toDate },
    kpis: {
      activeProjects: activeProjects.length,
      completedProjects,
      delayedProjects: delayedProjects.length,
      openTasks: Number(tasksOpen),
      overdueTasksCount,
      myOpenTasks: Number(myOpenTasks),
      pendingApprovals: showFinance || role === 'SUPERVISOR' ? Number(pendingApprovals) : 0,
      lowStockCount: Number(lowStockCount),
      revenueMinor,
      revenueHtMinor,
      paymentsReceivedMinor,
      unpaidInvoicesMinor,
      overdueInvoicesCount,
      expensesMinor,
      confirmedExpensesHtMinor,
      pendingExpensesMinor,
      rejectedExpensesMinor,
      billingBalanceAfterApprovedExpensesHtMinor: revenueHtMinor - confirmedExpensesHtMinor,
      cashBalanceMinor,
    },
    alertsSummary: {
      unreadNotifications,
      maintenanceDue: maintAssets.length,
      inspectionDue: inspAssets.length,
      insuranceDue: insAssets.length,
      contractsExpiring: expiringContracts.length,
      hrExpiring: hrExpiringCount,
      documentsExpiring: expiringDocs.length,
      stockLow: Number(lowStockCount),
      totalCritical: upcomingDeadlines.filter((u) => u.severity === 'OVERDUE' || u.severity === 'URGENT').length,
    },
    upcomingDeadlines: upcomingDeadlines.slice(0, 10),
    monthlyCashflow,
    projects: projects.slice(0, 6),
    unpaidInvoices,
    upcomingEvents,
    priorityTasks,
    recentAudit,
  });
});

// --- GLOBAL SEARCH ---
coreRouter.get('/search', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2) {
    res.json({ results: [] });
    return;
  }
  const like = `%${q}%`;
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const role = req.auth!.user.role;
  const userId = req.auth!.user.id;
  const showFinance = canSeeCompanyFinancials(role) && hasPermission(role, 'finance', 'view');
  const canSeeHr = hasPermission(role, 'hr', 'view');
  const results: Array<{ id: string; module: string; title: string; subtitle: string }> = [];

  if (hasPermission(role, 'projects', 'view')) {
    for (const r of db.prepare('SELECT id, reference, name, site_address FROM projects WHERE company_id = ? AND (name LIKE ? OR reference LIKE ? OR site_address LIKE ?) LIMIT 5').all(companyId, like, like, like)) {
      results.push({ id: String(r.id), module: 'projects', title: String(r.name), subtitle: `${String(r.reference)} · ${String(r.site_address)}` });
    }
  }
  if (hasPermission(role, 'crm', 'view')) {
    for (const r of db.prepare('SELECT id, code, name, kind FROM partners WHERE company_id = ? AND (name LIKE ? OR code LIKE ?) LIMIT 5').all(companyId, like, like)) {
      results.push({ id: String(r.id), module: 'crm', title: String(r.name), subtitle: `${String(r.code)} · ${String(r.kind) === 'CUSTOMER' ? 'Client' : 'Fournisseur'}` });
    }
  }
  if (hasPermission(role, 'contracts', 'view')) {
    for (const r of db.prepare('SELECT id, reference, title, status, end_date FROM contracts WHERE company_id = ? AND (title LIKE ? OR reference LIKE ?) LIMIT 5').all(companyId, like, like)) {
      results.push({ id: String(r.id), module: 'contracts', title: String(r.title), subtitle: `${String(r.reference)} · Échéance ${String(r.end_date)}` });
    }
  }
  if (hasPermission(role, 'planning', 'view')) {
    const taskRows = role === 'EMPLOYEE'
      ? db.prepare('SELECT id, title, status, due_date FROM tasks WHERE company_id = ? AND assignee_id = ? AND title LIKE ? LIMIT 5').all(companyId, userId, like)
      : db.prepare('SELECT id, title, status, due_date FROM tasks WHERE company_id = ? AND title LIKE ? LIMIT 5').all(companyId, like);
    for (const r of taskRows) {
      results.push({ id: String(r.id), module: 'planning', title: String(r.title), subtitle: `Tâche · Échéance ${String(r.due_date)}` });
    }
  }
  if (showFinance) {
    for (const r of db.prepare('SELECT id, number, type, status FROM invoices WHERE company_id = ? AND number LIKE ? LIMIT 5').all(companyId, like)) {
      results.push({ id: String(r.id), module: 'finance', title: String(r.number), subtitle: `${String(r.type) === 'QUOTE' ? 'Devis' : 'Facture'} · ${String(r.status)}` });
    }
  }
  if (hasPermission(role, 'assets', 'view')) {
    for (const r of db.prepare('SELECT id, code, name, kind, registration_number FROM assets WHERE company_id = ? AND (name LIKE ? OR code LIKE ? OR registration_number LIKE ?) LIMIT 5').all(companyId, like, like, like)) {
      results.push({ id: String(r.id), module: 'assets', title: String(r.name), subtitle: `${String(r.code)} · ${String(r.kind) === 'VEHICLE' ? 'Véhicule' : 'Équipement'}` });
    }
  }
  if (canSeeHr) {
    for (const r of db.prepare('SELECT id, employee_code, full_name, role_title FROM employees WHERE company_id = ? AND (full_name LIKE ? OR employee_code LIKE ? OR role_title LIKE ?) LIMIT 5').all(companyId, like, like, like)) {
      results.push({ id: String(r.id), module: 'hr', title: String(r.full_name), subtitle: `${String(r.employee_code)} · ${String(r.role_title)}` });
    }
  }
  if (hasPermission(role, 'documents', 'view')) {
    const docRows = db
      .prepare('SELECT id, title, category, file_name, access_level FROM documents WHERE company_id = ? AND is_trashed = 0 AND (title LIKE ? OR file_name LIKE ? OR tags LIKE ?) LIMIT 25')
      .all(companyId, like, like, like);
    let docCount = 0;
    for (const r of docRows) {
      if (!canAccessDocumentLevel(role, String(r.access_level))) continue;
      results.push({ id: String(r.id), module: 'documents', title: String(r.title), subtitle: `${String(r.category)} · ${String(r.file_name)}` });
      docCount += 1;
      if (docCount >= 5) break;
    }
  }
  res.json({ results });
});

// --- ACTIVITIES (Data-driven, Spec Section 5.2) ---
coreRouter.get('/activities', requirePermission('activities', 'view'), (_req, res) => {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM activities ORDER BY sort_order ASC, display_name ASC').all();
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      activityKey: String(r.activity_key),
      displayName: String(r.display_name),
      description: String(r.description || ''),
      colorHex: String(r.color_hex),
      iconTag: String(r.icon_tag),
      isActive: Number(r.is_active) === 1,
      isArchived: Number(r.is_archived) === 1,
      sortOrder: Number(r.sort_order),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }))
  );
});

coreRouter.post('/activities', requirePermission('activities', 'create'), (req, res) => {
  const schema = z.object({
    displayName: z.string().min(2).max(60),
    description: z.string().max(300).optional(),
    colorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    iconTag: z.string().max(32).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Activité invalide.' });
    return;
  }
  const db = getDb();
  const key = normalizeActivityKey(parsed.data.displayName);
  if (!key) {
    res.status(400).json({ error: 'Nom d’activité invalide.' });
    return;
  }
  const exists = db.prepare('SELECT id FROM activities WHERE activity_key = ?').get(key);
  if (exists) {
    res.status(409).json({ error: 'Une activité avec ce nom existe déjà.' });
    return;
  }
  const id = `act-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const nextOrder = Number((db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM activities').get() as { m: number }).m) + 1;
  db.prepare(
    `INSERT INTO activities (id, activity_key, display_name, description, color_hex, icon_tag, is_active, is_archived, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`
  ).run(id, key, parsed.data.displayName.trim(), parsed.data.description?.trim() || '', parsed.data.colorHex || '#8F1D35', parsed.data.iconTag || 'Layers', nextOrder, now, now);

  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'ACTIVITY_CREATED', 'activity', id, `Création de l’activité « ${parsed.data.displayName.trim()} ».`);
  res.status(201).json({ id, activityKey: key, displayName: parsed.data.displayName.trim(), isActive: true });
});

coreRouter.patch('/activities/:id', requirePermission('activities', 'edit'), (req, res) => {
  const schema = z.object({
    displayName: z.string().min(2).max(60).optional(),
    description: z.string().max(300).optional(),
    colorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    isActive: z.boolean().optional(),
    isArchived: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Mise à jour invalide.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM activities WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Activité introuvable.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE activities SET display_name = ?, description = ?, color_hex = ?, is_active = ?, is_archived = ?, updated_at = ? WHERE id = ?`
  ).run(
    parsed.data.displayName?.trim() ?? String(existing.display_name),
    parsed.data.description?.trim() ?? String(existing.description),
    parsed.data.colorHex ?? String(existing.color_hex),
    parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : Number(existing.is_active),
    parsed.data.isArchived !== undefined ? (parsed.data.isArchived ? 1 : 0) : Number(existing.is_archived),
    now,
    String(req.params.id)
  );
  // Historical project references remain intact because projects link by stable activity_id!
  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'ACTIVITY_UPDATED',
    'activity',
    String(req.params.id),
    `Mise à jour de l’activité « ${parsed.data.displayName?.trim() ?? String(existing.display_name)} ».`
  );
  res.json({ ok: true });
});

coreRouter.delete('/activities/:id', requirePermission('activities', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const db = getDb();
  const existing = db.prepare('SELECT id, display_name FROM activities WHERE id = ?').get(id) as
    | { id: string; display_name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Activité introuvable.' });
    return;
  }
  const usage = Number((db.prepare('SELECT COUNT(*) AS cnt FROM project_activities WHERE activity_id = ?').get(id) as { cnt: number }).cnt);
  if (usage > 0) {
    res.status(409).json({
      error: `Impossible de supprimer « ${existing.display_name} » : utilisée dans ${usage} chantier(s). Désactivez-la ou archivez-la à la place.`,
    });
    return;
  }
  db.prepare('DELETE FROM activities WHERE id = ?').run(id);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'ACTIVITY_DELETED', 'activity', id, `Suppression de l’activité « ${existing.display_name} ».`);
  res.json({ deleted: true, id });
});

// --- PROJECTS & WORKSHOPS ---
coreRouter.get('/projects', requirePermission('projects', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const rows = db
    .prepare(
      `SELECT p.*, c.name AS customer_name, u.full_name AS manager_name
       FROM projects p
       JOIN partners c ON c.id = p.customer_id AND c.company_id = p.company_id
       JOIN users u ON u.id = p.manager_id
       WHERE p.company_id = ?
       ORDER BY p.updated_at DESC`
    )
    .all(companyId);
  res.json(hydrateProjects(rows, canSeeCompanyFinancials(req.auth!.user.role)));
});

coreRouter.get('/projects/:id', requirePermission('projects', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const id = String(req.params.id);
  const row = db
    .prepare(
      `SELECT p.*, c.name AS customer_name, u.full_name AS manager_name
       FROM projects p
       JOIN partners c ON c.id = p.customer_id AND c.company_id = p.company_id
       JOIN users u ON u.id = p.manager_id
       WHERE p.id = ? AND p.company_id = ?`
    )
    .get(id, companyId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Projet introuvable.' });
    return;
  }
  const showFinance = canSeeCompanyFinancials(req.auth!.user.role);
  const [hydrated] = hydrateProjects([row], showFinance);
  const phases = db
    .prepare('SELECT * FROM project_phases WHERE project_id = ? ORDER BY sequence_order ASC')
    .all(id)
    .map((ph) => ({
      id: String(ph.id),
      projectId: String(ph.project_id),
      activityId: ph.activity_id ? String(ph.activity_id) : null,
      title: String(ph.title),
      sequenceOrder: Number(ph.sequence_order),
      startDate: ph.start_date ? String(ph.start_date) : null,
      endDate: ph.end_date ? String(ph.end_date) : null,
      progressPercent: Number(ph.progress_percent),
      status: String(ph.status),
    }));
  const workLogs = db
    .prepare('SELECT * FROM work_logs WHERE project_id = ? ORDER BY log_date DESC, created_at DESC')
    .all(id)
    .map((w) => ({
      id: String(w.id),
      projectId: String(w.project_id),
      authorName: String(w.author_name),
      logDate: String(w.log_date),
      summary: String(w.summary),
      hoursWorked: Number(w.hours_worked),
      photoUrl: w.photo_url ? String(w.photo_url) : null,
      createdAt: String(w.created_at),
    }));
  const inspections = db
    .prepare('SELECT * FROM inspections WHERE project_id = ? ORDER BY id ASC')
    .all(id)
    .map((i) => ({
      id: String(i.id),
      projectId: String(i.project_id),
      category: String(i.category),
      label: String(i.label),
      status: String(i.status),
      notes: String(i.notes || ''),
      inspectorName: String(i.inspector_name || ''),
      checkedAt: i.checked_at ? String(i.checked_at) : null,
    }));

  res.json({ ...hydrated, phases, workLogs, inspections });
});

coreRouter.get('/projects/:id/profitability', requirePermission('projects', 'view'), (req, res) => {
  if (!canSeeCompanyFinancials(req.auth!.user.role)) {
    res.status(403).json({ error: 'Accès réservé aux rôles autorisés.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const id = String(req.params.id);
  const project = db
    .prepare('SELECT id, reference, name, surface_m2, budget_minor, actual_cost_minor, revenue_minor FROM projects WHERE id = ? AND company_id = ?')
    .get(id, companyId) as
    | {
        id: string;
        reference: string;
        name: string;
        surface_m2: number;
        budget_minor: number;
        actual_cost_minor: number;
        revenue_minor: number;
      }
    | undefined;
  if (!project) {
    res.status(404).json({ error: 'Projet introuvable.' });
    return;
  }

  const quotedRow = db
    .prepare("SELECT COALESCE(SUM(total_ht_minor), 0) AS ht, COALESCE(SUM(total_ttc_minor), 0) AS ttc FROM invoices WHERE project_id = ? AND type = 'QUOTE' AND status != 'CANCELLED'")
    .get(id) as { ht: number; ttc: number };
  const invoicedRow = db
    .prepare("SELECT COALESCE(SUM(total_ht_minor), 0) AS ht, COALESCE(SUM(total_ttc_minor), 0) AS ttc, COALESCE(SUM(paid_minor), 0) AS paid FROM invoices WHERE project_id = ? AND type = 'INVOICE' AND status != 'CANCELLED'")
    .get(id) as { ht: number; ttc: number; paid: number };
  const expensesBreakdownRows = db
    .prepare(
      `SELECT status,
              COALESCE(SUM(amount_ht_minor), 0) AS ht,
              COALESCE(SUM(amount_ttc_minor), 0) AS ttc,
              COALESCE(COUNT(*), 0) AS cnt
       FROM expenses
       WHERE project_id = ?
       GROUP BY status`
    )
    .all(id) as Array<{ status: string; ht: number; ttc: number; cnt: number }>;

  let confirmedExpensesHtMinor = 0;
  let confirmedExpensesTtcMinor = 0;
  let confirmedExpensesCount = 0;
  let pendingExpensesHtMinor = 0;
  let pendingExpensesTtcMinor = 0;
  let pendingExpensesCount = 0;
  let rejectedExpensesHtMinor = 0;
  let rejectedExpensesTtcMinor = 0;
  let rejectedExpensesCount = 0;

  for (const row of expensesBreakdownRows) {
    const st = String(row.status);
    if (st === 'APPROVED' || st === 'PAID') {
      confirmedExpensesHtMinor += Number(row.ht);
      confirmedExpensesTtcMinor += Number(row.ttc);
      confirmedExpensesCount += Number(row.cnt);
    } else if (st === 'REJECTED') {
      rejectedExpensesHtMinor += Number(row.ht);
      rejectedExpensesTtcMinor += Number(row.ttc);
      rejectedExpensesCount += Number(row.cnt);
    } else {
      pendingExpensesHtMinor += Number(row.ht);
      pendingExpensesTtcMinor += Number(row.ttc);
      pendingExpensesCount += Number(row.cnt);
    }
  }

  const stockCostRow = db
    .prepare(
      `SELECT COALESCE(SUM(ROUND(m.quantity * COALESCE(m.unit_cost_minor, p.unit_cost_minor))), 0) AS cost_minor,
              COALESCE(COUNT(*), 0) AS movement_count,
              COALESCE(SUM(CASE WHEN m.unit_cost_minor IS NOT NULL THEN 1 ELSE 0 END), 0) AS snapshot_count,
              COALESCE(SUM(CASE WHEN m.unit_cost_minor IS NULL THEN 1 ELSE 0 END), 0) AS fallback_count
       FROM stock_movements m
       JOIN stock_products p ON p.id = m.product_id
       WHERE m.project_id = ? AND m.kind = 'OUT'`
    )
    .get(id) as { cost_minor: number; movement_count: number; snapshot_count: number; fallback_count: number };
  const workHoursRow = db
    .prepare('SELECT COALESCE(SUM(hours_worked), 0) AS hours FROM work_logs WHERE project_id = ?')
    .get(id) as { hours: number };

  const budgetMinor = Number(project.budget_minor);
  const recordedProjectCostMinor = Number(project.actual_cost_minor);
  const plannedRevenueHtMinor = Number(project.revenue_minor);
  const quotedHtMinor = Number(quotedRow.ht);
  const quotedTtcMinor = Number(quotedRow.ttc);
  const invoicedHtMinor = Number(invoicedRow.ht);
  const invoicedTtcMinor = Number(invoicedRow.ttc);
  const collectedTtcMinor = Number(invoicedRow.paid);
  const materialsCostMinor = Math.trunc(Number(stockCostRow.cost_minor));
  // Only APPROVED/PAID expenses enter confirmed project cost; PENDING and REJECTED are strictly separated.
  const trackedCostMinor = materialsCostMinor + confirmedExpensesHtMinor;
  const effectiveCostMinor = Math.max(trackedCostMinor, recordedProjectCostMinor);
  const effectiveRevenueHtMinor = invoicedHtMinor > 0 ? invoicedHtMinor : plannedRevenueHtMinor > 0 ? plannedRevenueHtMinor : quotedHtMinor;
  const marginMinor = effectiveRevenueHtMinor - effectiveCostMinor;
  const marginPercent = effectiveRevenueHtMinor > 0 ? Math.round((marginMinor / effectiveRevenueHtMinor) * 1000) / 10 : 0;
  const budgetVarianceMinor = budgetMinor - effectiveCostMinor;
  const hasConfirmedRevenue = invoicedHtMinor > 0;
  const isOverBudget = budgetMinor > 0 && effectiveCostMinor > budgetMinor;
  const isLossMaking = effectiveRevenueHtMinor > 0 && marginMinor < 0;

  res.json({
    projectId: project.id,
    reference: project.reference,
    surfaceM2: Number(project.surface_m2),
    budgetMinor,
    plannedRevenueHtMinor,
    quotedHtMinor,
    quotedTtcMinor,
    invoicedHtMinor,
    invoicedTtcMinor,
    collectedTtcMinor,
    unpaidTtcMinor: Math.max(0, invoicedTtcMinor - collectedTtcMinor),
    materialsCostMinor,
    materialsMovementCount: Number(stockCostRow.movement_count),
    materialsSnapshotCount: Number(stockCostRow.snapshot_count),
    materialsEstimatedFallbackCount: Number(stockCostRow.fallback_count),
    expensesHtMinor: confirmedExpensesHtMinor,
    expensesTtcMinor: confirmedExpensesTtcMinor,
    confirmedExpensesHtMinor,
    confirmedExpensesTtcMinor,
    confirmedExpensesCount,
    pendingExpensesHtMinor,
    pendingExpensesTtcMinor,
    pendingExpensesCount,
    rejectedExpensesHtMinor,
    rejectedExpensesTtcMinor,
    rejectedExpensesCount,
    recordedProjectCostMinor,
    trackedCostMinor,
    effectiveCostMinor,
    effectiveRevenueHtMinor,
    hasConfirmedRevenue,
    laborHours: Math.round(Number(workHoursRow.hours) * 100) / 100,
    laborCostIncluded: false,
    marginBasis: 'EXCLUDING_LABOR',
    marginMinor,
    marginPercent,
    budgetVarianceMinor,
    isOverBudget,
    isLossMaking,
  });
});

coreRouter.post('/projects', requirePermission('projects', 'create'), (req, res) => {
  const schema = z.object({
    name: z.string().min(3).max(120),
    customerId: z.string().min(1),
    siteAddress: z.string().min(3).max(200),
    substrate: z.string().min(2).max(80).default('Béton'),
    surfaceM2: z.number().positive(),
    budgetMinor: z.number().int().min(0).default(0),
    revenueMinor: z.number().int().min(0).default(0),
    startDate: z.string().min(8),
    dueDate: z.string().min(8),
    notes: z.string().max(1000).optional(),
    activityIds: z.array(z.string().min(1)).min(1, 'Sélectionnez au moins une activité industrielle.'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Projet invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const customer = db.prepare('SELECT id FROM partners WHERE id = ? AND company_id = ?').get(parsed.data.customerId, companyId);
  if (!customer) {
    res.status(404).json({ error: 'Client introuvable dans cette société.' });
    return;
  }
  const id = `prj-${crypto.randomUUID().slice(0, 8)}`;
  const year = new Date().getUTCFullYear();
  const companySuffix = companyId === 'default' ? '' : `-${companyId.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase()}`;
  let seq = Number((db.prepare('SELECT COUNT(*) AS cnt FROM projects WHERE company_id = ?').get(companyId) as { cnt: number }).cnt) + 1;
  let reference = '';
  do {
    reference = `CH-${year}${companySuffix}-${String(seq).padStart(3, '0')}`;
    seq += 1;
  } while (db.prepare('SELECT 1 FROM projects WHERE company_id = ? AND reference = ?').get(companyId, reference));
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO projects (id, company_id, reference, name, customer_id, site_address, substrate, surface_m2, manager_id, status, progress_percent, budget_minor, actual_cost_minor, revenue_minor, start_date, due_date, cover_image, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PLANNED', 0, ?, 0, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      companyId,
      reference,
      parsed.data.name.trim(),
      parsed.data.customerId,
      parsed.data.siteAddress.trim(),
      parsed.data.substrate.trim(),
      parsed.data.surfaceM2,
      req.auth!.user.id,
      parsed.data.budgetMinor,
      parsed.data.revenueMinor,
      parsed.data.startDate,
      parsed.data.dueDate,
      '/src/assets/images/site_epoxy_floor_1797956979166.jpg',
      parsed.data.notes?.trim() || '',
      now
    );

    const equalPct = Math.round((100 / parsed.data.activityIds.length) * 100) / 100;
    parsed.data.activityIds.forEach((actId, idx) => {
      db.prepare(
        `INSERT INTO project_activities (id, project_id, activity_id, sequence_order, allocation_percent, surface_m2, estimated_cost_minor, actual_cost_minor, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'PENDING')`
      ).run(`pa-${crypto.randomUUID().slice(0, 8)}`, id, actId, idx + 1, idx === parsed.data.activityIds.length - 1 ? 100 - equalPct * (parsed.data.activityIds.length - 1) : equalPct, parsed.data.surfaceM2, Math.round(parsed.data.budgetMinor / parsed.data.activityIds.length));

      db.prepare(
        `INSERT INTO project_phases (id, project_id, activity_id, title, sequence_order, start_date, end_date, progress_percent, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'TODO')`
      ).run(`ph-${crypto.randomUUID().slice(0, 8)}`, id, actId, `Phase ${idx + 1} — Exécution activité`, idx + 1, parsed.data.startDate, parsed.data.dueDate);
    });

    // Standard quality checklist items (Spec 5.6)
    const defaultChecks = [
      ['SUBSTRATE', 'État du support vérifié selon fiche technique fabricant'],
      ['PREPARATION', 'Préparation mécanique et dépoussiérage complétés'],
      ['ENVIRONMENT', 'Température, humidité et point de rosée consignés'],
      ['FINAL', 'Inspection finale et validation qualité client'],
    ];
    for (const [cat, label] of defaultChecks) {
      db.prepare(
        `INSERT INTO inspections (id, project_id, category, label, status, notes, inspector_name)
         VALUES (?, ?, ?, ?, 'PENDING', '', ?)`
      ).run(`ins-${crypto.randomUUID().slice(0, 8)}`, id, cat, label, req.auth!.user.fullName);
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur création projet:', err instanceof Error ? err.message : err);
    res.status(400).json({ error: 'Impossible de créer le projet. Vérifiez les informations saisies.' });
    return;
  }

  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PROJECT_CREATED', 'project', id, `Création du chantier ${reference} — ${parsed.data.name.trim()}.`);
  createNotification({
    dedupeKey: `PROJECT_CREATED:${id}:ALL`,
    title: `Nouveau chantier : ${reference}`,
    summary: `${parsed.data.name.trim()} (${parsed.data.surfaceM2} m²).`,
    priority: 'MEDIUM',
    linkedModule: 'projects',
    linkedId: id,
  });
  res.status(201).json({ id, reference });
});

coreRouter.patch('/projects/:id/status', requirePermission('projects', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const nextStatus = String(req.body?.status || '') as ProjectStatus;
  const db = getDb();
  const current = db.prepare('SELECT status, reference FROM projects WHERE id = ? AND company_id = ?').get(id, companyId) as { status: ProjectStatus; reference: string } | undefined;
  if (!current) {
    res.status(404).json({ error: 'Projet introuvable.' });
    return;
  }
  if (!canTransitionProject(current.status, nextStatus)) {
    res.status(409).json({ error: `Transition de statut invalide : ${current.status} → ${nextStatus}.` });
    return;
  }
  db.prepare('UPDATE projects SET status = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(nextStatus, new Date().toISOString(), id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PROJECT_STATUS', 'project', id, `Statut ${current.reference} : ${current.status} → ${nextStatus}.`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ ok: true, status: nextStatus });
});

coreRouter.patch('/projects/:id/phases/:phaseId', requirePermission('projects', 'edit'), (req, res) => {
  const projectId = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const phaseId = String(req.params.phaseId);
  const progressPercent = Math.max(0, Math.min(100, Math.round(Number(req.body?.progressPercent ?? 0))));
  const status = progressPercent === 100 ? 'DONE' : progressPercent > 0 ? 'IN_PROGRESS' : 'TODO';
  const db = getDb();
  const owned = db.prepare('SELECT id FROM projects WHERE id = ? AND company_id = ?').get(projectId, companyId);
  if (!owned) {
    res.status(404).json({ error: 'Projet introuvable.' });
    return;
  }
  db.prepare('UPDATE project_phases SET progress_percent = ?, status = ? WHERE id = ? AND project_id = ?').run(progressPercent, status, phaseId, projectId);
  const allPhases = db.prepare('SELECT progress_percent FROM project_phases WHERE project_id = ?').all(projectId);
  const overall = computeOverallProgress(allPhases.map((p) => ({ progressPercent: Number(p.progress_percent) })));
  db.prepare('UPDATE projects SET progress_percent = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(overall, new Date().toISOString(), projectId, companyId);
  res.json({ ok: true, progressPercent, status, overallProgress: overall });
});

coreRouter.post('/projects/:id/work-logs', requirePermission('projects', 'edit'), (req, res) => {
  const schema = z.object({
    summary: z.string().min(3).max(500),
    hoursWorked: z.number().min(0).max(100),
    logDate: z.string().min(8),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Entrée journal invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const owned = db.prepare('SELECT id FROM projects WHERE id = ? AND company_id = ?').get(String(req.params.id), companyId);
  if (!owned) {
    res.status(404).json({ error: 'Projet introuvable.' });
    return;
  }
  const id = `wl-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO work_logs (id, project_id, author_name, log_date, summary, hours_worked, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, String(req.params.id), req.auth!.user.fullName, parsed.data.logDate, parsed.data.summary.trim(), parsed.data.hoursWorked, new Date().toISOString());
  res.status(201).json({ id });
});

coreRouter.patch('/projects/:id/inspections/:inspId', requirePermission('projects', 'edit'), (req, res) => {
  const status = req.body?.status === 'PASS' || req.body?.status === 'FAIL' ? req.body.status : 'PENDING';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 400) : '';
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const owned = db.prepare('SELECT id FROM projects WHERE id = ? AND company_id = ?').get(String(req.params.id), companyId);
  if (!owned) {
    res.status(404).json({ error: 'Projet introuvable.' });
    return;
  }
  db.prepare(
    'UPDATE inspections SET status = ?, notes = ?, inspector_name = ?, checked_at = ? WHERE id = ? AND project_id = ?'
  ).run(status, notes, req.auth!.user.fullName, status === 'PENDING' ? null : new Date().toISOString().slice(0, 10), String(req.params.inspId), String(req.params.id));
  res.json({ ok: true, status });
});

coreRouter.delete('/projects/:id', requirePermission('projects', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const existing = db.prepare('SELECT id, reference, name FROM projects WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; reference: string; name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Chantier introuvable.' });
    return;
  }
  db.prepare('DELETE FROM projects WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PROJECT_DELETED', 'project', id, `Suppression du chantier ${existing.reference} — ${existing.name}.`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ deleted: true, id });
});

// --- CRM (Customers & Suppliers) ---
coreRouter.get('/partners', requirePermission('crm', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const showFinance = canSeeCompanyFinancials(req.auth!.user.role);
  const rows = db.prepare('SELECT * FROM partners WHERE company_id = ? ORDER BY kind ASC, name ASC').all(companyId);
  res.json(
    rows.map((r) => {
      const id = String(r.id);
      let totalVolumeMinor = 0;
      let balanceMinor = 0;
      if (showFinance) {
        if (String(r.kind) === 'CUSTOMER') {
          const agg = db
            .prepare("SELECT COALESCE(SUM(total_ttc_minor), 0) AS vol, COALESCE(SUM(total_ttc_minor - paid_minor), 0) AS bal FROM invoices WHERE customer_id = ? AND type = 'INVOICE' AND status != 'CANCELLED'")
            .get(id) as { vol: number; bal: number };
          totalVolumeMinor = Number(agg.vol);
          balanceMinor = Number(agg.bal);
        } else {
          const agg = db
            .prepare("SELECT COALESCE(SUM(total_ttc_minor), 0) AS vol FROM purchase_orders WHERE supplier_id = ? AND status != 'CANCELLED'")
            .get(id) as { vol: number };
          totalVolumeMinor = Number(agg.vol);
        }
      }
      return {
        id,
        kind: String(r.kind),
        code: String(r.code),
        name: String(r.name),
        sector: String(r.sector),
        contactName: String(r.contact_name),
        email: String(r.email),
        phone: String(r.phone),
        address: String(r.address),
        taxId: String(r.tax_id),
        notes: String(r.notes),
        totalVolumeMinor,
        balanceMinor,
        isArchived: Number(r.is_archived) === 1,
        createdAt: String(r.created_at),
      };
    })
  );
});

coreRouter.post('/partners', requirePermission('crm', 'create'), (req, res) => {
  const schema = z.object({
    kind: z.enum(['CUSTOMER', 'SUPPLIER']),
    name: z.string().min(2).max(120),
    sector: z.string().max(80).optional(),
    contactName: z.string().max(80).optional(),
    email: z.string().email().optional().or(z.literal('')),
    phone: z.string().max(40).optional(),
    address: z.string().max(200).optional(),
    taxId: z.string().max(60).optional(),
    notes: z.string().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Fiche partenaire invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const id = `${parsed.data.kind === 'CUSTOMER' ? 'cus' : 'sup'}-${crypto.randomUUID().slice(0, 8)}`;
  const companySuffix = companyId === 'default' ? '' : `-${companyId.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase()}`;
  let count = Number((db.prepare('SELECT COUNT(*) AS cnt FROM partners WHERE company_id = ? AND kind = ?').get(companyId, parsed.data.kind) as { cnt: number }).cnt) + 1;
  let code = '';
  do {
    code = `${parsed.data.kind === 'CUSTOMER' ? 'CL' : 'FR'}${companySuffix}-${String(count).padStart(3, '0')}`;
    count += 1;
  } while (db.prepare('SELECT 1 FROM partners WHERE company_id = ? AND code = ?').get(companyId, code));
  db.prepare(
    `INSERT INTO partners (id, company_id, kind, code, name, sector, contact_name, email, phone, address, tax_id, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    companyId,
    parsed.data.kind,
    code,
    parsed.data.name.trim(),
    parsed.data.sector?.trim() || '',
    parsed.data.contactName?.trim() || '',
    parsed.data.email?.trim() || '',
    parsed.data.phone?.trim() || '',
    parsed.data.address?.trim() || '',
    parsed.data.taxId?.trim() || '',
    parsed.data.notes?.trim() || '',
    new Date().toISOString()
  );
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PARTNER_CREATED', 'partner', id, `Création ${parsed.data.kind === 'CUSTOMER' ? 'client' : 'fournisseur'} ${parsed.data.name.trim()}.`, { companyId, sessionId: req.auth?.sessionId });
  res.status(201).json({ id, code });
});

coreRouter.patch('/partners/:id', requirePermission('crm', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const schema = z.object({
    name: z.string().min(2).max(120).optional(),
    sector: z.string().max(80).optional(),
    contactName: z.string().max(80).optional(),
    email: z.string().email().optional().or(z.literal('')),
    phone: z.string().max(40).optional(),
    address: z.string().max(200).optional(),
    taxId: z.string().max(60).optional(),
    notes: z.string().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Mise à jour partenaire invalide.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM partners WHERE id = ? AND company_id = ?').get(id, companyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Partenaire introuvable.' });
    return;
  }
  const d = parsed.data;
  const nextName = d.name?.trim() ?? String(existing.name);
  db.prepare(
    `UPDATE partners
     SET name = ?, sector = ?, contact_name = ?, email = ?, phone = ?, address = ?, tax_id = ?, notes = ?
     WHERE id = ? AND company_id = ?`
  ).run(
    nextName,
    d.sector?.trim() ?? String(existing.sector),
    d.contactName?.trim() ?? String(existing.contact_name),
    d.email?.trim() ?? String(existing.email),
    d.phone?.trim() ?? String(existing.phone),
    d.address?.trim() ?? String(existing.address),
    d.taxId?.trim() ?? String(existing.tax_id),
    d.notes?.trim() ?? String(existing.notes),
    id,
    companyId
  );
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PARTNER_UPDATED', 'partner', id, `Mise à jour de ${nextName} (${String(existing.code)}).`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ ok: true, id });
});

coreRouter.delete('/partners/:id', requirePermission('crm', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const existing = db.prepare('SELECT id, code, name, kind FROM partners WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; code: string; name: string; kind: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Partenaire introuvable.' });
    return;
  }
  const projCount = Number((db.prepare('SELECT COUNT(*) AS cnt FROM projects WHERE company_id = ? AND customer_id = ?').get(companyId, id) as { cnt: number }).cnt);
  const invCount = Number((db.prepare('SELECT COUNT(*) AS cnt FROM invoices WHERE company_id = ? AND customer_id = ?').get(companyId, id) as { cnt: number }).cnt);
  const poCount = Number((db.prepare('SELECT COUNT(*) AS cnt FROM purchase_orders WHERE company_id = ? AND supplier_id = ?').get(companyId, id) as { cnt: number }).cnt);
  if (projCount > 0 || invCount > 0 || poCount > 0) {
    res.status(409).json({
      error: `Impossible de supprimer « ${existing.name} » : lié à des chantiers, factures ou bons de commande existants.`,
    });
    return;
  }
  db.prepare('DELETE FROM partners WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PARTNER_DELETED', 'partner', id, `Suppression ${existing.kind === 'CUSTOMER' ? 'client' : 'fournisseur'} ${existing.name} (${existing.code}).`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ deleted: true, id });
});

// --- PLANNING & TASKS ---
coreRouter.get('/tasks', requirePermission('planning', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const rows = db
    .prepare(
      `SELECT t.*, p.name AS project_name, u.full_name AS assignee_name,
        (SELECT COUNT(*) FROM task_comments tc WHERE tc.task_id = t.id) AS comments_count
       FROM tasks t
       LEFT JOIN projects p ON p.id = t.project_id AND p.company_id = t.company_id
       JOIN users u ON u.id = t.assignee_id
       WHERE t.company_id = ?
       ORDER BY t.due_date ASC`
    )
    .all(companyId);
  res.json(
    rows.map((t) => ({
      id: String(t.id),
      title: String(t.title),
      description: String(t.description || ''),
      projectId: t.project_id ? String(t.project_id) : null,
      projectName: t.project_name ? String(t.project_name) : null,
      assigneeId: String(t.assignee_id),
      assigneeName: String(t.assignee_name),
      priority: String(t.priority),
      status: String(t.status) as TaskStatus,
      dueDate: String(t.due_date),
      blockerReason: t.blocker_reason ? String(t.blocker_reason) : null,
      commentsCount: Number(t.comments_count),
      updatedAt: String(t.updated_at),
      syncState: 'SYNCED',
    }))
  );
});

coreRouter.post('/tasks', requirePermission('planning', 'create'), (req, res) => {
  runIdempotent(req, res, () => {
    const schema = z.object({
      title: z.string().min(2).max(160),
      description: z.string().max(600).optional(),
      projectId: z.string().nullable().optional(),
      assigneeId: z.string().min(1),
      priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
      dueDate: z.string().min(8),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return { status: 400, body: { error: parsed.error.issues[0]?.message || 'Tâche invalide.' } };
    }
    const db = getDb();
    const companyId = getActiveCompanyId(req);
    if (parsed.data.projectId) {
      const pr = db.prepare('SELECT id FROM projects WHERE id = ? AND company_id = ?').get(parsed.data.projectId, companyId);
      if (!pr) return { status: 404, body: { error: 'Chantier introuvable dans cette société.' } };
    }
    const id = `tsk-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO tasks (id, company_id, title, description, project_id, assignee_id, priority, status, due_date, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'TODO', ?, ?)`
    ).run(id, companyId, parsed.data.title.trim(), parsed.data.description?.trim() || '', parsed.data.projectId || null, parsed.data.assigneeId, parsed.data.priority, parsed.data.dueDate, now);

    createNotification({
      dedupeKey: `TASK_ASSIGNED:${id}:${parsed.data.assigneeId}`,
      title: `Tâche assignée : ${parsed.data.title.trim()}`,
      summary: `Échéance prévue le ${parsed.data.dueDate}.`,
      priority: parsed.data.priority,
      linkedModule: 'planning',
      linkedId: id,
    });
    logAudit(req.auth!.user.fullName, req.auth!.user.role, 'TASK_CREATED', 'task', id, `Création de la tâche « ${parsed.data.title.trim()} ».`, { companyId, sessionId: req.auth?.sessionId });
    return { status: 201, body: { id, syncState: 'SYNCED' } };
  });
});

coreRouter.patch('/tasks/:id', requirePermission('planning', 'edit'), (req, res) => {
  runIdempotent(req, res, () => {
    const id = String(req.params.id);
    const companyId = getActiveCompanyId(req);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND company_id = ?').get(id, companyId) as Record<string, unknown> | undefined;
    if (!existing) return { status: 404, body: { error: 'Tâche introuvable.' } };

    const nextStatus = (req.body?.status ? String(req.body.status) : String(existing.status)) as TaskStatus;
    if (!canTransitionTask(String(existing.status) as TaskStatus, nextStatus)) {
      return { status: 409, body: { error: `Transition de tâche invalide : ${String(existing.status)} → ${nextStatus}.` } };
    }
    const blockerReason =
      nextStatus === 'BLOCKED'
        ? String(req.body?.blockerReason || existing.blocker_reason || 'Blocage signalé sur le terrain.').slice(0, 300)
        : null;
    const currentVersion = Number(existing.version ?? 1);
    const expectedVersion = req.body?.expectedVersion !== undefined ? Number(req.body.expectedVersion) : undefined;
    if (expectedVersion !== undefined && !Number.isNaN(expectedVersion) && expectedVersion !== currentVersion && nextStatus !== String(existing.status)) {
      return {
        status: 409,
        body: {
          error: 'Conflit de version : cette tâche a été modifiée sur un autre appareil.',
          serverRecord: {
            id,
            title: String(existing.title),
            status: String(existing.status),
            blockerReason: existing.blocker_reason ? String(existing.blocker_reason) : null,
            version: currentVersion,
          },
        },
      };
    }
    const nextVersion = currentVersion + 1;
    const now = new Date().toISOString();
    db.prepare('UPDATE tasks SET status = ?, blocker_reason = ?, version = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(nextStatus, blockerReason, nextVersion, now, id, companyId);
    logAudit(req.auth!.user.fullName, req.auth!.user.role, 'TASK_UPDATED', 'task', id, `Tâche « ${String(existing.title)} » passée à ${nextStatus}.`, { companyId, sessionId: req.auth?.sessionId });
    return { status: 200, body: { ok: true, id, status: nextStatus, blockerReason, version: nextVersion, updatedAt: now, syncState: 'SYNCED' } };
  });
});

coreRouter.get('/tasks/:id/comments', requirePermission('planning', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const owned = db.prepare('SELECT id FROM tasks WHERE id = ? AND company_id = ?').get(String(req.params.id), companyId);
  if (!owned) {
    res.status(404).json({ error: 'Tâche introuvable.' });
    return;
  }
  const rows = db.prepare('SELECT * FROM task_comments WHERE task_id = ? ORDER BY created_at ASC').all(String(req.params.id));
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      taskId: String(r.task_id),
      authorName: String(r.author_name),
      body: String(r.body),
      createdAt: String(r.created_at),
    }))
  );
});

coreRouter.post('/tasks/:id/comments', requirePermission('planning', 'edit'), (req, res) => {
  runIdempotent(req, res, () => {
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!body) return { status: 400, body: { error: 'Commentaire vide.' } };
    const db = getDb();
    const companyId = getActiveCompanyId(req);
    const owned = db.prepare('SELECT id FROM tasks WHERE id = ? AND company_id = ?').get(String(req.params.id), companyId);
    if (!owned) return { status: 404, body: { error: 'Tâche introuvable.' } };
    const id = `tc-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare('INSERT INTO task_comments (id, task_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      String(req.params.id),
      req.auth!.user.fullName,
      body.slice(0, 500),
      now
    );
    return { status: 201, body: { id, authorName: req.auth!.user.fullName, body, createdAt: now } };
  });
});

coreRouter.delete('/tasks/:id', requirePermission('planning', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const existing = db.prepare('SELECT id, title FROM tasks WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; title: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Tâche introuvable.' });
    return;
  }
  db.prepare('DELETE FROM tasks WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'TASK_DELETED', 'task', id, `Suppression de la tâche « ${existing.title} ».`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ deleted: true, id });
});

// --- CALENDAR ---
coreRouter.get('/calendar', requirePermission('calendar', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const rows = db
    .prepare(
      `SELECT e.*, p.name AS project_name FROM calendar_events e LEFT JOIN projects p ON p.id = e.project_id AND p.company_id = e.company_id WHERE e.company_id = ? ORDER BY e.start_at ASC`
    )
    .all(companyId);
  res.json(
    rows.map((e) => ({
      id: String(e.id),
      title: String(e.title),
      description: String(e.description || ''),
      startAt: String(e.start_at),
      endAt: String(e.end_at),
      location: String(e.location || ''),
      projectId: e.project_id ? String(e.project_id) : null,
      projectName: e.project_name ? String(e.project_name) : null,
      participants: String(e.participants || ''),
      reminderMinutes: Number(e.reminder_minutes),
      createdBy: String(e.created_by),
      syncState: 'SYNCED',
    }))
  );
});

coreRouter.post('/calendar', requirePermission('calendar', 'create'), (req, res) => {
  runIdempotent(req, res, () => {
    const schema = z.object({
      title: z.string().min(2).max(160),
      description: z.string().max(400).optional(),
      startAt: z.string().min(10),
      endAt: z.string().min(10).optional(),
      location: z.string().max(160).optional(),
      projectId: z.string().nullable().optional(),
      participants: z.string().max(240).optional(),
      reminderMinutes: z.number().int().min(0).max(1440).default(30),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return { status: 400, body: { error: parsed.error.issues[0]?.message || 'Événement invalide.' } };
    const db = getDb();
    const companyId = getActiveCompanyId(req);
    const id = `ev-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO calendar_events (id, company_id, title, description, start_at, end_at, location, project_id, participants, reminder_minutes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      companyId,
      parsed.data.title.trim(),
      parsed.data.description?.trim() || '',
      parsed.data.startAt,
      parsed.data.endAt || parsed.data.startAt,
      parsed.data.location?.trim() || '',
      parsed.data.projectId || null,
      parsed.data.participants?.trim() || req.auth!.user.fullName,
      parsed.data.reminderMinutes,
      req.auth!.user.fullName
    );
    logAudit(req.auth!.user.fullName, req.auth!.user.role, 'EVENT_CREATED', 'calendar', id, `Événement planifié : ${parsed.data.title.trim()}.`, { companyId, sessionId: req.auth?.sessionId });
    return { status: 201, body: { id, title: parsed.data.title.trim(), startAt: parsed.data.startAt, syncState: 'SYNCED' } };
  });
});

coreRouter.delete('/calendar/:id', requirePermission('calendar', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const existing = db.prepare('SELECT id, title FROM calendar_events WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; title: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Événement introuvable.' });
    return;
  }
  db.prepare('DELETE FROM calendar_events WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'EVENT_DELETED', 'calendar', id, `Suppression de l’événement « ${existing.title} ».`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ deleted: true, id });
});

// --- NOTES ---
coreRouter.get('/notes', requirePermission('notes', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const rows = db
    .prepare("SELECT * FROM notes WHERE company_id = ? AND (visibility = 'SHARED' OR author_id = ?) ORDER BY updated_at DESC")
    .all(companyId, req.auth!.user.id);
  res.json(
    rows.map((n) => ({
      id: String(n.id),
      title: String(n.title),
      body: String(n.body),
      visibility: String(n.visibility),
      linkedType: String(n.linked_type),
      linkedId: n.linked_id ? String(n.linked_id) : null,
      linkedLabel: n.linked_label ? String(n.linked_label) : null,
      imageUrl: n.image_url ? String(n.image_url) : null,
      authorId: String(n.author_id),
      authorName: String(n.author_name),
      updatedAt: String(n.updated_at),
      syncState: 'SYNCED',
    }))
  );
});

coreRouter.post('/notes', requirePermission('notes', 'create'), (req, res) => {
  runIdempotent(req, res, () => {
    const schema = z.object({
      title: z.string().min(2).max(120),
      body: z.string().min(1).max(2000),
      visibility: z.enum(['PRIVATE', 'SHARED']).default('SHARED'),
      linkedType: z.enum(['PROJECT', 'TASK', 'CUSTOMER', 'ASSET', 'NONE']).default('NONE'),
      linkedId: z.string().nullable().optional(),
      linkedLabel: z.string().max(120).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return { status: 400, body: { error: parsed.error.issues[0]?.message || 'Note invalide.' } };
    const db = getDb();
    const companyId = getActiveCompanyId(req);
    const id = `note-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO notes (id, company_id, title, body, visibility, linked_type, linked_id, linked_label, author_id, author_name, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      companyId,
      parsed.data.title.trim(),
      parsed.data.body.trim(),
      parsed.data.visibility,
      parsed.data.linkedType,
      parsed.data.linkedId || null,
      parsed.data.linkedLabel || null,
      req.auth!.user.id,
      req.auth!.user.fullName,
      now
    );
    return { status: 201, body: { id, title: parsed.data.title.trim(), updatedAt: now, syncState: 'SYNCED' } };
  });
});

coreRouter.delete('/notes/:id', requirePermission('notes', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const existing = db.prepare('SELECT id, title, author_id FROM notes WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; title: string; author_id: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Note introuvable.' });
    return;
  }
  const role = req.auth!.user.role;
  if (existing.author_id !== req.auth!.user.id && role !== 'OWNER' && role !== 'ADMIN') {
    res.status(403).json({ error: 'Vous ne pouvez supprimer que vos propres notes.' });
    return;
  }
  db.prepare('DELETE FROM notes WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, role, 'NOTE_DELETED', 'note', id, `Suppression de la note « ${existing.title} ».`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ deleted: true, id });
});

// Directory lookup (safe fields only — strictly scoped to active company)
coreRouter.get('/directory', (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const rows = db
    .prepare(
      `SELECT u.id, u.full_name, u.role, u.title, u.avatar_initials
       FROM users u
       JOIN company_memberships m ON m.user_id = u.id
       WHERE u.is_active = 1 AND m.company_id = ?
       ORDER BY u.full_name ASC`
    )
    .all(companyId);
  res.json(
    rows.map((u) => ({
      id: String(u.id),
      fullName: String(u.full_name),
      role: String(u.role),
      title: String(u.title),
      avatarInitials: String(u.avatar_initials),
    }))
  );
});
