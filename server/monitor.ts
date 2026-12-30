import crypto from 'node:crypto';
import { createDatabaseBackup, createNotification, getDb, logAudit } from './db';
import { evaluateReminderRules, type MonitoringSnapshot, type ReminderRuleConfig } from '../src/domain/reminders';
import type { NotificationCategory, PriorityLevel } from '../src/types/domain';

let monitorTimer: NodeJS.Timeout | null = null;
let lastAutoBackupCheckAt = 0;

function parseIntervals(raw: unknown, fallbackDaysAhead: number): number[] {
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const nums = parsed.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 0 && n <= 365);
        if (nums.length > 0) return Array.from(new Set(nums)).sort((a, b) => b - a);
      }
    } catch {
      // Fallback to single threshold below.
    }
  }
  return [Math.max(0, Math.round(fallbackDaysAhead || 0))];
}

export type MonitorTriggerSource = 'boot' | 'interval' | 'manual' | 'catchup';

export interface MonitoringRunResult {
  runId: string;
  triggerSource: MonitorTriggerSource;
  checkedAt: string;
  alertsEvaluated: number;
  inserted: number;
  skippedDuplicates: number;
  gapMinutes: number | null;
}

export function runMonitoringChecks(triggerSource: MonitorTriggerSource = 'manual'): MonitoringRunResult {
  const db = getDb();
  const startedAt = new Date().toISOString();
  const todayIso = startedAt.slice(0, 10);
  const runId = `run-${crypto.randomUUID().slice(0, 8)}`;

  const lastRunRow = db
    .prepare('SELECT finished_at FROM monitor_runs ORDER BY finished_at DESC LIMIT 1')
    .get() as { finished_at?: string } | undefined;
  let gapMinutes: number | null = null;
  let effectiveTrigger: MonitorTriggerSource = triggerSource;
  if (lastRunRow?.finished_at) {
    const deltaMs = Date.parse(startedAt) - Date.parse(lastRunRow.finished_at);
    if (!Number.isNaN(deltaMs) && deltaMs >= 0) {
      gapMinutes = Math.round(deltaMs / 60_000);
      if (triggerSource === 'boot' && gapMinutes >= 30) {
        effectiveTrigger = 'catchup';
      }
    }
  }

  let scannedCount = 0;
  let inserted = 0;
  let skippedDuplicates = 0;

  try {
    const ruleRows = db.prepare('SELECT * FROM notification_rules').all();
    const rules: ReminderRuleConfig[] = ruleRows.map((r) => {
      const daysAhead = Number(r.days_ahead);
      return {
        ruleKey: String(r.rule_key) as ReminderRuleConfig['ruleKey'],
        daysAhead,
        intervalsDays: parseIntervals(r.intervals_json, daysAhead),
        overdueEnabled: r.overdue_enabled === undefined ? true : Number(r.overdue_enabled) === 1,
        category: (r.category ? String(r.category) : 'DEADLINE') as NotificationCategory,
        priority: String(r.priority) as PriorityLevel,
        enabled: Number(r.enabled) === 1,
        repeatIntervalHours: Number(r.repeat_interval_hours),
      };
    });

    const companies = db
      .prepare('SELECT id FROM companies WHERE is_active = 1')
      .all() as Array<{ id: string }>;
    const companyIds = companies.length > 0 ? companies.map((c) => String(c.id)) : ['default'];

    for (const companyId of companyIds) {
      const snapshot: MonitoringSnapshot = {
        assets: db
          .prepare('SELECT id, code, name, next_maintenance_date, technical_inspection_date, insurance_expiry FROM assets WHERE company_id = ?')
          .all(companyId)
          .map((a) => ({
            id: String(a.id),
            code: String(a.code),
            name: String(a.name),
            nextMaintenanceDate: a.next_maintenance_date ? String(a.next_maintenance_date) : null,
            technicalInspectionDate: a.technical_inspection_date ? String(a.technical_inspection_date) : null,
            insuranceExpiry: a.insurance_expiry ? String(a.insurance_expiry) : null,
          })),
        contracts: db
          .prepare('SELECT id, reference, title, status, end_date, renewal_notice_days FROM contracts WHERE company_id = ?')
          .all(companyId)
          .map((c) => ({
            id: String(c.id),
            reference: String(c.reference),
            title: String(c.title),
            status: String(c.status),
            endDate: String(c.end_date),
            renewalNoticeDays: Number(c.renewal_notice_days),
          })),
        employees: db
          .prepare('SELECT id, employee_code, full_name, contract_type, contract_end_date, status FROM employees WHERE company_id = ?')
          .all(companyId)
          .map((e) => ({
            id: String(e.id),
            employeeCode: String(e.employee_code),
            fullName: String(e.full_name),
            contractType: String(e.contract_type),
            contractEndDate: e.contract_end_date ? String(e.contract_end_date) : null,
            status: String(e.status),
          })),
        documents: db
          .prepare('SELECT id, title, linked_label, expires_at, is_trashed, access_level FROM documents WHERE company_id = ?')
          .all(companyId)
          .map((d) => ({
            id: String(d.id),
            title: String(d.title),
            linkedLabel: d.linked_label ? String(d.linked_label) : null,
            expiresAt: d.expires_at ? String(d.expires_at) : null,
            isTrashed: Number(d.is_trashed) === 1,
            accessLevel: String(d.access_level),
          })),
        stockProducts: db
          .prepare('SELECT id, sku, name, available_qty, min_qty, unit FROM stock_products WHERE company_id = ?')
          .all(companyId)
          .map((p) => ({
            id: String(p.id),
            sku: String(p.sku),
            name: String(p.name),
            availableQty: Number(p.available_qty),
            minQty: Number(p.min_qty),
            unit: String(p.unit),
          })),
        invoices: db
          .prepare(
            `SELECT i.id, i.number, i.due_date, i.status, i.total_ttc_minor, i.paid_minor, c.name AS customer_name
             FROM invoices i JOIN partners c ON c.id = i.customer_id AND c.company_id = i.company_id
             WHERE i.company_id = ? AND i.type = 'INVOICE'`
          )
          .all(companyId)
          .map((i) => ({
            id: String(i.id),
            number: String(i.number),
            customerName: String(i.customer_name),
            dueDate: String(i.due_date),
            status: String(i.status),
            remainingMinor: Math.max(0, Number(i.total_ttc_minor) - Number(i.paid_minor)),
          })),
        tasks: db
          .prepare('SELECT id, title, status, due_date FROM tasks WHERE company_id = ?')
          .all(companyId)
          .map((t) => ({
            id: String(t.id),
            title: String(t.title),
            status: String(t.status),
            dueDate: String(t.due_date),
          })),
        projects: db
          .prepare('SELECT id, reference, name, status, due_date, progress_percent FROM projects WHERE company_id = ?')
          .all(companyId)
          .map((p) => ({
            id: String(p.id),
            reference: String(p.reference),
            name: String(p.name),
            status: String(p.status),
            dueDate: String(p.due_date),
            progressPercent: Number(p.progress_percent),
          })),
        calendarEvents: db
          .prepare('SELECT id, title, start_at, location, reminder_minutes FROM calendar_events WHERE company_id = ?')
          .all(companyId)
          .map((ev) => ({
            id: String(ev.id),
            title: String(ev.title),
            startAt: String(ev.start_at),
            location: String(ev.location || ''),
            reminderMinutes: Number(ev.reminder_minutes || 30),
          })),
        leaveRequests: db
          .prepare(
            `SELECT l.id, l.leave_type, l.start_date, l.end_date, l.status, e.full_name AS employee_name
             FROM leave_requests l JOIN employees e ON e.id = l.employee_id AND e.company_id = ?
             WHERE l.company_id = ?`
          )
          .all(companyId, companyId)
          .map((l) => ({
            id: String(l.id),
            employeeName: String(l.employee_name),
            leaveType: String(l.leave_type),
            startDate: String(l.start_date),
            endDate: String(l.end_date),
            status: String(l.status),
          })),
      };

      // Update overdue contracts status strictly within this company (deterministic lifecycle)
      db.prepare(
        "UPDATE contracts SET status = 'EXPIRED', updated_at = ? WHERE company_id = ? AND status = 'ACTIVE' AND end_date < ?"
      ).run(startedAt, companyId, todayIso);

      const alerts = evaluateReminderRules(snapshot, rules, todayIso, startedAt);
      scannedCount += alerts.length;

      for (const alert of alerts) {
        const created = createNotification({
          companyId,
          dedupeKey: alert.dedupeKey,
          recipientRole: alert.recipientRole,
          title: alert.title,
          summary: alert.summary,
          priority: alert.priority,
          category: alert.category,
          ruleKey: alert.ruleKey,
          eventKey: alert.eventKey,
          intervalDays: alert.intervalDays,
          dueDate: alert.dueDate,
          sensitive: alert.sensitive,
          linkedModule: alert.linkedModule,
          linkedId: alert.linkedId,
        });
        if (created) {
          inserted += 1;
        } else {
          skippedDuplicates += 1;
        }
      }
    }

    const finishedAt = new Date().toISOString();
    db.prepare('UPDATE notification_rules SET last_run_at = ? WHERE enabled = 1').run(finishedAt);
    db.prepare(
      `INSERT INTO monitor_runs (id, trigger_source, started_at, finished_at, scanned_count, inserted_count, skipped_duplicates, error_count, error_message, gap_minutes)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`
    ).run(runId, effectiveTrigger, startedAt, finishedAt, scannedCount, inserted, skippedDuplicates, gapMinutes);

    // Keep last 200 run records to avoid unbounded growth on low-RAM PCs.
    db.prepare(
      'DELETE FROM monitor_runs WHERE id NOT IN (SELECT id FROM monitor_runs ORDER BY finished_at DESC LIMIT 200)'
    ).run();

    return {
      runId,
      triggerSource: effectiveTrigger,
      checkedAt: finishedAt,
      alertsEvaluated: scannedCount,
      inserted,
      skippedDuplicates,
      gapMinutes,
    };
  } catch (err) {
    const finishedAt = new Date().toISOString();
    const message = err instanceof Error ? err.message : String(err);
    try {
      db.prepare(
        `INSERT INTO monitor_runs (id, trigger_source, started_at, finished_at, scanned_count, inserted_count, skipped_duplicates, error_count, error_message, gap_minutes)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      ).run(runId, effectiveTrigger, startedAt, finishedAt, scannedCount, inserted, skippedDuplicates, message, gapMinutes);
    } catch {
      // Ignore secondary logging failures
    }
    throw err;
  }
}

async function maybeRunAutoBackup(): Promise<void> {
  try {
    const db = getDb();
    const settings = db
      .prepare('SELECT auto_backup_enabled, auto_backup_interval_hours FROM company_settings WHERE id = ?')
      .get('default') as { auto_backup_enabled?: number; auto_backup_interval_hours?: number } | undefined;
    if (!settings || Number(settings.auto_backup_enabled) !== 1) return;

    const intervalMs = Math.max(1, Number(settings.auto_backup_interval_hours || 24)) * 3_600_000;
    const last = db.prepare('SELECT created_at FROM backup_records ORDER BY created_at DESC LIMIT 1').get() as
      | { created_at: string }
      | undefined;
    const lastMs = last ? Date.parse(last.created_at) : 0;
    const nowMs = Date.now();
    if (nowMs - lastMs >= intervalMs && nowMs - lastAutoBackupCheckAt >= 3_600_000) {
      lastAutoBackupCheckAt = nowMs;
      const entry = await createDatabaseBackup('auto');
      logAudit('Système', 'SYSTEM', 'AUTO_BACKUP_CREATED', 'backup', entry.fileName, `Sauvegarde automatique vérifiée (${entry.sizeBytes} octets).`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Échec sauvegarde automatique :', msg);
    try {
      createNotification({
        companyId: 'default',
        dedupeKey: `AUTO_BACKUP_FAILED:${new Date().toISOString().slice(0, 10)}`,
        recipientRole: 'OWNER',
        title: 'Échec de la sauvegarde automatique',
        summary: `La sauvegarde automatique a échoué : ${msg.slice(0, 180)}`,
        priority: 'URGENT',
        category: 'URGENT',
        sensitive: true,
        linkedModule: 'admin',
      });
    } catch {
      // avoid crashing scheduler on alert error
    }
  }
}

export function startMonitoringScheduler(): void {
  if (monitorTimer) return;
  // Immediate catch-up evaluation on server boot
  try {
    runMonitoringChecks('boot');
  } catch (err) {
    console.error('Erreur initiale moteur de rappels :', err);
  }
  monitorTimer = setInterval(() => {
    try {
      runMonitoringChecks('interval');
      void maybeRunAutoBackup();
    } catch (err) {
      console.error('Erreur cycle moteur de rappels :', err);
    }
  }, 15 * 60_000);
  if (typeof monitorTimer.unref === 'function') {
    monitorTimer.unref();
  }
}
