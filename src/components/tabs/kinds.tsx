// =============================================================================
// THE VIEWS REGISTRY
// Each kind other than operating maps the workspace's seven views to its own
// components (components/tabs/<kind>/), owned by that kind's views builder. The
// address ids stay overview, financials, comps, precedents, dcf, lbo and memo
// for every kind, so links, saved sessions and the sweep scripts keep working;
// only the labels of "dcf" and "lbo" change, from the kind's spec.
// =============================================================================

import type { ComponentType, ReactNode } from "react";
import type { SectorKind } from "@/data/sector";
import { bankViews } from "./bank";
import { insurerViews } from "./insurer";
import { partsViews } from "./parts";
import { reitViews } from "./reit";

export type ViewId = "overview" | "financials" | "comps" | "precedents" | "dcf" | "lbo" | "memo";

export interface KindViews {
  /** onOpen moves to another view, as the operating Overview's links do. */
  overview: ComponentType<{ onOpen: (view: ViewId) => void }>;
  financials: ComponentType;
  comps: ComponentType;
  precedents: ComponentType;
  /** The value tab (address id "dcf"). */
  dcf: ComponentType;
  /** The kind's own tool (address id "lbo"): Capital, Underwriting, Cap rate. */
  lbo: ComponentType;
  memo: ComponentType;
  /** The figure each view opens on, selected so its source is on screen from the start (data-cell-id prefix). */
  headlineFigure: Partial<Record<ViewId, string>>;
  /** The rail's export control, or null for none yet. */
  exportButton: ReactNode;
}

export const KIND_VIEWS: Record<SectorKind, KindViews> = {
  bank: bankViews,
  insurer: insurerViews,
  reit: reitViews,
  parts: partsViews,
};
