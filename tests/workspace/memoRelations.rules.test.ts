// =============================================================================
// The memo relations' rules on made-up atoms: the size words and their exact boundaries, ranges, group claims, the
// WACC gap, terminal-share bands, filing tests, missing figures and the refusal to compare across bases. No saved data:
// each case states its own figures, so nothing here moves when a week's data does.
// =============================================================================

import { describe, expect, it } from "vitest";
import {
  decimalsOf, fillSlots, shownValue, slotsIn, type Atom, type AtomUnit, type Basis, type MemoAtoms, type NumberAtom,
} from "@/workspace/memoAtoms";
import {
  BasisError, MeasureError, memoRelations, relate, relateToRange, sizeWord, type MemoEvidence, type Relation,
} from "@/workspace/memoRelations";

/** An atom from its text, as the app would show it. */
function atom(key: string, text: string, options: { unit?: Exclude<AtomUnit, "date">; measure?: string; basis?: Basis; value?: number; phrase?: string } = {}): NumberAtom {
  const unit = options.unit ?? (text.includes("%") ? "percent" : text.includes("$") ? "per-share" : "multiple");
  const shown = shownValue(text, unit)!;
  return {
    key, label: key, phrase: options.phrase ?? `the ${key}`, text, unit, measure: options.measure ?? (unit === "per-share" ? "per-share" : unit === "percent" ? "ebitda-margin" : "multiple:evEbitda"),
    period: "test", basis: options.basis ?? "consolidated", source: { kind: "model", formula: "Made up for the test." },
    value: options.value ?? shown, shown, decimals: decimalsOf(text),
  };
}

const share = (key: string, text: string, value?: number) => atom(key, text, { unit: "per-share", measure: "per-share", value });
const period: Atom = { key: "company.period", label: "Period", phrase: "the reported period", text: "LTM Sep 2026", unit: "date", measure: "period", period: "LTM Sep 2026", basis: "consolidated", source: { kind: "derived", formula: "Test." }, iso: "2026-09-30" };

function evidence(atoms: Atom[], ranges: MemoAtoms["ranges"] = []): MemoEvidence {
  return memoRelations({ ok: true, atoms, ranges, statements: [], context: [], absent: [] });
}

const byKey = (relations: Relation[], key: string) => relations.find((relation) => relation.key === key);

describe("size words", () => {
  it("are close under 3%, wide over 25%, and clear from 3% to 25% with both ends included", () => {
    expect(sizeWord(299, 10_000)).toBe("close");
    expect(sizeWord(300, 10_000)).toBe("clear");
    expect(sizeWord(301, 10_000)).toBe("clear");
    expect(sizeWord(2_500, 10_000)).toBe("clear");
    expect(sizeWord(2_501, 10_000)).toBe("wide");
    expect(sizeWord(-2_501, 10_000)).toBe("wide");
    expect(sizeWord(0, 10_000)).toBe("close");
  });

  it("are not given against a reference of zero or below", () => {
    expect(sizeWord(5, 0)).toBeNull();
    expect(sizeWord(5, -100)).toBeNull();
  });

  it("are read from the figures as shown: $103.00 against $100.00 is exactly 3%, so clear", () => {
    const relation = relate(share("a", "$103.00", 103.004), share("b", "$100.00", 99.996));
    expect(relation).toMatchObject({ direction: "above", size: "clear" });
    expect(relate(share("a", "$102.99"), share("b", "$100.00"))).toMatchObject({ direction: "above", size: "close" });
    expect(relate(share("a", "$125.00"), share("b", "$100.00"))).toMatchObject({ direction: "above", size: "clear" });
    expect(relate(share("a", "$125.01"), share("b", "$100.00"))).toMatchObject({ direction: "above", size: "wide" });
    expect(relate(share("a", "$75.00"), share("b", "$100.00"))).toMatchObject({ direction: "below", size: "clear" });
    expect(relate(share("a", "$74.99"), share("b", "$100.00"))).toMatchObject({ direction: "below", size: "wide" });
  });

  it("call figures equal as shown level and close, whatever their unrounded values", () => {
    const relation = relate(share("a", "$50.00", 50.004), share("b", "$50.00", 49.996));
    expect(relation).toMatchObject({ direction: "level", size: "close" });
    expect(relation.text).toBe("The a, {a}, is level with the b, {b}, as shown.");
  });

  it("compare percentages of different precision on the finer step", () => {
    // 2.50% against 2.4%: 0.10 points on 2.40, about 4.2%: clear.
    const relation = relate(atom("a", "2.50%", { measure: "terminal-growth" }), atom("b", "2.4%", { measure: "terminal-growth" }));
    expect(relation).toMatchObject({ direction: "above", size: "clear" });
  });

  it("give a direction and no size against a negative reference, and say why", () => {
    const relation = relate(atom("a", "2.0%", { measure: "revenue-growth" }), atom("b", "(1.0%)", { measure: "revenue-growth" }));
    expect(relation.direction).toBe("above");
    expect(relation.size).toBeNull();
    expect(relation.unsized).toMatch(/zero or below/);
  });
});

describe("figures as shown", () => {
  it("parse the app's negatives and units", () => {
    expect(shownValue("(1.2%)", "percent")).toBe(-0.012);
    expect(shownValue("24.6%", "percent")).toBe(0.246);
    expect(shownValue("$(1,234) million", "millions")).toBe(-1234);
    expect(shownValue("−7,575 million", "millions")).toBe(-7575);
    expect(shownValue("($3.10)", "per-share")).toBe(-3.1);
    expect(shownValue("12.9x", "multiple")).toBe(12.9);
    expect(shownValue("11.19×", "multiple")).toBe(11.19);
    expect(shownValue("—", "per-share")).toBeNull();
  });
});

describe("bases", () => {
  it("refuse a comparison across two bases", () => {
    const implied = atom("dcf.implied.margin", "24.6%", { basis: "dcf-ex-finance-arm" });
    const ltm = atom("company.ebitdaMargin", "22.2%", { basis: "consolidated" });
    expect(() => relate(implied, ltm)).toThrow(BasisError);
    expect(() => relate(ltm, implied)).toThrow(BasisError);
  });

  it("refuse a comparison of two different measures on one basis", () => {
    expect(() => relate(atom("a", "24.6%", { measure: "ebitda-margin" }), atom("b", "7.3%", { measure: "revenue-growth" }))).toThrow(MeasureError);
  });

  it("are kept when the layer runs: a cross-basis level is listed as refused, never related", () => {
    const result = evidence([
      share("market.price", "$571.11"), share("dcf.value.base", "$472.19"),
      atom("dcf.implied.margin", "24.6%", { basis: "dcf-ex-finance-arm" }),
      atom("dcf.margin.first", "20.2%", { basis: "dcf-ex-finance-arm" }),
      atom("company.ebitdaMargin", "22.2%", { basis: "consolidated" }),
    ]);
    expect(result.relations.map((relation) => relation.key)).toContain("compare:dcf.implied.margin:dcf.margin.first");
    expect(result.relations.map((relation) => relation.key)).not.toContain("compare:dcf.implied.margin:company.ebitdaMargin");
    expect(result.refused.map((refused) => refused.key)).toContain("compare:dcf.implied.margin:company.ebitdaMargin");
  });
});

describe("ranges", () => {
  const low = share("r.low", "$80.00");
  const high = share("r.high", "$120.00");
  const atoms = new Map<string, Atom>([[low.key, low], [high.key, high]]);
  const range = { key: "r", phrase: "test values", low: "r.low", high: "r.high" };

  it("include their ends", () => {
    expect(relateToRange(share("p", "$80.00"), range, atoms)).toMatchObject({ direction: "inside", size: null });
    expect(relateToRange(share("p", "$120.00"), range, atoms)).toMatchObject({ direction: "inside", size: null });
  });

  it("size a figure outside against the nearer end", () => {
    expect(relateToRange(share("p", "$123.60"), range, atoms)).toMatchObject({ direction: "above", size: "clear" });
    expect(relateToRange(share("p", "$123.59"), range, atoms)).toMatchObject({ direction: "above", size: "close" });
    expect(relateToRange(share("p", "$59.99"), range, atoms)).toMatchObject({ direction: "below", size: "wide" });
    expect(relateToRange(share("p", "$60.00"), range, atoms)).toMatchObject({ direction: "below", size: "clear" });
  });
});

describe("group claims", () => {
  const values = (price: string, ...cases: [string, string, string]) => evidence([
    share("market.price", price), share("dcf.value.downside", cases[0]), share("dcf.value.base", cases[1]), share("dcf.value.upside", cases[2]),
  ]);

  it("say all, none, all but one or some, and name the exception", () => {
    const all = values("$200.00", "$80.00", "$100.00", "$150.00");
    expect(byKey(all.relations, "group:dcf-cases:above")).toMatchObject({ direction: "all", group: { count: 3, of: 3 } });
    expect(byKey(all.relations, "group:dcf-cases:below")).toMatchObject({ direction: "none", group: { count: 0, of: 3 } });
    const butOne = values("$120.00", "$80.00", "$100.00", "$150.00");
    const claim = byKey(butOne.relations, "group:dcf-cases:above")!;
    expect(claim).toMatchObject({ direction: "all-but-one", group: { count: 2, of: 3, exceptions: ["compare:market.price:dcf.value.upside"] } });
    expect(claim.text).toBe("The market.price, {market.price}, is above all but one of the three DCF values per share (downside, base and upside cases): not the dcf.value.upside, {dcf.value.upside}.");
    expect(byKey(butOne.relations, "group:dcf-cases:below")).toMatchObject({ direction: "some", group: { count: 1, of: 3 } });
  });

  it("count a level member as on neither side", () => {
    const level = values("$100.00", "$80.00", "$100.00", "$150.00");
    expect(byKey(level.relations, "group:dcf-cases:above")).toMatchObject({ direction: "some", group: { count: 1 } });
    expect(byKey(level.relations, "group:dcf-cases:below")).toMatchObject({ direction: "some", group: { count: 1 } });
  });

  it("are not made over fewer than two members, and never say all but one of two", () => {
    const two = evidence([share("market.price", "$120.00"), share("dcf.value.downside", "$80.00"), share("dcf.value.base", "$150.00")]);
    expect(byKey(two.relations, "group:dcf-cases:above")).toMatchObject({ direction: "some", group: { count: 1, of: 2 } });
    const one = evidence([share("market.price", "$120.00"), share("dcf.value.base", "$150.00")]);
    expect(byKey(one.relations, "group:dcf-cases:above")).toBeUndefined();
    expect(one.unrelated.map((absent) => absent.key)).toContain("group:dcf-cases");
  });
});

describe("the WACC gap", () => {
  it("states the share of the gap a one-point lower WACC closes when the price is above the value", () => {
    const result = evidence([share("market.price", "$120.00"), share("dcf.value.base", "$100.00"), share("dcf.value.waccLower", "$115.00")]);
    const gap = byKey(result.relations, "wacc-gap:market.price:dcf.value.base")!;
    expect(gap.direction).toBe("closes-part");
    expect(result.atoms.find((a) => a.key === "dcf.waccGap.closed")).toMatchObject({ text: "75%", value: 0.75 });
    expect(fillSlots(gap.text, result.atoms)).toBe("A WACC one percentage point lower raises the base-case DCF value per share from $100.00 to $115.00, closing 75% of the gap to the share price, $120.00.");
  });

  it("uses a one-point higher WACC when the price is below the value, and says when the whole gap closes", () => {
    const result = evidence([share("market.price", "$80.00"), share("dcf.value.base", "$100.00"), share("dcf.value.waccHigher", "$78.00")]);
    expect(byKey(result.relations, "wacc-gap:market.price:dcf.value.base")).toMatchObject({ direction: "closes-all" });
  });

  it("has no gap to close when the price equals the value as shown", () => {
    const result = evidence([share("market.price", "$100.00"), share("dcf.value.base", "$100.00"), share("dcf.value.waccLower", "$115.00")]);
    expect(byKey(result.relations, "wacc-gap:market.price:dcf.value.base")).toBeUndefined();
    expect(result.unrelated.map((absent) => absent.key)).toContain("wacc-gap:market.price:dcf.value.base");
  });
});

describe("terminal share", () => {
  const ev = atom("dcf.enterpriseValue", "$1,000 million", { unit: "millions", measure: "enterprise-value" });
  const band = (text: string) => byKey(evidence([ev, atom("dcf.terminalShare", text, { measure: "terminal-share" })]).relations, "terminal-share:dcf.terminalShare")?.direction;

  it("is placed in fixed bands, with each boundary stated", () => {
    expect(band("49%")).toBe("under-half");
    expect(band("50%")).toBe("half-to-three-quarters");
    expect(band("75%")).toBe("half-to-three-quarters");
    expect(band("76%")).toBe("over-three-quarters");
    expect(band("100%")).toBe("over-three-quarters");
    expect(band("101%")).toBe("over-all");
    expect(band("(5%)")).toBe("negative");
  });

  it("is not placed when enterprise value is not above zero", () => {
    const result = evidence([atom("dcf.enterpriseValue", "$(10) million", { unit: "millions", measure: "enterprise-value" }), atom("dcf.terminalShare", "120%", { measure: "terminal-share" })]);
    expect(byKey(result.relations, "terminal-share:dcf.terminalShare")).toBeUndefined();
  });
});

describe("filing tests", () => {
  const base = [period, share("market.price", "$120.00"), share("dcf.value.base", "$100.00")];
  const margins = (first: string, average: string, implied: string, basis: Basis = "consolidated") => [
    atom("company.ebitdaMargin", "20.0%"),
    atom("dcf.margin.first", first, { basis }), atom("dcf.margin.average", average, { basis }), atom("dcf.implied.margin", implied, { basis }),
  ];

  it("say which measure, which period and which way strengthens or weakens the case, with thresholds only from atoms", () => {
    const result = evidence([...base, ...margins("20.0%", "21.0%", "25.0%")]);
    const test = result.filingTests.find((t) => t.key === "filing.margin")!;
    expect(test.strengthens).toEqual({ atom: "dcf.margin.first", side: "at-or-below" });
    expect(test.weakens).toEqual({ atom: "dcf.implied.margin", side: "at-or-above" });
    expect(test.atoms).toEqual(["company.ebitdaMargin", "company.period", "dcf.implied.margin", "dcf.margin.first", "dcf.value.base", "market.price"]);
    expect(fillSlots(test.text, result.atoms)).toBe("Next filing: the EBITDA margin, with EBITDA adjusted as here, for the twelve months to the first quarter or year the company reports after LTM Sep 2026. "
      + "It is 20.0% over LTM Sep 2026. A reading at or below 20.0%, the base case's first-year margin, would strengthen the base case's lower value, $100.00, against the share price, $120.00; "
      + "a reading at or above 25.0%, the margin the share price implies, would weaken it. A reading between the two settles neither.");
  });

  it("follow the levels, not the value's direction: when the price implies less, a reading at or above the base case strengthens it", () => {
    const result = evidence([period, share("market.price", "$80.00"), share("dcf.value.base", "$100.00"), ...margins("20.0%", "21.0%", "17.0%")]);
    const test = result.filingTests.find((t) => t.key === "filing.margin")!;
    expect(test.strengthens.side).toBe("at-or-above");
    expect(test.weakens.side).toBe("at-or-below");
    expect(test.text).toContain("the base case's higher value");
  });

  it("are not written on thresholds from another basis", () => {
    const result = evidence([...base, ...margins("20.0%", "21.0%", "25.0%", "dcf-ex-finance-arm")]);
    expect(result.filingTests.map((t) => t.key)).not.toContain("filing.margin");
    expect(result.refused.map((r) => r.key)).toContain("filing.margin");
  });

  it("are not written when one year cannot separate the levels", () => {
    // The first year above the implied margin, the forecast's average below it.
    const crossed = evidence([...base, ...margins("26.0%", "21.0%", "25.0%")]);
    expect(crossed.filingTests).toEqual([]);
    expect(crossed.unrelated.find((u) => u.key === "filing.margin")?.reason).toMatch(/other side/);
    const equal = evidence([...base, ...margins("25.0%", "21.0%", "25.0%")]);
    expect(equal.filingTests).toEqual([]);
  });

  it("are not written without a gap between the price and the value", () => {
    const result = evidence([period, share("market.price", "$100.00"), share("dcf.value.base", "$100.00"), ...margins("20.0%", "21.0%", "25.0%")]);
    expect(result.filingTests).toEqual([]);
  });
});

describe("missing figures", () => {
  it("give no relation, and are listed as absent, never compared as zero", () => {
    const result = evidence([share("market.price", "$120.00"), share("dcf.value.base", "$100.00")]);
    expect(result.relations.some((relation) => relation.atoms.includes("dcf.value.upside"))).toBe(false);
    expect(result.unrelated).toContainEqual({ key: "compare:market.price:dcf.value.upside", reason: "dcf.value.upside is absent, so nothing is compared with it." });
    expect(result.filingTests).toEqual([]);
  });
});

describe("sentences", () => {
  it("carry no typed digit: every figure is a slot, and every slot names an atom", () => {
    const result = evidence([
      period, share("market.price", "$120.00"), share("dcf.value.base", "$100.00"), share("dcf.value.downside", "$70.00"), share("dcf.value.upside", "$140.00"),
      share("dcf.value.waccLower", "$118.00"), share("dcf.value.waccHigher", "$85.00"),
      ...[["evEbitda", "$90.00", "$130.00", "$110.00"], ["evRevenue", "$60.00", "$95.00", "$75.00"]].flatMap(([kind, low, high, median]) => [
        share(`peers.${kind}.value.low`, low!), share(`peers.${kind}.value.high`, high!), share(`peers.${kind}.value.median`, median!),
      ]),
      atom("dcf.margin.first", "20.0%"), atom("dcf.margin.average", "21.0%"), atom("dcf.implied.margin", "25.0%"), atom("company.ebitdaMargin", "20.0%"),
    ], ["evEbitda", "evRevenue"].map((kind) => ({ key: `peers.${kind}.value`, phrase: `values on ${kind}`, low: `peers.${kind}.value.low`, high: `peers.${kind}.value.high` })));
    const keys = new Set(result.atoms.map((a) => a.key));
    for (const text of [...result.relations.map((r) => r.text), ...result.filingTests.map((t) => t.text)]) {
      expect(text.replace(/\{[^}]+\}/g, "")).not.toMatch(/\d/);
      for (const key of slotsIn(text)) expect(keys.has(key)).toBe(true);
    }
  });
});
