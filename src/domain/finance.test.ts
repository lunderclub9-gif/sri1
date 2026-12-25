import test from 'node:test';
import assert from 'node:assert/strict';
import {
  roundHalfUp,
  computeLineAmounts,
  computeInvoiceTotals,
  computeRemainingBalance,
  resolvePaymentStatus,
  allocateProjectMetricsByActivity,
  estimateMaterialQuantity,
  computeCoatingEstimate,
} from './finance';

test('roundHalfUp rounds exact halves away from zero', () => {
  assert.equal(roundHalfUp(5, 2), 3);
  assert.equal(roundHalfUp(4, 2), 2);
  assert.equal(roundHalfUp(3, 2), 2);
  assert.equal(roundHalfUp(1, 3), 0);
  assert.equal(roundHalfUp(-5, 2), -3);
});

test('computeLineAmounts calculates exact integer HT, TVA (19%), and TTC', () => {
  // 12.5 m² × 4 500.00 DA (450000 centimes) = 56 250.00 DA HT
  // TVA 19% = 10 687.50 DA = 1068750 centimes
  // TTC = 66 937.50 DA = 6693750 centimes
  const res = computeLineAmounts(12.5, 450000, 1900);
  assert.equal(res.lineHtMinor, 5625000);
  assert.equal(res.lineTvaMinor, 1068750);
  assert.equal(res.lineTtcMinor, 6693750);
});

test('computeInvoiceTotals aggregates multi-rate TVA lines cleanly without float drift', () => {
  const totals = computeInvoiceTotals([
    { description: 'Résine époxy autolissante', quantity: 100, unit: 'm²', unitPriceMinor: 350000, tvaRateBps: 1900 },
    { description: 'Préparation ponçage', quantity: 100, unit: 'm²', unitPriceMinor: 120000, tvaRateBps: 900 },
    { description: 'Déplacement chantier exempté', quantity: 1, unit: 'forfait', unitPriceMinor: 2500000, tvaRateBps: 0 },
  ]);
  assert.equal(totals.totalHtMinor, 35000000 + 12000000 + 2500000);
  assert.equal(totals.totalTvaMinor, 6650000 + 1080000 + 0);
  assert.equal(totals.totalTtcMinor, totals.totalHtMinor + totals.totalTvaMinor);
});

test('payment balance and status resolve correctly', () => {
  assert.equal(computeRemainingBalance(100000, 40000), 60000);
  assert.equal(computeRemainingBalance(100000, 120000), 0);
  assert.equal(resolvePaymentStatus(100000, 100000, '2026-01-01', '2026-12-01'), 'PAID');
  assert.equal(resolvePaymentStatus(100000, 25000, '2026-01-01', '2026-12-01'), 'PARTIAL');
  assert.equal(resolvePaymentStatus(100000, 0, '2026-01-01', '2026-12-01'), 'OVERDUE');
  assert.equal(resolvePaymentStatus(100000, 0, '2027-01-01', '2026-12-01'), 'SENT');
});

test('allocateProjectMetricsByActivity never double-counts multi-activity projects', () => {
  const rows = allocateProjectMetricsByActivity([
    {
      revenueMinor: 1000001,
      actualCostMinor: 600001,
      activities: [
        { id: '1', projectId: 'p1', activityId: 'a1', activityKey: 'SABLAGE', displayName: 'Sablage', colorHex: '#38BDF8', sequenceOrder: 1, allocationPercent: 30, surfaceM2: 100, estimatedCostMinor: 0, actualCostMinor: 0, status: 'DONE' },
        { id: '2', projectId: 'p1', activityId: 'a2', activityKey: 'EPOXY', displayName: 'Époxy', colorHex: '#22C55E', sequenceOrder: 2, allocationPercent: 70, surfaceM2: 100, estimatedCostMinor: 0, actualCostMinor: 0, status: 'IN_PROGRESS' },
      ],
    },
  ]);
  const sumRev = rows.reduce((s, r) => s + r.attributedRevenueMinor, 0);
  const sumCost = rows.reduce((s, r) => s + r.attributedCostMinor, 0);
  assert.equal(sumRev, 1000001);
  assert.equal(sumCost, 600001);
});

test('estimateMaterialQuantity computes configurable consumption per m2 with waste', () => {
  assert.equal(estimateMaterialQuantity(200, 0.35, 2, 5), 147);
});

test('computeCoatingEstimate rounds up whole containers and calculates exact centime breakdown', () => {
  // 200 m² × 0.35 kg/m² × 2 coats = 140 kg; +5% waste = 147 kg; 20 kg containers -> 8 seaux
  const res = computeCoatingEstimate({
    surfaceM2: 200,
    consumptionPerM2: 0.35,
    coats: 2,
    wastePercent: 5,
    containerSize: 20,
    unitCostMinor: 2500000, // 25 000.00 DA / seau
    laborCostPerM2Minor: 80000, // 800.00 DA / m²
    equipmentCostMinor: 1500000, // 15 000.00 DA
    transportCostMinor: 1000000, // 10 000.00 DA
    discountPercent: 10,
  });
  assert.equal(res.netQuantity, 140);
  assert.equal(res.grossQuantityWithWaste, 147);
  assert.equal(res.containersNeeded, 8);
  assert.equal(res.materialCostMinor, 20000000);
  assert.equal(res.laborCostMinor, 16000000);
  assert.equal(res.subtotalHtMinor, 38500000);
  assert.equal(res.discountMinor, 3850000);
  assert.equal(res.totalHtMinor, 34650000);
  assert.equal(res.costPerM2Minor, 173250);
});

test('computeCoatingEstimate supports continuous unit pricing and handles zero surface safely', () => {
  const continuous = computeCoatingEstimate({
    surfaceM2: 100,
    consumptionPerM2: 0.5,
    coats: 2,
    wastePercent: 10,
    containerSize: 0,
    unitCostMinor: 100000, // 1 000.00 DA / kg
  });
  assert.equal(continuous.grossQuantityWithWaste, 110);
  assert.equal(continuous.containersNeeded, 0);
  assert.equal(continuous.materialCostMinor, 11000000);
  assert.equal(continuous.costPerM2Minor, 110000);

  const empty = computeCoatingEstimate({
    surfaceM2: 0,
    consumptionPerM2: 0.4,
    coats: 2,
    unitCostMinor: 100000,
  });
  assert.equal(empty.totalHtMinor, 0);
  assert.equal(empty.costPerM2Minor, 0);
});
