import React, { useEffect, useMemo, useState } from 'react';
import { Paperclip, Pencil, Plus, Search, Trash2, Wrench } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { matchesSearch, sortItems } from '../../domain/collectionTools';
import { hasPermission } from '../../domain/rbac';
import type { Asset, MaintenanceRecord, RoleKey } from '../../types/domain';
import { Button, ConfirmDeleteModal, CurrencyText, EmptyState, Field, LoadingRows, Modal, Panel, SectionHeader, StatusText, inputCls } from '../ui/Primitives';
import { EntityDocumentsDrawer } from '../EntityDocumentsDrawer';

const CONDITION_META: Record<Asset['conditionState'], { label: string; tone: 'success' | 'warning' | 'danger' }> = {
  EXCELLENT: { label: 'Excellent', tone: 'success' },
  GOOD: { label: 'Opérationnel', tone: 'success' },
  MAINTENANCE: { label: 'En maintenance', tone: 'warning' },
  OUT_OF_SERVICE: { label: 'Hors service', tone: 'danger' },
};

const MAINTENANCE_KIND_LABELS: Record<MaintenanceRecord['kind'], string> = {
  PREVENTIVE: 'Préventive',
  REPAIR: 'Réparation',
  INSPECTION: 'Inspection',
};

function defaultNextMaintenanceDate(): string {
  const d = new Date();
  d.setMonth(d.getMonth() + 3);
  return d.toISOString().slice(0, 10);
}

export function AssetsModule({
  role,
  openCreateTrigger = false,
  onClearTrigger,
}: {
  role: RoleKey;
  openCreateTrigger?: boolean;
  onClearTrigger?: () => void;
}) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'ALL' | Asset['kind']>('ALL');
  const [conditionFilter, setConditionFilter] = useState<'ALL' | Asset['conditionState']>('ALL');
  const [sortBy, setSortBy] = useState<'name' | 'maintenance' | 'cost' | 'usage'>('name');

  // Create / edit asset modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
  const [assetKind, setAssetKind] = useState<Asset['kind']>('VEHICLE');
  const [assetCode, setAssetCode] = useState('');
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [conditionState, setConditionState] = useState<Asset['conditionState']>('GOOD');
  const [assignedTo, setAssignedTo] = useState('');
  const [usageValue, setUsageValue] = useState('0');
  const [nextMaintenanceDate, setNextMaintenanceDate] = useState(defaultNextMaintenanceDate);
  const [technicalInspectionDate, setTechnicalInspectionDate] = useState('');
  const [insuranceExpiry, setInsuranceExpiry] = useState('');
  const [initialCostDzd, setInitialCostDzd] = useState('0');
  const [assetNotes, setAssetNotes] = useState('');
  const [assetError, setAssetError] = useState('');
  const [savingAsset, setSavingAsset] = useState(false);

  // Maintenance modal state
  const [targetAsset, setTargetAsset] = useState<Asset | null>(null);
  const [desc, setDesc] = useState('');
  const [provider, setProvider] = useState('');
  const [costDzd, setCostDzd] = useState('');
  const [maintNextDate, setMaintNextDate] = useState('');
  const [kind, setKind] = useState<'PREVENTIVE' | 'REPAIR' | 'INSPECTION'>('PREVENTIVE');
  const [maintError, setMaintError] = useState('');
  const [savingMaint, setSavingMaint] = useState(false);

  // Documents drawer state
  const [docsTarget, setDocsTarget] = useState<Asset | null>(null);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<Asset | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deletingAsset, setDeletingAsset] = useState(false);

  const [deleteMaintTarget, setDeleteMaintTarget] = useState<MaintenanceRecord | null>(null);
  const [deleteMaintError, setDeleteMaintError] = useState('');
  const [deletingMaint, setDeletingMaint] = useState(false);

  async function load() {
    setLoading(true);
    setLoadError('');
    try {
      const res = await apiRequest<{ assets: Asset[]; maintenance: MaintenanceRecord[] }>('/api/assets');
      setAssets(res.assets);
      setMaintenance(res.maintenance);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Impossible de charger les véhicules et équipements.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (openCreateTrigger && hasPermission(role, 'assets', 'create')) {
      openCreateModal();
      onClearTrigger?.();
    }
  }, [openCreateTrigger, role, onClearTrigger]);

  function openCreateModal() {
    setEditingAsset(null);
    setAssetKind('VEHICLE');
    setAssetCode('');
    setAssetName('');
    setAssetCategory('');
    setRegistrationNumber('');
    setConditionState('GOOD');
    setAssignedTo('');
    setUsageValue('0');
    setNextMaintenanceDate(defaultNextMaintenanceDate());
    setTechnicalInspectionDate('');
    setInsuranceExpiry('');
    setInitialCostDzd('0');
    setAssetNotes('');
    setAssetError('');
    setCreateOpen(true);
  }

  function openEditModal(asset: Asset) {
    setEditingAsset(asset);
    setAssetKind(asset.kind);
    setAssetCode(asset.code);
    setAssetName(asset.name);
    setAssetCategory(asset.category);
    setRegistrationNumber(asset.registrationNumber || '');
    setConditionState(asset.conditionState);
    setAssignedTo(asset.assignedTo);
    setUsageValue(String(asset.usageHoursOrKm));
    setNextMaintenanceDate(asset.nextMaintenanceDate);
    setTechnicalInspectionDate(asset.technicalInspectionDate || '');
    setInsuranceExpiry(asset.insuranceExpiry || '');
    setInitialCostDzd(String((asset.totalCostMinor / 100).toFixed(2)));
    setAssetNotes(asset.notes);
    setAssetError('');
    setCreateOpen(true);
  }

  async function handleSaveAsset(e: React.FormEvent) {
    e.preventDefault();
    setAssetError('');
    setSavingAsset(true);
    try {
      const usageNum = Number(usageValue || 0);
      if (Number.isNaN(usageNum) || usageNum < 0) {
        setAssetError('Le compteur doit être un nombre positif.');
        return;
      }

      if (editingAsset) {
        await apiRequest(`/api/assets/${editingAsset.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: assetName.trim(),
            category: assetCategory.trim(),
            registrationNumber: registrationNumber.trim(),
            conditionState,
            assignedTo: assignedTo.trim(),
            usageHoursOrKm: usageNum,
            nextMaintenanceDate,
            technicalInspectionDate: technicalInspectionDate ? technicalInspectionDate : null,
            insuranceExpiry: insuranceExpiry ? insuranceExpiry : null,
            notes: assetNotes.trim(),
          }),
        });
      } else {
        const costNum = Number(initialCostDzd || 0);
        if (Number.isNaN(costNum) || costNum < 0) {
          setAssetError('Le coût cumulé doit être un nombre positif.');
          return;
        }
        await apiRequest('/api/assets', {
          method: 'POST',
          body: JSON.stringify({
            code: assetCode.trim() || undefined,
            name: assetName.trim(),
            kind: assetKind,
            category: assetCategory.trim(),
            registrationNumber: registrationNumber.trim(),
            conditionState,
            assignedTo: assignedTo.trim(),
            usageHoursOrKm: usageNum,
            usageUnit: assetKind === 'VEHICLE' ? 'km' : 'h',
            nextMaintenanceDate,
            technicalInspectionDate: technicalInspectionDate ? technicalInspectionDate : null,
            insuranceExpiry: insuranceExpiry ? insuranceExpiry : null,
            totalCostMinor: Math.round(costNum * 100),
            notes: assetNotes.trim(),
          }),
        });
      }

      setCreateOpen(false);
      await load();
    } catch (err) {
      setAssetError(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement.');
    } finally {
      setSavingAsset(false);
    }
  }

  async function handleLogMaintenance(e: React.FormEvent) {
    e.preventDefault();
    if (!targetAsset) return;
    setMaintError('');
    setSavingMaint(true);
    try {
      await apiRequest(`/api/assets/${targetAsset.id}/maintenance`, {
        method: 'POST',
        body: JSON.stringify({
          serviceDate: new Date().toISOString().slice(0, 10),
          kind,
          description: desc.trim(),
          provider: provider.trim() || 'Atelier interne',
          costMinor: Math.round(Number(costDzd || 0) * 100),
          nextMaintenanceDate: maintNextDate || null,
        }),
      });
      setTargetAsset(null);
      setDesc('');
      setProvider('');
      setCostDzd('');
      setMaintNextDate('');
      await load();
    } catch (err) {
      setMaintError(err instanceof Error ? err.message : 'Impossible d’enregistrer l’intervention.');
    } finally {
      setSavingMaint(false);
    }
  }

  async function handleDeleteAsset() {
    if (!deleteTarget) return;
    setDeleteError('');
    setDeletingAsset(true);
    try {
      await apiRequest(`/api/assets/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Impossible de supprimer cet élément.');
    } finally {
      setDeletingAsset(false);
    }
  }

  async function handleDeleteMaintenance() {
    if (!deleteMaintTarget) return;
    setDeletingMaint(true);
    setDeleteMaintError('');
    try {
      await apiRequest(`/api/assets/${deleteMaintTarget.assetId}/maintenance/${deleteMaintTarget.id}`, {
        method: 'DELETE',
      });
      setDeleteMaintTarget(null);
      await load();
    } catch (err) {
      setDeleteMaintError(err instanceof Error ? err.message : 'Impossible de supprimer cette intervention.');
    } finally {
      setDeletingMaint(false);
    }
  }

  const visibleAssets = useMemo(() => {
    const filtered = assets.filter((a) => {
      if (kindFilter !== 'ALL' && a.kind !== kindFilter) return false;
      if (conditionFilter !== 'ALL' && a.conditionState !== conditionFilter) return false;
      return matchesSearch(
        [a.code, a.name, a.category, a.registrationNumber, a.assignedTo, a.notes],
        searchQuery
      );
    });
    switch (sortBy) {
      case 'maintenance':
        return sortItems(filtered, (a) => a.nextMaintenanceDate || '9999-12-31', 'asc');
      case 'cost':
        return sortItems(filtered, (a) => a.totalCostMinor, 'desc');
      case 'usage':
        return sortItems(filtered, (a) => a.usageHoursOrKm, 'desc');
      default:
        return sortItems(filtered, (a) => a.name, 'asc');
    }
  }, [assets, searchQuery, kindFilter, conditionFilter, sortBy]);

  if (loading) return <LoadingRows count={4} />;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Véhicules & Équipements"
        subtitle="Parc véhicules, ponceuses, compresseurs, assurances et suivi des maintenances."
        action={
          hasPermission(role, 'assets', 'create') && (
            <Button variant="primary" size="sm" onClick={openCreateModal}>
              <Plus className="h-3.5 w-3.5" />
              <span>Ajouter un véhicule / équipement</span>
            </Button>
          )
        }
      />

      {loadError && (
        <Panel className="border border-[var(--danger)]/40 bg-[var(--danger-soft)] p-4 text-sm text-[var(--danger)]">
          {loadError}
        </Panel>
      )}

      <Panel className="p-3.5 grid gap-3 md:grid-cols-12 items-center">
        <label className="relative block md:col-span-5">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            aria-label="Rechercher un véhicule ou équipement"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Code, nom, immatriculation, affectation…"
            className={`pl-9 ${inputCls}`}
          />
        </label>
        <div className="md:col-span-2">
          <select
            aria-label="Filtrer par type"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as 'ALL' | Asset['kind'])}
            className={inputCls}
          >
            <option value="ALL">Tous types</option>
            <option value="VEHICLE">Véhicules</option>
            <option value="EQUIPMENT">Équipements</option>
          </select>
        </div>
        <div className="md:col-span-3">
          <select
            aria-label="Filtrer par état"
            value={conditionFilter}
            onChange={(e) => setConditionFilter(e.target.value as 'ALL' | Asset['conditionState'])}
            className={inputCls}
          >
            <option value="ALL">Tous états</option>
            <option value="EXCELLENT">Excellent</option>
            <option value="GOOD">Opérationnel</option>
            <option value="MAINTENANCE">En maintenance</option>
            <option value="OUT_OF_SERVICE">Hors service</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <select
            aria-label="Trier le parc"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'name' | 'maintenance' | 'cost' | 'usage')}
            className={inputCls}
          >
            <option value="name">Nom (A–Z)</option>
            <option value="maintenance">Maintenance proche</option>
            <option value="cost">Coût décroissant</option>
            <option value="usage">Compteur élevé</option>
          </select>
        </div>
      </Panel>

      {visibleAssets.length === 0 ? (
        <EmptyState
          title="Aucun véhicule ou équipement trouvé"
          description={assets.length === 0 ? 'Ajoutez votre premier véhicule ou équipement pour suivre sa maintenance.' : 'Ajustez votre recherche ou vos filtres pour afficher des éléments.'}
        />
      ) : (
      <div className="grid gap-4 md:grid-cols-2">
        {visibleAssets.map((a) => {
          const meta = CONDITION_META[a.conditionState] || { label: a.conditionState, tone: 'warning' as const };
          return (
            <Panel key={a.id} className="p-5 space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-mono-tabular text-xs text-[var(--text-secondary)]">
                    {a.code}{a.registrationNumber ? ` · ${a.registrationNumber}` : ''} · {a.kind === 'VEHICLE' ? 'Véhicule' : 'Équipement'} · {a.category}
                  </p>
                  <h3 className="mt-0.5 font-display text-base font-semibold text-[var(--text-primary)]">{a.name}</h3>
                </div>
                <StatusText label={meta.label} tone={meta.tone} />
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs pt-1 border-t border-[var(--border-subtle)]">
                <div>
                  <p className="text-[var(--text-secondary)]">Affecté à</p>
                  <p className="text-[var(--text-primary)] font-medium">{a.assignedTo || 'Non affecté'}</p>
                </div>
                <div>
                  <p className="text-[var(--text-secondary)]">Compteur</p>
                  <p className="font-mono-tabular text-[var(--text-primary)]">{a.usageHoursOrKm.toLocaleString('fr-FR')} {a.usageUnit}</p>
                </div>
                <div>
                  <p className="text-[var(--text-secondary)]">Prochaine maintenance</p>
                  <p className={`font-mono-tabular ${a.nextMaintenanceDate < new Date().toISOString().slice(0, 10) ? 'text-[var(--danger)] font-semibold' : 'text-[var(--text-primary)]'}`}>
                    {a.nextMaintenanceDate}
                  </p>
                </div>
                <div>
                  <p className="text-[var(--text-secondary)]">Coût cumulé</p>
                  <CurrencyText minorUnits={a.totalCostMinor} className="font-medium" />
                </div>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                {a.technicalInspectionDate && (
                  <span>
                    Contrôle tech. : <span className={`font-mono-tabular ${a.technicalInspectionDate < new Date().toISOString().slice(0, 10) ? 'text-[var(--danger)] font-semibold' : 'text-[var(--text-primary)]'}`}>{a.technicalInspectionDate}</span>
                  </span>
                )}
                {a.insuranceExpiry && (
                  <span>
                    Assurance : <span className={`font-mono-tabular ${a.insuranceExpiry < new Date().toISOString().slice(0, 10) ? 'text-[var(--danger)] font-semibold' : 'text-[var(--text-primary)]'}`}>{a.insuranceExpiry}</span>
                  </span>
                )}
              </div>
              {a.notes && <p className="text-xs text-[var(--text-secondary)]">{a.notes}</p>}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <Button size="sm" variant="ghost" onClick={() => setDocsTarget(a)}>
                  <Paperclip className="h-3.5 w-3.5" />
                  <span>Documents</span>
                </Button>
                {hasPermission(role, 'assets', 'edit') && (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setMaintError('');
                        setMaintNextDate('');
                        setTargetAsset(a);
                      }}
                    >
                      <Wrench className="h-3.5 w-3.5" />
                      <span>Intervention</span>
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => openEditModal(a)}>
                      <Pencil className="h-3.5 w-3.5" />
                      <span>Modifier</span>
                    </Button>
                  </>
                )}
                {hasPermission(role, 'assets', 'delete') && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-[var(--danger)] hover:bg-[var(--danger-soft)] ml-auto"
                    onClick={() => {
                      setDeleteError('');
                      setDeleteTarget(a);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Supprimer</span>
                  </Button>
                )}
              </div>
            </Panel>
          );
        })}
      </div>
      )}

      <Panel className="p-6 space-y-3">
        <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">Historique de maintenance</h3>
        <div className="divide-y divide-[var(--border-subtle)]">
          {maintenance.length === 0 ? (
            <p className="py-4 text-sm text-[var(--text-secondary)]">Aucune intervention enregistrée pour le moment.</p>
          ) : (
            maintenance.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center justify-between gap-4 py-3 text-sm">
                <div>
                  <p className="font-medium">{m.assetName} — {m.description}</p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {m.serviceDate} · {MAINTENANCE_KIND_LABELS[m.kind] || m.kind} · {m.provider}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <CurrencyText minorUnits={m.costMinor} className="text-xs font-semibold" />
                  {hasPermission(role, 'assets', 'delete') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                      aria-label={`Supprimer intervention ${m.description}`}
                      onClick={() => {
                        setDeleteMaintError('');
                        setDeleteMaintTarget(m);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Supprimer</span>
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </Panel>

      <Modal
        open={createOpen}
        title={editingAsset ? `Modifier : ${editingAsset.code}` : 'Nouveau véhicule / équipement'}
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleSaveAsset} className="space-y-4">
          {assetError && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400">
              {assetError}
            </div>
          )}

          {!editingAsset && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Type">
                <select value={assetKind} onChange={(e) => setAssetKind(e.target.value as Asset['kind'])} className={inputCls}>
                  <option value="VEHICLE">Véhicule</option>
                  <option value="EQUIPMENT">Équipement</option>
                </select>
              </Field>
              <Field label="Code (optionnel)">
                <input
                  value={assetCode}
                  onChange={(e) => setAssetCode(e.target.value)}
                  placeholder={assetKind === 'VEHICLE' ? 'Auto (ex: VEH-003)' : 'Auto (ex: EQP-015)'}
                  className={inputCls}
                />
              </Field>
            </div>
          )}

          <Field label="Nom / Désignation">
            <input
              required
              value={assetName}
              onChange={(e) => setAssetName(e.target.value)}
              placeholder={assetKind === 'VEHICLE' ? 'ex: Renault Kangoo Express' : 'ex: Aspirateur industriel triphasé'}
              className={inputCls}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Catégorie">
              <input
                required
                value={assetCategory}
                onChange={(e) => setAssetCategory(e.target.value)}
                placeholder={assetKind === 'VEHICLE' ? 'ex: Fourgon Chantier' : 'ex: Préparation Béton'}
                className={inputCls}
              />
            </Field>
            <Field label="État">
              <select
                value={conditionState}
                onChange={(e) => setConditionState(e.target.value as Asset['conditionState'])}
                className={inputCls}
              >
                <option value="EXCELLENT">Excellent</option>
                <option value="GOOD">Opérationnel</option>
                <option value="MAINTENANCE">En maintenance</option>
                <option value="OUT_OF_SERVICE">Hors service</option>
              </select>
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Affecté à">
              <input
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                placeholder="ex: Youssef Kaci"
                className={inputCls}
              />
            </Field>
            <Field label={`Compteur (${assetKind === 'VEHICLE' ? 'km' : 'heures'})`}>
              <input
                type="number"
                min="0"
                step="1"
                value={usageValue}
                onChange={(e) => setUsageValue(e.target.value)}
                className={inputCls}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Immatriculation / N° série">
              <input
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
                placeholder="ex: 004521-120-16"
                className={inputCls}
              />
            </Field>
            <Field label="Prochaine maintenance">
              <input
                type="date"
                required
                value={nextMaintenanceDate}
                onChange={(e) => setNextMaintenanceDate(e.target.value)}
                className={inputCls}
              />
            </Field>
            <Field label="Contrôle technique (optionnel)">
              <input
                type="date"
                value={technicalInspectionDate}
                onChange={(e) => setTechnicalInspectionDate(e.target.value)}
                className={inputCls}
              />
            </Field>
            <Field label="Échéance assurance (optionnel)">
              <input
                type="date"
                value={insuranceExpiry}
                onChange={(e) => setInsuranceExpiry(e.target.value)}
                className={inputCls}
              />
            </Field>
          </div>

          {!editingAsset && (
            <Field label="Coût initial / cumulé (DA)">
              <input
                type="number"
                min="0"
                step="0.01"
                value={initialCostDzd}
                onChange={(e) => setInitialCostDzd(e.target.value)}
                className={inputCls}
              />
            </Field>
          )}

          <Field label="Notes (optionnel)">
            <textarea
              rows={2}
              value={assetNotes}
              onChange={(e) => setAssetNotes(e.target.value)}
              placeholder="Observations techniques, immatriculation, révisions…"
              className={inputCls}
            />
          </Field>

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={savingAsset}>
              {savingAsset ? 'Enregistrement…' : editingAsset ? 'Enregistrer les modifications' : 'Ajouter'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(targetAsset)} title={`Maintenance : ${targetAsset?.name || ''}`} onClose={() => setTargetAsset(null)}>
        <form onSubmit={handleLogMaintenance} className="space-y-4">
          {maintError && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400">
              {maintError}
            </div>
          )}
          <Field label="Type">
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={inputCls}>
              <option value="PREVENTIVE">Préventive</option>
              <option value="REPAIR">Réparation</option>
              <option value="INSPECTION">Inspection</option>
            </select>
          </Field>
          <Field label="Description de l’intervention">
            <input required value={desc} onChange={(e) => setDesc(e.target.value)} className={inputCls} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Prestataire / Atelier">
              <input value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="Atelier interne" className={inputCls} />
            </Field>
            <Field label="Coût (DA)">
              <input type="number" min="0" step="0.01" required value={costDzd} onChange={(e) => setCostDzd(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <Field label="Reporter la prochaine maintenance au (optionnel)">
            <input type="date" value={maintNextDate} onChange={(e) => setMaintNextDate(e.target.value)} className={inputCls} />
          </Field>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setTargetAsset(null)}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={savingMaint}>
              {savingMaint ? 'Enregistrement…' : 'Enregistrer'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        title={`Supprimer : ${deleteTarget?.code || ''}`}
        onClose={() => setDeleteTarget(null)}
      >
        <div className="space-y-4">
          {deleteError && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400">
              {deleteError}
            </div>
          )}
          <p className="text-sm text-[var(--text-primary)]">
            Voulez-vous vraiment supprimer{' '}
            <span className="font-semibold">{deleteTarget?.name}</span> ({deleteTarget?.code}) ?
          </p>
          <p className="text-xs text-[var(--text-secondary)]">
            L’historique de maintenance associé à ce {deleteTarget?.kind === 'VEHICLE' ? 'véhicule' : 'matériel'} sera également supprimé. Cette action est irréversible.
          </p>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setDeleteTarget(null)} disabled={deletingAsset}>
              Annuler
            </Button>
            <Button
              variant="danger"
              onClick={handleDeleteAsset}
              disabled={deletingAsset}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{deletingAsset ? 'Suppression…' : 'Confirmer la suppression'}</span>
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDeleteModal
        open={Boolean(deleteMaintTarget)}
        title="Supprimer l’intervention"
        itemLabel={deleteMaintTarget ? `${deleteMaintTarget.assetName} — ${deleteMaintTarget.description}` : ''}
        warning="Le coût de cette intervention sera automatiquement déduit du coût cumulé du véhicule ou équipement."
        error={deleteMaintError}
        loading={deletingMaint}
        onCancel={() => setDeleteMaintTarget(null)}
        onConfirm={handleDeleteMaintenance}
      />

      {docsTarget && (
        <EntityDocumentsDrawer
          open={Boolean(docsTarget)}
          onClose={() => setDocsTarget(null)}
          linkedType="ASSET"
          linkedId={docsTarget.id}
          linkedLabel={`${docsTarget.code} · ${docsTarget.name}`}
          canEdit={hasPermission(role, 'assets', 'edit')}
          defaultCategory="TECHNICAL_SHEET"
        />
      )}
    </div>
  );
}
