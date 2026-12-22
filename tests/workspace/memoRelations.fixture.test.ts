// =============================================================================
// Named values, frozen. tests/fixtures/memoRelations/dec18.json holds the memo atoms and the DCF engine's own inputs for
// a few companies on the Dec 18, 2026 saved data (npm run memos:inspect -- --fixture ...), so these tests read the same
// figures whatever later weeks' data says. Deere is held in the published release; its entry was captured with the hold
// lifted, for the basis check only.
//
// The expected values come from the engine run here on the frozen inputs, or are stated from the plan's own figures
// (report-v2 section 3, report-v3 point 6): never from the relation code.
// =============================================================================

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { calculateDCF } from "@/engines/dcf/engine";
import type { DCFAssumptions, DcfHistoricals } from "@/engines/dcf/types";
import { percent } from "@/workspace/format";
import { fillSlots, type Atom, type MemoAtoms, type NumberAtom } from "@/workspace/memoAtoms";
import { BasisError, memoRelations, relate, type MemoEvidence } from "@/workspace/memoRelations";

interface Frozen {
  holdsLifted?: boolean;
  atoms: MemoAtoms;
  engine: {
    historicals: DcfHistoricals;
    assumptions: DCFAssumptions;
    output: { impliedSharePrice: number; impliedEbitdaMargin: number | null; impliedRevenueCAGR: number | null; projectedMargins: number[] };
  };
}

const fixture: { companies: Record<string, Frozen> } = JSON.parse(readFileSync(join(__dirname, "../fixtures/memoRelations/dec18.json"), "utf8"));
const company = (ticker: string): Frozen => {
  const frozen = fixture.companies[ticker];
  if (!frozen) throw new Error(`${ticker} is not in the fixture.`);
  return frozen;
};
const atomsOf = (ticker: string) => new Map<string, Atom>(company(ticker).atoms.atoms.map((atom) => [atom.key, atom]));
const numberAtom = (ticker: string, key: string): NumberAtom => {
  const atom = atomsOf(ticker).get(key);
  if (!atom || atom.unit === "date") throw new Error(`${ticker} has no ${key}.`);
  return atom;
};
const evidenceOf = (ticker: string): MemoEvidence => memoRelations(company(ticker).atoms);

/** The DCF with every projected year's EBITDA margin moved to one margin, through the cost of revenue, as the engine's search moves it. */
function dcfAtMargin(frozen: Frozen, margin: number) {
  const { historicals, assumptions, output } = frozen.engine;
  // A year past the list's end takes its last entry, as the engine reads it.
  const cogs = (i: number) => assumptions.cogsPercent.length ? assumptions.cogsPercent[Math.min(i, assumptions.cogsPercent.length - 1)]! : 0;
  const moved = { ...assumptions, cogsPercent: output.projectedMargins.map((m, i) => cogs(i) + (m - margin)) };
  return calculateDCF(historicals, moved);
}

describe("the frozen engine inputs", () => {
  it.each(Object.keys(fixture.companies))("reproduce %s's base case and the atoms it gives", (ticker) => {
    const frozen = company(ticker);
    const run = calculateDCF(frozen.engine.historicals, frozen.engine.assumptions);
    // No valuation change: the engine on the frozen inputs gives what the memo read on Dec 18.
    expect(run.impliedSharePrice).toBe(frozen.engine.output.impliedSharePrice);
    expect(run.reverseDCF.impliedEbitdaMargin ?? null).toBe(frozen.engine.output.impliedEbitdaMargin);
    expect(run.projectedFinancials.map((year) => year.ebitdaMargin)).toEqual(frozen.engine.output.projectedMargins);
    const atoms = atomsOf(ticker);
    expect((atoms.get("dcf.value.base") as NumberAtom).value).toBe(run.impliedSharePrice);
    expect((atoms.get("market.price") as NumberAtom).value).toBe(frozen.engine.historicals.currentPrice);
    expect((atoms.get("dcf.margin.first") as NumberAtom).value).toBe(run.projectedFinancials[0]!.ebitdaMargin);
    expect((atoms.get("dcf.margin.final") as NumberAtom).value).toBe(run.projectedFinancials.at(-1)!.ebitdaMargin);
    const margins = run.projectedFinancials.map((year) => year.ebitdaMargin);
    expect((atoms.get("dcf.margin.average") as NumberAtom).value).toBeCloseTo(margins.reduce((a, b) => a + b, 0) / margins.length, 12);
  });
});

describe("the EBITDA margin the share price implies", () => {
  // The plan's figures (report-v2 section 3; report-v3 point 6 for Deere and GM). Deere's 29.7% is on the Dec 18 close
  // with its hold lifted: held, the published release carries it on the Dec 11 price, and memoAtoms refuses it.
  it.each([["CIEN", "56.6%", "consolidated"], ["CARR", "16.1%", "consolidated"], ["AMAT", "67.0%", "consolidated"], ["CAT", "24.6%", "dcf-ex-finance-arm"], ["DE", "29.7%", "dcf-ex-finance-arm"], ["GM", "7.9%", "dcf-ex-finance-arm"]])(
    "is %s's %s, on the %s basis, and returns the share price within a cent", (ticker, text, basis) => {
      const frozen = company(ticker);
      const implied = numberAtom(ticker, "dcf.implied.margin");
      expect(implied).toMatchObject({ text, basis, unit: "percent", measure: "ebitda-margin" });
      expect(implied.value).toBe(frozen.engine.output.impliedEbitdaMargin);
      expect(percent(implied.value)).toBe(text);
      expect(implied.assumes).toMatch(/^One EBITDA margin held in every projected year/);
      // Re-run the DCF with that one margin in every year: the value per share is the share price.
      const run = dcfAtMargin(frozen, implied.value);
      expect(Math.abs(run.impliedSharePrice - frozen.engine.historicals.currentPrice)).toBeLessThan(0.01);
    });

  it.each(["AMD", "ANET", "AVGO", "KLAC"])("is absent for %s, whose DCF has no such margin, and nothing compares it", (ticker) => {
    const frozen = company(ticker);
    expect(calculateDCF(frozen.engine.historicals, frozen.engine.assumptions).reverseDCF.impliedEbitdaMargin ?? null).toBeNull();
    expect(atomsOf(ticker).has("dcf.implied.margin")).toBe(false);
    expect(frozen.atoms.absent.find((absent) => absent.key === "dcf.implied.margin")?.reason).toMatch(/^No single EBITDA margin/);
    // At the search's ends the DCF is on one side of the price: no margin in between returns it.
    const low = dcfAtMargin(frozen, -0.5).impliedSharePrice - frozen.engine.historicals.currentPrice;
    const high = dcfAtMargin(frozen, 0.95).impliedSharePrice - frozen.engine.historicals.currentPrice;
    expect(Math.sign(low)).toBe(Math.sign(high));
    const evidence = evidenceOf(ticker);
    expect(evidence.relations.some((relation) => relation.atoms.includes("dcf.implied.margin"))).toBe(false);
    expect(evidence.filingTests.some((test) => test.atoms.includes("dcf.implied.margin"))).toBe(false);
    expect(JSON.stringify(evidence)).not.toMatch(/NaN/);
  });
});

describe("Caterpillar", () => {
  it("compares its 24.6% implied margin only with the DCF's 20.2%, 21.1% and their 20.7% average", () => {
    const evidence = evidenceOf("CAT");
    const atoms = new Map(evidence.atoms.map((atom) => [atom.key, atom]));
    const compared = evidence.relations.filter((relation) => relation.kind === "compare" && relation.atoms.includes("dcf.implied.margin"));
    expect(compared.map((relation) => relation.key).sort()).toEqual([
      "compare:dcf.implied.margin:dcf.margin.average", "compare:dcf.implied.margin:dcf.margin.final", "compare:dcf.implied.margin:dcf.margin.first",
    ]);
    expect(compared.map((relation) => atoms.get(relation.atoms.find((key) => key !== "dcf.implied.margin")!)!.text).sort()).toEqual(["20.2%", "20.7%", "21.1%"]);
    for (const relation of compared) expect(relation).toMatchObject({ direction: "above", size: "clear", basis: "dcf-ex-finance-arm" });
    expect(fillSlots(compared.find((r) => r.key.endsWith("average"))!.text, atoms))
      .toBe("The EBITDA margin the share price implies, 24.6%, is above the base case's average EBITDA margin over the forecast, 20.7%, by a clear margin.");
    // Its consolidated margins, 22.2% over the last twelve months and the 23.0% three-year average, are refused.
    expect(evidence.refused.map((refused) => refused.key)).toEqual(expect.arrayContaining([
      "compare:dcf.implied.margin:company.ebitdaMargin", "compare:dcf.implied.margin:history.margin.average",
    ]));
    expect(atoms.get("company.ebitdaMargin")).toMatchObject({ text: "22.2%", basis: "consolidated" });
    expect(atoms.get("history.margin.average")).toMatchObject({ text: "23.0%", basis: "consolidated" });
    const group = evidence.relations.find((relation) => relation.key === "group:implied-margin-levels:above")!;
    expect(group).toMatchObject({ direction: "all", group: { count: 3, of: 3 } });
  });

  it("refuses, by code, to relate its implied margin to its consolidated margin", () => {
    expect(() => relate(numberAtom("CAT", "dcf.implied.margin"), numberAtom("CAT", "company.ebitdaMargin"))).toThrow(BasisError);
    expect(() => relate(numberAtom("CAT", "history.margin.average"), numberAtom("CAT", "dcf.margin.first"))).toThrow(BasisError);
  });

  it("tests its next filing on revenue growth only: the reported margin is consolidated, the thresholds are not", () => {
    const evidence = evidenceOf("CAT");
    expect(evidence.filingTests.map((test) => test.key)).toEqual(["filing.growth"]);
    expect(evidence.filingTests[0]).toMatchObject({
      basis: "consolidated", strengthens: { atom: "dcf.growth.first", side: "at-or-below" }, weakens: { atom: "dcf.implied.growth", side: "at-or-above" },
    });
    const atoms = new Map(evidence.atoms.map((atom) => [atom.key, atom]));
    expect([atoms.get("dcf.growth.first")!.text, atoms.get("dcf.implied.growth")!.text]).toEqual(["7.3%", "10.2%"]);
    expect(evidence.refused.find((refused) => refused.key === "filing.margin")?.reason).toMatch(/dcf-ex-finance-arm/);
  });

  it("states how much of the gap a one-point lower WACC closes, from the values as shown", () => {
    const evidence = evidenceOf("CAT");
    const atoms = new Map(evidence.atoms.map((atom) => [atom.key, atom]));
    expect([atoms.get("market.price")!.text, atoms.get("dcf.value.base")!.text, atoms.get("dcf.value.waccLower")!.text]).toEqual(["$571.11", "$472.19", "$568.66"]);
    // (568.66 − 472.19) ÷ (571.11 − 472.19) = 96.47 ÷ 98.92 = 97.5%, shown as 98%.
    expect(atoms.get("dcf.waccGap.closed")!.text).toBe("98%");
    expect(evidence.relations.find((relation) => relation.kind === "wacc-gap")).toMatchObject({ direction: "closes-part" });
  });
});

describe("the captives' bases", () => {
  it.each(["CAT", "DE", "GM"])("put %s's DCF margins on the DCF's basis and its reported margin on the consolidated one", (ticker) => {
    const atoms = atomsOf(ticker);
    for (const key of ["dcf.margin.first", "dcf.margin.final", "dcf.margin.average", "dcf.implied.margin", "dcf.enterpriseValue", "dcf.wacc"]) {
      expect(atoms.get(key)?.basis).toBe("dcf-ex-finance-arm");
    }
    for (const key of ["company.ebitdaMargin", "company.revenue", "dcf.implied.growth", "dcf.growth.first", "market.price", "dcf.value.base"]) {
      expect(atoms.get(key)?.basis).toBe("consolidated");
    }
    expect(atoms.get("company.claims")?.basis).toBe("net-of-finance-receivables");
    const evidence = evidenceOf(ticker);
    for (const relation of evidence.relations.filter((r) => r.kind === "compare" || r.kind === "range")) {
      expect(new Set(relation.atoms.map((key) => evidence.atoms.find((atom) => atom.key === key)!.basis)).size).toBe(1);
    }
  });
});

describe("the frozen companies' evidence", () => {
  it.each(Object.keys(fixture.companies))("is the same for %s whatever order its atoms come in", (ticker) => {
    const frozen = company(ticker).atoms;
    const once = memoRelations(frozen);
    const reversed = memoRelations({ ...frozen, atoms: [...frozen.atoms].reverse(), ranges: [...frozen.ranges].reverse() });
    expect(reversed).toEqual(once);
    // Run again on its own output, it gives the same evidence.
    expect(memoRelations(once)).toEqual(once);
    expect(new Set(once.relations.map((relation) => relation.key)).size).toBe(once.relations.length);
    expect(new Set(once.atoms.map((atom) => atom.key)).size).toBe(once.atoms.length);
    expect(once.filingTests.length).toBeLessThanOrEqual(2);
  });

  it("gives Mosaic a margin test and a growth test on its own figures", () => {
    const evidence = evidenceOf("MOS");
    const atoms = new Map(evidence.atoms.map((atom) => [atom.key, atom]));
    const margin = evidence.filingTests.find((test) => test.key === "filing.margin")!;
    expect([atoms.get(margin.strengthens.atom)!.text, atoms.get(margin.weakens.atom)!.text]).toEqual(["16.0%", "17.5%"]);
    expect(margin).toMatchObject({ now: "company.ebitdaMargin", strengthens: { side: "at-or-below" }, weakens: { side: "at-or-above" } });
    expect(evidence.filingTests.map((test) => test.key).sort()).toEqual(["filing.growth", "filing.margin"]);
  });
});
