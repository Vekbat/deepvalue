"use client";

// =============================================================================
// THE SHELL'S CONTEXT
// What the shell around a workspace (the sources panel, its leader line, the
// rail's export button) needs from whichever workspace is open: the store that
// holds the selected figure, a value that changes on every recompute, and, for
// a kind other than operating, its own export button. The operating workspace
// and each kind's workspace provide it.
// =============================================================================

import { createContext, useContext, type ReactNode } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import type { SelectedFigure } from "@/workspace/store";

/** The part of a workspace's store the shell reads: the selected figure. */
export interface SelectionSlice {
  selected: SelectedFigure | null;
  select: (figure: SelectedFigure | null) => void;
}

export interface ShellValue {
  store: StoreApi<SelectionSlice>;
  /** Changes whenever the figures on the page may have moved, so the leader line is measured again. */
  recompute: unknown;
  /** The rail's export control. Absent: the operating workspace's own. Null: none. */
  exportButton?: ReactNode;
}

const ShellContext = createContext<ShellValue | null>(null);

export const ShellProvider = ShellContext.Provider;

export function useShell(): ShellValue {
  const value = useContext(ShellContext);
  if (!value) throw new Error("useShell must be used inside a workspace");
  return value;
}

/** The selected figure, or a part of it, from whichever workspace is open. */
export function useSelection<T>(select: (state: SelectionSlice) => T): T {
  return useStore(useShell().store, select);
}
