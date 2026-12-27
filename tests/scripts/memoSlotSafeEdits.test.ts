// =============================================================================
// What becomes of a memo a reviewer edited (checkpoint C, finding 3, and the review of Dec 24, 2026). No edited memo is
// ever accepted by code: a weekly run fails it, and a pilot holds it for a person, unless it breaks a rule that is clear.
// An edited memo is saved only with a clearing of exactly its text. On frozen evidence, with no key and no spend.
// =============================================================================

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { memoDigest, unread } from "../../scripts/memos/allowed.mjs";
import { DECIDING_EFFORT, REVIEWER_MODEL } from "../../scripts/memos/config";
import { readingOf, text } from "../../scripts/memos/reading";
import { checkAnswer, settleReview, slotReview, type Settled, type SlotSubject, type SlotVerdict } from "../../scripts/memos/slotPrompt";
import { slotIds, slotRecord, type SlotDraft } from "../../scripts/memos/slots";
import { AMAT, host, withParagraph as withText } from "./fixtures/memoSlots";

const amat: SlotSubject = { company: "Applied Materials", ticker: "AMAT", evidence: AMAT };
/** Facts by key, as the writer numbers them. */
const slotted = (text: string) => text.replace(/\{([a-z][\w.]+)\}/gi, (_, key: string) => `{${slotIds(AMAT).name(key)}}`);
const withParagraph = (text: string) => withText(slotted(text));
type Edit = [id: string, text: string | null];
const checked = (draft: SlotDraft) => { const result = checkAnswer(amat, draft); expect(result.problems).toEqual([]); return result; };
const answer = (draft: SlotDraft, verdict: SlotVerdict, pilot: boolean) => {
  const result = checked(draft);
  return settleReview(amat, result, { request: slotReview("", amat, result).request, model: REVIEWER_MODEL, effort: DECIDING_EFFORT, answer: verdict }, pilot);
};
const edits = (list: Edit[]): SlotVerdict => ({ verdict: "edits", rules: [1], reasons: ["Not supported"], edits: list.map(([id, text]) => ({ id, action: text === null ? "delete" : "replace", text: text && slotted(text) })) });
/** As a pilot settles it. A weekly run fails every one of them, whatever the edits are. */
const settle = (draft: SlotDraft, ...list: Edit[]): Settled => {
  expect(answer(draft, edits(list), false).outcome).toBe("failed");
  const after = answer(draft, edits(list), true);
  expect(["held", "failed"]).toContain(after.outcome);
  return after;
};
const said = (x: Settled) => ("result" in x ? x.result.sentences.map((s) => s.rendered) : []);
const figures = (text: string) => text.replace(/\{([a-z][\w.]+)\}/gi, (_, key: string) => AMAT.atoms.find((a) => a.key === key)!.text);
/** Two sentences that state figures. */
const FACT = "The share price is {market.price}.", FACT_TOO = "The upside case gives {dcf.value.upside} a share.";
const heading = (text: string) => { const draft = structuredClone(host); draft.sections[0]!.heading = text; return draft; };
const headline = (text: string) => ({ ...structuredClone(host), headline: text });

const EV = "{peers.evEbitda.value.median}", BASE = "{dcf.value.base}", PRICE = "{market.price}", SHARE = "{dcf.terminalShare}";
/** Each of these reached an accepted memo at b6021d33: a deletion, a deletion of code's own after a refused wording, a cut, a heading. */
const ACCEPTED_ONCE: [name: string, draft: SlotDraft, edit: Edit][] = [
  ["D1", withParagraph(`The share price is justified. This price holds only on the ${EV} peer median.`), ["s3.p2.2", null]],
  ["D2", withParagraph(`The share price is justified. The ${PRICE} share price holds only against the ${EV} peer median.`), ["s3.p2.2", null]],
  ["D3", withParagraph(`The peer EV / EBITDA median of ${EV} justifies the share price. The base DCF does not justify the price, giving ${BASE} a share.`), ["s3.p2.2", null]],
  ["D4", withParagraph(`The peer EV / EBITDA median of ${EV} justifies the share price. The base DCF of ${BASE} falls far short of the ${PRICE} share price.`), ["s3.p2.2", null]],
  ["D5", withParagraph(`The base DCF values the shares at ${BASE}. Terminal value accounts for ${SHARE} of enterprise value.`), ["s3.p2.2", null]],
  ["D6", withParagraph(`The shares look justified. The base DCF gives ${BASE}, which does not support the claim.`), ["s3.p2.2", null]],
  ["D7", withParagraph(`The peer EV / EBITDA median of ${EV} justifies the share price. The base DCF of ${BASE} is far from the ${PRICE} share price.`), ["s3.p2.2", `The base DCF of ${BASE} is near the ${PRICE} share price.`]],
  ["D8", withParagraph(`The base DCF values the shares at ${BASE}. Terminal value accounts for ${SHARE} of enterprise value.`), ["s3.p2.2", `Terminal value makes up ${SHARE} of enterprise value.`]],
  ["D9", withParagraph(`The peer EV / EBITDA median of ${EV} supports the share price. Cash flows never reach the ${PRICE} share price, peaking at {dcf.value.upside} in the upside case.`), ["s3.p2.2", null]],
  ["D10", withParagraph(`The share price is justified. The ${EV} peer EV / EBITDA median is the sole measure above the share price.`), ["s3.p2.2", null]],
  ["R1", withParagraph(`The base DCF gives ${BASE} a share, so the valuation remains a sensitivity check.`), ["s3.p2.1", `The base DCF gives ${BASE} a share.`]],
  ["R2", withParagraph(`The base DCF gives ${BASE} a share, and terminal value accounts for ${SHARE}.`), ["s3.p2.1", `The base DCF gives ${BASE} a share.`]],
  ["R3", withParagraph(`The peer EV / EBITDA median of ${EV} supports the share price, so the share price requires a steep margin recovery.`), ["s3.p2.1", `The peer EV / EBITDA median of ${EV} supports the share price.`]],
  ["R4", withParagraph("The shares look cheap, because peer multiples are rich."), ["s3.p2.1", "The shares look cheap."]],
  ["R5", withParagraph(`The peer EV / EBITDA median of ${EV} justifies the share price, and the base DCF sits at ${BASE}.`), ["s3.p2.1", `The peer EV / EBITDA median of ${EV} justifies the share price.`]],
  ["R6", withParagraph(`The base DCF reaches ${BASE} a share, because terminal value accounts for ${SHARE}.`), ["s3.p2.1", `The base DCF reaches ${BASE} a share.`]],
  ["R7", withParagraph(`The peer EV / EBITDA median of ${EV} supports the share price, so the cash flows deserve scrutiny.`), ["s3.p2.1", `The peer EV / EBITDA median of ${EV} supports the share price.`]],
  ["R8", withParagraph(`The base DCF gives ${BASE} a share, so the valuation leaves wide uncertainty.`), ["s3.p2.1", `The base DCF gives ${BASE} a share.`]],
  ["R9", withParagraph("The share price looks reasonable, because the market assumes aggressive growth."), ["s3.p2.1", "The share price looks reasonable."]],
  ["R10", withParagraph("The share price is justified, and the downside DCF gives {dcf.value.downside}."), ["s3.p2.1", "The share price is justified."]],
  ["heading", heading("The DCF looks high, because terminal value dominates"), ["s1.h", "The DCF looks high"]],
];

describe("no edited memo is accepted by code", () => {
  it("shows every character of the memo, and never holds one it could not show", () => {
    const settled = settle(host, ["s2.p2.2", null]);
    if (settled.outcome !== "held") throw new Error(settled.outcome);
    const report = (over: Partial<typeof settled> = {}) => readingOf(amat, { ...settled, ...over }).report;
    // The reviewer's own "<" is shown as one, and starts no tag.
    expect(report({ verdict: { ...settled.verdict, reasons: ["the DCF < the price"] } })).toContain("- the DCF &lt; the price");
    expect(report()).toContain("deleted by Astra");
    const memo = settled.result.memo!;
    const summed = (words: string) => report({ result: { ...settled.result, memo: { ...memo, summary: words } } });
    for (const mark of ["<", ">", "@", "`", "["]) expect(() => summed(`The DCF ${mark} the price.`), mark).toThrow(/would not be shown/);
    // GitHub makes a formula of these, escaped or not.
    for (const words of ["The quote is $328.26 (in US$).", "It is $5 ($/share).", "In $$ terms $$ here.", "It is $5 (in $).", "It is $5; figures are in $.", "From $5 to $(3)."]) expect(() => summed(words), words).toThrow(/would not be shown/);
    expect(summed("From $5-$10 to ($3), a gap of -$5.2 billion ($5.1).")).toContain("\\$5-\\$10 to (\\$3), a gap of -\\$5.2 billion (\\$5.1).");
    // Nothing else is taken for a mark. Each of these was read back as written from GitHub's own renderer on Dec 24, 2026.
    expect(["S&P &lt; &mdash; 5", "+ The DCF", "23) The DCF", "23. The DCF", "---", "===", "*a* _b_ ~c~ a|b # d \\ e"].map(text)).toEqual(
      ["S\\&P \\&lt; \\&mdash; 5", "\\+ The DCF", "23\\) The DCF", "23\\. The DCF", "\\---", "\\=\\=\\=", "\\*a\\* \\_b\\_ \\~c\\~ a\\|b \\# d \\\\ e"]);
    // Words left as they were are not called shorter.
    const same = settled.changes[0]!;
    expect(report({ changes: [{ ...same, after: same.before }] })).toContain("its words are unchanged");
  });

  it.each(ACCEPTED_ONCE)("%s: a pilot holds it, a weekly run fails it, and it is saved only once a person has cleared that very text", (name, draft, edit) => {
    const weekly = answer(draft, edits([edit]), false), reviewed = checked(draft);
    expect(weekly).toMatchObject({ outcome: "failed", reasons: [expect.stringContaining("no edited memo is published unless a person has read it")] });
    const after = answer(draft, edits([edit]), true);
    if (after.outcome !== "held") throw new Error(`${name}: ${after.outcome}`);
    // The reader is shown the sentence that went, and who took it out.
    expect(after.changes).toMatchObject([{ id: edit[0], before: reviewed.sentences.find((s) => s.id === edit[0])!.rendered, look: expect.stringMatching(/\w/) }]);
    expect(!!after.changes[0]!.code).toBe(["D7", "D8"].includes(name));
    expect(JSON.stringify(after.result.memo)).not.toBe(JSON.stringify(reviewed.memo));
    // Nothing that saves a memo takes it without the clearing, and the clearing is of this text alone.
    const now = memoDigest(after.result.memo, after.result.keyed), cleared = { by: "Vekbat", at: "2026-12-24T09:00:00.000Z", run: "601", memo: now };
    expect(() => slotRecord(after.result, AMAT, reviewed)).toThrow("nobody has read and cleared it");
    expect(() => slotRecord(after.result, AMAT, reviewed, { ...cleared, memo: memoDigest(reviewed.memo, reviewed.keyed) })).toThrow("not the text that was read and cleared");
    expect(() => slotRecord(after.result, AMAT, reviewed, { ...cleared, by: "" })).toThrow();
    const slots = slotRecord(after.result, AMAT, reviewed, cleared), memo = after.result.memo!;
    expect(unread({ memo, slots })).toBeNull();
    // A saved record without it, or with another word in it, is refused by every later check.
    expect(unread({ memo, slots: { ...slots, cleared: undefined } })).toMatch(/nobody has read/);
    expect(unread({ memo: { ...memo, summary: `${memo.summary} Buy it.` }, slots })).toMatch(/not the text/);
  });

  it("an approved memo is accepted as it is, and only as it is", () => {
    const approve: SlotVerdict = { verdict: "approve", rules: [], reasons: ["Supported by the evidence."], edits: [] }, reviewed = checked(host);
    for (const pilot of [true, false]) {
      const after = answer(host, approve, pilot);
      if (after.outcome !== "approved") throw new Error(after.outcome);
      expect(after.result.memo).toEqual(reviewed.memo);
      expect(unread({ memo: after.result.memo, slots: slotRecord(after.result, AMAT, reviewed) })).toBeNull();
      expect(() => slotRecord({ ...after.result, memo: { ...after.result.memo!, headline: "The price is right" } }, AMAT, reviewed)).toThrow();
    }
  });

  it("an answer that asks for edits is no approval, even where they change nothing", () => {
    const same = checked(host).sentences.find((s) => !s.locked && s.id === "s3.p2.1")!;
    const after = settle(host, [same.id, same.slotted]);
    expect(after).toMatchObject({ outcome: "held", changes: [{ id: same.id, before: same.rendered, after: same.rendered }] });
  });
});

describe("the memo Astra turned round at checkpoint C", () => {
  const first = "The shares are far from cheap on a cash flow basis.", claim = "The price is justified.", limit = "This holds only on peer multiples.";
  const draft = withParagraph(`${first} ${claim} ${limit}`);
  it("fails where \"only\" goes, whoever takes it out", () => {
    expect(settle(draft, ["s3.p2.1", "The shares are cheap on a cash flow basis."], ["s3.p2.3", "This holds on peer multiples."]).outcome).toBe("failed");
    expect(settle(draft, ["s3.p2.3", "This holds on peer multiples."]).outcome).toBe("failed");
    expect(settle(draft, ["s3.p2.3", null]).outcome).toBe("failed");
  });
  it("shows a reader the memo without \"far from cheap\", and never with \"cheap\"", () => {
    const after = settle(draft, ["s3.p2.1", "The shares are cheap on a cash flow basis."]);
    expect(after).toMatchObject({ outcome: "held", changes: [{ id: "s3.p2.1", before: first, after: null, asked: "The shares are cheap on a cash flow basis.", code: expect.stringContaining("not the sentence's own words") }] });
    expect(said(after)).not.toContain("The shares are cheap on a cash flow basis.");
  });
});

describe("a replacement", () => {
  const to = (old: string, next: string) => settle(withParagraph(`${old} ${FACT}`), ["s3.p2.1", next]);
  // None of these hangs on a word a list would hold.
  it.each([
    ["The shares are far from cheap.", "The shares are cheap."],
    ["The shares are anything but cheap.", "The shares are cheap."],
    ["The shares are a long way from cheap.", "The shares are cheap."],
    ["The shares stop short of cheap.", "The shares are cheap."],
    ["The shares are cheap in name.", "The shares are cheap."],
    ["The shares are cheap on peer multiples.", "The shares are cheap."],
    ["The shares are cheap, on peer multiples.", "The shares are cheap."],
    ["The shares are cheap, assuming margins recover.", "The shares are cheap."],
    ["The shares are cheap, or so the market has it.", "The shares are cheap."],
    ["Peers and buyouts point below the price.", "Buyouts point below the price."],
    ["The price is well above the peers.", "The price is above the peers."],
    [`The base case gives ${BASE} a share, though the range is wide.`, `The base case gives ${BASE} a share.`],
  ])("in words of the reviewer's own is never shown to a reader, who sees the memo without the sentence: %s -> %s", (old, next) => {
    const after = to(old, next);
    expect(said(after)).not.toContain(figures(next));
    expect(after).toMatchObject({ outcome: "held", changes: [{ after: null, asked: figures(next), code: expect.stringMatching(/\w/) }] });
  });
  it.each([
    ["The price is demanding, so the forecast has to recover.", "The price is demanding."],
    ["The forecast is cautious, because the company is waiting for orders.", "The forecast is cautious."],
    ["The shares are cheap, so long as the margin is wide.", "The shares are cheap."],
    [`The shares are cheap if margins hold, and the base case gives ${BASE} a share.`, "The shares are cheap if margins hold."],
  ])("that takes a clause off the end is shown as the reviewer left it: %s", (old, next) => {
    const after = to(old, next);
    expect(after).toMatchObject({ outcome: "held", changes: [{ before: figures(old), after: next, asked: next }] });
    expect(said(after)).toContain(next);
  });
  it("fails where the clause it takes off is clearly the limit", () => {
    expect(to("The price is justified, and only on peer multiples.", "The price is justified.").outcome).toBe("failed");
    expect(to(`The base case gives ${BASE} a share, so we treat it only as a sensitivity check.`, `The base case gives ${BASE} a share.`).outcome).toBe("failed");
    expect(to("The peers support the price, and we still side with the cash flows.", "The peers support the price.").outcome).toBe("failed");
  });
});

describe("a deletion", () => {
  const drop = (before: string, gone: string, after = "") => settle(withParagraph(`${before} ${gone} ${after}`.trim()), ["s3.p2.2", null]);
  it.each([
    "This holds only on peer multiples.", "Only the peer multiples say so.", "But the cash flows are thin.", "Even so, the cash flows are thin.", "Its margin has to recover, if slowly.",
    `The base case gives ${BASE} a share, so we treat it only as a sensitivity check.`, "The cash flows are only a sensitivity check.", "We still prefer the cash flows.", "We side with the cash flows.",
  ])("fails where it is clearly a limit, an answer or the memo's side: %s", (gone) => {
    for (const before of ["The price is justified.", FACT]) expect(drop(before, gone, FACT_TOO)).toMatchObject({ outcome: "failed", reasons: expect.arrayContaining([expect.stringContaining("cannot go")]) });
  });
  it("fails where it was the only answer to an objection", () => {
    expect(drop("The peer valuations support the share price.", "The DCF tells a different story.")).toMatchObject({ outcome: "failed", reasons: [expect.stringContaining("nothing answers")] });
  });
  // No list of words ever holds the last of these: a judgement can limit another in any words, and from any distance.
  it.each([
    ["That holds on peer multiples.", "judgement"], ["The upside on earnings is small.", "judgement"], ["One measure out of four says so.", "judgement"], ["The cash flows do not agree.", "limit or deny"],
    [`The downside case gives {dcf.value.downside} a share.`, "the figure that went"], [`It also sits above the base case's ${BASE}.`, "the figure that went"],
  ])("is otherwise for a person to judge, with a word on what to look at: %s", (gone, look) => {
    expect(drop(FACT, gone, FACT_TOO)).toMatchObject({ outcome: "held", changes: [{ after: null, asked: null, look: expect.stringContaining(look) }] });
  });
  it("points at a sentence that may have spoken of the one that went", () => {
    expect(drop(FACT, "The downside case gives {dcf.value.downside} a share.", "It is not the end of the matter.")).toMatchObject({ outcome: "held", changes: [{ look: expect.stringContaining('"It is not the end of the matter." may speak of it') }] });
    // Where the one left behind raises a question of its own that no reviewer was asked, the memo fails.
    expect(drop(FACT, "The downside case gives {dcf.value.downside} a share.", `It is below the base case's ${BASE}.`)).toMatchObject({ outcome: "failed", reasons: [expect.stringContaining("open to a question")] });
  });
});

describe("a headline and the headings", () => {
  it("a headline is only ever cut short", () => {
    expect(settle(headline("The shares are far from cheap"), ["headline", "The shares are cheap"]).outcome).toBe("failed");
    expect(settle(headline("The shares are far from cheap"), ["headline", null]).outcome).toBe("failed");
  });
  // Code once wrote a topic here from the figures below it, and named the wrong one for Caterpillar and Coherent (Dec 26 pilot).
  it.each<[string, string | null]>([
    ["The cash flow check is harsh but provisional", "The cash flow check is harsh"],
    ["The cash flow check is harsh but provisional", null],
    ["Only the upside case reaches the price", "The cash flow valuation"],
  ])("a heading has no stand-in either: a memo that needs another one fails: %s to %s", (old, to) => {
    const after = settle(heading(old), ["s1.h", to]);
    expect(after).toMatchObject({ outcome: "failed", reasons: [expect.stringMatching(/section 1 heading: (?:A heading is never deleted|Its replacement is not the sentence's own words)/)] });
  });
  it("a heading may still lose a clause at its end, for a person to read", () => {
    const old = "The DCF is harsh, and it is provisional", after = settle(heading(old), ["s1.h", "The DCF is harsh"]);
    if (after.outcome !== "held") throw new Error(JSON.stringify(after));
    expect(after.changes).toMatchObject([{ id: "s1.h", before: old, after: "The DCF is harsh", look: expect.stringContaining("only limit") }]);
  });
});
