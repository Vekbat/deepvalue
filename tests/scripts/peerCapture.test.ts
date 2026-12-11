import { describe, expect, it, vi } from "vitest";
import { loadSnapshot, loadSavedPeers } from "@/data/providers/demo";
import { toHistoricalFinancials } from "@/data/model";
import { incomeStatement, balanceSheet, cashFlowStatement, type HistoricalFinancials } from "@/engines/shared/financials";
import { minorityClaim } from "@/workspace/capital";
import { filedPeerFigures } from "@/workspace/peers";
import peerMultiples from "@/data/reference/peer-multiples.json";

vi.mock("server-only", () => ({}));
const { peerEntryAt } = await import("../../scripts/capture-peers");

/**
 * An outside peer's price-dependent figures (outside review finding 3): its options' treasury-method dilution and its
 * minority interests' value are worked out at the saved close and saved with the figures, as an in-index peer's are.
 * The 23 captured on Dec 8, 2026 had been saved before a price existed, so they carried neither.
 */

describe("a first capture at the close", () => {
  it("values the options at the price: the saved entry is the priced replay, not the unpriced one", async () => {
    // Analog Devices: 766,000 options at $127.59, in the money at $338.20.
    const snapshot = await loadSnapshot("ADI");
    const price = snapshot.quote!.price;
    const priced = peerEntryAt(snapshot.financials, price);
    const replay = filedPeerFigures(toHistoricalFinancials(snapshot.financials), snapshot.financials.identity.name, "x", price);
    const unpriced = filedPeerFigures(toHistoricalFinancials(snapshot.financials), snapshot.financials.identity.name, "x", null);
    expect(priced.dilutedShares).toBe(replay.dilutedShares);
    expect(priced.netDebtAndOtherClaims).toBe(replay.netDebtAndOtherClaims);
    expect(priced.ticker).toBe(snapshot.financials.identity.ticker);
    // The treasury method adds options × (1 − strike / price): 766,000 × (1 − 127.59 / 338.20) = 0.477m shares.
    expect(priced.dilutedShares! - unpriced.dilutedShares!).toBeCloseTo(766_000 * (1 - 127.59 / price), -3);
    expect(priced.dilutedShares!).toBeGreaterThan(unpriced.dilutedShares!);
    expect(priced.sources?.dilutedShares).toBeDefined();
  });
});

describe("the saved outside peers are valued at their saved close", () => {
  it("holds Nextracker's options at the treasury method: 152.744m shares, 12.87x EV / EBITDA", async () => {
    const saved = await loadSavedPeers();
    const nxt = saved.peers.NXT!;
    // 10-Q 0001852131-26-000058: 150.576m shares. 10-K 0001852131-26-000017: 3.521m options at $27.48; close $71.56.
    expect(nxt.quote!.price).toBe(71.56);
    expect(nxt.figures.dilutedShares! / 1e6).toBeCloseTo(150.576 + 3.521 * (1 - 27.48 / 71.56), 2);
    expect(nxt.figures.dilutedShares! / 1e6).toBeCloseTo(152.744, 3);
    expect((peerMultiples.companies as unknown as Record<string, { multiples: { evEbitda: number } }>).NXT!.multiples.evEbitda).toBe(12.87);
  });

  it("values BorgWarner's minority interest as an in-index peer's: 1,839m of claims, 5.89x, not 195m of book and 5.69x", async () => {
    const saved = await loadSavedPeers();
    expect(saved.peers.BWA!.figures.netDebtAndOtherClaims! / 1e6).toBe(1839);
    expect((peerMultiples.companies as unknown as Record<string, { multiples: { evEbitda: number } }>).BWA!.multiples.evEbitda).toBe(5.89);
  });

  it("adds the options to Lear's, TechnipFMC's, US Foods' and Chefs' Warehouse's share counts", async () => {
    const saved = await loadSavedPeers();
    for (const ticker of ["LEA", "FTI", "USFD", "CHEF"]) {
      const sources = saved.peers[ticker]!.figures.sources?.dilutedShares as { formula: string } | undefined;
      expect(sources?.formula, ticker).toMatch(/net new shares from [\d.]+ million options/);
    }
  });

  it("has no peer saved with its options or minorities left unvalued for want of a price", async () => {
    const saved = await loadSavedPeers();
    for (const [ticker, entry] of Object.entries(saved.peers)) {
      expect(entry.quote?.price, ticker).toBeGreaterThan(0);
      const text = JSON.stringify(entry.figures.sources ?? {});
      expect(text, ticker).not.toContain("until there is a share price");
      expect(text, ticker).not.toContain("no share price to capitalise");
    }
  });
});

describe("a minority interest the latest balance sheet no longer carries is not a claim", () => {
  const years = (share: number) =>
    [2023, 2024, 2025].map((year) => incomeStatement({ date: `${year}-12-31`, fiscalYear: year, period: "FY", revenue: 1000e6, netIncome: 100e6, minorityShareOfProfit: share }));
  const company = (book: number, share: number): HistoricalFinancials => ({
    symbol: "TEST",
    currency: "USD",
    annual: {
      incomeStatements: years(share),
      balanceSheets: [balanceSheet({ date: "2025-12-31", fiscalYear: 2025, period: "FY", minorityInterest: book })],
      cashFlowStatements: [cashFlowStatement({ date: "2025-12-31", fiscalYear: 2025, period: "FY" })],
    },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    ltm: { incomeStatement: null, balanceSheet: null, cashFlowStatement: null },
  });

  it("values nothing for earlier years' minority profit when the balance sheet carries none (Nextracker, Flex)", () => {
    const claim = minorityClaim(company(0, 50e6), 2000e6);
    expect(claim.value).toBe(0);
    expect(claim.priceEarnings).toBeNull();
    expect(claim.basis).toMatch(/carries no noncontrolling interest/);
  });

  it("still capitalises the profit of an interest the balance sheet carries", () => {
    const claim = minorityClaim(company(100e6, 50e6), 2000e6);
    // Their 50m at the company's own P/E (2,000m over 100m = 20x), held at three times the 100m of book: 300m.
    expect(claim.value).toBe(300e6);
  });
});
