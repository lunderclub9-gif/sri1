import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Download, Lock, Plus, RotateCcw, Scale, Trash2 } from 'lucide-react';
import { apiRequest, downloadCsv } from '../../api/client';
import {
  JOURNAL_LABELS,
  type FinancialStatements,
  type JournalCode,
  type ScfAccount,
  type TrialBalanceRow,
} from '../../domain/accounting';
import { formatMoney } from '../../domain/finance';
import { hasPermission } from '../../domain/rbac';
import type { RoleKey } from '../../types/domain';
import {
  Button,
  CurrencyText,
  Field,
  LoadingRows,
  MetricTile,
  Modal,
  Panel,
  StatusText,
  inputCls,
} from '../ui/Primitives';

interface JournalLineDto {
  id: string;
  accountCode: string;
  accountName: string;
  label: string;
  debitMinor: number;
  creditMinor: number;
}

interface JournalEntryDto {
  id: string;
  entryNumber: string;
  entryDate: string;
  periodCode: string;
  journalCode: JournalCode;
  reference: string;
  description: string;
  status: 'DRAFT' | 'POSTED' | 'REVERSED';
  totalDebitMinor: number;
  totalCreditMinor: number;
  reversedByEntryId: string | null;
  reversesEntryId: string | null;
  createdBy: string;
  lines: JournalLineDto[];
}

interface AccountingPeriodDto {
  code: string;
  startDate: string;
  endDate: string;
  status: 'OPEN' | 'CLOSED';
  closedAt: string | null;
  closedBy: string | null;
}

interface TrialBalanceDto {
  rows: TrialBalanceRow[];
  totalDebitMinor: number;
  totalCreditMinor: number;
  totalDebitBalanceMinor: number;
  totalCreditBalanceMinor: number;
  isBalanced: boolean;
}

export function AccountingTab({ role }: { role: RoleKey }) {
  const [subTab, setSubTab] = useState<'journal' | 'accounts' | 'balance' | 'statements'>('journal');
  const [accounts, setAccounts] = useState<ScfAccount[]>([]);
  const [periods, setPeriods] = useState<AccountingPeriodDto[]>([]);
  const [entries, setEntries] = useState<JournalEntryDto[]>([]);
  const [trial, setTrial] = useState<TrialBalanceDto | null>(null);
  const [statements, setStatements] = useState<FinancialStatements | null>(null);
  const [periodFilter, setPeriodFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create entry modal
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [journalCode, setJournalCode] = useState<JournalCode>('OD');
  const [entryRef, setEntryRef] = useState('');
  const [entryDesc, setEntryDesc] = useState('');
  const [draftLines, setDraftLines] = useState<Array<{ accountCode: string; label: string; debitDzd: string; creditDzd: string }>>([
    { accountCode: '411', label: '', debitDzd: '', creditDzd: '' },
    { accountCode: '704', label: '', debitDzd: '', creditDzd: '' },
  ]);

  // Create account modal
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [accCode, setAccCode] = useState('');
  const [accName, setAccName] = useState('');

  // Reversal modal
  const [reverseTarget, setReverseTarget] = useState<JournalEntryDto | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  async function load(selectedPeriod = periodFilter) {
    setLoading(true);
    setError(null);
    const q = selectedPeriod ? `?period=${encodeURIComponent(selectedPeriod)}` : '';
    try {
      const [accs, pers, ents, tb, fs] = await Promise.all([
        apiRequest<ScfAccount[]>('/api/accounting/accounts'),
        apiRequest<AccountingPeriodDto[]>('/api/accounting/periods'),
        apiRequest<JournalEntryDto[]>(`/api/accounting/entries${q}`),
        apiRequest<TrialBalanceDto>(`/api/accounting/trial-balance${q}`),
        apiRequest<FinancialStatements>(`/api/accounting/financial-statements${q}`),
      ]);
      setAccounts(accs);
      setPeriods(pers);
      setEntries(ents);
      setTrial(tb);
      setStatements(fs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement comptabilité SCF.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(periodFilter);
  }, [periodFilter]);

  const draftTotals = useMemo(() => {
    let debitMinor = 0;
    let creditMinor = 0;
    for (const l of draftLines) {
      debitMinor += Math.round(Math.max(0, Number(l.debitDzd) || 0) * 100);
      creditMinor += Math.round(Math.max(0, Number(l.creditDzd) || 0) * 100);
    }
    return {
      debitMinor,
      creditMinor,
      balanced: debitMinor > 0 && debitMinor === creditMinor,
      diffMinor: debitMinor - creditMinor,
    };
  }, [draftLines]);

  async function handleCreateEntry(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const payloadLines = draftLines.map((l) => ({
        accountCode: l.accountCode,
        label: l.label.trim() || entryDesc.trim(),
        debitMinor: Math.round(Math.max(0, Number(l.debitDzd) || 0) * 100),
        creditMinor: Math.round(Math.max(0, Number(l.creditDzd) || 0) * 100),
      }));
      const res = await apiRequest<{ entryNumber: string }>('/api/accounting/entries', {
        method: 'POST',
        body: JSON.stringify({
          entryDate,
          journalCode,
          reference: entryRef.trim(),
          description: entryDesc.trim(),
          lines: payloadLines,
        }),
      });
      setEntryModalOpen(false);
      setEntryDesc('');
      setEntryRef('');
      setDraftLines([
        { accountCode: '411', label: '', debitDzd: '', creditDzd: '' },
        { accountCode: '704', label: '', debitDzd: '', creditDzd: '' },
      ]);
      setNotice(`Écriture comptable ${res.entryNumber} enregistrée en partie double.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création écriture.');
    }
  }

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/accounting/accounts', {
        method: 'POST',
        body: JSON.stringify({ code: accCode.trim(), name: accName.trim() }),
      });
      setAccModalOpen(false);
      setAccCode('');
      setAccName('');
      setNotice(`Compte SCF ${accCode.trim()} ajouté au plan comptable.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création compte SCF.');
    }
  }

  async function handleReverseEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!reverseTarget) return;
    setError(null);
    try {
      const res = await apiRequest<{ reversalEntryNumber: string }>(
        `/api/accounting/entries/${reverseTarget.id}/reverse`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: reverseReason.trim() }),
        }
      );
      setReverseTarget(null);
      setReverseReason('');
      setNotice(`Écriture ${reverseTarget.entryNumber} extournée par la contre-écriture ${res.reversalEntryNumber}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur extourne.');
    }
  }

  async function handleClosePeriod(code: string) {
    setError(null);
    try {
      await apiRequest(`/api/accounting/periods/${encodeURIComponent(code)}/close`, {
        method: 'POST',
      });
      setNotice(`Période comptable ${code} clôturée. Aucune nouvelle écriture ne pourra y être saisie.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur clôture période.');
    }
  }

  if (loading && !trial) return <LoadingRows count={5} />;

  const canCreate = hasPermission(role, 'finance', 'create');
  const canApprove = hasPermission(role, 'finance', 'approve');
  const activePeriodObj = periods.find((p) => p.code === periodFilter);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3 text-xs text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Scale className="h-4 w-4 text-[var(--accent-text)] shrink-0" />
          <span>
            Comptabilité générale en partie double (Plan Comptable SCF algérien — montants entiers exacts en centimes).
            Les écritures validées sont immuables et corrigées uniquement par extourne.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filtrer par période comptable"
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value)}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
          >
            <option value="">Toutes périodes</option>
            {periods.map((p) => (
              <option key={p.code} value={p.code}>
                {p.code} {p.status === 'CLOSED' ? '(Clôturée)' : '(Ouverte)'}
              </option>
            ))}
          </select>
          {canApprove && periodFilter && activePeriodObj?.status === 'OPEN' && (
            <Button size="sm" variant="danger" onClick={() => handleClosePeriod(periodFilter)}>
              <Lock className="h-3.5 w-3.5" />
              <span>Clôturer {periodFilter}</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              downloadCsv(
                `revetement_balance_scf${periodFilter ? `_${periodFilter}` : ''}.csv`,
                ['Compte', 'Intitulé', 'Classe', 'Total Débit (DA)', 'Total Crédit (DA)', 'Solde Débit (DA)', 'Solde Crédit (DA)'],
                (trial?.rows ?? []).map((r) => [
                  r.accountCode,
                  r.accountName,
                  r.accountClass,
                  (r.totalDebitMinor / 100).toFixed(2),
                  (r.totalCreditMinor / 100).toFixed(2),
                  (r.debitBalanceMinor / 100).toFixed(2),
                  (r.creditBalanceMinor / 100).toFixed(2),
                ])
              )
            }
          >
            <Download className="h-3.5 w-3.5" />
            <span>Balance CSV</span>
          </Button>
          {canCreate && (
            <Button size="sm" variant="primary" onClick={() => setEntryModalOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              <span>Nouvelle écriture</span>
            </Button>
          )}
        </div>
      </div>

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
        <MetricTile label="Total Débits" value={formatMoney(trial?.totalDebitMinor ?? 0)} />
        <MetricTile label="Total Crédits" value={formatMoney(trial?.totalCreditMinor ?? 0)} />
        <MetricTile
          label="Équilibre général"
          value={trial?.isBalanced ? 'Équilibrée' : 'Écart détecté'}
          tone={trial?.isBalanced ? 'success' : 'danger'}
          meta={`${entries.length} écriture(s)`}
        />
        <MetricTile
          label="Résultat net (Cl. 7 − 6)"
          value={formatMoney(statements?.netResultMinor ?? 0)}
          tone={(statements?.netResultMinor ?? 0) >= 0 ? 'accent' : 'warning'}
        />
      </div>

      <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-nav)] p-1 w-fit">
        {[
          { k: 'journal', l: 'Journal des écritures' },
          { k: 'accounts', l: `Plan comptable (${accounts.length})` },
          { k: 'balance', l: 'Balance générale' },
          { k: 'statements', l: 'États financiers' },
        ].map((t) => (
          <button
            key={t.k}
            type="button"
            onClick={() => setSubTab(t.k as typeof subTab)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
              subTab === t.k ? 'bg-[var(--bg-panel-elevated)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
            }`}
          >
            {t.l}
          </button>
        ))}
      </div>

      {subTab === 'journal' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">N° / Date</th>
                <th className="px-4 py-3 font-medium">Journal</th>
                <th className="px-4 py-3 font-medium">Libellé &amp; Lignes</th>
                <th className="px-4 py-3 font-medium">Statut</th>
                <th className="px-4 py-3 font-medium text-right">Débit</th>
                <th className="px-4 py-3 font-medium text-right">Crédit</th>
                <th className="px-5 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {entries.map((entry) => (
                <tr key={entry.id} className="align-top hover:bg-[var(--bg-panel-elevated)]/30">
                  <td className="px-5 py-3.5">
                    <p className="font-mono-tabular text-xs font-semibold text-[var(--text-primary)]">{entry.entryNumber}</p>
                    <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">{entry.entryDate}</p>
                  </td>
                  <td className="px-4 py-3.5 text-xs text-[var(--text-secondary)]">
                    {entry.journalCode} · {JOURNAL_LABELS[entry.journalCode] ?? entry.journalCode}
                  </td>
                  <td className="px-4 py-3.5 text-xs space-y-1.5">
                    <p className="font-medium text-[var(--text-primary)]">{entry.description}</p>
                    <div className="space-y-0.5 text-[11px] text-[var(--text-secondary)]">
                      {entry.lines.map((l) => (
                        <div key={l.id} className="flex flex-wrap items-center gap-2 font-mono-tabular">
                          <span className="text-[var(--accent-text)]">{l.accountCode}</span>
                          <span className="font-sans text-[var(--text-muted)]">{l.label}</span>
                          {l.debitMinor > 0 && <span>D: {formatMoney(l.debitMinor)}</span>}
                          {l.creditMinor > 0 && <span>C: {formatMoney(l.creditMinor)}</span>}
                        </div>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusText
                      label={
                        entry.status === 'POSTED'
                          ? 'Validée'
                          : entry.status === 'REVERSED'
                          ? 'Extournée'
                          : 'Brouillon'
                      }
                      tone={entry.status === 'POSTED' ? 'success' : entry.status === 'REVERSED' ? 'warning' : 'neutral'}
                    />
                  </td>
                  <td className="px-4 py-3.5 text-right text-xs"><CurrencyText minorUnits={entry.totalDebitMinor} /></td>
                  <td className="px-4 py-3.5 text-right text-xs"><CurrencyText minorUnits={entry.totalCreditMinor} /></td>
                  <td className="px-5 py-3.5 text-right">
                    {canApprove && entry.status === 'POSTED' && !entry.reversesEntryId && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setReverseTarget(entry);
                          setReverseReason('');
                        }}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Extourner</span>
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {entries.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-xs text-[var(--text-secondary)]">
                    Aucune écriture comptable enregistrée pour cette sélection.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Panel>
      )}

      {subTab === 'accounts' && (
        <div className="space-y-3">
          {canCreate && (
            <div className="flex justify-end">
              <Button size="sm" variant="secondary" onClick={() => setAccModalOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                <span>Ajouter un compte SCF</span>
              </Button>
            </div>
          )}
          <Panel className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                  <th className="px-5 py-3 font-medium">Compte</th>
                  <th className="px-4 py-3 font-medium">Intitulé</th>
                  <th className="px-4 py-3 font-medium">Classe</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-5 py-3 font-medium text-right">Origine</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {accounts.map((a) => (
                  <tr key={a.code} className="hover:bg-[var(--bg-panel-elevated)]/30">
                    <td className="px-5 py-2.5 font-mono-tabular text-xs font-semibold text-[var(--accent-text)]">{a.code}</td>
                    <td className="px-4 py-2.5 text-xs text-[var(--text-primary)]">{a.name}</td>
                    <td className="px-4 py-2.5 text-xs text-[var(--text-secondary)]">Classe {a.accountClass}</td>
                    <td className="px-4 py-2.5 text-xs text-[var(--text-secondary)]">{a.type}</td>
                    <td className="px-5 py-2.5 text-right text-[11px] text-[var(--text-muted)]">
                      {a.isSystem ? 'SCF standard' : 'Personnalisé'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>
      )}

      {subTab === 'balance' && (
        <Panel className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <th className="px-5 py-3 font-medium">Compte</th>
                <th className="px-4 py-3 font-medium">Intitulé</th>
                <th className="px-4 py-3 font-medium text-right">Total Débit</th>
                <th className="px-4 py-3 font-medium text-right">Total Crédit</th>
                <th className="px-4 py-3 font-medium text-right">Solde Débit</th>
                <th className="px-5 py-3 font-medium text-right">Solde Crédit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {(trial?.rows ?? []).map((r) => (
                <tr key={r.accountCode}>
                  <td className="px-5 py-2.5 font-mono-tabular text-xs text-[var(--accent-text)]">{r.accountCode}</td>
                  <td className="px-4 py-2.5 text-xs text-[var(--text-primary)]">{r.accountName}</td>
                  <td className="px-4 py-2.5 text-right text-xs"><CurrencyText minorUnits={r.totalDebitMinor} /></td>
                  <td className="px-4 py-2.5 text-right text-xs"><CurrencyText minorUnits={r.totalCreditMinor} /></td>
                  <td className="px-4 py-2.5 text-right text-xs"><CurrencyText minorUnits={r.debitBalanceMinor} /></td>
                  <td className="px-5 py-2.5 text-right text-xs"><CurrencyText minorUnits={r.creditBalanceMinor} /></td>
                </tr>
              ))}
              {(!trial || trial.rows.length === 0) && (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs text-[var(--text-secondary)]">
                    Aucun mouvement comptable sur la période sélectionnée.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Panel>
      )}

      {subTab === 'statements' && statements && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel className="p-5 space-y-3">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[var(--accent-text)]" />
              <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">Compte de Résultat (synthèse)</h3>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between py-1 border-b border-[var(--border-subtle)]">
                <span className="text-[var(--text-secondary)]">Total Produits (Classe 7)</span>
                <CurrencyText minorUnits={statements.totalRevenueMinor} className="font-semibold text-[var(--success)]" />
              </div>
              <div className="flex justify-between py-1 border-b border-[var(--border-subtle)]">
                <span className="text-[var(--text-secondary)]">Total Charges (Classe 6)</span>
                <CurrencyText minorUnits={statements.totalExpenseMinor} className="font-semibold text-[var(--danger)]" />
              </div>
              <div className="flex justify-between py-2 text-sm">
                <span className="font-semibold text-[var(--text-primary)]">Résultat net comptable</span>
                <CurrencyText minorUnits={statements.netResultMinor} className="font-bold text-[var(--accent-text)]" />
              </div>
            </div>
          </Panel>
          <Panel className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">Bilan (synthèse)</h3>
              <StatusText
                label={statements.isBalanced ? 'Actif = Passif' : 'Déséquilibré'}
                tone={statements.isBalanced ? 'success' : 'danger'}
              />
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between py-1 border-b border-[var(--border-subtle)]">
                <span className="text-[var(--text-secondary)]">Total Actif</span>
                <CurrencyText minorUnits={statements.totalAssetsMinor} className="font-semibold" />
              </div>
              <div className="flex justify-between py-1 border-b border-[var(--border-subtle)]">
                <span className="text-[var(--text-secondary)]">Total Passif (Dettes)</span>
                <CurrencyText minorUnits={statements.totalLiabilitiesMinor} className="font-semibold" />
              </div>
              <div className="flex justify-between py-1 border-b border-[var(--border-subtle)]">
                <span className="text-[var(--text-secondary)]">Capitaux propres (+ résultat net)</span>
                <CurrencyText minorUnits={statements.totalEquityMinor + statements.netResultMinor} className="font-semibold" />
              </div>
              <div className="flex justify-between py-2">
                <span className="text-[var(--text-muted)]">Écart de contrôle</span>
                <CurrencyText minorUnits={statements.balanceCheckMinor} />
              </div>
            </div>
          </Panel>
        </div>
      )}

      {/* Create Double-Entry Modal */}
      <Modal open={entryModalOpen} title="Nouvelle écriture comptable (partie double SCF)" onClose={() => setEntryModalOpen(false)} wide>
        <form onSubmit={handleCreateEntry} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Date">
              <input type="date" required value={entryDate} onChange={(e) => setEntryDate(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Journal">
              <select value={journalCode} onChange={(e) => setJournalCode(e.target.value as JournalCode)} className={inputCls}>
                {Object.entries(JOURNAL_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{k} — {v}</option>
                ))}
              </select>
            </Field>
            <Field label="Référence pièce (opt.)">
              <input value={entryRef} onChange={(e) => setEntryRef(e.target.value)} className={inputCls} placeholder="Ex. FAC-2026-001" />
            </Field>
          </div>
          <Field label="Libellé de l’écriture">
            <input required value={entryDesc} onChange={(e) => setEntryDesc(e.target.value)} className={inputCls} placeholder="Ex. Constatation prestation chantier peinture" />
          </Field>

          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
            {draftLines.map((line, idx) => (
              <div key={idx} className="grid gap-2 sm:grid-cols-12 items-end">
                <div className="sm:col-span-4">
                  <Field label={idx === 0 ? 'Compte SCF' : ''}>
                    <select
                      value={line.accountCode}
                      onChange={(e) => setDraftLines((prev) => prev.map((x, i) => (i === idx ? { ...x, accountCode: e.target.value } : x)))}
                      className={inputCls}
                    >
                      {accounts.map((a) => (
                        <option key={a.code} value={a.code}>{a.code} — {a.name}</option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div className="sm:col-span-3">
                  <Field label={idx === 0 ? 'Libellé ligne' : ''}>
                    <input
                      value={line.label}
                      onChange={(e) => setDraftLines((prev) => prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))}
                      className={inputCls}
                      placeholder="Détail"
                    />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field label={idx === 0 ? 'Débit (DA)' : ''}>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={line.debitDzd}
                      onChange={(e) =>
                        setDraftLines((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, debitDzd: e.target.value, creditDzd: e.target.value ? '' : x.creditDzd } : x))
                        )
                      }
                      className={inputCls}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field label={idx === 0 ? 'Crédit (DA)' : ''}>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={line.creditDzd}
                      onChange={(e) =>
                        setDraftLines((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, creditDzd: e.target.value, debitDzd: e.target.value ? '' : x.debitDzd } : x))
                        )
                      }
                      className={inputCls}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-1">
                  {draftLines.length > 2 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Retirer la ligne"
                      onClick={() => setDraftLines((prev) => prev.filter((_, i) => i !== idx))}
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
              onClick={() => setDraftLines((prev) => [...prev, { accountCode: '4457', label: '', debitDzd: '', creditDzd: '' }])}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Ajouter une ligne</span>
            </Button>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <StatusText
              label={draftTotals.balanced ? 'Écriture équilibrée' : `Écart : ${formatMoney(Math.abs(draftTotals.diffMinor))}`}
              tone={draftTotals.balanced ? 'success' : 'warning'}
            />
            <div className="flex gap-4 font-mono-tabular">
              <span>Débit : <strong className="text-[var(--text-primary)]">{formatMoney(draftTotals.debitMinor)}</strong></span>
              <span>Crédit : <strong className="text-[var(--text-primary)]">{formatMoney(draftTotals.creditMinor)}</strong></span>
            </div>
          </div>

          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setEntryModalOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={!draftTotals.balanced}>Valider l’écriture</Button>
          </div>
        </form>
      </Modal>

      {/* Add SCF Account Modal */}
      <Modal open={accModalOpen} title="Ajouter un compte SCF" onClose={() => setAccModalOpen(false)}>
        <form onSubmit={handleCreateAccount} className="space-y-4">
          <Field label="Code compte (ex. 4111, 5121, 605)">
            <input required pattern="^[1-7][0-9]{2,6}$" value={accCode} onChange={(e) => setAccCode(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Intitulé du compte">
            <input required value={accName} onChange={(e) => setAccName(e.target.value)} className={inputCls} placeholder="Ex. Clients secteur public" />
          </Field>
          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setAccModalOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary">Créer le compte</Button>
          </div>
        </form>
      </Modal>

      {/* Reversal Modal */}
      <Modal open={Boolean(reverseTarget)} title={`Extourner ${reverseTarget?.entryNumber || ''}`} onClose={() => setReverseTarget(null)}>
        {reverseTarget && (
          <form onSubmit={handleReverseEntry} className="space-y-4">
            <p className="text-xs text-[var(--text-secondary)]">
              L’écriture originale ne sera pas supprimée. Une contre-écriture équilibrée inversant débits et crédits sera créée pour garantir une traçabilité comptable intégrale.
            </p>
            <Field label="Motif d’extourne (obligatoire)">
              <input required minLength={3} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} className={inputCls} placeholder="Ex. Erreur de compte ou facture annulée" />
            </Field>
            <div className="flex justify-end gap-3">
              <Button variant="ghost" onClick={() => setReverseTarget(null)}>Annuler</Button>
              <Button type="submit" variant="danger">Confirmer l’extourne</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
