// =============================================================================
// What the December 2026 pilot changed in the slot memo's checks: 25 memos were written, none could publish. A figure
// that misleads without a statement carries it, a citation names the relation its figures are in, and a size word goes
// too far no more easily after "With the other assumptions held". On frozen evidence, with no key and no spend.
// =============================================================================

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { memoPrompt, type MemoEvidence } from "@/workspace/memoRelations";
import { checkAnswer, draftJob, SLOT_MEMO_FORM, SLOT_REVIEW_SYSTEM, SLOT_WRITER_SYSTEM, slotReviewMessage } from "../../scripts/memos/slotPrompt";
import { checkSlotDraft, limitations, narrowSizes, slotIds, slotView, type SlotDraft } from "../../scripts/memos/slots";
import { AMAT, BAX, host, says, withParagraph } from "./fixtures/memoSlots";

const ids = slotIds(AMAT), F = (key: string) => `{${ids.name(key)}}`;
const relation = (a: string, b: string) => `[${ids.name(AMAT.relations.find((r) => r.kind === "compare" && r.atoms.length === 2 && r.atoms.includes(a) && r.atoms.includes(b))!.key)}]`;

/** AMAT with a statement its trailing revenue misleads without. */
const qualified = (statedWith = ["company.revenue"], e: MemoEvidence = AMAT): MemoEvidence => slotView({ ...e, statements: [...e.statements,
  { key: "statement.trailingAcquisition", kind: "trailing-acquisition", text: "Trailing revenue includes an acquisition's.", atoms: [], from: { label: "Acquisition", value: "Test" }, statedWith }] });

describe("a figure that misleads without a statement", () => {
  const e = qualified(), names = slotIds(e), name = names.name("statement.trailingAcquisition"), slot = `{${names.name("company.revenue")}}`;
  const quiet = "The forecast describes one scenario for the business.", figure = `Trailing revenue is ${slot}.`, stated = `[${name}].`, printed = "Trailing revenue includes an acquisition's.";
  type Texts = Partial<Record<"headline" | "summary" | "heading" | "first" | "third" | "fourth", string>>;
  /** A memo that shows trailing revenue only in the parts given. */
  const draft = (texts: Texts): SlotDraft => ({ headline: texts.headline ?? "The forecast and the price", summary: texts.summary ?? quiet, caveats: host.caveats,
    sections: ["One", "Two", "Three", "Four"].map((heading, i) => ({ heading: (i === 2 && texts.heading) || heading, paragraphs: [(i === 0 && texts.first) || quiet, (i === 2 && texts.third) || (i === 3 && texts.fourth) || quiet] })) });
  const read = (texts: Texts, evidence: MemoEvidence = e) => checkSlotDraft(draft(texts), evidence);
  const missing = (texts: Texts, evidence?: MemoEvidence) => read(texts, evidence).problems.filter((p) => p.rule === "missing-statement");

  it("has it printed at the end of the first paragraph that shows one, and the retry says what to write there", () => {
    expect(missing({ third: `${figure} ${quiet}` })).toEqual([expect.objectContaining({ where: "section 3 paragraph 2", detail: `${slot} misleads without [${name}]. After its own sentences, end this paragraph with [${name}]. Each stands alone and code prints it; a citation beside a sentence prints nothing.` })]);
    expect(missing({ third: `${figure} ${quiet} ${stated}` })).toEqual([]);
    // Said once is enough; said only later is not.
    expect(missing({ third: `${figure} ${stated}`, fourth: figure })).toEqual([]);
    expect(missing({ third: figure, fourth: `${figure} ${stated}` })).toEqual([expect.objectContaining({ where: "section 3 paragraph 2", detail: expect.stringContaining(`[${name}] stands in section 4 paragraph 2 now, and code prints it once: take it out there.`) })]);
  });

  it("counts only what a reader is shown: a citation beside a sentence, or one printed elsewhere already, is not", () => {
    for (const inline of [`Trailing revenue is ${slot} [${name}].`, `${figure} [${name}]`, `Trailing revenue is ${slot} [${name}]. ${quiet}`]) {
      expect(read({ third: inline }).memo!.sections[2]!.paragraphs[1], inline).not.toContain(printed);
      expect(missing({ third: inline }), inline).toHaveLength(1);
    }
    // Cited twice, once beside the sentence and once alone, it is printed.
    expect(missing({ third: `Trailing revenue is ${slot} [${name}]. ${stated}` })).toEqual([]);
    // Printed in the first paragraph, code would print nothing where the figure stands.
    const early = { first: `${quiet} ${stated}`, third: `${figure} ${stated}` };
    expect(read(early).memo!.sections[2]!.paragraphs[1]).not.toContain(printed);
    expect(missing(early)).toEqual([expect.objectContaining({ detail: expect.stringContaining("stands in section 1 paragraph 1 now") })]);
  });

  it("is asked for in the memo's first paragraph where only a title, the summary or a caveat shows the figure", () => {
    for (const texts of [{ headline: `Trailing revenue of ${slot}` }, { summary: figure }, { heading: `Trailing revenue of ${slot}` }]) {
      expect(missing(texts), JSON.stringify(texts)).toEqual([expect.objectContaining({ where: "section 1 paragraph 1" })]);
      expect(missing({ ...texts, first: `${quiet} ${stated}` })).toEqual([]);
      // Where a paragraph shows it too, that is where the statement stands.
      expect(missing({ ...texts, third: `${figure} ${stated}` })).toEqual([]);
    }
    const caveat = AMAT.statements.find((s) => limitations(AMAT).includes(ids.name(s.key)) && s.atoms.length)!, shown = qualified([caveat.atoms[0]!]);
    expect(checkSlotDraft({ ...draft({}), caveats: [`[${slotIds(shown).name(caveat.key)}]`] }, shown).problems.filter((p) => p.rule === "missing-statement")).toEqual([expect.objectContaining({ where: "section 1 paragraph 1" })]);
  });

  it("is not asked of a memo that shows no such figure, or of evidence with no such statement", () => {
    expect(missing({})).toEqual([]);
    expect(missing({ third: figure }, AMAT)).toEqual([]);
  });

  it("ends the paragraph with every statement it needs, in one order, then the watch item, in the prompt, the check and the retry", () => {
    const watch = BAX.watchItems[0]!, shows = [...watch.text.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!).filter((key) => key !== "company.period");
    const two = slotView({ ...qualified(shows, BAX), statements: [...qualified(shows, BAX).statements, { key: "statement.zz", kind: "trailing-acquisition", text: "A second statement.", atoms: [], from: { label: "Second", value: "Test" }, statedWith: shows }] });
    const at = slotIds(two), [A, B, W] = ["statement.trailingAcquisition", "statement.zz", watch.key].map((key) => `[${at.name(key)}].`);
    // The watch item prints the figure itself.
    const wants = (fourth: string) => missing({ fourth }, two);
    expect(wants(`${quiet} ${W}`)).toEqual([expect.objectContaining({ where: "section 4 paragraph 2", detail: expect.stringContaining(`end this paragraph with ${A} ${B} ${W} Each`) })]);
    expect(wants(`${quiet} ${A} ${B} ${W}`)).toEqual([]);
    for (const wrong of [`${quiet} ${W} ${A} ${B}`, `${quiet} ${A} ${W} ${B}`, `${A} ${B} ${quiet} ${W}`, `${quiet} ${B} ${A} ${W}`, `${quiet} ${A} ${B} ${W} ${quiet}`]) expect(wants(wrong), wrong).toHaveLength(1);
    // A figure alone, without the watch item, asks for the same order.
    const own = `Trailing earnings are {${at.name(shows[0]!)}}.`;
    expect(missing({ third: `${own} ${A} ${B}` }, two)).toEqual([]);
    expect(missing({ third: `${own} ${B} ${A}` }, two)).toHaveLength(1);
    const { user } = draftJob("x", { company: "Baxter", ticker: "BAX", evidence: two });
    expect(user).toContain(`Code prints ${A} ${B} ${W} at the end of a paragraph: cite each alone, as its own sentence, in this order where they meet.`);
    expect(user).toMatch(new RegExp(`- ${at.name(watch.key)}, which shows F\\d+ and F\\d+, ends the last paragraph`));
    // No instruction elsewhere gives the end of a paragraph to one of them alone.
    expect(SLOT_WRITER_SYSTEM).not.toMatch(/end the last paragraph|last sentence/i);
  });

  it("leaves the watch item last in the memo, with or without a statement before it", () => {
    const W = `[${slotIds(BAX).name(BAX.watchItems[0]!.key)}].`, shapes = (texts: Texts) => read(texts, BAX).problems.filter((p) => p.rule === "shape");
    expect(shapes({ fourth: `${quiet} ${W}` })).toEqual([]);
    expect(shapes({ fourth: `${W} ${quiet}` })).toEqual([expect.objectContaining({ where: "section 4 paragraph 2", detail: `End this paragraph with ${W} Nothing follows.` })]);
    // Printed in the summary, code would print nothing at the end.
    expect(shapes({ summary: `${quiet} ${W}`, fourth: `${quiet} ${W}` })).toEqual([expect.objectContaining({ where: "summary", detail: expect.stringContaining("take it out here") })]);
    expect(shapes({ third: `${quiet} ${W}` })).toEqual([expect.objectContaining({ where: "section 3 paragraph 2", detail: `${W.slice(0, -1)} ends the memo's last paragraph, and code prints it once: take it out here.` })]);
  });

  it("is asked for in the writer's request by the same names, and is not offered as a caveat", () => {
    const said = (evidence: MemoEvidence) => draftJob("x", { company: "Applied Materials", ticker: "AMAT", evidence }).user;
    expect(said(e)).toContain(`- ${name} qualifies ${names.name("company.revenue")}. It ends the first paragraph to show one, or the memo's first if only a title, the summary or a caveat does.`);
    expect(said(AMAT)).not.toMatch(/qualifies F|Code prints \[S/);
    expect(limitations(e)).not.toContain(name);
  });
});

describe("a citation beside two figures", () => {
  it("blocks when the evidence has the relation they are in and the sentence cites another", () => {
    const text = (cite: string) => `The share price of ${F("market.price")} is above the base-case DCF value per share of ${F("dcf.value.base")} ${cite}.`;
    expect(says(text(relation("market.price", "dcf.value.base")))).toEqual([]);
    expect(says(text(relation("dcf.margin.final", "company.ebitdaMargin")))).toContain("block citation");
  });
  it("supports two figures only where the evidence sets the two against each other: a group needs a member that does", () => {
    const [price, base] = ["market.price", "dcf.value.base"], median = "peers.priceEarnings.value.median", pair = AMAT.relations.find((r) => r.kind === "compare" && r.subject === base && r.reference[0] === median) ?? AMAT.relations.find((r) => r.kind === "compare" && r.subject === median && r.reference[0] === base)!;
    const way = pair.subject === base ? pair.direction : pair.direction === "above" ? "below" : "above";
    const group = AMAT.relations.find((r) => r.group && r.subject === price && [base, median].every((key) => r.group!.members.some((m) => AMAT.relations.find((x) => x.key === m)!.atoms.includes(key))))!;
    const text = (cite: string) => `The base-case DCF value per share of ${F(base)} is ${way} the value per share on the peers' median P / E of ${F(median)} ${cite}.`;
    expect(says(text(`[${ids.name(pair.key)}]`))).toEqual([]);
    // "The price is above every central value" says nothing of one central value against another.
    expect(says(text(`[${ids.name(group.key)}]`))).toContain("block citation");
    // The price against one of its members is in it.
    const member = AMAT.relations.find((r) => r.key === group.group!.members.find((m) => AMAT.relations.find((x) => x.key === m)!.atoms.includes(base)))!;
    expect(says(`The share price of ${F(price)} is ${member.direction} the base-case DCF value per share of ${F(base)} [${ids.name(group.key)}].`)).toEqual([]);
  });
  it("is read the same with the figures in brackets", () => {
    const text = (cite: string) => `The share price (${F("market.price")}) is above the base-case DCF value per share (${F("dcf.value.base")}) ${cite}.`;
    expect(says(text(relation("market.price", "dcf.value.base")))).toEqual([]);
    expect(says(text(relation("dcf.margin.final", "company.ebitdaMargin")))).toContain("block citation");
    expect(says(text(relation("market.price", "dcf.value.base")).replace("above", "below"))).toContain("block reversed");
    // "The DCF value" may be another case's to the first reading, which only asks; the second knows, and its block stands.
    const loose = (side: string) => says(`The DCF value per share (${F("dcf.value.base")}) is ${side} the share price (${F("market.price")}) ${relation("market.price", "dcf.value.base")}.`);
    expect(loose("above").filter((x) => x === "block reversed")).toHaveLength(1);
    expect(loose("below")).not.toContain("block reversed");
  });
  it("is still only a flag where words name one of the figures", () => {
    expect(says(`The share price is above the base-case DCF value per share of ${F("dcf.value.base")} ${relation("dcf.margin.final", "company.ebitdaMargin")}.`)).not.toContain("block citation");
  });
});

describe("a return target before the sponsor's price (Astra's recheck of PR #69)", () => {
  const kinds = ["minimum", "demanding"] as const, other = relation("dcf.margin.final", "company.ebitdaMargin");
  const forms = (kind: string) => { const [target, price] = [F(`lbo.targetReturn.${kind}`), F(`lbo.sponsorPrice.${kind}`)]; return [
    `the sponsor's base-case price per share at the ${kind} annual return target (${target}) – ${price}`,
    `the base-case price per share a sponsor could pay at the ${kind} annual return target (${target}) of ${price}`,
    `the base-case price per share a sponsor could pay at the ${kind} annual return target (${target}), ${price}`,
    `the base-case price per share a sponsor could pay for a yearly return (${target}) at ${price}`,
    `the base-case price per share a sponsor could pay for a ${target} yearly return (${price})`,
  ]; };
  it.each(kinds)("hides neither a reversed comparison nor an unrelated citation: %s", (kind) => {
    const key = `lbo.sponsorPrice.${kind}`, held = AMAT.relations.find((r) => r.kind === "compare" && r.subject === "market.price" && r.reference[0] === key)!, way = held.direction as "above" | "below";
    const cite = `[${ids.name(held.key)}]`, wrong = way === "above" ? "below" : "above";
    for (const figure of forms(kind)) for (const price of [`The share price of ${F("market.price")}`, `The share price (${F("market.price")})`]) {
      const text = (word: string, by: string) => `${price} is ${word} ${figure} ${by}.`;
      expect(says(text(way, cite)).filter((x) => x.startsWith("block")), text(way, cite)).toEqual([]);
      expect(says(text(wrong, cite)), text(wrong, cite)).toContain("block reversed");
      expect(says(text(way, other)), text(way, other)).toContain("block citation");
      // In the whole memo too, whose other sentences are sound.
      expect(checkSlotDraft(withParagraph(text(way, cite)), AMAT).ok).toBe(true);
      expect(checkSlotDraft(withParagraph(text(wrong, cite)), AMAT).ok).toBe(false);
    }
  });
});

describe("the share of the gap a discount rate closes", () => {
  it("stands only in the tested result: any sentence of the writer's with it blocks, and the citation alone prints it", () => {
    const gap = F("dcf.waccGap.closed"), tested = AMAT.relations.find((r) => r.explains)!, cite = `[${ids.name(tested.key)}]`;
    for (const text of [`The discount-rate sensitivity closes ${gap} of the gap to the share price.`, `A WACC one percentage point lower closes ${gap} of the gap to the share price ${cite}.`, `The share the test closes is ${gap}.`]) expect(says(text), text).toContain("block wacc");
    expect(says(`${cite}.`)).toEqual([]);
  });
});

describe("a size word after the condition every implied rate carries", () => {
  // A relation that says "above" or "below" and no more, between two margins.
  const plain = AMAT.relations.find((r) => r.kind === "compare" && r.size === "clear" && r.atoms.length === 2 && r.atoms.every((key) => /margin/i.test(key)) && r.atoms.some((key) => key.startsWith("dcf.implied")))
    ?? AMAT.relations.find((r) => r.kind === "compare" && r.size === "clear" && r.atoms.length === 2)!;
  const [a, b] = plain.atoms as [string, string], phrase = (key: string) => AMAT.atoms.find((x) => x.key === key)!.phrase;
  const sentence = (opening: string, size: string) => `${opening}${opening ? phrase(a) : phrase(a).replace(/^t/, "T")}, ${F(a)}, is ${size}${plain.direction} ${phrase(b)}, ${F(b)} [${ids.name(plain.key)}].`;
  const narrowed = (text: string) => (narrowSizes(withParagraph(text), AMAT).draft as SlotDraft).sections[2]!.paragraphs[1];

  it("is taken out as it is without that opening", () => {
    expect(narrowed(sentence("", "well "))).toBe(sentence("", ""));
    expect(narrowed(sentence("With the other assumptions held, ", "well "))).toBe(sentence("With the other assumptions held, ", ""));
  });
  it("is left where the sentence doubts or supposes", () => {
    const doubt = sentence("If the other assumptions held, ", "well ");
    expect(narrowed(doubt)).toBe(doubt);
  });
});

describe("the writer's instructions, the answer's form and the reviewer's rules", () => {
  const form = JSON.stringify(SLOT_MEMO_FORM);
  it("ask for nothing the reviewer strikes: no view that turns on something, no rate the price needs", () => {
    for (const text of [SLOT_WRITER_SYSTEM.replace(/Avoid stock phrases:[^\n]*/, ""), form]) expect(text).not.toMatch(/turns on|needs? to be true|what the share price needs/);
    expect(SLOT_WRITER_SYSTEM).toContain("The price does not need, require, want, assume or set it");
    expect(SLOT_REVIEW_SYSTEM).toContain("the price does not need or require it");
  });
  it("let the memo take the side the writer is told to take, for reasons held to the other rules", () => {
    expect(SLOT_WRITER_SYSTEM).toContain("The summary's first sentence names the side");
    expect(SLOT_REVIEW_SYSTEM).toMatch(/A view is expected, and is not advice[^\n]*held to rules 1 to 4/);
  });
  it("gives both models the same closed set of method reasons and the same directions for a judgment", () => {
    const definitions = (prompt: string) => prompt.match(/^Established method reasons[^\n]*(?:\n- [^\n]+)+/m)?.[0];
    const reasons = definitions(SLOT_WRITER_SYSTEM);
    expect(reasons).toEqual(definitions(SLOT_REVIEW_SYSTEM));
    expect(reasons?.split("\n").slice(1)).toEqual([
      "- EV / Revenue applies to sales without a separate margin input.",
      "- EV / EBITDA uses earnings before interest, taxes, depreciation and amortization.",
      "- EV / EBIT uses operating income.",
      "- P / E values equity from net income.",
      "- Peer and precedent multiples do not model the forecast year by year.",
      "- An offer-premium value adds a premium to the share price, so it gives no independent evidence for or against that price.",
      "- The DCF discounts forecast free cash flows and terminal value.",
      "- A sponsor's buyout price measures what a sponsor could pay for a target return.",
    ]);
    for (const prompt of [SLOT_WRITER_SYSTEM, SLOT_REVIEW_SYSTEM]) {
      expect(prompt).toContain(reasons + "\n\nNever equate the EBITDA behind a peer or deal multiple with the EBITDA behind the DCF's implied margin.");
      expect(prompt).not.toContain("Deal EBITDA excludes stock compensation");
    }
    expect(SLOT_WRITER_SYSTEM).toContain("nothing wider: add no words of your own to that reason");
    expect(SLOT_REVIEW_SYSTEM).toContain("a sentence without one can still be wrong");
    expect(SLOT_WRITER_SYSTEM).toContain("one reason below for the method used, nothing wider");
    expect(SLOT_REVIEW_SYSTEM).toContain("strike any method rationale outside this list, applied to the wrong method or extended to a claim about this company, a cause or market behavior");
    const side = "Judging implied growth or margin too low supports a value above the price. Judging it too high supports a value below. Siding with the price permits neither judgment. A value on either side is not itself support for the price. Present contrary evidence as an objection and answer it. The side needs a stated reason from this company's evidence, and a method's definition alone is not one. An objection may be answered with a method reason, but not only by saying that we give it less weight.";
    expect(SLOT_WRITER_SYSTEM).toContain(side);
    expect(SLOT_REVIEW_SYSTEM.split("\n").find((line) => line.startsWith("6. Form."))).toContain(side);
  });
  it("asks both models for headings that name their subject and claim nothing, and for a headline that claims", () => {
    expect(SLOT_WRITER_SYSTEM).toMatch(/Each heading names what its section weighs and claims nothing[^\n]*The first sentence under it makes the claim/);
    expect(SLOT_WRITER_SYSTEM).toContain("The headline states the comparison you weigh most");
    expect(form).toContain("the subject both paragraphs under it weigh, with no claim about it");
    // A reviewer told only that titles make a point would strike a heading that names one.
    expect(SLOT_REVIEW_SYSTEM).toContain("The headline makes a concrete point no wider than the evidence. A heading need only name what its section weighs; one that claims something is held to the evidence like a sentence.");
  });
  it("qualifies the subject's stock compensation add-back without changing any numbered evidence", () => {
    const [header, ...lines] = memoPrompt({ ...AMAT, beforeStockComp: false }).split("\n");
    const [adjusted, ...same] = memoPrompt({ ...AMAT, beforeStockComp: true }).split("\n");
    expect(header).toContain("Subject EBITDA adds back available stock compensation for deals only.");
    expect(adjusted).toContain("Subject EBITDA adds back available stock compensation for deals and peers.");
    expect(same).toEqual(lines);
  });
  it("model no comparison the reviewer should strike: a value stands against the price, never a multiple", () => {
    const quoted = [...SLOT_WRITER_SYSTEM.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    for (const text of quoted.filter((x) => /multiples|P \/ E|EV \/ EBITDA/.test(x) && !/^(?:the peers' P|peer multiples)/.test(x))) expect(text, text).toMatch(/\bvalues?\b/i);
    expect(SLOT_WRITER_SYSTEM).toContain('never "the peers\' P / E" or "peer multiples"');
  });
  it("give examples no slot or citation of a real company's facts", () => {
    expect(SLOT_WRITER_SYSTEM).not.toMatch(/[{[][FRSW]\d/);
    expect(SLOT_REVIEW_SYSTEM).not.toMatch(/[{[][FRSW]\d/);
    expect(form).not.toMatch(/[{[][FRSW]\d/);
  });
  it("let the titles and the summary state what the body does, the summary's first sentence with no reason", () => {
    expect(SLOT_WRITER_SYSTEM).toContain("within the paragraphs, state each comparison once");
    expect(SLOT_WRITER_SYSTEM).not.toContain("Never repeat a comparison");
    expect(SLOT_WRITER_SYSTEM).toContain("names the side, and needs no reason there");
  });
  it("give the same limits in the prompt as in the form", () => {
    expect(form).toMatch(/One sentence, under 16 words/);
    expect(form).toMatch(/A noun phrase, under 8 words/);
  });
});

describe("the reviewer's notes", () => {
  it("leave out the warning a statement replaces, whose own words can put a debt rise after a deal that followed it", () => {
    const note = "Between the two balance sheets debt rose, after an acquisition completed later.", noted = { ...qualified(), context: [...AMAT.context, { label: "Acquisition", text: note }] } as MemoEvidence;
    const from = (value: string): MemoEvidence => ({ ...noted, statements: noted.statements.map((s) => (s.kind === "trailing-acquisition" ? { ...s, from: { ...s.from, value } } : s)) });
    const sent = (evidence: MemoEvidence) => { const subject = { company: "Applied Materials", ticker: "AMAT", evidence }; return slotReviewMessage(subject, checkAnswer(subject, structuredClone(host))); };
    expect(sent(from(note))).not.toContain(note);
    expect(sent(from(note))).toContain("Trailing revenue includes an acquisition's.");
    // Every other note goes, and this one too where the statement comes from something else.
    expect(sent(from("Goodwill"))).toContain(note);
    for (const x of slotView(AMAT).context) expect(sent(from(note))).toContain(JSON.stringify(`${x.label}: ${x.text}`));
  });
});

describe("a title's length", () => {
  it("counts a multiple's name as one word", () => {
    const titled = (heading: string) => { const d: SlotDraft = structuredClone(host); d.sections[0]!.heading = heading; return checkSlotDraft(d, AMAT).problems.filter((p) => p.rule === "shape").length; };
    expect(titled("Peer EV / EBITDA values all exceed the price")).toBe(0);
    expect(titled("Peer EV / EBITDA values all exceed the current share price")).toBe(1);
    // Only a multiple's name: a slash between other words joins nothing.
    expect(titled("Growth / margins point to a lower share price")).toBe(1);
    expect(titled("Growth / margin / valuation / outlook / comparison / forecast / price / year")).toBe(1);
  });
});
