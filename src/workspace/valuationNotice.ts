import type { CompanyFinancials } from "@/data/model";
import type { DCFOutput } from "@/engines/dcf/types";
import type { MultipleKind } from "@/engines/comps/engine";
import { headlineWithComps, type CompanyLens, type HeadlineLens } from "./lens";

export const DIAGNOSTIC_DCF = "Valuation withheld · diagnostic cash flows only";
export const DIAGNOSTIC_LBO = "Valuation withheld · diagnostic buyout returns only";
export const DIAGNOSTIC_COMPS = "Valuation withheld · peer multiples only";
export const DIAGNOSTIC_PRECEDENTS = "Valuation withheld · deal terms only";
/** The deal terms stay: an offer price per share is an assumption (the share
 * price plus the premium entered), not a value. Only the price solved for a
 * sponsor's target return is a valuation, and it is not shown. */
export const LBO_WITHHELD_NOTE =
  "The buyout returns are diagnostics at an assumed entry price: the share price plus the premium entered, or the entry multiple. No price is solved from a target return for the sponsor.";

/** A filing-basis hold is unconditional. A reviewed company that depends on
 * peers also has no publishable value while its selected median is missing.
 * This is a display decision. Keep the model and its audit trail intact. */
export function valuationNotice(
  company: CompanyFinancials,
  lens: CompanyLens | undefined,
  lead: HeadlineLens["lead"],
  peerValue: number | null | undefined,
): string | undefined {
  const reason = lens?.withheld || (lens?.review && lead === "comps" && peerValue == null
    ? "The required peer valuation is unavailable. " + lens.review
    : undefined);
  if (!reason || /\b\d{10}-\d{2}-\d{6}\b/.test(reason)) return reason;
  // Transaction holds already cite their event. For a statement-based
  // review, cite the actual filing supplying the latest balance sheet.
  const source = company.ltm.balanceSheet?.totalAssets?.source;
  const filing = source?.kind === "reported" && company.filings[source.filing];
  return filing ? reason + " (" + filing.form + ", SEC " + filing.accession + ")." : reason;
}

/** The notice for a reader of one case's DCF, with the lead chosen exactly as
 * the Overview, the Terminal and the workbook's Cover choose it (headlineOn). */
export function caseValuationNotice(
  company: CompanyFinancials,
  lens: CompanyLens | undefined,
  ltmEbitda: number | null,
  dcf: Pick<DCFOutput, "impliedSharePrice" | "terminalValue">,
  implied: readonly { kind: MultipleKind; mid: { perShare: number | null } }[],
): string | undefined {
  const share = dcf.terminalValue.tvAsPctOfEV;
  const value = dcf.impliedSharePrice;
  const lead = headlineWithComps(lens, {
    ltmEbitda: ltmEbitda !== null && Number.isFinite(ltmEbitda) ? ltmEbitda : null,
    terminalShare: Number.isFinite(share) ? share : null,
    dcfValue: Number.isFinite(value) ? value : null,
  }, implied);
  return valuationNotice(company, lens, lead.lead, implied.find((range) => range.kind === lead.multiple)?.mid.perShare);
}
