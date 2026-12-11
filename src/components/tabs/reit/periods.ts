// =============================================================================
// A REIT'S FIGURES, PERIOD BY PERIOD
// The REIT spec reads one period (the latest); the Financials tab shows every
// fiscal year (or quarter) and the last twelve months. Each period is read
// through the spec's own reader, handed the company as if that period were the
// latest, so every figure and its fallback (base statement where a REIT line is
// absent, dividends paid where no dividend per share is filed) is the one the
// valuation would use for it. Pure.
// =============================================================================

import type { CompanyFinancials, SourcedBalanceSheet, SourcedCashFlowStatement, SourcedIncomeStatement } from "@/data/model";
import { sectorOf, type SectorStatement } from "@/data/sector";
import { readReit, type ReitRead } from "@/workspace/kinds/reit";
import { periodLabel } from "@/workspace/tables/statements";

export type ReitPeriodView = "annual" | "quarterly";

export interface ReitPeriodRead {
  /** Unique among the periods: the period and its end date. */
  key: string;
  label: string;
  date: string;
  read: ReitRead;
}

type Statement = SectorStatement<"reit">;

const sameDate = <T extends { date: string; period?: string }>(list: readonly T[], statement: { date: string; period: string }): T | null =>
  list.find((item) => item.date === statement.date && (item.period === undefined || item.period === statement.period)) ?? list.find((item) => item.date === statement.date) ?? null;

/** The company as the spec's reader would see it if this period were the latest. */
function asLatest(
  company: CompanyFinancials,
  statement: Statement,
  income: SourcedIncomeStatement | null,
  balance: SourcedBalanceSheet | null,
  cashFlow: SourcedCashFlowStatement | null,
  priorYears: Statement[],
): CompanyFinancials {
  const block = sectorOf(company.sector, "reit")!;
  return {
    ...company,
    sector: { ...block, annual: priorYears, ltm: statement },
    // The reader falls back to the last annual balance sheet when the period has none: give it none other than this period's.
    annual: {
      ...company.annual,
      balanceSheets: balance ? company.annual.balanceSheets.filter((sheet) => sheet.date <= statement.date) : [],
      // Nor a later year's dividends paid, where the period files no dividend per share.
      cashFlowStatements: company.annual.cashFlowStatements.filter((flows) => flows.date <= statement.date),
    },
    ltm: { incomeStatement: income, balanceSheet: balance, cashFlowStatement: cashFlow },
  };
}

/** Every period with REIT lines, oldest first: fiscal years then the last twelve months, or the quarters. Empty without REIT lines. */
export function reitPeriods(company: CompanyFinancials, view: ReitPeriodView = "annual"): ReitPeriodRead[] {
  const block = sectorOf(company.sector, "reit");
  if (!block) return [];
  const periods: ReitPeriodRead[] = [];
  const add = (statement: Statement, income: SourcedIncomeStatement | null, balance: SourcedBalanceSheet | null, cashFlow: SourcedCashFlowStatement | null) => {
    const priorYears = block.annual.filter((year) => year.date <= statement.date);
    const read = readReit(asLatest(company, statement, income, balance, cashFlow, priorYears));
    periods.push({ key: `${statement.period}-${statement.date}`, label: periodLabel(statement), date: statement.date, read: { ...read, period: read.period ? { ...read.period, isLtm: statement.period === "LTM" } : null } });
  };
  if (view === "annual") {
    for (const year of block.annual) {
      add(year, sameDate(company.annual.incomeStatements, year), sameDate(company.annual.balanceSheets, year), sameDate(company.annual.cashFlowStatements, year));
    }
    const ltm = block.ltm;
    if (ltm && ltm.date !== block.annual.at(-1)?.date) {
      add(ltm, company.ltm.incomeStatement, company.ltm.balanceSheet, company.ltm.cashFlowStatement);
    }
  } else {
    for (const quarter of block.quarterly) {
      add(
        quarter,
        sameDate(company.quarterly.incomeStatements, quarter),
        sameDate(company.quarterly.balanceSheets, quarter),
        sameDate(company.quarterly.cashFlowStatements, quarter),
      );
    }
  }
  return periods;
}
