import { NextResponse } from "next/server";
import { loadSavedPeers } from "@/data/providers/demo";
import { companyKind } from "@/data/kinds";
import { hasSnapshot, UNIVERSE } from "@/data/universe";
import { displayName, type PeerSuggestion } from "@/data/universe/directory";

/** The list is the same for everyone and changes only with the saved data, so it is built once. */
export const dynamic = "force-static";

/**
 * Every company the app has saved figures for, to suggest as a peer: those
 * with a saved snapshot, and the starting peers saved on their own beside them.
 */
export async function GET() {
  const saved: PeerSuggestion[] = UNIVERSE.entries
    .filter((entry) => hasSnapshot(entry) && companyKind(entry) === "operating")
    .map((entry) => ({ ticker: entry.ticker, name: displayName(entry.name), group: entry.group, sector: entry.gicsSector ?? null }));
  const known = new Set(saved.map((entry) => entry.ticker));
  const byTicker = new Map(UNIVERSE.entries.map((entry) => [entry.ticker, entry]));
  const outside = Object.entries((await loadSavedPeers()).peers)
    .filter(([ticker]) => !known.has(ticker))
    .map(([ticker, peer]): PeerSuggestion => {
      const entry = byTicker.get(ticker);
      return { ticker, name: displayName(peer.figures.name || entry?.name || ticker), group: entry?.group ?? null, sector: entry?.gicsSector ?? null };
    });
  return NextResponse.json({ peers: [...saved, ...outside].sort((a, b) => a.ticker.localeCompare(b.ticker)) });
}
