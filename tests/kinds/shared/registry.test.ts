import { describe, expect, it } from "vitest";
import { BUILT_KINDS, companyKind } from "@/data/kinds";
import { KIND_VIEWS } from "@/components/tabs/kinds";
import { KIND_SPECS, specFor } from "@/workspace/kinds";
import { costOfEquity, leveredPeerBeta, COST_OF_EQUITY_CAP, COST_OF_EQUITY_FLOOR } from "@/workspace/kinds/shared";
import { createKindStore } from "@/workspace/kinds/store";
import { UNIVERSE } from "@/data/universe";

const SECTOR_KINDS = ["bank", "insurer", "reit", "parts"] as const;

describe("the kind registry", () => {
  it("has a spec and views for every kind other than operating, each naming its own kind", () => {
    for (const kind of SECTOR_KINDS) {
      expect(specFor(kind).kind).toBe(kind);
      expect(KIND_VIEWS[kind]).toBeDefined();
    }
    expect(Object.keys(KIND_SPECS).sort()).toEqual([...SECTOR_KINDS].sort());
  });

  it("opens a kind only once its spec is built", () => {
    for (const kind of BUILT_KINDS) {
      if (kind === "operating") continue;
      expect(specFor(kind).built, kind).toBe(true);
    }
  });

  it("labels the value tab and the kind's own tool, and gives every built kind its comparables multiples", () => {
    for (const kind of SECTOR_KINDS) {
      const spec = specFor(kind);
      expect(spec.tabs.value.length).toBeGreaterThan(0);
      expect(spec.tabs.fourth.length).toBeGreaterThan(0);
      if (spec.built) expect(spec.compsMultiples.length).toBeGreaterThan(0);
    }
  });

  it("counts 77 members of the index that are not operating companies", () => {
    const counts = { bank: 0, insurer: 0, reit: 0, parts: 0 } as Record<string, number>;
    for (const entry of UNIVERSE.entries) {
      const kind = companyKind(entry);
      if (kind !== "operating") counts[kind]! += 1;
    }
    expect(counts).toEqual({ bank: 26, insurer: 18, reit: 28, parts: 5 });
  });
});

describe("the cost of equity every equity method starts from", () => {
  it("is CAPM held between 8% and 14%", () => {
    expect(costOfEquity(0.04, 1, 0.05)).toEqual({ value: 0.09, bound: null });
    expect(costOfEquity(0.03, 0.5, 0.04)).toEqual({ value: COST_OF_EQUITY_FLOOR, bound: "floor" });
    expect(costOfEquity(0.05, 2.5, 0.05)).toEqual({ value: COST_OF_EQUITY_CAP, bound: "cap" });
  });

  it("takes the peers' median levered beta, Blume-adjusted, and needs three peers measured", () => {
    const beta = (raw: number, monthly?: number) => ({ raw, unlevered: raw * 0.8, observations: 104, end: "2026-12-07", debtToEquity: 0.3, taxRate: 0.21, ...(monthly !== undefined ? { monthly: { raw: monthly, unlevered: monthly * 0.8, observations: 60, end: "2026-12-01" } } : {}) });
    const table: Record<string, ReturnType<typeof beta>> = { A: beta(1.2), B: beta(1.0, 1.4), C: beta(0.8) };
    const result = leveredPeerBeta(["A", "B", "C"], (t) => table[t] ?? null)!;
    // Blended: 1.2, 1.2, 0.8; median 1.2; Blume 0.67 × 1.2 + 0.33.
    expect(result.value).toBeCloseTo(0.67 * 1.2 + 0.33, 3);
    expect(leveredPeerBeta(["A", "B", "D"], (t) => table[t] ?? null)).toBeNull();
  });
});

describe("a kind's workspace store", () => {
  it("edits, undoes, redoes and resets the settings, and keeps the selected figure apart", () => {
    const store = createKindStore({ rate: 0.1 });
    store.getState().edit((s) => ({ ...s, rate: 0.12 }));
    expect(store.getState().settings.rate).toBe(0.12);
    store.getState().edit((s) => ({ ...s }));
    expect(store.getState().past).toHaveLength(1);
    store.getState().undo();
    expect(store.getState().settings.rate).toBe(0.1);
    store.getState().redo();
    store.getState().reset();
    expect(store.getState().settings.rate).toBe(0.1);
    store.getState().select({ id: "x", label: "X", display: "1", source: { kind: "missing", reason: "test" } });
    expect(store.getState().selected?.id).toBe("x");
  });
});
