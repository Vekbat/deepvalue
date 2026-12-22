// =============================================================================
// What a memo may be told about two figures it used to misread (step 5, Dec 21, 2026): the DCF's exit multiple, which is
// a fact only where the terminal value uses one, and the price the sponsor's returns are earned from. On frozen inputs.
// =============================================================================

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fillSlots, memoAtoms, memoInputFor, type MemoWorkspace, type NumberAtom } from "@/workspace/memoAtoms";
import type { MemoFactsInput } from "@/workspace/memoFacts";
import { memoEvidence, memoPrompt, memoRelations, type MemoEvidence } from "@/workspace/memoRelations";

const { companies }: { companies: Record<string, { workspace: MemoWorkspace }> } = JSON.parse(readFileSync(join(__dirname, "../fixtures/memoRelations/dec18.json"), "utf8"));
type Change = (inputs: MemoFactsInput["inputs"]) => Partial<MemoFactsInput["inputs"]>;
const evidence = (ticker: string, change: Change = () => ({})): MemoEvidence => {
  const input = memoInputFor(companies[ticker]!.workspace)!;
  const e = memoEvidence("operating", { ...input, inputs: { ...input.inputs, ...change(input.inputs) } });
  if (!e.ok) throw new Error(e.refused.reason);
  return e;
};
const atom = (e: MemoEvidence, key: string) => e.atoms.find((a) => a.key === key) as NumberAtom | undefined;
const stated = (e: MemoEvidence) => { const s = e.statements.find((x) => x.kind === "entry-price"); return s && fillSlots(s.text, new Map(e.atoms.map((a) => [a.key, a]))); };
/** Another deal, with every output worked out from it: a premium changed beside the old deal's outputs would prove nothing. */
const withDeal = (ticker: string, over: Partial<MemoFactsInput["inputs"]["deal"]>): MemoEvidence => {
  const { workspace } = companies[ticker]!;
  const e = memoEvidence("operating", memoInputFor({ ...workspace, defaults: { ...workspace.defaults, deal: { ...workspace.defaults.deal, ...over } } }));
  if (!e.ok) throw new Error(e.refused.reason);
  return e;
};

describe("the DCF's exit multiple", () => {
  it("is left out of every frozen company's evidence, whose terminal values use perpetuity growth, and the buyout's stays", () => {
    for (const ticker of Object.keys(companies)) {
      const e = evidence(ticker);
      expect(atom(e, "dcf.exitMultiple"), ticker).toBeUndefined();
      expect(e.absent.map((a) => a.key), ticker).toContain("dcf.exitMultiple");
      expect(e.relations.some((r) => r.atoms.includes("dcf.exitMultiple")), ticker).toBe(false);
    }
    expect(atom(evidence("TKO"), "lbo.exitMultiple")!.phrase).toMatch(/^the buyout's/);
  });

  it.each(["exitMultiple", "blended"] as const)("is given where the terminal value uses it: %s", (terminalValueMethod) => {
    const e = evidence("AMAT", (inputs) => ({ dcf: { ...inputs.dcf, terminalValueMethod } }));
    expect(atom(e, "dcf.exitMultiple")).toBeDefined();
    expect(e.absent.map((a) => a.key)).not.toContain("dcf.exitMultiple");
  });
});

describe("the sponsor's entry price", () => {
  it("is the model's own premium over the share price, with the multiple it comes to", () => {
    const e = evidence("TKO"), { deal: own } = memoInputFor(companies.TKO!.workspace)!.inputs;
    expect(own.entryMode).toBe("premium");
    expect(atom(e, "lbo.entryPremium")).toMatchObject({ value: own.premiumPct, shown: 0.3, text: "30.0%", unit: "percent", basis: "buyout" });
    expect(stated(e)).toBe(`The sponsor's returns assume buying the company at a price 30.0% above the share price, or ${atom(e, "lbo.entryMultiple")!.text} EBITDA, and not at the share price.`);
    const prompt = memoPrompt(e).split("\n").filter((l) => l.includes("(from the entry price, not the share price)"));
    expect(prompt.length).toBe(e.atoms.filter((a) => a.key.startsWith("lbo.irr.") || a.key === "lbo.moic").length);
    expect(prompt.length).toBeGreaterThan(0);
  });

  // TKO's own figures: 24.39x EBITDA at the share price of $212.88. A premium moves the equity bought and not the debt taken on.
  it.each([
    [0.3, "at a price 30.0% above the share price, or 31.0x EBITDA, and not at the share price.", 31.0256],
    [-0.1, "at a price 10.0% below the share price, or 22.2x EBITDA, and not at the share price.", 22.1791],
    [0, "at the share price itself, or 24.4x EBITDA.", 24.3907],
    // Too small to print, and still not the share price itself.
    [0.0004, "at almost exactly the share price, or 24.4x EBITDA.", 24.3996],
    [-0.0004, "at almost exactly the share price, or 24.4x EBITDA.", 24.3819],
  ])("is worded for a premium of %d, with the multiple that premium comes to", (premiumPct, words, multiple) => {
    const e = withDeal("TKO", { premiumPct });
    expect(stated(e)).toBe(`The sponsor's returns assume buying the company ${words}`);
    expect(atom(e, "lbo.entryMultiple")!.value).toBeCloseTo(multiple, 3);
    expect(!!atom(e, "lbo.entryPremium")).toBe(Math.abs(premiumPct) >= 0.001);
  });

  it("is left out where the entry is a multiple", () => {
    const multiple = withDeal("TKO", { entryMode: "multiple" });
    expect(stated(multiple)).toBeUndefined();
    expect(memoPrompt(multiple)).not.toContain("from the entry price, not the share price");
  });

  it("survives a second pass, as every other atom and statement does", () => {
    const e = evidence("TKO");
    expect(memoRelations(e)).toEqual(e);
  });

  it("adds nothing for a company with no buyout", () => {
    const input = memoInputFor(companies.GM!.workspace)!, atoms = memoAtoms("operating", input);
    expect(atoms.ok && atoms.atoms.some((a) => a.key === "lbo.entryMultiple")).toBe(false);
    expect(stated(evidence("GM"))).toBeUndefined();
  });
});
