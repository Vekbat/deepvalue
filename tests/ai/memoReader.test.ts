// How the reader (src/ai/memoText.ts) links each figure of a plain-text memo to the fact that states it: on the pages of
// the Dec 11 memos and of a memo written in the app. The sentences are the Dec 18 pilot's (run 50640308979), recovered
// from its batch responses, with counterexamples made from the same facts; the last test holds the reader to what it
// says of every published memo.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { Fact, Memo } from "../../src/ai/memo";
import { checkMemo, memoCitations, memoSegments, memoText } from "../../src/ai/memoText";
import { unsupportedDates } from "../../src/workspace/brief";
import { storedEvidence } from "../../src/workspace/datedMemo";
import { BASIS, SAVED } from "../helpers/memoLane";

interface Evidence { company: string; ticker: string; asOf: string; facts: Fact[] }
const facts = (lines: string): Fact[] => lines.trim().split("\n").map((line) => {
  const [label, value] = line.trim().split(" :: ");
  return { label: label!, value: value! };
});
const issuer = (company: string, ticker: string, lines: string): Evidence => ({ company, ticker, asOf: "2026-12-18", facts: facts(lines) });

// The pilot's facts, as its plan gave them (a subset of each issuer's 60-odd facts).
const AXON = issuer("Axon Enterprise", "AXON", `
  Unlevered free cash flow, first year, base case :: $(202) million
`);
const ACN = issuer("Accenture", "ACN", `
  Buyout return to the sponsor (IRR), upside case :: 17.1%
  DCF value per share with WACC one percentage point higher :: $270.02
  DCF value per share with WACC one percentage point lower :: $390.30
  DCF enterprise value, base case :: $196,566 million
  Net income, LTM Nov 2026 :: $8,595 million
  EBITDA, LTM Nov 2026 :: $13,146 million
  Revenue, LTM Nov 2026 :: $74,878 million
  EBITDA margin, LTM Nov 2026 :: 17.6%
  Share price, Dec 18, 2026 :: $222.15
  DCF value per share, downside case :: $255.44
  DCF value per share, base case :: $319.18
  DCF value per share, upside case :: $391.87
  DCF discount rate (WACC) :: 7.97%
  DCF terminal growth rate :: 2.50%
  DCF exit multiple of EBITDA :: 14.3x
  Projected revenue growth, first year, base case :: 4.8%
  Projected revenue growth, final year, base case :: 3.0%
  Compound annual revenue growth over the forecast, base case :: 3.9%
  Projected EBITDA margin, final year, base case :: 17.1%
  Yearly revenue growth the share price implies, on the DCF's other assumptions :: (3.8%)
  Buyout return to the sponsor (IRR), downside case :: (1.6%)
  Buyout return to the sponsor (IRR), base case :: 8.5%
  Peers' median EV / EBITDA :: 9.4x
  Value per share on peers' median EV / EBITDA :: $197.87
  Note on the starting assumptions :: Margins start at the last twelve months' (EBITDA 17.6% of revenue) and move in equal steps to the 3-year average (17.1%) by the final year: the business as it stands now, reverting to its record.
`);
const AMAT = issuer("Applied Materials", "AMAT", `
  Share price, Dec 18, 2026 :: $328.26
  Caveat on valuation reliability :: The headline ($148.28 a share) is 0.45x the share price, outside 0.5x to 2x: market value is 22x EBITDA against the DCF's 9.5x: the price holds growth beyond a five-year forecast fading to 2.5%.
  DCF value per share, base case :: $148.28
  Buyout return to the sponsor (IRR), downside case :: (12.1%)
  Buyout return to the sponsor (IRR), base case :: (6.6%)
  Buyout return to the sponsor (IRR), upside case :: (1.4%)
  Precedent transactions: eligible deals :: 23
  Precedent methodology :: EV / EBITDA: 2 of 23 deals are above 35x and are left out as not meaningful.
`);
const AMD = issuer("Advanced Micro Devices", "AMD", `
  Share price, Dec 18, 2026 :: $512.84
  Caveat on valuation reliability :: The default DCF is 0.13x the share price: market value is 82x EBITDA against the DCF's 9.7x: the price holds growth beyond a five-year forecast fading to 2.5%.
  Caveat on the buyout :: At about $1,084 billion of enterprise value on these terms, this would be far larger than any buyout done so far (the largest have been around $55 billion), so what a sponsor could pay is for reference only and is not weighed with the other methods.
`);
const ANET = issuer("Arista Networks", "ANET", `
  Revenue, LTM Sep 2026 :: $11,890 million
  Net debt plus noncontrolling interests and preferred stock, latest balance sheet :: $(14,359) million
  Share price, Dec 18, 2026 :: $226.20
  Note on the starting assumptions :: Historical revenue growth of 32% a year over the last 4 years is held to 28% for the first projected year, then fades to the long-run rate: at 12 billion dollars of revenue, growing faster means adding a large company's worth of sales every year, which few companies that size have kept up.
`);
const ALL = issuer("Allstate", "ALL", `
  ROE, on average book value :: 41.3% LTM; fiscal years 2021 22.3%, 2022 -7.2%, 2023 -2.0%, 2024 25.8%, 2025 42.3%
  Value per share :: $253.42 ($204.64 to $323.08)
  Combined ratio, whole company (derived) :: 87.1% LTM: losses 58.7%, expenses 28.4%; 5-year median 98.9%.
  Prior-year reserve development :: −5.0 points of premium (favourable); accident-year combined ratio 92.1%
  Share price :: $256.24
`);
const BAX = issuer("Baxter International", "BAX", `
  Net income, LTM Sep 2026 :: $(723) million
  Data note :: Asset impairments within the restructuring charges, read from the filings' own XBRL for 7 periods: Baxter splits its restructuring charges by type of cost (RestructuringCharges by RestructuringCostAndReserveAxis), asset impairments apart from severance and other costs; its goodwill impairments are a line of their own: 10-K filed 2026-02-12 (0001628280-26-007733), 38m of 162m in 2025, 39m of 146m in 2024, 18m of 141m in 2023 (restated for the kidney care sale); 10-K filed 2024-02-08 (0001628280-24-003932), 12m in 2022, 16m in 2021.
  Share price, Dec 18, 2026 :: $25.75
  Data note :: The latest quarterly filing does not state long-term debt under a standard tag. Total debt is carried forward from the FY2025 balance sheet, so debt and net debt at 2026-09-30 are estimates.
`);
const AON = issuer("Aon", "AON", `
  Share price, Dec 18, 2026 :: $320.01
  Data note :: Between the 2025-12-31 and 2026-09-30 balance sheets debt rose from 15,249m to 28,041m, after an acquisition completed on 2026-11-16 (8-K filed 2026-11-16, 0001193125-26-463733, Item 2.01 completion of acquisition).
`);

/** Each figure the reader finds in a sentence, with the label of the fact it gives it (null: none). */
const cite = (evidence: Evidence, sentence: string) =>
  memoSegments(sentence, evidence).flatMap((s) => (s.kind === "figure" ? [[s.text, s.fact === null ? null : evidence.facts[s.fact]!.label]] : []));
const unsupported = (evidence: Evidence, sentence: string) => cite(evidence, sentence).filter(([, label]) => label === null).map(([text]) => text);

// Each case is one original failure line, in drafts.json order. Fact numbers
// are zero-based plan indexes. Only the affected sentences and selected
// evidence are fixtures. Repeated amounts can fail in multiple sentences.
type PilotClaim = { line: number; attempt: number; figure: string; fact: number | null; examples: number[]; supported?: number[]; assessment: string };
type PilotIssuer = { ticker: string; company: string; facts: Record<string, Fact>; sentences: string[]; cases: PilotClaim[] };
const pilot = JSON.parse(readFileSync("tests/scripts/fixtures/memoPilotClaims.json", "utf8")) as PilotIssuer[];

describe("recovered pilot sentences", () => {
  it("accounts for every recorded failure, including repeated dates", () => {
    const cases = pilot.flatMap(p => p.cases);
    expect(cases.map(c => c.line)).toEqual(Array.from({ length: 139 }, (_, i) => i + 1));
    expect(cases.filter(c => c.assessment.startsWith("correct"))).toHaveLength(130);
    expect(cases.filter(c => c.assessment.startsWith("error:"))).toHaveLength(4);
    expect(cases.filter(c => c.assessment.startsWith("ambiguous:"))).toHaveLength(5);
  });

  for (const row of pilot) {
    const { ticker, company } = row;
    const evidence = { ticker, company, asOf: "2026-12-18", facts: Object.values(row.facts) };
    // One failure was of the memo's shape, not of a figure.
    for (const claim of row.cases.filter((c) => c.line !== 122)) {
      it(`#${claim.line} ${ticker} draft ${claim.attempt} ${claim.figure} — ${claim.assessment}`, () => {
        const sentences = claim.examples.map(i => row.sentences[i]!);
        for (const sentence of sentences) {
          if (/^(Nov|Sep) /.test(claim.figure)) {
            expect(unsupportedDates(sentence, evidence)).toEqual([]);
            continue;
          }
          const spellings = [claim.figure, `(${claim.figure})`, `$(${claim.figure})`];
          const matches = memoSegments(sentence, evidence).filter(s => s.kind === "figure" && spellings.includes(s.text));
          expect(matches.length, sentence).toBeGreaterThan(0);
          for (const match of matches) {
            if (match.kind !== "figure") continue;
            if (claim.assessment === "correct" || claim.supported?.includes(row.sentences.indexOf(sentence))) {
              expect(match.fact === null ? null : evidence.facts[match.fact], sentence).toEqual(row.facts[claim.fact!]);
            } else {
              // An unresolved role must remain out of the publication path.
              expect(match.fact, sentence).toBeNull();
            }
          }
        }
      });
    }
  }
});

describe("pilot evidence binds a figure to its financial role", () => {
  const reject = (evidence: Evidence, sentence: string) => expect(unsupported(evidence, sentence), sentence).not.toEqual([]);

  it.each([
    "The base case forecasts revenue of $74,878 million.",
    "The downside case projects net income of $8,595 million.",
    "The downside case DCF value per share is $390.30.",
    "The base case value per share is $222.15.",
    "Accenture trades at 9.4x EBITDA.",
    "IBM trades at 9.4x EBITDA.",
    "Revenue fell below $13,146 million.",
    "The share price is $319.18 against the base case of $222.15.",
    "The share price is $319.18 below the base case of $222.15.",
    "The share price is $319.18 against the $222.15 base case.",
    "The base case is $197.87 against the $319.18 peer median.",
    "The base case value per share is $222.15, and the upside case valuation is $197.87.",
    "In the base case, forecast revenue is $74,878 million.",
    "Revenue growth is above 17.6%.",
    "WACC is below 17.6%.",
    "Revenue is 17.6%.",
    "The base case DCF enterprise value is ($196,566) million.",
    "The downside case DCF value is ($270.02) billion.",
    "Revenue, LTM Nov 2026 was ($74,878) million.",
    "In the base case, WACC rises by 7.97 percentage points.",
    "In the base case, WACC rises by 797 basis points.",
    "WACC rises by 797 bps.",
    "Projected revenue is $74,878 million.",
    "The DCF value per share is $390.30.",
    "The base DCF is $390.30.",
    "The price is $319.18.",
    "The base case DCF value per share is $196,566 million.",
    "The base case is the $222.15 quote.",
  ])("rejects misplaced ACN amounts — %s", sentence => reject(ACN, sentence));

  it.each([
    [AMAT, "The DCF assumes a 35x EBITDA multiple."],
    [AMAT, "Peers trade at 35x EBITDA."],
    [AMD, "Peers trade at 82x EBITDA."],
    [AMD, "IBM trades at 82x."],
    [ALL, "Reported returns swung from -2.0% and -7.2% in fiscal 2022 and 2023."],
    [ALL, "Reported returns swung from -7.2% and -2.0% in fiscal 2021 and 2023."],
    [ANET, "In the base case, projected revenue growth is 32%."],
    [BAX, "Net income was $(7) billion."],
    [BAX, "Net income was $(2026) billion."],
    [BAX, "FY2024 EBITDA was $(723) million."],
    [BAX, "Free cash flow in the upside case was $(723) million."],
    [BAX, "Revenue was $(723) million."],
    [BAX, "Net income was £(723) million."],
    [BAX, "Net income was $(723) billion."],
    [ANET, "Revenue, LTM Sep 2026 was $(14,359) million."],
    [AXON, "Net income, LTM Sep 2026 was $(202) million."],
    [ALL, "In FY2024, ROE was -2.0%."],
  ] as const)("rejects wrong roles and accounting units — $1", (evidence, sentence) => reject(evidence, sentence));

  it("binds fiscal-year ROE and scaled accounting losses", () => {
    expect(cite(ALL, "In FY2023, ROE was -2.0%.")).toEqual([["-2.0%", "ROE, on average book value"]]);
    expect(cite(BAX, "Net income was ($723) million.")).toEqual([["($723)", "Net income, LTM Sep 2026"]]);
    expect(cite(AXON, "First-year base case UFCF was $(202) million.")).toEqual([["$(202)", "Unlevered free cash flow, first year, base case"]]);
  });
});

describe("memo reader, the Dec 18 pilot's figures: amounts read with the words around them", () => {
  it("gives a figure compared with another its own measure, not the other figure's (ACN $222.15, AMD $571.11-style quotes)", () => {
    expect(cite(ACN, "The share price of $222.15 is below the DCF base case of $319.18.")).toEqual([
      ["$222.15", "Share price, Dec 18, 2026"], ["$319.18", "DCF value per share, base case"]]);
    expect(cite(ACN, "The $222.15 share price trails the $319.18 base case.")).toEqual([
      ["$222.15", "Share price, Dec 18, 2026"], ["$319.18", "DCF value per share, base case"]]);
    expect(cite(ACN, "The price implies revenue growth of (3.8%) a year, against 3.9% in the base case.")).toEqual([
      ["(3.8%)", "Yearly revenue growth the share price implies, on the DCF's other assumptions"],
      ["3.9%", "Compound annual revenue growth over the forecast, base case"]]);
  });

  it("reads revenue said to compound as revenue growth, and a multiple of EBITDA as EV / EBITDA (ACN 3.9%, AMAT 35x)", () => {
    expect(cite(ACN, "The base case compounds revenue at 3.9% a year.")).toEqual([["3.9%", "Compound annual revenue growth over the forecast, base case"]]);
    expect(cite(ACN, "Peers trade at a median of 9.4x EBITDA.")).toEqual([["9.4x", "Peers' median EV / EBITDA"]]);
    expect(cite(AMAT, "Two of 23 precedent deals are above 35x EBITDA and are left out.")).toEqual([
      ["23", "Precedent transactions: eligible deals"], ["35x", "Precedent methodology"]]);
  });

  it("reads a figure from a sentence among the facts with that sentence's own words (AMAT 22x, 9.5x, 0.45x; AMD 82x, $1,084)", () => {
    expect(cite(AMAT, "The headline is 0.45x the share price, and the market values the company at 22x EBITDA against the DCF's 9.5x.")).toEqual([
      ["0.45x", "Caveat on valuation reliability"], ["22x", "Caveat on valuation reliability"], ["9.5x", "Caveat on valuation reliability"]]);
    expect(cite(AMD, "The market values AMD at 82x EBITDA.")).toEqual([["82x", "Caveat on valuation reliability"]]);
    expect(cite(AMD, "A buyout at about $1,084 billion of enterprise value would be far larger than any done.")).toEqual([["$1,084", "Caveat on the buyout"]]);
  });

  it("still rejects a figure described as another measure, case, period or year than its fact's", () => {
    for (const sentence of [
      "The base case DCF value is $222.15.",                // the share price
      "The downside case DCF value is $319.18.",            // the base case
      "First-year revenue growth is 3.0%.",                 // the final year's
      "EBITDA growth of 17.6% a year.",                     // a margin, in a note that names no growth
      "Cost of capital, at 17.6%, exceeds growth.",         // a margin
      "The upside case IRR is (1.6%).",                     // the downside case
      "The DCF's 82x shows the gap.",                       // AMAT's DCF multiple is 9.5x; 82x is AMD's market multiple
    ]) {
      const evidence = /82x/.test(sentence) ? AMD : ACN;
      expect(unsupported(evidence, sentence), sentence).not.toEqual([]);
    }
  });
});

describe("memo reader, the Dec 18 pilot's figures: accounting forms", () => {
  it("reads (12.1%), ($1.14)-style and $(723) million forms in prose as the negative amounts the facts print (AMAT, BAX, ANET)", () => {
    expect(cite(AMAT, "The sponsor's IRR is (6.6%) in the base case, (12.1%) in the downside and (1.4%) in the upside.")).toEqual([
      ["(6.6%)", "Buyout return to the sponsor (IRR), base case"], ["(12.1%)", "Buyout return to the sponsor (IRR), downside case"],
      ["(1.4%)", "Buyout return to the sponsor (IRR), upside case"]]);
    expect(cite(BAX, "Net income over the last twelve months was $(723) million.")).toEqual([["$(723)", "Net income, LTM Sep 2026"]]);
    expect(cite(ANET, "Net debt is $(14,359) million: the company holds net cash.")).toEqual([
      ["$(14,359)", "Net debt plus noncontrolling interests and preferred stock, latest balance sheet"]]);
    // The citation keeps the scale with the amount, and the segments still spell the sentence exactly, as the Memo view
    // renders them.
    expect(memoCitations(memoSegments("Net income was $(723) million.", BAX))).toEqual([{ fact: 0, amount: "$(723) million" }]);
    for (const [evidence, sentence] of [[BAX, "Net income was $(723) million."], [BAX, "$(723) million of net income."],
      [AMAT, "(12.1%) in the downside, against (6.6%) in the base case."], [ACN, "The price implies (3.8%)."]] as const) {
      expect(memoSegments(sentence, evidence).map((s) => s.text).join(""), sentence).toBe(sentence);
    }
  });

  it("still rejects an accounting negative with its sign lost, or one no fact states", () => {
    expect(unsupported(ACN, "The price implies 3.8% revenue growth.")).toEqual(["3.8%"]);
    expect(unsupported(BAX, "Net income was $723 million.")).toEqual(["$723"]);
    expect(unsupported(ANET, "Net debt is $14,359 million.")).toEqual(["$14,359"]);
    expect(unsupported(AMAT, "The base case IRR is (6.7%).")).toEqual(["6.7%"]);
    expect(unsupported(BAX, "Net income was $(724) million.")).toEqual(["724"]);
  });
});

describe("memo reader, the Dec 18 pilot's figures: (a) formatting", () => {
  it("reads 12 billion dollars in the facts as $12 billion (ANET)", () => {
    expect(cite(ANET, "At $12 billion of revenue, growing faster means adding a large company every year.")).toEqual([["$12", "Note on the starting assumptions"]]);
    expect(unsupported(ANET, "At $13 billion of revenue, growth is hard.")).toEqual(["$13"]);
  });

  it("still rejects a sign written in words: favourable reserve development of 5.0 points is −5.0 in the facts (ALL)", () => {
    expect(unsupported(ALL, "Prior-year reserve development was a favourable 5.0 points of premium.")).toEqual(["5.0"]);
    expect(cite(ALL, "Prior-year reserve development was −5.0 points of premium.")).toEqual([["−5.0", "Prior-year reserve development"]]);
  });
});

describe("memo reader, the Dec 18 pilot's figures: (b) and (c), figures no fact states", () => {
  it("still rejects a difference between two facts, and a rounded, rescaled or invented figure", () => {
    expect(unsupported(ALL, "The share price is $2.82 above the value per share.")).toEqual(["$2.82"]);     // $256.24 − $253.42
    expect(unsupported(ACN, "The share price of $222 is below the base case.")).toEqual(["$222"]);          // rounded
    expect(unsupported(ACN, "Revenue over the last twelve months was $74.9 billion.")).toEqual(["$74.9"]);  // rescaled
    expect(unsupported(ACN, "The base case DCF value is $326.40.")).toEqual(["$326.40"]);                   // invented
  });
});

describe("memo reader, the Dec 18 pilot's dates", () => {
  it("accepts a date a fact gives in the other form: 2026-11-16 as Nov 16, 2026 (AON), 2026-09-30 as Sep 30, 2026 (BAX)", () => {
    for (const [evidence, date] of [[AON, "Nov 16, 2026"], [BAX, "Sep 30, 2026"], [AON, "2026-11-16"]] as const) {
      const sentence = `The acquisition closed on ${date}.`;
      expect(unsupportedDates(sentence, evidence), date).toEqual([]);
    }
    expect(unsupportedDates("It closed on Nov 17, 2026.", AON)).toEqual(["Nov 17, 2026"]);
    expect(unsupportedDates("It closed on 2026-11-17.", AON)).toEqual(["2026-11-17"]);
    expect(unsupportedDates("It closed on Dec 30, 2026.", BAX)).toEqual(["Dec 30, 2026"]);
  });
});

describe("memo reader: what it says of the published memos", () => {
  it("matches the ordered segments, citations and dates it gave at 7bf261d3", { timeout: 120_000 }, () => {
    const hash = createHash("sha256");
    let memos = 0, figures = 0, citations = 0;
    const record = (memo: Memo, evidence: Evidence) => {
      const text = memoText(memo);
      const segments = memoSegments(text, evidence);
      const cited = memoCitations(segments);
      const check = checkMemo(memo, evidence);
      hash.update(JSON.stringify([evidence.ticker, segments, cited, check, unsupportedDates(text, evidence)]));
      memos++;
      figures += check.figures;
      citations += cited.length;
    };
    for (const [ticker, saved] of Object.entries(SAVED)) {
      const stored = storedEvidence(saved.evidence)!;
      record(saved.memo, { company: BASIS[ticker]!.company, ticker, asOf: stored.asOf, facts: stored.facts });
    }
    const drafts = JSON.parse(readFileSync("src/ai/saved/analyst.json", "utf8")) as Record<string, { memo: Memo }>;
    for (const line of readFileSync("src/ai/saved/research-2026-12-08.jsonl", "utf8").split("\n").filter(Boolean)) {
      const row = JSON.parse(line) as Evidence;
      record(drafts[row.ticker]!.memo, row);
    }
    expect([memos, figures, citations]).toEqual([1000, 24649, 21539]);
    expect(hash.digest("hex")).toBe("31ba4a0f9e53a5529ec074e7daa3730edd2fe0bfc2a1bdb4e8c9307a6c056c81");
  });
});
