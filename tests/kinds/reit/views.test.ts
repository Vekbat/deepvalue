// The REIT views' pure helpers: the peer set as the reader changes it, the REIT lines period by period, the NAV build,
// the grids, the implied cap rate, the comparables and the memo, each against the REIT spec's own results; and the
// workbook's live NAV sheet against the engine. Run on every saved REIT, at its saved price, with the other REITs as
// peers, so no table throws or shows a figure that is not a number.

import UNIVERSE_FOR_REITS from "@/data/universe/companies.json";
import { companyKind } from "@/data/kinds";
import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import peerFile from "@/data/reference/kind-peer-figures.json";
import { universeEntry } from "@/data/universe";
import { findSheet, shown } from "@/export/model";
import { buildReitWorkbook, DDM_OFFSET, NAV_ROW, REIT_SHEET } from "@/export/kinds/reit";
import { reitSpec, type ReitResults } from "@/workspace/kinds/reit";
import type { KindContext, KindPeerFigures } from "@/workspace/kinds/types";
import type { SheetRow } from "@/components/ui/Sheet";
import { compsTitle, driverRows, impliedRows, peerRows } from "@/components/tabs/reit/compsTables";
import { reitLineRows } from "@/components/tabs/reit/lines";
import { assumptionRows, ASSUMPTION_FIELDS, capRateStripRows, ddmRows, ddmSummaryRows, gridRows, impliedCapRateRows, ladderRows, leverageRows, navBuildRows, navResultRows } from "@/components/tabs/reit/navTables";
import { keyFigureRows, memoRows, methodRows } from "@/components/tabs/reit/overviewTables";
import { addPeer, changesPeers, contextWithPeers, peerProblem, removePeer, type ReitViewSettings } from "@/components/tabs/reit/peers";
import { reitPeriods } from "@/components/tabs/reit/periods";
import { dealRows, dealTitle, precedentRangeRows } from "@/components/tabs/reit/precedentTables";

const REIT_SET = new Set(UNIVERSE_FOR_REITS.entries.filter((e) => companyKind(e) === "reit").map((e) => e.ticker));
const SAVED = (peerFile as unknown as { companies: Record<string, KindPeerFigures> }).companies;
// The file holds every built kind's companies: the REITs are those of kind "reit".
const TICKERS = Object.keys(SAVED).filter((t) => REIT_SET.has(t)).sort();

/** The saved snapshot: the statements and the saved quote, as the app opens them on saved data. */
const snapshotOf = async (ticker: string) => (await import(`@/data/demo/${ticker}.json`)).default as unknown as { financials: CompanyFinancials; quote: MarketQuote | null };
const contextOf = (ticker: string, peers = TICKERS.filter((t) => t !== ticker).slice(0, 8)): KindContext => ({
  ticker,
  group: universeEntry(ticker)?.group ?? null,
  deals: [],
  reference: {
    riskFreeRate: 0.0501,
    riskFreeAsOf: "2026-12-07",
    equityRiskPremium: 0.0423,
    peerBeta: 0.8,
    peerBetaBasis: "Illustrative",
    peers,
    peerFigures: Object.fromEntries(peers.map((peer) => [peer, SAVED[peer]!])),
  },
});

async function open(ticker: string, context = contextOf(ticker)) {
  const { financials: company, quote } = await snapshotOf(ticker);
  const defaults = reitSpec.defaults(company, quote, context);
  const results = reitSpec.evaluate(company, quote, defaults.settings, context);
  return { company, quote, context, defaults, results };
}

/** Every figure a table holds, as numbers: none may be NaN or infinite. */
const values = (rows: SheetRow[]): number[] => rows.flatMap((row) => (row.cells ?? []).flatMap((cell) => (cell && cell.value !== null ? [cell.value] : [])));
const cellOf = (rows: SheetRow[], key: string, column = 0) => rows.find((row) => row.key === key)?.cells?.[column] ?? null;

describe("the peer set", () => {
  const context = contextOf("PLD", ["EXR", "PSA", "O"]);
  const settings = { capRate: 0.05 } as ReitViewSettings;

  it("takes peers out and adds them, with a starting peer put back rather than added twice", () => {
    const fewer = removePeer(settings, "psa");
    expect(changesPeers(fewer)).toBe(true);
    expect(Object.keys(contextWithPeers(context, fewer.peerEdits).reference.peerFigures)).toEqual(["EXR", "O"]);
    const back = addPeer(fewer, SAVED.PSA!);
    expect(back.peerEdits).toEqual({ added: [], removed: [] });
    expect(changesPeers(back)).toBe(false);
    const more = addPeer(settings, SAVED.SPG!);
    expect(contextWithPeers(context, more.peerEdits).reference.peers).toEqual(["EXR", "PSA", "O", "SPG"]);
    expect(addPeer(more, SAVED.SPG!)).toBe(more);
    expect(removePeer(more, "SPG").peerEdits).toEqual({ added: [], removed: [] });
    expect(contextWithPeers(context, undefined)).toBe(context);
  });

  it("refuses a ticker that is the subject, already a peer, or not a REIT with saved figures", () => {
    const candidates = TICKERS.map((ticker) => ({ ticker }));
    expect(peerProblem("pld", "PLD", ["EXR"], candidates)).toContain("cannot be its own peer");
    expect(peerProblem("EXR", "PLD", ["EXR"], candidates)).toContain("already a peer");
    expect(peerProblem("AAPL", "PLD", ["EXR"], candidates)).toContain("not a REIT with saved figures");
    expect(peerProblem("12", "PLD", [], candidates)).toContain("Enter a ticker");
    expect(peerProblem("spg", "PLD", ["EXR"], candidates)).toBeNull();
  });
});

describe("the REIT lines, period by period", () => {
  it("read the latest period as the spec reads it, and sum each bridge", async () => {
    const { company, results } = await open("PLD");
    const periods = reitPeriods(company, "annual");
    expect(periods.length).toBeGreaterThan(1);
    const latest = periods.at(-1)!;
    expect(latest.read.figures).toEqual(results.figures);
    const rows = reitLineRows(company, periods, results.settings.recurringCapexShare);
    const column = periods.length - 1;
    expect(cellOf(rows, "ffo", column)!.value! * 1e6).toBeCloseTo(results.valuation.ffo.ffo!, 0);
    expect(cellOf(rows, "affo", column)!.value! * 1e6).toBeCloseTo(results.valuation.affo.affo!, 0);
    expect(cellOf(rows, "ffoPerShare", column)!.value).toBeCloseTo(results.valuation.perShare.ffoDerived!, 9);
    // The 10-K's own FFO a share shows in its fiscal year's column only, and is the one P/FFO uses.
    const fiscal2025 = periods.findIndex((period) => period.key === "FY-2025-12-31");
    expect(cellOf(rows, "reportedFfoPerShare", fiscal2025)!.value).toBe(results.valuation.perShare.ffo);
    if (column !== fiscal2025) expect(cellOf(rows, "reportedFfoPerShare", column)!.value).toBeNull();
    // The bridge: net income + depreciation − gains + impairments + units' share = FFO, in every period that has FFO.
    periods.forEach((_, i) => {
      const ffo = cellOf(rows, "ffo", i)?.value;
      if (ffo === null || ffo === undefined) return;
      const parts = ["netIncomeToCommon", "realEstateDepreciation", "gainsOnSale", "impairments", "netIncomeToUnits"].map((key) => cellOf(rows, key, i)?.value ?? 0);
      expect(parts.reduce((a, b) => a + b, 0)).toBeCloseTo(ffo, 6);
    });
    // A gain taken off is shown negative and says so.
    const gain = cellOf(rows, "gainsOnSale", column)!;
    if (gain.value !== null && gain.value !== 0) expect(JSON.stringify(gain.source)).toContain("sign reversed");
    // A row only some REITs file is dropped where no period has it; every other row has a cell per period.
    for (const row of rows) if (row.cells) expect(row.cells).toHaveLength(periods.length);
  });

  it("read quarters too, each its own period", async () => {
    const { company } = await open("SPG");
    const quarters = reitPeriods(company, "quarterly");
    expect(quarters.every((quarter) => /^Q\d/.test(quarter.label))).toBe(true);
    expect(new Set(quarters.map((quarter) => quarter.key)).size).toBe(quarters.length);
  });
});

describe("net asset value", () => {
  it("builds from NOI to the spec's NAV per share, and the grid's centre is that value", async () => {
    const { company, quote, defaults, results } = await open("PLD");
    const notes = defaults.fieldNotes ?? {};
    const build = navBuildRows(results, company, notes);
    expect(cellOf(build, "navPerShare")!.value).toBeCloseTo(results.valuation.nav.perShare!, 9);
    const sum = ["propertyValue", "capitalisedGa", "developmentAtCost", "cash", "otherAssets", "debt", "otherLiabilities", "preferred", "otherNoncontrolling"].reduce((total, key) => total + (cellOf(build, key)?.value ?? 0), 0);
    expect(sum).toBeCloseTo(cellOf(build, "netAssetValue")!.value!, 6);
    expect(cellOf(build, "capRate")!.source).toMatchObject({ kind: "input" });
    expect(cellOf(build, "noi")!.source.kind).toMatch(/reported|derived/);

    const grid = gridRows(results.valuation.capRate.grid, results.settings, null);
    const centre = grid.flatMap((row) => row.cells ?? []).filter((cell) => cell?.base);
    expect(centre).toHaveLength(1);
    expect(centre[0]!.value).toBeCloseTo(results.valuation.nav.perShare!, 9);
    const strip = capRateStripRows(results);
    expect(strip[0]!.cells!.find((cell) => cell?.base)!.value).toBeCloseTo(results.valuation.nav.perShare!, 9);
    // A higher cap rate is a lower value, along every row.
    for (const row of grid) {
      const figures = row.cells!.map((cell) => cell!.value!);
      expect([...figures].sort((a, b) => b - a)).toEqual(figures);
    }

    const result = navResultRows(results, quote);
    expect(cellOf(result, "priceToNav")!.value).toBeCloseTo(quote!.price / results.valuation.nav.perShare!, 9);
    const summary = ddmSummaryRows(results);
    expect(cellOf(summary, "perShare")!.value).toBeCloseTo(results.valuation.dividendDiscount.perShare!, 9);
    expect(ddmRows(results).find((row) => row.key === "presentValue")!.cells).toHaveLength(results.settings.forecastYears + 1);
  });

  it("gives each assumption an editable cell held in its range, with its note as a numbered mark", async () => {
    const { defaults, results } = await open("SPG");
    const edits: [string, number][] = [];
    const { rows, notes } = assumptionRows(
      ASSUMPTION_FIELDS.map((field) => field.field),
      results.settings,
      defaults.settings,
      defaults.fieldNotes ?? {},
      (field, value) => edits.push([field, value]),
    );
    expect(notes.length).toBeGreaterThan(0);
    expect(rows.filter((row) => row.marks).length).toBe(notes.length);
    const capRate = cellOf(rows, "capRate")!;
    capRate.onEdit!(0.06);
    cellOf(rows, "forecastYears")!.onEdit!(7.4);
    expect(edits).toEqual([
      ["capRate", 0.06],
      ["forecastYears", 7],
    ]);
    expect(cellOf(rows, "terminalGrowth")!.max).toBeLessThan(results.settings.costOfEquity);
  });
});

describe("the cap rate tab", () => {
  it("reverses the price into the cap rate the spec reports, from the same claims", async () => {
    const { company, quote, results } = await open("PLD");
    const rows = impliedCapRateRows(results, quote, company);
    const implied = cellOf(rows, "implied")!.value!;
    expect(implied).toBeCloseTo(results.valuation.impliedCapRate!, 12);
    // (In-place NOI − G&A) ÷ what the price pays for the properties.
    expect((cellOf(rows, "noi")!.value! - cellOf(rows, "ga")!.value!) / cellOf(rows, "propertyValue")!.value!).toBeCloseTo(implied, 9);
    expect(cellOf(rows, "marketValue")!.value! + cellOf(rows, "netClaims")!.value!).toBeCloseTo(cellOf(rows, "propertyValue")!.value!, 6);
    const leverage = leverageRows(results, company);
    expect(cellOf(leverage, "netDebtToEbitda")!.value).toBeCloseTo(results.valuation.capRate.leverage.netDebtToEbitda!, 9);
    const ladder = ladderRows(results, company);
    if (results.valuation.capRate.maturities.ok) {
      const rungs = results.valuation.capRate.maturities.rungs.length;
      const shares = ladder.slice(0, rungs).map((row) => row.cells![1]!.value ?? 0);
      expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      // Labelled by the years the filing states: PLD's 10-Q starts with the rest of 2026.
      expect(ladder[0]!.label).toMatch(/^(Rest of )?\d{4}$/);
    }
  });
});

describe("the comparables", () => {
  it("lead with EV/EBITDA for a tower and P/FFO otherwise, with the peers' median beside the company", async () => {
    const tower = await open("AMT");
    expect(impliedRows(tower.results)[0]!.key).toBe("evToEbitda");
    const pld = await open("PLD");
    const rows = impliedRows(pld.results);
    expect(rows[0]!.key).toBe("priceToFfo");
    const ffo = pld.results.valuation.comps.priceToFfo!;
    expect(cellOf(rows, "priceToFfo", 5)!.value).toBeCloseTo(ffo.mid, 9);
    // A yield gives the lower value at its upper quartile.
    const yieldRow = rows.find((row) => row.key === "dividendYield")!;
    if (yieldRow.cells![4]!.value !== null) expect(yieldRow.cells![4]!.value!).toBeLessThanOrEqual(yieldRow.cells![6]!.value!);
    const peers = Object.values(pld.context.reference.peerFigures);
    const table = peerRows(pld.results, peers, { ticker: "PLD", name: "Prologis" }, pld.quote);
    expect(table.map((row) => row.key)).toEqual(["PLD", ...peers.map((peer) => peer.ticker), "median"]);
    expect(driverRows(pld.results, peers, { ticker: "PLD", name: "Prologis" })).toHaveLength(peers.length + 1);
    expect(compsTitle(pld.results, "Prologis", peers.length)).toMatch(/^Peers trade at a median [\d.]+x P\/FFO, which puts Prologis at \$[\d,.]+ to \$[\d,.]+ a share$/);
    expect(compsTitle(pld.results, "Prologis", 0)).toBe("No peers are chosen for Prologis yet");
  });

  it("recompute on the peers in use", async () => {
    const { company, quote, defaults, context } = await open("PLD");
    const settings: ReitViewSettings = { ...defaults.settings, peerEdits: { added: [], removed: Object.keys(context.reference.peerFigures).slice(0, 6) } };
    const fewer = reitSpec.evaluate(company, quote, settings, contextWithPeers(context, settings.peerEdits)) as ReitResults;
    expect(fewer.valuation.comps.priceToFfo).toBeNull(); // two peers left: no range
  });
});

describe("precedents, overview and memo", () => {
  it("say there are no deals until some are saved, and value on them once three are", async () => {
    const { results } = await open("PLD");
    expect(precedentRangeRows(results).every((row) => row.cells!.slice(1).every((cell) => cell!.value === null))).toBe(true);
    expect(dealTitle(results, "Prologis", 0)).toContain("three with the same multiple are needed");
    const deals = [0.05, 0.055, 0.06].map((capRate, i) => ({
      id: `d${i}`,
      kind: "reit" as const,
      target: `Target ${i}`,
      acquirer: "Buyer",
      announced: `2024-0${i + 1}-01`,
      filing: { cik: "0", accession: "0", form: "DEFM14A", filed: "2024-03-01", url: "https://www.sec.gov/" },
      equityValue: 1e9,
      multiples: { capRate, priceToFfo: 18 + i },
      quotes: [{ metric: "capRate", words: "an implied cap rate of 5.0%" }],
    }));
    expect(dealRows(deals).map((row) => row.key)).toEqual(["d2", "d1", "d0"]);
    expect(dealRows(deals)[2]!.cells![3]!.source).toMatchObject({ kind: "reported", note: "an implied cap rate of 5.0%" });
  });

  it("give every football bar a row and every memo fact a cell that opens its source", async () => {
    const { company, quote, context, results } = await open("SPG");
    const football = reitSpec.footballRows(results, context, quote);
    const methods = methodRows(football, quote);
    expect(methods.map((row) => row.key)).toEqual(football.map((row) => row.id));
    const figures = keyFigureRows(results, company, quote);
    expect(cellOf(figures, "value")!.value).toBeCloseTo(results.headline.perShare!, 9);
    const groups = memoRows(reitSpec.memoFacts(results, company, quote));
    expect(groups.map((group) => group.group)).toEqual(["Valuation", "Earnings", "Balance sheet", "Assumptions"]);
    for (const group of groups) for (const row of group.rows) expect(row.cells![0]!.source.kind).not.toBe("missing");
  });
});

describe("every saved REIT", () => {
  it.each(TICKERS)("%s: every table builds, with no figure that is not a number", async (ticker) => {
    const { company, quote, context, defaults, results } = await open(ticker);
    const notes = defaults.fieldNotes ?? {};
    const tables: SheetRow[][] = [
      reitLineRows(company, reitPeriods(company, "annual"), results.settings.recurringCapexShare),
      reitLineRows(company, reitPeriods(company, "quarterly"), results.settings.recurringCapexShare),
      navBuildRows(results, company, notes),
      navResultRows(results, quote),
      ddmRows(results),
      ddmSummaryRows(results),
      capRateStripRows(results),
      gridRows(results.valuation.capRate.grid, results.settings, results.valuation.nav.reason),
      impliedCapRateRows(results, quote, company),
      leverageRows(results, company),
      ladderRows(results, company),
      impliedRows(results),
      peerRows(results, Object.values(context.reference.peerFigures), { ticker, name: company.identity.name }, quote),
      methodRows(reitSpec.footballRows(results, context, quote), quote),
      keyFigureRows(results, company, quote),
      precedentRangeRows(results),
      ...memoRows(reitSpec.memoFacts(results, company, quote)).map((group) => group.rows),
    ];
    for (const rows of tables) for (const value of values(rows)) expect(Number.isFinite(value)).toBe(true);
    // The workbook's NAV, implied cap rate, grid centre and dividend discount are the engine's.
    const workbook = buildReitWorkbook({ company, quote, results, notes: defaults.notes, generatedOn: "2026-12-11", savedData: true });
    const nav = findSheet(workbook, REIT_SHEET.nav);
    const at = (cell: string) => shown(nav.cells.get(cell));
    const navPerShare = results.valuation.nav.perShare;
    if (navPerShare !== null) {
      expect(at(`B${NAV_ROW.navPerShare}`) as number).toBeCloseTo(navPerShare, 6);
      expect(at(`B${NAV_ROW.difference}`) as number).toBeCloseTo(0, 6);
      expect(at(`E${NAV_ROW.gridFirst + 1}`) as number).toBeCloseTo(navPerShare, 6);
    }
    if (results.valuation.impliedCapRate !== null) expect(at(`B${NAV_ROW.impliedCapRate}`) as number).toBeCloseTo(results.valuation.impliedCapRate, 9);
    const ddm = results.valuation.dividendDiscount.perShare;
    const ddmRow = NAV_ROW.gridFirst + 3 + 2 + DDM_OFFSET.perShare;
    if (ddm !== null) expect(at(`B${ddmRow}`) as number).toBeCloseTo(ddm, 6);
  });
});
