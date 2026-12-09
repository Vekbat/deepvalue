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

/** The starting adjustments: the company's own filed figures for the last twelve months. */
export function defaultEbitdaAdjustments(financials: HistoricalFinancials): EbitdaAdjustments {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  if (!income) return NO_ADJUSTMENTS;
  const lease = leaseCosts(income);
  const adjustments: EbitdaAdjustments = {
    apply: true,
    restructuring: value(income.restructuringCharges) / MILLION,
    impairment: value(income.impairmentCharges) / MILLION,
    disposalGains: value(income.gainOnDisposal) / MILLION,
    leaseCosts: (lease.depreciation + lease.interest) / MILLION,
    other: 0,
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
function filedChange(income: IncomeStatement, withLeases: boolean): PeriodChange {
  const items = oneOffs(income);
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
  const annualChanges = financials.annual.incomeStatements.map((income) => (adjustments.apply ? filedChange(income, withLeases) : none));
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
