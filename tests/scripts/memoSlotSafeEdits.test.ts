// =============================================================================
// What a reviewer's edit may do to a memo nobody reads again (checkpoint C, finding 3). A replacement is refused unless
// it is the sentence less whole clauses at its end, whatever words it drops, and a deletion fails the memo where the
// sentence limits, contrasts with or is referred to by what stays. On frozen evidence, with no key and no spend.
// =============================================================================

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { DECIDING_EFFORT, REVIEWER_MODEL } from "../../scripts/memos/config";
import { checkAnswer, settleReview, slotReview, type Settled, type SlotSubject } from "../../scripts/memos/slotPrompt";
import { slotIds, type SlotDraft } from "../../scripts/memos/slots";
import { AMAT, host, withParagraph as withText } from "./fixtures/memoSlots";

const amat: SlotSubject = { company: "Applied Materials", ticker: "AMAT", evidence: AMAT };
/** Facts by key, as the writer numbers them. */
const slotted = (text: string) => text.replace(/\{([a-z][\w.]+)\}/gi, (_, key: string) => `{${slotIds(AMAT).name(key)}}`);
const withParagraph = (text: string) => withText(slotted(text));
type Edit = [id: string, text: string | null];
const settle = (draft: SlotDraft, ...edits: Edit[]): Settled => {
  const result = checkAnswer(amat, draft);
  expect(result.problems).toEqual([]);
  return settleReview(amat, result, {
    request: slotReview("", amat, result).request, model: REVIEWER_MODEL, effort: DECIDING_EFFORT,
    answer: { verdict: "edits", rules: [1], reasons: ["Not supported"], edits: edits.map(([id, text]) => ({ id, action: text === null ? "delete" : "replace", text: text && slotted(text) })) },
  });
};
const said = (x: Settled) => ("result" in x && x.result ? x.result.sentences.map((s) => s.rendered) : []);
/** Two sentences that state figures, which code has checked on their own: nothing deleted beside them can have limited them. */
const FACT = "The share price is {market.price}.", FACT_TOO = "The upside case gives {dcf.value.upside} a share.";

describe("the memo Astra turned round at checkpoint C", () => {
  const first = "The shares are far from cheap on a cash flow basis.", claim = "The price is justified.", limit = "This holds only on peer multiples.";
  const draft = withParagraph(`${first} ${claim} ${limit}`);
  it("fails where the edits drop \"far from\" and \"only\"", () => {
    expect(settle(draft, ["s3.p2.1", "The shares are cheap on a cash flow basis."], ["s3.p2.3", "This holds on peer multiples."]).outcome).toBe("failed");
  });
  it("fails on either edit alone", () => {
    expect(settle(draft, ["s3.p2.1", "The shares are cheap on a cash flow basis."]).outcome).toBe("failed");
    expect(settle(draft, ["s3.p2.3", "This holds on peer multiples."]).outcome).toBe("failed");
  });
  it("fails where the reviewer deletes the limit, or the claim it limits is beside it", () => {
    expect(settle(draft, ["s3.p2.3", null]).outcome).toBe("failed");
    expect(settle(draft, ["s3.p2.1", null]).outcome).toBe("failed");
  });
});

describe("a replacement that is not its sentence less a clause at the end", () => {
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
    ["The shares are cheap, so long as the margin is wide.", "The shares are cheap."],
    ["The shares are cheap, and the evidence points elsewhere.", "The shares are cheap."],
    ["The shares are cheap, so that is where the claim stops.", "The shares are cheap."],
    ["The shares are not cheap, because the forecast is cautious.", "The shares are not cheap."],
    ["The shares are cheap if margins hold, and the base case gives {dcf.value.base} a share.", "The shares are cheap if margins hold."],
    ["Peers and buyouts disagree on the price.", "Buyouts disagree on the price."],
    ["The price is well above the peers.", "The price is above the peers."],
  ])("%s -> %s", (old, next) => {
    const after = to(old, next);
    expect(after.outcome).toBe("failed");
    expect(said(after)).not.toContain(next);
  });
  it.each([
    ["The price is demanding, so the forecast has to recover.", "The price is demanding."],
    ["The forecast is cautious, because the company is waiting for orders.", "The forecast is cautious."],
  ])("may still lose a conclusion or a reason: %s", (old, next) => {
    const after = to(old, next);
    expect(after).toMatchObject({ outcome: "edited", automatic: [] });
    expect(said(after)).toContain(next);
  });
});

describe("a deletion", () => {
  const drop = (before: string, gone: string, after = "") => settle(withParagraph(`${before} ${gone} ${after}`.trim()), ["s3.p2.2", null]);
  it.each([
    "This holds only on peer multiples.", "That holds on peer multiples.", "The case holds only on peer multiples.", "Only the peer multiples say so.", "The cash flows say the opposite.",
    "But the cash flows are thin.", "On cash flows the answer is different.", "The support fails on cash flows.", "The cash flows do not agree.", "Its margin has to recover for that.",
  ])("fails where it limits, denies or answers what stays: %s", (gone) => {
    for (const before of ["The price is justified.", FACT]) expect(drop(before, gone).outcome).toBe("failed");
  });
  it.each([
    "We treat the result as a sensitivity check.", "The base case gives {dcf.value.base} a share, so we treat it only as a sensitivity check.", "Our side leans on the years beyond the forecast.",
    "The support for the price depends on which measure is chosen.", "The base case gives {dcf.value.base} a share, a result that leans on distant cash flows.", "The cash flows are a sensitivity check.",
    "A result built that way should not override the peer multiples.", "A reader can argue that the cash flows are too bleak.", "The strongest objection is the peer group.",
  ])("fails between figures where it says how far the evidence goes, or whose argument follows: %s", (gone) => {
    expect(drop(FACT, gone, FACT_TOO).outcome).toBe("failed");
  });
  // No list of words ever holds the last of these: a judgement can limit another in any words, and from any distance.
  it.each(["The upside on earnings is small.", "The cash flows are thinner.", "One measure out of four says so.", "The forecast describes one scenario for the business."])("fails where it states no figure, whatever stands beside it: %s", (gone) => {
    for (const before of ["The price is justified.", FACT]) expect(drop(before, gone, FACT_TOO).outcome).toBe("failed");
  });
  it("passes where it only states a figure", () => {
    expect(drop(FACT, "The downside case gives {dcf.value.downside} a share.", FACT_TOO)).toMatchObject({ outcome: "edited", automatic: [] });
    expect(drop(FACT, "It also sits above the base case's {dcf.value.base}.", FACT_TOO)).toMatchObject({ outcome: "edited", automatic: [] });
  });
  it("by code is held to more: only a statement of figures that limits nothing", () => {
    const swap = (old: string, next: string) => settle(withParagraph(`${FACT} ${old} ${FACT_TOO}`), ["s3.p2.2", next]).outcome;
    expect(swap("The base case gives {dcf.value.base} a share, which is the middle case.", "The base case gives {dcf.value.base} a share.")).toBe("edited");
    expect(swap("The forecast describes one scenario for the business.", "The forecast describes the business.")).toBe("failed");
    expect(swap("The base case gives {dcf.value.base} a share, though the range is wide.", "The base case gives {dcf.value.base} a share.")).toBe("failed");
  });
  it("of a premise takes a sentence that leans on it only where that one could go by itself", () => {
    const both = (leaning: string) => settle(withParagraph(`${FACT} The downside case gives {dcf.value.downside} a share. ${leaning}`), ["s3.p2.2", null]).outcome;
    expect(both("It is below the base case's {dcf.value.base}.")).toBe("edited");
    expect(both("It holds only on peer multiples.")).toBe("failed");
  });
});

describe("a headline and the headings", () => {
  const under = (id: string, text: string) => { const draft = structuredClone(host); if (id === "headline") draft.headline = text; else draft.sections[0]!.heading = text; return draft; };
  it.each(["headline", "s1.h"])("fail the memo for a replacement that is not a safe cut: %s", (id) => {
    expect(settle(under(id, "The shares are far from cheap"), [id, "The shares are cheap"]).outcome).toBe("failed");
  });
  it.each<[string, string | null]>([
    ["The cash flow check is harsh but provisional", "The cash flow check is harsh"],
    ["The cash flow check is harsh but provisional", null],
    ["Only the upside case reaches the price", "The cash flow valuation"],
    ["The peer comparison is a loose guide", "The peer comparison"],
  ])("fail it where a heading that may hold the only limit on its section goes: %s to %s", (heading, to) => {
    expect(settle(under("s1.h", heading), ["s1.h", to]).outcome).toBe("failed");
  });
});
