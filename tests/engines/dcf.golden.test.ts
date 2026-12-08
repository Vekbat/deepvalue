import { describe, it } from "vitest";
import { calculateDCF } from "@/engines/dcf/engine";
import { generateDefaultAssumptions } from "@/engines/dcf/defaults";
import { dcfCases, largeCapHistoricals, smallLossMakerHistoricals } from "../fixtures/dcf";
import { expectMatchesGolden } from "../helpers/golden";

describe("DCF engine output is unchanged from the pre-merge baseline", () => {
  for (const testCase of dcfCases) {
    it(testCase.name, () => {
      const output = calculateDCF(testCase.historicals, testCase.assumptions);
      expectMatchesGolden(`dcf/${testCase.name}`, output);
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
