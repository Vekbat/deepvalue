import { describe, expect, it } from "vitest";
import { applySplit, SPLIT_WARNING, splitsToApply } from "@/data/mapping/splits";
import type { CompanyFinancials, SourcedValue } from "@/data/model";

const reported = (value: number, filing: number, end: string): SourcedValue => ({
  value,
  source: { kind: "reported", taxonomy: "us-gaap", tag: "X", filing, end },
});

/** A company whose latest balance sheet is October 2, 2026, filed before an 8-for-1 split on November 20 (SanDisk). */
function sandisk(): CompanyFinancials {
  const income = (date: string, filing: number) => ({
    date,
    period: "FY",
    fiscalYear: Number(date.slice(0, 4)),
    eps: reported(8, filing, date),
    epsDiluted: reported(7.9, filing, date),
    weightedAverageSharesOut: reported(142e6, filing, date),
    weightedAverageSharesOutDiluted: reported(145e6, filing, date),
  });
  const balance = (date: string, filing: number) => ({
    date,
    period: "FY",
    fiscalYear: Number(date.slice(0, 4)),
    sharesOutstanding: reported(142e6, filing, date),
    optionsOutstanding: reported(2e6, filing, date),
    optionsExercisePrice: reported(40, filing, date),
    unvestedShareAwards: { value: 3e6, source: { kind: "derived", formula: "As at 2026-06-27, from the annual report" } } as SourcedValue,
    totalDebt: reported(2_000e6, filing, date),
  });
  return {
    identity: { ticker: "SNDK" },
    filings: [
      { accession: "a", form: "10-K", filed: "2026-08-20" },
      { accession: "b", form: "10-Q", filed: "2026-11-05" },
    ],
    annual: { incomeStatements: [income("2026-06-27", 0)], balanceSheets: [balance("2026-06-27", 0)], cashFlowStatements: [] },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    ltm: { incomeStatement: { ...income("2026-10-02", 1), period: "LTM" }, balanceSheet: { ...balance("2026-10-02", 1), period: "LTM" }, cashFlowStatement: null },
    warnings: [],
  } as unknown as CompanyFinancials;
}

describe("a stock split after the latest balance sheet", () => {
  const split = { date: "2026-11-20", numerator: 8, denominator: 1 };

  it("is applied only between the balance sheet and the price date, and only once", () => {
    const company = sandisk();
    expect(splitsToApply(company, [split, { date: "2025-01-10", numerator: 2, denominator: 1 }], "2026-12-08")).toEqual([split]);
    expect(splitsToApply(company, [split], "2026-11-19")).toEqual([]);
    expect(splitsToApply(company, [split, split], "2026-12-08")).toEqual([split]);
    applySplit(company, split);
    expect(splitsToApply(company, [split], "2026-12-08")).toEqual([]);
    expect(applySplit(company, split)).toBe(0);
    expect(company.ltm.balanceSheet!.sharesOutstanding!.value).toBe(1_136e6);
    expect(() => applySplit(company, { ...split, numerator: 4 })).toThrow(/Conflicting share split/);
  });

  it("multiplies share counts and divides per-share figures, with a note and a warning", () => {
    const company = sandisk();
    const restated = applySplit(company, split);
    expect(restated).toBe(2 * 4 + 2 * 4);
    const ltmBalance = company.ltm.balanceSheet!;
    expect(ltmBalance.sharesOutstanding).toMatchObject({ value: 1_136e6, source: { note: "restated for the 8-for-1 share split effective 2026-11-20" } });
    expect(ltmBalance.optionsExercisePrice!.value).toBe(5);
    expect(ltmBalance.unvestedShareAwards).toMatchObject({ value: 24e6, source: { kind: "derived" } });
    expect(company.ltm.incomeStatement!.epsDiluted!.value).toBeCloseTo(7.9 / 8);
    expect(company.annual.incomeStatements[0]!.weightedAverageSharesOutDiluted!.value).toBe(1_160e6);
    // Debt is not a share figure.
    expect(ltmBalance.totalDebt!.value).toBe(2_000e6);
    expect(company.warnings).toContainEqual(expect.objectContaining({ code: SPLIT_WARNING, severity: "info", period: "LTM" }));
  });

  it("leaves a figure from a filing made after the split, which already restates for it", () => {
    const company = sandisk();
    company.filings[1] = { accession: "b", form: "10-Q", filed: "2026-11-25" };
    company.ltm.balanceSheet!.sharesOutstanding = reported(1_136e6, 1, "2026-11-24");
    applySplit(company, split);
    expect(company.ltm.balanceSheet!.sharesOutstanding!.value).toBe(1_136e6);
    expect(company.annual.balanceSheets[0]!.sharesOutstanding!.value).toBe(1_136e6);
  });
});
