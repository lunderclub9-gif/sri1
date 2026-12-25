import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_ALGERIAN_TAX_RULES,
  canTransitionDeclarationStatus,
  computeG50Preparation,
  computeNextMonthDay20,
  resolveActiveTaxRule,
  type TaxRule,
} from './algerianTax';

describe('Centralized Algerian tax & G50 engine', () => {
  it('flags every default tax rule as REQUIRES_PROFESSIONAL_VALIDATION', () => {
    assert.ok(DEFAULT_ALGERIAN_TAX_RULES.length >= 10);
    for (const rule of DEFAULT_ALGERIAN_TAX_RULES) {
      assert.equal(
        rule.validationStatus,
        'REQUIRES_PROFESSIONAL_VALIDATION',
        `Rule ${rule.ruleKey} must require professional validation`
      );
    }
  });

  it('selects the most recent active tax rule matching an effective date', () => {
    const rules: TaxRule[] = [
      {
        id: 'old',
        ruleKey: 'TVA_STANDARD',
        name: 'TVA ancienne',
        taxType: 'TVA',
        rateBps: 1700,
        calculationMethod: 'PERCENT_HT',
        eligibleRegime: 'REEL_TVA',
        effectiveFrom: '2000-01-01',
        effectiveTo: '2016-12-31',
        legalReference: 'Historique',
        validationStatus: 'DEPRECATED',
        notes: '',
        isActive: true,
      },
      {
        id: 'new',
        ruleKey: 'TVA_STANDARD',
        name: 'TVA actuelle',
        taxType: 'TVA',
        rateBps: 1900,
        calculationMethod: 'PERCENT_HT',
        eligibleRegime: 'REEL_TVA',
        effectiveFrom: '2017-01-01',
        effectiveTo: null,
        legalReference: 'Loi de Finances',
        validationStatus: 'REQUIRES_PROFESSIONAL_VALIDATION',
        notes: '',
        isActive: true,
      },
    ];
    assert.equal(resolveActiveTaxRule(rules, 'TVA_STANDARD', '2016-06-01')?.id, 'old');
    assert.equal(resolveActiveTaxRule(rules, 'TVA_STANDARD', '2026-03-15')?.id, 'new');
    assert.equal(resolveActiveTaxRule(rules, 'UNKNOWN_KEY', '2026-03-15'), null);
  });

  it('computes REEL_TVA G50 net payable and credit carry-forward accurately', () => {
    const payable = computeG50Preparation({
      periodKey: '2026-04',
      regime: 'REEL_TVA',
      revenueHtMinor: 10000000,
      tvaCollectedMinor: 1900000,
      deductibleExpensesHtMinor: 4000000,
      tvaDeductibleMinor: 760000,
      priorCreditMinor: 140000,
    });
    assert.equal(payable.applicable, true);
    assert.equal(payable.netTvaDueMinor, 1000000);
    assert.equal(payable.creditCarryForwardMinor, 0);
    assert.equal(payable.status, 'ESTIMATED');
    assert.equal(payable.requiresProfessionalValidation, true);
    assert.equal(payable.indicativeDueDate, '2026-05-20');

    const credit = computeG50Preparation({
      periodKey: '2026-12',
      regime: 'REEL_TVA',
      revenueHtMinor: 1000000,
      tvaCollectedMinor: 190000,
      deductibleExpensesHtMinor: 5000000,
      tvaDeductibleMinor: 950000,
      priorCreditMinor: 0,
    });
    assert.equal(credit.netTvaDueMinor, 0);
    assert.equal(credit.creditCarryForwardMinor, 760000);
    assert.equal(credit.indicativeDueDate, '2027-01-20');
  });

  it('automatically disables TVA calculation for IFU and EXEMPT regimes', () => {
    for (const regime of ['IFU', 'EXEMPT'] as const) {
      const res = computeG50Preparation({
        periodKey: '2026-05',
        regime,
        revenueHtMinor: 5000000,
        tvaCollectedMinor: 950000,
        deductibleExpensesHtMinor: 2000000,
        tvaDeductibleMinor: 380000,
        priorCreditMinor: 0,
      });
      assert.equal(res.applicable, false);
      assert.equal(res.tvaCollectedMinor, 0);
      assert.equal(res.tvaDeductibleMinor, 0);
      assert.equal(res.netTvaDueMinor, 0);
    }
  });

  it('enforces declaration status transition rules and due date rollovers', () => {
    assert.equal(canTransitionDeclarationStatus('ESTIMATED', 'PREPARED'), true);
    assert.equal(canTransitionDeclarationStatus('PREPARED', 'REVIEWED'), true);
    assert.equal(canTransitionDeclarationStatus('REVIEWED', 'SUBMITTED'), true);
    assert.equal(canTransitionDeclarationStatus('SUBMITTED', 'PAID'), true);
    assert.equal(canTransitionDeclarationStatus('PREPARED', 'PAID'), false);
    assert.equal(canTransitionDeclarationStatus('PAID', 'PREPARED'), false);
    assert.equal(computeNextMonthDay20('2026-12'), '2027-01-20');
  });
});
