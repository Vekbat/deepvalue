// =============================================================================
// DEFAULT ASSUMPTION GENERATOR
// Pure function — derives sensible starting assumptions from historical data.
// In production, pass live riskFreeRate and beta via `options`.
// =============================================================================

import type { DCFAssumptions, HistoricalFinancials } from "./engine";

// =============================================================================
// TYPES
// =============================================================================

export interface ScenarioAssumptions {
  base: DCFAssumptions;
  bear: DCFAssumptions;
  bull: DCFAssumptions;
}

export interface GenerateDefaultOptions {
  /** Projection horizon in years (default: 5) */
  projectionYears?: number;
  /**
   * 10-year risk-free rate.
   * Default: 4.5 % — replace with a live treasury fetch in production.
   */
  riskFreeRate?: number;
  /**
   * Levered beta.
   * Default: 1.0 — replace with a live market-data API value in production.
   */
  beta?: number;
  /**
   * Current EV/EBITDA multiple used to seed the exit-multiple assumption.
   * If omitted the engine tries to derive it from historicals.currentEV;
   * falls back to 12× if neither is available.
   */
  currentEVtoEBITDA?: number;
}

// =============================================================================
// PRIVATE HELPERS
// =============================================================================

function safeDiv(n: number, d: number, fallback = 0): number {
  if (!isFinite(d) || d === 0) return fallback;
  const r = n / d;
  return isFinite(r) ? r : fallback;
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

/** Last `n` elements of an array; safe for shorter arrays. */
function lastN<T>(arr: T[], n: number): T[] {
  return arr.slice(Math.max(0, arr.length - n));
}

/**
 * Trailing 3-year simple average of a ratio (values[i] / denominators[i]).
 * Falls back to `fallback` when no valid data points exist.
 */
function trailingAvgRatio(
  values: number[],
  denominators: number[],
  windowYears = 3,
  fallback = 0
): number {
  const vSlice = lastN(values, windowYears);
  const dSlice = lastN(denominators, windowYears);
  if (vSlice.length === 0) return fallback;

  const ratios = vSlice
    .map((v, i) => safeDiv(v, dSlice[i]))
    .filter((r) => isFinite(r));
  return ratios.length > 0 ? average(ratios) : fallback;
}

/**
 * Revenue CAGR over the full historical series.
 * Returns 0 if fewer than two data points or if any terminal value is ≤ 0.
 */
function computeRevenueCAGR(revenue: number[]): number {
  if (revenue.length < 2) return 0;
  const first = revenue[0];
  const last = revenue[revenue.length - 1];
  if (first <= 0 || last <= 0) return 0;
  return Math.pow(last / first, 1 / (revenue.length - 1)) - 1;
}

/**
 * Builds a linearly tapered growth rate schedule from `startGrowth` down to
 * `endGrowth` over `years` projection years.
 *
 * Example (years = 5, start = 15%, end = 3%):
 *   [15%, 12%, 9%, 6%, 3%]
 */
function buildTaperedGrowthRates(
  startGrowth: number,
  endGrowth: number,
  years: number
): number[] {
  if (years <= 0) return [];
  if (years === 1) return [startGrowth];
  return Array.from({ length: years }, (_, i) => {
    const t = i / (years - 1); // 0 at year 1, 1 at year N
    return startGrowth + t * (endGrowth - startGrowth);
  });
}

// =============================================================================
// MAIN EXPORT
// =============================================================================

/**
 * generateDefaultAssumptions
 *
 * Derives base, bear, and bull DCFAssumptions from historical financials.
 *
 * Bear  : growth rates ×0.70 (−30%), COGS% +200 bps (weaker gross margin)
 * Base  : tapered CAGR → 3%, trailing 3-year average margins
 * Bull  : growth rates ×1.30 (+30%), COGS% −200 bps (stronger gross margin)
 *
 * Edge cases handled:
 *   - Fewer than 3 years of history → uses available data
 *   - Missing / zero EBT → tax rate defaults to 21 %; floored at 15 %
 *   - No NWC delta data → NWC% defaults to 5 %
 *   - Zero or missing EBITDA → exit multiple defaults to 12×
 *   - Negative historical CAGR → allowed (no artificial floor beyond the cap)
 */
export function generateDefaultAssumptions(
  historicals: HistoricalFinancials,
  options?: GenerateDefaultOptions
): ScenarioAssumptions {
  const projectionYears = options?.projectionYears ?? 5;
  const n = historicals.revenue.length;

  // ── Revenue growth ─────────────────────────────────────────────────────────
  const historicalCAGR = computeRevenueCAGR(historicals.revenue);
  // Cap Year-1 growth at 60 % to prevent extreme extrapolation
  const cappedStartGrowth = Math.min(historicalCAGR, 0.6);
  const baseGrowthRates = buildTaperedGrowthRates(cappedStartGrowth, 0.03, projectionYears);

  // ── Trailing 3-year margin averages ───────────────────────────────────────
  const avgCogsPercent = trailingAvgRatio(historicals.cogs, historicals.revenue, 3, 0.5);
  const avgSgaPercent = trailingAvgRatio(historicals.sga, historicals.revenue, 3, 0.15);
  const avgRndPercent = trailingAvgRatio(historicals.rnd, historicals.revenue, 3, 0.0);
  const avgDaPercent = trailingAvgRatio(historicals.da, historicals.revenue, 3, 0.03);
  const avgSbcPercent = trailingAvgRatio(historicals.sbc, historicals.revenue, 3, 0.0);

  // ── CapEx% ────────────────────────────────────────────────────────────────
  const avgCapexPercent = trailingAvgRatio(historicals.capex, historicals.revenue, 3, 0.04);

  // ── NWC%: trailing 3-year average of (ΔWC / ΔRevenue) ────────────────────
  const nwcRatios: number[] = [];
  const nwcLen = Math.min(
    historicals.workingCapital.length,
    historicals.revenue.length
  );
  for (let i = 1; i < nwcLen; i++) {
    const dWC = historicals.workingCapital[i] - historicals.workingCapital[i - 1];
    const dRev = historicals.revenue[i] - historicals.revenue[i - 1];
    if (Math.abs(dRev) > 0) {
      nwcRatios.push(safeDiv(dWC, dRev));
    }
  }
  const last3NWC = lastN(nwcRatios, 3).filter(isFinite);
  const avgNWCPercent = last3NWC.length > 0 ? average(last3NWC) : 0.05;

  // ── Tax rate: 3-year average of TaxExpense / EBT; floor at 15 % ──────────
  const taxRateSamples: number[] = [];
  for (let i = Math.max(0, n - 3); i < n; i++) {
    const ebt = historicals.ebt[i];
    const tax = historicals.taxExpense[i];
    if (ebt !== undefined && tax !== undefined && ebt > 0 && tax >= 0) {
      taxRateSamples.push(safeDiv(tax, ebt));
    }
  }
  const rawTaxRate = taxRateSamples.length > 0 ? average(taxRateSamples) : 0.21;
  // Floor: 15 % (Pillar Two global minimum); cap: 40 % (sanity)
  const taxRate = Math.max(0.15, Math.min(rawTaxRate, 0.40));

  // ── WACC inputs ───────────────────────────────────────────────────────────
  // riskFreeRate and beta should be fetched from live data APIs in production.
  const riskFreeRate = options?.riskFreeRate ?? 0.045; // ~4.5% 10-yr US treasury
  const beta = options?.beta ?? 1.0;
  const erp = 0.055;                     // 5.5% equity risk premium (Damodaran)
  const sizePremium = 0.0;              // Set to a positive value for small-caps
  const companySpecificPremium = 0.0;
  const presTaxCostOfDebt = 0.055;      // 5.5% pre-tax cost of debt default
  const equityWeight = 0.80;
  const debtWeight = 0.20;

  // ── Terminal value ────────────────────────────────────────────────────────
  const terminalGrowthRate = 0.025; // 2.5% long-run GDP-like growth

  // Seed exit multiple from current EV/EBITDA if available
  const lastEBITDA = n > 0 ? (historicals.ebitda[n - 1] ?? 0) : 0;
  const currentEV = historicals.currentEV ?? 0;
  let derivedExitMultiple: number;
  if (options?.currentEVtoEBITDA !== undefined) {
    derivedExitMultiple = options.currentEVtoEBITDA;
  } else if (lastEBITDA > 0 && currentEV > 0) {
    derivedExitMultiple = safeDiv(currentEV, lastEBITDA, 12);
  } else {
    derivedExitMultiple = 12; // generic fallback
  }
  const exitMultiple = Math.max(1, derivedExitMultiple); // at least 1×

  // ── Equity bridge passthrough ─────────────────────────────────────────────
  const { netDebt, minorityInterest, preferredEquity, dilutedShares } = historicals;

  // ── Assemble base assumptions ─────────────────────────────────────────────
  const baseAssumptions: DCFAssumptions = {
    projectionYears,
    revenueGrowthRates: baseGrowthRates,
    cogsPercent: Array<number>(projectionYears).fill(avgCogsPercent),
    sgaPercent: Array<number>(projectionYears).fill(avgSgaPercent),
    rndPercent: Array<number>(projectionYears).fill(avgRndPercent),
    daPercent: Array<number>(projectionYears).fill(avgDaPercent),
    sbcPercent: Array<number>(projectionYears).fill(avgSbcPercent),
    otherExpenses: Array<number>(projectionYears).fill(0),
    taxRate: Array<number>(projectionYears).fill(taxRate),
    nwcPercent: Array<number>(projectionYears).fill(avgNWCPercent),
    capexPercent: Array<number>(projectionYears).fill(avgCapexPercent),
    addBackSBC: false,
    useMidYearConvention: true,
    riskFreeRate,
    beta,
    erp,
    sizePremium,
    companySpecificPremium,
    presTaxCostOfDebt,
    equityWeight,
    debtWeight,
    terminalGrowthRate,
    exitMultiple,
    terminalValueMethod: "blended",
    blendWeight: 0.5,
    netDebt,
    minorityInterest,
    preferredEquity,
    otherAdjustments: 0,
    dilutedShares,
    scenario: "base",
  };

  // ── Bear: growth ×0.70 (−30%), COGS% +200 bps ────────────────────────────
  // Reducing growth and widening the COGS% captures weaker pricing power and
  // slower top-line momentum simultaneously.
  const bearAssumptions: DCFAssumptions = {
    ...baseAssumptions,
    revenueGrowthRates: baseGrowthRates.map((g) => g * 0.7),
    cogsPercent: Array<number>(projectionYears).fill(avgCogsPercent + 0.02), // +200 bps → gross margin 200 bps worse
    scenario: "bear",
  };

  // ── Bull: growth ×1.30 (+30%), COGS% −200 bps ────────────────────────────
  const bullAssumptions: DCFAssumptions = {
    ...baseAssumptions,
    revenueGrowthRates: baseGrowthRates.map((g) => g * 1.3),
    cogsPercent: Array<number>(projectionYears).fill(Math.max(0, avgCogsPercent - 0.02)), // −200 bps, floor at 0
    scenario: "bull",
  };

  return { base: baseAssumptions, bear: bearAssumptions, bull: bullAssumptions };
}
