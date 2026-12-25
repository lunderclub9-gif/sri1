import React, { useEffect, useState } from 'react';
import { CreditCard, Download, RefreshCw } from 'lucide-react';
import { apiRequest, downloadCsv } from '../../api/client';
import { formatMoney } from '../../domain/finance';
import { hasPermission } from '../../domain/rbac';
import type { BankAccount, RoleKey } from '../../types/domain';
import { Button, CurrencyText, Field, LoadingRows, MetricTile, Modal, Panel, StatusText, inputCls } from '../ui/Primitives';

interface SupplierOpenExpense {
  id: string;
  reference: string;
  description: string;
  totalTtcMinor: number;
  paidMinor: number;
  remainingMinor: number;
  status: string;
}

interface SupplierPo {
  id: string;
  number: string;
  expenseId: string | null;
  totalTtcMinor: number;
  paidMinor: number;
  remainingMinor: number;
  status: string;
}

interface SupplierBalance {
  supplierId: string;
  supplierName: string;
  contactName: string;
  phone: string;
  email: string;
  totalInvoicedMinor: number;
  totalPaidMinor: number;
  remainingDueMinor: number;
  openExpenses: SupplierOpenExpense[];
  purchaseOrders: SupplierPo[];
}

interface SupplierPaymentRow {
  id: string;
  supplierId: string;
  supplierName: string;
  accountName: string;
  amountMinor: number;
  paymentDate: string;
  method: string;
  reference: string;
  createdBy: string;
}

interface SupplierBalancesResponse {
  balances: SupplierBalance[];
  payments: SupplierPaymentRow[];
}

export function SupplierPayablesTab({
  role,
  accounts,
  onMutated,
}: {
  role: RoleKey;
  accounts: BankAccount[];
  onMutated: () => Promise<void> | void;
}) {
  const [data, setData] = useState<SupplierBalancesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [payTarget, setPayTarget] = useState<SupplierBalance | null>(null);
  const [accountId, setAccountId] = useState('');
  const [amountDzd, setAmountDzd] = useState('');
  const [method, setMethod] = useState<'BANK_TRANSFER' | 'CHECK' | 'CASH' | 'CARD'>('BANK_TRANSFER');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState('');
  const [expenseId, setExpenseId] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<SupplierBalancesResponse>('/api/finance/supplier-balances');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement soldes fournisseurs.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function openPay(sup: SupplierBalance) {
    setPayTarget(sup);
    setAccountId(accounts[0]?.id || '');
    setAmountDzd((sup.remainingDueMinor / 100).toFixed(2));
    setExpenseId(sup.openExpenses[0]?.id || '');
    setReference('');
    setError(null);
  }

  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payTarget) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest('/api/finance/supplier-payments', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: payTarget.supplierId,
          accountId,
          expenseId: expenseId || null,
          amountMinor: Math.round((Number(amountDzd.replace(',', '.')) || 0) * 100),
          paymentDate,
          method,
          reference: reference.trim(),
        }),
      });
      setPayTarget(null);
      setNotice('Règlement fournisseur enregistré et compte trésorerie mis à jour.');
      await load();
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’enregistrer le règlement.');
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <LoadingRows count={4} />;

  const totalDue = (data?.balances || []).reduce((s, b) => s + b.totalInvoicedMinor, 0);
  const totalPaid = (data?.balances || []).reduce((s, b) => s + b.totalPaidMinor, 0);
  const totalRemaining = (data?.balances || []).reduce((s, b) => s + b.remainingDueMinor, 0);

  return (
    <div className="space-y-5">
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

      <div className="grid gap-4 sm:grid-cols-3">
        <MetricTile label="Total engagé fournisseurs" value={formatMoney(totalDue)} />
        <MetricTile label="Total réglé" value={formatMoney(totalPaid)} tone="success" />
        <MetricTile label="Reste à payer" value={formatMoney(totalRemaining)} tone={totalRemaining > 0 ? 'warning' : 'success'} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--text-secondary)]">
          Soldes consolidés à partir des dépenses approuvées et bons de commande réceptionnés (sans double comptage).
        </p>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              downloadCsv(
                'revetement_soldes_fournisseurs.csv',
                ['Fournisseur', 'Contact', 'Téléphone', 'Engagé TTC (DA)', 'Payé (DA)', 'Reste dû (DA)'],
                (data?.balances || []).map((b) => [
                  b.supplierName,
                  b.contactName,
                  b.phone,
                  (b.totalInvoicedMinor / 100).toFixed(2),
                  (b.totalPaidMinor / 100).toFixed(2),
                  (b.remainingDueMinor / 100).toFixed(2),
                ])
              )
            }
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Actualiser</span>
          </Button>
        </div>
      </div>

      <Panel className="overflow-x-auto">
        {(data?.balances || []).length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
            Aucun fournisseur enregistré. Créez un fournisseur dans CRM &amp; Partenaires.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
              <tr>
                <th className="px-4 py-3 font-medium">Fournisseur</th>
                <th className="px-4 py-3 font-medium text-right">Facturé TTC</th>
                <th className="px-4 py-3 font-medium text-right">Payé</th>
                <th className="px-4 py-3 font-medium text-right">Reste dû</th>
                <th className="px-4 py-3 font-medium">Statut</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {(data?.balances || []).map((b) => (
                <tr key={b.supplierId}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[var(--text-primary)]">{b.supplierName}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {[b.contactName, b.phone].filter(Boolean).join(' · ') || '—'}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <CurrencyText minorUnits={b.totalInvoicedMinor} />
                  </td>
                  <td className="px-4 py-3 text-right text-[var(--success)]">
                    <CurrencyText minorUnits={b.totalPaidMinor} />
                  </td>
                  <td className="px-4 py-3 text-right font-semibold">
                    <CurrencyText minorUnits={b.remainingDueMinor} />
                  </td>
                  <td className="px-4 py-3">
                    <StatusText
                      label={b.remainingDueMinor > 0 ? 'Solde dû' : 'Soldé'}
                      tone={b.remainingDueMinor > 0 ? 'warning' : 'success'}
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    {hasPermission(role, 'finance', 'create') && b.remainingDueMinor > 0 ? (
                      <Button size="sm" variant="secondary" onClick={() => openPay(b)}>
                        <CreditCard className="h-3.5 w-3.5" />
                        <span>Régler</span>
                      </Button>
                    ) : (
                      <span className="text-[11px] text-[var(--text-muted)]">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      {(data?.payments || []).length > 0 && (
        <Panel className="overflow-x-auto">
          <div className="border-b border-[var(--border-subtle)] px-4 py-3">
            <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Historique des règlements fournisseurs
            </h3>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
              <tr>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Fournisseur</th>
                <th className="px-4 py-3 font-medium">Compte débité</th>
                <th className="px-4 py-3 font-medium">Mode / Réf.</th>
                <th className="px-4 py-3 font-medium text-right">Montant</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {(data?.payments || []).map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3 font-mono-tabular">{p.paymentDate}</td>
                  <td className="px-4 py-3 font-medium text-[var(--text-primary)]">{p.supplierName}</td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">{p.accountName}</td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">
                    {p.method} {p.reference ? `· ${p.reference}` : ''}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-[var(--danger)]">
                    <CurrencyText minorUnits={p.amountMinor} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      <Modal
        open={Boolean(payTarget)}
        title={`Régler — ${payTarget?.supplierName || ''}`}
        onClose={() => setPayTarget(null)}
      >
        {payTarget && (
          <form onSubmit={handleSubmitPayment} className="space-y-4">
            <p className="text-xs text-[var(--text-secondary)]">
              Solde restant dû : <strong className="text-[var(--text-primary)]">{formatMoney(payTarget.remainingDueMinor)}</strong>
            </p>
            <Field label="Compte bancaire ou caisse débité">
              <select required value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputCls}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatMoney(a.balanceMinor)})
                  </option>
                ))}
              </select>
            </Field>
            {payTarget.openExpenses.length > 0 && (
              <Field label="Imputer sur une dépense (optionnel)">
                <select value={expenseId} onChange={(e) => setExpenseId(e.target.value)} className={inputCls}>
                  <option value="">Règlement global sur compte</option>
                  {payTarget.openExpenses.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.reference} — reste {formatMoney(ex.remainingMinor)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Montant réglé (DA)">
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amountDzd}
                  onChange={(e) => setAmountDzd(e.target.value)}
                  className={inputCls}
                />
              </Field>
              <Field label="Date">
                <input type="date" required value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} className={inputCls} />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mode de paiement">
                <select value={method} onChange={(e) => setMethod(e.target.value as typeof method)} className={inputCls}>
                  <option value="BANK_TRANSFER">Virement</option>
                  <option value="CHECK">Chèque</option>
                  <option value="CASH">Espèces</option>
                  <option value="CARD">Carte</option>
                </select>
              </Field>
              <Field label="Référence (optionnel)">
                <input value={reference} onChange={(e) => setReference(e.target.value)} className={inputCls} />
              </Field>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setPayTarget(null)}>
                Annuler
              </Button>
              <Button type="submit" variant="primary" disabled={busy || !accountId}>
                {busy ? 'Enregistrement…' : 'Confirmer le règlement'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
