// =============================================================================
// DCF CALCULATION ENGINE
// Pure functions — zero side effects, deterministic given the same inputs.
// All monetary values are assumed to be in consistent units (e.g. millions).
// =============================================================================

// =============================================================================
// TYPES
// =============================================================================

export interface HistoricalFinancials {
  /** Calendar years, e.g. [2021, 2022, 2023] */
  years: number[];
  revenue: number[];
  cogs: number[];
  grossProfit: number[];
  sga: number[];
  rnd: number[];
  /** Depreciation & Amortization */
  da: number[];
  /** Stock-based compensation */
  sbc: number[];
  ebit: number[];
  ebitda: number[];
  capex: number[];
  /** Operating net working capital (ex-cash / ex-debt) used for FCFF context */
  workingCapital: number[];
  /** Optional explicit operating NWC series (kept for audit/reconciliation). */
  operatingWorkingCapital?: number[];
  /** Optional explicit Δoperating NWC series (same index as `years`). */
  deltaOperatingWorkingCapital?: number[];
  netIncome: number[];
  taxExpense: number[];
  /** Earnings before tax */
  ebt: number[];
  // ── Equity bridge inputs ──────────────────────────────────────────────────
  /** Total debt − cash */
  netDebt: number;
  minorityInterest: number;
  preferredEquity: number;
  /** Diluted share count (millions) */
  dilutedShares: number;
  /** Current market price per share */
  currentPrice: number;
  /** Current enterprise value (optional; used to seed exit multiple default) */
  currentEV?: number;
  /**
   * LTM (trailing twelve months) revenue in $M.
   * When provided, used as the projection base instead of revenue[n-1].
   * This keeps the Output table's LTM column consistent with Year 1 projections.
   */
  ltmRevenue?: number;
  /** Optional LTM EBITDA in $M (for override/audit parity with UI). */
  ltmEbitda?: number;
  /** Optional LTM FCFF in $M (for override/audit parity with UI). */
  ltmFcff?: number;
}

export interface DCFAssumptions {
  // ── Horizon ───────────────────────────────────────────────────────────────
  projectionYears: number;

  // ── Revenue growth (one rate per projection year) ─────────────────────────
  revenueGrowthRates: number[];

  // ── P&L cost drivers (as % of revenue, one value per projection year) ────
  cogsPercent: number[];
  sgaPercent: number[];
  rndPercent: number[];
  daPercent: number[];
  sbcPercent: number[];
  /** Fixed dollar amount of other operating expenses per projection year */
  otherExpenses: number[];

  // ── Tax ───────────────────────────────────────────────────────────────────
  taxRate: number[];

  // ── Working capital & capex ───────────────────────────────────────────────
  /** ΔWorking-capital as a fraction of ΔRevenue, one value per projection year */
  nwcPercent: number[];
  /** CapEx as % of revenue, one value per projection year */
  capexPercent: number[];

  // ── UFCF options ──────────────────────────────────────────────────────────
  /** If true, SBC is added back to UFCF (treated as non-cash like D&A) */
  addBackSBC: boolean;

  // ── Discounting ───────────────────────────────────────────────────────────
  /** If true, each year's UFCF is discounted at period = year − 0.5 */
  useMidYearConvention: boolean;

  // ── WACC build-up ─────────────────────────────────────────────────────────
  riskFreeRate: number;
  beta: number;
  /** Equity risk premium */
  erp: number;
  sizePremium: number;
  companySpecificPremium: number;
  presTaxCostOfDebt: number;
  /** Weight of equity in capital structure (0–1) */
  equityWeight: number;
  /** Weight of debt in capital structure (0–1) */
  debtWeight: number;
  /** Optional: if provided, skip WACC build-up and use this value directly */
  waccOverride?: number;

  // ── Terminal value ────────────────────────────────────────────────────────
  terminalGrowthRate: number;
  /** EV/EBITDA exit multiple for exit-multiple terminal value */
  exitMultiple: number;
  terminalValueMethod: "perpetuity" | "exitMultiple" | "blended";
  /** Weight on perpetuity method when method = 'blended' (0–1, default 0.5) */
  blendWeight?: number;

  // ── Equity bridge ─────────────────────────────────────────────────────────
  netDebt: number;
  minorityInterest: number;
  preferredEquity: number;
  /** Positive = adds to equity value (e.g. associates); negative = subtracts */
  otherAdjustments: number;
  dilutedShares: number;

  // ── Metadata ──────────────────────────────────────────────────────────────
  scenario?: "bear" | "base" | "bull";
}

export interface ProjectedYear {
  year: number;
  revenueGrowthRate: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  /** grossProfit / revenue */
  grossMargin: number;
  sga: number;
  rnd: number;
  da: number;
  sbc: number;
  otherExpenses: number;
  ebit: number;
  /** ebit / revenue */
  ebitMargin: number;
  ebitda: number;
  /** ebitda / revenue */
  ebitdaMargin: number;
  /** EBIT × (1 − taxRate) */
  nopat: number;
  capex: number;
  /** ΔRevenue × nwcPercent */
  deltaWC: number;
  ufcf: number;
  discountPeriod: number;
  discountFactor: number;
  pvUFCF: number;
}

export interface WACCOutput {
  costOfEquity: number;
  afterTaxCostOfDebt: number;
  wacc: number;
  isOverride: boolean;
  equityWeightUsed: number;
  debtWeightUsed: number;
}

export interface TerminalValueOutput {
  /** null when WACC ≤ terminalGrowthRate */
  perpetuityGrowthTV: number | null;
  exitMultipleTV: number;
  /** The TV actually used in valuation (depends on method) */
  blendedTV: number;
  method: "perpetuity" | "exitMultiple" | "blended";
  pvTerminalValue: number;
  /** pvTerminalValue / enterpriseValue — back-filled after EV is known */
  tvAsPctOfEV: number;
  /** Cross-check: what exit multiple does the perpetuity TV imply? */
  impliedExitMultipleFromPerpetuit: number | null;
  /** Cross-check: what growth rate does the exit-multiple TV imply? */
  impliedGrowthFromExitMultiple: number | null;
}

export interface SensitivityMatrix {
  rowLabel: string;
  colLabel: string;
  /** e.g. WACC values for each row */
  rowValues: number[];
  /** e.g. TGR or exit-multiple values for each column */
  colValues: number[];
  /** matrix[rowIdx][colIdx] = implied share price (NaN if invalid) */
  matrix: number[][];
}

export interface ReverseDCFOutput {
  /** Uniform revenue CAGR that equates DCF price to current market price */
  impliedRevenueCAGR: number | null;
  /** Terminal growth rate that equates DCF price to current market price */
  impliedTerminalGrowthRate: number | null;
}

export interface ImpliedMultiples {
  /** EV ÷ Year-1 NTM EBITDA */
  evToNtmEbitda: number | null;
  /** EV ÷ Year-1 NTM Revenue */
  evToNtmRevenue: number | null;
  /** Equity Value ÷ Year-1 NOPAT (explicitly not GAAP P/E) */
  equityToNopat: number | null;
  /** Year-1 FCFF ÷ EV */
  fcffYieldOnEV: number | null;
}

export interface DCFOutput {
  projectedFinancials: ProjectedYear[];
  wacc: WACCOutput;
  terminalValue: TerminalValueOutput;
  pvUFCFs: number[];
  sumPVUFCFs: number;
  pvTerminalValue: number;
  enterpriseValue: number;
  equityValue: number;
  impliedSharePrice: number;
  sensitivityWACCvsTerminalGrowth: SensitivityMatrix;
  sensitivityWACCvsExitMultiple: SensitivityMatrix;
  reverseDCF: ReverseDCFOutput;
  impliedMultiples: ImpliedMultiples;
  errors: string[];
  warnings: string[];
}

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
  let fHi = f(hi);

  if (!isFinite(fLo) || !isFinite(fHi)) return null;
  // No sign change → no guarantee of a root in this interval
  if (fLo * fHi > 0) return null;

  for (let i = 0; i < maxIter; i++) {
    const mid = (lo + hi) / 2;
    if (Math.abs(hi - lo) / 2 < tol) return mid;

    const fMid = f(mid);
    if (!isFinite(fMid)) return null;
    if (Math.abs(fMid) < tol) return mid;

    if (fLo * fMid <= 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }

  return (lo + hi) / 2;
}

// =============================================================================
// 2. WACC
// =============================================================================

function buildWACC(assumptions: DCFAssumptions): WACCOutput {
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

  const costOfEquity =
    assumptions.riskFreeRate +
    assumptions.beta * assumptions.erp +
    assumptions.sizePremium +
    assumptions.companySpecificPremium;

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

function projectFinancials(
  historicals: HistoricalFinancials,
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

  // Prefer LTM revenue as projection base (keeps Output table LTM column consistent
  // with Year 1 projections). Fall back to the last annual figure when not set.
  const lastRevenue =
    historicals.ltmRevenue ?? historicals.revenue[n - 1] ?? 0;
  const lastCalYear = historicals.years[n - 1] ?? new Date().getFullYear();

  if (lastRevenue === 0) {
    warnings.push(
      "Last historical revenue is zero — projections may produce meaningless results."
    );
  }

  const projected: ProjectedYear[] = [];
  let prevRevenue = lastRevenue;

  for (let i = 0; i < assumptions.projectionYears; i++) {
    const year = lastCalYear + i + 1;
    const growthRate = assumptions.revenueGrowthRates[i] ?? 0;

    if (assumptions.revenueGrowthRates[i] === undefined) {
      warnings.push(
        `Growth rate for year ${year} (index ${i}) not provided; defaulting to 0%.`
      );
    }

    const revenue = prevRevenue * (1 + growthRate);
    const cogs = revenue * getYearVal(assumptions.cogsPercent, i);
    const grossProfit = revenue - cogs;
    const sga = revenue * getYearVal(assumptions.sgaPercent, i);
    const rnd = revenue * getYearVal(assumptions.rndPercent, i);
    const da = revenue * getYearVal(assumptions.daPercent, i);
    const sbc = revenue * getYearVal(assumptions.sbcPercent, i);
    const otherExpenses = getYearVal(assumptions.otherExpenses, i);

    // EBIT = Gross Profit − SG&A − R&D − D&A − SBC − Other
    const ebit = grossProfit - sga - rnd - da - sbc - otherExpenses;
    // EBITDA = EBIT + D&A  (D&A already deducted from EBIT, so adding back)
    const ebitda = ebit + da;
    // NOPAT = EBIT × (1 − t)
    const nopat = ebit * (1 - getYearVal(assumptions.taxRate, i));

    const capex = revenue * getYearVal(assumptions.capexPercent, i);
    // ΔWC = ΔRevenue × NWC%
    const deltaRevenue = revenue - prevRevenue;
    const deltaWC = deltaRevenue * getYearVal(assumptions.nwcPercent, i);

    // UFCF = NOPAT + D&A − CapEx − ΔWC [+ SBC if toggled]
    const sbcAddBack = assumptions.addBackSBC ? sbc : 0;
    const ufcf = nopat + da - capex - deltaWC + sbcAddBack;

    // Discount
    const discountPeriod = assumptions.useMidYearConvention ? i + 0.5 : i + 1;
    const discountFactor = 1 / Math.pow(1 + wacc, discountPeriod);
    const pvUFCF = ufcf * discountFactor;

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

    prevRevenue = revenue;
  }

  return { years: projected, errors, warnings };
}

// =============================================================================
// 3. TERMINAL VALUE
// =============================================================================

function computeTerminalValue(
  lastProjectedYear: ProjectedYear,
  wacc: number,
  assumptions: DCFAssumptions,
  errors: string[]
): { tvOutput: TerminalValueOutput; pvTV: number } {
  const { terminalGrowthRate, exitMultiple, terminalValueMethod } = assumptions;
  const blendWeight = assumptions.blendWeight ?? 0.5;

  // ── Perpetuity growth model: TV = UFCF_N × (1+g) / (WACC − g) ───────────
  let perpetuityGrowthTV: number | null = null;
  if (wacc <= terminalGrowthRate) {
    errors.push(
      `WACC (${(wacc * 100).toFixed(2)}%) must exceed terminal growth rate ` +
        `(${(terminalGrowthRate * 100).toFixed(2)}%). ` +
        `Perpetuity terminal value cannot be computed — ∞ avoided.`
    );
  } else {
    perpetuityGrowthTV =
      (lastProjectedYear.ufcf * (1 + terminalGrowthRate)) /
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
  // TV represents a stock value at the END of the last projection year.
  // Mid-year convention is applied for consistency with the UFCF schedule.
  const tvPeriod = assumptions.useMidYearConvention
    ? assumptions.projectionYears - 0.5
    : assumptions.projectionYears;
  const pvTV = blendedTV / Math.pow(1 + wacc, tvPeriod);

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
  // Derived from: TV = UFCF × (1+g) / (WACC − g)
  //   → g = (TV × WACC − UFCF) / (TV + UFCF)
  let impliedGrowthFromExitMultiple: number | null = null;
  const ufcfLast = lastProjectedYear.ufcf;
  const denomGrowth = exitMultipleTV + ufcfLast;
  if (denomGrowth !== 0 && ufcfLast !== 0) {
    impliedGrowthFromExitMultiple = safeDiv(
      exitMultipleTV * wacc - ufcfLast,
      denomGrowth
    );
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
  >
): { ev: number; equityValue: number; sharePrice: number } | null {
  if (projectedYears.length === 0) return null;

  const lastYear = projectedYears[projectedYears.length - 1];

  // Recompute PV of UFCFs with the new WACC
  let sumPVUFCFs = 0;
  for (let i = 0; i < projectedYears.length; i++) {
    const period = useMidYearConvention ? i + 0.5 : i + 1;
    sumPVUFCFs += projectedYears[i].ufcf / Math.pow(1 + wacc, period);
  }

  // Terminal value
  let perpetuityTV: number | null = null;
  if (wacc > terminalGrowthRate) {
    perpetuityTV =
      (lastYear.ufcf * (1 + terminalGrowthRate)) / (wacc - terminalGrowthRate);
  }
  const exitTV = lastYear.ebitda * exitMultiple;

  let blendedTV: number;
  switch (terminalValueMethod) {
    case "perpetuity":
      if (perpetuityTV === null) return null;
      blendedTV = perpetuityTV;
      break;
    case "exitMultiple":
      blendedTV = exitTV;
      break;
    case "blended":
      if (perpetuityTV === null) return null;
      blendedTV = blendWeight * perpetuityTV + (1 - blendWeight) * exitTV;
      break;
    default:
      blendedTV = exitTV;
  }

  const tvPeriod = useMidYearConvention ? projectionYears - 0.5 : projectionYears;
  const pvTV = blendedTV / Math.pow(1 + wacc, tvPeriod);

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
      const tgrForCell =
        assumptions.terminalValueMethod === "exitMultiple"
          ? g
          : Math.min(g, w - 0.0005);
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
  historicals: HistoricalFinancials,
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
    reverseDCF: { impliedRevenueCAGR: null, impliedTerminalGrowthRate: null },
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
export function calculateDCF(
  historicals: HistoricalFinancials,
  assumptions: DCFAssumptions
): DCFOutput {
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
  const { tvOutput, pvTV } = computeTerminalValue(lastYear, wacc, assumptions, errors);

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
    reverseDCF: { impliedRevenueCAGR, impliedTerminalGrowthRate },
    impliedMultiples,
    errors,
    warnings,
  };
}
