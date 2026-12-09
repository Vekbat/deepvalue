// =============================================================================
// SHARED FINANCIALS → DCF HISTORICALS
// Turns the statement model every method reads into the per-line arrays, in
// millions, that the DCF engine and its default-assumption generator work on.
//
// A line the statements do not carry becomes zero here, because the engine
// needs a number, and is named in `warnings` so the interface can say so. It is
// never dropped silently.
// =============================================================================

import {
  latest,
  type Amount,
  type BalanceSheet,
  type HistoricalFinancials,
} from "../shared/financials";
import type { DcfHistoricals } from "./types";

const MILLION = 1_000_000;

/** Market data the statements do not contain. */
export interface MarketInputs {
  /** Current share price. */
  price: number;
  /** Market capitalisation in whole currency units. Used for the share count when the statements carry none. */
  marketCap?: number | null;
  /** Enterprise value in whole currency units, when the price source reports one. */
  enterpriseValue?: number | null;
}

export interface DcfHistoricalsResult {
  historicals: DcfHistoricals;
  warnings: string[];
}

const isNumber = (value: Amount | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

const inMillions = (value: Amount | undefined): number => (isNumber(value) ? value / MILLION : 0);

/** Statements for the same fiscal years as `years`, in that order; null where a year is absent. */
function alignByFiscalYear<T extends { fiscalYear: number }>(rows: T[], years: number[]): (T | null)[] {
  const byYear = new Map(rows.map((row) => [row.fiscalYear, row]));
  return years.map((year) => byYear.get(year) ?? null);
}

/**
 * Operating working capital, excluding cash and debt:
 * receivables + inventory + other current assets
 * − payables − deferred revenue − other current liabilities.
 */
function operatingWorkingCapital(sheet: BalanceSheet | null | undefined): number {
  return (
    inMillions(sheet?.accountsReceivable) +
    inMillions(sheet?.inventory) +
    inMillions(sheet?.otherCurrentAssets) -
    inMillions(sheet?.accountsPayable) -
    inMillions(sheet?.deferredRevenue) -
    inMillions(sheet?.otherCurrentLiabilities)
  );
}

export function toDcfHistoricals(
  financials: HistoricalFinancials,
  market: MarketInputs,
): DcfHistoricalsResult {
  const warnings: string[] = [];

  const income = financials.annual.incomeStatements;
  const years = income.map((statement) => statement.fiscalYear);
  const cashFlows = alignByFiscalYear(financials.annual.cashFlowStatements, years);
  const balanceSheets = alignByFiscalYear(financials.annual.balanceSheets, years);

  /** Converts one line across all years, recording the years in which it is missing. */
  const line = (label: string, values: (Amount | undefined)[]): number[] => {
    const missingYears = years.filter((_, i) => !isNumber(values[i]));
    if (missingYears.length > 0) {
      warnings.push(
        `${label} is not reported for ${missingYears.map((year) => `FY${year}`).join(", ")}; treated as zero.`,
      );
    }
    return values.map(inMillions);
  };

  const revenue = line("Revenue", income.map((s) => s.revenue));
  const cogs = line("Cost of revenue", income.map((s) => s.costOfRevenue));
  const grossProfit = line("Gross profit", income.map((s) => s.grossProfit));
  const sga = line("SG&A", income.map((s) => s.sellingGeneralAndAdministrativeExpenses));
  const rnd = line("R&D", income.map((s) => s.researchAndDevelopmentExpenses));
  // The cash flow statement is the more reliable source for D&A; the income
  // statement often folds it into other lines.
  const da = line(
    "Depreciation and amortization",
    income.map((s, i) => cashFlows[i]?.depreciationAndAmortization ?? s.depreciationAndAmortization),
  );
  const sbc = line(
    "Stock-based compensation",
    cashFlows.map((s) => s?.stockBasedCompensation),
  );
  const ebit = line("Operating income", income.map((s) => s.operatingIncome));
  const ebitda = income.map((s, i) => (isNumber(s.ebitda) ? s.ebitda / MILLION : ebit[i] + da[i]));
  const capex = line(
    "Capital expenditure",
    cashFlows.map((s) => s?.capitalExpenditure),
  ).map(Math.abs);
  const netIncome = line("Net income", income.map((s) => s.netIncome));
  const taxExpense = line("Income tax expense", income.map((s) => s.incomeTaxExpense));
  const ebt = line("Pre-tax income", income.map((s) => s.incomeBeforeTax));

  const missingBalanceSheetYears = years.filter((_, i) => balanceSheets[i] === null);
  if (missingBalanceSheetYears.length > 0) {
    warnings.push(
      `No balance sheet for ${missingBalanceSheetYears.map((year) => `FY${year}`).join(", ")}; working capital treated as zero.`,
    );
  }
  const workingCapital = balanceSheets.map(operatingWorkingCapital);
  const deltaOperatingWorkingCapital = workingCapital.map((value, i) =>
    i === 0 ? 0 : value - workingCapital[i - 1],
  );

  // ── Equity bridge, from the latest fiscal-year balance sheet ──────────────
  const latestSheet = balanceSheets[balanceSheets.length - 1] ?? null;
  let netDebt = 0;
  if (isNumber(latestSheet?.netDebt)) {
    netDebt = latestSheet.netDebt / MILLION;
  } else if (isNumber(latestSheet?.totalDebt)) {
    netDebt = (latestSheet.totalDebt - (latestSheet.cashAndCashEquivalents ?? 0)) / MILLION;
  } else {
    warnings.push("Net debt is not available from the latest balance sheet; treated as zero.");
  }

  // ── Share count ───────────────────────────────────────────────────────────
  const latestIncome = latest(income);
  const price = isNumber(market.price) ? market.price : 0;
  let dilutedShares = 0;
  if (isNumber(latestIncome?.weightedAverageSharesOutDiluted) && latestIncome.weightedAverageSharesOutDiluted > 0) {
    dilutedShares = latestIncome.weightedAverageSharesOutDiluted / MILLION;
  } else if (isNumber(market.marketCap) && market.marketCap > 0) {
    dilutedShares = market.marketCap / Math.max(price, 1) / MILLION;
    warnings.push("Diluted share count is not reported; estimated from market capitalisation and price.");
  } else {
    warnings.push("Diluted share count is not available; a per-share value cannot be computed.");
  }

  const enterpriseValue = inMillions(market.enterpriseValue);

  // ── Last twelve months ────────────────────────────────────────────────────
  const lastIndex = years.length - 1;
  const ltmIncome = financials.ltm.incomeStatement;
  const ltmCashFlow = financials.ltm.cashFlowStatement;

  const ltmRevenue = isNumber(ltmIncome?.revenue) ? ltmIncome.revenue / MILLION : (revenue[lastIndex] ?? 0);
  const ltmEbit = isNumber(ltmIncome?.operatingIncome)
    ? ltmIncome.operatingIncome / MILLION
    : (ebit[lastIndex] ?? 0);
  const ltmDaSource = ltmCashFlow?.depreciationAndAmortization ?? ltmIncome?.depreciationAndAmortization;
  const ltmDa = isNumber(ltmDaSource) ? ltmDaSource / MILLION : (da[lastIndex] ?? 0);
  const ltmEbitda = ltmEbit + ltmDa;
  const ltmCapex = isNumber(ltmCashFlow?.capitalExpenditure)
    ? Math.abs(ltmCashFlow.capitalExpenditure) / MILLION
    : null;

  // Tax rate for LTM NOPAT: LTM effective rate, else the last fiscal year's, else 21%.
  let ltmTaxRate: number;
  const ltmTax = ltmIncome?.incomeTaxExpense;
  const ltmEbt = ltmIncome?.incomeBeforeTax;
  if (isNumber(ltmTax) && isNumber(ltmEbt) && Math.abs(ltmEbt / MILLION) > 0.001) {
    ltmTaxRate = ltmTax / ltmEbt;
  } else if (lastIndex >= 0 && ebt[lastIndex] !== 0) {
    ltmTaxRate = taxExpense[lastIndex] / ebt[lastIndex];
  } else {
    ltmTaxRate = 0.21;
  }

  // Twelve-month change in operating working capital needs the balance sheet
  // from four quarters before the latest one.
  const quarterlySheets = financials.quarterly.balanceSheets.slice(-5);
  let ltmDeltaWorkingCapital: number | null = null;
  if (quarterlySheets.length >= 2) {
    const first = operatingWorkingCapital(quarterlySheets[0]);
    const last = operatingWorkingCapital(quarterlySheets[quarterlySheets.length - 1]);
    ltmDeltaWorkingCapital = last - first;
    if (quarterlySheets.length < 5) {
      warnings.push(
        "Fewer than five quarterly balance sheets; the LTM change in working capital covers the quarters available.",
      );
    }
  }

  let ltmFcff: number | undefined;
  if (ltmCapex !== null && ltmDeltaWorkingCapital !== null) {
    ltmFcff = ltmEbit * (1 - ltmTaxRate) + ltmDa - ltmCapex - ltmDeltaWorkingCapital;
  } else {
    warnings.push(
      "LTM free cash flow to the firm is unavailable: it needs LTM capital expenditure and quarterly balance sheets.",
    );
  }

  return {
    historicals: {
      years,
      revenue,
      cogs,
      grossProfit,
      sga,
      rnd,
      da,
      sbc,
      ebit,
      ebitda,
      capex,
      workingCapital,
      operatingWorkingCapital: workingCapital,
      deltaOperatingWorkingCapital,
      netIncome,
      taxExpense,
      ebt,
      netDebt,
      minorityInterest: inMillions(latestSheet?.minorityInterest),
      // Redeemable preferred and other temporary equity rank ahead of the common shares, like preferred stock.
      preferredEquity: inMillions(latestSheet?.preferredStock) + inMillions(latestSheet?.temporaryEquity),
      dilutedShares,
      currentPrice: price,
      currentEV: enterpriseValue > 0 ? enterpriseValue : undefined,
      ltmRevenue: ltmRevenue > 0 ? ltmRevenue : undefined,
      ltmEbitda: Number.isFinite(ltmEbitda) ? ltmEbitda : undefined,
      ltmFcff,
    },
    warnings,
  };
}
