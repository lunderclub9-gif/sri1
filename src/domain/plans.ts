export type CommercialPlanCode = 'TRIAL' | 'STANDARD' | 'PRO' | 'ENTERPRISE';
export type BillingCycle = 'MONTHLY' | 'ANNUAL';
export type CommercialCurrency = 'DZD' | 'EUR' | 'USD';

export interface CommercialPlanDefinition {
  code: CommercialPlanCode;
  name: string;
  audience: string;
  summary: string;
  highlighted?: boolean;
  /** Monthly price in major currency units (0 for TRIAL). */
  monthlyPrice: Record<CommercialCurrency, number>;
  maxUsers: number;
  maxDevices: number;
  maxCompanies: number;
  graceDays: number;
  trialDays?: number;
  supportLevel: string;
  platforms: Array<'WEB' | 'WINDOWS' | 'ANDROID'>;
  features: string[];
  includedModules: string[];
}

export const ANNUAL_DISCOUNT_RATE = 0.2;

export const COMMERCIAL_PLANS: ReadonlyArray<CommercialPlanDefinition> = [
  {
    code: 'TRIAL',
    name: 'Essai 14 jours',
    audience: 'Pour évaluer la plateforme en conditions réelles',
    summary: 'Testez l’ensemble des modules essentiels sur Web, Windows et Android avant de souscrire.',
    monthlyPrice: { DZD: 0, EUR: 0, USD: 0 },
    maxUsers: 5,
    maxDevices: 3,
    maxCompanies: 1,
    graceDays: 3,
    trialDays: 14,
    supportLevel: 'Documentation intégrée',
    platforms: ['WEB', 'WINDOWS', 'ANDROID'],
    features: ['offline-sync', 'core-erp'],
    includedModules: [
      'dashboard',
      'projects',
      'crm',
      'finance',
      'stock',
      'planning',
      'documents',
      'admin',
    ],
  },
  {
    code: 'STANDARD',
    name: 'Standard',
    audience: 'Pour artisans et PME structurées',
    summary: 'Pilotage des chantiers, devis, factures, stocks et équipe mobile au quotidien.',
    monthlyPrice: { DZD: 14900, EUR: 89, USD: 99 },
    maxUsers: 12,
    maxDevices: 5,
    maxCompanies: 1,
    graceDays: 14,
    supportLevel: 'Support par e-mail (48 h ouvrées)',
    platforms: ['WEB', 'WINDOWS', 'ANDROID'],
    features: ['offline-sync', 'core-erp', 'brand-customization'],
    includedModules: [
      'dashboard',
      'projects',
      'crm',
      'finance',
      'stock',
      'planning',
      'hr',
      'documents',
      'reports',
      'admin',
    ],
  },
  {
    code: 'PRO',
    name: 'Pro',
    audience: 'Pour entreprises en croissance multi-équipes',
    summary: 'Suite complète incluant comptabilité SCF, fiscalité G50, paie, parc matériel et contrats.',
    highlighted: true,
    monthlyPrice: { DZD: 29900, EUR: 179, USD: 199 },
    maxUsers: 40,
    maxDevices: 15,
    maxCompanies: 3,
    graceDays: 14,
    supportLevel: 'Support prioritaire (24 h ouvrées)',
    platforms: ['WEB', 'WINDOWS', 'ANDROID'],
    features: ['offline-sync', 'core-erp', 'brand-customization', 'scf', 'tax-g50', 'payroll'],
    includedModules: [
      'dashboard',
      'projects',
      'crm',
      'finance',
      'stock',
      'planning',
      'hr',
      'assets',
      'documents',
      'contracts',
      'reports',
      'admin',
    ],
  },
  {
    code: 'ENTERPRISE',
    name: 'Entreprise',
    audience: 'Pour groupes multi-sociétés et déploiements dédiés',
    summary: 'Capacité étendue, marque blanche complète, gouvernance multi-sociétés et accompagnement sur site.',
    monthlyPrice: { DZD: 59900, EUR: 349, USD: 389 },
    maxUsers: 250,
    maxDevices: 60,
    maxCompanies: 25,
    graceDays: 30,
    supportLevel: 'Accompagnement dédié & SLA personnalisé',
    platforms: ['WEB', 'WINDOWS', 'ANDROID'],
    features: [
      'offline-sync',
      'core-erp',
      'brand-customization',
      'scf',
      'tax-g50',
      'payroll',
      'multi-company',
      'white-label',
      'dedicated-onboarding',
    ],
    includedModules: [
      'dashboard',
      'projects',
      'crm',
      'finance',
      'stock',
      'planning',
      'hr',
      'assets',
      'documents',
      'contracts',
      'reports',
      'admin',
    ],
  },
];

export const COMMERCIAL_PLAN_MAP: Record<CommercialPlanCode, CommercialPlanDefinition> = {
  TRIAL: COMMERCIAL_PLANS[0],
  STANDARD: COMMERCIAL_PLANS[1],
  PRO: COMMERCIAL_PLANS[2],
  ENTERPRISE: COMMERCIAL_PLANS[3],
};

export function getCommercialPlan(code: string | null | undefined): CommercialPlanDefinition | null {
  if (!code) return null;
  const upper = code.trim().toUpperCase() as CommercialPlanCode;
  return COMMERCIAL_PLAN_MAP[upper] ?? null;
}

/**
 * Computes billed total in major currency units for a given plan, cycle, and currency.
 * Annual subscriptions apply the canonical 20% discount across 12 months.
 */
export function computePlanTotalMajor(
  planCode: CommercialPlanCode,
  cycle: BillingCycle,
  currency: CommercialCurrency
): number {
  const plan = COMMERCIAL_PLAN_MAP[planCode];
  const monthly = plan.monthlyPrice[currency];
  if (monthly <= 0) return 0;
  if (cycle === 'MONTHLY') return monthly;
  return Math.round(monthly * 12 * (1 - ANNUAL_DISCOUNT_RATE));
}

export function computeMonthlyEquivalentMajor(
  planCode: CommercialPlanCode,
  cycle: BillingCycle,
  currency: CommercialCurrency
): number {
  const plan = COMMERCIAL_PLAN_MAP[planCode];
  const monthly = plan.monthlyPrice[currency];
  if (monthly <= 0) return 0;
  if (cycle === 'MONTHLY') return monthly;
  return Math.round(monthly * (1 - ANNUAL_DISCOUNT_RATE));
}

export function computePlanTotalMinor(
  planCode: CommercialPlanCode,
  cycle: BillingCycle,
  currency: CommercialCurrency
): number {
  return computePlanTotalMajor(planCode, cycle, currency) * 100;
}

export interface RevenueMixInput {
  standardCount: number;
  proCount: number;
  enterpriseCount: number;
  cycle: BillingCycle;
  currency: CommercialCurrency;
}

export interface RevenueEstimateResult {
  totalClients: number;
  mrrMajor: number;
  arrMajor: number;
  annualSavingsGivenMajor: number;
}

/**
 * Calculates projected monthly recurring revenue (MRR) and annual recurring revenue (ARR)
 * from a customer mix across paid tiers.
 */
export function estimateCommercialRevenue(input: RevenueMixInput): RevenueEstimateResult {
  const s = Math.max(0, Math.floor(input.standardCount || 0));
  const p = Math.max(0, Math.floor(input.proCount || 0));
  const e = Math.max(0, Math.floor(input.enterpriseCount || 0));

  const mrrMajor =
    s * computeMonthlyEquivalentMajor('STANDARD', input.cycle, input.currency) +
    p * computeMonthlyEquivalentMajor('PRO', input.cycle, input.currency) +
    e * computeMonthlyEquivalentMajor('ENTERPRISE', input.cycle, input.currency);

  const listMrr =
    s * COMMERCIAL_PLAN_MAP.STANDARD.monthlyPrice[input.currency] +
    p * COMMERCIAL_PLAN_MAP.PRO.monthlyPrice[input.currency] +
    e * COMMERCIAL_PLAN_MAP.ENTERPRISE.monthlyPrice[input.currency];

  return {
    totalClients: s + p + e,
    mrrMajor,
    arrMajor: mrrMajor * 12,
    annualSavingsGivenMajor: input.cycle === 'ANNUAL' ? Math.max(0, (listMrr - mrrMajor) * 12) : 0,
  };
}

export function formatMajorCurrency(amount: number, currency: CommercialCurrency): string {
  try {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${Math.round(amount).toLocaleString('fr-FR')} ${currency}`;
  }
}

export const COMMERCIAL_CURRENCY_LABELS: Record<CommercialCurrency, string> = {
  DZD: 'DZD — Dinar algérien',
  EUR: 'EUR — Euro',
  USD: 'USD — Dollar US',
};
