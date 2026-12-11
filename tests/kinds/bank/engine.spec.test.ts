// The bank spec's behaviour beyond the JPM golden: families and the method each leads with, the comparables and the
// P/TBV-on-ROTCE line, precedents, the last-twelve-months path, and a member with no peers, beta or price yet.
// Peer figures and deals here are made up for the test and say so.

import { describe, expect, it } from "vitest";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { KindDeal } from "@/data/precedents/kinds";
import type { MarketQuote } from "@/data/providers/types";
import type { SectorStatement } from "@/data/sector";
import { CARD_BALANCES } from "@/data/mapping/sectorSupplements/bank";
import { bankFamily, bankSpec, bookAtTarget, excessYieldRate, headlineMethodFor, peerQuartileBasis, returnsAtTarget, terminalReturnFor } from "@/workspace/kinds/bank";
import { valueExcessReturn } from "@/engines/equity";
import { BANKS, bankCase } from "./viewsFixture";
import type { KindContext, KindPeerFigures } from "@/workspace/kinds/types";
import { jpmCompany } from "./engineFixture";

const quote: MarketQuote = { ticker: "JPM", price: 300, marketCap: null, yearLow: 240, yearHigh: 330, asOf: "2026-12-10", source: "Illustrative" };
const bare = (ticker = "JPM", group: string | null = "Diversified Banks"): KindContext => ({
  ticker,
  group,
  deals: [],
  reference: { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423, peerBeta: null, peerBetaBasis: "Fewer than three peers have a measured beta: the market's 1.0 stands in", peers: [], peerFigures: {} },
});

/** Made-up peers on the line P/TBV = 0.5 + 10 × ROTCE, give or take, with P/E and yields. */
const PEERS: KindPeerFigures[] = [
  ["AAA", 0.08, 1.25, 11],
  ["BBB", 0.12, 1.75, 12],
  ["CCC", 0.15, 1.95, 13],
  ["DDD", 0.18, 2.35, 14],
  ["EEE", 0.22, 2.7, 15],
].map(([ticker, rotce, ptbv, pe]) => ({
  ticker: ticker as string,
  name: `Peer ${ticker}`,
  kind: "bank",
  price: 50,
  priceAsOf: "2026-12-10",
  figures: { rotce: rotce as number, priceToTangibleBook: ptbv as number, priceEarnings: pe as number, priceToBook: (ptbv as number) * 0.8, dividendYield: 0.03 },
}));
const withPeers = (context: KindContext): KindContext => ({ ...context, reference: { ...context.reference, peerBeta: 1.1, peers: PEERS.map((p) => p.ticker), peerFigures: Object.fromEntries(PEERS.map((p) => [p.ticker, p])) } });

const run = (company: CompanyFinancials, q: MarketQuote | null, context: KindContext) => {
  const defaults = bankSpec.defaults(company, q, context);
  return { defaults, results: bankSpec.evaluate(company, q, defaults.settings, context) };
};

describe("the terminal ROTCE's cap", () => {
  const years = (...values: number[]) => values.map((returnOnBook, i) => ({ fiscalYear: 2023 + i, returnOnBook }));
  it("is the cost of equity plus five points, or seven where the last three fiscal years all held above that", () => {
    // BNY-like: 13.6%, 18.0%, 24.9%, 28.4%: the lowest of the last three (18.0%) is above 10% + 7, so seven points.
    expect(terminalReturnFor(0.285, 0.1, years(0.136, 0.18, 0.249, 0.284))).toMatchObject({ spreadCap: 0.07, capped: true });
    expect(terminalReturnFor(0.285, 0.1, years(0.136, 0.18, 0.249, 0.284)).value).toBeCloseTo(0.17, 12);
    // One year at or below the cost of equity plus seven keeps the cap at five.
    expect(terminalReturnFor(0.285, 0.1, years(0.169, 0.249, 0.284))).toMatchObject({ spreadCap: 0.05, capped: true });
    expect(terminalReturnFor(0.285, 0.1, years(0.169, 0.249, 0.284)).value).toBeCloseTo(0.15, 12);
    // Fewer than three measured years: five; a null year does not count.
    expect(terminalReturnFor(0.3, 0.1, years(0.25, 0.3)).spreadCap).toBe(0.05);
    expect(terminalReturnFor(0.3, 0.1, [{ fiscalYear: 2023, returnOnBook: null }, ...years(0.25, 0.3)]).spreadCap).toBe(0.05);
    // Half the gap below the cap stands.
    expect(terminalReturnFor(0.14, 0.1, years(0.2, 0.2, 0.2))).toMatchObject({ value: expect.closeTo(0.12, 12), capped: false });
  });
});

describe("families and the method each leads with", () => {
  it("follows the runbook's families, then the GICS sub-industry", () => {
    expect(["JPM", "USB", "BNY", "COF", "GS", "RKT"].map((t) => bankFamily(t, null))).toEqual(["moneyCentre", "regional", "custody", "card", "broker", "mortgage"]);
    expect(bankFamily("NEWB", "Regional Banks")).toBe("regional");
    expect(bankFamily("NEWC", "Consumer Finance")).toBe("card");
    expect(bankFamily("NEWX", null)).toBe("regional");
  });

  it("leads brokers and the card lenders (AXP, COF, SYF) with P/E, RKT with P/TBV, the rest with the excess return", () => {
    expect(headlineMethodFor("GS", "broker")).toBe("priceEarnings");
    expect(["AXP", "COF", "SYF"].map((t) => headlineMethodFor(t, bankFamily(t, null)))).toEqual(["priceEarnings", "priceEarnings", "priceEarnings"]);
    expect(headlineMethodFor("NEWC", bankFamily("NEWC", "Consumer Finance"))).toBe("priceEarnings");
    expect(headlineMethodFor("JPM", "moneyCentre")).toBe("excessReturn");
    expect(headlineMethodFor("BNY", "custody")).toBe("excessReturn");
    expect(headlineMethodFor("RKT", "mortgage")).toBe("priceToTangibleBook");
  });

  it("values a broker on its peers' P/E quartiles, and falls back to the excess return without peers", () => {
    const company = jpmCompany();
    const asBroker = run(company, quote, withPeers(bare("GS", "Investment Banking & Brokerage")));
    expect(asBroker.defaults.settings.headline).toBe("priceEarnings");
    const eps = 55_681 / 2_781.5;
    // P/E of 11, 12, 13, 14, 15: quartiles 12, 13, 14.
    expect(asBroker.results.headline).toMatchObject({ method: "P/E against peers", fellBack: null });
    expect(asBroker.results.headline.perShare).toBeCloseTo(13 * eps, 9);
    expect([asBroker.results.headline.low, asBroker.results.headline.high].map((x) => x! / eps)).toEqual([12, 14].map((x) => expect.closeTo(x, 9)));
    expect(asBroker.defaults.notes.some((n) => n.includes("leads with P/E"))).toBe(true);
    const alone = run(company, quote, bare("GS", "Investment Banking & Brokerage"));
    expect(alone.results.headline.method).toBe("excess return on tangible book");
    expect(alone.results.headline.fellBack).toContain("Too few peers");
  });

  it("says AXP has no like-for-like peer, with its own P/E and the gap, and keeps the peers' median as the value", () => {
    const company = jpmCompany();
    const axp = run(company, quote, withPeers(bare("AXP", "Consumer Finance")));
    const eps = 55_681 / 2_781.5;
    expect(axp.results.headline.perShare).toBeCloseTo(13 * eps, 9);
    expect(axp.results.headline.caveat).toMatch(/^No like-for-like peer in this universe: the card lenders' median applies to a \d+% ROTCE franchise\. AXP trades at [\d.]+x earnings against the peers' median of 13\.0x, -?\d+% above it\.$/);
    const dear: MarketQuote = { ...quote, price: 1_000 };
    const far = run(company, dear, withPeers(bare("AXP", "Consumer Finance")));
    expect(bankSpec.outputChecks(far.results, dear).find((c) => c.id === "valueToPrice")!.message).toContain("no like-for-like peer in this universe");
    // Inside the value-to-price band it stays under review all the same, with the caveat as the driver.
    const near = bankSpec.outputChecks(axp.results, quote);
    expect(near.find((c) => c.id === "valueToPrice")!.ok).toBe(true);
    const peer = near.find((c) => c.id === "likeForLikePeer")!;
    expect(peer.ok).toBe(false);
    expect(peer.message).toMatch(/^The default value is [\d.]+x the share price on the peers' median P\/E\. No like-for-like peer in this universe/);
    // Another card lender has like-for-like peers: no caveat, and no such check.
    const cof = run(company, quote, withPeers(bare("COF", "Consumer Finance"))).results;
    expect(cof.headline.caveat).toBeNull();
    expect(bankSpec.outputChecks(cof, quote).some((c) => c.id === "likeForLikePeer")).toBe(false);
  });

  it("names the company's own P/E against its peers' as the driver when a P/E headline is far from the price", () => {
    const dear: MarketQuote = { ...quote, price: 1_000 };
    const { results } = run(jpmCompany(), dear, withPeers(bare("GS", "Investment Banking & Brokerage")));
    const check = bankSpec.outputChecks(results, dear).find((c) => c.id === "valueToPrice")!;
    expect(check.ok).toBe(false);
    expect(check.message).toMatch(/: the shares trade at [\d.]+x earnings against the peers' median of 13\.0x\.$/);
  });

  it("values RKT on its peers' P/TBV quartiles", () => {
    const { results } = run(jpmCompany(), quote, withPeers(bare("RKT", "Commercial & Residential Mortgage Finance")));
    expect(results.headline.method).toBe("P/TBV against peers");
    expect(results.headline.perShare).toBeCloseTo(1.95 * (287_102 / 2_696.2), 9);
  });

  it("says the company's own share count is missing, not its peers, when P/TBV cannot value it", () => {
    const company = jpmCompany();
    const block = company.sector!;
    if (block.kind !== "bank") throw new Error("bank");
    block.annual.at(-1)!.sharesOutstanding = null;
    company.annual.balanceSheets = company.annual.balanceSheets.map((sheet) => ({ ...sheet, sharesOutstanding: null }));
    const { results } = run(company, quote, withPeers(bare("RKT", "Commercial & Residential Mortgage Finance")));
    expect(results.figures!.tangibleBookPerShare).toBeNull();
    expect(results.headline.fellBack).toBe("No tangible book per share (shares outstanding not filed): the excess return leads.");
  });
});

describe("comparables", () => {
  const context = withPeers(bare());
  const { results } = run(jpmCompany(), quote, context);

  it("fits P/TBV on ROTCE through the peers and reads JPM's ROTCE on it", () => {
    const line = results.comps.ptbvOnRotce!;
    expect(line.fit.points).toHaveLength(5);
    expect(line.x).toBeCloseTo(results.figures!.rotce.returnOnBook!, 12);
    expect(line.fitted).toBeCloseTo(line.fit.intercept + line.fit.slope * line.x, 12);
    expect(line.perShare!.mid).toBeCloseTo(line.fitted * (287_102 / 2_696.2), 9);
    expect(line.actual).toBeCloseTo(300 / (287_102 / 2_696.2), 10);
    expect(results.comps.dividendYield).toEqual({ median: 0.03, count: 5 });
    expect(results.comps.priceToBook!.mid).toBeCloseTo(1.95 * 0.8 * (342_393 / 2_696.2), 9);
  });

  it("draws the line and P/E as comparables bars beside the excess return", () => {
    const rows = bankSpec.footballRows(results, context, quote);
    expect(rows.map((r) => [r.id, r.method])).toEqual([
      ["market", "market"],
      ["excessReturn", "dcf"],
      ["ptbvOnRotce", "comps"],
      ["priceEarnings", "comps"],
    ]);
    for (const row of rows) expect(row.low).toBeLessThanOrEqual(row.high);
  });

  it("leaves the company itself out of its own peers", () => {
    const self: KindPeerFigures = { ...PEERS[0]!, ticker: "JPM", figures: { rotce: 0.5, priceToTangibleBook: 9 } };
    const ctx = { ...context, reference: { ...context.reference, peerFigures: { ...context.reference.peerFigures, JPM: self } } };
    expect(bankSpec.evaluate(jpmCompany(), quote, run(jpmCompany(), quote, ctx).defaults.settings, ctx).comps.peers.map((p) => p.ticker)).not.toContain("JPM");
  });

  it("gives a company's own figures as a peer, and the first page's", () => {
    const own = bankSpec.peerFigures(jpmCompany(), 300);
    expect(Object.keys(own).sort()).toEqual(["dividendYield", "priceEarnings", "priceToBook", "priceToTangibleBook", "roe", "rotce"]);
    expect(bankSpec.compsMultiples.map((m) => m.id)).toEqual(["priceToTangibleBook", "priceEarnings", "priceToBook", "dividendYield"]);
    expect(bankSpec.peerFigures(jpmCompany(), null).priceToTangibleBook).toBeNull();
    const share = bankSpec.shareFigures(jpmCompany(), results, quote);
    expect(share.priceEarnings).toBeCloseTo(300 / (55_681 / 2_781.5), 10);
    expect(share.returnOnEquity).toBeCloseTo(results.figures!.roe.returnOnBook!, 12);
  });
});

describe("precedents", () => {
  const deal = (id: string, ptbv: number, pe: number): KindDeal => ({
    id,
    kind: "bank",
    target: `Target ${id}`,
    acquirer: "Acquirer",
    announced: "2025-01-01",
    filing: { cik: "0", accession: "0", form: "S-4", filed: "2025-02-01", url: "https://www.sec.gov/" },
    equityValue: 1e9,
    multiples: { priceToTangibleBook: ptbv, priceEarnings: pe },
    quotes: [],
  });

  it("applies bank deals' P/TBV and P/E quartiles, with three deals or more", () => {
    const context = { ...bare(), deals: [deal("a", 1.4, 12), deal("b", 1.6, 14), deal("c", 1.8, 16)] };
    const { results } = run(jpmCompany(), quote, context);
    expect(results.precedents.deals).toBe(3);
    expect(results.precedents.priceToTangibleBook!.mid).toBeCloseTo(1.6 * (287_102 / 2_696.2), 9);
    const rows = bankSpec.footballRows(results, context, quote);
    expect(rows.filter((r) => r.method === "precedents").map((r) => r.id)).toEqual(["dealPriceToTangibleBook", "dealPriceEarnings"]);
    const two = run(jpmCompany(), quote, { ...bare(), deals: [deal("a", 1.4, 12), deal("b", 1.6, 14)] });
    expect(bankSpec.footballRows(two.results, bare(), quote).some((r) => r.method === "precedents")).toBe(false);
  });
});

describe("a member as it opens before K3: no peers, no beta, no price", () => {
  it("holds the cost of equity at the banks' 9.5% floor only where CAPM gives less", () => {
    const high = run(jpmCompany(), null, { ...bare(), reference: { ...bare().reference, peerBeta: 1.2 } });
    expect(high.defaults.settings.costOfEquity).toBeCloseTo(0.0501 + 1.2 * 0.0423, 12);
    expect(high.defaults.notes[0]).not.toContain("floor");
  });

  it("defaults on the market's beta of 1.0 and values without a quote", () => {
    const { defaults, results } = run(jpmCompany(), null, bare());
    // CAPM gives 0.0501 + 0.0423 = 9.24%, below the banks' 9.5% floor, which is applied and said.
    expect(defaults.settings.costOfEquity).toBe(0.095);
    expect(defaults.notes[0]).toContain("the market's 1.0 stands in");
    expect(defaults.notes[0]).toContain("gives 9.24%; floor 9.5%, applied");
    expect(results.excessReturn.ok).toBe(true);
    expect(results.price).toBeNull();
    expect(results.impliedRotce).toBeNull();
    expect(results.capital.payout!.shareOfMarketValue).toBeNull();
    expect(bankSpec.footballRows(results, bare(), null).map((r) => r.id)).toEqual(["excessReturn"]);
    expect(bankSpec.outputChecks(results, null).some((c) => c.id === "valueToPrice")).toBe(false);
    expect(bankSpec.memoFacts(results, jpmCompany(), null).every((f) => f.group.length > 0)).toBe(true);
  });

  it("values a bank with no CET1 on its tangible book as it stands, and says so", () => {
    const company = jpmCompany();
    const block = company.sector!;
    if (block.kind !== "bank") throw new Error("bank");
    for (const s of block.annual) Object.assign(s, { cet1Capital: null, riskWeightedAssets: null, cet1Ratio: null, requiredCet1Ratio: null });
    const { defaults, results } = run(company, quote, bare("GS", "Investment Banking & Brokerage"));
    expect(defaults.settings.capitalTarget).toBeNull();
    expect(defaults.settings.addExcessCapital).toBe(false);
    expect(defaults.fieldNotes!.capitalTarget).toContain("No CET1 ratio is filed");
    expect(results.capital.position).toBeNull();
    expect(results.inputs!.book).toBe(287_102e6);
    expect(results.stress.cases[0]!.cet1RatioAfter).toBeNull();
    // A broker is not expected to file CET1, so no check fails for it.
    expect(bankSpec.outputChecks(results, quote).find((c) => c.id === "cet1")).toBeUndefined();
  });

  it("says why when there are no bank lines", () => {
    const company = { ...jpmCompany(), sector: undefined };
    const { results } = run(company, quote, bare());
    expect(results.excessReturn).toEqual({ ok: false, reason: "No tangible common equity is filed to value on." });
    expect(results.headline.perShare).toBeNull();
    expect(results.stress.missing).toBe("No bank lines are filed.");
  });
});

describe("the last twelve months", () => {
  // A made-up LTM to September 2026 on JPM's 2025 lines, with a September 2025 quarter a year earlier.
  const ltmCompany = (): CompanyFinancials => {
    const company = jpmCompany();
    const block = company.sector!;
    if (block.kind !== "bank") throw new Error("bank");
    const fy = block.annual.at(-1)!;
    const scaled = (value: SourcedValue | null, factor: number): SourcedValue | null => (value ? { ...value, value: value.value * factor } : null);
    const quarter: SectorStatement<"bank"> = { ...fy, date: "2025-09-30", period: "Q3", fiscalYear: 2025, tangibleCommonEquity: scaled(fy.tangibleCommonEquity, 0.98), commonEquity: scaled(fy.commonEquity, 0.98), loans: scaled(fy.loans, 0.97) };
    const ltm: SectorStatement<"bank"> = { ...fy, date: "2026-09-30", period: "LTM", fiscalYear: 2026, netIncomeToCommon: scaled(fy.netIncomeToCommon, 1.1), tangibleCommonEquity: scaled(fy.tangibleCommonEquity, 1.04), dividendsDeclaredPerShare: null };
    return { ...company, sector: { ...block, quarterly: [quarter], ltm } };
  };

  it("measures ROTCE over the last twelve months on the average of the latest balance and the one a year before", () => {
    const { defaults, results } = run(ltmCompany(), quote, bare());
    const f = results.figures!;
    expect(f.latest).toEqual({ date: "2026-09-30", label: "LTM", isLtm: true });
    expect(f.rotce.openingBook).toBeCloseTo(287_102e6 * 0.98, 0);
    expect(f.rotce.returnOnBook).toBeCloseTo((55_681e6 * 1.1) / ((287_102e6 * 0.98 + 287_102e6 * 1.04) / 2), 12);
    expect(f.starting.value).toBeCloseTo((f.rotce.returnOnBook! + 47_760 / ((212_042 + 244_615) / 2)) / 2, 12);
    // The dividend falls back to the last fiscal year's where the twelve months' is not filed.
    expect(f.dividendsPerShare).toBe(5.8);
    expect(defaults.fieldNotes!.startingReturn).toContain("the last twelve months'");
  });

  it("starts from the twelve months alone where no recent fiscal year has a positive tangible book at both ends, and says so", () => {
    const company = ltmCompany();
    const block = company.sector!;
    if (block.kind !== "bank") throw new Error("bank");
    // Tangible equity negative at the end of every fiscal year but the last (Rocket's before its Up-C collapse).
    block.annual.slice(0, -1).forEach((year) => (year.tangibleCommonEquity = { value: -500e6, source: { kind: "derived", formula: "test: negative" } }));
    block.annual.at(-1)!.tangibleCommonEquity = { value: block.annual.at(-1)!.tangibleCommonEquity!.value, source: { kind: "derived", formula: "test" } };
    const { defaults, results } = run(company, quote, bare());
    const f = results.figures!;
    expect(f.rotceYears.map((y) => y.returnOnBook)).toEqual(f.rotceYears.map(() => null));
    expect(f.starting.value).toBe(f.rotce.returnOnBook);
    expect(defaults.fieldNotes!.startingReturn).toMatch(/the last twelve months' [\d.]+% alone \(no recent fiscal year has a return to read/);
  });
});

describe("the CET1 requirement and the target", () => {
  // JPM's lines under another name, with no requirement line: the 10-K's stated requirement stands in, quoted.
  const as = (ticker: string): CompanyFinancials => {
    const company = jpmCompany();
    const block = company.sector!;
    if (block.kind !== "bank") throw new Error("bank");
    for (const year of block.annual) year.requiredCet1Ratio = null;
    return { ...company, identity: { ...company.identity, ticker } };
  };

  it("uses the requirement a 10-K states in words where none is tagged, with the quote, and targets a point above it", () => {
    const { defaults, results } = run(as("C"), quote, bare("C"));
    expect(results.figures!.requiredCet1Ratio).toBe(0.116);
    expect(results.figures!.requiredCet1Source).toContain('stated in its 10-K filed 2026-02-20 (0000831001-26-000011), not tagged: 4.5% minimum + 3.6% stress capital buffer + 3.5% G-SIB surcharge');
    expect(results.figures!.requiredCet1Source).toContain("CET1 Capital ratio requirement 11.6 %");
    expect(defaults.settings.capitalTarget).toBeCloseTo(0.126, 12);
  });

  it("sets no CET1 target for a broker whose leverage binds (the rule's floor is shown, not used), and says so", () => {
    const { defaults, results } = run(as("SCHW"), quote, bare("SCHW", "Investment Banking & Brokerage"));
    expect(defaults.settings.capitalTarget).toBeNull();
    expect(results.capital.rule!.target).toBe(0.1);
    expect(results.capital.rule!.setBy).toBe("leverage");
    expect(defaults.fieldNotes!.capitalTarget).toContain("binding capital limit is its leverage ratio");
  });

  it("targets the floor and takes no shortfall off where no requirement is tagged or stated", () => {
    const { defaults, results } = run(as("NEWB"), quote, bare("NEWB", "Regional Banks"));
    expect(results.figures!.requiredCet1Ratio).toBeNull();
    expect(defaults.settings.capitalTarget).toBe(0.1);
    expect(defaults.fieldNotes!.capitalTarget).toContain("no required CET1 ratio is tagged or stated");
    // A target above CET1 held shows a shortfall, but with no known requirement none is taken off the value.
    const tight = bankSpec.evaluate(as("NEWB"), quote, { ...defaults.settings, capitalTarget: 0.2 }, bare("NEWB", "Regional Banks"));
    expect(tight.capital.position!.excess).toBeLessThan(0);
    expect(tight.capital.excessAdded).toBe(0);
  });

  it("takes a shortfall off only as far as CET1 is below the requirement", () => {
    const company = jpmCompany();
    const { defaults } = run(company, quote, bare());
    // CET1 14.56% held: a 15% target is short by 0.44 points, but the 11.5% requirement is met, so nothing is taken off.
    const results = bankSpec.evaluate(company, quote, { ...defaults.settings, capitalTarget: 0.15 }, bare());
    expect(results.capital.position!.excess).toBeLessThan(0);
    expect(results.capital.excessAdded).toBe(0);
  });
});

describe("a fiscal year with an acquisition's equity", () => {
  // JPM's fiscal years with tangible equity scaled from a year on: a rise above 30% in a year marks an acquisition.
  const grown = (years: number[], withGoodwill = true): CompanyFinancials => {
    const company = jpmCompany();
    const block = company.sector!;
    if (block.kind !== "bank") throw new Error("bank");
    for (const fy of years) {
      const i = block.annual.findIndex((y) => y.fiscalYear === fy);
      const prior = block.annual[i - 1]!;
      block.annual[i]!.tangibleCommonEquity = { value: prior.tangibleCommonEquity!.value * 1.4, source: { kind: "derived", formula: "test: up 40%" } };
      if (withGoodwill) block.annual[i]!.goodwill = { value: prior.goodwill!.value * 1.4, source: { kind: "derived", formula: "test: up 40%" } };
    }
    return company;
  };

  it("is left out of the starting return's median, and said", () => {
    const { defaults, results } = run(grown([2025]), quote, bare());
    const f = results.figures!;
    expect(f.startingExcluded).toEqual([{ fiscalYear: 2025, growth: expect.closeTo(0.4, 12) }]);
    const [r2023, r2024] = [2023, 2024].map((fy) => f.rotceYears.find((y) => y.fiscalYear === fy)!.returnOnBook!);
    expect(f.starting.median).toBeCloseTo((r2023! + r2024!) / 2, 12);
    expect(f.starting.value).toBeCloseTo((f.rotce.returnOnBook! + (r2023! + r2024!) / 2) / 2, 12);
    expect(defaults.fieldNotes!.startingReturn).toContain("(2025 (tangible common equity up 40%) left out: tangible common equity rose by more than 30% with goodwill and intangibles, an acquisition's)");
  });

  it("leaves the latest return alone where fewer than two of the last three fiscal years remain", () => {
    const { defaults, results } = run(grown([2024, 2025]), quote, bare());
    const f = results.figures!;
    expect(f.startingLatestAlone).toBe(true);
    expect(f.starting.value).toBe(f.rotce.returnOnBook);
    expect(defaults.fieldNotes!.startingReturn).toContain("alone: 2024 (tangible common equity up 40%), 2025 (tangible common equity up 40%) are left out as an acquisition's");
  });

  it("changes nothing where no year rose by more than 30%, or tangible equity rose without goodwill and intangibles (a share issue)", () => {
    for (const company of [jpmCompany(), grown([2025], false)]) {
      const f = run(company, quote, bare()).results.figures!;
      expect(f.startingExcluded).toEqual([]);
      expect(f.startingLatestAlone).toBe(false);
    }
  });
});

describe("notes on the loans' basis", () => {
  it("shows American Express's card-balances note where the latest loans carry that rule's label, and no note otherwise", () => {
    expect(run(jpmCompany(), quote, bare()).defaults.notes.some((n) => n.includes("card balances"))).toBe(false);
    const company = jpmCompany();
    const block = company.sector!;
    if (block.kind !== "bank") throw new Error("bank");
    const fy = block.annual.at(-1)!;
    fy.loans = {
      value: 224_791e6,
      source: { kind: "reported", taxonomy: "filing", tag: "us-gaap:NotesReceivableGross [...]", filing: 0, end: "2025-12-31", note: `is read from the filing's own XBRL instance, which the SEC's company facts leave out: ${CARD_BALANCES}` },
    };
    const notes = run(company, quote, bare("AXP", "Consumer Finance")).defaults.notes;
    expect(notes.find((n) => n.startsWith("American Express's loans here are its card balances"))).toContain("224,791m at 31 December 2025");
  });
});

describe("the credit stress, lenders only", () => {
  it("runs the stress for a lender, and says a custody bank is not a lender rather than that its charge-offs are missing", () => {
    const lender = run(jpmCompany(), quote, bare()).results.stress;
    expect([lender.lender, lender.missing, lender.cases.length]).toEqual([true, null, 3]);
    // BNY on JPM's filings: the same lines, so only the rule for non-lenders stops the stress.
    const custody = run(jpmCompany(), quote, bare("BNY", "Asset Management & Custody Banks")).results.stress;
    expect(custody.lender).toBe(false);
    expect(custody.cases).toEqual([]);
    expect(custody.missing).toMatch(/^Not a lender: no credit stress\./);
    expect(custody.changesValue).toBe(false);
  });
});

describe("Interactive Brokers' tangible book: Class A only", () => {
  // A made-up IBKR peer far off the others' line: it must not move the line or the P/TBV quartiles.
  const ibkr: KindPeerFigures = { ticker: "IBKR", name: "Interactive Brokers", kind: "bank", price: 70, priceAsOf: "2026-12-10", figures: { rotce: 0.19, priceToTangibleBook: 5.1, priceEarnings: 30, priceToBook: 5, dividendYield: 0.005 } };
  const withIbkr = (context: KindContext): KindContext => {
    const base = withPeers(context);
    return { ...base, reference: { ...base.reference, peers: [...base.reference.peers, "IBKR"], peerFigures: { ...base.reference.peerFigures, IBKR: ibkr } } };
  };

  it("keeps IBKR out of the P/TBV line and quartiles, and in the P/E range", () => {
    const without = run(jpmCompany(), quote, withPeers(bare())).results.comps;
    const comps = run(jpmCompany(), quote, withIbkr(bare())).results.comps;
    expect(comps.ptbvOnRotce!.fit.points.map((p) => p.ticker)).not.toContain("IBKR");
    expect(comps.ptbvOnRotce!.fitted).toBeCloseTo(without.ptbvOnRotce!.fitted, 12);
    expect(comps.priceToTangibleBook!.statistics.count).toBe(5);
    expect(comps.priceEarnings!.statistics.count).toBe(6);
  });

  it("says so in IBKR's own notes, with the reason the whole cannot stand in", () => {
    const notes = run(jpmCompany(), quote, bare("IBKR", "Investment Banking & Brokerage")).defaults.notes;
    expect(notes.find((n) => n.startsWith("Class A only: not comparable."))).toContain("not subject to U.S. federal income tax");
    expect(run(jpmCompany(), quote, bare()).defaults.notes.some((n) => n.startsWith("Class A only"))).toBe(false);
  });
});

describe("tangible common equity with the deferred tax added back, beside the model's", () => {
  it("adds BNY's stated deferred tax on goodwill and intangibles to its TCE and ROTCE, and keeps the model on its own", () => {
    // JPM's filings under BNY's name: the stated 1,889m (2025-12-31) and 1,886m (2024-12-31) apply by date.
    const company = jpmCompany();
    company.identity = { ...company.identity, ticker: "BNY" };
    const { results } = run(company, quote, bare("BNY", "Asset Management & Custody Banks"));
    const f = results.figures!;
    const d = f.withDeferredTax!;
    expect(d.deferredTax).toBe(1_889e6);
    expect(d.tangibleCommonEquity).toBe(f.tangibleCommonEquity! + 1_889e6);
    expect(d.rotce!).toBeLessThan(f.rotce.returnOnBook!);
    expect(d.source).toContain('"Return on tangible common shareholders\' equity and tangible book value per common share, both Non-GAAP measures, exclude goodwill');
    expect(d.stated).toEqual({ asOf: "2025-12-31", tangibleCommonEquity: 21_777e6, rotce: 0.261 });
    expect(results.inputs!.book + results.inputs!.excessCapital).toBe(f.tangibleCommonEquity);
  });

  it("shows nothing where the filings neither tag nor state it", () => {
    expect(run(jpmCompany(), quote, bare()).results.figures!.withDeferredTax).toBeNull();
  });
});

describe("a peer range on fewer than seven peers", () => {
  it("states how many peers, and the highest and lowest multiple", () => {
    const { results } = run(jpmCompany(), quote, withPeers(bare()));
    const rows = bankSpec.footballRows(results, withPeers(bare()), quote);
    expect(rows.find((r) => r.id === "priceEarnings")!.basis).toBe("Lower to upper quartile of 5 peers; only 5 peers, high 15.0x and low 11.0x");
  });

  it("says nothing more with seven or more", () => {
    expect(peerQuartileBasis({ count: 7, mean: 12, median: 12, lowerQuartile: 11, upperQuartile: 13, min: 9, max: 15 }, 1)).toBe("Lower to upper quartile of 7 peers");
  });
});

describe("returns on tangible equity held at the CET1 target", () => {
  it("takes an excess off tangible equity, and adds a shortfall below the requirement back", () => {
    // A made-up bank: TCE 100, RWA 400, target 12.5%. CET1 60 is 10 above the target's 50; CET1 44 is 2 below an 11.5% requirement.
    expect(bookAtTarget({ tangibleCommonEquity: 100, cet1Capital: 60, riskWeightedAssets: 400 }, 0.125, 0.115)).toEqual({ book: 90, atTarget: true });
    expect(bookAtTarget({ tangibleCommonEquity: 100, cet1Capital: 44, riskWeightedAssets: 400 }, 0.125, 0.115).book).toBeCloseTo(102, 9);
    // Between the requirement and the target nothing is taken off, so nothing is added back.
    expect(bookAtTarget({ tangibleCommonEquity: 100, cet1Capital: 48, riskWeightedAssets: 400 }, 0.125, 0.115).book).toBe(100);
    expect(bookAtTarget({ tangibleCommonEquity: 100, cet1Capital: null, riskWeightedAssets: 400 }, 0.125, 0.115)).toEqual({ book: 100, atTarget: false });
  });

  it("with an excess: the value is the book held at the target on its own ROTCE, plus the excess once, at face", () => {
    const context = withPeers(bare());
    const { defaults, results } = run(jpmCompany(), quote, context);
    const f = results.figures!;
    const held = returnsAtTarget(f, defaults.settings.capitalTarget, f.requiredCet1Ratio, excessYieldRate(context.reference.riskFreeRate));
    expect(results.capital.excessAdded).toBeGreaterThan(0);
    expect(defaults.settings.startingReturn).toBeCloseTo(held.starting.value!, 12);
    expect(held.starting.value!).toBeGreaterThan(f.starting.value!);
    // The latest return is read on the very book the value earns on.
    expect(held.rotce.closingBook).toBeCloseTo(f.tangibleCommonEquity! - results.capital.excessAdded, 3);
    expect(held.rotce.returnOnBook).toBeCloseTo((f.netIncomeToCommon! - held.excessYield!.afterTax) / held.rotce.averageBook!, 12);
    const inputs = results.inputs!;
    const onBook = valueExcessReturn({ ...inputs, excessCapital: 0 });
    if (!onBook.ok || !results.excessReturn.ok) throw new Error("valued");
    expect(results.excessReturn.perShare).toBeCloseTo(onBook.perShare! + inputs.excessCapital / inputs.shares!, 6);
    const note = defaults.notes.find((n) => n.startsWith("Starting ROTCE"))!;
    expect(note).toContain(`on average tangible common equity held at the ${(defaults.settings.capitalTarget! * 100).toFixed(2)}% CET1 target`);
    expect(note).toContain(`On all tangible common equity it would be ${(f.starting.value! * 100).toFixed(1)}%`);
  });

  it("with a shortfall below the requirement: the base is larger, the ROTCE lower, and the shortfall comes off the value at face", () => {
    const company = jpmCompany();
    const block = company.sector!;
    if (block.kind !== "bank") throw new Error("bank");
    // Every year's CET1 half a point below its requirement (11.5% at 2025).
    for (const year of block.annual) {
      const rwa = year.riskWeightedAssets!.value;
      const required = year.requiredCet1Ratio?.value ?? 0.115;
      year.cet1Capital = { ...year.cet1Capital!, value: (required - 0.005) * rwa };
      year.cet1Ratio = { ...year.cet1Ratio!, value: required - 0.005 };
    }
    const context = withPeers(bare());
    const { defaults, results } = run(company, quote, context);
    const f = results.figures!;
    expect(results.capital.excessAdded).toBeCloseTo(-0.005 * f.riskWeightedAssets!, 0);
    const held = returnsAtTarget(f, defaults.settings.capitalTarget, f.requiredCet1Ratio, excessYieldRate(context.reference.riskFreeRate));
    expect(held.rotce.closingBook).toBeCloseTo(f.tangibleCommonEquity! + 0.005 * f.riskWeightedAssets!, 0);
    expect(defaults.settings.startingReturn).toBeLessThan(f.starting.value!);
    const inputs = results.inputs!;
    const onBook = valueExcessReturn({ ...inputs, excessCapital: 0 });
    if (!onBook.ok || !results.excessReturn.ok) throw new Error("valued");
    expect(results.excessReturn.perShare).toBeCloseTo(onBook.perShare! + inputs.excessCapital / inputs.shares!, 6);
  });
});

describe("brokers whose leverage ratio binds: no CET1 target, the book and the return on all TCE", () => {
  it.each(["SCHW", "RJF"])("%s: no target, nothing added at face, the start on all tangible common equity", (ticker) => {
    const c = bankCase(ticker);
    const f = c.results.figures!;
    expect(c.defaults.settings.capitalTarget).toBeNull();
    expect(c.defaults.settings.addExcessCapital).toBe(false);
    expect(c.results.capital.excessAdded).toBe(0);
    expect(c.results.inputs!.book).toBe(f.tangibleCommonEquity);
    expect(c.defaults.settings.startingReturn).toBeCloseTo(f.starting.value!, 12);
    expect(c.defaults.fieldNotes!.capitalTarget).toMatch(/^No CET1 target: .+ leverage ratio, not CET1/);
  });

  it("RJF starts back at 22.4%, and SCHW's excess return is no longer a 40% return on a reduced book", () => {
    expect(bankCase("RJF").defaults.settings.startingReturn.toFixed(3)).toBe("0.224");
    const schw = bankCase("SCHW");
    const er = schw.results.excessReturn;
    if (!er.ok) throw new Error(er.reason);
    // Year 1's earnings are the start on all TCE, near the filed net income to common, not a fraction of it.
    expect(er.years[0]!.earnings / schw.results.figures!.netIncomeToCommon!).toBeGreaterThan(0.9);
    expect(er.perShare).toBeGreaterThan(18.64 * 2);
  });
});

describe("the book valued and the return read on it share one basis, for every bank", () => {
  it.each(BANKS)("%s", (ticker) => {
    const { context, defaults, results } = bankCase(ticker);
    const f = results.figures;
    if (!f || !results.inputs) return;
    const s = defaults.settings;
    const held = returnsAtTarget(f, s.capitalTarget, f.requiredCet1Ratio, excessYieldRate(context.reference.riskFreeRate));
    const atTarget = results.capital.excessAdded !== 0;
    // Capital is added at face only where every return read is on equity held at the target ...
    if (atTarget) expect(held.onTarget).toBe(true);
    // ... and the book is then the very book the latest return was read on; otherwise it is all TCE, as the return is.
    expect(results.inputs.book).toBeCloseTo(atTarget ? held.rotce.closingBook! : f.tangibleCommonEquity!, 0);
    expect(s.startingReturn).toBeCloseTo(atTarget || held.onTarget ? held.starting.value! : f.starting.value!, 12);
  });
});

describe("the excess's own yield, taken out of the starting earnings", () => {
  const M = 1e6;
  const context = withPeers(bare());
  const rate = context.reference.riskFreeRate * (1 - 0.21);

  it("with an excess: the average excess × the risk-free rate × (1 − 21%) comes out of the earnings, and the note gives the figure", () => {
    const { defaults, results } = run(jpmCompany(), quote, context);
    const f = results.figures!;
    expect(excessYieldRate(context.reference.riskFreeRate)).toBeCloseTo(rate, 15);
    // CET1 above the 12.5% target: FY2024 275,513 − 12.5% × 1,757,460; FY2025 288,469 − 12.5% × 1,981,692 ($ millions).
    const average = ((275_513 - 0.125 * 1_757_460 + (288_469 - 0.125 * 1_981_692)) / 2) * M;
    const held = returnsAtTarget(f, defaults.settings.capitalTarget, f.requiredCet1Ratio, rate);
    expect(held.excessYield!.averageAdded).toBeCloseTo(average, 0);
    expect(held.excessYield!.afterTax).toBeCloseTo(average * rate, 0);
    expect(held.rotce.earnings).toBeCloseTo(f.netIncomeToCommon! - average * rate, 0);
    // Without the take-out the start would be higher: the excess would earn once in the return and again at face.
    const gross = returnsAtTarget(f, defaults.settings.capitalTarget, f.requiredCet1Ratio);
    expect(defaults.settings.startingReturn).toBeCloseTo(held.starting.value!, 12);
    expect(defaults.settings.startingReturn).toBeLessThan(gross.starting.value!);
    const bn = (value: number) => `$${(value / 1e9).toFixed(1)}bn`;
    expect(defaults.fieldNotes!.startingReturn).toContain(`The excess's own yield is taken out of the earnings, so it is not counted twice: ${bn(average * rate)} after tax over FY 2025 (${bn(average)} average excess`);
  });

  it("with a shortfall: its funding cost at the same rate is added back", () => {
    const company = jpmCompany();
    const block = company.sector!;
    if (block.kind !== "bank") throw new Error("bank");
    for (const year of block.annual) {
      const rwa = year.riskWeightedAssets!.value;
      const required = year.requiredCet1Ratio?.value ?? 0.115;
      year.cet1Capital = { ...year.cet1Capital!, value: (required - 0.005) * rwa };
      year.cet1Ratio = { ...year.cet1Ratio!, value: required - 0.005 };
    }
    const { defaults, results } = run(company, quote, context);
    const f = results.figures!;
    const held = returnsAtTarget(f, defaults.settings.capitalTarget, f.requiredCet1Ratio, rate);
    expect(held.excessYield!.averageAdded).toBeLessThan(0);
    expect(held.rotce.earnings).toBeCloseTo(f.netIncomeToCommon! - held.excessYield!.averageAdded * rate, 0);
    expect(held.rotce.earnings!).toBeGreaterThan(f.netIncomeToCommon!);
    expect(defaults.fieldNotes!.startingReturn).toContain("The shortfall's funding cost is added back to the earnings");
  });
});
