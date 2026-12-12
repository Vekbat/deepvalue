// K5 round 3 (banker review 1): the REIT spec on the saved companies, rule by rule.

import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { REIT_REPORTED_FFO } from "@/data/sector/text/reitFfo";
import { capRateDefault, evToEbitdaPeersOf, HEALTH_CARE_SEGMENTS, MIN_CAP_RATE_PEERS, peerPeriodEnd, readReit, reitPeerFigures, reitSpec, RUN_RATE_THRESHOLD, SHRINKING_NOI, SUBTYPES } from "@/workspace/kinds/reit";
import { reitFilingText } from "../../../scripts/precedents/reit";
import { meaningful, MEANINGFUL_MULTIPLE } from "@/components/tabs/reit/cells";
import { evGridColumns, evGridRows } from "@/components/tabs/reit/navTables";
import { driverRows, peerRows, periodLag } from "@/components/tabs/reit/compsTables";
import { longDate } from "@/workspace/format";
import { enterpriseRange, evGrid } from "@/engines/reit";

const cachedFiling = (url: string): string | null => {
  const path = join(process.env.EDGAR_CACHE_DIR ?? join(homedir(), "deepvalue-work", "edgar-cache"), `${createHash("sha256").update(url).digest("hex").slice(0, 32)}.json`);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as string) : null;
};

const snapshotOf = async (ticker: string) => (await import(`@/data/demo/${ticker}.json`)).default as unknown as { financials: CompanyFinancials; quote: MarketQuote | null };

describe("AMT's dividends per share", () => {
  it("are its last four declared quarters as tagged, added up and named: no filing tags a twelve-month figure", async () => {
    const { financials } = await snapshotOf("AMT");
    const read = readReit(financials);
    expect(read.period?.isLtm).toBe(true);
    expect(read.figures.dividendsPerShare).toBeCloseTo(1.7 + 1.7 + 1.79 + 1.79, 6);
    const source = read.sources.dividendsPerShare?.source;
    expect(source?.kind).toBe("derived");
    expect(source?.kind === "derived" && source.formula).toContain("the four quarters to 2026-09-30 as tagged, added up (Q4 2025 1.7000 + Q1 2026 1.7000 + Q2 2026 1.7900 + Q3 2026 1.7900)");
  });
});

describe("the run rate", () => {
  it("is the NAV's NOI where the latest quarter's × 4 is more than 5% above the twelve months', and not otherwise", async () => {
    for (const ticker of ["WELL", "VTR", "PSA"]) {
      const read = readReit((await snapshotOf(ticker)).financials);
      expect(read.navNoi.basis, ticker).toBe("runRate");
      expect(read.navNoi.value).toBeCloseTo(read.navNoi.quarter!.noi * 4, 6);
      expect(read.navNoi.value! / read.navNoi.twelveMonths!).toBeGreaterThan(1 + RUN_RATE_THRESHOLD);
      expect(read.navNoi.twelveMonths).toBe(read.figures.noi);
      expect(read.navNoi.note).toContain("not the twelve months'");
    }
    // BXP's is 4.8% above: the twelve months stand. IRM's NOI rests on its 10-K's words, with no quarter on the same lines.
    for (const ticker of ["BXP", "IRM", "SPG"]) {
      const read = readReit((await snapshotOf(ticker)).financials);
      expect(read.navNoi.basis, ticker).toBe("twelveMonths");
      expect(read.navNoi.value).toBe(read.figures.noi);
    }
    expect(readReit((await snapshotOf("IRM")).financials).navNoi.note).toContain("no quarter's NOI is read on the same lines");
  });

  it("takes the NAV and the implied cap rate on the same NOI, so the NAV at the implied cap rate is the price", async () => {
    const { financials, quote } = await snapshotOf("WELL");
    const context = { ticker: "WELL", group: "Health Care REITs", deals: [], reference: { riskFreeRate: 0.045, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.045, peerBeta: 1, peerBetaBasis: "test", peers: [], peerFigures: {} } };
    const defaults = reitSpec.defaults(financials, quote, context as never);
    const results = reitSpec.evaluate(financials, quote, defaults.settings, context as never);
    expect(results.valuation.nav.capitalisedNoi).toBe(results.navNoi.value);
    const implied = results.valuation.impliedCapRate!;
    const atImplied = reitSpec.evaluate(financials, quote, { ...defaults.settings, capRate: implied }, context as never);
    expect(atImplied.valuation.nav.perShare).toBeCloseTo(quote!.price, 6);
  });
});

describe("AFFO as reported", () => {
  it("is what P/AFFO and the payout to AFFO are on where the 10-K prints it, ours beside it", async () => {
    const { financials, quote } = await snapshotOf("AMT");
    const context = { ticker: "AMT", group: "Specialized REITs", deals: [], reference: { riskFreeRate: 0.045, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.045, peerBeta: 1, peerBetaBasis: "test", peers: [], peerFigures: {} } };
    const results = reitSpec.evaluate(financials, quote, reitSpec.defaults(financials, quote, context as never).settings, context as never);
    expect(results.reportedAffo).toMatchObject({ basis: "computed", fiscalYear: 2025, accession: "0001053507-26-000035" });
    expect(results.valuation.perShare.affo).toBeCloseTo(10.7553, 4);
    expect(results.valuation.perShare.affoBasis).toBe("reported");
    expect(results.valuation.multiples.priceToAffo).toBeCloseTo(quote!.price / 10.7553, 6);
    expect(results.reportedAffo.oursPerShare).toBe(results.valuation.perShare.affoDerived);
    expect(reitSpec.defaults(financials, quote, context as never).notes.join(" ")).toContain("P/AFFO and the payout to AFFO use AFFO per share as the 10-K reports it for fiscal 2025");
    // BXP prints none: P/AFFO stays on ours. (CCI's is read from its fourth-quarter release since round 4.)
    const bxp = await snapshotOf("BXP");
    const bxpResults = reitSpec.evaluate(bxp.financials, bxp.quote, reitSpec.defaults(bxp.financials, bxp.quote, context as never).settings, context as never);
    expect(bxpResults.valuation.perShare.affoBasis).toBe("derived");
    expect(bxpResults.reportedAffo.basis).toBe("none");
  });
});

describe("EBITDA for EV/EBITDA", () => {
  it("is the 10-K's EBITDAre where it states it (HST, INVH, MAA), the year's standing for the twelve months", async () => {
    for (const [ticker, amount, quote] of [
      ["HST", 1_731e6, "EBITDAre $ 1,731 $ 1,726 0.3 %"],
      ["INVH", 1_505_803e3, "EBITDA re 1,505,803 1,332,642 1,372,715"],
      ["MAA", 1_198_071e3, "EBITDA re 1,198,071 1,236,097"],
    ] as const) {
      const read = readReit((await snapshotOf(ticker)).financials);
      expect(read.figures.ebitda, ticker).toBe(amount);
      const source = read.sources.ebitda?.source;
      expect(source?.kind === "derived" && source.formula, ticker).toContain(quote);
    }
  });

  it("is otherwise built on the Nareit definition, gains on sale and the joint ventures' income taken out, for the named REITs and every EV/EBITDA lead", async () => {
    for (const ticker of ["BXP", "REG", "UDR", "PLD", "FRT", "DOC", "EXR", "AMT", "CCI", "SBAC", "DLR", "EQIX", "IRM", "WY"]) {
      const read = readReit((await snapshotOf(ticker)).financials);
      const source = read.sources.ebitda?.source;
      expect(source?.kind === "derived" && source.formula, ticker).toContain("EBITDAre (Nareit), built");
      expect(source?.kind === "derived" && source.formula, ticker).toMatch(/equity-method/);
    }
  });
});

describe("the cap rate the defaults start from", () => {
  const ctx = (ticker: string, group: string, peers: [string, number][]) => ({
    ticker,
    group,
    deals: [],
    reference: {
      riskFreeRate: 0.045,
      riskFreeAsOf: "2026-12-07",
      equityRiskPremium: 0.045,
      peerBeta: 1,
      peerBetaBasis: "test",
      peers: peers.map(([t]) => t),
      peerFigures: Object.fromEntries(peers.map(([t, capRate]) => [t, { ticker: t, name: t, kind: "reit" as const, price: 100, priceAsOf: "2026-12-10", figures: { impliedCapRate: capRate } }])),
    },
  });

  it("needs three peers of the same type; INVH, with none, uses apartments as sensitivity only", () => {
    const invh = capRateDefault("INVH", "singleFamily", ctx("INVH", "Single-Family Residential REITs", [["MAA", 0.06], ["CPT", 0.055], ["UDR", 0.058], ["ESS", 0.05], ["VMRK", 0.057], ["PSA", 0.045]]) as never);
    expect(invh.basis).toBe("convention");
    expect(invh.capRate).toBe(SUBTYPES.singleFamily.capRate);
    expect(invh.scenarios?.[0]?.capRate).toBeCloseTo(0.057, 12); // median of 5.0, 5.5, 5.7, 5.8, 6.0: the storage peer is not pooled
    expect(invh.note).toContain("multi-family residential group (MAA 6.00%, CPT 5.50%, UDR 5.80%, ESS 5.00%, VMRK 5.70%)");
    // Retail with three: its own median.
    const spg = capRateDefault("SPG", "retail", ctx("SPG", "Retail REITs", [["FRT", 0.06], ["KIM", 0.065], ["REG", 0.07], ["O", 0.09]]) as never);
    expect(spg).toMatchObject({ basis: "sameType", capRate: 0.065 });
    // Office has no nearest type: BXP with one office peer starts from the convention.
    const bxp = capRateDefault("BXP", "office", ctx("BXP", "Office REITs", [["ARE", 0.08], ["SPG", 0.06]]) as never);
    expect(bxp).toMatchObject({ basis: "convention", capRate: SUBTYPES.office.capRate });
    expect(bxp.note).toContain("Low confidence");
    expect(MIN_CAP_RATE_PEERS).toBe(3);
  });

  it("splits health care by the segment each 10-K's NOI leads with, separating the health care and net lease sensitivities", () => {
    const well = capRateDefault("WELL", "healthCare", ctx("WELL", "Health Care REITs", [["VTR", 0.055], ["DOC", 0.065], ["O", 0.062], ["VICI", 0.07]]) as never);
    expect(well.basis).toBe("convention");
    expect(well.capRate).toBe(SUBTYPES.healthCare.capRate);
    expect(well.scenarios).toEqual([
      { label: "Same lead segment", tickers: ["VTR"], capRate: 0.055 },
      { label: "Same property type", tickers: ["VTR", "DOC"], capRate: expect.closeTo(0.06, 12) },
      { label: "Mixed property types", tickers: ["VTR", "DOC", "O", "VICI"], capRate: expect.closeTo(0.0635, 12) },
    ]);
    expect(well.note).toContain("WELL senior housing operating");
    expect(well.note).toContain("DOC outpatient medical and lab");
    expect(well.note).toContain("fewer than 3 peers share WELL's (1)");
  });

  it("finds each health care segment passage in its 10-K", () => {
    for (const [ticker, segment] of Object.entries(HEALTH_CARE_SEGMENTS)) {
      const html = cachedFiling(segment.url);
      if (html === null) continue;
      expect(reitFilingText(html).includes(segment.quote), ticker).toBe(true);
      expect(REIT_REPORTED_FFO.find((entry) => entry.ticker === ticker)?.accession).toBe(segment.accession);
    }
  });

  it("starts NOI and FFO growth from the last year's where NOI fell more than 3% (ARE), else the type's", async () => {
    const { financials, quote } = await snapshotOf("ARE");
    const trailing = reitSpec.defaults(financials, quote, ctx("ARE", "Office REITs", []) as never);
    expect(trailing.settings.noiGrowth).toBeLessThan(SHRINKING_NOI);
    expect(trailing.settings.dividendGrowth).toBe(trailing.settings.noiGrowth);
    expect(trailing.fieldNotes?.noiGrowth).toContain("below -3%, so it stands in for the office type's long-run 1.0%");
    const pld = await snapshotOf("PLD");
    expect(reitSpec.defaults(pld.financials, pld.quote, ctx("PLD", "Industrial REITs", []) as never).settings.noiGrowth).toBe(SUBTYPES.industrial.noiGrowth);
  });
});

describe("EV/EBITDA against peers", () => {
  const p = (ticker: string, evToEbitda: number | null) => ({ ticker, figures: { evToEbitda } });
  it("takes the same type's median where three have one, else the whole set with the same type shown beside", () => {
    const spg = evToEbitdaPeersOf("SPG", "retail", [p("FRT", 16), p("KIM", 15), p("REG", 17), p("O", 14), p("VICI", 13), p("BXP", 12)]);
    expect(spg.basis).toBe("sameType");
    expect(spg.peers.map((peer) => peer.ticker)).toEqual(["FRT", "KIM", "REG"]);
    const dlr = evToEbitdaPeersOf("DLR", "dataCentre", [p("EQIX", 27), p("IRM", 20), p("AMT", 19), p("CCI", 18), p("SBAC", 21), p("PLD", 25)]);
    expect(dlr.basis).toBe("all");
    expect(dlr.peers).toHaveLength(6);
    expect(dlr.sameType).toEqual([{ ticker: "EQIX", evToEbitda: 27 }]);
    expect(dlr.note).toBe("Fewer than 3 data centre peers have an EV/EBITDA (EQIX 27.0x), so it is taken against all 6 peers, 18.0x to 27.0x; the same type's figures are shown beside.");
  });

  it("is what the comparables range uses", async () => {
    const { financials, quote } = await snapshotOf("SPG");
    const peers = [["FRT", 16], ["KIM", 15], ["REG", 17], ["O", 30], ["VICI", 30], ["BXP", 30]] as const;
    const context = {
      ticker: "SPG",
      group: "Retail REITs",
      deals: [],
      reference: { riskFreeRate: 0.045, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.045, peerBeta: 1, peerBetaBasis: "test", peers: peers.map(([t]) => t), peerFigures: Object.fromEntries(peers.map(([t, ev]) => [t, { ticker: t, name: t, kind: "reit" as const, price: 100, priceAsOf: "2026-12-10", figures: { evToEbitda: ev } }])) },
    };
    const results = reitSpec.evaluate(financials, quote, reitSpec.defaults(financials, quote, context as never).settings, context as never);
    expect(results.evToEbitdaPeers.basis).toBe("sameType");
    expect(results.valuation.comps.evToEbitda!.statistics.median).toBe(16);
  });
});

describe("VICI's NOI", () => {
  it("is on the cash its leases pay: the non-cash leasing and financing income its cash flow statement takes off", async () => {
    const read = readReit((await snapshotOf("VICI")).financials);
    const nonCash = read.figures.straightLineRent!;
    expect(nonCash).toBe(537_777_000); // the twelve months to 2026-09-30: 523.9m for 2025, + 406.9m, − 393.1m (year to date)
    const source = read.sources.noi?.source;
    expect(source?.kind === "derived" && source.formula).toContain("Cash NOI");
    expect(source?.kind === "derived" && source.formula).toContain("Non-cash leasing and financing adjustments ( 523,920 )");
    expect(read.figures.noi).toBeCloseTo(read.figures.rentalRevenue! - read.figures.propertyOperatingCosts! - nonCash, 0);
    // No other REIT's NOI is put on cash.
    const o = readReit((await snapshotOf("O")).financials);
    expect(o.sources.noi?.source.kind === "derived" && o.sources.noi.source.formula).not.toContain("Cash NOI");
  });
});

describe("the headline's words", () => {
  it("say NAV is at peers' implied cap rates (relative value), or the convention, never an appraisal", async () => {
    const { financials, quote } = await snapshotOf("SPG");
    const peers = [["FRT", 0.06], ["KIM", 0.065], ["REG", 0.07]] as const;
    const context = {
      ticker: "SPG",
      group: "Retail REITs",
      deals: [],
      reference: { riskFreeRate: 0.045, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.045, peerBeta: 1, peerBetaBasis: "test", peers: peers.map(([t]) => t), peerFigures: Object.fromEntries(peers.map(([t, c]) => [t, { ticker: t, name: t, kind: "reit" as const, price: 100, priceAsOf: "2026-12-10", figures: { impliedCapRate: c } }])) },
    };
    const defaults = reitSpec.defaults(financials, quote, context as never).settings;
    expect(reitSpec.evaluate(financials, quote, defaults, context as never).headline.method).toBe("Net asset value at peers' implied cap rates (relative value, not a private-market appraisal)");
    // A cap rate the user sets is named as such.
    expect(reitSpec.evaluate(financials, quote, { ...defaults, capRate: 0.08 }, context as never).headline.method).toBe("Net asset value at the cap rate set (not a private-market appraisal)");
  });
});

describe("P/FFO and P/AFFO above 40x", () => {
  it("show not meaningful, with the figure in the note; other multiples and lower figures are untouched", () => {
    const cell = (value: number) => ({ value, kind: "multiple" as const, decimals: 1, source: { kind: "model" as const, formula: "Share price ÷ FFO per share and unit" } });
    const high = meaningful(cell(53.2), "priceToFfo");
    expect(high).toMatchObject({ value: null, display: "not meaningful" });
    expect(high.source.kind === "model" && high.source.formula).toBe("Share price ÷ FFO per share and unit. P/FFO of 53.2x is above 40x, so it is shown as not meaningful");
    expect(meaningful(cell(40), "priceToAffo").value).toBe(40);
    expect(meaningful(cell(95), "evToEbitda").value).toBe(95);
    expect(MEANINGFUL_MULTIPLE).toBe(40);
  });
});

describe("the EV/EBITDA sensitivity on the Cap rate tab", () => {
  it("values each share at two turns either side of the peers' median and EBITDA ±5%, the same arithmetic as the comparables", () => {
    const grid = evGrid(20, 1000, 4000, 100)!;
    expect(grid.multiples).toEqual([18, 19, 20, 21, 22]);
    expect(grid.perShare[1]![2]).toBe((20 * 1000 - 4000) / 100);
    expect(grid.perShare[2]![0]).toBeCloseTo((18 * 1050 - 4000) / 100, 9);
    expect(evGrid(null, 1000, 4000, 100)).toBeNull();
    const columns = evGridColumns(grid);
    expect(columns.filter((column) => column.base).map((column) => column.label)).toEqual(["20.0x"]);
    const rows = evGridRows(grid, 1000e6);
    expect(rows.map((row) => row.label)).toEqual(["EBITDA −5%", "EBITDA for real estate", "EBITDA +5%"]);
    expect(rows[1]!.cells![2]).toMatchObject({ value: 160, base: true });
  });

  it("matches the comparables' EV/EBITDA median value where it leads", () => {
    const range = enterpriseRange([18, 20, 22], 1000, 4000, 100)!;
    expect(evGrid(range.statistics.median, 1000, 4000, 100)!.perShare[1]![2]).toBeCloseTo(range.mid, 12);
  });
});

describe("the debt maturity ladder", () => {
  const ladder = async (ticker: string) => {
    const read = readReit((await snapshotOf(ticker)).financials);
    return { read, years: Object.values(read.maturities as unknown as Record<string, number | null>) };
  };

  it("is read where AMT, DLR and KIM tag it under their own names, the operating partnership or debt types", async () => {
    // Each sums to the principal the 10-K's maturity table states.
    const total = (years: (number | null)[]) => years.reduce((sum: number, year) => sum + (year ?? 0), 0);
    expect(total((await ladder("AMT")).years)).toBeCloseTo(37_434.9e6, -3);
    expect(total((await ladder("DLR")).years)).toBeCloseTo(18_556_770e3, -3);
    expect(total((await ladder("KIM")).years)).toBeCloseTo(8_245.4e6, -3);
  });

  it("is the 10-K's stated table where none is tagged (O, EXR), as at the fiscal year's end", async () => {
    const o = await ladder("O");
    expect(o.years).toEqual([2_903.8e6, 3_720.3e6, 3_712.1e6, 3_504.7e6, 2_473.3e6, 12_801.9e6].map((v) => expect.closeTo(v, 0)));
    const source = o.read.maturitySources.year1?.source;
    expect(source?.kind === "derived" && source.formula).toContain("as at 2025-12-31, the 10-K's schedule");
    const exr = await ladder("EXR");
    expect(exr.years.at(-1)).toBe(4_699_078_000); // 2031 to 2035 and thereafter
  });

  it("says why BXP's is empty, in words its 10-K holds", async () => {
    const { financials, quote } = await snapshotOf("BXP");
    expect((await ladder("BXP")).years.every((year) => year === null)).toBe(true);
    const results = reitSpec.evaluate(financials, quote, reitSpec.defaults(financials, quote, { ticker: "BXP", group: "Office REITs", deals: [], reference: { riskFreeRate: 0.045, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.045, peerBeta: 1, peerBetaBasis: "test", peers: [], peerFigures: {} } } as never).settings, { ticker: "BXP", group: "Office REITs", deals: [], reference: { riskFreeRate: 0.045, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.045, peerBeta: 1, peerBetaBasis: "test", peers: [], peerFigures: {} } } as never);
    expect(results.ladderGap).toContain("Total aggregate principal payments 4,298,063");
    const filing = REIT_REPORTED_FFO.find((entry) => entry.ticker === "BXP")!;
    expect(results.ladderGap).toContain(filing.accession);
    const html = cachedFiling(filing.url);
    if (html !== null) expect(reitFilingText(html).includes("Total aggregate principal payments 4,298,063")).toBe(true);
  });
});

describe("the cost of equity's note", () => {
  const ctx = (beta: number) => ({ ticker: "PLD", group: "Industrial REITs", deals: [], reference: { riskFreeRate: 0.04, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.04, peerBeta: beta, peerBetaBasis: "Test beta", peers: [], peerFigures: {} } });
  it("says when the 8% floor binds, by how much, and when it does not", async () => {
    const { financials, quote } = await snapshotOf("PLD");
    const low = reitSpec.defaults(financials, quote, ctx(0.75) as never);
    expect(low.settings.costOfEquity).toBe(0.08);
    expect(low.fieldNotes?.costOfEquity).toContain("= 7.00%. The 8% floor binds: 8% is used, 100 basis points above CAPM");
    const high = reitSpec.defaults(financials, quote, ctx(1.25) as never);
    expect(high.fieldNotes?.costOfEquity).toContain("= 9.00%, above the 8% floor, which does not bind");
  });
});

describe("a peer whose figures are a quarter behind", () => {
  it("is named so in the peer and driver tables, with its period end; the others are not", async () => {
    const vmrk = await snapshotOf("VMRK");
    const figures = reitPeerFigures(vmrk.financials, 50);
    const end = peerPeriodEnd(figures);
    const { financials, quote } = await snapshotOf("MAA");
    const context = { ticker: "MAA", group: "Multi-Family Residential REITs", deals: [], reference: { riskFreeRate: 0.045, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.045, peerBeta: 1, peerBetaBasis: "test", peers: [], peerFigures: {} } };
    const results = reitSpec.evaluate(financials, quote, reitSpec.defaults(financials, quote, context as never).settings, context as never);
    const peers = [{ ticker: "VMRK", name: "VMRK", kind: "reit" as const, price: 50, priceAsOf: "2026-12-08", figures }];
    const lag = periodLag(results, peers);
    if (end !== null && results.period && end < results.period.date) {
      expect(lag("VMRK")).toBe(` (figures to ${longDate(end)}, a quarter behind)`);
      expect(peerRows(results, peers, { ticker: "MAA", name: "MAA" }, null)[1]!.label).toContain("a quarter behind");
      expect(driverRows(results, peers, { ticker: "MAA", name: "MAA" })[1]!.label).toContain("a quarter behind");
    }
    expect(lag("MAA")).toBe("");
    const level = [{ ...peers[0]!, figures: { ...figures, periodEnd: Number(results.period!.date.replace(/-/g, "")) } }];
    expect(periodLag(results, level)("VMRK")).toBe("");
  });
});
