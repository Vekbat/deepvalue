import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { calculateComps, tradingMultiples } from "@/engines/comps/engine";
import type { HistoricalFinancials } from "@/engines/shared/financials";
import { asPeer, asSubject, marketValue, peerFigures, SAVED_PEER_GROUPS, startingPeers, tradingMetrics } from "@/workspace/peers";

const loaded = new Map<string, HistoricalFinancials>();
beforeAll(async () => {
  for (const ticker of DEMO_TICKERS) loaded.set(ticker, toHistoricalFinancials((await loadSnapshot(ticker)).financials));
});

describe("peer figures", () => {
  it("read the last twelve months and the latest balance sheet", () => {
    const hca = loaded.get("HCA")!;
    const figures = peerFigures(hca, "HCA Healthcare", "LTM Sep 2026");
    expect(figures.ticker).toBe("HCA");
    expect(figures.revenue).toBe(hca.ltm.incomeStatement!.revenue);
    expect(figures.ebit).toBe(hca.ltm.incomeStatement!.operatingIncome);
    expect(figures.dilutedShares).toBe(hca.ltm.incomeStatement!.weightedAverageSharesOutDiluted);
  });

  it("count noncontrolling interests and preferred stock with net debt, since both rank ahead of the common equity", () => {
    const hca = loaded.get("HCA")!;
    const sheet = hca.ltm.balanceSheet!;
    const figures = peerFigures(hca, "HCA Healthcare", "LTM");
    expect(figures.netDebtAndOtherClaims).toBe(sheet.netDebt! + (sheet.minorityInterest ?? 0) + (sheet.preferredStock ?? 0));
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
  it("place every saved company in at most one group, and only saved companies", () => {
    const placed = SAVED_PEER_GROUPS.flatMap((group) => group.tickers);
    expect(new Set(placed).size).toBe(placed.length);
    for (const ticker of placed) expect(DEMO_TICKERS as readonly string[]).toContain(ticker);
  });

  it("offer the rest of a company's group, never the company itself", () => {
    const { group, tickers } = startingPeers("ko");
    expect(group).toBe("Consumer staples");
    expect(tickers).toEqual(["PG", "PEP"]);
  });

  it("offer nothing for a company outside every group", () => {
    expect(startingPeers("DIS")).toEqual({ group: null, tickers: [] });
    expect(startingPeers("ZZZZ")).toEqual({ group: null, tickers: [] });
  });

  it("give a group large enough to take quartiles from, once prices are in", () => {
    // Technology: seven peers for Apple, each at an arbitrary price, is enough for every multiple.
    const subject = asSubject(peerFigures(loaded.get("AAPL")!, "Apple", "LTM"));
    const peers = startingPeers("AAPL").tickers.map((ticker) => asPeer(peerFigures(loaded.get(ticker)!, ticker, "LTM"), 100));
    const result = calculateComps(subject, peers);
    expect(result.implied.map((range) => range.kind)).toEqual(["evRevenue", "evEbitda", "evEbit", "priceEarnings"]);
    for (const range of result.implied) expect(range.low.perShare!).toBeLessThanOrEqual(range.high.perShare!);
  });
});
