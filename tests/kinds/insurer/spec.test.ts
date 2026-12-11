// The insurer spec's behaviour beyond the PGR golden: families and the method each is valued with, a life insurer on
// book excluding AOCI with equity to assets, Ameriprise on P/E, Loews' note, the comparables and the P/B-on-ROE line,
// precedents, the last-twelve-months path, and a member with no peers, beta, price or lines yet. Peer figures, deals,
// separate account assets and the last twelve months here are made up for the test and say so; the life insurer is
// Progressive's lines under another ticker, so its figures are PGR's.

import { describe, expect, it } from "vitest";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { KindDeal } from "@/data/precedents/kinds";
import type { MarketQuote } from "@/data/providers/types";
import type { SectorStatement } from "@/data/sector";
import {
  capitalBasisFor,
  dealFamilyFor,
  dealsCounted,
  equityBasisFor,
  headlineMethodFor,
  insurerFamily,
  insurerSpec,
  returnRangeCheck,
  type InsurerDeal,
  type InsurerDealFamily,
} from "@/workspace/kinds/insurer";
import type { KindContext, KindPeerFigures } from "@/workspace/kinds/types";
import { PGR_YEARS, commonEquity, pgrCompany } from "./engineFixture";

const M = 1e6;
const quote: MarketQuote = { ticker: "PGR", price: 240, marketCap: null, yearLow: 200, yearHigh: 290, asOf: "2026-12-10", source: "Illustrative" };
const bare = (ticker = "PGR", group: string | null = "Property & Casualty Insurance"): KindContext => ({
  ticker,
  group,
  deals: [],
  reference: { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423, peerBeta: null, peerBetaBasis: "Fewer than three peers have a measured beta: the market's 1.0 stands in", peers: [], peerFigures: {} },
});

/** Made-up peers on the line P/B = 0.4 + 8 × ROE (and the same ex-AOCI), give or take, with P/E and yields. */
const PEERS: KindPeerFigures[] = [
  ["AAA", 0.08, 1.05, 11],
  ["BBB", 0.12, 1.4, 12],
  ["CCC", 0.15, 1.65, 13],
  ["DDD", 0.18, 1.85, 14],
  ["EEE", 0.22, 2.2, 15],
].map(([ticker, roe, pb, pe]) => ({
  ticker: ticker as string,
  name: `Peer ${ticker}`,
  kind: "insurer",
  price: 50,
  priceAsOf: "2026-12-10",
  figures: { roe: roe as number, priceToBook: pb as number, roeExAoci: (roe as number) * 0.9, priceToBookExAoci: (pb as number) * 0.9, priceEarnings: pe as number, dividendYield: 0.02 },
}));
const withPeers = (context: KindContext): KindContext => ({ ...context, reference: { ...context.reference, peerBeta: 0.8, peers: PEERS.map((p) => p.ticker), peerFigures: Object.fromEntries(PEERS.map((p) => [p.ticker, p])) } });

const run = (company: CompanyFinancials, q: MarketQuote | null, context: KindContext) => {
  const defaults = insurerSpec.defaults(company, q, context);
  return { defaults, results: insurerSpec.evaluate(company, q, defaults.settings, context) };
};

/** PGR's lines with made-up separate account assets of $20bn at every year end, to stand in for a life insurer's. */
const withSeparateAccounts = (): CompanyFinancials => {
  const company = pgrCompany();
  const block = company.sector!;
  if (block.kind !== "insurer") throw new Error("insurer");
  for (const s of block.annual) s.separateAccountAssets = { value: 20_000 * M, source: { kind: "derived", formula: "Made up for the test" } };
  return company;
};

describe("families and the method each is valued with", () => {
  it("follows the runbook's families, then the GICS sub-industry", () => {
    expect(["PGR", "EG", "AIG", "L", "MET", "AMP"].map((t) => insurerFamily(t, null))).toEqual(["pc", "reinsurer", "multiLine", "multiLine", "life", "amp"]);
    expect(insurerFamily("NEWL", "Life & Health Insurance")).toBe("life");
    expect(insurerFamily("NEWR", "Reinsurance")).toBe("reinsurer");
    expect(insurerFamily("NEWX", null)).toBe("pc");
  });

  it("values P&C, reinsurers and multi-line on book with premiums to equity; life and AMP on book ex-AOCI with equity to assets", () => {
    expect((["pc", "reinsurer", "multiLine", "life", "amp"] as const).map((f) => [equityBasisFor(f), capitalBasisFor(f), headlineMethodFor(f)])).toEqual([
      ["book", "premiumsToEquity", "excessReturn"],
      ["book", "premiumsToEquity", "excessReturn"],
      ["book", "premiumsToEquity", "excessReturn"],
      ["bookExAoci", "equityToAssets", "excessReturn"],
      ["bookExAoci", "equityToAssets", "priceEarnings"],
    ]);
  });

  it("keeps Loews an insurer, with a note, and notes that multi-line insurers are valued as P&C", () => {
    const { defaults } = run(pgrCompany(), quote, bare("L", "Multi-line Insurance"));
    expect(defaults.settings.family).toBe("multiLine");
    expect(defaults.fieldNotes!.family).toContain("Loews is valued as an insurer");
    expect(defaults.fieldNotes!.equityBasis).toContain("valued as property and casualty insurers");
    expect(run(pgrCompany(), quote, bare("AIG", "Multi-line Insurance")).defaults.fieldNotes!.family).toBeUndefined();
  });
});

describe("a life insurer: book excluding AOCI, equity to assets net of separate accounts", () => {
  const company = withSeparateAccounts();
  const { defaults, results } = run(company, quote, bare("MET", "Life & Health Insurance"));
  const s = defaults.settings;

  it("starts from the average of the latest return and the five-year median on average book excluding AOCI, as banks do (K10 round 1, decision 2)", () => {
    const ex = [17_697, 18_199.1, 21_398.9, 27_014, 30_220];
    const ni = [3_324, 694.6, 3_864.8, 8_463, 11_308];
    const returns = ni.map((n, i) => (i === 0 ? n / ex[0]! : n / ((ex[i - 1]! + ex[i]!) / 2)));
    const sorted = [...returns].sort((a, b) => a - b);
    expect(s.equityBasis).toBe("bookExAoci");
    // No quarter after FY2025 in the fixture: the latest is FY2025's 41.3%, the median 2023's 19.8%.
    expect(results.starting!.method).toBe("average");
    expect(results.starting!.median).toBeCloseTo(sorted[2]!, 9);
    expect(results.starting!.latest).toBeCloseTo(returns[4]!, 9);
    expect(s.startingReturn).toBeCloseTo((sorted[2]! + returns[4]!) / 2, 9);
    expect(defaults.fieldNotes!.startingReturn).toContain("the average of FY 2025's (no quarter is filed after it)");
    expect(defaults.fieldNotes!.startingReturn).toContain("as for banks");
    // Multi-line and Ameriprise keep the median alone.
    expect(run(company, quote, bare("AIG", "Multi-line Insurance")).results.starting!.method).toBe("median");
    expect(run(company, quote, bare("AMP", "Asset Management & Custody Banks")).results.starting!.method).toBe("median");
    expect(results.equity).toBeCloseTo(30_220 * M, 0);
    expect(defaults.fieldNotes!.equityBasis).toContain("book excluding AOCI");
    expect(defaults.fieldNotes!.startingReturn).toContain("ROE excluding AOCI");
  });

  it("holds equity to assets at its five-year median, on total assets less separate account assets", () => {
    const assets = [71_132.3, 75_465, 88_691, 105_745, 123_039];
    const ex = [17_697, 18_199.1, 21_398.9, 27_014, 30_220];
    const ratios = ex.map((e, i) => e / (assets[i]! - 20_000));
    const median = [...ratios].sort((a, b) => a - b)[2]!;
    expect(s.capitalBasis).toBe("equityToAssets");
    expect(s.capitalTarget).toBeCloseTo(median, 9);
    const position = results.capital.position!;
    expect(position.base).toBeCloseTo((123_039 - 20_000) * M, 0);
    expect(position.required).toBeCloseTo(median * (123_039 - 20_000) * M, 0);
    expect(position.excess).toBeCloseTo(30_220 * M - median * (123_039 - 20_000) * M, 0);
    expect(defaults.fieldNotes!.capitalTarget).toContain("separate account assets");
  });

  it("shows the underwriting ratios for reference only, and does not check a combined ratio", () => {
    expect(results.underwriting.combinedRatioApplies).toBe(false);
    expect(results.underwriting.note).toContain("not the measure");
    expect(results.underwriting.years).toHaveLength(5);
    expect(insurerSpec.outputChecks(results, quote).map((c) => c.id)).not.toContain("combinedRatio");
    expect(insurerSpec.memoFacts(results, company, quote).some((f) => f.label.startsWith("Combined ratio"))).toBe(false);
    expect(results.headline.method).toBe("excess return on book value excluding AOCI");
  });

  it("gives the filing check no combined ratio for a life insurer or Ameriprise, even from lines that would make one", () => {
    const figure = insurerSpec.filingCheckFigures.find((f) => f.id === "combinedRatio")!;
    // PGR's own lines give its tagged 87.4%; the same lines under a life insurer's or Ameriprise's ticker give none.
    expect(figure.read(pgrCompany())?.value).toBe(0.874);
    for (const ticker of ["AFL", "GL", "MET", "PFG", "PRU", "AMP"]) {
      const company = pgrCompany();
      company.identity = { ...company.identity, ticker };
      expect(figure.read(company), ticker).toBeNull();
    }
    // And none where the data carries the mapping's note, whatever the ticker.
    const noted = pgrCompany();
    noted.warnings = [...noted.warnings, { code: "insurer-no-combined-ratio", severity: "info", message: "A life insurer's benefits ..." }];
    expect(figure.read(noted)).toBeNull();
  });

  it("reads P/B ex-AOCI against ROE ex-AOCI across the peers", () => {
    const peered = run(company, quote, withPeers(bare("MET", "Life & Health Insurance"))).results;
    const line = peered.comps.pbOnRoe!;
    expect(line.basis).toBe("bookExAoci");
    expect(line.fit.points.map((p) => p.x)).toEqual(PEERS.map((p) => expect.closeTo(p.figures.roeExAoci!, 12)));
    expect(line.x).toBeCloseTo(peered.figures!.roeExAoci.returnOnBook!, 12);
    expect(line.perShare!.mid).toBeCloseTo(line.fitted * (30_220 / 586), 9);
    expect(insurerSpec.footballRows(peered, withPeers(bare("MET")), quote).find((r) => r.id === "pbOnRoe")!.label).toBe("P/B ex-AOCI against ROE ex-AOCI");
  });
});

describe("Ameriprise leads with P/E against its peers", () => {
  it("values on the peers' P/E quartiles, and falls back to the excess return without peers", () => {
    const eps = 11_308 / 588.1;
    const { defaults, results } = run(pgrCompany(), quote, withPeers(bare("AMP", "Asset Management & Custody Banks")));
    expect(defaults.settings.headline).toBe("priceEarnings");
    expect(results.headline).toMatchObject({ method: "P/E against peers", fellBack: null });
    expect(results.headline.perShare).toBeCloseTo(13 * eps, 9);
    expect([results.headline.low, results.headline.high].map((x) => x! / eps)).toEqual([12, 14].map((x) => expect.closeTo(x, 9)));
    expect(defaults.fieldNotes!.headline).toContain("asset management and advice fees");
    expect(insurerSpec.memoFacts(results, pgrCompany(), quote).some((f) => f.label === "Excess return on book value excluding AOCI")).toBe(true);
    const alone = run(pgrCompany(), quote, bare("AMP", null)).results;
    expect(alone.headline.method).toBe("excess return on book value excluding AOCI");
    expect(alone.headline.fellBack).toContain("Too few peers");
  });
});

describe("comparables", () => {
  const context = withPeers(bare());
  const { results } = run(pgrCompany(), quote, context);

  it("fits P/B on ROE through the peers and reads PGR's ROE on it", () => {
    const line = results.comps.pbOnRoe!;
    expect(line.basis).toBe("book");
    expect(line.fit.points).toHaveLength(5);
    expect(line.x).toBeCloseTo(results.figures!.roe.returnOnBook!, 12);
    expect(line.fitted).toBeCloseTo(line.fit.intercept + line.fit.slope * line.x, 12);
    expect(line.perShare!.mid).toBeCloseTo(line.fitted * (30_323 / 586), 9);
    expect(line.actual).toBeCloseTo(240 / (30_323 / 586), 10);
    expect(results.comps.dividendYield).toEqual({ median: 0.02, count: 5 });
    expect(results.comps.priceToBook!.mid).toBeCloseTo(1.65 * (30_323 / 586), 9);
    expect(results.comps.priceToBookExAoci!.mid).toBeCloseTo(1.65 * 0.9 * (30_220 / 586), 9);
  });

  it("draws the line and P/E as comparables bars beside the excess return", () => {
    const rows = insurerSpec.footballRows(results, context, quote);
    expect(rows.map((r) => [r.id, r.method])).toEqual([
      ["market", "market"],
      ["excessReturn", "dcf"],
      ["pbOnRoe", "comps"],
      ["priceEarnings", "comps"],
    ]);
    for (const row of rows) expect(row.low).toBeLessThanOrEqual(row.high);
  });

  it("falls back to the P/B quartiles where the line falls with the return", () => {
    const falling = PEERS.map((p, i) => ({ ...p, figures: { ...p.figures, priceToBook: 2.4 - 0.3 * i } }));
    const ctx = { ...context, reference: { ...context.reference, peerFigures: Object.fromEntries(falling.map((p) => [p.ticker, p])) } };
    const r = insurerSpec.evaluate(pgrCompany(), quote, run(pgrCompany(), quote, ctx).defaults.settings, ctx);
    expect(r.comps.pbOnRoe).toBeNull();
    expect(insurerSpec.footballRows(r, ctx, quote).map((row) => row.id)).toContain("priceToBook");
  });

  it("leaves the company itself out of its own peers", () => {
    const self: KindPeerFigures = { ...PEERS[0]!, ticker: "PGR", figures: { roe: 0.5, priceToBook: 9 } };
    const ctx = { ...context, reference: { ...context.reference, peerFigures: { ...context.reference.peerFigures, PGR: self } } };
    expect(insurerSpec.evaluate(pgrCompany(), quote, run(pgrCompany(), quote, ctx).defaults.settings, ctx).comps.peers.map((p) => p.ticker)).not.toContain("PGR");
  });

  it("gives a company's own figures as a peer, and the first page's", () => {
    const own = insurerSpec.peerFigures(pgrCompany(), 240);
    expect(Object.keys(own).sort()).toEqual(["dividendYield", "priceEarnings", "priceToBook", "priceToBookExAoci", "roe", "roeExAoci"]);
    expect(insurerSpec.compsMultiples.map((m) => m.id)).toEqual(["priceToBook", "priceToBookExAoci", "priceEarnings", "dividendYield"]);
    expect(insurerSpec.peerFigures(pgrCompany(), null).priceToBook).toBeNull();
    const share = insurerSpec.shareFigures(pgrCompany(), results, quote);
    expect(share.priceToBook).toBeCloseTo(240 / (30_323 / 586), 10);
    expect(share.returnOnEquity).toBeCloseTo(results.figures!.roe.returnOnBook!, 12);
  });
});

describe("precedents", () => {
  const deal = (id: string, pb: number, pe: number, kind: KindDeal["kind"] = "insurer", family: InsurerDealFamily = "pc", year = 2025): InsurerDeal => ({
    id,
    kind,
    target: `Target ${id}`,
    acquirer: "Acquirer",
    announced: `${year}-01-01`,
    filing: { cik: "0", accession: "0", form: "DEFM14A", filed: `${year}-02-01`, url: "https://www.sec.gov/" },
    equityValue: 1e9,
    multiples: { priceToBook: pb, priceEarnings: pe },
    quotes: [],
    family,
  });
  const exAoci = (id: string, pb: number, ex: number, pe: number, family: InsurerDealFamily = "pc", year = 2025): InsurerDeal => ({
    ...deal(id, pb, pe, "insurer", family, year),
    multiples: { priceToBook: pb, priceToBookExAoci: ex, priceEarnings: pe },
  });

  it("applies the quartiles of the insurer's own line's deals to its book and earnings, the P/E always as indicative", () => {
    const context = { ...bare(), deals: [deal("a", 1.4, 12), deal("b", 1.6, 14), deal("c", 1.8, 16), deal("d", 9, 99, "bank"), deal("e", 0.5, 30, "insurer", "life")] };
    const { results } = run(pgrCompany(), quote, context);
    expect(results.precedents.family).toBe("pc");
    expect(results.precedents.deals).toBe(3);
    expect(results.precedents.priceToBook!.mid).toBeCloseTo(1.6 * (30_323 / 586), 9);
    expect(results.precedents.priceToBook!.few).toBe(false);
    const rows = insurerSpec.footballRows(results, context, quote).filter((r) => r.method === "precedents");
    expect(rows.map((r) => [r.id, r.basis, r.illustrative ?? false])).toEqual([
      ["dealPriceToBook", "Lower to upper quartile of 3 property and casualty deals, 2025", false],
      ["dealPriceEarnings", "Indicative: lower to upper quartile of 3 property and casualty deals, 2025, mostly on forward operating or adjusted earnings, applied to trailing GAAP earnings", true],
    ]);
  });

  it("draws a range of fewer than three deals of the line as indicative, and says why", () => {
    const two = run(pgrCompany(), quote, { ...bare(), deals: [deal("a", 1.4, 12, "insurer", "pc", 2018), deal("b", 1.6, 14), exAoci("c", 2, 2, 20, "life")] });
    expect(two.results.precedents.priceToBook).toMatchObject({ few: true, from: 2018, to: 2025 });
    const rows = insurerSpec.footballRows(two.results, bare(), quote).filter((r) => r.method === "precedents");
    expect(rows.map((r) => [r.id, r.basis, r.illustrative])).toEqual([
      ["dealPriceToBook", "Indicative: only 2 property and casualty deals, 2018 to 2025; fewer than 3 deals of the line state it", true],
      ["dealPriceEarnings", "Indicative: 2 property and casualty deals, 2018 to 2025, mostly on forward operating or adjusted earnings, applied to trailing GAAP earnings", true],
    ]);
    expect(dealsCounted({ statistics: { count: 1 } as never, from: 2015, to: 2015 }, "life")).toBe("1 life insurer deal, 2015");
  });

  it("reads a life insurer's deals from life deals alone, on book excluding AOCI, with the span of the deals that state it", () => {
    const context = {
      ...bare(),
      deals: [exAoci("a", 1.4, 1.5, 12, "life", 2015), exAoci("b", 1.6, 1.7, 14, "life", 2015), exAoci("c", 1.8, 1.9, 16, "life", 2018), deal("d", 1.2, 10, "insurer", "life", 2026), exAoci("e", 2, 2, 20, "pc")],
    };
    const company = pgrCompany();
    const defaults = insurerSpec.defaults(company, quote, context);
    const life = insurerSpec.evaluate(company, quote, { ...defaults.settings, family: "life", equityBasis: "bookExAoci" }, context);
    expect(life.precedents.family).toBe("life");
    expect(life.precedents.deals).toBe(4);
    expect(life.precedents.priceToBook!.statistics.count).toBe(4);
    expect(life.precedents.priceToBookExAoci).toMatchObject({ from: 2015, to: 2018, few: false });
    expect(life.precedents.priceToBookExAoci!.mid).toBeCloseTo(1.7 * life.figures!.bookExAociPerShare!, 9);
    const rows = insurerSpec.footballRows(life, context, quote).filter((r) => r.method === "precedents");
    expect(rows.map((r) => [r.id, r.label])).toEqual([
      ["dealPriceToBookExAoci", "Deal P / B ex-AOCI"],
      ["dealPriceEarnings", "Deal P / E"],
    ]);
    expect(rows[0]!.basis).toBe("Lower to upper quartile of 3 life insurer deals, 2015 to 2018");
    expect(dealFamilyFor("amp")).toBe("life");
    expect(["pc", "reinsurer", "multiLine"].map((f) => dealFamilyFor(f as never))).toEqual(["pc", "pc", "pc"]);
  });
});

describe("a member as it opens before K3: no peers, no beta, no price", () => {
  it("defaults on the market's beta of 1.0 and values without a quote", () => {
    const { defaults, results } = run(pgrCompany(), null, bare());
    expect(defaults.settings.costOfEquity).toBeCloseTo(0.0501 + 0.0423, 12);
    expect(defaults.fieldNotes!.costOfEquity).toContain("the market's 1.0 stands in");
    expect(results.excessReturn.ok).toBe(true);
    expect(results.price).toBeNull();
    expect(results.impliedReturn).toBeNull();
    expect(results.capital.payout!.shareOfMarketValue).toBeNull();
    expect(insurerSpec.footballRows(results, bare(), null).map((r) => r.id)).toEqual(["excessReturn"]);
    expect(insurerSpec.outputChecks(results, null).some((c) => c.id === "valueToPrice")).toBe(false);
    expect(insurerSpec.memoFacts(results, pgrCompany(), null).every((f) => f.group.length > 0)).toBe(true);
  });

  it("values on book as it stands where no premiums are filed, and says so", () => {
    const company = pgrCompany();
    const block = company.sector!;
    if (block.kind !== "insurer") throw new Error("insurer");
    for (const s of block.annual) s.premiumsEarned = null;
    const { defaults, results } = run(company, quote, bare());
    expect(defaults.settings.capitalTarget).toBeNull();
    expect(defaults.settings.addExcessCapital).toBe(false);
    expect(defaults.fieldNotes!.capitalTarget).toContain("No premiums to equity can be measured");
    expect(results.capital.position).toBeNull();
    expect(results.inputs!.book).toBe(30_323 * M);
    const checks = insurerSpec.outputChecks(results, quote);
    expect(checks.find((c) => c.id === "capital")!.ok).toBe(false);
    expect(checks.find((c) => c.id === "combinedRatio")).toMatchObject({ ok: false, message: expect.stringContaining("No combined ratio can be derived") });
  });

  it("says why when there are no insurer lines", () => {
    const company = { ...pgrCompany(), sector: undefined };
    const { results } = run(company, quote, bare());
    expect(results.excessReturn).toEqual({ ok: false, reason: "No book value is filed to value on." });
    expect(results.headline.perShare).toBeNull();
    expect(results.notes).toContain("The filings give no insurer lines: nothing can be valued.");
    expect(results.underwriting.years).toEqual([]);
  });

  it("flags a combined ratio more than a point from the one tagged, as 2024's is", () => {
    const company = pgrCompany();
    const block = company.sector!;
    if (block.kind !== "insurer") throw new Error("insurer");
    block.annual.pop();
    const { results } = run(company, quote, bare());
    const check = insurerSpec.outputChecks(results, quote).find((c) => c.id === "combinedRatio")!;
    expect(check.ok).toBe(false);
    expect(check.message).toBe("Whole-company combined ratio 90.3% (FY 2024), derived, differs from the 88.8% the company tags by 1.5 points: check the expense lines. The 10-K states its own for FY2025: underwriting operations 87.4%.");
  });
});

describe("the last twelve months", () => {
  // A made-up LTM to September 2026 on PGR's 2025 lines, with four made-up quarters to September 2025 a year earlier.
  const ltmCompany = (): CompanyFinancials => {
    const company = pgrCompany();
    const block = company.sector!;
    if (block.kind !== "insurer") throw new Error("insurer");
    const fy = block.annual.at(-1)!;
    const scaled = (value: SourcedValue | null, factor: number): SourcedValue | null => (value ? { ...value, value: value.value * factor } : null);
    const quarter = (date: string, period: "Q4" | "Q1" | "Q2" | "Q3", fiscalYear: number, premiums: number, equityFactor = 1): SectorStatement<"insurer"> => ({
      ...fy,
      date,
      period,
      fiscalYear,
      premiumsEarned: { value: premiums * M, source: { kind: "derived", formula: "Made up for the test" } },
      commonEquity: scaled(fy.commonEquity, equityFactor),
      investments: scaled(fy.investments, 0.95),
    });
    const quarterly = [quarter("2024-12-31", "Q4", 2024, 18_000), quarter("2025-03-31", "Q1", 2025, 19_000), quarter("2025-06-30", "Q2", 2025, 20_000), quarter("2025-09-30", "Q3", 2025, 21_000, 0.95)];
    const ltm: SectorStatement<"insurer"> = {
      ...fy,
      date: "2026-09-30",
      period: "LTM",
      fiscalYear: 2026,
      premiumsEarned: scaled(fy.premiumsEarned, 1.05),
      netIncomeToCommon: scaled(fy.netIncomeToCommon, 1.02),
      commonEquity: scaled(fy.commonEquity, 1.1),
      dividendsDeclaredPerShare: null,
    };
    return { ...company, sector: { ...block, quarterly, ltm } };
  };

  it("measures ROE over the last twelve months on the average of the latest equity and the equity a year before, beside the five-year median", () => {
    const { defaults, results } = run(ltmCompany(), quote, bare());
    const f = results.figures!;
    expect(f.latest).toEqual({ date: "2026-09-30", label: "LTM", isLtm: true });
    expect(f.roe.openingBook).toBeCloseTo(30_323 * M * 0.95, 0);
    expect(f.roe.returnOnBook).toBeCloseTo((11_308 * 1.02) / ((30_323 * 0.95 + 30_323 * 1.1) / 2), 12);
    // A P&C insurer starts from the twelve months' earnings with underwriting at the five-year median combined ratio, on
    // the twelve months' average book; the median of the fiscal years and the LTM as filed are beside it.
    const year = results.underwriting.latest!;
    const n = results.starting!.normalised!;
    expect(year.label).toBe("LTM");
    expect(n.earnings).toBeCloseTo(11_308 * 1.02 * M, 0);
    expect(n.averageBook).toBe(f.roe.averageBook);
    expect(n.premiumsEarned).toBe(year.premiumsEarned);
    expect(n.combinedRatio).toBe(year.combinedRatio);
    expect(n.medianCombinedRatio).toBe(results.underwriting.medianCombinedRatio);
    const normalised = (n.earnings + (year.combinedRatio! - results.underwriting.medianCombinedRatio!) * year.premiumsEarned! * 0.79) / f.roe.averageBook!;
    expect(results.starting!.value).toBeCloseTo(normalised, 12);
    expect(defaults.settings.startingReturn).toBeCloseTo(normalised, 12);
    expect(results.starting!.median).toBeCloseTo(3_864.8 / ((15_397.1 + 19_783.2) / 2), 12);
    expect(results.starting!.latest).toBe(f.roe.returnOnBook);
    expect(defaults.fieldNotes!.startingReturn).toContain("the last twelve months' earnings with underwriting at the 5-year median whole-company combined ratio (derived)");
    expect(defaults.fieldNotes!.startingReturn).toContain("and the last twelve months' 37.1% as filed");
    // The dividend falls back to the last fiscal year's where the twelve months' is not filed.
    expect(f.dividendsPerShare).toBe(13.9);
  });

  it("grows the twelve months' premiums against the four quarters a year earlier, and yields on the investments a year before", () => {
    const { results } = run(ltmCompany(), quote, bare());
    const ltm = results.underwriting.latest!;
    expect(ltm.label).toBe("LTM");
    expect(results.underwriting.years.at(-1)).toBe(ltm);
    expect(ltm.premiumsGrowth).toBeCloseTo((81_661 * 1.05) / 78_000 - 1, 12);
    expect(ltm.averageInvestments).toBeCloseTo(((97_373 * 0.95 + 97_373) / 2) * M, 0);
    // Capital on the twelve months' premiums and the latest equity.
    expect(results.capital.position!.base).toBeCloseTo(81_661 * 1.05 * M, 0);
    expect(results.equity).toBeCloseTo(30_323 * 1.1 * M, 0);
  });
});

describe("a business sold: discontinued operations (Allstate 2021, AIG 2024)", () => {
  /** PGR's lines with a made-up discontinued result in 2023 (the business still in the book) and in 2025 (the year it is sold). */
  const sold = (): CompanyFinancials => {
    const company = pgrCompany();
    const block = company.sector!;
    if (block.kind !== "insurer") throw new Error("insurer");
    const made = (value: number): SourcedValue => ({ value: value * M, source: { kind: "derived", formula: "Made up for the test" } });
    block.annual.find((s) => s.fiscalYear === 2023)!.discontinuedOperations = made(-500);
    block.annual.find((s) => s.fiscalYear === 2025)!.discontinuedOperations = made(2_000);
    return company;
  };

  it("leaves the result out of the return only in the year the business is sold, and says so", () => {
    const plain = run(pgrCompany(), quote, bare());
    const { defaults, results } = run(sold(), quote, bare());
    const years = results.figures!.roeYears;
    const before = plain.results.figures!.roeYears;
    expect(years.find((y) => y.fiscalYear === 2025)!.earnings).toBeCloseTo(before.find((y) => y.fiscalYear === 2025)!.earnings! - 2_000 * M, 0);
    // 2023 keeps its result: the business's equity was still in the book.
    expect(years.find((y) => y.fiscalYear === 2023)!.earnings).toBe(before.find((y) => y.fiscalYear === 2023)!.earnings);
    expect(results.figures!.discontinuedLeftOut).toEqual({ date: "2025-12-31", label: "2025", amount: 2_000 * M });
    // Net income to common is shown as filed.
    expect(results.figures!.netIncomeToCommon).toBe(plain.results.figures!.netIncomeToCommon);
    expect(defaults.fieldNotes!.startingReturn).toContain("2025: 2,000m gain on discontinued operations (a business sold) left out");
  });

  it("strips nothing where no period has a discontinued result", () => {
    const { results } = run(pgrCompany(), quote, bare());
    expect(results.figures!.discontinuedLeftOut).toBeNull();
  });
});

describe("the starting return by family (P&C and reinsurers normalised; life, multi-line and Ameriprise on the median)", () => {
  it("normalises a reinsurer as a P&C insurer, keeps the five-year median for multi-line and Ameriprise, and averages it with the latest for life", () => {
    const pc = run(pgrCompany(), quote, bare()).results.starting!;
    expect(pc.method).toBe("normalised");
    const reinsurer = run(pgrCompany(), quote, bare("EG", "Reinsurance")).results.starting!;
    expect(reinsurer.method).toBe("normalised");
    expect(reinsurer.value).toBeCloseTo(pc.value!, 12);
    for (const [ticker, group] of [["AIG", "Multi-line Insurance"], ["AMP", null]] as const) {
      const { defaults, results } = run(pgrCompany(), quote, bare(ticker, group));
      expect(results.starting!.normalised, ticker).toBeNull();
      expect(results.starting!.method, ticker).toBe("median");
      expect(defaults.settings.startingReturn, ticker).toBe(results.starting!.median);
    }
    const life = run(pgrCompany(), quote, bare("MET", "Life & Health Insurance"));
    expect(life.results.starting!.normalised).toBeNull();
    expect(life.results.starting!.method).toBe("average");
    expect(life.defaults.settings.startingReturn).toBeCloseTo((life.results.starting!.median! + life.results.starting!.latest!) / 2, 15);
  });

  it("keeps the median for a P&C insurer with fewer than three fiscal years' combined ratios, and says why", () => {
    const company = pgrCompany();
    const block = company.sector!;
    if (block.kind !== "insurer") throw new Error("insurer");
    for (const s of block.annual.slice(0, 3)) s.claimsIncurred = null;
    const { defaults, results } = run(company, quote, bare());
    expect(results.underwriting.medianYears).toBe(2);
    expect(results.starting!.method).toBe("median");
    expect(defaults.settings.startingReturn).toBe(results.starting!.median);
    expect(defaults.fieldNotes!.startingReturn).toContain("the median stands");
  });
});

describe("the cost of equity: CAPM held at the insurer floor of 9% for every family (K10 round 1, decision 4)", () => {
  const at = (ticker: string, group: string, peerBeta: number) => run(pgrCompany(), quote, { ...bare(ticker, group), reference: { ...bare(ticker, group).reference, peerBeta } }).defaults;

  it("holds P&C, reinsurer, multi-line, life and Ameriprise at 9% where CAPM gives less, and says what CAPM gives", () => {
    for (const [ticker, group] of [["PGR", "Property & Casualty Insurance"], ["EG", "Reinsurance"], ["AIG", "Multi-line Insurance"], ["MET", "Life & Health Insurance"], ["AMP", "Asset Management & Custody Banks"]] as const) {
      const d = at(ticker, group, 0.875);
      expect(d.settings.costOfEquity, ticker).toBe(0.09);
      expect(d.fieldNotes!.costOfEquity, ticker).toContain(`gives ${((0.0501 + 0.875 * 0.0423) * 100).toFixed(2)}%; held at the 9.0% floor for insurers`);
    }
  });

  it("leaves CAPM to work above the floor, and holds the app's 14% cap", () => {
    expect(at("PGR", "Property & Casualty Insurance", 1.2).settings.costOfEquity).toBeCloseTo(0.0501 + 1.2 * 0.0423, 12);
    expect(at("PGR", "Property & Casualty Insurance", 1.2).fieldNotes!.costOfEquity).not.toContain("floor");
    expect(at("PGR", "Property & Casualty Insurance", 3).settings.costOfEquity).toBe(0.14);
  });
});

describe("the capital rule: positive-income years, excess added, a shortfall shown and not deducted (K10 round 1, decision 1)", () => {
  it("values on the whole book where equity is short of the target, and says why in the notes and the memo", () => {
    const company = pgrCompany();
    const context = bare();
    const defaults = insurerSpec.defaults(company, quote, context);
    // Premiums to equity of 2.0x on 81,661 of premiums needs 40,831 of equity; 30,323 is held: a 10,508 shortfall.
    const results = insurerSpec.evaluate(company, quote, { ...defaults.settings, capitalTarget: 2.0 }, context);
    expect(results.capital.position!.excess).toBeCloseTo((30_323 - 81_661 / 2) * 1e6, 0);
    expect(results.capital.excessAdded).toBe(0);
    expect(results.capital.excessPerShare).toBe(0);
    expect(results.inputs!.book).toBeCloseTo(30_323 * 1e6, 0);
    expect(results.notes.join(" ")).toContain("10,508m below what the 2.00x target needs on today's premiums: shown, not taken off the value");
    const memo = insurerSpec.memoFacts(results, company, quote).find((f) => f.label === "Premiums to equity against target")!;
    expect(memo.value).toContain("$10.5bn shortfall, shown, not taken off the value");
  });

  it("says in the target's note that a shortfall is not deducted, and which loss years the median leaves out", () => {
    const company = pgrCompany();
    const block = company.sector!;
    if (block.kind !== "insurer") throw new Error("insurer");
    // Made up for the test: 2022 a loss year.
    block.annual.find((s) => s.fiscalYear === 2022)!.netIncomeToCommon = { value: -500 * 1e6, source: { kind: "derived", formula: "Made up for the test" } };
    const defaults = insurerSpec.defaults(company, quote, bare());
    // 2.50x, 2.97x, 2.77x, 2.69x without 2022's 3.20x: the median is (2.69 + 2.77) ÷ 2.
    const ratios = PGR_YEARS.filter((y) => y.fy !== 2022).map((y) => y.premiums / commonEquity(y)).sort((a, b) => a - b);
    expect(defaults.settings.capitalTarget).toBeCloseTo((ratios[1]! + ratios[2]!) / 2, 12);
    expect(defaults.fieldNotes!.capitalTarget).toContain("the median of the 4 of the last 5 fiscal years with positive net income to common");
    expect(defaults.fieldNotes!.capitalTarget).toContain("2022 (3.20x; net income to common −500m) is left out");
    expect(defaults.fieldNotes!.capitalTarget).toContain("a shortfall against it is shown, not taken off");
  });
});

describe("Assurant leads with P/E against its peers, the excess return beside it (K10 round 1, decision 3)", () => {
  it("values AIZ on the peers' P/E quartiles, keeps it a multi-line insurer on book with premiums to equity, and says why", () => {
    expect(headlineMethodFor("multiLine", "AIZ")).toBe("priceEarnings");
    expect(headlineMethodFor("multiLine", "AIG")).toBe("excessReturn");
    const eps = 11_308 / 588.1;
    const { defaults, results } = run(pgrCompany(), quote, withPeers(bare("AIZ", "Multi-line Insurance")));
    expect([defaults.settings.family, defaults.settings.equityBasis, defaults.settings.capitalBasis, defaults.settings.headline]).toEqual(["multiLine", "book", "premiumsToEquity", "priceEarnings"]);
    expect(results.headline).toMatchObject({ method: "P/E against peers", fellBack: null });
    expect(results.headline.perShare).toBeCloseTo(13 * eps, 9);
    expect(defaults.fieldNotes!.headline).toContain("AIZ leads with P/E against its peers: a large share of its earnings is Global Lifestyle service contracts and fees");
    expect(defaults.fieldNotes!.headline).toContain("the excess return on book value is shown beside it as the cross-check");
    expect(insurerSpec.memoFacts(results, pgrCompany(), quote).some((f) => f.label === "Excess return on book value")).toBe(true);
  });
});

describe("Ameriprise's notes: the terminal cap and peers of another kind (K10 round 1, decision 6)", () => {
  it("says the excess return understates a fee business, and that peers without insurer figures count in the beta only", () => {
    const context = withPeers(bare("AMP", "Asset Management & Custody Banks"));
    const mixed: KindContext = { ...context, reference: { ...context.reference, peers: ["TROW", "BEN", ...context.reference.peers] } };
    const { defaults, results } = run(pgrCompany(), quote, mixed);
    expect(defaults.settings.terminalReturn).toBeCloseTo(defaults.settings.costOfEquity + 0.05, 12);
    expect(defaults.fieldNotes!.headline).toContain("The excess return understates a fee business by design: its terminal ROE excluding AOCI is capped at 14.0%");
    expect(defaults.fieldNotes!.headline).toContain("P/E comes from the 5 peers whose figures an insurer's comparables read (AAA, BBB, CCC, DDD, EEE); TROW and BEN are companies of another kind, counted in the beta only");
    expect(results.headline.method).toBe("P/E against peers");
    // With every peer's figures saved, no such note.
    expect(run(pgrCompany(), quote, context).defaults.fieldNotes!.headline).not.toContain("another kind");
  });
});

describe("the ROE check can fail: above 20% excluding AOCI for P&C, 15% for life (K10 round 1, decision 8)", () => {
  type RangeInput = Parameters<typeof returnRangeCheck>[0];
  const stub = (family: RangeInput["family"], roe: number | null, start = 0.25): RangeInput =>
    ({
      family,
      settings: { startingReturn: start },
      starting: { method: "normalised" },
      figures: { latest: { isLtm: true, label: "LTM", date: "2026-09-30" }, roeExAoci: { returnOnBook: roe } },
    }) as unknown as RangeInput;

  it("passes within the family's range; above it, fails only when the starting return is above it too", () => {
    expect(returnRangeCheck(stub("pc", 0.19))!.ok).toBe(true);
    const high = returnRangeCheck(stub("pc", 0.413))!;
    expect(high.ok).toBe(false);
    expect(high.message).toBe(
      "The starting return the value is built from (the latest earnings with underwriting at its median combined ratio, 25.0%) is above the 20% a property and casualty insurer earns through the cycle, 5.0 points above it. It already takes the peak out of ROE excluding AOCI of 41.3% over the last twelve months; what is left is still above the range.",
    );
    const normalised = returnRangeCheck(stub("pc", 0.413, 0.12))!;
    expect(normalised.ok).toBe(true);
    expect(normalised.message).toBe(
      "ROE excluding AOCI of 41.3% over the last twelve months is above the 20% a property and casualty insurer earns through the cycle: a peak year's return. The value does not start from it: the starting return uses the latest earnings with underwriting at its median combined ratio, 12.0%, within the range.",
    );
    expect(returnRangeCheck(stub("reinsurer", 0.21))!.ok).toBe(false);
    expect(returnRangeCheck(stub("multiLine", 0.21))!.ok).toBe(false);
    expect(returnRangeCheck(stub("multiLine", 0.21, 0.18))!.ok).toBe(true);
    expect(returnRangeCheck(stub("life", 0.14))!.ok).toBe(true);
    expect(returnRangeCheck(stub("life", 0.16))!.ok).toBe(false);
    expect(returnRangeCheck(stub("life", 0.16, 0.12))!.ok).toBe(true);
    expect(returnRangeCheck(stub("pc", -0.25))!.ok).toBe(false);
    expect(returnRangeCheck(stub("pc", null))!.ok).toBe(false);
  });

  it("gives Ameriprise its own message: a fee business's return, with no range an insurer earns", () => {
    const amp = returnRangeCheck(stub("amp", 0.548))!;
    expect(amp.ok).toBe(true);
    expect(amp.message).toContain("is a fee business's, not a return on a book of insurance");
  });

  it("passes PGR's peak-year 40% as the spec checks it, because the value starts from the normalised return", () => {
    const { results } = run(pgrCompany(), quote, bare());
    expect(results.settings.startingReturn).toBeLessThanOrEqual(0.2);
    expect(insurerSpec.outputChecks(results, quote).find((c) => c.id === "returnOnEquity")).toMatchObject({ ok: true });
  });
});
