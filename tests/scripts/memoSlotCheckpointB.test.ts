// =============================================================================
// Checkpoint B (Dec 23, 2026): what an independent review found in the memo rules, findings 10 to 13, and two sentences
// from the second free run. Each wrong sentence was accepted, narrowed or passed in silence before; each true one beside
// it was blocked, or must stay free. On frozen evidence, with no key and no spend.
// =============================================================================

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { MemoEvidence } from "@/workspace/memoRelations";
import { DECIDING_EFFORT, REVIEWER_MODEL } from "../../scripts/memos/config";
import { checkAnswer, settleReview, slotReview, slotReviewMessage, type Settled, type SlotSubject } from "../../scripts/memos/slotPrompt";
import { replayReview } from "../../scripts/memos/slotReplay";
import { checkSentences, checkSlotDraft, narrowSizes, slotIds, type SlotDraft } from "../../scripts/memos/slots";
import { AMAT, frozen, host, read, withParagraph } from "./fixtures/memoSlots";

const step5 = read<{ companies: Record<string, { company: string; evidence: MemoEvidence }> }>("evidence-step5.json").companies;
const amat: SlotSubject = { company: "Applied Materials", ticker: "AMAT", evidence: AMAT };
const subject = (ticker: string): SlotSubject => (step5[ticker] ? { ...step5[ticker]!, ticker } : { company: ticker, ticker, evidence: frozen[ticker]! });

/** A sentence written with keys, as a writer would give it by number. A key the evidence lacks fails the test. */
const slotted = (text: string, e: MemoEvidence) => text.replace(/\{([a-z][\w.]+)\}/gi, (_, key: string) => {
  const name = slotIds(e).name(key);
  if (name === key) throw new Error(`No ${key} in this evidence`);
  return `{${name}}`;
});
const found = (ticker: string, text: string) => {
  const { evidence, company } = subject(ticker);
  const { problems, flags } = checkSentences(slotted(text, evidence), evidence, { issuer: { ticker, company } });
  return { says: [...problems.map((p) => `block ${p.rule}`), ...flags.flatMap((f) => f.reasons.map((r) => `flag ${r.rule}`))], flags };
};
/** What one rule says of each sentence: "block", "flag" or "" for silence. */
const rule = (name: string, ticker: string, rows: [want: string, text: string][]) => it.each(rows.map(([want, text]) => [want || "silent", text, want] as const))(`${ticker}, %s: %s`, (_, text, want) => {
  const said = found(ticker, text).says.filter((x) => x.endsWith(` ${name}`)).map((x) => x.split(" ")[0]);
  expect(said.join(", ")).toBe(want);
});

const OTHER = "The forecast describes one scenario for the business.";
type Edit = [id: string, text: string | null];
const settle = (draft: SlotDraft, ...edits: Edit[]): Settled => {
  const result = checkAnswer(amat, draft);
  expect(result.problems).toEqual([]);
  const by = (pilot: boolean) => settleReview(amat, result, {
    request: slotReview("", amat, result).request, model: REVIEWER_MODEL, effort: DECIDING_EFFORT,
    answer: { verdict: edits.length ? "edits" : "approve", rules: edits.length ? [1] : [], reasons: ["Not supported"], edits: edits.map(([id, text]) => ({ id, action: text === null ? "delete" : "replace", text })) },
  }, pilot);
  // As a pilot settles it, where a person reads every edited memo. A weekly run publishes none.
  if (edits.length) expect(by(false).outcome).toBe("failed");
  return by(true);
};
const sentences = (x: Settled) => ("result" in x && x.result ? x.result.sentences.map((s) => s.rendered) : []);

describe("10. a size word is taken out of a plain statement only", () => {
  const narrowed = (ticker: string, text: string) => { const { evidence } = subject(ticker); return narrowSizes({ headline: "The gap", summary: slotted(text, evidence), sections: [], caveats: [] }, evidence, { issuer: { ticker, company: subject(ticker).company } }).narrowed; };
  const price = "the share price of {market.price}", peers = "the peers' median EV / EBITDA value of {peers.evEbitda.value.median}";
  const implied = "implied growth of {dcf.implied.growth}", compound = "the base case's compound rate of {dcf.growth.compound}";
  it.each([
    ["AMAT", `It is not true that ${price} is well below ${peers}.`],
    ["AMAT", "It is not true that the base-case final-year EBITDA margin of {dcf.margin.final} is well below the LTM EBITDA margin of {company.ebitdaMargin}."],
    ["AMAT", `We would not call ${price} well below ${peers}.`],
    ["AMAT", `It would be wrong to say that ${price} is well below ${peers}.`],
    ["INCY", `The ${implied} is hardly well below ${compound}.`],
    ["INCY", `It is not true that the ${implied} is well below ${compound}.`],
    ["INCY", `The ${implied} is barely below ${compound}.`],
    ["INCY", `The ${implied} is scarcely below ${compound}.`],
  ])("%s keeps its words, and is flagged: %s", (ticker, text) => {
    expect(narrowed(ticker, text)).toEqual([]);
    expect(found(ticker, text).says).toContain("flag comparison");
  });
  it.each([
    ["AMAT", "The base-case final-year EBITDA margin of {dcf.margin.final} is well below the LTM EBITDA margin of {company.ebitdaMargin}.", "well"],
    ["INCY", `The ${implied} is well below ${compound}.`, "well"],
    ["INCY", `The ${implied} is just below ${compound}.`, "just"],
  ])("%s loses it: %s", (ticker, text, words) => expect(narrowed(ticker, text)).toMatchObject([{ words }]));
  it("does not block a denial that is true, or pass one that is false", () => {
    for (const side of ["above", "below"]) expect(found("AMAT", `It is not true that ${price} is ${side} ${peers}.`).says).toEqual(["flag comparison"]);
  });
});

describe("11. a replacement that turns the claim round, or is no sentence", () => {
  const to = (old: string, next: string) => settle(withParagraph(`${old} ${OTHER}`), ["s3.p2.1", next]);
  it.each([
    ["The evidence hardly supports the price.", "The evidence supports the price."],
    ["The forecast barely supports the price.", "The forecast supports the price."],
    ["The peers rarely support the price.", "The peers support the price."],
    ["Growth is unlikely to support the price.", "Growth is to support the price."],
    ["We doubt the forecast supports the price.", "The forecast supports the price."],
    ["The forecast implies little growth.", "The forecast implies growth."],
    ["The forecast fails to support the price.", "The forecast supports the price."],
    ["The forecast assumes margins will recover.", "Margins will recover."],
    ["The forecast is cautious, and the price assumes growth.", "The forecast is cautious"],
    ["The forecast is cautious.", "The forecast is"],
    ["The forecast is cautious.", "The forecast is."],
  ])("%s -> %s", (old, next) => {
    const after = to(old, next);
    // No reader is shown the reviewer's own wording: the sentence goes, and the memo fails where it clearly cannot.
    if (old !== "The forecast is cautious, and the price assumes growth.") expect(after.outcome === "held" ? after.changes : [{ after: null, code: "" }]).toMatchObject([{ after: null, code: expect.any(String) }]);
    // A clause off the end, without its full stop: code puts that back, or the two sentences would run together.
    else expect(after).toMatchObject({ outcome: "held", changes: [{ after: "The forecast is cautious." }] });
  });
  it("still takes a clause off the end of a sentence", () => {
    const after = to("The forecast is cautious, so the price assumes growth.", "The forecast is cautious.");
    expect(after).toMatchObject({ outcome: "held", changes: [{ after: "The forecast is cautious." }] });
    expect(sentences(after)).toContain("The forecast is cautious.");
  });
});

describe("12. what a deletion leaves behind", () => {
  const objection = "The peer valuations support the share price.", answer = "But we side with the DCF against the share price.";
  it("fails the memo when the reviewer deletes the answer to an objection that stays", () => {
    expect(settle({ ...host, summary: `${objection} ${answer}` }, ["summary.2", null]).outcome).toBe("failed");
    expect(settle(withParagraph(`${objection} ${answer}`), ["s3.p2.2", null]).outcome).toBe("failed");
    expect(settle(withParagraph(`${objection} But the DCF does not. ${OTHER}`), ["s3.p2.2", null]).outcome).toBe("failed");
  });
  // An answer limits something by its own words, and nothing shows that what it limited went with it.
  it("fails with both gone too, and for an aside that opens like an answer", () => {
    expect(settle(withParagraph(`${objection} ${answer} ${OTHER}`), ["s3.p2.1", null], ["s3.p2.2", null]).outcome).toBe("failed");
    expect(settle(withParagraph(`${OTHER} Still, the next filing is the first test of it. The price is above every DCF case.`), ["s3.p2.2", null]).outcome).toBe("failed");
  });

  const premise = "The forecast assumes margins will recover to {F17}.";
  const open = (second: string) => { const draft = withParagraph(second); draft.sections[2]!.paragraphs[0] += ` ${premise}`; return draft; };
  const last = checkSlotDraft(open(OTHER), AMAT).sentences.filter((s) => s.id.startsWith("s3.p1.")).at(-1)!.id;
  it.each<[string, SlotDraft, Edit, leans: string]>([
    ["in the next paragraph, after code deleted its premise", open(`That recovery is central to the case. ${OTHER}`), [last, "Will margins recover?"], "That recovery is central to the case."],
    ["in the next paragraph, after the reviewer did", open(`That recovery is central to the case. ${OTHER}`), [last, null], "That recovery is central to the case."],
    ["in the same one", withParagraph(`${premise} That is central to the case. ${OTHER}`), ["s3.p2.1", null], "That is central to the case."],
  ])("shows the reader a sentence that may lean on it %s", (_, draft, edit, leans) => {
    const after = settle(draft, edit);
    expect(after).toMatchObject({ outcome: "held", changes: [{ id: edit[0], look: expect.stringContaining(`"${leans}" may speak of it`) }] });
    // Code takes nothing more out on its own: the sentence stands in the memo the person reads.
    expect(sentences(after)).toContain(leans);
  });
});

describe("13. what a figure stands for: no block on a true sentence, no silence on a doubtful one", () => {
  rule("entry-price", "TKO", [
    ["", "A sponsor earns {lbo.irr.base} on entry at the share price plus a premium."],
    ["", "A sponsor earns {lbo.irr.base} at the market price plus the modelled premium."],
    ["", "The sponsor pays the share price plus a premium of {lbo.entryPremium} and earns {lbo.irr.base}."],
    ["", "The sponsor pays the share price plus the modelled premium and earns {lbo.irr.base}."],
    // The modelled entry is above the share price, so a reader looks at one said to be below it.
    ["flag", "The return of {lbo.irr.base} assumes an entry at a discount to the share price."],
    ["flag", "A sponsor paying today's price would earn more than {lbo.irr.base}."],
    ["flag", "At the current share price, a sponsor earns {lbo.irr.base}."],
    ["flag", "A sponsor earns {lbo.irr.base} at today's share price."],
    ["flag", "A sponsor buying at market earns {lbo.irr.base}."],
    ["block", "A sponsor paying today's price would earn {lbo.irr.base}."],
    ["", "At the modelled entry price, a sponsor earns {lbo.irr.base}."],
  ]);
  rule("exit-multiple", "DXCM", [
    ["", "The DCF uses perpetuity growth in place of an exit multiple."],
    ["", "The DCF uses perpetuity growth, unlike an exit multiple approach."],
    ["", "The DCF uses perpetuity growth, not an exit multiple."],
    ["flag", "The DCF relies on perpetual growth, whereas the exit multiple belongs to the leveraged transaction."],
    ["flag", "The DCF uses an exit multiple and the buyout uses the same one."],
    ["flag", "The DCF uses an exit multiple, but the buyout does not."],
    ["block", "The DCF uses an exit multiple to calculate terminal value."],
  ]);
  rule("bracket", "ATO", [
    ["", "The peers' EV / EBIT values fall short of bracketing the price."],
    ["", "The peers' EV / EBIT values fail to bracket the price."],
    ["", "The peers' EV / EBIT values bracket the price implied by the base case."],
    ["flag", "Only the peers' median EV / EBIT and the DCF bracket the share price."],
    ["flag", "The share price is bracketed by the peers' EV / EBIT range."],
    ["flag", "The share price is bracketed by the peers' range."],
    ["block", "The peers' EV / EBIT values bracket the price."],
  ]);
  it("reads \"fall short of bracketing\" as no comparison of its own", () => expect(found("ATO", "The peers' EV / EBIT values fall short of bracketing the price.").says).toEqual([]));

  const implied = "The price implies revenue growth of {dcf.implied.growth}", trailing = "growth of {company.revenueGrowth}";
  rule("trailing", "MTD", [
    ["flag", `${implied}, compared with trailing ${trailing}.`],
    ["flag", `${implied} against trailing ${trailing}.`],
    ["flag", `${implied} over the forecast period, versus trailing ${trailing}.`],
    ["flag", `${implied}, a faster pace than trailing ${trailing}.`],
    ["flag", `${implied}, more than twice the trailing ${trailing}.`],
    ["flag", `${implied}, far in excess of trailing ${trailing}.`],
    ["flag", `${implied}, which dwarfs trailing ${trailing}.`],
    ["flag", `${implied}, above both the base case's compound rate of {dcf.growth.compound} and trailing ${trailing}.`],
    ["flag", `Trailing revenue ${trailing} over the past year leaves the price implying {dcf.implied.growth}.`],
    ["flag", "Trailing revenue growth was {company.revenueGrowth} over the past year, versus price-implied growth of {dcf.implied.growth}."],
    ["block", `${implied}, which exceeds trailing ${trailing}.`],
    ["block", `${implied}, well above trailing ${trailing}.`],
    ["", `${implied} over the forecast period. Trailing revenue growth was {company.revenueGrowth}.`],
    ["", `${implied} over the forecast, trailing growth was {company.revenueGrowth}.`],
    ["", `${implied} over the forecast, trailing ${trailing} aside.`],
    ["", `${implied} over the forecast horizon, trailing ${trailing} notwithstanding.`],
    ["", `${implied} over the forecast period, with trailing ${trailing}.`],
    ["", `${implied}, above the base case's compound rate of {dcf.growth.compound}, and trailing growth was {company.revenueGrowth}.`],
    ["", "Trailing revenue growth was {company.revenueGrowth} over the last year, while the price implies growth of {dcf.implied.growth}."],
  ]);
});

describe("from the second free run", () => {
  rule("label", "AMAT", [["", "The peer median EV / EBITDA value rests on the last twelve months' EBITDA of {company.ebitda}, not on the forecast margin."]]);
  // The same words about the DCF, which runs on its forecast, and about the wrong case are still wrong.
  rule("label", "MTD", [["block", "The DCF rests on growth of {company.revenueGrowth}."]]);
  rule("label", "AMAT", [["block", "The downside case rests on a final-year margin of {dcf.margin.final}."]]);

  // Carrier's price is inside both its DCF ranges and the peers' EV / EBITDA range, and below their EV / Revenue range.
  rule("support", "CARR", [
    ["flag", "Cash flow forecasts offer the price little support"],
    ["flag", "The base case gives the share price no support."],
    ["flag", "Peer EBITDA multiples do not support the price."],
    ["flag", "The price finds support in peer revenue multiples, not in our cash flows."],
    ["", "Peer revenue multiples give the price little support."],
    ["", "The filing gives little support for a higher margin."],
  ]);
  it("puts the ranges the price is inside beside the heading", () => {
    const { evidence, company } = subject("CARR");
    const { flags } = checkSlotDraft({ headline: "Carrier's margins fade", summary: OTHER, sections: [{ heading: "Cash flow forecasts offer the price little support", paragraphs: [OTHER] }], caveats: [] }, evidence, { issuer: { ticker: "CARR", company } });
    const flag = flags.find((f) => f.id === "s1.h")!;
    expect(flag.reasons.map((r) => r.rule)).toContain("support");
    expect(flag.evidence.map((x) => x.key)).toEqual(expect.arrayContaining(["market.price", "range:market.price:dcf.cases", "range:market.price:dcf.waccRange"]));
    expect(flag.evidence.filter((x) => x.key.startsWith("range:")).map((x) => x.text).join(" ")).toMatch(/inside the range of DCF values/);
  });
});

describe("a saved review replayed as the lane would read its draft", () => {
  const draft = withParagraph(`The base-case final-year EBITDA margin of {F17} is well below the LTM EBITDA margin of {F3}. ${OTHER}`);
  const approve = { verdict: "approve", rules: [], reasons: ["Every sentence is supported"], edits: [] };
  it("takes out the size word the lane took out before the review", () => {
    const reviewed = checkAnswer(amat, draft);
    expect(reviewed.narrowed).toHaveLength(1);
    expect(replayReview(amat, draft, slotReviewMessage(amat, reviewed), approve).settled).toMatchObject({ outcome: "approved" });
  });
  it("still reads a review from before the lane did so", () => {
    const written = checkSlotDraft(draft, AMAT, { issuer: { ticker: "AMAT", company: amat.company } });
    expect(replayReview(amat, draft, slotReviewMessage(amat, written), approve).draft.sentences.map((s) => s.rendered).join(" ")).toContain("well below the LTM");
  });
});
