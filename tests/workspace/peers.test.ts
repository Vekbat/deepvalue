import { shareCount } from "@/workspace/capital";
import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { isSavedTicker, SAVED_TICKERS, UNIVERSE } from "@/data/universe";
import UNIVERSE_PEERS from "@/data/universe/peers.json";
import { toHistoricalFinancials } from "@/data/model";
import { loadSavedPeers, loadSnapshot, type SavedPeers } from "@/data/providers/demo";
import { calculateComps, tradingMultiples } from "@/engines/comps/engine";
import type { HistoricalFinancials } from "@/engines/shared/financials";
import { asPeer, asSubject, marketValue, outsidePeers, peerFigures, startingPeers, STARTING_PEERS, tradingMetrics, type PeerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor, relativeRanges, type PeerData } from "@/workspace/relative";

const loaded = new Map<string, HistoricalFinancials>();
beforeAll(async () => {
  for (const ticker of DEMO_TICKERS) loaded.set(ticker, toHistoricalFinancials((await loadSnapshot(ticker)).financials));
});

// Index members waiting for their first capture (VMRK: its latest 10-Q is not yet in SEC company facts).
const PENDING = new Set(UNIVERSE.entries.filter((e) => e.state === "pending").map((e) => e.ticker));

describe("peer figures", () => {
  it("read the last twelve months and the latest balance sheet", () => {
    const hca = loaded.get("HCA")!;
    const figures = peerFigures(hca, "HCA Healthcare", "LTM Sep 2026");
    expect(figures.ticker).toBe("HCA");
    expect(figures.revenue).toBe(hca.ltm.incomeStatement!.revenue);
    expect(figures.ebit).toBe(hca.ltm.incomeStatement!.operatingIncome);
    // Shares outstanding at the latest filing, plus awards and options by the treasury method.
    expect(figures.dilutedShares).toBe(shareCount(hca, null).shares);
    expect(shareCount(hca, null).method).toBe("treasury");
  });

  it("count noncontrolling interests and preferred stock with net debt, since both rank ahead of the common equity", () => {
    const hca = loaded.get("HCA")!;
    const sheet = hca.ltm.balanceSheet!;
    const figures = peerFigures(hca, "HCA Healthcare", "LTM");
    // Debt less cash and short- and long-term investments, plus what ranks ahead of the common
    // equity (minority interests, preferred stock, the pension deficit), less equity-method stakes.
    const netDebt = sheet.totalDebt! - (sheet.cashAndCashEquivalents ?? 0) - (sheet.shortTermInvestments ?? 0) - Math.max(sheet.longTermInvestments ?? 0, 0);
    const claims = (sheet.minorityInterest ?? 0) + (sheet.preferredStock ?? 0) + (sheet.pensionDeficit ?? 0) - Math.max(sheet.equityMethodInvestments ?? 0, 0);
    expect(figures.netDebtAndOtherClaims).toBeCloseTo(netDebt + claims, 0);
    expect(figures.netDebtAndOtherClaims!).toBeGreaterThan(sheet.netDebt!);
  });

  it("have no market value without a price", () => {
    const figures = peerFigures(loaded.get("KO")!, "Coca-Cola", "LTM");
    expect(marketValue(figures, null)).toBeNull();
    expect(marketValue(figures, 0)).toBeNull();
    expect(marketValue(figures, 60)).toBe(60 * figures.dilutedShares!);
    expect(Object.values(tradingMultiples(tradingMetrics(figures, null))).every((value) => value === null)).toBe(true);
  });

  it.each(DEMO_TICKERS)("%s: every figure the multiples need is present", (ticker) => {
    const figures = peerFigures(loaded.get(ticker)!, ticker, "LTM");
    for (const key of ["revenue", "ebitda", "ebit", "netIncome", "netDebtAndOtherClaims", "dilutedShares"] as const) {
      expect(figures[key], `${ticker} ${key}`).not.toBeNull();
    }
    expect(figures.dilutedShares!).toBeGreaterThan(1_000_000);
  });
});

describe("starting peer sets", () => {
  let saved: SavedPeers;
  const quotes = new Map<string, number | null>();
  beforeAll(async () => {
    saved = await loadSavedPeers();
    // The 25 companies and every saved company their starting sets reach, read from their own snapshots.
    const needed = new Set<string>([...DEMO_TICKERS, ...DEMO_TICKERS.flatMap((ticker) => startingPeers(ticker).tickers).filter(isSavedTicker)]);
    for (const ticker of needed) {
      const snapshot = await loadSnapshot(ticker);
      if (!loaded.has(ticker)) loaded.set(ticker, toHistoricalFinancials(snapshot.financials));
      quotes.set(ticker, snapshot.quote?.price ?? null);
    }
  });

  /** A peer as the server sends it in demo mode: saved figures, saved price. */
  const peerData = (ticker: string): PeerData => {
    const outside = saved.peers[ticker];
    const figures: PeerFigures = outside ? outside.figures : peerFigures(loaded.get(ticker)!, ticker, "LTM");
    const price = outside ? (outside.quote?.price ?? null) : (quotes.get(ticker) ?? null);
    return { ...figures, price, priceSource: price === null ? null : "saved", priceAsOf: null };
  };

  it.each(DEMO_TICKERS)("%s: starts with five or six peers, never itself, each one saved", (ticker) => {
    const { group, tickers } = startingPeers(ticker);
    expect(group).not.toBeNull();
    expect(tickers.length).toBeGreaterThanOrEqual(5);
    expect(new Set(tickers).size).toBe(tickers.length);
    expect(tickers).not.toContain(ticker);
    for (const peer of tickers) expect(isSavedTicker(peer) || peer in saved.peers, `${ticker} → ${peer}`).toBe(true);
  });

  it("saves every outside peer the sets use, and none that has a snapshot of its own", () => {
    // A company with a snapshot is read from it; a second, older copy of its figures here would be served instead.
    expect(Object.keys(saved.peers).sort()).toEqual(outsidePeers(SAVED_TICKERS));
    expect(Object.keys(saved.peers).filter(isSavedTicker)).toEqual([]);
  });

  it("gives every peer in every company's set figures to read", () => {
    for (const [ticker, set] of Object.entries(UNIVERSE_PEERS)) {
      for (const peer of set.tickers) expect(isSavedTicker(peer) || peer in saved.peers || PENDING.has(peer), `${ticker} → ${peer}`).toBe(true);
    }
  });

  it("leaves only VMRK waiting for figures: a member pending its first capture, which its peers' pages leave out until then", () => {
    expect([...PENDING]).toEqual(["VMRK"]);
  });

  it("is read case-blind, and offers nothing for a company with no saved set", () => {
    expect(startingPeers("ko").tickers).toEqual([...STARTING_PEERS.KO!.tickers]);
    expect(startingPeers("ZZZZ")).toEqual({ group: null, tickers: [] });
  });

  it("saves a price and a filing source for every outside peer", () => {
    for (const [ticker, entry] of Object.entries(saved.peers)) {
      expect(entry.quote?.price, ticker).toBeGreaterThan(0);
      expect(entry.figures.ticker).toBe(ticker);
      expect(entry.figures.sources?.revenue.kind, ticker).toBeDefined();
    }
  });

  it.each(DEMO_TICKERS)("%s: its starting peers put both comparables bars on the football field with no keys", (ticker) => {
    const subject = peerFigures(loaded.get(ticker)!, ticker, "LTM");
    const peers = startingPeers(ticker).tickers;
    const data = Object.fromEntries(peers.map((peer) => [peer, peerData(peer)]));
    const comps = compsFor(subject, { peers, peerPrices: {} }, data);
    expect(comps.priced).toBe(peers.length);
    const { ranges } = relativeRanges(comps, precedentsFor(subject, [], null), []);
    const bars = ranges.filter((range) => range.method === "comps");
    expect(bars.map((range) => range.id).sort()).toEqual(["comps-evEbitda", "comps-priceEarnings"]);
    for (const bar of bars) {
      expect(bar.low).toBeGreaterThan(0);
      expect(bar.low).toBeLessThanOrEqual(bar.high);
    }
  });

  it("give a set large enough to take quartiles from for every multiple", () => {
    const subject = asSubject(peerFigures(loaded.get("AAPL")!, "Apple", "LTM"));
    const peers = startingPeers("AAPL").tickers.map((ticker) => asPeer(peerFigures(loaded.get(ticker)!, ticker, "LTM"), 100));
    const result = calculateComps(subject, peers);
    expect(result.implied.map((range) => range.kind)).toEqual(["evRevenue", "evEbitda", "evEbit", "priceEarnings"]);
    for (const range of result.implied) expect(range.low.perShare!).toBeLessThanOrEqual(range.high.perShare!);
  });
});

describe("starting peers for a company read from its accounts", () => {
  it("takes the saved set nearest its industry, that company included", () => {
    // Unilever, household and personal products (SIC 2840): Procter & Gamble's set.
    const { group, tickers } = startingPeers("UNILEV", "2840");
    expect(group).toBe(STARTING_PEERS.PG!.group);
    expect(tickers[0]).toBe("PG");
    expect(tickers).toHaveLength(6);
  });

  it("sends an industry with no saved company to the closest set", () => {
    // John Lewis, grocery stores (SIC 5411): the mass merchants and grocers.
    expect(startingPeers("JL", "5411").tickers).toContain("WMT");
  });

  it("starts empty rather than guess from another industry", () => {
    // ZZZZ is in no saved set and not in the S&P 500 list (XYZ, used here before, is now Block's ticker).
    expect(startingPeers("ZZZZ", "9999")).toEqual({ group: null, tickers: [] });
    expect(startingPeers("ZZZZ", null)).toEqual({ group: null, tickers: [] });
  });

  it("leaves a saved company's own set as it was", () => {
    expect(startingPeers("KO", "2840").tickers).toEqual([...STARTING_PEERS.KO!.tickers]);
  });
});
