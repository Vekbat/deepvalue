import { describe, expect, it } from "vitest";
import {
  balanceSheet,
  cashFlowStatement,
  emptyStatementSet,
  incomeStatement,
  type HistoricalFinancials,
} from "@/engines/shared/financials";
import { exchangeableUnitsPerShare, MINORITY_PE_CAP, minorityClaim, shareCount } from "@/workspace/capital";
import { defaultDcfSettings, type CostOfCapitalReference } from "@/workspace/model";

/**
 * The changes from the third banker review: minorities at a capped P/E and Up-C
 * units in the share count, and the cost of debt no dearer than equity.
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
    const financials = company([{ income: { revenue: 1000 * M, netIncome: 10 * M, minorityShareOfProfit: 20 * M }, sheet: { minorityInterest: 50 * M } }]);
    const claim = minorityClaim(financials, 2000 * M);
    expect(claim.priceEarnings).toBe(MINORITY_PE_CAP);
    expect(claim.value).toBeCloseTo(20 * M * MINORITY_PE_CAP, 3);
    expect(claim.basis).toContain("200.0x");
  });

  it("keep the company's own P/E when it is below the cap", () => {
    const financials = company([{ income: { revenue: 1000 * M, netIncome: 100 * M, minorityShareOfProfit: 10 * M }, sheet: { minorityInterest: 50 * M } }]);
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
  it("is never above the cost of equity, though a year of thin operating profit rates the company junk (Martin Marietta, Charter)", () => {
    const financials = company([
      { income: { revenue: 1000 * M, operatingIncome: 20 * M, interestExpense: 100 * M, weightedAverageSharesOutDiluted: 100 * M }, sheet: { totalDebt: 2000 * M, cashAndCashEquivalents: 100 * M } },
    ]);
    const settings = defaultDcfSettings(financials, quote, reference);
    const costOfEquity = reference.riskFreeRate + settings.beta * reference.equityRiskPremium;
    expect(settings.creditRating?.interestCover).toBeCloseTo(0.2, 9);
    expect(settings.preTaxCostOfDebt).toBeCloseTo(costOfEquity, 12);
    expect(settings.creditRating?.cappedAtEquity).toBe(true);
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
