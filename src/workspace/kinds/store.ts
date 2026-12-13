// =============================================================================
// A KIND'S WORKSPACE STORE
// The settings of one company's kind model, with undo and redo, and the figure
// selected on the page (read by the sources panel through the shell's
// context). Results are never stored: they are computed from the settings.
// =============================================================================

import { createStore, type StoreApi } from "zustand/vanilla";
import type { SelectedFigure } from "@/workspace/store";

const HISTORY_LIMIT = 100;

export interface KindState<Settings> {
  settings: Settings;
  /** The settings the company opened with; Reset returns here. */
  defaults: Settings;
  /** The settings before the most recent edit, so figures that moved can be marked. */
  previous: Settings | null;
  past: Settings[];
  future: Settings[];
  selected: SelectedFigure | null;
  session: "restored" | "failed" | null;

  edit: (change: (settings: Settings) => Settings) => void;
  undo: () => void;
  redo: () => void;
  reset: () => void;
  restore: (settings: Settings) => void;
  select: (figure: SelectedFigure | null) => void;
}

export type KindStore<Settings> = StoreApi<KindState<Settings>>;

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

export function createKindStore<Settings>(defaults: Settings): KindStore<Settings> {
  return createStore<KindState<Settings>>((set, get) => ({
    settings: defaults,
    defaults,
    previous: null,
    past: [],
    future: [],
    selected: null,
    session: null,

    edit: (change) => {
      const { settings, past } = get();
      const next = change(settings);
      if (next === settings || same(next, settings)) return;
      set({ settings: next, previous: settings, past: [...past, settings].slice(-HISTORY_LIMIT), future: [] });
    },
    undo: () => {
      const { settings, past, future } = get();
      const restored = past[past.length - 1];
      if (restored === undefined) return;
      set({ settings: restored, previous: settings, past: past.slice(0, -1), future: [settings, ...future] });
    },
    redo: () => {
      const { settings, past, future } = get();
      const [restored, ...rest] = future;
      if (restored === undefined) return;
      set({ settings: restored, previous: settings, past: [...past, settings], future: rest });
    },
    reset: () => {
      const { settings, defaults: original, past } = get();
      if (same(settings, original)) return;
      set({ settings: original, previous: settings, past: [...past, settings].slice(-HISTORY_LIMIT), future: [] });
    },
    restore: (saved) => {
      const { settings } = get();
      set({ settings: saved, previous: null, past: [settings], future: [] });
    },
    select: (selected) => set({ selected }),
  }));
}

export const atKindDefaults = <Settings,>(state: Pick<KindState<Settings>, "settings" | "defaults">): boolean => same(state.settings, state.defaults);
