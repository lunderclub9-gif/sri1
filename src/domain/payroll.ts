/**
 * Pure integer-centime payroll calculation helpers (REVÊTEMENT ERP v1.3.0).
 * IMPORTANT: Never invents statutory Algerian CNAS/IRG rates.
 * Any social/fiscal estimate must be explicitly provided by the user/accountant
 * and remains flagged `REQUIRES_PROFESSIONAL_VALIDATION`.
 */

export type PayrollItemStatus = 'UNPAID' | 'PARTIAL' | 'PAID';
export type PayrollRunStatus = 'DRAFT' | 'VALIDATED' | 'PARTIAL' | 'PAID';

export const PAYROLL_VALIDATION_STATUS = 'REQUIRES_PROFESSIONAL_VALIDATION' as const;

export interface PayrollItemInput {
  baseSalaryMinor: number;
  hourlyRateMinor?: number;
  overtimeHours?: number;
  overtimeMinorOverride?: number;
  bonusMinor?: number;
  advanceMinor?: number;
  deductionMinor?: number;
  socialEstimateMinor?: number;
}

export interface PayrollItemTotals {
  baseSalaryMinor: number;
  overtimeHours: number;
  overtimeMinor: number;
  bonusMinor: number;
  advanceMinor: number;
  deductionMinor: number;
  socialEstimateMinor: number;
  grossMinor: number;
  totalDeductionsMinor: number;
  netPayableMinor: number;
}

function clampInt(value: number | undefined): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(Number(value)));
}

/**
 * Computes deterministic payroll item totals in integer centimes.
 * If `overtimeMinorOverride` is provided, it is used directly; otherwise
 * overtime is `round(overtimeHours * hourlyRateMinor)` without inventing multipliers.
 */
export function computePayrollItemTotals(input: PayrollItemInput): PayrollItemTotals {
  const baseSalaryMinor = clampInt(input.baseSalaryMinor);
  const hourlyRateMinor = clampInt(input.hourlyRateMinor);
  const overtimeHours = Number.isFinite(input.overtimeHours) ? Math.max(0, Number(input.overtimeHours)) : 0;
  const overtimeMinor =
    input.overtimeMinorOverride !== undefined
      ? clampInt(input.overtimeMinorOverride)
      : Math.max(0, Math.round(overtimeHours * hourlyRateMinor));
  const bonusMinor = clampInt(input.bonusMinor);
  const advanceMinor = clampInt(input.advanceMinor);
  const deductionMinor = clampInt(input.deductionMinor);
  const socialEstimateMinor = clampInt(input.socialEstimateMinor);

  const grossMinor = baseSalaryMinor + overtimeMinor + bonusMinor;
  const totalDeductionsMinor = advanceMinor + deductionMinor + socialEstimateMinor;
  const netPayableMinor = Math.max(0, grossMinor - totalDeductionsMinor);

  return {
    baseSalaryMinor,
    overtimeHours,
    overtimeMinor,
    bonusMinor,
    advanceMinor,
    deductionMinor,
    socialEstimateMinor,
    grossMinor,
    totalDeductionsMinor,
    netPayableMinor,
  };
}

export function resolvePayrollItemStatus(netPayableMinor: number, paidMinor: number): PayrollItemStatus {
  const net = Math.max(0, Math.trunc(netPayableMinor));
  const paid = Math.max(0, Math.trunc(paidMinor));
  if (net === 0 && paid === 0) return 'PAID';
  if (paid <= 0) return 'UNPAID';
  if (paid >= net) return 'PAID';
  return 'PARTIAL';
}

export function resolvePayrollRunStatus(
  items: Array<{ netPayableMinor: number; paidMinor: number }>,
  currentStatus: PayrollRunStatus = 'DRAFT'
): PayrollRunStatus {
  if (items.length === 0) return currentStatus;
  const totalNet = items.reduce((s, i) => s + Math.max(0, Math.trunc(i.netPayableMinor)), 0);
  const totalPaid = items.reduce((s, i) => s + Math.max(0, Math.trunc(i.paidMinor)), 0);
  if (totalPaid >= totalNet && totalNet > 0) return 'PAID';
  if (totalPaid > 0) return 'PARTIAL';
  return currentStatus === 'VALIDATED' ? 'VALIDATED' : 'DRAFT';
}

export function summarizePayrollRun(items: Array<{ grossMinor: number; totalDeductionsMinor: number; netPayableMinor: number; paidMinor: number }>) {
  const totalGrossMinor = items.reduce((s, i) => s + Math.max(0, Math.trunc(i.grossMinor)), 0);
  const totalDeductionsMinor = items.reduce((s, i) => s + Math.max(0, Math.trunc(i.totalDeductionsMinor)), 0);
  const totalNetMinor = items.reduce((s, i) => s + Math.max(0, Math.trunc(i.netPayableMinor)), 0);
  const totalPaidMinor = items.reduce((s, i) => s + Math.max(0, Math.trunc(i.paidMinor)), 0);
  return {
    totalGrossMinor,
    totalDeductionsMinor,
    totalNetMinor,
    totalPaidMinor,
    totalRemainingMinor: Math.max(0, totalNetMinor - totalPaidMinor),
  };
}
