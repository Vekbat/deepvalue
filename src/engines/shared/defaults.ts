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

import { scaled } from "./thresholds";
import { latest, type Amount, type BalanceSheet, type CashFlowStatement, type HistoricalFinancials, type IncomeStatement } from "./financials";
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
  /**
   * For a starting value the history could not set with confidence: the one line a covered-with-review company's page
   * shows, naming the driver (the universe report reads it as a check on the statements).
   */
  review?: string;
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
  /**
   * A commodity producer or refiner (GICS Energy or Materials): when the last twelve months' EBITDA is well above the
   * cycle's average after a fall within it, the projection starts from the latest fiscal year, not the price spike.
   */
  commodity?: boolean;
  /**
   * Margins never revert upward to a past average (managed care: a margin squeezed by medical costs is the business
   * as it stands, and an insurer does not earn back a past year's margin by right).
   */
  noUpwardReversion?: boolean;
  /**
   * A chipmaker or chip-equipment maker (GICS Semiconductors, or Semiconductor Materials & Equipment): revenue well below
   * the cycle's peak is a trough, and the growth note says the projection does not assume a recovery.
   */
  semiconductorCycle?: boolean;
  /**
   * The fiscal year before the pandemic, for a company whose revenue fell by more than 15% in its first year
   * (src/data/reference/pandemic.ts): years to 2022 still under 85% of it are left out of the growth base.
   */
  prePandemic?: { end: string; revenue: number } | null;
  /**
   * The first fiscal year the latest annual report restated, when it restated its years for a business sold or spun
   * off (the mapping's "history-restated"): the years before it are as first filed, with the business, and growth is
   * measured from this year on.
   */
  restatedFrom?: { fiscalYear: number; why: string } | null;
  /**
   * The history the classification tests read (workspace/adjustments.ts, classificationFinancials): the same periods
   * with every restructuring and acquired R&D charge added back in full. A one-off year and a company turned profitable
   * are judged on it, so the median the recurrence test keeps in EBITDA cannot move a year across a line; the margins
   * projected stay those of the financials valued. Absent: the financials valued are read for both.
   */
  classification?: HistoricalFinancials;
}

/** Years of history averaged for margins and ratios. */
const AVERAGING_YEARS = 3;
/** Years of history growth is compounded over (a four-year rate) and a peak margin is measured against. */
const CYCLE_YEARS = 5;
/** Where a restatement leaves fewer like-for-like years, the cycle tests run on the years left, if at least this many. */
const MIN_CYCLE_YEARS = 3;
/** A commodity company's last twelve months' EBITDA is a price spike at this multiple of the five fiscal years' average... */
export const COMMODITY_SPIKE_MULTIPLE = 1.25;
/** ...after its EBITDA fell by at least this share from one fiscal year to a later one within them. */
export const COMMODITY_CYCLE_FALL = 0.25;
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
/** A pandemic-hit year to 2022 stays out of the growth base until revenue is back to this share of the year before the pandemic. */
export const PANDEMIC_RECOVERY_SHARE = 0.85;
/**
 * A year's revenue growth above this, in a year whose goodwill and intangibles rose by more than STEP_GOODWILL of the year before's total
 * assets, is an acquisition's revenue added at once, not the business growing; the year after it too, when its growth is
 * above this as well (the acquired business's first full year).
 */
export const STEP_GROWTH = 0.15;
export const STEP_GOODWILL = 0.15;
/** Fewer ordinary year-to-year steps than this left, and growth is not measured from them: one year is too little. */
const MIN_GROWTH_STEPS = 2;

/** A year-to-year step in the growth history that is not the business growing. */
export interface GrowthStep {
  /** The fiscal year the step ends in. */
  fiscalYear: number;
  growth: number;
  kind: "acquisition" | "restated";
  /** For an acquisition, what shows it. */
  why: string;
}

/**
 * The steps in the five fiscal years' revenue that are not the business growing: a completed acquisition's revenue added
 * at once (S&P Global's 2022, IHS Markit's ten months; TKO's 2023 and 2024, WWE's first months and first full year),
 * and every step up to the first year the latest annual report restated for a business sold, spun off or combined with
 * it (DuPont's 2023, from which the years are without Qnity and before which they are with it).
 */
export function growthSteps(financials: HistoricalFinancials, restatedFrom: Pick<NonNullable<SharedDefaultOptions["restatedFrom"]>, "fiscalYear"> | null = null): GrowthStep[] {
  const income = financials.annual.incomeStatements.filter((statement) => isNumber(statement.revenue) && statement.revenue > 0).slice(-CYCLE_YEARS);
  const sheets = new Map(financials.annual.balanceSheets.map((sheet) => [sheet.fiscalYear, sheet]));
  const steps: GrowthStep[] = [];
  let acquiredBefore = false;
  for (let i = 1; i < income.length; i += 1) {
    const before = income[i - 1]!;
    const year = income[i]!;
    const growth = year.revenue! / before.revenue! - 1;
    const label = `FY${before.fiscalYear} to FY${year.fiscalYear}`;
    const opening = sheets.get(before.fiscalYear);
    const closing = sheets.get(year.fiscalYear);
    // Goodwill and acquired intangibles together: a deal for a capital-heavy business books more of its price to
    // intangibles than to goodwill (International Paper's DS Smith: 2.3bn of goodwill, 4.0bn of intangibles).
    const acquiredAssets = (sheet: typeof opening): number | null =>
      isNumber(sheet?.goodwill) ? sheet.goodwill + (isNumber(sheet.intangibleAssets) ? sheet.intangibleAssets : 0) : null;
    const held = acquiredAssets(opening);
    const holds = acquiredAssets(closing);
    const added = held !== null && holds !== null ? holds - held : null;
    const assets = isNumber(opening?.totalAssets) && opening.totalAssets > 0 ? opening.totalAssets : null;
    const acquired = added !== null && assets !== null && added > STEP_GOODWILL * assets && growth > STEP_GROWTH;
    if (restatedFrom && year.fiscalYear <= restatedFrom.fiscalYear) {
      steps.push({ fiscalYear: year.fiscalYear, growth, kind: "restated", why: label });
    } else if (acquired) {
      steps.push({
        fiscalYear: year.fiscalYear,
        growth,
        kind: "acquisition",
        why: `${label}, revenue up ${(growth * 100).toFixed(0)}% as goodwill and intangibles rose by ${Math.round(added! / 1e6).toLocaleString("en-US")} million, ${Math.round((added! / assets!) * 100)}% of the year before's total assets: an acquisition's revenue added at once`,
      });
    } else if (acquiredBefore && growth > STEP_GROWTH) {
      steps.push({ fiscalYear: year.fiscalYear, growth, kind: "acquisition", why: `${label}, revenue up ${(growth * 100).toFixed(0)}%: the acquired business's first full year` });
    }
    acquiredBefore = acquired;
  }
  return steps;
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

/**
 * Working capital excluding cash, short-term investments and debt, and the current assets and liabilities of a business
 * held for sale: they leave with it, and are not the working capital of the business that stays. Null when the balance
 * sheet is not classified.
 */
export function operatingWorkingCapital(sheet: BalanceSheet | null | undefined): number | null {
  if (!sheet || !isNumber(sheet.totalCurrentAssets) || !isNumber(sheet.totalCurrentLiabilities)) return null;
  const assets = sheet.totalCurrentAssets - (sheet.cashAndCashEquivalents ?? 0) - (sheet.shortTermInvestments ?? 0) - Math.max(sheet.assetsHeldForSale ?? 0, 0);
  const liabilities = sheet.totalCurrentLiabilities - (sheet.shortTermDebt ?? 0) - Math.max(sheet.liabilitiesHeldForSale ?? 0, 0);
  return assets - liabilities;
}

/** A chip business's revenue at least this share below the peak fiscal year within the five is at a trough. */
export const TROUGH_REVENUE_FALL = 0.2;

/** Year one's EBITDA at or above this multiple of the last twelve months', on a higher margin, is explained in a note. */
export const FIRST_YEAR_EBITDA_MULTIPLE = 1.5;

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
  /** False when the year's cash flow gives no capital spending: its capex of 0 is unknown, not a figure, and is left out of averages. */
  capexKnown?: boolean;
  /** Which period, in words ("FY2023", "the last twelve months"). */
  label: string;
  revenue: number;
}

/** The mean of each ratio over some years. */
function meanOf(years: YearRatios[]): YearRatios {
  const mean = (pick: (year: YearRatios) => number): number => average(years.map(pick));
  return {
    operating: mean((y) => y.operating),
    cogs: mean((y) => y.cogs),
    sga: mean((y) => y.sga),
    rnd: mean((y) => y.rnd),
    other: mean((y) => y.other),
    da: mean((y) => y.da),
    sbc: mean((y) => y.sbc),
    // Only the years that give capital spending: a missing figure is not a year of none.
    capex: (() => {
      const known = years.filter((y) => y.capexKnown !== false);
      return known.length > 0 ? average(known.map((y) => y.capex)) : 0;
    })(),
    label: "average",
    revenue: mean((y) => y.revenue),
  };
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length === 0 ? 0 : sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/** A one-off year's EBITDA margin sits this far below the other years' median at least (or half of it, if more)... */
export const ONE_OFF_MARGIN_GAP = 0.1;
/** ...while its revenue moved by less than this from the year before: a charge, not the cycle. */
export const ONE_OFF_REVENUE_MOVE = 0.1;

/**
 * True when a period's EBITDA margin collapsed against the others' while its revenue held level with `prior`'s: a
 * charge the filings did not tag as one (3M's 2023 litigation settlements), not a change in the business. A jump is not
 * tested: a margin rising away from a pandemic or a launch looks the same as a gain, and is the business recovering.
 */
function isOneOff(year: YearRatios, prior: YearRatios, others: YearRatios[]): boolean {
  if (others.length < 2 || !(prior.revenue > 0)) return false;
  const typical = median(others.map(ratioEbitdaMargin));
  return ratioEbitdaMargin(year) < typical - oneOffGap(typical) && Math.abs(year.revenue / prior.revenue - 1) < scaled("oneOffRevenueMove", ONE_OFF_REVENUE_MOVE);
}

/** How far below the others' median a one-off year's margin sits at least: ten points, or half the median if more. */
const oneOffGap = (typical: number): number => scaled("oneOffMarginGap", Math.max(ONE_OFF_MARGIN_GAP, Math.abs(typical) * 0.5));

/**
 * The fiscal years that carried a one-off, among at least three: a collapse the periods either side of it do not share
 * (the year before, and the year after or, for the latest, the last twelve months), so a downturn that lasts, or the
 * trough of a cycle, is not mistaken for one. The latest fiscal year with no later period to judge it by is kept.
 */
function oneOffYears(years: YearRatios[], ltm: YearRatios | null): YearRatios[] {
  if (years.length < 3) return [];
  return years.filter((year, i) => {
    const others = years.filter((other) => other !== year);
    if (!isOneOff(year, years[i - 1] ?? years[i + 1]!, others)) return false;
    const typical = median(others.map(ratioEbitdaMargin));
    const near = (period: YearRatios): boolean => Math.abs(ratioEbitdaMargin(period) - typical) <= oneOffGap(typical);
    const before = years[i - 1];
    const after = years[i + 1] ?? ltm;
    return after !== null && near(after) && (before === undefined || near(before));
  });
}

/** A starting period's EBITDA margin is an upside one-off above this multiple of the five fiscal years' median... */
export const UPSIDE_MARGIN_MULTIPLE = 1.3;
/** ...and at least this far above it, so a thin margin's small step is not one... */
const UPSIDE_MARGIN_GAP = 0.05;
/** ...with one quarter carrying at least this share of the EBITDA above the median margin, when the quarters show it. */
const UPSIDE_QUARTER_SHARE = 2 / 3;

/** A starting period whose EBITDA margin jumped above its record for a one-off: a gain the filings did not tag. */
export interface UpsideOneOff {
  /** "the last twelve months" or "FY2025". */
  label: string;
  margin: number;
  ebitda: number;
  revenue: number;
  /** The five fiscal years' median EBITDA margin. */
  median: number;
  /** The period the projection starts from instead: the latest fiscal year, or the average. */
  instead: string;
  /** The quarter that carries the jump, when the quarters show one: its end date and EBITDA margin. */
  quarter: { date: string; margin: number } | null;
}

const marginOf = (income: IncomeStatement): number | null =>
  isNumber(income.revenue) && income.revenue > 0 && isNumber(income.ebitda) ? income.ebitda / income.revenue : null;

/** A quarter's EBITDA margin with its own filed one-off items out, as the periods' adjusted margins are. */
const quarterMargin = (income: IncomeStatement): number | null => {
  const margin = marginOf(income);
  if (margin === null) return null;
  const items = (isNumber(income.restructuringCharges) ? income.restructuringCharges : 0) + (isNumber(income.impairmentCharges) ? income.impairmentCharges : 0) + (isNumber(income.acquiredResearchAndDevelopment) ? income.acquiredResearchAndDevelopment : 0) - (isNumber(income.gainOnDisposal) ? income.gainOnDisposal : 0);
  return margin + items / income.revenue!;
};

/**
 * The mirror of the collapse test (isOneOff): the period the projection would start from, the last twelve months or,
 * when they do not run past it, the latest fiscal year, whose adjusted EBITDA margin is more than 1.3 times the five
 * fiscal years' median (and five points above it), when the step does not persist: a one-off gain the filings did not
 * tag (Yum! Brands' twelve months to September 2026, operating income of 4,354m against 2,574m in its fiscal 2025,
 * 2,317m of it in one quarter). The step persists, and the business has moved up, when the latest fiscal year shares
 * it (for the twelve months), or when no one quarter carries two thirds of the EBITDA above the median margin, each
 * quarter measured against the same quarter a year earlier. Needs three fiscal years. Null when there is none.
 */
export function upsideOneOff(financials: HistoricalFinancials): UpsideOneOff | null {
  const years = financials.annual.incomeStatements.slice(-CYCLE_YEARS).filter((income) => marginOf(income) !== null);
  if (years.length < 3) return null;
  const median = (() => {
    const sorted = years.map((income) => marginOf(income)!).sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  })();
  if (!(median > 0)) return null;
  const threshold = Math.max(median * scaled("upsideMarginMultiple", UPSIDE_MARGIN_MULTIPLE), median + UPSIDE_MARGIN_GAP);
  const above = (margin: number | null): boolean => margin !== null && margin > threshold;
  const latestYear = financials.annual.incomeStatements.at(-1)!;
  const ltm = financials.ltm.incomeStatement;
  const ltmLater = ltm && ltm.date > latestYear.date && marginOf(ltm) !== null ? ltm : null;
  const start = ltmLater ?? latestYear;
  const margin = marginOf(start);
  if (!above(margin)) return null;
  const neighbour = ltmLater ? latestYear : null;
  if (neighbour !== null && above(marginOf(neighbour))) return null;
  // The quarters within the period: a one-off sits in one of them. When the quarters spread the step (no one quarter
  // carries two thirds of the EBITDA above the median margin), the business has moved up, and it is not one.
  const quarters = financials.quarterly.incomeStatements
    .filter((q) => q.date <= start.date && Date.parse(start.date) - Date.parse(q.date) < 350 * 86_400_000)
    .map((q) => ({ date: q.date, margin: quarterMargin(q), revenue: q.revenue }))
    .filter((q): q is { date: string; margin: number; revenue: number } => q.margin !== null && isNumber(q.revenue));
  const excess = (margin! - median) * start.revenue!;
  // A quarter's jump against the same quarter a year earlier, where there is one, so a seasonal peak (a travel
  // company's summer) is not taken for a gain; else against the median margin.
  const allQuarters = financials.quarterly.incomeStatements;
  const yearEarlier = (date: string): number | null => {
    const prior = allQuarters.find((q) => Math.abs(Date.parse(date) - Date.parse(q.date) - 365 * 86_400_000) <= 20 * 86_400_000);
    return prior ? quarterMargin(prior) : null;
  };
  const excessOf = (q: { date: string; margin: number; revenue: number }): number => (q.margin - (yearEarlier(q.date) ?? median)) * q.revenue;
  const peak = [...quarters].sort((a, b) => excessOf(b) - excessOf(a))[0];
  if (quarters.length >= 3 && (!peak || excessOf(peak) < UPSIDE_QUARTER_SHARE * excess)) return null;
  return {
    label: ltmLater ? "the last twelve months" : `FY${latestYear.fiscalYear}`,
    margin: margin!,
    ebitda: start.ebitda!,
    revenue: start.revenue!,
    median,
    instead: ltmLater ? `FY${latestYear.fiscalYear}` : "the average",
    quarter: peak ? { date: peak.date, margin: peak.margin } : null,
  };
}

/** The review line for an upside one-off: the period, its margin against the median, and where the jump sits. */
export function upsideReview(u: UpsideOneOff): string {
  const period = u.label === "the last twelve months" ? "The last twelve months'" : `${u.label}'s`;
  const where = u.quarter ? `, ${(u.quarter.margin * 100).toFixed(0)}% in the quarter to ${u.quarter.date} alone` : "";
  return `${period} EBITDA margin of ${(u.margin * 100).toFixed(1)}% (${Math.round(u.ebitda / 1e6).toLocaleString("en-US")}m on revenue of ${Math.round(u.revenue / 1e6).toLocaleString("en-US")}m) is ${(u.margin / u.median).toFixed(1)}x the five fiscal years' median of ${(u.median * 100).toFixed(1)}%${where}: a one-off gain the filings did not tag, kept out of the starting margin.`;
}

export function generateSharedOperatingDefaults(
  financials: HistoricalFinancials,
  options: SharedDefaultOptions = {},
): SharedDefaults {
  const years = options.projectionYears ?? 5;
  const notes: string[] = [];
  const fieldNotes: FieldNote[] = [];
  const note = (field: FieldNote["field"], message: string, review?: string): void => {
    notes.push(message);
    fieldNotes.push({ field, message, ...(review ? { review } : {}) });
  };

  const income = financials.annual.incomeStatements.filter((statement) => isNumber(statement.revenue) && statement.revenue > 0);
  const cashFlowByYear = new Map(financials.annual.cashFlowStatements.map((s) => [s.fiscalYear, s]));
  const balanceByYear = new Map(financials.annual.balanceSheets.map((s) => [s.fiscalYear, s]));

  // ── Revenue growth: historical compound rate, tapering to a long-run rate ──
  // The rate over the last four years (five fiscal years), held to 30%, and for a large company less (growthCapForRevenue).
  let startGrowth = 0.05;
  // A company the pandemic hit (revenue down more than 15% in its first year): the years to 2022 whose revenue had not
  // regained 85% of the year before it are a rebound, not growth, and are left out of the base.
  const pandemic = options.prePandemic ?? null;
  const recovering = (statement: (typeof income)[number]): boolean =>
    pandemic !== null && statement.date < "2023-01-01" && statement.revenue! < pandemic.revenue * PANDEMIC_RECOVERY_SHARE;
  const growthBase = income.slice(-CYCLE_YEARS);
  const rebound = growthBase.filter(recovering);
  const growthWindow = rebound.length > 0 && growthBase.length - rebound.length >= 2 ? growthBase.filter((statement) => !recovering(statement)) : growthBase;
  if (growthWindow !== growthBase) {
    note(
      "revenueGrowth",
      `Growth is measured from FY${growthWindow[0]!.fiscalYear}, leaving out ${rebound.map((statement) => `FY${statement.fiscalYear}`).join(" and ")}: revenue fell by more than 15% in the pandemic's first year, and ${rebound.length === 1 ? "that year was" : "those years were"} still under 85% of the ${Math.round(pandemic!.revenue / 1e6).toLocaleString("en-US")} million of the year before it, so growth over ${rebound.length === 1 ? "it" : "them"} is a rebound, not the business growing.`,
    );
  }
  // Steps that are not the business growing (an acquisition's revenue added at once, a restatement's break) are left
  // out: growth is the compound rate over the other years' steps.
  const steps = growthSteps(financials, options.restatedFrom ?? null).filter((step) => growthWindow.some((statement) => statement.fiscalYear === step.fiscalYear) && growthWindow[0]!.fiscalYear < step.fiscalYear);
  const kept = growthWindow.slice(1).map((statement, i) => ({ statement, before: growthWindow[i]! })).filter(({ statement }) => !steps.some((step) => step.fiscalYear === statement.fiscalYear));
  if (steps.length > 0) {
    const restated = steps.filter((step) => step.kind === "restated");
    const acquisitions = steps.filter((step) => step.kind === "acquisition");
    const left = [
      ...(restated.length ? [`${restated.map((step) => step.why).join(" and ")}, before ${options.restatedFrom!.why}`] : []),
      ...acquisitions.map((step) => step.why),
    ];
    const ordinary = kept.map(({ statement, before }) => `FY${before.fiscalYear} to FY${statement.fiscalYear}`).join(", ");
    note(
      "revenueGrowth",
      kept.length >= MIN_GROWTH_STEPS
        ? `Growth is measured over ${ordinary}, leaving out ${left.join("; ")}. Those steps are not the business growing.`
        : `First-year growth is assumed at 5%: leaving out ${left.join("; ")}, ${kept.length === 0 ? "no year's step is left" : `only ${ordinary} is left`}, too little to measure the business's growth by.`,
    );
  }
  if (income.length >= 2 && (steps.length === 0 || kept.length >= MIN_GROWTH_STEPS)) {
    const window = growthWindow;
    const span = steps.length > 0 ? kept.length : window.length - 1;
    const factor = steps.length > 0 ? kept.reduce((acc, { statement, before }) => acc * (statement.revenue! / before.revenue!), 1) : window[window.length - 1]!.revenue! / window[0]!.revenue!;
    const compound = factor ** (1 / span) - 1;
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
  } else if (steps.length === 0) {
    note("revenueGrowth", "Fewer than two years of revenue history; first-year growth is assumed at 5%.");
  }
  let revenueGrowth = Array.from(
    { length: years },
    (_, i) => startGrowth + (i / (years - 1)) * (TERMINAL_YEAR_GROWTH - startGrowth),
  );

  // ── Margin structure, anchored on reported operating income ───────────────
  const yearRatios = (statement: IncomeStatement, cashFlow: CashFlowStatement | undefined): YearRatios | null => {
    const revenue = statement.revenue;
    if (!isNumber(revenue) || !(revenue > 0)) return null;
    const depreciation = cashFlow?.depreciationAndAmortization ?? statement.depreciationAndAmortization;
    const da = isNumber(depreciation) ? depreciation / revenue : 0;
    const sbc = isNumber(cashFlow?.stockBasedCompensation) ? cashFlow.stockBasedCompensation / revenue : 0;
    const capexKnown = isNumber(cashFlow?.capitalExpenditure);
    const capex = capexKnown ? Math.abs(cashFlow!.capitalExpenditure!) / revenue : 0;

    const operatingIncome = isNumber(statement.operatingIncome)
      ? statement.operatingIncome
      : isNumber(statement.ebitda) && isNumber(depreciation)
        ? statement.ebitda - depreciation
        : null;
    if (operatingIncome === null) return null;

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
    return {
      operating: operatingIncome / revenue,
      cogs: cogs * scale,
      sga: sga * scale,
      rnd: rnd * scale,
      other: other * scale,
      da,
      sbc,
      capex,
      capexKnown,
      label: `FY${statement.fiscalYear}`,
      revenue,
    };
  };

  // A history the latest 10-K restated for a business sold, spun off or combined: the years before the first restated
  // one are as first filed, with that business (GE's FY2021 and FY2022, with Healthcare and Vernova), so their margins
  // are another business's. They are left out of the margins and the cycle tests, as they are of growth and working
  // capital, unless fewer than two years would be left.
  const marginWindow = income.slice(-CYCLE_YEARS);
  const beforeRestated = options.restatedFrom ? marginWindow.filter((statement) => statement.fiscalYear < options.restatedFrom!.fiscalYear) : [];
  const marginYears =
    beforeRestated.length > 0 && marginWindow.length - beforeRestated.length >= 2 ? marginWindow.filter((statement) => !beforeRestated.includes(statement)) : marginWindow;
  // The cycle tests (a peak margin, a commodity price spike) need five years. On a restated history, a commodity
  // producer's run on the like-for-like years left, if at least three: its price cycle shows within them (Occidental,
  // LyondellBasell). Anyone else's do not: three years of a newly combined business show its deal costs, not a cycle
  // (TKO's 2023 merger year would read as the fall before a peak).
  const shortHistory = marginYears !== marginWindow;
  const cycleTestsRun = !shortHistory || (Boolean(options.commodity) && marginYears.length >= MIN_CYCLE_YEARS);
  const cycleYears = !shortHistory ? CYCLE_YEARS : cycleTestsRun ? Math.min(CYCLE_YEARS, marginYears.length) : Number.POSITIVE_INFINITY;
  if (shortHistory) {
    const list = (statements: typeof income): string => statements.map((statement) => `FY${statement.fiscalYear}`).join(" and ");
    const tests = cycleTestsRun ? "Margins and the cycle tests use" : "Margins use";
    const after = cycleTestsRun
      ? ""
      : options.commodity
        ? ` The cycle tests need ${MIN_CYCLE_YEARS} like-for-like years, so do not run.`
        : " The cycle tests (a peak margin after a fall) need five years, and do not run on fewer outside a commodity producer: a short history's fall is more often a deal's costs than a cycle.";
    note(
      "margins",
      `${tests} FY${marginYears[0]!.fiscalYear} to FY${marginYears.at(-1)!.fiscalYear}, leaving out ${list(beforeRestated)}: ${beforeRestated.length === 1 ? "that year is" : "those years are"} as first filed, with a business since sold, spun off or combined, before ${options.restatedFrom!.why}. Their margins are another business's.${after}`,
    );
  }
  const measured: YearRatios[] = [];
  for (const statement of marginYears) {
    const ratios = yearRatios(statement, cashFlowByYear.get(statement.fiscalYear));
    if (ratios) measured.push(ratios);
  }
  // The last twelve months, when they run past the latest fiscal year.
  const latestFiscal = income.at(-1);
  const ltmIncome = financials.ltm.incomeStatement;
  const ltmRatios =
    ltmIncome && latestFiscal && ltmIncome.date > latestFiscal.date
      ? yearRatios(ltmIncome, financials.ltm.cashFlowStatement ?? undefined)
      : null;
  if (ltmRatios) ltmRatios.label = "the last twelve months";

  // The classification tests (a one-off year, a company turned profitable) read each period with every restructuring
  // and acquired R&D charge added back in full (options.classification), so the median the recurrence test keeps in
  // the margins valued cannot move a period across one of their lines. Each period valued maps to its own.
  const classified = new Map<YearRatios, YearRatios>();
  if (options.classification) {
    const source = options.classification;
    const cashFlows = new Map(source.annual.cashFlowStatements.map((s) => [s.fiscalYear, s]));
    for (const year of measured) {
      const statement = source.annual.incomeStatements.find((s) => `FY${s.fiscalYear}` === year.label);
      const periodRatios = statement ? yearRatios(statement, cashFlows.get(statement.fiscalYear)) : null;
      if (periodRatios) classified.set(year, periodRatios);
    }
    const ltmSource = source.ltm.incomeStatement;
    const ltmClassified = ltmRatios && ltmSource ? yearRatios(ltmSource, source.ltm.cashFlowStatement ?? undefined) : null;
    if (ltmRatios && ltmClassified) classified.set(ltmRatios, { ...ltmClassified, label: ltmRatios.label });
  }
  const cls = (period: YearRatios): YearRatios => classified.get(period) ?? period;

  // A year whose EBITDA margin collapsed while its revenue held level carried a one-off charge the filings did not tag
  // (3M's 2023 litigation settlements), not the business's run rate. It is left out of the averages and the cycle test.
  const measuredCls = measured.map(cls);
  const oneOffsCls = oneOffYears(measuredCls, ltmRatios && cls(ltmRatios));
  const oneOffs = measured.filter((_, i) => oneOffsCls.includes(measuredCls[i]!));
  const ratios = measured.filter((year) => !oneOffs.includes(year));
  if (oneOffs.length > 0) {
    const others = ratios.map((year) => ratioEbitdaMargin(cls(year))).sort((x, y) => x - y);
    note(
      "margins",
      `${oneOffs.map((year) => `${year.label} (EBITDA margin ${(ratioEbitdaMargin(cls(year)) * 100).toFixed(1)}%)`).join(" and ")} ${oneOffs.length === 1 ? "is" : "are"} left out of the margins and the cycle test: against a median of ${(median(others) * 100).toFixed(1)}% in the other years, the margin collapsed while revenue held level, and came back where there is a later year: a one-off charge such as a settlement or a write-down the filings did not tag, not the business's run rate.`,
    );
  }
  const ltmOneOff = ltmRatios !== null && ratios.length >= 2 && isOneOff(cls(ltmRatios), cls(ratios.at(-1)!), ratios.map(cls));
  // The mirror: a starting period whose margin jumped for a one-off gain the filings did not tag (upsideOneOff).
  const upside = upsideOneOff(financials);
  let upsideApplied: UpsideOneOff | null = null;

  let start: YearRatios;
  let longRun: YearRatios;
  if (ratios.length > 0) {
    let recent = ratios.slice(-AVERAGING_YEARS);
    let threeYear = meanOf(recent);
    const fiveYear = meanOf(ratios);
    // The latest view of the business: the last twelve months, unless they carry a one-off.
    let latestYear = ltmRatios && !ltmOneOff ? ltmRatios : ratios[ratios.length - 1]!;

    // A cyclical peak: the latest operating margin (the last twelve months', or the latest fiscal year's) is more than one
    // and a half times its five-year average. A business at the top of its cycle (memory chips, energy, building
    // materials) would carry the peak into every projected year and into the terminal value, so the cost structure is
    // the five-year average's. A peak needs a cycle: within the five years the margin has fallen, from one year to a
    // later one, by at least half of where it stands now. A margin that has only climbed is not a peak.
    const fallWithin = (years: YearRatios[]): number => {
      let fall = 0;
      years.forEach((year, i) => {
        for (const later of years.slice(i + 1)) fall = Math.max(fall, year.operating - later.operating);
      });
      return fall;
    };
    const peakOf = (year: YearRatios, fall: number): boolean =>
      ratios.length + oneOffs.length >= cycleYears &&
      fiveYear.operating > 0 &&
      year.operating > fiveYear.operating * scaled("peakMarginMultiple", PEAK_MARGIN_MULTIPLE) &&
      fall >= year.operating * scaled("cycleFallShare", CYCLE_FALL_SHARE);
    const fiscalFall = fallWithin(ratios.slice(0, -1));
    const fiscalPeak = peakOf(ratios[ratios.length - 1]!, fiscalFall);
    const ltmFall = fallWithin(ratios);
    const ltmPeak = !fiscalPeak && ltmRatios !== null && !ltmOneOff && peakOf(ltmRatios, ltmFall);

    // A commodity price spike: the last twelve months' EBITDA is a quarter or more above the five fiscal years' average,
    // after EBITDA fell by a quarter from one year to a later one within them. Year one starts from the latest fiscal
    // year's revenue, and margins are the cycle's average: the spike is not capitalised.
    const ebitdaOf = (year: YearRatios): number => year.revenue * ratioEbitdaMargin(year);
    const averageEbitda = average(ratios.map(ebitdaOf));
    let ebitdaFall = 0;
    ratios.forEach((year, i) => {
      for (const later of ratios.slice(i + 1)) if (ebitdaOf(year) > 0) ebitdaFall = Math.max(ebitdaFall, 1 - ebitdaOf(later) / ebitdaOf(year));
    });
    const spike =
      Boolean(options.commodity) &&
      ltmRatios !== null &&
      !ltmOneOff &&
      ratios.length + oneOffs.length >= cycleYears &&
      averageEbitda > 0 &&
      ebitdaOf(ltmRatios) >= averageEbitda * scaled("commoditySpikeMultiple", COMMODITY_SPIKE_MULTIPLE) &&
      ebitdaFall >= scaled("commodityCycleFall", COMMODITY_CYCLE_FALL);

    // An upside one-off, where no peak or price spike already keeps the starting period out: the twelve months give way
    // to the latest fiscal year; a latest fiscal year with none past it leaves the averages, as a collapse year does.
    if (upside && !(fiscalPeak || ltmPeak || spike)) {
      if (upside.label === "the last twelve months" && latestYear === ltmRatios) {
        latestYear = ratios[ratios.length - 1]!;
        upsideApplied = upside;
      } else if (ratios.length > 1 && latestYear === ratios[ratios.length - 1] && upside.label === latestYear.label) {
        recent = ratios.slice(0, -1).slice(-AVERAGING_YEARS);
        threeYear = meanOf(recent);
        latestYear = threeYear;
        upsideApplied = upside;
      }
    }
    const latestMargin = ratioEbitdaMargin(latestYear);
    const averageMargin = ratioEbitdaMargin(threeYear);
    // The turned-profitable test reads the same periods with every charge in full (cls), as the one-off test does.
    const classifiedLatest = ratioEbitdaMargin(latestYear === threeYear ? meanOf(recent.map(cls)) : cls(latestYear));
    const classifiedAverage = ratioEbitdaMargin(meanOf(recent.map(cls)));
    longRun = threeYear;
    start = latestYear;
    if (upsideApplied) {
      const u = upsideApplied;
      const quarter = u.quarter ? `; the quarter to ${u.quarter.date} alone ran at ${(u.quarter.margin * 100).toFixed(1)}%` : "";
      note(
        "margins",
        `${u.label === "the last twelve months" ? "The last twelve months'" : `${u.label}'s`} EBITDA margin of ${(u.margin * 100).toFixed(1)}% is left out of the starting margin: it is ${(u.margin / u.median).toFixed(1)} times the five fiscal years' median of ${(u.median * 100).toFixed(1)}%, a step ${u.label === "the last twelve months" ? `${u.instead} did not share` : "with no later period to share it"}${quarter}. That is a one-off gain the filings did not tag, not the business's run rate, so the projection starts from the fiscal years' average margins${u.instead === "the average" ? ` before ${u.label}` : ""}.`,
        upsideReview(u),
      );
    }

    if (fiscalPeak || ltmPeak || spike) {
      start = fiveYear;
      longRun = fiveYear;
      if (spike) {
        // Year one grows from the latest fiscal year, not from the spiked twelve months.
        const fiscalRevenue = latestFiscal!.revenue!;
        const base = baseRevenue(financials);
        if (base > 0) revenueGrowth = [(fiscalRevenue * (1 + revenueGrowth[0]!)) / base - 1, ...revenueGrowth.slice(1)];
        note(
          "margins",
          `The last twelve months' EBITDA (${Math.round(ebitdaOf(ltmRatios!) / 1e6).toLocaleString("en-US")} million) is ${(ebitdaOf(ltmRatios!) / averageEbitda).toFixed(1)} times the ${["", "one", "two", "three", "four", "five"][ratios.length] ?? ratios.length} fiscal years' average, after a fall of ${Math.round(ebitdaFall * 100)}% within them: a commodity price spike. Year one grows from the latest fiscal year's revenue (${Math.round(fiscalRevenue / 1e6).toLocaleString("en-US")} million) instead, and margins are the ${ratios.length}-year average's (operating margin ${(fiveYear.operating * 100).toFixed(1)}%), so the spike is not carried into every projected year and the terminal value.`,
        );
      } else {
        const peak = ltmPeak ? ltmRatios! : ratios[ratios.length - 1]!;
        note(
          "margins",
          `Margins are the ${ratios.length}-year average's (operating margin ${(fiveYear.operating * 100).toFixed(1)}%), not ${ltmPeak ? "the last twelve months'" : "the latest year's"} (${(peak.operating * 100).toFixed(1)}%), which is more than ${PEAK_MARGIN_MULTIPLE} times that average after a fall of ${((ltmPeak ? ltmFall : fiscalFall) * 100).toFixed(1)} points within the same years: a cyclical peak would otherwise be carried into every projected year and the terminal value.`,
        );
      }
    }
    // A company that has just turned profitable: the average carries the loss years into every projected
    // year. When the averaged EBITDA margin is negative, or under a quarter of the latest's, while the
    // latest is positive, the cost structure is the latest's throughout (capital spending stays averaged).
    else if (
      recent.length > 1 &&
      classifiedLatest > 0 &&
      (classifiedAverage <= 0 || classifiedAverage < classifiedLatest * scaled("latestMarginShare", LATEST_MARGIN_SHARE))
    ) {
      start = { ...latestYear, capex: threeYear.capex };
      longRun = start;
      note(
        "margins",
        `Margins are ${latestYear === ltmRatios ? "the last twelve months'" : "the latest year's"} (EBITDA ${(latestMargin * 100).toFixed(1)}% of revenue), not the ${recent.length}-year average (${(averageMargin * 100).toFixed(1)}%): the company has turned profitable, and the average would carry its loss years into every projected year.`,
      );
    }
    // Managed care: no reversion upward to a past margin. A margin below the average stays where it is.
    else if (options.noUpwardReversion && latestMargin < averageMargin) {
      start = { ...latestYear, da: threeYear.da, capex: threeYear.capex };
      longRun = start;
      note(
        "margins",
        `Margins are ${latestYear === ltmRatios ? "the last twelve months'" : "the latest year's"} (EBITDA ${(latestMargin * 100).toFixed(1)}% of revenue) in every year, not rising back to the ${recent.length}-year average (${(averageMargin * 100).toFixed(1)}%): an insurer's margin squeezed by medical costs is the business as it stands, and is not earned back by right.`,
      );
    }
    // Otherwise the projection starts at the latest margin and fades to the three-year average by the final year.
    else if (latestYear === ltmRatios && Math.abs(latestMargin - averageMargin) >= 0.0005) {
      start = { ...latestYear, da: threeYear.da, capex: threeYear.capex };
      note(
        "margins",
        `Margins start at the last twelve months' (EBITDA ${(latestMargin * 100).toFixed(1)}% of revenue) and move in equal steps to the ${recent.length}-year average (${(averageMargin * 100).toFixed(1)}%) by the final year: the business as it stands now, reverting to its record.`,
      );
    } else {
      start = threeYear;
    }
  } else {
    // 60% cost of revenue and 18% SG&A leave 22% EBITDA, and 3% depreciation 19% operating income, as the note says.
    start = { operating: 0.19, cogs: 0.6, sga: 0.18, rnd: 0, other: 0, da: 0.03, sbc: 0, capex: 0.04, label: "", revenue: 0 };
    longRun = start;
    note("margins", "Operating income is not available for any recent year; margins are placeholders (22% EBITDA) and should be replaced.");
  }
  // Year one's EBITDA well above the last twelve months': the starting margin is not the twelve months'. Say why on the
  // page (Mosaic's 16.0% against 5.6% after four quarters of operating losses; Gilead's twelve months after a charge for
  // acquired research), so the step is not the first question a reader asks.
  if (ltmRatios && ratios.length > 0) {
    const ltmMargin = ratioEbitdaMargin(ltmRatios);
    const startMargin = ratioEbitdaMargin(start);
    const ltmEbitda = ltmRatios.revenue * ltmMargin;
    const yearOneEbitda = baseRevenue(financials) * (1 + revenueGrowth[0]!) * startMargin;
    const multiple = ltmEbitda > 0 ? yearOneEbitda / ltmEbitda : Number.POSITIVE_INFINITY;
    if (startMargin > ltmMargin && yearOneEbitda > 0 && multiple >= FIRST_YEAR_EBITDA_MULTIPLE) {
      const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
      const millions = (x: number): string => `${Math.round(x / 1e6).toLocaleString("en-US")} million`;
      const step = ltmEbitda > 0 ? `${multiple.toFixed(1)} times the last twelve months' ${millions(ltmEbitda)} (${pct(ltmMargin)})` : `against the last twelve months' ${millions(ltmEbitda)}`;
      const others = ratios.map(ratioEbitdaMargin);
      note(
        "margins",
        ltmOneOff
          ? `Year one's EBITDA of about ${millions(yearOneEbitda)} (a ${pct(startMargin)} margin) is ${step}. The twelve months are left out of the starting margin: against a median of ${pct(median(others))} in the fiscal years, their margin collapsed while revenue held level, ${options.commodity ? "which for a commodity producer is the bottom of the price cycle or a charge the filings did not tag as one (a write-down, a settlement); the fiscal years' average is the margin across the cycle" : "which is a charge the filings did not tag as one (acquired research, a settlement, a write-down, or the costs of a separation booked in SG&A), not the business's run rate"}. Before relying on the default, find ${options.commodity ? "what lowered the twelve months" : "that charge"} in the latest 10-Q.`
          : `Year one's EBITDA of about ${millions(yearOneEbitda)} (a ${pct(startMargin)} margin) is ${step}. The projection starts from the fiscal years for the reason above, and the twelve months carry a dip the starting margin does not. Before relying on the default, check the latest 10-Q for what lowered the twelve months.`,
      );
    }
  }

  // A chipmaker at the trough of its cycle: revenue a fifth or more below the peak fiscal year within the five. Growth
  // follows the trend, so the projection does not return revenue to that peak; a price that looks across the cycle does,
  // and the note says so (Microchip's 5.6bn of revenue against 8.4bn in FY2023).
  if (options.semiconductorCycle) {
    const peak = income.slice(-CYCLE_YEARS).reduce<(typeof income)[number] | null>((top, statement) => (top === null || statement.revenue! > top.revenue! ? statement : top), null);
    const now = baseRevenue(financials);
    if (peak && now > 0 && now <= peak.revenue! * (1 - TROUGH_REVENUE_FALL)) {
      const finalRevenue = revenueGrowth.reduce((revenue, growth) => revenue * (1 + growth), now);
      const millions = (x: number): string => `${Math.round(x / 1e6).toLocaleString("en-US")} million`;
      const period = isNumber(financials.ltm.incomeStatement?.revenue) && financials.ltm.incomeStatement!.revenue! > 0 ? "over the last twelve months" : `in FY${income.at(-1)!.fiscalYear}`;
      note(
        "revenueGrowth",
        `Revenue ${period} (${millions(now)}) is ${Math.round((1 - now / peak.revenue!) * 100)}% below FY${peak.fiscalYear}'s ${millions(peak.revenue!)}: a chip business in the down-leg of its cycle. Growth here follows the trend (${revenueGrowth[0]! < 0 ? "−" : ""}${Math.abs(revenueGrowth[0]! * 100).toFixed(1)}% in year one, moving to ${(revenueGrowth.at(-1)! * 100).toFixed(0)}%), so year ${years}'s revenue of about ${millions(finalRevenue)} stays ${finalRevenue < peak.revenue! ? "below that peak" : "near that peak"}: the default does not assume a recovery. A share price that looks across the cycle does, which is why a DCF on trough revenue can read well below it; the upside case, or growth set to recover toward the peak, shows that view.`,
      );
    }
  }

  // From the starting cost structure to the long-run one in equal steps.
  const fade = (pick: (year: YearRatios) => number): number[] =>
    Array.from({ length: years }, (_, i) => pick(start) + (years > 1 ? i / (years - 1) : 1) * (pick(longRun) - pick(start)));

  // ── Working capital: held at its recent share of revenue ──
  // Holding working capital at a constant share of revenue means each dollar of
  // new revenue ties up that share in working capital, which is how the
  // projections apply the ratio. Measured as a level, it is stable from year to
  // year, unlike the change in working capital over the change in revenue.
  // A history the latest 10-K restated for a business sold or spun off: its income statements are without the business
  // from the first restated year, but a 10-K restates only two balance sheets, so those before them are as first filed,
  // with the business, against revenue restated without it (DuPont's FY2023: Qnity's working capital against revenue
  // without Qnity). Those years are left out of the average; the restated ones have the business held for sale taken out.
  const window = income.slice(-AVERAGING_YEARS);
  const leftOut = options.restatedFrom ? window.filter((statement) => statement.fiscalYear <= options.restatedFrom!.fiscalYear) : [];
  const leaveOut = leftOut.length > 0 && leftOut.length < window.length;
  const measuredYears: { fiscalYear: number; ratio: number }[] = [];
  for (const statement of income) {
    if (leaveOut && statement.fiscalYear <= options.restatedFrom!.fiscalYear) continue;
    const level = operatingWorkingCapital(balanceByYear.get(statement.fiscalYear));
    if (level === null || !(statement.revenue! > 0)) continue;
    measuredYears.push({ fiscalYear: statement.fiscalYear, ratio: level / statement.revenue! });
  }
  const workingCapitalRatios = measuredYears.map((year) => year.ratio);
  if (leaveOut && measuredYears.length > 0) {
    const years = (list: { fiscalYear: number }[]) => list.map((statement) => `FY${statement.fiscalYear}`).join(" and ");
    note(
      "nwcPercent",
      `Operating working capital is averaged over ${years(measuredYears.slice(-AVERAGING_YEARS))}, leaving out ${years(leftOut)}: the latest 10-K restated ${leftOut.length === 1 ? "that year's" : "those years'"} revenue without a business sold or spun off, but a 10-K restates only its last two balance sheets, so ${leftOut.length === 1 ? "its balance sheet is" : "theirs are"} as first filed, with that business. The current assets and liabilities of a business held for sale are left out of every year's.`,
    );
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
  const { rate: taxRate, measured: taxMeasured, distorted, structural } = effectiveTaxRate(financials, { structural: Boolean(options.commodity) });
  if (!taxMeasured) note("taxRate", "No profitable year to measure an effective tax rate from; 21% is assumed.");
  if (structural) {
    const years = structural.years.map((y) => `FY${y.fiscalYear} ${(y.rate * 100).toFixed(1)}%`).join(", ");
    const held = structural.average > TAX_RATE_CEILING;
    note(
      "taxRate",
      `The effective tax rate averaged ${(structural.average * 100).toFixed(1)}% over ${years}, and every one of those years was between ${STRUCTURAL_TAX_RANGE.low * 100}% and ${STRUCTURAL_TAX_RANGE.high * 100}%: a rate that stays high year after year is the company's own (royalties and taxes in the countries a miner or producer works in), not one year's charge. ${held ? `It is held at ${TAX_RATE_CEILING * 100}%, the most the default allows, rather than dropped to the statutory ${STATUTORY_TAX_RATE * 100}%.` : `No year is left out, and the average is used as measured.`}`,
    );
  }
  if (distorted) {
    const years = distorted.years.map((y) => `FY${y.fiscalYear} ${(y.rate * 100).toFixed(1)}%`).join(", ");
    // Why the high rate is read as distorted: in one year of several, or in the only year measured, or (outside the
    // commodity producers, whose royalties and foreign taxes keep a rate high) in every one of them.
    const items = "a charge that is not deductible, tax on a separation, or a loss in one country that cannot offset profit in another";
    const high = distorted.years.filter((y) => y.rate > TAX_RATE_CEILING);
    const spike = distorted.average <= TAX_RATE_CEILING;
    const why =
      distorted.years.length === 1
        ? `in the only profitable year of the last three: a single year's rate, which one-off items (${items}) can carry`
        : distorted.years.every((y) => y.rate > TAX_RATE_CEILING)
          ? `in every profitable year of the last three. Only a commodity producer's royalties and foreign taxes keep a rate that high as its own; at any other company it is one-off items (${items})`
          : `and not high in every year, a rate one-off items have distorted (${items})`;
    const opening = spike
      ? `The effective tax rate was above ${TAX_RATE_CEILING * 100}% in ${high.map((y) => `FY${y.fiscalYear} (${(y.rate * 100).toFixed(1)}%)`).join(" and ")}, of ${years}: a year one-off items have distorted (${items}), left out though the average is ${(distorted.average * 100).toFixed(1)}%`
      : `The effective tax rate averaged ${(distorted.average * 100).toFixed(1)}% over ${years}: above ${TAX_RATE_CEILING * 100}% ${why}`;
    note(
      "taxRate",
      distorted.clean.length >= MIN_CLEAN_TAX_YEARS
        ? (() => {
            const cleanAverage = average(distorted.clean.map((y) => y.rate));
            const list = distorted.clean.map((y) => `FY${y.fiscalYear} ${(y.rate * 100).toFixed(1)}%`).join(", ");
            // The clean years' average, and the floor or ceiling it is held at where it is outside them (Qualcomm's
            // clean years average 5.7%; 15% is used).
            return Math.abs(cleanAverage - taxRate) < 1e-9
              ? `${opening}. The tax rate is the average of the years within the last five whose rate was not distorted (${list}): ${(taxRate * 100).toFixed(1)}%.`
              : `${opening}. The years within the last five whose rate was not distorted (${list}) average ${(cleanAverage * 100).toFixed(1)}%; the tax rate is held at the ${cleanAverage < taxRate ? "floor" : "ceiling"} of ${(taxRate * 100).toFixed(1)}%.`;
          })()
        : `${opening}; and fewer than ${MIN_CLEAN_TAX_YEARS} of the last five years had an undistorted rate to normalise on. The tax rate is ${STATUTORY_TAX_RATE * 100}%: the US federal rate of 21% plus about four points of state tax, net of its federal deduction.`,
    );
  }

  return {
    assumptions: {
      projectionYears: years,
      revenueGrowth,
      cogsPercent: fade((y) => y.cogs),
      sgaPercent: fade((y) => y.sga),
      rndPercent: fade((y) => y.rnd),
      otherOpexPercent: fade((y) => y.other),
      sbcPercent: fade((y) => y.sbc),
      daPercent: fade((y) => y.da),
      capexPercent: fade((y) => y.capex),
      nwcPercent: flat(nwcPercent, years),
      taxRate,
    },
    notes,
    fieldNotes,
  };
}

/** The effective tax rate is held at no less than this. */
export const TAX_RATE_FLOOR = 0.15;
/** An averaged effective tax rate above this is distorted, and so is any one year's above it. */
export const TAX_RATE_CEILING = 0.35;
/**
 * The statutory-style rate a distorted effective rate falls back to when too few years are clean: the US federal rate
 * of 21% plus about four points of state tax net of its federal deduction (Damodaran's US marginal rate, 25%).
 */
export const STATUTORY_TAX_RATE = 0.25;
/**
 * Every measured year's effective rate within this range, with an average above the ceiling, at a commodity producer:
 * a structurally high payer (Newmont's 31% and 41%, royalties and foreign mining taxes), held at the ceiling rather
 * than dropped to the statutory rate. Elsewhere two high years are more often one-off items (Gen Digital's interest
 * that is not deductible after its Avast deal), and the rate falls back as before.
 */
export const STRUCTURAL_TAX_RANGE = { low: 0.3, high: 0.45 } as const;
/** Years looked back over for undistorted rates, and how many it takes to normalise on. */
const CLEAN_TAX_YEARS = 5;
export const MIN_CLEAN_TAX_YEARS = 2;
/** How far back the tax rate looks for profitable years. */
const TAX_LOOKBACK_YEARS = 5;

/** A fiscal year's effective tax rate, where it made a pre-tax profit and did not book a tax credit. */
function yearTaxRate(statement: HistoricalFinancials["annual"]["incomeStatements"][number]): number | null {
  const pretax = statement.incomeBeforeTax;
  const tax = statement.incomeTaxExpense;
  return isNumber(pretax) && isNumber(tax) && pretax > 0 && tax >= 0 ? tax / pretax : null;
}

/**
 * The effective tax rate in the profitable years among the latest three fiscal years with revenue (with none, the
 * latest profitable years within five), averaged and held at no less than 15%; 21%, the US federal rate, when no year can be measured. An average above 35% is distorted, by one-off charges
 * the tax authorities do not allow (an impairment of goodwill, a charge for acquired research) or by tax on a separation
 * (General Mills' 102% in fiscal 2026, Vertex's 316% in 2024, DuPont's 182% and 51% around the Qnity spin-off): the rate
 * is then the company's own normalised rate, the average of the latest three years within the last five whose rate was
 * not distorted, and with fewer than two such years a statutory-style 25%. Where every measured year sat between 30%
 * and 45% at a commodity producer (Newmont's 31% and 41%), the rate is the company's own: it is held at the 35% ceiling.
 */
export function effectiveTaxRate(
  financials: HistoricalFinancials,
  /** structural: a commodity producer (GICS Energy or Materials), whose rate may stay high year after year. */
  options: { structural?: boolean } = {},
): {
  rate: number;
  measured: boolean;
  /** Set when the three years' average was distorted: that average, its years, and the clean years used instead. */
  distorted?: { average: number; years: { fiscalYear: number; rate: number }[]; clean: { fiscalYear: number; rate: number }[] };
  /** Set when the average was above the ceiling but every year sat in STRUCTURAL_TAX_RANGE: held at the ceiling. */
  structural?: { average: number; years: { fiscalYear: number; rate: number }[] };
} {
  const income = financials.annual.incomeStatements.filter((statement) => isNumber(statement.revenue) && statement.revenue > 0);
  // The profitable years among the latest three. With none, the latest profitable years within the last five: two
  // clean years before three losses are still the company's rate, where the federal 21% would be no one's.
  const ratesIn = (statements: typeof income) =>
    statements.flatMap((statement) => {
      const rate = yearTaxRate(statement);
      return rate === null ? [] : [{ fiscalYear: statement.fiscalYear, rate }];
    });
  let years = ratesIn(income.slice(-AVERAGING_YEARS));
  if (years.length === 0) years = ratesIn(income.slice(-TAX_LOOKBACK_YEARS)).slice(-AVERAGING_YEARS);
  if (years.length === 0) return { rate: 0.21, measured: false };
  const measured = average(years.map((y) => y.rate));
  // A single year above the ceiling is distorted even when the average is not (Qualcomm's 56% in FY2025 beside 2%):
  // it is left out, and the clean years within the last five are averaged instead.
  if (measured <= TAX_RATE_CEILING && years.every((y) => y.rate <= TAX_RATE_CEILING)) return { rate: clamp(measured, TAX_RATE_FLOOR, TAX_RATE_CEILING), measured: true };
  // High in every year, not in one: the company's own rate, held at the ceiling.
  if (options.structural && years.length >= MIN_CLEAN_TAX_YEARS && years.every((y) => y.rate >= STRUCTURAL_TAX_RANGE.low && y.rate <= STRUCTURAL_TAX_RANGE.high)) {
    // Held at the ceiling only when the average is above it: an average already under it is the rate as measured
    // (ConocoPhillips' 34%, with one year of the three at 37%).
    return { rate: Math.min(measured, TAX_RATE_CEILING), measured: true, structural: { average: measured, years } };
  }
  const clean = income
    .slice(-CLEAN_TAX_YEARS)
    .map((statement) => ({ fiscalYear: statement.fiscalYear, rate: yearTaxRate(statement) }))
    .filter((y): y is { fiscalYear: number; rate: number } => y.rate !== null && y.rate <= TAX_RATE_CEILING)
    .slice(-AVERAGING_YEARS);
  const rate = clean.length >= MIN_CLEAN_TAX_YEARS ? clamp(average(clean.map((y) => y.rate)), TAX_RATE_FLOOR, TAX_RATE_CEILING) : STATUTORY_TAX_RATE;
  return { rate, measured: true, distorted: { average: measured, years, clean } };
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
