"use client";

import { usePageRequest } from "@/components/ui/usePageRequest";
import { fetchPeer } from "@/data/marketStatus";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { ShellProvider, type SelectionSlice } from "@/components/shell/ShellContext";
import { createStore, type StoreApi } from "zustand/vanilla";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import type { PrecedentsResult } from "@/engines/precedents/engine";
import type { FieldNote } from "@/engines/shared/defaults";
import type { HistoricalFinancials } from "@/engines/shared/financials";
import {
  evaluate,
  quoteInUse,
  type CostOfCapitalReference,
  type WorkspaceInputs,
  type WorkspaceResults,
} from "@/workspace/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { peerFigures, type PeerFigures } from "@/workspace/peers";
import { setDisplayCurrency } from "@/workspace/format";
import { peerSources } from "@/workspace/peerSources";
import { compsFor, precedentsFor, type CompsView, type PeerData } from "@/workspace/relative";
import type { CompanyLens } from "@/workspace/lens";
import { headlineOn } from "@/workspace/headlineBand";
import { liveReview } from "@/workspace/review";
import { createWorkspaceStore, type WorkspaceState, type WorkspaceStore } from "@/workspace/store";
import { sessionBasis, KEPT_KEYS, openSession, sessionIdentity } from "@/workspace/session";
import { periodLabel } from "@/workspace/tables/statements";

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
  marketID?: string;
}

export interface WorkspaceData {
  reviewedAsOf?: string;
  savedMemo?: import("@/workspace/brief").SavedMemo;
  /** The reviewed memo, dated, once the evidence has moved on (src/workspace/datedMemo.ts). */
  datedMemo?: import("@/workspace/datedMemo").DatedMemo;
  /** A dated memo a rule has withdrawn: its close and why. */
  memoRefresh?: import("@/workspace/datedMemo").MemoRefresh;
  company: CompanyFinancials;
  quote: MarketQuote | null;
  reference: CostOfCapitalReference;
  referenceNotes: ReferenceNote[];
  /**
   * The industry the beta was taken from, whether it was an exact match, the
   * region of Damodaran's tables it came from, and where the equity risk premium came from.
   */
  industry: { name: string; matched: boolean; region?: string; premiumBasis?: string };
  defaults: WorkspaceInputs;
  /** Anything the defaults had to assume for want of data. */
  notes: string[];
  /** The notes that are about one operating assumption. */
  fieldNotes: FieldNote[];
  sources: DataSourceInfo;
  /** Set when the company is a bank, insurer or REIT, which these methods do not fit. */
  unsupportedIndustry: string | null;
  /** What decides where the headline leads: a utility, managed care, a company under review. Absent for an uploaded report. */
  lens?: CompanyLens;
  /**
   * The starting peers' figures at their saved prices, served with the page so the comparables are in the first paint
   * (src/data/reference/peerMultiples.ts). Each peer is still fetched for its sources, with the same figures.
   */
  peerSeed?: Record<string, PeerData>;
}

interface WorkspaceContextValue extends WorkspaceData {
  edited: boolean;
  /** The price in use: the market quote, or the one the analyst typed when there is none. */
  quote: MarketQuote | null;
  /** False when no market data source supplied a price, so the analyst may type one. */
  hasMarketQuote: boolean;
  store: WorkspaceStore;
  /** What a view has on its page that is not an input: a memo, a pasted announcement. Read it with useKept. */
  kept: StoreApi<Record<string, unknown>>;
  /** When work from an earlier visit was restored on opening, ISO; null otherwise, or once the analyst carries on. */
  restoredAt: string | null;
  /** Clears the saved session and returns to the starting assumptions, peers, deals and an empty memo. */
  startAgain: () => void;
  /** The engine-facing statements: the same numbers without their sources. */
  financials: HistoricalFinancials;
  results: WorkspaceResults;
  /** Results on the inputs as they were before the last edit, to mark what moved. */
  previousResults: WorkspaceResults | null;
  /** The open company's own figures, in the form the comparables read. */
  subject: PeerFigures;
  /** Peers whose figures could not be loaded, by ticker: why, and whether trying again could help. */
  peerErrors: Record<string, PeerError>;
  /** Tries again to load a peer that failed. */
  retryPeer: (ticker: string) => void;
  comps: CompsView;
  previousComps: CompsView | null;
  precedents: PrecedentsResult;
  previousPrecedents: PrecedentsResult | null;
}

export interface PeerError {
  message: string;
  /** False when the company simply is not there to load, so asking again cannot succeed. */
  retryable: boolean;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

/** True when two sets of inputs value the company the same way: every part but the case in view is the same object. */
function sameModel(a: WorkspaceInputs, b: WorkspaceInputs): boolean {
  return (Object.keys(a) as (keyof WorkspaceInputs)[]).every((key) => key === "activeCase" || a[key] === b[key]);
}

/** The last few evaluations for each company, newest first. Results depend on the inputs and the price, not on the case in view. */
const evaluated = new WeakMap<HistoricalFinancials, { inputs: WorkspaceInputs; price: number | null; results: WorkspaceResults }[]>();
function resultsFor(financials: HistoricalFinancials, quote: MarketQuote | null, inputs: WorkspaceInputs): WorkspaceResults {
  const entries = evaluated.get(financials) ?? [];
  const price = quote?.price ?? null;
  const hit = entries.find((entry) => entry.price === price && sameModel(entry.inputs, inputs));
  if (hit) return hit.results;
  const results = evaluate(financials, quote, inputs);
  evaluated.set(financials, [{ inputs, price, results }, ...entries].slice(0, 4));
  return results;
}

export function WorkspaceProvider({
  data,
  persist = false,
  sessionKey,
  children,
}: {
  data: WorkspaceData;
  persist?: boolean;
  /** What the saved session is filed under: the ticker, unless the company has none of its own (an uploaded report). */
  sessionKey?: string;
  children: ReactNode;
}) {
  // Amounts are shown in the company's own currency. Set before anything below formats a figure.
  setDisplayCurrency(data.company.currency);

  // Created once for this company; the provider is re-keyed when the company changes.
  const [store] = useState(() => createWorkspaceStore(data.defaults));
  const [kept] = useState(() => createStore<Record<string, unknown>>(() => ({})));

  // ── The session, kept in the browser ──────────────────────────────────────
  // Restored after the first paint (the server cannot see the browser's storage), then saved as it changes.
  const ticker = data.company.identity.ticker;
  const sessionId = sessionKey ?? ticker;
  const dataAsOf = useMemo(() => sessionBasis(data.company, data.sources.demoFinancials), [data.company, data.sources.demoFinancials]);
  const identity = sessionIdentity(data.company);
  const restoredAt = useStore(kept, (state) => (state["session/restoredAt"] as string | undefined) ?? null);
  useEffect(() => {
    if (!persist) return;
    const session = openSession(sessionId, dataAsOf, data.defaults, identity);
    kept.setState({ "session/previous": session.previous, "session/failed": session.blocked });
    const saved = session.current;
    if (saved) {
      store.getState().restore(saved.inputs);
      kept.setState({ ...saved.kept, "session/restoredAt": saved.savedAt });
    }
    // An edit can be followed immediately by a reload. Save at commit,
    // ignoring transient selections and status updates.
    const save = (): void => {
      const ok = session.save(store.getState().inputs, kept.getState());
      if (Boolean(kept.getState()["session/failed"]) !== !ok) kept.setState({ "session/failed": !ok });
    };
    const offInputs = store.subscribe((state, before) => {
      if (state.inputs === before.inputs) return;
      if (kept.getState()["session/restoredAt"]) kept.setState({ "session/restoredAt": null });
      save();
    });
    const offKept = kept.subscribe((state, before) => {
      if (KEPT_KEYS.some((key) => state[key] !== before[key])) save();
    });
    return () => {
      offInputs();
      offKept();
    };
  }, [persist, sessionId, dataAsOf, data.defaults, identity, store, kept]);

  const startAgain = useCallback((): void => {
    // Remove keys so useKept falls back to the correct initial type
    // (the reader text is a string, its answer is nullable).
    const next = { ...kept.getState() };
    for (const key of KEPT_KEYS) delete next[key];
    kept.setState({ ...next, "session/restoredAt": null }, true);
    store.getState().edit(() => data.defaults);
  }, [kept, store, data.defaults]);

  const inputs = useStore(store, (state) => state.inputs);
  const filed = useMemo(() => toHistoricalFinancials(data.company), [data.company]);
  // Every model reads adjusted EBITDA: the one-off items out, as the analyst has set them.
  const adjustments = inputs.ebitdaAdjustments;
  const financials = useMemo(() => (adjustments ? adjustedFinancials(filed, adjustments) : filed), [filed, adjustments]);
  const previous = useStore(store, (state) => state.previous);

  // Every model, every case, recomputed on each edit. Nothing waits when moving between methods.
  // The price in use is the market quote, or failing that the one the analyst typed.
  const typedPrice = inputs.sharePrice;
  const quote = useMemo(
    () => quoteInUse(data.quote, { sharePrice: typedPrice } as WorkspaceInputs, ticker),
    [data.quote, typedPrice, ticker],
  );
  // The previous inputs were evaluated one edit ago, and switching case changes no result: both come from the cache.
  const results = useMemo(() => resultsFor(financials, quote, inputs), [financials, quote, inputs]);
  const previousResults = useMemo(
    () =>
      previous
        ? resultsFor(
            previous.ebitdaAdjustments === adjustments ? financials : adjustedFinancials(filed, previous.ebitdaAdjustments),
            quoteInUse(data.quote, previous, ticker),
            previous,
          )
        : null,
    [financials, filed, adjustments, data.quote, previous, ticker],
  );

  // ── Peers ─────────────────────────────────────────────────────────────────
  // Each chosen peer's figures are fetched once, when it is first chosen. The
  // set of peers is an input (it can be undone); the figures are data.
  const subject = useMemo(() => {
    const income = data.company.ltm.incomeStatement ?? data.company.annual.incomeStatements.at(-1);
    return {
      ...peerFigures(financials, data.company.identity.name, income ? periodLabel(income) : "Latest", quote?.price ?? null),
      ticker,
      sources: peerSources(data.company, financials, quote?.price ?? null),
    };
  }, [financials, data.company, ticker, quote]);

  const [peerData, setPeerData] = useState<Record<string, PeerData>>(() => data.peerSeed ?? {});
  const [peerErrors, setPeerErrors] = useState<Record<string, PeerError>>({});
  const requested = useRef(new Set<string>());
  const active = useRef<((peer: string) => void) | null>(null);

  const loadPeer = useCallback((peer: string, signal: AbortSignal) => {
    requested.current.add(peer);
    return fetchPeer(`/api/peer/${encodeURIComponent(peer)}`, data.sources.marketID, signal)
      .then(async (response) => {
        const body = (await response.json()) as { peer?: PeerData; error?: string };
        if (signal.aborted) return;
        if (response.ok && body.peer) {
          const loaded = body.peer;
          setPeerData((current) => ({ ...current, [peer]: loaded }));
        } else {
          const retryable = response.status === 429 || response.status >= 500;
          setPeerErrors((current) => ({ ...current, [peer]: { message: body.error ?? "This company could not be loaded.", retryable } }));
        }
      })
      .catch(() => {
        if (signal.aborted) return;
        setPeerErrors((current) => ({ ...current, [peer]: { message: "This company could not be loaded. Check the connection and try again.", retryable: true } }));
      });
  }, [data.sources.marketID]);

  // Restart source lookups after a back/forward-cache restore, including
  // any peers whose requests were pending when the document was hidden.
  usePageRequest(useCallback((signal, track) => {
    active.current = (peer) => {
      if (!signal.aborted) track(loadPeer(peer, signal));
    };
    requested.current.clear();
    return Promise.all(store.getState().inputs.peers.map((peer) => loadPeer(peer, signal)));
  }, [loadPeer, store]));

  const peers = inputs.peers;
  useEffect(() => {
    for (const peer of peers) {
      if (!requested.current.has(peer)) active.current?.(peer);
    }
  }, [peers]);

  const retryPeer = useCallback(
    (peer: string): void => {
      setPeerErrors((current) => {
        const rest = { ...current };
        delete rest[peer];
        return rest;
      });
      active.current?.(peer);
    },
    [],
  );

  const comps = useMemo(() => compsFor(subject, inputs, peerData), [subject, inputs, peerData]);
  const previousComps = useMemo(() => (previous ? compsFor(subject, previous, peerData) : null), [subject, previous, peerData]);
  const price = quote?.price ?? null;
  const deals = inputs.deals;
  const asCash = inputs.investmentsAsCash;
  const precedents = useMemo(() => precedentsFor(subject, deals, price, asCash), [subject, deals, price, asCash]);
  const previousPrecedents = useMemo(
    () => (previous ? precedentsFor(subject, previous.deals, quoteInUse(data.quote, previous, ticker)?.price ?? null, previous.investmentsAsCash) : null),
    [subject, previous, data.quote, ticker],
  );

  // The review reason, recomputed from the figures in use once an assumption has changed (src/workspace/review.ts).
  const edited = useMemo(
    () => inputs !== data.defaults && JSON.stringify({ ...inputs, activeCase: null }) !== JSON.stringify({ ...data.defaults, activeCase: null }),
    [inputs, data.defaults],
  );
  const lens = useMemo(
    () =>
      data.lens
        ? liveReview(data.lens, edited, financials, results, quote, data.fieldNotes, data.company.warnings, (lensNow) =>
            headlineOn(lensNow, { financials, results, comps, subject, price: quote?.price ?? null, investmentsAsCash: inputs.investmentsAsCash }),
          )
        : undefined,
    [data.lens, data.fieldNotes, data.company.warnings, edited, financials, results, quote, comps, subject, inputs.investmentsAsCash],
  );

  const value = useMemo(
    () => ({
      ...data,
      edited,
      lens,
      quote,
      hasMarketQuote: data.quote !== null,
      store,
      kept,
      restoredAt,
      startAgain,
      financials,
      results,
      previousResults,
      subject,
      peerErrors,
      retryPeer,
      comps,
      previousComps,
      precedents,
      previousPrecedents,
    }),
    [data, edited, lens, quote, store, kept, restoredAt, startAgain, financials, results, previousResults, subject, peerErrors, retryPeer, comps, previousComps, precedents, previousPrecedents],
  );

  // The shell (sources panel, leader line) reads the selection and recomputes through its own context.
  const shell = useMemo(() => ({ store: store as unknown as StoreApi<SelectionSlice>, recompute: results }), [store, results]);
  return (
    <WorkspaceContext.Provider value={value}>
      <ShellProvider value={shell}>{children}</ShellProvider>
    </WorkspaceContext.Provider>
  );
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

/**
 * State that belongs to one view but must outlive it. The workspace shows one
 * view at a time, so a memo or a pasted announcement held in the view itself
 * would be thrown away on the way to another tab and back. It lasts as long as
 * the company stays open. `initial` must be a value that is the same on every
 * render: a primitive or null.
 */
export function useKept<T>(key: string, initial: T): [T, (value: T) => void] {
  const { kept } = useWorkspace();
  const value = useStore(kept, (state) => (key in state ? (state[key] as T) : initial));
  const set = useCallback((next: T) => kept.setState({ [key]: next }), [kept, key]);
  return [value, set];
}
