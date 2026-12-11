// =============================================================================
// A REIT'S PEER SET, AS THE READER CHANGES IT
// The starting peers come with the page (context.reference.peerFigures). Peers
// the reader adds (fetched once from /api/kind-peer) and the ones taken out are
// kept beside the settings, so undo, redo and reset cover them as they cover an
// assumption, and the valuation is recomputed on the set in use. Pure.
// =============================================================================

import type { ReitSettings } from "@/workspace/kinds/reit";
import type { WithPeerEdits } from "@/workspace/kinds/peers";

export { addPeer, changesPeers, contextWithPeers, removePeer, type PeerEdits } from "@/workspace/kinds/peers";

/** The REIT settings with the reader's peer edits beside them. The spec reads only its own fields. */
export type ReitViewSettings = WithPeerEdits<ReitSettings>;

/** Why a typed ticker cannot be added, or null when it can be fetched. */
export function peerProblem(typed: string, subject: string, current: readonly string[], candidates: readonly { ticker: string }[]): string | null {
  const symbol = typed.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) return "Enter a ticker symbol, such as PSA.";
  if (symbol === subject.toUpperCase()) return `${symbol} is the company being valued, so it cannot be its own peer.`;
  if (current.some((ticker) => ticker.toUpperCase() === symbol)) return `${symbol} is already a peer.`;
  if (!candidates.some((candidate) => candidate.ticker.toUpperCase() === symbol)) return `${symbol} is not a REIT with saved figures, so its multiples cannot be compared.`;
  return null;
}
