// =============================================================================
// DEMO PROVIDER
// Serves the snapshots saved in src/data/demo/. No network and no keys, so the
// app works for anyone who opens it.
// =============================================================================

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PeerFigures } from "../../workspace/peers";
import { isSavedTicker, SAVED_TICKERS, UNIVERSE, hasSnapshot } from "../universe";
import { displayName, searchUniverse } from "../universe/directory";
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
    this.message = `"${ticker}" is not one of the ${SAVED_TICKERS.length} companies with saved data, and this copy of the app is running on saved data only.`;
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
  // Read the original JSON, as for member snapshots. Bundling this file as
  // JavaScript can change the final bit of decimal source amounts.
  savedPeers ??= readFile(join(process.cwd(), "src", "data", "demo", "peers.json"), "utf8")
    .then(text => JSON.parse(text) as SavedPeers);
  return savedPeers;
}

/** A saved outside peer, or null when the ticker is not one. */
export async function savedPeer(ticker: string): Promise<SavedPeers["peers"][string] | null> {
  return (await loadSavedPeers()).peers[ticker.trim().toUpperCase()] ?? null;
}

/** A company with a saved snapshot. */
export const isDemoTicker = (ticker: string): boolean => isSavedTicker(ticker);

export async function loadSnapshot(ticker: string): Promise<CompanySnapshot> {
  const symbol = ticker.trim().toUpperCase();
  if (!isDemoTicker(symbol)) throw new NotInDemoError(symbol);
  // Read from disk rather than imported: an import compiles every snapshot (about 60 MB for 400 companies)
  // into the server bundle a second time. next.config.ts includes the folder in each server function.
  if (!/^[A-Z][A-Z0-9-]{0,9}$/.test(symbol)) throw new NotInDemoError(symbol);
  const text = await readFile(join(process.cwd(), "src", "data", "demo", `${symbol}.json`), "utf8");
  return JSON.parse(text) as CompanySnapshot;
}

const savedIndex: CompanySearchResult[] = UNIVERSE.entries
  .filter(hasSnapshot)
  .map(({ ticker, name, cik }) => ({ ticker, name: displayName(name), cik }));

/** Ticker and name of every saved company, from the small universe index (never the snapshots themselves). */
export async function demoIndex(): Promise<CompanySearchResult[]> {
  return savedIndex;
}

export class DemoProvider implements FinancialsProvider, MarketDataProvider {
  readonly name = "Saved demo data";

  /**
   * Every company in the universe index, not only those that open: one that is
   * not covered, or not saved yet, is found so its page can say why.
   */
  async search(query: string, limit = 10): Promise<CompanySearchResult[]> {
    return searchUniverse(query, limit).map(({ ticker, name, cik }) => ({ ticker, name: displayName(name), cik }));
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
