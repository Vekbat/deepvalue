// The bank data gates (owned by the bank data builder): plan section 4, "Gates, by kind".

import type { CompanyFinancials } from "../../../src/data/model";
import type { GateResult } from "../manifest";

/** The base gates (scripts/universe/gates.ts) that apply to a bank as they stand. */
export const BANK_BASE_GATES: readonly string[] = ["history", "traceable", "balance"];

export function bankGates(company: CompanyFinancials): Record<string, GateResult> {
  void company;
  return {};
}
