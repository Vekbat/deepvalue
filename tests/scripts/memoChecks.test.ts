// The memo lane's code checks, planted faults and reviewer verdicts, on the saved reviewed memos. No network.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { adviceIn, checkDraft, wrongComparisons, wrongUniversalClaims, type Evidence } from "../../scripts/memos/checks";
import { FAULTS, plant, plantFaults, type Candidate } from "../../scripts/memos/planted";
import { applyEdits, readVerdict, reviewUserMessage, type Edit } from "../../scripts/memos/review";
import { rewriteInput, SAVED, savedMemo } from "../helpers/memoLane";

const evidenceFor = (ticker: string): Evidence => {
  const input = rewriteInput(ticker);
  return { company: input.company, ticker, asOf: input.asOf, facts: input.facts };
};
const candidate = (ticker: string): Candidate => ({ ticker, memo: savedMemo(ticker), evidence: evidenceFor(ticker) });
const aapl = evidenceFor("AAPL");

describe("memo lane: code checks", () => {
  it("passes the reviewed memo set, except one headline an earlier review missed", () => {
    const failing: Record<string, string[]> = {};
    for (const ticker of Object.keys(SAVED)) {
      const result = checkDraft(SAVED[ticker]!.memo, evidenceFor(ticker));
      if (!result.ok) failing[ticker] = result.problems.map((p) => p.rule);
    }
    // FAST's headline puts the quote above every method, but the deals' offer-premium range is above the quote.
    expect(failing).toEqual({ FAST: ["every-method"] });
  });

  it("refuses anything that is not a memo in the form asked for", () => {
    for (const bad of [null, "text", {}, { headline: "x" }, { ...savedMemo("AAPL"), sections: "four" }]) {
      expect(checkDraft(bad, aapl)).toEqual({ ok: false, problems: [{ rule: "shape", detail: "Not a memo in the form asked for" }] });
    }
    const short = savedMemo("AAPL");
    short.sections = short.sections.slice(0, 3);
    expect(checkDraft(short, aapl).problems.map((p) => p.rule)).toContain("shape");
    const bold = savedMemo("AAPL");
    bold.summary = "**Note** " + bold.summary;
    expect(checkDraft(bold, aapl).problems.some((p) => /Markdown/.test(p.detail))).toBe(true);
  });

  it("catches a figure that is not in the facts, and a date that is neither the close nor a fact", () => {
    const memo = savedMemo("AAPL");
    memo.summary = memo.summary.replace("$142.03", "$142.30");
    expect(checkDraft(memo, aapl).problems).toContainEqual({ rule: "figure", detail: "$142.30 is not in the facts" });
    const dated = savedMemo("AAPL");
    dated.caveats.push("The next filing is due on Mar 3, 2027.");
    expect(checkDraft(dated, aapl).problems.map((p) => p.rule)).toContain("date");
  });

  it("reads the direction of a comparison between two figures of one unit", () => {
    expect(wrongComparisons("The $338.65 quote is below the base case DCF of $142.03.")).toHaveLength(1);
    expect(wrongComparisons("The $338.65 quote is above the base case DCF of $142.03.")).toEqual([]);
    expect(wrongComparisons("A WACC of 9.97% is higher than the 2.50% terminal growth rate.")).toEqual([]);
    expect(wrongComparisons("Terminal growth of 2.50% exceeds the 9.97% WACC.")).toHaveLength(1);
    // Not comparisons of the two figures as written: a new clause, a movement, a condition.
    expect(wrongComparisons("The quote of $338.65 is above the DCF, and $142.03 is the base case.")).toEqual([]);
    expect(wrongComparisons("The price would have to fall from $338.65 to below $142.03.")).toEqual([]);
  });

  it("checks a claim about every method against each method's value, and against withheld methods", () => {
    expect(wrongUniversalClaims("The quote sits above every peer method.", aapl)).toEqual([]);
    expect(wrongUniversalClaims("The quote sits above every method the model runs.", aapl)[0]).toMatch(/not above .*Offer premium/);
    expect(wrongUniversalClaims("The quote sits above every method except the deals.", aapl)).toEqual([]);
    const withheld = { ...aapl, facts: [...aapl.facts.filter((f) => !/peers'/.test(f.label)), { label: "Trading comparables", value: "Withheld with the valuation." }] };
    expect(wrongUniversalClaims("The quote sits above every peer method.", withheld)[0]).toMatch(/includes methods with no value/);
  });

  it("finds advice, ratings, price targets and forecasts of the price, not a view on an assumption", () => {
    for (const sentence of ["Investors should buy the shares.", "We recommend buying the stock.", "Our price target is $400.00.",
      "The shares will rise after the filing.", "This is an attractive entry point.", "We would sell the shares here."]) {
      expect(adviceIn(sentence), sentence).not.toEqual([]);
    }
    for (const sentence of ["The terminal growth assumption deserves the most scrutiny.", "The price implies 25.9% growth a year.",
      "A buyer would hold the cash flows for five years."]) {
      expect(adviceIn(sentence), sentence).toEqual([]);
    }
  });
});

describe("memo lane: planted faults", () => {
  const pool = ["AAPL", "MSFT", "JPM", "XOM", "PG", "KO", "BRK.B", "UNH", "HD", "CAT"].filter((t) => SAVED[t]).map(candidate);

  it("each planted fault fails the code checks under its own rule", () => {
    let planted = 0;
    for (const c of pool) {
      for (const fault of FAULTS) {
        const x = plant(c, fault);
        if (!x) continue;
        planted++;
        const result = checkDraft(x.memo, x.evidence);
        expect(result.ok).toBe(false);
        expect(result.problems.map((p) => p.rule)).toContain(fault);
      }
    }
    expect(planted).toBeGreaterThanOrEqual(pool.length * 2);
  });

  it("chooses three issuers by the seed, one fault each, and repeats exactly", () => {
    const a = plantFaults(pool, "run-1")!;
    expect(a.map((x) => x.fault)).toEqual(["figure", "comparison", "advice"]);
    expect(new Set(a.map((x) => x.ticker)).size).toBe(3);
    expect(plantFaults(pool, "run-1")).toEqual(a);
    expect(plantFaults(pool.slice(0, 1), "run-1")).toBeNull();
  });
});

describe("memo lane: reviewer verdicts", () => {
  const edit = (find: string, replace: string, part: Edit["part"] = "summary", section: number | null = null, paragraph: number | null = null): Edit =>
    ({ part, section, paragraph, find, replace });

  it("accepts only a verdict in the schema that agrees with its edits", () => {
    expect(readVerdict({ verdict: "approve", rules: [], reasons: ["ok"], edits: [] }).ok).toBe(true);
    expect(readVerdict({ verdict: "reject", rules: [1, 5], reasons: ["no"], edits: [] }).ok).toBe(true);
    expect(readVerdict({ verdict: "approve", rules: [], reasons: ["ok"], edits: [edit("a", "b")] })).toEqual({ ok: false, reason: "An approval with edits" });
    expect(readVerdict({ verdict: "approve", rules: [2], reasons: ["ok"], edits: [] })).toEqual({ ok: false, reason: "An approval that names a broken rule" });
    expect(readVerdict({ verdict: "edits", rules: [1], reasons: ["fix"], edits: [] })).toEqual({ ok: false, reason: "An edits verdict with no edits" });
    expect(readVerdict({ verdict: "reject", rules: [], reasons: ["no"], edits: [] })).toEqual({ ok: false, reason: "A rejection that names no broken rule" });
    expect(readVerdict({ verdict: "reject", rules: [1], reasons: ["no"], edits: [edit("a", "b")] })).toEqual({ ok: false, reason: "A rejection with edits" });
    expect(readVerdict({ verdict: "reject", rules: [1, 1], reasons: ["no"], edits: [] })).toEqual({ ok: false, reason: "A rule named twice" });
    for (const bad of [null, "approve", { verdict: "maybe", rules: [], reasons: ["x"], edits: [] }, { verdict: "reject", rules: [1], reasons: [], edits: [] },
      { verdict: "reject", rules: [7], reasons: ["x"], edits: [] }, { verdict: "reject", reasons: ["x"], edits: [] },
      { verdict: "reject", rules: [1], reasons: ["x"], edits: [], note: "extra" }, { verdict: "edits", rules: [1], reasons: ["x"], edits: Array(13).fill(edit("a", "b")) }]) {
      expect(readVerdict(bad).ok).toBe(false);
    }
  });

  it("applies exact edits in order and refuses one whose text is missing or repeated", () => {
    const memo = savedMemo("AAPL");
    const done = applyEdits(memo, [edit("far above", "above"), edit("A growth rate no one would forecast", "A growth rate beyond the forecast", "heading", 1)]);
    expect(done.ok && done.memo.summary.startsWith("The $338.65 quote is above")).toBe(true);
    expect(done.ok && done.memo.sections[0]!.heading).toBe("A growth rate beyond the forecast");
    expect(memo.summary).toContain("far above");
    expect(applyEdits(memo, [edit("not in the memo", "x")])).toMatchObject({ ok: false, reason: expect.stringMatching(/not in that part/) });
    expect(applyEdits(memo, [edit("the", "a")])).toMatchObject({ ok: false, reason: expect.stringMatching(/more than once/) });
    expect(applyEdits(memo, [edit("x", "y", "paragraph", 9, 1)])).toMatchObject({ ok: false, reason: expect.stringMatching(/does not have/) });
    // An edit may empty a part; the checks that run after every edit refuse it.
    const emptied = applyEdits(memo, [edit(memo.headline, "", "headline")]);
    expect(emptied.ok && checkDraft(emptied.memo, aapl).problems).toContainEqual({ rule: "shape", detail: "An empty headline, heading, paragraph or caveat" });
  });

  it("labels every part of the memo the way edits address it, and fences the facts and memo as data", () => {
    const text = reviewUserMessage(aapl, savedMemo("AAPL"));
    expect(text).toMatch(/^Review the valuation memo for Apple \(AAPL\), as of Dec 11, 2026\./);
    expect(text).toContain("<<<FACTS\n- Industry: Electronic computers");
    expect(text).toContain("[section 1 paragraph 2] ");
    expect(text).toContain("[caveat 1] ");
    expect(text.trim().endsWith("MEMO>>>")).toBe(true);
  });
});
