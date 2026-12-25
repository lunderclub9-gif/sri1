import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileCheck2, Save } from 'lucide-react';
import { apiRequest } from '../../api/client';
import {
  DECLARATION_STATUS_LABELS,
  TAX_REGIME_LABELS,
  canTransitionDeclarationStatus,
  type DeclarationStatus,
  type G50PreparationResult,
  type TaxRegime,
  type TaxRule,
} from '../../domain/algerianTax';
import { formatMoney } from '../../domain/finance';
import { hasPermission } from '../../domain/rbac';
import type { RoleKey } from '../../types/domain';
import {
  Button,
  CurrencyText,
  Field,
  LoadingRows,
  MetricTile,
  Panel,
  StatusText,
  inputCls,
} from '../ui/Primitives';

interface FiscalProfileDto {
  companyName: string;
  currency: string;
  defaultTvaBps: number;
  taxRegime: TaxRegime;
  rcNumber: string;
  nif: string;
  nis: string;
  aiNumber: string;
}

interface TaxDeclarationDto {
  id: string;
  periodKey: string;
  declarationType: string;
  status: DeclarationStatus;
  taxableBaseMinor: number;
  collectedMinor: number;
  deductibleMinor: number;
  priorCreditMinor: number;
  netDueMinor: number;
  creditCarryForwardMinor: number;
  dueDate: string | null;
  reference: string;
  notes: string;
  preparedBy: string;
  updatedAt: string;
}

const NEXT_STATUS_ORDER: DeclarationStatus[] = ['PREPARED', 'REVIEWED', 'SUBMITTED', 'PAID'];

export function TaxG50Tab({ role }: { role: RoleKey }) {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [profile, setProfile] = useState<FiscalProfileDto | null>(null);
  const [g50, setG50] = useState<G50PreparationResult | null>(null);
  const [rules, setRules] = useState<TaxRule[]>([]);
  const [declarations, setDeclarations] = useState<TaxDeclarationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canEditProfile = hasPermission(role, 'admin', 'manage') || hasPermission(role, 'finance', 'approve');
  const canCreateDecl = hasPermission(role, 'finance', 'create');
  const canApproveDecl = hasPermission(role, 'finance', 'approve');

  async function load(targetMonth = month) {
    setLoading(true);
    setError(null);
    try {
      const [prof, preview, ruleList, declList] = await Promise.all([
        apiRequest<FiscalProfileDto>('/api/tax/profile'),
        apiRequest<G50PreparationResult>(`/api/tax/g50-preview?month=${encodeURIComponent(targetMonth)}`),
        apiRequest<TaxRule[]>('/api/tax/rules'),
        apiRequest<TaxDeclarationDto[]>('/api/tax/declarations'),
      ]);
      setProfile(prof);
      setG50(preview);
      setRules(ruleList);
      setDeclarations(declList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement fiscalité algérienne.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(month);
  }, [month]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setSavingProfile(true);
    setError(null);
    try {
      const updated = await apiRequest<FiscalProfileDto>('/api/tax/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          taxRegime: profile.taxRegime,
          rcNumber: profile.rcNumber,
          nif: profile.nif,
          nis: profile.nis,
          aiNumber: profile.aiNumber,
        }),
      });
      setProfile(updated);
      setNotice('Profil fiscal enregistré. Le calcul G50 a été actualisé selon ce régime.');
      await load(month);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur mise à jour profil fiscal.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handlePrepareG50() {
    setError(null);
    try {
      await apiRequest('/api/tax/declarations', {
        method: 'POST',
        body: JSON.stringify({
          periodKey: month,
          declarationType: 'G50',
        }),
      });
      setNotice(`Déclaration préparatoire G50 (${month}) enregistrée. Vérification par votre comptable requise avant dépôt.`);
      await load(month);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’enregistrer cette déclaration.');
    }
  }

  async function handleAdvanceStatus(decl: TaxDeclarationDto, target: DeclarationStatus) {
    setError(null);
    try {
      await apiRequest(`/api/tax/declarations/${decl.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: target }),
      });
      setNotice(`Déclaration ${decl.declarationType} (${decl.periodKey}) passée au statut : ${DECLARATION_STATUS_LABELS[target]}.`);
      await load(month);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transition de statut refusée.');
    }
  }

  if (loading && !g50) return <LoadingRows count={5} />;

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-4 py-3 text-xs text-[var(--warning)] flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-semibold">Avertissement légal — Calculs préparatoires indicatifs</p>
          <p className="opacity-90">
            Les taux, plafonds, échéances et préparations G50 affichés doivent obligatoirement être validés par un
            expert-comptable ou fiscaliste algérien qualifié au regard de la Loi de Finances, DGI, CNAS et CASNOS en vigueur.
            Aucune télé-déclaration automatique n’est effectuée.
          </p>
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

      {/* Fiscal Profile */}
      {profile && (
        <Panel className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">Profil fiscal de l’entreprise (Algérie)</h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Régime actif : <span className="text-[var(--text-primary)] font-medium">{TAX_REGIME_LABELS[profile.taxRegime]}</span>
              </p>
            </div>
          </div>
          <form onSubmit={handleSaveProfile} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
            <Field label="Régime fiscal">
              <select
                disabled={!canEditProfile}
                value={profile.taxRegime}
                onChange={(e) => setProfile({ ...profile, taxRegime: e.target.value as TaxRegime })}
                className={inputCls}
              >
                {Object.entries(TAX_REGIME_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </Field>
            <Field label="NIF">
              <input
                disabled={!canEditProfile}
                value={profile.nif}
                onChange={(e) => setProfile({ ...profile, nif: e.target.value })}
                className={inputCls}
                placeholder="Numéro d’Identification Fiscale"
              />
            </Field>
            <Field label="NIS">
              <input
                disabled={!canEditProfile}
                value={profile.nis}
                onChange={(e) => setProfile({ ...profile, nis: e.target.value })}
                className={inputCls}
                placeholder="Numéro d’Identification Statistique"
              />
            </Field>
            <Field label="RC">
              <input
                disabled={!canEditProfile}
                value={profile.rcNumber}
                onChange={(e) => setProfile({ ...profile, rcNumber: e.target.value })}
                className={inputCls}
                placeholder="Registre de Commerce"
              />
            </Field>
            <div className="flex gap-2 items-end">
              <div className="flex-1 min-w-0">
                <Field label="AI">
                  <input
                    disabled={!canEditProfile}
                    value={profile.aiNumber}
                    onChange={(e) => setProfile({ ...profile, aiNumber: e.target.value })}
                    className={inputCls}
                    placeholder="Article d’Imposition"
                  />
                </Field>
              </div>
              {canEditProfile && (
                <Button type="submit" variant="secondary" disabled={savingProfile}>
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingProfile ? '…' : 'Enregistrer'}</span>
                </Button>
              )}
            </div>
          </form>
        </Panel>
      )}

      {/* Monthly G50 Preparation */}
      {g50 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Préparation mensuelle G50 ({g50.periodKey})
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Échéance indicative : <span className="font-mono-tabular text-[var(--text-primary)]">{g50.indicativeDueDate}</span> — {g50.notice}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="month"
                aria-label="Mois de préparation G50"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              />
              {canCreateDecl && (
                <Button size="sm" variant="primary" onClick={handlePrepareG50}>
                  <FileCheck2 className="h-3.5 w-3.5" />
                  <span>Enregistrer comme préparée</span>
                </Button>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricTile
              label="TVA collectée (ventes)"
              value={formatMoney(g50.tvaCollectedMinor)}
              meta={`Base HT : ${formatMoney(g50.revenueHtMinor)}`}
            />
            <MetricTile
              label="TVA déductible (achats)"
              value={formatMoney(g50.tvaDeductibleMinor)}
              meta={`Charges HT : ${formatMoney(g50.deductibleExpensesHtMinor)}`}
            />
            <MetricTile
              label="Crédit antérieur reporté"
              value={formatMoney(g50.priorCreditMinor)}
            />
            <MetricTile
              label={g50.creditCarryForwardMinor > 0 ? 'Crédit TVA à reporter' : 'TVA nette à payer (est.)'}
              value={formatMoney(g50.creditCarryForwardMinor > 0 ? g50.creditCarryForwardMinor : g50.netTvaDueMinor)}
              tone={g50.applicable ? (g50.creditCarryForwardMinor > 0 ? 'success' : 'accent') : 'default'}
              meta={g50.applicable ? 'Estimation indicative' : 'Régime hors TVA'}
            />
          </div>
        </div>
      )}

      {/* Declarations Workflow */}
      <Panel className="overflow-x-auto">
        <div className="border-b border-[var(--border-subtle)] px-5 py-3 flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">Suivi des déclarations fiscales</h3>
          <span className="text-xs text-[var(--text-muted)]">{declarations.length} déclaration(s)</span>
        </div>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
              <th className="px-5 py-3 font-medium">Type / Période</th>
              <th className="px-4 py-3 font-medium">Échéance</th>
              <th className="px-4 py-3 font-medium">Statut</th>
              <th className="px-4 py-3 font-medium text-right">Net à payer</th>
              <th className="px-4 py-3 font-medium text-right">Crédit reporté</th>
              <th className="px-5 py-3 font-medium text-right">Workflow</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {declarations.map((d) => {
              const nextStep = NEXT_STATUS_ORDER.find((st) => st !== d.status && canTransitionDeclarationStatus(d.status, st));
              return (
                <tr key={d.id}>
                  <td className="px-5 py-3">
                    <p className="font-mono-tabular text-xs font-semibold text-[var(--text-primary)]">{d.declarationType} — {d.periodKey}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">Préparée par {d.preparedBy}</p>
                  </td>
                  <td className="px-4 py-3 font-mono-tabular text-xs text-[var(--text-secondary)]">{d.dueDate || '—'}</td>
                  <td className="px-4 py-3">
                    <StatusText
                      label={DECLARATION_STATUS_LABELS[d.status]}
                      tone={d.status === 'PAID' || d.status === 'SUBMITTED' ? 'success' : d.status === 'REVIEWED' ? 'accent' : 'warning'}
                    />
                  </td>
                  <td className="px-4 py-3 text-right text-xs"><CurrencyText minorUnits={d.netDueMinor} /></td>
                  <td className="px-4 py-3 text-right text-xs text-[var(--success)]"><CurrencyText minorUnits={d.creditCarryForwardMinor} /></td>
                  <td className="px-5 py-3 text-right">
                    {canApproveDecl && nextStep && (
                      <Button size="sm" variant="secondary" onClick={() => handleAdvanceStatus(d, nextStep)}>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{DECLARATION_STATUS_LABELS[nextStep]}</span>
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
            {declarations.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-8 text-center text-xs text-[var(--text-secondary)]">
                  Aucune déclaration enregistrée. Utilisez le bouton « Enregistrer comme préparée » ci-dessus pour archiver un brouillon G50.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Panel>

      {/* Versioned Algerian Tax Rules Catalog */}
      <Panel className="overflow-x-auto">
        <div className="border-b border-[var(--border-subtle)] px-5 py-3">
          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Référentiel versionné des règles fiscales (Algérie)
          </h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Centralisé en base de données avec date d’effet et statut de validation professionnelle.
          </p>
        </div>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
              <th className="px-5 py-3 font-medium">Règle</th>
              <th className="px-4 py-3 font-medium">Type</th>
              <th className="px-4 py-3 font-medium text-right">Taux</th>
              <th className="px-4 py-3 font-medium">Effet</th>
              <th className="px-4 py-3 font-medium">Référence</th>
              <th className="px-5 py-3 font-medium">Validation</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {rules.map((r) => (
              <tr key={r.id}>
                <td className="px-5 py-2.5">
                  <p className="text-xs font-medium text-[var(--text-primary)]">{r.name}</p>
                  <p className="font-mono-tabular text-[10px] text-[var(--text-muted)]">{r.ruleKey}</p>
                </td>
                <td className="px-4 py-2.5 text-xs text-[var(--text-secondary)]">{r.taxType}</td>
                <td className="px-4 py-2.5 text-right font-mono-tabular text-xs font-semibold">
                  {r.calculationMethod === 'PROGRESSIVE_SCALE' ? 'Barème' : `${(r.rateBps / 100).toFixed(2)}%`}
                </td>
                <td className="px-4 py-2.5 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                  {r.effectiveFrom}{r.effectiveTo ? ` → ${r.effectiveTo}` : ''}
                </td>
                <td className="px-4 py-2.5 text-[11px] text-[var(--text-muted)] max-w-xs truncate" title={r.legalReference}>
                  {r.legalReference || '—'}
                </td>
                <td className="px-5 py-2.5">
                  <StatusText
                    label={
                      r.validationStatus === 'VALIDATED'
                        ? 'Validée'
                        : r.validationStatus === 'DEPRECATED'
                        ? 'Obsolète'
                        : 'À valider'
                    }
                    tone={
                      r.validationStatus === 'VALIDATED'
                        ? 'success'
                        : r.validationStatus === 'DEPRECATED'
                        ? 'neutral'
                        : 'warning'
                    }
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}
