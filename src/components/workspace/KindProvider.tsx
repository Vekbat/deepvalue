"use client";

// =============================================================================
// A KIND'S WORKSPACE PROVIDER
// The browser side of a bank's, insurer's, REIT's or sum-of-the-parts
// company's workspace: its settings store, its results recomputed on every
// edit through the kind's spec, and the shell's context (selection, export).
// Each kind's views read it with useKindWorkspace.
// =============================================================================

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { ShellProvider, type SelectionSlice } from "@/components/shell/ShellContext";
import { setDisplayCurrency } from "@/workspace/format";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { specFor } from "@/workspace/kinds";
import { createKindStore, type KindState, type KindStore } from "@/workspace/kinds/store";
import type { AnyKindSpec } from "@/workspace/kinds/types";

export interface KindWorkspaceValue<Settings = unknown, Results = unknown> extends KindWorkspaceData {
  spec: AnyKindSpec;
  store: KindStore<Settings>;
  settings: Settings;
  results: Results;
  /** Results on the settings before the last edit, to mark what moved. */
  previousResults: Results | null;
  notes: string[];
  hasMarketQuote: boolean;
}

const KindContext = createContext<KindWorkspaceValue | null>(null);

export function KindProvider({ data, exportButton, children }: { data: KindWorkspaceData; exportButton?: ReactNode; children: ReactNode }) {
  setDisplayCurrency(data.company.currency);
  const spec = specFor(data.kind);
  const [store] = useState(() => createKindStore<unknown>(data.defaults.settings));
  const settings = useStore(store, (state) => state.settings);
  const previous = useStore(store, (state) => state.previous);
  const results = useMemo(() => spec.evaluate(data.company, data.quote, settings, data.context), [spec, data, settings]);
  const previousResults = useMemo(() => (previous === null ? null : spec.evaluate(data.company, data.quote, previous, data.context)), [spec, data, previous]);

  const value = useMemo<KindWorkspaceValue>(
    () => ({ ...data, spec, store, settings, results, previousResults, notes: data.defaults.notes, hasMarketQuote: data.quote !== null }),
    [data, spec, store, settings, results, previousResults],
  );
  const shell = useMemo(
    () => ({ store: store as unknown as StoreApi<SelectionSlice>, recompute: results, exportButton: exportButton ?? null }),
    [store, results, exportButton],
  );
  return (
    <KindContext.Provider value={value}>
      <ShellProvider value={shell}>{children}</ShellProvider>
    </KindContext.Provider>
  );
}

/** The open kind workspace; a kind's views cast Settings and Results to their engine's own types. */
export function useKindWorkspace<Settings = unknown, Results = unknown>(): KindWorkspaceValue<Settings, Results> {
  const value = useContext(KindContext);
  if (!value) throw new Error("useKindWorkspace must be used inside a KindProvider");
  return value as KindWorkspaceValue<Settings, Results>;
}

/** A part of the kind store's state. */
export function useKindState<Settings, T>(select: (state: KindState<Settings>) => T): T {
  const { store } = useKindWorkspace<Settings>();
  return useStore(store, select);
}
