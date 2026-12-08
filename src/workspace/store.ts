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
import type { DcfSettings, DealTranche, LboDeal, WorkspaceInputs } from "./model";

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
  | { kind: "derived"; formula: string }
  /** Derived, but from a line the filings do not state, so it is an estimate. */
  | { kind: "estimated"; formula: string; caveat: string }
  | { kind: "input"; basis: string; overrides?: "dcf" | "lbo" }
  | { kind: "model"; formula: string }
  | { kind: "missing"; reason: string };

export interface SelectedFigure {
  /** Identifies the cell, so the same cell can be found again after a recompute. */
  id: string;
  label: string;
  period?: string;
  display: string;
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
  setCase: (valuationCase: ValuationCase) => void;
  select: (figure: SelectedFigure | null) => void;
}

export type WorkspaceStore = StoreApi<WorkspaceState>;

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
      if (inputs === original) return;
      // The case in view and a typed share price are not assumptions of the model; they stay.
      const restored = {
        ...original,
        activeCase: inputs.activeCase,
        sharePrice: inputs.sharePrice,
        deal: { ...original.deal, sharePrice: inputs.sharePrice ?? original.deal.sharePrice },
      };
      set({ inputs: restored, previous: inputs, past: [...past, inputs].slice(-HISTORY_LIMIT), future: [] });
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
