// =============================================================================
// DEFAULT OPERATING ASSUMPTIONS
// Starting assumptions for a company, derived from its own history, in the
// shared form that drives every model.
//
// The margin structure is anchored on reported operating income. Reported cost
// lines (cost of revenue, SG&A, R&D) already contain depreciation,
// amortization and stock-based compensation, and the models project those
// separately, so the cost lines are scaled down by exactly that overlap. The
// result reproduces the company's historical operating margin instead of
// counting D&A and SBC twice. A company that reports no cost of revenue line
// is handled the same way: whatever its lines do not explain goes to "other".
// =============================================================================

import { latest, type Amount, type BalanceSheet, type HistoricalFinancials } from "./financials";
import {
  ebitdaMarginForYear,
  type OperatingField,
  type ProjectionHorizon,
  type SharedOperatingAssumptions,
} from "./projections";

/** A note about one assumption. "margins" stands for the whole cost structure. */
export interface FieldNote {
  field: OperatingField | "margins";
  message: string;
}

export interface SharedDefaults {
  assumptions: SharedOperatingAssumptions;
  /** Plain statements of anything that had to be assumed for want of data. */
  notes: string[];
  /** The same notes, each with the assumption it is about. */
  fieldNotes: FieldNote[];
}

export interface SharedDefaultOptions {
  projectionYears?: ProjectionHorizon;
  /**
   * Rough US dollars per unit of the reporting currency, to judge the company's size for the growth cap on large
   * companies. Default 1 (US dollars); null when the currency is not known, and no size cap is applied.
   */
  usdPerUnit?: number | null;
}

/** Years of history averaged for margins and ratios. */
const AVERAGING_YEARS = 3;
/** Years of history growth is compounded over (a four-year rate) and a peak margin is measured against. */
const CYCLE_YEARS = 5;
/** The latest operating margin counts as a cyclical peak when above this multiple of its five-year average. */
export const PEAK_MARGIN_MULTIPLE = 1.5;
/** ...and only when, within those years, the margin has fallen by at least this share of the latest margin: a cycle. */
export const CYCLE_FALL_SHARE = 0.5;

/** Revenue, in US dollars, above which first-year growth is held to LARGE_COMPANY_GROWTH. */
export const LARGE_COMPANY_REVENUE = 50e9;
/** Revenue, in US dollars, below which only the general cap (30%) applies; the cap slides between the two. */
export const MID_COMPANY_REVENUE = 10e9;
/**
 * First-year growth for a company above $50 billion of revenue. Growing a business that size by more than a tenth
 * a year means adding, every year, a business as large as a typical S&P 500 member, and few have kept that up;
 * a four-year rate that high at that size is usually a cycle, an acquisition or one product's surge (NVIDIA's
 * 68% a year would take 216bn of revenue to 394bn in the first projected year). The projection then fades to the
 * long-run rate as before.
 */
export const LARGE_COMPANY_GROWTH = 0.1;

/**
 * The most first-year growth starts at for a company of a given revenue, in US dollars: 30% up to $10 billion,
 * 10% from $50 billion, and between the two a straight line in the logarithm of revenue (20% at about $22 billion).
 */
export function growthCapForRevenue(revenueUsd: number): number {
  if (!(revenueUsd > MID_COMPANY_REVENUE)) return GROWTH_CAP;
  if (revenueUsd >= LARGE_COMPANY_REVENUE) return LARGE_COMPANY_GROWTH;
  const position = Math.log(revenueUsd / MID_COMPANY_REVENUE) / Math.log(LARGE_COMPANY_REVENUE / MID_COMPANY_REVENUE);
  return GROWTH_CAP - position * (GROWTH_CAP - LARGE_COMPANY_GROWTH);
}
/** Growth in the final projected year. */
const TERMINAL_YEAR_GROWTH = 0.03;
const GROWTH_FLOOR = -0.05;
const GROWTH_CAP = 0.3;

const isNumber = (value: Amount | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const average = (values: number[]): number =>
  values.length === 0 ? 0 : values.reduce((acc, value) => acc + value, 0) / values.length;
const flat = (value: number, years: number): number[] => new Array<number>(years).fill(value);

/** Working capital excluding cash, short-term investments and debt. Null when the balance sheet is not classified. */
export function operatingWorkingCapital(sheet: BalanceSheet | null | undefined): number | null {
  if (!sheet || !isNumber(sheet.totalCurrentAssets) || !isNumber(sheet.totalCurrentLiabilities)) return null;
  const assets = sheet.totalCurrentAssets - (sheet.cashAndCashEquivalents ?? 0) - (sheet.shortTermInvestments ?? 0);
  const liabilities = sheet.totalCurrentLiabilities - (sheet.shortTermDebt ?? 0);
  return assets - liabilities;
}

/** The averaged margin counts as far below the latest year's when under this share of it. */
const LATEST_MARGIN_SHARE = 0.25;

/** EBITDA ÷ revenue a set of cost ratios gives: what the cost lines and stock-based compensation leave. */
const ratioEbitdaMargin = (ratios: YearRatios): number => 1 - ratios.cogs - ratios.sga - ratios.rnd - ratios.other - ratios.sbc;

interface YearRatios {
  /** Operating income ÷ revenue, as reported (or EBITDA less D&A). */
  operating: number;
  cogs: number;
  sga: number;
  rnd: number;
  other: number;
  da: number;
  sbc: number;
  capex: number;
}

export function generateSharedOperatingDefaults(
  financials: HistoricalFinancials,
  options: SharedDefaultOptions = {},
): SharedDefaults {
  const years = options.projectionYears ?? 5;
  const notes: string[] = [];
  const fieldNotes: FieldNote[] = [];
  const note = (field: FieldNote["field"], message: string): void => {
    notes.push(message);
    fieldNotes.push({ field, message });
  };

  const income = financials.annual.incomeStatements.filter((statement) => isNumber(statement.revenue) && statement.revenue > 0);
  const cashFlowByYear = new Map(financials.annual.cashFlowStatements.map((s) => [s.fiscalYear, s]));
  const balanceByYear = new Map(financials.annual.balanceSheets.map((s) => [s.fiscalYear, s]));

  // ── Revenue growth: historical compound rate, tapering to a long-run rate ──
  // The rate over the last four years (five fiscal years), held to 30%, and for a large company less (growthCapForRevenue).
  let startGrowth = 0.05;
  if (income.length >= 2) {
    const window = income.slice(-CYCLE_YEARS);
    const first = window[0]!.revenue!;
    const last = window[window.length - 1]!.revenue!;
    const span = window.length - 1;
    const compound = (last / first) ** (1 / span) - 1;
    const usdPerUnit = options.usdPerUnit === undefined ? 1 : options.usdPerUnit;
    const revenueUsd = usdPerUnit !== null ? baseRevenue(financials) * usdPerUnit : null;
    const sizeCap = revenueUsd !== null ? growthCapForRevenue(revenueUsd) : GROWTH_CAP;
    startGrowth = clamp(compound, GROWTH_FLOOR, sizeCap);
    const rate = `${(compound * 100).toFixed(0)}% a year over the last ${span === 1 ? "year" : `${span} years`}`;
    if (compound > sizeCap && sizeCap < GROWTH_CAP) {
      note(
        "revenueGrowth",
        `Historical revenue growth of ${rate} is held to ${(sizeCap * 100).toFixed(0)}% for the first projected year, then fades to the long-run rate: at ${Math.round(revenueUsd! / 1e9).toLocaleString("en-US")} billion dollars of revenue, growing faster means adding a large company's worth of sales every year, which few companies that size have kept up.`,
      );
    } else if (compound > GROWTH_CAP) {
      note(
        "revenueGrowth",
        `Historical revenue growth of ${rate} is capped at ${GROWTH_CAP * 100}% for the first projected year.`,
      );
    }
  } else {
    note("revenueGrowth", "Fewer than two years of revenue history; first-year growth is assumed at 5%.");
  }
  const revenueGrowth = Array.from(
    { length: years },
    (_, i) => startGrowth + (i / (years - 1)) * (TERMINAL_YEAR_GROWTH - startGrowth),
  );

  // ── Margin structure, anchored on reported operating income ───────────────
  const ratios: YearRatios[] = [];
  for (const statement of income.slice(-CYCLE_YEARS)) {
    const revenue = statement.revenue!;
    const cashFlow = cashFlowByYear.get(statement.fiscalYear);
    const depreciation = cashFlow?.depreciationAndAmortization ?? statement.depreciationAndAmortization;
    const da = isNumber(depreciation) ? depreciation / revenue : 0;
    const sbc = isNumber(cashFlow?.stockBasedCompensation) ? cashFlow.stockBasedCompensation / revenue : 0;
    const capex = isNumber(cashFlow?.capitalExpenditure) ? Math.abs(cashFlow.capitalExpenditure) / revenue : 0;

    const operatingIncome = isNumber(statement.operatingIncome)
      ? statement.operatingIncome
      : isNumber(statement.ebitda) && isNumber(depreciation)
        ? statement.ebitda - depreciation
        : null;
    if (operatingIncome === null) continue;

    // Everything between revenue and operating income, as reported.
    const totalCost = 1 - operatingIncome / revenue;
    let cogs = isNumber(statement.costOfRevenue) ? statement.costOfRevenue / revenue : 0;
    let sga = isNumber(statement.sellingGeneralAndAdministrativeExpenses)
      ? statement.sellingGeneralAndAdministrativeExpenses / revenue
      : 0;
    let rnd = isNumber(statement.researchAndDevelopmentExpenses)
      ? statement.researchAndDevelopmentExpenses / revenue
      : 0;
    let other = totalCost - cogs - sga - rnd;
    if (other < 0) {
      // The named lines overlap or exceed total cost; fit them to it.
      const named = cogs + sga + rnd;
      const fit = named > 0 ? Math.max(totalCost, 0) / named : 0;
      cogs *= fit;
      sga *= fit;
      rnd *= fit;
      other = 0;
    }

    // Take out the D&A and SBC the reported lines already contain.
    const overlapFree = Math.max(totalCost - da - sbc, 0);
    const scale = totalCost > 0 ? overlapFree / totalCost : 0;
    ratios.push({ operating: operatingIncome / revenue, cogs: cogs * scale, sga: sga * scale, rnd: rnd * scale, other: other * scale, da, sbc, capex });
  }

  let margins: YearRatios;
  if (ratios.length > 0) {
    const meanOf = (years: YearRatios[]): YearRatios => {
      const mean = (pick: (year: YearRatios) => number): number => average(years.map(pick));
      return {
        operating: mean((y) => y.operating),
        cogs: mean((y) => y.cogs),
        sga: mean((y) => y.sga),
        rnd: mean((y) => y.rnd),
        other: mean((y) => y.other),
        da: mean((y) => y.da),
        sbc: mean((y) => y.sbc),
        capex: mean((y) => y.capex),
      };
    };
    const recent = ratios.slice(-AVERAGING_YEARS);
    margins = meanOf(recent);
    const latestYear = ratios[ratios.length - 1]!;
    const latestMargin = ratioEbitdaMargin(latestYear);
    const averageMargin = ratioEbitdaMargin(margins);
    // A cyclical peak: the latest operating margin is more than one and a half times its five-year average. A
    // business at the top of its cycle (memory chips, energy, building materials) would carry the peak into every
    // projected year and into the terminal value, so the cost structure is the five-year average's.
    // A peak needs a cycle: within the five years the margin has fallen, from one year to a later one, by at least half
    // of where it stands now. A margin that has only climbed (a business growing into its costs) is not a peak.
    const fiveYear = meanOf(ratios);
    let fall = 0;
    ratios.slice(0, -1).forEach((year, i) => {
      for (const later of ratios.slice(i + 1, -1)) fall = Math.max(fall, year.operating - later.operating);
    });
    const atPeak =
      ratios.length >= CYCLE_YEARS &&
      fiveYear.operating > 0 &&
      latestYear.operating > fiveYear.operating * PEAK_MARGIN_MULTIPLE &&
      fall >= latestYear.operating * CYCLE_FALL_SHARE;
    if (atPeak) {
      margins = fiveYear;
      note(
        "margins",
        `Margins are the ${ratios.length}-year average's (operating margin ${(fiveYear.operating * 100).toFixed(1)}%), not the latest year's (${(latestYear.operating * 100).toFixed(1)}%), which is more than ${PEAK_MARGIN_MULTIPLE} times that average after a fall of ${(fall * 100).toFixed(1)} points within the same years: a cyclical peak would otherwise be carried into every projected year and the terminal value.`,
      );
    }
    // A company that has just turned profitable: the average carries the loss years into every projected
    // year. When the averaged EBITDA margin is negative, or under a quarter of the latest year's, while the
    // latest year's is positive, the cost structure is the latest year's (capital spending stays averaged).
    else if (recent.length > 1 && latestMargin > 0 && (averageMargin <= 0 || averageMargin < latestMargin * LATEST_MARGIN_SHARE)) {
      margins = { ...latestYear, capex: margins.capex };
      note(
        "margins",
        `Margins are the latest year's (EBITDA ${(latestMargin * 100).toFixed(1)}% of revenue), not the ${recent.length}-year average (${(averageMargin * 100).toFixed(1)}%): the company has turned profitable, and the average would carry its loss years into every projected year.`,
      );
    }
  } else {
    margins = { operating: 0.19, cogs: 0.6, sga: 0.15, rnd: 0, other: 0, da: 0.03, sbc: 0, capex: 0.04 };
    note("margins", "Operating income is not available for any recent year; margins are placeholders (22% EBITDA) and should be replaced.");
  }

  // ── Working capital: held at its recent share of revenue ──
  // Holding working capital at a constant share of revenue means each dollar of
  // new revenue ties up that share in working capital, which is how the
  // projections apply the ratio. Measured as a level, it is stable from year to
  // year, unlike the change in working capital over the change in revenue.
  const workingCapitalRatios: number[] = [];
  for (const statement of income) {
    const level = operatingWorkingCapital(balanceByYear.get(statement.fiscalYear));
    if (level === null || !(statement.revenue! > 0)) continue;
    workingCapitalRatios.push(level / statement.revenue!);
  }
  let nwcPercent = 0;
  if (workingCapitalRatios.length > 0) {
    const measured = average(workingCapitalRatios.slice(-AVERAGING_YEARS));
    nwcPercent = clamp(measured, -0.5, 0.5);
    if (nwcPercent !== measured) {
      note(
        "nwcPercent",
        `Operating working capital has averaged ${(measured * 100).toFixed(0)}% of revenue, outside the ±50% the projections allow, so ${(nwcPercent * 100).toFixed(0)}% is used. Check the balance sheets for an unusual item in current assets or liabilities.`,
      );
    }
  } else {
    note("nwcPercent", "Working capital cannot be measured from the balance sheets; it is held flat in the projections.");
  }

  // ── Tax rate: effective rate in profitable years ───────────────────────────
  const { rate: taxRate, measured: taxMeasured } = effectiveTaxRate(financials);
  if (!taxMeasured) note("taxRate", "No profitable year to measure an effective tax rate from; 21% is assumed.");

  return {
    assumptions: {
      projectionYears: years,
      revenueGrowth,
      cogsPercent: flat(margins.cogs, years),
      sgaPercent: flat(margins.sga, years),
      rndPercent: flat(margins.rnd, years),
      otherOpexPercent: flat(margins.other, years),
      sbcPercent: flat(margins.sbc, years),
      daPercent: flat(margins.da, years),
      capexPercent: flat(margins.capex, years),
      nwcPercent: flat(nwcPercent, years),
      taxRate,
    },
    notes,
    fieldNotes,
  };
}

/**
 * The effective tax rate in the latest three profitable fiscal years with revenue, averaged and held between 15%
 * and 35%; 21%, the US federal rate, when no year can be measured.
 */
export function effectiveTaxRate(financials: HistoricalFinancials): { rate: number; measured: boolean } {
  const income = financials.annual.incomeStatements.filter((statement) => isNumber(statement.revenue) && statement.revenue > 0);
  const rates: number[] = [];
  for (const statement of income.slice(-AVERAGING_YEARS)) {
    const pretax = statement.incomeBeforeTax;
    const tax = statement.incomeTaxExpense;
    if (isNumber(pretax) && isNumber(tax) && pretax > 0 && tax >= 0) rates.push(tax / pretax);
  }
  return rates.length > 0 ? { rate: clamp(average(rates), 0.15, 0.35), measured: true } : { rate: 0.21, measured: false };
}

/** The revenue projections start from: last twelve months when available, else the last fiscal year. */
export function baseRevenue(financials: HistoricalFinancials): number {
  const ltm = financials.ltm.incomeStatement?.revenue;
  if (isNumber(ltm) && ltm > 0) return ltm;
  return latest(financials.annual.incomeStatements)?.revenue ?? 0;
}

// ── Cases ───────────────────────────────────────────────────────────────────

export type ValuationCase = "downside" | "base" | "upside";

export const VALUATION_CASES: readonly ValuationCase[] = ["downside", "base", "upside"];

/** Change in annual revenue growth between the base case and each side case. */
export const CASE_GROWTH_STEP = 0.02;
/** Largest change in EBITDA margin between the base case and each side case. */
export const CASE_MARGIN_STEP = 0.02;
/** The margin change is also held to this share of the base margin, so a thin-margin business is not swung out of all proportion. */
export const CASE_MARGIN_SHARE = 0.15;

/**
 * How far the EBITDA margin moves between the base case and a side case: two
 * points, or 15% of the base margin where that is less. A grocer on a 5%
 * margin moves three quarters of a point, not two.
 */
export function caseMarginStep(base: SharedOperatingAssumptions): number {
  return Math.min(CASE_MARGIN_STEP, Math.abs(ebitdaMarginForYear(base, 0)) * CASE_MARGIN_SHARE);
}

/**
 * The downside or upside version of a set of operating assumptions: growth two
 * points lower or higher in every year, and EBITDA margin lower or higher by
 * `caseMarginStep`. The margin change is applied to the largest cost line.
 */
export function applyCase(base: SharedOperatingAssumptions, valuationCase: ValuationCase): SharedOperatingAssumptions {
  if (valuationCase === "base") return base;
  const direction = valuationCase === "upside" ? 1 : -1;
  const marginStep = caseMarginStep(base);

  const size = (values: number[]): number => Math.abs(values[0] ?? 0);
  const costLines = ["cogsPercent", "sgaPercent", "rndPercent", "otherOpexPercent"] as const;
  const largest = costLines.reduce((a, b) => (size(base[b]) > size(base[a]) ? b : a));

  return {
    ...base,
    revenueGrowth: base.revenueGrowth.map((growth) => growth + direction * CASE_GROWTH_STEP),
    // A higher margin is a lower cost; never below zero.
    [largest]: base[largest].map((cost) => Math.max(cost - direction * marginStep, 0)),
  };
}
