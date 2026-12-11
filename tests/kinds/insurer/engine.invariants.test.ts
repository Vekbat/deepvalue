// The insurer engine's invariants (plan section 8) and a sensitivity grid that moves the right way on every axis. The
// equity engine's own invariants (excess return against the dividend discount, the fade, the grid) are tested with
// the bank (tests/kinds/bank); here they are asserted again through the insurer spec on Progressive's lines, beside
// the pieces only an insurer adds: the capital rule and the underwriting figures.

import { describe, expect, it } from "vitest";
import type { MarketQuote } from "@/data/providers/types";
import {
  equityPerBase,
  insurerCapitalPosition,
  insurerCapitalRule,
  statedRatio,
  underwritingSummary,
  underwritingYear,
  type UnderwritingPeriodInput,
} from "@/engines/equity/insurer";
import { insurerSpec, type InsurerResults, type InsurerSettings } from "@/workspace/kinds/insurer";
import type { KindContext } from "@/workspace/kinds/types";
import { pgrCompany } from "./engineFixture";

const M = 1e6;
const context: KindContext = {
  ticker: "PGR",
  group: "Property & Casualty Insurance",
  deals: [],
  reference: { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423, peerBeta: 0.8, peerBetaBasis: "Illustrative beta for the test", peers: [], peerFigures: {} },
};
const quote: MarketQuote = { ticker: "PGR", price: 240, marketCap: null, yearLow: 200, yearHigh: 290, asOf: "2026-12-10", source: "Illustrative" };
const company = pgrCompany();
const defaults = insurerSpec.defaults(company, quote, context);
const evaluate = (change: Partial<InsurerSettings> = {}): InsurerResults => insurerSpec.evaluate(company, quote, { ...defaults.settings, ...change }, context);
const value = (change: Partial<InsurerSettings> = {}): number => {
  const er = evaluate(change).excessReturn;
  if (!er.ok) throw new Error(er.reason);
  return er.equityValue;
};
const EQUITY = 30_323 * M;

describe("plan section 8 invariants, through the insurer spec", () => {
  it("values the insurer at its book when the return on equity equals the cost of equity, whatever the capital", () => {
    const r = defaults.settings.costOfEquity;
    for (const addExcessCapital of [true, false]) {
      for (const capitalTarget of [2.2, 2.77, 3.5]) {
        expect(value({ startingReturn: r, terminalReturn: r, addExcessCapital, capitalTarget }) / EQUITY).toBeCloseTo(1, 12);
      }
    }
  });

  it("gives the Gordon formula on the dividend discount at a constant return and growth", () => {
    const r = defaults.settings.costOfEquity;
    const g = 0.025;
    for (const roe of [0.06, 0.12, 0.25]) {
      const results = evaluate({ startingReturn: roe, terminalReturn: roe });
      const er = results.excessReturn;
      if (!er.ok) throw new Error(er.reason);
      // Book the premiums need pays (ROE − g) × B0, growing at g; the excess above it is paid at face today.
      const gordon = ((roe - g) * results.inputs!.book) / (r - g) + results.capital.excessAdded;
      expect(er.dividendDiscount.equityValue / gordon).toBeCloseTo(1, 12);
      expect(er.equityValue / gordon).toBeCloseTo(1, 12);
    }
  });

  it("agrees with the dividend discount on the same forecast at the defaults", () => {
    const er = evaluate().excessReturn;
    if (!er.ok) throw new Error(er.reason);
    expect(er.dividendDiscount.equityValue / er.equityValue).toBeCloseTo(1, 12);
  });

  it("adds the excess at face, dollar for dollar, and takes a shortfall off the same way", () => {
    // At a flat return equal to the cost of equity, book and excess are each worth their face: value = equity.
    const r = defaults.settings.costOfEquity;
    const flat = { startingReturn: r, terminalReturn: r };
    const results = evaluate({ ...flat, capitalTarget: 2.0 });
    expect(results.capital.position!.excess).toBeLessThan(0);
    expect(results.excessReturn.ok && results.excessReturn.equityValue).toBeCloseTo(EQUITY, 0);
  });

  it("never reads the price: the defaults and the value are the same at any price or none", () => {
    const other: MarketQuote = { ...quote, price: 90, yearLow: 80, yearHigh: 100 };
    expect(insurerSpec.defaults(company, other, context)).toEqual(defaults);
    expect(insurerSpec.defaults(company, null, context)).toEqual(defaults);
    expect(insurerSpec.evaluate(company, other, defaults.settings, context).excessReturn).toEqual(evaluate().excessReturn);
  });
});

describe("the sensitivity grid moves the right way on every axis", () => {
  const base = value();
  const grid = evaluate().grid!;

  it("falls as the cost of equity rises and rises with the terminal return, in every cell", () => {
    for (let i = 0; i < grid.costsOfEquity.length; i += 1) {
      for (let j = 0; j < grid.terminalReturns.length; j += 1) {
        if (i > 0) expect(grid.perShare[i]![j]!).toBeLessThan(grid.perShare[i - 1]![j]!);
        if (j > 0) expect(grid.perShare[i]![j]!).toBeGreaterThan(grid.perShare[i]![j - 1]!);
      }
    }
  });

  it("rises with the starting return, the years it holds and the year the fade ends", () => {
    expect(value({ startingReturn: 0.25 })).toBeGreaterThan(base);
    expect(value({ startingReturn: 0.18 })).toBeLessThan(base);
    expect(value({ holdYears: 7, fadeEndYear: 10 })).toBeGreaterThan(base);
    expect(value({ fadeEndYear: 12 })).toBeGreaterThan(base);
  });

  it("rises with growth while the return beats the cost of equity, and falls with it when it does not", () => {
    expect(value({ growth: 0.05 })).toBeGreaterThan(base);
    expect(value({ terminalGrowth: 0.03 })).toBeGreaterThan(base);
    const r = defaults.settings.costOfEquity;
    const poor = { startingReturn: r - 0.03, terminalReturn: r - 0.02 };
    expect(value({ ...poor, growth: 0.05 })).toBeLessThan(value(poor));
    expect(value({ ...poor, terminalGrowth: 0.03 })).toBeLessThan(value(poor));
  });

  it("moves with the capital target as the return on the equity it frees does: down when that return beats the cost of equity", () => {
    // A higher premiums-to-equity target needs less equity: more of today's equity is excess, valued once at face
    // rather than earning the return. At 22% on an 8.4% cost of equity that is worth less; below it, more.
    const r = defaults.settings.costOfEquity;
    expect(value({ capitalTarget: 3.2 })).toBeLessThan(base);
    expect(value({ capitalTarget: 2.4 })).toBeGreaterThan(base);
    const poor = { startingReturn: r - 0.03, terminalReturn: r - 0.02 };
    expect(value({ ...poor, capitalTarget: 3.2 })).toBeGreaterThan(value(poor));
    const flat = { startingReturn: r, terminalReturn: r };
    expect(value({ ...flat, capitalTarget: 3.2 })).toBeCloseTo(value(flat), 0);
    // The excess itself rises with the target, and adding it is worth the face of the excess at a flat cost-of-equity return.
    expect(evaluate({ capitalTarget: 3.2 }).capital.position!.excess).toBeGreaterThan(evaluate().capital.position!.excess);
  });

  it("rises with the equity the company holds today", () => {
    const more = pgrCompany();
    const last = more.sector!.kind === "insurer" ? more.sector!.annual.at(-1)! : null;
    last!.commonEquity = { ...last!.commonEquity!, value: last!.commonEquity!.value * 1.1 };
    const richer = insurerSpec.evaluate(more, quote, defaults.settings, context).excessReturn;
    expect(richer.ok && richer.equityValue).toBeGreaterThan(base);
  });
});

describe("the capital rule", () => {
  it("states premiums to equity as a multiple and equity to assets as a fraction, and turns each into equity per dollar of base", () => {
    expect(statedRatio("premiumsToEquity", 25, 70)).toBeCloseTo(2.8, 12);
    expect(statedRatio("equityToAssets", 8, 100)).toBeCloseTo(0.08, 12);
    expect(statedRatio("premiumsToEquity", 0, 70)).toBeNull();
    expect(statedRatio("equityToAssets", 8, null)).toBeNull();
    expect(equityPerBase("premiumsToEquity", 2.5)).toBeCloseTo(0.4, 12);
    expect(equityPerBase("equityToAssets", 0.08)).toBe(0.08);
    expect(equityPerBase("premiumsToEquity", 0)).toBeNull();
  });

  it("takes the median of the last five fiscal years, skipping years it cannot measure", () => {
    const years = [2019, 2020, 2021, 2022, 2023, 2024, 2025].map((fiscalYear, i) => ({ fiscalYear, equity: 10, base: [40, 20, 22, 30, 26, 24, 28][i]!, netIncomeToCommon: 1 }));
    const rule = insurerCapitalRule("premiumsToEquity", years);
    // 2021 to 2025: 2.2, 3.0, 2.6, 2.4, 2.8; median 2.6.
    expect(rule.ratios.map((r) => r.fiscalYear)).toEqual([2021, 2022, 2023, 2024, 2025]);
    expect(rule.target).toBeCloseTo(2.6, 12);
    const gaps = insurerCapitalRule("equityToAssets", [
      { fiscalYear: 2024, equity: 8, base: 100, netIncomeToCommon: 1 },
      { fiscalYear: 2025, equity: null, base: 100, netIncomeToCommon: 1 },
    ]);
    expect(gaps).toMatchObject({ years: 1, target: 0.08 });
    expect(insurerCapitalRule("equityToAssets", []).target).toBeNull();
  });

  it("takes the median over the years of the five with positive net income to common, and lists the years it leaves out (K10 round 1, decision 1)", () => {
    // Allstate's series as the review reads it: 1.92x, 3.08x, 3.33x, 3.00x, 2.15x; 2022 and 2023 were loss years.
    const ratios = [1.92, 3.08, 3.33, 3.0, 2.15];
    const income = [1_485, -1_467, -316, 4_601, 10_000];
    const years = ratios.map((ratio, i) => ({ fiscalYear: 2021 + i, equity: 100, base: ratio * 100, netIncomeToCommon: income[i]! }));
    const rule = insurerCapitalRule("premiumsToEquity", years);
    expect(rule.ratios.map((r) => r.fiscalYear)).toEqual([2021, 2024, 2025]);
    expect(rule.leftOut.map((r) => [r.fiscalYear, r.netIncomeToCommon])).toEqual([[2022, -1_467], [2023, -316]]);
    expect(rule.years).toBe(3);
    // 1.92, 3.00, 2.15: the median is 2.15x, not the 3.00x all five give.
    expect(rule.target).toBeCloseTo(2.15, 12);
    // A year whose net income is not filed is left out with the losses; with none left there is no target.
    const unknown = insurerCapitalRule("premiumsToEquity", years.map((y) => ({ ...y, netIncomeToCommon: y.fiscalYear === 2025 ? null : y.netIncomeToCommon })));
    expect(unknown.leftOut.map((r) => r.fiscalYear)).toEqual([2022, 2023, 2025]);
    expect(insurerCapitalRule("premiumsToEquity", years.map((y) => ({ ...y, netIncomeToCommon: -1 })))).toMatchObject({ years: 0, target: null });
  });

  it("measures the excess against the target on today's base", () => {
    // Premiums 80 need 80 ÷ 2.5 = 32 of equity; 35 held is 3 above.
    const position = insurerCapitalPosition("premiumsToEquity", 35, 80, 2.5)!;
    expect(position).toMatchObject({ basis: "premiumsToEquity", statedTarget: 2.5 });
    expect(position.required).toBeCloseTo(32, 12);
    expect(position.excess).toBeCloseTo(3, 12);
    expect(position.stated).toBeCloseTo(80 / 35, 12);
    // Assets 1,000 at 8% need 80; 70 held is a shortfall of 10.
    expect(insurerCapitalPosition("equityToAssets", 70, 1000, 0.08)!.excess).toBeCloseTo(-10, 12);
    expect(insurerCapitalPosition("equityToAssets", 70, 1000, null)).toBeNull();
    expect(insurerCapitalPosition("premiumsToEquity", -5, 80, 2.5)).toBeNull();
  });
});

describe("underwriting by year", () => {
  const input = (change: Partial<UnderwritingPeriodInput> = {}): UnderwritingPeriodInput => ({
    date: "2025-12-31",
    fiscalYear: 2025,
    label: "FY 2025",
    premiumsEarned: 100,
    claimsIncurred: 65,
    acquisitionCosts: 20,
    otherUnderwritingExpense: 10,
    priorYearDevelopment: -3,
    netInvestmentIncome: 8,
    investments: 220,
    openingInvestments: 180,
    reserves: 90,
    equity: 50,
    reportedCombinedRatio: 0.95,
    priorPremiumsEarned: 80,
    ...change,
  });

  it("splits the combined ratio into losses and expenses, and takes reserve development out for the accident year", () => {
    const y = underwritingYear(input());
    expect(y).toMatchObject({ lossRatio: 0.65, acquisitionRatio: 0.2, otherExpenseRatio: 0.1, expenseComplete: true, premiumsGrowth: 0.25 });
    expect(y.expenseRatio).toBeCloseTo(0.3, 12);
    expect(y.combinedRatio).toBeCloseTo(0.95, 12);
    expect(y.combinedRatioGap).toBeCloseTo(0, 12);
    expect(y.priorYearDevelopmentRatio).toBeCloseTo(-0.03, 12);
    // Favourable development flatters the calendar year: the accident year's own ratio is higher.
    expect(y.accidentYearCombinedRatio).toBeCloseTo(0.98, 12);
    expect(y.underwritingResult).toBeCloseTo(5, 12);
    expect(y.netInvestmentYield).toBeCloseTo(8 / 200, 12);
    expect([y.investmentLeverage, y.reservesToEquity, y.premiumsToEquity]).toEqual([4.4, 1.8, 2]);
  });

  it("marks an expense ratio with a part missing, and gives no ratio without premiums", () => {
    const partial = underwritingYear(input({ acquisitionCosts: null }));
    expect(partial.expenseComplete).toBe(false);
    expect(partial.expenseRatio).toBeCloseTo(0.1, 12);
    const none = underwritingYear(input({ acquisitionCosts: null, otherUnderwritingExpense: null }));
    expect([none.expenseRatio, none.combinedRatio, none.underwritingResult]).toEqual([null, null, null]);
    const noPremiums = underwritingYear(input({ premiumsEarned: null }));
    expect([noPremiums.lossRatio, noPremiums.combinedRatio, noPremiums.premiumsGrowth, noPremiums.premiumsToEquity]).toEqual([null, null, null, null]);
    const closing = underwritingYear(input({ openingInvestments: null }));
    expect(closing.investmentYieldBasis).toBe("closing");
    expect(closing.netInvestmentYield).toBeCloseTo(8 / 220, 12);
  });

  it("summarises the last five fiscal years, then the last twelve months", () => {
    const years = [2020, 2021, 2022, 2023, 2024, 2025].map((fiscalYear, i) =>
      input({ fiscalYear, label: `FY ${fiscalYear}`, date: `${fiscalYear}-12-31`, claimsIncurred: [90, 60, 70, 65, 75, 62][i]!, priorYearDevelopment: [5, -1, -2, 1, -4, -3][i]! }),
    );
    const summary = underwritingSummary(years, input({ label: "LTM", date: "2026-09-30", fiscalYear: 2026, claimsIncurred: 50 }));
    expect(summary.years.map((y) => y.label)).toEqual(["FY 2020", "FY 2021", "FY 2022", "FY 2023", "FY 2024", "FY 2025", "LTM"]);
    expect(summary.latest!.label).toBe("LTM");
    // 2021 to 2025 combined: 0.90, 1.00, 0.95, 1.05, 0.92; median 0.95. 2020's 1.20 has rolled out, as has the LTM.
    expect(summary.medianCombinedRatio).toBeCloseTo(0.95, 12);
    expect(summary.medianYears).toBe(5);
    expect(summary.cumulativeDevelopmentRatio).toBeCloseTo(-9 / 500, 12);
    expect(underwritingSummary([], null)).toEqual({ years: [], latest: null, medianCombinedRatio: null, medianYears: 0, cumulativeDevelopmentRatio: null });
  });
});
