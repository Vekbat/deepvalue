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
import { dcfGapDriver, inputChecks, ltmBasisChecks, outputChecks, startingValueChecks } from "@/data/universe/checks";
import type { HistoricalFinancials } from "@/engines/shared/financials";
import { defaultKnifeEdgeNote, extremeReason, knifeEdgeIn, type Headline } from "./headlineBand";
import type { CompanyLens } from "./lens";
import type { WorkspaceResults } from "./model";

/** What the page works out for a lens: the headline the figures in use give it, and the market's EV ÷ EBITDA as the Overview states it. */
export type HeadlineFor = (lens: CompanyLens) => { headline: Headline; evToEbitda: number | null } | null;

/**
 * The lens with its review reason as the figures in use give it. At the starting assumptions the saved reason stands
 * (the report's own words). Once an assumption is changed, the reason is the checks on the statements and the results
 * in use; when none fails, the company is no longer under review for this session. A company not opened under review
 * is left as it is: a check is a gate on the defaults, not on the analyst's judgement.
 *
 * Two of the report's reviews are not checks of the statements or the DCF but of the headline, and neither moves the
 * lead method: the headline's distance from the price (half to twice, headlineBand.ts) and the knife-edge. The band is
 * tested again on the headline the figures in use give, with the lead they give (`headlineFor`, which reads the comparables
 * where they lead), so an edit that leaves the headline outside it keeps the review and one that brings it in clears it.
 * The knife-edge is a rerun of the classification thresholds on the saved data that the page does not repeat, so the
 * default's warning stays, labelled as the default's, until the report is rerun.
 */
export function liveReview(
  lens: CompanyLens,
  edited: boolean,
  financials: HistoricalFinancials,
  results: WorkspaceResults,
  quote: MarketQuote | null,
  fieldNotes: readonly { review?: string }[] = [],
  warnings: readonly { code: string; message: string }[] = [],
  headlineFor?: HeadlineFor,
): CompanyLens {
  if (!lens.review || !edited) return lens;
  // The twelve months' basis is the filings', not the assumptions': it stands whatever the analyst changes.
  const checks = [...ltmBasisChecks({ warnings, ltm: financials.ltm, quarterly: financials.quarterly }), ...inputChecks(financials), ...startingValueChecks(fieldNotes), ...outputChecks({ results, quote })];
  // The checks speak of "the default DCF"; once the analyst has edited, it is their DCF.
  const reasons = checks.map((check) => check.reason.replace(/\.$/, "").replace(/\bThe default DCF\b/g, "The DCF on the assumptions in use"));
  const checked = reasons.length > 0 ? `${reasons.join("; ")}.` : null;

  // The headline's band on the figures in use, with the lead those figures give (the checks above may move it).
  const lead = headlineFor?.({ ...lens, review: checked, reviewEdited: true, reviewKeepsLead: false });
  const dcfLine = checks.find((check) => check.code === "dcfToPrice")?.reason.replace(/\bThe default DCF\b/g, "The DCF on the assumptions in use") ?? null;
  const gap =
    lead && lead.headline.lead === "dcf"
      ? (dcfGapDriver({ results, quote, evToEbitda: lead.evToEbitda, acquisitionSinceYearEnd: warnings.some((w) => w.code === "acquisition-since-year-end") })?.text ?? null)
      : null;
  const band = lead ? extremeReason(lead.headline, quote?.price ?? null, dcfLine, gap) : null;
  // The DCF check's own line is the band's where the DCF leads and failed it: said once.
  const bandReason = band && !(checked ?? "").includes(band.replace(/\.$/, "")) ? band : null;
  const knifeEdge = knifeEdgeIn(lens.review);
  const kept = [...(bandReason ? [bandReason] : []), ...(knifeEdge ? [defaultKnifeEdgeNote(knifeEdge)] : [])];
  const review = [...(checked ? [checked] : []), ...kept].join(" ") || null;
  // Only the checks move the lead, as any check does; the band and the knife-edge leave it where the figures put it.
  const keepsLead = checked === null && kept.length > 0;
  if (review === lens.review && keepsLead === (lens.reviewKeepsLead === true)) return lens;
  return { ...lens, review, reviewEdited: true, reviewKeepsLead: keepsLead };
}
