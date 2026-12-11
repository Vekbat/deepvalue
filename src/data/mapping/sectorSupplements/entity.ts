// =============================================================================
// ENTITY SELECTION FOR SECTOR RULES
// Dimensions that pick the right registrant or approach in a filing that
// reports several: a bank holding company's capital on the standardised
// approach (not its bank subsidiary's, not the advanced approach), a REIT's
// figures rather than its operating partnership's in a combined 10-K.
// Pure helpers for rules in sectorSupplements/<kind>.ts.
// =============================================================================

import type { ConceptRead } from "../supplements";

const CONSOLIDATED_ENTITY_AXIS = "dei:LegalEntityAxis";
const APPROACH_AXIS = "us-gaap:CapitalRequirementsBasisAxis";

/** Reads a concept for the parent company as consolidated: no legal-entity member (the filer itself). */
export const parentOnly = (concept: string | string[], extra?: Record<string, string>): ConceptRead => ({ concept, ...(extra ? { dimensions: extra } : {}) });

/**
 * Reads a regulatory capital concept on the standardised approach. Filers that report both approaches put the
 * approach on an axis; the member names vary (us-gaap:StandardizedApproachMember is common), so the member is given.
 */
export const standardised = (concept: string | string[], member = "us-gaap:StandardizedApproachMember", entity?: string): ConceptRead => ({
  concept,
  dimensions: { [APPROACH_AXIS]: member, ...(entity ? { [CONSOLIDATED_ENTITY_AXIS]: entity } : {}) },
});

/** Reads a concept for one legal entity of a combined filing (the REIT, not its operating partnership, or the reverse). */
export const forEntity = (concept: string | string[], entityMember: string, extra?: Record<string, string>): ConceptRead => ({
  concept,
  dimensions: { [CONSOLIDATED_ENTITY_AXIS]: entityMember, ...(extra ?? {}) },
});

export { APPROACH_AXIS, CONSOLIDATED_ENTITY_AXIS };
