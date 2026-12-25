import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PAYROLL_VALIDATION_STATUS,
  computePayrollItemTotals,
  resolvePayrollItemStatus,
  resolvePayrollRunStatus,
  summarizePayrollRun,
} from './payroll';

describe('payroll pure domain engine (v1.3.0)', () => {
  it('computes exact integer centimes without inventing statutory rates', () => {
    const res = computePayrollItemTotals({
      baseSalaryMinor: 6_500_000, // 65 000 DA
      hourlyRateMinor: 45_000, // 450 DA/h
      overtimeHours: 10,
      bonusMinor: 500_000, // 5 000 DA
      advanceMinor: 1_000_000, // 10 000 DA
      deductionMinor: 200_000, // 2 000 DA
    });
    assert.equal(res.socialEstimateMinor, 0);
    assert.equal(res.overtimeMinor, 450_000);
    assert.equal(res.grossMinor, 7_450_000);
    assert.equal(res.totalDeductionsMinor, 1_200_000);
    assert.equal(res.netPayableMinor, 6_250_000);
    assert.equal(PAYROLL_VALIDATION_STATUS, 'REQUIRES_PROFESSIONAL_VALIDATION');
  });

  it('clamps net payable at zero when deductions exceed gross', () => {
    const res = computePayrollItemTotals({
      baseSalaryMinor: 1_000_000,
      advanceMinor: 1_500_000,
    });
    assert.equal(res.netPayableMinor, 0);
  });

  it('respects explicit social estimate when provided by accountant', () => {
    const res = computePayrollItemTotals({
      baseSalaryMinor: 5_000_000,
      socialEstimateMinor: 450_000,
    });
    assert.equal(res.totalDeductionsMinor, 450_000);
    assert.equal(res.netPayableMinor, 4_550_000);
  });

  it('resolves item and run payment statuses accurately', () => {
    assert.equal(resolvePayrollItemStatus(500_000, 0), 'UNPAID');
    assert.equal(resolvePayrollItemStatus(500_000, 200_000), 'PARTIAL');
    assert.equal(resolvePayrollItemStatus(500_000, 500_000), 'PAID');
    assert.equal(resolvePayrollItemStatus(0, 0), 'PAID');

    assert.equal(resolvePayrollRunStatus([{ netPayableMinor: 100, paidMinor: 0 }], 'DRAFT'), 'DRAFT');
    assert.equal(resolvePayrollRunStatus([{ netPayableMinor: 100, paidMinor: 0 }], 'VALIDATED'), 'VALIDATED');
    assert.equal(resolvePayrollRunStatus([{ netPayableMinor: 100, paidMinor: 50 }], 'DRAFT'), 'PARTIAL');
    assert.equal(resolvePayrollRunStatus([{ netPayableMinor: 100, paidMinor: 100 }], 'PARTIAL'), 'PAID');
  });

  it('summarizes payroll run totals accurately', () => {
    const summary = summarizePayrollRun([
      { grossMinor: 7_000_000, totalDeductionsMinor: 500_000, netPayableMinor: 6_500_000, paidMinor: 2_000_000 },
      { grossMinor: 5_000_000, totalDeductionsMinor: 0, netPayableMinor: 5_000_000, paidMinor: 5_000_000 },
    ]);
    assert.equal(summary.totalGrossMinor, 12_000_000);
    assert.equal(summary.totalDeductionsMinor, 500_000);
    assert.equal(summary.totalNetMinor, 11_500_000);
    assert.equal(summary.totalPaidMinor, 7_000_000);
    assert.equal(summary.totalRemainingMinor, 4_500_000);
  });
});
