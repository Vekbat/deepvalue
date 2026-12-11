// The REIT K5 round-1 rules (findings/cov-cause-reit-outliers.json): each cited rule or mapping change with its test.
import { describe, expect, it } from "vitest";
import { ruleValues, type SupplementFiling } from "@/data/mapping/applySupplements";
import { REIT_SUPPLEMENTS } from "@/data/mapping/sectorSupplements/reit";
import type { InstanceFact } from "@/data/providers/edgar/instance";

const M = 1e6;
const fact = (concept: string, value: number, end: string, start?: string, extra: Partial<InstanceFact> = {}): InstanceFact =>
  ({ concept, value, unit: "USD", end, ...(start ? { start } : {}), decimals: "-5", dimensions: {}, ...extra }) as InstanceFact;
const filing = (facts: InstanceFact[], form = "10-Q"): SupplementFiling => ({ accession: "0000000000-26-000001", form, filed: "2026-10-30", facts });
const ruleFor = (ticker: string, line: string) => {
  const found = REIT_SUPPLEMENTS.filter((rule) => rule.ticker === ticker && rule.line === line);
  expect(found, `${ticker} ${line}`).toHaveLength(1);
  return found[0]!;
};
const byEnd = (values: Map<string, { end: string; value: number }>): Record<string, number> => Object.fromEntries([...values.values()].map((v) => [v.end, v.value]));

describe("R5: DLR operating income on one basis", () => {
  it("reads the figure before gains where the 10-Q tags it, else OperatingIncomeLoss as the 10-K filed it, replacing the company facts", () => {
    const rule = ruleFor("DLR", "operatingIncome");
    expect(rule.mode).toBe("replace");
    // The 2026 10-Q: OperatingIncomeLoss includes gains; the extension does not.
    const quarter = ruleValues(
      rule,
      filing([
        fact("us-gaap:OperatingIncomeLoss", 1037.2 * M, "2026-09-30", "2026-01-01"),
        fact("dlr:OperatingIncomeLossExcludingGainLossOnDispositionOfAssets", 1019.9 * M, "2026-09-30", "2026-01-01"),
        fact("us-gaap:OperatingIncomeLoss", 1498.6 * M, "2025-09-30", "2025-01-01"),
        fact("dlr:OperatingIncomeLossExcludingGainLossOnDispositionOfAssets", 545.9 * M, "2025-09-30", "2025-01-01"),
      ]),
    );
    expect(byEnd(quarter)).toEqual({ "2026-09-30": 1019.9 * M, "2025-09-30": 545.9 * M });
    // The FY2025 10-K has no extension: OperatingIncomeLoss, which there excludes the gains.
    const year = ruleValues(rule, filing([fact("us-gaap:OperatingIncomeLoss", 658.5 * M, "2025-12-31", "2025-01-01")], "10-K"));
    expect(byEnd(year)).toEqual({ "2025-12-31": 658.5 * M });
    // The last twelve months on one basis: revenue 7,096.3m less operating expenses 5,963.8m.
    expect(658.5 + 1019.9 - 545.9).toBeCloseTo(7096.3 - 5963.8, 1);
  });
});
