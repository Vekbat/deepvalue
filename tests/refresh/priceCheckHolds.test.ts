import { describe, expect, it, vi } from "vitest";
import { resolveDataSources } from "@/data/sources";
import { specFor } from "@/workspace/kinds";
import { BETA_LIMIT, BETA_PRICE_FLOOR, betaLimit, explainChanges, PRICE_CHECKS } from "../../scripts/refresh/liveStage";
import { compare, compareCoverage, HEADLINE_MOVE, moveBase, PRICE_FLOOR } from "../../scripts/refresh/moves";
import { pinnedPeriods } from "../../scripts/refresh/overrideGuards";
import { proposalReview } from "../../scripts/refresh/proposalReview";

vi.mock("server-only", () => ({}));
const { loadCompany } = await import("@/workspace/load");

/**
 * P5 (plan of Dec 16, 2026; decision D4): a specialist's value against its price fails on the quote alone, so it is
 * shown and audited but never holds the release, as the operating DCF's check against the price already did not.
 * Reproduced on the saved Dec 11 close: Progressive at 0.516x and Robinhood at 0.495x against the 0.5x floor. Those
 * figures are pinned below. CI runs these tests on every proposed data tree, so the checks on the saved specialists
 * place each one's close against its own current value rather than assume one week's ratio.
 */
const saved = resolveDataSources({ DATA_MODE: "demo" });
// The independent proposal review, at the pinned overrides' current periods.
const periods = Object.fromEntries(Object.entries(pinnedPeriods).map(([t, [period]]) => [t, period]));

/** A specialist evaluated on its saved figures at a chosen close: its headline and its failed output checks, as
 * scripts/refresh/reconcileSpecialist.ts names them for the coverage comparison. */
async function specialistAt(ticker: string, price?: number) {
  const loaded = await loadCompany(ticker, saved, { holds: false });
  if (!loaded.ok || loaded.kind === "operating") throw new Error(ticker + " is not a saved specialist");
  const { company, quote, defaults, context } = loaded.data;
  const at = price === undefined ? quote! : { ...quote!, price };
  const spec = specFor(loaded.kind);
  const results = spec.evaluate(company, at, defaults.settings, context);
  const headline = spec.headline(results);
  const warnings = spec.outputChecks(results, at).filter((g) => !g.ok).map((g) => "specialist:" + g.id);
  return { ticker, kind: loaded.kind, value: headline.perShare!, method: headline.method, price: at.price, warnings };
}
/** The saved specialist with its close set so its value is `ratio` times the price. */
async function atRatio(ticker: string, ratio: number) {
  const { value } = await specialistAt(ticker);
  expect(value, ticker + " has a positive value on this release").toBeGreaterThan(0);
  const side = await specialistAt(ticker, value / ratio);
  // Its own close does not move its value: only the check against the price changes.
  expect(side.value).toBeCloseTo(value, 9);
  return side;
}

type Side = Awaited<ReturnType<typeof specialistAt>>;
/** The staged comparison of one issuer from one release to the next, as stageData builds it. */
function stage(before: Side, after: Side) {
  const row = (s: Side) => ({ ticker: s.ticker, value: s.value, method: s.method, price: s.price, state: s.warnings.length ? "review" as const : "open" as const });
  const company = (s: Side) => ({ ticker: s.ticker, warnings: s.warnings, unavailable: [], calculations: {} });
  // The specialist value does not move with its own price: every group but quotes contributes nothing.
  const moves = compare([row(before)], [row(after)], ["quotes, actions and filings", "rates", "betas", "minority claims"].map((group) => ({ group, rows: [row(after)] })));
  return { moves, coverageChanges: compareCoverage([company(before)], [company(after)], {}, {}) };
}
const gaps = (staged: ReturnType<typeof stage>) =>
  proposalReview({ rows: staged.moves, coverageChanges: staged.coverageChanges, withheld: [], holds: [] }, periods, "id", []).review!.gaps;

describe("a specialist's value against its price (D4), on the Dec 11, 2026 release, pinned", () => {
  // Progressive: 115.28 by excess return on book against a 223.23 close. Robinhood: 33.25 on peers' P/E against 67.13.
  const side = (ticker: string, value: number, price: number, method: string): Side =>
    ({ ticker, kind: ticker === "PGR" ? "insurer" : "bank", value, method, price, warnings: value / price < 0.5 ? ["specialist:valueToPrice"] : [] });
  const pgr = (price: number) => side("PGR", 115.28313471, price, "excess return on book value");
  const hood = (price: number) => side("HOOD", 33.25217547, price, "P/E against peers");

  it("Progressive falling from 0.516x to 0.49x is a new failed check that holds nothing", () => {
    expect(pgr(223.23).warnings).toEqual([]);
    const staged = stage(pgr(223.23), pgr(115.28313471 / 0.49));
    expect(staged.coverageChanges).toEqual([{ ticker: "PGR", field: "gate", before: null, after: "specialist:valueToPrice", reason: "new failed check", blocking: true }]);
    expect(explainChanges(staged, [])).toEqual([]);
    expect(gaps(staged)).toEqual([]);
  });

  it("Robinhood at 0.495x recovering past 0.5x and relapsing holds nothing", () => {
    const [published, recovered, relapsed] = [hood(67.13), hood(33.25217547 / 0.51), hood(33.25217547 / 0.49)];
    expect(published.warnings).toEqual(["specialist:valueToPrice"]);
    expect(stage(published, recovered).coverageChanges).toMatchObject([{ reason: "resolved check", blocking: false }]);
    expect(stage(recovered, relapsed).coverageChanges).toMatchObject([{ reason: "new failed check", blocking: true }]);
    for (const staged of [stage(published, recovered), stage(recovered, relapsed)]) {
      expect(explainChanges(staged, [])).toEqual([]);
      expect(gaps(staged)).toEqual([]);
    }
  });
});

describe("a specialist's value against its price (D4), on the release checked out", () => {
  it("fails the 0.5x check on the saved insurer and bank at 0.49x and passes it at 0.51x, holding nothing", async () => {
    for (const [ticker, kind] of [["PGR", "insurer"], ["HOOD", "bank"]] as const) {
      const [above, below] = [await atRatio(ticker, 0.51), await atRatio(ticker, 0.49)];
      expect(above.kind).toBe(kind);
      expect(above.warnings).not.toContain("specialist:valueToPrice");
      expect(below.warnings).toContain("specialist:valueToPrice");
      expect(stage(above, below).coverageChanges).toEqual([{ ticker, field: "gate", before: null, after: "specialist:valueToPrice", reason: "new failed check", blocking: true }]);
      expect(stage(below, above).coverageChanges).toMatchObject([{ reason: "resolved check", blocking: false }]);
      for (const staged of [stage(above, below), stage(below, above)]) {
        expect(explainChanges(staged, []), ticker).toEqual([]);
        expect(gaps(staged), ticker).toEqual([]);
      }
    }
  });

  it("still holds a headline that is lost, any other failed check, and a check without a quote on both sides", async () => {
    expect(PRICE_CHECKS).toEqual(["output:dcfToPrice", "specialist:valueToPrice"]);
    const staged = stage(await atRatio("PGR", 0.51), await atRatio("PGR", 0.49));
    const gate = staged.coverageChanges[0]!;
    expect(explainChanges({ ...staged, coverageChanges: [{ ...gate, after: "specialist:book" }] }, [])).toEqual(["PGR gate new failed check"]);
    const [move] = staged.moves;
    for (const lost of [{ ...move!, after: null }, { ...move!, before: null }, { ...move!, quote: null }])
      expect(explainChanges({ moves: [lost], coverageChanges: [gate] }, [])).toContain("PGR gate new failed check");
    // Another issuer's valued move does not excuse it.
    expect(explainChanges({ moves: [{ ...move!, ticker: "HOOD" }], coverageChanges: [gate] }, [])).toEqual(["PGR gate new failed check"]);
  });
});

describe("the beta limit on a headline far below the price", () => {
  // Freeport-McMoRan on the saved Dec 11 release: a $3.13 DCF headline against a $51.04 close.
  const before = 3.13135761324, close = 51.04;
  const move = (betas: number, priorPrice: number | null = close) => ({
    ticker: "FCX", before, after: before + betas, change: betas / before, quote: 0, priorPrice, reasons: [] as string[],
    contributions: { "quotes, actions and filings": 0, rates: 0, betas, "minority claims": 0, residual: 0 },
  });
  const held = (betas: number) => "FCX beta contribution over 10% (" + before + " -> " + (before + betas) + ") betas " + betas;

  it("is measured against a tenth of the prior close when that is larger than the headline", () => {
    expect([BETA_LIMIT, BETA_PRICE_FLOOR]).toEqual([0.1, 0.1]);
    // Independently: max(3.1314, 0.1 x 51.04 = 5.104) x 10% = 0.5104 a share, against 0.3131 on the headline alone.
    expect(betaLimit({ before, priorPrice: close })).toBeCloseTo(0.5104, 10);
    expect(betaLimit({ before, priorPrice: null })).toBeCloseTo(0.31313576, 8);
    // A 40-cent beta step held Freeport before; it no longer does. Above 51 cents it still holds, in both reviews.
    for (const betas of [0.4, -0.4, 0.51])
      expect(explainChanges({ moves: [move(betas)], coverageChanges: [] }, []), String(betas)).not.toContain(held(betas));
    expect(explainChanges({ moves: [move(0.52)], coverageChanges: [] }, [])).toContain(held(0.52));
    const gaps = (betas: number) => proposalReview({ rows: [move(betas)], coverageChanges: [], withheld: [], holds: [] }, periods, "id", []).review!.gaps;
    expect(gaps(0.4)).not.toContain("FCX beta contribution over 10% of prior valuation");
    expect(gaps(0.52)).toContain("FCX beta contribution over 10% of prior valuation");
  });

  it("keeps the headline alone without a finite, positive prior close, and above a tenth of the price", () => {
    for (const priorPrice of [null, 0, -51.04, Number.NaN, Number.POSITIVE_INFINITY])
      expect(explainChanges({ moves: [move(0.4, priorPrice)], coverageChanges: [] }, []), String(priorPrice)).toContain(held(0.4));
    // A move recorded without a close (older evidence) is measured as before.
    const legacy: Omit<ReturnType<typeof move>, "priorPrice"> & { priorPrice?: number | null } = move(0.4);
    delete legacy.priorPrice;
    expect(explainChanges({ moves: [legacy], coverageChanges: [] }, [])).toContain(held(0.4));
    // RTX: a $114.45 headline against a close well under ten times it keeps 10% of the headline, 11.445.
    expect(betaLimit({ before: 114.45, priorPrice: 180 })).toBeCloseTo(11.445, 10);
    expect(betaLimit({ before: -114.45, priorPrice: 180 })).toBeCloseTo(11.445, 10);
  });
});

describe("Freeport's beta step through the staged comparison, pinned to the Dec 11, 2026 release", () => {
  // Its starting beta 1.27328 -> 1.25328 (1.6%, under the 10% beta move) takes the DCF headline from $3.13136 to
  // $3.52321 against a $51.04 close: a 12.5% move on the headline, all of it the beta step, 7.7% of a tenth of the close.
  const [from, to, close] = [3.13135761324, 3.52321, 51.04];
  const groups = ["quotes, actions and filings", "rates", "betas", "minority claims"];
  /** The collector's comparison: the published row, the candidate, and each input group's step in turn. */
  function staged(after: number, priorPrice = close, price = priorPrice) {
    const row = (value: number, at: number) => ({ ticker: "FCX", value, method: "DCF", price: at, state: "open" as const });
    const steps = [from, from, after, after].map((value, i) => ({ group: groups[i]!, rows: [row(value, price)] }));
    return { moves: compare([row(from, priorPrice)], [row(after, price)], steps), coverageChanges: [] };
  }
  const review = (stage: ReturnType<typeof staged>) =>
    proposalReview({ rows: stage.moves, coverageChanges: stage.coverageChanges, withheld: [], holds: explainChanges(stage, []) }, periods, "id", []);

  it("measures the headline move on the same base as the beta step", () => {
    expect([HEADLINE_MOVE, PRICE_FLOOR]).toEqual([0.1, 0.1]);
    expect(moveBase({ before: from, priorPrice: close })).toBeCloseTo(5.104, 10);
    expect(betaLimit({ before: from, priorPrice: close })).toBeCloseTo(HEADLINE_MOVE * moveBase({ before: from, priorPrice: close }), 12);
  });

  it("holds neither in the collector nor in the proposal review", () => {
    const stage = staged(to);
    const [move] = stage.moves;
    expect(move!.contributions.betas).toBeCloseTo(0.39185238676, 10);
    expect(move!.change).toBeCloseTo(0.12514, 5);
    expect(move!.reasons).toEqual([]);
    expect(explainChanges(stage, [])).toEqual([]);
    const { review: result, findings } = review(stage);
    expect(result!.gaps).toEqual([]);
    expect(findings.filter((f) => f.security === "FCX")).toEqual([]);
  });

  it("still holds the same step on a headline at a tenth of its price or more, and a larger step", () => {
    // At a $30 close the base is the headline: 12.5% is a move over 10%, and the beta step over $0.31 holds it.
    const near = staged(to, 30);
    expect(near.moves[0]!.reasons).toEqual(["headline move over 10%"]);
    expect(explainChanges(near, [])).toEqual([
      "FCX beta contribution over 10% (3.13135761324 -> 3.52321) betas " + near.moves[0]!.contributions.betas,
      "FCX headline move over 10% (3.13135761324 -> 3.52321) betas " + near.moves[0]!.contributions.betas,
    ]);
    expect(review(near).review!.gaps).toContain("FCX beta contribution over 10% of prior valuation");
    // At $51.04, a 52-cent step clears the $0.5104 base on both rules.
    const large = staged(from + 0.52);
    expect(large.moves[0]!.reasons).toEqual(["headline move over 10%"]);
    expect(explainChanges(large, [])).toHaveLength(2);
    expect(review(large).review!.gaps).toContain("FCX beta contribution over 10% of prior valuation");
  });

  it("keeps a price move, a method change and a missing prior close on the headline alone", () => {
    // A 12% drop in the close is its own reason, which never holds; the headline is then measured on the old close.
    expect(staged(to, close, close * 0.88).moves[0]!.reasons).toEqual(["price move over 10%"]);
    const noClose = compare([{ ticker: "FCX", value: from, method: "DCF", price: null, state: "open" }],
      [{ ticker: "FCX", value: to, method: "DCF", price: close, state: "open" }]);
    expect(noClose[0]!.reasons).toEqual(["headline move over 10%"]);
  });
});

