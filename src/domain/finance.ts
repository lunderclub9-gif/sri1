import type { InvoiceLine, ProjectActivityLink } from '../types/domain';

/**
 * Half-up rounding for integer minor-unit monetary calculations (Spec 7.3).
 * Avoids floating-point drift on invoices, VAT (TVA), and multi-activity allocations.
 */
export function roundHalfUp(numerator: number, denominator: number): number {
  if (denominator === 0) {
    throw new Error('Division by zero in monetary rounding');
  }
  const sign = numerator < 0 ? -1 : 1;
  const absNum = Math.abs(numerator);
  const absDen = Math.abs(denominator);
  return sign * Math.floor((absNum * 2 + absDen) / (absDen * 2));
}

export interface ComputedLine {
  lineHtMinor: number;
  lineTvaMinor: number;
  lineTtcMinor: number;
}

/**
 * Calculates HT, TVA, and TTC in exact integer minor units (centimes).
 * quantity can be fractional (e.g., 12.5 m²), scaled to milli-units (×1000) internally.
 */
export function computeLineAmounts(
  quantity: number,
  unitPriceMinor: number,
  tvaRateBps: number
): ComputedLine {
  const safeQtyMilli = Math.round(Number(quantity) * 1000);
  const safePrice = Math.trunc(Number(unitPriceMinor));
  const safeTvaBps = Math.trunc(Number(tvaRateBps));

  if (!Number.isFinite(safeQtyMilli) || safeQtyMilli < 0) {
    throw new Error('Quantité invalide');
  }
  if (!Number.isFinite(safePrice) || safePrice < 0) {
    throw new Error('Prix unitaire invalide');
  }
  if (!Number.isFinite(safeTvaBps) || safeTvaBps < 0 || safeTvaBps > 10000) {
    throw new Error('Taux de TVA invalide');
  }

  const lineHtMinor = roundHalfUp(safeQtyMilli * safePrice, 1000);
  const lineTvaMinor = roundHalfUp(lineHtMinor * safeTvaBps, 10000);
  const lineTtcMinor = lineHtMinor + lineTvaMinor;
  return { lineHtMinor, lineTvaMinor, lineTtcMinor };
}

export interface ComputedTotals {
  totalHtMinor: number;
  totalTvaMinor: number;
  totalTtcMinor: number;
  lines: InvoiceLine[];
}

export function computeInvoiceTotals(
  rawLines: Array<{
    id?: string;
    description: string;
    quantity: number;
    unit: string;
    unitPriceMinor: number;
    tvaRateBps: number;
  }>
): ComputedTotals {
  let totalHtMinor = 0;
  let totalTvaMinor = 0;
  const lines: InvoiceLine[] = rawLines.map((line, index) => {
    const computed = computeLineAmounts(line.quantity, line.unitPriceMinor, line.tvaRateBps);
    totalHtMinor += computed.lineHtMinor;
    totalTvaMinor += computed.lineTvaMinor;
    return {
      id: line.id || `line-${index + 1}`,
      description: line.description.trim(),
      quantity: line.quantity,
      unit: line.unit.trim() || 'u',
      unitPriceMinor: Math.trunc(line.unitPriceMinor),
      tvaRateBps: Math.trunc(line.tvaRateBps),
      ...computed,
    };
  });
  return {
    totalHtMinor,
    totalTvaMinor,
    totalTtcMinor: totalHtMinor + totalTvaMinor,
    lines,
  };
}

export function computeRemainingBalance(totalTtcMinor: number, paidMinor: number): number {
  return Math.max(0, Math.trunc(totalTtcMinor) - Math.trunc(paidMinor));
}

export function resolvePaymentStatus(
  totalTtcMinor: number,
  paidMinor: number,
  dueDateIso: string,
  todayIso: string
): 'PAID' | 'PARTIAL' | 'OVERDUE' | 'SENT' {
  if (paidMinor >= totalTtcMinor && totalTtcMinor > 0) return 'PAID';
  if (paidMinor > 0 && paidMinor < totalTtcMinor) return 'PARTIAL';
  if (dueDateIso < todayIso) return 'OVERDUE';
  return 'SENT';
}

export interface ActivityAttributionRow {
  activityKey: string;
  displayName: string;
  colorHex: string;
  projectCount: number;
  attributedRevenueMinor: number;
  attributedCostMinor: number;
  marginMinor: number;
  marginPercent: number;
}

/**
 * Computes multi-activity analytics WITHOUT double-counting project revenue/cost (Spec 5.7).
 * Uses each project's allocationPercent weights, assigning rounding remainder to the largest weight
 * so that SUM(attributed) === exact project total.
 */
export function allocateProjectMetricsByActivity(
  projects: Array<{
    revenueMinor: number;
    actualCostMinor: number;
    activities: ProjectActivityLink[];
  }>
): ActivityAttributionRow[] {
  const buckets = new Map<
    string,
    {
      activityKey: string;
      displayName: string;
      colorHex: string;
      projectCount: number;
      revenueMinor: number;
      costMinor: number;
    }
  >();

  for (const project of projects) {
    if (!project.activities || project.activities.length === 0) continue;
    const totalWeight = project.activities.reduce((sum, a) => sum + Math.max(0, a.allocationPercent), 0);
    const weights =
      totalWeight > 0
        ? project.activities.map((a) => Math.max(0, a.allocationPercent))
        : project.activities.map(() => 1);
    const denom = weights.reduce((s, w) => s + w, 0);

    let allocatedRev = 0;
    let allocatedCost = 0;
    let maxIdx = 0;
    weights.forEach((w, idx) => {
      if (w > weights[maxIdx]) maxIdx = idx;
    });

    const revShares = weights.map((w) => {
      const share = roundHalfUp(project.revenueMinor * w, denom);
      allocatedRev += share;
      return share;
    });
    revShares[maxIdx] += project.revenueMinor - allocatedRev;

    const costShares = weights.map((w) => {
      const share = roundHalfUp(project.actualCostMinor * w, denom);
      allocatedCost += share;
      return share;
    });
    costShares[maxIdx] += project.actualCostMinor - allocatedCost;

    project.activities.forEach((act, idx) => {
      const existing = buckets.get(act.activityKey);
      if (existing) {
        existing.projectCount += 1;
        existing.revenueMinor += revShares[idx];
        existing.costMinor += costShares[idx];
      } else {
        buckets.set(act.activityKey, {
          activityKey: act.activityKey,
          displayName: act.displayName,
          colorHex: act.colorHex,
          projectCount: 1,
          revenueMinor: revShares[idx],
          costMinor: costShares[idx],
        });
      }
    });
  }

  return Array.from(buckets.values())
    .map((b) => {
      const marginMinor = b.revenueMinor - b.costMinor;
      const marginPercent = b.revenueMinor > 0 ? roundHalfUp(marginMinor * 1000, b.revenueMinor) / 10 : 0;
      return {
        activityKey: b.activityKey,
        displayName: b.displayName,
        colorHex: b.colorHex,
        projectCount: b.projectCount,
        attributedRevenueMinor: b.revenueMinor,
        attributedCostMinor: b.costMinor,
        marginMinor,
        marginPercent,
      };
    })
    .sort((a, b) => b.attributedRevenueMinor - a.attributedRevenueMinor);
}

export function estimateMaterialQuantity(
  surfaceM2: number,
  consumptionPerM2: number,
  coats: number,
  wasteFactorPercent = 5
): number {
  if (surfaceM2 < 0 || consumptionPerM2 < 0 || coats < 0) return 0;
  const base = surfaceM2 * consumptionPerM2 * coats;
  const withWaste = base * (1 + Math.max(0, wasteFactorPercent) / 100);
  return Math.round(withWaste * 100) / 100;
}

export interface CoatingEstimateInput {
  surfaceM2: number;
  consumptionPerM2: number;
  coats: number;
  wastePercent?: number;
  containerSize?: number; // e.g. 20 kg or 25 L per bucket/drum; 0/omitted means continuous unit pricing
  unitCostMinor: number; // cost per unit (kg/L/m²) OR per container if containerSize > 0
  laborCostPerM2Minor?: number;
  equipmentCostMinor?: number;
  transportCostMinor?: number;
  discountPercent?: number;
}

export interface CoatingEstimateResult {
  netQuantity: number;
  grossQuantityWithWaste: number;
  containersNeeded: number;
  materialCostMinor: number;
  laborCostMinor: number;
  equipmentCostMinor: number;
  transportCostMinor: number;
  subtotalHtMinor: number;
  discountMinor: number;
  totalHtMinor: number;
  costPerM2Minor: number;
}

/**
 * Computes industrial coating material consumption and exact integer-centime cost estimate
 * (supports whole-container rounding up, waste %, labor/m², equipment, transport, and discount %).
 */
export function computeCoatingEstimate(input: CoatingEstimateInput): CoatingEstimateResult {
  const surface = Math.max(0, Number(input.surfaceM2) || 0);
  const consumption = Math.max(0, Number(input.consumptionPerM2) || 0);
  const coats = Math.max(0, Number(input.coats) || 0);
  const wastePct = Math.max(0, Math.min(100, Number(input.wastePercent) || 0));
  const containerSize = Math.max(0, Number(input.containerSize) || 0);
  const unitCostMinor = Math.max(0, Math.trunc(Number(input.unitCostMinor) || 0));
  const laborRateMinor = Math.max(0, Math.trunc(Number(input.laborCostPerM2Minor) || 0));
  const equipmentCostMinor = Math.max(0, Math.trunc(Number(input.equipmentCostMinor) || 0));
  const transportCostMinor = Math.max(0, Math.trunc(Number(input.transportCostMinor) || 0));
  const discountPct = Math.max(0, Math.min(100, Number(input.discountPercent) || 0));

  const netQuantity = Math.round(surface * consumption * coats * 100) / 100;
  const grossQuantityWithWaste = estimateMaterialQuantity(surface, consumption, coats, wastePct);
  const containersNeeded =
    containerSize > 0 && grossQuantityWithWaste > 0
      ? Math.ceil(grossQuantityWithWaste / containerSize)
      : 0;

  const materialCostMinor =
    containerSize > 0
      ? containersNeeded * unitCostMinor
      : roundHalfUp(Math.round(grossQuantityWithWaste * 1000) * unitCostMinor, 1000);

  const laborCostMinor = roundHalfUp(Math.round(surface * 1000) * laborRateMinor, 1000);
  const subtotalHtMinor = materialCostMinor + laborCostMinor + equipmentCostMinor + transportCostMinor;
  const discountBps = Math.round(discountPct * 100);
  const discountMinor = roundHalfUp(subtotalHtMinor * discountBps, 10000);
  const totalHtMinor = Math.max(0, subtotalHtMinor - discountMinor);
  const costPerM2Minor =
    surface > 0 ? roundHalfUp(totalHtMinor * 1000, Math.round(surface * 1000)) : 0;

  return {
    netQuantity,
    grossQuantityWithWaste,
    containersNeeded,
    materialCostMinor,
    laborCostMinor,
    equipmentCostMinor,
    transportCostMinor,
    subtotalHtMinor,
    discountMinor,
    totalHtMinor,
    costPerM2Minor,
  };
}

export function formatMoney(minorUnits: number, currency = 'DZD', locale = 'fr-DZ'): string {
  const value = minorUnits / 100;
  const formatted = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
    .format(value)
    .replace(/[\u202F\u00A0]/g, ' ');
  return currency === 'DZD' ? `${formatted} DA` : `${formatted} ${currency}`;
}
