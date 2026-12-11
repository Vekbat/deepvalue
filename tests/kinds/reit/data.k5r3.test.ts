// The REITs' cited rules of K5 round 3 (banker review 1): each reads the filing's own lines, checked against its 10-K and 10-Qs.
import { describe, expect, it } from "vitest";
import { ruleValues, type SupplementFiling } from "@/data/mapping/applySupplements";
import { REIT_SUPPLEMENTS } from "@/data/mapping/sectorSupplements/reit";
import type { InstanceFact } from "@/data/providers/edgar/instance";

const M = 1e6;
const fact = (concept: string, value: number, end: string, start?: string, extra: Partial<InstanceFact> = {}): InstanceFact =>
  ({ concept, value, unit: "USD", end, ...(start ? { start } : {}), decimals: "-3", dimensions: {}, ...extra }) as InstanceFact;
const filing = (form: string, facts: InstanceFact[]): SupplementFiling => ({ accession: "0000000000-26-000001", form, filed: "2026-11-06", facts });
const ruleFor = (ticker: string, line: string) => {
  const found = REIT_SUPPLEMENTS.filter((rule) => rule.ticker === ticker && rule.line === line);
  expect(found, `${ticker} ${line}`).toHaveLength(1);
  return found[0]!;
};
const byEnd = (values: Map<string, { end: string; value: number }>): Record<string, number> => Object.fromEntries([...values.values()].map((v) => [v.end, v.value]));

describe("CPT: property costs with the real estate taxes, in every period", () => {
  const rule = ruleFor("CPT", "sector:propertyOperatingCosts");

  it("adds operating and maintenance to real estate taxes: the 10-K's total property expenses, 566.7m", () => {
    const values = ruleValues(
      rule,
      filing("10-K", [
        fact("us-gaap:DirectCostsOfLeasedAndRentedPropertyOrEquipment", 369.889 * M, "2025-12-31", "2025-01-01"),
        fact("us-gaap:RealEstateTaxExpense", 196.821 * M, "2025-12-31", "2025-01-01"),
        fact("us-gaap:CostOfGoodsAndServicesSold", 566.71 * M, "2025-12-31", "2025-01-01"),
      ]),
    );
    expect(byEnd(values)["2025-12-31"]).toBeCloseTo(566.71 * M, -3);
  });

  it("gives a 10-Q's quarter its taxes too, where the 10-Q tags no total", () => {
    const values = ruleValues(
      rule,
      filing("10-Q", [
        fact("us-gaap:DirectCostsOfLeasedAndRentedPropertyOrEquipment", 93.674 * M, "2026-09-30", "2026-07-01"),
        fact("us-gaap:RealEstateTaxExpense", 47.1 * M, "2026-09-30", "2026-07-01"),
      ]),
    );
    expect(byEnd(values)["2026-09-30"]).toBeCloseTo(140.774 * M, -3);
  });
});
