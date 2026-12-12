import { describe, expect, it } from "vitest";
import { analyze, importHoldings, parseHolding, type Mark } from "@/terminal/holdings";

const marks: Mark[] = [
  { ticker: "A", value: 110, price: 100, sector: "Tech", country: "US", method: "DCF", state: "review" },
  { ticker: "B", value: null, price: 50, sector: "Tech", country: null, method: null, state: "open" },
  { ticker: "C", value: 80, price: 100, sector: "Materials", country: "US", method: "Peer", state: "open" },
];
const holdings = importHoldings('\uFEFFticker,shares\r\n"A",1\r\nB,2\r\nC,2', marks, []);
const scenario = { shockTicker: "A", shock: -.2, targetTicker: "C", target: .25 };

describe("local portfolio", () => {
  it("validates a CSV atomically and recognizes fractional shares", () => {
    expect(parseHolding(" a ", ".25", marks)).toEqual({ ticker: "A", shares: .25 });
    expect(importHoldings("ticker;shares\na;2.5", marks, [])).toEqual([{ ticker: "A", shares: 2.5 }]);
    for (const item of ["A,0", "A,-5", "A,+1", "A,", "A,1,000", "Z,10", "A,Infinity", "A,=SUM(A1)", "A,1\na,1"]) {
      expect(() => importHoldings("ticker,shares\n" + item, marks, [])).toThrow();
    }
    expect(() => importHoldings("ticker,shares\nA,2", marks, holdings)).toThrow("already");
    expect(holdings[0].shares).toBe(1);
  });
  it("marks shares, separates model coverage and aggregates issuer geography with explicit unknowns", () => {
    const report = analyze(holdings, marks, scenario)!;
    expect(report.total).toBe(400);
    expect(report.covered).toBe(.75);
    expect(report.gap).toBeCloseTo((110 + 2 * 80) / 300 - 1, 10);
    expect(report.review).toBe(.25);
    expect(report.concentration).toBe(.375);
    expect(report.countries).toEqual([["US", .75], ["Unavailable", .25]]);
    expect(report.sectors).toEqual([["Tech", .5], ["Materials", .5]]);
    expect(analyze([holdings[1]], marks, { ...scenario, targetTicker: "", shockTicker: "" })?.gap).toBeNull();
  });
  it("rebalances without external cash and isolates a single-name shock", () => {
    const report = analyze(holdings, marks, scenario)!;
    expect(report.impact).toBe(-20);
    expect(report.positions.map(p => p.trade)).toEqual([50, 50, -100]);
    expect(report.positions.map(p => p.quantityChange)).toEqual([.5, 1, -1]);
    expect(report.turnover).toBe(.25);
    const equal = analyze(holdings, marks, { ...scenario, targetTicker: "", shockTicker: "" })!;
    expect(equal.positions.reduce((sum, p) => sum + p.trade, 0)).toBeCloseTo(0, 10);
    expect(equal.impact).toBe(-80);
    expect(() => analyze(holdings, marks, { ...scenario, shock: -1.1 })).toThrow();
    expect(() => analyze(holdings, marks, { ...scenario, target: 1.1 })).toThrow();
  });
  it("withholds portfolio weights if a previously held company loses its quote", () => {
    expect(() => analyze(holdings, marks.slice(1), scenario)).toThrow("cannot be marked");
    expect(() => analyze(holdings, [{ ...marks[0], price: null }, ...marks.slice(1)], scenario)).toThrow();
    expect(analyze([], marks, scenario)).toBeNull();
  });
});
