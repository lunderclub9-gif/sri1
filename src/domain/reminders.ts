import type { ModuleResource, NotificationCategory, NotificationRuleKey, PriorityLevel } from '../types/domain';

export type DeadlineState = 'OVERDUE' | 'UPCOMING' | 'OK';

export interface ReminderRuleConfig {
  ruleKey: NotificationRuleKey;
  daysAhead: number;
  intervalsDays?: number[];
  overdueEnabled?: boolean;
  category?: NotificationCategory;
  priority: PriorityLevel;
  enabled: boolean;
  repeatIntervalHours: number;
}

export interface GeneratedAlert {
  dedupeKey: string;
  ruleKey: NotificationRuleKey;
  category: NotificationCategory;
  eventKey: string;
  intervalDays: number | null;
  dueDate: string | null;
  recipientRole: string;
  title: string;
  summary: string;
  priority: PriorityLevel;
  sensitive: boolean;
  linkedModule: ModuleResource;
  linkedId: string;
}

export interface MonitoringSnapshot {
  assets: Array<{
    id: string;
    code: string;
    name: string;
    nextMaintenanceDate: string | null;
    technicalInspectionDate: string | null;
    insuranceExpiry: string | null;
  }>;
  contracts: Array<{
    id: string;
    reference: string;
    title: string;
    status: string;
    endDate: string;
    renewalNoticeDays: number;
  }>;
  employees: Array<{
    id: string;
    employeeCode: string;
    fullName: string;
    contractType: string;
    contractEndDate: string | null;
    status: string;
  }>;
  documents: Array<{
    id: string;
    title: string;
    linkedLabel: string | null;
    expiresAt: string | null;
    isTrashed: boolean;
    accessLevel: string;
  }>;
  stockProducts: Array<{
    id: string;
    sku: string;
    name: string;
    availableQty: number;
    minQty: number;
    unit: string;
  }>;
  invoices: Array<{
    id: string;
    number: string;
    customerName: string;
    dueDate: string;
    status: string;
    remainingMinor: number;
  }>;
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    dueDate: string;
  }>;
  projects?: Array<{
    id: string;
    reference: string;
    name: string;
    status: string;
    dueDate: string;
    progressPercent: number;
  }>;
  calendarEvents?: Array<{
    id: string;
    title: string;
    startAt: string;
    location: string;
    reminderMinutes: number;
  }>;
  leaveRequests?: Array<{
    id: string;
    employeeName: string;
    leaveType: string;
    startDate: string;
    endDate: string;
    status: string;
  }>;
}

export const PRIORITY_ORDER: Record<PriorityLevel, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  URGENT: 4,
};

/**
 * Normalizes multi-interval day thresholds into a unique descending array (e.g., [30, 15, 7, 3, 0]).
 */
export function normalizeIntervals(intervals: number[] | undefined | null, fallbackDaysAhead: number): number[] {
  if (!Array.isArray(intervals) || intervals.length === 0) {
    return [Math.max(0, Math.min(365, Math.round(fallbackDaysAhead || 0)))];
  }
  const clean = new Set<number>();
  for (const val of intervals) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      const clamped = Math.max(0, Math.min(365, Math.round(val)));
      clean.add(clamped);
    }
  }
  if (clean.size === 0) {
    return [Math.max(0, Math.min(365, Math.round(fallbackDaysAhead || 0)))];
  }
  return Array.from(clean).sort((a, b) => b - a);
}

/**
 * Maps a notification's module, priority, or title into a clear filter category.
 */
export function classifyNotificationCategory(
  linkedModule: string,
  priority: PriorityLevel,
  title = ''
): NotificationCategory {
  if (linkedModule === 'stock') return 'STOCK';
  if (linkedModule === 'finance') return 'FINANCE';
  if (linkedModule === 'hr') return 'HR';
  const lowerTitle = title.toLowerCase();
  if (priority === 'URGENT' || lowerTitle.includes('expir') || lowerTitle.includes('rupture') || lowerTitle.includes('échu')) {
    return 'URGENT';
  }
  if (
    linkedModule === 'contracts' ||
    linkedModule === 'assets' ||
    linkedModule === 'documents' ||
    linkedModule === 'projects' ||
    linkedModule === 'planning' ||
    linkedModule === 'calendar'
  ) {
    return 'DEADLINE';
  }
  return 'GENERAL';
}

/**
 * Pure calendar-day delta between YYYY-MM-DD strings without timezone drift.
 */
export function daysUntil(targetDateIso: string, todayIso: string): number | null {
  const cleanTarget = targetDateIso.slice(0, 10);
  const cleanToday = todayIso.slice(0, 10);
  const t = Date.parse(`${cleanTarget}T00:00:00Z`);
  const b = Date.parse(`${cleanToday}T00:00:00Z`);
  if (Number.isNaN(t) || Number.isNaN(b)) return null;
  return Math.round((t - b) / 86_400_000);
}

export function evaluateDeadline(
  targetDateIso: string | null | undefined,
  todayIso: string,
  daysAhead: number
): { state: DeadlineState; daysRemaining: number | null } {
  if (!targetDateIso) return { state: 'OK', daysRemaining: null };
  const diff = daysUntil(targetDateIso, todayIso);
  if (diff === null) return { state: 'OK', daysRemaining: null };
  if (diff < 0) return { state: 'OVERDUE', daysRemaining: diff };
  if (diff <= Math.max(0, daysAhead)) return { state: 'UPCOMING', daysRemaining: diff };
  return { state: 'OK', daysRemaining: diff };
}

function formatDayBucket(todayIso: string, repeatIntervalHours: number): string {
  const clean = todayIso.slice(0, 10);
  if (repeatIntervalHours >= 168) {
    const d = new Date(`${clean}T00:00:00Z`);
    const week = Math.ceil(d.getUTCDate() / 7);
    return `${clean.slice(0, 7)}-W${week}`;
  }
  return clean;
}

interface ScheduleMatch {
  state: 'OVERDUE' | 'UPCOMING';
  daysRemaining: number;
  intervalDays: number | null;
  bucket: string;
}

/**
 * Evaluates a date against either a multi-interval schedule (e.g. [30, 15, 7, 3, 0])
 * or a legacy single daysAhead threshold. Uses stable interval buckets so restarting the
 * server or re-running checks never creates duplicate alerts for the same milestone.
 */
function matchSchedule(
  targetDateIso: string | null | undefined,
  todayIso: string,
  rule: ReminderRuleConfig,
  extraMaxWindow = 0
): ScheduleMatch | null {
  if (!targetDateIso) return null;
  const diff = daysUntil(targetDateIso, todayIso);
  if (diff === null) return null;

  const overdueEnabled = rule.overdueEnabled !== false;
  const hasMultiIntervals = Array.isArray(rule.intervalsDays) && rule.intervalsDays.length > 0;

  if (diff < 0) {
    if (!overdueEnabled) return null;
    return {
      state: 'OVERDUE',
      daysRemaining: diff,
      intervalDays: null,
      bucket: formatDayBucket(todayIso, rule.repeatIntervalHours),
    };
  }

  if (hasMultiIntervals) {
    const baseIntervals = normalizeIntervals(rule.intervalsDays, rule.daysAhead);
    const intervals = extraMaxWindow > baseIntervals[0]
      ? normalizeIntervals([extraMaxWindow, ...baseIntervals], extraMaxWindow)
      : baseIntervals;

    // Pick the tightest threshold that covers `diff` (smallest interval >= diff).
    let matched: number | null = null;
    for (let i = intervals.length - 1; i >= 0; i--) {
      if (diff <= intervals[i]) {
        matched = intervals[i];
        break;
      }
    }
    if (matched === null) return null;
    return {
      state: 'UPCOMING',
      daysRemaining: diff,
      intervalDays: matched,
      bucket: `INT_${matched}`,
    };
  }

  const maxWindow = Math.max(rule.daysAhead, extraMaxWindow);
  if (diff <= Math.max(0, maxWindow)) {
    return {
      state: 'UPCOMING',
      daysRemaining: diff,
      intervalDays: diff === 0 ? 0 : maxWindow,
      bucket: formatDayBucket(todayIso, rule.repeatIntervalHours),
    };
  }
  return null;
}

function formatDueSuffix(daysRemaining: number, dateIso: string): string {
  if (daysRemaining === 0) return `échéance aujourd’hui (${dateIso.slice(0, 10)}).`;
  if (daysRemaining < 0) return `retard de ${Math.abs(daysRemaining)} jour(s) (échéance ${dateIso.slice(0, 10)}).`;
  return `dans ${daysRemaining} jour(s) (${dateIso.slice(0, 10)}).`;
}

export function shouldNotifyForPreferences(
  alertPriority: PriorityLevel,
  alertCategory: NotificationCategory,
  prefs: {
    minPriority: PriorityLevel;
    categories: Partial<Record<NotificationCategory, boolean>>;
  }
): boolean {
  if ((PRIORITY_ORDER[alertPriority] ?? 0) < (PRIORITY_ORDER[prefs.minPriority] ?? 0)) {
    return false;
  }
  if (prefs.categories[alertCategory] === false) {
    return false;
  }
  return true;
}

export function isNotificationSnoozed(
  snoozedUntil: string | null | undefined,
  nowIso = new Date().toISOString()
): boolean {
  if (!snoozedUntil) return false;
  const snoozeMs = Date.parse(snoozedUntil);
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(snoozeMs) || Number.isNaN(nowMs)) return false;
  return snoozeMs > nowMs;
}

export function filterActiveUnreadNotifications<T extends { isRead: boolean; isArchived: boolean; snoozedUntil?: string | null; completedAt?: string | null }>(
  items: T[],
  nowIso = new Date().toISOString()
): T[] {
  return items.filter(
    (n) => !n.isArchived && !n.isRead && !n.completedAt && !isNotificationSnoozed(n.snoozedUntil, nowIso)
  );
}

/**
 * Deterministic, rule-based business monitoring engine (zero AI).
 * Scans real company entities against configurable multi-interval thresholds and
 * produces deduplicated notifications for Server, Windows, and Android clients.
 */
export function evaluateReminderRules(
  snapshot: MonitoringSnapshot,
  rules: ReminderRuleConfig[],
  todayIso: string,
  nowIso?: string
): GeneratedAlert[] {
  const ruleMap = new Map(rules.map((r) => [r.ruleKey, r]));
  const alerts: GeneratedAlert[] = [];

  const maintRule = ruleMap.get('ASSET_MAINTENANCE');
  if (maintRule?.enabled) {
    for (const a of snapshot.assets) {
      const m = matchSchedule(a.nextMaintenanceDate, todayIso, maintRule);
      if (!m || !a.nextMaintenanceDate) continue;
      alerts.push({
        dedupeKey: `AUTO:ASSET_MAINT:${a.id}:${m.state}:${m.bucket}`,
        ruleKey: 'ASSET_MAINTENANCE',
        category: m.state === 'OVERDUE' ? 'URGENT' : (maintRule.category || 'DEADLINE'),
        eventKey: `ASSET_MAINT:${a.id}`,
        intervalDays: m.intervalDays,
        dueDate: a.nextMaintenanceDate.slice(0, 10),
        recipientRole: 'MANAGER',
        title:
          m.state === 'OVERDUE'
            ? `Maintenance dépassée : ${a.code}`
            : m.daysRemaining === 0
              ? `Maintenance due aujourd’hui : ${a.code}`
              : `Maintenance proche : ${a.code}`,
        summary: `${a.name} — ${formatDueSuffix(m.daysRemaining, a.nextMaintenanceDate)}`,
        priority: m.state === 'OVERDUE' ? 'URGENT' : maintRule.priority,
        sensitive: false,
        linkedModule: 'assets',
        linkedId: a.id,
      });
    }
  }

  const inspRule = ruleMap.get('ASSET_INSPECTION');
  if (inspRule?.enabled) {
    for (const a of snapshot.assets) {
      const m = matchSchedule(a.technicalInspectionDate, todayIso, inspRule);
      if (!m || !a.technicalInspectionDate) continue;
      alerts.push({
        dedupeKey: `AUTO:ASSET_INSP:${a.id}:${m.state}:${m.bucket}`,
        ruleKey: 'ASSET_INSPECTION',
        category: m.state === 'OVERDUE' ? 'URGENT' : (inspRule.category || 'DEADLINE'),
        eventKey: `ASSET_INSP:${a.id}`,
        intervalDays: m.intervalDays,
        dueDate: a.technicalInspectionDate.slice(0, 10),
        recipientRole: 'MANAGER',
        title:
          m.state === 'OVERDUE'
            ? `Contrôle technique expiré : ${a.code}`
            : m.daysRemaining === 0
              ? `Contrôle technique aujourd’hui : ${a.code}`
              : `Contrôle technique à planifier : ${a.code}`,
        summary: `${a.name} — ${formatDueSuffix(m.daysRemaining, a.technicalInspectionDate)}`,
        priority: m.state === 'OVERDUE' ? 'URGENT' : inspRule.priority,
        sensitive: false,
        linkedModule: 'assets',
        linkedId: a.id,
      });
    }
  }

  const insRule = ruleMap.get('ASSET_INSURANCE');
  if (insRule?.enabled) {
    for (const a of snapshot.assets) {
      const m = matchSchedule(a.insuranceExpiry, todayIso, insRule);
      if (!m || !a.insuranceExpiry) continue;
      alerts.push({
        dedupeKey: `AUTO:ASSET_INS:${a.id}:${m.state}:${m.bucket}`,
        ruleKey: 'ASSET_INSURANCE',
        category: m.state === 'OVERDUE' ? 'URGENT' : (insRule.category || 'DEADLINE'),
        eventKey: `ASSET_INS:${a.id}`,
        intervalDays: m.intervalDays,
        dueDate: a.insuranceExpiry.slice(0, 10),
        recipientRole: 'MANAGER',
        title:
          m.state === 'OVERDUE'
            ? `Assurance expirée : ${a.code}`
            : m.daysRemaining === 0
              ? `Assurance à renouveler aujourd’hui : ${a.code}`
              : `Renouvellement assurance : ${a.code}`,
        summary: `${a.name} — ${formatDueSuffix(m.daysRemaining, a.insuranceExpiry)}`,
        priority: m.state === 'OVERDUE' ? 'URGENT' : insRule.priority,
        sensitive: true,
        linkedModule: 'assets',
        linkedId: a.id,
      });
    }
  }

  const contractRule = ruleMap.get('CONTRACT_EXPIRY');
  if (contractRule?.enabled) {
    for (const c of snapshot.contracts) {
      if (c.status === 'TERMINATED' || c.status === 'RENEWED') continue;
      const m = matchSchedule(c.endDate, todayIso, contractRule, c.renewalNoticeDays || 0);
      if (!m) continue;
      alerts.push({
        dedupeKey: `AUTO:CONTRACT:${c.id}:${m.state}:${m.bucket}`,
        ruleKey: 'CONTRACT_EXPIRY',
        category: m.state === 'OVERDUE' ? 'URGENT' : (contractRule.category || 'DEADLINE'),
        eventKey: `CONTRACT:${c.id}`,
        intervalDays: m.intervalDays,
        dueDate: c.endDate.slice(0, 10),
        recipientRole: 'MANAGER',
        title:
          m.state === 'OVERDUE'
            ? `Contrat expiré : ${c.reference}`
            : m.daysRemaining === 0
              ? `Contrat expire aujourd’hui : ${c.reference}`
              : `Contrat à échéance : ${c.reference}`,
        summary: `${c.title} — ${formatDueSuffix(m.daysRemaining, c.endDate)}`,
        priority: m.state === 'OVERDUE' ? 'URGENT' : contractRule.priority,
        sensitive: true,
        linkedModule: 'contracts',
        linkedId: c.id,
      });
    }
  }

  const empRule = ruleMap.get('EMPLOYEE_CONTRACT_EXPIRY');
  if (empRule?.enabled) {
    for (const e of snapshot.employees) {
      if (e.status === 'INACTIVE' || e.contractType === 'CDI' || !e.contractEndDate) continue;
      const m = matchSchedule(e.contractEndDate, todayIso, empRule);
      if (!m) continue;
      alerts.push({
        dedupeKey: `AUTO:EMP_CONTRACT:${e.id}:${m.state}:${m.bucket}`,
        ruleKey: 'EMPLOYEE_CONTRACT_EXPIRY',
        category: m.state === 'OVERDUE' ? 'URGENT' : (empRule.category || 'HR'),
        eventKey: `EMP_CONTRACT:${e.id}`,
        intervalDays: m.intervalDays,
        dueDate: e.contractEndDate.slice(0, 10),
        recipientRole: 'ADMIN',
        title:
          m.state === 'OVERDUE'
            ? `Contrat ${e.contractType} échu : ${e.fullName}`
            : `Fin de contrat ${e.contractType} proche : ${e.fullName}`,
        summary: `${e.employeeCode} — ${formatDueSuffix(m.daysRemaining, e.contractEndDate)}`,
        priority: m.state === 'OVERDUE' ? 'URGENT' : empRule.priority,
        sensitive: true,
        linkedModule: 'hr',
        linkedId: e.id,
      });
    }
  }

  const docRule = ruleMap.get('DOCUMENT_EXPIRY');
  if (docRule?.enabled) {
    for (const d of snapshot.documents) {
      if (d.isTrashed || !d.expiresAt) continue;
      const m = matchSchedule(d.expiresAt, todayIso, docRule);
      if (!m) continue;
      alerts.push({
        dedupeKey: `AUTO:DOC_EXPIRY:${d.id}:${m.state}:${m.bucket}`,
        ruleKey: 'DOCUMENT_EXPIRY',
        category: m.state === 'OVERDUE' ? 'URGENT' : (docRule.category || 'DEADLINE'),
        eventKey: `DOC_EXPIRY:${d.id}`,
        intervalDays: m.intervalDays,
        dueDate: d.expiresAt.slice(0, 10),
        recipientRole: d.accessLevel === 'RESTRICTED_HR' ? 'ADMIN' : 'MANAGER',
        title:
          m.state === 'OVERDUE'
            ? `Document expiré : ${d.title}`
            : m.daysRemaining === 0
              ? `Document expire aujourd’hui : ${d.title}`
              : `Document à renouveler : ${d.title}`,
        summary: `${d.linkedLabel || 'Archive'} — ${formatDueSuffix(m.daysRemaining, d.expiresAt)}`,
        priority: m.state === 'OVERDUE' ? 'HIGH' : docRule.priority,
        sensitive: d.accessLevel !== 'COMPANY',
        linkedModule: 'documents',
        linkedId: d.id,
      });
    }
  }

  const stockOutRule = ruleMap.get('STOCK_OUT');
  const stockLowRule = ruleMap.get('STOCK_LOW');
  const stockOutIds = new Set<string>();

  if (stockOutRule?.enabled) {
    const bucket = formatDayBucket(todayIso, stockOutRule.repeatIntervalHours);
    for (const p of snapshot.stockProducts) {
      if (p.availableQty <= 0) {
        stockOutIds.add(p.id);
        alerts.push({
          dedupeKey: `AUTO:STOCK_OUT:${p.id}:${bucket}`,
          ruleKey: 'STOCK_OUT',
          category: 'STOCK',
          eventKey: `STOCK_OUT:${p.id}`,
          intervalDays: 0,
          dueDate: todayIso.slice(0, 10),
          recipientRole: 'ALL',
          title: `Rupture de stock : ${p.name}`,
          summary: `${p.sku} — stock épuisé (${p.availableQty} ${p.unit} disponible, seuil min : ${p.minQty} ${p.unit}).`,
          priority: 'URGENT',
          sensitive: false,
          linkedModule: 'stock',
          linkedId: p.id,
        });
      }
    }
  }

  if (stockLowRule?.enabled) {
    const bucket = formatDayBucket(todayIso, stockLowRule.repeatIntervalHours);
    for (const p of snapshot.stockProducts) {
      if (stockOutIds.has(p.id)) continue;
      if (p.availableQty <= p.minQty) {
        alerts.push({
          dedupeKey: `AUTO:STOCK_LOW:${p.id}:${bucket}`,
          ruleKey: 'STOCK_LOW',
          category: 'STOCK',
          eventKey: `STOCK_LOW:${p.id}`,
          intervalDays: 0,
          dueDate: todayIso.slice(0, 10),
          recipientRole: 'ALL',
          title: p.availableQty <= 0 ? `Rupture de stock : ${p.name}` : `Stock bas : ${p.name}`,
          summary: `${p.sku} — ${p.availableQty} ${p.unit} disponibles (seuil : ${p.minQty} ${p.unit}).`,
          priority: p.availableQty <= 0 || p.availableQty <= p.minQty * 0.5 ? 'URGENT' : stockLowRule.priority,
          sensitive: false,
          linkedModule: 'stock',
          linkedId: p.id,
        });
      }
    }
  }

  const invRule = ruleMap.get('INVOICE_DUE');
  if (invRule?.enabled) {
    for (const inv of snapshot.invoices) {
      if (inv.status === 'CANCELLED' || inv.status === 'PAID' || inv.remainingMinor <= 0) continue;
      const m = matchSchedule(inv.dueDate, todayIso, invRule);
      if (!m) continue;
      alerts.push({
        dedupeKey: `AUTO:INV_DUE:${inv.id}:${m.state}:${m.bucket}`,
        ruleKey: 'INVOICE_DUE',
        category: 'FINANCE',
        eventKey: `INV_DUE:${inv.id}`,
        intervalDays: m.intervalDays,
        dueDate: inv.dueDate.slice(0, 10),
        recipientRole: 'ACCOUNTANT',
        title:
          m.state === 'OVERDUE'
            ? `Facture échue : ${inv.number}`
            : m.daysRemaining === 0
              ? `Facture due aujourd’hui : ${inv.number}`
              : `Échéance facture proche : ${inv.number}`,
        summary: `${inv.customerName} — ${formatDueSuffix(m.daysRemaining, inv.dueDate)}`,
        priority: m.state === 'OVERDUE' ? 'URGENT' : invRule.priority,
        sensitive: true,
        linkedModule: 'finance',
        linkedId: inv.id,
      });
    }
  }

  const taskRule = ruleMap.get('TASK_OVERDUE');
  if (taskRule?.enabled) {
    for (const t of snapshot.tasks) {
      if (t.status === 'DONE') continue;
      const m = matchSchedule(t.dueDate, todayIso, taskRule);
      if (!m) continue;
      alerts.push({
        dedupeKey: `AUTO:TASK_DUE:${t.id}:${m.state}:${m.bucket}`,
        ruleKey: 'TASK_OVERDUE',
        category: m.state === 'OVERDUE' ? 'URGENT' : (taskRule.category || 'DEADLINE'),
        eventKey: `TASK_DUE:${t.id}`,
        intervalDays: m.intervalDays,
        dueDate: t.dueDate.slice(0, 10),
        recipientRole: 'ALL',
        title:
          m.state === 'OVERDUE'
            ? `Tâche en retard : ${t.title}`
            : m.daysRemaining === 0
              ? `Tâche due aujourd’hui : ${t.title}`
              : `Tâche bientôt due : ${t.title}`,
        summary: `Échéance ${formatDueSuffix(m.daysRemaining, t.dueDate)}`,
        priority: m.state === 'OVERDUE' ? 'HIGH' : taskRule.priority,
        sensitive: false,
        linkedModule: 'planning',
        linkedId: t.id,
      });
    }
  }

  const projectRule = ruleMap.get('PROJECT_DEADLINE');
  if (projectRule?.enabled && Array.isArray(snapshot.projects)) {
    for (const pr of snapshot.projects) {
      if (pr.status === 'COMPLETED' || pr.status === 'CANCELLED' || pr.status === 'ARCHIVED') continue;
      const m = matchSchedule(pr.dueDate, todayIso, projectRule);
      if (!m) continue;
      alerts.push({
        dedupeKey: `AUTO:PROJECT_DUE:${pr.id}:${m.state}:${m.bucket}`,
        ruleKey: 'PROJECT_DEADLINE',
        category: m.state === 'OVERDUE' ? 'URGENT' : (projectRule.category || 'DEADLINE'),
        eventKey: `PROJECT_DUE:${pr.id}`,
        intervalDays: m.intervalDays,
        dueDate: pr.dueDate.slice(0, 10),
        recipientRole: 'MANAGER',
        title:
          m.state === 'OVERDUE'
            ? `Chantier en retard : ${pr.reference}`
            : m.daysRemaining === 0
              ? `Livraison chantier aujourd’hui : ${pr.reference}`
              : `Échéance chantier proche : ${pr.reference}`,
        summary: `${pr.name} (${pr.progressPercent}%) — ${formatDueSuffix(m.daysRemaining, pr.dueDate)}`,
        priority: m.state === 'OVERDUE' ? 'URGENT' : projectRule.priority,
        sensitive: false,
        linkedModule: 'projects',
        linkedId: pr.id,
      });
    }
  }

  const calRule = ruleMap.get('CALENDAR_EVENT');
  if (calRule?.enabled && Array.isArray(snapshot.calendarEvents)) {
    const nowMs = nowIso ? Date.parse(nowIso) : Date.parse(`${todayIso.slice(0, 10)}T08:00:00Z`);
    const maxHoursAhead = Math.max(24, (calRule.daysAhead || 1) * 24);
    for (const ev of snapshot.calendarEvents) {
      const startMs = Date.parse(ev.startAt);
      if (Number.isNaN(startMs) || Number.isNaN(nowMs)) continue;
      const diffMinutes = Math.round((startMs - nowMs) / 60_000);
      if (diffMinutes < -15) continue;
      const thresholdMinutes = Math.max(ev.reminderMinutes || 60, maxHoursAhead * 60);
      if (diffMinutes <= thresholdMinutes) {
        const dayKey = ev.startAt.slice(0, 10);
        const label =
          diffMinutes <= 60
            ? `dans ${Math.max(0, diffMinutes)} min`
            : diffMinutes < 1440
              ? `dans ${Math.round(diffMinutes / 60)} h`
              : `le ${dayKey}`;
        alerts.push({
          dedupeKey: `AUTO:CAL_EVENT:${ev.id}:${dayKey}`,
          ruleKey: 'CALENDAR_EVENT',
          category: 'DEADLINE',
          eventKey: `CAL_EVENT:${ev.id}`,
          intervalDays: diffMinutes <= 1440 ? 0 : Math.ceil(diffMinutes / 1440),
          dueDate: dayKey,
          recipientRole: 'ALL',
          title: `Rendez-vous : ${ev.title}`,
          summary: `${label}${ev.location ? ` — ${ev.location}` : ''}.`,
          priority: diffMinutes <= 120 ? 'HIGH' : calRule.priority,
          sensitive: false,
          linkedModule: 'calendar',
          linkedId: ev.id,
        });
      }
    }
  }

  const leaveRule = ruleMap.get('LEAVE_REQUEST_PENDING');
  if (leaveRule?.enabled && Array.isArray(snapshot.leaveRequests)) {
    const bucket = formatDayBucket(todayIso, leaveRule.repeatIntervalHours);
    for (const lr of snapshot.leaveRequests) {
      if (lr.status !== 'PENDING') continue;
      const diff = daysUntil(lr.startDate, todayIso);
      if (diff === null) continue;
      if (diff <= Math.max(0, leaveRule.daysAhead)) {
        alerts.push({
          dedupeKey: `AUTO:LEAVE_PENDING:${lr.id}:${bucket}`,
          ruleKey: 'LEAVE_REQUEST_PENDING',
          category: 'HR',
          eventKey: `LEAVE_PENDING:${lr.id}`,
          intervalDays: Math.max(0, diff),
          dueDate: lr.startDate.slice(0, 10),
          recipientRole: 'MANAGER',
          title: `Congé en attente : ${lr.employeeName}`,
          summary: `Demande ${lr.leaveType} du ${lr.startDate.slice(0, 10)} au ${lr.endDate.slice(0, 10)} à valider.`,
          priority: diff <= 2 ? 'HIGH' : leaveRule.priority,
          sensitive: true,
          linkedModule: 'hr',
          linkedId: lr.id,
        });
      }
    }
  }

  return alerts;
}
