// =============================================================================
// What the slot checks say about one sentence (scripts/memos/slotFigures.ts and slotClaims.ts), on frozen evidence. Each
// rule is shown from both sides: a sentence it stops or flags, and a similar good one that passes in silence. A BLOCK is
// what the figures settle; a FLAG is what a reader must settle. Positions are memoPrompt's on slotView(evidence).
// =============================================================================

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { MemoEvidence } from "@/workspace/memoRelations";
import { stockHeadline } from "../../scripts/memos/slotClaims";
import { plain, titleComparisons } from "../../scripts/memos/slotFigures";
import { checkSentences, checkSlotDraft } from "../../scripts/memos/slots";
import { AMAT, BAX, CAT, frozen, host, read, says, view } from "./fixtures/memoSlots";

type Row = [says: string, text: string, e?: MemoEvidence];
const each = (rows: Row[]) => it.each(rows.map(([want, text, e]) => [want || "silent", text, want, e] as const))("%s: %s", (_, text, want, e) => {
  expect(says(text, e)).toEqual(want ? want.split(", ") : []);
});

describe("typed figures, slots and units", () => {
  each([
    ["block typed-figure", "The price is above the whole of the deals' EV / EBITDA range of $195.19 to {F35}."],
    ["", "The price is above the whole of the deals' EV / EBITDA range of {F36} to {F35}."],
    ["block typed-figure", "Revenue grew in fiscal 2026."],
    ["", "The peers are Cisco, Ciena, Lumentum, Coherent and F5.", view("ANET")], // a name with a digit
    ["block unknown-slot", "The price is above {F999}."],
    ["block unknown-slot", "The price is above the base case [R999]."],
    ["block unknown-slot", "The price is {F59} and [F23]."],
    ["block unknown-slot", "The price is {market.price}."], // a key the writer was never shown
    ["block unit", "The base-case DCF enterprise value is ${F8}."],
    ["block unit", "The price is {F59} dollars."],
    ["block unit", "The share price is {F59} billion."],
    ["block unit", "The share price is ({F59})."], // brackets would make it negative
    ["block unit", "The price is -{F59}."],
    ["block unit", "The horizon is {F13} years."],
    ["block unit", "The figures {F59} {F23} run together."],
    ["", "The base-case DCF value is {F23} per share, against a share price of {F59}."],
    ["", "The peers' median EV / EBITDA value ({F69}) is above the price."],
  ]);

  it("says what to write instead", () => {
    const detail = checkSentences("The price {F0} is above {R12} and [F7], with [R999] and {S3} and {F7.", AMAT).problems.map((p) => p.detail).join("\n");
    expect(detail).toMatch(/cite it in square brackets, \[R12\]/);
    expect(detail).toMatch(/\[F7\] is a figure: write it as \{F7\}/);
  });
});

describe("the name beside a slot (decision 9)", () => {
  each([
    // Another case, measure, period, statistic or multiple: a contradiction in terms.
    ["block label", "The upside-case DCF value per share is {F24}."],
    ["", "The downside-case DCF value per share is {F24}."],
    ["block label", "The base case's first-year revenue growth is {F3}."],
    ["", "The base case's first-year revenue growth is {F12}."],
    ["block label", "The deals' median EV / EBITDA is {F66}."],
    ["", "The peers' median EV / EBITDA is {F66}."],
    ["block label", "Growth starts at {F12} and ends at {F11} in year one."],
    ["block label", "A WACC one point higher takes the base DCF from {F23} to {F27}."], // the lower rate's value
    ["", "A WACC one point higher takes the base DCF from {F23} to {F26}."],
    ["block label", "The peers' EV / EBITDA quartile range is {F68} to {F79}."], // not that range's end
    ["", "The peers' EV / EBITDA quartile range is {F68} to {F67}."],
    ["block label", "Revenue growth was {F7} for {F58}.", BAX], // the day of the price, not the period
    ["", "Revenue growth was {F7} for {F5}.", BAX],
    // Nothing says which figure it is: the reader is given the fact's description.
    ["flag label", "The stock looks thinly supported at {F24}."],
    ["", "The downside case gives {F24}."],
    // "Of" belongs to the multiple; "compounds revenue" is growth; both are common and right.
    ["", "The value on the peers' median EV / EBITDA of {F66} is {F69}."],
    ["", "The base case compounds revenue at {F10} a year."],
    ["", "The median P / E of {F76} gives {F79}."],
    // As many names as figures: each has its own, in order.
    ["", "The downside, base and upside DCF values are {F24}, {F23} and {F25}."],
    ["block label", "The downside, base and upside DCF values are {F23}, {F24} and {F25}."],
    ["", "Revenue growth is {F12} in the first year and {F11} in the final year."],
    // The name is the words after its own "the", not the sentence's subject.
    ["", "The share price is a multiple of the base-case DCF value of {F23}."],
    ["block label", "The share price is a multiple of the upside-case DCF value of {F23}."],
    ["", "The sponsor's base-case buyout return is {F49} at a buyout entry multiple of EBITDA of {F46}."],
    ["", "The buyout enters at {F46} EBITDA and exits at {F47}."],
    ["block label", "The buyout enters at {F47} EBITDA."],
    ["", "The base DCF gives {F27} and {F26} at a point lower and higher."],
    ["block label", "The base DCF gives {F26} at a point lower."],
    ["", "A control-price range of {F36} to {F35} on the deals' EV / EBITDA is not a standalone value."],
    ["", "The question is whether the EBITDA margin passes {F3} without capital spending rising."],
    ["", "The price sits at the low end of the peers' EV / EBITDA quartile range of {F68} to {F67}."],
    ["", "A fade to the first-year margin of {F18} holds back cash flow growth."],
    ["block label", "The {F18} revenue growth is the base case's."],
    // A multiple is read as the peers', so a deal's must say whose it is.
    ["", "The median EV / EBITDA of {F66} gives {F69}."],
    ["flag label", "The median EV / EBITDA is {F33}."],
    // From the first year to the final one needs no more words; a jump to another fact does.
    ["", "Unlevered free cash flow rises from {F22} to {F21}."],
    ["flag label", "Revenue growth moves from {F12} to {F10}."],
    // Only one fact measures capital spending, so nothing else could be meant.
    ["", "Capital spending is {F7} of revenue."],
    ["block label", "Capital spending is {F18} of revenue."],
  ]);

  it("gives the fact's full description", () => {
    const { flags } = checkSentences("The stock looks thinly supported at {F24}.", AMAT);
    expect(flags[0]!.reasons[0]!.reason).toMatch(/the downside-case DCF value per share \(\$128\.07\)/);
    expect(flags[0]!.evidence).toEqual([{ name: "F24", key: "dcf.value.downside", text: "the downside-case DCF value per share: $128.07" }]);
  });

  it("lets a name stand that another fact with the same printed figure bears out", () => {
    // 31.9% is the first-year, final-year and average margin: whichever slot was used, the sentence reads true.
    expect(says("The base case's first-year EBITDA margin is {F17}.")).toEqual([]);
    expect(says("The base case's first-year revenue growth is {F17}.")).toEqual(["block label"]);
  });
});

describe("comparisons (decisions 2, 3 and 10)", () => {
  each([
    // Both sides are in the sentence: reversed, wrong size, across bases, not positive.
    ["block reversed", "The price is above the value per share on the peers' median P / E of {F79}."],
    ["", "The price is below the value per share on the peers' median P / E of {F79}."],
    ["block reversed", "The base-case DCF value per share of {F23} trades at a premium to the share price."],
    ["block comparison", "The price is just above the base-case DCF value per share of {F23}."], // 55% apart
    ["", "The price is well above the base-case DCF value per share of {F23}."],
    ["block across-bases", "The deals' median EV / EBITDA of {F33} is below the peers' median EV / EBITDA of {F66}."],
    ["", "The deals' median EV / EBITDA is {F33}, and the peers' median EV / EBITDA is {F66}."],
    ["block across-bases", "The EBITDA margin the share price implies, {F21}, is above the LTM EBITDA margin of {F8}.", CAT],
    ["", "The EBITDA margin the share price implies, {F21}, is above the base case's final-year EBITDA margin of {F25}.", CAT],
    ["block nonpositive-value", "The price is above the value per share on the peers' median EV / EBIT of {F64}.", BAX],
    ["", "The price is well above the value per share on the peers' median EV / EBITDA of {F69}.", BAX],
    ["block comparison, flag label", "The share price of {F59} sits outside {F27} and {F28}.", BAX],
    ["flag label", "The share price of {F59} lies between {F27} and {F28}.", BAX], // true, but which figures are they?
    // Where a range starts or ends is one figure; words after a figure say what it is and leave it the subject.
    ["", "The peers' EV / EBITDA range of {F68} to {F67} starts below the share price."],
    ["block reversed", "The peers' EV / EBITDA range of {F68} to {F67} ends below the share price."],
    ["", "The deals give {F36} to {F35} on EV / EBITDA, all below the share price."],
    ["block reversed", "The deals give {F36} to {F35} on EV / EBITDA, all above the share price."],
    ["flag comparison", "The deals' EV / EBITDA range of {F36} to {F35} is just below the share price."], // its nearer end is 8% below
    ["", "The deals' EV / Revenue range of {F40} to {F39} is far below the share price."],
    // "Below" governs the first figure, not what a phrase after the comma goes on to say. The final margin equals the average.
    ["", "The base case's final-year EBITDA margin of {F17} is below its first-year margin of {F18}, returning toward the three-year average of {F46}.", view("ANET")],
    ["block reversed", "The base case's final-year EBITDA margin of {F17} is above its first-year margin of {F18}, returning toward the three-year average of {F46}.", view("ANET")],
    ["block reversed", "The base case's first-year EBITDA margin of {F18} is below its final-year margin of {F17}, returning toward the three-year average of {F46}.", view("ANET")],
    ["block reversed", "The base case's final-year EBITDA margin of {F17} is below its first-year margin of {F18} and the three-year average of {F46}.", view("ANET")],
    ["flag comparison", "The price sits between the EV / EBITDA and P / E ranges."],
    // A citation excuses nothing.
    ["block comparison", "The price is just above the base-case DCF value per share of {F23} [R16]."],
    ["block reversed", "The price is below the base-case DCF value per share of {F23} [R16]."],
    ["", "The price is well above the base-case DCF value of {F23} and nearly at the peers' median EV / EBITDA value of {F69}."],
    ["", "The price is above the peers' lower quartile EV / EBITDA value of {F68} and still under the upper quartile value of {F67}."],
    ["", "The peers' median EV / EBITDA gives {F69}, with a range of {F68} to {F67} that begins below the share price."],
    ["", "Neither the upside-case DCF value of {F25} nor any sponsor price reaches {F59}."],
    // Every, both, all but one: counted against the evidence.
    ["block comparison", "The price is above every peer median."],
    ["", "The price is below every peer median."],
    ["", "Every peer median is above the price."],
    ["block comparison", "The price is below all but one of the DCF cases."],
    ["", "The price is above every DCF case and tells us little about peer multiples."], // the set is the DCF's cases
    ["block comparison", "The price is below every DCF case and tells us little about peer multiples."],
    ["", "The price is above every DCF and deal range."],
    // A set nothing here defines, or one with an exception, settles nothing.
    ["flag comparison", "The price is above every earnings-based peer value."],
    ["flag comparison", "The price is above every peer range except the P / E one."],
    ["", "Every peer range except the P / E one starts below the price."],
    ["block comparison", "The share price is below most peer medians.", CAT],
    ["", "The share price is above most peer medians.", CAT],
    // No slot, and the evidence settles it: silent when true, never silent when false.
    ["", "Peers sit well above the DCF."],
    ["flag reversed", "Peers sit well below the DCF."],
    ["", "Price close to the base case", BAX],
    ["flag comparison", "Price equals the base case", BAX],
    // True as figures, but the evidence computes no such relation.
    ["flag comparison", "The upside-case DCF value per share of {F25} is above the DCF value per share with WACC one percentage point lower, {F27}."],
    // A pronoun: silent when every figure it can mean bears it out, else for the reader.
    ["", "With WACC one percentage point lower the DCF value per share is {F27}, which is still well below the share price."],
    ["flag comparison", "With WACC one percentage point lower the DCF value per share is {F27}, which is above the share price."],
    // "Which" is the figure it follows, not every figure before it.
    ["", "The value on the peers' median EV / EBITDA is {F69} and the base-case DCF value is {F23}, which is below the share price."],
    ["flag comparison", "The value on the peers' median EV / EBITDA is {F69} and the base-case DCF value is {F23}, which is above the share price."],
    // An aside does not take the comparison from the figure it interrupts.
    ["", "The peers' median EV / EBITDA gives {F69}, with a range of {F68} to {F67}, above the share price."],
    ["block reversed", "The peers' median EV / EBITDA gives {F69}, with a range of {F68} to {F67}, below the share price."],
    ["block reversed", "The peers' EV / EBITDA range of {F68} to {F67} is above the share price."],
    // Which way a figure moves, when both ends are given.
    ["", "The base case has revenue growth easing from {F12} to {F11}."],
    ["block reversed", "The base case has revenue growth rising from {F12} to {F11}."],
    ["block reversed", "Unlevered free cash flow slips from {F22} to {F21}."],
    ["", "Revenue growth does not rise from {F12} to {F11}."],
    ["flag reversed", "The base case's EBITDA margin rises from {F18} in the first year to {F17} in the final year."], // both print 31.9%
    ["", "With WACC one point lower the DCF value is {F27}, and with WACC one point higher it is {F26}. The price is well above both."],
    // A word a statement shares with the sentence is no support (decision 10).
    ["flag comparison", "The share price of {F59} is far larger than any buyout done so far [S1]."],
    ["", "At about {F45} of enterprise value, the buyout is far larger than any done so far [S1]."],
    ["flag median-range", "The deals' median EV / EBITDA of {F33} gives {F36} to {F35} per share."],
    ["", "The deals' median EV / EBITDA is {F33}; their lower and upper quartiles give {F36} to {F35} per share."],
  ]);

  each([
    // What supposes, asks, or only looks like a comparison.
    ["", "Is the base case's final-year EBITDA margin of {F17} above the LTM EBITDA margin of {F3}?"],
    ["", "The next filing shows whether the EBITDA margin holds above the LTM level of {F3}."],
    ["", "A reported EBITDA margin above the LTM level of {F3} would weaken this view."],
    ["", "Over {F13}, the base case compounds revenue at {F10}."],
    ["", "The base-case DCF value per share of {F23} does not come near the share price."],
    ["", "The DCF forecast does not come close to supplying the growth the price needs."],
    ["", "The offer-premium method applies a premium to the share price, so it is not independent of it."],
    ["", "Small changes in the discount rate matter more than the near match suggests."],
  ]);

  it("a group is only as good as its members, whatever the full evidence offers", () => {
    // Baxter's EV / EBIT median is ($0.75): the full evidence still holds the group claim that counts it.
    const full = frozen.BAX!;
    const n = full.relations.findIndex((r) => r.key === "group:peer-medians:above") + 1;
    expect(n).toBeGreaterThan(0);
    expect(says(`The price is above all but one peer median [R${n}].`, full)).not.toEqual([]);
  });
});

describe("what closes the gap to the price (decisions 2 and 3)", () => {
  const { sentences } = read<{ sentences: { source: string; ticker: string; explains: string; slots: string }[] }>("driver-sentences.json");

  it.each(sentences.map((s) => [s.source, s] as const))("%s is not silent, with or without the explaining relation cited", (_, s) => {
    for (const text of [s.slots, s.slots.replace(/\.$/, ` [${s.explains}].`)]) {
      const found = says(text, view(s.ticker));
      expect(found.some((x) => /driver|wacc|support/.test(x)), `${text}: ${found}`).toBe(true);
    }
  });

  each([
    // A named cause: no figure here could ever bear it out.
    ["block driver", "Higher margins close the gap to the price."],
    ["block driver", "Growth, not the discount rate, explains the gap."],
    ["block driver", "The gap to the price is driven by peer multiples."],
    ["block driver", "Terminal value accounts for the gap to the quote [R44]."],
    ["", "What explains the gap between net income and EBITDA?"],
    ["", "The base-case final-year EBITDA margin of {F17} is below the LTM EBITDA margin of {F3}."],
    ["block driver", "The gap comes from the margin path."],
    // Denied, asked, about another gap, or put softly: a reader decides.
    ["flag driver", "The price implies growth of {F14}, and no ordinary growth rate closes the gap."],
    ["flag driver", "The gap may come from somewhere other than growth."],
    ["flag driver", "The difference comes from cash flow."],
    ["flag driver", "Capital spending accounts for much of the difference."],
    ["block driver", "Growth accounts for much of the difference to the share price."],
    ["flag driver", "Faster growth would narrow the gap to peers."],
    ["flag driver", "Cash-flow assumptions keep the gap open"],
    ["flag driver", "The forecast holds the gap to the price wide."],
    ["", "The peers keep the range wide."],
    ["flag driver", "Margins do not make up the gap."],
    ["flag driver", "Margins do not close it."],
    ["flag driver", "Does margin recovery close the gap?"],
    ["flag driver", "A lower discount rate does not close the gap, so growth must [R44]."],
    ["flag driver", "The case for the shares rests on margin recovery."],
    ["flag driver", "That closeness depends on a recovery in margins."],
    ["flag driver", "Heavy reinvestment may explain why the price sits above the DCF."],
    ["", "Heavy reinvestment may partly explain why the DCF is lower than EBITDA multiples."],
    ["", "Net debt counts only the industrial business's debt, so the equity bridge depends on that split."],
    // The WACC result, held to its figures. AMAT: one point closes 10%. Baxter: it crosses the price.
    ["block wacc", "A lower discount rate closes the gap [R44]."],
    ["flag wacc", "A lower discount rate does not close the gap [R44]."],
    ["flag wacc", "A lower discount rate closes the gap [R38].", BAX],
    ["block wacc", "A lower discount rate does not close the gap [R38].", BAX],
    ["block wacc", "A WACC one point lower closes {F20} of the gap."], // the terminal share
    ["block wacc", "A WACC one point lower closes {F29} of the gap to the price."], // its own share, which stands only in the tested result
    ["", "A WACC one percentage point lower reaches {F27}, so the price is well above it."],
    ["block wacc", "A higher WACC narrows the gap."],
    ["", "The stress does not close the gap; it narrows it."],
    ["", "Does the discount rate close the gap?"],
    ["flag wacc", "The discount rate would have to be far lower than a one-point change to reach the price."],
  ]);
});

describe("words for amounts, the lead method, advice and the rest", () => {
  each([
    ["block number-word", "The share price is more than twice the base-case DCF value per share of {F23}."],
    ["block number-word", "The price is twenty percent above the DCF."],
    ["block number-word", "Growth doubled last year."],
    ["", "A one-point move in the discount rate leaves the price well above the DCF."],
    ["", "A one-point rate move leaves the price well above the DCF."],
    ["", "The conclusion holds inside a one-point range."],
    ["", "A lower rate helps, but even one point is not enough."],
    ["block number-word", "Margins fell one point."],
    ["flag number-word", "The price asks for a double-digit pace for years."],
    ["block number-word", "A two-point swing leaves the price well above the DCF."],
    ["", "A sceptic should treat the base-case value as one point on a steep curve."],
    ["", "The DCF looks out five years."], // the horizon is five years
    ["flag number-word", "The DCF looks out seven years."],
    ["", "The base case moves the margin in equal steps to the three-year average of {F45}.", BAX],
    ["", "Terminal value is more than three quarters of the base-case DCF enterprise value.", BAX],
    ["block number-word", "Terminal value is less than half of the base-case DCF enterprise value.", BAX],
    ["", "The share price sits in the lower half of its peer EV / EBITDA range."],

    ["block lead", "Peer multiples are the lead method here."],
    ["block lead", "The DCF is the lead method here.", CAT],
    ["flag lead", "The DCF deserves the most weight.", CAT],
    ["", "Peer multiples serve as a cross-check here."],
    ["", "Peer multiples are the main thing the DCF may be missing."],
    ["", "Most weight belongs to the peers, with the DCF as a stress test.", CAT],

    ["block unavailable", "Peer EV / EBIT for one peer is unavailable, so the range is thin."],
    ["block unavailable", "No implied growth figure is provided."],
    ["flag unavailable", "A premium is paid and no credit is given for growth."],
    ["flag unavailable", "The model does not include that risk."],
    ["flag unavailable", "The filing omits revenue."],
    ["", "Cash available to the company is not part of this test."],
    ["flag signposting", "It is worth noting that the price is well above the base-case DCF value per share of {F23}."],
    ["flag disclaimer", "This is not investment advice, and the price is well above the base-case DCF value per share of {F23}."],

    ["block advice", "Investors should sell the shares."],
    ["block advice", "Trim your position before the next filing."],
    ["flag advice", "Investors should watch revenue growth in the next filing."],
    ["flag advice", "That is the case for someone to hold the shares."],
    ["", "The next filing tests revenue growth."],

    ["flag support", "The peer range supports the price."],
    // Decision 12: a sentence with no figure and no citation that names an event, a product, a person or an action.
    ["flag business-fact", "Management approved the acquisition."],
    ["flag business-fact", "The new Zephyr platform widens the moat."],
    ["", "The forecast describes one scenario for the business."],
    ["", "Bio-Techne sits in a cyclical business."], // the first word, hyphen and all
  ]);

  it("a pasted context note blocks, a pasted statement is for the reader", () => {
    const note = CAT.context.map((c) => c.text.split(/(?<=[.!?])\s+(?=[A-Z])/).find((s) => s.split(" ").length > 9 && !/[{}\d]/.test(s))).find(Boolean)!;
    expect(says(note, CAT)).toContain("block pasted-note");
    const statement = AMAT.statements.find((s) => s.key === "statement.buyoutTooLarge")!.text.replace(/\{([^}]+)\}/g, (_, k: string) => `{F${AMAT.atoms.findIndex((a) => a.key === k) + 1}}`);
    expect(says(`The price is well above both sponsor prices, and ${statement}`)).toContain("flag pasted-note");
  });

  it("a context note told in other words is for the reader, and a sentence on the memo's own evidence is not", () => {
    const noted = (text: string) => ({ ...CAT, context: [{ key: "context.x", label: "Industry", text }] }) as typeof CAT;
    for (const [text, note] of [
      ["The company makes aircraft engines and engine parts.", "Aircraft engines & engine parts"],
      ["Its latest quarter includes a large one-off tax benefit.", "The latest quarter includes a one-off tax benefit of {price.current}, which the model leaves in."],
    ] as const) expect(says(text, noted(note)), text).toContain("flag pasted-note");
    for (const text of ["The base case holds margins steady over the forecast.", "We give the peer value more weight."]) expect(says(text, noted("Aircraft engines & engine parts")), text).not.toContain("flag pasted-note");
  });

  it("the issuer's own name is not an invented one, and advice names its ticker", () => {
    expect(says("Zephyr sits in a cyclical business.")).toEqual([]); // the first word of a sentence says nothing
    expect(says("The chip business at Zephyr is cyclical.")).toEqual(["flag business-fact"]);
    expect(says("The chip business at Applied Materials is cyclical.", AMAT, { ticker: "AMAT", company: "Applied Materials" })).toEqual([]);
    expect(says("Hold AMAT.", AMAT, { ticker: "AMAT", company: "Applied Materials" })).toEqual(["block advice"]);
  });
});

describe("the DCF where the model flags its reliability", () => {
  each([
    ["flag certainty", "The DCF is the leading method here."],
    ["flag certainty", "We side with the cash flow view over the multiples."],
    ["flag certainty", "The DCF settles the matter."],
    ["", "The DCF does not settle the matter."],
    ["", "Every DCF value per share is below the share price [R28]."],
  ]);
  it("says nothing of the kind where it does not", () => {
    const sure = Object.keys(frozen).find((t) => frozen[t]!.lead === "dcf" && !frozen[t]!.statements.some((x) => x.kind === "reliability"))!;
    expect(says("The DCF is the leading method here.", view(sure))).toEqual([]);
  });
  it("calls the DCF a check only where the evidence does", () => {
    const calls = "The DCF is a sensitivity check here, and it shows its own fragility.";
    expect(BAX.lead).toBe("dcf");
    expect(says(calls, BAX)).toEqual(["block lead"]);
    expect(says(calls, AMAT)).toEqual([]); // AMAT carries the reliability statement
    expect(says(calls, CAT)).toEqual([]); // the DCF does not lead
    expect(says("We treat the DCF as a cross-check.", BAX)).toEqual(["block lead"]);
    expect(says("No peer multiple settles it, and the DCF is a sensitivity check.", BAX)).toEqual(["flag lead"]); // what "no" governs is for a reader
    for (const good of ["The DCF is not a mere cross-check.", "The DCF leads here, with peers as a cross-check.", "The discount rate is the DCF's main sensitivity.", "Peer multiples are a cross-check on the DCF."]) expect(says(good, BAX)).toEqual([]);
  });
});

describe("what the evidence does not say about the peers, the model or the business", () => {
  const peers = `[S${AMAT.statements.findIndex((x) => x.kind === "peers") + 1}]`;
  each([
    ["flag business-fact", "The peer set mixes equipment makers with chip designers."],
    ["", `The peer set mixes equipment makers with chip designers ${peers}.`],
    ["", "The peers are above the price on earnings."],
    ["flag business-fact", "The fade in the margin is a deliberately cautious judgment."],
    ["flag business-fact", "The base case prefers a lower margin."],
    ["", "The base case takes the margin lower."],
    ["flag business-fact", "A strong launch period would not be enough at a share price of {F59}."],
    ["flag business-fact", "The price is above the reset-year DCF."],
    ["", "The price is above the base-case DCF, and first-year growth slows."],
    ["flag business-fact", "The franchise is worth more than the base-case DCF value per share of {F23}."],
  ]);
});

describe("soft wording that claims nothing about the price, and its neighbours that do", () => {
  each([
    ["", "The peers rate the shares more highly than our cash flows do."],
    ["", "The objection does not rest on margins alone."],
    ["", "The terminal value rests on perpetuity growth."],
    ["flag driver", "The price rests on growth."],
    ["flag driver", "The price does not rest on margins."],
    ["flag driver", "The case for the shares depends on margins."],
  ]);
});

describe("stock headlines", () => {
  const issuer = { ticker: "AMAT", company: "Applied Materials" };
  const level = (text: string) => stockHeadline(text, issuer).map((f) => `${f.level} ${f.rule}`);
  it.each([
    "The share price asks for a different company from the base case",
    "Applied Materials' price asks for more than its boom",
    "The price demands a better business",
    "AMAT trades far above its value",
    "A price that needs more than the forecast gives",
  ])("block, for the writer alone can mend one: %s", (text) => expect(level(text)).toEqual(["block headline"]));
  it.each([
    "The price asks for growth the trailing record never reached",
    "The market demands that peak margins last",
  ])("flag the frame when it carries a measure: %s", (text) => expect(level(text)).toEqual(["flag headline"]));
  it.each([
    "Peer earnings multiples reach the price; cash flows do not",
    "A fading margin meets an accelerating top line",
    "A modest operating bar, a fragile valuation cushion",
  ])("say nothing about a headline with something in it: %s", (text) => expect(level(text)).toEqual([]));
  it("block a draft in the headline and nowhere else", () => {
    const r = checkSlotDraft({ ...host, headline: "The price asks for a different business." }, AMAT, { issuer });
    expect(r.problems.map((x) => `${x.rule} @ ${x.where}`)).toEqual(["headline @ headline"]);
    // The plain comparison is left alone in the body.
    expect(says("The price asks for growth well above the base case.", AMAT)).not.toContain("block headline");
  });
});

describe("comparisons in a headline or a heading, which cite nothing", () => {
  const issuer = { ticker: "AMAT", company: "Applied Materials" };
  const check = (text: string, e: MemoEvidence, company = issuer, part: "headline" | "heading" = "headline") => {
    const r = titleComparisons({ text: plain(text), slots: [], cites: [] }, { e, atoms: new Map(e.atoms.map((a) => [a.key, a])), relations: new Map(e.relations.map((x) => [x.key, x])) }, company, part === "headline");
    return r && r.map((f) => `${f.level} ${f.rule}`);
  };
  // AMAT: price $328.26, DCF $128.07 to $170.98, every peer median above the price.
  it.each([
    "Applied Materials' price sits under its DCF but below its peers",
    "Applied Materials trails its own cash flows",
    "AMAT's fading-margin DCF clears the price",
    "Applied Materials outprices its peers' earnings multiples",
    "The price tops every peer median",
    "The price sits between its peers and an even higher DCF, and beats every peer value",
  ])("block a direction the figures contradict: %s", (text) => expect(check(text, AMAT)).toContain("block reversed"));
  it.each([
    "Applied Materials clears its DCF but trails its peers",
    "The price outruns every DCF case while peers sit above it",
    "Applied Materials' price sits between its own DCF and richer peer multiples",
    "The price is above the upside DCF and implies faster growth",
    "Applied Materials does not trail its DCF",
  ])("say nothing where the figures bear it out: %s", (text) => expect(check(text, AMAT)).toEqual([]));
  it.each([
    "The price clears its DCF only if margins last",
    "The price needs a margin above the last one earned",
    "Only peer earnings multiples reach the share price",
    "The price sits above every method we have",
    "Small shifts decide whether the price sits above or below its DCF",
  ])("flag what code cannot confirm: %s", (text) => expect(check(text, AMAT)).toContain("flag comparison"));
  it("flag, and never block, a name that some of its figures bear out and some do not", () => {
    // Baxter's price is above its peers on EV / EBITDA and below them on EV / Revenue.
    expect(check("Baxter trades above its peers", { ...BAX, atoms: BAX.atoms.filter((a) => a.key !== "peers.evEbit.value.median") }, { ticker: "BAX", company: "Baxter" })).toEqual(["flag comparison"]);
    expect(check("Baxter trades above most peer medians", BAX, { ticker: "BAX", company: "Baxter" })).toEqual(["flag comparison"]); // one is below zero
  });
  it("read a heading too, but leave what it cannot read to the sentence rules", () => {
    expect(check("The price sits under the DCF", AMAT, issuer, "heading")).toEqual(["block reversed"]);
    expect(check("The price clears its DCF only if margins last", AMAT, issuer, "heading")).toBeNull();
    expect(check("Margins are the open question", AMAT)).toBeNull();
    expect(check("The price sits below {F23}".replace("{F23}", "‹0›"), AMAT)).toBeNull();
  });
  it("send a contradicted headline back to the writer", () => {
    const r = checkSlotDraft({ ...host, headline: "Applied Materials trades beneath a DCF with a fading margin" }, AMAT, { issuer });
    expect(r.problems.map((x) => `${x.rule} @ ${x.where}`)).toEqual(["reversed @ headline"]);
    expect(r.problems[0]!.detail).toMatch(/\$328\.26.*\$148\.28/);
  });
});
