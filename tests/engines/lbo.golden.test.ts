import { describe, it } from "vitest";
import {
  generateDefaultExit,
  generateDefaultOperating,
  generateDefaultScenarios,
  generateDefaultTransaction,
} from "@/engines/lbo/defaults";
import { calculateLBO } from "@/engines/lbo/engine";
import {
  hospitalOperatorHistoricals,
  lboCases,
  privateSampleHistoricals,
} from "../fixtures/lbo";
import { expectMatchesGolden } from "../helpers/golden";

describe("LBO engine output is unchanged from the pre-merge baseline", () => {
  for (const testCase of lboCases) {
    it(testCase.name, () => {
      const output = calculateLBO(
        testCase.historicals,
        testCase.transaction,
        testCase.operating,
        testCase.exit,
      );
      expectMatchesGolden(`lbo/${testCase.name}`, output);
    });
  }
});

describe("LBO default assumptions are unchanged from the pre-merge baseline", () => {
  it("hospital operator, public", () => {
    expectMatchesGolden("lbo/defaults-hospital-operator", {
      transaction: generateDefaultTransaction(hospitalOperatorHistoricals, "public"),
      operating: generateDefaultOperating(hospitalOperatorHistoricals),
      exit: generateDefaultExit(),
      scenarios: generateDefaultScenarios(hospitalOperatorHistoricals),
    });
  });

  it("private sample", () => {
    expectMatchesGolden("lbo/defaults-private-sample", {
      transaction: generateDefaultTransaction(privateSampleHistoricals, "private"),
      operating: generateDefaultOperating(privateSampleHistoricals),
      scenarios: generateDefaultScenarios(privateSampleHistoricals),
    });
  });
});
