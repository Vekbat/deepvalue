// The investments bridge (workspace/kinds/partsBridge.ts): KKR's balance-sheet investments valued (14,310.7m at
// 2026-09-30) bridged to its 10-Q's "Investments - Asset Management Segment" (8,902.3m), every line from the filing:
// the balance sheet's investments (127,772.7m) less the consolidated VIEs' (103,856.9m), both tagged; less the gross
// accrued carry the carry part counts (9,605m, the MD&A fund tables); less the short-term investments the MD&A counts
// with cash (341.7m); and the rest of the MD&A's "Impact of Consolidation and Other" (118,528.7m), 5,066.7m, which the
// filing does not split, so the bridge does not tie and KKR is not shipped.

import { describe, expect, it } from "vitest";
import type { SourcedValue } from "@/data/model";
import type { SectorStatement } from "@/data/sector";
import { investmentsBridge } from "@/workspace/kinds/partsBridge";

const reported = (value: number, tag: string): SourcedValue => ({ value, source: { kind: "reported", taxonomy: "us-gaap", tag, filing: 0, end: "2026-09-30" } });
const derived = (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } });

const statement = (date: string, lines: Record<string, SourcedValue | null>): SectorStatement<"parts"> =>
  ({ period: "LTM", fiscalYear: 2026, fiscalPeriod: "Q3", date, segments: [], ...lines }) as unknown as SectorStatement<"parts">;

// As KKR's 10-Q for September 30, 2026 (0001404912-26-000034) files them, in dollars.
const KKR_Q3 = statement("2026-09-30", {
  investmentsConsolidated: reported(127_772_673_000, "us-gaap:Investments"),
  investmentsOfConsolidatedFunds: reported(103_856_931_000, "us-gaap:Investments [VIE]"),
  balanceSheetInvestments: derived(23_915_742_000 - 9_605_000_000, "Own investments less the gross accrued carried interest"),
  corporateCash: derived(5_735_851_000, "Cash less the consolidated VIEs'"),
});

describe("the investments bridge", () => {
  const bridge = investmentsBridge("KKR", KKR_Q3)!;

  it("runs from the balance sheet's investments to the 10-Q's segment figure, each line signed as it enters", () => {
    expect(bridge.lines.map((l) => [l.id, Math.round(l.value / 1e3)])).toEqual([
      ["consolidated", 127_772_673],
      ["consolidatedFunds", -103_856_931],
      ["own", 23_915_742],
      ["grossCarry", -9_605_000],
      ["valued", 14_310_742],
      ["shortTerm", -341_683],
      ["unsplit", -5_066_747],
      ["segment", 8_902_312],
    ]);
    // Each subtotal adds the lines above it, and the last line is the filing's figure.
    const v = Object.fromEntries(bridge.lines.map((l) => [l.id, l.value]));
    expect(v.consolidated! + v.consolidatedFunds!).toBeCloseTo(v.own!, 0);
    expect(v.own! + v.grossCarry!).toBeCloseTo(v.valued!, 0);
    expect(v.valued! + v.shortTerm! + v.unsplit!).toBeCloseTo(v.segment!, 0);
  });

  it("does not tie: 5,066.7m of Impact of Consolidation and Other is not split by the filing, and says what it nets", () => {
    expect(bridge.ties).toBe(false);
    expect(bridge.unsplit).toBe(118_528_678_000 - 103_856_931_000 - 9_605_000_000);
    expect(bridge.summary).toMatch(/do not bridge to the filing's 8,902.3m Investments - Asset Management Segment at 2026-09-30: 5,066.7m of its 118,528.7m Impact of Consolidation and Other/);
    expect(bridge.summary).toMatch(/Strategic Holdings' investments .* own interests in its consolidated funds and CLOs .*Strategic Holdings states only its segment assets, 11,940.2m/);
  });

  it("cites the stated lines with their words and accession, and says where each line is counted", () => {
    const line = (id: string) => bridge.lines.find((l) => l.id === id)!;
    expect(line("segment").source).toMatchObject({ kind: "derived", formula: expect.stringMatching(/Investments - Asset Management Segment \$8,902,312.*0001404912-26-000034/) });
    expect(line("unsplit").source).toMatchObject({ kind: "derived", formula: expect.stringMatching(/Impact of Consolidation and Other 118,528.7m .* − the consolidated VIEs' investments 103,856.9m − the gross accrued carried interest 9,605.0m/) });
    expect(line("consolidated").source.kind).toBe("reported");
    expect(line("grossCarry").counted).toMatch(/Net accrued performance fees/);
    expect(line("consolidatedFunds").counted).toMatch(/^Left out/);
    expect(line("unsplit").counted).toMatch(/does not split/);
  });

  it("checks corporate cash against the MD&A's cash the same way (692.1m above it, not split either)", () => {
    expect(bridge.cashNote).toMatch(/Corporate cash 5,735.9m .* is 692.1m above the MD&A's 5,043.7m/);
  });

  it("ties when what is left unsplit is within 0.5% of the segment figure", () => {
    const tied = investmentsBridge("KKR", statement("2026-09-30", { ...KKR_Q3, investmentsOfConsolidatedFunds: reported(103_856_931_000 + 5_066_747_000, "x") } as never))!;
    expect(tied.unsplit).toBe(0);
    expect(tied.ties).toBe(true);
  });

  it("is absent where the filing states no segment figure (another date, another manager), and fails where a line is not read", () => {
    expect(investmentsBridge("KKR", statement("2025-12-31", {}))).toBeNull();
    expect(investmentsBridge("BX", statement("2026-09-30", {}))).toBeNull();
    const missing = investmentsBridge("KKR", statement("2026-09-30", { balanceSheetInvestments: KKR_Q3.balanceSheetInvestments as SourcedValue }))!;
    expect(missing.ties).toBe(false);
    expect(missing.summary).toMatch(/cannot be bridged .* the balance sheet's investments with the consolidated funds', the consolidated funds' investments are not read/);
  });
});
