import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import type { MarketQuote } from "@/data/providers/types";
import {
  applyCase,
  baseRevenue,
  caseMarginStep,
  generateSharedOperatingDefaults,
  operatingWorkingCapital,
} from "@/engines/shared/defaults";
import {
  balanceSheet,
  cashFlowStatement,
  emptyStatementSet,
  incomeStatement,
  type HistoricalFinancials,
} from "@/engines/shared/financials";
import { ebitdaMarginForYear } from "@/engines/shared/projections";
import { CAPTIVE_LBO_REASON, isConsolidatedCaptive } from "@/workspace/lens";
import {
  defaultInputs,
  entryEnterpriseValue,
  entryFigures,
  evaluate,
  quoteInUse,
  SPONSOR_RETURN_BAND,
  sponsorPrice,
  transactionFor,
  tooLargeForBuyout,
  type CostOfCapitalReference,
  type WorkspaceInputs,
} from "@/workspace/model";

const M = 1_000_000;
const reference: CostOfCapitalReference = {
  riskFreeRate: 0.05,
  equityRiskPremium: 0.0423,
  industryBeta: 1.1,
  industryDebtToEquity: 0.25,
};

const fy = (fiscalYear: number) => ({ date: `${fiscalYear}-12-31`, period: "FY", fiscalYear }) as const;

/** Three years of a company whose every ratio is easy to check by hand. */
function company(): HistoricalFinancials {
  const years = [
    { year: 2023, revenue: 800, receivables: 150, payables: 80 },
    { year: 2024, revenue: 900, receivables: 170, payables: 90 },
    { year: 2025, revenue: 1000, receivables: 190, payables: 100 },
  ];
  return {
    symbol: "TEST",
    currency: "USD",
    annual: {
      incomeStatements: years.map(({ year, revenue }) =>
        incomeStatement({
          ...fy(year),
          revenue: revenue * M,
          costOfRevenue: revenue * 0.6 * M,
          grossProfit: revenue * 0.4 * M,
          sellingGeneralAndAdministrativeExpenses: revenue * 0.15 * M,
          researchAndDevelopmentExpenses: revenue * 0.05 * M,
          operatingIncome: revenue * 0.2 * M,
          ebitda: revenue * 0.24 * M,
          interestExpense: 12 * M,
          incomeBeforeTax: revenue * 0.18 * M,
          incomeTaxExpense: revenue * 0.045 * M,
          netIncome: revenue * 0.135 * M,
          weightedAverageSharesOutDiluted: 50 * M,
        }),
      ),
      balanceSheets: years.map(({ year, receivables, payables }) =>
        balanceSheet({
          ...fy(year),
          cashAndCashEquivalents: 60 * M,
          propertyPlantEquipmentNet: 300 * M,
          totalCurrentAssets: (60 + receivables) * M,
          accountsReceivable: receivables * M,
          accountsPayable: payables * M,
          shortTermDebt: 20 * M,
          totalCurrentLiabilities: (payables + 20) * M,
          totalDebt: 200 * M,
          netDebt: 140 * M,
          minorityInterest: 5 * M,
        }),
      ),
      cashFlowStatements: years.map(({ year, revenue }) =>
        cashFlowStatement({
          ...fy(year),
          depreciationAndAmortization: revenue * 0.04 * M,
          stockBasedCompensation: revenue * 0.012 * M,
          capitalExpenditure: -revenue * 0.05 * M,
        }),
      ),
    },
    quarterly: emptyStatementSet(),
    ltm: { incomeStatement: null, balanceSheet: null, cashFlowStatement: null },
  };
}

const quote: MarketQuote = {
  ticker: "TEST",
  price: 40,
  marketCap: 2_000 * M,
  yearHigh: 46,
  yearLow: 31,
  asOf: "2026-12-07",
  source: "test",
};

describe("default operating assumptions", () => {
  const { assumptions, notes } = generateSharedOperatingDefaults(company());

  it("reproduce the historical operating margin instead of counting D&A and SBC twice", () => {
    // Reported: 60% + 15% + 5% of revenue in costs, 20% operating margin, of which
    // 4 points are D&A and 1.2 points are SBC already inside those cost lines.
    const ebitdaMargin = ebitdaMarginForYear(assumptions, 0);
    expect(ebitdaMargin).toBeCloseTo(0.24, 12);
    expect(ebitdaMargin - assumptions.daPercent[0]!).toBeCloseTo(0.2, 12);
  });

  it("scale each cost line by the overlap it carried", () => {
    // Costs before D&A and SBC: 80% − 4% − 1.2% = 74.8%, shared out 60 : 15 : 5.
    expect(assumptions.cogsPercent[0]).toBeCloseTo(0.6 * (0.748 / 0.8), 12);
    expect(assumptions.sgaPercent[0]).toBeCloseTo(0.15 * (0.748 / 0.8), 12);
    expect(assumptions.rndPercent[0]).toBeCloseTo(0.05 * (0.748 / 0.8), 12);
    expect(assumptions.otherOpexPercent[0]).toBeCloseTo(0, 12);
    expect(assumptions.sbcPercent[0]).toBeCloseTo(0.012, 12);
    expect(assumptions.daPercent[0]).toBeCloseTo(0.04, 12);
    expect(assumptions.capexPercent[0]).toBeCloseTo(0.05, 12);
  });

  it("taper growth from the historical rate to 3%", () => {
    // 800 to 1,000 over two years is 11.8% a year.
    expect(assumptions.revenueGrowth[0]).toBeCloseTo(Math.sqrt(1000 / 800) - 1, 12);
    expect(assumptions.revenueGrowth.at(-1)).toBeCloseTo(0.03, 12);
    expect(assumptions.revenueGrowth).toHaveLength(5);
    assumptions.revenueGrowth.forEach((rate, i, all) => i > 0 && expect(rate).toBeLessThan(all[i - 1]!));
  });

  it("measure working capital as a share of revenue, averaged over the last three years", () => {
    // Working capital ex cash and debt: 70, 80, 90, on revenue of 800, 900, 1,000.
    expect(operatingWorkingCapital(company().annual.balanceSheets[0])).toBe(70 * M);
    expect(assumptions.nwcPercent[0]).toBeCloseTo((70 / 800 + 80 / 900 + 90 / 1000) / 3, 12);
  });

  it("use the effective tax rate", () => {
    expect(assumptions.taxRate).toBeCloseTo(0.25, 12);
  });

  it("need no notes when the history is complete", () => {
    expect(notes).toEqual([]);
  });

  it("put unexplained operating costs in 'other' when cost of revenue is not reported", () => {
    const financials = company();
    financials.annual.incomeStatements = financials.annual.incomeStatements.map((s) => ({
      ...s,
      costOfRevenue: null,
      grossProfit: null,
    }));
    const result = generateSharedOperatingDefaults(financials).assumptions;
    expect(result.cogsPercent[0]).toBe(0);
    expect(result.otherOpexPercent[0]).toBeCloseTo(0.6 * (0.748 / 0.8), 12);
    // The margin is unchanged: it is anchored on operating income, not on the lines.
    expect(ebitdaMarginForYear(result, 0)).toBeCloseTo(0.24, 12);
  });

  it("cap runaway historical growth and say so", () => {
    const financials = company();
    financials.annual.incomeStatements[0] = { ...financials.annual.incomeStatements[0]!, revenue: 100 * M };
    const result = generateSharedOperatingDefaults(financials);
    expect(result.assumptions.revenueGrowth[0]).toBe(0.3);
    expect(result.notes.some((note) => note.includes("capped at 30%"))).toBe(true);
  });

  it("say what was assumed when the history cannot supply it", () => {
    const financials = company();
    financials.annual.balanceSheets = [];
    financials.annual.incomeStatements = financials.annual.incomeStatements.map((s) => ({
      ...s,
      incomeBeforeTax: -1,
    }));
    const result = generateSharedOperatingDefaults(financials);
    expect(result.assumptions.nwcPercent[0]).toBe(0);
    expect(result.assumptions.taxRate).toBe(0.21);
    expect(result.notes.join(" ")).toMatch(/Working capital cannot be measured/);
    expect(result.notes.join(" ")).toMatch(/21% is assumed/);
  });

  it("stretch to a longer horizon", () => {
    const result = generateSharedOperatingDefaults(company(), { projectionYears: 10 }).assumptions;
    expect(result.revenueGrowth).toHaveLength(10);
    expect(result.cogsPercent).toHaveLength(10);
  });
});

describe("cases", () => {
  const base = generateSharedOperatingDefaults(company()).assumptions;

  it("move growth by two points and margin by two points, in opposite directions", () => {
    const upside = applyCase(base, "upside");
    const downside = applyCase(base, "downside");
    base.revenueGrowth.forEach((growth, i) => {
      expect(upside.revenueGrowth[i]).toBeCloseTo(growth + 0.02, 12);
      expect(downside.revenueGrowth[i]).toBeCloseTo(growth - 0.02, 12);
    });
    expect(ebitdaMarginForYear(upside, 0)).toBeCloseTo(ebitdaMarginForYear(base, 0) + 0.02, 12);
    expect(ebitdaMarginForYear(downside, 0)).toBeCloseTo(ebitdaMarginForYear(base, 0) - 0.02, 12);
  });

  it("move a thin margin in proportion, not by a full two points", () => {
    // A 5% EBITDA margin: 15% of it is three quarters of a point.
    // 100% − 5% margin − 1.2% stock-based compensation leaves 93.8% for the cost lines.
    const thin = { ...base, cogsPercent: base.cogsPercent.map(() => 0.938 - base.sgaPercent[0]! - base.rndPercent[0]!) };
    expect(ebitdaMarginForYear(thin, 0)).toBeCloseTo(0.05, 12);
    expect(caseMarginStep(thin)).toBeCloseTo(0.0075, 12);
    expect(ebitdaMarginForYear(applyCase(thin, "downside"), 0)).toBeCloseTo(0.0425, 12);
    expect(ebitdaMarginForYear(applyCase(thin, "upside"), 0)).toBeCloseTo(0.0575, 12);
    // A healthy margin still moves the full two points.
    expect(caseMarginStep(base)).toBe(0.02);
  });

  it("leave the base case and the original untouched", () => {
    const copy = structuredClone(base);
    expect(applyCase(base, "base")).toBe(base);
    applyCase(base, "upside");
    expect(base).toEqual(copy);
  });
});

describe("workspace defaults", () => {
  it("price the buyout off the share price when there is one", () => {
    const { inputs, notes } = defaultInputs(company(), quote, reference);
    expect(inputs.deal.entryMode).toBe("premium");
    expect(inputs.deal.sharePrice).toBe(40);
    // 40 × 1.3 × 50m shares + 140m net debt + 5m minority claim = 2,745m, on 240m of EBITDA.
    expect(inputs.deal.entryMultiple).toBeCloseTo(2745 / 240, 10);
    // A target structure: with no peers measured, the industry's debt ÷ equity of 0.25, as a share of capital.
    expect(inputs.dcf.debtWeight).toBeCloseTo(0.25 / 1.25, 12);
    expect(inputs.dcf.capitalBasis).toBe("industry");
    expect(notes).toEqual([]);
  });

  it("take the exit multiple from the industry, never the company's own price, and lead with the perpetuity method", () => {
    // Trading at (2,000 + 140) ÷ 240 = 8.9x; the industry trades at 15x.
    const withIndustry = defaultInputs(company(), quote, { ...reference, industryEvToEbitda: 15 }).inputs.dcf;
    expect(withIndustry.exitMultiple).toBe(15);
    expect(withIndustry.terminalValueMethod).toBe("perpetuity");
    expect(withIndustry.normaliseTerminalYear).toBe(true);
    // No industry figure: 12x, with or without a price.
    expect(defaultInputs(company(), quote, reference).inputs.dcf.exitMultiple).toBe(12);
    expect(defaultInputs(company(), null, reference).inputs.dcf.exitMultiple).toBe(12);
  });

  it("relever the industry's unlevered beta at the target debt", () => {
    const relevering = { ...reference, industryUnleveredBeta: 0.8, industryTaxRate: 0.2 };
    // The industry's debt ÷ equity, 0.25, as there are no peers measured.
    expect(defaultInputs(company(), quote, relevering).inputs.dcf.beta).toBeCloseTo(0.8 * (1 + 0.8 * 0.25), 12);
    // The peers' median debt weight when three or more are measured: 30% of capital, debt ÷ equity 3/7.
    const peers = { value: 0.3, median: 0.3, capped: false, peers: [{ ticker: "A", weight: 0.2 }, { ticker: "B", weight: 0.3 }, { ticker: "C", weight: 0.4 }] };
    // At a price where the company's own debt is a quarter of its capital, the peers' 30% is within fifteen points of it.
    const geared = { ...quote, price: 12 };
    const target = defaultInputs(company(), geared, { ...relevering, peerDebtWeight: peers }).inputs.dcf;
    expect(target.capitalBasis).toBe("peers");
    expect(target.debtWeight).toBeCloseTo(0.3, 12);
    expect(target.beta).toBeCloseTo(0.8 * (1 + 0.8 * (0.3 / 0.7)), 12);
    expect(target.debtWeightBasis).toContain("A 20.0%, B 30.0%, C 40.0%");
    // No price: the industry's debt to equity, 0.25.
    expect(defaultInputs(company(), null, relevering).inputs.dcf.beta).toBeCloseTo(0.8 * (1 + 0.8 * 0.25), 12);
    // No unlevered beta to work from: the industry's levered beta as it is.
    expect(defaultInputs(company(), quote, reference).inputs.dcf.beta).toBe(1.1);
  });

  it("value the company at the share price's date, leaving out the part of year one already passed", () => {
    const { dcf } = defaultInputs(company(), quote, reference).inputs;
    // The projection starts at Dec 31, 2025; the price is Dec 7, 2026: 341 days.
    expect(dcf.periodEnd).toBe("2025-12-31");
    expect(dcf.valuationDate).toBe("2026-12-07");
    expect(dcf.stubFraction).toBeCloseTo(Math.round((341 / 365) * 1000) / 1000, 12);
    // No price: valued at the period end, with no stub.
    const unpriced = defaultInputs(company(), null, reference).inputs.dcf;
    expect(unpriced.valuationDate).toBe("2025-12-31");
    expect(unpriced.stubFraction).toBe(0);
  });

  it("fall back to a multiple and the industry's capital structure with no price, and say so", () => {
    const { inputs, notes } = defaultInputs(company(), null, reference);
    expect(inputs.deal.entryMode).toBe("multiple");
    expect(inputs.deal.entryMultiple).toBe(10);
    expect(inputs.dcf.exitMultiple).toBe(12);
    expect(inputs.dcf.debtWeight).toBeCloseTo(0.25 / 1.25, 12);
    expect(notes.some((note) => note.includes("No share price is available"))).toBe(true);
    expect(inputs.dcf.capitalBasis).toBe("industry");
  });

  it("open a company holding net cash with no price at no debt, not the industry's borrowing", () => {
    const cashRich = company();
    cashRich.annual.balanceSheets = cashRich.annual.balanceSheets.map((s) => ({ ...s, cashAndCashEquivalents: 500 * M, netDebt: -300 * M }));
    const relevering = { ...reference, industryUnleveredBeta: 0.8, industryTaxRate: 0.2 };
    const unpriced = defaultInputs(cashRich, null, relevering).inputs.dcf;
    expect(unpriced.capitalBasis).toBe("netCash");
    expect(unpriced.debtWeight).toBe(0);
    expect(unpriced.equityWeight).toBe(1);
    // The industry's business risk, unlevered.
    expect(unpriced.beta).toBeCloseTo(0.8, 12);
    // With a price, a target structure: the industry's, as no peers are measured.
    const priced = defaultInputs(cashRich, quote, relevering).inputs.dcf;
    expect(priced.capitalBasis).toBe("industry");
    expect(priced.debtWeight).toBeCloseTo(0.25 / 1.25, 12);
  });

  it("take the cost of debt from the rating the company's interest cover earns", () => {
    // EBIT 200m on 12m of interest: 16.7x cover, the top grade, 0.40% over the risk-free rate.
    const covered = defaultInputs(company(), quote, reference).inputs.dcf;
    expect(covered.preTaxCostOfDebt).toBeCloseTo(0.05 + 0.004, 12);
    expect(covered.creditRating?.rating).toBe("Aaa/AAA");
    // The median of three years' cover: 13.3x, 15.0x and 16.7x.
    expect(covered.creditRating?.interestCover).toBeCloseTo(180 / 12, 12);
    expect(covered.creditRating?.periods?.map((p) => p.label)).toEqual(["FY2025", "FY2024", "FY2023"]);
    // 100m of interest: 1.6x, 1.8x and 2.0x cover, a median of 1.8x. On 140m of net debt, 0.6 times EBITDA, that is an
    // investment-grade balance sheet: rated no lower than Baa2/BBB.
    const stretched = company();
    stretched.annual.incomeStatements = stretched.annual.incomeStatements.map((s) => ({ ...s, interestExpense: 100 * M }));
    const lowLeverage = defaultInputs(stretched, quote, reference).inputs.dcf;
    expect(lowLeverage.creditRating).toMatchObject({ rating: "Baa2/BBB", cappedFrom: "B1/B+" });
    expect(lowLeverage.creditRating?.leverage).toBeCloseTo(140 / 240, 2);
    // On 840m of net debt, 3.5 times EBITDA, the cover rates it: B1/B+, 2.75% over.
    stretched.annual.balanceSheets = stretched.annual.balanceSheets.map((b) => ({ ...b, totalDebt: 900 * M, netDebt: 840 * M }));
    if (stretched.ltm.balanceSheet) stretched.ltm.balanceSheet = { ...stretched.ltm.balanceSheet, totalDebt: 900 * M, netDebt: 840 * M };
    const rated = defaultInputs(stretched, quote, reference).inputs.dcf;
    expect(rated.creditRating?.rating).toBe("B1/B+");
    expect(rated.preTaxCostOfDebt).toBeCloseTo(0.05 + 0.0275, 12);
    // No interest paid and an operating profit: the top grade.
    const noInterest = company();
    noInterest.annual.incomeStatements = noInterest.annual.incomeStatements.map((s) => ({ ...s, interestExpense: null }));
    expect(defaultInputs(noInterest, quote, reference).inputs.dcf.preTaxCostOfDebt).toBeCloseTo(0.054, 12);
  });

  it("mark a buyout larger than any done so far as for reference only", () => {
    const financials = company();
    const { deal } = defaultInputs(financials, quote, reference).inputs;
    // About 2.7bn of enterprise value: an ordinary buyout.
    expect(tooLargeForBuyout(financials, deal)).toBeNull();
    // 400x EBITDA of 240m is 96bn: beyond any buyout yet.
    const huge = { ...deal, entryMode: "multiple" as const, entryMultiple: 400 };
    expect(tooLargeForBuyout(financials, huge)).toContain("$96 billion");
    // The same size in yen is about $0.6bn: an ordinary buyout again.
    expect(tooLargeForBuyout({ ...financials, currency: "JPY" }, huge)).toBeNull();
  });

  it("state the equity bridge in millions", () => {
    const { dcf } = defaultInputs(company(), quote, reference).inputs;
    expect(dcf).toMatchObject({ netDebt: 140, minorityInterest: 5, preferredEquity: 0, dilutedShares: 50 });
  });
});

describe("the buyout's sources and uses", () => {
  const financials = company();
  const { inputs } = defaultInputs(financials, quote, reference);
  const transaction = transactionFor(inputs.deal, financials);

  it("pay for the equity, the existing debt and the fees", () => {
    const uses = Object.fromEntries(transaction.sourcesAndUses.uses.map((u) => [u.name, u.amount / M]));
    expect(uses["Equity purchase price"]).toBeCloseTo(2600, 6); // 2,740 enterprise value − 140 net debt
    expect(uses["Refinance existing debt"]).toBeCloseTo(200, 6);
    expect(uses["Transaction fees"]).toBeCloseTo(54.8, 6); // 2% of 2,740
  });

  it("fund them with the debt the company can carry and sponsor equity for the rest", () => {
    const sources = Object.fromEntries(transaction.sourcesAndUses.sources.map((s) => [s.name, s.amount / M]));
    // 4 × 8% + 2 × 9% = 50% of EBITDA, exactly 2× cover. After capex, 190 / 120 exceeds 1.5×.
    expect(sources["Term loan B (debt)"]).toBeCloseTo(960, 6); // 4 × 240
    expect(sources["Senior notes (debt)"]).toBeCloseTo(480, 6); // 2 × 240
    // Uses include financing fees of 2.5% of the 1,440 of debt raised.
    expect(sources["Sponsor equity"]).toBeCloseTo(2854.8 + 36 - 1440, 6);
    const total = transaction.sourcesAndUses.sources.reduce((acc, s) => acc + s.amount, 0);
    expect(total).toBeCloseTo(transaction.sourcesAndUses.totalUses, 3);
  });

  it("split the equity with management when there is a rollover", () => {
    const withRollover = transactionFor({ ...inputs.deal, managementRolloverPct: 0.1 }, financials);
    const sources = Object.fromEntries(withRollover.sourcesAndUses.sources.map((s) => [s.name, s.amount / M]));
    expect(sources["Management rollover"]).toBeCloseTo(145.08, 6); // 10% of 1,450.8 of equity
    expect(sources["Sponsor equity"]).toBeCloseTo(1305.72, 6);
  });

  it("size the entry off a multiple when asked to", () => {
    const entry = entryFigures(financials);
    expect(entryEnterpriseValue({ ...inputs.deal, entryMode: "multiple", entryMultiple: 9 }, entry) / M).toBeCloseTo(2160, 6);
  });
});

describe("evaluating a workspace", () => {
  const financials = company();
  const { inputs } = defaultInputs(financials, quote, reference);
  const results = evaluate(financials, quote, inputs);

  it("runs the DCF and the buyout for all three cases", () => {
    for (const valuationCase of ["downside", "base", "upside"] as const) {
      expect(results.dcf[valuationCase].errors).toEqual([]);
      expect(results.dcf[valuationCase].projectedFinancials).toHaveLength(5);
      expect(results.lbo[valuationCase].ok).toBe(true);
    }
  });

  it("projects the first year at the historical operating margin", () => {
    expect(results.dcf.base.projectedFinancials[0]!.ebitMargin).toBeCloseTo(0.2, 10);
  });

  it("orders the cases: upside worth most, downside least", () => {
    expect(results.dcf.upside.impliedSharePrice).toBeGreaterThan(results.dcf.base.impliedSharePrice);
    expect(results.dcf.base.impliedSharePrice).toBeGreaterThan(results.dcf.downside.impliedSharePrice);
    const irr = (c: "downside" | "base" | "upside") => {
      const result = results.lbo[c];
      return result.ok ? result.output.returns.grossIrr! : NaN;
    };
    expect(irr("upside")).toBeGreaterThan(irr("base"));
    expect(irr("base")).toBeGreaterThan(irr("downside"));
  });

  it("gives both models the same revenue, EBITDA and cash flow, year by year", () => {
    const lbo = results.lbo.base;
    if (!lbo.ok) throw new Error(lbo.error);
    results.dcf.base.projectedFinancials.forEach((dcfYear, i) => {
      const lboYear = lbo.output.projectedFinancials.years[i]!;
      expect(lboYear.revenue / M).toBeCloseTo(dcfYear.revenue, 6);
      expect(lboYear.ebitda / M).toBeCloseTo(dcfYear.ebitda, 6);
      expect(lboYear.unleveredFreeCashFlow / M).toBeCloseTo(dcfYear.ufcf, 6);
    });
  });

  it("lets one model override a shared input, and reports that it has", () => {
    const overridden: WorkspaceInputs = {
      ...inputs,
      overrides: { dcf: { capexPercent: [0.08] }, lbo: {} },
    };
    const changed = evaluate(financials, quote, overridden);
    expect(changed.overridden).toEqual({ dcf: ["capexPercent"], lbo: [] });
    expect(changed.dcf.base.projectedFinancials[0]!.capex).toBeGreaterThan(results.dcf.base.projectedFinancials[0]!.capex);
    // The buyout still runs on the shared value.
    const before = results.lbo.base;
    const after = changed.lbo.base;
    if (!before.ok || !after.ok) throw new Error("buyout failed");
    expect(after.output.projectedFinancials.years[0]!.capex).toBe(before.output.projectedFinancials.years[0]!.capex);
  });

  it("works without a price", () => {
    const { inputs: noPriceInputs } = defaultInputs(financials, null, reference);
    const noPrice = evaluate(financials, null, noPriceInputs);
    expect(noPrice.dcf.base.projectedFinancials).toHaveLength(5);
    expect(noPrice.dcf.base.reverseDCF.impliedRevenueCAGR).toBeNull();
    expect(noPrice.lbo.base.ok).toBe(true);
  });

  it("reports a buyout that cannot be computed as an error, not a crash", () => {
    const broken: WorkspaceInputs = {
      ...inputs,
      deal: { ...inputs.deal, tranches: inputs.deal.tranches.map((t) => ({ ...t, multipleOfEbitda: Number.NaN })) },
    };
    expect(() => evaluate(financials, quote, broken)).not.toThrow();
  });
});

describe("every saved company", () => {
  const loaded = new Map<string, HistoricalFinancials>();
  beforeAll(async () => {
    for (const ticker of DEMO_TICKERS) loaded.set(ticker, toHistoricalFinancials((await loadSnapshot(ticker)).financials));
  });

  it.each(DEMO_TICKERS)("%s: defaults start at its last twelve months' margin and end at its three-year average", (ticker) => {
    const financials = loaded.get(ticker)!;
    const { assumptions, notes } = generateSharedOperatingDefaults(financials);
    const recent = financials.annual.incomeStatements.slice(-3);
    const cashFlows = new Map(financials.annual.cashFlowStatements.map((s) => [s.fiscalYear, s]));
    // The final year: the average of (operating income + D&A) / revenue over the last three years.
    const expected =
      recent.reduce((acc, s) => {
        const da = cashFlows.get(s.fiscalYear)?.depreciationAndAmortization ?? s.depreciationAndAmortization ?? 0;
        return acc + (s.operatingIncome! + da) / s.revenue!;
      }, 0) / recent.length;
    const last = assumptions.projectionYears - 1;
    expect(ebitdaMarginForYear(assumptions, last)).toBeCloseTo(expected, 9);
    // The first year: the last twelve months', when they run past the latest fiscal year.
    const ltm = financials.ltm.incomeStatement;
    const fiscal = recent.at(-1)!;
    if (ltm && ltm.date > fiscal.date && notes.some((note) => note.startsWith("Margins start at the last twelve months'"))) {
      const da = financials.ltm.cashFlowStatement?.depreciationAndAmortization ?? ltm.depreciationAndAmortization ?? 0;
      expect(ebitdaMarginForYear(assumptions, 0)).toBeCloseTo((ltm.operatingIncome! + da) / ltm.revenue!, 9);
    } else {
      expect(ebitdaMarginForYear(assumptions, 0)).toBeCloseTo(expected, 9);
    }
  });

  it.each(DEMO_TICKERS)("%s: both models run for every case and agree on the projections", (ticker) => {
    const financials = loaded.get(ticker)!;
    const { inputs } = defaultInputs(financials, null, reference);
    const results = evaluate(financials, null, inputs);
    expect(baseRevenue(financials)).toBeGreaterThan(0);

    for (const valuationCase of ["downside", "base", "upside"] as const) {
      const dcf = results.dcf[valuationCase];
      const lbo = results.lbo[valuationCase];
      expect(dcf.errors, `${ticker} ${valuationCase}`).toEqual([]);
      // A captive finance company's buyout is not modelled, and says why.
      if (isConsolidatedCaptive(ticker)) {
        expect(lbo.ok).toBe(false);
        continue;
      }
      expect(lbo.ok, `${ticker} ${valuationCase}`).toBe(true);
      if (!lbo.ok) continue;
      dcf.projectedFinancials.forEach((dcfYear, i) => {
        const lboYear = lbo.output.projectedFinancials.years[i]!;
        expect(Math.abs(lboYear.revenue / M - dcfYear.revenue)).toBeLessThan(Math.abs(dcfYear.revenue) * 1e-9);
        expect(Math.abs(lboYear.ebitda / M - dcfYear.ebitda)).toBeLessThan(Math.abs(dcfYear.revenue) * 1e-9);
      });
    }
    expect(results.dcf.upside.enterpriseValue).toBeGreaterThan(results.dcf.downside.enterpriseValue);
  });
});

describe("what a sponsor could pay", () => {
  const financials = company();
  const { inputs } = defaultInputs(financials, quote, reference);
  const entry = entryFigures(financials);
  const price = sponsorPrice(financials, inputs);

  /** The base-case return of a buyout priced at this value per share. */
  const returnAt = (perShare: number): number => {
    const enterpriseValue = perShare * entry.dilutedShares + entry.netDebt;
    const priced: WorkspaceInputs = {
      ...inputs,
      deal: { ...inputs.deal, entryMode: "multiple", entryMultiple: enterpriseValue / entry.ltmEbitda },
    };
    const result = evaluate(financials, quote, priced).lbo.base;
    if (!result.ok) throw new Error(result.error);
    return result.output.returns.grossIrr!;
  };

  it("is the price at which the buyout earns exactly the target return", () => {
    expect(price.reason).toBeNull();
    const atMinimum = returnAt(price.atMinimumReturn!);
    const atDemanding = returnAt(price.atDemandingReturn!);
    // The answer is a price that can be paid: it earns the target, and by no more than a rounding.
    expect(atMinimum).toBeGreaterThanOrEqual(SPONSOR_RETURN_BAND.minimum);
    expect(atMinimum).toBeLessThan(SPONSOR_RETURN_BAND.minimum + 0.002);
    expect(atDemanding).toBeGreaterThanOrEqual(SPONSOR_RETURN_BAND.demanding);
    expect(atDemanding).toBeLessThan(SPONSOR_RETURN_BAND.demanding + 0.002);
  });

  it("is lower for the more demanding return", () => {
    expect(price.atDemandingReturn!).toBeLessThan(price.atMinimumReturn!);
  });

  it("rises from the downside case to the upside", () => {
    const results = evaluate(financials, quote, inputs).sponsorPrice;
    expect(results.downside.atMinimumReturn!).toBeLessThan(results.base.atMinimumReturn!);
    expect(results.base.atMinimumReturn!).toBeLessThan(results.upside.atMinimumReturn!);
  });

  it("falls when the exit multiple is cut", () => {
    const cheaperExit = sponsorPrice(financials, { ...inputs, deal: { ...inputs.deal, exitMultiple: inputs.deal.exitMultiple - 2 } });
    expect(cheaperExit.atMinimumReturn!).toBeLessThan(price.atMinimumReturn!);
  });

  it("does not depend on how the offer itself is priced", () => {
    const repriced = sponsorPrice(financials, { ...inputs, deal: { ...inputs.deal, premiumPct: 0.6 } });
    // The exit multiple is an input of its own, so the answer moves only if that does.
    expect(repriced.atMinimumReturn!).toBeCloseTo(price.atMinimumReturn!, 9);
  });

  it("says why when there is no EBITDA to size a buyout on", () => {
    const lossMaking = company();
    for (const statement of lossMaking.annual.incomeStatements) statement.ebitda = -1 * M;
    const result = sponsorPrice(lossMaking, inputs);
    expect(result.atMinimumReturn).toBeNull();
    expect(result.reason).toContain("EBITDA");
  });
});

describe("the share price in use", () => {
  const { inputs } = defaultInputs(company(), null, reference);

  it("is the market quote when there is one, whatever was typed", () => {
    expect(quoteInUse(quote, { ...inputs, sharePrice: 55 }, "TEST")).toBe(quote);
  });

  it("is the typed price when there is no quote, marked as entered by hand", () => {
    const typed = quoteInUse(null, { ...inputs, sharePrice: 55 }, "TEST")!;
    expect(typed).toMatchObject({ ticker: "TEST", price: 55, manual: true, yearLow: null, yearHigh: null });
  });

  it("is nothing when neither exists", () => {
    expect(quoteInUse(null, inputs, "TEST")).toBeNull();
    expect(quoteInUse(null, { ...inputs, sharePrice: 0 }, "TEST")).toBeNull();
  });

  it("lets the DCF be compared with a typed price", () => {
    const financials = company();
    const typed = quoteInUse(null, { ...inputs, sharePrice: 40 }, "TEST");
    const results = evaluate(financials, typed, inputs);
    expect(results.dcf.base.reverseDCF.impliedRevenueCAGR).not.toBeNull();
  });
});

describe("every saved company: what a sponsor could pay", () => {
  const loaded = new Map<string, HistoricalFinancials>();
  beforeAll(async () => {
    for (const ticker of DEMO_TICKERS) loaded.set(ticker, toHistoricalFinancials((await loadSnapshot(ticker)).financials));
  });

  it.each(DEMO_TICKERS)("%s: a positive range, in dollars a share", (ticker) => {
    const financials = loaded.get(ticker)!;
    const { inputs } = defaultInputs(financials, null, reference);
    const price = sponsorPrice(financials, inputs);
    if (isConsolidatedCaptive(ticker)) {
      expect(price.reason).toBe(CAPTIVE_LBO_REASON);
      return;
    }
    expect(price.reason, ticker).toBeNull();
    expect(price.atDemandingReturn!, ticker).toBeGreaterThan(0);
    expect(price.atDemandingReturn!, ticker).toBeLessThanOrEqual(price.atMinimumReturn!);
    // A share price, not a share count gone wrong.
    expect(price.atMinimumReturn!, ticker).toBeLessThan(10_000);
  });
});
