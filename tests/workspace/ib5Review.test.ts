import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { differentLens, inputChecks, outputChecks, startingValueChecks } from "@/data/universe/checks";
import { generateSharedOperatingDefaults, upsideOneOff } from "@/engines/shared/defaults";
import { headlineLens, lowerFirst } from "@/workspace/lens";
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

  it("rates a company holding more cash than debt no lower than Baa2/BBB, whatever a dip in its EBIT says (CoStar)", () => {
    const rating = creditRatingFor(rated([{ ebit: 400, interest: 30 }, { ebit: 5, interest: 27 }, { ebit: -70, interest: 19 }, { ebit: 210, interest: 29 }]), { netCash: true, hasDebt: true });
    // 7.2x, −3.7x and 0.19x: a median of 0.19x, D2/D on the table.
    expect(rating.rating).toBe("Baa2/BBB");
    expect(rating.cappedFrom).toBe("D2/D");
  });

  it("carries an older year's interest into the three recent years when none of them gives any (Apple, News Corp)", () => {
    // Interest only in an older year: the three years rated are still the latest three, each against that interest.
    const rating = creditRatingFor(rated([{ ebit: -1100, interest: 2 }, { ebit: -40, interest: null }, { ebit: 720, interest: null }, { ebit: 900, interest: null }]), { netCash: false, hasDebt: true });
    expect(rating.periods.map((p) => p.label.split(",")[0])).toEqual(["the last twelve months", "FY2025", "FY2024"]);
    expect(rating.periods.every((p) => /against FY\d{4}'s interest/.test(p.label))).toBe(true);
    expect(rating.interestCover).toBeCloseTo(360, 6);
    // A large interest bill in the older year rates the recent years on it, not as if there were none.
    const heavy = creditRatingFor(rated([{ ebit: 500, interest: 400 }, { ebit: 600, interest: null }, { ebit: 700, interest: null }, { ebit: 800, interest: null }]), { netCash: false, hasDebt: true });
    expect(heavy.interestCover).toBeCloseTo(700 / 400, 6);
    expect(heavy.rating).not.toBe("Aaa/AAA");
  });

  it("rates a company whose filings give no interest in any year as one with none to pay", () => {
    const rating = creditRatingFor(rated([{ ebit: 700, interest: null }, { ebit: 800, interest: null }, { ebit: 900, interest: null }]), { netCash: false, hasDebt: true });
    expect(rating.rating).toBe("Aaa/AAA");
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
    // Moderna holds more cash than debt: rated no lower than Baa2/BBB despite its losses.
    const moderna = await open("MRNA");
    expect(moderna.data.defaults.dcf.creditRating).toMatchObject({ rating: "Baa2/BBB", heldForCash: true });
    // Gilead's twelve months lost money on paper through 12.7bn of acquired in-process R&D, the price of assets bought.
    // It buys some every year (939m to 4,663m in 2021 to 2025), so the 1,024m median stays in EBITDA and the rest is
    // added back.
    const gilead = await open("GILD");
    expect(gilead.results.dcf.base.wacc.wacc).toBeLessThan(0.09);
    expect(gilead.data.defaults.ebitdaAdjustments.acquiredResearch).toBeCloseTo(12707 - 1024, 0);
    expect(gilead.data.defaults.ebitdaAdjustments.recurring?.acquiredResearch).toMatchObject({ median: 1024, booked: 5 });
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
    // Fiscal 2026: 15,041m of operating income + 5,605m of D&A + the larger one-off, 1,456m: 22,102m. Its 1,012m of
    // impairments come back in full (never EBITDA), and its 444m of restructuring too: few of its years booked half a
    // percent of revenue, so it does not recur under the one-off rule.
    expect((financials.ltm.incomeStatement!.ebitda ?? 0) / M).toBeCloseTo(22102, 0);
    expect(data.defaults.ebitdaAdjustments.impairment).toBeCloseTo(1012, 0);
    expect(data.defaults.ebitdaAdjustments.restructuring).toBeCloseTo(444, 0);
    expect(data.defaults.ebitdaAdjustments.recurring).toBeUndefined();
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

/** Five fiscal years at a steady margin, eight quarters, and twelve months whose margin a quarter lifts. */
function spiking(quarterMargins: number[], ltmMargin: number): HistoricalFinancials {
  const years = [2021, 2022, 2023, 2024, 2025].map((fiscalYear) =>
    incomeStatement({ date: `${fiscalYear}-12-31`, fiscalYear, period: "FY", revenue: 4000 * M, operatingIncome: 1200 * M, ebitda: 1300 * M, depreciationAndAmortization: 100 * M }),
  );
  const ends = ["2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];
  const quarters = ends.map((date, i) => {
    const margin = quarterMargins[i] ?? 0.325;
    return incomeStatement({ date, fiscalYear: 2026, period: "Q1", revenue: 1000 * M, operatingIncome: (margin - 0.025) * 1000 * M, ebitda: margin * 1000 * M });
  });
  return {
    symbol: "TEST",
    currency: "USD",
    annual: { incomeStatements: years, balanceSheets: [], cashFlowStatements: [] },
    quarterly: { incomeStatements: quarters, balanceSheets: [], cashFlowStatements: [] },
    ltm: {
      incomeStatement: incomeStatement({ date: "2026-09-30", fiscalYear: 2026, period: "LTM", revenue: 4000 * M, operatingIncome: (ltmMargin - 0.025) * 4000 * M, ebitda: ltmMargin * 4000 * M, depreciationAndAmortization: 100 * M }),
      balanceSheet: null,
      cashFlowStatement: null,
    },
  };
}

describe("an upside one-off in the starting margin (item 3)", () => {
  it("keeps a twelve months lifted by one quarter's gain out of the starting margin, and flags it for review", () => {
    // 32.5% a year; the latest quarter at 120% lifts the twelve months to 54%.
    const financials = spiking([0.325, 0.325, 0.325, 0.325, 0.325, 0.325, 0.325, 1.2], 0.54);
    const found = upsideOneOff(financials)!;
    expect(found.label).toBe("the last twelve months");
    expect(found.quarter?.date).toBe("2026-09-30");
    const defaults = generateSharedOperatingDefaults(financials);
    const review = defaults.fieldNotes.find((note) => note.review);
    expect(review?.review).toContain("one-off gain");
    expect(startingValueChecks(defaults.fieldNotes).map((c) => c.code)).toEqual(["marginSpike"]);
    // The projection starts from the fiscal years' margin, not the 54%.
    expect(defaults.assumptions.cogsPercent[0]! + defaults.assumptions.sgaPercent[0]! + defaults.assumptions.otherOpexPercent[0]!).toBeGreaterThan(0.6);
  });

  it("leaves a step that persists alone: the quarters share it, or the latest fiscal year does", () => {
    // Each of the last four quarters at 45%: the business has moved up.
    expect(upsideOneOff(spiking([0.325, 0.325, 0.325, 0.325, 0.45, 0.45, 0.45, 0.45], 0.45))).toBeNull();
    // A margin only a little above the median is not one.
    expect(upsideOneOff(spiking([0.325, 0.325, 0.325, 0.325, 0.325, 0.325, 0.325, 0.5], 0.37))).toBeNull();
  });

  it("keeps Yum! Brands' third-quarter gain out of its starting margin", async () => {
    const { data, results } = await open("YUM");
    // Since the sixth review the quarter's 1,683m gain is read from the filings as a gain on selling a business and taken
    // out of the twelve months (src/data/mapping/lineItems.ts; on earlier data, the quarter's operating income above the
    // other quarters' median margin was taken off as a one-off, src/workspace/adjustments.ts), so the margin starts
    // clean and the starting-margin check has nothing left to flag.
    const adjustments = data.defaults.ebitdaAdjustments;
    expect(adjustments.disposalGains - adjustments.other).toBeGreaterThan(1500);
    expect(startingValueChecks(data.fieldNotes)).toEqual([]);
    // Year one near FY2025's EBITDA (2,754m), not the twelve months' 4,581m.
    expect(results.dcf.base.projectedFinancials[0]!.ebitda).toBeLessThan(3500);
  });
});

describe("capex below depreciation at a capital-heavy business (item 4)", () => {
  it("flags three years of capex under a quarter of depreciation, where D&A and net property are heavy", () => {
    const years = [2023, 2024, 2025];
    const financials = {
      annual: {
        incomeStatements: years.map((fiscalYear) => ({ fiscalYear, date: `${fiscalYear}-12-31`, revenue: 20000 * M })),
        cashFlowStatements: years.map((fiscalYear) => ({ fiscalYear, date: `${fiscalYear}-12-31`, depreciationAndAmortization: 4000 * M, capitalExpenditure: -500 * M })),
        balanceSheets: years.map((fiscalYear) => ({ fiscalYear, date: `${fiscalYear}-12-31`, propertyPlantEquipmentNet: 30000 * M })),
      },
      ltm: { incomeStatement: null, cashFlowStatement: null },
    };
    const found = inputChecks(financials).find((c) => c.code === "capexBelowDepreciation");
    expect(found?.reason).toContain("13% of depreciation");
    // A software company's D&A is its acquired intangibles: light property, no flag.
    const light = { ...financials, annual: { ...financials.annual, balanceSheets: years.map((fiscalYear) => ({ fiscalYear, date: `${fiscalYear}-12-31`, propertyPlantEquipmentNet: 1000 * M })) } };
    expect(inputChecks(light).some((c) => c.code === "capexBelowDepreciation")).toBe(false);
  });
});

describe("CVS Health on the managed care treatment (item 5)", () => {
  it("opens on a different lens, P/E-led, with Aetna's investments not counted as cash", async () => {
    expect(differentLens({ ticker: "CVS", group: "Health Care Services", gicsSector: "Health Care" })).toMatch(/owns a managed care insurer/);
    const { data } = await open("CVS");
    expect(data.defaults.investmentsAsCash).toBe(false);
    expect(data.lens?.managedCare).toBe(true);
    expect(headlineLens(data.lens, { ltmEbitda: 1, terminalShare: 0.5 }).multiple).toBe("priceEarnings");
  });
});

describe("the forecast's growth (item 6)", () => {
  it("flags Diamondback, whose year-five EBITDA is more than twice its twelve months', naming the drivers", async () => {
    const { data, results } = await open("FANG");
    const found = outputChecks({ results, quote: data.quote }).find((c) => c.code === "forecastGrowth");
    expect(found?.reason).toMatch(/^The forecast's year-5 EBITDA of .* is 2\.\dx the last twelve months'.*revenue grows.*EBITDA margin moves/);
  });

  it("leaves Gilead alone: its forecast starts at its fiscal years' level, its twelve months carrying a one-off charge", async () => {
    const { data, results } = await open("GILD");
    expect(outputChecks({ results, quote: data.quote }).some((c) => c.code === "forecastGrowth")).toBe(false);
  });
});

describe("the reasons (item 7)", () => {
  it("names Lennar's driver and Martin Marietta's debt", async () => {
    const lennar = await open("LEN");
    const reasons = outputChecks({ results: lennar.results, quote: lennar.data.quote });
    expect(reasons[0]!.reason).toMatch(/EBITDA margin moves from/);
    expect(reasons.find((c) => c.code === "dcfToPrice")?.driver).toBeDefined();
    const mlm = await open("MLM");
    const found = outputChecks({ results: mlm.results, quote: mlm.data.quote, acquisitionSinceYearEnd: true }).find((c) => c.code === "dcfToPrice")!;
    expect(found.driver).toBe("claims");
    expect(found.reason).toMatch(/net debt of 12\.\dbn is \d\.\dx the last twelve months' EBITDA.*acquisition/);
  });

  it("keeps an abbreviation's capitals when a reason runs on after a colon", () => {
    expect(lowerFirst("EBITDA is negative in every projected year.")).toBe("EBITDA is negative in every projected year.");
    expect(lowerFirst("The default DCF is 0.2x.")).toBe("the default DCF is 0.2x.");
    expect(headlineLens({ utility: false, managedCare: false, review: "EBITDA is negative in every projected year." }, { ltmEbitda: 1, terminalShare: 0.5 }).reason).toContain("under review: EBITDA is negative");
  });

  it("never offers the discount rate as a finding without what drives it", async () => {
    for (const ticker of ["GILD", "VTRS", "MOS", "BA", "TTWO", "BAX"]) {
      const { data, results } = await open(ticker);
      for (const check of outputChecks({ results, quote: data.quote })) {
        if (check.driver === "discountRate") expect(check.reason, ticker).toMatch(/discount rate is [\d.]+%, /);
      }
    }
  });
});
