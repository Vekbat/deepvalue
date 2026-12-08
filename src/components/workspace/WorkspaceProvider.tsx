"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import type { FieldNote } from "@/engines/shared/defaults";
import type { HistoricalFinancials } from "@/engines/shared/financials";
import {
  evaluate,
  quoteInUse,
  type CostOfCapitalReference,
  type WorkspaceInputs,
  type WorkspaceResults,
} from "@/workspace/model";
import { createWorkspaceStore, type WorkspaceState, type WorkspaceStore } from "@/workspace/store";

/** A reference figure with the date and source it carries, for display. */
export interface ReferenceNote {
  label: string;
  value: number;
  asOf: string;
  source: string;
  url: string;
}

export interface DataSourceInfo {
  financials: string;
  prices: string;
  demoFinancials: boolean;
  demoPrices: boolean;
}

export interface WorkspaceData {
  company: CompanyFinancials;
  quote: MarketQuote | null;
  reference: CostOfCapitalReference;
  referenceNotes: ReferenceNote[];
  /** The industry the beta was taken from, and whether it was an exact match. */
  industry: { name: string; matched: boolean };
  defaults: WorkspaceInputs;
  /** Anything the defaults had to assume for want of data. */
  notes: string[];
  /** The notes that are about one operating assumption. */
  fieldNotes: FieldNote[];
  sources: DataSourceInfo;
  /** Set when the company is a bank, insurer or REIT, which these methods do not fit. */
  unsupportedIndustry: string | null;
}

interface WorkspaceContextValue extends WorkspaceData {
  /** The price in use: the market quote, or the one the analyst typed when there is none. */
  quote: MarketQuote | null;
  /** False when no market data source supplied a price, so the analyst may type one. */
  hasMarketQuote: boolean;
  store: WorkspaceStore;
  /** The engine-facing statements: the same numbers without their sources. */
  financials: HistoricalFinancials;
  results: WorkspaceResults;
  /** Results on the inputs as they were before the last edit, to mark what moved. */
  previousResults: WorkspaceResults | null;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ data, children }: { data: WorkspaceData; children: ReactNode }) {
  // Created once for this company; the provider is re-keyed when the company changes.
  const [store] = useState(() => createWorkspaceStore(data.defaults));

  const financials = useMemo(() => toHistoricalFinancials(data.company), [data.company]);
  const inputs = useStore(store, (state) => state.inputs);
  const previous = useStore(store, (state) => state.previous);

  // Every model, every case, recomputed on each edit. Nothing waits when moving between methods.
  // The price in use is the market quote, or failing that the one the analyst typed.
  const ticker = data.company.identity.ticker;
  const typedPrice = inputs.sharePrice;
  const quote = useMemo(
    () => quoteInUse(data.quote, { sharePrice: typedPrice } as WorkspaceInputs, ticker),
    [data.quote, typedPrice, ticker],
  );
  const results = useMemo(() => evaluate(financials, quote, inputs), [financials, quote, inputs]);
  const previousResults = useMemo(
    () => (previous ? evaluate(financials, quoteInUse(data.quote, previous, ticker), previous) : null),
    [financials, data.quote, previous, ticker],
  );

  const value = useMemo(
    () => ({ ...data, quote, hasMarketQuote: data.quote !== null, store, financials, results, previousResults }),
    [data, quote, store, financials, results, previousResults],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace must be used inside a WorkspaceProvider.");
  return value;
}

/** Reads one slice of the workspace store, re-rendering only when it changes. */
export function useWorkspaceState<T>(selector: (state: WorkspaceState) => T): T {
  return useStore(useWorkspace().store, selector);
}
