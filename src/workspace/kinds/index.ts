// =============================================================================
// THE KIND REGISTRY
// Maps each kind other than operating to its spec. Views and scripts look a
// kind up here and never switch on a ticker. A kind opens once its spec is
// built and the kind is in BUILT_KINDS (data/kinds.ts).
// =============================================================================

import type { SectorKind } from "@/data/sector";
import { bankSpec } from "./bank";
import { insurerSpec } from "./insurer";
import { partsSpec } from "./parts";
import { reitSpec } from "./reit";
import type { AnyKindSpec, KindContext } from "./types";

export const KIND_SPECS: Record<SectorKind, AnyKindSpec> = {
  bank: bankSpec,
  insurer: insurerSpec,
  reit: reitSpec,
  parts: partsSpec,
};

export const specFor = (kind: SectorKind): AnyKindSpec => KIND_SPECS[kind];

/** The labels of the value tab and the kind's own tool for one company: the spec's per-company labels, else the kind's. */
export const kindTabs = (kind: SectorKind, context: KindContext): { value: string; fourth: string } => {
  const spec = specFor(kind);
  return spec.tabsFor?.(context) ?? spec.tabs;
};

export type * from "./types";
