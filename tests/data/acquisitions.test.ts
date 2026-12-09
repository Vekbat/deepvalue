import { describe, expect, it } from "vitest";
import { acquisitionSinceYearEnd } from "@/data/mapping/acquisitions";
import type { CompanyFinancials } from "@/data/model";

describe("an acquisition since the year end", () => {
  /** Martin Marietta: debt 5,323m at December 2025, 12,823m at September 2026. */
  function martin(debtAfter: number, sharesAfter = 61e6): CompanyFinancials {
    const sheet = (date: string, debt: number, shares: number) => ({
      date,
      totalDebt: { value: debt, source: { kind: "derived", formula: "x" } },
      sharesOutstanding: { value: shares, source: { kind: "derived", formula: "x" } },
      totalAssets: { value: 18_000e6, source: { kind: "derived", formula: "x" } },
    });
    return {
      annual: { balanceSheets: [sheet("2025-12-31", 5_323e6, 60.3e6)] },
      ltm: { balanceSheet: sheet("2026-09-30", debtAfter, sharesAfter) },
    } as unknown as CompanyFinancials;
  }
  const recent = {
    form: ["10-Q", "8-K", "8-K", "8-K"],
    accessionNumber: ["q", "0000950157-26-000946", "0000950157-26-000175", "old"],
    filingDate: ["2026-10-30", "2026-08-24", "2026-02-23", "2025-06-01"],
    reportDate: ["2026-09-30", "2026-08-21", "2026-02-23", "2025-05-30"],
    items: ["", "1.01,2.01,3.02,5.02,7.01,9.01", "2.01,7.01,9.01", "2.01"],
    primaryDocDescription: ["10-Q", "CURRENT REPORT", "CURRENT REPORT", "CURRENT REPORT"],
  };

  it("warns when an 8-K reports a completed acquisition and debt jumped", () => {
    const warning = acquisitionSinceYearEnd(martin(12_823e6), recent)!;
    expect(warning).toMatchObject({ code: "acquisition-since-year-end", severity: "warning", period: "LTM" });
    expect(warning.message).toContain("debt rose from 5,323m to 12,823m");
    expect(warning.message).toContain("an acquisition completed on 2026-08-21");
    expect(warning.message).toContain("0000950157-26-000946");
  });

  it("names the deal when the 8-K's description does", () => {
    const named = { ...recent, primaryDocDescription: ["10-Q", "Completion of the acquisition of Quikrete's aggregates business", "CURRENT REPORT", "x"] };
    expect(acquisitionSinceYearEnd(martin(12_823e6), named)!.message).toContain("after Completion of the acquisition of Quikrete's aggregates business");
  });

  it("stays quiet without a jump, without an Item 2.01 8-K since the year end, or when shares only split", () => {
    expect(acquisitionSinceYearEnd(martin(5_500e6), recent)).toBeNull();
    expect(acquisitionSinceYearEnd(martin(12_823e6), { ...recent, items: ["", "7.01", "8.01", "2.01"] })).toBeNull();
    expect(acquisitionSinceYearEnd(martin(5_323e6, 120.6e6), recent)).toBeNull();
    expect(acquisitionSinceYearEnd(martin(5_323e6, 80e6), recent)!.message).toContain("shares outstanding rose from 60.3m to 80.0m");
  });
});
