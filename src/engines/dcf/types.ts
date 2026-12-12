// =============================================================================
// DCF ENGINE TYPES
// All monetary values are in millions; share counts are in millions.
// =============================================================================

/**
 * The DCF engine's view of a company's history: one array per line item, oldest
 * year first, already converted to millions. Built from the shared
 * HistoricalFinancials by `toDcfHistoricals`.
 */
export interface DcfHistoricals {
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
  /**
   * Other operating expenses as a share of each year's revenue. When set it replaces `otherExpenses`, so the cost
   * moves with revenue wherever revenue does (the reverse DCF's growth solve among them).
   */
  otherExpensesPercent?: number[];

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
  /**
   * The least the cost of equity is, above the pre-tax cost of debt: equity ranks behind debt, so it never costs
   * less than the company's debt plus this spread. Absent or null: no floor.
   */
  costOfEquityFloorSpread?: number | null;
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
  /**
   * If true, the perpetuity value grows a normalised final year: capex equal
   * to depreciation (D&A less the amortization of intangibles), and working
   * capital growing with revenue at the terminal rate.
   */
  normaliseTerminalYear?: boolean;
  /**
   * Share of D&A that is amortization of intangibles (0–1), for the normalised final year: acquired
   * intangibles are not replaced, so only the rest of D&A, depreciation, is reinvested to stand still.
   */
  terminalAmortizationShare?: number;
  /**
   * Net fixed assets as a share of revenue, for the normalised final year: growing the business at
   * the terminal rate takes capital spending of D&A plus growth × these assets, as it takes working capital.
   */
  terminalFixedAssetPercent?: number;
  /**
   * Share of the first projection year already passed at the valuation date
   * (0–1). That part of year one's cash flow is left out, and every cash flow
   * is discounted that much less far.
   */
  stubFraction?: number;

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
  /** EBIT less tax on positive operating income. Losses carry no assumed tax credit. */
  nopat: number;
  capex: number;
  /** ΔRevenue × nwcPercent: working capital held at nwcPercent of revenue. */
  deltaWC: number;
  ufcf: number;
  discountPeriod: number;
  discountFactor: number;
  pvUFCF: number;
}

export interface WACCOutput {
  costOfEquity: number;
  /** The cost of equity the build-up gives, before the floor at the cost of debt plus a spread. */
  costOfEquityBuildUp?: number;
  /** True when the floor set the cost of equity. */
  costOfEquityFloored?: boolean;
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
  /** Uniform EBITDA margin, every projected year, that equates DCF price to current market price, growth as assumed */
  impliedEbitdaMargin?: number | null;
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
