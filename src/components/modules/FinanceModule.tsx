import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, CreditCard, Download, Printer, Receipt, Paperclip, ArrowRightLeft, Briefcase, Search } from 'lucide-react';
import { apiRequest, downloadCsv } from '../../api/client';
import { matchesSearch, sortItems } from '../../domain/collectionTools';
import { computeInvoiceTotals, computeLineAmounts, formatMoney } from '../../domain/finance';
import { INVOICE_STATUS_LABELS } from '../../i18n/strings';
import { hasPermission } from '../../domain/rbac';
import type { BankAccount, Expense, Invoice, LanguageCode, Partner, Payment, Project, RoleKey } from '../../types/domain';
import { EntityDocumentsDrawer } from '../EntityDocumentsDrawer';
import { AccountingTab } from './AccountingTab';
import { ReconciliationTab } from './ReconciliationTab';
import { SupplierPayablesTab } from './SupplierPayablesTab';
import { TaxG50Tab } from './TaxG50Tab';
import {
  Button,
  ConfirmDeleteModal,
  CurrencyText,
  Field,
  LoadingRows,
  MetricTile,
  Modal,
  Panel,
  SectionHeader,
  StatusText,
  inputCls,
} from '../ui/Primitives';

interface FinanceSummary {
  invoices: Invoice[];
  payments: Payment[];
  expenses: Expense[];
  accounts: BankAccount[];
}

export type FinanceTabKey = 'invoices' | 'payments' | 'expenses' | 'suppliers' | 'accounts' | 'reconciliation' | 'accounting' | 'tax';

export function FinanceModule({
  role,
  lang,
  initialTab,
  openCreateTrigger,
  onClearTrigger,
}: {
  role: RoleKey;
  lang: LanguageCode;
  initialTab?: FinanceTabKey;
  openCreateTrigger?: boolean;
  onClearTrigger?: () => void;
}) {
  const [data, setData] = useState<FinanceSummary | null>(null);
  const [customers, setCustomers] = useState<Partner[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tab, setTab] = useState<FinanceTabKey>(initialTab || 'invoices');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [invoiceQuery, setInvoiceQuery] = useState('');
  const [invTypeFilter, setInvTypeFilter] = useState<'ALL' | 'INVOICE' | 'QUOTE'>('ALL');
  const [invStatusFilter, setInvStatusFilter] = useState<'ALL' | Invoice['status']>('ALL');
  const [invSort, setInvSort] = useState<'date' | 'amount' | 'due'>('date');

  const [invModalOpen, setInvModalOpen] = useState(false);
  const [invType, setInvType] = useState<'INVOICE' | 'QUOTE'>('INVOICE');
  const [invCustomerId, setInvCustomerId] = useState('');
  const [invProjectId, setInvProjectId] = useState('');
  const [invDueDate, setInvDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  });
  const [lines, setLines] = useState([
    { description: '', quantity: 1, unit: 'm²', unitPriceDzd: 0, tvaRateBps: -1 },
  ]);

  const [payModal, setPayModal] = useState<Invoice | null>(null);
  const [payAmountDzd, setPayAmountDzd] = useState('');
  const [payMethod, setPayMethod] = useState<'BANK_TRANSFER' | 'CHECK' | 'CASH' | 'CARD'>('BANK_TRANSFER');
  const [payAccountId, setPayAccountId] = useState('');
  const [payRef, setPayRef] = useState('');

  const [expModalOpen, setExpModalOpen] = useState(false);
  const [expCategory, setExpCategory] = useState('Matières premières');
  const [expDesc, setExpDesc] = useState('');
  const [expProjectId, setExpProjectId] = useState('');
  const [expAmountHtDzd, setExpAmountHtDzd] = useState('');
  const [expTvaBps, setExpTvaBps] = useState('');
  const [expDate, setExpDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [accModalOpen, setAccModalOpen] = useState(false);
  const [accName, setAccName] = useState('');
  const [accKind, setAccKind] = useState<'BANK' | 'CASH'>('BANK');
  const [accIban, setAccIban] = useState('');
  const [accBalanceDzd, setAccBalanceDzd] = useState('0');

  const [notice, setNotice] = useState<string | null>(null);
  const [printInvoice, setPrintInvoice] = useState<Invoice | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'invoice' | 'expense' | 'account'; id: string; label: string } | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [docsInvoice, setDocsInvoice] = useState<Invoice | null>(null);
  const [convertingId, setConvertingId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [fin, partners, prjs] = await Promise.all([
        apiRequest<FinanceSummary>('/api/finance/summary'),
        apiRequest<Partner[]>('/api/partners'),
        apiRequest<Project[]>('/api/projects'),
      ]);
      setData(fin);
      const custs = partners.filter((p) => p.kind === 'CUSTOMER');
      setCustomers(custs);
      setProjects(prjs);
      if (custs[0] && !invCustomerId) setInvCustomerId(custs[0].id);
      if (fin.accounts[0] && !payAccountId) setPayAccountId(fin.accounts[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement finance.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (openCreateTrigger && hasPermission(role, 'finance', 'create')) {
      setInvModalOpen(true);
      onClearTrigger?.();
    }
  }, [openCreateTrigger]);

  const previewTotals = computeInvoiceTotals(
    lines.map((l) => ({
      description: l.description || 'Ligne',
      quantity: Math.max(0, Number(l.quantity) || 0),
      unit: l.unit,
      unitPriceMinor: Math.round(Math.max(0, Number(l.unitPriceDzd) || 0) * 100),
      tvaRateBps: Math.max(0, Number(l.tvaRateBps)),
    }))
  );

  async function handleCreateInvoice(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (lines.some((line) => line.tvaRateBps < 0 || line.tvaRateBps > 10000)) {
      setError('Veuillez saisir un taux TVA explicite pour chaque ligne (0 à 100 %).');
      return;
    }
    try {
      await apiRequest('/api/finance/invoices', {
        method: 'POST',
        body: JSON.stringify({
          type: invType,
          customerId: invCustomerId,
          projectId: invProjectId || null,
          issueDate: new Date().toISOString().slice(0, 10),
          dueDate: invDueDate,
          lines: lines.map((l) => ({
            description: l.description,
            quantity: Number(l.quantity),
            unit: l.unit,
            unitPriceMinor: Math.round(Number(l.unitPriceDzd) * 100),
            tvaRateBps: Number(l.tvaRateBps),
          })),
        }),
      });
      setInvModalOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création pièce.');
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payModal) return;
    setError(null);
    try {
      await apiRequest('/api/finance/payments', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: payModal.id,
          amountMinor: Math.round(Number(payAmountDzd) * 100),
          paymentDate: new Date().toISOString().slice(0, 10),
          method: payMethod,
          accountId: payAccountId,
          reference: payRef,
        }),
      });
      setPayModal(null);
      setPayAmountDzd('');
      setPayRef('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur enregistrement paiement.');
    }
  }

  async function handleCreateExpense(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (expTvaBps.trim() === '' || !Number.isFinite(Number(expTvaBps)) || Number(expTvaBps) < 0 || Number(expTvaBps) > 100) {
      setError('Veuillez saisir un taux TVA explicite entre 0 et 100 %.');
      return;
    }
    try {
      const res = await apiRequest<{ reference: string }>('/api/finance/expenses', {
        method: 'POST',
        body: JSON.stringify({
          category: expCategory,
          description: expDesc,
          projectId: expProjectId || null,
          amountHtMinor: Math.round(Number(expAmountHtDzd) * 100),
          tvaRateBps: Math.round(Number(expTvaBps) * 100),
          expenseDate: expDate,
        }),
      });
      setExpModalOpen(false);
      setExpDesc('');
      setExpAmountHtDzd('');
      setTab('expenses');
      setNotice(`Dépense ${res.reference} enregistrée. Une demande d’approbation a été créée automatiquement.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création dépense.');
    }
  }

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/finance/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: accName.trim(),
          kind: accKind,
          iban: accIban.trim(),
          currency: 'DZD',
          balanceMinor: Math.max(0, Math.round((Number(accBalanceDzd) || 0) * 100)),
        }),
      });
      setAccModalOpen(false);
      setAccName('');
      setAccIban('');
      setAccBalanceDzd('0');
      setNotice('Compte ajouté avec succès.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création compte.');
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      const path =
        deleteTarget.kind === 'invoice'
          ? `/api/finance/invoices/${deleteTarget.id}`
          : deleteTarget.kind === 'expense'
          ? `/api/finance/expenses/${deleteTarget.id}`
          : `/api/finance/accounts/${deleteTarget.id}`;
      await apiRequest(path, { method: 'DELETE' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleConvertQuote(inv: Invoice, target: 'INVOICE' | 'PROJECT') {
    setConvertingId(`${inv.id}-${target}`);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        target: 'INVOICE' | 'PROJECT';
        number?: string;
        reference?: string;
        surfaceM2?: number;
        lineCount?: number;
        confirmationItems?: string[];
      }>(`/api/finance/invoices/${inv.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({ target }),
      });
      if (res.target === 'INVOICE') {
        setNotice(`Devis ${inv.number} converti en facture ${res.number}.`);
      } else {
        const itemsText =
          res.confirmationItems && res.confirmationItems.length > 0
            ? ` À confirmer : ${res.confirmationItems.join(', ')}.`
            : '';
        setNotice(
          `Devis ${inv.number} converti en chantier brouillon ${res.reference} (${res.lineCount ?? 0} ligne(s), surface déduite : ${res.surfaceM2 ?? 0} m²).${itemsText}`
        );
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de convertir ce devis.');
    } finally {
      setConvertingId(null);
    }
  }

  const visibleInvoices = useMemo(() => {
    const base = (data?.invoices ?? []).filter((inv) => {
      if (invTypeFilter !== 'ALL' && inv.type !== invTypeFilter) return false;
      if (invStatusFilter !== 'ALL' && inv.status !== invStatusFilter) return false;
      return matchesSearch([inv.number, inv.customerName, inv.projectName, inv.notes], invoiceQuery);
    });
    if (invSort === 'amount') return sortItems(base, (inv) => inv.totalTtcMinor, 'desc');
    if (invSort === 'due') return sortItems(base, (inv) => inv.dueDate || '9999-12-31', 'asc');
    return sortItems(base, (inv) => inv.issueDate, 'desc');
  }, [data?.invoices, invoiceQuery, invTypeFilter, invStatusFilter, invSort]);

  if (loading || !data) return <LoadingRows count={6} />;

  const totalBilled = data.invoices
    .filter((i) => i.type === 'INVOICE' && i.status !== 'CANCELLED')
    .reduce((s, i) => s + i.totalTtcMinor, 0);
  const totalPaid = data.invoices
    .filter((i) => i.type === 'INVOICE')
    .reduce((s, i) => s + i.paidMinor, 0);
  const totalCash = data.accounts.reduce((s, a) => s + a.balanceMinor, 0);
  const totalExpenses = data.expenses.reduce((s, e) => s + e.amountTtcMinor, 0);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Finance & Facturation"
        subtitle="Gestion interne HT, TVA et TTC en unités entières exactes (centimes de dinar). Distincte des obligations comptables légales."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                if (tab === 'expenses') {
                  downloadCsv(
                    'revetement_depenses.csv',
                    ['Référence', 'Date', 'Catégorie', 'Description', 'HT (DA)', 'TVA (DA)', 'TTC (DA)', 'Statut'],
                    data.expenses.map((e) => [
                      e.reference,
                      e.expenseDate,
                      e.category,
                      e.description,
                      (e.amountHtMinor / 100).toFixed(2),
                      (e.amountTvaMinor / 100).toFixed(2),
                      (e.amountTtcMinor / 100).toFixed(2),
                      e.status,
                    ])
                  );
                } else {
                  downloadCsv(
                    'revetement_factures.csv',
                    ['Numéro', 'Type', 'Client', 'Échéance', 'HT (DA)', 'TVA (DA)', 'TTC (DA)', 'Payé (DA)', 'Statut'],
                    data.invoices.map((i) => [
                      i.number,
                      i.type === 'QUOTE' ? 'Devis' : 'Facture',
                      i.customerName,
                      i.dueDate,
                      (i.totalHtMinor / 100).toFixed(2),
                      (i.totalTvaMinor / 100).toFixed(2),
                      (i.totalTtcMinor / 100).toFixed(2),
                      (i.paidMinor / 100).toFixed(2),
                      i.status,
                    ])
                  );
                }
              }}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
            {hasPermission(role, 'finance', 'create') && (
              <>
                <Button variant="secondary" size="sm" onClick={() => setExpModalOpen(true)}>
                  <Receipt className="h-3.5 w-3.5" />
                  <span>Nouvelle dépense</span>
                </Button>
                <Button variant="primary" size="sm" onClick={() => setInvModalOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>Devis / facture</span>
                </Button>
              </>
            )}
          </div>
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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile label="Facturé TTC" value={formatMoney(totalBilled)} />
        <MetricTile label="Encaissé" value={formatMoney(totalPaid)} tone="success" />
        <MetricTile label="Reste à recouvrer" value={formatMoney(Math.max(0, totalBilled - totalPaid))} tone="warning" />
        <MetricTile label="Trésorerie globale" value={formatMoney(totalCash)} meta={`Dépenses : ${formatMoney(totalExpenses)}`} tone="accent" />
      </div>

      <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-nav)] p-1 w-fit max-w-full">
        {[
          { k: 'invoices', l: 'Devis & Factures' },
          { k: 'payments', l: 'Paiements' },
          { k: 'expenses', l: 'Dépenses' },
          { k: 'suppliers', l: 'Fournisseurs' },
          { k: 'accounts', l: 'Banques & Caisses' },
          { k: 'reconciliation', l: 'Rapprochement & Flux' },
          { k: 'accounting', l: 'Comptabilité SCF' },
          { k: 'tax', l: 'Fiscalité DZ / G50' },
        ].map((t) => (
          <button
            key={t.k}
            type="button"
            onClick={() => setTab(t.k as typeof tab)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
              tab === t.k ? 'bg-[var(--bg-panel-elevated)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
            }`}
          >
            {t.l}
          </button>
        ))}
      </div>

      {tab === 'invoices' && (
        <div className="space-y-3">
          <Panel className="p-3.5 grid gap-3 md:grid-cols-12 items-center">
            <label className="relative block md:col-span-5">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                aria-label="Rechercher une facture ou un devis"
                value={invoiceQuery}
                onChange={(e) => setInvoiceQuery(e.target.value)}
                placeholder="Numéro, client, chantier…"
                className={`pl-9 ${inputCls}`}
              />
            </label>
            <div className="md:col-span-2">
              <select
                aria-label="Filtrer par type de pièce"
                value={invTypeFilter}
                onChange={(e) => setInvTypeFilter(e.target.value as 'ALL' | 'INVOICE' | 'QUOTE')}
                className={inputCls}
              >
                <option value="ALL">Tout</option>
                <option value="INVOICE">Factures</option>
                <option value="QUOTE">Devis</option>
              </select>
            </div>
            <div className="md:col-span-3">
              <select
                aria-label="Filtrer par statut"
                value={invStatusFilter}
                onChange={(e) => setInvStatusFilter(e.target.value as 'ALL' | Invoice['status'])}
                className={inputCls}
              >
                <option value="ALL">Tous statuts</option>
                <option value="DRAFT">Brouillon</option>
                <option value="SENT">Envoyée</option>
                <option value="PARTIAL">Partielle</option>
                <option value="PAID">Payée</option>
                <option value="OVERDUE">En retard</option>
                <option value="CANCELLED">Annulée</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <select
                aria-label="Trier les pièces"
                value={invSort}
                onChange={(e) => setInvSort(e.target.value as 'date' | 'amount' | 'due')}
                className={inputCls}
              >
                <option value="date">Date récente</option>
                <option value="amount">Montant TTC</option>
                <option value="due">Échéance proche</option>
              </select>
            </div>
          </Panel>
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Pièce</th>
                <th className="px-4 py-3 font-medium">Client</th>
                <th className="px-4 py-3 font-medium">Statut</th>
                <th className="px-4 py-3 font-medium text-right">HT</th>
                <th className="px-4 py-3 font-medium text-right">TVA</th>
                <th className="px-4 py-3 font-medium text-right">TTC</th>
                <th className="px-5 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {visibleInvoices.map((inv) => {
                const remaining = inv.totalTtcMinor - inv.paidMinor;
                const tone =
                  inv.status === 'PAID'
                    ? 'success'
                    : inv.status === 'OVERDUE'
                    ? 'danger'
                    : inv.status === 'PARTIAL'
                    ? 'warning'
                    : 'accent';
                return (
                  <tr key={inv.id} className="hover:bg-[var(--bg-panel-elevated)]/40">
                    <td className="px-5 py-3.5">
                      <p className="font-mono-tabular font-medium text-[var(--text-primary)]">{inv.number}</p>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {inv.type === 'QUOTE' ? 'Devis' : 'Facture'} · Échéance {inv.dueDate}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-xs">
                      <p className="text-[var(--text-primary)]">{inv.customerName}</p>
                      <p className="text-[var(--text-secondary)]">{inv.projectName || '—'}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusText label={INVOICE_STATUS_LABELS[lang][inv.status]} tone={tone} />
                    </td>
                    <td className="px-4 py-3.5 text-right text-xs"><CurrencyText minorUnits={inv.totalHtMinor} /></td>
                    <td className="px-4 py-3.5 text-right text-xs text-[var(--text-secondary)]"><CurrencyText minorUnits={inv.totalTvaMinor} /></td>
                    <td className="px-4 py-3.5 text-right text-xs font-semibold"><CurrencyText minorUnits={inv.totalTtcMinor} /></td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {hasPermission(role, 'documents', 'view') && (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Documents ${inv.number}`}
                            onClick={() => setDocsInvoice(inv)}
                          >
                            <Paperclip className="h-3.5 w-3.5" />
                            <span className="hidden xl:inline">Docs</span>
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Imprimer ${inv.number}`}
                          onClick={() => setPrintInvoice(inv)}
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span className="hidden xl:inline">Imprimer</span>
                        </Button>
                        {inv.type === 'QUOTE' &&
                          inv.status !== 'CONVERTED' &&
                          inv.status !== 'CANCELLED' &&
                          hasPermission(role, 'finance', 'create') && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={convertingId !== null}
                                onClick={() => handleConvertQuote(inv, 'INVOICE')}
                              >
                                <ArrowRightLeft className="h-3.5 w-3.5" />
                                <span>{convertingId === `${inv.id}-INVOICE` ? 'Conversion…' : 'Facturer'}</span>
                              </Button>
                              {hasPermission(role, 'projects', 'create') && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={convertingId !== null}
                                  aria-label={`Créer un chantier depuis ${inv.number}`}
                                  onClick={() => handleConvertQuote(inv, 'PROJECT')}
                                >
                                  <Briefcase className="h-3.5 w-3.5" />
                                  <span className="hidden xl:inline">Chantier</span>
                                </Button>
                              )}
                            </>
                          )}
                        {inv.type === 'INVOICE' && remaining > 0 && inv.status !== 'CANCELLED' && hasPermission(role, 'finance', 'create') && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setPayModal(inv);
                              setPayAmountDzd(String((remaining / 100).toFixed(2)));
                            }}
                          >
                            <CreditCard className="h-3.5 w-3.5" />
                            <span>Encaisser</span>
                          </Button>
                        )}
                        {hasPermission(role, 'finance', 'delete') &&
                          inv.paidMinor === 0 &&
                          inv.status !== 'PAID' &&
                          inv.status !== 'PARTIAL' &&
                          inv.status !== 'CANCELLED' &&
                          inv.status !== 'CONVERTED' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                            aria-label={`Supprimer ${inv.number}`}
                            onClick={() => {
                              setDeleteError('');
                              setDeleteTarget({ kind: 'invoice', id: inv.id, label: inv.number });
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Supprimer</span>
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {visibleInvoices.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-xs text-[var(--text-secondary)]">
                    {data.invoices.length === 0
                      ? 'Aucune pièce enregistrée. Cliquez sur « Devis / facture » pour commencer.'
                      : 'Aucune pièce ne correspond à votre recherche ou à vos filtres.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Panel>
        </div>
      )}

      {tab === 'payments' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Facture</th>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Mode</th>
                <th className="px-4 py-3 font-medium">Référence</th>
                <th className="px-5 py-3 font-medium text-right">Montant</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.payments.map((p) => (
                <tr key={p.id}>
                  <td className="px-5 py-3 font-mono-tabular">{p.invoiceNumber}</td>
                  <td className="px-4 py-3 text-xs font-mono-tabular">{p.paymentDate}</td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{p.method}</td>
                  <td className="px-4 py-3 text-xs">{p.reference || '—'}</td>
                  <td className="px-5 py-3 text-right text-xs font-semibold text-[var(--success)]">
                    <CurrencyText minorUnits={p.amountMinor} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      {tab === 'expenses' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Référence</th>
                <th className="px-4 py-3 font-medium">Description</th>
                <th className="px-4 py-3 font-medium">Catégorie</th>
                <th className="px-4 py-3 font-medium text-right">HT</th>
                <th className="px-5 py-3 font-medium text-right">TTC</th>
                {hasPermission(role, 'finance', 'delete') && (
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.expenses.map((e) => (
                <tr key={e.id}>
                  <td className="px-5 py-3 font-mono-tabular text-xs">{e.reference}</td>
                  <td className="px-4 py-3 text-sm">{e.description}</td>
                  <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{e.category}</td>
                  <td className="px-4 py-3 text-right text-xs"><CurrencyText minorUnits={e.amountHtMinor} /></td>
                  <td className="px-5 py-3 text-right text-xs font-semibold"><CurrencyText minorUnits={e.amountTtcMinor} /></td>
                  {hasPermission(role, 'finance', 'delete') && (
                    <td className="px-4 py-3 text-right">
                      {e.status !== 'APPROVED' && e.status !== 'PAID' ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                          aria-label={`Supprimer ${e.reference}`}
                          onClick={() => {
                            setDeleteError('');
                            setDeleteTarget({ kind: 'expense', id: e.id, label: `${e.reference} — ${e.description}` });
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Supprimer</span>
                        </Button>
                      ) : (
                        <span className="text-[11px] text-[var(--text-muted)]">Verrouillée ({e.status})</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      {tab === 'accounts' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-[var(--text-secondary)]">
              Configurez vos comptes bancaires et caisses pour enregistrer vos encaissements réels.
            </p>
            {hasPermission(role, 'finance', 'create') && (
              <Button variant="primary" size="sm" onClick={() => setAccModalOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                <span>Nouveau compte</span>
              </Button>
            )}
          </div>
          {data.accounts.length === 0 ? (
            <Panel className="p-8 text-center space-y-2">
              <p className="text-sm font-medium text-[var(--text-primary)]">Aucun compte bancaire ou caisse enregistré.</p>
              <p className="text-xs text-[var(--text-secondary)]">
                Ajoutez votre premier compte (banque ou caisse) pour pouvoir enregistrer des règlements clients.
              </p>
            </Panel>
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              {data.accounts.map((a) => (
                <Panel key={a.id} className="p-5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs text-[var(--text-secondary)]">{a.kind === 'BANK' ? 'Compte bancaire' : 'Caisse'}</p>
                    {hasPermission(role, 'finance', 'delete') && (
                      <button
                        type="button"
                        title="Supprimer le compte"
                        onClick={() => {
                          setDeleteError('');
                          setDeleteTarget({ kind: 'account', id: a.id, label: a.name });
                        }}
                        className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="font-display text-base font-semibold text-[var(--text-primary)]">{a.name}</p>
                  <p className="font-mono-tabular text-xs text-[var(--text-muted)]">{a.iban || '—'}</p>
                  <CurrencyText minorUnits={a.balanceMinor} className="block pt-2 text-xl font-semibold text-[var(--accent-text)]" />
                </Panel>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'suppliers' && <SupplierPayablesTab role={role} accounts={data.accounts} onMutated={load} />}
      {tab === 'reconciliation' && <ReconciliationTab role={role} />}
      {tab === 'accounting' && <AccountingTab role={role} />}
      {tab === 'tax' && <TaxG50Tab role={role} />}

      {/* New Invoice / Quote Modal */}
      <Modal open={invModalOpen} title="Nouvelle pièce (calcul HT / TVA / TTC serveur)" onClose={() => setInvModalOpen(false)} wide>
        <form onSubmit={handleCreateInvoice} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Type">
              <select value={invType} onChange={(e) => setInvType(e.target.value as 'INVOICE' | 'QUOTE')} className={inputCls}>
                <option value="INVOICE">Facture</option>
                <option value="QUOTE">Devis</option>
              </select>
            </Field>
            <Field label="Client">
              <select required value={invCustomerId} onChange={(e) => setInvCustomerId(e.target.value)} className={inputCls}>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Chantier lié">
              <select value={invProjectId} onChange={(e) => setInvProjectId(e.target.value)} className={inputCls}>
                <option value="">Aucun</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.reference} — {p.name}</option>)}
              </select>
            </Field>
            <Field label="Échéance">
              <input type="date" required value={invDueDate} onChange={(e) => setInvDueDate(e.target.value)} className={inputCls} />
            </Field>
          </div>

          <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
            {lines.map((line, idx) => (
              <div key={idx} className="grid gap-2 sm:grid-cols-12 items-end">
                <div className="sm:col-span-5">
                  <Field label={idx === 0 ? 'Désignation' : ''}>
                    <input
                      required
                      value={line.description}
                      onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, description: e.target.value } : l)))}
                      className={inputCls}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field label={idx === 0 ? 'Qté' : ''}>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={line.quantity}
                      onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, quantity: Number(e.target.value) } : l)))}
                      className={inputCls}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field label={idx === 0 ? 'PU HT (DA)' : ''}>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={line.unitPriceDzd}
                      onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, unitPriceDzd: Number(e.target.value) } : l)))}
                      className={inputCls}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field label={idx === 0 ? 'TVA' : ''}>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      required
                      placeholder="Taux %"
                      value={line.tvaRateBps < 0 ? '' : String(line.tvaRateBps / 100)}
                      onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, tvaRateBps: e.target.value === '' ? -1 : Math.round(Number(e.target.value) * 100) } : l)))}
                      className={inputCls}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-1">
                  {lines.length > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Supprimer la ligne"
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-4 w-4 text-[var(--danger)]" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                setLines((prev) => [...prev, { description: '', quantity: 1, unit: 'u', unitPriceDzd: 0, tvaRateBps: -1 }])
              }
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Ajouter une ligne</span>
            </Button>
          </div>

          <div className="rounded-xl bg-[var(--bg-panel)] p-4 flex flex-wrap items-center justify-end gap-6 text-sm">
            <span>HT : <CurrencyText minorUnits={previewTotals.totalHtMinor} className="font-semibold" /></span>
            <span>TVA : <CurrencyText minorUnits={previewTotals.totalTvaMinor} className="font-semibold text-[var(--text-secondary)]" /></span>
            <span>TTC : <CurrencyText minorUnits={previewTotals.totalTtcMinor} className="font-semibold text-[var(--accent-text)] text-base" /></span>
          </div>

          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setInvModalOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary">Enregistrer la pièce</Button>
          </div>
        </form>
      </Modal>

      {/* Record Payment Modal */}
      <Modal open={Boolean(payModal)} title={`Encaisser ${payModal?.number || ''}`} onClose={() => setPayModal(null)}>
        {payModal && (
          <form onSubmit={handleRecordPayment} className="space-y-4">
            <p className="text-xs text-[var(--text-secondary)]">
              Solde restant dû :{' '}
              <CurrencyText minorUnits={payModal.totalTtcMinor - payModal.paidMinor} className="font-semibold text-[var(--text-primary)]" />
            </p>
            <Field label="Montant encaissé (DA)">
              <input type="number" step="0.01" min="0.01" required value={payAmountDzd} onChange={(e) => setPayAmountDzd(e.target.value)} className={inputCls} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Mode de règlement">
                <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)} className={inputCls}>
                  <option value="BANK_TRANSFER">Virement bancaire</option>
                  <option value="CHECK">Chèque</option>
                  <option value="CASH">Espèces</option>
                  <option value="CARD">Carte</option>
                </select>
              </Field>
              <Field label="Compte / Caisse">
                <select required value={payAccountId} onChange={(e) => setPayAccountId(e.target.value)} className={inputCls}>
                  {data.accounts.length === 0 ? (
                    <option value="">Aucun compte — créez-en un dans Banques &amp; Caisses</option>
                  ) : (
                    data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)
                  )}
                </select>
              </Field>
            </div>
            <Field label="Référence de virement / chèque">
              <input value={payRef} onChange={(e) => setPayRef(e.target.value)} className={inputCls} />
            </Field>
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="ghost" onClick={() => setPayModal(null)}>Annuler</Button>
              <Button type="submit" variant="primary" disabled={data.accounts.length === 0}>Valider l’encaissement</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* New Bank / Cash Account Modal */}
      <Modal open={accModalOpen} title="Nouveau compte bancaire ou caisse" onClose={() => setAccModalOpen(false)}>
        <form onSubmit={handleCreateAccount} className="space-y-4">
          <Field label="Libellé du compte">
            <input required value={accName} onChange={(e) => setAccName(e.target.value)} className={inputCls} placeholder="Ex. Compte courant BEA ou Caisse principale" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Type">
              <select value={accKind} onChange={(e) => setAccKind(e.target.value as 'BANK' | 'CASH')} className={inputCls}>
                <option value="BANK">Compte bancaire</option>
                <option value="CASH">Caisse espèces</option>
              </select>
            </Field>
            <Field label="Solde d’ouverture (DA)">
              <input type="number" step="0.01" min="0" value={accBalanceDzd} onChange={(e) => setAccBalanceDzd(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <Field label="RIB / IBAN (optionnel)">
            <input value={accIban} onChange={(e) => setAccIban(e.target.value)} className={inputCls} />
          </Field>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setAccModalOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary">Enregistrer le compte</Button>
          </div>
        </form>
      </Modal>

      {/* New Expense Modal */}
      <Modal open={expModalOpen} title="Nouvelle dépense interne (approbation automatique)" onClose={() => setExpModalOpen(false)}>
        <form onSubmit={handleCreateExpense} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Catégorie">
              <select value={expCategory} onChange={(e) => setExpCategory(e.target.value)} className={inputCls}>
                <option value="Matières premières">Matières premières</option>
                <option value="Transport & Carburant">Transport &amp; Carburant</option>
                <option value="Sous-traitance">Sous-traitance</option>
                <option value="Entretien matériel">Entretien matériel</option>
                <option value="Frais généraux">Frais généraux</option>
                <option value="EPI & Sécurité">EPI &amp; Sécurité</option>
              </select>
            </Field>
            <Field label="Date">
              <input type="date" required value={expDate} onChange={(e) => setExpDate(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <Field label="Description">
            <input required value={expDesc} onChange={(e) => setExpDesc(e.target.value)} className={inputCls} placeholder="Ex. Achat abrasif grenaille 20 sacs" />
          </Field>
          <Field label="Chantier imputé (optionnel)">
            <select value={expProjectId} onChange={(e) => setExpProjectId(e.target.value)} className={inputCls}>
              <option value="">Frais généraux</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.reference} — {p.name}</option>)}
            </select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Montant HT (DA)">
              <input type="number" step="0.01" min="0.01" required value={expAmountHtDzd} onChange={(e) => setExpAmountHtDzd(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Taux TVA">
              <input type="number" min="0" max="100" step="0.01" required placeholder="Taux en %" value={expTvaBps} onChange={(e) => setExpTvaBps(e.target.value)} className={inputCls} />
            </Field>
          </div>
          {Number(expAmountHtDzd) > 0 && (() => {
            const c = computeLineAmounts(1, Math.round(Number(expAmountHtDzd) * 100), Math.round(Number(expTvaBps) * 100));
            return (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5 flex flex-wrap justify-end gap-5 text-xs">
                <span>HT : <CurrencyText minorUnits={c.lineHtMinor} className="font-semibold" /></span>
                <span>TVA : <CurrencyText minorUnits={c.lineTvaMinor} /></span>
                <span>TTC : <CurrencyText minorUnits={c.lineTtcMinor} className="font-semibold text-[var(--accent-text)] text-sm" /></span>
              </div>
            );
          })()}
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setExpModalOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary">Enregistrer la dépense</Button>
          </div>
        </form>
      </Modal>

      {/* Printable Invoice / Quote Preview Modal */}
      <Modal
        open={Boolean(printInvoice)}
        title={printInvoice ? `${printInvoice.type === 'QUOTE' ? 'Devis' : 'Facture'} ${printInvoice.number}` : 'Impression'}
        onClose={() => setPrintInvoice(null)}
        wide
      >
        {printInvoice && (
          <div className="space-y-5">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-6 space-y-5 print-area">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
                <div>
                  <p className="font-display text-lg font-bold tracking-[0.14em] text-[var(--accent-text)]">REVÊTEMENT</p>
                  <p className="text-xs text-[var(--text-secondary)]">Traitement de surfaces &amp; revêtements industriels</p>
                </div>
                <div className="text-right">
                  <p className="font-display text-base font-semibold text-[var(--text-primary)]">
                    {printInvoice.type === 'QUOTE' ? 'DEVIS' : 'FACTURE'} {printInvoice.number}
                  </p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Émis le {printInvoice.issueDate} · Échéance {printInvoice.dueDate}
                  </p>
                </div>
              </div>
              <div className="text-xs space-y-1">
                <p className="text-[var(--text-secondary)]">Client :</p>
                <p className="font-semibold text-sm text-[var(--text-primary)]">{printInvoice.customerName}</p>
                {printInvoice.projectName && <p className="text-[var(--text-secondary)]">Chantier : {printInvoice.projectName}</p>}
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <th className="py-2 pr-3 font-medium">Désignation</th>
                    <th className="py-2 px-2 font-medium text-right">Qté</th>
                    <th className="py-2 px-2 font-medium text-right">PU HT</th>
                    <th className="py-2 px-2 font-medium text-right">TVA</th>
                    <th className="py-2 pl-2 font-medium text-right">Total HT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {printInvoice.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2.5 pr-3 text-[var(--text-primary)]">{l.description}</td>
                      <td className="py-2.5 px-2 text-right font-mono-tabular">{l.quantity} {l.unit}</td>
                      <td className="py-2.5 px-2 text-right"><CurrencyText minorUnits={l.unitPriceMinor} /></td>
                      <td className="py-2.5 px-2 text-right font-mono-tabular">{l.tvaRateBps / 100}%</td>
                      <td className="py-2.5 pl-2 text-right font-medium"><CurrencyText minorUnits={l.lineHtMinor} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-col items-end gap-1.5 border-t border-[var(--border-subtle)] pt-4 text-xs">
                <div className="flex w-56 justify-between">
                  <span className="text-[var(--text-secondary)]">Total HT</span>
                  <CurrencyText minorUnits={printInvoice.totalHtMinor} className="font-medium" />
                </div>
                <div className="flex w-56 justify-between">
                  <span className="text-[var(--text-secondary)]">Total TVA</span>
                  <CurrencyText minorUnits={printInvoice.totalTvaMinor} />
                </div>
                <div className="flex w-56 justify-between border-t border-[var(--border-subtle)] pt-2 text-sm font-semibold">
                  <span>Total TTC</span>
                  <CurrencyText minorUnits={printInvoice.totalTtcMinor} className="text-[var(--accent-text)]" />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-3 no-print">
              <Button variant="ghost" onClick={() => setPrintInvoice(null)}>Fermer</Button>
              <Button variant="primary" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" />
                <span>Imprimer / PDF</span>
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title={
          deleteTarget?.kind === 'invoice'
            ? 'Supprimer la pièce'
            : deleteTarget?.kind === 'expense'
            ? 'Supprimer la dépense'
            : 'Supprimer le compte'
        }
        itemLabel={deleteTarget?.label || ''}
        warning={
          deleteTarget?.kind === 'invoice'
            ? 'Seules les pièces sans paiement encaissé peuvent être supprimées. Cette action est journalisée.'
            : deleteTarget?.kind === 'expense'
            ? 'Cette dépense sera définitivement retirée du suivi interne. Cette action est journalisée.'
            : 'Seuls les comptes sans paiement rattaché peuvent être supprimés. Cette action est journalisée.'
        }
        error={deleteError}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />

      <EntityDocumentsDrawer
        open={Boolean(docsInvoice)}
        onClose={() => setDocsInvoice(null)}
        linkedType="INVOICE"
        linkedId={docsInvoice?.id || ''}
        linkedLabel={docsInvoice ? `${docsInvoice.number} — ${docsInvoice.customerName}` : ''}
        canEdit={hasPermission(role, 'documents', 'create')}
        defaultCategory="INVOICE_PDF"
      />
    </div>
  );
}
