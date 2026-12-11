"use client";

// The insurer views' access to the open workspace: the kind workspace typed to the insurer spec's settings and
// results, the peers added or taken out on the Comps tab (kept beside the settings, so undo and reset cover them; the
// provider values the insurer on the set in use), and the lines every exhibit's foot repeats.

import { useSyncExternalStore } from "react";
import { useKindWorkspace } from "@/components/workspace/KindProvider";
import type { InsurerResults, InsurerSettings } from "@/workspace/kinds/insurer";
import { addPeer, removePeer, type PeerEdits, type WithPeerEdits } from "@/workspace/kinds/peers";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import { longDate, priceAttribution } from "@/workspace/format";
import type { InsurerEdit } from "./cells";

type ViewSettings = WithPeerEdits<InsurerSettings>;

export const useInsurer = () => useKindWorkspace<ViewSettings, InsurerResults>();

export function useInsurerEdit(): InsurerEdit {
  const { store } = useInsurer();
  const { edit } = store.getState();
  return (change) => edit((current) => ({ ...(change(current) as ViewSettings), peerEdits: current.peerEdits }));
}

const NO_EDITS: PeerEdits = { added: [], removed: [] };

/** The reader's peer edits, and the actions that change them. */
export function usePeerEdit(): PeerEdits & { add: (peer: KindPeerFigures) => void; remove: (peer: string) => void; reset: () => void } {
  const { store, settings } = useInsurer();
  const { edit } = store.getState();
  const edits = settings.peerEdits ?? NO_EDITS;
  return {
    ...edits,
    reset: () => edit((current) => ({ ...current, peerEdits: NO_EDITS })),
    add: (peer) => edit((current) => addPeer(current, peer)),
    remove: (peer) => edit((current) => removePeer(current, peer)),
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
