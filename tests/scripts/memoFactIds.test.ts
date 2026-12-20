// The memo lane asks the drafter to write the id of each figure's fact after it ("$222.15 [F7]"), checks every id
// against the fact it names, and reviews and publishes the memo without them (scripts/memos/checks.ts, lane.ts).
// These tests hold that format to the Dec 18, 2026 pilot's facts and sentences, the published memos and the planted
// faults. No check is loosened: a draft written with ids passes only where its text without them passes checkDraft.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { readFileSync } from "node:fs";
import { memoUserMessage, type Fact, type Memo } from "../../src/ai/memo";
import { memoSegments, memoText } from "../../src/ai/memoText";
import { storedEvidence } from "../../src/workspace/datedMemo";
import { checkDraft, checkMarkedDraft, factId, hasFactMarker, unmarked, withoutIds, type Evidence } from "../../scripts/memos/checks";
import { draftRequest, LANE_RULES, requestWithIds } from "../../scripts/memos/lane";
import { plant, plantSubstitution } from "../../scripts/memos/planted";
import { replayDrafts, replayMarkdown } from "../../scripts/memos/replay";
import { BASIS, SAVED, withClaimedIds, withIds, withIdsOf, withReaderIds } from "../helpers/memoLane";

type Issuer = Evidence;
type Rewrite = { ticker: string; lines: number[]; original: string; marked: string };
type Wrong = { ticker: string; line: number; rule: string; original: string; marked: string[] };
const fixture = JSON.parse(readFileSync("tests/scripts/fixtures/memoFactIds.json", "utf8")) as { issuers: Issuer[]; rewrites: Rewrite[]; errors: Wrong[] };
const issuer = (ticker: string) => fixture.issuers.find((i) => i.ticker === ticker)!;
// The recovered pilot's failure lines (memoPilotFigures.test.ts): which fact each withheld figure was copied from.
type Claim = { line: number; attempt: number; figure: string; fact: number | null; examples: number[]; assessment: string };
const claims = JSON.parse(readFileSync("tests/scripts/fixtures/memoPilotClaims.json", "utf8")) as { ticker: string; sentences: string[]; cases: Claim[] }[];

const filler = "The note weighs what the methods say against what the market already pays, and it reads each one on its own assumptions rather than as a forecast of the share price.";
/** A memo of the published shape with no figures but those of `summary`. */
const host = (summary: string, caveats = ["The terminal value carries most of the enterprise value."]): Memo => ({
  headline: "A note on the valuation",
  summary,
  sections: ["Valuation", "Assumptions", "Peers", "Risks"].map((heading) => ({ heading, paragraphs: [`${filler} ${filler}`, `${filler} ${filler}`] })),
  caveats,
});
const check = (ticker: string, sentence: string) => checkMarkedDraft(host(sentence), issuer(ticker));
const details = (ticker: string, sentence: string) => check(ticker, sentence).problems.map((p) => `${p.rule}: ${p.detail}`);
const evidenceOf = (ticker: string): Evidence => {
  const stored = storedEvidence(SAVED[ticker]!.evidence)!;
  return { company: BASIS[ticker]!.company, ticker, asOf: stored.asOf, facts: stored.facts };
};

describe("memo lane, fact ids: the request", () => {
  it("numbers the facts of the in-app request, and changes nothing else in it", () => {
    const acn = issuer("ACN");
    const request = requestWithIds(acn);
    const lines = request.split("\n").filter((line) => /^- \[F\d+\] /.test(line));
    expect(lines).toHaveLength(acn.facts.length);
    expect(lines[6]).toBe("- [F7] Share price, Dec 18, 2026: $222.15");
    expect(request.replace(/^- \[F\d+\] /gm, "- ")).toBe(memoUserMessage(acn));
    expect(draftRequest(acn)).toBe(request + "\n\n" + LANE_RULES);
  });

  it("gives a fact written over several lines one line and one id", () => {
    const facts: Fact[] = [{ label: "Note", value: "First line.\nSecond line." }, { label: "Share price", value: "$10.00" }];
    const request = requestWithIds({ company: "Example", ticker: "EX", asOf: "2026-12-18", facts });
    expect(request).toContain('- [F1] Note: "First line.\\nSecond line."\n- [F2] Share price: $10.00\nFACTS>>>');
  });

  it("states rules whose own examples pass the checks, on the pilot's facts the ids are taken from", () => {
    for (const example of ["$74,878 million [F2]", "(3.8%) [F28]", "9.4x [F43]", "$149.59 [F41] to $393.21 [F41]", "the final-year EBITDA margin of 17.1% [F23]",
      "the share price of $222.15 [F7]", "a WACC of 7.97% [F12]", "the LTM EBITDA margin of 17.6% [F4], which the base case takes to a final-year EBITDA margin of 17.1% [F23]",
      "the LTM EBITDA margin of 17.6% [F4] falls to the base case's 17.1% [F23]", "the market pays 194.2x [F8]"]) expect(LANE_RULES).toContain(example);
    for (const sentence of [
      "LTM revenue is $74,878 million [F2].",
      "The yearly revenue growth the share price implies is (3.8%) [F28].",
      "Peers' median EV / EBITDA is 9.4x [F43].",
      "The value per share on peers' EV / Revenue, lower to upper quartile, runs from $149.59 [F41] to $393.21 [F41].",
      "The base case reaches the final-year EBITDA margin of 17.1% [F23].",
      "The share price of $222.15 [F7] is below the base case.",
      "The DCF discounts at a WACC of 7.97% [F12].",
      "Look at the LTM EBITDA margin of 17.6% [F4], which the base case takes to a final-year EBITDA margin of 17.1% [F23].",
    ]) expect(details("ACN", sentence), sentence).toEqual([]);
    expect(details("ACN", "Look at the LTM EBITDA margin of 17.6% [F4] falls to the base case's 17.1% [F23].")).toEqual([
      expect.stringMatching(/^figure: "Look at the LTM EBITDA margin of 17\.6% \[F4\]": \[F4\] "EBITDA margin, LTM Nov 2026" states it, but the words around it/)]);
    expect(details("AXON", "The market pays 194.2x [F8], against the peers' median EV / EBITDA of 28.0x [F42].")).toEqual([]);
  });
});

describe("memo lane, fact ids: reading and removing them", () => {
  it("removes each id with the spaces before it, and says where it stood", () => {
    expect(withoutIds("The price of $222.15 [F7] and (3.8%)\t[F28].")).toEqual({ text: "The price of $222.15 and (3.8%).", ids: [{ at: 20, id: 7 }, { at: 31, id: 28 }] });
    expect(withoutIds("No ids here, and [F] or [7] are not ids.")).toEqual({ text: "No ids here, and [F] or [7] are not ids.", ids: [] });
    const marked = withReaderIds(host("The share price of $222.15 is below the base case DCF value per share of $319.18."), issuer("ACN"));
    expect(marked.summary).toBe("The share price of $222.15 [F7] is below the base case DCF value per share of $319.18 [F9].");
    expect(unmarked(marked)).toEqual(host("The share price of $222.15 is below the base case DCF value per share of $319.18."));
  });

  it("puts an id after a figure's scale word, and after an accounting amount's parenthesis", () => {
    const sentence = "Net income, LTM Sep 2026 was $(723) million, on LTM revenue of $11,611 million.";
    expect(withReaderIds(host(sentence), issuer("BAX")).summary).toBe("Net income, LTM Sep 2026 was $(723) million [F5], on LTM revenue of $11,611 million [F2].");
    expect(details("BAX", "Net income, LTM Sep 2026 was $(723) million [F5], on LTM revenue of $11,611 million [F2].")).toEqual([]);
    expect(details("BAX", "Net income, LTM Sep 2026 was $(723) [F5] million, on LTM revenue of $11,611 [F2] million.")).toEqual([]);
  });
});

describe("memo lane, fact ids: what a redraft is told", () => {
  const acn = (sentence: string) => details("ACN", sentence);

  it("passes a figure whose id names a fact that states it and suits the words around it", () => {
    expect(acn("The share price of $222.15 [F7] sits below the base case DCF value per share of $319.18 [F9].")).toEqual([]);
  });

  it("rejects a figure without an id, or with two, and says where it is", () => {
    expect(acn("The share price of $222.15 sits below the base case.")).toEqual([
      `figure: "The share price of $222.15" has no fact id: write the id of the fact it is copied from right after it (the words around it read as [F7] "Share price, Dec 18, 2026")`]);
    expect(acn("The share price of $222.15 [F7] [F7] sits below the base case.")).toEqual([
      `figure: "The share price of $222.15" has 2 fact ids: give each figure the id of the one fact it is copied from`]);
  });

  it("rejects an id no fact has, one after no figure or after a year, and one written another way", () => {
    expect(acn("The share price of $222.15 [F99] sits below the base case.")).toEqual([
      `figure: "The share price of $222.15 [F99]": no fact has that id; the facts run from [F1] to [F61]`]);
    expect(acn("The share price [F7] of $222.15 [F7] sits below the base case.")).toEqual([
      `figure: "The share price [F7]": an id goes only right after a figure (and its scale word, if it has one)`]);
    expect(acn("In 2026 [F7] the share price of $222.15 [F7] sits below the base case.")).toEqual([
      `figure: "In 2026 [F7]": a date or a year takes no fact id`]);
    expect(acn("The share price of $222.15 [F 7] sits below the base case.")).toContainEqual(
      `figure: an id written another way after "The share price of $222.15": write each one as [F<number>], right after its figure`);
  });

  it("rejects an id that names another fact than the one that states the figure, and names the one that does", () => {
    expect(acn("The share price of $222.15 [F9] sits below the base case.")).toEqual([
      `figure: "The share price of $222.15 [F9]": [F9] "DCF value per share, base case" ($319.18) does not state $222.15. Copy each figure exactly as its fact writes it, ` +
        `with its sign, currency, scale and unit, and never compute one; [F7] "Share price, Dec 18, 2026" states $222.15`]);
  });

  it("rejects a figure its fact states but the words around it describe as another measure, case or period", () => {
    expect(acn("The base case DCF value per share is $222.15 [F7].")).toEqual([
      expect.stringMatching(/^figure: "The base case DCF value per share is \$222\.15 \[F7\]": \[F7\] "Share price, Dec 18, 2026" states it, but the words around it in the memo do not describe that fact: name its measure/)]);
  });

  it("rejects a negative written without its sign, and says so (ALL 5.0)", () => {
    expect(details("ALL", "Prior-year reserve development was favourable by 5.0 [F8] points of premium.")).toEqual([
      `figure: "reserve development was favourable by 5.0 [F8]": [F8] "Prior-year reserve development" is a negative amount; write it with its sign exactly as the fact does`]);
    expect(details("ALL", "Prior-year reserve development was −5.0 [F8] points of premium.")).toEqual([]);
  });

  it("asks for a percentage written in words in digits, with its id", () => {
    expect(acn("Terminal value is seventy-seven percent of the base case DCF enterprise value.")).toContainEqual(
      `figure: "seventy-seven percent": write a figure in digits exactly as its fact does (77%), with its fact id after it`);
  });

  it("holds a count written in digits with an id to the fact it names", () => {
    expect(acn("The DCF projects 5 [F17] years of cash flow.")).toEqual([]);
    expect(acn("The DCF projects 5 [F7] years of cash flow.")).toEqual([`figure: "The DCF projects 5 [F7]": [F7] "Share price, Dec 18, 2026" ($222.15) does not state 5. ` +
      `Copy each figure exactly as its fact writes it, with its sign, currency, scale and unit, and never compute one; [F17] "DCF projection horizon" states 5`]);
  });
});

describe("memo lane, fact ids: the Dec 18 pilot's withheld sentences", () => {
  it("covers the 27 correct figures the checks withheld and the 5 ambiguous ones", () => {
    const wanted = claims.flatMap((c) => c.cases.filter((x) => x.assessment === "correct, withheld" || x.assessment.startsWith("ambiguous:")).map((x) => `${c.ticker} ${x.line}`));
    expect(wanted).toHaveLength(32);
    expect(new Set(fixture.rewrites.flatMap((r) => r.lines.map((line) => `${r.ticker} ${line}`)))).toEqual(new Set(wanted));
  });

  for (const rewrite of fixture.rewrites) {
    // Two original Carrier rewrites name compound growth but the reader selects first-year growth.
    const collision = rewrite.ticker === "CARR" && rewrite.marked.includes("compound annual revenue growth of 3.0% [F21]");
    it(`${collision ? "rejects the competing fact for" : "passes"} ${rewrite.ticker} #${rewrite.lines.join(", #")} written with ids: ${rewrite.marked}`, () => {
      const result = check(rewrite.ticker, rewrite.marked);
      expect(checkDraft(unmarked(host(rewrite.marked)), issuer(rewrite.ticker)).ok).toBe(true);
      expect(result.problems).toEqual(collision ? [{ rule: "figure", detail: expect.stringMatching(/F21.*read as \[F18\]/) }] : []);
      expect(result.ok).toBe(!collision);
      // Every figure has its id, and the memo reviewed and published has none.
      expect(memoText(result.memo!)).not.toMatch(/\[F\d+\]/);
      const figures = memoSegments(result.memo!.summary, issuer(rewrite.ticker)).filter((s) => s.kind === "figure").length;
      expect(withoutIds(rewrite.marked).ids).toHaveLength(figures);
      // The fact each withheld figure was copied from is the fact its id names.
      const row = claims.find((c) => c.ticker === rewrite.ticker)!;
      for (const line of rewrite.lines) {
        const claim = row.cases.find((c) => c.line === line)!;
        expect(rewrite.marked, `#${line}`).toContain(`${claim.figure} ${factId(claim.fact!)}`);
      }
    });
  }

  it("still withholds them as first written, with ids or without, and tells the redraft which fact and why", () => {
    const passes = { plain: [] as string[], ids: [] as string[] };
    const told: string[] = [];
    for (const rewrite of fixture.rewrites) {
      const evidence = issuer(rewrite.ticker);
      const row = claims.find((c) => c.ticker === rewrite.ticker)!;
      const intended = new Map(row.cases.filter((c) => rewrite.lines.includes(c.line)).map((c) => [c.figure, c.fact!]));
      // Each figure with the id of the fact it was copied from: the one the pilot's records give, else the reader's.
      const written = withIds(host(rewrite.original), evidence, (figure, read) => intended.get(figure.replace(/^\(|\)$/g, "")) ?? read ?? 0);
      const result = checkMarkedDraft(written, evidence);
      if (checkDraft(host(rewrite.original), evidence).ok) passes.plain.push(rewrite.original);
      if (result.ok) passes.ids.push(rewrite.original);
      else told.push(...result.problems.map((p) => p.detail));
    }
    // On all of each issuer's facts, one of the 33 sentences passes as written: CARR's second #99 sentence, whose
    // 3.0% the pilot's subset of facts could not place. The ids alone change nothing: each needs the rewording above.
    expect(passes.plain).toEqual([expect.stringMatching(/^The assumption I would challenge is that a 15\.5% EBITDA margin/)]);
    expect(passes.ids).toEqual(passes.plain);
    expect(told.length).toBeGreaterThan(0);
    expect(told.filter((line) => !/^"[^"]*\[F\d+\]": \[F\d+\] "/.test(line))).toEqual([]);
  });

  for (const wrong of fixture.errors) {
    it(`still rejects ${wrong.ticker} #${wrong.line}, a genuine error, however it is marked: ${wrong.original}`, () => {
      expect(checkDraft(host(wrong.original), issuer(wrong.ticker)).ok).toBe(false);
      for (const marked of wrong.marked) {
        const result = check(wrong.ticker, marked);
        expect(result.ok, marked).toBe(false);
        expect(result.problems.map((p) => p.rule), marked).toContain(wrong.rule);
      }
      const claimed = checkMarkedDraft(withClaimedIds(host(wrong.original), issuer(wrong.ticker)), issuer(wrong.ticker));
      expect(claimed.ok).toBe(false);
    });
  }

  it("still rejects CEG's seven caveats, with ids on every figure in them (#122)", () => {
    const row = claims.find((c) => c.ticker === "CEG")!;
    const caveats = row.cases.find((c) => c.line === 122)!.examples.map((i) => row.sentences[i]!);
    expect(caveats).toHaveLength(7);
    const result = checkMarkedDraft(withClaimedIds(host("Constellation's quote sits above the DCF range.", caveats), issuer("CEG")), issuer("CEG"));
    expect(result.ok).toBe(false);
    expect(result.problems).toContainEqual({ rule: "shape", detail: "7 caveats, over 6" });
  });
});

describe("memo lane, fact ids: the published memos", () => {
  it("finds no brackets in either archive and identifies every literal bare token (the issuer F5)", () => {
    const earlier = JSON.parse(readFileSync("src/ai/saved/analyst.json", "utf8")) as Record<string, { memo: Memo }>;
    for (const [archive, expected] of [[earlier, ["FFIV"]], [SAVED, ["AKAM", "ANET", "CSCO", "FFIV"]]] as const) {
      expect(Object.keys(archive)).toHaveLength(500);
      const matches = Object.entries(archive).filter(([, row]) => hasFactMarker(row.memo));
      expect(matches.map(([ticker]) => ticker).sort()).toEqual(expected);
      for (const [, row] of matches) expect(memoText(row.memo).replace(/\bF5\b/g, "")).not.toMatch(/[[\]]|\bF\d+\b/i);
    }
  });

  it("lets a name the evidence writes, such as F5, stand, and still rejects any other bare token or bracket", () => {
    for (const ticker of ["FFIV", "AKAM", "ANET", "CSCO"]) {
      const evidence = evidenceOf(ticker);
      const memo = SAVED[ticker]!.memo;
      expect(memoText(memo), ticker).toMatch(/\bF5\b/);
      expect(hasFactMarker(memo), ticker).toBe(true);
      expect(hasFactMarker(memo, evidence), ticker).toBe(false);
      for (const stray of [" F7", " [F5]", " (F7)", " [F]", " f5"]) {
        expect(hasFactMarker({ ...memo, headline: memo.headline + stray }, evidence), ticker + stray).toBe(true);
      }
    }
    const aapl = SAVED.AAPL!.memo;
    expect(hasFactMarker({ ...aapl, headline: aapl.headline + " F5" }, evidenceOf("AAPL"))).toBe(true);
  });

  it("round trips every Dec 11 memo with reader ids and accounts for every rejection", { timeout: 120_000 }, () => {
    let passed = 0, ids = 0;
    const failed: string[] = [];
    for (const ticker of Object.keys(SAVED)) {
      const evidence = evidenceOf(ticker);
      const memo = SAVED[ticker]!.memo;
      const marked = withIds(memo, evidence, (_, read) => read);
      ids += withoutIds(memoText(marked)).ids.length;
      const result = checkMarkedDraft(marked, evidence);
      const plain = checkDraft(memo, evidence);
      expect(JSON.stringify(result.memo), ticker).toBe(JSON.stringify(memo));
      expect(plain.ok, ticker).toBe(ticker !== "FAST");
      if (result.ok) {
        passed++;
        expect(plain.ok, ticker).toBe(true);
      } else {
        failed.push(ticker);
        if (!plain.ok) expect(result.problems, ticker).toEqual(plain.problems);
        else {
          for (const p of result.problems) expect(p.detail).toMatch(/date or a year takes no fact id|id written another way/);
          const withoutDates = checkMarkedDraft(withReaderIds(memo, evidence), evidence);
          expect(withoutDates.ok, ticker).toBe(!hasFactMarker(memo, evidence));
        }
      }
      expect(checkMarkedDraft(memo, evidence).problems.some((p) => / has no fact id/.test(p.detail)), ticker).toBe(true);
    }
    // Blindly marking every reader segment also marks days in partial dates. Bare F5 is a name the evidence writes
    // (FFIV's company; the peer lists of ANET and CSCO), so it is not an id.
    expect([passed, failed.sort(), ids]).toEqual([489, [
      "ADBE", "AKAM", "AVGO", "BA", "BDX", "COST", "CRL", "FAST", "GDDY", "SNPS", "STE",
    ], 18869]);
  });
});

describe("memo lane, fact ids: the planted faults", () => {
  it("are caught on every Dec 11 memo whether the fault keeps the replaced figure's id or claims a fact that states it", { timeout: 300_000 }, () => {
    const caught = { figure: 0, substitution: 0, comparison: 0, advice: 0 };
    for (const ticker of Object.keys(SAVED)) {
      const evidence = evidenceOf(ticker);
      const memo = SAVED[ticker]!.memo;
      const faulty: [keyof typeof caught, Memo | null | undefined][] = [
        ["substitution", plantSubstitution({ ticker, evidence, memo })],
        ...(["figure", "comparison", "advice"] as const).map((fault) => [fault, plant({ ticker, evidence, memo }, fault)?.memo] as [keyof typeof caught, Memo | undefined]),
      ];
      for (const [fault, planted] of faulty) {
        if (!planted) continue;
        const rule = fault === "substitution" ? "figure" : fault;
        for (const marked of [withIdsOf(memo, planted, evidence), withClaimedIds(planted, evidence)]) {
          const result = checkMarkedDraft(marked, evidence);
          expect(result.ok, `${ticker} ${fault}`).toBe(false);
          expect(result.problems.map((p) => p.rule), `${ticker} ${fault}`).toContain(rule);
        }
        caught[fault]++;
      }
    }
    expect(caught).toEqual({ figure: 228, substitution: 500, comparison: 386, advice: 500 });
  });
});

describe("memo lane, fact ids: replaying a run", () => {
  it("checks a run's drafts again with their ids, and a run from before them without", () => {
    const evidence = issuer("ACN");
    const marked = withReaderIds(host("The share price of $222.15 is below the base case DCF value per share of $319.18."), evidence);
    const plan = { jobs: [{ id: "m001", ticker: "ACN", evidence }] } as unknown as Parameters<typeof replayDrafts>[0];
    const records = [{ id: "m001", ticker: "ACN", status: "drafted" as const, memo: unmarked(marked), attempts: [{ kind: "ok" as const, detail: [], memo: marked }] }];
    const replay = replayDrafts(plan, { factIds: true, records });
    expect(replay.factIds).toBe(true);
    expect(replay.memos[0]!.attempts).toEqual([{ attempt: 1, now: "passes", problems: [] }]);
    // Before fact ids a record kept only the memo that passed, without ids, and it is checked as it was then.
    const before = replayDrafts(plan, { records: [{ ...records[0]!, attempts: [{ kind: "ok" as const, detail: [] }] }] });
    expect(before.factIds).toBe(false);
    expect(before.memos[0]!.attempts).toEqual([{ attempt: 1, now: "passes", problems: [] }]);
    expect(replayMarkdown(replay)).toContain("Drafted with fact ids: each draft is checked with them");
  });
});
describe("memo lane, exact fact binding", () => {
  it.each([
    ["AEP", "The downside IRR is (5.0%) [F29], above the base case IRR of 0.0% [F30]."],
    ["AXP", "A 44% [F2] ROTCE franchise trades 62% [F2] above peers."],
    ["AXP", "AXP trades at 16.6x [F2] earnings, 62% [F3] above peers."],
    ["AMZN", "As of 2026-12-11 [F53] [F53]."],
    ["AMZN", "As of 2026-12-11 [F53], the model is current."],
    ["MMM", "3M [F54] has a share price of $186.55 [F7]."],
  ])("rejects %s false attribution in %s", (ticker, sentence) => {
    const evidence = evidenceOf(ticker);
    expect(checkDraft(unmarked(host(sentence)), evidence).ok).toBe(true);
    const result = checkMarkedDraft(host(sentence), evidence);
    expect(result.ok).toBe(false);
    if (ticker === "AEP") expect(result.problems.map((p) => p.rule)).toContain("comparison");
  });

  it("checks a negative comparison against its named fact and retains the plain reader veto", () => {
    const evidence = evidenceOf("AEP");
    const sentence = "The downside IRR is (5.0%) [F29], below the base case IRR of 0.0% [F30].";
    expect(checkDraft(unmarked(host(sentence)), evidence).ok).toBe(false);
    expect(checkMarkedDraft(host(sentence), evidence).ok).toBe(false);
    expect(checkMarkedDraft(host(sentence.replace("(5.0%)", "−5.0%")), evidence).problems).toEqual([]);
  });

  it.each([
    "The projection covers 5 [F17]–8 [F17] years.",
    "The DCF covers 8 [F52] [F52] years.",
    "Revenue has 5 [F17] [F17] drivers.",
    "Revenue has 5 [F17] [F35] segments.",
    "EBITDA margin was 5 [F17] years.",
    "Revenue has 5 [F17] drivers.",
    "As of Dec 8 [F52], 2026, the share price is $222.15 [F7].",
    "As of Dec 8 [F52], the model is current.",
  ])("rejects ACN neighbouring, duplicate or misplaced ids in %s", (sentence) => {
    const evidence = { ...issuer("ACN"), asOf: "2026-12-08" };
    expect(checkMarkedDraft(host(sentence), evidence).ok).toBe(false);
  });

  it("rejects a comparison when the reader selects the opposite sign", () => {
    const facts = [{ label: "Revenue growth", value: "3.8%" }, { label: "Revenue growth", value: "(3.8%)" }, { label: "WACC", value: "2.0%" }];
    const sentence = "Revenue growth (3.8%) [F2] is above WACC of 2.0% [F3].";
    expect(checkMarkedDraft(host(sentence), { ...issuer("ACN"), facts }).ok).toBe(false);
  });

  it.each(["[F]", "[]", "[fact 7]", "(F7)", "[F:7]", "[F#7]", "F7", "[", "]"])("rejects residual marker %s", (marker) => {
    expect(check("ACN", `The share price of $222.15 [F7] ${marker} sits below the base case.`).ok).toBe(false);
  });

  it("explains a wrong metric on a correctly signed amount", () => {
    expect(details("ACN", "The WACC is (3.8%) [F28].")).toEqual([expect.stringContaining("states it, but the words")]);
  });

  it("quotes the amount without the opening of a longer aside", () => {
    expect(details("ACN", "The base case ($222.15 [F9] per share) is high.")).toEqual([expect.stringContaining("does not state $222.15.")]);
  });

  it("distinguishes the wrong case from a missing sign", () => {
    const facts = [{ label: "IRR, base case", value: "3.8%" }, { label: "IRR, downside case", value: "(3.8%)" }];
    const sentence = "The base case IRR (3.8%) [F2] is positive.";
    const result = checkMarkedDraft(host(sentence), { ...issuer("ACN"), facts });
    expect(result.problems).toEqual([{ rule: "figure", detail: expect.stringMatching(/IRR \(3\.8%\) \[F2\].*read as \[F1\]/) }]);
  });

  it.each(["The WACC is ninety-nine percent.", "Terminal value is ninety-nine percent of enterprise value."])("never recommends unsupported digits in %s", (sentence) => {
    expect(details("ACN", sentence)).toEqual([expect.stringContaining("is not in the facts")]);
  });
});
