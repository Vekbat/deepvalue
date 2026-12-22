// =============================================================================
// The first real reviews (step 5, Dec 21, 2026): the seven errors found in fourteen new memos, and the habits that cost
// most of them their publication. Each sentence is the draft's own, on the evidence the same company has today, with the
// change that now prevents, blocks or flags it, and next to it the true sentences that must stay free. No key, no spend.
// =============================================================================

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { MemoEvidence } from "@/workspace/memoRelations";
import { checkAnswer, settleReview, slotReview, SLOT_REVIEW_PREAMBLE, SLOT_REVIEW_SYSTEM, SLOT_WRITER_SYSTEM, slotReviewMessage, slotWriterMessage, type SlotSubject } from "../../scripts/memos/slotPrompt";
import { askedAbout, replayReview } from "../../scripts/memos/slotReplay";
import { checkSentences, checkSlotDraft, narrowSizes, slotIds, type SlotDraft } from "../../scripts/memos/slots";
import { DECIDING_EFFORT, REVIEWER_MODEL } from "../../scripts/memos/config";
import { AMAT, host, read, withParagraph } from "./fixtures/memoSlots";

const { companies } = read<{ companies: Record<string, { company: string; evidence: MemoEvidence }> }>("evidence-step5.json");
const subject = (ticker: string): SlotSubject => ({ ...companies[ticker]!, ticker });

/** A sentence written with keys, as a writer would give it: {F7}, [R3]. A key the evidence lacks fails the test. */
const slotted = (text: string, e: MemoEvidence) => {
  const ids = slotIds(e);
  const name = (key: string) => { if (ids.name(key) === key) throw new Error(`No ${key} in this evidence`); return ids.name(key); };
  return text.replace(/\{([a-z][\w.]+)\}/gi, (_, key: string) => `{${name(key)}}`).replace(/\[([a-z][^\]]*)\]/g, (_, key: string) => `[${name(key)}]`);
};
const check = (ticker: string, text: string) => {
  const { company, evidence } = companies[ticker]!;
  return checkSentences(slotted(text, evidence), evidence, { issuer: { ticker, company } });
};
/** What the checks of this round say of a text: the older rules have their own tests. */
const NEW = ["trailing", "present", "entry-price", "exit-multiple", "bracket", "side", "unknown-slot"];
const says = (ticker: string, text: string) => {
  const { problems, flags } = check(ticker, text);
  return [...new Set([...problems.map((p) => `block ${p.rule}`), ...flags.flatMap((f) => f.reasons.map((r) => `flag ${r.rule}`))])].filter((x) => NEW.includes(x.split(" ")[1]!)).join(", ");
};
const each = (ticker: string, rows: [want: string, text: string][]) => it.each(rows.map(([want, text]) => [want || "silent", text, want] as const))(`${ticker}, %s: %s`, (_, text, want) => expect(says(ticker, text)).toBe(want));

/** A draft of one sentence a part, to look at a headline or summary by itself. */
const small = (over: Partial<SlotDraft>): SlotDraft => ({ headline: "The price asks for more than the forecast", summary: "The forecast is one scenario.", sections: [], caveats: [], ...over });

describe("1. ATO: peers said to bracket a price below their whole range", () => {
  const range = "On EV / EBIT, the price is just below the range running from {peers.evEbit.value.low} to {peers.evEbit.value.high} [range:market.price:peers.evEbit.value].";
  each("ATO", [
    ["flag bracket", `${range} The peers, namely NiSource, CenterPoint Energy, Sempra, WEC Energy Group and Ameren, therefore bracket Atmos closely on earnings after depreciation [statement.peers].`],
    ["block bracket", "The peers' EV / EBIT values bracket the price."],
    ["", `${range} The peers do not bracket the price on that measure.`],
  ]);
  it("puts the two ends beside the flag", () => {
    const [flag] = check("ATO", `${range} The peers therefore bracket Atmos closely on earnings after depreciation.`).flags.filter((f) => f.reasons.some((r) => r.rule === "bracket"));
    expect(flag!.reasons.find((r) => r.rule === "bracket")!.reason).toContain("$164.55 to $185.43");
  });
});

describe("2. UBER: a summary that sides with the price over a body that argues for the DCF", () => {
  const uber = companies.UBER!.evidence;
  const flags = (summary: string) => checkSlotDraft(small({ summary }), uber).flags.flatMap((f) => f.reasons.filter((r) => r.rule === "side").map(() => f.id));
  it("flags the side, in the summary only", () => {
    expect(flags("The forecast is one scenario. We side with the price on keeping the margin near recent levels being the real test, and the base case does not assume it holds.")).toEqual(["summary.2"]);
    expect(flags("We side with the DCF against the price.")).toEqual([]);
    expect(says("UBER", "We side with the price on the margin.")).toBe("");
  });
  it("asks the writer to name its side and the reviewer to compare it with the body", () => {
    expect(SLOT_WRITER_SYSTEM).toMatch(/side/);
    expect(SLOT_REVIEW_SYSTEM).toMatch(/summary[^.]*\bside|side[^.]*\bsummary/);
  });
});

describe("3. LYV: a forecast rate described as the present one", () => {
  each("LYV", [
    ["flag present", "For the next filing, watch whether revenue growth holds near {dcf.growth.first} and EBITDA margin moves from {company.ebitdaMargin}[watch.growth][watch.margin]."],
    ["", "For the next filing, watch whether revenue growth reaches the forecast's first-year rate of {dcf.growth.first} [watch.growth]."],
    ["", "Revenue growth holds near {company.revenueGrowth}."],
    ["", "Our base case holds its final-year margin at {dcf.margin.final}."],
  ]);
});

describe("4. INCY: a headline with the margin the wrong way round", () => {
  const e = companies.INCY!.evidence;
  const incy = checkSlotDraft(small({ headline: "Incyte's price sits below a base case built on lower-than-latest margins" }), e, { issuer: { ticker: "INCY", company: companies.INCY!.company } });
  const flag = incy.flags.find((f) => f.id === "headline")!;
  it("shows the reviewer the relation that contradicts it, with the figures", () => {
    // First among the relations beside it: the reviewer reads the contradiction before anything on price.
    expect(flag.reasons.map((r) => r.rule)).toContain("comparison");
    expect(JSON.stringify(flag)).toMatch(/19\.2%[^"]*well above[^"]*13\.7%/);
  });
});

describe("5 and 6. DXCM, GM: an exit multiple the DCF does not use", () => {
  it.each(["DXCM", "GM"])("%s's evidence no longer offers it, and says why", (ticker) => {
    expect(companies[ticker]!.evidence.atoms.some((a) => a.key === "dcf.exitMultiple")).toBe(false);
    expect(slotWriterMessage(subject(ticker))).not.toMatch(/DCF[^\n]*exit multiple[^\n]*= /i);
  });
  it("the drafts' own slots are unknown now", () => {
    for (const [ticker, text] of [["DXCM", "The exit multiple of {dcf.exitMultiple} embedded in the valuation is already substantial."], ["GM", "That terminal value corresponds to an exit multiple of {dcf.exitMultiple} of EBITDA."]] as const)
      expect(checkSentences(text, companies[ticker]!.evidence).problems.map((p) => p.rule)).toContain("unknown-slot");
  });
  each("DXCM", [
    ["block exit-multiple", "The exit multiple embedded in the valuation is already substantial, with terminal value at {dcf.terminalShare} of enterprise value."],
    ["", "The terminal value uses perpetuity growth and not an exit multiple."],
  ]);
  each("GM", [["block exit-multiple", "That terminal value corresponds to a demanding exit multiple."]]);
  each("TKO", [["", "The sponsor's exit multiple of {lbo.exitMultiple} equals its entry multiple."]]);
});

describe("7. TKO: the sponsor's return said to be earned from today's price", () => {
  each("TKO", [
    ["block entry-price", "A sponsor paying today's price would earn a base-case return of {lbo.irr.base}, far under its {lbo.targetReturn.minimum} minimum[compare:lbo.irr.base:lbo.targetReturn.minimum]."],
    ["block entry-price", "Buying at {market.price}, a sponsor earns {lbo.irr.base}."],
    ["", "At the modelled entry price, a sponsor earns a base-case return of {lbo.irr.base}."],
    ["", "A sponsor paying a premium of {lbo.entryPremium} over the share price earns {lbo.irr.base}."],
    ["", "The sponsor does not pay today's price; it earns {lbo.irr.base} from the modelled entry price."],
  ]);
  it("states the entry price, and names it beside every return the sponsor earns", () => {
    const prompt = slotWriterMessage(subject("TKO"));
    expect(companies.TKO!.evidence.statements.find((s) => s.kind === "entry-price")!.text).toBe("The sponsor's returns assume buying the company at a price {lbo.entryPremium} above the share price, or {lbo.entryMultiple} EBITDA, and not at the share price.");
    expect(prompt).toMatch(/= \(30\.1%\) \(from the entry price, not the share price\)/);
  });
  it("is a statement the caveats do not have to repeat", () => {
    expect(JSON.stringify(checkSlotDraft(small({}), companies.TKO!.evidence).memo?.caveats ?? [])).not.toContain("returns assume buying");
  });
});

describe("trailing growth, which no relation compares", () => {
  each("MTD", [
    ["block trailing", "Holding other assumptions fixed, the price implies yearly revenue growth of {dcf.implied.growth}, well above the trailing rate of {company.revenueGrowth}."],
    ["", "Trailing revenue growth is {company.revenueGrowth}, and the price implies yearly growth of {dcf.implied.growth}."],
  ]);
  each("LYV", [
    ["block trailing", "Holding other assumptions fixed, the price implies yearly revenue growth of {dcf.implied.growth}. That is well above trailing growth of {company.revenueGrowth} and the base case's compound annual rate of {dcf.growth.compound} over the forecast."],
    ["", "The price implies yearly revenue growth of {dcf.implied.growth}, above the base case's compound annual rate of {dcf.growth.compound} [compare:dcf.implied.growth:dcf.growth.compound]."],
  ]);
});

describe("a size word stronger than its relation", () => {
  const { company, evidence } = companies.INCY!;
  const issuer = { ticker: "INCY", company };
  const text = "The share price implies yearly revenue growth of {dcf.implied.growth}, well below the base case's compound annual revenue growth of {dcf.growth.compound}, and well below its first-year growth of {dcf.growth.first} [compare:dcf.implied.growth:dcf.growth.compound] [compare:dcf.implied.growth:dcf.growth.first].";
  const words = (key: string) => evidence.relations.find((r) => r.key === key)!.text;
  const within = (sentence: string): SlotDraft => small({ sections: [{ heading: "What the price needs", paragraphs: [slotted(sentence, evidence)] }] });
  it("is taken out by code where the relation is weaker, and only there", () => {
    expect(words("compare:dcf.implied.growth:dcf.growth.compound")).not.toContain("well below");
    expect(words("compare:dcf.implied.growth:dcf.growth.first")).toContain("well below");
    const { draft, narrowed } = narrowSizes(within(text), evidence, { issuer });
    expect(narrowed).toMatchObject([{ where: "section 1 paragraph 1", words: "well" }]);
    expect((draft as SlotDraft).sections[0]!.paragraphs[0]).toBe(slotted(text, evidence).replace("well below", "below"));
  });
  it("stays where it is borne out, and a wrong direction is never repaired", () => {
    const right = within("The price implies growth of {dcf.implied.growth}, well below first-year growth of {dcf.growth.first} [compare:dcf.implied.growth:dcf.growth.first].");
    expect(narrowSizes(right, evidence, { issuer })).toEqual({ draft: right, narrowed: [] });
    const wrong = within("The price implies growth of {dcf.implied.growth}, well above the base case's compound rate of {dcf.growth.compound} [compare:dcf.implied.growth:dcf.growth.compound].");
    expect(narrowSizes(wrong, evidence, { issuer })).toEqual({ draft: wrong, narrowed: [] });
    expect(checkSlotDraft(wrong, evidence, { issuer }).problems.map((p) => p.rule)).toContain("reversed");
  });
  it("leaves what cannot be read as it was", () => {
    for (const odd of [null, 7, {}, { ...within(text), evidence: "x" }]) expect(narrowSizes(odd, evidence)).toEqual({ draft: odd, narrowed: [] });
  });
});

describe("a saved verdict replayed through today's settle step", () => {
  const amat: SlotSubject = { company: "Applied Materials", ticker: "AMAT", evidence: AMAT };
  const text = withParagraph("The base-case final-year EBITDA margin of {F17} is below the LTM EBITDA margin of {F3}. The forecast describes one scenario for the business.");
  const result = checkAnswer(amat, text);
  const old = `Instructions of an earlier version.\n${slotReviewMessage(amat, result)}`;
  const verdict = { verdict: "edits", rules: [6], reasons: ["Not needed."], edits: [{ id: "s3.p2.2", action: "delete", text: null }] };
  it("reads the sentences back, and settles as a fresh answer would", () => {
    expect(result.problems).toEqual([]);
    expect(askedAbout(old).map((s) => s.id)).toEqual(result.sentences.map((s) => s.id));
    const fresh = settleReview(amat, result, { request: slotReview("", amat, result).request, model: REVIEWER_MODEL, effort: DECIDING_EFFORT, answer: verdict });
    expect(fresh.outcome).toBe("edited");
    expect(replayReview(amat, text, old, verdict).settled).toEqual(fresh);
  });
  it("records a deletion code made for a refused replacement", () => {
    const wrong = { ...verdict, edits: [{ id: "s3.p2.2", action: "replace", text: "Is the forecast one scenario?" }] };
    const { settled } = replayReview(amat, text, old, wrong);
    expect(settled).toMatchObject({ outcome: "edited", automatic: [{ id: "s3.p2.2", sentence: "The forecast describes one scenario for the business.", why: expect.stringContaining("Its replacement was refused") }] });
  });
  it("refuses a request about any other sentences, and settleReview still refuses another request's answer", () => {
    expect(() => replayReview(amat, host, old, verdict)).toThrow("other sentences");
    expect(() => askedAbout(old.replace(SLOT_REVIEW_PREAMBLE, ""))).toThrow("not a slot memo");
    expect(settleReview(amat, result, { request: "0".repeat(64), model: REVIEWER_MODEL, effort: DECIDING_EFFORT, answer: verdict }).outcome).toBe("failed");
  });
});
