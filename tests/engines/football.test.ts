import { describe, expect, it } from "vitest";
import { buildFootballField, solveAbilityToPay, type ValuationRange } from "@/engines/football/engine";

const range = (id: string, method: ValuationRange["method"], low: number, mid: number | null, high: number): ValuationRange => ({
  id,
  method,
  label: id,
  basis: "test",
  low,
  mid,
  high,
});

describe("football field", () => {
  it("orders the bars by method and keeps the given order within a method", () => {
    const field = buildFootballField({
      ranges: [
        range("lbo", "lbo", 70, 80, 90),
        range("dcf", "dcf", 80, 100, 120),
        range("comps-b", "comps", 85, 95, 105),
        range("week", "market", 60, null, 110),
        range("comps-a", "comps", 75, 90, 100),
      ],
      sharePrice: 88,
    });
    expect(field.ranges.map((r) => r.id)).toEqual(["week", "comps-b", "comps-a", "dcf", "lbo"]);
  });

  it("finds the band every method covers, leaving the market's own range out", () => {
    const field = buildFootballField({
      ranges: [
        range("week", "market", 10, null, 20),
        range("dcf", "dcf", 80, 100, 120),
        range("comps", "comps", 90, 95, 130),
        range("lbo", "lbo", 70, 85, 105),
      ],
      sharePrice: 15,
    });
    expect(field.overlap).toEqual({ low: 90, high: 105 });
    expect(field.centralValue).toBe(95);
  });

  it("rejects apparent agreement inside a gap between multiples", () => {
    const field = buildFootballField({
      ranges: [
        range("comps-a", "comps", 50, 55, 60),
        range("comps-b", "comps", 100, 105, 110),
        range("dcf", "dcf", 70, 80, 90),
      ],
      sharePrice: null,
    });
    expect(field.overlap).toBeNull();
    expect(field.overlaps).toEqual([]);
  });

  it("unions overlapping bars within each method and preserves separated intersections", () => {
    const field = buildFootballField({
      sharePrice: null,
      ranges: [
        range("comps-b", "comps", 100, 105, 110),
        range("comps-a", "comps", 50, 55, 60),
        range("comps-c", "comps", 57, 60, 64),
        range("dcf", "dcf", 55, 80, 105),
        range("lbo", "lbo", 52, 75, 102),
        { ...range("illustrative", "comps", 60, 80, 110), illustrative: true },
      ],
    });
    expect(field.overlap).toBeNull();
    expect(field.overlaps).toEqual([{ low: 55, high: 64 }, { low: 100, high: 102 }]);
  });

  it("reports no agreement when the methods do not overlap, or there is only one", () => {
    const apart = buildFootballField({
      ranges: [range("dcf", "dcf", 80, 100, 120), range("lbo", "lbo", 40, 50, 60)],
      sharePrice: null,
    });
    expect(apart.overlap).toBeNull();
    const alone = buildFootballField({ ranges: [range("dcf", "dcf", 80, 100, 120)], sharePrice: null });
    expect(alone.overlap).toBeNull();
    expect(alone.centralValue).toBe(100);
  });

  it("gives an axis that holds every bar and the share price", () => {
    const field = buildFootballField({
      ranges: [range("dcf", "dcf", 82.4, 100, 118.9), range("lbo", "lbo", 71.3, 80, 96)],
      sharePrice: 131.2,
    });
    expect(field.domain!.min).toBeLessThanOrEqual(71.3);
    expect(field.domain!.max).toBeGreaterThanOrEqual(131.2);
    expect(field.domain!.min).toBeGreaterThanOrEqual(0);
    // Bounds are tidy numbers, not the raw extremes.
    expect(field.domain!.min % 5).toBe(0);
    expect(field.domain!.max % 5).toBe(0);
  });

  it("repairs reversed ends, floors the low end at zero and keeps the centre inside the bar", () => {
    const field = buildFootballField({
      ranges: [range("dcf", "dcf", 120, 150, 80), range("lbo", "lbo", -30, -5, 40)],
      sharePrice: null,
    });
    expect(field.ranges[0]).toMatchObject({ low: 80, mid: 120, high: 120 });
    expect(field.ranges[1]).toMatchObject({ low: 0, mid: 0, high: 40 });
  });

  it("moves a bar with no positive value to the missing list", () => {
    const field = buildFootballField({
      ranges: [range("dcf", "dcf", -50, -20, -10), range("lbo", "lbo", Number.NaN, null, 40), range("comps", "comps", 10, 20, 30)],
      missing: [{ id: "precedents", method: "precedents", label: "Precedents", reason: "No deals entered." }],
      sharePrice: null,
    });
    expect(field.ranges.map((r) => r.id)).toEqual(["comps"]);
    expect(field.missing.map((m) => m.id)).toEqual(["precedents", "dcf", "lbo"]);
  });

  it("draws nothing from nothing", () => {
    const field = buildFootballField({ ranges: [], sharePrice: null });
    expect(field).toMatchObject({ ranges: [], domain: null, overlap: null, centralValue: null, sharePrice: null });
  });

  it("ignores a share price that is not a positive number", () => {
    expect(buildFootballField({ ranges: [], sharePrice: 0 }).sharePrice).toBeNull();
    expect(buildFootballField({ ranges: [], sharePrice: Number.NaN }).sharePrice).toBeNull();
  });
});

describe("what a buyer could pay", () => {
  // A return that falls as the price rises: 25% at a price of 100.
  const returnAt = (price: number): number => 0.25 * (100 / price) ** 0.5;

  it("finds the price at which the return equals the target", () => {
    const result = solveAbilityToPay({ returnAt, targetReturn: 0.25, low: 10, high: 1000 });
    expect(result.reason).toBeNull();
    expect(result.value!).toBeGreaterThan(99.9);
    expect(result.value!).toBeLessThanOrEqual(100);
    // The answer is a price that can actually be paid: it still earns the target.
    expect(returnAt(result.value!)).toBeGreaterThanOrEqual(0.25);
  });

  it("lets a lower target return support a higher price", () => {
    const at25 = solveAbilityToPay({ returnAt, targetReturn: 0.25, low: 10, high: 1000 }).value!;
    const at20 = solveAbilityToPay({ returnAt, targetReturn: 0.2, low: 10, high: 1000 }).value!;
    expect(at20).toBeGreaterThan(at25);
    expect(at20).toBeCloseTo(156.25, 0);
  });

  it("says when no price in the bounds works", () => {
    expect(solveAbilityToPay({ returnAt, targetReturn: 0.9, low: 10, high: 1000 }).reason).toContain("misses");
    expect(solveAbilityToPay({ returnAt, targetReturn: 0.01, low: 10, high: 1000 }).reason).toContain("highest");
    expect(solveAbilityToPay({ returnAt, targetReturn: 0.2, low: 0, high: 1000 }).value).toBeNull();
    expect(solveAbilityToPay({ returnAt: () => null, targetReturn: 0.2, low: 10, high: 1000 }).reason).toContain("cannot be computed");
  });

  it("treats a price the model cannot compute as too high", () => {
    const breaksAbove120 = (price: number): number | null => (price > 120 ? null : returnAt(price));
    const result = solveAbilityToPay({ returnAt: breaksAbove120, targetReturn: 0.2, low: 10, high: 1000 });
    expect(result.value!).toBeGreaterThan(119.9);
    expect(result.value!).toBeLessThanOrEqual(120);
  });
});
