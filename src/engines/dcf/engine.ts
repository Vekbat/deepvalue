// =============================================================================
// DCF CALCULATION ENGINE
// Pure functions — zero side effects, deterministic given the same inputs.
// All monetary values are assumed to be in consistent units (e.g. millions).
// =============================================================================

import type {
  DCFAssumptions,
  DCFOutput,
  DcfHistoricals,
  ImpliedMultiples,
  ProjectedYear,
  SensitivityMatrix,
  TerminalValueOutput,
  WACCOutput,
} from "./types";
import { projectRevenueDrivenLines } from "../shared/projections";

// =============================================================================
// UTILITY HELPERS
// =============================================================================

/** Returns `fallback` when denominator is 0 or non-finite. */
function safeDiv(numerator: number, denominator: number, fallback = 0): number {
  if (!isFinite(denominator) || denominator === 0) return fallback;
  const result = numerator / denominator;
  return isFinite(result) ? result : fallback;
}

/**
 * Safely reads a per-year assumption array.
 * If `i` is beyond the array length, the last element is repeated (flat extrapolation).
 * Returns 0 if the array is empty or undefined.
 */
function getYearVal(arr: number[], i: number): number {
  if (!arr || arr.length === 0) return 0;
  return arr[Math.min(i, arr.length - 1)] ?? 0;
}

/**
 * Bisection root-finding: locates x ∈ [lo, hi] such that f(x) ≈ 0.
 * Returns null if no sign change exists in the interval or if f returns
 * non-finite values at the boundaries.
 */
function bisection(
  f: (x: number) => number,
  lo: number,
  hi: number,
  tol = 1e-8,
  maxIter = 200
): number | null {
  let fLo = f(lo);
  const fHi = f(hi);

  if (!isFinite(fLo) || !isFinite(fHi)) return null;
  // No sign change → no guarantee of a root in this interval
  if (fLo * fHi > 0) return null;

  for (let i = 0; i < maxIter; i++) {
    const mid = (lo + hi) / 2;
    // A tiny rate change near WACC can still move the share price by dollars.
    // Only a repriced root passes, even when the bracket reaches machine precision.
    if (mid === lo || mid === hi) break;

    const fMid = f(mid);
    if (!isFinite(fMid)) return null;
    if (Math.abs(fMid) < tol) return mid;

    if (fLo * fMid <= 0) {
      hi = mid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }

  const best = Math.abs(fLo) <= Math.abs(f(hi)) ? lo : hi;
  return Math.abs(f(best)) < 0.005 ? best : null;
}

// =============================================================================
// 2. WACC
// =============================================================================

export function buildWACC(assumptions: DCFAssumptions): WACCOutput {
  // Override path: skip build-up entirely
  if (
    assumptions.waccOverride !== undefined &&
    assumptions.waccOverride !== null &&
    assumptions.waccOverride > 0
  ) {
    const eqRaw = Math.max(0, assumptions.equityWeight);
    const debtRaw = Math.max(0, assumptions.debtWeight);
    const denom = eqRaw + debtRaw;
    const equityWeightUsed = denom > 0 ? eqRaw / denom : 1;
    const debtWeightUsed = denom > 0 ? debtRaw / denom : 0;
    return {
      costOfEquity: NaN,
      afterTaxCostOfDebt: NaN,
      wacc: assumptions.waccOverride,
      isOverride: true,
      equityWeightUsed,
      debtWeightUsed,
    };
  }

  const costOfEquityBuildUp =
    assumptions.riskFreeRate +
    assumptions.beta * assumptions.erp +
    assumptions.sizePremium +
    assumptions.companySpecificPremium;
  // Equity ranks behind debt, so it never costs less than the company's own debt plus a spread.
  const floorSpread = assumptions.costOfEquityFloorSpread;
  const floor =
    typeof floorSpread === "number" && Number.isFinite(floorSpread) && assumptions.presTaxCostOfDebt > 0
      ? assumptions.presTaxCostOfDebt + floorSpread
      : Number.NEGATIVE_INFINITY;
  const costOfEquity = Math.max(costOfEquityBuildUp, floor);
  const floorParts = { costOfEquityBuildUp, costOfEquityFloored: floor > costOfEquityBuildUp };

  const afterTaxCostOfDebt =
    assumptions.presTaxCostOfDebt * (1 - (assumptions.taxRate[0] ?? 0.21));

  // Normalize capital-structure weights so valuation remains coherent even when
  // users enter weights that do not sum to 100%.
  const eqRaw = Math.max(0, assumptions.equityWeight);
  const debtRaw = Math.max(0, assumptions.debtWeight);
  const denom = eqRaw + debtRaw;
  const equityWeightUsed = denom > 0 ? eqRaw / denom : 1;
  const debtWeightUsed = denom > 0 ? debtRaw / denom : 0;

  // Zero-debt edge case: WACC collapses to cost of equity
  if (debtWeightUsed === 0) {
    return {
      costOfEquity,
      ...floorParts,
      afterTaxCostOfDebt,
      wacc: costOfEquity,
      isOverride: false,
      equityWeightUsed,
      debtWeightUsed,
    };
  }

  const wacc =
    equityWeightUsed * costOfEquity +
    debtWeightUsed * afterTaxCostOfDebt;

  return {
    costOfEquity,
    ...floorParts,
    afterTaxCostOfDebt,
    wacc,
    isOverride: false,
    equityWeightUsed,
    debtWeightUsed,
  };
}

// =============================================================================
// 1. PROJECTED FINANCIALS
// =============================================================================

/**
 * The revenue projections grow from. LTM revenue when the history carries it,
 * so the LTM column and Year 1 stay consistent; otherwise the last fiscal year.
 */
export function projectionBaseRevenue(historicals: DcfHistoricals): number {
  const n = historicals.revenue.length;
  return historicals.ltmRevenue ?? historicals.revenue[n - 1] ?? 0;
}

/** The stub, kept within a year. */
function stubOf(assumptions: Pick<DCFAssumptions, "stubFraction">): number {
  return clamp(assumptions.stubFraction ?? 0, 0, 0.999);
}

/**
 * Years from the valuation date to a projection year's cash flow. With a stub
 * s, year one's remaining cash arrives over 1 − s years (mid-point (1 − s) / 2
 * under the mid-year convention) and every later year is s years nearer.
 */
function discountPeriodFor(i: number, useMidYearConvention: boolean, stub: number): number {
  if (useMidYearConvention) return i === 0 ? (1 - stub) / 2 : i + 0.5 - stub;
  return i + 1 - stub;
}

/** Share of a projection year's cash flow still to come at the valuation date. */
const cashShareFor = (i: number, stub: number): number => (i === 0 ? 1 - stub : 1);

type TerminalBasis = Pick<
  DCFAssumptions,
  "normaliseTerminalYear" | "addBackSBC" | "nwcPercent" | "projectionYears" | "terminalFixedAssetPercent" | "terminalAmortizationShare"
>;

/**
 * The parts of the first year after the projection: the cash flow the
 * perpetuity starts from is a × (1 + g) − c × g. Normalised, a is NOPAT (plus
 * SBC when added back) plus the amortization of intangibles, and c is the
 * capital growth ties up: working capital and net fixed assets, each held at its
 * share of revenue. Capital spending is then depreciation (D&A less the
 * amortization of intangibles, which acquisitions brought and nothing replaces)
 * plus growth × fixed assets. Otherwise a is the last year's UFCF.
 */
function terminalParts(last: ProjectedYear, basis: TerminalBasis): { a: number; c: number } {
  if (!basis.normaliseTerminalYear) return { a: last.ufcf, c: 0 };
  const sbc = basis.addBackSBC ? last.sbc : 0;
  const amortization = Math.max(last.da, 0) * clamp(basis.terminalAmortizationShare ?? 0, 0, 1);
  return {
    a: last.nopat + sbc + amortization,
    c: last.revenue * (getYearVal(basis.nwcPercent, basis.projectionYears - 1) + Math.max(basis.terminalFixedAssetPercent ?? 0, 0)),
  };
}

/** The cash flow a perpetuity at growth g starts from, the year after the projection. */
export function terminalCashFlow(last: ProjectedYear, g: number, basis: TerminalBasis): number {
  const { a, c } = terminalParts(last, basis);
  return a * (1 + g) - c * g;
}

function projectFinancials(
  historicals: DcfHistoricals,
  assumptions: DCFAssumptions,
  wacc: number
): { years: ProjectedYear[]; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  const n = historicals.revenue.length;
  if (n === 0) {
    errors.push("No historical revenue data provided.");
    return { years: [], errors, warnings };
  }

  const lastRevenue = projectionBaseRevenue(historicals);
  const lastCalYear = historicals.years[n - 1] ?? new Date().getFullYear();

  if (lastRevenue === 0) {
    warnings.push(
      "Last historical revenue is zero — projections may produce meaningless results."
    );
  }

  // Revenue, D&A, SBC, capex and the change in working capital come from the
  // projection core shared with the LBO engine.
  const drivenLines = projectRevenueDrivenLines(lastRevenue, assumptions.projectionYears, {
    growthRate: (i) => assumptions.revenueGrowthRates[i] ?? 0,
    daPercent: (i) => getYearVal(assumptions.daPercent, i),
    sbcPercent: (i) => getYearVal(assumptions.sbcPercent, i),
    capexPercent: (i) => getYearVal(assumptions.capexPercent, i),
    nwcPercent: (i) => getYearVal(assumptions.nwcPercent, i),
  });

  const projected: ProjectedYear[] = [];

  for (let i = 0; i < assumptions.projectionYears; i++) {
    const year = lastCalYear + i + 1;
    const line = drivenLines[i];
    const growthRate = line.growthRate;

    if (assumptions.revenueGrowthRates[i] === undefined) {
      warnings.push(
        `Growth rate for year ${year} (index ${i}) not provided; defaulting to 0%.`
      );
    }

    const revenue = line.revenue;
    const cogs = revenue * getYearVal(assumptions.cogsPercent, i);
    const grossProfit = revenue - cogs;
    const sga = revenue * getYearVal(assumptions.sgaPercent, i);
    const rnd = revenue * getYearVal(assumptions.rndPercent, i);
    const da = line.depreciationAndAmortization;
    const sbc = line.stockBasedCompensation;
    const otherExpenses = assumptions.otherExpensesPercent
      ? revenue * getYearVal(assumptions.otherExpensesPercent, i)
      : getYearVal(assumptions.otherExpenses, i);

    // EBIT = Gross Profit − SG&A − R&D − D&A − SBC − Other
    const ebit = grossProfit - sga - rnd - da - sbc - otherExpenses;
    // EBITDA = EBIT + D&A  (D&A already deducted from EBIT, so adding back)
    const ebitda = ebit + da;
    // No current refund or future tax asset without evidence of recoverability.
    const nopat = ebit > 0 ? ebit * (1 - getYearVal(assumptions.taxRate, i)) : ebit;

    const capex = line.capex;
    // ΔWC = ΔRevenue × NWC%
    const deltaWC = line.changeInNwc;

    // UFCF = NOPAT + D&A − CapEx − ΔWC [+ SBC if toggled]
    const sbcAddBack = assumptions.addBackSBC ? sbc : 0;
    const ufcf = nopat + da - capex - deltaWC + sbcAddBack;

    // Discount: from the valuation date, leaving out the part of year one already passed.
    const stub = stubOf(assumptions);
    const discountPeriod = discountPeriodFor(i, assumptions.useMidYearConvention, stub);
    const discountFactor = 1 / Math.pow(1 + wacc, discountPeriod);
    const pvUFCF = ufcf * cashShareFor(i, stub) * discountFactor;

    projected.push({
      year,
      revenueGrowthRate: growthRate,
      revenue,
      cogs,
      grossProfit,
      grossMargin: safeDiv(grossProfit, revenue),
      sga,
      rnd,
      da,
      sbc,
      otherExpenses,
      ebit,
      ebitMargin: safeDiv(ebit, revenue),
      ebitda,
      ebitdaMargin: safeDiv(ebitda, revenue),
      nopat,
      capex,
      deltaWC,
      ufcf,
      discountPeriod,
      discountFactor,
      pvUFCF,
    });
  }

  return { years: projected, errors, warnings };
}

// =============================================================================
// 3. TERMINAL VALUE
// =============================================================================

/**
 * Present value of the terminal value, each method discounted on its own clock.
 *
 * The perpetuity value capitalises a cash flow stream; under the mid-year
 * convention those flows arrive mid-year, so it is discounted N − 0.5 years.
 * The exit multiple value is a price paid at the END of year N, so it is
 * discounted the full N years whatever the convention. A blend discounts
 * each part on its own period before weighting.
 */
export function presentValueOfTerminal(
  perpetuityTV: number | null,
  exitMultipleTV: number,
  method: "perpetuity" | "exitMultiple" | "blended",
  blendWeight: number,
  wacc: number,
  projectionYears: number,
  useMidYearConvention: boolean
): number {
  const perpetuityPeriod = useMidYearConvention ? projectionYears - 0.5 : projectionYears;
  const pvExit = exitMultipleTV / Math.pow(1 + wacc, projectionYears);
  // No perpetuity value (WACC ≤ g): the exit multiple stands alone.
  if (method === "exitMultiple" || perpetuityTV === null) return pvExit;
  const pvPerpetuity = perpetuityTV / Math.pow(1 + wacc, perpetuityPeriod);
  if (method === "perpetuity") return pvPerpetuity;
  return blendWeight * pvPerpetuity + (1 - blendWeight) * pvExit;
}

function computeTerminalValue(
  lastProjectedYear: ProjectedYear,
  wacc: number,
  assumptions: DCFAssumptions,
  errors: string[],
  warnings: string[]
): { tvOutput: TerminalValueOutput; pvTV: number } {
  const { terminalGrowthRate, exitMultiple, terminalValueMethod } = assumptions;
  const blendWeight = assumptions.blendWeight ?? 0.5;

  // ── Perpetuity growth model: TV = UFCF_N+1 / (WACC − g) ─────────────────
  let perpetuityGrowthTV: number | null = null;
  if (wacc <= terminalGrowthRate) {
    // An error only where the method chosen uses the perpetuity: the exit multiple alone is valid at any growth.
    if (terminalValueMethod !== "exitMultiple") errors.push(
      `WACC (${(wacc * 100).toFixed(2)}%) must exceed terminal growth rate ` +
        `(${(terminalGrowthRate * 100).toFixed(2)}%). ` +
        `Perpetuity terminal value cannot be computed — ∞ avoided.`
    );
  } else {
    perpetuityGrowthTV =
      terminalCashFlow(lastProjectedYear, terminalGrowthRate, assumptions) /
      (wacc - terminalGrowthRate);
  }

  // ── Exit multiple model: TV = EBITDA_N × multiple ────────────────────────
  // Negative EBITDA → negative TV; we still compute it (don't mask the result).
  const exitMultipleTV = lastProjectedYear.ebitda * exitMultiple;

  // ── Select blended TV based on method ────────────────────────────────────
  let blendedTV: number;
  switch (terminalValueMethod) {
    case "perpetuity":
      // If perpetuity is unavailable (WACC ≤ g), fall back to exit multiple
      // and leave the error already recorded above.
      blendedTV = perpetuityGrowthTV !== null ? perpetuityGrowthTV : exitMultipleTV;
      break;
    case "exitMultiple":
      blendedTV = exitMultipleTV;
      break;
    case "blended":
      blendedTV =
        perpetuityGrowthTV !== null
          ? blendWeight * perpetuityGrowthTV + (1 - blendWeight) * exitMultipleTV
          : exitMultipleTV; // graceful fallback
      break;
    default:
      blendedTV = exitMultipleTV;
  }

  // ── Discount the terminal value ───────────────────────────────────────────
  const pvTV = presentValueOfTerminal(
    perpetuityGrowthTV,
    exitMultipleTV,
    terminalValueMethod,
    blendWeight,
    wacc,
    assumptions.projectionYears - stubOf(assumptions),
    assumptions.useMidYearConvention
  );

  // ── Cross-checks ──────────────────────────────────────────────────────────
  // 1. What exit multiple does the perpetuity TV imply?
  let impliedExitMultipleFromPerpetuit: number | null = null;
  if (perpetuityGrowthTV !== null && lastProjectedYear.ebitda !== 0) {
    impliedExitMultipleFromPerpetuit = safeDiv(
      perpetuityGrowthTV,
      lastProjectedYear.ebitda
    );
  }

  // 2. What growth rate does the exit-multiple TV imply?
  // Derived from: TV = (a × (1+g) − c × g) / (WACC − g)
  //   → g = (TV × WACC − a) / (TV + a − c)
  let impliedGrowthFromExitMultiple: number | null = null;
  const { a, c } = terminalParts(lastProjectedYear, assumptions);
  const denomGrowth = exitMultipleTV + a - c;
  if (denomGrowth !== 0 && a !== 0) {
    impliedGrowthFromExitMultiple = safeDiv(exitMultipleTV * wacc - a, denomGrowth);
  }

  // 3. The two methods should roughly agree; say so when they do not.
  if (perpetuityGrowthTV !== null && perpetuityGrowthTV > 0 && exitMultipleTV > 0) {
    const gap = exitMultipleTV / perpetuityGrowthTV - 1;
    if (Math.abs(gap) > 0.25) {
      const implied = impliedExitMultipleFromPerpetuit;
      warnings.push(
        `The exit multiple's terminal value is ${Math.round(Math.abs(gap) * 100)}% ${gap > 0 ? "above" : "below"} the perpetuity method's` +
          (implied !== null ? `, which implies ${implied.toFixed(1)}x EBITDA against the ${exitMultiple.toFixed(1)}x used` : "") +
          ". Check the growth rate and the multiple against each other."
      );
    }
  }

  return {
    tvOutput: {
      perpetuityGrowthTV,
      exitMultipleTV,
      blendedTV,
      method: terminalValueMethod,
      pvTerminalValue: pvTV,
      tvAsPctOfEV: 0, // back-filled after EV is known
      impliedExitMultipleFromPerpetuit,
      impliedGrowthFromExitMultiple,
    },
    pvTV,
  };
}

// =============================================================================
// INTERNAL VALUATION HELPER
// Used by sensitivity analysis and reverse DCF so we don't repeat
// the discounting/TV logic inline.
// =============================================================================

/** Stress discount rates without changing operations, net claims or timing.
 * A missing perpetuity remains unavailable, including at the reference rate. */
export function discountStress(dcf: DCFOutput, a: DCFAssumptions, waccShift: number, growthShift = 0): number | null {
  const method = effectiveTerminalMethod(a);
  const wacc = dcf.wacc.wacc + waccShift;
  if (dcf.errors.length || !(a.dilutedShares > 0) || !(wacc > 0) || (method === "exitMultiple" && growthShift !== 0)) return null;
  const price = valuationFromProjectedCFs(
    dcf.projectedFinancials, wacc, a.terminalGrowthRate + growthShift, a.exitMultiple, method,
    a.blendWeight ?? 0.5, a.useMidYearConvention, a.projectionYears, a,
  )?.sharePrice;
  return price != null && Number.isFinite(price) ? price : null;
}

/**
 * Re-values the company using a fixed set of projected cash flows but with
 * potentially different WACC / terminal-value parameters.
 * Returns null when the parameter combination is invalid (e.g. WACC ≤ TGR
 * with perpetuity method).
 */
function valuationFromProjectedCFs(
  projectedYears: ProjectedYear[],
  wacc: number,
  terminalGrowthRate: number,
  exitMultiple: number,
  terminalValueMethod: "perpetuity" | "exitMultiple" | "blended",
  blendWeight: number,
  useMidYearConvention: boolean,
  projectionYears: number,
  bridge: Pick<
    DCFAssumptions,
    | "netDebt"
    | "minorityInterest"
    | "preferredEquity"
    | "otherAdjustments"
    | "dilutedShares"
    | "stubFraction"
  > &
    TerminalBasis
): { ev: number; equityValue: number; sharePrice: number } | null {
  if (projectedYears.length === 0) return null;

  const lastYear = projectedYears[projectedYears.length - 1];

  // Recompute PV of UFCFs with the new WACC
  const stub = stubOf(bridge);
  let sumPVUFCFs = 0;
  for (let i = 0; i < projectedYears.length; i++) {
    const period = discountPeriodFor(i, useMidYearConvention, stub);
    sumPVUFCFs += (projectedYears[i].ufcf * cashShareFor(i, stub)) / Math.pow(1 + wacc, period);
  }

  // Terminal value
  let perpetuityTV: number | null = null;
  if (wacc > terminalGrowthRate) {
    perpetuityTV =
      terminalCashFlow(lastYear, terminalGrowthRate, bridge) / (wacc - terminalGrowthRate);
  }
  const exitTV = lastYear.ebitda * exitMultiple;

  if (terminalValueMethod !== "exitMultiple" && perpetuityTV === null) return null;

  const pvTV = presentValueOfTerminal(
    perpetuityTV,
    exitTV,
    terminalValueMethod,
    blendWeight,
    wacc,
    projectionYears - stub,
    useMidYearConvention
  );

  const ev = sumPVUFCFs + pvTV;
  const equityValue =
    ev - bridge.netDebt - bridge.minorityInterest - bridge.preferredEquity + bridge.otherAdjustments;
  const sharePrice =
    bridge.dilutedShares > 0 ? equityValue / bridge.dilutedShares : 0;

  return { ev, equityValue, sharePrice };
}

// =============================================================================
// 6. SENSITIVITY ANALYSIS
// =============================================================================

function buildRange(base: number, step: number, totalSteps: number): number[] {
  const half = Math.floor(totalSteps / 2);
  return Array.from({ length: totalSteps }, (_, i) => base + (i - half) * step);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function computeSensitivityWACCvsTGR(
  projectedYears: ProjectedYear[],
  baseWacc: number,
  assumptions: DCFAssumptions
): SensitivityMatrix {
  const STEPS = 9;
  const WACC_STEP = 0.005; // 0.5 %
  const TGR_STEP = 0.005;  // 0.5 %

  const waccValues = buildRange(baseWacc, WACC_STEP, STEPS).map((w) =>
    clamp(w, 0.01, 0.6)
  );
  const tgrValues = buildRange(assumptions.terminalGrowthRate, TGR_STEP, STEPS).map((g) =>
    clamp(g, -0.05, 0.08)
  );

  const matrix: number[][] = waccValues.map((w) =>
    tgrValues.map((g) => {
      // A cell whose growth reaches its WACC has no perpetuity value: it is shown empty at its own inputs, not filled
      // with the value at a growth lowered under the label.
      if (assumptions.terminalValueMethod !== "exitMultiple" && g >= w) return NaN;
      const tgrForCell = g;
      const result = valuationFromProjectedCFs(
        projectedYears,
        w,
        tgrForCell,
        assumptions.exitMultiple,
        assumptions.terminalValueMethod,
        assumptions.blendWeight ?? 0.5,
        assumptions.useMidYearConvention,
        assumptions.projectionYears,
        assumptions
      );
      return result ? result.sharePrice : NaN;
    })
  );

  return {
    rowLabel: "WACC",
    colLabel: "Terminal Growth Rate",
    rowValues: waccValues,
    colValues: tgrValues,
    matrix,
  };
}

function computeSensitivityWACCvsExitMult(
  projectedYears: ProjectedYear[],
  baseWacc: number,
  assumptions: DCFAssumptions
): SensitivityMatrix {
  const STEPS = 9;
  const WACC_STEP = 0.005; // 0.5 %
  const MULT_STEP = 1.0;   // 1x

  const waccValues = buildRange(baseWacc, WACC_STEP, STEPS).map((w) =>
    clamp(w, 0.01, 0.6)
  );
  const multValues = buildRange(assumptions.exitMultiple, MULT_STEP, STEPS).map((m) =>
    Math.max(1, m)
  );

  const matrix: number[][] = waccValues.map((w) =>
    multValues.map((m) => {
      const result = valuationFromProjectedCFs(
        projectedYears,
        w,
        assumptions.terminalGrowthRate,
        m,
        // Always use exit-multiple method for this table so WACC vs TGR
        // interactions don't contaminate the reading.
        "exitMultiple",
        0.5,
        assumptions.useMidYearConvention,
        assumptions.projectionYears,
        assumptions
      );
      return result ? result.sharePrice : NaN;
    })
  );

  return {
    rowLabel: "WACC",
    colLabel: "Exit Multiple (EV/EBITDA)",
    rowValues: waccValues,
    colValues: multValues,
    matrix,
  };
}

// =============================================================================
// 7. REVERSE DCF
// =============================================================================

/**
 * Finds the uniform revenue CAGR across all projection years that makes the
 * DCF-implied share price equal to the current market price.
 * Uses bisection over the range [−30%, +150%].
 */
function reverseDCFImpliedCAGR(
  historicals: DcfHistoricals,
  assumptions: DCFAssumptions,
  wacc: number,
  targetPrice: number
): number | null {
  const f = (cagr: number): number => {
    const modAssumptions: DCFAssumptions = {
      ...assumptions,
      revenueGrowthRates: Array<number>(assumptions.projectionYears).fill(cagr),
    };
    const { years: projYears } = projectFinancials(historicals, modAssumptions, wacc);
    if (projYears.length === 0) return NaN;

    const result = valuationFromProjectedCFs(
      projYears,
      wacc,
      assumptions.terminalGrowthRate,
      assumptions.exitMultiple,
      assumptions.terminalValueMethod,
      assumptions.blendWeight ?? 0.5,
      assumptions.useMidYearConvention,
      assumptions.projectionYears,
      assumptions
    );
    return result ? result.sharePrice - targetPrice : NaN;
  };

  return bisection(f, -0.30, 1.50, 1e-6, 150);
}

/**
 * Finds the EBITDA margin, the same in every projected year, that makes the DCF-implied share price equal to the
 * current market price, with revenue growth, D&A, capital spending and working capital as assumed. The margin is
 * moved through the cost of revenue line. Bisection over [−50%, 95%].
 */
function reverseDCFImpliedMargin(
  historicals: DcfHistoricals,
  assumptions: DCFAssumptions,
  wacc: number,
  targetPrice: number
): number | null {
  const base = projectFinancials(historicals, assumptions, wacc).years;
  if (base.length === 0) return null;
  const f = (margin: number): number => {
    const modAssumptions: DCFAssumptions = {
      ...assumptions,
      // Each year's cost of revenue moves by the gap between its margin and the one tried.
      cogsPercent: base.map((year, i) => getYearVal(assumptions.cogsPercent, i) + (year.ebitdaMargin - margin)),
    };
    const { years: projYears } = projectFinancials(historicals, modAssumptions, wacc);
    if (projYears.length === 0) return NaN;
    const result = valuationFromProjectedCFs(
      projYears,
      wacc,
      assumptions.terminalGrowthRate,
      assumptions.exitMultiple,
      assumptions.terminalValueMethod,
      assumptions.blendWeight ?? 0.5,
      assumptions.useMidYearConvention,
      assumptions.projectionYears,
      assumptions
    );
    return result ? result.sharePrice - targetPrice : NaN;
  };
  return bisection(f, -0.5, 0.95, 1e-6, 150);
}

/**
 * Finds the terminal growth rate that makes the DCF-implied share price equal
 * to the current market price.  Uses the perpetuity model regardless of the
 * base assumption's method (the implied TGR is only meaningful under perpetuity).
 * Searches in [−15%, WACC − 0.01%].
 */
function reverseDCFImpliedTGR(
  projectedYears: ProjectedYear[],
  assumptions: DCFAssumptions,
  wacc: number,
  targetPrice: number
): number | null {
  const maxTGR = wacc - 0.0001;

  const f = (tgr: number): number => {
    if (wacc <= tgr) return Infinity; // guard
    const result = valuationFromProjectedCFs(
      projectedYears,
      wacc,
      tgr,
      assumptions.exitMultiple,
      "perpetuity",
      0.5,
      assumptions.useMidYearConvention,
      assumptions.projectionYears,
      assumptions
    );
    return result ? result.sharePrice - targetPrice : NaN;
  };

  return bisection(f, -0.15, maxTGR, 1e-6, 150);
}

// =============================================================================
// 5. EQUITY BRIDGE
// =============================================================================

function computeEquityBridge(
  ev: number,
  assumptions: DCFAssumptions
): { equityValue: number; impliedSharePrice: number } {
  const equityValue =
    ev -
    assumptions.netDebt -
    assumptions.minorityInterest -
    assumptions.preferredEquity +
    assumptions.otherAdjustments;

  const impliedSharePrice =
    assumptions.dilutedShares > 0
      ? safeDiv(equityValue, assumptions.dilutedShares)
      : 0;

  return { equityValue, impliedSharePrice };
}

// =============================================================================
// 8. IMPLIED MULTIPLES (at DCF-implied price, Year-1 projected financials)
// =============================================================================

function computeImpliedMultiples(
  enterpriseValue: number,
  equityValue: number,
  year1: ProjectedYear
): ImpliedMultiples {
  return {
    evToNtmEbitda:
      year1.ebitda !== 0 ? safeDiv(enterpriseValue, year1.ebitda) : null,
    evToNtmRevenue:
      year1.revenue !== 0 ? safeDiv(enterpriseValue, year1.revenue) : null,
    equityToNopat: year1.nopat > 0 ? safeDiv(equityValue, year1.nopat) : null,
    fcffYieldOnEV: enterpriseValue !== 0 ? safeDiv(year1.ufcf, enterpriseValue) : null,
  };
}

// =============================================================================
// EMPTY OUTPUT HELPER (used for early-return on fatal errors)
// =============================================================================

function emptyOutput(
  waccResult: WACCOutput,
  assumptions: DCFAssumptions,
  errors: string[],
  warnings: string[]
): DCFOutput {
  return {
    projectedFinancials: [],
    wacc: waccResult,
    terminalValue: {
      perpetuityGrowthTV: null,
      exitMultipleTV: null as unknown as number,
      blendedTV: 0,
      method: assumptions.terminalValueMethod,
      pvTerminalValue: 0,
      tvAsPctOfEV: 0,
      impliedExitMultipleFromPerpetuit: null,
      impliedGrowthFromExitMultiple: null,
    },
    pvUFCFs: [],
    sumPVUFCFs: 0,
    pvTerminalValue: 0,
    enterpriseValue: 0,
    equityValue: 0,
    impliedSharePrice: 0,
    sensitivityWACCvsTerminalGrowth: {
      rowLabel: "WACC",
      colLabel: "Terminal Growth Rate",
      rowValues: [],
      colValues: [],
      matrix: [],
    },
    sensitivityWACCvsExitMultiple: {
      rowLabel: "WACC",
      colLabel: "Exit Multiple (EV/EBITDA)",
      rowValues: [],
      colValues: [],
      matrix: [],
    },
    reverseDCF: { impliedRevenueCAGR: null, impliedTerminalGrowthRate: null, impliedEbitdaMargin: null },
    impliedMultiples: {
      evToNtmEbitda: null,
      evToNtmRevenue: null,
      equityToNopat: null,
      fcffYieldOnEV: null,
    },
    errors,
    warnings,
  };
}

// =============================================================================
// MAIN ENTRY POINT
// =============================================================================

/**
 * calculateDCF — pure, side-effect-free DCF engine.
 *
 * @param historicals  Historical financial data.
 * @param assumptions  Modelling assumptions (projections, WACC, TV, etc.).
 * @returns            Full DCF output including projected financials, valuation,
 *                     sensitivity tables, reverse-DCF, and implied multiples.
 */
/**
 * The terminal method a blend's weights leave in effect: a blend with all its weight on one method is that method, so
 * it is validated, priced and given its sensitivity grid as that method is (no growth error at 0% perpetuity weight).
 */
export function effectiveTerminalMethod(assumptions: Pick<DCFAssumptions, "terminalValueMethod" | "blendWeight">): DCFAssumptions["terminalValueMethod"] {
  if (assumptions.terminalValueMethod !== "blended") return assumptions.terminalValueMethod;
  const weight = assumptions.blendWeight ?? 0.5;
  return weight <= 0 ? "exitMultiple" : weight >= 1 ? "perpetuity" : "blended";
}

export function calculateDCF(
  historicals: DcfHistoricals,
  given: DCFAssumptions
): DCFOutput {
  const method = effectiveTerminalMethod(given);
  const assumptions: DCFAssumptions = method === given.terminalValueMethod ? given : { ...given, terminalValueMethod: method };
  const errors: string[] = [];
  const warnings: string[] = [];

  const rawWeightSum = assumptions.equityWeight + assumptions.debtWeight;
  if (
    assumptions.waccOverride === undefined &&
    Math.abs(rawWeightSum - 1) > 0.01
  ) {
    warnings.push(
      `Equity + debt weights sum to ${(rawWeightSum * 100).toFixed(
        1
      )}% (not 100%). Weights were normalized for WACC.`
    );
  }

  // ── WACC ──────────────────────────────────────────────────────────────────
  const waccResult = buildWACC(assumptions);
  const wacc = waccResult.wacc;

  if (!isFinite(wacc) || wacc <= 0) {
    errors.push(`Computed WACC (${wacc}) is invalid — check your WACC inputs.`);
    return emptyOutput(waccResult, assumptions, errors, warnings);
  }
  if (wacc > 1) {
    errors.push(
      `Computed WACC (${(wacc * 100).toFixed(
        2
      )}%) is unrealistically high — check cost of capital assumptions.`
    );
    return emptyOutput(waccResult, assumptions, errors, warnings);
  }
  if (wacc < 0.02) {
    warnings.push(
      `Computed WACC (${(wacc * 100).toFixed(
        2
      )}%) is very low; valuation is highly sensitive to terminal assumptions.`
    );
  }

  // ── PROJECTED FINANCIALS ──────────────────────────────────────────────────
  const {
    years: projectedYears,
    errors: projErrors,
    warnings: projWarnings,
  } = projectFinancials(historicals, assumptions, wacc);

  errors.push(...projErrors);
  warnings.push(...projWarnings);

  if (projectedYears.length === 0) {
    return emptyOutput(waccResult, assumptions, errors, warnings);
  }

  // ── PV OF UFCFs ───────────────────────────────────────────────────────────
  const pvUFCFs = projectedYears.map((y) => y.pvUFCF);
  const sumPVUFCFs = pvUFCFs.reduce((acc, v) => acc + v, 0);

  // ── TERMINAL VALUE ────────────────────────────────────────────────────────
  const lastYear = projectedYears[projectedYears.length - 1];
  const { tvOutput, pvTV } = computeTerminalValue(lastYear, wacc, assumptions, errors, warnings);
  if (projectedYears.some(year => year.ebit < 0)) {
    warnings.push("Loss years receive no tax refund. No future tax saving from losses is recognized without a supported utilization schedule.");
  }
  if (assumptions.terminalValueMethod !== "exitMultiple") {
    const next = terminalCashFlow(lastYear, assumptions.terminalGrowthRate, assumptions);
    if (next <= 0) warnings.push("Terminal cash flow is nonpositive. Model a recovery explicitly before relying on a perpetuity.");
    else if (lastYear.ufcf < 0) warnings.push("Cash flow turns positive only at the terminal transition. Check replacement spending and the return on new investment.");
  }

  // ── ENTERPRISE VALUE ──────────────────────────────────────────────────────
  const enterpriseValue = sumPVUFCFs + pvTV;

  // Back-fill tvAsPctOfEV
  tvOutput.tvAsPctOfEV =
    enterpriseValue !== 0 ? safeDiv(pvTV, enterpriseValue) : 0;

  // ── EQUITY BRIDGE ─────────────────────────────────────────────────────────
  const { equityValue, impliedSharePrice } = computeEquityBridge(
    enterpriseValue,
    assumptions
  );

  // ── SENSITIVITY ANALYSIS ──────────────────────────────────────────────────
  const sensitivityWACCvsTerminalGrowth = computeSensitivityWACCvsTGR(
    projectedYears,
    wacc,
    assumptions
  );
  const sensitivityWACCvsExitMultiple = computeSensitivityWACCvsExitMult(
    projectedYears,
    wacc,
    assumptions
  );

  // ── REVERSE DCF ───────────────────────────────────────────────────────────
  let impliedRevenueCAGR: number | null = null;
  let impliedTerminalGrowthRate: number | null = null;
  let impliedEbitdaMargin: number | null = null;

  const targetPrice = historicals.currentPrice;
  if (targetPrice > 0 && assumptions.dilutedShares > 0) {
    impliedRevenueCAGR = reverseDCFImpliedCAGR(
      historicals,
      assumptions,
      wacc,
      targetPrice
    );
    impliedTerminalGrowthRate = reverseDCFImpliedTGR(
      projectedYears,
      assumptions,
      wacc,
      targetPrice
    );
    impliedEbitdaMargin = reverseDCFImpliedMargin(historicals, assumptions, wacc, targetPrice);
    if (impliedTerminalGrowthRate !== null && wacc - impliedTerminalGrowthRate < 0.005) {
      warnings.push("The market-implied growth rate is within 50 basis points of WACC. Small rate changes have an outsized effect on this estimate.");
    }
  } else if (targetPrice <= 0) {
    warnings.push("Current price ≤ 0 — reverse DCF skipped.");
  }

  // ── IMPLIED MULTIPLES ─────────────────────────────────────────────────────
  const year1 = projectedYears[0];
  const impliedMultiples = computeImpliedMultiples(enterpriseValue, equityValue, year1);

  return {
    projectedFinancials: projectedYears,
    wacc: waccResult,
    terminalValue: tvOutput,
    pvUFCFs,
    sumPVUFCFs,
    pvTerminalValue: pvTV,
    enterpriseValue,
    equityValue,
    impliedSharePrice,
    sensitivityWACCvsTerminalGrowth,
    sensitivityWACCvsExitMultiple,
    reverseDCF: { impliedRevenueCAGR, impliedTerminalGrowthRate, impliedEbitdaMargin },
    impliedMultiples,
    errors,
    warnings,
  };
}
