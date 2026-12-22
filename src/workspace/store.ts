// =============================================================================
// WORKSPACE STORE
// Holds the inputs for one company's models, with undo and redo. Results are
// never stored: they are computed from the inputs (see WorkspaceProvider).
// =============================================================================

import { createStore, type StoreApi } from "zustand/vanilla";
import type { ValuationCase } from "@/engines/shared/defaults";
import {
  forYears,
  type OperatingField,
  type SharedOperatingAssumptions,
} from "@/engines/shared/projections";
import type { Deal } from "@/engines/precedents/engine";
import type { EbitdaAdjustments } from "./adjustments";
import type { DcfSettings, DealTranche, LboDeal, WorkspaceInputs } from "./model";
import type { Term } from "./terms";

/** Where a figure on screen comes from. Shown in the sources panel when the figure is selected. */
export type FigureSource =
  | {
      kind: "reported";
      tag: string;
      form: string;
      filed: string;
      accession: string;
      url: string;
      start?: string;
      end: string;
      note?: string;
    }
  /** Read from a report the analyst uploaded, and checked against its text. */
  | { kind: "document"; fileName: string; location: string; label: string; quote: string; note?: string }
  | { kind: "derived"; formula: string; terms?: Term[] }
  /** A share price read from a market data source. */
  | { kind: "market"; source: string; asOf: string }
  /** Derived, but from a line the filings do not state, so it is an estimate. */
  | { kind: "estimated"; formula: string; caveat: string; terms?: Term[] }
  | { kind: "input"; basis: string; overrides?: "dcf" | "lbo" }
  /** Something the analyst entered that is not a figure: a name, a date. */
  | { kind: "entry"; note: string }
  /** A figure as stored with a reviewed memo at its close (src/workspace/datedMemo.ts): not updated after that close. */
  | { kind: "stored"; asOf: string; note: string }
  | { kind: "model"; formula: string; terms?: Term[] }
  | { kind: "missing"; reason: string };

export interface SelectedFigure {
  /** Identifies the cell, so the same cell can be found again after a recompute. */
  id: string;
  label: string;
  period?: string;
  display: string;
  /** The selected sheet cell can open an inline editor. */
  editable?: boolean;
  source: FigureSource;
}

const HISTORY_LIMIT = 100;

export interface WorkspaceState {
  inputs: WorkspaceInputs;
  /** The inputs the company opened with; Reset returns here. */
  defaults: WorkspaceInputs;
  /** The inputs before the most recent edit, so figures that moved can be marked. */
  previous: WorkspaceInputs | null;
  past: WorkspaceInputs[];
  future: WorkspaceInputs[];
  selected: SelectedFigure | null;

  edit: (change: (inputs: WorkspaceInputs) => WorkspaceInputs) => void;
  undo: () => void;
  redo: () => void;
  reset: () => void;
  /** Puts back inputs saved from an earlier visit. Undo returns to the inputs the page opened with. */
  restore: (inputs: WorkspaceInputs) => void;
  setCase: (valuationCase: ValuationCase) => void;
  select: (figure: SelectedFigure | null) => void;
}

export type WorkspaceStore = StoreApi<WorkspaceState>;


/**
 * The inputs with every assumption at its starting value. The case in view and a typed share price are not
 * assumptions of the model, and peers, typed prices and deals are evidence the analyst gathered: they stay.
 */
export function resetInputs(inputs: WorkspaceInputs, original: WorkspaceInputs): WorkspaceInputs {
  return {
    ...original,
    activeCase: inputs.activeCase,
    peers: inputs.peers,
    peerPrices: inputs.peerPrices,
    deals: inputs.deals,
    sharePrice: inputs.sharePrice,
    deal: { ...original.deal, sharePrice: inputs.sharePrice ?? original.deal.sharePrice },
  };
}

/** True when a reset would change nothing: Reset is then disabled, and pressing it adds no step to undo. */
export function atStartingValues(inputs: WorkspaceInputs, original: WorkspaceInputs): boolean {
  return inputs === original || JSON.stringify(resetInputs(inputs, original)) === JSON.stringify(inputs);
}

export function createWorkspaceStore(defaults: WorkspaceInputs): WorkspaceStore {
  return createStore<WorkspaceState>((set, get) => ({
    inputs: defaults,
    defaults,
    previous: null,
    past: [],
    future: [],
    selected: null,

    edit: (change) => {
      const { inputs, past } = get();
      const next = change(inputs);
      if (next === inputs) return;
      set({ inputs: next, previous: inputs, past: [...past, inputs].slice(-HISTORY_LIMIT), future: [] });
    },

    undo: () => {
      const { inputs, past, future } = get();
      const restored = past[past.length - 1];
      if (!restored) return;
      set({ inputs: restored, previous: inputs, past: past.slice(0, -1), future: [inputs, ...future] });
    },

    redo: () => {
      const { inputs, past, future } = get();
      const [restored, ...rest] = future;
      if (!restored) return;
      set({ inputs: restored, previous: inputs, past: [...past, inputs], future: rest });
    },

    reset: () => {
      const { inputs, defaults: original, past } = get();
      if (atStartingValues(inputs, original)) return;
      const restored = resetInputs(inputs, original);
      set({ inputs: restored, previous: inputs, past: [...past, inputs].slice(-HISTORY_LIMIT), future: [] });
    },

    restore: (saved) => {
      const { inputs } = get();
      // Restoring marks nothing as moved: the figures are as the analyst left them.
      set({ inputs: saved, previous: null, past: [inputs], future: [] });
    },

    // Switching case is a change of view, not of the model: it is not undone and marks nothing as moved.
    setCase: (activeCase) => {
      const { inputs, previous } = get();
      set({ inputs: { ...inputs, activeCase }, previous: previous ? { ...previous, activeCase } : null });
    },

    select: (selected) => set({ selected }),
  }));
}

// ── Edits ───────────────────────────────────────────────────────────────────
// Each returns a new inputs value, or the same one when nothing changes.

type ArrayField = Exclude<OperatingField, "projectionYears" | "taxRate">;

const isArrayField = (field: OperatingField): field is ArrayField =>
  field !== "projectionYears" && field !== "taxRate";

function withYearValue(values: number[], years: number, yearIndex: number, value: number): number[] {
  const full = forYears(values, years);
  if (full[yearIndex] === value) return values;
  full[yearIndex] = value;
  return full;
}

/** Sets a shared operating assumption for one year (or the tax rate, which has one value). */
export function setShared(
  inputs: WorkspaceInputs,
  field: OperatingField,
  yearIndex: number,
  value: number,
): WorkspaceInputs {
  if (field === "projectionYears") return inputs;
  if (!isArrayField(field)) {
    return inputs.shared.taxRate === value ? inputs : { ...inputs, shared: { ...inputs.shared, taxRate: value } };
  }
  const next = withYearValue(inputs.shared[field], inputs.shared.projectionYears, yearIndex, value);
  return next === inputs.shared[field] ? inputs : { ...inputs, shared: { ...inputs.shared, [field]: next } };
}

/** Gives one model its own value for an operating assumption, leaving the shared value alone. */
export function setOverride(
  inputs: WorkspaceInputs,
  model: "dcf" | "lbo",
  field: OperatingField,
  yearIndex: number,
  value: number,
): WorkspaceInputs {
  if (field === "projectionYears") return inputs;
  const current = inputs.overrides[model];
  let nextValue: number | number[];
  if (isArrayField(field)) {
    const start = current[field] ?? inputs.shared[field];
    const next = withYearValue(start, inputs.shared.projectionYears, yearIndex, value);
    if (next === current[field]) return inputs;
    nextValue = next;
  } else {
    if (current.taxRate === value) return inputs;
    nextValue = value;
  }
  return { ...inputs, overrides: { ...inputs.overrides, [model]: { ...current, [field]: nextValue } } };
}

/** Puts a model back on the shared value for a field. */
export function clearOverride(inputs: WorkspaceInputs, model: "dcf" | "lbo", field: OperatingField): WorkspaceInputs {
  if (!(field in inputs.overrides[model])) return inputs;
  const rest = { ...inputs.overrides[model] };
  delete rest[field];
  return { ...inputs, overrides: { ...inputs.overrides, [model]: rest } };
}

/** Changes the projection horizon, stretching or trimming every per-year input to fit. */
export function setHorizon(inputs: WorkspaceInputs, years: SharedOperatingAssumptions["projectionYears"]): WorkspaceInputs {
  if (inputs.shared.projectionYears === years) return inputs;
  const resize = <T extends Partial<SharedOperatingAssumptions>>(set: T): T => {
    const out: Record<string, unknown> = { ...set };
    for (const [key, entry] of Object.entries(set)) {
      if (Array.isArray(entry)) out[key] = forYears(entry as number[], years);
    }
    return out as T;
  };
  return {
    ...inputs,
    shared: { ...resize(inputs.shared), projectionYears: years },
    overrides: { dcf: resize(inputs.overrides.dcf), lbo: resize(inputs.overrides.lbo) },
    deal: {
      ...inputs.deal,
      baseRateForecast: forYears(inputs.deal.baseRateForecast, years),
      exitYear: Math.min(inputs.deal.exitYear, years),
    },
  };
}

/**
 * Sets the share price the analyst typed, for a company with no market quote.
 * The buyout reads it too, so the offer can be priced at a premium to it.
 */
export function setSharePrice(inputs: WorkspaceInputs, price: number | null): WorkspaceInputs {
  if (inputs.sharePrice === price) return inputs;
  return {
    ...inputs,
    sharePrice: price,
    deal: {
      ...inputs.deal,
      sharePrice: price,
      entryMode: price === null ? "multiple" : inputs.deal.entryMode,
    },
  };
}

export function setDcfSetting<K extends keyof DcfSettings>(
  inputs: WorkspaceInputs,
  field: K,
  value: DcfSettings[K],
): WorkspaceInputs {
  return inputs.dcf[field] === value ? inputs : { ...inputs, dcf: { ...inputs.dcf, [field]: value } };
}

/** Long-term investments count as cash in every model's net debt, or stay in the business. */
/** Days in a year, for turning a date into a share of a year. */
const YEAR_MS = 365 * 86_400_000;

/**
 * Value the company at another date: the part of year one already passed follows from it. A date
 * before the end of the latest period is taken as that period end; one more than a year after it is
 * kept, with year one counted as all but passed (the projection still starts from those accounts).
 */
export function setValuationDate(inputs: WorkspaceInputs, isoDate: string): WorkspaceInputs {
  const { periodEnd } = inputs.dcf;
  const at = Date.parse(isoDate);
  if (!periodEnd || !Number.isFinite(at)) return inputs;
  const start = Date.parse(periodEnd);
  const date = at < start ? periodEnd : isoDate;
  const stub = Math.min(Math.max((Date.parse(date) - start) / YEAR_MS, 0), 0.99);
  const stubFraction = Math.round(stub * 1000) / 1000;
  if (inputs.dcf.valuationDate === date && inputs.dcf.stubFraction === stubFraction) return inputs;
  return { ...inputs, dcf: { ...inputs.dcf, valuationDate: date, stubFraction } };
}

export function setInvestmentsAsCash(inputs: WorkspaceInputs, asCash: boolean): WorkspaceInputs {
  return inputs.investmentsAsCash === asCash ? inputs : { ...inputs, investmentsAsCash: asCash };
}

/** One of the adjustments from reported to adjusted EBITDA. */
export function setEbitdaAdjustment<K extends keyof EbitdaAdjustments>(
  inputs: WorkspaceInputs,
  field: K,
  value: EbitdaAdjustments[K],
): WorkspaceInputs {
  return inputs.ebitdaAdjustments[field] === value
    ? inputs
    : { ...inputs, ebitdaAdjustments: { ...inputs.ebitdaAdjustments, [field]: value } };
}

export function setDeal<K extends keyof LboDeal>(inputs: WorkspaceInputs, field: K, value: LboDeal[K]): WorkspaceInputs {
  return inputs.deal[field] === value ? inputs : { ...inputs, deal: { ...inputs.deal, [field]: value } };
}

export function setTranche<K extends keyof DealTranche>(
  inputs: WorkspaceInputs,
  index: number,
  field: K,
  value: DealTranche[K],
): WorkspaceInputs {
  const current = inputs.deal.tranches[index];
  if (!current || current[field] === value) return inputs;
  const tranches = inputs.deal.tranches.map((t, i) => (i === index ? { ...t, [field]: value } : t));
  return { ...inputs, deal: { ...inputs.deal, tranches } };
}

export function setBaseRate(inputs: WorkspaceInputs, yearIndex: number, value: number): WorkspaceInputs {
  const next = withYearValue(inputs.deal.baseRateForecast, inputs.shared.projectionYears, yearIndex, value);
  return next === inputs.deal.baseRateForecast ? inputs : { ...inputs, deal: { ...inputs.deal, baseRateForecast: next } };
}

// ── Peers and deals ─────────────────────────────────────────────────────────

/** Adds a company to the peer set. A ticker already there, or the company itself, changes nothing. */
export function addPeer(inputs: WorkspaceInputs, ticker: string): WorkspaceInputs {
  const symbol = ticker.trim().toUpperCase();
  if (!symbol || inputs.peers.includes(symbol)) return inputs;
  return { ...inputs, peers: [...inputs.peers, symbol] };
}

export function removePeer(inputs: WorkspaceInputs, ticker: string): WorkspaceInputs {
  if (!inputs.peers.includes(ticker)) return inputs;
  const peerPrices = { ...inputs.peerPrices };
  delete peerPrices[ticker];
  return { ...inputs, peers: inputs.peers.filter((peer) => peer !== ticker), peerPrices };
}

/** Sets, or with null clears, the share price typed for a peer. */
export function setPeerPrice(inputs: WorkspaceInputs, ticker: string, price: number | null): WorkspaceInputs {
  if ((inputs.peerPrices[ticker] ?? null) === price) return inputs;
  const peerPrices = { ...inputs.peerPrices };
  if (price === null) delete peerPrices[ticker];
  else peerPrices[ticker] = price;
  return { ...inputs, peerPrices };
}

/**
 * Adds deals to the table. Sample deals and the analyst's own never share it:
 * a range drawn from both would present invented figures as evidence. So a deal
 * of the analyst's own replaces any samples, and samples are not added beside
 * deals already entered.
 */
export function addDeals(inputs: WorkspaceInputs, deals: Deal[]): WorkspaceInputs {
  if (deals.length === 0) return inputs;
  const own = deals.filter((deal) => !deal.sample);
  const kept = own.length > 0 ? inputs.deals.filter((deal) => !deal.sample) : inputs.deals;
  const incoming = own.length > 0 ? own : kept.some((deal) => !deal.sample) ? [] : deals;
  const taken = new Set(kept.map((deal) => deal.id));
  const added = incoming.filter((deal) => !taken.has(deal.id));
  return added.length === 0 && kept.length === inputs.deals.length ? inputs : { ...inputs, deals: [...kept, ...added] };
}

export function updateDeal<K extends keyof Deal>(inputs: WorkspaceInputs, id: string, field: K, value: Deal[K]): WorkspaceInputs {
  const current = inputs.deals.find((deal) => deal.id === id);
  if (!current || current[field] === value) return inputs;
  return { ...inputs, deals: inputs.deals.map((deal) => (deal.id === id ? { ...deal, [field]: value } : deal)) };
}

export function removeDeal(inputs: WorkspaceInputs, id: string): WorkspaceInputs {
  return inputs.deals.some((deal) => deal.id === id) ? { ...inputs, deals: inputs.deals.filter((deal) => deal.id !== id) } : inputs;
}

export function clearDeals(inputs: WorkspaceInputs): WorkspaceInputs {
  return inputs.deals.length === 0 ? inputs : { ...inputs, deals: [] };
}
