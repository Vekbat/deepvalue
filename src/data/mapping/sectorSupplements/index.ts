// =============================================================================
// SECTOR SUPPLEMENTS: EACH KIND'S CITED RULES, IN ITS OWN FILE
// Rules in the shape of mapping/supplements.ts. A rule whose line is
// "sector:<name>" supplies a sector line (data/sector): its figure is filed under
// DeepValueSector_<name>, which the kind's mapping (mapping/sector/<kind>.ts)
// reads first. A rule may also supply a base line (revenue, net income) as in
// supplements.ts. Each kind's file is owned by that kind's data builder.
// =============================================================================

import type { SupplementRule } from "../supplements";
import { BANK_SUPPLEMENTS } from "./bank";
import { INSURER_SUPPLEMENTS } from "./insurer";
import { PARTS_SUPPLEMENTS } from "./parts";
import { REIT_SUPPLEMENTS } from "./reit";

export const SECTOR_SUPPLEMENTS: SupplementRule[] = [...BANK_SUPPLEMENTS, ...INSURER_SUPPLEMENTS, ...REIT_SUPPLEMENTS, ...PARTS_SUPPLEMENTS];
