/**
 * Pure double-entry general accounting engine aligned with the
 * Algerian SCF (Système Comptable Financier — Plan Comptable).
 *
 * All monetary amounts are strictly integer centimes (1 DA = 100 centimes)
 * to eliminate IEEE-754 floating-point drift.
 */

export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
export type JournalCode = 'VE' | 'AC' | 'BQ' | 'CA' | 'OD';
export type JournalEntryStatus = 'DRAFT' | 'POSTED' | 'REVERSED';

export interface ScfAccount {
  code: string;
  name: string;
  accountClass: number; // 1..7
  type: AccountType;
  isSystem?: boolean;
  isActive?: boolean;
}

export interface JournalLineInput {
  accountCode: string;
  label: string;
  debitMinor: number;
  creditMinor: number;
  costCenter?: string | null;
  projectId?: string | null;
  partnerId?: string | null;
}

export interface ValidatedJournalEntry {
  valid: boolean;
  errors: string[];
  totalDebitMinor: number;
  totalCreditMinor: number;
  lines: JournalLineInput[];
}

export interface PostedJournalLine {
  entryId: string;
  entryNumber: string;
  entryDate: string;
  journalCode: JournalCode;
  entryDescription: string;
  entryStatus: JournalEntryStatus;
  accountCode: string;
  accountName?: string;
  lineLabel: string;
  debitMinor: number;
  creditMinor: number;
  projectId?: string | null;
  costCenter?: string | null;
}

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  accountClass: number;
  type: AccountType;
  totalDebitMinor: number;
  totalCreditMinor: number;
  debitBalanceMinor: number;
  creditBalanceMinor: number;
}

export interface FinancialStatements {
  totalRevenueMinor: number;
  totalExpenseMinor: number;
  netResultMinor: number;
  totalAssetsMinor: number;
  totalLiabilitiesMinor: number;
  totalEquityMinor: number;
  /** Actif − (Passif + Capitaux propres + Résultat net) — 0 when perfectly balanced */
  balanceCheckMinor: number;
  isBalanced: boolean;
  revenues: Array<{ code: string; name: string; amountMinor: number }>;
  expenses: Array<{ code: string; name: string; amountMinor: number }>;
  assets: Array<{ code: string; name: string; amountMinor: number }>;
  liabilities: Array<{ code: string; name: string; amountMinor: number }>;
  equity: Array<{ code: string; name: string; amountMinor: number }>;
}

/**
 * Starter Algerian SCF (Système Comptable Financier) chart of accounts.
 * Neutral structural accounts — never contains company-specific balances.
 */
export const DEFAULT_SCF_ACCOUNTS: ReadonlyArray<ScfAccount> = [
  // Classe 1 — Capitaux
  { code: '101', name: 'Capital émis / Capital social', accountClass: 1, type: 'EQUITY', isSystem: true },
  { code: '106', name: 'Réserves', accountClass: 1, type: 'EQUITY', isSystem: true },
  { code: '110', name: 'Report à nouveau', accountClass: 1, type: 'EQUITY', isSystem: true },
  { code: '120', name: 'Résultat de l’exercice (bénéfice / perte)', accountClass: 1, type: 'EQUITY', isSystem: true },
  { code: '164', name: 'Emprunts auprès des établissements de crédit', accountClass: 1, type: 'LIABILITY', isSystem: true },

  // Classe 2 — Immobilisations
  { code: '215', name: 'Installations techniques, matériel et outillage', accountClass: 2, type: 'ASSET', isSystem: true },
  { code: '218', name: 'Autres immobilisations corporelles (véhicules, mobilier)', accountClass: 2, type: 'ASSET', isSystem: true },
  { code: '281', name: 'Amortissements des immobilisations corporelles', accountClass: 2, type: 'ASSET', isSystem: true },

  // Classe 3 — Stocks et en-cours
  { code: '310', name: 'Matières premières et fournitures (peintures, résines, solvants)', accountClass: 3, type: 'ASSET', isSystem: true },
  { code: '320', name: 'Autres approvisionnements & consommables', accountClass: 3, type: 'ASSET', isSystem: true },
  { code: '355', name: 'Produits finis', accountClass: 3, type: 'ASSET', isSystem: true },

  // Classe 4 — Comptes de tiers
  { code: '401', name: 'Fournisseurs de stocks et services', accountClass: 4, type: 'LIABILITY', isSystem: true },
  { code: '404', name: 'Fournisseurs d’immobilisations', accountClass: 4, type: 'LIABILITY', isSystem: true },
  { code: '411', name: 'Clients', accountClass: 4, type: 'ASSET', isSystem: true },
  { code: '419', name: 'Clients créditeurs — avances reçues', accountClass: 4, type: 'LIABILITY', isSystem: true },
  { code: '421', name: 'Personnel — rémunérations dues', accountClass: 4, type: 'LIABILITY', isSystem: true },
  { code: '431', name: 'Sécurité sociale (CNAS / CASNOS)', accountClass: 4, type: 'LIABILITY', isSystem: true },
  { code: '442', name: 'État — impôts et taxes recouvrables / IRG salaires', accountClass: 4, type: 'LIABILITY', isSystem: true },
  { code: '444', name: 'État — impôts sur les résultats (IBS / IFU)', accountClass: 4, type: 'LIABILITY', isSystem: true },
  { code: '4456', name: 'TVA déductible sur achats et charges', accountClass: 4, type: 'ASSET', isSystem: true },
  { code: '4457', name: 'TVA collectée sur ventes et prestations', accountClass: 4, type: 'LIABILITY', isSystem: true },
  { code: '4455', name: 'TVA à décaisser', accountClass: 4, type: 'LIABILITY', isSystem: true },

  // Classe 5 — Comptes financiers
  { code: '512', name: 'Banques comptes courants', accountClass: 5, type: 'ASSET', isSystem: true },
  { code: '530', name: 'Caisse', accountClass: 5, type: 'ASSET', isSystem: true },

  // Classe 6 — Charges
  { code: '601', name: 'Matières premières consommées', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '602', name: 'Autres approvisionnements consommés', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '604', name: 'Achats d’études et prestations de services', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '607', name: 'Achats non stockés (eau, énergie, carburants)', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '611', name: 'Sous-traitance générale', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '613', name: 'Locations & charges locatives', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '615', name: 'Entretien, réparations et maintenance', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '616', name: 'Primes d’assurances', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '624', name: 'Transports de biens et transports collectifs', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '631', name: 'Rémunérations du personnel', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '635', name: 'Cotisations aux organismes sociaux (part employeur)', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '645', name: 'Autres impôts, taxes et droits d’enregistrement', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '661', name: 'Charges d’intérêts bancaires', accountClass: 6, type: 'EXPENSE', isSystem: true },
  { code: '681', name: 'Dotations aux amortissements et provisions', accountClass: 6, type: 'EXPENSE', isSystem: true },

  // Classe 7 — Produits
  { code: '700', name: 'Ventes de marchandises', accountClass: 7, type: 'REVENUE', isSystem: true },
  { code: '704', name: 'Travaux de revêtement, peinture et décoration', accountClass: 7, type: 'REVENUE', isSystem: true },
  { code: '706', name: 'Autres prestations de services', accountClass: 7, type: 'REVENUE', isSystem: true },
  { code: '708', name: 'Produits des activités annexes', accountClass: 7, type: 'REVENUE', isSystem: true },
  { code: '768', name: 'Autres produits financiers', accountClass: 7, type: 'REVENUE', isSystem: true },
];

export const JOURNAL_LABELS: Record<JournalCode, string> = {
  VE: 'Ventes',
  AC: 'Achats',
  BQ: 'Banque',
  CA: 'Caisse',
  OD: 'Opérations diverses',
};

export function inferAccountClass(code: string): number {
  const first = Number(code.trim().charAt(0));
  return first >= 1 && first <= 7 ? first : 4;
}

export function inferAccountType(accountClass: number): AccountType {
  if (accountClass === 1) return 'EQUITY';
  if (accountClass === 2 || accountClass === 3 || accountClass === 5) return 'ASSET';
  if (accountClass === 6) return 'EXPENSE';
  if (accountClass === 7) return 'REVENUE';
  return 'LIABILITY';
}

/**
 * Validates that a journal entry respects strict double-entry invariants:
 * - At least 2 lines
 * - Every line has integer non-negative debitMinor and creditMinor
 * - Each line has either debit > 0 OR credit > 0 (never both, never both 0)
 * - Total debits strictly equal total credits and are > 0
 * - Every account code exists in knownAccountCodes (when supplied)
 */
export function validateJournalEntry(
  lines: JournalLineInput[],
  knownAccountCodes?: Set<string>
): ValidatedJournalEntry {
  const errors: string[] = [];
  if (!Array.isArray(lines) || lines.length < 2) {
    return {
      valid: false,
      errors: ['Une écriture comptable en partie double doit contenir au moins 2 lignes.'],
      totalDebitMinor: 0,
      totalCreditMinor: 0,
      lines: [],
    };
  }

  let totalDebitMinor = 0;
  let totalCreditMinor = 0;
  const normalized: JournalLineInput[] = [];

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const code = String(raw.accountCode || '').trim();
    const label = String(raw.label || '').trim();
    const debit = Number(raw.debitMinor ?? 0);
    const credit = Number(raw.creditMinor ?? 0);

    if (!code) {
      errors.push(`Ligne ${lineNo} : compte comptable manquant.`);
    } else if (knownAccountCodes && !knownAccountCodes.has(code)) {
      errors.push(`Ligne ${lineNo} : compte comptable « ${code} » inconnu dans le plan comptable.`);
    }

    if (!Number.isInteger(debit) || !Number.isInteger(credit) || debit < 0 || credit < 0) {
      errors.push(`Ligne ${lineNo} : montants débit/crédit doivent être des entiers positifs ou nuls.`);
    } else if (debit > 0 && credit > 0) {
      errors.push(`Ligne ${lineNo} : une ligne ne peut pas comporter simultanément un débit et un crédit.`);
    } else if (debit === 0 && credit === 0) {
      errors.push(`Ligne ${lineNo} : le débit ou le crédit doit être supérieur à zéro.`);
    }

    totalDebitMinor += Math.max(0, Math.round(debit || 0));
    totalCreditMinor += Math.max(0, Math.round(credit || 0));
    normalized.push({
      accountCode: code,
      label: label || `Mouvement ${code}`,
      debitMinor: Math.max(0, Math.round(debit || 0)),
      creditMinor: Math.max(0, Math.round(credit || 0)),
      costCenter: raw.costCenter ?? null,
      projectId: raw.projectId ?? null,
      partnerId: raw.partnerId ?? null,
    });
  });

  if (totalDebitMinor === 0 || totalCreditMinor === 0) {
    errors.push('Le total des débits et des crédits doit être strictement supérieur à zéro.');
  } else if (totalDebitMinor !== totalCreditMinor) {
    const diff = (Math.abs(totalDebitMinor - totalCreditMinor) / 100).toFixed(2);
    errors.push(`Écriture déséquilibrée : écart débit/crédit de ${diff} DA.`);
  }

  return {
    valid: errors.length === 0,
    errors,
    totalDebitMinor,
    totalCreditMinor,
    lines: normalized,
  };
}

/**
 * Builds mirrored debit/credit counter-lines to safely reverse a posted entry
 * without ever deleting or mutating historical accounting records.
 */
export function buildReversalLines(lines: JournalLineInput[], reversalPrefix = 'Extourne'): JournalLineInput[] {
  return lines.map((l) => ({
    accountCode: l.accountCode,
    label: `${reversalPrefix} — ${l.label}`.slice(0, 200),
    debitMinor: l.creditMinor,
    creditMinor: l.debitMinor,
    costCenter: l.costCenter ?? null,
    projectId: l.projectId ?? null,
    partnerId: l.partnerId ?? null,
  }));
}

/**
 * Computes the Trial Balance (`Balance Générale`) from posted/reversed journal lines.
 * Excludes DRAFT entries.
 */
export function computeTrialBalance(
  accounts: ScfAccount[],
  lines: PostedJournalLine[]
): {
  rows: TrialBalanceRow[];
  totalDebitMinor: number;
  totalCreditMinor: number;
  totalDebitBalanceMinor: number;
  totalCreditBalanceMinor: number;
  isBalanced: boolean;
} {
  const accountMap = new Map<string, ScfAccount>();
  for (const acc of accounts) {
    accountMap.set(acc.code, acc);
  }

  const agg = new Map<string, { debit: number; credit: number }>();
  for (const line of lines) {
    if (line.entryStatus === 'DRAFT') continue;
    const prev = agg.get(line.accountCode) || { debit: 0, credit: 0 };
    prev.debit += Number(line.debitMinor || 0);
    prev.credit += Number(line.creditMinor || 0);
    agg.set(line.accountCode, prev);
  }

  const rows: TrialBalanceRow[] = Array.from(agg.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, sums]) => {
      const meta = accountMap.get(code);
      const accountClass = meta?.accountClass ?? inferAccountClass(code);
      const type = meta?.type ?? inferAccountType(accountClass);
      const net = sums.debit - sums.credit;
      return {
        accountCode: code,
        accountName: meta?.name || `Compte ${code}`,
        accountClass,
        type,
        totalDebitMinor: sums.debit,
        totalCreditMinor: sums.credit,
        debitBalanceMinor: net > 0 ? net : 0,
        creditBalanceMinor: net < 0 ? -net : 0,
      };
    });

  const totalDebitMinor = rows.reduce((s, r) => s + r.totalDebitMinor, 0);
  const totalCreditMinor = rows.reduce((s, r) => s + r.totalCreditMinor, 0);
  const totalDebitBalanceMinor = rows.reduce((s, r) => s + r.debitBalanceMinor, 0);
  const totalCreditBalanceMinor = rows.reduce((s, r) => s + r.creditBalanceMinor, 0);

  return {
    rows,
    totalDebitMinor,
    totalCreditMinor,
    totalDebitBalanceMinor,
    totalCreditBalanceMinor,
    isBalanced: totalDebitMinor === totalCreditMinor && totalDebitBalanceMinor === totalCreditBalanceMinor,
  };
}

/**
 * Computes Income Statement (`Compte de Résultat`) and Balance Sheet summary (`Bilan`)
 * from Trial Balance rows using natural account signs.
 */
export function computeFinancialStatements(trialRows: TrialBalanceRow[]): FinancialStatements {
  const revenues: Array<{ code: string; name: string; amountMinor: number }> = [];
  const expenses: Array<{ code: string; name: string; amountMinor: number }> = [];
  const assets: Array<{ code: string; name: string; amountMinor: number }> = [];
  const liabilities: Array<{ code: string; name: string; amountMinor: number }> = [];
  const equity: Array<{ code: string; name: string; amountMinor: number }> = [];

  for (const r of trialRows) {
    // Credit-normal vs debit-normal net balance
    const debitMinusCredit = r.totalDebitMinor - r.totalCreditMinor;
    if (r.type === 'REVENUE') {
      revenues.push({ code: r.accountCode, name: r.accountName, amountMinor: -debitMinusCredit });
    } else if (r.type === 'EXPENSE') {
      expenses.push({ code: r.accountCode, name: r.accountName, amountMinor: debitMinusCredit });
    } else if (r.type === 'ASSET') {
      assets.push({ code: r.accountCode, name: r.accountName, amountMinor: debitMinusCredit });
    } else if (r.type === 'LIABILITY') {
      liabilities.push({ code: r.accountCode, name: r.accountName, amountMinor: -debitMinusCredit });
    } else {
      equity.push({ code: r.accountCode, name: r.accountName, amountMinor: -debitMinusCredit });
    }
  }

  const totalRevenueMinor = revenues.reduce((s, x) => s + x.amountMinor, 0);
  const totalExpenseMinor = expenses.reduce((s, x) => s + x.amountMinor, 0);
  const netResultMinor = totalRevenueMinor - totalExpenseMinor;

  const totalAssetsMinor = assets.reduce((s, x) => s + x.amountMinor, 0);
  const totalLiabilitiesMinor = liabilities.reduce((s, x) => s + x.amountMinor, 0);
  const totalEquityMinor = equity.reduce((s, x) => s + x.amountMinor, 0);

  const balanceCheckMinor = totalAssetsMinor - (totalLiabilitiesMinor + totalEquityMinor + netResultMinor);

  return {
    totalRevenueMinor,
    totalExpenseMinor,
    netResultMinor,
    totalAssetsMinor,
    totalLiabilitiesMinor,
    totalEquityMinor,
    balanceCheckMinor,
    isBalanced: balanceCheckMinor === 0,
    revenues,
    expenses,
    assets,
    liabilities,
    equity,
  };
}

/**
 * Formats an accounting journal entry number cleanly, e.g. `OD-2026-0001`.
 */
export function formatEntryNumber(journalCode: JournalCode, year: number, sequence: number): string {
  return `${journalCode}-${year}-${String(sequence).padStart(4, '0')}`;
}
