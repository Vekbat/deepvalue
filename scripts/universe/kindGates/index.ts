// =============================================================================
// DATA GATES BY KIND
// Each kind other than operating names the base gates (scripts/universe/gates.ts)
// that still apply to it and adds its own (plan section 4, "Gates, by kind").
// Each kind's file is owned by that kind's data builder. Pure: reads a snapshot.
// =============================================================================

import type { CompanyFinancials } from "../../../src/data/model";
import type { SectorKind } from "../../../src/data/sector";
import { dataGates } from "../gates";
import type { GateResult } from "../manifest";
import { BANK_BASE_GATES, bankGates } from "./bank";
import { INSURER_BASE_GATES, insurerGates } from "./insurer";
import { PARTS_BASE_GATES, partsGates } from "./parts";
import { REIT_BASE_GATES, reitGates } from "./reit";

const KIND_GATES: Record<SectorKind, { base: readonly string[]; own: (company: CompanyFinancials) => Record<string, GateResult> }> = {
  bank: { base: BANK_BASE_GATES, own: bankGates },
  insurer: { base: INSURER_BASE_GATES, own: insurerGates },
  reit: { base: REIT_BASE_GATES, own: reitGates },
  parts: { base: PARTS_BASE_GATES, own: partsGates },
};

/** The base gates the kind keeps, then its own. A kind not built yet fails one gate, "sector", saying so. */
export function kindDataGates(kind: SectorKind, company: CompanyFinancials): Record<string, GateResult> {
  const { base, own } = KIND_GATES[kind];
  const all = dataGates(company);
  const gates: Record<string, GateResult> = Object.fromEntries(Object.entries(all).filter(([name]) => base.includes(name)));
  if (!company.sector || company.sector.kind !== kind) gates.sector = { pass: false, detail: `no ${kind} lines: the ${kind} mapping is not built` };
  return { ...gates, ...own(company) };
}
