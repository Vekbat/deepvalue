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
  /** Every saved company's own figures at this release's close. */
  companies: Record<string, SeededPeer>;
  /**
   * An issuer the release carries (scripts/refresh/carried.ts), as a peer: its last good release's figures, dated by
   * `carriedAsOf` and flagged. Absent when none is carried.
   */
  carried?: Record<string, SeededPeer>;
}

const FILE = file as unknown as PeerMultiplesFile;

/** The saved figures for each of these peers that has them, by ticker, without the multiples (peerMultiples). */
export function seededPeers(tickers: readonly string[]): Record<string, PeerData> {
  const out: Record<string, PeerData> = {};
  for (const ticker of tickers) {
    const entry = peerMultiples(ticker);
    if (!entry) continue;
    const { multiples: _multiples, ...peer } = entry;
    void _multiples;
    out[ticker.toUpperCase()] = peer;
  }
  return out;
}

/**
 * A saved company's own comparables figures and the multiples they give at this release's close; null where it has
 * none. For the company itself: its own model, its Terminal row and the reconciliation. Never a peer's (peerMultiples).
 */
export function savedMultiples(ticker: string): SeededPeer | null {
  return FILE.companies[ticker.toUpperCase()] ?? null;
}

/**
 * A company's figures as another company's peer or benchmark: a carried issuer's last good release's (dated, flagged),
 * never this week's close on its old statements; otherwise its own (savedMultiples).
 */
export function peerMultiples(ticker: string): SeededPeer | null {
  return FILE.carried?.[ticker.toUpperCase()] ?? savedMultiples(ticker);
}

/** The day the saved multiples' prices are from. */
export const SAVED_MULTIPLES_PRICE_DATE = FILE.priceDate;
