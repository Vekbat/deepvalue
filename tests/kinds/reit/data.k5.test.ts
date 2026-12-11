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

describe("R6: CCI net change in cash", () => {
  const INCLUDING = "us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect";
  const EXCLUDING = "us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseExcludingExchangeRateEffect";

  it("adds the change before currency effects to the currency effect CCI files under the 'including' tag", () => {
    const rule = ruleFor("CCI", "netChangeInCash");
    expect(rule.mode).toBe("replace");
    // 10-K filed 2026: fiscal 2023 −47m and +1m; fiscal 2024 15m and −1m.
    const recent = ruleValues(
      rule,
      filing(
        [
          fact(EXCLUDING, -47 * M, "2023-12-31", "2023-01-01"),
          fact(INCLUDING, 1 * M, "2023-12-31", "2023-01-01"),
          fact(EXCLUDING, 15 * M, "2024-12-31", "2024-01-01"),
          fact(INCLUDING, -1 * M, "2024-12-31", "2024-01-01"),
        ],
        "10-K",
      ),
    );
    expect(byEnd(recent)).toEqual({ "2023-12-31": -46 * M, "2024-12-31": 14 * M });
    // 10-K filed 2022: continuing operations 147m, discontinued −62m, no currency effect tagged.
    const older = ruleValues(
      rule,
      filing(
        [fact("us-gaap:NetCashProvidedByUsedInContinuingOperations", 147 * M, "2021-12-31", "2021-01-01"), fact("us-gaap:NetCashProvidedByUsedInDiscontinuedOperations", -62 * M, "2021-12-31", "2021-01-01")],
        "10-K",
      ),
    );
    expect(byEnd(older)).toEqual({ "2021-12-31": 85 * M });
    // A 10-Q tags the change before currency effects and the effect apart: the rule gives the change itself.
    expect(byEnd(ruleValues(rule, filing([fact(EXCLUDING, 18 * M, "2024-03-31", "2024-01-01")])))).toEqual({ "2024-03-31": 18 * M });
  });

  it("files the currency effect from the same tag, only where no currency effect is tagged", () => {
    const rule = ruleFor("CCI", "fxEffectOnCash");
    expect(rule.mode).toBe("fill");
    expect(byEnd(ruleValues(rule, filing([fact(INCLUDING, -1 * M, "2024-12-31", "2024-01-01")], "10-K")))).toEqual({ "2024-12-31": -1 * M });
  });
});
