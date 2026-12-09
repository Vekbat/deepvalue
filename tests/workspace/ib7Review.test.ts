import { describe, expect, it } from "vitest";
import { effectiveTaxRate, STATUTORY_TAX_RATE } from "@/engines/shared/defaults";
import { incomeStatement, type HistoricalFinancials } from "@/engines/shared/financials";
import { creditRatingFor, LOW_LEVERAGE } from "@/workspace/model";

/** The fixes from the IB VP's seventh review, on made-up figures; the companies he named are checked on saved data in ib7Data.test.ts. */

const M = 1_000_000;

/** Three periods' EBIT, EBITDA and interest, oldest first: two fiscal years and the last twelve months. */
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

describe("the rating floor on the latest period and on leverage (item 1)", () => {
  // DuPont: interest of 366m and 313m on 7.2bn of debt before the Qnity spin-off, 182m on 3.1bn after it.
  const dupont = rated([{ ebit: 466, ebitda: 1_101, interest: 366 }, { ebit: 527, ebitda: 1_174, interest: 313 }, { ebit: 890, ebitda: 1_513, interest: 182 }]);

  it("rates a company whose last twelve months' EBITDA covers interest more than four times no lower than Baa2/BBB (DuPont)", () => {
    // The median EBITDA cover is 3.75x, but the twelve months' 8.3x is on the debt as it stands now.
    const rating = creditRatingFor(dupont, { netCash: false, hasDebt: true });
    expect(rating.rating).toBe("Baa2/BBB");
    expect(rating.cappedFrom).toBe("B2/B");
    expect(rating.ebitdaCover).toBeCloseTo(8.31, 2);
    expect(rating.ebitdaCoverPeriod).toBe("the last twelve months");
  });

  it("keeps a single-B rating when neither the median nor the latest EBITDA cover is above four times", () => {
    const rating = creditRatingFor(rated([{ ebit: 466, ebitda: 1_101, interest: 366 }, { ebit: 527, ebitda: 1_174, interest: 313 }, { ebit: 600, ebitda: 900, interest: 245 }]), { netCash: false, hasDebt: true });
    expect(rating.rating).toBe("B2/B");
    expect(rating.ebitdaCover).toBeUndefined();
  });

  it("rates a company whose net debt is under 2.5 times EBITDA no lower than Baa2/BBB, whatever its interest cover", () => {
    const weak = rated([{ ebit: 300, ebitda: 900, interest: 300 }, { ebit: 350, ebitda: 950, interest: 300 }, { ebit: 400, ebitda: 1_000, interest: 300 }]);
    const low = creditRatingFor(weak, { netCash: false, hasDebt: true, netDebtToEbitda: 2.2 });
    expect(low.rating).toBe("Baa2/BBB");
    expect(low.leverage).toBe(2.2);
    // At 2.5 times or more, or with no EBITDA to measure it on, the cover rates it as before.
    expect(creditRatingFor(weak, { netCash: false, hasDebt: true, netDebtToEbitda: LOW_LEVERAGE }).rating).toBe("B3/B-");
    expect(creditRatingFor(weak, { netCash: false, hasDebt: true, netDebtToEbitda: null }).rating).toBe("B3/B-");
  });

  it("names the median when it, not the latest period, is above four times", () => {
    const rating = creditRatingFor(rated([{ ebit: 331, ebitda: 3_224, interest: 550 }, { ebit: 274, ebitda: 3_072, interest: 471 }, { ebit: 26, ebitda: 2_838, interest: 473 }]), { netCash: false, hasDebt: true, netDebtToEbitda: 2 });
    expect(rating.ebitdaCover).toBeCloseTo(6.0, 1);
    expect(rating.ebitdaCoverPeriod).toBeUndefined();
    expect(rating.leverage).toBeUndefined();
  });
});

/** Five fiscal years' pre-tax income and tax, oldest first. */
function taxed(years: { pretax: number; tax: number }[]): HistoricalFinancials {
  return {
    symbol: "TEST",
    currency: "USD",
    annual: {
      incomeStatements: years.map((y, i) =>
        incomeStatement({ date: `${2021 + i}-12-31`, fiscalYear: 2021 + i, period: "FY", revenue: 10_000 * M, incomeBeforeTax: y.pretax * M, incomeTaxExpense: y.tax * M }),
      ),
      balanceSheets: [],
      cashFlowStatements: [],
    },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    ltm: { incomeStatement: null, balanceSheet: null, cashFlowStatement: null },
  };
}

describe("a distorted tax rate (item 2)", () => {
  it("normalises on the clean years, not a 35% cap (General Mills: 102% in its latest year)", () => {
    const rate = effectiveTaxRate(taxed([{ pretax: 1000, tax: 183 }, { pretax: 1000, tax: 195 }, { pretax: 1000, tax: 196 }, { pretax: 1000, tax: 202 }, { pretax: 1000, tax: 1022 }]));
    expect(rate.rate).toBeCloseTo((0.195 + 0.196 + 0.202) / 3, 9);
    expect(rate.distorted?.average).toBeCloseTo((0.196 + 0.202 + 1.022) / 3, 9);
    expect(rate.distorted?.clean.map((y) => y.fiscalYear)).toEqual([2022, 2023, 2024]);
  });

  it("falls back to a statutory-style 25% when fewer than two of the last five years are clean (Viatris)", () => {
    const rate = effectiveTaxRate(taxed([{ pretax: -100, tax: 10 }, { pretax: 1000, tax: 261 }, { pretax: 1000, tax: 730 }, { pretax: -500, tax: 30 }, { pretax: -200, tax: 50 }]));
    expect(rate.rate).toBe(STATUTORY_TAX_RATE);
    expect(rate.distorted?.clean).toHaveLength(1);
  });

  it("leaves an average of 35% or less as it was, a year above it included", () => {
    const rate = effectiveTaxRate(taxed([{ pretax: 1000, tax: 213 }, { pretax: 1000, tax: 226 }, { pretax: 1000, tax: 483 }, { pretax: 1000, tax: 170 }, { pretax: 1000, tax: 254 }]));
    expect(rate.rate).toBeCloseTo((0.483 + 0.17 + 0.254) / 3, 9);
    expect(rate.distorted).toBeUndefined();
  });
});
