import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCheck,
  Archive,
  RefreshCw,
  ArrowUpRight,
  SlidersHorizontal,
  Save,
  Search,
  Trash2,
  Settings2,
  Plus,
  X,
  Clock,
  ShieldAlert,
  Activity,
  AlarmClockOff,
  CheckCircle2,
  Volume2,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import { matchesSearch, sortItems } from '../../domain/collectionTools';
import { hasPermission } from '../../domain/rbac';
import { isNotificationSnoozed } from '../../domain/reminders';
import {
  fireDesktopTestNotification,
  getDesktopNotificationPermission,
  requestDesktopNotificationPermission,
  type DesktopPermissionState,
} from '../../services/desktopNotifications';
import type {
  ModuleResource,
  MonitorRunSummary,
  NotificationCategory,
  NotificationDeliveryLog,
  NotificationItem,
  NotificationRule,
  PriorityLevel,
  RoleKey,
  UserNotificationPreferences,
} from '../../types/domain';
import { Button, ConfirmDeleteModal, EmptyState, LoadingRows, Panel, SectionHeader, StatusText, inputCls } from '../ui/Primitives';

const PRIORITY_META: Record<PriorityLevel, { label: string; tone: 'neutral' | 'accent' | 'warning' | 'danger' }> = {
  LOW: { label: 'Faible', tone: 'neutral' },
  MEDIUM: { label: 'Normale', tone: 'accent' },
  HIGH: { label: 'Élevée', tone: 'warning' },
  URGENT: { label: 'Urgente', tone: 'danger' },
};

const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  URGENT: 'Expirées & urgentes',
  DEADLINE: 'Échéances',
  STOCK: 'Stock',
  FINANCE: 'Finance & paiements',
  HR: 'Ressources humaines',
  GENERAL: 'Général',
};

const DELIVERY_STATUS_META: Record<NotificationDeliveryLog['status'], { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  DELIVERED: { label: 'Diffusée', tone: 'success' },
  SKIPPED: { label: 'Ignorée', tone: 'neutral' },
  PERMISSION_DENIED: { label: 'Permission refusée', tone: 'warning' },
  ERROR: { label: 'Erreur', tone: 'danger' },
};

type InboxFilter = 'unread' | 'all' | 'urgent' | 'deadlines' | 'stock' | 'finance' | 'hr' | 'snoozed' | 'completed' | 'archived';

export function NotificationsModule({
  role,
  onNavigate,
  onNotificationsChanged,
}: {
  role: RoleKey;
  onNavigate?: (module: ModuleResource) => void;
  onNotificationsChanged?: (items: NotificationItem[]) => void;
}) {
  const [tab, setTab] = useState<'inbox' | 'rules' | 'preferences'>('inbox');
  const [filter, setFilter] = useState<InboxFilter>('unread');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [rules, setRules] = useState<NotificationRule[]>([]);
  const [prefs, setPrefs] = useState<UserNotificationPreferences | null>(null);
  const [runs, setRuns] = useState<MonitorRunSummary[]>([]);
  const [deliveries, setDeliveries] = useState<NotificationDeliveryLog[]>([]);
  const [desktopPerm, setDesktopPerm] = useState<DesktopPermissionState>(() => getDesktopNotificationPermission());
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [savingRule, setSavingRule] = useState<string | null>(null);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [customIntervalDraft, setCustomIntervalDraft] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<NotificationItem | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'priority'>('recent');

  const canManageRules = hasPermission(role, 'admin', 'manage');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const includeArchived = filter === 'archived' || filter === 'all';
      const [notifs, ruleList, prefData] = await Promise.all([
        apiRequest<NotificationItem[]>(`/api/notifications?includeArchived=${includeArchived ? 'true' : 'false'}`),
        apiRequest<NotificationRule[]>('/api/notifications/rules'),
        apiRequest<UserNotificationPreferences>('/api/notifications/preferences'),
      ]);
      setNotifications(notifs);
      setRules(ruleList);
      setPrefs(prefData);
      if (onNotificationsChanged) {
        onNotificationsChanged(notifs.filter((n) => !n.isArchived));
      }
      if (tab === 'preferences') {
        const [runRows, dlvRows] = await Promise.all([
          apiRequest<MonitorRunSummary[]>('/api/notifications/runs'),
          apiRequest<NotificationDeliveryLog[]>('/api/notifications/deliveries'),
        ]);
        setRuns(runRows);
        setDeliveries(dlvRows);
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur chargement notifications.');
    } finally {
      setLoading(false);
    }
  }, [filter, tab, onNotificationsChanged]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const rank: Record<PriorityLevel, number> = { URGENT: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
    const nowIso = new Date().toISOString();
    const matched = notifications.filter((n) => {
      const snoozed = isNotificationSnoozed(n.snoozedUntil, nowIso);
      const completed = Boolean(n.completedAt);
      if (filter === 'unread' && (n.isArchived || n.isRead || snoozed || completed)) return false;
      if (filter === 'snoozed' && (n.isArchived || !snoozed)) return false;
      if (filter === 'completed' && (n.isArchived || !completed)) return false;
      if (filter === 'urgent' && (n.isArchived || completed || (n.priority !== 'URGENT' && n.priority !== 'HIGH' && n.category !== 'URGENT'))) return false;
      if (filter === 'deadlines' && (n.isArchived || completed || n.category !== 'DEADLINE')) return false;
      if (filter === 'stock' && (n.isArchived || completed || (n.category !== 'STOCK' && n.linkedModule !== 'stock'))) return false;
      if (filter === 'finance' && (n.isArchived || completed || (n.category !== 'FINANCE' && n.linkedModule !== 'finance'))) return false;
      if (filter === 'hr' && (n.isArchived || completed || (n.category !== 'HR' && n.linkedModule !== 'hr'))) return false;
      if (filter === 'archived' && !n.isArchived) return false;
      if (filter === 'all' && n.isArchived) return false;
      return matchesSearch([n.title, n.summary, n.linkedModule, n.category || ''], searchQuery);
    });
    return sortBy === 'priority'
      ? sortItems(matched, (n) => rank[n.priority] ?? 0, 'desc')
      : sortItems(matched, (n) => n.createdAt, 'desc');
  }, [notifications, filter, searchQuery, sortBy]);

  const handleRunChecks = async () => {
    setChecking(true);
    setFeedback('');
    try {
      const res = await apiRequest<{ created: number; scanned: number; skippedDuplicates?: number }>(
        '/api/notifications/run-checks',
        { method: 'POST' }
      );
      const dupMsg = typeof res.skippedDuplicates === 'number' ? `, ${res.skippedDuplicates} doublon(s) ignoré(s)` : '';
      setFeedback(`Contrôle terminé : ${res.created} nouvelle(s) alerte(s) sur ${res.scanned ?? 0} vérifiée(s)${dupMsg}.`);
      await load();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur contrôle automatique.');
    } finally {
      setChecking(false);
    }
  };

  const handleMarkAllRead = async () => {
    const res = await apiRequest<{ updated?: number }>('/api/notifications/mark-all-read', { method: 'POST' });
    setFeedback(`${res.updated ?? 0} notification(s) marquée(s) comme lue(s).`);
    await load();
  };

  const toggleRead = async (n: NotificationItem) => {
    await apiRequest(`/api/notifications/${n.id}`, { method: 'PATCH', body: JSON.stringify({ isRead: !n.isRead }) });
    await load();
  };

  const toggleArchive = async (n: NotificationItem) => {
    await apiRequest(`/api/notifications/${n.id}`, { method: 'PATCH', body: JSON.stringify({ isArchived: !n.isArchived }) });
    await load();
  };

  const snoozeNotification = async (n: NotificationItem, minutes: number | null) => {
    try {
      await apiRequest(`/api/notifications/${n.id}`, {
        method: 'PATCH',
        body: JSON.stringify(minutes === null ? { snoozedUntil: null } : { snoozeMinutes: minutes }),
      });
      setFeedback(
        minutes === null
          ? 'Report annulé — l’alerte est de nouveau active.'
          : minutes >= 1440
            ? `Alerte reportée de ${Math.round(minutes / 1440)} jour(s).`
            : `Alerte reportée de ${Math.round(minutes / 60)} h.`
      );
      await load();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Impossible de reporter cette alerte.');
    }
  };

  const toggleCompleted = async (n: NotificationItem) => {
    try {
      const nextCompleted = !n.completedAt;
      await apiRequest(`/api/notifications/${n.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ completed: nextCompleted }),
      });
      setFeedback(nextCompleted ? 'Alerte marquée comme traitée.' : 'Alerte rouverte.');
      await load();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Impossible de mettre à jour le statut.');
    }
  };

  const handleDeleteNotification = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await apiRequest(`/api/notifications/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      setFeedback('Notification supprimée.');
      await load();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  };

  const updateLocalRule = (ruleKey: string, patch: Partial<NotificationRule>) => {
    setRules((prev) => prev.map((r) => (r.ruleKey === ruleKey ? { ...r, ...patch } : r)));
  };

  const addIntervalToRule = (rule: NotificationRule) => {
    const raw = (customIntervalDraft[rule.ruleKey] || '').trim();
    const num = Number(raw);
    if (!raw || !Number.isInteger(num) || num < 0 || num > 365) {
      setFeedback('Saisissez un nombre entier de jours compris entre 0 et 365.');
      return;
    }
    const existing = rule.intervalsDays && rule.intervalsDays.length > 0 ? rule.intervalsDays : [rule.daysAhead];
    const next = Array.from(new Set([...existing, num])).sort((a, b) => b - a);
    updateLocalRule(rule.ruleKey, { intervalsDays: next, daysAhead: next[0] });
    setCustomIntervalDraft((prev) => ({ ...prev, [rule.ruleKey]: '' }));
  };

  const removeIntervalFromRule = (rule: NotificationRule, day: number) => {
    const existing = rule.intervalsDays && rule.intervalsDays.length > 0 ? rule.intervalsDays : [rule.daysAhead];
    if (existing.length <= 1) {
      setFeedback('Conservez au moins un palier d’alerte.');
      return;
    }
    const next = existing.filter((d) => d !== day);
    updateLocalRule(rule.ruleKey, { intervalsDays: next, daysAhead: next[0] });
  };

  const saveRule = async (r: NotificationRule) => {
    setSavingRule(r.ruleKey);
    setFeedback('');
    try {
      const intervals = r.intervalsDays && r.intervalsDays.length > 0 ? r.intervalsDays : [Number(r.daysAhead)];
      await apiRequest(`/api/notifications/rules/${r.ruleKey}`, {
        method: 'PATCH',
        body: JSON.stringify({
          daysAhead: intervals[0],
          intervalsDays: intervals,
          overdueEnabled: r.overdueEnabled !== false,
          priority: r.priority,
          enabled: r.enabled,
          repeatIntervalHours: Number(r.repeatIntervalHours),
        }),
      });
      setFeedback(`Règle « ${r.label} » enregistrée (${intervals.map((d) => (d === 0 ? 'J' : `J-${d}`)).join(', ')}).`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur sauvegarde règle.');
    } finally {
      setSavingRule(null);
    }
  };

  const savePreferences = async () => {
    if (!prefs) return;
    setSavingPrefs(true);
    setFeedback('');
    try {
      const saved = await apiRequest<UserNotificationPreferences>('/api/notifications/preferences', {
        method: 'PUT',
        body: JSON.stringify(prefs),
      });
      setPrefs(saved);
      setFeedback('Préférences de notification enregistrées.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur sauvegarde préférences.');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleRequestDesktopPerm = async () => {
    const perm = await requestDesktopNotificationPermission();
    setDesktopPerm(perm);
    setFeedback(
      perm === 'granted'
        ? 'Notifications bureau autorisées.'
        : perm === 'denied'
          ? 'Autorisation refusée. Activez-les dans les paramètres du navigateur ou de Windows.'
          : perm === 'unsupported'
            ? 'API Notification non disponible dans ce contexte.'
            : 'Demande d’autorisation fermée sans réponse.'
    );
  };

  const handleTestDesktop = () => {
    const res = fireDesktopTestNotification(prefs?.soundEnabled !== false);
    setFeedback(res.message);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Centre d’alertes & rappels"
        subtitle="Surveillance automatique côté serveur des échéances, contrats, documents, assurances, ruptures de stock, factures, chantiers, agenda et congés."
        action={
          <>
            <Button variant="secondary" size="sm" onClick={() => void handleRunChecks()} disabled={checking}>
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Analyse…' : 'Lancer le contrôle'}</span>
            </Button>
            {tab === 'inbox' && (
              <Button variant="primary" size="sm" onClick={() => void handleMarkAllRead()}>
                <CheckCheck className="h-3.5 w-3.5" />
                <span>Tout marquer lu</span>
              </Button>
            )}
          </>
        }
      />

      {feedback && (
        <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)] px-4 py-2.5 text-xs text-[var(--text-primary)]">
          {feedback}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] pb-3">
        <button
          type="button"
          onClick={() => setTab('inbox')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium cursor-pointer transition-colors ${
            tab === 'inbox'
              ? 'bg-[var(--accent)] text-[var(--accent-on)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Bell className="h-4 w-4" />
          <span>Notifications</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('rules')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium cursor-pointer transition-colors ${
            tab === 'rules'
              ? 'bg-[var(--accent)] text-[var(--accent-on)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]'
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" />
          <span>Règles & délais ({rules.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('preferences')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium cursor-pointer transition-colors ${
            tab === 'preferences'
              ? 'bg-[var(--accent)] text-[var(--accent-on)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Settings2 className="h-4 w-4" />
          <span>Préférences & historique</span>
        </button>
      </div>

      {tab === 'inbox' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['unread', 'Non lues'],
                  ['all', 'Toutes'],
                  ['urgent', 'Urgentes & expirées'],
                  ['deadlines', 'Échéances'],
                  ['stock', 'Stock'],
                  ['finance', 'Finance'],
                  ['hr', 'RH'],
                  ['snoozed', 'Reportées'],
                  ['completed', 'Traitées'],
                  ['archived', 'Archivées'],
                ] as Array<[InboxFilter, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors border ${
                    filter === id
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-1 min-w-[240px] max-w-md items-center gap-2">
              <label className="relative block flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  aria-label="Rechercher une alerte"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Rechercher une alerte…"
                  className={`pl-8 py-1.5 text-xs ${inputCls}`}
                />
              </label>
              <select
                aria-label="Trier les alertes"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'recent' | 'priority')}
                className={`w-auto py-1.5 text-xs ${inputCls}`}
              >
                <option value="recent">Plus récentes</option>
                <option value="priority">Priorité</option>
              </select>
            </div>
          </div>

          {loading ? (
            <LoadingRows count={4} />
          ) : filtered.length === 0 ? (
            <EmptyState
              title="Aucune alerte dans cette vue"
              description="Le moteur serveur vérifie automatiquement toutes les échéances à intervalles réguliers et sans doublons."
            />
          ) : (
            <div className="space-y-2.5">
              {filtered.map((n) => {
                const pm = PRIORITY_META[n.priority];
                const catLabel = n.category ? CATEGORY_LABELS[n.category] : 'Général';
                return (
                  <Panel
                    key={n.id}
                    className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      !n.isRead ? 'border-[var(--accent)]/40' : ''
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusText label={pm.label} tone={pm.tone} />
                        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                          {catLabel}
                        </span>
                        {n.dueDate && (
                          <span className="text-[11px] text-[var(--text-muted)] font-mono-tabular">
                            Éch. {n.dueDate}
                          </span>
                        )}
                        {n.intervalDays !== null && n.intervalDays !== undefined && (
                          <span className="text-[11px] text-[var(--text-muted)] font-mono-tabular">
                            ({n.intervalDays === 0 ? 'Jour J' : `J-${n.intervalDays}`})
                          </span>
                        )}
                        <span className="text-[11px] text-[var(--text-muted)] font-mono-tabular">
                          {n.createdAt.slice(0, 16).replace('T', ' ')}
                        </span>
                        {n.snoozedUntil && isNotificationSnoozed(n.snoozedUntil) && (
                          <span className="text-[11px] font-medium text-[var(--warning)] font-mono-tabular">
                            Reportée jusqu’au {n.snoozedUntil.slice(0, 16).replace('T', ' ')}
                          </span>
                        )}
                        {n.completedAt && (
                          <span className="text-[11px] font-medium text-[var(--success)]">
                            Traitée
                          </span>
                        )}
                      </div>
                      <p className={`text-sm ${n.isRead || n.completedAt ? 'text-[var(--text-secondary)]' : 'font-semibold text-[var(--text-primary)]'}`}>
                        {n.title}
                      </p>
                      <p className="text-xs text-[var(--text-secondary)]">{n.summary}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {onNavigate && n.linkedModule && (
                        <Button size="sm" variant="secondary" onClick={() => onNavigate(n.linkedModule)}>
                          <span>Ouvrir</span>
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {!n.isArchived && !n.completedAt && (
                        <>
                          {n.snoozedUntil && isNotificationSnoozed(n.snoozedUntil) ? (
                            <Button size="sm" variant="ghost" onClick={() => void snoozeNotification(n, null)} title="Annuler le report">
                              <AlarmClockOff className="h-3.5 w-3.5" />
                              <span>Réactiver</span>
                            </Button>
                          ) : (
                            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5">
                              <Clock className="h-3 w-3 text-[var(--text-muted)] mx-1" />
                              {(
                                [
                                  [60, '1h'],
                                  [240, '4h'],
                                  [1440, 'Demain'],
                                  [4320, '3j'],
                                ] as Array<[number, string]>
                              ).map(([mins, lbl]) => (
                                <button
                                  key={mins}
                                  type="button"
                                  onClick={() => void snoozeNotification(n, mins)}
                                  className="rounded px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  {lbl}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                      {!n.isArchived && (
                        <Button size="sm" variant="ghost" onClick={() => void toggleCompleted(n)} title={n.completedAt ? 'Rouvrir' : 'Marquer traitée'}>
                          <CheckCircle2 className={`h-3.5 w-3.5 ${n.completedAt ? 'text-[var(--success)]' : ''}`} />
                          <span>{n.completedAt ? 'Rouvrir' : 'Traitée'}</span>
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => void toggleRead(n)}>
                        {n.isRead ? 'Non lue' : 'Marquer lue'}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void toggleArchive(n)} title={n.isArchived ? 'Restaurer' : 'Archiver'}>
                        <Archive className="h-3.5 w-3.5" />
                      </Button>
                      {n.isArchived && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                          title="Supprimer définitivement"
                          onClick={() => {
                            setDeleteError('');
                            setDeleteTarget(n);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </Panel>
                );
              })}
            </div>
          )}
        </div>
      ) : tab === 'rules' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {rules.map((r) => {
            const intervals = r.intervalsDays && r.intervalsDays.length > 0 ? r.intervalsDays : [r.daysAhead];
            return (
              <Panel key={r.ruleKey} className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--text-primary)]">{r.label}</p>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{r.description}</p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--text-primary)] shrink-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      disabled={!canManageRules}
                      onChange={(e) => updateLocalRule(r.ruleKey, { enabled: e.target.checked })}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <span>Active</span>
                  </label>
                </div>

                {r.ruleKey !== 'STOCK_LOW' && r.ruleKey !== 'STOCK_OUT' && (
                  <div className="space-y-2">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      Paliers de rappel avant échéance (jours)
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {intervals.map((d) => (
                        <span
                          key={d}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] font-mono-tabular"
                        >
                          {d === 0 ? 'Jour J' : `J-${d}`}
                          {canManageRules && intervals.length > 1 && (
                            <button
                              type="button"
                              aria-label={`Retirer palier ${d} jours`}
                              onClick={() => removeIntervalFromRule(r, d)}
                              className="ml-0.5 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      ))}
                      {canManageRules && (
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            max="365"
                            placeholder="ex: 10"
                            value={customIntervalDraft[r.ruleKey] || ''}
                            onChange={(e) => setCustomIntervalDraft((prev) => ({ ...prev, [r.ruleKey]: e.target.value }))}
                            className="w-16 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)] font-mono-tabular"
                          />
                          <button
                            type="button"
                            onClick={() => addIntervalToRule(r)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer"
                            title="Ajouter un palier"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">Priorité par défaut</span>
                    <select
                      disabled={!canManageRules}
                      value={r.priority}
                      onChange={(e) => updateLocalRule(r.ruleKey, { priority: e.target.value as PriorityLevel })}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-1.5 text-sm text-[var(--text-primary)]"
                    >
                      <option value="LOW">Faible</option>
                      <option value="MEDIUM">Normale</option>
                      <option value="HIGH">Élevée</option>
                      <option value="URGENT">Urgente</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">Relance retard (heures)</span>
                    <input
                      type="number"
                      min="1"
                      max="720"
                      disabled={!canManageRules}
                      value={r.repeatIntervalHours}
                      onChange={(e) => updateLocalRule(r.ruleKey, { repeatIntervalHours: Number(e.target.value) })}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-1.5 text-sm text-[var(--text-primary)] font-mono-tabular"
                    />
                  </label>
                </div>

                {r.ruleKey !== 'STOCK_LOW' && r.ruleKey !== 'STOCK_OUT' && (
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={r.overdueEnabled !== false}
                      disabled={!canManageRules}
                      onChange={(e) => updateLocalRule(r.ruleKey, { overdueEnabled: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                    <span>Continuer à relancer après expiration tant que non résolu</span>
                  </label>
                )}

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
                  <span>
                    Dernière vérif. : {r.lastRunAt ? r.lastRunAt.slice(0, 16).replace('T', ' ') : 'Jamais'}
                  </span>
                  {canManageRules && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={savingRule === r.ruleKey}
                      onClick={() => void saveRule(r)}
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{savingRule === r.ruleKey ? 'Sauvegarde…' : 'Enregistrer'}</span>
                    </Button>
                  )}
                </div>
              </Panel>
            );
          })}
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel className="p-5 space-y-5">
            <div className="flex items-center gap-2.5">
              <BellRing className="h-4 w-4 text-[var(--accent-text)]" />
              <div>
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Notifications système Windows & mobile</h3>
                <p className="text-xs text-[var(--text-secondary)]">Paramètres propres à votre compte utilisateur.</p>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text-primary)]">
                  État permission système :{' '}
                  <strong className="font-semibold">
                    {desktopPerm === 'granted'
                      ? 'Autorisée'
                      : desktopPerm === 'denied'
                        ? 'Refusée'
                        : desktopPerm === 'unsupported'
                          ? 'Non supportée ici'
                          : 'Non demandée'}
                  </strong>
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {desktopPerm !== 'granted' && desktopPerm !== 'unsupported' && (
                    <Button size="sm" variant="secondary" onClick={() => void handleRequestDesktopPerm()}>
                      Activer bureau
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={handleTestDesktop}>
                    Tester
                  </Button>
                </div>
              </div>
              <p className="text-[11px] text-[var(--text-muted)] flex items-start gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span>
                  Sur navigateur / WebView2, les alertes système s’affichent lorsque la fenêtre est ouverte et que l’autorisation est accordée. Si Windows ou Android bloque l’app en arrière-plan (mode économie d’énergie / arrêt forcé), les alertes restent synchronisées dès la réouverture.
                </span>
              </p>
            </div>

            {prefs && (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] p-3 text-xs text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prefs.desktopEnabled}
                      onChange={(e) => setPrefs({ ...prefs, desktopEnabled: e.target.checked })}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <span>Notifications bureau Windows</span>
                  </label>
                  <label className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] p-3 text-xs text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prefs.mobileEnabled}
                      onChange={(e) => setPrefs({ ...prefs, mobileEnabled: e.target.checked })}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <span>Notifications système Android</span>
                  </label>
                  <label className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] p-3 text-xs text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prefs.soundEnabled !== false}
                      onChange={(e) => setPrefs({ ...prefs, soundEnabled: e.target.checked })}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <Volume2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span>Son des notifications</span>
                  </label>
                  <label className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] p-3 text-xs text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prefs.repeatOverdueEnabled !== false}
                      onChange={(e) => setPrefs({ ...prefs, repeatOverdueEnabled: e.target.checked })}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <RefreshCw className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span>Relancer les échéances dépassées</span>
                  </label>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Remarque : le volume et la sonnerie finale dépendent toujours du mode silencieux / Ne pas déranger de Windows ou d’Android.
                </p>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">Priorité minimale des alertes système</span>
                  <select
                    value={prefs.minPriority}
                    onChange={(e) => setPrefs({ ...prefs, minPriority: e.target.value as PriorityLevel })}
                    className={inputCls}
                  >
                    <option value="LOW">Toutes (dès Faible)</option>
                    <option value="MEDIUM">Normale et +</option>
                    <option value="HIGH">Élevée et Urgente</option>
                    <option value="URGENT">Urgentes uniquement</option>
                  </select>
                </label>

                <div className="space-y-2">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">Catégories actives</span>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(Object.keys(CATEGORY_LABELS) as NotificationCategory[]).map((cat) => (
                      <label key={cat} className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefs.categories[cat] !== false}
                          onChange={(e) =>
                            setPrefs({
                              ...prefs,
                              categories: { ...prefs.categories, [cat]: e.target.checked },
                            })
                          }
                          className="h-3.5 w-3.5 accent-[var(--accent)]"
                        />
                        <span>{CATEGORY_LABELS[cat]}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] p-3 space-y-2.5">
                  <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prefs.quietHoursEnabled}
                      onChange={(e) => setPrefs({ ...prefs, quietHoursEnabled: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                    <Clock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span>Heures silencieuses (notifications bureau)</span>
                  </label>
                  {prefs.quietHoursEnabled && (
                    <div className="grid grid-cols-2 gap-3">
                      <label className="space-y-1 text-[11px] text-[var(--text-secondary)]">
                        <span>Début (heure)</span>
                        <input
                          type="number"
                          min="0"
                          max="23"
                          value={prefs.quietStartHour}
                          onChange={(e) => setPrefs({ ...prefs, quietStartHour: Number(e.target.value) })}
                          className={`py-1.5 text-xs ${inputCls}`}
                        />
                      </label>
                      <label className="space-y-1 text-[11px] text-[var(--text-secondary)]">
                        <span>Fin (heure)</span>
                        <input
                          type="number"
                          min="0"
                          max="23"
                          value={prefs.quietEndHour}
                          onChange={(e) => setPrefs({ ...prefs, quietEndHour: Number(e.target.value) })}
                          className={`py-1.5 text-xs ${inputCls}`}
                        />
                      </label>
                    </div>
                  )}
                </div>

                <Button variant="primary" size="sm" onClick={() => void savePreferences()} disabled={savingPrefs}>
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingPrefs ? 'Sauvegarde…' : 'Enregistrer mes préférences'}</span>
                </Button>
              </div>
            )}
          </Panel>

          <div className="space-y-5">
            <Panel className="p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[var(--accent-text)]" />
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Historique du moteur serveur</h3>
              </div>
              {runs.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">Aucune exécution enregistrée.</p>
              ) : (
                <div className="max-h-60 overflow-y-auto divide-y divide-[var(--border-subtle)] text-xs">
                  {runs.map((run) => (
                    <div key={run.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-[var(--text-primary)]">
                          {run.triggerSource === 'boot'
                            ? 'Démarrage'
                            : run.triggerSource === 'catchup'
                              ? 'Rattrapage après arrêt'
                              : run.triggerSource === 'manual'
                                ? 'Contrôle manuel'
                                : 'Cycle automatique'}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)] font-mono-tabular">
                          {run.finishedAt.slice(0, 19).replace('T', ' ')}
                          {run.gapMinutes !== null ? ` · écart ${run.gapMinutes} min` : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                        <div>+{run.insertedCount} / {run.scannedCount}</div>
                        <div className="text-[var(--text-muted)]">{run.skippedDuplicates} doublons ignorés</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel className="p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Journal de diffusion OS</h3>
              {deliveries.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">Aucune tentative de notification système enregistrée pour le moment.</p>
              ) : (
                <div className="max-h-60 overflow-y-auto divide-y divide-[var(--border-subtle)] text-xs">
                  {deliveries.map((d) => {
                    const sm = DELIVERY_STATUS_META[d.status];
                    return (
                      <div key={d.id} className="py-2 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-[var(--text-primary)] truncate">
                            {d.notificationTitle || d.notificationId}
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            {d.channel === 'WINDOWS_DESKTOP' ? 'Windows / Bureau' : d.channel === 'ANDROID_PUSH' ? 'Android' : 'App'} · {d.attemptedAt.slice(0, 16).replace('T', ' ')}
                          </p>
                          {d.detail && <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">{d.detail}</p>}
                        </div>
                        <StatusText label={sm.label} tone={sm.tone} />
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Supprimer la notification"
        itemLabel={deleteTarget?.title || ''}
        warning="Cette notification archivée sera définitivement retirée du centre d’alertes."
        error={deleteError}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteNotification}
      />
    </div>
  );
}
