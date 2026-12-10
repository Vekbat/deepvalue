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
