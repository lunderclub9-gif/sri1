import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, CheckCircle2, Calculator, Trash2, Plus, Pencil, Search, ShoppingCart } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { matchesSearch, sortItems } from '../../domain/collectionTools';
import { computeLineAmounts, estimateMaterialQuantity } from '../../domain/finance';
import { hasPermission } from '../../domain/rbac';
import type { Partner, PurchaseOrder, RoleKey, StockMovement, StockProduct } from '../../types/domain';
import {
  Button,
  ConfirmDeleteModal,
  CurrencyText,
  Field,
  LoadingRows,
  Modal,
  Panel,
  SectionHeader,
  StatusText,
  inputCls,
} from '../ui/Primitives';

interface StockTransfer {
  id: string;
  productId: string;
  productName: string;
  fromWarehouse: string;
  toWarehouse: string;
  quantity: number;
  reason: string;
  createdBy: string;
  createdAt: string;
}

interface StockData {
  products: StockProduct[];
  movements: StockMovement[];
  purchaseOrders: PurchaseOrder[];
  transfers: StockTransfer[];
}

export function StockModule({ role }: { role: RoleKey }) {
  const [data, setData] = useState<StockData | null>(null);
  const [suppliers, setSuppliers] = useState<Partner[]>([]);
  const [tab, setTab] = useState<'products' | 'movements' | 'orders' | 'transfers'>('products');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [productQuery, setProductQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'LOW'>('ALL');
  const [productSort, setProductSort] = useState<'name' | 'qty' | 'cost'>('name');

  const [moveOpen, setMoveOpen] = useState(false);
  const [moveProductId, setMoveProductId] = useState('');
  const [moveKind, setMoveKind] = useState<'IN' | 'OUT' | 'RESERVE'>('OUT');
  const [moveQty, setMoveQty] = useState('5');
  const [moveReason, setMoveReason] = useState('');
  const [moveWarehouse, setMoveWarehouse] = useState('');

  const [transferOpen, setTransferOpen] = useState(false);
  const [transferProductId, setTransferProductId] = useState('');
  const [transferFromWarehouse, setTransferFromWarehouse] = useState('');
  const [transferToWarehouse, setTransferToWarehouse] = useState('');
  const [transferQty, setTransferQty] = useState('1');
  const [transferReason, setTransferReason] = useState('Transfert entre dépôts');

  // Add / Edit Product modal
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<StockProduct | null>(null);
  const [pSku, setPSku] = useState('');
  const [pName, setPName] = useState('');
  const [pCategory, setPCategory] = useState('Résine');
  const [pUnit, setPUnit] = useState('kg');
  const [pWarehouse, setPWarehouse] = useState('Entrepôt principal');
  const [pAvailQty, setPAvailQty] = useState('0');
  const [pMinQty, setPMinQty] = useState('10');
  const [pUnitCostDzd, setPUnitCostDzd] = useState('0');
  const [pConsumption, setPConsumption] = useState('0.25');
  const [pCoats, setPCoats] = useState('2');
  const [pSupplierId, setPSupplierId] = useState('');

  // New Purchase Order modal
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poProductId, setPoProductId] = useState('');
  const [poQty, setPoQty] = useState('20');
  const [poUnitCostDzd, setPoUnitCostDzd] = useState('0');
  const [poTvaBps, setPoTvaBps] = useState('');
  const [poExpectedDate, setPoExpectedDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return d.toISOString().slice(0, 10);
  });

  // Configurable consumption estimator (Spec 5.5)
  const [calcProductId, setCalcProductId] = useState('');
  const [calcSurface, setCalcSurface] = useState('500');
  const [calcCoats, setCalcCoats] = useState('2');

  const [deleteTarget, setDeleteTarget] = useState<StockProduct | null>(null);
  const [deletePoTarget, setDeletePoTarget] = useState<PurchaseOrder | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [res, partners] = await Promise.all([
        apiRequest<StockData>('/api/stock'),
        apiRequest<Partner[]>('/api/partners').catch(() => [] as Partner[]),
      ]);
      setData(res);
      const sups = partners.filter((p) => p.kind === 'SUPPLIER');
      setSuppliers(sups);
      if (res.products[0]) {
        if (!moveProductId) setMoveProductId(res.products[0].id);
        if (!calcProductId) setCalcProductId(res.products[0].id);
        if (!poProductId) {
          setPoProductId(res.products[0].id);
          setPoUnitCostDzd(String((res.products[0].unitCostMinor / 100).toFixed(2)));
        }
      }
      if (sups[0] && !poSupplierId) setPoSupplierId(sups[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement stock.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function openNewProduct() {
    setEditingProduct(null);
    setPSku('');
    setPName('');
    setPCategory('Résine');
    setPUnit('kg');
    setPWarehouse('Entrepôt principal');
    setPAvailQty('0');
    setPMinQty('10');
    setPUnitCostDzd('0');
    setPConsumption('0.25');
    setPCoats('2');
    setPSupplierId(suppliers[0]?.id || '');
    setError(null);
    setProductModalOpen(true);
  }

  function openEditProduct(p: StockProduct) {
    setEditingProduct(p);
    setPSku(p.sku);
    setPName(p.name);
    setPCategory(p.category);
    setPUnit(p.unit);
    setPWarehouse(p.warehouse);
    setPAvailQty(String(p.availableQty));
    setPMinQty(String(p.minQty));
    setPUnitCostDzd(String((p.unitCostMinor / 100).toFixed(2)));
    setPConsumption(String(p.consumptionPerM2));
    setPCoats(String(p.coatsDefault));
    setPSupplierId(p.supplierId || '');
    setError(null);
    setProductModalOpen(true);
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const payload = {
        sku: pSku.trim() || undefined,
        name: pName.trim(),
        category: pCategory.trim(),
        unit: pUnit.trim(),
        warehouse: pWarehouse.trim(),
        minQty: Number(pMinQty) || 0,
        unitCostMinor: Math.round((Number(pUnitCostDzd) || 0) * 100),
        consumptionPerM2: Number(pConsumption) || 0,
        coatsDefault: Math.max(1, Math.round(Number(pCoats) || 1)),
        supplierId: pSupplierId || null,
      };
      if (editingProduct) {
        await apiRequest(`/api/stock/products/${editingProduct.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setNotice(`Article « ${payload.name} » mis à jour.`);
      } else {
        await apiRequest('/api/stock/products', {
          method: 'POST',
          body: JSON.stringify({ ...payload, availableQty: Number(pAvailQty) || 0 }),
        });
        setNotice(`Article « ${payload.name} » ajouté au catalogue.`);
      }
      setProductModalOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur enregistrement article.');
    }
  }

  async function handleCreatePO(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (poTvaBps.trim() === '' || !Number.isFinite(Number(poTvaBps)) || Number(poTvaBps) < 0 || Number(poTvaBps) > 100) {
      setError('Veuillez saisir un taux TVA explicite entre 0 et 100 %.');
      return;
    }
    try {
      const res = await apiRequest<{ number: string }>('/api/stock/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: poSupplierId,
          productId: poProductId,
          quantity: Number(poQty),
          unitCostMinor: Math.round((Number(poUnitCostDzd) || 0) * 100),
          tvaRateBps: Math.round(Number(poTvaBps) * 100),
          expectedDate: poExpectedDate,
        }),
      });
      setPoModalOpen(false);
      setTab('orders');
      setNotice(`Bon de commande ${res.number} créé.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création bon de commande.');
    }
  }

  async function handleTransfer(e: React.FormEvent) {
    e.preventDefault();
    const product = data?.products.find((p) => p.id === transferProductId);
    if (!product) {
      setError('Article introuvable.');
      return;
    }
    const quantity = Number(transferQty);
    const sourceBalance = product.warehouseBalances?.find((b) => b.warehouse === transferFromWarehouse);
    const sourceAvailable = sourceBalance?.availableQty ?? (transferFromWarehouse === product.warehouse ? product.availableQty : 0);
    if (transferToWarehouse.trim().length < 2 || transferToWarehouse.trim().toLowerCase() === transferFromWarehouse.trim().toLowerCase()) {
      setError('Choisissez un entrepôt de destination différent de l’origine.');
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > sourceAvailable) {
      setError('La quantité dépasse le stock disponible dans l’entrepôt source.');
      return;
    }
    setError(null);
    try {
      await apiRequest('/api/stock/transfers', {
        method: 'POST',
        body: JSON.stringify({
          productId: product.id,
          fromWarehouse: transferFromWarehouse,
          toWarehouse: transferToWarehouse.trim(),
          quantity,
          reason: transferReason.trim(),
        }),
      });
      setTransferOpen(false);
      setTransferToWarehouse('');
      setTransferQty('1');
      setNotice(`Transfert de ${quantity} ${product.unit} enregistré vers ${transferToWarehouse.trim()}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du transfert.');
    }
  }

  async function handleMovement(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/stock/movements', {
        method: 'POST',
        body: JSON.stringify({
          productId: moveProductId,
          warehouse: moveWarehouse,
          kind: moveKind,
          quantity: Number(moveQty),
          reason: moveReason,
        }),
      });
      setMoveOpen(false);
      setMoveReason('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur mouvement stock.');
    }
  }

  async function handleReceivePO(poId: string) {
    setError(null);
    try {
      await apiRequest(`/api/stock/purchase-orders/${poId}/receive`, { method: 'POST' });
      setNotice('Bon de commande réceptionné et stock mis à jour.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur réception.');
    }
  }

  async function handleDeleteProduct() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await apiRequest(`/api/stock/products/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleDeletePo() {
    if (!deletePoTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await apiRequest(`/api/stock/purchase-orders/${deletePoTarget.id}`, { method: 'DELETE' });
      setDeletePoTarget(null);
      setNotice(`Bon de commande ${deletePoTarget.number} supprimé.`);
      await load();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  }

  const visibleProducts = useMemo(() => {
    const base = (data?.products ?? []).filter((p) => {
      if (stockFilter === 'LOW' && p.availableQty > p.minQty) return false;
      return matchesSearch([p.name, p.sku, p.category, p.warehouse, p.supplierName], productQuery);
    });
    if (productSort === 'qty') return sortItems(base, (p) => p.availableQty, 'asc');
    if (productSort === 'cost') return sortItems(base, (p) => p.unitCostMinor, 'desc');
    return sortItems(base, (p) => p.name, 'asc');
  }, [data?.products, productQuery, stockFilter, productSort]);

  if (loading || !data) return <LoadingRows count={5} />;

  const calcProd = data.products.find((p) => p.id === calcProductId);
  const moveProduct = data.products.find((p) => p.id === moveProductId);
  const moveWarehouses = moveProduct?.warehouseBalances?.length ? moveProduct.warehouseBalances.map((b) => b.warehouse) : (moveProduct ? [moveProduct.warehouse] : []);
  const estimatedQty = calcProd
    ? estimateMaterialQuantity(Number(calcSurface || 0), calcProd.consumptionPerM2, Number(calcCoats || 1))
    : 0;

  const poPreview = computeLineAmounts(
    Math.max(0, Number(poQty) || 0),
    Math.round(Math.max(0, Number(poUnitCostDzd) || 0) * 100),
    poTvaBps.trim() === '' ? 0 : Math.round(Number(poTvaBps) * 100)
  );

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Stock & Achats"
        subtitle="Quantités disponibles/réservées, seuils d’alerte, mouvements et bons de commande fournisseurs."
        action={
          hasPermission(role, 'stock', 'create') && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => {
                const first = data.products[0];
                setMoveProductId(first?.id || '');
                setMoveWarehouse(first?.warehouseBalances?.find((b) => b.availableQty > 0)?.warehouse || first?.warehouse || '');
                setMoveOpen(true);
              }} disabled={data.products.length === 0}>
                <ArrowLeftRight className="h-3.5 w-3.5" />
                <span>Mouvement</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setError(null);
                  setPoModalOpen(true);
                }}
                disabled={data.products.length === 0 || suppliers.length === 0}
              >
                <ShoppingCart className="h-3.5 w-3.5" />
                <span>Bon de commande</span>
              </Button>
              <Button variant="primary" size="sm" onClick={openNewProduct}>
                <Plus className="h-3.5 w-3.5" />
                <span>Nouvel article</span>
              </Button>
            </div>
          )
        }
      />

      {error && (
        <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger)]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-[var(--success)]/30 bg-[var(--success-soft)] px-4 py-3 text-xs text-[var(--success)] flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="underline cursor-pointer">
            OK
          </button>
        </div>
      )}

      {/* Configurable Consumption Calculator (Spec 5.5) */}
      <Panel className="p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
          <Calculator className="h-4 w-4 text-[var(--accent-text)]" />
          <span>Estimateur de consommation matière (coefficient configurable par fiche produit)</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-12 items-end">
          <div className="sm:col-span-5">
            <Field label="Produit">
              <select value={calcProductId} onChange={(e) => setCalcProductId(e.target.value)} className={inputCls}>
                {data.products.length === 0 && <option value="">Aucun article enregistré</option>}
                {data.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.consumptionPerM2} {p.unit}/m²)
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Surface (m²)">
              <input type="number" min="1" value={calcSurface} onChange={(e) => setCalcSurface(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Couches">
              <input type="number" min="1" value={calcCoats} onChange={(e) => setCalcCoats(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <div className="sm:col-span-3 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)] px-4 py-2.5 text-right">
            <p className="text-[11px] text-[var(--text-secondary)]">Besoin estimé (+5% perte)</p>
            <p className="font-mono-tabular text-base font-semibold text-[var(--accent-text)]">
              {estimatedQty} {calcProd?.unit || ''}
            </p>
          </div>
        </div>
      </Panel>

      <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-nav)] p-1 w-fit">
        {[
          { k: 'products', l: `Articles (${data.products.length})` },
          { k: 'movements', l: 'Mouvements' },
          { k: 'transfers', l: `Transferts (${data.transfers.length})` },
          { k: 'orders', l: `Bons de commande (${data.purchaseOrders.length})` },
        ].map((t) => (
          <button
            key={t.k}
            type="button"
            onClick={() => setTab(t.k as typeof tab)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              tab === t.k ? 'bg-[var(--bg-panel-elevated)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t.l}
          </button>
        ))}
      </div>

      {tab === 'products' && (
        <div className="space-y-3">
          <Panel className="p-3.5 grid gap-3 sm:grid-cols-12 items-center">
            <label className="relative block sm:col-span-6">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                aria-label="Rechercher un article"
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
                placeholder="SKU, article, catégorie, entrepôt…"
                className={`pl-9 ${inputCls}`}
              />
            </label>
            <div className="sm:col-span-3">
              <select
                aria-label="Filtrer par seuil"
                value={stockFilter}
                onChange={(e) => setStockFilter(e.target.value as 'ALL' | 'LOW')}
                className={inputCls}
              >
                <option value="ALL">Tous les articles</option>
                <option value="LOW">Stock bas uniquement</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <select
                aria-label="Trier les articles"
                value={productSort}
                onChange={(e) => setProductSort(e.target.value as 'name' | 'qty' | 'cost')}
                className={inputCls}
              >
                <option value="name">Nom (A–Z)</option>
                <option value="qty">Quantité croissante</option>
                <option value="cost">Coût décroissant</option>
              </select>
            </div>
          </Panel>
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Article</th>
                <th className="px-4 py-3 font-medium">Entrepôt</th>
                <th className="px-4 py-3 font-medium text-right">Dispo / Réservé</th>
                <th className="px-4 py-3 font-medium">Seuil</th>
                <th className="px-5 py-3 font-medium text-right">Coût unitaire</th>
                {(hasPermission(role, 'stock', 'edit') || hasPermission(role, 'stock', 'delete') || hasPermission(role, 'stock', 'create')) && (
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {visibleProducts.map((p) => {
                const low = p.availableQty <= p.minQty;
                return (
                  <tr key={p.id} className="hover:bg-[var(--bg-panel-elevated)]/35 transition-colors">
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-[var(--text-primary)]">{p.name}</p>
                      <p className="text-xs text-[var(--text-secondary)]">
                        <span className="font-mono-tabular">{p.sku}</span> · {p.category}
                        {p.consumptionPerM2 > 0 && ` · ${p.consumptionPerM2} ${p.unit}/m²`}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-[var(--text-secondary)]">
                      <div>{p.warehouse}</div>
                      {p.warehouseBalances && p.warehouseBalances.length > 1 && (
                        <div className="mt-1 space-y-0.5 text-[10px] text-[var(--text-muted)]">
                          {p.warehouseBalances.map((balance) => (
                            <div key={balance.warehouse}>{balance.warehouse}: {balance.availableQty} {p.unit}</div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono-tabular text-xs">
                      <span className={low ? 'text-[var(--danger)] font-semibold' : 'text-[var(--text-primary)]'}>
                        {p.availableQty}
                      </span>{' '}
                      / {p.reservedQty} {p.unit}
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusText label={low ? `Bas (min ${p.minQty})` : `OK (min ${p.minQty})`} tone={low ? 'warning' : 'success'} />
                    </td>
                    <td className="px-5 py-3.5 text-right text-xs">
                      <CurrencyText minorUnits={p.unitCostMinor} />
                    </td>
                    {(hasPermission(role, 'stock', 'edit') || hasPermission(role, 'stock', 'delete') || hasPermission(role, 'stock', 'create')) && (
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {hasPermission(role, 'stock', 'create') && (
                            <Button size="sm" variant="ghost" aria-label={`Transférer ${p.name}`} onClick={() => {
                              setTransferProductId(p.id);
                              const source = p.warehouseBalances?.find((b) => b.availableQty > 0)?.warehouse || p.warehouse;
                              setTransferFromWarehouse(source);
                              setTransferToWarehouse('');
                              setTransferQty('1');
                              setTransferReason('Transfert entre dépôts');
                              setError(null);
                              setTransferOpen(true);
                            }}>
                              <ArrowLeftRight className="h-3.5 w-3.5" />
                              <span>Transférer</span>
                            </Button>
                          )}
                          {hasPermission(role, 'stock', 'edit') && (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Modifier ${p.name}`}
                              onClick={() => openEditProduct(p)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              <span>Modifier</span>
                            </Button>
                          )}
                          {hasPermission(role, 'stock', 'delete') && (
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
                );
              })}
              {visibleProducts.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-sm text-[var(--text-secondary)]">
                    {data.products.length === 0
                      ? 'Aucun article en stock. Cliquez sur « Nouvel article » pour démarrer votre catalogue.'
                      : 'Aucun article ne correspond à votre recherche ou au filtre sélectionné.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Panel>
        </div>
      )}

      {tab === 'movements' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Article</th>
                <th className="px-4 py-3 font-medium">Entrepôt</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium text-right">Qté</th>
                <th className="px-4 py-3 font-medium">Motif</th>
                <th className="px-5 py-3 font-medium">Auteur</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.movements.map((m) => (
                <tr key={m.id} className="hover:bg-[var(--bg-panel-elevated)]/35 transition-colors">
                  <td className="px-5 py-3 text-sm">{m.productName}</td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{m.warehouse || '—'}</td>
                  <td className="px-4 py-3 text-xs font-mono-tabular">{m.kind}</td>
                  <td className="px-4 py-3 text-right font-mono-tabular text-xs">{m.quantity}</td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{m.reason}</td>
                  <td className="px-5 py-3 text-xs text-[var(--text-secondary)]">{m.createdBy}</td>
                </tr>
              ))}
              {data.movements.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-[var(--text-secondary)]">
                    Aucun mouvement enregistré.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Panel>
      )}

      {tab === 'transfers' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Article</th>
                <th className="px-4 py-3 font-medium">Origine</th>
                <th className="px-4 py-3 font-medium">Destination</th>
                <th className="px-4 py-3 font-medium text-right">Quantité</th>
                <th className="px-4 py-3 font-medium">Motif</th>
                <th className="px-5 py-3 font-medium">Date / Auteur</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.transfers.map((transfer) => (
                <tr key={transfer.id} className="hover:bg-[var(--bg-panel-elevated)]/35 transition-colors">
                  <td className="px-5 py-3 font-medium">{transfer.productName}</td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{transfer.fromWarehouse}</td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{transfer.toWarehouse}</td>
                  <td className="px-4 py-3 text-right font-mono-tabular">{transfer.quantity}</td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{transfer.reason || '—'}</td>
                  <td className="px-5 py-3 text-xs text-[var(--text-secondary)]">{new Date(transfer.createdAt).toLocaleString('fr-FR')} · {transfer.createdBy}</td>
                </tr>
              ))}
              {data.transfers.length === 0 && (
                <tr><td colSpan={6} className="px-5 py-10 text-center text-sm text-[var(--text-secondary)]">Aucun transfert enregistré.</td></tr>
              )}
            </tbody>
          </table>
        </Panel>
      )}

      {tab === 'orders' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">N° Commande</th>
                <th className="px-4 py-3 font-medium">Fournisseur</th>
                <th className="px-4 py-3 font-medium">Contenu</th>
                <th className="px-4 py-3 font-medium text-right">TTC</th>
                <th className="px-5 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.purchaseOrders.map((po) => (
                <tr key={po.id} className="hover:bg-[var(--bg-panel-elevated)]/35 transition-colors">
                  <td className="px-5 py-3 font-mono-tabular text-xs">{po.number}</td>
                  <td className="px-4 py-3 text-xs">{po.supplierName}</td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{po.itemsSummary}</td>
                  <td className="px-4 py-3 text-right text-xs"><CurrencyText minorUnits={po.totalTtcMinor} /></td>
                  <td className="px-5 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {po.status !== 'RECEIVED' && hasPermission(role, 'stock', 'edit') ? (
                        <Button size="sm" variant="secondary" onClick={() => handleReceivePO(po.id)}>
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Réceptionner</span>
                        </Button>
                      ) : (
                        <StatusText label={po.status === 'RECEIVED' ? 'Réceptionné' : po.status} tone="success" />
                      )}
                      {po.status !== 'RECEIVED' && hasPermission(role, 'stock', 'delete') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                          aria-label={`Supprimer ${po.number}`}
                          onClick={() => {
                            setDeleteError('');
                            setDeletePoTarget(po);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {data.purchaseOrders.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-[var(--text-secondary)]">
                    Aucun bon de commande fournisseur.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Panel>
      )}

      {/* Add / Edit Product Modal */}
      <Modal
        open={productModalOpen}
        title={editingProduct ? `Modifier : ${editingProduct.sku}` : 'Nouvel article de stock'}
        onClose={() => setProductModalOpen(false)}
        wide
      >
        <form onSubmit={handleSaveProduct} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {!editingProduct && (
              <Field label="Référence / SKU (optionnel)">
                <input value={pSku} onChange={(e) => setPSku(e.target.value)} className={inputCls} placeholder="Auto: PRD-001" />
              </Field>
            )}
            <Field label="Désignation">
              <input required value={pName} onChange={(e) => setPName(e.target.value)} className={inputCls} placeholder="Ex. Résine époxy bicomposant" />
            </Field>
            <Field label="Catégorie">
              <input required value={pCategory} onChange={(e) => setPCategory(e.target.value)} className={inputCls} placeholder="Ex. Époxy, Sablage" />
            </Field>
            <Field label="Unité">
              <select value={pUnit} onChange={(e) => setPUnit(e.target.value)} className={inputCls}>
                <option value="kg">kg</option>
                <option value="L">L</option>
                <option value="sac">sac</option>
                <option value="pot">pot</option>
                <option value="u">unité</option>
                <option value="m²">m²</option>
              </select>
            </Field>
            <Field label="Entrepôt">
              <input required value={pWarehouse} onChange={(e) => setPWarehouse(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Fournisseur habituel">
              <select value={pSupplierId} onChange={(e) => setPSupplierId(e.target.value)} className={inputCls}>
                <option value="">Aucun</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </Field>
            {!editingProduct && (
              <Field label="Stock initial">
                <input type="number" step="0.1" min="0" value={pAvailQty} onChange={(e) => setPAvailQty(e.target.value)} className={inputCls} />
              </Field>
            )}
            <Field label="Seuil d’alerte minimum">
              <input type="number" step="0.1" min="0" value={pMinQty} onChange={(e) => setPMinQty(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Coût unitaire HT (DA)">
              <input type="number" step="0.01" min="0" value={pUnitCostDzd} onChange={(e) => setPUnitCostDzd(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Conso. / m² / couche">
              <input type="number" step="0.01" min="0" value={pConsumption} onChange={(e) => setPConsumption(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Couches par défaut">
              <input type="number" min="1" max="10" value={pCoats} onChange={(e) => setPCoats(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setProductModalOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary">
              {editingProduct ? 'Enregistrer les modifications' : 'Ajouter l’article'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* New Purchase Order Modal */}
      <Modal open={poModalOpen} title="Nouveau bon de commande fournisseur" onClose={() => setPoModalOpen(false)}>
        <form onSubmit={handleCreatePO} className="space-y-4">
          <Field label="Fournisseur">
            <select required value={poSupplierId} onChange={(e) => setPoSupplierId(e.target.value)} className={inputCls}>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label="Article à commander">
            <select
              required
              value={poProductId}
              onChange={(e) => {
                setPoProductId(e.target.value);
                const found = data.products.find((p) => p.id === e.target.value);
                if (found) setPoUnitCostDzd(String((found.unitCostMinor / 100).toFixed(2)));
              }}
              className={inputCls}
            >
              {data.products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
            </select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Quantité">
              <input type="number" step="0.1" min="0.1" required value={poQty} onChange={(e) => setPoQty(e.target.value)} className={inputCls} />
            </Field>
            <Field label="PU HT (DA)">
              <input type="number" step="0.01" min="0" required value={poUnitCostDzd} onChange={(e) => setPoUnitCostDzd(e.target.value)} className={inputCls} />
            </Field>
            <Field label="TVA">
              <input type="number" min="0" max="100" step="0.01" required placeholder="Taux en %" value={poTvaBps} onChange={(e) => setPoTvaBps(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <Field label="Livraison prévue le">
            <input type="date" required value={poExpectedDate} onChange={(e) => setPoExpectedDate(e.target.value)} className={inputCls} />
          </Field>
          <div className="rounded-xl bg-[var(--bg-panel)] border border-[var(--border-subtle)] p-3.5 flex flex-wrap items-center justify-end gap-5 text-xs">
            <span>HT : <CurrencyText minorUnits={poPreview.lineHtMinor} className="font-semibold" /></span>
            <span>TVA : <CurrencyText minorUnits={poPreview.lineTvaMinor} /></span>
            <span>TTC : <CurrencyText minorUnits={poPreview.lineTtcMinor} className="font-semibold text-[var(--accent-text)] text-sm" /></span>
          </div>
          <div className="flex justify-end gap-3 pt-1">
            <Button variant="ghost" onClick={() => setPoModalOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary">Créer le bon de commande</Button>
          </div>
        </form>
      </Modal>

      <Modal open={transferOpen} title="Transfert entre entrepôts" onClose={() => setTransferOpen(false)}>
        <form onSubmit={handleTransfer} className="space-y-4">
          <Field label="Article">
            <select required value={transferProductId} onChange={(e) => {
              const next = data.products.find((p) => p.id === e.target.value);
              setTransferProductId(e.target.value);
              setTransferFromWarehouse(next?.warehouseBalances?.find((b) => b.availableQty > 0)?.warehouse || next?.warehouse || '');
            }} className={inputCls}>
              {data.products.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.availableQty} {p.unit}</option>)}
            </select>
          </Field>
          {(() => {
            const product = data.products.find((p) => p.id === transferProductId);
            const sources = product?.warehouseBalances?.filter((b) => b.availableQty > 0) ?? [];
            const fallback = product ? [{ warehouse: product.warehouse, availableQty: product.availableQty }] : [];
            const options = sources.length ? sources : fallback;
            const sourceAvailable = options.find((b) => b.warehouse === transferFromWarehouse)?.availableQty ?? 0;
            return (
              <>
                <Field label="Entrepôt d’origine">
                  <select required value={transferFromWarehouse} onChange={(e) => setTransferFromWarehouse(e.target.value)} className={inputCls}>
                    {options.map((b) => <option key={b.warehouse} value={b.warehouse}>{b.warehouse} — {b.availableQty} {product?.unit}</option>)}
                  </select>
                </Field>
                <p className="text-xs text-[var(--text-secondary)]">Disponible à l’origine : {sourceAvailable} {product?.unit}</p>
              </>
            );
          })()}
          <Field label="Entrepôt de destination">
            <input required value={transferToWarehouse} onChange={(e) => setTransferToWarehouse(e.target.value)} className={inputCls} placeholder="Ex. Dépôt Oran" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Quantité">
              <input type="number" step="0.1" min="0.1" required value={transferQty} onChange={(e) => setTransferQty(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Motif">
              <input value={transferReason} onChange={(e) => setTransferReason(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setTransferOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary">Valider le transfert</Button>
          </div>
        </form>
      </Modal>

      <Modal open={moveOpen} title="Enregistrer un mouvement de stock" onClose={() => setMoveOpen(false)}>
        <form onSubmit={handleMovement} className="space-y-4">
          <Field label="Article">
            <select value={moveProductId} onChange={(e) => {
              const next = data.products.find((p) => p.id === e.target.value);
              setMoveProductId(e.target.value);
              setMoveWarehouse(next?.warehouseBalances?.find((b) => b.availableQty > 0)?.warehouse || next?.warehouse || '');
            }} className={inputCls}>
              {data.products.map((p) => <option key={p.id} value={p.id}>{p.name} (dispo: {p.availableQty})</option>)}
            </select>
          </Field>
          <Field label="Entrepôt concerné">
            <select required value={moveWarehouse} onChange={(e) => setMoveWarehouse(e.target.value)} className={inputCls}>
              {moveWarehouses.map((warehouse) => {
                const balance = moveProduct?.warehouseBalances?.find((b) => b.warehouse === warehouse);
                return <option key={warehouse} value={warehouse}>{warehouse} — {balance?.availableQty ?? moveProduct?.availableQty ?? 0} {moveProduct?.unit}</option>;
              })}
            </select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Type de mouvement">
              <select value={moveKind} onChange={(e) => setMoveKind(e.target.value as typeof moveKind)} className={inputCls}>
                <option value="IN">Entrée stock</option>
                <option value="OUT">Sortie chantier</option>
                <option value="RESERVE">Réservation projet</option>
              </select>
            </Field>
            <Field label="Quantité">
              <input type="number" step="0.1" min="0.1" required value={moveQty} onChange={(e) => setMoveQty(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <Field label="Motif / chantier">
            <input required value={moveReason} onChange={(e) => setMoveReason(e.target.value)} className={inputCls} placeholder="Ex. Sortie application dalle B2" />
          </Field>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setMoveOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary">Valider le mouvement</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title={`Supprimer : ${deleteTarget?.sku || ''}`}
        itemLabel={deleteTarget ? `${deleteTarget.name} (${deleteTarget.sku})` : ''}
        warning="L’historique des mouvements de stock associé à cet article sera également supprimé."
        error={deleteError}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteProduct}
      />

      <ConfirmDeleteModal
        open={Boolean(deletePoTarget)}
        title={`Supprimer : ${deletePoTarget?.number || ''}`}
        itemLabel={deletePoTarget ? `${deletePoTarget.number} — ${deletePoTarget.supplierName}` : ''}
        warning="Seuls les bons de commande non réceptionnés peuvent être supprimés."
        error={deleteError}
        loading={deleting}
        onCancel={() => setDeletePoTarget(null)}
        onConfirm={handleDeletePo}
      />
    </div>
  );
}
