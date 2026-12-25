import { apiRequest } from '../api/client';
import {
  classifyNotificationCategory,
  evaluateReminderRules,
  filterActiveUnreadNotifications,
  shouldNotifyForPreferences,
  type MonitoringSnapshot,
  type ReminderRuleConfig,
} from '../domain/reminders';
import type { OfflineSnapshot } from './offlineStore';
import type { ModuleResource, NotificationCategory, NotificationItem, UserNotificationPreferences } from '../types/domain';

const TOASTED_IDS_KEY = 'rvt_toasted_notif_ids_v1';
const MAX_TRACKED_IDS = 300;

export type DesktopPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

const OFFLINE_DEFAULT_RULES: ReminderRuleConfig[] = [
  { ruleKey: 'ASSET_MAINTENANCE', daysAhead: 14, intervalsDays: [14, 7, 3, 0], overdueEnabled: true, category: 'DEADLINE', priority: 'HIGH', enabled: true, repeatIntervalHours: 24 },
  { ruleKey: 'ASSET_INSPECTION', daysAhead: 30, intervalsDays: [30, 15, 7, 0], overdueEnabled: true, category: 'DEADLINE', priority: 'HIGH', enabled: true, repeatIntervalHours: 24 },
  { ruleKey: 'ASSET_INSURANCE', daysAhead: 30, intervalsDays: [30, 15, 7, 3, 0], overdueEnabled: true, category: 'DEADLINE', priority: 'URGENT', enabled: true, repeatIntervalHours: 24 },
  { ruleKey: 'CONTRACT_EXPIRY', daysAhead: 30, intervalsDays: [30, 15, 7, 0], overdueEnabled: true, category: 'DEADLINE', priority: 'HIGH', enabled: true, repeatIntervalHours: 24 },
  { ruleKey: 'EMPLOYEE_CONTRACT_EXPIRY', daysAhead: 30, intervalsDays: [30, 15, 7, 0], overdueEnabled: true, category: 'HR', priority: 'HIGH', enabled: true, repeatIntervalHours: 24 },
  { ruleKey: 'DOCUMENT_EXPIRY', daysAhead: 30, intervalsDays: [30, 15, 7, 0], overdueEnabled: true, category: 'DEADLINE', priority: 'MEDIUM', enabled: true, repeatIntervalHours: 24 },
  { ruleKey: 'STOCK_LOW', daysAhead: 0, overdueEnabled: true, category: 'STOCK', priority: 'HIGH', enabled: true, repeatIntervalHours: 24 },
  { ruleKey: 'STOCK_OUT', daysAhead: 0, overdueEnabled: true, category: 'STOCK', priority: 'URGENT', enabled: true, repeatIntervalHours: 24 },
  { ruleKey: 'TASK_OVERDUE', daysAhead: 3, intervalsDays: [3, 1, 0], overdueEnabled: true, category: 'DEADLINE', priority: 'MEDIUM', enabled: true, repeatIntervalHours: 24 },
  { ruleKey: 'PROJECT_DEADLINE', daysAhead: 7, intervalsDays: [7, 3, 0], overdueEnabled: true, category: 'DEADLINE', priority: 'HIGH', enabled: true, repeatIntervalHours: 24 },
  { ruleKey: 'CALENDAR_EVENT', daysAhead: 1, overdueEnabled: false, category: 'DEADLINE', priority: 'MEDIUM', enabled: true, repeatIntervalHours: 24 },
];

export function getDesktopNotificationPermission(): DesktopPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestDesktopNotificationPermission(): Promise<DesktopPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function isInsideQuietHours(
  prefs: Pick<UserNotificationPreferences, 'quietHoursEnabled' | 'quietStartHour' | 'quietEndHour'>,
  currentHour: number
): boolean {
  if (!prefs.quietHoursEnabled) return false;
  const start = prefs.quietStartHour;
  const end = prefs.quietEndHour;
  if (start === end) return false;
  if (start < end) {
    return currentHour >= start && currentHour < end;
  }
  // Overnight quiet window (e.g., 22:00 -> 07:00)
  return currentHour >= start || currentHour < end;
}

function loadToastedIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(TOASTED_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveToastedIds(ids: Set<string>): void {
  try {
    const arr = Array.from(ids).slice(-MAX_TRACKED_IDS);
    window.localStorage.setItem(TOASTED_IDS_KEY, JSON.stringify(arr));
  } catch {
    // Ignore storage quota errors
  }
}

export function resetToastedNotificationCache(): void {
  try {
    window.localStorage.removeItem(TOASTED_IDS_KEY);
  } catch {
    // Ignore storage errors
  }
}

async function reportDelivery(
  notificationId: string,
  status: 'DELIVERED' | 'SKIPPED' | 'PERMISSION_DENIED' | 'ERROR',
  detail: string
): Promise<void> {
  try {
    await apiRequest('/api/notifications/deliveries', {
      method: 'POST',
      body: JSON.stringify({
        notificationId,
        channel: 'WINDOWS_DESKTOP',
        status,
        detail: detail.slice(0, 220),
      }),
    });
  } catch {
    // Best-effort telemetry; never disrupt user flows
  }
}

export function fireDesktopTestNotification(soundEnabled = true): { ok: boolean; message: string } {
  const permission = getDesktopNotificationPermission();
  if (permission === 'unsupported') {
    return { ok: false, message: 'Notifications système non prises en charge par ce navigateur / environnement.' };
  }
  if (permission !== 'granted') {
    return { ok: false, message: 'Autorisez d’abord les notifications système dans le navigateur ou Windows.' };
  }
  try {
    const n = new Notification('REVÊTEMENT ERP — Test réussi', {
      body: 'Les notifications bureau sont actives pour les alertes d’échéance, de stock et de finance.',
      tag: 'revetement-desktop-test',
      silent: !soundEnabled,
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return { ok: true, message: 'Notification de test envoyée au système.' };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Erreur d’envoi notification système.' };
  }
}

/**
 * Evaluates due-date and threshold rules locally from the cached offline snapshot
 * using the exact same deterministic reminder engine as the server.
 */
export function evaluateOfflineReminders(
  snapshot: OfflineSnapshot,
  nowIso = new Date().toISOString()
): NotificationItem[] {
  const todayIso = nowIso.slice(0, 10);
  const monitorInput: MonitoringSnapshot = {
    assets: snapshot.assets.map((a) => ({
      id: String(a.id || ''),
      code: String(a.code || ''),
      name: String(a.name || ''),
      nextMaintenanceDate: (a.nextMaintenanceDate as string | null) ?? null,
      technicalInspectionDate: (a.technicalInspectionDate as string | null) ?? null,
      insuranceExpiry: (a.insuranceExpiry as string | null) ?? null,
    })),
    contracts: snapshot.contracts.map((c) => ({
      id: String(c.id || ''),
      reference: String(c.reference || ''),
      title: String(c.title || ''),
      status: String(c.status || 'ACTIVE'),
      endDate: String(c.endDate || ''),
      renewalNoticeDays: Number(c.renewalNoticeDays || 0),
    })),
    employees: snapshot.employees.map((e) => ({
      id: String(e.id || ''),
      employeeCode: String(e.employeeCode || ''),
      fullName: String(e.fullName || ''),
      contractType: String(e.contractType || 'CDI'),
      contractEndDate: (e.contractEndDate as string | null) ?? null,
      status: String(e.status || 'ACTIVE'),
    })),
    documents: snapshot.documents.map((d) => ({
      id: String(d.id || ''),
      title: String(d.title || ''),
      linkedLabel: (d.linkedLabel as string | null) ?? null,
      expiresAt: (d.expiresAt as string | null) ?? null,
      isTrashed: Boolean(d.isTrashed),
      accessLevel: String(d.accessLevel || 'COMPANY'),
    })),
    stockProducts: snapshot.stockProducts.map((p) => ({
      id: String(p.id || ''),
      sku: String(p.sku || ''),
      name: String(p.name || ''),
      availableQty: Number(p.availableQty || 0),
      minQty: Number(p.minQty || 0),
      unit: String(p.unit || 'u'),
    })),
    invoices: [],
    tasks: snapshot.tasks.map((t) => ({
      id: String(t.id || ''),
      title: String(t.title || ''),
      status: String(t.status || 'TODO'),
      dueDate: String(t.dueDate || ''),
    })),
    projects: snapshot.projects.map((p) => ({
      id: String(p.id || ''),
      reference: String(p.reference || ''),
      name: String(p.name || ''),
      status: String(p.status || 'PLANNED'),
      dueDate: String(p.dueDate || ''),
      progressPercent: Number(p.progressPercent || 0),
    })),
    calendarEvents: snapshot.calendarEvents.map((ev) => ({
      id: String(ev.id || ''),
      title: String(ev.title || ''),
      startAt: String(ev.startAt || ''),
      location: String(ev.location || ''),
      reminderMinutes: Number(ev.reminderMinutes || 60),
    })),
  };

  const existingIds = new Set(snapshot.notifications.map((n) => n.id));
  const generated = evaluateReminderRules(monitorInput, OFFLINE_DEFAULT_RULES, todayIso, nowIso);
  return generated
    .filter((a) => !existingIds.has(`local-${a.dedupeKey}`))
    .map((a) => ({
      id: `local-${a.dedupeKey}`,
      dedupeKey: a.dedupeKey,
      title: a.title,
      summary: `${a.summary} (Rappel local hors ligne)`,
      priority: a.priority,
      sensitive: a.sensitive,
      linkedModule: a.linkedModule,
      linkedId: a.linkedId,
      category: a.category,
      dueDate: a.dueDate,
      intervalDays: a.intervalDays,
      isRead: false,
      isArchived: false,
      snoozedUntil: null,
      completedAt: null,
      createdAt: nowIso,
    }));
}

/**
 * Displays Windows / desktop browser OS notifications for newly detected unread ERP alerts.
 * Strictly deduplicates per notification ID via localStorage, ignores snoozed/completed items,
 * and respects user preferences (including soundEnabled and quiet hours).
 */
export async function dispatchDesktopNotifications(
  items: NotificationItem[],
  prefs: UserNotificationPreferences | null,
  onOpenModule?: (module: ModuleResource) => void,
  opts?: { offline?: boolean }
): Promise<number> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 0;
  if (prefs && !prefs.desktopEnabled) return 0;
  if (prefs && isInsideQuietHours(prefs, new Date().getHours())) return 0;

  const permission = getDesktopNotificationPermission();
  const toasted = loadToastedIds();
  const activeUnread = filterActiveUnreadNotifications(items).filter((n) => !toasted.has(n.id));
  if (activeUnread.length === 0) return 0;

  if (permission === 'denied') {
    const sample = activeUnread[0];
    if (sample && !opts?.offline) {
      // Keep the alert pending so it can be delivered after desktop permission is granted.
      await reportDelivery(sample.id, 'PERMISSION_DENIED', 'Autorisation bureau refusée par l’utilisateur ou le système.');
    }
    return 0;
  }

  if (permission !== 'granted') {
    return 0;
  }

  let shown = 0;
  const maxBatch = 4; // Avoid overwhelming desktop toast stack
  const silent = prefs?.soundEnabled === false;
  for (const n of activeUnread) {
    const category = (n.category || classifyNotificationCategory(n.linkedModule, n.priority, n.title)) as NotificationCategory;
    if (prefs && !shouldNotifyForPreferences(n.priority, category, prefs)) {
      // A preference-filtered alert is not delivered; keep it eligible if preferences change.
      continue;
    }

    if (shown >= maxBatch) break;

    try {
      const notif = new Notification(n.title, {
        body: n.summary,
        tag: `rvt-${n.id}`,
        requireInteraction: n.priority === 'URGENT' || n.priority === 'HIGH',
        silent,
      });
      notif.onclick = () => {
        window.focus();
        if (onOpenModule && n.linkedModule) {
          onOpenModule(n.linkedModule);
        }
        notif.close();
      };
      toasted.add(n.id);
      shown += 1;
      if (!opts?.offline) {
        await reportDelivery(n.id, 'DELIVERED', `Notification système affichée (${category}, ${n.priority}).`);
      }
    } catch (err) {
      if (!opts?.offline) {
        const msg = err instanceof Error ? err.message : 'Échec Notification API';
        await reportDelivery(n.id, 'ERROR', msg);
      }
    }
  }

  saveToastedIds(toasted);
  return shown;
}

