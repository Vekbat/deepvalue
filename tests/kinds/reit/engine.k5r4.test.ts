// K5 round 4 (banker review 2 and the shared-2 follow-ups): the REIT spec on the saved companies, change by change.

import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { fundsFromOperations, ladderOfYears, maturityLadder, median, nareitFfoOf } from "@/engines/reit";
import { acquisitionClosedIn, capRateDefault, mergerInPeerPeriod, reitPeerFigures, COMMODITY_NOI, INCOME_OUTSIDE_NOI, SAME_TYPE_CAP_RATES_DIFFER, incomeOutsideNoi, readReit, REIT_FILING_FIGURES, reitSpec, SHRINKING_NOI, specialDividendsOut, SUBTYPES } from "@/workspace/kinds/reit";
import { impliedCapRateRows, ladderRows } from "@/components/tabs/reit/navTables";

const snapshotOf = async (ticker: string) => (await import(`@/data/demo/${ticker}.json`)).default as unknown as { financials: CompanyFinancials; quote: MarketQuote | null };
type PeerFigures = Record<string, number | null>;
const contextOf = (ticker: string, group: string, peers: Record<string, PeerFigures> = {}) => ({
  ticker,
  group,
  deals: [],
  reference: {
    riskFreeRate: 0.045,
    riskFreeAsOf: "2026-12-07",
    equityRiskPremium: 0.045,
    peerBeta: 1,
    peerBetaBasis: "test",
    peers: Object.keys(peers),
    peerFigures: Object.fromEntries(Object.entries(peers).map(([t, figures]) => [t, { ticker: t, name: t, kind: "reit" as const, price: 100, priceAsOf: "2026-12-10", figures }])),
  },
});
const resultsOf = async (ticker: string, group: string, peers: Record<string, PeerFigures> = {}) => {
  const { financials, quote } = await snapshotOf(ticker);
  const context = contextOf(ticker, group, peers) as never;
  return { financials, quote, results: reitSpec.evaluate(financials, quote, reitSpec.defaults(financials, quote, context).settings, context) };
};

describe("the debt maturity ladder, from sector.maturityLadder", () => {
  it("shares nothing out and gives no two-year figure where the ladder is incomplete, keeping the amounts", () => {
    const ladder = maturityLadder({ rungs: [{ id: "rung0", label: "Twelve months to 2027-09-30", amount: 1_500, withinTwoYears: true }], complete: false }, 5_839);
    expect(ladder).toMatchObject({ ok: true, complete: false, total: 1_500, dueWithinTwoYears: null });
    expect(ladder.rungs[0]).toMatchObject({ amount: 1_500, share: null });
    expect(maturityLadder(ladderOfYears({ year1: 300, year2: 400, year3: null, year4: null, year5: null, after: 300 }), 1_000).dueWithinTwoYears).toBeCloseTo(0.7, 12);
  });

  it("labels PLD's rungs by the calendar years its 10-Q states, with the rest of 2026, and counts two years to the end of 2027", async () => {
    const { financials, results } = await resultsOf("PLD", "Industrial REITs");
    const ladder = results.valuation.capRate.maturities;
    expect(ladder.rungs.map((rung) => rung.label)).toEqual(["Rest of 2026", "2027", "2028", "2029", "2030", "After 2030"]);
    expect(ladder.total! / 1e6).toBeCloseTo(37_350.5, 0);
    expect(ladder.complete).toBe(true);
    expect(results.ladder).toMatchObject({ basis: "filing", form: "10-Q", date: "2026-09-30", withinTwoYearsTo: "2027-12-31" });
    expect(ladder.dueWithinTwoYears).toBeCloseTo((1_190.5 + 2_045.7) / 37_350.5, 4);
    const rows = ladderRows(results, financials);
    expect(rows.find((row) => row.key === "dueWithinTwoYears")!.label).toBe("Due by 2027-12-31, within two years");
    expect(JSON.stringify(rows)).toContain("0001193125-26-436160");
  });

  it("shows MAA's and SBAC's incomplete ladders as amounts, with no shares and no two-year figure, and the reason", async () => {
    for (const [ticker, group] of [
      ["MAA", "Multi-Family Residential REITs"],
      ["SBAC", "Telecom Tower REITs"],
    ] as const) {
      const { financials, quote, results } = await resultsOf(ticker, group);
      const ladder = results.valuation.capRate.maturities;
      expect(ladder.complete, ticker).toBe(false);
      expect(ladder.dueWithinTwoYears, ticker).toBeNull();
      expect(ladder.rungs.every((rung) => rung.share === null && rung.amount !== null), ticker).toBe(true);
      const due = ladderRows(results, financials).find((row) => row.key === "dueWithinTwoYears")!;
      expect(JSON.stringify(due), ticker).toContain("incomplete");
      const memo = reitSpec.memoFacts(results, financials, quote);
      expect(memo.some((fact) => fact.label.startsWith("Debt due within two years")), ticker).toBe(false);
      expect(memo.find((fact) => fact.label === "Debt maturity ladder")?.value, ticker).toContain("incomplete");
    }
  });

  it("falls back to the six lines only where no filing's ladder is read whole (AMT, DLR, KIM, O, EXR), and BXP keeps its reason", async () => {
    for (const ticker of ["AMT", "DLR", "KIM", "O", "EXR"]) {
      const { financials } = await snapshotOf(ticker);
      expect(financials.sector?.maturityLadder, ticker).toBeNull();
      const read = readReit(financials);
      expect(read.ladder.basis, ticker).toBe("lines");
      expect(read.ladder.date, ticker).toBe("2025-12-31");
      expect(read.ladder.withinTwoYearsTo, ticker).toBe("2027-12-31");
    }
    const bxp = await resultsOf("BXP", "Office REITs");
    expect(bxp.results.ladder.basis).toBe("none");
    expect(bxp.results.valuation.capRate.maturities.ok).toBe(false);
    expect(bxp.results.ladderGap).toContain("4,298,063");
    // Vivmark: its 10-Q states its ladder only in an untagged table, and AvalonBay's 10-K (its history) tags none.
    const vmrk = await resultsOf("VMRK", "Multi-Family Residential REITs");
    expect(vmrk.results.ladder.basis).toBe("none");
    expect(vmrk.results.ladderGap).toContain("16,535,912");
  });

  it("reads the filing's own ladder for the other 21", async () => {
    for (const ticker of ["ARE", "CCI", "CPT", "DOC", "EQIX", "ESS", "FRT", "HST", "INVH", "IRM", "MAA", "PLD", "PSA", "REG", "SBAC", "SPG", "UDR", "VICI", "VTR", "WELL", "WY"]) {
      const read = readReit((await snapshotOf(ticker)).financials);
      expect(read.ladder.basis, ticker).toBe("filing");
      expect(read.ladder.accession, ticker).toMatch(/^\d{10}-\d{2}-\d{6}$/);
    }
  });
});

describe("own AFFO for IRM, CCI, SBAC and DLR, from their fourth-quarter earnings releases", () => {
  it("is what P/AFFO and the payout to AFFO use, ours beside it, and the note names the release", async () => {
    const expected: Record<string, [string, number]> = { IRM: ["Other Specialized REITs", 5.17], CCI: ["Telecom Tower REITs", 4.36], DLR: ["Data Center REITs", 6.55], SBAC: ["Telecom Tower REITs", (343_916 + 342_117 + 354_913 + 340_445) / 107_533] };
    for (const [ticker, [group, perShare]] of Object.entries(expected)) {
      const { financials, quote, results } = await resultsOf(ticker, group);
      expect(results.reportedAffo.perShare, ticker).toBeCloseTo(perShare, 3);
      expect(results.valuation.perShare.affoBasis, ticker).toBe("reported");
      expect(results.valuation.multiples.priceToAffo, ticker).toBeCloseTo(quote!.price / results.reportedAffo.perShare!, 6);
      expect(results.reportedAffo.oursPerShare, ticker).not.toBeNull();
      const context = contextOf(ticker, group) as never;
      expect(reitSpec.defaults(financials, quote, context).notes.join(" "), ticker).toContain("fourth-quarter earnings release (8-K, Exhibit 99.1)");
    }
  });
});

describe("IRM's general and administrative expense", () => {
  it("is the 10-K's General, Administrative and Other, 1,015.6m, not selling, general and administrative; the year's stands for the twelve months", async () => {
    const { financials, results } = await resultsOf("IRM", "Other Specialized REITs");
    const read = readReit(financials);
    expect(read.figures.generalAndAdministrative).toBe(1_015_578_000);
    const source = read.sources.generalAndAdministrative!.source;
    expect(source.kind === "derived" && source.formula).toContain("General, Administrative and Other $ 1,015,578 $ 977,345");
    expect(source.kind === "derived" && source.formula).toContain("0001020569-26-000013");
    // The NAV capitalises it (twelve months' basis), not the tagged SG&A.
    expect(results.navNoi.ga.value).toBe(1_015_578_000);
    expect(results.navNoi.ga.note).not.toContain("selling");
    // Fiscal 2024 has its own, for the year's columns.
    const fy2024 = financials.sector!.kind === "reit" ? financials.sector!.annual.find((year) => year.date === "2024-12-31") : undefined;
    expect(fy2024).toBeDefined();
  });
});

describe("WELL's one-off stock compensation, 1,408.7m in the fourth quarter of 2025", () => {
  const CHARGE = 1_408_672_000;
  it("is added back to EBITDA, FFO and so AFFO, and taken out of general and administrative, for periods that hold the quarter", async () => {
    const { financials } = await snapshotOf("WELL");
    const read = readReit(financials);
    expect(read.figures.oneOffCharges).toBe(CHARGE);
    const ebitda = read.sources.ebitda!.source;
    expect(ebitda.kind === "derived" && ebitda.formula).toContain("+ one-off charge added back $1.4bn");
    expect(ebitda.kind === "derived" && ebitda.formula).toContain("inside the twelve months to 2026-09-30");
    const ga = read.sources.generalAndAdministrative!;
    expect(ga.source.kind === "derived" && ga.source.formula).toContain("− the one-off charge inside it");
    const bridge = fundsFromOperations(read.figures).bridge;
    expect(bridge.at(-1)).toMatchObject({ id: "oneOffCharges", amount: CHARGE });
    expect(nareitFfoOf(fundsFromOperations(read.figures))).toBeCloseTo(fundsFromOperations(read.figures).ffo! - CHARGE, 0);
    // The latest quarter (to 2026-09-30) does not hold it, so the run-rate overhead is untouched.
    expect(read.navNoi.basis).toBe("runRate");
  });

  it("puts the printed FFO a share ex-charge for P/FFO, the payout and the dividend discount; the filing check stays on Nareit", async () => {
    const { financials, quote, results } = await resultsOf("WELL", "Health Care REITs");
    const exCharge = (1_817_952_000 + CHARGE) / 679_521_000;
    expect(results.reportedFfo.perShare).toBeCloseTo(exCharge, 6);
    expect(results.reportedFfo.oneOff?.printedPerShare).toBe(2.68);
    expect(results.valuation.perShare.ffo).toBeCloseTo(exCharge, 6);
    expect(results.valuation.multiples.priceToFfo).toBeCloseTo(quote!.price / exCharge, 6);
    const source = results.reportedFfo.source!.source;
    expect(source.kind === "derived" && source.formula).toContain('"Average diluted shares outstanding: 679,521"');
    const check = REIT_FILING_FIGURES.find((figure) => figure.id === "ffoPerShare")!.read(financials)!;
    expect(check.source.kind === "derived" && check.source.formula).toContain("the filing reports $2.68");
    // Ours on Nareit (no add-back) against the printed 2.68.
    const year = fundsFromOperations(readReit(financials).figures);
    expect(check.value).toBeLessThan(exCharge - 1);
    expect(year.ok).toBe(true);
    expect(reitSpec.defaults(financials, quote, contextOf("WELL", "Health Care REITs") as never).notes.join(" ")).toContain("with a one-off charge it states added back: $4.75. The 10-K prints $2.68");
  });

  it("is not applied to a company or period without a stated charge", async () => {
    const { financials } = await snapshotOf("VTR");
    expect(readReit(financials).figures.oneOffCharges ?? null).toBeNull();
    expect(fundsFromOperations(readReit(financials).figures).bridge.some((line) => line.id === "oneOffCharges")).toBe(false);
  });
});

describe("VMRK's merger quarter: two one-off charges the 10-Q states, 79.7m of compensation and 464.3m of transaction costs", () => {
  it("takes out both, and only the compensation from general and administrative, for the twelve months and the quarter", async () => {
    const { financials } = await snapshotOf("VMRK");
    const read = readReit(financials);
    expect(read.figures.oneOffCharges).toBe(544_000_000);
    const item = read.sources.oneOffCharges!.source;
    expect(item.kind === "derived" && item.formula).toContain("One-off items the filings state");
    const ebitda = read.sources.ebitda!.source;
    expect(ebitda.kind === "derived" && ebitda.formula).toContain("+ one-off charge added back $80m");
    expect(ebitda.kind === "derived" && ebitda.formula).toContain("+ one-off charge added back $464m");
    const ga = read.sources.generalAndAdministrative!;
    expect(ga.source.kind === "derived" && ga.source.formula.match(/one-off charge inside it/g)).toHaveLength(1);
    expect(fundsFromOperations(read.figures).bridge.at(-1)).toMatchObject({ id: "oneOffCharges", amount: 544_000_000 });
    // The quarter's overhead, which the run-rate NAV capitalises: 118.3m less the 79.7m only.
    expect(read.navNoi.basis).toBe("runRate");
    expect(read.navNoi.ga.value).toBeCloseTo((118_308_000 - 79_700_000) * 4, -3);
  });

  it("puts the twelve months' dividends on the four declared quarters as tagged, naming them, as for every REIT without a twelve-month figure", async () => {
    const read = readReit((await snapshotOf("VMRK")).financials);
    const source = read.sources.dividendsPerShare!;
    expect(source.value).toBeCloseTo(0.616_265_664 + 0.64 + 0.64 + 0.7025, 6);
    expect(source.source.kind === "derived" && source.source.formula).toContain("Q4 2025 0.6163 (the year less its first three quarters) + Q1 2026 0.6400 + Q2 2026 0.6400 + Q3 2026 0.7025");
    const { financials, quote } = await snapshotOf("VMRK");
    const notes = reitSpec.defaults(financials, quote, contextOf("VMRK", "Multi-Family Residential REITs") as never).notes.join(" ");
    expect(notes).toContain("The twelve months' dividends a share, $2.60, are the four quarters' declared figures as tagged, added up: Q4 2025 0.6163");
    // Every REIT alike: EQIX tags four declared quarters and no twelve-month figure.
    const eqix = readReit((await snapshotOf("EQIX")).financials).sources.dividendsPerShare!;
    expect(eqix.value).toBeCloseTo(4.69 + 5.16 * 3, 6);
    // MAA tags no declared quarters: dividends paid over shares.
    const maa = readReit((await snapshotOf("MAA")).financials).sources.dividendsPerShare!;
    expect(maa.source.kind === "derived" && maa.source.formula).toContain("Dividends paid ÷ shares outstanding");
    // A twelve-month figure tagged is used as it is (ESS).
    const ess = readReit((await snapshotOf("ESS")).financials).sources.dividendsPerShare!;
    expect(ess.source.kind === "derived" && ess.source.formula).not.toContain("four quarters");
  });

  it("is under review, the driver named: 45 days of the combined company, with the 10-Q's pro forma rental income as a reference", async () => {
    const { quote, results } = await resultsOf("VMRK", "Multi-Family Residential REITs");
    expect(results.merger).toMatchObject({ closed: "2026-08-17", periodEnd: "2026-09-30", days: 45, proForma: { quarterEnd: "2026-09-30", reported: 1_193_530_000, stated: { value: 1_588_012_000 } } });
    const check = reitSpec.outputChecks(results, quote).find((entry) => entry.id === "mergerInPeriod")!;
    expect(check.ok).toBe(false);
    expect(check.message).toContain("hold the combined company for 45 days only");
    expect(check.message).toContain("$1,193.5m of rental revenue against the $1,588.0m the filing states pro forma");
    expect(check.message).toContain("a reference, not applied");
    // The NAV is not scaled to it.
    expect(results.navNoi.value).toBeCloseTo(800_761_000 * 4, -3);
    const maa = await resultsOf("MAA", "Multi-Family Residential REITs");
    expect(maa.results.merger).toBeUndefined();
    expect(reitSpec.outputChecks(maa.results, maa.quote).some((entry) => entry.id === "mergerInPeriod")).toBe(false);
  });
});

describe("a REIT whose twelve months hold an acquisition closed inside them is left out of other REITs' pools", () => {
  it("saves VMRK's closing day (2026-08-17, the 8-K's Item 2.01 date) with its figures to 2026-09-30, and none for a REIT without one", async () => {
    const vmrk = await snapshotOf("VMRK");
    expect(acquisitionClosedIn(vmrk.financials, "2026-09-30")).toBe("2026-08-17");
    expect(acquisitionClosedIn(vmrk.financials, "2027-09-30")).toBeNull();
    expect(reitPeerFigures(vmrk.financials, vmrk.quote!.price)).toMatchObject({ periodEnd: 20260930, acquisitionClosed: 20260817 });
    const maa = await snapshotOf("MAA");
    expect("acquisitionClosed" in reitPeerFigures(maa.financials, maa.quote!.price)).toBe(false);
  });

  it("takes the closing day from the Item 2.01 8-K's filing date, whether or not the 8-K carries a description", async () => {
    const { financials } = await snapshotOf("MAA");
    const warned = (message: string) => ({ ...financials, warnings: [...financials.warnings, { code: "acquisition-since-year-end", severity: "warning" as const, message, period: "LTM" }] });
    const described = warned(
      "Between the 2025-12-31 and 2026-09-30 balance sheets debt rose from 4,900m to 7,100m, after Completion of the merger with Example Apartments (8-K filed 2026-05-04, 0000000000-26-000001, Item 2.01 completion of acquisition). The last twelve months' earnings include the acquired business only from the closing date.",
    );
    expect(acquisitionClosedIn(described, "2026-09-30")).toBe("2026-05-04");
    const plain = warned("Between the 2025-12-31 and 2026-09-30 balance sheets debt rose, after an acquisition completed on 2026-05-01 (8-K filed 2026-05-04, 0000000000-26-000001, Item 2.01 completion of acquisition).");
    expect(acquisitionClosedIn(plain, "2026-09-30")).toBe("2026-05-04");
    expect(acquisitionClosedIn(described, "2027-06-30")).toBeNull();
  });

  it("holds the peer out until four full quarters after the closing are reported", () => {
    expect(mergerInPeerPeriod({ periodEnd: 20260930, acquisitionClosed: 20260817 })).toEqual({ closed: "2026-08-17", periodEnd: "2026-09-30", back: "2027-09-30" });
    expect(mergerInPeerPeriod({ periodEnd: 20270630, acquisitionClosed: 20260817 })).not.toBeNull();
    expect(mergerInPeerPeriod({ periodEnd: 20270930, acquisitionClosed: 20260817 })).toBeNull();
    expect(mergerInPeerPeriod({ periodEnd: 20260930 })).toBeNull();
  });

  it("leaves VMRK out of MAA's cap rate and multiples, says so, and keeps the rest of the pool", async () => {
    const figures = (capRate: number, extra: PeerFigures = {}): PeerFigures => ({ impliedCapRate: capRate, priceToFfo: 15, evToEbitda: 18, periodEnd: 20260930, ...extra });
    const peers = { CPT: figures(0.0672), UDR: figures(0.0593), ESS: figures(0.0511), VMRK: figures(0.0471, { acquisitionClosed: 20260817, evToEbitda: 42 }) };
    const { financials, quote, results } = await resultsOf("MAA", "Multi-Family Residential REITs", peers);
    const context = contextOf("MAA", "Multi-Family Residential REITs", peers) as never;
    const start = capRateDefault("MAA", "multifamily", context);
    expect(start.peers.map((peer) => peer.ticker)).toEqual(["CPT", "UDR", "ESS"]);
    expect(start.capRate).toBeCloseTo(0.0593, 6);
    expect(results.evToEbitdaPeers.peers.map((peer) => peer.ticker)).not.toContain("VMRK");
    expect(results.evToEbitdaPeers.sameType.map((peer) => peer.evToEbitda)).not.toContain(42);
    const note = reitSpec.defaults(financials, quote, context).notes.join(" ");
    expect(note).toContain("VMRK is left out of the peers' cap rates and multiples: it completed an acquisition on 2026-08-17");
    expect(note).toContain("the twelve months to 2027-09-30");
    // Without the closing day, VMRK is pooled as any peer.
    const pooled = capRateDefault("MAA", "multifamily", contextOf("MAA", "Multi-Family Residential REITs", { ...peers, VMRK: figures(0.0471) }) as never);
    expect(pooled.peers.map((peer) => peer.ticker)).toContain("VMRK");
  });
});

/** Peers of several property types, none of them timber; PLD's own type has three. */
const PEERS: Record<string, PeerFigures> = Object.fromEntries(
  ["PLD", "EGP", "STAG", "REXR", "O", "PSA", "AMT", "INVH"].map((t, i) => [t, { evToEbitda: 16 + i, priceToFfo: 14 + i, priceToAffo: 16 + i, impliedCapRate: 0.05 + i * 0.002 }]),
);

describe("WY: timber keeps the type's growth, and its peers' multiples are a reference band", () => {
  it("does not apply the falling-NOI rule to timber, whose NOI follows wood prices", async () => {
    const { financials, quote } = await snapshotOf("WY");
    const defaults = reitSpec.defaults(financials, quote, contextOf("WY", "Timber REITs") as never);
    expect(defaults.settings.subtype).toBe("timber");
    expect(defaults.settings.noiGrowth).toBe(SUBTYPES.timber.noiGrowth);
    expect(defaults.fieldNotes?.noiGrowth).toContain("the falling-NOI rule is for leased property");
    expect(COMMODITY_NOI).toEqual(["timber"]);
    // A leased-property REIT whose NOI fell keeps the rule (ARE).
    const are = await snapshotOf("ARE");
    expect(reitSpec.defaults(are.financials, are.quote, contextOf("ARE", "Office REITs") as never).settings.noiGrowth).toBeLessThan(SHRINKING_NOI);
  });

  it("draws the comparables bars hatched, left out of what the methods agree on; the timberland gain stays out of EBITDA", async () => {
    const { financials, quote, results } = await resultsOf("WY", "Timber REITs", PEERS);
    expect(results.evToEbitdaPeers.sameType).toHaveLength(0);
    const rows = reitSpec.footballRows(results, contextOf("WY", "Timber REITs", PEERS) as never, quote);
    const comps = rows.filter((row) => row.method === "comps");
    expect(comps.length).toBeGreaterThan(0);
    for (const row of comps) {
      expect(row.illustrative, row.id).toBe(true);
      expect(row.basis).toContain("a reference band, no timber peer in the index");
    }
    expect(rows.find((row) => row.id === "dividendDiscount")?.illustrative).toBeUndefined();
    expect(results.headline.method).toContain("indicative");
    const ebitda = readReit(financials).sources.ebitda!.source;
    expect(ebitda.kind === "derived" && ebitda.formula).toContain("− gains on selling real estate $395m");
    // A property REIT with peers of its type: solid bars.
    const pld = await resultsOf("PLD", "Industrial REITs", PEERS);
    expect(reitSpec.footballRows(pld.results, contextOf("PLD", "Industrial REITs", PEERS) as never, pld.quote).some((row) => row.illustrative)).toBe(false);
  });
});

describe("EXR and PLD: income outside NOI is not in the NAV", () => {
  it("notes the revenue besides rent, named from the 10-K's lines, and EBITDA's distance above NOI less G&A, both derived", async () => {
    for (const [ticker, group, line] of [
      ["EXR", "Self-Storage REITs", '"Tenant reinsurance", "Management fees and other income"'],
      ["PLD", "Industrial REITs", '"Strategic Capital Revenues", "Development Management and Other Revenues"'],
    ] as const) {
      const { financials, quote, results } = await resultsOf(ticker, group);
      const outside = incomeOutsideNoi(financials, results.figures, results.period)!;
      expect(outside.outside, ticker).toBeCloseTo(financials.ltm.incomeStatement!.revenue!.value - results.figures.rentalRevenue!, 0);
      expect(outside.outside, ticker).toBeGreaterThan(0);
      expect(outside.gap, ticker).toBeCloseTo(results.figures.ebitda! - (results.figures.noi! - results.figures.generalAndAdministrative!), 0);
      const notes = reitSpec.defaults(financials, quote, contextOf(ticker, group) as never).notes.join(" ");
      expect(notes, ticker).toContain("Income outside NOI is not in the NAV");
      expect(notes, ticker).toContain(line);
      expect(reitSpec.memoFacts(results, financials, quote).some((fact) => fact.label === "Income outside NOI, not in the NAV"), ticker).toBe(true);
    }
    expect(Object.keys(INCOME_OUTSIDE_NOI)).toEqual(["EXR", "PLD"]);
    const spg = await resultsOf("SPG", "Retail REITs");
    expect(incomeOutsideNoi(spg.financials, spg.results.figures, spg.results.period)).toBeNull();
  });
});

describe("cap rates: leave-one-out stays, with the family median including the company and its own implied cap beside it", () => {
  const FAMILY = { CPT: { impliedCapRate: 0.055 }, MAA: { impliedCapRate: 0.06 }, UDR: { impliedCapRate: 0.058 }, ESS: { impliedCapRate: 0.05 } };
  it("starts from the peers' median with the company left out, and shows the median with it in and its own, not used", async () => {
    const { financials, quote, results } = await resultsOf("ESS", "Multi-Family Residential REITs", FAMILY);
    const start = capRateDefault("ESS", "multifamily", contextOf("ESS", "Multi-Family Residential REITs", FAMILY) as never);
    expect(start.capRate).toBeCloseTo(0.058, 12);
    expect(start.family).toMatchObject({ peers: 3, own: 0.05 });
    expect(start.family.withCompany).toBeCloseTo((0.055 + 0.058) / 2, 12);
    const defaults = reitSpec.defaults(financials, quote, contextOf("ESS", "Multi-Family Residential REITs", FAMILY) as never);
    expect(defaults.settings.capRate).toBeCloseTo(0.058, 12);
    // In the app the company's own is worked out at the price in use, as the peers' are; its saved figure is not needed.
    const own = results.valuation.impliedCapRate!;
    const withEss = median([0.055, 0.058, 0.06, own])!;
    expect(defaults.fieldNotes?.capRate).toContain(`ESS's own implied cap rate is ${(own * 100).toFixed(2)}%, and the median with ESS in (4) is ${(withEss * 100).toFixed(2)}%`);
    expect(defaults.fieldNotes?.capRate).toContain("its own price does not set its value");
    expect(defaults.fieldNotes?.capRate).toContain(SAME_TYPE_CAP_RATES_DIFFER);
    // The Cap rate tab shows all three beside the assumed cap rate.
    const rows = impliedCapRateRows(results, quote ? { price: quote.price, source: "test", asOf: "2026-12-10" } : null, financials);
    const cell = (key: string) => rows.find((row) => row.key === key)!.cells![0]!;
    expect(cell("familyLeftOut").value).toBeCloseTo(0.058, 12);
    expect(cell("familyWithCompany").value).toBeCloseTo(withEss, 12);
    expect(cell("familyOwn").value).toBeCloseTo(own, 12);
  });

  it("says why when the company has no saved implied cap rate", () => {
    const { ESS: _own, ...peers } = FAMILY;
    void _own;
    const start = capRateDefault("ESS", "multifamily", contextOf("ESS", "Multi-Family Residential REITs", peers) as never);
    expect(start.family).toMatchObject({ own: null, withCompany: null });
    expect(start.note).toContain("ESS's own price implies no cap rate");
  });

  it("works out the company's own implied cap rate as the peers' are, at the price in use, in the app's defaults and results", async () => {
    const { ESS: _own, ...peers } = FAMILY;
    void _own;
    const { financials, quote, results } = await resultsOf("ESS", "Multi-Family Residential REITs", peers);
    const own = reitPeerFigures(financials, quote!.price).impliedCapRate!;
    expect(own).toBeGreaterThan(0.02);
    expect(results.capRateStart.family.own).toBeCloseTo(own, 12);
    expect(results.capRateStart.family.own).toBeCloseTo(results.valuation.impliedCapRate!, 12);
    expect(results.capRateStart.family.withCompany).toBeCloseTo(median([0.055, 0.06, 0.058, own])!, 12);
    expect(reitSpec.defaults(financials, quote, contextOf("ESS", "Multi-Family Residential REITs", peers) as never).fieldNotes?.capRate).toContain(`ESS's own implied cap rate is`);
  });
});

describe("ARE's 363.1m gain on the early extinguishment of debt: a stated one-off, taken out whichever way it goes", () => {
  const GAIN = 363_100_000;
  it("is taken out of built EBITDA and of our FFO and AFFO for the twelve months that hold it; investment and other income stay", async () => {
    const { financials, quote, results } = await resultsOf("ARE", "Office REITs");
    const read = readReit(financials);
    expect(read.figures.oneOffCharges).toBe(-GAIN);
    const ebitda = read.sources.ebitda!.source;
    expect(ebitda.kind === "derived" && ebitda.formula).toContain("− one-off gain taken out $363m");
    expect(ebitda.kind === "derived" && ebitda.formula).toContain("0001035443-26-000076");
    expect(ebitda.kind === "derived" && ebitda.formula).toContain("inside the twelve months to 2026-09-30");
    // The built figure before it: pre-tax income + interest + D&A − gains on sale + impairments − joint ventures.
    expect(read.figures.ebitda! + GAIN).toBeCloseTo(2_238_826_000, 0);
    // G&A is untouched: the gain sits below operating income.
    expect(read.sources.generalAndAdministrative!.source.kind).not.toBe("document");
    expect(read.figures.generalAndAdministrative).toBeCloseTo(140.5e6, -5);
    const ffo = fundsFromOperations(read.figures);
    expect(ffo.bridge.at(-1)).toMatchObject({ id: "oneOffCharges", amount: -GAIN, label: "One-off gain the filing states, taken out" });
    expect(nareitFfoOf(ffo)).toBeCloseTo(ffo.ffo! + GAIN, 0);
    expect(results.valuation.ffo.ffo).toBeCloseTo(ffo.ffo!, 0);
    // P/FFO stays on fiscal 2025's printed FFO, which does not hold the 2026 gain; the note says so.
    expect(results.reportedFfo.oneOff).toBeNull();
    const notes = reitSpec.defaults(financials, quote, contextOf("ARE", "Office REITs") as never).notes.join(" ");
    expect(notes).toContain("figures hold a one-off gain the filing states");
    expect(notes).toContain("fiscal 2025's, which does not hold it");
  });

  it("is not applied to fiscal 2025, which does not hold it, nor to the latest quarter alone", async () => {
    const { financials } = await snapshotOf("ARE");
    const check = REIT_FILING_FIGURES.find((figure) => figure.id === "ffoPerShare")!.read(financials)!;
    expect(check.value).toBeGreaterThan(0);
    // The filing check is on fiscal 2025's lines: no one-off line there.
    expect(check.source.kind === "derived" && check.source.formula).not.toContain("one-off");
  });
});

describe("a special dividend the filing declares is taken out of the twelve months' dividends, yield and payout", () => {
  const Q4_2025 = "For the fourth quarter of 2025, Host Inc. paid a regular quarterly cash dividend of $0.20 per share and a special dividend of $0.15 per share";
  const Q2_2026 = "consisting of a regular quarterly cash dividend of $ 0.20 per share and a special dividend of $ 0.72 per share";

  it("takes HST's $0.15 (fourth quarter of 2025, 10-K) and $0.72 (second quarter of 2026, 10-Q) out of the four declared quarters' $1.67", async () => {
    const read = readReit((await snapshotOf("HST")).financials);
    const source = read.sources.dividendsPerShare!;
    expect(source.value).toBeCloseTo(0.2 * 4, 9);
    const formula = source.source.kind === "derived" ? source.source.formula : "";
    expect(formula).toContain("Q4 2025 0.3500 (the year less its first three quarters) + Q1 2026 0.2000 + Q2 2026 0.9200 + Q3 2026 0.2000");
    expect(formula).toContain(`$0.15 declared for the quarter to 2025-12-31 ("${Q4_2025}`);
    expect(formula).toContain("10-K 0001070750-26-000054");
    expect(formula).toContain(`$0.72 declared for the quarter to 2026-06-30 ("authorized a second quarter cash dividend of $ 0.92 per share on its common stock, ${Q2_2026}`);
    expect(formula).toContain("10-Q 0001070750-26-000126");
    expect(read.specialDividends!.basis).toBe("declared");
    expect(read.specialDividends!.withSpecials).toBeCloseTo(1.67, 9);
    expect(read.specialDividends!.entries.map((entry) => entry.value)).toEqual([0.15, 0.72]);
  });

  it("puts the yield, both payouts and the dividend discount on the regular dividend, and names the specials with their words on the page", async () => {
    const { financials, quote, results } = await resultsOf("HST", "Hotel & Resort REITs");
    const valuation = results.valuation;
    expect(valuation.perShare.dividends).toBeCloseTo(0.8, 9);
    expect(valuation.multiples.dividendYield).toBeCloseTo(0.8 / quote!.price, 9);
    expect(valuation.payout.today).toBeCloseTo(0.8 / 2.03, 9);
    expect(valuation.dividendDiscount.years[0]!.dividend).toBeCloseTo(0.8 * 1.025, 9);
    const notes = reitSpec.defaults(financials, quote, contextOf("HST", "Hotel & Resort REITs") as never).notes.join(" ");
    expect(notes).toContain("The twelve months' dividends a share are the four quarters' declared figures as tagged, added up: Q4 2025 0.3500 (the year less its first three quarters) + Q1 2026 0.2000 + Q2 2026 0.9200 + Q3 2026 0.2000, $1.67.");
    expect(notes).toContain(`The filings declare special dividends in the twelve months: $0.15 declared for the quarter to 2025-12-31 ("${Q4_2025}`);
    expect(notes).toContain(Q2_2026);
    expect(notes).toContain("the dividends a share are $0.80, the regular dividend, not $1.67");
    expect(notes).not.toContain("The twelve months' dividends a share, $");
  });

  it("drops a special by the quarter it is declared for on declared figures, and by the day it is paid on dividends paid", () => {
    const declared = { value: 1.47, source: { kind: "derived" as const, formula: "Dividends declared a share, the four quarters to 2026-06-30 as tagged, added up (test): no twelve-month figure is tagged" } };
    const paid = { value: 1.47, source: { kind: "derived" as const, formula: "Dividends paid ÷ shares outstanding (no dividend per share is filed; preferred dividends included)" } };
    // Twelve months to 2026-06-30: both quarters declared inside them; of the payments, January 15's only (July 15's falls after).
    expect(specialDividendsOut("HST", declared, "2026-06-30")!.taken.entries.map((entry) => entry.value)).toEqual([0.15, 0.72]);
    expect(specialDividendsOut("HST", declared, "2026-06-30")!.value.value).toBeCloseTo(0.6, 9);
    const onPaid = specialDividendsOut("HST", paid, "2026-06-30")!;
    expect(onPaid.taken).toMatchObject({ basis: "paid", withSpecials: 1.47 });
    expect(onPaid.taken.entries.map((entry) => entry.value)).toEqual([0.15]);
    expect(onPaid.value.source.kind === "derived" && onPaid.value.source.formula).toContain('$0.15 paid 2026-01-15 ("For the fourth quarter of 2025');
    // Twelve months to 2025-09-30 hold neither; a REIT whose filings state none is untouched.
    expect(specialDividendsOut("HST", declared, "2025-09-30")).toBeNull();
    expect(specialDividendsOut("PLD", declared, "2026-06-30")).toBeNull();
  });

  it("applies on dividends paid over the shares too, where the quarters give no figure", async () => {
    const { financials } = await snapshotOf("HST");
    const copy = structuredClone(financials);
    for (const statement of copy.sector!.quarterly) delete (statement as { dividendsDeclaredPerShare?: unknown }).dividendsDeclaredPerShare;
    const read = readReit(copy);
    const shares = read.figures.shares!;
    expect(read.specialDividends).toMatchObject({ basis: "paid" });
    expect(read.specialDividends!.entries.map((entry) => entry.paid)).toEqual(["2026-01-15", "2026-07-15"]);
    expect(read.figures.dividendsPerShare).toBeCloseTo(1_144_000_000 / shares - 0.87, 9);
  });

  it("changes no other REIT: only HST's filings state a special dividend in its twelve months", async () => {
    for (const ticker of ["AMT", "ARE", "BXP", "DLR", "EQIX", "IRM", "KIM", "MAA", "SBAC", "UDR", "VICI", "VMRK", "WELL", "WY"]) {
      expect(readReit((await snapshotOf(ticker)).financials).specialDividends, ticker).toBeUndefined();
    }
  });
});
