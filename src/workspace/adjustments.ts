// =============================================================================
// ADJUSTED EBITDA
// EBITDA as reported carries one-off items: restructuring, impairments, gains
// on selling assets. Bankers value companies on EBITDA without them. Under
// IFRS 16, reported EBITDA also leaves out rent, which US GAAP companies pay
// inside EBITDA; taking the lease costs off puts both on one basis.
//
// The adjustments for the last twelve months are the analyst's to edit; each
// fiscal year takes its own as filed. Every model reads the adjusted figures:
// comparables, the buyout and the DCF's starting margins. Pure.
// =============================================================================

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
  /** Impairment charges, added back. */
  impairment: number;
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
  outsideOperatingIncome?: { date: string; amount: number; margin: number; withCharges: number; typical: number }[];
}

export const NO_ADJUSTMENTS: EbitdaAdjustments = {
  apply: false,
  restructuring: 0,
  impairment: 0,
  disposalGains: 0,
  leaseCosts: 0,
  other: 0,
};

const value = (amount: number | null | undefined): number =>
  typeof amount === "number" && Number.isFinite(amount) ? amount : 0;

/** What one period's filed one-off items add to its EBITDA, in dollars. */
const oneOffs = (income: IncomeStatement): number =>
  value(income.restructuringCharges) + value(income.impairmentCharges) - value(income.gainOnDisposal);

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
}

/**
 * The quarters whose charges were taken below operating income: added back, they would lift the quarter's operating
 * margin more than 25 points above the other quarters' median, from a margin as filed no more than 10 points above it.
 * A charge inside operating income leaves it depressed, and adding it back returns the margin to the usual; one
 * presented below it (Trimble's 562m goodwill impairment in the second quarter of 2026, a non-operating line in its
 * 10-Q filed 2026-08-12, beside operating income of 132m on revenue of 972m) would add back to EBITDA a cost EBITDA
 * never carried. What is left out is the part of the charges above what returns the quarter to the median margin
 * (impairments first), so a charge the quarter did bear is still added back. Needs four other quarters to compare with.
 */
export function chargesOutsideOperatingIncome(financials: HistoricalFinancials): ChargeOutsideOperatingIncome[] {
  const quarters = financials.quarterly.incomeStatements.filter(
    (q) => typeof q.revenue === "number" && q.revenue > 0 && typeof q.operatingIncome === "number" && Number.isFinite(q.operatingIncome),
  );
  const charges = (q: IncomeStatement): number => Math.max(value(q.restructuringCharges), 0) + Math.max(value(q.impairmentCharges), 0);
  const adjustedMargin = (q: IncomeStatement): number => (q.operatingIncome! + oneOffs(q)) / q.revenue!;
  const found: ChargeOutsideOperatingIncome[] = [];
  for (const quarter of quarters) {
    const charge = charges(quarter);
    if (!(charge > 0)) continue;
    const others = quarters.filter((q) => q !== quarter).map(adjustedMargin).sort((a, b) => a - b);
    if (others.length < 4) continue;
    const mid = Math.floor(others.length / 2);
    const typical = others.length % 2 ? others[mid]! : (others[mid - 1]! + others[mid]!) / 2;
    const margin = quarter.operatingIncome! / quarter.revenue!;
    const withCharges = (quarter.operatingIncome! + charge) / quarter.revenue!;
    if (withCharges <= typical + OUTSIDE_MARGIN_GAP || margin > typical + FILED_MARGIN_SLACK) continue;
    // The quarter bore what brings it back to the median margin; the rest was taken below operating income.
    const outside = Math.min(charge, quarter.operatingIncome! + charge - typical * quarter.revenue!);
    const impairment = Math.min(Math.max(value(quarter.impairmentCharges), 0), outside);
    found.push({
      date: quarter.date,
      restructuring: outside - impairment,
      impairment,
      margin,
      withCharges,
      typical,
    });
  }
  return found;
}

const DAY = 86_400_000;

/** The charges outside operating income in the year to a date, in dollars: the quarters ending within it. */
function outsideWithin(outside: ChargeOutsideOperatingIncome[], end: string): { restructuring: number; impairment: number } {
  const within = outside.filter((q) => q.date <= end && Date.parse(end) - Date.parse(q.date) < 350 * DAY);
  return { restructuring: within.reduce((a, q) => a + q.restructuring, 0), impairment: within.reduce((a, q) => a + q.impairment, 0) };
}

/** A period's filed restructuring and impairment, less what its quarters took below operating income. */
function chargesBorne(income: IncomeStatement, outside: ChargeOutsideOperatingIncome[]): { restructuring: number; impairment: number } {
  const below = outsideWithin(outside, income.date);
  return {
    restructuring: Math.max(value(income.restructuringCharges) - below.restructuring, 0),
    impairment: Math.max(value(income.impairmentCharges) - below.impairment, 0),
  };
}

/** The starting adjustments: the company's own filed figures for the last twelve months. */
export function defaultEbitdaAdjustments(financials: HistoricalFinancials): EbitdaAdjustments {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  if (!income) return NO_ADJUSTMENTS;
  const lease = leaseCosts(income);
  const outside = chargesOutsideOperatingIncome(financials);
  const borne = chargesBorne(income, outside);
  const below = outsideWithin(outside, income.date);
  const adjustments: EbitdaAdjustments = {
    apply: true,
    restructuring: borne.restructuring / MILLION,
    impairment: borne.impairment / MILLION,
    disposalGains: value(income.gainOnDisposal) / MILLION,
    leaseCosts: (lease.depreciation + lease.interest) / MILLION,
    other: 0,
    ...(below.restructuring + below.impairment > 0
      ? {
          outsideOperatingIncome: outside
            .filter((q) => q.date <= income.date && Date.parse(income.date) - Date.parse(q.date) < 350 * DAY)
            .map((q) => ({ date: q.date, amount: (q.restructuring + q.impairment) / MILLION, margin: q.margin, withCharges: q.withCharges, typical: q.typical })),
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
  return adjustments.restructuring + adjustments.impairment - adjustments.disposalGains - adjustments.leaseCosts + adjustments.other + proForma;
}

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
function filedChange(income: IncomeStatement, withLeases: boolean, outside: ChargeOutsideOperatingIncome[]): PeriodChange {
  const borne = chargesBorne(income, outside);
  const items = borne.restructuring + borne.impairment - value(income.gainOnDisposal);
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
export function adjustedFinancials(financials: HistoricalFinancials, adjustments: EbitdaAdjustments): HistoricalFinancials {
  const acquired = acquiredEbitda(adjustments) * MILLION;
  if (!adjustments.apply && acquired === 0) return financials;
  const withLeases = adjustments.apply && adjustments.leaseCosts > 0;
  const none: PeriodChange = { ebitda: 0, operatingIncome: 0, depreciation: 0, interest: 0 };

  // Each fiscal year takes out its own filed one-offs, whether or not the last twelve months have any: an
  // impairment two years ago (Take-Two's, Viatris') would otherwise stay in the margins the models start from.
  const outside = chargesOutsideOperatingIncome(financials);
  const annualChanges = financials.annual.incomeStatements.map((income) => (adjustments.apply ? filedChange(income, withLeases, outside) : none));
  const ltmIncome = financials.ltm.incomeStatement;
  const changesNothing = (change: PeriodChange): boolean =>
    change.ebitda === 0 && change.operatingIncome === 0 && change.depreciation === 0 && change.interest === 0;
  if (isUnadjusted(adjustments) && annualChanges.every(changesNothing)) return financials;
  let ltmChange: PeriodChange | null = null;
  if (ltmIncome) {
    const filedLease = leaseCosts(ltmIncome);
    const filedLeaseTotal = filedLease.depreciation + filedLease.interest;
    // The analyst's lease total is split between depreciation and interest as the filings split it.
    const interestShare = filedLeaseTotal > 0 ? filedLease.interest / filedLeaseTotal : 0;
    const lease = adjustments.apply ? adjustments.leaseCosts * MILLION : 0;
    const items = adjustments.apply ? (adjustments.restructuring + adjustments.impairment - adjustments.disposalGains + adjustments.other) * MILLION : 0;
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

/** Reported EBITDA for the last twelve months, in dollars, before any adjustment. */
export function reportedLtmEbitda(financials: HistoricalFinancials): number | null {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  return typeof income?.ebitda === "number" && Number.isFinite(income.ebitda) ? income.ebitda : null;
}
