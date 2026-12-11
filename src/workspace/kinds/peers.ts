// =============================================================================
// A KIND'S PEER SET, AS THE READER CHANGES IT
// The starting peers come with the page (context.reference.peerFigures). Peers
// the reader adds (fetched once from /api/kind-peer) and the ones taken out are
// kept beside the settings (settings.peerEdits), so undo, redo and reset cover
// them as they cover an assumption. KindProvider values the company on the set
// in use, so the headline, the company bar and every view follow an edit. Pure.
// =============================================================================

import type { KindContext, KindPeerFigures } from "./types";

export interface PeerEdits {
  /** Peers added, with their saved figures as fetched. */
  added: KindPeerFigures[];
  /** Starting peers taken out, by ticker. */
  removed: string[];
}

/** A kind's settings with the reader's peer edits beside them. A spec reads only its own fields. */
export type WithPeerEdits<Settings> = Settings & { peerEdits?: PeerEdits };

export const hasPeerEdits = (edits: PeerEdits | undefined): edits is PeerEdits => !!edits && (edits.added.length > 0 || edits.removed.length > 0);

/** The context with the peer set in use: the starting peers less those taken out, plus those added. */
export function contextWithPeers(context: KindContext, edits: PeerEdits | undefined): KindContext {
  if (!hasPeerEdits(edits)) return context;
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
export const changesPeers = (settings: { peerEdits?: PeerEdits } | null | undefined): boolean => hasPeerEdits(settings?.peerEdits);

/** The settings with a peer added; a starting peer taken out earlier is put back instead. */
export function addPeer<S extends { peerEdits?: PeerEdits }>(settings: S, peer: KindPeerFigures): S {
  const edits = settings.peerEdits ?? { added: [], removed: [] };
  const ticker = peer.ticker.toUpperCase();
  if (edits.removed.includes(ticker)) return { ...settings, peerEdits: { ...edits, removed: edits.removed.filter((entry) => entry !== ticker) } };
  if (edits.added.some((entry) => entry.ticker.toUpperCase() === ticker)) return settings;
  return { ...settings, peerEdits: { ...edits, added: [...edits.added, peer] } };
}

/** The settings with a peer taken out: an added one is dropped, a starting one is listed as removed. */
export function removePeer<S extends { peerEdits?: PeerEdits }>(settings: S, ticker: string): S {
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
