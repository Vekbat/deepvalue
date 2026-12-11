"use client";

// The bank views' access to the open workspace: the kind workspace typed to the bank spec's settings and results,
// the peers added or taken out on the Comps tab (kept while the company is open, so a visit to another view does not
// discard them), and the lines every exhibit's foot repeats.

import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { useKindWorkspace } from "@/components/workspace/KindProvider";
import type { BankResults, BankSettings } from "@/workspace/kinds/bank";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import { longDate, priceAttribution } from "@/workspace/format";
import type { BankEdit } from "./tables";

export const useBank = () => useKindWorkspace<BankSettings, BankResults>();

export function useBankEdit(): BankEdit {
  const { store } = useBank();
  return store.getState().edit;
}

interface PeerChanges {
  added: KindPeerFigures[];
  removed: string[];
}

interface PeerChangesState {
  byTicker: Record<string, PeerChanges>;
  add: (ticker: string, peer: KindPeerFigures) => void;
  remove: (ticker: string, peer: string) => void;
  reset: (ticker: string) => void;
}

const NONE: PeerChanges = { added: [], removed: [] };

/** One store for the page: each company's own changes to its peers, by ticker. */
const peerChanges = createStore<PeerChangesState>((set) => ({
  byTicker: {},
  add: (ticker, peer) =>
    set((state) => {
      const current = state.byTicker[ticker] ?? NONE;
      const key = peer.ticker.toUpperCase();
      return {
        byTicker: {
          ...state.byTicker,
          [ticker]: { added: [...current.added.filter((p) => p.ticker.toUpperCase() !== key), peer], removed: current.removed.filter((t) => t !== key) },
        },
      };
    }),
  remove: (ticker, peer) =>
    set((state) => {
      const current = state.byTicker[ticker] ?? NONE;
      const key = peer.toUpperCase();
      const wasAdded = current.added.some((p) => p.ticker.toUpperCase() === key);
      return {
        byTicker: {
          ...state.byTicker,
          [ticker]: { added: current.added.filter((p) => p.ticker.toUpperCase() !== key), removed: wasAdded ? current.removed : [...current.removed, key] },
        },
      };
    }),
  reset: (ticker) => set((state) => ({ byTicker: { ...state.byTicker, [ticker]: NONE } })),
}));

export function usePeerChanges(ticker: string): PeerChanges & { add: (peer: KindPeerFigures) => void; remove: (peer: string) => void; reset: () => void } {
  const changes = useStore(peerChanges, (state) => state.byTicker[ticker] ?? NONE);
  const { add, remove, reset } = peerChanges.getState();
  return { ...changes, add: (peer) => add(ticker, peer), remove: (peer) => remove(ticker, peer), reset: () => reset(ticker) };
}

/** The peers in use for a company, read outside React (the export). */
export const peerChangesFor = (ticker: string): PeerChanges => peerChanges.getState().byTicker[ticker] ?? NONE;

/** The source line of an exhibit built from the filings. */
export function filingsLine(saved: boolean, retrievedAt: string): string {
  return `Source: company filings on SEC EDGAR, ${saved ? "saved" : "retrieved"} ${longDate(retrievedAt.slice(0, 10))}. Figures in green are read from a filing; figures in italic are derived from them. Select a figure to see its filing.`;
}

export const priceLine = (quote: Parameters<typeof priceAttribution>[0] | null): string => (quote ? ` ${priceAttribution(quote)}` : "");
