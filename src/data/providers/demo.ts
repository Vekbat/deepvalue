// =============================================================================
// DEMO PROVIDER
// Serves the snapshots saved in src/data/demo/. No network and no keys, so the
// app works for anyone who opens it.
// =============================================================================

import type { PeerFigures } from "../../workspace/peers";
import { DEMO_TICKERS, type DemoTicker } from "../demo/companies";
import type { CompanyFinancials } from "../model";
import {
  CompanyNotFoundError,
  type CompanySearchResult,
  type FinancialsProvider,
  type MarketDataProvider,
  type MarketQuote,
} from "./types";

export interface CompanySnapshot {
  financials: CompanyFinancials;
  /** Null when the snapshot was captured without a price source. */
  quote: MarketQuote | null;
}

/** Raised for a company outside the saved set while the app is running on saved data. */
export class NotInDemoError extends CompanyNotFoundError {
  constructor(ticker: string) {
    super(ticker);
    this.name = "NotInDemoError";
    this.message = `"${ticker}" is not one of the ${DEMO_TICKERS.length} companies with saved data, and this copy of the app is running on saved data only.`;
  }
}

/**
 * The starting peers that are not among the saved companies: only the figures
 * the comparables read, with the filing behind each, and a price when one was
 * saved. Written by scripts/capture-peers.ts.
 */
export interface SavedPeers {
  savedOn: string;
  peers: Record<string, { figures: PeerFigures; quote: MarketQuote | null }>;
}

let savedPeers: Promise<SavedPeers> | null = null;

export function loadSavedPeers(): Promise<SavedPeers> {
  savedPeers ??= import("../demo/peers.json").then((module) => module.default as unknown as SavedPeers);
  return savedPeers;
}

/** A saved outside peer, or null when the ticker is not one. */
export async function savedPeer(ticker: string): Promise<SavedPeers["peers"][string] | null> {
  return (await loadSavedPeers()).peers[ticker.trim().toUpperCase()] ?? null;
}

export const isDemoTicker = (ticker: string): ticker is DemoTicker =>
  (DEMO_TICKERS as readonly string[]).includes(ticker);

export async function loadSnapshot(ticker: string): Promise<CompanySnapshot> {
  const symbol = ticker.trim().toUpperCase();
  if (!isDemoTicker(symbol)) throw new NotInDemoError(symbol);
  const snapshotModule = (await import(`../demo/${symbol}.json`)) as { default: CompanySnapshot };
  return snapshotModule.default;
}

let index: Promise<CompanySearchResult[]> | null = null;

/** Ticker and name of every saved company. Read once and kept, since search runs on every keystroke. */
export function demoIndex(): Promise<CompanySearchResult[]> {
  index ??= Promise.all(
    DEMO_TICKERS.map(async (ticker) => {
      const { identity } = (await loadSnapshot(ticker)).financials;
      return { ticker, name: identity.name, cik: identity.cik };
    }),
  );
  return index;
}

export class DemoProvider implements FinancialsProvider, MarketDataProvider {
  readonly name = "Saved demo data";

  async search(query: string, limit = 10): Promise<CompanySearchResult[]> {
    const needle = query.trim().toUpperCase();
    if (!needle) return [];
    const all = await demoIndex();
    return all
      .filter((entry) => entry.ticker.startsWith(needle) || entry.name.toUpperCase().includes(needle))
      .sort((a, b) => Number(b.ticker === needle) - Number(a.ticker === needle))
      .slice(0, limit);
  }

  async getFinancials(ticker: string): Promise<CompanyFinancials> {
    return (await loadSnapshot(ticker)).financials;
  }

  async getQuote(ticker: string): Promise<MarketQuote | null> {
    const symbol = ticker.trim().toUpperCase();
    if (isDemoTicker(symbol)) return (await loadSnapshot(symbol)).quote;
    return (await savedPeer(symbol))?.quote ?? null;
  }
}
