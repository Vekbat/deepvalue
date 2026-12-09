import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { creditRatingFor, defaultDcfSettings, evaluate, OWN_WEIGHT_HEADROOM, type CostOfCapitalReference } from "@/workspace/model";
import { balanceSheet, cashFlowStatement, incomeStatement, type HistoricalFinancials } from "@/engines/shared/financials";

vi.mock("server-only", () => ({}));
const { loadWorkspace } = await import("@/workspace/load");

/** The fixes from the IB VP's fifth review. */

const open = async (ticker: string) => {
  process.env.DATA_MODE = "demo";
  const loaded = await loadWorkspace(ticker);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const data = loaded.data;
  const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
  return { data, financials, results: evaluate(financials, data.quote, data.defaults) };
};

const M = 1_000_000;

/** Three fiscal years and the last twelve months, each with its own operating income and interest. */
function rated(periods: { ebit: number; interest: number | null; interestIncome?: number }[], debt = 2000): HistoricalFinancials {
  const years = periods.slice(0, -1);
  const ltm = periods.at(-1)!;
  const income = (p: (typeof periods)[number], fiscalYear: number, date: string) =>
    incomeStatement({
      date,
      fiscalYear,
      period: "FY",
      revenue: 1000 * M,
      operatingIncome: p.ebit * M,
      ebitda: (p.ebit + 50) * M,
      interestExpense: p.interest === null ? null : p.interest * M,
      interestIncome: (p.interestIncome ?? 0) * M,
      incomeBeforeTax: (p.ebit - (p.interest ?? 0)) * M,
      weightedAverageSharesOutDiluted: 100 * M,
    });
  const sheet = (date: string, fiscalYear: number) =>
    balanceSheet({ date, fiscalYear, period: "FY", totalDebt: debt * M, cashAndCashEquivalents: 100 * M, longTermDebt: debt * M });
  return {
    symbol: "TEST",
    currency: "USD",
    annual: {
      incomeStatements: years.map((p, i) => income(p, 2023 + i, `${2023 + i}-12-31`)),
      balanceSheets: years.map((_, i) => sheet(`${2023 + i}-12-31`, 2023 + i)),
      cashFlowStatements: years.map((_, i) => cashFlowStatement({ date: `${2023 + i}-12-31`, fiscalYear: 2023 + i, period: "FY" })),
    },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    ltm: { incomeStatement: income(ltm, 2026, "2026-09-30"), balanceSheet: sheet("2026-09-30", 2026), cashFlowStatement: null },
  };
}

describe("the cost of debt (item 1)", () => {
  it("rates the median of three years' interest cover, so one year's charge does not set it (Gilead)", () => {
    // A charge leaves the last twelve months' EBIT below zero; the two fiscal years before cover interest 6x and 10x.
    const financials = rated([{ ebit: 300, interest: 100 }, { ebit: 600, interest: 100 }, { ebit: 1000, interest: 100 }, { ebit: -10, interest: 100 }]);
    const rating = creditRatingFor(financials, { netCash: false, hasDebt: true });
    expect(rating.periods.map((p) => p.label)).toEqual(["the last twelve months", "FY2025", "FY2024"]);
    expect(rating.interestCover).toBeCloseTo(6, 9);
    expect(rating.rating).toBe("A1/A+");
  });

  it("holds the spread at B3/B−'s, the weakest single B, however low the cover", () => {
    const rating = creditRatingFor(rated([{ ebit: 10, interest: 100 }, { ebit: 5, interest: 100 }, { ebit: -50, interest: 100 }, { ebit: 0, interest: 100 }]), { netCash: false, hasDebt: true });
    expect(rating.rating).toBe("B3/B-");
    expect(rating.spread).toBeCloseTo(0.0509, 12);
    expect(rating.cappedFrom).toBe("D2/D");
  });

  it("passes over a year whose interest the filings do not give, for an older one (Genuine Parts' twelve months)", () => {
    const rating = creditRatingFor(rated([{ ebit: 2000, interest: 100 }, { ebit: 1500, interest: 100 }, { ebit: 300, interest: 100 }, { ebit: 300, interest: null }]), { netCash: false, hasDebt: true });
    expect(rating.periods.map((p) => p.label)).toEqual(["FY2025", "FY2024", "FY2023"]);
    expect(rating.interestCover).toBeCloseTo(15, 9);
  });

  it("rates a company holding net cash on EBIT plus interest income once that income covers its interest (CrowdStrike)", () => {
    const rating = creditRatingFor(rated([{ ebit: -100, interest: 25, interestIncome: 200 }, { ebit: -250, interest: 25, interestIncome: 190 }, { ebit: -70, interest: 25, interestIncome: 180 }, { ebit: -70, interest: 25, interestIncome: 180 }]), { netCash: true, hasDebt: true });
    // (−70 + 180) ÷ 25 = 4.4x; (−250 + 190) ÷ 25 negative; (−100 + 200) ÷ 25 = 4.0x: a median of 4.4x.
    expect(rating.interestCover).toBeCloseTo(4.4, 9);
    expect(rating.rating).toBe("A2/A");
  });

  it("feeds the rating into the starting cost of debt, and so into the cost of equity's floor", () => {
    const reference: CostOfCapitalReference = { riskFreeRate: 0.04, equityRiskPremium: 0.05, industryBeta: 1, industryDebtToEquity: 0.3 };
    const settings = defaultDcfSettings(rated([{ ebit: 300, interest: 100 }, { ebit: 600, interest: 100 }, { ebit: 1000, interest: 100 }, { ebit: -10, interest: 100 }]), null, reference);
    expect(settings.preTaxCostOfDebt).toBeCloseTo(0.04 + 0.007, 12);
    expect(settings.creditRating?.periods).toHaveLength(3);
  });

  it("opens Gilead, Viatris, Global Payments, Mosaic, Boeing and Take-Two with a discount rate in a sane range", async () => {
    for (const ticker of ["GILD", "VTRS", "GPN", "MOS", "BA", "TTWO", "CRWD", "MRNA"]) {
      const { data, results } = await open(ticker);
      expect(data.defaults.dcf.preTaxCostOfDebt, ticker).toBeLessThanOrEqual(data.defaults.dcf.riskFreeRate + 0.0509 + 1e-9);
      expect(results.dcf.base.wacc.wacc, ticker).toBeLessThan(0.13);
    }
    const gilead = await open("GILD");
    expect(gilead.results.dcf.base.wacc.wacc).toBeLessThan(0.09);
    expect(gilead.data.defaults.dcf.creditRating?.periods?.[0]?.cover).toBeLessThan(0);
  });
});

describe("the target debt weight (item 8)", () => {
  it("holds the peers' median at the company's own debt weight plus fifteen points (PayPal, CF Industries)", async () => {
    for (const ticker of ["PYPL", "CF"]) {
      const { data } = await open(ticker);
      const dcf = data.defaults.dcf;
      expect(dcf.capitalBasis).toBe("peers");
      const own = Number(/Its own debt is ([\d.]+)%/.exec(dcf.debtWeightBasis ?? "")?.[1]) / 100;
      expect(dcf.debtWeight, ticker).toBeCloseTo(own + OWN_WEIGHT_HEADROOM, 2);
      expect(dcf.debtWeightBasis).toContain("plus 15 points");
    }
  });
});
