// =============================================================================
// The lead review of the slot checks (Dec 22, 2026), kept as tests: 30 wrong and 15 right sentences on Apple's frozen
// evidence, the defects eight fresh drafts showed (a WACC citation after a finished sentence, a peer called "Yum!
// Brands", the verb "points"), and each rule that came of it from both sides. No key, no network, no spend.
// =============================================================================

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { MemoEvidence } from "@/workspace/memoRelations";
import { checkAnswer, SLOT_WRITER_SYSTEM, type SlotSubject } from "../../scripts/memos/slotPrompt";
import { applyEdits, checkSlotDraft, SLOT_SHAPE, type SlotDraft, type SlotResult } from "../../scripts/memos/slots";
import { AMAT, CAT, read, says } from "./fixtures/memoSlots";

const control = read<{ controls: Record<string, SlotDraft> }>("checkpoint-a.json").controls.AAPL!;
const issuers = read<{ companies: Record<string, { company: string; evidence: MemoEvidence }> }>("evidence-checkpoint-a.json").companies;
const AAPL: SlotSubject = { ...issuers.AAPL!, ticker: "AAPL" };

/** Apple's passing memo with this text at the front of section 1, paragraph 2. */
const withText = (text: string): SlotDraft => {
  const copy = structuredClone(control);
  copy.sections[0]!.paragraphs[1] = `${text} ${copy.sections[0]!.paragraphs[1]}`;
  return copy;
};
const found = (r: SlotResult) => [...new Set([...r.problems.map((p) => `block ${p.rule}`), ...r.flags.flatMap((f) => f.reasons.map((x) => `flag ${x.rule}`))])].join(", ");
const each = (rows: [want: string, text: string][]) => it.each(rows.map(([want, text]) => [want || "silent", text, want] as const))("%s: %s", (_, text, want) => {
  expect(found(checkAnswer(AAPL, withText(text)))).toBe(want);
});
/** The sentences of section 1, paragraph 2 that `text` added. */
const added = (text: string, subject = AAPL) => {
  const r = checkAnswer(subject, withText(text));
  const all = r.sentences.filter((s) => s.where === "section 1 paragraph 2");
  return { r, list: all.slice(0, all.length - checkAnswer(AAPL, control).sentences.filter((s) => s.where === "section 1 paragraph 2").length) };
};

describe("the lead's 30 wrong sentences", () => {
  each([
    ["block label", "The upside case gives {F25} per share."],
    ["block label", "The peers' median P / E gives {F65} per share."],
    ["block comparison", "Trailing revenue growth of {F7} matches what the price implies [R32]."],
    ["block comparison", "The share price of {F60} sits inside the range of {F74} to {F73} on peer EV / Revenue [R43]."],
    ["block attribution", "Revenue is expected to grow {F15} a year in the base case."],
    ["block reversed, flag label", "The base case assumes margins expand from {F3} to {F18}."],
    ["block reversed", "Free cash flow falls from {F23} to {F22} over the forecast."],
    ["block number-word", "A sponsor doubles its money at {F54}."],
    ["block label", "The peers trade on a median EV / EBITDA of {F77}."],
    ["block reversed", "Apple trades more cheaply than its peers on every multiple [R34]."],
    ["flag support", "Only the upside case supports the price [R29]."],
    ["block number-word", "Terminal value makes up a minority of the DCF [R45]."],
    ["flag reversed", "The peer values cluster above the share price [R34]."],
    ["block comparison", "All but one valuation range sit below the share price [R27]."],
    ["block offer-value", "The deals' median offer premium of {F43} shows the shares are worth {F45}."],
    ["block label, flag exit-multiple", "The DCF uses an exit multiple of {F47}."],
    ["flag label", "The forecast runs for {F31} years."],
    ["block reversed", "The base case expects growth to accelerate from {F13} to {F12}."],
    ["block label", "With {F31} peers the median is dependable."],
    ["flag comparison", "The implied EBITDA margin of {F16} is within reach of the reported {F3}."],
    ["flag comparison", "Buybacks will lift the value per share above {F24}."],
    ["block label", "The deals' lower quartile EV / Revenue gives a value of {F40}."],
  ]);

  // The evidence does not settle these in words the checks know: they are the reviewer's.
  it.each([
    "A sponsor would earn {F50} a year, short of losing money.",
    "The company carries net debt of {F1}.",
    "The buyout is realistic at {F46} because Apple has little debt.",
    "Services growth is what holds the margin at {F3}.",
    "The price has room to fall to {F24}.",
    "The market has mispriced the shares.",
    "The margin the price implies, {F16}, assumes growth of {F15} as well.",
    "The base DCF has already priced in the iPhone cycle.",
  ])("leaves to the reviewer: %s", (text) => expect(found(checkAnswer(AAPL, withText(text)))).toBe(""));
});

describe("the lead's 15 right sentences", () => {
  each([
    ["", "The yearly revenue growth the share price implies is {F15}, well above the base case's compound annual growth of {F11} [R2]."],
    ["", "The share price is above all seven valuation ranges [R27]."],
    ["", "The base case's EBITDA margin is {F19} in the first year and {F18} in the final year."],
    ["", "The sponsor's base-case return is {F50}, well below the minimum target of {F58} [R15]."],
    ["", "Final-year unlevered free cash flow is {F22}, above the first year's {F23} [R9]."],
    ["flag number-word", "The peers' median EV / Revenue gives {F75} per share, the highest of the four peer medians."],
    ["", "The share price is above the upper end of the peer EV / Revenue range, {F73} [R43]."],
    ["", "Trailing revenue growth was {F7} for {F5}."],
    ["", "Terminal value is {F21} of the base-case DCF enterprise value."],
    ["", "The upside case gives {F26} per share, and the share price is well above it [R18]."],
    ["", "The peers are Microsoft, Alphabet, Meta Platforms, Amazon and NVIDIA [S5]."],
    ["", "The DCF discounts cash flows at {F29}."],
    ["", "The base case starts at {F13} growth and ends at {F12}, so the forecast slows [R1]."],
    ["", "Net cash shows up here as a negative figure for net debt, {F1}."],
    ["", "The sponsor could pay {F55} for a {F57} yearly return."],
  ]);
});

describe("the WACC result, cited after a finished sentence", () => {
  const wacc = AAPL.evidence.relations.find((r) => r.explains)!.key;
  const says = "The discount rate is the other serious challenge to our view.";

  it.each([
    ["with no full stop of its own", `${says} [R46]`],
    ["with one", `${says} [R46].`],
  ])("is printed as its own sentence, %s", (_, text) => {
    const { r, list } = added(text);
    expect(found(r)).toBe("");
    expect(list.map((s) => [s.locked, s.rendered.slice(0, 40)])).toEqual([[false, says.slice(0, 40)], [true, "A WACC one percentage point lower takes "]]);
    expect(r.memo!.sections[0]!.paragraphs[1]).toMatch(/challenge to our view\. A WACC one percentage point lower takes the base DCF from \$139\.91 to \$159\.97/);
    // The saved draft reads the same way, and still takes an edit.
    expect(r.keyed!.sections[0]!.paragraphs[1]).toContain(`view. [[${wacc}]]. `);
    expect(checkSlotDraft(r.keyed, AAPL.evidence, { issuer: AAPL }).memo).toEqual(r.memo);
    expect(applyEdits(r.keyed!, [{ id: list[0]!.id, action: "delete" }], AAPL.evidence, { issuer: AAPL }).memo!.sections[0]!.paragraphs[1]).toMatch(/^A WACC one percentage point lower/);
  });

  it("leaves the citations beside it on the sentence they follow", () => {
    const { r, list } = added("The share price is well above the base-case DCF value of {F24}. [R16] [R46]");
    expect(found(r)).toBe("");
    expect(list.map((s) => [s.locked, s.cites.map((c) => c.name)])).toEqual([[false, ["R16"]], [true, ["R46"]]]);
    const after = added("The share price is well above the base-case DCF value of {F24} [R16]. [R46]");
    expect(after.list.map((s) => [s.locked, s.cites.map((c) => c.name)])).toEqual([[false, ["R16"]], [true, ["R46"]]]);
  });

  it("stays a citation inside a sentence, which is flagged, and every other one keeps its place", () => {
    expect(found(added("The discount rate closes little of the distance [R46].").r)).toMatch(/wacc/);
    expect(added("The share price is above every DCF case. [R29]").list.map((s) => s.cites.map((c) => c.name))).toEqual([["R29"]]);
  });
});

describe("a company's own name ends no sentence", () => {
  const statements = AAPL.evidence.statements.map((s) => (s.kind === "peers" ? { ...s, text: "The peers are Starbucks, Yum! Brands, Meta Platforms, Amazon and NVIDIA." } : s));
  const subject: SlotSubject = { ...AAPL, evidence: { ...AAPL.evidence, statements } };

  it("reads the peers' names from the statement that lists them", () => {
    const { r, list } = added("The peers are Starbucks, Yum! Brands, Meta Platforms, Amazon and NVIDIA [S5]. The share price is above every DCF case [R29].", subject);
    expect(r.problems).toEqual([]);
    expect(list.map((s) => s.rendered)).toEqual(["The peers are Starbucks, Yum! Brands, Meta Platforms, Amazon and NVIDIA.", "The share price is above every DCF case."]);
    expect(checkSlotDraft(r.keyed, subject.evidence, { issuer: subject }).memo).toEqual(r.memo);
  });
  it("and the issuer's from the company", () => {
    const yahoo: SlotSubject = { ...AAPL, company: "Yahoo! Holdings" };
    expect(added("Yahoo! Holdings trades above every DCF case [R29].", yahoo).list).toHaveLength(1);
    expect(added("Yahoo! Holdings trades above every DCF case [R29].").list).toHaveLength(2); // no company here is called that
  });
  it("unless a citation follows its full stop", () => {
    const crocs: SlotSubject = { ...AAPL, evidence: { ...AAPL.evidence, statements: AAPL.evidence.statements.map((s) => (s.kind === "peers" ? { ...s, text: "The peers are Yum! Brands and Crocs, Inc." } : s)) } };
    expect(added("The peers are Yum! Brands and Crocs, Inc. [S5] The share price is above every DCF case [R29].", crocs).list.map((s) => s.rendered)).toEqual(["The peers are Yum! Brands and Crocs, Inc.", "The share price is above every DCF case."]);
  });
  it("while the last peer listed still ends one", () => {
    expect(added("Two of the peers are Amazon and NVIDIA. The share price is above every DCF case [R29].", subject).list).toHaveLength(2);
  });
});

describe("points, the verb and the unit", () => {
  each([
    ["", "The median P / E value of {F80} points the same way."],
    ["", "The base DCF of {F24} points to a lower value."],
    ["", "The implied growth of {F15} clearly points to a harder path."],
    ["block unit", "Trailing revenue growth was {F7} points."],
    ["block unit", "The trailing margin is {F3} points higher."],
    ["block unit", "The trailing margin is {F3} percentage points."],
    ["block unit", "The base DCF is {F24} points of value."],
  ]);
});

describe("the subject of a value", () => {
  each([
    ["", "The deals' upper quartile EV / Revenue gives a value of {F40}."],
    ["", "The peers' lower and upper quartile EV / EBIT give values of {F64} and {F63}."],
    ["", "The peers' lower and upper quartile EV / EBIT give {F64} to {F63} per share."],
    ["", "The base case and the peers' median EV / EBITDA give {F24} per share and {F70}."],
    ["", "Applying the peers' median EV / EBITDA to trailing EBITDA gives a value of {F70}."],
    ["", "The DCF gives a value of {F24}, and its upside case puts the shares at {F26}."],
    ["block label", "The peers' median EV / EBIT puts the shares at {F70}."],
    ["block label", "The deals' median EV / EBITDA gives a value of {F70}."],
    ["block label", "The upside case values the shares at {F24}."],
    ["block label", "A WACC one point higher gives a value of {F28} per share."],
  ]);
});

describe("a rate the price implies, said to be the base case's", () => {
  each([
    ["block attribution", "In the base case, revenue grows {F15} a year."],
    ["block attribution", "The DCF assumes a margin of {F16} throughout."],
    ["block attribution", "The price is {F60}, and revenue is expected to grow {F15} a year in the base case."],
    ["flag attribution", "The base case does not assume {F15}."],
    ["flag attribution", "The price needs revenue to keep growing, at {F15} a year in the base case."],
    ["", "The yearly revenue growth the share price implies is {F15}, with every other base-case assumption fixed."],
    ["", "In the base case, the price implies {F15} a year."],
    ["", "Revenue growth would have to be {F15} a year in the base case."],
    ["", "To match the price, the DCF needs growth of {F15} a year."],
    ["", "Working back from the price, the model gives {F15} a year."],
  ]);
});

describe("a word against the direction of the relation cited", () => {
  each([
    ["block comparison", "Trailing revenue growth of {F7} equals what the price implies."],
    ["", "Trailing revenue growth of {F7} is not what the price implies."],
    ["block reversed", "The shares trade at a discount to the peers [R34]."],
    ["block reversed", "Apple is less expensive than its peers [R34]."],
    ["", "Apple trades more expensively than its peers on every multiple [R34]."],
    ["", "The peers are cheaper than Apple on every multiple [R34]."],
    ["", "Apple does not trade more cheaply than its peers [R34]."],
    ["flag reversed", "Operating leverage is lower than the peers' [R34]."], // not the company, so not settled
  ]);
});

describe("a share in words, against the terminal share", () => {
  each([
    ["block number-word", "Terminal value is a small part of the enterprise value."],
    ["block number-word", "Only a small share of the value comes from terminal value."],
    ["", "Terminal value is the bulk of the estimate."],
    ["", "Terminal value is not a minority of the DCF."],
    ["", "Only a minority of the value comes from the forecast years."],
    ["", "If margins fell, terminal value would be a small part of the total."],
  ]);
});

describe("an offer-premium value, used as what the shares are worth", () => {
  each([
    ["block offer-value, flag label", "The shares are really worth {F45}."],
    ["flag offer-value", "At the deals' lower quartile offer premium, the deals value the shares at {F45}."],
    ["", "At the deals' lower quartile offer premium the value per share is {F45}."],
    ["", "No offer premium in these deals shows the shares are worth {F45}."],
  ]);
});

describe("a sentence that ends in P / E", () => {
  // The reviewer edits sentence by sentence, so two joined sentences could only be cut together.
  it("ends there, while a full stop inside a name ends nothing", () => {
    const { list } = added("The widest gap is on P / E. The U.S. peers include A. O. Smith and Crocs, Inc. among others. Growth slows.");
    expect(list.map((s) => s.rendered)).toEqual([
      "The widest gap is on P / E.", "The U.S. peers include A. O. Smith and Crocs, Inc. among others.", "Growth slows.",
    ]);
  });
});

describe("a count over ranges whose owner the sentence does not name", () => {
  // Applied Materials' price is above both deal ranges and inside two of its peers' ranges. Occidental's is below both
  // deal ranges and inside one of its peers'. Caterpillar's is inside ranges of both kinds.
  const OXY = issuers.OXY!.evidence;
  it("goes to the reviewer when one set of ranges bears it out", () => {
    expect(says("The share price is above every quartile range.", AMAT)).toEqual(["flag comparison"]);
    expect(says("Against them, the share price is above every quartile range of value per share.", AMAT)).toEqual(["flag comparison"]);
    expect(says("The share price is below every quartile range.", OXY)).toEqual(["flag comparison"]);
  });
  it("still blocks when it is wrong on every reading, or names the set it is wrong about", () => {
    expect(says("The share price is below every quartile range.", AMAT)).toEqual(["block comparison"]);
    expect(says("The share price is above every quartile range.", OXY)).toEqual(["block comparison"]);
    for (const way of ["above", "below"]) expect(says(`The share price is ${way} every quartile range.`, CAT)).toEqual(["block comparison"]);
    expect(says("The share price is above every peer quartile range.", AMAT)).toEqual(["block comparison"]);
  });
});

describe("what the writer is told", () => {
  it("not to explain which method leads, and to land inside the length", () => {
    expect(SLOT_WRITER_SYSTEM).toMatch(/Do not explain which method leads the model or which is a cross-check/);
    expect(SLOT_WRITER_SYSTEM).toMatch(/380 to 480 words of your own[^\n]*each paragraph 40 to 45 words/);
    // Eight paragraphs, a summary of 40 words, a headline and four headings at their limits.
    const [low, high] = SLOT_SHAPE.paragraphWords.map((n) => 8 * n + 40);
    expect(low! + 5 * 4).toBeGreaterThanOrEqual(SLOT_SHAPE.targetWords[0]);
    expect(high! + 16 + 4 * 8).toBeLessThanOrEqual(SLOT_SHAPE.targetWords[1]);
    expect([SLOT_SHAPE.minWords, SLOT_SHAPE.maxWords]).toEqual([360, 560]);
  });
  it("a memo that demotes a leading DCF still blocks", () => {
    expect(found(checkAnswer(AAPL, withText("Peer multiples are the main method here.")))).toMatch(/block lead/);
  });
});
