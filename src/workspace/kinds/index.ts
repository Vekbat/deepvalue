// =============================================================================
// THE KIND REGISTRY
// Maps each kind other than operating to its spec. Views and scripts look a
// kind up here and never switch on a ticker. A kind opens once its spec is
// built and the kind is in BUILT_KINDS (data/kinds.ts).
// =============================================================================

import type { DataWarning } from "@/data/model";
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

/**
 * A company's filing warnings as its kind shows them: those about a line the kind's model does not use (its spec's
 * hiddenWarningLines) are left out and counted, so a page or a workbook can say how many it left out and why.
 */
export const kindWarnings = (kind: SectorKind, warnings: readonly DataWarning[]): { shown: DataWarning[]; leftOut: DataWarning[] } => {
  const hidden = new Set(specFor(kind).hiddenWarningLines ?? []);
  const shown: DataWarning[] = [];
  const leftOut: DataWarning[] = [];
  for (const warning of warnings) (warning.line && hidden.has(warning.line) ? leftOut : shown).push(warning);
  return { shown, leftOut };
};

export type * from "./types";
