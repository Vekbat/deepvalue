// =============================================================================
// What stood between the memo rules and publishing (Dec 23, 2026): sentences an independent reviewer got past them after
// the first paid probe, and what an edit may leave of them for a person to read (memoSlotSafeEdits.test.ts has the rule).
// On frozen evidence, with no key and no spend.
// =============================================================================

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { MemoEvidence } from "@/workspace/memoRelations";
import { DECIDING_EFFORT, REVIEWER_MODEL } from "../../scripts/memos/config";
import { checkAnswer, settleReview, slotReview, type Settled, type SlotSubject } from "../../scripts/memos/slotPrompt";
import { checkSentences, narrowSizes, slotIds, type SlotDraft } from "../../scripts/memos/slots";
import { AMAT, read, withParagraph } from "./fixtures/memoSlots";

const step5 = read<{ companies: Record<string, { company: string; evidence: MemoEvidence }> }>("evidence-step5.json").companies;
const amat: SlotSubject = { company: "Applied Materials", ticker: "AMAT", evidence: AMAT };
const subject = (ticker: string): SlotSubject => (ticker === "AMAT" ? amat : { ...step5[ticker]!, ticker });
const slotted = (text: string, e: MemoEvidence) => text.replace(/\{([a-z][\w.]+)\}/gi, (_, key: string) => {
  const name = slotIds(e).name(key);
  if (name === key) throw new Error(`No ${key} in this evidence`);
  return `{${name}}`;
});
/** What one rule says of each sentence: "block", "flag" or "" for silence. */
const rule = (name: string, ticker: string, rows: [want: string, text: string][]) => it.each(rows.map(([want, text]) => [want || "silent", text, want] as const))(`${ticker}, %s: %s`, (_, text, want) => {
  const { evidence, company } = subject(ticker);
  const { problems, flags } = checkSentences(slotted(text, evidence), evidence, { issuer: { ticker, company } });
  expect([...problems.filter((p) => p.rule === name).map(() => "block"), ...flags.flatMap((f) => f.reasons.filter((r) => r.rule === name).map(() => "flag"))].join(", ")).toBe(want);
});

const OTHER = "The forecast describes one scenario for the business.";
type Edit = [id: string, text: string | null];
/** As a pilot settles it: held for a person, or failed on a rule that is clear. A weekly run fails every one of them. */
const settle = (draft: SlotDraft, ...edits: Edit[]): Settled => {
  const result = checkAnswer(amat, draft);
  expect(result.problems).toEqual([]);
  const by = (pilot: boolean) => settleReview(amat, result, {
    request: slotReview("", amat, result).request, model: REVIEWER_MODEL, effort: DECIDING_EFFORT,
    answer: { verdict: "edits", rules: [1], reasons: ["Not supported"], edits: edits.map(([id, text]) => ({ id, action: text === null ? "delete" : "replace", text })) },
  }, pilot);
  expect(by(false).outcome).toBe("failed");
  return by(true);
};
const said = (x: Settled) => ("result" in x && x.result ? x.result.sentences.map((s) => s.rendered) : []);
/** A draft whose third section opens on these sentences after its own, and goes on with `second` in its next paragraph. */
const across = (end: string, second: string): SlotDraft => { const draft = withParagraph(second); draft.sections[2]!.paragraphs[0] += ` ${end}`; return draft; };

const DENIALS = [
  "It is a misconception that", "It is implausible that", "It is impossible that", "It is absurd to conclude that", "It is a stretch to conclude that", "We are unconvinced that", "We are skeptical that",
  "The evidence contradicts the view that", "There is insufficient evidence that", "The figures rule out the possibility that", "It is a fallacy that", "It is a myth that", "It is far from clear that",
  "No reader of the filings would conclude that", "Critics are fond of the idea that", "Pretending that",
];

describe("a denial keeps its size word", () => {
  const claim = "the share price of {market.price} is well below the peers' median EV / EBITDA value of {peers.evEbitda.value.median}";
  const narrowed = (text: string) => narrowSizes({ headline: "The gap", summary: slotted(text, AMAT), sections: [], caveats: [] }, AMAT, { issuer: { ticker: "AMAT", company: amat.company } }).narrowed;
  it.each(DENIALS)("%s ...", (opening) => expect(narrowed(`${opening} ${claim}.`)).toEqual([]));
  it.each([`T${claim.slice(1)}, a view the evidence contradicts.`, `T${claim.slice(1)}: a misconception.`])("%s", (text) => expect(narrowed(text)).toEqual([]));
  it("and a plain statement loses it", () => {
    expect(narrowed(`T${claim.slice(1)}.`)).toMatchObject([{ words: "well" }]);
    expect(narrowed(`Applied Materials' ${claim.slice(4)}.`)).toMatchObject([{ words: "well" }]);
  });
});

describe("a replacement cannot turn its sentence round", () => {
  const to = (old: string, next: string) => settle(withParagraph(`${old} ${OTHER}`), ["s3.p2.1", next]);
  it.each([
    ...DENIALS.map((x) => [`${x} the forecast supports the price.`, "The forecast supports the price."]),
    ["Nothing in the forecast supports the price.", "The forecast supports the price."],
    ["Part of the forecast supports the price.", "The forecast supports the price."],
    ["The forecast supports the view that the price is high.", "The forecast supports the price."],
    ["The forecast weakly supports the price.", "The forecast supports the price."],
    ["The forecast supports the price in the upside case.", "The forecast supports the price."],
    ["The forecast supports the price in theory.", "The forecast supports the price."],
    ["The price looks cheap beside its peers.", "The price looks cheap."],
    ["The price looks cheap to a hurried reader.", "The price is cheap to a hurried reader."],
    ["We doubt the forecast is right, and the peers support the price.", "The peers support the price."],
  ])("%s -> %s", (old, next) => {
    const after = to(old!, next!);
    // No reader is shown the reviewer's own wording: the sentence goes, and the memo fails where it clearly cannot.
    expect(said(after)).not.toContain(next);
    expect(after.outcome === "held" ? after.changes : [{ after: null, asked: next, code: "failed" }]).toMatchObject([{ after: null, asked: next, code: expect.any(String) }]);
  });
});

describe("what an edit leaves behind", () => {
  const objection = "The peer valuations support the share price.";
  it.each(["The DCF tells a different story.", "But we side with the DCF against the share price.", "Our view is that the DCF is right.", "We reject that conclusion."])("keeps an objection from standing alone: %s", (answer) => {
    const draft = across(objection, `${answer} ${OTHER}`);
    // Deleted by the reviewer, or by code when the replacement is refused: the same hole either way.
    for (const edit of [null, "Do we reject the price?"]) expect(settle(draft, ["s3.p2.1", edit])).toMatchObject({ outcome: "failed", reasons: expect.arrayContaining([expect.stringMatching(/nothing answers|cannot go/)]) });
  });
  it("in one paragraph too, and one answer of two is enough", () => {
    expect(settle(withParagraph(`${objection} The DCF tells a different story. ${OTHER}`), ["s3.p2.2", null]).outcome).toBe("failed");
    expect(settle(across(objection, `The DCF tells a different story at {F23} a share. We side with the DCF. ${OTHER}`), ["s3.p2.1", null]).outcome).toBe("held");
  });
  it("keeps the exception to what the paragraph before it says", () => {
    expect(settle(across("The price is above the peers.", `The exception is one multiple. ${OTHER}`), ["s3.p2.1", "Is the exception one multiple?"]).outcome).toBe("failed");
  });
});

describe("the price a sponsor pays, with a premium and without", () => {
  const earns = "earns a base-case return of {lbo.irr.base}";
  rule("entry-price", "TKO", [
    ["block", `A sponsor paying the share price ${earns}.`],
    ["block", `A sponsor paying the share price without a premium ${earns}.`],
    ["block", `A sponsor paying the share price plus no premium ${earns}.`],
    ["block", `A sponsor paying the share price with no premium ${earns}.`],
    ["flag", `A sponsor paying the share price less a discount ${earns}.`],
    ["flag", `A sponsor paying the share price plus a discount ${earns}.`],
    ["flag", `A sponsor paying a discount to the share price ${earns}.`],
    ["", `A sponsor paying the share price plus a premium ${earns}.`],
    ["", `A sponsor paying the share price including the modelled premium ${earns}.`],
    ["", `The sponsor pays the share price together with a premium and ${earns}.`],
    ["", `The sponsor pays the share price plus a premium of {lbo.entryPremium} and ${earns}.`],
    ["", `The sponsor pays a premium to the share price, and ${earns}.`],
  ]);
});

describe("the exit multiple a DCF does not use, wherever the sentence puts it", () => {
  rule("exit-multiple", "DXCM", [
    ["flag", "The buyout does not use an exit multiple, but the DCF uses an exit multiple."],
    ["block", "The DCF uses an exit multiple instead of perpetuity growth."],
    ["flag", "An exit multiple is used in the DCF and the buyout."],
    ["block", "An exit multiple is used in the DCF."],
    ["", "The DCF does not use an exit multiple."],
    ["", "The buyout uses an exit multiple, but the DCF does not use an exit multiple."],
    ["", "The DCF uses perpetuity growth, and an exit multiple is used in the buyout."],
    ["", "The DCF uses growth in perpetuity rather than a terminal exit multiple."],
  ]);
});

describe("a range said not to reach round the price", () => {
  rule("bracket", "ATO", [
    ["", "The peers' EV / EBIT values are insufficient to bracket the price."],
    ["", "The peers' EV / EBIT values are too low to bracket the price."],
    ["", "The peers' EV / EBIT values are too high to bracket the price."],
    ["", "The peers' EV / EBIT values are not enough to bracket the price."],
    ["block", "The peers' EV / EBIT values bracket the price."],
  ]);
});

describe("trailing growth in one sentence and a comparison with it in the next", () => {
  rule("trailing", "MTD", [
    ["flag", "Trailing revenue growth was {company.revenueGrowth}. The price implies growth of {dcf.implied.growth}, which is higher than that."],
    ["block", "Trailing revenue growth was {company.revenueGrowth}. That falls short of price-implied growth of {dcf.implied.growth}."],
    ["flag", "The price implies growth of {dcf.implied.growth} compared, over the same period, with trailing growth of {company.revenueGrowth}."],
    ["", "Trailing revenue growth was {company.revenueGrowth}. The price implies growth of {dcf.implied.growth}."],
    ["", "Trailing revenue growth was {company.revenueGrowth}. The price implies growth of {dcf.implied.growth}, above the base case's compound rate of {dcf.growth.compound}."],
  ]);
});
