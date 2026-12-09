// =============================================================================
// THE UNIVERSE
// Every company the app knows of in saved data: the members of the S&P 500 it
// covers, those it does not (with the reason), and the featured 25. Read from
// companies.json, a small file written by scripts/capture-universe.ts from the
// manifest; nothing else keeps a list of companies.
// =============================================================================

import indexFile from "./companies.json";

/**
 * covered: saved, and every accuracy gate passed.
 * covered-with-notes: saved, with one footnoted exception to a gate.
 * covered-with-review: saved and open, but its default figures failed an output check (a DCF far from the price,
 *   EBITDA that does not tie to pre-tax income, a missing capex or D&A line): the page says why in one line and
 *   its headline leads with the comparables.
 * not-covered: listed, with the reason; there is no saved model.
 * pending: on the list, not yet captured or checked.
 */
export type CoverageState = "covered" | "covered-with-notes" | "covered-with-review" | "not-covered" | "pending";

export interface UniverseEntry {
  ticker: string;
  name: string;
  cik: string;
  /** US SIC code from the company's SEC filings. */
  sic: string | null;
  /** The industry group the app shows: the GICS sub-industry for index members. */
  group: string | null;
  /** GICS sector, for grouping the directory. */
  gicsSector?: string | null;
  state: CoverageState;
  /** Why a company is not covered, in a sentence. */
  reason?: string;
  /**
   * For a covered-with-notes company: the one exception to the accuracy gates, in a sentence a reader sees. For a
   * covered company: a treatment of its figures a reader should know (a captive finance arm's debt left out).
   */
  note?: string;
  /** For a covered-with-review company: why its default figures need review, in one plain sentence. */
  review?: string;
  /** One of the 25 companies with hand-picked peers and golden tests. */
  featured?: boolean;
}

export interface UniverseIndex {
  /** What the list is, in words, e.g. "Members of the S&P 500 index on Dec 9, 2026". */
  description: string;
  /** ISO date the membership was taken. */
  asOf: string;
  entries: UniverseEntry[];
}

export const UNIVERSE = indexFile as UniverseIndex;

const bySymbol = new Map(UNIVERSE.entries.map((entry) => [entry.ticker, entry]));

/** A company with a saved snapshot the app can open. */
export const hasSnapshot = (entry: UniverseEntry): boolean =>
  entry.state === "covered" || entry.state === "covered-with-notes" || entry.state === "covered-with-review";

export function universeEntry(ticker: string): UniverseEntry | null {
  return bySymbol.get(ticker.trim().toUpperCase()) ?? null;
}

/** Tickers with a saved snapshot, in list order. */
export const SAVED_TICKERS: readonly string[] = UNIVERSE.entries.filter(hasSnapshot).map((entry) => entry.ticker);

export const isSavedTicker = (ticker: string): boolean => {
  const entry = universeEntry(ticker);
  return entry !== null && hasSnapshot(entry);
};
