// The REIT K5 round-4 data rules (banker review 2 and the shared-2 follow-ups): each mapping change with its test.
import { describe, expect, it } from "vitest";
import { CARRIED_FORWARD, reitSector } from "@/data/mapping/sector/reit";
import type { SectorContext, SectorLinesRead } from "@/data/mapping/sector/context";
import type { SourcedValue } from "@/data/model";

const M = 1e6;
const at = (value: number, tag: string, end: string): SourcedValue => ({ value: value * M, source: { kind: "reported", taxonomy: "us-gaap", tag, filing: 0, end } });
const derived = (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } });
const header = (date: string, period: "FY" | "LTM", fiscalYear = 2025) => ({ date, period, fiscalYear });
const contextOf = (year: SectorLinesRead, ltm: SectorLinesRead): SectorContext =>
  ({
    ticker: "TEST",
    read: () => ({ annual: [{ header: header("2025-12-31", "FY"), lines: year }], quarterly: [], ltm: { header: header("2026-09-30", "LTM", 2026), lines: ltm } }),
    base: { annual: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] }, quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] }, ltm: {}, filings: [] },
    derived,
    warn: () => undefined,
  }) as unknown as SectorContext;

describe("the debt maturity lines are not carried from the annual report", () => {
  it("leaves no maturity line in the carried list", () => {
    expect(CARRIED_FORWARD.filter((line) => line.startsWith("debtMaturing"))).toEqual([]);
  });

  it("keeps the twelve months' lines as the one filing read states them, never splicing the 10-K's later years beside a 10-Q's first", () => {
    const year = {
      debtMaturingYear1: at(1_914.5, "LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths", "2025-12-31"),
      debtMaturingYear5: at(2_883.2, "LongTermDebtMaturitiesRepaymentsOfPrincipalInYearFive", "2025-12-31"),
      debtMaturingAfter: at(22_554.8, "LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFive", "2025-12-31"),
    };
    // MAA's 10-Q: only the next twelve months.
    const ltm = reitSector(contextOf(year, { debtMaturingYear1: at(1_500, "LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths", "2026-09-30") }))!.ltm!;
    expect(ltm.debtMaturingYear1!.value).toBe(1_500 * M);
    expect([ltm.debtMaturingYear2, ltm.debtMaturingYear5, ltm.debtMaturingAfter]).toEqual([null, null, null]);
    // Other balance lines a 10-Q leaves out are still carried.
    const units = reitSector(contextOf({ preferredStock: at(100, "PreferredStockValue", "2025-12-31") }, {}))!.ltm!;
    expect(units.preferredStock!.source.kind === "derived" && units.preferredStock!.source.formula).toMatch(/^As at 2025-12-31, from the annual report/);
  });
});
