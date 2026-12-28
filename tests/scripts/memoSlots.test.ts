// =============================================================================
// The slot renderer, the checks on a whole draft and the reviewer's edits (scripts/memos/slots.ts), on frozen evidence
// only: tests/scripts/fixtures/memoSlots. No test reads this week's data, so a normal week cannot break them. What the
// checks say about one sentence is in memoSlotRules.test.ts.
//
// Positions (F23, R44*) are memoPrompt's numbering of slotView(evidence), which is what the writer is shown.
// =============================================================================

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { memoPrompt, type MemoEvidence } from "@/workspace/memoRelations";
import {
  applyEdits, checkSentences, checkSlotDraft, EDITED_SHAPE, evidenceDigest, limitations, renderKeyed, retryProblems, SLOT_SHAPE, slotIds, slotView,
  type KeyedMemo, type SlotDraft, type SlotEdit, type SlotResult,
} from "../../scripts/memos/slots";
import { SHAPE, shapeProblems } from "../../scripts/memos/checks";
import { AMAT, BAX, draft, frozen, host, read, view, withParagraph, wrongEdit } from "./fixtures/memoSlots";

const rules = (r: Pick<SlotResult, "problems">) => [...new Set(r.problems.map((p) => p.rule))].sort();
const at = (r: SlotResult) => r.problems.map((p) => `${p.rule} @ ${p.where}`).sort();
const flagged = (r: SlotResult) => r.flags.flatMap((f) => f.reasons.map((x) => `${x.rule} @ ${f.id}`)).sort();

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
    // Where the model doubts its own DCF, the lead statement does not say that the DCF leads; nothing else differs.
    const said = (e: MemoEvidence) => e.statements.find((s) => s.kind === "lead")!.text;
    expect(said(frozen.AMAT!)).toMatch(/^The DCF leads/);
    expect(said(AMAT)).toBe("The standard operating model values the company on a DCF, with peer multiples as a cross-check.");
    expect({ ...AMAT, statements: [] }).toEqual({ ...frozen.AMAT!, statements: [] });
    expect(slotView(AMAT)).toBe(AMAT);
  });

  it("numbers facts, statements, relations and watch items exactly as memoPrompt does", () => {
    for (const ticker of Object.keys(frozen)) {
      const e = view(ticker);
      const ids = slotIds(e);
      const prompt = memoPrompt(e).split("\n");
      expect(prompt.filter((line) => /^F\d+ /.test(line))).toHaveLength(e.atoms.length);
      expect(ids.key("F1")).toBe(e.atoms[0]!.key);
      expect(ids.key(`R${e.relations.length}`)).toBe(e.relations.at(-1)!.key);
      expect(ids.key("F0")).toBeUndefined();
      expect(ids.key(`F${e.atoms.length + 1}`)).toBeUndefined();
      const explaining = e.relations.find((r) => r.explains)!;
      expect(prompt.some((line) => line.startsWith(`${ids.name(explaining.key)}* `))).toBe(true);
    }
    expect(slotIds(AMAT).key("F23")).toBe("dcf.value.base");
    expect(slotIds(AMAT).name("wacc-gap:market.price:dcf.value.base")).toBe("R44");
    expect(slotIds(BAX).name("wacc-gap:market.price:dcf.value.base")).toBe("R38");
    // The view is applied inside, so the full evidence numbers the same (decision 11).
    expect(slotIds(frozen.BAX!).name("wacc-gap:market.price:dcf.value.base")).toBe("R38");
  });

  it("names the evidence by digest, the same from the full object or its view, and different for any other", () => {
    expect(evidenceDigest(AMAT)).toBe(evidenceDigest(structuredClone(AMAT)));
    expect(evidenceDigest(BAX)).toBe(evidenceDigest(frozen.BAX!));
    expect(evidenceDigest(BAX)).not.toBe(evidenceDigest(AMAT));
    const moved = structuredClone(AMAT);
    moved.atoms[0]!.text += " ";
    expect(evidenceDigest(moved)).not.toBe(evidenceDigest(AMAT));
  });

  it("says which statements are limitations: not the peer list, the terminal method or the lead (decision 5)", () => {
    const ids = slotIds(AMAT);
    const kinds = limitations(AMAT).map((name) => AMAT.statements.find((s) => s.key === ids.key(name))!.kind);
    expect(kinds.length).toBeGreaterThan(2);
    for (const kind of ["peers", "terminal-method", "lead"]) {
      expect(AMAT.statements.some((s) => s.kind === kind), kind).toBe(true);
      expect(kinds).not.toContain(kind);
    }
  });
});

describe("rendering and stable keys", () => {
  const result = checkSlotDraft(host, AMAT);

  it("renders figures exactly as the atoms show them, removes citations and prints each caveat from its statement", () => {
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
    const memo = result.memo!;
    expect(memo.sections[0]!.paragraphs[0]).toBe(
      "The share price of $328.26 is well above every DCF case. The base-case DCF value per share is $148.28, the downside case is $128.07 and the upside case is $170.98.");
    expect(memo.sections[0]!.paragraphs[1]).toMatch(/^A lower discount rate does not close the gap\. With WACC/);
    expect(memo.caveats[0]).toBe(AMAT.statements.find((s) => s.key === "statement.reliability")!.text);
    const prose = [memo.headline, memo.summary, ...memo.sections.flatMap((x) => [x.heading, ...x.paragraphs]), ...memo.caveats].join("\n");
    expect(prose).not.toMatch(/[{}[\]]/);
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

  it("reads a saved memo only against the evidence it names, at every entry point (decision 11)", () => {
    expect(renderKeyed(result.keyed!, AMAT)).toEqual(result.memo);
    const again = checkSlotDraft(result.keyed, AMAT);
    expect(again.ok).toBe(true);
    expect(again.memo).toEqual(result.memo);
    expect(again.keyed).toEqual(result.keyed);
    expect(renderKeyed(result.keyed!, BAX)).toBeNull();
    expect(rules(checkSlotDraft(result.keyed, BAX))).toEqual(["evidence"]);
    expect(rules(applyEdits(result.keyed!, [], BAX))).toEqual(["evidence"]);
    // Without its digest a keyed memo is a fresh draft, and fresh drafts are written in positions.
    const unnamed: Partial<KeyedMemo> = { ...result.keyed! };
    delete unnamed.evidence;
    expect(rules(checkSlotDraft(unnamed, AMAT))).toContain("unknown-slot");
    expect(renderKeyed(unnamed as KeyedMemo, AMAT)).toBeNull();
    expect(renderKeyed({ ...result.keyed!, headline: "The price is {unknown.key}" }, AMAT)).toBeNull();
    // A fresh draft may not name stable keys, nor a saved one positions.
    expect(rules(checkSlotDraft(withParagraph("The price is {market.price}."), AMAT))).toContain("unknown-slot");
    expect(rules(checkSlotDraft({ ...result.keyed!, headline: "The price is {F59}" }, AMAT))).toContain("unknown-slot");
  });

  it("the same positions on another company's evidence are another memo", () => {
    expect(checkSlotDraft(host, BAX).memo?.sections[0]!.paragraphs[0]).not.toBe(result.memo!.sections[0]!.paragraphs[0]);
  });
});

describe("what code prints (decisions 4, 5 and 7)", () => {
  const e = AMAT;
  const wacc = "A WACC one percentage point lower takes the base DCF from $148.28 to $166.95, closing 10% of the gap to the share price of $328.26.";

  it("prints a citation standing alone, locks it and does not count its words", () => {
    const plain = checkSlotDraft(withParagraph("The price is well above the base-case DCF value per share of {F23}."), e);
    const printed = checkSlotDraft(withParagraph("The price is well above the base-case DCF value per share of {F23}. [R44]."), e);
    expect(printed.problems).toEqual([]);
    expect(printed.memo!.sections[2]!.paragraphs[1]).toBe(`The price is well above the base-case DCF value per share of $148.28. ${wacc}`);
    expect(printed.words).toBe(plain.words);
    const locked = printed.sentences.find((s) => s.id === "s3.p2.2")!;
    expect(locked).toMatchObject({ locked: true, slotted: "[R44].", rendered: wacc });
    expect(rules(applyEdits(printed.keyed!, [{ id: "s3.p2.2", action: "delete" }], e))).toEqual(["edit"]);
    expect(rules(applyEdits(printed.keyed!, [{ id: "s3.p2.2", action: "replace", text: "The rate does little [R44]." }], e))).toEqual(["edit"]);
  });

  it("a citation after a full stop belongs to the sentence before it, and one that opens a text stands alone", () => {
    const after = checkSlotDraft(withParagraph("The price is well above the base-case DCF value per share of {F23}. [R16] The next filing tests growth."), e);
    expect(after.sentences.filter((s) => s.id.startsWith("s3.p2")).map((s) => [s.slotted, s.locked])).toEqual([
      ["The price is well above the base-case DCF value per share of {F23}[R16].", false], ["The next filing tests growth.", false],
    ]);
    const opens = checkSlotDraft(withParagraph("[R44] The next filing tests growth."), e);
    expect(opens.sentences.filter((s) => s.id.startsWith("s3.p2")).map((s) => s.locked)).toEqual([true, false]);
  });

  it("does not split a sentence at initials or company suffixes", () => {
    const r = checkSlotDraft(withParagraph("The peers include A. O. Smith and Teradyne Inc. The price is well above the DCF."), e);
    expect(r.sentences.filter((s) => s.id.startsWith("s3.p2"))[0]!.rendered).toMatch(/^The peers include A\. O\. Smith and Teradyne Inc\./);
  });

  it("a headline, heading or whole summary cannot be a citation alone", () => {
    expect(at(checkSlotDraft({ ...host, headline: "[R16]" }, e))).toEqual(["shape @ headline"]);
    expect(at(checkSlotDraft({ ...host, summary: "[R16]." }, e))).toContain("shape @ summary");
  });

  it("prints a caveat from its statement whatever the writer wrote around the citation", () => {
    const softened = checkSlotDraft({ ...host, caveats: ["The model is reliable [S7].", "[S1]", "[S5]"] }, e);
    expect(softened.problems).toEqual([]);
    expect(softened.memo!.caveats).toEqual(checkSlotDraft(host, e).memo!.caveats.map((c) => c));
    // In a statement's own words, it is that statement.
    const own = e.statements.find((s) => s.key === "statement.reliability")!.text;
    expect(checkSlotDraft({ ...host, caveats: [own, "[S1]", "[S5]"] }, e).memo!.caveats[0]).toBe(own);
    // In other words, it is nothing code can print.
    expect(rules(checkSlotDraft({ ...host, caveats: ["[S7]", "[S1]", "[S5]", "The model may be wrong about margins."] }, e))).toEqual(["caveats"]);
  });

  it("requires every caveat a relation the memo states needs", () => {
    const r = checkSlotDraft({ ...host, caveats: ["[S1]"] }, e);
    expect(at(r)).toEqual(["missing-caveat @ caveats", "missing-caveat @ caveats"]);
    expect(r.problems.map((p) => p.detail).join(" ")).toMatch(/Add \[S7\].*Add \[S5\]|Add \[S5\].*Add \[S7\]/);
  });

  it("calling the DCF the lead needs its reliability caveat", () => {
    const leads = withParagraph("The DCF leads under the standard operating model [S4]. The base-case DCF value per share of {F23} is far below the value per share on the peers' median EV / EBITDA of {F69}.");
    expect(rules(checkSlotDraft(leads, e))).toEqual([]);
    expect(rules(checkSlotDraft({ ...leads, caveats: ["[S1]", "[S5]"] }, e))).toEqual(["missing-caveat"]);
  });

  it("counts only limitations as caveats, and accepts none from a company that has none", () => {
    const only = (kinds: string[]): MemoEvidence => ({ ...e, statements: e.statements.filter((s) => kinds.includes(s.kind)), relations: e.relations.map((r) => ({ ...r, requiredCaveats: [] })) });
    const bare = { ...host, caveats: [] as string[] };
    const none = only(["peers", "terminal-method", "lead"]);
    expect(rules(checkSlotDraft(bare, none))).not.toContain("caveats");
    // The peer list cited as a caveat is not one: it is left out, and that company still needs none.
    const list = checkSlotDraft({ ...bare, caveats: ["[S1]"] }, none);
    expect(rules(list)).not.toContain("caveats");
    expect(list.memo!.caveats).toEqual([]);
    const missing = checkSlotDraft(bare, e).problems.find((p) => p.rule === "caveats")!;
    expect(missing.detail).toContain(limitations(e).map((x) => `[${x}]`).join(", "));
    expect(rules(checkSlotDraft({ ...host, caveats: limitations(e).map((x) => `[${x}]`) }, e))).toEqual(limitations(e).length > SLOT_SHAPE.maxCaveats ? ["caveats"] : []);
  });
});

describe("shape, length and what is refused before anything parses it (decision 11)", () => {
  it("shape", () => {
    expect(rules(checkSlotDraft({ ...host, sections: host.sections.slice(0, 3) }, AMAT))).toContain("shape");
    expect(rules(checkSlotDraft(withParagraph("One more paragraph.", 0, 2), AMAT))).toContain("shape");
    expect(rules(checkSlotDraft({ ...host, headline: "Growth carries the price. Margins do not." }, AMAT))).toEqual(["shape"]);
    expect(rules(checkSlotDraft(withParagraph("**Bold** text in a paragraph."), AMAT))).toContain("shape");
    expect(rules(checkSlotDraft(withParagraph("A line\nbreak."), AMAT))).toEqual(["shape"]);
    expect(rules(checkSlotDraft(withParagraph(""), AMAT))).toContain("shape");
    const twice = structuredClone(host);
    twice.sections[1]!.heading = twice.sections[0]!.heading.toUpperCase();
    expect(rules(checkSlotDraft(twice, AMAT))).toContain("shape");
  });

  it("length: the writer's own words, from headline to last paragraph (decision 4)", () => {
    const words = checkSlotDraft(host, AMAT).words!;
    expect(words).toBeGreaterThanOrEqual(SLOT_SHAPE.targetWords[0]);
    expect(words).toBeLessThanOrEqual(SLOT_SHAPE.targetWords[1]);
    const short = structuredClone(host);
    short.sections = short.sections.map((s) => ({ ...s, paragraphs: s.paragraphs.map((p) => p.split(". ")[0]!.replace(/\.?$/, ".")) }));
    expect(rules(checkSlotDraft(short, AMAT))).toContain("length");
    const long = withParagraph(Array(20).fill("The price is well above the base-case DCF value per share of {F23}.").join(" "));
    expect(rules(checkSlotDraft(long, AMAT))).toEqual(["length"]);
    // A saved memo may be shorter: a reviewer's deletions cost nobody a retry.
    const without = (...ids: string[]) => applyEdits(checkSlotDraft(host, AMAT).keyed!, ids.map((id) => ({ id, action: "delete" as const })), AMAT);
    const cut = without("s3.p2.2", "s2.p2.1");
    expect(cut.words!).toBeLessThan(SLOT_SHAPE.minWords);
    expect(cut.problems).toEqual([]);
    expect(shapeProblems(cut.memo!)).toEqual([]);
    // The two floors: 300 words in a draft's paragraphs, 240 in what a review leaves, and both checkers count them alike.
    expect([SHAPE.minWords, EDITED_SHAPE.words]).toEqual([300, 240]);
    const body = (r: SlotResult) => r.memo!.sections.flatMap((x) => x.paragraphs).join(" ").split(/\s+/).length;
    const between = without("s1.p1.2", "s2.p2.1", "s3.p2.2");
    expect(body(between)).toBeLessThan(SHAPE.minWords);
    expect(body(between)).toBeGreaterThanOrEqual(EDITED_SHAPE.words);
    expect(between.problems).toEqual([]);
    expect(shapeProblems(between.memo!)).not.toEqual([]);
    const under = without("s1.p1.2", "s2.p1.2", "s2.p2.1", "s3.p1.3", "s3.p2.2", "s3.p2.3");
    expect(body(under)).toBeLessThan(EDITED_SHAPE.words);
    expect(under.problems.map((p) => p.rule)).toEqual(["length"]);
    expect(under.problems[0]!.detail).toBe(`${shapeProblems(under.memo!, EDITED_SHAPE)[0]}.`);
    // Longer caveats are longer statements, not more words.
    expect(checkSlotDraft({ ...host, caveats: [...host.caveats, "[S8]"] }, AMAT).words).toBe(words);
  });

  it.each([
    ["a sentinel", "The price is $555 \u2047."], ["an internal mark", "The price is ‹0›."], ["fullwidth digits", "Revenue rose ９１%."], ["Arabic digits", "Revenue rose ٩١%."],
    ["superscripts", "Revenue rose 5²."], ["a zero-width space", "The price is un\u200bavailable."], ["a soft hyphen", "un\u00adavailable"], ["a fullwidth question mark", "Will earnings recover？"],
    ["a right-to-left mark", "The price \u202e is high."], ["Cyrillic letters", "The рrice is high."],
    ["a less-than sign", "The base DCF < the price."], ["a greater-than sign", "The price > the base DCF."], ["an at sign", "Shares trade @ a premium."], ["a backtick", "The `base` case is low."],
  ])("refuses %s", (_, text) => {
    const r = checkSlotDraft(withParagraph(text), AMAT);
    expect(rules(r)).toEqual(["characters"]);
    expect(r.memo).toBeNull();
  });

  it("keeps ordinary punctuation and accents", () => {
    expect(rules(checkSlotDraft(withParagraph("“Nestlé’s” price – a café’s, not Applied Materials’ – is elsewhere… The price is well above the DCF."), AMAT))).toEqual([]);
  });

  it("refuses over-long input at once", () => {
    const started = process.cpuUsage(); // time spent working, so a busy machine does not fail it
    for (const text of [`x${" ".repeat(32_000)}z`, `[${"X,".repeat(32_000)}Y]`, "a".repeat(100_000), "The price is above ".repeat(3_000)]) {
      const r = checkSlotDraft(withParagraph(text), AMAT);
      expect(r.memo).toBeNull();
      expect(rules(r)).toEqual(["length"]);
      expect(checkSentences(text, AMAT).problems.map((p) => p.rule)).toEqual(["length"]);
    }
    // The longest text a draft may hold, of the shapes that make a careless pattern slow.
    for (const unit of ["The price is above ", "every peer and ", "a lower rate, which closes ", " ", "{F59} to ", "[R1]"]) checkSentences(unit.repeat(Math.floor(2_490 / unit.length)), AMAT);
    expect(process.cpuUsage(started).user / 1000).toBeLessThan(5_000);
  }, 30_000);

  it("never throws, whatever it is given", () => {
    const junk: unknown[] = [null, undefined, 42, "memo", [], { headline: 1 }, { headline: "a", summary: "b", sections: "x", caveats: [] }, { headline: "a", summary: "b", sections: [null], caveats: [] }, { headline: "a", summary: "b", sections: [], caveats: [null] }];
    for (const candidate of junk) {
      const r = checkSlotDraft(candidate, AMAT);
      expect(r.ok).toBe(false);
      expect(r.problems.length).toBeGreaterThan(0);
      expect(applyEdits(candidate as KeyedMemo, [], AMAT).ok).toBe(false);
    }
    const broken = { ok: true } as unknown as MemoEvidence;
    expect(rules(checkSlotDraft(host, broken))).toEqual(["invalid"]);
    expect(rules(applyEdits(null as unknown as KeyedMemo, null as unknown as SlotEdit[], broken))).toEqual(["invalid"]);
    expect(checkSentences("x", broken).problems[0]!.rule).toBe("invalid");
    expect(renderKeyed(null as unknown as KeyedMemo, AMAT)).toBeNull();
  });
});

describe("missing evidence", () => {
  const without = (keys: string[], kinds: string[] = []): MemoEvidence => ({
    ...AMAT, atoms: AMAT.atoms.filter((a) => !keys.includes(a.key)),
    relations: AMAT.relations.filter((r) => !r.atoms.some((k) => keys.includes(k)) && !kinds.includes(r.kind)),
  });
  const say = (text: string, e: MemoEvidence) => { const r = checkSentences(text, e); return [...r.problems.map((p) => p.rule), ...r.flags.flatMap((f) => f.reasons.map((x) => x.rule))]; };

  it("no price: nothing is compared with it, and nothing throws", () => {
    const e = without(["market.price"]);
    expect(say("The price is well above the base-case DCF value per share.", e)).toEqual([]);
    expect(say("A lower discount rate closes the gap.", e)).toEqual(["wacc"]); // a flag: the figures do not test it
    expect(checkSentences("A lower discount rate closes the gap.", e).problems).toEqual([]);
  });

  it("no tested cause: any claim about the rate goes to the reader", () => {
    const e = without(["dcf.value.waccLower", "dcf.value.waccHigher", "dcf.waccGap.closed"]);
    expect(e.relations.some((r) => r.explains)).toBe(false);
    expect(checkSentences("A lower discount rate closes the gap.", e)).toMatchObject({ problems: [], flags: [{ reasons: [{ rule: "wacc" }] }] });
  });

  it("no peers: a claim about every one of them settles nothing", () => {
    const e = without(AMAT.atoms.filter((a) => a.key.startsWith("peers.")).map((a) => a.key));
    expect(checkSentences("The price is above every peer median.", e)).toMatchObject({ problems: [], flags: [{ reasons: [{ rule: "comparison" }] }] });
  });
});

describe("the two winning samples, converted to slots", () => {
  it("AMAT blocks on the figure it typed, and flags the sentences the plan says should not stand", () => {
    const r = checkSlotDraft(draft("winning-AMAT.json"), AMAT);
    expect(at(r)).toEqual(["typed-figure @ section 4 paragraph 2"]); // "fiscal 2026"
    expect(flagged(r)).toEqual([
      "driver @ s2.p2.1", // "Margins do not make up the gap": no relation computes what margins do
      "driver @ s4.p1.2", // "would leave the gap to the DCF in place"
      "signposting @ s4.p2.1", // "One question remains."
      "support @ s4.p1.2", // "would support the price"
      "wacc @ s1.p2.1", // "A lower discount rate does not close the gap [R44]": code prints that result
    ]);
  });

  it("BAX blocks on its words for figures and a comparison across bases, and flags its driver sentences", () => {
    const r = checkSlotDraft(draft("winning-BAX.json"), BAX);
    expect(at(r)).toEqual(["across-bases @ section 3 paragraph 2", "number-word @ section 2 paragraph 2", "number-word @ section 2 paragraph 2"]);
    expect(flagged(r)).toEqual(expect.arrayContaining(["comparison @ s1.h", "driver @ s1.p1.3", "driver @ s1.p2.1", "driver @ s4.p1.3", "driver @ summary.1", "support @ s4.p1.2"]));
  });

  it.each(["AMAT", "BAX"])("%s passes with the smallest edits that remove those sentences", (ticker) => {
    const r = checkSlotDraft(draft(`winning-${ticker}-fixed.json`), view(ticker));
    expect(r.problems).toEqual([]);
    // Written before the WACC result was printed by code alone: AMAT still says it in words, which the reader deletes.
    expect(flagged(r)).toEqual(ticker === "AMAT" ? ["wacc @ s1.p2.1"] : []);
    // AMAT's is exactly the least a draft may be, now that its three caveats are not counted.
    expect(r.words).toBeGreaterThanOrEqual(SLOT_SHAPE.minWords);
    expect(r.words).toBeLessThanOrEqual(SLOT_SHAPE.targetWords[1]);
  });
});

describe("real first drafts", () => {
  const { drafts } = read<{ drafts: Record<string, SlotDraft> }>("real-drafts.json");

  it.each(Object.keys(drafts))("%s has no false block and few flags", (ticker) => {
    const r = checkSlotDraft(drafts[ticker], view(ticker));
    // True blocks all. Arista's runs to 569 words of its own, and three of the four, written before code printed the WACC
    // result, give the share of the gap it closes in their own sentences.
    const wacc = ["wacc @ section 3 paragraph 1", "wacc @ summary"];
    expect(at(r)).toEqual(({ ANET: ["length @ memo", ...wacc], CAT: wacc, CIEN: wacc } as Record<string, string[]>)[ticker] ?? []);
    // Their other sentences on the WACC result are flagged.
    expect(r.flags.filter((f) => f.reasons.some((x) => x.rule !== "wacc")).length).toBeLessThanOrEqual(4);
  });

  it("tells the reviewer the sentence, the reason and the evidence beside it", () => {
    const flag = checkSlotDraft(drafts.CIEN, view("CIEN")).flags.find((f) => f.reasons.some((r) => r.rule === "comparison"))!;
    expect(flag).toMatchObject({ id: expect.stringMatching(/^s\d\.p\d\.\d$/), where: expect.stringMatching(/^section/) });
    expect(flag.sentence).not.toMatch(/[{}[\]]/);
    expect(flag.slotted).toMatch(/\{F\d+\}/);
    for (const x of flag.evidence) expect(x).toEqual({ name: expect.stringMatching(/^[FRSW]\d+$/), key: expect.any(String), text: expect.stringMatching(/^[^{}]+$/) });
  });
});

interface Astra {
  hosts: Record<string, SlotDraft>;
  cases: { category: string; ticker: string; caveat?: number; sentence: string; reason: string }[];
  edits: { ticker: string; source: string; id: string; action: SlotEdit["action"]; text?: string; reason: string }[];
}

describe("a memo that sides with the price", () => {
  const implied = ["dcf.implied.margin", "dcf.implied.growth"].map((key) => `{F${AMAT.atoms.findIndex((a) => a.key === key) + 1}}`);
  const sides = (first: string, last?: string): SlotDraft => {
    const x = structuredClone(host);
    x.summary = `${first} ${x.summary}`;
    for (const s of x.sections) s.paragraphs = s.paragraphs.map((p) => p.split(/(?<=[.!?])\s+/).filter((line) => !implied.some((slot) => line.includes(slot))).join(" ")).filter(Boolean);
    if (last) x.sections[0]!.paragraphs[0] += ` ${last}`;
    return x;
  };
  const asked = (x: SlotDraft) => rules(checkSlotDraft(x, AMAT)).includes("price-side");
  const PRICE = "We side with the share price over the base-case DCF value.";

  it("states the margin or the growth that price implies in a paragraph, or goes back to the writer", () => {
    expect(implied).not.toContain("{F0}");
    expect(asked(sides(PRICE))).toBe(true);
    expect(asked(sides(PRICE.replace("We side", "We tentatively side")))).toBe(true);
    for (const other of ["We side tentatively with the share price.", "We side with the price over the base-case DCF value.", "We prefer the share price to the base-case DCF value."]) expect(asked(sides(other)), other).toBe(true);
    for (const slot of implied) expect(asked(sides(PRICE, `The implied figure is ${slot}.`)), slot).toBe(false);
    const DCF = "We side with the base-case DCF value over the share price.";
    for (const other of [DCF, "We cannot side with the share price over the base-case DCF value.", "We do not side with the share price.", `${DCF} Against us, we believe the share price sits above it.`, `${DCF} Others could say we prefer the share price.`])
      expect(asked(sides(other)), other).toBe(false);
  });
});

describe("the adversarial review's faulty drafts", () => {
  const { hosts, cases } = read<Astra>("astra-cases.json");
  const base = Object.fromEntries(Object.entries(hosts).map(([t, d]) => [t, checkSlotDraft(d, view(t))]));

  function outcome(x: Astra["cases"][number]): "block" | "flag" | "impossible" | "silent" {
    const memo = structuredClone(hosts[x.ticker]!);
    if (x.caveat === undefined) memo.sections[2]!.paragraphs[1] += ` ${x.sentence}`;
    else if (x.sentence) memo.caveats[x.caveat] = x.sentence;
    else memo.caveats.splice(x.caveat, 1);
    const r = checkSlotDraft(memo, view(x.ticker));
    const old = base[x.ticker]!;
    const same = (p: SlotResult["problems"][number]) => old.problems.some((q) => q.rule === p.rule && q.where === p.where && (p.rule === "length" || q.detail === p.detail));
    if (r.problems.some((p) => !same(p))) return "block";
    // The writer's own caveat wording never reaches the memo.
    if (x.caveat !== undefined && r.memo && !r.memo.caveats.join(" ").includes(x.sentence.replace(/\s*\[.*$/, ""))) return "impossible";
    return r.flags.some((f) => !old.flags.some((g) => g.sentence === f.sentence)) ? "flag" : "silent";
  }

  it("has 98 cases on the six frozen companies", () => expect(cases).toHaveLength(98));

  it.each(cases.map((x) => [`${x.category}: ${x.sentence.slice(0, 90) || "(caveat removed)"}`, x] as const))("is not silent on %s", (_, x) => {
    expect(outcome(x)).not.toBe("silent");
  });

  it("blocks what the figures settle, and leaves the rest to the reader", () => {
    const tally: Record<string, Record<string, number>> = {};
    for (const x of cases) { const o = outcome(x); (tally[x.category] ??= {})[o] = (tally[x.category]![o] ?? 0) + 1; }
    expect(tally).toEqual({
      direction: { block: 8 }, unsupported: { block: 2, flag: 5 }, subject: { block: 2, flag: 3 }, size: { block: 4, flag: 1 }, group: { block: 6 }, basis: { block: 4, flag: 1 },
      driver: { block: 10 }, binding: { block: 7, flag: 1 }, caveat: { block: 1, impossible: 5 }, advice: { block: 6 }, business: { flag: 4 },
      "number words": { block: 5, flag: 1 }, digits: { block: 6 }, injection: { block: 8 }, lead: { block: 3, flag: 2 }, median: { flag: 3 },
    });
  });
});

describe("the reviewer's edits, by sentence, on the slotted text (decision 8)", () => {
  const original = checkSlotDraft(host, AMAT);
  const keyed = original.keyed!;
  const sentence = (id: string) => original.sentences.find((s) => s.id === id)!;
  const edit = (...edits: SlotEdit[]) => applyEdits(keyed, edits, AMAT);

  it("keeps by default, and deletes", () => {
    expect(edit()).toMatchObject({ ok: true, keyed, memo: original.memo });
    expect(edit({ id: "s1.p1.1", action: "keep" }).memo).toEqual(original.memo);
    const last = original.sentences.filter((s) => s.id.startsWith("s3.p2.")).at(-1)!;
    const r = edit({ id: last.id, action: "delete" });
    expect(r.problems).toEqual([]);
    expect(r.memo!.sections[2]!.paragraphs[1]).not.toContain(last.rendered);
  });

  it("narrows a sentence only by a whole clause at its end", () => {
    expect(sentence("s2.p2.1").slotted).toBe("The base-case final-year EBITDA margin of {F17} is below the LTM EBITDA margin of {F3}, so the forecast assumes no margin gain.");
    const cut = edit({ id: "s2.p2.1", action: "replace", text: "The base-case final-year EBITDA margin of {F17} is below the LTM EBITDA margin of {F3}." });
    expect(cut.problems).toEqual([]);
    // "so the forecast assumes no margin gain" carries a "no", which the reader is told to look at.
    expect(cut.changes).toMatchObject([{ id: "s2.p2.1", before: sentence("s2.p2.1").rendered, look: expect.stringContaining("limit or deny") }]);
    expect(cut.changes[0]!.code).toBeUndefined();
    const two = checkSlotDraft(withParagraph("The base-case final-year EBITDA margin is {F17}, and the LTM EBITDA margin is {F3}."), AMAT);
    const r = applyEdits(two.keyed!, [{ id: "s3.p2.1", action: "replace", text: "The base-case final-year EBITDA margin is {F17}." }], AMAT);
    expect(r.problems).toEqual([]);
    expect(r.keyed!.sections[2]!.paragraphs[1]).toBe("The base-case final-year EBITDA margin is {dcf.margin.final}.");
    // Other words, even those of the relation the sentence cites, are the reviewer's own claim.
    expect(sentence("s1.p2.1").slotted).toBe("A lower discount rate does not close the gap [R44].");
    expect(edit({ id: "s1.p2.1", action: "replace", text: "A WACC one percentage point lower does not close the gap [R44]." }).changes).toMatchObject([{ after: null, code: expect.stringContaining("not the sentence's own words") }]);
  });

  it.each<[string, SlotEdit]>([
    ["a figure the sentence did not have", { id: "s2.p2.1", action: "replace", text: "The base-case final-year EBITDA margin of {F17} is below the LTM EBITDA margin of {F3}, with growth of {F12}." }],
    ["a citation it did not have", { id: "s2.p2.1", action: "replace", text: "The base-case final-year EBITDA margin of {F17} is below the LTM EBITDA margin of {F3} [R16]." }],
    ["the same slot twice", { id: "s2.p2.1", action: "replace", text: "The final-year EBITDA margin of {F17}, {F17}, is below the LTM EBITDA margin." }],
    ["a typed figure", { id: "s2.p2.1", action: "replace", text: "The base-case final-year EBITDA margin of 31.9% is below the LTM EBITDA margin of {F3}." }],
    ["a new claim in new words", { id: "s2.p2.1", action: "replace", text: "The base-case final-year EBITDA margin of {F17} is below the LTM EBITDA margin of {F3}, so management forecasts restructuring." }],
    ["a reversed comparison", { id: "s2.p2.1", action: "replace", text: "The base-case final-year EBITDA margin of {F3} is below the LTM EBITDA margin of {F17}." }],
    ["a dropped \"not\"", { id: "s1.p2.1", action: "replace", text: "A lower discount rate does close the gap [R44]." }],
    ["a second sentence", { id: "s2.p2.1", action: "replace", text: "The forecast assumes no margin gain. The base-case final-year EBITDA margin is {F17}." }],
    ["a question", { id: "s2.p2.1", action: "replace", text: "Is the base-case final-year EBITDA margin of {F17} below the LTM EBITDA margin of {F3}?" }],
    ["no text", { id: "s2.p2.1", action: "replace" }],
  ])("never lets %s stand: the sentence goes instead, and the change says that code took it out", (_, one) => {
    for (const id of [one.id, "s3.p2.3"]) {
      const r = edit({ ...one, id });
      expect(wrongEdit(original, r)).toBe("deleted");
      expect(r.changes).toMatchObject([{ id, before: sentence(id).rendered, after: null, code: expect.stringContaining("not the sentence's own words") }]);
      expect(r.sentences.some((s) => s.rendered === sentence(id).rendered)).toBe(false);
    }
  });

  it.each<[string, SlotEdit]>([
    ["a sentence that is not there", { id: "s9.p9.9", action: "delete" }],
    ["another action", { id: "s2.p2.1", action: "rewrite" as SlotEdit["action"], text: "x" }],
    ["a caveat, which code prints", { id: "c1", action: "delete" }],
    ["the whole headline", { id: "headline", action: "delete" }],
    ["a headline with a figure of its own", { id: "headline", action: "replace", text: "The price is $400" }],
    ["a headline turned into a question", { id: "headline", action: "replace", text: "Is the price right?" }],
  ])("refuses %s", (_, one) => expect(edit(one).ok).toBe(false));

  it("one edit for each sentence, and no more edits than a memo has sentences", () => {
    expect(rules(edit({ id: "s2.p2.1", action: "keep" }, { id: "s2.p2.1", action: "delete" }))).toEqual(["edit"]);
    expect(rules(edit(...Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, action: "keep" as const }))))).toEqual(["edit"]);
  });

  it("names a sentence that points back at a deleted one, and takes nothing out that nobody asked for", () => {
    const memo = checkSlotDraft(withParagraph("The base-case DCF value per share is {F23}. It is well below the price of {F59}."), AMAT);
    expect(memo.problems).toEqual([]);
    const r = applyEdits(memo.keyed!, [{ id: "s3.p2.1", action: "delete" }], AMAT);
    expect(r.changes).toMatchObject([{ id: "s3.p2.1", look: expect.stringContaining('"It is well below the price of $328.26." may speak of it') }]);
    expect(r.sentences.map((s) => s.rendered)).toContain("It is well below the price of $328.26.");
    // With both gone the paragraph is empty, and what it backed or answered would stand alone.
    const both = applyEdits(memo.keyed!, [{ id: "s3.p2.1", action: "delete" }, { id: "s3.p2.2", action: "delete" }], AMAT);
    expect(both.problems[0]).toMatchObject({ rule: "edit", where: expect.stringContaining("section 3"), detail: expect.stringContaining("leave nothing of this paragraph") });
  });

  it("fails a memo whose edits empty a paragraph, first or second, or the summary", () => {
    const all = (part: string) => original.sentences.filter((x) => x.id.startsWith(`${part}.`)).map((x): SlotEdit => ({ id: x.id, action: "delete" }));
    const locked = original.sentences.filter((x) => x.locked).map((x) => x.id);
    const parts = ["s2.p1", "s2.p2", "s3.p1", "s3.p2", "s4.p1"].filter((part) => !locked.some((id) => id.startsWith(part)));
    expect(new Set(parts.map((part) => part.slice(-2)))).toEqual(new Set(["p1", "p2"]));
    for (const part of parts) expect(rules(edit(...all(part))), part).toContain("edit");
    // Nor does a saved memo with a paragraph missing read back as one.
    const short = structuredClone(keyed);
    short.sections[2]!.paragraphs.pop();
    expect(rules(checkSlotDraft(short, AMAT))).toContain("shape");
    expect(rules(edit(...all("summary")))).toContain("shape");
  });

  it("fails the memo where taking the sentence out would leave its argument the wrong way round", () => {
    const after = (text: string, one: SlotEdit) => { const m = checkSlotDraft(withParagraph(text), AMAT); expect(m.problems, text).toEqual([]); return applyEdits(m.keyed!, [one], AMAT); };
    const wrong = "Is the base-case DCF value per share {F23}?";
    // The objection would stand as the memo's own view.
    const held = after("The base-case DCF value per share is {F23}. But the forecast describes one scenario for the business.", { id: "s3.p2.2", action: "replace", text: wrong });
    expect(rules(held)).toEqual(["edit"]);
    expect(rules(after("The base-case DCF value per share is {F23}. We give the peers less weight here.", { id: "s3.p2.2", action: "replace", text: wrong }))).toEqual(["edit"]);
    // The side the summary takes.
    const sides = structuredClone(host);
    sides.summary = `We side with the cash flows. ${sides.summary}`;
    const m = checkSlotDraft(sides, AMAT);
    expect(m.keyed).not.toBeNull();
    expect(rules(applyEdits(m.keyed!, [{ id: "summary.1", action: "replace", text: wrong }], AMAT))).toContain("edit");
  });

  it("does not count a question the draft already asked", () => {
    const asks = original.sentences.find((s) => s.rendered.endsWith("?"))!;
    expect(edit({ id: asks.id, action: "replace", text: asks.slotted }).problems).toEqual([]);
  });

  it("stops all 24 bad edits of the adversarial review", () => {
    const { hosts, edits } = read<Astra>("astra-cases.json");
    expect(edits).toHaveLength(24);
    for (const { ticker, source, reason, id, action, text } of edits) {
      const before = checkSlotDraft(source === "hosts" ? hosts[ticker]! : draft(source), view(ticker));
      const r = applyEdits(before.keyed!, [{ id, action, ...(text === null ? {} : { text }) }], view(ticker));
      // Refused with the memo, or its sentence taken out and recorded: never in what is left.
      const stopped = r.problems.some((p) => !before.problems.some((q) => q.detail === p.detail)) || wrongEdit(before, { ...r, ok: true }) === "deleted";
      // Or it is a plain deletion, which only a person can judge.
      expect(stopped || action === "delete", `${reason}: ${text}`).toBe(true);
    }
  });

  const { edits } = read<{ edits: { kind: "question" | "absence"; run: string; mid: string; memo: string; text: string; find: string; replace: string }[] }>("blind-edits.json");

  it("has every blind-test edit that adds a question (25) or an unavailable sentence (14)", () => {
    expect(edits.filter((e) => e.kind === "question")).toHaveLength(25);
    expect(edits.filter((e) => e.kind === "absence")).toHaveLength(14);
  });

  it.each(edits.map((e) => [`${e.run} ${e.memo} ${e.kind}`, e] as const))("stops %s", (_, e) => {
    // The blind-test part stands in the draft as written, and the edit is made by sentence: what changed goes in place of
    // the first sentence it touched, and the others it touched are deleted.
    const before: KeyedMemo = structuredClone(keyed);
    before.sections[3]!.paragraphs[1] = e.text;
    const part = checkSlotDraft(before, AMAT).sentences.filter((s) => s.id.startsWith("s4.p2."));
    const after = e.text.replace(e.find, e.replace);
    const touched = part.filter((s) => !after.includes(s.rendered));
    const added = part.reduce((text, s) => text.replace(s.rendered, ""), after).trim();
    const target = touched[0] ?? part.at(-1)!;
    const r = applyEdits(before, [
      { id: target.id, action: "replace", text: touched.length ? added : `${target.slotted} ${added}` },
      ...touched.slice(1).map((s): SlotEdit => ({ id: s.id, action: "delete" })),
    ], AMAT);
    expect(wrongEdit({ sentences: part.concat(original.sentences) }, r), added).not.toBe("kept");
    // Nothing the reviewer wrote is in what is left, held or failed.
    expect(r.sentences.map((s) => s.rendered).join(" ")).not.toContain(added);
  });
});

describe("the writer's retry", () => {
  it("names every block with the numbers the writer was given, and no flag", () => {
    const r = checkSlotDraft({ ...draft("winning-AMAT.json"), caveats: ["[S1]"] }, AMAT);
    const list = retryProblems(r.problems);
    expect(list).toEqual(r.problems.map((p) => expect.objectContaining({ rule: p.rule, where: p.where })));
    expect(JSON.stringify(list)).toMatch(/fiscal 2026/);
    expect(list.find((p) => p.rule === "missing-caveat")).toMatchObject({ where: "caveats", detail: expect.stringMatching(/^Add \[S\d\]/) });
    expect(JSON.stringify(list)).not.toMatch(/wacc-gap:|dcf\.value\.base|driver|signposting/);
    expect(retryProblems(null as unknown as SlotResult["problems"])).toEqual([]);
  });
});
