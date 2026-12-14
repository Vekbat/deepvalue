"use client";

// =============================================================================
// A KIND'S WORKSPACE PROVIDER
// The browser side of a bank's, insurer's, REIT's or sum-of-the-parts
// company's workspace: its settings store, its results recomputed on every
// edit through the kind's spec, and the shell's context (selection, export).
// Each kind's views read it with useKindWorkspace.
// =============================================================================

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { ShellProvider, type SelectionSlice } from "@/components/shell/ShellContext";
import { sessionBasis, sessionIdentity, type PreviousCase } from "@/workspace/session";
import { attachKindSession } from "@/workspace/kinds/session";
import { setDisplayCurrency } from "@/workspace/format";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { kindWarnings, specFor } from "@/workspace/kinds";
import { createKindStore, type KindState, type KindStore } from "@/workspace/kinds/store";
import { contextWithPeers, type PeerEdits } from "@/workspace/kinds/peers";
import type { AnyKindSpec, KindContext as KindModelContext } from "@/workspace/kinds/types";

export interface KindWorkspaceValue<Settings = unknown, Results = unknown> extends KindWorkspaceData {
  spec: AnyKindSpec;
  store: KindStore<Settings>;
  settings: Settings;
  previousCases: PreviousCase[];
  results: Results;
  /** Results on the settings before the last edit, to mark what moved. */
  previousResults: Results | null;
  notes: string[];
  hasMarketQuote: boolean;
  /** The company's filing warnings as its kind shows them: those on lines its model does not use left out (kindWarnings). */
  warnings: ReturnType<typeof kindWarnings>;
}

const KindContext = createContext<KindWorkspaceValue | null>(null);

export function KindProvider({ data, exportButton, children }: { data: KindWorkspaceData; exportButton?: ReactNode; children: ReactNode }) {
  setDisplayCurrency(data.company.currency);
  const spec = specFor(data.kind);
  const [store] = useState(() => createKindStore<unknown>(data.defaults.settings));
  const ticker = data.company.identity.ticker;
  const basis = useMemo(() => sessionBasis(data.company, data.sources.demoFinancials), [data.company, data.sources.demoFinancials]);
  const identity = sessionIdentity(data.company);
  const [previousCases, setPreviousCases] = useState<PreviousCase[]>([]);
  useEffect(() => attachKindSession(store, data.kind, ticker, basis, data.peerCandidates, data.context.reference.peerFigures, identity, setPreviousCases),
    [store, data.kind, ticker, basis, identity, data.peerCandidates, data.context.reference.peerFigures]);
  const settings = useStore(store, (state) => state.settings);
  const previous = useStore(store, (state) => state.previous);
  // The company is valued on the peer set in use: the starting peers, less any taken out, plus any added.
  const peerEdits = (settings as { peerEdits?: PeerEdits } | null)?.peerEdits;
  const context = useMemo<KindModelContext>(() => contextWithPeers(data.context, peerEdits), [data.context, peerEdits]);
  const previousEdits = (previous as { peerEdits?: PeerEdits } | null)?.peerEdits;
  const results = useMemo(() => spec.evaluate(data.company, data.quote, settings, context), [spec, data, settings, context]);
  const previousResults = useMemo(
    () => (previous === null ? null : spec.evaluate(data.company, data.quote, previous, contextWithPeers(data.context, previousEdits))),
    [spec, data, previous, previousEdits],
  );

  const warnings = useMemo(() => kindWarnings(data.kind, data.company.warnings), [data.kind, data.company.warnings]);
  const value = useMemo<KindWorkspaceValue>(
    () => ({ ...data, context, spec, store, settings, previousCases, results, previousResults, notes: data.defaults.notes, hasMarketQuote: data.quote !== null, warnings }),
    [data, context, spec, store, settings, previousCases, results, previousResults, warnings],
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
