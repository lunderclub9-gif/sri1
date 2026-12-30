import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { createNotification, getDb, logAudit } from '../db';
import { getActiveCompanyId, requireAuth } from '../auth';
import { canAccessDocumentLevel, canSeeCompanyFinancials, hasPermission } from '../../src/domain/rbac';
import { getOfflineBoundary, planSafeMerge, type SyncEntityAction } from '../../src/domain/sync';
import { canTransitionTask } from '../../src/domain/workflow';
import type { TaskStatus } from '../../src/types/domain';
import { runMonitoringChecks } from '../monitor';

export const syncRouter = Router();
syncRouter.use(requireAuth);

const SERVER_ONLY_ACTIONS = new Set<string>([
  'APPROVAL_DECISION',
  'FINANCE_TRANSACTION',
  'STOCK_MOVEMENT',
  'PAYROLL_OPERATION',
]);

function recordConflict(params: {
  companyId: string;
  entityType: string;
  entityId: string;
  recordLabel: string;
  userId: string;
  deviceId: string | null;
  idempotencyKey: string | null;
  baseSnapshot: Record<string, unknown> | null;
  localSnapshot: Record<string, unknown>;
  serverSnapshot: Record<string, unknown>;
  conflictingFields: string[];
}): string {
  const db = getDb();
  const id = `cnf-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO sync_conflicts (
       id, company_id, entity_type, entity_id, record_label, user_id, device_id, idempotency_key,
       base_json, local_json, server_json, conflicting_fields_json, status, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)`
  ).run(
    id,
    params.companyId,
    params.entityType,
    params.entityId,
    params.recordLabel.slice(0, 160),
    params.userId,
    params.deviceId,
    params.idempotencyKey,
    params.baseSnapshot ? JSON.stringify(params.baseSnapshot) : null,
    JSON.stringify(params.localSnapshot),
    JSON.stringify(params.serverSnapshot),
    JSON.stringify(params.conflictingFields),
    new Date().toISOString()
  );
  return id;
}

function mapEmployeeRow(e: Record<string, unknown>) {
  return {
    id: String(e.id),
    employeeCode: String(e.employee_code),
    fullName: String(e.full_name),
    roleTitle: String(e.role_title),
    department: String(e.department),
    contractType: String(e.contract_type),
    contractEndDate: e.contract_end_date ? String(e.contract_end_date) : null,
    phone: String(e.phone || ''),
    email: String(e.email || ''),
    hireDate: String(e.hire_date),
    status: String(e.status),
    skills: String(e.skills || ''),
    assignedProject: e.assigned_project ? String(e.assigned_project) : null,
    attendanceRate: Number(e.attendance_rate),
    version: Number(e.version ?? 1),
    updatedAt: e.updated_at ? String(e.updated_at) : String(e.hire_date),
    clientRecordId: e.client_record_id ? String(e.client_record_id) : null,
    syncState: 'SYNCED' as const,
  };
}

function mapConflictRow(r: Record<string, unknown>) {
  const safeParse = (val: unknown): Record<string, unknown> | null => {
    if (typeof val !== 'string' || !val.trim()) return null;
    try {
      return JSON.parse(val) as Record<string, unknown>;
    } catch {
      return null;
    }
  };
  let conflictingFields: string[] = [];
  if (typeof r.conflicting_fields_json === 'string') {
    try {
      const parsed = JSON.parse(r.conflicting_fields_json);
      if (Array.isArray(parsed)) conflictingFields = parsed.map(String);
    } catch {
      conflictingFields = [];
    }
  }
  return {
    id: String(r.id),
    entityType: String(r.entity_type),
    entityId: String(r.entity_id),
    recordLabel: String(r.record_label),
    deviceId: r.device_id ? String(r.device_id) : null,
    idempotencyKey: r.idempotency_key ? String(r.idempotency_key) : null,
    baseSnapshot: safeParse(r.base_json),
    localSnapshot: safeParse(r.local_json) || {},
    serverSnapshot: safeParse(r.server_json) || {},
    conflictingFields,
    status: String(r.status),
    resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
    resolvedBy: r.resolved_by ? String(r.resolved_by) : null,
    createdAt: String(r.created_at),
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
  };
}

function nextEmployeeCode(db: ReturnType<typeof getDb>, companyId: string): string {
  const count = Number((db.prepare('SELECT COUNT(*) AS cnt FROM employees WHERE company_id = ?').get(companyId) as { cnt: number }).cnt);
  const compTag = companyId === 'default' ? '' : `${companyId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase()}-`;
  let seq = count + 1;
  let code = '';
  do {
    code = `EMP-${compTag}${String(seq).padStart(3, '0')}`;
    seq += 1;
  } while (db.prepare('SELECT 1 FROM employees WHERE company_id = ? AND employee_code = ?').get(companyId, code));
  return code;
}

// --- SYNC STATUS & POLICY MATRIX ---
syncRouter.get('/sync/status', (req, res) => {
  const db = getDb();
  const role = req.auth!.user.role;
  const companyId = getActiveCompanyId(req);
  const isAdmin = role === 'OWNER' || role === 'ADMIN';
  const openConflictsCount = Number(
    (
      isAdmin
        ? db.prepare("SELECT COUNT(*) AS cnt FROM sync_conflicts WHERE status = 'OPEN' AND company_id = ?").get(companyId)
        : db.prepare("SELECT COUNT(*) AS cnt FROM sync_conflicts WHERE status = 'OPEN' AND company_id = ? AND user_id = ?").get(companyId, req.auth!.user.id)
    )?.cnt ?? 0
  );
  const actions: SyncEntityAction[] = [
    'TASK_STATUS',
    'TASK_CREATE',
    'NOTE_CREATE',
    'CALENDAR_EVENT_CREATE',
    'TASK_COMMENT',
    'EMPLOYEE_CREATE',
    'EMPLOYEE_UPDATE',
    'PROJECT_CREATE',
    'DOCUMENT_UPLOAD',
    'APPROVAL_DECISION',
    'FINANCE_TRANSACTION',
    'STOCK_MOVEMENT',
    'PAYROLL_OPERATION',
  ];
  const policies = Object.fromEntries(actions.map((a) => [a, getOfflineBoundary(a)]));

  res.json({
    ok: true,
    serverTime: new Date().toISOString(),
    syncProtocolVersion: 2,
    openConflictsCount,
    policies,
  });
});

// --- INCREMENTAL PULL (Since timestamp; strictly RBAC-scoped) ---
syncRouter.get('/sync/pull', (req, res) => {
  const db = getDb();
  const role = req.auth!.user.role;
  const userId = req.auth!.user.id;
  const companyId = getActiveCompanyId(req);
  const rawSince = typeof req.query.since === 'string' ? req.query.since.trim() : '';
  const since = rawSince && !Number.isNaN(Date.parse(rawSince)) ? rawSince : null;
  const serverTime = new Date().toISOString();
  const showFinance = canSeeCompanyFinancials(role);

  const employees = hasPermission(role, 'hr', 'view')
    ? (since
        ? db
            .prepare('SELECT * FROM employees WHERE company_id = ? AND COALESCE(updated_at, hire_date) > ? ORDER BY employee_code ASC')
            .all(companyId, since)
        : db.prepare('SELECT * FROM employees WHERE company_id = ? ORDER BY employee_code ASC').all(companyId)
      ).map((r) => mapEmployeeRow(r as Record<string, unknown>))
    : [];

  const projects = hasPermission(role, 'projects', 'view')
    ? (since
        ? db.prepare('SELECT * FROM projects WHERE company_id = ? AND updated_at > ? ORDER BY updated_at DESC').all(companyId, since)
        : db.prepare('SELECT * FROM projects WHERE company_id = ? ORDER BY updated_at DESC').all(companyId)
      ).map((r) => ({
        id: String(r.id),
        reference: String(r.reference),
        name: String(r.name),
        customerId: String(r.customer_id),
        siteAddress: String(r.site_address),
        substrate: String(r.substrate),
        surfaceM2: Number(r.surface_m2),
        status: String(r.status),
        progressPercent: Number(r.progress_percent),
        budgetMinor: showFinance ? Number(r.budget_minor) : 0,
        revenueMinor: showFinance ? Number(r.revenue_minor) : 0,
        startDate: String(r.start_date),
        dueDate: String(r.due_date),
        notes: String(r.notes || ''),
        version: Number(r.version ?? 1),
        updatedAt: String(r.updated_at),
        syncState: 'SYNCED' as const,
      }))
    : [];

  const tasks = hasPermission(role, 'planning', 'view')
    ? (since
        ? db.prepare('SELECT * FROM tasks WHERE company_id = ? AND updated_at > ? ORDER BY due_date ASC').all(companyId, since)
        : db.prepare('SELECT * FROM tasks WHERE company_id = ? ORDER BY due_date ASC').all(companyId)
      ).map((t) => ({
        id: String(t.id),
        title: String(t.title),
        description: String(t.description || ''),
        projectId: t.project_id ? String(t.project_id) : null,
        assigneeId: String(t.assignee_id),
        priority: String(t.priority),
        status: String(t.status),
        dueDate: String(t.due_date),
        blockerReason: t.blocker_reason ? String(t.blocker_reason) : null,
        version: Number(t.version ?? 1),
        updatedAt: String(t.updated_at),
        syncState: 'SYNCED' as const,
      }))
    : [];

  const calendarEvents = hasPermission(role, 'calendar', 'view')
    ? (since
        ? db
            .prepare('SELECT * FROM calendar_events WHERE company_id = ? AND COALESCE(updated_at, start_at) > ? ORDER BY start_at ASC')
            .all(companyId, since)
        : db.prepare('SELECT * FROM calendar_events WHERE company_id = ? ORDER BY start_at ASC').all(companyId)
      ).map((ev) => ({
        id: String(ev.id),
        title: String(ev.title),
        description: String(ev.description || ''),
        startAt: String(ev.start_at),
        endAt: String(ev.end_at),
        location: String(ev.location || ''),
        projectId: ev.project_id ? String(ev.project_id) : null,
        participants: String(ev.participants || ''),
        reminderMinutes: Number(ev.reminder_minutes),
        createdBy: String(ev.created_by),
        version: Number(ev.version ?? 1),
        updatedAt: ev.updated_at ? String(ev.updated_at) : String(ev.start_at),
        syncState: 'SYNCED' as const,
      }))
    : [];

  const notes = hasPermission(role, 'notes', 'view')
    ? (since
        ? db
            .prepare("SELECT * FROM notes WHERE company_id = ? AND (visibility = 'SHARED' OR author_id = ?) AND updated_at > ? ORDER BY updated_at DESC")
            .all(companyId, userId, since)
        : db
            .prepare("SELECT * FROM notes WHERE company_id = ? AND (visibility = 'SHARED' OR author_id = ?) ORDER BY updated_at DESC")
            .all(companyId, userId)
      ).map((n) => ({
        id: String(n.id),
        title: String(n.title),
        body: String(n.body),
        visibility: String(n.visibility),
        linkedType: String(n.linked_type),
        linkedId: n.linked_id ? String(n.linked_id) : null,
        linkedLabel: n.linked_label ? String(n.linked_label) : null,
        authorId: String(n.author_id),
        authorName: String(n.author_name),
        version: Number(n.version ?? 1),
        updatedAt: String(n.updated_at),
        syncState: 'SYNCED' as const,
      }))
    : [];

  const notifications = hasPermission(role, 'notifications', 'view')
    ? (since
        ? db
            .prepare(
              `SELECT * FROM notifications
               WHERE company_id = ? AND created_at > ? AND is_archived = 0
                 AND (recipient_role = 'ALL' OR recipient_role = ? OR ? IN ('OWNER','ADMIN'))
               ORDER BY created_at DESC LIMIT 200`
            )
            .all(companyId, since, role, role)
        : db
            .prepare(
              `SELECT * FROM notifications
               WHERE company_id = ? AND is_archived = 0
                 AND (recipient_role = 'ALL' OR recipient_role = ? OR ? IN ('OWNER','ADMIN'))
               ORDER BY created_at DESC LIMIT 200`
            )
            .all(companyId, role, role)
      ).map((n) => ({
        id: String(n.id),
        dedupeKey: String(n.dedupe_key),
        title: String(n.title),
        summary: String(n.summary),
        priority: String(n.priority),
        category: String(n.category || 'GENERAL'),
        dueDate: n.due_date ? String(n.due_date) : null,
        intervalDays: n.interval_days !== null && n.interval_days !== undefined ? Number(n.interval_days) : null,
        isRead: Number(n.is_read) === 1,
        isArchived: Number(n.is_archived) === 1,
        snoozedUntil: n.snoozed_until ? String(n.snoozed_until) : null,
        completedAt: n.completed_at ? String(n.completed_at) : null,
        sensitive: Number(n.sensitive) === 1,
        linkedModule: String(n.linked_module),
        linkedId: n.linked_id ? String(n.linked_id) : null,
        createdAt: String(n.created_at),
      }))
    : [];

  // Read-only offline reference snapshots for local reminders (contracts, assets, stock, docs)
  const stockProducts =
    !since && hasPermission(role, 'stock', 'view')
      ? db.prepare('SELECT id, sku, name, category, unit, warehouse, available_qty, min_qty FROM stock_products WHERE company_id = ?').all(companyId).map((p) => ({
          id: String(p.id),
          sku: String(p.sku),
          name: String(p.name),
          category: String(p.category),
          unit: String(p.unit),
          warehouse: String(p.warehouse),
          availableQty: Number(p.available_qty),
          minQty: Number(p.min_qty),
        }))
      : [];

  const assets =
    !since && hasPermission(role, 'assets', 'view')
      ? db.prepare('SELECT id, code, name, kind, next_maintenance_date, technical_inspection_date, insurance_expiry FROM assets WHERE company_id = ?').all(companyId).map((a) => ({
          id: String(a.id),
          code: String(a.code),
          name: String(a.name),
          kind: String(a.kind),
          nextMaintenanceDate: a.next_maintenance_date ? String(a.next_maintenance_date) : null,
          technicalInspectionDate: a.technical_inspection_date ? String(a.technical_inspection_date) : null,
          insuranceExpiry: a.insurance_expiry ? String(a.insurance_expiry) : null,
        }))
      : [];

  const contracts =
    !since && hasPermission(role, 'contracts', 'view')
      ? db.prepare('SELECT id, reference, title, status, end_date, renewal_notice_days FROM contracts WHERE company_id = ?').all(companyId).map((c) => ({
          id: String(c.id),
          reference: String(c.reference),
          title: String(c.title),
          status: String(c.status),
          endDate: String(c.end_date),
          renewalNoticeDays: Number(c.renewal_notice_days),
        }))
      : [];

  const documents =
    !since && hasPermission(role, 'documents', 'view')
      ? db
          .prepare('SELECT id, title, linked_label, expires_at, is_trashed, access_level, category, file_name FROM documents WHERE company_id = ? AND is_trashed = 0')
          .all(companyId)
          .filter((d) => canAccessDocumentLevel(role, String(d.access_level)))
          .map((d) => ({
            id: String(d.id),
            title: String(d.title),
            linkedLabel: d.linked_label ? String(d.linked_label) : null,
            expiresAt: d.expires_at ? String(d.expires_at) : null,
            isTrashed: false,
            accessLevel: String(d.access_level),
            category: String(d.category),
            fileName: String(d.file_name),
          }))
      : [];

  const isAdmin = role === 'OWNER' || role === 'ADMIN';
  const openConflictsCount = Number(
    (
      isAdmin
        ? db.prepare("SELECT COUNT(*) AS cnt FROM sync_conflicts WHERE status = 'OPEN' AND company_id = ?").get(companyId)
        : db.prepare("SELECT COUNT(*) AS cnt FROM sync_conflicts WHERE status = 'OPEN' AND company_id = ? AND user_id = ?").get(companyId, userId)
    )?.cnt ?? 0
  );

  res.json({
    serverTime,
    since,
    incremental: Boolean(since),
    openConflictsCount,
    changes: {
      employees,
      projects,
      tasks,
      calendarEvents,
      notes,
      notifications,
      stockProducts,
      assets,
      contracts,
      documents,
    },
  });
});

// --- IDEMPOTENT MULTI-OP PUSH WITH POLICY ENFORCEMENT & CONFLICT DETECTION ---
const pushOpSchema = z.object({
  idempotencyKey: z.string().min(4).max(128),
  entityType: z.string().min(2).max(40),
  method: z.enum(['POST', 'PATCH', 'PUT']).default('POST'),
  endpoint: z.string().max(180).optional(),
  payload: z.record(z.string(), z.unknown()),
  deviceId: z.string().max(100).optional(),
  clientRecordId: z.string().max(100).optional(),
  expectedVersion: z.number().int().min(1).optional(),
  baseSnapshot: z.record(z.string(), z.unknown()).nullable().optional(),
  operationVersion: z.number().int().min(1).optional(),
});

syncRouter.post('/sync/push', (req, res) => {
  const schema = z.object({
    deviceId: z.string().max(100).optional(),
    operations: z.array(pushOpSchema).min(1).max(50),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Lot de synchronisation invalide.' });
    return;
  }

  const db = getDb();
  const user = req.auth!.user;
  const companyId = getActiveCompanyId(req);
  const now = new Date().toISOString();
  const results: Array<{
    idempotencyKey: string;
    status: 'SYNCED' | 'DUPLICATE' | 'CONFLICT' | 'POLICY_REJECTED' | 'FORBIDDEN' | 'ERROR';
    entityId?: string;
    version?: number;
    conflictId?: string;
    conflictingFields?: string[];
    serverRecord?: Record<string, unknown>;
    error?: string;
  }> = [];

  for (const op of parsed.data.operations) {
    const deviceId = op.deviceId || parsed.data.deviceId || null;

    // 1. Check idempotency replay first (prevents duplicate inserts across retries)
    const replay = db
      .prepare('SELECT status_code, response_json FROM sync_operations WHERE idempotency_key = ?')
      .get(op.idempotencyKey) as { status_code: number; response_json: string } | undefined;
    if (replay) {
      let parsedReplay: Record<string, unknown> = {};
      try {
        parsedReplay = JSON.parse(replay.response_json) as Record<string, unknown>;
      } catch {
        parsedReplay = {};
      }
      results.push({
        idempotencyKey: op.idempotencyKey,
        status: 'DUPLICATE',
        entityId: parsedReplay.id ? String(parsedReplay.id) : undefined,
        version: typeof parsedReplay.version === 'number' ? parsedReplay.version : undefined,
      });
      continue;
    }

    // 2. Enforce strict offline policy — never silently accept financial/stock/approval/payroll offline ops
    if (SERVER_ONLY_ACTIONS.has(op.entityType)) {
      results.push({
        idempotencyKey: op.idempotencyKey,
        status: 'POLICY_REJECTED',
        error: 'Cette opération sensible (finance, stock, paie ou approbation) exige une validation directe en ligne sur le serveur.',
      });
      continue;
    }

    try {
      let responseStatus = 200;
      let responseBody: Record<string, unknown> = {};
      let resultEntry: (typeof results)[number] | null = null;

      if (op.entityType === 'EMPLOYEE_CREATE') {
        if (!hasPermission(user.role, 'hr', 'create')) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'FORBIDDEN', error: 'Permission RH insuffisante pour créer un collaborateur.' });
          continue;
        }
        const empSchema = z.object({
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
        });
        const ep = empSchema.safeParse(op.payload);
        if (!ep.success) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'ERROR', error: ep.error.issues[0]?.message || 'Collaborateur invalide.' });
          continue;
        }
        const clientRecId = op.clientRecordId || op.idempotencyKey;
        const existingByClient = db
          .prepare('SELECT * FROM employees WHERE client_record_id = ? AND company_id = ?')
          .get(clientRecId, companyId) as Record<string, unknown> | undefined;
        if (existingByClient) {
          resultEntry = {
            idempotencyKey: op.idempotencyKey,
            status: 'DUPLICATE',
            entityId: String(existingByClient.id),
            version: Number(existingByClient.version ?? 1),
          };
          responseBody = mapEmployeeRow(existingByClient);
        } else {
          const id = `emp-${crypto.randomUUID().slice(0, 8)}`;
          const code = nextEmployeeCode(db, companyId);
          db.prepare(
            `INSERT INTO employees (id, company_id, employee_code, full_name, role_title, department, contract_type, phone, email, hire_date, contract_end_date, status, skills, assigned_project, attendance_rate, version, updated_at, client_record_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, 100, 1, ?, ?)`
          ).run(
            id,
            companyId,
            code,
            ep.data.fullName.trim(),
            ep.data.roleTitle.trim(),
            ep.data.department.trim(),
            ep.data.contractType,
            ep.data.phone || '',
            ep.data.email || '',
            ep.data.hireDate || now.slice(0, 10),
            ep.data.contractEndDate || null,
            ep.data.skills || '',
            ep.data.assignedProject || null,
            now,
            clientRecId
          );
          logAudit(user.fullName, user.role, 'EMPLOYEE_SYNC_CREATED', 'hr', id, `Synchronisation offline : ajout de ${ep.data.fullName.trim()} (${code}).`, { companyId, sessionId: req.auth?.sessionId });
          runMonitoringChecks();
          responseStatus = 201;
          responseBody = { id, code, version: 1, updatedAt: now };
          resultEntry = { idempotencyKey: op.idempotencyKey, status: 'SYNCED', entityId: id, version: 1 };
        }
      } else if (op.entityType === 'EMPLOYEE_UPDATE') {
        if (!hasPermission(user.role, 'hr', 'edit')) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'FORBIDDEN', error: 'Permission RH insuffisante pour modifier un collaborateur.' });
          continue;
        }
        const empId = String(op.payload.id || op.endpoint?.split('/').pop() || '');
        const existing = db.prepare('SELECT * FROM employees WHERE id = ? AND company_id = ?').get(empId, companyId) as Record<string, unknown> | undefined;
        if (!existing) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'ERROR', error: 'Collaborateur introuvable sur le serveur.' });
          continue;
        }
        const currentVersion = Number(existing.version ?? 1);
        const serverMapped = mapEmployeeRow(existing);
        if (op.expectedVersion !== undefined && op.expectedVersion !== currentVersion) {
          const mergePlan = planSafeMerge(op.baseSnapshot ?? null, op.payload, serverMapped);
          if (mergePlan.canAutoMerge) {
            const m = mergePlan.merged;
            const nextVer = currentVersion + 1;
            db.prepare(
              `UPDATE employees
               SET full_name = ?, role_title = ?, department = ?, contract_type = ?, contract_end_date = ?, status = ?, phone = ?, email = ?, skills = ?, assigned_project = ?, version = ?, updated_at = ?
               WHERE id = ? AND company_id = ?`
            ).run(
              String(m.fullName ?? existing.full_name),
              String(m.roleTitle ?? existing.role_title),
              String(m.department ?? existing.department),
              String(m.contractType ?? existing.contract_type),
              m.contractEndDate === null ? null : String(m.contractEndDate ?? existing.contract_end_date ?? '') || null,
              String(m.status ?? existing.status),
              String(m.phone ?? existing.phone),
              String(m.email ?? existing.email),
              String(m.skills ?? existing.skills),
              m.assignedProject === null ? null : String(m.assignedProject ?? existing.assigned_project ?? '') || null,
              nextVer,
              now,
              empId,
              companyId
            );
            logAudit(user.fullName, user.role, 'EMPLOYEE_SYNC_MERGED', 'hr', empId, `Fusion automatique sans conflit (${mergePlan.autoMergedFields.join(', ') || 'aucun champ'}) sur ${String(existing.employee_code)}.`, { companyId, sessionId: req.auth?.sessionId });
            responseBody = { id: empId, version: nextVer, mergedFields: mergePlan.autoMergedFields };
            resultEntry = { idempotencyKey: op.idempotencyKey, status: 'SYNCED', entityId: empId, version: nextVer };
          } else {
            const conflictId = recordConflict({
              companyId,
              entityType: 'employee',
              entityId: empId,
              recordLabel: `${serverMapped.employeeCode} · ${serverMapped.fullName}`,
              userId: user.id,
              deviceId,
              idempotencyKey: op.idempotencyKey,
              baseSnapshot: op.baseSnapshot ?? null,
              localSnapshot: op.payload,
              serverSnapshot: serverMapped,
              conflictingFields: mergePlan.conflictingFields,
            });
            results.push({
              idempotencyKey: op.idempotencyKey,
              status: 'CONFLICT',
              entityId: empId,
              version: currentVersion,
              conflictId,
              conflictingFields: mergePlan.conflictingFields,
              serverRecord: serverMapped,
              error: `Conflit de version sur ${serverMapped.fullName} (champs : ${mergePlan.conflictingFields.join(', ')}).`,
            });
            continue;
          }
        } else {
          const nextVer = currentVersion + 1;
          db.prepare(
            `UPDATE employees
             SET full_name = ?, role_title = ?, department = ?, contract_type = ?, contract_end_date = ?, status = ?, phone = ?, email = ?, skills = ?, assigned_project = ?, version = ?, updated_at = ?
             WHERE id = ? AND company_id = ?`
          ).run(
            String(op.payload.fullName ?? existing.full_name).trim(),
            String(op.payload.roleTitle ?? existing.role_title).trim(),
            String(op.payload.department ?? existing.department).trim(),
            String(op.payload.contractType ?? existing.contract_type),
            op.payload.contractEndDate === undefined
              ? (existing.contract_end_date ? String(existing.contract_end_date) : null)
              : (op.payload.contractEndDate ? String(op.payload.contractEndDate) : null),
            String(op.payload.status ?? existing.status),
            String(op.payload.phone ?? existing.phone),
            String(op.payload.email ?? existing.email),
            String(op.payload.skills ?? existing.skills),
            op.payload.assignedProject === undefined
              ? (existing.assigned_project ? String(existing.assigned_project) : null)
              : (op.payload.assignedProject ? String(op.payload.assignedProject) : null),
            nextVer,
            now,
            empId,
            companyId
          );
          logAudit(user.fullName, user.role, 'EMPLOYEE_SYNC_UPDATED', 'hr', empId, `Synchronisation offline : mise à jour de ${String(existing.employee_code)}.`, { companyId, sessionId: req.auth?.sessionId });
          responseBody = { id: empId, version: nextVer, updatedAt: now };
          resultEntry = { idempotencyKey: op.idempotencyKey, status: 'SYNCED', entityId: empId, version: nextVer };
        }
      } else if (op.entityType === 'TASK_CREATE') {
        if (!hasPermission(user.role, 'planning', 'create')) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'FORBIDDEN', error: 'Permission insuffisante pour créer une tâche.' });
          continue;
        }
        const tSchema = z.object({
          title: z.string().min(2).max(160),
          description: z.string().max(600).optional(),
          projectId: z.string().nullable().optional(),
          assigneeId: z.string().min(1).optional(),
          priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
          dueDate: z.string().min(8),
        });
        const tp = tSchema.safeParse(op.payload);
        if (!tp.success) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'ERROR', error: tp.error.issues[0]?.message || 'Tâche invalide.' });
          continue;
        }
        const id = `tsk-${crypto.randomUUID().slice(0, 8)}`;
        const assigneeId = tp.data.assigneeId || user.id;
        db.prepare(
          `INSERT INTO tasks (id, title, description, project_id, assignee_id, priority, status, due_date, version, company_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'TODO', ?, 1, ?, ?)`
        ).run(id, tp.data.title.trim(), tp.data.description?.trim() || '', tp.data.projectId || null, assigneeId, tp.data.priority, tp.data.dueDate, companyId, now);
        createNotification({
          dedupeKey: `TASK_ASSIGNED:${id}:${assigneeId}`,
          title: `Tâche assignée : ${tp.data.title.trim()}`,
          summary: `Échéance prévue le ${tp.data.dueDate}.`,
          priority: tp.data.priority,
          linkedModule: 'planning',
          linkedId: id,
        });
        logAudit(user.fullName, user.role, 'TASK_SYNC_CREATED', 'task', id, `Synchronisation offline : création tâche « ${tp.data.title.trim()} ».`, { companyId, sessionId: req.auth?.sessionId });
        responseStatus = 201;
        responseBody = { id, version: 1 };
        resultEntry = { idempotencyKey: op.idempotencyKey, status: 'SYNCED', entityId: id, version: 1 };
      } else if (op.entityType === 'TASK_STATUS') {
        if (!hasPermission(user.role, 'planning', 'edit')) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'FORBIDDEN', error: 'Permission insuffisante pour modifier cette tâche.' });
          continue;
        }
        const taskId = String(op.payload.id || op.endpoint?.split('/').pop() || '');
        const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND company_id = ?').get(taskId, companyId) as Record<string, unknown> | undefined;
        if (!existing) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'ERROR', error: 'Tâche introuvable.' });
          continue;
        }
        const currentVersion = Number(existing.version ?? 1);
        const nextStatus = String(op.payload.status || existing.status) as TaskStatus;
        if (op.expectedVersion !== undefined && op.expectedVersion !== currentVersion && nextStatus !== String(existing.status)) {
          const serverSnap = {
            id: String(existing.id),
            title: String(existing.title),
            status: String(existing.status),
            blockerReason: existing.blocker_reason ? String(existing.blocker_reason) : null,
            version: currentVersion,
          };
          const conflictId = recordConflict({
            companyId,
            entityType: 'task',
            entityId: taskId,
            recordLabel: String(existing.title),
            userId: user.id,
            deviceId,
            idempotencyKey: op.idempotencyKey,
            baseSnapshot: op.baseSnapshot ?? null,
            localSnapshot: { status: nextStatus, blockerReason: op.payload.blockerReason ?? null },
            serverSnapshot: serverSnap,
            conflictingFields: ['status'],
          });
          results.push({
            idempotencyKey: op.idempotencyKey,
            status: 'CONFLICT',
            entityId: taskId,
            version: currentVersion,
            conflictId,
            conflictingFields: ['status'],
            serverRecord: serverSnap,
            error: `Conflit sur la tâche « ${String(existing.title)} » (modifiée sur un autre appareil).`,
          });
          continue;
        }
        if (!canTransitionTask(String(existing.status) as TaskStatus, nextStatus)) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'CONFLICT', entityId: taskId, error: `Transition invalide : ${String(existing.status)} → ${nextStatus}.` });
          continue;
        }
        const nextVer = currentVersion + 1;
        const blocker = nextStatus === 'BLOCKED' ? String(op.payload.blockerReason || existing.blocker_reason || 'Blocage terrain.').slice(0, 300) : null;
        db.prepare('UPDATE tasks SET status = ?, blocker_reason = ?, version = ?, updated_at = ? WHERE id = ?').run(nextStatus, blocker, nextVer, now, taskId);
        responseBody = { id: taskId, status: nextStatus, version: nextVer };
        resultEntry = { idempotencyKey: op.idempotencyKey, status: 'SYNCED', entityId: taskId, version: nextVer };
      } else if (op.entityType === 'NOTE_CREATE') {
        if (!hasPermission(user.role, 'notes', 'create')) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'FORBIDDEN', error: 'Permission insuffisante pour créer une note.' });
          continue;
        }
        const nSchema = z.object({
          title: z.string().min(2).max(120),
          body: z.string().min(1).max(2000),
          visibility: z.enum(['PRIVATE', 'SHARED']).default('SHARED'),
          linkedType: z.enum(['PROJECT', 'TASK', 'CUSTOMER', 'ASSET', 'NONE']).default('NONE'),
          linkedId: z.string().nullable().optional(),
          linkedLabel: z.string().max(120).nullable().optional(),
        });
        const np = nSchema.safeParse(op.payload);
        if (!np.success) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'ERROR', error: np.error.issues[0]?.message || 'Note invalide.' });
          continue;
        }
        const id = `note-${crypto.randomUUID().slice(0, 8)}`;
        db.prepare(
          `INSERT INTO notes (id, title, body, visibility, linked_type, linked_id, linked_label, author_id, author_name, version, company_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        ).run(id, np.data.title.trim(), np.data.body.trim(), np.data.visibility, np.data.linkedType, np.data.linkedId || null, np.data.linkedLabel || null, user.id, user.fullName, companyId, now);
        responseStatus = 201;
        responseBody = { id, version: 1 };
        resultEntry = { idempotencyKey: op.idempotencyKey, status: 'SYNCED', entityId: id, version: 1 };
      } else if (op.entityType === 'CALENDAR_EVENT_CREATE') {
        if (!hasPermission(user.role, 'calendar', 'create')) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'FORBIDDEN', error: 'Permission insuffisante pour créer un événement.' });
          continue;
        }
        const cSchema = z.object({
          title: z.string().min(2).max(160),
          description: z.string().max(400).optional(),
          startAt: z.string().min(10),
          endAt: z.string().min(10).optional(),
          location: z.string().max(160).optional(),
          projectId: z.string().nullable().optional(),
          participants: z.string().max(240).optional(),
          reminderMinutes: z.number().int().min(0).max(1440).default(30),
        });
        const cp = cSchema.safeParse(op.payload);
        if (!cp.success) {
          results.push({ idempotencyKey: op.idempotencyKey, status: 'ERROR', error: cp.error.issues[0]?.message || 'Événement invalide.' });
          continue;
        }
        const id = `ev-${crypto.randomUUID().slice(0, 8)}`;
        db.prepare(
          `INSERT INTO calendar_events (id, title, description, start_at, end_at, location, project_id, participants, reminder_minutes, created_by, version, company_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        ).run(id, cp.data.title.trim(), cp.data.description?.trim() || '', cp.data.startAt, cp.data.endAt || cp.data.startAt, cp.data.location?.trim() || '', cp.data.projectId || null, cp.data.participants?.trim() || user.fullName, cp.data.reminderMinutes, user.fullName, companyId, now);
        responseStatus = 201;
        responseBody = { id, version: 1 };
        resultEntry = { idempotencyKey: op.idempotencyKey, status: 'SYNCED', entityId: id, version: 1 };
      } else {
        results.push({ idempotencyKey: op.idempotencyKey, status: 'ERROR', error: `Type d’opération non pris en charge : ${op.entityType}` });
        continue;
      }

      if (resultEntry) {
        db.prepare(
          `INSERT OR IGNORE INTO sync_operations (idempotency_key, user_id, endpoint, method, status_code, response_json, created_at, device_id, operation_version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          op.idempotencyKey,
          user.id,
          op.endpoint || `/api/sync/push:${op.entityType}`,
          op.method,
          responseStatus,
          JSON.stringify(responseBody),
          now,
          deviceId,
          op.operationVersion ?? 1
        );
        results.push(resultEntry);
      }
    } catch (err) {
      results.push({
        idempotencyKey: op.idempotencyKey,
        status: 'ERROR',
        error: err instanceof Error ? err.message : 'Erreur de synchronisation.',
      });
    }
  }

  res.json({
    ok: true,
    serverTime: now,
    results,
  });
});

// --- CONFLICT LIST & RESOLUTION ---
syncRouter.get('/sync/conflicts', (req, res) => {
  const db = getDb();
  const role = req.auth!.user.role;
  const companyId = getActiveCompanyId(req);
  const includeResolved = req.query.includeResolved === 'true';
  const isAdmin = role === 'OWNER' || role === 'ADMIN';

  const rows = (
    isAdmin
      ? db
          .prepare(`SELECT * FROM sync_conflicts WHERE company_id = ? ${includeResolved ? '' : "AND status = 'OPEN'"} ORDER BY created_at DESC LIMIT 100`)
          .all(companyId)
      : db
          .prepare(`SELECT * FROM sync_conflicts WHERE company_id = ? AND user_id = ? ${includeResolved ? '' : "AND status = 'OPEN'"} ORDER BY created_at DESC LIMIT 100`)
          .all(companyId, req.auth!.user.id)
  ) as Array<Record<string, unknown>>;

  res.json(rows.map(mapConflictRow));
});

syncRouter.post('/sync/conflicts/:id/resolve', (req, res) => {
  const conflictId = String(req.params.id);
  const companyId = getActiveCompanyId(req);
  const schema = z.object({
    resolution: z.enum(['KEEP_LOCAL', 'KEEP_SERVER', 'MERGE_SAFE']),
    mergedPayload: z.record(z.string(), z.unknown()).optional(),
    note: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Résolution invalide.' });
    return;
  }

  const db = getDb();
  const row = db.prepare('SELECT * FROM sync_conflicts WHERE id = ? AND company_id = ?').get(conflictId, companyId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Conflit introuvable.' });
    return;
  }
  const user = req.auth!.user;
  const isAdmin = user.role === 'OWNER' || user.role === 'ADMIN';
  if (!isAdmin && String(row.user_id) !== user.id) {
    res.status(403).json({ error: 'Accès non autorisé à ce conflit.' });
    return;
  }
  if (String(row.status) !== 'OPEN') {
    res.status(409).json({ error: 'Ce conflit a déjà été résolu.' });
    return;
  }

  const conflict = mapConflictRow(row);
  const now = new Date().toISOString();
  const chosenPayload =
    parsed.data.resolution === 'KEEP_LOCAL'
      ? conflict.localSnapshot
      : parsed.data.resolution === 'MERGE_SAFE'
        ? (parsed.data.mergedPayload || { ...conflict.serverSnapshot, ...conflict.localSnapshot })
        : conflict.serverSnapshot;

  if (parsed.data.resolution !== 'KEEP_SERVER') {
    if (conflict.entityType === 'employee') {
      if (!hasPermission(user.role, 'hr', 'edit')) {
        res.status(403).json({ error: 'Permission RH insuffisante.' });
        return;
      }
      const existing = db.prepare('SELECT * FROM employees WHERE id = ? AND company_id = ?').get(conflict.entityId, companyId) as Record<string, unknown> | undefined;
      if (existing) {
        db.prepare(
          `UPDATE employees
           SET full_name = ?, role_title = ?, department = ?, contract_type = ?, contract_end_date = ?, status = ?, phone = ?, email = ?, skills = ?, assigned_project = ?, version = version + 1, updated_at = ?
           WHERE id = ? AND company_id = ?`
        ).run(
          String(chosenPayload.fullName ?? existing.full_name).trim(),
          String(chosenPayload.roleTitle ?? existing.role_title).trim(),
          String(chosenPayload.department ?? existing.department).trim(),
          String(chosenPayload.contractType ?? existing.contract_type),
          chosenPayload.contractEndDate === null ? null : String(chosenPayload.contractEndDate ?? existing.contract_end_date ?? '') || null,
          String(chosenPayload.status ?? existing.status),
          String(chosenPayload.phone ?? existing.phone),
          String(chosenPayload.email ?? existing.email),
          String(chosenPayload.skills ?? existing.skills),
          chosenPayload.assignedProject === null ? null : String(chosenPayload.assignedProject ?? existing.assigned_project ?? '') || null,
          now,
          conflict.entityId,
          companyId
        );
      }
    } else if (conflict.entityType === 'task') {
      if (!hasPermission(user.role, 'planning', 'edit')) {
        res.status(403).json({ error: 'Permission tâches insuffisante.' });
        return;
      }
      const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND company_id = ?').get(conflict.entityId, companyId) as Record<string, unknown> | undefined;
      if (existing && chosenPayload.status) {
        const nextStatus = String(chosenPayload.status) as TaskStatus;
        if (!canTransitionTask(String(existing.status) as TaskStatus, nextStatus)) {
          res.status(409).json({ error: `Transition de tâche invalide : ${String(existing.status)} → ${nextStatus}.` });
          return;
        }
        const blocker = nextStatus === 'BLOCKED' ? String(chosenPayload.blockerReason || existing.blocker_reason || 'Blocage terrain.') : null;
        db.prepare('UPDATE tasks SET status = ?, blocker_reason = ?, version = version + 1, updated_at = ? WHERE id = ? AND company_id = ?').run(nextStatus, blocker, now, conflict.entityId, companyId);
      }
    }
  }

  const nextStatus =
    parsed.data.resolution === 'KEEP_LOCAL'
      ? 'RESOLVED_LOCAL'
      : parsed.data.resolution === 'MERGE_SAFE'
        ? 'RESOLVED_MERGED'
        : 'RESOLVED_SERVER';

  db.prepare(
    `UPDATE sync_conflicts
     SET status = ?, resolution_note = ?, resolved_by = ?, resolved_at = ?
     WHERE id = ?`
  ).run(nextStatus, parsed.data.note?.trim() || null, user.fullName, now, conflictId);

  logAudit(
    user.fullName,
    user.role,
    'SYNC_CONFLICT_RESOLVED',
    conflict.entityType,
    conflict.entityId,
    `Conflit ${conflict.recordLabel} résolu (${nextStatus}).`,
    { companyId, sessionId: req.auth?.sessionId }
  );

  res.json({ ok: true, id: conflictId, status: nextStatus, resolvedAt: now });
});
