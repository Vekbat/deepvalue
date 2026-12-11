"use client";

// The bank views' access to the open workspace: the kind workspace typed to the bank spec's settings and results,
// the peers added or taken out on the Comps tab (kept in the settings, so undo and reset cover them), and the lines
// every exhibit's foot repeats.

import { useSyncExternalStore } from "react";
import { useKindWorkspace } from "@/components/workspace/KindProvider";
import type { BankResults, BankSettings } from "@/workspace/kinds/bank";
import { addPeer, removePeer, type PeerEdits, type WithPeerEdits } from "@/workspace/kinds/peers";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import { longDate, priceAttribution } from "@/workspace/format";
import type { BankEdit } from "./tables";

export const useBank = () => useKindWorkspace<BankSettings, BankResults>();

export function useBankEdit(): BankEdit {
  const { store } = useBank();
  return store.getState().edit;
}

/**
 * Adds or takes out a peer. The edits are kept beside the settings (settings.peerEdits), so undo, redo and reset
 * cover them, and the provider values the bank on the peer set in use: context.reference.peerFigures is that set.
 */
const NO_EDITS: PeerEdits = { added: [], removed: [] };

export function usePeerEdit(): PeerEdits & { add: (peer: KindPeerFigures) => void; remove: (peer: string) => void; reset: () => void } {
  const { store, settings } = useBank();
  const { edit } = store.getState();
  const edits = (settings as WithPeerEdits<BankSettings>).peerEdits ?? NO_EDITS;
  return {
    ...edits,
    reset: () => edit((current) => ({ ...(current as WithPeerEdits<BankSettings>), peerEdits: NO_EDITS })),
    add: (peer) => edit((settings) => addPeer(settings as WithPeerEdits<BankSettings>, peer)),
    remove: (peer) => edit((settings) => removePeer(settings as WithPeerEdits<BankSettings>, peer)),
  };
}

/** The source line of an exhibit built from the filings. */
export function filingsLine(saved: boolean, retrievedAt: string): string {
  return `Source: company filings on SEC EDGAR, ${saved ? "saved" : "retrieved"} ${longDate(retrievedAt.slice(0, 10))}. Figures in green are read from a filing; figures in italic are derived from them. Select a figure to see its filing.`;
}

export const priceLine = (quote: Parameters<typeof priceAttribution>[0] | null): string => (quote ? ` ${priceAttribution(quote)}` : "");

const PHONE = "(max-width: 47.5rem)";
const onPhoneChange = (change: () => void): (() => void) => {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};

/** Whether the page is at the phone layout (below 47.5rem), for a table that shows fewer columns there. False on the server. */
export const usePhone = (): boolean => useSyncExternalStore(onPhoneChange, () => window.matchMedia(PHONE).matches, () => false);
