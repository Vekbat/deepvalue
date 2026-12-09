import { describe, expect, it, vi } from "vitest";
import { calculateDCF, type DCFAssumptions } from "@/engines/dcf";
import { generateSharedOperatingDefaults } from "@/engines/shared/defaults";
import {
  balanceSheet,
  cashFlowStatement,
  emptyStatementSet,
  incomeStatement,
  type HistoricalFinancials,
} from "@/engines/shared/financials";
import { ebitdaMarginForYear } from "@/engines/shared/projections";
import { NO_ADJUSTMENTS } from "@/workspace/adjustments";
import { exchangeableUnitsPerShare, MINORITY_PE_CAP, minorityClaim, shareCount } from "@/workspace/capital";
import { amortizationShareOfDa, defaultDcfSettings, type CostOfCapitalReference } from "@/workspace/model";
import { dcfCases, largeCapHistoricals } from "../fixtures/dcf";

// The loader is server-only; its note rules are pure and run here on plain statements.
vi.mock("server-only", () => ({}));
const { methodNotes, NEGATIVE_EBITDA_NOTE, UTILITY_NOTE } = await import("@/workspace/load");

/**
 * The changes from the third banker review: minorities at a capped P/E and Up-C
 * units in the share count, the cost of debt no dearer than equity, terminal
 * reinvestment of depreciation only, the latest margin for a company that has
 * just turned profitable, and the notes on where a DCF fits poorly.
 */

const M = 1_000_000;
const fy = (fiscalYear: number) => ({ date: `${fiscalYear}-12-31`, period: "FY", fiscalYear }) as const;

type Income = Parameters<typeof incomeStatement>[0];
type Sheet = Parameters<typeof balanceSheet>[0];
type CashFlow = Parameters<typeof cashFlowStatement>[0];

function company(years: { income: Partial<Income>; sheet?: Partial<Sheet>; cashFlow?: Partial<CashFlow> }[]): HistoricalFinancials {
  const first = 2026 - years.length;
  return {
    symbol: "TEST",
    currency: "USD",
    annual: {
      incomeStatements: years.map((y, i) => incomeStatement({ ...fy(first + i), ...y.income })),
      balanceSheets: years.map((y, i) => balanceSheet({ ...fy(first + i), ...y.sheet })),
      cashFlowStatements: years.map((y, i) => cashFlowStatement({ ...fy(first + i), ...y.cashFlow })),
    },
    quarterly: emptyStatementSet(),
    ltm: { incomeStatement: null, balanceSheet: null, cashFlowStatement: null },
  };
}

describe("noncontrolling interests", () => {
  it("are capitalised at no more than 25x, however thin the parent's own profit (Live Nation, CrowdStrike)", () => {
    // Market cap 2,000 on parent profit of 10 is 200x; minorities earning 20 would be worth 4,000 at that.
    const financials = company([{ income: { revenue: 1000 * M, netIncome: 10 * M, minorityShareOfProfit: 20 * M }, sheet: { minorityInterest: 200 * M } }]);
    const claim = minorityClaim(financials, 2000 * M);
    expect(claim.priceEarnings).toBe(MINORITY_PE_CAP);
    expect(claim.value).toBeCloseTo(20 * M * MINORITY_PE_CAP, 3);
    expect(claim.basis).toContain("200.0x");
  });

  it("keep the company's own P/E when it is below the cap", () => {
    const financials = company([{ income: { revenue: 1000 * M, netIncome: 100 * M, minorityShareOfProfit: 10 * M }, sheet: { minorityInterest: 100 * M } }]);
    expect(minorityClaim(financials, 2000 * M).value).toBeCloseTo(200 * M, 3);
  });

  describe("in an Up-C, whose minority holders own units exchangeable for shares (TKO)", () => {
    // The annual diluted count, 194 million, counts 113 million units on top of 81 million Class A shares.
    const upC = (): HistoricalFinancials => {
      const financials = company([
        {
          income: { revenue: 4000 * M, netIncome: 195 * M, minorityShareOfProfit: 351 * M, weightedAverageSharesOut: 81 * M, weightedAverageSharesOutDiluted: 194 * M },
          sheet: { minorityInterest: 4900 * M },
        },
      ]);
      // The latest quarter's diluted count leaves the units out.
      financials.ltm.incomeStatement = incomeStatement({
        date: "2026-09-30",
        period: "LTM",
        fiscalYear: 2026,
        revenue: 4500 * M,
        netIncome: 287 * M,
        minorityShareOfProfit: 545 * M,
        weightedAverageSharesOut: 73 * M,
        weightedAverageSharesOutDiluted: 74 * M,
      });
      return financials;
    };

    it("are found from the annual diluted count", () => {
      expect(exchangeableUnitsPerShare(upC())).toBeCloseTo(194 / 81 - 1, 9);
      // A company with ordinary dilution and minorities is not one.
      const ordinary = company([{ income: { revenue: 1000 * M, netIncome: 100 * M, minorityShareOfProfit: 40 * M, weightedAverageSharesOut: 100 * M, weightedAverageSharesOutDiluted: 103 * M } }]);
      expect(exchangeableUnitsPerShare(ordinary)).toBeNull();
    });

    it("are folded into the diluted shares, and not taken off again as a claim", () => {
      const count = shareCount(upC(), 211);
      const units = 73 * M * (194 / 81 - 1);
      expect(count.exchangeableUnits).toBeCloseTo(units, -3);
      expect(count.shares).toBeCloseTo(74 * M + units, -3);
      expect(count.basis).toContain("Up-C");
      const claim = minorityClaim(upC(), 211 * count.shares);
      expect(claim.value).toBe(0);
      expect(claim.shareOfProfit).toBe(0);
      expect(claim.basis).toContain("counted in the diluted shares");
    });
  });
});

const reference: CostOfCapitalReference = { riskFreeRate: 0.04, equityRiskPremium: 0.05, industryBeta: 1, industryDebtToEquity: 0.3, industryUnleveredBeta: 0.9, industryTaxRate: 0.21 };
const quote = { ticker: "TEST", price: 50, marketCap: null, yearHigh: null, yearLow: null, asOf: "2026-12-07", source: "test" };

describe("the cost of debt", () => {
  it("is the rated cost, and the cost of equity is held at least two points above it (Charter, Martin Marietta)", () => {
    const financials = company([
      { income: { revenue: 1000 * M, operatingIncome: 20 * M, interestExpense: 100 * M, weightedAverageSharesOutDiluted: 100 * M }, sheet: { totalDebt: 2000 * M, cashAndCashEquivalents: 100 * M } },
    ]);
    const settings = defaultDcfSettings(financials, quote, reference);
    expect(settings.creditRating?.interestCover).toBeCloseTo(0.2, 9);
    // Junk: 0.2x earns C2/C, but the spread is held at the weakest single B's (B3/B−, 5.09%), not capped at the cost
    // of equity; the cost of equity is held at least two points above it.
    expect(settings.creditRating?.cappedFrom).toBe("C2/C");
    expect(settings.creditRating?.rating).toBe("B3/B-");
    expect(settings.preTaxCostOfDebt).toBeCloseTo(reference.riskFreeRate + 0.0509, 12);
    expect(settings.costOfEquityFloorSpread).toBe(0.02);
  });

  it("is the rated cost when that is below the cost of equity", () => {
    const financials = company([
      { income: { revenue: 1000 * M, operatingIncome: 300 * M, interestExpense: 20 * M, weightedAverageSharesOutDiluted: 100 * M }, sheet: { totalDebt: 500 * M, cashAndCashEquivalents: 100 * M } },
    ]);
    const settings = defaultDcfSettings(financials, quote, reference);
    expect(settings.preTaxCostOfDebt).toBeLessThan(reference.riskFreeRate + settings.beta * reference.equityRiskPremium);
    expect(settings.creditRating?.cappedAtEquity).toBeUndefined();
  });
});

describe("the normalised final year", () => {
  const base: DCFAssumptions = { ...dcfCases.find((c) => c.name === "large-cap-base")!.assumptions, terminalValueMethod: "perpetuity", normaliseTerminalYear: true };

  it("reinvests depreciation, not the amortization of acquired intangibles (AMD, Marvell, Viatris)", () => {
    const all = calculateDCF(largeCapHistoricals, { ...base, terminalAmortizationShare: 0 });
    const half = calculateDCF(largeCapHistoricals, { ...base, terminalAmortizationShare: 0.5 });
    const last = half.projectedFinancials.at(-1)!;
    const g = base.terminalGrowthRate;
    // Half of D&A is amortization, which the final year adds back and does not spend again.
    expect(half.terminalValue.perpetuityGrowthTV! - all.terminalValue.perpetuityGrowthTV!).toBeCloseTo((last.da * 0.5 * (1 + g)) / (half.wacc.wacc - g), 3);
    // The explicit years are untouched.
    expect(half.sumPVUFCFs).toBeCloseTo(all.sumPVUFCFs, 9);
  });

  it("reads the amortization share of D&A from the latest fiscal year, and zero when it is not stated", () => {
    const financials = company([
      { income: { revenue: 1000 * M, amortizationOfIntangibles: 300 * M }, cashFlow: { depreciationAndAmortization: 400 * M } },
    ]);
    expect(amortizationShareOfDa(financials)).toBeCloseTo(0.75, 9);
    expect(defaultDcfSettings(financials, null, reference).terminalAmortizationShare).toBeCloseTo(0.75, 9);
    const unstated = company([{ income: { revenue: 1000 * M }, cashFlow: { depreciationAndAmortization: 400 * M } }]);
    expect(amortizationShareOfDa(unstated)).toBe(0);
  });
});

describe("the starting margin of a company that has just turned profitable", () => {
  const year = (operatingMargin: number) => ({
    income: { revenue: 1000 * M, costOfRevenue: 400 * M, operatingIncome: operatingMargin * 1000 * M },
    cashFlow: { depreciationAndAmortization: 50 * M, capitalExpenditure: -60 * M },
  });

  it("is the latest year's when the average of losses and the latest profit is negative (Reddit, Albemarle)", () => {
    const { assumptions, notes } = generateSharedOperatingDefaults(company([year(-0.4), year(-0.2), year(0.15)]));
    // EBITDA margin: 15% operating margin plus 5% D&A.
    expect(ebitdaMarginForYear(assumptions, 0)).toBeCloseTo(0.2, 9);
    expect(assumptions.capexPercent[0]).toBeCloseTo(0.06, 9);
    expect(notes.some((note) => note.startsWith("Margins are the latest year's"))).toBe(true);
  });

  it("is the latest year's when the average is under a quarter of it", () => {
    const { assumptions } = generateSharedOperatingDefaults(company([year(-0.2), year(-0.02), year(0.25)]));
    // Average EBITDA margin 6%, latest 30%.
    expect(ebitdaMarginForYear(assumptions, 0)).toBeCloseTo(0.3, 9);
  });

  it("stays the average for every other company, the latest year higher or lower", () => {
    for (const margins of [[0.1, 0.12, 0.2], [0.2, 0.15, 0.1], [-0.2, -0.15, -0.1]]) {
      const { assumptions, notes } = generateSharedOperatingDefaults(company(margins.map(year)));
      const average = margins.reduce((a, b) => a + b, 0) / margins.length + 0.05;
      expect(ebitdaMarginForYear(assumptions, 0)).toBeCloseTo(average, 9);
      expect(notes.some((note) => note.startsWith("Margins are the latest year's"))).toBe(false);
    }
  });
});

describe("notes on where a DCF fits poorly", () => {
  const profitable = company([{ income: { revenue: 1000 * M, ebitda: 200 * M } }]);
  const lossMaking = company([{ income: { revenue: 1000 * M, ebitda: -50 * M } }]);

  it("tell a utility's user to read the comparables", () => {
    expect(methodNotes(profitable, "Utilities", NO_ADJUSTMENTS)).toEqual([UTILITY_NOTE]);
    expect(methodNotes(profitable, "Industrials", NO_ADJUSTMENTS)).toEqual([]);
    expect(methodNotes(profitable, null, NO_ADJUSTMENTS)).toEqual([]);
  });

  it("say a DCF says little while the last twelve months' EBITDA is negative", () => {
    expect(methodNotes(lossMaking, "Health Care", NO_ADJUSTMENTS)).toEqual([NEGATIVE_EBITDA_NOTE]);
    expect(methodNotes(lossMaking, "Utilities", NO_ADJUSTMENTS)).toEqual([UTILITY_NOTE, NEGATIVE_EBITDA_NOTE]);
  });
});
