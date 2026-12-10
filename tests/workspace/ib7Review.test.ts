import { describe, expect, it } from "vitest";
import { effectiveTaxRate, generateSharedOperatingDefaults, operatingWorkingCapital, STATUTORY_TAX_RATE } from "@/engines/shared/defaults";
import { balanceSheet, incomeStatement, type HistoricalFinancials } from "@/engines/shared/financials";
import { insurancePortfolio } from "@/workspace/lens";
import { creditRatingFor, LOW_LEVERAGE, netDebtAsValued } from "@/workspace/model";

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

  it("leaves one year above 35% out even when the average is not above it (Cummins, Qualcomm)", () => {
    const rate = effectiveTaxRate(taxed([{ pretax: 1000, tax: 213 }, { pretax: 1000, tax: 226 }, { pretax: 1000, tax: 483 }, { pretax: 1000, tax: 170 }, { pretax: 1000, tax: 254 }]));
    // The clean years within the last five, latest three: 22.6%, 17.0% and 25.4%.
    expect(rate.rate).toBeCloseTo((0.226 + 0.17 + 0.254) / 3, 9);
    expect(rate.distorted?.average).toBeCloseTo((0.483 + 0.17 + 0.254) / 3, 9);
  });

  it("leaves an average of 35% or less as it was when no year is above it", () => {
    const rate = effectiveTaxRate(taxed([{ pretax: 1000, tax: 213 }, { pretax: 1000, tax: 226 }, { pretax: 1000, tax: 340 }, { pretax: 1000, tax: 170 }, { pretax: 1000, tax: 254 }]));
    expect(rate.rate).toBeCloseTo((0.34 + 0.17 + 0.254) / 3, 9);
    expect(rate.distorted).toBeUndefined();
  });
});

/** Three fiscal years with DuPont's revenue and balance sheets: FY2023 as first filed with Qnity, FY2024 with it held for sale. */
function separated(): HistoricalFinancials {
  const sheets = [
    { fiscalYear: 2023, current: 7_514, cash: 2_392, liabilities: 3_098, debt: 0, held: 0, heldLiabilities: 0 },
    { fiscalYear: 2024, current: 20_775, cash: 1_792, liabilities: 5_496, debt: 1_848, held: 16_380, heldLiabilities: 1_731 },
    { fiscalYear: 2025, current: 5_575, cash: 715, liabilities: 2_305, debt: 60, held: 1_856, heldLiabilities: 314 },
  ];
  const revenue = [6_614, 6_719, 6_849];
  return {
    symbol: "TEST",
    currency: "USD",
    annual: {
      incomeStatements: sheets.map((s, i) =>
        incomeStatement({ date: `${s.fiscalYear}-12-31`, fiscalYear: s.fiscalYear, period: "FY", revenue: revenue[i]! * M, operatingIncome: revenue[i]! * 0.1 * M, ebitda: revenue[i]! * 0.18 * M }),
      ),
      balanceSheets: sheets.map((s) =>
        balanceSheet({
          date: `${s.fiscalYear}-12-31`,
          fiscalYear: s.fiscalYear,
          period: "FY",
          totalCurrentAssets: s.current * M,
          cashAndCashEquivalents: s.cash * M,
          totalCurrentLiabilities: s.liabilities * M,
          shortTermDebt: s.debt * M,
          assetsHeldForSale: s.held * M,
          liabilitiesHeldForSale: s.heldLiabilities * M,
        }),
      ),
      cashFlowStatements: [],
    },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    ltm: { incomeStatement: null, balanceSheet: null, cashFlowStatement: null },
  };
}

describe("working capital after a separation (item 2)", () => {
  it("leaves a business held for sale out of working capital", () => {
    const sheet = separated().annual.balanceSheets[1]!;
    // 20,775 − 1,792 − 16,380 less (5,496 − 1,848 − 1,731): 686m, not 15,335m.
    expect(operatingWorkingCapital(sheet)! / M).toBeCloseTo(686, 6);
  });

  it("leaves the years before the latest 10-K's restated balance sheets out of the average (DuPont's FY2023)", () => {
    const restatedFrom = { fiscalYear: 2023, why: "the FY2025 10-K's restatement of FY2023" };
    const defaults = generateSharedOperatingDefaults(separated(), { restatedFrom });
    const fy2024 = 686 / 6_719;
    const fy2025 = (5_575 - 715 - 1_856 - (2_305 - 60 - 314)) / 6_849;
    expect(defaults.assumptions.nwcPercent[0]).toBeCloseTo((fy2024 + fy2025) / 2, 9);
    expect(defaults.notes.join(" ")).toContain("Operating working capital is averaged over FY2024 and FY2025, leaving out FY2023");
    // Without the restatement every year counts, as before (FY2023's as first filed).
    const fy2023 = (7_514 - 2_392 - 3_098) / 6_614;
    expect(generateSharedOperatingDefaults(separated()).assumptions.nwcPercent[0]).toBeCloseTo((fy2023 + fy2024 + fy2025) / 3, 9);
  });
});

describe("investments held against insurance reserves (item 3)", () => {
  it("treats long-term investments as an insurance portfolio where the reserves are at least half of them (GE Aerospace)", () => {
    expect(insurancePortfolio({ longTermInvestments: 35_949 * M, insuranceReserves: 34_123 * M })).toEqual({ investments: 35_949 * M, reserves: 34_123 * M });
    // A self-insurance reserve beside a company's own securities is not.
    expect(insurancePortfolio({ longTermInvestments: 5_000 * M, insuranceReserves: 850 * M })).toBeNull();
    expect(insurancePortfolio({ longTermInvestments: 0, insuranceReserves: 850 * M })).toBeNull();
    expect(insurancePortfolio({ longTermInvestments: 5_000 * M, insuranceReserves: null })).toBeNull();
  });

  it("gives the Overview the net debt the DCF's bridge takes off, with its arithmetic", () => {
    const financials: HistoricalFinancials = {
      symbol: "TEST",
      currency: "USD",
      annual: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
      quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
      ltm: {
        incomeStatement: null,
        balanceSheet: balanceSheet({ date: "2026-09-30", fiscalYear: 2026, period: "LTM", totalDebt: 19_326 * M, cashAndCashEquivalents: 8_764 * M, longTermInvestments: 35_949 * M }),
        cashFlowStatement: null,
      },
    };
    const dcf = { netDebt: 10_562, otherAdjustments: 35_949 };
    // Left in the business: debt less cash, 10,562, as the bridge has it.
    const left = netDebtAsValued(financials, { investmentsAsCash: false, dcf });
    expect(left.value).toBe(10_562);
    expect(left.terms?.map((t) => t.label)).toEqual(["Total debt", "Cash and short-term investments"]);
    expect(left.formula).toContain("long-term investments are not counted as cash");
    // Counted as cash: (25,387), and the tape nets them too.
    const counted = netDebtAsValued(financials, { investmentsAsCash: true, dcf });
    expect(counted.value).toBe(10_562 - 35_949);
    expect(counted.terms?.map((t) => t.label)).toEqual(["Total debt", "Cash and short-term investments", "Long-term investments"]);
    // An edited figure has no arithmetic from the balance sheet behind it.
    expect(netDebtAsValued(financials, { investmentsAsCash: false, dcf: { ...dcf, netDebt: 9_000 } }).terms).toBeUndefined();
  });
});
