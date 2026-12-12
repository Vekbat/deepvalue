import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { calculateDCF } from "@/engines/dcf/engine";
import { generateDefaultAssumptions } from "@/engines/dcf/defaults";
import { dcfCases, largeCapHistoricals, smallLossMakerHistoricals } from "../fixtures/dcf";
import { expectMatchesGolden } from "../helpers/golden";

describe("DCF regression against the pre-merge cash flows and rate solutions", () => {
  for (const testCase of dcfCases) {
    it(testCase.name, () => {
      const output = calculateDCF(testCase.historicals, testCase.assumptions);
      const baseline = JSON.parse(readFileSync(`tests/golden/dcf/${testCase.name}.json`, "utf8")) as typeof output;
      // The old bisection stopped at a 1e-6 half-bracket. The new roots must
      // remain inside that bracket, with exactly the same availability.
      for (const key of Object.keys(baseline.reverseDCF) as (keyof typeof baseline.reverseDCF)[]) {
        const old = baseline.reverseDCF[key], current = output.reverseDCF[key];
        if (old == null || current == null) expect(current).toBe(old);
        else expect(Math.abs(current - old)).toBeLessThan(1e-6);
      }
      if (!testCase.name.startsWith("small-loss-maker")) {
        expectMatchesGolden(`dcf/${testCase.name}`, { ...output, reverseDCF: baseline.reverseDCF });
        return;
      }
      // These two loss cases used to credit an immediate refund. Reconstruct
      // the cash flows from the frozen inputs, then discount them independently.
      const flows = baseline.projectedFinancials.map((year, i) => {
        expect(year.ebit).toBeLessThan(0);
        const ufcf = year.ufcf + year.ebit - year.nopat;
        const pvUFCF = ufcf * year.discountFactor;
        const actual = output.projectedFinancials[i]!;
        expect(actual).toEqual({ ...year, nopat: year.ebit, ufcf: actual.ufcf, pvUFCF: actual.pvUFCF });
        expect(actual.ufcf).toBeCloseTo(ufcf, 9);
        expect(actual.pvUFCF).toBeCloseTo(pvUFCF, 9);
        return { ufcf, pvUFCF };
      });
      expect(output.projectedFinancials).toHaveLength(flows.length);
      expect(output.wacc).toEqual(baseline.wacc);
      const g = testCase.assumptions.terminalGrowthRate;
      const perpetuity = flows.at(-1)!.ufcf * (1 + g) / (baseline.wacc.wacc - g);
      // The exit is a year-end sale. Only the perpetuity discounts at mid-year.
      const exitPV = baseline.terminalValue.exitMultipleTV! / (1 + baseline.wacc.wacc) ** flows.length;
      const enterprise = flows.reduce((sum, f) => sum + f.pvUFCF, 0)
        + (perpetuity * baseline.projectedFinancials.at(-1)!.discountFactor + exitPV) / 2;
      expect(output.enterpriseValue).toBeCloseTo(enterprise, 8);
      expect(output.impliedSharePrice).toBeCloseTo((enterprise + 150 - 4 - 12) / 85, 9);
      expect(output.warnings.join(" ")).toContain("no tax refund");
    });
  }
});

describe("DCF default assumptions are unchanged from the pre-merge baseline", () => {
  it("large cap, five years", () => {
    expectMatchesGolden(
      "dcf/defaults-large-cap",
      generateDefaultAssumptions(largeCapHistoricals, { projectionYears: 5 }),
    );
  });

  it("small loss maker, default options", () => {
    expectMatchesGolden(
      "dcf/defaults-small-loss-maker",
      generateDefaultAssumptions(smallLossMakerHistoricals),
    );
  });
});
