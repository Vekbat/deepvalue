import type { CompanyFinancials } from "@/data/model";
import type { CompanyLens, HeadlineLens } from "./lens";

export const DIAGNOSTIC_DCF = "Valuation withheld · diagnostic cash flows only";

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
