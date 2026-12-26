// =============================================================================
// THE UNIVERSE
// Every company the app knows of in saved data: the members of the S&P 500 it
// covers, those it does not (with the reason), and the featured 25. Read from
// companies.json, a small file written by scripts/capture-universe.ts from the
// manifest; nothing else keeps a list of companies.
// =============================================================================

import { companyKind, isBuiltKind, kindFromSic, KIND_LABEL, type CompanyKind } from "@/data/kinds";
import type { IndexChange } from "./indexChange";
import indexFile from "./companies.json";

/**
 * covered: saved, and every accuracy gate passed.
 * covered-with-notes: saved, with one footnoted exception to a gate.
 * covered-with-review: saved and open, but its statements or its default figures failed a check (src/data/universe/
 *   checks.ts: a line in the wrong scale, capex above EBITDA, a DCF far from the price for a named reason): the page
 *   says why in one line and its headline leads with the comparables.
 * covered-different-lens: saved and open, and permanently valued on another lens than the DCF: a regulated utility,
 *   a managed care insurer, an industrial with a captive finance arm the filings do not separate. The page says so
 *   and its headline leads with the comparables, the DCF beside them.
 * not-covered: listed, with the reason; there is no saved model.
 * pending: on the list, not yet captured or checked.
 */
export type CoverageState = "covered" | "covered-with-notes" | "covered-with-review" | "covered-different-lens" | "not-covered" | "pending";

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
  /** For a covered-with-review company: why its figures need review, in one plain sentence naming the driver. */
  review?: string;
  /** True when the review is the stability or extremes check's alone: shown, without moving the lead method. */
  reviewKeepsLead?: boolean;
  /** For a covered-different-lens company: why the DCF is not its main lens, in one plain sentence. */
  lens?: string;
  /**
   * True when the release the universe report last wrote published the comparables' lead and the DCF's terminal share
   * gave it them: above 90%, or from 88% to 90% where they already led (src/workspace/lens.ts, terminalRule and
   * recordedTerminalLead). Absent otherwise, including where the comparables' value was not meaningful and the DCF led.
   */
  terminalComps?: boolean;
  /** One of the 25 companies with hand-picked peers and golden tests. */
  featured?: boolean;
}

export interface UniverseIndex {
  /** What the list is, in words, e.g. "Members of the S&P 500 index on Dec 9, 2026". */
  description: string;
  /** ISO date the membership was taken. */
  asOf: string;
  /** Set while the index differs from this list. `asOf` is then the last date it did not. */
  indexChange?: IndexChange;
  entries: UniverseEntry[];
}

export const UNIVERSE = indexFile as UniverseIndex;

const bySymbol = new Map(UNIVERSE.entries.map((entry) => [entry.ticker, entry]));

/** A company with a saved snapshot the app can open. */
export const hasSnapshot = (entry: UniverseEntry): boolean =>
  entry.state === "covered" ||
  entry.state === "covered-with-notes" ||
  entry.state === "covered-with-review" ||
  entry.state === "covered-different-lens";

export function universeEntry(ticker: string): UniverseEntry | null {
  return bySymbol.get(ticker.trim().toUpperCase()) ?? null;
}

/** Tickers with a saved snapshot, in list order. */
export const SAVED_TICKERS: readonly string[] = UNIVERSE.entries.filter(hasSnapshot).map((entry) => entry.ticker);

export const isSavedTicker = (ticker: string): boolean => {
  const entry = universeEntry(ticker);
  return entry !== null && hasSnapshot(entry);
};

/**
 * A company's kind: from its index entry when the company is the index member of that ticker (same CIK), else from its
 * SEC industry code (an outside peer, or a report the analyst uploaded).
 */
export function kindOf(identity: { ticker: string; cik?: string | null; sic?: string | null }): CompanyKind {
  const entry = universeEntry(identity.ticker);
  return entry && identity.cik && entry.cik === identity.cik ? companyKind(entry) : kindFromSic(identity.sic);
}

/** For a company of a kind the methods here do not fit yet, what it is ("a bank, lender or broker-dealer"); otherwise null. */
export function unbuiltKind(identity: { ticker: string; cik?: string | null; sic?: string | null }): string | null {
  const kind = kindOf(identity);
  return isBuiltKind(kind) ? null : KIND_LABEL[kind];
}
