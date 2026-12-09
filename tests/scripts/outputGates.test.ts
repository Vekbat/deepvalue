import { describe, expect, it } from "vitest";
import { cashFlowStatement, incomeStatement } from "@/engines/shared/financials";
import type { CompanyFinancials, SourcedCashFlowStatement, SourcedIncomeStatement, SourcedValue } from "@/data/model";
import { outputGates, reviewReason } from "../../scripts/universe/gates";

/** The output gates: is the default answer sane, not only present? A made-up company with one fiscal year and its twelve months. */

const v = (value: number): SourcedValue => ({ value, source: { kind: "derived", formula: "made up for the test" } });
const sourced = <T,>(statement: object, values: Record<string, number | null>): T => {
  const out: Record<string, unknown> = { ...statement };
  for (const key of Object.keys(statement)) if (!["date", "period", "fiscalYear"].includes(key)) out[key] = null;
  for (const [key, value] of Object.entries(values)) out[key] = value === null ? null : v(value);
  return out as unknown as T;
};

function company(income: Record<string, number | null> = {}, cashFlow: Record<string, number | null> = {}): CompanyFinancials {
  const incomeValues = { revenue: 1000, operatingIncome: 150, incomeBeforeTax: 130, interestExpense: 25, interestIncome: 5, ...income };
  const cashValues = { capitalExpenditure: -40, depreciationAndAmortization: 30, ...cashFlow };
  const fy = { date: "2025-12-31", period: "FY" as const, fiscalYear: 2025 };
  const ltm = { date: "2026-09-30", period: "LTM" as const, fiscalYear: 2026 };
  return {
    identity: { ticker: "TEST", cik: "0000000001", name: "Test", sic: "3571", sicDescription: null, exchange: null, fiscalYearEnd: "1231" },
    currency: "USD",
    filings: [],
    annual: {
      incomeStatements: [sourced<SourcedIncomeStatement>(incomeStatement(fy), incomeValues)],
      balanceSheets: [],
      cashFlowStatements: [sourced<SourcedCashFlowStatement>(cashFlowStatement(fy), cashValues)],
    },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    ltm: {
      incomeStatement: sourced<SourcedIncomeStatement>(incomeStatement(ltm), incomeValues),
      balanceSheet: null,
      cashFlowStatement: sourced<SourcedCashFlowStatement>(cashFlowStatement(ltm), cashValues),
    },
    warnings: [],
    source: { provider: "sec-edgar", retrievedAt: "2026-12-08T00:00:00Z" },
  };
}

const sane = { evToEbitda: 12, dcfToPrice: 1.1 };

describe("output gates", () => {
  it("pass a company whose operating income ties to pre-tax income plus net interest, with capex and D&A, at sane multiples", () => {
    expect(outputGates(company(), sane)).toEqual([]);
    expect(reviewReason([])).toBeNull();
  });

  it("flag a derived operating income more than 8% of revenue from pre-tax income plus net interest (ConocoPhillips')", () => {
    const failures = outputGates(company({ operatingIncome: 300 }), sane);
    expect(failures.map((f) => f.gate)).toEqual(["operatingIncome"]);
    expect(failures[0]!.reason).toContain("more than 8% of revenue");
  });

  it("leave a filed operating income to the company's own non-operating lines (Alphabet's gains on its stakes)", () => {
    const filed = company({ operatingIncome: 300 });
    for (const income of [filed.annual.incomeStatements[0]!, filed.ltm.incomeStatement!]) {
      income.operatingIncome = { value: 300, source: { kind: "reported", taxonomy: "us-gaap", tag: "OperatingIncomeLoss", filing: 0, end: income.date } } as never;
    }
    expect(outputGates(filed, sane)).toEqual([]);
  });

  it("flag a missing capex or D&A line in the latest year or the last twelve months", () => {
    const failures = outputGates(company({}, { capitalExpenditure: null }), sane);
    expect(failures.map((f) => f.gate)).toEqual(["capexAndDa"]);
    expect(failures[0]!.reason).toContain("capital spending");
  });

  it("flag a market EV / EBITDA under 2x or over 100x, and a DCF outside a third to three times the price", () => {
    expect(outputGates(company(), { evToEbitda: 0.4, dcfToPrice: 1 }).map((f) => f.gate)).toEqual(["evToEbitda"]);
    expect(outputGates(company(), { evToEbitda: 140, dcfToPrice: 1 }).map((f) => f.gate)).toEqual(["evToEbitda"]);
    expect(outputGates(company(), { evToEbitda: 12, dcfToPrice: 4.5 }).map((f) => f.gate)).toEqual(["dcfToPrice"]);
    expect(outputGates(company(), { evToEbitda: 12, dcfToPrice: 0.3 }).map((f) => f.gate)).toEqual(["dcfToPrice"]);
    expect(outputGates(company(), { evToEbitda: 12, dcfToPrice: -0.2 })[0]!.reason).toBe("The default DCF gives no positive value for the shares.");
    // No price, no EBITDA: nothing to judge.
    expect(outputGates(company(), { evToEbitda: null, dcfToPrice: null })).toEqual([]);
  });

  it("give one plain line, the first reason and a count of the rest", () => {
    const failures = outputGates(company({ operatingIncome: 300 }, { depreciationAndAmortization: null }), { evToEbitda: 12, dcfToPrice: 5 });
    expect(failures).toHaveLength(3);
    expect(reviewReason(failures)).toMatch(/^Operating income .* 2 more checks failed too\.$/);
  });
});
