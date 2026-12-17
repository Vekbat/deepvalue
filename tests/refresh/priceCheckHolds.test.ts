import { describe, expect, it, vi } from "vitest";
import { resolveDataSources } from "@/data/sources";
import { specFor } from "@/workspace/kinds";
import { BETA_LIMIT, BETA_PRICE_FLOOR, betaLimit, explainChanges, PRICE_CHECKS } from "../../scripts/refresh/liveStage";
import { compare, compareCoverage } from "../../scripts/refresh/moves";
import { pinnedPeriods } from "../../scripts/refresh/overrideGuards";
import { proposalReview } from "../../scripts/refresh/proposalReview";

vi.mock("server-only", () => ({}));
const { loadCompany } = await import("@/workspace/load");

/**
 * P5 (plan of Dec 16, 2026; decision D4): a specialist's value against its price fails on the quote alone, so it is
 * shown and audited but never holds the release, as the operating DCF's check against the price already did not.
 * Reproduced on the saved Dec 11 close: Progressive at 0.516x and Robinhood at 0.495x against the 0.5x floor.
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

type Side = Awaited<ReturnType<typeof specialistAt>>;
/** The staged comparison of one issuer from one release to the next, as stageData builds it. */
function stage(before: Side, after: Side) {
  const row = (s: Side) => ({ ticker: s.ticker, value: s.value, method: s.method, price: s.price, state: s.warnings.length ? "review" as const : "open" as const });
  const company = (s: Side) => ({ ticker: s.ticker, warnings: s.warnings, unavailable: [], calculations: {} });
  // The specialist value does not move with its own price: every group but quotes contributes nothing.
  const moves = compare([row(before)], [row(after)], ["quotes, actions and filings", "rates", "betas", "minority claims"].map((group) => ({ group, rows: [row(after)] })));
  return { moves, coverageChanges: compareCoverage([company(before)], [company(after)], {}, {}) };
}

describe("a specialist's value against its price (D4)", () => {
  it("Progressive at 0.49x is a new failed check, shown, that holds nothing", async () => {
    const published = await specialistAt("PGR");
    expect(published.kind).toBe("insurer");
    // The saved release: 115.28 against a 223.23 close, 0.516x, inside the 0.5x floor.
    expect(published.value / published.price).toBeCloseTo(0.5164, 4);
    expect(published.warnings).not.toContain("specialist:valueToPrice");
    const next = await specialistAt("PGR", published.value / 0.49);
    expect(next.value).toBeCloseTo(published.value, 9);
    expect(next.warnings).toContain("specialist:valueToPrice");
    const staged = stage(published, next);
    expect(staged.coverageChanges).toEqual([{ ticker: "PGR", field: "gate", before: null, after: "specialist:valueToPrice", reason: "new failed check", blocking: true }]);
    expect(explainChanges(staged, [])).toEqual([]);
    expect(proposalReview({ rows: staged.moves, coverageChanges: staged.coverageChanges, withheld: [], holds: [] }, periods, "id", []).review!.gaps).toEqual([]);
  });

  it("Robinhood crossing 0.5x either way holds nothing", async () => {
    const published = await specialistAt("HOOD");
    expect(published.kind).toBe("bank");
    expect(published.value / published.price).toBeCloseTo(0.4953, 4);
    expect(published.warnings).toContain("specialist:valueToPrice");
    const recovered = await specialistAt("HOOD", published.value / 0.51);
    expect(recovered.warnings).not.toContain("specialist:valueToPrice");
    const relapsed = await specialistAt("HOOD", published.value / 0.49);
    expect(relapsed.warnings).toContain("specialist:valueToPrice");
    // Recovery resolves the check (never blocking); the relapse a week later is a new failed check.
    expect(stage(published, recovered).coverageChanges).toMatchObject([{ reason: "resolved check", blocking: false }]);
    expect(explainChanges(stage(published, recovered), [])).toEqual([]);
    expect(stage(recovered, relapsed).coverageChanges).toMatchObject([{ reason: "new failed check", blocking: true }]);
    expect(explainChanges(stage(recovered, relapsed), [])).toEqual([]);
  });

  it("still holds a headline that is lost, any other failed check, and a check without a quote on both sides", async () => {
    expect(PRICE_CHECKS).toEqual(["output:dcfToPrice", "specialist:valueToPrice"]);
    const published = await specialistAt("PGR");
    const next = await specialistAt("PGR", published.value / 0.49);
    const staged = stage(published, next);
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
