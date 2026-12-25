import React, { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, CartesianGrid, Legend } from 'recharts';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import { apiRequest, downloadAuthorizedFile, downloadCsv } from '../../api/client';
import { formatMoney, type ActivityAttributionRow } from '../../domain/finance';
import { Button, CurrencyText, EmptyState, LoadingRows, MetricTile, Panel, SectionHeader, StatusText } from '../ui/Primitives';

interface AnalyticsData {
  totals: {
    totalProjects: number;
    totalSurfaceM2: number;
    totalRevenueMinor: number;
    totalCostMinor: number;
    totalMarginMinor: number;
    stockValuationMinor: number;
    fleetCostMinor: number;
  };
  projects: Array<{
    id: string;
    reference: string;
    name: string;
    status: string;
    surfaceM2: number;
    budgetMinor: number;
    revenueMinor: number;
    actualCostMinor: number;
    marginMinor: number;
  }>;
  activityBreakdown: ActivityAttributionRow[];
  monthlyCashflow: Array<{ key: string; month: string; revenueMinor: number; expensesMinor: number; netMinor: number }>;
  contractsSummary: { totalCount: number; activeCount: number; expiredCount: number; activeValueMinor: number };
  contracts: Array<{ reference: string; title: string; kind: string; status: string; startDate: string; endDate: string; valueMinor: number; partnerName: string | null }>;
  stockItems: Array<{ sku: string; name: string; category: string; unit: string; warehouse: string; availableQty: number; reservedQty: number; minQty: number; unitCostMinor: number; valuationMinor: number }>;
  fleetItems: Array<{ code: string; name: string; kind: string; registrationNumber: string; conditionState: string; usageHoursOrKm: number; usageUnit: string; nextMaintenanceDate: string; technicalInspectionDate: string | null; insuranceExpiry: string | null; totalCostMinor: number }>;
  employeesSummary: Array<{ department: string; count: number; avgAttendance: number }>;
}

type ReportTab = 'activities' | 'projects' | 'finance' | 'contracts' | 'stock' | 'fleet';

export function ReportsModule() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [tab, setTab] = useState<ReportTab>('activities');
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<AnalyticsData>('/api/reports/analytics')
      .then(setData)
      .finally(() => setLoading(false));
  }, []);

  if (loading || !data) return <LoadingRows count={5} />;

  const handleExcelExport = async () => {
    setExportingXlsx(true);
    try {
      await downloadAuthorizedFile('/api/reports/export/xlsx', `revetement-rapport-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } finally {
      setExportingXlsx(false);
    }
  };

  const handleCsvExport = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (tab === 'activities') {
      downloadCsv(
        `revetement_activites_${today}.csv`,
        ['Activité', 'Chantiers', 'CA attribué (DA)', 'Coût attribué (DA)', 'Marge (DA)', 'Marge %'],
        data.activityBreakdown.map((a) => [a.displayName, a.projectCount, (a.attributedRevenueMinor / 100).toFixed(2), (a.attributedCostMinor / 100).toFixed(2), (a.marginMinor / 100).toFixed(2), a.marginPercent])
      );
    } else if (tab === 'projects') {
      downloadCsv(
        `revetement_chantiers_${today}.csv`,
        ['Référence', 'Chantier', 'Statut', 'Surface m²', 'Budget (DA)', 'Coût réel (DA)', 'CA (DA)', 'Marge (DA)'],
        data.projects.map((p) => [p.reference, p.name, p.status, p.surfaceM2, (p.budgetMinor / 100).toFixed(2), (p.actualCostMinor / 100).toFixed(2), (p.revenueMinor / 100).toFixed(2), (p.marginMinor / 100).toFixed(2)])
      );
    } else if (tab === 'finance') {
      downloadCsv(
        `revetement_tresorerie_${today}.csv`,
        ['Mois', 'Revenus (DA)', 'Dépenses (DA)', 'Solde Net (DA)'],
        data.monthlyCashflow.map((m) => [m.month, (m.revenueMinor / 100).toFixed(2), (m.expensesMinor / 100).toFixed(2), (m.netMinor / 100).toFixed(2)])
      );
    } else if (tab === 'contracts') {
      downloadCsv(
        `revetement_contrats_${today}.csv`,
        ['Référence', 'Titre', 'Partenaire', 'Statut', 'Début', 'Fin', 'Valeur (DA)'],
        data.contracts.map((c) => [c.reference, c.title, c.partnerName || '—', c.status, c.startDate, c.endDate, (c.valueMinor / 100).toFixed(2)])
      );
    } else if (tab === 'stock') {
      downloadCsv(
        `revetement_stock_${today}.csv`,
        ['Code', 'Article', 'Entrepôt', 'Dispo', 'Réservé', 'Min', 'Valeur (DA)'],
        data.stockItems.map((s) => [s.sku, s.name, s.warehouse, s.availableQty, s.reservedQty, s.minQty, (s.valuationMinor / 100).toFixed(2)])
      );
    } else {
      downloadCsv(
        `revetement_parc_${today}.csv`,
        ['Code', 'Immat.', 'Désignation', 'État', 'Proch. maint.', 'Contrôle tech.', 'Assurance', 'Coût cumulé (DA)'],
        data.fleetItems.map((f) => [f.code, f.registrationNumber || '—', f.name, f.conditionState, f.nextMaintenanceDate, f.technicalInspectionDate || '—', f.insuranceExpiry || '—', (f.totalCostMinor / 100).toFixed(2)])
      );
    }
  };

  const chartData = data.activityBreakdown.map((a) => ({
    name: a.displayName,
    revenueDzd: Math.round(a.attributedRevenueMinor / 100),
    color: a.colorHex,
  }));

  const cashChart = data.monthlyCashflow.map((m) => ({
    month: m.month,
    Revenus: Math.round(m.revenueMinor / 100),
    Dépenses: Math.round(m.expensesMinor / 100),
  }));

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Rapports & Analyses"
        subtitle="Pilotage financier, rentabilité chantiers, contrats, stock et parc avec export Excel multi-onglets, CSV et PDF."
        action={
          <div className="flex flex-wrap items-center gap-2 no-print">
            <Button variant="primary" size="sm" onClick={() => void handleExcelExport()} disabled={exportingXlsx}>
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>{exportingXlsx ? 'Génération…' : 'Export Excel (.xlsx)'}</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={handleCsvExport}>
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" />
              <span>PDF / Imprimer</span>
            </Button>
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile label="Chiffre d’affaires HT" value={formatMoney(data.totals.totalRevenueMinor)} tone="accent" />
        <MetricTile label="Marge brute globale" value={formatMoney(data.totals.totalMarginMinor)} tone="success" />
        <MetricTile label="Valeur du stock" value={formatMoney(data.totals.stockValuationMinor)} meta={`${data.stockItems.length} référence(s)`} />
        <MetricTile label="Contrats actifs" value={formatMoney(data.contractsSummary.activeValueMinor)} meta={`${data.contractsSummary.activeCount} actif(s) · ${data.contractsSummary.expiredCount} expiré(s)`} />
      </div>

      <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-nav)] p-1 w-fit no-print">
        {(
          [
            ['activities', 'Activités'],
            ['projects', 'Chantiers'],
            ['finance', 'Trésorerie'],
            ['contracts', 'Contrats'],
            ['stock', 'Stock'],
            ['fleet', 'Parc & Maintenance'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              tab === k ? 'bg-[var(--bg-panel-elevated)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'activities' && (
        <div className="space-y-6">
          <Panel className="p-6 space-y-4">
            <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">Chiffre d’affaires HT alloué par activité</h3>
            {chartData.length === 0 || chartData.every((c) => c.revenueDzd === 0) ? (
              <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-input)]/40 text-xs text-[var(--text-secondary)]">
                Aucune donnée de chiffre d’affaires par activité sur la période.
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                    <XAxis dataKey="name" tick={{ fill: 'var(--chart-tick)', fontSize: 12 }} axisLine={{ stroke: 'var(--chart-grid)' }} tickLine={false} />
                    <YAxis tick={{ fill: 'var(--chart-tick)', fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                    <Tooltip
                      contentStyle={{ backgroundColor: 'var(--tooltip-bg)', border: '1px solid var(--tooltip-border)', borderRadius: 12, color: 'var(--tooltip-text)', fontSize: 12 }}
                      formatter={(v: unknown) => [`${Number(v).toLocaleString('fr-FR')} DA`, 'CA attribué']}
                    />
                    <Bar dataKey="revenueDzd" radius={[8, 8, 0, 0]} maxBarSize={56}>
                      {chartData.map((c) => <Cell key={c.name} fill={c.color || 'var(--accent)'} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Panel>

          <Panel className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                  <th className="px-5 py-3 font-medium">Activité</th>
                  <th className="px-4 py-3 font-medium text-right">Projets</th>
                  <th className="px-4 py-3 font-medium text-right">CA attribué</th>
                  <th className="px-4 py-3 font-medium text-right">Coût attribué</th>
                  <th className="px-4 py-3 font-medium text-right">Marge</th>
                  <th className="px-5 py-3 font-medium text-right">Taux marge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {data.activityBreakdown.map((a) => (
                  <tr key={a.activityKey}>
                    <td className="px-5 py-3 font-medium">{a.displayName}</td>
                    <td className="px-4 py-3 text-right font-mono-tabular text-xs">{a.projectCount}</td>
                    <td className="px-4 py-3 text-right text-xs"><CurrencyText minorUnits={a.attributedRevenueMinor} /></td>
                    <td className="px-4 py-3 text-right text-xs"><CurrencyText minorUnits={a.attributedCostMinor} /></td>
                    <td className="px-4 py-3 text-right text-xs text-[var(--success)] font-medium"><CurrencyText minorUnits={a.marginMinor} /></td>
                    <td className="px-5 py-3 text-right font-mono-tabular text-xs">{a.marginPercent.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>
      )}

      {tab === 'projects' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[680px]">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Chantier</th>
                <th className="px-4 py-3 font-medium">Statut</th>
                <th className="px-4 py-3 font-medium text-right">Surface</th>
                <th className="px-4 py-3 font-medium text-right">Budget</th>
                <th className="px-4 py-3 font-medium text-right">Coût réel</th>
                <th className="px-5 py-3 font-medium text-right">Marge</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.projects.map((p) => (
                <tr key={p.id}>
                  <td className="px-5 py-3">
                    <p className="font-medium text-[var(--text-primary)]">{p.name}</p>
                    <p className="text-xs font-mono-tabular text-[var(--text-muted)]">{p.reference}</p>
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{p.status}</td>
                  <td className="px-4 py-3 text-right font-mono-tabular text-xs">{p.surfaceM2} m²</td>
                  <td className="px-4 py-3 text-right text-xs"><CurrencyText minorUnits={p.budgetMinor} /></td>
                  <td className="px-4 py-3 text-right text-xs"><CurrencyText minorUnits={p.actualCostMinor} /></td>
                  <td className={`px-5 py-3 text-right text-xs font-medium ${p.marginMinor >= 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
                    <CurrencyText minorUnits={p.marginMinor} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      {tab === 'finance' && (
        <Panel className="p-6 space-y-4">
          <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">Flux mensuels TTC (6 derniers mois)</h3>
          {cashChart.length === 0 || cashChart.every((m) => m.Revenus === 0 && m.Dépenses === 0) ? (
            <EmptyState
              title="Aucun flux financier enregistré"
              description="Les revenus et dépenses apparaîtront automatiquement dès l’enregistrement des premières factures ou charges."
            />
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={cashChart} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                  <XAxis dataKey="month" tick={{ fill: 'var(--chart-tick)', fontSize: 12 }} axisLine={{ stroke: 'var(--chart-grid)' }} tickLine={false} />
                  <YAxis tickFormatter={(v) => `${Math.round(v / 1000)}k`} tick={{ fill: 'var(--chart-tick)', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ backgroundColor: 'var(--tooltip-bg)', border: '1px solid var(--tooltip-border)', borderRadius: 12, color: 'var(--tooltip-text)', fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="Revenus" fill="var(--accent)" radius={[6, 6, 0, 0]} maxBarSize={38} />
                  <Bar dataKey="Dépenses" fill="var(--chart-secondary)" radius={[6, 6, 0, 0]} maxBarSize={38} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>
      )}

      {tab === 'contracts' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[680px]">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Référence & Titre</th>
                <th className="px-4 py-3 font-medium">Partenaire</th>
                <th className="px-4 py-3 font-medium">Échéance</th>
                <th className="px-4 py-3 font-medium">Statut</th>
                <th className="px-5 py-3 font-medium text-right">Valeur</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.contracts.map((c) => (
                <tr key={c.reference}>
                  <td className="px-5 py-3">
                    <p className="font-medium text-[var(--text-primary)]">{c.title}</p>
                    <p className="text-xs font-mono-tabular text-[var(--text-muted)]">{c.reference}</p>
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{c.partnerName || '—'}</td>
                  <td className="px-4 py-3 text-xs font-mono-tabular">{c.endDate}</td>
                  <td className="px-4 py-3"><StatusText label={c.status} tone={c.status === 'ACTIVE' ? 'success' : c.status === 'EXPIRED' ? 'danger' : 'neutral'} /></td>
                  <td className="px-5 py-3 text-right text-xs"><CurrencyText minorUnits={c.valueMinor} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      {tab === 'stock' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[680px]">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Article</th>
                <th className="px-4 py-3 font-medium">Entrepôt</th>
                <th className="px-4 py-3 font-medium text-right">Dispo / Min</th>
                <th className="px-4 py-3 font-medium text-right">Coût unit.</th>
                <th className="px-5 py-3 font-medium text-right">Valorisation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.stockItems.map((s) => (
                <tr key={s.sku}>
                  <td className="px-5 py-3">
                    <p className="font-medium text-[var(--text-primary)]">{s.name}</p>
                    <p className="text-xs font-mono-tabular text-[var(--text-muted)]">{s.sku} · {s.category}</p>
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{s.warehouse}</td>
                  <td className={`px-4 py-3 text-right font-mono-tabular text-xs ${s.availableQty <= s.minQty ? 'text-[var(--danger)] font-semibold' : ''}`}>
                    {s.availableQty} / {s.minQty} {s.unit}
                  </td>
                  <td className="px-4 py-3 text-right text-xs"><CurrencyText minorUnits={s.unitCostMinor} /></td>
                  <td className="px-5 py-3 text-right text-xs font-medium"><CurrencyText minorUnits={s.valuationMinor} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      {tab === 'fleet' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[740px]">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Véhicule / Matériel</th>
                <th className="px-4 py-3 font-medium">Immat.</th>
                <th className="px-4 py-3 font-medium">Maintenance</th>
                <th className="px-4 py-3 font-medium">Contrôle tech.</th>
                <th className="px-4 py-3 font-medium">Assurance</th>
                <th className="px-5 py-3 font-medium text-right">Coût cumulé</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.fleetItems.map((f) => (
                <tr key={f.code}>
                  <td className="px-5 py-3">
                    <p className="font-medium text-[var(--text-primary)]">{f.name}</p>
                    <p className="text-xs font-mono-tabular text-[var(--text-muted)]">{f.code} · {f.conditionState}</p>
                  </td>
                  <td className="px-4 py-3 text-xs font-mono-tabular">{f.registrationNumber || '—'}</td>
                  <td className="px-4 py-3 text-xs font-mono-tabular">{f.nextMaintenanceDate}</td>
                  <td className="px-4 py-3 text-xs font-mono-tabular">{f.technicalInspectionDate || '—'}</td>
                  <td className="px-4 py-3 text-xs font-mono-tabular">{f.insuranceExpiry || '—'}</td>
                  <td className="px-5 py-3 text-right text-xs"><CurrencyText minorUnits={f.totalCostMinor} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
    </div>
  );
}
