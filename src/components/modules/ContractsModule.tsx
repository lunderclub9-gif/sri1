import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileSignature,
  Plus,
  Search,
  RefreshCw,
  Pencil,
  Trash2,
  Paperclip,
  Download,
  AlertTriangle,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { apiRequest, downloadCsv } from '../../api/client';
import { formatMoney } from '../../domain/finance';
import { hasPermission } from '../../domain/rbac';
import type { Contract, ContractKind, ContractStatus, Partner, Project, RoleKey } from '../../types/domain';
import {
  Button,
  ConfirmDeleteModal,
  CurrencyText,
  EmptyState,
  Field,
  LoadingRows,
  MetricTile,
  Modal,
  Panel,
  SectionHeader,
  StatusText,
  inputCls,
} from '../ui/Primitives';
import { EntityDocumentsDrawer } from '../EntityDocumentsDrawer';

const KIND_LABELS: Record<ContractKind, string> = {
  CLIENT_CONTRACT: 'Contrat client',
  SUPPLIER_CONTRACT: 'Contrat fournisseur',
  INSURANCE: 'Assurance',
  MAINTENANCE_AGREEMENT: 'Maintenance',
  LEASE: 'Bail / Location',
  SUBCONTRACT: 'Sous-traitance',
  OTHER: 'Autre accord',
};

const STATUS_LABELS: Record<ContractStatus, { label: string; tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }> = {
  DRAFT: { label: 'Brouillon', tone: 'neutral' },
  ACTIVE: { label: 'Actif', tone: 'success' },
  RENEWED: { label: 'Renouvelé', tone: 'accent' },
  EXPIRED: { label: 'Expiré', tone: 'danger' },
  TERMINATED: { label: 'Résilié', tone: 'warning' },
};

function daysUntilDate(iso: string): number {
  const today = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const target = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Math.round((target - today) / 86_400_000);
}

export function ContractsModule({ role }: { role: RoleKey }) {
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ContractStatus>('ALL');
  const [kindFilter, setKindFilter] = useState<'ALL' | ContractKind>('ALL');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Contract | null>(null);
  const [saving, setSaving] = useState(false);
  const [renewTarget, setRenewTarget] = useState<Contract | null>(null);
  const [renewDate, setRenewDate] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Contract | null>(null);
  const [docsTarget, setDocsTarget] = useState<Contract | null>(null);

  const [form, setForm] = useState({
    title: '',
    kind: 'CLIENT_CONTRACT' as ContractKind,
    partnerId: '',
    projectId: '',
    status: 'ACTIVE' as ContractStatus,
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
    renewalNoticeDays: '30',
    autoRenew: false,
    valueDzd: '0',
    notes: '',
  });

  const canCreate = hasPermission(role, 'contracts', 'create');
  const canEdit = hasPermission(role, 'contracts', 'edit');
  const canDelete = hasPermission(role, 'contracts', 'delete');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ctrs, prt, prj] = await Promise.all([
        apiRequest<Contract[]>('/api/contracts'),
        apiRequest<Partner[]>('/api/partners').catch(() => [] as Partner[]),
        apiRequest<Project[]>('/api/projects').catch(() => [] as Project[]),
      ]);
      setContracts(ctrs);
      setPartners(prt);
      setProjects(prj);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement contrats.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contracts.filter((c) => {
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      if (kindFilter !== 'ALL' && c.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        c.reference.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        (c.partnerName || '').toLowerCase().includes(q)
      );
    });
  }, [contracts, search, statusFilter, kindFilter]);

  const kpis = useMemo(() => {
    const active = contracts.filter((c) => c.status === 'ACTIVE');
    const expiringSoon = active.filter((c) => {
      const d = daysUntilDate(c.endDate);
      return d >= 0 && d <= Math.max(30, c.renewalNoticeDays);
    });
    const expired = contracts.filter((c) => c.status === 'EXPIRED' || (c.status === 'ACTIVE' && daysUntilDate(c.endDate) < 0));
    const autoRenewCount = active.filter((c) => c.autoRenew).length;
    const activeValueMinor = active.reduce((s, c) => s + c.valueMinor, 0);
    return { activeCount: active.length, activeValueMinor, expiringSoon: expiringSoon.length, expired: expired.length, autoRenewCount };
  }, [contracts]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      title: '',
      kind: 'CLIENT_CONTRACT',
      partnerId: '',
      projectId: '',
      status: 'ACTIVE',
      startDate: new Date().toISOString().slice(0, 10),
      endDate: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
      renewalNoticeDays: '30',
      autoRenew: false,
      valueDzd: '0',
      notes: '',
    });
    setFormOpen(true);
  };

  const openEdit = (c: Contract) => {
    setEditing(c);
    setForm({
      title: c.title,
      kind: c.kind,
      partnerId: c.partnerId || '',
      projectId: c.projectId || '',
      status: c.status,
      startDate: c.startDate,
      endDate: c.endDate,
      renewalNoticeDays: String(c.renewalNoticeDays),
      autoRenew: c.autoRenew,
      valueDzd: String(Math.round(c.valueMinor) / 100),
      notes: c.notes,
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        title: form.title.trim(),
        kind: form.kind,
        partnerId: form.partnerId || null,
        projectId: form.projectId || null,
        status: form.status,
        startDate: form.startDate,
        endDate: form.endDate,
        renewalNoticeDays: Math.max(0, Number(form.renewalNoticeDays) || 30),
        autoRenew: form.autoRenew,
        valueMinor: Math.round((Number(form.valueDzd) || 0) * 100),
        notes: form.notes.trim(),
      };
      if (editing) {
        await apiRequest(`/api/contracts/${editing.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      } else {
        await apiRequest('/api/contracts', { method: 'POST', body: JSON.stringify(payload) });
      }
      setFormOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur enregistrement contrat.');
    } finally {
      setSaving(false);
    }
  };

  const handleRenew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewTarget || !renewDate) return;
    setSaving(true);
    try {
      await apiRequest(`/api/contracts/${renewTarget.id}/renew`, {
        method: 'POST',
        body: JSON.stringify({ newEndDate: renewDate }),
      });
      setRenewTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur renouvellement.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/contracts/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur suppression contrat.');
    } finally {
      setSaving(false);
    }
  };

  const exportCsv = () => {
    downloadCsv(
      `contrats-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Référence', 'Titre', 'Type', 'Partenaire', 'Statut', 'Début', 'Fin', 'Valeur (DA)', 'Renouvellement auto'],
      filtered.map((c) => [
        c.reference,
        c.title,
        KIND_LABELS[c.kind],
        c.partnerName || '—',
        STATUS_LABELS[c.status].label,
        c.startDate,
        c.endDate,
        (c.valueMinor / 100).toFixed(2),
        c.autoRenew ? 'Oui' : 'Non',
      ])
    );
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Contrats & Accords"
        subtitle="Suivi centralisé des contrats clients, fournisseurs, assurances, baux et renouvellements avec alertes automatiques."
        action={
          <>
            <Button variant="secondary" size="sm" onClick={exportCsv}>
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
            {canCreate && (
              <Button variant="primary" size="sm" onClick={openCreate}>
                <Plus className="h-4 w-4" />
                <span>Nouveau contrat</span>
              </Button>
            )}
          </>
        }
      />

      {error && (
        <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Valeur des contrats actifs"
          value={formatMoney(kpis.activeValueMinor)}
          meta={`${kpis.activeCount} contrat(s) en vigueur`}
          tone="accent"
          Icon={FileSignature}
        />
        <MetricTile
          label="Échéance proche (≤ 30 j)"
          value={kpis.expiringSoon}
          meta="Préavis de renouvellement actif"
          tone={kpis.expiringSoon > 0 ? 'warning' : 'success'}
          Icon={Clock}
        />
        <MetricTile
          label="Contrats expirés"
          value={kpis.expired}
          meta="À renouveler ou clôturer"
          tone={kpis.expired > 0 ? 'danger' : 'success'}
          Icon={AlertTriangle}
        />
        <MetricTile
          label="Renouvellement auto"
          value={kpis.autoRenewCount}
          meta="Contrats sous reconduction tacite"
          tone="default"
          Icon={CheckCircle2}
        />
      </div>

      <Panel className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher par référence, titre ou partenaire…"
              className={`${inputCls} pl-9`}
            />
          </div>
          <select
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as 'ALL' | ContractKind)}
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2.5 text-sm text-[var(--text-primary)]"
          >
            <option value="ALL">Tous types</option>
            {Object.entries(KIND_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ContractStatus)}
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2.5 text-sm text-[var(--text-primary)]"
          >
            <option value="ALL">Tous statuts</option>
            {Object.entries(STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <LoadingRows count={5} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="Aucun contrat trouvé"
            description="Ajoutez vos contrats clients, fournisseurs, baux ou polices d’assurance pour activer les alertes de renouvellement."
            action={canCreate ? <Button variant="primary" onClick={openCreate}>Créer un contrat</Button> : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)]">
                  <th className="py-3 pr-4">Référence & Titre</th>
                  <th className="py-3 pr-4">Type & Partenaire</th>
                  <th className="py-3 pr-4">Validité</th>
                  <th className="py-3 pr-4 text-right">Montant</th>
                  <th className="py-3 pr-4">Statut</th>
                  <th className="py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filtered.map((c) => {
                  const days = daysUntilDate(c.endDate);
                  const st = STATUS_LABELS[c.status];
                  return (
                    <tr key={c.id} className="hover:bg-[var(--bg-panel-elevated)]/50 transition-colors">
                      <td className="py-3.5 pr-4">
                        <p className="font-medium text-[var(--text-primary)]">{c.title}</p>
                        <p className="text-xs text-[var(--text-muted)] font-mono-tabular">
                          {c.reference}
                          {c.autoRenew ? ' · Reconduction tacite' : ''}
                          {c.projectName ? ` · ${c.projectName}` : ''}
                        </p>
                      </td>
                      <td className="py-3.5 pr-4">
                        <p className="text-[var(--text-primary)]">{KIND_LABELS[c.kind]}</p>
                        <p className="text-xs text-[var(--text-secondary)]">{c.partnerName || 'Interne / non lié'}</p>
                      </td>
                      <td className="py-3.5 pr-4 font-mono-tabular">
                        <p className="text-xs text-[var(--text-primary)]">
                          {c.startDate} → {c.endDate}
                        </p>
                        {c.status === 'ACTIVE' && (
                          <p
                            className={`text-xs ${
                              days < 0
                                ? 'text-[var(--danger)]'
                                : days <= c.renewalNoticeDays
                                ? 'text-[var(--warning)]'
                                : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {days < 0 ? `Expiré depuis ${Math.abs(days)} j` : `Reste ${days} j (préavis ${c.renewalNoticeDays} j)`}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 pr-4 text-right text-[var(--text-primary)]">
                        <CurrencyText minorUnits={c.valueMinor} />
                      </td>
                      <td className="py-3.5 pr-4">
                        <StatusText label={st.label} tone={st.tone} />
                      </td>
                      <td className="py-3.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            title="Documents liés"
                            onClick={() => setDocsTarget(c)}
                          >
                            <Paperclip className="h-3.5 w-3.5" />
                            {Boolean(c.documentCount) && <span className="text-xs">{c.documentCount}</span>}
                          </Button>
                          {canEdit && (
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Renouveler"
                              onClick={() => {
                                setRenewTarget(c);
                                const d = new Date(`${c.endDate}T00:00:00Z`);
                                d.setUTCFullYear(d.getUTCFullYear() + 1);
                                setRenewDate(d.toISOString().slice(0, 10));
                              }}
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canEdit && (
                            <Button size="sm" variant="ghost" title="Modifier" onClick={() => openEdit(c)}>
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canDelete && (
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Supprimer"
                              onClick={() => setDeleteTarget(c)}
                              className="text-[var(--danger)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Create / Edit Modal */}
      <Modal
        open={formOpen}
        title={editing ? `Modifier ${editing.reference}` : 'Nouveau contrat ou accord'}
        onClose={() => setFormOpen(false)}
        wide
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Intitulé du contrat">
              <input
                className={inputCls}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Ex: Contrat maintenance flotte 2026"
                required
              />
            </Field>
            <Field label="Type d’accord">
              <select
                className={inputCls}
                value={form.kind}
                onChange={(e) => setForm({ ...form, kind: e.target.value as ContractKind })}
              >
                {Object.entries(KIND_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Partenaire (Client / Fournisseur)">
              <select
                className={inputCls}
                value={form.partnerId}
                onChange={(e) => setForm({ ...form, partnerId: e.target.value })}
              >
                <option value="">Aucun partenaire lié</option>
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.kind === 'CUSTOMER' ? 'Client' : 'Fournisseur'})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Chantier associé (optionnel)">
              <select
                className={inputCls}
                value={form.projectId}
                onChange={(e) => setForm({ ...form, projectId: e.target.value })}
              >
                <option value="">Aucun chantier</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.reference} — {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Date de début">
              <input
                type="date"
                className={inputCls}
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                required
              />
            </Field>
            <Field label="Date d’échéance">
              <input
                type="date"
                className={inputCls}
                value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                required
              />
            </Field>
            <Field label="Valeur estimée (DZD)">
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputCls}
                value={form.valueDzd}
                onChange={(e) => setForm({ ...form, valueDzd: e.target.value })}
              />
            </Field>
            <Field label="Préavis de renouvellement (jours)">
              <input
                type="number"
                min="0"
                max="365"
                className={inputCls}
                value={form.renewalNoticeDays}
                onChange={(e) => setForm({ ...form, renewalNoticeDays: e.target.value })}
              />
            </Field>
            <Field label="Statut">
              <select
                className={inputCls}
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as ContractStatus })}
              >
                {Object.entries(STATUS_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </Field>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2.5 text-sm text-[var(--text-primary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.autoRenew}
                  onChange={(e) => setForm({ ...form, autoRenew: e.target.checked })}
                  className="h-4 w-4 rounded accent-[var(--accent)]"
                />
                <span>Reconduction tacite (renouvellement auto)</span>
              </label>
            </div>
          </div>
          <Field label="Clauses & notes internes">
            <textarea
              rows={3}
              className={inputCls}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Conditions particulières, contacts juridiques, pénalités..."
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setFormOpen(false)}>
              Annuler
            </Button>
            <Button variant="primary" type="submit" disabled={saving}>
              {saving ? 'Enregistrement…' : editing ? 'Mettre à jour' : 'Créer le contrat'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Renew Modal */}
      <Modal open={Boolean(renewTarget)} title={`Renouveler ${renewTarget?.reference || ''}`} onClose={() => setRenewTarget(null)}>
        <form onSubmit={handleRenew} className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            Prolongez l’échéance de <span className="font-medium text-[var(--text-primary)]">{renewTarget?.title}</span>. Le statut repassera automatiquement à « Actif ».
          </p>
          <Field label="Nouvelle date de fin">
            <input
              type="date"
              className={inputCls}
              value={renewDate}
              onChange={(e) => setRenewDate(e.target.value)}
              required
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRenewTarget(null)}>
              Annuler
            </Button>
            <Button variant="primary" type="submit" disabled={saving}>
              {saving ? 'Renouvellement…' : 'Confirmer le renouvellement'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Supprimer le contrat"
        itemLabel={`${deleteTarget?.reference} — ${deleteTarget?.title}`}
        loading={saving}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
      />

      {docsTarget && (
        <EntityDocumentsDrawer
          open={Boolean(docsTarget)}
          onClose={() => {
            setDocsTarget(null);
            void load();
          }}
          linkedType="CONTRACT"
          linkedId={docsTarget.id}
          linkedLabel={`${docsTarget.reference} · ${docsTarget.title}`}
          canEdit={canEdit}
          defaultCategory="CONTRACT"
        />
      )}
    </div>
  );
}
