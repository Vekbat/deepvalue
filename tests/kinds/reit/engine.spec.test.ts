// The REIT spec's behaviour around the arithmetic: defaults with no quote, no peers, no beta and no deals; the
// family cap rate held between 4% and 10%; the lead for towers, data centres, IRM and WY and its fallbacks; the
// comparables and deal bars once there are three; a REIT with no REIT lines saved; the checks, filing figures,
// memo facts and first-page figures. Market inputs are illustrative.

import { describe, expect, it } from "vitest";
import type { MarketQuote } from "@/data/providers/types";
import { sectorOf } from "@/data/sector";
import { KindDeal } from "@/data/precedents/kinds/types";
import { isNavMethod, readReit, REIT_FILING_FIGURES, reitPeerFigures, reitScreenFigures, reitSpec, reitSubtype, CAP_RATE_CAP, CAP_RATE_FLOOR, SUBTYPES } from "@/workspace/kinds/reit";
import type { KindContext, KindPeerFigures } from "@/workspace/kinds/types";
import { baseOnlyCompany, pldCompany, spgCompany } from "./engineFixture";

const bare = (ticker = "PLD", group: string | null = "Industrial REITs"): KindContext => ({
  ticker,
  group,
  deals: [],
  reference: { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423, peerBeta: null, peerBetaBasis: "", peers: [], peerFigures: {} },
});
const quote = (price: number): MarketQuote => ({ ticker: "PLD", price, marketCap: null, yearLow: price * 0.8, yearHigh: price * 1.1, asOf: "2026-12-10", source: "Illustrative" });
const peer = (ticker: string, figures: Record<string, number | null>): KindPeerFigures => ({ ticker, name: ticker, kind: "reit", price: 100, priceAsOf: "2026-12-10", figures });
const withPeers = (context: KindContext, peers: KindPeerFigures[]): KindContext => ({ ...context, reference: { ...context.reference, peerFigures: Object.fromEntries(peers.map((p) => [p.ticker, p])) } });
const run = (company = pldCompany(), q: MarketQuote | null = quote(125), context = bare()) => {
  const defaults = reitSpec.defaults(company, q, context);
  return { defaults, results: reitSpec.evaluate(company, q, defaults.settings, context) };
};
const deal = (id: string, capRate: number, priceToFfo: number): KindDeal => ({
  id,
  kind: "reit",
  target: id,
  acquirer: "Buyer",
  announced: "2025-01-01",
  filing: { cik: "0", accession: "0", form: "DEFM14A", filed: "2025-02-01", url: "" },
  equityValue: null,
  multiples: { capRate, priceToFfo },
  quotes: [],
});

describe("the property types", () => {
  it("sorts every REIT in the index by GICS sub-industry, with Realty Income and VICI as net lessors", () => {
    expect(reitSubtype("PLD", "Industrial REITs")).toBe("industrial");
    expect(reitSubtype("AMT", "Telecom Tower REITs")).toBe("tower");
    expect(reitSubtype("O", "Retail REITs")).toBe("netLease");
    expect(reitSubtype("VICI", "Hotel & Resort REITs")).toBe("netLease");
    expect(reitSubtype("ZZZ", null)).toBe("diversified");
    for (const type of ["tower", "dataCentre", "specialized", "timber"] as const) expect(SUBTYPES[type].lead).toBe("evToEbitda");
    expect(SUBTYPES.office.recurringCapexShare).toBe(0.2);
    expect(SUBTYPES.selfStorage.recurringCapexShare).toBe(0.05);
    expect(SUBTYPES.netLease.recurringCapexShare).toBe(0.02);
  });
});

describe("defaults", () => {
  it("open with no quote, no peers, no beta and no deals", () => {
    const { defaults, results } = run(pldCompany(), null);
    expect(defaults.settings.capRate).toBe(SUBTYPES.industrial.capRate);
    expect(defaults.settings.costOfEquity).toBeCloseTo(0.0501 + 0.0423, 12); // the market's beta of 1
    expect(defaults.fieldNotes?.costOfEquity).toContain("the market's 1.0 stands in");
    expect(defaults.notes.join(" ")).toContain("No peer figures are saved yet");
    expect(results.price).toBeNull();
    expect(results.valuation.nav.ok).toBe(true);
    // No peers: the type's conventional cap rate, and the headline says so.
    expect(results.headline.method).toBe("Net asset value at the property type's conventional cap rate (not a private-market appraisal)");
    expect(reitSpec.outputChecks(results, null).map((check) => check.id)).toEqual(["affoBelowFfo"]);
    expect(reitSpec.footballRows(results, bare(), null).map((row) => row.id)).toEqual(["nav", "dividendDiscount"]);
    expect(reitSpec.shareFigures(pldCompany(), results, null)).toMatchObject({ priceEarnings: null, priceToBook: null, dividendYield: null });
  });

  it("take the median of the family's implied cap rates between 4% and 10%, leaving the others out, and never the company's own", () => {
    const context = (rates: number[]) =>
      withPeers(bare("SPG", "Retail REITs"), [
        ...["FRT", "KIM", "REG"].slice(0, rates.length).map((t, i) => peer(t, { impliedCapRate: rates[i]! })),
        peer("SPG", { impliedCapRate: 0.2 }),
        peer("PLD", { impliedCapRate: 0.03 }), // industrial: not in the family
        peer("O", { impliedCapRate: 0.09 }), // a net lessor, though filed under retail
      ]);
    expect(reitSpec.defaults(spgCompany(), null, context([0.06, 0.065, 0.07])).settings.capRate).toBeCloseTo(0.065, 12);
    // Every peer outside the band: the property type's starting point, never a bound.
    expect(reitSpec.defaults(spgCompany(), null, context([0.11, 0.12, 0.13])).settings.capRate).toBe(SUBTYPES.retail.capRate);
    expect(reitSpec.defaults(spgCompany(), null, context([0.03, 0.035])).settings.capRate).toBe(SUBTYPES.retail.capRate);
    const one = reitSpec.defaults(spgCompany(), null, context([0.06]));
    expect(one.settings.capRate).toBe(SUBTYPES.retail.capRate);
    // One peer below the band (a 2.82% the market pays for growth) is left out and named; two retail peers remain, fewer
    // than three, so a mixed-type pool is only a stress.
    const left = reitSpec.defaults(spgCompany(), null, context([0.0282, 0.0449, 0.0719]));
    expect(left.settings.capRate).toBe(SUBTYPES.retail.capRate);
    expect(left.fieldNotes?.capRate).toContain("FRT 2.82% left out: outside 4% to 10%");
    expect(left.fieldNotes?.capRate).toContain("net lease group (O 9.00%) is shown only as a mixed-property sensitivity");
    // Two peers, one left out: one retail and one net lease remain, fewer than three, so the starting point, all named.
    const two = reitSpec.defaults(spgCompany(), null, context([0.0282, 0.0449]));
    expect(two.settings.capRate).toBe(SUBTYPES.retail.capRate);
    expect(two.fieldNotes?.capRate).toMatch(/KIM 4\.49%.*FRT 2\.82% left out/);
    expect([CAP_RATE_FLOOR, CAP_RATE_CAP]).toEqual([0.04, 0.1]);
  });
});

describe("the lead", () => {
  const tower = bare("PLD", "Telecom Tower REITs");

  it("is EV/EBITDA for towers, falling to P/AFFO and then NAV, and says why", () => {
    const none = run(pldCompany(), quote(125), tower).results;
    expect(none.settings.lead).toBe("evToEbitda");
    expect(isNavMethod(none.headline.method)).toBe(true);
    expect(none.headline.fellBack).toContain("Too few peers");

    const affoOnly = withPeers(tower, ["AMT", "CCI", "SBAC"].map((t, i) => peer(t, { priceToAffo: 20 + i, evToEbitda: null })));
    expect(run(pldCompany(), quote(125), affoOnly).results.headline.method).toBe("P/AFFO against peers");

    const full = withPeers(tower, ["AMT", "CCI", "SBAC"].map((t, i) => peer(t, { priceToAffo: 20 + i, evToEbitda: 18 + i })));
    const { results } = run(pldCompany(), quote(125), full);
    expect(results.headline).toMatchObject({ method: "EV/EBITDA against peers", fellBack: null });
    expect(results.headline.perShare).toBe(results.valuation.comps.evToEbitda!.mid);
    expect(reitSpec.outputChecks(results, quote(125)).map((check) => check.id)).toContain("valueToPrice");
  });

  it("falls from NAV to the peers' P/FFO, then the dividend discount, when there are no REIT lines", () => {
    const company = baseOnlyCompany();
    const alone = run(company, quote(125)).results;
    expect(alone.baseOnly).toBe(true);
    expect(alone.valuation.nav.ok).toBe(false);
    expect(alone.headline.method).toBe("FFO dividend discount");
    expect(alone.headline.fellBack).toContain("Net operating income");
    expect(reitSpec.outputChecks(alone, quote(125)).find((check) => check.id === "nav")?.ok).toBe(false);

    const peers = withPeers(bare(), ["EXR", "PSA", "CPT"].map((t, i) => peer(t, { priceToFfo: 18 + i })));
    expect(run(company, quote(125), peers).results.headline.method).toBe("P/FFO against peers");
  });
});

describe("timber (R4)", () => {
  const timber = bare("PLD", "Timber REITs");
  const full = withPeers(timber, ["AMT", "CCI", "SBAC"].map((t, i) => peer(t, { priceToAffo: 20 + i, evToEbitda: 18 + i, impliedCapRate: 0.05 + 0.005 * i, priceToNav: 1 + 0.1 * i })));

  it("runs no NAV check and draws no NAV row, as NAV on NOI is not meaningful; leads on EV/EBITDA as before", () => {
    expect(Object.entries(SUBTYPES).filter(([, type]) => !type.navApplies).map(([name]) => name)).toEqual(["timber"]);
    // A price far from NAV and an implied cap rate far outside the band: no check fails on them.
    const { results } = run(pldCompany(), quote(20), full);
    expect(results.subtype).toBe("timber");
    // The peers are towers: no timber peer, so the headline is indicative.
    expect(results.headline.method).toBe("EV/EBITDA against peers (indicative: no timber peer in the index)");
    const ids = reitSpec.outputChecks(results, quote(20)).map((check) => check.id);
    expect(ids).toContain("valueToPrice");
    for (const id of ["navToPrice", "impliedCapRate", "nav"]) expect(ids).not.toContain(id);
    const rows = reitSpec.footballRows(results, full, quote(20)).map((row) => row.id);
    expect(rows).toContain("evToEbitda");
    for (const id of ["nav", "impliedCapRate", "priceToNav", "dealCapRate"]) expect(rows).not.toContain(id);
    expect(reitSpec.memoFacts(results, pldCompany(), quote(20)).find((fact) => fact.label === "Net asset value per share")?.value).toMatch(/^Not meaningful for timber/);
  });

  it("falls past NAV to P/FFO where too few peers have EV/EBITDA or P/AFFO, and says why", () => {
    const thin = withPeers(timber, ["EXR", "PSA", "CPT"].map((t, i) => peer(t, { priceToFfo: 18 + i })));
    const { results } = run(pldCompany(), quote(125), thin);
    expect(results.headline.method).toBe("P/FFO against peers");
    expect(results.headline.fellBack).toContain("not meaningful for timber");
    // Every other property type keeps its NAV checks.
    expect(reitSpec.outputChecks(run(pldCompany(), quote(125)).results, quote(125)).map((check) => check.id)).toContain("navToPrice");
  });
});

describe("comparables and deals", () => {
  it("draw the peers' bars from three peers, not counting the company itself", () => {
    const peers = ["FRT", "KIM", "REG"].map((t, i) => peer(t, { priceToFfo: 14 + i, priceToAffo: 17 + i, evToEbitda: 15 + i, impliedCapRate: 0.06 + 0.005 * i, priceToNav: 0.9 + 0.1 * i, dividendYield: 0.05 }));
    const context = withPeers(bare("SPG", "Retail REITs"), [...peers, peer("SPG", { priceToFfo: 99 })]);
    const { results } = run(spgCompany(), quote(180), context);
    expect(results.valuation.comps.peers.map((p) => p.ticker)).toEqual(["FRT", "KIM", "REG"]);
    const ids = reitSpec.footballRows(results, context, quote(180)).map((row) => row.id);
    expect(ids).toEqual(["market", "nav", "dividendDiscount", "evToEbitda", "priceToFfo", "priceToAffo", "impliedCapRate", "priceToNav"]);
  });

  it("draw deal bars from three REIT deals and none from two", () => {
    const two = { ...bare(), deals: [deal("a", 0.05, 18), deal("b", 0.055, 20)] };
    expect(reitSpec.footballRows(run(pldCompany(), quote(125), two).results, two, quote(125)).some((row) => row.method === "precedents")).toBe(false);
    const three = { ...bare(), deals: [deal("a", 0.05, 18), deal("b", 0.055, 20), deal("c", 0.06, 22)] };
    const rows = reitSpec.footballRows(run(pldCompany(), quote(125), three).results, three, quote(125));
    expect(rows.filter((row) => row.method === "precedents").map((row) => row.id)).toEqual(["dealCapRate", "dealPriceToFfo"]);
  });

  it("give every multiple and the regression's drivers as a peer, and price-free drivers without a price", () => {
    const figures = reitPeerFigures(pldCompany(), 125);
    for (const multiple of reitSpec.compsMultiples) expect(figures[multiple.id], multiple.id).toEqual(expect.any(Number));
    for (const driver of ["noiGrowth", "ffoGrowth", "debtToGrossAssets", "netDebtToEbitda", "payoutRatio", "affoPayoutRatio"]) expect(figures[driver], driver).toEqual(expect.any(Number));
    const unpriced = reitPeerFigures(pldCompany(), null);
    expect(unpriced.priceToFfo).toBeNull();
    expect(unpriced.debtToGrossAssets).toBe(figures.debtToGrossAssets);
    expect(reitSpec.compsMultiples.map((m) => m.id)).toEqual(["priceToFfo", "priceToAffo", "impliedCapRate", "dividendYield", "priceToNav", "evToEbitda"]);
  });
});

describe("checks and the pages' figures", () => {
  it("flags NAV far from the price, and an implied cap rate outside 2% to 12%, with the driver", () => {
    const { results } = run(pldCompany(), quote(400));
    const checks = Object.fromEntries(reitSpec.outputChecks(results, quote(400)).map((check) => [check.id, check]));
    expect(checks.navToPrice!.ok).toBe(false);
    expect(checks.navToPrice!.message).toContain("the price implies on in-place NOI");
    expect(checks.impliedCapRate!.ok).toBe(false);
  });

  it("gives the filing check its thirteen figures, each read or null", () => {
    const company = pldCompany();
    expect(reitSpec.filingCheckFigures).toHaveLength(13);
    expect(new Set(reitSpec.filingCheckFigures.map((figure) => figure.id)).size).toBe(13);
    for (const figure of reitSpec.filingCheckFigures) expect(figure.read(company), figure.id).not.toBeNull();
    const base = baseOnlyCompany();
    expect(reitSpec.filingCheckFigures.find((figure) => figure.id === "rentalRevenue")!.read(base)).toBeNull();
  });

  it("uses the 10-K's FFO a share for its last fiscal year only, and the derived figure where the 10-K prints none", () => {
    const printed = run(spgCompany(), quote(180), bare("SPG", "Retail REITs"));
    expect(printed.results.valuation.perShare.ffoBasis).toBe("reported");
    expect(printed.defaults.notes.join(" ")).toContain("use FFO per share as the 10-K reports it for fiscal 2025: $12.34 (as printed; 0001104659-26-019419). Ours for the same year is $10.22");
    // Crown Castle's 10-K prints no FFO: the derived figure, and the note says why.
    // (The fixture's own tagged FFO lines are taken off: a filing that tags FFO would be read.)
    const none = spgCompany();
    const lines = sectorOf(none.sector, "reit")!;
    none.identity = { ...none.identity, ticker: "CCI" };
    none.sector = { ...lines, annual: lines.annual.map((year) => ({ ...year, reportedFfo: null, reportedFfoPerShare: null })) };
    const cci = run(none, quote(180), bare("CCI", "Telecom Tower REITs"));
    expect(cci.results.valuation.perShare.ffoBasis).toBe("derived");
    expect(cci.results.reportedFfo).toMatchObject({ perShare: null, basis: "none" });
    expect(cci.defaults.notes.join(" ")).toContain("use our derived FFO per share and unit: The 10-K prints no FFO or AFFO");
    // A 10-K figure for a year that is not the company's last is not used.
    const later = spgCompany();
    const block = sectorOf(later.sector, "reit")!;
    later.sector = { ...block, annual: block.annual.slice(0, -1).map((year) => ({ ...year, reportedFfo: null, reportedFfoPerShare: null })) };
    const stale = run(later, quote(180), bare("SPG", "Retail REITs"));
    expect(stale.results.valuation.perShare.ffoBasis).toBe("derived");
    expect(stale.results.reportedFfo.reason).toContain("is for fiscal 2025, not the last fiscal year");
  });

  it("reads from the 10-K's words what no XBRL fact gives: DLR's and BXP's dividends, IRM's storage costs; WELL's intangibles once", () => {
    const as = (ticker: string) => {
      const company = spgCompany();
      const lines = sectorOf(company.sector, "reit")!;
      company.identity = { ...company.identity, ticker };
      company.sector = { ...lines, ltm: null, annual: lines.annual.map((year) => ({ ...year, dividendsDeclaredPerShare: null })) };
      return company;
    };
    const dlr = readReit(as("DLR"));
    expect(dlr.figures.dividendsPerShare).toBe(4.88);
    expect(dlr.sources.dividendsPerShare?.source).toMatchObject({ kind: "document", quote: "Annual rate of dividend per share $ 1.31250 $ 1.46250 $ 1.30000 $ 4.88000" });
    expect(REIT_FILING_FIGURES.find((figure) => figure.id === "dividendsDeclaredPerShare")!.read(as("BXP"))?.value).toBe(3.36);
    // IRM: NOI on storage rental less its facilities costs, not less the cost of sales its services share.
    const irm = readReit(as("IRM"));
    expect(irm.figures.propertyOperatingCosts).toBe(1_193_214_000);
    expect(irm.figures.noi).toBe(irm.figures.rentalRevenue! - 1_193_214_000);
    expect(irm.sources.noi?.source).toMatchObject({ kind: "derived", formula: "Rental revenue − property operating costs (from the 10-K's words)" });
    // The filing check compares the same NOI.
    expect(REIT_FILING_FIGURES.find((figure) => figure.id === "netOperatingIncome")!.read(as("IRM"))?.value).toBe(irm.figures.noi);
    // WELL: the lease intangibles are inside real property, so the NAV does not take them off again.
    const withIntangibles = (ticker: string) => {
      const company = as(ticker);
      const sheets = company.annual.balanceSheets;
      const last = sheets.at(-1)!;
      company.annual = { ...company.annual, balanceSheets: [...sheets.slice(0, -1), { ...last, intangibleAssets: { value: 908.7e6, source: { kind: "derived", formula: "Illustrative" } } }] };
      return company;
    };
    const well = readReit(withIntangibles("WELL"));
    expect(well.figures.intangibleAssets).toBe(0);
    expect(well.sources.intangibleAssets?.source.kind === "derived" && well.sources.intangibleAssets.source.formula).toContain("under real property owned");
    expect(readReit(withIntangibles("SPG")).figures.intangibleAssets).toBe(908.7e6);
  });

  it("takes gains on selling real estate out of EBITDA, for WY's timberlands as for any other", () => {
    const as = (ticker: string) => {
      const company = spgCompany();
      const lines = sectorOf(company.sector, "reit")!;
      company.identity = { ...company.identity, ticker };
      const gain = { value: 266e6, source: { kind: "derived" as const, formula: "Illustrative" } };
      company.sector = { ...lines, ltm: null, annual: lines.annual.map((year) => ({ ...year, gainsOnSale: gain })) };
      return company;
    };
    const wy = readReit(as("WY"));
    const spg = readReit(as("SPG"));
    // EBITDAre is built from pre-tax income, which carries every gain: the REIT line comes off for every REIT alike.
    expect(spg.figures.ebitda).toBeCloseTo(wy.figures.ebitda!, 0);
    expect(wy.sources.ebitda?.source.kind === "derived" && wy.sources.ebitda.source.formula).toContain("gains on selling real estate $266m");
    expect(spg.sources.ebitda?.source.kind === "derived" && spg.sources.ebitda.source.formula).toContain("EBITDAre (Nareit), built");
  });

  it("says whether the derived FFO adds back the real estate's depreciation or the whole total", () => {
    const notes = (ticker: string, cited = false) => {
      const company = spgCompany();
      company.identity = { ...company.identity, ticker };
      if (cited) {
        // The line as a cited rule files it: read from the filing's own instance.
        const lines = sectorOf(company.sector, "reit")!;
        const filed = (value: number) => ({ value, source: { kind: "reported" as const, taxonomy: "filing", tag: "us-gaap:DepreciationNonproduction", filing: 0, end: "2025-12-31" } });
        const cite = <T extends { realEstateDepreciation?: unknown }>(year: T) => ({ ...year, realEstateDepreciation: filed(654.1e6) });
        company.sector = { ...lines, ltm: null, annual: lines.annual.map(cite) };
      }
      return reitSpec.defaults(company, null, bare(ticker)).notes.join(" ");
    };
    expect(notes("UDR", true)).toContain("adds back the real estate's depreciation as the filing separates it: real estate depreciation and amortization (UDR tags");
    expect(notes("SPG")).toContain("overstates FFO by that much: the filing does not separate the real estate's.");
    // A REIT whose 10-K separates it, for a period whose figure is the total (EQIX's 10-Qs do not tag the part).
    expect(notes("EQIX")).toContain("the 10-K separates the real estate's (depreciation and amortization less the amortization of intangible assets), but the quarterly reports");
  });

  it("leads IRM on EV/EBITDA, as WY, with NAV beside and a note on why a property NAV misprices it", () => {
    const irm = SUBTYPES[reitSubtype("IRM", "Other Specialized REITs")];
    expect(irm).toMatchObject({ lead: "evToEbitda", navApplies: true });
    expect(irm.note).toContain("records storage, data centres and a services business");
    expect(irm.note).toContain("misprices it");
    expect(SUBTYPES[reitSubtype("WY", "Timber REITs")].lead).toBe("evToEbitda");
  });

  it("keeps the legacy REIT adapter separate from screens when trailing earnings are absent", () => {
    const company = spgCompany();
    const { results } = run(company, quote(180), bare("SPG", "Retail REITs"));
    const facts = reitSpec.memoFacts(results, company, quote(180));
    expect(new Set(facts.map((fact) => fact.group))).toEqual(new Set(["Valuation", "Earnings", "Balance sheet", "Assumptions"]));
    const reported = facts.find((fact) => fact.label === "FFO per share as reported (fiscal 2025)");
    expect(reported?.value).toContain("$12.34; ours for the year $10.22 (-17.2%)");
    expect(reported?.source).toBeDefined();
    const share = reitSpec.shareFigures(company, results, quote(180));
    expect(share.priceEarnings).toBe(results.valuation.multiples.priceToFfo);
    expect(reitScreenFigures(company, results)).toMatchObject({ priceEarnings: null, priceToFfo: 180 / 12.34 });
    expect(share.returnOnEquity).toEqual(expect.any(Number));
  });
});
