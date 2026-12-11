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
  companies: Record<string, KindPeerFigures>;
}

const FILE = file as unknown as KindPeerFiguresFile;

/** The saved figures for each of these peers that has them, by ticker. */
export function kindPeerFigures(tickers: readonly string[]): Record<string, KindPeerFigures> {
  const out: Record<string, KindPeerFigures> = {};
  for (const ticker of tickers) {
    const entry = FILE.companies[ticker.toUpperCase()];
    if (entry) out[ticker.toUpperCase()] = entry;
  }
  return out;
}

/** Every saved company of a kind, for a regression across the kind. */
export function kindCompanies(kind: SectorKind): KindPeerFigures[] {
  return Object.values(FILE.companies).filter((entry) => entry.kind === kind);
}
