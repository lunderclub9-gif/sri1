import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Cell,
  Legend,
} from 'recharts';
import {
  ArrowRight,
  CalendarDays,
  AlertTriangle,
  Briefcase,
  Receipt,
  Wallet,
  ShieldCheck,
  CheckSquare,
  Boxes,
  Plus,
  SlidersHorizontal,
  ArrowUp,
  ArrowDown,
  Bell,
  Clock,
  FileSignature,
  CheckCircle2,
  Banknote,
  RotateCcw,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import { formatMoney } from '../../domain/finance';
import { hasPermission } from '../../domain/rbac';
import { PROJECT_STATUS_LABELS, ROLE_LABELS, TASK_STATUS_LABELS } from '../../i18n/strings';
import type { LanguageCode, ModuleResource, Project, ProjectStatus, RoleKey, TaskStatus } from '../../types/domain';
import type { ContextSelection } from '../ContextPanel';
import {
  Button,
  CurrencyText,
  EmptyState,
  ErrorState,
  FilterTabs,
  LoadingRows,
  MetricTile,
  Panel,
  StatusText,
} from '../ui/Primitives';

interface WidgetPref {
  id: string;
  label: string;
  visible: boolean;
  order: number;
}

interface DashboardData {
  companyName: string;
  currency: string;
  showFinance: boolean;
  kpis: {
    activeProjects: number;
    completedProjects?: number;
    delayedProjects: number;
    openTasks: number;
    overdueTasksCount?: number;
    myOpenTasks: number;
    pendingApprovals: number;
    lowStockCount: number;
    revenueMinor: number;
    revenueHtMinor: number;
    paymentsReceivedMinor?: number;
    unpaidInvoicesMinor: number;
    overdueInvoicesCount: number;
    expensesMinor: number;
    confirmedExpensesHtMinor: number;
    pendingExpensesMinor: number;
    rejectedExpensesMinor: number;
    billingBalanceAfterApprovedExpensesHtMinor: number;
    cashBalanceMinor: number;
  };
  alertsSummary?: {
    unreadNotifications: number;
    maintenanceDue: number;
    inspectionDue: number;
    insuranceDue: number;
    contractsExpiring: number;
    hrExpiring: number;
    documentsExpiring: number;
    stockLow: number;
    totalCritical: number;
  };
  upcomingDeadlines?: Array<{
    id: string;
    category: string;
    module: ModuleResource;
    title: string;
    dueDate: string;
    daysLeft: number;
    severity: 'OVERDUE' | 'URGENT' | 'SOON';
  }>;
  monthlyCashflow?: Array<{
    key: string;
    month: string;
    revenueMinor: number;
    expensesMinor: number;
  }>;
  projects: Project[];
  unpaidInvoices: Array<{
    id: string;
    number: string;
    dueDate: string;
    status: string;
    remainingMinor: number;
    customerName: string;
  }>;
  upcomingEvents: Array<{
    id: string;
    title: string;
    startAt: string;
    location: string;
    projectName: string | null;
  }>;
  priorityTasks: Array<{
    id: string;
    title: string;
    projectName: string | null;
    assigneeName: string;
    priority: string;
    status: TaskStatus;
    dueDate: string;
  }>;
  recentAudit: Array<{
    id: string;
    actorName: string;
    action: string;
    summary: string;
    createdAt: string;
  }>;
}

const DEFAULT_WIDGETS: WidgetPref[] = [
  { id: 'kpis', label: 'Indicateurs clés', visible: true, order: 0 },
  { id: 'overviewGrid', label: 'Vue financière & chantiers', visible: true, order: 1 },
  { id: 'tasksAndInvoices', label: 'Tâches prioritaires & factures', visible: true, order: 2 },
  { id: 'alerts', label: 'Alertes & échéances centralisées', visible: true, order: 3 },
  { id: 'activityAndSchedule', label: 'Activité récente & agenda', visible: true, order: 4 },
];

function getRoleDefaultWidgets(role: RoleKey): WidgetPref[] {
  if (role === 'EMPLOYEE') {
    return DEFAULT_WIDGETS.map((w) => ({ ...w, visible: w.id !== 'overviewGrid' || true }));
  }
  return DEFAULT_WIDGETS;
}

type PeriodKey = 'ALL' | 'TODAY' | 'WEEK' | 'MONTH' | 'QUARTER' | 'YEAR';

const PERIOD_TABS: Array<{ key: PeriodKey; label: string }> = [
  { key: 'ALL', label: 'Tout' },
  { key: 'TODAY', label: "Aujourd'hui" },
  { key: 'WEEK', label: 'Semaine' },
  { key: 'MONTH', label: 'Ce mois' },
  { key: 'QUARTER', label: 'Trimestre' },
  { key: 'YEAR', label: 'Cette année' },
];

function computePeriodRange(period: PeriodKey): { from?: string; to?: string } {
  if (period === 'ALL') return {};
  const now = new Date();
  const toIso = (d: Date) => d.toISOString().slice(0, 10);
  const today = toIso(now);
  if (period === 'TODAY') return { from: today, to: today };
  if (period === 'WEEK') {
    const day = now.getUTCDay();
    const diffToMon = (day + 6) % 7;
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - diffToMon));
    return { from: toIso(start), to: today };
  }
  if (period === 'MONTH') {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return { from: toIso(start), to: today };
  }
  if (period === 'QUARTER') {
    const qStartMonth = Math.floor(now.getUTCMonth() / 3) * 3;
    const start = new Date(Date.UTC(now.getUTCFullYear(), qStartMonth, 1));
    return { from: toIso(start), to: today };
  }
  const start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  return { from: toIso(start), to: today };
}

export function DashboardModule({
  userFirstName,
  userFullName,
  role,
  lang,
  syncLabel,
  unreadCount = 0,
  onNavigate,
  onQuickAction,
  onSelectContext,
}: {
  userFirstName: string;
  userFullName?: string;
  role: RoleKey;
  lang: LanguageCode;
  syncLabel?: string;
  unreadCount?: number;
  onNavigate: (module: ModuleResource, recordId?: string) => void;
  onQuickAction: (module: ModuleResource, action: string) => void;
  onSelectContext: (sel: ContextSelection) => void;
}) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [widgets, setWidgets] = useState<WidgetPref[]>(() => getRoleDefaultWidgets(role));
  const [customizing, setCustomizing] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [period, setPeriod] = useState<PeriodKey>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = (targetPeriod: PeriodKey = period) => {
    setLoading(true);
    setError(null);
    const range = computePeriodRange(targetPeriod);
    const qs = range.from && range.to ? `?from=${range.from}&to=${range.to}` : '';
    Promise.all([
      apiRequest<DashboardData>(`/api/dashboard${qs}`),
      apiRequest<{ dashboardWidgets: WidgetPref[] }>('/api/preferences').catch(() => ({
        dashboardWidgets: [],
      })),
    ])
      .then(([dash, prefs]) => {
        setData(dash);
        const validIds = new Set(DEFAULT_WIDGETS.map((w) => w.id));
        const saved = (prefs.dashboardWidgets || []).filter((w) => validIds.has(w.id));
        if (saved.length > 0) {
          const merged = DEFAULT_WIDGETS.map((def) => {
            const match = saved.find((s) => s.id === def.id);
            return match ? { ...def, visible: match.visible, order: match.order } : def;
          }).sort((a, b) => a.order - b.order);
          setWidgets(merged);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Erreur de chargement du tableau de bord.');
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    loadDashboard(period);
  }, [period]);

  const persistWidgets = async (next: WidgetPref[]) => {
    const normalized = next.map((w, idx) => ({ ...w, order: idx }));
    setWidgets(normalized);
    setSavingPrefs(true);
    try {
      await apiRequest('/api/preferences', {
        method: 'PUT',
        body: JSON.stringify({ dashboardWidgets: normalized }),
      });
    } catch {
      // Keep local choice visible even if offline
    } finally {
      setSavingPrefs(false);
    }
  };

  const toggleWidget = (id: string) => {
    void persistWidgets(widgets.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w)));
  };

  const moveWidget = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= widgets.length) return;
    const copy = [...widgets];
    const tmp = copy[idx];
    copy[idx] = copy[target];
    copy[target] = tmp;
    void persistWidgets(copy);
  };

  const resetWidgets = () => {
    void persistWidgets(getRoleDefaultWidgets(role));
  };

  if (loading) return <LoadingRows count={6} />;
  if (error || !data) {
    return (
      <ErrorState
        message={error || 'Impossible de charger le tableau de bord.'}
        onRetry={() => loadDashboard()}
      />
    );
  }

  const todayFormatted = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

  const chartData = data.projects.map((p) => ({
    name: p.reference,
    progress: p.progressPercent,
    fullName: p.name,
  }));

  const cashflowData = (data.monthlyCashflow || []).map((m) => ({
    month: m.month,
    Revenus: Math.round(m.revenueMinor / 100),
    Dépenses: Math.round(m.expensesMinor / 100),
  }));
  const hasCashflowActivity = cashflowData.some((m) => m.Revenus > 0 || m.Dépenses > 0);

  const statusTone = (s: ProjectStatus) =>
    s === 'COMPLETED' ? 'success' : s === 'QUALITY_CHECK' ? 'warning' : s === 'IN_PROGRESS' ? 'accent' : 'neutral';

  const visibleWidgets = widgets.filter((w) => w.visible).sort((a, b) => a.order - b.order);

  const renderWidget = (id: string) => {
    switch (id) {
      case 'kpis':
        return (
          <div key="kpis" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MetricTile
              label="Chantiers actifs"
              value={data.kpis.activeProjects}
              Icon={Briefcase}
              meta={
                data.kpis.delayedProjects > 0
                  ? `${data.kpis.delayedProjects} en retard`
                  : `${data.kpis.completedProjects ?? 0} terminé(s)`
              }
              tone={data.kpis.delayedProjects > 0 ? 'warning' : 'accent'}
              onClick={() => onNavigate('projects')}
            />
            <MetricTile
              label="Chantiers terminés"
              value={data.kpis.completedProjects ?? 0}
              Icon={CheckCircle2}
              meta={data.kpis.delayedProjects > 0 ? `${data.kpis.delayedProjects} en dépassement d’échéance` : 'Aucun retard actif'}
              tone="success"
              onClick={() => onNavigate('projects')}
            />
            <MetricTile
              label={data.showFinance ? 'Tâches ouvertes' : 'Mes tâches ouvertes'}
              value={data.showFinance ? data.kpis.openTasks : data.kpis.myOpenTasks}
              Icon={CheckSquare}
              meta={
                (data.kpis.overdueTasksCount ?? 0) > 0
                  ? `${data.kpis.overdueTasksCount} en retard · ${data.kpis.myOpenTasks} assignée(s)`
                  : `${data.kpis.openTasks} ouverte(s) au total`
              }
              tone={(data.kpis.overdueTasksCount ?? 0) > 0 ? 'danger' : 'default'}
              onClick={() => onNavigate('planning')}
            />
            <MetricTile
              label="Alertes stock"
              value={data.kpis.lowStockCount}
              Icon={Boxes}
              meta="Produits sous seuil minimum"
              tone={data.kpis.lowStockCount > 0 ? 'warning' : 'success'}
              onClick={() => onNavigate('stock')}
            />

            {data.showFinance && (
              <>
                <MetricTile
                  label="Factures impayées (TTC)"
                  value={formatMoney(data.kpis.unpaidInvoicesMinor, data.currency)}
                  Icon={Receipt}
                  meta={
                    data.kpis.overdueInvoicesCount > 0
                      ? `${data.kpis.overdueInvoicesCount} facture(s) échue(s)`
                      : 'Aucune échéance dépassée'
                  }
                  tone={data.kpis.overdueInvoicesCount > 0 ? 'danger' : 'default'}
                  onClick={() => onNavigate('finance')}
                />
                <MetricTile
                  label="Paiements encaissés"
                  value={formatMoney(data.kpis.paymentsReceivedMinor ?? 0, data.currency)}
                  Icon={Banknote}
                  meta={`Facturé : ${formatMoney(data.kpis.revenueMinor, data.currency)}`}
                  tone="success"
                  onClick={() => onNavigate('finance')}
                />
                <MetricTile
                  label="Trésorerie disponible"
                  value={formatMoney(data.kpis.cashBalanceMinor, data.currency)}
                  Icon={Wallet}
                  meta={`Écart facturation HT − dépenses validées (hors main-d’œuvre et sorties de stock) : ${formatMoney(data.kpis.billingBalanceAfterApprovedExpensesHtMinor, data.currency)} · En attente TTC : ${formatMoney(data.kpis.pendingExpensesMinor, data.currency)} · Refusées TTC : ${formatMoney(data.kpis.rejectedExpensesMinor, data.currency)}`}
                  tone={data.kpis.billingBalanceAfterApprovedExpensesHtMinor < 0 ? 'danger' : 'accent'}
                  onClick={() => onNavigate('finance')}
                />
                <MetricTile
                  label="Approbations & alertes"
                  value={(data.alertsSummary?.totalCritical || 0) + data.kpis.pendingApprovals}
                  Icon={ShieldCheck}
                  meta={`${data.kpis.pendingApprovals} approbation(s) · ${data.alertsSummary?.unreadNotifications || 0} non lue(s)`}
                  tone={
                    (data.alertsSummary?.totalCritical || 0) > 0 || data.kpis.pendingApprovals > 0
                      ? 'warning'
                      : 'default'
                  }
                  onClick={() => onNavigate(data.kpis.pendingApprovals > 0 ? 'approvals' : 'notifications')}
                />
              </>
            )}
          </div>
        );

      case 'overviewGrid':
        return (
          <div key="overviewGrid" className="grid gap-6 xl:grid-cols-12 items-stretch">
            {data.showFinance && (
              <Panel className="xl:col-span-6 p-6 flex flex-col gap-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                      Aperçu financier (6 mois)
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Revenus facturés TTC vs dépenses validées TTC ({data.currency})
                    </p>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => onNavigate('reports')}>
                    <span>Rapports</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
                {hasCashflowActivity ? (
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={cashflowData} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                        <XAxis
                          dataKey="month"
                          tick={{ fill: 'var(--chart-tick)', fontSize: 12 }}
                          axisLine={{ stroke: 'var(--chart-grid)' }}
                          tickLine={false}
                        />
                        <YAxis
                          tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                          tick={{ fill: 'var(--chart-tick)', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--tooltip-bg)',
                            border: '1px solid var(--tooltip-border)',
                            borderRadius: 12,
                            color: 'var(--tooltip-text)',
                            fontSize: 12,
                          }}
                          formatter={(v: unknown) => [`${Number(v).toLocaleString('fr-FR')} ${data.currency}`, '']}
                        />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar dataKey="Revenus" fill="var(--accent)" radius={[6, 6, 0, 0]} maxBarSize={32} />
                        <Bar dataKey="Dépenses" fill="var(--chart-secondary)" radius={[6, 6, 0, 0]} maxBarSize={32} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="flex-1 flex items-center">
                    <EmptyState
                      title="Aucun flux financier enregistré"
                      description="Les revenus et dépenses apparaîtront ici dès la saisie de vos premières factures et charges."
                      action={
                        hasPermission(role, 'finance', 'create') ? (
                          <Button size="sm" variant="secondary" onClick={() => onQuickAction('finance', 'new-invoice')}>
                            <Plus className="h-3.5 w-3.5" />
                            <span>Créer une facture</span>
                          </Button>
                        ) : undefined
                      }
                    />
                  </div>
                )}
              </Panel>
            )}

            <Panel className={`${data.showFinance ? 'xl:col-span-6' : 'xl:col-span-12'} p-6 flex flex-col gap-4`}>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                    Aperçu des chantiers
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Progression calculée à partir des phases réelles
                  </p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => onNavigate('projects')}>
                  <span>Tous les chantiers</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
              {data.projects.length === 0 ? (
                <div className="flex-1 flex items-center">
                  <EmptyState
                    title="Aucun chantier actif"
                    description="Créez votre premier chantier pour suivre les phases, contrôles qualité et échéances."
                    action={
                      hasPermission(role, 'projects', 'create') ? (
                        <Button size="sm" variant="primary" onClick={() => onQuickAction('projects', 'new')}>
                          <Plus className="h-3.5 w-3.5" />
                          <span>Nouveau chantier</span>
                        </Button>
                      ) : undefined
                    }
                  />
                </div>
              ) : (
                <>
                  <div className="h-44 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                        <XAxis
                          dataKey="name"
                          tick={{ fill: 'var(--chart-tick)', fontSize: 12 }}
                          axisLine={{ stroke: 'var(--chart-grid)' }}
                          tickLine={false}
                        />
                        <YAxis
                          domain={[0, 100]}
                          tickFormatter={(v) => `${v}%`}
                          tick={{ fill: 'var(--chart-tick)', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          cursor={{ fill: 'var(--accent-soft)' }}
                          contentStyle={{
                            backgroundColor: 'var(--tooltip-bg)',
                            border: '1px solid var(--tooltip-border)',
                            borderRadius: 12,
                            color: 'var(--tooltip-text)',
                            fontSize: 12,
                          }}
                          formatter={(value: unknown) => [`${String(value)}%`, 'Avancement']}
                        />
                        <Bar dataKey="progress" radius={[6, 6, 0, 0]} maxBarSize={42}>
                          {chartData.map((entry, idx) => (
                            <Cell
                              key={entry.name}
                              fill={
                                entry.progress >= 80
                                  ? 'var(--success)'
                                  : idx % 2 === 0
                                  ? 'var(--accent)'
                                  : 'var(--chart-tertiary)'
                              }
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                    {data.projects.slice(0, 4).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          onSelectContext({
                            module: 'projects',
                            id: p.id,
                            title: p.name,
                            subtitle: `${p.reference} · ${p.customerName}`,
                            image: p.coverImage,
                            meta: [
                              { label: 'Activités', value: p.activities.map((a) => a.displayName).join(', ') },
                              { label: 'Responsable', value: p.managerName },
                              { label: 'Site', value: p.siteAddress },
                              { label: 'Échéance', value: p.dueDate },
                            ],
                            notes: p.notes,
                            onOpenFull: () => onNavigate('projects', p.id),
                          })
                        }
                        className="flex w-full items-center justify-between gap-4 py-2.5 px-2 text-left transition-colors hover:bg-[var(--bg-panel-elevated)]/60 rounded-lg cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-[var(--text-primary)]">{p.name}</p>
                          <p className="truncate text-xs text-[var(--text-secondary)]">
                            {p.reference} · {p.customerName}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <StatusText label={PROJECT_STATUS_LABELS[lang][p.status]} tone={statusTone(p.status)} />
                          <span className="font-mono-tabular text-xs font-medium text-[var(--text-primary)] w-10 text-right">
                            {p.progressPercent}%
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </Panel>
          </div>
        );

      case 'tasksAndInvoices':
        return (
          <div key="tasksAndInvoices" className="grid gap-6 xl:grid-cols-12 items-stretch">
            <Panel className={`${data.showFinance ? 'xl:col-span-7' : 'xl:col-span-12'} p-6 space-y-4`}>
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Tâches prioritaires
                </h3>
                <Button size="sm" variant="ghost" onClick={() => onNavigate('planning')}>
                  <span>Planning</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
              {data.priorityTasks.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--text-secondary)]">
                  Aucune tâche ouverte en attente.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                        <th className="py-2 pr-4 font-medium">Tâche</th>
                        <th className="py-2 pr-4 font-medium">Responsable</th>
                        <th className="py-2 pr-4 font-medium">Statut</th>
                        <th className="py-2 text-right font-medium">Échéance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {data.priorityTasks.map((t) => (
                        <tr
                          key={t.id}
                          className="hover:bg-[var(--bg-panel-elevated)]/40 transition-colors cursor-pointer"
                          onClick={() => onNavigate('planning')}
                        >
                          <td className="py-2.5 pr-4">
                            <p className="font-medium text-[var(--text-primary)]">{t.title}</p>
                            <p className="text-xs text-[var(--text-secondary)]">{t.projectName || 'Général'}</p>
                          </td>
                          <td className="py-2.5 pr-4 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                            {t.assigneeName}
                          </td>
                          <td className="py-2.5 pr-4">
                            <StatusText
                              label={TASK_STATUS_LABELS[lang][t.status]}
                              tone={
                                t.status === 'BLOCKED'
                                  ? 'danger'
                                  : t.status === 'IN_PROGRESS'
                                  ? 'accent'
                                  : 'neutral'
                              }
                            />
                          </td>
                          <td className="py-2.5 text-right font-mono-tabular text-xs text-[var(--text-secondary)] whitespace-nowrap">
                            {t.dueDate}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            {data.showFinance && (
              <Panel className="xl:col-span-5 p-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                      Factures à encaisser
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Reste dû : <CurrencyText minorUnits={data.kpis.unpaidInvoicesMinor} />
                    </p>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => onNavigate('finance')}>
                    <span>Finance</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  {data.unpaidInvoices.length === 0 ? (
                    <p className="py-6 text-center text-sm text-[var(--text-secondary)]">
                      Aucune facture impayée.
                    </p>
                  ) : (
                    data.unpaidInvoices.map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between gap-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                            {inv.number} · {inv.customerName}
                          </p>
                          <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5">
                            {inv.status === 'OVERDUE' && (
                              <AlertTriangle className="h-3.5 w-3.5 text-[var(--danger)]" />
                            )}
                            <span>Échéance {inv.dueDate}</span>
                          </p>
                        </div>
                        <CurrencyText
                          minorUnits={inv.remainingMinor}
                          className={`text-sm font-semibold shrink-0 ${
                            inv.status === 'OVERDUE'
                              ? 'text-[var(--danger)]'
                              : 'text-[var(--text-primary)]'
                          }`}
                        />
                      </div>
                    ))
                  )}
                </div>
              </Panel>
            )}
          </div>
        );

      case 'alerts': {
        const s = data.alertsSummary;
        const deadlines = data.upcomingDeadlines || [];
        return (
          <Panel key="alerts" className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Bell className="h-4 w-4 text-[var(--accent-text)]" />
                <div>
                  <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                    Alertes &amp; échéances centralisées
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {s?.maintenanceDue || 0} maintenance · {s?.inspectionDue || 0} contrôle tech. · {s?.insuranceDue || 0} assurance · {s?.contractsExpiring || 0} contrat · {s?.hrExpiring || 0} RH · {s?.documentsExpiring || 0} doc.
                  </p>
                </div>
              </div>
              <Button size="sm" variant="secondary" onClick={() => onNavigate('notifications')}>
                <span>Centre d’alertes</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
            {deadlines.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] py-2">
                Aucune échéance critique détectée dans les 30 à 45 prochains jours.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {deadlines.slice(0, 6).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onNavigate(d.module)}
                    className="flex flex-col items-start justify-between gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/70 p-3.5 text-left hover:border-[var(--accent-hover)]/60 transition-colors cursor-pointer"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                        {d.category}
                      </span>
                      <StatusText
                        label={d.daysLeft < 0 ? `${Math.abs(d.daysLeft)} j retard` : `J-${d.daysLeft}`}
                        tone={
                          d.severity === 'OVERDUE'
                            ? 'danger'
                            : d.severity === 'URGENT'
                            ? 'warning'
                            : 'accent'
                        }
                      />
                    </div>
                    <p className="text-xs font-semibold text-[var(--text-primary)] line-clamp-1">
                      {d.title}
                    </p>
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono-tabular text-[var(--text-muted)]">
                      <Clock className="h-3 w-3" />
                      {d.dueDate}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </Panel>
        );
      }

      case 'activityAndSchedule':
        return (
          <div key="activityAndSchedule" className="grid gap-6 xl:grid-cols-12 items-stretch">
            <Panel className="xl:col-span-7 p-6 space-y-4">
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Activité récente
              </h3>
              {data.recentAudit.length === 0 ? (
                <p className="py-4 text-sm text-[var(--text-secondary)]">
                  Aucune activité enregistrée pour le moment.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {data.recentAudit.slice(0, 6).map((a) => (
                    <div key={a.id} className="py-2.5 flex flex-wrap items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs text-[var(--text-primary)]">{a.summary}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">{a.actorName}</p>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] shrink-0">
                        {new Date(a.createdAt).toLocaleString('fr-FR', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel className="xl:col-span-5 p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <p className="flex items-center gap-2 font-display text-base font-semibold text-[var(--text-primary)]">
                  <CalendarDays className="h-4 w-4 text-[var(--accent-text)]" />
                  <span>Agenda à venir</span>
                </p>
                <Button size="sm" variant="ghost" onClick={() => onNavigate('planning')}>
                  <span>Ouvrir</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
              {data.upcomingEvents.length === 0 ? (
                <p className="py-4 text-sm text-[var(--text-secondary)]">
                  Aucun événement planifié.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {data.upcomingEvents.map((ev) => (
                    <div key={ev.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[var(--text-primary)]">{ev.title}</p>
                        <p className="truncate text-[var(--text-secondary)]">
                          {ev.location || ev.projectName || 'Siège'}
                        </p>
                      </div>
                      <span className="font-mono-tabular text-[var(--text-muted)] shrink-0">
                        {ev.startAt.slice(5, 16).replace('T', ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="space-y-8 pb-5">
      {/* Noir Impérial executive welcome */}
      <div className="relative isolate overflow-hidden flex flex-wrap items-end justify-between gap-5 rounded-[30px] border border-[var(--border-strong)] dark:border-[#d58aab]/20 bg-[linear-gradient(118deg,var(--bg-panel),var(--bg-panel-elevated)_65%,var(--bg-panel))] dark:bg-[linear-gradient(118deg,rgba(57,17,42,.92),rgba(25,17,29,.96)_48%,rgba(13,12,18,.98))] px-5 py-6 sm:px-9 sm:py-9 shadow-[var(--shadow-card)] dark:shadow-[0_24px_65px_-42px_rgba(148,27,75,.8),inset_0_1px_0_rgba(255,255,255,.07)] before:pointer-events-none before:absolute before:-right-16 before:-top-28 before:h-80 before:w-80 before:rounded-full before:border before:border-[var(--accent)]/10 dark:before:border-[#e6a1c1]/10 before:shadow-[0_0_0_28px_rgba(230,161,193,.025),0_0_0_58px_rgba(230,161,193,.018)] after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:w-1/2 after:bg-gradient-to-l after:from-[var(--accent)]/5 dark:after:from-[#941b4b]/10 after:to-transparent">
        <div className="relative z-10 space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
            <span className="font-bold uppercase tracking-[0.18em] text-[var(--accent-text)]">
              {data.companyName || 'REVÊTEMENT'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{ROLE_LABELS[lang][role]}</span>
            {syncLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span>{syncLabel}</span>
              </>
            )}
            {unreadCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => onNavigate('notifications')}
                  className="text-[var(--warning)] hover:underline cursor-pointer"
                >
                  {unreadCount} alerte(s) non lue(s)
                </button>
              </>
            )}
          </div>
          <h1 className="font-display text-3xl sm:text-[38px] font-bold tracking-[-0.035em] text-[var(--text-primary)]">
            Bonjour {userFirstName || userFullName || ''}
          </h1>
          <p className="text-[13px] font-medium text-[var(--text-secondary)] dark:text-[#c7b4c0] capitalize">{todayFormatted}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {hasPermission(role, 'projects', 'create') && (
            <Button variant="primary" size="sm" onClick={() => onQuickAction('projects', 'new')}>
              <Plus className="h-3.5 w-3.5" />
              <span>Chantier</span>
            </Button>
          )}
          {hasPermission(role, 'finance', 'create') && (
            <Button variant="secondary" size="sm" onClick={() => onQuickAction('finance', 'new-invoice')}>
              <Receipt className="h-3.5 w-3.5" />
              <span>Facture</span>
            </Button>
          )}
          {hasPermission(role, 'contracts', 'create') && (
            <Button variant="secondary" size="sm" onClick={() => onNavigate('contracts')}>
              <FileSignature className="h-3.5 w-3.5" />
              <span>Contrats</span>
            </Button>
          )}
          <Button
            variant={customizing ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setCustomizing((v) => !v)}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Personnaliser</span>
          </Button>
        </div>

        <div className="relative z-10 hidden min-w-[190px] items-center gap-3 rounded-[22px] border border-[var(--border-subtle)] dark:border-white/[0.09] bg-[var(--bg-canvas)]/70 dark:bg-black/20 px-4 py-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,.06)] xl:flex">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--accent)]/20 dark:border-[#d98bad]/20 bg-[var(--accent-soft)] dark:bg-gradient-to-br dark:from-[#8e1b4b]/45 dark:to-[#321426]/60 text-[var(--accent-text)] dark:text-[#f0a3c2] shadow-[0_8px_28px_-14px_rgba(194,55,112,.45)]">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-[var(--accent-text)] dark:text-[#c98aa7]">Vue d’ensemble</p>
            <p className="mt-1 font-display text-xl font-bold tracking-tight text-[var(--text-primary)] dark:text-white tabular-nums">{data.kpis.activeProjects} <span className="text-xs font-medium text-[var(--text-secondary)] dark:text-[#bcaab5]">chantiers actifs</span></p>
            <p className="mt-0.5 text-[10px] text-[var(--text-muted)] dark:text-[#a996a2]">{data.kpis.lowStockCount} alerte(s) de stock</p>
          </div>
        </div>
      </div>

      {data.showFinance && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FilterTabs
            items={PERIOD_TABS}
            active={period}
            onChange={(key) => setPeriod(key as PeriodKey)}
          />
          {period !== 'ALL' && (
            <span className="text-xs text-[var(--text-muted)]">
              Revenus, encaissements, dépenses et résultat filtrés sur la période sélectionnée
            </span>
          )}
        </div>
      )}

      {customizing && (
        <Panel className="p-4 space-y-3 border-[var(--accent-hover)]/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              Disposition des sections du tableau de bord
            </p>
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-[var(--text-muted)]">
                {savingPrefs ? 'Sauvegarde…' : 'Enregistré'}
              </span>
              <Button size="sm" variant="ghost" onClick={resetWidgets}>
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Réinitialiser</span>
              </Button>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {widgets.map((w, idx) => (
              <div
                key={w.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2"
              >
                <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer truncate">
                  <input
                    type="checkbox"
                    checked={w.visible}
                    onChange={() => toggleWidget(w.id)}
                    className="h-3.5 w-3.5 accent-[var(--accent)]"
                  />
                  <span className="truncate">{w.label}</span>
                </label>
                <div className="flex items-center shrink-0">
                  <button
                    type="button"
                    onClick={() => moveWidget(idx, -1)}
                    disabled={idx === 0}
                    aria-label="Monter"
                    className="p-1 text-[var(--text-secondary)] disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveWidget(idx, 1)}
                    disabled={idx === widgets.length - 1}
                    aria-label="Descendre"
                    className="p-1 text-[var(--text-secondary)] disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {visibleWidgets.map((w) => renderWidget(w.id))}
    </div>
  );
}
