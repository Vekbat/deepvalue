import { describe, expect, it } from "vitest";
import { ltmBasisChecks, outputChecks, type OutputCheckInput } from "@/data/universe/checks";
import { generateSharedOperatingDefaults, growthSteps } from "@/engines/shared/defaults";
import { adjustedFinancials, defaultEbitdaAdjustments, gainBorne, upsideQuarters } from "@/workspace/adjustments";
import { creditRatingFor } from "@/workspace/model";
import { balanceSheet, incomeStatement, type HistoricalFinancials } from "@/engines/shared/financials";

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

/** Eight quarters at a steady operating margin, one of them lifted; the last twelve months are the last four. */
function quarters(margins: number[], gain: (number | null)[] = []): HistoricalFinancials {
  const ends = ["2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];
  const statements = ends.map((date, i) =>
    incomeStatement({
      date,
      fiscalYear: Number(date.slice(0, 4)),
      period: "Q1",
      revenue: 2000 * M,
      operatingIncome: margins[i]! * 2000 * M,
      ebitda: (margins[i]! * 2000 + 100) * M,
      gainOnDisposal: gain[i] === undefined || gain[i] === null ? null : gain[i]! * M,
    }),
  );
  const last = statements.slice(-4);
  const sum = (key: "revenue" | "operatingIncome" | "ebitda") => last.reduce((a, q) => a + (q[key] ?? 0), 0);
  const gains = last.reduce((a, q) => a + (q.gainOnDisposal ?? 0), 0);
  const years = [2022, 2023, 2024, 2025].map((fiscalYear) =>
    incomeStatement({ date: `${fiscalYear}-12-31`, fiscalYear, period: "FY", revenue: 8000 * M, operatingIncome: 1520 * M, ebitda: 1920 * M }),
  );
  return {
    symbol: "TEST",
    currency: "USD",
    annual: { incomeStatements: years, balanceSheets: [], cashFlowStatements: [] },
    quarterly: { incomeStatements: statements, balanceSheets: [], cashFlowStatements: [] },
    ltm: {
      incomeStatement: incomeStatement({ date: "2026-09-30", fiscalYear: 2026, period: "LTM", revenue: sum("revenue"), operatingIncome: sum("operatingIncome"), ebitda: sum("ebitda"), gainOnDisposal: gains || null }),
      balanceSheet: null,
      cashFlowStatement: null,
    },
  };
}

describe("a gain on selling a business taken out of EBITDA where operating income bore it (item 3)", () => {
  const year = (fiscalYear: number, operatingIncome: number, gain: number | null = null) =>
    incomeStatement({ date: `${fiscalYear}-05-31`, fiscalYear, period: "FY", revenue: 19_000 * M, operatingIncome: operatingIncome * M, ebitda: (operatingIncome + 600) * M, gainOnDisposal: gain === null ? null : gain * M });
  const others = [year(2022, 3_400), year(2023, 3_300), year(2024, 3_430), year(2025, 3_300)];

  it("takes General Mills' 1,049m yogurt gain out of fiscal 2026, its operating income lifted by it", () => {
    const fy2026 = year(2026, 3_350 + 1_049, 1_049);
    expect(gainBorne(fy2026, [...others, fy2026])).toBe(1_049 * M);
  });

  it("leaves in a gain the year's operating income never held (Emerson's Copeland gain, in discontinued operations)", () => {
    const fy2026 = year(2026, 3_350, 13_393);
    expect(gainBorne(fy2026, [...others, fy2026])).toBe(0);
  });

  it("reads where the gain sits from pre-tax income, when the statements give it", () => {
    const period = (operatingIncome: number, pretax: number, netIncome: number, gain: number) =>
      incomeStatement({ date: "2026-01-31", fiscalYear: 2026, period: "FY", revenue: 8_195 * M, operatingIncome: operatingIncome * M, incomeBeforeTax: pretax * M, interestExpense: 190 * M, incomeTaxExpense: 300 * M, netIncome: netIncome * M, gainOnDisposal: gain * M });
    // Marvell: operating income 1,323m, pre-tax 3,047m: the 1,830m gain sits below operating income.
    expect(gainBorne(period(1_323, 3_047, 2_747, 1_830), [])).toBe(0);
    // Discontinued operations carry it: net income 13.2bn on continuing income after tax of 1.9bn.
    expect(gainBorne(period(2_300, 2_200, 13_200, 13_393), [])).toBe(0);
    // Inside operating income: pre-tax is operating income less interest, and net income follows.
    expect(gainBorne(period(3_000, 2_810, 2_510, 1_049), [])).toBe(1_049 * M);
  });
});

describe("a quarter lifted by a gain (item 3)", () => {
  it("takes a quarter's operating income above the other quarters' median margin off as a one-off (Ingersoll Rand)", () => {
    // 19% a quarter; the latest at 38%, a recovery of acquisition losses tagged under no standard name.
    const financials = quarters([0.19, 0.19, 0.19, 0.19, 0.19, 0.19, 0.19, 0.38]);
    const found = upsideQuarters(financials);
    expect(found).toHaveLength(1);
    expect(found[0]!.date).toBe("2026-09-30");
    expect(found[0]!.amount).toBeCloseTo(0.19 * 2000 * M, 0);
    const adjustments = defaultEbitdaAdjustments(financials);
    expect(adjustments.other).toBeCloseTo(-380, 6);
    expect(adjustments.upsideQuarters?.[0]).toMatchObject({ date: "2026-09-30" });
    // Adjusted EBITDA for the twelve months: 4 × 480 (the 380 + 100 quarters, one at 860), less the 380.
    expect(adjustedFinancials(financials, adjustments).ltm.incomeStatement!.ebitda).toBeCloseTo((480 * 3 + 860 - 380) * M, 0);
  });

  it("leaves a quarter whose gain the filings tag to the gain line, and a seasonal peak the year before shared", () => {
    // The gain is tagged: the quarter's margin with it out is the usual 19%.
    const tagged = quarters([0.19, 0.19, 0.19, 0.19, 0.19, 0.19, 0.19, 0.69], [null, null, null, null, null, null, null, 1000]);
    expect(upsideQuarters(tagged)).toEqual([]);
    expect(defaultEbitdaAdjustments(tagged).disposalGains).toBe(1000);
    // The third quarter peaks every year.
    expect(upsideQuarters(quarters([0.19, 0.19, 0.19, 0.38, 0.19, 0.19, 0.19, 0.38]))).toEqual([]);
  });
});

/** Three periods' EBIT, EBITDA and interest: two fiscal years and the last twelve months. */
function rated(periods: { ebit: number; ebitda: number; interest: number }[]): HistoricalFinancials {
  const income = (p: (typeof periods)[number], fiscalYear: number, date: string, period: "FY" | "LTM") =>
    incomeStatement({ date, fiscalYear, period, revenue: 10_000 * M, operatingIncome: p.ebit * M, ebitda: p.ebitda * M, interestExpense: p.interest * M });
  const years = periods.slice(0, -1);
  return {
    symbol: "TEST",
    currency: "USD",
    annual: { incomeStatements: years.map((p, i) => income(p, 2024 + i, `${2024 + i}-12-31`, "FY")), balanceSheets: [], cashFlowStatements: [] },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    ltm: { incomeStatement: income(periods.at(-1)!, 2026, "2026-09-30", "LTM"), balanceSheet: null, cashFlowStatement: null },
  };
}

describe("the rating before the amortisation of acquired intangibles (item 4)", () => {
  it("rates a company whose EBITDA covers interest more than four times no lower than Baa2/BBB (Viatris)", () => {
    // EBIT after 2.4bn of amortisation covers interest under once; EBITDA, 5.2x to 6.0x.
    const rating = creditRatingFor(rated([{ ebit: 331, ebitda: 3_224, interest: 550 }, { ebit: 274, ebitda: 3_072, interest: 471 }, { ebit: 26, ebitda: 2_838, interest: 473 }]), { netCash: false, hasDebt: true });
    expect(rating.rating).toBe("Baa2/BBB");
    expect(rating.cappedFrom).toBe("C2/C");
    expect(rating.ebitdaCover).toBeCloseTo(6.0, 1);
  });

  it("holds a company whose EBITDA covers interest four times or less at B3/B− as before", () => {
    const rating = creditRatingFor(rated([{ ebit: 100, ebitda: 1_500, interest: 500 }, { ebit: 100, ebitda: 1_900, interest: 500 }, { ebit: 100, ebitda: 2_000, interest: 500 }]), { netCash: false, hasDebt: true });
    expect(rating.rating).toBe("B3/B-");
    expect(rating.ebitdaCover).toBeUndefined();
  });

  it("leaves a rating the EBIT cover sets above BBB alone", () => {
    const rating = creditRatingFor(rated([{ ebit: 3_000, ebitda: 4_000, interest: 500 }, { ebit: 3_000, ebitda: 4_000, interest: 500 }, { ebit: 3_000, ebitda: 4_000, interest: 500 }]), { netCash: false, hasDebt: true });
    expect(rating.rating).toBe("A1/A+");
  });
});

/** Five fiscal years of revenue and goodwill, with total assets of 15bn a year. */
function history(revenue: number[], goodwill: number[]): HistoricalFinancials {
  const years = revenue.map((_, i) => 2021 + i);
  return {
    symbol: "TEST",
    currency: "USD",
    annual: {
      incomeStatements: years.map((fiscalYear, i) =>
        incomeStatement({ date: `${fiscalYear}-12-31`, fiscalYear, period: "FY", revenue: revenue[i]! * M, operatingIncome: revenue[i]! * 0.3 * M, ebitda: revenue[i]! * 0.35 * M }),
      ),
      balanceSheets: years.map((fiscalYear, i) => balanceSheet({ date: `${fiscalYear}-12-31`, fiscalYear, period: "FY", goodwill: goodwill[i]! * M, totalAssets: 15_000 * M })),
      cashFlowStatements: [],
    },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    ltm: { incomeStatement: null, balanceSheet: null, cashFlowStatement: null },
  };
}

describe("acquisition steps out of the growth history (item 5)", () => {
  it("leaves out the year an acquisition's revenue arrived (S&P Global's 2022, IHS Markit)", () => {
    const financials = history([8_297, 11_181, 12_497, 14_208, 15_336], [3_506, 34_545, 34_850, 34_917, 36_475]);
    const steps = growthSteps(financials);
    expect(steps.map((s) => s.fiscalYear)).toEqual([2022]);
    const defaults = generateSharedOperatingDefaults(financials);
    // Growth over 2022 to 2025's steps: (15,336 ÷ 11,181)^(1/3) − 1 = 11.1%, not the 16.6% across the acquisition.
    expect(defaults.assumptions.revenueGrowth[0]).toBeCloseTo((15_336 / 11_181) ** (1 / 3) - 1, 6);
    expect(defaults.notes.join(" ")).toContain("FY2021 to FY2022, revenue up 35% as goodwill and intangibles rose by 31,039 million");
  });

  it("leaves out the acquired business's first full year too, when it is another step up (TKO's 2024, WWE)", () => {
    const financials = history([1_032, 1_140, 3_225, 4_884, 4_735], [3_386, 3_388, 8_444, 8_442, 8_445]);
    expect(growthSteps(financials).map((s) => [s.fiscalYear, s.kind])).toEqual([[2023, "acquisition"], [2024, "acquisition"]]);
    const defaults = generateSharedOperatingDefaults(financials);
    // FY2021 to FY2022 (+10.5%) and FY2024 to FY2025 (−3.1%): 3.5% a year, not the 30% cap.
    expect(defaults.assumptions.revenueGrowth[0]).toBeCloseTo(Math.sqrt((1_140 / 1_032) * (4_735 / 4_884)) - 1, 6);
    // With the years before a restatement out too, one step is left: too little, so growth starts at 5%.
    const one = generateSharedOperatingDefaults(financials, { restatedFrom: { fiscalYear: 2023, why: "the FY2025 10-K's restatement of FY2023" } });
    expect(one.assumptions.revenueGrowth[0]).toBeCloseTo(0.05, 9);
    expect(one.notes.join(" ")).toContain("only FY2024 to FY2025 is left");
  });

  it("leaves out the steps up to the first year the latest 10-K restated, for a business spun off (DuPont, Qnity)", () => {
    const financials = history([12_566, 13_017, 6_614, 6_719, 6_849], [25_000, 24_000, 16_000, 16_000, 9_000]);
    const restatedFrom = { fiscalYear: 2023, why: "the FY2025 10-K's restatement of FY2023, which does not reach back to the years before it" };
    expect(growthSteps(financials, restatedFrom).map((s) => [s.fiscalYear, s.kind])).toEqual([[2022, "restated"], [2023, "restated"]]);
    const defaults = generateSharedOperatingDefaults(financials, { restatedFrom });
    expect(defaults.assumptions.revenueGrowth[0]).toBeCloseTo(Math.sqrt(6_849 / 6_614) - 1, 6);
    expect(defaults.notes.join(" ")).toContain("FY2021 to FY2022 and FY2022 to FY2023, before the FY2025 10-K's restatement of FY2023");
  });

  it("leaves ordinary growth, and growth with no acquisition behind it, alone", () => {
    expect(growthSteps(history([1_000, 1_200, 1_440, 1_728, 2_074], [100, 100, 100, 100, 100]))).toEqual([]);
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
