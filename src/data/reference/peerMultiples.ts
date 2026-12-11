// =============================================================================
// PEER MULTIPLES, SAVED
// Every saved company's and saved peer's comparables figures at its saved price
// (written by scripts/universe/peer-multiples.ts). The server hands a company's
// starting peers to the page with it, so the comparables are in the first paint.
// Server only: the file holds every company.
// =============================================================================

import "server-only";
import type { PeerData } from "@/workspace/relative";
import file from "./peer-multiples.json";

/** A peer as the comparables read it, with the multiples it gives at its saved price. */
export interface SeededPeer extends PeerData {
  /**
   * P/B and dividend yield are written for a saved company (not a saved outside peer, whose book and dividends are not
   * saved) from the run of scripts/universe/peer-multiples.ts that added them on; absent in a file written before.
   */
  multiples: { evEbitda: number | null; evRevenue: number | null; priceEarnings: number | null; priceToBook?: number | null; dividendYield?: number | null };
}

interface PeerMultiplesFile {
  description: string;
  priceDate: string | null;
  written: string;
  companies: Record<string, SeededPeer>;
}

const FILE = file as unknown as PeerMultiplesFile;

/** The saved figures for each of these peers that has them, by ticker, without the multiples. */
export function seededPeers(tickers: readonly string[]): Record<string, PeerData> {
  const out: Record<string, PeerData> = {};
  for (const ticker of tickers) {
    const entry = FILE.companies[ticker.toUpperCase()];
    if (!entry) continue;
    const { multiples: _multiples, ...peer } = entry;
    void _multiples;
    out[ticker.toUpperCase()] = peer;
  }
  return out;
}

/** A saved company's own comparables figures and the multiples they give at its saved price; null where it has none. */
export function savedMultiples(ticker: string): SeededPeer | null {
  return FILE.companies[ticker.toUpperCase()] ?? null;
}

/** The day the saved multiples' prices are from. */
export const SAVED_MULTIPLES_PRICE_DATE = FILE.priceDate;
