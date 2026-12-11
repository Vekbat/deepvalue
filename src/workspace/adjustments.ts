// =============================================================================
// ADJUSTED EBITDA
// EBITDA as reported carries one-off items: restructuring, impairments, gains
// on selling assets. Bankers value companies on EBITDA without them, but keep a
// restructuring, or acquired in-process R&D, the company books year after year: one
// booked (at 0.5% of revenue or more) in four of the last five fiscal years is
// added back only above its median (RECURRING_CHARGE_RULE). Impairments are
// non-cash write-downs that EBITDA never includes: added back in full
// (NOT_EBITDA), with the asset write-downs a filing splits out of its
// restructuring charges; only the cash part is tested for recurrence. Under
// IFRS 16, reported EBITDA also leaves out rent, which US GAAP companies pay
// inside EBITDA; taking the lease costs off puts both on one basis.
//
// The adjustments for the last twelve months are the analyst's to edit; each
// fiscal year takes its own as filed. Every model reads the adjusted figures:
// comparables, the buyout and the DCF's starting margins. Pure.
// =============================================================================

import { scaled } from "@/engines/shared/thresholds";
import {
  latest,
  type CashFlowStatement,
  type HistoricalFinancials,
  type IncomeStatement,
} from "@/engines/shared/financials";

const MILLION = 1_000_000;

/** Last-twelve-months adjustments to EBITDA, in $ millions. */
export interface EbitdaAdjustments {
  /** False values every model on EBITDA as reported. */
  apply: boolean;
  /** Restructuring charges, added back. */
  restructuring: number;
  /** Impairment charges, added back in full: a non-cash write-down, outside EBITDA as D&A is. */
  impairment: number;
  /**
   * Acquired in-process research and development expensed on an asset acquisition, added back in full: the price of an
   * asset bought (IFRS capitalises it), counted with acquisitions in the cash flow. Absent in inputs saved before it.
   */
  acquiredResearch?: number;
  /** Gains on disposals, taken off (a loss, as a negative number, is added back). */
  disposalGains: number;
  /** IFRS 16 lease costs reported EBITDA leaves out (depreciation of leased assets + lease interest), taken off. */
  leaseCosts: number;
  /** Anything else the analyst adds back (positive) or takes off (negative). */
  other: number;
  /**
   * Last-twelve-months EBITDA of a business acquired since the last fiscal year end, added so the figures are pro
   * forma: the debt raised for it is already on the balance sheet, its EBITDA not yet in the twelve months. In $
   * millions; absent or zero leaves the figures as filed. It applies whether or not the one-off items are taken out.
   */
  acquired?: number;
  /**
   * Charges the filings tag in the last twelve months that a quarter's operating income did not bear (taken below it),
   * and so are not added back: each quarter, the amount in $ millions, and its operating margin as filed, with the
   * charges added back, and the other quarters' median.
   */
  outsideOperatingIncome?: { date: string; amount: number; margin: number; withCharges: number; typical: number; basis?: ChargePlacementBasis }[];
  /**
   * Quarters in the last twelve months whose operating margin, one-off items out, jumped to more than one and a half
   * times the other quarters' median with no gain the filings tag: the part above the median, in $ millions, is taken
   * off as a one-off gain (inside "other"), each quarter with its margin and the median.
   */
  upsideQuarters?: { date: string; amount: number; margin: number; typical: number }[];
  /**
   * Restructuring or acquired in-process R&D that recurs (RECURRING_CHARGE_RULE): booked, at 0.5% of revenue or more,
   * in at least four of the last five fiscal years, so only the part of the twelve months' charge above the booked
   * years' median is added back above. In $ millions: the median kept in EBITDA, the twelve months' charge as filed
   * (less any taken below operating income), and the years it was booked in.
   */
  recurring?: Partial<Record<RecurringLine, { median: number; filed: number; booked: number; years: number }>>;
  /**
   * The asset write-downs the filings split out of the twelve months' restructuring charges, in $ millions: counted
   * with the impairments, not the restructuring, and those the impairment line as filed already carries counted once.
   */
  restructuringWriteDowns?: number;
}

export const NO_ADJUSTMENTS: EbitdaAdjustments = {
  apply: false,
  restructuring: 0,
  impairment: 0,
  acquiredResearch: 0,
  disposalGains: 0,
  leaseCosts: 0,
  other: 0,
};

const value = (amount: number | null | undefined): number =>
  typeof amount === "number" && Number.isFinite(amount) ? amount : 0;

const usable = (income: IncomeStatement): boolean =>
  typeof income.revenue === "number" && income.revenue > 0 && typeof income.operatingIncome === "number" && Number.isFinite(income.operatingIncome);
/** A period's filed charges in full, in dollars: restructuring, impairments and acquired in-process R&D. */
const filedCharges = (income: IncomeStatement): number =>
  value(income.restructuringCharges) + value(income.impairmentCharges) + Math.max(value(income.acquiredResearchAndDevelopment), 0);

/** Operating margin with the filed charges added back. */
const marginBeforeCharges = (income: IncomeStatement): number => (income.operatingIncome! + filedCharges(income)) / income.revenue!;

const finiteOrNull = (amount: number | null | undefined): number | null => (typeof amount === "number" && Number.isFinite(amount) ? amount : null);

/**
 * A period's filed gain (or loss) on disposals, where its operating income bore it; zero where the filing presents it
 * elsewhere. The gain on selling a business is tagged the same whether it sits inside operating income (General Mills'
 * 1,049m on its yogurt business), below it (Marvell's 1.8bn on its automotive Ethernet business, fiscal 2026: operating
 * income 1,323m, pre-tax income 3,047m), or in discontinued operations (Emerson's 13.4bn on Copeland in fiscal 2023):
 * taking the last two off EBITDA would take off a gain it never held. Where the statements give pre-tax income, the gain
 * is elsewhere when the items between operating and pre-tax income (interest aside) carry half of it, or discontinued
 * operations (net income less continuing income after tax) are half its size or more. A gain above a tenth of revenue
 * in a period whose margin sits within five points of its peers' median was never in it either (Fidelity National
 * Information Services' 1.9bn tagged to 2024 on an operating margin of 17%). Otherwise, taking the gain out must bring the period's
 * operating margin (charges added back) nearer the median of its peers' (the other fiscal years, or the other quarters)
 * than it stands as filed; that needs two peers.
 */
export function gainBorne(income: IncomeStatement, peers: readonly IncomeStatement[]): number {
  const gain = value(income.gainOnDisposal);
  if (gain === 0 || !usable(income)) return gain;
  const carries = (amount: number): boolean => Math.sign(amount) === Math.sign(gain) && Math.abs(amount) >= Math.abs(gain) / 2;
  const margins = peers.filter((peer) => peer !== income && peer.date !== income.date && usable(peer)).map(marginBeforeCharges).sort((a, b) => a - b);
  const mid = Math.floor(margins.length / 2);
  const typical = margins.length < 2 ? null : margins.length % 2 ? margins[mid]! : (margins[mid - 1]! + margins[mid]!) / 2;
  const margin = marginBeforeCharges(income);
  // A gain above a tenth of revenue that leaves the margin where its peers' is was never in it.
  if (typical !== null && Math.abs(gain) > LARGE_GAIN_SHARE * income.revenue! && Math.abs(margin - typical) <= UNMOVED_MARGIN) return 0;
  const pretax = finiteOrNull(income.incomeBeforeTax);
  if (pretax !== null) {
    // Interest expense filled from the net figure has interest income in it already (Newmont's 243m net beside 148m
    // of interest income tagged on its own): not taken off a second time.
    const belowOperating = pretax - income.operatingIncome! + value(income.interestExpense) - (income.interestExpenseNet ? 0 : value(income.interestIncome));
    if (carries(belowOperating)) return 0;
    const netIncome = finiteOrNull(income.netIncome);
    const tax = finiteOrNull(income.incomeTaxExpense);
    // Either sign: a filing may tag a loss on a business held for sale as a gain (Fidelity National Information Services'
    // 1.9bn write-down of Worldpay in 2023, in discontinued operations, tagged positive).
    if (netIncome !== null && tax !== null && Math.abs(netIncome + value(income.minorityShareOfProfit) - (pretax - tax)) >= Math.abs(gain) / 2) return 0;
    return gain;
  }
  if (typical === null) return gain;
  return Math.abs(margin - gain / income.revenue! - typical) <= Math.abs(margin - typical) ? gain : 0;
}
/** A gain this large a share of revenue... */
const LARGE_GAIN_SHARE = 0.1;
/** ...with the period's margin this close to its peers' median was never inside operating income. */
const UNMOVED_MARGIN = 0.05;

/** What one period's filed one-off items add to its EBITDA, in dollars, among its peers (for whether it bore a gain). */
const oneOffs = (income: IncomeStatement, peers: readonly IncomeStatement[]): number => filedCharges(income) - gainBorne(income, peers);

/** IFRS 16 rent left out of one period's EBITDA, in dollars, split as it sits in the statements. */
const leaseCosts = (income: IncomeStatement): { depreciation: number; interest: number } => ({
  depreciation: Math.max(value(income.rightOfUseDepreciation), 0),
  interest: Math.max(value(income.leaseInterest), 0),
});

/**
 * A quarter's charges sit outside its operating income when adding them back would lift its operating margin this
 * far above the median of the other quarters' (each with its own one-off items out)...
 */
export const OUTSIDE_MARGIN_GAP = 0.25;
/** ...while its margin as filed is no more than this above that median: the charges, not a gain, make the gap. */
const FILED_MARGIN_SLACK = 0.1;

/** How a charge's place relative to operating income was settled: by the statements' own lines, or estimated from the margins. */
export type ChargePlacementBasis = "filed" | "estimated";

/** A quarter whose restructuring or impairment charges its operating income did not bear, in dollars. */
export interface ChargeOutsideOperatingIncome {
  date: string;
  restructuring: number;
  impairment: number;
  /** The quarter's operating margin as filed, and what adding the charges back would make it. */
  margin: number;
  withCharges: number;
  /** The median of the other quarters' operating margins, one-off items out. */
  typical: number;
  /** "filed": the statements' lines place the charge below operating income. "estimated": the margins do, for want of those lines. */
  basis: ChargePlacementBasis;
}

const DAY = 86_400_000;

/**
 * ONE CHARGE TAGGED TWICE. A filing may tag one charge under both a restructuring and an impairment name: Intel's first
 * quarter of 2026 gives RestructuringCharges and AssetImpairmentCharges the same 3,965m (the charge held 3.9bn of goodwill
 * impairment). Two separate charges are not equal to the dollar, so figures equal within half a percent are one charge,
 * and it is counted once, as the impairment: it leaves the restructuring line, as the write-downs filed inside a
 * restructuring charge do (restructuringWriteDowns). The fiscal years and the last twelve months settle the quarters'
 * ties too, since their lines are sums of quarters (Intel's twelve months: 4,073m and 4,051m, two quarters tied).
 */
const SAME_CHARGE = 0.005;
/** ...or within this many dollars, for a charge filed in thousands. */
const SAME_CHARGE_FLOOR = 50_000;
const sameCharge = (a: number, b: number): boolean => a > 0 && b > 0 && Math.abs(a - b) <= Math.max(SAME_CHARGE * Math.max(a, b), SAME_CHARGE_FLOOR);
/** The charge a period tags under both names, in dollars. */
const taggedTwice = (income: IncomeStatement): number => {
  const restructuring = value(income.restructuringCharges);
  const impairment = value(income.impairmentCharges);
  return sameCharge(restructuring, impairment) ? Math.min(restructuring, impairment) : 0;
};

const settledCache = new WeakMap<HistoricalFinancials, HistoricalFinancials>();

/**
 * The statements with every charge tagged under both names counted once (see above). The same object when none is.
 * Exported for its tests.
 */
export function settleOverlappingCharges(financials: HistoricalFinancials): HistoricalFinancials {
  const cached = settledCache.get(financials);
  if (cached) return cached;
  const quarters = financials.quarterly.incomeStatements;
  const tied = new Map(quarters.map((q) => [q, taggedTwice(q)]));
  let changed = false;
  const settle = (income: IncomeStatement, within: boolean): IncomeStatement => {
    const sums = within
      ? quarters.filter((q) => q.date <= income.date && Date.parse(income.date) - Date.parse(q.date) < 350 * DAY).reduce((a, q) => a + tied.get(q)!, 0)
      : 0;
    const overlap = Math.min(Math.max(taggedTwice(income), sums), Math.max(value(income.restructuringCharges), 0));
    if (!(overlap > 0)) return income;
    changed = true;
    return { ...income, restructuringCharges: value(income.restructuringCharges) - overlap };
  };
  const settled: HistoricalFinancials = {
    ...financials,
    annual: { ...financials.annual, incomeStatements: financials.annual.incomeStatements.map((i) => settle(i, true)) },
    quarterly: { ...financials.quarterly, incomeStatements: quarters.map((q) => settle(q, false)) },
    ltm: { ...financials.ltm, incomeStatement: financials.ltm.incomeStatement ? settle(financials.ltm.incomeStatement, true) : financials.ltm.incomeStatement },
  };
  const result = changed ? settled : financials;
  settledCache.set(financials, result);
  settledCache.set(result, result);
  return result;
}

/** A charge fits a line's room when the room holds at least this share of it (the rest being rounding and offsetting items). */
const PLACEMENT_FIT = 0.9;

/** The operating costs a quarter's operating income bore beyond its cost of revenue, R&D and SG&A, in dollars; null where those lines are not filed. */
function unnamedOperatingCosts(q: IncomeStatement): number | null {
  const cost = finiteOrNull(q.costOfRevenue);
  const selling = finiteOrNull(q.sellingGeneralAndAdministrativeExpenses);
  if (cost === null || selling === null) return null;
  return q.revenue! - q.operatingIncome! - cost - selling - value(q.researchAndDevelopmentExpenses);
}

/** What the quarter's pre-tax income bore below operating income, interest aside, in dollars (a cost positive); null without pre-tax income. */
function costsBelowOperatingIncome(q: IncomeStatement): number | null {
  const pretax = finiteOrNull(q.incomeBeforeTax);
  if (pretax === null) return null;
  // Interest expense filled from the net figure has interest income in it already.
  return q.operatingIncome! - pretax - value(q.interestExpense) + (q.interestExpenseNet ? 0 : value(q.interestIncome));
}

type Placement = "inside" | "below" | "unresolved";

/**
 * Where one charge of a quarter sits, from the statements' own lines. Inside operating income, it is one of the operating
 * costs: the costs left once cost of revenue, R&D and SG&A are named (`room`) hold it. Below, it is in the pre-tax
 * income's costs beyond operating income and interest (`outside`), and the operating costs cannot hold it. Both lines
 * must agree: where they do not (an impairment filed inside cost of revenue, an offsetting gain below) the placement is
 * unresolved, and the margin test below takes it.
 */
function placement(amount: number, room: number | null, outside: number | null): Placement {
  const fits = (x: number | null): boolean | null => (x === null ? null : x >= PLACEMENT_FIT * amount);
  const inside = fits(room);
  const below = fits(outside);
  if (inside === false && below === true) return "below";
  if (inside === true && below === false) return "inside";
  return "unresolved";
}

/** Where a quarter's impairment and restructuring sit (the impairment first, then the restructuring in what is left). */
function chargePlacements(q: IncomeStatement): { impairment: Placement; restructuring: Placement } {
  const impairment = Math.max(value(q.impairmentCharges), 0);
  const restructuring = Math.max(value(q.restructuringCharges), 0);
  const room = unnamedOperatingCosts(q);
  const outside = costsBelowOperatingIncome(q);
  const forImpairment = impairment > 0 ? placement(impairment, room, outside) : "unresolved";
  const left = (amount: number | null, taken: boolean): number | null => (amount === null ? null : taken ? amount - impairment : amount);
  const forRestructuring =
    restructuring > 0
      ? placement(restructuring, left(room, forImpairment === "inside"), left(outside, forImpairment === "below"))
      : "unresolved";
  return { impairment: forImpairment, restructuring: forRestructuring };
}

/** A quarter's operating margin and the median of the other quarters'. */
const medianMargin = (margins: number[]): number => {
  const sorted = [...margins].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/**
 * The quarters whose charges were taken below operating income, and so are not added back. A margin screen finds the
 * candidates: added back, the charges would lift the quarter's operating margin more than 25 points above the other
 * quarters' median, from a margin as filed no more than 10 points above it. A charge inside operating income leaves it
 * depressed, and adding it back returns the margin to the usual; one presented below it would add back to EBITDA a cost
 * EBITDA never carried. The statements then settle where each charge sits (chargePlacements: the filed cost lines and
 * pre-tax income tie to the charge inside or below operating income). Trimble's 562m goodwill impairment in the second
 * quarter of 2026, a non-operating line in its 10-Q filed 2026-08-12 beside operating income of 132m on revenue of 972m,
 * is the whole of the cost left between operating and pre-tax income, and its operating costs hold only 40m beyond cost of
 * revenue, R&D and SG&A: below, and all of it left out. What the lines leave unresolved (a filing without them) is
 * estimated from the margin: the part of the charges above what returns the quarter to the median margin is left out
 * (impairments first), so a charge the quarter did bear is still added back, and the estimate says so (`basis`).
 * The screen needs four other quarters to compare with.
 */
export function chargesOutsideOperatingIncome(input: HistoricalFinancials): ChargeOutsideOperatingIncome[] {
  const financials = settleOverlappingCharges(input);
  const quarters = financials.quarterly.incomeStatements.filter(
    (q) => typeof q.revenue === "number" && q.revenue > 0 && typeof q.operatingIncome === "number" && Number.isFinite(q.operatingIncome),
  );
  const adjustedMargin = (q: IncomeStatement): number => (q.operatingIncome! + oneOffs(q, quarters)) / q.revenue!;
  const found: ChargeOutsideOperatingIncome[] = [];
  for (const quarter of quarters) {
    const impairment = Math.max(value(quarter.impairmentCharges), 0);
    const restructuring = Math.max(value(quarter.restructuringCharges), 0);
    const charge = impairment + restructuring;
    if (!(charge > 0)) continue;
    const others = quarters.filter((q) => q !== quarter).map(adjustedMargin);
    if (others.length < 4) continue;
    const typical = medianMargin(others);
    const margin = quarter.operatingIncome! / quarter.revenue!;
    const withCharges = (quarter.operatingIncome! + charge) / quarter.revenue!;
    // The margins only screen for a charge large enough to matter; the statements' lines then say where it sits.
    if (withCharges <= typical + OUTSIDE_MARGIN_GAP || margin > typical + FILED_MARGIN_SLACK) continue;
    const where = chargePlacements(quarter);
    const below = { impairment: where.impairment === "below" ? impairment : 0, restructuring: where.restructuring === "below" ? restructuring : 0 };
    const unresolvedImpairment = where.impairment === "unresolved" ? impairment : 0;
    const unresolvedRestructuring = where.restructuring === "unresolved" ? restructuring : 0;
    const unresolved = unresolvedImpairment + unresolvedRestructuring;
    // What is not below operating income, or not known to be, is in the filed margin or estimated from it: the quarter bore
    // what brings it back to the median margin, and the rest was taken below it (impairments first).
    let estimated = { impairment: 0, restructuring: 0 };
    if (unresolved > 0) {
      const base = quarter.operatingIncome! + charge - below.impairment - below.restructuring - unresolved;
      if ((base + unresolved) / quarter.revenue! > typical + OUTSIDE_MARGIN_GAP) {
        const outside = Math.min(unresolved, base + unresolved - typical * quarter.revenue!);
        const part = Math.min(unresolvedImpairment, outside);
        estimated = { impairment: part, restructuring: outside - part };
      }
    }
    const total = below.impairment + below.restructuring + estimated.impairment + estimated.restructuring;
    if (!(total > 0)) continue;
    found.push({
      date: quarter.date,
      restructuring: below.restructuring + estimated.restructuring,
      impairment: below.impairment + estimated.impairment,
      margin,
      withCharges,
      typical,
      basis: estimated.impairment + estimated.restructuring > 0 ? "estimated" : "filed",
    });
  }
  return found;
}

/** A quarter's operating margin, one-off items out, above this multiple of the other quarters' median... */
export const SPIKE_MARGIN_MULTIPLE = 1.5;
/** ...and this many points above it, so a thin margin's wobble is not taken for a gain... */
const SPIKE_MARGIN_GAP = 0.05;
/** ...and above this multiple of the same quarter's a year earlier or later, so a seasonal peak (a retailer's holidays) is not. */
const SPIKE_SEASONAL_MULTIPLE = 1.5;

/** A quarter whose operating margin jumped for a gain the filings did not tag, in dollars. */
export interface UpsideQuarter {
  date: string;
  /** The operating income above the other quarters' median margin: what is taken off as a one-off. */
  amount: number;
  /** Its operating margin, one-off items out, and the other quarters' median. */
  margin: number;
  typical: number;
}

/**
 * The quarters whose operating margin, with the filed one-off items out, is more than one and a half times the median
 * of the other quarters' and five points above it, and one and a half times the same quarter's a year earlier or later: a gain
 * inside operating income the filings tag under no standard name (Ingersoll Rand's 380m recovery of losses on the ILC
 * Dover acquisition in the third quarter of 2026, inside "other operating income", lifting operating income to 783m
 * from a run of about 380m; Medtronic's 2.0bn gain on separating MiniMed in its second quarter of fiscal 2027). The part
 * of operating income above the median margin is the one-off. Needs four other quarters to compare with.
 */
export function upsideQuarters(input: HistoricalFinancials): UpsideQuarter[] {
  const financials = settleOverlappingCharges(input);
  const quarters = financials.quarterly.incomeStatements.filter(
    (q) => typeof q.revenue === "number" && q.revenue > 0 && typeof q.operatingIncome === "number" && Number.isFinite(q.operatingIncome),
  );
  // Charges a quarter's operating income did not bear are not added back to it (Trimble's impairment below the line).
  const outside = new Map(chargesOutsideOperatingIncome(financials).map((q) => [q.date, q.restructuring + q.impairment]));
  const adjustedMargin = (q: IncomeStatement): number => (q.operatingIncome! + oneOffs(q, quarters) - (outside.get(q.date) ?? 0)) / q.revenue!;
  const found: UpsideQuarter[] = [];
  for (const quarter of quarters) {
    const others = quarters.filter((q) => q !== quarter).map(adjustedMargin).sort((a, b) => a - b);
    if (others.length < 4) continue;
    const mid = Math.floor(others.length / 2);
    const typical = others.length % 2 ? others[mid]! : (others[mid - 1]! + others[mid]!) / 2;
    const margin = adjustedMargin(quarter);
    if (!(typical > 0) || margin <= typical * SPIKE_MARGIN_MULTIPLE || margin - typical <= SPIKE_MARGIN_GAP) continue;
    // The same quarter a year earlier or a year later: a peak the season brings back is not a gain.
    const sameQuarter = quarters.filter((q) => Math.abs(Math.abs(Date.parse(quarter.date) - Date.parse(q.date)) - 365 * DAY) <= 20 * DAY);
    if (sameQuarter.some((q) => margin <= adjustedMargin(q) * SPIKE_SEASONAL_MULTIPLE)) continue;
    // A quarter beside it that shares half the step: the business moved up (DuPont's 2026 after Qnity), not a gain.
    const index = quarters.indexOf(quarter);
    const neighbours = [quarters[index - 1], quarters[index + 1]].filter((q): q is IncomeStatement => q !== undefined);
    if (neighbours.some((q) => adjustedMargin(q) > typical + (margin - typical) / 2)) continue;
    const amount = (margin - typical) * quarter.revenue!;
    // The fiscal year the quarter falls in (or the last twelve months, for the year in progress) must show at least half
    // the jump against the other fiscal years: a quarter derived as a year on one basis less nine months on another
    // (Honeywell's fourth quarter of 2025, after its 10-Q restated 2025 without Aerospace) shows a jump its year does not.
    if (!jumpShows(financials, quarter.date, amount)) continue;
    found.push({ date: quarter.date, amount, margin, typical });
  }
  return found;
}

/** Whether the fiscal year a quarter falls in, or else the last twelve months, carries at least half of a quarter's jump. */
function jumpShows(financials: HistoricalFinancials, date: string, amount: number): boolean {
  const years = financials.annual.incomeStatements;
  const within = (period: IncomeStatement): boolean => period.date >= date && Date.parse(period.date) - Date.parse(date) < 350 * DAY;
  const ltm = financials.ltm.incomeStatement;
  const container = years.find(within) ?? (ltm && within(ltm) ? ltm : null);
  if (!container || !usable(container)) return true;
  const margin = (income: IncomeStatement): number => (income.operatingIncome! + oneOffs(income, years)) / income.revenue!;
  const others = years.filter((year) => year !== container && year.date !== container.date && usable(year)).map(margin).sort((a, b) => a - b);
  if (others.length < 2) return true;
  const mid = Math.floor(others.length / 2);
  const typical = others.length % 2 ? others[mid]! : (others[mid - 1]! + others[mid]!) / 2;
  return (margin(container) - typical) * container.revenue! >= amount / 2;
}

/** The one-off gains found in quarters ending within the year to a date, in dollars. */
function upsideWithin(upside: UpsideQuarter[], end: string): number {
  return upside.filter((q) => q.date <= end && Date.parse(end) - Date.parse(q.date) < 350 * DAY).reduce((a, q) => a + q.amount, 0);
}

/** The charges outside operating income in the year to a date, in dollars: the quarters ending within it. */
function outsideWithin(outside: ChargeOutsideOperatingIncome[], end: string): { restructuring: number; impairment: number } {
  const within = outside.filter((q) => q.date <= end && Date.parse(end) - Date.parse(q.date) < 350 * DAY);
  return { restructuring: within.reduce((a, q) => a + q.restructuring, 0), impairment: within.reduce((a, q) => a + q.impairment, 0) };
}

/** A period's charges as filed, in dollars. */
interface Charges {
  restructuring: number;
  impairment: number;
  acquiredResearch: number;
}

/**
 * RESTRUCTURING WRITE-DOWNS. A restructuring charge often holds asset write-downs: plant closed, a project abandoned, a
 * lease exited. Where the filing splits the charge into write-downs or impairments and cash costs (severance, exit
 * costs), by a tagged type of cost or in its notes' table, the write-downs are an impairment, added back in full
 * (NOT_EBITDA), and only the cash costs are tested for recurrence, at half a percent of revenue measured on them. Air
 * Products' 3,747.0m in fiscal 2025 held 3,282.7m of noncash write-downs and its 3,151.9m in 2026 2,465.7m (2,234.5m of
 * plant and equipment, 231.2m on two plants held for sale): its cash costs were 464.3m and 686.2m. An impairment line
 * that already carries the write-downs (Becton Dickinson's 450m in fiscal 2026) adds them back once, as the larger.
 *
 * The write-downs a period's restructuring charges hold, in dollars, never more than the charges: those the impairment
 * line as filed does not carry (`apart`) and those it does (`within`).
 */
function restructuringWriteDowns(income: IncomeStatement, restructuring: number): { apart: number; within: number } {
  const within = Math.min(Math.max(value(income.restructuringWriteDownsInImpairment), 0), restructuring);
  const apart = Math.min(Math.max(value(income.restructuringWriteDowns), 0), restructuring - within);
  return { apart, within };
}

/**
 * A period's filed restructuring and impairment, less what its quarters took below operating income, and its acquired
 * in-process R&D (an operating line wherever it is filed). The asset write-downs a filing splits out of its restructuring
 * charges are an impairment (restructuringWriteDowns): they leave the restructuring line, which keeps the cash costs,
 * for the impairment line; where the impairment line as filed already carries them, it is the larger of the two.
 */
function chargesBorne(income: IncomeStatement, outside: ChargeOutsideOperatingIncome[]): Charges {
  const below = outsideWithin(outside, income.date);
  // The stability check moves every charge added back by 5% either way (engines/shared/thresholds.ts); 1 otherwise.
  const scale = scaled("addBacks", 1);
  const restructuring = Math.max(value(income.restructuringCharges) - below.restructuring, 0);
  const impairment = Math.max(value(income.impairmentCharges) - below.impairment, 0);
  const written = restructuringWriteDowns(income, restructuring);
  return {
    restructuring: (restructuring - written.apart - written.within) * scale,
    impairment: (Math.max(impairment, written.within) + written.apart) * scale,
    acquiredResearch: Math.max(value(income.acquiredResearchAndDevelopment), 0) * scale,
  };
}

/**
 * NOT_EBITDA: charges EBITDA never includes, added back in full whether or not they recur. An impairment (of goodwill,
 * intangibles or long-lived assets) is a non-cash write-down of an asset's carrying value, outside EBITDA as
 * depreciation and amortization are: S&P's and Moody's definitions. It includes the write-downs filed inside the
 * restructuring charges (restructuringWriteDowns).
 */
export const NOT_EBITDA = ["impairment"] as const;

/** The charges the recurrence test applies to: cash costs a business may bear year after year (restructuring less its write-downs). */
export const RECURRING_LINES = ["restructuring", "acquiredResearch"] as const;
export type RecurringLine = (typeof RECURRING_LINES)[number];

/**
 * THE ONE-OFF RULE FOR RESTRUCTURING AND ACQUIRED R&D. A stated one-off charge is added back to EBITDA and a stated
 * one-off gain taken out; a recurring cash cost stays. A fiscal year booked the charge when it bore one (borne by
 * operating income) of at least half a percent of its revenue (`materiality`); a smaller one is not a cost of the
 * business's model. The charge recurs when booked in at least four of the last five fiscal years: then only the part
 * of a period's charge above the booked years' median is added back, and the median stays in EBITDA as a cost the
 * business bears every year. A charge booked in three years of five or fewer is a one-off and is added back whole.
 * A restructuring charge is tested on its cash costs: the asset write-downs a filing splits out of it are impairments,
 * added back in full (restructuringWriteDowns), and half a percent of revenue is measured on what is left.
 *
 * Acquired in-process R&D expensed on an asset acquisition is the price of an asset bought (IFRS capitalises it), and
 * its cash is counted with acquisitions (mapping/build.ts). A company that buys its pipeline every year bears that
 * cost every year: Gilead booked 939m, 944m, 1,155m, 4,663m and 1,024m in 2021 to 2025, so of its twelve months'
 * 12,707m the 1,024m median stays in EBITDA and the rest comes out. Merck's 1,556m, 11,409m and 3,456m in three years
 * of five are one-offs, added back whole. The DCF forecasts no acquisition spending and no acquired earnings, so the
 * part added back is not counted twice, and the median kept is the pipeline the forecast's margin pays for.
 *
 * The rule (four years in five, at half a percent of revenue) sets the recurrence; the classification tests that pick a
 * margin path (engines/shared/defaults.ts) read the history with every charge added back in full
 * (classificationFinancials), so the median kept cannot move a year across one of their lines.
 */
export const RECURRING_CHARGE_RULE = { years: 5, booked: 4, materiality: 0.005 } as const;

/** A recurring charge's five-year record, in dollars: the median kept in EBITDA and the years it was booked. */
export interface RecurringCharge {
  median: number;
  booked: number;
  years: number;
}

const medianOf = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/**
 * A charge that recurs, under RECURRING_CHARGE_RULE: its charge as each of the last five fiscal years bore it (what
 * that year adds back), booked when at least half a percent of the year's revenue (or above zero, where revenue is not
 * filed); recurring when booked in four of them or more, with the median of the booked years' charges. Null when it
 * does not recur, or with fewer than four fiscal years to judge it by.
 */
export function recurringCharge(
  input: HistoricalFinancials,
  line: RecurringLine,
  outsideCharges?: ChargeOutsideOperatingIncome[],
): RecurringCharge | null {
  const financials = settleOverlappingCharges(input);
  const outside = outsideCharges ?? chargesOutsideOperatingIncome(financials);
  const years = financials.annual.incomeStatements.slice(-RECURRING_CHARGE_RULE.years);
  const floor = scaled("recurrenceMateriality", RECURRING_CHARGE_RULE.materiality);
  const booked = years
    .map((income) => ({ amount: chargesBorne(income, outside)[line], revenue: value(income.revenue) }))
    .filter(({ amount, revenue }) => amount > 0 && (revenue <= 0 || amount >= floor * revenue))
    .map(({ amount }) => amount);
  if (booked.length < RECURRING_CHARGE_RULE.booked) return null;
  return { median: medianOf(booked), booked: booked.length, years: years.length };
}

/** How the adjustments are read: with the recurrence test (the valuation), or every charge in full (the classification). */
export interface AdjustmentRules {
  /** False to add every charge back in full, recurring or not. Default true. */
  recurrence?: boolean;
}

type Recurring = Record<RecurringLine, RecurringCharge | null>;

function recurringCharges(financials: HistoricalFinancials, outside: ChargeOutsideOperatingIncome[], rules: AdjustmentRules): Recurring {
  if (rules.recurrence === false) return { restructuring: null, acquiredResearch: null };
  return { restructuring: recurringCharge(financials, "restructuring", outside), acquiredResearch: recurringCharge(financials, "acquiredResearch", outside) };
}

/** A period's charges as added back: each recurring line above its median, the rest in full. */
function chargesAddedBack(borne: Charges, recurring: Recurring): Charges {
  const above = (line: RecurringLine): number => (recurring[line] ? Math.max(borne[line] - recurring[line]!.median, 0) : borne[line]);
  return { ...borne, restructuring: above("restructuring"), acquiredResearch: above("acquiredResearch") };
}

/** The starting adjustments: the company's own filed figures for the last twelve months. */
export function defaultEbitdaAdjustments(input: HistoricalFinancials, rules: AdjustmentRules = {}): EbitdaAdjustments {
  const financials = settleOverlappingCharges(input);
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  if (!income) return NO_ADJUSTMENTS;
  const lease = leaseCosts(income);
  const outside = chargesOutsideOperatingIncome(financials);
  const borne = chargesBorne(income, outside);
  const recurring = recurringCharges(financials, outside, rules);
  const addedBack = chargesAddedBack(borne, recurring);
  const below = outsideWithin(outside, income.date);
  const written = restructuringWriteDowns(income, Math.max(value(income.restructuringCharges) - below.restructuring, 0));
  // A line is shown as recurring only where the twelve months booked it: with no charge in them, nothing was kept.
  const recurringShown = RECURRING_LINES.filter((line) => recurring[line] !== null && borne[line] > 0);
  const upside = upsideQuarters(financials).filter((q) => q.date <= income.date && Date.parse(income.date) - Date.parse(q.date) < 350 * DAY);
  const adjustments: EbitdaAdjustments = {
    apply: true,
    restructuring: addedBack.restructuring / MILLION,
    impairment: addedBack.impairment / MILLION,
    acquiredResearch: addedBack.acquiredResearch / MILLION,
    disposalGains: gainBorne(income, financials.annual.incomeStatements) / MILLION,
    leaseCosts: (lease.depreciation + lease.interest) / MILLION,
    other: -upside.reduce((a, q) => a + q.amount, 0) / MILLION,
    ...(written.apart + written.within > 0 ? { restructuringWriteDowns: (written.apart + written.within) / MILLION } : {}),
    ...(upside.length ? { upsideQuarters: upside.map((q) => ({ date: q.date, amount: q.amount / MILLION, margin: q.margin, typical: q.typical })) } : {}),
    ...(below.restructuring + below.impairment > 0
      ? {
          outsideOperatingIncome: outside
            .filter((q) => q.date <= income.date && Date.parse(income.date) - Date.parse(q.date) < 350 * DAY)
            .map((q) => ({ date: q.date, amount: (q.restructuring + q.impairment) / MILLION, margin: q.margin, withCharges: q.withCharges, typical: q.typical, basis: q.basis })),
        }
      : {}),
    ...(recurringShown.length
      ? {
          recurring: Object.fromEntries(
            recurringShown.map((line) => {
              const { median, booked, years } = recurring[line]!;
              return [line, { median: median / MILLION, filed: borne[line] / MILLION, booked, years }];
            }),
          ),
        }
      : {}),
  };
  return adjustments;
}

/** The acquired business's EBITDA the figures are made pro forma for, in $ millions. */
export const acquiredEbitda = (adjustments: EbitdaAdjustments): number => value(adjustments.acquired);

/** The total the adjustments add to EBITDA, in $ millions: the one-off items when applied, and any acquired EBITDA. */
export function adjustmentTotal(adjustments: EbitdaAdjustments): number {
  const proForma = acquiredEbitda(adjustments);
  if (!adjustments.apply) return proForma;
  return oneOffTotal(adjustments) - adjustments.leaseCosts + proForma;
}

/** The one-off items the adjustments add to EBITDA, in $ millions: charges added back, gains taken off, and other. */
const oneOffTotal = (adjustments: EbitdaAdjustments): number =>
  adjustments.restructuring + adjustments.impairment + value(adjustments.acquiredResearch) - adjustments.disposalGains + adjustments.other;

/** True when the adjustments change nothing, so the reported figures stand. */
export function isUnadjusted(adjustments: EbitdaAdjustments): boolean {
  return Math.abs(adjustmentTotal(adjustments)) < 1e-9;
}

interface PeriodChange {
  /** Added to revenue: the acquired business's, at the company's own EBITDA margin. */
  revenue?: number;
  /** Added to EBITDA. */
  ebitda: number;
  /** Added to operating income: one-offs, less the lease interest that moves above it. */
  operatingIncome: number;
  /** Taken off depreciation and amortization: the leased assets' depreciation, now inside rent. */
  depreciation: number;
  /** Taken off interest expense: the lease interest, now inside rent. */
  interest: number;
}

function adjustIncome(income: IncomeStatement, change: PeriodChange): IncomeStatement {
  const add = (amount: number | null, delta: number): number | null => (amount === null ? null : amount + delta);
  return {
    ...income,
    revenue: change.revenue ? add(income.revenue, change.revenue) : income.revenue,
    ebitda: add(income.ebitda, change.ebitda),
    operatingIncome: add(income.operatingIncome, change.operatingIncome),
    depreciationAndAmortization: add(income.depreciationAndAmortization, -change.depreciation),
    interestExpense: income.interestExpense === null ? null : Math.max(income.interestExpense - change.interest, 0),
  };
}

function adjustCashFlow(cashFlow: CashFlowStatement, change: PeriodChange): CashFlowStatement {
  if (change.depreciation === 0 || cashFlow.depreciationAndAmortization === null) return cashFlow;
  return { ...cashFlow, depreciationAndAmortization: cashFlow.depreciationAndAmortization - change.depreciation };
}

/** One fiscal year's change, from its own filed figures. Lease costs follow the analyst's choice for the latest period. */
function filedChange(
  income: IncomeStatement,
  years: readonly IncomeStatement[],
  withLeases: boolean,
  outside: ChargeOutsideOperatingIncome[],
  upside: UpsideQuarter[],
  recurring: Recurring,
): PeriodChange {
  // A recurring charge (RECURRING_CHARGE_RULE) is added back only above its median, in every year alike.
  const borne = chargesAddedBack(chargesBorne(income, outside), recurring);
  const items = borne.restructuring + borne.impairment + borne.acquiredResearch - gainBorne(income, years) - upsideWithin(upside, income.date);
  const lease = withLeases ? leaseCosts(income) : { depreciation: 0, interest: 0 };
  return {
    ebitda: items - lease.depreciation - lease.interest,
    operatingIncome: items - lease.interest,
    depreciation: lease.depreciation,
    interest: lease.interest,
  };
}

/**
 * The statements every model reads, with EBITDA and operating income adjusted.
 * Returns the same object when nothing changes, so results computed on it are reused.
 */
export function adjustedFinancials(input: HistoricalFinancials, adjustments: EbitdaAdjustments, rules: AdjustmentRules = {}): HistoricalFinancials {
  const financials = settleOverlappingCharges(input);
  const acquired = acquiredEbitda(adjustments) * MILLION;
  if (!adjustments.apply && acquired === 0) return input;
  const withLeases = adjustments.apply && adjustments.leaseCosts > 0;
  const none: PeriodChange = { ebitda: 0, operatingIncome: 0, depreciation: 0, interest: 0 };

  // Each fiscal year takes out its own filed one-offs, whether or not the last twelve months have any: an
  // impairment two years ago (Take-Two's, Viatris') would otherwise stay in the margins the models start from.
  const outside = chargesOutsideOperatingIncome(financials);
  const upside = upsideQuarters(financials);
  const recurring = recurringCharges(financials, outside, rules);
  const annualChanges = financials.annual.incomeStatements.map((income) =>
    adjustments.apply ? filedChange(income, financials.annual.incomeStatements, withLeases, outside, upside, recurring) : none,
  );
  const ltmIncome = financials.ltm.incomeStatement;
  const changesNothing = (change: PeriodChange): boolean =>
    change.ebitda === 0 && change.operatingIncome === 0 && change.depreciation === 0 && change.interest === 0;
  if (isUnadjusted(adjustments) && annualChanges.every(changesNothing)) return input;
  let ltmChange: PeriodChange | null = null;
  if (ltmIncome) {
    const filedLease = leaseCosts(ltmIncome);
    const filedLeaseTotal = filedLease.depreciation + filedLease.interest;
    // The analyst's lease total is split between depreciation and interest as the filings split it.
    const interestShare = filedLeaseTotal > 0 ? filedLease.interest / filedLeaseTotal : 0;
    const lease = adjustments.apply ? adjustments.leaseCosts * MILLION : 0;
    const items = adjustments.apply ? oneOffTotal(adjustments) * MILLION : 0;
    // Pro forma: the acquired business's EBITDA is added, and its revenue at the company's own EBITDA margin, so the
    // DCF, which grows revenue from the last twelve months, starts from the enlarged business too.
    const ebitdaBefore = (ltmIncome.ebitda ?? 0) + items - lease;
    const margin = ltmIncome.revenue && ltmIncome.revenue > 0 ? ebitdaBefore / ltmIncome.revenue : 0;
    ltmChange = {
      ebitda: items - lease + acquired,
      operatingIncome: items - lease * interestShare + acquired,
      depreciation: lease * (1 - interestShare),
      interest: lease * interestShare,
      ...(acquired !== 0 && margin > 0 ? { revenue: acquired / margin } : {}),
    };
  }

  const byYear = new Map(financials.annual.incomeStatements.map((income, i) => [income.fiscalYear, annualChanges[i]!]));
  return {
    ...financials,
    annual: {
      ...financials.annual,
      incomeStatements: financials.annual.incomeStatements.map((income, i) => adjustIncome(income, annualChanges[i]!)),
      cashFlowStatements: financials.annual.cashFlowStatements.map((cashFlow) => {
        const change = byYear.get(cashFlow.fiscalYear);
        return change ? adjustCashFlow(cashFlow, change) : cashFlow;
      }),
    },
    ltm: {
      ...financials.ltm,
      incomeStatement: ltmIncome && ltmChange ? adjustIncome(ltmIncome, ltmChange) : ltmIncome,
      cashFlowStatement:
        financials.ltm.cashFlowStatement && ltmChange ? adjustCashFlow(financials.ltm.cashFlowStatement, ltmChange) : financials.ltm.cashFlowStatement,
    },
  };
}

/**
 * The history the classification tests read (engines/shared/defaults.ts: a one-off year, a company turned profitable):
 * the default adjustments with every restructuring and acquired R&D charge added back in full, so the median the
 * recurrence test keeps in EBITDA cannot move a year across one of their lines (Newmont's 24m, Twilio's 15m).
 */
export function classificationFinancials(financials: HistoricalFinancials): HistoricalFinancials {
  const full: AdjustmentRules = { recurrence: false };
  return adjustedFinancials(financials, defaultEbitdaAdjustments(financials, full), full);
}

/** Reported EBITDA for the last twelve months, in dollars, before any adjustment. */
export function reportedLtmEbitda(financials: HistoricalFinancials): number | null {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  return typeof income?.ebitda === "number" && Number.isFinite(income.ebitda) ? income.ebitda : null;
}
