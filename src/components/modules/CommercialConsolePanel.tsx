import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Laptop,
  Plus,
  RefreshCw,
  ShoppingBag,
  Smartphone,
  TrendingUp,
  X,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import {
  COMMERCIAL_CURRENCY_LABELS,
  COMMERCIAL_PLANS,
  computeMonthlyEquivalentMajor,
  computePlanTotalMajor,
  estimateCommercialRevenue,
  formatMajorCurrency,
  type BillingCycle,
  type CommercialCurrency,
  type CommercialPlanCode,
} from '../../domain/plans';
import type { RoleKey } from '../../types/domain';
import {
  Button,
  EmptyState,
  Field,
  FilterTabs,
  LoadingRows,
  Modal,
  Panel,
  StatusText,
  inputCls,
} from '../ui/Primitives';

interface CompanySummaryItem {
  id: string;
  name: string;
  legalForm: string;
  taxRegime: 'REEL_TVA' | 'IFU' | 'EXEMPT';
  currency: string;
  invoicePrefix: string;
  quotePrefix: string;
  enabledModulesCount: number;
  usersCount: number;
  activeDevicesCount: number;
  openOrdersCount: number;
  createdAt: string;
  license: {
    planCode: string;
    status: string;
    maxDevices: number;
    expiresAt: string;
  } | null;
}

interface CommercialOrderItem {
  id: string;
  companyId: string;
  companyName: string;
  planCode: CommercialPlanCode;
  billingCycle: BillingCycle;
  currency: CommercialCurrency;
  amountMinor: number;
  requestedDevices: number;
  requestedUsers: number;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  notes: string;
  status: 'REQUESTED' | 'QUOTED' | 'FULFILLED' | 'CANCELLED';
  createdBy: string;
  createdAt: string;
}

const ORDER_STATUS_META: Record<
  CommercialOrderItem['status'],
  { label: string; tone: 'warning' | 'accent' | 'success' | 'neutral' }
> = {
  REQUESTED: { label: 'Demandée', tone: 'warning' },
  QUOTED: { label: 'Devis envoyé', tone: 'accent' },
  FULFILLED: { label: 'Activée', tone: 'success' },
  CANCELLED: { label: 'Annulée', tone: 'neutral' },
};

const PLATFORM_LABELS: Record<'WEB' | 'WINDOWS' | 'ANDROID', string> = {
  WEB: 'Web',
  WINDOWS: 'Windows',
  ANDROID: 'Android',
};

interface CommercialConsolePanelProps {
  role: RoleKey;
  onCompanyChanged?: () => void;
}

export const CommercialConsolePanel: React.FC<CommercialConsolePanelProps> = ({
  role,
  onCompanyChanged,
}) => {
  const isOwner = role === 'OWNER';
  const canOrder = role === 'OWNER' || role === 'ADMIN';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [activeCompanyId, setActiveCompanyId] = useState<string>('default');
  const [companies, setCompanies] = useState<CompanySummaryItem[]>([]);
  const [orders, setOrders] = useState<CommercialOrderItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Commercial pricing & simulator controls
  const [cycle, setCycle] = useState<BillingCycle>('ANNUAL');
  const [currency, setCurrency] = useState<CommercialCurrency>('DZD');
  const [simStandard, setSimStandard] = useState(8);
  const [simPro, setSimPro] = useState(5);
  const [simEnterprise, setSimEnterprise] = useState(2);

  // Create client company modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newLegalForm, setNewLegalForm] = useState('SARL');
  const [newTaxRegime, setNewTaxRegime] = useState<'REEL_TVA' | 'IFU' | 'EXEMPT'>('REEL_TVA');
  const [newCurrency, setNewCurrency] = useState<'DZD' | 'EUR' | 'USD' | 'MAD' | 'TND'>('DZD');
  const [newTvaPct, setNewTvaPct] = useState('19');
  const [newNif, setNewNif] = useState('');
  const [newRc, setNewRc] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newInvoicePrefix, setNewInvoicePrefix] = useState('FAC');
  const [newQuotePrefix, setNewQuotePrefix] = useState('DEV');
  const [createFormError, setCreateFormError] = useState('');

  // Order request modal
  const [orderPlan, setOrderPlan] = useState<CommercialPlanCode | null>(null);
  const [orderContactName, setOrderContactName] = useState('');
  const [orderContactEmail, setOrderContactEmail] = useState('');
  const [orderContactPhone, setOrderContactPhone] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [orderError, setOrderError] = useState('');
  const [switchingCompanyId, setSwitchingCompanyId] = useState<string | null>(null);

  const loadAll = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setError(null);
    try {
      const [ordersRes, companiesRes] = await Promise.all([
        apiRequest<{ orders: CommercialOrderItem[] }>(
          isOwner ? '/api/license/orders?scope=all' : '/api/license/orders'
        ),
        isOwner
          ? apiRequest<{ activeCompanyId: string; companies: CompanySummaryItem[] }>(
              '/api/companies/summary'
            )
          : apiRequest<{ activeCompanyId: string }>('/api/companies').then((r) => ({
              activeCompanyId: r.activeCompanyId,
              companies: [] as CompanySummaryItem[],
            })),
      ]);
      setOrders(Array.isArray(ordersRes.orders) ? ordersRes.orders : []);
      setActiveCompanyId(companiesRes.activeCompanyId || 'default');
      setCompanies(Array.isArray(companiesRes.companies) ? companiesRes.companies : []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de charger la console commerciale.'
      );
    } finally {
      setLoading(false);
    }
  }, [isOwner]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const revenue = useMemo(
    () =>
      estimateCommercialRevenue({
        standardCount: simStandard,
        proCount: simPro,
        enterpriseCount: simEnterprise,
        cycle,
        currency,
      }),
    [simStandard, simPro, simEnterprise, cycle, currency]
  );

  async function handleCreateCompany(e: React.FormEvent) {
    e.preventDefault();
    setCreateFormError('');
    if (newName.trim().length < 2) {
      setCreateFormError('Indiquez la raison sociale de la société cliente.');
      return;
    }
    setCreating(true);
    try {
      const tvaPct = Number(newTvaPct);
      const defaultTvaBps = Number.isFinite(tvaPct) && tvaPct >= 0 ? Math.round(tvaPct * 100) : 0;
      const created = await apiRequest<{ id: string; name: string }>('/api/companies', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          legalForm: newLegalForm.trim(),
          taxRegime: newTaxRegime,
          currency: newCurrency,
          defaultTvaBps,
          nif: newNif.trim(),
          rcNumber: newRc.trim(),
          email: newEmail.trim(),
          phone: newPhone.trim(),
          invoicePrefix: newInvoicePrefix.trim().toUpperCase() || 'FAC',
          quotePrefix: newQuotePrefix.trim().toUpperCase() || 'DEV',
        }),
      });
      setCreateOpen(false);
      setNewName('');
      setNewNif('');
      setNewRc('');
      setNewEmail('');
      setNewPhone('');
      setMessage(`Société cliente « ${created.name} » créée (${created.id}). Vous pouvez basculer vers son espace et activer sa licence.`);
      window.dispatchEvent(new CustomEvent('rvt:company-updated'));
      onCompanyChanged?.();
      await loadAll({ silent: true });
    } catch (err) {
      setCreateFormError(err instanceof Error ? err.message : 'Création impossible.');
    } finally {
      setCreating(false);
    }
  }

  async function handleSwitchCompany(companyId: string) {
    if (companyId === activeCompanyId) return;
    setSwitchingCompanyId(companyId);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ activeCompanyId: string; company: { name: string } }>(
        '/api/companies/switch',
        {
          method: 'POST',
          body: JSON.stringify({ companyId }),
        }
      );
      setActiveCompanyId(res.activeCompanyId);
      setMessage(`Espace actif basculé sur « ${res.company.name} ».`);
      window.dispatchEvent(new CustomEvent('rvt:company-updated', { detail: { companyId: res.activeCompanyId } }));
      onCompanyChanged?.();
      await loadAll({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Changement de société refusé.');
    } finally {
      setSwitchingCompanyId(null);
    }
  }

  async function handleSubmitOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!orderPlan) return;
    setOrderError('');
    setSubmittingOrder(true);
    try {
      const created = await apiRequest<CommercialOrderItem>('/api/license/orders', {
        method: 'POST',
        body: JSON.stringify({
          planCode: orderPlan,
          billingCycle: cycle,
          currency,
          contactName: orderContactName.trim(),
          contactEmail: orderContactEmail.trim(),
          contactPhone: orderContactPhone.trim(),
          notes: orderNotes.trim(),
        }),
      });
      setOrderPlan(null);
      setOrderContactName('');
      setOrderContactEmail('');
      setOrderContactPhone('');
      setOrderNotes('');
      setMessage(`Demande commerciale ${created.id} enregistrée pour la formule ${created.planCode}.`);
      await loadAll({ silent: true });
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'Impossible d’enregistrer la demande.');
    } finally {
      setSubmittingOrder(false);
    }
  }

  async function handleUpdateOrderStatus(id: string, status: CommercialOrderItem['status']) {
    setError(null);
    try {
      await apiRequest(`/api/license/orders/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setMessage(`Statut de la commande ${id} mis à jour.`);
      await loadAll({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mise à jour refusée.');
    }
  }

  async function handleCopyCliCommand(companyId: string, name: string, planCode = 'PRO') {
    const safeName = name.replace(/"/g, '');
    const cmd = `npm run license:issue -- --private ./vendor-private.pem --company ${companyId} --name "${safeName}" --plan ${planCode} --days 365`;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedId(companyId);
      window.setTimeout(() => setCopiedId((prev) => (prev === companyId ? null : prev)), 2000);
    } catch {
      setError('Copie automatique indisponible sur ce navigateur.');
    }
  }

  if (loading) return <LoadingRows count={5} />;

  const activeLicensesCount = companies.filter(
    (c) => c.license?.status === 'ACTIVE' || c.license?.status === 'GRACE_PERIOD'
  ).length;
  const totalSeats = companies.reduce((acc, c) => acc + c.usersCount, 0);
  const openOrdersCount = orders.filter((o) => o.status === 'REQUESTED' || o.status === 'QUOTED').length;

  return (
    <div className="space-y-6">
      {message && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--success)]/40 bg-[var(--success-soft)] px-4 py-3 text-xs text-[var(--success)]"
        >
          <span className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{message}</span>
          </span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label="Fermer le message"
            className="shrink-0 opacity-80 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger)]"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Fermer l’alerte"
            className="shrink-0 opacity-80 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Owner Multi-Company Portfolio */}
      {isOwner && (
        <Panel className="p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
            <div className="flex items-start gap-3">
              <Building2 className="h-5 w-5 text-[var(--accent-text)] mt-0.5 shrink-0" />
              <div>
                <h3 className="font-display text-base font-semibold">Portefeuille de sociétés clientes</h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Créez et pilotez vos espaces clients isolés (identité, devise, fiscalité, modules et licences signées).
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="ghost" size="sm" type="button" onClick={() => void loadAll({ silent: true })}>
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Actualiser</span>
              </Button>
              <Button variant="primary" size="sm" type="button" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                <span>Nouvelle société cliente</span>
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 border-b border-[var(--border-subtle)] pb-4 text-xs">
            <div>
              <div className="text-[var(--text-secondary)]">Sociétés actives</div>
              <div className="mt-1 font-mono-tabular text-xl font-semibold text-[var(--text-primary)]">
                {companies.length}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">Licences actives</div>
              <div className="mt-1 font-mono-tabular text-xl font-semibold text-[var(--success)]">
                {activeLicensesCount}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">Comptes rattachés</div>
              <div className="mt-1 font-mono-tabular text-xl font-semibold text-[var(--text-primary)]">
                {totalSeats}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">Commandes en cours</div>
              <div className="mt-1 font-mono-tabular text-xl font-semibold text-[var(--accent-text)]">
                {openOrdersCount}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Société</th>
                  <th className="py-2 pr-3 font-medium">Formule</th>
                  <th className="py-2 pr-3 font-medium">Statut licence</th>
                  <th className="py-2 pr-3 text-right font-medium">Utilisateurs</th>
                  <th className="py-2 pr-3 text-right font-medium">Postes</th>
                  <th className="py-2 pr-3 text-right font-medium">Modules</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {companies.map((c) => {
                  const isCurrent = c.id === activeCompanyId;
                  const licStatus = c.license?.status;
                  return (
                    <tr key={c.id}>
                      <td className="py-3 pr-3">
                        <div className="font-medium text-[var(--text-primary)] whitespace-nowrap">
                          {c.name || c.id}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--text-muted)] font-mono-tabular whitespace-nowrap">
                          {c.id} · {c.currency} · {c.taxRegime}
                        </div>
                      </td>
                      <td className="py-3 pr-3 font-mono-tabular text-[var(--text-primary)] whitespace-nowrap">
                        {c.license?.planCode || 'Évaluation'}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <StatusText
                          label={
                            licStatus === 'ACTIVE'
                              ? `Active (${c.license!.expiresAt.slice(0, 10)})`
                              : licStatus === 'GRACE_PERIOD'
                              ? 'Période de grâce'
                              : licStatus === 'EXPIRED'
                              ? 'Expirée'
                              : 'Non licenciée'
                          }
                          tone={
                            licStatus === 'ACTIVE'
                              ? 'success'
                              : licStatus === 'GRACE_PERIOD'
                              ? 'warning'
                              : licStatus === 'EXPIRED'
                              ? 'danger'
                              : 'neutral'
                          }
                        />
                      </td>
                      <td className="py-3 pr-3 text-right font-mono-tabular text-[var(--text-primary)]">
                        {c.usersCount}
                      </td>
                      <td className="py-3 pr-3 text-right font-mono-tabular text-[var(--text-secondary)]">
                        {c.license ? `${c.activeDevicesCount} / ${c.license.maxDevices}` : `${c.activeDevicesCount} / ∞`}
                      </td>
                      <td className="py-3 pr-3 text-right font-mono-tabular text-[var(--text-secondary)]">
                        {c.enabledModulesCount} / 12
                      </td>
                      <td className="py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            title="Copier la commande CLI d’émission de licence Ed25519"
                            onClick={() => void handleCopyCliCommand(c.id, c.name || c.id, c.license?.planCode || 'PRO')}
                          >
                            {copiedId === c.id ? (
                              <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{copiedId === c.id ? 'Copié' : 'CLI licence'}</span>
                          </Button>
                          {isCurrent ? (
                            <span className="px-2.5 text-[11px] font-medium text-[var(--accent-text)]">
                              Active
                            </span>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              type="button"
                              disabled={switchingCompanyId === c.id}
                              onClick={() => void handleSwitchCompany(c.id)}
                            >
                              <span>{switchingCompanyId === c.id ? 'Bascule…' : 'Ouvrir'}</span>
                              <ArrowRight className="h-3.5 w-3.5" />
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
        </Panel>
      )}

      {/* Commercial Offers & Pricing Matrix */}
      <Panel className="p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
          <div className="flex items-start gap-3">
            <ShoppingBag className="h-5 w-5 text-[var(--accent-text)] mt-0.5 shrink-0" />
            <div>
              <h3 className="font-display text-base font-semibold">Offres commerciales &amp; tarification</h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Grille unifiée Web, Windows et Android avec remise annuelle de 20 %.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <FilterTabs<BillingCycle>
              items={[
                { key: 'MONTHLY', label: 'Mensuel' },
                { key: 'ANNUAL', label: 'Annuel (−20 %)' },
              ]}
              active={cycle}
              onChange={setCycle}
            />
            <select
              aria-label="Devise tarifaire"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CommercialCurrency)}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] font-mono-tabular"
            >
              {(Object.keys(COMMERCIAL_CURRENCY_LABELS) as CommercialCurrency[]).map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {COMMERCIAL_PLANS.map((plan) => {
            const monthlyEq = computeMonthlyEquivalentMajor(plan.code, cycle, currency);
            const totalBilled = computePlanTotalMajor(plan.code, cycle, currency);
            return (
              <div
                key={plan.code}
                className={`flex flex-col justify-between rounded-2xl border p-5 space-y-4 ${
                  plan.highlighted
                    ? 'border-[var(--accent-hover)]/60 bg-[var(--bg-panel-elevated)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-input)]/40'
                }`}
              >
                <div className="space-y-3">
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <h4 className="font-display text-base font-semibold text-[var(--text-primary)]">
                        {plan.name}
                      </h4>
                      {plan.highlighted && (
                        <span className="text-[11px] font-medium text-[var(--accent-text)]">
                          Recommandé
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">{plan.audience}</p>
                  </div>

                  <div className="border-y border-[var(--border-subtle)] py-3">
                    <div className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)] font-mono-tabular">
                      {monthlyEq === 0 ? 'Gratuit' : formatMajorCurrency(monthlyEq, currency)}
                      {monthlyEq > 0 && (
                        <span className="ml-1 text-xs font-normal text-[var(--text-secondary)]">
                          / mois HT
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--text-muted)] font-mono-tabular">
                      {plan.trialDays
                        ? `Durée : ${plan.trialDays} jours`
                        : cycle === 'ANNUAL'
                        ? `Facturé ${formatMajorCurrency(totalBilled, currency)} / an`
                        : 'Facturation mensuelle sans engagement'}
                    </p>
                  </div>

                  <dl className="space-y-1.5 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--text-secondary)]">Utilisateurs</dt>
                      <dd className="font-mono-tabular font-medium text-[var(--text-primary)]">
                        {plan.maxUsers}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--text-secondary)]">Postes autorisés</dt>
                      <dd className="font-mono-tabular font-medium text-[var(--text-primary)]">
                        {plan.maxDevices}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--text-secondary)]">Sociétés</dt>
                      <dd className="font-mono-tabular font-medium text-[var(--text-primary)]">
                        {plan.maxCompanies}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--text-secondary)]">Grâce hors-ligne</dt>
                      <dd className="font-mono-tabular font-medium text-[var(--text-primary)]">
                        {plan.graceDays} j
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--text-secondary)]">Plateformes</dt>
                      <dd className="text-[var(--text-primary)]">
                        {plan.platforms.map((p) => PLATFORM_LABELS[p]).join(' · ')}
                      </dd>
                    </div>
                  </dl>

                  <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    {plan.summary}
                  </p>
                </div>

                {canOrder && (
                  <Button
                    variant={plan.highlighted ? 'primary' : 'secondary'}
                    size="sm"
                    type="button"
                    className="w-full"
                    onClick={() => {
                      setOrderError('');
                      setOrderPlan(plan.code);
                    }}
                  >
                    {plan.code === 'TRIAL' ? 'Demander un essai' : 'Préparer une commande'}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </Panel>

      {/* B2B Revenue Simulator */}
      <Panel className="p-6 space-y-5">
        <div className="flex items-start gap-3 border-b border-[var(--border-subtle)] pb-4">
          <TrendingUp className="h-5 w-5 text-[var(--accent-text)] mt-0.5 shrink-0" />
          <div>
            <h3 className="font-display text-base font-semibold">Simulateur de revenus récurrents</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Estimez votre chiffre d’affaires mensuel (MRR) et annuel (ARR) selon votre objectif de clients par formule.
            </p>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-6 grid gap-4 sm:grid-cols-3">
            <Field label="Clients Standard">
              <input
                type="number"
                min={0}
                max={5000}
                value={simStandard}
                onChange={(e) => setSimStandard(Math.max(0, Number(e.target.value) || 0))}
                className={`${inputCls} font-mono-tabular`}
              />
            </Field>
            <Field label="Clients Pro">
              <input
                type="number"
                min={0}
                max={5000}
                value={simPro}
                onChange={(e) => setSimPro(Math.max(0, Number(e.target.value) || 0))}
                className={`${inputCls} font-mono-tabular`}
              />
            </Field>
            <Field label="Clients Entreprise">
              <input
                type="number"
                min={0}
                max={5000}
                value={simEnterprise}
                onChange={(e) => setSimEnterprise(Math.max(0, Number(e.target.value) || 0))}
                className={`${inputCls} font-mono-tabular`}
              />
            </Field>
          </div>

          <div className="lg:col-span-6 grid grid-cols-3 gap-4 border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)] pt-4 lg:pt-0 lg:pl-6 text-xs">
            <div>
              <div className="text-[var(--text-secondary)]">Clients payants</div>
              <div className="mt-1 font-mono-tabular text-2xl font-bold text-[var(--text-primary)]">
                {revenue.totalClients}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">MRR projeté</div>
              <div className="mt-1 font-mono-tabular text-xl font-bold text-[var(--accent-text)]">
                {formatMajorCurrency(revenue.mrrMajor, currency)}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">ARR projeté</div>
              <div className="mt-1 font-mono-tabular text-xl font-bold text-[var(--success)]">
                {formatMajorCurrency(revenue.arrMajor, currency)}
              </div>
              {revenue.annualSavingsGivenMajor > 0 && (
                <div className="mt-0.5 text-[11px] text-[var(--text-muted)] font-mono-tabular">
                  Remise −20 % : {formatMajorCurrency(revenue.annualSavingsGivenMajor, currency)} / an
                </div>
              )}
            </div>
          </div>
        </div>
      </Panel>

      {/* Commercial Orders History */}
      <Panel className="p-6 space-y-4">
        <div className="border-b border-[var(--border-subtle)] pb-4">
          <h3 className="font-display text-base font-semibold">Commandes &amp; demandes de licence</h3>
          <p className="text-xs text-[var(--text-secondary)]">
            {isOwner
              ? 'Suivi centralisé des demandes de toutes vos sociétés clientes.'
              : 'Historique des demandes d’activation et de renouvellement pour votre entreprise.'}
          </p>
        </div>

        {orders.length === 0 ? (
          <EmptyState
            title="Aucune commande enregistrée"
            description="Sélectionnez une formule ci-dessus pour créer un bon de commande de licence prêt à facturer."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Référence</th>
                  <th className="py-2 pr-3 font-medium">Société</th>
                  <th className="py-2 pr-3 font-medium">Formule</th>
                  <th className="py-2 pr-3 text-right font-medium">Montant HT</th>
                  <th className="py-2 pr-3 font-medium">Contact</th>
                  <th className="py-2 pr-3 font-medium">Statut</th>
                  {isOwner && <th className="py-2 text-right font-medium">Suivi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {orders.map((ord) => {
                  const meta = ORDER_STATUS_META[ord.status];
                  return (
                    <tr key={ord.id}>
                      <td className="py-2.5 pr-3 font-mono-tabular text-[var(--text-primary)] whitespace-nowrap">
                        {ord.id}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-primary)] whitespace-nowrap">
                        {ord.companyName}
                      </td>
                      <td className="py-2.5 pr-3 font-mono-tabular text-[var(--text-secondary)] whitespace-nowrap">
                        {ord.planCode} · {ord.billingCycle === 'ANNUAL' ? 'Annuel' : 'Mensuel'}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono-tabular font-medium text-[var(--text-primary)] whitespace-nowrap">
                        {formatMajorCurrency(ord.amountMinor / 100, ord.currency)}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-secondary)]">
                        <div className="whitespace-nowrap">{ord.contactName}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{ord.contactEmail}</div>
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <StatusText label={meta.label} tone={meta.tone} />
                      </td>
                      {isOwner && (
                        <td className="py-2.5 text-right whitespace-nowrap">
                          <select
                            aria-label={`Statut de la commande ${ord.id}`}
                            value={ord.status}
                            onChange={(e) =>
                              void handleUpdateOrderStatus(
                                ord.id,
                                e.target.value as CommercialOrderItem['status']
                              )
                            }
                            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)]"
                          >
                            <option value="REQUESTED">Demandée</option>
                            <option value="QUOTED">Devis envoyé</option>
                            <option value="FULFILLED">Activée</option>
                            <option value="CANCELLED">Annulée</option>
                          </select>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Multi-Platform Delivery Reference */}
      <Panel className="p-6 space-y-4">
        <div className="border-b border-[var(--border-subtle)] pb-4">
          <h3 className="font-display text-base font-semibold">Distribution client multi-plateformes</h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Le même serveur et la même base de comptes alimentent les trois supports vendus à vos clients.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3 text-xs">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/40 p-4 space-y-2">
            <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
              <Globe className="h-4 w-4 text-[var(--accent-text)]" />
              <span>Web &amp; PWA installable</span>
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              Compilation immédiate via <span className="font-mono-tabular text-[var(--text-primary)]">npm run build</span> puis déploiement HTTPS ou réseau local entreprise.
            </p>
          </div>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/40 p-4 space-y-2">
            <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
              <Laptop className="h-4 w-4 text-[var(--accent-text)]" />
              <span>Poste Windows (Tauri)</span>
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              Installeur NSIS généré depuis <span className="font-mono-tabular text-[var(--text-primary)]">src-tauri/</span> via <span className="font-mono-tabular text-[var(--text-primary)]">cargo tauri build</span> ou le workflow GitHub Actions Windows.
            </p>
          </div>
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/40 p-4 space-y-2">
            <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
              <Smartphone className="h-4 w-4 text-[var(--accent-text)]" />
              <span>Application Android (APK)</span>
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              APK généré depuis <span className="font-mono-tabular text-[var(--text-primary)]">android/</span> via <span className="font-mono-tabular text-[var(--text-primary)]">./gradlew assembleRelease</span> avec file hors-ligne et appareil photo.
            </p>
          </div>
        </div>
      </Panel>

      {/* Create Client Company Modal */}
      <Modal
        open={createOpen}
        title="Créer une nouvelle société cliente"
        onClose={() => !creating && setCreateOpen(false)}
        wide
      >
        <form onSubmit={handleCreateCompany} className="space-y-4">
          {createFormError && (
            <div role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-2.5 text-xs text-[var(--danger)]">
              {createFormError}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Raison sociale">
              <input
                required
                className={inputCls}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ex. SARL Peinture Atlas"
              />
            </Field>
            <Field label="Forme juridique">
              <input
                className={inputCls}
                value={newLegalForm}
                onChange={(e) => setNewLegalForm(e.target.value)}
                placeholder="SARL, EURL, SPA…"
              />
            </Field>
            <Field label="Régime fiscal">
              <select
                className={inputCls}
                value={newTaxRegime}
                onChange={(e) => setNewTaxRegime(e.target.value as 'REEL_TVA' | 'IFU' | 'EXEMPT')}
              >
                <option value="REEL_TVA">Régime réel avec TVA</option>
                <option value="IFU">Impôt forfaitaire unique (IFU)</option>
                <option value="EXEMPT">Exonéré de TVA</option>
              </select>
            </Field>
            <Field label="Devise principale">
              <select
                className={`${inputCls} font-mono-tabular`}
                value={newCurrency}
                onChange={(e) => setNewCurrency(e.target.value as 'DZD' | 'EUR' | 'USD' | 'MAD' | 'TND')}
              >
                <option value="DZD">DZD — Dinar algérien</option>
                <option value="EUR">EUR — Euro</option>
                <option value="USD">USD — Dollar US</option>
                <option value="MAD">MAD — Dirham marocain</option>
                <option value="TND">TND — Dinar tunisien</option>
              </select>
            </Field>
            <Field label="TVA par défaut (%)">
              <input
                type="number"
                min={0}
                max={50}
                step="0.5"
                className={`${inputCls} font-mono-tabular`}
                value={newTvaPct}
                onChange={(e) => setNewTvaPct(e.target.value)}
              />
            </Field>
            <Field label="E-mail officiel">
              <input
                type="email"
                className={inputCls}
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="direction@client.dz"
              />
            </Field>
            <Field label="Téléphone">
              <input
                className={`${inputCls} font-mono-tabular`}
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
              />
            </Field>
            <Field label="NIF / RC">
              <div className="grid grid-cols-2 gap-2">
                <input
                  className={`${inputCls} font-mono-tabular`}
                  value={newNif}
                  onChange={(e) => setNewNif(e.target.value)}
                  placeholder="NIF"
                />
                <input
                  className={`${inputCls} font-mono-tabular`}
                  value={newRc}
                  onChange={(e) => setNewRc(e.target.value)}
                  placeholder="RC"
                />
              </div>
            </Field>
            <Field label="Préfixe factures">
              <input
                className={`${inputCls} font-mono-tabular uppercase`}
                maxLength={10}
                value={newInvoicePrefix}
                onChange={(e) => setNewInvoicePrefix(e.target.value.toUpperCase())}
              />
            </Field>
            <Field label="Préfixe devis">
              <input
                className={`${inputCls} font-mono-tabular uppercase`}
                maxLength={10}
                value={newQuotePrefix}
                onChange={(e) => setNewQuotePrefix(e.target.value.toUpperCase())}
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" type="button" disabled={creating} onClick={() => setCreateOpen(false)}>
              Annuler
            </Button>
            <Button variant="primary" type="submit" disabled={creating}>
              {creating ? 'Création…' : 'Créer la société'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Commercial Order Modal */}
      <Modal
        open={Boolean(orderPlan)}
        title={`Commande de licence — ${orderPlan ? COMMERCIAL_PLANS.find((p) => p.code === orderPlan)?.name : ''}`}
        onClose={() => !submittingOrder && setOrderPlan(null)}
      >
        {orderPlan && (
          <form onSubmit={handleSubmitOrder} className="space-y-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/50 p-3.5 text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">
                Facturation {cycle === 'ANNUAL' ? 'annuelle (−20 %)' : 'mensuelle'}
              </span>
              <span className="font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">
                {computePlanTotalMajor(orderPlan, cycle, currency) === 0
                  ? 'Gratuit (14 jours)'
                  : `${formatMajorCurrency(computePlanTotalMajor(orderPlan, cycle, currency), currency)} HT`}
              </span>
            </div>

            {orderError && (
              <div role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-2.5 text-xs text-[var(--danger)]">
                {orderError}
              </div>
            )}

            <Field label="Nom du contact">
              <input
                required
                className={inputCls}
                value={orderContactName}
                onChange={(e) => setOrderContactName(e.target.value)}
                placeholder="Ex. Karim Mansouri"
              />
            </Field>
            <Field label="Adresse e-mail de facturation">
              <input
                required
                type="email"
                className={inputCls}
                value={orderContactEmail}
                onChange={(e) => setOrderContactEmail(e.target.value)}
                placeholder="direction@entreprise.dz"
              />
            </Field>
            <Field label="Téléphone (optionnel)">
              <input
                className={`${inputCls} font-mono-tabular`}
                value={orderContactPhone}
                onChange={(e) => setOrderContactPhone(e.target.value)}
              />
            </Field>
            <Field label="Précisions / besoins spécifiques (optionnel)">
              <textarea
                rows={2}
                className={inputCls}
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="Ex. Installation Windows sur 4 postes + 6 tablettes Android."
              />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" type="button" disabled={submittingOrder} onClick={() => setOrderPlan(null)}>
                Annuler
              </Button>
              <Button variant="primary" type="submit" disabled={submittingOrder}>
                {submittingOrder ? 'Enregistrement…' : 'Enregistrer la demande'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
