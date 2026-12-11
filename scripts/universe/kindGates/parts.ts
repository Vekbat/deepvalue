// The parts data gates (owned by the parts data builder): plan section 4, "Gates, by kind".

import type { CompanyFinancials } from "../../../src/data/model";
import type { GateResult } from "../manifest";

/** The base gates (scripts/universe/gates.ts) that apply to a parts as they stand. */
export const PARTS_BASE_GATES: readonly string[] = ["history", "traceable", "balance"];

export function partsGates(company: CompanyFinancials): Record<string, GateResult> {
  void company;
  return {};
}
