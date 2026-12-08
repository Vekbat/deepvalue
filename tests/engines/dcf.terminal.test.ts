import { describe, expect, it } from "vitest";
import { calculateDCF, type DCFAssumptions } from "@/engines/dcf";
import { dcfCases, largeCapHistoricals } from "../fixtures/dcf";

/**
 * The normalised final year, the stub period and the check of one terminal
 * method against the other.
 */

const base: DCFAssumptions = { ...dcfCases.find((c) => c.name === "large-cap-base")!.assumptions, terminalValueMethod: "perpetuity" };
const close = (actual: number, expected: number): void => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(Math.abs(expected), 1) * 1e-9);
};

describe("a normalised final year", () => {
  it("grows after-tax operating profit with capex equal to D&A, less the working capital growth ties up", () => {
    const out = calculateDCF(largeCapHistoricals, { ...base, normaliseTerminalYear: true });
    const last = out.projectedFinancials[out.projectedFinancials.length - 1]!;
    const g = base.terminalGrowthRate;
    const nwc = base.nwcPercent[base.nwcPercent.length - 1]!;
    const sbc = base.addBackSBC ? last.sbc : 0;
    const cashFlow = (last.nopat + sbc) * (1 + g) - last.revenue * g * nwc;
    close(out.terminalValue.perpetuityGrowthTV!, cashFlow / (out.wacc.wacc - g));
  });

  it("leaves the perpetuity on the final year's cash flow when switched off", () => {
    const out = calculateDCF(largeCapHistoricals, { ...base, normaliseTerminalYear: false });
    const last = out.projectedFinancials[out.projectedFinancials.length - 1]!;
    const g = base.terminalGrowthRate;
    close(out.terminalValue.perpetuityGrowthTV!, (last.ufcf * (1 + g)) / (out.wacc.wacc - g));
  });

  it("finds the growth rate that gives the exit multiple's value on the same normalised basis", () => {
    const out = calculateDCF(largeCapHistoricals, { ...base, normaliseTerminalYear: true });
    const implied = out.terminalValue.impliedGrowthFromExitMultiple!;
    const atImplied = calculateDCF(largeCapHistoricals, { ...base, normaliseTerminalYear: true, terminalGrowthRate: implied });
    close(atImplied.terminalValue.perpetuityGrowthTV!, out.terminalValue.exitMultipleTV);
  });
});

describe("a stub period", () => {
  const stub = 0.25;

  it.each([true, false])("leaves out year one's part already passed and discounts from the valuation date (mid-year %s)", (midYear) => {
    const a = { ...base, useMidYearConvention: midYear, stubFraction: stub };
    const out = calculateDCF(largeCapHistoricals, a);
    const wacc = out.wacc.wacc;
    out.projectedFinancials.forEach((year, i) => {
      const period = midYear ? (i === 0 ? (1 - stub) / 2 : i + 0.5 - stub) : i + 1 - stub;
      close(year.discountPeriod, period);
      close(year.pvUFCF, year.ufcf * (i === 0 ? 1 - stub : 1) * (1 + wacc) ** -period);
    });
    const terminalPeriod = a.projectionYears - stub - (midYear ? 0.5 : 0);
    close(out.pvTerminalValue, out.terminalValue.perpetuityGrowthTV! * (1 + wacc) ** -terminalPeriod);
    close(out.enterpriseValue, out.sumPVUFCFs + out.pvTerminalValue);
  });

  it("discounts the exit multiple's value to the end of the last year from the valuation date", () => {
    const out = calculateDCF(largeCapHistoricals, { ...base, terminalValueMethod: "exitMultiple", stubFraction: stub });
    close(out.pvTerminalValue, out.terminalValue.exitMultipleTV * (1 + out.wacc.wacc) ** -(base.projectionYears - stub));
  });

  it("keeps the sensitivity grids' centre on the value in use", () => {
    const out = calculateDCF(largeCapHistoricals, { ...base, stubFraction: stub, normaliseTerminalYear: true });
    const grid = out.sensitivityWACCvsTerminalGrowth.matrix;
    const mid = Math.floor(grid.length / 2);
    close(grid[mid]![mid]!, out.impliedSharePrice);
  });
});

describe("the terminal methods checked against each other", () => {
  it("warns when the exit multiple's value is more than a quarter away from the perpetuity value", () => {
    const out = calculateDCF(largeCapHistoricals, base);
    const implied = out.terminalValue.impliedExitMultipleFromPerpetuit!;
    const near = calculateDCF(largeCapHistoricals, { ...base, exitMultiple: implied * 1.1 });
    const far = calculateDCF(largeCapHistoricals, { ...base, exitMultiple: implied * 1.5 });
    expect(near.warnings.some((message) => message.startsWith("The exit multiple's terminal value"))).toBe(false);
    expect(far.warnings.some((message) => message.startsWith("The exit multiple's terminal value is 50% above"))).toBe(true);
  });
});
