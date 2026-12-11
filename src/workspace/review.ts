// =============================================================================
// THE REVIEW REASON, RECOMPUTED ON EDIT
// A company whose default figures failed a check opens under review, with the
// reason the universe report saved (src/data/universe/companies.json). Once the
// analyst changes an assumption the saved sentence describes figures no longer
// on screen, so the reason is recomputed from the results in use.
//
// The checks are the universe report's own (src/data/universe/checks.ts), so a reason on
// screen and in the report always come from the same rules. Pure.
// =============================================================================

import type { MarketQuote } from "@/data/providers/types";
import { inputChecks, ltmBasisChecks, outputChecks, startingValueChecks } from "@/data/universe/checks";
import type { HistoricalFinancials } from "@/engines/shared/financials";
import type { CompanyLens } from "./lens";
import type { WorkspaceResults } from "./model";

/**
 * The lens with its review reason as the figures in use give it. At the starting assumptions the saved reason stands
 * (the report's own words). Once an assumption is changed, the reason is the checks on the statements and the results
 * in use; when none fails, the company is no longer under review for this session. A company not opened under review
 * is left as it is: a check is a gate on the defaults, not on the analyst's judgement.
 */
export function liveReview(
  lens: CompanyLens,
  edited: boolean,
  financials: HistoricalFinancials,
  results: WorkspaceResults,
  quote: MarketQuote | null,
  fieldNotes: readonly { review?: string }[] = [],
  warnings: readonly { code: string; message: string }[] = [],
): CompanyLens {
  if (!lens.review || !edited) return lens;
  // The twelve months' basis is the filings', not the assumptions': it stands whatever the analyst changes.
  const reasons = [...ltmBasisChecks({ warnings, ltm: financials.ltm, quarterly: financials.quarterly }), ...inputChecks(financials), ...startingValueChecks(fieldNotes), ...outputChecks({ results, quote })]// The checks speak of "the default DCF"; once the analyst has edited, it is their DCF.
    .map((check) => check.reason.replace(/\.$/, "").replace(/\bThe default DCF\b/g, "The DCF on the assumptions in use"));
  const review = reasons.length > 0 ? `${reasons.join("; ")}.` : null;
  // A recomputed reason comes from the checks, which move the lead as any check does.
  return review === lens.review ? lens : { ...lens, review, reviewEdited: true, reviewKeepsLead: false };
}
