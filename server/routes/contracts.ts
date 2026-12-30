import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, logAudit } from '../db';
import { getActiveCompanyId, requireAuth, requirePermission } from '../auth';
import { runMonitoringChecks } from '../monitor';

export const contractsRouter = Router();
contractsRouter.use(requireAuth);

const CONTRACT_KINDS = [
  'CLIENT_CONTRACT',
  'SUPPLIER_CONTRACT',
  'INSURANCE',
  'MAINTENANCE_AGREEMENT',
  'LEASE',
  'SUBCONTRACT',
  'OTHER',
] as const;

const CONTRACT_STATUSES = ['DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED', 'RENEWED'] as const;

contractsRouter.get('/contracts', requirePermission('contracts', 'view'), (req, res) => {
  const db = getDb();
  const companyId = getActiveCompanyId(req);
  const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
  const kindFilter = typeof req.query.kind === 'string' ? req.query.kind : '';

  const rows = db
    .prepare(
      `SELECT c.*, pa.name AS partner_name, pr.name AS project_name,
        (SELECT COUNT(*) FROM documents d WHERE d.company_id = ? AND d.linked_type = 'CONTRACT' AND d.linked_id = c.id AND d.is_trashed = 0) AS doc_count
       FROM contracts c
       LEFT JOIN partners pa ON pa.id = c.partner_id AND pa.company_id = c.company_id
       LEFT JOIN projects pr ON pr.id = c.project_id AND pr.company_id = c.company_id
       WHERE c.company_id = ?
       ORDER BY c.end_date ASC`
    )
    .all(companyId, companyId);

  const mapped = rows
    .filter((r) => (!statusFilter || statusFilter === 'ALL' || String(r.status) === statusFilter))
    .filter((r) => (!kindFilter || kindFilter === 'ALL' || String(r.kind) === kindFilter))
    .map((c) => ({
      id: String(c.id),
      reference: String(c.reference),
      title: String(c.title),
      kind: String(c.kind),
      partnerId: c.partner_id ? String(c.partner_id) : null,
      partnerName: c.partner_name ? String(c.partner_name) : null,
      projectId: c.project_id ? String(c.project_id) : null,
      projectName: c.project_name ? String(c.project_name) : null,
      status: String(c.status),
      startDate: String(c.start_date),
      endDate: String(c.end_date),
      renewalNoticeDays: Number(c.renewal_notice_days),
      autoRenew: Number(c.auto_renew) === 1,
      valueMinor: Number(c.value_minor),
      notes: String(c.notes || ''),
      documentCount: Number(c.doc_count || 0),
      updatedAt: String(c.updated_at),
    }));

  res.json(mapped);
});

contractsRouter.post('/contracts', requirePermission('contracts', 'create'), (req, res) => {
  const schema = z.object({
    reference: z.string().trim().max(40).optional(),
    title: z.string().trim().min(2).max(160),
    kind: z.enum(CONTRACT_KINDS),
    partnerId: z.string().nullable().optional(),
    projectId: z.string().nullable().optional(),
    status: z.enum(CONTRACT_STATUSES).default('ACTIVE'),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    renewalNoticeDays: z.number().int().min(0).max(365).default(30),
    autoRenew: z.boolean().default(false),
    valueMinor: z.number().int().min(0).default(0),
    notes: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Contrat invalide.' });
    return;
  }
  const d = parsed.data;
  if (d.endDate < d.startDate) {
    res.status(400).json({ error: 'La date de fin doit être postérieure à la date de début.' });
    return;
  }

  const db = getDb();
  const companyId = getActiveCompanyId(req);

  if (d.partnerId) {
    const p = db.prepare('SELECT id FROM partners WHERE id = ? AND company_id = ?').get(d.partnerId, companyId);
    if (!p) {
      res.status(404).json({ error: 'Partenaire introuvable dans cette société.' });
      return;
    }
  }
  if (d.projectId) {
    const pr = db.prepare('SELECT id FROM projects WHERE id = ? AND company_id = ?').get(d.projectId, companyId);
    if (!pr) {
      res.status(404).json({ error: 'Chantier introuvable dans cette société.' });
      return;
    }
  }

  let ref = (d.reference || '').toUpperCase().replace(/\s+/g, '-');
  if (!ref) {
    const count = Number((db.prepare('SELECT COUNT(*) AS cnt FROM contracts WHERE company_id = ?').get(companyId) as { cnt: number }).cnt);
    const year = new Date().getUTCFullYear();
    const companySuffix = companyId === 'default' ? '' : `-${companyId.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase()}`;
    let seq = count + 1;
    do {
      ref = `CTR-${year}${companySuffix}-${String(seq).padStart(3, '0')}`;
      seq += 1;
    } while (db.prepare('SELECT 1 FROM contracts WHERE company_id = ? AND reference = ?').get(companyId, ref));
  } else if (db.prepare('SELECT 1 FROM contracts WHERE company_id = ? AND reference = ?').get(companyId, ref)) {
    res.status(409).json({ error: `La référence « ${ref} » existe déjà.` });
    return;
  }

  const id = `ctr-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO contracts (id, company_id, reference, title, kind, partner_id, project_id, status, start_date, end_date, renewal_notice_days, auto_renew, value_minor, notes, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    companyId,
    ref,
    d.title,
    d.kind,
    d.partnerId || null,
    d.projectId || null,
    d.status,
    d.startDate,
    d.endDate,
    d.renewalNoticeDays,
    d.autoRenew ? 1 : 0,
    d.valueMinor,
    d.notes?.trim() || '',
    now
  );

  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'CONTRACT_CREATED', 'contracts', id, `Création du contrat ${ref} — ${d.title}.`, { companyId, sessionId: req.auth?.sessionId });
  runMonitoringChecks();
  res.status(201).json({ id, reference: ref });
});

contractsRouter.patch('/contracts/:id', requirePermission('contracts', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const schema = z.object({
    title: z.string().trim().min(2).max(160).optional(),
    kind: z.enum(CONTRACT_KINDS).optional(),
    partnerId: z.string().nullable().optional(),
    projectId: z.string().nullable().optional(),
    status: z.enum(CONTRACT_STATUSES).optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    renewalNoticeDays: z.number().int().min(0).max(365).optional(),
    autoRenew: z.boolean().optional(),
    valueMinor: z.number().int().min(0).optional(),
    notes: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Mise à jour invalide.' });
    return;
  }

  const db = getDb();
  const existing = db.prepare('SELECT * FROM contracts WHERE id = ? AND company_id = ?').get(id, companyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Contrat introuvable.' });
    return;
  }

  const d = parsed.data;
  if (d.partnerId) {
    const p = db.prepare('SELECT id FROM partners WHERE id = ? AND company_id = ?').get(d.partnerId, companyId);
    if (!p) {
      res.status(404).json({ error: 'Partenaire introuvable dans cette société.' });
      return;
    }
  }
  if (d.projectId) {
    const pr = db.prepare('SELECT id FROM projects WHERE id = ? AND company_id = ?').get(d.projectId, companyId);
    if (!pr) {
      res.status(404).json({ error: 'Chantier introuvable dans cette société.' });
      return;
    }
  }

  const startDate = d.startDate ?? String(existing.start_date);
  const endDate = d.endDate ?? String(existing.end_date);
  if (endDate < startDate) {
    res.status(400).json({ error: 'La date de fin doit être postérieure à la date de début.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE contracts
     SET title = ?, kind = ?, partner_id = ?, project_id = ?, status = ?, start_date = ?, end_date = ?, renewal_notice_days = ?, auto_renew = ?, value_minor = ?, notes = ?, updated_at = ?
     WHERE id = ? AND company_id = ?`
  ).run(
    d.title ?? String(existing.title),
    d.kind ?? String(existing.kind),
    d.partnerId === undefined ? (existing.partner_id ? String(existing.partner_id) : null) : d.partnerId,
    d.projectId === undefined ? (existing.project_id ? String(existing.project_id) : null) : d.projectId,
    d.status ?? String(existing.status),
    startDate,
    endDate,
    d.renewalNoticeDays ?? Number(existing.renewal_notice_days),
    d.autoRenew !== undefined ? (d.autoRenew ? 1 : 0) : Number(existing.auto_renew),
    d.valueMinor ?? Number(existing.value_minor),
    d.notes !== undefined ? d.notes.trim() : String(existing.notes || ''),
    now,
    id,
    companyId
  );

  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'CONTRACT_UPDATED', 'contracts', id, `Mise à jour du contrat ${String(existing.reference)}.`, { companyId, sessionId: req.auth?.sessionId });
  runMonitoringChecks();
  res.json({ ok: true, id });
});

contractsRouter.post('/contracts/:id/renew', requirePermission('contracts', 'edit'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const schema = z.object({
    newEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    valueMinor: z.number().int().min(0).optional(),
    notes: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Date de renouvellement invalide.' });
    return;
  }

  const db = getDb();
  const existing = db.prepare('SELECT * FROM contracts WHERE id = ? AND company_id = ?').get(id, companyId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Contrat introuvable.' });
    return;
  }
  const now = new Date().toISOString();
  const prevNote = String(existing.notes || '');
  const appendedNote = `${prevNote ? prevNote + '\n' : ''}Renouvelé le ${now.slice(0, 10)} jusqu’au ${parsed.data.newEndDate}${parsed.data.notes ? ` — ${parsed.data.notes}` : ''}.`;
  db.prepare(
    `UPDATE contracts SET status = 'ACTIVE', end_date = ?, value_minor = ?, notes = ?, updated_at = ? WHERE id = ? AND company_id = ?`
  ).run(parsed.data.newEndDate, parsed.data.valueMinor ?? Number(existing.value_minor), appendedNote, now, id, companyId);

  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'CONTRACT_RENEWED', 'contracts', id, `Renouvellement de ${String(existing.reference)} jusqu’au ${parsed.data.newEndDate}.`, { companyId, sessionId: req.auth?.sessionId });
  runMonitoringChecks();
  res.json({ ok: true, id, endDate: parsed.data.newEndDate });
});

contractsRouter.delete('/contracts/:id', requirePermission('contracts', 'delete'), (req, res) => {
  const id = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const db = getDb();
  const existing = db.prepare('SELECT id, reference, title FROM contracts WHERE id = ? AND company_id = ?').get(id, companyId) as
    | { id: string; reference: string; title: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Contrat introuvable.' });
    return;
  }
  db.prepare('DELETE FROM contracts WHERE id = ? AND company_id = ?').run(id, companyId);
  logAudit(req.auth!.user.fullName, req.auth!.user.role, 'CONTRACT_DELETED', 'contracts', id, `Suppression du contrat ${existing.reference} — ${existing.title}.`, { companyId, sessionId: req.auth?.sessionId });
  res.json({ deleted: true, id });
});
