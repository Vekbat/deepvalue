import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { addOilAndGasProperties, derived, settleRestructuring, type Lines } from "@/data/mapping/build";
import { loadSnapshot } from "@/data/providers/demo";
import { adjustedFinancials, chargesOutsideOperatingIncome, defaultEbitdaAdjustments } from "@/workspace/adjustments";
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

describe("one-off add-backs counted once, and only where operating income bore them (item 2)", () => {
  const reported = (value: number, tag: string) => ({ value, source: { kind: "reported" as const, taxonomy: "us-gaap", tag, filing: 0, start: "2025-01-01", end: "2025-12-31" } });

  it("adds back the larger of a restructuring tag that includes impairments and the impairment line, not their sum", () => {
    const lines: Lines = { restructuringCharges: reported(2898 * M, "RestructuringCostsAndAssetImpairmentCharges"), impairmentCharges: reported(1750 * M, "GoodwillAndIntangibleAssetImpairment") };
    settleRestructuring(lines);
    expect(lines.restructuringCharges!.value + lines.impairmentCharges!.value).toBe(2898 * M);
    expect(lines.restructuringCharges!.source.kind).toBe("derived");
    // The impairment the larger: restructuring keeps nothing.
    const larger: Lines = { restructuringCharges: reported(408 * M, "RestructuringCostsAndAssetImpairmentCharges"), impairmentCharges: reported(408 * M, "GoodwillAndIntangibleAssetImpairment") };
    settleRestructuring(larger);
    expect(larger.restructuringCharges!.value).toBe(0);
    // Twelve months worked out from the tag's filings name it in the formula.
    const ltm: Lines = { restructuringCharges: derived(2921 * M, "Fiscal year to 2026-05-31 plus year-to-date to 2026-08-30 less year-to-date to 2025-08-24 (RestructuringCostsAndAssetImpairmentCharges)"), impairmentCharges: derived(1750 * M, "Fiscal year to 2026-05-31 (GoodwillAndIntangibleAssetImpairment)") };
    settleRestructuring(ltm);
    expect(ltm.restructuringCharges!.value).toBe(1171 * M);
    // A restructuring tag of its own adds to the impairment as before.
    const apart: Lines = { restructuringCharges: reported(30 * M, "RestructuringCharges"), impairmentCharges: reported(80 * M, "AssetImpairmentCharges") };
    settleRestructuring(apart);
    expect(apart.restructuringCharges!.value).toBe(30 * M);
  });

  it("holds General Mills' fiscal 2026, Disney's fiscal 2024 and Lululemon's fiscal 2022 add-backs to the larger figure", async () => {
    const year = async (ticker: string, fiscalYear: number) => {
      const income = toHistoricalFinancials((await loadSnapshot(ticker)).financials).annual.incomeStatements.find((s) => s.fiscalYear === fiscalYear)!;
      return (income.restructuringCharges ?? 0) + (income.impairmentCharges ?? 0);
    };
    expect(await year("GIS", 2026)).toBeCloseTo(2898 * M, -6);
    expect(await year("DIS", 2024)).toBeCloseTo(3595 * M, -6);
    expect(await year("LULU", 2022)).toBeCloseTo(408 * M, -6);
  });

  it("reads Disney's operating income from its consolidated statement, not the segment total (featured)", async () => {
    const income = toHistoricalFinancials((await loadSnapshot("DIS")).financials).annual.incomeStatements;
    // 10-K filed 2024-11-14: revenues 91,361m − costs and expenses 79,447m − restructuring and impairment 3,595m.
    expect(income.find((s) => s.fiscalYear === 2024)!.operatingIncome).toBeCloseTo(8319 * M, -6);
    const { data, financials } = await open("DIS");
    // Fiscal 2026: 15,041m of operating income + 5,605m of D&A + the larger one-off, 1,456m: 22,102m.
    expect((financials.ltm.incomeStatement!.ebitda ?? 0) / M).toBeCloseTo(22102, 0);
    expect(data.defaults.ebitdaAdjustments.restructuring + data.defaults.ebitdaAdjustments.impairment).toBeCloseTo(1456, 0);
  });

  it("leaves out a charge a quarter's operating income did not bear (Trimble's 562m goodwill impairment, a non-operating line)", async () => {
    const filed = toHistoricalFinancials((await loadSnapshot("TRMB")).financials);
    const outside = chargesOutsideOperatingIncome(filed);
    expect(outside.map((q) => q.date)).toEqual(["2026-07-03"]);
    expect(outside[0]!.impairment).toBeGreaterThan(500 * M);
    const adjustments = defaultEbitdaAdjustments(filed);
    expect(adjustments.impairment).toBeLessThan(50);
    expect(adjustments.outsideOperatingIncome?.[0]?.date).toBe("2026-07-03");
    // A quarter whose charge sits inside operating income is not touched: the margin as filed carries it.
    const quarters = [0.2, 0.21, 0.19, 0.2, -0.3].map((margin, i) =>
      incomeStatement({ date: `2026-0${i + 1}-28`, fiscalYear: 2026, period: "Q1", revenue: 1000 * M, operatingIncome: margin * 1000 * M, impairmentCharges: i === 4 ? 500 * M : null }),
    );
    expect(chargesOutsideOperatingIncome({ ...filed, quarterly: { incomeStatements: quarters, balanceSheets: [], cashFlowStatements: [] } })).toEqual([]);
  });
});

describe("EOG's capital expenditure (item 4)", () => {
  it("adds oil and gas property additions to other property, plant and equipment", () => {
    const outflow = (value: number, tag: string) => ({ value: -value, source: { kind: "reported" as const, taxonomy: "us-gaap", tag, filing: 0, start: "2025-01-01", end: "2025-12-31" } });
    const lines: Lines = { capitalExpenditure: outflow(479 * M, "PaymentsToAcquireOtherPropertyPlantAndEquipment"), _oilAndGasPropertyAdditions: outflow(6115 * M, "PaymentsToAcquireOilAndGasPropertyAndEquipment") };
    addOilAndGasProperties(lines);
    expect(lines.capitalExpenditure!.value).toBe(-6594 * M);
    // A company whose capex is the main line keeps it.
    const main: Lines = { capitalExpenditure: outflow(900 * M, "PaymentsToAcquirePropertyPlantAndEquipment"), _oilAndGasPropertyAdditions: outflow(100 * M, "PaymentsToAcquireOilAndGasPropertyAndEquipment") };
    addOilAndGasProperties(main);
    expect(main.capitalExpenditure!.value).toBe(-900 * M);
  });

  it("opens EOG on its full capital spending", async () => {
    const cashFlows = toHistoricalFinancials((await loadSnapshot("EOG")).financials).annual.cashFlowStatements;
    // 10-K filed 2026-02-24: 6,115m + 479m in 2025.
    expect(Math.abs(cashFlows.find((s) => s.fiscalYear === 2025)!.capitalExpenditure!)).toBeCloseTo(6594 * M, -6);
  });
});
