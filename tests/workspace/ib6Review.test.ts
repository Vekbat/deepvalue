import { describe, expect, it } from "vitest";
import { ltmBasisChecks, outputChecks, type OutputCheckInput } from "@/data/universe/checks";
import { incomeStatement } from "@/engines/shared/financials";

/** The fixes from the IB VP's sixth review, on made-up figures; the companies he named are checked on saved data in ib6Data.test.ts. */

const M = 1_000_000;

describe("last twelve months on two bases (item 1)", () => {
  const quarter = (date: string, revenue: number) => incomeStatement({ date, fiscalYear: Number(date.slice(0, 4)), period: "Q1", revenue });
  const base = {
    ltm: { incomeStatement: quarter("2026-09-30", 37_743 * M) },
    quarterly: { incomeStatements: [quarter("2025-12-31", 9_758 * M), quarter("2026-03-31", 9_143 * M), quarter("2026-06-30", 9_719 * M), quarter("2026-09-30", 4_994 * M)] },
  };

  it("sends a company to review with the business named, when the mapping found the latest 10-Q restated last year (Honeywell)", () => {
    const message = "The last twelve months include Aerospace Technologies, spun off on June 29, 2026 (Honeywell Aerospace): …";
    const checks = ltmBasisChecks({ ...base, warnings: [{ code: "ltm-restated-basis", message }] });
    expect(checks).toEqual([{ code: "ltmBasis", reason: message }]);
  });

  it("sends twelve months that stop at the fiscal year, short of the latest quarter, to review", () => {
    const checks = ltmBasisChecks({ ...base, ltm: { incomeStatement: quarter("2025-12-31", 33_670 * M) }, warnings: [{ code: "ltm-unavailable", message: "" }] });
    expect(checks[0]!.reason).toContain("end on 2025-12-31");
    expect(checks[0]!.reason).toContain("the latest quarter to 2026-09-30");
  });

  it("sends twelve months more than 5% from their four quarters to review, when the mapping flagged the gap", () => {
    // 33.6bn of quarters against 37.7bn: 11%.
    const checks = ltmBasisChecks({ ...base, warnings: [{ code: "ltm-mixes-bases", message: "" }] });
    expect(checks[0]!.reason).toMatch(/^Last-twelve-months revenue of 37\.7bn differs from the last four quarters' 33\.6bn by 11%/);
    // Under 5%, or without the mapping's flag, the twelve months stand.
    expect(ltmBasisChecks({ ...base, warnings: [] })).toEqual([]);
    const close = { ...base, ltm: { incomeStatement: quarter("2026-09-30", 34_500 * M) } };
    expect(ltmBasisChecks({ ...close, warnings: [{ code: "ltm-mixes-bases", message: "" }] })).toEqual([]);
  });
});

describe("a review reason that names its driver (item 2)", () => {
  /** DuPont as the fifth review saw it: 0.32x the price, a 14.7x market multiple and a margin falling to its average. */
  const dupont = (): OutputCheckInput => {
    const years = [1437, 1333, 1260, 1211, 1185].map((ebitda, i) => {
      const revenue = [6708, 6507, 6442, 6506, 6701][i]!;
      return { year: 2026 + i, revenue, ebitda, ebitdaMargin: ebitda / revenue, capex: 300, ufcf: ebitda * 0.6, deltaWC: 0, ebit: ebitda - 450, nopat: (ebitda - 450) * 0.75, da: 450 };
    });
    return {
      results: {
        dcf: {
          base: {
            projectedFinancials: years as never,
            terminalValue: { tvAsPctOfEV: 0.62, pvTerminalValue: 5_064 } as never,
            enterpriseValue: 8_167,
            equityValue: 6_645,
            impliedSharePrice: 50.14,
            wacc: { wacc: 0.0924, debtWeightUsed: 0.2, costOfEquity: 0.1022, costOfEquityFloored: false } as never,
          },
        },
        dcfHistoricals: { ltmEbitda: 1_513, ltmRevenue: 7_061, revenue: [6_849], ebitda: [1_171], dilutedShares: 132.5, currentEV: 22_114 },
        dcfAssumptions: { base: { terminalGrowthRate: 0.025, netDebt: 1_442, minorityInterest: 351, preferredEquity: 0, otherAdjustments: 271 } },
      },
      quote: { price: 155.98 },
    };
  };

  it("names the two that drive a gap no one driver explains alone, never the ratio by itself (DuPont)", () => {
    const [failure] = outputChecks(dupont());
    expect(failure).toMatchObject({ code: "dcfToPrice", driver: "marketMultiple" });
    expect(failure!.reason).toMatch(/^The default DCF is 0\.32x the share price: market value is 15x EBITDA against the DCF's 5\.4x/);
    expect(failure!.reason).toContain("; and the forecast's EBITDA margin falls from 21.4% over the last twelve months to 17.7% by year 5");
  });
});
