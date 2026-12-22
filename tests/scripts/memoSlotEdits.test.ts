// =============================================================================
// What stood between the memo rules and publishing (Dec 23, 2026): sentences an independent reviewer got past them after
// the first paid probe, and the edits of that probe's reviews that failed a memo for no reason a reader would care about.
// On frozen evidence, with no key and no spend.
// =============================================================================

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { MemoEvidence } from "@/workspace/memoRelations";
import { DECIDING_EFFORT, REVIEWER_MODEL } from "../../scripts/memos/config";
import { checkAnswer, settleReview, slotReview, type Settled, type SlotSubject } from "../../scripts/memos/slotPrompt";
import { checkSentences, checkSlotDraft, narrowSizes, slotIds, type SlotDraft } from "../../scripts/memos/slots";
import { AMAT, host, read, withParagraph } from "./fixtures/memoSlots";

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
const settle = (draft: SlotDraft, ...edits: Edit[]): Settled => {
  const result = checkAnswer(amat, draft);
  expect(result.problems).toEqual([]);
  return settleReview(amat, result, {
    request: slotReview("", amat, result).request, model: REVIEWER_MODEL, effort: DECIDING_EFFORT,
    answer: { verdict: "edits", rules: [1], reasons: ["Not supported"], edits: edits.map(([id, text]) => ({ id, action: text === null ? "delete" : "replace", text })) },
  });
};
const said = (x: Settled) => ("result" in x && x.result ? x.result.sentences.map((s) => s.rendered) : []);
/** A draft whose third section opens on these sentences after its own, and goes on with `second` in its next paragraph. */
const across = (end: string, second: string): SlotDraft => { const draft = withParagraph(second); draft.sections[2]!.paragraphs[0] += ` ${end}`; return draft; };
const lastOf = (draft: SlotDraft) => checkSlotDraft(draft, AMAT).sentences.filter((s) => s.id.startsWith("s3.p1.")).at(-1)!.id;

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
    expect(after).toMatchObject({ outcome: "edited", automatic: [{ id: "s3.p2.1", why: expect.stringContaining("Its replacement was refused") }] });
    expect(said(after)).not.toContain(next);
  });
  it.each([
    ["The price is demanding, so the forecast has little room.", "The price is demanding."],
    ["The price is demanding, so the forecast needs a recovery.", "The forecast needs a recovery."],
    ["Peers and buyouts point below the price.", "Buyouts point below the price."],
    ["The forecast is cautious, because the company could not say what comes next.", "The forecast is cautious."],
  ])("but may still lose a clause, a subject or its reason: %s -> %s", (old, next) => {
    const after = to(old, next);
    // "Little" is in the clause that goes, and it limits nothing that stays: still refused, for the rule cannot tell.
    if (/little/.test(old)) return expect(said(after)).not.toContain(next);
    expect(after).toMatchObject({ outcome: "edited", automatic: [] });
    expect(said(after)).toContain(next);
  });
});

describe("what an edit leaves behind", () => {
  const premise = "The forecast assumes margins will recover.";
  it.each(["The price depends on it.", "The price needs it.", "The price requires that recovery.", "The price rests on that.", "The whole case leans on them too."])("goes with its premise: %s", (leaning) => {
    const after = settle(withParagraph(`${premise} ${leaning} ${OTHER}`), ["s3.p2.1", null]);
    expect(after).toMatchObject({ outcome: "edited", automatic: [{ id: "s3.p2.2", why: "It refers back to a sentence that is gone or cut." }] });
    expect(said(after)).not.toContain(leaning);
  });
  it("leaves a sentence whose own words say what it means", () => {
    for (const own of ["The company says it will spend more.", "The price requires that margins hold for years.", "The filing gives a range and the forecast sits inside it."]) {
      expect(settle(withParagraph(`${premise} ${own} ${OTHER}`), ["s3.p2.1", null])).toMatchObject({ outcome: "edited", automatic: [] });
    }
  });

  // The probe's EME memo: the reviewer took out the paragraph that named the margin, and "averages 10.2%" was left of nothing.
  describe("a rate that only the sentence now gone gave a name", () => {
    const margin = "The base case ends with an EBITDA margin of {dcf.margin.final}.", bare = "Our base case ends at {dcf.margin.final}.";
    const at = (...sentences: string[]) => settle(withParagraph(slotted([...sentences, OTHER].join(" "), AMAT)), ["s3.p2.1", null]);
    const rendered = (text: string) => text.replace("{dcf.margin.final}", AMAT.atoms.find((a) => a.key === "dcf.margin.final")!.text);
    it("goes too", () => {
      const after = at(margin, bare);
      expect(after).toMatchObject({ outcome: "edited", automatic: [{ id: "s3.p2.2", why: "It refers back to a sentence that is gone or cut." }] });
      expect(said(after)).not.toContain(rendered(bare));
    });
    it("stays where it names itself, where what is left before it does, or where it is a value a share", () => {
      for (const kept of [[premise, margin], [premise, margin, bare], [premise, "Our base case gives {dcf.value.base} a share."]]) {
        const after = at(...kept);
        expect(after).toMatchObject({ outcome: "edited", automatic: [] });
      }
    });
  });

  const objection = "The peer valuations support the share price.";
  it.each(["The DCF tells a different story.", "But we side with the DCF against the share price.", "Our view is that the DCF is right.", "We reject that conclusion."])("keeps an objection from standing alone: %s", (answer) => {
    const draft = across(objection, `${answer} ${OTHER}`);
    // Deleted by the reviewer, or by code when the replacement is refused: the same hole either way.
    for (const edit of [null, "Do we reject the price?"]) expect(settle(draft, ["s3.p2.1", edit]).outcome).toBe("failed");
    // The host's own objection opens the section, so it has to go as well.
    expect(settle(draft, ["s3.p1.1", null], [lastOf(draft), null], ["s3.p2.1", null]).outcome).toBe("edited");
  });
  it("in one paragraph too, and one answer of two is enough", () => {
    expect(settle(withParagraph(`${objection} The DCF tells a different story. ${OTHER}`), ["s3.p2.2", null]).outcome).toBe("failed");
    expect(settle(across(objection, `The DCF tells a different story. We side with the DCF. ${OTHER}`), ["s3.p2.1", null]).outcome).toBe("edited");
  });
  it("keeps the exception to what the paragraph before it says", () => {
    expect(settle(across("The price is above the peers.", `The exception is one multiple. ${OTHER}`), ["s3.p2.1", "Is the exception one multiple?"]).outcome).toBe("failed");
  });
});

describe("edits that failed a memo and need not", () => {
  const heading = (text: string) => settle(host, ["s1.h", text]);
  const old = host.sections[0]!.heading;
  it("writes the topic where a heading's replacement is refused, or is a name without its verb", () => {
    const draft = structuredClone(host);
    draft.sections[0]!.heading = "The price requires margins it hasn't shown";
    const after = settle(draft, ["s1.h", "The price"]);
    expect(after).toMatchObject({ outcome: "edited", automatic: [{ id: "s1.h", sentence: draft.sections[0]!.heading, why: expect.stringContaining("Its replacement was refused"), now: expect.any(String) }] });
    const now = "automatic" in after ? after.automatic[0]!.now! : "";
    expect(said(after)).toContain(now);
    expect(said(after)).not.toContain("The price");
    for (const stub of ["Growth", "The next filing"]) expect(heading(stub)).toMatchObject({ outcome: "edited", automatic: [{ id: "s1.h", sentence: old, now }] });
  });
  it("gives no two sections one heading", () => {
    const after = settle(host, ["s1.h", "Growth"], ["s2.h", "Growth"], ["s3.h", "Growth"], ["s4.h", "Growth"]);
    expect(after.outcome).toBe("edited");
    const now = "automatic" in after ? after.automatic.map((x) => x.now) : [];
    expect(new Set(now).size).toBe(4);
  });
  it("takes a deleted heading the same way, and never writes a headline", () => {
    const after = settleReview(amat, checkAnswer(amat, host), { request: slotReview("", amat, checkAnswer(amat, host)).request, model: REVIEWER_MODEL, effort: DECIDING_EFFORT, answer: { verdict: "edits", rules: [1], reasons: ["Not supported"], edits: [{ id: "s1.h", action: "delete", text: null }] } });
    expect(after).toMatchObject({ outcome: "edited", automatic: [{ id: "s1.h", why: "The reviewer deleted this heading." }] });
    expect(settle(host, ["headline", "Applied Materials"]).outcome).toBe("failed");
  });
  it("lets a sentence drop the reason it gives for itself, and keeps the side it takes", () => {
    const view = "We still side with the peers, because a peer multiple imports whatever the market assumes about other companies and cannot test it.";
    const after = settle(withParagraph(`${OTHER} ${view}`), ["s3.p2.2", "We still side with the peers."]);
    expect(after).toMatchObject({ outcome: "edited", automatic: [] });
    expect(said(after)).toContain("We still side with the peers.");
    // Without the comma, "not ... because" may deny the reason and not the claim.
    expect(said(settle(withParagraph(`The price is not low because the forecast is cautious. ${OTHER}`), ["s3.p2.1", "The price is not low."]))).not.toContain("The price is not low.");
  });
  it("keeps the conclusion both texts end on when the reviewer's own words for the rest are refused", () => {
    const both = "They assume the market quote is right and cannot test it, so we give them no weight against our view.";
    const after = settle(withParagraph(`${OTHER} ${both}`), ["s3.p2.2", "They cannot test it, so we give them no weight against our view."]);
    expect(after).toMatchObject({ outcome: "edited", automatic: [{ id: "s3.p2.2", sentence: both, now: "We give them no weight against our view." }] });
    expect(said(after)).toContain("We give them no weight against our view.");
    // A conclusion the reviewer changed is not one both of them kept.
    expect(settle(withParagraph(`${OTHER} ${both}`), ["s3.p2.2", "They cannot test it, so we give them little weight."]).outcome).toBe("failed");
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
