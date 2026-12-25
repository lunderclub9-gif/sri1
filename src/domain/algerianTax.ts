/**
 * Centralized, versioned Algerian tax & fiscal rules engine.
 *
 * IMPORTANT LEGAL NOTICE:
 * Tax rates, thresholds, exemptions, and deadlines MUST NOT be hardcoded
 * across application modules. All defaults in this catalog are explicitly
 * flagged as `REQUIRES_PROFESSIONAL_VALIDATION` and must be verified by a
 * qualified Algerian expert-comptable or fiscaliste against current DGI,
 * Journal Officiel, CNAS, and CASNOS texts before legal filing.
 */

export type TaxRegime = 'REEL_TVA' | 'IFU' | 'EXEMPT';
export type TaxType = 'TVA' | 'IBS' | 'IRG' | 'IFU' | 'TIMBRE' | 'CNAS' | 'CASNOS' | 'LOCAL_TAX' | 'OTHER';
export type ValidationStatus = 'REQUIRES_PROFESSIONAL_VALIDATION' | 'VALIDATED' | 'DEPRECATED';
export type DeclarationType = 'G50' | 'IBS' | 'IRG' | 'IFU' | 'CNAS' | 'OTHER';
export type DeclarationStatus = 'ESTIMATED' | 'PREPARED' | 'REVIEWED' | 'SUBMITTED' | 'PAID';

export interface TaxRule {
  id: string;
  ruleKey: string;
  name: string;
  taxType: TaxType;
  /** Rate in basis points (1900 = 19.00%, 900 = 9.00%, 0 = 0.00%) */
  rateBps: number;
  calculationMethod: 'PERCENT_HT' | 'PERCENT_GROSS' | 'PROGRESSIVE_SCALE' | 'FIXED_OR_TIERED';
  eligibleRegime: TaxRegime | 'ALL';
  effectiveFrom: string; // YYYY-MM-DD
  effectiveTo: string | null; // YYYY-MM-DD
  legalReference: string;
  validationStatus: ValidationStatus;
  notes: string;
  isActive: boolean;
}

/**
 * Neutral default Algerian tax rule catalog for initial configuration.
 * Marked REQUIRES_PROFESSIONAL_VALIDATION so users never mistake defaults
 * for legally certified tax advice.
 */
export const DEFAULT_ALGERIAN_TAX_RULES: ReadonlyArray<Omit<TaxRule, 'id'>> = [
  {
    ruleKey: 'TVA_STANDARD',
    name: 'TVA — Taux normal',
    taxType: 'TVA',
    rateBps: 1900,
    calculationMethod: 'PERCENT_HT',
    eligibleRegime: 'REEL_TVA',
    effectiveFrom: '2017-01-01',
    effectiveTo: null,
    legalReference: 'DGI / Code des Taxes sur le Chiffre d’Affaires (CTCA) — Loi de Finances',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'Taux normal de TVA applicable aux entreprises assujetties au régime du réel. À vérifier par votre comptable selon la nature exacte de la prestation.',
    isActive: true,
  },
  {
    ruleKey: 'TVA_REDUCED',
    name: 'TVA — Taux réduit',
    taxType: 'TVA',
    rateBps: 900,
    calculationMethod: 'PERCENT_HT',
    eligibleRegime: 'REEL_TVA',
    effectiveFrom: '2017-01-01',
    effectiveTo: null,
    legalReference: 'DGI / CTCA — Loi de Finances',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'Taux réduit réservé aux opérations expressément éligibles par la réglementation fiscale en vigueur.',
    isActive: true,
  },
  {
    ruleKey: 'TVA_EXEMPT',
    name: 'TVA — Opération exonérée',
    taxType: 'TVA',
    rateBps: 0,
    calculationMethod: 'PERCENT_HT',
    eligibleRegime: 'ALL',
    effectiveFrom: '2017-01-01',
    effectiveTo: null,
    legalReference: 'DGI / CTCA — Régimes d’exonération',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'À utiliser uniquement lorsqu’une exonération légale ou attestation d’achat en franchise est détenue.',
    isActive: true,
  },
  {
    ruleKey: 'IBS_PRODUCTION',
    name: 'IBS — Activités de production',
    taxType: 'IBS',
    rateBps: 1900,
    calculationMethod: 'PERCENT_HT',
    eligibleRegime: 'REEL_TVA',
    effectiveFrom: '2015-01-01',
    effectiveTo: null,
    legalReference: 'DGI / CIDTA — Impôt sur les Bénéfices des Sociétés',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'Applicable sur le bénéfice fiscal ajusté (réintégrations/déductions). À valider par un expert-comptable.',
    isActive: true,
  },
  {
    ruleKey: 'IBS_BTPH',
    name: 'IBS — Travaux publics, bâtiment & hydraulique (BTPH)',
    taxType: 'IBS',
    rateBps: 2300,
    calculationMethod: 'PERCENT_HT',
    eligibleRegime: 'REEL_TVA',
    effectiveFrom: '2015-01-01',
    effectiveTo: null,
    legalReference: 'DGI / CIDTA — Impôt sur les Bénéfices des Sociétés',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'Taux de référence pour les activités de travaux/construction. Vérifier l’éligibilité exacte auprès de la DGI.',
    isActive: true,
  },
  {
    ruleKey: 'IBS_SERVICES',
    name: 'IBS — Autres activités et services',
    taxType: 'IBS',
    rateBps: 2600,
    calculationMethod: 'PERCENT_HT',
    eligibleRegime: 'REEL_TVA',
    effectiveFrom: '2015-01-01',
    effectiveTo: null,
    legalReference: 'DGI / CIDTA — Impôt sur les Bénéfices des Sociétés',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'Taux général hors production et BTPH. À valider par un expert-comptable.',
    isActive: true,
  },
  {
    ruleKey: 'IFU_PRODUCTION_TRADE',
    name: 'IFU — Production et vente de biens',
    taxType: 'IFU',
    rateBps: 500,
    calculationMethod: 'PERCENT_GROSS',
    eligibleRegime: 'IFU',
    effectiveFrom: '2020-01-01',
    effectiveTo: null,
    legalReference: 'DGI / CIDTA — Impôt Forfaitaire Unique',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'Les entreprises soumises à l’IFU ne facturent ni ne déclarent la TVA de façon automatique.',
    isActive: true,
  },
  {
    ruleKey: 'IFU_SERVICES',
    name: 'IFU — Prestations de services',
    taxType: 'IFU',
    rateBps: 1200,
    calculationMethod: 'PERCENT_GROSS',
    eligibleRegime: 'IFU',
    effectiveFrom: '2020-01-01',
    effectiveTo: null,
    legalReference: 'DGI / CIDTA — Impôt Forfaitaire Unique',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'Vérifier le plafond annuel d’éligibilité à l’IFU selon la Loi de Finances en vigueur.',
    isActive: true,
  },
  {
    ruleKey: 'IRG_SALAIRES',
    name: 'IRG — Traitements et salaires (barème progressif)',
    taxType: 'IRG',
    rateBps: 0,
    calculationMethod: 'PROGRESSIVE_SCALE',
    eligibleRegime: 'ALL',
    effectiveFrom: '2022-01-01',
    effectiveTo: null,
    legalReference: 'DGI / Barème IRG Salaires — Loi de Finances',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'Barème progressif avec abattements. Ne jamais remplacer par un taux unique : validation comptable requise.',
    isActive: true,
  },
  {
    ruleKey: 'TIMBRE_FISCAL',
    name: 'Droit de timbre — Paiements en espèces',
    taxType: 'TIMBRE',
    rateBps: 100,
    calculationMethod: 'FIXED_OR_TIERED',
    eligibleRegime: 'ALL',
    effectiveFrom: '2020-01-01',
    effectiveTo: null,
    legalReference: 'DGI / Code du Timbre — Loi de Finances',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'Applicable selon tranches et plafonds réglementaires actualisés par la Loi de Finances. À confirmer par votre comptable.',
    isActive: true,
  },
  {
    ruleKey: 'CNAS_EMPLOYER',
    name: 'CNAS — Cotisation sécurité sociale (part employeur)',
    taxType: 'CNAS',
    rateBps: 2600,
    calculationMethod: 'PERCENT_GROSS',
    eligibleRegime: 'ALL',
    effectiveFrom: '2006-01-01',
    effectiveTo: null,
    legalReference: 'CNAS — Réglementation officielle des cotisations sociales',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'Inclut les contributions sociales de référence employeur. Vérifier le taux exact et exonérations applicables (ex. ANEM/dispositifs d’aide).',
    isActive: true,
  },
  {
    ruleKey: 'CNAS_EMPLOYEE',
    name: 'CNAS — Cotisation sécurité sociale (part salarié)',
    taxType: 'CNAS',
    rateBps: 900,
    calculationMethod: 'PERCENT_GROSS',
    eligibleRegime: 'ALL',
    effectiveFrom: '2006-01-01',
    effectiveTo: null,
    legalReference: 'CNAS — Réglementation officielle des cotisations sociales',
    validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
    notes: 'Retenue salariale sur le salaire de poste soumis à cotisation. À valider par votre gestionnaire de paie.',
    isActive: true,
  },
];

export const TAX_REGIME_LABELS: Record<TaxRegime, string> = {
  REEL_TVA: 'Régime du réel (assujetti TVA)',
  IFU: 'IFU (Impôt Forfaitaire Unique)',
  EXEMPT: 'Exonéré / Hors champ TVA',
};

export const DECLARATION_STATUS_LABELS: Record<DeclarationStatus, string> = {
  ESTIMATED: 'Estimation',
  PREPARED: 'Préparée',
  REVIEWED: 'Vérifiée',
  SUBMITTED: 'Déposée (manuellement)',
  PAID: 'Payée',
};

const VALID_DECLARATION_TRANSITIONS: Record<DeclarationStatus, DeclarationStatus[]> = {
  ESTIMATED: ['PREPARED'],
  PREPARED: ['REVIEWED', 'ESTIMATED'],
  REVIEWED: ['SUBMITTED', 'PREPARED'],
  SUBMITTED: ['PAID'],
  PAID: [],
};

export function canTransitionDeclarationStatus(from: DeclarationStatus, to: DeclarationStatus): boolean {
  if (from === to) return true;
  return VALID_DECLARATION_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Selects the active tax rule matching `ruleKey` on a given ISO date (`YYYY-MM-DD`).
 * Returns null if no rule is active or eligible on that date.
 */
export function resolveActiveTaxRule(
  rules: TaxRule[],
  ruleKey: string,
  onDate: string
): TaxRule | null {
  const candidates = rules
    .filter((r) => r.isActive && r.ruleKey === ruleKey)
    .filter((r) => r.effectiveFrom <= onDate && (!r.effectiveTo || r.effectiveTo >= onDate))
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  return candidates[0] ?? null;
}

export interface G50PreparationResult {
  periodKey: string; // YYYY-MM
  regime: TaxRegime;
  applicable: boolean;
  notice: string;
  revenueHtMinor: number;
  tvaCollectedMinor: number;
  deductibleExpensesHtMinor: number;
  tvaDeductibleMinor: number;
  priorCreditMinor: number;
  netTvaDueMinor: number;
  creditCarryForwardMinor: number;
  status: 'ESTIMATED';
  requiresProfessionalValidation: true;
  /** Indicative deadline: 20th of the following month (configurable / verify with DGI) */
  indicativeDueDate: string;
}

export function computeNextMonthDay20(periodKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (!match) return `${periodKey}-20`;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-20`;
}

/**
 * Computes a preliminary monthly G50 TVA preparation report using exact integer centimes.
 * Automatically disables TVA liability calculation for IFU or EXEMPT companies.
 * Always marked `status: 'ESTIMATED'` and `requiresProfessionalValidation: true`.
 */
export function computeG50Preparation(params: {
  periodKey: string;
  regime: TaxRegime;
  revenueHtMinor: number;
  tvaCollectedMinor: number;
  deductibleExpensesHtMinor: number;
  tvaDeductibleMinor: number;
  priorCreditMinor?: number;
}): G50PreparationResult {
  const priorCreditMinor = Math.max(0, Math.round(params.priorCreditMinor || 0));
  const indicativeDueDate = computeNextMonthDay20(params.periodKey);

  if (params.regime !== 'REEL_TVA') {
    return {
      periodKey: params.periodKey,
      regime: params.regime,
      applicable: false,
      notice:
        params.regime === 'IFU'
          ? 'Entreprise configurée sous le régime IFU : la TVA G50 n’est pas calculée automatiquement.'
          : 'Entreprise configurée en régime exonéré / hors champ TVA.',
      revenueHtMinor: Math.max(0, Math.round(params.revenueHtMinor)),
      tvaCollectedMinor: 0,
      deductibleExpensesHtMinor: Math.max(0, Math.round(params.deductibleExpensesHtMinor)),
      tvaDeductibleMinor: 0,
      priorCreditMinor,
      netTvaDueMinor: 0,
      creditCarryForwardMinor: priorCreditMinor,
      status: 'ESTIMATED',
      requiresProfessionalValidation: true,
      indicativeDueDate,
    };
  }

  const tvaCollectedMinor = Math.max(0, Math.round(params.tvaCollectedMinor));
  const tvaDeductibleMinor = Math.max(0, Math.round(params.tvaDeductibleMinor));
  const rawNet = tvaCollectedMinor - tvaDeductibleMinor - priorCreditMinor;

  return {
    periodKey: params.periodKey,
    regime: params.regime,
    applicable: true,
    notice:
      'Calcul préparatoire indicatif basé sur les pièces saisies. Validation par un expert-comptable algérien obligatoire avant dépôt DGI (aucune télé-déclaration automatique).',
    revenueHtMinor: Math.max(0, Math.round(params.revenueHtMinor)),
    tvaCollectedMinor,
    deductibleExpensesHtMinor: Math.max(0, Math.round(params.deductibleExpensesHtMinor)),
    tvaDeductibleMinor,
    priorCreditMinor,
    netTvaDueMinor: rawNet > 0 ? rawNet : 0,
    creditCarryForwardMinor: rawNet < 0 ? -rawNet : 0,
    status: 'ESTIMATED',
    requiresProfessionalValidation: true,
    indicativeDueDate,
  };
}
