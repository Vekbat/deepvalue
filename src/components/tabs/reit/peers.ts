// =============================================================================
// A REIT'S PEER SET, AS THE READER CHANGES IT
// The starting peers come with the page (context.reference.peerFigures). Peers
// the reader adds (fetched once from /api/kind-peer) and the ones taken out are
// kept beside the settings, so undo, redo and reset cover them as they cover an
// assumption, and the valuation is recomputed on the set in use. Pure.
// =============================================================================

import type { ReitSettings } from "@/workspace/kinds/reit";
import type { KindContext, KindPeerFigures } from "@/workspace/kinds/types";

export interface PeerEdits {
  /** Peers added, with their saved figures as fetched. */
  added: KindPeerFigures[];
  /** Starting peers taken out, by ticker. */
  removed: string[];
}

/** The REIT settings with the reader's peer edits beside them. The spec reads only its own fields. */
export type ReitViewSettings = ReitSettings & { peerEdits?: PeerEdits };

const hasEdits = (edits: PeerEdits | undefined): edits is PeerEdits => !!edits && (edits.added.length > 0 || edits.removed.length > 0);

/** The context with the peer set in use: the starting peers less those taken out, plus those added. */
export function contextWithPeers(context: KindContext, edits: PeerEdits | undefined): KindContext {
  if (!hasEdits(edits)) return context;
  const removed = new Set(edits.removed.map((ticker) => ticker.toUpperCase()));
  const kept = Object.values(context.reference.peerFigures).filter((peer) => !removed.has(peer.ticker.toUpperCase()));
  const figures = [...kept, ...edits.added.filter((peer) => !removed.has(peer.ticker.toUpperCase()))];
  return {
    ...context,
    reference: {
      ...context.reference,
      peers: figures.map((peer) => peer.ticker),
      peerFigures: Object.fromEntries(figures.map((peer) => [peer.ticker, peer])),
    },
  };
}

/** True when the settings carry a peer set other than the starting one. */
export const changesPeers = (settings: ReitViewSettings | null | undefined): boolean => hasEdits(settings?.peerEdits);

/** The settings with a peer added; a starting peer taken out earlier is put back instead. */
export function addPeer(settings: ReitViewSettings, peer: KindPeerFigures): ReitViewSettings {
  const edits = settings.peerEdits ?? { added: [], removed: [] };
  const ticker = peer.ticker.toUpperCase();
  if (edits.removed.includes(ticker)) return { ...settings, peerEdits: { ...edits, removed: edits.removed.filter((entry) => entry !== ticker) } };
  if (edits.added.some((entry) => entry.ticker.toUpperCase() === ticker)) return settings;
  return { ...settings, peerEdits: { ...edits, added: [...edits.added, peer] } };
}

/** The settings with a peer taken out: an added one is dropped, a starting one is listed as removed. */
export function removePeer(settings: ReitViewSettings, ticker: string): ReitViewSettings {
  const edits = settings.peerEdits ?? { added: [], removed: [] };
  const upper = ticker.toUpperCase();
  if (edits.added.some((entry) => entry.ticker.toUpperCase() === upper)) {
    return { ...settings, peerEdits: { ...edits, added: edits.added.filter((entry) => entry.ticker.toUpperCase() !== upper) } };
  }
  if (edits.removed.includes(upper)) return settings;
  return { ...settings, peerEdits: { ...edits, removed: [...edits.removed, upper] } };
}

/** Why a typed ticker cannot be added, or null when it can be fetched. */
export function peerProblem(typed: string, subject: string, current: readonly string[], candidates: readonly { ticker: string }[]): string | null {
  const symbol = typed.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) return "Enter a ticker symbol, such as PSA.";
  if (symbol === subject.toUpperCase()) return `${symbol} is the company being valued, so it cannot be its own peer.`;
  if (current.some((ticker) => ticker.toUpperCase() === symbol)) return `${symbol} is already a peer.`;
  if (!candidates.some((candidate) => candidate.ticker.toUpperCase() === symbol)) return `${symbol} is not a REIT with saved figures, so its multiples cannot be compared.`;
  return null;
}
