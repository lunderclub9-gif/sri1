import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { createNotification, getDb, logAudit, recalculateProjectActualCost } from '../db';
import { getActiveCompanyId, requireAuth, requirePermission } from '../auth';
import { runMonitoringChecks } from '../monitor';
import { computeInvoiceTotals, computeLineAmounts, resolvePaymentStatus } from '../../src/domain/finance';
import { hasPermission } from '../../src/domain/rbac';
import { classifyNotificationCategory, normalizeIntervals, shouldNotifyForPreferences } from '../../src/domain/reminders';
import type { NotificationCategory, PriorityLevel } from '../../src/types/domain';

export const operationsRouter = Router();
operationsRouter.use(requireAuth);

function getScopedIdempotencyKey(req: { headers: Record<string, unknown> }, endpoint: string): string | null {
  const raw = req.headers['idempotency-key'];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return `${endpoint}:${trimmed}`.slice(0, 200);
}

function findIdempotentReplay(db: ReturnType<typeof getDb>, scopedKey: string, userId: string): { statusCode: number; body: Record<string, unknown> } | null {
  const row = db
    .prepare('SELECT user_id, status_code, response_json FROM sync_operations WHERE idempotency_key = ?')
    .get(scopedKey) as { user_id: string; status_code: number; response_json: string } | undefined;
  if (!row || row.user_id !== userId) return null;
  try {
    return { statusCode: Number(row.status_code), body: JSON.parse(row.response_json) as Record<string, unknown> };
  } catch {
    return null;
  }
}

function saveIdempotentResult(
  db: ReturnType<typeof getDb>,
  scopedKey: string,
  userId: string,
  endpoint: string,
  method: string,
  statusCode: number,
  body: Record<string, unknown>
): void {
  db.prepare(
    `INSERT OR IGNORE INTO sync_operations (idempotency_key, user_id, endpoint, method, status_code, response_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(scopedKey, userId, endpoint, method, statusCode, JSON.stringify(body), new Date().toISOString());
}

// --- FINANCE (Strict server-side integer HT/TVA/TTC math) ---
operationsRouter.get('/finance/summary', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const invRows = db
    .prepare(
      `SELECT i.*, c.name AS customer_name, p.name AS project_name
       FROM invoices i
       JOIN partners c ON c.id = i.customer_id
       LEFT JOIN projects p ON p.id = i.project_id
       WHERE i.company_id = ?
       ORDER BY i.issue_date DESC`
    )
    .all(companyId);

  const lineStmt = db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ?');
  const invoices = invRows.map((i) => ({
    id: String(i.id),
    type: String(i.type),
    number: String(i.number),
    customerId: String(i.customer_id),
    customerName: String(i.customer_name),
    projectId: i.project_id ? String(i.project_id) : null,
    projectName: i.project_name ? String(i.project_name) : null,
    status: String(i.status),
    issueDate: String(i.issue_date),
    dueDate: String(i.due_date),
    currency: String(i.currency),
    totalHtMinor: Number(i.total_ht_minor),
    totalTvaMinor: Number(i.total_tva_minor),
    totalTtcMinor: Number(i.total_ttc_minor),
    paidMinor: Number(i.paid_minor),
    notes: String(i.notes || ''),
    updatedAt: String(i.updated_at),
    lines: lineStmt.all(String(i.id)).map((l) => ({
      id: String(l.id),
      description: String(l.description),
      quantity: Number(l.quantity),
      unit: String(l.unit),
      unitPriceMinor: Number(l.unit_price_minor),
      tvaRateBps: Number(l.tva_rate_bps),
      lineHtMinor: Number(l.line_ht_minor),
      lineTvaMinor: Number(l.line_tva_minor),
      lineTtcMinor: Number(l.line_ttc_minor),
    })),
  }));

  const payments = db
    .prepare(
      `SELECT py.*, i.number AS invoice_number FROM payments py JOIN invoices i ON i.id = py.invoice_id WHERE py.company_id = ? ORDER BY py.payment_date DESC`
    )
    .all(companyId)
    .map((p) => ({
      id: String(p.id),
      invoiceId: String(p.invoice_id),
      invoiceNumber: String(p.invoice_number),
      amountMinor: Number(p.amount_minor),
      paymentDate: String(p.payment_date),
      method: String(p.method),
      accountId: String(p.account_id),
      reference: String(p.reference || ''),
      notes: String(p.notes || ''),
      createdBy: String(p.created_by),
      createdAt: String(p.created_at),
    }));

  const expenses = db
    .prepare(
      `SELECT e.*, p.name AS project_name FROM expenses e LEFT JOIN projects p ON p.id = e.project_id WHERE e.company_id = ? ORDER BY e.expense_date DESC`
    )
    .all(companyId)
    .map((e) => ({
      id: String(e.id),
      reference: String(e.reference),
      category: String(e.category),
      description: String(e.description),
      projectId: e.project_id ? String(e.project_id) : null,
      projectName: e.project_name ? String(e.project_name) : null,
      supplierId: e.supplier_id ? String(e.supplier_id) : null,
      amountHtMinor: Number(e.amount_ht_minor),
      tvaRateBps: Number(e.tva_rate_bps),
      amountTvaMinor: Number(e.amount_tva_minor),
      amountTtcMinor: Number(e.amount_ttc_minor),
      expenseDate: String(e.expense_date),
      status: String(e.status),
      paidMinor: Number(e.paid_minor ?? 0),
      createdBy: String(e.created_by),
    }));

  const accounts = db.prepare('SELECT * FROM bank_accounts WHERE company_id = ? ORDER BY kind ASC, name ASC').all(companyId).map((a) => ({
    id: String(a.id),
    name: String(a.name),
    kind: String(a.kind),
    iban: String(a.iban),
    currency: String(a.currency),
    balanceMinor: Number(a.balance_minor),
  }));

  res.json({ invoices, payments, expenses, accounts });
});

operationsRouter.post('/finance/accounts', requirePermission('finance', 'create'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2, 'Nom du compte requis.').max(100),
    kind: z.enum(['BANK', 'CASH']),
    iban: z.string().trim().max(64).optional().default(''),
    currency: z.string().trim().min(3).max(6).optional().default('DZD'),
    balanceMinor: z.number().int().min(0).optional().default(0),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Compte invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const id = `acc-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO bank_accounts (id, name, kind, iban, currency, balance_minor, company_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, parsed.data.name, parsed.data.kind, parsed.data.iban, parsed.data.currency.toUpperCase(), parsed.data.balanceMinor, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'ACCOUNT_CREATED', 'finance', id, `Création du compte ${parsed.data.name} (${parsed.data.kind}).`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  res.status(201).json({ id, ...parsed.data });
});

operationsRouter.delete('/finance/accounts/:id', requirePermission('finance', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT id, name FROM bank_accounts WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Compte introuvable.' });
    return;
  }
  const customerPayments = Number((db.prepare('SELECT COUNT(*) AS cnt FROM payments WHERE account_id = ? AND company_id = ?').get(id, companyId) as { cnt: number }).cnt);
  const supplierPayments = Number((db.prepare('SELECT COUNT(*) AS cnt FROM supplier_payments WHERE account_id = ? AND company_id = ?').get(id, companyId) as { cnt: number }).cnt);
  const payrollPayments = Number((db.prepare('SELECT COUNT(*) AS cnt FROM payroll_payments WHERE account_id = ? AND company_id = ?').get(id, companyId) as { cnt: number }).cnt);
  const payCount = customerPayments + supplierPayments + payrollPayments;
  if (payCount > 0) {
    res.status(409).json({
      error: `Impossible de supprimer « ${existing.name} » : ${payCount} paiement(s) client, fournisseur ou paie y sont rattaché(s).`,
    });
    return;
  }
  db.prepare('DELETE FROM bank_accounts WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'ACCOUNT_DELETED', 'finance', id, `Suppression du compte ${existing.name}.`);
  res.json({ deleted: true, id });
});

operationsRouter.post('/finance/invoices', requirePermission('finance', 'create'), (req, res) => {
  const schema = z.object({
    type: z.enum(['QUOTE', 'INVOICE']),
    customerId: z.string().min(1),
    projectId: z.string().nullable().optional(),
    issueDate: z.string().min(8),
    dueDate: z.string().min(8),
    notes: z.string().max(500).optional(),
    lines: z
      .array(
        z.object({
          description: z.string().min(2).max(200),
          quantity: z.number().positive(),
          unit: z.string().max(20).default('m²'),
          unitPriceMinor: z.number().int().min(0),
          tvaRateBps: z.number().int().min(0).max(10000),
        })
      )
      .min(1, 'Ajoutez au moins une ligne.'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Facture/Devis invalide.' });
    return;
  }

  // Server computes exact HT / TVA / TTC — never trusts client totals
  const computed = computeInvoiceTotals(parsed.data.lines);
  const db = getDb();
  const id = `inv-${crypto.randomUUID().slice(0, 8)}`;
  const year = new Date().getUTCFullYear();
  const prefix = parsed.data.type === 'QUOTE' ? 'DEV' : 'FAC';
  const now = new Date().toISOString();
  let number = '';

  const companyId = getActiveCompanyId(req);
  const companyCustomer = db.prepare('SELECT id FROM partners WHERE id = ? AND company_id = ?').get(parsed.data.customerId, companyId);
  if (!companyCustomer) {
    res.status(404).json({ error: 'Client introuvable dans cette entreprise.' });
    return;
  }
  if (parsed.data.projectId) {
    const companyProject = db.prepare('SELECT id FROM projects WHERE id = ? AND company_id = ?').get(parsed.data.projectId, companyId);
    if (!companyProject) {
      res.status(404).json({ error: 'Chantier introuvable dans cette entreprise.' });
      return;
    }
  }
  const companyRow = db.prepare('SELECT currency, invoice_prefix, quote_prefix FROM companies WHERE id = ?').get(companyId) as
    | { currency?: string; invoice_prefix?: string; quote_prefix?: string }
    | undefined;
  const activeCurrency = (companyRow?.currency || 'DZD').toUpperCase();
  const activePrefix = parsed.data.type === 'QUOTE' ? (companyRow?.quote_prefix || 'DEV') : (companyRow?.invoice_prefix || 'FAC');
  db.exec('BEGIN IMMEDIATE;');
  try {
    let seq = Number((db.prepare('SELECT COUNT(*) AS cnt FROM invoices WHERE type = ? AND company_id = ?').get(parsed.data.type, companyId) as { cnt: number }).cnt) + 1;
    do {
      number = companyId === 'default'
        ? `${activePrefix}-${year}-${String(seq).padStart(3, '0')}`
        : `${activePrefix}-${companyId.slice(0, 4).toUpperCase()}-${year}-${String(seq).padStart(3, '0')}`;
      seq += 1;
    } while (db.prepare('SELECT 1 FROM invoices WHERE company_id = ? AND number = ?').get(companyId, number));

    db.prepare(
      `INSERT INTO invoices (id, type, number, customer_id, project_id, status, issue_date, due_date, currency, total_ht_minor, total_tva_minor, total_ttc_minor, paid_minor, notes, company_id, updated_at)
       VALUES (?, ?, ?, ?, ?, 'SENT', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    ).run(id, parsed.data.type, number, parsed.data.customerId, parsed.data.projectId || null, parsed.data.issueDate, parsed.data.dueDate, activeCurrency, computed.totalHtMinor, computed.totalTvaMinor, computed.totalTtcMinor, parsed.data.notes?.trim() || '', companyId, now);

    const insLine = db.prepare(
      `INSERT INTO invoice_lines (id, invoice_id, description, quantity, unit, unit_price_minor, tva_rate_bps, line_ht_minor, line_tva_minor, line_ttc_minor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const line of computed.lines) {
      insLine.run(`il-${crypto.randomUUID().slice(0, 8)}`, id, line.description, line.quantity, line.unit, line.unitPriceMinor, line.tvaRateBps, line.lineHtMinor, line.lineTvaMinor, line.lineTtcMinor);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur création pièce:', err instanceof Error ? err.message : err);
    res.status(400).json({ error: 'Impossible de créer la pièce comptable. Vérifiez les données saisies.' });
    return;
  }

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'INVOICE_CREATED',
    'finance',
    id,
    `Création ${number} — TTC ${(computed.totalTtcMinor / 100).toFixed(2)} DA.`,
    { companyId, sessionId: req.auth!.sessionId }
  );
  if (parsed.data.type === 'INVOICE') runMonitoringChecks();
  res.status(201).json({ id, number, ...computed });
});

operationsRouter.post('/finance/invoices/:id/convert', requirePermission('finance', 'create'), (req, res) => {
  const schema = z.object({
    target: z.enum(['INVOICE', 'PROJECT']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Cible de conversion invalide.' });
    return;
  }
  if (parsed.data.target === 'PROJECT' && !hasPermission(req.auth!.user.role, 'projects', 'create')) {
    res.status(403).json({ error: 'Permission insuffisante pour créer un chantier.' });
    return;
  }

  const quoteId = String(req.params.id);
  const db = getDb();
  const now = new Date().toISOString();
  const todayIso = now.slice(0, 10);
  const dueDateIso = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const year = new Date().getUTCFullYear();

  const companyId = getActiveCompanyId(req);
  const companyMeta = db.prepare('SELECT currency, invoice_prefix FROM companies WHERE id = ?').get(companyId) as
    | { currency?: string; invoice_prefix?: string }
    | undefined;
  const activeCurrency = (companyMeta?.currency || 'DZD').toUpperCase();
  const invPrefix = companyMeta?.invoice_prefix || 'FAC';
  let responsePayload: Record<string, unknown> | null = null;
  let auditSummary = '';

  db.exec('BEGIN IMMEDIATE;');
  try {
    const quote = db.prepare('SELECT * FROM invoices WHERE id = ? AND company_id = ?').get(quoteId, companyId) as Record<string, unknown> | undefined;
    if (!quote) {
      db.exec('ROLLBACK;');
      res.status(404).json({ error: 'Devis introuvable.' });
      return;
    }
    if (String(quote.type) !== 'QUOTE') {
      db.exec('ROLLBACK;');
      res.status(400).json({ error: 'Seul un devis peut être converti.' });
      return;
    }
    if (String(quote.status) === 'CONVERTED') {
      db.exec('ROLLBACK;');
      res.status(409).json({ error: 'Ce devis a déjà été converti.' });
      return;
    }
    if (String(quote.status) === 'CANCELLED') {
      db.exec('ROLLBACK;');
      res.status(400).json({ error: 'Impossible de convertir un devis annulé.' });
      return;
    }

    if (parsed.data.target === 'INVOICE') {
      const linesRaw = db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ?').all(quoteId) as Array<Record<string, unknown>>;
      if (linesRaw.length === 0) {
        db.exec('ROLLBACK;');
        res.status(400).json({ error: 'Le devis ne contient aucune ligne à facturer.' });
        return;
      }
      const computed = computeInvoiceTotals(
        linesRaw.map((l) => ({
          description: String(l.description),
          quantity: Number(l.quantity),
          unit: String(l.unit),
          unitPriceMinor: Number(l.unit_price_minor),
          tvaRateBps: Number(l.tva_rate_bps),
        }))
      );
      const newInvId = `inv-${crypto.randomUUID().slice(0, 8)}`;
      let seq = Number((db.prepare("SELECT COUNT(*) AS cnt FROM invoices WHERE type = 'INVOICE' AND company_id = ?").get(companyId) as { cnt: number }).cnt) + 1;
      let invNumber = '';
      do {
        invNumber = companyId === 'default'
          ? `${invPrefix}-${year}-${String(seq).padStart(3, '0')}`
          : `${invPrefix}-${companyId.slice(0, 4).toUpperCase()}-${year}-${String(seq).padStart(3, '0')}`;
        seq += 1;
      } while (db.prepare('SELECT 1 FROM invoices WHERE company_id = ? AND number = ?').get(companyId, invNumber));

      const noteText = [String(quote.notes || '').trim(), `Converti depuis le devis ${String(quote.number)}`]
        .filter(Boolean)
        .join(' · ');

      db.prepare(
        `INSERT INTO invoices (id, type, number, customer_id, project_id, status, issue_date, due_date, currency, total_ht_minor, total_tva_minor, total_ttc_minor, paid_minor, notes, company_id, updated_at)
         VALUES (?, 'INVOICE', ?, ?, ?, 'SENT', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      ).run(
        newInvId,
        invNumber,
        String(quote.customer_id),
        quote.project_id ? String(quote.project_id) : null,
        todayIso,
        dueDateIso,
        activeCurrency,
        computed.totalHtMinor,
        computed.totalTvaMinor,
        computed.totalTtcMinor,
        noteText,
        companyId,
        now
      );

      const insLine = db.prepare(
        `INSERT INTO invoice_lines (id, invoice_id, description, quantity, unit, unit_price_minor, tva_rate_bps, line_ht_minor, line_tva_minor, line_ttc_minor)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const line of computed.lines) {
        insLine.run(`il-${crypto.randomUUID().slice(0, 8)}`, newInvId, line.description, line.quantity, line.unit, line.unitPriceMinor, line.tvaRateBps, line.lineHtMinor, line.lineTvaMinor, line.lineTtcMinor);
      }
      db.prepare("UPDATE invoices SET status = 'CONVERTED', updated_at = ? WHERE id = ? AND company_id = ?").run(now, quoteId, companyId);

      responsePayload = { target: 'INVOICE', id: newInvId, number: invNumber, quoteId, quoteNumber: String(quote.number), ...computed };
      auditSummary = `Devis ${String(quote.number)} converti en facture ${invNumber} (${(computed.totalTtcMinor / 100).toFixed(2)} ${activeCurrency} TTC).`;
    } else {
      const customer = db.prepare('SELECT id, name, address FROM partners WHERE id = ? AND company_id = ?').get(String(quote.customer_id), companyId) as
        | { id: string; name: string; address: string }
        | undefined;
      if (!customer) {
        db.exec('ROLLBACK;');
        res.status(400).json({ error: 'Client du devis introuvable.' });
        return;
      }
      const newProjectId = `prj-${crypto.randomUUID().slice(0, 8)}`;
      let seq = Number((db.prepare('SELECT COUNT(*) AS cnt FROM projects WHERE company_id = ?').get(companyId) as { cnt: number }).cnt) + 1;
      let reference = '';
      do {
        reference = companyId === 'default'
          ? `CH-${year}-${String(seq).padStart(3, '0')}`
          : `CH-${companyId.slice(0, 4).toUpperCase()}-${year}-${String(seq).padStart(3, '0')}`;
        seq += 1;
      } while (db.prepare('SELECT 1 FROM projects WHERE company_id = ? AND reference = ?').get(companyId, reference));

      const allLines = db
        .prepare('SELECT description, quantity, unit, line_ht_minor FROM invoice_lines WHERE invoice_id = ? ORDER BY rowid ASC')
        .all(quoteId) as Array<{ description: string; quantity: number; unit: string; line_ht_minor: number }>;

      const isSurfaceUnit = (u: string): boolean => {
        const norm = u.trim().toLowerCase().replace(/²/g, '2').replace(/\^2/g, '2').replace(/\s+/g, '');
        return norm === 'm2' || norm === 'sqm' || norm === 'metrecarre' || norm === 'mètrecarre' || norm === 'mètrecarré';
      };
      const surfaceLines = allLines.filter((l) => isSurfaceUnit(String(l.unit || '')));
      const singleSurfaceQuantity = surfaceLines.length === 1 ? Math.max(0, Number(surfaceLines[0].quantity) || 0) : 0;
      const derivedSurfaceM2 = singleSurfaceQuantity > 0 ? Math.round(singleSurfaceQuantity * 100) / 100 : 0;

      const customerAddr = customer.address?.trim() || '';
      const confirmationItems: string[] = ['budget prévisionnel', 'activités techniques', 'dates d’exécution'];
      if (surfaceLines.length !== 1 || derivedSurfaceM2 <= 0) {
        confirmationItems.push(
          surfaceLines.length > 1 ? 'surface (plusieurs lignes m² à vérifier)' : 'surface (m²)'
        );
      }
      if (!customerAddr) confirmationItems.push('adresse du chantier');

      const linesSummary = allLines.length
        ? `Lignes du devis :\n${allLines
            .map((l) => `- ${l.description} (${l.quantity} ${l.unit} — ${(Number(l.line_ht_minor) / 100).toFixed(2)} DA HT)`)
            .join('\n')}`
        : '';

      const projectName = `Chantier ${customer.name} (${String(quote.number)})`.slice(0, 120);
      const notes = [
        `Créé depuis le devis ${String(quote.number)} — BROUILLON À CONFIRMER`,
        `À confirmer : ${confirmationItems.join(', ')}.`,
        linesSummary,
        String(quote.notes || '').trim() ? `Notes devis : ${String(quote.notes).trim()}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      db.prepare(
        `INSERT INTO projects (id, reference, name, customer_id, site_address, substrate, surface_m2, manager_id, status, progress_percent, budget_minor, actual_cost_minor, revenue_minor, start_date, due_date, cover_image, notes, company_id, updated_at)
         VALUES (?, ?, ?, ?, ?, 'À confirmer', ?, ?, 'DRAFT', 0, 0, 0, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        newProjectId,
        reference,
        projectName,
        customer.id,
        customerAddr || 'Adresse à confirmer',
        derivedSurfaceM2,
        req.auth!.user.id,
        Number(quote.total_ht_minor),
        todayIso,
        dueDateIso,
        '/src/assets/images/site_epoxy_floor_1797956979166.jpg',
        notes,
        companyId,
        now
      );

      const defaultActivity = db
        .prepare('SELECT id FROM activities WHERE (company_id = ? OR company_id = \'default\') AND is_archived = 0 AND is_active = 1 ORDER BY sort_order ASC LIMIT 1')
        .get(companyId) as { id: string } | undefined;
      if (defaultActivity) {
        db.prepare(
          `INSERT INTO project_activities (id, project_id, activity_id, sequence_order, allocation_percent, surface_m2, estimated_cost_minor, actual_cost_minor, status)
           VALUES (?, ?, ?, 1, 100, ?, 0, 0, 'PENDING')`
        ).run(`pa-${crypto.randomUUID().slice(0, 8)}`, newProjectId, defaultActivity.id, derivedSurfaceM2);
        db.prepare(
          `INSERT INTO project_phases (id, project_id, activity_id, title, sequence_order, start_date, end_date, progress_percent, status)
           VALUES (?, ?, ?, 'Phase 1 — Validation & préparation (à confirmer)', 1, ?, ?, 0, 'TODO')`
        ).run(`ph-${crypto.randomUUID().slice(0, 8)}`, newProjectId, defaultActivity.id, todayIso, dueDateIso);
      }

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
        ).run(`ins-${crypto.randomUUID().slice(0, 8)}`, newProjectId, cat, label, req.auth!.user.fullName);
      }

      db.prepare("UPDATE invoices SET status = 'CONVERTED', project_id = COALESCE(project_id, ?), updated_at = ? WHERE id = ? AND company_id = ?").run(newProjectId, now, quoteId, companyId);

      responsePayload = {
        target: 'PROJECT',
        id: newProjectId,
        reference,
        status: 'DRAFT',
        surfaceM2: derivedSurfaceM2,
        surfaceLineCount: surfaceLines.length,
        surfaceRequiresConfirmation: surfaceLines.length !== 1 || derivedSurfaceM2 <= 0,
        lineCount: allLines.length,
        needsConfirmation: true,
        confirmationItems,
        quoteId,
        quoteNumber: String(quote.number),
      };
      auditSummary = `Devis ${String(quote.number)} converti en chantier brouillon ${reference} (${allLines.length} ligne(s), surface ${derivedSurfaceM2} m², éléments à confirmer).`;
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur conversion devis:', err instanceof Error ? err.message : err);
    res.status(400).json({ error: 'Impossible de convertir ce devis.' });
    return;
  }

  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'QUOTE_CONVERTED', 'finance', quoteId, auditSummary, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  if (parsed.data.target === 'INVOICE') runMonitoringChecks();
  res.status(201).json(responsePayload);
});

operationsRouter.post('/finance/payments', requirePermission('finance', 'create'), (req, res) => {
  const schema = z.object({
    invoiceId: z.string().min(1),
    amountMinor: z.number().int().positive('Le montant doit être positif.'),
    paymentDate: z.string().min(8),
    method: z.enum(['BANK_TRANSFER', 'CHECK', 'CASH', 'CARD']),
    accountId: z.string().min(1),
    reference: z.string().max(80).optional(),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Paiement invalide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const scopedKey = getScopedIdempotencyKey(req, '/api/finance/payments');
  if (scopedKey) {
    const replay = findIdempotentReplay(db, scopedKey, req.auth!.user.id);
    if (replay) {
      res.setHeader('X-Idempotent-Replay', 'true');
      res.status(replay.statusCode).json({ ...replay.body, duplicate: true });
      return;
    }
  }
  const id = `pay-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const todayIso = now.slice(0, 10);

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (scopedKey) {
      const replay = findIdempotentReplay(db, scopedKey, req.auth!.user.id);
      if (replay) {
        db.exec('ROLLBACK;');
        res.setHeader('X-Idempotent-Replay', 'true');
        res.status(replay.statusCode).json({ ...replay.body, duplicate: true });
        return;
      }
    }
    const inv = db
      .prepare('SELECT * FROM invoices WHERE id = ? AND company_id = ?')
      .get(parsed.data.invoiceId, companyId) as Record<string, unknown> | undefined;
    if (!inv) {
      db.exec('ROLLBACK;');
      res.status(404).json({ error: 'Facture introuvable.' });
      return;
    }
    const acc = db
      .prepare('SELECT id FROM bank_accounts WHERE id = ? AND company_id = ?')
      .get(parsed.data.accountId, companyId) as { id: string } | undefined;
    if (!acc) {
      db.exec('ROLLBACK;');
      res.status(404).json({ error: 'Compte bancaire ou caisse introuvable.' });
      return;
    }
    if (String(inv.type) !== 'INVOICE') {
      db.exec('ROLLBACK;');
      res.status(400).json({ error: 'Impossible d’enregistrer un paiement sur un devis. Convertissez-le d’abord en facture.' });
      return;
    }
    if (String(inv.status) === 'CANCELLED') {
      db.exec('ROLLBACK;');
      res.status(400).json({ error: 'Impossible d’enregistrer un paiement sur une facture annulée.' });
      return;
    }
    const remaining = Number(inv.total_ttc_minor) - Number(inv.paid_minor);
    if (parsed.data.amountMinor > remaining) {
      db.exec('ROLLBACK;');
      res.status(400).json({ error: 'Le montant dépasse le solde restant dû.' });
      return;
    }
    const newPaid = Number(inv.paid_minor) + parsed.data.amountMinor;
    const newStatus = resolvePaymentStatus(Number(inv.total_ttc_minor), newPaid, String(inv.due_date), todayIso);

    db.prepare(
      `INSERT INTO payments (id, invoice_id, amount_minor, payment_date, method, account_id, reference, notes, company_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, parsed.data.invoiceId, parsed.data.amountMinor, parsed.data.paymentDate, parsed.data.method, parsed.data.accountId, parsed.data.reference?.trim() || '', parsed.data.notes?.trim() || '', companyId, req.auth!.user.fullName, now);

    db.prepare('UPDATE invoices SET paid_minor = ?, status = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(newPaid, newStatus, now, parsed.data.invoiceId, companyId);
    db.prepare('UPDATE bank_accounts SET balance_minor = balance_minor + ? WHERE id = ? AND company_id = ?').run(parsed.data.amountMinor, parsed.data.accountId, companyId);
    if (scopedKey) {
      saveIdempotentResult(db, scopedKey, req.auth!.user.id, '/api/finance/payments', 'POST', 201, { id, status: newStatus, paidMinor: newPaid });
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur paiement:', err instanceof Error ? err.message : err);
    res.status(400).json({ error: 'Impossible d’enregistrer le paiement. Vérifiez le compte et les montants.' });
    return;
  }

  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PAYMENT_RECORDED', 'finance', id, `Encaissement de ${(parsed.data.amountMinor / 100).toFixed(2)} DA enregistré.`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  res.status(201).json({ id });
});

operationsRouter.get('/finance/supplier-balances', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const suppliers = db
    .prepare("SELECT id, name, contact_name, phone, email FROM partners WHERE company_id = ? AND kind IN ('SUPPLIER','BOTH') ORDER BY name ASC")
    .all(companyId) as Array<Record<string, unknown>>;

  const expRows = db
    .prepare(
      `SELECT id, reference, supplier_id, project_id, description, amount_ttc_minor, paid_minor, status, expense_date
       FROM expenses
       WHERE company_id = ? AND supplier_id IS NOT NULL AND status IN ('APPROVED','PAID')
       ORDER BY expense_date DESC`
    )
    .all(companyId) as Array<Record<string, unknown>>;

  const poRows = db
    .prepare(
      `SELECT id, number, supplier_id, project_id, expense_id, total_ttc_minor, paid_minor, status, order_date
       FROM purchase_orders
       WHERE company_id = ?
       ORDER BY order_date DESC`
    )
    .all(companyId) as Array<Record<string, unknown>>;

  const payRows = db
    .prepare(
      `SELECT sp.*, pa.name AS supplier_name, ba.name AS account_name
       FROM supplier_payments sp
       JOIN partners pa ON pa.id = sp.supplier_id
       JOIN bank_accounts ba ON ba.id = sp.account_id
       WHERE sp.company_id = ?
       ORDER BY sp.payment_date DESC, sp.created_at DESC`
    )
    .all(companyId) as Array<Record<string, unknown>>;

  const balances = suppliers.map((s) => {
    const sid = String(s.id);
    const sExpenses = expRows.filter((e) => String(e.supplier_id) === sid);
    const sPos = poRows.filter((p) => String(p.supplier_id) === sid);
    const sPayments = payRows.filter((py) => String(py.supplier_id) === sid);
    const expDueMinor = sExpenses.reduce((sum, e) => sum + Number(e.amount_ttc_minor || 0), 0);
    // Avoid double-counting POs that already generated a linked APPROVED/PAID expense.
    const linkedExpIds = new Set(sExpenses.map((e) => String(e.id)));
    const unlinkedReceivedPoMinor = sPos
      .filter((po) => String(po.status) === 'RECEIVED' && (!po.expense_id || !linkedExpIds.has(String(po.expense_id))))
      .reduce((sum, po) => sum + Number(po.total_ttc_minor || 0), 0);
    const totalInvoicedMinor = expDueMinor + unlinkedReceivedPoMinor;
    const totalPaidMinor = sPayments.reduce((sum, py) => sum + Number(py.amount_minor || 0), 0);
    return {
      supplierId: sid,
      supplierName: String(s.name),
      contactName: String(s.contact_name || ''),
      phone: String(s.phone || ''),
      email: String(s.email || ''),
      totalInvoicedMinor,
      totalPaidMinor,
      remainingDueMinor: Math.max(0, totalInvoicedMinor - totalPaidMinor),
      openExpenses: sExpenses
        .filter((e) => Number(e.paid_minor || 0) < Number(e.amount_ttc_minor || 0))
        .map((e) => ({
          id: String(e.id),
          reference: String(e.reference),
          description: String(e.description),
          totalTtcMinor: Number(e.amount_ttc_minor),
          paidMinor: Number(e.paid_minor || 0),
          remainingMinor: Math.max(0, Number(e.amount_ttc_minor) - Number(e.paid_minor || 0)),
          status: String(e.status),
        })),
      purchaseOrders: sPos.map((po) => ({
        id: String(po.id),
        number: String(po.number),
        expenseId: po.expense_id ? String(po.expense_id) : null,
        totalTtcMinor: Number(po.total_ttc_minor),
        paidMinor: Number(po.paid_minor || 0),
        remainingMinor: Math.max(0, Number(po.total_ttc_minor) - Number(po.paid_minor || 0)),
        status: String(po.status),
      })),
    };
  });

  const payments = payRows.map((py) => ({
    id: String(py.id),
    supplierId: String(py.supplier_id),
    supplierName: String(py.supplier_name),
    expenseId: py.expense_id ? String(py.expense_id) : null,
    purchaseOrderId: py.purchase_order_id ? String(py.purchase_order_id) : null,
    accountId: String(py.account_id),
    accountName: String(py.account_name),
    amountMinor: Number(py.amount_minor),
    paymentDate: String(py.payment_date),
    method: String(py.method),
    reference: String(py.reference || ''),
    notes: String(py.notes || ''),
    createdBy: String(py.created_by),
    createdAt: String(py.created_at),
  }));

  res.json({ balances, payments });
});

operationsRouter.post('/finance/supplier-payments', requirePermission('finance', 'create'), (req, res) => {
  const schema = z.object({
    supplierId: z.string().min(1),
    expenseId: z.string().nullable().optional(),
    purchaseOrderId: z.string().nullable().optional(),
    accountId: z.string().min(1),
    amountMinor: z.number().int().positive('Le montant du règlement doit être positif.'),
    paymentDate: z.string().min(8),
    method: z.enum(['BANK_TRANSFER', 'CHECK', 'CASH', 'CARD']),
    reference: z.string().max(80).optional(),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Règlement fournisseur invalide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const scopedKey = getScopedIdempotencyKey(req, '/api/finance/supplier-payments');
  if (scopedKey) {
    const replay = findIdempotentReplay(db, scopedKey, req.auth!.user.id);
    if (replay) {
      res.setHeader('X-Idempotent-Replay', 'true');
      res.status(replay.statusCode).json({ ...replay.body, duplicate: true });
      return;
    }
  }

  const id = `spy-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  let linkedExpenseId: string | null = parsed.data.expenseId || null;
  let linkedPoId: string | null = parsed.data.purchaseOrderId || null;
  let resultStatus = 'RECORDED';

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (scopedKey) {
      const replay = findIdempotentReplay(db, scopedKey, req.auth!.user.id);
      if (replay) {
        db.exec('ROLLBACK;');
        res.setHeader('X-Idempotent-Replay', 'true');
        res.status(replay.statusCode).json({ ...replay.body, duplicate: true });
        return;
      }
    }

    const supplier = db
      .prepare('SELECT id, name FROM partners WHERE id = ? AND company_id = ?')
      .get(parsed.data.supplierId, companyId) as { id: string; name: string } | undefined;
    if (!supplier) {
      db.exec('ROLLBACK;');
      res.status(404).json({ error: 'Fournisseur introuvable.' });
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

    let expRow: Record<string, unknown> | undefined;
    let poRow: Record<string, unknown> | undefined;

    if (linkedPoId) {
      poRow = db
        .prepare('SELECT * FROM purchase_orders WHERE id = ? AND company_id = ?')
        .get(linkedPoId, companyId) as Record<string, unknown> | undefined;
      if (!poRow) {
        db.exec('ROLLBACK;');
        res.status(404).json({ error: 'Bon de commande introuvable.' });
        return;
      }
      if (!linkedExpenseId && poRow.expense_id) {
        linkedExpenseId = String(poRow.expense_id);
      }
      const poRemaining = Number(poRow.total_ttc_minor) - Number(poRow.paid_minor || 0);
      if (parsed.data.amountMinor > poRemaining) {
        db.exec('ROLLBACK;');
        res.status(400).json({ error: 'Le montant dépasse le solde restant sur le bon de commande.' });
        return;
      }
    }

    if (linkedExpenseId) {
      expRow = db
        .prepare('SELECT * FROM expenses WHERE id = ? AND company_id = ?')
        .get(linkedExpenseId, companyId) as Record<string, unknown> | undefined;
      if (!expRow) {
        db.exec('ROLLBACK;');
        res.status(404).json({ error: 'Dépense fournisseur introuvable.' });
        return;
      }
      const expRemaining = Number(expRow.amount_ttc_minor) - Number(expRow.paid_minor || 0);
      if (parsed.data.amountMinor > expRemaining) {
        db.exec('ROLLBACK;');
        res.status(400).json({ error: 'Le montant dépasse le reste à payer sur cette dépense.' });
        return;
      }
      if (!linkedPoId) {
        const linkedPo = db
          .prepare('SELECT * FROM purchase_orders WHERE expense_id = ? AND company_id = ?')
          .get(linkedExpenseId, companyId) as Record<string, unknown> | undefined;
        if (linkedPo) {
          poRow = linkedPo;
          linkedPoId = String(linkedPo.id);
        }
      }
    }

    db.prepare(
      `INSERT INTO supplier_payments (id, company_id, supplier_id, expense_id, purchase_order_id, account_id, amount_minor, payment_date, method, reference, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      companyId,
      parsed.data.supplierId,
      linkedExpenseId,
      linkedPoId,
      parsed.data.accountId,
      parsed.data.amountMinor,
      parsed.data.paymentDate,
      parsed.data.method,
      parsed.data.reference?.trim() || '',
      parsed.data.notes?.trim() || '',
      req.auth!.user.fullName,
      now
    );

    db.prepare('UPDATE bank_accounts SET balance_minor = balance_minor - ? WHERE id = ? AND company_id = ?').run(
      parsed.data.amountMinor,
      parsed.data.accountId,
      companyId
    );

    if (expRow && linkedExpenseId) {
      const newExpPaid = Number(expRow.paid_minor || 0) + parsed.data.amountMinor;
      const newExpStatus = newExpPaid >= Number(expRow.amount_ttc_minor) ? 'PAID' : String(expRow.status);
      db.prepare('UPDATE expenses SET paid_minor = ?, status = ? WHERE id = ? AND company_id = ?').run(
        newExpPaid,
        newExpStatus,
        linkedExpenseId,
        companyId
      );
      resultStatus = newExpStatus;
    }

    if (poRow && linkedPoId) {
      const newPoPaid = Number(poRow.paid_minor || 0) + parsed.data.amountMinor;
      db.prepare('UPDATE purchase_orders SET paid_minor = ? WHERE id = ? AND company_id = ?').run(
        newPoPaid,
        linkedPoId,
        companyId
      );
    }

    if (scopedKey) {
      saveIdempotentResult(db, scopedKey, req.auth!.user.id, '/api/finance/supplier-payments', 'POST', 201, {
        id,
        expenseId: linkedExpenseId,
        purchaseOrderId: linkedPoId,
        status: resultStatus,
      });
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur règlement fournisseur:', err instanceof Error ? err.message : err);
    res.status(400).json({ error: 'Impossible d’enregistrer le règlement fournisseur.' });
    return;
  }

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'SUPPLIER_PAYMENT_RECORDED',
    'finance',
    id,
    `Règlement fournisseur de ${(parsed.data.amountMinor / 100).toFixed(2)} DA enregistré.`,
    { companyId, sessionId: req.auth!.sessionId }
  );
  res.status(201).json({ id, expenseId: linkedExpenseId, purchaseOrderId: linkedPoId, status: resultStatus });
});

// --- Unified Cash & Bank Ledger + Reconciliation ---
operationsRouter.get('/finance/cash-ledger', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const accountIdFilter = typeof req.query.accountId === 'string' && req.query.accountId.trim() ? req.query.accountId.trim() : null;

  const accounts = db
    .prepare('SELECT id, name, kind, iban, currency, balance_minor FROM bank_accounts WHERE company_id = ? ORDER BY name ASC')
    .all(companyId) as Array<Record<string, unknown>>;

  const reconciledRows = db
    .prepare(
      'SELECT source_type, source_id, reconciliation_id, reconciled_by, reconciled_at FROM bank_reconciled_entries WHERE company_id = ?'
    )
    .all(companyId) as Array<Record<string, unknown>>;
  const reconciledMap = new Map<string, { reconciliationId: string | null; reconciledBy: string; reconciledAt: string }>();
  for (const r of reconciledRows) {
    reconciledMap.set(`${String(r.source_type)}:${String(r.source_id)}`, {
      reconciliationId: r.reconciliation_id ? String(r.reconciliation_id) : null,
      reconciledBy: String(r.reconciled_by),
      reconciledAt: String(r.reconciled_at),
    });
  }

  const accFilterClause = accountIdFilter ? 'AND p.account_id = ?' : '';
  const queryParams = accountIdFilter ? [companyId, accountIdFilter] : [companyId];

  const customerPayments = db
    .prepare(
      `SELECT p.id, p.payment_date, p.created_at, p.account_id, ba.name AS account_name,
              p.amount_minor, p.method, p.reference, p.notes, p.created_by,
              i.number AS doc_number, pa.name AS counterparty_name
       FROM payments p
       JOIN bank_accounts ba ON ba.id = p.account_id
       JOIN invoices i ON i.id = p.invoice_id
       LEFT JOIN partners pa ON pa.id = i.customer_id
       WHERE p.company_id = ? ${accFilterClause}`
    )
    .all(...queryParams) as Array<Record<string, unknown>>;

  const supplierPayments = db
    .prepare(
      `SELECT p.id, p.payment_date, p.created_at, p.account_id, ba.name AS account_name,
              p.amount_minor, p.method, p.reference, p.notes, p.created_by,
              pa.name AS counterparty_name, po.number AS po_number
       FROM supplier_payments p
       JOIN bank_accounts ba ON ba.id = p.account_id
       JOIN partners pa ON pa.id = p.supplier_id
       LEFT JOIN purchase_orders po ON po.id = p.purchase_order_id
       WHERE p.company_id = ? ${accFilterClause}`
    )
    .all(...queryParams) as Array<Record<string, unknown>>;

  const payrollPayments = db
    .prepare(
      `SELECT p.id, p.payment_date, p.created_at, p.account_id, ba.name AS account_name,
              p.amount_minor, p.method, p.reference, p.notes, p.created_by,
              e.full_name AS counterparty_name, pr.period_key
       FROM payroll_payments p
       JOIN bank_accounts ba ON ba.id = p.account_id
       JOIN employees e ON e.id = p.employee_id
       JOIN payroll_runs pr ON pr.id = p.run_id
       WHERE p.company_id = ? ${accFilterClause}`
    )
    .all(...queryParams) as Array<Record<string, unknown>>;

  type CashEntry = {
    sourceType: 'PAYMENT' | 'SUPPLIER_PAYMENT' | 'PAYROLL_PAYMENT';
    sourceId: string;
    date: string;
    createdAt: string;
    accountId: string;
    accountName: string;
    direction: 'IN' | 'OUT';
    category: string;
    counterparty: string;
    label: string;
    amountMinor: number;
    method: string;
    reference: string;
    createdBy: string;
    reconciled: boolean;
    reconciledBy: string | null;
    reconciledAt: string | null;
  };

  const entries: CashEntry[] = [];
  for (const r of customerPayments) {
    const rec = reconciledMap.get(`PAYMENT:${String(r.id)}`);
    entries.push({
      sourceType: 'PAYMENT',
      sourceId: String(r.id),
      date: String(r.payment_date),
      createdAt: String(r.created_at),
      accountId: String(r.account_id),
      accountName: String(r.account_name),
      direction: 'IN',
      category: 'Encaissement client',
      counterparty: String(r.counterparty_name || 'Client'),
      label: `Facture ${String(r.doc_number || '')}`.trim(),
      amountMinor: Number(r.amount_minor),
      method: String(r.method),
      reference: String(r.reference || ''),
      createdBy: String(r.created_by),
      reconciled: Boolean(rec),
      reconciledBy: rec?.reconciledBy ?? null,
      reconciledAt: rec?.reconciledAt ?? null,
    });
  }
  for (const r of supplierPayments) {
    const rec = reconciledMap.get(`SUPPLIER_PAYMENT:${String(r.id)}`);
    entries.push({
      sourceType: 'SUPPLIER_PAYMENT',
      sourceId: String(r.id),
      date: String(r.payment_date),
      createdAt: String(r.created_at),
      accountId: String(r.account_id),
      accountName: String(r.account_name),
      direction: 'OUT',
      category: 'Règlement fournisseur',
      counterparty: String(r.counterparty_name || 'Fournisseur'),
      label: r.po_number ? `BC ${String(r.po_number)}` : 'Règlement compte fournisseur',
      amountMinor: Number(r.amount_minor),
      method: String(r.method),
      reference: String(r.reference || ''),
      createdBy: String(r.created_by),
      reconciled: Boolean(rec),
      reconciledBy: rec?.reconciledBy ?? null,
      reconciledAt: rec?.reconciledAt ?? null,
    });
  }
  for (const r of payrollPayments) {
    const rec = reconciledMap.get(`PAYROLL_PAYMENT:${String(r.id)}`);
    entries.push({
      sourceType: 'PAYROLL_PAYMENT',
      sourceId: String(r.id),
      date: String(r.payment_date),
      createdAt: String(r.created_at),
      accountId: String(r.account_id),
      accountName: String(r.account_name),
      direction: 'OUT',
      category: 'Versement salaire',
      counterparty: String(r.counterparty_name || 'Collaborateur'),
      label: `Paie ${String(r.period_key || '')}`.trim(),
      amountMinor: Number(r.amount_minor),
      method: String(r.method),
      reference: String(r.reference || ''),
      createdBy: String(r.created_by),
      reconciled: Boolean(rec),
      reconciledBy: rec?.reconciledBy ?? null,
      reconciledAt: rec?.reconciledAt ?? null,
    });
  }

  entries.sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)));

  const totalInMinor = entries.filter((e) => e.direction === 'IN').reduce((s, e) => s + e.amountMinor, 0);
  const totalOutMinor = entries.filter((e) => e.direction === 'OUT').reduce((s, e) => s + e.amountMinor, 0);
  const reconciledCount = entries.filter((e) => e.reconciled).length;
  const scopedAccounts = accountIdFilter ? accounts.filter((a) => String(a.id) === accountIdFilter) : accounts;
  const currentBookBalanceMinor = scopedAccounts.reduce((s, a) => s + Number(a.balance_minor || 0), 0);

  res.json({
    entries,
    summary: {
      totalInMinor,
      totalOutMinor,
      netFlowMinor: totalInMinor - totalOutMinor,
      currentBookBalanceMinor,
      totalCount: entries.length,
      reconciledCount,
      unreconciledCount: entries.length - reconciledCount,
    },
    accounts: accounts.map((a) => ({
      id: String(a.id),
      name: String(a.name),
      kind: String(a.kind),
      iban: String(a.iban || ''),
      currency: String(a.currency || 'DZD'),
      balanceMinor: Number(a.balance_minor || 0),
    })),
  });
});

operationsRouter.get('/finance/reconciliations', requirePermission('finance', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const rows = db
    .prepare(
      `SELECT br.*, ba.name AS account_name
       FROM bank_reconciliations br
       JOIN bank_accounts ba ON ba.id = br.account_id
       WHERE br.company_id = ?
       ORDER BY br.statement_date DESC, br.created_at DESC`
    )
    .all(companyId) as Array<Record<string, unknown>>;
  res.json({
    reconciliations: rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      accountName: String(r.account_name),
      statementDate: String(r.statement_date),
      statementBalanceMinor: Number(r.statement_balance_minor),
      bookBalanceMinor: Number(r.book_balance_minor),
      differenceMinor: Number(r.difference_minor),
      status: String(r.status),
      notes: String(r.notes || ''),
      reconciledCount: Number(r.reconciled_count || 0),
      createdBy: String(r.created_by),
      createdAt: String(r.created_at),
    })),
  });
});

operationsRouter.post('/finance/reconciliations/toggle-entry', requirePermission('finance', 'approve'), (req, res) => {
  const schema = z.object({
    sourceType: z.enum(['PAYMENT', 'SUPPLIER_PAYMENT', 'PAYROLL_PAYMENT']),
    sourceId: z.string().min(1),
    accountId: z.string().min(1),
    reconciled: z.boolean(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Paramètres de pointage invalides.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const tableName =
    parsed.data.sourceType === 'PAYMENT'
      ? 'payments'
      : parsed.data.sourceType === 'SUPPLIER_PAYMENT'
      ? 'supplier_payments'
      : 'payroll_payments';
  const entry = db
    .prepare(`SELECT id, account_id FROM ${tableName} WHERE id = ? AND company_id = ?`)
    .get(parsed.data.sourceId, companyId) as { id: string; account_id: string } | undefined;
  if (!entry) {
    res.status(404).json({ error: 'Mouvement financier introuvable.' });
    return;
  }
  const account = db
    .prepare('SELECT id FROM bank_accounts WHERE id = ? AND company_id = ?')
    .get(parsed.data.accountId, companyId) as { id: string } | undefined;
  if (!account || String(entry.account_id) !== account.id) {
    res.status(400).json({ error: 'Le mouvement ne correspond pas au compte bancaire sélectionné.' });
    return;
  }
  const now = new Date().toISOString();
  if (parsed.data.reconciled) {
    db.prepare(
      `INSERT INTO bank_reconciled_entries (company_id, source_type, source_id, account_id, reconciliation_id, reconciled_by, reconciled_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)
       ON CONFLICT(company_id, source_type, source_id) DO UPDATE SET reconciled_by = excluded.reconciled_by, reconciled_at = excluded.reconciled_at`
    ).run(companyId, parsed.data.sourceType, parsed.data.sourceId, entry.account_id, req.auth!.user.fullName, now);
  } else {
    db.prepare('DELETE FROM bank_reconciled_entries WHERE company_id = ? AND source_type = ? AND source_id = ?').run(
      companyId,
      parsed.data.sourceType,
      parsed.data.sourceId
    );
  }
  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    parsed.data.reconciled ? 'BANK_ENTRY_RECONCILED' : 'BANK_ENTRY_UNRECONCILED',
    'finance',
    parsed.data.sourceId,
    `${parsed.data.reconciled ? 'Pointage bancaire validé' : 'Pointage bancaire retiré'} (${parsed.data.sourceType}).`,
    { companyId, sessionId: req.auth!.sessionId }
  );
  res.json({ ok: true, reconciled: parsed.data.reconciled });
});

operationsRouter.post('/finance/reconciliations', requirePermission('finance', 'approve'), (req, res) => {
  const schema = z.object({
    accountId: z.string().min(1),
    statementDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    statementBalanceMinor: z.number().int(),
    notes: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Rapprochement bancaire invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const account = db
    .prepare('SELECT id, name, balance_minor FROM bank_accounts WHERE id = ? AND company_id = ?')
    .get(parsed.data.accountId, companyId) as { id: string; name: string; balance_minor: number } | undefined;
  if (!account) {
    res.status(404).json({ error: 'Compte bancaire ou caisse introuvable.' });
    return;
  }
  const id = `rec-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  let bookBalanceMinor = 0;
  let differenceMinor = 0;
  let status: 'BALANCED' | 'DIFFERENCE' = 'DIFFERENCE';
  let reconciledCount = 0;
  let transactionOpen = false;

  try {
    db.exec('BEGIN IMMEDIATE;');
    transactionOpen = true;
    const sumFor = (table: 'payments' | 'supplier_payments' | 'payroll_payments', cutoff?: string): number => {
      const dateClause = cutoff ? ' AND payment_date <= ?' : '';
      const params = cutoff ? [companyId, account.id, cutoff] : [companyId, account.id];
      const row = db.prepare(
        `SELECT COALESCE(SUM(amount_minor), 0) AS total FROM ${table} WHERE company_id = ? AND account_id = ?${dateClause}`
      ).get(...params) as { total: number };
      return Number(row.total || 0);
    };
    const netAllMovements = sumFor('payments') - sumFor('supplier_payments') - sumFor('payroll_payments');
    const netThroughStatementDate =
      sumFor('payments', parsed.data.statementDate) -
      sumFor('supplier_payments', parsed.data.statementDate) -
      sumFor('payroll_payments', parsed.data.statementDate);
    // Account balance is the current ledger balance. Reconstruct its opening baseline,
    // then replay only entries dated on/before the statement cutoff.
    const lockedAccount = db.prepare('SELECT id, balance_minor FROM bank_accounts WHERE id = ? AND company_id = ?').get(account.id, companyId) as { id: string; balance_minor: number } | undefined;
    if (!lockedAccount) throw new Error('Bank account disappeared during reconciliation.');
    const openingBalanceMinor = Number(lockedAccount.balance_minor || 0) - netAllMovements;
    bookBalanceMinor = openingBalanceMinor + netThroughStatementDate;
    differenceMinor = parsed.data.statementBalanceMinor - bookBalanceMinor;
    status = differenceMinor === 0 ? 'BALANCED' : 'DIFFERENCE';
    const eligibleEntries = db.prepare(
      `SELECT COUNT(*) AS cnt
       FROM bank_reconciled_entries bre
       WHERE bre.company_id = ? AND bre.account_id = ? AND bre.reconciliation_id IS NULL
         AND (
           (bre.source_type = 'PAYMENT' AND EXISTS (SELECT 1 FROM payments p WHERE p.id = bre.source_id AND p.company_id = ? AND p.account_id = ? AND p.payment_date <= ?))
           OR (bre.source_type = 'SUPPLIER_PAYMENT' AND EXISTS (SELECT 1 FROM supplier_payments p WHERE p.id = bre.source_id AND p.company_id = ? AND p.account_id = ? AND p.payment_date <= ?))
           OR (bre.source_type = 'PAYROLL_PAYMENT' AND EXISTS (SELECT 1 FROM payroll_payments p WHERE p.id = bre.source_id AND p.company_id = ? AND p.account_id = ? AND p.payment_date <= ?))
         )`
    ).get(companyId, account.id, companyId, account.id, parsed.data.statementDate, companyId, account.id, parsed.data.statementDate, companyId, account.id, parsed.data.statementDate) as { cnt: number };
    reconciledCount = Number(eligibleEntries?.cnt || 0);
  
    db.prepare(
      `INSERT INTO bank_reconciliations (
         id, company_id, account_id, statement_date, statement_balance_minor, book_balance_minor,
         difference_minor, status, notes, reconciled_count, created_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      companyId,
      account.id,
      parsed.data.statementDate,
      parsed.data.statementBalanceMinor,
      bookBalanceMinor,
      differenceMinor,
      status,
      parsed.data.notes?.trim() || '',
      reconciledCount,
      req.auth!.user.fullName,
      now
    );
  
  
    db.prepare(
      `UPDATE bank_reconciled_entries SET reconciliation_id = ?
       WHERE company_id = ? AND account_id = ? AND reconciliation_id IS NULL
         AND (
           (source_type = 'PAYMENT' AND EXISTS (SELECT 1 FROM payments p WHERE p.id = source_id AND p.company_id = ? AND p.account_id = ? AND p.payment_date <= ?))
           OR (source_type = 'SUPPLIER_PAYMENT' AND EXISTS (SELECT 1 FROM supplier_payments p WHERE p.id = source_id AND p.company_id = ? AND p.account_id = ? AND p.payment_date <= ?))
           OR (source_type = 'PAYROLL_PAYMENT' AND EXISTS (SELECT 1 FROM payroll_payments p WHERE p.id = source_id AND p.company_id = ? AND p.account_id = ? AND p.payment_date <= ?))
         )`
    ).run(id, companyId, account.id, companyId, account.id, parsed.data.statementDate, companyId, account.id, parsed.data.statementDate, companyId, account.id, parsed.data.statementDate);
  
  
    db.exec('COMMIT;');
    transactionOpen = false;
  } catch (err) {
    if (transactionOpen) db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur rapprochement bancaire:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible de finaliser le rapprochement bancaire.' });
    return;
  }

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'BANK_RECONCILIATION_CREATED',
    'finance',
    id,
    `Rapprochement ${account.name} au ${parsed.data.statementDate} — écart ${(differenceMinor / 100).toFixed(2)} DA (${status}).`,
    { companyId, sessionId: req.auth!.sessionId }
  );

  res.status(201).json({
    id,
    accountId: account.id,
    accountName: account.name,
    statementDate: parsed.data.statementDate,
    statementBalanceMinor: parsed.data.statementBalanceMinor,
    bookBalanceMinor,
    differenceMinor,
    status,
    reconciledCount,
    createdAt: now,
  });
});

operationsRouter.post('/finance/expenses', requirePermission('finance', 'create'), (req, res) => {
  const schema = z.object({
    category: z.string().min(2).max(80),
    description: z.string().min(2).max(200),
    projectId: z.string().nullable().optional(),
    amountHtMinor: z.number().int().positive(),
    tvaRateBps: z.number().int().min(0).max(10000),
    expenseDate: z.string().min(8),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dépense invalide.' });
    return;
  }
  const calc = computeLineAmounts(1, parsed.data.amountHtMinor, parsed.data.tvaRateBps);
  const db = getDb();
  const id = `exp-${crypto.randomUUID().slice(0, 8)}`;
  const year = new Date().getUTCFullYear();
  const companyId = getActiveCompanyId(req);
  const compTag = companyId === 'default' ? '' : `${companyId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase()}-`;
  let seq = Number((db.prepare('SELECT COUNT(*) AS cnt FROM expenses WHERE company_id = ?').get(companyId) as { cnt: number }).cnt) + 1;
  let ref = '';
  do {
    ref = `DEP-${year}-${compTag}${String(seq).padStart(3, '0')}`;
    seq += 1;
  } while (db.prepare('SELECT 1 FROM expenses WHERE company_id = ? AND reference = ?').get(companyId, ref));
  db.prepare(
    `INSERT INTO expenses (id, reference, category, description, project_id, amount_ht_minor, tva_rate_bps, amount_tva_minor, amount_ttc_minor, expense_date, status, company_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
  ).run(id, ref, parsed.data.category, parsed.data.description, parsed.data.projectId || null, calc.lineHtMinor, parsed.data.tvaRateBps, calc.lineTvaMinor, calc.lineTtcMinor, parsed.data.expenseDate, companyId, req.auth!.user.fullName);

  // Automatically create an approval request (Spec cross-module workflow)
  const aprId = `apr-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO approvals (id, reference, kind, title, context, amount_minor, requested_by, status, linked_type, linked_id, company_id, created_at)
     VALUES (?, ?, 'EXPENSE', ?, ?, ?, ?, 'PENDING', 'EXPENSE', ?, ?, ?)`
  ).run(aprId, `VAL-${ref}`, `Dépense : ${parsed.data.description}`, parsed.data.category, calc.lineTtcMinor, req.auth!.user.fullName, id, companyId, new Date().toISOString());

  res.status(201).json({ id, reference: ref, amountTtcMinor: calc.lineTtcMinor });
});

operationsRouter.post('/finance/invoices/:id/cancel', requirePermission('finance', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const schema = z.object({
    reason: z.string().trim().min(3, 'Veuillez indiquer le motif d’annulation (3 caractères minimum).').max(300),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Motif d’annulation requis.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db
    .prepare('SELECT id, number, type, status, paid_minor, notes FROM invoices WHERE id = ? AND company_id = ?')
    .get(id, companyId) as
    | { id: string; number: string; type: string; status: string; paid_minor: number; notes: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Devis ou facture introuvable.' });
    return;
  }
  if (existing.status === 'CANCELLED') {
    res.status(409).json({ error: `${existing.number} est déjà annulé(e).` });
    return;
  }
  if (Number(existing.paid_minor) > 0 || existing.status === 'PAID') {
    res.status(409).json({
      error: `Impossible d’annuler ${existing.number} : des paiements ont déjà été encaissés. Émettez un avoir ou une écriture d’extourne comptable.`,
    });
    return;
  }
  if (existing.type === 'QUOTE' && existing.status === 'CONVERTED') {
    res.status(409).json({
      error: `Impossible d’annuler le devis ${existing.number} : il a déjà été converti.`,
    });
    return;
  }
  const now = new Date().toISOString();
  const prevStatus = existing.status;
  const appendedNote = [existing.notes?.trim(), `Annulée le ${now.slice(0, 10)} par ${req.auth!.user.fullName} — Motif : ${parsed.data.reason}`]
    .filter(Boolean)
    .join('\n');
  db.prepare("UPDATE invoices SET status = 'CANCELLED', notes = ?, updated_at = ? WHERE id = ? AND company_id = ?").run(appendedNote, now, id, companyId);
  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'INVOICE_CANCELLED',
    'finance',
    id,
    `Annulation contrôlée de ${existing.number} (motif : ${parsed.data.reason}).`,
    { companyId, sessionId: req.auth!.sessionId, prevValue: { status: prevStatus }, newValue: { status: 'CANCELLED', reason: parsed.data.reason } }
  );
  res.json({ ok: true, id, status: 'CANCELLED' });
});

operationsRouter.delete('/finance/invoices/:id', requirePermission('finance', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT id, number, type, status, paid_minor, total_ttc_minor FROM invoices WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; number: string; type: string; status: string; paid_minor: number; total_ttc_minor: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Devis ou facture introuvable.' });
    return;
  }
  if (existing.type === 'QUOTE' && existing.status === 'CONVERTED') {
    res.status(409).json({
      error: `Impossible de supprimer le devis ${existing.number} : il a déjà été converti.`,
    });
    return;
  }
  if (Number(existing.paid_minor) > 0 || existing.status === 'PAID' || existing.status === 'PARTIAL') {
    res.status(409).json({
      error: `Impossible de supprimer ${existing.number} : des paiements ont déjà été encaissés.`,
    });
    return;
  }
  if (existing.status === 'CANCELLED') {
    res.status(409).json({
      error: `Traçabilité comptable : la pièce annulée ${existing.number} doit être conservée dans l’historique.`,
    });
    return;
  }
  db.prepare('DELETE FROM invoices WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'INVOICE_DELETED',
    'finance',
    id,
    `Suppression ${existing.type === 'QUOTE' ? 'du devis' : 'de la facture'} ${existing.number}.`,
    { companyId, sessionId: req.auth!.sessionId, prevValue: { number: existing.number, status: existing.status, totalTtcMinor: existing.total_ttc_minor } }
  );
  res.json({ deleted: true, id });
});

operationsRouter.delete('/finance/expenses/:id', requirePermission('finance', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT id, reference, description, status, amount_ttc_minor FROM expenses WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; reference: string; description: string; status: string; amount_ttc_minor: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Dépense introuvable.' });
    return;
  }
  if (existing.status === 'APPROVED' || existing.status === 'PAID') {
    res.status(409).json({
      error: `Traçabilité financière : impossible de supprimer la dépense ${existing.reference} (${existing.status === 'PAID' ? 'payée' : 'approuvée'}). Utilisez une écriture d’extourne comptable.`,
    });
    return;
  }
  db.prepare('DELETE FROM expenses WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'EXPENSE_DELETED',
    'finance',
    id,
    `Suppression de la dépense ${existing.reference} — ${existing.description}.`,
    { companyId, sessionId: req.auth!.sessionId, prevValue: { reference: existing.reference, status: existing.status, amountTtcMinor: existing.amount_ttc_minor } }
  );
  res.json({ deleted: true, id });
});

// --- STOCK & PROCUREMENT ---
operationsRouter.get('/stock', requirePermission('stock', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const products = db
    .prepare('SELECT sp.*, p.name AS supplier_name FROM stock_products sp LEFT JOIN partners p ON p.id = sp.supplier_id WHERE sp.company_id = ? ORDER BY sp.name ASC')
    .all(companyId)
    .map((r) => ({
      id: String(r.id),
      sku: String(r.sku),
      name: String(r.name),
      category: String(r.category),
      unit: String(r.unit),
      warehouse: String(r.warehouse),
      availableQty: Number(r.available_qty),
      reservedQty: Number(r.reserved_qty),
      minQty: Number(r.min_qty),
      unitCostMinor: Number(r.unit_cost_minor),
      consumptionPerM2: Number(r.consumption_per_m2),
      coatsDefault: Number(r.coats_default),
      supplierId: r.supplier_id ? String(r.supplier_id) : null,
      supplierName: r.supplier_name ? String(r.supplier_name) : null,
      warehouseBalances: db.prepare('SELECT warehouse, available_qty AS availableQty, reserved_qty AS reservedQty FROM stock_warehouse_balances WHERE company_id = ? AND product_id = ? ORDER BY warehouse').all(companyId, String(r.id)).map((balance) => ({ warehouse: String(balance.warehouse), availableQty: Number(balance.availableQty), reservedQty: Number(balance.reservedQty) })),
    }));

  const movements = db
    .prepare(
      `SELECT m.*, sp.name AS product_name, p.name AS project_name
       FROM stock_movements m
       JOIN stock_products sp ON sp.id = m.product_id
       LEFT JOIN projects p ON p.id = m.project_id
       WHERE m.company_id = ?
       ORDER BY m.created_at DESC LIMIT 30`
    )
    .all(companyId)
    .map((m) => ({
      id: String(m.id),
      productId: String(m.product_id),
      productName: String(m.product_name),
      kind: String(m.kind),
      quantity: Number(m.quantity),
      unitCostMinor: Number(m.unit_cost_minor ?? 0),
      projectId: m.project_id ? String(m.project_id) : null,
      projectName: m.project_name ? String(m.project_name) : null,
      supplierId: m.supplier_id ? String(m.supplier_id) : null,
      purchaseOrderId: m.purchase_order_id ? String(m.purchase_order_id) : null,
      warehouse: m.warehouse ? String(m.warehouse) : null,
      toWarehouse: m.to_warehouse ? String(m.to_warehouse) : null,
      reason: String(m.reason),
      createdBy: String(m.created_by),
      createdAt: String(m.created_at),
    }));

  const purchaseOrders = db
    .prepare(
      `SELECT po.*, pa.name AS supplier_name, pr.name AS project_name
       FROM purchase_orders po
       JOIN partners pa ON pa.id = po.supplier_id
       LEFT JOIN projects pr ON pr.id = po.project_id
       WHERE po.company_id = ?
       ORDER BY po.order_date DESC`
    )
    .all(companyId)
    .map((po) => ({
      id: String(po.id),
      number: String(po.number),
      supplierId: String(po.supplier_id),
      supplierName: String(po.supplier_name),
      projectId: po.project_id ? String(po.project_id) : null,
      projectName: po.project_name ? String(po.project_name) : null,
      status: String(po.status),
      totalHtMinor: Number(po.total_ht_minor),
      totalTvaMinor: Number(po.total_tva_minor),
      totalTtcMinor: Number(po.total_ttc_minor),
      paidMinor: Number(po.paid_minor ?? 0),
      expenseId: po.expense_id ? String(po.expense_id) : null,
      orderDate: String(po.order_date),
      expectedDate: String(po.expected_date),
      itemsSummary: String(po.items_summary),
    }));

  const transfers = db
    .prepare(
      `SELECT t.*, sp.name AS product_name
       FROM stock_transfers t
       JOIN stock_products sp ON sp.id = t.product_id
       WHERE t.company_id = ?
       ORDER BY t.created_at DESC LIMIT 30`
    )
    .all(companyId)
    .map((t) => ({
      id: String(t.id),
      productId: String(t.product_id),
      productName: String(t.product_name),
      fromWarehouse: String(t.from_warehouse),
      toWarehouse: String(t.to_warehouse),
      quantity: Number(t.quantity),
      reason: String(t.reason),
      createdBy: String(t.created_by),
      createdAt: String(t.created_at),
    }));

  res.json({ products, movements, purchaseOrders, transfers });
});

operationsRouter.get('/stock/transfers', requirePermission('stock', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const transfers = db
    .prepare(
      `SELECT t.*, sp.name AS product_name
       FROM stock_transfers t
       JOIN stock_products sp ON sp.id = t.product_id
       WHERE t.company_id = ?
       ORDER BY t.created_at DESC LIMIT 100`
    )
    .all(companyId)
    .map((t) => ({
      id: String(t.id),
      productId: String(t.product_id),
      productName: String(t.product_name),
      fromWarehouse: String(t.from_warehouse),
      toWarehouse: String(t.to_warehouse),
      quantity: Number(t.quantity),
      reason: String(t.reason),
      createdBy: String(t.created_by),
      createdAt: String(t.created_at),
    }));
  res.json({ transfers });
});

operationsRouter.post('/stock/transfers', requirePermission('stock', 'create'), (req, res) => {
  const schema = z.object({
    productId: z.string().min(1),
    fromWarehouse: z.string().trim().min(2).max(80).optional(),
    toWarehouse: z.string().trim().min(2, 'Entrepôt de destination requis.').max(80),
    quantity: z.number().finite().positive('La quantité transférée doit être positive.'),
    reason: z.string().trim().max(200).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Transfert invalide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const id = `trf-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  let fromWarehouse = '';

  db.exec('BEGIN IMMEDIATE;');
  try {
    const prod = db
      .prepare('SELECT id, name, warehouse, available_qty, reserved_qty FROM stock_products WHERE id = ? AND company_id = ?')
      .get(parsed.data.productId, companyId) as { id: string; name: string; warehouse: string; available_qty: number; reserved_qty: number } | undefined;
    if (!prod) {
      db.exec('ROLLBACK;');
      res.status(404).json({ error: 'Article introuvable.' });
      return;
    }
    fromWarehouse = parsed.data.fromWarehouse || String(prod.warehouse);
    if (fromWarehouse.toLowerCase() === parsed.data.toWarehouse.toLowerCase()) {
      db.exec('ROLLBACK;');
      res.status(400).json({ error: 'L’entrepôt de destination doit être différent de l’origine.' });
      return;
    }
    const sourceBalance = db.prepare(
      'SELECT available_qty, reserved_qty FROM stock_warehouse_balances WHERE company_id = ? AND product_id = ? AND warehouse = ?'
    ).get(companyId, parsed.data.productId, fromWarehouse) as { available_qty: number; reserved_qty: number } | undefined;
    const otherBalances = db.prepare(
      'SELECT COALESCE(SUM(available_qty), 0) AS available_qty, COALESCE(SUM(reserved_qty), 0) AS reserved_qty FROM stock_warehouse_balances WHERE company_id = ? AND product_id = ? AND warehouse <> ?'
    ).get(companyId, parsed.data.productId, fromWarehouse) as { available_qty: number; reserved_qty: number };
    const isPrimaryWarehouse = fromWarehouse === String(prod.warehouse);
    const sourceAvailable = Number(sourceBalance?.available_qty ?? (isPrimaryWarehouse ? Math.max(0, Number(prod.available_qty) - Number(otherBalances.available_qty)) : 0));
    const sourceReserved = Number(sourceBalance?.reserved_qty ?? (isPrimaryWarehouse ? Math.max(0, Number(prod.reserved_qty) - Number(otherBalances.reserved_qty)) : 0));
    if (parsed.data.quantity > sourceAvailable) {
      db.exec('ROLLBACK;');
      res.status(409).json({ error: 'Stock disponible insuffisant dans l’entrepôt d’origine.' });
      return;
    }
    db.prepare(
      'INSERT OR IGNORE INTO stock_warehouse_balances (company_id, product_id, warehouse, available_qty, reserved_qty, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(companyId, parsed.data.productId, fromWarehouse, sourceAvailable, sourceReserved, now);
    const debit = db.prepare(
      'UPDATE stock_warehouse_balances SET available_qty = available_qty - ?, updated_at = ? WHERE company_id = ? AND product_id = ? AND warehouse = ? AND available_qty >= ?'
    ).run(parsed.data.quantity, now, companyId, parsed.data.productId, fromWarehouse, parsed.data.quantity);
    if (Number(debit.changes) !== 1) throw new Error('Insufficient source warehouse balance.');
    db.prepare(
      `INSERT INTO stock_warehouse_balances (company_id, product_id, warehouse, available_qty, reserved_qty, updated_at)
       VALUES (?, ?, ?, ?, 0, ?)
       ON CONFLICT(company_id, product_id, warehouse) DO UPDATE SET available_qty = available_qty + excluded.available_qty, updated_at = excluded.updated_at`
    ).run(companyId, parsed.data.productId, parsed.data.toWarehouse, parsed.data.quantity, now);
    db.prepare(
      `INSERT INTO stock_transfers (id, company_id, product_id, from_warehouse, to_warehouse, quantity, reason, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, companyId, parsed.data.productId, fromWarehouse, parsed.data.toWarehouse, parsed.data.quantity, parsed.data.reason || '', req.auth!.user.fullName, now);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur transfert stock:', err instanceof Error ? err.message : err);
    res.status(400).json({ error: 'Impossible d’enregistrer le transfert.' });
    return;
  }

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'STOCK_TRANSFER',
    'stock',
    id,
    `Transfert de ${parsed.data.quantity} unité(s) : ${fromWarehouse} → ${parsed.data.toWarehouse}.`,
    { companyId, sessionId: req.auth!.sessionId }
  );
  res.status(201).json({ id, fromWarehouse, toWarehouse: parsed.data.toWarehouse });
});

operationsRouter.post('/stock/movements', requirePermission('stock', 'create'), (req, res) => {
  const schema = z.object({
    productId: z.string().min(1),
    warehouse: z.string().trim().min(2).max(80).optional(),
    kind: z.enum(['IN', 'OUT', 'RESERVE', 'ADJUST']),
    quantity: z.number().positive(),
    projectId: z.string().nullable().optional(),
    reason: z.string().min(2).max(200),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Mouvement invalide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const id = `mv-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE;');
  try {
    const prod = db
      .prepare('SELECT * FROM stock_products WHERE id = ? AND company_id = ?')
      .get(parsed.data.productId, companyId) as Record<string, unknown> | undefined;
    if (!prod) {
      db.exec('ROLLBACK;');
      res.status(404).json({ error: 'Article introuvable.' });
      return;
    }
    const warehouse = parsed.data.warehouse || String(prod.warehouse);
    const otherWarehouseTotals = db.prepare(
      'SELECT COALESCE(SUM(available_qty), 0) AS available_qty, COALESCE(SUM(reserved_qty), 0) AS reserved_qty FROM stock_warehouse_balances WHERE company_id = ? AND product_id = ? AND warehouse <> ?'
    ).get(companyId, parsed.data.productId, warehouse) as { available_qty: number; reserved_qty: number };
    const primaryAvailable = warehouse === String(prod.warehouse) ? Math.max(0, Number(prod.available_qty) - Number(otherWarehouseTotals.available_qty)) : 0;
    const primaryReserved = warehouse === String(prod.warehouse) ? Math.max(0, Number(prod.reserved_qty) - Number(otherWarehouseTotals.reserved_qty)) : 0;
    db.prepare(
      'INSERT OR IGNORE INTO stock_warehouse_balances (company_id, product_id, warehouse, available_qty, reserved_qty, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(companyId, parsed.data.productId, warehouse, primaryAvailable, primaryReserved, now);
    const balance = db.prepare(
      'SELECT available_qty, reserved_qty FROM stock_warehouse_balances WHERE company_id = ? AND product_id = ? AND warehouse = ?'
    ).get(companyId, parsed.data.productId, warehouse) as { available_qty: number; reserved_qty: number };
    let warehouseAvailable = Number(balance.available_qty);
    let warehouseReserved = Number(balance.reserved_qty);
    if (parsed.data.kind === 'IN') warehouseAvailable += parsed.data.quantity;
    if (parsed.data.kind === 'OUT' || parsed.data.kind === 'RESERVE') {
      if (warehouseAvailable < parsed.data.quantity) {
        db.exec('ROLLBACK;');
        res.status(409).json({ error: 'Stock disponible insuffisant dans l’entrepôt sélectionné.' });
        return;
      }
      warehouseAvailable -= parsed.data.quantity;
      if (parsed.data.kind === 'RESERVE') warehouseReserved += parsed.data.quantity;
    }
    if (parsed.data.kind === 'ADJUST') warehouseAvailable = parsed.data.quantity;
    db.prepare(
      'UPDATE stock_warehouse_balances SET available_qty = ?, reserved_qty = ?, updated_at = ? WHERE company_id = ? AND product_id = ? AND warehouse = ?'
    ).run(warehouseAvailable, warehouseReserved, now, companyId, parsed.data.productId, warehouse);
    const totals = db.prepare(
      'SELECT COALESCE(SUM(available_qty), 0) AS available_qty, COALESCE(SUM(reserved_qty), 0) AS reserved_qty FROM stock_warehouse_balances WHERE company_id = ? AND product_id = ?'
    ).get(companyId, parsed.data.productId) as { available_qty: number; reserved_qty: number };
    const avail = Number(totals.available_qty);
    const reserved = Number(totals.reserved_qty);
    if (parsed.data.projectId) {
      const project = db.prepare('SELECT id FROM projects WHERE id = ? AND company_id = ?').get(parsed.data.projectId, companyId);
      if (!project) {
        db.exec('ROLLBACK;');
        res.status(404).json({ error: 'Chantier introuvable dans l’entreprise active.' });
        return;
      }
    }
    const unitCostSnapshotMinor = Math.max(0, Math.trunc(Number(prod.unit_cost_minor) || 0));
    db.prepare('UPDATE stock_products SET available_qty = ?, reserved_qty = ? WHERE id = ? AND company_id = ?').run(avail, reserved, parsed.data.productId, companyId);
    db.prepare(
      `INSERT INTO stock_movements (id, product_id, kind, quantity, project_id, reason, unit_cost_minor, company_id, created_by, created_at, warehouse)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, parsed.data.productId, parsed.data.kind, parsed.data.quantity, parsed.data.projectId || null, parsed.data.reason.trim(), unitCostSnapshotMinor, companyId, req.auth!.user.fullName, now, warehouse);
    if (parsed.data.kind === 'OUT' && parsed.data.projectId) {
      recalculateProjectActualCost(db, parsed.data.projectId);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur mouvement stock:', err instanceof Error ? err.message : err);
    res.status(400).json({ error: 'Impossible d’enregistrer le mouvement de stock.' });
    return;
  }

  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'STOCK_MOVEMENT', 'stock', id, `Mouvement ${parsed.data.kind} (${parsed.data.quantity}).`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  runMonitoringChecks();
  res.status(201).json({ id });
});

operationsRouter.post('/stock/purchase-orders/:id/receive', requirePermission('stock', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const po = db
    .prepare('SELECT * FROM purchase_orders WHERE id = ? AND company_id = ?')
    .get(id, companyId) as Record<string, unknown> | undefined;
  if (!po) {
    res.status(404).json({ error: 'Bon de commande introuvable.' });
    return;
  }
  if (String(po.status) === 'RECEIVED') {
    res.status(409).json({ error: 'Ce bon de commande est déjà réceptionné.' });
    return;
  }
  let rawItems: unknown;
  try {
    rawItems = JSON.parse(String(po.items_json || '[]'));
  } catch {
    res.status(400).json({ error: 'Les lignes du bon de commande sont invalides ou corrompues.' });
    return;
  }
  const itemsSchema = z.array(
    z.object({
      productId: z.string().trim().min(1, 'Article invalide dans le bon de commande.'),
      quantity: z.number().finite().positive('Chaque quantité réceptionnée doit être strictement positive.'),
    })
  ).min(1, 'Le bon de commande ne contient aucun article à réceptionner.');
  const parsedItems = itemsSchema.safeParse(rawItems);
  if (!parsedItems.success) {
    res.status(400).json({ error: parsedItems.error.issues[0]?.message || 'Lignes du bon de commande invalides.' });
    return;
  }

  // Merge duplicate product lines so each stock product receives one deterministic increment.
  const merged = new Map<string, number>();
  for (const item of parsedItems.data) {
    merged.set(item.productId, (merged.get(item.productId) || 0) + item.quantity);
  }

  const now = new Date().toISOString();
  const expenseId = `exp-${crypto.randomUUID().slice(0, 8)}`;
  let expenseRef = '';
  db.exec('BEGIN IMMEDIATE;');
  try {
    const productCosts = new Map<string, number>();
    for (const [productId] of merged) {
      const prod = db
        .prepare('SELECT id, unit_cost_minor FROM stock_products WHERE id = ? AND company_id = ?')
        .get(productId, companyId) as { id: string; unit_cost_minor: number } | undefined;
      if (!prod) {
        db.exec('ROLLBACK;');
        res.status(400).json({ error: 'Un article référencé par ce bon de commande est introuvable dans le stock.' });
        return;
      }
      productCosts.set(productId, Math.max(0, Math.trunc(Number(prod.unit_cost_minor) || 0)));
    }
    const updatePo = db.prepare("UPDATE purchase_orders SET status = 'RECEIVED' WHERE id = ? AND company_id = ? AND status != 'RECEIVED'").run(id, companyId);
    if (Number(updatePo.changes) === 0) {
      db.exec('ROLLBACK;');
      res.status(409).json({ error: 'Ce bon de commande est déjà réceptionné.' });
      return;
    }

    // Create linked APPROVED supplier expense automatically on receipt
    const year = new Date().getUTCFullYear();
    const compTag = companyId === 'default' ? '' : `${companyId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase()}-`;
    let seq = Number((db.prepare('SELECT COUNT(*) AS cnt FROM expenses WHERE company_id = ?').get(companyId) as { cnt: number }).cnt) + 1;
    do {
      expenseRef = `DEP-${year}-${compTag}${String(seq).padStart(3, '0')}`;
      seq += 1;
    } while (db.prepare('SELECT 1 FROM expenses WHERE company_id = ? AND reference = ?').get(companyId, expenseRef));

    const totalHt = Math.max(0, Math.trunc(Number(po.total_ht_minor) || 0));
    const totalTva = Math.max(0, Math.trunc(Number(po.total_tva_minor) || 0));
    const totalTtc = Math.max(0, Math.trunc(Number(po.total_ttc_minor) || 0));
    const tvaRateBps = totalHt > 0 ? Math.round((totalTva * 10000) / totalHt) : 0;

    db.prepare(
      `INSERT INTO expenses (id, reference, category, description, project_id, supplier_id, amount_ht_minor, tva_rate_bps, amount_tva_minor, amount_ttc_minor, expense_date, status, paid_minor, company_id, created_by)
       VALUES (?, ?, 'Approvisionnement', ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', 0, ?, ?)`
    ).run(
      expenseId,
      expenseRef,
      `Réception ${String(po.number)} — ${String(po.items_summary || '')}`.slice(0, 200),
      po.project_id ? String(po.project_id) : null,
      String(po.supplier_id),
      totalHt,
      tvaRateBps,
      totalTva,
      totalTtc,
      now.slice(0, 10),
      companyId,
      req.auth!.user.fullName
    );
    db.prepare('UPDATE purchase_orders SET expense_id = ? WHERE id = ? AND company_id = ?').run(expenseId, id, companyId);

    for (const [productId, quantity] of merged) {
      const unitCostMinor = productCosts.get(productId) || 0;
      db.prepare('UPDATE stock_products SET available_qty = available_qty + ? WHERE id = ? AND company_id = ?').run(quantity, productId, companyId);
      const destination = db.prepare('SELECT warehouse, available_qty, reserved_qty FROM stock_products WHERE id = ? AND company_id = ?').get(productId, companyId) as { warehouse: string; available_qty: number; reserved_qty: number };
      const otherBalances = db.prepare(
        'SELECT COALESCE(SUM(available_qty), 0) AS available_qty, COALESCE(SUM(reserved_qty), 0) AS reserved_qty FROM stock_warehouse_balances WHERE company_id = ? AND product_id = ? AND warehouse <> ?'
      ).get(companyId, productId, destination.warehouse) as { available_qty: number; reserved_qty: number };
      const primaryAvailable = Math.max(0, Number(destination.available_qty) - Number(otherBalances.available_qty));
      const primaryReserved = Math.max(0, Number(destination.reserved_qty) - Number(otherBalances.reserved_qty));
      db.prepare(
        `INSERT INTO stock_warehouse_balances (company_id, product_id, warehouse, available_qty, reserved_qty, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(company_id, product_id, warehouse) DO UPDATE SET available_qty = excluded.available_qty, reserved_qty = excluded.reserved_qty, updated_at = excluded.updated_at`
      ).run(companyId, productId, destination.warehouse, primaryAvailable, primaryReserved, now);
      db.prepare(
        `INSERT INTO stock_movements (id, product_id, kind, quantity, project_id, reason, unit_cost_minor, company_id, supplier_id, purchase_order_id, created_by, created_at, warehouse)
         VALUES (?, ?, 'IN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `mv-${crypto.randomUUID().slice(0, 8)}`,
        productId,
        quantity,
        po.project_id ? String(po.project_id) : null,
        `Réception ${String(po.number)}`,
        unitCostMinor,
        companyId,
        String(po.supplier_id),
        id,
        req.auth!.user.fullName,
        now,
        destination.warehouse
      );
    }

    if (po.project_id) {
      recalculateProjectActualCost(db, String(po.project_id));
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('[REVÊTEMENT] Erreur réception bon de commande:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Impossible de réceptionner ce bon de commande pour le moment.' });
    return;
  }
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PO_RECEIVED', 'stock', id, `Réception du bon de commande ${String(po.number)} (dépense ${expenseRef} générée).`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  res.json({ ok: true, expenseId, expenseRef });
});

operationsRouter.post('/stock/products', requirePermission('stock', 'create'), (req, res) => {
  const schema = z.object({
    sku: z.string().trim().max(32).optional(),
    name: z.string().trim().min(2).max(160),
    category: z.string().trim().min(2).max(80),
    unit: z.string().trim().min(1).max(20).default('kg'),
    warehouse: z.string().trim().min(1).max(80).default('Entrepôt principal'),
    availableQty: z.number().min(0).default(0),
    minQty: z.number().min(0).default(5),
    unitCostMinor: z.number().int().min(0).default(0),
    consumptionPerM2: z.number().min(0).default(0),
    coatsDefault: z.number().int().min(1).max(10).default(1),
    supplierId: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Informations article invalides.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const d = parsed.data;
  let sku = (d.sku || '').toUpperCase().replace(/\s+/g, '-');
  if (!sku) {
    const compTag = companyId === 'default' ? '' : `${companyId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase()}-`;
    const count = Number((db.prepare('SELECT COUNT(*) AS cnt FROM stock_products WHERE company_id = ?').get(companyId) as { cnt: number }).cnt);
    let seq = count + 1;
    do {
      sku = `PRD-${compTag}${String(seq).padStart(3, '0')}`;
      seq += 1;
    } while (db.prepare('SELECT 1 FROM stock_products WHERE company_id = ? AND sku = ?').get(companyId, sku));
  } else if (db.prepare('SELECT 1 FROM stock_products WHERE company_id = ? AND sku = ?').get(companyId, sku)) {
    res.status(409).json({ error: `Le code article « ${sku} » existe déjà.` });
    return;
  }
  if (d.supplierId) {
    const supplier = db.prepare('SELECT id FROM partners WHERE id = ? AND company_id = ?').get(d.supplierId, companyId);
    if (!supplier) {
      res.status(404).json({ error: 'Fournisseur introuvable dans l’entreprise active.' });
      return;
    }
  }
  const id = `prd-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO stock_products (id, sku, name, category, unit, warehouse, available_qty, reserved_qty, min_qty, unit_cost_minor, consumption_per_m2, coats_default, supplier_id, company_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
  ).run(id, sku, d.name, d.category, d.unit, d.warehouse, d.availableQty, d.minQty, d.unitCostMinor, d.consumptionPerM2, d.coatsDefault, d.supplierId || null, companyId);
  db.prepare('INSERT INTO stock_warehouse_balances (company_id, product_id, warehouse, available_qty, reserved_qty, updated_at) VALUES (?, ?, ?, ?, 0, ?)').run(companyId, id, d.warehouse, d.availableQty, new Date().toISOString());
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PRODUCT_CREATED', 'stock', id, `Ajout de l’article ${d.name} (${sku}).`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  res.status(201).json({ id, sku });
});

operationsRouter.patch('/stock/products/:id', requirePermission('stock', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const schema = z.object({
    name: z.string().trim().min(2).max(160).optional(),
    category: z.string().trim().min(2).max(80).optional(),
    unit: z.string().trim().min(1).max(20).optional(),
    warehouse: z.string().trim().min(1).max(80).optional(),
    minQty: z.number().min(0).optional(),
    unitCostMinor: z.number().int().min(0).optional(),
    consumptionPerM2: z.number().min(0).optional(),
    coatsDefault: z.number().int().min(1).max(10).optional(),
    supplierId: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Mise à jour article invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT * FROM stock_products WHERE id = ? AND company_id = ?').get(id, companyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Article introuvable.' });
    return;
  }
  const d = parsed.data;
  if (d.supplierId) {
    const supplier = db.prepare('SELECT id FROM partners WHERE id = ? AND company_id = ?').get(d.supplierId, companyId);
    if (!supplier) {
      res.status(404).json({ error: 'Fournisseur introuvable dans l’entreprise active.' });
      return;
    }
  }
  if (d.warehouse && d.warehouse.trim() !== String(existing.warehouse)) {
    res.status(409).json({ error: 'Pour déplacer le stock, utilisez un transfert entre entrepôts afin de conserver les quantités et leur traçabilité.' });
    return;
  }
  const nextName = d.name ?? String(existing.name);
  db.prepare(
    `UPDATE stock_products
     SET name = ?, category = ?, unit = ?, warehouse = ?, min_qty = ?, unit_cost_minor = ?, consumption_per_m2 = ?, coats_default = ?, supplier_id = ?
     WHERE id = ? AND company_id = ?`
  ).run(
    nextName,
    d.category ?? String(existing.category),
    d.unit ?? String(existing.unit),
    d.warehouse ?? String(existing.warehouse),
    d.minQty ?? Number(existing.min_qty),
    d.unitCostMinor ?? Number(existing.unit_cost_minor),
    d.consumptionPerM2 ?? Number(existing.consumption_per_m2),
    d.coatsDefault ?? Number(existing.coats_default),
    d.supplierId === undefined ? (existing.supplier_id ? String(existing.supplier_id) : null) : d.supplierId,
    id,
    companyId
  );
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PRODUCT_UPDATED', 'stock', id, `Mise à jour de l’article ${nextName} (${String(existing.sku)}).`);
  runMonitoringChecks();
  res.json({ ok: true, id });
});

operationsRouter.post('/stock/purchase-orders', requirePermission('stock', 'create'), (req, res) => {
  const schema = z.object({
    supplierId: z.string().min(1),
    projectId: z.string().nullable().optional(),
    productId: z.string().min(1),
    quantity: z.number().positive(),
    unitCostMinor: z.number().int().min(0),
    tvaRateBps: z.number().int().min(0).max(10000),
    expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Bon de commande invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  // Every referenced record must belong to the active company. ID-only lookups
  // would allow a purchase order to link records owned by another company.
  const supplier = db
    .prepare('SELECT id, name FROM partners WHERE id = ? AND company_id = ?')
    .get(parsed.data.supplierId, companyId) as { id: string; name: string } | undefined;
  if (!supplier) {
    res.status(404).json({ error: 'Fournisseur introuvable dans l’entreprise active.' });
    return;
  }
  const product = db
    .prepare('SELECT id, name, unit FROM stock_products WHERE id = ? AND company_id = ?')
    .get(parsed.data.productId, companyId) as { id: string; name: string; unit: string } | undefined;
  if (!product) {
    res.status(404).json({ error: 'Article introuvable dans l’entreprise active.' });
    return;
  }
  if (parsed.data.projectId) {
    const project = db
      .prepare('SELECT id FROM projects WHERE id = ? AND company_id = ?')
      .get(parsed.data.projectId, companyId);
    if (!project) {
      res.status(404).json({ error: 'Chantier introuvable dans l’entreprise active.' });
      return;
    }
  }
  const calc = computeLineAmounts(parsed.data.quantity, parsed.data.unitCostMinor, parsed.data.tvaRateBps);
  const compTag = companyId === 'default' ? '' : `${companyId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase()}-`;
  const count = Number((db.prepare('SELECT COUNT(*) AS cnt FROM purchase_orders WHERE company_id = ?').get(companyId) as { cnt: number }).cnt);
  const year = new Date().getUTCFullYear();
  let seq = count + 1;
  let number = '';
  do {
    number = `BC-${year}-${compTag}${String(seq).padStart(3, '0')}`;
    seq += 1;
  } while (db.prepare('SELECT 1 FROM purchase_orders WHERE company_id = ? AND number = ?').get(companyId, number));
  const id = `po-${crypto.randomUUID().slice(0, 8)}`;
  const orderDate = new Date().toISOString().slice(0, 10);
  const itemsSummary = `${parsed.data.quantity} ${product.unit} × ${product.name}`;
  const itemsJson = JSON.stringify([{ productId: product.id, quantity: parsed.data.quantity }]);
  db.prepare(
    `INSERT INTO purchase_orders (id, number, supplier_id, project_id, status, total_ht_minor, total_tva_minor, total_ttc_minor, order_date, expected_date, items_summary, items_json, company_id, paid_minor)
     VALUES (?, ?, ?, ?, 'ORDERED', ?, ?, ?, ?, ?, ?, ?, ?, 0)`
  ).run(
    id,
    number,
    supplier.id,
    parsed.data.projectId || null,
    calc.lineHtMinor,
    calc.lineTvaMinor,
    calc.lineTtcMinor,
    orderDate,
    parsed.data.expectedDate,
    itemsSummary,
    itemsJson,
    companyId
  );
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PO_CREATED', 'stock', id, `Création du bon de commande ${number} (${supplier.name}).`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  res.status(201).json({ id, number, totalTtcMinor: calc.lineTtcMinor });
});

operationsRouter.delete('/stock/products/:id', requirePermission('stock', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT id, sku, name FROM stock_products WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; sku: string; name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Article introuvable.' });
    return;
  }
  db.prepare('DELETE FROM stock_products WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PRODUCT_DELETED', 'stock', id, `Suppression de l’article ${existing.name} (${existing.sku}).`);
  res.json({ deleted: true, id });
});

operationsRouter.delete('/stock/purchase-orders/:id', requirePermission('stock', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT id, number, status FROM purchase_orders WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; number: string; status: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Bon de commande introuvable.' });
    return;
  }
  if (existing.status === 'RECEIVED') {
    res.status(409).json({
      error: `Impossible de supprimer ${existing.number} : la réception a déjà été intégrée au stock.`,
    });
    return;
  }
  db.prepare('DELETE FROM purchase_orders WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'PO_DELETED', 'stock', id, `Suppression du bon de commande ${existing.number}.`);
  res.json({ deleted: true, id });
});

// --- HUMAN RESOURCES ---
operationsRouter.get('/hr', requirePermission('hr', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const employees = db.prepare('SELECT * FROM employees WHERE company_id = ? ORDER BY employee_code ASC').all(companyId).map((e) => ({
    id: String(e.id),
    employeeCode: String(e.employee_code),
    fullName: String(e.full_name),
    roleTitle: String(e.role_title),
    department: String(e.department),
    contractType: String(e.contract_type),
    phone: String(e.phone),
    email: String(e.email),
    hireDate: String(e.hire_date),
    contractEndDate: e.contract_end_date ? String(e.contract_end_date) : null,
    status: String(e.status),
    skills: String(e.skills),
    assignedProject: e.assigned_project ? String(e.assigned_project) : null,
    attendanceRate: Number(e.attendance_rate),
    baseSalaryMinor: Number(e.base_salary_minor ?? 0),
    hourlyRateMinor: Number(e.hourly_rate_minor ?? 0),
    version: Number(e.version ?? 1),
    updatedAt: e.updated_at ? String(e.updated_at) : String(e.hire_date),
    syncState: 'SYNCED' as const,
  }));
  const leaves = db
    .prepare('SELECT l.*, e.full_name AS employee_name FROM leave_requests l JOIN employees e ON e.id = l.employee_id WHERE e.company_id = ? ORDER BY l.start_date DESC')
    .all(companyId)
    .map((l) => ({
      id: String(l.id),
      employeeId: String(l.employee_id),
      employeeName: String(l.employee_name),
      leaveType: String(l.leave_type),
      startDate: String(l.start_date),
      endDate: String(l.end_date),
      status: String(l.status),
      reason: String(l.reason),
    }));
  res.json({ employees, leaves });
});

operationsRouter.post('/hr/employees', requirePermission('hr', 'create'), (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(100),
    roleTitle: z.string().min(2).max(80),
    department: z.string().min(2).max(60),
    contractType: z.enum(['CDI', 'CDD', 'MISSION']),
    contractEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    phone: z.string().max(40).optional(),
    email: z.string().email().optional().or(z.literal('')),
    skills: z.string().max(240).optional(),
    assignedProject: z.string().max(120).nullable().optional(),
    baseSalaryMinor: z.number().int().min(0).optional(),
    hourlyRateMinor: z.number().int().min(0).optional(),
    clientRecordId: z.string().max(100).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Collaborateur invalide.' });
    return;
  }
  const db = getDb();
  const idempKey = typeof req.headers['idempotency-key'] === 'string' && req.headers['idempotency-key'].trim()
    ? req.headers['idempotency-key'].trim().slice(0, 128)
    : null;
  const clientRecordId = parsed.data.clientRecordId || idempKey || null;
  const companyId = getActiveCompanyId(req);
  if (clientRecordId) {
    const existingByClient = db
      .prepare('SELECT id, employee_code, version FROM employees WHERE company_id = ? AND client_record_id = ?')
      .get(companyId, clientRecordId) as { id: string; employee_code: string; version: number } | undefined;
    if (existingByClient) {
      res.setHeader('X-Idempotent-Replay', 'true');
      res.status(200).json({ id: existingByClient.id, code: existingByClient.employee_code, version: Number(existingByClient.version ?? 1), duplicate: true });
      return;
    }
  }
  const id = `emp-${crypto.randomUUID().slice(0, 8)}`;
  const compTag = companyId === 'default' ? '' : `${companyId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase()}-`;
  const count = Number((db.prepare('SELECT COUNT(*) AS cnt FROM employees WHERE company_id = ?').get(companyId) as { cnt: number }).cnt);
  let seq = count + 1;
  let code = '';
  do {
    code = `EMP-${compTag}${String(seq).padStart(3, '0')}`;
    seq += 1;
  } while (db.prepare('SELECT 1 FROM employees WHERE company_id = ? AND employee_code = ?').get(companyId, code));
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO employees (id, employee_code, full_name, role_title, department, contract_type, phone, email, hire_date, contract_end_date, status, skills, assigned_project, attendance_rate, base_salary_minor, hourly_rate_minor, company_id, version, updated_at, client_record_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, 100, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    code,
    parsed.data.fullName.trim(),
    parsed.data.roleTitle.trim(),
    parsed.data.department.trim(),
    parsed.data.contractType,
    parsed.data.phone || '',
    parsed.data.email || '',
    parsed.data.hireDate || now.slice(0, 10),
    parsed.data.contractEndDate || null,
    parsed.data.skills || '',
    parsed.data.assignedProject || null,
    parsed.data.baseSalaryMinor ?? 0,
    parsed.data.hourlyRateMinor ?? 0,
    companyId,
    now,
    clientRecordId
  );
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'EMPLOYEE_CREATED', 'hr', id, `Ajout du collaborateur ${parsed.data.fullName.trim()}.`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  runMonitoringChecks();
  res.status(201).json({ id, code, version: 1, updatedAt: now });
});

operationsRouter.patch('/hr/employees/:id', requirePermission('hr', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const schema = z.object({
    fullName: z.string().min(2).max(100).optional(),
    roleTitle: z.string().min(2).max(80).optional(),
    department: z.string().min(2).max(60).optional(),
    contractType: z.enum(['CDI', 'CDD', 'MISSION']).optional(),
    contractEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    status: z.enum(['ACTIVE', 'ON_LEAVE', 'INACTIVE']).optional(),
    phone: z.string().max(40).optional(),
    email: z.string().email().optional().or(z.literal('')),
    skills: z.string().max(240).optional(),
    assignedProject: z.string().max(120).nullable().optional(),
    attendanceRate: z.number().min(0).max(100).optional(),
    baseSalaryMinor: z.number().int().min(0).optional(),
    hourlyRateMinor: z.number().int().min(0).optional(),
    expectedVersion: z.number().int().min(1).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Mise à jour collaborateur invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT * FROM employees WHERE id = ? AND company_id = ?').get(id, companyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Collaborateur introuvable.' });
    return;
  }
  const currentVersion = Number(existing.version ?? 1);
  const d = parsed.data;
  if (d.expectedVersion !== undefined && d.expectedVersion !== currentVersion) {
    res.status(409).json({
      error: 'Conflit de version : ce collaborateur a été modifié sur un autre appareil.',
      serverRecord: {
        id: String(existing.id),
        employeeCode: String(existing.employee_code),
        fullName: String(existing.full_name),
        roleTitle: String(existing.role_title),
        department: String(existing.department),
        contractType: String(existing.contract_type),
        contractEndDate: existing.contract_end_date ? String(existing.contract_end_date) : null,
        status: String(existing.status),
        phone: String(existing.phone || ''),
        email: String(existing.email || ''),
        skills: String(existing.skills || ''),
        assignedProject: existing.assigned_project ? String(existing.assigned_project) : null,
        version: currentVersion,
      },
    });
    return;
  }
  const nextName = d.fullName?.trim() ?? String(existing.full_name);
  const nextVersion = currentVersion + 1;
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE employees
     SET full_name = ?, role_title = ?, department = ?, contract_type = ?, contract_end_date = ?, status = ?, phone = ?, email = ?, skills = ?, assigned_project = ?, attendance_rate = ?, base_salary_minor = ?, hourly_rate_minor = ?, version = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextName,
    d.roleTitle?.trim() ?? String(existing.role_title),
    d.department?.trim() ?? String(existing.department),
    d.contractType ?? String(existing.contract_type),
    d.contractEndDate === undefined ? (existing.contract_end_date ? String(existing.contract_end_date) : null) : d.contractEndDate,
    d.status ?? String(existing.status),
    d.phone ?? String(existing.phone),
    d.email ?? String(existing.email),
    d.skills ?? String(existing.skills),
    d.assignedProject === undefined ? (existing.assigned_project ? String(existing.assigned_project) : null) : d.assignedProject,
    d.attendanceRate ?? Number(existing.attendance_rate),
    d.baseSalaryMinor ?? Number(existing.base_salary_minor ?? 0),
    d.hourlyRateMinor ?? Number(existing.hourly_rate_minor ?? 0),
    nextVersion,
    now,
    id
  );
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'EMPLOYEE_UPDATED', 'hr', id, `Mise à jour de ${nextName} (${String(existing.employee_code)}).`);
  runMonitoringChecks();
  res.json({ ok: true, id, version: nextVersion, updatedAt: now });
});

operationsRouter.post('/hr/leaves', requirePermission('hr', 'create'), (req, res) => {
  const schema = z.object({
    employeeId: z.string().min(1),
    leaveType: z.string().min(2).max(60),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reason: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Demande de congé invalide.' });
    return;
  }
  if (parsed.data.endDate < parsed.data.startDate) {
    res.status(400).json({ error: 'La date de fin doit être postérieure à la date de début.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const emp = db.prepare('SELECT id, full_name FROM employees WHERE id = ? AND company_id = ?').get(parsed.data.employeeId, companyId) as { id: string; full_name: string } | undefined;
  if (!emp) {
    res.status(404).json({ error: 'Collaborateur introuvable.' });
    return;
  }
  const id = `lv-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO leave_requests (id, employee_id, leave_type, start_date, end_date, status, reason, company_id)
     VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?)`
  ).run(id, parsed.data.employeeId, parsed.data.leaveType.trim(), parsed.data.startDate, parsed.data.endDate, parsed.data.reason?.trim() || '', companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'LEAVE_CREATED', 'hr', id, `Demande d’absence pour ${emp.full_name} (${parsed.data.startDate} → ${parsed.data.endDate}).`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  res.status(201).json({ id });
});

operationsRouter.patch('/hr/leaves/:id', requirePermission('hr', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const schema = z.object({
    status: z.enum(['PENDING', 'APPROVED', 'REJECTED']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Statut de congé invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT l.*, e.full_name FROM leave_requests l JOIN employees e ON e.id = l.employee_id WHERE l.id = ? AND e.company_id = ?').get(id, companyId) as
    | { id: string; employee_id: string; full_name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Demande d’absence introuvable.' });
    return;
  }
  db.prepare('UPDATE leave_requests SET status = ? WHERE id = ? AND company_id = ?').run(parsed.data.status, id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'LEAVE_UPDATED', 'hr', id, `Congé de ${existing.full_name} marqué « ${parsed.data.status} ».`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  res.json({ ok: true, id, status: parsed.data.status });
});

operationsRouter.delete('/hr/leaves/:id', requirePermission('hr', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT l.id FROM leave_requests l JOIN employees e ON e.id = l.employee_id WHERE l.id = ? AND e.company_id = ?').get(id, companyId);
  if (!existing) {
    res.status(404).json({ error: 'Demande d’absence introuvable.' });
    return;
  }
  db.prepare('DELETE FROM leave_requests WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'LEAVE_DELETED', 'hr', id, `Suppression d’une demande d’absence.`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  res.json({ deleted: true, id });
});

operationsRouter.delete('/hr/employees/:id', requirePermission('hr', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT id, employee_code, full_name FROM employees WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; employee_code: string; full_name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Collaborateur introuvable.' });
    return;
  }
  db.prepare('DELETE FROM leave_requests WHERE employee_id = ? AND company_id = ?').run(id, companyId);
  db.prepare('DELETE FROM employees WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'EMPLOYEE_DELETED', 'hr', id, `Suppression du collaborateur ${existing.full_name} (${existing.employee_code}).`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  res.json({ deleted: true, id });
});

// --- VEHICLES & EQUIPMENT ---
operationsRouter.get('/assets', requirePermission('assets', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const assets = db.prepare('SELECT * FROM assets WHERE company_id = ? ORDER BY kind ASC, code ASC').all(companyId).map((a) => ({
    id: String(a.id),
    code: String(a.code),
    name: String(a.name),
    kind: String(a.kind),
    category: String(a.category),
    registrationNumber: String(a.registration_number || ''),
    conditionState: String(a.condition_state),
    assignedTo: String(a.assigned_to),
    usageHoursOrKm: Number(a.usage_hours_or_km),
    usageUnit: String(a.usage_unit),
    nextMaintenanceDate: String(a.next_maintenance_date),
    technicalInspectionDate: a.technical_inspection_date ? String(a.technical_inspection_date) : null,
    insuranceExpiry: a.insurance_expiry ? String(a.insurance_expiry) : null,
    totalCostMinor: Number(a.total_cost_minor),
    notes: String(a.notes),
  }));
  const maintenance = db
    .prepare('SELECT m.*, a.name AS asset_name FROM maintenance_records m JOIN assets a ON a.id = m.asset_id WHERE a.company_id = ? ORDER BY m.service_date DESC')
    .all(companyId)
    .map((m) => ({
      id: String(m.id),
      assetId: String(m.asset_id),
      assetName: String(m.asset_name),
      serviceDate: String(m.service_date),
      kind: String(m.kind),
      description: String(m.description),
      costMinor: Number(m.cost_minor),
      provider: String(m.provider),
    }));
  res.json({ assets, maintenance });
});

operationsRouter.post('/assets', requirePermission('assets', 'create'), (req, res) => {
  const schema = z.object({
    code: z.string().trim().max(32).optional(),
    name: z.string().trim().min(2).max(160),
    kind: z.enum(['VEHICLE', 'EQUIPMENT']),
    category: z.string().trim().min(2).max(100),
    registrationNumber: z.string().trim().max(60).optional(),
    conditionState: z.enum(['EXCELLENT', 'GOOD', 'MAINTENANCE', 'OUT_OF_SERVICE']).default('GOOD'),
    assignedTo: z.string().trim().max(120).optional(),
    usageHoursOrKm: z.number().min(0).default(0),
    usageUnit: z.string().trim().min(1).max(16).optional(),
    nextMaintenanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    technicalInspectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    insuranceExpiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    totalCostMinor: z.number().int().min(0).default(0),
    notes: z.string().trim().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Informations du véhicule ou de l’équipement invalides.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const data = parsed.data;
  const prefix = data.kind === 'VEHICLE' ? 'VEH' : 'EQP';
  let code = (data.code || '').toUpperCase().replace(/\s+/g, '-');
  if (!code) {
    const existingCount = Number(
      (db.prepare('SELECT COUNT(*) AS cnt FROM assets WHERE kind = ? AND company_id = ?').get(data.kind, companyId) as { cnt: number }).cnt
    );
    let seq = existingCount + 1;
    do {
      code = companyId === 'default'
        ? `${prefix}-${String(seq).padStart(3, '0')}`
        : `${prefix}-${companyId.slice(0, 4).toUpperCase()}-${String(seq).padStart(3, '0')}`;
      seq += 1;
    } while (db.prepare('SELECT 1 FROM assets WHERE company_id = ? AND code = ?').get(companyId, code));
  } else if (db.prepare('SELECT 1 FROM assets WHERE company_id = ? AND code = ?').get(companyId, code)) {
    res.status(409).json({ error: `Le code « ${code} » est déjà utilisé.` });
    return;
  }

  const id = `ast-${crypto.randomUUID().slice(0, 8)}`;
  const usageUnit = data.usageUnit || (data.kind === 'VEHICLE' ? 'km' : 'h');
  const insuranceExpiry = data.insuranceExpiry || null;
  const technicalInspectionDate = data.technicalInspectionDate || null;

  db.prepare(
    `INSERT INTO assets (id, code, name, kind, category, registration_number, condition_state, assigned_to, usage_hours_or_km, usage_unit, next_maintenance_date, technical_inspection_date, insurance_expiry, total_cost_minor, notes, company_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    code,
    data.name,
    data.kind,
    data.category,
    data.registrationNumber || '',
    data.conditionState,
    data.assignedTo || '',
    data.usageHoursOrKm,
    usageUnit,
    data.nextMaintenanceDate,
    technicalInspectionDate,
    insuranceExpiry,
    data.totalCostMinor,
    data.notes || '',
    companyId
  );

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'ASSET_CREATED',
    'assets',
    id,
    `Ajout ${data.kind === 'VEHICLE' ? 'du véhicule' : 'de l’équipement'} ${data.name} (${code}).`,
    { companyId, sessionId: req.auth!.sessionId }
  );
  runMonitoringChecks();
  res.status(201).json({ id, code });
});

operationsRouter.patch('/assets/:id', requirePermission('assets', 'edit'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(160).optional(),
    category: z.string().trim().min(2).max(100).optional(),
    registrationNumber: z.string().trim().max(60).optional(),
    conditionState: z.enum(['EXCELLENT', 'GOOD', 'MAINTENANCE', 'OUT_OF_SERVICE']).optional(),
    assignedTo: z.string().trim().max(120).optional(),
    usageHoursOrKm: z.number().min(0).optional(),
    nextMaintenanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    technicalInspectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    insuranceExpiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    notes: z.string().trim().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Mise à jour du véhicule ou de l’équipement invalide.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const assetId = String(req.params.id);
  const existing = db.prepare('SELECT * FROM assets WHERE id = ? AND company_id = ?').get(assetId, companyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Véhicule ou équipement introuvable.' });
    return;
  }

  const d = parsed.data;
  db.prepare(
    `UPDATE assets
     SET name = ?, category = ?, registration_number = ?, condition_state = ?, assigned_to = ?, usage_hours_or_km = ?, next_maintenance_date = ?, technical_inspection_date = ?, insurance_expiry = ?, notes = ?
     WHERE id = ? AND company_id = ?`
  ).run(
    d.name ?? String(existing.name),
    d.category ?? String(existing.category),
    d.registrationNumber ?? String(existing.registration_number || ''),
    d.conditionState ?? String(existing.condition_state),
    d.assignedTo ?? String(existing.assigned_to),
    d.usageHoursOrKm ?? Number(existing.usage_hours_or_km),
    d.nextMaintenanceDate ?? String(existing.next_maintenance_date),
    d.technicalInspectionDate === undefined ? (existing.technical_inspection_date ? String(existing.technical_inspection_date) : null) : d.technicalInspectionDate,
    d.insuranceExpiry === undefined ? (existing.insurance_expiry ? String(existing.insurance_expiry) : null) : d.insuranceExpiry,
    d.notes ?? String(existing.notes),
    assetId,
    companyId
  );

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'ASSET_UPDATED',
    'assets',
    assetId,
    `Mise à jour de ${d.name ?? String(existing.name)} (${String(existing.code)}).`,
    { companyId, sessionId: req.auth!.sessionId }
  );
  runMonitoringChecks();
  res.json({ id: assetId });
});

operationsRouter.delete('/assets/:id', requirePermission('assets', 'delete'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const assetId = String(req.params.id);
  const existing = db.prepare('SELECT id, code, name, kind FROM assets WHERE id = ? AND company_id = ?').get(assetId, companyId) as
    | { id: string; code: string; name: string; kind: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Véhicule ou équipement introuvable.' });
    return;
  }

  db.prepare('DELETE FROM maintenance_records WHERE asset_id = ? AND company_id = ?').run(assetId, companyId);
  db.prepare('DELETE FROM assets WHERE id = ? AND company_id = ?').run(assetId, companyId);

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    'ASSET_DELETED',
    'assets',
    assetId,
    `Suppression ${existing.kind === 'VEHICLE' ? 'du véhicule' : 'de l’équipement'} ${existing.name} (${existing.code}).`,
    { companyId, sessionId: req.auth!.sessionId }
  );
  res.json({ deleted: true, id: assetId });
});

operationsRouter.post('/assets/:id/maintenance', requirePermission('assets', 'edit'), (req, res) => {
  const schema = z.object({
    serviceDate: z.string().min(8),
    kind: z.enum(['PREVENTIVE', 'REPAIR', 'INSPECTION']),
    description: z.string().min(3).max(240),
    costMinor: z.number().int().min(0),
    provider: z.string().max(100).optional(),
    nextMaintenanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Intervention invalide.' });
    return;
  }
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const assetId = String(req.params.id);
  const existing = db.prepare('SELECT id FROM assets WHERE id = ? AND company_id = ?').get(assetId, companyId);
  if (!existing) {
    res.status(404).json({ error: 'Véhicule ou équipement introuvable.' });
    return;
  }
  const id = `mnt-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO maintenance_records (id, asset_id, service_date, kind, description, cost_minor, provider, company_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, assetId, parsed.data.serviceDate, parsed.data.kind, parsed.data.description, parsed.data.costMinor, parsed.data.provider || 'Atelier interne', companyId);
  if (parsed.data.nextMaintenanceDate) {
    db.prepare('UPDATE assets SET total_cost_minor = total_cost_minor + ?, next_maintenance_date = ? WHERE id = ? AND company_id = ?').run(
      parsed.data.costMinor,
      parsed.data.nextMaintenanceDate,
      assetId,
      companyId
    );
  } else {
    db.prepare('UPDATE assets SET total_cost_minor = total_cost_minor + ? WHERE id = ? AND company_id = ?').run(parsed.data.costMinor, assetId, companyId);
  }
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'MAINTENANCE_ADDED', 'assets', id, `Intervention ${parsed.data.kind} — ${parsed.data.description}.`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  runMonitoringChecks();
  res.status(201).json({ id });
});

operationsRouter.delete('/assets/:id/maintenance/:mntId', requirePermission('assets', 'delete'), (req, res) => {
  const assetId = String(req.params.id);
  const mntId = String(req.params.mntId);
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const existing = db.prepare('SELECT m.id, m.cost_minor, m.description FROM maintenance_records m JOIN assets a ON a.id = m.asset_id WHERE m.id = ? AND m.asset_id = ? AND a.company_id = ?').get(mntId, assetId, companyId) as
    | { id: string; cost_minor: number; description: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Intervention introuvable.' });
    return;
  }
  db.prepare('DELETE FROM maintenance_records WHERE id = ? AND company_id = ?').run(mntId, companyId);
  db.prepare('UPDATE assets SET total_cost_minor = MAX(0, total_cost_minor - ?) WHERE id = ? AND company_id = ?').run(Number(existing.cost_minor), assetId, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'MAINTENANCE_DELETED', 'assets', mntId, `Suppression intervention « ${existing.description} ».`, {
    companyId,
    sessionId: req.auth!.sessionId,
  });
  res.json({ deleted: true, id: mntId });
});

// --- APPROVALS (Requires authoritative server confirmation — never offline!) ---
operationsRouter.get('/approvals', requirePermission('approvals', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const rows = db.prepare('SELECT * FROM approvals WHERE company_id = ? ORDER BY CASE status WHEN \'PENDING\' THEN 0 ELSE 1 END, created_at DESC').all(companyId);
  res.json(
    rows.map((a) => ({
      id: String(a.id),
      reference: String(a.reference),
      kind: String(a.kind),
      title: String(a.title),
      context: String(a.context),
      amountMinor: Number(a.amount_minor),
      requestedBy: String(a.requested_by),
      status: String(a.status),
      decisionBy: a.decision_by ? String(a.decision_by) : null,
      decisionReason: a.decision_reason ? String(a.decision_reason) : null,
      decisionAt: a.decision_at ? String(a.decision_at) : null,
      linkedType: String(a.linked_type),
      linkedId: a.linked_id ? String(a.linked_id) : null,
      createdAt: String(a.created_at),
    }))
  );
});

operationsRouter.post('/approvals/:id/decide', requirePermission('approvals', 'approve'), (req, res) => {
  const schema = z.object({
    decision: z.enum(['APPROVED', 'REJECTED', 'MORE_INFO']),
    reason: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Décision invalide.' });
    return;
  }
  if (parsed.data.decision === 'REJECTED' && (!parsed.data.reason || parsed.data.reason.trim().length < 3)) {
    res.status(400).json({ error: 'Un motif est obligatoire en cas de rejet.' });
    return;
  }
  const id = String(req.params.id);
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const row = db.prepare('SELECT * FROM approvals WHERE id = ? AND company_id = ?').get(id, companyId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Demande introuvable.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE approvals SET status = ?, decision_by = ?, decision_reason = ?, decision_at = ? WHERE id = ? AND company_id = ?'
  ).run(parsed.data.decision, req.auth!.user.fullName, parsed.data.reason?.trim() || '', now, id, companyId);
  if (
    String(row.linked_type) === 'EXPENSE' &&
    row.linked_id &&
    (parsed.data.decision === 'APPROVED' || parsed.data.decision === 'REJECTED')
  ) {
    db.prepare('UPDATE expenses SET status = ? WHERE id = ? AND company_id = ?').run(parsed.data.decision, String(row.linked_id), companyId);
    const linkedExpense = db
      .prepare('SELECT project_id FROM expenses WHERE id = ? AND company_id = ?')
      .get(String(row.linked_id), companyId) as { project_id: string | null } | undefined;
    if (linkedExpense?.project_id) {
      recalculateProjectActualCost(db, String(linkedExpense.project_id));
    }
  }

  logAudit(
    req.auth!.user.fullName,
    req.auth!.user.role,
    `APPROVAL_${parsed.data.decision}`,
    'approval',
    id,
    `Décision « ${parsed.data.decision} » sur ${String(row.reference)} (${String(row.title)}).`,
    { companyId, sessionId: req.auth!.sessionId }
  );
  createNotification({
    dedupeKey: `APPROVAL_DECIDED:${id}:${parsed.data.decision}`,
    title: `Décision sur ${String(row.reference)}`,
    summary: `${req.auth!.user.fullName} a marqué la demande comme ${parsed.data.decision}.`,
    priority: 'MEDIUM',
    linkedModule: 'approvals',
    linkedId: id,
  });
  res.json({ ok: true, status: parsed.data.decision, decisionBy: req.auth!.user.fullName, decisionAt: now });
});

// --- NOTIFICATIONS & REMINDER RULES ---
const DEFAULT_NOTIF_CATEGORIES: Record<NotificationCategory, boolean> = {
  URGENT: true,
  DEADLINE: true,
  STOCK: true,
  FINANCE: true,
  HR: true,
  GENERAL: true,
};

function loadUserNotificationPrefs(userId: string) {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM user_notification_preferences WHERE user_id = ?')
    .get(userId) as Record<string, unknown> | undefined;
  let categories: Record<NotificationCategory, boolean> = { ...DEFAULT_NOTIF_CATEGORIES };
  if (row?.categories_json && typeof row.categories_json === 'string') {
    try {
      const parsed = JSON.parse(row.categories_json) as Partial<Record<NotificationCategory, boolean>>;
      categories = {
        URGENT: parsed.URGENT !== false,
        DEADLINE: parsed.DEADLINE !== false,
        STOCK: parsed.STOCK !== false,
        FINANCE: parsed.FINANCE !== false,
        HR: parsed.HR !== false,
        GENERAL: parsed.GENERAL !== false,
      };
    } catch {
      categories = { ...DEFAULT_NOTIF_CATEGORIES };
    }
  }
  const minPriority = (row?.min_priority ? String(row.min_priority) : 'LOW') as PriorityLevel;
  return {
    desktopEnabled: row ? Number(row.desktop_enabled) === 1 : true,
    mobileEnabled: row ? Number(row.mobile_enabled) === 1 : true,
    soundEnabled: row && row.sound_enabled !== undefined ? Number(row.sound_enabled) === 1 : true,
    repeatOverdueEnabled: row && row.repeat_overdue_enabled !== undefined ? Number(row.repeat_overdue_enabled) === 1 : true,
    minPriority: (['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(minPriority) ? minPriority : 'LOW') as PriorityLevel,
    quietHoursEnabled: row ? Number(row.quiet_hours_enabled) === 1 : false,
    quietStartHour: row ? Number(row.quiet_start_hour) : 22,
    quietEndHour: row ? Number(row.quiet_end_hour) : 7,
    categories,
    updatedAt: row?.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapNotificationRow(n: Record<string, unknown>) {
  const priority = String(n.priority) as PriorityLevel;
  const linkedModule = String(n.linked_module);
  const title = String(n.title);
  const rawCategory = n.category ? String(n.category) : '';
  const category = (['URGENT', 'DEADLINE', 'STOCK', 'FINANCE', 'HR', 'GENERAL'].includes(rawCategory) && rawCategory !== 'GENERAL'
    ? rawCategory
    : classifyNotificationCategory(linkedModule, priority, title)) as NotificationCategory;
  return {
    id: String(n.id),
    dedupeKey: String(n.dedupe_key),
    title,
    summary: String(n.summary),
    priority,
    category,
    ruleKey: n.rule_key ? String(n.rule_key) : null,
    eventKey: n.event_key ? String(n.event_key) : null,
    intervalDays: n.interval_days !== null && n.interval_days !== undefined ? Number(n.interval_days) : null,
    dueDate: n.due_date ? String(n.due_date) : null,
    isRead: Number(n.is_read) === 1,
    isArchived: Number(n.is_archived) === 1,
    snoozedUntil: n.snoozed_until ? String(n.snoozed_until) : null,
    completedAt: n.completed_at ? String(n.completed_at) : null,
    sensitive: Number(n.sensitive) === 1,
    linkedModule,
    linkedId: n.linked_id ? String(n.linked_id) : null,
    createdAt: String(n.created_at),
  };
}

operationsRouter.get('/notifications', requirePermission('notifications', 'view'), (req, res) => {
  const db = getDb();
  const role = req.auth!.user.role;
  const companyId = getActiveCompanyId(req);
  const includeArchived = req.query.includeArchived === 'true';
  const unreadOnly = req.query.unreadOnly === 'true';
  const categoryFilter = typeof req.query.category === 'string' ? req.query.category.toUpperCase() : '';
  const filter = typeof req.query.filter === 'string' ? req.query.filter.toLowerCase() : '';

  const rows = db
    .prepare(
      `SELECT * FROM notifications
       WHERE company_id = ?
         AND ${includeArchived || filter === 'archived' ? '1=1' : 'is_archived = 0'}
         AND (recipient_role = 'ALL' OR recipient_role = ? OR ? IN ('OWNER','ADMIN'))
       ORDER BY created_at DESC LIMIT 200`
    )
    .all(companyId, role, role) as Array<Record<string, unknown>>;

  let items = rows.map(mapNotificationRow);
  const nowIso = new Date().toISOString();
  if (unreadOnly || filter === 'unread') {
    items = items.filter((n) => !n.isArchived && !n.isRead && !n.completedAt && (!n.snoozedUntil || n.snoozedUntil <= nowIso));
  } else if (filter === 'snoozed') {
    items = items.filter((n) => !n.isArchived && Boolean(n.snoozedUntil && n.snoozedUntil > nowIso));
  } else if (filter === 'completed') {
    items = items.filter((n) => !n.isArchived && Boolean(n.completedAt));
  } else if (filter === 'archived') {
    items = items.filter((n) => n.isArchived);
  } else if (filter === 'urgent') {
    items = items.filter((n) => !n.isArchived && !n.completedAt && (n.priority === 'URGENT' || n.priority === 'HIGH' || n.category === 'URGENT'));
  } else if (filter === 'deadlines') {
    items = items.filter((n) => !n.isArchived && (n.category === 'DEADLINE' || n.linkedModule === 'contracts' || n.linkedModule === 'assets' || n.linkedModule === 'documents' || n.linkedModule === 'projects' || n.linkedModule === 'planning' || n.linkedModule === 'calendar'));
  } else if (filter === 'stock') {
    items = items.filter((n) => !n.isArchived && (n.category === 'STOCK' || n.linkedModule === 'stock'));
  } else if (filter === 'finance') {
    items = items.filter((n) => !n.isArchived && (n.category === 'FINANCE' || n.linkedModule === 'finance'));
  } else if (filter === 'hr') {
    items = items.filter((n) => !n.isArchived && (n.category === 'HR' || n.linkedModule === 'hr'));
  }

  if (categoryFilter && ['URGENT', 'DEADLINE', 'STOCK', 'FINANCE', 'HR', 'GENERAL'].includes(categoryFilter)) {
    items = items.filter((n) => n.category === categoryFilter);
  }

  res.json(items);
});

operationsRouter.get('/notifications/unread-count', requirePermission('notifications', 'view'), (req, res) => {
  const db = getDb();
  const role = req.auth!.user.role;
  const companyId = getActiveCompanyId(req);
  const nowIso = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT id, linked_module, priority, category, title FROM notifications
       WHERE company_id = ? AND is_archived = 0 AND is_read = 0 AND completed_at IS NULL
         AND (snoozed_until IS NULL OR snoozed_until <= ?)
         AND (recipient_role = 'ALL' OR recipient_role = ? OR ? IN ('OWNER','ADMIN'))`
    )
    .all(companyId, nowIso, role, role) as Array<Record<string, unknown>>;
  const prefs = loadUserNotificationPrefs(req.auth!.user.id);
  let urgent = 0;
  let matchingPrefs = 0;
  for (const row of rows) {
    const priority = String(row.priority) as PriorityLevel;
    const category = (row.category && String(row.category) !== 'GENERAL'
      ? String(row.category)
      : classifyNotificationCategory(String(row.linked_module), priority, String(row.title))) as NotificationCategory;
    if (priority === 'URGENT' || priority === 'HIGH') urgent += 1;
    if (shouldNotifyForPreferences(priority, category, prefs)) matchingPrefs += 1;
  }
  res.json({ unread: rows.length, urgent, matchingPrefs });
});

operationsRouter.get('/notifications/preferences', requirePermission('notifications', 'view'), (req, res) => {
  res.json(loadUserNotificationPrefs(req.auth!.user.id));
});

operationsRouter.put('/notifications/preferences', requirePermission('notifications', 'view'), (req, res) => {
  const schema = z.object({
    desktopEnabled: z.boolean().optional(),
    mobileEnabled: z.boolean().optional(),
    soundEnabled: z.boolean().optional(),
    repeatOverdueEnabled: z.boolean().optional(),
    minPriority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
    quietHoursEnabled: z.boolean().optional(),
    quietStartHour: z.number().int().min(0).max(23).optional(),
    quietEndHour: z.number().int().min(0).max(23).optional(),
    categories: z
      .object({
        URGENT: z.boolean().optional(),
        DEADLINE: z.boolean().optional(),
        STOCK: z.boolean().optional(),
        FINANCE: z.boolean().optional(),
        HR: z.boolean().optional(),
        GENERAL: z.boolean().optional(),
      })
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Préférences invalides.' });
    return;
  }
  const current = loadUserNotificationPrefs(req.auth!.user.id);
  const d = parsed.data;
  const next = {
    desktopEnabled: d.desktopEnabled ?? current.desktopEnabled,
    mobileEnabled: d.mobileEnabled ?? current.mobileEnabled,
    soundEnabled: d.soundEnabled ?? current.soundEnabled,
    repeatOverdueEnabled: d.repeatOverdueEnabled ?? current.repeatOverdueEnabled,
    minPriority: d.minPriority ?? current.minPriority,
    quietHoursEnabled: d.quietHoursEnabled ?? current.quietHoursEnabled,
    quietStartHour: d.quietStartHour ?? current.quietStartHour,
    quietEndHour: d.quietEndHour ?? current.quietEndHour,
    categories: {
      ...current.categories,
      ...(d.categories || {}),
    },
  };
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO user_notification_preferences (user_id, desktop_enabled, mobile_enabled, sound_enabled, repeat_overdue_enabled, min_priority, quiet_hours_enabled, quiet_start_hour, quiet_end_hour, categories_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         desktop_enabled = excluded.desktop_enabled,
         mobile_enabled = excluded.mobile_enabled,
         sound_enabled = excluded.sound_enabled,
         repeat_overdue_enabled = excluded.repeat_overdue_enabled,
         min_priority = excluded.min_priority,
         quiet_hours_enabled = excluded.quiet_hours_enabled,
         quiet_start_hour = excluded.quiet_start_hour,
         quiet_end_hour = excluded.quiet_end_hour,
         categories_json = excluded.categories_json,
         updated_at = excluded.updated_at`
    )
    .run(
      req.auth!.user.id,
      next.desktopEnabled ? 1 : 0,
      next.mobileEnabled ? 1 : 0,
      next.soundEnabled ? 1 : 0,
      next.repeatOverdueEnabled ? 1 : 0,
      next.minPriority,
      next.quietHoursEnabled ? 1 : 0,
      next.quietStartHour,
      next.quietEndHour,
      JSON.stringify(next.categories),
      now
    );
  res.json({ ...next, updatedAt: now });
});

operationsRouter.get('/notifications/deliveries', requirePermission('notifications', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const isAdmin = req.auth!.user.role === 'OWNER' || req.auth!.user.role === 'ADMIN';
  const rows = (
    isAdmin
      ? db
          .prepare(
            `SELECT d.*, n.title AS notification_title
             FROM notification_deliveries d
             JOIN notifications n ON n.id = d.notification_id
             WHERE n.company_id = ?
             ORDER BY d.attempted_at DESC LIMIT 60`
          )
          .all(companyId)
      : db
          .prepare(
            `SELECT d.*, n.title AS notification_title
             FROM notification_deliveries d
             JOIN notifications n ON n.id = d.notification_id
             WHERE n.company_id = ? AND d.user_id = ?
             ORDER BY d.attempted_at DESC LIMIT 60`
          )
          .all(companyId, req.auth!.user.id)
  ) as Array<Record<string, unknown>>;

  res.json(
    rows.map((r) => ({
      id: String(r.id),
      notificationId: String(r.notification_id),
      notificationTitle: r.notification_title ? String(r.notification_title) : undefined,
      userId: String(r.user_id),
      channel: String(r.channel),
      status: String(r.status),
      detail: String(r.detail || ''),
      attemptedAt: String(r.attempted_at),
    }))
  );
});

operationsRouter.post('/notifications/deliveries', requirePermission('notifications', 'view'), (req, res) => {
  const schema = z.object({
    notificationId: z.string().min(1).max(80),
    channel: z.enum(['IN_APP', 'WINDOWS_DESKTOP', 'ANDROID_PUSH']),
    status: z.enum(['DELIVERED', 'SKIPPED', 'PERMISSION_DENIED', 'ERROR']),
    detail: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Rapport de livraison invalide.' });
    return;
  }
  const db = getDb();
  const id = `dlv-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO notification_deliveries (id, notification_id, user_id, channel, status, detail, attempted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, parsed.data.notificationId, req.auth!.user.id, parsed.data.channel, parsed.data.status, parsed.data.detail || '', now);
  db.prepare(
    'DELETE FROM notification_deliveries WHERE id NOT IN (SELECT id FROM notification_deliveries ORDER BY attempted_at DESC LIMIT 500)'
  ).run();
  res.status(201).json({ ok: true, id, attemptedAt: now });
});

operationsRouter.get('/notifications/runs', requirePermission('notifications', 'view'), (_req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM monitor_runs ORDER BY finished_at DESC, rowid DESC LIMIT 25')
    .all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      triggerSource: String(r.trigger_source),
      startedAt: String(r.started_at),
      finishedAt: String(r.finished_at),
      scannedCount: Number(r.scanned_count),
      insertedCount: Number(r.inserted_count),
      skippedDuplicates: Number(r.skipped_duplicates),
      errorCount: Number(r.error_count),
      errorMessage: r.error_message ? String(r.error_message) : null,
      gapMinutes: r.gap_minutes !== null && r.gap_minutes !== undefined ? Number(r.gap_minutes) : null,
    }))
  );
});

operationsRouter.post('/notifications/mark-all-read', requirePermission('notifications', 'edit'), (req, res) => {
  const db = getDb();
  const role = req.auth!.user.role;
  const companyId = getActiveCompanyId(req);
  const result = db.prepare(
    `UPDATE notifications SET is_read = 1
     WHERE company_id = ? AND is_archived = 0 AND is_read = 0 AND (recipient_role = 'ALL' OR recipient_role = ? OR ? IN ('OWNER','ADMIN'))`
  ).run(companyId, role, role);
  res.json({ ok: true, updated: Number(result.changes ?? 0) });
});

operationsRouter.get('/notifications/rules', requirePermission('notifications', 'view'), (_req, res) => {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM notification_rules ORDER BY rule_key ASC').all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => {
      const daysAhead = Number(r.days_ahead);
      let intervalsDays: number[] = [daysAhead];
      if (typeof r.intervals_json === 'string' && r.intervals_json.trim().startsWith('[')) {
        try {
          const parsed = JSON.parse(r.intervals_json);
          if (Array.isArray(parsed) && parsed.length > 0) {
            intervalsDays = normalizeIntervals(parsed.map(Number), daysAhead);
          }
        } catch {
          intervalsDays = [daysAhead];
        }
      }
      return {
        ruleKey: String(r.rule_key),
        label: String(r.label),
        description: String(r.description),
        category: (r.category ? String(r.category) : 'DEADLINE') as NotificationCategory,
        daysAhead,
        intervalsDays,
        overdueEnabled: r.overdue_enabled === undefined ? true : Number(r.overdue_enabled) === 1,
        priority: String(r.priority),
        enabled: Number(r.enabled) === 1,
        repeatIntervalHours: Number(r.repeat_interval_hours),
        lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
      };
    })
  );
});

operationsRouter.patch('/notifications/rules/:ruleKey', requirePermission('admin', 'manage'), (req, res) => {
  const ruleKey = String(req.params.ruleKey);
  const schema = z.object({
    daysAhead: z.number().int().min(0).max(365).optional(),
    intervalsDays: z.array(z.number().int().min(0).max(365)).min(1).max(12).optional(),
    overdueEnabled: z.boolean().optional(),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
    enabled: z.boolean().optional(),
    repeatIntervalHours: z.number().int().min(1).max(720).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Règle invalide.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM notification_rules WHERE rule_key = ?').get(ruleKey) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Règle de notification introuvable.' });
    return;
  }
  const d = parsed.data;
  const nextIntervals = d.intervalsDays
    ? normalizeIntervals(d.intervalsDays, d.daysAhead ?? Number(existing.days_ahead))
    : undefined;
  const nextDaysAhead = nextIntervals ? nextIntervals[0] : (d.daysAhead ?? Number(existing.days_ahead));
  const nextIntervalsJson = nextIntervals
    ? JSON.stringify(nextIntervals)
    : (d.daysAhead !== undefined ? JSON.stringify([d.daysAhead]) : String(existing.intervals_json || JSON.stringify([nextDaysAhead])));

  db.prepare(
    `UPDATE notification_rules
     SET days_ahead = ?, intervals_json = ?, overdue_enabled = ?, priority = ?, enabled = ?, repeat_interval_hours = ?
     WHERE rule_key = ?`
  ).run(
    nextDaysAhead,
    nextIntervalsJson,
    d.overdueEnabled === undefined ? Number(existing.overdue_enabled ?? 1) : (d.overdueEnabled ? 1 : 0),
    d.priority ?? String(existing.priority),
    d.enabled === undefined ? Number(existing.enabled) : d.enabled ? 1 : 0,
    d.repeatIntervalHours ?? Number(existing.repeat_interval_hours),
    ruleKey
  );
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'NOTIFICATION_RULE_UPDATED', 'notifications', ruleKey, `Règle « ${String(existing.label)} » mise à jour.`);
  res.json({ ok: true, ruleKey, daysAhead: nextDaysAhead, intervalsDays: JSON.parse(nextIntervalsJson) });
});

operationsRouter.post('/notifications/run-checks', requirePermission('notifications', 'edit'), (req, res) => {
  const companyId = getActiveCompanyId(req);
  const result = runMonitoringChecks('manual');
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'MONITORING_RUN', 'notifications', 'scheduler', `Contrôle manuel des échéances (${result.inserted} alerte(s) générée(s), ${result.skippedDuplicates} doublon(s) ignoré(s)).`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ ok: true, ...result, created: result.inserted, scanned: result.alertsEvaluated });
});

operationsRouter.patch('/notifications/:id', requirePermission('notifications', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const schema = z.object({
    isRead: z.boolean().optional(),
    isArchived: z.boolean().optional(),
    snoozedUntil: z.string().datetime({ offset: true }).nullable().optional(),
    snoozeMinutes: z.number().int().min(15).max(43_200).optional(),
    completed: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Mise à jour de notification invalide.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT id FROM notifications WHERE id = ? AND company_id = ?').get(id, companyId);
  if (!existing) {
    res.status(404).json({ error: 'Notification introuvable.' });
    return;
  }
  const d = parsed.data;
  if (d.isRead !== undefined) db.prepare('UPDATE notifications SET is_read = ? WHERE id = ? AND company_id = ?').run(d.isRead ? 1 : 0, id, companyId);
  if (d.isArchived !== undefined) db.prepare('UPDATE notifications SET is_archived = ? WHERE id = ? AND company_id = ?').run(d.isArchived ? 1 : 0, id, companyId);

  let nextSnoozedUntil: string | null | undefined = d.snoozedUntil;
  if (d.snoozeMinutes !== undefined) {
    nextSnoozedUntil = new Date(Date.now() + d.snoozeMinutes * 60_000).toISOString();
  }
  if (nextSnoozedUntil !== undefined) {
    db.prepare('UPDATE notifications SET snoozed_until = ?, is_read = 0 WHERE id = ? AND company_id = ?').run(nextSnoozedUntil, id, companyId);
  }
  let nextCompletedAt: string | null | undefined = undefined;
  if (d.completed !== undefined) {
    nextCompletedAt = d.completed ? new Date().toISOString() : null;
    db.prepare('UPDATE notifications SET completed_at = ?, is_read = CASE WHEN ? = 1 THEN 1 ELSE is_read END, snoozed_until = CASE WHEN ? = 1 THEN NULL ELSE snoozed_until END WHERE id = ? AND company_id = ?').run(
      nextCompletedAt,
      d.completed ? 1 : 0,
      d.completed ? 1 : 0,
      id,
      companyId
    );
  }
  res.json({ ok: true, id, snoozedUntil: nextSnoozedUntil ?? undefined, completedAt: nextCompletedAt ?? undefined });
});

operationsRouter.delete('/notifications/:id', requirePermission('notifications', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const existing = db.prepare('SELECT id, title, is_archived FROM notifications WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; title: string; is_archived: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Notification introuvable.' });
    return;
  }
  if (Number(existing.is_archived) !== 1) {
    res.status(409).json({
      error: 'Archivez d’abord cette notification avant de la supprimer définitivement.',
    });
    return;
  }
  db.prepare('DELETE FROM notifications WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'NOTIFICATION_DELETED', 'notifications', id, `Suppression de la notification « ${existing.title} ».`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ deleted: true, id });
});

// --- USER PREFERENCES (Cross-device dashboard customization) ---
const DEFAULT_DASHBOARD_WIDGETS = [
  { id: 'kpis', label: 'Indicateurs clés', visible: true, order: 0 },
  { id: 'alerts', label: 'Échéances & alertes automatiques', visible: true, order: 1 },
  { id: 'cashflow', label: 'Flux de trésorerie mensuel', visible: true, order: 2 },
  { id: 'projects', label: 'Avancement des chantiers', visible: true, order: 3 },
  { id: 'tasks', label: 'Tâches prioritaires', visible: true, order: 4 },
  { id: 'finance', label: 'Factures à encaisser', visible: true, order: 5 },
  { id: 'events', label: 'Agenda à venir', visible: true, order: 6 },
  { id: 'audit', label: 'Journal d’activité récent', visible: true, order: 7 },
];

operationsRouter.get('/preferences', (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT dashboard_widgets_json FROM user_preferences WHERE user_id = ?').get(req.auth!.user.id) as
    | { dashboard_widgets_json: string }
    | undefined;
  let dashboardWidgets = DEFAULT_DASHBOARD_WIDGETS;
  if (row?.dashboard_widgets_json) {
    try {
      const parsed = JSON.parse(row.dashboard_widgets_json);
      if (Array.isArray(parsed) && parsed.length > 0) dashboardWidgets = parsed;
    } catch {
      dashboardWidgets = DEFAULT_DASHBOARD_WIDGETS;
    }
  }
  res.json({ dashboardWidgets });
});

operationsRouter.put('/preferences', (req, res) => {
  const schema = z.object({
    dashboardWidgets: z.array(
      z.object({
        id: z.string().min(1).max(40),
        label: z.string().min(1).max(80),
        visible: z.boolean(),
        order: z.number().int().min(0).max(50),
      })
    ).min(1).max(20),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Préférences invalides.' });
    return;
  }
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO user_preferences (user_id, dashboard_widgets_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET dashboard_widgets_json = excluded.dashboard_widgets_json, updated_at = excluded.updated_at`
  ).run(req.auth!.user.id, JSON.stringify(parsed.data.dashboardWidgets), now);
  res.json({ ok: true, dashboardWidgets: parsed.data.dashboardWidgets });
});
