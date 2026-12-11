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
/** Parent-company figures (a bank holding company's own) are on this axis in many filings (JPM). */
const CONSOLIDATED_ENTITIES_AXIS = "srt:ConsolidatedEntitiesAxis";
const PARENT_MEMBER = "srt:ParentCompanyMember";
const APPROACH_AXIS = "us-gaap:CapitalRequirementsBasisAxis";
/** The other axis filers put the standardised or advanced approach on (JPM: jpm:BaselIIIStandardizedMember). */
const RWA_METHOD_AXIS = "us-gaap:RiskWeightedAssetsCalculationMethodologyAxis";

/** The dimensions of a parent-company figure on the consolidated-entities axis. */
export const PARENT: Record<string, string> = { [CONSOLIDATED_ENTITIES_AXIS]: PARENT_MEMBER };

/** Reads a concept for the parent company as consolidated: no legal-entity member (the filer itself). */
export const parentOnly = (concept: string | string[], extra?: Record<string, string>): ConceptRead => ({ concept, ...(extra ? { dimensions: extra } : {}) });

/**
 * Reads a regulatory capital concept on the standardised approach. Filers that report both approaches put the
 * approach on an axis (APPROACH_AXIS or RWA_METHOD_AXIS) with a member whose name varies
 * (us-gaap:StandardizedApproachMember, jpm:BaselIIIStandardizedMember), so both are given; extra dimensions
 * (PARENT, or a legal entity) are merged in.
 */
export const standardised = (
  concept: string | string[],
  member = "us-gaap:StandardizedApproachMember",
  options: { axis?: string; extra?: Record<string, string> } = {},
): ConceptRead => ({
  concept,
  dimensions: { [options.axis ?? APPROACH_AXIS]: member, ...(options.extra ?? {}) },
});

/** Reads a concept for one legal entity of a combined filing (the REIT, not its operating partnership, or the reverse). */
export const forEntity = (concept: string | string[], entityMember: string, options: { axis?: string; extra?: Record<string, string> } = {}): ConceptRead => ({
  concept,
  dimensions: { [options.axis ?? CONSOLIDATED_ENTITY_AXIS]: entityMember, ...(options.extra ?? {}) },
});

export { APPROACH_AXIS, CONSOLIDATED_ENTITIES_AXIS, CONSOLIDATED_ENTITY_AXIS, PARENT_MEMBER, RWA_METHOD_AXIS };
