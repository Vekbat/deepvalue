import { describe, expect, it } from "vitest";
import { calculateDCF, generateDefaultAssumptions } from "@/engines/dcf";
import { projectionBaseRevenue } from "@/engines/dcf/engine";
import {
  applySharedOperating as applySharedToDcf,
  sharedOperatingFromDcf,
} from "@/engines/dcf/fromShared";
import { calculateLBO, generateDefaultOperating } from "@/engines/lbo";
import { applySharedOperating as applySharedToLbo } from "@/engines/lbo/fromShared";
import {
  balanceSheet,
  emptyStatementSet,
  incomeStatement,
  type HistoricalFinancials,
} from "@/engines/shared/financials";
import {
  ebitdaMarginForYear,
  forYears,
  projectRevenueDrivenLines,
  resolveOperatingAssumptions,
  valueForYear,
  type SharedOperatingAssumptions,
} from "@/engines/shared/projections";
import { largeCapHistoricals } from "../fixtures/dcf";
import { lboCases } from "../fixtures/lbo";

const MILLION = 1_000_000;

const relativelyClose = (actual: number, expected: number, relative = 1e-9): void => {
  const scale = Math.max(Math.abs(expected), 1);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(scale * relative);
};

const shared: SharedOperatingAssumptions = {
  projectionYears: 7,
  revenueGrowth: [0.08, 0.07, 0.06, 0.05, 0.04, 0.035, 0.03],
  cogsPercent: [0.52, 0.515, 0.51],
  sgaPercent: [0.07],
  rndPercent: [0.08, 0.079],
  otherOpexPercent: [0.01],
  sbcPercent: [0.03, 0.029, 0.028],
  daPercent: [0.03],
  capexPercent: [0.035, 0.034],
  nwcPercent: [0.12],
  taxRate: 0.24,
};

describe("projectRevenueDrivenLines", () => {
  it("compounds revenue and sizes each line off it", () => {
    const years = projectRevenueDrivenLines(1000, 2, {
      growthRate: (i) => [0.1, 0.05][i]!,
      daPercent: () => 0.04,
      sbcPercent: () => 0.02,
      capexPercent: () => 0.05,
      nwcPercent: () => 0.2,
    });

    expect(years[0]).toEqual({
      priorRevenue: 1000,
      growthRate: 0.1,
      revenue: 1100,
      depreciationAndAmortization: 44,
      stockBasedCompensation: 22,
      capex: 55,
      changeInNwc: 20,
    });
    expect(years[1]!.priorRevenue).toBe(1100);
    expect(years[1]!.revenue).toBeCloseTo(1155, 9);
    expect(years[1]!.changeInNwc).toBeCloseTo(11, 9);
  });

  it("returns nothing for a zero-year horizon", () => {
    const none = projectRevenueDrivenLines(1000, 0, {
      growthRate: () => 0.1,
      daPercent: () => 0,
      sbcPercent: () => 0,
      capexPercent: () => 0,
      nwcPercent: () => 0,
    });
    expect(none).toEqual([]);
  });
});

describe("per-year values", () => {
  it("repeat the last value past the end of the array", () => {
    expect(valueForYear([0.1, 0.2], 0)).toBe(0.1);
    expect(valueForYear([0.1, 0.2], 5)).toBe(0.2);
    expect(valueForYear([], 3)).toBe(0);
    expect(forYears([0.1, 0.2], 4)).toEqual([0.1, 0.2, 0.2, 0.2]);
    expect(forYears([0.1, 0.2, 0.3], 2)).toEqual([0.1, 0.2]);
  });

  it("derive the EBITDA margin from the cost lines, after stock-based compensation", () => {
    // 1 − 52% COGS − 7% SG&A − 8% R&D − 1% other − 3% SBC = 29%
    expect(ebitdaMarginForYear(shared, 0)).toBeCloseTo(0.29, 12);
  });
});

describe("one set of operating assumptions drives both engines", () => {
  const dcfBase = generateDefaultAssumptions(largeCapHistoricals, { projectionYears: 5 }).base;
  const baseRevenueMillions = projectionBaseRevenue(largeCapHistoricals);
  const dcfAssumptions = applySharedToDcf(shared, dcfBase, baseRevenueMillions);
  const dcf = calculateDCF(largeCapHistoricals, dcfAssumptions);

  // The same company for the LBO: only the entry figures the engine reads, in dollars.
  const lboHistoricals: HistoricalFinancials = {
    symbol: "LARGE",
    currency: "USD",
    annual: emptyStatementSet(),
    quarterly: emptyStatementSet(),
    ltm: {
      incomeStatement: incomeStatement({
        date: "2025-12-31",
        period: "LTM",
        fiscalYear: 2025,
        revenue: baseRevenueMillions * MILLION,
        ebitda: 141_000 * MILLION,
        weightedAverageSharesOutDiluted: 15_100 * MILLION,
      }),
      balanceSheet: balanceSheet({
        date: "2025-12-31",
        period: "LTM",
        fiscalYear: 2025,
        cashAndCashEquivalents: 30_000 * MILLION,
        totalDebt: 72_000 * MILLION,
        netDebt: 42_000 * MILLION,
      }),
      cashFlowStatement: null,
    },
  };
  const template = lboCases.find((c) => c.name === "sample")!;
  const lboOperating = applySharedToLbo(shared, generateDefaultOperating(lboHistoricals));
  const lboExit = { ...template.exit, exitYear: 7, dividendRecaps: forYears([0], 7) };
  const lbo = calculateLBO(lboHistoricals, template.transaction, lboOperating, lboExit);

  it("both project the shared horizon", () => {
    expect(dcf.projectedFinancials).toHaveLength(7);
    expect(lbo.projectedFinancials.years).toHaveLength(7);
  });

  it("revenue, EBITDA, D&A, capex, working capital and unlevered cash flow agree year by year", () => {
    dcf.projectedFinancials.forEach((dcfYear, i) => {
      const lboYear = lbo.projectedFinancials.years[i]!;
      relativelyClose(lboYear.revenue / MILLION, dcfYear.revenue);
      relativelyClose(lboYear.ebitda / MILLION, dcfYear.ebitda);
      relativelyClose(lboYear.depreciationAndAmortization / MILLION, dcfYear.da);
      relativelyClose(lboYear.ebit / MILLION, dcfYear.ebit);
      relativelyClose(lboYear.sbc / MILLION, dcfYear.sbc);
      relativelyClose(lboYear.capex / MILLION, dcfYear.capex);
      relativelyClose(lboYear.changeInNwc / MILLION, dcfYear.deltaWC);
      relativelyClose(lboYear.unleveredFreeCashFlow / MILLION, dcfYear.ufcf);
    });
  });

  it("the EBITDA margin in both is the one the shared cost lines imply", () => {
    dcf.projectedFinancials.forEach((dcfYear, i) => {
      relativelyClose(dcfYear.ebitdaMargin, ebitdaMarginForYear(shared, i));
      relativelyClose(lboOperating.ebitdaMargin[i]!, ebitdaMarginForYear(shared, i));
    });
  });

  it("the LBO's detailed cost build gives the same EBITDA as its margin", () => {
    const detailed = calculateLBO(
      lboHistoricals,
      template.transaction,
      { ...lboOperating, detailedCostBuild: { ...lboOperating.detailedCostBuild!, enabled: true } },
      lboExit,
    );
    detailed.projectedFinancials.years.forEach((year, i) => {
      expect(year.ebitda).toBe(lbo.projectedFinancials.years[i]!.ebitda);
    });
  });

  it("discount rate, terminal value and bridge inputs are left as the DCF had them", () => {
    expect(dcfAssumptions.riskFreeRate).toBe(dcfBase.riskFreeRate);
    expect(dcfAssumptions.exitMultiple).toBe(dcfBase.exitMultiple);
    expect(dcfAssumptions.netDebt).toBe(dcfBase.netDebt);
    expect(dcfAssumptions.terminalValueMethod).toBe(dcfBase.terminalValueMethod);
  });

  it("buyer-specific LBO inputs are kept and stretched to the horizon", () => {
    expect(lboOperating.sofrForecast).toHaveLength(7);
    expect(lboOperating.synergies.phaseInPct).toHaveLength(7);
    expect(lboOperating.managementFee).toBe(0);
    expect(lboOperating.taxRate).toBe(0.24);
  });
});

describe("shared assumptions read back out of a DCF", () => {
  const defaults = generateDefaultAssumptions(largeCapHistoricals, { projectionYears: 5 });
  const original = { ...defaults.base, otherExpenses: [500, 520, 540, 560, 580] };
  const baseRevenue = projectionBaseRevenue(largeCapHistoricals);

  it("round-trip to the same valuation", () => {
    const extracted = sharedOperatingFromDcf(original, baseRevenue);
    const rebuilt = applySharedToDcf(extracted, original, baseRevenue);
    const before = calculateDCF(largeCapHistoricals, original);
    const after = calculateDCF(largeCapHistoricals, rebuilt);

    relativelyClose(after.enterpriseValue, before.enterpriseValue);
    relativelyClose(after.impliedSharePrice, before.impliedSharePrice);
    after.projectedFinancials.forEach((year, i) => {
      relativelyClose(year.ufcf, before.projectedFinancials[i]!.ufcf);
    });
  });

  it("refuse a horizon the shared set cannot express", () => {
    expect(() => sharedOperatingFromDcf({ ...original, projectionYears: 6 }, baseRevenue)).toThrow(
      /5, 7 or 10 years/,
    );
  });
});

describe("local overrides", () => {
  it("replace shared inputs and report which ones differ", () => {
    const { assumptions, overridden } = resolveOperatingAssumptions(shared, {
      taxRate: 0.21,
      daPercent: [0.03],
      capexPercent: [0.05],
      sgaPercent: undefined,
    });

    expect(assumptions.taxRate).toBe(0.21);
    expect(assumptions.capexPercent).toEqual([0.05]);
    expect(assumptions.sgaPercent).toEqual(shared.sgaPercent);
    // daPercent was supplied but equals the shared value, so it is not an override.
    expect(overridden.sort()).toEqual(["capexPercent", "taxRate"]);
  });

  it("leave the shared set untouched", () => {
    const copy = structuredClone(shared);
    resolveOperatingAssumptions(shared, { taxRate: 0.3, revenueGrowth: [0.01] });
    expect(shared).toEqual(copy);
  });

  it("report nothing when there are no overrides", () => {
    const { assumptions, overridden } = resolveOperatingAssumptions(shared);
    expect(assumptions).toEqual(shared);
    expect(overridden).toEqual([]);
  });
});
