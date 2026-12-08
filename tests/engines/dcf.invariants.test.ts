import { describe, expect, it } from "vitest";
import { calculateDCF, type DCFAssumptions, type DCFOutput } from "@/engines/dcf";
import { dcfCases, type DcfCase } from "../fixtures/dcf";

/**
 * Properties that must hold for any DCF, whatever the inputs, checked on every
 * fixture case.
 */

const results = dcfCases.map((c) => ({ c, out: calculateDCF(c.historicals, c.assumptions) }));

const relativelyClose = (actual: number, expected: number, relative = 1e-9): void => {
  const scale = Math.max(Math.abs(expected), 1);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(scale * relative);
};

const centre = (matrix: number[][]): number => {
  const mid = Math.floor(matrix.length / 2);
  return matrix[mid]![mid]!;
};

const tvPeriod = (a: DCFAssumptions): number =>
  a.useMidYearConvention ? a.projectionYears - 0.5 : a.projectionYears;

/** True when the perpetuity formula is defined at the base case. */
const perpetuityDefined = (c: DcfCase, out: DCFOutput): boolean =>
  out.wacc.wacc > c.assumptions.terminalGrowthRate + 0.0005;

describe("DCF invariants", () => {
  describe.each(results)("$c.name", ({ c, out }) => {
    const a = c.assumptions;
    const wacc = out.wacc.wacc;

    it("projects the requested number of years from the base revenue", () => {
      expect(out.projectedFinancials).toHaveLength(a.projectionYears);
      const base = c.historicals.ltmRevenue ?? c.historicals.revenue[c.historicals.revenue.length - 1];
      const first = out.projectedFinancials[0]!;
      relativelyClose(first.revenue, base * (1 + first.revenueGrowthRate));
    });

    it("each year's cash flow is built from its own lines", () => {
      for (const year of out.projectedFinancials) {
        relativelyClose(year.ebitda, year.ebit + year.da);
        relativelyClose(year.grossProfit, year.revenue - year.cogs);
        const sbcAddBack = a.addBackSBC ? year.sbc : 0;
        relativelyClose(year.ufcf, year.nopat + year.da - year.capex - year.deltaWC + sbcAddBack);
      }
    });

    it("each cash flow is discounted at WACC for its period", () => {
      out.projectedFinancials.forEach((year, i) => {
        expect(year.discountPeriod).toBe(a.useMidYearConvention ? i + 0.5 : i + 1);
        relativelyClose(year.discountFactor, (1 + wacc) ** -year.discountPeriod);
        relativelyClose(year.pvUFCF, year.ufcf * year.discountFactor);
        expect(out.pvUFCFs[i]).toBe(year.pvUFCF);
      });
    });

    it("enterprise value is the discounted cash flows plus the discounted terminal value", () => {
      const sum = out.pvUFCFs.reduce((acc, value) => acc + value, 0);
      relativelyClose(out.sumPVUFCFs, sum);
      const tv = out.terminalValue;
      const pvExit = tv.exitMultipleTV / (1 + wacc) ** a.projectionYears;
      const pvPerpetuity = tv.perpetuityGrowthTV === null ? null : tv.perpetuityGrowthTV / (1 + wacc) ** tvPeriod(a);
      const weight = a.blendWeight ?? 0.5;
      const expected =
        a.terminalValueMethod === "exitMultiple" || pvPerpetuity === null
          ? pvExit
          : a.terminalValueMethod === "perpetuity"
            ? pvPerpetuity
            : weight * pvPerpetuity + (1 - weight) * pvExit;
      relativelyClose(out.pvTerminalValue, expected);
      relativelyClose(out.enterpriseValue, out.sumPVUFCFs + out.pvTerminalValue);
      expect(out.terminalValue.pvTerminalValue).toBe(out.pvTerminalValue);
    });

    it("the equity bridge reconciles to the share price", () => {
      const equity =
        out.enterpriseValue - a.netDebt - a.minorityInterest - a.preferredEquity + a.otherAdjustments;
      relativelyClose(out.equityValue, equity);
      relativelyClose(out.impliedSharePrice, out.equityValue / a.dilutedShares);
    });

    it("WACC is the weighted cost of equity and after-tax debt", () => {
      if (out.wacc.isOverride) {
        expect(wacc).toBe(a.waccOverride);
        return;
      }
      relativelyClose(out.wacc.equityWeightUsed + out.wacc.debtWeightUsed, 1);
      relativelyClose(
        wacc,
        out.wacc.equityWeightUsed * out.wacc.costOfEquity +
          out.wacc.debtWeightUsed * out.wacc.afterTaxCostOfDebt,
      );
    });

    it("the centre of the WACC × terminal growth table is the base case", () => {
      const table = out.sensitivityWACCvsTerminalGrowth;
      relativelyClose(table.rowValues[4]!, wacc);
      // The growth axis is limited to the range −5% to 8%.
      relativelyClose(table.colValues[4]!, Math.min(Math.max(a.terminalGrowthRate, -0.05), 0.08));
      if (perpetuityDefined(c, out)) {
        relativelyClose(centre(table.matrix), out.impliedSharePrice);
      }
    });

    it("the centre of the WACC × exit multiple table is the exit-multiple valuation", () => {
      // This table always values the terminal year on the exit multiple, so its
      // centre is the base case only when the base case uses that method.
      const table = out.sensitivityWACCvsExitMultiple;
      relativelyClose(table.rowValues[4]!, wacc);
      relativelyClose(table.colValues[4]!, a.exitMultiple);
      const onExitMultiple = calculateDCF(c.historicals, { ...a, terminalValueMethod: "exitMultiple" });
      relativelyClose(centre(table.matrix), onExitMultiple.impliedSharePrice);
    });

    it("reverse DCF reproduces the market price", () => {
      const market = c.historicals.currentPrice;
      const { impliedRevenueCAGR, impliedTerminalGrowthRate } = out.reverseDCF;

      if (impliedRevenueCAGR !== null) {
        const atImpliedGrowth = calculateDCF(c.historicals, {
          ...a,
          revenueGrowthRates: new Array<number>(a.projectionYears).fill(impliedRevenueCAGR),
        });
        expect(Math.abs(atImpliedGrowth.impliedSharePrice - market)).toBeLessThan(0.05);
      }

      if (impliedTerminalGrowthRate !== null) {
        const atImpliedTerminalGrowth = calculateDCF(c.historicals, {
          ...a,
          terminalValueMethod: "perpetuity",
          terminalGrowthRate: impliedTerminalGrowthRate,
        });
        expect(Math.abs(atImpliedTerminalGrowth.impliedSharePrice - market)).toBeLessThan(0.05);
      }
    });
  });

  it("the fixtures include cases where reverse DCF finds a solution", () => {
    const solved = results.filter(
      ({ out }) =>
        out.reverseDCF.impliedRevenueCAGR !== null &&
        out.reverseDCF.impliedTerminalGrowthRate !== null,
    );
    expect(solved.length).toBeGreaterThanOrEqual(5);
  });

  it("a terminal growth rate at or above WACC is reported as an error, not a number", () => {
    const { out } = results.find(({ c }) => c.name === "large-cap-growth-above-wacc")!;
    expect(out.terminalValue.perpetuityGrowthTV).toBeNull();
    expect(out.errors.some((message) => message.includes("must exceed terminal growth rate"))).toBe(true);
  });
});
