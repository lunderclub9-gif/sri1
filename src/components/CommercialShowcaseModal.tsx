import React, { useState } from 'react';
import { Globe, Laptop, Smartphone, ArrowRight } from 'lucide-react';
import {
  COMMERCIAL_PLANS,
  computeMonthlyEquivalentMajor,
  computePlanTotalMajor,
  formatMajorCurrency,
  type BillingCycle,
  type CommercialCurrency,
} from '../domain/plans';
import { Button, FilterTabs, Modal } from './ui/Primitives';

interface CommercialShowcaseModalProps {
  open: boolean;
  onClose: () => void;
  onSelectRegister: () => void;
}

const PLATFORM_LABELS: Record<'WEB' | 'WINDOWS' | 'ANDROID', string> = {
  WEB: 'Web',
  WINDOWS: 'Windows',
  ANDROID: 'Android',
};

export function CommercialShowcaseModal({
  open,
  onClose,
  onSelectRegister,
}: CommercialShowcaseModalProps) {
  const [cycle, setCycle] = useState<BillingCycle>('ANNUAL');
  const [currency, setCurrency] = useState<CommercialCurrency>('DZD');

  return (
    <Modal open={open} title="Offres commerciales REVÊTEMENT" onClose={onClose} wide>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
          <div className="space-y-1">
            <p className="text-sm text-[var(--text-primary)] font-medium">
              Un seul ERP pour gérer vos chantiers, finances, stocks, équipes et contrats.
            </p>
            <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                Web &amp; PWA
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5">
                <Laptop className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                Poste Windows
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                Application Android
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <FilterTabs<BillingCycle>
              items={[
                { key: 'MONTHLY', label: 'Mensuel' },
                { key: 'ANNUAL', label: 'Annuel (−20 %)' },
              ]}
              active={cycle}
              onChange={setCycle}
            />
            <select
              aria-label="Devise"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CommercialCurrency)}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)]"
            >
              <option value="DZD">DZD</option>
              <option value="EUR">EUR</option>
              <option value="USD">USD</option>
            </select>
          </div>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2">
          {COMMERCIAL_PLANS.map((plan) => {
            const monthlyEq = computeMonthlyEquivalentMajor(plan.code, cycle, currency);
            const totalBilled = computePlanTotalMajor(plan.code, cycle, currency);
            return (
              <div
                key={plan.code}
                className={`rounded-2xl border p-4 space-y-3 ${
                  plan.highlighted
                    ? 'border-[var(--accent-hover)]/60 bg-[var(--bg-panel-elevated)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-input)]/40'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h4 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                    {plan.name}
                  </h4>
                  {plan.highlighted && (
                    <span className="text-[11px] font-medium text-[var(--accent-text)]">
                      Recommandé
                    </span>
                  )}
                </div>
                <p className="text-xs text-[var(--text-secondary)]">{plan.audience}</p>
                <div className="font-mono-tabular text-xl font-bold text-[var(--text-primary)]">
                  {monthlyEq === 0 ? 'Gratuit' : formatMajorCurrency(monthlyEq, currency)}
                  {monthlyEq > 0 && (
                    <span className="ml-1 text-xs font-normal text-[var(--text-secondary)]">
                      / mois HT
                    </span>
                  )}
                </div>
                <p className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                  {plan.trialDays
                    ? `${plan.trialDays} jours d’évaluation`
                    : cycle === 'ANNUAL'
                    ? `${formatMajorCurrency(totalBilled, currency)} / an`
                    : 'Sans engagement annuel'}
                </p>
                <div className="border-t border-[var(--border-subtle)] pt-2.5 text-[11px] text-[var(--text-secondary)]">
                  {plan.maxUsers} utilisateurs · {plan.maxDevices} postes · {plan.maxCompanies}{' '}
                  {plan.maxCompanies > 1 ? 'sociétés' : 'société'} ·{' '}
                  {plan.platforms.map((p) => PLATFORM_LABELS[p]).join(', ')}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4">
          <p className="text-xs text-[var(--text-secondary)]">
            Personnalisation aux couleurs de votre entreprise, fonctionnement hors-ligne et licences sécurisées.
          </p>
          <Button
            variant="primary"
            type="button"
            onClick={() => {
              onClose();
              onSelectRegister();
            }}
          >
            <span>Créer un compte</span>
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </Modal>
  );
}
