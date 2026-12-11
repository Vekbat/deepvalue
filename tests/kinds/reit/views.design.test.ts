// The REIT views' design rules (the K11 design review): every memo figure fits a phone's figure column and every
// sentence is given in words, and the rest of the review's rules as they are added. Run on every saved REIT.

import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import peerFile from "@/data/reference/kind-peer-figures.json";
import { universeEntry } from "@/data/universe";
import { reitSpec } from "@/workspace/kinds/reit";
import type { KindContext, KindPeerFigures } from "@/workspace/kinds/types";
import { isMemoFigure, memoRows, memoWords } from "@/components/tabs/reit/overviewTables";

const SAVED = (peerFile as unknown as { companies: Record<string, KindPeerFigures> }).companies;
const TICKERS = Object.keys(SAVED).sort();

const snapshotOf = async (ticker: string) => (await import(`@/data/demo/${ticker}.json`)).default as unknown as { financials: CompanyFinancials; quote: MarketQuote | null };
const contextOf = (ticker: string): KindContext => {
  const peers = TICKERS.filter((t) => t !== ticker).slice(0, 8);
  return {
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
  };
};

async function openReit(ticker: string) {
  const { financials: company, quote } = await snapshotOf(ticker);
  const context = contextOf(ticker);
  const defaults = reitSpec.defaults(company, quote, context);
  const results = reitSpec.evaluate(company, quote, defaults.settings, context);
  return { company, quote, context, defaults, results };
}

describe("the REIT memo", () => {
  it.each(TICKERS)("%s: figures in the table, short enough for a phone; sentences given in words; every fact placed once", async (ticker) => {
    const { company, quote, results } = await openReit(ticker);
    const facts = reitSpec.memoFacts(results, company, quote).filter((fact) => fact.label !== "Method");
    const rows = memoRows(facts, results.valuation.multiples).flatMap((group) => group.rows);
    const words = memoWords(facts);
    expect(rows.length + words.length).toBe(facts.length);
    for (const row of rows) {
      const cell = row.cells![0]!;
      expect(cell.source.kind).not.toBe("missing");
      expect((cell.display ?? "").length).toBeLessThanOrEqual(34);
      expect(cell.display).not.toMatch(/[;.]\s/);
    }
    for (const fact of words) expect(isMemoFigure({ group: fact.group, label: fact.label, value: fact.value })).toBe(false);
    // The value per share is the headline figure the view opens on.
    expect(rows.some((row) => row.key === "Valuation-Value per share")).toBe(results.headline.perShare !== null);
  });

  it("shows P/FFO and P/AFFO above 40x as not meaningful, as the other tabs do, the figure kept in its source", async () => {
    const { company, quote, results } = await openReit("WELL");
    const facts = reitSpec.memoFacts(results, company, quote);
    const rows = memoRows(facts, results.valuation.multiples).flatMap((group) => group.rows);
    const ffo = rows.find((row) => row.label === "Price to FFO")!.cells![0]!;
    expect(results.valuation.multiples.priceToFfo!).toBeGreaterThan(40);
    expect(ffo.display).toBe("not meaningful");
    expect(ffo.source.kind === "derived" && ffo.source.formula).toContain("above 40x");
    const spg = await openReit("SPG");
    const spgRows = memoRows(reitSpec.memoFacts(spg.results, spg.company, spg.quote), spg.results.valuation.multiples).flatMap((group) => group.rows);
    expect(spgRows.find((row) => row.label === "Price to FFO")!.cells![0]!.display).toMatch(/x$/);
  });
});
