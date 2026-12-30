/**
 * Country-aware accounting, tax, currency, and regulatory localization architecture.
 *
 * Honesty & compliance guarantee:
 * - Only Algeria ('DZ') is marked 'IMPLEMENTED_PENDING_CPA_SIGNOFF' because SCF accounts,
 *   TVA rates (19% / 9% / 0%), G50 monthly filing rules, and the 1,000,000 DZD cash rule
 *   are actively wired in the codebase.
 * - Other countries ('FR', 'BE', 'CA', 'GB', 'US') are explicit architectural localization
 *   packs marked 'FRAMEWORK_ONLY' — they must NEVER be represented as legally certified
 *   until their statutory tax/payroll rules are implemented and independently validated.
 */

export type CountryCode = 'DZ' | 'FR' | 'BE' | 'CA' | 'GB' | 'US';

export type LocalizationStatus =
  | 'IMPLEMENTED_PENDING_CPA_SIGNOFF'
  | 'FRAMEWORK_ONLY';

export interface LocalizationPack {
  countryCode: CountryCode;
  countryName: string;
  defaultLocale: string;
  defaultLanguage: 'fr' | 'en';
  defaultCurrency: 'DZD' | 'EUR' | 'CAD' | 'GBP' | 'USD';
  accountingStandard: string;
  taxAuthority: string;
  vatLabel: string;
  standardRatesPct: number[];
  filingCycle: string;
  fiscalIdentifiers: string[];
  status: LocalizationStatus;
  cashDeductibilityThresholdMajor?: number;
  notes: string;
}

export const LOCALIZATION_PACKS: ReadonlyArray<LocalizationPack> = [
  {
    countryCode: 'DZ',
    countryName: 'Algérie',
    defaultLocale: 'fr-DZ',
    defaultLanguage: 'fr',
    defaultCurrency: 'DZD',
    accountingStandard: 'SCF (Système Comptable Financier)',
    taxAuthority: 'DGI — Direction Générale des Impôts (Jibayatic)',
    vatLabel: 'TVA',
    standardRatesPct: [19, 9, 0],
    filingCycle: 'Déclaration mensuelle G50 (au plus tard le 20 du mois suivant)',
    fiscalIdentifiers: ['NIF', 'NIS', 'RC', 'AI'],
    status: 'IMPLEMENTED_PENDING_CPA_SIGNOFF',
    cashDeductibilityThresholdMajor: 1_000_000,
    notes:
      'TAP abrogée intégrée. La TVA n’est pas déductible sur les factures fournisseurs réglées en espèces au-delà de 1 000 000 DA TTC. Validation finale par expert-comptable agréé recommandée avant dépôt réglementaire.',
  },
  {
    countryCode: 'FR',
    countryName: 'France',
    defaultLocale: 'fr-FR',
    defaultLanguage: 'fr',
    defaultCurrency: 'EUR',
    accountingStandard: 'PCG (Plan Comptable Général)',
    taxAuthority: 'DGFiP',
    vatLabel: 'TVA',
    standardRatesPct: [20, 10, 5.5, 2.1, 0],
    filingCycle: 'CA3 mensuelle/trimestrielle (architecture prévue)',
    fiscalIdentifiers: ['SIREN', 'SIRET', 'TVA Intracommunautaire'],
    status: 'FRAMEWORK_ONLY',
    notes: 'Profil d’architecture uniquement. Les règles FEC, facturation électronique et paie française ne sont pas encore certifiées.',
  },
  {
    countryCode: 'BE',
    countryName: 'Belgique',
    defaultLocale: 'fr-BE',
    defaultLanguage: 'fr',
    defaultCurrency: 'EUR',
    accountingStandard: 'PCMN',
    taxAuthority: 'SPF Finances',
    vatLabel: 'TVA',
    standardRatesPct: [21, 12, 6, 0],
    filingCycle: 'Déclaration TVA mensuelle/trimestrielle (architecture prévue)',
    fiscalIdentifiers: ['BCE', 'TVA BE'],
    status: 'FRAMEWORK_ONLY',
    notes: 'Profil d’architecture uniquement. En attente d’implémentation et de validation légale belge.',
  },
  {
    countryCode: 'CA',
    countryName: 'Canada',
    defaultLocale: 'fr-CA',
    defaultLanguage: 'fr',
    defaultCurrency: 'CAD',
    accountingStandard: 'ASPE / IFRS',
    taxAuthority: 'CRA / Revenu Québec',
    vatLabel: 'TPS / TVQ / TVH',
    standardRatesPct: [5, 13, 15, 0],
    filingCycle: 'Déclaration TPS/TVQ (architecture prévue)',
    fiscalIdentifiers: ['BN', 'NEQ'],
    status: 'FRAMEWORK_ONLY',
    notes: 'Profil d’architecture uniquement. Gestion multi-provinces non encore implémentée.',
  },
  {
    countryCode: 'GB',
    countryName: 'Royaume-Uni',
    defaultLocale: 'en-GB',
    defaultLanguage: 'en',
    defaultCurrency: 'GBP',
    accountingStandard: 'FRS 102',
    taxAuthority: 'HMRC',
    vatLabel: 'VAT',
    standardRatesPct: [20, 5, 0],
    filingCycle: 'Quarterly MTD VAT (architecture prévue)',
    fiscalIdentifiers: ['CRN', 'UTR', 'VAT Number'],
    status: 'FRAMEWORK_ONLY',
    notes: 'Profil d’architecture uniquement. Making Tax Digital non encore intégré.',
  },
  {
    countryCode: 'US',
    countryName: 'États-Unis',
    defaultLocale: 'en-US',
    defaultLanguage: 'en',
    defaultCurrency: 'USD',
    accountingStandard: 'US GAAP',
    taxAuthority: 'IRS / State Revenue Agencies',
    vatLabel: 'Sales Tax',
    standardRatesPct: [0],
    filingCycle: 'State/Local Sales Tax (architecture prévue)',
    fiscalIdentifiers: ['EIN'],
    status: 'FRAMEWORK_ONLY',
    notes: 'Profil d’architecture uniquement. Nexus fiscal multi-États non encore implémenté.',
  },
];

export const LOCALIZATION_PACK_MAP: Record<CountryCode, LocalizationPack> = {
  DZ: LOCALIZATION_PACKS[0],
  FR: LOCALIZATION_PACKS[1],
  BE: LOCALIZATION_PACKS[2],
  CA: LOCALIZATION_PACKS[3],
  GB: LOCALIZATION_PACKS[4],
  US: LOCALIZATION_PACKS[5],
};

export const ALGERIA_CASH_TVA_THRESHOLD_MINOR = 1_000_000 * 100;

export interface CashTvaComplianceResult {
  deductibleAllowed: boolean;
  requiresReview: boolean;
  reason: string;
}

/**
 * Deterministic check for Algerian DGI cash payment rule on input TVA deduction:
 * invoices exceeding 1,000,000 DZD TTC settled in cash lose input TVA deductibility
 * and must be paid via bank transfer, check, or traceable deposit.
 */
export function evaluateAlgerianCashTvaRule(params: {
  amountTtcMinor: number;
  paymentMethod: string;
  currency: string;
}): CashTvaComplianceResult {
  const method = (params.paymentMethod || '').trim().toUpperCase();
  const isCash = method === 'CASH' || method === 'ESPECES' || method === 'ESPÈCES';
  const isDzd = (params.currency || 'DZD').trim().toUpperCase() === 'DZD';

  if (isDzd && isCash && params.amountTtcMinor > ALGERIA_CASH_TVA_THRESHOLD_MINOR) {
    return {
      deductibleAllowed: false,
      requiresReview: true,
      reason:
        'Montant supérieur à 1 000 000 DA TTC réglé en espèces : la déduction de la TVA est exclue selon les règles DGI (paiement bancaire ou chèque requis).',
    };
  }
  return {
    deductibleAllowed: true,
    requiresReview: false,
    reason: 'Mode de règlement conforme au seuil espèces DGI.',
  };
}
