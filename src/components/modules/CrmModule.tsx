import React, { useEffect, useState } from 'react';
import { Plus, Download, Search, Trash2, Pencil, Paperclip } from 'lucide-react';
import { apiRequest, downloadCsv } from '../../api/client';
import { hasPermission } from '../../domain/rbac';
import type { Partner, RoleKey } from '../../types/domain';
import { EntityDocumentsDrawer } from '../EntityDocumentsDrawer';
import {
  Button,
  ConfirmDeleteModal,
  CurrencyText,
  Field,
  LoadingRows,
  Modal,
  Panel,
  SectionHeader,
  inputCls,
} from '../ui/Primitives';

export function CrmModule({
  role,
  openCreateTrigger,
  onClearTrigger,
}: {
  role: RoleKey;
  openCreateTrigger?: boolean;
  onClearTrigger?: () => void;
}) {
  const [partners, setPartners] = useState<Partner[]>([]);
  const [kindFilter, setKindFilter] = useState<'ALL' | 'CUSTOMER' | 'SUPPLIER'>('ALL');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingPartner, setEditingPartner] = useState<Partner | null>(null);

  const [kind, setKind] = useState<'CUSTOMER' | 'SUPPLIER'>('CUSTOMER');
  const [name, setName] = useState('');
  const [sector, setSector] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [taxId, setTaxId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Partner | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [docsTarget, setDocsTarget] = useState<Partner | null>(null);

  function resetForm() {
    setKind('CUSTOMER');
    setName('');
    setSector('');
    setContactName('');
    setEmail('');
    setPhone('');
    setAddress('');
    setTaxId('');
    setEditingPartner(null);
  }

  function openEditModal(p: Partner) {
    setError(null);
    setEditingPartner(p);
    setKind(p.kind === 'SUPPLIER' ? 'SUPPLIER' : 'CUSTOMER');
    setName(p.name);
    setSector(p.sector || '');
    setContactName(p.contactName || '');
    setEmail(p.email || '');
    setPhone(p.phone || '');
    setAddress(p.address || '');
    setTaxId(p.taxId || '');
    setCreateOpen(true);
  }

  async function load() {
    setLoading(true);
    try {
      const data = await apiRequest<Partner[]>('/api/partners');
      setPartners(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement CRM.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (openCreateTrigger && hasPermission(role, 'crm', 'create')) {
      resetForm();
      setCreateOpen(true);
      onClearTrigger?.();
    }
  }, [openCreateTrigger]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (editingPartner) {
        await apiRequest(`/api/partners/${editingPartner.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name, sector, contactName, email, phone, address, taxId }),
        });
      } else {
        await apiRequest('/api/partners', {
          method: 'POST',
          body: JSON.stringify({ kind, name, sector, contactName, email, phone, address, taxId }),
        });
      }
      setCreateOpen(false);
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await apiRequest(`/api/partners/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Impossible de supprimer ce partenaire.');
    } finally {
      setDeleting(false);
    }
  }

  const filtered = partners.filter((p) => {
    if (kindFilter !== 'ALL' && p.kind !== kindFilter) return false;
    if (query.trim() && !`${p.name} ${p.code} ${p.contactName} ${p.sector}`.toLowerCase().includes(query.toLowerCase())) {
      return false;
    }
    return true;
  });

  if (loading) return <LoadingRows count={5} />;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Clients & Fournisseurs"
        subtitle="Répertoire commercial, coordonnées, NIF et volumes traités."
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                downloadCsv(
                  'revetement_partenaires.csv',
                  ['Code', 'Type', 'Raison sociale', 'Contact', 'Téléphone', 'E-mail', 'NIF'],
                  filtered.map((p) => [p.code, p.kind === 'CUSTOMER' ? 'Client' : 'Fournisseur', p.name, p.contactName, p.phone, p.email, p.taxId])
                )
              }
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
            {hasPermission(role, 'crm', 'create') && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  resetForm();
                  setError(null);
                  setCreateOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Ajouter</span>
              </Button>
            )}
          </div>
        }
      />

      {error && (
        <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger)]">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-nav)] p-1">
          {[
            { k: 'ALL', l: 'Tous' },
            { k: 'CUSTOMER', l: 'Clients' },
            { k: 'SUPPLIER', l: 'Fournisseurs' },
          ].map((f) => (
            <button
              key={f.k}
              type="button"
              onClick={() => setKindFilter(f.k as 'ALL' | 'CUSTOMER' | 'SUPPLIER')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                kindFilter === f.k
                  ? 'bg-[var(--bg-panel-elevated)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {f.l}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrer par nom, code, secteur…"
            className={`${inputCls} pl-9 py-2`}
          />
        </div>
      </div>

      <Panel className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
              <th className="px-5 py-3 font-medium">Partenaire</th>
              <th className="px-4 py-3 font-medium">Type</th>
              <th className="px-4 py-3 font-medium">Contact</th>
              <th className="px-4 py-3 font-medium text-right">Volume TTC</th>
              <th className="px-5 py-3 font-medium text-right">Solde dû</th>
              {(hasPermission(role, 'crm', 'edit') || hasPermission(role, 'crm', 'delete') || hasPermission(role, 'documents', 'view')) && (
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {filtered.map((p) => (
              <tr key={p.id} className="hover:bg-[var(--bg-panel-elevated)]/40 transition-colors">
                <td className="px-5 py-3.5">
                  <p className="font-medium text-[var(--text-primary)]">{p.name}</p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    <span className="font-mono-tabular">{p.code}</span> · {p.sector || p.address}
                    {p.taxId ? ` · NIF ${p.taxId}` : ''}
                  </p>
                </td>
                <td className="px-4 py-3.5 text-xs text-[var(--text-secondary)]">
                  {p.kind === 'CUSTOMER' ? 'Client' : 'Fournisseur'}
                </td>
                <td className="px-4 py-3.5 text-xs text-[var(--text-secondary)]">
                  <p className="text-[var(--text-primary)]">{p.contactName || '—'}</p>
                  <p>{p.phone || p.email}</p>
                </td>
                <td className="px-4 py-3.5 text-right text-xs">
                  {p.totalVolumeMinor > 0 ? <CurrencyText minorUnits={p.totalVolumeMinor} /> : '—'}
                </td>
                <td className="px-5 py-3.5 text-right text-xs">
                  {p.balanceMinor > 0 ? (
                    <CurrencyText minorUnits={p.balanceMinor} className="text-[var(--warning)] font-semibold" />
                  ) : (
                    '0,00 DA'
                  )}
                </td>
                {(hasPermission(role, 'crm', 'edit') || hasPermission(role, 'crm', 'delete') || hasPermission(role, 'documents', 'view')) && (
                  <td className="px-4 py-3.5 text-right">
                    <div className="inline-flex items-center gap-1">
                      {hasPermission(role, 'documents', 'view') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Documents ${p.name}`}
                          onClick={() => setDocsTarget(p)}
                        >
                          <Paperclip className="h-3.5 w-3.5" />
                          <span className="hidden xl:inline">Docs</span>
                        </Button>
                      )}
                      {hasPermission(role, 'crm', 'edit') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Modifier ${p.name}`}
                          onClick={() => openEditModal(p)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Modifier</span>
                        </Button>
                      )}
                      {hasPermission(role, 'crm', 'delete') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                          aria-label={`Supprimer ${p.name}`}
                          onClick={() => {
                            setDeleteError('');
                            setDeleteTarget(p);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Supprimer</span>
                        </Button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Modal
        open={createOpen}
        title={editingPartner ? `Modifier : ${editingPartner.code}` : 'Nouveau partenaire'}
        onClose={() => {
          setCreateOpen(false);
          resetForm();
        }}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {!editingPartner && (
              <Field label="Catégorie">
                <select value={kind} onChange={(e) => setKind(e.target.value as 'CUSTOMER' | 'SUPPLIER')} className={inputCls}>
                  <option value="CUSTOMER">Client</option>
                  <option value="SUPPLIER">Fournisseur</option>
                </select>
              </Field>
            )}
            <Field label="Raison sociale">
              <input required value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Secteur d’activité">
              <input value={sector} onChange={(e) => setSector(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Interlocuteur">
              <input value={contactName} onChange={(e) => setContactName(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Téléphone">
              <input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} />
            </Field>
            <Field label="E-mail">
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <Field label="Adresse">
            <input value={address} onChange={(e) => setAddress(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Identifiant fiscal (NIF)">
            <input value={taxId} onChange={(e) => setTaxId(e.target.value)} className={inputCls} />
          </Field>
          <div className="flex justify-end gap-3 pt-2">
            <Button
              variant="ghost"
              onClick={() => {
                setCreateOpen(false);
                resetForm();
              }}
            >
              Annuler
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Enregistrement…' : editingPartner ? 'Mettre à jour' : 'Enregistrer'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title={`Supprimer : ${deleteTarget?.code || ''}`}
        itemLabel={deleteTarget ? `${deleteTarget.name} (${deleteTarget.code})` : ''}
        warning="Les partenaires liés à des chantiers, factures ou bons de commande existants sont protégés contre la suppression."
        error={deleteError}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />

      <EntityDocumentsDrawer
        open={Boolean(docsTarget)}
        onClose={() => setDocsTarget(null)}
        linkedType="CUSTOMER"
        linkedId={docsTarget?.id || ''}
        linkedLabel={docsTarget ? `${docsTarget.code} — ${docsTarget.name}` : ''}
        canEdit={hasPermission(role, 'documents', 'create')}
        defaultCategory="CONTRACT"
      />
    </div>
  );
}
