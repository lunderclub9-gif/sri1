import React, { useEffect, useState } from 'react';
import { CheckCircle2, Circle, Download, RefreshCw, Scale } from 'lucide-react';
import { apiRequest, downloadCsv } from '../../api/client';
import { formatMoney } from '../../domain/finance';
import { hasPermission } from '../../domain/rbac';
import type { RoleKey } from '../../types/domain';
import { Button, CurrencyText, Field, LoadingRows, MetricTile, Modal, Panel, StatusText, inputCls } from '../ui/Primitives';

interface CashEntry {
  sourceType: 'PAYMENT' | 'SUPPLIER_PAYMENT' | 'PAYROLL_PAYMENT';
  sourceId: string;
  date: string;
  accountId: string;
  accountName: string;
  direction: 'IN' | 'OUT';
  category: string;
  counterparty: string;
  label: string;
  amountMinor: number;
  method: string;
  reference: string;
  createdBy: string;
  reconciled: boolean;
  reconciledBy: string | null;
  reconciledAt: string | null;
}

interface LedgerAccount {
  id: string;
  name: string;
  kind: string;
  balanceMinor: number;
}

interface CashLedgerResponse {
  entries: CashEntry[];
  summary: {
    totalInMinor: number;
    totalOutMinor: number;
    netFlowMinor: number;
    currentBookBalanceMinor: number;
    totalCount: number;
    reconciledCount: number;
    unreconciledCount: number;
  };
  accounts: LedgerAccount[];
}

interface ReconciliationRow {
  id: string;
  accountId: string;
  accountName: string;
  statementDate: string;
  statementBalanceMinor: number;
  bookBalanceMinor: number;
  differenceMinor: number;
  status: 'BALANCED' | 'DIFFERENCE';
  notes: string;
  reconciledCount: number;
  createdBy: string;
  createdAt: string;
}

export function ReconciliationTab({ role }: { role: RoleKey }) {
  const [ledger, setLedger] = useState<CashLedgerResponse | null>(null);
  const [history, setHistory] = useState<ReconciliationRow[]>([]);
  const [accountFilter, setAccountFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recOpen, setRecOpen] = useState(false);
  const [recAccountId, setRecAccountId] = useState('');
  const [recDate, setRecDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [recBalanceDzd, setRecBalanceDzd] = useState('');
  const [recNotes, setRecNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const canApprove = hasPermission(role, 'finance', 'approve');

  async function load(accId = accountFilter) {
    setLoading(true);
    setError(null);
    try {
      const qs = accId ? `?accountId=${encodeURIComponent(accId)}` : '';
      const [ledRes, recRes] = await Promise.all([
        apiRequest<CashLedgerResponse>(`/api/finance/cash-ledger${qs}`),
        apiRequest<{ reconciliations: ReconciliationRow[] }>('/api/finance/reconciliations'),
      ]);
      setLedger(ledRes);
      setHistory(recRes.reconciliations);
      if (!recAccountId && ledRes.accounts[0]) {
        setRecAccountId(ledRes.accounts[0].id);
        setRecBalanceDzd((ledRes.accounts[0].balanceMinor / 100).toFixed(2));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement rapprochement bancaire.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(accountFilter);
  }, [accountFilter]);

  async function handleToggle(entry: CashEntry) {
    if (!canApprove) return;
    setError(null);
    try {
      await apiRequest('/api/finance/reconciliations/toggle-entry', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: entry.sourceType,
          sourceId: entry.sourceId,
          accountId: entry.accountId,
          reconciled: !entry.reconciled,
        }),
      });
      await load(accountFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de modifier le pointage.');
    }
  }

  async function handleCreateReconciliation(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const statementBalanceMinor = Math.round((Number(recBalanceDzd.replace(',', '.')) || 0) * 100);
      const res = await apiRequest<{ status: string; differenceMinor: number }>('/api/finance/reconciliations', {
        method: 'POST',
        body: JSON.stringify({
          accountId: recAccountId,
          statementDate: recDate,
          statementBalanceMinor,
          notes: recNotes.trim(),
        }),
      });
      setRecOpen(false);
      setRecNotes('');
      setNotice(
        res.status === 'BALANCED'
          ? 'Rapprochement enregistré : solde équilibré (écart 0,00 DA).'
          : `Rapprochement enregistré avec écart détecté : ${formatMoney(res.differenceMinor)}.`
      );
      await load(accountFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’enregistrer le rapprochement.');
    } finally {
      setBusy(false);
    }
  }

  if (loading && !ledger) return <LoadingRows count={5} />;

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

      {ledger && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricTile label="Entrées (clients)" value={formatMoney(ledger.summary.totalInMinor)} tone="success" />
          <MetricTile label="Sorties (fourn. & paie)" value={formatMoney(ledger.summary.totalOutMinor)} tone="warning" />
          <MetricTile label="Solde comptable actuel" value={formatMoney(ledger.summary.currentBookBalanceMinor)} tone="accent" />
          <MetricTile
            label="Pointage"
            value={`${ledger.summary.reconciledCount} / ${ledger.summary.totalCount}`}
            meta={`${ledger.summary.unreconciledCount} non pointé(s)`}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <select
          aria-label="Filtrer par compte"
          value={accountFilter}
          onChange={(e) => setAccountFilter(e.target.value)}
          className={`${inputCls} max-w-xs`}
        >
          <option value="">Tous les comptes bancaires &amp; caisses</option>
          {(ledger?.accounts || []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({formatMoney(a.balanceMinor)})
            </option>
          ))}
        </select>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              downloadCsv(
                'revetement_flux_tresorerie.csv',
                ['Date', 'Type', 'Tiers', 'Libellé', 'Compte', 'Sens', 'Montant (DA)', 'Mode', 'Référence', 'Pointé'],
                (ledger?.entries || []).map((e) => [
                  e.date,
                  e.category,
                  e.counterparty,
                  e.label,
                  e.accountName,
                  e.direction === 'IN' ? 'Entrée' : 'Sortie',
                  ((e.direction === 'OUT' ? -1 : 1) * (e.amountMinor / 100)).toFixed(2),
                  e.method,
                  e.reference,
                  e.reconciled ? 'Oui' : 'Non',
                ])
              )
            }
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void load(accountFilter)}>
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Actualiser</span>
          </Button>
          {canApprove && (ledger?.accounts.length || 0) > 0 && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                const target = ledger?.accounts.find((a) => a.id === (accountFilter || recAccountId)) || ledger?.accounts[0];
                if (target) {
                  setRecAccountId(target.id);
                  setRecBalanceDzd((target.balanceMinor / 100).toFixed(2));
                }
                setRecOpen(true);
              }}
            >
              <Scale className="h-3.5 w-3.5" />
              <span>Nouveau rapprochement</span>
            </Button>
          )}
        </div>
      </div>

      <Panel className="overflow-x-auto">
        {(ledger?.entries || []).length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
            Aucun flux de trésorerie enregistré pour ce filtre.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
              <tr>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Nature</th>
                <th className="px-4 py-3 font-medium">Tiers &amp; Référence</th>
                <th className="px-4 py-3 font-medium">Compte</th>
                <th className="px-4 py-3 font-medium text-right">Montant</th>
                <th className="px-4 py-3 font-medium text-center">Pointé</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {(ledger?.entries || []).map((entry) => (
                <tr key={`${entry.sourceType}:${entry.sourceId}`}>
                  <td className="px-4 py-3 font-mono-tabular whitespace-nowrap">{entry.date}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[var(--text-primary)]">{entry.category}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{entry.label}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-[var(--text-primary)]">{entry.counterparty}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {entry.method} {entry.reference ? `· ${entry.reference}` : ''}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">{entry.accountName}</td>
                  <td className={`px-4 py-3 text-right font-semibold whitespace-nowrap ${entry.direction === 'IN' ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
                    {entry.direction === 'IN' ? '+' : '−'} <CurrencyText minorUnits={entry.amountMinor} />
                  </td>
                  <td className="px-4 py-3 text-center">
                    <button
                      type="button"
                      disabled={!canApprove}
                      onClick={() => void handleToggle(entry)}
                      title={entry.reconciled ? `Pointé par ${entry.reconciledBy || ''}` : 'Marquer comme pointé'}
                      className="inline-flex items-center justify-center rounded-lg p-1 hover:bg-[var(--bg-panel-elevated)] cursor-pointer disabled:cursor-default disabled:opacity-60"
                    >
                      {entry.reconciled ? (
                        <CheckCircle2 className="h-4 w-4 text-[var(--success)]" />
                      ) : (
                        <Circle className="h-4 w-4 text-[var(--text-muted)]" />
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      {history.length > 0 && (
        <Panel className="overflow-x-auto">
          <div className="border-b border-[var(--border-subtle)] px-4 py-3">
            <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Historique des rapprochements bancaires
            </h3>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
              <tr>
                <th className="px-4 py-3 font-medium">Date relevé</th>
                <th className="px-4 py-3 font-medium">Compte</th>
                <th className="px-4 py-3 font-medium text-right">Solde relevé</th>
                <th className="px-4 py-3 font-medium text-right">Solde livre</th>
                <th className="px-4 py-3 font-medium text-right">Écart</th>
                <th className="px-4 py-3 font-medium">Statut</th>
                <th className="px-4 py-3 font-medium">Auteur</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {history.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 font-mono-tabular">{r.statementDate}</td>
                  <td className="px-4 py-3 font-medium text-[var(--text-primary)]">{r.accountName}</td>
                  <td className="px-4 py-3 text-right"><CurrencyText minorUnits={r.statementBalanceMinor} /></td>
                  <td className="px-4 py-3 text-right"><CurrencyText minorUnits={r.bookBalanceMinor} /></td>
                  <td className={`px-4 py-3 text-right font-semibold ${r.differenceMinor === 0 ? 'text-[var(--success)]' : 'text-[var(--warning)]'}`}>
                    <CurrencyText minorUnits={r.differenceMinor} />
                  </td>
                  <td className="px-4 py-3">
                    <StatusText
                      label={r.status === 'BALANCED' ? 'Équilibré' : 'Écart'}
                      tone={r.status === 'BALANCED' ? 'success' : 'warning'}
                    />
                  </td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">{r.createdBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      <Modal open={recOpen} title="Enregistrer un rapprochement bancaire" onClose={() => setRecOpen(false)}>
        <form onSubmit={handleCreateReconciliation} className="space-y-4">
          <Field label="Compte concerné">
            <select
              required
              value={recAccountId}
              onChange={(e) => {
                setRecAccountId(e.target.value);
                const acc = ledger?.accounts.find((a) => a.id === e.target.value);
                if (acc) setRecBalanceDzd((acc.balanceMinor / 100).toFixed(2));
              }}
              className={inputCls}
            >
              {(ledger?.accounts || []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} — livre : {formatMoney(a.balanceMinor)}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Date du relevé">
              <input type="date" required value={recDate} onChange={(e) => setRecDate(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Solde sur relevé bancaire (DA)">
              <input
                type="number"
                step="0.01"
                required
                value={recBalanceDzd}
                onChange={(e) => setRecBalanceDzd(e.target.value)}
                className={inputCls}
              />
            </Field>
          </div>
          <Field label="Observations (optionnel)">
            <input value={recNotes} onChange={(e) => setRecNotes(e.target.value)} className={inputCls} placeholder="Ex. frais bancaires à passer en OD…" />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setRecOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !recAccountId}>
              {busy ? 'Enregistrement…' : 'Valider le rapprochement'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
