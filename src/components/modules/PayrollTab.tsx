import React, { useEffect, useState } from 'react';
import { Download, Plus, Wallet, Clock, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { apiRequest, getMemoryToken } from '../../api/client';
import { formatMoney } from '../../domain/finance';
import { hasPermission } from '../../domain/rbac';
import { generateIdempotencyKey } from '../../domain/sync';
import type { BankAccount, Employee, RoleKey } from '../../types/domain';
import { Button, Field, LoadingRows, Modal, Panel, StatusText, inputCls } from '../ui/Primitives';

interface AttendanceRow {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  workDate: string;
  status: 'PRESENT' | 'ABSENT' | 'LATE' | 'LEAVE';
  hoursWorked: number;
  overtimeHours: number;
  notes: string;
}

interface PayrollItemRow {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  roleTitle: string;
  baseSalaryMinor: number;
  overtimeHours: number;
  overtimeMinor: number;
  bonusMinor: number;
  totalDeductionsMinor: number;
  grossMinor: number;
  netPayableMinor: number;
  paidMinor: number;
  remainingMinor: number;
  status: 'UNPAID' | 'PARTIAL' | 'PAID';
}

interface PayrollRunRow {
  id: string;
  periodKey: string;
  status: 'DRAFT' | 'VALIDATED' | 'PARTIAL' | 'PAID';
  totalGrossMinor: number;
  totalDeductionsMinor: number;
  totalNetMinor: number;
  totalPaidMinor: number;
  totalRemainingMinor: number;
  validationStatus: string;
  notes: string;
  items: PayrollItemRow[];
}

export function PayrollTab({ employees, role }: { employees: Employee[]; role: RoleKey }) {
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [runs, setRuns] = useState<PayrollRunRow[]>([]);
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [attOpen, setAttOpen] = useState(false);
  const [attEmpId, setAttEmpId] = useState('');
  const [attDate, setAttDate] = useState(new Date().toISOString().slice(0, 10));
  const [attStatus, setAttStatus] = useState<'PRESENT' | 'ABSENT' | 'LATE' | 'LEAVE'>('PRESENT');
  const [attHours, setAttHours] = useState('8');
  const [attOvertime, setAttOvertime] = useState('0');
  const [attNotes, setAttNotes] = useState('');

  const [runOpen, setRunOpen] = useState(false);
  const [runPeriod, setRunPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [runNotes, setRunNotes] = useState('');

  const [payTarget, setPayTarget] = useState<PayrollItemRow | null>(null);
  const [payAccountId, setPayAccountId] = useState('');
  const [payAmountDzd, setPayAmountDzd] = useState('');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [payMethod, setPayMethod] = useState<'BANK_TRANSFER' | 'CHECK' | 'CASH' | 'CARD'>('BANK_TRANSFER');
  const [payRef, setPayRef] = useState('');
  const [busy, setBusy] = useState(false);

  const canCreateHr = hasPermission(role, 'hr', 'create');
  const canPay = hasPermission(role, 'finance', 'create');
  const canExport = hasPermission(role, 'reports', 'export');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const [attRes, runRes, finRes] = await Promise.all([
        apiRequest<{ records: AttendanceRow[] }>(`/api/hr/attendance?period=${encodeURIComponent(period)}`),
        apiRequest<{ runs: PayrollRunRow[] }>('/api/hr/payroll/runs'),
        hasPermission(role, 'finance', 'view')
          ? apiRequest<{ accounts: BankAccount[] }>('/api/finance/summary')
          : Promise.resolve({ accounts: [] as BankAccount[] }),
      ]);
      setAttendance(attRes.records);
      setRuns(runRes.runs);
      setAccounts(finRes.accounts);
      if (!attEmpId && employees.length > 0) setAttEmpId(employees[0].id);
      if (!payAccountId && finRes.accounts.length > 0) setPayAccountId(finRes.accounts[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger les données de paie.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [period]);

  async function handleSaveAttendance(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/hr/attendance', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: attEmpId,
          workDate: attDate,
          status: attStatus,
          hoursWorked: Number(attHours) || 0,
          overtimeHours: Number(attOvertime) || 0,
          notes: attNotes.trim(),
        }),
      });
      setAttOpen(false);
      setAttNotes('');
      setNotice('Pointage enregistré.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du pointage.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateRun(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/hr/payroll/runs', {
        method: 'POST',
        body: JSON.stringify({ periodKey: runPeriod, notes: runNotes.trim() || undefined }),
      });
      setRunOpen(false);
      setRunNotes('');
      setNotice(`Cycle de paie ${runPeriod} généré à partir des salaires et heures supplémentaires enregistrés.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de créer le cycle de paie.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePayItem(e: React.FormEvent) {
    e.preventDefault();
    if (!payTarget) return;
    setBusy(true);
    setError('');
    setNotice('');
    const amountMinor = Math.round((Number(payAmountDzd.replace(',', '.')) || 0) * 100);
    try {
      await apiRequest(`/api/hr/payroll/items/${payTarget.id}/pay`, {
        method: 'POST',
        headers: { 'Idempotency-Key': generateIdempotencyKey('ppay') },
        body: JSON.stringify({
          accountId: payAccountId,
          amountMinor,
          paymentDate: payDate,
          method: payMethod,
          reference: payRef.trim(),
        }),
      });
      setPayTarget(null);
      setPayRef('');
      setNotice(`Versement de ${formatMoney(amountMinor)} enregistré (dépense SALAIRE générée).`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Paiement impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadXlsx(runId?: string) {
    setError('');
    try {
      const qs = runId ? `?runId=${encodeURIComponent(runId)}` : '';
      const token = getMemoryToken();
      const res = await fetch(`/api/hr/payroll/export/xlsx${qs}`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Échec de génération du classeur Excel.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `revetement-paie-${runId || period}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice('Classeur Excel 5 feuilles téléchargé.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export Excel impossible.');
    }
  }

  if (loading) return <LoadingRows count={3} />;

  const latestRun = runs[0] || null;

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[var(--warning)]/35 bg-[var(--warning-soft)] px-4 py-3 text-xs text-[var(--text-primary)] flex items-start gap-2.5">
        <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--warning)] mt-0.5" />
        <p>
          Les montants de paie sont calculés en centimes entiers à partir de vos paramètres internes. Aucun taux légal algérien CNAS/IRG n’est appliqué automatiquement : toute estimation sociale ou fiscale reste marquée <strong>REQUIRES_PROFESSIONAL_VALIDATION</strong> jusqu’à validation par votre comptable.
        </p>
      </div>

      {notice && <div className="rounded-xl border border-[var(--success)]/40 bg-[var(--success)]/10 px-4 py-2.5 text-xs text-[var(--text-primary)] flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-[var(--success)]" />{notice}</div>}
      {error && <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-2.5 text-xs text-[var(--danger)]">{error}</div>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label className="text-xs text-[var(--text-secondary)]">Période pointage :</label>
          <input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className={`${inputCls} w-44 py-1.5`} />
        </div>
        <div className="flex flex-wrap gap-2">
          {canCreateHr && (
            <Button size="sm" variant="secondary" onClick={() => setAttOpen(true)}>
              <Clock className="h-3.5 w-3.5" />
              <span>Enregistrer un pointage</span>
            </Button>
          )}
          {canCreateHr && (
            <Button size="sm" variant="primary" onClick={() => setRunOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              <span>Nouveau cycle de paie</span>
            </Button>
          )}
          {canExport && (
            <Button size="sm" variant="secondary" onClick={() => void handleDownloadXlsx(latestRun?.id)}>
              <Download className="h-3.5 w-3.5" />
              <span>Export Excel (5 feuilles)</span>
            </Button>
          )}
        </div>
      </div>

      <Panel className="overflow-x-auto">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div>
            <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">Cycles de paie</h3>
            <p className="text-xs text-[var(--text-secondary)]">Brut, retenues configurables, net à payer et versements partiels reliés à la trésorerie.</p>
          </div>
          {runs.length > 0 && canExport && (
            <Button size="sm" variant="ghost" onClick={() => void handleDownloadXlsx()}>
              <Download className="h-3.5 w-3.5" />
              <span>Tout exporter</span>
            </Button>
          )}
        </div>
        {runs.length === 0 ? (
          <p className="px-5 py-8 text-sm text-[var(--text-secondary)] text-center">Aucun cycle de paie créé. Renseignez les salaires de base dans les fiches collaborateurs puis cliquez sur « Nouveau cycle de paie ».</p>
        ) : (
          <div className="space-y-4 p-4">
            {runs.map((run) => (
              <div key={run.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="font-display text-sm font-semibold text-[var(--text-primary)]">Période {run.periodKey}</span>
                    <StatusText
                      label={run.status === 'PAID' ? 'Payée' : run.status === 'PARTIAL' ? 'Partielle' : run.status === 'VALIDATED' ? 'Validée' : 'Brouillon'}
                      tone={run.status === 'PAID' ? 'success' : run.status === 'PARTIAL' ? 'warning' : 'neutral'}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs font-mono-tabular">
                    <span className="text-[var(--text-secondary)]">Brut : <strong className="text-[var(--text-primary)]">{formatMoney(run.totalGrossMinor)}</strong></span>
                    <span className="text-[var(--text-secondary)]">Net : <strong className="text-[var(--accent)]">{formatMoney(run.totalNetMinor)}</strong></span>
                    <span className="text-[var(--text-secondary)]">Versé : <strong className="text-[var(--success)]">{formatMoney(run.totalPaidMinor)}</strong></span>
                    {canExport && (
                      <Button size="sm" variant="ghost" onClick={() => void handleDownloadXlsx(run.id)} title="Exporter ce cycle en Excel">
                        <Download className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[700px]">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                        <th className="py-2 pr-3 font-medium">Collaborateur</th>
                        <th className="py-2 px-2 text-right font-medium">Base</th>
                        <th className="py-2 px-2 text-right font-medium">H. sup.</th>
                        <th className="py-2 px-2 text-right font-medium">Brut</th>
                        <th className="py-2 px-2 text-right font-medium">Retenues</th>
                        <th className="py-2 px-2 text-right font-medium">Net</th>
                        <th className="py-2 px-2 text-right font-medium">Reste</th>
                        <th className="py-2 pl-2 text-right font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]/60">
                      {run.items.map((item) => (
                        <tr key={item.id}>
                          <td className="py-2.5 pr-3">
                            <p className="font-medium text-[var(--text-primary)]">{item.employeeName}</p>
                            <p className="text-[11px] text-[var(--text-muted)]">{item.employeeCode} · {item.roleTitle}</p>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono-tabular">{formatMoney(item.baseSalaryMinor)}</td>
                          <td className="py-2.5 px-2 text-right font-mono-tabular">{item.overtimeHours} h</td>
                          <td className="py-2.5 px-2 text-right font-mono-tabular">{formatMoney(item.grossMinor)}</td>
                          <td className="py-2.5 px-2 text-right font-mono-tabular">{formatMoney(item.totalDeductionsMinor)}</td>
                          <td className="py-2.5 px-2 text-right font-mono-tabular font-semibold text-[var(--text-primary)]">{formatMoney(item.netPayableMinor)}</td>
                          <td className="py-2.5 px-2 text-right font-mono-tabular text-[var(--warning)]">{formatMoney(item.remainingMinor)}</td>
                          <td className="py-2.5 pl-2 text-right">
                            {item.status === 'PAID' ? (
                              <StatusText label="Soldé" tone="success" />
                            ) : canPay && accounts.length > 0 ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setPayTarget(item);
                                  setPayAmountDzd((item.remainingMinor / 100).toFixed(2));
                                  setPayAccountId(accounts[0].id);
                                }}
                              >
                                <Wallet className="h-3 w-3" />
                                <span>Verser</span>
                              </Button>
                            ) : (
                              <StatusText label={item.status === 'PARTIAL' ? 'Partiel' : 'Impayé'} tone="warning" />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel className="overflow-x-auto">
        <div className="border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">Pointages du mois ({period})</h3>
        </div>
        <table className="w-full text-left text-xs min-w-[620px]">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
              <th className="px-5 py-2.5 font-medium">Date</th>
              <th className="px-4 py-2.5 font-medium">Collaborateur</th>
              <th className="px-4 py-2.5 font-medium">Statut</th>
              <th className="px-4 py-2.5 text-right font-medium">Heures</th>
              <th className="px-4 py-2.5 text-right font-medium">H. sup.</th>
              <th className="px-5 py-2.5 font-medium">Note</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {attendance.length === 0 ? (
              <tr><td colSpan={6} className="px-5 py-6 text-center text-[var(--text-secondary)]">Aucun pointage enregistré pour {period}.</td></tr>
            ) : (
              attendance.map((row) => (
                <tr key={row.id}>
                  <td className="px-5 py-2.5 font-mono-tabular">{row.workDate}</td>
                  <td className="px-4 py-2.5 text-[var(--text-primary)]">{row.employeeName} <span className="text-[var(--text-muted)]">({row.employeeCode})</span></td>
                  <td className="px-4 py-2.5">
                    <StatusText
                      label={row.status === 'PRESENT' ? 'Présent' : row.status === 'ABSENT' ? 'Absent' : row.status === 'LATE' ? 'Retard' : 'Congé'}
                      tone={row.status === 'PRESENT' ? 'success' : row.status === 'ABSENT' ? 'danger' : 'warning'}
                    />
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular">{row.hoursWorked} h</td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular">{row.overtimeHours} h</td>
                  <td className="px-5 py-2.5 text-[var(--text-secondary)]">{row.notes || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Panel>

      <Modal open={attOpen} title="Enregistrer un pointage" onClose={() => setAttOpen(false)}>
        <form onSubmit={handleSaveAttendance} className="space-y-4">
          <Field label="Collaborateur">
            <select required value={attEmpId} onChange={(e) => setAttEmpId(e.target.value)} className={inputCls}>
              {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeCode})</option>)}
            </select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date"><input type="date" required value={attDate} onChange={(e) => setAttDate(e.target.value)} className={inputCls} /></Field>
            <Field label="Statut">
              <select value={attStatus} onChange={(e) => setAttStatus(e.target.value as typeof attStatus)} className={inputCls}>
                <option value="PRESENT">Présent</option>
                <option value="LATE">Retard</option>
                <option value="ABSENT">Absent</option>
                <option value="LEAVE">Congé</option>
              </select>
            </Field>
            <Field label="Heures travaillées"><input type="number" min="0" max="24" step="0.5" value={attHours} onChange={(e) => setAttHours(e.target.value)} className={inputCls} /></Field>
            <Field label="Heures supplémentaires"><input type="number" min="0" max="16" step="0.5" value={attOvertime} onChange={(e) => setAttOvertime(e.target.value)} className={inputCls} /></Field>
          </div>
          <Field label="Observation"><input value={attNotes} onChange={(e) => setAttNotes(e.target.value)} className={inputCls} /></Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAttOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={busy}>Enregistrer</Button>
          </div>
        </form>
      </Modal>

      <Modal open={runOpen} title="Nouveau cycle de paie mensuel" onClose={() => setRunOpen(false)}>
        <form onSubmit={handleCreateRun} className="space-y-4">
          <Field label="Période (AAAA-MM)"><input type="month" required value={runPeriod} onChange={(e) => setRunPeriod(e.target.value)} className={inputCls} /></Field>
          <Field label="Notes (optionnel)"><input value={runNotes} onChange={(e) => setRunNotes(e.target.value)} placeholder="Validation comptable requise pour les charges" className={inputCls} /></Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRunOpen(false)}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={busy}>Générer la paie</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(payTarget)} title={payTarget ? `Verser salaire — ${payTarget.employeeName}` : ''} onClose={() => setPayTarget(null)}>
        <form onSubmit={handlePayItem} className="space-y-4">
          {payTarget && (
            <p className="text-xs text-[var(--text-secondary)]">
              Reste net à verser : <strong className="text-[var(--accent)] font-mono-tabular">{formatMoney(payTarget.remainingMinor)}</strong>
            </p>
          )}
          <Field label="Compte débité">
            <select required value={payAccountId} onChange={(e) => setPayAccountId(e.target.value)} className={inputCls}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({formatMoney(a.balanceMinor)})</option>)}
            </select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Montant (DA)"><input type="number" step="0.01" min="1" required value={payAmountDzd} onChange={(e) => setPayAmountDzd(e.target.value)} className={inputCls} /></Field>
            <Field label="Date"><input type="date" required value={payDate} onChange={(e) => setPayDate(e.target.value)} className={inputCls} /></Field>
            <Field label="Mode">
              <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)} className={inputCls}>
                <option value="BANK_TRANSFER">Virement bancaire</option>
                <option value="CASH">Espèces</option>
                <option value="CHECK">Chèque</option>
                <option value="CARD">Carte</option>
              </select>
            </Field>
            <Field label="Référence"><input value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="N° virement / chèque" className={inputCls} /></Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setPayTarget(null)}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={busy}>Confirmer le versement</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
