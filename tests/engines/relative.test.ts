import { describe, expect, it } from "vitest";
import {
  calculateComps,
  enterpriseValue,
  MINIMUM_PEERS,
  tradingMultiples,
  type Peer,
  type Subject,
} from "@/engines/comps/engine";
import { calculatePrecedents, dealMultiples, type Deal, type PrecedentSubject } from "@/engines/precedents/engine";
import { percentile, statistics } from "@/engines/shared/statistics";

describe("summary statistics", () => {
  it("matches a spreadsheet's inclusive quartiles", () => {
    // QUARTILE.INC({1,2,3,4,5,6,7,8}, 1..3) = 2.75, 4.5, 6.25
    const summary = statistics([8, 1, 7, 2, 6, 3, 5, 4])!;
    expect(summary.lowerQuartile).toBeCloseTo(2.75, 12);
    expect(summary.median).toBeCloseTo(4.5, 12);
    expect(summary.upperQuartile).toBeCloseTo(6.25, 12);
    expect(summary.mean).toBeCloseTo(4.5, 12);
    expect(summary.min).toBe(1);
    expect(summary.max).toBe(8);
    expect(summary.count).toBe(8);
  });

  it("ignores missing and non-finite values", () => {
    const summary = statistics([null, 10, undefined, Number.NaN, 20, Number.POSITIVE_INFINITY])!;
    expect(summary.count).toBe(2);
    expect(summary.median).toBe(15);
  });

  it("returns null when nothing is left", () => {
    expect(statistics([])).toBeNull();
    expect(statistics([null, Number.NaN])).toBeNull();
  });

  it("gives a single value for every statistic of a one-item list", () => {
    const summary = statistics([7])!;
    expect([summary.min, summary.lowerQuartile, summary.median, summary.upperQuartile, summary.max]).toEqual([7, 7, 7, 7, 7]);
  });

  it("keeps the quartiles in order", () => {
    const summary = statistics([3.1, 9.4, 12.2, 4.4, 30, 8.8, 7.1])!;
    expect(summary.min).toBeLessThanOrEqual(summary.lowerQuartile);
    expect(summary.lowerQuartile).toBeLessThanOrEqual(summary.median);
    expect(summary.median).toBeLessThanOrEqual(summary.upperQuartile);
    expect(summary.upperQuartile).toBeLessThanOrEqual(summary.max);
  });

  it("clamps the fraction to the ends of the list", () => {
    expect(percentile([1, 2, 3], -1)).toBe(1);
    expect(percentile([1, 2, 3], 2)).toBe(3);
    expect(percentile([], 0.5)).toBeNaN();
  });
});

const peer = (ticker: string, fields: Partial<Peer>): Peer => ({
  ticker,
  name: ticker,
  marketValue: 1000,
  netDebtAndOtherClaims: 200,
  revenue: 600,
  ebitda: 120,
  ebit: 100,
  netIncome: 50,
  ...fields,
});

const subject: Subject = {
  revenue: 500,
  ebitda: 100,
  ebit: 80,
  netIncome: 40,
  netDebtAndOtherClaims: 150,
  dilutedShares: 10,
};

describe("trading comparables", () => {
  it("computes enterprise value and the four multiples", () => {
    const p = peer("A", {});
    expect(enterpriseValue(p)).toBe(1200);
    expect(tradingMultiples(p)).toEqual({
      evRevenue: 2,
      evEbitda: 10,
      evEbit: 12,
      priceEarnings: 20,
    });
  });

  it("treats a net cash position as lowering enterprise value", () => {
    expect(enterpriseValue(peer("A", { netDebtAndOtherClaims: -300 }))).toBe(700);
  });

  it("gives no multiple on a zero, negative or missing denominator", () => {
    const multiples = tradingMultiples(peer("A", { ebitda: -5, ebit: 0, netIncome: null }));
    expect(multiples.evEbitda).toBeNull();
    expect(multiples.evEbit).toBeNull();
    expect(multiples.priceEarnings).toBeNull();
    expect(multiples.evRevenue).toBe(2);
  });

  it("gives no multiples at all without a market value", () => {
    const multiples = tradingMultiples(peer("A", { marketValue: null }));
    expect(Object.values(multiples).every((value) => value === null)).toBe(true);
  });

  it("applies the peers' quartiles to the company's own figures", () => {
    // EV/EBITDA of 8x, 10x and 12x: quartiles 9x, 10x, 11x.
    const peers = [
      peer("A", { marketValue: 760, netDebtAndOtherClaims: 200, ebitda: 120 }),
      peer("B", { marketValue: 1000, netDebtAndOtherClaims: 200, ebitda: 120 }),
      peer("C", { marketValue: 1240, netDebtAndOtherClaims: 200, ebitda: 120 }),
    ];
    const result = calculateComps(subject, peers);
    const range = result.implied.find((r) => r.kind === "evEbitda")!;
    expect(range.low.multiple).toBeCloseTo(9, 12);
    expect(range.mid.multiple).toBeCloseTo(10, 12);
    expect(range.high.multiple).toBeCloseTo(11, 12);
    // 100 of EBITDA × 10x = 1,000 EV; less 150 of net debt = 850; over 10 shares = 85.
    expect(range.mid.enterpriseValue).toBeCloseTo(1000, 9);
    expect(range.mid.equityValue).toBeCloseTo(850, 9);
    expect(range.mid.perShare).toBeCloseTo(85, 9);
    expect(range.low.perShare!).toBeLessThan(range.mid.perShare!);
    expect(range.mid.perShare!).toBeLessThan(range.high.perShare!);
  });

  it("values the equity directly from an earnings multiple", () => {
    const peers = [
      peer("A", { marketValue: 900, netIncome: 50 }),
      peer("B", { marketValue: 1000, netIncome: 50 }),
      peer("C", { marketValue: 1100, netIncome: 50 }),
    ];
    const range = calculateComps(subject, peers).implied.find((r) => r.kind === "priceEarnings")!;
    // 40 of net income × 20x = 800 of equity, with no net debt taken off.
    expect(range.mid.enterpriseValue).toBeNull();
    expect(range.mid.equityValue).toBeCloseTo(800, 9);
    expect(range.mid.perShare).toBeCloseTo(80, 9);
  });

  it("recovers a company's own price when its peers are copies of it", () => {
    const self: Peer = {
      ticker: "SELF",
      name: "Self",
      marketValue: 850,
      netDebtAndOtherClaims: subject.netDebtAndOtherClaims,
      revenue: subject.revenue,
      ebitda: subject.ebitda,
      ebit: subject.ebit,
      netIncome: subject.netIncome,
    };
    const result = calculateComps(subject, [self, self, self]);
    expect(result.implied).toHaveLength(4);
    for (const range of result.implied) expect(range.mid.perShare).toBeCloseTo(85, 9);
  });

  it("says why a multiple gave no range", () => {
    const tooFew = calculateComps(subject, [peer("A", {}), peer("B", {})]);
    expect(tooFew.implied).toHaveLength(0);
    expect(tooFew.notes).toHaveLength(4);
    expect(tooFew.notes[0]).toContain(`at least ${MINIMUM_PEERS}`);

    const lossMaking = calculateComps({ ...subject, ebitda: -10 }, [peer("A", {}), peer("B", {}), peer("C", {})]);
    expect(lossMaking.implied.some((r) => r.kind === "evEbitda")).toBe(false);
    expect(lossMaking.notes.some((note) => note.startsWith("EV / EBITDA") && note.includes("negative"))).toBe(true);
  });

  it("states no value per share without a share count", () => {
    const result = calculateComps({ ...subject, dilutedShares: null }, [peer("A", {}), peer("B", {}), peer("C", {})]);
    expect(result.implied.every((r) => r.mid.perShare === null && Number.isFinite(r.mid.equityValue))).toBe(true);
  });

  it("does not depend on the order of the peers", () => {
    const peers = [peer("A", { ebitda: 90 }), peer("B", { ebitda: 150 }), peer("C", { ebitda: 110 }), peer("D", { ebitda: 70 })];
    const forward = calculateComps(subject, peers);
    const backward = calculateComps(subject, [...peers].reverse());
    expect(backward.statistics).toEqual(forward.statistics);
    expect(backward.implied).toEqual(forward.implied);
  });
});

const deal = (id: string, fields: Partial<Deal>): Deal => ({
  id,
  target: `Target ${id}`,
  acquirer: `Acquirer ${id}`,
  announced: "2024-01-15",
  enterpriseValue: 1200,
  equityValue: 1000,
  revenue: 600,
  ebitda: 100,
  premium: 0.3,
  consideration: "cash",
  ...fields,
});

const target: PrecedentSubject = {
  revenue: 500,
  ebitda: 100,
  netDebtAndOtherClaims: 150,
  dilutedShares: 10,
  sharePrice: 60,
};

describe("an incomplete equity bridge", () => {
  it("preserves price-based methods and withholds EV methods until claims are known", () => {
    const unknown = { netDebtAndOtherClaims: null };
    expect(enterpriseValue(peer("missing", unknown))).toBeNull();
    expect(enterpriseValue(peer("no debt", { netDebtAndOtherClaims: 0 }))).toBe(1000);
    const ids = ["a", "b", "c"];
    const comps = calculateComps({ ...subject, ...unknown }, ids.map((id) => peer(id, {})));
    expect(comps.implied.map((row) => row.kind)).toEqual(["priceEarnings"]);
    const deals = calculatePrecedents({ ...target, ...unknown }, ids.map((id) => deal(id, {})));
    expect(deals.implied.map((row) => row.method)).toEqual(["premium"]);
  });
});

describe("precedent transactions", () => {
  it("computes each deal's multiples", () => {
    expect(dealMultiples(deal("1", {}))).toEqual({ evRevenue: 2, evEbitda: 12 });
    expect(dealMultiples(deal("1", { ebitda: null }))).toEqual({ evRevenue: 2, evEbitda: null });
  });

  it("applies the deals' quartiles to the company", () => {
    // EV/EBITDA of 10x, 12x and 14x: quartiles 11x, 12x, 13x. Premiums 20%, 30%, 40%.
    const deals = [
      deal("1", { enterpriseValue: 1000, premium: 0.2 }),
      deal("2", { enterpriseValue: 1200, premium: 0.3 }),
      deal("3", { enterpriseValue: 1400, premium: 0.4 }),
    ];
    const result = calculatePrecedents(target, deals);
    const ebitda = result.implied.find((r) => r.method === "evEbitda")!;
    expect(ebitda.applied).toEqual({ low: 11, mid: 12, high: 13 });
    // (100 × 12 − 150) / 10 = 105
    expect(ebitda.mid).toBeCloseTo(105, 9);
    expect(ebitda.low).toBeCloseTo(95, 9);
    expect(ebitda.high).toBeCloseTo(115, 9);

    const premium = result.implied.find((r) => r.method === "premium")!;
    expect(premium.mid).toBeCloseTo(78, 9);
    expect(premium.low).toBeCloseTo(75, 9);
    expect(premium.high).toBeCloseTo(81, 9);
  });

  it("leaves out the premium method when there is no share price", () => {
    const deals = [deal("1", {}), deal("2", {}), deal("3", {})];
    const result = calculatePrecedents({ ...target, sharePrice: null }, deals);
    expect(result.implied.some((r) => r.method === "premium")).toBe(false);
    expect(result.notes.some((note) => note.startsWith("Offer premium") && note.includes("no share price"))).toBe(true);
  });

  it("needs three deals for a method, counting only deals that state the figure", () => {
    const deals = [deal("1", {}), deal("2", {}), deal("3", { ebitda: null, premium: null })];
    const result = calculatePrecedents(target, deals);
    expect(result.implied.map((r) => r.method)).toEqual(["evRevenue"]);
    expect(result.notes).toHaveLength(3);
    expect(result.notes.join(" ")).toContain("Verify their terms and completion separately");
    expect(result.statistics.evEbitda?.count).toBe(2);
  });

  it("returns nothing, with reasons, for an empty table", () => {
    const result = calculatePrecedents(target, []);
    expect(result.implied).toHaveLength(0);
    expect(result.notes).toHaveLength(3);
    expect(result.statistics.evEbitda).toBeNull();
  });

  it("states no value per share without a share count", () => {
    const deals = [deal("1", {}), deal("2", {}), deal("3", {})];
    const result = calculatePrecedents({ ...target, dilutedShares: null }, deals);
    expect(result.implied.map((r) => r.method)).toEqual(["premium"]);
  });
});
