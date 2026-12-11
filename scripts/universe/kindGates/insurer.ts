// The insurer data gates (owned by the insurer data builder): plan section 4, "Gates, by kind".

import type { CompanyFinancials } from "../../../src/data/model";
import type { GateResult } from "../manifest";

/** The base gates (scripts/universe/gates.ts) that apply to a insurer as they stand. */
export const INSURER_BASE_GATES: readonly string[] = ["history", "traceable", "balance"];

export function insurerGates(company: CompanyFinancials): Record<string, GateResult> {
  void company;
  return {};
}
