import { describe, expect, it } from "vitest";
import { performance } from "@/terminal/returns";

const start = "2025-01-06";
const weights = [{ ticker: "A", weight: .6 }, { ticker: "B", weight: .4 }];
// Synthetic total-return fixture. The close column is deliberately inconsistent
// with the adjusted series so this will catch an accidental switch of basis.
const history = [["A", [100, 120, 90]], ["B", [100, 90, 100]], ["X", [100, 100, 100]]] as const;
const bars = history.flatMap(([ticker, series]) => series.map((adjusted, i) => ({
  ticker, date: "2025-01-0" + (6 + i), adjusted, close: 1, volume: null,
})));

describe("buy and hold on dated adjusted prices", () => {
  it("reconciles weighted contributions, drift, sample volatility, peak loss and benchmark", () => {
    const report = performance([...bars].reverse(), start, weights, "X");
    expect(report.portfolio[1]).toBeCloseTo(1.08, 10);
    expect(report.result.total).toBeCloseTo(-.06, 10);
    expect(report.attribution[0].contribution).toBeCloseTo(-.06, 10);
    expect(report.attribution[1].contribution).toBeCloseTo(0, 10);
    expect(report.result.drawdown).toBeCloseTo(.94 / 1.08 - 1, 10);
    expect(report.result.volatility).toBeCloseTo((.08 - (.94 / 1.08 - 1)) * Math.sqrt(252 / 2), 10);
    expect(report.reference).toEqual({ volatility: 0, drawdown: 0, total: 0 });
    expect(report.correlation(0, 1)).toBeCloseTo(-1, 10);
    expect(report.correlation(1, 1)).toBeCloseTo(1, 10);
  });
  it("never borrows history before the starting weights or annualizes sparse observations", () => {
    const report = performance(bars, "2025-01-07", weights);
    expect(report.result.total).toBeCloseTo(.6 * (90 / 120 - 1) + .4 * (100 / 90 - 1), 10);
    expect(report.result.volatility).toBeNull();
    expect(report.correlation(0, 1)).toBeNull();
    const sparse = bars.map(b => b.date.endsWith("08") ? { ...b, date: "2025-01-24" } : b);
    expect(performance(sparse, start, weights).result.volatility).toBeNull();
    expect(performance(bars, start, [{ ticker: "X", weight: 1 }]).correlation(0, 0)).toBeNull();
  });
  it("rejects unaligned observations, invalid prices, benchmark gaps and unfunded weights", () => {
    expect(() => performance(bars.slice(1), start, weights)).toThrow("Missing");
    expect(() => performance([...bars, bars[0]], start, weights)).toThrow("Duplicate");
    expect(() => performance([{ ...bars[0], adjusted: 0 }, ...bars.slice(1)], start, weights)).toThrow("positive");
    expect(() => performance(bars, start, weights, "MISSING")).toThrow("Missing");
    expect(() => performance(bars, start, weights.slice(1))).toThrow("100%");
  });
});
