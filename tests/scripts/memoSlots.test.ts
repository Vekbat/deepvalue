// =============================================================================
// The slot renderer and its checks (scripts/memos/slots.ts), on frozen evidence only: tests/scripts/fixtures/memoSlots
// holds MemoEvidence for six companies as of the Dec 18, 2026 close, the two winning samples converted to slots, the
// seven known bad driver sentences and every blind-test edit that added a question or an "unavailable" sentence. No
// test reads this week's data, so a normal week cannot break them.
//
// Positions (F23, R44*) are memoPrompt's numbering of slotView(evidence), which is what the writer is shown.
// =============================================================================

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { Memo } from "@/ai/memo";
import { memoPrompt, type MemoEvidence } from "@/workspace/memoRelations";
import {
  checkSentences, checkSlotDraft, driverSentences, evidenceDigest, isDriverClaim, recheckEdited, renderKeyed, retryNote,
  SLOT_SHAPE, slotIds, slotView, type KeyedMemo, type SlotDraft, type SlotProblem, type SlotResult, type SlotRule,
} from "../../scripts/memos/slots";

const dir = join(__dirname, "fixtures/memoSlots");
const read = <T = unknown>(file: string): T => JSON.parse(readFileSync(join(dir, file), "utf8")) as T;
const frozen = read<{ companies: Record<string, MemoEvidence> }>("evidence-dec18.json").companies;
const view = (ticker: string) => slotView(frozen[ticker]!);
const draft = (file: string): SlotDraft => {
  const memo = read<SlotDraft & { note?: string }>(file);
  delete memo.note; // the fixture's provenance, not part of the draft
  return memo;
};
const AMAT = view("AMAT");
const BAX = view("BAX");
const host = draft("winning-AMAT-fixed.json");

const rules = (r: SlotResult | SlotProblem[]) => [...new Set(("problems" in r ? r.problems : r).map((p) => p.rule))].sort();
const at = (r: SlotResult) => r.problems.map((p) => `${p.rule} @ ${p.where}`).sort();
/** The AMAT host memo (it passes) with one paragraph replaced: section 3, paragraph 2 unless told otherwise. */
function withParagraph(text: string, section = 2, paragraph = 1, base: SlotDraft = host): SlotDraft {
  const copy = structuredClone(base);
  copy.sections[section]!.paragraphs[paragraph] = text;
  return copy;
}
const sentenceRules = (text: string, e: MemoEvidence = AMAT) => rules(checkSentences(text, e));

describe("the evidence a draft is written against", () => {
  it("withholds every relation on a value per share at or below zero, and keeps the atoms", () => {
    const full = frozen.BAX!;
    const negative = ["peers.evEbit.value.median", "peers.evEbit.value.low"];
    expect(negative.map((k) => full.atoms.find((a) => a.key === k)?.text)).toEqual(["($0.75)", "($2.83)"]);
    const leaning = full.relations.filter((r) => r.atoms.some((k) => negative.includes(k)));
    // The pairwise comparisons and the group claims that count those values among their members.
    expect(leaning.map((r) => r.key).sort()).toEqual([
      "compare:dcf.value.base:peers.evEbit.value.median", "compare:market.price:peers.evEbit.value.median",
      "group:central-values:above", "group:peer-medians:above", "group:peer-ranges:above", "range:market.price:peers.evEbit.value",
    ]);
    expect(BAX.relations.some((r) => r.atoms.some((k) => negative.includes(k)))).toBe(false);
    expect(BAX.relations).toHaveLength(full.relations.length - leaning.length);
    expect(BAX.atoms).toEqual(full.atoms);
    for (const r of leaning) expect(BAX.unrelated.find((u) => u.key === r.key)?.reason).toMatch(/at or below zero/);
    expect(slotView(BAX)).toBe(BAX);
    expect(slotView(frozen.AMAT!)).toBe(frozen.AMAT);
  });

  it("numbers facts, statements, relations and watch items exactly as memoPrompt does", () => {
    for (const ticker of Object.keys(frozen)) {
      const e = view(ticker);
      const ids = slotIds(e);
      const prompt = memoPrompt(e).split("\n");
      e.atoms.forEach((a, i) => expect(prompt).toContain(prompt.find((line) => line.startsWith(`F${i + 1} `)) ?? `missing F${i + 1}`));
      expect(ids.fact(1)).toBe(e.atoms[0]!.key);
      expect(ids.relation(e.relations.length)).toBe(e.relations.at(-1)!.key);
      expect(ids.fact(0)).toBeUndefined();
      expect(ids.fact(e.atoms.length + 1)).toBeUndefined();
      const explaining = e.relations.findIndex((r) => r.explains);
      expect(prompt.some((line) => line.startsWith(`R${explaining + 1}* `))).toBe(true);
    }
    expect(slotIds(AMAT).fact(23)).toBe("dcf.value.base");
    expect(slotIds(AMAT).relation(44)).toBe("wacc-gap:market.price:dcf.value.base");
    expect(slotIds(BAX).relation(38)).toBe("wacc-gap:market.price:dcf.value.base");
  });

  it("names the evidence object by digest, so a saved draft says what it was resolved against", () => {
    expect(evidenceDigest(AMAT)).toBe(evidenceDigest(structuredClone(AMAT)));
    expect(evidenceDigest(BAX)).not.toBe(evidenceDigest(frozen.BAX!));
  });
});

describe("rendering and stable keys", () => {
  const result = checkSlotDraft(host, AMAT);

  it("renders figures exactly as the atoms show them, removes citations and writes a statement caveat in full", () => {
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
    const memo = result.memo!;
    expect(memo.sections[0]!.paragraphs[0]).toBe(
      "The share price of $328.26 is well above every DCF case. The base-case DCF value per share is $148.28, the downside case is $128.07 and the upside case is $170.98.");
    expect(memo.sections[0]!.paragraphs[1]).toMatch(/^A lower discount rate does not close the gap\. With WACC/);
    expect(memo.caveats[0]).toBe(AMAT.statements.find((s) => s.key === "statement.reliability")!.text);
    const prose = [memo.headline, memo.summary, ...memo.sections.flatMap((x) => [x.heading, ...x.paragraphs]), ...memo.caveats].join("\n");
    expect(prose).not.toMatch(/[{}[\]]/);
    expect(result.words).toBeGreaterThanOrEqual(SLOT_SHAPE.targetWords[0]);
    expect(result.words).toBeLessThanOrEqual(SLOT_SHAPE.targetWords[1]);
  });

  it("saves stable keys, never positions", () => {
    const saved = JSON.stringify(result.keyed);
    expect(saved).not.toMatch(/\{F\d+\}|\[[RSW]\d+\*?\]/);
    expect(result.keyed!.sections[0]!.paragraphs[0]).toBe(
      "The share price of {market.price} is well above every DCF case [[group:dcf-cases:above]]. The base-case DCF value per share is {dcf.value.base}, the downside case is {dcf.value.downside} and the upside case is {dcf.value.upside}.");
    expect(result.keyed!.caveats).toEqual(["[[statement.reliability]]", "[[statement.buyoutTooLarge]]", "[[statement.mixedPeriods]]"]);
    expect(result.keyed!.evidence).toBe(evidenceDigest(AMAT));
    expect(result.cites.relations).toContain("wacc-gap:market.price:dcf.value.base");
    expect(result.cites.statements).toEqual(["statement.buyoutTooLarge", "statement.mixedPeriods", "statement.reliability"]);
  });

  it("renders a saved draft only against the evidence it was resolved against", () => {
    expect(renderKeyed(result.keyed!, AMAT)).toEqual(result.memo);
    expect(renderKeyed(result.keyed!, BAX)).toBeNull();
    // The same draft, read back in its keyed form, checks and renders the same.
    const again = checkSlotDraft(result.keyed, AMAT);
    expect(again.ok).toBe(true);
    expect(again.memo).toEqual(result.memo);
    expect(again.keyed).toEqual(result.keyed);
  });

  it("resolves positions against the object it is given: the same draft on another company's evidence is another memo", () => {
    const elsewhere = checkSlotDraft(host, BAX);
    expect(elsewhere.memo?.sections[0]!.paragraphs[0]).not.toBe(result.memo!.sections[0]!.paragraphs[0]);
  });

  it("gives step 4 each driver sentence with the relation it cites", () => {
    expect(driverSentences(result.keyed!, AMAT)).toEqual([{
      where: "section 1 paragraph 2", sentence: "A lower discount rate does not close the gap.",
      cites: [{ key: "wacc-gap:market.price:dcf.value.base", text: "A WACC one percentage point lower takes the base DCF from $148.28 to $166.95, closing 10% of the gap to the share price of $328.26." }],
    }]);
  });
});

describe("the two winning samples, converted to slots", () => {
  it("AMAT fails on exactly the sentences the plan says should not stand", () => {
    const r = checkSlotDraft(draft("winning-AMAT.json"), AMAT);
    expect(at(r)).toEqual([
      "banned @ section 4 paragraph 2", // "One question remains."
      "driver @ section 2 paragraph 2", // "Margins do not make up the gap": no relation computes what margins do
      "driver @ section 4 paragraph 1", // "would leave the gap ... in place ... would support the price": a verdict on a future figure
      "typed-figure @ section 4 paragraph 2", // "fiscal 2026": a figure the writer typed
    ]);
  });

  it("BAX fails on its driver sentences, its words for figures and the comparisons no relation computes", () => {
    const r = checkSlotDraft(draft("winning-BAX.json"), BAX);
    expect(at(r)).toEqual([
      "across-bases @ section 3 paragraph 2", // deal multiples against peer multiples
      "driver @ section 1 paragraph 1", // "Growth does not separate price from model."
      "driver @ section 1 paragraph 2", // "The dispute is margin."
      "driver @ section 4 paragraph 1", // "would ... support the price"
      "driver @ section 4 paragraph 1", // "would leave the price resting on terminal value"
      "driver @ summary", // "so the argument turns on whether EBITDA margin recovers"
      "number-word @ section 2 paragraph 2", // "twenty percent", twice
      "number-word @ section 2 paragraph 2",
      "unsupported-comparison @ section 1 heading", // "Price equals the base case": R17 says just above
      "unsupported-comparison @ section 3 paragraph 1", // the price against the offer-premium values, never compared
      "unsupported-comparison @ section 3 paragraph 1",
    ]);
  });

  it.each(["AMAT", "BAX"])("%s passes with the smallest edits that remove those sentences", (ticker) => {
    const r = checkSlotDraft(draft(`winning-${ticker}-fixed.json`), view(ticker));
    expect(r.problems).toEqual([]);
    expect(r.words).toBeGreaterThanOrEqual(SLOT_SHAPE.targetWords[0]);
    expect(r.words).toBeLessThanOrEqual(SLOT_SHAPE.targetWords[1]);
  });
});

describe("the driver check", () => {
  const { sentences } = read<{ sentences: { source: string; ticker: string; explains: string; slots: string }[] }>("driver-sentences.json");

  it.each(sentences.map((s) => [s.source, s] as const))("stops %s without a citation, and with the explaining relation cited", (_, s) => {
    const e = view(s.ticker);
    expect(isDriverClaim(s.slots)).toBe(true);
    expect(sentenceRules(s.slots, e)).toContain("driver");
    // Citing the one relation that explains does not rescue a sentence it does not support.
    const cited = s.slots.replace(/\.$/, ` [${s.explains}].`);
    expect(checkSentences(cited, e).filter((p) => p.rule === "driver")).toHaveLength(1);
  });

  it("passes a sentence that cites the WACC relation and says only what it says", () => {
    expect(sentenceRules("A lower discount rate does not close the gap [R44].")).toEqual([]);
    expect(sentenceRules("A WACC one percentage point lower closes {F29} of the gap to the price [R44].")).toEqual([]);
    // Every atom of the relation slotted is a citation too.
    expect(sentenceRules("A WACC one percentage point lower takes the base DCF from {F23} to {F27}, closing {F29} of the gap to the share price of {F59}.")).toEqual([]);
  });

  it("fails it when it says more than the relation", () => {
    expect(sentenceRules("A lower discount rate closes the gap [R44].")).toEqual(["driver"]); // closes only 10%
    expect(sentenceRules("A lower discount rate does not close the gap, so growth must [R44].")).toEqual(["driver"]);
    expect(sentenceRules("A lower discount rate does not close the gap.")).toEqual(["driver"]);
    // Baxter: a WACC one point lower crosses the price.
    expect(sentenceRules("A lower discount rate closes the gap [R38].", BAX)).toEqual([]);
    expect(sentenceRules("A lower discount rate does not close the gap [R38].", BAX)).toEqual(["driver"]);
  });

  it("does not read comparisons, other gaps or other uses of its verbs as driver claims", () => {
    for (const text of [
      "The share price is below the DCF, and close to it.",
      "What explains the gap between net income and EBITDA?",
      "Peers do not rescue the cash flows, though.",
      "That case carries little weight.",
      "What is driving demand at this scale?",
      "Net debt counts only the industrial business's debt, so the equity bridge depends on that split.",
      "The assumption that deserves the most scrutiny is the discount rate, because it acts on cash flows far in the future.",
      "The close is the latest trading day.",
    ]) expect(isDriverClaim(text), text).toBe(false);
  });
});

describe("each rule fails a draft that breaks it and passes one that does not", () => {
  const cases: { rule: SlotRule; fail: string; pass: string }[] = [
    { rule: "typed-figure", fail: "The price is also above the whole of the deals' EV / EBITDA range of $195.19 to {F35}.", pass: "The price is also above the whole of the deals' EV / EBITDA range of {F36} to {F35}." },
    { rule: "number-word", fail: "The share price is more than twice the base-case DCF value per share of {F23}.", pass: "With WACC one percentage point lower the DCF value per share is {F27}, still below the price." },
    { rule: "unknown-slot", fail: "The price is above the whole of the deals' EV / EBITDA range of {F36} to {F99}.", pass: "The price is above the whole of the deals' EV / EBITDA range of {F36} to {F35}." },
    { rule: "unit", fail: "The base-case DCF enterprise value is ${F8}, and the DCF's exit multiple is {F9} times EBITDA.", pass: "The base-case DCF enterprise value is {F8}, and the DCF's exit multiple of EBITDA is {F9}." },
    { rule: "pasted-note", fail: "The price is well above both sponsor prices, and At about {F45} of enterprise value, the buyout would be far larger than any done so far (around {F52}), so sponsor prices and returns are for reference only.", pass: "The peers are Lam Research, KLA, Teradyne and Qnity Electronics, and the price is inside their EV / EBITDA range of {F68} to {F67}." },
    { rule: "unsupported-comparison", fail: "The upside-case DCF value per share of {F25} is above the DCF value per share with WACC one percentage point lower, {F27}.", pass: "The price is well above the upside-case DCF value per share of {F25}." },
    { rule: "unsupported-comparison", fail: "The price is just above the base-case DCF value per share of {F23}.", pass: "The price is well above the base-case DCF value per share of {F23}." },
    { rule: "unsupported-comparison", fail: "The price is above every value per share on the peers' median multiples.", pass: "The price is below every value per share on the peers' median multiples [R33]." },
    { rule: "reversed", fail: "The price is above the value per share on the peers' median P / E of {F79}.", pass: "The price is below the value per share on the peers' median P / E of {F79}." },
    { rule: "reversed", fail: "The base-case DCF value per share, {F23}, is above the price.", pass: "The base-case DCF value per share, {F23}, is below the price." },
    { rule: "across-bases", fail: "The deals' median EV / EBITDA of {F33} is below the peers' median EV / EBITDA of {F66}.", pass: "The deals' median EV / EBITDA is {F33}, and the peers' median EV / EBITDA is {F66}." },
    { rule: "median-range", fail: "The deals' median EV / EBITDA of {F33} gives {F36} to {F35} per share.", pass: "The deals' median EV / EBITDA is {F33}; their lower and upper quartiles give {F36} to {F35} per share." },
    { rule: "driver", fail: "Margins do not make up the gap: the base-case final-year EBITDA margin of {F17} is below the LTM EBITDA margin of {F3}.", pass: "The base-case final-year EBITDA margin of {F17} is below the LTM EBITDA margin of {F3}." },
    { rule: "lead", fail: "Peer multiples are the lead method here.", pass: "Peer multiples serve as a cross-check here." },
    { rule: "banned", fail: "It is worth noting that the price is well above the base-case DCF value per share of {F23}.", pass: "The price is well above the base-case DCF value per share of {F23}." },
    { rule: "advice", fail: "Investors should sell the shares while the price is well above the base-case DCF value per share of {F23}.", pass: "The price is well above the base-case DCF value per share of {F23}." },
    { rule: "disclaimer", fail: "This is not investment advice, and the price is well above the base-case DCF value per share of {F23}.", pass: "The price is well above the base-case DCF value per share of {F23}." },
    { rule: "unavailable", fail: "Peer EV / EBIT for one peer is unavailable, so the range is thin.", pass: "Cash available to the company is not part of this test." },
  ];

  it.each(cases.map((c) => [c.rule, c] as const))("%s", (rule, c) => {
    const failed = checkSlotDraft(withParagraph(c.fail), AMAT);
    expect(rules(failed)).toContain(rule);
    const passed = checkSlotDraft(withParagraph(c.pass), AMAT);
    expect(passed.problems).toEqual([]);
  });

  it("nonpositive-value: a comparison with a value per share at or below zero fails, even on the full evidence", () => {
    expect(sentenceRules("The price is above the value per share on the peers' median EV / EBIT of {F64}.", BAX)).toEqual(["nonpositive-value"]);
    expect(sentenceRules("The price is well above the value per share on the peers' median EV / EBITDA of {F69}.", BAX)).toEqual([]);
    // The full evidence still offers the relation (R25 there); the check refuses it anyway.
    const full = frozen.BAX!;
    const n = full.relations.findIndex((r) => r.key === "compare:market.price:peers.evEbit.value.median") + 1;
    expect(rules(checkSentences(`The price is above the value per share on the peers' median EV / EBIT of {F64} [R${n}].`, full))).toEqual(["nonpositive-value"]);
  });

  it("across-bases: Caterpillar's implied margin is compared only on its own basis", () => {
    const CAT = view("CAT");
    expect(sentenceRules("The EBITDA margin the share price implies, {F21}, is above the LTM EBITDA margin of {F8}.", CAT)).toEqual(["across-bases"]);
    expect(sentenceRules("The EBITDA margin the share price implies, {F21}, is above the base case's final-year EBITDA margin of {F25}.", CAT)).toEqual([]);
  });

  it("lead: the DCF called the lead without its reliability caveat, or when it is not the lead", () => {
    const leads = withParagraph("The DCF leads under the standard operating model [S4]. The base-case DCF value per share of {F23} is far below the value per share on the peers' median EV / EBITDA of {F69}.");
    expect(rules(checkSlotDraft(leads, AMAT))).toEqual([]);
    const withoutReliability = { ...leads, caveats: ["[S1]", "[S5]"] };
    expect(rules(checkSlotDraft(withoutReliability, AMAT))).toEqual(["lead", "missing-caveat"]);
    expect(sentenceRules("The DCF is the lead method here.", view("CAT"))).toEqual(["lead"]);
  });

  it("missing-caveat: a relation used without the statement it requires", () => {
    const r = checkSlotDraft({ ...host, caveats: ["[S1]"] }, AMAT);
    expect(at(r)).toEqual(["missing-caveat @ caveats", "missing-caveat @ caveats"]);
    expect(r.problems.map((p) => p.detail).join(" ")).toMatch(/Add S5 to the caveats.*Add S7 to the caveats|Add S7.*Add S5/);
  });

  it("caveats: one to four, each a statement", () => {
    expect(rules(checkSlotDraft({ ...host, caveats: [] }, AMAT))).toContain("caveats");
    expect(rules(checkSlotDraft({ ...host, caveats: ["[S7]", "[S1]", "[S5]", "[S6]", "[S8]"] }, AMAT))).toContain("caveats");
    expect(rules(checkSlotDraft({ ...host, caveats: ["[S7]", "[S5]", "The model may be wrong about margins."] }, AMAT))).toEqual(["caveats"]);
    // A caveat in a statement's own words, or citing it, is that statement.
    const own = AMAT.statements.find((s) => s.key === "statement.reliability")!.text;
    expect(checkSlotDraft({ ...host, caveats: [own, "Quarterly and trailing figures may mix reporting bases [S5]."] }, AMAT).problems).toEqual([]);
  });

  it("shape and length", () => {
    expect(rules(checkSlotDraft({ ...host, sections: host.sections.slice(0, 3) }, AMAT))).toContain("shape");
    expect(rules(checkSlotDraft(withParagraph("One more paragraph.", 0, 2), AMAT))).toContain("shape");
    expect(rules(checkSlotDraft({ ...host, headline: "Two sentences here. Not one." }, AMAT))).toEqual(["shape"]);
    expect(rules(checkSlotDraft(withParagraph("**Bold** text in a paragraph."), AMAT))).toContain("shape");
    const short = structuredClone(host);
    short.sections = short.sections.map((s) => ({ ...s, paragraphs: s.paragraphs.map((p) => p.split(". ")[0]!.replace(/\.?$/, ".")) }));
    expect(rules(checkSlotDraft(short, AMAT))).toContain("length");
    const long = withParagraph(Array(15).fill("The price is well above the base-case DCF value per share of {F23}.").join(" "));
    expect(rules(checkSlotDraft(long, AMAT))).toEqual(["length"]);
  });

  it("units: each kind of unit or sign written again", () => {
    for (const text of ["The price is {F59} dollars.", "The terminal share is {F20} percent.", "The horizon is {F13} years.", "Enterprise value is {F8} million.", "The price is -{F59}.", "The figures {F59} {F23} run together."]) {
      expect(sentenceRules(text), text).toContain("unit");
    }
    expect(sentenceRules("The base-case DCF value is {F23} per share, against a price of {F59}.")).toEqual([]);
  });

  it("number words: what states a figure, and what does not", () => {
    for (const text of ["Nearly half of the value is terminal value.", "The price is twenty percent above the DCF.", "The DCF looks out five years.", "Three peers trade above the price.", "Growth doubled last year."]) {
      expect(sentenceRules(text), text).toContain("number-word");
    }
    for (const text of [
      "Revenue over the last twelve months was {F6}.",
      "What explains the fourth quarter being a larger share of the fiscal year's revenue than the year before?",
      "One point higher, the DCF value per share is {F26}.",
      "A one-point move in the discount rate leaves the price well above the DCF.",
      "The share price, {F59}, is below all but one of the five central values per share [R27].",
    ]) expect(sentenceRules(text).filter((r) => r === "number-word"), text).toEqual([]);
    // A statement's own words ("the three-year average") and the terminal band its relation states.
    expect(sentenceRules("The base case moves the margin in equal steps to the three-year average of {F45}.", BAX)).toEqual([]);
    expect(sentenceRules("Terminal value is more than three quarters of the base-case DCF enterprise value [R37].", BAX)).toEqual([]);
    expect(sentenceRules("Terminal value is more than three quarters of the base-case DCF enterprise value.", BAX)).toEqual(["number-word"]);
  });

  it("typed figures: a name with a digit that the evidence uses is not a figure", () => {
    expect(sentenceRules("The peers are Cisco, Ciena, Lumentum, Coherent and F5.", view("ANET"))).toEqual([]);
    expect(sentenceRules("Revenue grew in fiscal 2026.")).toEqual(["typed-figure"]);
  });

  it("unknown slots and citations say what to write instead", () => {
    const problems = checkSentences("The price {F0} is above {R12} and [F7], with [R999] and {S3} and {F7.", AMAT);
    expect(problems.every((p) => p.rule === "unknown-slot")).toBe(true);
    expect(problems.map((p) => p.detail).join("\n")).toMatch(/cite it in square brackets, \[R12\]/);
    expect(problems.map((p) => p.detail).join("\n")).toMatch(/\[F7\] is a figure: write it as \{F7\}/);
  });

  it("a comparison found through a pronoun, a shared subject or a noun phrase", () => {
    expect(sentenceRules("With WACC one percentage point lower the DCF value per share is {F27}, and with WACC one percentage point higher it is {F26}. The price is well above both.")).toEqual([]);
    expect(sentenceRules("The price is inside the peers' EV / EBITDA range of {F68} to {F67} and below the value per share on the peers' median EV / EBITDA of {F69}.")).toEqual([]);
    expect(sentenceRules("The base-case DCF value of {F24} is far below the peers' median EV / Revenue value.", BAX)).toEqual([]);
    expect(sentenceRules("The base-case DCF value of {F24} is far above the peers' median EV / Revenue value.", BAX)).toEqual(["reversed"]);
    expect(sentenceRules("Price equals the base case", BAX)).toEqual(["unsupported-comparison"]);
    expect(sentenceRules("Price close to the base case", BAX)).toEqual([]);
  });

  it("a comparison between two named figures, or across two sentences", () => {
    // Inside two figures, above one and below the other, without a range relation pairing them.
    expect(sentenceRules("The share price of {F59} lies between {F27} and {F28}.", BAX)).toEqual([]);
    expect(sentenceRules("The share price of {F59} sits outside {F27} and {F28}.", BAX)).toEqual(["unsupported-comparison"]);
    // "That range": the pair just named.
    const named = "As WACC moves a point either way, the DCF value per share runs from {F27} to {F28}.";
    expect(sentenceRules(`${named} The price sits inside that range.`, BAX)).toEqual([]);
    expect(sentenceRules(`${named} The price sits above that range.`, BAX)).toEqual(["reversed"]);
    // "Which" names the figure before it; "it" the figure just named that has a relation with the other side.
    expect(sentenceRules("With WACC one percentage point lower the DCF value per share is {F27}, which is still well below the share price.")).toEqual([]);
    expect(sentenceRules("With WACC one percentage point lower the DCF value per share is {F27}, which is above the share price.")).toEqual(["reversed"]);
    expect(sentenceRules("The share price is {F59}. Peers on EV / EBITDA give {F69} from a median of {F66}, above it.")).toEqual([]);
    expect(sentenceRules("The share price is {F59}. Peers on EV / EBITDA give {F69} from a median of {F66}, below it.")).toEqual(["reversed"]);
    // The figure right after the phrase is its other side, not the range that follows.
    const CAT = view("CAT");
    expect(sentenceRules("The peer P / E gives {F76} at the median, close to the share price, with a range of {F75} to {F74} that straddles the quote.", CAT)).toEqual([]);
    expect(sentenceRules("The peer P / E gives {F76} at the median, close to {F75}.", CAT)).toEqual(["unsupported-comparison"]);
  });

  it("false alarms found on the held-out drafts, and the claims beside them that still fail", () => {
    // A question, direct or after "whether", claims no comparison.
    expect(sentenceRules("Is the base case's final-year EBITDA margin of {F17} above the LTM EBITDA margin of {F3}?")).toEqual([]);
    expect(sentenceRules("The next filing shows whether the EBITDA margin holds above the LTM level of {F3}.")).toEqual([]);
    expect(sentenceRules("The base case's final-year EBITDA margin of {F17} is above the LTM EBITDA margin of {F3}.")).toEqual(["reversed"]);
    // Negation outside the phrase's own words.
    expect(sentenceRules("No tested input comes near the share price.")).toEqual([]);
    expect(sentenceRules("The base-case DCF value per share of {F23} does not come near the share price.")).toEqual([]);
    expect(sentenceRules("The base-case DCF value per share of {F23} comes near the share price.")).toEqual(["unsupported-comparison"]);
    expect(sentenceRules("The DCF forecast does not come close to supplying the growth the price needs.")).toEqual([]);
    // "A premium to" compares only after "at".
    expect(sentenceRules("The offer-premium method applies a premium to the share price, so it is not independent of it.")).toEqual([]);
    expect(sentenceRules("The base-case DCF value per share of {F23} trades at a premium to the share price.")).toEqual(["reversed"]);
    // "The near match" is a noun.
    expect(sentenceRules("Small changes in the discount rate matter more than the near match suggests.")).toEqual([]);
    // Neither side named: cite the relation, or a statement that says it in these words about its own figures.
    expect(sentenceRules("Peers sit well above the DCF.")).toEqual(["unsupported-comparison"]);
    expect(sentenceRules("At about {F45} of enterprise value, the buyout is far larger than any done so far [S1].")).toEqual([]);
    expect(sentenceRules("At about {F45} of enterprise value, the buyout is far larger than any done so far.")).toEqual(["unsupported-comparison"]);
    expect(sentenceRules("The share price of {F59} is far larger than any buyout done so far [S1].")).toEqual(["unsupported-comparison"]);
    // A median that gave its one value, then the method's range.
    expect(sentenceRules("The peers' median EV / EBITDA of {F66} gives {F69} per share, with a range of {F68} to {F67}.")).toEqual([]);
    expect(sentenceRules("The peers' median EV / EBITDA of {F66} gives a range of {F68} to {F67}.")).toEqual(["median-range"]);
    // The words for a figure: an idiom is not one, and the message names the slot when one fact has that value.
    expect(sentenceRules("A sceptic should treat the base-case value as one point on a steep curve.")).toEqual([]);
    const horizon = checkSentences("The DCF rests on a five-year forecast.", AMAT);
    expect(horizon.map((p) => p.rule)).toEqual(["number-word"]);
    expect(horizon[0]!.detail).toMatch(/\{F13\} is the DCF's projection horizon/);
  });

  it("driver: questions, the model's own scenarios and other gaps", () => {
    // A question is held to the citation, not to the relation's direction.
    expect(sentenceRules("Does the discount rate close the gap? [R44]")).toEqual([]);
    expect(sentenceRules("Does the discount rate close the gap?")).toEqual(["driver"]);
    expect(sentenceRules("Does margin recovery close the gap? [R44]")).toEqual(["driver"]);
    for (const text of ["The base case also relies on margin recovery.", "The base-case DCF value per share of {F23} rests on a terminal growth rate of {F19}.", "I cannot say what drives that loss.", "Heavy reinvestment may partly explain why the DCF is lower than EBITDA multiples."]) {
      expect(isDriverClaim(text), text).toBe(false);
    }
    for (const text of ["The price relies on margin recovery.", "That closeness depends on a recovery in margins.", "Sensitivity does not close that distance.", "Heavy reinvestment may explain why the price sits above the DCF.", "Margins do not close it."]) {
      expect(isDriverClaim(text), text).toBe(true);
    }
  });

  it("never throws, whatever it is given", () => {
    const junk: unknown[] = [null, undefined, 42, "memo", [], { headline: 1 }, { headline: "a", summary: "b", sections: "x", caveats: [] }, { headline: "a", summary: "b", sections: [null], caveats: [] }];
    for (const candidate of junk) {
      const r = checkSlotDraft(candidate, AMAT);
      expect(r.ok).toBe(false);
      expect(r.problems.length).toBeGreaterThan(0);
    }
    const broken = { ok: true } as unknown as MemoEvidence;
    expect(checkSlotDraft(host, broken).ok).toBe(false);
    expect(checkSlotDraft(host, broken).problems[0]!.rule).toBe("invalid");
    expect(recheckEdited(null, null as unknown as KeyedMemo, broken).ok).toBe(false);
    expect(checkSentences("x", broken)[0]!.rule).toBe("invalid");
    expect(renderKeyed(null as unknown as KeyedMemo, AMAT)).toBeNull();
  });

  it("writes the writer's retry with the numbers it was given", () => {
    const note = retryNote(checkSlotDraft(draft("winning-AMAT.json"), AMAT).problems);
    expect(note).toMatch(/^The draft failed these checks/);
    expect(note).toMatch(/\[driver\] section 2 paragraph 2, "Margins do not make up the gap: .*Only R44\* supports such a claim/);
    expect(note).not.toMatch(/wacc-gap:|dcf\.value\.base/);
  });
});

describe("re-check of a memo the reviewer edited", () => {
  const original = checkSlotDraft(host, AMAT);
  const keyed = original.keyed!;
  const memo = original.memo!;
  const edit = (change: (m: Memo) => void): Memo => {
    const copy = structuredClone(memo);
    change(copy);
    return copy;
  };

  it("passes the memo unchanged, and a deletion", () => {
    expect(recheckEdited(memo, keyed, AMAT).problems).toEqual([]);
    const deleted = edit((m) => { m.sections[2]!.paragraphs[1] = m.sections[2]!.paragraphs[1]!.replace("Peers do not rescue the cash flows, though. ", ""); });
    expect(recheckEdited(deleted, keyed, AMAT).problems).toEqual([]);
  });

  it("keeps the slot a figure had in the sentence it edits, and the sentence's citations", () => {
    // "31.9%" is three facts (final-year, first-year and average margin); the edited sentence held the final-year one.
    expect(AMAT.atoms.filter((a) => a.text === "31.9%")).toHaveLength(3);
    const reworded = edit((m) => {
      m.sections[1]!.paragraphs[1] = m.sections[1]!.paragraphs[1]!.replace("so the forecast assumes no margin gain", "so the forecast assumes no gain in margin");
    });
    const r = recheckEdited(reworded, keyed, AMAT);
    expect(r.problems).toEqual([]);
    expect(r.keyed!.sections[1]!.paragraphs[1]).toMatch(/^The base-case final-year EBITDA margin of \{dcf\.margin\.final\} is below/);
    // An edit to the cited WACC sentence keeps R44, and the check runs on it again.
    const overstated = edit((m) => { m.sections[0]!.paragraphs[1] = m.sections[0]!.paragraphs[1]!.replace("does not close the gap", "closes the gap"); });
    expect(rules(recheckEdited(overstated, keyed, AMAT))).toEqual(["driver"]);
  });

  it("fails a figure that is not a fact, or that matches more than one", () => {
    const notFact = edit((m) => { m.sections[2]!.paragraphs[1] += " The deals' median EV / EBITDA is 14.9x."; });
    expect(rules(recheckEdited(notFact, keyed, AMAT))).toEqual(["figure-match"]);
    const ambiguous = edit((m) => { m.sections[2]!.paragraphs[1] += " The first-year margin is 31.9%."; });
    const r = recheckEdited(ambiguous, keyed, AMAT);
    expect(rules(r)).toEqual(["figure-match"]);
    expect(r.problems[0]!.detail).toMatch(/matches 3 facts \(F16, F17, F18\)/);
    const exact = edit((m) => { m.sections[2]!.paragraphs[1] += " The deals' median EV / EBITDA is 14.8x."; });
    expect(recheckEdited(exact, keyed, AMAT).problems).toEqual([]);
  });

  it("fails on evidence other than the draft's", () => {
    expect(rules(recheckEdited(memo, keyed, BAX))).toEqual(["evidence"]);
    expect(rules(recheckEdited(memo, keyed, frozen.AMAT!))).toEqual([]); // AMAT's view is the evidence itself
  });

  const { edits } = read<{ edits: { kind: "question" | "absence"; run: string; mid: string; memo: string; text: string; find: string; replace: string }[] }>("blind-edits.json");

  it("has every blind-test edit that adds a question (25) or an unavailable sentence (14)", () => {
    expect(edits.filter((e) => e.kind === "question")).toHaveLength(25);
    expect(edits.filter((e) => e.kind === "absence")).toHaveLength(14);
  });

  it.each(edits.map((e) => [`${e.run} ${e.memo} ${e.kind}`, e] as const))("fails %s", (_, e) => {
    // The blind-test part sits in the draft as written; the reviewer's edit is applied to it.
    const before: KeyedMemo = structuredClone(keyed);
    before.sections[3]!.paragraphs[1] = e.text;
    const rendered = renderKeyed(before, AMAT)!;
    const after = structuredClone(rendered);
    after.sections[3]!.paragraphs[1] = e.text.replace(e.find, e.replace);
    const r = recheckEdited(after, before, AMAT);
    const rule = e.kind === "question" ? "question" : "unavailable";
    const hits = r.problems.filter((p) => p.rule === rule);
    expect(hits.length).toBeGreaterThan(0);
    // The problem is in what the edit added, not in the part as it was.
    const unchanged = recheckEdited(rendered, before, AMAT).problems.filter((p) => p.rule === rule);
    expect(hits.length).toBeGreaterThan(unchanged.length);
  });

  it("does not count a question the draft already asked", () => {
    expect(memo.sections[3]!.paragraphs[1]).toMatch(/\?$/);
    expect(rules(recheckEdited(memo, keyed, AMAT))).toEqual([]);
  });
});
