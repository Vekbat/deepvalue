// =============================================================================
// KIND PEER FIGURES, SAVED
// Every saved bank's, insurer's, REIT's and sum-of-the-parts company's own
// comparables figures at its saved price (P/TBV, ROTCE, P/FFO, implied cap
// rate), written by scripts/universe/peer-multiples.ts with each kind's
// spec.peerFigures. Read on the server, so a company's comparables are in the
// first page it serves. Server only: the file holds every company.
// =============================================================================

import "server-only";
import type { SectorKind } from "@/data/sector";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import file from "./kind-peer-figures.json";

interface KindPeerFiguresFile {
  description: string;
  priceDate: string | null;
  written: string;
  /** Every saved company's own figures at this release's close. */
  companies: Record<string, KindPeerFigures>;
  /** An issuer the release carries, as a peer: its last good release's figures, dated and flagged (peerMultiples.ts). */
  carried?: Record<string, KindPeerFigures>;
}

const FILE = file as unknown as KindPeerFiguresFile;
const asPeer = (ticker: string) => FILE.carried?.[ticker] ?? FILE.companies[ticker];

/** The saved figures for each of these peers that has them, by ticker: a carried issuer's as its last good release's. */
export function kindPeerFigures(tickers: readonly string[]): Record<string, KindPeerFigures> {
  const out: Record<string, KindPeerFigures> = {};
  for (const ticker of tickers) {
    const entry = asPeer(ticker.toUpperCase());
    if (entry) out[ticker.toUpperCase()] = entry;
  }
  return out;
}

/** A saved company's own kind figures at this release's close, for the company itself (never a carried peer's). */
export function ownKindFigures(ticker: string): KindPeerFigures | null {
  return FILE.companies[ticker.toUpperCase()] ?? null;
}

/** Every saved company of a kind, as peers, for a regression across the kind. */
export function kindCompanies(kind: SectorKind): KindPeerFigures[] {
  return Object.keys(FILE.companies).map(asPeer).filter((entry) => entry.kind === kind);
}
