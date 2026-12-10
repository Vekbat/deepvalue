import { describe, expect, it } from "vitest";
import { calculateLBOCore } from "@/engines/lbo";
import { lboCases } from "../fixtures/lbo";

const sample = lboCases.find((fixture) => fixture.name === "sample")!;
const run = (c: typeof sample) => calculateLBOCore(c.historicals, c.transaction, c.operating, c.exit);

const withCost = (cost: number) => {
  const c = structuredClone(sample);
  c.operating.oneTimeCosts = cost;
  return run(c);
};

describe("LBO cash shortfalls and exit equity", () => {
  it("counts a shortfall the facilities cannot fund as further sponsor equity, so returns fall as it grows", () => {
    const small = withCost(500);
    const large = withCost(1_000);
    expect(large.returns.sponsorEquityInvested).toBeGreaterThan(small.returns.sponsorEquityInvested);
    expect(large.returns.grossMoic!).toBeLessThan(small.returns.grossMoic!);
    expect(large.returns.grossIrr!).toBeLessThan(small.returns.grossIrr!);
  });

  it("never has the sponsor pay in at exit", () => {
    const c = structuredClone(sample);
    c.exit.exitMultiple = 1;
    const out = run(c);
    expect(out.returns.sponsorExitEquity).toBe(0);
    expect(out.returns.cashFlows.at(-1)!).toBeGreaterThanOrEqual(0);
    expect(out.returns.grossMoic!).toBeGreaterThanOrEqual(0);
  });
});

describe("round eleven: cures at exit, management's share, and the bridge", () => {
  const collapsing = (lastMargin: number) => {
    const c = structuredClone(sample);
    c.operating.ebitdaMargin = [0.2, 0.2, 0.2, 0.2, lastMargin] as typeof c.operating.ebitdaMargin;
    return run(c);
  };

  it("settles a shortfall in the exit year from the sale: never a net payment in at exit, and IRR not lost to it", () => {
    for (const margin of [-0.05, -0.6, -1.5]) {
      const out = collapsing(margin);
      expect(out.returns.cashFlows.at(-1)!, String(margin)).toBeGreaterThanOrEqual(0);
      expect(out.returns.grossMoic!, String(margin)).toBeGreaterThanOrEqual(0);
    }
  });

  it("shares a cure with management pro rata, as it shares the equity", () => {
    const withRollover = (cost: number) => {
      const c = structuredClone(sample);
      c.operating.oneTimeCosts = cost;
      c.transaction.sourcesAndUses.sources = [
        { name: "Term Loan B", amount: 400 },
        { name: "Senior Notes", amount: 200 },
        { name: "Sponsor Equity", amount: 336 },
        { name: "Management Rollover", amount: 84 },
      ] as typeof c.transaction.sourcesAndUses.sources;
      return run(c);
    };
    const out = withRollover(500);
    const cures = out.returns.sponsorEquityInvested + out.returns.cashFlows[0]!;
    expect(out.exitAnalysis.sponsorOwnershipPct).toBeCloseTo(0.8, 6);
    const whole = withCost(500);
    const wholeCures = whole.returns.sponsorEquityInvested + whole.returns.cashFlows[0]!;
    expect(wholeCures).toBeGreaterThan(1);
    expect(cures).toBeCloseTo(wholeCures * 0.8, 0);
  });

  it("warns of no shortfall from rounding dust, and adds creditors' losses to the bridge", () => {
    const quiet = run(structuredClone(sample));
    expect(quiet.diagnostics.warnings.some((w) => /shortfall detected/.test(w))).toBe(false);
    const underwater = collapsing(-0.6);
    expect(underwater.exitAnalysis.exitEquityValue).toBeLessThan(0);
    expect(underwater.returns.valueCreationBridge.map((item) => item.label)).toContain("Loss Borne by Creditors");
  });
});
